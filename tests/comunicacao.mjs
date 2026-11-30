// Testes automatizados do módulo de Comunicação e Automações (migração 015):
//   1. Degradação graciosa (501) sem a migração 015;
//   2. Segmentação completa (turma, modalidade, professor, matrícula, status, evento, responsáveis, equipe, inadimplência);
//   3. Controle de envio em massa (>25 exige confirmação) e idempotência por request_id;
//   4. Arquitetura honesta de provedores externos (bloqueio sem provedor, falha sem confirmação de ID, sucesso com ID real e retry);
//   5. Comunicados programados (validação de futuro, permissões de cancelamento e execução atômica sem duplicidade);
//   6. Todas as 8 automações configuráveis + idempotência + integração real com CRM (interações e tarefas de retenção);
//   7. Caixa de entrada do Portal e da Equipe, confirmação de leitura, isolamento multiacademia e exclusão segura P3-3.
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const W = comConviteLink((await import('../web/_worker.js')).default);
const P = p => fileURLToPath(new URL(p, import.meta.url));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

const step = async (name, fn) => {
  try { await fn(); console.log('ok ', name); }
  catch (e) { console.error('FAIL', name, '\n', e); process.exitCode = 1; throw e; }
};

function makeAcademy(extraEnv = {}) {
  const DB = makeD1();
  DB.load(P('../db/schema.sql'));
  DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') }, ...extraEnv };
  const call = async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://tatame.test' + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-tatame': '1', ...(ck ? { cookie: ck } : {}) },
      body: body ? JSON.stringify(body) : undefined
    }), env);
    const sc = (r.headers.get('set-cookie') || '').split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null), cookie: sc };
  };
  return { DB, env, call };
}

// 1. Sem migração 015 → 501 sem afetar o restante do app
await step('sem migração 015: rotas /api/comm/* e /api/portal/messages respondem 501', async () => {
  const DB = makeD1();
  for (const f of fs.readdirSync(P('../db/migrations')).sort()) {
    if (Number(f.slice(0, 3)) >= 15) break;
    DB.load(P('../db/migrations/' + f));
  }
  const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, m, p, b) => {
    const r = await W.fetch(new Request('https://tatame.test' + p, { method: m, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: b ? JSON.stringify(b) : undefined }), env);
    return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Sem 015', name: 'Admin', email: 'a@s.test', password: 'cordafina-71', setup_code: code })).cookie;
  assert.equal((await call(adm, 'GET', '/api/state')).status, 200);
  assert.equal((await call(adm, 'GET', '/api/comm/overview')).status, 501);
});

// Cenário principal na Academia A + Academia B para isolamento multiacademia
const A = makeAcademy();
const B = makeAcademy();
const codeA = generateCode(); A.DB.raw.exec(buildSetupSql(codeA));
const codeB = generateCode(); B.DB.raw.exec(buildSetupSql(codeB));
// A Academia B nasce SEM o módulo financeiro (reversão REAL da migração 014): prova o modo "Financeiro não integrado".
B.DB.raw.exec(fs.readFileSync(P('../db/rollbacks/014_financeiro.down.sql'), 'utf8'));
const adminA = (await A.call('', 'POST', '/api/setup', { academy_name: 'Academia Alpha', name: 'Admin Alpha', email: 'adm@alpha.test', password: 'cordafina-71', setup_code: codeA })).cookie;
const adminB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Academia Beta', name: 'Admin Beta', email: 'adm@beta.test', password: 'cordafina-71', setup_code: codeB })).cookie;

await A.call(adminA, 'POST', '/api/staff', { name: 'Prof Bruno', email: 'bruno@alpha.test', password: 'senhabruno1', role: 'professor' });
const profA = (await A.call('', 'POST', '/api/login', { email: 'bruno@alpha.test', password: 'senhabruno1' })).cookie;
const staffListA = (await A.call(adminA, 'GET', '/api/state')).body.staff;
const profAId = staffListA.find(s => s.email === 'bruno@alpha.test').id;

const wdToday = new Date(today + 'T00:00:00Z').getUTCDay();
const clsGi = (await A.call(adminA, 'POST', '/api/classes', { name: 'Adulto Gi', weekday: wdToday, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profAId, max_capacity: 10 })).body;
const clsNogi = (await A.call(adminA, 'POST', '/api/classes', { name: 'No-Gi Competição', weekday: (wdToday + 1) % 7, start_time: '20:00', end_time: '21:00', modality: 'nogi', max_capacity: 1 })).body;

const stu1 = (await A.call(adminA, 'POST', '/api/students', {
  name: 'Marina Silva', birth_date: `1996-${today.slice(5, 10)}`, email: 'marina@aluno.test', phone: '11 98888-1111', start_date: addDays(today, -60)
})).body.student;
const stu2 = (await A.call(adminA, 'POST', '/api/students', {
  name: 'Lucas Ferreira', birth_date: '2014-05-12', phone: '11 98888-2222', start_date: addDays(today, -40)
})).body.student;
const stuTrancado = (await A.call(adminA, 'POST', '/api/students', {
  name: 'Diego Trancado', birth_date: '1990-01-15', email: 'diego@aluno.test', start_date: addDays(today, -90), status: 'trancado'
})).body.student;
const stuBeta = (await B.call(adminB, 'POST', '/api/students', {
  name: 'Aluno Outra Academia', birth_date: '1995-03-10', email: 'outro@beta.test', start_date: addDays(today, -20)
})).body.student;

await A.call(adminA, 'POST', `/api/classes/${clsGi.id}/enrollments`, { student_id: stu1.id });
await A.call(adminA, 'POST', `/api/classes/${clsNogi.id}/enrollments`, { student_id: stu1.id });
await A.call(adminA, 'POST', `/api/classes/${clsNogi.id}/enrollments`, { student_id: stu2.id, allow_waitlist: true });

// Ativa conta do Portal para Marina (self) e para Responsável de Lucas (guardian)
const invMarina = (await A.call(adminA, 'POST', `/api/students/${stu1.id}/portal/invite`, { kind: 'student', email: 'marina@aluno.test' })).body.issued;
const portalMarina = (await A.call('', 'POST', '/api/portal/activate', { email: 'marina@aluno.test', code: invMarina.code, password: 'senhamarina1', password_confirm: 'senhamarina1' })).cookie;
const invResp = (await A.call(adminA, 'POST', `/api/students/${stu2.id}/portal/invite`, { kind: 'guardian', name: 'Carla Ferreira', email: 'carla@resp.test' })).body.issued;
const portalResp = (await A.call('', 'POST', '/api/portal/activate', { email: 'carla@resp.test', code: invResp.code, password: 'senhacarla12', password_confirm: 'senhacarla12' })).cookie;

// Cria evento publicado e inscreve Marina
const evA = (await A.call(adminA, 'POST', '/api/events', { name: 'Copa Alpha', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, 3), start_time: '09:00', publish: true })).body.event;
await A.call(adminA, 'POST', `/api/events/${evA.id}/registrations`, { student_id: stu1.id });

await step('segmentação precisa por turma, fila de espera, professor, modalidade, situação, evento e responsáveis', async () => {
  const pvClass = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { class_id: clsGi.id, enrollment_status: 'enrolled' } })).body;
  assert.equal(pvClass.reach.total, 1);
  assert.equal(pvClass.sample[0].display_name, 'Marina Silva');

  const pvWait = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students_and_guardians', segment: { class_id: clsNogi.id, enrollment_status: 'waitlist' } })).body;
  assert.equal(pvWait.reach.total, 2, 'inclui Lucas + responsável Carla');

  const pvGuard = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'guardians', segment: { student_status: 'ativo' } })).body;
  assert.equal(pvGuard.reach.total, 1);
  assert.ok(pvGuard.sample[0].display_name.includes('Carla Ferreira'));

  const pvTranc = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { student_status: 'trancado' } })).body;
  assert.equal(pvTranc.reach.total, 1);
  assert.equal(pvTranc.sample[0].display_name, 'Diego Trancado');

  const pvEv = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { event_id: evA.id } })).body;
  assert.equal(pvEv.reach.total, 1);

  const pvFin = await B.call(adminB, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { financial_overdue: true } });
  assert.equal(pvFin.status, 409, 'inadimplência sem módulo financeiro recusa com explicação clara');
  const pvFinA = await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { financial_overdue: true } });
  assert.equal(pvFinA.status, 200, 'com o módulo Financeiro integrado o filtro funciona');
  assert.equal(pvFinA.body.financial_available, true);
  assert.equal(pvFinA.body.reach.total, 0, 'sem cobranças vencidas ainda: nenhum aluno inadimplente');
});

await step('comunicado interno entrega no Portal, registra no CRM, respeita isolamento e confirma leitura', async () => {
  const sent = await A.call(profA, 'POST', '/api/comm/campaigns', {
    request_id: 'req-comm-idem-001',
    title: 'Aviso para {aluno}',
    body: 'Traga o kimono limpo na {academia}!',
    category: 'aula',
    audience_type: 'students_and_guardians',
    channels: ['internal'],
    segment: { student_status: 'ativo' },
    log_crm: true
  });
  assert.equal(sent.status, 201);
  assert.equal(sent.body.campaign.sent_count, 3); // Marina, Lucas e Carla (responsável)

  // Idempotência por request_id: repetir o mesmo envio não duplica entregas nem interações no CRM
  const dup = await A.call(profA, 'POST', '/api/comm/campaigns', {
    request_id: 'req-comm-idem-001',
    title: 'Aviso para {aluno}',
    body: 'Traga o kimono limpo na {academia}!',
    category: 'aula',
    audience_type: 'students_and_guardians',
    channels: ['internal'],
    segment: { student_status: 'ativo' }
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.body.idempotent, true);

  // CRM recebeu interação no histórico de Marina
  const ints = (await A.call(adminA, 'GET', `/api/students/${stu1.id}/interactions`)).body.items;
  assert.ok(ints.some(i => i.body.includes('Aviso para Marina Silva')), 'interação registrada no histórico do aluno no CRM');

  // Portal de Marina vê só a mensagem dela (com variável interpolada) e confirma leitura
  const mMsgs = await A.call(portalMarina, 'GET', '/api/portal/messages');
  assert.equal(mMsgs.status, 200);
  assert.equal(mMsgs.body.unread, 1);
  assert.equal(mMsgs.body.items[0].title, 'Aviso para Marina Silva');

  // Responsável Carla NÃO consegue marcar como lida a entrega exclusiva de Marina
  const tryCross = await A.call(portalResp, 'POST', `/api/portal/messages/${mMsgs.body.items[0].id}/read`, {});
  assert.equal(tryCross.status, 404);

  // Marina confirma leitura → read_count da campanha sobe
  const afterRead = await A.call(portalMarina, 'POST', `/api/portal/messages/${mMsgs.body.items[0].id}/read`, {});
  assert.equal(afterRead.body.unread, 0);
  const campDetail = (await A.call(adminA, 'GET', `/api/comm/campaigns/${sent.body.campaign.id}`)).body;
  assert.equal(campDetail.campaign.read_count, 1);

  // Isolamento multiacademia: Academia B não vê nada da Academia A
  const ovB = (await B.call(adminB, 'GET', '/api/comm/overview')).body;
  assert.equal(ovB.kpis.sent_30d, 0);
  assert.equal((await B.call(adminB, 'GET', `/api/comm/campaigns/${sent.body.campaign.id}`)).status, 404);
  void stuBeta;
});

await step('arquitetura honesta de provedores externos: bloqueia sem credencial, recusa 200 sem ID e confirma envio real + retry', async () => {
  // 1. Sem provedor configurado → status blocked_unconfigured, NUNCA sent
  const rBlocked = (await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Teste E-mail Sem Provedor',
    body: 'Mensagem externa.',
    audience_type: 'individual',
    channels: ['email', 'whatsapp'],
    segment: { student_ids: [stu1.id] }
  })).body;
  assert.equal(rBlocked.campaign.sent_count, 0);
  assert.equal(rBlocked.campaign.failed_count, 2);
  assert.ok(rBlocked.deliveries.every(d => d.status === 'blocked_unconfigured'));

  // 2. Configura provedores e injeta credenciais no env + intercepta fetch para testar falha sem ID e sucesso confirmado
  A.env.COMM_EMAIL_API_KEY = 're_real_test_key';
  A.env.COMM_WHATSAPP_TOKEN = 'wa_real_test_token';
  await A.call(adminA, 'PUT', '/api/comm/providers/email', { provider: 'resend', enabled: true, sender_id: 'avisos@alpha.test', sender_name: 'Alpha BJJ' });
  await A.call(adminA, 'PUT', '/api/comm/providers/whatsapp', { provider: 'whatsapp_cloud', enabled: true, sender_id: '1099887766' });

  const origFetch = globalThis.fetch;
  try {
    // 2a. Provedor responde 200 sem ID de confirmação → DEVE falhar (não marca como enviada!)
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    const unconf = (await A.call(adminA, 'POST', '/api/comm/campaigns', {
      title: 'Sem ID do provedor',
      body: 'Não pode virar enviada.',
      audience_type: 'individual',
      channels: ['email'],
      segment: { student_ids: [stu1.id] }
    })).body;
    assert.equal(unconf.campaign.sent_count, 0);
    assert.equal(unconf.deliveries[0].status, 'failed');
    assert.equal(unconf.deliveries[0].error_code, 'unconfirmed_provider_response');

    // 2b. Provedor responde 200 com IDs reais → retry da falha anterior passa a sent, e WhatsApp Cloud também confirma!
    globalThis.fetch = async url => {
      if (String(url).includes('resend.com')) return new Response(JSON.stringify({ id: 're_msg_98765' }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.HBgLNTUxMTk4ODg4MTExMQ==' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const retried = (await A.call(adminA, 'POST', `/api/comm/deliveries/${unconf.deliveries[0].id}/retry`, {})).body;
    assert.equal(retried.campaign.sent_count, 1);
    assert.equal(retried.deliveries[0].status, 'sent');
    assert.equal(retried.deliveries[0].provider_ref, 're_msg_98765');

    const waOk = (await A.call(adminA, 'POST', '/api/comm/campaigns', {
      title: 'Confirmação WhatsApp',
      body: 'Olá pelo WhatsApp oficial.',
      audience_type: 'individual',
      channels: ['whatsapp'],
      segment: { student_ids: [stu1.id] }
    })).body;
    assert.equal(waOk.campaign.sent_count, 1);
    assert.equal(waOk.deliveries[0].provider_ref, 'wamid.HBgLNTUxMTk4ODg4MTExMQ==');
  } finally {
    globalThis.fetch = origFetch;
  }
});

await step('proteção contra envio em massa sem confirmação (>25 destinatários exige confirm_mass)', async () => {
  for (let i = 1; i <= 26; i++) {
    await B.call(adminB, 'POST', '/api/students', { name: `Atleta Lote ${String(i).padStart(2, '0')}`, start_date: today });
  }
  const blocked = await B.call(adminB, 'POST', '/api/comm/campaigns', {
    title: 'Aviso Geral Grande',
    body: 'Comunicado para toda a academia.',
    audience_type: 'students',
    segment: { student_status: 'ativo' }
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.code, 'mass_confirm_required');

  const confirmed = await B.call(adminB, 'POST', '/api/comm/campaigns', {
    title: 'Aviso Geral Grande',
    body: 'Comunicado para toda a academia.',
    audience_type: 'students',
    segment: { student_status: 'ativo' },
    confirm_mass: true
  });
  assert.equal(confirmed.status, 201);
  assert.equal(confirmed.body.campaign.sent_count, 27);
});

await step('agendamento: recusa passado, controla autoria no cancelamento e executa uma única vez sob concorrência', async () => {
  const past = await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Passado', body: 'Texto', audience_type: 'staff', scheduled_for: '2020-01-01T10:00'
  });
  assert.equal(past.status, 400);

  const sched = (await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Programado Concorrente', body: 'Reunião amanhã.', category: 'equipe', audience_type: 'staff', scheduled_for: `${addDays(today, 2)}T09:30`
  })).body.campaign;
  assert.equal(sched.status, 'scheduled');
  assert.equal((await A.call(profA, 'POST', `/api/comm/campaigns/${sched.id}/cancel`, {})).status, 403, 'professor não cancela agendamento criado pelo admin');

  // Adianta scheduled_for no banco para simular chegada do horário e dispara 2 processamentos simultâneos
  A.DB.raw.prepare('UPDATE comm_campaigns SET scheduled_for = ? WHERE id = ?').run(new Date(Date.now() - 5000).toISOString(), sched.id);
  const [p1, p2] = await Promise.all([
    A.call(adminA, 'POST', '/api/comm/process-due', {}),
    A.call(profA, 'POST', '/api/comm/process-due', {})
  ]);
  assert.equal(p1.body.processed + p2.body.processed, 1, 'exatamente uma execução processa o agendamento');
  const detail = (await A.call(adminA, 'GET', `/api/comm/campaigns/${sched.id}`)).body;
  assert.equal(detail.campaign.status, 'completed');
  assert.equal(detail.campaign.sent_count, 2); // Admin + Prof Bruno
});

await step('automações: 8 regras, hooks de boas-vindas/horário, faltas consecutivas + tarefa CRM, financeiro integrado e idempotência', async () => {
  // Registra 3 chamadas em clsGi com presença de Lucas, mas sem presença de Marina (3 faltas consecutivas de Marina)
  for (const d of [-10, -7, -3]) {
    await A.call(adminA, 'POST', '/api/lessons', { class_id: clsGi.id, date: addDays(today, d), start_time: '19:00', end_time: '20:30', student_ids: [stu2.id] });
  }

  // Ativa todas as regras de automação
  const rules = (await A.call(adminA, 'GET', '/api/comm/automations')).body.automations;
  assert.equal(rules.length, 8);
  for (const r of rules) {
    await A.call(adminA, 'PUT', `/api/comm/automations/${r.id}`, { enabled: true, channels: ['internal'] });
  }

  // Executa todas as regras: mensalidade_vencida roda sem candidatos (nenhuma cobrança vencida ainda), as demais disparam para os elegíveis
  const run1 = (await A.call(adminA, 'POST', '/api/comm/automations/run', {})).body;
  const byTrig1 = Object.fromEntries(run1.results.map(r => [r.trigger_type, r]));
  assert.notEqual(byTrig1.mensalidade_vencida.status, 'skipped', 'com o Financeiro integrado a regra não é pulada');
  assert.equal(byTrig1.mensalidade_vencida.sent, 0, 'sem cobrança vencida ainda: nada a enviar');
  assert.ok(byTrig1.faltas_consecutivas.sent >= 1, 'alertou Marina por 3 faltas consecutivas');
  assert.ok(byTrig1.sem_frequencia.sent >= 1, 'alertou alunos sem frequência recente');
  assert.ok(byTrig1.evento_lembrete.sent >= 1, 'lembrou Marina sobre Copa Alpha');
  assert.ok(byTrig1.aniversario.sent >= 1, 'enviou parabéns para Marina aniversariante de hoje');

  // Verifica que a regra de retenção criou tarefa aberta de acompanhamento no CRM
  const tasks = (await A.call(adminA, 'GET', `/api/crm/tasks?status=pendentes`)).body.items;
  assert.ok(tasks.some(t => t.target && t.target.id === stu1.id), 'tarefa de acompanhamento criada automaticamente no CRM');

  // 2ª execução imediata: idempotência total (0 novos envios duplicados!)
  const run2 = (await A.call(adminA, 'POST', '/api/comm/automations/run', {})).body;
  const totalSent2 = run2.results.reduce((s, r) => s + (r.sent || 0), 0);
  assert.equal(totalSent2, 0, 'segunda execução seguida não envia nenhuma mensagem duplicada');

  // Hook automático de boas-vindas ao cadastrar novo aluno + compatibilidade com P3-3 delete!
  const novoStu = (await A.call(adminA, 'POST', '/api/students', { name: 'Novo Aluno Boas-Vindas', start_date: today })).body.student;
  const novoComms = (await A.call(adminA, 'GET', `/api/students/${novoStu.id}/communications`)).body.items;
  assert.equal(novoComms.length, 1);
  assert.equal(novoComms[0].category, 'boas_vindas');

  // P3-3: excluir aluno recém-criado sem histórico oficial limpa entregas auxiliares sem erro de FK
  const pvDel = (await A.call(adminA, 'GET', `/api/students/${novoStu.id}/delete-preview`)).body;
  assert.equal(pvDel.allowed, true);
  // Limpa a interação automática de boas-vindas para conferir ou exclui direto (P3-3 limpa crm_interactions e comm_deliveries!)
  const delRes = await A.call(adminA, 'DELETE', `/api/students/${novoStu.id}`, { preview_token: pvDel.preview_token });
  assert.equal(delRes.status, 200);

  // Hook automático de mudança de horário ao editar turma
  await A.call(adminA, 'PUT', `/api/classes/${clsGi.id}`, {
    name: clsGi.name, weekday: clsGi.weekday, start_time: '19:30', end_time: '21:00', modality: 'gi', level: 'todos', instructor_id: profAId, active: 1, max_capacity: 10
  });
  const mComms = (await A.call(adminA, 'GET', `/api/students/${stu1.id}/communications`)).body.items;
  assert.ok(mComms.some(c => c.category === 'horario' && c.body.includes('19:30–21:00')), 'mudança de horário avisou alunos matriculados');

  // Com o módulo Financeiro REAL integrado (cobrança criada pela API dele): uma mensalidade de R$ 250,00 vencida há 10 dias vira
  // inadimplência para a segmentação e dispara a automação mensalidade_vencida, sem duplicar cálculo.
  const finCharge = await A.call(adminA, 'POST', '/api/fin/charges', { student_id: stu1.id, description: 'Mensalidade vencida', due_date: addDays(today, -10), amount_cents: 25000 });
  assert.equal(finCharge.status, 201, 'cobrança vencida criada pelo Financeiro real');

  const pvOverdue = (await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { financial_overdue: true } })).body;
  assert.equal(pvOverdue.financial_available, true);
  assert.equal(pvOverdue.reach.total, 1);
  assert.equal(pvOverdue.sample[0].display_name, 'Marina Silva');

  const finRule = rules.find(r => r.trigger_type === 'mensalidade_vencida');
  const finRun = (await A.call(adminA, 'POST', '/api/comm/automations/run', { automation_id: finRule.id })).body;
  assert.ok(finRun.results[0].sent >= 1, 'regra mensalidade_vencida disparou ao detectar cobrança vencida em fin_charges');

  // Sem o módulo Financeiro (Academia B): a mesma regra é pulada com explicação, sem erro.
  const rulesB = (await B.call(adminB, 'GET', '/api/comm/automations')).body.automations;
  const finRuleB = rulesB.find(r => r.trigger_type === 'mensalidade_vencida');
  assert.equal((await B.call(adminB, 'PUT', '/api/comm/automations/' + finRuleB.id, { enabled: true, channels: ['internal'] })).status, 200);
  const finRunB = (await B.call(adminB, 'POST', '/api/comm/automations/run', { automation_id: finRuleB.id })).body;
  assert.equal(finRunB.results[0].status, 'skipped', 'sem o módulo Financeiro a regra é pulada'); 
});

console.log('\nCOMUNICAÇÃO E AUTOMAÇÕES OK');
