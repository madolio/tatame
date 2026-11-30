// CRM-06: conversão do interessado em aluno. Os dois modos (aluno novo pelo cadastro de alunos; vincular a aluno existente),
// validação, repetição e concorrência (uma conversão só, nenhum aluno duplicado), atomicidade (falha no meio: nada gravado),
// perdido e arquivado, conversão definitiva (API e banco), interações e tarefas preservadas e visíveis pelo aluno sem duplicar,
// menor de idade (nenhuma conta do Portal ou acesso de responsável; contato não vira responsável), Portal, sessão e CSRF,
// funil, auditoria, anonimização e "nenhuma presença". Banco em memória (d1shim). Nenhum acesso remoto.
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);
const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
const raw = DB.raw;
const env = { DB, ASSETS: { fetch: () => new Response('static') } };
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const call = async (ck, method, path, body, headers = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
// Corrida de verdade: as duas requisições fazem TODAS as leituras (inclusive as conferências prévias) antes de qualquer escrita.
// O banco da corrida segura cada batch até os dois chegarem (ou 2 s) e só então executa: quem chega depois esbarra na condição
// do batch (estado lido) ou no índice único, não na conferência prévia.
function raceEnv(n = 2) {
  let waiting = 0, release; const gate = new Promise(r => { release = r; });
  const db = { ...DB, batch: async stmts => { if (++waiting >= n) release(); await Promise.race([gate, new Promise(r => setTimeout(r, 2000))]); return DB.batch(stmts); } };
  const e = { DB: db, ASSETS: env.ASSETS };
  return (ck, method, path, b) => W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
    body: JSON.stringify(b) }), e).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
}
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const localAt = (ms = 0) => { const p = Object.fromEntries(TZP.formatToParts(new Date(Date.now() - ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const today = localAt().slice(0, 10);
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const GANHO = '0c7a0000-0000-4000-8000-000000000006', NEG = '0c7a0000-0000-4000-8000-000000000005';
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const nStu = () => one('SELECT count(*) n FROM students').n;
const leadRow = id => one('SELECT * FROM crm_leads WHERE id = ?', id);

// ---------- cenário ----------
const setupCode = generateCode(); raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Conversão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professora Ana', email: 'ana@x.com', password: 'senhaprof1', role: 'professor' });
const ana = (await call('', 'POST', '/api/login', { email: 'ana@x.com', password: 'senhaprof1' })).cookie;
const ids = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ANA = ids['ana@x.com'];
const HEN = (await call(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10', phone: '(11) 92222-0001' })).body.student.id;
await call(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', student_ids: [HEN] });
const ATT = JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));
const lead = async b => (await call(ana, 'POST', '/api/crm/leads', b)).body.lead.id;
const conv = (ck, id, b) => call(ck, 'POST', `/api/crm/leads/${id}/convert`, b);
const JU = await lead({ name: 'Julia Ramos', phone: '(11) 91111-0001', email: 'julia@x.com', birth_date: '1996-04-12', source: 'instagram', interest: 'turma adulta' });
await call(ana, 'POST', `/api/crm/leads/${JU}/stage`, { stage_id: NEG });
const JU_INT = (await call(ana, 'POST', `/api/crm/leads/${JU}/interactions`, { kind: 'ligacao', body: 'Perguntou dos horários', occurred_at: localAt(3600e3) })).body.interaction.id;
const JU_TASK = (await call(ana, 'POST', '/api/crm/tasks', { lead_id: JU, title: 'Entregar o kimono', due_date: addD(today, 2), assignee_id: ANA })).body.task.id;
const nInt = id => one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', id).n;

console.log('-- validação (nada é gravado) --');
const st0 = nStu(), ev0 = nAudit('crm_lead_converted');
ok((await conv(ana, JU, {})).status === 400 && (await conv(ana, JU, { mode: 'copiar' })).status === 400, 'modo obrigatório: novo ou vincular');
ok((await conv(ana, JU, { mode: 'novo' })).status === 400 && (await conv(ana, JU, { mode: 'novo', student: { name: 'J' } })).status === 400
  && (await conv(ana, JU, { mode: 'novo', student: { name: 'Julia Ramos', birth_date: '2040-01-01' } })).status === 400, 'aluno novo: validação do cadastro de alunos (nome, nascimento)');
ok((await conv(ana, JU, { mode: 'vincular' })).status === 400 && (await conv(ana, JU, { mode: 'vincular', student_id: 'x' })).status === 400
  && (await conv(ana, JU, { mode: 'vincular', student_id: '00000000-0000-4000-8000-000000000000' })).status === 404, 'vincular: aluno obrigatório, válido e existente');
ok((await conv(ana, '00000000-0000-4000-8000-000000000000', { mode: 'vincular', student_id: HEN })).status === 404, 'interessado inexistente: 404');
ok(nStu() === st0 && nAudit('crm_lead_converted') === ev0 && leadRow(JU).status === 'aberto', 'recusas não criam aluno, não convertem e não auditam');

console.log('-- modo novo: aluno criado pelo cadastro de alunos --');
let r = await conv(ana, JU, { mode: 'novo', student: { name: 'Julia Ramos', birth_date: '1996-04-12', phone: '(11) 91111-0001', email: 'julia@x.com', start_date: today, belt: 'branca' } });
const JU_STU = r.body && r.body.student && r.body.student.id;
ok(r.status === 201 && r.body.mode === 'novo' && r.body.student.name === 'Julia Ramos' && nStu() === st0 + 1, 'converte criando o aluno (201)');
let L = leadRow(JU);
ok(L.status === 'convertido' && L.student_id === JU_STU && L.stage_id === GANHO && L.converted_by === ANA && Math.abs(Date.parse(L.converted_at) - Date.now()) < 60e3, 'interessado: convertido, na etapa de ganho, com data, responsável e aluno');
ok(r.body.lead.status === 'convertido' && r.body.lead.converted_by.name === 'Professora Ana' && r.body.lead.student_id === JU_STU && r.body.lead.stage.outcome === 'ganho', 'resposta: interessado convertido com quem converteu');
const S1 = one('SELECT * FROM students WHERE id = ?', JU_STU);
ok(S1.birth_date === '1996-04-12' && S1.phone === '(11) 91111-0001' && S1.email === 'julia@x.com' && S1.belt === 'branca' && S1.status === 'ativo' && S1.start_date === today, 'aluno com os dados confirmados');
let a = lastAudit('crm_lead_converted');
ok(a && a.actor_id === ANA && a.d.lead === JU && a.d.aluno === JU_STU && a.d.modo === 'novo' && a.d.etapa === NEG && a.d.perdido === false, 'auditoria: crm_lead_converted (lead, aluno, modo, etapa de origem)');
ok(lastAudit('student_created').target_id === JU_STU && lastAudit('student_created').actor_id === ANA, 'auditoria: student_created do aluno novo, no mesmo batch');
const hs = (await call(ana, 'GET', `/api/crm/leads/${JU}/interactions`)).body.items;
const sys = hs.filter(i => i.kind === 'sistema' && i.to_stage && i.to_stage.id === GANHO);
ok(sys.length === 1 && /^Convertido em aluno: Julia Ramos \(cadastro novo\)/.test(sys[0].body) && sys[0].from_stage.id === NEG && sys[0].staff.id === ANA, 'histórico: registro da conversão (etapa de origem → ganho)');
ok(hs.some(i => i.id === JU_INT) && nInt(JU) === hs.length && hs.every(i => !i.can_edit), 'interações preservadas; depois da conversão, só leitura');
const st = (await call(ana, 'GET', `/api/students/${JU_STU}`)).body;
ok(st.crm_lead && st.crm_lead.id === JU && st.crm_lead.converted_by_name === 'Professora Ana', 'ficha do aluno aponta para o interessado (histórico comercial)');
const tk = (await call(ana, 'GET', `/api/crm/tasks?student=${JU_STU}`)).body.items;
ok(tk.length === 1 && tk[0].id === JU_TASK && one('SELECT count(*) n FROM crm_tasks').n === 1, 'tarefa preservada e visível pelo aluno, sem duplicar');

console.log('-- repetição e conversão definitiva --');
const st1 = nStu(), ev1 = nAudit('crm_lead_converted');
r = await conv(ana, JU, { mode: 'novo', student: { name: 'Julia Ramos' } });
ok(r.status === 409 && /já foi convertido no aluno Julia Ramos/.test(r.body.error) && nStu() === st1 && nAudit('crm_lead_converted') === ev1, 'repetir a conversão: 409, nenhum aluno a mais');
ok((await conv(ana, JU, { mode: 'vincular', student_id: HEN })).status === 409 && leadRow(JU).student_id === JU_STU, 'trocar o aluno vinculado: 409');
ok((await call(ana, 'POST', `/api/crm/leads/${JU}/stage`, { stage_id: NEG })).status === 409 && (await call(ana, 'POST', `/api/crm/leads/${JU}/lose`, { category: 'preco' })).status === 409
  && (await call(ana, 'PUT', `/api/crm/leads/${JU}`, { name: 'Julia', phone: '11 91111-0001', source: 'site' })).status === 409 && (await call(admin, 'DELETE', `/api/crm/leads/${JU}`)).status === 409, 'não se desfaz pela API: mover, perder, editar e excluir 409');
let threw = false; try { raw.prepare("UPDATE crm_leads SET status = 'aberto', student_id = NULL, converted_at = NULL WHERE id = ?").run(JU); } catch { threw = true; }
ok(threw && leadRow(JU).status === 'convertido', 'nem pelo banco (gatilho de conversão definitiva)');
const pvJu = await call(admin, 'GET', `/api/students/${JU_STU}/delete-preview`);
r = await call(admin, 'DELETE', `/api/students/${JU_STU}`, { preview_token: pvJu.body.preview_token });
ok(r.status === 409 && /interessado convertido/.test(r.body.error) && one('SELECT 1 x FROM students WHERE id = ?', JU_STU), 'aluno vindo da conversão não é excluído (409 claro; inativar)');

console.log('-- modo vincular: aluno já cadastrado --');
const MA = await lead({ name: 'Henrique P.', phone: '(11) 92222-0001', source: 'ex_aluno', referred_student_id: HEN });
await call(ana, 'POST', `/api/crm/leads/${MA}/interactions`, { kind: 'whatsapp', body: 'Quer voltar a treinar', occurred_at: localAt() });
const MA_TASK = (await call(ana, 'POST', '/api/crm/tasks', { lead_id: MA, title: 'Reativar a matrícula', due_date: today, assignee_id: ANA })).body.task.id;
const HEN_TASK = (await call(ana, 'POST', '/api/crm/tasks', { student_id: HEN, title: 'Conversar sobre a volta', due_date: today, assignee_id: ANA })).body.task.id;
const dups = (await call(ana, 'GET', '/api/crm/duplicates?phone=' + encodeURIComponent('(11) 92222-0001'))).body;
ok(dups.students.some(s => s.id === HEN && s.matches.includes('telefone')), 'duplicidade: o aluno com o mesmo telefone aparece como possível (aviso, sem bloqueio)');
const st2 = nStu();
r = await conv(admin, MA, { mode: 'vincular', student_id: HEN });
ok(r.status === 201 && r.body.mode === 'vincular' && r.body.student.id === HEN && nStu() === st2, 'vincula ao aluno existente: nenhum cadastro novo');
ok(leadRow(MA).student_id === HEN && leadRow(MA).converted_by === one("SELECT id FROM staff WHERE email = 'admin@x.com'").id && lastAudit('crm_lead_converted').d.modo === 'vincular', 'registro e auditoria do vínculo');
ok(/aluno já cadastrado/.test(one("SELECT body FROM crm_interactions WHERE lead_id = ? AND to_stage_id = ?", MA, GANHO).body), 'histórico: conversão por vínculo');
const ht = (await call(ana, 'GET', `/api/crm/tasks?student=${HEN}`)).body.items.map(t => t.id).sort();
ok(ht.join() === [MA_TASK, HEN_TASK].sort().join(), 'ficha do aluno: as tarefas dele e as de quando era interessado, sem duplicar');
ok((await call(ana, 'GET', `/api/students/${HEN}`)).body.crm_lead.id === MA, 'ficha do aluno aponta para o interessado vinculado');
const OUTRO = await lead({ name: 'Outro Henrique', phone: '(11) 92222-0003', source: 'site' });
r = await conv(ana, OUTRO, { mode: 'vincular', student_id: HEN });
ok(r.status === 409 && /já está vinculado a outro interessado \(Henrique P\.\)/.test(r.body.error) && leadRow(OUTRO).status === 'aberto', 'aluno já vinculado a outro interessado: 409');

console.log('-- concorrência e atomicidade --');
const CC = await lead({ name: 'Caio Duplo', phone: '(11) 93333-0001', source: 'site' });
const st3 = nStu(), ev3 = nAudit('crm_lead_converted');
const rc = raceEnv(), cb = { mode: 'novo', student: { name: 'Caio Duplo' } };
const both = await Promise.all([rc(ana, 'POST', `/api/crm/leads/${CC}/convert`, cb), rc(admin, 'POST', `/api/crm/leads/${CC}/convert`, cb)]);
ok(both.some(x => x.status === 409 && /mudou enquanto você convertia/.test(x.body.error)), 'a segunda passou pelas conferências e foi barrada pela condição do batch');
ok(both.map(x => x.status).sort().join() === '201,409' && nStu() === st3 + 1 && one("SELECT count(*) n FROM students WHERE name = 'Caio Duplo'").n === 1 && nAudit('crm_lead_converted') === ev3 + 1, 'duas conversões ao mesmo tempo: uma vence, um aluno só, um evento só');
ok(one("SELECT count(*) n FROM crm_interactions WHERE lead_id = ? AND to_stage_id = ?", CC, GANHO).n === 1, '...e um registro só no histórico');
const X1 = await lead({ name: 'Xavier Um', phone: '(11) 93333-0002', source: 'site' }), X2 = await lead({ name: 'Xavier Dois', phone: '(11) 93333-0003', source: 'site' });
const XS = (await call(admin, 'POST', '/api/students', { name: 'Xavier Souza', start_date: today })).body.student.id;
const rx = raceEnv();
const race = await Promise.all([rx(ana, 'POST', `/api/crm/leads/${X1}/convert`, { mode: 'vincular', student_id: XS }), rx(admin, 'POST', `/api/crm/leads/${X2}/convert`, { mode: 'vincular', student_id: XS })]);
ok(race.some(x => x.status === 409 && /O aluno escolhido mudou/.test(x.body.error)), 'a segunda passou pelas conferências e foi barrada pelo índice único (409, não 500)');
ok(race.map(x => x.status).sort().join() === '201,409' && one('SELECT count(*) n FROM crm_leads WHERE student_id = ?', XS).n === 1, 'dois interessados para o mesmo aluno ao mesmo tempo: um vínculo só');
ok([X1, X2].filter(id => leadRow(id).status === 'aberto').length === 1 && one("SELECT count(*) n FROM crm_interactions WHERE lead_id IN (?, ?) AND to_stage_id = ?", X1, X2, GANHO).n === 1, '...o perdedor continua em aberto, sem registro de conversão');
const AT = await lead({ name: 'Atomo Falha', phone: '(11) 93333-0004', source: 'site' });
raw.exec("CREATE TEMP TRIGGER falha_conversao BEFORE INSERT ON crm_interactions WHEN NEW.body LIKE 'Convertido em aluno: Atomo%' BEGIN SELECT RAISE(ABORT, 'falha simulada'); END;");
const st4 = nStu(), ev4 = nAudit('crm_lead_converted'), sc4 = nAudit('student_created');
r = await conv(ana, AT, { mode: 'novo', student: { name: 'Atomo Falha' } });
raw.exec('DROP TRIGGER falha_conversao');
ok(r.status >= 500 && nStu() === st4 && leadRow(AT).status === 'aberto' && nAudit('crm_lead_converted') === ev4 && nAudit('student_created') === sc4, 'falha no meio do batch: nada gravado (nem aluno, nem conversão, nem auditoria)');
r = await conv(ana, AT, { mode: 'novo', student: { name: 'Atomo Falha' } });
ok(r.status === 201 && one("SELECT count(*) n FROM students WHERE name = 'Atomo Falha'").n === 1, 'tentar de novo depois da falha: converte, sem aluno duplicado');

console.log('-- perdido, arquivado e funil --');
const LP = await lead({ name: 'Paula Perdida', phone: '(11) 93333-0005', source: 'site' });
await call(ana, 'POST', `/api/crm/leads/${LP}/lose`, { category: 'outro', reason: 'Achou caro na época' });
r = await conv(ana, LP, { mode: 'novo', student: { name: 'Paula Perdida' } });
L = leadRow(LP);
ok(r.status === 201 && L.status === 'convertido' && L.lost_category === null && L.lost_reason === null && L.lost_at === null && lastAudit('crm_lead_converted').d.perdido === true, 'perdido que voltou: converte (os dados da perda saem; a perda fica no histórico)');
ok(all('SELECT body FROM crm_interactions WHERE lead_id = ? ORDER BY occurred_at', LP).some(x => /^Perdido: Outro motivo/.test(x.body)), '...o registro da perda continua no histórico');
const AR = await lead({ name: 'Arquivado Silva', phone: '(11) 93333-0006', source: 'site' });
await call(ana, 'POST', `/api/crm/leads/${AR}/archive`);
ok((await conv(ana, AR, { mode: 'novo', student: { name: 'Arquivado Silva' } })).status === 409 && leadRow(AR).status === 'aberto', 'arquivado: 409 (restaure antes)');
const fun = (await call(ana, 'GET', '/api/crm/funnel')).body;
const convertidos = one("SELECT count(*) n FROM crm_leads WHERE status = 'convertido' AND archived_at IS NULL").n;
ok(fun.totals.convertido === convertidos && fun.stages.find(s => s.id === GANHO).count === convertidos && convertidos === 6, 'funil: convertidos na etapa de ganho e no total');
ok((await call(ana, 'GET', '/api/crm/leads?status=convertido&limit=100')).body.items.length === convertidos, 'lista: filtro de convertidos');

console.log('-- menor de idade --');
const KID = await lead({ name: 'Lucas Pequeno', phone: '(11) 94444-0001', birth_date: '2016-06-01', source: 'indicacao', contact_relation: 'pai_mae', contact_name: 'Marta Pequeno' });
const pa0 = one('SELECT count(*) n FROM portal_accounts').n, pl0 = one('SELECT count(*) n FROM portal_links').n;
r = await conv(ana, KID, { mode: 'novo', student: { name: 'Lucas Pequeno', birth_date: '2016-06-01', phone: '(11) 94444-0001' } });
const KS = r.body.student.id, ks = one('SELECT * FROM students WHERE id = ?', KS);
ok(r.status === 201 && ks.birth_date === '2016-06-01' && one('SELECT count(*) n FROM portal_accounts').n === pa0 && one('SELECT count(*) n FROM portal_links').n === pl0, 'menor convertido: nenhuma conta do Portal nem acesso de responsável criados');
ok(!Object.values(ks).some(v => typeof v === 'string' && /Marta/.test(v)), 'o contato (pai ou mãe) não vira dado do aluno nem responsável');
const kp = (await call(admin, 'GET', `/api/students/${KS}/portal`)).body;
ok(kp && kp.self_invite && kp.self_invite.allowed === false, 'regra do Portal para menores continua valendo (conta própria bloqueada)');
const kd = await call(admin, 'GET', `/api/students/${KS}`);
ok(kd.status === 200 && kd.body.crm_lead.id === KID && kd.body.student.metrics.age < 16, 'ficha do aluno menor abre com o vínculo ao interessado (regras de idade do cadastro)');

console.log('-- sessão, CSRF e Portal --');
const PL = await lead({ name: 'Portal Tentativa', phone: '(11) 95555-0001', source: 'site' });
const body = { mode: 'novo', student: { name: 'Portal Tentativa' } };
ok((await conv('', PL, body)).status === 401 && (await call(ana, 'POST', `/api/crm/leads/${PL}/convert`, body, { 'x-tatame': '' })).status === 403, 'sem sessão 401; sem x-tatame 403');
const inv = (await call(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'portal@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'portal@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
ok(/^tatame_pid=/.test(pck) && (await conv(pck, PL, body)).status === 401 && (await call(pck, 'GET', `/api/students/${HEN}`)).status === 401, 'sessão do Portal: 401 na conversão e na ficha do aluno');
ok(leadRow(PL).status === 'aberto' && !one("SELECT 1 x FROM students WHERE name = 'Portal Tentativa'"), 'nada foi gravado pelas tentativas recusadas');

console.log('-- integridade, presença, auditoria e anonimização --');
ok(JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id')) === ATT, 'nenhuma presença criada, alterada ou apagada');
ok(!all("SELECT detail FROM audit_log WHERE event IN ('crm_lead_converted', 'student_created')").some(x => /Julia|Henrique|Caio|Lucas|Marta|julia@/.test(x.detail || '')), 'auditoria sem dados pessoais');
const anon = loadSql(dumpSql(raw)), { sensitive } = anonymize(anon);
const leak = leakReport(anon, sensitive);
ok(leak.count === 0, 'anonimização: sem vazamento' + (leak.count ? ' ' + JSON.stringify(leak) : ''));
ok(anon.prepare("SELECT count(*) n FROM crm_leads WHERE status = 'convertido' AND student_id IS NOT NULL AND converted_by IS NOT NULL").get().n === 7, 'anonimização: vínculos e responsáveis da conversão preservados');

console.log(fails ? `\n${fails} FALHA(S)` : '\nCRM CONVERSÃO OK');
process.exit(fails ? 1 : 0);
