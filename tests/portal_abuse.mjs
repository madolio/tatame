// Portal do Aluno, P10: abuso e fechamento. Enumeração, limites de tentativa, convites, sessões, isolamento, erros e auditoria.
// Cada bloco documenta o risco testado. Os limites reais do Worker são usados (nada é afrouxado para o teste).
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
let ipN = 0;
const freshIp = () => { ++ipN; return `10.${(ipN >> 8) & 255}.${ipN & 255}.7`; };   // uma rede /24 diferente por chamada
const call = async (method, path, { body, cookie = '', ip = freshIp(), csrf = true, rawBody } = {}) => {
  const headers = { 'content-type': 'application/json', cookie, 'cf-connecting-ip': ip };
  if (csrf) headers['x-tatame'] = '1';
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers, body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };
const count = (sql, ...a) => raw.prepare(sql).get(...a).n;
const PW = 'luta-limpa-2026', PW2 = 'guarda-fechada-77';

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
const stu = async (name, birth) => (await call('POST', '/api/students', { cookie: admin, body: { name, birth_date: birth, start_date: '2024-01-01' } })).body.student.id;
const issue = async (sid, body) => (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body })).body.issued;
const activate = (email, code, password = PW, ip) => call('POST', '/api/portal/activate', { body: { email, code, password }, ip });
const login = (email, password = PW, ip) => call('POST', '/api/portal/login', { body: { email, password }, ip });
const accId = email => raw.prepare('SELECT id FROM portal_accounts WHERE email = ?').get(email).id;
const ANA = await stu('Ana Adulta', yearsAgo(30)), BETO = await stu('Beto Adulto', yearsAgo(33)), TEO = await stu('Teo Menor', yearsAgo(14));
const anaCode = (await issue(ANA, { kind: 'student', email: 'ana@x.test' })).code;
const anaCk = (await activate('ana@x.test', anaCode)).cookie;
const betoCode = (await issue(BETO, { kind: 'student', email: 'beto@x.test' })).code;   // fica pendente (conta não ativada)
const maeCk = (await activate('mae@x.test', (await issue(TEO, { kind: 'guardian', email: 'mae@x.test', name: 'Mae' })).code)).cookie;
ok(/^tatame_pid=/.test(anaCk) && /^tatame_pid=/.test(maeCk), 'cenário pronto: aluna adulta e responsável ativas, uma conta com convite pendente');

// ================= enumeração =================
console.log('-- enumeração de contas --');
{ const ip = freshIp();
  const r = [await login('ninguem@x.test', 'qualquer-senha-1', ip), await login('ana@x.test', 'senha-errada-12', ip), await login('beto@x.test', 'qualquer-senha-1', ip)];
  raw.prepare("UPDATE portal_accounts SET active = 0 WHERE email = 'mae@x.test'").run();
  r.push(await login('mae@x.test', PW, ip));
  raw.prepare("UPDATE portal_accounts SET active = 1 WHERE email = 'mae@x.test'").run();
  ok(r.every(x => x.status === 401 && x.text === r[0].text), 'login: e-mail inexistente, senha errada, conta não ativada e conta desativada (com a senha certa) = mesma resposta 401'); }
{ const ip = freshIp();
  const r = [await activate('ninguem@x.test', betoCode, PW, ip), await activate('beto@x.test', 'ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-ZZZZZ-Z', PW, ip), await activate('ana@x.test', anaCode, PW2, ip), await activate('ana@x.test', 'curto', PW, ip)];
  ok(r.every(x => x.status === 400 && x.text === r[0].text), 'ativação: e-mail inexistente, código errado, convite já usado e código curto = mesma resposta 400'); }
{ const nf = await call('GET', `/api/portal/students/${randomUUID()}`, { cookie: anaCk }), other = await call('GET', `/api/portal/students/${BETO}`, { cookie: anaCk });
  ok(nf.status === 404 && other.status === 404 && nf.text === other.text, 'aluno de outra conta e aluno inexistente = mesma resposta 404'); }

// ================= limites =================
console.log('-- limites de tentativa --');
{ const ip = freshIp(); let r;
  for (let i = 0; i < 8; i++) r = await login('ana@x.test', 'errada-' + i + '-xx', ip);
  r = await login('ana@x.test', PW, ip);
  ok(r.status === 429, 'login: 8 erros do mesmo e-mail e rede bloqueiam até a senha certa (429)'); }
{ // Cada tentativa vem de uma rede diferente. O e-mail já tem 1 erro do bloco de enumeração: a 20ª falha acumulada fecha a conta.
  const st = []; for (let i = 0; i < 20; i++) st.push((await login('beto@x.test', 'errada-' + i + '-xx')).status);
  ok(st.filter(s => s === 401).length === 19 && st.at(-1) === 429 && (await login('beto@x.test', 'qualquer-coisa-9')).status === 429, 'login: 20 erros para a mesma conta, de redes diferentes, bloqueiam a conta (429)'); }
{ const ip = freshIp(); let last;
  for (let i = 0; i < 30; i++) last = await login(`x${i}@x.test`, 'qualquer-senha-1', ip);
  ok(last.status === 401 && (await login('ana@x.test', PW, ip)).status === 429, 'login: 30 erros da mesma rede, com e-mails variados, bloqueiam a rede (429)'); }
{ const ip = freshIp(); let r;
  for (let i = 0; i < 30; i++) r = await activate(`y${i}@x.test`, 'AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-' + (i % 9), PW, ip);
  ok((await activate('beto@x.test', betoCode, PW, ip)).status === 429, 'ativação: 30 erros da mesma rede bloqueiam a rede, nem o código certo passa (429)');
  ok(count("SELECT count(*) n FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL", accId('beto@x.test')) === 1, '...e o convite certo continua pendente'); }

// ================= convites =================
console.log('-- convites --');
{ const old = (await issue(BETO, { account_id: accId('beto@x.test') })).code, neu = (await issue(BETO, { account_id: accId('beto@x.test') })).code;
  ok((await activate('beto@x.test', old)).status === 400, 'convite substituído por outro: o código antigo não ativa');
  ok((await activate('beto@x.test', neu)).status === 200, 'o código mais recente ativa');
  ok((await activate('beto@x.test', neu, PW2)).status === 400, 'e não serve de novo (uso único)'); }
{ const c = (await issue(BETO, { account_id: accId('beto@x.test') })).code;
  raw.prepare('UPDATE portal_invites SET expires_at = ? WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL').run(new Date(Date.now() - 1000).toISOString(), accId('beto@x.test'));
  ok((await activate('beto@x.test', c, PW2)).status === 400, 'convite de recuperação vencido não troca a senha'); }
{ const rows = raw.prepare('SELECT code_hash FROM portal_invites').all();
  ok(rows.every(r => /^[0-9a-f]{64}$/.test(r.code_hash)) && rows.length >= 5, 'no banco, todo convite é só hash'); }

// ================= sessões =================
console.log('-- sessões --');
{ const a = (await login('ana@x.test', PW)).cookie, b = (await login('ana@x.test', PW)).cookie;
  ok((await call('POST', '/api/portal/logout-all', { cookie: a })).status === 200, 'sair de todos os aparelhos');
  ok((await call('GET', '/api/portal/me', { cookie: a })).status === 401 && (await call('GET', '/api/portal/me', { cookie: b })).status === 401 && (await call('GET', '/api/portal/me', { cookie: anaCk })).status === 401,
    'todas as sessões da conta caem, inclusive a da ativação'); }
{ const a = (await login('ana@x.test', PW)).cookie, b = (await login('ana@x.test', PW)).cookie;
  const r = await call('POST', '/api/portal/password', { cookie: a, body: { current: PW, password: PW2 } });
  ok(r.status === 200 && (await call('GET', '/api/portal/me', { cookie: b })).status === 401 && (await call('GET', '/api/portal/me', { cookie: a })).status === 401 && (await call('GET', '/api/portal/me', { cookie: r.cookie })).status === 200,
    'troca de senha: sessões antigas caem (inclusive a que pediu); só a sessão nova devolvida vale');
  await call('POST', '/api/portal/password', { cookie: r.cookie, body: { current: PW2, password: PW } }); }
{ const ck = (await login('ana@x.test', PW)).cookie;
  await call('POST', '/api/portal/logout', { cookie: ck });
  ok((await call('GET', '/api/portal/me', { cookie: ck })).status === 401, 'cookie de sessão encerrada não volta a valer (replay)'); }
{ const forged = 'tatame_pid=' + 'a'.repeat(64), junk = 'tatame_pid=../../x', staffLike = admin.replace(/^[^=]+=/, 'tatame_pid=');
  ok([forged, junk, staffLike].every(c => c), 'tokens forjados preparados');
  for (const c of [forged, junk, staffLike]) ok((await call('GET', '/api/portal/me', { cookie: c })).status === 401, 'token inválido ou da equipe no cookie do portal: 401 (' + c.slice(11, 19) + '…)'); }
// Sessões sem limite: quem tem a senha poderia criar sessões sem fim (cada login = uma linha). Agora: as mais antigas saem.
{ const acc = accId('ana@x.test'), cks = [];
  for (let i = 0; i < 15; i++) cks.push((await login('ana@x.test', PW)).cookie);
  const nSess = count('SELECT count(*) n FROM portal_sessions WHERE account_id = ?', acc);
  ok(nSess === 10, `no máximo 10 sessões por conta: o 11º login em diante descarta as mais antigas (existentes: ${nSess})`);
  ok((await call('GET', '/api/portal/me', { cookie: cks[0] })).status === 401 && (await call('GET', '/api/portal/me', { cookie: cks[14] })).status === 200, 'a sessão mais antiga cai, a mais nova vale'); }

// ================= isolamento entre contextos =================
console.log('-- isolamento --');
const ana2 = (await login('ana@x.test', PW)).cookie;
for (const [m, p, b] of [['GET', '/api/state'], ['GET', '/api/me'], ['GET', `/api/students/${ANA}`], ['GET', '/api/students/export'], ['POST', '/api/staff', { name: 'X', email: 'x@x.test', password: 'senha-forte-1', role: 'admin' }],
  ['GET', `/api/students/${ANA}/portal`], ['POST', `/api/students/${ANA}/portal/invite`, { kind: 'guardian', email: 'z@x.test', name: 'Z' }], ['POST', `/api/portal/accounts/${accId('ana@x.test')}/revoke`], ['GET', '/api/agenda?from=' + today + '&to=' + today]])
  ok((await call(m, p, { cookie: ana2, body: b })).status === 401, `cookie do portal não abre rota da equipe: ${m} ${p.replace(/[0-9a-f-]{36}/g, ':id').split('?')[0]}`);
ok(count("SELECT count(*) n FROM staff WHERE email = 'x@x.test'") === 0, 'nenhuma conta da equipe criada pelo portal');
for (const p of ['/api/portal/me', `/api/portal/students/${ANA}`, `/api/portal/students/${ANA}/progress`]) ok((await call('GET', p, { cookie: admin })).status === 401, `cookie da equipe não abre o portal: ${p.replace(/[0-9a-f-]{36}/g, ':id')}`);
{ const both = await call('GET', `/api/portal/students/${TEO}`, { cookie: `${ana2}; ${admin}` });
  ok(both.status === 404, 'com os dois cookies juntos, vale só a sessão do portal (Ana não lê o Teo)'); }

// ================= revogação e exclusão =================
console.log('-- revogação e exclusão --');
{ const link = raw.prepare("SELECT id FROM portal_links WHERE student_id = ? AND revoked_at IS NULL").get(TEO).id;
  await call('POST', `/api/portal/links/${link}/revoke`, { cookie: admin });
  ok((await call('GET', `/api/portal/students/${TEO}`, { cookie: maeCk })).status === 401 && (await login('mae@x.test', PW)).status === 403, 'vínculo revogado: sessão aberta cai e o login é recusado'); }
{ const s = await stu('Caio Removido', yearsAgo(40)); const ck = (await activate('caio@x.test', (await issue(s, { kind: 'student', email: 'caio@x.test' })).code)).cookie;
  const pv = await call('GET', `/api/students/${s}/delete-preview`, { cookie: admin });
  ok((await call('DELETE', `/api/students/${s}`, { cookie: admin, body: { preview_token: pv.body.preview_token } })).status === 200, 'equipe exclui o aluno (sem histórico)');
  ok(count('SELECT count(*) n FROM portal_links WHERE student_id = ?', s) === 0 && (await call('GET', '/api/portal/me', { cookie: ck })).status === 401, 'vínculos somem junto e a sessão da conta cai (sem vínculo)'); }

// ================= erros =================
console.log('-- respostas de erro --');
{ const bads = [await call('POST', '/api/portal/login', { rawBody: '{nao-e-json' }), await call('POST', '/api/portal/login', { rawBody: JSON.stringify({ email: 'a@x.test', password: 'x'.repeat(300 * 1024) }) }),
    await call('POST', '/api/portal/login', { body: { email: ['a'], password: { $ne: 1 } } }), await call('GET', '/api/portal/students/%27%20OR%201%3D1--', { cookie: ana2 }),
    await call('POST', '/api/portal/login', { body: { email: 'a@x.test', password: 'x' }, csrf: false })];
  ok(bads.every(r => r.status >= 400 && r.status < 500), 'corpo inválido, gigante, tipos errados, id injetado e falta de x-tatame: 4xx (nunca 500): ' + bads.map(r => r.status).join(','));
  ok(bads.every(r => !/at |\.js|sqlite|SELECT|stack|Error:/i.test(r.text)), 'nenhuma resposta de erro traz pilha, SQL ou caminho de arquivo'); }

// ================= auditoria =================
console.log('-- auditoria --');
// Negação de acesso: só acontece com credencial válida, mas quem tem a senha de uma conta barrada poderia repetir sem fim.
{ const m = await stu('Mia Quinze', yearsAgo(15)); const acc = randomUUID(), code = 'MMMMM-MMMMM-MMMMM-MMMMM-MMMMM-M';
  raw.prepare("INSERT INTO portal_accounts (id, kind, name, email) VALUES (?, 'student', 'Mia Quinze', 'mia@x.test')").run(acc);
  raw.prepare("INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?, ?, ?, 'self')").run(randomUUID(), acc, m);
  raw.prepare('INSERT INTO portal_invites (id, account_id, code_hash, expires_at) VALUES (?, ?, ?, ?)').run(randomUUID(), acc, createHash('sha256').update('tatame-portal-invite:' + normalizeCode(code)).digest('hex'), new Date(Date.now() + 3600e3).toISOString());
  for (let i = 0; i < 25; i++) assert.equal((await activate('mia@x.test', code)).status, 403);
  const n = count("SELECT count(*) n FROM audit_log WHERE event = 'portal_access_denied' AND json_extract(detail, '$.conta') = ?", acc);
  ok(n === 1, `25 ativações barradas (política etária) com o código certo: 1 evento por 15 min, não 25 (gravados: ${n})`);
  ok(count("SELECT count(*) n FROM portal_invites WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL", acc) === 1, 'o convite continua pendente (a regra não consome o convite)'); }
{ for (let i = 0; i < 25; i++) await login('mae@x.test', PW);
  const n = count("SELECT count(*) n FROM audit_log WHERE event = 'portal_access_denied' AND json_extract(detail, '$.conta') = ? AND json_extract(detail, '$.etapa') = 'login'", accId('mae@x.test'));
  ok(n === 1, `25 logins de conta sem vínculo: 1 evento por 15 min (gravados: ${n})`); }
{ const evs = raw.prepare("SELECT event FROM audit_log WHERE event LIKE 'portal_%' GROUP BY event").all().map(r => r.event).sort();
  for (const e of ['portal_activated', 'portal_activation_failed', 'portal_login_ok', 'portal_login_failed', 'portal_password_changed', 'portal_sessions_revoked', 'portal_access_denied', 'portal_invite_created', 'portal_link_created', 'portal_link_revoked'])
    ok(evs.includes(e), 'evento registrado: ' + e); }
{ const all = JSON.stringify(raw.prepare('SELECT * FROM audit_log').all());
  const secrets = [PW, PW2, anaCode, normalizeCode(anaCode), betoCode, 'ana@x.test', 'mae@x.test', 'beto@x.test', 'Ana Adulta', 'Mia Quinze', anaCk.slice(11), ana2.slice(11)];
  const leaked = secrets.filter(s => all.includes(s));
  ok(leaked.length === 0, 'auditoria sem senha, código, token, e-mail ou nome' + (leaked.length ? ': ' + leaked.join(', ') : '')); }

console.log('\nportal_abuse: tudo certo');
