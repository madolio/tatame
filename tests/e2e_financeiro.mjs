// E2E do financeiro no Chrome real (360px no celular e 1280px no desktop), pelo caminho de uso do administrador:
//   Ajustes › Financeiro; cria plano; associa o plano na ficha do aluno; gera as mensalidades do mês pela visão geral;
//   recebe um pagamento parcial e depois o restante (recibo); estorna com motivo; inadimplência abre a ficha na aba
//   Financeiro; despesa fixa registrada e paga; fluxo de caixa com planilha; professor não vê o financeiro;
//   sem rolagem lateral e sem erro de console ou página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_financeiro.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-financeiro');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js')
    ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } })
    : new Response('nf', { status: 404 });
} } };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()), CUR = today.slice(0, 7);
const mAdd = (m, n) => { const t = +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const login = async (email, password) => {
  const r = await W.fetch(new Request('https://tatame.test/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ email, password }) }), env);
  return r.headers.get('set-cookie').split(';')[0];
};
let adminCk = '';
const api = async (method, p, body, ck = adminCk) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  if (r.headers.get('set-cookie') && !adminCk) adminCk = r.headers.get('set-cookie').split(';')[0];
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};
await api('POST', '/api/setup', { academy_name: 'Academia Tatame', name: 'Admin Carla', email: 'carla@x.test', password: 'cordafina-71', setup_code: SETUP });
await api('POST', '/api/staff', { name: 'Prof. Diego', email: 'diego@x.test', password: 'senhaprof1', role: 'professor' });
const profCk = await login('diego@x.test', 'senhaprof1');
const ANA = (await api('POST', '/api/students', { name: 'Ana Paula', start_date: '2025-01-10' })).student.id;
const BRUNO = (await api('POST', '/api/students', { name: 'Bruno Lima', start_date: '2025-01-10' })).student.id;
// Bruno já devia o mês passado (preparado pela API: a tela só gera o mês atual e o próximo).
const PB = (await api('POST', '/api/fin/plans', { name: 'Kids trimestral', amount_cents: 42000, period: 'trimestral' })).plan.id;
await api('POST', '/api/fin/subscriptions', { student_id: BRUNO, plan_id: PB, start_date: mAdd(CUR, -1) + '-01', due_day: 5 });
await api('POST', '/api/fin/generate', { competence: mAdd(CUR, -1) });

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, ck) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', isMobile: viewport.width < 900, hasTouch: viewport.width < 900 });
  const [name, value] = ck.split('=');
  await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of (40[01349]|500)|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const shot = async (page, n) => { await page.waitForTimeout(700); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };   // depois da animação de entrada
const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); }
};
const sheetDone = page => page.waitForSelector('#sheet', { state: 'detached' });

const M = await context({ width: 360, height: 780 }, adminCk), page = M.page;

await step('Ajustes › Financeiro (360px): visão geral abre com indicadores', async () => {
  await page.goto('https://tatame.test/#ajustes');
  await page.click('a.fin-entry');
  await page.waitForSelector('h1:has-text("Financeiro")');
  await page.waitForSelector('#fin-body .fin-stats');
  assert.match(await page.textContent('#fin-body'), /Em atraso/);
  assert.ok(await noHScroll(page)); await shot(page, '01-visao-geral');
});

await step('Planos: cria "Mensal adulto" de R$ 180,00 pela tela', async () => {
  await page.click('.fin-tabs a[href="#financeiro/planos"]');
  await page.click('[data-act=fin-plan-new]');
  await page.fill('#sheet [name=name]', 'Mensal adulto');
  await page.fill('#sheet [name=amount]', '180,00');
  await page.fill('#sheet [name=due_day]', '10');
  await page.click('#sheet button[type=submit]'); await sheetDone(page);
  await page.waitForSelector('#fin-body .fin-row:has-text("Mensal adulto")');
  assert.match(await page.textContent('#fin-body .fin-row:has-text("Mensal adulto")'), /R\$\s?180,00/);
  assert.ok(await noHScroll(page)); await shot(page, '02-planos');
});

await step('Ficha da Ana › Financeiro: associa o plano com desconto de R$ 20,00', async () => {
  await page.goto(`https://tatame.test/#aluno/${ANA}`);
  await page.click('.tabs [data-id=financeiro]');
  await page.waitForSelector('#fin-stu [data-act=fin-sub-new]');
  await page.click('#fin-stu [data-act=fin-sub-new]');
  await page.waitForSelector('#sheet [name=plan_id]');
  await page.selectOption('#sheet [name=plan_id]', await page.$eval('#sheet [name=plan_id]', s => [...s.options].find(o => /Mensal adulto/.test(o.text)).value));
  await page.fill('#sheet [name=start_date]', CUR + '-01');
  await page.fill('#sheet [name=discount]', '20');
  await page.click('#sheet button[type=submit]'); await sheetDone(page);
  await page.waitForSelector('#fin-stu .fin-row:has-text("Mensal adulto")');
  assert.match(await page.textContent('#fin-stu'), /R\$\s?160,00/);
  assert.ok(await noHScroll(page)); await shot(page, '03-ficha-plano');
});

await step('Visão geral: gera as mensalidades do mês (prévia e confirmação)', async () => {
  await page.goto('https://tatame.test/#financeiro');
  await page.waitForSelector(`[data-act=fin-generate][data-c="${CUR}"]`);
  await page.click(`[data-act=fin-generate][data-c="${CUR}"]`);
  await page.waitForSelector('#sheet [data-x=go]');
  assert.match(await page.textContent('#sheet'), /Ana Paula/);
  await page.click('#sheet [data-x=go]'); await sheetDone(page);
  await page.waitForSelector('.toast:has-text("mensalidade")');
  const n = DB.raw.prepare("SELECT count(*) n FROM fin_charges WHERE student_id = ? AND competence = ?").get(ANA, CUR).n;
  assert.equal(n, 1);
});

await step('Cobranças: pagamento parcial de R$ 60,00 em Pix, com recibo', async () => {
  await page.click('.fin-tabs a[href="#financeiro/cobrancas"]');
  await page.waitForSelector('#fin-ch-list .fin-row:has-text("Ana Paula")');
  await page.click('#fin-ch-list .fin-row:has-text("Ana Paula")');
  await page.waitForSelector('#sheet [data-x=pay]');
  await page.click('#sheet [data-x=pay]');
  await page.fill('#sheet [name=amount]', '60,00');
  await page.check('#sheet [name=method][value=pix]');
  await page.click('#sheet button[type=submit]');
  await page.waitForSelector('#sheet .fin-rcpt');
  const t = await page.textContent('#sheet .fin-rcpt');
  assert.match(t, /Recibo nº 1/); assert.match(t, /Ana Paula/); assert.match(t, /R\$\s?60,00/); assert.match(t, /Em aberto: R\$\s?100,00/);
  assert.ok(await noHScroll(page)); await shot(page, '04-recibo');
  await page.click('#sheet [data-act=close-sheet]');
});

await step('Cobranças: recebe o restante (valor sugerido = saldo) e a cobrança fica paga', async () => {
  await page.waitForSelector('#fin-ch-list .fin-row:has-text("Ana Paula")');
  await page.click('#fin-ch-list .fin-row:has-text("Ana Paula")');
  await page.waitForSelector('#sheet [data-x=pay]'); await page.click('#sheet [data-x=pay]');
  assert.equal(await page.inputValue('#sheet [name=amount]'), '100,00');
  await page.check('#sheet [name=method][value=dinheiro]');
  await page.click('#sheet button[type=submit]');
  await page.waitForSelector('#sheet .fin-rcpt:has-text("Quitada")');
  await page.click('#sheet [data-act=close-sheet]');
  const c = DB.raw.prepare('SELECT paid_cents, amount_cents - discount_cents t FROM fin_charges WHERE student_id = ? AND competence = ?').get(ANA, CUR);
  assert.equal(c.paid_cents, c.t);
});

await step('Pagamentos: estorna o recibo nº 2 com motivo; a cobrança volta a ter saldo', async () => {
  await page.click('.fin-tabs a[href="#financeiro/pagamentos"]');
  await page.waitForSelector('#fin-body .fin-row:has-text("recibo nº 2")');
  await page.click('#fin-body .fin-row:has-text("recibo nº 2")');
  await page.waitForSelector('#sheet [data-x=reverse]'); await page.click('#sheet [data-x=reverse]');
  await page.fill('#sheet [name=reason]', 'Valor lançado em duplicidade');
  await page.click('#sheet button[type=submit]'); await sheetDone(page);
  await page.waitForSelector('#fin-body .fin-row:has-text("recibo nº 2")', { state: 'detached' });   // some dos válidos
  await page.click('[data-act=fin-pay-filter][data-id=estornados]');
  await page.waitForSelector('#fin-body .fin-row.fin-rev .tag:has-text("Estornado")');
  const c = DB.raw.prepare('SELECT paid_cents FROM fin_charges WHERE student_id = ? AND competence = ?').get(ANA, CUR);
  assert.equal(c.paid_cents, 6000);
  assert.ok(await noHScroll(page)); await shot(page, '05-pagamentos');
});

await step('Inadimplência: Bruno em atraso; o toque abre a ficha dele na aba Financeiro', async () => {
  await page.click('.fin-tabs a[href="#financeiro/inadimplencia"]');
  await page.waitForSelector('#fin-body .fin-row:has-text("Bruno Lima")');
  assert.match(await page.textContent('#fin-body .fin-row:has-text("Bruno Lima")'), /R\$\s?420,00/);
  assert.ok(await noHScroll(page)); await shot(page, '06-inadimplencia');
  await page.click('#fin-body .fin-row:has-text("Bruno Lima")');
  await page.waitForSelector('.tabs [data-id=financeiro].on');
  await page.waitForSelector('#fin-stu .fin-row:has-text("Kids trimestral")');
  assert.match(await page.textContent('#fin-stu'), /Em atraso/);
});

await step('Despesas: registra o aluguel como despesa fixa e marca como paga', async () => {
  await page.goto('https://tatame.test/#financeiro/despesas');
  await page.waitForSelector('#fin-body .fin-month');
  await page.click('[data-act=fin-expense-new]');
  await page.waitForSelector('#sheet [name=description]');
  await page.fill('#sheet [name=description]', 'Aluguel do galpão');
  await page.selectOption('#sheet [name=category_id]', { label: 'Aluguel' });
  await page.fill('#sheet [name=amount]', '2.500,00');
  await page.fill('#sheet [name=due_date]', CUR + '-05');
  await page.check('#sheet [name=recurring]');
  await page.click('#sheet button[type=submit]'); await sheetDone(page);
  await page.waitForSelector('#fin-body .fin-row:has-text("Aluguel do galpão")');
  assert.equal(await page.locator('#fin-body .fin-row:has-text("Aluguel do galpão")').count(), 2, 'na lista do mês e nas despesas fixas');
  await page.click('#fin-body .list >> nth=0 >> .fin-row:has-text("Aluguel do galpão")');
  await page.waitForSelector('#sheet [data-x=pay]'); await page.click('#sheet [data-x=pay]');
  await page.click('#sheet button[type=submit]'); await sheetDone(page);
  await page.waitForSelector('#fin-body .fin-row:has-text("Aluguel do galpão") .tag:has-text("Paga")');
  assert.equal(DB.raw.prepare("SELECT amount_cents FROM fin_expenses WHERE paid_at IS NOT NULL").get().amount_cents, 250000);
  assert.ok(await noHScroll(page)); await shot(page, '07-despesas');
});

await step('Fluxo de caixa: meses, saldo e planilha; relatório do mês', async () => {
  await page.click('.fin-tabs a[href="#financeiro/caixa"]');
  await page.waitForSelector('#fin-body table.fin-flow tbody tr.cur');
  assert.match(await page.textContent('#fin-body tr.cur'), /R\$\s?60,00/);
  assert.equal(await page.getAttribute('#fin-body a[href="/api/fin/cashflow.csv"]', 'download'), '');
  await page.waitForSelector('#fin-body .fin-cols');
  assert.match(await page.textContent('#fin-body .fin-cols'), /Aluguel/);
  assert.ok(await noHScroll(page)); await shot(page, '08-caixa');
});

await step('Desktop (1280px): todas as abas sem rolagem lateral', async () => {
  const D = await context({ width: 1280, height: 860 }, adminCk);
  for (const t of ['', 'cobrancas', 'inadimplencia', 'pagamentos', 'despesas', 'caixa', 'planos']) {
    await D.page.goto(`https://tatame.test/#financeiro${t ? '/' + t : ''}`);
    await D.page.waitForSelector('#fin-body[aria-busy=false]');
    assert.ok(await noHScroll(D.page), 'rolagem lateral em ' + (t || 'visão geral'));
  }
  await shot(D.page, '09-desktop-planos');
  await D.ctx.close();
});

await step('Professor: sem atalho do financeiro, tela recusa e a ficha não tem a aba', async () => {
  const P = await context({ width: 360, height: 780 }, profCk);
  await P.page.goto('https://tatame.test/#ajustes'); await P.page.waitForSelector('h1:has-text("Ajustes")');
  assert.equal(await P.page.locator('a.fin-entry').count(), 0);
  await P.page.goto('https://tatame.test/#financeiro'); await P.page.waitForSelector('h1:has-text("Financeiro")');
  assert.match(await P.page.textContent('#main'), /Só o administrador/);
  await P.page.goto(`https://tatame.test/#aluno/${ANA}`); await P.page.waitForSelector('.tabs [data-id=graduacao]');
  assert.equal(await P.page.locator('.tabs [data-id=financeiro]').count(), 0);
  await P.ctx.close();
});

await step('nenhum erro de console ou página', async () => { assert.deepEqual(errors, []); });

await M.ctx.close(); await browser.close();
console.log('\nE2E FINANCEIRO OK · capturas em ' + SHOTS);
