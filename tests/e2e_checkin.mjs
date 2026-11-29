// E2E da tela de Check-in, no Chrome real, contra o servidor local de demonstração (dados em memória).
// Uso: em um terminal  node tools/dev-checkin.mjs 8790   e em outro  node tests/e2e_checkin.mjs [http://localhost:8790] [pasta-das-capturas]
// Precisa de TATAME_CHROME (caminho do chrome.exe). Cada execução deve partir de um servidor recém-iniciado.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:8790', OUT = process.argv[3] || 'checkin-capturas';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const errors = [];
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) { errors.push(m); log('FAIL', m); } else log('ok  ', m); };

async function session(opts, email, password) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(BASE + '/');
  await page.fill('input[type=email]', email); await page.fill('input[type=password]', password);
  await page.click('form#auth button[type=submit]');
  await page.waitForSelector('.nav');
  await page.goto(BASE + '/#checkin');
  await page.waitForSelector('.ck-class');
  await page.waitForTimeout(400);
  return { ctx, page };
}
const shot = async (page, name, full = false) => { await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };

// ---------------- desktop ----------------
{
  const { ctx, page } = await session({ viewport: { width: 1440, height: 900 } }, 'professor@tatame.local', 'tatame-local-123');
  assert(await page.locator('.nav a[data-tab=checkin].on').count() === 1, 'aba Check-in ativa na navegação');
  assert(await page.locator('.ck-class').count() === 4 + await page.locator('.ck-class:has-text("(demonstração)")').count(), 'aulas de hoje listadas (as quatro da grade e a de demonstração do portal)');
  const selName = await page.locator('.ck-class.on .ck-cinfo b').innerText();
  log('     aula sugerida:', selName);
  await shot(page, '01-desktop-inicial');

  // escolhe a aula das 19:00 (prevista, sem chamada)
  await page.click('.ck-class:has-text("19:00")');
  await page.waitForSelector('.ck-note:has-text("primeiro check-in")');
  assert(await page.locator('.ck-present .ck-empty').count() === 1, 'aula prevista: ninguém presente ainda');
  await page.fill('#ck-q', 'jul');
  await page.waitForTimeout(150);
  assert((await page.locator('.ck-row').first().innerText()).includes('Júlia Ferreira'), 'busca sem acento ("jul") encontra Júlia');
  await page.fill('#ck-q', 'duda');
  await page.waitForTimeout(150);
  assert((await page.locator('.ck-row').first().innerText()).includes('Eduarda Lima'), 'busca por apelido ("duda") encontra Eduarda');
  await page.fill('#ck-q', 'renata');
  await page.waitForTimeout(150);
  assert(await page.locator('.ck-row').count() === 0, 'aluna trancada não aparece no check-in');
  await page.fill('#ck-q', 'ana');
  await page.waitForTimeout(150);
  await shot(page, '02-desktop-busca');

  // registra com Enter
  await page.press('#ck-q', 'Enter');
  await page.waitForSelector('.ck-flash.ok');
  assert((await page.locator('.ck-flash.ok').innerText()).includes('Ana Souza'), 'Enter registra a primeira da busca (Ana Souza)');
  assert((await page.locator('.ck-class.on .ck-ccount b').innerText()) === '1', 'contador da aula: 1 presente');
  // mais dois pelo clique
  for (const q of ['bruno', 'helena']) { await page.fill('#ck-q', q); await page.waitForTimeout(120); await page.click('.ck-row >> nth=0'); await page.waitForSelector('.ck-flash.ok'); await page.waitForTimeout(250); }
  assert((await page.locator('.ck-present .ck-chip').count()) === 3, 'três presentes listados');
  assert(await page.inputValue('#ck-q') === '', 'busca limpa depois do registro (pronta para o próximo aluno)');
  assert(await page.evaluate(() => document.activeElement.id) === 'ck-q', 'foco volta para a busca');
  await shot(page, '03-desktop-sucesso');

  // já presente
  await page.fill('#ck-q', 'ana');
  await page.waitForTimeout(150);
  assert(await page.locator('.ck-row.is-present').count() >= 1, 'Ana aparece marcada como presente na busca');
  await page.click('.ck-row.is-present >> nth=0');
  await page.waitForSelector('.ck-flash.dup');
  await shot(page, '04-desktop-ja-presente');

  // confere no servidor: chamada gravada com os três
  const ag = await page.evaluate(async () => (await fetch(`/api/agenda?from=${S.today}&to=${S.today}`, { headers: { 'x-tatame': '1' } })).json());
  const noite = ag.items.find(i => i.start_time === '19:00');
  assert(noite.kind === 'lesson' && noite.attendees === 3, 'servidor: aula das 19:00 gravada com 3 presenças');

  // erro real: servidor fora do ar no meio do registro
  await page.route('**/api/lessons/**', r => r.abort());
  await page.fill('#ck-q', 'igor');
  await page.waitForTimeout(150);
  await page.click('.ck-row >> nth=0');
  await page.waitForSelector('.ck-flash.err');
  assert((await page.locator('.ck-flash.err').innerText()).includes('Sem conexão'), 'sem conexão: aviso de erro com a mensagem');
  await shot(page, '05-desktop-erro');
  await page.unroute('**/api/lessons/**');
  await page.click('[data-act=ck-retry]');
  await page.waitForSelector('.ck-flash.ok');
  assert((await page.locator('.ck-flash.ok').innerText()).includes('Igor Pacheco'), '"Tentar de novo" registra depois que a conexão volta');
  // desfazer
  await page.click('[data-act=ck-undo]');
  await page.waitForSelector('.toast.success');
  assert((await page.locator('.ck-present .ck-chip').count()) === 3, 'desfazer retira só o último (volta a 3)');

  // aula cancelada
  await page.click('.ck-class:has-text("12:15")');
  await page.waitForSelector('.ck-note.bad');
  assert(await page.locator('.ck-row[disabled]').count() > 0, 'aula cancelada: registro desabilitado');
  await shot(page, '06-desktop-aula-cancelada');
  await ctx.close();
}

// ---------------- professora (chamada aberta por outra pessoa) ----------------
{
  const { ctx, page } = await session({ viewport: { width: 1440, height: 900 } }, 'marina@tatame.local', 'tatame-local-456');
  await page.click('.ck-class:has-text("07:00")');
  await page.waitForSelector('.ck-note.warn');
  assert(await page.locator('.ck-row[disabled]').count() > 0, 'professora: chamada aberta pelo administrador fica só leitura (regra existente)');
  await shot(page, '07-desktop-chamada-de-outra-pessoa');
  // a professora pode abrir a chamada da aula dela (Avançado)
  await page.click('.ck-class:has-text("20:15")');
  await page.waitForTimeout(300);
  await page.fill('#ck-q', 'diego'); await page.waitForTimeout(120); await page.click('.ck-row >> nth=0');
  await page.waitForSelector('.ck-flash.ok');
  assert(true, 'professora registra presença na aula das 20:15');
  await ctx.close();
}

// ---------------- celular ----------------
{
  const { ctx, page } = await session({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, 'professor@tatame.local', 'tatame-local-123');
  await shot(page, '08-celular-inicial');
  await page.click('.ck-class:has-text("19:00")');
  await page.waitForTimeout(300);
  await page.fill('#ck-q', 'cam');
  await page.waitForTimeout(150);
  await shot(page, '09-celular-busca');
  await page.tap('.ck-row >> nth=0');
  await page.waitForSelector('.ck-flash.ok');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(300);
  await shot(page, '10-celular-sucesso');
  await page.fill('#ck-q', 'camila'); await page.waitForTimeout(150); await page.tap('.ck-row >> nth=0');
  await page.waitForSelector('.ck-flash.dup');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.waitForTimeout(200);
  await shot(page, '11-celular-ja-presente');
  await shot(page, '12-celular-pagina-inteira', true);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(sw <= 390, `celular sem rolagem horizontal (largura ${sw})`);
  const edges = await page.evaluate(() => [...document.querySelectorAll('.ck-panel, .ck-flash, .ck-search, .ck-row')].map(e => e.getBoundingClientRect().right));
  assert(Math.max(...edges) <= 390 - 15, `celular: painel, aviso, busca e linhas dentro da tela com margem (maior borda ${Math.max(...edges).toFixed(0)})`);
  assert(await page.inputValue('#ck-q') === 'camila', 'campo mantém o que foi digitado quando o aluno já estava presente');
  await ctx.close();
}
await browser.close();
if (errors.length) { console.log('\nERROS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nTUDO OK');
