// PWA (entrega 1) no navegador, em tela de celular. Servidor HTTP local de verdade em 127.0.0.1 (service worker exige
// https ou localhost, e não passa pelo interceptador do Playwright). Banco em memória (d1shim), nada remoto.
//   TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/pwa_browser.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { pagesPath, redirect308 } from './pages_urls.mjs';

if (!process.env.TATAME_CHROME) { console.error('Defina TATAME_CHROME.'); process.exit(2); }
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-pwa-shots'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// Atualização do app: com swVersion definido, o /sw.js sai com outra VERSION (uma "nova versão" publicada).
const CUR = fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8').match(/const VERSION = '([^']+)'/)[1];
const NEXT = CUR.replace(/\d+$/, n => String(Number(n) + 1));
let swVersion = null;
// Arquivos servidos como no Cloudflare Pages: /offline.html e /index.html respondem 308 (ver tests/pages_urls.mjs).
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url);
  const pp = pagesPath(u.pathname, p => fs.existsSync(path.join(WEB, p)));
  if (pp.redirect) return redirect308(pp.redirect, u.search);
  const f = path.join(WEB, pp.file);
  if (!(fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js'))) return new Response('nf', { status: 404 });
  let body = fs.readFileSync(f); if (u.pathname === '/sw.js' && swVersion) body = body.toString().replace(CUR, swVersion);
  return new Response(body, { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' } }); } } };

let apiHits = 0;
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  if (req.url.startsWith('/api/')) apiHits++;
  const r = await W.fetch(new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
  // Cookie Secure em http://127.0.0.1 não é aceito pelo Chrome; o teste é da experiência de app, não da sessão.
  const sc = r.headers.getSetCookie().map(c => c.replace(/;\s*Secure/i, '')); if (sc.length) h['set-cookie'] = sc;
  res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME });
// iPhone 13/14: 390x844, toque.
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|status of 40[019]/.test(m.text())) errors.push('console: ' + m.text()); });
const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 3).join(' | ')); await shot('fail-' + name.replace(/\W+/g, '_')).catch(() => {}); } };
const noHScroll = async () => { const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]); assert.ok(sw <= cw, `rolagem lateral: ${sw} > ${cw}`); };

await step('primeiro acesso no celular', async () => {
  await page.goto(BASE + '/');
  await page.waitForSelector('text=Primeiro acesso');
  await noHScroll();
  await page.fill('[name=setup_code]', SETUP.toLowerCase()); await page.fill('[name=academy_name]', 'Academia Exemplo BJJ');
  await page.fill('[name=name]', 'Prof. Carlos'); await page.fill('[name=email]', 'carlos@exemplo.com'); await page.fill('[name=password]', 'kimono-azul-26');
  await page.click('button[type=submit]');
  await page.waitForSelector('#main h1:has-text("Academia Exemplo BJJ")');
  await shot('01-painel');
});

await step('manifest válido e ligado à página', async () => {
  const href = await page.getAttribute('link[rel=manifest]', 'href');
  const r = await page.request.get(BASE + href); assert.equal(r.status(), 200);
  assert.match(r.headers()['content-type'], /manifest\+json/);
  const m = await r.json(); assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.equal((await page.request.get(BASE + i.src)).status(), 200, i.src);
});

await step('service worker ativo e controlando a página', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForSelector('#main h1');
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'página sem controlador');
});

await step('cache só tem arquivos do app, nunca /api/', async () => {
  await page.goto(BASE + '/#alunos'); await page.waitForSelector('#main h1:has-text("Alunos")');
  const keys = await page.evaluate(async () => { const out = []; for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(new URL(r.url).pathname); return out; });
  assert.ok(keys.includes('/app.js') && keys.includes('/offline.html'), 'shell não está no cache: ' + keys.join(','));
  assert.ok(!keys.some(k => k.startsWith('/api/')), 'API no cache: ' + keys.filter(k => k.startsWith('/api/')).join(','));
});

await step('API continua indo ao servidor com o service worker ativo', async () => {
  const before = apiHits; await page.reload(); await page.waitForSelector('#main h1');
  assert.ok(apiHits > before, 'nenhuma chamada /api/ chegou ao servidor');
});

// Cabeçalho no celular: o título ocupa a largura e nada fica por cima dele (o Diário já teve o título espremido até
// largura zero, com as letras sobre o texto de explicação).
const headerOk = async tab => {
  const m = await page.evaluate(() => {
    const top = document.querySelector('#main .top'), h = top && top.querySelector('h1'); if (!h) return null;
    const R = e => e.getBoundingClientRect(), hr = R(h);
    const over = [...top.querySelectorAll(':scope > *, :scope > div:first-child > *')].filter(e => e !== h && !e.contains(h) && R(e).width > 0)
      .filter(e => { const x = R(e); return !(x.right <= hr.left + 1 || x.left >= hr.right - 1 || x.bottom <= hr.top + 1 || x.top >= hr.bottom - 1); });
    return { w: Math.round(hr.width), lines: Math.round(hr.height / parseFloat(getComputedStyle(h).lineHeight)), over: over.map(e => e.tagName + '.' + e.className) };
  });
  if (m) assert.ok(m.w >= 100 && m.lines <= 2 && !m.over.length, `cabeçalho de ${tab}: título com ${m.w}px em ${m.lines} linhas; por cima dele: ${m.over}`);
};
for (const [tab, title, viaMore] of [['painel', 'Academia Exemplo BJJ', false], ['alunos', 'Alunos', false], ['checkin', 'Check-in', false], ['aulas', 'Agenda', false], ['diario', 'Diário de aulas', false], ['tecnicas', 'Técnicas', true], ['ajustes', null, true]]) {
  await step(`tela ${tab}: barra inferior, cabeçalho legível, sem rolagem lateral`, async () => {
    if (viaMore) {   // Técnicas e Ajustes ficam no "Mais" no celular
      await page.click('.nav button.nav-more');
      await page.click(`#more-menu a[href="#${tab}"]`);
      await page.waitForFunction(() => document.querySelector('.nav button.nav-more')?.classList.contains('on'));
    } else {
      await page.click(`.nav a[data-tab=${tab}]`);
      await page.waitForFunction(t => document.querySelector(`.nav a[data-tab=${t}]`)?.classList.contains('on'), tab);
    }
    if (title) await page.waitForSelector(`#main h1:has-text("${title}")`);
    const nav = await page.locator('.nav').boundingBox();
    assert.ok(nav && Math.round(nav.y + nav.height) === 844 && nav.width === 390, 'barra inferior fora do lugar: ' + JSON.stringify(nav));
    await headerOk(tab);
    if (tab === 'painel') {   // o nome da aula de hoje não pode passar da coluna (palavra longa sem quebra era cortada no celular)
      const w = await page.evaluate(() => { const h = document.querySelector('.today h2'); return h ? [h.scrollWidth, h.clientWidth] : null; });
      if (w) assert.ok(w[0] <= w[1] + 1, 'título da aula de hoje estoura a coluna: ' + w);
    }
    if (tab === 'ajustes') {   // atalhos de Estoque e Graduação: cartões, não links sublinhados
      const deco = await page.$$eval('#main a.card', as => as.map(a => getComputedStyle(a).textDecorationLine + '|' + getComputedStyle(a.querySelector('b') || a).textDecorationLine));
      assert.ok(deco.length >= 2 && deco.every(d => !/underline/.test(d)), 'atalho em Ajustes sublinhado: ' + deco);
    }
    await noHScroll(); await shot('tela-' + tab);
  });
}

await step('Estoque (administrador): duas ações com texto vão para baixo do título', async () => {
  await page.goto(BASE + '/#estoque'); await page.waitForSelector('#main h1:has-text("Produtos e estoque")');
  await page.waitForSelector('[data-act=stk-prod-new]');
  await headerOk('estoque'); await noHScroll(); await shot('tela-estoque');
});

await step('campos com 16px no celular (sem zoom do iPhone ao focar)', async () => {
  await page.click('.nav a[data-tab=alunos]'); await page.waitForSelector('#main input');
  const fs_ = await page.$$eval('#main input, #main select', els => els.map(e => parseFloat(getComputedStyle(e).fontSize)));
  assert.ok(fs_.length && fs_.every(s => s >= 16), 'fontes: ' + fs_.join(','));
});

await step('convite de instalação (Android/Chrome) e instalação aceita', async () => {
  await page.evaluate(() => { try { localStorage.removeItem('tatame.pwa.install-dismissed'); } catch {} });
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  await page.waitForSelector('.pwa-install.on', { timeout: 8000 });
  assert.ok(await page.evaluate(() => window.TatamePWA.canInstall()));
  const bar = await page.locator('.pwa-install').boundingBox(), nav = await page.locator('.nav').boundingBox();
  assert.ok(bar.y + bar.height <= nav.y, 'convite cobre a barra inferior');
  await noHScroll(); await shot('convite-instalar');
  await page.click('.pwa-install button:has-text("Instalar")');
  assert.ok(await page.evaluate(() => window.__prompted), 'prompt nativo não foi chamado');
  await page.waitForSelector('.pwa-install', { state: 'detached' });
});

await step('Agenda: com o formulário "Nova aula" aberto o convite não aparece; volta ao fechar', async () => {
  await page.click('.nav a[data-tab=aulas]'); await page.waitForSelector('#main h1:has-text("Agenda")');
  await page.click('[data-act=ag-new]'); await page.waitForSelector('.sheet');
  await noHScroll();
  await page.evaluate(() => { localStorage.removeItem('tatame.pwa.install-dismissed'); const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
  await page.waitForSelector('.pwa-install', { state: 'attached', timeout: 8000 });
  assert.ok(!(await page.locator('.pwa-install').isVisible()), 'convite sobre o formulário');
  await page.click('.sheet-head button'); await page.waitForSelector('.sheet-wrap', { state: 'detached' });
  assert.ok(await page.locator('.pwa-install').isVisible(), 'convite não voltou');
  await page.click('.pwa-install button:has-text("Agora não")');
});

await step('"Agora não" guarda a recusa por 30 dias', async () => {
  await page.evaluate(() => { localStorage.removeItem('tatame.pwa.install-dismissed'); const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
  await page.waitForSelector('.pwa-install.on', { timeout: 8000 });
  await page.click('.pwa-install button:has-text("Agora não")');
  await page.reload(); await page.waitForSelector('#main h1');
  await page.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
  await page.waitForTimeout(5000);
  assert.equal(await page.locator('.pwa-install').count(), 0, 'convite voltou depois de recusado');
});

await step('sem conexão: aviso no app e página offline na navegação', async () => {
  await ctx.setOffline(true);
  await page.waitForSelector('.pwa-offline.on'); await shot('aviso-offline');
  await page.goto(BASE + '/qualquer-tela').catch(() => {});
  await page.waitForSelector('main.pwa-offline h1:has-text("Sem conexão")'); await noHScroll(); await shot('pagina-offline');
  await ctx.setOffline(false);
  await page.click('main.pwa-offline a'); await page.waitForSelector('#main h1');
  assert.equal(await page.locator('.pwa-bar.pwa-offline').count(), 0, 'aviso offline ficou na tela');
});

await step('celular deitado (844x390): sem rolagem lateral', async () => {
  await page.setViewportSize({ width: 844, height: 390 }); await page.click('.nav a[data-tab=painel]'); await page.waitForTimeout(300);
  await noHScroll(); await shot('deitado');
  await page.setViewportSize({ width: 390, height: 844 });
});

await step(`atualização (${CUR} → ${NEXT}): "Atualizar" recarrega uma vez, o cache antigo sai e a navegação continua, com Interessados`, async () => {
  await page.click('.nav a[data-tab=alunos]'); await page.waitForSelector('#stu-list');
  swVersion = NEXT;
  await page.evaluate(() => navigator.serviceWorker.getRegistration('/').then(r => r.update()));
  await page.waitForSelector('.pwa-update.on', { timeout: 10000 }); await page.waitForTimeout(400); await shot('aviso-atualizacao');
  let loads = 0; const onLoad = () => { loads++; }; page.on('load', onLoad);
  await page.click('.pwa-update button:has-text("Atualizar")'); await page.waitForSelector('#main h1'); await page.waitForTimeout(2500);
  page.off('load', onLoad);
  assert.equal(loads, 1, 'recargas: ' + loads);
  const keys = await page.evaluate(() => caches.keys());
  assert.ok(keys.includes(NEXT) && !keys.includes(CUR), 'caches depois da atualização: ' + keys.join(','));
  const cached = await page.evaluate(async v => (await (await caches.open(v)).keys()).map(r => new URL(r.url).pathname), NEXT);
  for (const f of ['/crm.js', '/crm.css', '/app.js', '/agenda.js']) assert.ok(cached.includes(f), f + ' fora do pré-cache da versão nova');
  await page.click('.nav a[data-tab=alunos]'); await page.waitForSelector('#stu-list');
  await page.click('[data-act=alunos-tab][data-id=interessados]');
  await page.waitForSelector('#crm-results[aria-busy="false"] .card.empty b:has-text("Nenhum interessado em aberto")');
  await noHScroll();
  const fs_ = await page.$$eval('#main input, #main select', els => els.map(e => parseFloat(getComputedStyle(e).fontSize)));
  assert.ok(fs_.length === 4 && fs_.every(s => s >= 16), 'busca e filtros dos interessados: ' + fs_.join(','));
  await page.waitForTimeout(600); await shot('interessados-depois-da-atualizacao');   // depois da animação de entrada da tela
  await page.click('[data-act=alunos-tab][data-id=acompanhamento]'); await page.waitForSelector('#crm-tk-results[aria-busy=false] .crm-tk-empty');
  await page.click('.nav a[data-tab=aulas]'); await page.waitForSelector('#main h1:has-text("Agenda")');
});

await step('nenhum erro de JavaScript ou de CSP no console', async () => { assert.deepEqual(errors, []); });

await browser.close(); server.close();
console.log(`\nprints em ${SHOTS}`);
if (fails) { console.log(`\n${fails} FALHA(S)`); process.exit(1); }
console.log('\nPWA NO NAVEGADOR OK');
