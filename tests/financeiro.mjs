// FIN-01: módulo financeiro. Planos (histórico, aplicar valor às assinaturas), plano do aluno, geração de mensalidades e
// despesas fixas (idempotente, inclusive em corrida), cobrança avulsa (idempotente), pagamentos parciais e integrais, recibo,
// estorno, ajustes e cancelamento com motivo, consistência pagamento × cobrança × saldo (API e banco), inadimplência e
// regularização, despesas (pagar, estornar, cancelar), fluxo de caixa (saldo, projeção, CSV), painel, financeiro do aluno,
// exclusão segura bloqueada por histórico financeiro, permissões (só administrador), CSRF, 501 sem a migração e auditoria.
// Banco em memória (d1shim). Nenhum acesso remoto.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
function academy() {
  const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body, headers = {}) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* CSV */ }
    return { status: r.status, body: json, text, headers: r.headers, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  // Corrida de verdade: os batches esperam uns pelos outros (todas as leituras antes de qualquer escrita).
  const race = (n = 2) => {
    let waiting = 0, release; const gate = new Promise(r => { release = r; });
    const db = { ...DB, batch: async stmts => { if (++waiting >= n) release(); await Promise.race([gate, new Promise(r => setTimeout(r, 2000))]); return DB.batch(stmts); } };
    const e = { DB: db, ASSETS: env.ASSETS };
    return (ck, method, path, b) => W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: JSON.stringify(b) }), e)
      .then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
  };
  return { DB, raw: DB.raw, call, race };
}
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
const TODAY = TZP.format(new Date()), CUR = TODAY.slice(0, 7);
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const compAdd = (c, n) => { const t = +c.slice(0, 4) * 12 + +c.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const PREV2 = compAdd(CUR, -2), PREV1 = compAdd(CUR, -1), NEXT = compAdd(CUR, 1);

const A = academy(), { raw, call } = A;
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };
let rq = 0; const RID = () => `req-fin-${String(++rq).padStart(4, '0')}`;
// Invariante central: o pago de cada cobrança é exatamente a soma dos pagamentos não estornados, e nunca passa do total.
const overdueOf = sid => one(`SELECT coalesce(sum(amount_cents - discount_cents + surcharge_cents - paid_cents), 0) v FROM fin_charges WHERE student_id = ? AND cancelled_at IS NULL AND due_date < ?`, sid, TODAY).v;
const consistent = () => all(`SELECT c.id, c.paid_cents, c.amount_cents - c.discount_cents + c.surcharge_cents total,
  (SELECT coalesce(sum(amount_cents), 0) FROM fin_payments y WHERE y.charge_id = c.id AND y.reversed_at IS NULL) s FROM fin_charges c`)
  .every(r => r.paid_cents === r.s && r.paid_cents <= r.total && r.paid_cents >= 0);

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setup })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.com', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.com', password: 'senhaprof1' })).cookie;
const HEN = (await call(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10' })).body.student.id;
const LUCAS = (await call(admin, 'POST', '/api/students', { name: 'Lucas Pequeno', birth_date: '2016-06-01', start_date: '2024-01-10' })).body.student.id;
const ANA = (await call(admin, 'POST', '/api/students', { name: 'Ana Bolsista', birth_date: '2000-03-01', start_date: '2024-01-10' })).body.student.id;
const ATT0 = JSON.stringify(all('SELECT * FROM attendance')), LESS0 = one('SELECT count(*) n FROM lessons').n;

console.log('-- permissões --');
let r = await call(prof, 'GET', '/api/fin/overview');
ok(r.status === 403 && lastAudit('action_denied').d.acao === 'fin_admin', 'professor não acessa o financeiro (403 + action_denied fin_admin)');
ok((await call(prof, 'POST', '/api/fin/plans', { name: 'X', amount_cents: 100 })).status === 403, 'professor não cria plano (403)');
ok((await call('', 'GET', '/api/fin/overview')).status === 401, 'sem sessão: 401');
ok((await call(admin, 'POST', '/api/fin/plans', { name: 'Mensal', amount_cents: 1 }, { 'x-tatame': '' })).status === 403, 'escrita sem o cabeçalho do app (CSRF): 403');
ok(one('SELECT count(*) n FROM fin_plans').n === 0, 'nada gravado pelas tentativas negadas');

console.log('-- planos --');
r = await call(admin, 'POST', '/api/fin/plans', { name: 'Mensal Adulto', amount_cents: 20000, period: 'mensal', due_day: 10 });
const PM = r.body.plan.id;
ok(r.status === 201 && r.body.plan.amount_cents === 20000 && nAudit('fin_plan_saved') === 1, 'cria plano mensal (R$ 200,00), auditado');
ok((await call(admin, 'POST', '/api/fin/plans', { name: 'mensal adulto', amount_cents: 100 })).status === 409, 'nome repetido (sem diferenciar maiúsculas): 409');
ok((await call(admin, 'POST', '/api/fin/plans', { name: 'Ruim', amount_cents: -5 })).status === 400 && (await call(admin, 'POST', '/api/fin/plans', { name: 'Ruim', amount_cents: 100, period: 'semanal' })).status === 400
  && (await call(admin, 'POST', '/api/fin/plans', { name: 'Ruim', amount_cents: 100, due_day: 31 })).status === 400, 'valor negativo, periodicidade desconhecida e dia 31: 400');
const PT = (await call(admin, 'POST', '/api/fin/plans', { name: 'Trimestral Kids', amount_cents: 45000, period: 'trimestral', duration_months: 12, due_day: 5 })).body.plan.id;
const PB = (await call(admin, 'POST', '/api/fin/plans', { name: 'Bolsa', amount_cents: 0, period: 'mensal' })).body.plan.id;
ok((await call(admin, 'GET', '/api/fin/plans')).body.items.length === 3, 'lista de planos');

console.log('-- plano do aluno --');
r = await call(admin, 'POST', '/api/fin/subscriptions', { student_id: HEN, plan_id: PM, discount_cents: 2000, start_date: PREV2 + '-01' });
const SH = r.body.subscription.id;
ok(r.status === 201 && r.body.subscription.total_cents === 18000 && r.body.subscription.due_day === 10, 'associa plano ao aluno com desconto (R$ 180,00 por mês, vence dia 10)');
ok((await call(admin, 'POST', '/api/fin/subscriptions', { student_id: HEN, plan_id: PM })).status === 409, 'mesmo plano ativo duas vezes: 409');
ok((await call(admin, 'POST', '/api/fin/subscriptions', { student_id: LUCAS, plan_id: PM, discount_cents: 20001 })).status === 400 && !one('SELECT 1 x FROM fin_subscriptions WHERE student_id = ? AND plan_id = ?', LUCAS, PM), 'desconto maior que o valor: 400, nada gravado');
r = await call(admin, 'POST', '/api/fin/subscriptions', { student_id: LUCAS, plan_id: PT, start_date: PREV2 + '-15' });
const SL = r.body.subscription.id;
ok(r.status === 201 && r.body.subscription.end_date === addD(compAdd(PREV2, 12) + '-15', -1) && r.body.subscription.period === 'trimestral', 'plano com duração: término calculado (12 meses), periodicidade copiada');
await call(admin, 'POST', '/api/fin/subscriptions', { student_id: ANA, plan_id: PB, start_date: PREV2 + '-01' });
ok(one('SELECT count(*) n FROM fin_history WHERE entity = ?', 'assinatura').n === 3, 'histórico de cada associação');

console.log('-- geração de mensalidades (idempotente) --');
r = await call(admin, 'POST', '/api/fin/generate', { competence: PREV2, dry_run: true });
ok(r.status === 200 && r.body.charges.created === 2 && r.body.charges.exempt === 1 && one('SELECT count(*) n FROM fin_charges').n === 0, 'simulação: 2 a gerar (Henrique e Lucas), 1 isenta (bolsa), nada gravado');
r = await call(admin, 'POST', '/api/fin/generate', { competence: PREV2 });
ok(r.status === 201 && r.body.charges.created === 2 && r.body.charges.total_cents === 18000 + 45000 && lastAudit('fin_generated').d.cobrancas === 2, `gera ${PREV2}: 2 cobranças, R$ 630,00, auditado`);
r = await call(admin, 'POST', '/api/fin/generate', { competence: PREV2 });
ok(r.body.charges.created === 0 && r.body.charges.existing === 2 && one('SELECT count(*) n FROM fin_charges').n === 2, 'gerar o mesmo mês de novo não duplica (idempotente)');
r = await call(admin, 'POST', '/api/fin/generate', { competence: PREV1 });
ok(r.body.charges.created === 1 && !one('SELECT 1 x FROM fin_charges WHERE subscription_id = ? AND competence = ?', SL, PREV1), 'trimestral só cobra no mês do ciclo (mês seguinte: só o mensal)');
// Corrida: duas gerações do mês corrente ao mesmo tempo.
const go = A.race(2);
const [g1, g2] = await Promise.all([go(admin, 'POST', '/api/fin/generate', { competence: CUR }), go(admin, 'POST', '/api/fin/generate', { competence: CUR })]);
ok(g1.status === 201 && g2.status === 201 && g1.body.charges.created + g2.body.charges.created === 1 && one('SELECT count(*) n FROM fin_charges WHERE competence = ?', CUR).n === 1
  && one("SELECT count(*) n FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada' AND json_extract(detail, '$.competencia') = ?", CUR).n === 1,
  'duas gerações simultâneas: uma cobrança só, um histórico só');
ok((await call(admin, 'POST', '/api/fin/generate', { competence: compAdd(CUR, 5) })).status === 400 && (await call(admin, 'POST', '/api/fin/generate', { competence: '2026-13' })).status === 400,
  'competência longe demais ou inválida: 400');
const C1 = one('SELECT id FROM fin_charges WHERE subscription_id = ? AND competence = ?', SH, PREV2).id;   // vencida (dois meses atrás)
const C2 = one('SELECT id FROM fin_charges WHERE subscription_id = ? AND competence = ?', SH, PREV1).id;
const CL = one('SELECT id FROM fin_charges WHERE subscription_id = ? AND competence = ?', SL, PREV2).id;
r = await call(admin, 'GET', `/api/fin/charges/${C1}`);
ok(r.body.charge.status === 'vencida' && r.body.charge.days_late > 0 && r.body.charge.due_date === PREV2 + '-10' && r.body.charge.total_cents === 18000, 'cobrança gerada: vencimento no dia do plano, total com desconto, vencida');

console.log('-- cobrança avulsa --');
const rid = RID();
r = await call(admin, 'POST', '/api/fin/charges', { student_id: HEN, description: 'Taxa de exame de faixa', due_date: addD(TODAY, 10), amount_cents: 8000, request_id: rid });
const CA = r.body.charge.id;
ok(r.status === 201 && r.body.charge.kind === 'avulsa' && r.body.charge.status === 'aberta', 'cobrança avulsa criada (aberta)');
r = await call(admin, 'POST', '/api/fin/charges', { student_id: HEN, description: 'Taxa de exame de faixa', due_date: addD(TODAY, 10), amount_cents: 8000, request_id: rid });
ok(r.status === 200 && r.body.repeated && r.body.charge.id === CA && one("SELECT count(*) n FROM fin_charges WHERE kind = 'avulsa'").n === 1, 'mesmo pedido repetido (clique duplo): devolve a mesma cobrança');
ok((await call(admin, 'POST', '/api/fin/charges', { student_id: HEN, description: 'x', due_date: TODAY, amount_cents: 0 })).status === 400, 'valor zero: 400');

console.log('-- pagamentos --');
r = await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 5000, method: 'pix', paid_at: TODAY, request_id: RID() });
const PAY1 = r.body.payment.id;
ok(r.status === 201 && r.body.charge.paid_cents === 5000 && r.body.charge.open_cents === 13000 && r.body.charge.partial && r.body.payment.receipt_no === 1 && r.body.payment.late_days > 0,
  'pagamento parcial: saldo em aberto atualizado, recibo nº 1, atraso registrado');
ok((await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 13001, method: 'pix' })).status === 409, 'pagar mais que o saldo: 409');
ok((await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 100, method: 'cheque' })).status === 400
  && (await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 100 })).status === 400, 'forma de pagamento inválida ou ausente: 400');
ok((await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 100, method: 'pix', paid_at: addD(TODAY, 2) })).status === 400, 'pagamento com data no futuro: 400');
const prid = RID();
r = await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, method: 'dinheiro', request_id: prid });
ok(r.status === 201 && r.body.charge.status === 'paga' && r.body.payment.amount_cents === 13000 && r.body.payment.receipt_no === 2, 'sem valor: quita o saldo (R$ 130,00); cobrança paga; recibo nº 2');
r = await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, method: 'dinheiro', request_id: prid });
ok(r.status === 200 && r.body.repeated && one('SELECT count(*) n FROM fin_payments WHERE charge_id = ?', C1).n === 2, 'mesmo pagamento repetido: nada duplicado');
ok((await call(admin, 'POST', '/api/fin/payments', { charge_id: C1, amount_cents: 1, method: 'pix' })).status === 409, 'cobrança quitada não recebe mais pagamento: 409');
// Corrida: dois pagamentos integrais da mesma cobrança ao mesmo tempo.
const pay = A.race(2);
const [p1, p2] = await Promise.all([pay(admin, 'POST', '/api/fin/payments', { charge_id: C2, method: 'pix', request_id: RID() }), pay(admin, 'POST', '/api/fin/payments', { charge_id: C2, method: 'pix', request_id: RID() })]);
ok([p1.status, p2.status].sort().join() === '201,409' && one('SELECT paid_cents FROM fin_charges WHERE id = ?', C2).paid_cents === 18000 && consistent(), 'dois pagamentos integrais simultâneos: um entra, o outro 409; nunca paga além do devido');
r = await call(admin, 'GET', `/api/fin/payments/${PAY1}`);
ok(r.status === 200 && r.body.receipt.academy === 'Academia Leão' && r.body.receipt.number === 1 && r.body.payment.student.name === 'Henrique Prado', 'recibo: academia, número, aluno e valor');

console.log('-- estorno, ajuste e cancelamento --');
ok((await call(admin, 'POST', `/api/fin/payments/${PAY1}/reverse`, {})).status === 400, 'estorno sem motivo: 400');
r = await call(admin, 'POST', `/api/fin/payments/${PAY1}/reverse`, { reason: 'Pix devolvido pelo banco' });
ok(r.status === 200 && r.body.payment.reversed_at && r.body.charge.paid_cents === 13000 && r.body.charge.status === 'vencida' && consistent(), 'estorno: pagamento continua no histórico, cobrança volta a ter saldo');
ok((await call(admin, 'POST', `/api/fin/payments/${PAY1}/reverse`, { reason: 'de novo' })).status === 409, 'estornar de novo: 409');
ok((await call(admin, 'POST', `/api/fin/charges/${C1}/cancel`, { reason: 'Aluno pediu' })).status === 409, 'cancelar cobrança com pagamento ativo: 409');
r = await call(admin, 'PUT', `/api/fin/charges/${CA}`, { discount_cents: 1000, surcharge_cents: 500, reason: 'Combinado na secretaria' });
ok(r.status === 200 && r.body.charge.total_cents === 7500 && one("SELECT count(*) n FROM fin_history WHERE entity_id = ? AND action = 'ajustada'", CA).n === 1, 'ajuste: desconto e acréscimo com motivo, total recalculado, histórico');
ok((await call(admin, 'PUT', `/api/fin/charges/${CA}`, { discount_cents: 0 })).status === 400, 'ajuste sem motivo: 400');
await call(admin, 'POST', '/api/fin/payments', { charge_id: CA, amount_cents: 7000, method: 'cartao_debito' });
ok((await call(admin, 'PUT', `/api/fin/charges/${CA}`, { discount_cents: 7000, reason: 'Desconto grande' })).status === 409, 'ajuste que deixaria o total abaixo do já pago: 409');
r = await call(admin, 'POST', `/api/fin/charges/${CL}/cancel`, { reason: 'Matrícula cancelada no mês' });
ok(r.status === 200 && r.body.charge.status === 'cancelada' && r.body.charge.open_cents === 0, 'cancelar cobrança sem pagamento, com motivo');
ok((await call(admin, 'POST', '/api/fin/payments', { charge_id: CL, amount_cents: 100, method: 'pix' })).status === 409 && (await call(admin, 'PUT', `/api/fin/charges/${CL}`, { surcharge_cents: 1, reason: 'teste' })).status === 409,
  'cobrança cancelada: não recebe pagamento nem ajuste');

console.log('-- banco: imutabilidade e consistência --');
const tryRaw = sql => { try { raw.exec(sql); return null; } catch (e) { return e.message; } };
ok(/pagamento_imutavel/.test(tryRaw(`DELETE FROM fin_payments WHERE id = '${PAY1}'`)) && /pagamento_imutavel/.test(tryRaw(`UPDATE fin_payments SET amount_cents = 1 WHERE id = '${PAY1}'`)), 'banco: pagamento não se apaga nem se edita');
ok(/cobranca_imutavel/.test(tryRaw(`DELETE FROM fin_charges WHERE id = '${C1}'`)) && /cobranca_imutavel/.test(tryRaw(`UPDATE fin_charges SET amount_cents = 1 WHERE id = '${C1}'`)), 'banco: cobrança não se apaga e o valor original não muda');
ok(/CHECK/.test(tryRaw(`UPDATE fin_charges SET paid_cents = 999999 WHERE id = '${C1}'`)), 'banco: pago acima do total é recusado');
ok(/historico_imutavel/.test(tryRaw('DELETE FROM fin_history')), 'banco: histórico só de acréscimo');
ok(consistent(), 'pago de cada cobrança = soma dos pagamentos não estornados');

console.log('-- inadimplência --');
r = await call(admin, 'GET', '/api/fin/delinquency');
const hen = r.body.students.find(s => s.student.id === HEN);
ok(r.status === 200 && hen && hen.open_cents === overdueOf(HEN) && hen.open_cents === 5000 + (CUR + '-10' < TODAY ? 18000 : 0) && hen.max_days === Math.round((Date.parse(TODAY) - Date.parse(PREV2 + '-10')) / 864e5) && r.body.total_cents >= 5000, 'aluno inadimplente: valor em aberto e dias de atraso corretos');
ok(Object.values(r.body.buckets).reduce((a, b) => a + b.charges, 0) === r.body.charges.length && r.body.delinquency_pct > 0, 'faixas de atraso e taxa de inadimplência');
ok(r.body.regularizations.some(p => p.charge.id === C2 || p.charge.id === C1), 'regularizações: pagamentos feitos depois do vencimento');
ok((await call(admin, 'GET', '/api/fin/delinquency?q=Lucas')).body.students.every(s => s.student.name.startsWith('Lucas')), 'filtro por nome');

console.log('-- despesas --');
const CATS = (await call(admin, 'GET', '/api/fin/expense-categories')).body.items;
ok(CATS.length === 8 && CATS.some(c => c.name === 'Aluguel'), 'categorias padrão de despesa');
const ALUG = CATS.find(c => c.name === 'Aluguel').id, MAT = CATS.find(c => c.name.startsWith('Materiais')).id;
r = await call(admin, 'POST', '/api/fin/expenses', { description: 'Aluguel do galpão', category_id: ALUG, amount_cents: 300000, due_date: CUR + '-05', recurring: true, request_id: RID() });
const EA = r.body.expense.id, REC = r.body.recurrence_id;
ok(r.status === 201 && REC && r.body.expense.competence === CUR, 'despesa fixa: cria a recorrência e lança o mês');
r = await call(admin, 'POST', '/api/fin/generate', { competence: CUR });
ok(r.body.expenses.created === 0 && r.body.expenses.existing === 1, 'gerar o mês da despesa fixa já lançada: não duplica');
r = await call(admin, 'POST', '/api/fin/generate', { competence: NEXT });
ok(r.body.expenses.created === 1 && one('SELECT count(*) n FROM fin_expenses WHERE recurrence_id = ?', REC).n === 2, 'próximo mês: a despesa fixa é lançada uma vez');
r = await call(admin, 'POST', '/api/fin/expenses', { description: 'Tatames novos', category_id: MAT, amount_cents: 120000, due_date: TODAY, paid: true, paid_method: 'pix' });
const EM = r.body.expense.id;
ok(r.status === 201 && r.body.expense.status === 'paga', 'despesa avulsa já paga');
r = await call(admin, 'POST', `/api/fin/expenses/${EA}/pay`, { method: 'transferencia', paid_at: TODAY });
ok(r.status === 200 && r.body.expense.status === 'paga' && (await call(admin, 'POST', `/api/fin/expenses/${EA}/pay`, { method: 'pix' })).status === 409, 'pagar despesa; pagar de novo: 409');
ok((await call(admin, 'PUT', `/api/fin/expenses/${EA}`, { amount_cents: 1 })).status === 409, 'despesa paga não é editada');
r = await call(admin, 'POST', `/api/fin/expenses/${EM}/unpay`, { reason: 'Lançado em duplicidade no banco' });
ok(r.status === 200 && r.body.expense.status !== 'paga' && one("SELECT count(*) n FROM fin_history WHERE entity_id = ? AND action = 'pagamento_estornado'", EM).n === 1, 'estornar pagamento de despesa, com histórico');
r = await call(admin, 'POST', `/api/fin/expenses/${EM}/cancel`, { reason: 'Compra desistida' });
ok(r.status === 200 && r.body.expense.status === 'cancelada' && (await call(admin, 'POST', `/api/fin/expenses/${EM}/pay`, { method: 'pix' })).status === 409, 'cancelar despesa; cancelada não é paga');
r = await call(admin, 'GET', `/api/fin/expenses?from=${CUR}-01&to=${addD(NEXT + '-28', 3)}`);
ok(r.status === 200 && r.body.items.length === 3 && r.body.recurrences.length === 1 && r.body.totals.paid_cents === 300000, 'lista de despesas do período, totais e despesas fixas');
ok((await call(admin, 'PUT', `/api/fin/expense-recurrences/${REC}`, { amount_cents: 320000 })).status === 200 && one('SELECT amount_cents a FROM fin_expense_recurrences WHERE id = ?', REC).a === 320000, 'reajuste da despesa fixa');

console.log('-- painel e fluxo de caixa --');
const received = one(`SELECT coalesce(sum(amount_cents), 0) v FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ?`, CUR + '-01', CUR + '-31').v;
r = await call(admin, 'GET', '/api/fin/overview');
ok(r.status === 200 && r.body.received_cents === received && r.body.expenses_paid_cents === 300000 && r.body.result_cents === received - 300000, 'painel: recebido, despesas pagas e resultado do mês conferem com os lançamentos');
ok(r.body.overdue_cents === one(`SELECT sum(amount_cents - discount_cents + surcharge_cents - paid_cents) v FROM fin_charges WHERE cancelled_at IS NULL AND due_date < ? AND paid_cents < amount_cents - discount_cents + surcharge_cents`, TODAY).v
  && r.body.series.length === 12 && r.body.pending_generation.length === 2, 'painel: em atraso, evolução de 12 meses e lançamentos pendentes');
r = await call(admin, 'GET', `/api/fin/cashflow?from=${PREV2}&to=${compAdd(CUR, 2)}`);
const cf = r.body, last = cf.months[cf.months.length - 1];
ok(r.status === 200 && cf.months.length === 5 && last.balance_cents === cf.opening_cents + cf.months.reduce((a, x) => a + x.net_cents, 0), 'fluxo de caixa: saldo acumulado = saldo inicial + entradas − saídas');
ok(cf.months.find(x => x.month === NEXT).expected_out_cents === 300000 && cf.months.find(x => x.month === compAdd(CUR, 2)).estimated_in_cents > 0, 'projeção: despesas lançadas e estimativa pelos planos ativos ainda não gerados');
r = await call(admin, 'GET', `/api/fin/cashflow.csv?from=${PREV2}&to=${CUR}`);
ok(r.status === 200 && /^﻿?"Mês";"Entradas/.test(r.text) && r.text.split('\r\n').length === 4 && lastAudit('fin_exported').d.linhas === 3, 'relatório CSV do fluxo de caixa (exportação auditada)');
r = await call(admin, 'GET', `/api/fin/report?month=${CUR}`);
ok(r.status === 200 && r.body.received_cents === received && r.body.by_category.some(c => c.name === 'Aluguel'), 'relatório mensal: por forma de pagamento e por categoria');

console.log('-- financeiro do aluno e exclusão segura --');
r = await call(admin, 'GET', `/api/fin/students/${HEN}`);
ok(r.status === 200 && r.body.subscriptions.length === 1 && r.body.charges.length >= 3 && r.body.payments.some(p => p.reversed_at) && r.body.history.length > 0 && r.body.totals.overdue_cents === overdueOf(HEN),
  'ficha financeira: plano, cobranças, pagamentos (com estorno), histórico e totais');
r = await call(admin, 'PUT', `/api/fin/subscriptions/${SH}`, { discount_cents: 5000 });
ok(r.status === 400, 'mudar desconto do plano do aluno exige motivo');
r = await call(admin, 'PUT', `/api/fin/subscriptions/${SH}`, { discount_cents: 5000, reason: 'Desconto família' });
ok(r.status === 200 && r.body.subscription.total_cents === 15000 && one('SELECT amount_cents - discount_cents v FROM fin_charges WHERE id = ?', C1).v === 18000, 'novo desconto vale para as próximas cobranças; as já geradas não mudam');
r = await call(admin, 'PUT', `/api/fin/plans/${PM}`, { amount_cents: 22000, apply_to_active: true });
ok(r.status === 200 && r.body.updated_subscriptions === 1 && one('SELECT amount_cents a FROM fin_subscriptions WHERE id = ?', SH).a === 22000
  && one("SELECT count(*) n FROM fin_history WHERE entity = 'plano' AND entity_id = ? AND action = 'alterado'", PM).n === 1, 'reajuste do plano aplicado às assinaturas ativas, com histórico');
r = await call(admin, 'GET', `/api/fin/plans/${PM}/history`);
ok(r.body.items[0].detail.campos.amount_cents.join() === '20000,22000', 'histórico do plano: valor antes e depois');
r = await call(admin, 'POST', `/api/fin/subscriptions/${SL}/end`, { reason: 'Mudou de cidade' });
ok(r.status === 200 && r.body.subscription.status === 'encerrada' && (await call(admin, 'POST', `/api/fin/subscriptions/${SL}/end`, { reason: 'de novo' })).status === 409, 'encerrar plano do aluno (com motivo); encerrar de novo: 409');
r = await call(admin, 'GET', `/api/students/${HEN}/delete-preview`);
ok(r.status === 200 && r.body.blockers.some(b => b.code === 'financeiro'), 'exclusão segura: histórico financeiro aparece como bloqueio');
ok(JSON.stringify(all('SELECT * FROM attendance')) === ATT0 && one('SELECT count(*) n FROM lessons').n === LESS0, 'nenhuma presença ou aula criada ou alterada pelo financeiro');

console.log('-- anonimização da cópia --');
{ const db = loadSql(dumpSql(raw)); const trg0 = db.prepare("SELECT group_concat(name) g FROM (SELECT name FROM sqlite_schema WHERE type = 'trigger' AND name LIKE 'fin_%' ORDER BY name)").get().g;
  const { sensitive } = anonymize(db); const rep = leakReport(db, sensitive); if (rep.count) console.log('   vazamento:', JSON.stringify(rep));
  ok(rep.count === 0, 'cópia anonimizada sem vazamento');
  ok(db.prepare("SELECT count(*) n FROM fin_payments WHERE reverse_reason IS NOT NULL AND reverse_reason <> '[anonimizado]'").get().n === 0
    && db.prepare("SELECT count(*) n FROM fin_history WHERE json_extract(detail, '$.motivo') IS NOT NULL").get().n === 0
    && db.prepare("SELECT description d FROM fin_charges WHERE kind = 'avulsa'").get().d === '[anonimizado]', 'motivos, observações e descrições digitadas substituídos');
  ok(db.prepare('SELECT sum(paid_cents) s FROM fin_charges').get().s === one('SELECT sum(paid_cents) s FROM fin_charges').s
    && db.prepare('SELECT sum(amount_cents) s FROM fin_payments').get().s === one('SELECT sum(amount_cents) s FROM fin_payments').s, 'valores e saldos preservados');
  ok(db.prepare("SELECT group_concat(name) g FROM (SELECT name FROM sqlite_schema WHERE type = 'trigger' AND name LIKE 'fin_%' ORDER BY name)").get().g === trg0
    && (() => { try { db.exec('DELETE FROM fin_payments'); return false; } catch (e) { return /pagamento_imutavel/.test(e.message); } })(), 'gatilhos de imutabilidade recriados na cópia');
  db.close(); }

console.log('-- roteiro de fumaça do D1 de homologação (db/homologacao) --');
{ // O mesmo script que será rodado no D1 real: aqui, no SQLite local, sobre o schema.sql, e precisa terminar com ok = 1.
  const S = academy(), sql = readFileSync(P('../db/homologacao/financeiro_d1_smoke.sql'), 'utf8');
  // Instrução = linhas até a que termina em ponto e vírgula; comentários (-- ...) são descartados.
  const stmts = []; let cur = [];
  for (const line of sql.split(/\r?\n/)) { if (/^\s*--/.test(line)) continue; cur.push(line); if (/;\s*$/.test(line)) { stmts.push(cur.join('\n').trim()); cur = []; } }
  let row = null, err = null;
  try { for (const s of stmts) { if (/^select/i.test(s)) row = S.raw.prepare(s).get(); else S.raw.exec(s); } } catch (e) { err = e.message; }
  ok(!err && row && row.ok === 1 && row.c_idempotente === 1 && row.c_changes_condiciona_historico === 1 && row.c_gatilho_soma === 1 && row.c_gatilho_estorno === 1 && row.c_saldo_consistente === 1,
    'fumaça do D1: idempotência, changes() e gatilhos de pagamento/estorno' + (err ? ' (' + err + ')' : ''));
}

console.log('-- sem a migração 014 --');
const B = academy();
B.raw.exec(readFileSync(P('../db/rollbacks/014_financeiro.down.sql'), 'utf8'));
const s2 = generateCode(); B.raw.exec(buildSetupSql(s2));
const adm2 = (await B.call('', 'POST', '/api/setup', { academy_name: 'Outra', name: 'Admin', email: 'a@y.com', password: 'cordafina-72', setup_code: s2 })).cookie;
ok((await B.call(adm2, 'GET', '/api/fin/overview')).status === 501, 'sem as tabelas: 501');
const st2 = (await B.call(adm2, 'POST', '/api/students', { name: 'Aluno Novo', birth_date: '2000-01-01', start_date: '2024-01-10' })).body.student.id;
ok((await B.call(adm2, 'GET', `/api/students/${st2}/delete-preview`)).status === 200, 'sem as tabelas: a exclusão segura continua funcionando');

console.log('-- isolamento entre academias --');
const C = academy(); const s3 = generateCode(); C.raw.exec(buildSetupSql(s3));
const adm3 = (await C.call('', 'POST', '/api/setup', { academy_name: 'Terceira', name: 'Admin', email: 'b@y.com', password: 'cordafina-73', setup_code: s3 })).cookie;
r = await C.call(adm3, 'GET', '/api/fin/plans');
ok(r.status === 200 && r.body.items.length === 0 && (await C.call(adm3, 'GET', `/api/fin/charges/${C1}`)).status === 404 && (await C.call(admin, 'GET', '/api/fin/plans')).status === 401,
  'outra academia: não vê planos nem cobranças desta; a sessão de uma não vale na outra');

ok(consistent(), 'consistência final: pagamentos × cobranças × saldo');
console.log(fails ? `\n${fails} falha(s)` : '\nFINANCEIRO OK');
process.exitCode = fails ? 1 : 0;
