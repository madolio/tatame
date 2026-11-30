// Check-in pelo Portal (migração 007): o aluno solicita, a equipe confirma ou recusa.
// Cobre: janela de 30 min, isolamento entre contas, responsável, duplicidade, concorrência, permissão do professor, aula cancelada,
// presença só depois da confirmação e auditoria sem dados pessoais. Relógio controlado (fuso da academia: America/Sao_Paulo, UTC-3).
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const RealDate = Date;
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new RealDate());
let NOW = RealDate.parse(TODAY + 'T15:00:00Z');                    // 12:00 na academia
const at = hm => { const [h, m] = hm.split(':').map(Number); NOW = RealDate.parse(TODAY + 'T00:00:00Z') + ((h + 3) * 60 + m) * 60000; };
globalThis.Date = class extends RealDate { constructor(...a) { if (a.length === 0) super(NOW); else super(...a); } static now() { return NOW; } };

const W = comConviteLink((await import('../web/_worker.js')).default);
const DB = makeD1();
DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url))); DB.load(fileURLToPath(new URL('../db/seed_tecnicas.sql', import.meta.url)));
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const raw = DB.raw;
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
let ipN = 0;
const call = async (method, path, { body, cookie = '' } = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': `10.2.${++ipN % 250}.1` }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const one = (sql, ...a) => raw.prepare(sql).get(...a);
const n = (sql, ...a) => raw.prepare(sql).get(...a).n;
const WD = new RealDate(TODAY + 'T00:00:00Z').getUTCDay();

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
for (const [nm, e] of [['Prof Rafa', 'rafa@x.test'], ['Prof Bia', 'bia@x.test']]) await call('POST', '/api/staff', { cookie: admin, body: { name: nm, email: e, password: 'senhaprof1', role: 'professor' } });
const rafa = (await call('POST', '/api/login', { body: { email: 'rafa@x.test', password: 'senhaprof1' } })).cookie;
const bia = (await call('POST', '/api/login', { body: { email: 'bia@x.test', password: 'senhaprof1' } })).cookie;
const RAFA = one("SELECT id FROM staff WHERE email = 'rafa@x.test'").id, BIA = one("SELECT id FROM staff WHERE email = 'bia@x.test'").id;
const stu = async (name, birth) => (await call('POST', '/api/students', { cookie: admin, body: { name, birth_date: birth, start_date: '2024-01-01' } })).body.student.id;
const ANA = await stu('Ana Adulta', '1990-01-01'), BRUNO = await stu('Bruno Adulto', '1991-02-02'), CAIO = await stu('Caio Sem Conta', '1992-03-03');
const TEO = await stu('Teo Kids', '2016-05-05'), LU = await stu('Lu Kids', '2017-06-06');
const cls = async (name, st, en, instructor_id) => (await call('POST', '/api/classes', { cookie: admin, body: { name, weekday: WD, start_time: st, end_time: en, instructor_id } })).body.id;
const NOITE = await cls('Noite', '19:00', '20:00', RAFA), TARDE = await cls('Tarde', '14:00', '15:00', BIA), KIDS = await cls('Kids', '18:00', '18:50', BIA);
raw.exec("UPDATE classes SET created_at = '2024-01-01T00:00:00.000Z'");   // a grade já existia antes de hoje
const PASS = 'aluno-senha-123';
const portalOf = async (sid, kind, email, name) => {
  const code = (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body: { kind, email, name } })).body.issued.code;
  return code;
};
const activate = async (email, code) => { const r = await call('POST', '/api/portal/activate', { body: { email, code, password: PASS, password_confirm: PASS } }); assert.ok(r.status < 300, 'ativação ' + email + ' ' + r.text); };
await activate('ana@x.test', await portalOf(ANA, 'student', 'ana@x.test'));
await activate('bruno@x.test', await portalOf(BRUNO, 'student', 'bruno@x.test'));
await portalOf(TEO, 'guardian', 'mae@x.test', 'Mãe');
await activate('mae@x.test', await portalOf(LU, 'guardian', 'mae@x.test', 'Mãe'));
const plogin = async email => (await call('POST', '/api/portal/login', { body: { email, password: PASS } })).cookie;
const pAna = await plogin('ana@x.test'), pBruno = await plogin('bruno@x.test'), pMae = await plogin('mae@x.test');
ok(pAna && pBruno && pMae, 'cenário: duas contas de aluno e uma de responsável (dois filhos)');
const slotN = 'c:' + NOITE, slotT = 'c:' + TARDE, slotK = 'c:' + KIDS;
const view = async (cookie, sid) => call('GET', `/api/portal/students/${sid}/checkin`, { cookie });
const ask = async (cookie, sid, slot) => call('POST', `/api/portal/students/${sid}/checkin`, { cookie, body: { slot } });

// ================= janela e pedido =================
console.log('-- janela --');
at('18:20');
{ const v = await view(pAna, ANA);
  const s = v.body.slots.find(x => x.slot === slotN);
  ok(v.status === 200 && s && s.phase === 'em_breve' && s.opens_at === '18:30' && !s.open, '18:20: aula das 19:00 ainda fechada, abre às 18:30');
  ok(!JSON.stringify(v.body).match(/student_id|account_id|decided_by|class_id|lesson_id|created_by/), 'projeção do portal sem ids internos (aluno, conta, equipe, turma, aula)');
  const r = await ask(pAna, ANA, slotN);
  ok(r.status === 409 && /abre às 18:30/.test(r.body.error), 'pedido antes da janela: 409 com o horário de abertura'); }
at('18:30');
{ const r = await ask(pAna, ANA, slotN);
  ok(r.status === 201 && r.body.slots.find(x => x.slot === slotN).request.status === 'pending', '18:30 (30 min antes): pedido aceito e pendente');
  ok(n('SELECT count(*) n FROM attendance') === 0, 'solicitação NÃO é presença: nenhuma linha em attendance');
  const again = await ask(pAna, ANA, slotN);
  ok(again.status === 200 && n('SELECT count(*) n FROM checkin_requests WHERE student_id = ?', ANA) === 1, 'pedir de novo devolve a mesma solicitação (sem duplicar)'); }
{ const rs = await Promise.all([...Array(6)].map(() => ask(pBruno, BRUNO, slotN)));
  ok(rs.every(r => r.status === 200 || r.status === 201) && n('SELECT count(*) n FROM checkin_requests WHERE student_id = ?', BRUNO) === 1, 'seis pedidos simultâneos do mesmo aluno: uma solicitação só'); }
{ const r = await ask(pAna, ANA, 'c:nao-existe');
  ok(r.status === 404, 'aula que não está na agenda de hoje: 404');
  ok((await ask(pAna, ANA, 123)).status === 400, 'aula em formato inválido: 400'); }
{ const st = await call('GET', '/api/state', { cookie: admin });
  ok(st.body.students.find(s => s.id === ANA).metrics.classes_total === 0, 'indicadores oficiais não contam a solicitação pendente'); }

// ================= isolamento =================
console.log('-- isolamento --');
ok((await view(pAna, BRUNO)).status === 404 && (await ask(pAna, BRUNO, slotN)).status === 404, 'conta da Ana não vê nem pede pelo Bruno (404, como aluno inexistente)');
ok((await view(pMae, ANA)).status === 404, 'responsável não vê aluno que não é dele');
ok((await view(pMae, TEO)).status === 200 && (await ask(pMae, TEO, slotK)).status === 201, 'responsável pede pelo filho vinculado (Kids das 18:00)');
ok((await call('GET', '/api/checkin/requests', { cookie: pAna })).status === 401, 'sessão do portal não acessa a lista da equipe');
const reqAna = one('SELECT id FROM checkin_requests WHERE student_id = ?', ANA).id;
ok((await call('POST', `/api/checkin/requests/${reqAna}/confirm`, { cookie: pAna })).status === 401, 'aluno não confirma a própria presença (rota só da equipe)');
ok((await call('POST', `/api/checkin/requests/${reqAna}/confirm`, { cookie: '' })).status === 401, 'sem sessão: 401');
ok((await call('POST', `/api/portal/students/${ANA}/checkin/${reqAna}/cancel`, { cookie: pBruno })).status === 404, 'conta do Bruno não cancela a solicitação da Ana');

// ================= equipe: lista, permissão, confirmação =================
console.log('-- equipe --');
{ const l = await call('GET', '/api/checkin/requests', { cookie: bia });
  ok(l.status === 200 && l.body.items.length === 3 && l.body.items.every(i => i.status === 'pending' && i.can_decide), 'lista de hoje: 3 pendentes; aula ainda sem chamada: qualquer professor pode decidir'); }
{ const r = await call('POST', `/api/checkin/requests/${reqAna}/confirm`, { cookie: rafa });
  const L = one('SELECT * FROM lessons WHERE class_id = ? AND date = ?', NOITE, TODAY);
  ok(r.status === 200 && L && L.created_by === RAFA && L.roll_called === 1, 'Rafa confirma: a chamada da aula é aberta por ele e marcada como feita');
  ok(n('SELECT count(*) n FROM attendance WHERE lesson_id = ? AND student_id = ?', L.id, ANA) === 1, 'presença da Ana gravada em attendance');
  const q = one('SELECT * FROM checkin_requests WHERE id = ?', reqAna);
  ok(q.status === 'confirmed' && q.decided_by === RAFA && q.decided_at && q.lesson_id === L.id, 'solicitação: confirmada, com quem e quando decidiu');
  ok(n("SELECT count(*) n FROM audit_log WHERE event = 'checkin_confirmed' AND actor_id = ? AND target_id = ?", RAFA, ANA) === 1, 'auditoria: checkin_confirmed com o professor e o aluno');
  const st = await call('GET', '/api/state', { cookie: admin });
  ok(st.body.students.find(s => s.id === ANA).metrics.classes_total === 1, 'depois da confirmação a presença entra nos indicadores'); }
ok((await call('POST', `/api/checkin/requests/${reqAna}/confirm`, { cookie: rafa })).status === 409, 'confirmar de novo: 409 (sem segunda presença)');
const reqBruno = one('SELECT id FROM checkin_requests WHERE student_id = ?', BRUNO).id;
{ const r = await call('POST', `/api/checkin/requests/${reqBruno}/confirm`, { cookie: bia });
  ok(r.status === 403 && /outra pessoa/.test(r.body.error), 'Bia não decide na chamada aberta pelo Rafa (mesma regra de alterar chamada)');
  ok(one('SELECT status FROM checkin_requests WHERE id = ?', reqBruno).status === 'pending', 'recusa por permissão não muda a solicitação');
  ok(n("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND actor_id = ? AND detail LIKE '%checkin_decide%'", BIA) === 1, 'negação auditada (action_denied, checkin_decide)');
  const l = await call('GET', '/api/checkin/requests', { cookie: bia });
  ok(l.body.items.find(i => i.id === reqBruno).can_decide === false, 'na lista da Bia a solicitação aparece sem poder decidir'); }
{ const rs = await Promise.all([...Array(5)].map(() => call('POST', `/api/checkin/requests/${reqBruno}/confirm`, { cookie: rafa })));
  const L = one('SELECT id FROM lessons WHERE class_id = ? AND date = ?', NOITE, TODAY).id;
  ok(rs.filter(r => r.status === 200).length === 1 && rs.filter(r => r.status === 409).length === 4, 'cinco confirmações simultâneas: uma aceita, quatro 409');
  ok(n('SELECT count(*) n FROM attendance WHERE lesson_id = ? AND student_id = ?', L, BRUNO) === 1, 'uma presença só para o Bruno');
  ok(n("SELECT count(*) n FROM audit_log WHERE event = 'checkin_confirmed' AND target_id = ?", BRUNO) === 1, 'um evento de confirmação só'); }

// ================= recusa, cancelamento, novo pedido =================
console.log('-- recusa e cancelamento --');
const reqTeo = one('SELECT id FROM checkin_requests WHERE student_id = ?', TEO).id;
{ const r = await call('POST', `/api/checkin/requests/${reqTeo}/reject`, { cookie: admin });
  ok(r.status === 200 && one('SELECT status FROM checkin_requests WHERE id = ?', reqTeo).status === 'rejected', 'administrador recusa a solicitação do Teo');
  ok(n('SELECT count(*) n FROM attendance WHERE student_id = ?', TEO) === 0, 'recusa não grava presença');
  ok((await call('POST', `/api/checkin/requests/${reqTeo}/confirm`, { cookie: admin })).status === 409, 'solicitação recusada não pode ser confirmada depois');
  const v = await view(pMae, TEO);
  ok(v.body.slots.find(x => x.slot === slotK).request.status === 'rejected', 'portal do responsável mostra "recusada"');
  ok((await ask(pMae, TEO, slotK)).status === 201, 'depois da recusa o responsável pode pedir de novo'); }
{ const r = await ask(pMae, LU, slotK);
  const id = r.body.slots.find(x => x.slot === slotK).request.id;
  const c = await call('POST', `/api/portal/students/${LU}/checkin/${id}/cancel`, { cookie: pMae });
  ok(c.status === 200 && c.body.slots.find(x => x.slot === slotK).request.status === 'cancelled', 'responsável cancela o pedido pendente da Lu');
  ok((await call('POST', `/api/portal/students/${LU}/checkin/${id}/cancel`, { cookie: pMae })).status === 409, 'cancelar de novo: 409');
  ok((await call('POST', `/api/checkin/requests/${id}/confirm`, { cookie: admin })).status === 409, 'solicitação cancelada não pode ser confirmada'); }
{ const id = one("SELECT id FROM checkin_requests WHERE student_id = ? AND status = 'confirmed'", ANA).id;
  ok((await call('POST', `/api/portal/students/${ANA}/checkin/${id}/cancel`, { cookie: pAna })).status === 409, 'aluno não cancela presença já confirmada');
  ok((await ask(pAna, ANA, slotN)).status === 409, 'presença já registrada: novo pedido recusado'); }

// ================= aula cancelada e encerrada =================
console.log('-- aula cancelada e encerrada --');
at('13:50');
await call('POST', '/api/agenda/exceptions', { cookie: admin, body: { kind: 'cancel', class_id: TARDE, date: TODAY, reason: 'Professora ausente' } });
{ const v = await view(pAna, ANA);
  const s = v.body.slots.find(x => x.slot === slotT);
  ok(s.cancelled && !s.open && !JSON.stringify(v.body).includes('Professora ausente'), 'aula cancelada aparece fechada, sem o motivo interno');
  ok((await ask(pAna, ANA, slotT)).status === 409, 'pedido em aula cancelada: 409'); }
at('20:01');
ok((await ask(pMae, LU, slotN)).status === 409, 'depois do fim da aula: 409 (já terminou)');
{ // Solicitação pendente de aula que foi cancelada depois do pedido: a confirmação é recusada.
  at('14:00'); raw.exec("DELETE FROM agenda_exceptions"); const r = await ask(pAna, ANA, slotT);
  ok(r.status === 201, 'aula restaurada: pedido aceito');
  await call('POST', '/api/agenda/exceptions', { cookie: admin, body: { kind: 'cancel', class_id: TARDE, date: TODAY, reason: 'Chuva' } });
  const id = one("SELECT id FROM checkin_requests WHERE student_id = ? AND slot = ?", ANA, slotT).id;
  const c = await call('POST', `/api/checkin/requests/${id}/confirm`, { cookie: admin });
  ok(c.status === 409 && /cancelada/.test(c.body.error) && n('SELECT count(*) n FROM attendance WHERE student_id = ?', ANA) === 1, 'confirmar pedido de aula cancelada depois: 409, sem presença'); }

// ================= vínculo revogado =================
{ const link = one('SELECT id FROM portal_links WHERE student_id = ? AND revoked_at IS NULL', TEO).id;
  await call('POST', `/api/portal/links/${link}/revoke`, { cookie: admin });
  ok((await view(pMae, TEO)).status === 404 && (await view(pMae, LU)).status === 200, 'vínculo do Teo revogado: some na hora; a Lu continua'); }

// ================= auditoria e banco =================
{ const rows = raw.prepare("SELECT detail FROM audit_log WHERE event LIKE 'checkin_%'").all().map(r => r.detail).join();
  ok(rows.length > 0 && !/Ana|Bruno|Teo|Lu Kids|@x\.test|Noite|Kids/.test(rows), 'auditoria do check-in só com ids (sem nome, e-mail ou turma)');
  ok(n("SELECT count(*) n FROM audit_log WHERE event = 'checkin_requested'") === n('SELECT count(*) n FROM checkin_requests'), 'um checkin_requested por solicitação criada'); }
{ const bad = (sql, ...a) => { try { raw.prepare(sql).run(...a); return false; } catch { return true; } };
  ok(bad("INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time, status) VALUES ('x1', ?, ?, 's', 'n', '10:00', '11:00', 'confirmed')", CAIO, TODAY), 'banco: decidida sem decided_at é recusada');
  ok(bad("INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time, status) VALUES ('x2', ?, ?, 's', 'n', '10:00', '11:00', 'aprovada')", CAIO, TODAY), 'banco: situação fora da lista é recusada');
  raw.prepare("INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time) VALUES ('x3', ?, ?, 's', 'n', '10:00', '11:00')").run(CAIO, TODAY);
  ok(bad("INSERT INTO checkin_requests (id, student_id, date, slot, name, start_time, end_time) VALUES ('x4', ?, ?, 's', 'n', '10:00', '11:00')", CAIO, TODAY), 'banco: segunda solicitação aberta do mesmo aluno na mesma aula é recusada (índice único)'); }

globalThis.Date = RealDate;
console.log('\nCHECK-IN DO PORTAL OK');
