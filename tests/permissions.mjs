// Matriz de acesso: para cada rota da API e cada perfil (anônimo, professor, administrador), o resultado esperado.
// Também confere que toda rota declarada no Worker aparece aqui, para uma rota nova não entrar sem regra.
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const W = (await import('../web/_worker.js')).default;
const DB = makeD1();
DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url))); DB.load(fileURLToPath(new URL('../db/seed_tecnicas.sql', import.meta.url)));
const env = { DB, TATAME_BILLING_SANDBOX: '1', ASSETS: { fetch: () => new Response('static') } };
const call = async (ck, method, path, body) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null), cookie: sc };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const ago = d => new Date(Date.parse(today) - d * 864e5).toISOString().slice(0, 10);
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };

// ---------- cenário ----------
const setupCode = generateCode(); DB.raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Matriz', name: 'Admin', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professor', email: 'prof@x.com', password: 'senhaprof1', role: 'professor' });
await call(admin, 'POST', '/api/staff', { name: 'Professora Dois', email: 'prof2@x.com', password: 'senhaprof2', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'prof@x.com', password: 'senhaprof1' })).cookie;
const prof2 = (await call('', 'POST', '/api/login', { email: 'prof2@x.com', password: 'senhaprof2' })).cookie;
const staffId = (await call(admin, 'GET', '/api/state')).body.staff.find(s => s.email === 'prof2@x.com').id;
const stu = (await call(admin, 'POST', '/api/students', { name: 'Aluno Base', belt: 'azul', degrees: 1, start_date: ago(400), belt_since: ago(400), degree_since: ago(200) })).body.student;
const stuProf = (await call(prof, 'POST', '/api/students', { name: 'Aluno Do Prof', start_date: ago(30) })).body.student;
const cls = (await call(admin, 'POST', '/api/classes', { name: 'Turma', weekday: 1, start_time: '19:00', end_time: '20:00' })).body;
const clsEnr = (await call(admin, 'POST', '/api/classes', { name: 'Turma Matrícula Matriz', weekday: 3, start_time: '09:00', end_time: '10:00', max_capacity: 1 })).body;
const enrMain = (await call(admin, 'POST', `/api/classes/${clsEnr.id}/enrollments`, { student_id: stu.id })).body.enrollment;
const enrWait = (await call(admin, 'POST', `/api/classes/${clsEnr.id}/enrollments`, { student_id: stuProf.id, allow_waitlist: true })).body.enrollment;
const lessonAdmin = (await call(admin, 'POST', '/api/lessons', { date: ago(3), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] })).body;
const lessonProf = (await call(prof, 'POST', '/api/lessons', { date: ago(2), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] })).body;
const lessonJournal = (await call(admin, 'POST', '/api/lessons', { date: ago(4), start_time: '18:00', end_time: '19:00', student_ids: [stu.id] })).body;   // Diário de Aulas: aula do admin, nunca excluída pela matriz
const lessonProfOld = (await call(prof, 'POST', '/api/lessons', { date: ago(20), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] })).body;
DB.raw.prepare("UPDATE lessons SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 10 * 864e5).toISOString(), lessonProfOld.id);
const promoByAdmin = (await call(admin, 'POST', `/api/students/${stu.id}/promote`, { kind: 'grau', override: true })).body.promotions[0];
const promoByProf = (await call(prof, 'POST', `/api/students/${stuProf.id}/promote`, { kind: 'grau', override: true })).body.promotions[0];
const tech = (await call(admin, 'POST', '/api/techniques', { name: 'Técnica da matriz', category: 'Guarda' })).body;
const lead = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Base', phone: '11 97777-0000', source: 'whatsapp' })).body.lead;   // CRM-02
const leadDel = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Para Excluir', email: 'excluir@x.com', source: 'site' })).body.lead;
// CRM-04: funil e interações. NOW = data e hora locais da academia (como o campo datetime-local da tela).
const NOW = (p => `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`)(Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(Date.now() - 60e3)).map(x => [x.type, x.value])));
const STG = n => `0c7a0000-0000-4000-8000-00000000000${n}`;
const leadMove = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Funil', phone: '11 97777-1111', source: 'site' })).body.lead;
const leadLose = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Perda', phone: '11 97777-2222', source: 'site' })).body.lead;
const noteByAdmin = n => call(admin, 'POST', `/api/crm/leads/${leadMove.id}/interactions`, { kind: 'nota', body: `nota da matriz ${n}`, occurred_at: NOW }).then(r => r.body.interaction);
const intAdmin = await noteByAdmin(1), intAdmin2 = await noteByAdmin(2);
// CRM-05: tarefas. Do administrador para a Professora Dois (o professor da matriz não é autor nem responsável) e uma para o professor.
const TODAY = NOW.slice(0, 10), profId = (await call(admin, 'GET', '/api/state')).body.staff.find(s => s.email === 'prof@x.com').id;
const taskBy = (assignee, n) => call(admin, 'POST', '/api/crm/tasks', { student_id: stu.id, title: `tarefa da matriz ${n}`, due_date: TODAY, assignee_id: assignee }).then(r => r.body.task);
const taskAdmin = await taskBy(staffId, 1), taskAdmin2 = await taskBy(staffId, 2), taskProf = await taskBy(profId, 3);
// CRM-06: conversão. Um interessado para o professor converter (aluno novo) e outro para o admin vincular a um aluno existente.
const leadConvP = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Conversao Prof', phone: '11 97777-3333', source: 'site' })).body.lead;
const leadConvA = (await call(admin, 'POST', '/api/crm/leads', { name: 'Lead Conversao Admin', phone: '11 97777-4444', source: 'site' })).body.lead;
const stuConv = (await call(admin, 'POST', '/api/students', { name: 'Aluno Para Vincular', start_date: ago(10) })).body.student;
// CRM-07: retenção. Um contato do administrador com um aluno (o professor não é autor) e um aluno inativo para reativar.
const stuRet = (await call(admin, 'POST', '/api/students', { name: 'Aluno Retencao', start_date: ago(30) })).body.student;
const stuOff = (await call(admin, 'POST', '/api/students', { name: 'Aluno Inativo', start_date: ago(60), status: 'inativo' })).body.student;
// EST-01: uma categoria, um produto com duas variações (saldo inicial) e uma compra do administrador.
const stkCat = (await call(admin, 'POST', '/api/stock/categories', { name: 'Quimonos' })).body.category;
const stkProd = (await call(admin, 'POST', '/api/stock/products', { name: 'Quimono Matriz', category_id: stkCat.id, variants: [{ name: 'A2', initial_qty: 50 }, { name: 'A3', initial_qty: 5 }] })).body.product_id;
const [stkA2, stkA3] = (await call(admin, 'GET', `/api/stock/products/${stkProd}`)).body.variants;
// FIN-01: cenário do financeiro (só o administrador opera).
const finPlan = (await call(admin, 'POST', '/api/fin/plans', { name: 'Plano Matriz', amount_cents: 15000 })).body.plan;
const finSub = (await call(admin, 'POST', '/api/fin/subscriptions', { student_id: stu.id, plan_id: finPlan.id })).body.subscription;
const finCh = (await call(admin, 'POST', '/api/fin/charges', { student_id: stu.id, description: 'Taxa matriz', due_date: today, amount_cents: 5000 })).body.charge;
const finCh2 = (await call(admin, 'POST', '/api/fin/charges', { student_id: stu.id, description: 'Taxa matriz 2', due_date: today, amount_cents: 3000 })).body.charge;
const finPay = (await call(admin, 'POST', '/api/fin/payments', { charge_id: finCh.id, amount_cents: 1000, method: 'pix' })).body.payment;
const finCat = (await call(admin, 'POST', '/api/fin/expense-categories', { name: 'Categoria Matriz' })).body.category;
const finExpR = (await call(admin, 'POST', '/api/fin/expenses', { description: 'Conta matriz', category_id: finCat.id, amount_cents: 1000, due_date: today, recurring: true })).body;
const finExp = finExpR.expense;
const stkMov = (await call(admin, 'POST', '/api/stock/movements', { request_id: 'req-matriz-0001', variant_id: stkA2.id, kind: 'compra', quantity: 2 })).body.movement;
// GRD-01: um sistema (com uma faixa sem uso), duas trajetórias, três avaliações agendadas e uma realizada.
const grdSys = (await call(admin, 'POST', '/api/grad/systems', { modality: 'Jiu-jitsu', name: 'Matriz', levels: [{ name: 'Branca', degrees: 4 }, { name: 'Azul', degrees: 4 }, { name: 'Sobra' }], criteria: [{ name: 'Técnica' }] })).body.system;
const [grdB, grdA, grdS] = grdSys.levels, grdC = grdSys.criteria[0];
const grdE1 = (await call(admin, 'POST', '/api/grad/enrollments', { request_id: 'req-grd-mat-0001', student_id: stu.id, system_id: grdSys.id, level_id: grdB.id, since: ago(100) })).body.enrollment;
const grdE2 = (await call(admin, 'POST', '/api/grad/enrollments', { request_id: 'req-grd-mat-0002', student_id: stuOff.id, system_id: grdSys.id, level_id: grdB.id, since: ago(100) })).body.enrollment;
const grdEv = async b => (await call(admin, 'POST', '/api/grad/evaluations', { enrollment_id: grdE1.id, ...b })).body.evaluation;
const grdA1 = await grdEv({ request_id: 'req-grd-mat-0003', status: 'agendada', scheduled_for: ago(-5) }), grdA2 = await grdEv({ request_id: 'req-grd-mat-0004', status: 'agendada', scheduled_for: ago(-6) });
const grdA3 = await grdEv({ request_id: 'req-grd-mat-0005', status: 'agendada', scheduled_for: ago(-7) }), grdR1 = await grdEv({ request_id: 'req-grd-mat-0006', result: 'aprovado' });
const retAdmin = (await call(admin, 'POST', `/api/students/${stuRet.id}/interactions`, { kind: 'ligacao', body: 'ligação da matriz', occurred_at: NOW, outcome: 'sem_resposta' })).body.interaction;

// Mural de avisos (011): um aviso do administrador (o professor não é autor) e dois do professor (ele edita e exclui os seus).
const noticeBy = (ck, n) => call(ck, 'POST', '/api/notices', { title: `Aviso da matriz ${n}`, body: 'Texto do aviso.' }).then(r => r.body.notice);
const noticeAdmin = await noticeBy(admin, 1), noticeProf = await noticeBy(prof, 2), noticeProfDel = await noticeBy(prof, 3);

// Eventos e campeonatos (013): equipe cria/edita/publica/encerra/inscreve/registra presença e resultados; cancelar, reabrir e excluir categoria vazia só o administrador.
const evDraft = (await call(admin, 'POST', '/api/events', { name: 'Copa Matriz Rascunho', modality: 'Jiu-jitsu (Gi)', event_date: ago(-15), start_time: '09:00', end_time: '17:00', max_participants: 1 })).body.event;
const evPub = (await call(admin, 'POST', '/api/events', { name: 'Copa Matriz Publicada', modality: 'Jiu-jitsu (Gi)', event_date: ago(-20), start_time: '09:00', end_time: '17:00', max_participants: 1, publish: true })).body.event;
const evCat = (await call(admin, 'POST', `/api/events/${evPub.id}/categories`, { name: 'Adulto Livre' })).body.category;
const evCatEmpty = (await call(admin, 'POST', `/api/events/${evPub.id}/categories`, { name: 'Categoria Vazia' })).body.category;
const evReg1 = (await call(admin, 'POST', `/api/events/${evPub.id}/registrations`, { student_id: stu.id, category_id: evCat.id })).body.registration;
const evRegW = (await call(admin, 'POST', `/api/events/${evPub.id}/registrations`, { student_id: stuProf.id, category_id: evCat.id, allow_waitlist: true })).body.registration;
const evResAdmin = (await call(admin, 'POST', `/api/events/${evPub.id}/results`, { registration_id: evReg1.id, outcome: 'podium', placement: 1 })).body.result;
const evCancel = (await call(admin, 'POST', '/api/events', { name: 'Copa Cancelar', modality: 'Jiu-jitsu (Gi)', event_date: ago(-25), start_time: '10:00' })).body.event;
// Comunicação e automações (015): comunicado enviado à equipe, um agendado pelo administrador (professor não cancela o de outro autor) e caixa de entrada.
const commCamp = (await call(admin, 'POST', '/api/comm/campaigns', { title: 'Comunicado Equipe Matriz', body: 'Reunião geral.', category: 'equipe', audience_type: 'staff' })).body.campaign;
const commSchedAdmin = (await call(admin, 'POST', '/api/comm/campaigns', { title: 'Agendado Admin', body: 'Lembrete programado.', audience_type: 'individual', segment: { student_ids: [stu.id] }, scheduled_for: `${ago(-5)}T10:00` })).body.campaign;
const commStaffDelivId = (await call(prof, 'GET', '/api/comm/inbox')).body.items[0].id;

// ---------- tabela ----------
// esperado: 'ok' = 2xx; número = status exato. Ordem: anônimo, professor, administrador.
// Linhas marcadas com "efeito" alteram dados; são executadas só pelo perfil que pode, por último, para não quebrar as outras.
const T = [
  ['GET', '/api/health', null, ['ok', 'ok', 'ok']],
  ['GET', '/api/status', null, ['ok', 'ok', 'ok']],
  ['POST', '/api/setup', { academy_name: 'X', name: 'Y', email: 'z@x.com', password: 'cordafina-71', setup_code: setupCode }, [409, 409, 409]],
  ['POST', '/api/login', { email: 'nao@x.com', password: 'senhaerrada' }, [401, 401, 401]],
  ['POST', '/api/reset', { email: 'nao@x.com', code: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A', password: 'senhanova123' }, [400, 400, 400]],
  ['POST', '/api/logout-all', null, [401, 'skip', 'skip']],
  ['POST', '/api/logout', null, ['ok', 'skip', 'skip']],
  ['GET', '/api/me', null, [401, 'ok', 'ok']],
  ['PUT', '/api/me/password', { current: 'x', password: 'senhanova123' }, [401, 400, 400]],
  ['GET', '/api/state', null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}`, null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}/delete-preview`, null, [401, 403, 'ok']],
  ['POST', '/api/students', { name: 'Novo Aluno', start_date: ago(1), belt: 'roxa', belt_since: ago(100), imported_classes_belt: 10 }, [401, 'ok', 'ok']],
  ['PUT', `/api/students/${stu.id}`, { name: 'Aluno Base', start_date: ago(400), phone: '11 99999-0000' }, [401, 'ok', 'ok']],
  ['PUT', `/api/students/${stu.id}`, { name: 'Aluno Base', start_date: ago(400), belt_since: ago(300) }, [401, 403, 'ok']],
  ['PUT', `/api/students/${stu.id}`, { name: 'Aluno Base', start_date: ago(400), imported_classes_belt: 50, imported_classes_degree: 5 }, [401, 403, 'ok']],
  ['PUT', `/api/students/${stu.id}/skills`, { technique_id: tech.id, level: 2 }, [401, 'ok', 'ok']],
  ['POST', `/api/students/${stu.id}/promote`, { kind: 'grau', override: true }, [401, 'ok', 'ok']],
  ['DELETE', `/api/promotions/${promoByProf.id}`, null, [401, 'ok', 'skip']],
  ['DELETE', `/api/promotions/${promoByAdmin.id}`, null, [401, 403, 'skip']],
  ['GET', '/api/classes', null, [401, 'ok', 'ok']],
  ['GET', `/api/classes/${clsEnr.id}`, null, [401, 'ok', 'ok']],
  ['GET', `/api/classes/${clsEnr.id}/enrollments`, null, [401, 'ok', 'ok']],
  ['POST', `/api/classes/${clsEnr.id}/enrollments`, { student_id: stuRet.id, allow_waitlist: true }, [401, 'ok', 'skip']],
  ['POST', `/api/classes/${clsEnr.id}/enrollments/${enrMain.id}/cancel`, {}, [401, 'ok', 'skip']],
  ['POST', `/api/classes/${clsEnr.id}/enrollments/${enrWait.id}/promote`, {}, [401, 'skip', 'ok']],
  ['POST', '/api/classes', { name: 'Outra', weekday: 2, start_time: '07:00', end_time: '08:00' }, [401, 'ok', 'ok']],
  ['PUT', `/api/classes/${cls.id}`, { name: 'Turma', weekday: 1, start_time: '19:00', end_time: '20:00' }, [401, 'ok', 'ok']],
  ['DELETE', `/api/classes/${cls.id}`, null, [401, 403, 'ok']],
  ['GET', `/api/agenda?from=${ago(3)}&to=${ago(0)}`, null, [401, 'ok', 'ok']],
  ['GET', '/api/agenda', null, [401, 400, 400]],
  ['POST', '/api/agenda/exceptions', {}, [401, 400, 400]],   // cancelamento (004): corpo vazio = 400 logado, 401 anônimo; regras por perfil em tests/agenda_cancel.mjs
  ['GET', '/api/agenda?from=2026-01-01&to=2026-12-31', null, [401, 400, 400]],
  ['GET', '/api/lessons', null, [401, 'ok', 'ok']],
  ['POST', '/api/lessons', { date: ago(1), start_time: '10:00', end_time: '11:00', student_ids: [] }, [401, 'ok', 'ok']],
  ['GET', `/api/lessons/${lessonAdmin.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/lessons/${lessonAdmin.id}`, { date: ago(3), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] }, [401, 403, 'ok']],
  ['PUT', `/api/lessons/${lessonProfOld.id}`, { date: ago(20), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] }, [401, 403, 'ok']],
  ['PUT', `/api/lessons/${lessonProf.id}`, { date: ago(2), start_time: '19:00', end_time: '20:00', student_ids: [stu.id] }, [401, 'ok', 'ok']],
  ['DELETE', `/api/lessons/${lessonProf.id}`, null, [401, 'ok', 'skip']],
  ['DELETE', `/api/lessons/${lessonProfOld.id}`, null, [401, 403, 'ok']],
  ['DELETE', `/api/lessons/${lessonAdmin.id}`, null, [401, 403, 'ok']],
  ['POST', '/api/techniques', { name: 'Técnica nova', category: 'Guarda' }, [401, 403, 'ok']],
  ['PUT', `/api/techniques/${tech.id}`, { name: 'Técnica da matriz', category: 'Guarda' }, [401, 403, 'ok']],
  ['DELETE', `/api/techniques/${tech.id}`, null, [401, 403, 'skip']],
  ['PUT', '/api/rules', { rules: [{ belt: 'branca', degree_months: 3, degree_classes: 24, belt_months: 12, belt_classes: 120, curriculum_pct: 70, next_min_age: 16 }] }, [401, 403, 'ok']],
  ['PUT', '/api/settings', { academy_name: 'Academia Matriz' }, [401, 403, 'ok']],
  // Regra de negócio: professor cadastra PROFESSOR (papel padrão ou explícito); administrador, só o administrador cria.
  ['POST', '/api/staff', { name: 'Mais Um', email: 'm@x.com', password: 'cordafina-71' }, [401, 'skip', 'ok']],
  ['POST', '/api/staff', { name: 'Prof Pelo Prof', email: 'pp@x.com', password: 'cordafina-72' }, [401, 'ok', 'skip']],
  ['POST', '/api/staff', { name: 'Prof Explicito', email: 'pe@x.com', password: 'cordafina-73', role: 'professor' }, [401, 'ok', 'skip']],
  ['POST', '/api/staff', { name: 'Admin Pelo Prof', email: 'ap@x.com', password: 'cordafina-74', role: 'admin' }, [401, 403, 'skip']],
  ['POST', '/api/staff', { name: 'Admin Pelo Admin', email: 'aa@x.com', password: 'cordafina-75', role: 'admin' }, [401, 'skip', 'ok']],
  // Equipe: professor cadastra professor (nunca administrador); administrador cadastra os dois. Editar, papel, senha e
  // desativação (PUT) continuam só do administrador. Regras e corridas em tests/staff_create.mjs.
  ['POST', '/api/staff', { name: 'Professor da Matriz', email: 'pm1@x.com', password: 'cordafina-71', role: 'professor' }, [401, 'ok', 'skip']],
  ['POST', '/api/staff', { name: 'Professor da Matriz Dois', email: 'pm2@x.com', password: 'cordafina-72', role: 'professor' }, [401, 'skip', 'ok']],
  ['POST', '/api/staff', { name: 'Sem Papel', email: 'pm3@x.com', password: 'cordafina-73' }, [401, 'ok', 'skip']],
  ['POST', '/api/staff', { name: 'Admin da Matriz', email: 'am@x.com', password: 'cordafina-74', role: 'admin' }, [401, 403, 'ok']],
  ['POST', '/api/staff', { name: 'Papel Inválido', email: 'pi@x.com', password: 'cordafina-75', role: 'root' }, [401, 400, 400]],
  ['PUT', `/api/staff/${staffId}`, { name: 'Professora Dois' }, [401, 403, 'ok']],
  ['PUT', `/api/staff/${staffId}`, { role: 'admin' }, [401, 403, 'skip']],
  ['PUT', `/api/staff/${staffId}`, { password: 'cordafina-senha-nova' }, [401, 403, 'skip']],
  ['PUT', `/api/staff/${staffId}`, { active: false }, [401, 403, 'skip']],
  ['GET', '/api/export/alunos.csv', null, [401, 403, 'ok']],
  // Portal do Aluno (P2): sessão própria (cookie tatame_pid). O cookie da EQUIPE nunca autentica no portal: professor e admin = 401.
  ['POST', '/api/portal/activate', { email: 'nao@x.com', code: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A', password: 'senhanova123' }, [410, 410, 410]],   // convite por código desativado
  ['POST', '/api/portal/login', { email: 'nao@x.com', password: 'senhaerrada' }, [401, 401, 401]],
  ['POST', '/api/portal/logout', null, ['ok', 'ok', 'ok']],
  ['GET', '/api/portal/me', null, [401, 401, 401]],
  ['POST', '/api/portal/password', { current: 'x', password: 'senhanova123' }, [401, 401, 401]],
  ['POST', '/api/portal/logout-all', null, [401, 401, 401]],
  ['GET', '/api/portal/nao-existe', null, [401, 401, 401]],
  // Portal do Aluno (P4): leituras só com sessão do portal; a sessão da equipe não abre dados de aluno por aqui.
  ['GET', `/api/portal/students/${stu.id}`, null, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/agenda`, null, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/attendance`, null, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/progress`, null, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/journal`, null, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/classes`, null, [401, 401, 401]],
  ['POST', `/api/portal/students/${stu.id}/classes/${clsEnr.id}/enroll`, {}, [401, 401, 401]],
  ['POST', `/api/portal/students/${stu.id}/classes/00000000-0000-4000-8000-000000000000/cancel`, {}, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/events`, null, [401, 401, 401]],
  ['POST', `/api/portal/students/${stu.id}/events/${evPub.id}/register`, {}, [401, 401, 401]],
  ['POST', `/api/portal/students/${stu.id}/events/00000000-0000-4000-8000-000000000000/cancel`, {}, [401, 401, 401]],
  ['GET', `/api/portal/students/${stu.id}/evolution`, null, [401, 401, 401]],
  ['GET', '/api/portal/messages', null, [401, 401, 401]],
  // Termo de Responsabilidade e PAR-Q (018): rotas do Portal exigem sessão do Portal (a da equipe não vale); o interruptor é do administrador.
  ['GET', '/api/portal/terms', null, [401, 401, 401]],
  ['POST', '/api/portal/terms/accept', {}, [401, 401, 401]],
  ['POST', '/api/portal/messages/00000000-0000-4000-8000-000000000000/read', {}, [401, 401, 401]],
  // Diário de Aulas (equipe). Escrever: professor da aula, quem a registrou ou admin (a aula da matriz foi registrada pelo admin).
  ['GET', '/api/journal', null, [401, 'ok', 'ok']],
  ['GET', `/api/lessons/${lessonJournal.id}/journal`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/lessons/${lessonJournal.id}/journal`, { content: 'Conteúdo da aula de teste.' }, [401, 403, 'ok']],
  // Check-in pelo portal (007): lista e decisão são da equipe; regras de autoria, duplicidade e concorrência em tests/checkin_requests.mjs.
  ['GET', '/api/checkin/requests', null, [401, 'ok', 'ok']],
  // Mural de avisos (011): equipe lê e publica; editar e excluir = autor em até 7 dias ou administrador. Portal: só com sessão do portal.
  ['GET', '/api/notices', null, [401, 'ok', 'ok']],
  ['POST', '/api/notices', { title: 'Aviso novo', body: 'Texto.', audience: 'responsaveis' }, [401, 'ok', 'ok']],
  ['PUT', `/api/notices/${noticeAdmin.id}`, { title: 'Aviso do admin editado' }, [401, 403, 'ok']],
  ['PUT', `/api/notices/${noticeProf.id}`, { title: 'Aviso do professor editado' }, [401, 'ok', 'ok']],
  ['DELETE', `/api/notices/${noticeAdmin.id}`, null, [401, 403, 'skip']],
  ['DELETE', `/api/notices/${noticeProfDel.id}`, null, [401, 'ok', 'skip']],
  ['DELETE', `/api/notices/${noticeProf.id}`, null, [401, 'skip', 'ok']],
  ['GET', '/api/portal/notices', null, [401, 401, 401]],
  ['POST', '/api/checkin/requests/00000000-0000-4000-8000-000000000000/confirm', null, [401, 404, 404]],
  ['POST', '/api/checkin/requests/00000000-0000-4000-8000-000000000000/reject', null, [401, 404, 404]],
  ['GET', `/api/portal/students/${stu.id}/checkin`, null, [401, 401, 401]],   // só a sessão do portal (cookie da equipe não serve)
  // Portal do Aluno (P3): administração pela equipe (sessão da equipe; o cookie do portal não serve aqui).
  ['GET', `/api/students/${stu.id}/portal`, null, [401, 'ok', 'ok']],
  ['POST', `/api/students/${stu.id}/portal/invite`, { kind: 'student', email: 'x@x.test' }, [401, 410, 410]],   // convite por código desativado (só sessão da equipe chega à resposta)
  ['POST', '/api/portal/links/00000000-0000-4000-8000-000000000000/revoke', null, [401, 404, 404]],
  ['POST', '/api/portal/accounts/00000000-0000-4000-8000-000000000000/revoke', null, [401, 404, 404]],
  // CRM (CRM-02): professor e administrador no dia a dia; exclusão definitiva só do administrador (e só sem conversão).
  ['GET', '/api/crm/leads', null, [401, 'ok', 'ok']],
  ['GET', '/api/crm/leads?limit=101', null, [401, 400, 400]],
  ['POST', '/api/crm/leads', { name: 'Interessado Matriz', phone: '11 98888-1111', source: 'site' }, [401, 'ok', 'ok']],
  ['POST', '/api/crm/leads', { name: 'Sem Contato', source: 'site' }, [401, 400, 400]],
  ['GET', '/api/crm/duplicates', null, [401, 'ok', 'ok']],
  ['GET', `/api/crm/leads/${lead.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/crm/leads/${lead.id}`, { name: 'Lead Base', phone: '11 97777-0000', source: 'instagram' }, [401, 'ok', 'ok']],
  ['POST', `/api/crm/leads/${lead.id}/archive`, null, [401, 'ok', 'skip']],
  ['POST', `/api/crm/leads/${lead.id}/archive`, { archived: false }, [401, 'skip', 'ok']],
  ['DELETE', '/api/crm/leads/00000000-0000-4000-8000-000000000000', null, [401, 403, 404]],
  ['DELETE', `/api/crm/leads/${leadDel.id}`, null, [401, 403, 'ok']],
  // CRM-04: funil, perda e interações no dia a dia dos dois perfis. Interação de outra pessoa: o professor recebe 403 (autoria
  // e prazo de 7 dias), o administrador altera. Movimentações automáticas ('sistema') não têm rota de edição.
  ['GET', '/api/crm/funnel', null, [401, 'ok', 'ok']],
  ['GET', '/api/crm/funnel?owner=x', null, [401, 400, 400]],
  ['POST', `/api/crm/leads/${leadMove.id}/stage`, { stage_id: STG(2) }, [401, 'ok', 'skip']],
  ['POST', `/api/crm/leads/${leadMove.id}/stage`, { stage_id: STG(3) }, [401, 'skip', 'ok']],
  ['POST', `/api/crm/leads/${leadMove.id}/stage`, { stage_id: STG(6) }, [401, 400, 400]],
  ['POST', `/api/crm/leads/${leadLose.id}/lose`, { category: 'preco' }, [401, 'ok', 'skip']],
  ['POST', `/api/crm/leads/${leadLose.id}/lose`, { category: 'preco' }, [401, 'skip', 409]],
  ['GET', `/api/crm/leads/${leadMove.id}/interactions`, null, [401, 'ok', 'ok']],
  ['POST', `/api/crm/leads/${leadMove.id}/interactions`, { kind: 'ligacao', body: 'ligação da matriz', occurred_at: NOW }, [401, 'ok', 'ok']],
  ['POST', `/api/crm/leads/${leadMove.id}/interactions`, { kind: 'sistema', body: 'x', occurred_at: NOW }, [401, 400, 400]],
  ['PUT', `/api/crm/interactions/${intAdmin.id}`, { kind: 'nota', body: 'editada na matriz', occurred_at: NOW }, [401, 403, 'ok']],
  ['DELETE', `/api/crm/interactions/${intAdmin2.id}`, null, [401, 403, 'ok']],
  ['DELETE', '/api/crm/interactions/00000000-0000-4000-8000-000000000000', null, [401, 404, 404]],
  // CRM-05: tarefas. Os dois perfis listam e criam; editar e excluir: autor em até 7 dias ou admin; concluir: responsável, autor ou admin.
  ['GET', '/api/crm/tasks', null, [401, 'ok', 'ok']],
  ['GET', '/api/crm/tasks?status=velhas', null, [401, 400, 400]],
  ['POST', '/api/crm/tasks', { lead_id: lead.id, title: 'Tarefa da matriz', due_date: TODAY, assignee_id: staffId }, [401, 'ok', 'ok']],
  ['POST', '/api/crm/tasks', { lead_id: lead.id, student_id: stu.id, title: 'Duas fichas', due_date: TODAY, assignee_id: staffId }, [401, 400, 400]],
  ['GET', `/api/crm/tasks/${taskAdmin.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/crm/tasks/${taskAdmin.id}`, { title: 'tarefa editada na matriz', due_date: TODAY, assignee_id: staffId }, [401, 403, 'ok']],
  ['POST', `/api/crm/tasks/${taskAdmin.id}/done`, {}, [401, 403, 'ok']],
  ['POST', `/api/crm/tasks/${taskProf.id}/done`, {}, [401, 'ok', 'skip']],
  ['POST', `/api/crm/tasks/${taskProf.id}/done`, { done: false }, [401, 'ok', 'skip']],
  ['DELETE', `/api/crm/tasks/${taskAdmin2.id}`, null, [401, 403, 'ok']],
  ['DELETE', '/api/crm/tasks/00000000-0000-4000-8000-000000000000', null, [401, 404, 404]],
  // CRM-06: os dois perfis convertem (aluno novo ou vínculo); a conversão é definitiva.
  ['POST', `/api/crm/leads/${leadConvP.id}/convert`, { mode: 'novo', student: { name: 'Lead Conversao Prof' } }, [401, 'ok', 'skip']],
  ['POST', `/api/crm/leads/${leadConvA.id}/convert`, { mode: 'vincular', student_id: stuConv.id }, [401, 'skip', 'ok']],
  ['POST', `/api/crm/leads/${leadConvA.id}/convert`, { mode: 'novo', student: { name: 'De Novo' } }, [401, 409, 409]],
  ['POST', `/api/crm/leads/${lead.id}/convert`, { mode: 'copiar' }, [401, 400, 400]],
  // CRM-07: os dois perfis veem a retenção, registram contatos e reativam; o limite de risco é do administrador.
  ['GET', '/api/crm/retention', null, [401, 'ok', 'ok']],
  ['GET', '/api/crm/retention?bucket=99', null, [401, 400, 400]],
  ['PUT', '/api/settings/retention', { risk_days: 14 }, [401, 403, 'ok']],
  ['PUT', '/api/settings/retention', { risk_days: 3 }, [401, 403, 400]],
  ['GET', `/api/students/${stuRet.id}/interactions`, null, [401, 'ok', 'ok']],
  ['POST', `/api/students/${stuRet.id}/interactions`, { kind: 'whatsapp', body: 'contato da matriz', occurred_at: NOW, outcome: 'quer_voltar' }, [401, 'ok', 'ok']],
  ['POST', `/api/students/${stuRet.id}/interactions`, { kind: 'aula_experimental', body: 'x', occurred_at: NOW }, [401, 400, 400]],
  ['PUT', `/api/crm/interactions/${retAdmin.id}`, { kind: 'ligacao', body: 'editada na matriz', occurred_at: NOW, outcome: 'conversou' }, [401, 403, 'ok']],
  ['POST', `/api/students/${stuOff.id}/reactivate`, null, [401, 'ok', 'skip']],
  ['POST', `/api/students/${stuOff.id}/reactivate`, null, [401, 409, 409]],
  // CRM-08: relatórios e exportação só do administrador.
  ['GET', '/api/crm/reports', null, [401, 403, 'ok']],
  ['GET', '/api/crm/reports?status=x', null, [401, 403, 400]],
  ['GET', '/api/crm/reports.csv', null, [401, 403, 'ok']],
  // EST-01: os dois perfis consultam, registram entrada, saída e entrega; catálogo, ajuste e correção só o administrador.
  ['GET', '/api/stock/categories', null, [401, 'ok', 'ok']],
  ['POST', '/api/stock/categories', { name: 'Faixas' }, [401, 403, 'ok']],
  ['PUT', `/api/stock/categories/${stkCat.id}`, { name: 'Quimonos e kimonos' }, [401, 403, 'ok']],
  ['GET', '/api/stock/products', null, [401, 'ok', 'ok']],
  ['POST', '/api/stock/products', { name: 'Camiseta Matriz' }, [401, 403, 'ok']],
  ['GET', `/api/stock/products/${stkProd}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/stock/products/${stkProd}`, { name: 'Quimono Matriz', category_id: stkCat.id, description: 'Trançado' }, [401, 403, 'ok']],
  ['POST', `/api/stock/products/${stkProd}/variants`, { name: 'A4' }, [401, 403, 'ok']],
  ['PUT', `/api/stock/variants/${stkA3.id}`, { name: 'A3', min_qty: 2 }, [401, 403, 'ok']],
  ['GET', '/api/stock/movements', null, [401, 'ok', 'ok']],
  ['POST', '/api/stock/movements', { request_id: 'req-matriz-prof-1', variant_id: stkA2.id, kind: 'compra', quantity: 1 }, [401, 'ok', 'skip']],
  ['POST', '/api/stock/movements', { request_id: 'req-matriz-adm-1', variant_id: stkA2.id, kind: 'perda', quantity: 1 }, [401, 'skip', 'ok']],
  ['POST', '/api/stock/movements', { request_id: 'req-matriz-prof-2', variant_id: stkA2.id, kind: 'entrega', quantity: 1, student_id: stu.id }, [401, 'ok', 'skip']],
  ['POST', '/api/stock/movements', { request_id: 'req-matriz-aj-1', variant_id: stkA2.id, kind: 'ajuste_saida', quantity: 1, note: 'contagem' }, [401, 403, 'ok']],
  ['POST', `/api/stock/movements/${stkMov.id}/correct`, { request_id: 'req-matriz-cor-1', note: 'lançado errado' }, [401, 403, 'ok']],
  ['GET', '/api/stock/overview', null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}/materials`, null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}/terms`, null, [401, 'ok', 'ok']],   // 018: situação do termo/PAR-Q na ficha (equipe toda: o professor precisa saber das restrições)
  ['PUT', '/api/settings/terms', { required: true }, [401, 403, 'ok']],
  ['PUT', '/api/settings/terms', {}, [401, 403, 400]],
  ['GET', '/api/stock/nada', null, [401, 404, 404]],
  // GRD-01: os dois perfis consultam, incluem aluno, promovem, anotam e avaliam; configuração, correção e anulação só o administrador.
  ['GET', '/api/grad/systems', null, [401, 'ok', 'ok']],
  ['POST', '/api/grad/systems', { modality: 'Karatê', name: 'Matriz', levels: [{ name: 'Branca' }] }, [401, 403, 'ok']],
  ['GET', `/api/grad/systems/${grdSys.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/grad/systems/${grdSys.id}`, { modality: 'Jiu-jitsu', name: 'Matriz', description: 'Faixas da matriz' }, [401, 403, 'ok']],
  ['PUT', `/api/grad/systems/${grdSys.id}/order`, { level_ids: [grdB.id, grdA.id, grdS.id] }, [401, 403, 'ok']],
  ['POST', `/api/grad/systems/${grdSys.id}/levels`, { name: 'Roxa', degrees: 4 }, [401, 403, 'ok']],
  ['PUT', `/api/grad/levels/${grdA.id}`, { name: 'Azul', degrees: 4, color: '#2050c0' }, [401, 403, 'ok']],
  ['DELETE', `/api/grad/levels/${grdS.id}`, null, [401, 403, 'ok']],
  ['POST', `/api/grad/systems/${grdSys.id}/criteria`, { name: 'Defesa' }, [401, 403, 'ok']],
  ['PUT', `/api/grad/criteria/${grdC.id}`, { name: 'Técnica', description: 'Execução' }, [401, 403, 'ok']],
  ['POST', '/api/grad/enrollments', { request_id: 'req-grd-mat-0101', student_id: stuProf.id, system_id: grdSys.id, level_id: grdB.id, since: ago(10) }, [401, 'ok', 'skip']],
  ['POST', '/api/grad/enrollments', { request_id: 'req-grd-mat-0102', student_id: stuRet.id, system_id: grdSys.id, level_id: grdB.id, since: ago(10) }, [401, 'skip', 'ok']],
  ['GET', `/api/grad/enrollments/${grdE1.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/grad/enrollments/${grdE1.id}/notes`, { notes: 'Boa base' }, [401, 'ok', 'ok']],
  ['POST', `/api/grad/enrollments/${grdE1.id}/promote`, { request_id: 'req-grd-mat-0103', level_id: grdB.id, degree: 1 }, [401, 'ok', 'skip']],
  ['POST', `/api/grad/enrollments/${grdE1.id}/promote`, { request_id: 'req-grd-mat-0104', level_id: grdB.id, degree: 2 }, [401, 'skip', 'ok']],
  ['POST', `/api/grad/records/${grdE2.record_id}/correct`, { request_id: 'req-grd-mat-0105', level_id: grdB.id, degree: 1, effective_date: ago(100), justification: 'Já tinha um grau' }, [401, 403, 'ok']],
  ['GET', '/api/grad/records', null, [401, 'ok', 'ok']],
  ['GET', '/api/grad/evaluations', null, [401, 'ok', 'ok']],
  ['POST', '/api/grad/evaluations', { request_id: 'req-grd-mat-0106', enrollment_id: grdE1.id, result: 'em_desenvolvimento' }, [401, 'ok', 'skip']],
  ['POST', '/api/grad/evaluations', { request_id: 'req-grd-mat-0107', enrollment_id: grdE1.id, result: 'aprovado' }, [401, 'skip', 'ok']],
  ['POST', `/api/grad/evaluations/${grdA1.id}/record`, { result: 'aprovado' }, [401, 'ok', 'skip']],
  ['POST', `/api/grad/evaluations/${grdA2.id}/record`, { result: 'aprovado' }, [401, 'skip', 'ok']],
  ['POST', `/api/grad/evaluations/${grdA3.id}/cancel`, { reason: 'Remarcar' }, [401, 'ok', 'skip']],
  ['POST', `/api/grad/evaluations/${grdR1.id}/cancel`, { reason: 'Aluno errado' }, [401, 403, 'ok']],
  ['GET', '/api/grad/overview', null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}/evolution`, null, [401, 'ok', 'ok']],
  ['GET', `/api/students/${stu.id}/events`, null, [401, 'ok', 'ok']],
  // Eventos e campeonatos (013)
  ['GET', '/api/events', null, [401, 'ok', 'ok']],
  ['POST', '/api/events', { name: 'Seminário Matriz', kind: 'seminario', modality: 'Jiu-jitsu (No-Gi)', event_date: ago(-10), start_time: '14:00' }, [401, 'ok', 'ok']],
  ['GET', `/api/events/${evPub.id}`, null, [401, 'ok', 'ok']],
  ['PUT', `/api/events/${evPub.id}`, { name: 'Copa Matriz Publicada', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: ago(-20), start_time: '09:00', end_time: '17:00', max_participants: 1 }, [401, 'ok', 'ok']],
  ['POST', `/api/events/${evDraft.id}/status`, { action: 'publish' }, [401, 'ok', 'skip']],
  ['POST', `/api/events/${evCancel.id}/status`, { action: 'cancel', reason: 'Remarcado pela academia' }, [401, 403, 'ok']],
  ['POST', `/api/events/${evPub.id}/categories`, { name: 'Absoluto Matriz' }, [401, 'ok', 'ok']],
  ['PUT', `/api/events/${evCat.event_id}/categories/${evCat.id}`, { name: 'Adulto Livre' }, [401, 'ok', 'ok']],
  ['DELETE', `/api/events/${evCatEmpty.event_id}/categories/${evCatEmpty.id}`, null, [401, 403, 'ok']],
  ['POST', `/api/events/${evPub.id}/registrations`, { student_id: stuRet.id, category_id: evCat.id, allow_waitlist: true }, [401, 'ok', 'skip']],
  ['PUT', `/api/events/${evPub.id}/registrations/${evReg1.id}`, { seed: 1 }, [401, 'ok', 'ok']],
  ['POST', `/api/events/${evPub.id}/registrations/${evReg1.id}/checkin`, { checked_in: true }, [401, 'ok', 'ok']],
  ['POST', `/api/events/${evPub.id}/results`, { registration_id: evReg1.id, outcome: 'podium', placement: 1 }, [401, 409, 409]],
  ['DELETE', `/api/events/${evPub.id}/results/${evResAdmin.id}`, null, [401, 403, 'ok']],
  ['POST', `/api/events/${evPub.id}/registrations/${evReg1.id}/cancel`, {}, [401, 'ok', 'skip']],
  ['POST', `/api/events/${evPub.id}/registrations/${evRegW.id}/promote`, {}, [401, 'skip', 'ok']],
  // Dashboard Gerencial e Inteligência: leitura executiva e exportação CSV exclusivas do administrador/proprietário.
  ['GET', '/api/intelligence/dashboard', null, [401, 403, 'ok']],
  ['GET', '/api/intelligence/export.csv', null, [401, 403, 'ok']],
  // Comunicação e automações (015)
  ['GET', `/api/students/${stu.id}/communications`, null, [401, 'ok', 'ok']],
  ['GET', '/api/comm/overview', null, [401, 'ok', 'ok']],
  ['POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { student_status: 'ativo' } }, [401, 'ok', 'ok']],
  ['GET', '/api/comm/campaigns', null, [401, 'ok', 'ok']],
  ['POST', '/api/comm/campaigns', { title: 'Comunicado Matriz', body: 'Texto do comunicado.', audience_type: 'individual', segment: { student_ids: [stu.id] } }, [401, 'ok', 'ok']],
  ['GET', `/api/comm/campaigns/${commCamp.id}`, null, [401, 'ok', 'ok']],
  ['POST', `/api/comm/campaigns/${commSchedAdmin.id}/cancel`, { reason: 'Cancelado na matriz' }, [401, 403, 'ok']],
  ['POST', '/api/comm/deliveries/00000000-0000-4000-8000-000000000000/retry', {}, [401, 403, 404]],
  ['GET', '/api/comm/inbox', null, [401, 'ok', 'ok']],
  ['POST', `/api/comm/inbox/${commStaffDelivId}/read`, {}, [401, 'ok', 404]],
  ['GET', '/api/comm/automations', null, [401, 'ok', 'ok']],
  ['PUT', '/api/comm/automations/c0a00000-0000-4000-8000-000000000001', { enabled: true }, [401, 403, 'ok']],
  ['POST', '/api/comm/automations/run', { dry_run: true }, [401, 403, 'ok']],
  ['POST', '/api/comm/process-due', {}, [401, 'ok', 'ok']],
  ['GET', '/api/comm/providers', null, [401, 'ok', 'ok']],
  ['PUT', '/api/comm/providers/email', { provider: 'none', enabled: false }, [401, 403, 'ok']],
  ['GET', '/api/grad/nada', null, [401, 404, 404]],
  // FIN-01: financeiro inteiro só do administrador (consulta inclusive).
  ['GET', '/api/fin/overview', null, [401, 403, 'ok']],
  ['POST', '/api/fin/generate', { competence: today.slice(0, 7), dry_run: true }, [401, 403, 'ok']],
  ['GET', '/api/fin/plans', null, [401, 403, 'ok']],
  ['POST', '/api/fin/plans', { name: 'Plano Matriz 2', amount_cents: 1000 }, [401, 403, 'ok']],
  ['PUT', `/api/fin/plans/${finPlan.id}`, { name: 'Plano Matriz', amount_cents: 15500 }, [401, 403, 'ok']],
  ['GET', `/api/fin/plans/${finPlan.id}/history`, null, [401, 403, 'ok']],
  ['GET', '/api/fin/subscriptions', null, [401, 403, 'ok']],
  ['POST', '/api/fin/subscriptions', { student_id: stuProf.id, plan_id: finPlan.id }, [401, 403, 'ok']],
  ['PUT', `/api/fin/subscriptions/${finSub.id}`, { due_day: 12 }, [401, 403, 'ok']],
  ['GET', '/api/fin/charges', null, [401, 403, 'ok']],
  ['POST', '/api/fin/charges', { student_id: stu.id, description: 'Taxa matriz 3', due_date: today, amount_cents: 2000 }, [401, 403, 'ok']],
  ['GET', `/api/fin/charges/${finCh.id}`, null, [401, 403, 'ok']],
  ['PUT', `/api/fin/charges/${finCh.id}`, { surcharge_cents: 100, reason: 'Multa combinada' }, [401, 403, 'ok']],
  ['POST', `/api/fin/charges/${finCh2.id}/cancel`, { reason: 'Lançada errada' }, [401, 403, 'ok']],
  ['POST', '/api/fin/payments', { charge_id: finCh.id, amount_cents: 500, method: 'dinheiro' }, [401, 403, 'ok']],
  ['GET', '/api/fin/payments', null, [401, 403, 'ok']],
  ['GET', `/api/fin/payments/${finPay.id}`, null, [401, 403, 'ok']],
  ['POST', `/api/fin/payments/${finPay.id}/reverse`, { reason: 'Pix devolvido' }, [401, 403, 'ok']],
  ['GET', '/api/fin/delinquency', null, [401, 403, 'ok']],
  ['GET', '/api/fin/expense-categories', null, [401, 403, 'ok']],
  ['POST', '/api/fin/expense-categories', { name: 'Categoria Matriz 2' }, [401, 403, 'ok']],
  ['PUT', `/api/fin/expense-categories/${finCat.id}`, { name: 'Categoria Matriz B' }, [401, 403, 'ok']],
  ['GET', '/api/fin/expenses', null, [401, 403, 'ok']],
  ['POST', '/api/fin/expenses', { description: 'Conta matriz 2', category_id: finCat.id, amount_cents: 500, due_date: today }, [401, 403, 'ok']],
  ['PUT', `/api/fin/expenses/${finExp.id}`, { amount_cents: 1100 }, [401, 403, 'ok']],
  ['POST', `/api/fin/expenses/${finExp.id}/pay`, { method: 'pix' }, [401, 403, 'ok']],
  ['POST', `/api/fin/expenses/${finExp.id}/unpay`, { reason: 'Pago em duplicidade' }, [401, 403, 'ok']],
  ['GET', `/api/fin/expenses/${finExp.id}/history`, null, [401, 403, 'ok']],
  ['POST', `/api/fin/expenses/${finExp.id}/cancel`, { reason: 'Não era desta academia' }, [401, 403, 'ok']],
  ['PUT', `/api/fin/expense-recurrences/${finExpR.recurrence_id}`, { amount_cents: 1200 }, [401, 403, 'ok']],
  ['GET', '/api/fin/cashflow', null, [401, 403, 'ok']],
  ['GET', '/api/fin/cashflow.csv', null, [401, 403, 'ok']],
  ['GET', '/api/fin/report', null, [401, 403, 'ok']],
  ['GET', `/api/fin/students/${stu.id}`, null, [401, 403, 'ok']],
  ['POST', `/api/fin/subscriptions/${finSub.id}/end`, { reason: 'Fim do plano' }, [401, 403, 'ok']],
  // FIN: visibilidade das mensalidades no Portal (só o administrador consulta e muda).
  ['GET', '/api/fin/portal-settings', null, [401, 403, 'ok']],
  ['PUT', '/api/fin/portal-settings', { enabled: false }, [401, 403, 'ok']],
  // Gestão de convites e recuperação (016): só o administrador emite, lista, revoga e reemite; a validação e o consumo do link são públicos (o token é o segredo).
  ['GET', '/api/admin/invites', null, [401, 403, 'ok']],
  ['POST', '/api/admin/invites', { kind: 'entry', target_role: 'professor', email: 'novo.prof@x.test' }, [401, 403, 'ok']],
  ['POST', '/api/admin/invites/00000000-0000-4000-8000-0000000000aa/revoke', {}, [401, 403, 404]],
  ['POST', '/api/admin/invites/00000000-0000-4000-8000-0000000000aa/reissue', {}, [401, 403, 404]],
  ['GET', '/api/invites/public/check', null, [404, 404, 404]],
  ['POST', '/api/invites/public/consume', { token: 'curto' }, [400, 400, 400]],
  // SaaS Multi-Academia e Planos/Assinatura (017): cadastro self-service público; gestão de plano exclusiva do administrador (professor recebe 403).
  ['POST', '/api/public/academies/register', { academy_name: 'A' }, [400, 400, 400]],
  ['GET', '/api/admin/subscription', null, [401, 403, 'ok']],
  ['POST', '/api/admin/subscription/checkout', { plan_code: 'pro', billing_cycle: 'monthly' }, [401, 403, 'ok']],
  ['POST', '/api/admin/subscription/abacatepay-dev', {}, [401, 403, 403]],
  ['POST', '/api/admin/subscription/sandbox-activate', { plan_code: 'pro', billing_cycle: 'monthly' }, [401, 403, 'ok']],
  ['POST', '/api/webhooks/pix', { charge_id: '00000000-0000-4000-8000-000000000000' }, [401, 401, 401]],
  ['POST', '/api/webhooks/billing', { academy_id: '00000000-0000-4000-8000-000000000001' }, [401, 401, 401]],
  ['GET', '/api/admin/onboarding', null, [401, 403, 'ok']],
  ['POST', '/api/admin/onboarding/trial-copied', {}, [401, 403, 'ok']],
  ['POST', '/api/admin/onboarding/dismiss', {}, [401, 403, 'ok']],
  ['GET', '/api/superadmin/overview', null, [401, 403, 403]],
  ['GET', '/api/superadmin/config', null, [401, 403, 403]],
  ['PUT', '/api/superadmin/config', { section: 'style', style: { brand_name: 'Tatame' } }, [401, 403, 403]],
  ['GET', '/api/customization', null, [401, 'ok', 'ok']],
  ['PUT', '/api/customization', { staff_icon: 'belt' }, [401, 'ok', 'ok']],
  ['GET', '/api/fin/nada', null, [401, 403, 404]],
  ['GET', '/api/nao-existe', null, [401, 404, 404]]
];
const who = [['anônimo', ''], ['professor', prof], ['administrador', admin]];
for (const [method, path, body, exp] of T) for (const [i, [label, ck]] of who.entries()) {
  if (exp[i] === 'skip') continue;
  const r = await call(ck, method, path, body);
  const pass = exp[i] === 'ok' ? r.status < 300 : r.status === exp[i];
  ok(pass, `${label.padEnd(13)} ${method.padEnd(6)} ${path.replace(/[0-9a-f-]{36}/g, ':id').padEnd(32)} → ${r.status}${pass ? '' : ' (esperado ' + exp[i] + ')'}`);
}
ok((await call(prof2, 'DELETE', `/api/lessons/${lessonProf.id}`)).status === 404, 'chamada do professor já apagada por ele mesmo (não por outra pessoa)');

// ---------- cobertura: toda rota do Worker está na tabela ----------
const src = fs.readFileSync(fileURLToPath(new URL('../web/_worker.js', import.meta.url)), 'utf8');
const literals = [...src.matchAll(/path === '(\/api\/[^']+)'/g)].map(m => m[1]);
const regexes = [...src.matchAll(/path\.match\(\/\^(\\\/api\\\/[^/]+)\$\/\)/g)].map(m => new RegExp('^' + m[1] + '$'));
const covered = p => T.some(([, tp]) => tp === p) ;
const coveredRx = rx => T.some(([, tp]) => rx.test(tp));
const missing = [...literals.filter(p => !covered(p)), ...regexes.filter(rx => !coveredRx(rx)).map(String)];
ok(missing.length === 0, 'toda rota do Worker tem linha na matriz' + (missing.length ? ': faltam ' + missing.join(', ') : ''));

console.log(fails ? `\n${fails} FALHA(S) NA MATRIZ DE ACESSO` : '\nMATRIZ DE ACESSO OK');
process.exit(fails ? 1 : 0);
