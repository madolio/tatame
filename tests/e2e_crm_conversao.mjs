// E2E do CRM-06: conversão do interessado em aluno. Aluno novo (dados do interessado, complemento, confirmação com Voltar),
// vínculo a aluno existente a partir do aviso de duplicidade, validação, conflito com outra pessoa convertendo ao mesmo tempo,
// perdido, menor de idade (contato não vira responsável, nenhuma conta do Portal), ficha convertida (vínculo, quem converteu,
// histórico preservado, sem ações de funil) e ficha do aluno (tarefas e histórico comercial sem duplicar), Portal bloqueado e
// presença intacta. Celular 390x844 (professor) e desktop 1280x800 (admin).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm_conversao.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm-conversao');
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
const GANHO = '0c7a0000-0000-4000-8000-000000000006';

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const HEN = (await api(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10', phone: '(11) 92222-0001' })).j.student.id;
await api(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', title: 'Fundamentos manhã', student_ids: [HEN] });
const lead = async b => (await api(rafaCk, 'POST', '/api/crm/leads', { owner_id: RAFA, ...b })).j.lead.id;
const JULIA = await lead({ name: 'Julia Ramos', phone: '(11) 91111-0001', email: 'julia@x.test', birth_date: '1996-04-12', source: 'instagram' });
await api(rafaCk, 'POST', `/api/crm/leads/${JULIA}/stage`, { stage_id: '0c7a0000-0000-4000-8000-000000000004' });
await api(rafaCk, 'POST', `/api/crm/leads/${JULIA}/interactions`, { kind: 'aula_experimental', body: 'Fez a aula experimental e gostou', occurred_at: localAt(2 * 3600e3) });
const T_JU = (await api(rafaCk, 'POST', '/api/crm/tasks', { lead_id: JULIA, title: 'Entregar o kimono', due_date: addD(today, 2), assignee_id: RAFA })).j.task.id;
const HLEAD = await lead({ name: 'Henrique P.', phone: '(11) 92222-0001', source: 'ex_aluno' });
const CONFL = await lead({ name: 'Carla Conflito', phone: '(11) 91111-0003', source: 'site' });
const PERD = await lead({ name: 'Paula Perdida', phone: '(11) 91111-0004', source: 'site' });
await api(rafaCk, 'POST', `/api/crm/leads/${PERD}/lose`, { category: 'preco' });
const KID = await lead({ name: 'Lucas Pequeno', phone: '(11) 94444-0001', birth_date: '2016-06-01', source: 'indicacao', contact_relation: 'pai_mae', contact_name: 'Marta Pequeno' });
const DESK = await lead({ name: 'Diego Torres', email: 'diego@x.test', source: 'evento' });
const ATT0 = JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all());
const leadRow = id => raw.prepare('SELECT * FROM crm_leads WHERE id = ?').get(id);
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
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));
const noWrap = page => page.$$eval('.crm-conv-mode button', bs => bs.filter(b => b.offsetParent && b.scrollHeight > b.clientHeight + 1).map(b => b.textContent));
const openFicha = async (page, id) => { await page.goto(`https://tatame.test/#interessado/${id}`); await page.waitForSelector('.crm-hero h1'); };

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
await step('aluno novo: dados do interessado, complemento, confirmação com Voltar', async () => {
  await openFicha(p, JULIA); await p.waitForSelector('.crm-funil [data-act=crm-convert]');
  await p.click('.crm-funil [data-act=crm-convert]'); await p.waitForSelector('#crm-conv-form');
  assert.equal(await p.locator('.crm-conv-dups').count(), 0, 'sem duplicidade, sem aviso');
  assert.equal(await p.getAttribute('.crm-conv-mode [data-mode=novo]', 'aria-pressed'), 'true');
  assert.deepEqual(await p.$$eval('#crm-conv-form [data-pane=novo] input', is => is.map(i => i.value)), ['Julia Ramos', '1996-04-12', today, '(11) 91111-0001', 'julia@x.test']);
  assert.ok(await fontsOk(p, '#crm-conv-form input, #crm-conv-form select'), 'campos com 16px'); assert.deepEqual(await noWrap(p), []);
  await p.selectOption('#crm-conv-form [name=belt]', 'azul'); await p.selectOption('#crm-conv-form [name=degrees]', '1');
  await shot(p, 'converter-novo-celular', false);
  await p.click('#crm-conv-form [type=submit]'); await p.waitForSelector('.crm-conv-confirm:not([hidden])');
  assert.match(await p.textContent('.crm-conv-what'), /Cadastrar o aluno Julia Ramos \(faixa azul, 1º grau\) e marcar Julia Ramos como convertido\. Não dá para desfazer\./);
  assert.equal(leadRow(JULIA).status, 'aberto', 'nada é gravado antes de confirmar');
  await p.click('[data-conv-back]'); assert.ok(await p.isHidden('.crm-conv-confirm') && await p.isVisible('#crm-conv-form [type=submit]'));
  const n0 = nStu();
  await p.click('#crm-conv-form [type=submit]'); await shot(p, 'converter-confirmar-celular', false);
  await p.click('[data-conv-go]'); await toast(p, /Convertido em aluno: Julia Ramos/);
  const L = leadRow(JULIA), s = raw.prepare('SELECT * FROM students WHERE id = ?').get(L.student_id);
  assert.deepEqual([L.status, L.stage_id, L.converted_by, nStu()], ['convertido', GANHO, RAFA, n0 + 1]);
  assert.deepEqual([s.name, s.birth_date, s.phone, s.email, s.belt, s.degrees, s.start_date], ['Julia Ramos', '1996-04-12', '(11) 91111-0001', 'julia@x.test', 'azul', 1, today]);
});
await step('ficha convertida: vínculo, quem converteu, histórico preservado e nenhuma ação de funil', async () => {
  await p.waitForSelector('.crm-note.good a.btn');
  assert.match(await p.textContent('.crm-note.good'), /Convertido em aluno\s*Julia Ramos · .+ por Professor Rafael\. Os dados agora ficam na ficha do aluno; o histórico comercial continua aqui\./);
  assert.equal(await p.locator('[data-act=crm-convert], .crm-funil, [data-act=crm-int-new], [data-act=crm-edit], .crm-tk-sec [data-act=crm-tk-new]').count(), 0);
  await p.waitForSelector('#crm-hist .crm-ev');
  const hist = await p.$$eval('#crm-hist .crm-ev .crm-ev-h b', bs => bs.map(b => b.textContent));
  assert.ok(hist.includes('Convertido em aluno: Julia Ramos (cadastro novo)') && hist.includes('Aula experimental'), hist.join(' | '));
  assert.ok(await p.isVisible(`#crm-tasks .crm-tk[data-id="${T_JU}"]`), 'tarefa continua na ficha do interessado');
  assert.equal(await p.$eval('.crm-note.good a.btn', e => getComputedStyle(e).color), 'rgb(255, 255, 255)', 'texto do botão legível');
  const [nb, bb] = await p.$$eval('.crm-note.good > .grow, .crm-note.good a.btn', es => es.map(e => e.getBoundingClientRect()));
  assert.ok(bb.top >= nb.bottom - 1, 'no celular o botão fica abaixo do texto');
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-convertida-celular');
});
await step('ficha do aluno: tarefas e histórico comercial sem duplicar; aluno na lista de alunos', async () => {
  await p.click('.crm-note.good a.btn'); await p.waitForFunction(() => location.hash.startsWith('#aluno/'));
  const sid = leadRow(JULIA).student_id;
  await p.click('[data-act=detail-tab][data-id=acompanhamento]'); await p.waitForSelector('#crm-tasks .crm-tk'); await p.waitForSelector('#crm-orig-hist .crm-ev');
  assert.deepEqual(await p.$$eval('#crm-tasks .crm-tk', es => es.map(e => e.dataset.id)), [T_JU]);
  assert.match(await p.textContent('.crm-orig-sub'), /Veio do interessado Julia Ramos, convertido em .+ por Professor Rafael/);
  const ev = await p.$$eval('#crm-orig-hist .crm-ev', es => es.map(e => e.querySelector('.crm-ev-h b').textContent));
  assert.equal(ev.filter(t => /^Convertido em aluno/.test(t)).length, 1); assert.ok(ev.includes('Aula experimental'));
  assert.equal(await p.locator('#crm-orig-hist [data-act=crm-int-edit]').count(), 0, 'histórico do aluno só para consulta');
  assert.equal(raw.prepare('SELECT count(*) n FROM crm_tasks').get().n, 1);
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-aluno-historico-celular');
  await p.goto('https://tatame.test/#alunos'); await p.waitForSelector('#stu-list');
  assert.ok((await p.textContent('#stu-list')).includes('Julia Ramos'), 'aluno novo na lista de alunos');
  assert.equal(raw.prepare('SELECT count(*) n FROM students WHERE id = ?').get(sid).n, 1);
});
await step('aluno já cadastrado: aviso de duplicidade e vínculo sem novo cadastro', async () => {
  await openFicha(p, HLEAD); await p.click('.crm-funil [data-act=crm-convert]'); await p.waitForSelector('.crm-conv-dups');
  assert.match(await p.textContent('.crm-conv-dups'), /Henrique Prado\s*mesmo telefone/);
  assert.equal(await p.getAttribute('.crm-conv-mode [data-mode=vincular]', 'aria-pressed'), 'true', 'com duplicidade, abre em "Aluno já cadastrado"');
  assert.equal(await p.inputValue('#crm-conv-form [name=student_id]'), HEN);
  await p.click('.crm-conv-mode [data-mode=novo]'); assert.ok(await p.isVisible('[data-pane=novo]'));
  await p.click(`[data-conv-link="${HEN}"]`); assert.equal(await p.inputValue('#crm-conv-form [name=student_id]'), HEN);
  assert.ok(await noHScroll(p)); assert.deepEqual(await noWrap(p), []); await shot(p, 'vincular-duplicidade-celular', false);
  const n0 = nStu();
  await p.click('#crm-conv-form [type=submit]'); assert.match(await p.textContent('.crm-conv-what'), /Vincular Henrique P\. ao aluno Henrique Prado, sem novo cadastro/);
  await p.click('[data-conv-go]'); await toast(p, /Convertido em aluno: Henrique Prado/);
  assert.deepEqual([leadRow(HLEAD).student_id, nStu()], [HEN, n0]);
});
await step('validação na tela e conflito com outra pessoa convertendo ao mesmo tempo', async () => {
  await openFicha(p, CONFL); await p.click('.crm-funil [data-act=crm-convert]'); await p.waitForSelector('#crm-conv-form');
  await p.fill('#crm-conv-form [name=name]', ''); await p.click('#crm-conv-form [type=submit]');
  assert.match(await p.textContent('#crm-conv-err'), /Informe o nome do aluno/);
  await p.fill('#crm-conv-form [name=name]', 'Carla Conflito'); await p.click('#crm-conv-form [type=submit]'); await p.waitForSelector('.crm-conv-confirm:not([hidden])');
  await api(admin, 'POST', `/api/crm/leads/${CONFL}/convert`, { mode: 'vincular', student_id: HEN }).catch(() => {});   // HEN já vinculado: recusa
  await api(admin, 'POST', `/api/crm/leads/${CONFL}/convert`, { mode: 'novo', student: { name: 'Carla Conflito' } });   // outra pessoa converte antes
  const n0 = nStu();
  await p.click('[data-conv-go]'); await p.waitForFunction(() => /já foi convertido/.test(document.querySelector('#crm-conv-err').textContent));
  assert.equal(nStu(), n0, 'nenhum aluno duplicado');
  assert.equal(raw.prepare("SELECT count(*) n FROM students WHERE name = 'Carla Conflito'").get().n, 1);
  await p.click('[data-act=close-sheet]'); await p.waitForSelector('.crm-note.good');
});
await step('perdido: converte pelo aviso de perda', async () => {
  await openFicha(p, PERD); await p.waitForSelector('.crm-lost [data-act=crm-convert]');
  await p.click('.crm-lost [data-act=crm-convert]'); await p.click('#crm-conv-form [type=submit]'); await p.click('[data-conv-go]');
  await toast(p, /Convertido em aluno: Paula Perdida/);
  const L = leadRow(PERD); assert.deepEqual([L.status, L.lost_category, L.stage_id], ['convertido', null, GANHO]);
});
await step('menor de idade: contato não vira responsável e nenhuma conta do Portal é criada', async () => {
  const pa0 = raw.prepare('SELECT count(*) n FROM portal_accounts').get().n;
  await openFicha(p, KID); await p.click('.crm-funil [data-act=crm-convert]'); await p.waitForSelector('#crm-conv-form');
  assert.match(await p.textContent('#crm-conv-form [data-pane=novo]'), /Pai ou mãe: Marta Pequeno fez o contato: confira se o telefone e o e-mail são do aluno\. Quem fez o contato não vira responsável legal nem financeiro\./);
  await p.click('#crm-conv-form [type=submit]'); await p.click('[data-conv-go]'); await toast(p, /Convertido em aluno: Lucas Pequeno/);
  const s = raw.prepare('SELECT * FROM students WHERE id = ?').get(leadRow(KID).student_id);
  assert.equal(s.birth_date, '2016-06-01'); assert.ok(!Object.values(s).some(v => typeof v === 'string' && /Marta/.test(v)));
  assert.equal(raw.prepare('SELECT count(*) n FROM portal_accounts').get().n, pa0);
});
await P.ctx.close();

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); cur = A.page; const d = A.page;
await step('desktop: converter e abrir a ficha do aluno', async () => {
  await openFicha(d, DESK); await d.click('.crm-funil [data-act=crm-convert]'); await d.waitForSelector('#crm-conv-form');
  assert.deepEqual(await noWrap(d), []); assert.ok(await noHScroll(d)); await shot(d, 'converter-desktop', false);
  await d.click('#crm-conv-form [type=submit]'); await d.click('[data-conv-go]'); await toast(d, /Convertido em aluno: Diego Torres/);
  await d.waitForSelector('.crm-note.good a.btn'); assert.match(await d.textContent('.crm-note.good'), /por Admin Bia/);
  assert.ok(await noHScroll(d)); await shot(d, 'ficha-convertida-desktop', false);
  const fun = (await api(admin, 'GET', '/api/crm/funnel')).j;
  assert.equal(fun.totals.convertido, 6); assert.equal(fun.stages.find(s => s.id === GANHO).count, 6);
});

// ================= Portal =================
await step('sessão do Portal não converte: API 401 e o app da equipe pede login', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'hen@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const extra = await lead({ name: 'Extra Portal', phone: '(11) 96666-0001', source: 'site' });
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto(`https://tatame.test/#interessado/${extra}`); await Q.page.waitForSelector('form');
  const st = await Q.page.evaluate(async id => (await fetch(`/api/crm/leads/${id}/convert`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ mode: 'novo', student: { name: 'Extra Portal' } }) })).status, extra);
  assert.equal(st, 401); assert.equal(leadRow(extra).status, 'aberto');
  await Q.ctx.close(); cur = d;
});
await step('nenhuma presença criada e nenhum erro de JavaScript', async () => {
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM CONVERSÃO OK');
