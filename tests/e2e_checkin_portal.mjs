// E2E do check-in pelo Portal, nos dois perfis, no Chrome real, contra o servidor local de demonstração (dados em memória).
// Uso: em um terminal  node tools/dev-checkin.mjs 8791   e em outro  node tests/e2e_checkin_portal.mjs [http://localhost:8791] [pasta-das-capturas]
// Precisa de TATAME_CHROME. Cada execução deve partir de um servidor recém-iniciado (a aula de demonstração está aberta para check-in).
// Contrato com a PWA do portal (docs/pwa-aluno-checkin.md, branch pwa-checkin-prep): rota #/checkin com link a[href="#/checkin"],
// "Aguarde"/aria-busy durante o pedido, "enviado" só com 2xx, nada guardado offline. O passo ?abrir=checkin depende do pwa-aluno.js
// daquela branch: sem ele, o passo é marcado como pendente da integração (não falha).
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:8791', OUT = process.argv[3] || 'checkin-portal-capturas';
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const errors = [], pend = [];
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) { errors.push(m); log('FAIL', m); } else log('ok  ', m); };
const shot = async (page, name, full = false) => { await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };
const PASS = 'aluno-local-123';
const MOBILE = { viewport: { width: 360, height: 760 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const ctxOf = async opts => {
  // Service worker liberado (a PWA do portal participa: ?abrir, aviso de atualização, faixa sem conexão).
  const ctx = await browser.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...opts });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
};
async function portalLogin(page, email) {
  await page.waitForSelector('#f-login');
  await page.fill('#f-login [name=email]', email); await page.fill('#f-login [name=password]', PASS);
  await page.click('#f-login button[type=submit]');
  await page.waitForSelector('#root .app');
}
const noOverflow = async (page, w, label) => { const sw = await page.evaluate(() => document.documentElement.scrollWidth); assert(sw <= w, `${label}: sem rolagem lateral em ${w}px (${sw})`); };

// ================= aluno (Henrique), celular 360px =================
const H = await ctxOf(MOBILE), hp = H.page;
await hp.goto(BASE + '/aluno/?abrir=checkin');
await portalLogin(hp, 'henrique@tatame.local');
const pwaOpen = await hp.evaluate(() => !!(window.TatameAluno && window.TatameAluno.openArea));
if (pwaOpen) {
  await hp.waitForFunction(() => location.hash === '#/checkin', null, { timeout: 8000 }).catch(() => {});
  assert(await hp.evaluate(() => location.hash) === '#/checkin', '/aluno/?abrir=checkin passa pela entrada e, depois do login, chega em #/checkin');
} else {
  pend.push('?abrir=checkin (precisa do pwa-aluno.js da branch pwa-checkin-prep)');
  log('PEND', '?abrir=checkin: pwa-aluno.js desta branch não tem abertura direta (pendente da integração com pwa-checkin-prep)');
  await hp.click('a[href="#/checkin"]');
}
await hp.waitForSelector('.ci-hero');
assert(await hp.locator('#root .app a[href="#/checkin"]').count() >= 1, 'link real a[href="#/checkin"] dentro do portal (contrato do atalho da PWA)');
assert(await hp.locator('#root .app a[href="#/checkin"][aria-current="page"]').count() === 1, 'aba Check-in marcada como atual');
assert(await hp.locator('.ci-hero.is-open .ci-ask').count() === 1, 'aula de demonstração aberta: botão "Estou nesta aula"');
await noOverflow(hp, 360, 'aluno');
await shot(hp, '01-aluno-celular-aberta');

// Pedido lento: a tela mostra "Aguarde" com .spin e aria-busy até a resposta; "enviado" só depois do 2xx.
let release; const gate = new Promise(r => { release = r; });
await hp.route('**/api/portal/students/*/checkin', async route => { if (route.request().method() === 'POST') await gate; route.continue(); });
await hp.click('.ci-ask');
await hp.waitForSelector('.ci-ask .spin');
assert((await hp.locator('.ci-ask').innerText()).includes('Aguarde'), 'durante o pedido: botão "Aguarde" com indicador');
assert(await hp.locator('#view-body[aria-busy="true"]').count() === 1, 'durante o pedido: tela com aria-busy="true"');
assert(await hp.locator('.ci-flash').count() === 0, 'nada de "enviado" antes da resposta do servidor');
await shot(hp, '02-aluno-celular-enviando');
release();
await hp.waitForSelector('.ci-flash.ok');
await hp.unroute('**/api/portal/students/*/checkin');
assert(await hp.locator('#view-body[aria-busy]').count() === 0, 'resposta recebida: aria-busy retirado');
assert(await hp.locator('.ci-hero.is-pending').count() === 1 && (await hp.locator('.ci-status.wait').innerText()).includes('Aguardando confirmação do professor'), 'estado "Aguardando confirmação do professor"');
await shot(hp, '03-aluno-celular-aguardando');

// ================= responsável sem conexão: nenhum pedido sai, nada fica guardado =================
const F = await ctxOf(MOBILE), fp = F.page;
await fp.goto(BASE + '/aluno/');
await portalLogin(fp, 'familia@tatame.local');
await fp.goto(BASE + '/aluno/#/checkin'); await fp.waitForSelector('#root .app');
if (await fp.locator('#pick').count()) { const lu = await fp.$eval('#pick', s => [...s.options].find(o => /Luísa/.test(o.text)).value); await fp.selectOption('#pick', lu); }
await fp.waitForSelector('.ci-hero.is-open .ci-ask');
assert((await fp.locator('.ci-ask').innerText()).includes('Luísa está nesta aula'), 'responsável: botão fala do filho escolhido');
await F.ctx.setOffline(true);
await fp.evaluate(() => window.dispatchEvent(new Event('offline')));
await fp.waitForTimeout(300);
if (await fp.evaluate(() => document.documentElement.classList.contains('pa-net-off'))) {
  assert((await fp.locator('.ci-ask').innerText()).includes('Sem conexão'), 'sem conexão (faixa da PWA): botão indica "Sem conexão" e não envia');
} else {
  await fp.click('.ci-ask');
  await fp.waitForSelector('#ci-flash .alert.error');
  assert(/Sem conexão/.test(await fp.locator('#ci-flash').innerText()) && await fp.locator('.ci-flash.ok').count() === 0, 'sem conexão: erro na tela e nenhum "enviado"');
}
assert(await fp.evaluate(() => { const ks = [...Object.keys(localStorage), ...Object.keys(sessionStorage)]; return !ks.some(k => /checkin|solicit/i.test(k)); }), 'nenhuma solicitação guardada no navegador');
await shot(fp, '04-responsavel-celular-sem-conexao');
await F.ctx.setOffline(false);
await fp.evaluate(() => window.dispatchEvent(new Event('online')));

// ================= professor, desktop =================
const T = await ctxOf({ viewport: { width: 1440, height: 900 } }), tp = T.page;
await tp.goto(BASE + '/');
await tp.fill('input[type=email]', 'professor@tatame.local'); await tp.fill('input[type=password]', 'tatame-local-123');
await tp.click('form#auth button[type=submit]'); await tp.waitForSelector('.nav');
await tp.goto(BASE + '/#checkin');
await tp.waitForSelector('.ck-rq-panel');
const nPend = await tp.locator('.ck-rq').count();
assert(nPend === 4, `painel do professor: 4 solicitações pendentes (Ana, Bruno, Teo pelo responsável, Henrique) — ${nPend}`);
assert(await tp.locator('.ck-class .ck-pend').count() >= 1, 'card da aula mostra quantas solicitações esperam');
assert(await tp.locator('.ck-search').count() === 1 && await tp.locator('.ck-class').count() >= 1, 'tela de Check-in aprovada continua (aulas, busca, presentes)');
await shot(tp, '05-professor-desktop-pendentes');
const rowOf = name => tp.locator('.ck-rq', { hasText: name });
await rowOf('Henrique Madolio').locator('[data-act=ck-req-ok]').click();
await tp.waitForSelector('.ck-rq-note.good');
assert(/Henrique Madolio confirmada/.test(await tp.locator('.ck-rq-note').innerText()), 'confirmar: aviso imediato');
assert(await rowOf('Henrique Madolio').count() === 0, 'Henrique sai da lista de pendentes');
await tp.waitForTimeout(500);
assert(await tp.locator('.ck-present .ck-chip', { hasText: 'Henrique Madolio' }).count() === 1, 'Henrique aparece em "Presentes nesta aula" (presença oficial)');
await rowOf('Bruno Alves').locator('[data-act=ck-req-no]').click();
await tp.click('#sheet [data-x=ok]');
await tp.waitForSelector('.ck-rq-note.info');
assert(await rowOf('Bruno Alves').count() === 0, 'recusar: Bruno sai da lista de pendentes');
await tp.click('.ck-rq-done summary');
assert(/Confirmada por Prof\. Carlos às \d\d:\d\d/.test(await tp.locator('.ck-rq-done').innerText()), 'registro de quem confirmou e quando');
await shot(tp, '06-professor-desktop-decididas');
// Duplicidade pela interface: confirmar de novo a mesma solicitação (outra aba desatualizada) devolve 409 sem segunda presença.
const again = await tp.evaluate(async () => {
  const l = await (await fetch('/api/checkin/requests', { headers: { 'x-tatame': '1' } })).json();
  const h = l.items.find(i => i.student_name === 'Henrique Madolio');
  const r = await fetch(`/api/checkin/requests/${h.id}/confirm`, { method: 'POST', headers: { 'x-tatame': '1' } });
  const L = await (await fetch(`/api/lessons/${h.lesson_id}`, { headers: { 'x-tatame': '1' } })).json();
  return { status: r.status, n: L.student_ids.filter(id => id === h.student_id).length };
});
assert(again.status === 409 && again.n === 1, 'segunda confirmação: 409 e uma presença só');

// ================= de volta ao aluno: a tela se atualiza sozinha =================
await hp.waitForSelector('.ci-hero.is-confirmed', { timeout: 25000 });
assert((await hp.locator('.ci-status.good').innerText()).includes('Presença oficial confirmada'), 'aluno: "Presença oficial confirmada" aparece sem recarregar (atualização a cada 15 s)');
assert(await hp.locator('.ci-hist .pill.good').count() >= 1, 'histórico: solicitação confirmada');
await shot(hp, '07-aluno-celular-confirmada');
await shot(hp, '08-aluno-celular-pagina-inteira', true);
await noOverflow(hp, 360, 'aluno confirmado');

const B = await ctxOf({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }), bp = B.page;
await bp.goto(BASE + '/aluno/#/checkin');
await portalLogin(bp, 'bruno@tatame.local');
await bp.goto(BASE + '/aluno/#/checkin'); await bp.waitForSelector('.ci-hero');
assert(await bp.locator('.ci-status.bad').count() === 1 && (await bp.locator('.ci-status.bad').innerText()).includes('Solicitação recusada'), 'Bruno vê "Solicitação recusada" e pode pedir de novo');
await shot(bp, '09-aluno-celular-recusada');
// Novo pedido depois da recusa, e cancelamento do pedido pendente (dois toques: o primeiro só arma).
await bp.click('.ci-hero .ci-ask');
await bp.waitForSelector('.ci-hero.is-pending');
assert(await bp.locator('.ci-flash.ok').count() === 1, 'depois da recusa: novo pedido enviado e aguardando o professor');
await bp.click('.ci-cancel');
assert((await bp.locator('.ci-cancel').innerText()).includes('Toque de novo'), 'cancelar: o primeiro toque pede confirmação');
assert(await bp.locator('.ci-hero.is-pending').count() === 1, 'um toque só não cancela');
await bp.click('.ci-cancel');
await bp.waitForSelector('#ci-flash .alert.info');
assert(await bp.locator('.ci-hero.is-pending').count() === 0 && await bp.locator('.ci-hist .pill', { hasText: 'Cancelada' }).count() >= 1, 'segundo toque cancela; histórico mostra "Cancelada"');
await shot(bp, '09b-aluno-celular-cancelado');
{ // O professor não vê mais o pedido cancelado; a recusa anterior continua registrada.
  await tp.reload(); await tp.waitForSelector('.ck-rq-panel');
  assert(await tp.locator('.ck-rq', { hasText: 'Bruno Alves' }).count() === 0, 'professor: pedido cancelado não aparece entre os pendentes'); }

// ================= aluno no desktop =================
const D = await ctxOf({ viewport: { width: 1366, height: 860 } }), dp = D.page;
await dp.goto(BASE + '/aluno/');
await portalLogin(dp, 'henrique@tatame.local');
await dp.goto(BASE + '/aluno/#/checkin'); await dp.waitForSelector('.ci-hero');
await noOverflow(dp, 1366, 'aluno desktop');
await shot(dp, '10-aluno-desktop');

for (const c of [H, F, T, B, D]) await c.ctx.close();
await browser.close();
if (pend.length) log('\nPENDENTE DA INTEGRAÇÃO: ' + pend.join('; '));
if (errors.length) { console.log('\nERROS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nE2E CHECK-IN DO PORTAL OK');
