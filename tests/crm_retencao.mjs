// CRM-07: retenção e recuperação de alunos. Classificação por ausência (7, 14, 21 e 30+ dias, só pela chamada), limite de risco
// configurável (integrado ao at_risk de sempre), filtros (faixa, professor, situação, nome, cadastro), histórico de contatos do
// aluno (resultado, autor, edição por autoria e prazo), tarefa de retorno na mesma transação, reativação do mesmo cadastro,
// retorno efetivo só com presença oficial, indicadores com denominador e período definidos, permissões, CSRF, Portal,
// auditoria e "nada disso é presença". Banco em memória (d1shim). Nenhum acesso remoto.
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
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
const nowP = () => Object.fromEntries(TZP.formatToParts(new Date(Date.now() - 60e3)).map(x => [x.type, x.value]));
const today = (p => `${p.year}-${p.month}-${p.day}`)(nowP()), NOW = (p => `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`)(nowP());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
// Horário local de "min" minutos atrás. Os contatos do aluno VINTE usam horários distintos e crescentes: com todos no mesmo
// minuto (NOW), o "último contato" dependeria só do created_at em milissegundos e, num empate, do id aleatório.
const AGO = min => (p => `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`)(Object.fromEntries(TZP.formatToParts(new Date(Date.now() - min * 60e3)).map(x => [x.type, x.value])));
const T_I1 = AGO(30), T_QV = AGO(20);
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: r.detail ? JSON.parse(r.detail) : null }; };
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const attSnap = () => JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));

// ---------- cenário ----------
const setupCode = generateCode(); raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Retenção', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
for (const [n, e, pw] of [['Professora Ana', 'ana@x.com', 'senhaprof1'], ['Professor Beto', 'beto@x.com', 'senhaprof2']])
  await call(admin, 'POST', '/api/staff', { name: n, email: e, password: pw, role: 'professor' });
const ana = (await call('', 'POST', '/api/login', { email: 'ana@x.com', password: 'senhaprof1' })).cookie;
const beto = (await call('', 'POST', '/api/login', { email: 'beto@x.com', password: 'senhaprof2' })).cookie;
const ids = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ADMIN = ids['admin@x.com'], ANA = ids['ana@x.com'], BETO = ids['beto@x.com'];
const stu = async (name, start, extra = {}) => (await call(admin, 'POST', '/api/students', { name, birth_date: '1990-01-01', start_date: start, ...extra })).body.student.id;
const S0 = addD(today, -90);
const TREINA = await stu('Alice Treina', S0), SETE = await stu('Bruno Sete', S0), QUINZE = await stu('Carla Quinze', S0), VINTE = await stu('Davi Vinte', S0);
const TRINTA = await stu('Eva Trinta', S0), NOVO = await stu('Fabio Novo', addD(today, -3)), NUNCA = await stu('Heitor Nunca', addD(today, -20));
const INAT = await stu('Gil Inativo', S0);
let h = 6;
const lesson = async (ck, d, sids) => { const t = String(h++).padStart(2, '0'); const r = await call(ck, 'POST', '/api/lessons', { date: d, start_time: `${t}:00`, end_time: `${t}:50`, student_ids: sids }); if (r.status !== 201) throw new Error(JSON.stringify(r.body)); return r.body; };
await lesson(admin, today, [TREINA]);
await lesson(admin, addD(today, -8), [SETE]);
await lesson(ana, addD(today, -15), [QUINZE]);           // professora da última aula: Ana
await lesson(admin, addD(today, -22), [VINTE]);
await lesson(admin, addD(today, -40), [TRINTA]);
await lesson(admin, addD(today, -50), [INAT]);
await call(admin, 'PUT', '/api/students/' + INAT, { name: 'Gil Inativo', birth_date: '1990-01-01', start_date: S0, status: 'inativo' });
// Vínculo de professor responsável (o do Portal): Davi é do Beto.
raw.prepare("INSERT INTO student_instructors (id, student_id, staff_id, since) VALUES ('5e5e5e5e-0000-4000-8000-000000000001', ?, ?, ?)").run(VINTE, BETO, S0);
const R = async (ck, q = '') => call(ck, 'GET', '/api/crm/retention' + q);
const idsOf = r => r.body.items.map(i => i.id);
const byId = (r, id) => r.body.items.find(i => i.id === id);

console.log('-- classificação por ausência --');
let r = await R(ana);
const st0 = (await call(ana, 'GET', '/api/state')).body, met = id => st0.students.find(s => s.id === id).metrics;
ok(r.status === 200 && JSON.stringify(idsOf(r)) === JSON.stringify([TRINTA, VINTE, NUNCA, QUINZE, SETE]), 'ativos com 7+ dias sem presença, do mais ausente para o menos (quem treinou hoje e o recém-chegado ficam de fora)');
ok(byId(r, SETE).bucket === '7' && byId(r, QUINZE).bucket === '14' && byId(r, NUNCA).bucket === '14' && byId(r, VINTE).bucket === '21' && byId(r, TRINTA).bucket === '30', 'faixas 7, 14, 21 e 30+');
ok([SETE, QUINZE, VINTE, TRINTA, NUNCA].every(id => byId(r, id).days_absent === met(id).days_absent && byId(r, id).last_attendance === met(id).last_attendance && byId(r, id).at_risk === met(id).at_risk),
  'dias sem treinar, última presença e "em risco" são os mesmos da ficha (days_absent, last_attendance, at_risk)');
ok(byId(r, QUINZE).last_attendance === addD(today, -15) && byId(r, QUINZE).days_absent === 15 && byId(r, NUNCA).last_attendance === null && byId(r, NUNCA).days_absent === 20, 'última presença oficial; sem nenhuma presença conta desde o início');
ok(!byId(r, SETE).at_risk && byId(r, QUINZE).at_risk && byId(r, TRINTA).at_risk && r.body.risk_days === 14, 'limite padrão de risco: 14 dias');
ok(r.body.counts.todos === 5 && r.body.counts['7'] === 1 && r.body.counts['14'] === 2 && r.body.counts['21'] === 1 && r.body.counts['30'] === 1 && r.body.counts.risco === 4, 'contagem por faixa');
ok(JSON.stringify(idsOf(await R(ana, '?bucket=14'))) === JSON.stringify([NUNCA, QUINZE]) && JSON.stringify(idsOf(await R(ana, '?bucket=risco'))) === JSON.stringify([TRINTA, VINTE, NUNCA, QUINZE])
  && JSON.stringify(idsOf(await R(ana, '?bucket=30'))) === JSON.stringify([TRINTA]), 'filtro por faixa e por "em risco"');
ok(r.body.kpis.em_risco === st0.dashboard.kpis.at_risk && r.body.kpis.em_risco === 4, 'indicador "em risco" igual ao do Painel');

console.log('-- professor, busca e cadastro --');
ok(byId(r, VINTE).instructor_source === 'vinculo' && byId(r, VINTE).instructors[0].name === 'Professor Beto', 'professor responsável pelo vínculo do aluno');
ok(byId(r, QUINZE).instructor_source === 'ultima_aula' && byId(r, QUINZE).instructors[0].id === ANA && byId(r, NUNCA).instructor_source === null, 'sem vínculo: o professor da última aula (marcado como tal); sem aula: nenhum');
ok(JSON.stringify(idsOf(await R(ana, '?professor=' + ANA))) === JSON.stringify([QUINZE]) && JSON.stringify(idsOf(await R(ana, '?professor=' + BETO))) === JSON.stringify([VINTE])
  && JSON.stringify(idsOf(await R(ana, '?professor=nenhum'))) === JSON.stringify([NUNCA]), 'filtro por professor (e "sem professor")');
ok(JSON.stringify(idsOf(await R(ana, '?q=CÁRLA'))) === JSON.stringify([QUINZE]) && idsOf(await R(ana, '?q=zzz')).length === 0, 'busca por nome sem acento nem maiúscula');
r = await R(ana, '?cadastro=afastado');
ok(JSON.stringify(idsOf(r)) === JSON.stringify([INAT]) && !byId(r, INAT).at_risk && byId(r, INAT).status === 'inativo', 'trancados e inativos numa lista à parte (não entram em "em risco")');
ok((await R(ana, '?bucket=5')).status === 400 && (await R(ana, '?situacao=x')).status === 400 && (await R(ana, '?professor=abc')).status === 400
  && (await R(ana, `?from=${today}&to=${addD(today, -1)}`)).status === 400 && (await R(ana, `?from=${addD(today, -400)}&to=${today}`)).status === 400, 'filtros inválidos: 400');

console.log('-- configuração do limite --');
const den0 = nAudit('action_denied');
ok((await call(ana, 'PUT', '/api/settings/retention', { risk_days: 21 })).status === 403 && nAudit('action_denied') === den0 + 1
  && lastAudit('action_denied').d.acao === 'settings_update', 'professor não muda o limite (403, action_denied)');
for (const v of [6, 61, 'abc', null, 14.5]) ok((await call(admin, 'PUT', '/api/settings/retention', { risk_days: v })).status === 400, `limite inválido (${v}): 400`);
const set0 = nAudit('settings_updated');
r = await call(admin, 'PUT', '/api/settings/retention', { risk_days: 21 });
const st21 = (await call(ana, 'GET', '/api/state')).body;
ok(r.status === 200 && r.body.risk_days === 21 && st21.retention.risk_days === 21, 'administrador muda o limite para 21 dias');
ok(!st21.students.find(s => s.id === QUINZE).metrics.at_risk && st21.students.find(s => s.id === VINTE).metrics.at_risk && st21.dashboard.kpis.at_risk === 2
  && st21.dashboard.risk_list.length === 2, 'o at_risk de sempre (ficha, lista e Painel) segue o limite: nenhuma classificação paralela');
r = await R(ana);
ok(r.body.risk_days === 21 && r.body.counts.risco === 2 && !byId(r, QUINZE).at_risk && r.body.items.length === 5, 'retenção usa o mesmo limite; as faixas não mudam');
ok(nAudit('settings_updated') === set0 + 1 && lastAudit('settings_updated').target_id === 'risk_days' && lastAudit('settings_updated').d.de === 14 && lastAudit('settings_updated').d.para === 21, 'auditoria: settings_updated risk_days de 14 para 21');
await call(admin, 'PUT', '/api/settings/retention', { risk_days: 21 });
ok(nAudit('settings_updated') === set0 + 1, 'mesmo valor: nenhum evento novo');
await call(admin, 'PUT', '/api/settings/retention', { risk_days: 14 });
ok((await R(ana)).body.risk_days === 14 && (await call(ana, 'GET', '/api/state')).body.dashboard.kpis.at_risk === 4, 'volta para 14');

console.log('-- histórico de contatos do aluno --');
const SI = id => call(ana, 'GET', `/api/students/${id}/interactions`);
const C = (ck, id, b) => call(ck, 'POST', `/api/students/${id}/interactions`, b);
const ATT0 = attSnap();
r = await C(ana, VINTE, { kind: 'ligacao', body: 'Não atendeu, deixei recado', occurred_at: T_I1, outcome: 'sem_resposta' });
const I1 = r.body.interaction;
ok(r.status === 201 && I1.kind === 'ligacao' && I1.outcome === 'sem_resposta' && I1.staff.id === ANA && I1.can_edit, 'professora registra ligação com resultado; ela é a autora');
r = await SI(VINTE);
ok(r.status === 200 && r.body.items.length === 1 && r.body.items[0].staff.name === 'Professora Ana' && r.body.retention.situacao === 'contatado' && r.body.retention.days_absent === 22, 'histórico da ficha mostra quem fez o contato; situação "contatado"');
for (const [b, why] of [[{ kind: 'nota', body: 'x', occurred_at: NOW, outcome: 'quer_voltar' }, 'nota com resultado'], [{ kind: 'aula_experimental', body: 'x', occurred_at: NOW }, 'aula experimental com aluno'],
  [{ kind: 'sistema', body: 'x', occurred_at: NOW }, 'registro de sistema'], [{ kind: 'ligacao', body: 'x', occurred_at: NOW, outcome: 'voltou' }, 'resultado fora da lista'],
  [{ kind: 'ligacao', body: '', occurred_at: NOW }, 'sem texto'], [{ kind: 'ligacao', body: 'x', occurred_at: addD(today, 2) + 'T10:00' }, 'no futuro']])
  ok((await C(ana, VINTE, b)).status === 400, `recusa: ${why} (400)`);
const lead = (await call(ana, 'POST', '/api/crm/leads', { name: 'Lia Lead', phone: '(11) 92222-0001', source: 'site' })).body.lead.id;
ok((await call(ana, 'POST', `/api/crm/leads/${lead}/interactions`, { kind: 'ligacao', body: 'x', occurred_at: NOW, outcome: 'quer_voltar' })).status === 400, 'interessado não tem resultado de contato de retenção (400)');
for (const [i, k] of ['whatsapp', 'email', 'visita', 'nota'].entries()) ok((await C(beto, VINTE, { kind: k, body: `registro ${k}`, occurred_at: AGO(25 - i) })).status === 201, `registra ${k}`);
r = await SI(VINTE);
ok(r.body.items.length === 5 && r.body.items.filter(i => i.staff.id === BETO).length === 4 && r.body.items.every(i => i.can_edit === (i.staff.id === ANA)), 'cada registro com o autor; a professora só edita os dela');

console.log('-- tarefa de retorno e interesse em voltar --');
let ti = nAudit('crm_task_created'), ic = one('SELECT count(*) n FROM crm_interactions').n;
r = await C(ana, VINTE, { kind: 'whatsapp', body: 'Quer voltar semana que vem', occurred_at: NOW, outcome: 'quer_voltar', task: { title: 'x', due_date: addD(today, 3), assignee_id: ANA } });
ok(r.status === 400 && one('SELECT count(*) n FROM crm_interactions').n === ic && nAudit('crm_task_created') === ti, 'tarefa inválida: nada gravado (nem o contato)');
r = await C(ana, VINTE, { kind: 'whatsapp', body: 'Quer voltar semana que vem', occurred_at: T_QV, outcome: 'quer_voltar', task: { title: 'Confirmar volta do Davi', due_date: addD(today, 3), assignee_id: ANA } });
const TASK = r.body.task;
ok(r.status === 201 && r.body.interaction.outcome === 'quer_voltar' && TASK && TASK.target.type === 'student' && TASK.target.id === VINTE && TASK.assignee.id === ANA, 'interesse em voltar e tarefa de acompanhamento na mesma transação');
const ca = lastAudit('crm_interaction_created');
ok(ca.d.aluno === VINTE && ca.d.resultado === 'quer_voltar' && ca.d.tarefa === TASK.id && !('body' in ca.d) && !/Quer voltar/.test(ca.detail) && lastAudit('crm_task_created').d.aluno === VINTE, 'auditoria: aluno, resultado e tarefa por id; texto fora');
ok((await call(ana, 'GET', `/api/crm/tasks?student=${VINTE}&status=todas`)).body.items.some(t => t.id === TASK.id), 'a tarefa aparece nas tarefas do aluno (central e ficha)');
r = await R(ana);
ok(byId(r, VINTE).situacao === 'quer_voltar' && byId(r, VINTE).contacts_since_last === 5 && byId(r, VINTE).open_tasks === 1 && byId(r, VINTE).last_contact.outcome === 'quer_voltar', 'painel: situação "quer voltar", contatos e tarefa pendente');
ok(JSON.stringify(idsOf(await R(ana, '?situacao=quer_voltar'))) === JSON.stringify([VINTE]) && idsOf(await R(ana, '?situacao=sem_contato')).length === 4, 'filtro por situação');
ok((await call(ana, 'POST', `/api/crm/tasks/${TASK.id}/done`, {})).status === 200, 'tarefa concluída');
r = await R(ana);
ok(byId(r, VINTE) && byId(r, VINTE).days_absent === 22 && r.body.kpis.retornaram === 0, 'tarefa concluída NÃO é retorno: o aluno continua na lista de ausência');
ok(attSnap() === ATT0, 'contato, resultado, tarefa e conclusão não criaram presença');

console.log('-- editar e excluir --');
ok((await call(beto, 'PUT', `/api/crm/interactions/${I1.id}`, { kind: 'ligacao', body: 'mudou', occurred_at: NOW, outcome: 'conversou' })).status === 403, 'outro professor não edita o contato (403)');
r = await call(ana, 'PUT', `/api/crm/interactions/${I1.id}`, { kind: 'ligacao', body: 'Atendeu depois e conversamos', occurred_at: T_I1, outcome: 'conversou' });
ok(r.status === 200 && r.body.interaction.outcome === 'conversou' && lastAudit('crm_interaction_updated').d.aluno === VINTE && lastAudit('crm_interaction_updated').d.campos.includes('outcome'), 'autora edita o resultado; auditoria com o campo');
ok((await call(ana, 'PUT', `/api/crm/interactions/${I1.id}`, { kind: 'nota', body: 'x', occurred_at: NOW, outcome: 'conversou' })).status === 400, 'editar para nota com resultado: 400');
raw.prepare("UPDATE crm_interactions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days') WHERE id = ?").run(I1.id);
ok((await call(ana, 'DELETE', `/api/crm/interactions/${I1.id}`)).status === 403 && (await call(admin, 'DELETE', `/api/crm/interactions/${I1.id}`)).status === 200
  && lastAudit('crm_interaction_deleted').d.aluno === VINTE, 'com 8 dias só o administrador exclui');

console.log('-- retorno efetivo (só com presença oficial) --');
// Carla: contato de retenção há 5 dias (estava 10 dias sem treinar). Eva: contato ontem. Bruno: contato com só 3 dias de ausência.
await C(ana, QUINZE, { kind: 'ligacao', body: 'Combinou de voltar', occurred_at: addD(today, -5) + 'T10:00', outcome: 'quer_voltar' });
await C(ana, TRINTA, { kind: 'visita', body: 'Passei na casa dela', occurred_at: addD(today, -1) + 'T10:00', outcome: 'conversou' });
await C(ana, SETE, { kind: 'ligacao', body: 'Só um oi', occurred_at: addD(today, -5) + 'T10:00', outcome: 'conversou' });
r = await R(ana);
const k0 = r.body.kpis;
ok(k0.contatados === 3 && k0.retornaram === 0 && k0.taxa.contatados === 3 && k0.taxa.pct === 0, 'contatados no período: Davi, Carla e Eva (Bruno estava só 3 dias fora: não é contato de retenção)');
ok(byId(r, QUINZE).situacao === 'quer_voltar' && byId(r, QUINZE).days_absent === 15, '"quer voltar" não tira da lista');
await lesson(beto, addD(today, -2), [QUINZE]);   // chamada do professor: presença oficial
r = await R(ana);
ok(!byId(r, QUINZE) && r.body.kpis.retornaram === 1 && r.body.kpis.contatados === 3 && r.body.kpis.taxa.pct === 33, 'presença oficial depois do contato: sai da lista e conta como retorno (1 de 3 = 33%)');
r = await R(ana, '?bucket=retornaram');
ok(JSON.stringify(idsOf(r)) === JSON.stringify([QUINZE]) && r.body.items[0].returned_on === addD(today, -2) && r.body.items[0].contacted_on === addD(today, -5) && r.body.items[0].absent_at_contact === 10, 'lista "retornaram": data do contato e da volta');
ok((await SI(QUINZE)).body.retention.last_return.returned_on === addD(today, -2), 'ficha mostra o retorno');
r = await R(ana, `?from=${addD(today, -3)}&to=${today}`);
ok(r.body.kpis.contatados === 2 && r.body.kpis.retornaram === 0 && r.body.period.from === addD(today, -3), 'período muda o denominador: contatos de Davi e Eva nos últimos 3 dias, nenhum retorno');

console.log('-- reativação --');
const nStu = one('SELECT count(*) n FROM students').n, ATT1 = attSnap();
r = await call(ana, 'POST', `/api/students/${INAT}/reactivate`);
ok(r.status === 200 && one('SELECT status FROM students WHERE id = ?', INAT).status === 'ativo' && one('SELECT count(*) n FROM students').n === nStu, 'reativa o MESMO cadastro (nenhum aluno novo)');
ok(lastAudit('student_status_changed').target_id === INAT && lastAudit('student_status_changed').d.de === 'inativo' && lastAudit('student_status_changed').d.para === 'ativo', 'auditoria: student_status_changed de inativo para ativo');
r = await SI(INAT);
ok(r.body.items[0].kind === 'sistema' && /reativado/.test(r.body.items[0].body) && r.body.items[0].staff.id === ANA && !r.body.items[0].can_edit, 'histórico registra a reativação, com quem fez (não editável)');
ok((await call(admin, 'PUT', `/api/crm/interactions/${r.body.items[0].id}`, { kind: 'nota', body: 'x', occurred_at: NOW })).status === 409, 'registro de reativação não se altera (409)');
r = await R(ana);
ok(byId(r, INAT) && byId(r, INAT).days_absent === 50 && byId(r, INAT).at_risk && attSnap() === ATT1, 'reativado entra na lista de ausência até a primeira presença: reativar não é presença');
ok((await call(ana, 'POST', `/api/students/${INAT}/reactivate`)).status === 409 && (await call(ana, 'POST', '/api/students/00000000-0000-4000-8000-000000000000/reactivate')).status === 404, 'já ativo: 409; inexistente: 404');

console.log('-- interessado convertido: sem duplicar o histórico comercial --');
await call(ana, 'POST', `/api/crm/leads/${lead}/interactions`, { kind: 'whatsapp', body: 'Pediu horários', occurred_at: NOW });
await call(admin, 'PUT', `/api/crm/leads/${lead}`, { name: 'Lia Lead', phone: '(11) 92222-0001', source: 'site', stage_id: '0c7a0000-0000-4000-8000-000000000002' }).catch(() => {});
r = await call(ana, 'POST', `/api/crm/leads/${lead}/convert`, { mode: 'novo', student: { name: 'Lia Lead', start_date: addD(today, -30) } });
const LIA = r.body.student.id, nLeadInt = one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', lead).n;
r = await SI(LIA);
ok(r.status === 200 && r.body.items.length === 0 && one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', lead).n === nLeadInt && nLeadInt >= 2, 'ficha do aluno: o histórico de retenção começa vazio; o comercial continua só no interessado (nada copiado)');
await C(ana, LIA, { kind: 'ligacao', body: 'Como estão os treinos?', occurred_at: NOW, outcome: 'conversou' });
ok(one('SELECT count(*) n FROM crm_interactions WHERE student_id = ?', LIA).n === 1 && one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', lead).n === nLeadInt, 'contato novo fica no aluno; o interessado não muda');

console.log('-- sessão, CSRF e Portal --');
const routes = [['GET', '/api/crm/retention'], ['GET', `/api/students/${VINTE}/interactions`], ['POST', `/api/students/${VINTE}/interactions`, { kind: 'nota', body: 'x', occurred_at: NOW }],
  ['POST', `/api/students/${SETE}/reactivate`], ['PUT', '/api/settings/retention', { risk_days: 20 }]];
let anon = true; for (const [m, p, b] of routes) if ((await call('', m, p, b)).status !== 401) anon = false;
ok(anon, 'sem sessão: 401 em todas as rotas da retenção');
let csrf = true; for (const [m, p, b] of routes.filter(x => x[0] !== 'GET')) if ((await call(admin, m, p, b, { 'x-tatame': '' })).status !== 403) csrf = false;
ok(csrf, 'escrita sem o cabeçalho x-tatame: 403 (CSRF)');
const ps = await stu('Aluna Do Portal', S0);
const inv = (await call(admin, 'POST', `/api/students/${ps}/portal/invite`, { kind: 'student', email: 'portal@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'portal@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
let portal = /^tatame_pid=/.test(pck); for (const [m, p, b] of routes) if ((await call(pck, m, p, b)).status !== 401) portal = false;
ok(portal, 'sessão do Portal não abre nenhuma rota da retenção (401)');
ok(one('SELECT count(*) n FROM portal_accounts').n === 1 && one("SELECT count(*) n FROM access_invites").n === 1, 'retenção e reativação não criam conta nem convite no Portal');

console.log(fails ? `\n${fails} FALHA(S) NA RETENÇÃO` : '\nCRM RETENÇÃO OK');
process.exit(fails ? 1 : 0);
