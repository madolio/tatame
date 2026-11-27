// Testes automatizados de integração e cálculo real — Dashboard Gerencial e Inteligência:
//   - permissões (401 sem sessão, 403 professor + action_denied, 200 administrador);
//   - filtros (período atual vs período simétrico anterior, modalidade, turma, professor, validações 400/404);
//   - cálculos exatos: base ativa/inativa/trancada, novos no período, cancelamentos/inativações, evolução 6m;
//   - retenção transparente: ausência >= risk_days, queda >= 50% com mínimo de 3 aulas no período anterior (sem falso positivo em amostra pequena), 3+ faltas consecutivas na turma matriculada;
//   - frequência por aluno, turma, modalidade e professor + séries semanal (12s) e mensal (6m);
//   - turmas: taxa de ocupação, vagas disponíveis, lotadas com espera e baixa ocupação (< 40%);
//   - comercial/CRM: origens, conversão da safra, taxa de fechamento, tempo médio/mediano de conversão e leads sem acompanhamento 7+ dias;
//   - eventos: inscrições, check-in, medalhas e participação por modalidade;
//   - financeiro: modo indisponível (available=false, CSV 501) e modo integrado (consumindo o módulo Financeiro real, criado pela API, sem esquema simulado; CSV 200);
//   - exportação CSV dos 7 relatórios com sanitização contra injeção de fórmulas e trilha audit_log (intelligence_exported);
//   - isolamento multiacademia (DB_A vs DB_B).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;

function createAcademy() {
  const DB = makeD1();
  DB.load(path.join(ROOT, 'db/schema.sql'));
  DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
  const code = generateCode();
  DB.raw.exec(buildSetupSql(code));
  return { DB, env: { DB }, code };
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

async function req(env, method, p, body, ck = '') {
  const r = await W.fetch(new Request('https://tatame.test' + p, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
      ...(ck ? { cookie: ck } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  const ct = r.headers.get('content-type') || '';
  let data, rawBytes = null;
  if (ct.includes('application/json')) data = await r.json();
  else {
    rawBytes = new Uint8Array(await r.arrayBuffer());
    data = new TextDecoder('utf-8').decode(rawBytes);
  }
  return { status: r.status, headers: r.headers, data, rawBytes, cookie: sc };
}

let fails = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { fails++; console.error('FAIL', name, '\n', e); }
}

const A = createAcademy();
const B = createAcademy();

let adminCk = '', profCk = '', profId = '';
let adminBCk = '';

await step('setup de duas academias independentes e criação de professor', async () => {
  const sA = await req(A.env, 'POST', '/api/setup', { academy_name: 'Tatame Matriz', name: 'Mestre Helio', email: 'helio@a.test', password: 'cordafina-71', setup_code: A.code });
  assert.equal(sA.status, 201);
  adminCk = sA.cookie;

  const pRes = await req(A.env, 'POST', '/api/staff', { name: 'Prof. Rubens', email: 'rubens@a.test', password: 'cordafina-72', role: 'professor', belt: 'preta' }, adminCk);
  assert.equal(pRes.status, 201);
  profId = pRes.data.id;
  const pLogin = await req(A.env, 'POST', '/api/login', { email: 'rubens@a.test', password: 'cordafina-72' });
  assert.equal(pLogin.status, 200);
  profCk = pLogin.cookie;

  const sB = await req(B.env, 'POST', '/api/setup', { academy_name: 'Outra Academia', name: 'Admin B', email: 'b@b.test', password: 'cordafina-73', setup_code: B.code });
  assert.equal(sB.status, 201);
  adminBCk = sB.cookie;
});

await step('controle de acesso: 401 sem sessão, 403 professor (com action_denied) e validações de filtro', async () => {
  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard')).status, 401);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/export.csv?type=operacional')).status, 401);

  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard', null, profCk)).status, 403);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/export.csv?type=operacional', null, profCk)).status, 403);

  const denied = A.DB.raw.prepare("SELECT json_extract(detail, '$.acao') acao FROM audit_log WHERE event = 'action_denied'").all().map(r => r.acao);
  assert.ok(denied.includes('intelligence_view') && denied.includes('intelligence_export'));

  assert.equal((await req(A.env, 'GET', `/api/intelligence/dashboard?from=${today}&to=${addDays(today, -5)}`, null, adminCk)).status, 400);
  assert.equal((await req(A.env, 'GET', `/api/intelligence/dashboard?from=${addDays(today, -800)}&to=${today}`, null, adminCk)).status, 400);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard?class_id=00000000-0000-4000-8000-000000000099', null, adminCk)).status, 404);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard?instructor_id=00000000-0000-4000-8000-000000000099', null, adminCk)).status, 404);
});

let clsFullId = '', clsLowId = '', stuDropId = '', stuSmallId = '', stuStreakId = '', stuNewId = '', stuInactId = '';
const pFrom = addDays(today, -29), pTo = today;          // 30 dias atuais
const prevTo = addDays(pFrom, -1), prevFrom = addDays(pFrom, -30); // 30 dias anteriores

await step('popula cenário realista (alunos, frequência, queda >=50%, amostra pequena, faltas seguidas, turmas, CRM e eventos)', async () => {
  // Turma lotada (capacidade 2, receberá 2 matriculados + 1 na fila de espera)
  const cf = await req(A.env, 'POST', '/api/classes', { name: 'Competição Gi', weekday: 1, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profId, max_capacity: 2 }, adminCk);
  assert.equal(cf.status, 201); clsFullId = cf.data.id;

  // Turma com baixa ocupação (capacidade 10, receberá 2 matriculados = 20% < 40%)
  const cl = await req(A.env, 'POST', '/api/classes', { name: 'Manhã No-Gi', weekday: 3, start_time: '07:00', end_time: '08:00', modality: 'nogi', instructor_id: profId, max_capacity: 10 }, adminCk);
  assert.equal(cl.status, 201); clsLowId = cl.data.id;

  // Alunos:
  // 1) stuDrop: iniciou há 90 dias, 4 presenças no período anterior e só 1 no período atual (queda de 75% >= 50%, amostra >= 3)
  stuDropId = (await req(A.env, 'POST', '/api/students', { name: 'Carlos Queda', belt: 'azul', degrees: 2, start_date: addDays(today, -90), birth_date: '1995-03-10', sex: 'm', weight_kg: 76 }, adminCk)).data.student.id;
  // 2) stuSmall: iniciou há 90 dias, apenas 2 presenças no período anterior e 0 no atual -> NÃO pode entrar em frequency_drop (amostra < 3), mas entra em no_recent_attendance (>= 14d)!
  stuSmallId = (await req(A.env, 'POST', '/api/students', { name: '= Amostra Pequena', belt: 'branca', degrees: 1, start_date: addDays(today, -90) }, adminCk)).data.student.id;
  // 3) stuStreak: matriculado em clsLowId, faltará nas últimas 3 aulas com chamada de clsLowId
  stuStreakId = (await req(A.env, 'POST', '/api/students', { name: 'Bruno Faltoso', belt: 'roxa', degrees: 0, start_date: addDays(today, -80) }, adminCk)).data.student.id;
  // 4) stuNew: iniciou há 5 dias (novo no período atual), presente nas últimas 3 aulas de clsLowId
  stuNewId = (await req(A.env, 'POST', '/api/students', { name: 'Helena Nova', belt: 'branca', degrees: 0, start_date: addDays(today, -5), birth_date: '1999-08-20', sex: 'f', weight_kg: 62 }, adminCk)).data.student.id;
  // 5) stuInact: iniciou há 70 dias, inativado hoje (conta em cancellations.status_inactivations)
  const inactRes = await req(A.env, 'POST', '/api/students', { name: 'Diego Saiu', belt: 'azul', degrees: 0, start_date: addDays(today, -70) }, adminCk);
  stuInactId = inactRes.data.student.id;
  await req(A.env, 'PUT', `/api/students/${stuInactId}`, { name: 'Diego Saiu', start_date: addDays(today, -70), status: 'inativo' }, adminCk);

  // Matrículas nas turmas:
  assert.equal((await req(A.env, 'POST', `/api/classes/${clsFullId}/enrollments`, { student_id: stuDropId }, adminCk)).status, 201);
  assert.equal((await req(A.env, 'POST', `/api/classes/${clsFullId}/enrollments`, { student_id: stuNewId }, adminCk)).status, 201);
  // 3º aluno em clsFullId (capacidade 2) vai para lista de espera:
  const wlRes = await req(A.env, 'POST', `/api/classes/${clsFullId}/enrollments`, { student_id: stuSmallId, allow_waitlist: 1 }, adminCk);
  assert.equal(wlRes.status, 201);
  assert.equal(wlRes.data.enrollment.status, 'waitlist');

  // Em clsLowId (capacidade 10): 2 matriculados (20% ocupação)
  assert.equal((await req(A.env, 'POST', `/api/classes/${clsLowId}/enrollments`, { student_id: stuStreakId }, adminCk)).status, 201);
  assert.equal((await req(A.env, 'POST', `/api/classes/${clsLowId}/enrollments`, { student_id: stuNewId }, adminCk)).status, 201);

  // Aulas no período ANTERIOR (4 aulas em clsFullId): stuDrop vai nas 4; stuSmall vai só em 2
  for (let i = 0; i < 4; i++) {
    const d = addDays(prevFrom, 3 + i * 5);
    const ids = i < 2 ? [stuDropId, stuSmallId] : [stuDropId];
    const lr = await req(A.env, 'POST', '/api/lessons', { class_id: clsFullId, date: d, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profId, student_ids: ids }, adminCk);
    assert.equal(lr.status, 201);
  }

  // Aulas no período ATUAL:
  // - 1 aula em clsFullId há 2 dias com stuDrop e stuNew (2 presentes)
  assert.equal((await req(A.env, 'POST', '/api/lessons', { class_id: clsFullId, date: addDays(today, -2), start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profId, student_ids: [stuDropId, stuNewId] }, adminCk)).status, 201);
  // - 3 aulas em clsLowId nos últimos 4 dias onde stuNew comparece e stuStreak falta nas 3!
  for (const off of [-4, -3, -1]) {
    assert.equal((await req(A.env, 'POST', '/api/lessons', { class_id: clsLowId, date: addDays(today, off), start_time: '07:00', end_time: '08:00', modality: 'nogi', instructor_id: profId, student_ids: [stuNewId] }, adminCk)).status, 201);
  }

  // CRM:
  // - Lead 1 (instagram): criado há 6 dias e convertido hoje -> amostra de conversão = 6 dias!
  const l1 = (await req(A.env, 'POST', '/api/crm/leads', { name: 'Lead Convertido', phone: '11 98888-1111', source: 'instagram', owner_id: profId }, adminCk)).data.lead;
  A.DB.raw.prepare('UPDATE crm_leads SET created_at = ? WHERE id = ?').run(addDays(today, -6) + 'T14:00:00.000Z', l1.id);
  const conv = await req(A.env, 'POST', `/api/crm/leads/${l1.id}/convert`, { mode: 'novo', student: { name: 'Lucas Convertido', belt: 'branca', degrees: 0, start_date: today } }, adminCk);
  assert.equal(conv.status, 201);

  // - Lead 2 (indicacao): criado há 10 dias e permanece aberto sem interação nem tarefa -> entra em unattended_leads!
  const l2 = (await req(A.env, 'POST', '/api/crm/leads', { name: 'Lead Esquecido', phone: '11 98888-2222', source: 'indicacao', owner_id: profId }, adminCk)).data.lead;
  A.DB.raw.prepare('UPDATE crm_leads SET created_at = ? WHERE id = ?').run(addDays(today, -10) + 'T14:00:00.000Z', l2.id);

  // - Lead 3 (instagram): perdido por motivo 'preco'
  const l3 = (await req(A.env, 'POST', '/api/crm/leads', { name: 'Lead Perdido', phone: '11 98888-3333', source: 'instagram', owner_id: profId }, adminCk)).data.lead;
  assert.equal((await req(A.env, 'POST', `/api/crm/leads/${l3.id}/lose`, { category: 'preco', reason: 'Achou caro' }, adminCk)).status, 200);

  // Eventos:
  const ev = (await req(A.env, 'POST', '/api/events', { name: 'Copa Interna Tatame', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: today, start_time: '09:00', end_time: '14:00', responsible_id: profId, max_participants: 20, publish: 1 }, adminCk)).data.event;
  const r1 = (await req(A.env, 'POST', `/api/events/${ev.id}/registrations`, { student_id: stuDropId }, adminCk)).data.registration;
  await req(A.env, 'POST', `/api/events/${ev.id}/registrations`, { student_id: stuNewId }, adminCk);
  await req(A.env, 'POST', `/api/events/${ev.id}/registrations/${r1.id}/checkin`, { checked_in: 1 }, adminCk);
  await req(A.env, 'POST', `/api/events/${ev.id}/results`, { registration_id: r1.id, outcome: 'podium', placement: 1 }, adminCk);
});

await step('verifica todos os indicadores calculados, transparência de retenção e filtros', async () => {
  const res = await req(A.env, 'GET', `/api/intelligence/dashboard?from=${pFrom}&to=${pTo}`, null, adminCk);
  assert.equal(res.status, 200);
  const d = res.data;

  // Alunos: 5 ativos (stuDrop, stuSmall, stuStreak, stuNew, Lucas Convertido) + 1 inativo (stuInact) = 6 total
  assert.equal(d.principal.students.active, 5);
  assert.equal(d.principal.students.inactive, 1);
  assert.equal(d.principal.students.total, 6);
  assert.equal(d.principal.students.new_period.cur, 2); // stuNew + Lucas Convertido
  assert.equal(d.principal.students.cancellations.status_inactivations, 1);

  // Frequência: 4 aulas no período atual (1 em clsFull com 2 presentes + 3 em clsLow com 1 presente = 5 presenças / 4 aulas = 1.3)
  assert.equal(d.principal.attendance.lessons_held.cur, 4);
  assert.equal(d.principal.attendance.total_presences.cur, 5);
  assert.equal(d.principal.attendance.avg_per_lesson.cur, 1.3);
  // No período anterior: 4 aulas (2+2+1+1 = 6 presenças / 4 aulas = 1.5)
  assert.equal(d.principal.attendance.lessons_held.prev, 4);
  assert.equal(d.principal.attendance.total_presences.prev, 6);
  assert.equal(d.principal.attendance.avg_per_lesson.prev, 1.5);

  // Ocupação das turmas: clsFull (2/2) + clsLow (2/10) = 4 matriculados / 12 vagas = 33.3%; 8 vagas disponíveis; 1 na fila de espera
  assert.equal(d.principal.occupancy.enrolled_in_capped, 4);
  assert.equal(d.principal.occupancy.total_capacity, 12);
  assert.equal(d.principal.occupancy.pct, 33.3);
  assert.equal(d.principal.occupancy.available_spots, 8);
  assert.equal(d.principal.occupancy.waitlist_total, 1);
  assert.equal(d.classes.summary.full_count, 1);
  assert.equal(d.classes.summary.low_occupancy_count, 1);

  // Retenção objetiva:
  // 1) Queda >= 50%: APENAS stuDropId (4 -> 1, -75%). stuSmallId tinha 2 aulas no período anterior (< 3), logo NÃO entra em frequency_drop!
  assert.deepEqual(d.retention.frequency_drop.items.map(x => x.id), [stuDropId]);
  assert.equal(d.retention.frequency_drop.items[0].drop_pct, 75);

  // 2) Ausência recente >= 14 dias: stuSmallId e stuStreakId
  const absentIds = d.retention.no_recent_attendance.items.map(x => x.id);
  assert.ok(absentIds.includes(stuSmallId) && absentIds.includes(stuStreakId));
  assert.ok(!absentIds.includes(stuNewId));

  // 3) 3+ faltas consecutivas na turma matriculada: stuStreakId em clsLowId (3 faltas)
  assert.equal(d.retention.consecutive_absences.total, 1);
  assert.equal(d.retention.consecutive_absences.items[0].student_id, stuStreakId);
  assert.equal(d.retention.consecutive_absences.items[0].consecutive_misses, 3);

  // Comercial (CRM): 3 leads criados no período, 1 convertido (33.3% da safra), 1 fechado ganho / 2 encerrados = 50% fechamento, 6 dias até conversão, 1 sem acompanhamento 7+d
  assert.equal(d.commercial.kpis.new_leads.cur, 3);
  assert.equal(d.commercial.kpis.conversions.cur, 1);
  assert.equal(d.commercial.kpis.cohort_conversion_rate.pct, 33.3);
  assert.equal(d.commercial.kpis.closed_win_rate.pct, 50);
  assert.equal(d.commercial.kpis.avg_conversion_days.days, 6);
  assert.equal(d.commercial.kpis.unattended_count, 1);
  assert.equal(d.commercial.unattended_leads[0].name, 'Lead Esquecido');

  // Eventos: 2 inscritos, 1 check-in (50%), 1 ouro
  assert.equal(d.events.summary.registrations, 2);
  assert.equal(d.events.summary.checked_in_count, 1);
  assert.equal(d.events.summary.attendance_rate_pct, 50);
  assert.equal(d.events.summary.medals.gold, 1);

  // Filtro por modalidade nogi: só clsLowId e suas 3 aulas entram
  const nogi = (await req(A.env, 'GET', `/api/intelligence/dashboard?from=${pFrom}&to=${pTo}&modality=nogi`, null, adminCk)).data;
  assert.equal(nogi.classes.summary.active_classes, 1);
  assert.equal(nogi.principal.attendance.lessons_held.cur, 3);
});

await step('financeiro: sem o módulo (available=false, CSV 501) e com o módulo Financeiro real integrado', async () => {
  // Sem o módulo: a Academia B perde as tabelas pela reversão REAL da migração (db/rollbacks), sem esquema simulado.
  B.DB.raw.exec(fs.readFileSync(path.join(ROOT, 'db/rollbacks/014_financeiro.down.sql'), 'utf8'));
  const before = (await req(B.env, 'GET', `/api/intelligence/dashboard?from=${pFrom}&to=${pTo}`, null, adminBCk)).data;
  assert.equal(before.financial.available, false);
  assert.equal((await req(B.env, 'GET', `/api/intelligence/export.csv?type=financeiro&from=${pFrom}&to=${pTo}`, null, adminBCk)).status, 501);

  // Com o módulo: dados criados pela API real do Financeiro (mesmos números de antes): uma cobrança de R$ 250,00 paga hoje,
  // uma cobrança de R$ 200,00 vencida há 5 dias sem pagamento, uma despesa paga de R$ 90,00 e um plano ativo.
  const fin = async (m, p, b) => { const r = await req(A.env, m, '/api/fin' + p, b, adminCk); assert.ok(r.status < 300, m + ' /api/fin' + p + ' -> ' + r.status + ' ' + JSON.stringify(r.data)); return r.data; };
  const plan = (await fin('POST', '/plans', { name: 'Mensal Dashboard', amount_cents: 25000, period: 'mensal' })).plan;
  await fin('POST', '/subscriptions', { student_id: stuDropId, plan_id: plan.id, start_date: addDays(today, -20) });
  const c1 = (await fin('POST', '/charges', { student_id: stuDropId, description: 'Mensalidade paga', due_date: today, amount_cents: 25000 })).charge;
  await fin('POST', '/charges', { student_id: stuStreakId, description: 'Mensalidade vencida', due_date: addDays(today, -5), amount_cents: 20000 });
  await fin('POST', '/payments', { charge_id: c1.id, amount_cents: 25000, method: 'pix', paid_at: today });
  const cat = (await fin('GET', '/expense-categories')).items[0].id;
  await fin('POST', '/expenses', { description: 'Aluguel', category_id: cat, amount_cents: 9000, due_date: today, paid: true, paid_method: 'pix', paid_at: today });

  const after = (await req(A.env, 'GET', `/api/intelligence/dashboard?from=${pFrom}&to=${pTo}`, null, adminCk)).data;
  assert.equal(after.financial.available, true);
  assert.equal(after.financial.current.received_cents, 25000);
  assert.equal(after.financial.current.expected_cents, 45000);
  assert.equal(after.financial.current.expenses_paid_cents, 9000);
  assert.equal(after.financial.current.result_cents, 16000);
  assert.equal(after.financial.delinquency.overdue_cents, 20000);
  assert.equal(after.financial.delinquency.overdue_students, 1);
  assert.equal(after.financial.delinquency.delinquency_pct, 100); // vencidas antes de hoje: só a de R$ 200,00 (20000/20000 = 100%)
});

await step('exportação CSV dos 7 relatórios, proteção contra fórmula e auditoria intelligence_exported', async () => {
  for (const type of ['operacional', 'retencao', 'frequencia', 'turmas', 'comercial', 'eventos', 'financeiro']) {
    const r = await req(A.env, 'GET', `/api/intelligence/export.csv?type=${type}&from=${pFrom}&to=${pTo}`, null, adminCk);
    assert.equal(r.status, 200, `CSV ${type} deve responder 200`);
    assert.match(r.headers.get('content-type') || '', /^text\/csv/);
    assert.deepEqual([...r.rawBytes.slice(0, 3)], [0xef, 0xbb, 0xbf], `CSV ${type} deve iniciar com BOM UTF-8`);
    if (type === 'retencao' || type === 'frequencia') {
      assert.ok(r.data.includes("'= Amostra Pequena"), `CSV ${type} deve sanitizar prefixo = contra injeção de fórmula`);
    }
  }
  const expLogs = A.DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'intelligence_exported'").get().n;
  assert.equal(expLogs, 7);
});

await step('isolamento multiacademia: Academia B não enxerga nenhum dado da Academia A', async () => {
  const resB = await req(B.env, 'GET', `/api/intelligence/dashboard?from=${pFrom}&to=${pTo}`, null, adminBCk);
  assert.equal(resB.status, 200);
  assert.equal(resB.data.principal.students.total, 0);
  assert.equal(resB.data.principal.attendance.lessons_held.cur, 0);
  assert.equal(resB.data.commercial.kpis.new_leads.cur, 0);
});

if (fails > 0) process.exit(1);
console.log('\nINTELIGÊNCIA E DASHBOARD GERENCIAL OK');
