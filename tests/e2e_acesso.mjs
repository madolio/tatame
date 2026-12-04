// E2E do redesign de acesso (web/acesso.js), no Chrome em tamanho de celular (390x844), integrado ao P3-3: primeiro acesso
// (criação da academia com código de ativação), entrada com os dois caminhos, login (erro e sucesso, cabeçalho CSRF),
// "criar academia" numa instalação já configurada (cadastro SaaS self-service com Plano Gratuito, academia nova isolada da
// existente), "Já tenho convite" (pede o link de 72h), ativação do Portal a partir de "/" (link inválido, link certo, sessão do
// Portal separada da equipe e abertura do Portal), recuperação de senha e ausência de rolagem horizontal e de erros de
// JavaScript. Banco em memória.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_acesso.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-acesso');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const assets = { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } };
const mkEnv = () => { const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const code = generateCode(); DB.raw.exec(buildSetupSql(code)); return { env: { DB, ASSETS: assets }, code, raw: DB.raw }; };
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = []; let n = 0;
async function context(E) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const writes = [];
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (req.method() !== 'GET') writes.push({ method: req.method(), path: u.pathname, csrf: (await req.allHeaders())['x-tatame'] });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), E.env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page, writes };
}
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true, animations: 'disabled' });
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const cookies = async ctx => (await ctx.cookies()).map(c => c.name);   // todos os caminhos (o do Portal é Path=/api/portal)
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };
const errText = page => page.evaluate(() => [...document.querySelectorAll('.ax-alert, [role=alert]')].map(e => e.textContent.trim()).filter(Boolean).join(' | '));

// ================= instalação nova: primeiro acesso =================
const A = mkEnv();
const C1 = await context(A); const p = C1.page;
await step('primeiro acesso: criação da academia com o código de ativação e entrada no app', async () => {
  await p.goto('https://tatame.test/'); await p.waitForSelector('#auth [name=setup_code]');
  // instalação nova: a entrada destaca "Criar minha academia" (sem promessa de Plano Gratuito) e volta para o cadastro
  await p.click('[data-ax=home]'); await p.waitForSelector('#ax-path-create');
  assert.ok(await p.locator('#ax-path-create.primary').count() === 1 && /Criar minha academia/.test(await p.textContent('#ax-path-create')), 'instalação nova: criar academia em destaque');
  assert.doesNotMatch(await p.evaluate(() => document.body.innerText), /7 dias|trial/i);
  await p.click('#ax-path-create'); await p.waitForSelector('#auth [name=setup_code]');
  assert.ok(await noHScroll(p)); await shot(p, 'primeiro-acesso');
  await p.fill('#auth [name=setup_code]', A.code); await p.fill('#auth [name=academy_name]', 'Academia Leão');
  await p.fill('#auth [name=name]', 'Admin Bia'); await p.fill('#auth [name=email]', 'admin@x.test'); await p.fill('#auth [name=password]', 'cordafina-71');
  await p.click('#auth button[type=submit]'); await p.waitForSelector('.nav a[data-tab=alunos]');
  const w = C1.writes.find(x => x.path === '/api/setup');
  assert.ok(w && w.csrf === '1', 'setup enviado com o cabeçalho CSRF x-tatame');
  assert.equal(A.raw.prepare("SELECT count(*) n FROM staff WHERE role = 'admin'").get().n, 1);
  assert.ok((await cookies(C1.ctx)).includes('tatame_sid'), 'sessão da equipe criada');
});
await C1.ctx.close();

// dados para os passos seguintes (pela API, com a sessão do administrador)
const call = async (ck, method, pth, body) => { const r = await W.fetch(new Request('https://tatame.test' + pth, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), A.env); return { status: r.status, j: await r.json().catch(() => null), ck: (r.headers.get('set-cookie') || '').split(';')[0] }; };
const adm = (await call('', 'POST', '/api/login', { email: 'admin@x.test', password: 'cordafina-71' })).ck;
const SID = (await call(adm, 'POST', '/api/students', { name: 'Paula Matos', birth_date: '1992-03-03', start_date: '2025-01-10' })).j.student.id;
const inv = (await call(adm, 'POST', `/api/students/${SID}/portal/invite`, { kind: 'student', email: 'paula@x.test' })).j.issued;
assert.ok(inv && inv.code, 'convite emitido');

// ================= instalação configurada: entrada =================
for (const { width, height, bottom } of [
  { width: 412, height: 915, bottom: 24 },
  { width: 430, height: 932, bottom: 48 },
  { width: 360, height: 640, bottom: 48 },
]) {
  const { ctx, page } = await context(A);
  await step(`entrada: Já tenho conta fica acima da barra do Android (${width}×${height}, ${bottom}px)`, async () => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('https://tatame.test/');
    await page.evaluate(inset => {
      document.documentElement.style.setProperty('--safe-area-inset-bottom', `${inset}px`);
    }, bottom);
    const login = page.getByRole('button', { name: 'Já tenho conta', exact: true });
    await login.scrollIntoViewIfNeeded();
    const button = await login.boundingBox();
    assert.ok(button.height >= 44, 'alvo de toque de pelo menos 44px');
    assert.ok(button.y + button.height <= height - bottom, 'botão inteiro acima da barra de navegação');
    await login.tap();
    await page.waitForSelector('#auth [name=email]');
    assert.ok(await noHScroll(page));
  });
  await ctx.close();
}

const C2 = await context(A); const q = C2.page;
await step('entrada: dois caminhos e o login; senha errada mostra o erro; certa entra (com CSRF)', async () => {
  await q.goto('https://tatame.test/#entrar'); await q.waitForSelector('#ax-path-create'); await q.waitForSelector('#ax-path-invite'); await q.waitForSelector('#auth [name=email]');
  assert.equal(await q.locator('#auth [name=setup_code]').count(), 0, 'instalação configurada: sem campo de código de ativação');
  assert.ok(await q.locator('#ax-path-create.primary').count() === 1 && await q.locator('#ax-path-invite.primary').count() === 0, 'SaaS: criar academia (Plano Gratuito) em destaque; convite como segundo caminho');
  assert.deepEqual(await q.$$eval('.ax-paths > .ax-path', els => els.map(e => e.id)), ['ax-path-create', 'ax-path-invite'], 'criar academia primeiro, convite em seguida');
  assert.match(await q.textContent('#ax-path-create'), /Criar minha academia.*Plano Gratuito/s, 'o Plano Gratuito é oferecido (cadastro self-service)');
  const invTxt = await q.textContent('#ax-path-invite');
  assert.match(invTxt, /Já tenho um convite/); assert.match(invTxt, /link/i, 'o convite é ativado pelo link'); assert.doesNotMatch(invTxt, /código/i, 'o convite por código foi desativado (1A): a entrada não pede código');
  assert.ok(await noHScroll(q)); await shot(q, 'entrada');
  await q.fill('#auth [name=email]', 'admin@x.test'); await q.fill('#auth [name=password]', 'senha-errada-123'); await q.click('#auth button[type=submit]');
  await q.waitForFunction(() => /incorret/i.test(document.body.textContent));
  assert.ok(!(await cookies(C2.ctx)).includes('tatame_sid'), 'senha errada: nenhuma sessão');
  await q.fill('#auth [name=password]', 'cordafina-71'); await q.click('#auth button[type=submit]'); await q.waitForSelector('.nav a[data-tab=alunos]');
  assert.ok(C2.writes.filter(x => x.path === '/api/login').every(x => x.csrf === '1'), 'login sempre com x-tatame');
});
await C2.ctx.close();

const C3 = await context(A); const r = C3.page;
await step('"criar academia" numa instalação configurada: abre o cadastro (Plano Gratuito); dados inválidos param no cliente, sem escrita', async () => {
  await r.goto('https://tatame.test/#entrar'); await r.click('#ax-path-create'); await r.waitForSelector('#ax-register-form');
  for (const f of ['academy_name', 'primary_modality', 'name', 'email', 'password']) assert.equal(await r.locator(`#ax-register-form [name=${f}]`).count(), 1, 'campo ' + f);
  assert.equal(await r.locator('#ax-register-form [name=setup_code]').count(), 0, 'cadastro SaaS não pede código de ativação');
  await r.fill('#ax-register-form [name=academy_name]', 'Academia Nova'); await r.fill('#ax-register-form [name=name]', 'Rita Dona');
  await r.fill('#ax-register-form [name=email]', 'rita@nova.test'); await r.fill('#ax-register-form [name=password]', 'curta');
  await r.click('#ax-register-form button[type=submit]');
  assert.match(await errText(r), /10 caracteres/, 'senha curta: erro no cliente');
  assert.equal(C3.writes.length, 0, 'nenhuma requisição de escrita com dados inválidos');
  assert.ok(await noHScroll(r)); await shot(r, 'criar-academia-cadastro');
});
await step('"Já tenho convite": pede o LINK (o código foi desativado), nenhuma escrita', async () => {
  await r.click('[data-ax=home]'); await r.click('#ax-path-invite'); await r.waitForSelector('#ax-invite-form');
  assert.equal(await r.locator('#ax-invite-form [name=link]').count(), 1); assert.equal(await r.locator('#ax-invite-form [name=code]').count(), 0, 'campo de código ainda na tela');
  assert.equal(C3.writes.length, 0); await shot(r, 'convite-link');
});
await step('convite do Portal a partir de "/": link inválido recusado; o link certo abre o Portal, ativa e cria só a sessão do Portal', async () => {
  await r.fill('#ax-invite-form [name=link]', 'https://tatame.test/aluno/#/convite?token=curto'); await r.click('#ax-invite-form button[type=submit]');
  assert.ok((await errText(r)).length > 0, 'link inválido: mensagem de erro'); assert.ok(!(await cookies(C3.ctx)).includes('tatame_pid'), 'nenhuma sessão do Portal');
  await r.fill('#ax-invite-form [name=link]', `https://tatame.test/aluno/#/convite?token=${inv.code}`); await r.click('#ax-invite-form button[type=submit]');
  await r.waitForSelector('#f-inv'); await r.fill('#f-inv [name=password]', 'portal-senha-26'); await r.fill('#f-inv [name=confirm]', 'portal-senha-26');
  await r.click('#f-inv button[type=submit]'); await r.waitForFunction(() => location.pathname.startsWith('/aluno/') && /Paula/.test(document.body.textContent));
  const w = C3.writes.filter(x => x.path === '/api/invites/public/consume');
  assert.ok(w.length === 1 && w.every(x => x.csrf === '1'), 'aceite do link enviado com x-tatame');
  const ck = await cookies(C3.ctx);
  assert.ok(ck.includes('tatame_pid') && !ck.includes('tatame_sid'), 'sessão do Portal criada; nenhuma sessão de equipe');
  await shot(r, 'convite-ativado');
  const acc = A.raw.prepare("SELECT kind, active, activated_at FROM portal_accounts WHERE email = 'paula@x.test'").get();
  assert.ok(acc && acc.kind === 'student' && acc.active === 1 && acc.activated_at, 'conta do Portal da aluna ativada no banco');
  assert.ok(await noHScroll(r));
});
await step('recuperação de senha: tela própria e código inválido recusado sem trocar a senha', async () => {
  await r.goto('https://tatame.test/#entrar'); await r.click('#to-reset'); await r.waitForSelector('#reset');
  await r.fill('#reset [name=email]', 'admin@x.test'); await r.fill('#reset [name=code]', 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A');
  await r.fill('#reset [name=password]', 'outra-senha-1234'); await r.fill('#reset [name=password_confirm]', 'outra-senha-1234'); await r.click('#reset button[type=submit]');
  await r.waitForFunction(() => /inválido/i.test(document.body.textContent));
  assert.equal((await call('', 'POST', '/api/login', { email: 'admin@x.test', password: 'cordafina-71' })).status, 200, 'a senha original continua valendo');
  assert.ok(await noHScroll(r)); await shot(r, 'recuperacao');
});
await C3.ctx.close();

const C4 = await context(A); const s = C4.page;
await step('cadastro SaaS: cria a academia nova no Plano Gratuito, entra logado e não enxerga a academia existente', async () => {
  await s.goto('https://tatame.test/#criar-academia');
  await s.locator('[data-ob-role]').first().click();
  await s.locator('[data-ob-mod="Jiu-Jitsu"]').click();
  assert.equal(await s.locator('[data-ob-size="81-250"]').getAttribute('data-ob-plan'), 'Pro');
  await s.locator('[data-ob-size="81-250"]').click();
  await s.locator('[data-ob-prio]').first().click();
  assert.match(await s.locator('body').innerText(), /chamada avulsa/i, 'onboarding Free conduz à chamada avulsa');
  assert.doesNotMatch(await s.locator('body').innerText(), /criar a 1ª turma|defina dias e horários/i, 'onboarding Free não promete grade ou turma');
  await s.fill('#ob-reg-form [name=academy_name]', 'Academia Nova');
  await s.fill('#ob-reg-form [name=email]', 'admin@x.test'); await s.fill('#ob-reg-form [name=password]', 'nova-academia-26');
  await s.click('#ob-reg-form button[type=submit]');
  await s.waitForFunction(() => /já existe uma conta/i.test(document.body.textContent));
  assert.ok(!(await cookies(C4.ctx)).includes('tatame_sid'), 'e-mail já usado: nenhuma sessão');
  await s.fill('#ob-reg-form [name=email]', 'rita@nova.test'); await s.click('#ob-reg-form button[type=submit]');
  await s.waitForSelector('.nav a[data-tab=alunos]');
  const w = C4.writes.filter(x => x.path === '/api/public/academies/register');
  assert.ok(w.length === 2 && w.every(x => x.csrf === '1'), 'cadastro enviado com x-tatame');
  assert.ok((await cookies(C4.ctx)).includes('tatame_sid'), 'sessão da equipe criada');
  const ac = A.raw.prepare("SELECT a.id, a.plan_code, a.subscription_status, a.trial_ends_at FROM academies a JOIN staff s ON s.academy_id = a.id WHERE s.email = 'rita@nova.test' AND s.role = 'admin'").get();
  assert.equal(ac.plan_code, 'free');
  assert.equal(ac.subscription_status, 'active');
  assert.equal(ac.trial_ends_at, null);
  const leao = A.raw.prepare("SELECT academy_id FROM staff WHERE email = 'admin@x.test'").get().academy_id; assert.notEqual(ac.id, leao, 'academia isolada da existente');
  const st = await s.evaluate(async () => (await fetch('/api/state')).json());
  assert.ok(Array.isArray(st.students) && !st.students.some(x => /Paula/.test(x.name)), 'a academia nova não vê os alunos da Academia Leão');
  assert.ok(await noHScroll(s)); await shot(s, 'academia-nova');
});
await C4.ctx.close();
await step('nenhum erro de JavaScript', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E ACESSO OK`);
