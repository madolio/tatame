// E2E do CRM-07: retenção e recuperação de alunos. Painel em Alunos › Acompanhamento › Retenção (indicadores, faixas de
// ausência pela chamada oficial, filtros, busca), registro de contato com resultado e tarefa de retorno, ficha do aluno
// (situação, histórico com autor, edição, tarefas), tarefa concluída que NÃO é retorno, retorno efetivo só com presença
// confirmada, reativação do mesmo cadastro, limite de risco (só administrador; Painel e lista seguem o limite), Portal bloqueado
// e nenhuma presença artificial. Celular 390x844 (professor) e desktop 1280x800 (admin).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm_retencao.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm-retencao');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const localAt = (ms = 0) => { const p = Object.fromEntries(TZP.formatToParts(new Date(Date.now() - ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const today = localAt().slice(0, 10);
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const S0 = addD(today, -90);
const stu = async (name, extra = {}) => (await api(admin, 'POST', '/api/students', { name, birth_date: '1990-01-01', start_date: S0, ...extra })).j.student.id;
const TREINA = await stu('Alice Treina'), SETE = await stu('Bruno Sete'), QUINZE = await stu('Carla Quinze'), VINTE = await stu('Davi Vinte'), TRINTA = await stu('Eva Trinta'), GIL = await stu('Gil Inativo');
let h = 6;
const lesson = async (ck, d, ids) => { const t = String(h++).padStart(2, '0'); await api(ck, 'POST', '/api/lessons', { date: d, start_time: `${t}:00`, end_time: `${t}:50`, student_ids: ids }); };
await lesson(admin, today, [TREINA]); await lesson(admin, addD(today, -8), [SETE]); await lesson(rafaCk, addD(today, -15), [QUINZE]);
await lesson(admin, addD(today, -22), [VINTE]); await lesson(admin, addD(today, -40), [TRINTA]); await lesson(admin, addD(today, -50), [GIL]);
await api(admin, 'PUT', '/api/students/' + GIL, { name: 'Gil Inativo', birth_date: '1990-01-01', start_date: S0, status: 'inativo' });
const ATT0 = raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all();
const nStu = () => raw.prepare('SELECT count(*) n FROM students').get().n;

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
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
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
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));
const wrapped = (page, sel) => page.$$eval(sel, bs => bs.filter(b => b.offsetParent && b.scrollHeight > b.clientHeight + 1).map(b => b.textContent.trim()));
const ready = page => page.waitForSelector('#crm-rt-results[aria-busy=false]');
const names = page => page.$$eval('#crm-rt-list .crm-rt .crm-rt-who b', bs => bs.map(b => b.textContent));
const kpi = (page, k) => page.$eval(`.crm-rt-k[data-k=${k}] .stat-value`, e => e.textContent.trim());
const chip = async (page, id) => { await page.click(`.crm-rt-chips [data-id="${id}"]`); await page.waitForSelector(`.crm-rt-chips [data-id="${id}"][aria-pressed=true]`); await ready(page); };

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
await step('painel de retenção: indicadores e alunos ausentes pela chamada oficial', async () => {
  await p.goto('https://tatame.test/#acompanhamento'); await p.waitForSelector('#crm-tk-results[aria-busy=false]');
  await p.click('.crm-ac-seg [data-v=retencao]'); await p.waitForFunction(() => location.hash === '#acompanhamento/retencao'); await ready(p);
  assert.deepEqual(await names(p), ['Eva Trinta', 'Davi Vinte', 'Carla Quinze', 'Bruno Sete'], 'do mais ausente para o menos; quem treinou hoje fica fora');
  assert.deepEqual(await p.$$eval('#crm-rt-list .crm-rt-days b', bs => bs.map(b => b.textContent)), ['40', '22', '15', '8']);
  const carla = await p.textContent(`.crm-rt[data-id="${QUINZE}"]`);
  assert.match(carla, /Última aula com Professor Rafael/); assert.match(carla, /Última presença/); assert.match(carla, /Sem contato/);
  assert.equal(await kpi(p, 'em_risco'), '3'); assert.equal(await kpi(p, 'contatados'), '0'); assert.equal(await kpi(p, 'taxa'), '–');
  assert.match(await p.textContent('.crm-rt-k[data-k=taxa] .delta'), /0 de 0 alunos contatados de .+ voltaram a treinar/);
  assert.match(await p.textContent('.crm-rt-note'), /Em risco a partir de 14 dias/);
  assert.equal(await p.locator('[data-act=crm-rt-limit]').count(), 0, 'professor não altera o limite');
  assert.deepEqual(await wrapped(p, '.crm-ac-seg button'), []);
  assert.ok(await noHScroll(p)); await shot(p, 'retencao-celular');
});
await step('filtros: faixa, busca, situação e cadastro', async () => {
  await chip(p, '14'); assert.deepEqual(await names(p), ['Carla Quinze']);
  await chip(p, 'risco'); assert.deepEqual(await names(p), ['Eva Trinta', 'Davi Vinte', 'Carla Quinze']);
  await chip(p, 'todos');
  await p.fill('#crm-rt-q', 'DÁVI'); await p.waitForFunction(() => document.querySelectorAll('#crm-rt-list .crm-rt').length === 1); assert.deepEqual(await names(p), ['Davi Vinte']);
  await p.fill('#crm-rt-q', ''); await p.waitForFunction(() => document.querySelectorAll('#crm-rt-list .crm-rt').length === 4);
  await p.selectOption('#crm-rt-prof', RAFA); await ready(p); assert.deepEqual(await names(p), ['Carla Quinze']);
  await p.selectOption('#crm-rt-prof', ''); await ready(p);
  await p.selectOption('#crm-rt-cad', 'afastado'); await ready(p); assert.deepEqual(await names(p), ['Gil Inativo']);
  assert.ok(await p.isVisible(`.crm-rt[data-id="${GIL}"] [data-act=crm-rt-reactivate]`));
  await p.selectOption('#crm-rt-cad', 'ativo'); await ready(p); assert.equal((await names(p)).length, 4);
});
await step('registrar contato: resultado "quer voltar" sugere a tarefa de retorno', async () => {
  await p.click(`.crm-rt[data-id="${VINTE}"] [data-act=crm-rt-contact]`); await p.waitForSelector('#crm-ret-form');
  assert.ok(await fontsOk(p, '#crm-ret-form input:not([type=radio]):not([type=checkbox]), #crm-ret-form select, #crm-ret-form textarea'), 'campos com 16px');
  assert.equal(await p.locator('#crm-ret-form [name=kind][value=aula_experimental]').count(), 0, 'aula experimental é só de interessado');
  await p.check('#crm-ret-form [name=kind][value=nota]'); assert.ok(await p.isHidden('[data-ret-out]'), 'nota não tem resultado');
  await p.check('#crm-ret-form [name=kind][value=whatsapp]'); assert.ok(await p.isVisible('[data-ret-out]'));
  assert.ok(await p.isHidden('[data-ret-task]'));
  await p.check('#crm-ret-form [name=outcome][value=quer_voltar]');
  assert.ok(await p.isChecked('#crm-ret-form [name=mk_task]') && await p.isVisible('[data-ret-task]'), 'tarefa sugerida');
  assert.equal(await p.inputValue('#crm-ret-form [name=t_title]'), 'Retorno: Davi');
  await p.fill('#crm-ret-form [name=body]', 'Disse que volta semana que vem');
  await p.fill('#crm-ret-form [name=occurred_at]', `${addD(today, -1)}T10:00`);
  assert.deepEqual(await wrapped(p, '#crm-ret-form .crm-kind span'), []);
  assert.ok(await noHScroll(p)); await shot(p, 'registrar-contato-celular', false);
  await p.click('#crm-ret-form [type=submit]'); await toast(p, /Contato e tarefa registrados/);
  const it = raw.prepare('SELECT * FROM crm_interactions WHERE student_id = ?').get(VINTE), tk = raw.prepare('SELECT * FROM crm_tasks WHERE student_id = ?').get(VINTE);
  assert.deepEqual([it.kind, it.outcome, it.staff_id, tk.title, tk.assignee_id, tk.due_date], ['whatsapp', 'quer_voltar', RAFA, 'Retorno: Davi', RAFA, addD(today, 3)]);
  await p.waitForFunction(id => /Quer voltar/.test(document.querySelector(`.crm-rt[data-id="${id}"]`)?.textContent || ''), VINTE);
  const row = await p.textContent(`.crm-rt[data-id="${VINTE}"]`);
  assert.match(row, /1 tarefa/); assert.match(row, /WhatsApp ontem · Professor Rafael/);
  assert.equal(await kpi(p, 'contatados'), '1'); assert.equal(await kpi(p, 'pendentes'), '1');
  assert.equal(await p.$eval(`.crm-rt[data-id="${VINTE}"] .crm-rt-days b`, e => e.textContent), '22', 'contato não tira da lista');
});
await step('ficha do aluno: situação, histórico com autor, edição e tarefa', async () => {
  await p.click(`.crm-rt[data-id="${VINTE}"] .crm-rt-who`); await p.waitForFunction(id => location.hash === '#aluno/' + id, VINTE);
  await p.click('[data-act=detail-tab][data-id=acompanhamento]'); await p.waitForSelector('#crm-ret .crm-ret-st');
  const st = await p.textContent('#crm-ret .crm-ret-st');
  assert.match(st, /22 dias sem treinar · última presença em/); assert.match(st, /Em risco \(14\+ dias\)/); assert.match(st, /Quer voltar/);
  assert.match(await p.textContent('#crm-ret .crm-ev'), /WhatsApp\s*Quer voltar.*por Professor Rafael/s);
  assert.ok(await p.isVisible('#crm-tasks .crm-tk'), 'tarefa na ficha');
  await p.click('#crm-ret [data-act=crm-int-edit]'); await p.waitForSelector('#crm-ret-form');
  assert.equal(await p.locator('#crm-ret-form [name=mk_task]').count(), 0, 'editar não cria tarefa');
  await p.check('#crm-ret-form [name=outcome][value=conversou]'); await p.click('#crm-ret-form [type=submit]'); await toast(p, /Contato atualizado/);
  await p.waitForFunction(() => /Conversou/.test(document.querySelector('#crm-ret .crm-ev')?.textContent || ''));
  assert.equal(raw.prepare('SELECT outcome FROM crm_interactions WHERE student_id = ?').get(VINTE).outcome, 'conversou');
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-retencao-celular');
});
await step('tarefa concluída não é retorno; a presença oficial é', async () => {
  await p.click('#crm-tasks [data-act=crm-tk-done]'); await toast(p, /concluída/i);
  await p.goto('https://tatame.test/#acompanhamento/retencao'); await ready(p);
  assert.ok((await names(p)).includes('Davi Vinte'), 'tarefa concluída: continua na lista');
  assert.equal(await kpi(p, 'retornaram'), '0');
  await lesson(admin, today, [VINTE]);   // chamada confirmada pelo professor
  await p.goto('https://tatame.test/#alunos'); await p.goto('https://tatame.test/#acompanhamento/retencao'); await ready(p);
  assert.ok(!(await names(p)).includes('Davi Vinte'), 'presença oficial tira da lista');
  assert.equal(await kpi(p, 'retornaram'), '1'); assert.equal(await kpi(p, 'taxa'), '100%');
  await chip(p, 'retornaram'); assert.deepEqual(await names(p), ['Davi Vinte']);
  assert.match(await p.textContent(`.crm-rt[data-id="${VINTE}"]`), /voltou.*Contato em .+, com 21 dias sem treinar/s);
  await shot(p, 'retornaram-celular', false);
  await chip(p, 'todos');
});
await step('reativação: o mesmo cadastro volta a ativo e só sai da lista com presença', async () => {
  const n0 = nStu();
  await p.selectOption('#crm-rt-cad', 'afastado'); await ready(p);
  await p.click(`.crm-rt[data-id="${GIL}"] [data-act=crm-rt-reactivate]`); await p.click('[data-x=ok]'); await toast(p, /Cadastro reativado/);
  assert.equal(raw.prepare('SELECT status FROM students WHERE id = ?').get(GIL).status, 'ativo'); assert.equal(nStu(), n0, 'nenhum aluno novo');
  await p.selectOption('#crm-rt-cad', 'ativo'); await ready(p);
  assert.equal(await p.$eval(`.crm-rt[data-id="${GIL}"] .crm-rt-days b`, e => e.textContent), '50', 'reativado aparece entre os ausentes');
  await p.goto(`https://tatame.test/#aluno/${GIL}`); await p.click('[data-act=detail-tab][data-id=acompanhamento]'); await p.waitForSelector('#crm-ret .crm-ev');
  assert.match(await p.textContent('#crm-ret .crm-ev'), /Cadastro reativado \(estava inativo\).*por Professor Rafael/s);
  assert.equal(await p.locator('#crm-ret [data-act=crm-int-edit]').count(), 0);
});
await P.ctx.close();

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); cur = A.page; const d = A.page;
await step('desktop: painel em linhas e limite de risco do administrador', async () => {
  await d.goto('https://tatame.test/#acompanhamento/retencao'); await ready(d);
  const [a, b] = await d.$$eval(`.crm-rt[data-id="${TRINTA}"] .crm-rt-who, .crm-rt[data-id="${TRINTA}"] .crm-rt-acts`, es => es.map(e => e.getBoundingClientRect()));
  assert.ok(Math.abs(a.top - b.top) < 30, 'no desktop, aluno e ações na mesma linha');
  assert.ok(await noHScroll(d)); await shot(d, 'retencao-desktop', false);
  await d.click('[data-act=crm-rt-limit]'); await d.waitForSelector('#crm-rt-lim');
  await d.fill('#crm-rt-lim [name=d]', '3'); await d.click('#crm-rt-lim [type=submit]'); assert.match(await d.textContent('#crm-rt-lim-err'), /de 7 a 60/);
  await d.fill('#crm-rt-lim [name=d]', '21'); await d.click('#crm-rt-lim [type=submit]'); await toast(d, /Limite de risco atualizado/);
  await d.waitForFunction(() => /21 dias/.test(document.querySelector('#crm-rt-limit')?.textContent || '')); await ready(d);
  assert.match(await d.textContent('.crm-rt-chips [data-id=risco]'), /Em risco \(21\+\)/);
  assert.equal(await kpi(d, 'em_risco'), '2', 'Carla (15 dias) deixa de estar em risco');
  await d.goto('https://tatame.test/#painel'); await d.waitForFunction(() => /sem treinar há 21\+ dias/.test(document.body.textContent));
  await api(admin, 'PUT', '/api/settings/retention', { risk_days: 14 });
});
await step('Tarefas continua na mesma subaba', async () => {
  await d.goto('https://tatame.test/#acompanhamento/retencao'); await ready(d);
  await d.click('.crm-ac-seg [data-v=tarefas]'); await d.waitForFunction(() => location.hash === '#acompanhamento');
  await d.waitForSelector('#crm-tk-results[aria-busy=false]'); assert.ok(await d.isVisible('.crm-tk-seg'));
});

// ================= Portal =================
await step('sessão do Portal não vê a retenção nem registra contato (401)', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${TREINA}/portal/invite`, { kind: 'student', email: 'alice@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'alice@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#acompanhamento/retencao'); await Q.page.waitForSelector('form');
  const st = await Q.page.evaluate(async id => [(await fetch('/api/crm/retention')).status,
    (await fetch(`/api/students/${id}/interactions`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ kind: 'nota', body: 'x' }) })).status], SETE);
  assert.deepEqual(st, [401, 401]);
  await Q.ctx.close(); cur = d;
});
await step('a única presença nova é a da chamada; nenhum erro de JavaScript', async () => {
  const att = raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all();
  assert.equal(att.length, ATT0.length + 1);
  assert.deepEqual(att.filter(x => !ATT0.some(y => y.lesson_id === x.lesson_id && y.student_id === x.student_id)).map(x => x.student_id), [VINTE]);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM RETENÇÃO OK');
