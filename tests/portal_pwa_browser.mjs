// Portal do Aluno como PWA (P9) no navegador, em tela de celular. Servidor HTTP real em 127.0.0.1 (service worker exige
// https ou localhost e não passa pelo interceptador do Playwright). Banco em memória (d1shim), nada remoto.
//   TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/portal_pwa_browser.mjs
// Prints em %TEMP%\tatame-portal-pwa-shots.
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
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

if (!process.env.TATAME_CHROME) { console.error('Defina TATAME_CHROME.'); process.exit(2); }
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-portal-pwa-shots'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let alunoSwVersion = null;   // simula um deploy novo do portal
const CUR = fs.readFileSync(path.join(WEB, 'aluno/sw.js'), 'utf8').match(/const VERSION = '([^']+)'/)[1];
const NEXT = CUR.replace(/\d+$/, n => String(Number(n) + 1)), NEXT2 = CUR.replace(/\d+$/, n => String(Number(n) + 2));
const env = { DB, ASSETS: { fetch: async req => {
  // Como o Cloudflare Pages: /aluno/offline.html e /aluno/index.html respondem 308 (ver tests/pages_urls.mjs).
  const u = new URL(req.url); const pp = pagesPath(u.pathname, q => fs.existsSync(path.join(WEB, q)));
  if (pp.redirect) return redirect308(pp.redirect, u.search);
  const p = pp.file;
  const f = path.join(WEB, p);
  if (!fs.existsSync(f) || !fs.statSync(f).isFile() || f.endsWith('_worker.js')) return new Response(fs.readFileSync(path.join(WEB, 'index.html')), { headers: { 'content-type': TYPES['.html'] } }); // como o Pages (SPA)
  let body = fs.readFileSync(f); if (p === '/aluno/sw.js' && alunoSwVersion) body = body.toString().replace(CUR, alunoSwVersion);
  return new Response(body, { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' } });
} } };

const hits = [], posts = [];
const server = http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  hits.push(req.url); if (req.method !== 'GET') posts.push(req.method + ' ' + req.url);
  const r = await W.fetch(new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
  const sc = r.headers.getSetCookie().map(c => c.replace(/;\s*Secure/i, '')); if (sc.length) h['set-cookie'] = sc;   // http local
  res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// ---------- dados: academia, aluna adulta com convite ----------
let staffCookie = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request(BASE + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCookie }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = r.headers.getSetCookie(); if (sc.length) staffCookie = sc.map(c => c.split(';')[0]).join('; ');
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};
await api('POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Prof. Rui', email: 'rui@x.test', password: 'cordafina-71', setup_code: SETUP });
const NAME = 'Ana Beatriz Souza';
const sid = (await api('POST', '/api/students', { name: NAME, birth_date: '1995-03-10', start_date: '2024-01-01' })).student.id;
const code = (await api('POST', `/api/students/${sid}/portal/invite`, { kind: 'student', email: 'ana@x.test' })).issued.code;
// Check-in (tela do Chat 2, checkin-aluno): duas aulas de hoje com o check-in aberto agora (horário de São Paulo). Perto da
// meia-noite não dá para abrir uma aula: os passos que pedem check-in de verdade ficam marcados como pendentes.
const SP = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
const TODAY = `${SP.year}-${SP.month}-${SP.day}`, NOW_MIN = +SP.hour * 60 + +SP.minute, WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(SP.weekday);
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const CHECKIN_OPEN = NOW_MIN <= 23 * 60 + 40;
if (CHECKIN_OPEN) for (const name of ['Treino da manhã', 'Treino livre']) {
  const st = Math.max(0, NOW_MIN - 10), en = Math.min(23 * 60 + 59, NOW_MIN + 50);
  const c = await api('POST', '/api/classes', { name, weekday: WD, start_time: hm(st), end_time: hm(en), level: 'todos' });
  const id = c.id || (c.class && c.class.id) || DB.raw.prepare('SELECT id FROM classes WHERE name = ?').get(name).id;
  DB.raw.prepare('UPDATE classes SET created_at = ? WHERE id = ?').run(TODAY + 'T03:00:00.000Z', id);
}
const pend = [];
// Aula com nome longo em outro dia da semana: na Agenda do Portal ele fica numa linha só (com reticências) e já alargou a
// página inteira no celular (627px numa tela de 390px). A navegação abaixo confere que não há rolagem lateral.
await api('POST', '/api/classes', { name: 'Treino livre e revisão de técnicas de guarda (demonstração)', weekday: (WD + 1) % 7, start_time: '20:00', end_time: '21:30', level: 'todos' });

const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME });
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const newCtx = (o = {}) => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, ...o });
const errors = [];
const watch = page => {
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  // Falhas de rede esperadas nos passos sem conexão (inclusive as tentativas da tela offline, que passam pelo SW e
  // terminam em ERR_FAILED) não são erro de JavaScript nem de CSP.
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|status of 40[019]|ERR_INTERNET_DISCONNECTED|^Failed to load resource: net::ERR_FAILED$/.test(m.text())) errors.push('console: ' + m.text()); });
};
let fails = 0, page;
const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 3).join(' | ')); await shot('fail-' + name.replace(/\W+/g, '_')).catch(() => {}); } };
const noHScroll = async () => { const [a, b] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]); assert.ok(a <= b, `rolagem lateral: ${a} > ${b}`); };
const cacheKeys = () => page.evaluate(async () => { const o = {}; for (const n of await caches.keys()) o[n] = (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname); return o; });
const fakeInstallPrompt = () => page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.__prompted = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });

// ======================= Android/Chrome =======================
const ctx = await newCtx(); page = await ctx.newPage(); watch(page);

await step('ativação e entrada no portal (/aluno/) no celular', async () => {
  const r = await page.request.post(BASE + '/api/portal/activate', { headers: { 'x-tatame': '1' }, data: { email: 'ana@x.test', code, password: 'kimono-preto-26', password_confirm: 'kimono-preto-26' } });
  assert.equal(r.status(), 200, await r.text());
  await page.goto(BASE + '/aluno/'); await page.waitForSelector('#root .app'); await noHScroll(); await shot('01-portal-inicio');
});

await step('/aluno sem barra redireciona para /aluno/', async () => {
  const r = await page.request.get(BASE + '/aluno', { maxRedirects: 0 }); assert.equal(r.status(), 308); assert.equal(r.headers().location, '/aluno/');
});

await step('manifest próprio do portal ligado à página (e não o da equipe)', async () => {
  const hrefs = await page.$$eval('link[rel=manifest]', ls => ls.map(l => l.getAttribute('href')));
  assert.deepEqual(hrefs, ['/aluno/manifest.webmanifest']);
  const r = await page.request.get(BASE + hrefs[0]); assert.match(r.headers()['content-type'], /manifest\+json/);
  const m = await r.json(); assert.equal(m.scope, '/aluno/'); assert.equal(m.short_name, 'Tatame Aluno');
  for (const i of m.icons) assert.equal((await page.request.get(BASE + i.src)).status(), 200, i.src);
});

await step('service worker do portal controla /aluno/ com escopo próprio', async () => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); await page.waitForSelector('#root .app');
  const c = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL || '');
  assert.ok(c.endsWith('/aluno/sw.js'), 'controlador: ' + c);
});

await step('separação: app da equipe usa /sw.js; portal continua com /aluno/sw.js', async () => {
  await page.goto(BASE + '/'); await page.waitForSelector('text=Entrar', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => navigator.serviceWorker.ready);
  const regs = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => new URL(r.scope).pathname).sort());
  assert.deepEqual(regs, ['/', '/aluno/']);
  await page.goto(BASE + '/aluno/'); await page.waitForSelector('#root .app');
  assert.ok((await page.evaluate(() => navigator.serviceWorker.controller.scriptURL)).endsWith('/aluno/sw.js'));
});

for (const [tab, title] of [['checkin', 'Check-in'], ['agenda', 'Agenda'], ['diario', null], ['presenca', null], ['progresso', null], ['perfil', null], ['inicio', null]]) {
  await step(`navegação do portal: ${tab}, barra inferior e sem rolagem lateral`, async () => {
    const before = hits.length;
    await page.click(`.nav a[href="#/${tab}"]`);
    await page.waitForSelector(`.nav a[href="#/${tab}"][aria-current=page]`);
    await page.waitForFunction(() => !document.querySelector('#view-body .skeleton'), null, { timeout: 8000 });
    if (title) await page.waitForSelector(`#main h1:has-text("${title}")`);
    const nav = await page.locator('.nav').boundingBox(); assert.ok(nav && Math.round(nav.y + nav.height) === 844, 'barra inferior: ' + JSON.stringify(nav));
    if (tab !== 'inicio' && tab !== 'perfil') assert.ok(hits.slice(before).some(u => u.startsWith('/api/portal/')), 'dados não vieram do servidor');
    await noHScroll(); await shot('tela-' + tab);
  });
}

await step('nenhuma resposta de /api/ e nenhum dado do aluno no cache', async () => {
  const k = await cacheKeys(); const all = Object.values(k).flat();
  assert.ok(!all.some(u => u.startsWith('/api/')), 'API no cache: ' + all.join());
  const shell = ['/fonts/fonts.css', '/fonts/cy-grotesk-grand-light.woff2', '/fonts/archivo-latin.woff2', '/fonts/plus-jakarta-sans-latin.woff2', '/fonts/plus-jakarta-sans-latin-ext.woff2', '/aluno/offline.html', '/aluno/portal.css', '/aluno/pwa-aluno.css', '/aluno/pwa-aluno.js', '/aluno/manifest.webmanifest', '/aluno/icons/icon-192.png', '/aluno/icons/apple-touch-icon.png'];
  assert.deepEqual([...(k[CUR] || [])].sort(), [...shell].sort(), 'cache do portal além da tela offline: ' + k[CUR]);
  // nenhum corpo em cache contém o nome da aluna
  const leak = await page.evaluate(async n => { for (const c of await caches.keys()) for (const r of await (await caches.open(c)).keys()) { const t = await (await caches.match(r)).text().catch(() => ''); if (t.includes(n)) return r.url; } return ''; }, NAME);
  assert.equal(leak, '', 'dado pessoal no cache: ' + leak);
});

await step('convite de instalação (Android/Chrome) no visual do portal, acima da barra', async () => {
  await page.evaluate(() => { try { localStorage.removeItem('tatame.aluno.install-dismissed'); } catch {} });
  await fakeInstallPrompt();
  await page.waitForSelector('.pa-install.on', { timeout: 8000 }); await page.waitForTimeout(400);
  const card = await page.locator('.pa-install').boundingBox(), nav = await page.locator('.nav').boundingBox();
  assert.ok(card.y + card.height <= nav.y, 'convite cobre a barra');
  assert.ok(await page.evaluate(() => window.TatameAluno.canInstall()));
  await noHScroll(); await shot('02-convite-instalar-android');
  await page.click('.pa-install button:has-text("Instalar app")');
  assert.ok(await page.evaluate(() => window.__prompted), 'prompt nativo não chamado');
  await page.waitForSelector('.pa-install', { state: 'detached' });
});

await step('convite não aparece na tela de entrada (antes do login)', async () => {
  const c2 = await newCtx(); const p2 = await c2.newPage(); watch(p2);
  await p2.goto(BASE + '/aluno/'); await p2.waitForSelector('#root .auth');
  await p2.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
  await p2.waitForTimeout(4500);
  assert.equal(await p2.locator('.pa-install').count(), 0);
  await p2.screenshot({ path: path.join(SHOTS, '00-entrada.png') });
  await c2.close();
});

await step('"Agora não" vale 30 dias', async () => {
  await page.evaluate(() => localStorage.removeItem('tatame.aluno.install-dismissed'));
  await fakeInstallPrompt(); await page.waitForSelector('.pa-install.on', { timeout: 8000 });
  await page.click('.pa-install button:has-text("Agora não")');
  await page.reload(); await page.waitForSelector('#root .app'); await fakeInstallPrompt(); await page.waitForTimeout(4500);
  assert.equal(await page.locator('.pa-install').count(), 0);
});

await step('com o app já instalado (standalone) o convite não aparece', async () => {
  await page.evaluate(() => localStorage.removeItem('tatame.aluno.install-dismissed'));
  await page.evaluate(() => { Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }); });
  await fakeInstallPrompt(); await page.waitForTimeout(4500);
  assert.equal(await page.locator('.pa-install').count(), 0);
  await page.evaluate(() => { delete navigator.standalone; localStorage.setItem('tatame.aluno.install-dismissed', String(Date.now())); });
});

await step('atualização: aviso espera enquanto o aluno digita no Perfil; depois atualiza uma vez, sem laço', async () => {
  await page.click('.nav a[href="#/perfil"]'); await page.waitForSelector('#view-body form input[type=password]', { timeout: 8000 });
  await page.fill('#view-body form input[type=password] >> nth=0', 'digitando...');
  alunoSwVersion = NEXT;
  await page.evaluate(() => navigator.serviceWorker.getRegistration('/aluno/').then(r => r.update()));
  await page.waitForSelector('.pa-update', { state: 'attached', timeout: 10000 });
  assert.ok(!(await page.locator('.pa-update').isVisible()), 'aviso apareceu durante a digitação');
  await page.fill('#view-body form input[type=password] >> nth=0', ''); await page.locator('#view-body form input[type=password] >> nth=0').blur();
  await page.waitForSelector('.pa-update.on:not(.pa-wait)'); await page.waitForTimeout(400); await shot('03-aviso-atualizacao');
  let loads = 0; page.on('load', () => loads++);
  await page.click('.pa-update button:has-text("Atualizar")'); await page.waitForSelector('#root .app'); await page.waitForTimeout(2500);
  assert.equal(loads, 1, 'recargas: ' + loads);
  assert.ok((await page.evaluate(() => caches.keys())).includes(NEXT));
  assert.ok(!(await page.evaluate(() => caches.keys())).includes(CUR), 'cache antigo do portal ficou');
  assert.ok((await page.evaluate(() => caches.keys())).some(k => k.startsWith('tatame-pwa-')), 'SW do portal apagou o cache da equipe');
  alunoSwVersion = null;
});

await step('atualização durante um check-in de verdade: aviso espera a resposta do servidor; depois atualiza uma vez e volta ao Check-in, com a sessão', async () => {
  if (!CHECKIN_OPEN) { pend.push('check-in real (perto da meia-noite)'); return; }
  await page.click('.nav a[href="#/checkin"]'); await page.waitForSelector('.ci-hero.is-open .ci-ask', { timeout: 8000 });
  // pedido lento: o servidor só responde quando o teste liberar
  let release; const gate = new Promise(r => { release = r; });
  await page.route('**/api/portal/students/*/checkin', async r => { if (r.request().method() === 'POST') await gate; r.continue(); });
  await page.click('.ci-ask'); await page.waitForSelector('.ci-ask .spin');
  assert.equal(await page.locator('#view-body[aria-busy="true"]').count(), 1, 'tela sem aria-busy durante o pedido');
  alunoSwVersion = NEXT2;
  await page.evaluate(() => navigator.serviceWorker.getRegistration('/aluno/').then(r => r.update()));
  await page.waitForSelector('.pa-update', { state: 'attached', timeout: 10000 }); await page.waitForTimeout(400);
  assert.ok(!(await page.locator('.pa-update').isVisible()), 'aviso de atualização apareceu com o check-in em andamento');
  assert.equal(await page.locator('.ci-flash.ok').count(), 0, '"enviado" antes da resposta do servidor');
  release();
  await page.waitForSelector('.ci-flash.ok'); await page.unroute('**/api/portal/students/*/checkin');
  await page.waitForSelector('.pa-update.on:not(.pa-wait)', { timeout: 5000 });
  await shot('09-checkin-enviado-aviso-atualizacao');
  let loads = 0; page.on('load', () => loads++);
  await page.click('.pa-update button:has-text("Atualizar")'); await page.waitForSelector('#root .app'); await page.waitForTimeout(2500);
  assert.equal(loads, 1, 'recargas: ' + loads);
  assert.ok((await page.evaluate(() => caches.keys())).includes(NEXT2));
  assert.ok(page.url().endsWith('/aluno/#/checkin'), 'voltou para outro lugar: ' + page.url());
  await page.waitForSelector('.ci-hero.is-pending', { timeout: 8000 });   // sessão mantida e pedido visto pelo servidor
  assert.equal(posts.filter(p => /\/checkin$/.test(p)).length, 1, 'pedidos de check-in: ' + posts.join());
  alunoSwVersion = null;
});

await step('offline: tela própria do portal, sem dados do aluno e sem levar à equipe; volta sozinha', async () => {
  await page.goto(BASE + '/aluno/#/agenda'); await page.waitForSelector('#root .app');
  await ctx.setOffline(true);
  await page.reload().catch(() => {});   // só o hash mudaria: recarregar força a navegação de verdade
  await page.waitForSelector('main.pa-offline h1:has-text("sem conexão")');
  const text = await page.textContent('body');
  assert.ok(!text.includes(NAME) && !text.includes('Academia Leão'), 'dado privado na tela offline');
  assert.equal(await page.getAttribute('#pa-retry', 'href'), '/aluno/');
  await noHScroll(); await page.waitForTimeout(300); await shot('04-offline');
  // falha na tentativa: "Tentar de novo" e as tentativas automáticas (4 s, 8 s) não recarregam enquanto o portal não responde
  let loads = 0; const onLoad = () => loads++; page.on('load', onLoad);
  try {
    await page.click('#pa-retry');
    await page.waitForFunction(() => /Ainda sem conexão/.test(document.getElementById('pa-off-status').textContent), null, { timeout: 5000 });
    await page.waitForTimeout(9000);
    assert.equal(loads, 0, 'recarregou sem conexão (laço): ' + loads);
    assert.ok(await page.isVisible('main.pa-offline'), 'saiu da tela offline sem conexão');
  } finally { await ctx.setOffline(false); page.off('load', onLoad); }
  await page.waitForSelector('#root .app', { timeout: 20000 });
  assert.ok(page.url().endsWith('/aluno/#/agenda'), 'voltou para outro lugar: ' + page.url());
});

await step('sem conexão dentro do portal: faixa avisa, pedido falha de verdade (nada simulado nem na fila); avisa a volta', async () => {
  await page.goto(BASE + '/aluno/#/inicio'); await page.waitForSelector('#root .app');
  await ctx.setOffline(true);
  await page.waitForSelector('#pa-net.on.off', { timeout: 5000 });
  assert.match(await page.textContent('#pa-net'), /Sem conexão\. Nada é enviado/);
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('pa-net-off') && window.TatameAluno.isOnline() === false));
  const r = await page.evaluate(() => fetch('/api/portal/login', { method: 'POST', headers: { 'x-tatame': '1' } }).then(x => 'resposta ' + x.status, () => 'falhou'));
  assert.equal(r, 'falhou', 'um POST sem conexão recebeu resposta');
  await page.waitForTimeout(400);
  const nav = await page.locator('.nav').boundingBox(), bar = await page.locator('#pa-net').boundingBox(), top = await page.locator('.topbar').boundingBox();
  assert.ok(bar.y + bar.height < nav.y, 'faixa cobre a barra inferior');
  assert.ok(bar.y >= top.y + top.height, 'faixa cobre o topo (academia e aluno)');
  if (await page.locator('.pa-update').count()) assert.ok(!(await page.locator('.pa-update').isVisible()), 'aviso de atualização visível sem conexão');
  await noHScroll(); await page.waitForTimeout(300); await shot('07-sem-conexao-no-portal');
  await ctx.setOffline(false);
  await page.waitForSelector('#pa-net.on.back', { timeout: 5000 });
  assert.ok(!(await page.evaluate(() => document.documentElement.classList.contains('pa-net-off'))));
  await page.waitForSelector('#pa-net:not(.on)', { state: 'attached', timeout: 6000 });
  assert.ok(await page.isVisible('#root .app'), 'sessão perdida');
});

await step('check-in sem conexão: botão indisponível, pedido falha na tela, nada chega ao servidor e nada fica no aparelho', async () => {
  if (!CHECKIN_OPEN) { pend.push('check-in sem conexão (perto da meia-noite)'); return; }
  await page.goto(BASE + '/aluno/#/checkin'); await page.waitForSelector('.ci-list .ci-mini', { timeout: 8000 });
  const before = posts.length;
  await ctx.setOffline(true);
  try {
  await page.waitForSelector('#pa-net.on.off', { timeout: 5000 });
  assert.equal(await page.$eval('.ci-mini', b => getComputedStyle(b).pointerEvents), 'none', 'botão "Estou aqui" continua tocável sem conexão');
  await page.waitForTimeout(300); await shot('10-checkin-sem-conexao');
  // mesmo forçando o envio (o navegador pode achar que tem rede), só a resposta do servidor confirma
  await page.$eval('.ci-mini', b => b.click());
  await page.waitForSelector('#ci-flash .alert.error', { timeout: 8000 });
  assert.match(await page.textContent('#ci-flash'), /Sem conexão/);
  assert.equal(await page.locator('.ci-flash.ok').count(), 0, '"Pedido enviado" sem resposta do servidor');
  assert.equal(posts.length, before, 'pedido chegou ao servidor sem conexão: ' + posts.slice(before).join());
  // caches do portal (tatame-aluno-*): só a tela offline; nenhum cache (nem o da equipe) com resposta de API
  const stored = await page.evaluate(async () => {
    const all = {}; for (const n of await caches.keys()) all[n] = (await (await caches.open(n)).keys()).map(r => new URL(r.url).pathname);
    return { local: Object.keys(localStorage), session: Object.keys(sessionStorage), all };
  });
  assert.ok(stored.local.every(k => k === 'tatame.aluno.install-dismissed'), 'localStorage: ' + stored.local);
  assert.ok(stored.session.every(k => k === 'tp-sid'), 'sessionStorage: ' + stored.session);
  assert.ok(!Object.values(stored.all).flat().some(u => u.startsWith('/api/')), 'resposta de API em cache');
  const portal = Object.entries(stored.all).filter(([n]) => n.startsWith('tatame-aluno-')).flatMap(([, u]) => u);
  assert.ok(!portal.some(u => /checkin/.test(u)), 'cache do portal com check-in: ' + portal);
  } finally { await ctx.setOffline(false); }
  await page.waitForSelector('#pa-net.on.back', { timeout: 5000 });
  assert.equal(await page.$eval('.ci-mini', b => getComputedStyle(b).pointerEvents), 'auto', 'botão não voltou com a conexão');
});

await step('?abrir=checkin com sessão: abre direto a tela real de Check-in e limpa o endereço', async () => {
  await page.goto(BASE + '/aluno/?abrir=checkin');
  await page.waitForSelector('.nav a[href="#/checkin"][aria-current=page]', { timeout: 8000 });
  await page.waitForSelector('.ci-hero, .ci-empty', { timeout: 8000 });
  assert.equal(new URL(page.url()).search, '', 'parâmetro ficou no endereço');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('tatame.aluno.abrir')), null, 'pedido não foi consumido');
  await shot('08-abrir-checkin');
});

await step('atalhos do ícone (manifest): cada um abre a sua área, o de Check-in primeiro', async () => {
  const m = await (await page.request.get(BASE + '/aluno/manifest.webmanifest')).json();
  assert.equal(m.shortcuts[0].url, '/aluno/?abrir=checkin');
  for (const s of m.shortcuts) {
    const area = new URL(s.url, BASE).searchParams.get('abrir');
    await page.goto(BASE + s.url);
    await page.waitForSelector(`.nav a[href="#/${area}"][aria-current=page]`, { timeout: 8000 });
  }
});

await step('?abrir=checkin passa pela tela de entrada: depois do login, chega no Check-in', async () => {
  const c = await newCtx(); const p = await c.newPage(); watch(p);
  await p.goto(BASE + '/aluno/?abrir=checkin'); await p.waitForSelector('#f-login');
  assert.equal(new URL(p.url()).search, '', 'parâmetro ficou no endereço da tela de entrada');
  await p.fill('#f-login input[name=email]', 'ana@x.test'); await p.fill('#f-login input[name=password]', 'kimono-preto-26');
  await p.click('#f-login button[type=submit]');
  await p.waitForSelector('.nav a[href="#/checkin"][aria-current=page]', { timeout: 10000 });
  await p.waitForSelector('.ci-hero, .ci-empty', { timeout: 8000 });
  assert.equal(await p.evaluate(() => sessionStorage.getItem('tatame.aluno.abrir')), null);
  await c.close();
});

await step('?abrir= com área que não existe: fica no Início e descarta o pedido', async () => {
  await page.goto(BASE + '/aluno/?abrir=inexistente'); await page.waitForSelector('#root .app');
  await page.waitForTimeout(9500);
  assert.ok(page.url().endsWith('/aluno/#/inicio'), 'foi para: ' + page.url());
  assert.equal(await page.evaluate(() => sessionStorage.getItem('tatame.aluno.abrir')), null, 'pedido não foi descartado');
});

await step('desktop (1366x800): portal sem rolagem lateral', async () => {
  await page.setViewportSize({ width: 1366, height: 800 }); await page.waitForTimeout(300); await noHScroll(); await shot('05-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
});
await ctx.close();

// ======================= equipe primeiro, portal depois =======================
await step('aparelho que só abriu o app da equipe: /sw.js não intercepta o portal (sem offline da equipe)', async () => {
  const c = await newCtx(); page = await c.newPage(); watch(page);
  await page.goto(BASE + '/'); await page.evaluate(() => navigator.serviceWorker.ready);
  await page.goto(BASE + '/'); // agora controlado pelo /sw.js
  assert.ok((await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL || '')).endsWith('/sw.js'));
  await c.setOffline(true);
  await page.goto(BASE + '/aluno/').catch(() => {});
  const t = await page.textContent('body').catch(() => '');
  assert.ok(!/O Tatame precisa de internet/.test(t || ''), 'portal caiu no offline da equipe');
  await c.setOffline(false); await c.close();
});

// ======================= iPhone (Safari) =======================
await step('iPhone: instrução "Compartilhar → Adicionar à Tela de Início" depois de entrar', async () => {
  const c = await newCtx({ userAgent: IPHONE_UA }); page = await c.newPage(); watch(page);
  const r = await page.request.post(BASE + '/api/portal/login', { headers: { 'x-tatame': '1' }, data: { email: 'ana@x.test', password: 'kimono-preto-26' } });
  assert.equal(r.status(), 200);
  await page.goto(BASE + '/aluno/'); await page.waitForSelector('#root .app');
  await page.waitForSelector('.pa-install.on', { timeout: 10000 }); await page.waitForTimeout(400);
  assert.match(await page.textContent('.pa-install'), /Adicionar à Tela de Início/);
  await noHScroll(); await shot('06-instrucao-iphone');
  await c.close();
});

await step('nenhum erro de JavaScript ou de CSP no console', async () => assert.deepEqual(errors, [], errors.join(' || ')));

await browser.close(); server.close();
console.log(`\nprints em ${SHOTS}`);
if (pend.length) console.log(`\nPENDENTE (não testado agora): ${pend.join('; ')}`);
if (fails) { console.log(`\n${fails} FALHA(S)`); process.exit(1); }
console.log('\nPWA DO PORTAL NO NAVEGADOR OK');
