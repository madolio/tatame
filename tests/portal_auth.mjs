// Portal do Aluno: ativação pelo LINK de convite (72h, uso único), login, sessão própria, troca de senha, encerrar sessões, auditoria e abuso.
// As contas e vínculos de partida são criados direto no banco; o acesso nasce do link emitido pela Gestão de Convites (/api/admin/invites)
// e aceito em /api/invites/public/consume. O convite por código (portal/invite + portal/activate) foi desativado e responde 410.
import assert from 'node:assert';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { generateCode as inviteCode, normalizeCode } from '../tools/reset-code.mjs';

const W = (await import('../web/_worker.js')).default;
const DB = makeD1();
DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url))); DB.load(fileURLToPath(new URL('../db/seed_tecnicas.sql', import.meta.url)));
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const raw = DB.raw;
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
let ipSeq = 1;
const call = async (method, path, { body, cookie = '', ip = '198.51.100.1', csrf = true } = {}) => {
  const headers = { 'content-type': 'application/json', cookie, 'cf-connecting-ip': ip };
  if (csrf) headers['x-tatame'] = '1';
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const sc = r.headers.get('set-cookie') || '';
  return { status: r.status, body: await r.json().catch(() => null), setCookie: sc, cookie: sc.split(';')[0] };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const yearsAgo = (y, extraDays = 0) => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D) - extraDays * 864e5).toISOString().slice(0, 10); };
const hash = code => createHash('sha256').update('tatame-portal-invite:' + normalizeCode(code)).digest('hex');
const audits = ev => raw.prepare('SELECT * FROM audit_log WHERE event = ? ORDER BY id').all(ev);

// ---------- cenário: academia, alunos e contas do portal ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const staffCk = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
const ADMIN = raw.prepare("SELECT id FROM staff WHERE email = 'admin@x.test'").get().id;
const student = (name, birth, status = 'ativo') => { const id = randomUUID(); raw.prepare("INSERT INTO students (id, name, birth_date, start_date, belt_since, degree_since, status) VALUES (?,?,?,?,?,?,?)").run(id, name, birth, '2025-01-01', '2025-01-01', '2025-01-01', status); return id; };
const account = (kind, email, name) => { const id = randomUUID(); raw.prepare('INSERT INTO portal_accounts (id, kind, name, email, created_by) VALUES (?,?,?,?,?)').run(id, kind, name, email, ADMIN); return id; };
const link = (acc, stu, relation) => { const id = randomUUID(); raw.prepare('INSERT INTO portal_links (id, account_id, student_id, relation, created_by) VALUES (?,?,?,?,?)').run(id, acc, stu, relation, ADMIN); return id; };
const invite = (acc, { hours = 72, attempts = 0 } = {}) => { const code = inviteCode(); raw.prepare('INSERT INTO portal_invites (id, account_id, code_hash, expires_at, attempts, created_by) VALUES (?,?,?,?,?,?)').run(randomUUID(), acc, hash(code), new Date(Date.now() + hours * 3600e3).toISOString(), attempts, ADMIN); return code; };
const pendingOf = acc => raw.prepare('SELECT * FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL').get(acc);

const ANA = student('Ana Adulta', yearsAgo(30)), TEO = student('Teo Adolescente', yearsAgo(15)), SEM = student('Sem Nascimento', null);
const DEZ = student('Dezoito Hoje', yearsAgo(18)), QUASE = student('Quase Dezoito', yearsAgo(18, -1)), INA = student('Ina Inativa', yearsAgo(40), 'inativo');
const BIA = student('Bia Trancada', yearsAgo(25), 'trancado');
const aAna = account('student', 'ana@x.test', 'Ana Adulta'); link(aAna, ANA, 'self');
const aTeo = account('student', 'teo@x.test', 'Teo Adolescente'); link(aTeo, TEO, 'self');
const aSem = account('student', 'sem@x.test', 'Sem Nascimento'); link(aSem, SEM, 'self');
const aDez = account('student', 'dez@x.test', 'Dezoito Hoje'); link(aDez, DEZ, 'self');
const aQuase = account('student', 'quase@x.test', 'Quase Dezoito'); link(aQuase, QUASE, 'self');
const aIna = account('student', 'ina@x.test', 'Ina Inativa'); link(aIna, INA, 'self');
const aBia = account('student', 'bia@x.test', 'Bia Trancada'); link(aBia, BIA, 'self');
const aMae = account('guardian', 'mae@x.test', 'Mae Responsavel'); link(aMae, TEO, 'guardian'); link(aMae, ANA, 'guardian');
const aSolta = account('guardian', 'solta@x.test', 'Conta Sem Vinculo');
const PW = 'luta-limpa-2026', PW2 = 'guarda-fechada-77';
const login = (email, password = PW, ip) => call('POST', '/api/portal/login', { body: { email, password }, ip });
const me = cookie => call('GET', '/api/portal/me', { cookie });
const issue = body => call('POST', '/api/admin/invites', { cookie: staffCk, body });
const entry = async (email, sid, role = 'student', name) => { const r = await issue({ kind: 'entry', target_role: role, email, student_id: sid, ...(name ? { name } : {}) }); assert.equal(r.status, 201, 'emissão ' + JSON.stringify(r.body)); return r.body; };
const accept = (token, password = PW, ip, extra = {}) => call('POST', '/api/invites/public/consume', { body: { token, password, ...extra }, ip });
const invRow = id => raw.prepare('SELECT * FROM access_invites WHERE id = ?').get(id);

// ================= convite por código: desativado =================
console.log('-- convite por código desativado --');
{ const a = await call('POST', '/api/portal/activate', { body: { email: 'ana@x.test', code: 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-A', password: PW } });
  const b = await call('POST', `/api/students/${ANA}/portal/invite`, { cookie: staffCk, body: { kind: 'student', email: 'ana@x.test' } });
  ok(a.status === 410 && b.status === 410 && /link/.test(a.body.error) && /link/.test(b.body.error), 'ativação e emissão por código respondem 410 e apontam para o link de 72h');
  ok(raw.prepare('SELECT count(*) n FROM portal_invites').get().n === 0, 'nenhum código novo é gravado'); }

// ================= ativação pelo link =================
console.log('-- ativação pelo link de 72h --');
let inv = await entry('ana@x.test', ANA);
{ const r = await accept(inv.token, 'curta'); ok(r.status === 400 && /entre 10 e 128/.test(r.body.error) && !invRow(inv.invite.id).used_at, 'senha fora da política: 400 antes de usar o link (continua válido)'); }
{ const r = await accept('f'.repeat(64)); ok(r.status === 404, 'token inexistente: 404'); }
{ const r = await accept('curto'); ok(r.status === 400, 'token curto: 400'); }
let anaCk;
{ const r = await accept(inv.token, PW); anaCk = r.cookie;
  ok(r.status === 200 && r.body.session === true && /^tatame_pid=[0-9a-f]{64}$/.test(r.cookie), 'link certo: 200 e cookie de sessão do portal (a pessoa já entra)');
  ok(/Path=\/api\/portal;/.test(r.setCookie) && /HttpOnly/.test(r.setCookie) && /Secure/.test(r.setCookie) && /SameSite=Strict/.test(r.setCookie) && /Max-Age=1209600/.test(r.setCookie), 'cookie restrito a /api/portal, HttpOnly, Secure, SameSite=Strict, 14 dias');
  const a = raw.prepare('SELECT * FROM portal_accounts WHERE id = ?').get(aAna);
  ok(a.pass_hash && a.pass_salt && a.activated_at && invRow(inv.invite.id).used_at, 'conta ativada (senha com sal, activated_at) e link marcado como usado'); }
{ const r = await accept(inv.token, 'outra-senha-boa-1'); ok(r.status === 410 && (await login('ana@x.test')).status === 200, 'link reusado: 410, senha não muda'); }
{ const x = await entry('bia@x.test', BIA); raw.prepare('UPDATE access_invites SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), x.invite.id);
  ok((await accept(x.token)).status === 410, 'link vencido (72h): 410');
  const y = await entry('bia@x.test', BIA); await call('POST', `/api/admin/invites/${y.invite.id}/revoke`, { cookie: staffCk, body: {} });
  ok((await accept(y.token)).status === 410, 'link revogado pela equipe: 410'); }

console.log('-- aceite simultâneo --');
{ const x = await entry('bia@x.test', BIA);
  const [r1, r2] = await Promise.all([accept(x.token, PW, '192.0.2.1'), accept(x.token, PW2, '192.0.2.2')]);
  ok([r1, r2].filter(r => r.status === 200).length === 1 && [r1, r2].some(r => r.status === 410), 'dois aceites ao mesmo tempo com o mesmo link: exatamente um vence');
  ok(raw.prepare('SELECT count(*) n FROM portal_sessions WHERE account_id = ?').get(aBia).n === 1, 'só uma sessão aberta'); }

// ================= política etária (fechada até a decisão) =================
console.log('-- política etária pendente: falha fechada na emissão --');
for (const [sid, email, re, label] of [[TEO, 'teo@x.test', /menores de 18/, 'aluno de 15 anos'], [QUASE, 'quase@x.test', /menores de 18/, 'aluno que faz 18 amanhã'], [SEM, 'sem@x.test', /data de nascimento/, 'aluno sem data de nascimento'], [INA, 'ina@x.test', /inativo/i, 'aluno inativo']]) {
  const r = await issue({ kind: 'entry', target_role: 'student', email, student_id: sid });
  ok(r.status === 409 && re.test(r.body.error) && !r.body.token, `conta própria de ${label}: convite recusado (409), nenhum link gerado`);
}
{ const x = await entry('dez@x.test', DEZ); ok((await accept(x.token)).status === 200, 'aluno que faz 18 anos hoje: recebe o link e ativa'); }
let maeCk;
{ const x = await entry('mae@x.test', TEO, 'guardian', 'Mae Responsavel'), r = await accept(x.token); maeCk = r.cookie;
  const m = await me(maeCk);
  ok(r.status === 200 && m.body.students.map(s => s.name).join() === 'Ana Adulta,Teo Adolescente', 'responsável ativa e vê os dois alunos vinculados (inclusive o menor de idade)'); }

// ================= login =================
console.log('-- login --');
{ const r = await login('ana@x.test', PW, '198.51.100.20'); ok(r.status === 200 && /^tatame_pid=/.test(r.cookie), 'login certo: 200 e nova sessão'); }
{ const a = await login('ana@x.test', 'senha-errada-1', '198.51.100.21'), b = await login('ninguem-aqui@x.test', 'senha-errada-1', '198.51.100.21'), c = await login('solta@x.test', 'qualquer-coisa-1', '198.51.100.21');
  ok(a.status === 401 && b.status === 401 && c.status === 401 && a.body.error === b.body.error && b.body.error === c.body.error, 'senha errada, e-mail inexistente e conta não ativada: mesma resposta 401'); }
{ let r; for (let i = 0; i < 8; i++) r = await login('ana@x.test', 'errada-' + i + '-xyz', '198.51.100.30');
  ok(r.status === 401 && (await login('ana@x.test', PW, '198.51.100.30')).status === 429, '8 erros do mesmo e-mail e rede: bloqueado por 15 minutos (até a senha certa)');
  ok((await login('ana@x.test', PW, '198.51.100.31')).status === 200, 'de outra rede, o dono continua entrando');
  ok(audits('portal_login_failed').some(e => JSON.parse(e.detail).limites.includes('par')), 'portal_login_failed registrado ao atingir o limite'); }
{ raw.prepare("UPDATE students SET birth_date = ? WHERE id = ?").run(yearsAgo(16), DEZ);
  const r = await login('dez@x.test', PW, '198.51.100.40');
  ok(r.status === 403 && audits('portal_access_denied').some(e => { const d = JSON.parse(e.detail); return d.conta === aDez && d.etapa === 'login'; }), 'data de nascimento corrigida para menor: login recusado (403) e auditado');
  raw.prepare("UPDATE students SET birth_date = ? WHERE id = ?").run(yearsAgo(18), DEZ); }

// ================= sessão e isolamento =================
console.log('-- sessão --');
{ const m = await me(anaCk);
  ok(m.status === 200 && JSON.stringify(Object.keys(m.body).sort()) === '["account","finance","students","terms"]' && m.body.finance === false && JSON.stringify(m.body.terms) === '{"required":false,"pending":0}'   /* 018: só o resumo do termo (exigido? quantos aceites pendentes), nada de dado de saúde */ && JSON.stringify(Object.keys(m.body.account).sort()) === '["kind","name"]'
    && m.body.students.length === 1 && JSON.stringify(Object.keys(m.body.students[0]).sort()) === '["id","name"]' && m.body.students[0].id === ANA, '/api/portal/me: só nome e tipo da conta e id/nome do próprio aluno (projeção fechada)');
  ok(!JSON.stringify(m.body).includes('@'), '/api/portal/me não devolve e-mail'); }
ok((await me(staffCk)).status === 401, 'cookie da equipe não autentica no portal');
{ const tok = anaCk.split('=')[1];
  ok((await call('GET', '/api/me', { cookie: anaCk })).status === 401 && (await call('GET', '/api/state', { cookie: anaCk })).status === 401, 'cookie do portal não autentica nas rotas da equipe (/api/me, /api/state)');
  ok((await call('GET', '/api/state', { cookie: 'tatame_sid=' + tok })).status === 401, 'token do portal posto no cookie da equipe: 401 (tabelas separadas)');
  ok((await me('tatame_pid=' + 'f'.repeat(64))).status === 401 && (await me('tatame_pid=nao-hex')).status === 401, 'token forjado ou malformado: 401'); }
ok((await call('GET', '/api/portal/qualquer', { cookie: anaCk })).status === 404, 'rota desconhecida do portal com sessão: 404 (nunca cai nas rotas da equipe)');
ok((await call('POST', '/api/portal/logout-all', { cookie: anaCk, csrf: false })).status === 403, 'escrita sem o cabeçalho x-tatame (CSRF): 403');
{ const th = createHash('sha256').update(anaCk.split('=')[1]).digest('hex');
  raw.prepare('UPDATE portal_sessions SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() + 3 * 864e5).toISOString(), th);
  const r = await me(anaCk); ok(r.status === 200 && /^tatame_pid=/.test(r.cookie) && /Path=\/api\/portal/.test(r.setCookie), 'sessão a menos de 7 dias de vencer: renovada (novo Set-Cookie)');
  raw.prepare('UPDATE portal_sessions SET created_at = ? WHERE token_hash = ?').run(new Date(Date.now() - 61 * 864e5).toISOString(), th);
  ok((await me(anaCk)).status === 401 && !raw.prepare('SELECT 1 FROM portal_sessions WHERE token_hash = ?').get(th), 'sessão com mais de 60 dias: recusada e apagada'); }
{ const s = await login('ana@x.test', PW, '198.51.100.50'), th = createHash('sha256').update(s.cookie.split('=')[1]).digest('hex');
  raw.prepare('UPDATE portal_sessions SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() - 1000).toISOString(), th);
  ok((await me(s.cookie)).status === 401, 'sessão vencida por inatividade: 401'); }

console.log('-- acesso retirado durante a sessão --');
{ const s = (await login('dez@x.test', PW, '198.51.100.60')).cookie; ok((await me(s)).status === 200, 'sessão válida antes');
  const l = raw.prepare('SELECT id FROM portal_links WHERE account_id = ?').get(aDez).id;
  raw.prepare('UPDATE portal_links SET revoked_at = ?, revoked_by = ? WHERE id = ?').run(new Date().toISOString(), ADMIN, l);
  ok((await me(s)).status === 401, 'vínculo revogado pela equipe: a próxima requisição já é 401'); }
{ const s = (await login('mae@x.test', PW, '198.51.100.61')).cookie;
  raw.prepare("UPDATE students SET status = 'inativo' WHERE id = ?").run(TEO);
  ok((await me(s)).body.students.map(x => x.name).join() === 'Ana Adulta', 'aluno inativado some da lista do responsável na hora');
  raw.prepare("UPDATE students SET status = 'ativo' WHERE id = ?").run(TEO);
  raw.prepare('UPDATE portal_accounts SET active = 0 WHERE id = ?').run(aMae);
  ok((await me(s)).status === 401 && (await login('mae@x.test', PW, '198.51.100.62')).status === 401, 'conta desativada: sessão e login recusados');
  raw.prepare('UPDATE portal_accounts SET active = 1 WHERE id = ?').run(aMae); }
{ const s = (await login('bia@x.test', PW2, '198.51.100.63')).status === 200 ? 'PW2' : 'PW'; const ck = (await login('bia@x.test', s === 'PW2' ? PW2 : PW, '198.51.100.64')).cookie;
  ok((await me(ck)).status === 200, 'aluno trancado continua com acesso de leitura'); }

// ================= troca de senha, sair, sair de todos =================
console.log('-- senha e sessões --');
{ const s1 = (await login('ana@x.test', PW, '198.51.100.70')).cookie, s2 = (await login('ana@x.test', PW, '198.51.100.71')).cookie;
  const c = (await issue({ kind: 'recovery', target_role: 'student', email: 'ana@x.test' })).body;   // link de recuperação pendente que a troca de senha deve invalidar
  ok((await call('POST', '/api/portal/password', { cookie: s1, body: { current: 'errada-123456', password: PW2 } })).status === 400, 'troca de senha com a atual errada: 400');
  ok((await call('POST', '/api/portal/password', { cookie: s1, body: { current: PW, password: PW } })).status === 400, 'senha nova igual à atual: 400');
  ok((await call('POST', '/api/portal/password', { cookie: s1, body: { current: PW, password: 'ana@x.test' } })).status === 400, 'senha nova igual ao e-mail: 400');
  const r = await call('POST', '/api/portal/password', { cookie: s1, body: { current: PW, password: PW2 } });
  ok(r.status === 200 && /^tatame_pid=/.test(r.cookie) && r.cookie !== s1, 'troca de senha: 200 e sessão nova');
  ok((await me(s1)).status === 401 && (await me(s2)).status === 401 && (await me(r.cookie)).status === 200, 'todas as sessões antigas encerradas; só a nova vale');
  ok(invRow(c.invite.id).revoked_at && (await accept(c.token, 'mais-uma-senha-9')).status === 410, 'link de recuperação pendente invalidado pela troca de senha');
  ok((await login('ana@x.test', PW, '198.51.100.72')).status === 401 && (await login('ana@x.test', PW2, '198.51.100.72')).status === 200, 'senha antiga não entra mais; a nova entra');
  const d = audits('portal_password_changed').map(e => JSON.parse(e.detail)).at(-1); ok(d.conta === aAna && d.sessoes_encerradas && d.convites_invalidados, 'portal_password_changed auditado');
  anaCk = r.cookie; }
{ const ck = (await login('ana@x.test', PW2, '198.51.100.80')).cookie; let r;
  for (let i = 0; i < 5; i++) r = await call('POST', '/api/portal/password', { cookie: ck, body: { current: 'errada-' + i + '-abc', password: 'nova-senha-boa-5' } });
  ok(r.status === 400 && (await call('POST', '/api/portal/password', { cookie: ck, body: { current: PW2, password: 'nova-senha-boa-5' } })).status === 429, '5 conferências erradas da senha atual: a 6ª recebe 429');
  ok(audits('portal_password_change_failed').some(e => JSON.parse(e.detail).conta === aAna), 'portal_password_change_failed registrado'); }
{ const a = (await login('ana@x.test', PW2, '198.51.100.81')).cookie, b = (await login('ana@x.test', PW2, '198.51.100.82')).cookie;
  const r = await call('POST', '/api/portal/logout', { cookie: a });
  ok(r.status === 200 && /Max-Age=0/.test(r.setCookie) && (await me(a)).status === 401 && (await me(b)).status === 200, 'sair: encerra só esta sessão e apaga o cookie');
  const r2 = await call('POST', '/api/portal/logout-all', { cookie: b });
  ok(r2.status === 200 && /Max-Age=0/.test(r2.setCookie) && raw.prepare('SELECT count(*) n FROM portal_sessions WHERE account_id = ?').get(aAna).n === 0, 'sair de todos os aparelhos: nenhuma sessão da conta sobra');
  ok(audits('portal_sessions_revoked').some(e => JSON.parse(e.detail).conta === aAna), 'portal_sessions_revoked auditado'); }

console.log('-- recuperação de senha pelo link de 72h --');
{ const s = (await login('ana@x.test', PW2, '198.51.100.90')).cookie;
  const rec = await issue({ kind: 'recovery', target_role: 'student', email: 'ana@x.test' });
  const r = await accept(rec.body.token, 'recuperada-senha-1', '198.51.100.91');
  ok(rec.status === 201 && r.status === 200 && (await me(s)).status === 401 && (await login('ana@x.test', 'recuperada-senha-1', '198.51.100.92')).status === 200, 'link de recuperação: define senha nova e encerra as sessões antigas');
  ok(audits('invite_recovery_consumed').length >= 1, 'invite_recovery_consumed auditado');
  ok(raw.prepare('SELECT kind FROM portal_accounts WHERE id = ?').get(aAna).kind === 'student', 'a conta continua de aluno'); }
{ const rec = await issue({ kind: 'recovery', target_role: 'student', email: 'bia@x.test' });
  const r = await accept(rec.body.token, 'trocada-bia-01', undefined, { kind: 'guardian', active: 1, account_id: aAna, target_role: 'admin' });
  ok(r.status === 200 && raw.prepare('SELECT kind FROM portal_accounts WHERE id = ?').get(aBia).kind === 'student' && (await me(r.cookie)).body.students[0].id === BIA, 'aceite com kind/account_id/target_role no corpo: ignorados, a conta é a do link'); }

// ================= auditoria sem dados pessoais =================
console.log('-- auditoria --');
{ const rows = raw.prepare("SELECT * FROM audit_log WHERE event LIKE 'portal_%'").all();
  const text = JSON.stringify(rows);
  ok(rows.length > 0 && rows.every(r => r.actor_id === null && r.staff_id === null && r.target_type === null), 'eventos portal_* sem ator da equipe (actor_id/staff_id nulos): a conta vai no detail');
  ok(!/@x\.test|Adulta|Adolescente|Responsavel|luta-limpa|guarda-fechada|recuperada/.test(text), 'nenhum evento portal_* contém e-mail, nome ou senha');
  ok(!/[0-9A-Z]{5}-[0-9A-Z]{5}/.test(text), 'nenhum evento contém código de convite'); }

console.log('\nportal_auth: tudo certo');
