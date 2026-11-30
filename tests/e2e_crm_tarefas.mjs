// E2E do CRM-05: tarefas e lembretes. Resumo no Painel (vencidas, hoje, próximas), central em Alunos › Acompanhamento (minhas e
// da equipe, situação, responsável, período e busca), concluir pela lista, reabrir, criar pela central e pelas fichas do
// interessado e do aluno, editar e excluir por autoria e prazo, tarefa de quando o aluno era interessado (sem duplicar),
// persistência após recarregar, bloqueio do Portal e "tarefa não é presença". Celular 390x844 (professor) e desktop 1280x800 (admin).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm_tarefas.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm-tarefas');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const today = TZP.format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
await api(admin, 'POST', '/api/staff', { name: 'Professora Lia', email: 'lia@x.test', password: 'senhaprof2', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const sid = e => raw.prepare('SELECT id FROM staff WHERE email = ?').get(e).id;
const RAFA = sid('rafa@x.test'), LIA = sid('lia@x.test'), ADMIN = sid('admin@x.test');
const ANA = (await api(admin, 'POST', '/api/students', { name: 'Ana Souza', birth_date: '1994-03-02', start_date: '2023-01-01' })).j.student.id;
const PEDRO = (await api(admin, 'POST', '/api/students', { name: 'Pedro Lima', birth_date: '1998-05-10', start_date: '2026-01-05' })).j.student.id;
await api(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', title: 'Fundamentos manhã', student_ids: [ANA] });
const BRUNO = (await api(admin, 'POST', '/api/crm/leads', { name: 'Bruno Alves', phone: '(11) 93333-0001', source: 'instagram', owner_id: RAFA })).j.lead.id;
const CONV = (await api(admin, 'POST', '/api/crm/leads', { name: 'Pedro Lima', phone: '(11) 93333-0009', source: 'site' })).j.lead.id;
const task = async (ck, b) => (await api(ck, 'POST', '/api/crm/tasks', b)).j.task.id;
const T_LATE = await task(rafaCk, { lead_id: BRUNO, title: 'Retornar ligação do Bruno', due_date: addD(today, -2), due_time: '10:00', assignee_id: RAFA });
const T_HOJE = await task(admin, { student_id: ANA, title: 'Conversar sobre os horários', due_date: today, assignee_id: RAFA });
const T_PROX = await task(rafaCk, { lead_id: BRUNO, title: 'Enviar valores do plano', notes: 'Plano trimestral e anual', due_date: addD(today, 3), assignee_id: RAFA });
const T_LIA = await task(admin, { lead_id: BRUNO, title: 'Convite para o aulão', due_date: addD(today, 1), assignee_id: LIA });
const T_OLD = await task(rafaCk, { student_id: ANA, title: 'Lembrar da faixa nova', due_date: addD(today, 5), assignee_id: RAFA });
raw.prepare("UPDATE crm_tasks SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-9 days') WHERE id = ?").run(T_OLD);   // criada há 9 dias
const T_CONV = await task(admin, { lead_id: CONV, title: 'Lembrar do kimono', due_date: addD(today, 2), assignee_id: ADMIN });
raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), stage_id = '0c7a0000-0000-4000-8000-000000000006' WHERE id = ?").run(PEDRO, CONV);   // conversão (CRM-06) simulada
const ATT0 = JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all());
const row = id => raw.prepare('SELECT * FROM crm_tasks WHERE id = ?').get(id);

// ---------- navegador ----------
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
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
const shot = (page, name, full = true) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const toast = (page, re) => page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source);
// Ids das tarefas na central (depois que a resposta chegou) ou numa área (#crm-tasks, #crm-dash-body).
const central = async (page, want) => page.waitForFunction(w => { const r = document.querySelector('#crm-tk-results');
  return r && r.getAttribute('aria-busy') === 'false' && JSON.stringify([...r.querySelectorAll('.crm-tk')].map(e => e.dataset.id)) === JSON.stringify(w); }, want, { timeout: 8000 });
const ids = (page, sel) => page.$$eval(`${sel} .crm-tk`, es => es.map(e => e.dataset.id));
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));
// Texto cortado: nenhum título ou linha de dados mais larga que a própria caixa.
// ...e botões de uma linha só (Minhas tarefas / Toda a equipe, situações) sem quebrar.
const noCut = page => page.$$eval('.crm-tk-title, .crm-tk-meta > *, .crm-dash-k, .crm-tk-seg button, .crm-tk-chips .chip', els => els.filter(e => e.offsetParent && (e.scrollWidth > e.clientWidth + 1
  || (e.matches('.crm-tk-seg button, .crm-tk-chips .chip') && e.scrollHeight > e.clientHeight + 1))).map(e => e.textContent));   // altura fixa: texto em 2 linhas transborda

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
await step('Painel: vencidas, para hoje e próximas, com as primeiras tarefas', async () => {
  await p.goto('https://tatame.test/#painel'); await p.waitForSelector('#crm-dash .crm-dash-ks');
  const ks = await p.$$eval('#crm-dash .crm-dash-k', es => es.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(ks, ['1 vencida', '1 para hoje', '2 próximas']);
  assert.ok(await p.isVisible('#crm-dash .crm-dash-k.late'), 'vencida em destaque');
  assert.deepEqual(await ids(p, '#crm-dash-body'), [T_LATE, T_HOJE, T_PROX, T_OLD], 'atrasada primeiro, depois pelo vencimento');
  assert.match(await p.textContent(`#crm-dash-body .crm-tk[data-id="${T_LATE}"] .crm-due.late`), /^Atrasada · .+ às 10:00$/);
  assert.equal(await p.textContent(`#crm-dash-body .crm-tk[data-id="${T_HOJE}"] .crm-due.hoje`), 'Hoje');
  const top = await p.$eval('#crm-dash', e => e.getBoundingClientRect().top);
  assert.ok(top < 844 * 1.6, 'resumo perto do topo no celular: ' + top);
  assert.ok(await noHScroll(p)); assert.deepEqual(await noCut(p), []);
  await shot(p, 'painel-celular');
});
await step('Painel: abrir a tarefa e a ficha relacionada direto do resumo', async () => {
  await p.click(`#crm-dash-body [data-act=crm-tk-open][data-id="${T_PROX}"]`); await p.waitForSelector('.crm-tk-view');
  assert.match(await p.textContent('.crm-tk-view'), /Enviar valores do plano[\s\S]*Plano trimestral e anual[\s\S]*Bruno Alves[\s\S]*Professor Rafael/);
  await p.click('[data-act=close-sheet]');
  await p.click(`#crm-dash-body .crm-tk[data-id="${T_HOJE}"] .crm-tk-who`); await p.waitForFunction(id => location.hash === '#aluno/' + id, ANA);
  await p.goto('https://tatame.test/#painel'); await p.waitForSelector('#crm-dash .crm-dash-ks');
  await p.click('#crm-dash .crm-dash-k.late'); await p.waitForFunction(() => location.hash === '#acompanhamento');
  await central(p, [T_LATE]);
  assert.equal(await p.getAttribute('.crm-tk-chips [data-id=atrasadas]', 'aria-pressed'), 'true');
});
await step('central: minhas tarefas, situação com contadores e ordem por vencimento', async () => {
  await p.click('.crm-tk-chips [data-id=pendentes]'); await central(p, [T_LATE, T_HOJE, T_PROX, T_OLD]);
  const chips = await p.$$eval('.crm-tk-chips .chip', cs => cs.map(c => c.textContent.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(chips, ['Atrasadas 1', 'Hoje 1', 'Próximas 2', 'Pendentes 4', 'Concluídas 0']);
  assert.ok(await p.isVisible(`.crm-tk.late[data-id="${T_LATE}"]`));
  await p.click('.crm-tk-chips [data-id=hoje]'); await central(p, [T_HOJE]);
  await p.click('.crm-tk-chips [data-id=proximas]'); await central(p, [T_PROX, T_OLD]);
  await p.click('.crm-tk-chips [data-id=pendentes]'); await central(p, [T_LATE, T_HOJE, T_PROX, T_OLD]);
  assert.ok(await fontsOk(p, '#main input, #main select'), 'campos com 16px no celular');
  assert.ok(await noHScroll(p)); assert.deepEqual(await noCut(p), []);
  await shot(p, 'central-celular');
});
await step('central: toda a equipe, responsável, período e busca', async () => {
  await p.click('[data-act=crm-tk-who][data-v=equipe]'); await central(p, [T_LATE, T_HOJE, T_LIA, T_CONV, T_PROX, T_OLD]);
  await p.selectOption('#crm-tk-assignee', LIA); await central(p, [T_LIA]);
  assert.ok(await p.isDisabled(`.crm-tk[data-id="${T_LIA}"] .crm-tk-check`), 'tarefa de outra pessoa: não conclui');
  await p.selectOption('#crm-tk-assignee', ''); await p.selectOption('#crm-tk-period', '7'); await central(p, [T_HOJE, T_LIA, T_CONV, T_PROX, T_OLD]);
  await p.selectOption('#crm-tk-period', ''); await p.fill('#crm-tk-q', 'valores'); await central(p, [T_PROX]);
  await p.fill('#crm-tk-q', 'bruno'); await central(p, [T_LATE, T_LIA, T_PROX]);
  await p.fill('#crm-tk-q', ''); await p.click('[data-act=crm-tk-who][data-v=eu]'); await central(p, [T_LATE, T_HOJE, T_PROX, T_OLD]);
  assert.equal(await p.locator('#crm-tk-assignee').count(), 0, 'em Minhas tarefas não há seletor de responsável');
});
await step('concluir pela lista e reabrir pela tarefa', async () => {
  await p.click(`.crm-tk[data-id="${T_HOJE}"] .crm-tk-check`); await toast(p, /Tarefa concluída/);
  await central(p, [T_LATE, T_PROX, T_OLD]);
  assert.ok(row(T_HOJE).done_at && row(T_HOJE).done_by === RAFA);
  await p.click('.crm-tk-chips [data-id=concluidas]'); await central(p, [T_HOJE]);
  assert.match(await p.textContent(`.crm-tk.done[data-id="${T_HOJE}"] .crm-due`), /^Concluída hoje$/);
  await p.click(`[data-act=crm-tk-open][data-id="${T_HOJE}"]`); await p.waitForSelector('.crm-tk-view [data-act=crm-tk-reopen]');
  assert.match(await p.textContent('.crm-tk-view'), /Concluída[\s\S]*por Professor Rafael/);
  await p.click('.crm-tk-view [data-act=crm-tk-reopen]'); await toast(p, /Tarefa reaberta/);
  await central(p, []); assert.equal(row(T_HOJE).done_at, null);
  await p.click('.crm-tk-chips [data-id=pendentes]'); await central(p, [T_LATE, T_HOJE, T_PROX, T_OLD]);
});
let T_NOVA;
await step('criar pela central (escolhendo o aluno) e a tarefa continua lá depois de recarregar', async () => {
  await p.click('.top [data-act=crm-tk-new]'); await p.waitForSelector('#crm-tk-form [name=target]');
  await p.click('#crm-tk-form [type=submit]'); assert.match(await p.textContent('#crm-tk-err'), /Escolha o interessado ou o aluno/);
  await p.selectOption('#crm-tk-form [name=target]', `student:${ANA}`);
  await p.fill('#crm-tk-form [name=title]', 'Avisar sobre o campeonato');
  await p.fill('#crm-tk-form [name=notes]', 'Inscrições até sexta');
  await p.click('.crm-tk-quick .chip:has-text("Amanhã")');
  assert.equal(await p.inputValue('#crm-tk-form [name=due_date]'), addD(today, 1));
  await p.fill('#crm-tk-form [name=due_time]', '18:30');
  assert.ok(await fontsOk(p, '#crm-tk-form input, #crm-tk-form select, #crm-tk-form textarea'), 'formulário com 16px');
  await shot(p, 'nova-tarefa-celular', false);
  await p.click('#crm-tk-form [type=submit]'); await toast(p, /Tarefa criada/);
  T_NOVA = raw.prepare("SELECT id FROM crm_tasks WHERE title = 'Avisar sobre o campeonato'").get().id;
  const r = row(T_NOVA);
  assert.deepEqual([r.student_id, r.lead_id, r.due_date, r.due_time, r.assignee_id, r.created_by, r.notes], [ANA, null, addD(today, 1), '18:30', RAFA, RAFA, 'Inscrições até sexta']);
  await central(p, [T_LATE, T_HOJE, T_NOVA, T_PROX, T_OLD]);
  await p.reload(); await p.waitForSelector('#crm-tk-results'); await central(p, [T_LATE, T_HOJE, T_NOVA, T_PROX, T_OLD]);
  assert.match(await p.textContent(`.crm-tk[data-id="${T_NOVA}"] .crm-due`), /^Amanhã às 18:30$/);
});
let T_FICHA;
await step('ficha do interessado: tarefas, criar sem sair, editar, concluir e excluir', async () => {
  await p.goto(`https://tatame.test/#interessado/${BRUNO}`); await p.waitForSelector('#crm-tasks .crm-tk');
  assert.deepEqual(await ids(p, '#crm-tasks'), [T_LATE, T_LIA, T_PROX]);
  assert.equal(await p.locator('#crm-tasks .crm-tk-who').count(), 0, 'na própria ficha o nome não se repete');
  assert.match(await p.textContent(`#crm-tasks .crm-tk[data-id="${T_LIA}"] .crm-tk-as`), /Professora Lia/);
  await p.click('.crm-tk-sec [data-act=crm-tk-new]');
  await p.waitForSelector('#crm-tk-form'); assert.match(await p.textContent('.crm-tk-for'), /Para o interessado Bruno Alves/);
  await p.fill('#crm-tk-form [name=title]', 'Confirmar aula experimental');
  await p.click('.crm-tk-quick .chip:has-text("Hoje")'); await p.fill('#crm-tk-form [name=due_time]', '19:00');
  await p.click('#crm-tk-form [type=submit]'); await toast(p, /Tarefa criada/);
  T_FICHA = raw.prepare("SELECT id FROM crm_tasks WHERE title = 'Confirmar aula experimental'").get().id;
  await p.waitForFunction(id => !!document.querySelector(`#crm-tasks .crm-tk[data-id="${id}"]`), T_FICHA);
  assert.equal(await p.evaluate(() => location.hash), '#interessado/' + BRUNO, 'continua na ficha');
  await p.click(`#crm-tasks [data-act=crm-tk-open][data-id="${T_FICHA}"]`); await p.click('.crm-tk-view [data-act=crm-tk-edit]');
  await p.fill('#crm-tk-form [name=title]', 'Confirmar aula experimental de quinta');
  await p.click('#crm-tk-form [type=submit]'); await toast(p, /Tarefa atualizada/);
  assert.equal(row(T_FICHA).title, 'Confirmar aula experimental de quinta');
  await p.click(`#crm-tasks .crm-tk[data-id="${T_FICHA}"] .crm-tk-check`); await toast(p, /Tarefa concluída/);
  await p.waitForSelector('[data-act=crm-box-done]'); assert.match(await p.textContent('[data-act=crm-box-done]'), /Ver concluídas \(1\)/);
  await p.click('[data-act=crm-box-done]'); await p.waitForSelector(`#crm-tasks .crm-tk.done[data-id="${T_FICHA}"]`);
  await p.click(`#crm-tasks [data-act=crm-tk-open][data-id="${T_FICHA}"]`); await p.click('.crm-tk-view [data-act=crm-tk-del]');
  await p.click('[data-x=ok]'); await toast(p, /Tarefa excluída/);
  assert.equal(row(T_FICHA), undefined);
  assert.ok(await noHScroll(p)); assert.deepEqual(await noCut(p), []);
  await shot(p, 'ficha-interessado-celular');
});
await step('autoria e prazo: tarefa de outra pessoa e tarefa própria com mais de 7 dias', async () => {
  await p.click(`#crm-tasks [data-act=crm-tk-open][data-id="${T_LIA}"]`); await p.waitForSelector('.crm-tk-view');
  assert.equal(await p.locator('.crm-tk-view [data-act=crm-tk-edit], .crm-tk-view [data-act=crm-tk-del], .crm-tk-view [data-act=crm-tk-done]').count(), 0);
  assert.match(await p.textContent('.crm-tk-why'), /Só quem criou a tarefa \(em até 7 dias\) ou o administrador/);
  await p.click('[data-act=close-sheet]');
  await p.goto(`https://tatame.test/#acompanhamento`); await central(p, [T_LATE, T_HOJE, T_NOVA, T_PROX, T_OLD]);
  await p.click(`[data-act=crm-tk-open][data-id="${T_OLD}"]`); await p.waitForSelector('.crm-tk-view [data-act=crm-tk-done]');
  assert.equal(await p.locator('.crm-tk-view [data-act=crm-tk-edit], .crm-tk-view [data-act=crm-tk-del]').count(), 0, 'criada há 9 dias: sem editar nem excluir');
  const st = await p.evaluate(async id => (await fetch('/api/crm/tasks/' + id, { method: 'DELETE', headers: { 'x-tatame': '1' } })).status, T_OLD);
  assert.equal(st, 403, 'o servidor também recusa');
  await p.click('[data-act=close-sheet]');
});
await step('ficha do aluno: aba Tarefas com a de quando era interessado, sem duplicar, e criar', async () => {
  await p.goto(`https://tatame.test/#aluno/${PEDRO}`); await p.waitForSelector('[data-act=detail-tab][data-id=acompanhamento]');
  await p.click('[data-act=detail-tab][data-id=acompanhamento]'); await p.waitForSelector('#crm-tasks .crm-tk');
  assert.deepEqual(await ids(p, '#crm-tasks'), [T_CONV]);
  assert.match(await p.textContent(`#crm-tasks .crm-tk[data-id="${T_CONV}"] .crm-tk-who`), /Pedro Lima\s*· quando era interessado/);
  assert.match(await p.textContent('.crm-tk-note'), /Não são presença/);
  await p.click('.crm-tk-sec [data-act=crm-tk-new]'); await p.waitForSelector('#crm-tk-form');
  assert.match(await p.textContent('.crm-tk-for'), /Para o aluno Pedro Lima/);
  await p.fill('#crm-tk-form [name=title]', 'Boas-vindas na primeira semana'); await p.click('#crm-tk-form [type=submit]'); await toast(p, /Tarefa criada/);
  await p.waitForFunction(() => document.querySelectorAll('#crm-tasks .crm-tk').length === 2);
  assert.equal(raw.prepare("SELECT count(*) n FROM crm_tasks WHERE title = 'Lembrar do kimono'").get().n, 1);
  assert.equal(raw.prepare('SELECT student_id FROM crm_tasks WHERE title = ?').get('Boas-vindas na primeira semana').student_id, PEDRO);
  await p.click('[data-act=detail-tab][data-id=presencas]'); await p.waitForSelector('#ch-stu');
  assert.equal(await p.locator('.crm-tk').count(), 0, 'presenças não mostram tarefas');
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-aluno-tarefas-celular');
});
await P.ctx.close();

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); cur = A.page; const d = A.page;
await step('desktop: Painel e central da equipe', async () => {
  await d.goto('https://tatame.test/#painel'); await d.waitForSelector('#crm-dash .crm-dash-ks');
  assert.deepEqual(await d.$$eval('#crm-dash .crm-dash-k', es => es.map(e => e.innerText.replace(/\s+/g, ' ').trim())), ['0 vencidas', '0 para hoje', '1 próxima']);
  assert.ok(await noHScroll(d)); await shot(d, 'painel-desktop', false);
  await d.goto('https://tatame.test/#acompanhamento'); await d.waitForSelector('#crm-tk-results');
  await d.click('[data-act=crm-tk-who][data-v=equipe]');
  const all8 = [T_LATE, T_HOJE, T_LIA, T_NOVA, T_CONV, T_PROX, T_OLD, raw.prepare("SELECT id FROM crm_tasks WHERE title = 'Boas-vindas na primeira semana'").get().id];
  await d.waitForFunction(n => document.querySelector('#crm-tk-results').getAttribute('aria-busy') === 'false' && document.querySelectorAll('#crm-tk-results .crm-tk').length === n, all8.length);
  const got = await ids(d, '#crm-tk-results');
  assert.deepEqual([...got].sort(), [...all8].sort()); assert.equal(got[0], T_LATE, 'atrasada primeiro');
  assert.ok(await noHScroll(d)); assert.deepEqual(await noCut(d), []); await shot(d, 'central-desktop');
});
await step('administrador edita a tarefa antiga de outra pessoa e exclui a de outra', async () => {
  await d.click(`[data-act=crm-tk-open][data-id="${T_OLD}"]`); await d.click('.crm-tk-view [data-act=crm-tk-edit]');
  await d.waitForSelector('#crm-tk-form'); await d.selectOption('#crm-tk-form [name=assignee_id]', LIA);
  await d.click('#crm-tk-form [type=submit]'); await toast(d, /Tarefa atualizada/);
  assert.equal(row(T_OLD).assignee_id, LIA);
  await d.click(`[data-act=crm-tk-open][data-id="${T_LIA}"]`); await d.click('.crm-tk-view [data-act=crm-tk-del]'); await d.click('[data-x=ok]'); await toast(d, /Tarefa excluída/);
  assert.equal(row(T_LIA), undefined);
  await d.waitForFunction(id => !document.querySelector(`.crm-tk[data-id="${id}"]`), T_LIA);
});

// ================= Portal =================
await step('sessão do Portal não abre as tarefas: API 401 e o app da equipe pede login', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${ANA}/portal/invite`, { kind: 'student', email: 'ana@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'ana@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#acompanhamento'); await Q.page.waitForSelector('form');
  assert.equal(await Q.page.locator('#crm-tk-results, .crm-tk').count(), 0, 'central aberta com sessão do Portal');
  const st = await Q.page.evaluate(async id => Promise.all([fetch('/api/crm/tasks'), fetch('/api/crm/tasks/' + id), fetch(`/api/crm/tasks/${id}/done`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: '{}' })].map(x => x.then(r => r.status))), T_PROX);
  assert.deepEqual(st, [401, 401, 401]);
  assert.equal(row(T_PROX).done_at, null, 'Portal concluiu tarefa');
  await Q.ctx.close(); cur = d;
});
await step('nenhuma presença criada e nenhum erro de JavaScript', async () => {
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM TAREFAS OK');
