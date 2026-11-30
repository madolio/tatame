// Mural de avisos (migração 011): a equipe publica, o Portal mostra.
// Cobre: validação, vigência (agendado, no ar, encerrado), público por tipo de conta (aluno x responsável), projeção fechada no Portal,
// fixados primeiro, turma como referência, autoria (7 dias) e administrador, auditoria sem texto, 501 sem a tabela e a reversão.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const W = comConviteLink((await import('../web/_worker.js')).default);
const P = p => fileURLToPath(new URL(p, import.meta.url));
const mkWorld = () => { const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql')); return DB; };
const DB = mkWorld(), raw = DB.raw;
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
let ipN = 0;
const call = async (method, path, { body, cookie = '', e = env } = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': `10.3.${++ipN % 250}.1` },
    body: body === undefined ? undefined : JSON.stringify(body) }), e);
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const one = (sql, ...a) => raw.prepare(sql).get(...a);
const n = (sql, ...a) => raw.prepare(sql).get(...a).n;
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const day = k => new Date(Date.parse(TODAY + 'T12:00:00Z') + k * 864e5).toISOString().slice(0, 10);

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
for (const [nm, e] of [['Prof Rafa', 'rafa@x.test'], ['Prof Bia', 'bia@x.test']]) await call('POST', '/api/staff', { cookie: admin, body: { name: nm, email: e, password: 'senhaprof1', role: 'professor' } });
const rafa = (await call('POST', '/api/login', { body: { email: 'rafa@x.test', password: 'senhaprof1' } })).cookie;
const bia = (await call('POST', '/api/login', { body: { email: 'bia@x.test', password: 'senhaprof1' } })).cookie;
const RAFA = one("SELECT id FROM staff WHERE email = 'rafa@x.test'").id;
const stu = async (name, birth) => (await call('POST', '/api/students', { cookie: admin, body: { name, birth_date: birth, start_date: '2024-01-01' } })).body.student.id;
const ANA = await stu('Ana Adulta', '1990-01-01'), TEO = await stu('Teo Kids', '2016-05-05');
const NOITE = (await call('POST', '/api/classes', { cookie: admin, body: { name: 'Noite', weekday: 1, start_time: '19:00', end_time: '20:00' } })).body.id;
const PASS = 'aluno-senha-123';
const invite = async (sid, kind, email, name) => (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body: { kind, email, name } })).body.issued.code;
const activate = async (email, code) => (await call('POST', '/api/portal/activate', { body: { email, code, password: PASS, password_confirm: PASS } })).cookie;
const pAna = await activate('ana@x.test', await invite(ANA, 'student', 'ana@x.test'));
const pMae = await activate('mae@x.test', await invite(TEO, 'guardian', 'mae@x.test', 'Mãe'));
ok(pAna && pMae, 'cenário: uma conta de aluna e uma de responsável');
const post = (ck, body) => call('POST', '/api/notices', { cookie: ck, body });
const portal = async ck => (await call('GET', '/api/portal/notices', { cookie: ck })).body.notices;

console.log('-- validação --');
for (const [b, why] of [[{ title: 'A', body: 'x' }, 'título curto'], [{ title: 'Aviso', body: '   ' }, 'texto vazio'], [{ title: 'Aviso', body: 'x', audience: 'pais' }, 'público inválido'],
  [{ title: 'Aviso', body: 'x', starts_on: day(3), ends_on: day(1) }, 'fim antes do início'], [{ title: 'Aviso', body: 'x', starts_on: '2026-02-31x' }, 'data inválida'],
  [{ title: 'Aviso', body: 'x', starts_on: day(400) }, 'início a mais de um ano'], [{ title: 'Aviso', body: 'x'.repeat(2001) }, 'texto acima de 2000'], [{ title: 'Aviso', body: 'x', pinned: 'sim' }, 'fixar inválido']])
  ok((await post(rafa, b)).status === 400, `recusado (400): ${why}`);
ok((await post(rafa, { title: 'Aviso', body: 'x', class_id: '00000000-0000-4000-8000-000000000000' })).status === 404, 'turma inexistente: 404');
ok(n('SELECT count(*) n FROM notices') === 0 && n("SELECT count(*) n FROM audit_log WHERE event LIKE 'notice_%'") === 0, 'nada gravado nem auditado nas recusas');

console.log('-- publicar e vigência --');
const geral = await post(rafa, { title: 'Graduação no sábado', body: 'Cerimônia às 10h.\nTragam a família.' });
ok(geral.status === 201 && geral.body.notice.audience === 'todos' && geral.body.notice.starts_on === TODAY && geral.body.notice.ends_on === null && geral.body.notice.phase === 'no_ar', 'padrões: público todos, começa hoje, sem fim, no ar');
ok(geral.body.notice.body === 'Cerimônia às 10h.\nTragam a família.' && geral.body.notice.author === 'Prof Rafa' && geral.body.notice.can_edit === true, 'texto com quebra de linha preservado; autor e permissão de editar na equipe');
const alunos = (await post(bia, { title: 'Só para alunos', body: 'Treino de competição.', audience: 'alunos', class_id: NOITE })).body.notice;
const pais = (await post(admin, { title: 'Reunião de pais', body: 'Quinta às 19h.', audience: 'responsaveis', pinned: true })).body.notice;
const futuro = (await post(admin, { title: 'Recesso de fim de ano', body: 'Sem aulas.', starts_on: day(5), ends_on: day(10) })).body.notice;
const velho = (await post(admin, { title: 'Aviso encerrado', body: 'Já passou.', starts_on: day(-5), ends_on: day(-1) })).body.notice;
const hojeSo = (await post(admin, { title: 'Só hoje', body: 'Último dia hoje.', starts_on: day(-2), ends_on: TODAY })).body.notice;
ok(alunos.class && alunos.class.id === NOITE && alunos.class.name === 'Noite' && alunos.class.start_time === '19:00', 'turma como referência (nome, dia e horário)');
ok(futuro.phase === 'agendado' && velho.phase === 'encerrado' && hojeSo.phase === 'no_ar', 'fases: agendado, encerrado e no ar até o último dia (inclusive)');
const list = (await call('GET', '/api/notices', { cookie: bia })).body;
ok(list.notices.length === 6 && list.notices[0].id === pais.id && list.today === TODAY, 'equipe vê todos (inclusive agendados e encerrados), fixados primeiro');
ok(list.notices.find(x => x.id === geral.body.notice.id).can_edit === false && list.notices.find(x => x.id === alunos.id).can_edit === true, 'can_edit: professora não edita o aviso de outro; edita o seu');

console.log('-- Portal: público, vigência e projeção --');
const va = await portal(pAna), vm = await portal(pMae);
ok(va.map(x => x.title).sort().join('|') === ['Graduação no sábado', 'Só para alunos', 'Só hoje'].sort().join('|'), 'aluna vê: todos + alunos, no ar (não vê responsáveis, agendado nem encerrado)');
ok(vm.map(x => x.title).join('|').startsWith('Reunião de pais') && vm.map(x => x.title).sort().join('|') === ['Graduação no sábado', 'Reunião de pais', 'Só hoje'].sort().join('|'), 'responsável vê: todos + responsáveis, com o fixado no topo');
ok(va.every(x => Object.keys(x).sort().join() === 'body,class,ends_on,id,pinned,starts_on,title'), 'projeção fechada: sem autor, público ou dados da equipe');
ok(!JSON.stringify(va).includes('Rafa') && !JSON.stringify(va).includes('rafa@'), 'nada do autor vaza para o Portal');
ok((await call('GET', '/api/portal/notices', { cookie: rafa })).status === 401 && (await call('GET', '/api/notices', { cookie: pAna })).status === 401, 'sessões não se cruzam: equipe não lê pelo Portal, Portal não lê a lista da equipe');

console.log('-- editar e excluir: autoria --');
const ed = await call('PUT', `/api/notices/${alunos.id}`, { cookie: bia, body: { title: 'Só para alunos (editado)', class_id: null } });
ok(ed.status === 200 && ed.body.notice.title === 'Só para alunos (editado)' && ed.body.notice.class === null && ed.body.notice.audience === 'alunos' && ed.body.notice.updated_at, 'autora edita: campo ausente mantém (público), turma pode ser retirada');
const den = await call('PUT', `/api/notices/${pais.id}`, { cookie: rafa, body: { title: 'Tentativa' } });
ok(den.status === 403 && one('SELECT title FROM notices WHERE id = ?', pais.id).title === 'Reunião de pais', 'professor não edita aviso do administrador (403, nada muda)');
ok(n("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND actor_id = ? AND json_extract(detail, '$.acao') = 'notice_update' AND json_extract(detail, '$.motivo') = 'autoria_ou_prazo'", RAFA) === 1, 'negação auditada (notice_update, autoria_ou_prazo)');
raw.prepare("UPDATE notices SET created_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(geral.body.notice.id);
ok((await call('PUT', `/api/notices/${geral.body.notice.id}`, { cookie: rafa, body: { title: 'Mudou' } })).status === 403, 'autor com 7 dias ou mais: só o administrador altera');
ok((await call('PUT', `/api/notices/${geral.body.notice.id}`, { cookie: admin, body: { pinned: true } })).status === 200 && one('SELECT pinned FROM notices WHERE id = ?', geral.body.notice.id).pinned === 1, 'administrador altera qualquer aviso');
const same = await call('PUT', `/api/notices/${pais.id}`, { cookie: admin, body: { title: 'Reunião de pais' } });
ok(same.status === 200 && n("SELECT count(*) n FROM audit_log WHERE event = 'notice_updated' AND json_extract(detail, '$.aviso') = ?", pais.id) === 0, 'edição sem mudança real: nada gravado nem auditado');
ok((await call('PUT', `/api/notices/${futuro.id}`, { cookie: admin, body: { ends_on: day(2) } })).status === 400, 'edição que deixaria o fim antes do início: 400');
ok((await call('DELETE', `/api/notices/${pais.id}`, { cookie: bia })).status === 403, 'professora não exclui aviso do administrador');
ok((await call('DELETE', `/api/notices/${alunos.id}`, { cookie: bia })).status === 200 && !one('SELECT 1 x FROM notices WHERE id = ?', alunos.id), 'autora exclui o próprio aviso');
ok((await call('DELETE', `/api/notices/${alunos.id}`, { cookie: admin })).status === 404 && (await call('PUT', `/api/notices/${alunos.id}`, { cookie: admin, body: { title: 'x y' } })).status === 404, 'aviso já excluído: 404');
ok((await portal(pAna)).every(x => x.id !== alunos.id), 'excluído sai do Portal');

console.log('-- auditoria --');
const evs = raw.prepare("SELECT event, actor_id, target_type, detail FROM audit_log WHERE event LIKE 'notice_%' ORDER BY id").all();
ok(evs.filter(e => e.event === 'notice_created').length === 6 && evs.filter(e => e.event === 'notice_deleted').length === 1, 'um notice_created por aviso e um notice_deleted');
ok(evs.every(e => e.target_type === null && !/Graduação|Reunião|Cerimônia|Treino|família/.test(e.detail)), 'alvo nulo e nenhum título ou texto na auditoria');
ok(JSON.parse(evs.find(e => e.event === 'notice_updated').detail).campos.join() === 'title,class_id', 'notice_updated lista só os campos alterados');
ok(JSON.parse(evs.find(e => e.event === 'notice_created' && JSON.parse(e.detail).aviso === pais.id).detail).publico === 'responsaveis', 'notice_created traz o público');

console.log('-- turma excluída --');
const comTurma = (await post(admin, { title: 'Sobre a turma da noite', body: 'Mudou o horário.', class_id: NOITE })).body.notice;
raw.prepare('DELETE FROM classes WHERE id = ?').run(NOITE);
ok(one('SELECT class_id FROM notices WHERE id = ?', comTurma.id).class_id === null && (await portal(pAna)).some(x => x.id === comTurma.id && x.class === null), 'turma apagada: o aviso continua, sem a referência');

console.log('-- sem a migração 011: recurso desligado --');
{ const D2 = mkWorld(); D2.raw.exec(readFileSync(P('../db/rollbacks/011_avisos.down.sql'), 'utf8'));
  const e2 = { DB: D2, ASSETS: env.ASSETS }; const s2 = generateCode(); D2.raw.exec(buildSetupSql(s2));
  const a2 = (await call('POST', '/api/setup', { e: e2, body: { academy_name: 'Antiga', name: 'Admin', email: 'a@x.test', password: 'cordafina-71', setup_code: s2 } })).cookie;
  ok((await call('GET', '/api/notices', { e: e2, cookie: a2 })).status === 501 && (await call('POST', '/api/notices', { e: e2, cookie: a2, body: { title: 'Aviso', body: 'x' } })).status === 501, 'equipe: 501 sem a tabela');
  ok((await call('GET', '/api/state', { e: e2, cookie: a2 })).status === 200, 'o resto do app funciona sem a 011'); }

console.log('-- reversão da migração --');
{ const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  for (const f of ['000_base', '001_recuperacao_senha', '002_marcador_de_chamada', '003_auditoria_e_ultimo_admin', '004_agenda_cancelamento', '005_portal_aluno', '006_diario_de_aulas', '007_checkin_solicitacoes', '008_crm', '009_estoque', '010_graduacao', '011_avisos'])
    db.exec(readFileSync(P(`../db/migrations/${f}.sql`), 'utf8'));
  db.exec("INSERT INTO notices (id, title, body, starts_on) VALUES ('n1', 'Aviso', 'Texto', '2026-01-01')");
  ok((() => { try { db.exec("INSERT INTO notices (id, title, body, starts_on, ends_on) VALUES ('n2', 'Aviso', 'Texto', '2026-01-05', '2026-01-01')"); return false; } catch { return true; } })(), 'banco recusa fim antes do início (CHECK)');
  db.exec(readFileSync(P('../db/rollbacks/011_avisos.down.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'notices%'").get().n === 0 && db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'crm_%'").get().n > 0, 'reversão: só os avisos saem (CRM, estoque, graduação e o resto ficam)');
  db.close(); }

console.log('\nMURAL DE AVISOS OK');
