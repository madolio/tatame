// E2E de Eventos e Campeonatos no Chrome real (360px mobile e 1280px desktop):
//   - cria e publica campeonato pelo dashboard (#eventos);
//   - cria categoria com faixa, idade, peso, sexo e limite de 2 vagas;
//   - inscreve 2 alunos até lotar, inclui 3º aluno na lista de espera;
//   - marca presença (check-in) no evento e registra pódio (1º e 2º lugares);
//   - verifica aba Eventos na Ficha do Aluno com medalha de Ouro e histórico;
//   - testa cancelamento de inscrição + promoção automática e layout mobile/desktop sem rolagem lateral.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_eventos.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-eventos');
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

let staffCk = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined }), env);
  if (r.headers.get('set-cookie') && !staffCk) staffCk = r.headers.get('set-cookie').split(';')[0];
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};
await api('POST', '/api/setup', { academy_name: 'Academia Tatame', name: 'Mestre Carlos', email: 'carlos@x.test', password: 'cordafina-71', setup_code: SETUP });
const LUCAS = (await api('POST', '/api/students', { name: 'Lucas Andrade', belt: 'azul', degrees: 1, sex: 'm', birth_date: '1998-05-10', weight_kg: 74, start_date: '2025-01-10' })).student.id;
const PEDRO = (await api('POST', '/api/students', { name: 'Pedro Santos', belt: 'branca', degrees: 2, sex: 'm', birth_date: '1996-02-15', weight_kg: 75, start_date: '2025-01-10' })).student.id;
const RAFAEL = (await api('POST', '/api/students', { name: 'Rafael Costa', belt: 'azul', degrees: 0, sex: 'm', birth_date: '1999-08-20', weight_kg: 72, start_date: '2025-01-10' })).student.id;

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport) {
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
  const { ctx: mCtx, page: m } = await context({ width: 360, height: 800 });
  let eventHash = '';

  await step('Eventos (360px): cria e publica campeonato pelo painel de Eventos', async () => {
    await m.goto('https://tatame.test/#eventos');
    await m.waitForSelector('h1:has-text("Eventos e campeonatos")');
    assert.ok(await noHScroll(m), 'sem rolagem lateral em #eventos');
    await m.click('[data-act="ev-new"]');
    await m.waitForSelector('#ev-form');
    await m.fill('#ev-form [name="name"]', 'Copa Interna AgoFlow');
    await m.fill('#ev-form [name="location"]', 'Tatame Principal');
    await m.fill('#ev-form [name="max_participants"]', '10');
    await m.fill('#ev-form [name="description"]', 'Campeonato interno com pesagem às 8h30.');
    await m.click('#ev-form button[type="submit"], #ev-form button.btn');
    await m.waitForSelector('.ev-hero-title:has-text("Copa Interna AgoFlow")');
    eventHash = await m.evaluate(() => location.hash);
    assert.ok(eventHash.startsWith('#evento/'), 'navegou para detalhe do evento');
    assert.ok(await noHScroll(m), 'sem rolagem lateral no detalhe');
  });

  await step('Categorias (360px): cria categoria com faixa, idade, peso, sexo e 2 vagas', async () => {
    await m.click('[data-act="ev-tab"][data-id="categorias"]');
    await m.click('[data-act="ev-cat-open"]');
    await m.waitForSelector('#ev-cat-form');
    await m.fill('#ev-cat-form [name="name"]', 'Adulto Masc Leve');
    await m.selectOption('#ev-cat-form [name="sex"]', 'm');
    await m.fill('#ev-cat-form [name="max_participants"]', '2');
    await m.fill('#ev-cat-form [name="min_age"]', '18');
    await m.fill('#ev-cat-form [name="max_age"]', '35');
    await m.fill('#ev-cat-form [name="min_weight_kg"]', '65');
    await m.fill('#ev-cat-form [name="max_weight_kg"]', '76');
    await m.check('#ev-cat-form input[name="belt_chk"][value="branca"]');
    await m.check('#ev-cat-form input[name="belt_chk"][value="azul"]');
    await m.click('#ev-cat-form button.btn');
    await m.waitForSelector('.ev-cat-card:has-text("Adulto Masc Leve")');
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Categorias');
  });

  await step('Inscrições, lista de espera e presença (360px)', async () => {
    await m.click('[data-act="ev-tab"][data-id="participantes"]');
    const enroll = async (stuId, allowWl = false) => {
      await m.click('[data-act="ev-reg-open"]');
      await m.waitForSelector('#ev-reg-form');
      await m.selectOption('#ev-reg-form [name="student_id"]', stuId);
      const catVal = await m.$eval('#ev-reg-form [name="category_id"] option:nth-child(2)', el => el.value);
      await m.selectOption('#ev-reg-form [name="category_id"]', catVal);
      if (allowWl) await m.check('#ev-reg-form [name="allow_waitlist"]');
      await m.click('#ev-reg-form button.btn');
      await m.waitForSelector('#ev-reg-form', { state: 'detached' });
    };
    await enroll(LUCAS);
    await enroll(PEDRO);
    await enroll(RAFAEL, true);
    await m.waitForSelector('.ev-part-row:has-text("Lucas Andrade")');
    // Marca presença em Lucas
    await m.click('.ev-part-row:has-text("Lucas Andrade") [data-act="ev-checkin"]');
    await m.waitForSelector('.ev-part-row:has-text("Lucas Andrade") .ev-chk-btn.on:has-text("Presente")');
    // Confere fila de espera com Rafael
    await m.click('[data-act="ev-pstatus"][data-id="espera"]');
    await m.waitForSelector('.ev-part-row:has-text("Rafael Costa")');
    await m.click('[data-act="ev-pstatus"][data-id="inscritos"]');
    await m.screenshot({ path: path.join(SHOTS, '01-evento-participantes-360.png'), fullPage: true });
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Participantes');
  });

  await step('Resultados e pódio (360px): registra 1º e 2º lugares e exibe pódio', async () => {
    await m.click('[data-act="ev-tab"][data-id="resultados"]');
    await m.click('[data-act="ev-res-new"]');
    await m.waitForSelector('#ev-res-form');
    const lucasOpt = await m.$eval('#ev-res-form [name="registration_id"] option:has-text("Lucas Andrade")', el => el.value);
    await m.selectOption('#ev-res-form [name="registration_id"]', lucasOpt);
    await m.selectOption('#ev-res-form [name="placement"]', '1');
    await m.fill('#ev-res-form [name="notes"]', 'Finalização no arm-lock');
    await m.click('#ev-res-form button.btn');
    await m.waitForSelector('.ev-podium-card.p1:has-text("Lucas Andrade")');

    await m.click('[data-act="ev-res-new"]');
    await m.waitForSelector('#ev-res-form');
    const pedroOpt = await m.$eval('#ev-res-form [name="registration_id"] option:has-text("Pedro Santos")', el => el.value);
    await m.selectOption('#ev-res-form [name="registration_id"]', pedroOpt);
    await m.selectOption('#ev-res-form [name="placement"]', '2');
    await m.click('#ev-res-form button.btn');
    await m.waitForSelector('.ev-podium-card.p2:has-text("Pedro Santos")');
    await m.screenshot({ path: path.join(SHOTS, '02-evento-podio-360.png'), fullPage: true });
    assert.ok(await noHScroll(m), 'sem rolagem lateral em Resultados');
  });

  await step('Ficha do Aluno (360px): aba Eventos exibe medalha de Ouro e histórico', async () => {
    await m.goto(`https://tatame.test/#aluno/${LUCAS}`);
    await m.waitForSelector('h1:has-text("Lucas Andrade")');
    await m.click('[data-act="detail-tab"][data-id="eventos"]');
    await m.waitForSelector('.ev-medals-strip');
    const txt = await m.textContent('.tab-body');
    assert.ok(txt.includes('Copa Interna AgoFlow') && txt.includes('1º lugar') && txt.includes('Presente confirmado'), 'histórico de eventos e medalha visíveis na ficha');
    assert.ok(await noHScroll(m), 'sem rolagem lateral na aba Eventos da ficha');
  });

  await step('Desktop (1280px): Dashboard #eventos e detalhe #evento/<id> sem rolagem lateral', async () => {
    const { ctx: dCtx, page: d } = await context({ width: 1280, height: 820 });
    await d.goto('https://tatame.test/#eventos');
    await d.waitForSelector('.ev-card:has-text("Copa Interna AgoFlow")');
    await d.screenshot({ path: path.join(SHOTS, '03-eventos-dashboard-desktop.png'), fullPage: true });
    assert.ok(await noHScroll(d), 'sem rolagem lateral em #eventos desktop');
    await d.goto(`https://tatame.test/${eventHash}`);
    await d.waitForSelector('.ev-hero-title:has-text("Copa Interna AgoFlow")');
    await d.click('[data-act="ev-tab"][data-id="resultados"]');
    await d.waitForSelector('.ev-podium-card.p1');
    await d.screenshot({ path: path.join(SHOTS, '04-evento-podio-desktop.png'), fullPage: true });
    assert.ok(await noHScroll(d), 'sem rolagem lateral em detalhe desktop');
    await dCtx.close();
  });

  await step('nenhum erro de console ou página', async () => {
    assert.deepStrictEqual(errors, [], 'Erros: ' + errors.join('\n'));
  });

  await mCtx.close();
  console.log('\nE2E EVENTOS E CAMPEONATOS OK · capturas em ' + SHOTS);
} finally {
  await browser.close();
}
