// E2E do Pix do aluno no Chrome real (390px), em dois ambientes do MESMO código:
//   - DEMO (TATAME_PIX_SANDBOX=1): "Pagar com Pix (simulação)", caixa marcada "Simulação" com QR ilustrativo e copia-e-cola, "Simular
//     pagamento" dá a baixa; a baixa aparece marcada no Portal, no recibo e no Financeiro da equipe; repetir não duplica.
//   - PRODUÇÃO (sem variável): mensalidades consultáveis, "Pix indisponível no momento" no lugar do botão; uma PWA antiga que ainda chame
//     a simulação recebe 403 do servidor e nada muda; a baixa manual da equipe segue funcionando.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_pix_aluno.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-pix-aluno'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf' };
const ASSETS = { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} };

async function mundo(extra) {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const env = { DB, ASSETS, ...extra };
  const host = extra.TATAME_PIX_SANDBOX ? 'tatame-homolog.pages.dev' : 'tatame-2rx.pages.dev';
  const call = async (ck, method, p, body) => { const r = await W.fetch(new Request(`https://${host}` + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
    return { status: r.status, j: await r.json().catch(() => null), ck: r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }; };
  const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: code })).ck;
  const sid = (await call(adm, 'POST', '/api/students', { name: 'Ana Aluna', birth_date: '1995-05-05', start_date: '2025-01-10' })).j.student.id;
  const inv = await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email: 'ana@p.test', student_id: sid });
  await call('', 'POST', '/api/invites/public/consume', { token: inv.j.token, password: 'senha-portal-1' });
  await call(adm, 'PUT', '/api/fin/portal-settings', { enabled: true });
  const charge = (await call(adm, 'POST', '/api/fin/charges', { student_id: sid, description: 'Mensalidade Dezembro', due_date: '2026-12-20', amount_cents: 22000 })).j.charge.id;
  return { DB, env, host, call, adm, sid, charge };
}

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function pagina(w, width = 390, ck = null) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: 'block', ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  if (ck) { const [k, v] = ck.split('='); await ctx.addCookies([{ name: k, value: v, domain: w.host, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]); }
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== w.host) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), w.env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
  p.on('dialog', d => { errors.push('alert inesperado: ' + d.message()); d.dismiss(); });
  return { ctx, p };
}
async function portalMensalidades(p, w) {
  await p.goto(`https://${w.host}/aluno/`); await p.waitForSelector('#f-login [name=email]');
  await p.fill('#f-login [name=email]', 'ana@p.test'); await p.fill('#f-login [name=password]', 'senha-portal-1'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#root .app'); await p.goto(`https://${w.host}/aluno/#/mensalidades`); await p.waitForSelector('.pf-charge, .ps-card');
  await p.waitForFunction(() => /Mensalidade Dezembro/.test(document.body.textContent));
}
const noH = p => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };

// ======================= DEMO =======================
const D = await mundo({ TATAME_PIX_SANDBOX: '1' });
await step('demo (390px): "Pagar com Pix (simulação)" abre a caixa marcada Simulação com QR ilustrativo e copia-e-cola', async () => {
  const { ctx, p } = await pagina(D); await portalMensalidades(p, D);
  const btn = p.locator(`[data-pf-pix="${D.charge}"]`); assert.match(await btn.textContent(), /Pagar com Pix \(simulação\)/);
  await btn.click(); await p.waitForSelector('.pf-pix-box');
  const box = await p.textContent('.pf-pix-box');
  assert.match(box, /Simulação/); assert.match(box, /ilustrativos e não recebem dinheiro/); assert.match(box, /Simular pagamento/);
  assert.equal(await p.locator('.pf-pix-box svg[aria-label="QR ilustrativo da demonstração Pix"]').count(), 1);
  assert.match(await p.inputValue('.pf-pix-box textarea'), /pix-simulado@tatame\.invalid/);
  assert.ok(await noH(p)); await p.screenshot({ path: `${SHOTS}/demo-caixa-pix.png`, fullPage: true });
  await p.click(`[data-pf-sandbox="${D.charge}"]`);
  await p.waitForFunction(() => /Simulação/.test(document.querySelector('.pf-pay')?.textContent || ''));
  const pago = D.DB.raw.prepare('SELECT count(*) n, max(external_ref) r FROM fin_payments WHERE charge_id = ?').get(D.charge);
  assert.equal(pago.n, 1); assert.equal(pago.r, 'SIMULACAO-' + D.charge);
  await p.click('.pf-pay'); await p.waitForSelector('.pf-receipt');
  const rec = await p.textContent('.pf-receipt'); assert.match(rec, /SIMULAÇÃO/); assert.match(rec, /não houve transferência de dinheiro/);
  await p.screenshot({ path: `${SHOTS}/demo-recibo.png`, fullPage: true }); await ctx.close();
});
await step('demo: repetir a simulação (PWA antiga ou clique duplo) não cria segunda baixa nem segundo recibo', async () => {
  const { ctx, p } = await pagina(D); await portalMensalidades(p, D);
  const rs = await p.evaluate(async ({ sid, c }) => Promise.all([1, 2, 3].map(() => fetch(`/api/portal/students/${sid}/finance/charges/${c}/pix/sandbox-confirm`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: '{}' }).then(r => r.json()))), { sid: D.sid, c: D.charge });
  assert.ok(rs.every(r => r.repeated === true)); assert.equal(new Set(rs.map(r => r.receipt_no)).size, 1);
  assert.equal(D.DB.raw.prepare('SELECT count(*) n FROM fin_payments').get().n, 1); await ctx.close();
});
await step('demo (1280px): o Financeiro da equipe mostra a baixa com a etiqueta "Simulação"', async () => {
  const { ctx, p } = await pagina(D, 1280, D.adm);
  await p.goto(`https://${D.host}/#financeiro/pagamentos`); await p.waitForSelector('.fin-row');
  const row = await p.textContent('.fin-row'); assert.match(row, /Simulação/); assert.match(row, /Ana Aluna/);
  await p.screenshot({ path: `${SHOTS}/demo-financeiro.png` }); await ctx.close();
});

// ======================= PRODUÇÃO =======================
const P = await mundo({});
await step('produção (390px): mensalidade visível, sem botão de Pix e com "Pix indisponível no momento"', async () => {
  const { ctx, p } = await pagina(P); await portalMensalidades(p, P);
  assert.equal(await p.locator('[data-pf-pix]').count(), 0); assert.equal(await p.locator('[data-pf-sandbox]').count(), 0);
  assert.match(await p.textContent('.pf-pix-off'), /Pix indisponível no momento/); assert.match(await p.textContent('body'), /R\$\s?220,00/);
  assert.ok(await noH(p)); await p.screenshot({ path: `${SHOTS}/producao-mensalidades.png`, fullPage: true }); await ctx.close();
});
await step('produção: uma PWA antiga chamando a simulação ou o Pix recebe recusa do servidor; nada é baixado', async () => {
  const { ctx, p } = await pagina(P); await portalMensalidades(p, P);
  const r = await p.evaluate(async ({ sid, c }) => { const h = { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: '{}' };
    const a = await fetch(`/api/portal/students/${sid}/finance/charges/${c}/pix`, h), b = await fetch(`/api/portal/students/${sid}/finance/charges/${c}/pix/sandbox-confirm`, h);
    return { pix: a.status, msg: (await a.json()).error, sim: b.status }; }, { sid: P.sid, c: P.charge });
  assert.equal(r.pix, 503); assert.match(r.msg, /Pix indisponível no momento/); assert.equal(r.sim, 403);
  assert.equal(P.DB.raw.prepare('SELECT count(*) n FROM fin_payments').get().n, 0); await ctx.close();
});
await step('produção: a baixa manual da equipe funciona e aparece no Portal sem etiqueta de simulação', async () => {
  const r = await P.call(P.adm, 'POST', '/api/fin/payments', { charge_id: P.charge, amount_cents: 22000, method: 'pix', request_id: 'manual-e2e-0001' });
  assert.equal(r.status, 201);
  const { ctx, p } = await pagina(P); await portalMensalidades(p, P);
  await p.waitForSelector('.pf-pay'); assert.doesNotMatch(await p.textContent('.pf-pay'), /Simulação/);
  assert.equal(await p.locator('.pf-pix-off').count(), 0, 'cobrança paga: nenhum aviso de Pix'); await ctx.close();
});
await step('nenhum erro de JavaScript nem alert inesperado', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E PIX DO ALUNO OK`);
