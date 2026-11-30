// Sprint 5 — Gestão Inteligente: testes direcionados das regras invioláveis e entregas da sprint.
// Cobre:
//   1. Inteligência e Financeiro 100% exclusivos do Admin (Professor recebe 403).
//   2. Radar da Academia cruzando retenção (EXCLUSIVAMENTE presenças oficiais, ignorando check-ins pendentes),
//      CRM (leads sem follow-up 7+ dias), Estoque (itens zerados/abaixo do mínimo) e Financeiro + CSV `radar`.
//   3. Comunicação: aviso geral deduplica responsável com 2+ filhos (1 envio externo consolidado listando ambos os filhos;
//      no canal interno, uma entrega por filho que o Portal agrupa em 1 item com o selo de cada filho),
//      aviso personalizado com `{aluno}` identifica cada filho individualmente, revogação de vínculo bloqueia acesso
//      imediatamente, e canal externo sem credenciais COMM_* é informado honestamente (nunca simulado).
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

function createAcademy() {
  const DB = makeD1();
  DB.load(path.join(ROOT, 'db/schema.sql'));
  DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
  const code = generateCode();
  DB.raw.exec(buildSetupSql(code));
  return { DB, env: { DB, ASSETS: { fetch: () => new Response('static') } }, code };
}

async function req(env, method, p, body, ck = '') {
  const r = await W.fetch(new Request('https://tatame.test' + p, {
    method,
    headers: {
      ...(body !== undefined && body !== null ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
      ...(ck ? { cookie: ck } : {})
    },
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined
  }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  return { status: r.status, body: data, cookie: sc, headers: r.headers };
}

async function step(name, fn) {
  await fn();
  console.log('✓', name);
}

const A = createAcademy();

// 1. Setup Admin e Professor
const setupRes = await req(A.env, 'POST', '/api/setup', {
  setup_code: A.code,
  academy_name: 'Tatame Sprint 5',
  name: 'Admin Mestre',
  email: 'admin@sprint5.test',
  password: 'Password123!'
});
assert.equal(setupRes.status, 201);
const adminCk = setupRes.cookie;

const profCreate = await req(A.env, 'POST', '/api/staff', {
  name: 'Prof Marina',
  email: 'marina@sprint5.test',
  password: 'Password123!',
  role: 'professor'
}, adminCk);
assert.equal(profCreate.status, 201);
const profLogin = await req(A.env, 'POST', '/api/login', {
  email: 'marina@sprint5.test',
  password: 'Password123!'
});
assert.equal(profLogin.status, 200);
const profCk = profLogin.cookie;

await step('permissões invioláveis: Professor recebe 403 em Inteligência, CSV Radar e Financeiro', async () => {
  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard', null, profCk)).status, 403);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/export.csv?type=radar', null, profCk)).status, 403);
  assert.equal((await req(A.env, 'GET', '/api/fin/overview', null, profCk)).status, 403);
  assert.equal((await req(A.env, 'GET', '/api/intelligence/dashboard', null, adminCk)).status, 200);
});

// Cria alunos, turma, aula, check-in pendente (NUNCA conta como presença), lead parado, estoque crítico e cobrança vencida
const stuAusente = (await req(A.env, 'POST', '/api/students', {
  name: 'Aluno Sem Treino', belt: 'branca', degrees: 0, start_date: addDays(today, -40)
}, adminCk)).body.student;
const stuFilho1 = (await req(A.env, 'POST', '/api/students', {
  name: 'Pedro Irmão', belt: 'branca', degrees: 1, start_date: addDays(today, -10)
}, adminCk)).body.student;
const stuFilho2 = (await req(A.env, 'POST', '/api/students', {
  name: 'Sofia Irmã', belt: 'branca', degrees: 0, start_date: addDays(today, -10)
}, adminCk)).body.student;

// Cria aula e check-in PENDENTE para Aluno Sem Treino — NÃO pode tirar ele do risco de evasão!
const clsRes = await req(A.env, 'POST', '/api/classes', {
  name: 'Adulto Gi Noite', weekday: new Date().getDay(), start_time: '19:00', end_time: '20:30', modality: 'gi'
}, adminCk);
assert.equal(clsRes.status, 201);
const clsId = clsRes.body.id;
const lessonRes = await req(A.env, 'POST', '/api/lessons', {
  date: today, start_time: '19:00', end_time: '20:30', modality: 'gi', class_id: clsId
}, adminCk);
assert.equal(lessonRes.status, 201);
const lessonId = lessonRes.body.id || lessonRes.body.lesson?.id;
// Insere check-in pendente diretamente (sem confirmar na chamada oficial)
A.DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, class_id, lesson_id, slot, name, start_time, end_time, status, requested_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(
  'c0000000-0000-4000-8000-000000000001', stuAusente.id, today, clsId, lessonId, `c:${clsId}:${today}`, 'Adulto Gi Noite', '19:00', '20:30', new Date().toISOString()
);

// Lead parado há 10 dias sem interação nem tarefa
const leadRes = await req(A.env, 'POST', '/api/crm/leads', {
  name: 'Lead Parado 10d', source: 'instagram', phone: '11999990001'
}, adminCk);
assert.equal(leadRes.status, 201);
const leadId = leadRes.body.lead.id;
A.DB.raw.prepare(`UPDATE crm_leads SET created_at = ?, updated_at = ? WHERE id = ?`).run(
  addDays(today, -10) + 'T12:00:00.000Z', addDays(today, -10) + 'T12:00:00.000Z', leadId
);

// Produto de estoque com 1 variação zerada e 1 abaixo do mínimo
const prodRes = await req(A.env, 'POST', '/api/stock/products', {
  name: 'Quimono Oficial',
  variants: [
    { name: 'A1', size: 'A1', initial_qty: 0, min_qty: 3 },
    { name: 'A2', size: 'A2', initial_qty: 2, min_qty: 5 },
    { name: 'A3', size: 'A3', initial_qty: 10, min_qty: 3 }
  ]
}, adminCk);
assert.equal(prodRes.status, 201);

// Cobrança vencida no Financeiro (sem mexer nas regras financeiras)
const planRes = await req(A.env, 'POST', '/api/fin/plans', {
  name: 'Plano Mensal', amount_cents: 18000, billing_cycle: 'monthly'
}, adminCk);
assert.equal(planRes.status, 201);
const chargeRes = await req(A.env, 'POST', '/api/fin/charges', {
  student_id: stuAusente.id,
  description: 'Mensalidade atrasada',
  amount_cents: 18000,
  due_date: addDays(today, -5)
}, adminCk);
assert.equal(chargeRes.status, 201);

await step('Radar da Academia cruza retenção (somente presenças oficiais, ignorando check-in pendente), CRM, Estoque e Financeiro + CSV', async () => {
  const dash = (await req(A.env, 'GET', `/api/intelligence/dashboard?from=${addDays(today, -29)}&to=${today}`, null, adminCk)).body;
  assert.ok(dash.radar && dash.stock, 'resposta inclui blocos radar e stock');

  // Check-in pendente NÃO conta como presença oficial
  assert.ok(dash.retention.watchlist.some(w => w.id === stuAusente.id), 'aluno com apenas check-in pendente continua em risco na retenção');
  assert.equal(dash.principal.attendance.total_presences.cur, 0, 'check-in pendente nunca soma em presenças oficiais');

  // Estoque crítico integrado ao Radar
  assert.equal(dash.stock.available, true);
  assert.equal(dash.stock.zero_count, 1, '1 variação zerada (A1)');
  assert.equal(dash.stock.low_count, 1, '1 variação baixa (A2)');
  assert.equal(dash.radar.summary.stock_alerts, 2);
  assert.equal(dash.radar.summary.stock_zero, 1);

  // CRM lead parado há 10 dias integrado ao Radar
  assert.ok(dash.radar.summary.unattended_leads >= 1, 'lead sem follow-up há 7+ dias no Radar');

  // Financeiro inadimplente integrado ao Radar
  assert.equal(dash.radar.summary.financial_available, true);
  assert.equal(dash.radar.summary.financial_overdue_students, 1);
  assert.equal(dash.radar.summary.financial_overdue_cents, 18000);

  // As 4 áreas aparecem nas ações recomendadas
  const domains = dash.radar.actions.map(a => a.domain);
  assert.ok(domains.includes('retencao'), 'ação de retenção');
  assert.ok(domains.includes('comercial'), 'ação comercial');
  assert.ok(domains.includes('estoque'), 'ação de estoque');
  assert.ok(domains.includes('financeiro'), 'ação financeira');

  // Export CSV do Radar + trilha de auditoria
  const csvRes = await req(A.env, 'GET', `/api/intelligence/export.csv?type=radar&from=${addDays(today, -29)}&to=${today}`, null, adminCk);
  assert.equal(csvRes.status, 200);
  assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'), 'content-type text/csv');
  assert.ok(csvRes.body.includes('Ação Recomendada'), 'cabeçalho do CSV do Radar presente');
  assert.ok(csvRes.body.includes('Quimono Oficial'), 'item de estoque crítico presente no CSV do Radar');
  assert.ok(csvRes.body.includes('Aluno Sem Treino'), 'aluno em risco presente no CSV do Radar');
  assert.ok(csvRes.body.includes('Lead Parado 10d'), 'lead parado presente no CSV do Radar');
});

await step('Comunicação: deduplicação de responsável com 2+ filhos em aviso geral, identificação por filho em {aluno}, revogação bloqueia acesso e canal externo não configurado nunca simula', async () => {
  // Ativa conta de responsável vinculada aos 2 filhos (Pedro Irmão e Sofia Irmã)
  const inv1Res = await req(A.env, 'POST', `/api/students/${stuFilho1.id}/portal/invite`, {
    kind: 'guardian', email: 'mae@familia.test', name: 'Ana Mãe'
  }, adminCk);
  assert.ok(inv1Res.status === 200 || inv1Res.status === 201, JSON.stringify(inv1Res.body));
  const inv1 = inv1Res.body.issued;
  const act1 = await req(A.env, 'POST', '/api/portal/activate', {
    email: 'mae@familia.test', code: inv1.code, password: 'Password123!', password_confirm: 'Password123!'
  });
  assert.equal(act1.status, 200);
  const famCk = act1.cookie;

  const inv2Res = await req(A.env, 'POST', `/api/students/${stuFilho2.id}/portal/invite`, {
    kind: 'guardian', email: 'mae@familia.test', name: 'Ana Mãe'
  }, adminCk);
  assert.ok(inv2Res.status === 200 || inv2Res.status === 201, JSON.stringify(inv2Res.body));
  const sofiaLinkId = inv2Res.body.accounts.find(a => a.email === 'mae@familia.test').link_id;

  // 1. Prévia de aviso geral (sem {aluno}): mostra family_summary e deduplica 1 entrega consolidada para a mãe
  const pvGen = (await req(A.env, 'POST', '/api/comm/segment-preview', {
    audience_type: 'guardians',
    channels: ['internal', 'email'],
    segment: { student_status: 'ativo' },
    title: 'Academia fechada no feriado',
    body: 'Na sexta-feira não haverá treinos.'
  }, adminCk)).body;
  assert.equal(pvGen.reach.total, 1, 'aviso geral deduplica responsável com 2 filhos em 1 entrega');
  assert.equal(pvGen.family_summary.unique_guardians, 1);
  assert.equal(pvGen.family_summary.multi_child_count, 1);
  assert.ok(pvGen.sample[0].display_name.includes('Pedro Irmão') && pvGen.sample[0].display_name.includes('Sofia Irmã'), 'identifica ambos os filhos na prévia');
  assert.ok(pvGen.channel_warnings.some(w => /Canal externo não configurado/.test(w.message)), 'aviso explícito de canal externo não configurado');

  // 2. Disparo de aviso geral (interno + email sem credenciais COMM_*):
  //    - interno = 1 entrega POR FILHO (sent), mesmo texto, para a mesma conta: o Portal mostra 1 item com o selo de cada filho
  //      (uma entrega sem aluno aparecia como "Para você", sem identificar os filhos, e sobrevivia à revogação do vínculo)
  //    - email = 1 entrega consolidada blocked_unconfigured (NUNCA simulado como sent!)
  const genCamp = (await req(A.env, 'POST', '/api/comm/campaigns', {
    title: 'Feriado Municipal',
    body: 'Não haverá aula nesta sexta.',
    audience_type: 'guardians',
    segment: { student_status: 'ativo' },
    channels: ['internal', 'email'],
    request_id: 's5-camp-gen-001'
  }, adminCk)).body;
  const genInternal = genCamp.deliveries.filter(d => d.channel === 'internal');
  const genEmail = genCamp.deliveries.filter(d => d.channel === 'email');
  assert.equal(genInternal.length, 2, 'canal interno: uma entrega por filho (o Portal agrupa as iguais em 1 item)');
  assert.deepEqual(genInternal.map(d => d.student_id).sort(), [stuFilho1.id, stuFilho2.id].sort(), 'cada entrega interna identifica um dos filhos');
  assert.ok(genInternal.every(d => d.status === 'sent' && d.recipient_kind === 'guardian'));
  const famGen = (await req(A.env, 'GET', '/api/portal/messages', null, famCk)).body.items.filter(m => m.title === 'Feriado Municipal');
  assert.equal(famGen.length, 2, 'Portal: as duas entregas do aviso geral chegam à mãe (agrupadas na interface)');
  assert.deepEqual(famGen.map(m => m.student_name).sort(), ['Pedro Irmão', 'Sofia Irmã'], 'Portal: o aviso geral identifica os dois filhos');
  assert.ok(famGen.every(m => m.body === 'Não haverá aula nesta sexta.' && !/{/.test(m.title)), 'mesmo texto nas duas entregas (agrupáveis)');
  assert.equal(genEmail.length, 1, 'e-mail: 1 envio consolidado para a mãe com 2 filhos');
  assert.equal(genEmail[0].student_id, null, 'e-mail consolidado não pertence a um filho só');
  assert.equal(genEmail[0].status, 'blocked_unconfigured', 'e-mail sem credencial COMM_* fica bloqueado, nunca simulado');

  // 3. Aviso personalizado com {aluno}: 2 entregas individualizadas (1 para cada filho)
  const childCamp = (await req(A.env, 'POST', '/api/comm/campaigns', {
    title: 'Evolução de {aluno}',
    body: 'Olá {responsavel}, parabéns ao desempenho de {aluno}!',
    audience_type: 'guardians',
    segment: { student_status: 'ativo' },
    channels: ['internal'],
    request_id: 's5-camp-child-002'
  }, adminCk)).body;
  assert.equal(childCamp.deliveries.length, 2, 'aviso com {aluno} gera 1 entrega individual por filho');
  const sofiaDeliv = childCamp.deliveries.find(d => d.student_id === stuFilho2.id);
  assert.ok(sofiaDeliv && sofiaDeliv.recipient_name.includes('Sofia Irmã'), 'entrega de Sofia identificada pelo nome');
  const msgsBefore = (await req(A.env, 'GET', '/api/portal/messages', null, famCk)).body.items;
  assert.ok(msgsBefore.some(m => m.student_id === stuFilho2.id && m.title.includes('Sofia Irmã')), 'título renderizado com o nome de Sofia');

  // 4. Revogação do vínculo de Sofia bloqueia imediatamente o acesso da mãe às mensagens de Sofia
  assert.equal((await req(A.env, 'POST', `/api/portal/links/${sofiaLinkId}/revoke`, {}, adminCk)).status, 200);
  const msgsAfter = (await req(A.env, 'GET', '/api/portal/messages', null, famCk)).body.items;
  assert.ok(!msgsAfter.some(m => m.student_id === stuFilho2.id), 'mensagens de Sofia removidas após revogação');
  assert.ok(msgsAfter.some(m => m.student_id === stuFilho1.id), 'mensagens de Pedro mantidas');
  const genAfter = msgsAfter.filter(m => m.title === 'Feriado Municipal');
  assert.ok(genAfter.length === 1 && genAfter[0].student_id === stuFilho1.id, 'aviso geral: depois da revogação fica só a entrega do Pedro');
  assert.equal((await req(A.env, 'POST', `/api/portal/messages/${sofiaDeliv.id}/read`, {}, famCk)).status, 404, 'leitura da mensagem de Sofia bloqueada com 404');
});

console.log('\nOK — gestao_inteligente.mjs');
