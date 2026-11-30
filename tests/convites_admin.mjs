// Testes proporcionais do módulo de Gestão de Convites e Recuperação de Acesso (72h, uso único).
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
const SETUP = generateCode();
DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: () => new Response('static') } };

async function call(ck, method, p, body) {
  const r = await W.fetch(new Request('https://tatame.test' + p, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
      ...(ck ? { cookie: ck } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  let json = null;
  try { json = await r.json(); } catch {}
  return { status: r.status, body: json, cookie: sc };
}

let fails = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { fails++; console.error('FAIL', name, '\n', e); }
}

const adminCk = (await call('', 'POST', '/api/setup', {
  academy_name: 'Academia Convites', name: 'Mestre Admin', email: 'admin@conv.test', password: 'cordafina-71', setup_code: SETUP
})).cookie;
await call(adminCk, 'POST', '/api/staff', { name: 'Prof. Lucas', email: 'prof@conv.test', password: 'cordafina-72', role: 'professor', belt: 'preta' });
const profCk = (await call('', 'POST', '/api/login', { email: 'prof@conv.test', password: 'cordafina-72' })).cookie;

const stuAdult = (await call(adminCk, 'POST', '/api/students', { name: 'Carla Adulta', birth_date: '1994-05-10', email: 'carla@conv.test', start_date: '2026-01-10' })).body.student;
const stuMinor = (await call(adminCk, 'POST', '/api/students', { name: 'Enzo Menor', birth_date: '2015-06-15', start_date: '2026-01-10' })).body.student;

let profInvite = null, studentInvite = null, guardianInvite = null;

await step('1. Bloqueio de permissão: Professor recebe 403 e sem sessão recebe 401', async () => {
  assert.equal((await call(profCk, 'GET', '/api/admin/invites')).status, 403);
  assert.equal((await call(profCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'professor', email: 'x@conv.test' })).status, 403);
  assert.equal((await call('', 'GET', '/api/admin/invites')).status, 401);
});

await step('2. Emissão para os 4 perfis com validade estrita de 72h e sem simular envio externo', async () => {
  const before = Date.now();
  const rAdmin = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'admin', name: 'Novo Admin', email: 'admin2@conv.test' });
  assert.equal(rAdmin.status, 201);
  const ttlHours = (Date.parse(rAdmin.body.expires_at) - before) / 3600e3;
  assert.ok(ttlHours >= 71.9 && ttlHours <= 72.1, `validade esperada ~72h, obtida ${ttlHours}`);
  assert.equal(rAdmin.body.external_delivery.sent, false, 'sem COMM_* nunca simula envio externo');
  assert.ok(rAdmin.body.invite_link.includes('#/convite?token='));

  const rProf = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'professor', name: 'Prof. Novo', email: 'prof2@conv.test' });
  assert.equal(rProf.status, 201);
  profInvite = rProf.body;

  const rStu = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', name: 'Carla Adulta', email: 'carla@conv.test', student_id: stuAdult.id });
  assert.equal(rStu.status, 201);
  assert.ok(rStu.body.invite_link.includes('/aluno/#/convite?token='));
  studentInvite = rStu.body;

  const rGuard = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'guardian', name: 'Mãe do Enzo', email: 'mae.enzo@conv.test', student_id: stuMinor.id });
  assert.equal(rGuard.status, 201);
  guardianInvite = rGuard.body;
});

// Política etária do Portal (portalAgeBlock): conta PRÓPRIA de menor de 18 anos não é liberada; o caminho é a conta do responsável.
await step('3. Menores de 18 anos: conta própria recusada (409), mesmo com e-mail de responsável; convite do responsável funciona', async () => {
  const badMinor = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', name: 'Enzo Menor', email: 'enzo@conv.test', student_id: stuMinor.id });
  assert.equal(badMinor.status, 409); assert.match(badMinor.body.error, /menores de 18/);
  const withGuardianEmail = await call(adminCk, 'POST', '/api/admin/invites', {
    kind: 'entry', target_role: 'student', name: 'Enzo Menor', email: 'enzo@conv.test',
    student_id: stuMinor.id, guardian_name: 'Mãe do Enzo', guardian_email: 'mae.enzo@conv.test'
  });
  assert.equal(withGuardianEmail.status, 409, 'conta própria de menor não pode nascer de um convite (o Portal não a deixaria entrar)');
  const guardian = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'guardian', name: 'Mãe do Enzo', email: 'mae.enzo@conv.test', student_id: stuMinor.id });
  assert.equal(guardian.status, 201);
});

await step('4. Uso único: 1º consumo cria conta; 2º consumo do mesmo token retorna 410', async () => {
  const chk1 = await call('', 'GET', `/api/invites/public/check?token=${encodeURIComponent(profInvite.token)}`);
  assert.equal(chk1.status, 200);
  assert.equal(chk1.body.valid, true);

  const cons1 = await call('', 'POST', '/api/invites/public/consume', { token: profInvite.token, name: 'Prof. Novo', password: 'novasenha-99' });
  assert.equal(cons1.status, 200);
  assert.equal(cons1.body.ok, true);

  const cons2 = await call('', 'POST', '/api/invites/public/consume', { token: profInvite.token, name: 'Prof. Novo', password: 'novasenha-88' });
  assert.equal(cons2.status, 410);

  const loginNew = await call('', 'POST', '/api/login', { email: 'prof2@conv.test', password: 'novasenha-99' });
  assert.equal(loginNew.status, 200);
});

await step('5. Expiração estrita de 72h bloqueia check e consume com 410', async () => {
  const past = new Date(Date.now() - 5000).toISOString();
  DB.raw.prepare('UPDATE access_invites SET expires_at = ? WHERE id = ?').run(past, guardianInvite.invite.id);

  const chk = await call('', 'GET', `/api/invites/public/check?token=${encodeURIComponent(guardianInvite.token)}`);
  assert.equal(chk.status, 410);
  assert.equal(chk.body.status, 'expirado');

  const cons = await call('', 'POST', '/api/invites/public/consume', { token: guardianInvite.token, password: 'senhamae-123' });
  assert.equal(cons.status, 410);
});

await step('6. Revogação e reemissão (72h) + recuperação de senha (72h) de uso único', async () => {
  // Revoga o convite de Carla
  const rev = await call(adminCk, 'POST', `/api/admin/invites/${studentInvite.invite.id}/revoke`, {});
  assert.equal(rev.status, 200);
  assert.equal((await call('', 'GET', `/api/invites/public/check?token=${encodeURIComponent(studentInvite.token)}`)).status, 410);

  // Reemite para Carla e consome
  const re = await call(adminCk, 'POST', `/api/admin/invites/${studentInvite.invite.id}/reissue`, {});
  assert.equal(re.status, 201);
  const consCarla = await call('', 'POST', '/api/invites/public/consume', { token: re.body.token, password: 'senhacarla-1' });
  assert.equal(consCarla.status, 200);

  // Recuperação de senha (72h) para a conta de portal de Carla
  const rec = await call(adminCk, 'POST', '/api/admin/invites', { kind: 'recovery', target_role: 'student', email: 'carla@conv.test', student_id: stuAdult.id });
  assert.equal(rec.status, 201);
  assert.ok(rec.body.invite_link.includes('/aluno/#/recuperar?token='));

  const recCons = await call('', 'POST', '/api/invites/public/consume', { token: rec.body.token, password: 'senhacarla-2' });
  assert.equal(recCons.status, 200);
  assert.equal((await call('', 'POST', '/api/invites/public/consume', { token: rec.body.token, password: 'senhacarla-3' })).status, 410);

  // Portal (aluno) bloqueado em /api/admin/invites (401)
  const portalCk = (await call('', 'POST', '/api/portal/login', { email: 'carla@conv.test', password: 'senhacarla-2' })).cookie;
  assert.ok(portalCk, 'nova senha após recuperação funciona no login do portal');
  assert.equal((await call(portalCk, 'GET', '/api/admin/invites')).status, 401);

  // Listagem final com contadores por status
  const list = await call(adminCk, 'GET', '/api/admin/invites');
  assert.equal(list.status, 200);
  assert.ok(list.body.counts.utilizado >= 3);
  assert.ok(list.body.counts.expirado >= 1);
  assert.ok(list.body.counts.revogado >= 1);
  assert.ok(list.body.counts.pendente >= 1);
});

if (fails > 0) process.exit(1);
console.log('\nCONVITES E RECUPERAÇÃO 72H OK');
