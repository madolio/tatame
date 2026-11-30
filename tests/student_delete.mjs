// Etapa 6.4-D (V12): exclusão de aluno só sem histórico; com histórico, 409 e nada apagado; inativar preserva tudo.
// Confere o BANCO (linhas de students, attendance, promotions, skills, skill_history e audit_log), não só os status HTTP.
// Concorrência com atrasos de banco simulados (cada consulta e cada batch esperam um tempo aleatório, como no D1).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const W = comConviteLink((await import('../web/_worker.js')).default);
const SCHEMA = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
const errs = []; console.error = (...a) => errs.push(a.join(' '));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HIST = ['attendance', 'promotions', 'skills', 'skill_history'];
const CONFLICT = /tem histórico.*inativo/;

function world() {
  const DB = makeD1(); DB.load(SCHEMA);
  const ctl = { lat: 0, beforeBatch: null };
  const wait = () => ctl.lat ? sleep(Math.random() * ctl.lat) : null;
  const ob = DB.batch.bind(DB);
  DB.batch = async s => { await wait(); if (ctl.beforeBatch) { const f = ctl.beforeBatch; ctl.beforeBatch = null; await f(s); } return ob(s); };
  const op = DB.prepare.bind(DB);
  DB.prepare = sql => {
    const p = op(sql), pb = p.bind.bind(p);
    p.bind = (...a) => { const st = pb(...a); for (const k of ['first', 'all', 'run']) { const f = st[k]?.bind(st); if (f) st[k] = async (...x) => { await wait(); return f(...x); }; } return st; };
    return p;
  };
  const env = { DB, ASSETS: { fetch: () => new Response('') } };
  let ipn = 1;
  const call = async (method, path, body, { cookie = '', headers = {} } = {}) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': '198.51.100.' + (ipn++ % 200 + 1), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json, session: ((r.headers.getSetCookie?.() || []).find(c => c.startsWith('tatame_sid=')) || '').split(';')[0] };
  };
  const row = (sql, ...p) => DB.raw.prepare(sql).get(...p);
  const rows = (sql, ...p) => DB.raw.prepare(sql).all(...p);
  // Tudo o que pertence ao aluno, linha a linha (para provar "nada apagado / nada alterado").
  const snap = id => JSON.stringify([row('SELECT * FROM students WHERE id = ?', id), ...HIST.map(t => rows(`SELECT * FROM ${t} WHERE student_id = ? ORDER BY rowid`, id))]);
  const totals = () => JSON.stringify(['students', 'lessons', ...HIST].map(t => row(`SELECT count(*) n FROM ${t}`).n));
  const audits = () => row('SELECT count(*) n FROM audit_log').n;
  const deleted = id => rows("SELECT * FROM audit_log WHERE event = 'student_deleted' AND target_id = ?", id);
  return { DB, ctl, call, row, rows, snap, totals, audits, deleted };
}
async function boot(w) {
  const code = generateCode(); w.DB.raw.exec(buildSetupSql(code));
  const admin = (await w.call('POST', '/api/setup', { academy_name: 'Academia', name: 'Dono Da Silva', email: 'dono@x.test', password: 'cordafina-71', setup_code: code })).session;
  await w.call('POST', '/api/staff', { name: 'Prof Um', email: 'p1@x.test', password: 'pedra-lisa-42', role: 'professor' }, { cookie: admin });
  const prof = (await w.call('POST', '/api/login', { email: 'p1@x.test', password: 'pedra-lisa-42' })).session;
  const tech = (await w.call('POST', '/api/techniques', { name: 'Armlock', category: 'Finalizações' }, { cookie: admin })).body.id;
  return { admin, prof, tech, A1: w.row("SELECT id FROM staff WHERE email = 'dono@x.test'").id, P: w.row("SELECT id FROM staff WHERE email = 'p1@x.test'").id };
}
const FULL = { nickname: 'Apelido', birth_date: '2001-02-03', sex: 'f', phone: '11 95555-4444', email: 'aluna@x.test', start_date: '2024-03-04', prior_months: 7, weight_kg: 61.5, goals: 'Competir', notes: 'Observação do professor', belt: 'azul', degrees: 2, belt_since: '2024-05-06', degree_since: '2024-09-10', imported_classes_belt: 30, imported_classes_degree: 12 };
const mk = async (w, admin, name) => (await w.call('POST', '/api/students', { name, ...FULL }, { cookie: admin })).body.student.id;
const previewOf = (w, ck, id) => w.call('GET', `/api/students/${id}/delete-preview`, undefined, { cookie: ck });
const delRaw = (w, ck, id, body, opts = {}) => w.call('DELETE', '/api/students/' + id, body, { cookie: ck, ...opts });
const delWith = (w, ck, id, token) => w.call('DELETE', `/api/students/${id}`, token !== undefined ? { preview_token: token } : undefined, { cookie: ck });
const del = async (w, ck, id) => {
  const pv = await previewOf(w, ck, id);
  return pv.status === 200 ? delWith(w, ck, id, pv.body.preview_token) : delRaw(w, ck, id);
};

// ================= sem histórico: exclusão permitida =================
{ const w = world(); const { admin, A1 } = await boot(w);
  const S = await mk(w, admin, 'Cadastro Por Engano');
  const t0 = JSON.parse(w.totals()), a0 = w.audits();
  const r = await del(w, admin, S);
  const ev = w.deleted(S);
  ok(r.status === 200 && !w.row('SELECT 1 x FROM students WHERE id = ?', S), 'aluno sem histórico: 200 e cadastro apagado');
  ok(ev.length === 1 && ev[0].actor_id === A1 && ev[0].target_type === 'student' && ev[0].outcome === 'ok' && ev[0].staff_id === null
    && ev[0].detail === JSON.stringify({ presencas: 0, graduacoes: 0, avaliacoes: 0, checkins: 0, interacoes: 0, tarefas_abertas: 0, tarefas_concluidas: 0, portal_vinculos: 0, portal_contas: 0, portal_sessoes: 0, portal_convites: 0, indicacoes: 0, professores: 0 })
    && w.audits() === a0 + 1,
    'exatamente um student_deleted (ator, alvo, resultado, contagens reais da Política A+) e nenhum outro evento');
  const t1 = JSON.parse(w.totals());
  ok(t1[0] === t0[0] - 1 && t1.slice(1).join() === t0.slice(1).join(), 'só a linha do aluno saiu: aulas, presenças, graduações e avaliações intactas');
  ok((await del(w, admin, S)).status === 404 && w.deleted(S).length === 1, 'excluir de novo: 404, nenhum evento a mais');
  ok((await del(w, admin, crypto.randomUUID())).status === 404, 'aluno inexistente: 404'); }

// ================= cada categoria de histórico, isolada =================
{ const w = world(); const { admin, tech } = await boot(w);
  const cases = [
    ['presença (attendance)', async S => { await w.call('POST', '/api/lessons', { date: '2025-06-02', start_time: '19:00', end_time: '20:00', student_ids: [S] }, { cookie: admin }); }],
    ['graduação (promotions)', async S => { await w.call('POST', `/api/students/${S}/promote`, { kind: 'grau', date: '2025-06-03', override: true }, { cookie: admin }); }],
    ['avaliação atual (skills)', async S => { w.DB.raw.prepare('INSERT INTO skills (student_id, technique_id, level) VALUES (?, ?, 2)').run(S, tech); }],
    ['registro de avaliação (skill_history)', async S => { w.DB.raw.prepare('INSERT INTO skill_history (student_id, technique_id, level) VALUES (?, ?, 2)').run(S, tech); }]
  ];
  for (const [label, add] of cases) {
    const S = await mk(w, admin, 'Aluno ' + label.slice(0, 20));
    await add(S);
    const counts = HIST.map(t => w.row(`SELECT count(*) n FROM ${t} WHERE student_id = ?`, S).n);
    assert.strictEqual(counts.filter(Boolean).length, 1, 'cenário isolado: ' + label + ' ' + counts);
    const s0 = w.snap(S), t0 = w.totals(), a0 = w.audits();
    const r = await del(w, admin, S);
    ok(r.status === 409 && CONFLICT.test(r.body.error) && w.snap(S) === s0 && w.totals() === t0 && w.audits() === a0 && !w.deleted(S).length,
      `só ${label}: 409 com orientação para inativar; cadastro e histórico idênticos, nenhuma linha a menos em nenhuma tabela, nenhum evento`);
  }
  // "visto em aula" que sobra depois de excluir a aula
  const S = await mk(w, admin, 'Aluno Aula Excluida');
  const L = (await w.call('POST', '/api/lessons', { date: '2025-06-04', start_time: '19:00', end_time: '20:00', student_ids: [S], technique_ids: [tech] }, { cookie: admin })).body.id;
  ok((await w.call('DELETE', '/api/lessons/' + L, undefined, { cookie: admin })).status === 200, 'aula com o aluno excluída');
  const left = HIST.map(t => w.row(`SELECT count(*) n FROM ${t} WHERE student_id = ?`, S).n);
  ok(left.join() === '0,0,1,0', 'sobra só o "visto em aula" (skills) criado pela chamada');
  const s0 = w.snap(S);
  ok((await del(w, admin, S)).status === 409 && w.snap(S) === s0 && !w.deleted(S).length, 'skills remanescente de aula excluída: 409, nada apagado (o caminho é inativar)'); }

// ================= histórico criado entre a leitura e o batch =================
{ const w = world(); const { admin } = await boot(w);
  const S = await mk(w, admin, 'Aluno Corrida');
  const L = (await w.call('POST', '/api/lessons', { date: '2025-06-05', start_time: '19:00', end_time: '20:00' }, { cookie: admin })).body.id;
  w.ctl.beforeBatch = () => w.DB.raw.prepare('INSERT INTO attendance (lesson_id, student_id) VALUES (?, ?)').run(L, S);   // chamada gravada no meio do caminho
  const a0 = w.audits();
  const r = await del(w, admin, S);
  ok(r.status === 409 && w.row('SELECT count(*) n FROM students WHERE id = ?', S).n === 1 && w.row('SELECT count(*) n FROM attendance WHERE student_id = ?', S).n === 1 && w.audits() === a0,
    'presença gravada depois da conferência e antes do batch: 409, aluno e presença mantidos, nenhum student_deleted (a condição vale DENTRO do batch)'); }

// ================= concorrência: chamada x exclusão =================
{ const w = world(); const { admin } = await boot(w);
  // ordem forçada 1: a exclusão acontece entre a conferência da chamada e o batch dela
  const S1 = await mk(w, admin, 'Aluno Ordem Um');
  w.ctl.beforeBatch = async () => { const r = await del(w, admin, S1); assert.strictEqual(r.status, 200); };
  const l1 = await w.call('POST', '/api/lessons', { date: '2025-06-06', start_time: '19:00', end_time: '20:00', student_ids: [S1] }, { cookie: admin });
  ok(l1.status >= 400 && l1.status < 500 && !w.row('SELECT 1 x FROM students WHERE id = ?', S1) && w.row("SELECT count(*) n FROM lessons WHERE date = '2025-06-06'").n === 0 && w.deleted(S1).length === 1,
    'exclusão primeiro: aluno excluído (1 evento) e a chamada recusada inteira (sem aula, sem presença órfã)');
  // ordem forçada 2: a chamada é gravada entre a conferência da exclusão e o batch dela
  const S2 = await mk(w, admin, 'Aluno Ordem Dois');
  w.ctl.beforeBatch = async () => { const r = await w.call('POST', '/api/lessons', { date: '2025-06-07', start_time: '19:00', end_time: '20:00', student_ids: [S2] }, { cookie: admin }); assert.strictEqual(r.status, 201); };
  const d2 = await del(w, admin, S2);
  ok(d2.status === 409 && w.row('SELECT count(*) n FROM attendance WHERE student_id = ?', S2).n === 1 && !w.deleted(S2).length, 'chamada primeiro: exclusão recusada (409), presença preservada, nenhum evento');
  // simultâneas de verdade, com atrasos aleatórios: qualquer ordem, sempre um dos dois desfechos consistentes
  w.ctl.lat = 6; const seen = new Set();
  for (let i = 0; i < 25; i++) {
    const S = await mk(w, admin, 'Aluno Paralelo ' + i), date = `2025-07-${String(i + 1).padStart(2, '0')}`;
    const pv = await previewOf(w, admin, S);
    const [l, d] = await Promise.all([w.call('POST', '/api/lessons', { date, start_time: '19:00', end_time: '20:00', student_ids: [S] }, { cookie: admin }), delWith(w, admin, S, pv.body.preview_token)]);
    const alive = !!w.row('SELECT 1 x FROM students WHERE id = ?', S), att = w.row('SELECT count(*) n FROM attendance WHERE student_id = ?', S).n, ls = w.row('SELECT count(*) n FROM lessons WHERE date = ?', date).n, ev = w.deleted(S).length;
    const lessonWon = l.status === 201 && d.status === 409 && alive && att === 1 && ls === 1 && ev === 0;
    const deleteWon = d.status === 200 && l.status >= 400 && !alive && att === 0 && ls === 0 && ev === 1;
    assert.ok(lessonWon !== deleteWon, `rodada ${i}: desfecho inconsistente (aula ${l.status}, exclusão ${d.status}, aluno ${alive}, presenças ${att}, aulas ${ls}, eventos ${ev})`);
    seen.add(lessonWon ? 'chamada' : 'exclusao');
  }
  w.ctl.lat = 0;
  ok(true, `25 rodadas simultâneas chamada x exclusão: sempre "chamada gravada e exclusão recusada" ou "aluno excluído e chamada recusada", nunca meio-termo (vistos: ${[...seen].join(', ')})`); }

// ================= duas exclusões simultâneas =================
{ const w = world(); const { admin } = await boot(w);
  w.ctl.lat = 6;
  for (let i = 0; i < 15; i++) {
    const S = await mk(w, admin, 'Aluno Duplo ' + i);
    const pv = await previewOf(w, admin, S);
    const st = (await Promise.all([delWith(w, admin, S, pv.body.preview_token), delWith(w, admin, S, pv.body.preview_token)])).map(r => r.status).sort();
    assert.deepStrictEqual(st, [200, 404], `rodada ${i}: ${st}`);
    assert.strictEqual(w.deleted(S).length, 1, `rodada ${i}: eventos`);
  }
  w.ctl.lat = 0;
  ok(true, '15 rodadas de duas exclusões simultâneas: sempre um 200 e um 404, exatamente um student_deleted'); }

// ================= falhas: nada parcial =================
{ const w = world(); const { admin } = await boot(w);
  const S = await mk(w, admin, 'Aluno Falha');
  w.DB.raw.exec("CREATE TRIGGER falha BEFORE INSERT ON audit_log WHEN NEW.event = 'student_deleted' BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
  let s0 = w.snap(S), a0 = w.audits();
  ok((await del(w, admin, S)).status === 500 && w.snap(S) === s0 && w.audits() === a0, 'falha ao gravar o evento: 500 e o aluno NÃO é excluído');
  w.DB.raw.exec('DROP TRIGGER falha');
  w.DB.raw.exec("CREATE TRIGGER falha BEFORE DELETE ON students BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
  ok((await del(w, admin, S)).status === 500 && w.snap(S) === s0 && w.audits() === a0 && !w.deleted(S).length, 'falha no DELETE: 500, aluno mantido e nenhum student_deleted');
  w.DB.raw.exec('DROP TRIGGER falha');
  ok((await del(w, admin, S)).status === 200 && w.deleted(S).length === 1, 'sem a falha, a mesma exclusão funciona e gera um único evento'); }

// ================= permissões inalteradas =================
{ const w = world(); const { admin, prof, P } = await boot(w);
  const S = await mk(w, admin, 'Aluno Sem Historico');
  const s0 = w.snap(S);
  const r = await del(w, prof, S);
  const den = w.rows("SELECT * FROM audit_log WHERE event = 'action_denied'").pop();
  ok(r.status === 403 && w.snap(S) === s0 && !w.deleted(S).length && den.actor_id === P && den.target_id === S && JSON.parse(den.detail).acao === 'student_delete', 'professor (mesmo com aluno sem histórico): 403, nada apagado, action_denied como antes');
  ok((await del(w, prof, crypto.randomUUID())).status === 404, 'professor com aluno inexistente: 404 (ordem de verificação como antes)'); }

// ================= inativar e reativar: só a situação muda =================
{ const w = world(); const { admin, prof, tech } = await boot(w);
  const S = await mk(w, admin, 'Aluna Completa');
  const L = (await w.call('POST', '/api/lessons', { date: '2025-06-02', start_time: '19:00', end_time: '20:00', student_ids: [S], technique_ids: [tech] }, { cookie: admin })).body.id;
  await w.call('POST', `/api/students/${S}/promote`, { kind: 'grau', date: '2025-06-03', override: true }, { cookie: admin });
  await w.call('PUT', `/api/students/${S}/skills`, { technique_id: tech, level: 3 }, { cookie: admin });
  ok(HIST.every(t => w.row(`SELECT count(*) n FROM ${t} WHERE student_id = ?`, S).n > 0), 'aluna com histórico nas quatro tabelas');
  // Mesmo pedido que a interface monta (web/app.js, inactivateStudent): cadastro completo lido do servidor + a situação nova.
  const FIELDS = JSON.parse(readFileSync(fileURLToPath(new URL('../web/app.js', import.meta.url)), 'utf8').match(/const STUDENT_PUT_FIELDS = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
  const uiPut = async (status, ck = admin) => { const cur = (await w.call('GET', '/api/students/' + S, undefined, { cookie: ck })).body.student; return w.call('PUT', '/api/students/' + S, { ...Object.fromEntries(FIELDS.map(k => [k, cur[k] ?? null])), status }, { cookie: ck }); };
  const strip = r => { const { status, updated_at, ...rest } = r; return JSON.stringify(rest); };
  const row0 = w.row('SELECT * FROM students WHERE id = ?', S), hist0 = JSON.stringify(HIST.map(t => w.rows(`SELECT * FROM ${t} WHERE student_id = ? ORDER BY rowid`, S)));
  const lessonAtt = () => w.row('SELECT count(*) n FROM attendance WHERE lesson_id = ?', L).n;
  const att0 = lessonAtt(), dash0 = (await w.call('GET', '/api/state', undefined, { cookie: admin })).body.dashboard.weekly.map(x => x.attendance).join();
  const a0 = w.rows('SELECT event FROM audit_log').length;
  const r1 = await uiPut('inativo');
  const row1 = w.row('SELECT * FROM students WHERE id = ?', S);
  ok(r1.status === 200 && row1.status === 'inativo' && strip(row1) === strip(row0), 'inativar (pedido igual ao da interface): só status muda; nome, apelido, contato, datas, faixa, graus, aulas anteriores e observações idênticos');
  ok(JSON.stringify(HIST.map(t => w.rows(`SELECT * FROM ${t} WHERE student_id = ? ORDER BY rowid`, S))) === hist0 && lessonAtt() === att0
    && (await w.call('GET', '/api/state', undefined, { cookie: admin })).body.dashboard.weekly.map(x => x.attendance).join() === dash0, 'inativar preserva presenças, graduações e avaliações; contagem da aula e presença semanal do painel inalteradas');
  const evs = w.rows('SELECT event, detail FROM audit_log').slice(a0);
  ok(evs.length === 1 && evs[0].event === 'student_status_changed' && evs[0].detail === '{"de":"ativo","para":"inativo"}', 'auditoria: um student_status_changed (ativo → inativo) e nenhum student_updated (nenhum outro campo mudou)');
  const s0 = w.snap(S);
  ok((await del(w, admin, S)).status === 409 && w.snap(S) === s0, 'inativa e com histórico: continua sem poder ser excluída');
  const r2 = await uiPut('ativo');
  const row2 = w.row('SELECT * FROM students WHERE id = ?', S);
  ok(r2.status === 200 && row2.status === 'ativo' && strip(row2) === strip(row0) && JSON.stringify(HIST.map(t => w.rows(`SELECT * FROM ${t} WHERE student_id = ? ORDER BY rowid`, S))) === hist0, 'reativar: volta a ativo com todos os demais dados e o histórico idênticos ao original');
  ok((await uiPut('inativo', prof)).status === 200 && w.row('SELECT status FROM students WHERE id = ?', S).status === 'inativo', 'professor continua podendo mudar a situação (permissões inalteradas)'); }

ok(errs.filter(e => !/falha simulada/.test(e)).length === 0, 'nenhum erro inesperado no console do Worker');

// ================= P3-3 (Política A+): prévia, bloqueios ampliados, limpeza explícita, Portal e concorrência =================
console.log('\n-- Política A+ (P3-3) --');
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
// Interação é o que JÁ aconteceu (a API recusa horário futuro): ontem às 10:00 vale a qualquer hora do dia (hoje às 10:00 falhava antes das 10:05).
const ONTEM_10H = new Date(Date.parse(TODAY + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10) + 'T10:00';
const portalCall = async (w, method, path, body, cookie = '') => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': '198.51.100.77' }, body: body === undefined ? undefined : JSON.stringify(body) }), { DB: w.DB, ASSETS: { fetch: () => new Response('') } });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, cookie: ((r.headers.getSetCookie?.() || []).find(c => c.startsWith('tatame_pid=')) || '').split(';')[0] };
};
const activatePortal = async (w, admin, sid, kind, email, name, pw = 'portal-senha-99') => {
  const inv = await w.call('POST', `/api/students/${sid}/portal/invite`, kind === 'student' ? { kind, email } : { kind, email, name }, { cookie: admin });
  assert.strictEqual(inv.status, 200, 'invite ' + JSON.stringify(inv.body));
  const code = inv.body.issued.code;
  if (!code) return { account_id: inv.body.issued.account_id, code: null, cookie: null };
  const act = await portalCall(w, 'POST', '/api/portal/activate', { email, code, password: pw, password_confirm: pw });
  assert.strictEqual(act.status, 200, 'activate ' + JSON.stringify(act.body));
  return { account_id: inv.body.issued.account_id || act.body.account_id, code, cookie: act.cookie };   // no link de 72h a conta nasce no aceite
};

// 1. Bloqueios ampliados: grad_enrollments, grad_records, grad_evaluations, stock_movements, crm_leads.student_id, checkin confirmed SEM presença
{ const w = world(); const { admin, prof, A1 } = await boot(w);
  const sys = (await w.call('POST', '/api/grad/systems', { modality: 'Jiu-jitsu', name: 'P33', levels: [{ name: 'Branca', degrees: 4 }] }, { cookie: admin })).body.system;
  const lv = sys.levels[0];
  const prod = (await w.call('POST', '/api/stock/products', { name: 'Kimono P33', variants: [{ name: 'A2', initial_qty: 10 }] }, { cookie: admin })).body.product_id;
  const vA2 = (await w.call('GET', `/api/stock/products/${prod}`, undefined, { cookie: admin })).body.variants[0].id;
  const lead = (await w.call('POST', '/api/crm/leads', { name: 'Lead Conv', phone: '11 98888-1234', source: 'site' }, { cookie: admin })).body.lead;

  // 1a. grad_enrollments (+ grad_records + grad_evaluations)
  const sGrad = await mk(w, admin, 'Aluno Grad P33');
  const enr = (await w.call('POST', '/api/grad/enrollments', { request_id: 'req-p33-enr-01', student_id: sGrad, system_id: sys.id, level_id: lv.id, since: '2025-01-01' }, { cookie: admin })).body.enrollment;
  await w.call('POST', '/api/grad/evaluations', { request_id: 'req-p33-ev-01', enrollment_id: enr.id, result: 'aprovado' }, { cookie: admin });
  const pg = await previewOf(w, admin, sGrad);
  ok(pg.status === 200 && pg.body.allowed === false && ['grad_enrollments', 'grad_records', 'grad_evaluations'].every(c => pg.body.blockers.some(b => b.code === c)), 'prévia lista grad_enrollments, grad_records e grad_evaluations como bloqueios');
  ok((await del(w, admin, sGrad)).status === 409 && w.row('SELECT count(*) n FROM students WHERE id = ?', sGrad).n === 1, 'graduação por modalidade bloqueia exclusão (409)');

  // 1b. stock_movements
  const sStk = await mk(w, admin, 'Aluno Estoque P33');
  await w.call('POST', '/api/stock/movements', { request_id: 'req-p33-stk-01', variant_id: vA2, kind: 'entrega', quantity: 1, student_id: sStk }, { cookie: admin });
  const ps = await previewOf(w, admin, sStk);
  ok(ps.body.allowed === false && ps.body.blockers.some(b => b.code === 'stock_movements') && (await del(w, admin, sStk)).status === 409, 'stock_movements bloqueia exclusão (prévia + 409)');

  // 1c. crm_leads.student_id (convertido)
  const sCrm = await mk(w, admin, 'Aluno CRM Conv');
  await w.call('POST', `/api/crm/leads/${lead.id}/convert`, { mode: 'vincular', student_id: sCrm }, { cookie: admin });
  const pc = await previewOf(w, admin, sCrm);
  ok(pc.body.allowed === false && pc.body.blockers.some(b => b.code === 'crm_converted') && (await del(w, admin, sCrm)).status === 409, 'crm_leads.student_id bloqueia exclusão (prévia + 409)');

  // 1d. check-in confirmed MESMO SEM presença atual em attendance
  const sCk = await mk(w, admin, 'Aluno Checkin Confirmado');
  w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time, status, decided_by, decided_at) VALUES (?, ?, '2025-06-10', 'c:x', 'Noite', '19:00', '20:00', 'confirmed', ?, '2025-06-10T19:00:00.000Z')`).run(crypto.randomUUID(), sCk, A1);
  ok(w.row('SELECT count(*) n FROM attendance WHERE student_id = ?', sCk).n === 0, 'cenário: check-in confirmed sem nenhuma linha em attendance');
  const pck = await previewOf(w, admin, sCk);
  ok(pck.body.allowed === false && pck.body.blockers.some(b => b.code === 'checkin_confirmed') && (await del(w, admin, sCk)).status === 409 && w.row('SELECT count(*) n FROM students WHERE id = ?', sCk).n === 1,
    'check-in confirmed sem presença bloqueia exclusão (prévia + 409)');

  // 1e. Professor tentando acessar prévia -> 403 + action_denied
  ok((await previewOf(w, prof, sCk)).status === 403 && (await previewOf(w, '', sCk)).status === 401, 'delete-preview: 403 para professor e 401 para anônimo');
}

// 2. Limpeza explícita completa, conta própria, reutilização de e-mail, prévia e auditoria real
{ const w = world(); const { admin, A1, P } = await boot(w);
  const S = await mk(w, admin, 'Aluna Limpeza Completa');
  const own = await activatePortal(w, admin, S, 'student', 'reuso.propria@x.test');
  // Reemite um convite pendente para a conta própria (além da sessão ativa já criada)
  await w.call('POST', `/api/students/${S}/portal/invite`, { account_id: own.account_id }, { cookie: admin });
  // Check-ins não confirmados (pending, rejected, cancelled)
  w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, account_id, date, slot, name, start_time, end_time, status) VALUES (?, ?, ?, '2025-06-11', 'c:1', 'Manhã', '08:00', '09:00', 'pending')`).run(crypto.randomUUID(), S, own.account_id);
  w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, account_id, date, slot, name, start_time, end_time, status, decided_by, decided_at) VALUES (?, ?, ?, '2025-06-11', 'c:2', 'Tarde', '14:00', '15:00', 'rejected', ?, '2025-06-11T14:05:00.000Z')`).run(crypto.randomUUID(), S, own.account_id, A1);
  w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, account_id, date, slot, name, start_time, end_time, status, decided_at) VALUES (?, ?, ?, '2025-06-11', 'c:3', 'Noite', '19:00', '20:00', 'cancelled', '2025-06-11T18:50:00.000Z')`).run(crypto.randomUUID(), S, own.account_id);
  // CRM: 1 interação, 1 tarefa aberta, 1 tarefa concluída, 1 lead com referred_student_id
  await w.call('POST', `/api/students/${S}/interactions`, { kind: 'whatsapp', body: 'contato sigiloso', occurred_at: ONTEM_10H }, { cookie: admin });
  const tOpen = (await w.call('POST', '/api/crm/tasks', { student_id: S, title: 'Tarefa aberta', due_date: TODAY, assignee_id: P }, { cookie: admin })).body.task.id;
  const tDone = (await w.call('POST', '/api/crm/tasks', { student_id: S, title: 'Tarefa concluída', due_date: TODAY, assignee_id: P }, { cookie: admin })).body.task.id;
  await w.call('POST', `/api/crm/tasks/${tDone}/done`, {}, { cookie: admin });
  const leadRef = (await w.call('POST', '/api/crm/leads', { name: 'Indicado', phone: '11 97777-8888', source: 'indicacao', referred_student_id: S }, { cookie: admin })).body.lead.id;
  // Professor responsável
  w.DB.raw.prepare(`INSERT INTO student_instructors (id, student_id, staff_id, since, created_by) VALUES (?, ?, ?, '2025-01-01', ?)`).run(crypto.randomUUID(), S, P, A1);

  const pv = await previewOf(w, admin, S);
  ok(pv.status === 200 && pv.body.allowed === true && pv.body.blockers.length === 0
    && pv.body.counts.checkins === 3 && pv.body.counts.crm_interactions === 1
    && pv.body.counts.crm_tasks_open === 1 && pv.body.counts.crm_tasks_done === 1 && pv.body.open_tasks === 1
    && pv.body.counts.portal_links === 1 && pv.body.counts.portal_accounts_delete === 1 && pv.body.counts.portal_accounts_preserve === 0
    && pv.body.counts.portal_sessions === 1 && pv.body.counts.portal_invites === 2
    && pv.body.counts.crm_referrals === 1 && pv.body.referrals_to_clear === 1 && pv.body.counts.student_instructors === 1
    && !JSON.stringify(pv.body).includes('reuso.propria@x.test') && !JSON.stringify(pv.body).includes('Aluna Limpeza'),
    'prévia retorna contagens exatas, tarefas abertas, conta do Portal afetada, indicações e sem PII');

  // Token malformado -> 400 preview_invalid
  const badTok = await delWith(w, admin, S, 'token-invalido');
  ok(badTok.status === 400 && badTok.body.code === 'preview_invalid' && badTok.body.requires_preview === true, 'preview_token malformado: 400 preview_invalid');

  // Estado muda entre prévia e confirmação (nova tarefa) -> 409 preview_stale exigindo nova prévia
  const tExtra = (await w.call('POST', '/api/crm/tasks', { student_id: S, title: 'Mudou depois da prévia', due_date: TODAY, assignee_id: P }, { cookie: admin })).body.task.id;
  const stale = await delWith(w, admin, S, pv.body.preview_token);
  ok(stale.status === 409 && stale.body.code === 'preview_stale' && stale.body.requires_preview === true && w.row('SELECT count(*) n FROM students WHERE id = ?', S).n === 1,
    'estado mudou após a prévia: 409 (preview_stale) exige nova prévia e nada é apagado');
  await w.call('DELETE', `/api/crm/tasks/${tExtra}`, undefined, { cookie: admin });

  // Nova prévia + exclusão confirmada
  const pv2 = await previewOf(w, admin, S);
  const res = await delWith(w, admin, S, pv2.body.preview_token);
  ok(res.status === 200 && !w.row('SELECT 1 x FROM students WHERE id = ?', S), 'exclusão com prévia atual: 200 e aluno removido');
  ok(w.row('SELECT count(*) n FROM checkin_requests WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM crm_interactions WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM crm_tasks WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM student_instructors WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM portal_links WHERE student_id = ?', S).n === 0
    && w.row('SELECT referred_student_id FROM crm_leads WHERE id = ?', leadRef).referred_student_id === null,
    'todos os registros auxiliares removidos e referred_student_id zerado no lead');
  ok(w.row('SELECT count(*) n FROM portal_accounts WHERE id = ?', own.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', own.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_invites WHERE account_id = ?', own.account_id).n === 0,
    'conta própria do Portal, sessões e convites excluídos fisicamente (sem credenciais órfãs)');
  ok((await portalCall(w, 'GET', '/api/portal/me', undefined, own.cookie)).status === 401
    && (await portalCall(w, 'POST', '/api/portal/login', { email: 'reuso.propria@x.test', password: 'portal-senha-99' })).status === 401,
    'sessão antiga e login da conta excluída devolvem 401');
  // Reutilização do e-mail em novo aluno
  const S2 = await mk(w, admin, 'Novo Aluno Mesmo Email');
  const reused = await activatePortal(w, admin, S2, 'student', 'reuso.propria@x.test');
  ok(reused.account_id && reused.account_id !== own.account_id && (await portalCall(w, 'GET', '/api/portal/me', undefined, reused.cookie)).status === 200,
    'e-mail da conta própria excluída pode ser reutilizado em novo aluno');
  // Auditoria real e sem PII
  const ev = w.deleted(S).pop(), det = JSON.parse(ev.detail);
  ok(det.presencas === 0 && det.graduacoes === 0 && det.avaliacoes === 0 && det.checkins === 3 && det.interacoes === 1
    && det.tarefas_abertas === 1 && det.tarefas_concluidas === 1 && det.portal_vinculos === 1 && det.portal_contas === 1
    && det.portal_sessoes === 1 && det.portal_convites === 2 && det.indicacoes === 1 && det.professores === 1,
    'auditoria student_deleted registra todas as contagens reais calculadas na transação');
  ok(!/reuso\.propria|Aluna Limpeza|contato sigiloso|Tarefa aberta|portal-senha-99/.test(ev.detail), 'auditoria sem nome, e-mail, senha ou texto livre');
  ok(tOpen && w.DB.raw.prepare('PRAGMA foreign_key_check').all().length === 0 && w.DB.raw.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'foreign_key_check e integrity_check ok');
}

// 3. Responsável com 2 alunos (preserva) vs responsável com 1 aluno (exclui fisicamente + reutiliza e-mail sem ressuscitar sessão)
{ const w = world(); const { admin } = await boot(w);
  const f1 = await mk(w, admin, 'Filho Um'), f2 = await mk(w, admin, 'Filho Dois');
  const mae = await activatePortal(w, admin, f1, 'guardian', 'mae.p33@x.test', 'Mãe P33');
  await activatePortal(w, admin, f2, 'guardian', 'mae.p33@x.test', 'Mãe P33');
  // Excluir Filho Um: mãe ainda tem Filho Dois ativo -> conta, sessão e vínculo do Filho Dois preservados
  const pv1 = await previewOf(w, admin, f1);
  ok(pv1.body.portal_accounts.delete === 0 && pv1.body.portal_accounts.preserve === 1 && pv1.body.counts.portal_sessions === 0,
    'prévia com responsável de 2 filhos: conta marcada como preserve, 0 sessões a encerrar');
  ok((await delWith(w, admin, f1, pv1.body.preview_token)).status === 200, 'exclusão do primeiro filho: 200');
  const meAfter1 = await portalCall(w, 'GET', '/api/portal/me', undefined, mae.cookie);
  ok(meAfter1.status === 200 && meAfter1.body.students.length === 1 && meAfter1.body.students[0].id === f2
    && w.row('SELECT count(*) n FROM portal_accounts WHERE id = ?', mae.account_id).n === 1
    && w.row('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', mae.account_id).n === 1,
    'responsável com outro vínculo ativo: conta, sessão e vínculo do segundo filho preservados integralmente');
  // Agora excluir Filho Dois (último vínculo ativo da mãe): conta, sessão e convites excluídos fisicamente
  const pv2 = await previewOf(w, admin, f2);
  ok(pv2.body.portal_accounts.delete === 1 && pv2.body.portal_accounts.preserve === 0 && pv2.body.counts.portal_sessions === 1,
    'prévia do último filho do responsável: conta marcada como delete');
  ok((await delWith(w, admin, f2, pv2.body.preview_token)).status === 200, 'exclusão do último filho: 200');
  ok(w.row('SELECT count(*) n FROM portal_accounts WHERE id = ?', mae.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', mae.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_invites WHERE account_id = ?', mae.account_id).n === 0
    && (await portalCall(w, 'GET', '/api/portal/me', undefined, mae.cookie)).status === 401,
    'responsável sem vínculo ativo restante: conta, sessões e convites excluídos fisicamente');
  // Reutilizar e-mail do responsável em novo aluno: sessão antiga NÃO ressuscita
  const f3 = await mk(w, admin, 'Filho Tres');
  const maeNova = await activatePortal(w, admin, f3, 'guardian', 'mae.p33@x.test', 'Mãe P33');
  ok(maeNova.account_id !== mae.account_id && (await portalCall(w, 'GET', '/api/portal/me', undefined, mae.cookie)).status === 401
    && (await portalCall(w, 'GET', '/api/portal/me', undefined, maeNova.cookie)).status === 200,
    'e-mail do responsável reutilizável após exclusão e sessão antiga nunca ressuscita');
}

// 4. FK desligada (PRAGMA foreign_keys = OFF): limpeza explícita não depende de ON DELETE CASCADE
{ const w = world(); const { admin, P, A1 } = await boot(w);
  const S = await mk(w, admin, 'Aluno Sem FK');
  const acc = await activatePortal(w, admin, S, 'student', 'semfk@x.test');
  w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, account_id, date, slot, name, start_time, end_time, status) VALUES (?, ?, ?, '2025-06-15', 'c:fk', 'Noite', '19:00', '20:00', 'pending')`).run(crypto.randomUUID(), S, acc.account_id);
  await w.call('POST', `/api/students/${S}/interactions`, { kind: 'nota', body: 'nota sem fk', occurred_at: ONTEM_10H }, { cookie: admin });
  await w.call('POST', '/api/crm/tasks', { student_id: S, title: 'Tarefa sem fk', due_date: TODAY, assignee_id: P }, { cookie: admin });
  w.DB.raw.prepare(`INSERT INTO student_instructors (id, student_id, staff_id, since, created_by) VALUES (?, ?, ?, '2025-01-01', ?)`).run(crypto.randomUUID(), S, P, A1);
  const lead = (await w.call('POST', '/api/crm/leads', { name: 'Ind FK', phone: '11 96666-5555', source: 'indicacao', referred_student_id: S }, { cookie: admin })).body.lead.id;
  w.DB.raw.exec('PRAGMA foreign_keys = OFF');
  const r = await del(w, admin, S);
  w.DB.raw.exec('PRAGMA foreign_keys = ON');
  ok(r.status === 200 && !w.row('SELECT 1 x FROM students WHERE id = ?', S)
    && w.row('SELECT count(*) n FROM checkin_requests WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM crm_interactions WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM crm_tasks WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM student_instructors WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM portal_links WHERE student_id = ?', S).n === 0
    && w.row('SELECT count(*) n FROM portal_accounts WHERE id = ?', acc.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', acc.account_id).n === 0
    && w.row('SELECT count(*) n FROM portal_invites WHERE account_id = ?', acc.account_id).n === 0
    && w.row('SELECT referred_student_id FROM crm_leads WHERE id = ?', lead).referred_student_id === null
    && w.DB.raw.prepare('PRAGMA foreign_key_check').all().length === 0
    && w.DB.raw.prepare('PRAGMA integrity_check').get().integrity_check === 'ok',
    'PRAGMA foreign_keys = OFF: limpeza explícita remove tudo sem depender de CASCADE e passa em foreign_key_check/integrity_check');
}

// 5. Concorrência (convite, check-in, confirmação de check-in, interação CRM, admin desativado) e rollback em falha no meio
{ const w = world(); const { admin, A1 } = await boot(w);
  await w.call('POST', '/api/staff', { name: 'Admin Dois', email: 'a2@x.test', password: 'kimono-azul-26', role: 'admin' }, { cookie: admin });
  const a2 = (await w.call('POST', '/api/login', { email: 'a2@x.test', password: 'kimono-azul-26' })).session;
  const A2 = w.row("SELECT id FROM staff WHERE email = 'a2@x.test'").id;

  // 5a. Admin desativado entre a leitura e o batch -> 401, nada apagado
  const sAdm = await mk(w, admin, 'Aluno Admin Desativado');
  w.ctl.beforeBatch = () => w.DB.raw.prepare('UPDATE staff SET active = 0 WHERE id = ?').run(A2);
  ok((await del(w, a2, sAdm)).status === 401 && w.row('SELECT count(*) n FROM students WHERE id = ?', sAdm).n === 1 && !w.deleted(sAdm).length,
    'administrador desativado antes do batch: 401, aluno preservado e sem student_deleted');
  w.DB.raw.prepare('UPDATE staff SET active = 1 WHERE id = ?').run(A2);

  // 5b. Convite do Portal criado antes do batch (com preview_token -> 409 stale; sem token -> limpa conta nova)
  const sInv = await mk(w, admin, 'Aluno Corrida Convite');
  const pvInv = await previewOf(w, admin, sInv);
  w.ctl.beforeBatch = async () => { await w.call('POST', `/api/students/${sInv}/portal/invite`, { kind: 'student', email: 'corrida.inv@x.test' }, { cookie: admin }); };
  const rInv = await delWith(w, admin, sInv, pvInv.body.preview_token);
  ok(rInv.status === 409 && rInv.body.code === 'preview_stale' && w.row('SELECT count(*) n FROM students WHERE id = ?', sInv).n === 1
    && w.row("SELECT count(*) n FROM access_invites WHERE email = 'corrida.inv@x.test' AND student_id = ?", sInv).n === 1,
    'corrida com convite do Portal (com prévia): 409 preview_stale, aluno e convite preservados');

  // 5c. Check-in confirmado gravado antes do batch -> 409 bloqueio, nada apagado
  const sConf = await mk(w, admin, 'Aluno Corrida Confirm');
  w.ctl.beforeBatch = () => w.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time, status, decided_by, decided_at) VALUES (?, ?, '2025-06-15', 'c:cf', 'Noite', '19:00', '20:00', 'confirmed', ?, '2025-06-15T19:00:00.000Z')`).run(crypto.randomUUID(), sConf, A1);
  ok((await del(w, admin, sConf)).status === 409 && w.row('SELECT count(*) n FROM students WHERE id = ?', sConf).n === 1 && !w.deleted(sConf).length,
    'corrida com confirmação de check-in antes do batch: 409 e nada apagado');

  // 5d. Interação CRM gravada antes do batch (com prévia antiga -> 409 preview_stale; com nova prévia -> 200 e audita interacoes: 1)
  const sInt = await mk(w, admin, 'Aluno Corrida CRM');
  const pvInt = await previewOf(w, admin, sInt);
  w.ctl.beforeBatch = async () => { await w.call('POST', `/api/students/${sInt}/interactions`, { kind: 'nota', body: 'nota paralela', occurred_at: ONTEM_10H }, { cookie: admin }); };
  ok((await delWith(w, admin, sInt, pvInt.body.preview_token)).status === 409 && w.row('SELECT count(*) n FROM crm_interactions WHERE student_id = ?', sInt).n === 1,
    'corrida com interação CRM (com prévia): 409 preview_stale, interação preservada');
  const pvInt2 = await previewOf(w, admin, sInt);
  ok(pvInt2.body.counts.crm_interactions === 1 && (await delWith(w, admin, sInt, pvInt2.body.preview_token)).status === 200 && JSON.parse(w.deleted(sInt).pop().detail).interacoes === 1,
    'exclusão subsequente com nova prévia limpa a interação e audita interacoes: 1');

  // 5e. Falha simulada no meio do batch (DELETE FROM portal_accounts) -> rollback integral
  const sFail = await mk(w, admin, 'Aluno Falha Meio Batch');
  const fAcc = await activatePortal(w, admin, sFail, 'student', 'falha.meio@x.test');
  w.DB.raw.exec("CREATE TRIGGER falha_portal BEFORE DELETE ON portal_accounts BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
  const rf = await del(w, admin, sFail);
  w.DB.raw.exec('DROP TRIGGER falha_portal');
  ok(rf.status === 500 && w.row('SELECT count(*) n FROM students WHERE id = ?', sFail).n === 1
    && w.row('SELECT count(*) n FROM portal_accounts WHERE id = ?', fAcc.account_id).n === 1
    && w.row('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', fAcc.account_id).n === 1
    && w.row('SELECT count(*) n FROM access_invites WHERE student_id = ?', sFail).n === 1
    && !w.deleted(sFail).length,
    'falha simulada no DELETE FROM portal_accounts: 500 com rollback integral (aluno, conta, sessão, convite e auditoria intactos)');
  ok(w.DB.raw.prepare('PRAGMA foreign_key_check').all().length === 0 && w.DB.raw.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'integridade final do banco após todos os cenários P3-3');
}

// 6. Hardening P3-3: obrigatoriedade do preview_token, vínculo criptográfico (HMAC + student_id + ator), expiração e anti-enumeração
{ const w = world(); const { admin, prof, P } = await boot(w);
  await w.call('POST', '/api/staff', { name: 'Admin Dois', email: 'a2h@x.test', password: 'kimono-azul-26', role: 'admin' }, { cookie: admin });
  const admin2 = (await w.call('POST', '/api/login', { email: 'a2h@x.test', password: 'kimono-azul-26' })).session;
  const sA = await mk(w, admin, 'Aluno A Hardening');
  const sB = await mk(w, admin, 'Aluno B Hardening');
  await w.call('POST', `/api/students/${sA}/interactions`, { kind: 'nota', body: 'registro auxiliar', occurred_at: ONTEM_10H }, { cookie: admin });

  // 6a. DELETE sem preview_token (sem corpo, corpo vazio, string vazia, null): sempre recusado (400 preview_required), sem fallback
  const a0 = w.audits();
  for (const [label, body] of [['sem corpo', undefined], ['objeto vazio', {}], ['string vazia', { preview_token: '' }], ['nulo', { preview_token: null }]]) {
    const r = await delRaw(w, admin, sA, body);
    ok(r.status === 400 && r.body.code === 'preview_required' && r.body.requires_preview === true
      && w.row('SELECT count(*) n FROM students WHERE id = ?', sA).n === 1
      && w.row('SELECT count(*) n FROM crm_interactions WHERE student_id = ?', sA).n === 1
      && !w.deleted(sA).length && w.audits() === a0,
      `DELETE sem preview_token (${label}): 400 preview_required, aluno e auxiliares intactos, sem student_deleted`);
  }

  // 6b. Token inválido, formato legado v1, tipo errado e adulteração de campos/MAC -> 400 preview_invalid
  const pvA = await previewOf(w, admin, sA);
  const tokA = pvA.body.preview_token;
  ok(/^v2\./.test(tokA) && tokA.split('.').length === 15, 'preview_token usa formato assinado v2');
  const partsA = tokA.split('.');
  const tamperCount = [...partsA]; tamperCount[4] = '99';
  const tamperIssued = [...partsA]; tamperIssued[2] = String(Number(partsA[2]) + 1);
  const tamperHash = [...partsA]; tamperHash[13] = (partsA[13][0] === '0' ? '1' : '0') + partsA[13].slice(1);
  const tamperMac = [...partsA]; tamperMac[14] = (partsA[14][0] === '0' ? '1' : '0') + partsA[14].slice(1);
  const legacyV1 = `v1.0.1.0.0.0.0.0.0.0.0.${'a'.repeat(16)}`;
  for (const [label, tok] of [
    ['malformado', 'invalido'],
    ['legado v1', legacyV1],
    ['tipo numérico', 12345],
    ['contagem adulterada', tamperCount.join('.')],
    ['timestamp adulterado', tamperIssued.join('.')],
    ['stateHash adulterado', tamperHash.join('.')],
    ['HMAC adulterado', tamperMac.join('.')]
  ]) {
    const r = await delWith(w, admin, sA, tok);
    ok(r.status === 400 && r.body.code === 'preview_invalid' && r.body.requires_preview === true
      && w.row('SELECT count(*) n FROM students WHERE id = ?', sA).n === 1 && !w.deleted(sA).length,
      `preview_token inválido (${label}): 400 preview_invalid, nada excluído`);
  }

  // 6c. Token de outro aluno (intacto e com student_id reescrito para sA) -> 400 preview_invalid (vínculo criptográfico ao ID)
  const pvB = await previewOf(w, admin, sB);
  const tokB = pvB.body.preview_token;
  const forgedId = tokB.replace(sB, sA);
  for (const [label, tok] of [['token intacto de B em A', tokB], ['token de B com student_id trocado para A', forgedId]]) {
    const r = await delWith(w, admin, sA, tok);
    ok(r.status === 400 && r.body.code === 'preview_invalid' && r.body.requires_preview === true
      && w.row('SELECT count(*) n FROM students WHERE id = ?', sA).n === 1
      && w.row('SELECT count(*) n FROM students WHERE id = ?', sB).n === 1
      && !w.deleted(sA).length && !w.deleted(sB).length,
      `token de outro aluno (${label}): 400 preview_invalid, ambos os alunos intactos`);
  }

  // 6d. Token emitido por Admin 1 usado por Admin 2 -> 400 preview_invalid (vínculo ao ator + chave HKDF própria)
  const rOtherAdm = await delWith(w, admin2, sA, tokA);
  ok(rOtherAdm.status === 400 && rOtherAdm.body.code === 'preview_invalid'
    && w.row('SELECT count(*) n FROM students WHERE id = ?', sA).n === 1 && !w.deleted(sA).length,
    'preview_token de outro administrador: 400 preview_invalid, nada excluído');

  // 6e. Token expirado (> 10 min) -> 409 preview_expired, nada excluído
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 11 * 60 * 1000;
    const rExp = await delWith(w, admin, sA, tokA);
    ok(rExp.status === 409 && rExp.body.code === 'preview_expired' && rExp.body.requires_preview === true
      && w.row('SELECT count(*) n FROM students WHERE id = ?', sA).n === 1 && !w.deleted(sA).length,
      'preview_token expirado: 409 preview_expired, exige nova prévia, nada excluído');
  } finally { Date.now = realNow; }

  // 6f. Troca de senha do administrador invalida preview_token anterior (rotação automática da chave HKDF)
  const pvAdm2 = await previewOf(w, admin2, sB);
  const pwChg = await w.call('PUT', '/api/me/password', { current: 'kimono-azul-26', password: 'faixa-preta-nova-99' }, { cookie: admin2 });
  ok(pwChg.status === 200 && pwChg.session, 'admin2 troca a própria senha');
  const rRot = await delWith(w, pwChg.session, sB, pvAdm2.body.preview_token);
  ok(rRot.status === 400 && rRot.body.code === 'preview_invalid'
    && w.row('SELECT count(*) n FROM students WHERE id = ?', sB).n === 1 && !w.deleted(sB).length,
    'troca de senha invalida preview_token anterior: 400 preview_invalid, nada excluído');

  // 6g. preview_token SÓ no corpo JSON: cabeçalho x-delete-preview e query ?preview_token= são recusados (400
  // preview_token_location), sem fallback, mesmo com um token válido também no corpo. Nada excluído, nenhum evento.
  const pvHdr = await previewOf(w, admin, sA);
  const intactA = () => !!w.row('SELECT 1 x FROM students WHERE id = ?', sA) && !w.deleted(sA).length;
  const rHdr = await delRaw(w, admin, sA, undefined, { headers: { 'x-delete-preview': pvHdr.body.preview_token } });
  ok(rHdr.status === 400 && rHdr.body.code === 'preview_token_location' && intactA(), 'preview_token só no cabeçalho x-delete-preview: 400 preview_token_location, nada excluído');
  const rQry = await w.call('DELETE', `/api/students/${sA}?preview_token=${encodeURIComponent(pvHdr.body.preview_token)}`, undefined, { cookie: admin });
  ok(rQry.status === 400 && rQry.body.code === 'preview_token_location' && intactA(), 'preview_token só na URL (?preview_token=): 400 preview_token_location, nada excluído');
  const rBothH = await delRaw(w, admin, sA, { preview_token: pvHdr.body.preview_token }, { headers: { 'x-delete-preview': pvHdr.body.preview_token } });
  const rBothQ = await w.call('DELETE', `/api/students/${sA}?preview_token=`, { preview_token: pvHdr.body.preview_token }, { cookie: admin });
  ok(rBothH.status === 400 && rBothH.body.code === 'preview_token_location' && rBothQ.status === 400 && rBothQ.body.code === 'preview_token_location' && intactA(),
    'token válido no corpo + cabeçalho ou parâmetro na URL (mesmo vazio): 400, sem fallback');
  ok(!JSON.stringify([rHdr.body, rQry.body, rBothH.body]).includes(pvHdr.body.preview_token), 'a resposta de recusa não ecoa o token');
  const rBody = await delWith(w, admin, sA, pvHdr.body.preview_token);
  ok(rBody.status === 200 && !w.row('SELECT 1 x FROM students WHERE id = ?', sA) && w.deleted(sA).length === 1, 'o mesmo token no corpo JSON: 200 e aluno excluído');

  // 6h. Ordem de autorização em GET /api/students/:id/delete-preview: 403 ANTES de 404 (sem enumeração de IDs)
  const sEnum = await mk(w, admin, 'Aluno Anti Enum');
  const fakeId = crypto.randomUUID();
  const pvProfFake = await previewOf(w, prof, fakeId);
  const denFake = w.rows("SELECT * FROM audit_log WHERE event = 'action_denied' AND actor_id = ?", P).pop();
  ok(pvProfFake.status === 403 && denFake && denFake.target_type === 'student' && denFake.target_id === fakeId
    && JSON.parse(denFake.detail).acao === 'student_delete',
    'GET delete-preview por professor em ID inexistente: 403 (antes de 404) + action_denied, sem enumeração de IDs');
  const pvProfReal = await previewOf(w, prof, sEnum);
  ok(pvProfReal.status === 403, 'GET delete-preview por professor em ID existente: mesmo 403');
  ok((await previewOf(w, '', fakeId)).status === 401 && (await previewOf(w, '', sEnum)).status === 401,
    'GET delete-preview anônimo (ID inexistente ou existente): 401');
  ok((await previewOf(w, admin, fakeId)).status === 404, 'GET delete-preview por admin em ID inexistente: 404');
  ok((await delRaw(w, '', sEnum)).status === 401 && w.row('SELECT count(*) n FROM students WHERE id = ?', sEnum).n === 1,
    'DELETE anônimo: 401, aluno intacto');
  ok((await delRaw(w, prof, sEnum)).status === 403 && w.row('SELECT count(*) n FROM students WHERE id = ?', sEnum).n === 1,
    'DELETE por professor (sem token): 403 antes da conferência de token, aluno intacto');
  ok((await w.call('DELETE', `/api/students/${sEnum}?preview_token=x`, undefined, { cookie: prof })).status === 403
    && (await delRaw(w, prof, sEnum, undefined, { headers: { 'x-delete-preview': 'x' } })).status === 403
    && w.row('SELECT count(*) n FROM students WHERE id = ?', sEnum).n === 1,
    'professor com token na URL ou no cabeçalho: 403 (a autorização vem antes da recusa de local do token)');
}

console.log('\nEXCLUSÃO DE ALUNOS (V12 + POLÍTICA A+) OK');
