// E2E da GRD-01: graduação por modalidade. Administrador no desktop (1280x800): entrada pelos Ajustes, estado vazio, sistema
// por modelo (jiu-jitsu adulto) e sistema próprio (judô), ordem das faixas, critério novo, aluno incluído pela ficha (aba
// Evolução). Professor no celular (390x844): graduação atual e apoio sem ações de administrador, promoção normal com
// confirmação, salto barrado sem justificativa e registrado com ela, duplo toque sem duplicar, avaliação com critérios que
// não promove, avaliação agendada e registrada, visão geral, histórico e filtros. Administrador: correção que preserva o
// original, anulação de avaliação, estado de erro. Portal bloqueado, nenhuma presença criada, graduação antiga intacta.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_graduacao.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-graduacao');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const plusDays = d => new Date(Date.parse(today) + d * 864e5).toISOString().slice(0, 10);
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const HEN = (await api(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2023-01-10', belt: 'azul', degrees: 1, belt_since: '2024-01-10', degree_since: '2024-06-01' })).j.student.id;
for (const d of [-20, -10, -3]) await api(admin, 'POST', '/api/lessons', { date: plusDays(d), start_time: '07:00', end_time: '08:00', student_ids: [HEN] });
const ATT0 = JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all());
const LEGACY0 = JSON.stringify(raw.prepare('SELECT belt, degrees, belt_since, degree_since FROM students ORDER BY id').all());
const nRec = () => raw.prepare('SELECT count(*) n FROM grad_records').get().n;
const enr = () => raw.prepare("SELECT e.*, l.name level FROM grad_enrollments e JOIN grad_levels l ON l.id = e.level_id JOIN grad_systems g ON g.id = e.system_id WHERE e.student_id = ? AND g.modality = 'Jiu-jitsu'").get(HEN);

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  if (cookie) { const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]); }
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[01349]|status of 500|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0, cur = null;
const shot = (page, name, full = true) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const toast = (page, re) => page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source);
const evoTab = async page => { await page.goto(`https://tatame.test/#aluno/${HEN}`); await page.click('[data-act=detail-tab][data-id=evolucao]'); await page.waitForSelector('#grd-evo[aria-busy=false]'); };
let BJJ = null;

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); cur = A.page; const d = A.page;
await step('entrada pelos Ajustes e estado vazio', async () => {
  await d.goto('https://tatame.test/#ajustes'); await d.click('a.grd-entry'); await d.waitForFunction(() => location.hash === '#graduacao');
  await d.waitForSelector('#grd-ov[aria-busy=false] .stk-empty');
  assert.match(await d.textContent('#grd-ov'), /Nenhum sistema de graduação/);
  assert.equal(await d.getAttribute('.nav a[data-tab=graduacao]', 'aria-current'), 'page', 'Graduação destacada diretamente na sidebar desktop');
  assert.deepEqual(await d.$$eval('.nav a', as => as.map(a => a.dataset.tab)), ['painel', 'alunos', 'checkin', 'aulas', 'diario', 'tecnicas', 'diario-prof', 'estoque', 'graduacao', 'comunicacao', 'financeiro', 'inteligencia', 'convites', 'assinatura', 'personalizacao', 'ajustes'], 'navegação integrada: Check-in na principal e Gestão (Diário e radar, Estoque, Graduação, Comunicação, Financeiro, Inteligência, Convites, Assinatura, Personalização, Ajustes)');
});
await step('sistema por modelo (jiu-jitsu adulto): faixas em ordem, graus, cor e critérios', async () => {
  await d.click('.stk-top-acts [data-act=grd-sys-new]'); await d.waitForSelector('#grd-sf');
  await d.click('[data-tpl=bjj]'); assert.equal(await d.locator('.grd-lvrow').count(), 5);
  assert.equal(await d.inputValue('#grd-sf [name=modality]'), 'Jiu-jitsu');
  await shot(d, 'novo-sistema-desktop', false);
  await d.click('#grd-sf [type=submit]'); await toast(d, /Sistema cadastrado/);
  await d.waitForFunction(() => location.hash.startsWith('#grad-sistema/')); await d.waitForSelector('.grd-level');
  assert.equal(await d.locator('.grd-level').count(), 5);
  assert.match(await d.textContent('.grd-levels'), /Branca.*4 graus.*Azul.*Roxa.*Marrom.*Preta.*6 graus/s);
  assert.equal(await d.locator('.grd-crits .item').count(), 7);
  BJJ = raw.prepare("SELECT id FROM grad_systems WHERE modality = 'Jiu-jitsu'").get().id;
  await shot(d, 'sistema-desktop');
});
await step('sistema próprio em branco (judô), ordem das faixas e critério novo', async () => {
  await d.goto('https://tatame.test/#graduacao/sistemas'); await d.waitForSelector('.grd-sys');
  await d.click('.stk-top-acts [data-act=grd-sys-new]'); await d.waitForSelector('#grd-sf'); await d.click('[data-tpl=vazio]');
  await d.fill('#grd-sf [name=modality]', 'Judô'); await d.fill('#grd-sf [name=name]', 'Kyu da academia');
  const row = i => d.locator('.grd-lvrow').nth(i);
  await row(0).locator('[name=l_name]').fill('Branca');
  await d.click('[data-ladd]'); await row(1).locator('[name=l_name]').fill('Amarela'); await row(1).locator('[name=l_color]').fill('#e8c52a');
  await d.click('[data-ladd]'); await row(2).locator('[name=l_name]').fill('Laranja'); await row(2).locator('[name=l_color]').fill('#e07a1f');
  await d.click('#grd-sf [type=submit]'); await toast(d, /Sistema cadastrado/); await d.waitForSelector('.grd-level');
  assert.match(await d.textContent('.grd-crits'), /Nenhum critério/);
  const lar = d.locator('.grd-level', { hasText: 'Laranja' });
  await lar.locator('[data-act=grd-level-move][data-dir="-1"]').click();
  await d.waitForFunction(() => [...document.querySelectorAll('.grd-level b')].map(b => b.textContent).join() === 'Branca,Laranja,Amarela');
  assert.equal(raw.prepare("SELECT group_concat(name) g FROM (SELECT l.name FROM grad_levels l JOIN grad_systems g ON g.id = l.system_id WHERE g.modality = 'Judô' ORDER BY l.position)").get().g, 'Branca,Laranja,Amarela');
  await d.click('[data-act=grd-crit-new]'); await d.waitForSelector('#grd-cf'); await d.fill('#grd-cf [name=name]', 'Ukemi'); await d.click('#grd-cf [type=submit]'); await toast(d, /Critério adicionado/);
  await d.waitForSelector('.grd-crits .item'); assert.match(await d.textContent('.grd-crits'), /Ukemi/);
  // faixa nunca usada pode sair
  await d.locator('.grd-level', { hasText: 'Amarela' }).locator('[data-act=grd-level-del]').click(); await d.click('[data-x=ok]'); await toast(d, /Faixa excluída/);
  await d.waitForFunction(() => document.querySelectorAll('.grd-level').length === 2);
});
await step('aluno incluído na modalidade pela ficha (aba Evolução)', async () => {
  await evoTab(d);
  assert.match(await d.textContent('#grd-evo'), /Sem graduação por modalidade/);
  await d.click('#grd-evo [data-act=grd-enroll]'); await d.waitForSelector('#grd-ef');
  await d.selectOption('#grd-ef [name=system_id]', { label: 'Jiu-jitsu · Adulto' });
  await d.selectOption('#grd-ef [name=level_id]', { label: 'Azul' }); await d.selectOption('#grd-ef [name=degree]', { label: '2º grau' });
  await d.fill('#grd-ef [name=since]', plusDays(-30)); await d.fill('#grd-ef [name=note]', 'Veio graduado de outra academia');
  await d.click('#grd-ef [type=submit]'); await toast(d, /incluído na modalidade/);
  await d.waitForSelector('.grd-enr'); assert.match(await d.textContent('.grd-enr'), /Azul · 2º grau/);
  assert.equal(enr().degree, 2); assert.equal(nRec(), 1);
});
await A.ctx.close();

// ================= professor no celular =================
const P = await context({ width: 390, height: 844, isMobile: true }, rafaCk); cur = P.page; const p = P.page;
await step('ficha no celular: graduação atual, apoio ao professor, sem ações de administrador', async () => {
  await evoTab(p);
  const t = await p.textContent('.grd-enr');
  assert.match(t, /Jiu-jitsu · Adulto/); assert.match(t, /Azul · 2º grau/); assert.match(t, /registrado por Admin Bia/);
  assert.match(t, /3\s*presenças desde então/, 'apoio conta as presenças oficiais da chamada desde a graduação');
  assert.match(t, /não bloqueia nem promove/);
  assert.equal(await p.locator('[data-act=grd-correct]').count(), 0, 'professor não corrige');
  assert.ok(await noHScroll(p)); await shot(p, 'evolucao-celular');
});
await step('promoção normal com confirmação em duas etapas', async () => {
  await p.click('.grd-enr [data-act=grd-promote]'); await p.waitForSelector('#grd-pf');
  assert.match(await p.textContent('#grd-pf [name=target] option:checked'), /Azul · 3º grau \(próxima etapa\)/);
  assert.equal(await p.isHidden('[data-just]'), true, 'passo normal não pede justificativa');
  await p.fill('#grd-pf [name=effective_date]', plusDays(-5));   // data passada: a correção depois sugere a data deste registro
  await p.click('#grd-pf [type=submit]'); await p.waitForSelector('[data-confirm]:not([hidden])');
  assert.match(await p.textContent('[data-confirm]'), /Azul · 2º grau → Azul · 3º grau/); assert.equal(nRec(), 1, 'revisar não grava');
  await shot(p, 'promover-confirmar-celular', false);
  await p.click('#grd-pf [type=submit]'); await toast(p, /Promoção registrada: Azul 3º grau/);
  assert.equal(nRec(), 2); assert.equal(enr().degree, 3);
  await p.waitForFunction(() => /Azul · 3º grau/.test(document.querySelector('.grd-cur b').textContent));
});
await step('salto: sem justificativa barrado; com justificativa registrado; duplo toque não duplica', async () => {
  await p.click('.grd-enr [data-act=grd-promote]'); await p.waitForSelector('#grd-pf');
  await p.selectOption('#grd-pf [name=target]', { label: 'Roxa (pula 1 etapa)' });
  await p.waitForSelector('[data-just]:not([hidden])'); assert.match(await p.textContent('[data-next]'), /Salto de etapa/);
  await p.click('#grd-pf [type=submit]'); assert.match(await p.textContent('#grd-pf-err'), /justificativa/); assert.equal(nRec(), 2);
  await p.fill('#grd-pf [name=justification]', 'Campeão estadual; banca avaliou');
  await p.click('#grd-pf [type=submit]'); await p.waitForSelector('[data-confirm]:not([hidden])');
  assert.match(await p.textContent('[data-confirm]'), /com salto de etapa/);
  await p.dblclick('#grd-pf [type=submit]'); await toast(p, /Promoção registrada: Roxa/);
  await p.waitForTimeout(400);
  assert.equal(nRec(), 3, 'duplo toque: um registro só'); assert.equal(enr().level, 'Roxa');
  const last = raw.prepare("SELECT * FROM grad_records WHERE kind = 'promocao' ORDER BY created_at DESC LIMIT 1").get();
  assert.equal(last.skipped, 1); assert.equal(last.justification, 'Campeão estadual; banca avaliou');
  await p.waitForSelector('.grd-rec .tag.warn'); assert.match(await p.textContent('.grd-det .list'), /Salto de etapa.*Justificativa: Campeão estadual/s);
});
await step('avaliação com critérios e próximos pontos não promove', async () => {
  const before = JSON.stringify(enr());
  await p.click('.grd-enr [data-act=grd-eval]:not([data-mode])'); await p.waitForSelector('#grd-vf');
  await p.click('#grd-vf [type=submit]'); assert.match(await p.textContent('#grd-vf-err'), /resultado/);
  await p.check('#grd-vf [name=result][value=aprovado]');
  const crit = name => p.locator('.grd-crit', { has: p.locator('b', { hasText: new RegExp(`^${name}$`) }) });
  await crit('Técnica').locator('[data-n="4"]').click(); await crit('Defesa').locator('[data-n="5"]').click(); await crit('Defesa').locator('input').fill('Ótima base');
  await p.fill('#grd-vf [name=next_steps]', 'Trabalhar quedas');
  assert.ok(await noHScroll(p)); await shot(p, 'avaliacao-celular', false);
  await p.click('#grd-vf [type=submit]'); await toast(p, /Avaliação registrada/);
  await p.waitForSelector('.grd-ev'); const t = await p.textContent('.grd-ev');
  assert.match(t, /Aprovado/); assert.match(t, /Técnica\s*4\/5/); assert.match(t, /Ótima base/); assert.match(t, /Próximos pontos: Trabalhar quedas/);
  assert.equal(JSON.stringify(enr()), before, 'avaliação aprovada não muda a graduação');
});
await step('avaliação agendada e depois registrada', async () => {
  await p.click('.grd-enr [data-act=grd-eval][data-mode=agendada]'); await p.waitForSelector('#grd-vf');
  await p.fill('#grd-vf [name=date]', plusDays(5)); await p.click('#grd-vf [type=submit]'); await toast(p, /Avaliação agendada/);
  await p.waitForSelector('.grd-ev [data-act=grd-ev-record]');
  assert.match(await p.textContent('.grd-enr'), /Agendada.*prevista para/s);
  await p.click('.grd-ev [data-act=grd-ev-record]'); await p.waitForSelector('#grd-vf');
  await p.check('#grd-vf [name=result][value=em_desenvolvimento]'); await p.click('#grd-vf [type=submit]'); await toast(p, /Avaliação registrada/);
  await p.waitForFunction(() => !document.querySelector('.grd-ev [data-act=grd-ev-record]'));
  assert.equal(raw.prepare("SELECT count(*) n FROM grad_evaluations WHERE status = 'realizada'").get().n, 2);
});
await step('visão geral, histórico e filtros no celular', async () => {
  await p.goto('https://tatame.test/#graduacao'); await p.waitForSelector('#grd-ov[aria-busy=false] .stk-stats');
  const k = await p.textContent('#grd-ov .stk-stats');
  assert.match(k, /Promoções no período\s*2/); assert.match(k, /com salto/); assert.match(k, /Avaliações no período\s*2/);
  assert.match(await p.textContent('.grd-dist[data-sys]'), /Roxa\s*1/);
  assert.ok(await noHScroll(p)); await shot(p, 'visao-geral-celular');
  await p.selectOption('#grd-o-system', { label: 'Judô · Kyu da academia' }); await p.waitForFunction(() => document.querySelectorAll('#grd-ov[aria-busy=false] .grd-dist').length === 1 && /Judô/.test(document.querySelector('.grd-dist').textContent));
  assert.match(await p.textContent('#grd-ov .stk-stats'), /Promoções no período\s*0/);
  await p.goto('https://tatame.test/#graduacao/historico'); await p.waitForSelector('#grd-recs[aria-busy=false] .grd-rec');
  assert.equal(await p.locator('#grd-recs .grd-rec').count(), 3);
  await p.selectOption('#grd-r-kind', 'promocao'); await p.waitForFunction(() => document.querySelector('#grd-recs[aria-busy=false]') && document.querySelectorAll('#grd-recs .grd-rec').length === 2);
  assert.ok(await noHScroll(p)); await shot(p, 'historico-celular', false);
  assert.equal(await p.locator('[data-act=grd-sys-new]').count(), 0, 'professor não vê Novo sistema');
});
await step('professor: configuração e correção recusadas na API', async () => {
  const e = enr();
  const st = await p.evaluate(async ([rid, lid]) => [(await fetch('/api/grad/systems', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: '{"modality":"Boxe","name":"X","levels":[{"name":"A"}]}' })).status,
    (await fetch(`/api/grad/records/${rid}/correct`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ request_id: 'req-e2e-prof-1', level_id: lid, degree: 0, justification: 'tentativa' }) })).status], [e.record_id, e.level_id]);
  assert.deepEqual(st, [403, 403]);
});
await P.ctx.close();

// ================= administrador: correção, anulação e erro =================
const B = await context({ width: 1280, height: 800 }, admin); cur = B.page; const b = B.page;
await step('correção administrativa: registro novo, original preservado e marcado', async () => {
  await evoTab(b);
  const orig = JSON.stringify(raw.prepare('SELECT * FROM grad_records WHERE id = ?').get(enr().record_id));
  await b.click('.grd-rec [data-act=grd-correct]'); await b.waitForSelector('#grd-kf');
  assert.match(await b.textContent('#grd-kf [name=target] option:checked'), /Azul · 3º grau/, 'sugere a graduação anterior (anular)');
  const dates = raw.prepare('SELECT r.effective_date d, p.effective_date pd FROM grad_records r JOIN grad_records p ON p.id = r.prev_id WHERE r.id = ?').get(enr().record_id);
  assert.deepEqual([dates.pd, dates.d], [plusDays(-5), today], 'cenário: o registro anterior é de 5 dias atrás e o corrigido é de hoje');
  assert.equal(await b.inputValue('#grd-kf [name=effective_date]'), dates.pd, 'voltar à graduação anterior sugere a data do registro anterior, não a do corrigido');
  assert.equal(await b.getAttribute('#grd-kf [name=effective_date]', 'min'), dates.pd, 'a data não vai antes da graduação anterior');
  await b.selectOption('#grd-kf [name=target]', { label: 'Azul · 4º grau' });
  assert.equal(await b.inputValue('#grd-kf [name=effective_date]'), dates.d, 'outra graduação: sugere a data do registro corrigido');
  await b.selectOption('#grd-kf [name=target]', { label: 'Azul · 3º grau' });
  assert.equal(await b.inputValue('#grd-kf [name=effective_date]'), dates.pd, 'de volta à anterior: data do registro anterior de novo');
  // Seletor de data que só dispara "change" (sem "input"), como alguns nativos do celular: a data escolhida também fica.
  await b.evaluate(d => { const el = document.querySelector('#grd-kf [name=effective_date]'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, plusDays(-2));
  await b.selectOption('#grd-kf [name=target]', { label: 'Azul · 4º grau' });
  assert.equal(await b.inputValue('#grd-kf [name=effective_date]'), plusDays(-2), 'data escolhida só com "change" não é trocada pela sugestão');
  await b.fill('#grd-kf [name=effective_date]', plusDays(-1)); await b.selectOption('#grd-kf [name=target]', { label: 'Azul · 3º grau' }); await b.selectOption('#grd-kf [name=target]', { label: 'Azul · 4º grau' });
  assert.equal(await b.inputValue('#grd-kf [name=effective_date]'), plusDays(-1), 'data digitada pela pessoa não é trocada');
  await b.fill('#grd-kf [name=effective_date]', today);
  await b.click('#grd-kf [type=submit]'); assert.match(await b.textContent('#grd-kf-err'), /motivo/);
  await b.fill('#grd-kf [name=justification]', 'A banca deu o 4º grau, não a roxa'); await shot(b, 'correcao-desktop', false);
  await b.click('#grd-kf [type=submit]'); await toast(b, /Correção registrada/);
  await b.waitForSelector('.grd-rec.corrected'); assert.match(await b.textContent('.grd-rec.corrected'), /Corrigido/);
  assert.equal(enr().level, 'Azul'); assert.equal(enr().degree, 4);
  const o = JSON.parse(orig); assert.equal(JSON.stringify(raw.prepare('SELECT * FROM grad_records WHERE id = ?').get(o.id)), orig, 'o original continua idêntico');
  assert.equal(raw.prepare("SELECT count(*) n FROM grad_records WHERE kind = 'correcao' AND corrects_id = ?").get(o.id).n, 1);
  await b.waitForFunction(() => /Azul · 4º grau/.test(document.querySelector('.grd-cur b').textContent));
  await shot(b, 'evolucao-desktop');
});
await step('anular avaliação realizada (administrador)', async () => {
  const row = b.locator('.grd-ev', { hasText: 'Aprovado' });
  await row.locator('[data-act=grd-ev-cancel]').click(); await b.waitForSelector('#grd-xf');
  await b.fill('#grd-xf [name=reason]', 'Registrada no aluno errado'); await b.click('#grd-xf [type=submit]'); await toast(b, /Avaliação anulada/);
  await b.waitForSelector('.grd-ev .tag.bad'); assert.match(await b.textContent('.grd-ev.corrected'), /Anulada.*Registrada no aluno errado/s);
  assert.equal(raw.prepare("SELECT count(*) n FROM grad_evaluations WHERE status = 'anulada' AND result = 'aprovado'").get().n, 1, 'a avaliação fica, com o resultado');
});
await step('estado de erro com nova tentativa', async () => {
  await b.route('**/api/grad/overview*', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Falha simulada.' }) }));
  await b.goto('https://tatame.test/#graduacao'); await b.waitForSelector('[data-act=grd-ov-retry]');
  assert.match(await b.textContent('#grd-ov'), /Não foi possível carregar.*Falha simulada/s);
  await b.unroute('**/api/grad/overview*'); await b.click('[data-act=grd-ov-retry]'); await b.waitForSelector('#grd-ov .stk-stats');
  assert.ok(await noHScroll(b)); await shot(b, 'visao-geral-desktop', false);
});
await B.ctx.close();

await step('Portal bloqueado; nenhuma presença; graduação antiga intacta; nenhum erro de JavaScript', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'hen@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#graduacao'); await Q.page.waitForSelector('.ob-shell, form');
  assert.deepEqual(await Q.page.evaluate(async id => [(await fetch('/api/grad/overview')).status, (await fetch(`/api/students/${id}/evolution`)).status], HEN), [401, 401]);
  await Q.ctx.close();
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0);
  assert.equal(JSON.stringify(raw.prepare('SELECT belt, degrees, belt_since, degree_since FROM students ORDER BY id').all()), LEGACY0);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E GRADUAÇÃO OK');
