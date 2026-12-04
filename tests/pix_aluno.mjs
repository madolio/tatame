// Pix do aluno no Portal: separação entre DEMO/HOMOLOGAÇÃO (simulação marcada, só com TATAME_PIX_SANDBOX=1) e PRODUÇÃO (sem gateway:
// "Pix indisponível no momento", baixa simulada bloqueada no servidor para qualquer versão do app, consulta e baixa manual preservadas).
// Também: chave fixa removida, simulação idempotente (repetir não duplica baixa nem recibo) e marcada no Financeiro, no Portal e no recibo.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.error('FAIL', name, '\n', e); } };

const PROD = {};                                         // produção hoje: nenhuma variável de Pix
const DEMO = { TATAME_PIX_SANDBOX: '1' };                // demo local / homologação
async function mundo(extraEnv) {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql'));
  const { __host, ...vars } = extraEnv;
  const env = { DB, ASSETS: { fetch: () => new Response('') }, ...vars };
  const host = __host || (vars.TATAME_PIX_SANDBOX === '1' ? 'tatame-homolog.pages.dev' : 'tatame-2rx.pages.dev');
  const call = async (ck, method, p, body, headers = {}, envOver = null) => {
    const r = await W.fetch(new Request(`https://${host}` + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', ...(ck ? { cookie: ck } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined }), envOver ? { ...env, ...envOver } : env);
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, j, ck: r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
  };
  const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Teste', name: 'Admin', email: 'adm@x.test', password: 'cordafina-71', setup_code: code })).ck;
  const aluno = async (name, email) => {
    const sid = (await call(adm, 'POST', '/api/students', { name, birth_date: '1990-01-01', start_date: '2025-01-10' })).j.student.id;
    const inv = await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email, student_id: sid });
    return { sid, ck: (await call('', 'POST', '/api/invites/public/consume', { token: inv.j.token, password: 'senha-portal-1' })).ck };
  };
  const A = await aluno('Ana Aluna', 'ana@p.test'), B = await aluno('Beto Aluno', 'beto@p.test');
  assert.equal((await call(adm, 'PUT', '/api/fin/portal-settings', { enabled: true })).status, 200);
  const cobranca = async (sid, cents = 20000) => (await call(adm, 'POST', '/api/fin/charges', { student_id: sid, description: 'Mensalidade', due_date: '2026-12-20', amount_cents: cents })).j.charge.id;
  const q = (sql, ...a) => DB.raw.prepare(sql).all(...a);
  return { DB, env, call, adm, A, B, cobranca, q,
    pagamentos: id => q('SELECT * FROM fin_payments WHERE charge_id = ?', id), pago: id => q('SELECT paid_cents p FROM fin_charges WHERE id = ?', id)[0].p };
}
const pixUrl = (sid, cid, sim = false) => `/api/portal/students/${sid}/finance/charges/${cid}/pix${sim ? '/sandbox-confirm' : ''}`;
const crc16 = s => { let c = 0xFFFF; for (let i = 0; i < s.length; i++) { c ^= s.charCodeAt(i) << 8; for (let j = 0; j < 8; j++) c = (c & 0x8000) ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; } return c.toString(16).toUpperCase().padStart(4, '0'); };

// ======================= PRODUÇÃO (sem gateway) =======================
await step('produção: mensalidades seguem consultáveis e a tela sabe que o Pix está indisponível', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid);
  const f = await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance`);
  assert.equal(f.status, 200); assert.ok(f.j.charges.some(x => x.id === c && x.open_cents === 20000)); assert.deepEqual(f.j.pix, { available: false, simulated: false });
});
await step('produção: gerar Pix responde 503 "Pix indisponível no momento" (nenhum código copia-e-cola, nenhuma chave)', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid);
  const r = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c), {});
  assert.equal(r.status, 503); assert.match(r.j.error, /^Pix indisponível no momento/); assert.ok(!JSON.stringify(r.j).includes('br_code'));
});
await step('produção: "Simular pagamento" (inclusive chamado por PWA antiga) recusado no servidor (403), sem baixa nem recibo', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid);
  for (let i = 0; i < 2; i++) { const r = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {}); assert.equal(r.status, 403); assert.match(r.j.error, /indisponível neste ambiente/); }
  assert.equal(w.pagamentos(c).length, 0); assert.equal(w.pago(c), 0);
});
await step('defesa: flag Pix ligada por engano no hostname de produção não habilita a simulação', async () => {
  const w = await mundo({ ...DEMO, __host: 'tatame-2rx.pages.dev' }); const c = await w.cobranca(w.A.sid);
  const px = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c), {});
  const sim = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {});
  assert.equal(px.status, 503); assert.equal(sim.status, 403); assert.equal(w.pagamentos(c).length, 0); assert.equal(w.pago(c), 0);
});
await step('produção: webhook do Pix com o cabeçalho de sandbox e sem login é recusado (401), sem baixa', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid);
  for (const h of [{ 'x-tatame-sandbox': '1' }, {}]) assert.equal((await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c }, h)).status, 401);
  assert.equal(w.pagamentos(c).length, 0);
});
await step('produção: a baixa manual autorizada da equipe continua funcionando e não é marcada como simulação', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid);
  const p = await w.call(w.adm, 'POST', '/api/fin/payments', { charge_id: c, amount_cents: 20000, method: 'pix', request_id: 'manual-0001' });
  assert.equal(p.status, 201); assert.equal(p.j.payment.simulated, false); assert.equal(w.pago(c), 20000);
  const f = await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance`); assert.equal(f.j.payments[0].simulated, false);
  const rec = await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance/receipts/${p.j.payment.id}`);
  assert.equal(rec.status, 200); assert.equal(rec.j.receipt.simulated, false);
});
await step('baixa manual: se D1 não devolver meta.changes, a API confere o pagamento persistido e não retorna falso 409', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid), batch = w.DB.batch.bind(w.DB);
  w.DB.batch = async stmts => {
    const out = await batch(stmts);
    if (/INSERT INTO fin_payments/i.test(stmts[0]?.sql || '')) {
      out[0].meta = { ...out[0].meta };
      delete out[0].meta.changes; // simula adaptador D1 que confirma o batch sem metadado de linhas afetadas
    }
    return out;
  };
  const r = await w.call(w.adm, 'POST', '/api/fin/payments', { charge_id: c, amount_cents: 20000, method: 'pix', request_id: 'manual-no-changes-meta' });
  assert.equal(r.status, 201, r.j?.error); assert.equal(r.j.payment.simulated, false);
  assert.equal(w.pagamentos(c).length, 1); assert.equal(w.pago(c), 20000);
});
await step('interruptor mensalidades desligado bloqueia leitura e demo do Portal no backend, sem bloquear baixa manual', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  assert.equal((await w.call(w.adm, 'PUT', '/api/fin/portal-settings', { enabled: false })).status, 200);
  assert.equal((await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance`)).status, 501);
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {})).status, 501, 'PWA antiga também passa pelo bloqueio do Portal');
  const manual = await w.call(w.adm, 'POST', '/api/fin/payments', { charge_id: c, amount_cents: 20000, method: 'pix', request_id: 'portal-off-manual' });
  assert.equal(manual.status, 201); assert.equal(w.pago(c), 20000); assert.equal(manual.j.payment.simulated, false);
});
await step('TATAME_BILLING_SANDBOX não habilita simulação de Pix', async () => {
  const w = await mundo({ TATAME_BILLING_SANDBOX: '1' }); const c = await w.cobranca(w.A.sid);
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c), {})).status, 503);
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {})).status, 403);
  assert.equal(w.pagamentos(c).length, 0);
});
await step('defesa: TATAME_PIX_SANDBOX=1 é ignorado se houver credencial real de cobrança no ambiente', async () => {
  for (const k of ['PIX_API_KEY', 'BILLING_API_KEY', 'BILLING_SECRET_KEY']) {
    const w = await mundo({ ...DEMO, [k]: 'chave-real' }); const c = await w.cobranca(w.A.sid);
    assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c), {})).status, 503, k);
    assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {})).status, 403, k);
    assert.equal((await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c }, { 'x-tatame-sandbox': '1' })).status, 401, k);
    assert.equal(w.pagamentos(c).length, 0, k);
  }
});
await step('a chave Pix fixa saiu do código', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'web/_worker.js'), 'utf8');
  assert.ok(!src.includes('pix@tatame.app')); assert.match(src, /pix-simulado@tatame\.invalid/);
});
await step('webhook com segredo (provedor real) continua dando baixa real, nunca marcada como simulação; não aceita referência SIMULACAO-', async () => {
  const w = await mundo(PROD); const c = await w.cobranca(w.A.sid), sec = { PIX_WEBHOOK_SECRET: 'segredo-pix-1234567' };
  const fake = await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c, txid: 'SIMULACAO-forjado' }, { 'x-tatame-webhook-secret': 'segredo-pix-1234567' }, sec);
  assert.equal(fake.status, 400); assert.equal(w.pagamentos(c).length, 0);
  const ok = await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c, txid: 'e2e-real-0001' }, { 'x-tatame-webhook-secret': 'segredo-pix-1234567' }, sec);
  assert.equal(ok.status, 200); assert.equal(ok.j.simulated, false); assert.equal(w.pagamentos(c)[0].external_ref, 'e2e-real-0001');
  assert.equal((await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c }, { 'x-tatame-sandbox': '1' }, sec)).status, 401, 'cabeçalho de sandbox não substitui o segredo');
});

// ======================= DEMO / HOMOLOGAÇÃO (simulação) =======================
await step('demo: Pix gerado como SIMULAÇÃO, QR ilustrativo com chave impagável (.invalid) e BR Code com CRC válido', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  assert.deepEqual((await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance`)).j.pix, { available: true, simulated: true });
  const r = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c), {});
  assert.equal(r.status, 200); const px = r.j.pix;
  assert.equal(px.simulated, true); assert.equal(px.mode, 'sandbox'); assert.match(px.notice, /Simulação/); assert.equal(px.amount_cents, 20000);
  assert.ok(px.br_code.includes('pix-simulado@tatame.invalid')); assert.ok(px.br_code.includes('TATAME SIMULACAO')); assert.ok(px.br_code.startsWith('000201'));
  assert.equal(px.br_code.slice(-4), crc16(px.br_code.slice(0, -4)), 'CRC16 do BR Code');
  assert.equal(w.pagamentos(c).length, 0, 'gerar o código não dá baixa');
});
await step('demo: "Simular pagamento" dá a baixa marcada como simulação (Financeiro, Portal, recibo e auditoria)', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  const r = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {});
  assert.equal(r.status, 200); assert.equal(r.j.simulated, true); assert.equal(r.j.repeated, false);
  const [p] = w.pagamentos(c); assert.equal(p.external_ref, 'SIMULACAO-' + c); assert.match(p.note, /SIMULAÇÃO/); assert.equal(p.method, 'pix'); assert.equal(w.pago(c), 20000);
  const staff = await w.call(w.adm, 'GET', '/api/fin/payments'); assert.equal(staff.j.items.find(x => x.id === p.id).simulated, true);
  const f = await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance`); assert.equal(f.j.payments.find(x => x.id === p.id).simulated, true);
  const rec = await w.call(w.A.ck, 'GET', `/api/portal/students/${w.A.sid}/finance/receipts/${p.id}`); assert.equal(rec.j.receipt.simulated, true);
  const au = w.q("SELECT detail FROM audit_log WHERE event = 'pix_payment_settled'"); assert.equal(au.length, 1); assert.deepEqual(JSON.parse(au[0].detail), { cobranca: c, valor: 20000, simulado: true }, au[0].detail);
});
await step('demo: repetir a simulação não duplica baixa nem recibo (mesmo pagamento, mesmo nº de recibo)', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  const a = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {});
  for (let i = 0; i < 3; i++) {
    const b = await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {});
    assert.equal(b.status, 200); assert.equal(b.j.repeated, true); assert.equal(b.j.payment_id, a.j.payment_id); assert.equal(b.j.receipt_no, a.j.receipt_no);
  }
  const wh = await w.call('', 'POST', '/api/webhooks/pix', { charge_id: c }, { 'x-tatame-sandbox': '1' });
  assert.equal(wh.status, 200); assert.equal(wh.j.payment_id, a.j.payment_id, 'webhook de teste na mesma cobrança devolve a mesma baixa');
  assert.equal(w.pagamentos(c).length, 1); assert.equal(w.pago(c), 20000);
  assert.equal(w.q("SELECT count(*) n FROM audit_log WHERE event = 'pix_payment_settled'")[0].n, 1);
});
await step('demo: simulações simultâneas na mesma cobrança geram uma única baixa', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  const rs = await Promise.all([1, 2, 3, 4].map(() => w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {})));
  assert.ok(rs.every(r => r.status === 200), rs.map(r => r.status).join());
  assert.equal(new Set(rs.map(r => r.j.payment_id)).size, 1); assert.equal(w.pagamentos(c).length, 1); assert.equal(w.pago(c), 20000);
});
await step('demo: o aluno só simula cobranças dele (cobrança de outro aluno: 404, nada muda)', async () => {
  const w = await mundo(DEMO); const cb = await w.cobranca(w.B.sid);
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, cb, true), {})).status, 404);
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.B.sid, cb, true), {})).status, 404);
  assert.equal(w.pagamentos(cb).length, 0);
});
await step('demo: cobrança já paga manualmente não recebe simulação (409) e a baixa manual não vira simulação', async () => {
  const w = await mundo(DEMO); const c = await w.cobranca(w.A.sid);
  await w.call(w.adm, 'POST', '/api/fin/payments', { charge_id: c, amount_cents: 20000, method: 'dinheiro', request_id: 'manual-0002' });
  assert.equal((await w.call(w.A.ck, 'POST', pixUrl(w.A.sid, c, true), {})).status, 409);
  assert.equal(w.pagamentos(c).length, 1); assert.equal(w.pagamentos(c)[0].external_ref, null);
});
await step('demo local (npm run demo) liga a simulação; produção não tem a variável no código de deploy', async () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'tools/seed-demo-completo.mjs'), 'utf8'), /TATAME_PIX_SANDBOX: '1'/);
  for (const f of ['wrangler.toml', 'wrangler.jsonc', 'web/wrangler.toml']) if (fs.existsSync(path.join(ROOT, f))) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /TATAME_PIX_SANDBOX/, f);
  const ui = fs.readFileSync(path.join(ROOT, 'web/aluno/mensalidades.js'), 'utf8');
  assert.match(ui, /QR e código copia-e-cola são ilustrativos e não recebem dinheiro/);
  assert.match(ui, /Pix indisponível no momento/);
  assert.match(ui, /Simulação/);
});

if (fails) { console.error(`\n${fails} FALHA(S)`); process.exit(1); }
console.log('\nPIX DO ALUNO (DEMO x PRODUÇÃO) OK');
