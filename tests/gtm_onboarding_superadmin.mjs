// Testes automatizados: Landing Page + Páginas Legais, Onboarding de 5 minutos e Painel Super-Admin.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import W from '../web/_worker.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = path.join(ROOT, 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const DB = makeD1();
DB.load(path.join(ROOT, 'db/schema.sql'));
DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));

const makeEnv = (extra = {}) => ({
  DB,
  ...extra,
  ASSETS: {
    fetch: async req => {
      const u = new URL(req.url);
      let f = path.join(WEB, u.pathname === '/' ? 'index.html' : u.pathname);
      if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      if (!fs.existsSync(f) || !fs.statSync(f).isFile() || f.endsWith('_worker.js')) return new Response('nf', { status: 404 });
      return new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'text/plain' } });
    }
  }
});

const env = makeEnv({ SUPERADMIN_HOSTS: 'tatame.test' });
const call = async (ck, method, p, body, customEnv = env, host = 'https://tatame.test') => {
  const r = await W.fetch(new Request(host + p, {
    method,
    headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
    body: body ? JSON.stringify(body) : undefined
  }), customEnv);
  const text = await r.text();
  let j = null;
  try { j = JSON.parse(text); } catch {}
  const ckOut = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  return { status: r.status, j, text, ck: ckOut, headers: r.headers };
};

// 1. Páginas públicas (200)
for (const [p, needle] of [
  ['/site', 'Plano Gratuito'],
  ['/privacidade', 'menores de idade'],
  ['/termos', 'Termos de Uso'],
  ['/suporte', 'exclusão']
]) {
  const r = await call('', 'GET', p);
  assert.equal(r.status, 200, `${p} deve responder 200`);
  assert.ok(r.text.toLowerCase().includes(needle.toLowerCase()), `${p} contém "${needle}"`);
  assert.ok(r.headers.get('content-security-policy'), `${p} tem CSP`);
}
console.log('ok   páginas públicas /site, /privacidade, /termos e /suporte (200 + conteúdo + CSP)');

// 2. Onboarding de 5 minutos: evolução automática
const reg1 = await call('', 'POST', '/api/public/academies/register', {
  academy_name: 'Academia Alpha',
  primary_modality: 'Jiu-Jitsu',
  name: 'Admin Alpha',
  email: 'alpha@tatame.test',
  password: 'Senha-Forte-Alpha-1'
});
assert.equal(reg1.status, 201, 'registro da Academia Alpha');
DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(reg1.j.academy.id);
const ckAlpha = reg1.ck;

let ob = await call(ckAlpha, 'GET', '/api/admin/onboarding');
assert.equal(ob.status, 200);
assert.equal(ob.j.show, true);
assert.equal(ob.j.done_count, 1, 'academia nova começa com 1/4 (dados da academia)');
assert.equal(ob.j.steps.find(s => s.key === 'academy').done, true);
assert.equal(ob.j.steps.find(s => s.key === 'class').done, false);

// Cria 1ª turma
const cls = await call(ckAlpha, 'POST', '/api/classes', { name: 'Adulto Noite', weekday: 1, start_time: '19:00', end_time: '20:30', modality: 'gi', level: 'todos' });
assert.equal(cls.status, 201);
ob = await call(ckAlpha, 'GET', '/api/admin/onboarding');
assert.equal(ob.j.done_count, 2, 'após criar 1ª turma -> 2/4');
assert.equal(ob.j.steps.find(s => s.key === 'class').done, true);

// Cadastra 1º aluno
const stu = await call(ckAlpha, 'POST', '/api/students', { name: 'João Silva', start_date: '2026-01-10' });
assert.equal(stu.status, 201);
ob = await call(ckAlpha, 'GET', '/api/admin/onboarding');
assert.equal(ob.j.done_count, 3, 'após cadastrar 1º aluno -> 3/4');
assert.equal(ob.j.steps.find(s => s.key === 'student').done, true);

// Copia link da Aula Experimental -> completa 4/4 e desaparece
const cp = await call(ckAlpha, 'POST', '/api/admin/onboarding/trial-copied', {});
assert.equal(cp.status, 200);
ob = await call(ckAlpha, 'GET', '/api/admin/onboarding');
assert.equal(ob.j.done_count, 4, 'após copiar link -> 4/4');
assert.equal(ob.j.completed, true);
assert.equal(ob.j.show, false, 'checklist desaparece ao concluir os 4 itens');

// Segunda academia: testar botão Dispensar e 403 para Professor
const reg2 = await call('', 'POST', '/api/public/academies/register', {
  academy_name: 'Academia Beta',
  primary_modality: 'Muay Thai',
  name: 'Admin Beta',
  email: 'beta@tatame.test',
  password: 'Senha-Forte-Beta-1'
});
assert.equal(reg2.status, 201);
DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(reg2.j.academy.id);
const ckBeta = reg2.ck;
const profCreate = await call(ckBeta, 'POST', '/api/staff', {
  name: 'Prof Beta', email: 'prof.beta@tatame.test', password: 'Senha-Prof-Beta-1', role: 'professor'
});
assert.equal(profCreate.status, 201);
const ckProf = (await call('', 'POST', '/api/login', { email: 'prof.beta@tatame.test', password: 'Senha-Prof-Beta-1' })).ck;
assert.equal((await call(ckProf, 'GET', '/api/admin/onboarding')).status, 403, 'professor não acessa onboarding admin');

const dis = await call(ckBeta, 'POST', '/api/admin/onboarding/dismiss', {});
assert.equal(dis.status, 200);
const obBeta = await call(ckBeta, 'GET', '/api/admin/onboarding');
assert.equal(obBeta.j.dismissed, true);
assert.equal(obBeta.j.show, false, 'checklist desaparece ao dispensar');
console.log('ok   onboarding de 5 minutos (evolução automática 1->4, conclusão, dispensar e 403 professor)');

// 3. Isolamento e segurança do Super-Admin
assert.equal((await call('', 'GET', '/api/superadmin/overview')).status, 401, '401 sem sessão');
assert.equal((await call(ckAlpha, 'GET', '/api/superadmin/overview')).status, 403, '403 para Admin comum');
assert.equal((await call(ckProf, 'GET', '/api/superadmin/overview')).status, 403, '403 para Professor');

// Cria conta do Super-Admin
const regSA = await call('', 'POST', '/api/public/academies/register', {
  academy_name: 'Tatame HQ',
  primary_modality: 'Jiu-Jitsu',
  name: 'Dono SaaS',
  email: 'dono@tatame.test',
  password: 'Senha-SuperAdmin-1'
});
assert.equal(regSA.status, 201);
const ckSA = regSA.ck;
const emailOnly = makeEnv({ SUPERADMIN_HOSTS: 'tatame.test', SUPERADMIN_EMAILS: 'dono@tatame.test' });
assert.equal((await call(ckSA, 'GET', '/api/superadmin/overview', null, emailOnly)).status, 403);
env.SUPERADMIN_STAFF_IDS = regSA.j.me.id;
assert.equal((await call(ckSA, 'GET', '/api/superadmin/overview', null, env, 'https://other.test')).status, 403);

const saOv = await call(ckSA, 'GET', '/api/superadmin/overview');
assert.equal(saOv.status, 200, '200 para Super-Admin autorizado por ID provisionado');
assert.ok(saOv.j.kpis.total_academies >= 3, 'lista múltiplas academias');
assert.equal(typeof saOv.j.kpis.ticket_medio_cents, 'number', 'overview devolve ticket_medio_cents');
const alphaRow = saOv.j.academies.find(a => a.name === 'Academia Alpha');
assert.ok(alphaRow && alphaRow.active_students >= 1 && alphaRow.active_staff >= 1, 'contagens reais de alunos ativos e equipe');
const betaRow = saOv.j.academies.find(a => a.name === 'Academia Beta');
assert.ok(betaRow, 'Academia Beta listada no Super-Admin');

// Detalhes da academia (equipe + auditoria) e bloqueio 403 para Admin comum
assert.equal((await call(ckAlpha, 'GET', `/api/superadmin/academies/${betaRow.id}`)).status, 403, 'detalhes bloqueados para Admin comum');
const saDet = await call(ckSA, 'GET', `/api/superadmin/academies/${betaRow.id}`);
assert.equal(saDet.status, 200, 'Super-Admin consulta detalhes da academia');
assert.ok(Array.isArray(saDet.j.staff) && saDet.j.staff.length >= 2, 'detalhes trazem equipe da academia');
assert.ok(Array.isArray(saDet.j.recent_audit), 'detalhes trazem auditoria recente');

// Configurações da plataforma (/api/superadmin/config)
assert.equal((await call(ckAlpha, 'GET', '/api/superadmin/config')).status, 403, 'config bloqueada para Admin comum');
const saCfgGet = await call(ckSA, 'GET', '/api/superadmin/config');
assert.equal(saCfgGet.status, 200);
assert.equal(saCfgGet.j.config.style.brand_name, 'Tatame');
const saCfgPut = await call(ckSA, 'PUT', '/api/superadmin/config', { section: 'offers', offers: { promo_banner: '20% OFF Anual' } });
assert.equal(saCfgPut.status, 200);
assert.equal(saCfgPut.j.config.offers.promo_banner, '20% OFF Anual');

// Ações de suporte + auditoria
const ext = await call(ckSA, 'POST', `/api/superadmin/academies/${betaRow.id}/action`, { action: 'extend_trial' });
assert.equal(ext.status, 200);
assert.equal(ext.j.academy.subscription_status, 'trialing');

const act = await call(ckSA, 'POST', `/api/superadmin/academies/${betaRow.id}/action`, { action: 'activate', plan_code: 'master' });
assert.equal(act.status, 200);
assert.equal(act.j.academy.subscription_status, 'active');
assert.equal(act.j.academy.plan_code, 'master');

const sus = await call(ckSA, 'POST', `/api/superadmin/academies/${betaRow.id}/action`, { action: 'suspend' });
assert.equal(sus.status, 200);
assert.equal(sus.j.academy.subscription_status, 'canceled');

const audits = DB.raw.prepare("SELECT event FROM audit_log WHERE academy_id = ? AND event LIKE 'superadmin_%'").all(betaRow.id).map(r => r.event);
assert.deepEqual(audits.sort(), ['superadmin_academy_viewed', 'superadmin_activate', 'superadmin_extend_trial', 'superadmin_suspend'], 'ações do Super-Admin registradas em auditoria');

// Sem SUPERADMIN_EMAILS em host não-local: bloqueado (403)
const envNoSa = makeEnv({});
assert.equal((await call(ckSA, 'GET', '/api/superadmin/overview', null, envNoSa, 'https://tatame.test')).status, 403, 'sem SUPERADMIN_EMAILS em produção/homolog -> 403');
console.log('ok   Super-Admin (401 anônimo, 403 Admin/Professor, 200 Super-Admin, ações + auditoria)');
// 4. Roteamento de domínios oficiais + Proxy reverso da LP (/lp e /lp/*)
const envLp = makeEnv({
  SUPERADMIN_STAFF_IDS: regSA.j.me.id,
  LP_FETCH: async u => {
    const p = new URL(u).pathname;
    if (p === '/') return new Response('<html><head><link rel="stylesheet" href="/assets/app.css"><img src="/telas/alunos.webp"></head><body>Tatame LP</body></html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (p === '/assets/app.css') return new Response('body{background:url(/telas/bg.webp)}', { status: 200, headers: { 'content-type': 'text/css' } });
    if (p === '/telas/alunos.webp') return new Response('WEBP', { status: 200, headers: { 'content-type': 'image/webp' } });
    return new Response('nf', { status: 404 });
  }
});
const rAdminHost = await call('', 'GET', '/', null, envLp, 'https://admin.madolio.com.br');
assert.equal(rAdminHost.status, 302);
assert.equal(rAdminHost.headers.get('location'), '/superadmin');
assert.equal(rAdminHost.headers.get('cache-control'), 'no-store');

const rLp = await call('', 'GET', '/lp', null, envLp, 'https://tatame.madolio.com.br');
assert.equal(rLp.status, 200, 'GET /lp retorna 200 (proxy reverso sem redirect 302)');
assert.ok(rLp.text.includes('href="/lp/assets/app.css"'), 'HTML reescreve /assets para /lp/assets');
assert.ok(rLp.text.includes('src="/lp/telas/alunos.webp"'), 'HTML reescreve /telas para /lp/telas');

const rLpCss = await call('', 'GET', '/lp/assets/app.css', null, envLp, 'https://tatame.madolio.com.br');
assert.equal(rLpCss.status, 200);
assert.ok(rLpCss.text.includes('url(/lp/telas/bg.webp)'), 'CSS reescreve url(/...) para url(/lp/...)');

const rLpImg = await call('', 'GET', '/telas/alunos.webp', null, envLp, 'https://tatame.madolio.com.br');
assert.equal(rLpImg.status, 200, 'assets dinâmicos em /telas/* encaminhados para a LP');

const rApp = await call('', 'GET', '/app', null, envLp, 'https://tatame.madolio.com.br');
assert.equal(rApp.status, 308);
assert.equal(rApp.headers.get('location'), '/');
const rAppRoot = await call('', 'GET', '/', null, envLp, 'https://tatame.madolio.com.br');
assert.equal(rAppRoot.status, 200);
console.log('ok   roteamento de domínios e proxy reverso da LP (/lp -> 200 + rewrite de assets, /app -> /, admin -> /superadmin)');
console.log('\nGTM + ONBOARDING + SUPERADMIN OK');
