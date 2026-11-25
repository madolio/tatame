// E2E do mural de avisos (migração 011), no Chrome real, contra o servidor de demonstração (dados em memória).
// Uso: node tests/with_dev_server.mjs 8794 tests/e2e_avisos.mjs [pasta-das-capturas]   (ou npm run test:e2e:avisos)
// Precisa de TATAME_CHROME. Cobre: professora publica pelo Painel (celular) com público e turma; o administrador fixa um aviso e
// agenda outro (desktop); a aluna e a responsável veem só o que é para elas no Início/Família; editar e excluir; nada de erro.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:8794', OUT = process.argv[3] || 'avisos-capturas';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const errors = [];
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) { errors.push(m); log('FAIL', m); } else log('ok  ', m); };
const shot = async (page, name, full = false) => { await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const ctxOf = async opts => {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('response', r => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  return { ctx, page };
};
async function staffLogin(page, email, password) {
  await page.goto(BASE + '/');
  await page.fill('input[type=email]', email); await page.fill('input[type=password]', password);
  await page.click('form#auth button[type=submit]'); await page.waitForSelector('.nav');
  await page.goto(BASE + '/#painel'); await page.waitForSelector('#av-dash');
}
async function portalLogin(page, email) {
  await page.goto(BASE + '/aluno/');
  await page.waitForSelector('#f-login');
  await page.fill('#f-login [name=email]', email); await page.fill('#f-login [name=password]', 'aluno-local-123');
  await page.click('#f-login button[type=submit]'); await page.waitForSelector('#root .app');
}
const publish = async (page, f) => {
  await page.click('[data-act=av-new]'); await page.waitForSelector('#av-f');
  await page.fill('#av-f [name=title]', f.title); await page.fill('#av-f [name=body]', f.body);
  if (f.audience) await page.selectOption('#av-f [name=audience]', f.audience);
  if (f.cls) await page.selectOption('#av-f [name=class_id]', { index: 1 });
  if (f.starts_on) await page.fill('#av-f [name=starts_on]', f.starts_on);
  if (f.pinned) await page.check('#av-f [name=pinned]');
  await page.click('#av-f button.full'); await page.waitForSelector('#av-f', { state: 'detached' });
  await page.waitForSelector(`.av-row:has-text("${f.title}")`);
};
const tomorrow = await (async () => { const d = new Date(); d.setDate(d.getDate() + 2); return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d); })();

// ================= professora no celular =================
{ const { ctx, page } = await ctxOf(MOBILE);
  await staffLogin(page, 'marina@tatame.local', 'tatame-local-456');
  assert((await page.locator('#av-body .av-empty').count()) === 1, 'Painel: mural vazio com explicação');
  await shot(page, '01-painel-celular-vazio');
  await publish(page, { title: 'Reunião de pais na quinta', body: 'Quinta, 19h, na recepção.\nAssunto: campeonato kids.', audience: 'responsaveis', cls: true });
  await publish(page, { title: 'Treino aberto no sábado', body: 'Open mat das 10h às 12h para todos.' });
  assert((await page.locator('.av-row').count()) === 2, 'professora publicou dois avisos e eles aparecem no mural');
  assert((await page.locator('.av-row:has-text("Reunião de pais") .av-meta').innerText()).includes('Só responsáveis'), 'linha mostra o público e a turma de referência');
  await page.click('.av-row:has-text("Treino aberto")'); await page.waitForSelector('.av-text');
  assert((await page.locator('[data-act=av-edit]').count()) === 1, 'autora vê Editar no próprio aviso');
  await page.click('[data-act=av-edit]'); await page.waitForSelector('#av-f');
  await page.fill('#av-f [name=title]', 'Treino aberto no sábado (open mat)'); await page.click('#av-f button.full');
  await page.waitForSelector('.av-row:has-text("(open mat)")');
  assert(true, 'autora edita o próprio aviso');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(sw <= 390, `celular: Painel com o mural sem rolagem lateral (${sw})`);
  await shot(page, '02-painel-celular-mural');
  await ctx.close(); }

// ================= administrador no desktop =================
{ const { ctx, page } = await ctxOf({ viewport: { width: 1440, height: 900 } });
  await staffLogin(page, 'professor@tatame.local', 'tatame-local-123');
  await publish(page, { title: 'Graduação dia 13', body: 'Cerimônia de graduação às 10h. Kimono limpo!', pinned: true });
  await publish(page, { title: 'Recesso de fim de ano', body: 'Sem aulas entre o Natal e o Ano-Novo.', starts_on: tomorrow });
  assert((await page.locator('.av-row').first().innerText()).includes('Graduação dia 13'), 'fixado vai para o topo');
  assert((await page.locator('.av-row:has-text("Recesso") .tag').innerText()).includes('Agendado'), 'aviso que começa depois aparece como Agendado');
  await page.click('.av-row:has-text("Reunião de pais")'); await page.waitForSelector('.av-text');
  assert((await page.locator('.av-text').innerText()).includes('Assunto: campeonato kids.') && (await page.locator('[data-act=av-edit]').count()) === 1, 'administrador abre o aviso de outra pessoa com o texto em várias linhas e pode editar');
  await shot(page, '03-desktop-aviso-aberto');
  await page.click('[data-act=close-sheet]');
  await shot(page, '04-painel-desktop');
  await ctx.close(); }

// ================= Portal: aluna e responsável =================
{ const { ctx, page } = await ctxOf(MOBILE);
  await portalLogin(page, 'ana@tatame.local');
  await page.waitForSelector('.notices');
  const t = await page.locator('.notices .notice b').allInnerTexts();
  assert(t.length === 2 && t[0].includes('Graduação dia 13') && t.some(x => x.includes('open mat')), `aluna vê os 2 avisos para todos, com o fixado primeiro (${t.join(' | ')})`);
  assert(!t.some(x => /Reunião de pais|Recesso/.test(x)), 'aluna não vê o aviso só para responsáveis nem o agendado');
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  assert(sw <= 390, `Portal no celular sem rolagem lateral (${sw})`);
  await shot(page, '05-portal-aluna-inicio');
  await ctx.close(); }
{ const { ctx, page } = await ctxOf(MOBILE);
  await portalLogin(page, 'familia@tatame.local');
  await page.waitForSelector('.notices');
  const t = await page.locator('.notices .notice b').allInnerTexts();
  assert(t.some(x => x.includes('Reunião de pais')) && t.length === 3, `responsável vê os de todos e o dos responsáveis (${t.length})`);
  assert((await page.locator('.notice:has-text("Reunião de pais") .n-meta').innerText()).startsWith('Turma '), 'aviso com turma de referência mostra a turma');
  await shot(page, '06-portal-familia');
  await ctx.close(); }

// ================= excluir =================
{ const { ctx, page } = await ctxOf({ viewport: { width: 1440, height: 900 } });
  await staffLogin(page, 'professor@tatame.local', 'tatame-local-123');
  await page.click('.av-row:has-text("Graduação dia 13")'); await page.waitForSelector('[data-act=av-del]');
  await page.click('[data-act=av-del]'); await page.click('#sheet [data-x=ok]');
  await page.waitForSelector('.av-row:has-text("Graduação dia 13")', { state: 'detached' });
  assert(true, 'administrador exclui um aviso e ele sai do mural');
  await ctx.close(); }
{ const { ctx, page } = await ctxOf(MOBILE);
  await portalLogin(page, 'ana@tatame.local'); await page.waitForSelector('.notices');
  assert(!(await page.locator('.notices').innerText()).includes('Graduação dia 13'), 'aviso excluído sumiu do Portal');
  await ctx.close(); }

await browser.close();
if (errors.length) { console.log('\nERROS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nE2E MURAL DE AVISOS OK');
