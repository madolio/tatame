// Trava de professor (migração 004) e fuso: "hoje" no banco tem de ser o dia de Brasília, igual ao Worker.
// date('now') do SQLite é UTC; entre 21h e 24h em Brasília o dia UTC já é o seguinte. O relógio do banco é fixado aqui
// (função date() substituída só nesta conexão) para reproduzir a janela de 21h–24h de forma determinística.
import assert from 'node:assert';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const P = p => fileURLToPath(new URL(p, import.meta.url));
const read = p => fs.readFileSync(P(p), 'utf8');
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
const SCHEMA = read('../db/schema.sql'), UP = read('../db/migrations/004_agenda_cancelamento.sql'), DOWN = read('../db/rollbacks/004_agenda_cancelamento.down.sql');

// Banco com o relógio em `nowUtc` (ISO). Implementa só o que os gatilhos usam: date('now'[, 'N hours']) e date('AAAA-MM-DD').
function open(nowUtc, sql) {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON;');
  db.function('date', { varargs: true }, (...a) => {
    const t = new Date(a[0] === 'now' ? Date.parse(nowUtc) : Date.parse(a[0] + 'T00:00:00Z'));
    for (const m of a.slice(1)) { const h = /^([+-]?\d+) hours?$/.exec(m); assert.ok(h, 'modificador não suportado no teste: ' + m); t.setUTCHours(t.getUTCHours() + Number(h[1])); }
    return t.toISOString().slice(0, 10);
  });
  db.exec(sql);
  db.exec("INSERT INTO staff (id, name, email, pass_hash, pass_salt, role) VALUES ('P1','Prof Um','p1@x.test','h','s','professor')");
  return db;
}
const ins = (db, id, date, s, e, instr = 'P1') => db.prepare('INSERT INTO lessons (id, date, start_time, end_time, instructor_id) VALUES (?,?,?,?,?)').run(id, date, s, e, instr);
const blocked = f => { try { f(); return false; } catch (e) { if (/conflito_professor/.test(e.message)) return true; throw e; } };

// (nome, instante UTC, dia de Brasília nesse instante, dia seguinte)
const CLOCKS = [
  ['20:59 em Brasília (23:59Z, UTC e Brasília no mesmo dia)', '2026-11-16T23:59:00Z', '2026-11-16', '2026-11-17'],
  ['21:00 em Brasília (00:00Z, dia UTC já avançou)', '2026-11-17T00:00:00Z', '2026-11-16', '2026-11-17'],
  ['22:30 em Brasília (01:30Z)', '2026-11-17T01:30:00Z', '2026-11-16', '2026-11-17'],
  ['23:59 em Brasília (02:59Z)', '2026-11-17T02:59:00Z', '2026-11-16', '2026-11-17'],
  ['00:00 em Brasília (03:00Z, os dois no mesmo dia de novo)', '2026-11-17T03:00:00Z', '2026-11-17', '2026-11-18'],
  ['virada de mês 22:30 em Brasília (01:30Z de 01/12)', '2026-12-01T01:30:00Z', '2026-11-30', '2026-12-01'],
  ['virada de ano 22:30 em Brasília (01:30Z de 01/01)', '2027-01-01T01:30:00Z', '2026-12-31', '2027-01-01']
];
const prev = d => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);

// Cenário completo: aula de amanhã (futura em Brasília) é travada; hoje e dias passados continuam livres.
function scenario(label, build, [name, now, hoje, amanha]) {
  const db = build(now), t = `[${label} | ${name}]`;
  ins(db, 'f1', amanha, '09:00', '10:00');
  ok(blocked(() => ins(db, 'f2', amanha, '09:30', '10:30')), `${t} INSERT: aula de amanhã sobreposta, mesmo professor → bloqueada`);
  ins(db, 'f3', amanha, '10:00', '11:00');
  ok(true, `${t} INSERT: aula de amanhã encostada (fim = início) passa`);
  ins(db, 'h1', hoje, '09:00', '10:00'); ins(db, 'h2', hoje, '09:30', '10:30');
  ok(true, `${t} INSERT: aula de HOJE sobreposta do mesmo responsável é preservada (chamadas seguidas)`);
  ins(db, 'p1', prev(hoje), '09:00', '10:00'); ins(db, 'p2', prev(hoje), '09:30', '10:30');
  ok(true, `${t} INSERT: aula passada sobreposta (chamada retroativa) é preservada`);
  // UPDATE: mover uma aula futura para cima de outra é travado; mover aula de hoje não
  ins(db, 'f4', amanha, '14:00', '15:00');
  ok(blocked(() => db.prepare("UPDATE lessons SET start_time = '09:15', end_time = '09:45' WHERE id = 'f4'").run()), `${t} UPDATE: mover aula de amanhã para cima de outra do mesmo professor → bloqueado`);
  ins(db, 'h3', hoje, '16:00', '17:00'); db.prepare("UPDATE lessons SET start_time = '09:15', end_time = '09:45' WHERE id = 'h3'").run();
  ok(true, `${t} UPDATE: mover aula de hoje para horário que cruza é preservado`);
  // Aula futura sem professor, ou de outro professor, não é afetada
  db.exec("INSERT INTO staff (id, name, email, pass_hash, pass_salt, role) VALUES ('P2','Prof Dois','p2@x.test','h','s','professor')");
  ins(db, 'f5', amanha, '09:30', '10:30', 'P2');
  ok(true, `${t} INSERT: outro professor no mesmo horário de amanhã passa`);
  // Restaurar cancelada de amanhã que sobrepõe outra aula ativa → bloqueado
  ins(db, 'c1', amanha, '18:00', '19:00');
  db.exec(`INSERT INTO agenda_exceptions (id, kind, date, lesson_id, reason) VALUES ('x1','cancel','${amanha}','c1','teste de fuso')`);
  ins(db, 'c2', amanha, '18:30', '19:30');   // ocupa o horário enquanto c1 está cancelada
  ok(blocked(() => db.exec("UPDATE agenda_exceptions SET restored_at = '2026-01-01T00:00:00Z' WHERE id = 'x1'")), `${t} RESTAURAR: cancelada de amanhã que cruza outra aula ativa → bloqueado`);
  db.close();
}

const builders = {
  'schema.sql': now => open(now, SCHEMA),
  'migração 004 aplicada sobre o estado anterior': now => { const d = open(now, SCHEMA); d.exec(DOWN); d.exec(UP); return d; }
};
for (const [label, build] of Object.entries(builders)) for (const c of CLOCKS) scenario(label, build, c);

// Testemunha: com a regra antiga (date('now') puro, UTC), a janela 21h–24h deixa a aula de amanhã SEM trava. Prova que o teste enxerga o defeito.
{
  const OLD = s => s.replaceAll(", '-3 hours')", ')');
  assert.notStrictEqual(OLD(SCHEMA), SCHEMA, 'a substituição da testemunha precisa achar o deslocamento');
  const [name, now, , amanha] = CLOCKS[2];
  const db = open(now, OLD(SCHEMA)); ins(db, 'f1', amanha, '09:00', '10:00');
  ok(!blocked(() => ins(db, 'f2', amanha, '09:30', '10:30')), `testemunha: com date('now') em UTC (regra antiga), ${name} NÃO bloqueia a aula de amanhã (o defeito que este teste cobre)`);
  const ok20 = open(CLOCKS[0][1], OLD(SCHEMA)); ins(ok20, 'f1', CLOCKS[0][3], '09:00', '10:00');
  ok(blocked(() => ins(ok20, 'f2', CLOCKS[0][3], '09:30', '10:30')), 'testemunha: antes das 21h a regra antiga já funcionava (o defeito é só da janela 21h–24h)');
  db.close(); ok20.close();
}

// Consistência com o Worker: a mesma noção de "hoje" (fuso America/Sao_Paulo) que o banco usa com -3 horas.
{
  const TZ = 'America/Sao_Paulo', fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
  for (const [name, now, hoje] of CLOCKS) {
    const worker = fmt.format(new Date(now));
    const db = open(now, SCHEMA); const sql = db.prepare("SELECT date('now', '-3 hours') AS d").get().d; db.close();
    ok(worker === hoje && sql === hoje, `Worker (${TZ}) e banco (-3 horas) concordam sobre "hoje" em ${name}: ${worker}`);
  }
}
console.log('agenda_fuso: tudo certo');
