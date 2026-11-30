// E2E do CRM-08: relatórios do CRM em Alunos › Acompanhamento › Relatórios (só administrador). Indicadores do funil com
// período e comparação, períodos prontos e personalizado (com validação), filtros, gráficos, estados de carregamento, vazio e
// erro, interessados parados com link para a ficha, exportação CSV com os filtros, professor sem acesso, Portal bloqueado e
// nada gravado. Celular 390x844 e desktop 1280x800.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm_relatorios.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm-relatorios');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const localAt = (ms = 0) => { const p = Object.fromEntries(TZP.formatToParts(new Date(Date.now() - ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const T = localAt().slice(0, 10);
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const noon = d => `${d}T15:00:00.000Z`;

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const lead = async (name, phone, source, owner) => (await api(admin, 'POST', '/api/crm/leads', { name, phone, source, owner_id: owner })).j.lead.id;
const L1 = await lead('Julia Ramos', '(11) 91111-0001', 'instagram', RAFA), L2 = await lead('Marcos Lima', '(11) 91111-0002', 'instagram', RAFA);
const L3 = await lead('Rita Nunes', '(11) 91111-0003', 'site', null), L4 = await lead('Otavio Velho', '(11) 91111-0004', 'evento', null);
await api(admin, 'POST', `/api/crm/leads/${L2}/convert`, { mode: 'novo', student: { name: 'Marcos Lima' } });
await api(admin, 'POST', `/api/crm/leads/${L3}/lose`, { category: 'preco' });
await api(rafaCk, 'POST', `/api/crm/leads/${L1}/interactions`, { kind: 'ligacao', body: 'Ligou pedindo horários', occurred_at: localAt(3600e3) });
await api(rafaCk, 'POST', '/api/crm/tasks', { lead_id: L1, title: 'Retornar a ligação', due_date: addD(T, -1), assignee_id: RAFA });
const TRG = raw.prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'crm_leads_conversion_final'").get().sql;
raw.exec('DROP TRIGGER crm_leads_conversion_final');
const setL = (id, cols) => { for (const [k, v] of Object.entries(cols)) raw.prepare(`UPDATE crm_leads SET ${k} = ? WHERE id = ?`).run(v, id); };
setL(L1, { created_at: noon(addD(T, -3)) }); setL(L2, { created_at: noon(addD(T, -12)), converted_at: noon(addD(T, -2)) });
setL(L3, { created_at: noon(addD(T, -20)), lost_at: noon(addD(T, -5)) }); setL(L4, { created_at: noon(addD(T, -45)) });
raw.exec(TRG);
const snap = () => JSON.stringify(['crm_leads', 'students', 'attendance', 'crm_interactions', 'crm_tasks', 'settings'].map(t => raw.prepare(`SELECT count(*) n FROM ${t}`).get().n));
const SNAP0 = snap();

// ---------- navegador ----------
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', acceptDownloads: true, ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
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
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[01349]|status of 500|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0, cur = null;
const shot = (page, name, full = true) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const ready = page => page.waitForSelector('#crm-rp-body[aria-busy=false] .crm-rp-sec, #crm-rp-body[aria-busy=false] .card.empty');
const kv = (page, k) => page.$eval(`#rp-funil .crm-rp-k[data-k=${k}] .stat-value`, e => e.textContent.trim());
const per = async (page, id) => { await page.click(`.crm-rp-per [data-id="${id}"]`); await page.waitForSelector(`.crm-rp-per [data-id="${id}"][aria-pressed=true]`); await ready(page); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ================= administrador no celular =================
const M = await context({ width: 390, height: 844 }, admin); cur = M.page; const m = M.page;
await step('relatórios na subaba Acompanhamento, com período, definições e indicadores do funil', async () => {
  await m.goto('https://tatame.test/#acompanhamento'); await m.waitForSelector('.crm-ac-seg [data-v=relatorios]');
  await m.click('.crm-ac-seg [data-v=relatorios]'); await m.waitForFunction(() => location.hash === '#acompanhamento/relatorios'); await ready(m);
  assert.equal(await m.locator('.nav [href="#relatorios"], nav a:has-text("Relatórios")').count(), 0, 'nenhum item novo na navegação principal');
  assert.match(await m.textContent('#crm-rp-range'), new RegExp(`Período: de .+ a .+\\. Datas no horário da academia\\. Séries por dia\\.`));
  assert.deepEqual([await kv(m, 'total'), await kv(m, 'aberto'), await kv(m, 'convertido'), await kv(m, 'perdido'), await kv(m, 'taxa_conversao'), await kv(m, 'taxa_perda')], ['3', '1', '1', '1', '33,3%', '33,3%']);
  assert.match(await m.textContent('#rp-funil .crm-rp-def'), /Taxa de conversão = convertidos ÷ cadastrados no período/);
  assert.match(await m.textContent('#rp-funil .crm-rp-cmp'), /Período anterior .+ 1 cadastrado,/);
  for (const id of ['rp-ch-funil', 'rp-ch-perdas', 'rp-ch-ativ', 'rp-ch-conv']) assert.ok(await m.$(`#${id} svg`), `gráfico ${id}`);
  assert.match(await m.textContent('#rp-origem'), /Instagram\s*2\s*1\s*50%/); assert.match(await m.textContent('#rp-origem'), /Não informada\s*0\s*0\s*–/);
  assert.match(await m.textContent('#rp-perdas'), /Preço\s*1/);
  assert.match(await m.textContent('#rp-conversao'), /dias corridos entre a data de cadastro e a data de conversão/);
  assert.equal(await m.$eval('#rp-conversao .crm-rp-k[data-k=media] .stat-value', e => e.textContent.trim()), '10dias');
  assert.match(await m.textContent('#rp-retencao'), /Reativação, tarefa concluída e "quer voltar" não contam/);
  assert.ok(await noHScroll(m)); await shot(m, 'relatorios-celular');
});
await step('períodos prontos, personalizado com validação e filtros', async () => {
  await per(m, '7'); assert.equal(await kv(m, 'total'), '1');
  await per(m, 'total'); assert.equal(await kv(m, 'total'), '4'); assert.match(await m.textContent('#crm-rp-range'), /todo o período: de/);
  assert.match(await m.textContent('#rp-funil .crm-rp-cmp'), /Sem comparação/);
  await m.click('.crm-rp-per [data-id=custom]'); await m.waitForSelector('.crm-rp-dates:not([hidden])'); await ready(m);
  await m.fill('#crm-rp-from', addD(T, -5)); await m.fill('#crm-rp-to', addD(T, -10)); await m.dispatchEvent('#crm-rp-to', 'change');
  await m.waitForFunction(() => /antes da final/.test(document.querySelector('#crm-rp-derr')?.textContent || ''));
  await m.fill('#crm-rp-to', T); await m.dispatchEvent('#crm-rp-to', 'change'); await m.waitForFunction(() => !document.querySelector('#crm-rp-derr')?.textContent);
  await m.waitForFunction(() => document.querySelector('#rp-funil .crm-rp-k[data-k=total] .stat-value')?.textContent.trim() === '1'); await ready(m);
  await per(m, '30');
  await m.selectOption('#crm-rp-owner', RAFA); await ready(m);
  await m.waitForFunction(() => document.querySelector('#rp-funil .crm-rp-k[data-k=taxa_conversao] .stat-value')?.textContent.trim() === '50%');
  assert.match(await m.getAttribute('#crm-rp-export', 'href'), new RegExp(`owner=${RAFA}`));
  const csv = await m.evaluate(async h => { const b = new Uint8Array(await (await fetch(h)).arrayBuffer()); return { bom: b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, text: new TextDecoder().decode(b) }; }, await m.getAttribute('#crm-rp-export', 'href'));
  assert.ok(csv.bom); assert.match(csv.text, /"Filtros";"Responsável";"";"Professor Rafael"/); assert.match(csv.text, /"Funil";"Taxa de conversão \(%\)";"";"50"/);
  assert.ok(!csv.text.includes('(11) 9') && !csv.text.includes('Ligou pedindo'), 'sem telefone nem texto de interação');
  await m.selectOption('#crm-rp-owner', ''); await ready(m);
});
await step('estados: vazio, carregando e erro', async () => {
  await m.click('.crm-rp-per [data-id=custom]'); await m.waitForSelector('.crm-rp-dates:not([hidden])');
  await m.fill('#crm-rp-from', addD(T, -400)); await m.fill('#crm-rp-to', addD(T, -390)); await m.dispatchEvent('#crm-rp-to', 'change');
  await m.waitForFunction(() => document.querySelector('#rp-funil .crm-rp-k[data-k=total] .stat-value')?.textContent.trim() === '0'); await ready(m);
  assert.equal(await m.textContent('#rp-ch-funil .chart-empty'), 'Nenhum interessado cadastrado no período');
  assert.match(await m.textContent('#rp-perdas'), /Nenhuma perda no período/);
  assert.equal(await kv(m, 'taxa_conversao'), '–', 'sem cadastrados, taxa sem valor (não 0%)');
  await shot(m, 'relatorios-vazio-celular', false);
  await m.route('**/api/crm/reports?*', async r => { await sleep(600); await r.fallback(); });
  await m.click('.crm-rp-per [data-id="30"]'); await m.waitForSelector('#crm-rp-body[aria-busy=true]'); await ready(m);
  await m.unroute('**/api/crm/reports?*');
  await m.route('**/api/crm/reports?*', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha simulada no servidor.' }) }));
  await m.click('.crm-rp-per [data-id="7"]'); await m.waitForSelector('#crm-rp-body .card.empty [data-act=crm-rp-retry]');
  assert.match(await m.textContent('#crm-rp-body .card.empty'), /Não foi possível carregar os relatórios/);
  await m.unroute('**/api/crm/reports?*');
  await m.click('[data-act=crm-rp-retry]'); await m.waitForSelector('#crm-rp-body[aria-busy=false] .crm-rp-sec'); assert.equal(await kv(m, 'total'), '1');
});
await step('interessado parado abre a ficha', async () => {
  await per(m, '30');
  await m.click(`#rp-conversao .crm-rp-p[href="#interessado/${L1}"]`); await m.waitForSelector('.crm-hero h1');
  assert.equal(await m.textContent('.crm-hero h1'), 'Julia Ramos');
});
await M.ctx.close();

// ================= administrador no desktop =================
const D = await context({ width: 1280, height: 800 }, admin); cur = D.page; const d = D.page;
await step('desktop: duas colunas, gráficos e download do CSV', async () => {
  await d.goto('https://tatame.test/#acompanhamento/relatorios'); await ready(d);
  const [a, b] = await d.$$eval('#rp-funil .crm-rp-grid > *', es => es.map(e => e.getBoundingClientRect()));
  assert.ok(Math.abs(a.top - b.top) < 30 && b.left > a.right, 'etapas e gráfico lado a lado');
  assert.ok(await noHScroll(d)); await shot(d, 'relatorios-desktop', false);
  const [dl] = await Promise.all([d.waitForEvent('download'), d.click('#crm-rp-export')]);
  assert.match(dl.suggestedFilename(), /^crm-relatorio-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.csv$/);
  // O download interceptado pelo Playwright (route.fulfill) é cancelado: aqui vale o evento e o nome. Conteúdo e auditoria
  // do mesmo endereço já foram conferidos no passo do celular (fetch).
  assert.ok(raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'crm_report_exported'").get().n >= 1, 'exportação na auditoria');
});
await D.ctx.close();

// ================= professor =================
const Pr = await context({ width: 390, height: 844 }, rafaCk); cur = Pr.page; const p = Pr.page;
await step('professor: sem o botão Relatórios, sem a tela e sem a API', async () => {
  await p.goto('https://tatame.test/#acompanhamento'); await p.waitForSelector('.crm-ac-seg');
  assert.equal(await p.locator('.crm-ac-seg [data-v=relatorios]').count(), 0);
  await p.goto('https://tatame.test/#acompanhamento/relatorios'); await p.waitForSelector('.card.empty');
  assert.match(await p.textContent('.card.empty'), /Só o administrador vê os relatórios/);
  const st = await p.evaluate(async () => [(await fetch('/api/crm/reports')).status, (await fetch('/api/crm/reports.csv')).status]);
  assert.deepEqual(st, [403, 403]);
});
await Pr.ctx.close();

// ================= Portal =================
await step('sessão do Portal: 401', async () => {
  const HEN = (await api(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10' })).j.student.id;
  const inv = (await api(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'hen@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#acompanhamento/relatorios'); await Q.page.waitForSelector('form');
  assert.deepEqual(await Q.page.evaluate(async () => [(await fetch('/api/crm/reports')).status, (await fetch('/api/crm/reports.csv')).status]), [401, 401]);
  await Q.ctx.close();
});
await step('relatórios não gravam nada; nenhum erro de JavaScript', async () => {
  const s = JSON.parse(snap()), s0 = JSON.parse(SNAP0);
  assert.deepEqual([s[0], s[2], s[3], s[4], s[5]], [s0[0], s0[2], s0[3], s0[4], s0[5]]); assert.equal(s[1], s0[1] + 1, 'só o aluno criado para o Portal');
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM RELATÓRIOS OK');
