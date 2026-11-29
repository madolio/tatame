// E2E do redesign de acesso (web/acesso.js), no Chrome em tamanho de celular (390x844), integrado ao P3-3: primeiro acesso
// (criação da academia com código de ativação), entrada com os dois caminhos, login (erro e sucesso, cabeçalho CSRF),
// "criar academia" numa instalação já configurada (só informação, nenhuma requisição de escrita), convite de equipe (só
// orientação), ativação do Portal a partir de "/" (código errado, código certo, sessão do Portal separada da equipe e abertura
// do Portal), recuperação de senha e ausência de rolagem horizontal e de erros de JavaScript. Banco em memória.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_acesso.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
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
  // instalação nova: a entrada destaca "Criar minha academia" (sem promessa de teste grátis) e volta para o cadastro
  await p.click('[data-ax=home]'); await p.waitForSelector('#ax-path-create');
  assert.ok(await p.locator('#ax-path-create.primary').count() === 1 && /Criar minha academia/.test(await p.textContent('#ax-path-create')), 'instalação nova: criar academia em destaque');
  assert.ok(!/grátis|gratuito|trial/i.test(await p.evaluate(() => document.body.innerText)), 'nenhuma promessa de teste grátis');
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
const C2 = await context(A); const q = C2.page;
await step('entrada: dois caminhos e o login; senha errada mostra o erro; certa entra (com CSRF)', async () => {
  await q.goto('https://tatame.test/'); await q.waitForSelector('#ax-path-create'); await q.waitForSelector('#ax-path-invite'); await q.waitForSelector('#auth [name=email]');
  assert.equal(await q.locator('#auth [name=setup_code]').count(), 0, 'instalação configurada: sem campo de código de ativação');
  assert.ok(!/grátis|gratuito|trial/i.test(await q.evaluate(() => document.body.innerText)), 'instalação configurada: nenhuma promessa de teste grátis');
  assert.ok(await q.locator('#ax-path-invite.primary').count() === 1 && await q.locator('#ax-path-create.primary').count() === 0, 'instalação configurada: convite em destaque; outra academia discreta');
  assert.deepEqual(await q.$$eval('.ax-paths > .ax-path', els => els.map(e => e.id)), ['ax-path-invite', 'ax-path-create'], 'convite primeiro, "Outra academia?" por último');
  assert.match(await q.textContent('#ax-path-create'), /Outra academia\?.*Academia Leão/s);
  assert.ok(!/criando sua academia/i.test(await q.evaluate(() => document.body.innerText)), 'instalação configurada: o texto de abertura não convida a criar academia');
  assert.ok(await noHScroll(q)); await shot(q, 'entrada');
  await q.fill('#auth [name=email]', 'admin@x.test'); await q.fill('#auth [name=password]', 'senha-errada-123'); await q.click('#auth button[type=submit]');
  await q.waitForFunction(() => /incorret/i.test(document.body.textContent));
  assert.ok(!(await cookies(C2.ctx)).includes('tatame_sid'), 'senha errada: nenhuma sessão');
  await q.fill('#auth [name=password]', 'cordafina-71'); await q.click('#auth button[type=submit]'); await q.waitForSelector('.nav a[data-tab=alunos]');
  assert.ok(C2.writes.filter(x => x.path === '/api/login').every(x => x.csrf === '1'), 'login sempre com x-tatame');
});
await C2.ctx.close();

const C3 = await context(A); const r = C3.page;
await step('"criar academia" numa instalação configurada: só informação, nenhuma escrita (sem cadastro público)', async () => {
  await r.goto('https://tatame.test/'); await r.click('#ax-path-create');
  await r.waitForFunction(() => /já pertence à academia/.test(document.body.textContent));
  assert.match(await r.textContent('body'), /Academia Leão/);
  assert.equal(await r.locator('form').count(), 0, 'nenhum formulário de cadastro'); assert.equal(C3.writes.length, 0, 'nenhuma requisição de escrita');
  assert.ok(await noHScroll(r)); await shot(r, 'criar-academia-info');
});
await step('convite de professor/equipe: só orientação, nenhuma escrita', async () => {
  await r.click('[data-ax=home]'); await r.click('#ax-path-invite'); await r.click('[data-ax=invite-staff]');
  await r.waitForFunction(() => document.querySelector('[data-ax=invite-staff]')?.getAttribute('aria-selected') === 'true');
  assert.equal(await r.locator('#ax-invite-form').count(), 0); assert.equal(C3.writes.length, 0);
  await shot(r, 'convite-equipe');
});
await step('convite do Portal a partir de "/": código errado recusado; certo ativa e abre o Portal com sessão própria', async () => {
  await r.click('[data-ax=invite-portal]'); await r.waitForSelector('#ax-invite-form');
  await r.fill('#ax-invite-form [name=email]', 'paula@x.test'); await r.fill('#ax-invite-form [name=code]', 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A');
  await r.fill('#ax-invite-form [name=password]', 'portal-senha-26'); await r.fill('#ax-invite-form [name=password_confirm]', 'portal-senha-26');
  await r.click('#ax-invite-form button[type=submit]'); await r.waitForFunction(() => document.querySelector('#ax-invite-form [name=password]')?.value === '');
  assert.ok((await errText(r)).length > 0, 'código errado: mensagem de erro'); assert.ok(!(await cookies(C3.ctx)).includes('tatame_pid'), 'código errado: nenhuma sessão do Portal');
  await r.fill('#ax-invite-form [name=code]', inv.code); await r.fill('#ax-invite-form [name=password]', 'portal-senha-26'); await r.fill('#ax-invite-form [name=password_confirm]', 'portal-senha-26');
  await r.click('#ax-invite-form button[type=submit]'); await r.waitForFunction(() => /Acesso ativado/.test(document.body.textContent));
  const w = C3.writes.filter(x => x.path === '/api/portal/activate');
  assert.ok(w.length === 2 && w.every(x => x.csrf === '1'), 'ativação enviada com x-tatame');
  const ck = await cookies(C3.ctx);
  assert.ok(ck.includes('tatame_pid') && !ck.includes('tatame_sid'), 'sessão do Portal criada; nenhuma sessão de equipe');
  await shot(r, 'convite-ativado');
  await r.click('a[href="/aluno/"]'); await r.waitForFunction(() => location.pathname.startsWith('/aluno/') && /Paula/.test(document.body.textContent));
  const acc = A.raw.prepare("SELECT kind, active, activated_at FROM portal_accounts WHERE email = 'paula@x.test'").get();
  assert.ok(acc && acc.kind === 'student' && acc.active === 1 && acc.activated_at, 'conta do Portal da aluna ativada no banco');
  assert.ok(await noHScroll(r));
});
await step('recuperação de senha: tela própria e código inválido recusado sem trocar a senha', async () => {
  await r.goto('https://tatame.test/'); await r.click('#to-reset'); await r.waitForSelector('#reset');
  await r.fill('#reset [name=email]', 'admin@x.test'); await r.fill('#reset [name=code]', 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A');
  await r.fill('#reset [name=password]', 'outra-senha-1234'); await r.fill('#reset [name=password_confirm]', 'outra-senha-1234'); await r.click('#reset button[type=submit]');
  await r.waitForFunction(() => /inválido/i.test(document.body.textContent));
  assert.equal((await call('', 'POST', '/api/login', { email: 'admin@x.test', password: 'cordafina-71' })).status, 200, 'a senha original continua valendo');
  assert.ok(await noHScroll(r)); await shot(r, 'recuperacao');
});
await C3.ctx.close();
await step('nenhum erro de JavaScript', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E ACESSO OK`);
