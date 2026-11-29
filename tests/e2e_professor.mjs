// E2E da experiência do Professor — Parte 1 (Operação de Aula), no Chrome real (360px e 1280px), sobre dados REAIS pela API:
//   - Painel do professor: "Minhas aulas hoje" (só as turmas dele em destaque), status da chamada, check-ins aguardando e "Abrir chamada";
//     sem financeiro, inadimplência, inteligência ou Gestão de Convites (nem na tela, nem em chamadas de rede);
//   - Modo Aula: check-in aguardando × presença oficial × sem presença; confirmar e recusar em 1 clique, marcar presença manual e
//     "Confirmar todos os check-ins"; check-in NÃO vira presença sozinho; ponto de extensão do cabeçalho para o Diário da Aula;
//   - servidor: professor leva 403 em Financeiro, Inteligência e Convites.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_professor.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-professor'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const WD = new Date(TODAY + 'T12:00:00Z').getUTCDay();
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); if (!r.ok && method !== 'GET' && !p.startsWith('/api/admin') && !p.startsWith('/api/fin')) throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const one = (sql, ...a) => DB.raw.prepare(sql).get(...a);

// ---------- cenário pela API real ----------
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await call(adm, 'POST', '/api/staff', { name: 'Marina Prof', email: 'marina@x.test', password: 'senhaprof1', role: 'professor' });
await call(adm, 'POST', '/api/staff', { name: 'Rafa Prof', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'marina@x.test', password: 'senhaprof1' })).ck;
const MARINA = one("SELECT id FROM staff WHERE email = 'marina@x.test'").id, RAFA = one("SELECT id FROM staff WHERE email = 'rafa@x.test'").id;
const mk = async name => (await call(adm, 'POST', '/api/students', { name, birth_date: '1995-05-05', start_date: '2025-01-10' })).j.student.id;
const ANA = await mk('Ana Aluna'), BRUNO = await mk('Bruno Costa'), CAIO = await mk('Caio Lima'), DUDA = await mk('Duda Reis'), GUTO = await mk('Guto Visitante'), EVA = await mk('Eva Kids');
const NOITE = (await call(adm, 'POST', '/api/classes', { name: 'Jiu-Jitsu Noite', weekday: WD, start_time: '19:00', end_time: '20:00', instructor_id: MARINA })).j.id;
const KIDS = (await call(adm, 'POST', '/api/classes', { name: 'Kids Tarde', weekday: WD, start_time: '17:00', end_time: '17:50', instructor_id: RAFA })).j.id;
DB.raw.exec("UPDATE classes SET created_at = '2024-01-01T00:00:00.000Z'");
for (const s of [ANA, BRUNO, CAIO, DUDA]) await call(adm, 'POST', `/api/classes/${NOITE}/enrollments`, { student_id: s });
await call(adm, 'POST', `/api/classes/${KIDS}/enrollments`, { student_id: EVA });
let seq = 0;
const ask = (sid, cid, name, st) => DB.raw.prepare("INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status, requested_at) VALUES (?,?,?,?,?,?,?,?, 'pending', ?)")
  .run(`b0000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, sid, TODAY, cid, 'c:' + cid, name, st, st === '19:00' ? '20:00' : '17:50', TODAY + 'T21:0' + seq + ':00.000Z');
ask(ANA, NOITE, 'Jiu-Jitsu Noite', '19:00'); ask(BRUNO, NOITE, 'Jiu-Jitsu Noite', '19:00'); ask(EVA, KIDS, 'Kids Tarde', '17:00');
const att = () => DB.raw.prepare('SELECT a.student_id FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE l.class_id = ? AND l.date = ? ORDER BY a.student_id').all(NOITE, TODAY).map(r => r.student_id);

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function ctxFor(width, cookie, calls) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 900 ? 820 : 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', isMobile: width < 900, hasTouch: width < 900 });
  const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (calls) calls.push(u.pathname);
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|status of 40[1349]|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = async (page, n) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); };
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (errors.length) console.log('     erros:', errors.slice(0, 3).join(' || ')); await browser.close(); process.exit(1); } };
const txt = (page, sel) => page.textContent(sel);
const group = (page, title) => page.textContent(`.ma-group[aria-label="${title}"]`);
const FORBIDDEN_UI = /inadimplent|Abrir Financeiro|R\$|Emitir convite|Gestão de convites|Novo convite de acesso/;

// ================= 360px: somente leitura (nada é decidido ainda) =================
{ const calls = []; const { ctx, page } = await ctxFor(360, prof, calls);
  await step('professor (360px): Painel com "Minhas aulas hoje", status da chamada, check-ins aguardando e "Abrir chamada"', async () => {
    await page.goto('https://tatame.test/'); await page.waitForSelector('.ma-home');
    await page.waitForFunction(() => !document.querySelector('[data-ma-pend]') || [...document.querySelectorAll('[data-ma-pend]')].some(e => !e.hidden));
    const mine = await page.textContent('.ma-home .ma-today'); assert.match(mine, /Jiu-Jitsu Noite/); assert.match(mine, /Chamada pendente/); assert.match(mine, /2 check-ins aguardando/); assert.match(mine, /Abrir chamada/);
    assert.ok(!/Kids Tarde/.test(mine), 'a primeira lista deve trazer só as aulas da própria professora');
    assert.match(await txt(page, '.ma-home'), /Demais aulas de hoje[\s\S]*Kids Tarde/);
    assert.ok(!FORBIDDEN_UI.test(await txt(page, '#main')), 'financeiro, inadimplência ou convites visíveis para o professor');
    assert.equal(await page.locator('.cc-grid').count(), 0, 'o bloco do administrador não aparece para o professor');
    assert.ok(await noHScroll(page)); await shot(page, 'prof-painel-360');
  });
  await step('professor (360px): Modo Aula separa check-in aguardando, presença oficial e sem presença; check-in não é presença', async () => {
    await page.click('[data-ma-class] a[href^="#aula/"]'); await page.waitForSelector('.ma-head');
    assert.match(await group(page, 'Check-in aguardando confirmação'), /Ana Aluna[\s\S]*Bruno Costa|Bruno Costa[\s\S]*Ana Aluna/);
    assert.match(await group(page, 'Presença oficial'), /Ninguém com presença confirmada/);
    const none = await group(page, 'Sem presença'); assert.match(none, /Caio Lima/); assert.match(none, /Duda Reis/); assert.match(none, /Sem check-in/);
    assert.match(await txt(page, '.ma-head'), /Chamada pendente/); assert.match(await txt(page, '.ma-head'), /A presença oficial só existe depois da sua confirmação/);
    assert.equal(await page.locator('[data-act=ma-confirm-all]').textContent().then(t => /\(2\)/.test(t)), true);
    assert.equal(await page.locator('#ma-ext[data-slot=aula-header]').count(), 1, 'ponto de extensão do cabeçalho ausente');
    assert.match(await txt(page, '#ma-ext'), /Diário da aula · após abrir a chamada/, 'sem chamada aberta ainda, o Diário explica que depende da aula registrada');
    assert.equal(await page.locator('#ma-ext [data-dp-open]').count(), 0);
    assert.deepEqual(att(), [], 'check-in pendente não pode gerar presença');
    assert.ok(await noHScroll(page)); await shot(page, 'prof-modo-aula-360');
  });
  await step('professor (360px): nenhuma chamada a Financeiro, Inteligência ou Gestão de Convites', async () => {
    assert.deepEqual(calls.filter(p => /^\/api\/(fin|intelligence|admin\/invites)/.test(p)), []);
  });
  await ctx.close(); }

// ================= 1280px: operação da aula =================
{ const { ctx, page } = await ctxFor(1280, prof); let p = page;
  await step('professor (1280px): Painel no desktop', async () => { await p.goto('https://tatame.test/'); await p.waitForSelector('.ma-home'); assert.ok(await noHScroll(p)); await shot(p, 'prof-painel-1280'); });
  await step('Modo Aula: "Confirmar presença" em 1 clique cria a presença oficial (a chamada é aberta pela regra de sempre)', async () => {
    await p.goto(`https://tatame.test/#aula/${NOITE}`); await p.waitForSelector('.ma-head'); await shot(p, 'prof-modo-aula-1280-antes');
    await p.click(`.ma-group[aria-label="Check-in aguardando confirmação"] tr:has-text("Ana Aluna") [data-act=ma-confirm]`);
    await p.waitForFunction(() => /Ana Aluna/.test(document.querySelector('.ma-group[aria-label="Presença oficial"]')?.textContent || ''));
    assert.deepEqual(att(), [ANA]); assert.equal(one("SELECT status FROM checkin_requests WHERE student_id = ?", ANA).status, 'confirmed');
    assert.match(await group(p, 'Presença oficial'), /via check-in/);
  });
  await step('Modo Aula: "Recusar" não cria presença e o aluno vai para "Sem presença" com o motivo', async () => {
    await p.click(`.ma-group[aria-label="Check-in aguardando confirmação"] tr:has-text("Bruno Costa") [data-act=ma-reject]`);
    await p.waitForFunction(() => /Bruno Costa[\s\S]*Check-in recusado/.test(document.querySelector('.ma-group[aria-label="Sem presença"]')?.textContent || ''));
    assert.deepEqual(att(), [ANA]); assert.equal(one("SELECT status FROM checkin_requests WHERE student_id = ?", BRUNO).status, 'rejected');
  });
  await step('Modo Aula: "Marcar presença" manual entra na chamada oficial (sem check-in)', async () => {
    await p.click(`.ma-group[aria-label="Sem presença"] tr:has-text("Caio Lima") [data-act=ma-mark]`);
    await p.waitForFunction(() => /Caio Lima/.test(document.querySelector('.ma-group[aria-label="Presença oficial"]')?.textContent || ''));
    assert.deepEqual(att(), [ANA, CAIO].sort()); assert.equal(one('SELECT roll_called FROM lessons WHERE class_id = ? AND date = ?', NOITE, TODAY).roll_called, 1);
    assert.match(await txt(p, '.ma-head'), /Chamada concluída/);
  });
  await step('Modo Aula: "Confirmar todos os check-ins" confirma o lote (inclui quem é de fora da turma fixa)', async () => {
    ask(DUDA, NOITE, 'Jiu-Jitsu Noite', '19:00'); ask(GUTO, NOITE, 'Jiu-Jitsu Noite', '19:00');
    await p.goto('https://tatame.test/#painel'); await p.waitForSelector('.ma-home'); await p.goto(`https://tatame.test/#aula/${NOITE}`); await p.waitForSelector('[data-act=ma-confirm-all]');
    assert.match(await group(p, 'Check-in aguardando confirmação'), /Guto Visitante[\s\S]*fora da turma fixa|fora da turma fixa[\s\S]*Guto/);
    await p.click('[data-act=ma-confirm-all]');
    await p.waitForFunction(() => /Nenhum check-in aguardando/.test(document.querySelector('.ma-group[aria-label="Check-in aguardando confirmação"]')?.textContent || ''));
    assert.deepEqual(att(), [ANA, CAIO, DUDA, GUTO].sort()); assert.equal(one("SELECT count(*) n FROM checkin_requests WHERE class_id = ? AND status = 'pending'", NOITE).n, 0);
    await shot(p, 'prof-modo-aula-1280-depois');
  });
  await step('ponto de extensão: um módulo registra uma ação e ela aparece no cabeçalho da aula', async () => {
    await p.evaluate(() => window.TatameModoAula.registerHeaderAction(ctx => `<button class="tk-btn secondary sm" id="x-diario" data-lesson="${ctx.lessonId || ''}">Diário da Aula</button>`));
    await p.waitForSelector('#ma-ext #x-diario'); assert.ok((await p.getAttribute('#x-diario', 'data-lesson')).length > 10, 'o ponto de extensão recebe o id da aula');
  });
  await step('"Chamada completa" abre a tela de chamada que já existe (técnicas e observações)', async () => {
    await p.click('[data-act=ma-full]'); await p.waitForSelector('#lesson-screen'); await p.evaluate(() => ACT['lesson-close']());
  });
  await step('Diário da Aula (Gemini): com a chamada aberta, o botão do contrato TatameDiarioProf aparece no cabeçalho e abre o diário desta aula', async () => {
    const LID = one('SELECT id FROM lessons WHERE class_id = ? AND date = ?', NOITE, TODAY).id;
    await p.goto('https://tatame.test/#painel'); await p.waitForSelector('.ma-home'); await p.goto(`https://tatame.test/#aula/${NOITE}`); await p.waitForSelector('#ma-ext [data-dp-open]');
    assert.equal(await p.getAttribute('#ma-ext [data-dp-open]', 'data-dp-open'), LID, 'o botão do diário precisa apontar para a aula desta chamada');
    assert.equal(await p.getAttribute('#ma-ext [data-dp-open]', 'data-dp-class'), NOITE);
    await p.click('#ma-ext [data-dp-open]'); await p.waitForSelector('[aria-label="Diário pedagógico da aula"]');
    await shot(p, 'prof-diario-modal-1280');
    await p.click('[data-dp-close]'); await p.waitForSelector('[aria-label="Diário pedagógico da aula"]', { state: 'detached' });
  });
  await step('navegação: "Diário e radar" acessível ao professor (sidebar e Painel); Financeiro, Inteligência e Convites continuam ocultos', async () => {
    assert.equal(await p.locator('.side a[href="#diario-prof"]:visible').count(), 1, 'Diário e radar ausente na barra lateral');
    for (const h of ['#financeiro', '#inteligencia', '#convites']) assert.equal(await p.locator(`.side a[href="${h}"]:visible`).count(), 0, h + ' visível para o professor');
    await p.goto('https://tatame.test/#painel'); await p.waitForSelector('.ma-home');
    await p.click('.ma-home a[href="#diario-prof"]'); await p.waitForFunction(() => location.hash === '#diario-prof');
    await p.waitForSelector('[data-act=dp-tab][data-id=radar]'); await p.click('[data-act=dp-tab][data-id=radar]'); await p.waitForTimeout(600);
    assert.ok(await noHScroll(p)); await shot(p, 'prof-diario-radar-1280');
  });
  await ctx.close(); }

// ================= 360px: Diário e radar pelo menu "Mais" =================
{ const calls = []; const { ctx, page } = await ctxFor(360, prof, calls);
  await step('professor (360px): "Diário pedagógico e radar" no menu Mais; Financeiro, Inteligência e Convites fora do menu', async () => {
    await page.goto('https://tatame.test/'); await page.waitForSelector('.ma-home');
    await page.click('[data-act=more-menu]');
    await page.waitForSelector('#sheet a[href="#diario-prof"]');
    const sh = await txt(page, '#sheet'); assert.ok(!/Financeiro|Dashboard gerencial|Gestão de convites/.test(sh), 'item exclusivo do administrador no menu do professor');
    await page.click('#sheet a[href="#diario-prof"]'); await page.waitForFunction(() => location.hash === '#diario-prof'); await page.waitForTimeout(600);
    assert.ok(await noHScroll(page)); await shot(page, 'prof-diario-360');
    assert.deepEqual(calls.filter(p => /^\/api\/(fin|intelligence|admin\/invites)/.test(p)), []);
  });
  await ctx.close(); }

// ================= administrador: Painel continua o do administrador =================
{ const { ctx, page } = await ctxFor(1280, adm);
  await step('administrador: Painel continua com o Centro de comando (sem "Minhas aulas hoje")', async () => {
    await page.goto('https://tatame.test/'); await page.waitForSelector('.cc-grid'); assert.equal(await page.locator('.ma-home').count(), 0);
  });
  await step('administrador: "Diário e radar" também acessível, ao lado de Financeiro, Inteligência e Convites', async () => {
    for (const h of ['#diario-prof', '#financeiro', '#inteligencia', '#convites']) assert.equal(await page.locator(`.side a[href="${h}"]:visible`).count(), 1, h + ' ausente para o administrador');
    await page.click('.side a[href="#diario-prof"]'); await page.waitForSelector('[data-act=dp-tab][data-id=radar]'); await shot(page, 'admin-diario-1280');
  });
  await ctx.close(); }

await step('servidor: professor leva 403 em Financeiro, Inteligência e Gestão de Convites (o administrador passa)', async () => {
  for (const [m, pth, b] of [['GET', '/api/fin/overview'], ['GET', '/api/fin/delinquency'], ['GET', '/api/fin/plans'], ['GET', '/api/intelligence/dashboard'], ['GET', '/api/admin/invites'],
    ['POST', '/api/admin/invites', { kind: 'entry', target_role: 'professor', email: 'novo@x.test' }]]) {
    assert.equal((await call(prof, m, pth, b)).status, 403, `professor em ${m} ${pth}`);
    assert.ok((await call(adm, m, pth, b)).status < 300, `administrador em ${m} ${pth}`);
  }
});
await step('sem erro de console nem de página', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log('\nPROFESSOR: MINHAS AULAS HOJE + MODO AULA OK');
