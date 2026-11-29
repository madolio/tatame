// Testes proporcionais da Sprint 2 (Professor): Diário Pedagógico e Radar de Evolução por Turma.
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode();
DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: () => new Response('static') } };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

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
  academy_name: 'Academia Tatame Prof', name: 'Mestre Admin', email: 'admin@dp.test', password: 'cordafina-71', setup_code: SETUP
})).cookie;
await call(adminCk, 'POST', '/api/staff', { name: 'Prof. Alfa', email: 'alfa@dp.test', password: 'cordafina-72', role: 'professor', belt: 'preta' });
await call(adminCk, 'POST', '/api/staff', { name: 'Prof. Beta', email: 'beta@dp.test', password: 'cordafina-73', role: 'professor', belt: 'preta' });
const profA = DB.raw.prepare("SELECT id FROM staff WHERE email = 'alfa@dp.test'").get();
const profB = DB.raw.prepare("SELECT id FROM staff WHERE email = 'beta@dp.test'").get();
const profACk = (await call('', 'POST', '/api/login', { email: 'alfa@dp.test', password: 'cordafina-72' })).cookie;
const profBCk = (await call('', 'POST', '/api/login', { email: 'beta@dp.test', password: 'cordafina-73' })).cookie;

const clsA = (await call(adminCk, 'POST', '/api/classes', { name: 'Gi Manhã Alfa', weekday: 1, start_time: '08:00', end_time: '09:00', modality: 'gi', instructor_id: profA.id })).body;
const clsB = (await call(adminCk, 'POST', '/api/classes', { name: 'No-Gi Noite Beta', weekday: 2, start_time: '20:00', end_time: '21:00', modality: 'nogi', instructor_id: profB.id })).body;

const stu1 = (await call(adminCk, 'POST', '/api/students', { name: 'Bruno Tatame', birth_date: '1995-03-10', start_date: '2025-01-10' })).body.student;
const stu2 = (await call(adminCk, 'POST', '/api/students', { name: 'Lia Tatame', birth_date: '1998-07-20', start_date: '2025-01-10' })).body.student;
await call(adminCk, 'POST', `/api/classes/${clsA.id}/enrollments`, { student_id: stu1.id });
await call(adminCk, 'POST', `/api/classes/${clsA.id}/enrollments`, { student_id: stu2.id });

const lesA = (await call(profACk, 'POST', '/api/lessons', { class_id: clsA.id, date: today, start_time: '08:00', end_time: '09:00', modality: 'gi', student_ids: [stu1.id] })).body;
const lesB = (await call(profBCk, 'POST', '/api/lessons', { class_id: clsB.id, date: today, start_time: '20:00', end_time: '21:00', modality: 'nogi', student_ids: [] })).body;

// Cria um check-in pendente (NÃO confirmado) para stu2 — o Radar NUNCA deve somar isso como presença oficial!
DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status)
  VALUES ('chk-pend-001', ?, ?, ?, 'cls:' || ? || ':' || ?, 'Gi Manhã Alfa', '08:00', '09:00', 'pending')`).run(stu2.id, today, clsA.id, clsA.id, today);

await step('1. Professor A cria e lista Diário da sua turma com conteúdo, movimentos e alunos presentes', async () => {
  const get1 = await call(profACk, 'GET', `/api/lessons/${lesA.id}/journal`);
  assert.equal(get1.status, 200);
  assert.equal(get1.body.can_edit, true);
  assert.equal(get1.body.present_students.length, 1);
  assert.equal(get1.body.present_students[0].name, 'Bruno Tatame');

  const put1 = await call(profACk, 'PUT', `/api/lessons/${lesA.id}/journal`, {
    content: 'Passagem de guarda fechada com postura e controle de quadril.',
    objective: 'Consolidar base e pressão',
    guidance: 'Boa postura coletiva.\n[Aluno: Bruno Tatame] Excelente controle de gola.',
    movements: ['Postura na guarda', 'Abertura de guarda', 'Passagem toreando'],
    technique_ids: [],
    published: true
  });
  assert.equal(put1.status, 200);
  assert.equal(put1.body.journal.published, true);
  assert.deepEqual(put1.body.journal.movements, ['Postura na guarda', 'Abertura de guarda', 'Passagem toreando']);

  const listA = await call(profACk, 'GET', `/api/journal?class_id=${clsA.id}&from=${today}&to=${today}`);
  assert.equal(listA.status, 200);
  assert.equal(listA.body.items.length, 1);
  assert.equal(listA.body.items[0].class_id, clsA.id);
  assert.equal(listA.body.items[0].journal.movements.length, 3);
});

await step('2. Permissões: Professor A não vê nem edita Diário da turma exclusiva do Professor B', async () => {
  const listAAll = await call(profACk, 'GET', `/api/journal?mine=1&from=${today}&to=${today}`);
  assert.equal(listAAll.status, 200);
  assert.ok(!listAAll.body.items.some(i => i.id === lesB.id), 'aula da turma exclusiva do Prof B não aparece na lista do Prof A');

  const putDenied = await call(profACk, 'PUT', `/api/lessons/${lesB.id}/journal`, {
    content: 'Tentativa indevida em aula de outro professor',
    movements: [],
    technique_ids: [],
    published: false
  });
  assert.equal(putDenied.status, 403);
});

await step('3. Radar de Evolução conta APENAS presenças oficiais (ignora check-in pendente), sem dados financeiros e respeita permissão', async () => {
  const rA = await call(profACk, 'GET', `/api/professor/classes/${clsA.id}/radar`);
  assert.equal(rA.status, 200);
  const bruno = rA.body.students.find(s => s.id === stu1.id);
  const lia = rA.body.students.find(s => s.id === stu2.id);
  assert.ok(bruno && lia);
  assert.equal(bruno.official_attendances, 1, 'Bruno tem 1 presença oficial confirmada');
  assert.equal(lia.official_attendances, 0, 'Lia tem 0 presenças oficiais (check-in pendente NÃO somado)');
  assert.ok(['pronto', 'acompanhar', 'em_evolucao'].includes(bruno.readiness_status));
  const rawStr = JSON.stringify(rA.body);
  assert.ok(!/overdue|amount_cents|paid_cents|fin_/.test(rawStr), 'nenhum dado financeiro exposto no radar');

  // Professor A não acessa radar da turma exclusiva do Professor B (403)
  assert.equal((await call(profACk, 'GET', `/api/professor/classes/${clsB.id}/radar`)).status, 403);
  // Admin acessa normalmente
  assert.equal((await call(adminCk, 'GET', `/api/professor/classes/${clsB.id}/radar`)).status, 200);
  // Sem sessão: 401
  assert.equal((await call('', 'GET', `/api/professor/classes/${clsA.id}/radar`)).status, 401);
});

if (fails > 0) process.exit(1);
console.log('\nPROFESSOR DIÁRIO E RADAR OK');
