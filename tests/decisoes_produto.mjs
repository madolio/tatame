// Decisões de produto fechadas (1A, 2A, 3A), com o Worker real sobre D1 emulado:
//   1A: convite por código desativado (410); o link de 72h da EQUIPE abre a sessão da equipe (entrada e recuperação).
//   2A: inadimplência não bloqueia o check-in; a equipe vê só o FATO (fin_pending), sem valores; o Portal mostra o valor em atraso.
//   3A: recibo de menor sai no nome do responsável vinculado (com o aluno na referência); menor sem responsável e adulto: no próprio nome.
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const W = (await import('../web/_worker.js')).default;
const DB = makeD1(); DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url)));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const raw = DB.raw, one = (s, ...a) => raw.prepare(s).get(...a);
let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, '\n    ', String(e.message).split('\n').slice(0, 3).join(' | ')); } };
const call = async (ck, method, p, body) => {
  const r = await W.fetch(new Request('https://t.test' + p, { method, headers: { 'content-type': 'application/json', ...(method !== 'GET' ? { 'x-tatame': '1' } : {}), ...(ck ? { cookie: ck } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }), env);
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j, text: JSON.stringify(j), cookie: (r.headers.get('set-cookie') || '').split(';')[0], cookies: r.headers.getSetCookie() };
};
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => addD(TODAY, -Math.round(y * 365.25));

const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Decisões', name: 'Admin', email: 'admin@d.test', password: 'cordafina-71', setup_code: SETUP })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Prof Rafa', email: 'rafa@d.test', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@d.test', password: 'senhaprof1' })).cookie;
const mk = async (name, birth) => (await call(admin, 'POST', '/api/students', { name, birth_date: birth, start_date: addD(TODAY, -300) })).body.student.id;
const ADULTO = await mk('Ana Adulta', yearsAgo(30)), TEO = await mk('Teo Menor', yearsAgo(12)), LU = await mk('Lu Menor Sem Resp', yearsAgo(10)), BEA = await mk('Bea Em Dia', yearsAgo(25));
const issue = b => call(admin, 'POST', '/api/admin/invites', b);
const accept = (token, password = 'senha-boa-2026', name) => call('', 'POST', '/api/invites/public/consume', { token, password, ...(name ? { name } : {}) });

// ================= 1A =================
await step('1A: convite por código desativado: emissão e ativação respondem 410 e nada é criado', async () => {
  const a = await call(admin, 'POST', `/api/students/${ADULTO}/portal/invite`, { kind: 'student', email: 'ana@d.test' });
  const b = await call('', 'POST', '/api/portal/activate', { email: 'ana@d.test', code: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A', password: 'senha-boa-2026' });
  assert.equal(a.status, 410); assert.equal(b.status, 410); assert.match(a.body.error, /link/);
  assert.equal(one('SELECT count(*) n FROM portal_accounts').n, 0); assert.equal(one('SELECT count(*) n FROM portal_invites').n, 0);
});
await step('1A: link de entrada da equipe: o aceite cria o professor e já abre a sessão da equipe', async () => {
  const inv = (await issue({ kind: 'entry', target_role: 'professor', email: 'nova.prof@d.test', name: 'Nova Prof' })).body;
  const r = await accept(inv.token, 'senha-da-nova-1', 'Nova Prof');
  assert.equal(r.status, 200); assert.equal(r.body.session, true); assert.ok(/^tatame_sid=/.test(r.cookie), 'sem cookie de sessão da equipe');
  const me = await call(r.cookie, 'GET', '/api/me'); assert.equal(me.status, 200); assert.equal(me.body.me.role, 'professor'); assert.equal(me.body.me.email, 'nova.prof@d.test');
});
await step('1A: link de recuperação da equipe: derruba as sessões antigas e entra com a senha nova', async () => {
  const old = (await call('', 'POST', '/api/login', { email: 'rafa@d.test', password: 'senhaprof1' })).cookie;
  const inv = (await issue({ kind: 'recovery', target_role: 'professor', email: 'rafa@d.test' })).body;
  const r = await accept(inv.token, 'senhaprof-recuperada-9');
  assert.equal(r.status, 200); assert.ok(/^tatame_sid=/.test(r.cookie));
  assert.equal((await call(old, 'GET', '/api/me')).status, 401); assert.equal((await call(r.cookie, 'GET', '/api/me')).status, 200);
});
const prof2 = (await call('', 'POST', '/api/login', { email: 'rafa@d.test', password: 'senhaprof-recuperada-9' })).cookie;

// ================= cenário financeiro e portal =================
const fin = async (m, p, b) => { const r = await call(admin, m, '/api/fin' + p, b); assert.ok(r.status < 300, p + ' ' + r.status + ' ' + r.text); return r.body; };
const plan = (await fin('POST', '/plans', { name: 'Mensal', amount_cents: 15000, period: 'mensal', due_day: 5 })).plan;
for (const s of [ADULTO, TEO, LU, BEA]) await fin('POST', '/subscriptions', { student_id: s, plan_id: plan.id, start_date: addD(TODAY, -60) });
const chg = async (sid, due, d) => (await fin('POST', '/charges', { student_id: sid, description: d, due_date: due, amount_cents: 15000 })).charge;
const cAna = await chg(ADULTO, addD(TODAY, -10), 'Mensalidade atrasada da Ana');       // Ana: inadimplente
await chg(BEA, addD(TODAY, 10), 'Mensalidade da Bea a vencer');                         // Bea: em dia
const cTeo = await chg(TEO, addD(TODAY, -40), 'Mensalidade 10/2026'), cLu = await chg(LU, addD(TODAY, -40), 'Mensalidade 10/2026'), cAna2 = await chg(ADULTO, addD(TODAY, -40), 'Mensalidade 10/2026');
const pay = async c => (await fin('POST', '/payments', { charge_id: c.id, amount_cents: 15000, method: 'pix', paid_at: addD(TODAY, -35) })).payment;
const pTeo = await pay(cTeo), pLu = await pay(cLu), pAna = await pay(cAna2);
// portal: Ana (conta própria) e a Mãe do Teo (responsável); a Lu é menor e não tem responsável
const ana = await accept((await issue({ kind: 'entry', target_role: 'student', email: 'ana@d.test', student_id: ADULTO })).body.token);
const mae = await accept((await issue({ kind: 'entry', target_role: 'guardian', email: 'mae@d.test', student_id: TEO, name: 'Carla Responsável' })).body.token, 'senha-boa-2026', 'Carla Responsável');
await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: true });
const CLS = (await call(admin, 'POST', '/api/classes', { name: 'Turma Noite', weekday: new Date(TODAY + 'T12:00:00Z').getUTCDay(), start_time: '19:00', end_time: '20:00' })).body.id;
for (const s of [ADULTO, BEA]) await call(admin, 'POST', `/api/classes/${CLS}/enrollments`, { student_id: s });
const ins = raw.prepare("INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status) VALUES (?,?,?,?,?,?,?,?,'pending')");
ins.run(randomUUID(), ADULTO, TODAY, CLS, 'c:' + CLS, 'Turma Noite', '19:00', '20:00'); ins.run(randomUUID(), BEA, TODAY, CLS, 'c:' + CLS + ':b', 'Turma Noite', '19:00', '20:00');

// ================= 2A =================
await step('2A: fila de check-ins traz só o fato da pendência (true para a inadimplente, false para quem está em dia), sem valores', async () => {
  for (const ck of [admin, prof2]) {
    const r = await call(ck, 'GET', '/api/checkin/requests?date=' + TODAY); assert.equal(r.status, 200);
    const a = r.body.items.find(i => i.student_id === ADULTO), b = r.body.items.find(i => i.student_id === BEA);
    assert.equal(a.fin_pending, true); assert.equal(b.fin_pending, false);
    assert.ok(!/cents|valor|amount|overdue/i.test(r.text), 'algum valor financeiro vazou na fila de check-in');
  }
});
await step('2A: lista da turma (chamada / Modo Aula) traz o mesmo sinal, sem valores', async () => {
  const r = await call(prof2, 'GET', `/api/classes/${CLS}/enrollments`); assert.equal(r.status, 200);
  assert.equal(r.body.enrolled.find(e => e.student_id === ADULTO).fin_pending, true); assert.equal(r.body.enrolled.find(e => e.student_id === BEA).fin_pending, false);
  assert.ok(!/_cents|amount/i.test(r.text));
});
await step('2A: inadimplência NÃO bloqueia: o check-in da aluna inadimplente é confirmado e vira presença oficial', async () => {
  const req = (await call(prof2, 'GET', '/api/checkin/requests?date=' + TODAY)).body.items.find(i => i.student_id === ADULTO);
  const r = await call(prof2, 'POST', `/api/checkin/requests/${req.id}/confirm`, {}); assert.equal(r.status, 200, r.text);
  assert.equal(one('SELECT count(*) n FROM attendance WHERE student_id = ?', ADULTO).n, 1);
});
await step('2A: o professor continua sem acesso ao Financeiro (403) — vê só o alerta', async () => {
  for (const p of ['/api/fin/overview', '/api/fin/delinquency', `/api/fin/students/${ADULTO}`]) assert.equal((await call(prof2, 'GET', p)).status, 403, p);
});
await step('2A: o Portal mostra o valor em atraso (quando a academia liga as mensalidades)', async () => {
  const r = await call(ana.cookie, 'GET', `/api/portal/students/${ADULTO}/finance`); assert.equal(r.status, 200);
  assert.equal(r.body.summary.overdue_cents, 15000); assert.equal(r.body.summary.overdue_count, 1);
});

// ================= 3A =================
await step('3A: recibo de menor com responsável: no nome do responsável, citando o aluno (Portal e equipe)', async () => {
  const p = await call(mae.cookie, 'GET', `/api/portal/students/${TEO}/finance/receipts/${pTeo.id}`);
  assert.equal(p.status, 200); assert.equal(p.body.receipt.payer_name, 'Carla Responsável'); assert.equal(p.body.receipt.payer_role, 'responsavel'); assert.equal(p.body.receipt.student_name, 'Teo Menor');
  const s = await call(admin, 'GET', `/api/fin/payments/${pTeo.id}`);
  assert.equal(s.body.receipt.payer_name, 'Carla Responsável'); assert.equal(s.body.receipt.payer_role, 'responsavel'); assert.equal(s.body.receipt.student_name, 'Teo Menor');
});
await step('3A: menor sem responsável cadastrado: no nome do próprio aluno', async () => {
  const s = await call(admin, 'GET', `/api/fin/payments/${pLu.id}`);
  assert.equal(s.body.receipt.payer_name, 'Lu Menor Sem Resp'); assert.equal(s.body.receipt.payer_role, 'aluno');
});
await step('3A: maior de idade: no próprio nome (mesmo que exista conta de responsável vinculada)', async () => {
  await call(admin, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'guardian', email: 'mae@d.test', student_id: ADULTO });   // vincula a mesma responsável à adulta
  const s = await call(admin, 'GET', `/api/fin/payments/${pAna.id}`), p = await call(ana.cookie, 'GET', `/api/portal/students/${ADULTO}/finance/receipts/${pAna.id}`);
  assert.equal(s.body.receipt.payer_name, 'Ana Adulta'); assert.equal(s.body.receipt.payer_role, 'aluno'); assert.equal(p.body.receipt.payer_name, 'Ana Adulta');
});
await step('3A: a idade conta na DATA DO PAGAMENTO (quem pagou menor e já fez 18 continua com o recibo do responsável)', async () => {
  raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(addD(addD(TODAY, -35), -Math.round(17.99 * 365.25)), TEO);   // menor no dia do pagamento, adulto hoje
  const s = await call(admin, 'GET', `/api/fin/payments/${pTeo.id}`);
  assert.equal(s.body.receipt.payer_role, 'responsavel');
});

console.log(fails ? `\n${fails} falha(s)` : '\nDECISÕES DE PRODUTO (1A, 2A, 3A) OK');
process.exitCode = fails ? 1 : 0;
