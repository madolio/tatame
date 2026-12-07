// E2E de Mensalidades e recibos no Portal do Aluno e da Família, no Chrome real (360px e 1280px), sobre dados REAIS do Financeiro:
//   - desligado por padrão: o Início não mostra nada e a página diz "Indisponível";
//   - o administrador liga pela tela (Financeiro › Planos) e o Portal passa a mostrar;
//   - Família com dois filhos: cada filho separado (alterna pelo seletor), valores e situações corretos, recibo numerado e imprimível;
//   - Aluno adulto vê só o dele; nenhum botão de pagar; nada é alterado por consultar;
//   - o administrador desliga e some na hora; sem rolagem lateral e sem erro de console ou de página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_portal_financeiro.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-portal-fin'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); if (!r.ok && method !== 'GET') throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};

// ---------- cenário pela API real ----------
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
const mk = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).j.student.id;
const ANA = await mk('Ana Aluna', '1995-05-05'), TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07');
const inv = async (sid, b) => (await call(adm, 'POST', `/api/students/${sid}/portal/invite`, b)).j.issued;
const act = async (email, i) => (await call('', 'POST', '/api/portal/activate', { email, code: i.code, password: 'portal-seguro-2026' })).ck;
const pAna = await act('ana@p.test', await inv(ANA, { kind: 'student', email: 'ana@p.test' }));
await inv(TEO, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' });
const pMae = await act('mae@p.test', await inv(LU, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' }));
const fin = async (m, p, b) => (await call(adm, m, '/api/fin' + p, b)).j;
const plan = (await fin('POST', '/plans', { name: 'Mensal Kids', amount_cents: 15000, period: 'mensal', due_day: 5 })).plan;
for (const s of [TEO, LU]) await fin('POST', '/subscriptions', { student_id: s, plan_id: plan.id, start_date: addD(TODAY, -60) });
const chg = async (sid, d, due, cents) => (await fin('POST', '/charges', { student_id: sid, description: d, due_date: due, amount_cents: cents })).charge;
await chg(TEO, 'Mensalidade do Teo vencida', addD(TODAY, -8), 15000);
const cLu = await chg(LU, 'Mensalidade da Lu paga', addD(TODAY, -20), 15000);
await fin('POST', '/payments', { charge_id: cLu.id, amount_cents: 15000, method: 'pix', paid_at: addD(TODAY, -21) });
await chg(LU, 'Mensalidade da Lu a vencer', addD(TODAY, 6), 15000);
await chg(ANA, 'Mensalidade da Ana', addD(TODAY, 3), 20000);
const snap = () => JSON.stringify([DB.raw.prepare('SELECT id, paid_cents, updated_at FROM fin_charges ORDER BY id').all(), DB.raw.prepare('SELECT count(*) n FROM fin_payments').get(), DB.raw.prepare('SELECT count(*) n FROM fin_history').get()]);
const SNAP0 = snap();

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function ctxFor(width, cookies) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 900 ? 820 : 860 }, deviceScaleFactor: 1, serviceWorkers: 'block', isMobile: width < 900, hasTouch: width < 900 });
  await ctx.addCookies(cookies);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 40[1349]|status of 501|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const ck = (c, p) => { const [name, value] = c.split('='); return { name, value, domain: 'tatame.test', path: p, secure: true, httpOnly: true }; };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = async (page, n) => { await page.waitForTimeout(600); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };
let ran = 0;
const step = async (name, fn) => { try { await fn(); ran++; console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };
const body = page => page.evaluate(() => document.body.innerText);

// ---- desligado por padrão (antes de qualquer ligação) ----
for (const WID of [360, 1280]) {
  // ---- desligado por padrão ----
  const off = await ctxFor(WID, [ck(pMae, '/api/portal')]); const m = off.page;
  await step(`desligado por padrão (${WID}px): o Início não mostra mensalidades e a página diz que está indisponível`, async () => {
    await m.goto('https://tatame.test/aluno/#/inicio'); await m.waitForSelector('.ps-quick'); await m.waitForTimeout(500);
    assert.equal(await m.locator('[aria-label=Mensalidades]').count(), 0, 'cartão de mensalidades com a academia desligada');
    await m.goto('https://tatame.test/aluno/#/mensalidades'); await m.waitForSelector('.card.empty');
    assert.match(await body(m), /Indisponível/); assert.ok(!/R\$/.test(await body(m)), 'valor em reais com a academia desligada');
  });
  await off.ctx.close();

}

for (const WID of [360, 1280]) {
  // ---- o administrador liga pela tela ----
  if (WID === 360) {
    const a = await ctxFor(WID, [ck(adm, '/')]);
    await step('administrador liga pela tela (Financeiro › Planos), com explicação e auditoria', async () => {
      await a.page.goto('https://tatame.test/#financeiro/planos'); await a.page.waitForSelector('.fin-portal');
      assert.match(await a.page.textContent('.fin-portal'), /desligado/);
      assert.ok(await noHScroll(a.page)); await shot(a.page, 'admin-planos-desligado');
      await a.page.click('[data-act=fin-portal-toggle]'); await a.page.waitForSelector('.toast:has-text("ligadas")');
      await a.page.waitForFunction(() => /ligado/.test(document.querySelector('.fin-portal')?.textContent || '') && !/desligado/.test(document.querySelector('.fin-portal').textContent));
      assert.equal(DB.raw.prepare("SELECT value FROM settings WHERE key = 'fin_portal_visible'").get().value, '1');
      assert.equal(DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'fin_portal_visibility'").get().n, 1, 'mudança sem auditoria');
      await shot(a.page, 'admin-planos-ligado');
    });
    await a.ctx.close();
  }

  // ---- Família ----
  const f = await ctxFor(WID, [ck(pMae, '/api/portal')]); const q = f.page;
  await step(`Família (${WID}px): cartão no Início e lista só do filho selecionado; alterna e não mistura`, async () => {
    await q.goto('https://tatame.test/aluno/#/inicio'); await q.waitForSelector('[aria-label=Mensalidades]');
    await q.click(`.kid-bar [data-act=switch-kid][data-id="${TEO}"]`); await q.waitForSelector('[aria-label=Mensalidades]:has-text("Teo")');
    assert.match(await q.textContent('[aria-label=Mensalidades]'), /em atraso[\s\S]*vencida/, 'Teo está com mensalidade vencida (alerta de atraso em destaque, decisão 2A)');
    await q.click('[aria-label=Mensalidades] a.link-btn'); await q.waitForSelector('.pf-charge');
    let t = await body(q);
    assert.ok(/Mensalidade do Teo vencida/.test(t) && /Vencida/.test(t) && /R\$\s?150,00/.test(t), 'dados do Teo');
    assert.ok(!/Mensalidade da Lu/.test(t) && !/Mensalidade da Ana/.test(t), 'mistura com outro aluno');
    assert.ok(await noHScroll(q)); await shot(q, `familia-teo-${WID}`);
    await q.click(`.kid-bar [data-act=switch-kid][data-id="${LU}"]`); await q.waitForSelector('.pf-charge:has-text("Mensalidade da Lu")');
    t = await body(q);
    assert.ok(/Mensalidade da Lu paga/.test(t) && /Paga/.test(t) && /A vencer/.test(t) && !/Mensalidade do Teo/.test(t), 'dados da Lu, sem o Teo');
    assert.ok(/recibo nº/.test(t), 'pagamento com número de recibo');
    // ambiente deste teste = produção (sem TATAME_PIX_SANDBOX): sem botão de Pix, aviso no lugar; a simulação é coberta em tests/e2e_pix_aluno.mjs
    assert.equal(await q.locator('button:has-text("Pagar com Pix")').count(), 0, 'produção: sem botão Pagar com Pix');
    assert.ok(await q.locator('.pf-pix-off:has-text("Pix indisponível no momento")').count() >= 1, 'produção: aviso "Pix indisponível no momento" na cobrança em aberto');
    assert.ok(await noHScroll(q)); await shot(q, `familia-lu-${WID}`);
  });
  await step(`recibo (${WID}px): número, academia, aluna, valor e forma; imprimir; voltar`, async () => {
    await q.click('.pf-pay'); await q.waitForSelector('.pf-receipt');
    const r = await q.textContent('.pf-receipt');
    assert.ok(/Academia Leão/.test(r) && /Recibo nº \d+/.test(r) && /Lu Filha/.test(r) && /R\$\s?150,00/.test(r) && /Pix/.test(r) && /Quitada/.test(r), 'conteúdo do recibo');
    assert.ok(!/Admin Bia|equipe/i.test(r), 'dado da equipe no recibo');
    assert.equal(await q.locator('[data-pf=print]').count(), 1, 'botão de imprimir');
    assert.ok(await noHScroll(q)); await shot(q, `recibo-${WID}`);
    await q.click('a.ps-back'); await q.waitForSelector('.pf-charge');
  });
  await f.ctx.close();

  // ---- Aluno adulto ----
  const s = await ctxFor(WID, [ck(pAna, '/api/portal')]); const w = s.page;
  await step(`Aluno adulto (${WID}px): vê só o dele, sem seletor de filhos`, async () => {
    await w.goto('https://tatame.test/aluno/#/mensalidades'); await w.waitForSelector('.pf-charge');
    const t = await body(w);
    assert.ok(/Mensalidade da Ana/.test(t) && /R\$\s?200,00/.test(t), 'dados da Ana'); assert.ok(!/Teo|Lu Filha|Mensalidade da Lu/.test(t), 'dado de outro aluno');
    assert.equal(await w.locator('.kid-bar').count(), 0, 'seletor de filhos para aluno adulto');
    assert.ok(await noHScroll(w)); await shot(w, `aluno-${WID}`);
  });
  await s.ctx.close();
}

await step('consultar não altera nada: cobranças, saldos, pagamentos e histórico idênticos', async () => { assert.equal(snap(), SNAP0); });

await step('o administrador desliga e some do Portal na hora', async () => {
  await call(adm, 'PUT', '/api/fin/portal-settings', { enabled: false });
  const x = await ctxFor(360, [ck(pMae, '/api/portal')]);
  await x.page.goto('https://tatame.test/aluno/#/inicio'); await x.page.waitForSelector('.ps-quick'); await x.page.waitForTimeout(500);
  assert.equal(await x.page.locator('[aria-label=Mensalidades]').count(), 0);
  await x.ctx.close();
});

await step('nenhum erro de console ou de página', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nE2E PORTAL FINANCEIRO OK (${ran} verificações) · capturas em ${SHOTS}`);
