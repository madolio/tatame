// E2E do Portal do Aluno (P5): entrada, ativação por convite, sair, sessão expirada e revogada, isolamento das sessões,
// seletor do responsável e layout em 390 px e desktop. Service worker bloqueado no contexto (mesma correção do tests/e2e.mjs).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_portal.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const launch = () => chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-portal');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
// Como o Pages: /pasta/ serve /pasta/index.html.
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };

// ---------- cenário pela API da equipe ----------
let staffCk = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined }), env);
  if (r.headers.get('set-cookie') && !staffCk) staffCk = r.headers.get('set-cookie').split(';')[0];
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};
await api('POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP });
const stu = async (name, birth) => (await api('POST', '/api/students', { name, birth_date: birth, start_date: '2024-01-01' })).student.id;
const ANA = await stu('Ana Adulta', yearsAgo(30)), TEO = await stu('Teo Menor', yearsAgo(12)), LU = await stu('Lu Menor', yearsAgo(9)), BRUNO = await stu('Bruno Outro', yearsAgo(40)), MIA = await stu('Mia Quinze', yearsAgo(15));
// P6: grade (uma turma por dia da semana), aulas passadas com presença, professor responsável, faixas e um cancelamento.
const dn = s => Date.parse(s + 'T00:00:00Z') / 864e5, addD = (s, k) => new Date((dn(s) + k) * 864e5).toISOString().slice(0, 10);
const MONDAY = addD(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7));
await api('POST', '/api/staff', { name: 'Professor Rafael', email: 'rafael@x.test', password: 'senhaprof1', role: 'professor' });
const RAFAEL = raw.prepare("SELECT id FROM staff WHERE email = 'rafael@x.test'").get().id;
const classes = []; for (let wd = 0; wd < 7; wd++) classes.push((await api('POST', '/api/classes', { name: 'Fundamentos', weekday: wd, start_time: '23:00', end_time: '23:59', modality: 'gi', level: 'todos', instructor_id: RAFAEL })).id);
const PREV_FRI = addD(MONDAY, -3), OLD = addD(today, -20), CANCEL_DAY = addD(MONDAY, 9);
await api('POST', '/api/lessons', { date: PREV_FRI, start_time: '07:00', end_time: '08:00', class_id: classes[5], title: 'TEMA-INTERNO', student_ids: [ANA, TEO] });
await api('POST', '/api/lessons', { date: OLD, start_time: '07:00', end_time: '08:00', student_ids: [ANA] });
raw.prepare("UPDATE students SET belt = 'azul', degrees = 2 WHERE id = ?").run(ANA);
raw.prepare("UPDATE students SET belt = 'cinza', degrees = 1 WHERE id = ?").run(TEO);
raw.prepare('INSERT INTO student_instructors (id, student_id, staff_id, since) VALUES (?, ?, ?, ?)').run(randomUUID(), ANA, RAFAEL, addD(today, -100));
raw.prepare("INSERT INTO agenda_exceptions (id, kind, date, class_id, reason) VALUES (?, 'cancel', ?, ?, 'MOTIVO-INTERNO')").run(randomUUID(), CANCEL_DAY, classes[new Date(CANCEL_DAY + 'T00:00:00Z').getUTCDay()]);
const invite = async (sid, body) => (await api('POST', `/api/students/${sid}/portal/invite`, body)).issued;
const anaInv = await invite(ANA, { kind: 'student', email: 'ana@x.test' });
// O segundo vínculo de uma conta ainda não ativada reemite o convite (o primeiro código deixa de valer): vale o último.
await invite(TEO, { kind: 'guardian', email: 'mae@x.test', name: 'Mãe dos Dois' }); const maeInv = await invite(LU, { kind: 'guardian', email: 'mae@x.test', name: 'Mãe dos Dois' });
// Conta própria de menor: a equipe não consegue emitir (política fechada); para provar a tela, o convite entra direto no banco.
const { createHash } = await import('node:crypto'); const { generateCode: inviteCode, normalizeCode } = await import('../tools/reset-code.mjs');
const miaAcc = randomUUID(), miaCode = inviteCode();
raw.prepare("INSERT INTO portal_accounts (id, kind, name, email) VALUES (?, 'student', 'Mia Quinze', 'mia@x.test')").run(miaAcc);
raw.prepare("INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?, ?, ?, 'self')").run(randomUUID(), miaAcc, MIA);
raw.prepare('INSERT INTO portal_invites (id, account_id, code_hash, expires_at) VALUES (?, ?, ?, ?)').run(randomUUID(), miaAcc, createHash('sha256').update('tatame-portal-invite:' + normalizeCode(miaCode)).digest('hex'), new Date(Date.now() + 3600e3).toISOString());
const PW = 'luta-limpa-2026';

// ---------- navegador ----------
const browser = await launch();
const errors = [], requested = [];
async function context(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    requested.push(u.pathname);
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of (40[01349]|500)|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0;
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | '));
  await page.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); console.log('     tela:', await page.evaluate(() => location.hash + ' | ' + document.body.innerText.replace(/\s+/g, ' ').slice(0, 240)).catch(() => '?'));
  await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const errText = page => page.locator('#err .alert').textContent({ timeout: 5000 });
async function fillActivate(page, email, code, pw = PW) {
  await page.fill('#f-act [name=email]', email); await page.fill('#f-act [name=code]', code);
  await page.fill('#f-act [name=password]', pw); await page.fill('#f-act [name=confirm]', pw); await page.evaluate(() => { const e = document.querySelector('#err'); if (e) e.innerHTML = ''; }); await page.click('#f-act button[type=submit]');
}
async function login(page, email, pw = PW) { await page.fill('#f-login [name=email]', email); await page.fill('#f-login [name=password]', pw); await page.evaluate(() => { const e = document.querySelector('#err'); if (e) e.innerHTML = ''; }); await page.click('#f-login button[type=submit]'); }

const M = await context({ width: 390, height: 844 }), page = M.page;

await step('/aluno redireciona para /aluno/ e abre a tela de entrada, sem o app da equipe', async () => {
  // O Playwright não segue redirecionamento devolvido por route.fulfill: o 308 é conferido direto no Worker.
  const r = await W.fetch(new Request('https://tatame.test/aluno'), env);
  assert.ok(r.status === 308 && r.headers.get('location') === '/aluno/', '/aluno = 308 para /aluno/');
  await page.goto('https://tatame.test/aluno/');
  await page.waitForSelector('#f-login');
  assert.ok((await page.textContent('h1')).includes('na palma da mão'));
  assert.ok(!requested.some(p => ['/app.js', '/agenda.js', '/app.css', '/sw.js'].includes(p)), 'o portal não carrega arquivos do app da equipe');
  assert.ok(await noHScroll(page)); await shot(page, 'entrar-390');
});
await step('ativação com código errado: mensagem genérica e campos de senha limpos', async () => {
  await page.click('a[href="#/ativar"]'); await page.waitForSelector('#f-act');
  await fillActivate(page, 'ana@x.test', 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A');
  assert.match(await errText(page), /Convite inválido ou expirado/);
  assert.equal(await page.inputValue('#f-act [name=password]'), ''); await shot(page, 'ativar-erro');
});
await step('senhas diferentes: recusado no navegador, sem gastar tentativa', async () => {
  await page.fill('#f-act [name=email]', 'ana@x.test'); await page.fill('#f-act [name=code]', anaInv.code);
  await page.fill('#f-act [name=password]', PW); await page.fill('#f-act [name=confirm]', PW + 'x'); await page.evaluate(() => { const e = document.querySelector('#err'); if (e) e.innerHTML = ''; }); await page.click('#f-act button[type=submit]');
  assert.match(await errText(page), /não conferem/);
  assert.equal(raw.prepare('SELECT attempts FROM portal_invites WHERE account_id = (SELECT id FROM portal_accounts WHERE email = ?) AND used_at IS NULL').get('ana@x.test').attempts, 1);
});
await step('convite vencido: mesma mensagem genérica', async () => {
  const exp = await invite(BRUNO, { kind: 'student', email: 'bruno@x.test' });
  raw.prepare("UPDATE portal_invites SET expires_at = ? WHERE account_id = (SELECT id FROM portal_accounts WHERE email = 'bruno@x.test')").run(new Date(Date.now() - 60e3).toISOString());
  await page.fill('#f-act [name=code]', ''); await fillActivate(page, 'bruno@x.test', exp.code);
  assert.match(await errText(page), /Convite inválido ou expirado/);
});
await step('conta própria de menor de 18: bloqueada com a mensagem de acesso indisponível (política atual)', async () => {
  await fillActivate(page, 'mia@x.test', miaCode);
  assert.match(await errText(page), /não está disponível para esta conta/); await shot(page, 'ativar-menor');
});
await step('ativação certa: entra no portal, formulário limpo, nada sensível no armazenamento do navegador', async () => {
  await fillActivate(page, 'ana@x.test', anaInv.code);
  await page.waitForSelector('main.view h1');
  assert.match(await page.textContent('main.view h1'), /Olá, Ana/);
  assert.match(await page.textContent('.alert.ok'), /Acesso ativado/);
  const st = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage }, c: document.cookie }));
  assert.ok(!st.includes(anaInv.code) && !st.includes(PW) && !st.includes('tatame_pid'), 'sem código, senha ou cookie de sessão acessível ao JS');
  assert.ok(await noHScroll(page)); await shot(page, 'inicio-390');
});
await step('navegação inferior: cinco seções, a atual marcada, sem rolagem lateral', async () => {
  for (const [k, t] of [['agenda', 'Agenda'], ['presenca', 'Presença'], ['progresso', 'Progresso'], ['perfil', 'Perfil'], ['inicio', 'Olá']]) {
    await page.click(`.nav a[href="#/${k}"]`); await page.waitForFunction(x => document.querySelector('main.view h1')?.textContent.includes(x), t);
    assert.equal(await page.getAttribute(`.nav a[href="#/${k}"]`, 'aria-current'), 'page');
  }
  const box = await page.locator('.nav').boundingBox(); assert.ok(box.y + box.height >= 843 && box.height < 100, 'barra fixa no rodapé');
  await page.click('.nav a[href="#/perfil"]'); await page.waitForSelector('[data-act=logout]'); await shot(page, 'perfil-390');
});
// ================= P6: Início e Agenda =================
const agendaCalls = []; page.on('request', r => { const u = new URL(r.url()); if (/\/agenda$/.test(u.pathname)) agendaCalls.push(u.searchParams.get('from') + '|' + u.searchParams.get('to')); });
const bodyText = () => page.textContent('#view-body');
await step('início: faixa, graus, presença, progresso, próximas aulas e professor, conforme a API', async () => {
  await page.click('.nav a[href="#/inicio"]'); await page.waitForSelector('.hero');
  const d = await W.fetch(new Request(`https://tatame.test/api/portal/students/${ANA}`, { headers: { cookie: (await page.context().cookies()).filter(c => c.name === 'tatame_pid').map(c => c.name + '=' + c.value).join('') } }), env).then(r => r.json());
  assert.equal(await page.textContent('.hero-title'), 'Faixa azul · 2 graus');
  assert.equal(await page.locator('.belt-tip i').count(), 2);
  assert.match(await page.textContent('.teacher'), /Professor Rafael/);
  const stats = await page.$$eval('.stat-n', e => e.map(x => x.textContent));
  assert.deepEqual(stats.slice(0, 3), [String(d.attendance.last_30d), String(d.attendance.weekly_avg).replace('.', ','), String(d.attendance.total)]);
  assert.equal(d.attendance.total, 2);
  assert.match(await page.textContent('.prog-top'), new RegExp(d.progress.pct + '%'));
  assert.equal(await page.locator('.lesson').count(), d.next_lessons.length); assert.ok(d.next_lessons.length > 0);
  assert.match(await page.textContent('.lessons'), /Fundamentos/);
  const t = await bodyText(); assert.ok(!/TEMA-INTERNO|MOTIVO-INTERNO|rafael@/.test(t), 'nada interno na tela');
  assert.ok(await noHScroll(page)); await shot(page, 'p6-inicio-390');
});
await step('agenda: semana atual (segunda a domingo), 7 dias por consulta, hoje destacado', async () => {
  agendaCalls.length = 0;
  await page.click('.sec-head a[href="#/agenda"]');
  await page.waitForSelector('.week .day');
  assert.equal(await page.locator('.week .day').count(), 7);
  assert.match(await page.textContent('.week-label'), /Esta semana/);
  assert.equal(await page.locator('.day.today').count(), 1);
  const [f, t] = agendaCalls.at(-1).split('|'); assert.equal(f, MONDAY); assert.equal(dn(t) - dn(f), 6);
  assert.ok(await noHScroll(page)); await shot(page, 'p6-agenda-390');
});
await step('agenda: semana passada mostra a aula realizada com "Você foi"; tema interno não aparece', async () => {
  await page.click('[data-act=week][data-d="-1"]'); await page.waitForFunction(() => document.querySelector('.week-label')?.textContent.includes('Semana passada'));
  const slot = page.locator('.slot.mine'); assert.equal(await slot.count(), 1);
  assert.match(await slot.textContent(), /07:00.*Fundamentos.*Você foi.*Realizada/s);
  assert.match(await page.textContent('.week-sum'), /você esteve em 1/);
  assert.ok(!/TEMA-INTERNO/.test(await bodyText())); await shot(page, 'p6-agenda-passada');
});
await step('agenda: próxima semana mostra a aula cancelada, sem o motivo; "Voltar para esta semana" funciona', async () => {
  await page.click('[data-act=week][data-d="0"]'); await page.waitForFunction(() => document.querySelector('.week-label')?.textContent.includes('Esta semana'));
  await page.click('[data-act=week][data-d="1"]'); await page.waitForFunction(() => document.querySelector('.week-label')?.textContent.includes('Próxima semana'));
  const off = page.locator('.slot.st-off'); assert.equal(await off.count(), 1);
  assert.match(await off.textContent(), /Cancelada/); assert.ok(!/MOTIVO-INTERNO/.test(await bodyText()));
  await shot(page, 'p6-agenda-cancelada');
});
await step('agenda: navegação limitada a 6 semanas para frente e para trás; cada consulta dentro do limite da API', async () => {
  for (let i = 0; i < 8; i++) { const b = page.locator('[data-act=week][data-d="1"]'); if (await b.isDisabled()) break; await b.click(); await page.waitForSelector('.week .day'); }
  assert.ok(await page.locator('[data-act=week][data-d="1"]').isDisabled()); assert.match(await page.textContent('.week-label'), /Daqui a 6 semanas/);
  await page.click('[data-act=week][data-d="0"]');
  for (let i = 0; i < 8; i++) { const b = page.locator('[data-act=week][data-d="-1"]'); if (await b.isDisabled()) break; await b.click(); await page.waitForSelector('.week .day'); }
  assert.match(await page.textContent('.week-label'), /Há 6 semanas/);
  assert.ok(agendaCalls.every(x => { const [f, t] = x.split('|'); return dn(t) - dn(f) === 6 && new Date(f + 'T00:00:00Z').getUTCDay() === 1; }), 'sempre 7 dias, começando na segunda');
});
await step('agenda: semana sem aulas mostra "Sem aulas" em cada dia', async () => {
  // Há 6 semanas a grade ainda não existia (turmas criadas hoje) e não há aula gravada: semana vazia.
  assert.equal(await page.locator('.day-empty').count(), 7); assert.match(await page.textContent('.week-sum'), /^0 aulas/);
  await shot(page, 'p6-agenda-vazia'); await page.click('[data-act=week][data-d="0"]'); await page.waitForSelector('.day.today');
});
await step('período fora do limite e datas inválidas: a API recusa (400)', async () => {
  const ck = (await page.context().cookies()).filter(c => c.name === 'tatame_pid').map(c => c.name + '=' + c.value).join('');
  for (const qs of [`from=${today}&to=${addD(today, 42)}`, 'from=2026-02-30&to=2026-03-01', `from=${today}&to=${addD(today, -1)}`, 'from=x&to=y'])
    assert.equal((await W.fetch(new Request(`https://tatame.test/api/portal/students/${ANA}/agenda?${qs}`, { headers: { cookie: ck } }), env)).status, 400, qs);
});
await step('erro da API: mensagem com "Tentar de novo" e recuperação', async () => {
  let fail = true;
  await page.route('**/api/portal/students/*/agenda*', route => fail ? (fail = false, route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Erro interno. Tente de novo."}' })) : route.fallback());
  await page.click('[data-act=week][data-d="1"]');
  await page.waitForSelector('[data-act=retry]'); assert.match(await bodyText(), /Não foi possível carregar/); await shot(page, 'p6-erro');
  await page.click('[data-act=retry]'); await page.waitForSelector('.week .day');
  await page.unroute('**/api/portal/students/*/agenda*'); await page.click('[data-act=week][data-d="0"]'); await page.waitForSelector('.day.today');
});

await step('convite já usado: não ativa de novo', async () => {
  const other = await context({ width: 390, height: 844 });
  await other.page.goto('https://tatame.test/aluno/#/ativar'); await other.page.waitForSelector('#f-act');
  await fillActivate(other.page, 'ana@x.test', anaInv.code, 'outra-senha-boa-9');
  assert.match(await errText(other.page), /Convite inválido ou expirado/); await other.ctx.close();
});
await step('sair: volta para a entrada e a sessão acaba no servidor', async () => {
  await page.click('.nav a[href="#/perfil"]'); await page.click('[data-act=logout]'); await page.waitForSelector('#f-login');
  assert.match(await page.textContent('.alert.info'), /Você saiu/);
  assert.equal(raw.prepare("SELECT count(*) n FROM portal_sessions WHERE account_id = (SELECT id FROM portal_accounts WHERE email = 'ana@x.test')").get().n, 0);
  await page.goto('https://tatame.test/aluno/#/inicio'); await page.waitForSelector('#f-login');
});
await step('login com senha errada: erro e senha apagada; login certo: entra', async () => {
  await login(page, 'ana@x.test', 'senha-errada-123'); assert.match(await errText(page), /E-mail ou senha incorretos/);
  assert.equal(await page.inputValue('#f-login [name=password]'), '');
  await login(page, 'ana@x.test'); await page.waitForSelector('main.view h1');
});
await step('sessão expirada no servidor: na próxima tela, volta para a entrada com aviso', async () => {
  raw.prepare("UPDATE portal_sessions SET expires_at = ? WHERE account_id = (SELECT id FROM portal_accounts WHERE email = 'ana@x.test')").run(new Date(Date.now() - 1000).toISOString());
  await page.click('.nav a[href="#/agenda"]'); await page.waitForSelector('#f-login');
  assert.match(await page.textContent('.alert.info'), /sessão terminou/); await shot(page, 'sessao-expirada');
});
await step('acesso revogado pela equipe: a sessão aberta cai na troca de tela', async () => {
  await login(page, 'ana@x.test'); await page.waitForSelector('main.view h1');
  const acc = raw.prepare("SELECT id FROM portal_accounts WHERE email = 'ana@x.test'").get().id;
  await api('POST', `/api/portal/accounts/${acc}/revoke`);
  await page.click('.nav a[href="#/progresso"]'); await page.waitForSelector('#f-login');
  assert.match(await page.textContent('.alert.info'), /sessão terminou/);
  await login(page, 'ana@x.test'); assert.match(await errText(page), /não está disponível|incorretos/);
});
await step('sessão da equipe não autentica o portal (e o portal não chama rotas da equipe)', async () => {
  const s = await context({ width: 390, height: 844 });
  const [name, value] = staffCk.split('=');
  await s.ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  requested.length = 0;
  await s.page.goto('https://tatame.test/aluno/'); await s.page.waitForSelector('#f-login');
  assert.ok(!requested.some(p => p.startsWith('/api/') && !p.startsWith('/api/portal/') && p !== '/api/status'), 'nenhuma rota da equipe chamada');
  await s.ctx.close();
});
await step('responsável: seletor só com os filhos vinculados; id adulterado no navegador é ignorado', async () => {
  await page.click('a[href="#/ativar"]'); await page.waitForSelector('#f-act'); await fillActivate(page, 'mae@x.test', maeInv.code);
  await page.waitForSelector('#pick', { state: 'attached' });
  const opts = await page.$$eval('#pick option', o => o.map(x => x.textContent).sort());
  assert.deepEqual(opts, ['Lu Menor', 'Teo Menor']);
  await page.selectOption('#pick', LU); await page.waitForFunction(() => document.querySelector('.who .nm').textContent === 'Lu Menor');
  await page.evaluate(id => sessionStorage.setItem('tp-sid', id), BRUNO); await page.reload(); await page.waitForSelector('#pick', { state: 'attached' });
  assert.ok(['Lu Menor', 'Teo Menor'].includes(await page.textContent('.who .nm')), 'aluno fora dos vínculos não é escolhido');
  await shot(page, 'responsavel-390');
});
await step('responsável: trocar de aluno atualiza início e agenda com os dados do aluno escolhido', async () => {
  await page.click('.nav a[href="#/inicio"]'); await page.waitForSelector('#pick', { state: 'attached' });
  await page.selectOption('#pick', TEO); await page.waitForFunction(() => document.querySelector('.hero-title')?.textContent === 'Faixa cinza · 1 grau');
  assert.equal(await page.locator('.stat-n').nth(2).textContent(), '1');
  await page.selectOption('#pick', LU); await page.waitForFunction(() => document.querySelector('.hero-title')?.textContent === 'Faixa branca');
  assert.equal(await page.locator('.stat-n').nth(2).textContent(), '0'); assert.match(await page.textContent('.stats'), /nenhuma ainda/);
  await page.click('.nav a[href="#/agenda"]'); await page.waitForSelector('.week .day'); await page.click('[data-act=week][data-d="-1"]');
  await page.waitForFunction(() => document.querySelector('.week-label')?.textContent.includes('Semana passada'));
  assert.equal(await page.locator('.slot.mine').count(), 0, 'Lu não esteve na aula da semana passada');
  await page.selectOption('#pick', TEO); await page.waitForFunction(() => document.querySelectorAll('.slot.mine').length === 1);
  await shot(page, 'p6-responsavel-agenda'); await page.click('[data-act=week][data-d="0"]'); await page.waitForSelector('.day.today');
});
await step('vínculo revogado: o filho some do seletor na troca de tela', async () => {
  const link = raw.prepare("SELECT id FROM portal_links WHERE student_id = ? AND relation = 'guardian' AND revoked_at IS NULL").get(LU).id;
  await api('POST', `/api/portal/links/${link}/revoke`);
  await page.click('.nav a[href="#/inicio"]'); await page.waitForFunction(() => !document.querySelector('#pick') && document.querySelector('.who .nm').textContent === 'Teo Menor');
});

const D = await context({ width: 1280, height: 800 });
await step('desktop: barra lateral à esquerda, conteúdo centralizado, sem rolagem lateral', async () => {
  await D.page.goto('https://tatame.test/aluno/'); await D.page.waitForSelector('#f-login'); await shot(D.page, 'entrar-desktop');
  await login(D.page, 'mae@x.test'); await D.page.waitForSelector('main.view h1');
  const nav = await D.page.locator('.nav').boundingBox(), main = await D.page.locator('main.view').boundingBox();
  assert.ok(nav.x === 0 && nav.width < 300 && nav.height >= 790 && main.x >= nav.width, 'navegação lateral');
  assert.ok(await D.page.isVisible('.side-brand'));
  assert.ok(await noHScroll(D.page)); await shot(D.page, 'inicio-desktop');
});

await step('nenhum erro de console ou de página', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log('\nE2E PORTAL OK · capturas em ' + SHOTS);
