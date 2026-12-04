// Testes automatizados — Fase 3: Pix no Portal (QR/Copia e Cola + Webhook + Regra 3A) e Assinatura SaaS.
import path from 'node:path';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import W from '../web/_worker.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));

const makeEnv = (extra = {}) => ({ DB, CF_PAGES: '1', CF_PAGES_BRANCH: 'feat/pix-demo', ...extra, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } });
const env = makeEnv({ TATAME_BILLING_SANDBOX: '1', TATAME_PIX_SANDBOX: '1' });

const call = async (ck, method, p, body, { customEnv = env, headers = {} } = {}) => {
  const h = { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers };
  const host = customEnv?.TATAME_PIX_SANDBOX === '1' && customEnv?.CF_PAGES_BRANCH !== 'main' ? 'tatame-homolog.pages.dev' : 'tatame-2rx.pages.dev';
  const r = await W.fetch(new Request(`https://${host}` + p, {
    method,
    headers: h,
    body: body != null ? JSON.stringify(body) : undefined
  }), customEnv);
  const j = await r.json().catch(() => null);
  const ckOut = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  return { status: r.status, j, ck: ckOut };
};

// 1. Cria academia, habilita financeiro no Portal, cria aluno menor + responsável e gera cobrança
const reg = await call('', 'POST', '/api/public/academies/register', {
  academy_name: 'Academia Fase 3',
  primary_modality: 'Jiu-Jitsu',
  name: 'Admin Fase 3',
  email: 'admin.f3@tatame.test',
  password: 'Senha-Fase3-Admin-1'
});
assert.equal(reg.status, 201);
const ckAdmin = reg.ck;
const acadId = reg.j.academy.id;
DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(acadId);

assert.equal((await call(ckAdmin, 'PUT', '/api/fin/portal-settings', { enabled: 1 })).status, 200);

const kid = await call(ckAdmin, 'POST', '/api/students', {
  name: 'Lucas Menor',
  birth_date: '2016-05-10',
  start_date: '2026-01-10'
});
assert.equal(kid.status, 201);
const kidId = kid.j.student.id;

// Convida responsável (Portal da Família)
const inv = await call(ckAdmin, 'POST', '/api/admin/invites', {
  kind: 'entry', target_role: 'guardian', email: 'mae.f3@tatame.test', student_id: kidId, name: 'Carla Responsável'
});
assert.equal(inv.status, 201);
const cons = await call('', 'POST', '/api/invites/public/consume', {
  token: inv.j.token, password: 'Senha-Mae-Fase3-1', name: 'Carla Responsável'
});
assert.equal(cons.status, 200);
const ckPortal = (await call('', 'POST', '/api/portal/login', { email: 'mae.f3@tatame.test', password: 'Senha-Mae-Fase3-1' })).ck;
assert.ok(ckPortal, 'login no Portal da Família');

// Cria cobrança em aberto para o menor
const ch1 = await call(ckAdmin, 'POST', '/api/fin/charges', {
  student_id: kidId, description: 'Mensalidade Dezembro', amount_cents: 18000, due_date: '2026-12-10'
});
assert.equal(ch1.status, 201);
const charge1Id = ch1.j.charge.id;

// 2. Geração de Pix no Portal
const px = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge1Id}/pix`, {});
assert.equal(px.status, 200, 'gera Pix para mensalidade em aberto');
assert.equal(px.j.pix.amount_cents, 18000);
assert.equal(px.j.pix.mode, 'sandbox');
assert.ok(px.j.pix.br_code.startsWith('000201') && px.j.pix.br_code.includes('5303986'), 'BR Code EMVCo válido');
assert.ok(px.j.pix.br_code.includes('pix-simulado@tatame.invalid') && !px.j.pix.br_code.includes('pix@tatame.app'), 'sandbox usa chave fictícia impagável, nunca uma chave real presumida');
const portalPixUi = readFileSync(new URL('../web/aluno/mensalidades.js', import.meta.url), 'utf8');
assert.match(portalPixUi, /QR e código copia-e-cola são ilustrativos e não recebem dinheiro/);
assert.match(portalPixUi, /px\.mode === 'sandbox' \? pixQrSvg/);
assert.match(portalPixUi, /a cobrança permanece pendente até a baixa manual autorizada/);
console.log('ok   geração de Pix no Portal (BR Code EMVCo + modo sandbox)');

// 3. Segurança do Webhook Pix + Baixa automática + Regra 3A (recibo de menor no nome do responsável)
const envSec = makeEnv({ PIX_WEBHOOK_SECRET: 'segredo-super-pix-123', PIX_PROVIDER: 'asaas', PIX_API_KEY: 'live_key' });
// Sem segredo -> 401 (mesmo sem x-tatame)
const whNoSec = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ charge_id: charge1Id, txid: px.j.pix.txid })
}), envSec);
assert.equal(whNoSec.status, 401, 'webhook sem segredo bloqueado (401)');

// Segredo errado -> 401
const whBad = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'errado' },
  body: JSON.stringify({ charge_id: charge1Id, txid: px.j.pix.txid })
}), envSec);
assert.equal(whBad.status, 401, 'webhook com segredo inválido bloqueado (401)');

// Segredo correto -> 200 e baixa automática
const whOk = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'segredo-super-pix-123' },
  body: JSON.stringify({ charge_id: charge1Id, txid: px.j.pix.txid })
}), envSec);
assert.equal(whOk.status, 200, 'webhook com segredo válido liquida cobrança');
const whData = await whOk.json();
assert.equal(whData.settled, true);
assert.ok(whData.payment_id && whData.receipt_no >= 1);

// Idempotência do webhook
const whDup = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'segredo-super-pix-123' },
  body: JSON.stringify({ charge_id: charge1Id, txid: px.j.pix.txid })
}), envSec);
assert.equal(whDup.status, 200);
assert.equal((await whDup.json()).repeated, true, 'webhook é idempotente');

// Confere Regra 3A no recibo do Portal: pagador = Carla Responsável (responsavel)
const rec = await call(ckPortal, 'GET', `/api/portal/students/${kidId}/finance/receipts/${whData.payment_id}`);
assert.equal(rec.status, 200);
assert.equal(rec.j.receipt.payer_role, 'responsavel', 'Regra 3A: recibo de menor no nome do responsável');
assert.equal(rec.j.receipt.payer_name, 'Carla Responsável');
console.log('ok   webhook Pix (401 sem/errado segredo, 200 baixa automática, idempotência e Regra 3A no recibo)');

// 4. Confirmação sandbox no Portal (bloqueada em modo live, permitida em sandbox)
const ch2 = await call(ckAdmin, 'POST', '/api/fin/charges', {
  student_id: kidId, description: 'Mensalidade Janeiro', amount_cents: 18000, due_date: '2027-01-10'
});
const charge2Id = ch2.j.charge.id;
const sbLive = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge2Id}/pix/sandbox-confirm`, {}, { customEnv: envSec });
assert.equal(sbLive.status, 403, 'sandbox-confirm bloqueado quando gateway live está configurado');

// Ausência de credenciais não significa DEV. Clientes/PWAs antigos podem chamar as rotas diretamente.
const envProdLike = makeEnv({ CF_PAGES_BRANCH: 'main' });
const envProdFlagOn = makeEnv({ CF_PAGES_BRANCH: 'main', TATAME_BILLING_SANDBOX: '1', TATAME_PIX_SANDBOX: '1' });
const chProd = await call(ckAdmin, 'POST', '/api/fin/charges', {
  student_id: kidId, description: 'Mensalidade Produção', amount_cents: 18000, due_date: '2027-02-10'
});
const chProdId = chProd.j.charge.id;
const paymentsBeforeProd = DB.raw.prepare('SELECT count(*) n FROM fin_payments WHERE charge_id = ?').get(chProdId).n;
const liveWithoutAcademyKey = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${chProdId}/pix`, {}, { customEnv: envSec });
assert.equal(liveWithoutAcademyKey.status, 503, 'gateway live não emite BR Code com chave presumida');
DB.raw.prepare("INSERT INTO academy_settings (academy_id, key, value) VALUES (?, 'pix_key', ?) ON CONFLICT (academy_id, key) DO UPDATE SET value = excluded.value")
  .run(acadId, 'financeiro@academia.test');
const liveWithAcademyKey = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${chProdId}/pix`, {}, { customEnv: envSec });
assert.equal(liveWithAcademyKey.status, 200, 'chave da academia gera Pix manual sem integrar um gateway');
assert.equal(liveWithAcademyKey.j.pix.mode, 'manual');
assert.ok(liveWithAcademyKey.j.pix.br_code.includes('financeiro@academia.test'), 'BR Code usa a chave Pix da academia');
const pixManual = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${chProdId}/pix`, {}, { customEnv: envProdLike });
assert.equal(pixManual.status, 200, 'sem gateway, chave Pix da academia permite fluxo manual');
assert.equal(pixManual.j.pix.mode, 'manual', 'sem gateway a interface informa fluxo manual');
assert.ok(pixManual.j.pix.br_code.includes('financeiro@academia.test'), 'o código manual usa a chave correta da academia');
assert.equal(DB.raw.prepare('SELECT paid_cents FROM fin_charges WHERE id = ?').get(chProdId).paid_cents, 0, 'gerar/copiar Pix manual não baixa a cobrança');
assert.equal(DB.raw.prepare('SELECT count(*) n FROM fin_payments WHERE charge_id = ?').get(chProdId).n, 0, 'gerar Pix manual não grava pagamento');
DB.raw.prepare("DELETE FROM academy_settings WHERE academy_id = ? AND key = 'pix_key'").run(acadId);
const pixWithoutKey = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${ch2.j.charge.id}/pix`, {}, { customEnv: envProdLike });
assert.equal(pixWithoutKey.status, 503, 'sem gateway e sem chave da academia não emite código fictício');
DB.raw.prepare("INSERT INTO academy_settings (academy_id, key, value) VALUES (?, 'pix_key', ?) ON CONFLICT (academy_id, key) DO UPDATE SET value = excluded.value")
  .run(acadId, 'financeiro@academia.test');
const sbProd = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${chProdId}/pix/sandbox-confirm`, {}, { customEnv: envProdLike });
assert.equal(sbProd.status, 403, 'sandbox-confirm bloqueado sem flag DEV, mesmo para clientes antigos');
const sbProdFlagOn = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${chProdId}/pix/sandbox-confirm`, {}, { customEnv: envProdFlagOn });
assert.equal(sbProdFlagOn.status, 403, 'ligar a flag por engano na branch main não habilita sandbox');
const whSandboxProd = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-sandbox': '1' },
  body: JSON.stringify({ charge_id: chProdId, txid: 'TTPIXPROD-FAKE' })
}), envProdFlagOn);
assert.equal(whSandboxProd.status, 401, 'webhook sandbox sem segredo bloqueado fora de DEV');
assert.equal(DB.raw.prepare('SELECT count(*) n FROM fin_payments WHERE charge_id = ?').get(chProdId).n, paymentsBeforeProd,
  'rotas de simulação fora de DEV não gravam pagamento nem alteram saldo');

const sbOk = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge2Id}/pix/sandbox-confirm`, {});
assert.equal(sbOk.status, 200, 'sandbox-confirm quita cobrança em modo sandbox');
assert.ok(sbOk.j.payment_id && sbOk.j.receipt_no >= 2);
assert.equal(DB.raw.prepare('SELECT paid_cents FROM fin_charges WHERE id = ?').get(charge2Id).paid_cents, 18000,
  'demo DEV confirma e persiste a baixa no saldo');
assert.equal(DB.raw.prepare('SELECT source FROM fin_payments WHERE id = ?').get(sbOk.j.payment_id).source, 'gateway',
  'simulação fica identificada como baixa automática');
const sbAgain = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge2Id}/pix/sandbox-confirm`, {});
assert.equal(sbAgain.status, 200, 'confirmar a demo novamente é idempotente');
assert.equal(sbAgain.j.repeated, true, 'segunda confirmação identifica o pagamento anterior');
assert.equal(sbAgain.j.payment_id, sbOk.j.payment_id, 'segunda confirmação devolve o mesmo pagamento/recibo');
assert.equal(DB.raw.prepare('SELECT count(*) n FROM fin_payments WHERE charge_id = ?').get(charge2Id).n, 1, 'duplo clique gera uma única baixa');
assert.equal(DB.raw.prepare('SELECT count(DISTINCT receipt_no) n FROM fin_payments WHERE charge_id = ?').get(charge2Id).n, 1, 'duplo clique gera um único recibo');

// A baixa manual da equipe continua autorizada e independente de modo sandbox/gateway.
const manualCharge = await call(ckAdmin, 'POST', '/api/fin/charges', {
  student_id: kidId, description: 'Baixa manual', amount_cents: 7000, due_date: '2027-03-10'
});
const manualId = manualCharge.j.charge.id;
const manualPay = await call(ckAdmin, 'POST', '/api/fin/payments', {
  charge_id: manualId, amount_cents: 7000, method: 'pix', paid_at: '2026-12-04'
}, { customEnv: envProdLike });
assert.equal(manualPay.status, 201, 'baixa manual segue funcionando sem sandbox');
assert.equal(DB.raw.prepare('SELECT paid_cents FROM fin_charges WHERE id = ?').get(manualId).paid_cents, 7000,
  'baixa manual atualiza saldo no banco');
assert.equal(DB.raw.prepare('SELECT source FROM fin_payments WHERE id = ?').get(manualPay.j.payment.id).source, 'manual',
  'baixa manual fica identificada como manual');
console.log('ok   Pix: demo idempotente, flag em host de produção recusada e baixa manual preservada');

// 5. Fluxo de Assinatura SaaS (histórico, ativação sandbox e webhook billing)
const subBefore = await call(ckAdmin, 'GET', '/api/admin/subscription');
assert.equal(subBefore.status, 200);
assert.equal(subBefore.j.academy.subscription_status, 'active');
assert.ok(Array.isArray(subBefore.j.history) && subBefore.j.history.length >= 1, 'histórico de assinatura presente');

const subBeforeProdSandbox = DB.raw.prepare('SELECT plan_code, subscription_status FROM academies WHERE id = ?').get(acadId);
const envPixOnly = makeEnv({ CF_PAGES_BRANCH: 'main', TATAME_PIX_SANDBOX: '1' });
const saasSandboxProd = await call(ckAdmin, 'POST', '/api/admin/subscription/sandbox-activate', { plan_code: 'master', billing_cycle: 'yearly' }, { customEnv: envPixOnly });
assert.equal(saasSandboxProd.status, 403, 'TATAME_PIX_SANDBOX isolado não habilita assinatura SaaS');
assert.deepEqual(DB.raw.prepare('SELECT plan_code, subscription_status FROM academies WHERE id = ?').get(acadId), subBeforeProdSandbox,
  'tentativa de sandbox SaaS com apenas a flag Pix não altera o plano salvo');

const actSb = await call(ckAdmin, 'POST', '/api/admin/subscription/sandbox-activate', { plan_code: 'master', billing_cycle: 'yearly' });
assert.equal(actSb.status, 200, 'upgrade/ativação sandbox funciona');
assert.equal(actSb.j.subscription.academy.subscription_status, 'active');
assert.equal(actSb.j.subscription.academy.plan_code, 'master');
assert.equal(actSb.j.subscription.academy.billing_cycle, 'yearly');
assert.ok(actSb.j.subscription.history.some(h => h.event === 'subscription_activated'), 'histórico registra ativação');

// Webhook billing com segredo
const envBill = makeEnv({ BILLING_WEBHOOK_SECRET: 'bill-sec-999' });
const wbBad = await W.fetch(new Request('https://tatame.test/api/webhooks/billing', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ academy_id: acadId, status: 'past_due' })
}), envBill);
assert.equal(wbBad.status, 401, 'webhook billing sem segredo -> 401');

const wbOk = await W.fetch(new Request('https://tatame.test/api/webhooks/billing', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'bill-sec-999' },
  body: JSON.stringify({ academy_id: acadId, status: 'active', plan_code: 'pro', billing_cycle: 'monthly' })
}), envBill);
assert.equal(wbOk.status, 200, 'webhook billing válido atualiza assinatura');
console.log('ok   assinatura SaaS (histórico, ativação/upgrade sandbox e webhook billing)');
console.log('\nFASE 3 (PIX + ASSINATURA SAAS) OK');
