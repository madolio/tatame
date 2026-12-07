// E2E de LOGIN para os quatro perfis, no Chrome real (360px e 1280px): Administrador, Professor (entrada da equipe, web/acesso.js),
// Aluno e Família (entrada do Portal, /aluno/). Verifica:
//   - um só fluxo de login da equipe (o app.js não define mais renderLogin/renderReset; a tela ativa é a do acesso.js);
//   - identidade Tatame: selo T na entrada da equipe e do Portal; sem rolagem lateral;
//   - senha errada: mensagem de erro e nenhuma sessão; senha certa: entra no perfil certo;
//   - permissões depois do login: Administrador vê Financeiro, Professor não; Aluno não tem a aba Família, Família tem e troca de filho;
//   - recuperação de acesso, convite e "Sou aluno"; sair devolve à entrada; a sessão do Portal não abre a API da equipe;
//   - nenhum erro de console ou de página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_login.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-login'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); return { status: r.status, j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};

// ---------- cenário (pela API, como a equipe faria) ----------
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await call(adm, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const mk = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).j.student.id;
const ANA = await mk('Ana Aluna', '1995-05-05'), TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07');
const invite = async (sid, b) => (await call(adm, 'POST', `/api/students/${sid}/portal/invite`, b)).j.issued;
const act = async (email, i) => (await call('', 'POST', '/api/portal/activate', { email, code: i.code, password: 'portal-seguro-2026' })).status;
assert.ok([200, 201].includes(await act('ana@p.test', await invite(ANA, { kind: 'student', email: 'ana@p.test' }))), 'ativação da Ana');
await invite(TEO, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' });
await act('mae@p.test', await invite(LU, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' }));

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function session(width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 900 ? 800 : 860 }, deviceScaleFactor: 1, serviceWorkers: 'block', isMobile: width < 900, hasTouch: width < 900 });
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 40[134]|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (page, n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });
const errText = page => page.evaluate(() => [...document.querySelectorAll('.ax-alert, .err, [role=alert]')].map(e => e.textContent.trim()).filter(Boolean).join(' | '));
let ran = 0;
const step = async (name, fn) => { try { await fn(); ran++; console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };

await step('um só fluxo de login: app.js não define mais renderLogin/renderReset; a tela é a do acesso.js', async () => {
  const app = fs.readFileSync(path.join(WEB, 'app.js'), 'utf8'), acesso = fs.readFileSync(path.join(WEB, 'acesso.js'), 'utf8');
  assert.ok(!/function renderLogin|function renderReset|const authBrand|const pwField/.test(app), 'ainda há login antigo no app.js');
  assert.ok(/window\.renderLogin\s*=/.test(acesso) && /window\.renderReset\s*=/.test(acesso), 'acesso.js não define o login');
});

for (const W_ of [360, 1280]) {
  const { ctx, page: p } = await session(W_);

  await step(`entrada da equipe (${W_}px): selo T da identidade, sem login antigo e sem rolagem lateral`, async () => {
    await p.goto('https://tatame.test/#entrar'); await p.waitForSelector('form#auth');
    assert.ok(await p.locator('.ax-brand .mark img[src="/icons/logo-mark.png"]').count() === 1 || (await p.locator('.ax-brand .mark').textContent()) === 'T', 'marca Tatame no topo');
    assert.equal(await p.locator('.ax-brand svg, .ax-brand .rank, .auth-brand').count(), 0, 'faixa antiga ou marca do login antigo');
    assert.equal(await p.locator('.auth-box.card, .auth-head').count(), 0, 'tela do login antigo');
    assert.ok(await noHScroll(p)); await shot(p, `equipe-entrada-${W_}`);
  });

  await step(`Professor (${W_}px): senha errada mostra o erro e não entra; certa entra sem Financeiro`, async () => {
    await p.fill('form#auth [name=email]', 'rafa@x.test'); await p.fill('form#auth [name=password]', 'senha-errada-123');
    await p.click('form#auth button[type=submit]'); await p.waitForFunction(() => /incorret|inválid/i.test(document.body.innerText));
    assert.ok(/incorret|inválid/i.test(await errText(p)), 'mensagem de erro de senha');
    assert.equal(await p.locator('.nav').count(), 0, 'entrou com senha errada');
    assert.ok((await ctx.cookies()).every(c => c.name !== 'tatame_sid'), 'sessão criada com senha errada');
    await p.fill('form#auth [name=password]', 'senhaprof1'); await p.click('form#auth button[type=submit]'); await p.waitForSelector('.nav a[data-tab=alunos]');
    assert.ok((await ctx.cookies()).some(c => c.name === 'tatame_sid'), 'sessão da equipe criada');
    assert.equal(await p.locator('.nav a[data-tab=financeiro]').isVisible(), false, 'professor vê o Financeiro');
    if (W_ >= 900) assert.equal(await p.locator('.nav a[data-tab=comunicacao]').isVisible(), true, 'professor deve ver a Comunicação (permitida a ele)');
    assert.equal((await call((await ctx.cookies()).map(c => `${c.name}=${c.value}`).join('; '), 'GET', '/api/fin/overview')).status, 403, 'servidor deixou o professor ver o Financeiro');
    assert.ok(await noHScroll(p)); await shot(p, `professor-${W_}`);
  });

  await step(`sair (${W_}px): volta à entrada e a sessão acaba`, async () => {
    await p.goto('https://tatame.test/#ajustes'); await p.waitForSelector('[data-act=logout]');
    await p.click('[data-act=logout]'); await p.click('#sheet [data-x=ok]'); await p.waitForSelector('#ob-login, form#auth');
    if (await p.locator('#ob-login').isVisible()) { await p.click('#ob-login'); await p.waitForSelector('form#auth'); }
    assert.ok(await p.locator('.ax-brand .mark img[src="/icons/logo-mark.png"]').count() === 1 || (await p.locator('.ax-brand .mark').textContent()) === 'T');
  });

  await step(`Administrador (${W_}px): entra e vê o Financeiro; o servidor confirma`, async () => {
    await p.fill('form#auth [name=email]', 'admin@x.test'); await p.fill('form#auth [name=password]', 'cordafina-71');
    await p.click('form#auth button[type=submit]'); await p.waitForSelector('.nav a[data-tab=alunos]');
    if (W_ >= 900) assert.equal(await p.locator('.nav a[data-tab=financeiro]').isVisible(), true, 'administrador sem Financeiro na lateral');
    else { await p.click('.nav button.nav-more'); await p.waitForSelector('#more-menu a[href="#financeiro"]'); await p.click('#sheet [data-act=close-sheet]'); }
    const ck = (await ctx.cookies()).map(c => `${c.name}=${c.value}`).join('; ');
    assert.equal((await call(ck, 'GET', '/api/fin/overview')).status, 200, 'administrador sem acesso ao Financeiro');
    await p.goto('https://tatame.test/#financeiro'); await p.waitForSelector('h1:has-text("Financeiro")'); assert.ok(await noHScroll(p)); await shot(p, `admin-${W_}`);
  });

  await step(`recuperação, convite e "Sou aluno" (${W_}px) na entrada ativa`, async () => {
    await p.goto('https://tatame.test/#ajustes'); await p.click('[data-act=logout]'); await p.click('#sheet [data-x=ok]'); await p.waitForSelector('#ob-login, form#auth');
    if (await p.locator('#ob-login').isVisible()) { await p.click('#ob-login'); await p.waitForSelector('form#auth'); }
    await p.click('[data-ax=path-invite]'); await p.waitForSelector('#ax-invite-form');
    assert.equal(await p.locator('#ax-invite-form [name=link]').count(), 1, 'tela de convite sem o campo do link (convite por link de 72h)'); assert.equal(await p.locator('#ax-invite-form [name=code]').count(), 0, 'campo de código ainda na tela'); assert.ok(await noHScroll(p)); await shot(p, `convite-${W_}`);
    await p.goto('https://tatame.test/#entrar'); await p.waitForSelector('form#auth');
    await p.click('[data-ax=reset]'); await p.waitForSelector('form#reset');
    assert.ok(await p.locator('form#reset input').count() >= 2, 'tela de recuperação sem campos');
    assert.ok(await noHScroll(p)); await shot(p, `recuperacao-${W_}`);
    await p.goto('https://tatame.test/#entrar'); await p.waitForSelector('form#auth');
    assert.equal(await p.locator('a[href="/aluno/"]').count() >= 1, true, 'sem o caminho para o Portal do Aluno');
  });
  await ctx.close();

  // ---------------- Portal: Aluno e Família ----------------
  const { ctx: pc, page: q } = await session(W_);
  const portalLogin = async (email, pass) => { await q.goto('https://tatame.test/aluno/'); await q.waitForSelector('input[type=password]'); await q.fill('input[type=email]', email); await q.fill('input[type=password]', pass); await q.keyboard.press('Enter'); };

  await step(`entrada do Portal (${W_}px): selo T, senha errada recusada, sem rolagem lateral`, async () => {
    await q.goto('https://tatame.test/aluno/'); await q.waitForSelector('input[type=password]');
    assert.equal((await q.locator('.brand .mark, .mark').first().textContent()).trim(), 'T', 'selo T no Portal');
    assert.ok(await noHScroll(q)); await shot(q, `portal-entrada-${W_}`);
    await portalLogin('ana@p.test', 'senha-errada-123'); await q.waitForFunction(() => /incorret|inválid/i.test(document.body.innerText));
    assert.equal(await q.locator('.nav a').count(), 0, 'entrou com senha errada no Portal');
  });

  await step(`Aluno (${W_}px): entra no próprio Portal, sem aba Família, e não abre a API da equipe`, async () => {
    await portalLogin('ana@p.test', 'portal-seguro-2026'); await q.waitForSelector('.nav a');
    assert.equal(await q.locator('.nav a[href="#/familia"]').count(), 0, 'aluno com aba Família');
    assert.match(await q.textContent('body'), /Ana/);
    assert.ok(!/Teo|Lu Filha/.test(await q.textContent('body')), 'aluno vê outro aluno');
    const st = await q.evaluate(async () => [(await fetch('/api/students', { headers: { 'x-tatame': '1' } })).status, (await fetch('/api/state', { headers: { 'x-tatame': '1' } })).status]);
    assert.deepEqual(st, [401, 401], 'a sessão do Portal abriu a API da equipe');
    assert.ok(await noHScroll(q)); await shot(q, `aluno-${W_}`);
    await q.goto('https://tatame.test/aluno/#/perfil'); await q.waitForSelector('[data-act=logout], button:has-text("Sair")', { timeout: 8000 }).catch(() => {});
  });
  await pc.clearCookies();

  await step(`Família (${W_}px): entra com a aba Família e os dois filhos, e não vê a Ana`, async () => {
    await portalLogin('mae@p.test', 'portal-seguro-2026'); await q.waitForSelector('.nav a[href="#/familia"]');
    await q.goto('https://tatame.test/aluno/#/familia'); await q.waitForSelector('.kid, .kids, [data-act=open-kid-area]');
    const body = await q.textContent('body');
    assert.ok(/Teo/.test(body) && /Lu/.test(body), 'família sem os dois filhos'); assert.ok(!/Ana Aluna/.test(body), 'família vê aluno de outra conta');
    assert.ok(await noHScroll(q)); await shot(q, `familia-${W_}`);
  });
  await pc.close();
}

await step('nenhum erro de console ou de página', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nE2E LOGIN OK (${ran} verificações) · capturas em ${SHOTS}`);
