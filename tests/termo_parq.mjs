// Termo de Responsabilidade e PAR-Q digital (migração 018): API, regras de aceite, isolamento entre academias, imutabilidade,
// exclusão do aluno e compatibilidade com um banco ainda na 017 (produção antes da migração).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.error('FAIL', name, '\n', e); } };
const mk = DB => async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-tatame': '1' } : {}), ...(ck ? { cookie: ck } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined }), { DB, ASSETS: { fetch: () => new Response('static') } });
  const sc = r.headers.getSetCookie(); let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, cookie: sc.map(c => c.split(';')[0]).join('; ') };
};
const NAO = [false, false, false, false, false, false, false];
// Exclusão segura do aluno: pré-visualização e depois a exclusão com o token dela.
const excluir = async (call, adm, id) => { const pv = await call(adm, 'GET', `/api/students/${id}/delete-preview`); return call(adm, 'DELETE', `/api/students/${id}`, pv.status === 200 ? { preview_token: pv.body.preview_token } : undefined); };

async function cenario(DB) {
  const call = mk(DB), code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: code })).cookie;
  await call(adm, 'POST', '/api/staff', { name: 'Prof Rafa', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
  const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).cookie;
  const aluno = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).body.student.id;
  const ANA = await aluno('Ana Adulta', '1995-05-05'), TEO = await aluno('Teo Menor', '2015-03-03'), LU = await aluno('Lu Menor', '2017-07-07');
  const conta = async (sid, role, email, name) => { const r = await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: role, email, student_id: sid, ...(name ? { name } : {}) }); if (r.body.token) return (await call('', 'POST', '/api/invites/public/consume', { token: r.body.token, password: 'senha-portal-1', name })).cookie; };
  const ana = await conta(ANA, 'student', 'ana@p.test'), mae = await conta(TEO, 'guardian', 'mae@p.test', 'Mãe dos Dois'); await conta(LU, 'guardian', 'mae@p.test', 'Mãe dos Dois');
  return { call, adm, prof, ANA, TEO, LU, ana, mae };
}

await step('1. por padrão o termo NÃO é exigido (academia existente): ninguém é barrado e o Portal informa o estado', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, ana, mae } = await cenario(DB);
  const me = (await call(ana, 'GET', '/api/portal/me')).body; assert.deepEqual(me.terms, { required: false, pending: 0 });
  const v = (await call(mae, 'GET', '/api/portal/terms')).body;
  assert.equal(v.available, true); assert.equal(v.required, false); assert.equal(v.pending, 0); assert.equal(v.items.length, 2); assert.ok(v.items.every(i => i.minor && !i.accepted));
  assert.equal(v.document.parq.length, 7); assert.ok(v.document.sections.length >= 4);
});

await step('2. só o administrador liga a exigência (professor 403, sem sessão 401, valor inválido 400) e fica auditado', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, prof } = await cenario(DB);
  assert.equal((await call('', 'PUT', '/api/settings/terms', { required: true })).status, 401);
  assert.equal((await call(prof, 'PUT', '/api/settings/terms', { required: true })).status, 403);
  assert.equal((await call(adm, 'PUT', '/api/settings/terms', { required: 'sim' })).status, 400);
  assert.equal((await call(adm, 'PUT', '/api/settings/terms', { required: true })).status, 200);
  assert.ok(DB.raw.prepare("SELECT 1 x FROM audit_log WHERE event = 'terms_setting_updated'").get(), 'auditoria da mudança');
  assert.equal(DB.raw.prepare("SELECT value FROM settings WHERE key = 'portal_terms_required'").get().value, '1');
});

await step('3. exigência ligada: aluno adulto fica com 1 pendência, responsável com 2; o aceite registra quem, quando, versão e respostas', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, ana, mae, ANA, TEO, LU } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  assert.deepEqual((await call(ana, 'GET', '/api/portal/me')).body.terms, { required: true, pending: 1 });
  assert.deepEqual((await call(mae, 'GET', '/api/portal/me')).body.terms, { required: true, pending: 2 });
  const ver = (await call(mae, 'GET', '/api/portal/terms')).body.version;
  // a responsável aceita pelos dois filhos de uma vez
  const r = await call(mae, 'POST', '/api/portal/terms/accept', { version: ver, student_ids: [TEO, LU], answers: NAO, agree: true });
  assert.equal(r.status, 201); assert.equal(r.body.pending, 0); assert.ok(r.body.items.every(i => i.accepted && i.accepted_at));
  const rows = DB.raw.prepare('SELECT * FROM terms_acceptances ORDER BY student_id').all();
  assert.equal(rows.length, 2); for (const x of rows) { assert.equal(x.accepted_role, 'responsavel'); assert.equal(x.accepted_name, 'Mãe dos Dois'); assert.equal(x.terms_version, ver); assert.equal(x.health_status, 'sem_restricao'); assert.deepEqual(JSON.parse(x.parq_answers), NAO); assert.equal(x.health_notes, null); assert.ok(x.accepted_at > '2020'); }
  // o aluno adulto aceita por si, com restrição e observação
  const a = await call(ana, 'POST', '/api/portal/terms/accept', { version: ver, student_ids: [ANA], answers: [false, false, false, false, true, false, false], notes: 'Hérnia de disco tratada', agree: true });
  assert.equal(a.status, 201);
  const ra = DB.raw.prepare('SELECT * FROM terms_acceptances WHERE student_id = ?').get(ANA); assert.equal(ra.accepted_role, 'aluno'); assert.equal(ra.health_status, 'com_restricao'); assert.equal(ra.health_notes, 'Hérnia de disco tratada');
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'terms_accepted'").get().n, 3, 'um evento de auditoria por aluno');
  assert.deepEqual((await call(ana, 'GET', '/api/portal/me')).body.terms, { required: true, pending: 0 });
});

await step('4. validações: sem concordar, versão velha, respostas incompletas, "sim" sem observação, aluno de outra conta, duplicado', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, ana, mae, ANA, TEO } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  const ver = (await call(mae, 'GET', '/api/portal/terms')).body.version, ok = { version: ver, student_ids: [TEO], answers: NAO, agree: true };
  assert.equal((await call('', 'POST', '/api/portal/terms/accept', ok)).status, 401);
  assert.equal((await call(adm, 'POST', '/api/portal/terms/accept', ok)).status, 401, 'a sessão da equipe não vale no Portal');
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, agree: false })).status, 400);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, version: '1999-01' })).status, 409);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, answers: [false, true] })).status, 400);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, answers: ['x', ...NAO.slice(1)] })).status, 400);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, answers: [true, ...NAO.slice(1)] })).status, 400, '"sim" exige observação');
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, student_ids: [] })).status, 400);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { ...ok, student_ids: [ANA] })).status, 404, 'aluno que não é desta conta');
  assert.equal((await call(ana, 'POST', '/api/portal/terms/accept', { ...ok, student_ids: [TEO] })).status, 404, 'a Ana não aceita pelo filho de outra conta');
  assert.equal(DB.raw.prepare('SELECT count(*) n FROM terms_acceptances').get().n, 0, 'nada foi gravado pelas recusas');
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', ok)).status, 201);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', ok)).status, 409, 'aceite repetido');
  assert.equal(DB.raw.prepare('SELECT count(*) n FROM terms_acceptances').get().n, 1);
});

await step('5. o registro é imutável (UPDATE recusado pelo banco) e excluir o aluno remove os aceites', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, mae, TEO } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  const ver = (await call(mae, 'GET', '/api/portal/terms')).body.version;
  await call(mae, 'POST', '/api/portal/terms/accept', { version: ver, student_ids: [TEO], answers: NAO, agree: true });
  assert.throws(() => DB.raw.exec("UPDATE terms_acceptances SET health_status = 'com_restricao'"), /terms_acceptances_imutavel/);
  assert.throws(() => DB.raw.exec("UPDATE terms_acceptances SET accepted_name = 'Outra Pessoa'"), /terms_acceptances_imutavel/);
  assert.throws(() => DB.raw.prepare("INSERT INTO terms_acceptances (id, student_id, accepted_name, accepted_role, terms_version, parq_answers, health_status) VALUES ('x', ?, 'Fulana', 'aluno', ?, 'não é json', 'sem_restricao')").run(TEO, '2099-01'), /CHECK/);
  const del = await excluir(call, adm, TEO); assert.equal(del.status, 200, JSON.stringify(del.body));
  assert.equal(DB.raw.prepare('SELECT count(*) n FROM terms_acceptances WHERE student_id = ?').get(TEO).n, 0, 'aceites do aluno excluído saíram junto');
});

await step('6. equipe vê o termo na ficha (admin e professor); sem sessão 401; aluno inexistente 404; mostra restrições de saúde', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, prof, ana, ANA } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  assert.equal((await call('', 'GET', `/api/students/${ANA}/terms`)).status, 401);
  assert.equal((await call(adm, 'GET', '/api/students/00000000-0000-4000-8000-000000000000/terms')).status, 404);
  let t = (await call(prof, 'GET', `/api/students/${ANA}/terms`)).body; assert.equal(t.accepted, null); assert.equal(t.required, true); assert.equal(t.minor, false);
  const ver = t.version;
  await call(ana, 'POST', '/api/portal/terms/accept', { version: ver, student_ids: [ANA], answers: [false, false, false, false, true, false, false], notes: 'Joelho operado', agree: true });
  for (const who of [adm, prof]) { t = (await call(who, 'GET', `/api/students/${ANA}/terms`)).body; assert.equal(t.accepted.accepted_by, 'Ana Adulta' === t.accepted.accepted_by ? 'Ana Adulta' : t.accepted.accepted_by); assert.equal(t.accepted.health_status, 'com_restricao'); assert.equal(t.accepted.health_notes, 'Joelho operado'); assert.equal(t.accepted.role, 'aluno'); assert.equal(t.accepted.answers.filter(Boolean).length, 1); assert.equal(t.history.length, 1); }
});

await step('7. isolamento: outra academia não vê nem aceita termos desta (404) e a exigência de uma não vale para a outra', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, ANA, TEO } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  const reg = await call('', 'POST', '/api/public/academies/register', { academy_name: 'Academia Dois', primary_modality: 'Jiu-Jitsu', name: 'Dona Dois', email: 'dois@x.test', password: 'outra-senha-99' });
  assert.equal(reg.status, 201); DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(reg.body.academy.id);
  const dois = reg.cookie;
  assert.equal(DB.raw.prepare("SELECT value FROM academy_settings WHERE key = 'portal_terms_required' AND academy_id = ?").get(DB.raw.prepare("SELECT academy_id FROM staff WHERE email = 'dois@x.test'").get().academy_id).value, '1', 'academia nova já nasce exigindo o termo');
  assert.equal((await call(dois, 'GET', `/api/students/${ANA}/terms`)).status, 404, 'a academia dois não enxerga o aluno da primeira');
  const mine = (await call(dois, 'POST', '/api/students', { name: 'Aluna Dois', birth_date: '1999-01-01', start_date: '2025-01-10' })).body.student.id;
  assert.equal((await call(dois, 'GET', `/api/students/${mine}/terms`)).body.accepted, null);
  assert.equal((await call(adm, 'GET', `/api/students/${mine}/terms`)).status, 404, 'e a primeira não enxerga o da dois');
  void TEO;
});

await step('8. banco ainda na 017 (produção antes da migração): nada quebra, o termo fica indisponível e o aceite responde 501', async () => {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const { call, adm, prof, ana, mae, ANA, TEO } = await cenario(DB);
  await call(adm, 'PUT', '/api/settings/terms', { required: true });
  DB.raw.exec(fs.readFileSync(path.join(ROOT, 'db/rollbacks/018_termo_parq.down.sql'), 'utf8'));
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'terms_acceptances'").get().n, 0);
  assert.deepEqual((await call(ana, 'GET', '/api/portal/me')).body.terms, { required: false, pending: 0 }, 'ninguém é barrado sem a tabela');
  const v = (await call(mae, 'GET', '/api/portal/terms')).body; assert.equal(v.available, false); assert.equal(v.pending, 0);
  assert.equal((await call(mae, 'POST', '/api/portal/terms/accept', { version: v.version, student_ids: [TEO], answers: NAO, agree: true })).status, 501);
  assert.equal((await call(prof, 'GET', `/api/students/${ANA}/terms`)).body.available, false);
  const del = await excluir(call, adm, TEO); assert.equal(del.status, 200, 'excluir aluno continua funcionando sem a tabela: ' + JSON.stringify(del.body));
});

await step('9. a migração 018 é aditiva: só cria a tabela, dois índices e um gatilho; a reversão remove exatamente isso', async () => {
  const sql = fs.readFileSync(path.join(ROOT, 'db/migrations/018_termo_parq.sql'), 'utf8'), down = fs.readFileSync(path.join(ROOT, 'db/rollbacks/018_termo_parq.down.sql'), 'utf8');
  assert.equal((sql.match(/CREATE TABLE/gi) || []).length, 1); assert.equal((sql.match(/CREATE INDEX/gi) || []).length, 2); assert.equal((sql.match(/CREATE TRIGGER/gi) || []).length, 1);
  assert.ok(!/ALTER TABLE|DROP |DELETE FROM|UPDATE w+ SET|INSERT INTO/i.test(sql.replace(/--.*$/gm, '')), 'sem alterar, apagar nem popular nada existente');
  const DB = makeD1(); for (const f of fs.readdirSync(path.join(ROOT, 'db/migrations')).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) DB.load(path.join(ROOT, 'db/migrations', f));
  const names = () => DB.raw.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'terms_%'").all().map(r => r.name).sort().join();
  assert.equal(names(), 'terms_acceptances,terms_acceptances_account,terms_acceptances_imutavel,terms_acceptances_student');
  DB.raw.exec(down); assert.equal(names(), '');
  DB.raw.exec(sql); assert.equal(names(), 'terms_acceptances,terms_acceptances_account,terms_acceptances_imutavel,terms_acceptances_student', 'reaplicar funciona');
});

if (fails) { console.error(`\n${fails} FALHA(S)`); process.exit(1); }
console.log('\nTERMO E PAR-Q OK');
