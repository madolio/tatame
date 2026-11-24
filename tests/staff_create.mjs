// Cadastro de equipe (POST /api/staff): administrador cadastra professor e administrador; professor cadastra só professor e
// nunca administrador; PUT /api/staff/:id (editar, papel, senha, desativar) continua só do administrador. Guarda atômica no
// INSERT (quem cadastra ainda ativo e com o mesmo papel), corrida com desativação e rebaixamento entre a leitura e a escrita,
// e-mail repetido ao mesmo tempo, auditoria com o ator e o papel dele, e-mails da equipe ocultos para o professor.
// Banco em memória (d1shim).
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };

const DB = makeD1(); DB.load(P('../db/schema.sql'));
// hook(stmts) roda logo antes de cada batch: simula o que outra requisição grava entre a leitura e a escrita desta.
let hook = null;
const db = { ...DB, batch: async stmts => { if (hook) { const h = hook; hook = null; await h(stmts); } return DB.batch(stmts); } };
const env = { DB: db, ASSETS: { fetch: () => new Response('static') } };
const call = async (ck, method, path, body) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const raw = DB.raw, one = (sql, ...p) => raw.prepare(sql).get(...p);
const nStaff = () => one('SELECT count(*) n FROM staff').n;
const ev = e => raw.prepare('SELECT * FROM audit_log WHERE event = ? ORDER BY id').all(e);
const lastEv = e => { const r = ev(e).at(-1); return r && { ...r, d: JSON.parse(r.detail) }; };
const denied = acao => one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND json_extract(detail, '$.acao') = ?", acao).n;
const idOf = email => one('SELECT id FROM staff WHERE email = ?', email).id;
const login = async (email, password) => (await call('', 'POST', '/api/login', { email, password })).cookie;

const code = generateCode(); raw.exec(buildSetupSql(code));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'bia@x.test', password: 'cordafina-71', setup_code: code })).cookie;
const BIA = idOf('bia@x.test');

console.log('-- administrador --');
let r = await call(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.test', password: 'pedra-lisa-42', role: 'professor' });
ok(r.status === 201 && r.body.role === 'professor' && r.body.email === 'rafa@x.test', 'administrador cadastra professor (a resposta traz o e-mail para o administrador)');
let e = lastEv('staff_created');
ok(e.actor_id === BIA && e.target_id === r.body.id && e.d.papel === 'professor' && e.d.ator_papel === 'admin', 'staff_created: ator = administrador, alvo = a conta nova, papel e papel do ator');
r = await call(admin, 'POST', '/api/staff', { name: 'Admin Dois', email: 'dois@x.test', password: 'kimono-azul-26', role: 'admin' });
ok(r.status === 201 && r.body.role === 'admin' && lastEv('staff_created').d.papel === 'admin' && lastEv('staff_created').d.ator_papel === 'admin', 'administrador cadastra administrador');
const RAFA = idOf('rafa@x.test'), DOIS = idOf('dois@x.test');
const prof = await login('rafa@x.test', 'pedra-lisa-42'), admin2 = await login('dois@x.test', 'kimono-azul-26');

console.log('-- professor --');
let n = nStaff(), nc = ev('staff_created').length;
r = await call(prof, 'POST', '/api/staff', { name: 'Professora Lia', email: 'lia@x.test', password: 'faixa-preta-33', role: 'professor', belt: 'roxa' });
ok(r.status === 201 && r.body.role === 'professor' && r.body.belt === 'roxa' && !('email' in r.body) && nStaff() === n + 1, 'professor cadastra professor (201; a resposta vem sem e-mail)');
e = lastEv('staff_created');
ok(ev('staff_created').length === nc + 1 && e.actor_id === RAFA && e.target_id === r.body.id && e.d.papel === 'professor' && e.d.ator_papel === 'professor' && !/lia|Lia/.test(e.detail),
  'staff_created: ator = o professor, ator_papel "professor", sem nome nem e-mail no detail');
const LIA = r.body.id;
ok(one('SELECT role, active FROM staff WHERE id = ?', LIA).role === 'professor' && (await call('', 'POST', '/api/login', { email: 'lia@x.test', password: 'faixa-preta-33' })).status === 200, 'a conta nova é professor e entra');
r = await call(prof, 'POST', '/api/staff', { name: 'Sem Papel', email: 'semp@x.test', password: 'faixa-preta-34' });
ok(r.status === 201 && r.body.role === 'professor', 'sem papel no pedido: professor');
n = nStaff(); nc = ev('staff_created').length; const d0 = denied('staff_create');
r = await call(prof, 'POST', '/api/staff', { name: 'Quer Ser Admin', email: 'qa@x.test', password: 'faixa-preta-35', role: 'admin' });
ok(r.status === 403 && nStaff() === n && ev('staff_created').length === nc && denied('staff_create') === d0 + 1, 'professor pedindo administrador: 403, nenhuma conta, nenhum staff_created e action_denied staff_create');
ok(lastEv('action_denied').actor_id === RAFA && lastEv('action_denied').d.motivo === 'requer_admin' && lastEv('action_denied').target_id === null, 'action_denied com o professor como ator, motivo requer_admin, sem alvo');
for (const role of ['root', 'ADMIN', 'administrador', 1, true]) {
  const x = await call(prof, 'POST', '/api/staff', { name: 'Papel Estranho', email: `pe${String(role).toLowerCase()}@x.test`, password: 'faixa-preta-36', role });
  ok(x.status === 400 && nStaff() === n, `papel inválido (${JSON.stringify(role)}): 400, nada gravado`);
}
ok((await call(prof, 'POST', '/api/staff', { name: 'Repetido', email: 'bia@x.test', password: 'faixa-preta-37', role: 'professor' })).status === 409 && nStaff() === n, 'e-mail já usado: 409');
ok((await call(prof, 'POST', '/api/staff', { name: 'Senha Curta', email: 'sc@x.test', password: 'curta12', role: 'professor' })).status === 400 && nStaff() === n, 'senha curta: 400 (mínimo 10)');
ok((await W.fetch(new Request('https://t.test/api/staff', { method: 'POST', headers: { 'content-type': 'application/json', cookie: prof },
  body: JSON.stringify({ name: 'Sem csrf', email: 'cs@x.test', password: 'faixa-preta-39' }) }), env)).status === 403 && nStaff() === n, 'sem x-tatame: 403 (CSRF), nada gravado');
ok((await call('', 'POST', '/api/staff', { name: 'Anônimo', email: 'an@x.test', password: 'faixa-preta-40' })).status === 401, 'sem sessão: 401 (não existe cadastro público)');

console.log('-- professor não edita a equipe --');
const snap = () => JSON.stringify(raw.prepare('SELECT id, name, role, belt, active, pass_hash FROM staff ORDER BY id').all());
const s0 = snap(), du = denied('staff_update');
const puts = [[LIA, { name: 'Outro Nome' }], [LIA, { role: 'admin' }], [LIA, { password: 'nova-senha-123' }], [LIA, { active: false }], [RAFA, { role: 'admin' }], [RAFA, { name: 'Eu Mesmo' }], [BIA, { active: false }]];
let all403 = true; for (const [id, b] of puts) if ((await call(prof, 'PUT', `/api/staff/${id}`, b)).status !== 403) all403 = false;
ok(all403 && snap() === s0 && denied('staff_update') === du + 1, 'PUT /api/staff/:id como professor: 403 para editar, papel, senha e desativar (de outro ou de si); nada muda; action_denied (limitado)');
ok((await call(admin, 'PUT', `/api/staff/${LIA}`, { name: 'Professora Lia Souza' })).status === 200, 'administrador continua editando quem o professor cadastrou');

console.log('-- e-mails ocultos para o professor --');
const st = (await call(prof, 'GET', '/api/state')).body.staff;
ok(st.length === nStaff() && st.every(s => !('email' in s)), 'estado do professor: equipe sem e-mails');
ok((await call(admin, 'GET', '/api/state')).body.staff.every(s => typeof s.email === 'string'), 'estado do administrador: com e-mails');

console.log('-- corrida: quem cadastra perde o acesso entre a leitura e a escrita --');
n = nStaff(); nc = ev('staff_created').length;
const lia = await login('lia@x.test', 'faixa-preta-33');
ok(/^tatame_sid=[0-9a-f]{64}$/.test(lia) && (await call(lia, 'GET', '/api/state')).status === 200, 'cenário: a professora está logada e ativa');
hook = () => { raw.exec(`UPDATE staff SET active = 0 WHERE id = '${LIA}'`); };
r = await call(lia, 'POST', '/api/staff', { name: 'Criado Depois', email: 'cd@x.test', password: 'faixa-preta-41', role: 'professor' });
ok(r.status === 401 && nStaff() === n && ev('staff_created').length === nc && !one("SELECT 1 x FROM staff WHERE email = 'cd@x.test'"), 'professor desativado no meio do cadastro: nada gravado (401), nenhum evento');
raw.exec(`UPDATE staff SET active = 1 WHERE id = '${LIA}'`);
// administrador rebaixado no meio do cadastro de um administrador
hook = () => { raw.exec(`UPDATE staff SET role = 'professor' WHERE id = '${DOIS}'`); };
const dd = denied('staff_create');
r = await call(admin2, 'POST', '/api/staff', { name: 'Admin Tres', email: 'tres@x.test', password: 'kimono-azul-27', role: 'admin' });
ok(r.status === 403 && nStaff() === n && ev('staff_created').length === nc && denied('staff_create') === dd + 1, 'administrador rebaixado no meio do cadastro de administrador: 403, nada gravado, action_denied');
// e rebaixado no meio do cadastro de professor: o papel lido já não vale (o evento diria ator_papel errado)
hook = () => { raw.exec(`UPDATE staff SET role = 'admin' WHERE id = '${DOIS}'`); };
r = await call(admin2, 'POST', '/api/staff', { name: 'Prof Quatro', email: 'quatro@x.test', password: 'kimono-azul-28', role: 'professor' });
ok(r.status === 409 && nStaff() === n, 'papel de quem cadastra mudou no meio (professor virou administrador): 409, nada gravado');
r = await call(admin2, 'POST', '/api/staff', { name: 'Prof Quatro', email: 'quatro@x.test', password: 'kimono-azul-28', role: 'professor' });
ok(r.status === 201 && lastEv('staff_created').d.ator_papel === 'admin' && lastEv('staff_created').actor_id === DOIS, 'tentando de novo, com o papel atual: grava, com ator_papel correto');

console.log('-- corrida: mesmo e-mail ao mesmo tempo --');
{ let waiting = 0, release; const gate = new Promise(res => { release = res; });
  const dbr = { ...DB, batch: async stmts => { if (++waiting >= 2) release(); await Promise.race([gate, new Promise(res => setTimeout(res, 2000))]); return DB.batch(stmts); } };
  const go = (ck, b) => W.fetch(new Request('https://t.test/api/staff', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: JSON.stringify(b) }), { DB: dbr, ASSETS: env.ASSETS }).then(x => x.status);
  n = nStaff(); nc = ev('staff_created').length;
  const res = await Promise.all([go(prof, { name: 'Dupla Um', email: 'dupla@x.test', password: 'faixa-preta-50' }), go(admin, { name: 'Dupla Dois', email: 'dupla@x.test', password: 'faixa-preta-51' })]);
  ok(res.sort().join() === '201,409' && nStaff() === n + 1 && ev('staff_created').length === nc + 1, `mesmo e-mail cadastrado duas vezes ao mesmo tempo (${res.join()}): uma conta, um evento`); }

console.log('-- integridade --');
ok(raw.prepare('PRAGMA foreign_key_check').all().length === 0 && one("SELECT count(*) n FROM staff WHERE role NOT IN ('admin', 'professor')").n === 0, 'só papéis válidos e chaves íntegras');
ok(ev('staff_created').every(x => { const d = JSON.parse(x.detail); return ['admin', 'professor'].includes(d.papel) && ['admin', 'professor'].includes(d.ator_papel) && (d.papel === 'professor' || d.ator_papel === 'admin'); }),
  'nenhum staff_created de administrador feito por professor');

console.log(fails ? `\n${fails} FALHA(S) NO CADASTRO DE EQUIPE` : '\nCADASTRO DE EQUIPE OK');
process.exit(fails ? 1 : 0);
