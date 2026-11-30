// CRM-05: tarefas e lembretes. Criar (interessado OU aluno), validar, listar e filtrar (situação, responsável, período, busca,
// ficha), atrasadas e vencimentos do dia, ordem, paginação, concluir e reabrir, editar e excluir por autoria e prazo de 7 dias,
// interessado arquivado e convertido, sessão, CSRF, Portal, auditoria sem texto livre, anonimização e "tarefa não é presença".
// Banco em memória (d1shim). Nenhum acesso remoto.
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
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const nowP = () => Object.fromEntries(TZP.formatToParts(new Date()).map(x => [x.type, x.value]));
const today = (p => `${p.year}-${p.month}-${p.day}`)(nowP()), hmNow = (p => `${p.hour}:${p.minute}`)(nowP());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const S_GANHO = '0c7a0000-0000-4000-8000-000000000006';

// ---------- cenário ----------
const setupCode = generateCode(); raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Tarefas', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
for (const [n, e, pw] of [['Professora Ana', 'ana@x.com', 'senhaprof1'], ['Professor Beto', 'beto@x.com', 'senhaprof2'], ['Professora Clara', 'clara@x.com', 'senhaprof3']])
  await call(admin, 'POST', '/api/staff', { name: n, email: e, password: pw, role: 'professor' });
const ana = (await call('', 'POST', '/api/login', { email: 'ana@x.com', password: 'senhaprof1' })).cookie;
const beto = (await call('', 'POST', '/api/login', { email: 'beto@x.com', password: 'senhaprof2' })).cookie;
const ids = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ADMIN = ids['admin@x.com'], ANA = ids['ana@x.com'], BETO = ids['beto@x.com'], CLARA = ids['clara@x.com'];
await call(admin, 'PUT', '/api/staff/' + CLARA, { name: 'Professora Clara', role: 'professor', active: false });   // inativa: não recebe tarefas
const stu = async name => (await call(admin, 'POST', '/api/students', { name, birth_date: '1990-01-01', start_date: '2024-01-10' })).body.student.id;
const HEN = await stu('Henrique Prado'), OTAVIO = await stu('Otavio Mendes');
await call(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', student_ids: [HEN] });
const ATT = JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));
const lead = async (ck, b) => (await call(ck, 'POST', '/api/crm/leads', b)).body.lead.id;
const JU = await lead(ana, { name: 'Julia Ramos', phone: '(11) 91111-0001', source: 'instagram' });
const MA = await lead(beto, { name: 'Marcos Lima', phone: '(11) 91111-0002', source: 'whatsapp' });
const RI = await lead(admin, { name: 'Rita Nunes', email: 'rita@x.com', source: 'site' });
const T = (ck, b) => call(ck, 'POST', '/api/crm/tasks', b);
const list = async (ck, q = '') => (await call(ck, 'GET', '/api/crm/tasks' + q)).body;
const titles = r => r.items.map(i => i.title);

console.log('-- criar --');
let r = await T(ana, { lead_id: JU, title: 'Ligar para confirmar a aula', notes: 'Prefere depois das 18h', due_date: today, assignee_id: ANA });
ok(r.status === 201 && r.body.task.title === 'Ligar para confirmar a aula' && r.body.task.notes === 'Prefere depois das 18h' && r.body.task.due_time === null
  && r.body.task.assignee.id === ANA && r.body.task.created_by.id === ANA && r.body.task.target.type === 'lead' && r.body.task.target.name === 'Julia Ramos', 'cria tarefa do interessado (título, descrição, data, responsável, autor)');
const T_HOJE = r.body.task.id;
ok(r.body.task.today && !r.body.task.overdue && !r.body.task.done && r.body.task.can.edit && r.body.task.can.delete && r.body.task.can.complete, 'hoje sem horário: do dia, não atrasada; o autor pode editar, excluir e concluir');
let a = lastAudit('crm_task_created');
ok(a && a.actor_id === ANA && a.d.tarefa === T_HOJE && a.d.lead === JU && a.d.responsavel === ANA && a.d.horario === false && !('aluno' in a.d), 'auditoria: crm_task_created com tarefa, interessado, responsável');
r = await T(admin, { student_id: HEN, title: 'Conversar sobre a volta aos treinos', due_date: addD(today, 10), due_time: '19:30', assignee_id: BETO });
ok(r.status === 201 && r.body.task.target.type === 'student' && r.body.task.target.name === 'Henrique Prado' && r.body.task.due_time === '19:30' && r.body.task.assignee.id === BETO, 'cria tarefa do aluno, com horário, para outra pessoa');
const T_ALUNO = r.body.task.id;
ok(lastAudit('crm_task_created').d.aluno === HEN && lastAudit('crm_task_created').d.horario === true, 'auditoria: tarefa de aluno registra o aluno e o horário');
const late = (await T(ana, { lead_id: JU, title: 'Enviar horários da turma kids', due_date: addD(today, -2), due_time: '10:00', assignee_id: ANA })).body.task;
ok(late.overdue && !late.today, 'vencimento passado: atrasada');
const T_ATRASADA = late.id;
let T_HOJE_PASSOU = null;
if (hmNow > '00:00') {
  const t = (await T(ana, { lead_id: MA, title: 'Retornar mensagem do Marcos', due_date: today, due_time: '00:00', assignee_id: ANA })).body.task;
  T_HOJE_PASSOU = t.id;
  ok(t.overdue && t.today, 'hoje com horário que já passou: do dia e atrasada');
}
const T_BETO = (await T(beto, { lead_id: MA, title: 'Mandar valores do plano', due_date: addD(today, 3), assignee_id: BETO })).body.task.id;
const T_RITA = (await T(admin, { lead_id: RI, title: 'Convidar para o aulão', due_date: addD(today, 40), assignee_id: ANA })).body.task.id;

console.log('-- validação --');
const v = async (b, st = 400) => (await T(ana, { lead_id: JU, title: 'Tarefa válida', due_date: today, assignee_id: ANA, ...b })).status === st;
ok(await v({ lead_id: undefined }) && await v({ student_id: HEN }), 'interessado E aluno, ou nenhum dos dois: 400');
ok(await v({ title: 'x' }) && await v({ title: '' }) && await v({ title: 'a'.repeat(121) }) && await v({ notes: 'b'.repeat(1001) }), 'título (2 a 120) e descrição (até 1000): 400');
ok(await v({ due_date: '' }) && await v({ due_date: '2026-02-30' }) && await v({ due_date: addD(today, 731) }) && await v({ due_date: addD(today, -366) }), 'data obrigatória, válida, até 1 ano atrás e 2 anos à frente: 400');
ok(await v({ due_time: '25:00' }) && await v({ due_time: '9:00' }) && await v({ due_time: 900 }), 'horário HH:MM: 400');
ok(await v({ assignee_id: '' }) && await v({ assignee_id: '00000000-0000-4000-8000-000000000000' }) && await v({ assignee_id: CLARA }), 'responsável obrigatório, existente e ativo: 400');
ok(await v({ lead_id: '00000000-0000-4000-8000-000000000000' }, 404) && await v({ lead_id: undefined, student_id: '00000000-0000-4000-8000-000000000000' }, 404), 'ficha inexistente: 404');
ok(await v({ lead_id: 'abc' }) && (await T(ana, { student_id: HEN, title: 'Para o admin', due_date: today, assignee_id: ADMIN })).status === 201, 'id inválido 400; responsável pode ser o administrador');
let ck = null; try { raw.prepare("INSERT INTO crm_tasks (id, lead_id, student_id, title, due_date) VALUES ('99999999-9999-4999-8999-999999999999', ?, ?, 'Duas fichas', ?)").run(JU, HEN, today); } catch (e) { ck = e; }
ok(ck && /CHECK/.test(ck.message), 'banco: interessado e aluno ao mesmo tempo é recusado (CHECK)');
ck = null; try { raw.prepare("INSERT INTO crm_tasks (id, student_id, title, due_date, due_time) VALUES ('99999999-9999-4999-8999-999999999998', ?, 'Hora errada', ?, '24:10')").run(HEN, today); } catch (e) { ck = e; }
ok(ck && /CHECK/.test(ck.message), 'banco: horário fora de 00:00 a 23:59 é recusado (CHECK)');

console.log('-- listar e filtrar --');
const T_ADMIN = one("SELECT id FROM crm_tasks WHERE title = 'Para o admin'").id;
let L = await list(ana);
ok(L.items.length === (T_HOJE_PASSOU ? 7 : 6) && L.items.every(i => !i.done) && L.today === today, 'padrão: pendentes de toda a equipe');
const pos = id => L.items.findIndex(i => i.id === id);
ok(pos(T_ATRASADA) === 0 && (!T_HOJE_PASSOU || pos(T_HOJE_PASSOU) === 1) && pos(T_HOJE) < pos(T_BETO) && pos(T_BETO) < pos(T_ALUNO) && pos(T_ALUNO) < pos(T_RITA), 'ordem: atrasadas primeiro, depois pelo vencimento');
ok(titles(await list(ana, '?status=atrasadas')).sort().join('|') === ['Enviar horários da turma kids', ...(T_HOJE_PASSOU ? ['Retornar mensagem do Marcos'] : [])].sort().join('|'), 'atrasadas: data passada ou horário de hoje já passado');
const hoje = await list(ana, '?status=hoje');
ok(hoje.items.every(i => i.due_date === today) && hoje.items.some(i => i.id === T_HOJE) && hoje.items.length === (T_HOJE_PASSOU ? 3 : 2), 'hoje: só o que vence hoje');
ok((await list(ana, '?status=proximas')).items.every(i => i.due_date > today) && (await list(ana, '?status=proximas')).items.length === 3, 'próximas: depois de hoje');
ok(L.counts.atrasadas === (T_HOJE_PASSOU ? 2 : 1) && L.counts.hoje === (T_HOJE_PASSOU ? 3 : 2) && L.counts.proximas === 3 && L.counts.pendentes === L.items.length && L.counts.concluidas === 0, 'contadores por situação');
const mine = await list(ana, '?assignee=eu');
ok(mine.items.every(i => i.assignee.id === ANA) && mine.items.some(i => i.id === T_RITA) && !mine.items.some(i => i.id === T_BETO), 'minhas tarefas (assignee=eu), inclusive as que outra pessoa criou para mim');
ok((await list(admin, `?assignee=${BETO}`)).items.map(i => i.id).sort().join() === [T_BETO, T_ALUNO].sort().join() && (await list(ana, `?assignee=${BETO}`)).counts.pendentes === 2, 'por responsável (o professor também vê a equipe)');
ok(titles(await list(ana, `?from=${addD(today, 1)}&to=${addD(today, 10)}`)).sort().join('|') === 'Conversar sobre a volta aos treinos|Mandar valores do plano', 'período (de / até, pelo vencimento)');
ok(titles(await list(ana, '?q=valores')).join() === 'Mandar valores do plano' && (await list(ana, '?q=julia')).items.length === 2 && titles(await list(ana, '?q=henrique')).sort().join('|') === 'Conversar sobre a volta aos treinos|Para o admin', 'busca por título e pelo nome do interessado ou do aluno');
ok((await list(ana, `?lead=${JU}`)).items.length === 2 && (await list(ana, `?student=${HEN}`)).items.length === 2, 'tarefas da ficha (interessado / aluno)');
const p1 = await list(ana, '?limit=2'), p2 = await list(ana, `?limit=2&offset=${p1.next_offset}`);
ok(p1.items.length === 2 && p1.next_offset === 2 && p2.items.length === 2 && !p2.items.some(i => p1.items.some(j => j.id === i.id)) && p1.items[0].id === L.items[0].id, 'paginação (limit / offset)');
const bad = async q => (await call(ana, 'GET', '/api/crm/tasks' + q)).status === 400;
ok(await bad('?status=velhas') && await bad('?assignee=xyz') && await bad(`?from=${today}&to=${addD(today, -1)}`) && await bad(`?lead=${JU}&student=${HEN}`) && await bad('?from=2026-13-01') && await bad('?limit=500'), 'filtros inválidos: 400');
ok(L.items.find(i => i.id === T_BETO).can.edit === false && L.items.find(i => i.id === T_BETO).can.complete === false && L.items.find(i => i.id === T_RITA).can.complete === true
  && L.items.find(i => i.id === T_RITA).can.edit === false, 'permissões na lista (can): de outra pessoa não edita; responsável conclui');
ok((await call(ana, 'GET', '/api/crm/tasks/' + T_BETO)).body.task.id === T_BETO && (await call(ana, 'GET', '/api/crm/tasks/00000000-0000-4000-8000-000000000000')).status === 404, 'ver uma tarefa; inexistente 404');

console.log('-- concluir e reabrir --');
const D_ = (ck, id, done) => call(ck, 'POST', `/api/crm/tasks/${id}/done`, done === undefined ? {} : { done });
r = await D_(ana, T_RITA);
ok(r.status === 200 && r.body.task.done && r.body.task.done_by.id === ANA && r.body.task.can.reopen && !r.body.task.can.complete, 'responsável conclui a tarefa que outra pessoa criou');
ok(lastAudit('crm_task_done').d.concluida === true && lastAudit('crm_task_done').d.tarefa === T_RITA, 'auditoria: crm_task_done');
ok((await D_(ana, T_RITA)).status === 409, 'concluir de novo: 409');
const den0 = one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND detail LIKE '%crm_task_done%'").n;
ok((await D_(ana, T_BETO)).status === 403 && one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND detail LIKE '%crm_task_done%'").n === den0 + 1, 'quem não é responsável nem autor não conclui (403 + action_denied)');
ok((await D_(beto, T_RITA, false)).status === 403, 'reabrir: só quem concluiu');
r = await D_(ana, T_RITA, false);
ok(r.status === 200 && !r.body.task.done && r.body.task.done_by === null && lastAudit('crm_task_done').d.concluida === false, 'quem concluiu reabre (auditado)');
ok((await D_(ana, T_RITA, false)).status === 409 && (await call(ana, 'POST', `/api/crm/tasks/${T_RITA}/done`, { done: 'sim' })).status === 400, 'reabrir o que está aberto 409; valor inválido 400');
await D_(ana, T_RITA);
raw.prepare("UPDATE crm_tasks SET done_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days') WHERE id = ?").run(T_RITA);
ok((await D_(ana, T_RITA, false)).status === 403 && (await D_(admin, T_RITA, false)).status === 200, 'reabrir depois de 7 dias: só o administrador');
ok((await D_(admin, T_BETO)).status === 200 && (await list(ana, '?status=concluidas')).items.some(i => i.id === T_BETO), 'administrador conclui de qualquer um; aparece em concluídas');
await D_(admin, T_BETO, false);

console.log('-- editar e excluir (autoria e prazo) --');
const U = (ck, id, b) => call(ck, 'PUT', '/api/crm/tasks/' + id, b);
const cur = id => { const t = one('SELECT * FROM crm_tasks WHERE id = ?', id); return { title: t.title, notes: t.notes, due_date: t.due_date, due_time: t.due_time, assignee_id: t.assignee_id }; };
r = await U(ana, T_HOJE, { ...cur(T_HOJE), due_date: addD(today, 1), due_time: '18:30' });
ok(r.status === 200 && r.body.task.due_date === addD(today, 1) && r.body.task.due_time === '18:30' && r.body.task.updated_at && !r.body.task.today, 'autor remarca a própria tarefa');
ok(JSON.stringify(lastAudit('crm_task_updated').d.campos) === '["due_date","due_time"]', 'auditoria: crm_task_updated com os campos que mudaram');
const nU = nAudit('crm_task_updated');
ok((await U(ana, T_HOJE, cur(T_HOJE))).status === 200 && nAudit('crm_task_updated') === nU, 'sem mudança: nada é gravado');
const denU = one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND detail LIKE '%crm_task_update%'").n;
ok((await U(ana, T_BETO, { ...cur(T_BETO), title: 'Tentativa' })).status === 403 && one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND detail LIKE '%crm_task_update%'").n === denU + 1
  && cur(T_BETO).title === 'Mandar valores do plano', 'professor não edita tarefa de outra pessoa (403 + action_denied)');
ok((await U(ana, T_RITA, { ...cur(T_RITA), title: 'Tentativa' })).status === 403, 'nem a que foi atribuída a ele por outra pessoa (só conclui)');
ok((await U(admin, T_BETO, { ...cur(T_BETO), assignee_id: ANA })).status === 200 && cur(T_BETO).assignee_id === ANA, 'administrador edita qualquer tarefa (inclusive o responsável)');
ok((await U(ana, T_HOJE, { ...cur(T_HOJE), assignee_id: CLARA })).status === 400 && (await U(ana, T_HOJE, { ...cur(T_HOJE), title: '' })).status === 400, 'edição validada (responsável inativo, título vazio)');
raw.prepare("UPDATE crm_tasks SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days') WHERE id = ?").run(T_ATRASADA);
ok((await U(ana, T_ATRASADA, { ...cur(T_ATRASADA), title: 'Depois do prazo' })).status === 403 && (await call(ana, 'DELETE', '/api/crm/tasks/' + T_ATRASADA)).status === 403
  && (await list(ana, '?status=atrasadas')).items.find(i => i.id === T_ATRASADA).can.edit === false, 'autor com 7 dias ou mais: não edita nem exclui (can.edit = false)');
ok((await D_(ana, T_ATRASADA)).status === 200, '...mas, sendo responsável, ainda conclui');
ok((await U(admin, T_ATRASADA, { ...cur(T_ATRASADA), title: 'Editada concluída' })).status === 409, 'tarefa concluída: reabra antes de editar (409)');
ok((await call(beto, 'DELETE', '/api/crm/tasks/' + T_HOJE)).status === 403 && one('SELECT 1 x FROM crm_tasks WHERE id = ?', T_HOJE), 'professor não exclui tarefa de outra pessoa');
r = await call(ana, 'DELETE', '/api/crm/tasks/' + T_HOJE);
ok(r.status === 200 && !one('SELECT 1 x FROM crm_tasks WHERE id = ?', T_HOJE) && lastAudit('crm_task_deleted').d.tarefa === T_HOJE && (await call(ana, 'DELETE', '/api/crm/tasks/' + T_HOJE)).status === 404, 'autor exclui em até 7 dias (auditado); depois 404');
ok((await call(admin, 'DELETE', '/api/crm/tasks/' + T_ATRASADA)).status === 200 && lastAudit('crm_task_deleted').d.concluida === true, 'administrador exclui qualquer uma, até concluída');

console.log('-- interessado arquivado e convertido --');
await call(ana, 'POST', `/api/crm/leads/${MA}/archive`);
ok(!(await list(ana)).items.some(i => i.target.id === MA) && (await list(ana, `?lead=${MA}`)).items.length >= 1, 'arquivado: some da central, continua na ficha');
ok((await list(admin, `?lead=${MA}`)).items.every(i => !i.can.edit && !i.can.complete && !i.can.delete) && (await D_(admin, T_BETO)).status === 409
  && (await T(ana, { lead_id: MA, title: 'Nova', due_date: today, assignee_id: ANA })).status === 409, 'arquivado: só leitura; criar e alterar 409 (restaure antes)');
await call(ana, 'POST', `/api/crm/leads/${MA}/archive`, { archived: false });
const CO = await lead(ana, { name: 'Convertido Souza', phone: '(11) 91111-0009', source: 'site' });
const T_CO = (await T(ana, { lead_id: CO, title: 'Lembrar do kimono', due_date: addD(today, 2), assignee_id: ANA })).body.task.id;
const T_OT = (await T(ana, { student_id: OTAVIO, title: 'Boas-vindas na primeira semana', due_date: addD(today, 1), assignee_id: ANA })).body.task.id;
raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), stage_id = ? WHERE id = ?").run(OTAVIO, S_GANHO, CO);   // conversão (CRM-06) simulada
const so = await list(ana, `?student=${OTAVIO}`);
ok(so.items.map(i => i.id).sort().join() === [T_CO, T_OT].sort().join() && one('SELECT count(*) n FROM crm_tasks WHERE title = ?', 'Lembrar do kimono').n === 1, 'convertido: a ficha do aluno mostra as tarefas de quando era interessado, sem duplicar');
ok(so.items.find(i => i.id === T_CO).target.type === 'lead' && so.items.find(i => i.id === T_CO).target.student_id === OTAVIO, 'a tarefa continua no interessado, que aponta para o aluno');
ok((await T(ana, { lead_id: CO, title: 'Depois da conversão', due_date: today, assignee_id: ANA })).status === 409, 'convertido: nova tarefa vai para a ficha do aluno (409 no interessado)');
ok((await U(ana, T_CO, { ...cur(T_CO), due_time: '08:00' })).status === 200 && (await D_(ana, T_CO)).status === 200, 'convertido: a tarefa antiga ainda é editada e concluída');

console.log('-- sessão, CSRF e Portal --');
const routes = [['GET', '/api/crm/tasks'], ['POST', '/api/crm/tasks', { student_id: HEN, title: 'Invasão', due_date: today, assignee_id: ANA }], ['GET', '/api/crm/tasks/' + T_ALUNO],
  ['PUT', '/api/crm/tasks/' + T_ALUNO, { ...cur(T_ALUNO), title: 'Invasão' }], ['POST', `/api/crm/tasks/${T_ALUNO}/done`, {}], ['DELETE', '/api/crm/tasks/' + T_ALUNO]];
let ok401 = true;
for (const [m, p, b] of routes) if ((await call('', m, p, b)).status !== 401) ok401 = false;
ok(ok401, 'sem sessão: 401 em todas as rotas de tarefas');
let csrf = true;
for (const [m, p, b] of routes.filter(x => x[0] !== 'GET')) if ((await call(admin, m, p, b, { 'x-tatame': '' })).status !== 403) csrf = false;
ok(csrf, 'escrita sem o cabeçalho x-tatame: 403 (CSRF)');
const ps = await stu('Aluna Do Portal');
const inv = (await call(admin, 'POST', `/api/students/${ps}/portal/invite`, { kind: 'student', email: 'portal@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'portal@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
let portal = /^tatame_pid=/.test(pck);
for (const [m, p, b] of routes) if ((await call(pck, m, p, b)).status !== 401) portal = false;
ok(portal, 'sessão do Portal não abre nenhuma rota de tarefas (401)');
ok(cur(T_ALUNO).title === 'Conversar sobre a volta aos treinos' && !one("SELECT 1 x FROM crm_tasks WHERE title = 'Invasão'") && !one('SELECT done_at FROM crm_tasks WHERE id = ?', T_ALUNO).done_at, 'nada foi gravado pelas tentativas recusadas');

console.log('-- integridade, presença e anonimização --');
ok(JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id')) === ATT, 'nenhuma presença criada, alterada ou apagada em toda a suíte');
ok(!all("SELECT detail FROM audit_log WHERE event LIKE 'crm_task%'").some(x => /Ligar|horários|18h|kimono|Conversar|valores|aulão/.test(x.detail || '')), 'auditoria das tarefas sem título nem descrição');
const anon = loadSql(dumpSql(raw)), { sensitive } = anonymize(anon);
const leak = leakReport(anon, sensitive);
ok(leak.count === 0, 'anonimização: sem vazamento de título nem descrição' + (leak.count ? ' ' + JSON.stringify(leak) : ''));
const at = anon.prepare('SELECT title, notes, due_date, due_time, assignee_id FROM crm_tasks WHERE id = ?').get(T_ALUNO);
ok(at.title !== 'Conversar sobre a volta aos treinos' && at.notes === null && at.due_date === addD(today, 10) && at.due_time === '19:30' && at.assignee_id === BETO, 'anonimização: textos substituídos (descrição vazia fica vazia); datas e responsável preservados');
const T_PS = (await T(admin, { student_id: ps, title: 'Tarefa de quem sai', due_date: today, assignee_id: ANA })).body.task.id;
const pvPs = await call(admin, 'GET', `/api/students/${ps}/delete-preview`);
const delStu = await call(admin, 'DELETE', '/api/students/' + ps, { preview_token: pvPs.body.preview_token });
ok(T_PS && delStu.status === 200 && !one('SELECT 1 x FROM crm_tasks WHERE id = ?', T_PS), 'aluno com tarefa e sem aulas ainda é excluído; a tarefa vai junto (tarefa não é histórico de aula)');

console.log(fails ? `\n${fails} FALHA(S)` : '\nCRM TAREFAS OK');
process.exit(fails ? 1 : 0);
