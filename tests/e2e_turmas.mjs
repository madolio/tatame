// E2E de Gestão de Turmas e Matrículas no Chrome real (360px mobile e 1280px desktop):
//   - cria turma com duração e capacidade máxima;
//   - matricula alunos até lotar, inclui aluno na lista de espera;
//   - valida integração na Agenda, na Chamada ("Marcar matriculados") e na Ficha do Aluno;
//   - cancela matrícula com promoção automática do 1º da lista de espera;
//   - confere responsividade sem rolagem lateral e ausência de erros de console/página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_turmas.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-turmas');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js')
    ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } })
    : new Response('nf', { status: 404 });
} } };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const wdToday = new Date(today + 'T00:00:00Z').getUTCDay();
let staffCk = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined }), env);
  if (r.headers.get('set-cookie') && !staffCk) staffCk = r.headers.get('set-cookie').split(';')[0];
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};
await api('POST', '/api/setup', { academy_name: 'Academia Tatame', name: 'Prof. Carlos', email: 'carlos@x.test', password: 'cordafina-71', setup_code: SETUP });
const ANA = (await api('POST', '/api/students', { name: 'Ana Paula', start_date: '2025-01-10' })).student.id;
const BRUNO = (await api('POST', '/api/students', { name: 'Bruno Lima', start_date: '2025-01-10' })).student.id;
const CARLA = (await api('POST', '/api/students', { name: 'Carla Souza', start_date: '2025-01-10' })).student.id;

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  const [name, value] = staffCk.split('=');
  await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of (40[01349]|500)|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); }
};

const M = await context({ width: 360, height: 780 }), page = M.page;
let classId = '';

await step('Turmas (360px): cadastra turma com duração sincronizada e capacidade máxima 2', async () => {
  await page.goto('https://tatame.test/#turmas');
  await page.waitForSelector('h1:has-text("Turmas e matrículas")');
  await page.click('button:has-text("Nova turma")');
  await page.waitForSelector('#cls');
  await page.fill('#cls [name=name]', 'Fundamentos 19h');
  await page.selectOption('#cls [name=weekday]', String(wdToday));
  await page.fill('#cls [name=start_time]', '19:00');
  await page.selectOption('#cls [name=duration_preset]', '90');
  assert.equal(await page.inputValue('#cls [name=end_time]'), '20:30', 'duração 90 min calcula término 20:30');
  await page.fill('#cls [name=max_capacity]', '2');
  await page.click('#cls button:not([type=button])');
  await page.waitForSelector('.tm-card:has-text("Fundamentos 19h")');
  assert.match(await page.textContent('.tm-card'), /0\/2 · 2 vagas/);
  assert.ok(await noHScroll(page), '#turmas sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '01-turmas-lista-360.png'), fullPage: true });
});

await step('Detalhe da turma (360px): matricula 2 alunos até lotar e inclui 3º na lista de espera', async () => {
  await page.click('.tm-card-link');
  await page.waitForSelector('.tm-hero');
  classId = (await page.evaluate(() => location.hash)).replace('#turma/', '');
  for (const stuName of ['Ana Paula', 'Bruno Lima']) {
    await page.click('[data-act=tm-enroll-open]');
    await page.waitForSelector('#tm-pick-list');
    await page.click(`#tm-pick-list .tm-pick:has-text("${stuName}")`);
    await page.click('#tm-enr-btn');
    await page.waitForSelector(`#tm-enrolled-list:has-text("${stuName}")`);
  }
  assert.match(await page.textContent('.tm-hero'), /Adicionar à espera/);
  // 3º aluno vai para lista de espera
  await page.click('[data-act=tm-enroll-open]');
  await page.waitForSelector('.tm-warn-box');
  await page.click('#tm-pick-list .tm-pick:has-text("Carla Souza")');
  await page.click('#tm-enr-btn');
  await page.waitForSelector('#tm-waitlist:has-text("Carla Souza")');
  assert.match(await page.textContent('#tm-waitlist'), /1º.*Carla Souza/s);
  assert.ok(await noHScroll(page), '#turma/<id> sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '02-turma-detalhe-360.png'), fullPage: true });
});

await step('Integração com Chamada: botão "Marcar matriculados" preenche presença sem duplicar estrutura', async () => {
  await page.click('[data-act=lesson-new]');
  await page.waitForSelector('[data-act=att-mark-enrolled]');
  await page.click('[data-act=att-mark-enrolled]');
  assert.match(await page.textContent('#att-count'), /2 presentes/);
  await page.click('[data-act=lesson-save]');
  await page.waitForSelector('.toast');
  const attCount = DB.raw.prepare('SELECT count(*) n FROM attendance').get().n;
  assert.equal(attCount, 2, '2 presenças salvas na tabela attendance oficial');
});

await step('Integração com Agenda e Ficha do Aluno: vagas visíveis na Agenda e aba Turmas na Ficha', async () => {
  await page.goto('https://tatame.test/#aulas');
  await page.waitForSelector('.ag-item');
  assert.match(await page.textContent('.ag-item'), /2\/2 vagas · Lotada · 1 na espera/);
  await page.goto(`https://tatame.test/#aluno/${ANA}`);
  await page.waitForSelector('[data-act=detail-tab][data-id=turmas]');
  await page.click('[data-act=detail-tab][data-id=turmas]');
  await page.waitForSelector('.tab-body:has-text("Fundamentos 19h")');
  assert.match(await page.textContent('.tab-body'), /Matriculado/);
  assert.ok(await noHScroll(page), 'Ficha do aluno > Turmas sem rolagem lateral em 360px');
});

await step('Cancelamento com promoção automática: cancela Ana e promove Carla da lista de espera', async () => {
  await page.goto(`https://tatame.test/#turma/${classId}`);
  await page.waitForSelector('#tm-enrolled-list:has-text("Ana Paula")');
  await page.locator('#tm-enrolled-list .tm-erow', { hasText: 'Ana Paula' }).locator('[data-act=tm-cancel]').click();
  await page.waitForSelector('#tm-can-form input[name=promote]');
  await page.click('#tm-can-form button[type=submit]');
  await page.waitForSelector('#tm-enrolled-list:has-text("Carla Souza")');
  assert.ok(!(await page.textContent('#tm-enrolled-list')).includes('Ana Paula'));
  assert.equal(await page.locator('#tm-waitlist').count(), 0, 'fila de espera zerada após promoção');
});

await step('Desktop (1280px): #turmas (lista e grade) e #turma/<id> sem rolagem lateral', async () => {
  const D = await context({ width: 1280, height: 860 });
  await D.page.goto('https://tatame.test/#turmas');
  await D.page.waitForSelector('.tm-card');
  assert.ok(await noHScroll(D.page));
  await D.page.screenshot({ path: path.join(SHOTS, '03-turmas-desktop.png'), fullPage: true });
  await D.page.click('[data-act=tm-view][data-id=grade]');
  await D.page.waitForSelector('.tm-week');
  assert.ok(await noHScroll(D.page));
  await D.page.goto(`https://tatame.test/#turma/${classId}`);
  await D.page.waitForSelector('.tm-hero');
  assert.ok(await noHScroll(D.page));
  await D.ctx.close();
});

await step('nenhum erro de console ou página', async () => {
  assert.deepEqual(errors, []);
});

await M.ctx.close(); await browser.close();
console.log('\nE2E TURMAS E MATRÍCULAS OK · capturas em ' + SHOTS);
