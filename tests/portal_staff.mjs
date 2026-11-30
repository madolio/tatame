// Portal do Aluno — lado da equipe, com o convite por LINK de 72h (Gestão de Convites; o convite por código foi desativado):
//   - a ficha mostra a situação do acesso (contas, links pendentes) sem nunca expor token ou hash;
//   - só o administrador emite; o token aparece só na resposta da emissão e no banco fica só o hash;
//   - política etária e de cadastro na EMISSÃO (conta própria de menor, sem nascimento, aluno inativo) e de novo na reemissão;
//   - responsável: um aceite vale para todos os filhos convidados; conta já ativa ganha o vínculo direto (sem trocar a senha);
//   - um aluno tem no máximo uma conta própria; e-mail de conta desativada não volta; recuperação nunca reativa conta desativada;
//   - revogação de vínculo/conta com efeito imediato (sessões e links pendentes) e isolamento entre sessão da equipe e do portal.
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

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
const audits = ev => raw.prepare('SELECT * FROM audit_log WHERE event = ? ORDER BY id').all(ev).map(r => ({ ...r, d: r.detail ? JSON.parse(r.detail) : null }));
const rows = (sql, ...a) => raw.prepare(sql).all(...a);
const dump = () => rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map(t => JSON.stringify(rows(`SELECT * FROM "${t.name}"`))).join('\n');

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
await call('POST', '/api/staff', { cookie: admin, body: { name: 'Professor Um', email: 'prof@x.test', password: 'senhaprof1', role: 'professor' } });
const prof = (await call('POST', '/api/login', { body: { email: 'prof@x.test', password: 'senhaprof1' } })).cookie;
const staffBefore = rows("SELECT count(*) n, sum(role = 'admin') a FROM staff")[0];
const student = (name, birth, status = 'ativo') => { const id = randomUUID(); raw.prepare('INSERT INTO students (id, name, birth_date, start_date, belt_since, degree_since, status) VALUES (?,?,?,?,?,?,?)').run(id, name, birth, '2025-01-01', '2025-01-01', '2025-01-01', status); return id; };
const ANA = student('Ana Adulta', yearsAgo(30)), TEO = student('Teo Adolescente', yearsAgo(15)), SEM = student('Sem Nascimento', null);
const INA = student('Ina Inativa', yearsAgo(40), 'inativo'), BIA = student('Bia Trancada', yearsAgo(22), 'trancado'), CAIO = student('Caio Adulto', yearsAgo(35));
const LIA = student('Lia Kids', yearsAgo(9));
const PW = 'luta-limpa-2026', PW2 = 'guarda-fechada-77';
const view = (sid, cookie = prof) => call('GET', `/api/students/${sid}/portal`, { cookie });
const issue = (body, cookie = admin) => call('POST', '/api/admin/invites', { cookie, body });
const entry = (sid, email, role = 'student', name) => issue({ kind: 'entry', target_role: role, email, student_id: sid, ...(name ? { name } : {}) });
const accept = (token, password = PW) => call('POST', '/api/invites/public/consume', { body: { token, password } });
const pme = cookie => call('GET', '/api/portal/me', { cookie });
const accOf = email => rows('SELECT * FROM portal_accounts WHERE email = ?', email)[0];

console.log('-- convite por código: desativado --');
ok((await call('POST', `/api/students/${ANA}/portal/invite`, { cookie: admin, body: { kind: 'student', email: 'ana@x.test' } })).status === 410, 'emissão por código: 410 (mesmo para o administrador)');
ok((await call('POST', '/api/portal/activate', { body: { email: 'ana@x.test', code: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A', password: PW } })).status === 410, 'ativação por código: 410');

console.log('-- situação do acesso --');
{ const r = await view(ANA);
  ok(r.status === 200 && r.body.state === 'sem_acesso' && r.body.accounts.length === 0 && r.body.link_invites.length === 0 && r.body.self_invite.allowed === true, 'aluno adulto sem conta: sem_acesso, conta própria permitida');
  ok(r.headers.get('cache-control') === 'no-store', 'resposta da situação sem cache'); }
for (const [sid, motivo, label] of [[TEO, 'politica_etaria_pendente', 'menor de 18'], [SEM, 'idade_desconhecida', 'sem data de nascimento'], [INA, 'aluno_inativo', 'inativo']]) {
  const r = await view(sid); ok(r.body.self_invite.allowed === false && r.body.self_invite.motivo === motivo, `aluno ${label}: conta própria não permitida (${motivo})`);
}
ok((await view(randomUUID())).status === 404, 'aluno inexistente: 404');

console.log('-- emissão (só o administrador) --');
{ const p = await issue({ kind: 'entry', target_role: 'student', email: 'ana@x.test', student_id: ANA }, prof);
  ok(p.status === 403 && rows('SELECT count(*) n FROM access_invites')[0].n === 0, 'professor não emite convite (403) e nada é criado'); }
let anaInv;
{ const r = await entry(ANA, 'Ana@X.test'); anaInv = r.body;
  ok(r.status === 201 && /^[0-9a-f]{64}$/.test(anaInv.token) && Math.abs(Date.parse(anaInv.expires_at) - (Date.now() + 72 * 3600e3)) < 60e3, 'administrador emite o link: token de 256 bits, validade de 72 h');
  ok(r.headers.get('cache-control') === 'no-store', 'a resposta com o token não vai para cache');
  ok(!dump().includes(anaInv.token) && rows('SELECT token_hash FROM access_invites WHERE id = ?', anaInv.invite.id)[0].token_hash.length === 64, 'o token não aparece em nenhuma tabela: só o hash');
  ok(!accOf('ana@x.test'), 'nenhuma conta existe antes do aceite');
  const v = await view(ANA);
  ok(v.body.state === 'convite_pendente' && v.body.link_invites[0].email === 'ana@x.test' && !JSON.stringify(v.body).includes(anaInv.token), 'situação: convite pendente (link), sem token');
  const ev = audits('invite_created').at(-1); const A = JSON.stringify(rows('SELECT * FROM audit_log'));
  ok(ev.d.perfil === 'student' && !A.includes(anaInv.token) && !A.toLowerCase().includes('ana@x.test') && !A.includes('Ana Adulta'), 'invite_created auditado sem token, e-mail ou nome'); }
let anaCk;
{ const r = await accept(anaInv.token); anaCk = r.cookie;
  const a = accOf('ana@x.test'), v = await view(ANA);
  ok(r.status === 200 && r.body.session === true && /^tatame_pid=/.test(anaCk) && a.activated_at && a.kind === 'student', 'aceite: conta criada e ativada, sessão aberta');
  ok(v.body.state === 'ativo' && v.body.accounts[0].state === 'ativo' && v.body.link_invites.length === 0, 'situação: ativo');
  ok((await accept(anaInv.token, PW2)).status === 410, 'o mesmo link não serve duas vezes'); }

console.log('-- política etária e cadastro --');
for (const [sid, re, label] of [[TEO, /menores de 18/, 'menor de 18'], [SEM, /data de nascimento/, 'sem data de nascimento'], [INA, /inativo/i, 'inativo']]) {
  const n = rows('SELECT count(*) n FROM access_invites')[0].n, r = await entry(sid, `x${randomUUID().slice(0, 6)}@x.test`);
  ok(r.status === 409 && re.test(r.body.error) && rows('SELECT count(*) n FROM access_invites')[0].n === n, `conta própria de aluno ${label}: 409 e nada é criado`);
}
ok((await entry(INA, 'resp-ina@x.test', 'guardian', 'Resp Ina')).status === 409, 'aluno inativo: nem convite de responsável');
ok((await entry(BIA, 'bia@x.test')).status === 201, 'aluno trancado (adulto) recebe convite');
{ const c = (await entry(CAIO, 'caio@x.test')).body;
  raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(yearsAgo(16), CAIO);
  ok((await call('POST', `/api/admin/invites/${c.invite.id}/reissue`, { cookie: admin, body: {} })).status === 409, 'data de nascimento corrigida para menor: reemissão da conta própria recusada');
  const r = await accept(c.token);
  ok(r.status === 200 && r.body.session === false && r.body.motivo === 'politica_etaria_pendente', 'o link já emitido cria a conta, mas a sessão não abre (a idade é conferida de novo)');
  ok((await view(CAIO)).body.accounts[0].motivo === 'politica_etaria_pendente', 'a situação mostra o motivo do bloqueio');
  raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(yearsAgo(35), CAIO); }

console.log('-- responsável --');
let maeCk;
{ const a = (await entry(TEO, 'mae@x.test', 'guardian', 'Mae Responsavel')).body, b = (await entry(LIA, 'MAE@x.test', 'guardian', 'Mae Responsavel')).body;
  const r = await accept(b.token); maeCk = r.cookie;
  ok(r.status === 200 && (await pme(maeCk)).body.students.map(s => s.name).sort().join() === 'Lia Kids,Teo Adolescente', 'responsável convidado para dois filhos: um aceite vale para os dois');
  ok((await accept(a.token)).status === 410, 'o outro link do mesmo e-mail foi aceito junto (não serve de novo)'); }
{ const r = await entry(ANA, 'mae@x.test', 'guardian', 'Outro Nome');
  ok(r.status === 200 && r.body.linked === true && !r.body.token && (await pme(maeCk)).body.students.length === 3 && accOf('mae@x.test').name === 'Mae Responsavel',
    'responsável já ativo ganha mais um aluno na hora: sem link, sem trocar a senha nem o nome');
  ok((await entry(ANA, 'mae@x.test', 'guardian', 'Mae')).body.already_linked === true, 'vincular de novo: avisa que já estava vinculado'); }
ok((await entry(TEO, 'ana@x.test', 'guardian', 'Ana')).status === 409, 'e-mail de uma conta de aluno usado como responsável: 409');
ok((await entry(CAIO, 'mae@x.test')).status === 409, 'e-mail de responsável usado como conta de aluno: 409');
ok((await entry(ANA, 'ana2@x.test')).status === 409, 'segunda conta própria para o mesmo aluno: 409');
{ const s = student('Duda Adulta', yearsAgo(27)); ok((await entry(s, 'duda1@x.test')).status === 201 && (await entry(s, 'duda2@x.test')).status === 409, 'segundo convite de conta própria pendente com outro e-mail: 409'); }

console.log('-- validação do corpo --');
for (const [b, label] of [[{ kind: 'outro', target_role: 'student', email: 'z@x.test', student_id: CAIO }, 'tipo desconhecido'], [{ kind: 'entry', target_role: 'dono', email: 'z@x.test', student_id: CAIO }, 'perfil desconhecido'],
  [{ kind: 'entry', target_role: 'student', email: 'sem-arroba', student_id: CAIO }, 'e-mail inválido'], [{ kind: 'entry', target_role: 'student', email: 'z@x.test' }, 'sem aluno']]) {
  ok((await issue(b)).status === 400, `${label}: 400`);
}
ok((await call('POST', '/api/admin/invites', { cookie: admin, csrf: false, body: { kind: 'entry', target_role: 'student', email: 'csrf@x.test', student_id: CAIO } })).status === 403, 'sem x-tatame (CSRF): recusado');

console.log('-- reemissão e recuperação --');
{ const s = student('Gil Adulto', yearsAgo(29)), c1 = (await entry(s, 'gil@x.test')).body;
  const r2 = await call('POST', `/api/admin/invites/${c1.invite.id}/reissue`, { cookie: admin, body: {} });
  ok(r2.status === 201 && r2.body.token !== c1.token && (await accept(c1.token)).status === 410 && (await accept(r2.body.token)).status === 200, 'reemitir: link novo, o anterior deixa de valer'); }
{ const old = (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW } })).cookie;
  const r = await issue({ kind: 'recovery', target_role: 'student', email: 'ana@x.test' });
  ok(r.status === 201 && (await pme(old)).status === 200, 'emitir recuperação não derruba a sessão (quem perdeu a senha ainda não usou o link)');
  const a = await accept(r.body.token, PW2);
  ok(a.status === 200 && (await pme(old)).status === 401 && (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW } })).status === 401, 'usar o link de recuperação troca a senha e encerra as sessões antigas'); }

console.log('-- revogação --');
const linkOf = (acc, sid) => rows('SELECT * FROM portal_links WHERE account_id = ? AND student_id = ? AND revoked_at IS NULL', acc, sid)[0];
const revokeLink = (id, cookie = admin) => call('POST', `/api/portal/links/${id}/revoke`, { cookie });
const revokeAcc = (id, cookie = admin) => call('POST', `/api/portal/accounts/${id}/revoke`, { cookie });
{ const mae = accOf('mae@x.test'), l = linkOf(mae.id, ANA);
  ok((await revokeLink(l.id, prof)).status === 403, 'professor não revoga vínculo que não criou');
  ok((await revokeLink(l.id)).status === 200 && (await pme(maeCk)).body.students.length === 2, 'administrador revoga um vínculo: a sessão continua, com os outros filhos');
  await revokeLink(linkOf(mae.id, TEO).id); await revokeLink(linkOf(mae.id, LIA).id);
  ok((await pme(maeCk)).status === 401 && rows('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', mae.id)[0].n === 0, 'último vínculo revogado: sessões encerradas na hora'); }
{ const ana = accOf('ana@x.test'), ck = (await call('POST', '/api/portal/login', { body: { email: 'ana@x.test', password: PW2 } })).cookie;
  const pend = (await issue({ kind: 'recovery', target_role: 'student', email: 'ana@x.test' })).body;
  ok((await revokeAcc(ana.id)).status === 200 && (await pme(ck)).status === 401, 'administrador desativa a conta: a sessão aberta cai');
  ok(rows('SELECT revoked_at FROM access_invites WHERE id = ?', pend.invite.id)[0].revoked_at && (await accept(pend.token, 'outra-senha-nova-9')).status === 410
    && accOf('ana@x.test').active === 0, 'o link de recuperação pendente cai junto: nada reativa a conta desativada');
  ok((await entry(ANA, 'ana@x.test')).status === 409, 'o e-mail da conta desativada não volta por um convite novo');
  ok((await view(ANA)).body.self_invite.allowed === true && (await entry(ANA, 'ana.nova@x.test')).status === 201, 'nova conta própria com outro e-mail: permitido'); }

console.log('-- isolamento --');
{ const s = student('Fabi Adulta', yearsAgo(31)), inv = (await entry(s, 'fabi@x.test')).body, pck = (await accept(inv.token)).cookie;
  const acc = accOf('fabi@x.test');
  for (const [m, p] of [['GET', `/api/students/${s}/portal`], ['GET', '/api/admin/invites'], ['POST', '/api/admin/invites'], ['POST', `/api/portal/accounts/${acc.id}/revoke`], ['POST', `/api/portal/links/${linkOf(acc.id, s).id}/revoke`], ['GET', '/api/state']])
    ok((await call(m, p, { cookie: pck, body: m === 'POST' ? {} : undefined })).status === 401, `cookie do portal não autentica rota da equipe: ${m} ${p.replace(/[0-9a-f-]{36}/g, ':id')}`);
  ok((await call('GET', '/api/portal/me', { cookie: prof })).status === 401, 'cookie da equipe não autentica no portal');
  ok((await call('POST', '/api/admin/invites', { body: { kind: 'entry', target_role: 'guardian', email: 'anon@x.test', student_id: s } })).status === 401, 'sem sessão: ninguém emite convite');
  const a = await call('POST', '/api/portal/accounts', { body: { kind: 'student', email: 'pub@x.test' } }), b = await call('POST', '/api/portal/signup', { body: { email: 'pub@x.test' } });
  ok(a.status === 401 && b.status === 401 && !accOf('pub@x.test'), 'não existe rota de cadastro público do portal'); }
{ const s = rows("SELECT count(*) n, sum(role = 'admin') a FROM staff")[0]; ok(s.n === staffBefore.n && s.a === staffBefore.a, 'nenhum fluxo do portal cria conta da equipe ou administrador'); }

console.log('\nportal_staff: tudo certo');
