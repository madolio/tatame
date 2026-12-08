import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import Worker from '../web/_worker.js';

const DB = makeD1();
const migrations = new URL('../db/migrations/', import.meta.url);
for (const file of readdirSync(migrations).filter(name => name < '019').sort()) {
  DB.raw.exec(readFileSync(new URL(file, migrations), 'utf8'));
}
const originalAcademies = DB.raw.prepare('SELECT * FROM academies').all();
DB.raw.prepare("INSERT INTO academy_settings (academy_id, key, value) VALUES (?, 'academy_name', 'Academia existente')").run(originalAcademies[0].id);
// Fixture representativa do schema 000..018: uma academia legada e os vínculos já existentes
// precisam sobreviver à reconstrução da tabela em 019, sem reaplicar nem depender da 020.
const legacyAcademyId = '10000000-0000-4000-8000-000000000001';
DB.raw.prepare(`INSERT INTO academies
  (id, name, slug, primary_modality, plan_code, subscription_status, billing_cycle, trial_ends_at, pending_plan_code, pending_billing_cycle, pending_requested_at)
  VALUES (?, 'Academia Legada', 'academia-legada', 'Jiu-Jitsu', 'master', 'past_due', 'yearly', NULL, 'pro', 'monthly', '2026-01-02T03:04:05.000Z')`)
  .run(legacyAcademyId);
DB.raw.prepare("INSERT INTO academy_settings (academy_id, key, value) VALUES (?, 'academy_name', 'Academia Legada')").run(legacyAcademyId);
const legacyStaffId = '10000000-0000-4000-8000-000000000002';
DB.raw.prepare(`INSERT INTO staff (id, name, email, pass_hash, pass_salt, role, active, academy_id)
  VALUES (?, 'Admin Legado', 'admin@legada.test', 'hash-fixture', 'salt-fixture', 'admin', 1, ?)`)
  .run(legacyStaffId, legacyAcademyId);
const legacyStudentId = '10000000-0000-4000-8000-000000000003';
DB.raw.prepare(`INSERT INTO students (id, name, start_date, belt_since, degree_since, academy_id)
  VALUES (?, 'Aluna Legada', '2020-02-03', '2020-02-03', '2020-02-03', ?)`)
  .run(legacyStudentId, legacyAcademyId);
const legacyPortalId = '10000000-0000-4000-8000-000000000004';
DB.raw.prepare(`INSERT INTO portal_accounts (id, kind, name, email, active, created_by, academy_id)
  VALUES (?, 'student', 'Aluna Legada', 'aluna@legada.test', 1, ?, ?)`)
  .run(legacyPortalId, legacyStaffId, legacyAcademyId);
const legacyLinkId = '10000000-0000-4000-8000-000000000005';
DB.raw.prepare(`INSERT INTO portal_links (id, account_id, student_id, relation, created_by)
  VALUES (?, ?, ?, 'self', ?)`)
  .run(legacyLinkId, legacyPortalId, legacyStudentId, legacyStaffId);
const originalSettings = DB.raw.prepare('SELECT * FROM academy_settings').all();
const preservedCounts = Object.fromEntries(['academies', 'academy_settings', 'staff', 'students', 'portal_accounts', 'portal_links']
  .map(table => [table, DB.raw.prepare(`SELECT count(*) AS n FROM ${table}`).get().n]));
const preservedLegacyRows = Object.fromEntries(['academies', 'academy_settings', 'staff', 'students', 'portal_accounts', 'portal_links']
  .map(table => [table, DB.raw.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
const rollback = readFileSync(new URL('../db/rollbacks/019_free_plan.down.sql', import.meta.url), 'utf8');
DB.raw.exec(readFileSync(new URL('019_free_plan.sql', migrations), 'utf8'));
for (const [table, rows] of Object.entries(preservedLegacyRows)) {
  assert.deepEqual(DB.raw.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), rows, `a 019 preserva IDs e dados de ${table}`);
  assert.equal(DB.raw.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, preservedCounts[table], `a 019 preserva a contagem de ${table}`);
}
assert.deepEqual(DB.raw.prepare('SELECT * FROM academies').all().map(r => ({ id: r.id, plan: r.plan_code })),
  originalAcademies.map(r => ({ id: r.id, plan: r.plan_code })).concat([{ id: legacyAcademyId, plan: 'master' }]),
  'a 019 preserva IDs e planos existentes');
assert.deepEqual(DB.raw.prepare('SELECT * FROM academy_settings').all(), originalSettings);
assert.deepEqual(DB.raw.prepare('PRAGMA foreign_key_check').all(), []);

const origin = 'https://tatame.test';
const env = { DB };
async function call(method, path, body, cookie = '', headers = {}) {
  const response = await Worker.fetch(new Request(origin + path, {
    method,
    headers: { cookie, 'content-type': 'application/json', 'x-tatame': '1', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  }), env);
  return {
    status: response.status,
    data: await response.json(),
    cookie: response.headers.getSetCookie().map(value => value.split(';')[0]).join('; '),
    token: response.headers.get('x-tatame-token')
  };
}
const registration = { academy_name: 'Equipe Gratuita', name: 'Admin Equipe', email: 'equipe@x.test', password: 'senha-do-tatame-41' };
const reg = await call('POST', '/api/public/academies/register', registration, '', { origin: 'capacitor://localhost' });
assert.equal(reg.status, 201);
assert.equal(reg.data.academy.plan_code, 'free');
assert.equal(reg.data.academy.subscription_status, 'active');
assert.equal(reg.data.academy.trial_ends_at, null);
assert.match(reg.token, /^[a-f0-9]{64}$/);
assert.equal((await call('GET', '/api/me', undefined, '', { origin: 'capacitor://localhost', 'x-tatame-token': reg.token })).data.academy.plan_code, 'free');
DB.raw.exec('SAVEPOINT rollback_free_plan');
assert.throws(() => DB.raw.exec(rollback), /CHECK constraint failed/);
DB.raw.exec('ROLLBACK TO rollback_free_plan; RELEASE rollback_free_plan');
const { id } = reg.data.academy;
const staff = (method, path, body) => call(method, path, body, reg.cookie);
const create = (name, status = 'ativo') => staff('POST', '/api/students', { name, status });
const activeCount = () => DB.raw.prepare("SELECT count(*) AS n FROM students WHERE academy_id = ? AND status = 'ativo'").get(id).n;
const onboarding = await staff('GET', '/api/admin/onboarding');
assert.equal(onboarding.status, 200);
assert.deepEqual(onboarding.data.steps.map(step => step.key), ['academy', 'student', 'first_call']);
assert.match(onboarding.data.steps[2].title, /chamada avulsa/i);
assert.doesNotMatch(onboarding.data.steps.map(step => `${step.title} ${step.desc}`).join(' '), /criar[^.]{0,30}turma|defina[^.]{0,30}horário/i);

const inactive = await create('Aluno inativo', 'inativo');
assert.equal(inactive.status, 201);
const sid = inactive.data.student.id;
let lastActive;
for (let i = 1; i <= 39; i++) {
  const response = await create('Aluno ' + i);
  assert.equal(response.status, 201);
  lastActive = response.data.student.id;
}
const competingWrites = await Promise.all([create('Aluno quarenta A'), create('Aluno quarenta B')]);
assert.deepEqual(competingWrites.map(response => response.status).sort(), [201, 409]);
const limit = competingWrites.find(response => response.status === 409).data;
assert.equal(limit.code, 'FREE_STUDENT_LIMIT');
assert.equal(limit.limit, 40);
const auditCount = () => DB.raw.prepare('SELECT count(*) AS n FROM audit_log WHERE target_id = ?').get(sid).n;
const before = auditCount();
for (const response of [
  await staff('POST', '/api/students/' + sid + '/reactivate', {}),
  await staff('PUT', '/api/students/' + sid, { name: 'Aluno inativo', status: 'ativo' })
]) {
  assert.equal(response.status, 409);
  assert.equal(response.data.code, 'FREE_STUDENT_LIMIT');
}
assert.equal(auditCount(), before);
assert.equal(activeCount(), 40);
assert.equal((await create('Aluno trancado', 'trancado')).status, 201);
assert.equal((await staff('PUT', '/api/students/' + lastActive, { name: 'Aluno 39', status: 'ativo' })).status, 200);
assert.equal((await staff('PUT', '/api/students/' + lastActive, { name: 'Aluno 39', status: 'inativo' })).status, 200);
assert.equal((await staff('POST', '/api/students/' + sid + '/reactivate', {})).status, 200);
assert.equal(activeCount(), 40);

const state = await staff('GET', '/api/state');
assert.equal(state.status, 200);
assert.equal(state.data.academy.plan_code, 'free');
assert.equal(state.data.dashboard.kpis, undefined);
const date = state.data.today;
const lesson = { date, start_time: '18:00', end_time: '19:00', student_ids: [sid] };
const saved = await staff('POST', '/api/lessons', lesson);
assert.equal(saved.status, 201);
assert.deepEqual(saved.data.student_ids, [sid]);
assert.equal((await staff('GET', '/api/admin/onboarding')).data.steps[2].done, true);
assert.equal((await staff('GET', '/api/students/' + sid)).data.lessons.length, 1);
for (const response of [
  await staff('GET', '/api/fin/plans'),
  await staff('GET', '/api/export/alunos.csv'),
  await staff('GET', '/api/students/' + sid + '/portal'),
  await staff('POST', '/api/lessons', { ...lesson, technique_ids: [1] })
]) {
  assert.equal(response.status, 403);
  assert.equal(response.data.code, 'PLAN_UPGRADE_REQUIRED');
}
assert.equal((await staff('GET', '/api/admin/subscription')).data.current_plan.code, 'free');
assert.equal((await staff('POST', '/api/admin/subscription/checkout', { plan_code: 'pro' })).status, 200);
assert.equal((await staff('POST', '/api/admin/subscription/sandbox-activate', { plan_code: 'pro' })).status, 403);
assert.equal((await call('POST', '/api/webhooks/billing', { academy_id: id, plan_code: 'pro', status: 'active' }, '', { 'x-tatame-sandbox': '1' })).status, 401);
env.BILLING_WEBHOOK_SECRET = 'teste-local-da-assinatura';
assert.equal((await call('POST', '/api/webhooks/billing', { academy_id: id, plan_code: 'pro', status: 'past_due' }, '', { 'x-tatame-webhook-secret': env.BILLING_WEBHOOK_SECRET })).status, 409);
delete env.BILLING_WEBHOOK_SECRET;
assert.equal((await staff('GET', '/api/admin/subscription')).data.academy.plan_code, 'free');
env.TATAME_BILLING_SANDBOX = '1';
const upgrade = await staff('POST', '/api/admin/subscription/sandbox-activate', { plan_code: 'pro' });
assert.equal(upgrade.status, 200);
assert.equal(upgrade.data.subscription.academy.plan_code, 'pro');
assert.equal((await staff('GET', '/api/fin/plans')).status, 200);
assert.equal((await create('Aluno acima do limite gratuito')).status, 201);
assert.throws(() => DB.raw.prepare("UPDATE academies SET plan_code = 'free' WHERE id = ?").run(id), /FREE_STUDENT_LIMIT/);
assert.equal(activeCount(), 41);

DB.raw.exec(rollback);
assert.deepEqual(DB.raw.prepare('PRAGMA foreign_key_check').all(), []);
assert.equal(DB.raw.prepare('SELECT count(*) AS n FROM academies').get().n, 3);
assert.equal(activeCount(), 41);
console.log('PLANO GRATUITO OK (migração, limite atômico, reativação, chamada, bloqueios e upgrade)');
