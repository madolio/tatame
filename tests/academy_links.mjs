import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import Worker from '../web/_worker.js';

const DB = makeD1();
const sql = name => readFileSync(new URL('../db/' + name, import.meta.url), 'utf8');
DB.raw.exec(sql('schema.sql'));
const env = { DB, SUPERADMIN_HOSTS: 'admin.tatame.test' };
const password = 'senha-local-de-vinculo-744';
async function call(method, path, { body, cookie, host = 'tatame.test', headers } = {}) {
  const response = await Worker.fetch(new Request('https://' + host + path, {
    method, headers: { cookie: cookie || '', 'x-tatame': '1', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  return {
    status: response.status, data: await response.json(),
    cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  };
}
async function register(label) {
  const response = await call('POST', '/api/public/academies/register', {
    body: { academy_name: 'Academia ' + label, name: 'Gestor ' + label, email: label + '@tatame.test', password }
  });
  assert.equal(response.status, 201);
  const { academy, me } = response.data;
  DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(academy.id);
  return { id: academy.id, staffId: me.id, cookie: response.cookie };
}
const a = await register('alpha');
const b = await register('beta');
const staff = (method, path, body) => call(method, path, { cookie: a.cookie, body });
const create = (academy, name) => call('POST', '/api/students', { cookie: academy.cookie, body: { name, birth_date: '1990-01-01' } });
const studentA = (await create(a, 'Aluno Alpha')).data.student.id;
const studentB = (await create(b, 'Aluno Beta')).data.student.id;
const issue = (target_role, email, fields = {}) => staff('POST', '/api/admin/invites', { target_role, email, ...fields });
const consume = token => call('POST', '/api/invites/public/consume', { body: { token, password } });
const used = id => DB.raw.prepare('SELECT used_at FROM access_invites WHERE id = ?').get(id).used_at;
const parent = await issue('guardian', 'responsavel@tatame.test', { student_id: studentA, name: 'Responsável' });
assert.equal(parent.status, 201);
const attempts = await Promise.all([consume(parent.data.token), consume(parent.data.token)]);
assert.deepEqual(attempts.map(result => result.status).sort(), [200, 410]);
const portal = attempts.find(result => result.status === 200);
const account = portal.data.account_id;
assert.equal((await call('GET', '/api/portal/me', { cookie: portal.cookie })).status, 200);
assert.equal((await call('GET', '/api/me', { cookie: portal.cookie })).status, 401);
assert.equal((await call('GET', '/api/portal/me', { cookie: a.cookie })).status, 401);
assert.throws(() => DB.raw.prepare("INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?, ?, ?, 'guardian')").run(crypto.randomUUID(), account, studentB), /PORTAL_ACADEMY_MISMATCH/);
assert.throws(() => DB.raw.prepare('UPDATE students SET academy_id = ? WHERE id = ?').run(b.id, studentA), /PORTAL_ACADEMY_MISMATCH/);
assert.throws(() => DB.raw.prepare('UPDATE portal_accounts SET academy_id = ? WHERE id = ?').run(b.id, account), /PORTAL_ACADEMY_MISMATCH/);

const invite = await issue('professor', 'professor@tatame.test', { name: 'Professor Local' });
assert.equal(invite.status, 201);
DB.raw.exec("CREATE TEMP TRIGGER fail_invite_audit BEFORE INSERT ON audit_log WHEN NEW.event = 'invite_entry_consumed' BEGIN SELECT RAISE(ABORT, 'test_invite_audit'); END");
const originalError = console.error;
try {
  console.error = () => {};
  assert.equal((await consume(invite.data.token)).status, 500);
} finally {
  console.error = originalError;
  DB.raw.exec('DROP TRIGGER fail_invite_audit');
}
assert.equal(used(invite.data.invite.id), null);
assert.equal(DB.raw.prepare("SELECT count(*) n FROM staff WHERE email = 'professor@tatame.test'").get().n, 0);
const setPlan = plan => DB.raw.prepare('UPDATE academies SET plan_code = ? WHERE id = ?').run(plan, a.id);
setPlan('free');
assert.equal((await issue('professor', 'outro@tatame.test')).data.code, 'PLAN_UPGRADE_REQUIRED');
assert.equal((await call('GET', '/api/invites/public/check?token=' + invite.data.token)).data.code, 'PLAN_UPGRADE_REQUIRED');
assert.equal((await consume(invite.data.token)).data.code, 'PLAN_UPGRADE_REQUIRED');
assert.equal(used(invite.data.invite.id), null);
setPlan('pro');
assert.equal((await consume(invite.data.token)).status, 200);

const loginInvite = await issue('professor', 'sessao@tatame.test', { name: 'Professor Sessão' });
DB.raw.exec("CREATE TEMP TRIGGER fail_invite_session BEFORE INSERT ON auth_sessions BEGIN SELECT RAISE(ABORT, 'test_invite_session'); END");
try {
  console.error = () => {};
  const accepted = await consume(loginInvite.data.token);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.session, false);
  assert.equal(accepted.data.motivo, 'login_necessario');
} finally {
  console.error = originalError;
  DB.raw.exec('DROP TRIGGER fail_invite_session');
}
assert.ok(used(loginInvite.data.invite.id));
assert.equal((await call('POST', '/api/login', { body: { email: 'sessao@tatame.test', password } })).status, 200);

const recovery = await issue('guardian', 'responsavel@tatame.test', { kind: 'recovery' });
assert.equal(recovery.status, 201);
const link = DB.raw.prepare('SELECT id FROM portal_links WHERE account_id = ?').get(account).id;
assert.equal((await staff('POST', '/api/portal/links/' + link + '/revoke')).status, 200);
assert.equal((await call('GET', '/api/portal/me', { cookie: portal.cookie })).status, 401);
assert.equal((await consume(recovery.data.token)).status, 410);

env.SUPERADMIN_STAFF_IDS = a.staffId;
const consolePath = '/api/superadmin/overview';
assert.equal((await call('GET', consolePath, { host: 'admin.tatame.test', cookie: b.cookie })).status, 403);
assert.equal((await call('GET', consolePath, { host: 'admin.tatame.test', cookie: a.cookie })).status, 200);
assert.equal((await call('GET', consolePath, { host: 'tatame.test', cookie: a.cookie })).status, 403);
DB.raw.prepare("UPDATE staff SET email = 'novo@tatame.test' WHERE id = ?").run(a.staffId);
assert.equal((await call('GET', consolePath, { host: 'admin.tatame.test', cookie: a.cookie })).status, 200);
const second = await call('POST', '/api/login', { body: { email: 'novo@tatame.test', password } });
assert.equal(second.status, 200);
assert.equal((await staff('POST', '/api/logout')).status, 200);
assert.equal((await staff('GET', '/api/me')).status, 401);
assert.equal((await call('GET', '/api/me', { cookie: second.cookie })).status, 200);
const third = await call('POST', '/api/login', { body: { email: 'novo@tatame.test', password } });
assert.equal((await call('POST', '/api/logout-all', { cookie: second.cookie })).status, 200);
assert.equal((await call('GET', '/api/me', { cookie: third.cookie })).status, 401);
assert.equal((await call('GET', '/api/me', { cookie: b.cookie })).status, 200);

const linksBefore = DB.raw.prepare('SELECT * FROM portal_links').all();
DB.raw.exec(sql('rollbacks/020_vinculo_academia.down.sql'));
DB.raw.exec(sql('migrations/020_vinculo_academia.sql'));
assert.deepEqual(DB.raw.prepare('SELECT * FROM portal_links').all(), linksBefore);
assert.deepEqual(DB.raw.prepare('PRAGMA foreign_key_check').all(), []);
console.log('VÍNCULOS DE ACADEMIA OK (concorrência, rollback, plano, revogação, sessões e Super-Admin)');
