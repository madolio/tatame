// Testes automatizados: Personalização de Usuário no App (Aluno: nome + foto; Professor/Admin: ícone, cor, visibilidade e notas privadas).
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import W from '../web/_worker.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const env = { DB, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } };

const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, {
    method,
    headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
    body: body != null ? JSON.stringify(body) : undefined
  }), env);
  const j = await r.json().catch(() => null);
  const ckOut = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  return { status: r.status, j, ck: ckOut };
};

// Setup academia + professor + aluno + conta do Portal
const reg = await call('', 'POST', '/api/public/academies/register', {
  academy_name: 'Academia Custom', primary_modality: 'Jiu-Jitsu',
  name: 'Admin Custom', email: 'adm.cz@tatame.test', password: 'Senha-Custom-Admin-1'
});
assert.equal(reg.status, 201);
DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(reg.j.academy.id);
const ckAdm = reg.ck;

const prof = await call(ckAdm, 'POST', '/api/staff', {
  name: 'Prof Custom', email: 'prof.cz@tatame.test', password: 'Senha-Custom-Prof-1', role: 'professor'
});
assert.equal(prof.status, 201);
const ckProf = (await call('', 'POST', '/api/login', { email: 'prof.cz@tatame.test', password: 'Senha-Custom-Prof-1' })).ck;

const stu = await call(ckAdm, 'POST', '/api/students', { name: 'Pedro Original', birth_date: '1995-05-10', start_date: '2026-01-10' });
assert.equal(stu.status, 201);
const sid = stu.j.student.id;

const inv = await call(ckAdm, 'POST', '/api/admin/invites', {
  kind: 'entry', target_role: 'student', email: 'pedro.cz@tatame.test', student_id: sid, name: 'Pedro Original'
});
assert.equal(inv.status, 201);
await call('', 'POST', '/api/invites/public/consume', { token: inv.j.token, password: 'Senha-Pedro-Custom-1', name: 'Pedro Original' });
const ckPortal = (await call('', 'POST', '/api/portal/login', { email: 'pedro.cz@tatame.test', password: 'Senha-Pedro-Custom-1' })).ck;

// 1. Professor personaliza ícone, cor da academia e visibilidade do Portal
const putCz = await call(ckProf, 'PUT', '/api/customization', {
  staff_icon: 'kimono',
  theme: { accent_color: '#3b82f6' },
  visibility: { show_journal: false, show_events: true }
});
assert.equal(putCz.status, 200);
assert.equal(putCz.j.staff_icon, 'kimono');
assert.equal(putCz.j.theme.accent_color, '#3b82f6');
assert.equal(putCz.j.visibility.show_journal, false);

// Validação de cor inválida
assert.equal((await call(ckProf, 'PUT', '/api/customization', { theme: { accent_color: 'azul' } })).status, 400);

// 2. Professor salva nota privada sobre aluno (NUNCA exposta no Portal)
const noteRes = await call(ckProf, 'PUT', `/api/students/${sid}/notes`, { notes: 'Trabalhar defesa de costas (privado)' });
assert.equal(noteRes.status, 200);
assert.equal(noteRes.j.notes, 'Trabalhar defesa de costas (privado)');

// 3. Aluno consulta perfil no Portal: recebe tema/visibilidade, SEM notas privadas
const pGet = await call(ckPortal, 'GET', `/api/portal/students/${sid}/profile`);
assert.equal(pGet.status, 200);
assert.equal(pGet.j.student.name, 'Pedro Original');
assert.equal(pGet.j.student.notes, undefined, 'notas privadas NUNCA são expostas ao aluno');
assert.equal(pGet.j.theme.accent_color, '#3b82f6');
assert.equal(pGet.j.visibility.show_journal, false);

// 4. Aluno atualiza próprio nome e foto de perfil
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const pPut = await call(ckPortal, 'PUT', `/api/portal/students/${sid}/profile`, { name: 'Pedro Atualizado', avatar_url: tinyPng });
assert.equal(pPut.status, 200);
assert.equal(pPut.j.student.name, 'Pedro Atualizado');
assert.equal(pPut.j.student.avatar_url, tinyPng);

// Foto inválida recusada
assert.equal((await call(ckPortal, 'PUT', `/api/portal/students/${sid}/profile`, { avatar_url: 'javascript:alert(1)' })).status, 400);

console.log('ok   personalização Professor/Admin (ícone, cor, visibilidade, notas privadas)');
console.log('ok   personalização Aluno no Portal (nome, foto validada, tema/visibilidade, zero vazamento de notas)');
console.log('\nAPP USER CUSTOMIZATION OK');
