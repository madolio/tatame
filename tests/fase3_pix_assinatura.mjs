// Testes automatizados — Fase 3: Pix no Portal (QR/Copia e Cola + Webhook + Regra 3A) e Assinatura SaaS.
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import W from '../web/_worker.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));

const makeEnv = (extra = {}) => ({ DB, ...extra, ASSETS: { fetch: async () => new Response('nf', { status: 404 }) } });
// Pix do aluno só existe como SIMULAÇÃO com TATAME_PIX_SANDBOX=1 (demo/homologação). Sem a variável (produção): indisponível.
const env = makeEnv({ TATAME_PIX_SANDBOX: '1' });
const prodEnv = makeEnv({});

const call = async (ck, method, p, body, { customEnv = env, headers = {} } = {}) => {
  const h = { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers };
  const r = await W.fetch(new Request('https://tatame.test' + p, {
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
assert.equal(px.j.pix.simulated, true, 'demo: o Pix é marcado como simulação');
const pxProd = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge1Id}/pix`, {}, { customEnv: prodEnv });
assert.equal(pxProd.status, 503, 'produção sem gateway: Pix indisponível no momento');
console.log('ok   geração de Pix no Portal (BR Code EMVCo + simulação em demo; 503 em produção)');

// O webhook com segredo é o do provedor real: usa o txid do provedor (uma referência SIMULACAO- é recusada numa baixa real).
// 3. Segurança do Webhook Pix + Baixa automática + Regra 3A (recibo de menor no nome do responsável)
const envSec = makeEnv({ PIX_WEBHOOK_SECRET: 'segredo-super-pix-123', PIX_PROVIDER: 'asaas', PIX_API_KEY: 'live_key' });
// Sem segredo -> 401 (mesmo sem x-tatame)
const whNoSec = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ charge_id: charge1Id, txid: 'e2e-provedor-real-0001' })
}), envSec);
assert.equal(whNoSec.status, 401, 'webhook sem segredo bloqueado (401)');

// Segredo errado -> 401
const whBad = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'errado' },
  body: JSON.stringify({ charge_id: charge1Id, txid: 'e2e-provedor-real-0001' })
}), envSec);
assert.equal(whBad.status, 401, 'webhook com segredo inválido bloqueado (401)');

// Segredo correto -> 200 e baixa automática
const whOk = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'segredo-super-pix-123' },
  body: JSON.stringify({ charge_id: charge1Id, txid: 'e2e-provedor-real-0001' })
}), envSec);
assert.equal(whOk.status, 200, 'webhook com segredo válido liquida cobrança');
const whData = await whOk.json();
assert.equal(whData.settled, true);
assert.ok(whData.payment_id && whData.receipt_no >= 1);

// Idempotência do webhook
const whDup = await W.fetch(new Request('https://tatame.test/api/webhooks/pix', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame-webhook-secret': 'segredo-super-pix-123' },
  body: JSON.stringify({ charge_id: charge1Id, txid: 'e2e-provedor-real-0001' })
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

const sbOk = await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge2Id}/pix/sandbox-confirm`, {});
assert.equal(sbOk.status, 200, 'sandbox-confirm quita cobrança em modo sandbox');
assert.ok(sbOk.j.payment_id && sbOk.j.receipt_no >= 2);
assert.equal((await call(ckPortal, 'POST', `/api/portal/students/${kidId}/finance/charges/${charge2Id}/pix/sandbox-confirm`, {}, { customEnv: prodEnv })).status, 403, 'produção: simulação bloqueada');
console.log('ok   sandbox-confirm no Portal (403 em live e em produção, 200 em demo)');

// 5. Fluxo de Assinatura SaaS (histórico, ativação sandbox e webhook billing)
const subBefore = await call(ckAdmin, 'GET', '/api/admin/subscription');
assert.equal(subBefore.status, 200);
assert.equal(subBefore.j.academy.subscription_status, 'trialing');
assert.ok(Array.isArray(subBefore.j.history) && subBefore.j.history.length >= 1, 'histórico de assinatura presente');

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
