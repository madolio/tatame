// E2E do CRM-04: funil (etapas com contadores, lista por etapa no celular, colunas com arrastar e soltar no desktop),
// movimentação com persistência, histórico de interações (tipos, ordem, autor, edição e exclusão por autoria e prazo),
// perda e reabertura, aula experimental sem presença e bloqueio do Portal. Celular 390x844 (professor) e desktop 1280x800 (admin).
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm_funil.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = comConviteLink((await import('../web/_worker.js')).default);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm-funil');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const localAt = (ms = 0) => { const p = Object.fromEntries(TZP.formatToParts(new Date(Date.now() - ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const today = localAt().slice(0, 10);
const STG = n => `0c7a0000-0000-4000-8000-00000000000${n}`;   // 1 Novo, 2 Contato feito, 3 Aula exp. agendada, 4 Aula exp. feita, 5 Negociação, 7 Perdido

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const ANA = (await api(admin, 'POST', '/api/students', { name: 'Ana Souza', birth_date: '1994-03-02', start_date: '2023-01-01' })).j.student.id;
const AULA = (await api(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', title: 'Fundamentos manhã', student_ids: [ANA] })).j.id;
const lead = async b => (await api(admin, 'POST', '/api/crm/leads', { owner_id: RAFA, ...b })).j.lead.id;
const BRUNO = await lead({ name: 'Bruno Alves', phone: '(11) 93333-0001', source: 'instagram' });
const CARLA = await lead({ name: 'Carla Dias', phone: '(11) 93333-0002', source: 'site' });
const DAVI = await lead({ name: 'Davi Melo', phone: '(11) 93333-0003', source: 'whatsapp', stage_id: STG(2) });
const ELISA = await lead({ name: 'Elisa Rocha', email: 'elisa@x.test', source: 'evento', stage_id: STG(5) });
const NOTA_ADMIN = (await api(admin, 'POST', `/api/crm/leads/${BRUNO}/interactions`, { kind: 'nota', body: 'Nota da administração', occurred_at: localAt(26 * 3600e3) })).j.interaction.id;
const ANTIGA = (await api(rafaCk, 'POST', `/api/crm/leads/${BRUNO}/interactions`, { kind: 'visita', body: 'Visitou a academia com o irmão', occurred_at: localAt(9 * 864e5) })).j.interaction.id;
raw.prepare("UPDATE crm_interactions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-9 days') WHERE id = ?").run(ANTIGA);   // registrada há 9 dias
const ATT0 = JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all());
const stageOf = id => raw.prepare('SELECT stage_id, status FROM crm_leads WHERE id = ?').get(id);

// ---------- navegador ----------
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  if (cookie) { const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]); }
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) h['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/status of 40[01349]|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
let n = 0, cur = null;
const shot = (page, name, full = true) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: full, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const toast = (page, re) => page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source);
const names = page => page.$$eval('#crm-list .crm-row .crm-c-name b', bs => bs.map(b => b.textContent));
const waitNames = (page, want) => page.waitForFunction(w => { const r = document.querySelector('#crm-results'); return r && r.getAttribute('aria-busy') === 'false'
  && JSON.stringify([...r.querySelectorAll('#crm-list .crm-row .crm-c-name b')].map(b => b.textContent).sort()) === JSON.stringify(w.slice().sort()); }, want, { timeout: 8000 });
const events = page => page.$$eval('#crm-hist .crm-ev', es => es.map(e => ({ head: e.querySelector('.crm-ev-h b').textContent, meta: e.querySelector('.crm-ev-meta').textContent,
  at: e.querySelector('time').getAttribute('datetime'), edit: !!e.querySelector('[data-act=crm-int-edit]'), id: e.dataset.id })));
const histReady = page => page.waitForFunction(() => { const h = document.querySelector('#crm-hist'); return h && h.getAttribute('aria-busy') === 'false' && !h.querySelector('.skeleton'); });
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
await step('lista: etapas com contadores filtram a lista', async () => {
  await p.goto('https://tatame.test/#interessados'); await waitNames(p, ['Bruno Alves', 'Carla Dias', 'Davi Melo', 'Elisa Rocha']);
  await p.waitForSelector('#crm-stages .crm-chips');
  const chips = await p.$$eval('#crm-stages .chip', cs => cs.map(c => c.textContent.replace(/\s+/g, ' ').trim()));
  assert.deepEqual(chips, ['Todas 4', 'Novo 2', 'Contato feito 1', 'Aula experimental agendada 0', 'Aula experimental feita 0', 'Negociação 1']);
  await p.click('#crm-stages .chip:has-text("Contato feito")'); await waitNames(p, ['Davi Melo']);
  await p.click('#crm-stages .chip[data-id=""]'); await waitNames(p, ['Bruno Alves', 'Carla Dias', 'Davi Melo', 'Elisa Rocha']);
  assert.ok(await noHScroll(p));
});
await step('funil no celular: lista por etapa (sem quadro espremido); tocar abre a lista da etapa', async () => {
  await p.click('[data-act=crm-mode][data-v=funil]'); await p.waitForFunction(() => location.hash === '#interessados/funil');
  await p.waitForSelector('.crm-funnel .crm-frow');
  assert.equal(await p.locator('.crm-board').count(), 0, 'quadro de colunas no celular');
  const rows = await p.$$eval('.crm-frow', rs => rs.map(r => [r.querySelector('b').textContent, r.querySelector('.crm-fnum').textContent]));
  assert.deepEqual(rows, [['Novo', '2'], ['Contato feito', '1'], ['Aula experimental agendada', '0'], ['Aula experimental feita', '0'], ['Negociação', '1'], ['Perdidos', '0']]);
  assert.ok(await noHScroll(p)); await shot(p, 'funil-390');
  await p.click(`.crm-frow[data-id="${STG(1)}"]`); await p.waitForFunction(() => location.hash === '#interessados');
  await waitNames(p, ['Bruno Alves', 'Carla Dias']);
  assert.equal(await p.getAttribute('#crm-stages .chip.on', 'data-id'), STG(1));
});
await step('ficha: etapa atual identificada; histórico com autor; registros de outra pessoa ou antigos sem edição', async () => {
  await p.click('#crm-list .crm-row:has-text("Bruno Alves")'); await p.waitForSelector('.crm-funil'); await histReady(p);
  assert.equal(await p.textContent('.crm-funil-h b'), 'Novo'); assert.match(await p.textContent('.crm-funil-h'), /1 de 5/);
  assert.equal(await p.getAttribute('.crm-steps li.on', 'title'), 'Novo');
  const ev = await events(p);
  assert.deepEqual(ev.map(e => e.head), ['Nota', 'Visita']);
  assert.match(ev[0].meta, /por Admin Bia/); assert.match(ev[1].meta, /por Professor Rafael/);
  assert.ok(!ev[0].edit && !ev[1].edit, 'professor com botão de editar em registro de outra pessoa ou com mais de 7 dias');
});
await step('mover: Avançar para a próxima etapa, com registro no histórico e persistência depois de recarregar', async () => {
  await p.click('.crm-funil [data-act=crm-move-to]'); await toast(p, /Movido para Contato feito/);
  await p.waitForFunction(() => document.querySelector('.crm-funil-h b').textContent === 'Contato feito');
  await p.waitForFunction(() => /Etapa: Novo → Contato feito/.test(document.querySelector('#crm-hist .crm-ev .crm-ev-h b')?.textContent || ''));
  assert.match((await events(p))[0].meta, /por Professor Rafael/);
  assert.equal(stageOf(BRUNO).stage_id, STG(2));
  await p.reload(); await p.waitForSelector('.crm-funil'); await histReady(p);
  assert.equal(await p.textContent('.crm-funil-h b'), 'Contato feito', 'etapa não persistiu depois de recarregar');
  assert.equal((await events(p))[0].head, 'Etapa: Novo → Contato feito');
});
await step('mover: "Mover para…" escolhe qualquer etapa aberta (a atual fica marcada)', async () => {
  await p.click('.crm-funil [data-act=crm-move-open]'); await p.waitForSelector('.crm-move-list');
  assert.equal(await p.getAttribute(`.crm-move-opt[data-id="${STG(2)}"]`, 'aria-current'), 'true');
  assert.ok(await noHScroll(p)); await shot(p, 'mover-390', false);
  await p.click(`.crm-move-opt[data-id="${STG(5)}"]`); await toast(p, /Movido para Negociação/);
  await p.waitForFunction(() => document.querySelector('.crm-funil-h b').textContent === 'Negociação');
  assert.equal(stageOf(BRUNO).stage_id, STG(5));
});
await step('registrar interações de vários tipos pela ação rápida; aula experimental ligada a uma aula, sem presença', async () => {
  const reg = async (kind, body, extra) => {
    await p.click('[data-act=crm-int-new]'); await p.waitForSelector('#crm-int-form');
    if (kind) await p.click(`.crm-kind:has-text("${kind}")`);
    await p.fill('#crm-int-form [name=body]', body);
    if (extra) await extra();
    await p.click('#crm-int-form [type=submit]'); await toast(p, /Interação registrada/);
    await p.waitForFunction(b => [...document.querySelectorAll('#crm-hist .crm-ev-b')].some(x => x.textContent === b), body);
  };
  await reg(null, 'Ligou pedindo os horários da turma iniciante');
  await reg('WhatsApp', 'Mandou foto do kimono que já tem');
  await reg('Aula experimental', 'Fez a aula experimental e gostou', async () => {
    assert.ok(await p.isVisible('#crm-int-form [name=lesson_id]')); assert.match(await p.textContent('#crm-int-form'), /não marca presença/);
    await p.waitForSelector(`#crm-int-form [name=lesson_id] option[value="${AULA}"]`, { state: 'attached' });
    await p.selectOption('#crm-int-form [name=lesson_id]', AULA);
    assert.ok(await fontsOk(p, '.sheet input, .sheet select, .sheet textarea'), 'campo com menos de 16px no celular');
    assert.ok(await noHScroll(p)); await shot(p, 'interacao-390', false);
  });
  await reg('E-mail', 'Respondeu o e-mail com os valores', async () => { await p.fill('#crm-int-form [name=occurred_at]', localAt(3 * 864e5)); });
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0, 'aula experimental mexeu em presença');
  const ev = await events(p);
  assert.ok(ev.every((e, i) => !i || ev[i - 1].at >= e.at), 'histórico fora da ordem cronológica: ' + ev.map(e => e.at).join(' '));
  const trial = await p.$eval('#crm-hist .crm-ev[data-kind=aula_experimental]', e => e.textContent);
  assert.match(trial, /Aula experimental/); assert.match(trial, /06:00 · Fundamentos manhã/);
  const idx = h => ev.findIndex(e => e.head === h);
  assert.ok(idx('Nota') < idx('E-mail') && idx('E-mail') < idx('Visita'), 'e-mail de 3 dias atrás fora do lugar (devia ficar entre a nota de ontem e a visita de 9 dias)');
  const mine = ev.filter(e => /Professor Rafael/.test(e.meta) && !e.head.startsWith('Etapa') && e.head !== 'Visita');
  assert.ok(mine.length === 4 && mine.every(e => e.edit), 'interações recentes do professor deviam ser editáveis');
  assert.ok(!ev.find(e => e.head.startsWith('Etapa')).edit, 'movimentação com botão de editar');
});
await step('editar e excluir a própria interação (autoria e prazo de 7 dias)', async () => {
  const lig = (await events(p)).find(e => e.head === 'Ligação');
  await p.click(`.crm-ev[data-id="${lig.id}"] [data-act=crm-int-edit]`); await p.waitForSelector('#crm-int-form');
  assert.equal(await p.inputValue('#crm-int-form [name=body]'), 'Ligou pedindo os horários da turma iniciante');
  await p.fill('#crm-int-form [name=body]', 'Ligou pedindo os horários da turma iniciante e kids');
  await p.click('#crm-int-form [type=submit]'); await toast(p, /Interação atualizada/);
  await p.waitForFunction(id => /kids/.test(document.querySelector(`.crm-ev[data-id="${id}"] .crm-ev-b`)?.textContent || '') && /editado/.test(document.querySelector(`.crm-ev[data-id="${id}"]`).textContent), lig.id);
  const wa = (await events(p)).find(e => e.head === 'WhatsApp');
  await p.click(`.crm-ev[data-id="${wa.id}"] [data-act=crm-int-del]`); await p.click('.sheet [data-x=ok]'); await toast(p, /Interação excluída/);
  await p.waitForFunction(id => !document.querySelector(`.crm-ev[data-id="${id}"]`), wa.id);
  assert.equal(raw.prepare('SELECT count(*) n FROM crm_interactions WHERE id = ?').get(wa.id).n, 0);
});
await step('marcar como perdido: motivo obrigatório; data, responsável e etapa anterior na ficha; sai das oportunidades em aberto', async () => {
  await p.click('.crm-funil [data-act=crm-lose-open]'); await p.waitForSelector('#crm-lose-form');
  await p.click('#crm-lose-form [type=submit]'); await p.waitForFunction(() => /Escolha o motivo/.test(document.querySelector('#crm-lose-err').textContent));
  await p.click('.crm-reason:has-text("Outro motivo")'); await p.click('#crm-lose-form [type=submit]');
  await p.waitForFunction(() => /Descreva o motivo/.test(document.querySelector('#crm-lose-err').textContent));
  await p.click('.crm-reason:has-text("Horário das aulas")'); await p.fill('#crm-lose-form [name=reason]', 'Só consegue treinar de manhã cedo');
  assert.ok(await noHScroll(p)); await shot(p, 'perda-390', false);
  await p.click('#crm-lose-form [type=submit]'); await toast(p, /Marcado como perdido/);
  await p.waitForSelector('.crm-lost');
  const note = await p.textContent('.crm-lost');
  assert.match(note, /Perdido: Horário das aulas/); assert.match(note, /Só consegue treinar de manhã cedo/);
  assert.match(note, /por Professor Rafael/); assert.match(note, /estava em Negociação/);
  assert.equal(await p.locator('.crm-funil').count(), 0, 'perdido continua com as ações do funil');
  await p.waitForFunction(() => /^Perdido: Horário das aulas/.test(document.querySelector('#crm-hist .crm-ev .crm-ev-h b').textContent));
  const r = raw.prepare('SELECT status, stage_id, lost_category, lost_stage_id, lost_by FROM crm_leads WHERE id = ?').get(BRUNO);
  assert.deepEqual({ ...r }, { status: 'perdido', stage_id: STG(7), lost_category: 'horario', lost_stage_id: STG(5), lost_by: RAFA });
  await shot(p, 'ficha-perdido-390');
  // a página foi recarregada no passo anterior (filtros em memória voltaram ao padrão): em aberto, sem o Bruno
  await p.click('.back'); await waitNames(p, ['Carla Dias', 'Davi Melo', 'Elisa Rocha']);
  assert.match(await p.textContent('#crm-stages .chip[data-id=""]'), /Todas\s*3/);
  await p.selectOption('#crm-view', 'perdido'); await waitNames(p, ['Bruno Alves']);
  assert.match(await p.textContent('#crm-list .crm-row'), /Horário das aulas/);
  assert.equal(await p.locator('#crm-stages .chip').count(), 0, 'etapas com contadores fora de "Em aberto"');
});
await step('reabrir: volta para a etapa escolhida (sugere onde estava) e a perda fica no histórico', async () => {
  await p.click('#crm-list .crm-row'); await p.waitForSelector('[data-act=crm-reopen]');
  await p.click('[data-act=crm-reopen]'); await p.waitForSelector('.crm-move-opt.suggest');
  assert.equal(await p.getAttribute('.crm-move-opt.suggest', 'data-id'), STG(5));
  await p.click('.crm-move-opt.suggest'); await toast(p, /Reaberto em Negociação/);
  await p.waitForSelector('.crm-funil'); await histReady(p);
  const heads = (await events(p)).map(e => e.head);
  assert.equal(heads[0], 'Reaberto: Perdido → Negociação'); assert.ok(heads.some(h => /^Perdido: Horário/.test(h)), 'a perda sumiu do histórico');
  assert.equal(stageOf(BRUNO).status, 'aberto');
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-historico-390');
});

// ================= administrador no desktop =================
const D = await context({ width: 1280, height: 800 }, admin); cur = D.page; const d = D.page;
const colCount = (page, id) => page.$eval(`.crm-col[data-drop="${id}"] header .num`, e => e.textContent);
const colNames = (page, id) => page.$$eval(`.crm-col[data-drop="${id}"] .crm-kname`, as => as.map(a => a.textContent));
await step('funil no desktop: uma coluna por etapa aberta, com contadores e cartões', async () => {
  await d.goto('https://tatame.test/#interessados/funil'); await d.waitForSelector('.crm-board');
  await d.waitForFunction(() => document.querySelector('#crm-results').getAttribute('aria-busy') === 'false');
  assert.deepEqual(await d.$$eval('.crm-col header b', bs => bs.map(b => b.textContent)), ['Novo', 'Contato feito', 'Aula experimental agendada', 'Aula experimental feita', 'Negociação']);
  assert.deepEqual(await colNames(d, STG(1)), ['Carla Dias']); assert.deepEqual((await colNames(d, STG(5))).sort(), ['Bruno Alves', 'Elisa Rocha']);
  assert.equal(await colCount(d, STG(5)), '2');
  assert.ok(await noHScroll(d)); await shot(d, 'funil-desktop');
});
await step('arrastar e soltar um cartão move o interessado (servidor, contadores e persistência)', async () => {
  await d.dragAndDrop(`.crm-kcard[data-lead="${CARLA}"]`, `.crm-col[data-drop="${STG(3)}"]`);
  await toast(d, /Movido para Aula experimental agendada/);
  await d.waitForFunction(id => document.querySelector(`.crm-col[data-drop="${id}"] .crm-kcard`), STG(3));
  await d.waitForFunction(id => document.querySelector(`.crm-col[data-drop="${id}"] header .num`).textContent === '0', STG(1));
  assert.equal(stageOf(CARLA).stage_id, STG(3));
  await d.reload(); await d.waitForSelector(`.crm-col[data-drop="${STG(3)}"] .crm-kcard`);
  assert.deepEqual(await colNames(d, STG(3)), ['Carla Dias']);
});
await step('botão de mover no cartão (teclado e toque) faz o mesmo que arrastar', async () => {
  await d.click(`.crm-kcard[data-lead="${DAVI}"] [data-act=crm-move-open]`); await d.waitForSelector('.crm-move-list');
  await d.click(`.crm-move-opt[data-id="${STG(4)}"]`); await toast(d, /Movido para Aula experimental feita/);
  await d.waitForFunction(id => [...document.querySelectorAll(`.crm-col[data-drop="${id}"] .crm-kname`)].some(a => a.textContent === 'Davi Melo'), STG(4));
  assert.equal(stageOf(DAVI).stage_id, STG(4));
});
await step('administrador edita interação de outra pessoa e com mais de 7 dias', async () => {
  await d.goto(`https://tatame.test/#interessado/${BRUNO}`); await d.waitForSelector('.crm-funil'); await histReady(d);
  assert.ok(await d.isVisible(`.crm-ev[data-id="${ANTIGA}"] [data-act=crm-int-edit]`) && await d.isVisible(`.crm-ev[data-id="${NOTA_ADMIN}"] [data-act=crm-int-edit]`));
  await d.click(`.crm-ev[data-id="${ANTIGA}"] [data-act=crm-int-edit]`); await d.waitForSelector('#crm-int-form');
  await d.fill('#crm-int-form [name=body]', 'Visitou a academia com o irmão (corrigido)');
  await d.click('#crm-int-form [type=submit]'); await toast(d, /Interação atualizada/);
  assert.match(raw.prepare('SELECT body FROM crm_interactions WHERE id = ?').get(ANTIGA).body, /corrigido/);
  assert.ok(await noHScroll(d)); await shot(d, 'ficha-desktop');
});
await step('perdidos: link do funil abre a consulta de oportunidades perdidas', async () => {
  await api(admin, 'POST', `/api/crm/leads/${ELISA}/lose`, { category: 'preco' });
  await d.goto('https://tatame.test/#interessados/funil'); await d.waitForSelector('.crm-fun-sum [data-act=crm-funnel-lost]');
  assert.match(await d.textContent('.crm-fun-sum'), /1 perdido/);
  await d.click('.crm-fun-sum [data-act=crm-funnel-lost]'); await d.waitForFunction(() => location.hash === '#interessados');
  await waitNames(d, ['Elisa Rocha']); assert.equal(await d.inputValue('#crm-view'), 'perdido');
});

// ================= Portal =================
await step('sessão do Portal não abre o CRM: API 401 e o app da equipe pede login', async () => {
  const inv = (await api(admin, 'POST', `/api/students/${ANA}/portal/invite`, { kind: 'student', email: 'ana@x.test' })).j.issued;
  const pck = (await api('', 'POST', '/api/portal/activate', { email: 'ana@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).ck;
  const Q = await context({ width: 390, height: 844 }, pck); cur = Q.page;
  await Q.page.goto('https://tatame.test/#interessados/funil'); await Q.page.waitForSelector('form');
  assert.equal(await Q.page.locator('#crm-results, .crm-board').count(), 0, 'tela do CRM aberta com sessão do Portal');
  const st = await Q.page.evaluate(async ids => Promise.all([fetch('/api/crm/funnel'), fetch(`/api/crm/leads/${ids[0]}/interactions`),
    fetch(`/api/crm/leads/${ids[0]}/stage`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ stage_id: ids[1] }) })].map(p => p.then(r => r.status))), [CARLA, STG(1)]);
  assert.deepEqual(st, [401, 401, 401]);
  assert.equal(stageOf(CARLA).stage_id, STG(3), 'Portal moveu interessado');
  await Q.ctx.close(); cur = d;
});
await step('nenhuma presença criada e nenhum erro de JavaScript', async () => {
  assert.equal(JSON.stringify(raw.prepare('SELECT * FROM attendance ORDER BY lesson_id, student_id').all()), ATT0);
  assert.deepEqual(errors, []);
});

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM FUNIL OK');
