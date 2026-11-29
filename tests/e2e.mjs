import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
// Navegador: TATAME_CHROME aponta para um Chrome/Chromium local (usa playwright-core); sem ele, usa o pacote playwright.
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const launch = () => chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
// Worker com a prévia de exclusão (P3-3): o local, ou o do backend de referência antes da integração (tests/worker_ref.mjs).
const W = (await (await import('./worker_ref.mjs')).loadWorker()).W;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); const f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname); return fs.existsSync(f) && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const ago = d => new Date(Date.parse(today) - d * 864e5).toISOString().slice(0, 10);

// chamada direta à API (para popular dados realistas), com o cookie do navegador
let apiCookie = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: apiCookie }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};

const browser = await launch();
// Service worker bloqueado: as requisições feitas por ele não passam pelo ctx.route abaixo e iriam para o host
// fictício tatame.test (falha intermitente na configuração inicial). O service worker é testado em tests/pwa_browser.mjs,
// com servidor HTTP real.
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
const errors = [];
await ctx.route('**/*', async route => {
  const req = route.request(), u = new URL(req.url());
  if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  const headers = await req.allHeaders();
  const r = await W.fetch(new Request(req.url(), { method: req.method(), headers, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
  const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
  // Vários Set-Cookie (sessão + aparelho conhecido): o forEach os junta com vírgula; o Playwright quer um por linha.
  const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
  await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
});
const page = await ctx.newPage();
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error' && !/Content Security Policy|fonts|status of 40[019]|Já existe uma chamada desta turma neste dia/.test(m.text())) errors.push('console: ' + m.text()); });
const shot = n => page.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true });
const clear = () => page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
const toastText = async () => (await page.locator('.toast').last().textContent({ timeout: 5000 })).trim();
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 3).join(' | ')); await shot('fail-' + name.replace(/\W+/g, '_')); await browser.close(); process.exit(1); } };

await step('configuração inicial', async () => {
  await page.goto('https://tatame.test/');
  await page.waitForSelector('text=Primeiro acesso');
  await page.fill('[name=setup_code]', SETUP.toLowerCase()); await page.fill('[name=academy_name]', 'Academia Exemplo BJJ'); await page.fill('[name=name]', 'Prof. Carlos'); await page.fill('[name=email]', 'carlos@exemplo.com'); await page.fill('[name=password]', 'curta');
  await page.click('button[type=submit]'); await page.waitForSelector('text=pelo menos 10 caracteres');
  await page.fill('[name=password]', 'kimono-azul-26');
  await page.click('button[type=submit]');
  await page.waitForSelector('#main h1:has-text("Academia Exemplo BJJ")');
  await page.waitForSelector('text=Nenhum horário fixo hoje');
  await shot('01-painel-vazio');
  apiCookie = (await ctx.cookies()).map(c => `${c.name}=${c.value}`).join('; ');
  assert.ok(apiCookie.includes('tatame_sid='), 'cookie de sessão');
  const ck = (await ctx.cookies())[0]; assert.ok(ck.httpOnly && ck.secure && ck.sameSite === 'Strict', 'cookie seguro');
});

await step('popular academia (grade, alunos, 12 semanas de aulas)', async () => {
  const wdToday = new Date(today + 'T12:00:00Z').getUTCDay();
  const classes = [];
  for (const [name, wd, st, en, level] of [['Fundamentos', 1, '19:00', '20:00', 'iniciante'], ['Avançada', 1, '20:00', '21:30', 'avancado'], ['Fundamentos', 3, '19:00', '20:00', 'iniciante'], ['Avançada', 3, '20:00', '21:30', 'avancado'], ['Todos os níveis', 5, '19:00', '20:30', 'todos'], ['Open mat', 6, '10:00', '12:00', 'todos'], ['Todos os níveis', wdToday, '07:00', '08:00', 'todos']])
    // A grade fixa fica a 1, 3, 5 e 6 dias de HOJE (nunca hoje): a única aula do dia é a das 07:00, então "Fazer chamada" do Painel
    // abre sempre ela, em qualquer dia da semana e horário (antes: numa segunda à noite abria a aula das 19:00 e o passo falhava).
    classes.push(await api('POST', '/api/classes', { name, weekday: st === '07:00' ? wd : (wdToday + wd) % 7, start_time: st, end_time: en, level }));
  const people = [
    ['Ana Lima', 'branca', 4, 400, 120, '1997-04-10', 0.9], ['Bruno Costa', 'branca', 2, 150, 60, '2001-08-21', 0.8], ['Caio Mendes', 'branca', 0, 30, 30, '2003-01-02', 0.6],
    ['Daniela Rocha', 'azul', 3, 760, 190, '1995-11-30', 0.7], ['Eduardo Pires', 'azul', 1, 300, 200, '1992-06-15', 0.5], ['Fernanda Alves', 'roxa', 2, 500, 140, '1990-02-03', 0.85],
    ['Gabriel Nunes', 'marrom', 1, 250, 250, '1988-09-09', 0.4], ['Helena Dias', 'branca', 1, 90, 90, '2000-12-12', 0.15], ['Igor Teixeira', 'azul', 0, 60, 60, '1999-03-03', 0.75],
    ['João Pedro', 'cinza', 2, 200, 120, ago(365 * 10), 0.7], ['Lucas Martins', 'branca', 3, 220, 110, '1998-07-07', 0.0]
  ];
  const ids = [];
  for (const [name, belt, degrees, beltDays, degDays, birth] of people) {
    const r = await api('POST', '/api/students', { name, belt, degrees, imported_classes_belt: name === 'Ana Lima' ? 100 : 0, imported_classes_degree: name === 'Ana Lima' ? 30 : 0, birth_date: birth, start_date: ago(Math.max(beltDays, 30) + 20), belt_since: ago(beltDays), degree_since: ago(Math.min(degDays, beltDays)), phone: '11 9' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') });
    ids.push(r.student.id);
  }
  const techs = (await api('GET', '/api/state')).techniques;
  let seed = 7; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  // 12 semanas de aulas na grade fixa (exceto hoje)
  for (let d = 84; d >= 1; d--) {
    const date = ago(d), wd = new Date(date + 'T12:00:00Z').getUTCDay();
    for (const c of classes.filter(c => c.weekday === wd && !(c.start_time === '07:00'))) {
      const present = ids.filter((id, i) => rnd() < people[i][6] * (i === 10 && d < 20 ? 0 : 1) * (c.level === 'avancado' && ['branca', 'cinza'].includes(people[i][1]) ? 0.2 : 0.6));
      const tset = techs.filter(t => t.min_belt === (c.level === 'avancado' ? 'azul' : 'branca')).sort(() => rnd() - 0.5).slice(0, 2).map(t => t.id);
      await api('POST', '/api/lessons', { class_id: c.id, date, student_ids: present, technique_ids: tset, title: techs.find(t => t.id === tset[0]).category });
    }
  }
  // avaliações: Ana domina o currículo branca; Daniela parcialmente
  const branca = techs.filter(t => t.min_belt === 'branca');
  await api('PUT', `/api/students/${ids[0]}/skills`, { items: branca.map((t, i) => ({ technique_id: t.id, level: i % 5 === 0 ? 4 : 3 })) });
  await api('PUT', `/api/students/${ids[3]}/skills`, { items: techs.filter(t => ['branca', 'azul'].includes(t.min_belt)).map((t, i) => ({ technique_id: t.id, level: [2, 3, 3, 4][i % 4] })) });
  globalThis.IDS = ids;
});

await step('painel com dados', async () => {
  await page.reload();
  await page.waitForSelector('#ch-week svg');
  const txt = await page.textContent('#main');
  assert.match(txt, /Ana Lima/); // apta (branca 4 graus, currículo)
  assert.match(txt, /Lucas Martins/); // sumiu há 20 dias
  await page.waitForSelector('.heat .c');
  await shot('02-painel');
});

await step('chamada da aula de hoje', async () => {
  await page.click('text=Fazer chamada');
  await page.waitForSelector('#lesson-screen');
  for (const n of ['Ana Lima', 'Bruno Costa', 'Daniela Rocha']) await page.click(`#att-list >> text=${n}`);
  await page.fill('#ls-tq', 'triân'); await page.click('#lesson-screen .att:has-text("Triângulo")');
  await page.fill('#ls-title', 'Triângulo da guarda fechada');
  await page.waitForSelector('text=Salvar chamada (3)');
  await shot('03-chamada');
  await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Chamada salva/);
  await page.waitForSelector('text=3 presentes');
  // a mesma turma no mesmo dia não duplica
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=chamadas]'); await page.click('text=Nova chamada');
  // A turma de hoje é a única das 07:00 (a grade fixa nunca cai hoje): seleciona por ela, não pela posição na lista.
  const v07 = await page.$$eval('#ls-class option', os => os.filter(o => / 07:00 /.test(o.text)).map(o => o.value));
  assert.equal(v07.length, 1, 'uma única turma das 07:00 (a de hoje)');
  await page.selectOption('#ls-class', v07[0]);
  await page.click(`#att-list .att >> nth=0`); await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Já existe uma chamada/);
  await page.click('[data-act=lesson-close]');
  // D6: chamada feita sem presentes (marcador roll_called) — a caixa só aparece enquanto ninguém está marcado
  await page.click('text=Nova chamada'); await page.waitForSelector('#lesson-screen');
  assert.ok(await page.isVisible('#ls-roll-row'), 'caixa de chamada sem presentes visível com ninguém marcado');
  await shot('03b-chamada-sem-presentes');
  await page.click('#att-list .att >> nth=0'); assert.ok(!(await page.isVisible('#ls-roll-row')), 'caixa some quando há presentes');
  await page.click('#att-list .att >> nth=0'); assert.ok(await page.isVisible('#ls-roll-row'));
  await page.check('#ls-roll'); await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Chamada salva/);
});

await step('ficha do aluno e avaliação de técnicas', async () => {
  await page.click('.nav a[data-tab=alunos]');
  await page.fill('#stu-q', 'bruno');
  await page.click('#stu-list >> text=Bruno Costa');
  await page.waitForSelector('.f360');   // a ficha abre na Visão 360°
  await page.click('.tabs [data-id=graduacao]');
  await page.waitForSelector('text=Próxima graduação');
  assert.match(await page.textContent('#main'), /3º grau/);
  await shot('04-aluno-graduacao');
  await page.click('[data-act=detail-tab][data-id=tecnicas]');
  await page.waitForSelector('.tech-row');
  const row = page.locator('.tech-row:has(b:text-is("Triângulo"))');
  await row.locator('[data-l="3"]').click();
  await page.waitForFunction(() => document.querySelector('.tech-row[data-tid] .lvl [data-l="3"].on'));
  await page.waitForTimeout(400);
  await shot('05-aluno-tecnicas');
  await page.click('[data-act=detail-tab][data-id=presencas]'); await page.waitForSelector('#ch-stu svg');
  await shot('06-aluno-presencas');
});

await step('graduação: grau antes do critério exige confirmação; faixa com critérios', async () => {
  await page.click('[data-act=detail-tab][data-id=graduacao]');
  await page.click('[data-act=promote][data-kind=grau]');
  await page.waitForSelector('text=Critérios ainda não cumpridos');
  await clear(); await page.click('#promo button'); assert.match(await toastText(), /Grau registrado/);
  await page.waitForSelector('text=antes dos critérios');
  await page.click('[data-act=promo-undo]'); await page.click('#sheet [data-x=ok]');
  await page.waitForSelector('text=Sem graduações registradas');
  // Ana: apta para azul
  await page.click('.nav a[data-tab=painel]');
  await page.click('#main >> text=Ana Lima');
  await page.waitForSelector('.f360');   // a ficha abre na Visão 360°; os critérios ficam na aba Graduação
  await page.click('[data-act=detail-tab][data-id=graduacao]');
  await page.waitForSelector('.card .tag.good');
  await shot('07-ana-apta');
  await page.click('[data-act=promote][data-kind=faixa]');
  await page.fill('#promo [name=notes]', 'Exame de faixa de novembro');
  await clear(); await page.click('#promo button'); assert.match(await toastText(), /Nova faixa registrada/);
  await page.waitForSelector('text=Faixa azul');
  await page.waitForSelector('text=Exame de faixa de novembro');
  await shot('08-ana-azul');
});

await step('horários, técnicas e ajustes', async () => {
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=horarios]');
  await page.waitForSelector('text=alunos/aula');
  await page.click('text=Novo horário'); await page.fill('#cls [name=name]', 'Kids'); await page.fill('#cls [name=start_time]', '18:00'); await page.fill('#cls [name=end_time]', '17:00');
  await page.click('#cls button:not([type=button])'); await page.waitForSelector('text=O fim precisa ser depois do início');
  await page.fill('#cls [name=end_time]', '18:50'); await page.selectOption('#cls [name=level]', 'kids');
  await clear(); await page.click('#cls button:not([type=button])'); assert.match(await toastText(), /Horário salvo/);
  await shot('09-horarios');
  await page.click('.nav button.nav-more'); await page.click('#more-menu a[href="#tecnicas"]'); await page.waitForSelector('text=Currículo branca');
  await shot('10-tecnicas');
  await page.click('[data-act=tech-edit]:not([data-id])'); await page.fill('#tf [name=name]', 'Raspagem de balão'); await page.selectOption('#tf [name=category]', 'Raspagens');
  await clear(); await page.click('#tf button:not([type=button])'); assert.match(await toastText(), /Técnica salva/);
  await page.click('.nav button.nav-more'); await page.click('#more-menu a[href="#ajustes"]'); await page.waitForSelector('table.rules');
  await page.fill('[name="branca.degree_months"]', '2');
  await clear(); await page.click('#rules button'); assert.match(await toastText(), /Critérios salvos/);
  await page.click('[data-act=staff-edit]:not([data-id])');
  await page.fill('#sf [name=name]', 'Prof. Rafael'); await page.fill('#sf [name=email]', 'rafael@exemplo.com'); await page.fill('#sf [name=password]', 'rafael2026');
  await clear(); await page.click('#sf button'); assert.match(await toastText(), /Acesso salvo/);
  await shot('11-ajustes');
});

await step('aluno: excluir só sem histórico; com histórico, inativar sem perder dados', async () => {
  const rowOf = id => DB.raw.prepare('SELECT * FROM students WHERE id = ?').get(id);
  const strip = r => { const { status, updated_at, ...rest } = r; return JSON.stringify(rest); };
  const open = async id => { await page.evaluate(i => { location.hash = '#aluno/' + i; }, id); await page.waitForSelector('[data-act=detail-tab][data-id=dados]'); await page.click('[data-act=detail-tab][data-id=dados]'); await page.waitForSelector('#stu-form'); };
  // sem histórico: Excluir aparece e funciona
  const novo = (await api('POST', '/api/students', { name: 'Cadastro Engano', start_date: today })).student.id;
  await open(novo);
  assert.equal(await page.locator('[data-act=student-inactivate]').count(), 0, 'sem histórico: sem Inativar');
  // P3-3: prévia e nome redigitado (o fluxo completo está em tests/e2e_student_delete.mjs)
  await page.click('[data-act=student-delete]'); await page.waitForSelector('#del-form');
  await page.fill('#del-form [name=confirm_name]', 'Cadastro Engano'); await clear(); await page.click('#del-ok');
  assert.match(await toastText(), /Aluno excluído/);
  await page.waitForFunction(() => location.hash === '#alunos');   // a tela volta à lista depois de atualizar os dados
  assert.ok(!rowOf(novo) && DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'student_deleted' AND target_id = ?").get(novo).n === 1, 'excluído no banco, com student_deleted');
  // com histórico: sem Excluir; Inativar troca só a situação
  const dani = DB.raw.prepare("SELECT id FROM students WHERE name = 'Daniela Rocha'").get().id, row0 = rowOf(dani);
  const hist = () => JSON.stringify(['attendance', 'promotions', 'skills', 'skill_history'].map(t => DB.raw.prepare(`SELECT * FROM ${t} WHERE student_id = ? ORDER BY rowid`).all(dani)));
  const h0 = hist();
  await open(dani);
  assert.equal(await page.locator('[data-act=student-delete]').count(), 0, 'com histórico: sem Excluir');
  assert.match(await page.locator('#stu-history-note').textContent(), /tem histórico/);
  await page.click('[data-act=student-inactivate]'); await clear(); await page.click('#sheet [data-x=ok]');
  assert.match(await toastText(), /inativado/);
  const row1 = rowOf(dani);
  assert.ok(row1.status === 'inativo' && strip(row1) === strip(row0) && hist() === h0, 'inativar pela tela: só a situação mudou; histórico intacto');
  await page.waitForSelector('#stu-history-note:has-text("já está inativo")');
  assert.equal(await page.locator('[data-act=student-inactivate]').count(), 0);
  // reativar pelo formulário (Situação)
  await page.selectOption('#stu-form [name=status]', 'ativo'); await clear(); await page.click('#stu-form [type=submit]'); assert.match(await toastText(), /Dados salvos/);
  const row2 = rowOf(dani);
  assert.ok(row2.status === 'ativo' && strip(row2) === strip(row0) && hist() === h0, 'reativar: dados e histórico iguais ao original');
  // histórico surge depois de abrir a ficha: o servidor recusa (409) e a tela oferece inativar
  const corr = (await api('POST', '/api/students', { name: 'Corrida Tela', start_date: today })).student.id;
  await open(corr);
  DB.raw.prepare('INSERT INTO attendance (lesson_id, student_id) VALUES ((SELECT id FROM lessons LIMIT 1), ?)').run(corr);
  await page.click('[data-act=student-delete]'); await page.waitForSelector('#sheet:has-text("Exclusão não permitida")');   // a prévia já vê a presença
  assert.match(await page.textContent('#del-blockers'), /Presenças registradas/);
  await clear(); await page.click('#sheet [data-x=inactivate]');
  assert.match(await toastText(), /inativado/);
  assert.ok(rowOf(corr).status === 'inativo' && DB.raw.prepare('SELECT count(*) n FROM attendance WHERE student_id = ?').get(corr).n === 1, '409 na tela: nada apagado, aluno inativado');
  await shot('12-aluno-inativo');
  await page.evaluate(() => { location.hash = '#ajustes'; }); await page.waitForSelector('.top [data-act=logout]');   // o passo seguinte parte dos ajustes
});

await step('professor sem permissão de admin e logout', async () => {
  await page.click('.top [data-act=logout]'); await page.click('#sheet [data-x=ok]');
  await page.fill('[name=email]', 'rafael@exemplo.com'); await page.fill('[name=password]', 'errada123'); await page.click('button[type=submit]');
  await page.waitForSelector('text=E-mail ou senha incorretos');
  await page.fill('[name=password]', 'rafael2026'); await page.click('button[type=submit]');
  await page.waitForSelector('#main h1:has-text("Academia Exemplo BJJ")');
  // O navegador guardou o cookie de aparelho conhecido com o escopo e os atributos esperados (e a sessão continua separada).
  const cks = await ctx.cookies('https://tatame.test/api/login');
  const dev = cks.find(c => c.name.startsWith('tatame_dev_'));
  assert.ok(dev && dev.path === '/api/login' && dev.httpOnly && dev.secure && dev.sameSite === 'Strict' && dev.expires * 1000 > Date.now() + 89 * 864e5, 'cookie de aparelho conhecido no navegador');
  assert.ok(!(await ctx.cookies('https://tatame.test/api/state')).some(c => c.name.startsWith('tatame_dev_')), 'cookie de aparelho não vai para outras rotas');
  await page.click('.nav button.nav-more'); await page.click('#more-menu a[href="#ajustes"]'); await page.waitForSelector('text=só o administrador edita');
  assert.equal(await page.locator('#acad').count(), 0);
  assert.equal(await page.locator('#rules-ro table.rules-ro').count(), 1, 'professor vê tabela limpa de consulta de critérios');
  assert.equal(await page.locator('#rules-ro input').count(), 0, 'sem inputs desabilitados nos critérios');
  assert.equal(await page.locator('a[href="/api/export/alunos.csv"]').count(), 0, 'professor não vê exportar CSV');
  // técnicas: só consulta (folha própria, sem formulário travado)
  await page.click('.nav button.nav-more'); await page.click('#more-menu a[href="#tecnicas"]'); await page.waitForSelector('text=Currículo branca');
  assert.equal(await page.locator('text=Nova técnica').count(), 0, 'professor não vê Nova técnica');
  await page.click('.tlib >> nth=0'); await page.waitForSelector('#tech-view');
  assert.equal(await page.locator('#tf').count(), 0, 'professor não abre formulário de edição da técnica');
  assert.equal(await page.locator('#tech-view input, #tech-view select, #tech-view textarea').count(), 0, 'consulta sem inputs travados');
  await page.click('[data-act=close-sheet]');
  // horário: sem excluir; aluno: datas de graduação travadas; mas o dia a dia continua
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=horarios]'); await page.click('.cls >> nth=0'); await page.waitForSelector('#cls');
  assert.equal(await page.locator('#cls-del').count(), 0, 'professor não exclui horário');
  await page.click('[data-act=close-sheet]');
  await page.click('.nav a[data-tab=alunos]'); await page.click('#stu-list >> text=Bruno Costa'); await page.click('[data-act=detail-tab][data-id=dados]');
  assert.ok(await page.locator('#stu-form [name=belt_since]').isDisabled(), 'datas de graduação travadas para o professor');
  await page.fill('#stu-form [name=phone]', '11 98888-7777'); await clear(); await page.click('#stu-form [type=submit]'); assert.match(await toastText(), /Dados salvos/);
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=chamadas]'); await page.click('text=Nova chamada'); await page.waitForSelector('#lesson-screen');
  await page.click('#att-list .att >> nth=0'); await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Chamada salva/);
});

await step('recuperação de senha por código', async () => {
  const RC = await import('../tools/reset-code.mjs');
  await page.evaluate(() => { location.hash = '#ajustes'; }); await page.waitForSelector('.top [data-act=logout]'); await page.click('.top [data-act=logout]'); await page.click('#sheet [data-x=ok]');
  await page.click('#to-reset'); await page.waitForSelector('#reset');
  await shot('11-recuperar');
  await page.fill('#reset [name=email]', 'rafael@exemplo.com'); await page.fill('#reset [name=code]', RC.generateCode());
  await page.fill('#reset [name=password]', 'rafael-nova-2026'); await page.fill('#reset [name=password_confirm]', 'rafael-nova-2026'); await page.click('#reset [type=submit]');
  await page.waitForSelector('#reset-err:has-text("Código inválido")');
  const id = DB.raw.prepare("SELECT id FROM staff WHERE email = 'rafael@exemplo.com'").get().id;
  const code = RC.generateCode(); DB.raw.exec(RC.buildSql(id, code));
  await page.fill('#reset [name=code]', code); await page.fill('#reset [name=password_confirm]', 'diferente-123'); await page.click('#reset [type=submit]');
  await page.waitForSelector('#reset-err:has-text("não conferem")');
  await page.fill('#reset [name=password_confirm]', 'rafael-nova-2026'); await page.click('#reset [type=submit]');
  await page.waitForSelector('#auth-err:has-text("Senha redefinida")');
  await page.fill('[name=email]', 'rafael@exemplo.com'); await page.fill('[name=password]', 'rafael2026'); await page.click('button[type=submit]');
  await page.waitForSelector('text=E-mail ou senha incorretos');
  await page.fill('[name=password]', 'rafael-nova-2026'); await page.click('button[type=submit]');
  await page.waitForSelector('#main h1:has-text("Academia Exemplo BJJ")');
  // código já usado
  await page.evaluate(() => { location.hash = '#ajustes'; }); await page.waitForSelector('.top [data-act=logout]'); await page.click('.top [data-act=logout]'); await page.click('#sheet [data-x=ok]'); await page.click('#to-reset');
  await page.fill('#reset [name=email]', 'rafael@exemplo.com'); await page.fill('#reset [name=code]', code);
  await page.fill('#reset [name=password]', 'outra-senha-123'); await page.fill('#reset [name=password_confirm]', 'outra-senha-123'); await page.click('#reset [type=submit]');
  await page.waitForSelector('#reset-err:has-text("já foi utilizado")');
  await page.click('#to-login'); await page.fill('[name=email]', 'rafael@exemplo.com'); await page.fill('[name=password]', 'rafael-nova-2026'); await page.click('button[type=submit]');
  await page.waitForSelector('#main h1:has-text("Academia Exemplo BJJ")');
});

await step('professor: Equipe sem e-mails e sem edição; cadastra professor, sem opção de administrador', async () => {
  await page.click('.nav button.nav-more'); await page.click('#more-menu a[href="#ajustes"]'); await page.waitForSelector('#staff-ro');
  const txt = await page.textContent('#staff-ro');
  assert.ok(!/@/.test(txt), 'lista da equipe sem e-mails para o professor');
  assert.equal(await page.locator('[data-act=staff-edit][data-id]').count(), 0, 'professor não abre a edição de ninguém');
  await page.click('[data-act=staff-edit]:not([data-id])'); await page.waitForSelector('#sf');
  assert.equal(await page.locator('#sf select[name=role]').count(), 0, 'sem escolha de função (nada de administrador)');
  assert.equal(await page.locator('#sf [name=active]').count(), 0);
  assert.match(await page.textContent('#sf'), /mín\. 10/);
  await page.fill('#sf [name=name]', 'Zuleica Professora'); await page.fill('#sf [name=email]', 'zuleica@exemplo.com'); await page.fill('#sf [name=password]', 'zuleica-2026');
  await clear(); await page.click('#sf button'); assert.match(await toastText(), /Acesso salvo/);
  const z = DB.raw.prepare("SELECT id, role FROM staff WHERE email = 'zuleica@exemplo.com'").get(), rafa = DB.raw.prepare("SELECT id FROM staff WHERE email = 'rafael@exemplo.com'").get().id;
  const ev = DB.raw.prepare("SELECT actor_id, detail FROM audit_log WHERE event = 'staff_created' AND target_id = ?").get(z.id);
  assert.equal(z.role, 'professor'); assert.equal(ev.actor_id, rafa); assert.equal(ev.detail, '{"papel":"professor","ator_papel":"professor"}');
  await page.waitForSelector('#staff-ro :text("Zuleica Professora")');
  assert.ok(!/@/.test(await page.textContent('#staff-ro')));
  await shot('11b-equipe-professor');
});

await step('agenda: semana, programar aula, conflito de professor, chamada e correção', async () => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=agenda]'); await page.waitForSelector('.ag-strip');
  assert.equal(await page.textContent('.top h1'), 'Agenda');
  await page.click('[data-act=ag-view][data-v=semana]'); await page.waitForSelector('.ag-item');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'agenda: sem rolagem horizontal no celular');
  await shot('13-agenda-celular-semana');
  // navegação entre semanas: o intervalo muda e "Hoje" volta
  const range0 = await page.textContent('.ag-range b');
  await page.click('[data-act=ag-nav][data-n="1"]'); await page.waitForFunction(r => document.querySelector('.ag-range b').textContent !== r, range0);
  await page.click('[data-act=ag-nav][data-n="-1"]'); await page.waitForFunction(r => document.querySelector('.ag-range b').textContent === r, range0);
  // programar uma aula futura: aparece na agenda; o mesmo professor sobreposto é recusado com o motivo
  const staff = await page.$$eval('#main', () => S.staff.filter(s => s.active).map(s => s.id));
  const open = async () => { await page.click('.top [data-act=ag-new]'); await page.waitForSelector('#ag-form'); };
  await open(); await page.fill('#ag-form [name=title]', 'Aulão de teste'); await page.fill('#ag-form [name=date]', ago(-2)); await page.fill('#ag-form [name=start]', '14:00');
  await page.selectOption('#ag-form [name=instr]', staff[0]); await clear(); await page.click('#ag-form .btn');
  assert.match(await toastText(), /Aula programada/); await page.waitForSelector('.ag-item:has-text("Aulão de teste")');
  await open(); await page.fill('#ag-form [name=title]', 'Sobreposta'); await page.fill('#ag-form [name=date]', ago(-2)); await page.fill('#ag-form [name=start]', '14:30');
  await page.selectOption('#ag-form [name=instr]', staff[0]); await page.click('#ag-form .btn'); await page.waitForSelector('#ag-err:has-text("já tem aula")');
  await shot('14-agenda-conflito'); await page.click('[data-act=close-sheet]');
  // detalhe da aula programada e remoção
  await page.click('.ag-item:has-text("Aulão de teste")'); await page.waitForSelector('.ag-detail:has-text("Programada")'); await shot('15-agenda-detalhe');
  await page.click('[data-act=ag-remove]'); await clear(); await page.click('[data-x=ok]'); assert.match(await toastText(), /Aula removida/);
  await page.waitForFunction(() => !document.body.textContent.includes('Aulão de teste'));
  // chamada pela agenda: aula de hoje sem chamada → Realizada → correção
  await open(); await page.fill('#ag-form [name=title]', 'Treino de teste'); await page.fill('#ag-form [name=date]', ago(0)); await page.fill('#ag-form [name=start]', '05:00');
  await page.click('#ag-form .btn'); await page.waitForSelector('.ag-item:has-text("Treino de teste")');
  await page.click('.ag-item:has-text("Treino de teste")'); await page.click('[data-act=ag-roll]'); await page.waitForSelector('#lesson-screen');
  await page.click('.att >> nth=0'); await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Chamada salva/);
  await page.waitForSelector('.ag-item[data-k=done]:has-text("Treino de teste")');
  await page.click('.ag-item:has-text("Treino de teste")'); await page.waitForSelector('[data-act=ag-roll]:has-text("Corrigir chamada")'); await page.click('[data-act=ag-roll]'); await page.waitForSelector('#lesson-screen');
  await page.click('.att >> nth=1'); await clear(); await page.click('[data-act=lesson-save]'); assert.match(await toastText(), /Chamada salva/);
  await page.waitForSelector('.ag-item[data-k=done]:has-text("2 presentes")');
  // dia: faixa de dias e lista; desktop com a semana em colunas
  await page.click('[data-act=ag-today]'); await page.click('.ag-day.is-today'); await page.waitForSelector('.ag-dayhead'); await shot('16-agenda-celular-dia');
  await page.setViewportSize({ width: 1280, height: 900 }); await page.click('[data-act=ag-view][data-v=semana]'); await page.waitForSelector('.ag-week .ag-item'); await shot('17-agenda-desktop');
  assert.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.ag-week')).display === 'grid'), 'agenda: semana em colunas no desktop');
});

await step('agenda: duplicar, aviso de conflito, filtros e teclado', async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('.nav a[data-tab=aulas]'); await page.click('[data-act=aulas-tab][data-id=agenda]'); await page.waitForSelector('.ag-strip');
  await page.click('[data-act=ag-today]'); await page.click('[data-act=ag-view][data-v=semana]');
  const staff = await page.$$eval('#main', () => S.staff.filter(s => s.active).map(s => s.id));
  const open = async () => { await page.click('.top [data-act=ag-new]'); await page.waitForSelector('#ag-form'); };
  await open(); await page.fill('#ag-form [name=title]', 'Modelo dup'); await page.fill('#ag-form [name=date]', ago(-3)); await page.fill('#ag-form [name=start]', '10:00');
  await page.selectOption('#ag-form [name=instr]', staff[0]); await page.click('#ag-form .btn'); await page.waitForSelector('.ag-item:has-text("Modelo dup")');
  // aviso antecipado, sem enviar: mesmo professor, horário sobreposto
  await open(); await page.fill('#ag-form [name=date]', ago(-3)); await page.fill('#ag-form [name=start]', '10:30'); await page.selectOption('#ag-form [name=instr]', staff[0]);
  await page.waitForSelector('#ag-pre:not([hidden]):has-text("já tem")'); await page.click('[data-act=close-sheet]');
  // duplicar: cai 7 dias depois e não copia presença
  await page.click('.ag-item:has-text("Modelo dup")'); await page.click('[data-act=ag-dup]'); await page.waitForSelector('#ag-form');
  assert.equal(await page.inputValue('#ag-form [name=title]'), 'Modelo dup'); assert.equal(await page.inputValue('#ag-form [name=date]'), ago(-10));
  await clear(); await page.click('#ag-form .btn'); assert.match(await toastText(), /Aula duplicada/);
  // filtro por professor (quando há mais de um na semana), navegação por teclado e ausência do botão de cancelar
  await page.waitForSelector('.ag-item'); await page.click('[data-act=ag-today]'); await page.waitForSelector('.ag-item'); await page.waitForTimeout(400);
  if (await page.$('[data-ag-filter=fprof]')) { await page.selectOption('[data-ag-filter=fprof]', { index: 1 }); await page.waitForSelector('[data-act=ag-clear-filter]'); await page.click('[data-act=ag-clear-filter]'); }
  await page.click('[data-act=ag-today]'); const r0 = await page.textContent('.ag-range b'); await page.click('.ag-range'); await page.keyboard.press('ArrowRight');
  await page.waitForFunction(r => document.querySelector('.ag-range b').textContent !== r, r0); await page.keyboard.press('t');
  await page.waitForFunction(r => document.querySelector('.ag-range b').textContent === r, r0);
  await page.click('.ag-item >> nth=0'); assert.equal(await page.$('[data-act=ag-cancel]'), null, 'cancelar fica oculto até a migração'); await page.click('[data-act=close-sheet]');
  await shot('18-agenda-desktop-filtros');
  await page.setViewportSize({ width: 390, height: 860 }); await page.click('[data-act=ag-view][data-v=dia]'); await page.click('.ag-day.is-today'); await shot('19-agenda-celular-hoje');
  await open(); await page.fill('#ag-form [name=start]', '10:30'); await page.selectOption('#ag-form [name=instr]', staff[0]); await page.fill('#ag-form [name=date]', ago(-3)); await page.waitForSelector('#ag-pre:not([hidden])'); await shot('20-agenda-form-celular');
  await page.setViewportSize({ width: 1280, height: 900 }); await shot('21-agenda-form-desktop'); await page.click('[data-act=close-sheet]');
});

await step('agenda: cancelar, reposição e restaurar (banco com a migração 004)', async () => {
  await page.setViewportSize({ width: 390, height: 860 });
  await page.reload(); await page.waitForSelector('.nav a[data-tab=aulas], .tabbar a[data-tab=aulas]'); await page.click('[data-tab=aulas]:visible');
  await page.click('[data-act=aulas-tab][data-id=agenda]'); await page.waitForSelector('.ag-strip');
  const open = async () => { await page.click('.top [data-act=ag-new]'); await page.waitForSelector('#ag-form'); };
  await open(); await page.fill('#ag-form [name=title]', 'Para cancelar'); await page.fill('#ag-form [name=date]', ago(-4)); await page.fill('#ag-form [name=start]', '11:00');
  await page.click('#ag-form .btn'); await page.waitForSelector('.ag-item:has-text("Para cancelar")');
  await page.click('.ag-item:has-text("Para cancelar")'); await page.waitForSelector('[data-act=ag-cancel]');
  assert.equal(await page.$('[data-act=ag-holiday]'), null, 'professor não vê "marcar feriado"');
  await page.click('[data-act=ag-cancel]'); await page.waitForSelector('#ag-cancel-form');
  await page.click('#ag-cancel-form .btn'); await page.waitForSelector('#ag-cerr:has-text("motivo")');
  await page.fill('#ag-cancel-form [name=reason]', 'Professor em campeonato'); await shot('22-agenda-cancelar-form'); await clear(); await page.click('#ag-cancel-form .btn');
  assert.match(await toastText(), /Aula cancelada/); await page.waitForSelector('.ag-item[data-k=cancelled]:has-text("Para cancelar")'); await shot('23-agenda-cancelada');
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM lessons WHERE title = 'Para cancelar'").get().n, 1, 'a aula cancelada continua gravada');
  await page.click('.ag-item[data-k=cancelled]'); await page.waitForSelector('[data-act=ag-makeup]'); await page.click('[data-act=ag-makeup]'); await page.waitForSelector('#ag-makeup-form');
  await page.fill('#ag-makeup-form [name=date]', ago(-6)); await clear(); await page.click('#ag-makeup-form .btn'); assert.match(await toastText(), /Reposição marcada/);
  await page.waitForSelector('.ag-item:has-text("Reposição: ")');
  // a agenda foi para o dia da reposição: volta ao dia da aula cancelada (mesma semana, ou a semana vizinha)
  const dayBtn = `[data-act=ag-day][data-d="${ago(-4)}"]`;
  for (let i = 0; i < 2 && !(await page.$(dayBtn)); i++) await page.click('[data-act=ag-nav][data-n="-1"]');
  await page.click(dayBtn);
  await page.click('.ag-item[data-k=cancelled]'); await page.waitForSelector('[data-act=ag-restore]:has-text("Restaurar")'); await page.click('[data-act=ag-restore]'); await clear(); await page.click('[data-x=ok]');
  assert.match(await toastText(), /Aula restaurada/); await page.waitForFunction(() => !document.querySelector('.ag-item[data-k=cancelled]'));
  assert.ok(DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event IN ('lesson_cancelled','lesson_restored')").get().n === 2, 'eventos de cancelamento e restauração na auditoria');
});

await step('desktop', async () => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('.nav a[data-tab=painel]'); await page.waitForSelector('#ch-week svg');
  await shot('12-desktop');
});
console.log(errors.length ? 'ERROS:\n' + errors.join('\n') : 'sem erros no console');
await browser.close();
process.exit(errors.length ? 1 : 0);
