// E2E do Portal do Aluno Completo no Chrome real (360px mobile, 320px extremo e 1280px desktop):
//   - Dashboard pessoal (#/inicio): atalhos contextuais, Minhas turmas, Próximos eventos, avisos;
//   - Turmas (#/turmas): consultar vagas, matricular, entrar na lista de espera em turma lotada, cancelar matrícula;
//   - Eventos (#/eventos): consultar evento publicado e categorias, inscrever-se, conferir pódio/resultados;
//   - Minha evolução (#/progresso): graduação, evolução por modalidade e medalhas/conquistas de eventos;
//   - Responsividade sem rolagem lateral e zero erros de console/página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_portal_completo.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-portal-completo');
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
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };

let staffCk = '';
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { body: j, cookie: sc };
};
staffCk = (await call('', 'POST', '/api/setup', { academy_name: 'Tatame Dojo', name: 'Mestre Joao', email: 'mestre@x.test', password: 'cordafina-71', setup_code: SETUP })).cookie;
const ana = (await call(staffCk, 'POST', '/api/students', { name: 'Ana Paula', belt: 'azul', degrees: 2, sex: 'f', birth_date: yearsAgo(27), weight_kg: 60, start_date: addDays(today, -300) })).body.student;
const bruno = (await call(staffCk, 'POST', '/api/students', { name: 'Bruno Silva', belt: 'roxa', degrees: 0, sex: 'm', birth_date: yearsAgo(29), weight_kg: 80, start_date: addDays(today, -300) })).body.student;

// Turmas: 1 aberta com vagas, 1 lotada por Bruno
const cOpen = (await call(staffCk, 'POST', '/api/classes', { name: 'Jiu-Jitsu Noite', weekday: 2, start_time: '19:00', end_time: '20:30', modality: 'gi', max_capacity: 15 })).body;
const cFull = (await call(staffCk, 'POST', '/api/classes', { name: 'Competição 20h30', weekday: 4, start_time: '20:30', end_time: '22:00', modality: 'nogi', max_capacity: 1 })).body;
await call(staffCk, 'POST', `/api/classes/${cFull.id}/enrollments`, { student_id: bruno.id });

// Evento aberto + evento anterior com 1º lugar para Ana
const evOpen = (await call(staffCk, 'POST', '/api/events', { name: 'Copa Aberta de Verão', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', location: 'Ginásio Municipal', event_date: addDays(today, 18), start_time: '09:00', end_time: '17:00', max_participants: 40, publish: true })).body.event;
await call(staffCk, 'POST', `/api/events/${evOpen.id}/categories`, { name: 'Adulto Feminino Azul', sex: 'f', belt_filter: ['azul'], min_age: 18, max_weight_kg: 65 });

const evPast = (await call(staffCk, 'POST', '/api/events', { name: 'Festival Interno', kind: 'festival', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, -30), start_time: '10:00', publish: true })).body.event;
const rPast = (await call(staffCk, 'POST', `/api/events/${evPast.id}/registrations`, { student_id: ana.id })).body.registration;
await call(staffCk, 'POST', `/api/events/${evPast.id}/registrations/${rPast.id}/checkin`, { checked_in: true });
await call(staffCk, 'POST', `/api/events/${evPast.id}/results`, { registration_id: rPast.id, outcome: 'podium', placement: 1 });
await call(staffCk, 'POST', `/api/events/${evPast.id}/status`, { action: 'close' });

// Graduação multi-modalidade para Ana (Evolução)
const gSys = (await call(staffCk, 'POST', '/api/grad/systems', { modality: 'Judô', name: 'Kyu', levels: [{ name: 'Branca', degrees: 0 }, { name: 'Amarela', degrees: 0 }] })).body.system;
await call(staffCk, 'POST', '/api/grad/enrollments', { request_id: 'req-e2e-p1', student_id: ana.id, system_id: gSys.id, level_id: gSys.levels[1].id, since: addDays(today, -100) });

// Convite e ativação da Ana no Portal
const inv = (await call(staffCk, 'POST', `/api/students/${ana.id}/portal/invite`, { kind: 'student', email: 'ana@portal.test' })).body.issued;
const portalCk = (await call('', 'POST', '/api/portal/activate', { email: 'ana@portal.test', code: inv.code, password: 'portal-seguro-2026' })).cookie;

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  const [name, value] = portalCk.split('=');
  await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/api/portal', secure: true, httpOnly: true }]);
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
  const { ctx: mCtx, page: m } = await context({ width: 360, height: 800 });

  await step('Dashboard Pessoal (#/inicio, 360px): atalhos contextuais, turmas e próximos eventos', async () => {
    await m.goto('https://tatame.test/aluno/#/inicio');
    await m.waitForSelector('.ps-quick');
    const txt = await m.textContent('#view-body');
    assert.ok(txt.includes('Turmas') && txt.includes('Eventos') && txt.includes('Copa Aberta de Verão'), 'atalhos e próximos eventos visíveis no Início');
    assert.ok(await noHScroll(m), 'sem rolagem lateral no Início');
    await m.screenshot({ path: path.join(SHOTS, '01-portal-inicio-360.png'), fullPage: true });
  });

  await step('Turmas (#/turmas, 360px): solicita matrícula, entra na lista de espera e cancela matrícula', async () => {
    await m.click('.ps-qcard[href="#/turmas"]');
    await m.waitForSelector('h1:has-text("Turmas e matrículas")');
    await m.waitForSelector('.ps-card:has-text("Jiu-Jitsu Noite")');
    // Matricula na turma aberta
    await m.click('.ps-card:has-text("Jiu-Jitsu Noite") [data-ps="cls-enroll"]');
    await m.waitForSelector('#ps-cls-flash:has-text("Matrícula confirmada")');
    // Entra na lista de espera na turma lotada
    await m.click('.ps-card:has-text("Competição 20h30") [data-ps="cls-enroll"]');
    await m.waitForSelector('#ps-cls-flash:has-text("lista de espera")');
    await m.screenshot({ path: path.join(SHOTS, '02-portal-turmas-360.png'), fullPage: true });
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Turmas');
    // Cancela da fila de espera (2 toques)
    await m.click('.ps-card.is-wl [data-ps="cls-cancel"]');
    await m.click('.ps-card.is-wl [data-ps="cls-cancel"]');
    await m.waitForSelector('#ps-cls-flash:has-text("Matrícula cancelada")');
  });

  await step('Eventos (#/eventos, 360px): inscreve-se em categoria elegível e consulta pódio', async () => {
    await m.goto('https://tatame.test/aluno/#/eventos');
    await m.waitForSelector('h1:has-text("Eventos e campeonatos")');
    await m.waitForSelector('.ps-cat:has-text("Adulto Feminino Azul")');
    await m.click('.ps-cat:has-text("Adulto Feminino Azul") [data-ps="ev-reg"]');
    await m.waitForSelector('#ps-ev-flash:has-text("Inscrição realizada")');
    await m.screenshot({ path: path.join(SHOTS, '03-portal-eventos-360.png'), fullPage: true });
    // Confere aba Resultados com o Ouro do Festival Interno
    await m.click('[data-ps="ev-tab"][data-v="resultados"]');
    await m.waitForSelector('.ps-podium-row.p1:has-text("Festival Interno")');
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Eventos');
  });

  await step('Minha Evolução (#/progresso, 360px): graduação, evolução por modalidade e medalhas', async () => {
    await m.goto('https://tatame.test/aluno/#/progresso');
    await m.waitForSelector('[aria-label="Evolução por modalidade"]');
    await m.waitForSelector('[aria-label="Eventos e conquistas"]');
    const txt = await m.textContent('#view-body');
    assert.ok(txt.includes('Judô') && txt.includes('Amarela') && txt.includes('Festival Interno'), 'evolução multi-modalidade e conquistas exibidas');
    await m.screenshot({ path: path.join(SHOTS, '04-portal-evolucao-360.png'), fullPage: true });
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Evolução');
  });

  await step('Responsividade extrema (320px) e Desktop (1280px) sem rolagem lateral', async () => {
    await m.setViewportSize({ width: 320, height: 640 });
    for (const r of ['inicio', 'turmas', 'eventos', 'progresso']) {
      await m.goto(`https://tatame.test/aluno/#/${r}`);
      await m.waitForSelector('#view-body > *');
      assert.ok(await noHScroll(m), `sem rolagem lateral em #/${r} a 320px`);
    }
    const { ctx: dCtx, page: d } = await context({ width: 1280, height: 820 });
    await d.goto('https://tatame.test/aluno/#/eventos');
    await d.waitForSelector('.ps-card:has-text("Copa Aberta de Verão")');
    assert.ok(await noHScroll(d), 'sem rolagem lateral em desktop');
    await dCtx.close();
  });

  await step('nenhum erro de console ou página', async () => {
    assert.deepStrictEqual(errors, [], 'Erros: ' + errors.join('\n'));
  });

  await mCtx.close();
  console.log('\nE2E PORTAL DO ALUNO COMPLETO OK · capturas em ' + SHOTS);
} finally {
  await browser.close();
}
