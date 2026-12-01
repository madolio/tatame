// E2E da Home Executiva do administrador (web/executiva.js), no Chrome real (1280px e 390px), sobre dados REAIS pela API:
//   - administrador: topo com os 4 indicadores do negócio (Receita do mês, Inadimplência, Base & Retenção, Frequência & Operação),
//     valores iguais aos da API, grade 4 colunas no desktop e 2x2 no celular, cada indicador leva à tela certa;
//   - Ações gerenciais: alertas consolidados (atraso, risco de evasão, estoque baixo, aptos, convites) com o destino de cada um;
//   - gráfico Recebido x Em aberto (por vencimento) e "Hoje no Tatame" compacto DEPOIS dos indicadores, com atalho do Financeiro;
//   - professor: continua no Painel operacional (Minhas aulas hoje), sem indicadores financeiros e sem nenhuma chamada ao financeiro;
//   - consultar não escreve nada; sem rolagem lateral nem erro de console.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_admin_home.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-admin-home'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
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
const mk = async (name, birth, start = '2025-01-10') => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: start })).j.student.id;
const ANA = await mk('Ana Aluna', '1995-05-05'), BETO = await mk('Beto Sumido', '1990-02-02'), CAIO = await mk('Caio Pagador', '1992-03-03');
const CLS = (await call(adm, 'POST', '/api/classes', { name: 'Jiu-Jitsu Noite', weekday: WD, start_time: '19:00', end_time: '20:00' })).j.id;
DB.raw.exec("UPDATE classes SET created_at = '2024-01-01T00:00:00.000Z'");
await call(adm, 'POST', '/api/lessons', { class_id: CLS, date: addD(TODAY, -1), start_time: '19:00', end_time: '20:00', student_ids: [ANA, CAIO], technique_ids: [] });
await call(adm, 'POST', '/api/lessons', { class_id: CLS, date: addD(TODAY, -40), start_time: '19:00', end_time: '20:00', student_ids: [BETO], technique_ids: [] });   // Beto: em risco
DB.raw.prepare("INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status, requested_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
  .run('a0000000-0000-4000-8000-000000000001', ANA, TODAY, CLS, 'c:' + CLS, 'Jiu-Jitsu Noite', '19:00', '20:00', 'pending', TODAY + 'T21:00:00.000Z');
// financeiro: no mês, Caio pagou e Ana deve; Ana também tem uma vencida antiga
const fin = async (m, p, b) => (await call(adm, m, '/api/fin' + p, b)).j;
const cobrar = async (sid, due, cents) => (await fin('POST', '/charges', { student_id: sid, description: 'Mensalidade', due_date: due, amount_cents: cents })).charge;
const MES = TODAY.slice(0, 7), D1 = MES + '-01', ATRASO = TODAY > D1 ? D1 : addD(TODAY, -3);
const cCaio = await cobrar(CAIO, D1, 20000); await fin('POST', '/payments', { charge_id: cCaio.id, amount_cents: 20000, method: 'pix', paid_at: TODAY });
await cobrar(ANA, ATRASO < D1 ? D1 : ATRASO, 20000);
await cobrar(ANA, addD(TODAY, -40), 15000);
await cobrar(BETO, addD(TODAY, 3), 18000);   // vence nos próximos 7 dias
// estoque: 1 variação abaixo do mínimo; convite pendente
await call(adm, 'POST', '/api/stock/products', { name: 'Faixa', variants: [{ name: 'branca', min_qty: 5, initial_qty: 2 }, { name: 'azul', min_qty: 2, initial_qty: 9 }] });
await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email: 'caio@p.test', student_id: CAIO });

const OV = (await call(adm, 'GET', '/api/fin/overview')).j, K = (await call(adm, 'GET', '/api/state')).j.dashboard.kpis;
const brl = c => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c / 100);
const norm = s => s.replace(/\s+/g, ' ');
assert.ok(OV.series.every(x => typeof x.open_cents === 'number'), 'série do financeiro traz o em aberto por mês');
assert.equal(OV.series.at(-1).open_cents, OV.open_cents, 'em aberto do mês na série = em aberto do mês no resumo');

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function ctxFor(width, ck, delay = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const [k, v] = ck.split('='); await ctx.addCookies([{ name: k, value: v, domain: 'tatame.test', path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]);
  const calls = [];
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    calls.push(req.method() + ' ' + u.pathname + u.search);
    if (delay[u.pathname]) await new Promise(r => setTimeout(r, delay[u.pathname]));
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v2, k2) => { hd[k2] = v2; });
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page, calls };
}
const noHScroll = p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };
const auditN = () => DB.raw.prepare('SELECT count(*) n FROM audit_log').get().n;

for (const WID of [1280, 390]) {
  const { ctx, page: p, calls } = await ctxFor(WID, adm);
  await step(`administrador (${WID}px): 4 indicadores do negócio no topo, com os valores da API`, async () => {
    const before = auditN();
    await p.goto('https://tatame.test/'); await p.waitForSelector('.ex');
    await p.waitForFunction(() => !document.querySelector('.ex .skeleton, .ex-row .skeleton, .ex-al-wait'));
    assert.equal(await p.evaluate(() => document.querySelector('#main > .top').nextElementSibling.className), 'ex', 'indicadores logo abaixo do título');
    assert.deepEqual(await p.$$eval('.ex-kpi', a => a.map(x => x.dataset.k)), ['receita', 'inadimplencia', 'base', 'frequencia']);
    const kpi = async k => norm(await p.textContent(`.ex-kpi[data-k=${k}]`));
    const rec = await kpi('receita');
    assert.ok(rec.includes(brl(OV.received_cents).replace(/\s/g, ' ')) || norm(rec).includes(norm(brl(OV.received_cents))), `receita recebida (${rec})`);
    assert.ok(rec.includes(norm(brl(OV.expected_cents))), 'receita prevista');
    const pct = Math.round(OV.expected_paid_cents / OV.expected_cents * 100);
    assert.match(rec, new RegExp(`${pct}% das mensalidades do mês pagas`));
    assert.equal(await p.getAttribute('.ex-kpi[data-k=receita] .ex-prog', 'aria-valuenow'), String(pct), 'barra de progresso = % pago');
    const ina = await kpi('inadimplencia');
    assert.ok(ina.includes(norm(brl(OV.overdue_cents))) && new RegExp(`${OV.overdue_students} alunos?`).test(ina), `inadimplência (${ina})`);
    const base = await kpi('base');
    assert.match(base, new RegExp(`${K.active_students} ativos`)); assert.match(base, new RegExp(`\\+${K.new_this_month} novos? no mês`));
    assert.ok(K.at_risk === 1 && /1 aluno em risco/.test(base), `em risco de evasão (${base})`);
    const fq = await kpi('frequencia');
    assert.match(fq, new RegExp(`${K.attendance_this_week} presenças na semana`)); assert.match(fq, /1 check-in pendente hoje/);
    assert.deepEqual(await p.$$eval('.ex-kpi', a => a.map(x => x.getAttribute('href'))), ['#financeiro', '#financeiro/inadimplencia', '#acompanhamento', '#checkin']);
    const cols = await p.evaluate(() => getComputedStyle(document.querySelector('.ex-kpis')).gridTemplateColumns.split(' ').length);
    assert.equal(cols, WID > 1100 ? 4 : 2, `grade de indicadores: ${WID > 1100 ? '4 colunas' : '2x2'}`);
    assert.equal(auditN(), before, 'abrir a home não escreve nada');
    assert.ok(await noHScroll(p)); await p.screenshot({ path: `${SHOTS}/admin-home-${WID}.png`, fullPage: true });
  });
  await step(`administrador (${WID}px): ações gerenciais consolidadas, cada uma com o seu destino`, async () => {
    const al = await p.$$eval('#ex-alerts li', ls => ls.map(l => ({ k: l.dataset.alert, cls: l.className, t: l.innerText.replace(/\s+/g, ' ').trim(), href: l.querySelector('a').getAttribute('href') })));
    const by = k => al.find(a => a.k === k);
    assert.ok(by('atraso') && by('atraso').cls.includes('bad') && new RegExp(`${OV.overdue_charges} mensalidades? atrasadas?`).test(by('atraso').t) && by('atraso').href === '#financeiro/inadimplencia', JSON.stringify(by('atraso')));
    assert.ok(by('risco') && /1 aluno em risco de evasão/.test(by('risco').t) && by('risco').href === '#acompanhamento');
    assert.ok(by('vencendo') && new RegExp(`${OV.upcoming.length} mensalidades? vence(m)? nos próximos 7 dias`).test(by('vencendo').t), 'mensalidade vencendo em 7 dias');
    assert.ok(by('estoque') && /1 item com estoque baixo/.test(by('estoque').t) && by('estoque').href === '#estoque');
    assert.ok(by('graduacao') && by('graduacao').href === '#graduacao');
    assert.ok(by('convites') && /1 convite pendente/.test(by('convites').t) && by('convites').href === '#convites');
    assert.equal(al[0].k, 'atraso', 'o mais grave primeiro');
  });
  await step(`administrador (${WID}px): gráfico Recebido x Em aberto e "Hoje no Tatame" compacto depois dos indicadores`, async () => {
    const leg = norm(await p.textContent('#ex-rev .ex-legend'));
    const s = OV.series.slice(-6), first = s.findIndex(x => x.expected_cents), sh = s.slice(first);
    assert.ok(leg.includes(norm(brl(sh.reduce((a, x) => a + x.expected_cents - x.open_cents, 0)))) && leg.includes(norm(brl(sh.reduce((a, x) => a + x.open_cents, 0)))), `legenda (${leg})`);
    assert.equal(await p.locator('#ex-rev .ex-bar').count(), sh.length, 'uma barra por mês com mensalidade (sem meses vazios antes de começar a cobrar)');
    const order = await p.evaluate(() => [...document.querySelectorAll('#main > *')].map(e => e.className.split(' ')[0]));
    assert.ok(order.indexOf('ex') < order.indexOf('ex-row') && order.indexOf('ex-row') < order.indexOf('ex-today'), `ordem: indicadores, ações, hoje (${order.join(',')})`);
    assert.equal(await p.locator('.ex-today .cc-actions button').count(), 3, 'Novo aluno, Nova aula e Convite');
    assert.equal(await p.getAttribute('.ex-today .cc-actions a', 'href'), '#financeiro', 'atalho do Financeiro');
    assert.ok(await p.locator('.ex-today .today').count() === 1, 'próxima chamada no Hoje no Tatame');
    assert.equal(await p.locator('.stats').count(), 0, 'a linha antiga de números operacionais saiu da home do administrador');
    await p.click('.ex-kpi[data-k=inadimplencia]'); await p.waitForFunction(() => location.hash === '#financeiro/inadimplencia');
  });
  await ctx.close();
  void calls;
}

// Carregamento progressivo: com o Financeiro lento (2,5 s), a estrutura, os números locais, "Hoje no Tatame" e os alertas das outras
// rotas aparecem antes; só os blocos do Financeiro esperam a própria resposta. A Home pede /api/fin/overview?lite=1.
await step('administrador (1280px): carregamento progressivo, o Financeiro lento não segura o resto da Home', async () => {
  const { ctx, page: p, calls } = await ctxFor(1280, adm, { '/api/fin/overview': 2500 });
  const t0 = Date.now(); await p.goto('https://tatame.test/'); await p.waitForSelector('.ex');
  await p.waitForSelector('#ex-alerts [data-alert=risco]'); await p.waitForSelector('#ex-alerts [data-alert=estoque]'); await p.waitForSelector('#ex-alerts [data-alert=convites]');
  const early = Date.now() - t0;
  assert.ok(await p.locator('#ex-receita .skeleton').count() === 1 && await p.locator('#ex-inad .skeleton').count() === 1 && await p.locator('#ex-rev .skeleton').count() === 1, 'KPIs financeiros ainda em esqueleto');
  assert.ok(await p.locator('.ex-kpi[data-k=base]').textContent().then(s => /ativos/.test(s)), 'Base & Retenção já preenchida (dados locais)');
  assert.ok(await p.locator('.ex-today .today').count() === 1, '"Hoje no Tatame" já visível');
  assert.ok(await p.locator('#ex-alerts .ex-al-wait').count() === 1, 'linha de espera dos alertas do Financeiro');
  assert.equal(await p.locator('#ex-alerts [data-alert=atraso]').count(), 0, 'alerta de atraso só depois do Financeiro');
  assert.ok(early < 2400, `blocos rápidos apareceram sem esperar o Financeiro (${early} ms)`);
  await p.waitForFunction(() => !document.querySelector('.ex .skeleton, .ex-al-wait')); assert.ok(await p.locator('#ex-alerts [data-alert=atraso]').count() === 1 && await p.locator('#ex-rev .ex-bar').count() > 0, 'Financeiro preenche KPIs, alerta e gráfico quando responde');
  assert.ok(calls.some(c => c === 'GET /api/fin/overview?lite=1'), 'a Home pede o resumo enxuto (?lite=1)');
  const lite = (await call(adm, 'GET', '/api/fin/overview?lite=1')).j, full = (await call(adm, 'GET', '/api/fin/overview')).j;
  assert.deepEqual(lite.pending_generation, [], 'lite não simula a geração'); assert.ok(full.pending_generation.length === 2, 'tela do Financeiro continua com as simulações');
  for (const k of ['received_cents', 'expected_cents', 'overdue_cents', 'overdue_students', 'series']) assert.deepEqual(lite[k], full[k], 'mesmos números: ' + k);
  await ctx.close();
});

for (const WID of [1280, 390]) {
  const { ctx, page: q, calls } = await ctxFor(WID, prof);
  await step(`professor (${WID}px): Painel operacional, sem indicadores do negócio nem chamada ao financeiro`, async () => {
    await q.goto('https://tatame.test/'); await q.waitForSelector('.ma-home'); await q.waitForTimeout(600);
    assert.equal(await q.locator('.ex, .ex-row, .ex-kpi').count(), 0, 'professor não vê a Home Executiva');
    assert.equal(await q.locator('.stats').count(), 1, 'professor mantém os números operacionais');
    assert.ok(!calls.some(c => /\/api\/(fin|stock\/overview|admin\/invites)/.test(c)), `nenhuma chamada administrativa (${calls.filter(c => /api/.test(c)).join(', ')})`);
    assert.equal((await call(prof, 'GET', '/api/fin/overview')).status, 403, 'servidor recusa o financeiro ao professor');
    assert.ok(await noHScroll(q));
  });
  await ctx.close();
}
await step('nenhum erro de JavaScript', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E HOME EXECUTIVA OK`);
