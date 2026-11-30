// EST-01: produtos e estoque. Categorias, produtos e variações (duplicidade, campos opcionais, edição sem mexer no saldo),
// saldo inicial, entradas e saídas, saldo nunca negativo (API e banco), movimentações simultâneas, idempotência, ajustes com
// justificativa e saldo esperado, correção sem apagar nada, entrega a aluno e histórico na ficha (sem presença, aluno novo,
// Portal ou dinheiro), painel e filtros, permissões, CSRF, Portal, isolamento entre academias, integridade referencial,
// imutabilidade, rollback, anonimização e auditoria. Banco em memória (d1shim). Nenhum acesso remoto.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
function academy() {
  const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body, headers = {}) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) }), env);
    return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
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
const A = academy(), { raw, call } = A;
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };
const attSnap = () => JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));
let rq = 0; const RID = () => `req-teste-${String(++rq).padStart(4, '0')}`;

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setup })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.com', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.com', password: 'senhaprof1' })).cookie;
const RAFA = one("SELECT id FROM staff WHERE email = 'rafa@x.com'").id;
const HEN = (await call(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10', phone: '(11) 92222-0001' })).body.student.id;
const LUCAS = (await call(admin, 'POST', '/api/students', { name: 'Lucas Pequeno', birth_date: '2016-06-01', start_date: '2024-01-10' })).body.student.id;
await call(admin, 'POST', '/api/lessons', { date: '2024-02-01', start_time: '07:00', end_time: '08:00', student_ids: [HEN] });
const ATT0 = attSnap(), STU0 = one('SELECT count(*) n FROM students').n;
const qtyOf = id => one('SELECT qty FROM stock_variants WHERE id = ?', id).qty;
const MV = (ck, b) => call(ck, 'POST', '/api/stock/movements', { request_id: RID(), ...b });

console.log('-- categorias --');
let r = await call(admin, 'POST', '/api/stock/categories', { name: 'Quimonos' });
const CQ = r.body.category.id;
ok(r.status === 201 && nAudit('stock_category_created') === 1, 'administrador cria categoria própria (auditada)');
ok((await call(admin, 'POST', '/api/stock/categories', { name: 'quimonos' })).status === 409, 'categoria repetida (sem diferenciar maiúsculas): 409');
ok((await call(prof, 'POST', '/api/stock/categories', { name: 'Faixas' })).status === 403, 'professor não cria categoria (403)');
const CF = (await call(admin, 'POST', '/api/stock/categories', { name: 'Faixas' })).body.category.id;
r = await call(admin, 'PUT', `/api/stock/categories/${CF}`, { name: 'Faixas e graduação' });
ok(r.status === 200 && lastAudit('stock_category_updated').d.campos.join() === 'name', 'renomeia categoria');
ok((await call(prof, 'GET', '/api/stock/categories')).body.items.length === 2, 'professor consulta categorias');

console.log('-- produtos e variações --');
r = await call(admin, 'POST', '/api/stock/products', { name: 'Quimono Trançado', description: 'Algodão, branco', category_id: CQ,
  variants: [{ name: 'A1', size: 'A1', min_qty: 2, initial_qty: 5 }, { name: 'A2', size: 'A2', sku: 'QT-A2', min_qty: 3, initial_qty: 10 }, { name: 'A3', size: 'A3', min_qty: 1 }] });
const QT = r.body.product_id;
ok(r.status === 201 && lastAudit('stock_product_created').d.variacoes === 3 && lastAudit('stock_product_created').d.categoria === CQ, 'produto com 3 variações (auditado, sem nome no evento)');
let P1 = (await call(prof, 'GET', `/api/stock/products/${QT}`)).body;
const V = Object.fromEntries(P1.variants.map(v => [v.name, v]));
ok(P1.product.category.name === 'Quimonos' && P1.product.created_by === 'Admin Bia' && P1.product.created_at && P1.product.updated_at, 'detalhe: categoria, autor e datas');
ok(V.A1.qty === 5 && V.A2.qty === 10 && V.A3.qty === 0 && V.A3.status === 'zerado' && V.A1.status === 'ok' && V.A2.sku === 'QT-A2' && V.A1.color === null && V.A1.sku === null, 'saldo próprio por variação; campos opcionais vazios');
const si = all("SELECT * FROM stock_movements WHERE kind = 'saldo_inicial' ORDER BY quantity");
ok(si.length === 2 && si[0].qty_before === 0 && si[0].qty_after === 5 && si[1].qty_after === 10 && si.every(m => m.staff_id === one("SELECT id FROM staff WHERE email = 'admin@x.com'").id), 'saldo inicial vira movimentação (antes 0, depois N, quem registrou)');
r = await call(admin, 'POST', '/api/stock/products', { name: 'Garrafa Squeeze' });
const GA = r.body.product_id, GAV = (await call(admin, 'GET', `/api/stock/products/${GA}`)).body.variants;
ok(r.status === 201 && GAV.length === 1 && GAV[0].name === 'Único' && GAV[0].size === null, 'produto sem variações ganha uma variação "Único" (nada obrigatório sem sentido)');
ok((await call(admin, 'POST', '/api/stock/products', { name: 'quimono trançado' })).status === 409, 'produto com o mesmo nome: 409');
ok((await call(admin, 'POST', '/api/stock/products', { name: 'Camiseta', variants: [{ name: 'M' }, { name: 'm' }] })).status === 400, 'variações repetidas no cadastro: 400');
ok((await call(admin, 'POST', '/api/stock/products', { name: 'Camiseta', variants: [{ name: 'M', sku: 'QT-A2' }] })).status === 409, 'SKU já usado: 409');
ok((await call(admin, 'POST', `/api/stock/products/${QT}/variants`, { name: 'a2' })).status === 409, 'variação repetida no produto: 409');
ok((await call(admin, 'POST', '/api/stock/products', { name: 'X' })).status === 400 && (await call(admin, 'POST', '/api/stock/products', { name: 'Luva', category_id: '00000000-0000-4000-8000-000000000000' })).status === 400, 'validação: nome curto e categoria inexistente');
ok((await call(prof, 'POST', '/api/stock/products', { name: 'Luva Boxe' })).status === 403, 'professor não cadastra produto (403)');
r = await call(admin, 'POST', `/api/stock/products/${QT}/variants`, { name: 'A4', size: 'A4', min_qty: 1, initial_qty: 2 });
const A4 = r.body.variant;
ok(r.status === 201 && A4.qty === 2 && lastAudit('stock_variant_created').d.saldo_inicial === 2, 'nova variação com saldo inicial');
r = await call(admin, 'PUT', `/api/stock/variants/${V.A1.id}`, { name: 'A1', size: 'A1', color: 'Branco', min_qty: 4 });
ok(r.status === 200 && r.body.variant.color === 'Branco' && r.body.variant.qty === 5 && r.body.variant.status === 'ok' && lastAudit('stock_variant_updated').d.campos.join() === 'color,min_qty', 'editar variação (cor, mínimo) não mexe no saldo');
ok((await call(admin, 'PUT', `/api/stock/variants/${V.A1.id}`, { name: 'A1', qty: 999 })).status === 400 && qtyOf(V.A1.id) === 5, 'saldo não se edita direto (400)');
r = await call(admin, 'PUT', `/api/stock/products/${QT}`, { name: 'Quimono Trançado', description: 'Algodão, trançado leve', category_id: CQ });
ok(r.status === 200 && lastAudit('stock_product_updated').d.campos.join() === 'description', 'editar produto (auditado com os campos)');
const pl = (await call(prof, 'GET', '/api/stock/products')).body.items;
ok(pl.length === 2 && pl.find(p => p.id === QT).variants === 4 && pl.find(p => p.id === QT).total_qty === 17 && pl.find(p => p.id === QT).zero === 1, 'lista: variações, total e zerados');
ok((await call(prof, 'GET', '/api/stock/products?q=QT-A2')).body.items.map(p => p.id).join() === QT && (await call(prof, 'GET', `/api/stock/products?category=${CF}`)).body.items.length === 0, 'busca por SKU e filtro por categoria');

console.log('-- entradas e saídas --');
r = await MV(prof, { variant_id: V.A2.id, kind: 'compra', quantity: 5, note: 'Reposição de novembro' });
ok(r.status === 201 && r.body.movement.qty_before === 10 && r.body.movement.qty_after === 15 && r.body.movement.staff.id === RAFA && r.body.movement.direction === 'entrada' && qtyOf(V.A2.id) === 15, 'professor registra compra: saldo 10 → 15, quem registrou');
r = await MV(prof, { variant_id: V.A2.id, kind: 'uso_interno', quantity: 2 });
ok(r.status === 201 && r.body.movement.direction === 'saida' && qtyOf(V.A2.id) === 13, 'saída por uso interno');
ok((await MV(prof, { variant_id: V.A2.id, kind: 'devolucao', quantity: 1 })).status === 201 && (await MV(prof, { variant_id: V.A2.id, kind: 'perda', quantity: 1, note: 'Rasgou' })).status === 201 && qtyOf(V.A2.id) === 13, 'devolução e perda');
for (const [b, why] of [[{ kind: 'compra', quantity: 0 }, 'quantidade zero'], [{ kind: 'compra', quantity: -3 }, 'quantidade negativa'], [{ kind: 'compra', quantity: 1.5 }, 'fracionada'],
  [{ kind: 'venda', quantity: 1 }, 'motivo inexistente'], [{ kind: 'saldo_inicial', quantity: 1 }, 'saldo inicial avulso'], [{ kind: 'compra', quantity: 1, student_id: HEN }, 'aluno fora de entrega'],
  [{ kind: 'entrega', quantity: 1 }, 'entrega sem aluno']]) ok((await MV(prof, { variant_id: V.A2.id, ...b })).status === 400, `recusa: ${why} (400)`);
ok((await call(prof, 'POST', '/api/stock/movements', { variant_id: V.A2.id, kind: 'compra', quantity: 1 })).status === 400, 'sem request_id: 400');

console.log('-- saldo nunca negativo --');
const n0 = one('SELECT count(*) n FROM stock_movements').n;
r = await MV(prof, { variant_id: V.A1.id, kind: 'perda', quantity: 6 });
ok(r.status === 409 && /Saldo insuficiente: há 5/.test(r.body.error) && qtyOf(V.A1.id) === 5 && one('SELECT count(*) n FROM stock_movements').n === n0, 'saída maior que o saldo: 409, nada gravado');
ok((await MV(prof, { variant_id: V.A1.id, kind: 'perda', quantity: 5, note: 'Mofo' })).status === 201 && qtyOf(V.A1.id) === 0, 'pode zerar');
let threw = false; try { raw.prepare('UPDATE stock_variants SET qty = -1 WHERE id = ?').run(V.A1.id); } catch { threw = true; }
ok(threw, 'o banco também recusa saldo negativo (CHECK)');

console.log('-- simultâneas --');
await MV(admin, { variant_id: V.A3.id, kind: 'compra', quantity: 3 });
const rc = A.race(2);
const both = await Promise.all([rc(prof, 'POST', '/api/stock/movements', { request_id: RID(), variant_id: V.A3.id, kind: 'uso_interno', quantity: 2 }),
  rc(admin, 'POST', '/api/stock/movements', { request_id: RID(), variant_id: V.A3.id, kind: 'uso_interno', quantity: 2 })]);
ok(both.map(x => x.status).sort().join() === '201,409' && qtyOf(V.A3.id) === 1 && both.some(x => /Saldo insuficiente: há 1/.test(x.body.error || '')), 'duas saídas de 2 com saldo 3 ao mesmo tempo: uma entra, a outra é barrada no batch; saldo 1');
const rc2 = A.race(3);
const three = await Promise.all([1, 2, 3].map(() => rc2(prof, 'POST', '/api/stock/movements', { request_id: RID(), variant_id: V.A2.id, kind: 'compra', quantity: 4 })));
const hist = all('SELECT qty_before, qty_after FROM stock_movements WHERE variant_id = ? ORDER BY rowid', V.A2.id);
ok(three.every(x => x.status === 201) && qtyOf(V.A2.id) === 25 && hist.every((h, i) => i === 0 || h.qty_before === hist[i - 1].qty_after), 'três entradas simultâneas: todas somam (13 + 12 = 25) e a cadeia antes/depois fecha');

console.log('-- idempotência --');
const rid = RID(), body = { request_id: rid, variant_id: V.A2.id, kind: 'uso_interno', quantity: 1 };
const r1 = await call(prof, 'POST', '/api/stock/movements', body), r2 = await call(prof, 'POST', '/api/stock/movements', body);
ok(r1.status === 201 && r2.status === 200 && r2.body.replay && r2.body.movement.id === r1.body.movement.id && qtyOf(V.A2.id) === 24, 'mesma requisição repetida: devolve a mesma movimentação, saldo baixa uma vez só');
ok((await call(prof, 'POST', '/api/stock/movements', { ...body, quantity: 2 })).status === 409 && (await call(admin, 'POST', '/api/stock/movements', body)).status === 409, 'mesmo request_id com outro conteúdo ou outra pessoa: 409');
const rd = A.race(2), rid2 = RID(), b2 = { request_id: rid2, variant_id: V.A2.id, kind: 'uso_interno', quantity: 1 };
const dup = await Promise.all([rd(prof, 'POST', '/api/stock/movements', b2), rd(prof, 'POST', '/api/stock/movements', b2)]);
ok(dup.map(x => x.status).sort().join() === '200,201' && qtyOf(V.A2.id) === 23 && one('SELECT count(*) n FROM stock_movements WHERE request_id = ?', rid2).n === 1, 'a mesma requisição duas vezes ao mesmo tempo: uma grava, a outra recebe a mesma (índice único)');

console.log('-- ajustes --');
ok((await MV(prof, { variant_id: V.A2.id, kind: 'ajuste_saida', quantity: 1, note: 'contagem' })).status === 403 && lastAudit('action_denied').d.acao === 'stock_adjust', 'professor não ajusta (403, action_denied)');
ok((await MV(admin, { variant_id: V.A2.id, kind: 'ajuste_saida', quantity: 1 })).status === 400, 'ajuste sem justificativa: 400');
r = await MV(admin, { variant_id: V.A2.id, kind: 'ajuste_saida', quantity: 3, note: 'Contagem física: 20', expected_qty: 23 });
ok(r.status === 201 && r.body.movement.qty_before === 23 && r.body.movement.qty_after === 20 && qtyOf(V.A2.id) === 20, 'ajuste registra saldo anterior (23) e posterior (20)');
ok(lastAudit('stock_adjusted').d.motivo === 'ajuste_saida' && lastAudit('stock_adjusted').d.quantidade === 3 && !/Contagem/.test(lastAudit('stock_adjusted').detail), 'ajuste auditado (sem a observação)');
r = await MV(admin, { variant_id: V.A2.id, kind: 'ajuste_entrada', quantity: 1, note: 'Achado', expected_qty: 19 });
ok(r.status === 409 && /agora é 20/.test(r.body.error) && qtyOf(V.A2.id) === 20, 'ajuste com saldo esperado diferente do atual: 409 (alguém mexeu antes)');

console.log('-- correção sem apagar --');
const wrong = (await MV(prof, { variant_id: A4.id, kind: 'compra', quantity: 20, note: 'Digitei 20, eram 2' })).body.movement;
ok(qtyOf(A4.id) === 22, 'compra lançada errada');
ok((await call(prof, 'POST', `/api/stock/movements/${wrong.id}/correct`, { request_id: RID(), note: 'lançado errado' })).status === 403, 'professor não corrige (403)');
ok((await call(admin, 'POST', `/api/stock/movements/${wrong.id}/correct`, { request_id: RID() })).status === 400, 'correção sem motivo: 400');
r = await call(admin, 'POST', `/api/stock/movements/${wrong.id}/correct`, { request_id: RID(), note: 'Quantidade digitada errada' });
ok(r.status === 201 && r.body.movement.kind === 'correcao' && r.body.movement.direction === 'saida' && r.body.movement.quantity === 20 && r.body.movement.corrects.id === wrong.id && qtyOf(A4.id) === 2, 'correção: saída de 20 apontando para a compra; saldo volta a 2');
ok(one('SELECT count(*) n FROM stock_movements WHERE id = ?', wrong.id).n === 1 && lastAudit('stock_adjusted').d.corrige === wrong.id, 'a original continua no histórico; correção auditada');
ok((await call(admin, 'POST', `/api/stock/movements/${wrong.id}/correct`, { request_id: RID(), note: 'de novo' })).status === 409, 'corrigir duas vezes: 409');
ok((await call(admin, 'POST', `/api/stock/movements/${r.body.movement.id}/correct`, { request_id: RID(), note: 'x de novo' })).status === 409, 'correção não se corrige: 409');
const gl = (await call(prof, 'GET', `/api/stock/movements?variant=${A4.id}`)).body.items;
ok(gl.find(x => x.id === wrong.id).corrected_by === r.body.movement.id && !gl.find(x => x.id === wrong.id).can_correct, 'histórico mostra que foi corrigida');
threw = false; try { raw.prepare('DELETE FROM stock_movements WHERE id = ?').run(wrong.id); } catch { threw = true; }
let threw2 = false; try { raw.prepare('UPDATE stock_movements SET quantity = 2 WHERE id = ?').run(wrong.id); } catch { threw2 = true; }
ok(threw && threw2, 'o banco não deixa apagar nem alterar movimentação (gatilhos)');

console.log('-- entrega a aluno --');
const pa0 = one('SELECT count(*) n FROM portal_accounts').n, pi0 = one('SELECT count(*) n FROM portal_invites').n;
r = await MV(prof, { variant_id: V.A2.id, kind: 'entrega', quantity: 1, student_id: LUCAS, note: 'Primeiro quimono' });
const DEL = r.body.movement;
ok(r.status === 201 && DEL.student.id === LUCAS && DEL.student.name === 'Lucas Pequeno' && DEL.staff.id === RAFA && qtyOf(V.A2.id) === 19, 'entrega: aluno, quem entregou, baixa no estoque');
ok((await MV(prof, { variant_id: V.A2.id, kind: 'entrega', quantity: 1, student_id: '00000000-0000-4000-8000-000000000000' })).status === 404 && qtyOf(V.A2.id) === 19, 'aluno inexistente: 404, nada baixado');
ok((await MV(prof, { variant_id: V.A3.id, kind: 'entrega', quantity: 5, student_id: HEN })).status === 409, 'entrega sem saldo: 409');
await MV(prof, { variant_id: GAV[0].id, kind: 'compra', quantity: 3 });
await MV(prof, { variant_id: GAV[0].id, kind: 'entrega', quantity: 1, student_id: HEN });
const corr = (await call(admin, 'POST', `/api/stock/movements/${DEL.id}/correct`, { request_id: RID(), note: 'Tamanho errado, devolvido' })).body.movement;
ok(corr.student.id === LUCAS && corr.direction === 'entrada' && qtyOf(V.A2.id) === 20, 'correção da entrega devolve ao estoque e fica no histórico do aluno');
r = await call(prof, 'GET', `/api/students/${LUCAS}/materials`);
ok(r.status === 200 && r.body.items.length === 2 && r.body.items.every(i => i.student.id === LUCAS) && r.body.items.find(i => i.id === DEL.id).corrected_by === corr.id, 'ficha do aluno: materiais recebidos e a correção');
ok((await call(prof, 'GET', `/api/students/${HEN}/materials`)).body.items.length === 1 && (await call(prof, 'GET', '/api/students/00000000-0000-4000-8000-000000000000/materials')).status === 404, 'cada aluno vê só os seus; inexistente 404');
ok(attSnap() === ATT0 && one('SELECT count(*) n FROM students').n === STU0 && one('SELECT count(*) n FROM portal_accounts').n === pa0 && one('SELECT count(*) n FROM portal_invites').n === pi0,
  'entregas não criam presença, aluno, conta ou convite do Portal');
const cols = all("SELECT name FROM pragma_table_info('stock_movements')").map(c => c.name).join();
ok(!/price|preco|valor|amount|pag/.test(cols) && !/price|preco|valor/.test(all("SELECT name FROM pragma_table_info('stock_variants')").map(c => c.name).join()), 'nenhum campo de preço, valor ou pagamento');
const pvLuc = await call(admin, 'GET', `/api/students/${LUCAS}/delete-preview`);
ok((await call(admin, 'DELETE', `/api/students/${LUCAS}`, { preview_token: pvLuc.body.preview_token })).status === 409 && one('SELECT count(*) n FROM students WHERE id = ?', LUCAS).n === 1, 'aluno que recebeu material não é excluído (409, inativar)');

console.log('-- inativos --');
await call(admin, 'PUT', `/api/stock/variants/${A4.id}`, { name: 'A4', size: 'A4', min_qty: 1, active: false });
ok((await MV(prof, { variant_id: A4.id, kind: 'compra', quantity: 1 })).status === 409, 'variação inativa não movimenta (409)');
await call(admin, 'PUT', `/api/stock/variants/${A4.id}`, { name: 'A4', size: 'A4', min_qty: 1, active: true });
await call(admin, 'PUT', `/api/stock/products/${GA}`, { name: 'Garrafa Squeeze', active: false });
ok((await MV(prof, { variant_id: GAV[0].id, kind: 'compra', quantity: 1 })).status === 409 && (await call(prof, 'GET', '/api/stock/products')).body.items.every(p => p.id !== GA)
  && (await call(prof, 'GET', '/api/stock/products?status=inativos')).body.items.map(p => p.id).join() === GA, 'produto inativo: não movimenta e sai da lista de ativos');
await call(admin, 'PUT', `/api/stock/products/${GA}`, { name: 'Garrafa Squeeze', active: true });

console.log('-- painel e filtros --');
r = await call(prof, 'GET', '/api/stock/overview');
const K = r.body.kpis, lowIds = r.body.alerta.map(v => v.id);
// A1 0 (zerado), A2 20 (mín 3, ok), A3 1 (mín 1: baixo), A4 2 (mín 1: ok), Garrafa 2 (sem mínimo: ok)
ok(K.produtos === 2 && K.variacoes === 5 && K.zerado === 1 && K.baixo === 1 && K.produtos_alerta === 1 && lowIds.includes(V.A1.id) && lowIds.includes(V.A3.id) && !lowIds.includes(V.A2.id), 'painel: produtos e variações ativos, zerado, baixo (pelo mínimo de cada variação)');
ok(K.entradas.unidades > 0 && K.saidas.unidades > 0 && r.body.recentes.length === 10 && r.body.recentes[0].occurred_at >= r.body.recentes[9].occurred_at, 'entradas, saídas e últimas movimentações');
const F = async q => (await call(prof, 'GET', '/api/stock/movements?' + q)).body.items;
ok((await F(`product=${GA}`)).every(m => m.product.id === GA) && (await F('direction=entrada')).every(m => m.direction === 'entrada') && (await F('kind=entrega')).length === 2
  && (await F(`staff=${RAFA}`)).every(m => m.staff.id === RAFA) && (await F(`category=${CQ}`)).every(m => m.product.category === 'Quimonos') && (await F(`student=${LUCAS}`)).length === 2, 'filtros: produto, tipo, motivo, responsável, categoria e aluno');
const today = (p => `${p.year}-${p.month}-${p.day}`)(Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value])));
ok((await F(`from=${today}&to=${today}`)).length > 0 && (await F('from=2020-01-01&to=2020-01-31')).length === 0 && (await call(prof, 'GET', '/api/stock/movements?from=2020-02-01&to=2020-01-01')).status === 400, 'filtro de período');
const pg = await call(prof, 'GET', '/api/stock/movements?limit=5');
ok(pg.body.items.length === 5 && pg.body.next_offset === 5 && (await call(prof, 'GET', '/api/stock/movements?limit=5&offset=5')).body.items[0].id !== pg.body.items[0].id, 'paginação');

console.log('-- sessão, CSRF e Portal --');
const routes = [['GET', '/api/stock/overview'], ['GET', '/api/stock/products'], ['GET', `/api/stock/products/${QT}`], ['GET', '/api/stock/movements'], ['GET', `/api/students/${HEN}/materials`],
  ['POST', '/api/stock/movements', { request_id: 'req-csrf-0001', variant_id: V.A2.id, kind: 'compra', quantity: 1 }], ['POST', '/api/stock/categories', { name: 'Luvas' }]];
let anon = true; for (const [m, p, b] of routes) if ((await call('', m, p, b)).status !== 401) anon = false;
ok(anon, 'sem sessão: 401 em todas as rotas');
let csrf = true; for (const [m, p, b] of routes.filter(x => x[0] !== 'GET')) if ((await call(admin, m, p, b, { 'x-tatame': '' })).status !== 403) csrf = false;
ok(csrf, 'escrita sem x-tatame: 403 (CSRF)');
const inv = (await call(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'hen@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
let portal = /^tatame_pid=/.test(pck); for (const [m, p, b] of routes) if ((await call(pck, m, p, b)).status !== 401) portal = false;
ok(portal, 'sessão do Portal: 401 em todas as rotas do estoque (o aluno não vê o estoque nem os materiais por aqui)');

console.log('-- integridade referencial --');
threw = false; try { raw.prepare('DELETE FROM stock_products WHERE id = ?').run(QT); } catch { threw = true; }
ok(threw, 'produto com variações não é apagado (RESTRICT)');
threw = false; try { raw.prepare("INSERT INTO stock_movements (id, variant_id, direction, kind, quantity, qty_before, qty_after) VALUES ('a0000000-0000-4000-8000-000000000001', 'nao-existe', 'entrada', 'compra', 1, 0, 1)").run(); } catch { threw = true; }
ok(threw, 'movimentação de variação inexistente: recusada (FK)');
threw = false; try { raw.prepare("INSERT INTO stock_movements (id, variant_id, direction, kind, quantity, qty_before, qty_after) VALUES ('a0000000-0000-4000-8000-000000000002', ?, 'entrada', 'compra', 1, 0, 5)").run(V.A2.id); } catch { threw = true; }
let threw3 = false; try { raw.prepare("INSERT INTO stock_movements (id, variant_id, direction, kind, quantity, qty_before, qty_after) VALUES ('a0000000-0000-4000-8000-000000000003', ?, 'saida', 'compra', 1, 5, 4)").run(V.A2.id); } catch { threw3 = true; }
ok(threw && threw3, 'o banco confere a conta (antes ± quantidade = depois) e o sentido do motivo');
ok(raw.prepare('PRAGMA foreign_key_check').all().length === 0 && raw.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'foreign_key_check e integrity_check limpos');
ok(all('SELECT v.id, v.qty, (SELECT coalesce(sum(CASE m.direction WHEN \'entrada\' THEN m.quantity ELSE -m.quantity END), 0) FROM stock_movements m WHERE m.variant_id = v.id) s FROM stock_variants v').every(x => x.qty === x.s), 'saldo de toda variação = soma das movimentações dela');

console.log('-- anonimização --');
await call(admin, 'PUT', '/api/settings/retention', { risk_days: 21 });
{ const db = loadSql(dumpSql(raw)); const { sensitive } = anonymize(db); const rep = leakReport(db, sensitive); if (rep.count) console.log('   vazamento:', JSON.stringify(rep));
  ok(rep.count === 0, 'cópia anonimizada sem vazamento (inclui risk_days alterado da CRM-07)');
  ok(db.prepare("SELECT count(*) n FROM stock_movements WHERE note IS NOT NULL AND note <> '[anonimizado]'").get().n === 0 && db.prepare("SELECT description d FROM stock_products WHERE id = ?").get(QT).d === '[anonimizado]', 'observações e descrições substituídas');
  ok(db.prepare('SELECT sum(qty) s FROM stock_variants').get().s === one('SELECT sum(qty) s FROM stock_variants').s && db.prepare("SELECT count(*) n FROM stock_movements WHERE student_id = ?").get(LUCAS).n === 2, 'saldos, movimentações e vínculo com o aluno preservados');
  db.close(); }

console.log('-- rollback --');
{ const db = loadSql(dumpSql(raw)); const before = db.prepare("SELECT count(*) n FROM students").get().n;
  db.exec(readFileSync(P('../db/rollbacks/009_estoque.down.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'stock%'").get().n === 0 && db.prepare("SELECT count(*) n FROM students").get().n === before && db.prepare('PRAGMA foreign_key_check').all().length === 0, 'rollback 009 remove só o estoque; alunos e o resto intactos');
  db.exec(readFileSync(P('../db/migrations/009_estoque.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'stock%'").get().n === 16, 'a 009 aplica de novo (4 tabelas, 10 índices, 2 gatilhos)');
  db.close(); }

console.log('-- isolamento entre academias --');
const B = academy(), sB = generateCode(); B.raw.exec(buildSetupSql(sB));
const adminB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Academia Tigre', name: 'Admin Caio', email: 'caio@y.com', password: 'cordafina-72', setup_code: sB })).cookie;
ok((await B.call(adminB, 'GET', '/api/stock/products')).body.items.length === 0 && (await B.call(adminB, 'GET', '/api/stock/overview')).body.kpis.produtos === 0, 'academia B não vê o estoque da A');
ok((await B.call(adminB, 'POST', '/api/stock/products', { name: 'Quimono Trançado' })).status === 201, 'o mesmo nome de produto vale em outra academia (cada uma tem seu banco)');
ok((await B.call(admin, 'GET', '/api/stock/products')).status === 401 && (await B.call(adminB, 'POST', '/api/stock/movements', { request_id: RID(), variant_id: V.A2.id, kind: 'compra', quantity: 1 })).status === 404, 'sessão e ids de A não valem em B');
ok(qtyOf(V.A2.id) === 20, 'nada mudou em A');

console.log('-- auditoria --');
const evs = all("SELECT event, detail FROM audit_log WHERE event LIKE 'stock_%'");
ok(evs.length >= 10 && evs.every(e => !/Quimono|Garrafa|Algod|Contagem|Lucas|Henrique|Digitei/.test(e.detail || '')), 'eventos do estoque sem nomes de produto, observações ou nomes de aluno');

console.log(fails ? `\n${fails} FALHA(S) NO ESTOQUE` : '\nESTOQUE OK');
process.exit(fails ? 1 : 0);
