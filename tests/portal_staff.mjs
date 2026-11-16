// Portal do Aluno, P3: a equipe emite convites, vê a situação do acesso e revoga conta ou vínculo.
// Permissões (qualquer pessoa da equipe emite; revogar = administrador ou quem criou há menos de 7 dias), código exibido uma
// única vez e nunca gravado em texto puro, reemissão (recuperação de senha), política etária fechada e isolamento das sessões.
import assert from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { normalizeCode } from '../tools/reset-code.mjs';

const W = (await import('../web/_worker.js')).default;
const DB = makeD1();
DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url))); DB.load(fileURLToPath(new URL('../db/seed_tecnicas.sql', import.meta.url)));
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const raw = DB.raw;
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
let ipSeq = 10;
const call = async (method, path, { body, cookie = '', ip, csrf = true } = {}) => {
  const headers = { 'content-type': 'application/json', cookie, 'cf-connecting-ip': ip || '198.51.100.' + (ipSeq++ % 200 + 1) };
  if (csrf) headers['x-tatame'] = '1';
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const sc = r.headers.get('set-cookie') || '';
  return { status: r.status, body: await r.json().catch(() => null), cookie: sc.split(';')[0], headers: r.headers };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };
const hash = code => createHash('sha256').update('tatame-portal-invite:' + normalizeCode(code)).digest('hex');
const audits = ev => raw.prepare('SELECT * FROM audit_log WHERE event = ? ORDER BY id').all(ev).map(r => ({ ...r, d: r.detail ? JSON.parse(r.detail) : null }));
const dump = () => { // todo o texto gravado no banco, para provar que o código nunca fica em texto puro
  const tabs = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(t => t.name);
  return tabs.map(t => JSON.stringify(raw.prepare(`SELECT * FROM "${t}"`).all())).join('\n').toUpperCase();
};

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
await call('POST', '/api/staff', { cookie: admin, body: { name: 'Professor Um', email: 'prof@x.test', password: 'senhaprof1', role: 'professor' } });
await call('POST', '/api/staff', { cookie: admin, body: { name: 'Professora Dois', email: 'prof2@x.test', password: 'senhaprof2', role: 'professor' } });
const prof = (await call('POST', '/api/login', { body: { email: 'prof@x.test', password: 'senhaprof1' } })).cookie;
const prof2 = (await call('POST', '/api/login', { body: { email: 'prof2@x.test', password: 'senhaprof2' } })).cookie;
const PROF = raw.prepare("SELECT id FROM staff WHERE email = 'prof@x.test'").get().id;
const staffCount = () => raw.prepare('SELECT count(*) n, sum(role = \'admin\') a FROM staff').get();
const staffBefore = staffCount();
const student = (name, birth, status = 'ativo') => { const id = randomUUID(); raw.prepare('INSERT INTO students (id, name, birth_date, start_date, belt_since, degree_since, status) VALUES (?,?,?,?,?,?,?)').run(id, name, birth, '2025-01-01', '2025-01-01', '2025-01-01', status); return id; };
const ANA = student('Ana Adulta', yearsAgo(30)), TEO = student('Teo Adolescente', yearsAgo(15)), SEM = student('Sem Nascimento', null);
const INA = student('Ina Inativa', yearsAgo(40), 'inativo'), BIA = student('Bia Trancada', yearsAgo(22), 'trancado'), CAIO = student('Caio Adulto', yearsAgo(35));
const PW = 'luta-limpa-2026', PW2 = 'guarda-fechada-77';
const view = (sid, cookie = prof) => call('GET', `/api/students/${sid}/portal`, { cookie });
const invite = (sid, body, cookie = prof) => call('POST', `/api/students/${sid}/portal/invite`, { cookie, body });
const activate = (email, code, password = PW) => call('POST', '/api/portal/activate', { body: { email, code, password } });
const pme = cookie => call('GET', '/api/portal/me', { cookie });
const rows = (sql, ...a) => raw.prepare(sql).all(...a);

// ================= situação inicial =================
console.log('-- situação do acesso --');
{ const r = await view(ANA);
  ok(r.status === 200 && r.body.state === 'sem_acesso' && r.body.accounts.length === 0 && r.body.self_invite.allowed === true && r.body.invite_hours === 72, 'aluno adulto sem conta: sem_acesso, conta própria permitida, convite de 72 h');
  ok(r.headers.get('cache-control') === 'no-store', 'resposta da situação sem cache'); }
for (const [sid, motivo, label] of [[TEO, 'politica_etaria_pendente', 'menor de 18'], [SEM, 'idade_desconhecida', 'sem data de nascimento'], [INA, 'aluno_inativo', 'inativo']]) {
  const r = await view(sid);
  ok(r.status === 200 && r.body.self_invite.allowed === false && r.body.self_invite.motivo === motivo, `aluno ${label}: conta própria não permitida (${motivo})`);
}
ok((await view(randomUUID())).status === 404, 'aluno inexistente: 404');

// ================= emissão =================
console.log('-- emissão do convite (qualquer pessoa da equipe) --');
let anaCode, anaAcc;
{ const before = rows('SELECT count(*) n FROM portal_accounts')[0].n;
  const r = await invite(ANA, { kind: 'student', email: 'Ana@X.test' }); anaCode = r.body.issued?.code; anaAcc = r.body.issued?.account_id;
  ok(r.status === 200 && /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}-[0-9A-HJKMNP-TV-Z]$/.test(anaCode) && r.body.issued.recovery === false, 'professor emite convite da conta própria: 200 e código de 26 caracteres Crockford');
  ok(r.headers.get('cache-control') === 'no-store', 'a resposta com o código não vai para cache');
  const a = raw.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(anaAcc), inv = raw.prepare('SELECT * FROM portal_invites WHERE account_id = ?').get(anaAcc);
  ok(rows('SELECT count(*) n FROM portal_accounts')[0].n === before + 1 && a.kind === 'student' && a.email === 'ana@x.test' && a.name === 'Ana Adulta' && a.created_by === PROF && !a.pass_hash,
    'conta criada pelo professor: tipo aluno, e-mail em minúsculas, nome do cadastro do aluno, sem senha');
  ok(inv.code_hash === hash(anaCode) && Math.abs(Date.parse(inv.expires_at) - (Date.now() + 72 * 3600e3)) < 60e3 && inv.attempts === 0 && !inv.used_at && !inv.revoked_at, 'no banco só o hash do código; validade de 72 h');
  const D = dump();
  ok(!D.includes(anaCode.toUpperCase()) && !D.includes(normalizeCode(anaCode)), 'o código não aparece em texto puro em nenhuma tabela (nem com ou sem hífens)');
  ok(r.body.state === 'convite_pendente' && r.body.accounts[0].state === 'convite_pendente' && r.body.accounts[0].invite_expires_at === inv.expires_at, 'situação: convite_pendente, com a validade');
  const v = await view(ANA);
  ok(!JSON.stringify(v.body).includes(anaCode) && !JSON.stringify(v.body).includes(inv.code_hash) && !('issued' in v.body), 'consultar de novo NÃO mostra o código nem o hash (aparece só na emissão)');
  const ev = audits('portal_invite_created').at(-1), lk = audits('portal_link_created').at(-1);
  ok(ev.actor_id === PROF && ev.target_type === 'student' && ev.target_id === ANA && ev.d.conta === anaAcc && ev.d.tipo === 'student' && ev.d.motivo === 'primeiro_acesso' && ev.d.anterior_revogado === false,
    'portal_invite_created: autor, aluno-alvo, conta, motivo primeiro_acesso');
  ok(lk.d.relacao === 'self' && lk.d.conta_nova === true && lk.d.aluno === ANA, 'portal_link_created: vínculo próprio, conta nova');
  const A = JSON.stringify(rows('SELECT * FROM audit_log')).toUpperCase();
  ok(!A.includes(normalizeCode(anaCode)) && !A.includes(anaCode.toUpperCase()) && !A.includes('ANA@X.TEST') && !A.includes('ANA ADULTA'), 'auditoria sem código, e-mail ou nome'); }
{ const r = await activate('ana@x.test', anaCode); ok(r.status === 200, 'o convite emitido pela equipe ativa a conta no portal');
  const v = await view(ANA); ok(v.body.state === 'ativo' && v.body.accounts[0].state === 'ativo' && v.body.accounts[0].activated_at && v.body.accounts[0].invite_expires_at === null, 'situação: ativo');
  ok((await activate('ana@x.test', anaCode, PW2)).status === 400, 'o mesmo código não serve duas vezes'); }

console.log('-- política etária e cadastro (fechados) --');
for (const [sid, re, label] of [[TEO, /menores de 18/, 'menor de 18'], [SEM, /data de nascimento/, 'sem data de nascimento'], [INA, /inativo/, 'inativo']]) {
  const n = rows('SELECT (SELECT count(*) FROM portal_accounts) a, (SELECT count(*) FROM portal_invites) i, (SELECT count(*) FROM portal_links) l')[0];
  const r = await invite(sid, { kind: 'student', email: `x${randomUUID().slice(0, 6)}@x.test` });
  const n2 = rows('SELECT (SELECT count(*) FROM portal_accounts) a, (SELECT count(*) FROM portal_invites) i, (SELECT count(*) FROM portal_links) l')[0];
  ok(r.status === 409 && re.test(r.body.error) && JSON.stringify(n) === JSON.stringify(n2), `conta própria de aluno ${label}: 409 e nada é criado`);
}
{ const r = await invite(INA, { kind: 'guardian', email: 'resp-ina@x.test', name: 'Resp Ina' }); ok(r.status === 409, 'aluno inativo: nem convite de responsável'); }
{ const r = await invite(BIA, { kind: 'student', email: 'bia@x.test' }); ok(r.status === 200 && r.body.issued.code, 'aluno trancado (adulto) recebe convite'); }
// Burla pela data: o convite saiu para um adulto e a data de nascimento é corrigida para menor: a reemissão também é recusada.
{ const c = await invite(CAIO, { kind: 'student', email: 'caio@x.test' }); const acc = c.body.issued.account_id;
  raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(yearsAgo(16), CAIO);
  ok((await invite(CAIO, { account_id: acc })).status === 409, 'data de nascimento corrigida para menor: reemissão da conta própria recusada');
  ok((await activate('caio@x.test', c.body.issued.code)).status === 403, '...e o convite já emitido não ativa (a ativação confere a idade de novo)');
  const v = await view(CAIO); ok(v.body.accounts[0].motivo === 'politica_etaria_pendente', 'a situação mostra o motivo do bloqueio');
  raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(yearsAgo(35), CAIO); }

console.log('-- responsável --');
let maeAcc, maeCk;
{ const r = await invite(TEO, { kind: 'guardian', email: 'mae@x.test', name: 'Mae Responsavel' }, prof2); maeAcc = r.body.issued.account_id;
  ok(r.status === 200 && r.body.issued.code && r.body.accounts[0].relation === 'guardian', 'outra professora emite convite de responsável para o menor: 200');
  const a = await activate('mae@x.test', r.body.issued.code); maeCk = a.cookie;
  ok(a.status === 200 && (await pme(maeCk)).body.students.map(s => s.name).join() === 'Teo Adolescente', 'responsável ativa e vê o menor'); }
{ const r = await invite(ANA, { kind: 'guardian', email: 'MAE@x.test', name: 'Outro Nome' }, prof2);
  ok(r.status === 200 && r.body.issued.code === null && r.body.issued.account_id === maeAcc && rows('SELECT count(*) n FROM portal_invites WHERE account_id = ?', maeAcc)[0].n === 1,
    'responsável já ativado ganha mais um aluno: só o vínculo, sem convite novo (a senha continua)');
  ok((await pme(maeCk)).body.students.length === 2 && raw.prepare('SELECT name FROM portal_accounts WHERE id = ?').get(maeAcc).name === 'Mae Responsavel', 'a mesma sessão já vê os dois; o nome da conta não é trocado pelo corpo'); }
ok((await invite(ANA, { kind: 'guardian', email: 'mae@x.test', name: 'Mae' })).status === 409, 'mesmo responsável vinculado duas vezes: 409');
ok((await invite(TEO, { kind: 'guardian', email: 'ana@x.test', name: 'Ana' })).status === 409, 'e-mail de uma conta de aluno usado como responsável: 409');
ok((await invite(CAIO, { kind: 'student', email: 'mae@x.test' })).status === 409, 'e-mail de responsável usado como conta de aluno: 409');
ok((await invite(ANA, { kind: 'student', email: 'ana2@x.test' })).status === 409, 'segunda conta própria para o mesmo aluno: 409');

console.log('-- validação do corpo --');
for (const [b, label] of [[{ kind: 'student', email: 'z@x.test', role: 'admin' }, 'campo extra (role)'], [{ kind: 'student', email: 'z@x.test', pass_hash: 'x' }, 'campo extra (pass_hash)'],
  [{ kind: 'admin', email: 'z@x.test' }, 'tipo desconhecido'], [{ kind: 'student', email: 'sem-arroba' }, 'e-mail inválido'], [{ kind: 'guardian', email: 'g@x.test' }, 'responsável sem nome'],
  [{ account_id: anaAcc, email: 'z@x.test' }, 'reemissão com e-mail junto'], [{ account_id: 'abc' }, 'conta mal formada']]) {
  const r = await invite(CAIO, b); ok(r.status === 400, `${label}: 400`);
}
ok((await call('POST', `/api/students/${CAIO}/portal/invite`, { cookie: prof, csrf: false, body: { kind: 'student', email: 'csrf@x.test' } })).status === 403, 'sem x-tatame (CSRF): recusado');

// ================= reemissão =================
console.log('-- reemissão (primeiro acesso e recuperação de senha) --');
{ const c1 = (await invite(CAIO, { account_id: rows("SELECT id FROM portal_accounts WHERE email = 'caio@x.test'")[0].id })).body;
  const acc = c1.issued.account_id, r2 = await invite(CAIO, { account_id: acc }, prof2);
  ok(r2.status === 200 && r2.body.issued.code !== c1.issued.code && r2.body.issued.recovery === false && audits('portal_invite_created').at(-1).d.anterior_revogado === true, 'reemitir com convite pendente: código novo, o anterior é revogado');
  ok((await activate('caio@x.test', c1.issued.code)).status === 400 && rows('SELECT count(*) n FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL', acc)[0].n === 1, 'o código anterior deixa de valer; só um convite pendente');
  ok((await activate('caio@x.test', r2.body.issued.code)).status === 200, 'o código novo ativa'); }
{ const old = await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW } });
  const r = await invite(ANA, { account_id: anaAcc });
  ok(r.status === 200 && r.body.issued.recovery === true && audits('portal_invite_created').at(-1).d.motivo === 'recuperacao', 'conta já ativada: reemissão = recuperação de senha');
  ok((await pme(old.cookie)).status === 200, 'emitir não derruba a sessão (quem perdeu a senha ainda não usou o código)');
  const a = await activate('ana@x.test', r.body.issued.code, PW2);
  ok(a.status === 200 && (await pme(old.cookie)).status === 401 && (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW } })).status === 401, 'usar o convite de recuperação troca a senha e encerra as sessões antigas'); }
ok((await invite(TEO, { account_id: anaAcc })).status === 404, 'reemitir para conta que não é deste aluno: 404');

// ================= revogação =================
console.log('-- revogação: permissões --');
const revokeLink = (id, cookie) => call('POST', `/api/portal/links/${id}/revoke`, { cookie });
const revokeAcc = (id, cookie) => call('POST', `/api/portal/accounts/${id}/revoke`, { cookie });
const linkOf = (acc, sid) => rows('SELECT * FROM portal_links WHERE account_id = ? AND student_id = ? AND revoked_at IS NULL', acc, sid)[0];
{ const l = linkOf(maeAcc, ANA); // criado pela prof2
  const r = await revokeLink(l.id, prof);
  const d = audits('action_denied').at(-1);
  ok(r.status === 403 && !linkOf(maeAcc, ANA).revoked_at && d.d.acao === 'portal_link_revoke' && d.d.motivo === 'autoria_ou_prazo' && d.target_id === ANA, 'professor não revoga vínculo criado por outra pessoa: 403 e action_denied');
  const v = await view(ANA, prof); ok(v.body.accounts.find(a => a.account_id === maeAcc).can_revoke_link === false, 'a situação mostra ao professor que ele não pode revogar');
  ok((await view(ANA, prof2)).body.accounts.find(a => a.account_id === maeAcc).can_revoke_link === true, '...e mostra à autora que ela pode'); }
{ // created_at do vínculo é imutável (trigger da 005): a conta e o vínculo "antigos" nascem já com a data de 8 dias atrás.
  const s = student('Davi Adulto', yearsAgo(28)), acc = randomUUID(), lid = randomUUID(), old = new Date(Date.now() - 8 * 864e5).toISOString();
  raw.prepare('INSERT INTO portal_accounts (id, kind, name, email, created_by, created_at) VALUES (?,?,?,?,?,?)').run(acc, 'student', 'Davi Adulto', 'davi@x.test', PROF, old);
  raw.prepare('INSERT INTO portal_links (id, account_id, student_id, relation, created_by, created_at) VALUES (?,?,?,?,?,?)').run(lid, acc, s, 'self', PROF, old);
  ok((await revokeLink(lid, prof)).status === 403, 'o próprio autor não revoga vínculo com 7 dias ou mais');
  ok((await revokeAcc(acc, prof)).status === 403 && audits('action_denied').at(-1).d.acao === 'portal_account_revoke', 'nem desativa conta criada há 7 dias ou mais (action_denied)');
  ok((await revokeLink(lid, admin)).status === 200, 'o administrador revoga qualquer vínculo');
  const s2 = student('Gil Adulto', yearsAgo(29)), r = await invite(s2, { kind: 'student', email: 'gil@x.test' });
  ok((await revokeLink(linkOf(r.body.issued.account_id, s2).id, prof)).status === 200, 'o autor revoga o próprio vínculo recente'); }

console.log('-- revogação: efeito imediato --');
{ const l = linkOf(maeAcc, ANA); const r = await revokeLink(l.id, prof2);
  ok(r.status === 200 && (await pme(maeCk)).body.students.map(s => s.name).join() === 'Teo Adolescente', 'autora revoga um dos vínculos do responsável: a sessão continua, mas só com o outro aluno');
  const ev = audits('portal_link_revoked').at(-1);
  ok(ev.d.vinculo === l.id && ev.d.relacao === 'guardian' && ev.d.sessoes_encerradas === false && ev.target_id === ANA, 'portal_link_revoked (conta ainda tem vínculo: sessões mantidas)');
  ok((await revokeLink(l.id, admin)).status === 409, 'revogar de novo: 409');
  const l2 = linkOf(maeAcc, TEO); await revokeLink(l2.id, prof2);
  ok((await pme(maeCk)).status === 401 && rows('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', maeAcc)[0].n === 0 && audits('portal_link_revoked').at(-1).d.sessoes_encerradas === true,
    'último vínculo revogado: sessões encerradas na hora');
  { const r = await call('POST', '/api/portal/login', { body: { email: 'mae@x.test', password: PW } });
    ok(r.status === 403 && !r.cookie.startsWith('tatame_pid=') && audits('portal_access_denied').at(-1).d.motivo === 'sem_vinculo', 'e a conta sem vínculo não entra mais (403 sem_vinculo, sem cookie)'); } }
{ const anaCk = (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW2 } })).cookie;
  ok((await pme(anaCk)).status === 200, 'aluna com sessão aberta');
  const pend = await invite(ANA, { account_id: anaAcc });
  const r = await revokeAcc(anaAcc, admin);
  ok(r.status === 200 && (await pme(anaCk)).status === 401, 'administrador desativa a conta: a sessão aberta cai na próxima requisição');
  ok(raw.prepare('SELECT active FROM portal_accounts WHERE id = ?').get(anaAcc).active === 0 && !linkOf(anaAcc, ANA) && rows('SELECT count(*) n FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL', anaAcc)[0].n === 0,
    'conta inativa, vínculos revogados e convite pendente invalidado');
  ok((await activate('ana@x.test', pend.body.issued.code, 'outra-senha-nova-9')).status === 400 && (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW2 } })).status === 401, 'nem o convite pendente nem a senha servem mais');
  const ev = audits('portal_account_revoked').at(-1);
  ok(ev.actor_id && ev.target_type === null && ev.d.conta === anaAcc && ev.d.vinculos_revogados === 1 && ev.d.sessoes_encerradas === true, 'portal_account_revoked registrado');
  ok((await revokeAcc(anaAcc, admin)).status === 409 && (await invite(ANA, { account_id: anaAcc })).status === 404, 'desativar de novo: 409; reemitir para a conta desativada: 404');
  ok((await view(ANA)).body.state === 'sem_acesso' && (await view(ANA)).body.self_invite.allowed === true, 'o aluno volta a sem_acesso'); }
ok((await invite(ANA, { kind: 'student', email: 'ana@x.test' })).status === 409, 'o e-mail da conta desativada não é reaproveitado por um convite novo');
{ const r = await invite(ANA, { kind: 'student', email: 'ana.nova@x.test' }); ok(r.status === 200, 'nova conta própria com outro e-mail: permitido'); }

// ================= concorrência =================
console.log('-- concorrência --');
{ const s = student('Eva Adulta', yearsAgo(26));
  const [a, b] = await Promise.all([invite(s, { kind: 'student', email: 'eva1@x.test' }), invite(s, { kind: 'student', email: 'eva2@x.test' }, prof2)]);
  ok([a, b].filter(r => r.status === 200).length === 1 && [a, b].some(r => r.status === 409) && rows("SELECT count(*) n FROM portal_links WHERE student_id = ? AND relation = 'self' AND revoked_at IS NULL", s)[0].n === 1,
    'dois convites de conta própria ao mesmo tempo para o mesmo aluno: um vence, o outro 409');
  const acc = (a.status === 200 ? a : b).body.issued.account_id;
  const [c, d] = await Promise.all([invite(s, { account_id: acc }), invite(s, { account_id: acc }, prof2)]);
  ok(rows('SELECT count(*) n FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL', acc)[0].n === 1 && [c, d].some(r => r.status === 200), 'duas reemissões ao mesmo tempo: no fim, um único convite pendente');
  const [e, f] = await Promise.all([revokeAcc(acc, admin), revokeAcc(acc, prof)]);
  ok([e, f].filter(r => r.status === 200).length === 1 && audits('portal_account_revoked').filter(x => x.d.conta === acc).length === 1, 'duas desativações ao mesmo tempo: uma vence e há um único evento'); }

// ================= isolamento =================
console.log('-- isolamento --');
{ const s = student('Fabi Adulta', yearsAgo(31)); const r = await invite(s, { kind: 'student', email: 'fabi@x.test' });
  const pck = (await activate('fabi@x.test', r.body.issued.code)).cookie;
  for (const [m, p, b] of [['GET', `/api/students/${s}/portal`], ['POST', `/api/students/${s}/portal/invite`, { account_id: r.body.issued.account_id }],
    ['POST', `/api/portal/accounts/${r.body.issued.account_id}/revoke`], ['POST', `/api/portal/links/${linkOf(r.body.issued.account_id, s).id}/revoke`], ['GET', '/api/state']])
    ok((await call(m, p, { cookie: pck, body: b })).status === 401, `cookie do portal não autentica rota da equipe: ${m} ${p.replace(/[0-9a-f-]{36}/g, ':id')}`);
  ok((await call('GET', '/api/portal/me', { cookie: prof })).status === 401, 'cookie da equipe não autentica no portal');
  ok((await call('POST', `/api/students/${s}/portal/invite`, { body: { kind: 'guardian', email: 'anon@x.test', name: 'Anon' } })).status === 401, 'sem sessão: ninguém emite convite (não há cadastro público)');
  { const a = await call('POST', '/api/portal/accounts', { body: { kind: 'student', email: 'pub@x.test' } }), b = await call('POST', '/api/portal/signup', { body: { email: 'pub@x.test' } });
    ok(a.status === 401 && b.status === 401 && !rows("SELECT 1 FROM portal_accounts WHERE email = 'pub@x.test'").length, 'não existe rota de cadastro público (sem sessão do portal: 401, nada criado)'); } }
{ const s = staffCount(); ok(s.n === staffBefore.n && s.a === staffBefore.a, 'nenhuma rota do portal cria conta da equipe ou administrador'); }
{ const A = rows('SELECT detail FROM audit_log WHERE event LIKE ?', 'portal_%').map(r => r.detail || '').join('\n');
  ok(!/@x\.test/i.test(A) && !/"(email|nome|name|code|codigo|senha|password|token)"/.test(A), 'nenhum evento portal_* contém e-mail, nome, código, senha ou token'); }

console.log('\nportal_staff: tudo certo');
