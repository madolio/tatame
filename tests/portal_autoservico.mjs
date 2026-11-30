// Portal do Aluno Completo (autosserviço): Turmas, Eventos e Evolução por modalidade no Portal.
// Valida: autoatendimento de matrícula/espera/cancelamento em turmas com promoção FIFO, autoinscrição/validação/espera/cancelamento
// em eventos + consulta de resultados, evolução multi-modalidade, projeção fechada (zero PII/outros alunos/ids de equipe),
// IDOR (404), preservação das regras de menor de 18 anos e responsável, aluno trancado, isolamento multiacademia e 501.
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const W = comConviteLink((await import('../web/_worker.js')).default);
const P = p => fileURLToPath(new URL(p, import.meta.url));
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; console.log('ok ', m); };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };

let ipSeq = 1;
async function makeAcademy(name, email) {
  const DB = makeD1();
  DB.load(P('../db/schema.sql'));
  DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://t.test' + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', 'cf-connecting-ip': '203.0.113.' + (ipSeq++ % 240 + 1) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    }), env);
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch {}
    return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const s = await call('', 'POST', '/api/setup', { academy_name: name, name: 'Admin ' + name, email, password: 'cordafina-71', setup_code: code });
  assert.strictEqual(s.status, 201);
  return { DB, env, call, admin: s.cookie };
}

const A = await makeAcademy('Academia Alfa', 'alfa@x.test');
const B = await makeAcademy('Academia Beta', 'beta@x.test');
const { call, admin, DB } = A;

await call(admin, 'POST', '/api/staff', { name: 'Prof. Marcelo', email: 'marcelo@x.test', password: 'senhaprof123', role: 'professor' });
const profId = (await call(admin, 'GET', '/api/state')).body.staff.find(s => s.email === 'marcelo@x.test').id;

const mkStu = o => call(admin, 'POST', '/api/students', { start_date: addDays(today, -200), phone: '11 97777-8888', notes: 'NOTA-INTERNA-' + o.name, ...o }).then(r => r.body.student);
const ana = await mkStu({ name: 'Ana Adulta', belt: 'azul', degrees: 1, sex: 'f', birth_date: yearsAgo(26), weight_kg: 61 });
const bruno = await mkStu({ name: 'Bruno Adulto', belt: 'azul', degrees: 0, sex: 'm', birth_date: yearsAgo(28), weight_kg: 75 });
const teo = await mkStu({ name: 'Teo Menor', belt: 'cinza', degrees: 1, sex: 'm', birth_date: yearsAgo(12), weight_kg: 40 });
const bia = await mkStu({ name: 'Bia Trancada', belt: 'branca', sex: 'f', birth_date: yearsAgo(24), weight_kg: 58, status: 'trancado' });

const issueAndActivate = async (sid, kind, email, name) => {
  const inv = await call(admin, 'POST', `/api/students/${sid}/portal/invite`, { kind, email, ...(name ? { name } : {}) });
  assert.strictEqual(inv.status, 200, JSON.stringify(inv.body));
  const act = await call('', 'POST', '/api/portal/activate', { email, code: inv.body.issued.code, password: 'portal-seguro-2026' });
  assert.strictEqual(act.status, 200, JSON.stringify(act.body));
  return act.cookie;
};
const anaCk = await issueAndActivate(ana.id, 'student', 'ana@p.test');
const brunoCk = await issueAndActivate(bruno.id, 'student', 'bruno@p.test');
const maeCk = await issueAndActivate(teo.id, 'guardian', 'mae@p.test', 'Responsavel Teo');
const biaCk = await issueAndActivate(bia.id, 'student', 'bia@p.test');

// Política etária preservada: conta própria para menor continua bloqueada
const minorSelf = await call(admin, 'POST', `/api/students/${teo.id}/portal/invite`, { kind: 'student', email: 'teo@p.test' });
ok(minorSelf.status === 409 && /menores de 18/.test(minorSelf.body.error), 'regra de menor de 18 anos preservada sem ampliação');

// ---------- 1. Turmas: consulta, matrícula, conflito, fila de espera, cancelamento + promoção FIFO ----------
const c1 = (await call(admin, 'POST', '/api/classes', { name: 'Fundamentos 19h', weekday: 2, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profId, max_capacity: 1 })).body;
const c2 = (await call(admin, 'POST', '/api/classes', { name: 'No-Gi Conflito 19h30', weekday: 2, start_time: '19:30', end_time: '20:30', modality: 'nogi', max_capacity: 10 })).body;

const clsAna0 = await call(anaCk, 'GET', `/api/portal/students/${ana.id}/classes`);
ok(clsAna0.status === 200 && clsAna0.body.classes.length === 2 && clsAna0.body.classes[0].spots_left === 1, 'portal lista turmas com vagas e horários');

// Ana se matricula em c1 (ocupa única vaga)
const eAna = await call(anaCk, 'POST', `/api/portal/students/${ana.id}/classes/${c1.id}/enroll`, {});
ok(eAna.status === 201 && eAna.body.action === 'enrolled' && eAna.body.my_enrollments.length === 1, 'aluna solicita matrícula em turma disponível');
const anaEnrId = eAna.body.my_enrollments[0].id;

// Ana tenta matricular em c2 (conflito de horário) -> 409
ok((await call(anaCk, 'POST', `/api/portal/students/${ana.id}/classes/${c2.id}/enroll`, {})).status === 409, 'conflito de horário bloqueado no portal (409)');

// Bruno tenta c1 sem waitlist -> 409 waitlist_available; com waitlist -> entra em #1
const bFull = await call(brunoCk, 'POST', `/api/portal/students/${bruno.id}/classes/${c1.id}/enroll`, {});
ok(bFull.status === 409 && bFull.body.waitlist_available === true, 'turma lotada no portal retorna 409 com waitlist_available');
const bWl = await call(brunoCk, 'POST', `/api/portal/students/${bruno.id}/classes/${c1.id}/enroll`, { allow_waitlist: true });
ok(bWl.status === 201 && bWl.body.action === 'waitlist' && bWl.body.my_enrollments[0].position === 1, 'aluno entra na lista de espera em #1');

// Bia (trancada) lê turmas, mas não pode se matricular (409)
const biaCls = await call(biaCk, 'GET', `/api/portal/students/${bia.id}/classes`);
ok(biaCls.status === 200 && biaCls.body.can_enroll === false, 'aluna trancada vê turmas com can_enroll=false');
ok((await call(biaCk, 'POST', `/api/portal/students/${bia.id}/classes/${c2.id}/enroll`, {})).status === 409, 'aluna trancada não pode se matricular (409)');

// IDOR: Bruno não pode ver nem cancelar matrícula da Ana (404)
ok((await call(brunoCk, 'GET', `/api/portal/students/${ana.id}/classes`)).status === 404, 'IDOR turmas GET: outro aluno recebe 404');
ok((await call(brunoCk, 'POST', `/api/portal/students/${bruno.id}/classes/${anaEnrId}/cancel`, {})).status === 404, 'IDOR turmas cancel: matrícula de outro aluno recebe 404');

// Ana cancela matrícula -> Bruno é promovido automaticamente da fila FIFO!
const anaCancel = await call(anaCk, 'POST', `/api/portal/students/${ana.id}/classes/${anaEnrId}/cancel`, {});
ok(anaCancel.status === 200 && anaCancel.body.my_enrollments.length === 0 && anaCancel.body.history.length === 1, 'cancelamento no portal registra histórico');
const brunoAfter = await call(brunoCk, 'GET', `/api/portal/students/${bruno.id}/classes`);
ok(brunoAfter.body.my_enrollments.length === 1 && brunoAfter.body.my_enrollments[0].status === 'enrolled', 'cancelamento no portal promove automaticamente 1º da fila de espera');

// Responsável matricula Teo em c2
const teoEnr = await call(maeCk, 'POST', `/api/portal/students/${teo.id}/classes/${c2.id}/enroll`, {});
ok(teoEnr.status === 201 && teoEnr.body.my_enrollments.length === 1, 'responsável matricula aluno vinculado em turma');

// ---------- 2. Eventos: consulta, categorias, critérios, inscrição, espera, cancelamento e resultados ----------
const evDate = addDays(today, 25);
const evDraft = (await call(admin, 'POST', '/api/events', { name: 'Evento Rascunho Secreto', modality: 'Jiu-jitsu (Gi)', event_date: evDate, start_time: '09:00' })).body.event;
const evPub = (await call(admin, 'POST', '/api/events', { name: 'Copa Portal Tatame', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', location: 'Ginásio Central', event_date: evDate, start_time: '09:00', end_time: '17:00', max_participants: 2, publish: true })).body.event;
const catMasc = (await call(admin, 'POST', `/api/events/${evPub.id}/categories`, { name: 'Adulto Masc Leve', sex: 'm', belt_filter: ['azul'], min_age: 18, max_age: 35, min_weight_kg: 65, max_weight_kg: 76, max_participants: 1 })).body.category;
const catFem = (await call(admin, 'POST', `/api/events/${evPub.id}/categories`, { name: 'Adulto Fem Livre', sex: 'f', belt_filter: ['branca', 'azul'], min_age: 18 })).body.category;

const evAna0 = await call(anaCk, 'GET', `/api/portal/students/${ana.id}/events`);
ok(evAna0.status === 200 && evAna0.body.events.length === 1 && evAna0.body.events[0].id === evPub.id, 'portal exibe apenas eventos publicados (oculta rascunhos)');
const cM = evAna0.body.events[0].categories.find(c => c.id === catMasc.id);
const cF = evAna0.body.events[0].categories.find(c => c.id === catFem.id);
ok(cM.eligible === false && cF.eligible === true, 'elegibilidade por categoria calculada no servidor sem expor PII');

// Ana tenta inscrever-se em categoria masculina -> 409; em feminina -> 201
ok((await call(anaCk, 'POST', `/api/portal/students/${ana.id}/events/${evPub.id}/register`, { category_id: catMasc.id })).status === 409, 'categoria incompatível bloqueada no portal (409)');
const rAna = await call(anaCk, 'POST', `/api/portal/students/${ana.id}/events/${evPub.id}/register`, { category_id: catFem.id });
ok(rAna.status === 201 && rAna.body.events[0].my_registration.status === 'registered' && rAna.body.events[0].my_registration.can_cancel === true, 'aluna se inscreve em categoria elegível');
const anaRegId = rAna.body.events[0].my_registration.id;

// Inscrição duplicada -> 409
ok((await call(anaCk, 'POST', `/api/portal/students/${ana.id}/events/${evPub.id}/register`, { category_id: catFem.id })).status === 409, 'inscrição duplicada em evento bloqueada (409)');

// Bruno se inscreve na categoria masculina (ocupa última vaga do evento)
const rBruno = await call(brunoCk, 'POST', `/api/portal/students/${bruno.id}/events/${evPub.id}/register`, { category_id: catMasc.id });
ok(rBruno.status === 201 && rBruno.body.events[0].is_full === true, 'Bruno ocupa última vaga do evento');
const brunoRegId = rBruno.body.events[0].my_registration.id;

// Equipe confirma presença e registra 1º lugar de Bruno -> Bruno não pode mais cancelar, mas vê seu ouro no portal
await call(admin, 'POST', `/api/events/${evPub.id}/registrations/${brunoRegId}/checkin`, { checked_in: true });
await call(admin, 'POST', `/api/events/${evPub.id}/results`, { registration_id: brunoRegId, outcome: 'podium', placement: 1, notes: 'NOTA-INTERNA-RESULTADO' });
ok((await call(brunoCk, 'POST', `/api/portal/students/${bruno.id}/events/${brunoRegId}/cancel`, {})).status === 409, 'inscrição com check-in/resultado não pode ser cancelada pelo portal (409)');
const evBruno = await call(brunoCk, 'GET', `/api/portal/students/${bruno.id}/events`);
ok(evBruno.body.summary.gold === 1 && evBruno.body.results.length === 1 && evBruno.body.results[0].placement === 1 && !evBruno.text.includes('NOTA-INTERNA-RESULTADO'), 'resultado/pódio aparece no portal sem vazar notas internas');

// Ana cancela sua inscrição antes do check-in -> 200
const anaEvCanc = await call(anaCk, 'POST', `/api/portal/students/${ana.id}/events/${anaRegId}/cancel`, {});
ok(anaEvCanc.status === 200 && anaEvCanc.body.action === 'cancelled' && anaEvCanc.body.events[0].my_registration === null, 'cancelamento de inscrição em evento permitido enquanto aberto e sem check-in');

// ---------- 3. Evolução por modalidade no Portal ----------
const gSys = (await call(admin, 'POST', '/api/grad/systems', { modality: 'Judô', name: 'Faixas Judô', levels: [{ name: 'Branca', degrees: 0 }, { name: 'Cinza', degrees: 0 }] })).body.system;
const gEnr = (await call(admin, 'POST', '/api/grad/enrollments', { request_id: 'req-p-evo-1', student_id: ana.id, system_id: gSys.id, level_id: gSys.levels[0].id, since: addDays(today, -90), note: 'NOTA-EVOLUCAO-SECRETA' })).body.enrollment;
await call(admin, 'POST', '/api/grad/evaluations', { request_id: 'req-p-evo-2', enrollment_id: gEnr.id, result: 'aprovado', notes: 'NOTA-AVAL-SECRETA' });

const evoAna = await call(anaCk, 'GET', `/api/portal/students/${ana.id}/evolution`);
ok(evoAna.status === 200 && evoAna.body.trajectories.length === 1 && evoAna.body.trajectories[0].modality === 'Judô' && evoAna.body.evaluations.length === 1, 'evolução por modalidade e avaliações visíveis no portal');
ok(!evoAna.text.includes('NOTA-EVOLUCAO-SECRETA') && !evoAna.text.includes('NOTA-AVAL-SECRETA'), 'evolução no portal não vaza notas internas da equipe');

// ---------- 4. Projeção fechada e isolamento (outros alunos, PII, equipe, multiacademia) ----------
const dumpAna = (await call(anaCk, 'GET', `/api/portal/students/${ana.id}/classes`)).text
  + (await call(anaCk, 'GET', `/api/portal/students/${ana.id}/events`)).text
  + (await call(anaCk, 'GET', `/api/portal/students/${ana.id}/evolution`)).text;
const leaked = ['Bruno Adulto', 'Teo Menor', 'Bia Trancada', bruno.id, teo.id, bia.id, profId, 'marcelo@x.test', '97777', 'NOTA-INTERNA', 'Evento Rascunho Secreto', 'birth_date'].filter(x => dumpAna.includes(x));
ok(leaked.length === 0, 'nenhuma resposta do portal vaza dados de outros alunos, rascunhos, PII ou ids da equipe' + (leaked.length ? ': ' + leaked.join(', ') : ''));

// Multiacademia: conta da Academia Alfa não funciona em Beta (401)
const betaTry = await B.call(anaCk, 'GET', `/api/portal/students/${ana.id}/classes`);
ok(betaTry.status === 401, 'isolamento multiacademia: sessão do portal de Alfa é recusada (401) em Beta');

// Degradação 501 sem tabelas 012/013
const C = await makeAcademy('Academia Antiga', 'antiga@x.test');
const cStu = (await C.call(C.admin, 'POST', '/api/students', { name: 'Joao Antigo', birth_date: yearsAgo(25), start_date: addDays(today, -30) })).body.student;
const cInv = (await C.call(C.admin, 'POST', `/api/students/${cStu.id}/portal/invite`, { kind: 'student', email: 'joao@c.test' })).body.issued;
const cCk = (await C.call('', 'POST', '/api/portal/activate', { email: 'joao@c.test', code: cInv.code, password: 'portal-seguro-2026' })).cookie;
C.DB.raw.exec(fs.readFileSync(P('../db/rollbacks/013_eventos_campeonatos.down.sql'), 'utf8'));
C.DB.raw.exec(fs.readFileSync(P('../db/rollbacks/012_turmas_matriculas.down.sql'), 'utf8'));
ok((await C.call(cCk, 'GET', `/api/portal/students/${cStu.id}/classes`)).status === 501, 'sem 012: /api/portal/students/:id/classes responde 501');
ok((await C.call(cCk, 'GET', `/api/portal/students/${cStu.id}/events`)).status === 501, 'sem 013: /api/portal/students/:id/events responde 501');
ok((await C.call(cCk, 'GET', `/api/portal/students/${cStu.id}`)).status === 200, 'sem 012/013: Início do portal continua 200');

console.log(`\nPORTAL DO ALUNO COMPLETO (AUTOSSERVIÇO) OK (${passed} verificações)`);
