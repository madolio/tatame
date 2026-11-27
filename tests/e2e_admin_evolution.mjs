// E2E do Centro de comando (Painel) e da Ficha 360° do aluno, no Chrome real (360px e 1280px), sobre dados REAIS pela API:
//   - Painel do administrador: aulas de hoje, fila de check-ins pendentes (só vira presença com confirmação), alunos ativos e
//     inadimplentes (lidos do financeiro atual) e os atalhos (novo aluno, nova aula, emitir convite);
//   - Ficha 360°: abre por padrão; dados, graduação, turmas, presença oficial × check-in, vínculos familiares e financeiro;
//   - Professor: mesmo Painel e mesma ficha, SEM nenhuma chamada ao financeiro (frontend) e 403 no servidor (backend);
//   - consultar não altera nada (presença, check-ins, financeiro, auditoria); sem rolagem lateral nem erro de console.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_admin_evolution.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-admin-evolution'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const WD = new Date(TODAY + 'T12:00:00Z').getUTCDay();
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); if (!r.ok && method !== 'GET') throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};

// ---------- cenário pela API real ----------
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await call(adm, 'POST', '/api/staff', { name: 'Prof Rafa', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const mk = async (name, birth) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: '2025-01-10' })).j.student.id;
const ANA = await mk('Ana Aluna', '1995-05-05'), TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07'), CAIO = await mk('Caio Sem Vínculo', '1990-01-01');
const CLS = (await call(adm, 'POST', '/api/classes', { name: 'Jiu-Jitsu Noite', weekday: WD, start_time: '19:00', end_time: '20:00' })).j.id;
DB.raw.exec("UPDATE classes SET created_at = '2024-01-01T00:00:00.000Z'");
await call(adm, 'POST', `/api/classes/${CLS}/enrollments`, { student_id: ANA });
// uma presença OFICIAL da Ana (ontem) e três pedidos de check-in dela: aguardando (hoje), confirmado e recusado (dias antes)
const LES = (await call(adm, 'POST', '/api/lessons', { class_id: CLS, date: addD(TODAY, -1), start_time: '19:00', end_time: '20:00', student_ids: [ANA], technique_ids: [], roll_called: true })).j;
const ins = DB.raw.prepare("INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status, requested_at, decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)");
ins.run('a0000000-0000-4000-8000-000000000001', ANA, TODAY, CLS, 'c:' + CLS, 'Jiu-Jitsu Noite', '19:00', '20:00', 'pending', TODAY + 'T21:00:00.000Z', null);
ins.run('a0000000-0000-4000-8000-000000000002', ANA, addD(TODAY, -1), CLS, 'c:' + CLS + ':ontem', 'Jiu-Jitsu Noite', '19:00', '20:00', 'confirmed', addD(TODAY, -1) + 'T21:00:00.000Z', addD(TODAY, -1) + 'T22:30:00.000Z');
ins.run('a0000000-0000-4000-8000-000000000003', ANA, addD(TODAY, -3), CLS, 'c:' + CLS + ':x', 'Jiu-Jitsu Noite', '19:00', '20:00', 'rejected', addD(TODAY, -3) + 'T21:00:00.000Z', addD(TODAY, -3) + 'T22:30:00.000Z');
// portal: Ana (conta própria) e a Mãe (responsável por Teo e Lu)
const inv = async (sid, b) => (await call(adm, 'POST', `/api/students/${sid}/portal/invite`, b)).j.issued;
await inv(ANA, { kind: 'student', email: 'ana@p.test' });
await inv(TEO, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' });
await inv(LU, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' });
// financeiro: plano, assinatura e uma cobrança vencida (o Teo é o único inadimplente)
const fin = async (m, p, b) => (await call(adm, m, '/api/fin' + p, b)).j;
const plan = (await fin('POST', '/plans', { name: 'Mensal Kids', amount_cents: 15000, period: 'mensal', due_day: 5 })).plan;
await fin('POST', '/subscriptions', { student_id: TEO, plan_id: plan.id, start_date: addD(TODAY, -60) });
await fin('POST', '/charges', { student_id: TEO, description: 'Mensalidade do Teo vencida', due_date: addD(TODAY, -8), amount_cents: 15000 });
const snap = () => JSON.stringify([DB.raw.prepare('SELECT count(*) n FROM attendance').get(), DB.raw.prepare('SELECT id, status FROM checkin_requests ORDER BY id').all(), DB.raw.prepare('SELECT id, paid_cents FROM fin_charges ORDER BY id').all(),
  DB.raw.prepare('SELECT count(*) n FROM fin_payments').get(), DB.raw.prepare('SELECT count(*) n FROM fin_history').get(), DB.raw.prepare('SELECT count(*) n FROM audit_log').get()]);
const SNAP0 = snap();

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function ctxFor(width, cookie, finCalls) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 900 ? 820 : 900 }, deviceScaleFactor: 1, serviceWorkers: 'block', isMobile: width < 900, hasTouch: width < 900 });
  const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (finCalls && u.pathname.startsWith('/api/fin')) finCalls.push(u.pathname);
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
const shot = async (page, n) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(SHOTS, n + '.png') }); };
let lastPage = null;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | '));
  if (lastPage) console.log('     tela:', await lastPage.evaluate(() => location.hash + ' | tab=' + (window.S && S.ui.detailTab) + ' | msg=' + window.__t + ' | ' + document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)).catch(x => String(x)));
  if (errors.length) console.log('     erros do navegador:', errors.slice(0, 3).join(' || ')); await browser.close(); process.exit(1); } };
const txt = (page, sel) => page.textContent(sel);

for (const WID of [1280, 360]) {
  // ================= ADMINISTRADOR =================
  const a = await ctxFor(WID, adm); const p = a.page; lastPage = p;
  await step(`administrador (${WID}px): Centro de comando com aulas de hoje, check-ins para validar, alunos e atalhos`, async () => {
    await p.goto('https://tatame.test/'); await p.waitForSelector('.cc');
    await p.waitForFunction(() => document.querySelector('#cc-checkins .skeleton') === null && document.querySelector('#cc-people .skeleton') === null);
    const cc = await txt(p, '.cc');
    assert.match(cc, /1 aula/); assert.match(cc, /Check-ins para validar/); assert.match(cc, /1\s*aguardando/); assert.match(cc, /Ana Aluna/);
    assert.match(cc, /Só vira presença quando você confirma/, 'a regra check-in ≠ presença precisa estar dita na tela');
    assert.match(cc, /4\s*ativos/); assert.match(cc, /1 inadimplente/); assert.match(cc, /R\$\s*150,00/);
    assert.equal(await p.locator('.cc-actions button').count(), 3); assert.ok(await noHScroll(p)); await shot(p, `admin-painel-${WID}`);
  });
  await step(`administrador (${WID}px): "Emitir convite" abre a Gestão de Convites (72h) em modal do UI Kit`, async () => {
    await p.click('[data-act=cc-invite]'); await p.waitForSelector('#tk-inv-modal .tk-modal');
    const m = await txt(p, '#tk-inv-modal'); assert.match(m, /Novo convite de acesso/); assert.match(m, /E-mail de acesso/);
    assert.equal(await p.locator('#sheet').count(), 0, 'o fluxo antigo (escolher aluno) não deve abrir para o administrador');
    assert.ok(await noHScroll(p)); await shot(p, `admin-convite-modal-${WID}`);
    await p.click('#tk-inv-modal [data-inv-close]'); await p.waitForSelector('#tk-inv-modal', { state: 'detached' });
  });
  await step(`administrador (${WID}px): atalhos "Novo aluno" e "Nova aula" abrem os formulários que já existem`, async () => {
    await p.goto('https://tatame.test/#painel'); await p.waitForSelector('.cc'); await p.click('.cc [data-act=student-new]');
    await p.waitForSelector('#stu-form'); assert.match(await txt(p, '#sheet'), /Novo aluno/); await p.click('[data-act=close-sheet]');
    await p.click('.cc [data-act=lesson-new]'); await p.waitForSelector('#lesson-screen'); assert.match(await txt(p, '#lesson-screen'), /aula|Aula/); await p.evaluate(() => ACT['lesson-close']());
  });
  await step(`administrador (${WID}px): a Ficha 360° abre por padrão, com graduação, turma, presença oficial × check-in, vínculos e financeiro`, async () => {
    const r0 = await call(adm, 'GET', `/api/students/${ANA}`); assert.equal(r0.status, 200, 'detalhe do aluno ' + r0.status + ' ' + JSON.stringify(r0.j));
    await p.evaluate(() => { const o = window.toast; window.toast = (m, k) => { window.__t = m; return o && o(m, k); }; });
    await p.goto(`https://tatame.test/#aluno/${ANA}`); await p.waitForSelector('.f360');
    await p.waitForFunction(() => document.querySelector('#f360-portal .skeleton') === null && document.querySelector('#f360-fin .skeleton') === null);
    assert.ok(await p.locator('.tabs [data-id=geral].on').count(), 'aba Visão 360° deveria ser a padrão');
    const t = await txt(p, '.f360');
    assert.match(t, /Ana Aluna/); assert.match(t, /Graduação/); assert.match(t, /Jiu-Jitsu Noite/); assert.match(t, /Matriculado/);
    assert.match(t, /Presença oficial × check-in/); assert.match(t, /Presenças oficiais \(30 dias\)\s*1/);
    assert.match(t, /Check-ins confirmados\s*1/); assert.match(t, /Aguardando\s*1/); assert.match(t, /Recusados\s*1/);
    assert.match(t, /Só a confirmação da equipe cria a presença oficial/);
    assert.match(t, /Conta do próprio aluno/); assert.match(t, /Financeiro/); assert.ok(await noHScroll(p)); await shot(p, `admin-ficha-ana-${WID}`);
    assert.equal(await p.locator('.f360 [data-inv-student]').count(), 1, 'botão de convite do aluno (Gestão de Convites) ausente na ficha do administrador');
    await p.click('.f360 [data-inv-student]'); await p.waitForSelector('#tk-inv-modal .tk-modal');
    assert.equal(await p.locator('#tk-inv-role').inputValue(), 'student'); await p.click('#tk-inv-modal [data-inv-close]');
  });
  await step(`administrador (${WID}px): ficha do filho mostra o vínculo familiar e o financeiro em atraso (somente leitura)`, async () => {
    await p.goto(`https://tatame.test/#aluno/${TEO}`); await p.waitForSelector('.f360');
    await p.waitForFunction(() => document.querySelector('#f360-portal .skeleton') === null && document.querySelector('#f360-fin .skeleton') === null);
    const t = await txt(p, '.f360');
    assert.match(t, /Mãe dos Dois/); assert.match(t, /Responsável/); assert.match(t, /Em atraso\s*R\$\s*150,00/); assert.match(t, /Mensal Kids/);
    assert.equal(await p.locator('.f360 button:has-text("Pagar"), .f360 button:has-text("Estornar")').count(), 0, 'a ficha 360 não escreve no financeiro');
    await shot(p, `admin-ficha-teo-${WID}`);
    await p.click('.f360 [data-act=detail-tab][data-id=financeiro]'); await p.waitForSelector('.tabs [data-id=financeiro].on');
  });
  await step(`administrador (${WID}px): as demais abas da ficha continuam funcionando`, async () => {
    await p.goto(`https://tatame.test/#aluno/${ANA}`); await p.waitForSelector('.f360');
    for (const k of ['graduacao', 'turmas', 'presencas', 'dados', 'portal']) { await p.click(`.tabs [data-id=${k}]`); await p.waitForSelector(`.tabs [data-id=${k}].on`); }
  });
  await a.ctx.close();

  // ================= PROFESSOR =================
  const finCalls = []; const t = await ctxFor(WID, prof, finCalls); const q = t.page;
  await step(`professor (${WID}px): Painel com aulas e fila de check-ins, SEM inadimplência e sem nenhuma chamada ao financeiro`, async () => {
    await q.goto('https://tatame.test/'); await q.waitForSelector('.cc');
    await q.waitForFunction(() => document.querySelector('#cc-checkins .skeleton') === null);
    const cc = await txt(q, '.cc');
    assert.match(cc, /Check-ins para validar/); assert.match(cc, /Ana Aluna/); assert.match(cc, /4\s*ativos/);
    assert.ok(!/inadimplent|R\$|Abrir Financeiro/.test(cc), 'o professor não vê inadimplência nem valores no centro de comando');
    assert.ok(await noHScroll(q)); await shot(q, `prof-painel-${WID}`);
  });
  await step(`professor (${WID}px): Ficha 360° sem o cartão Financeiro e sem aba Financeiro`, async () => {
    await q.goto(`https://tatame.test/#aluno/${TEO}`); await q.waitForSelector('.f360');
    await q.waitForFunction(() => document.querySelector('#f360-portal .skeleton') === null);
    const body = await txt(q, 'body');
    assert.equal(await q.locator('#f360-fin').count(), 0); assert.equal(await q.locator('.tabs [data-id=financeiro]').count(), 0);
    assert.equal(await q.locator('.f360 [data-inv-student]').count(), 0, 'a Gestão de Convites é só do administrador');
    assert.ok(!/R\$\s*150|Mensal Kids|Em atraso/.test(body), 'valores do financeiro vazaram para o professor');
    await shot(q, `prof-ficha-${WID}`);
  });
  await step(`professor (${WID}px): "Emitir convite" segue o fluxo da ficha (escolhe o aluno e abre a aba Portal), sem a Gestão de Convites`, async () => {
    await q.goto('https://tatame.test/#painel'); await q.waitForSelector('.cc'); await q.click('[data-act=cc-invite]');
    await q.fill('#cc-q', 'caio'); await q.waitForSelector('#cc-pick [data-act=cc-open-portal]');
    assert.equal(await q.locator('#tk-inv-modal').count(), 0); await q.click('#cc-pick [data-act=cc-open-portal]');
    await q.waitForFunction(() => /#aluno\//.test(location.hash)); await q.waitForSelector('.tabs [data-id=portal].on');
  });
  await step(`professor (${WID}px): o navegador NUNCA chamou /api/fin durante o Painel e a ficha`, async () => { assert.deepEqual(finCalls, []); });
  await t.ctx.close();
}

await step('navegar pelo Painel e pelas fichas não altera nada: presenças, check-ins, financeiro e auditoria idênticos', async () => { assert.equal(snap(), SNAP0); });
await step('servidor: professor leva 403 no financeiro e na inteligência; sem sessão leva 401', async () => {
  for (const pth of ['/api/fin/delinquency', `/api/fin/students/${TEO}`, '/api/fin/overview', '/api/intelligence/dashboard']) {
    assert.equal((await call(prof, 'GET', pth)).status, 403, 'professor em ' + pth);
    assert.equal((await call('', 'GET', pth)).status, 401, 'sem sessão em ' + pth);
    assert.equal((await call(adm, 'GET', pth)).status, 200, 'administrador em ' + pth);
  }
  const d = (await call(prof, 'GET', `/api/students/${TEO}`)).j;
  assert.ok(Array.isArray(d.checkins) && !JSON.stringify(d).match(/amount_cents|paid_cents|fin_/), 'a ficha do professor não carrega dados financeiros');
});
await step('servidor: a ficha traz o histórico de check-ins separado das presenças oficiais', async () => {
  const d = (await call(adm, 'GET', `/api/students/${ANA}`)).j;
  assert.equal(d.checkins.length, 3); assert.deepEqual(d.checkins.map(c => c.status).sort(), ['confirmed', 'pending', 'rejected']);
  assert.equal(d.lessons.length, 1, 'presença oficial é só a da chamada, não a dos check-ins');
});
await step('as recusas (403) do servidor ficam registradas na auditoria', async () => { const n = DB.raw.prepare('SELECT count(*) n FROM audit_log').get().n, base = JSON.parse(SNAP0)[5].n; assert.ok(n > base, 'recusas deveriam ser auditadas'); });
await step('sem erro de console nem de página', async () => { assert.deepEqual(errors, []); });

await browser.close();
console.log('\nADMIN EVOLUTION (CENTRO DE COMANDO + FICHA 360°) OK');
