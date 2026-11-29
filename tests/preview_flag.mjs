// Faixa de PREVIEW (web/pwa.js e web/aluno/pwa-aluno.js), no Chrome: aparece só em preview.tatame.com.br e no *.pages.dev do
// projeto tatame-preview (equipe e Portal), mostra o commit de /preview-version.json quando existe, não captura toques e não
// cria rolagem horizontal. Em produção, staging, no domínio principal e em endereços parecidos: nenhuma faixa e nenhuma
// requisição a /preview-version.json. Banco em memória; os hosts são interceptados (nenhum acesso à rede).
//   TATAME_CHROME=<chrome.exe> node tests/preview_flag.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const W = (await import('../web/_worker.js')).default;
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql'));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
let fails = 0; const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function open(url, { version = null, width = 390 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', ...(width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  let versionHits = 0;
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (!/^https:$/.test(u.protocol) || /fonts\.(googleapis|gstatic)\.com$/.test(u.host)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (u.pathname === '/preview-version.json') { versionHits++; return version ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(version) }) : route.fulfill({ status: 404, body: 'nf' }); }
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; });
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(url + ' pageerror: ' + e.message));
  await page.goto(url); await page.waitForLoadState('networkidle');
  return { ctx, page, hits: () => versionHits };
}
const flagText = page => page.evaluate(() => { const f = document.querySelector('.preview-flag'); return f ? f.textContent : null; });

for (const url of ['https://preview.tatame.com.br/', 'https://preview.tatame.com.br/aluno/', 'https://tatame-preview.pages.dev/', 'https://a1b2c3d4.tatame-preview.pages.dev/aluno/']) {
  const { ctx, page } = await open(url, { version: { commit: '7cb656b21188f42b1c8f345db01fc810e74dc4ac' } });
  await page.waitForFunction(() => /7cb656b/.test(document.querySelector('.preview-flag')?.textContent || ''));
  const t = await flagText(page);
  const geo = await page.evaluate(() => { const f = document.querySelector('.preview-flag'), r = f.getBoundingClientRect(), s = getComputedStyle(f);
    return { pe: s.pointerEvents, pos: s.position, fits: r.left >= 0 && r.right <= innerWidth, hscroll: document.documentElement.scrollWidth > innerWidth, cls: document.documentElement.classList.contains('is-preview') }; });
  ok(t === 'PREVIEW · dados fictícios · 7cb656b' && geo.pos === 'fixed' && geo.pe === 'none' && geo.fits && !geo.hscroll && geo.cls, `${url}: faixa PREVIEW com o commit, fixa, sem capturar toques e sem rolagem horizontal`);
  await ctx.close();
}
{ const { ctx, page } = await open('https://preview.tatame.com.br/');
  await page.waitForSelector('.preview-flag');
  ok(await flagText(page) === 'PREVIEW · dados fictícios', 'sem /preview-version.json (404): faixa sem commit, sem erro');
  ok(await page.evaluate(() => { const f = document.querySelector('.preview-flag').getBoundingClientRect(); const el = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2); return !!el && !el.classList.contains('preview-flag'); }),
    'o toque no ponto da faixa chega ao que está embaixo (pointer-events: none)');
  await ctx.close(); }
{ const { ctx, page } = await open('https://preview.tatame.com.br/', { version: { commit: '<img src=x onerror=alert(1)>' } });
  await page.waitForSelector('.preview-flag'); await page.waitForTimeout(300);
  ok(await flagText(page) === 'PREVIEW · dados fictícios' && await page.locator('.preview-flag img').count() === 0, 'commit fora do formato (hex) é ignorado; nada de HTML injetado');
  await ctx.close(); }
for (const url of ['https://tatame-2rx.pages.dev/', 'https://tatame-2rx.pages.dev/aluno/', 'https://tatame-staging.pages.dev/', 'https://tatame.com.br/', 'https://www.tatame.com.br/aluno/',
  'https://preview.tatame.com.br.exemplo.com/', 'https://previewtatame.com.br/', 'https://tatame-preview.pages.dev.exemplo.com/']) {
  const { ctx, page, hits } = await open(url, { version: { commit: 'abcdef1' } });
  await page.waitForTimeout(300);
  ok(await flagText(page) === null && hits() === 0 && !(await page.evaluate(() => document.documentElement.classList.contains('is-preview'))), `${url}: nenhuma faixa e nenhuma consulta a /preview-version.json`);
  await ctx.close();
}
ok(errors.length === 0, 'nenhum erro de JavaScript' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log(fails ? `\n${fails} FALHA(S) NA FAIXA DE PREVIEW` : '\nFAIXA DE PREVIEW OK');
process.exit(fails ? 1 : 0);
