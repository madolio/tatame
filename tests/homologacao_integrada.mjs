// Homologação Integrada do Tatame — Validação Cruzada Completa:
//   1. Cadeia completa de migrations (000..015), compatibilidade com banco 000..003 com dados, paridade com schema.sql, rollbacks reversos e anonimização;
//   2. Segurança e isolamento multiacademia (DB_A vs DB_B) nos 4 perfis: Admin, Professor, Aluno e Família (Responsável);
//   3. Fluxos integrados reais:
//      - Automação boas_vindas no cadastro + exclusão segura P3-3 limpando entregas;
//      - Financeiro (plano, assinatura, mensalidade vencida parcial, despesa paga) -> Comunicação (segmento financial_overdue + automação mensalidade_vencida idempotente + falha fechada sem credencial externa e sem confirmação de ID do provedor) -> CRM (interação e tarefa) -> Portal (leitura pelo aluno/família e revogação de vínculo) -> Inteligência (paridade matemática exata em centavos com /api/fin/overview e exportação CSV com proteção contra fórmula);
//      - Bloqueio P3-3 por vínculo financeiro, inclusive sob concorrência.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);

const TZ = 'America/Sao_Paulo';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const CUR = today.slice(0, 7);
const addDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const compAdd = (c, n) => { const t = +c.slice(0, 4) * 12 + +c.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const PREV1 = compAdd(CUR, -1);

let fails = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { fails++; console.error('FAIL', name, '\n', e); }
}

function makeAcademy(extraEnv = {}) {
  const DB = makeD1();
  DB.load(path.join(ROOT, 'db/schema.sql'));
  DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
  const code = generateCode();
  DB.raw.exec(buildSetupSql(code));
  const env = { DB, ASSETS: { fetch: () => new Response('static') }, ...extraEnv };
  const call = async (ck, method, p, body, headers = {}) => {
    const r = await W.fetch(new Request('https://tatame.test' + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
        ...(ck ? { cookie: ck } : {}),
        ...headers
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    }), env);
    const sc = (r.headers.get('set-cookie') || '').split(';')[0];
    const rawBytes = new Uint8Array(await r.arrayBuffer());
    const text = new TextDecoder('utf-8').decode(rawBytes);
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, headers: r.headers, body: json, text, rawBytes, cookie: sc };
  };
  return { DB, raw: DB.raw, env, code, call };
}

// =====================================================================
// BLOCO 1: BANCO, SEQUÊNCIA DE MIGRATIONS, DADOS ANTIGOS E ROLLBACKS
// =====================================================================
await step('Bloco 1.1: sequência completa de migrations sobre banco antigo (000..003 com dados) preserva dados e iguala schema.sql', async () => {
  const migDir = path.join(ROOT, 'db/migrations');
  const rollDir = path.join(ROOT, 'db/rollbacks');
  const migs = fs.readdirSync(migDir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();
  assert.ok(migs.length >= 16, `esperadas ao menos 16 migrations (000..015), encontradas: ${migs.length}`);

  const nums = migs.map(f => Number(f.slice(0, 3)));
  for (let i = 0; i < nums.length; i++) assert.equal(nums[i], i, `numeração sequencial quebrada em ${migs[i]}`);

  const legacy = makeD1();
  for (const f of migs.filter(x => Number(x.slice(0, 3)) <= 3)) {
    legacy.raw.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  }
  legacy.raw.prepare("INSERT INTO staff (id, name, email, pass_hash, pass_salt, role) VALUES ('st-1', 'Admin Antigo', 'antigo@x.test', 'h', 's', 'admin')").run();
  legacy.raw.prepare("INSERT INTO students (id, name, belt, degrees, start_date, belt_since, degree_since, status) VALUES ('stu-1', 'Aluno Legado', 'azul', 2, '2024-02-10', '2024-02-10', '2024-02-10', 'ativo')").run();
  legacy.raw.prepare("INSERT INTO lessons (id, date, start_time, end_time, modality, roll_called) VALUES ('les-1', '2025-05-10', '19:00', '20:00', 'gi', 1)").run();
  legacy.raw.prepare("INSERT INTO attendance (lesson_id, student_id) VALUES ('les-1', 'stu-1')").run();

  const snapCore = () => JSON.stringify({
    staff: legacy.raw.prepare('SELECT id, name, email FROM staff').all(),
    students: legacy.raw.prepare('SELECT id, name, belt, degrees FROM students').all(),
    lessons: legacy.raw.prepare('SELECT id, date FROM lessons').all(),
    att: legacy.raw.prepare('SELECT lesson_id, student_id FROM attendance').all()
  });
  const before = snapCore();

  for (const f of migs.filter(x => Number(x.slice(0, 3)) > 3)) {
    legacy.raw.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  }
  assert.equal(snapCore(), before, 'dados pré-existentes intactos após aplicar toda a cadeia');
  assert.equal(legacy.raw.prepare('PRAGMA foreign_key_check').all().length, 0, 'FKs limpas após migrar');
  assert.equal(legacy.raw.prepare('PRAGMA quick_check').get().quick_check, 'ok', 'quick_check ok');

  const fresh = makeD1();
  fresh.load(path.join(ROOT, 'db/schema.sql'));
  const objs = d => d.raw.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(x => `${x.type}:${x.name}`);
  assert.deepEqual(objs(legacy), objs(fresh), 'objetos do banco migrado idênticos a db/schema.sql');

  assert.ok(legacy.raw.prepare('SELECT count(*) n FROM crm_stages').get().n >= 7);
  assert.equal(legacy.raw.prepare('SELECT count(*) n FROM fin_expense_categories').get().n, 8);
  assert.equal(legacy.raw.prepare('SELECT count(*) n FROM comm_providers').get().n, 3);
  assert.equal(legacy.raw.prepare('SELECT count(*) n FROM comm_automations').get().n, 8);

  // Rollback reverso das migrations novas (015..004)
  const downs = migs.filter(x => Number(x.slice(0, 3)) >= 4).reverse();
  for (const f of downs) {
    const downFile = path.join(rollDir, f.replace(/\.sql$/, '.down.sql'));
    assert.ok(fs.existsSync(downFile), `rollback ausente para ${f}`);
    legacy.raw.exec(fs.readFileSync(downFile, 'utf8'));
  }
  assert.equal(snapCore(), before, 'dados 000..003 preservados após reverter todos os rollbacks 015..004');
  assert.equal(legacy.raw.prepare('PRAGMA foreign_key_check').all().length, 0, 'FKs limpas após rollbacks');
});

// =====================================================================
// BLOCO 2: MULTIACADEMIA E MATRIZ DOS 4 PERFIS (ADMIN, PROF, ALUNO, FAMÍLIA)
// =====================================================================
const A = makeAcademy();
const B = makeAcademy();

let adminA = '', profA = '', adminB = '';
let stuAdultoId = '', stuFilho1Id = '', stuFilho2Id = '', stuBId = '';
let portalAdultoCk = '', portalFamiliaCk = '', linkFilho2Id = '';

await step('Bloco 2.1: setup de duas academias e ativação dos 4 perfis (Admin, Professor, Aluno e Família)', async () => {
  adminA = (await A.call('', 'POST', '/api/setup', { academy_name: 'Academia Alfa', name: 'Mestre Alfa', email: 'admin@alfa.test', password: 'cordafina-71', setup_code: A.code })).cookie;
  await A.call(adminA, 'POST', '/api/staff', { name: 'Prof. Marcos', email: 'prof@alfa.test', password: 'cordafina-72', role: 'professor', belt: 'preta' });
  profA = (await A.call('', 'POST', '/api/login', { email: 'prof@alfa.test', password: 'cordafina-72' })).cookie;

  adminB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Academia Beta', name: 'Mestre Beta', email: 'admin@beta.test', password: 'cordafina-73', setup_code: B.code })).cookie;
  stuBId = (await B.call(adminB, 'POST', '/api/students', { name: 'Aluno Secreto Beta', start_date: addDays(today, -30) })).body.student.id;
  await B.call(adminB, 'POST', '/api/fin/plans', { name: 'Plano Beta', amount_cents: 30000, period: 'mensal' });

  stuAdultoId = (await A.call(adminA, 'POST', '/api/students', { name: '=Marina Adulta', birth_date: '1996-04-10', email: 'marina@alfa.test', phone: '11 98111-2222', start_date: addDays(today, -90) })).body.student.id;
  stuFilho1Id = (await A.call(adminA, 'POST', '/api/students', { name: 'Pedro Filho', birth_date: '2015-05-10', start_date: addDays(today, -60) })).body.student.id;
  stuFilho2Id = (await A.call(adminA, 'POST', '/api/students', { name: 'Sofia Filha', birth_date: '2017-08-20', start_date: addDays(today, -60) })).body.student.id;

  const invAdulto = (await A.call(adminA, 'POST', `/api/students/${stuAdultoId}/portal/invite`, { kind: 'student', email: 'marina@alfa.test' })).body.issued;
  portalAdultoCk = (await A.call('', 'POST', '/api/portal/activate', { email: 'marina@alfa.test', code: invAdulto.code, password: 'senhaportal1', password_confirm: 'senhaportal1' })).cookie;

  const invMae1 = (await A.call(adminA, 'POST', `/api/students/${stuFilho1Id}/portal/invite`, { kind: 'guardian', name: 'Cláudia Mãe', email: 'claudia@alfa.test' })).body.issued;
  portalFamiliaCk = (await A.call('', 'POST', '/api/portal/activate', { email: 'claudia@alfa.test', code: invMae1.code, password: 'senhafamilia1', password_confirm: 'senhafamilia1' })).cookie;
  const invMae2 = await A.call(adminA, 'POST', `/api/students/${stuFilho2Id}/portal/invite`, { kind: 'guardian', name: 'Cláudia Mãe', email: 'claudia@alfa.test' });
  assert.equal(invMae2.status, 200);
  linkFilho2Id = invMae2.body.accounts.find(a => a.email === 'claudia@alfa.test').link_id;
});

await step('Bloco 2.2: isolamento multiacademia e fronteiras estritas entre Admin, Professor, Aluno e Família', async () => {
  for (const p of ['/api/state', '/api/fin/overview', '/api/comm/overview', '/api/intelligence/dashboard']) {
    assert.equal((await B.call(adminA, 'GET', p)).status, 401, `adminA bloqueado em Beta (${p})`);
  }
  assert.equal((await B.call(portalAdultoCk, 'GET', '/api/portal/me')).status, 401, 'portal Alfa bloqueado em Beta');
  assert.equal((await A.call(adminA, 'GET', `/api/fin/students/${stuBId}`)).status, 404, 'aluno de Beta invisível no Financeiro de Alfa');

  // Professor bloqueado em áreas exclusivas de Admin (403)
  assert.equal((await A.call(profA, 'GET', '/api/fin/overview')).status, 403);
  assert.equal((await A.call(profA, 'POST', '/api/fin/plans', { name: 'Tentativa', amount_cents: 10000 })).status, 403);
  assert.equal((await A.call(profA, 'GET', '/api/intelligence/dashboard')).status, 403);
  assert.equal((await A.call(profA, 'GET', '/api/intelligence/export.csv?type=operacional')).status, 403);
  assert.equal((await A.call(profA, 'PUT', '/api/comm/providers/email', { provider: 'resend', enabled: true })).status, 403);
  assert.equal((await A.call(profA, 'POST', '/api/comm/automations/run', {})).status, 403);
  assert.equal((await A.call(profA, 'GET', '/api/comm/overview')).status, 200);

  // Portal não acessa endpoints da equipe; Aluno adulto não vê dados dos filhos de outra conta (IDOR 404)
  assert.equal((await A.call(portalAdultoCk, 'GET', '/api/fin/overview')).status, 401);
  assert.equal((await A.call(portalAdultoCk, 'GET', '/api/intelligence/dashboard')).status, 401);
  assert.equal((await A.call(portalAdultoCk, 'GET', `/api/portal/students/${stuFilho1Id}/classes`)).status, 404);
  assert.equal((await A.call(portalAdultoCk, 'GET', `/api/portal/students/${stuFilho1Id}/events`)).status, 404);

  const meFam = (await A.call(portalFamiliaCk, 'GET', '/api/portal/me')).body;
  assert.equal(meFam.students.length, 2);
});

// =====================================================================
// BLOCO 3: FLUXOS INTEGRADOS ENTRE TODOS OS MÓDULOS
// =====================================================================
await step('Bloco 3.1: Automação boas_vindas no cadastro + Exclusão Segura P3-3 limpa comm_deliveries sem erro de FK', async () => {
  const rules = (await A.call(adminA, 'GET', '/api/comm/automations')).body.automations;
  const welcome = rules.find(r => r.trigger_type === 'boas_vindas');
  assert.ok(welcome);
  assert.equal((await A.call(adminA, 'PUT', `/api/comm/automations/${welcome.id}`, { enabled: true, channels: ['internal'] })).status, 200);

  const tmpStu = (await A.call(adminA, 'POST', '/api/students', { name: 'Visitante Efêmero', start_date: today })).body.student;
  const delivsBefore = A.raw.prepare('SELECT count(*) n FROM comm_deliveries WHERE student_id = ?').get(tmpStu.id).n;
  assert.equal(delivsBefore, 1, 'boas_vindas gerou entrega interna no cadastro');

  const pv = await A.call(adminA, 'GET', `/api/students/${tmpStu.id}/delete-preview`);
  assert.equal(pv.status, 200);
  assert.equal(pv.body.allowed, true);
  const del = await A.call(adminA, 'DELETE', `/api/students/${tmpStu.id}`, { preview_token: pv.body.preview_token });
  assert.equal(del.status, 200);
  assert.equal(A.raw.prepare('SELECT count(*) n FROM comm_deliveries WHERE student_id = ?').get(tmpStu.id).n, 0);
  assert.equal(A.raw.prepare('PRAGMA foreign_key_check').all().length, 0);
});

await step('Bloco 3.2: Financeiro <-> Comunicação (inadimplência + automação + falha fechada sem credencial/ID) <-> CRM <-> Portal <-> Inteligência', async () => {
  // 1. Cria plano financeiro R$ 220,00, assina Marina Adulta com desconto de R$ 20,00 (= R$ 200,00) desde PREV1 e Pedro Filho em dia
  const plan = (await A.call(adminA, 'POST', '/api/fin/plans', { name: 'Mensal Jiu-Jitsu', amount_cents: 22000, period: 'mensal', due_day: 5 })).body.plan;
  assert.equal((await A.call(adminA, 'POST', '/api/fin/subscriptions', { student_id: stuAdultoId, plan_id: plan.id, discount_cents: 2000, start_date: PREV1 + '-01', due_day: 5 })).status, 201);
  assert.equal((await A.call(adminA, 'POST', '/api/fin/subscriptions', { student_id: stuFilho1Id, plan_id: plan.id, discount_cents: 0, start_date: PREV1 + '-01', due_day: 5 })).status, 201);

  const genPrev = await A.call(adminA, 'POST', '/api/fin/generate', { competence: PREV1 });
  assert.equal(genPrev.status, 201);
  assert.equal(genPrev.body.charges.created, 2);

  const chMarina = A.raw.prepare('SELECT id FROM fin_charges WHERE student_id = ? AND competence = ?').get(stuAdultoId, PREV1).id;
  const chPedro = A.raw.prepare('SELECT id FROM fin_charges WHERE student_id = ? AND competence = ?').get(stuFilho1Id, PREV1).id;

  // Pedro paga integralmente (R$ 220,00 hoje); Marina paga parcialmente (R$ 50,00 hoje) -> Marina fica com R$ 150,00 vencidos!
  assert.equal((await A.call(adminA, 'POST', '/api/fin/payments', { charge_id: chPedro, method: 'pix', paid_at: today, request_id: 'hom-pay-pedro-01' })).status, 201);
  assert.equal((await A.call(adminA, 'POST', '/api/fin/payments', { charge_id: chMarina, amount_cents: 5000, method: 'pix', paid_at: today, request_id: 'hom-pay-marina-01' })).status, 201);

  // Registra e paga 1 despesa da academia hoje (R$ 80,00)
  const catId = A.raw.prepare('SELECT id FROM fin_expense_categories LIMIT 1').get().id;
  const exp = (await A.call(adminA, 'POST', '/api/fin/expenses', { description: 'Energia tatame', category_id: catId, amount_cents: 8000, due_date: today, request_id: 'hom-exp-0001' })).body.expense;
  assert.equal((await A.call(adminA, 'POST', `/api/fin/expenses/${exp.id}/pay`, { method: 'pix', paid_at: today })).status, 200);

  // 2. Comunicação: prévia de segmentação financial_overdue deve encontrar APENAS Marina (Pedro já quitou!)
  const pvDelinq = await A.call(adminA, 'POST', '/api/comm/segment-preview', { audience_type: 'students', segment: { financial_overdue: true } });
  assert.equal(pvDelinq.status, 200);
  assert.equal(pvDelinq.body.financial_available, true);
  assert.equal(pvDelinq.body.reach.total, 1, 'apenas Marina está inadimplente');
  assert.equal(pvDelinq.body.sample[0].display_name, '=Marina Adulta');

  // 3. Automação mensalidade_vencida: dispara para Marina e NÃO duplica na segunda execução
  const rules = (await A.call(adminA, 'GET', '/api/comm/automations')).body.automations;
  const overdueRule = rules.find(r => r.trigger_type === 'mensalidade_vencida');
  assert.equal((await A.call(adminA, 'PUT', `/api/comm/automations/${overdueRule.id}`, { enabled: true, channels: ['internal'], create_crm_task: true, log_crm: true })).status, 200);

  const run1 = await A.call(adminA, 'POST', '/api/comm/automations/run', { automation_id: overdueRule.id });
  assert.equal(run1.status, 200);
  assert.equal(run1.body.results[0].sent, 1, '1 lembrete de cobrança vencida enviado');

  const run2 = await A.call(adminA, 'POST', '/api/comm/automations/run', { automation_id: overdueRule.id });
  assert.equal(run2.body.results[0].sent, 0, 'idempotência: segunda execução não duplica envio para a mesma cobrança');

  // 4. Canal externo sem credencial: NUNCA marca como enviado sem confirmação real do provedor
  const extCamp = await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Aviso com e-mail sem chave', body: 'Teste de falha fechada.', audience_type: 'individual',
    segment: { student_ids: [stuAdultoId] }, channels: ['internal', 'email'], request_id: 'hom-camp-ext-01', log_crm: true
  });
  assert.equal(extCamp.status, 201);
  const emailDeliv = extCamp.body.deliveries.find(d => d.channel === 'email');
  const inAppDeliv = extCamp.body.deliveries.find(d => d.channel === 'internal');
  assert.equal(inAppDeliv.status, 'sent');
  assert.notEqual(emailDeliv.status, 'sent', 'sem credencial/provedor nunca marca canal externo como enviado');

  // 5. Portal e Família:
  //    (a) Marina lê suas mensagens e confirma leitura;
  //    (b) Responsável com 2 filhos ativos recebe entregas individualizadas ({aluno}) e registro na ficha de CADA filho;
  //    (c) Ao revogar o vínculo de Sofia, a mãe perde imediatamente acesso às mensagens de Sofia em GET /api/portal/messages e POST /api/portal/messages/:id/read (404), mantendo apenas as de Pedro!
  const msgMarina = (await A.call(portalAdultoCk, 'GET', '/api/portal/messages')).body;
  assert.ok(msgMarina.unread >= 2);
  const readRes = await A.call(portalAdultoCk, 'POST', `/api/portal/messages/${inAppDeliv.id}/read`, {});
  assert.equal(readRes.status, 200);
  const campCheck = (await A.call(adminA, 'GET', `/api/comm/campaigns/${extCamp.body.campaign.id}`)).body.campaign;
  assert.equal(campCheck.read_count, 1, 'confirmação de leitura do Portal refletida na Central');

  const campMultiChild = await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Aviso individual — {aluno}', body: 'Olá {responsavel}, lembrete sobre {aluno}.', audience_type: 'guardians',
    segment: { student_status: 'ativo' }, channels: ['internal'], request_id: 'hom-camp-multichild-01'
  });
  assert.equal(campMultiChild.status, 201);
  assert.equal(campMultiChild.body.deliveries.length, 2, 'responsável com 2 filhos ativos recebe 1 entrega individualizada para cada filho');
  const histPedro = (await A.call(adminA, 'GET', `/api/students/${stuFilho1Id}/communications`)).body.items;
  const histSofia = (await A.call(adminA, 'GET', `/api/students/${stuFilho2Id}/communications`)).body.items;
  assert.ok(histPedro.some(h => h.title === 'Aviso individual — Pedro Filho'), 'histórico na ficha de Pedro registrado');
  assert.ok(histSofia.some(h => h.title === 'Aviso individual — Sofia Filha'), 'histórico na ficha de Sofia registrado');

  const campSofiaOnly = await A.call(adminA, 'POST', '/api/comm/campaigns', {
    title: 'Recado Reservado Sofia', body: 'Informação exclusiva sobre Sofia.', audience_type: 'guardians',
    segment: { student_ids: [stuFilho2Id] }, channels: ['internal'], request_id: 'hom-camp-sofia-priv-01'
  });
  assert.equal(campSofiaOnly.status, 201);
  const sofiaDelivId = campSofiaOnly.body.deliveries[0].id;

  const msgsBeforeRevoke = (await A.call(portalFamiliaCk, 'GET', '/api/portal/messages')).body.items;
  assert.ok(msgsBeforeRevoke.some(m => m.title === 'Recado Reservado Sofia'), 'antes da revogação, mãe vê mensagem de Sofia');
  assert.ok(msgsBeforeRevoke.some(m => m.title === 'Aviso individual — Pedro Filho'), 'antes da revogação, mãe vê mensagem de Pedro');

  assert.equal((await A.call(adminA, 'POST', `/api/portal/links/${linkFilho2Id}/revoke`, {})).status, 200);
  const meAfterRevoke = (await A.call(portalFamiliaCk, 'GET', '/api/portal/me')).body;
  assert.deepEqual(meAfterRevoke.students.map(s => s.id), [stuFilho1Id], 'vínculo revogado remove imediatamente acesso a Sofia em /api/portal/me');

  const msgsAfterRevoke = (await A.call(portalFamiliaCk, 'GET', '/api/portal/messages')).body.items;
  assert.ok(!msgsAfterRevoke.some(m => m.student_id === stuFilho2Id || m.title.includes('Sofia')), 'vínculo revogado remove imediatamente mensagens de Sofia da caixa da família');
  assert.ok(msgsAfterRevoke.some(m => m.title === 'Aviso individual — Pedro Filho'), 'mensagens do filho cujo vínculo permanece ativo continuam visíveis');
  assert.equal((await A.call(portalFamiliaCk, 'POST', `/api/portal/messages/${sofiaDelivId}/read`, {})).status, 404, 'responsável com vínculo revogado não pode marcar mensagem de Sofia como lida');

  // 6. Inteligência <-> Financeiro: paridade matemática exata em centavos no mesmo intervalo
  const mStart = CUR + '-01';
  const finOv = (await A.call(adminA, 'GET', `/api/fin/overview?from=${mStart}&to=${today}`)).body;
  const igDash = (await A.call(adminA, 'GET', `/api/intelligence/dashboard?from=${mStart}&to=${today}`)).body;
  assert.equal(igDash.financial.available, true);
  assert.equal(igDash.financial.current.received_cents, finOv.received_cents, 'paridade exata de receita recebida (R$ 270,00 = 27000)');
  assert.equal(igDash.financial.current.expenses_paid_cents, finOv.expenses_paid_cents, 'paridade exata de despesas pagas (R$ 80,00 = 8000)');
  assert.equal(igDash.financial.current.result_cents, finOv.result_cents, 'paridade exata de resultado líquido (R$ 190,00 = 19000)');
  assert.equal(igDash.financial.delinquency.overdue_cents, finOv.overdue_cents, 'paridade exata de inadimplência (R$ 150,00 = 15000)');
  assert.equal(igDash.financial.delinquency.overdue_students, finOv.overdue_students, 'paridade exata de alunos inadimplentes (1)');
  assert.ok(igDash.principal.alerts.some(a => a.target_tab === 'financeiro'), 'alerta executivo de inadimplência presente em Inteligência');

  const csvFin = await A.call(adminA, 'GET', `/api/intelligence/export.csv?type=financeiro&from=${mStart}&to=${today}`);
  assert.equal(csvFin.status, 200);
  assert.deepEqual([...csvFin.rawBytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const csvRet = await A.call(adminA, 'GET', `/api/intelligence/export.csv?type=retencao&from=${mStart}&to=${today}`);
  assert.equal(csvRet.status, 200);
  assert.ok(csvRet.text.includes("'=Marina Adulta"), 'proteção contra injeção de fórmula no CSV integrada');

  // 7. Bloqueio P3-3 por histórico financeiro (mesmo sem nenhuma presença em aula!) + corrida após emissão do preview_token
  const pvMarina = (await A.call(adminA, 'GET', `/api/students/${stuAdultoId}/delete-preview`)).body;
  assert.equal(pvMarina.allowed, false, 'aluna com registros financeiros não pode ser excluída');
  assert.ok(pvMarina.blockers.some(b => b.code === 'financeiro'));

  // Testa corrida: prévia emitida para Sofia (sem histórico), cobrança avulsa criada logo depois -> DELETE deve recusar com 409 (sem apagar dados auxiliares nem retornar 500!)
  const pvSofia = (await A.call(adminA, 'GET', `/api/students/${stuFilho2Id}/delete-preview`)).body;
  assert.equal(pvSofia.allowed, true);
  await A.call(adminA, 'POST', '/api/fin/charges', { student_id: stuFilho2Id, description: 'Kimono infantil', due_date: today, amount_cents: 18000 });
  const delRace = await A.call(adminA, 'DELETE', `/api/students/${stuFilho2Id}`, { preview_token: pvSofia.preview_token });
  assert.equal(delRace.status, 409, 'cobrança financeira criada após preview_token bloqueia DELETE com 409 limpo');
});

await step('Bloco 3.3: Anonimização completa preserva integridade referencial com tabelas fin_* e comm_* populadas', async () => {
  const copy = loadSql(dumpSql(A.raw));
  try {
    anonymize(copy, 'homologacao-seed-2026');
    const leaks = leakReport(copy, { long: ['marina adulta', 'marina@alfa.test', 'claudia mae', 'claudia@alfa.test', '98111-2222', 'trazer faixa'], short: ['marina', 'claudia', 'sofia'] });
    assert.equal(leaks.count, 0, 'nenhum vazamento de PII ou mensagem após anonymize(): ' + leaks.where.join(', '));
    assert.equal(copy.prepare('PRAGMA foreign_key_check').all().length, 0);
  } finally {
    copy.close();
  }
});

if (fails > 0) process.exit(1);
console.log('\nHOMOLOGAÇÃO INTEGRADA (BANCO, SEGURANÇA E MÓDULOS CRUZADOS) OK');
