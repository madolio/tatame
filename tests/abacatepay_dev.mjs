import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Worker from '../web/_worker.js';
import { makeD1 } from './d1shim.mjs';

const DB = makeD1();
DB.raw.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
const env = {
  DB,
  ABACATEPAY_ENV: 'DEV',
  ABACATEPAY_API_KEY: 'abc_dev_fixture',
  ASSETS: { fetch: () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) }
};
const subscription = '/api/admin/subscription';
let cookie;
const call = (path, body, { host = 'localhost', config = env, authenticated = true } = {}) => Worker.fetch(
  new Request('http://' + host + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { cookie: (authenticated && cookie) || '', 'x-tatame': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }),
  config
);
const registered = await call('/api/public/academies/register', {
  academy_name: 'Academia de teste', name: 'Pessoa de Teste', email: 'gestor@example.test', password: 'senha-local-forte'
});
assert.equal(registered.status, 201);
cookie = registered.headers.getSetCookie()[0].split(';')[0];
const config = await (await call(subscription)).json();
assert.equal(config.abacatepay_dev, true);
assert.equal((await (await call(subscription, undefined, { host: 'tatame.test' })).json()).abacatepay_dev, false);
assert.match((await call('/')).headers.get('content-security-policy'), /script-src 'self' https:\/\/abacatepay.com/);
assert.doesNotMatch((await call('/', undefined, { host: 'tatame.test' })).headers.get('content-security-policy'), /abacatepay/);
assert.doesNotMatch((await call('/aluno/')).headers.get('content-security-policy'), /abacatepay/);

const plan = config.plans.find(p => p.code === 'essencial');
const body = {
  plan_code: plan.code, billing_cycle: 'yearly', amount: plan.price_yearly_cents, token: 'ctok_fixture123',
  customer: { name: 'Cliente Fictício', email: 'cliente@example.test', taxId: '529.982.247-25', cellphone: '(11) 99999-9999' }
};
const endpoint = subscription + '/abacatepay-dev';
const originalFetch = globalThis.fetch;
let requests = 0;
let reply = { status: 'APPROVED', devMode: true, amount: body.amount };
let gatewayStatus = 200;
let gatewayError;
let networkFailure = false;
globalThis.fetch = async (url, init) => {
  requests++;
  assert.equal(url, 'https://api.abacatepay.com/v2/transparents/create');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.authorization, 'Bearer abc_dev_fixture');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(JSON.parse(init.body), {
    method: 'CARD',
    data: {
      token: body.token, amount: plan.price_yearly_cents, installmentCount: 1,
      customer: { ...body.customer, taxId: '52998224725', cellphone: '11999999999' }
    }
  });
  if (networkFailure) throw new TypeError('simulated network failure with sensitive upstream diagnostic');
  return Response.json({
    success: gatewayStatus === 200,
    data: gatewayError ? null : { ...reply, cardToken: 'sensitive-card-token' },
    error: gatewayError
  }, { status: gatewayStatus });
};
try {
  assert.equal((await call(endpoint, body, { authenticated: false })).status, 401);
  assert.equal((await call(endpoint, body, { host: 'tatame.test' })).status, 403);
  assert.equal((await call(endpoint, body, { config: { ...env, ABACATEPAY_API_KEY: 'abc_live_fixture' } })).status, 403);
  assert.equal((await call(endpoint, { ...body, amount: plan.price_yearly_monthly_cents })).status, 409);
  assert.equal((await call(endpoint, { ...body, token: 'cardToken' })).status, 400);
  assert.equal(requests, 0);
  const payment = await call(endpoint, body);
  assert.deepEqual(await payment.json(), { status: 'APPROVED', amount: plan.price_yearly_cents, mode: 'DEV' });
  assert.equal(payment.status, 200);
  assert.equal((await (await call(subscription)).json()).academy.plan_code, 'free');
  reply = { ...reply, devMode: false };
  const ambiguous = await call(endpoint, body);
  assert.equal(ambiguous.status, 502);
  assert.equal((await ambiguous.json()).code, 'CHECKOUT_STATUS_UNKNOWN');
  gatewayStatus = 422;
  assert.equal((await call(endpoint, body)).status, 422);
  gatewayStatus = 401;
  gatewayError = 'Insufficient permissions';
  const unauthorized = await call(endpoint, body);
  assert.equal(unauthorized.status, 503);
  assert.equal((await unauthorized.json()).code, 'ABACATEPAY_DEV_AUTH');
  gatewayStatus = 400;
  gatewayError = 'Invalid or expired card token';
  const expired = await call(endpoint, body);
  assert.equal(expired.status, 422);
  assert.equal((await expired.json()).code, 'ABACATEPAY_DEV_TOKEN');
  gatewayError = 'amount does not match the tokenized amount';
  const mismatch = await call(endpoint, body);
  assert.equal(mismatch.status, 409);
  assert.equal((await mismatch.json()).code, 'ABACATEPAY_DEV_TOKEN_AMOUNT');
  networkFailure = true;
  const countBeforeFailure = requests;
  const network = await call(endpoint, body);
  assert.equal(network.status, 502);
  const networkResult = await network.json();
  assert.equal(networkResult.code, 'CHECKOUT_STATUS_UNKNOWN');
  assert.doesNotMatch(networkResult.error, /sensitive upstream diagnostic/);
  assert.equal(requests, countBeforeFailure + 1, 'cobrança com resultado desconhecido não é reenviada');
  assert.equal((await (await call(subscription)).json()).academy.plan_code, 'free');
  const audited = DB.raw.prepare("SELECT detail FROM audit_log WHERE event = 'subscription_abacatepay_dev' ORDER BY rowid").all().map(row => JSON.parse(row.detail));
  assert.deepEqual(audited, ['APPROVED', 'UNKNOWN', 'REJECTED', 'GATEWAY_AUTH', 'TOKEN_INVALID', 'TOKEN_AMOUNT', 'UNKNOWN']
    .map(status => ({ plano: 'essencial', ciclo: 'yearly', centavos: plan.price_yearly_cents, status })));
} finally {
  globalThis.fetch = originalFetch;
}
console.log('ABACATEPAY DEV OK (preço, isolamento, respostas e auditoria)');
