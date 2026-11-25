// E2E do CRM (CRM-03): subabas de Alunos, lista de interessados (busca, filtros e "Carregar mais" pelo cursor), cadastro
// com aviso de possível duplicidade, ficha, edição, arquivar e restaurar. Celular (390x844, professor) e desktop
// (1280x800, administrador). Banco em memória (d1shim), nada remoto.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_crm.mjs      (sem TATAME_CHROME, usa o pacote playwright)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-crm');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); const f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };

// ---------- cenário pela API ----------
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const rafaCk = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const ANA = (await api(admin, 'POST', '/api/students', { name: 'Ana Souza', birth_date: '1994-03-02', start_date: '2023-01-01', phone: '(11) 98888-1234' })).j.student.id;
const STAGE = n => `0c7a0000-0000-4000-8000-00000000000${n}`;   // etapas iniciais (008_crm): 1 Novo … 5 Negociação
const lead = async (ck, b) => (await api(ck, 'POST', '/api/crm/leads', b)).j.lead.id;
// Os dois mais antigos (vão para a segunda página) e 55 do lote: 57 em aberto, 50 por página.
const CARLA = await lead(admin, { name: 'Carla Mendes', phone: '(11) 97777-5555', source: 'indicacao', referred_student_id: ANA, stage_id: STAGE(3), owner_id: RAFA, interest: 'Adulto iniciante' });
const DIEGO = await lead(admin, { name: 'Diego Rocha', email: 'diego@x.test', source: 'passou_na_porta', owner_id: null });
for (let i = 1; i <= 55; i++) await lead(admin, { name: `Interessado Lote ${String(i).padStart(2, '0')}`, phone: `(21) 97000-00${String(i).padStart(2, '0')}`, source: 'instagram' });
const count = sql => raw.prepare(sql).get().n;
// Ordem da API: mais recentes primeiro; no mesmo milissegundo (o lote é criado em sequência rápida), desempate pelo id.
const order = (limit = 1000) => raw.prepare("SELECT name FROM crm_leads WHERE status = 'aberto' AND archived_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ?").all(limit).map(r => r.name);
const STUDENTS0 = count('SELECT count(*) n FROM students'), ATT0 = count('SELECT count(*) n FROM attendance');

// ---------- navegador ----------
const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [];
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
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
// Animações desligadas na captura: a entrada da tela (.enter) e a da folha deixariam a imagem pela metade.
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: true, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png', fullPage: true }).catch(() => {}); await browser.close(); process.exit(1); } };
const noHScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
// Estado da lista lido da tela; until() espera a consulta (com a espera de digitação) terminar e o predicado valer.
const listState = page => page.evaluate(() => {
  const r = document.querySelector('#crm-results'), q = s => r && r.querySelector(s);
  return { busy: r ? r.getAttribute('aria-busy') : null, names: r ? [...r.querySelectorAll('#crm-list .crm-row .crm-c-name b')].map(b => b.textContent) : [],
    empty: q('.card.empty b') ? q('.card.empty b').textContent : null, count: q('#crm-count') ? q('#crm-count').textContent : null, more: !!q('[data-act=crm-more]') };
});
async function until(page, pred, what, ms = 8000) {
  const t0 = Date.now(); let s;
  while (Date.now() - t0 < ms) { s = await listState(page); if (s.busy === 'false' && pred(s)) return s; await page.waitForTimeout(60); }
  throw new Error(`${what}: ${JSON.stringify({ ...s, names: s.names.slice(0, 5), total: s.names.length })}`);
}
const onlyName = nm => s => s.names.length === 1 && s.names[0] === nm;
const toast = async (page, re) => { await page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source); };
// Seletores visíveis cujo texto escolhido não cabe (medido com a fonte da tela).
const cutSelects = (page, sel) => page.$$eval(sel, ss => ss.filter(s => s.offsetParent).filter(s => { const t = s.options[s.selectedIndex].text, st = getComputedStyle(s), c = document.createElement('canvas').getContext('2d');
  c.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`; return Math.ceil(c.measureText(t).width) > s.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight); }).map(s => s.options[s.selectedIndex].text));
const fontsOk = (page, sel) => page.$$eval(sel, els => els.filter(e => e.offsetParent).map(e => parseFloat(getComputedStyle(e).fontSize)).every(s => s >= 16));

// ================= professor no celular =================
const P = await context({ width: 390, height: 844 }, rafaCk); cur = P.page; const p = P.page;
let PEDRO;
await step('Alunos tem as subabas Alunos, Interessados e Acompanhamento; a barra inferior tem os 7 itens (com o Check-in da integração) e nenhum do CRM', async () => {
  await p.goto('https://tatame.test/#alunos'); await p.waitForSelector('#stu-list');
  assert.deepEqual(await p.$$eval('#main .tabs[role=tablist] button', bs => bs.map(b => b.textContent)), ['Alunos', 'Interessados', 'Acompanhamento']);
  assert.equal(await p.getAttribute('[data-act=alunos-tab][data-id=alunos]', 'aria-selected'), 'true');
  assert.deepEqual(await p.$$eval('.nav a', as => as.map(a => a.dataset.tab)), ['painel', 'alunos', 'checkin', 'aulas', 'diario', 'tecnicas', 'ajustes'], 'barra inferior com outros itens');
  const nav = await p.locator('.nav').boundingBox(); assert.ok(nav && Math.round(nav.y + nav.height) === 844, 'barra inferior fora do lugar');
});
await step('abrir Interessados: primeira página (50) da API, com nome, contato, etapa, origem, responsável e atualização', async () => {
  await p.click('[data-act=alunos-tab][data-id=interessados]');
  await p.waitForFunction(() => location.hash === '#interessados');
  const s = await until(p, s => s.names.length === 50, 'primeira página');
  assert.equal(s.count, 'Mostrando 50'); assert.ok(s.more, 'sem "Carregar mais"');
  assert.deepEqual(s.names, order(50), 'ordem diferente da API (mais recentes primeiro)');
  assert.ok(await p.$eval('.nav a[data-tab=alunos]', a => a.classList.contains('on')), 'aba Alunos da barra não ficou marcada');
  const row = await p.$$eval('#crm-list .crm-row', rs => { const r = rs.find(x => x.querySelector('.crm-c-name b').textContent === 'Interessado Lote 55');
    return { stage: r.querySelector('.crm-c-stage').textContent, contact: r.querySelector('.crm-c-contact').textContent,
      source: r.querySelector('.crm-c-source').textContent, owner: r.querySelector('.crm-c-owner').textContent, upd: r.querySelector('.crm-c-upd').textContent }; });
  assert.deepEqual(row, { stage: 'Novo', contact: '(21) 97000-0055', source: 'Instagram', owner: 'Responsável: Admin Bia', upd: 'atualizado hoje' });
  assert.ok(await noHScroll(p)); await shot(p, 'lista-390');
});
await step('Carregar mais: segunda página pelo cursor, sem repetir nem pular ninguém', async () => {
  await p.click('[data-act=crm-more]');
  const s = await until(p, s => s.names.length === 57 && !s.more, 'segunda página');
  assert.equal(s.count, '57 interessados');
  assert.equal(new Set(s.names).size, 57, 'nome repetido na lista');
  const hrefs = await p.$$eval('#crm-list .crm-row', as => as.map(a => a.getAttribute('href').split('/')[1]));
  const ids = raw.prepare("SELECT id FROM crm_leads WHERE status = 'aberto' AND archived_at IS NULL").all().map(r => r.id);
  assert.deepEqual([...hrefs].sort(), [...ids].sort(), 'a tela não tem exatamente os interessados do banco');
  assert.deepEqual(s.names, order(), 'ordem diferente da API depois da segunda página');
  assert.ok(s.names.indexOf('Carla Mendes') >= 50 && s.names.indexOf('Diego Rocha') >= 50, 'os dois mais antigos deviam vir na segunda página');
});
await step('busca no servidor (nome, trecho do telefone, e-mail), sem tirar o foco de quem digita', async () => {
  await p.fill('#crm-q', 'carla'); await until(p, onlyName('Carla Mendes'), 'busca por nome');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'crm-q', 'busca perdeu o foco');
  await p.fill('#crm-q', '97777'); await until(p, onlyName('Carla Mendes'), 'busca por telefone');
  await p.fill('#crm-q', 'diego@x'); await until(p, onlyName('Diego Rocha'), 'busca por e-mail');
  await p.fill('#crm-q', 'ninguem-assim'); const s = await until(p, s => s.empty === 'Nenhum interessado encontrado', 'busca sem resultado');
  assert.equal(s.names.length, 0);
  await p.fill('#crm-q', ''); await until(p, s => s.names.length === 50, 'busca limpa');
});
await step('filtros da API: etapa, responsável (comigo / sem responsável), origem e situação; Limpar filtros', async () => {
  // CRM-04: a etapa é filtrada pelas etapas com contadores (o seletor de etapa saiu).
  await p.click('#crm-stages [data-act=crm-stage]:has-text("Aula experimental agendada")'); await until(p, onlyName('Carla Mendes'), 'etapa');
  await p.click('#crm-stages [data-act=crm-stage][data-id=""]'); await p.selectOption('#crm-owner', 'eu'); await until(p, onlyName('Carla Mendes'), 'responsável: comigo');
  await p.selectOption('#crm-owner', 'nenhum'); await until(p, onlyName('Diego Rocha'), 'sem responsável');
  await p.selectOption('#crm-owner', ''); await p.selectOption('#crm-source', 'passou_na_porta'); await until(p, onlyName('Diego Rocha'), 'origem');
  await p.selectOption('#crm-source', ''); await p.selectOption('#crm-view', 'arquivados'); await until(p, s => s.empty === 'Nenhum interessado arquivado', 'arquivados');
  await p.selectOption('#crm-view', 'aberto'); await p.selectOption('#crm-source', 'indicacao'); await until(p, onlyName('Carla Mendes'), 'origem indicação');
  await p.click('#crm-results [data-act=crm-clear]'); await until(p, s => s.names.length === 50, 'filtros limpos');
  assert.deepEqual(await p.$$eval('.crm-filters select', ss => ss.map(s => s.value)), ['aberto', '', ''], 'filtros não voltaram ao padrão');
  assert.equal(await p.getAttribute('#crm-stages [data-act=crm-stage][data-id=""]', 'aria-pressed'), 'true', 'etapa não voltou para "Todas"');
});
await step('cadastro: validação clara, aviso de possível duplicidade (interessado e aluno) que não bloqueia', async () => {
  await p.click('.top [data-act=crm-new]'); await p.waitForSelector('#crm-form');
  assert.ok(await fontsOk(p, '.sheet input, .sheet select'), 'campo com menos de 16px no celular (zoom do iPhone)');
  assert.ok(await noHScroll(p));
  await p.click('#crm-form [type=submit]'); await p.waitForFunction(() => /Informe o nome/.test(document.querySelector('#crm-err').textContent));
  await p.fill('#crm-form [name=name]', 'Pedro Souza');
  await p.click('#crm-form [type=submit]'); await p.waitForFunction(() => /telefone ou um e-mail/.test(document.querySelector('#crm-err').textContent));
  await p.fill('#crm-form [name=phone]', '1234'); await p.click('#crm-form [type=submit]'); await p.waitForFunction(() => /Telefone inválido/.test(document.querySelector('#crm-err').textContent));
  // mesmo número de um interessado, digitado com +55 e sem máscara
  await p.fill('#crm-form [name=phone]', '+55 21 970000001');
  assert.equal(await p.textContent('#crm-err'), '', 'o erro antigo continuou na tela depois da correção');
  await p.waitForFunction(() => /Interessado Lote 01/.test(document.querySelector('#crm-dups').textContent), null, { timeout: 5000 });
  assert.match(await p.textContent('#crm-dups'), /interessado · Novo · mesmo telefone/);
  // mesmo telefone da aluna Ana (família): aviso troca sozinho, sem bloquear
  await p.fill('#crm-form [name=phone]', '11 98888-1234');
  await p.waitForFunction(() => /Ana Souza/.test(document.querySelector('#crm-dups').textContent) && !/Lote 01/.test(document.querySelector('#crm-dups').textContent), null, { timeout: 5000 });
  assert.match(await p.textContent('#crm-dups'), /aluno · mesmo telefone/);
  assert.deepEqual(await cutSelects(p, '#crm-form select'), [], 'texto cortado nos seletores do formulário no celular');
  await p.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-cadastro-duplicidade-390.png`, animations: 'disabled' });   // só a tela: a lista atrás alongaria a imagem
  await p.click('#crm-form [type=submit]'); await p.waitForFunction(() => /Escolha a origem/.test(document.querySelector('#crm-err').textContent));
  assert.ok(!(await p.isVisible('#crm-form [name=referred_student_id]')), 'aluno relacionado visível sem indicação');
  await p.selectOption('#crm-form [name=source]', 'indicacao'); await p.selectOption('#crm-form [name=referred_student_id]', ANA);
  assert.ok(!(await p.isVisible('#crm-form [name=contact_name]')));
  await p.selectOption('#crm-form [name=contact_relation]', 'pai_mae'); await p.fill('#crm-form [name=contact_name]', 'Marta Souza');
  await p.fill('#crm-form [name=interest]', 'Turma kids'); await p.fill('#crm-form [name=birth_date]', '2017-05-10');
  await p.click('#crm-form [type=submit]');
  await toast(p, /Interessado cadastrado\. Há possível duplicidade/);
  await p.waitForFunction(() => /^#interessado\//.test(location.hash));
  PEDRO = (await p.evaluate(() => location.hash)).split('/')[1];
  const row = raw.prepare('SELECT * FROM crm_leads WHERE id = ?').get(PEDRO);
  assert.equal(row.name, 'Pedro Souza'); assert.equal(row.phone_digits, '11988881234'); assert.equal(row.contact_relation, 'pai_mae'); assert.equal(row.contact_name, 'Marta Souza');
  assert.equal(row.referred_student_id, ANA); assert.equal(row.owner_id, RAFA, 'responsável padrão: quem cadastrou'); assert.equal(row.stage_id, STAGE(1)); assert.equal(row.created_by, RAFA);
  assert.equal(count('SELECT count(*) n FROM students'), STUDENTS0, 'cadastro de interessado criou aluno');
  assert.equal(count('SELECT count(*) n FROM attendance'), ATT0, 'CRM gravou presença');
});
await step('ficha: dados cadastrados, aluno que indicou, possível duplicidade com link; lista atualizada depois do cadastro', async () => {
  await p.waitForSelector('.crm-dl');
  assert.equal(await p.textContent('#main h1'), 'Pedro Souza');
  const dl = await p.$$eval('.crm-dl > div', ds => Object.fromEntries(ds.map(d => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])));
  assert.equal(dl.Telefone, '11 98888-1234'); assert.equal(dl['E-mail'], 'Não informado'); assert.equal(dl.Etapa, 'Novo'); assert.equal(dl['Responsável'], 'Professor Rafael');
  assert.equal(dl['Indicado por'], 'Ana Souza'); assert.equal(dl['Quem fez o contato'], 'Pai ou mãe: Marta Souza'); assert.equal(dl.Interesse, 'Turma kids');
  assert.match(dl.Nascimento, /10 de mai de 2017 · \d+ anos/); assert.match(dl.Cadastro, /por Professor Rafael/);
  assert.equal(await p.getAttribute('a.btn[href^="https://wa.me/"]', 'href'), 'https://wa.me/5511988881234');
  await p.waitForSelector('#crm-ddups a[href="#aluno/' + ANA + '"]');
  assert.ok(await p.$eval('.nav a[data-tab=alunos]', a => a.classList.contains('on')));
  assert.ok(await noHScroll(p)); await shot(p, 'ficha-390');
  await p.click('.back'); await p.waitForFunction(() => location.hash === '#interessados');
  const s = await until(p, s => s.names[0] === 'Pedro Souza', 'novo interessado no topo da lista');
  assert.equal(s.names.length, 50); assert.equal(s.count, 'Mostrando 50');
});
await step('editar: troca telefone, etapa e responsável pelo PUT; ficha e lista mostram o novo; auditoria só com os nomes dos campos', async () => {
  await p.fill('#crm-q', 'carla'); await until(p, onlyName('Carla Mendes'), 'busca');
  await p.click('#crm-list .crm-row'); await p.waitForSelector('.crm-dl');
  assert.equal(await p.textContent('#main h1'), 'Carla Mendes');
  await p.click('[data-act=crm-edit]'); await p.waitForSelector('#crm-form');
  assert.equal(await p.inputValue('#crm-form [name=name]'), 'Carla Mendes');
  assert.equal(await p.inputValue('#crm-form [name=stage_id]'), STAGE(3));
  assert.equal(await p.inputValue('#crm-form [name=owner_id]'), RAFA);
  assert.ok(await p.isVisible('#crm-form [name=referred_student_id]'), 'indicação sem o aluno que indicou');
  await p.fill('#crm-form [name=phone]', '(11) 96666-4444');
  await p.selectOption('#crm-form [name=stage_id]', { label: 'Negociação' });
  await p.selectOption('#crm-form [name=owner_id]', '');
  await p.click('#crm-form [type=submit]'); await toast(p, /Dados salvos/);
  await p.waitForSelector('.sheet-wrap', { state: 'detached' });
  const dl = await p.$$eval('.crm-dl > div', ds => Object.fromEntries(ds.map(d => [d.querySelector('dt').textContent, d.querySelector('dd').textContent])));
  assert.equal(dl.Telefone, '(11) 96666-4444'); assert.equal(dl.Etapa, 'Negociação'); assert.equal(dl['Responsável'], 'Sem responsável');
  const row = raw.prepare('SELECT phone_digits, stage_id, owner_id FROM crm_leads WHERE id = ?').get(CARLA);
  assert.deepEqual({ ...row }, { phone_digits: '11966664444', stage_id: STAGE(5), owner_id: null });
  const det = JSON.parse(raw.prepare("SELECT detail FROM audit_log WHERE event = 'crm_lead_updated' ORDER BY id DESC LIMIT 1").get().detail);
  assert.deepEqual([...det.campos].sort(), ['owner_id', 'phone', 'stage_id']); assert.ok(!JSON.stringify(det).includes('96666'), 'telefone na auditoria');
  await p.click('.back'); const s = await until(p, onlyName('Carla Mendes'), 'lista depois da edição');
  assert.deepEqual(await p.$eval('#crm-list .crm-row', r => [r.querySelector('.crm-c-stage').textContent, r.querySelector('.crm-c-contact').textContent, r.querySelector('.crm-c-owner').textContent]),
    ['Negociação', '(11) 96666-4444', 'Sem responsável']);
  assert.ok(s);
});
await step('arquivar e restaurar: sai da lista em aberto, aparece em Arquivados, volta ao restaurar', async () => {
  await p.click('#crm-list .crm-row'); await p.waitForSelector('[data-act=crm-archive][data-v="1"]');
  await p.click('[data-act=crm-archive][data-v="1"]'); await p.click('.sheet [data-x=ok]');
  await toast(p, /Interessado arquivado/);
  await p.waitForSelector('.crm-note >> text=Arquivado');
  assert.equal(await p.locator('[data-act=crm-edit]').count(), 0, 'arquivado continua editável na tela');
  assert.ok(raw.prepare('SELECT archived_at FROM crm_leads WHERE id = ?').get(CARLA).archived_at);
  await shot(p, 'ficha-arquivada-390');
  await p.click('.back'); await until(p, s => s.empty === 'Nenhum interessado encontrado', 'arquivado ainda na lista em aberto');
  await p.selectOption('#crm-view', 'arquivados'); await until(p, onlyName('Carla Mendes'), 'arquivados');
  await p.click('#crm-list .crm-row'); await p.waitForSelector('[data-act=crm-archive][data-v="0"]');
  await p.click('[data-act=crm-archive][data-v="0"]'); await toast(p, /Interessado restaurado/);
  await p.waitForSelector('[data-act=crm-edit]');
  assert.equal(raw.prepare('SELECT archived_at FROM crm_leads WHERE id = ?').get(CARLA).archived_at, null);
  await p.click('.back'); await until(p, s => s.empty === 'Nenhum interessado arquivado' || s.empty === 'Nenhum interessado encontrado', 'restaurado ainda em Arquivados');
  await p.selectOption('#crm-view', 'aberto'); await until(p, onlyName('Carla Mendes'), 'restaurado de volta à lista');
  const ev = raw.prepare("SELECT detail FROM audit_log WHERE event = 'crm_lead_archived' ORDER BY id").all().map(r => JSON.parse(r.detail).arquivado);
  assert.deepEqual(ev, [true, false]);
  await p.click('#crm-results [data-act=crm-clear]'); await until(p, s => s.names.length === 50, 'filtros limpos');
});
await step('o servidor decide: arquivado por outra pessoa com a ficha aberta, a edição é recusada com a mensagem da API e a ficha se atualiza', async () => {
  await p.fill('#crm-q', 'diego'); await until(p, onlyName('Diego Rocha'), 'busca');
  await p.click('#crm-list .crm-row'); await p.waitForSelector('[data-act=crm-edit]');
  await api(admin, 'POST', `/api/crm/leads/${DIEGO}/archive`);
  await p.click('[data-act=crm-edit]'); await p.waitForSelector('#crm-form');
  await p.fill('#crm-form [name=interest]', 'Competição'); await p.click('#crm-form [type=submit]');
  await p.waitForFunction(() => /restaure antes de editar/.test(document.querySelector('#crm-err').textContent));
  await p.click('.sheet [data-act=close-sheet]');
  await p.waitForSelector('.crm-note >> text=Arquivado');
  assert.equal(await p.locator('[data-act=crm-edit]').count(), 0);
  assert.equal(raw.prepare('SELECT interest FROM crm_leads WHERE id = ?').get(DIEGO).interest, null, 'edição recusada gravou');
  await api(admin, 'POST', `/api/crm/leads/${DIEGO}/archive`, { archived: false });
  await p.click('.back'); await p.fill('#crm-q', ''); await until(p, s => s.names.length === 50, 'lista');
});
// Desde a CRM-05 a subaba é a central de tarefas (testada a fundo em e2e_crm_tarefas.mjs): aqui, só que abre vazia e sem dados inventados.
await step('Acompanhamento: subaba abre a central de tarefas (vazia, sem dados inventados); volta para Alunos', async () => {
  await p.click('[data-act=alunos-tab][data-id=acompanhamento]'); await p.waitForFunction(() => location.hash === '#acompanhamento');
  await p.waitForSelector('#crm-tk-results[aria-busy=false] .crm-tk-empty');
  assert.match(await p.textContent('.crm-tk-empty'), /Nenhuma tarefa pendente com você/);
  assert.equal(await p.locator('#main .crm-tk, #main .crm-row').count(), 0, 'Acompanhamento com dados fictícios');
  assert.ok(await noHScroll(p)); await shot(p, 'acompanhamento-390');
  await p.click('[data-act=alunos-tab][data-id=alunos]'); await p.waitForSelector('#stu-list');
  assert.equal(await p.getAttribute('[data-act=alunos-tab][data-id=alunos]', 'aria-selected'), 'true');
});
await step('layout no celular: sem rolagem lateral, campos a 16px, linhas em cartão (sem tabela espremida)', async () => {
  await p.click('[data-act=alunos-tab][data-id=interessados]'); await until(p, s => s.names.length === 50, 'lista');
  assert.ok(await noHScroll(p), 'rolagem lateral');
  assert.ok(await fontsOk(p, '#main input, #main select'), 'busca ou filtro com menos de 16px');
  const g = await p.evaluate(() => {
    const W = window.innerWidth, rows = [...document.querySelectorAll('#crm-list .crm-row')];
    return { thead: getComputedStyle(document.querySelector('.crm-thead')).display, inside: rows.every(r => r.getBoundingClientRect().right <= W + 0.5),
      below: rows.every(r => r.querySelector('.crm-c-contact').getBoundingClientRect().top >= r.querySelector('.crm-c-name b').getBoundingClientRect().bottom - 1),
      nameW: Math.min(...rows.map(r => r.querySelector('.crm-c-name').getBoundingClientRect().width)),
      dot: getComputedStyle(rows[0].querySelector('.crm-c-source'), '::before').content,
      ownerDot: getComputedStyle(rows[0].querySelector('.crm-c-owner'), '::before').content };
  });
  assert.equal(g.ownerDot, 'none', 'segunda linha do cartão começa com separador');
  assert.deepEqual(await cutSelects(p, '.crm-filters select'), [], 'texto cortado nos filtros do celular');
  assert.equal(g.thead, 'none', 'cabeçalho de tabela no celular'); assert.ok(g.inside, 'linha passa da tela');
  assert.ok(g.below, 'metadados espremidos ao lado do nome'); assert.ok(g.nameW > 300, 'nome sem a largura da linha: ' + g.nameW);
  assert.equal(g.dot, '"·"', 'separador entre os dados da linha no celular');
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-lista-390-tela.png`, animations: 'disabled' });
});

// ================= administrador no desktop =================
const D = await context({ width: 1280, height: 800 }, admin); cur = D.page; const d = D.page;
await step('desktop: subabas, tabela com cabeçalho alinhado às colunas e uma linha por interessado', async () => {
  await d.goto('https://tatame.test/#interessados'); await until(d, s => s.names.length === 50, 'lista');
  assert.ok(await d.isVisible('.crm-thead'));
  const al = await d.evaluate(() => {
    const th = [...document.querySelectorAll('.crm-thead span')].map(s => Math.round(s.getBoundingClientRect().left));
    const r = document.querySelector('#crm-list .crm-row'), cs = ['.crm-c-name', '.crm-c-contact', '.crm-c-stage', '.crm-c-source', '.crm-c-owner', '.crm-c-upd'].map(c => r.querySelector(c).getBoundingClientRect());
    return { th, cells: cs.map(b => Math.round(b.left)), oneLine: cs.every(b => b.top < cs[0].bottom && b.bottom > cs[0].top), h: Math.round(r.getBoundingClientRect().height) };
  });
  assert.deepEqual(al.cells, al.th, 'colunas desalinhadas do cabeçalho'); assert.ok(al.oneLine, 'linha quebrada no desktop'); assert.ok(al.h < 70, 'linha alta demais: ' + al.h);
  const dots = await d.$$eval('#crm-list .crm-row .crm-l > span', ss => ss.filter(s => getComputedStyle(s, '::before').content !== 'none').length);
  assert.equal(dots, 0, 'separador "·" sobrando nas colunas do desktop');
  const ph = await d.$eval('#crm-q', i => { const c = document.createElement('canvas').getContext('2d'), st = getComputedStyle(i); c.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    return { text: Math.ceil(c.measureText(i.placeholder).width), room: Math.floor(i.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight)) }; });
  assert.ok(ph.text <= ph.room, `texto de exemplo da busca cortado (${ph.text}px em ${ph.room}px)`);
  assert.ok(await noHScroll(d)); await shot(d, 'lista-desktop');
});
await step('desktop: ficha e formulário de edição', async () => {
  await d.click(`#crm-list .crm-row[href="#interessado/${PEDRO}"]`); await d.waitForSelector('.crm-dl');
  assert.ok(await d.isVisible('#crm-ddups .crm-dups'), 'aviso de duplicidade não apareceu na ficha');
  assert.ok(await noHScroll(d)); await shot(d, 'ficha-desktop');
  await d.click('[data-act=crm-edit]'); await d.waitForSelector('#crm-form');
  await d.waitForFunction(() => /Ana Souza/.test(document.querySelector('#crm-dups').textContent), null, { timeout: 5000 });   // edição: confere duplicidade sem contar o próprio
  assert.ok(!(await d.textContent('#crm-dups')).includes('Pedro Souza'), 'o próprio interessado apareceu como duplicata');
  await d.selectOption('#crm-form [name=stage_id]', { label: 'Aula experimental agendada' });   // a etapa de nome mais longo
  assert.deepEqual(await cutSelects(d, '#crm-form select'), [], 'texto cortado nos seletores do formulário no desktop');
  await shot(d, 'edicao-desktop');
  await d.click('.sheet [data-act=close-sheet]');
});
await step('nome e campos com HTML aparecem como texto na lista e na ficha (nada é executado)', async () => {
  const nasty = '<img src=x onerror="window.__xss=1">Zé "Teste" & cia';
  await lead(admin, { name: nasty, phone: '(31) 95555-0000', source: 'outro', contact_relation: 'outro', contact_name: '<b>Mãe</b>', source_detail: '<i>post</i>', interest: '<script>window.__xss=2</script>' });
  await d.goto('https://tatame.test/#interessados'); await d.fill('#crm-q', 'Teste');
  const s = await until(d, s => s.names.length === 1, 'busca pelo nome com HTML');
  assert.equal(s.names[0], nasty);
  await d.click('#crm-list .crm-row'); await d.waitForSelector('.crm-dl');
  assert.equal(await d.textContent('#main h1'), nasty);
  assert.match(await d.textContent('.crm-dl'), /<b>Mãe<\/b>[\s\S]*<script>window\.__xss=2<\/script>/);
  assert.equal(await d.evaluate(() => window.__xss), undefined, 'HTML do cadastro foi executado');
  assert.equal(await d.locator('#main img, #main b:has-text("Mãe"), #main i:has-text("post")').count(), 0, 'HTML do cadastro virou elemento');
});
await step('nenhum erro de JavaScript', async () => { assert.deepEqual(errors, []); });

await browser.close();
console.log(`\nprints em ${SHOTS}`);
console.log('\nE2E CRM OK');
