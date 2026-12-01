// E2E da tipografia (web/fonts/fonts.css), no Chrome real, no app da equipe (/) e no Portal (/aluno/), Desktop 1280px e Mobile 390px:
//   - Cy Grotesk Grand Light (300) nos títulos/números grandes e Plus Jakarta Sans no texto, carregadas (document.fonts), sem
//     nenhuma requisição a outro domínio (nada de Google Fonts) e com a CSP fechada em 'self' para fontes;
//   - os arquivos .woff2 existem (assinatura wOF2), estão no pré-cache dos dois Service Workers e o Portal deixa o SW servir /fonts/;
//   - a barra inferior do Portal (8 abas da Família, 320–390px) não corta nenhum rótulo.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_fontes.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const read = p => fs.readFileSync(path.join(WEB, p), 'utf8');

// ---------- arquivos, pré-cache e CSP (sem navegador) ----------
const FONT_FILES = ['cy-grotesk-grand-dark.otf', 'archivo-latin.woff2', 'plus-jakarta-sans-latin.woff2', 'plus-jakarta-sans-latin-ext.woff2'];
for (const f of FONT_FILES) {
  const b = fs.readFileSync(path.join(WEB, 'fonts', f));
  const sig = b.subarray(0, 4).toString('latin1');
  if (f.endsWith('.woff2')) assert.equal(sig, 'wOF2', f + ' não é um woff2');
  else assert.equal(sig, 'OTTO', f + ' não é um otf válido');
  assert.ok(b.length > 10000, f + ' pequeno demais');
}
const css = read('fonts/fonts.css');
assert.match(css, /font-family: 'Cy Grotesk Grand'[^}]*font-weight: 700 800[^}]*font-display: swap[^}]*cy-grotesk-grand-dark\.otf/, '@font-face da Cy Grotesk Grand Dark');
assert.match(css, /font-family: 'Plus Jakarta Sans'/); assert.doesNotMatch(css, /https?:\/\//, 'fonts.css não aponta para domínio externo');
for (const sw of ['sw.js', 'aluno/sw.js']) {
  const shell = JSON.parse(read(sw).match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));
  for (const f of ['/fonts/fonts.css', ...FONT_FILES.map(x => '/fonts/' + x)]) assert.ok(shell.includes(f), `${sw}: ${f} no pré-cache`);
}
assert.match(read('aluno/sw.js'), /url\.pathname\.startsWith\('\/fonts\/'\)/, 'o SW do Portal atende /fonts/');
for (const h of ['index.html', 'aluno/index.html']) { const html = read(h); assert.match(html, /href="\/fonts\/fonts\.css"/, h + ' carrega fonts.css'); assert.match(html, /rel="preload"[^>]*cy-grotesk-grand-dark\.otf/, h + ' pré-carrega a Cy Grotesk Dark'); assert.doesNotMatch(html, /fonts\.(googleapis|gstatic)\.com/, h + ' sem Google Fonts'); }
for (const f of fs.readdirSync(WEB).filter(x => /\.(css|html)$/.test(x))) assert.doesNotMatch(read(f), /fonts\.(googleapis|gstatic)\.com/, f + ' sem Google Fonts');
const csp = read('_worker.js').match(/'content-security-policy': "([^"]+)"/)[1];
assert.match(csp, /font-src 'self'(;|$)/); assert.doesNotMatch(csp, /googleapis|gstatic/, 'CSP sem domínios de fonte externos');
console.log('ok   arquivos .woff2, @font-face, pré-cache dos dois Service Workers e CSP fechada');

// ---------- Chrome ----------
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.otf': 'font/otf' };
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); if (!r.ok && method !== 'GET') throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
const mk = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).j.student.id;
const TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07');
for (const sid of [TEO, LU]) await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'guardian', email: 'mae@p.test', student_id: sid, name: 'Mãe dos Dois' }).then(async r => { if (r.j.token) await call('', 'POST', '/api/invites/public/consume', { token: r.j.token, password: 'senha-da-mae-1', name: 'Mãe dos Dois' }); });

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const external = [], errors = [];
async function page(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: 'block', ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') { external.push(u.host); return route.fulfill({ status: 200, contentType: 'text/css', body: '' }); }
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); return { ctx, p };
}
const fontsOf = async p => p.evaluate(async () => { await document.fonts.ready; const loaded = [...document.fonts].filter(f => f.status === 'loaded').map(f => `${f.family}:${f.weight}`);
  const t = document.querySelector('.top h1, .view-head h1, .hero-title'), b = getComputedStyle(document.body);
  return { loaded, titulo: t && { fam: getComputedStyle(t).fontFamily, w: getComputedStyle(t).fontWeight }, corpo: b.fontFamily, cy: document.fonts.check('700 20px "Cy Grotesk Grand"'), jk: document.fonts.check('500 14px "Plus Jakarta Sans"'), hs: document.documentElement.scrollWidth > innerWidth + 1 }; });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };

for (const WID of [1280, 390]) {
  await step(`app da equipe (${WID}px): Cy Grotesk Grand Light nos títulos, Plus Jakarta Sans no texto, fontes carregadas`, async () => {
    const { ctx, p } = await page(WID);
    await p.goto('https://tatame.test/'); await p.waitForSelector('#auth [name=email]');
    const login = await fontsOf(p); assert.ok(login.loaded.some(x => x.startsWith('Plus Jakarta Sans')), 'login: Plus Jakarta Sans carregada');
    await p.fill('#auth [name=email]', 'admin@x.test'); await p.fill('#auth [name=password]', 'cordafina-71'); await p.click('#auth button[type=submit]');
    await p.waitForSelector('.nav a[data-tab=painel]'); await p.waitForSelector('.top h1');
    const i = await fontsOf(p);
    assert.ok(i.loaded.some(x => x.startsWith('Cy Grotesk Grand:')) && i.loaded.some(x => x.startsWith('Plus Jakarta Sans')), `faces carregadas (${i.loaded})`);
    assert.ok(/^"?Cy Grotesk Grand/.test(i.titulo.fam) && Number(i.titulo.w) >= 700, `título (${JSON.stringify(i.titulo)})`);
    assert.ok(/^"?Plus Jakarta Sans/.test(i.corpo), `corpo (${i.corpo})`); assert.ok(i.cy && i.jk && !i.hs);
    await ctx.close();
  });
  await step(`Portal (${WID}px): Cy Grotesk Grand Light nos títulos, Plus Jakarta Sans no texto, fontes carregadas`, async () => {
    const { ctx, p } = await page(WID);
    await p.goto('https://tatame.test/aluno/'); await p.waitForSelector('#f-login [name=email]');
    await p.fill('#f-login [name=email]', 'mae@p.test'); await p.fill('#f-login [name=password]', 'senha-da-mae-1'); await p.click('#f-login button[type=submit]');
    await p.waitForSelector('#root .app .view-head h1, #root .app h1'); await p.waitForTimeout(600);
    const i = await fontsOf(p);
    assert.ok(i.loaded.some(x => x.startsWith('Cy Grotesk Grand:')) && i.loaded.some(x => x.startsWith('Plus Jakarta Sans')), `faces carregadas (${i.loaded})`);
    assert.ok(/^"?Cy Grotesk Grand/.test(i.titulo.fam) && Number(i.titulo.w) >= 700, `título (${JSON.stringify(i.titulo)})`);
    assert.ok(/^"?Plus Jakarta Sans/.test(i.corpo) && i.cy && i.jk && !i.hs);
    await ctx.close();
  });
}
await step('Portal da Família: barra inferior com 8 abas sem rótulo cortado (320, 360 e 390px)', async () => {
  for (const WID of [320, 360, 390]) {
    const { ctx, p } = await page(WID);
    await p.goto('https://tatame.test/aluno/'); await p.waitForSelector('#f-login [name=email]');
    await p.fill('#f-login [name=email]', 'mae@p.test'); await p.fill('#f-login [name=password]', 'senha-da-mae-1'); await p.click('#f-login button[type=submit]');
    await p.waitForSelector('.nav.many a span'); await p.waitForTimeout(500);
    const cut = await p.$$eval('.nav a span', s => s.filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.textContent));
    assert.equal((await p.$$('.nav a span')).length, 8, `${WID}px: 8 abas`); assert.deepEqual(cut, [], `${WID}px: rótulos cortados`);
    await ctx.close();
  }
});
await step('nenhuma requisição a outro domínio (sem Google Fonts nem CDN) e nenhum erro de JavaScript', async () => { assert.deepEqual([...new Set(external)], []); assert.deepEqual(errors, []); });
await browser.close();
console.log('\nE2E FONTES OK');
