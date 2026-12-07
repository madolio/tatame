// Mensalidades e recibos no Portal do Aluno e da Família (somente leitura), sobre os dados REAIS do Financeiro.
//  - desligado por padrão; só o administrador liga (auditado); sem as tabelas: indisponível;
//  - aluno vê só o que é dele; responsável vê cada filho separado; vínculo revogado some na hora; outra conta e inexistente = mesmo 404;
//  - projeção fechada: sem cobrança cancelada, sem pagamento estornado, sem campos internos (equipe, motivos, observações, ids técnicos);
//  - valores e situações batem com o Financeiro; recibo numerado só do próprio aluno e só de pagamento válido;
//  - nenhuma cobrança, pagamento ou saldo é criado ou alterado por consultar;
//  - isolamento entre academias (bancos separados). Banco em memória (d1shim); nada remoto.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
function academy() {
  const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* vazio */ }
    return { status: r.status, body: json, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  return { DB, raw: DB.raw, call };
}
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
const TODAY = TZP.format(new Date());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

const A = academy(), { raw, call } = A;
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const snap = () => JSON.stringify([raw.prepare('SELECT id, paid_cents, cancelled_at, updated_at FROM fin_charges ORDER BY id').all(), raw.prepare('SELECT id, reversed_at FROM fin_payments ORDER BY id').all(),
  raw.prepare('SELECT count(*) n FROM fin_history').get()]);

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setup })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.com', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.com', password: 'senhaprof1' })).cookie;
const mk = async (name, birth) => (await call(admin, 'POST', '/api/students', { name, birth_date: birth, start_date: '2024-01-10' })).body.student.id;
const ANA = await mk('Ana Adulta', '1995-05-05'), TEO = await mk('Teo Filho', '2015-03-03'), LU = await mk('Lu Filha', '2017-07-07'), BIA = await mk('Bia Outra', '1990-01-01');
const invite = async (sid, b) => (await call(admin, 'POST', `/api/students/${sid}/portal/invite`, b)).body.issued;
const activate = async (email, inv) => (await call('', 'POST', '/api/portal/activate', { email, code: inv.code, password: 'portal-seguro-2026' })).cookie;
const pAna = await activate('ana@p.test', await invite(ANA, { kind: 'student', email: 'ana@p.test' }));
await invite(TEO, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' });
const pMae = await activate('mae@p.test', await invite(LU, { kind: 'guardian', email: 'mae@p.test', name: 'Mãe dos Dois' }));
const pBia = await activate('bia@p.test', await invite(BIA, { kind: 'student', email: 'bia@p.test' }));

// Financeiro real: plano, assinatura, cobranças (aberta, vencida parcial, paga, cancelada), pagamentos (válido e estornado).
const fin = async (m, p, b) => { const r = await call(admin, m, '/api/fin' + p, b); if (r.status >= 300) throw new Error(m + ' /api/fin' + p + ' ' + r.status + ' ' + JSON.stringify(r.body)); return r.body; };
const plan = (await fin('POST', '/plans', { name: 'Mensal Adulto', amount_cents: 20000, period: 'mensal', due_day: 10 })).plan;
await fin('POST', '/subscriptions', { student_id: ANA, plan_id: plan.id, discount_cents: 2000, start_date: addD(TODAY, -60) });
const chg = async (sid, d, due, cents, extra = {}) => (await fin('POST', '/charges', { student_id: sid, description: d, due_date: due, amount_cents: cents, ...extra })).charge;
const cPaid = await chg(ANA, 'Mensalidade paga', addD(TODAY, -40), 18000);
const cPart = await chg(ANA, 'Mensalidade parcial vencida', addD(TODAY, -12), 18000);
const cNext = await chg(ANA, 'Mensalidade a vencer', addD(TODAY, 9), 18000);
const cCanc = await chg(ANA, 'Cobrança cancelada', addD(TODAY, -3), 5000);
const cRev = await chg(ANA, 'Cobrança com pagamento estornado', addD(TODAY, 2), 7000);
const pay = async (c, cents, method = 'pix', note = 'obs interna') => (await fin('POST', '/payments', { charge_id: c.id, amount_cents: cents, method, paid_at: TODAY, note })).payment;
const pFull = await pay(cPaid, 18000), pPart = await pay(cPart, 6000, 'dinheiro');
const pRev = await pay(cRev, 7000);
await fin('POST', `/payments/${pRev.id}/reverse`, { reason: 'Pix devolvido pelo banco' });
await fin('POST', `/charges/${cCanc.id}/cancel`, { reason: 'Lançada por engano' });
const cTeo = await chg(TEO, 'Mensalidade do Teo', addD(TODAY, -5), 15000);
const cLu = await chg(LU, 'Mensalidade da Lu', addD(TODAY, 4), 15000);
const pLu = await pay(cLu, 15000);
const cBia = await chg(BIA, 'Cobrança da Bia', addD(TODAY, 1), 9000);
const SNAP0 = snap();
const get = (ck, sid, sub = '') => call(ck, 'GET', `/api/portal/students/${sid}/finance${sub}`);

console.log('-- desligado por padrão --');
let r = await get(pAna, ANA);
ok(r.status === 501 && /Portal/.test(r.body.error), 'sem a academia ligar: 501 (nada de dinheiro no Portal por omissão)');
ok((await call(pAna, 'GET', '/api/portal/me')).body.finance === false, '/api/portal/me informa finance = false (o Portal nem pede as mensalidades, sem erro no console)');
ok((await get(pMae, TEO)).status === 501 && (await get(pAna, BIA)).status === 404, 'responsável também recebe 501; aluno alheio continua 404 (a propriedade vem antes)');
ok((await call(prof, 'GET', '/api/fin/portal-settings')).status === 403 && (await call(prof, 'PUT', '/api/fin/portal-settings', { enabled: true })).status === 403, 'professor não vê nem muda a visibilidade (403)');
ok((await call(admin, 'GET', '/api/fin/portal-settings')).body.enabled === false, 'administrador vê: desligada');
ok((await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: 'sim' })).status === 400, 'valor inválido: 400');
r = await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: true });
const aud = one("SELECT detail FROM audit_log WHERE event = 'fin_portal_visibility' ORDER BY id DESC LIMIT 1");
ok(r.status === 200 && r.body.enabled === true && aud && JSON.parse(aud.detail).ativo === true, 'administrador liga; a mudança é auditada (só o estado)');
await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: true });
ok(one("SELECT count(*) n FROM audit_log WHERE event = 'fin_portal_visibility'").n === 1, 'ligar de novo não grava evento repetido');

console.log('-- aluno adulto: o que é dele --');
r = await get(pAna, ANA);
const d = r.body;
ok(r.status === 200 && d.student.id === ANA && d.plans.length === 1 && d.plans[0].name === 'Mensal Adulto' && d.plans[0].total_cents === 18000 && d.plans[0].due_day === 10, 'plano ativo: nome, valor com desconto e vencimento');
const byDesc = x => d.charges.find(c => c.description === x);
ok(byDesc('Mensalidade paga').status === 'paga' && byDesc('Mensalidade paga').open_cents === 0, 'cobrança quitada: paga, sem saldo');
ok(byDesc('Mensalidade parcial vencida').status === 'vencida' && byDesc('Mensalidade parcial vencida').partial && byDesc('Mensalidade parcial vencida').paid_cents === 6000
  && byDesc('Mensalidade parcial vencida').open_cents === 12000 && byDesc('Mensalidade parcial vencida').days_late === 12, 'parcial vencida: valor pago, saldo e dias de atraso');
ok(byDesc('Mensalidade a vencer').status === 'aberta' && byDesc('Cobrança com pagamento estornado').status === 'aberta' && byDesc('Cobrança com pagamento estornado').paid_cents === 0, 'a vencer: aberta; pagamento estornado não conta como pago');
ok(!d.charges.some(c => c.description === 'Cobrança cancelada'), 'cobrança cancelada não aparece');
ok(d.summary.open_cents === 12000 + 18000 + 7000 && d.summary.overdue_cents === 12000 && d.summary.overdue_count === 1 && d.summary.next_due && d.summary.next_due.date === addD(TODAY, 2), 'resumo: em aberto, em atraso e próximo vencimento conferem com o Financeiro');
ok(d.payments.length === 2 && d.payments.every(p => p.receipt_no >= 1 && p.method_label) && !d.payments.some(p => p.id === pRev.id), 'pagamentos válidos com recibo; o estornado não aparece');
ok(d.payments[0].charge_description && d.payments.map(p => p.amount_cents).sort().join() === '18000,6000', 'valores dos pagamentos conferem');

console.log('-- projeção fechada (nada interno) --');
const txt = r.text;
ok(!/staff|reason|motivo|note|obs interna|request_id|external_ref|cancel|Pix devolvido|engano|created_by|updated_at|source|"history"|fin_/i.test(txt), 'a resposta não traz equipe, motivos, observações, ids técnicos nem histórico interno');
ok(Object.keys(d).sort().join() === 'charges,payments,pix,plans,student,summary,today', 'campos de primeiro nível exatamente os previstos');
ok(JSON.stringify(d.pix) === '{"available":false,"simulated":false}', 'sem TATAME_PIX_SANDBOX (produção): Pix indisponível, só o resumo disponível/simulação');
ok(Object.keys(d.charges[0]).sort().join() === 'amount_cents,competence,days_late,description,discount_cents,due_date,id,open_cents,paid_cents,partial,status,surcharge_cents,total_cents', 'campos da cobrança exatamente os previstos');

console.log('-- família: cada filho separado, vínculo respeitado --');
r = await get(pMae, TEO);
ok(r.status === 200 && r.body.student.name === 'Teo Filho' && r.body.charges.length === 1 && r.body.charges[0].description === 'Mensalidade do Teo' && r.body.summary.overdue_cents === 15000, 'responsável vê o Teo: só as cobranças do Teo');
r = await get(pMae, LU);
ok(r.status === 200 && r.body.charges.length === 1 && r.body.charges[0].status === 'paga' && r.body.payments.length === 1, 'responsável vê a Lu: só as da Lu, com o recibo dela');
ok(!(await get(pMae, TEO)).text.includes('Mensalidade da Lu') && !r.text.includes('Mensalidade do Teo'), 'um filho nunca mistura com o outro');
ok((await get(pMae, ANA)).status === 404 && (await get(pAna, TEO)).status === 404 && (await get(pAna, '00000000-0000-4000-8000-000000000000')).status === 404, 'aluno de outra conta e inexistente recebem o mesmo 404');
ok((await get(pMae, ANA)).text === (await get(pMae, '00000000-0000-4000-8000-000000000000')).text, 'o 404 de aluno alheio é idêntico ao de aluno inexistente (não revela que existe)');
ok((await get('', ANA)).status === 401 && (await call(admin, 'GET', `/api/portal/students/${ANA}/finance`)).status === 401, 'sem sessão do Portal: 401; a sessão da equipe não abre o Portal');

console.log('-- recibos --');
r = await get(pAna, ANA, `/receipts/${pFull.id}`);
ok(r.status === 200 && r.body.receipt.number === pFull.receipt_no && r.body.receipt.academy === 'Academia Leão' && r.body.receipt.student_name === 'Ana Adulta' && r.body.receipt.amount_cents === 18000
  && r.body.receipt.method_label === 'Pix' && r.body.receipt.charge.description === 'Mensalidade paga' && r.body.receipt.charge_open_cents === 0, 'recibo: número, academia, aluno, valor, forma e cobrança');
ok(Object.keys(r.body.receipt).sort().join() === 'academy,amount_cents,charge,charge_open_cents,issued_at,method_label,number,paid_at,payer_name,payer_role,simulated,student_name' && r.body.receipt.simulated === false && !/obs interna|staff|note/i.test(r.text), 'recibo sem equipe nem observação interna');
r = await get(pAna, ANA, `/receipts/${pPart.id}`);
ok(r.status === 200 && r.body.receipt.charge_open_cents === 12000, 'recibo de pagamento parcial informa o saldo que continua em aberto');
ok((await get(pAna, ANA, `/receipts/${pRev.id}`)).status === 404, 'recibo de pagamento estornado: 404');
ok((await get(pAna, ANA, `/receipts/${pLu.id}`)).status === 404 && (await get(pMae, LU, `/receipts/${pFull.id}`)).status === 404, 'recibo de outro aluno: 404 (mesmo da própria conta e do vizinho)');
ok((await get(pMae, ANA, `/receipts/${pFull.id}`)).status === 404 && (await get(pAna, ANA, '/receipts/nao-e-um-id')).status === 404, 'recibo por aluno alheio ou id inválido: 404');

console.log('-- vínculo revogado e conta revogada --');
const linkTeo = one("SELECT id FROM portal_links WHERE student_id = ? AND relation = 'guardian' AND revoked_at IS NULL", TEO).id;
await call(admin, 'POST', `/api/portal/links/${linkTeo}/revoke`, {});
ok((await get(pMae, TEO)).status === 404 && (await get(pMae, LU)).status === 200, 'vínculo do Teo revogado: some na hora; a Lu continua');

console.log('-- nada é alterado por consultar --');
ok(snap() === SNAP0, 'cobranças, pagamentos, saldos e histórico idênticos depois de todas as consultas');
ok((await call(pAna, 'POST', `/api/portal/students/${ANA}/finance`, {})).status >= 400 && (await call(pAna, 'PUT', `/api/portal/students/${ANA}/finance`, {})).status >= 400, 'o Portal não tem rota de escrita (POST e PUT recusados)');

console.log('-- desligar e módulo ausente --');
await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: false });
ok((await get(pAna, ANA)).status === 501, 'academia desliga: some do Portal na hora');
ok((await call(pAna, 'GET', '/api/portal/me')).body.finance === false, 'desligada de novo: finance = false em /api/portal/me');
await call(admin, 'PUT', '/api/fin/portal-settings', { enabled: true });
const B = academy(); B.raw.exec(readFileSync(P('../db/rollbacks/014_financeiro.down.sql'), 'utf8'));
const sB = generateCode(); B.raw.exec(buildSetupSql(sB));
const admB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Sem Financeiro', name: 'Admin', email: 'a@b.com', password: 'cordafina-72', setup_code: sB })).cookie;
const stB = (await B.call(admB, 'POST', '/api/students', { name: 'Aluno Beta', birth_date: '1990-01-01', start_date: '2024-01-10' })).body.student.id;
const pB = (await B.call('', 'POST', '/api/portal/activate', { email: 'beta@p.test', code: (await B.call(admB, 'POST', `/api/students/${stB}/portal/invite`, { kind: 'student', email: 'beta@p.test' })).body.issued.code, password: 'portal-seguro-2026' })).cookie;
ok((await B.call(pB, 'GET', `/api/portal/students/${stB}/finance`)).status === 501 && (await B.call(pB, 'GET', '/api/portal/me')).status === 200, 'sem as tabelas do Financeiro: 501 e o resto do Portal funciona');

console.log('-- isolamento entre academias --');
const C = academy(); const sC = generateCode(); C.raw.exec(buildSetupSql(sC));
const admC = (await C.call('', 'POST', '/api/setup', { academy_name: 'Outra Academia', name: 'Admin', email: 'a@c.com', password: 'cordafina-73', setup_code: sC })).cookie;
await C.call(admC, 'PUT', '/api/fin/portal-settings', { enabled: true });
ok((await C.call(pAna, 'GET', `/api/portal/students/${ANA}/finance`)).status === 401 && (await C.call(pAna, 'GET', `/api/portal/students/${ANA}/finance/receipts/${pFull.id}`)).status === 401,
  'a sessão do Portal de uma academia não vale na outra (cada academia tem o próprio banco)');

console.log('-- anonimização preserva a chave de visibilidade --');
{ const { dumpSql, loadSql } = await import('../tools/db/dump.mjs'); const { anonymize } = await import('../tools/db/anonymize.mjs');
  const db = loadSql(dumpSql(raw)); let err = null; try { anonymize(db); } catch (e) { err = e.message; }
  ok(!err, 'a cópia anonimizada aceita a configuração fin_portal_visible' + (err ? ' (' + err + ')' : '')); db.close(); }

console.log(fails ? `\n${fails} falha(s)` : '\nPORTAL FINANCEIRO OK');
process.exitCode = fails ? 1 : 0;
