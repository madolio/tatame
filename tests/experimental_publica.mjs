// Página pública de Aula Experimental (/<slug>/experimental): API sem login, isolamento entre academias, CRM, abuso e rota do worker.
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.error('FAIL', name, '\n', e); } };
const ASSETS = { fetch: async req => {
  const p = new URL(req.url).pathname;
  const checkoutFiles = { '/checkout.html': 'CHECKOUT-PAGE', '/checkout.css': 'CHECKOUT-CSS', '/checkout.js': 'CHECKOUT-JS' };
  return new Response(p === '/experimental' ? 'PAGE-EXPERIMENTAL' : checkoutFiles[p] || 'STATIC:' + p, { headers: { 'content-type': 'text/html' } });
} };
const mk = DB => async (ck, method, p, body, ip = '203.0.113.7') => {
  const r = await W.fetch(new Request('https://tatame.test' + p, { method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'x-tatame': '1' } : {}), ...(ck ? { cookie: ck } : {}), 'cf-connecting-ip': ip },
    body: body !== undefined ? JSON.stringify(body) : undefined }), { DB, ASSETS });
  const sc = r.headers.getSetCookie(); let j = null, txt = null; const c = r.clone(); try { j = await r.json(); } catch { txt = await c.text(); }
  return { status: r.status, body: j, text: txt, headers: c.headers, cookie: sc.map(x => x.split(';')[0]).join('; ') };
};
async function mundo() {
  const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql')); const call = mk(DB), code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const A = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.test', password: 'cordafina-71', setup_code: code })).cookie;
  const slugA = DB.raw.prepare('SELECT slug FROM academies ORDER BY created_at LIMIT 1').get().slug;
  const classA = (await call(A, 'POST', '/api/classes', { name: 'Fundamentos Leão', weekday: 2, start_time: '19:00', end_time: '20:00' })).body.id;
  const regB = await call('', 'POST', '/api/public/academies/register', { academy_name: 'Dojo do Norte', primary_modality: 'Jiu-Jitsu', name: 'Dona Norte', email: 'norte@x.test', password: 'outra-senha-99' });
  DB.raw.prepare("UPDATE academies SET plan_code = 'pro' WHERE id = ?").run(regB.body.academy.id);
  const B = regB.cookie, slugB = regB.body.academy.slug;
  const classB = (await call(B, 'POST', '/api/classes', { name: 'Noite Norte', weekday: 4, start_time: '20:00', end_time: '21:00' })).body.id;
  return { DB, call, A, B, slugA, slugB, classA, classB };
}
const leads = async (call, ck) => (await call(ck, 'GET', '/api/crm/leads')).body;
const ok = { name: 'Rodrigo Menezes', phone: '(11) 98123-4567', objective: 'Condicionamento' };

await step('1. GET público mostra só nome, modalidade e a grade da academia do slug (nada de aluno, professor ou contato)', async () => {
  const { call, slugA, slugB, classA } = await mundo();
  const a = await call('', 'GET', `/api/public/academies/${slugA}/experimental`);
  assert.equal(a.status, 200); assert.deepEqual(Object.keys(a.body).sort(), ['academy', 'classes']); assert.deepEqual(Object.keys(a.body.academy).sort(), ['modality', 'name', 'slug']);
  assert.equal(a.body.academy.name, 'Academia Leão'); assert.equal(a.body.classes.length, 1); assert.equal(a.body.classes[0].id, classA);
  assert.deepEqual(Object.keys(a.body.classes[0]).sort(), ['end_time', 'id', 'level', 'modality', 'name', 'start_time', 'weekday']);
  const b = await call('', 'GET', `/api/public/academies/${slugB}/experimental`); assert.equal(b.body.academy.name, 'Dojo do Norte'); assert.deepEqual(b.body.classes.map(c => c.name), ['Noite Norte'], 'a grade de uma academia não aparece na outra');
  assert.equal((await call('', 'GET', '/api/public/academies/nao-existe/experimental')).status, 404);
});

await step('2. o pedido cai no CRM (Interessados) da academia CERTA, com origem "site" e a turma; a outra academia não recebe', async () => {
  const { DB, call, A, B, slugB, classB } = await mundo();
  const r = await call('', 'POST', `/api/public/academies/${slugB}/experimental`, { ...ok, class_id: classB }); assert.equal(r.status, 201); assert.equal(r.body.ok, true);
  const lb = await leads(call, B); assert.equal(lb.items.length, 1); const l = lb.items[0];
  assert.equal(l.name, 'Rodrigo Menezes'); assert.equal(l.source, 'site'); assert.match(l.source_detail, /Aula experimental \(página pública\) · Noite Norte, quinta 20:00/); assert.equal(l.interest, 'Condicionamento'); assert.equal(l.status, 'aberto');
  assert.equal((await leads(call, A)).items.length, 0, 'a academia Leão não recebeu o pedido da Dojo do Norte');
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'crm_lead_public'").get().n, 1, 'auditado, sem ator (visitante)');
  assert.equal(DB.raw.prepare("SELECT actor_id FROM audit_log WHERE event = 'crm_lead_public'").get().actor_id, null);
});

await step('3. validações: nome curto, WhatsApp ausente ou curto, turma de outra academia ou inválida; nada é gravado', async () => {
  const { call, A, slugA, classB } = await mundo(); const url = `/api/public/academies/${slugA}/experimental`;
  for (const [b, why] of [[{ ...ok, name: 'A' }, 'nome curto'], [{ ...ok, phone: undefined }, 'sem WhatsApp'], [{ ...ok, phone: '12345' }, 'WhatsApp curto'], [{ ...ok, phone: '1'.repeat(20) }, 'WhatsApp longo'],
    [{ ...ok, class_id: classB }, 'turma de outra academia'], [{ ...ok, class_id: 'nao-uuid' }, 'turma inválida'], [{ ...ok, objective: 'x'.repeat(200) }, 'objetivo enorme']])
    assert.equal((await call('', 'POST', url, b)).status, 400, why);
  assert.equal((await leads(call, A)).items.length, 0);
});

await step('4. isca para robôs (campo "website") parece sucesso mas não grava; telefone repetido não duplica o interessado', async () => {
  const { call, A, slugA } = await mundo(); const url = `/api/public/academies/${slugA}/experimental`;
  assert.equal((await call('', 'POST', url, { ...ok, website: 'http://spam.example' })).status, 201); assert.equal((await leads(call, A)).items.length, 0);
  assert.equal((await call('', 'POST', url, ok)).status, 201); const again = await call('', 'POST', url, { ...ok, name: 'Rodrigo M.' }, '203.0.113.9');
  assert.equal(again.status, 201); assert.equal(again.body.repeated, true); assert.equal((await leads(call, A)).items.length, 1, 'mesmo telefone com interessado em aberto: não duplica');
});

await step('5. limite por rede: o 7º pedido em 15 min vem 429; outra rede continua passando; GET não é limitado', async () => {
  const { call, A, slugA } = await mundo(); const url = `/api/public/academies/${slugA}/experimental`;
  for (let i = 0; i < 6; i++) assert.equal((await call('', 'POST', url, { ...ok, name: 'Pessoa ' + i, phone: `(11) 9000${i}-000${i}` })).status, 201, 'pedido ' + i);
  assert.equal((await call('', 'POST', url, { ...ok, phone: '(11) 97777-6666' })).status, 429);
  assert.equal((await call('', 'POST', url, { ...ok, phone: '(11) 97777-6666' }, '198.51.100.20')).status, 201, 'outra rede');
  assert.equal((await call('', 'GET', url)).status, 200); assert.equal((await leads(call, A)).items.length, 7);
});

await step('6. academia cancelada ou com teste vencido deixa de receber pedidos (404), sem expor que existe', async () => {
  const { DB, call, slugA, slugB } = await mundo();
  DB.raw.exec("UPDATE academies SET subscription_status = 'canceled' WHERE slug = '" + slugA + "'");
  assert.equal((await call('', 'GET', `/api/public/academies/${slugA}/experimental`)).status, 404); assert.equal((await call('', 'POST', `/api/public/academies/${slugA}/experimental`, ok)).status, 404);
  DB.raw.exec("UPDATE academies SET subscription_status = 'trialing', trial_ends_at = '2020-01-01T00:00:00.000Z' WHERE slug = '" + slugB + "'");
  assert.equal((await call('', 'GET', `/api/public/academies/${slugB}/experimental`)).status, 404, 'teste de 7 dias vencido');
});

await step('7. a rota /<slug>/experimental serve a página; slugs reservados nunca viram academia nem interceptam rotas do app', async () => {
  const { DB, call, slugA } = await mundo();
  const p = await call('', 'GET', `/${slugA}/experimental`); assert.equal(p.status, 200); assert.equal(p.text, 'PAGE-EXPERIMENTAL'); assert.equal(p.headers.get('cache-control'), 'no-cache'); assert.match(p.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await call('', 'GET', `/${slugA}/experimental/`)).text, 'PAGE-EXPERIMENTAL');
  assert.equal((await call('', 'GET', '/aluno/experimental')).text, 'STATIC:/aluno/experimental', 'prefixo reservado: segue o caminho normal dos arquivos');
  assert.equal((await call('', 'POST', `/${slugA}/experimental`, {})).status, 200, 'POST na página não vira cadastro (cai no caminho normal)');
  const r = await call('', 'POST', '/api/public/academies/register', { academy_name: 'Aluno', primary_modality: 'Jiu-Jitsu', name: 'Dono Reservado', email: 'reservado@x.test', password: 'senha-reservada-9' });
  assert.equal(r.status, 201); assert.notEqual(r.body.academy.slug, 'aluno'); assert.match(r.body.academy.slug, /^aluno-/);
  assert.equal(DB.raw.prepare("SELECT count(*) n FROM academies WHERE slug = 'aluno'").get().n, 0);
});

await step('8. /checkout serve a página pública sem interceptar assets, API, /aluno ou /<slug>/experimental', async () => {
  const { call } = await mundo();
  const page = await call('', 'GET', '/checkout');
  assert.equal(page.status, 200);
  assert.equal(page.text, 'CHECKOUT-PAGE');
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await call('', 'GET', '/checkout/')).text, 'CHECKOUT-PAGE');
  assert.equal((await call('', 'GET', '/checkout.js')).text, 'CHECKOUT-JS');
  assert.equal((await call('', 'GET', '/checkout.css')).text, 'CHECKOUT-CSS');
  const fs = await import('node:fs/promises');
  const html = await fs.readFile(path.join(ROOT, 'web/checkout.html'), 'utf8');
  const script = await fs.readFile(path.join(ROOT, 'web/checkout.js'), 'utf8');
  assert.match(html, /checkout\.css/);
  assert.match(html, /checkout\.js/);
  for (const value of ['52823595880', '5511982322989', 'priceYearlyCents: 94800', 'priceYearlyCents: 171600', 'priceYearlyCents: 286800']) assert.ok(script.includes(value), `checkout inclui ${value}`);
  assert.equal((await call('', 'GET', '/api/health')).status, 200);
  assert.equal((await call('', 'GET', '/aluno/')).text, 'STATIC:/aluno/');
});

if (fails) { console.error(`\n${fails} FALHA(S)`); process.exit(1); }
console.log('\nAULA EXPERIMENTAL PÚBLICA OK');
