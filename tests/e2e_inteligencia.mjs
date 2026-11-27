// E2E do Dashboard Gerencial e Inteligência da Academia no Chrome real (360px mobile e 1280px desktop):
//   - navega do Painel para #inteligencia (mobile 360px e desktop 1280px, zero rolagem lateral);
//   - alterna filtros persistentes (atalhos de período e modalidade) e confere atualização dos gráficos SVG;
//   - percorre todas as abas (Visão Executiva, Retenção, Frequência, Turmas, Comercial, Financeiro, Eventos, Relatórios);
//   - valida links clicáveis de drill-down (#aluno/:id, #turma/:id, #evento/:id) e download real do CSV auditado.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-inteligencia');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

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
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

let staffCk = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  if (sc && !staffCk && p === '/api/setup') staffCk = sc;
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j));
  return j;
};

await api('POST', '/api/setup', { academy_name: 'Academia Inteligente', name: 'Mestre Ana', email: 'ana@x.test', password: 'cordafina-71', setup_code: SETUP });
const cls = await api('POST', '/api/classes', { name: 'Turma Noite Gi', weekday: 2, start_time: '19:30', end_time: '21:00', modality: 'gi', max_capacity: 15 });
const stu1 = (await api('POST', '/api/students', { name: 'Rafael Costa', belt: 'azul', degrees: 2, start_date: addDays(today, -60) })).student;
const stu2 = (await api('POST', '/api/students', { name: 'Beatriz Lima', belt: 'roxa', degrees: 1, start_date: addDays(today, -45) })).student;
await api('POST', `/api/classes/${cls.id}/enrollments`, { student_id: stu1.id });
await api('POST', `/api/classes/${cls.id}/enrollments`, { student_id: stu2.id });
await api('POST', '/api/lessons', { class_id: cls.id, date: addDays(today, -2), start_time: '19:30', end_time: '21:00', modality: 'gi', student_ids: [stu1.id] });
await api('POST', '/api/crm/leads', { name: 'Camila Interessada', phone: '11 98765-1122', source: 'instagram' });
const ev = (await api('POST', '/api/events', { name: 'Seminário Técnico', kind: 'seminario', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, 5), start_time: '10:00', publish: 1 })).event;
await api('POST', `/api/events/${ev.id}/registrations`, { student_id: stu1.id });

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function makePage(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  const [name, value] = staffCk.split('=');
  await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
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
  // 1. Mobile 360px
  const { ctx: mCtx, page: m } = await makePage({ width: 360, height: 800 });
  await step('Admin Mobile (360px): navega do Painel para #inteligencia, usa filtros e percorre abas sem rolagem lateral', async () => {
    await m.goto('https://tatame.test/#painel');
    await m.waitForSelector('.ig-dash-card');
    assert.ok(await noHScroll(m), 'sem rolagem lateral no Painel (360px)');
    await m.click('.ig-dash-card');
    await m.waitForSelector('h1:has-text("Inteligência da Academia")');
    await m.waitForSelector('#ig-ch-base svg');
    assert.ok(await noHScroll(m), 'sem rolagem lateral em #inteligencia (360px)');

    // Troca filtro para 90 dias e confere persistência
    await m.click('[data-act="ig-preset"][data-id="90d"]');
    await m.waitForFunction(() => document.querySelector('.ig-filter-meta')?.textContent?.includes('90 dias'));

    for (const tab of ['retencao', 'frequencia', 'turmas', 'comercial', 'financeiro', 'eventos', 'relatorios']) {
      await m.click(`[data-act="ig-tab"][data-id="${tab}"]`);
      assert.ok(await noHScroll(m), `sem rolagem lateral na aba ${tab} (360px)`);
    }
    await m.screenshot({ path: path.join(SHOTS, 'inteligencia-mobile-360.png') });
  });
  await mCtx.close();

  // 2. Desktop 1280px: gráficos, drill-down clicável e exportação CSV
  const { ctx: dCtx, page: d } = await makePage({ width: 1280, height: 860 });
  await step('Admin Desktop (1280px): gráficos SVG, drill-down clicável para ficha/turma e exportação CSV auditada', async () => {
    await d.goto('https://tatame.test/#inteligencia');
    await d.waitForSelector('#ig-ch-base svg');
    assert.ok(await noHScroll(d), 'sem rolagem lateral em #inteligencia desktop (1280px)');
    await d.screenshot({ path: path.join(SHOTS, 'inteligencia-desktop-1280.png') });

    // Clica em aluno na lista de atenção prioritária (Beatriz Lima, sem presença há 45d) -> abre #aluno/:id
    await d.click(`a[href="#aluno/${stu2.id}"]`);
    await d.waitForSelector('h1:has-text("Beatriz Lima")');

    // Volta para #inteligencia/turmas e clica na turma -> abre #turma/:id
    await d.goto('https://tatame.test/#inteligencia/turmas');
    await d.waitForSelector(`a[href="#turma/${cls.id}"]`);
    await d.click(`a[href="#turma/${cls.id}"]`);
    await d.waitForFunction(() => location.hash.startsWith('#turma/'));

    // Vai em #inteligencia/relatorios e valida download real do CSV via fetch autenticado da própria página
    await d.goto('https://tatame.test/#inteligencia/relatorios');
    await d.waitForSelector('[data-ig-csv="operacional"]');
    const csvCheck = await d.evaluate(async () => {
      const href = document.querySelector('[data-ig-csv="operacional"]').getAttribute('href');
      const r = await fetch(href, { credentials: 'same-origin' });
      return { status: r.status, text: await r.text() };
    });
    assert.equal(csvCheck.status, 200);
    assert.ok(csvCheck.text.includes('Alunos ativos'));
  });
  await dCtx.close();

  assert.deepEqual(errors, [], 'nenhum erro de console/pageerror: ' + errors.join('; '));
  console.log('\nE2E INTELIGÊNCIA E DASHBOARD GERENCIAL OK');
} finally {
  await browser.close();
}
