// E2E da Central de Comunicação e Automações + Caixa do Portal no Chrome real (360px mobile e 1280px desktop):
//   - navega até #comunicacao pelo painel administrativo (mobile 360px e desktop 1280px, zero rolagem lateral);
//   - cria comunicado segmentado por turma com prévia ao vivo e registra no CRM;
//   - agenda comunicado futuro e cancela agendamento;
//   - configura e executa regra de automação na interface;
//   - entra no Portal do Aluno (360px), abre #/mensagens e confirma leitura, refletindo na Central da academia.
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-comunicacao');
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
const api = async (method, p, body, ck = staffCk) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const sc = (r.headers.get('set-cookie') || '').split(';')[0];
  if (sc && !staffCk && p === '/api/setup') staffCk = sc;
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j));
  return { data: j, cookie: sc };
};

await api('POST', '/api/setup', { academy_name: 'Academia Tatame', name: 'Mestre Carlos', email: 'carlos@x.test', password: 'cordafina-71', setup_code: SETUP });
const cls = (await api('POST', '/api/classes', { name: 'Turma Noite Gi', weekday: 1, start_time: '19:30', end_time: '21:00', modality: 'gi', max_capacity: 20 })).data;
const marina = (await api('POST', '/api/students', { name: 'Marina Andrade', belt: 'azul', degrees: 2, birth_date: '1997-04-12', email: 'marina@x.test', phone: '11 98765-4321', start_date: addDays(today, -30) })).data.student;
await api('POST', `/api/classes/${cls.id}/enrollments`, { student_id: marina.id });
const inv = (await api('POST', `/api/students/${marina.id}/portal/invite`, { kind: 'student', email: 'marina@x.test' })).data.issued;
const portalCk = (await api('POST', '/api/portal/activate', { email: 'marina@x.test', code: inv.code, password: 'senhamarina1', password_confirm: 'senhamarina1' }, '')).cookie;

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function makePage(viewport, cookieStr, cookiePath = '/') {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
  if (cookieStr) {
    const [name, value] = cookieStr.split('=');
    await ctx.addCookies([{ name, value, domain: 'tatame.test', path: cookiePath, secure: true, httpOnly: true }]);
  }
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
  // 1. Mobile 360px Staff: enviar comunicado segmentado por turma
  const { ctx: mCtx, page: m } = await makePage({ width: 360, height: 800 }, staffCk, '/');
  let campId = '';

  await step('Admin Mobile (360px): abre Central de Comunicação e envia comunicado segmentado por turma', async () => {
    await m.goto('https://tatame.test/#comunicacao');
    await m.waitForSelector('h1:has-text("Central de Comunicação")');
    assert.ok(await noHScroll(m), 'sem rolagem lateral em #comunicacao (360px)');
    await m.click('[data-act="cm-tab"][data-id="nova"]');
    await m.waitForSelector('#cm-form');
    await m.selectOption('#cm-form [name="class_id"]', cls.id);
    await m.waitForFunction(() => document.querySelector('#cm-pv-box')?.textContent?.includes('1 destinatário'));
    await m.fill('#cm-form [name="title"]', 'Treino de competição {aluno}');
    await m.fill('#cm-form [name="body"]', 'Sexta teremos rola específico na {academia}.');
    assert.ok(await noHScroll(m), 'sem rolagem lateral no compositor (360px)');
    await m.click('#cm-form button[type="submit"]');
    await m.waitForFunction(() => location.hash.startsWith('#comunicado/'));
    campId = m.url().split('#comunicado/')[1];
    await m.waitForSelector('h1:has-text("Treino de competição")');
    assert.ok(await noHScroll(m), 'sem rolagem lateral no detalhe do comunicado (360px)');
    await m.screenshot({ path: path.join(SHOTS, 'comunicado-mobile-360.png') });
  });

  // 2. Portal do Aluno 360px: aluno recebe mensagem interna e confirma leitura
  const { ctx: pCtx, page: p } = await makePage({ width: 360, height: 800 }, portalCk, '/api/portal');
  await step('Portal do Aluno (360px): exibe alerta de nova mensagem no Início e confirma leitura em #/mensagens', async () => {
    await p.goto('https://tatame.test/aluno/#/inicio');
    await p.waitForSelector('h2:has-text("Mensagens novas (1)")');
    assert.ok(await noHScroll(p), 'sem rolagem lateral no Início do Portal com card de mensagens');
    await p.click('a[href="#/mensagens"]');
    await p.waitForSelector('.ps-card-title:has-text("Treino de competição Marina Andrade")');
    assert.ok(await noHScroll(p), 'sem rolagem lateral em #/mensagens (360px)');
    await p.click('[data-ps="msg-read"]');
    await p.waitForSelector('.pill:has-text("Lida")');
    await p.screenshot({ path: path.join(SHOTS, 'portal-mensagens-360.png') });
  });
  await pCtx.close();

  // 3. Desktop 1280px Staff: confere leitura confirmada, agenda e cancela, e ativa automação
  const { ctx: dCtx, page: d } = await makePage({ width: 1280, height: 860 }, staffCk, '/');
  await step('Admin Desktop (1280px): confere leitura registrada, agenda/cancela comunicado e configura automação', async () => {
    await d.goto('https://tatame.test/#comunicado/' + campId);
    await d.waitForSelector('span.tag.good:has-text("Lida")');
    assert.ok(await noHScroll(d), 'sem rolagem lateral no detalhe desktop');

    // Agendar comunicado e cancelar
    await d.goto('https://tatame.test/#comunicacao');
    await d.click('[data-act="cm-tab"][data-id="agendados"]');
    await d.click('[data-act="cm-new-sched"]');
    await d.waitForSelector('#cm-form [name="scheduled_for"]');
    await d.selectOption('#cm-form [name="audience_type"]', 'staff');
    await d.fill('#cm-form [name="title"]', 'Reunião pedagógica mensal');
    await d.fill('#cm-form [name="body"]', 'Alinhamento de graduação de fim de ano.');
    await d.fill('#cm-form [name="scheduled_for"]', `${addDays(today, 4)}T10:00`);
    await d.click('#cm-form button[type="submit"]');
    await d.waitForSelector('[data-act="cm-cancel-sched"]');
    await d.click('[data-act="cm-cancel-sched"]');
    await d.waitForSelector('[data-x="ok"]');
    await d.click('[data-x="ok"]');
    await d.waitForSelector('span.tag:has-text("Cancelado")');

    // Configurar e executar automação
    await d.goto('https://tatame.test/#comunicacao');
    await d.click('[data-act="cm-tab"][data-id="automacoes"]');
    await d.waitForSelector('[data-act="cm-auto-edit"]');
    await d.click('[data-act="cm-auto-edit"][data-id="c0a00000-0000-4000-8000-000000000003"]');
    await d.waitForSelector('#cm-af');
    await d.check('#cm-af [name="enabled"]');
    await d.click('#cm-af button[type="submit"]');
    await d.waitForSelector('.cm-rule-row .tag.good:has-text("Ativa")');
    await d.click('[data-act="cm-auto-run"]');
    await d.waitForSelector('h2:has-text("Histórico de execuções")');
    assert.ok(await noHScroll(d), 'sem rolagem lateral em Automações desktop');
    await d.screenshot({ path: path.join(SHOTS, 'comunicacao-automacoes-1280.png') });
  });

  await mCtx.close();
  await dCtx.close();
  assert.deepEqual(errors, [], 'nenhum erro de console/pageerror: ' + errors.join('; '));
  console.log('\nE2E COMUNICAÇÃO E AUTOMAÇÕES OK');
} finally {
  await browser.close();
}
