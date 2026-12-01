// E2E da Fase 2 no Chrome real: página pública de Aula Experimental (390px), Termo de Responsabilidade e PAR-Q no Portal (primeiro
// acesso do responsável, 390px), situação do termo na Ficha 360° e interruptor em Ajustes (1280px), e os atalhos de WhatsApp
// (convite, cobrança e resgate de aluno em risco). Dados pela API real; banco em memória.
// Uso: TATAME_CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe" node tests/e2e_fase2.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import assert from 'node:assert'; import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TATAME_CHROME ? 'playwright-core' : 'playwright');
const W = (await import('../web/_worker.js')).default;
const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const SHOTS = path.join(os.tmpdir(), 'tatame-shots-fase2'); fs.rmSync(SHOTS, { recursive: true, force: true }); fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';   // o Pages publica cada .html no endereço sem extensão
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  return fs.existsSync(f) && fs.statSync(f).isFile() && !f.endsWith('_worker.js') ? new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } }) : new Response('nf', { status: 404 });
} } };
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body ? JSON.stringify(body) : undefined }), env);
  const j = await r.json().catch(() => null); if (!r.ok && method !== 'GET') throw new Error(p + ' ' + r.status + ' ' + JSON.stringify(j));
  return { status: r.status, j, ck: r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
};

// ---------- cenário ----------
const adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: SETUP })).ck;
const SLUG = DB.raw.prepare('SELECT slug FROM academies LIMIT 1').get().slug;
const aluno = async (name, birth, extra = {}) => (await call(adm, 'POST', '/api/students', { name, birth_date: birth, start_date: addD(TODAY, -200), ...extra })).j.student.id;
const TEO = await aluno('Teo Menor', '2015-03-03'), LU = await aluno('Lu Menor', '2017-07-07'), BETO = await aluno('Beto Sumido', '1990-02-02', { phone: '(11) 98765-4321' }), CAIO = await aluno('Caio Devedor', '1992-03-03', { phone: '(21) 99111-2222' });
const CLS = (await call(adm, 'POST', '/api/classes', { name: 'Fundamentos Noite', weekday: 2, start_time: '19:00', end_time: '20:00' })).j.id;
DB.raw.exec("UPDATE classes SET created_at = '2024-01-01T00:00:00.000Z'");
await call(adm, 'POST', '/api/lessons', { class_id: CLS, date: addD(TODAY, -40), start_time: '19:00', end_time: '20:00', student_ids: [BETO], technique_ids: [] });   // Beto: sem treinar há 40 dias (em risco)
const fin = async (m, p, b) => (await call(adm, m, '/api/fin' + p, b)).j;
await fin('POST', '/charges', { student_id: CAIO, description: 'Mensalidade', due_date: addD(TODAY, -20), amount_cents: 22000 });
for (const sid of [TEO, LU]) { const r = await call(adm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'guardian', email: 'mae@p.test', student_id: sid, name: 'Mãe dos Dois' }); if (r.j.token) await call('', 'POST', '/api/invites/public/consume', { token: r.j.token, password: 'senha-da-mae-1', name: 'Mãe dos Dois' }); }
await call(adm, 'PUT', '/api/settings/terms', { required: true });

const browser = await chromium.launch(process.env.TATAME_CHROME ? { executablePath: process.env.TATAME_CHROME } : {});
const errors = [], external = [];
async function ctxFor(width, ck, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, serviceWorkers: 'block', ...(width < 500 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}), ...opts });
  if (ck) { const [k, v] = ck.split('='); await ctx.addCookies([{ name: k, value: v, domain: 'tatame.test', path: '/', httpOnly: true, secure: true, sameSite: 'Lax' }]); }
  await ctx.route('**/*', async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.host === 'wa.me') return route.fulfill({ status: 200, contentType: 'text/html', body: 'wa' });
    if (u.host !== 'tatame.test') { external.push(u.host); return route.fulfill({ status: 200, contentType: 'text/css', body: '' }); }
    const r = await W.fetch(new Request(req.url(), { method: req.method(), headers: await req.allHeaders(), body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postDataBuffer() }), env);
    const hd = {}; r.headers.forEach((v, k) => { hd[k] = v; }); const sc = r.headers.getSetCookie(); if (sc.length) hd['set-cookie'] = sc.join('\n');
    await route.fulfill({ status: r.status, headers: hd, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  return { ctx, page };
}
const noH = p => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const shot = (p, n) => p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: true, animations: 'disabled' });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); await browser.close(); process.exit(1); } };

// ================= página pública de Aula Experimental =================
await step('Aula Experimental (390px): página pública com a grade, validação no cliente, envio e o pedido no CRM; sem rolagem lateral', async () => {
  const { ctx, page: p } = await ctxFor(390);
  await p.goto(`https://tatame.test/${SLUG}/experimental`); await p.waitForSelector('#xp-form');
  assert.match(await p.textContent('h1'), /primeira aula/i); assert.match(await p.textContent('.xp-brand'), /Academia Leão/);
  assert.equal(await p.locator('select[name=class_id] option').count(), 2, 'sem preferência + a turma da grade'); assert.match(await p.textContent('select[name=class_id]'), /Terça · 19:00–20:00 · Fundamentos Noite/);
  const f = await p.evaluate(async () => { await document.fonts.ready; return { cy: document.fonts.check('300 20px "Cy Grotesk Grand"'), fam: getComputedStyle(document.querySelector('h1')).fontFamily, w: getComputedStyle(document.querySelector('h1')).fontWeight }; });
  assert.ok(f.cy && /Cy Grotesk Grand/.test(f.fam) && f.w === '300', 'título em Cy Grotesk Grand Light');
  assert.ok(await noH(p)); await shot(p, 'experimental-form');
  await p.click('#xp-form .xp-btn'); assert.match(await p.textContent('#xp-err'), /nome/i, 'nome vazio'); assert.equal(DB.raw.prepare('SELECT count(*) n FROM crm_leads').get().n, 0);
  await p.fill('[name=name]', 'Rodrigo Menezes'); await p.fill('[name=phone]', '123'); await p.click('#xp-form .xp-btn'); assert.match(await p.textContent('#xp-err'), /WhatsApp/i, 'WhatsApp curto');
  await p.fill('[name=phone]', '(11) 98123-4567'); await p.selectOption('[name=class_id]', { index: 1 }); await p.click('.xp-chip[data-goal="Competir"]'); assert.equal(await p.getAttribute('.xp-chip[data-goal="Competir"]', 'aria-pressed'), 'true');
  await p.click('#xp-form .xp-btn'); await p.waitForSelector('.xp-ok'); assert.match(await p.textContent('.xp-ok'), /Pedido enviado/); await shot(p, 'experimental-ok');
  const l = DB.raw.prepare('SELECT name, phone, source, source_detail, interest, status FROM crm_leads').get();
  assert.equal(l.name, 'Rodrigo Menezes'); assert.equal(l.source, 'site'); assert.match(l.source_detail, /Fundamentos Noite, terça 19:00/); assert.equal(l.interest, 'Competir'); assert.equal(l.status, 'aberto');
  assert.ok(await noH(p)); await ctx.close();
});
await step('Aula Experimental: slug desconhecido mostra "Página indisponível" (sem cadastro, sem erro de JavaScript)', async () => {
  const { ctx, page: p } = await ctxFor(390); await p.goto('https://tatame.test/nao-existe/experimental'); await p.waitForFunction(() => /indisponível/i.test(document.body.textContent));
  assert.equal(await p.locator('form').count(), 0); await ctx.close();
});

// ================= Termo de Responsabilidade e PAR-Q (Portal) =================
await step('Portal (390px): responsável entra e só vê o termo; valida, aceita pelos dois filhos e segue para o Portal; registro correto', async () => {
  const { ctx, page: p } = await ctxFor(390);
  await p.goto('https://tatame.test/aluno/'); await p.waitForSelector('#f-login [name=email]'); await p.fill('#f-login [name=email]', 'mae@p.test'); await p.fill('#f-login [name=password]', 'senha-da-mae-1'); await p.click('#f-login button[type=submit]');
  await p.waitForSelector('#tm-form'); assert.equal(await p.locator('.nav').count(), 0, 'nenhuma outra tela abre enquanto o termo está pendente');
  assert.match(await p.textContent('.tm-card'), /Termo de Responsabilidade/); assert.equal(await p.locator('.tm-q li').count(), 7); assert.equal(await p.locator('input[name=sid]:checked').count(), 2, 'os dois filhos pré-marcados');
  assert.match(await p.textContent('.tm-agree'), /responsável legal por Lu Menor, Teo Menor/);
  assert.ok(await noH(p)); await shot(p, 'termo');
  await p.click('#tm-go'); assert.match(await p.textContent('#tm-err'), /Responda Sim ou Não/);
  for (let i = 0; i < 7; i++) await p.check(`input[name=q${i}][value="${i === 4 ? 1 : 0}"]`, { force: true });
  await p.click('#tm-go'); assert.match(await p.textContent('#tm-err'), /descreva/i, '"Sim" exige observação');
  await p.fill('[name=notes]', 'Teo tem asma leve'); await p.click('#tm-go'); assert.match(await p.textContent('#tm-err'), /concorda/i);
  await p.check('input[name=agree]'); await p.click('#tm-go');
  await p.waitForSelector('.nav'); assert.equal(await p.locator('#tm-form').count(), 0, 'termo some depois do aceite');
  const rows = DB.raw.prepare('SELECT * FROM terms_acceptances ORDER BY accepted_name').all();
  assert.equal(rows.length, 2); for (const r of rows) { assert.equal(r.accepted_role, 'responsavel'); assert.equal(r.accepted_name, 'Mãe dos Dois'); assert.equal(r.health_status, 'com_restricao'); assert.equal(r.health_notes, 'Teo tem asma leve'); assert.equal(JSON.parse(r.parq_answers)[4], true); }
  assert.ok(await noH(p)); await ctx.close();
  const again = await ctxFor(390); await again.page.goto('https://tatame.test/aluno/'); await again.page.waitForSelector('#f-login [name=email]');
  await again.page.fill('#f-login [name=email]', 'mae@p.test'); await again.page.fill('#f-login [name=password]', 'senha-da-mae-1'); await again.page.click('#f-login button[type=submit]');
  await again.page.waitForSelector('.nav'); assert.equal(await again.page.locator('#tm-form').count(), 0, 'no próximo acesso não pede de novo'); await again.ctx.close();
});

// ================= Ficha 360°, Ajustes e WhatsApp (equipe) =================
await step('Ficha 360° (1280px): mostra quem aceitou o termo, quando, e a restrição de saúde; aluno sem aceite aparece Pendente', async () => {
  const { ctx, page: p } = await ctxFor(1280, adm);
  await p.goto(`https://tatame.test/#aluno/${TEO}`); await p.waitForSelector('#f360-terms'); await p.waitForFunction(() => !document.querySelector('#f360-terms .skeleton'));
  const t = await p.textContent('#f360-terms'); assert.match(t, /Aceito/); assert.match(t, /Mãe dos Dois \(responsável legal\)/); assert.match(t, /Com restrição de saúde/); assert.match(t, /Teo tem asma leve/);
  await p.goto(`https://tatame.test/#aluno/${CAIO}`); await p.waitForFunction(() => /Pendente/.test(document.querySelector('#f360-terms')?.textContent || '')); assert.match(await p.textContent('#f360-terms'), /exigido no primeiro acesso/);
  assert.ok(await noH(p)); await shot(p, 'ficha-termo'); await ctx.close();
});
await step('Ajustes: o administrador liga e desliga a exigência do termo (registrado no banco)', async () => {
  const { ctx, page: p } = await ctxFor(1280, adm);
  await p.goto('https://tatame.test/#ajustes'); await p.waitForSelector('#terms-required'); assert.ok(await p.isChecked('#terms-required'));
  await p.uncheck('#terms-required'); await p.waitForTimeout(500);
  assert.equal(DB.raw.prepare("SELECT value FROM settings WHERE key = 'portal_terms_required'").get().value, '0');
  await p.check('#terms-required'); await p.waitForTimeout(500); assert.equal(DB.raw.prepare("SELECT value FROM settings WHERE key = 'portal_terms_required'").get().value, '1'); await ctx.close();
});
await step('WhatsApp: link do convite pronto, cobrança do inadimplente e resgate do aluno em risco abrem wa.me com mensagem profissional', async () => {
  const { ctx, page: p } = await ctxFor(1280, adm);
  // convite: emitido pela tela e com o botão de WhatsApp (aluno com telefone cadastrado => número do aluno)
  await p.goto('https://tatame.test/#painel'); await p.waitForSelector('[data-act=cc-invite]'); await p.click('[data-act=cc-invite]'); await p.waitForSelector('#tk-inv-modal form');
  await p.selectOption('#tk-inv-modal [name=target_role]', 'student'); await p.selectOption('#tk-inv-modal [name=student_id]', BETO); await p.fill('#tk-inv-modal [name=email]', 'beto@p.test');
  await p.click('#tk-inv-modal button[type=submit]'); await p.waitForSelector('#tk-inv-wa');
  const wa = new URL(await p.getAttribute('#tk-inv-wa', 'href')); assert.equal(wa.host, 'wa.me'); assert.equal(wa.pathname, '/5511987654321', 'número do aluno com DDD e 55');
  const msg = wa.searchParams.get('text'); assert.match(msg, /Olá, Beto!/); assert.match(msg, /72 horas/); assert.match(msg, /https:\/\/tatame\.test\/.*token=/); assert.equal(await p.getAttribute('#tk-inv-wa', 'rel'), 'noopener noreferrer'); assert.equal(await p.getAttribute('#tk-inv-wa', 'target'), '_blank');
  await p.click('#tk-inv-modal [data-inv-close]');
  // cobrança: Financeiro > Inadimplência
  await p.goto('https://tatame.test/#financeiro/inadimplencia'); await p.waitForSelector('.fin-row [data-act=wa-open]');
  const url = await p.getAttribute('.fin-row [data-act=wa-open]', 'data-url'); const w2 = new URL(url); assert.equal(w2.pathname, '/5521991112222'); const m2 = w2.searchParams.get('text');
  assert.match(m2, /Olá, Caio!/); assert.match(m2, /R\$ 220,00/); assert.match(m2, /venceu em \d\d\/\d\d/); assert.match(m2, /Se já pagou, desconsidere/);
  const [pop] = await Promise.all([ctx.waitForEvent('page'), p.click('.fin-row [data-act=wa-open]')]); assert.equal(new URL(pop.url()).host, 'wa.me', 'abre o WhatsApp em outra aba'); await pop.close();
  assert.match(p.url(), /#financeiro\/inadimplencia/, 'a navegação da linha não aconteceu junto');
  // resgate: Acompanhamento > Retenção
  await p.goto('https://tatame.test/#acompanhamento/retencao'); await p.waitForSelector(`.crm-rt[data-id="${BETO}"] .wa-btn`);
  const w3 = new URL(await p.getAttribute(`.crm-rt[data-id="${BETO}"] .wa-btn`, 'href')); assert.equal(w3.pathname, '/5511987654321'); const m3 = w3.searchParams.get('text'); assert.match(m3, /Sentimos sua falta/); assert.match(m3, /já são 40 dias/);
  assert.ok(await noH(p)); await ctx.close();
});
await step('WhatsApp: menor de idade é tratado pelo responsável (mensagem fala do aluno) e número sem telefone abre o WhatsApp para escolher o contato', async () => {
  const { ctx, page: p } = await ctxFor(1280, adm); await p.goto('https://tatame.test/#painel'); await p.waitForSelector('.ex');
  const r = await p.evaluate(({ TEO, CAIO }) => ({ menor: TatameWA.forCharge(TEO, 'Teo Menor', 15000, '2026-01-10', true), semTel: TatameWA.forRescue(TEO, 'Teo Menor', 20), digitos: ['11987654321', '(11) 98765-4321', '+55 11 98765-4321', '5511987654321', '98765-4321', ''].map(TatameWA.waNumber), CAIO }), { TEO, CAIO });
  const m = new URL(r.menor); assert.equal(m.pathname, '/', 'sem telefone no cadastro: o WhatsApp abre para escolher o contato'); assert.match(m.searchParams.get('text'), /^Olá! Aqui é da .*mensalidade de Teo de R\$ 150,00, que venceu em 10\/01/s);
  assert.doesNotMatch(m.searchParams.get('text'), /Olá, Teo!/, 'a criança não é chamada pelo nome'); assert.match(new URL(r.semTel).searchParams.get('text'), /Sentimos falta de Teo nos treinos/);
  assert.deepEqual(r.digitos, ['5511987654321', '5511987654321', '5511987654321', '5511987654321', '', '']); await ctx.close();
});
await step('nenhuma requisição a outro domínio (além do wa.me interceptado) e nenhum erro de JavaScript', async () => { assert.deepEqual([...new Set(external)], []); assert.deepEqual(errors, []); });
await browser.close();
console.log(`\nprints em ${SHOTS}\n\nE2E FASE 2 OK`);
