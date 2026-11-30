// E2E do Diário de Aulas: o professor escreve e publica pelo app da equipe; o aluno lê no Portal (só aulas em que esteve).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_journal.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-diario');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, k) => new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const stu = async (name, belt, deg) => { const id = (await api(admin, 'POST', '/api/students', { name, birth_date: '1994-03-02', start_date: '2023-01-01' })).j.student.id; raw.prepare('UPDATE students SET belt = ?, degrees = ? WHERE id = ?').run(belt, deg, id); return id; };
const ANA = await stu('Ana Souza', 'azul', 2), BRUNO = await stu('Bruno Lima', 'branca', 3);
const cls = (await api(admin, 'POST', '/api/classes', { name: 'Fundamentos', weekday: 2, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: RAFA })).j;
const tech = n => raw.prepare('SELECT id FROM techniques WHERE name LIKE ? ORDER BY id LIMIT 1').get(`%${n}%`)?.id;
const L = []; // aulas passadas; a primeira fica para o professor escrever pela tela
for (const [k, title] of [[1, 'TEMA-INTERNO'], [4, ''], [8, ''], [15, ''], [36, '']]) L.push((await api(admin, 'POST', '/api/lessons', { date: addD(today, -k), start_time: '19:00', end_time: '20:30', class_id: cls.id, instructor_id: RAFA, title, notes: 'NOTA-INTERNA', student_ids: [ANA] })).j);
const LB = (await api(admin, 'POST', '/api/lessons', { date: addD(today, -2), start_time: '07:00', end_time: '08:00', instructor_id: RAFA, student_ids: [BRUNO] })).j;
const seeds = [
  [L[1], { content: 'Fuga de montada com upa e cotovelo-joelho. Drill em dupla e rola posicional de 3 minutos.', objective: 'Sair da montada sem expor o pescoço.', guidance: 'Faça 20 upas por dia no chão de casa.', movements: ['Prender o braço antes da upa', 'Ponte alta sobre o ombro'], technique_ids: [tech('Upa'), tech('cotovelo')].filter(Boolean), published: true }],
  [L[2], { content: 'Raspagem de gancho e entrada na meia-guarda. Rola livre no final.', objective: 'Raspar com a base do parceiro desmontada.', movements: ['Desequilibrar para frente'], technique_ids: [tech('gancho')].filter(Boolean), published: true }],
  [L[3], { content: 'Passagem toreando e estabilização no cem quilos.', guidance: 'Reveja o vídeo da passagem com a turma.', technique_ids: [tech('Toreando')].filter(Boolean), published: true }],
  [L[4], { content: 'Defesa de chave de braço da guarda fechada.', objective: 'Proteger os cotovelos dentro da guarda.', published: true }],
  [LB, { content: 'Aula só do Bruno: queda de quadril.', published: true }]];
for (const [l, b] of seeds) await api(admin, 'PUT', `/api/lessons/${l.id}/journal`, b);
const inviteCode = async (sid, email) => (await api(admin, 'POST', `/api/students/${sid}/portal/invite`, { kind: 'student', email })).j.issued.code;
const anaCode = await inviteCode(ANA, 'ana@x.test'), brunoCode = await inviteCode(BRUNO, 'bruno@x.test');

// ---------- navegador ----------
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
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
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[01349]|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0, cur = null;
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// ================= professor =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page;
await step('professor: aba Diário lista as aulas com a situação de cada uma', async () => {
  await P.page.goto('https://tatame.test/#diario'); await P.page.waitForSelector('.j-item');
  assert.match(await P.page.textContent('.top h1'), /Diário de aulas/);
  assert.equal(await P.page.locator('.j-item').count(), 5, 'últimos 30 dias: a aula de 36 dias atrás fica no período anterior');
  assert.match(await P.page.textContent('.j-stats'), /4\s*publicadas/);
  assert.ok(await noHScroll(P.page)); await shot(P.page, 'professor-lista-390');
});
await step('professor: escreve o diário pela tela (conteúdo, objetivo, técnicas, movimentos, orientações) e publica', async () => {
  await P.page.click(`a[href="#diario/${L[0].id}"]`); await P.page.waitForSelector('#j-form');
  assert.match(await P.page.textContent('.j-head'), /Fundamentos/); assert.match(await P.page.textContent('.j-vis'), /1 aluno presente/);
  await P.page.fill('#j-form [name=content]', 'Guarda fechada: quebra de postura, armlock e triângulo em sequência. Drill de 5 minutos e rola posicional.');
  await P.page.fill('#j-form [name=objective]', 'Encadear armlock e triângulo a partir da guarda fechada.');
  await P.page.fill('#j-q', 'Triângulo'); await P.page.waitForSelector('.j-opt'); await P.page.click('.j-opt');
  await P.page.fill('#j-q', 'armlock'); await P.page.waitForSelector('.j-opt'); await P.page.click('.j-opt');
  for (const m of ['Quebrar a postura puxando a gola', 'Ângulo de 45° antes de fechar o triângulo']) { await P.page.fill('#j-mov', m); await P.page.press('#j-mov', 'Enter'); }
  await P.page.fill('#j-form [name=guidance]', 'Revise a transição armlock → triângulo devagar, 10 vezes de cada lado.');
  assert.equal(await P.page.locator('.j-chip.tech').count(), 2); assert.equal(await P.page.locator('.j-chip:not(.tech)').count(), 2);
  await shot(P.page, 'professor-editor-390');
  await P.page.click('button[data-pub="1"]'); await P.page.waitForSelector('.toast');
  assert.match(await P.page.textContent('.toast'), /Publicado/);
  const j = raw.prepare('SELECT * FROM lesson_journal WHERE lesson_id = ?').get(L[0].id);
  assert.ok(j && j.published === 1 && JSON.parse(j.movements).length === 2 && raw.prepare('SELECT count(*) n FROM lesson_journal_techniques WHERE lesson_id = ?').get(L[0].id).n === 2);
});
await step('professor: edição no desktop', async () => {
  const D = await context({ width: 1280, height: 900 }, rafaCk); cur = D.page;
  await D.page.goto(`https://tatame.test/#diario/${L[0].id}`); await D.page.waitForSelector('#j-form');
  assert.equal(await D.page.inputValue('#j-form [name=objective]'), 'Encadear armlock e triângulo a partir da guarda fechada.');
  assert.ok(await noHScroll(D.page)); await shot(D.page, 'professor-editor-desktop');
  await D.page.goto('https://tatame.test/#diario'); await D.page.waitForSelector('.j-item'); await shot(D.page, 'professor-lista-desktop'); await D.ctx.close(); cur = P.page;
});

// ================= aluno =================
const A = await context({ width: 390, height: 844 }); cur = A.page;
await step('aluna: Diário no portal com várias aulas, agrupadas por mês, mais recente primeiro', async () => {
  // convite por LINK de 72h (o código foi desativado): abre o link e cria a senha
  await A.page.goto('https://tatame.test/aluno/#/convite?token=' + anaCode); await A.page.waitForSelector('#f-inv');
  await A.page.fill('#f-inv [name=password]', 'luta-limpa-2026'); await A.page.fill('#f-inv [name=confirm]', 'luta-limpa-2026'); await A.page.click('#f-inv button[type=submit]');
  await A.page.waitForSelector('.hero'); await A.page.click('.nav a[href="#/diario"]'); await A.page.waitForSelector('.j-card');
  assert.equal(await A.page.locator('.j-card').count(), 5, '5 aulas publicadas em que a Ana esteve');
  const dates = await A.page.$$eval('.j-card', cs => cs.map(c => c.getAttribute('href')));
  assert.ok(dates[0].endsWith(L[0].id), 'a mais recente primeiro');
  const t = await A.page.textContent('#view-body');
  assert.ok(!/TEMA-INTERNO|NOTA-INTERNA|Bruno|queda de quadril/.test(t), 'sem tema/nota internos nem aula do Bruno');
  assert.ok(await noHScroll(A.page)); await shot(A.page, 'aluno-diario-390');
});
await step('aluna: detalhe da aula com objetivo, conteúdo, técnicas, movimentos e orientação', async () => {
  await A.page.click(`.j-card[href="#/diario/${L[0].id}"]`); await A.page.waitForSelector('.j-goal');
  assert.match(await A.page.textContent('.j-goal'), /Encadear armlock/);
  assert.match(await A.page.textContent('#view-body'), /Guarda fechada: quebra de postura/);
  assert.equal(await A.page.locator('.j-moves li').count(), 2);
  assert.match(await A.page.textContent('.j-guide'), /Revise a transição/);
  assert.match(await A.page.textContent('.j-hero'), /Professor Rafael/);
  assert.ok(await noHScroll(A.page)); await shot(A.page, 'aluno-detalhe-390');
  await A.page.click('.j-back'); await A.page.waitForSelector('.j-card');
});
await step('aluna: id de aula alheia na URL mostra "não encontrado" (servidor devolve 404)', async () => {
  await A.page.goto(`https://tatame.test/aluno/#/diario/${LB.id}`); await A.page.waitForSelector('#view-body .card');
  assert.match(await A.page.textContent('#view-body'), /Registro não encontrado/);
  assert.ok(!/queda de quadril/.test(await A.page.textContent('#view-body')));
});
await step('aluna: desktop com lista e detalhe', async () => {
  const D = await context({ width: 1280, height: 900 }); cur = D.page;
  await D.page.goto('https://tatame.test/aluno/'); await D.page.waitForSelector('#f-login');
  await D.page.fill('#f-login [name=email]', 'ana@x.test'); await D.page.fill('#f-login [name=password]', 'luta-limpa-2026'); await D.page.click('#f-login button[type=submit]');
  await D.page.waitForSelector('.hero'); await D.page.click('.nav a[href="#/diario"]'); await D.page.waitForSelector('.j-card');
  assert.ok(await noHScroll(D.page)); await shot(D.page, 'aluno-diario-desktop');
  await D.page.click(`.j-card[href="#/diario/${L[1].id}"]`); await D.page.waitForSelector('.j-goal'); await shot(D.page, 'aluno-detalhe-desktop'); await D.ctx.close(); cur = A.page;
});
await step('outro aluno vê só as aulas dele; sem registros, estado vazio', async () => {
  const B = await context({ width: 390, height: 844 }); cur = B.page;
  // convite por LINK de 72h (o código foi desativado): abre o link e cria a senha
  await B.page.goto('https://tatame.test/aluno/#/convite?token=' + brunoCode); await B.page.waitForSelector('#f-inv');
  await B.page.fill('#f-inv [name=password]', 'luta-limpa-2026'); await B.page.fill('#f-inv [name=confirm]', 'luta-limpa-2026'); await B.page.click('#f-inv button[type=submit]');
  await B.page.waitForSelector('.hero'); await B.page.click('.nav a[href="#/diario"]'); await B.page.waitForSelector('.j-card');
  assert.equal(await B.page.locator('.j-card').count(), 1); assert.ok(!/Guarda fechada|Fuga de montada/.test(await B.page.textContent('#view-body')));
  await api(admin, 'PUT', `/api/lessons/${LB.id}/journal`, { content: 'Aula só do Bruno: queda de quadril.', published: false });
  await B.page.click('.nav a[href="#/inicio"]'); await B.page.click('.nav a[href="#/diario"]'); await B.page.waitForSelector('.j-empty');
  assert.match(await B.page.textContent('.j-empty'), /Nenhum registro ainda/); await shot(B.page, 'aluno-diario-vazio'); await B.ctx.close(); cur = A.page;
});
await step('erro da API no diário e recuperação', async () => {
  let fail = true;
  await A.page.route('**/api/portal/students/*/journal*', r => fail ? (fail = false, r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Erro interno. Tente de novo."}' })) : r.fallback());
  await A.page.click('.nav a[href="#/inicio"]'); await A.page.click('.nav a[href="#/diario"]'); await A.page.waitForSelector('[data-act=retry]');
  await A.page.click('[data-act=retry]'); await A.page.waitForSelector('.j-card');
});
await step('nenhum erro de console ou de página', async () => { assert.deepEqual(errors.filter(e => !/status of 500/.test(e)), []); });
await browser.close();
console.log('\nE2E DIÁRIO OK · capturas em ' + SHOTS);
