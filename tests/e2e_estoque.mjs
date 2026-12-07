// E2E do EST-01: produtos e estoque. Administrador no desktop (1280x800): entrada pelos Ajustes, categorias, produto com
// variações por modelo, edição de variação, ajuste com justificativa e correção. Professor no celular (390x844): visão geral
// com alertas, filtros de produtos, entrada, saída barrada sem saldo, entrega a aluno pela ficha (aba Materiais), duplo toque
// sem duplicar, histórico filtrado, sem ações de administrador. Estados vazio e erro, Portal bloqueado, nenhuma presença criada.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_estoque.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-estoque');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const HEN = (await api(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10' })).j.student.id;
await api(admin, 'POST', '/api/lessons', { date: '2024-02-01', start_time: '07:00', end_time: '08:00', student_ids: [HEN] });
const ATT0 = JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all());
const nMov = () => raw.prepare('SELECT count(*) n FROM stock_movements').get().n;
const qtyOf = (prod, name) => raw.prepare('SELECT v.qty FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE p.name = ? AND v.name = ?').get(prod, name).qty;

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
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[01349]|status of 500|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0, cur = null;
const shot = (page, name, full = true) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const toast = (page, re) => page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source);
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));
const varCard = (page, name) => page.locator('.stk-var', { has: page.locator('.stk-var-h b', { hasText: new RegExp(`^${name}$`) }) });
let PROD = null;

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); cur = A.page; const d = A.page;
await step('entrada pelos Ajustes e estado vazio', async () => {
  await d.goto('https://tatame.test/#ajustes'); await d.click('a.stk-entry[href="#estoque"]'); await d.waitForFunction(() => location.hash === '#estoque');
  await d.waitForSelector('#stk-ov[aria-busy=false] .stk-empty');
  assert.match(await d.textContent('#stk-ov'), /Nenhum produto cadastrado/);
  assert.equal(await d.getAttribute('.nav a[data-tab=estoque]', 'aria-current'), 'page', 'Estoque destacado diretamente na sidebar desktop');
  assert.deepEqual(await d.$$eval('.nav a', as => as.map(a => a.dataset.tab)), ['painel', 'alunos', 'checkin', 'aulas', 'diario', 'tecnicas', 'diario-prof', 'estoque', 'graduacao', 'comunicacao', 'financeiro', 'inteligencia', 'convites', 'assinatura', 'personalizacao', 'ajustes'], 'navegação integrada: Check-in na principal e Gestão (Diário e radar, Estoque, Graduação, Comunicação, Financeiro, Inteligência, Convites, Assinatura, Personalização, Ajustes)');
});
await step('categorias e produto com variações (modelo de quimono, saldo e mínimo)', async () => {
  await d.goto('https://tatame.test/#estoque/produtos'); await d.waitForSelector('#stk-prod[aria-busy=false]');
  await d.click('[data-act=stk-cats]'); await d.waitForSelector('#stk-cat-new');
  await d.fill('#stk-cat-new [name=name]', 'Quimonos'); await d.click('#stk-cat-new button'); await toast(d, /Categoria criada/);
  await d.waitForSelector('[data-cat]'); await d.click('[data-act=close-sheet]');
  await d.click('.stk-top-acts [data-act=stk-prod-new]'); await d.waitForSelector('#stk-pf');
  await d.fill('#stk-pf [name=name]', 'Quimono Trançado'); await d.selectOption('#stk-pf [name=category_id]', { label: 'Quimonos' });
  await d.click('[data-tpl=quimono]'); assert.equal(await d.locator('.stk-vrow').count(), 5);
  const row = i => d.locator('.stk-vrow').nth(i);
  await row(1).locator('[name=v_min]').fill('2'); await row(1).locator('[name=v_qty]').fill('1');
  await row(2).locator('[name=v_min]').fill('3'); await row(2).locator('[name=v_qty]').fill('10'); await row(2).locator('[name=v_sku]').fill('QT-A2');
  await shot(d, 'novo-produto-desktop', false);
  await d.click('#stk-pf [type=submit]'); await toast(d, /Produto cadastrado/); await d.waitForFunction(() => location.hash.startsWith('#produto/')); await d.waitForSelector('.stk-var');
  PROD = (await d.evaluate(() => location.hash)).split('/')[1];
  assert.equal(await d.locator('.stk-var').count(), 5);
  assert.equal(await varCard(d, 'A2').locator('.stk-var-q b').textContent(), '10');
  assert.match(await varCard(d, 'A1').textContent(), /Estoque baixo/); assert.match(await varCard(d, 'A0').textContent(), /Sem estoque/);
  assert.match(await varCard(d, 'A2').textContent(), /Código QT-A2/);
  assert.match(await d.textContent('.stk-movs-l'), /Saldo inicial/);
  assert.ok(await noHScroll(d)); await shot(d, 'produto-desktop');
});
await step('editar variação (mínimo) e ajuste com justificativa', async () => {
  await varCard(d, 'A3').locator('[data-act=stk-var-edit]').click(); await d.waitForSelector('#stk-vf');
  assert.match(await d.textContent('#stk-vf'), /O saldo \(0\) não se edita aqui/);
  await d.fill('#stk-vf [name=min_qty]', '1'); await d.click('#stk-vf [type=submit]'); await toast(d, /Variação atualizada/);
  await varCard(d, 'A2').locator('[data-act=stk-move]').click(); await d.waitForSelector('#stk-mv [name=kind]');
  await d.click('.stk-dir [data-dir=saida]'); await d.check('#stk-mv [name=kind][value=ajuste_saida]');
  await d.fill('#stk-mv [name=quantity]', '1'); await d.click('#stk-mv [type=submit]');
  assert.match(await d.textContent('#stk-mv-err'), /Ajuste precisa de justificativa/);
  await d.fill('#stk-mv [name=note]', 'Contagem física: 9'); await d.click('#stk-mv [type=submit]'); await toast(d, /Ajuste \(saída\) registrada: saldo 10 → 9/);
  assert.equal(qtyOf('Quimono Trançado', 'A2'), 9);
});
await A.ctx.close();

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
await step('visão geral com alertas pelo mínimo de cada variação', async () => {
  await p.goto('https://tatame.test/#estoque'); await p.waitForSelector('#stk-ov[aria-busy=false] .stk-stats');
  const k = async key => (await p.textContent(`.stk-k[data-k=${key}] .stat-value`)).trim();
  assert.deepEqual([await k('produtos'), await k('baixo'), await k('zerado')], ['1', '1', '3']);
  assert.match(await p.textContent('.stk-alert'), /A0/); assert.match(await p.textContent('.stk-alert'), /A1.*mínimo 2/s);
  assert.equal(await p.locator('.stk-top-acts [data-act=stk-prod-new]').count(), 0, 'professor não cadastra produto');
  assert.ok(await noHScroll(p)); await shot(p, 'visao-geral-celular');
});
await step('produtos: filtro baixo ou zerado e busca por código', async () => {
  await p.click('[data-act=stk-alert-list]'); await p.waitForSelector('#stk-prod[aria-busy=false] .stk-p');
  assert.equal(await p.inputValue('#stk-f-stock'), 'alerta'); assert.match(await p.textContent('.stk-p'), /3 sem estoque.*1 baixo/s);
  await p.fill('#stk-q', 'QT-A2'); await p.waitForFunction(() => document.querySelectorAll('.stk-p').length === 1);
  await p.fill('#stk-q', 'zzz'); await p.waitForSelector('#stk-prod .stk-empty'); assert.match(await p.textContent('#stk-prod'), /Nenhum produto encontrado/);
  await p.fill('#stk-q', ''); await p.selectOption('#stk-f-stock', ''); await p.waitForSelector('.stk-p');
  assert.equal(await p.locator('[data-act=stk-cats]').count(), 0);
  assert.ok(await noHScroll(p)); await shot(p, 'produtos-celular', false);
});
await step('entrada e saída barrada sem saldo (professor não vê ajustes)', async () => {
  await p.click('.stk-p'); await p.waitForSelector('.stk-var');
  assert.equal(await p.locator('[data-act=stk-prod-edit], [data-act=stk-var-edit], [data-act=stk-var-new]').count(), 0, 'sem ações de catálogo');
  await varCard(p, 'A2').locator('[data-act=stk-move]').click(); await p.waitForSelector('#stk-mv [name=kind]');
  assert.ok(await fontsOk(p, '#stk-mv input:not([type=radio]), #stk-mv select, #stk-mv textarea'), 'campos com 16px');
  assert.deepEqual(await p.$$eval('#stk-mv [name=kind]', xs => xs.map(x => x.value)), ['compra', 'devolucao']);
  assert.match(await p.textContent('[data-saldo]'), /Saldo atual: 9/);
  await p.fill('#stk-mv [name=quantity]', '5'); await p.fill('#stk-mv [name=note]', 'Reposição'); await shot(p, 'movimentar-celular', false);
  await p.click('#stk-mv [type=submit]'); await toast(p, /Compra ou reposição registrada: saldo 9 → 14/);
  await p.waitForFunction(() => document.querySelector('.stk-var .stk-var-q b') && [...document.querySelectorAll('.stk-var')].some(c => /^A2/.test(c.textContent.trim()) && c.querySelector('.stk-var-q b').textContent === '14'));
  await varCard(p, 'A1').locator('[data-act=stk-move]').click(); await p.waitForSelector('#stk-mv [name=kind]');
  await p.click('.stk-dir [data-dir=saida]');
  assert.deepEqual(await p.$$eval('#stk-mv [name=kind]', xs => xs.map(x => x.value)), ['entrega', 'uso_interno', 'perda']);
  await p.check('#stk-mv [name=kind][value=perda]'); await p.fill('#stk-mv [name=quantity]', '3'); await p.click('#stk-mv [type=submit]');
  assert.match(await p.textContent('#stk-mv-err'), /Saldo insuficiente: há 1/); assert.equal(qtyOf('Quimono Trançado', 'A1'), 1);
  await p.click('[data-act=close-sheet]');
});
await step('entrega pela ficha do aluno (aba Materiais), duplo toque sem duplicar', async () => {
  await p.goto(`https://tatame.test/#aluno/${HEN}`); await p.click('[data-act=detail-tab][data-id=materiais]');
  await p.waitForSelector('#stk-mat[aria-busy=false] .stk-mat-empty');
  await p.click('[data-act=stk-deliver]'); await p.waitForSelector('#stk-mv [name=variant] option[value]:not([value=""])', { state: 'attached' });
  assert.match(await p.textContent('#sheet'), /Entregar material/); assert.match(await p.textContent('#sheet'), /Para Henrique Prado/);
  assert.ok(await p.isHidden('[data-kinds]') && await p.isHidden('[data-stu]'), 'aluno e motivo já definidos');
  assert.match(await p.textContent('[data-hint]'), /Não cria presença, cobrança nem pagamento/);
  const opt = await p.$$eval('#stk-mv [name=variant] option', os => os.find(o => /^A2/.test(o.textContent)).value); await p.selectOption('#stk-mv [name=variant]', opt);
  const m0 = nMov();
  await p.dblclick('#stk-mv [type=submit]'); await toast(p, /Entrega a aluno registrada: saldo 14 → 13/);
  await p.waitForSelector('#stk-mat .stk-mov');
  assert.equal(nMov(), m0 + 1, 'duplo toque: uma movimentação só'); assert.equal(qtyOf('Quimono Trançado', 'A2'), 13);
  assert.match(await p.textContent('#stk-mat'), /Entrega a aluno.*Quimono Trançado.*A2.*Professor Rafael/s);
  assert.ok(await noHScroll(p)); await shot(p, 'materiais-aluno-celular');
});
await step('histórico filtrado por motivo e tipo', async () => {
  await p.goto('https://tatame.test/#estoque/movimentacoes'); await p.waitForSelector('#stk-movs[aria-busy=false] .stk-mov');
  await p.selectOption('#stk-m-kind', 'entrega'); await p.waitForFunction(() => document.querySelector('#stk-movs[aria-busy=false]') && document.querySelectorAll('#stk-movs .stk-mov').length === 1);
  await p.selectOption('#stk-m-kind', ''); await p.selectOption('#stk-m-direction', 'entrada');
  await p.waitForFunction(() => document.querySelector('#stk-movs[aria-busy=false]') && [...document.querySelectorAll('#stk-movs .stk-q')].every(q => q.classList.contains('entrada')));
  assert.equal(await p.locator('#stk-movs [data-act=stk-correct]').count(), 0, 'professor não corrige');
  assert.ok(await noHScroll(p)); await shot(p, 'movimentacoes-celular', false);
});
await step('professor: API de catálogo e ajuste recusada', async () => {
  const st = await p.evaluate(async () => [(await fetch('/api/stock/products', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: '{"name":"Luva"}' })).status]);
  assert.deepEqual(st, [403]);
});
await P.ctx.close();

// ================= administrador: correção e erro =================
const B = await context({ width: 1280, height: 800 }, admin); cur = B.page; const b = B.page;
await step('correção da entrega: original fica, marcada como corrigida', async () => {
  await b.goto(`https://tatame.test/#produto/${PROD}`); await b.waitForSelector('.stk-movs-l');
  const row = b.locator('.stk-mov', { hasText: 'Entrega a aluno' });
  await row.locator('[data-act=stk-correct]').click(); await b.waitForSelector('#stk-cf');
  await b.click('#stk-cf [type=submit]'); assert.match(await b.textContent('#stk-cf-err'), /Explique o motivo/);
  await b.fill('#stk-cf [name=note]', 'Tamanho errado, devolvido'); await b.click('#stk-cf [type=submit]'); await toast(b, /Correção registrada: saldo 13 → 14/);
  await b.waitForSelector('.stk-mov.corrected'); assert.match(await b.textContent('.stk-mov.corrected'), /Corrigida/);
  assert.match(await b.textContent('.stk-movs-l'), /Correção.*corrige entrega a aluno/s);
  assert.equal(raw.prepare("SELECT count(*) n FROM stock_movements WHERE kind = 'entrega'").get().n, 1, 'a entrega original continua gravada');
});
await step('estado de erro com nova tentativa', async () => {
  await b.route('**/api/stock/overview', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha simulada.' }) }));
  await b.goto('https://tatame.test/#estoque'); await b.waitForSelector('[data-act=stk-ov-retry]');
  assert.match(await b.textContent('#stk-ov'), /Não foi possível carregar.*Falha simulada/s);
  await b.unroute('**/api/stock/overview'); await b.click('[data-act=stk-ov-retry]'); await b.waitForSelector('#stk-ov .stk-stats');
  assert.ok(await noHScroll(b)); await shot(b, 'visao-geral-desktop', false);
});
await B.ctx.close();

await step('Portal bloqueado; nenhuma presença; nenhum erro de JavaScript', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'hen@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#estoque'); await Q.page.waitForSelector('.ob-shell, form');
  assert.deepEqual(await Q.page.evaluate(async id => [(await fetch('/api/stock/overview')).status, (await fetch(`/api/students/${id}/materials`)).status], HEN), [401, 401]);
  await Q.ctx.close();
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E ESTOQUE OK');
