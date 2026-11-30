// E2E do convite por LINK de 72h (o convite por código foi desativado), no Chrome real (360px e 1280px):
//   - Portal: o link /aluno/#/convite?token=… mostra para quem é, pede nome e senha e entra; o token sai do endereço; link inválido explica;
//     em "Já tenho convite" dá para colar o link;
//   - equipe: o link /#/convite?token=… cria o professor e entra no app; /#/recuperar?token=… troca a senha e entra;
//     link de aluno aberto na entrada da equipe segue para o Portal;
//   - ficha › Portal (administrador): os botões abrem a Gestão de Convites com o aluno escolhido e o painel mostra o convite pendente.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-convite-link'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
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
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await call(adm, 'POST', '/api/staff', { name: 'Prof Rafa', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const mk = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).j.student.id;
const ANA = await mk('Ana Aluna', '1995-05-05'), BRUNO = await mk('Bruno Adulto', '1992-02-02'), TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07'), CAIO = await mk('Caio Painel', '1990-01-01');
const tok = async b => { const r = await call(adm, 'POST', '/api/admin/invites', b); assert.equal(r.status, 201, JSON.stringify(r.j)); return r.j.token; };

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function ctxFor(width, cookie) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 900 ? 820 : 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', isMobile: width < 900, hasTouch: width < 900 });
  if (cookie) { const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]); }
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 40[0-9]|status of 41[0-9]|status of 501|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = async (page, n) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); };
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (errors.length) console.log('     erros:', errors.slice(0, 3).join(' || ')); await browser.close(); process.exit(1); } };
const txt = (page, sel) => page.textContent(sel);

for (const WID of [360, 1280]) {
  await step(`Portal (${WID}px): o link de convite mostra para quem é, cria a senha e entra; o token sai do endereço`, async () => {
    const email = `ana${WID}@x.test`, t = await tok({ kind: 'entry', target_role: 'student', email, student_id: WID === 360 ? ANA : BRUNO, name: 'Aluna Link' });
    const { ctx, page } = await ctxFor(WID);
    await page.goto(`https://tatame.test/aluno/#/convite?token=${t}`); await page.waitForSelector('#f-inv');
    assert.match(await txt(page, '.auth'), new RegExp(email.replace('.', '\\.'))); assert.match(await txt(page, '.auth'), /Aluno/);
    assert.ok(await noHScroll(page)); await shot(page, `portal-convite-${WID}`);
    await page.fill('#f-inv [name=password]', 'senha-do-link-1'); await page.fill('#f-inv [name=confirm]', 'senha-do-link-1'); await page.click('#f-inv button[type=submit]');
    await page.waitForFunction(() => /#\/inicio/.test(location.hash)); await page.waitForSelector('.ps-quick, .ps-shell, main');
    assert.ok(!page.url().includes(t), 'o token continuou no endereço');
    assert.equal((await call('', 'POST', '/api/portal/login', { email, password: 'senha-do-link-1' })).status, 200);
    await shot(page, `portal-convite-entrou-${WID}`); await ctx.close();
  });
}
await step('Portal: Família convidada para dois filhos aceita um link e vê os dois', async () => {
  await tok({ kind: 'entry', target_role: 'guardian', email: 'mae@x.test', student_id: TEO, name: 'Mãe dos Dois' });
  const t = await tok({ kind: 'entry', target_role: 'guardian', email: 'mae@x.test', student_id: LU, name: 'Mãe dos Dois' });
  const { ctx, page } = await ctxFor(360);
  await page.goto(`https://tatame.test/aluno/#/convite?token=${t}`); await page.waitForSelector('#f-inv');
  await page.fill('#f-inv [name=password]', 'senha-familia-22'); await page.fill('#f-inv [name=confirm]', 'senha-familia-22'); await page.click('#f-inv button[type=submit]');
  await page.waitForFunction(() => location.hash && !/convite|entrar|ativar/.test(location.hash));   // família com dois filhos abre no hub "Meus filhos"
  const me = await call((await call('', 'POST', '/api/portal/login', { email: 'mae@x.test', password: 'senha-familia-22' })).ck, 'GET', '/api/portal/me');
  assert.deepEqual(me.j.students.map(s => s.name).sort(), ['Lu Filha', 'Teo Filho']); await ctx.close();
});
await step('Portal: link inválido explica e não pede senha; em "Já tenho convite" dá para colar o link', async () => {
  const { ctx, page } = await ctxFor(360);
  await page.goto('https://tatame.test/aluno/#/convite?token=' + 'f'.repeat(64)); await page.waitForSelector('.alert.error');
  assert.match(await txt(page, '.alert.error'), /não é válido/); assert.equal(await page.locator('#f-inv').count(), 0);
  const t = await tok({ kind: 'entry', target_role: 'student', email: 'colar@x.test', student_id: await mk('Cora Colar', '1993-03-03') });
  await page.goto('https://tatame.test/aluno/#/ativar'); await page.waitForSelector('#f-link');
  assert.ok(!/código do convite/i.test(await txt(page, '.auth')), 'a tela ainda fala em código');
  await page.fill('#f-link [name=link]', `https://tatame.test/aluno/#/convite?token=${t}`); await page.click('#f-link button[type=submit]');
  await page.waitForSelector('#f-inv'); await shot(page, 'portal-colar-link'); await ctx.close();
});
for (const WID of [360, 1280]) {
  await step(`Equipe (${WID}px): o link de convite de professor cria a conta e entra no app`, async () => {
    const email = `prof${WID}@x.test`, t = await tok({ kind: 'entry', target_role: 'professor', email, name: 'Prof Link' });
    const { ctx, page } = await ctxFor(WID);
    await page.goto(`https://tatame.test/#/convite?token=${t}`); await page.waitForSelector('#ax-token-form');
    assert.match(await txt(page, 'body'), new RegExp(email.replace('.', '\\.'))); assert.ok(await noHScroll(page)); await shot(page, `equipe-convite-${WID}`);
    await page.fill('#ax-token-form [name=password]', 'senha-prof-link-1'); await page.fill('#ax-token-form [name=password_confirm]', 'senha-prof-link-1');
    await page.click('#ax-token-form button[type=submit]');
    await page.waitForSelector('.shell'); assert.ok(!page.url().includes(t));
    assert.match(await txt(page, 'body'), /Prof Link/); await shot(page, `equipe-convite-entrou-${WID}`); await ctx.close();
  });
}
await step('Equipe: link de recuperação troca a senha e entra; link de aluno aberto aqui segue para o Portal', async () => {
  const t = await tok({ kind: 'recovery', target_role: 'professor', email: 'rafa@x.test' });
  const { ctx, page } = await ctxFor(1280);
  await page.goto(`https://tatame.test/#/recuperar?token=${t}`); await page.waitForSelector('#ax-token-form');
  assert.equal(await page.locator('#ax-token-form [name=name]').count(), 0, 'recuperação não pede nome');
  await page.fill('#ax-token-form [name=password]', 'rafa-nova-senha-9'); await page.fill('#ax-token-form [name=password_confirm]', 'rafa-nova-senha-9');
  await page.click('#ax-token-form button[type=submit]'); await page.waitForSelector('.shell');
  assert.equal((await call('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'rafa-nova-senha-9' })).status, 200);
  await ctx.close();
  const t2 = await tok({ kind: 'entry', target_role: 'student', email: 'desvio@x.test', student_id: TEO === null ? ANA : (await mk('Dani Adulta', '1991-01-01')) });
  const b = await ctxFor(1280); await b.page.goto(`https://tatame.test/#/convite?token=${t2}`);
  await b.page.waitForFunction(() => location.pathname === '/aluno/' && /#\/convite\?token=/.test(location.hash)); await b.page.waitForSelector('#f-inv'); await b.ctx.close();
});
await step('Ficha › Portal (administrador): convidar abre a Gestão de Convites com o aluno; o painel mostra o convite por link pendente', async () => {
  const { ctx, page } = await ctxFor(1280, adm);
  await page.goto(`https://tatame.test/#aluno/${CAIO}`); await page.waitForSelector('.tabs [data-id=portal]');
  await page.click('.tabs [data-id=portal]'); await page.waitForSelector('[data-act=portal-invite][data-kind=student]');
  assert.ok(!/código/i.test(await txt(page, '#main')), 'o painel ainda fala em código');
  await page.click('[data-act=portal-invite][data-kind=student]'); await page.waitForSelector('#tk-inv-modal');
  assert.equal(await page.locator('#tk-inv-role').inputValue(), 'student');
  await page.fill('#tk-inv-modal [name=email]', 'caio.painel@x.test'); await page.click('#tk-inv-modal button[type=submit]');
  await page.waitForSelector('#tk-inv-modal code'); assert.match(await txt(page, '#tk-inv-modal code'), /\/aluno\/#\/convite\?token=[0-9a-f]{64}/);
  await page.click('#tk-inv-modal [data-inv-close]');
  await page.waitForFunction(() => /Convite por link pendente/.test(document.querySelector('#main')?.textContent || ''));
  await shot(page, 'ficha-portal-link'); await ctx.close();
});
await step('Ficha › Portal (professor): vê a situação, mas a emissão é do administrador', async () => {
  const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'rafa-nova-senha-9' })).ck;
  const { ctx, page } = await ctxFor(360, prof);
  await page.goto(`https://tatame.test/#aluno/${CAIO}`); await page.waitForSelector('.tabs [data-id=portal]'); await page.click('.tabs [data-id=portal]');
  await page.waitForFunction(() => /emitidos pelo administrador/.test(document.querySelector('#main')?.textContent || ''));
  assert.equal(await page.locator('[data-act=portal-invite]').count(), 0); assert.ok(await noHScroll(page)); await ctx.close();
});
await step('sem erro de console nem de página', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log('\nCONVITE POR LINK (PORTAL, EQUIPE E FICHA) OK');
