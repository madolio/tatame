// E2E da exclusão segura de alunos (P3-3, Política A+), no Chrome, contra o contrato real da API (worker de tests/worker_ref.mjs).
// Administrador no desktop (1280x800) e no celular (390x844): prévia sem histórico, prévia com registros auxiliares (tarefa
// aberta e conta do Portal destacadas), nome redigitado incorreto, cancelamento, estado alterado depois da prévia
// (preview_stale -> nova prévia e nova confirmação), histórico surgido depois da prévia (409 -> bloqueio com o motivo real e
// Inativar), aluno bloqueado desde o início, falha de rede (nada repetido sozinho), permissão perdida (403), exclusão
// concluída e lista atualizada. Banco em memória.
//   TATAME_CHROME=<chrome.exe> node tests/e2e_student_delete.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { loadWorker } from './worker_ref.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const { W: W0, source } = await loadWorker(); const W = comConviteLink(W0);
console.log('worker:', source);
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web'), SHOTS = path.join(os.tmpdir(), 'tatame-shots-exclusao');
fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const raw = DB.raw, one = (q, ...p) => raw.prepare(q).get(...p), cnt = (t, w, ...p) => one(`SELECT count(*) n FROM ${t} WHERE ${w}`, ...p).n;
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const env = { DB, ASSETS: { fetch: async req => { const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 }); } } };
const api = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(j)); return { j, ck: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const admin = (await api('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
const BIA = one("SELECT id FROM staff WHERE email = 'admin@x.test'").id;
await api(admin, 'POST', '/api/staff', { name: 'Admin Dois', email: 'dois@x.test', password: 'kimono-azul-26', role: 'admin' });
await api(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'senhaprof1', role: 'professor' });
const admin2 = (await api('', 'POST', '/api/login', { email: 'dois@x.test', password: 'kimono-azul-26' })).ck;
const prof = (await api('', 'POST', '/api/login', { email: 'rafa@x.test', password: 'senhaprof1' })).ck;
const mkStu = async name => (await api(admin, 'POST', '/api/students', { name, birth_date: '1995-05-05', start_date: today })).j.student.id;
const lessonId = (await api(admin, 'POST', '/api/lessons', { date: today, start_time: '07:00', end_time: '08:00', student_ids: [] })).j;
const LID = one('SELECT id FROM lessons LIMIT 1').id;
const addCheckin = (sid, status = 'pending') => raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time, status, decided_by, decided_at)
  VALUES (?, ?, ?, ?, 'Turma', '19:00', '20:00', ?, ?, ?)`).run(crypto.randomUUID(), sid, today, 'slot-' + crypto.randomUUID().slice(0, 8), status, status === 'pending' ? null : BIA, status === 'pending' ? null : new Date().toISOString());

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = []; let dels = 0, n = 0, cur = null;
async function context(viewport, cookie) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, serviceWorkers: 'block', ...(viewport.width < 600 ? { isMobile: true, hasTouch: true } : {}) });
  const [name, value] = cookie.split('='); await ctx.addCookies([{ name, value, domain: 'tatame.test', path: '/', secure: true, httpOnly: true }]);
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host !== 'tatame.test') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (req.method() === 'DELETE' && /\/api\/students\//.test(u.pathname)) dels++;
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, '0')}-${name}.png`, fullPage: false, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); if (cur) await cur.screenshot({ path: SHOTS + '/falha.png' }).catch(() => {}); await browser.close(); process.exit(1); } };
// Depois de excluir, o app recarrega os dados e só então volta para a lista: o passo seguinte espera essa volta (senão a
// navegação dele pode ser sobrescrita pelo location.hash = 'alunos' do fim da exclusão).
const deleted = async page => { await toast(page, /Aluno excluído/); await page.waitForFunction(() => location.hash === '#alunos'); };
const toast = (page, re) => page.waitForFunction(r => [...document.querySelectorAll('.toast')].some(t => new RegExp(r).test(t.textContent)), re.source);
const openDados = async (page, id) => {
  await page.goto(`https://tatame.test/#aluno/${id}`); await page.waitForSelector('[data-act=detail-tab][data-id=dados]');
  await page.click('[data-act=detail-tab][data-id=dados]'); await page.waitForSelector('#stu-form');
};
const openDelete = async (page, id) => { await openDados(page, id); await page.click('[data-act=student-delete]'); await page.waitForSelector('#sheet .sheet-head h2'); };
const noHScroll = page => page.evaluate(() => { const s = document.querySelector('#sheet .sheet'); return document.documentElement.scrollWidth <= window.innerWidth && (!s || s.scrollWidth <= s.clientWidth); });

// ================= administrador no desktop =================
const A = await context({ width: 1280, height: 800 }, admin); const d = A.page; cur = d;

await step('prévia sem histórico, nome incorreto, cancelamento e exclusão concluída com a lista atualizada', async () => {
  const S = await mkStu('Cadastro Engano');
  await openDelete(d, S);
  assert.equal(await d.textContent('#sheet .sheet-head h2'), 'Excluir aluno');
  assert.match(await d.textContent('#del-effects-none'), /Nenhum outro registro/);
  assert.equal(await d.isDisabled('#del-ok'), true, 'sem o nome, o botão fica desabilitado');
  await d.fill('#del-form [name=confirm_name]', 'Cadastro Errado');
  assert.equal(await d.isDisabled('#del-ok'), true, 'nome incorreto: continua desabilitado');
  const d0 = dels; await d.press('#del-form [name=confirm_name]', 'Enter'); await d.waitForTimeout(200);
  assert.equal(dels, d0, 'Enter com nome incorreto não envia nada');
  await shot(d, 'nome-incorreto-desktop');
  await d.click('#sheet [data-x=no]'); await d.waitForFunction(() => !document.querySelector('#sheet'));
  assert.equal(dels, d0, 'cancelar não envia DELETE'); assert.equal(cnt('students', 'id = ?', S), 1, 'cancelar: aluno intacto');
  await d.click('[data-act=student-delete]'); await d.waitForSelector('#del-form');
  await d.fill('#del-form [name=confirm_name]', '  cadastro   engano ');   // espaços e maiúsculas não importam
  assert.equal(await d.isDisabled('#del-ok'), false);
  await d.click('#del-ok'); await deleted(d);
  await d.waitForFunction(() => location.hash === '#alunos');
  assert.equal(cnt('students', 'id = ?', S), 0);
  const ev = JSON.parse(one("SELECT detail FROM audit_log WHERE event = 'student_deleted' AND target_id = ?", S).detail);
  assert.equal(ev.checkins, 0); assert.equal(dels, d0 + 1, 'um único DELETE');
  await d.waitForSelector('#main'); assert.ok(!/Cadastro Engano/.test(await d.textContent('#main')), 'a lista de alunos não mostra mais o excluído');
});

let B = null;
await step('prévia com registros auxiliares: contagens, tarefa aberta e conta do Portal destacadas', async () => {
  B = await mkStu('Bruna Teixeira');
  const inv = (await api(admin, 'POST', `/api/students/${B}/portal/invite`, { kind: 'student', email: 'bruna@x.test' })).j.issued;
  await api('', 'POST', '/api/portal/activate', { email: 'bruna@x.test', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' });
  addCheckin(B); addCheckin(B, 'rejected');
  await api(admin, 'POST', `/api/students/${B}/interactions`, { kind: 'whatsapp', body: 'Contato', outcome: 'quer_voltar', occurred_at: `${new Date(Date.parse(today + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10)}T10:00` });   // ontem: com a hora de hoje a interação cairia no futuro antes das 10h
  await api(admin, 'POST', '/api/crm/tasks', { student_id: B, title: 'Ligar para a aluna', due_date: today, assignee_id: BIA });
  await api(admin, 'POST', '/api/crm/leads', { name: 'Indicado pela Bruna', phone: '11 98888-7777', source: 'indicacao', referred_student_id: B });
  await openDelete(d, B);
  const eff = await d.$$eval('#del-effects .item', els => els.map(e => [e.dataset.k, e.textContent.trim(), !!e.querySelector('.tag.warn')]));
  const byK = Object.fromEntries(eff.map(([k, t, w]) => [k, { t, w }]));
  assert.match(byK.checkins.t, /^2 pedidos de check-in/); assert.match(byK.crm_interactions.t, /^1 interação/);
  assert.ok(byK.crm_tasks_open.w && /^1 tarefa aberta/.test(byK.crm_tasks_open.t), 'tarefa aberta destacada');
  assert.ok(byK.portal_accounts_delete.w, 'conta do Portal destacada'); assert.match(byK.portal_links.t, /^1 vínculo/); assert.match(byK.portal_sessions.t, /^1 sessão/);
  assert.match(byK.crm_referrals.t, /^1 indicação/);
  assert.match(await d.textContent('#sheet'), /tarefa aberta deixará de aparecer/);
  await shot(d, 'previa-com-registros-desktop');
  await d.click('#sheet [data-x=no]');
});

await step('estado alterado depois da prévia: preview_stale, nova prévia e nova confirmação (nada repetido sozinho)', async () => {
  await openDelete(d, B);
  await d.fill('#del-form [name=confirm_name]', 'Bruna Teixeira');
  addCheckin(B);   // alguém fez check-in pelo Portal depois da prévia
  const d0 = dels; await d.click('#del-ok');
  await d.waitForSelector('#del-notice');
  assert.match(await d.textContent('#del-notice'), /mudaram desde a prévia/);
  assert.equal(dels, d0 + 1, 'um DELETE só (recusado); nenhuma repetição automática');
  assert.equal(cnt('students', 'id = ?', B), 1, 'nada apagado');
  assert.match(await d.textContent('#del-effects [data-k=checkins]'), /^3 pedidos/, 'a prévia nova mostra a contagem atual');
  assert.equal(await d.inputValue('#del-form [name=confirm_name]'), '', 'precisa redigitar o nome');
  assert.equal(await d.isDisabled('#del-ok'), true);
  await shot(d, 'previa-desatualizada-desktop');
  await d.fill('#del-form [name=confirm_name]', 'Bruna Teixeira'); await d.click('#del-ok'); await deleted(d);
  assert.equal(cnt('students', 'id = ?', B), 0); assert.equal(cnt('portal_accounts', "email = 'bruna@x.test'"), 0, 'conta órfã do Portal excluída');
  assert.equal(cnt('crm_leads', "name = 'Indicado pela Bruna' AND referred_student_id IS NULL"), 1, 'o interessado fica, sem o indicador');
});

await step('histórico surgido depois da prévia: 409 com o motivo real, bloqueio e Inativar', async () => {
  const C = await mkStu('Caio Moraes');
  await openDelete(d, C); await d.fill('#del-form [name=confirm_name]', 'Caio Moraes');
  raw.prepare('INSERT INTO attendance (lesson_id, student_id) VALUES (?, ?)').run(LID, C);
  await d.click('#del-ok');
  await d.waitForSelector('#sheet .sheet-head h2:has-text("Exclusão não permitida")');
  assert.match(await d.textContent('#sheet'), /não pode ser excluído/); assert.match(await d.textContent('#del-blockers'), /Presenças registradas/);
  assert.equal(cnt('students', 'id = ?', C), 1); assert.equal(cnt('attendance', 'student_id = ?', C), 1);
  await d.click('#sheet [data-x=inactivate]'); await toast(d, /inativado/);
  assert.equal(one('SELECT status FROM students WHERE id = ?', C).status, 'inativo', 'inativado; histórico intacto');
});

await step('falha de rede: a mensagem fica na folha, nada é repetido; nova tentativa manual conclui', async () => {
  const E = await mkStu('Elisa Prado');
  await openDelete(d, E); await d.fill('#del-form [name=confirm_name]', 'Elisa Prado');
  await A.ctx.route('**/api/students/*', r => r.request().method() === 'DELETE' ? r.abort('failed') : r.fallback(), { times: 1 });
  await d.click('#del-ok');
  await d.waitForFunction(() => /Sem conexão/.test(document.querySelector('#del-err')?.textContent || ''));
  assert.equal(cnt('students', 'id = ?', E), 1); assert.equal(await d.isDisabled('#del-ok'), false, 'botão liberado para tentar de novo');
  await shot(d, 'falha-de-rede-desktop');
  await d.click('#del-ok'); await deleted(d); assert.equal(cnt('students', 'id = ?', E), 0);
});
await step('exclusão concorrente: outro administrador exclui o aluno; a tela informa, volta à lista e não repete o DELETE', async () => {
  const otherDeletes = async id => { const pv = (await api(admin2, 'GET', `/api/students/${id}/delete-preview`)).j; await api(admin2, 'DELETE', '/api/students/' + id, { preview_token: pv.preview_token }); };
  const audits = id => cnt('audit_log', "event = 'student_deleted' AND target_id = ?", id);
  const gone = async () => {
    await toast(d, /não existe mais/); await d.waitForFunction(() => location.hash === '#alunos');
    assert.ok(!(await d.evaluate(() => [...document.querySelectorAll('.toast')].some(t => /Aluno excluído/.test(t.textContent)))), 'não é mostrado como exclusão feita por esta pessoa');
    assert.equal(await d.locator('#sheet').count(), 0, 'a folha foi fechada');
  };
  // (a) sem registros auxiliares: o DELETE responde 404 direto
  const K1 = await mkStu('Karla Duarte');
  await openDelete(d, K1); await d.fill('#del-form [name=confirm_name]', 'Karla Duarte');
  await otherDeletes(K1);
  let d0 = dels; await d.click('#del-ok'); await gone();
  assert.equal(dels, d0 + 1, '(a) um único DELETE, sem repetição'); assert.equal(audits(K1), 1, '(a) só a exclusão do outro administrador na auditoria');
  await shot(d, 'exclusao-concorrente-desktop');
  // (b) com registros auxiliares: preview_stale, a prévia nova dá 404 e a ficha confirma que o aluno sumiu
  const K2 = await mkStu('Kleber Souto'); addCheckin(K2);
  await openDelete(d, K2); await d.fill('#del-form [name=confirm_name]', 'Kleber Souto');
  await otherDeletes(K2);
  d0 = dels; await d.click('#del-ok'); await gone();
  assert.equal(dels, d0 + 1, '(b) um único DELETE, sem repetição'); assert.equal(audits(K2), 1);
  // (c) excluído antes de abrir a prévia (ficha aberta e desatualizada)
  const K3 = await mkStu('Kiara Lopes');
  await openDados(d, K3); await otherDeletes(K3);
  d0 = dels; await d.click('[data-act=student-delete]'); await gone();
  assert.equal(dels, d0, '(c) nenhum DELETE');
  // (d) 404 que NÃO é aluno sumido (o aluno existe): erro na folha, sem sair, sem sucesso
  const K4 = await mkStu('Kauã Pires');
  await openDelete(d, K4); await d.fill('#del-form [name=confirm_name]', 'Kauã Pires');
  await A.ctx.route('**/api/students/*', r => r.request().method() === 'DELETE'
    ? r.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'Rota não encontrada.' }) }) : r.fallback(), { times: 1 });
  await d.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));   // toast de (c) ainda na tela
  await d.click('#del-ok');
  await d.waitForFunction(() => /Rota não encontrada/.test(document.querySelector('#del-err')?.textContent || ''));
  assert.equal(cnt('students', 'id = ?', K4), 1, '(d) o aluno continua'); assert.equal(await d.locator('#del-form').count(), 1, '(d) a folha continua aberta');
  assert.ok(!(await d.evaluate(() => [...document.querySelectorAll('.toast')].some(t => /não existe mais|Aluno excluído/.test(t.textContent)))), '(d) sem mensagem de aluno sumido nem de sucesso');
  await d.click('#sheet [data-x=no]');
});
await A.ctx.close();

// ================= permissão perdida (403) =================
const P = await context({ width: 1280, height: 800 }, admin2); cur = P.page;
await step('administrador rebaixado depois de abrir a prévia: 403 na folha, nada apagado', async () => {
  const F = await mkStu('Fabio Lins');
  await openDelete(P.page, F); await P.page.fill('#del-form [name=confirm_name]', 'Fabio Lins');
  raw.prepare("UPDATE staff SET role = 'professor' WHERE email = 'dois@x.test'").run();
  await P.page.click('#del-ok');
  await P.page.waitForFunction(() => /Apenas o administrador/.test(document.querySelector('#del-err')?.textContent || ''));
  assert.equal(cnt('students', 'id = ?', F), 1);
  raw.prepare("UPDATE staff SET role = 'admin' WHERE email = 'dois@x.test'").run();
});
await P.ctx.close();
const R = await context({ width: 390, height: 844 }, prof); cur = R.page;
await step('professor: sem o botão Excluir (como antes) e a prévia é recusada na API', async () => {
  const G = await mkStu('Gabi Nunes');
  await openDados(R.page, G);
  assert.equal(await R.page.locator('[data-act=student-delete]').count(), 0);
  const st = await R.page.evaluate(async id => (await fetch(`/api/students/${id}/delete-preview`, { headers: { 'x-tatame': '1' } })).status, G);
  assert.equal(st, 403);
});
await R.ctx.close();

// ================= administrador no celular =================
const M = await context({ width: 390, height: 844 }, admin); const m = M.page; cur = m;
await step('celular: aluno bloqueado desde o início mostra os motivos e oferece Inativar; folhas sem rolagem horizontal', async () => {
  const H = await mkStu('Heitor Bastos'); addCheckin(H, 'confirmed');
  await openDelete(m, H);
  assert.equal(await m.textContent('#sheet .sheet-head h2'), 'Exclusão não permitida');
  assert.match(await m.textContent('#del-blockers'), /Check-in confirmado/);
  assert.equal(await m.locator('#del-form').count(), 0, 'bloqueado: sem campo de confirmação');
  assert.ok(await noHScroll(m)); await shot(m, 'bloqueado-celular');
  const d0 = dels; await m.click('#sheet [data-x=no]'); assert.equal(dels, d0); assert.equal(cnt('students', 'id = ?', H), 1);
  const J = await mkStu('Joana Ribeiro'); addCheckin(J);
  await openDelete(m, J); assert.ok(await noHScroll(m)); await shot(m, 'previa-celular');
  await m.fill('#del-form [name=confirm_name]', 'Joana Ribeiro'); await shot(m, 'confirmacao-celular');
  const d1 = dels; await m.dblclick('#del-ok'); await deleted(m); assert.equal(cnt('students', 'id = ?', J), 0);
  await m.waitForTimeout(300); assert.equal(dels, d1 + 1, 'duplo toque: um único DELETE');
});
await M.ctx.close();

await step('nenhum erro de JavaScript', async () => { assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E EXCLUSÃO DE ALUNOS OK`);
