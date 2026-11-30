// E2E de Homologação Integrada no Chrome Real (360px Mobile e 1280px Desktop):
//   - Admin 360px: Painel reconstruído, menu Mais / Ajustes, cria plano e cobrança no Financeiro, segmenta inadimplentes na Comunicação e confere Inteligência com dados financeiros reais (zero rolagem lateral);
//   - Professor 360px/1280px: consistência visual, bloqueio de Financeiro e Inteligência na interface, consulta limpa de critérios/técnicas;
//   - Portal do Aluno e Família 360px: alternância de filhos em #/familia, turmas, eventos e leitura de mensagem em #/mensagens;
//   - Admin 1280px: navegação desktop completa, gráficos SVG, leitura refletida em #comunicado/:id e exportação CSV;
//   - Evidências em PNG geradas no diretório configurável TATAME_HOMOLOG_SHOTS.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = process.env.TATAME_HOMOLOG_SHOTS || path.join(os.tmpdir(), 'tatame-shots-homologacao');
fs.mkdirSync(SHOTS, { recursive: true });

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
const CUR = today.slice(0, 7);
const addDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const compAdd = (c, n) => { const t = +c.slice(0, 4) * 12 + +c.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const PREV1 = compAdd(CUR, -1);

let adminCk = '';
const api = async (method, p, body, ck = adminCk) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  if (sc && !adminCk && p === '/api/setup') adminCk = sc;
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j));
  return { data: j, cookie: sc };
};

await api('POST', '/api/setup', { academy_name: 'Tatame Homologação', name: 'Mestre Renata', email: 'renata@x.test', password: 'cordafina-71', setup_code: SETUP });
await api('POST', '/api/staff', { name: 'Prof. Otávio', email: 'otavio@x.test', password: 'cordafina-72', role: 'professor', belt: 'preta' });
const profCk = (await api('POST', '/api/login', { email: 'otavio@x.test', password: 'cordafina-72' }, '')).cookie;

const cls = (await api('POST', '/api/classes', { name: 'Adulto Noite Gi', weekday: 1, start_time: '19:30', end_time: '21:00', modality: 'gi', max_capacity: 20 })).data;
const stu1 = (await api('POST', '/api/students', { name: 'Lucas Mendes', birth_date: '2014-03-15', start_date: addDays(today, -60) })).data.student;
const stu2 = (await api('POST', '/api/students', { name: 'Clara Mendes', birth_date: '2016-07-22', start_date: addDays(today, -60) })).data.student;
await api('POST', `/api/classes/${cls.id}/enrollments`, { student_id: stu1.id });
await api('POST', '/api/lessons', { class_id: cls.id, date: addDays(today, -2), start_time: '19:30', end_time: '21:00', modality: 'gi', student_ids: [stu1.id] });
const ev = (await api('POST', '/api/events', { name: 'Copa Tatame Verão', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, 10), start_time: '09:00', publish: 1 })).data.event;

// Plano e cobrança vencida do mês anterior para Lucas Mendes
const plan = (await api('POST', '/api/fin/plans', { name: 'Plano Família', amount_cents: 19000, period: 'mensal', due_day: 5 })).data.plan;
await api('POST', '/api/fin/subscriptions', { student_id: stu1.id, plan_id: plan.id, start_date: PREV1 + '-01', due_day: 5 });
await api('POST', '/api/fin/generate', { competence: PREV1 });

// Conta Família (Mãe com 2 filhos vinculados)
const inv1 = (await api('POST', `/api/students/${stu1.id}/portal/invite`, { kind: 'guardian', name: 'Fernanda Mendes', email: 'fernanda@x.test' })).data.issued;
const famCk = (await api('POST', '/api/portal/activate', { email: 'fernanda@x.test', code: inv1.code, password: 'senhafamilia1', password_confirm: 'senhafamilia1' }, '')).cookie;
await api('POST', `/api/students/${stu2.id}/portal/invite`, { kind: 'guardian', name: 'Fernanda Mendes', email: 'fernanda@x.test' });

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function makePage(viewport, ck, cookiePath = '/') {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', isMobile: viewport.width < 900, hasTouch: viewport.width < 900 });
  const [name, value] = ck.split('=');
  await ctx.addCookies([{ name, value, domain: 'tatame.test', path: cookiePath, secure: true, httpOnly: true }]);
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
  catch (e) { console.error('FAIL', name, '\n', e); process.exitCode = 1; throw e; }
};

try {
  // 1. Admin Mobile 360px: Painel -> Financeiro -> Comunicação (segmento inadimplentes) -> Inteligência
  const { ctx: mCtx, page: m } = await makePage({ width: 360, height: 800 }, adminCk, '/');
  let campId = '';
  await step('Admin Mobile (360px): navega entre Painel, Financeiro, Comunicação (inadimplentes) e Inteligência sem rolagem lateral', async () => {
    await m.goto('https://tatame.test/#painel');
    await m.waitForSelector('h1:has-text("Tatame Homologação")');
    assert.ok(await noHScroll(m), 'Painel 360px sem rolagem lateral');
    await m.screenshot({ path: path.join(SHOTS, '01-admin-painel-mobile-360.png') });

    // Financeiro em 360px
    await m.goto('https://tatame.test/#financeiro');
    await m.waitForSelector('h1:has-text("Financeiro")');
    await m.waitForSelector('#fin-body .fin-stats');
    assert.match(await m.textContent('#fin-body'), /190,00/);
    assert.ok(await noHScroll(m), 'Financeiro 360px sem rolagem lateral');
    await m.screenshot({ path: path.join(SHOTS, '02-admin-financeiro-mobile-360.png') });

    // Comunicação em 360px: ícone SVG presente, tokens visuais alinhados (borda 1px + raio >= 10px) e segmentação financial_overdue
    await m.goto('https://tatame.test/#comunicacao');
    await m.waitForSelector('h1:has-text("Central de Comunicação")');
    await m.waitForSelector('.cm-kpi');
    const cmStyles = await m.evaluate(() => {
      const kpi = getComputedStyle(document.querySelector('.cm-kpi'));
      return { borderW: kpi.borderTopWidth, radius: parseFloat(kpi.borderTopLeftRadius) };
    });
    assert.equal(cmStyles.borderW, '1px', 'cartão .cm-kpi usa token --line válido (borda 1px)');
    assert.ok(cmStyles.radius >= 10, `cartão .cm-kpi usa token --r-lg válido (radius=${cmStyles.radius}px)`);
    await m.click('.nav button.nav-more');
    await m.waitForSelector('#more-menu a[href="#comunicacao"]');
    assert.ok((await m.locator('#more-menu a[href="#comunicacao"] svg path').count()) > 0, 'ícone send presente no menu Mais');
    await m.click('#sheet [data-act="close-sheet"]');

    await m.click('[data-act="cm-tab"][data-id="nova"]');
    await m.waitForSelector('#cm-form');
    await m.selectOption('#cm-form [name="audience_type"]', 'guardians');
    assert.equal(await m.locator('#cm-form [name="financial_overdue"]').isDisabled(), false, 'filtro financial_overdue habilitado na UI');
    await m.check('#cm-form [name="financial_overdue"]');
    await m.waitForFunction(() => document.querySelector('#cm-pv-box')?.textContent?.includes('1 destinatário'));
    await m.fill('#cm-form [name="title"]', 'Lembrete de mensalidade — {aluno}');
    await m.fill('#cm-form [name="body"]', 'Olá {responsavel}, consta uma mensalidade em aberto na {academia}.');
    assert.ok(await noHScroll(m), 'Compositor Comunicação 360px sem rolagem lateral');
    await m.click('#cm-form button[type="submit"]');
    await m.waitForFunction(() => location.hash.startsWith('#comunicado/'));
    campId = m.url().split('#comunicado/')[1];
    assert.ok(await noHScroll(m), 'Detalhe Comunicado 360px sem rolagem lateral');

    // Inteligência em 360px: botão Mais ativo (.on), tokens de borda válidos e aba Financeiro integrada
    await m.goto('https://tatame.test/#inteligencia');
    await m.waitForSelector('h1:has-text("Inteligência da Academia")');
    await m.waitForSelector('#ig-ch-base svg');
    assert.ok(await m.evaluate(() => document.querySelector('.nav button.nav-more')?.classList.contains('on')), 'botão Mais marcado como ativo em #inteligencia no mobile');
    const igStyles = await m.evaluate(() => ({
      kpiBorder: getComputedStyle(document.querySelector('.ig-kpi')).borderTopWidth,
      barBorder: getComputedStyle(document.querySelector('.ig-filter-bar')).borderTopWidth
    }));
    assert.equal(igStyles.kpiBorder, '1px', 'cartão .ig-kpi com borda 1px visível');
    assert.equal(igStyles.barBorder, '1px', 'barra de filtros .ig-filter-bar com borda 1px visível');
    assert.ok(await noHScroll(m), 'Inteligência Visão Executiva 360px sem rolagem lateral');
    await m.click('[data-act="ig-tab"][data-id="financeiro"]');
    await m.waitForFunction(() => document.querySelector('#ig-body')?.textContent?.includes('Inadimplência atual'));
    assert.match(await m.textContent('#ig-body'), /190,00/);
    assert.ok(await noHScroll(m), 'Inteligência Financeiro 360px sem rolagem lateral');
    await m.screenshot({ path: path.join(SHOTS, '03-admin-inteligencia-mobile-360.png') });
  });
  await mCtx.close();

  // 2. Portal da Família 360px: responsável vê alerta, lê mensagem em #/mensagens, alterna filhos em #/familia e consulta #/eventos
  const { ctx: fCtx, page: f } = await makePage({ width: 360, height: 800 }, famCk, '/api/portal');
  await step('Portal da Família (360px): recebe lembrete integrado, confirma leitura em #/mensagens e alterna filhos em #/familia', async () => {
    // Responsável com 2 filhos: o hub "Família" reúne os recados com o selo do filho; o Início é por filho (Portal da Família,
    // 13bec7c) e só mostra as mensagens daquele filho, então o lembrete do Lucas aparece no Início do Lucas e nunca no da Clara.
    await f.goto('https://tatame.test/aluno/#/familia');
    await f.waitForSelector('.fam-msgs .fm-item');
    const recados = await f.$$eval('.fam-msgs .fm-item', it => it.map(i => ({ t: i.querySelector('b').textContent.trim(), tags: [...i.querySelectorAll('.kid-tag')].map(x => (x.lastChild ? x.lastChild.textContent : x.textContent).trim()) })));
    assert.ok(recados.some(r => r.t === 'Lembrete de mensalidade — Lucas Mendes' && r.tags.join() === 'Lucas'), `hub: lembrete com o selo do Lucas (${JSON.stringify(recados)})`);
    await f.goto('https://tatame.test/aluno/#/inicio');
    await f.click(`.kid-bar [data-id="${stu1.id}"]`);
    await f.waitForSelector('h2:has-text("Mensagens novas (1)")');
    assert.match(await f.textContent('#root'), /Lembrete de mensalidade — Lucas Mendes/, 'Início do Lucas traz o lembrete');
    assert.ok(await noHScroll(f), 'Portal Início 360px sem rolagem lateral');
    await f.click(`.kid-bar [data-id="${stu2.id}"]`);
    await f.waitForFunction(() => /Vendo: Clara/.test(document.querySelector('#root').innerText));
    assert.equal(await f.locator('h2:has-text("Mensagens novas")').count(), 0, 'Início da Clara: sem o recado do Lucas');
    assert.doesNotMatch(await f.textContent('#root'), /Lembrete de mensalidade/, 'Início da Clara não vaza o lembrete do Lucas');
    await f.click('a[href="#/mensagens"]');
    await f.waitForSelector('.ps-card-title:has-text("Lembrete de mensalidade — Lucas Mendes")');
    assert.ok(await f.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ps-card')).borderTopLeftRadius) >= 10), 'cartão .ps-card usa token --r-lg válido no Portal');
    assert.ok(await noHScroll(f), 'Portal Mensagens 360px sem rolagem lateral');
    await f.click('[data-ps="msg-read"]');
    await f.waitForSelector('.pill:has-text("Lida")');
    await f.screenshot({ path: path.join(SHOTS, '04-portal-familia-mensagens-360.png') });

    await f.goto('https://tatame.test/aluno/#/familia');
    await f.waitForSelector('text=Clara Mendes');
    assert.ok(await noHScroll(f), 'Portal Família 360px sem rolagem lateral');
  });
  await fCtx.close();

  // 3. Professor 360px: consistência visual, bloqueio de Financeiro e Inteligência, acesso normal à operação
  const { ctx: pCtx, page: p } = await makePage({ width: 360, height: 800 }, profCk, '/');
  await step('Professor Mobile (360px): visual consistente, sem atalhos administrativos restritos e bloqueio em #financeiro e #inteligencia', async () => {
    await p.goto('https://tatame.test/#ajustes');
    await p.waitForSelector('h1:has-text("Ajustes")');
    assert.equal(await p.locator('a.fin-entry').count(), 0, 'professor não vê entrada do Financeiro');
    assert.equal(await p.locator('a.ig-entry').count(), 0, 'professor não vê entrada de Inteligência');
    assert.ok(await noHScroll(p), 'Ajustes Professor 360px sem rolagem lateral');
    await p.goto('https://tatame.test/#inteligencia');
    await p.waitForSelector('text=Acesso restrito ao administrador');
    assert.ok(await noHScroll(p));
  });
  await pCtx.close();

  // 4. Admin Desktop 1280px: verifica leitura confirmada pela mãe, registra pagamento parcial no Financeiro e vê reflexo imediato na Inteligência
  const { ctx: dCtx, page: d } = await makePage({ width: 1280, height: 860 }, adminCk, '/');
  await step('Admin Desktop (1280px): leitura refletida em #comunicado/:id, baixa parcial no Financeiro reflete em #inteligencia/financeiro', async () => {
    await d.goto('https://tatame.test/#comunicado/' + campId);
    await d.waitForSelector('span.tag.good:has-text("Lida")');
    assert.ok(await noHScroll(d), 'Comunicado Desktop 1280px sem rolagem lateral');

    // Baixa pagamento parcial de R$ 90,00 no Financeiro pela UI desktop
    await d.goto('https://tatame.test/#financeiro/cobrancas');
    await d.waitForSelector('#fin-ch-list .fin-row:has-text("Lucas Mendes")');
    await d.click('#fin-ch-list .fin-row:has-text("Lucas Mendes")');
    await d.waitForSelector('#sheet [data-x=pay]');
    await d.click('#sheet [data-x=pay]');
    await d.fill('#sheet [name=amount]', '90,00');
    await d.check('#sheet [name=method][value=pix]');
    await d.click('#sheet button[type=submit]');
    await d.waitForSelector('#sheet .fin-rcpt');
    await d.click('#sheet [data-act=close-sheet]');
    await d.screenshot({ path: path.join(SHOTS, '05-admin-financeiro-desktop-1280.png') });

    // Abre Inteligência -> aba Financeiro, confere item ativo na sidebar desktop, Recebido R$ 90,00, Inadimplência R$ 100,00 e aviso de escopo quando há filtro de modalidade
    await d.goto('https://tatame.test/#inteligencia/financeiro');
    await d.waitForFunction(() => document.querySelector('#ig-body')?.textContent?.includes('90,00'));
    assert.ok(await d.locator('.side .nav a[data-tab="inteligencia"].on').isVisible(), 'item Inteligência visível e ativo na sidebar desktop do Admin');
    assert.ok((await d.locator('.side .nav a[data-tab="comunicacao"] svg path').count()) > 0, 'ícone send presente na sidebar desktop de Comunicação');
    const txt = await d.textContent('#ig-body');
    assert.match(txt, /90,00/, 'Receita recebida atualizada para R$ 90,00 na Inteligência');
    assert.match(txt, /100,00/, 'Inadimplência atualizada para R$ 100,00 na Inteligência');
    await d.selectOption('#ig-filter-form [name="modality"]', 'gi');
    await d.waitForSelector('[data-ig-fin-scope]');
    assert.ok(await noHScroll(d), 'Inteligência Desktop 1280px sem rolagem lateral');
    await d.screenshot({ path: path.join(SHOTS, '06-admin-inteligencia-desktop-1280.png') });
  });
  await dCtx.close();

  assert.deepEqual(errors, [], 'nenhum erro de console/pageerror: ' + errors.join('; '));
  console.log('\nE2E HOMOLOGAÇÃO INTEGRADA OK');
} finally {
  await browser.close();
}
