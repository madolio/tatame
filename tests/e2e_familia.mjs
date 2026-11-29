// E2E do Portal da Família (Sprint 4), no Chrome real, contra o servidor de demonstração (dados em memória, recriados a cada execução).
// Uso: node tests/with_dev_server.mjs 8795 tests/e2e_familia.mjs [pasta-das-capturas]   (ou npm run test:e2e:familia)
// Cobre: responsável com 2 filhos (hub "Meus filhos" e barra de filhos), troca de contexto sem vazamento (nenhuma requisição do filho
// anterior depois da troca), mensagens iguais para irmãos sem duplicidade (um item com o selo de cada filho) e personalizadas
// separadas, leitura do grupo inteiro, filtro por filho, revogação do vínculo cortando acesso e mensagens, 360px e 1280px.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const BASE = process.argv[2] || 'http://localhost:8795', OUT = process.argv[3] || 'familia-capturas';
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const log = (...a) => console.log(...a);
const assert = (c, m) => { if (!c) { errors.push(m); log('FAIL', m); } else log('ok  ', m); };
const shot = async (page, name, full = false) => { await page.waitForTimeout(350); await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };

// ---------- equipe (API): campanhas e revogação ----------
let staffCk = '';
const staff = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: staffCk }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) staffCk = sc.map(c => c.split(';')[0]).join('; ');
  const j = await r.json().catch(() => ({})); return { status: r.status, body: j };
};
await staff('POST', '/api/login', { email: 'professor@tatame.local', password: 'tatame-local-123' });
const st = (await staff('GET', '/api/state')).body;
const LU = st.students.find(s => s.name === 'Luísa Lima'), TEO = st.students.find(s => s.name === 'Teo Lima');
assert(LU && TEO, 'cenário: Luísa e Teo cadastrados, filhos da mesma responsável (familia@tatame.local)');
const stamp = Date.now();
const camp = async (title, body, rid) => staff('POST', '/api/comm/campaigns', { request_id: rid, title, body, category: 'aula', audience_type: 'guardians',
  channels: ['internal'], segment: { student_status: 'ativo' } });
const TITLE_SAME = `Treino especial no sábado ${stamp % 1000}`;
const cA = await camp(TITLE_SAME, 'Sábado às 10h, aberto para toda a família.', `fam-same-${stamp}`);
const cB = await camp('Recado sobre {aluno}', 'O professor elogiou o empenho de {aluno} nesta semana.', `fam-pers-${stamp}`);
assert(cA.status === 201 && cB.status === 201, `equipe envia duas campanhas para responsáveis (${cA.status}, ${cB.status})`);

const browser = await chromium.launch({ executablePath: process.env.TATAME_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const VIEW = { 1280: { viewport: { width: 1280, height: 860 } }, 360: { viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
async function portal(vw) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', ...VIEW[vw] });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${vw} pageerror: ${e.message}`));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${vw} console: ${m.text()}`); });
  await page.goto(BASE + '/aluno/'); await page.waitForSelector('#f-login');
  await page.fill('#f-login [name=email]', 'familia@tatame.local'); await page.fill('#f-login [name=password]', 'aluno-local-123');
  await page.click('#f-login button[type=submit]'); await page.waitForSelector('#root .app');
  return { ctx, page };
}
const noScroll = async (page, vw, label) => { const sw = await page.evaluate(() => document.documentElement.scrollWidth); assert(sw <= vw, `${vw}px ${label}: sem rolagem lateral (${sw})`); };
// Nome no selo/botão sem as iniciais do avatar (último nó de texto).
const cardsByTitle = (page, t) => page.$$eval('#view-body .fm-card', (cs, t) => cs.filter(c => c.querySelector('.ps-card-title').textContent.trim() === t)
  .map(c => ({ tags: [...c.querySelectorAll('.kid-tag')].map(x => (x.lastChild ? x.lastChild.textContent : x.textContent).trim()), isNew: c.classList.contains('is-mine') })), t);

// ================= desktop 1280 =================
{ const { ctx, page } = await portal(1280);
  await page.waitForFunction(() => location.hash === '#/familia'); await page.waitForSelector('.fam-hub .kc');
  const names = await page.$$eval('.fam-hub .kc .kc-name', h => h.map(x => x.textContent.trim()).sort());
  assert(names.join('|') === 'Luísa Lima|Teo Lima', `hub "Meus filhos": um cartão por filho (${names.join(', ')})`);
  const bar = await page.$$eval('.kid-bar .kb-item', b => b.map(x => (x.lastChild ? x.lastChild.textContent : x.textContent).trim()));
  assert(bar.length === 3 && bar[0] === 'Família', `barra de filhos: Família + um botão por filho (${bar.join(' | ')})`);
  assert(await page.$eval('.kid-bar .kb-all', b => b.getAttribute('aria-pressed')) === 'true', 'barra: "Família" marcada no hub');
  const cardTxt = await page.$eval('.fam-hub', h => h.innerText);
  assert(/Presenças oficiais/.test(cardTxt) && /(Check-in|Próxima aula|Presença oficial|Nenhuma aula)/.test(cardTxt), 'cartão traz presenças oficiais e o estado de hoje (check-in ≠ presença oficial)');
  const recados = await page.$$eval('.fam-msgs .fm-item', it => it.map(i => ({ t: i.querySelector('b').textContent.trim(), tags: [...i.querySelectorAll('.kid-tag')].map(x => (x.lastChild ? x.lastChild.textContent : x.textContent).trim()) })));
  const same = recados.filter(r => r.t === TITLE_SAME);
  assert(same.length === 1 && same[0].tags.sort().join('|') === 'Luísa|Teo', `hub: o recado igual para os dois aparece UMA vez com os dois nomes (${JSON.stringify(same)})`);
  await noScroll(page, 1280, 'hub');
  await shot(page, '01-hub-1280');

  // caixa de mensagens: sem duplicidade, personalizadas separadas, filtro e leitura do grupo
  await page.goto(BASE + '/aluno/#/mensagens'); await page.waitForSelector('#view-body .fm-card');
  const a = await cardsByTitle(page, TITLE_SAME);
  assert(a.length === 1 && a[0].tags.sort().join('|') === 'Luísa|Teo', `mensagens: campanha igual = 1 item com os selos Luísa e Teo (${JSON.stringify(a)})`);
  const pL = await cardsByTitle(page, 'Recado sobre Luísa Lima'), pT = await cardsByTitle(page, 'Recado sobre Teo Lima');
  assert(pL.length === 1 && pT.length === 1 && pL[0].tags.join() === 'Luísa' && pT[0].tags.join() === 'Teo', 'mensagens personalizadas: uma por filho, cada uma com o próprio selo');
  await shot(page, '02-mensagens-1280');
  await page.click(`.fm-filter [data-v="${TEO.id}"]`);
  const filtered = await page.$$eval('#view-body .fm-card', cs => cs.map(c => [...c.querySelectorAll('.kid-tag')].map(x => (x.lastChild ? x.lastChild.textContent : x.textContent).trim())));
  assert(filtered.length > 0 && filtered.every(tags => tags.includes('Teo')), 'filtro "Teo": só mensagens que tratam do Teo');
  await page.click('.fm-filter [data-v="all"]');
  await page.click(`#view-body .fm-card:has(.ps-card-title:text-is("${TITLE_SAME}")) [data-ps=msg-read]`);
  await page.waitForFunction(t => [...document.querySelectorAll('#view-body .fm-card')].some(c => c.querySelector('.ps-card-title').textContent.trim() === t && !c.classList.contains('is-mine')), TITLE_SAME);
  const api = await page.evaluate(async () => (await fetch('/api/portal/messages', { headers: { 'x-tatame': '1' } })).json());
  const deliv = api.items.filter(m => m.title === TITLE_SAME);
  assert(deliv.length === 2 && deliv.every(m => m.read), `"Confirmar leitura" confirmou as DUAS entregas do item (${deliv.map(m => m.read).join(',')})`);

  // troca de contexto sem vazamento
  await page.goto(BASE + '/aluno/#/agenda'); await page.waitForSelector('.week');
  await page.click(`.kid-bar [data-id="${TEO.id}"]`); await page.waitForTimeout(400); await page.waitForSelector('.week');
  assert(await page.$eval('.kid-bar .kb-item.on', b => b.lastChild.textContent.trim()) === 'Teo' && await page.$eval('.kid-bar .kb-item.on', b => b.getAttribute('aria-pressed')) === 'true', 'barra: Teo marcado (aria-pressed) depois da troca');
  assert(/Teo/.test(await page.$eval('.view-head', h => h.innerText)) && !/Luísa/.test(await page.$eval('.view-head', h => h.innerText)), 'Agenda passa a ser do Teo (cabeçalho sem a Luísa)');
  const after = [];
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/portal/students/')) after.push(u.pathname); });
  await page.click(`.kid-bar [data-id="${LU.id}"]`); await page.waitForSelector('.week');
  for (const r of ['diario', 'presenca', 'progresso', 'checkin', 'inicio']) { await page.goto(BASE + '/aluno/#/' + r); await page.waitForTimeout(900); }
  await page.waitForTimeout(16000);   // inclui um ciclo da atualização automática do check-in (15 s)
  const leaked = after.filter(p => p.includes(TEO.id));
  assert(after.length > 0 && !leaked.length, `depois de trocar para a Luísa, nenhuma requisição usa o Teo (${after.length} requisições, ${leaked.length} do Teo)`);
  assert(!/Teo Lima/.test(await page.$eval('#view-body', b => b.innerText)), 'tela da Luísa não mostra dados do Teo');
  await noScroll(page, 1280, 'início da Luísa');

  // revogação do vínculo com a Luísa (equipe) corta acesso, mensagens e some da navegação
  const pv = (await staff('GET', `/api/students/${LU.id}/portal`)).body;
  const link = pv.accounts.find(a => a.email === 'familia@tatame.local');
  const rv = await staff('POST', `/api/portal/links/${link.link_id}/revoke`, {});
  assert(rv.status === 200, `equipe revoga o vínculo Carla–Luísa (${rv.status})`);
  await page.goto(BASE + '/aluno/#/agenda'); await page.waitForTimeout(1500);
  await page.goto(BASE + '/aluno/#/familia'); await page.waitForSelector('.fam-hub .kc'); await page.waitForTimeout(600);
  const left = await page.$$eval('.fam-hub .kc .kc-name', h => h.map(x => x.textContent.trim()));
  assert(left.join() === 'Teo Lima', `depois da revogação o hub só mostra o Teo (${left.join(', ')})`);
  assert(!(await page.$('.kid-bar')), 'com um filho só, a barra de filhos some');
  const blocked = await page.evaluate(async id => (await fetch(`/api/portal/students/${id}/agenda`, { headers: { 'x-tatame': '1' } })).status, LU.id);
  assert(blocked === 404, `API recusa os dados da Luísa para a Carla (${blocked})`);
  const api2 = await page.evaluate(async () => (await fetch('/api/portal/messages', { headers: { 'x-tatame': '1' } })).json());
  assert(!api2.items.some(m => m.student_id === LU.id), 'mensagens da Luísa saem da caixa da Carla');
  await page.goto(BASE + '/aluno/#/mensagens'); await page.waitForSelector('#view-body .fm-card');
  const a2 = await cardsByTitle(page, TITLE_SAME);
  assert(a2.length === 1 && !a2[0].tags.length, 'o recado comum continua, agora só do Teo (com um filho, sem selo)');
  await shot(page, '03-depois-da-revogacao-1280');
  await ctx.close(); }

// ================= celular 360 =================
{ const { ctx, page } = await portal(360);
  await page.waitForSelector('.fam-hub .kc');
  assert((await page.$$('.fam-hub .kc')).length === 1, 'celular: hub com o Teo (vínculo da Luísa revogado)');
  await noScroll(page, 360, 'hub');
  await shot(page, '04-hub-360', true);
  await page.goto(BASE + '/aluno/#/mensagens'); await page.waitForSelector('#view-body .fm-card');
  await noScroll(page, 360, 'mensagens'); await shot(page, '05-mensagens-360', true);
  await ctx.close(); }

await browser.close();
if (errors.length) { console.log('\nERROS:\n' + errors.join('\n')); process.exit(1); }
console.log('\nE2E PORTAL DA FAMÍLIA OK');
