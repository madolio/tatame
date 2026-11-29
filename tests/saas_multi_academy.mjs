// Suíte dedicada: SaaS Multi-Academia, Trial de 7 dias, Isolamento estrito e Planos/Assinatura (migração 017).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;

let fails = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { fails++; console.error('FAIL', name, '\n', e); }
}

function mkCaller(DB, extraEnv = {}) {
  const env = { DB, ASSETS: { fetch: () => new Response('static') }, ...extraEnv };
  return async function call(ck, method, p, body) {
    const r = await W.fetch(new Request('https://tatame.test' + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
        ...(ck ? { cookie: ck } : {})
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    }), env);
    const setCookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    const sid = setCookies.map(c => c.split(';')[0]).find(c => /^(tatame_sid|tatame_pid)=/.test(c)) || '';
    let json = null;
    try { json = await r.json(); } catch {}
    return { status: r.status, body: json, cookie: sid, text: json ? null : await r.text().catch(() => '') };
  };
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const wdToday = new Date(today + 'T00:00:00Z').getUTCDay();

// ---------- 1. Preservação de dados pré-existentes ao aplicar migração 017 ----------
await step('1. Migração 017 preserva integralmente dados existentes (Academia Paridade)', async () => {
  const DB = makeD1();
  const migDir = path.join(ROOT, 'db/migrations');
  const files = fs.readdirSync(migDir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();
  for (const f of files.filter(x => Number(x.slice(0, 3)) <= 16)) DB.load(path.join(migDir, f));
  const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const call = mkCaller(DB);
  const adm = (await call('', 'POST', '/api/setup', {
    academy_name: 'Academia Paridade', name: 'Mestre Paridade', email: 'paridade@tatame.test', password: 'cordafina-71', setup_code: code
  })).cookie;
  const stu = (await call(adm, 'POST', '/api/students', { name: 'Aluno Legado', birth_date: '1992-03-10', start_date: '2025-01-10' })).body.student;
  const cls = (await call(adm, 'POST', '/api/classes', { name: 'Turma Legada', weekday: wdToday, start_time: '19:00', end_time: '20:00' })).body;

  // Aplica 017 sobre o banco com dados
  DB.load(path.join(migDir, '017_saas_academies_plans.sql'));
  const st = await call(adm, 'GET', '/api/state');
  assert.equal(st.status, 200);
  assert.equal(st.body.settings.academy_name, 'Academia Paridade');
  assert.equal(st.body.students.length, 1);
  assert.equal(st.body.students[0].id, stu.id);
  assert.equal(st.body.classes.length, 1);
  assert.equal(st.body.classes[0].id, cls.id);
  const defaultRow = DB.raw.prepare("SELECT academy_id FROM students WHERE id = ?").get(stu.id);
  assert.equal(defaultRow.academy_id, '00000000-0000-4000-8000-000000000001');
});

// ---------- Cenário principal multi-academia (Academia A vs Academia B) ----------
const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode();
DB.raw.exec(buildSetupSql(SETUP));
const call = mkCaller(DB);

// Academia A (academia padrão)
const adminA = (await call('', 'POST', '/api/setup', {
  academy_name: 'Academia Paridade A', name: 'Mestre Alpha', email: 'admin@alpha.test', password: 'cordafina-81', setup_code: SETUP
})).cookie;
assert.ok(adminA.startsWith('tatame_sid='));

// Popula Academia A: aluno, turma, aula, financeiro, convite e check-in do portal
const stuA = (await call(adminA, 'POST', '/api/students', {
  name: 'Aluno Alpha', birth_date: '1994-05-10', email: 'aluno.alpha@alpha.test', start_date: '2025-01-10'
})).body.student;
const clsA = (await call(adminA, 'POST', '/api/classes', {
  name: 'Jiu-Jitsu Alpha 19h', weekday: wdToday, start_time: '19:00', end_time: '20:00'
})).body;
const lesA = (await call(adminA, 'POST', '/api/lessons', {
  class_id: clsA.id, date: today, start_time: '19:00', end_time: '20:00', student_ids: [stuA.id]
})).body;
const planA = (await call(adminA, 'POST', '/api/fin/plans', { name: 'Mensal Alpha', amount_cents: 22000 })).body.plan;
const chargeA = (await call(adminA, 'POST', '/api/fin/charges', {
  student_id: stuA.id, description: 'Mensalidade Alpha', due_date: today, amount_cents: 22000
})).body.charge;
const payA = (await call(adminA, 'POST', '/api/fin/payments', {
  charge_id: chargeA.id, amount_cents: 22000, method: 'pix'
})).body.payment;
const invA = (await call(adminA, 'POST', '/api/admin/invites', {
  kind: 'entry', target_role: 'professor', name: 'Prof Convite A', email: 'convite.a@alpha.test'
})).body;

// Ativa portal do Aluno A e cria pedido de check-in na Academia A (horário dentro da janela de hoje no fuso America/Sao_Paulo)
const nowParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value]));
const nowMin = Number(nowParts.hour) * 60 + Number(nowParts.minute);
const startMin = Math.min(22 * 60 + 50, Math.max(0, nowMin + 10));
const fmtHm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const clsA2 = (await call(adminA, 'POST', '/api/classes', {
  name: 'No-Gi Alpha Checkin', weekday: wdToday, start_time: fmtHm(startMin), end_time: fmtHm(startMin + 60)
})).body;
const invStuA = (await call(adminA, 'POST', '/api/admin/invites', {
  kind: 'entry', target_role: 'student', name: 'Aluno Alpha', email: 'aluno.alpha@alpha.test', student_id: stuA.id
})).body;
await call('', 'POST', '/api/invites/public/consume', { token: invStuA.token, password: 'senha-aluno-alpha1' });
const portalStuA = (await call('', 'POST', '/api/portal/login', { email: 'aluno.alpha@alpha.test', password: 'senha-aluno-alpha1' })).cookie;
const chkResA = await call(portalStuA, 'POST', `/api/portal/students/${stuA.id}/checkin`, { slot: 'c:' + clsA2.id });
assert.equal(chkResA.status, 201, 'check-in do Aluno A criado via portal');
const chkReqA = chkResA.body.slots.find(x => x.slot === 'c:' + clsA2.id)?.request;
assert.ok(chkReqA && chkReqA.id, 'check-in do Aluno A tem id');

let adminB = '', acadB = null, profB = '', portalStuB = '', portalGuardB = '';

await step('2. Cadastro de nova academia (POST /api/public/academies/register) gera trial exato de 7 dias e já autentica', async () => {
  const before = Date.now();
  const r = await call('', 'POST', '/api/public/academies/register', {
    academy_name: 'Academia Samurai B',
    primary_modality: 'Jiu-Jitsu & No-Gi',
    name: 'Mestre Beta',
    email: 'admin@beta.test',
    password: 'cordafina-91'
  });
  const after = Date.now();
  assert.equal(r.status, 201);
  assert.equal(r.body.ok, true);
  assert.ok(r.cookie.startsWith('tatame_sid='), 'já retorna sessão autenticada do novo Admin');
  assert.equal(r.body.academy.name, 'Academia Samurai B');
  assert.equal(r.body.academy.primary_modality, 'Jiu-Jitsu & No-Gi');
  assert.equal(r.body.academy.subscription_status, 'trialing');
  assert.equal(r.body.academy.trial_days_left, 7);

  // Prova de trial EXATO de 7 dias (7 * 86400s)
  const createdMs = Date.parse(r.body.academy.created_at);
  const trialEndsMs = Date.parse(r.body.academy.trial_ends_at);
  assert.equal(trialEndsMs - createdMs, 7 * 86400 * 1000, 'trial_ends_at deve ser exatamente created_at + 7 dias');
  assert.ok(trialEndsMs >= before + 7 * 86400 * 1000 && trialEndsMs <= after + 7 * 86400 * 1000);

  adminB = r.cookie;
  acadB = r.body.academy;

  // E-mail duplicado entre academias é barrado com 409
  const dup = await call('', 'POST', '/api/public/academies/register', {
    academy_name: 'Outra Academia', primary_modality: 'Judô', name: 'Clone', email: 'admin@alpha.test', password: 'cordafina-92'
  });
  assert.equal(dup.status, 409);

  // /api/state já entra autenticado na Academia B vazia e isolada
  const stB = await call(adminB, 'GET', '/api/state');
  assert.equal(stB.status, 200);
  assert.equal(stB.body.settings.academy_name, 'Academia Samurai B');
  assert.equal(stB.body.academy.subscription_status, 'trialing');
  assert.equal(stB.body.academy.trial_days_left, 7);
});

await step('3. Isolamento real entre Academia A e Academia B (alunos, turmas, aulas, financeiro, check-in e convites)', async () => {
  // Academia B começa completamente limpa — nada da Academia A aparece em nenhuma listagem
  const stB = await call(adminB, 'GET', '/api/state');
  assert.equal(stB.body.students.length, 0, 'alunos da Academia A não vazam para B');
  assert.equal(stB.body.classes.length, 0, 'turmas da Academia A não vazam para B');
  assert.equal(stB.body.staff.length, 1, 'equipe da Academia A não vaza para B');

  assert.equal((await call(adminB, 'GET', '/api/classes')).body.items.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/lessons')).body.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/fin/plans')).body.items.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/fin/charges')).body.items.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/fin/payments')).body.items.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/checkin/requests')).body.items.length, 0);
  assert.equal((await call(adminB, 'GET', '/api/admin/invites')).body.items.length, 0);

  // Tentativas diretas por UUID de recursos da Academia A a partir da sessão da Academia B -> 404
  assert.equal((await call(adminB, 'GET', `/api/students/${stuA.id}`)).status, 404);
  assert.equal((await call(adminB, 'PUT', `/api/students/${stuA.id}`, { name: 'Hack', start_date: '2025-01-10' })).status, 404);
  assert.equal((await call(adminB, 'GET', `/api/classes/${clsA.id}`)).status, 404);
  assert.equal((await call(adminB, 'DELETE', `/api/classes/${clsA.id}`)).status, 404);
  assert.equal((await call(adminB, 'GET', `/api/lessons/${lesA.id}`)).status, 404);
  assert.equal((await call(adminB, 'DELETE', `/api/lessons/${lesA.id}`)).status, 404);
  assert.equal((await call(adminB, 'GET', `/api/fin/charges/${chargeA.id}`)).status, 404);
  assert.equal((await call(adminB, 'GET', `/api/fin/payments/${payA.id}`)).status, 404);
  assert.equal((await call(adminB, 'POST', `/api/checkin/requests/${chkReqA.id}/confirm`, {})).status, 404);
  assert.equal((await call(adminB, 'POST', `/api/admin/invites/${invA.invite.id}/revoke`, {})).status, 404);
  assert.equal((await call(adminB, 'POST', `/api/admin/invites/${invA.invite.id}/reissue`, {})).status, 404);

  // Academia B cria seus próprios dados e NÃO vaza para Academia A
  const stuB = (await call(adminB, 'POST', '/api/students', {
    name: 'Aluno Beta', birth_date: '1996-08-20', email: 'aluno.beta@beta.test', start_date: '2026-01-05'
  })).body.student;
  const clsB = (await call(adminB, 'POST', '/api/classes', {
    name: 'Fundamentos Beta', weekday: wdToday, start_time: '18:00', end_time: '19:00'
  })).body;
  const chargeB = (await call(adminB, 'POST', '/api/fin/charges', {
    student_id: stuB.id, description: 'Mensalidade Beta', due_date: today, amount_cents: 18000
  })).body.charge;
  const payB = (await call(adminB, 'POST', '/api/fin/payments', {
    charge_id: chargeB.id, amount_cents: 18000, method: 'pix'
  }));
  assert.equal(payB.status, 201, 'pagamento na Academia B gera receipt_no sem colisão com Academia A');
  assert.notEqual(payB.body.payment.receipt_no, payA.receipt_no);

  // Academia A continua vendo apenas 1 aluno, 2 turmas, 1 pagamento e 2 convites — zero vazamento de B para A
  const stA = await call(adminA, 'GET', '/api/state');
  assert.equal(stA.body.students.length, 1);
  assert.equal(stA.body.students[0].id, stuA.id);
  assert.equal((await call(adminA, 'GET', `/api/students/${stuB.id}`)).status, 404);
  assert.equal((await call(adminA, 'GET', `/api/classes/${clsB.id}`)).status, 404);
  assert.equal((await call(adminA, 'GET', `/api/fin/charges/${chargeB.id}`)).status, 404);

  // Convite emitido na Academia B vincula contas estritamente à Academia B
  const invProfB = (await call(adminB, 'POST', '/api/admin/invites', {
    kind: 'entry', target_role: 'professor', name: 'Prof Beta', email: 'prof@beta.test'
  })).body;
  assert.equal((await call('', 'POST', '/api/invites/public/consume', { token: invProfB.token, password: 'cordafina-93' })).status, 200);
  profB = (await call('', 'POST', '/api/login', { email: 'prof@beta.test', password: 'cordafina-93' })).cookie;
  const stProfB = await call(profB, 'GET', '/api/state');
  assert.equal(stProfB.body.students.length, 1);
  assert.equal(stProfB.body.students[0].id, stuB.id);

  // Cria contas de Portal (Aluno e Família) na Academia B para testar isolamento do Portal + 403 em assinatura
  const invStuB = (await call(adminB, 'POST', '/api/admin/invites', {
    kind: 'entry', target_role: 'student', name: 'Aluno Beta', email: 'aluno.beta@beta.test', student_id: stuB.id
  })).body;
  await call('', 'POST', '/api/invites/public/consume', { token: invStuB.token, password: 'senha-aluno-beta1' });
  portalStuB = (await call('', 'POST', '/api/portal/login', { email: 'aluno.beta@beta.test', password: 'senha-aluno-beta1' })).cookie;

  const invGuardB = (await call(adminB, 'POST', '/api/admin/invites', {
    kind: 'entry', target_role: 'guardian', name: 'Responsável Beta', email: 'familia.beta@beta.test', student_id: stuB.id
  })).body;
  await call('', 'POST', '/api/invites/public/consume', { token: invGuardB.token, password: 'senha-familia-beta1' });
  portalGuardB = (await call('', 'POST', '/api/portal/login', { email: 'familia.beta@beta.test', password: 'senha-familia-beta1' })).cookie;

  // Aluno B não consegue consultar nada do Aluno A no Portal
  assert.equal((await call(portalStuB, 'GET', `/api/portal/students/${stuA.id}`)).status, 404);
  assert.equal((await call(portalStuB, 'GET', `/api/portal/students/${stuA.id}/finance`)).status, 404);
});

await step('4. Assinatura SaaS: Admin consulta/prepara plano (modo demonstração sem BILLING_*); Professor, Aluno e Família recebem 403', async () => {
  // Sem sessão -> 401
  assert.equal((await call('', 'GET', '/api/admin/subscription')).status, 401);
  assert.equal((await call('', 'POST', '/api/admin/subscription/checkout', { plan_code: 'pro', billing_cycle: 'yearly' })).status, 401);

  // Professor -> 403
  assert.equal((await call(profB, 'GET', '/api/admin/subscription')).status, 403);
  assert.equal((await call(profB, 'POST', '/api/admin/subscription/checkout', { plan_code: 'pro', billing_cycle: 'monthly' })).status, 403);

  // Aluno (portal) -> 403
  assert.equal((await call(portalStuB, 'GET', '/api/admin/subscription')).status, 403);
  assert.equal((await call(portalStuB, 'POST', '/api/admin/subscription/checkout', { plan_code: 'pro', billing_cycle: 'monthly' })).status, 403);

  // Família / Responsável (portal) -> 403
  assert.equal((await call(portalGuardB, 'GET', '/api/admin/subscription')).status, 403);
  assert.equal((await call(portalGuardB, 'POST', '/api/admin/subscription/checkout', { plan_code: 'pro', billing_cycle: 'monthly' })).status, 403);

  // Admin da Academia B -> 200 com trial de 7 dias, catálogo (Essencial, Pro, Master) e gateway em modo demonstração
  const sub = await call(adminB, 'GET', '/api/admin/subscription');
  assert.equal(sub.status, 200);
  assert.equal(sub.body.academy.id, acadB.id);
  assert.equal(sub.body.academy.subscription_status, 'trialing');
  assert.equal(sub.body.academy.trial_days_left, 7);
  assert.deepEqual(sub.body.plans.map(p => p.code), ['essencial', 'pro', 'master']);
  assert.equal(sub.body.gateway.configured, false);
  assert.equal(sub.body.gateway.mode, 'demo');
  assert.match(sub.body.gateway.status_label, /modo demonstração/i);

  // Checkout sem BILLING_* NÃO simula cobrança real: registra intenção e mantém status trialing
  const chk = await call(adminB, 'POST', '/api/admin/subscription/checkout', { plan_code: 'master', billing_cycle: 'yearly' });
  assert.equal(chk.status, 200);
  assert.equal(chk.body.ok, true);
  assert.equal(chk.body.charged, false, 'sem BILLING_* nunca simula cobrança real');
  assert.equal(chk.body.mode, 'demo');
  assert.match(chk.body.status_label, /modo demonstração/i);
  assert.equal(chk.body.intent.plan_code, 'master');
  assert.equal(chk.body.intent.billing_cycle, 'yearly');
  assert.equal(chk.body.subscription.academy.subscription_status, 'trialing', 'não ativa cobrança fictícia');
  assert.equal(chk.body.subscription.academy.pending_intent.plan_code, 'master');
  assert.equal(chk.body.subscription.academy.pending_intent.billing_cycle, 'yearly');

  // Academia A não foi afetada pela intenção de plano da Academia B
  const subA = await call(adminA, 'GET', '/api/admin/subscription');
  assert.equal(subA.status, 200);
  assert.equal(subA.body.academy.pending_intent, null);
});

if (fails > 0) process.exit(1);
console.log('\nSAAS MULTI-ACADEMIA, TRIAL 7 DIAS E ASSINATURA OK');
