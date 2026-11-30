// Correções de segurança dos convites (016) e do Radar por turma, com o Worker real sobre D1 emulado:
//   1. conflito no consumo (409/404) NÃO queima o convite: ele continua pendente e válido;
//   2. recuperação de senha da equipe derruba TODAS as sessões abertas da conta;
//   3. convite já utilizado não pode ser reemitido (409, nenhum link novo); revogado continua reemitível;
//   4. "Presenças oficiais" do Radar conta só as aulas da turma consultada.
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: () => new Response('static') } };
const one = (sql, ...a) => DB.raw.prepare(sql).get(...a);

async function call(ck, method, p, body) {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-tatame': '1' } : {}), ...(ck ? { cookie: ck } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined }), env);
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, body: json, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, '\n    ', String(e.message).split('\n').slice(0, 3).join(' | ')); } };

const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Correções', name: 'Admin Bia', email: 'admin@fix.test', password: 'cordafina-71', setup_code: SETUP })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Prof Lucas', email: 'prof@fix.test', password: 'senha-antiga-42', role: 'professor', belt: 'preta' });
const invite = async b => { const r = await call(admin, 'POST', '/api/admin/invites', b); assert.equal(r.status, 201, 'emissão ' + JSON.stringify(r.body)); return r.body; };
const consume = (token, password, name) => call('', 'POST', '/api/invites/public/consume', { token, password, name });
const usedAt = id => one('SELECT used_at FROM access_invites WHERE id = ?', id).used_at;

// ---------------- 1. conflito não queima o convite ----------------
await step('1a. convite de equipe para e-mail que já existe: 409 e o convite continua pendente, válido e sem conta nova', async () => {
  const inv = await invite({ kind: 'entry', target_role: 'professor', name: 'Outro Lucas', email: 'prof@fix.test' });
  const staffBefore = one('SELECT count(*) n FROM staff').n;
  const r = await consume(inv.token, 'senha-nova-boa-77', 'Outro Lucas');
  assert.equal(r.status, 409); assert.match(r.body.error, /Já existe uma conta da equipe/);
  assert.equal(usedAt(inv.invite.id), null, 'o 409 queimou o convite');
  const chk = await call('', 'GET', '/api/invites/public/check?token=' + encodeURIComponent(inv.token));
  assert.equal(chk.status, 200); assert.equal(chk.body.valid, true); assert.equal(chk.body.status, 'pendente');
  assert.equal(one('SELECT count(*) n FROM staff').n, staffBefore, 'conta criada apesar do conflito');
  const list = (await call(admin, 'GET', '/api/admin/invites')).body.items.find(i => i.id === inv.invite.id);
  assert.equal(list.status, 'pendente');
});
await step('1b. recuperação para conta do portal que sumiu: 404 e o convite continua pendente', async () => {
  const stu = (await call(admin, 'POST', '/api/students', { name: 'Rita Aluna', birth_date: '1990-02-02', start_date: '2026-01-10' })).body.student;
  const entry = await invite({ kind: 'entry', target_role: 'student', email: 'rita@fix.test', student_id: stu.id, name: 'Rita Aluna' });
  assert.equal((await consume(entry.token, 'senha-portal-boa-55', 'Rita Aluna')).status, 200);
  const rec = await invite({ kind: 'recovery', target_role: 'student', email: 'rita@fix.test' });
  DB.raw.prepare("UPDATE portal_accounts SET email = 'rita-trocado@fix.test' WHERE lower(email) = 'rita@fix.test'").run();
  DB.raw.prepare('UPDATE access_invites SET portal_account_id = NULL WHERE id = ?').run(rec.invite.id);
  const r = await consume(rec.token, 'senha-portal-nova-66', 'Rita Aluna');
  assert.equal(r.status, 404); assert.equal(usedAt(rec.invite.id), null, 'o 404 queimou o convite');
});
await step('1c. convite válido segue funcionando normalmente (uso único preservado)', async () => {
  const inv = await invite({ kind: 'entry', target_role: 'professor', name: 'Prof Nova', email: 'nova@fix.test' });
  const r = await consume(inv.token, 'senha-da-nova-88', 'Prof Nova');
  assert.equal(r.status, 200); assert.ok(usedAt(inv.invite.id));
  assert.equal((await consume(inv.token, 'senha-da-nova-88', 'Prof Nova')).status, 410, 'segundo uso deveria ser 410');
});

// ---------------- 2. recuperação da equipe derruba sessões ----------------
await step('2. recuperação de senha da equipe encerra todas as sessões abertas; só a senha nova entra', async () => {
  const s1 = (await call('', 'POST', '/api/login', { email: 'prof@fix.test', password: 'senha-antiga-42' })).cookie;
  const s2 = (await call('', 'POST', '/api/login', { email: 'prof@fix.test', password: 'senha-antiga-42' })).cookie;
  assert.equal((await call(s1, 'GET', '/api/me')).status, 200); assert.equal((await call(s2, 'GET', '/api/me')).status, 200);
  const PROF = one("SELECT id FROM staff WHERE email = 'prof@fix.test'").id;
  assert.ok(one('SELECT count(*) n FROM auth_sessions WHERE staff_id = ?', PROF).n >= 2);
  const rec = await invite({ kind: 'recovery', target_role: 'professor', email: 'prof@fix.test' });
  const r = await consume(rec.token, 'senha-recuperada-99', 'Prof Lucas');
  assert.equal(r.status, 200); assert.equal(r.body.kind, 'recovery');
  assert.equal(one('SELECT count(*) n FROM auth_sessions WHERE staff_id = ?', PROF).n, 1, 'as sessões antigas deveriam sair; só fica a aberta pelo próprio aceite do link');
  assert.equal((await call(s1, 'GET', '/api/me')).status, 401, 'sessão 1 continuou valendo após a recuperação');
  assert.equal((await call(s2, 'GET', '/api/me')).status, 401, 'sessão 2 continuou valendo após a recuperação');
  assert.ok(![200, 201].includes((await call('', 'POST', '/api/login', { email: 'prof@fix.test', password: 'senha-antiga-42' })).status), 'senha antiga ainda entra');
  assert.equal((await call('', 'POST', '/api/login', { email: 'prof@fix.test', password: 'senha-recuperada-99' })).status, 200);
});

// ---------------- 3. reemissão de convite utilizado ----------------
await step('3a. reemitir convite já utilizado: 409, nenhum link novo e o original intacto', async () => {
  const inv = await invite({ kind: 'entry', target_role: 'professor', name: 'Prof Usado', email: 'usado@fix.test' });
  assert.equal((await consume(inv.token, 'senha-do-usado-11', 'Prof Usado')).status, 200);
  const before = one('SELECT count(*) n FROM access_invites').n;
  const r = await call(admin, 'POST', `/api/admin/invites/${inv.invite.id}/reissue`, {});
  assert.equal(r.status, 409); assert.match(r.body.error, /já foi utilizado/); assert.equal(r.body.token, undefined, 'devolveu token mesmo recusando');
  assert.equal(one('SELECT count(*) n FROM access_invites').n, before, 'criou convite novo para um convite utilizado');
  const row = one('SELECT used_at, revoked_at FROM access_invites WHERE id = ?', inv.invite.id);
  assert.ok(row.used_at); assert.equal(row.revoked_at, null);
});
await step('3b. convite revogado continua reemitível (201, link novo de 72h)', async () => {
  const inv = await invite({ kind: 'entry', target_role: 'professor', name: 'Prof Revogado', email: 'revogado@fix.test' });
  assert.equal((await call(admin, 'POST', `/api/admin/invites/${inv.invite.id}/revoke`, {})).status, 200);
  const r = await call(admin, 'POST', `/api/admin/invites/${inv.invite.id}/reissue`, {});
  assert.equal(r.status, 201); assert.ok(r.body.token && r.body.token !== inv.token);
});

// ---------------- 4. Radar por turma ----------------
await step('4. Radar: "Presenças oficiais" conta só as aulas da turma consultada', async () => {
  const PROF = one("SELECT id FROM staff WHERE email = 'prof@fix.test'").id;
  const mkc = async (name, wd) => (await call(admin, 'POST', '/api/classes', { name, weekday: wd, start_time: '19:00', end_time: '20:00', instructor_id: PROF })).body.id;
  const A = await mkc('Turma A', 1), B = await mkc('Turma B', 3);
  const stu = (await call(admin, 'POST', '/api/students', { name: 'Leo Duas Turmas', birth_date: '1992-03-03', start_date: '2025-01-01' })).body.student.id;
  const lesson = async (cid, date) => { const r = await call(admin, 'POST', '/api/lessons', { class_id: cid, date, start_time: '19:00', end_time: '20:00', student_ids: [stu], technique_ids: [], roll_called: true }); assert.equal(r.status, 201, JSON.stringify(r.body)); };
  await lesson(A, '2026-10-05'); await lesson(A, '2026-10-12');
  await lesson(B, '2026-10-07'); await lesson(B, '2026-10-14'); await lesson(B, '2026-10-21');
  const ra = await call(admin, 'GET', `/api/professor/classes/${A}/radar`), rb = await call(admin, 'GET', `/api/professor/classes/${B}/radar`);
  assert.equal(ra.status, 200); assert.equal(rb.status, 200);
  const inA = ra.body.students.find(s => s.id === stu), inB = rb.body.students.find(s => s.id === stu);
  assert.equal(inA.official_attendances, 2, `Turma A mostrou ${inA.official_attendances} (soma de todas as turmas = 5)`);
  assert.equal(inB.official_attendances, 3);
});

console.log(fails ? `\n${fails} falha(s)` : '\nCORREÇÕES DE CONVITES E RADAR OK');
process.exitCode = fails ? 1 : 0;
