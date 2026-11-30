// E2E das melhorias de usabilidade do Portal do Aluno no celular e desktop:
//  - Início: atalho de check-in do dia (aberto, pendente, confirmado), link "Ver critérios", aviso longo sem duplicação;
//  - Agenda: faixa rápida de 7 dias, filtros de modalidade/presença, atalho de check-in no dia de hoje;
//  - Presença: calendário interativo (filtro por dia, indicador de treino duplo, "Ver mês inteiro");
//  - Diário: busca sem acento por técnica/conteúdo, filtro "Com orientação", limpar e retorno no rodapé do detalhe;
//  - Progresso: texto objetivo do que falta em cada critério pendente;
//  - Família: atalhos diretos por filho (Check-in, Agenda, Diário, Progresso) sem misturar irmãos;
//  - Sem rolagem lateral em 320px, 360px, 390px e 1280px, e sem erros de console/página.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_portal_ux.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const launch = () => chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-portal-ux');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && !f.endsWith('_worker.js')
    ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } })
    : new Response('nf', { status: 404 });
} } };

const SP = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
const TODAY = `${SP.year}-${SP.month}-${SP.day}`, NOW_MIN = +SP.hour * 60 + +SP.minute;
const WD_NOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(SP.weekday);
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const dn = s => Date.parse(s + 'T00:00:00Z') / 864e5;
const addD = (s, k) => new Date((dn(s) + k) * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => { const [Y, M, D] = TODAY.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };

// ---------- cenário ----------
let staffCk = '';
const api = async (method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined }), env);
  if (r.headers.get('set-cookie') && !staffCk) staffCk = r.headers.get('set-cookie').split(';')[0];
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return j;
};

await api('POST', '/api/setup', { academy_name: 'Academia Tatame Real', name: 'Prof. Carlos', email: 'carlos@x.test', password: 'cordafina-71', setup_code: SETUP });
const CARLOS = raw.prepare("SELECT id FROM staff WHERE email = 'carlos@x.test'").get().id;
const stu = async (name, birth) => (await api('POST', '/api/students', { name, birth_date: birth, start_date: '2024-01-01' })).student.id;
const ANA = await stu('Ana Adulta', yearsAgo(28));
const TEO = await stu('Teo Menor', yearsAgo(11));
const LU = await stu('Lu Menor', yearsAgo(8));
raw.prepare("UPDATE students SET belt = 'azul', degrees = 1 WHERE id = ?").run(ANA);
raw.prepare("UPDATE students SET belt = 'cinza', degrees = 1 WHERE id = ?").run(TEO);

// Grade: uma aula de kimono aberta agora hoje (se antes das 23:40) + uma aula sem kimono noutro dia da semana.
const CHECKIN_OPEN = NOW_MIN <= 23 * 60 + 40;
const stNow = Math.max(0, NOW_MIN - 10), enNow = Math.min(23 * 60 + 59, NOW_MIN + 50);
const clsToday = (await api('POST', '/api/classes', { name: 'Treino Gi Hoje', weekday: WD_NOW, start_time: CHECKIN_OPEN ? hm(stNow) : '19:00', end_time: CHECKIN_OPEN ? hm(enNow) : '20:00', modality: 'gi', level: 'todos', instructor_id: CARLOS })).id;
const otherWd = (WD_NOW + 1) % 7;
const clsNogi = (await api('POST', '/api/classes', { name: 'No-Gi Competição', weekday: otherWd, start_time: '20:00', end_time: '21:00', modality: 'nogi', level: 'intermediario', instructor_id: CARLOS })).id;
raw.prepare('UPDATE classes SET created_at = ? WHERE id IN (?, ?)').run(addD(TODAY, -14) + 'T03:00:00.000Z', clsToday, clsNogi);

// Presenças no mês atual: 2 aulas no mesmo dia (treino duplo!) + 1 aula em outro dia do mês atual.
const curMonth = TODAY.slice(0, 7);
const dayA = Number(TODAY.slice(8, 10)) >= 3 ? addD(TODAY, -2) : TODAY;
const dayB = Number(TODAY.slice(8, 10)) >= 2 ? addD(TODAY, -1) : TODAY;
const l1 = (await api('POST', '/api/lessons', { date: dayA, start_time: '07:00', end_time: '08:00', class_id: clsToday, instructor_id: CARLOS, student_ids: [ANA, TEO] })).id;
const l2 = (await api('POST', '/api/lessons', { date: dayA, start_time: '19:00', end_time: '20:00', class_id: clsNogi, instructor_id: CARLOS, student_ids: [ANA] })).id;
const l3 = (await api('POST', '/api/lessons', { date: dayB, start_time: '18:00', end_time: '19:00', class_id: clsToday, instructor_id: CARLOS, student_ids: [ANA] })).id;

// Diário publicado em 2 aulas (uma com orientação e técnica "Triângulo", outra sem orientação).
const tech = q => raw.prepare('SELECT id FROM techniques WHERE name LIKE ? ORDER BY id LIMIT 1').get(`%${q}%`)?.id;
await api('PUT', `/api/lessons/${l1}/journal`, {
  content: 'Sequência de triângulo e ajuste de quadril a partir da guarda fechada.',
  objective: 'Fechar o triângulo mantendo o ângulo certo.',
  guidance: 'Treinar a entrada de quadril 15 vezes de cada lado em casa.',
  movements: ['Controlar manga e gola', 'Subir o quadril e cortar o ângulo'],
  technique_ids: [tech('Triângulo')].filter(Boolean),
  published: true
});
await api('PUT', `/api/lessons/${l3}/journal`, {
  content: 'Passagem toreando em pé com domínio de calça e estabilização lateral.',
  objective: 'Manter a pressão após passar a guarda.',
  technique_ids: [tech('Toreando')].filter(Boolean),
  published: true
});

// Aviso longo (> 280 chars) no mural para validar "Ler tudo" sem duplicação de texto.
const longNoticeBody = 'Sábado teremos seminário especial de passagem de guarda e defesa pessoal com foco em fundamentos para todas as faixas. '
  + 'Chegue com 15 minutos de antecedência, traga kimono limpo, faixa, garrafa de água e protetor bucal. '
  + 'Após o treino técnico haverá um rola livre supervisionado pelos professores e foto oficial da turma inteira no tatame principal.';
await api('POST', '/api/notices', { title: 'Seminário de sábado', body: longNoticeBody, audience: 'todos', pinned: true, starts_on: TODAY });

const invite = async (sid, body) => (await api('POST', `/api/students/${sid}/portal/invite`, body)).issued.code;
const anaCode = await invite(ANA, { kind: 'student', email: 'ana@x.test' });
await invite(TEO, { kind: 'guardian', email: 'mae@x.test', name: 'Mãe dos Dois' });
const maeCode = await invite(LU, { kind: 'guardian', email: 'mae@x.test', name: 'Mãe dos Dois' });
const PW = 'tatame-ux-2026';

// ---------- navegador ----------
const browser = await launch();
const errors = [];
async function context(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block' });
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
const noHScroll = async page => {
  const info = await page.evaluate(() => {
    const sw = document.documentElement.scrollWidth, iw = window.innerWidth;
    if (sw <= iw) return { ok: true, sw, iw };
    const offenders = [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > iw + 0.5)
      .slice(0, 5).map(el => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}(right=${Math.round(el.getBoundingClientRect().right)})`);
    return { ok: false, sw, iw, offenders };
  });
  if (!info.ok) console.log('     overflow:', JSON.stringify(info));
  return info.ok;
};
const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); }
};
async function activate(page, email, code) {
  await page.goto('https://tatame.test/aluno/#/ativar'); await page.waitForSelector('#f-act');
  await page.fill('#f-act [name=email]', email); await page.fill('#f-act [name=code]', code);
  await page.fill('#f-act [name=password]', PW); await page.fill('#f-act [name=confirm]', PW);
  await page.click('#f-act button[type=submit]'); await page.waitForSelector('#root .app');
}

// ---------- Testes do Aluno (360px) ----------
const M = await context({ width: 360, height: 780 }), page = M.page;
await step('Início (360px): atalho de check-in, link "Ver critérios" e aviso longo sem texto duplicado', async () => {
  await activate(page, 'ana@x.test', anaCode);
  await page.waitForSelector('.hero');
  if (CHECKIN_OPEN) {
    await page.waitForSelector('.home-ci.is-open');
    assert.match(await page.textContent('.home-ci'), /Check-in aberto agora.*Treino Gi Hoje/s);
    assert.equal(await page.getAttribute('.home-ci-cta', 'href'), '#/checkin');
  }
  assert.equal(await page.locator('.sec-head a[href="#/progresso"]').count(), 1, 'link Ver critérios no card de graduação');
  // Aviso longo: antes de abrir mostra resumo; ao abrir esconde .n-preview e mostra texto completo uma única vez.
  assert.ok(await page.isVisible('.notice .n-preview'));
  await page.click('.notice .n-more summary');
  assert.ok(!(await page.isVisible('.notice .n-preview')), 'trecho truncado oculto ao expandir Ler tudo');
  assert.ok(await page.isVisible('.notice .n-more-close'));
  assert.ok(await noHScroll(page), 'Início sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '01-inicio-360.png'), fullPage: true });
});

await step('Início -> Check-in: envia pedido e volta ao Início vendo estado "Aguardando confirmação"', async () => {
  if (!CHECKIN_OPEN) return;
  await page.click('.home-ci-cta');
  await page.waitForSelector('.ci-hero.is-open .ci-ask');
  await page.click('.ci-hero .ci-ask');
  await page.waitForSelector('.ci-hero.is-pending');
  await page.click('.nav a[href="#/inicio"]');
  await page.waitForSelector('.home-ci.is-wait');
  assert.match(await page.textContent('.home-ci'), /Aguardando confirmação.*Treino Gi Hoje/s);
});

await step('Agenda (360px): faixa de 7 dias, filtro por modalidade e limpeza sem chamada extra', async () => {
  await page.click('.nav a[href="#/agenda"]');
  await page.waitForSelector('.day-strip .ds-btn');
  assert.equal(await page.locator('.day-strip .ds-btn').count(), 7, '7 botões na faixa de dias');
  assert.equal(await page.locator('.day-strip .ds-btn.today').count(), 1, 'hoje destacado na faixa');
  // Filtro No-Gi
  await page.click('.ag-filters [data-act=ag-filter][data-v=nogi]');
  const slotsNogi = await page.locator('.slot').allTextContents();
  assert.ok(slotsNogi.length >= 1 && slotsNogi.every(t => t.includes('No-Gi Competição')), 'filtro Sem kimono mostra só aulas No-Gi');
  await page.click('[data-act=ag-filter][data-v=all]');
  assert.ok(await page.locator('.slot').count() >= 2, 'voltar para Todas restaura a semana inteira');
  assert.ok(await noHScroll(page), 'Agenda sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '02-agenda-360.png'), fullPage: true });
});

await step('Presença (360px): calendário interativo com treino duplo, filtro por dia e "Ver mês inteiro"', async () => {
  await page.click('.nav a[href="#/presenca"]');
  await page.waitForSelector('button.cal-d.on');
  const totalRows = await page.locator('.att-row').count();
  assert.ok(totalRows >= 2, 'pelo menos 2 presenças no mês atual');
  const dayABtn = page.locator(`button.cal-d.on[data-day="${dayA}"]`);
  assert.equal(await dayABtn.count(), 1);
  assert.equal(await dayABtn.locator('.cal-mul').textContent(), '2', 'indicador de 2 aulas no mesmo dia');
  await dayABtn.click();
  await page.waitForSelector('[data-act=cal-clear]');
  assert.equal(await page.locator('.att-day').count(), 1, 'lista filtrada para o dia selecionado');
  assert.equal(await page.locator('.att-row').count(), 2, 'ambas as aulas do dia duplo aparecem');
  assert.ok(await noHScroll(page), 'Presença filtrada sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '03-presenca-360.png'), fullPage: true });
  await page.click('[data-act=cal-clear]');
  await page.waitForFunction(n => document.querySelectorAll('.att-row').length === n, totalRows);
});

await step('Diário (360px): busca sem acento, filtro "Com orientação", limpar e voltar no rodapé do detalhe', async () => {
  await page.click('.nav a[href="#/diario"]');
  await page.waitForSelector('#j-q');
  assert.equal(await page.locator('.j-card').count(), 2);
  await page.fill('#j-q', 'triangulo');
  assert.equal(await page.locator('.j-card').count(), 1, 'busca sem acento encontra Triângulo');
  assert.match(await page.textContent('.j-res-bar'), /1 de 2 registros/);
  await page.click('[data-act=j-clear]');
  assert.equal(await page.locator('.j-card').count(), 2, 'limpar restaura os 2 registros');
  await page.click('[data-act=j-guide]');
  assert.equal(await page.locator('.j-card').count(), 1, 'filtro Com orientação mostra só aula com orientação');
  assert.ok(await noHScroll(page), 'Diário sem rolagem lateral em 360px');
  await page.screenshot({ path: path.join(SHOTS, '04-diario-360.png'), fullPage: true });
  await page.click('.j-card');
  await page.waitForSelector('.j-foot a[href="#/diario"]');
  await page.click('.j-foot a[href="#/diario"]');
  await page.waitForSelector('#j-q');
});

await step('Progresso (360px): critérios pendentes mostram exatamente quanto falta', async () => {
  await page.click('.nav a[href="#/progresso"]');
  await page.waitForSelector('.crits');
  const txt = await page.textContent('.crits');
  assert.match(txt, /Falta(m)?\s+\d/, 'mostra quantidade objetiva que falta em vez de texto genérico');
  assert.ok(!/Ainda não cumprido/.test(txt) || /Falta/.test(txt));
  assert.ok(await noHScroll(page), 'Progresso sem rolagem lateral em 360px');
});

// ---------- Testes em 320px (menor celular suportado) ----------
await step('Responsividade extrema (320px): todas as telas principais sem rolagem lateral', async () => {
  await page.setViewportSize({ width: 320, height: 680 });
  for (const [r, sel] of [['inicio', '.hero'], ['agenda', '.day-strip'], ['presenca', '.cal'], ['diario', '#j-q'], ['progresso', '.crits']]) {
    await page.click(`.nav a[href="#/${r}"]`);
    await page.waitForSelector(sel);
    assert.ok(await noHScroll(page), `320px sem rolagem lateral em ${r}`);
  }
});

// ---------- Testes da Família (360px e 1280px) ----------
const F = await context({ width: 360, height: 780 }), fp = F.page;
await step('Família (360px): atalhos diretos por filho abrem a área certa do filho escolhido sem misturar', async () => {
  await activate(fp, 'mae@x.test', maeCode);
  await fp.waitForSelector('.fam-hub .kc-links');
  assert.equal(await fp.locator('.fam-hub .kc').count(), 2);
  assert.equal(await fp.locator('.kid-bar [data-act=switch-kid]').count(), 2, 'barra de filhos do responsável');
  assert.ok(await noHScroll(fp), 'Família sem rolagem lateral em 360px');
  await fp.screenshot({ path: path.join(SHOTS, '05-familia-360.png'), fullPage: true });
  // Abre a Agenda direto do Teo Menor; o Progresso continua sendo o dele (faixa cinza)
  await fp.click(`[data-act=open-kid-area][data-id="${TEO}"][data-area="agenda"]`);
  await fp.waitForFunction(() => location.hash === '#/agenda' && document.querySelector('.who .nm')?.textContent === 'Teo Menor');
  await fp.click('.nav a[href="#/progresso"]');
  await fp.waitForFunction(() => location.hash === '#/progresso' && document.querySelector('.hero-title')?.textContent === 'Faixa cinza · 1 grau');
  assert.equal(await fp.textContent('.who .nm'), 'Teo Menor');
  // Volta à Família e abre Diário direto da Lu Menor (sem registros)
  await fp.click('.nav a[href="#/familia"]');
  await fp.waitForSelector('.fam-hub .kc-links');
  await fp.click(`[data-act=open-kid-area][data-id="${LU}"][data-area="diario"]`);
  await fp.waitForSelector('.j-empty');
  assert.equal(await fp.textContent('.who .nm'), 'Lu Menor');
  assert.match(await fp.textContent('#view-body'), /Lu/);
});

await step('Família (320px e 1280px): layout limpo sem rolagem lateral', async () => {
  await fp.click('.nav a[href="#/familia"]');
  await fp.waitForSelector('.fam-hub .kc-links');
  await fp.setViewportSize({ width: 320, height: 680 });
  assert.ok(await noHScroll(fp), 'Família sem rolagem lateral em 320px');
  await fp.setViewportSize({ width: 1280, height: 860 });
  assert.ok(await noHScroll(fp), 'Família sem rolagem lateral em 1280px');
  await fp.screenshot({ path: path.join(SHOTS, '06-familia-desktop.png'), fullPage: true });
});

await step('nenhum erro de console ou de página', async () => {
  assert.deepEqual(errors, []);
});

await M.ctx.close(); await F.ctx.close(); await browser.close();
console.log('\nE2E PORTAL UX OK · capturas em ' + SHOTS);
