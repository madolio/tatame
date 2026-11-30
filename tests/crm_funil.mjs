// CRM-04: funil (contadores e movimentação), perda e reabertura, histórico de interações (tipos, ordem, autor, paginação),
// edição e exclusão por autoria e prazo de 7 dias, registros automáticos imutáveis, sessão, CSRF, Portal, auditoria sem texto
// livre, anonimização e "aula experimental não é presença". Banco em memória (d1shim). Nenhum acesso remoto.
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
// "Agora menos ms" em data e hora locais da academia, como um <input type="datetime-local">.
const localAt = (ms = 0) => { const p = Object.fromEntries(TZP.formatToParts(new Date(Date.now() - ms)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const today = localAt().slice(0, 10);
const H = 3600e3, D = 864e5;
const S = { novo: '0c7a0000-0000-4000-8000-000000000001', contato: '0c7a0000-0000-4000-8000-000000000002', exp: '0c7a0000-0000-4000-8000-000000000003',
  feita: '0c7a0000-0000-4000-8000-000000000004', neg: '0c7a0000-0000-4000-8000-000000000005', ganho: '0c7a0000-0000-4000-8000-000000000006', perdido: '0c7a0000-0000-4000-8000-000000000007' };
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };

// ---------- cenário ----------
const setupCode = generateCode(); raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Funil', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professora Ana', email: 'ana@x.com', password: 'senhaprof1', role: 'professor' });
await call(admin, 'POST', '/api/staff', { name: 'Professor Beto', email: 'beto@x.com', password: 'senhaprof2', role: 'professor' });
const ana = (await call('', 'POST', '/api/login', { email: 'ana@x.com', password: 'senhaprof1' })).cookie;
const beto = (await call('', 'POST', '/api/login', { email: 'beto@x.com', password: 'senhaprof2' })).cookie;
const ids = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ADMIN = ids['admin@x.com'], ANA = ids['ana@x.com'], BETO = ids['beto@x.com'];
const aluno = (await call(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2024-01-10' })).body.student;
const aula = (await call(admin, 'POST', '/api/lessons', { date: today, start_time: '06:00', end_time: '07:00', student_ids: [aluno.id] })).body;
const ATT0 = one('SELECT count(*) n FROM attendance').n, ATT_ROWS0 = JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));
const lead = async (ck, b) => (await call(ck, 'POST', '/api/crm/leads', b)).body.lead.id;
const L1 = await lead(ana, { name: 'Julia Ramos', phone: '(11) 91111-0001', source: 'instagram' });                 // responsável: Ana
const L2 = await lead(beto, { name: 'Marcos Lima', phone: '(11) 91111-0002', source: 'whatsapp' });                 // responsável: Beto
const L3 = await lead(admin, { name: 'Rita Nunes', email: 'rita@x.com', source: 'site', owner_id: null });          // sem responsável
const get = async id => (await call(ana, 'GET', `/api/crm/leads/${id}`)).body.lead;
const hist = async (ck, id, q = '') => (await call(ck, 'GET', `/api/crm/leads/${id}/interactions${q}`)).body;
const funnel = async (q = '') => (await call(ana, 'GET', '/api/crm/funnel' + q)).body;
const count = (f, id) => f.stages.find(s => s.id === id).count;

console.log('-- contadores do funil --');
let f = await funnel();
ok(f.stages.length === 7 && f.stages.map(s => s.position).join() === '0,10,20,30,40,90,100', 'funil: as 7 etapas ativas, em ordem de posição');
ok(count(f, S.novo) === 3 && count(f, S.contato) === 0 && f.totals.aberto === 3 && f.totals.perdido === 0, 'funil: 3 em Novo, totais por situação');
ok(count(await funnel('?owner=eu'), S.novo) === 1 && count(await funnel('?owner=nenhum'), S.novo) === 1 && count(await funnel(`?owner=${BETO}`), S.novo) === 1, 'funil: filtro de responsável (eu, nenhum, pessoa)');
ok(count(await funnel('?source=site'), S.novo) === 1 && count(await funnel('?q=julia'), S.novo) === 1 && count(await funnel('?q=91111'), S.novo) === 2, 'funil: filtros de origem e busca (nome e telefone)');
ok((await call(ana, 'GET', '/api/crm/funnel?owner=xyz')).status === 400 && (await call(ana, 'GET', '/api/crm/funnel?source=tv')).status === 400, 'funil: filtro inválido = 400');

console.log('-- movimentação entre etapas --');
const before = await get(L1);
const mv = await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: S.contato });
ok(mv.status === 200 && mv.body.lead.stage.id === S.contato && mv.body.lead.status === 'aberto', 'mover: Novo → Contato feito (professor)');
ok((await get(L1)).stage.name === 'Contato feito' && (await get(L1)).updated_at > before.updated_at, 'mover: gravado no servidor (persiste na leitura) e atualiza a data');
let h = await hist(ana, L1);
ok(h.items.length === 1 && h.items[0].kind === 'sistema' && h.items[0].from_stage.id === S.novo && h.items[0].to_stage.id === S.contato && h.items[0].staff.id === ANA
  && h.items[0].body === 'Etapa: Novo → Contato feito' && h.items[0].can_edit === false, 'mover: registro no histórico (de, para, quem) que não é editável');
let a = lastAudit('crm_lead_stage_moved');
ok(a && a.actor_id === ANA && a.target_type === null && a.d.lead === L1 && a.d.de === S.novo && a.d.para === S.contato && a.d.reaberto === false, 'mover: auditoria (crm_lead_stage_moved, alvo nulo, de/para)');
f = await funnel();
ok(count(f, S.novo) === 2 && count(f, S.contato) === 1, 'mover: contadores por etapa acompanham');
const r409 = await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: S.contato });
ok(r409.status === 409 && /já está nesta etapa/.test(r409.body.error), 'mover para a etapa atual: 409');
ok((await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: S.ganho })).status === 400, 'mover para Matriculado (ganho): 400 (conversão é a CRM-06)');
ok((await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: S.perdido })).status === 400, 'mover para Perdido sem motivo: 400');
ok((await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: '00000000-0000-4000-8000-000000000000' })).status === 400
  && (await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: 'x' })).status === 400 && (await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, {})).status === 400, 'mover: etapa inexistente, malformada ou ausente = 400');
raw.prepare("INSERT INTO crm_stages (id, name, position, outcome, active) VALUES ('0c7a0000-0000-4000-8000-0000000000aa', 'Etapa Antiga', 50, 'aberto', 0)").run();
ok((await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: '0c7a0000-0000-4000-8000-0000000000aa' })).status === 400, 'mover para etapa inativa: 400');
ok((await call(ana, 'POST', '/api/crm/leads/00000000-0000-4000-8000-000000000000/stage', { stage_id: S.exp })).status === 404, 'mover interessado inexistente: 404');
ok((await call(ana, 'POST', `/api/crm/leads/${L1}/stage`, { stage_id: S.neg })).status === 200 && (await get(L1)).stage.id === S.neg, 'mover pulando etapas (Contato feito → Negociação)');

console.log('-- perda da oportunidade --');
ok((await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, {})).status === 400, 'perda sem motivo: 400');
ok((await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, { category: 'tv' })).status === 400, 'perda com motivo fora da lista: 400');
ok((await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, { category: 'outro' })).status === 400, 'motivo "outro" sem descrição: 400');
ok((await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, { category: 'horario', reason: 'x'.repeat(301) })).status === 400, 'detalhe do motivo com mais de 300 caracteres: 400');
await call(ana, 'POST', `/api/crm/leads/${L2}/stage`, { stage_id: S.exp });
const lost = await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, { category: 'horario', reason: 'Só pode de manhã cedo' });
ok(lost.status === 200 && lost.body.lead.status === 'perdido' && lost.body.lead.stage.id === S.perdido, 'perda: vai para a etapa Perdido, situação perdido');
const lo = lost.body.lead.lost;
ok(lo && lo.category === 'horario' && lo.label === 'Horário das aulas' && lo.reason === 'Só pode de manhã cedo' && lo.by.id === ANA && lo.from_stage.id === S.exp
  && Math.abs(Date.parse(lo.at) - Date.now()) < 60e3, 'perda: motivo, detalhe, quando, quem e a etapa anterior');
const lr = one('SELECT status, stage_id, lost_category, lost_reason, lost_by, lost_stage_id, lost_at FROM crm_leads WHERE id = ?', L2);
ok(lr.lost_category === 'horario' && lr.lost_by === ANA && lr.lost_stage_id === S.exp && lr.lost_at, 'perda: colunas estruturadas no banco (relatórios da CRM-08)');
h = await hist(ana, L2);
// A movimentação anterior e a perda podem cair no mesmo milissegundo (empate desfeito pelo id): procura o registro, não a posição.
const hp = h.items.filter(i => i.to_stage && i.to_stage.id === S.perdido);
ok(hp.length === 1 && hp[0].kind === 'sistema' && hp[0].from_stage.id === S.exp && /^Perdido: Horário das aulas/.test(hp[0].body), 'perda: registro no histórico');
a = lastAudit('crm_lead_lost');
ok(a && a.d.lead === L2 && a.d.motivo === 'horario' && a.d.etapa === S.exp && !a.detail.includes('manhã'), 'perda: auditoria sem o texto do detalhe');
ok((await call(ana, 'POST', `/api/crm/leads/${L2}/lose`, { category: 'preco' })).status === 409, 'perder de novo: 409');
ok((await call(ana, 'PUT', `/api/crm/leads/${L2}`, { name: 'Marcos Lima', phone: '(11) 91111-0002', source: 'whatsapp' })).status === 409, 'perdido não é editado (regra da CRM-02)');
const open = (await call(ana, 'GET', '/api/crm/leads')).body.items.map(i => i.id), lostList = (await call(ana, 'GET', '/api/crm/leads?status=perdido')).body.items;
ok(!open.includes(L2) && lostList.length === 1 && lostList[0].id === L2 && lostList[0].lost.label === 'Horário das aulas', 'perdido sai das oportunidades em aberto e aparece na consulta de perdidos');
f = await funnel();
ok(count(f, S.exp) === 0 && count(f, S.perdido) === 1 && f.totals.perdido === 1 && f.totals.aberto === 2, 'perda: contadores (etapa anterior -1, perdidos +1)');
ok(one('SELECT count(*) n FROM crm_leads WHERE id = ?', L2).n === 1, 'perda não exclui o registro');
raw.prepare("UPDATE crm_stages SET active = 0 WHERE id = ?").run(S.perdido);
ok((await call(ana, 'POST', `/api/crm/leads/${L3}/lose`, { category: 'preco' })).status === 409, 'sem etapa de perda ativa: 409');
raw.prepare("UPDATE crm_stages SET active = 1 WHERE id = ?").run(S.perdido);
let ck = null; try { raw.prepare("UPDATE crm_leads SET status = 'perdido', stage_id = ? WHERE id = ?").run(S.perdido, L3); } catch (e) { ck = e; }
ok(ck && /CHECK/.test(ck.message), 'banco: perdido exige motivo e data (CHECK)');
ck = null; try { raw.prepare("UPDATE crm_leads SET lost_category = 'preco' WHERE id = ?").run(L3); } catch (e) { ck = e; }
ok(ck && /CHECK/.test(ck.message), 'banco: dados de perda só com situação perdido (CHECK)');

console.log('-- reabrir (perdido de volta ao funil) --');
const re = await call(beto, 'POST', `/api/crm/leads/${L2}/stage`, { stage_id: S.exp });
ok(re.status === 200 && re.body.lead.status === 'aberto' && re.body.lead.stage.id === S.exp && re.body.lead.lost === null && re.body.lead.lost_reason === null, 'reabrir: volta em aberto, sem os dados da perda na ficha');
ok(one('SELECT lost_category, lost_at, lost_by, lost_stage_id FROM crm_leads WHERE id = ?', L2).lost_at === null, 'reabrir: colunas da perda limpas no banco');
h = await hist(ana, L2);
// A perda e a reabertura são movimentações 'sistema' gravadas com o relógio do servidor (milissegundos) e id aleatório:
// num empate de horário a posição entre as duas é sorteada. Procura o registro e confere que ele é o mais recente.
const rb = h.items.filter(i => i.body === 'Reaberto: Perdido → Aula experimental agendada');
ok(rb.length === 1 && rb[0].staff.id === BETO && h.items.length === 3 && h.items.some(i => i.to_stage && i.to_stage.id === S.perdido)
  && h.items.every(i => i.occurred_at <= rb[0].occurred_at), 'reabrir: o histórico mantém a perda e registra a reabertura');
ok(lastAudit('crm_lead_stage_moved').d.reaberto === true, 'reabrir: auditoria marca reaberto');

console.log('-- interações: registro, tipos e validação --');
const I = (ck, id, b) => call(ck, 'POST', `/api/crm/leads/${id}/interactions`, b);
const when3 = localAt(3 * D + 5 * H);
const kinds = ['ligacao', 'whatsapp', 'email', 'visita', 'nota'];
const made = {};
for (const [i, k] of kinds.entries()) { const r = await I(ana, L3, { kind: k, body: `Registro ${k}`, occurred_at: localAt((i + 1) * H) }); made[k] = r.body.interaction; ok(r.status === 201 && r.body.interaction.kind === k && r.body.interaction.staff.id === ANA, `interação "${k}" registrada (201) com o autor`); }
const trial = await I(ana, L3, { kind: 'aula_experimental', body: 'Fez a aula experimental de fundamentos', occurred_at: localAt(30 * 60e3), lesson_id: aula.id });
ok(trial.status === 201 && trial.body.interaction.lesson.id === aula.id && trial.body.interaction.lesson.date === today, 'aula experimental ligada a uma aula existente');
ok(one('SELECT count(*) n FROM attendance').n === ATT0 && JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id')) === ATT_ROWS0, 'aula experimental NÃO cria, altera nem apaga presença');
const old = await I(ana, L3, { kind: 'nota', body: 'Nota antiga', occurred_at: when3 });
ok(old.status === 201 && old.body.interaction.occurred_at === new Date(Date.parse(when3 + ':00.000-03:00')).toISOString(), 'data e hora locais da academia viram UTC (America/Sao_Paulo)');
const bad = async (b, m) => ok((await I(ana, L3, { kind: 'nota', body: 'x', occurred_at: localAt(), ...b })).status === 400, m);
await bad({ kind: 'sistema' }, 'tipo "sistema" é só do servidor: 400');
await bad({ kind: 'sms' }, 'tipo fora da lista: 400');
await bad({ kind: undefined }, 'sem tipo: 400');
await bad({ body: '   ' }, 'texto vazio: 400');
await bad({ body: 'x'.repeat(2001) }, 'texto com mais de 2000 caracteres: 400');
await bad({ occurred_at: '2026-13-01T10:00' }, 'data inválida: 400');
await bad({ occurred_at: today }, 'data sem horário: 400');
await bad({ occurred_at: localAt(-2 * D) }, 'data no futuro: 400');
await bad({ occurred_at: localAt(800 * D) }, 'data com mais de 2 anos: 400');
await bad({ lesson_id: aula.id }, 'aula numa interação que não é aula experimental: 400');
await bad({ kind: 'aula_experimental', lesson_id: '00000000-0000-4000-8000-000000000000' }, 'aula inexistente: 400');
ok((await I(ana, '00000000-0000-4000-8000-000000000000', { kind: 'nota', body: 'x', occurred_at: localAt() })).status === 404, 'interação em interessado inexistente: 404');
ok(lastAudit('crm_interaction_created').d.tipo === 'nota' && !lastAudit('crm_interaction_created').detail.includes('Nota antiga'), 'auditoria da interação: só tipo e ids, sem o texto');

console.log('-- histórico: ordem, autor e paginação --');
await call(admin, 'POST', `/api/crm/leads/${L3}/stage`, { stage_id: S.contato });
const adminNote = (await I(admin, L3, { kind: 'nota', body: 'Nota da administração', occurred_at: localAt(2 * H + 30 * 60e3) })).body.interaction;
h = await hist(ana, L3);
const times = h.items.map(i => i.occurred_at);
ok(h.items.length === 9 && times.every((t, i) => !i || times[i - 1] >= t), 'histórico em ordem cronológica (mais recente primeiro, pela data e hora da ocorrência)');
ok(h.items[0].kind === 'sistema' && h.items[h.items.length - 1].body === 'Nota antiga', 'movimentação no meio do histórico; registro com data antiga vai para o lugar certo');
ok(h.items.every(i => i.staff && i.staff.name) && h.items.find(i => i.id === adminNote.id).staff.name === 'Admin Bia', 'cada registro identifica quem registrou');
ok(h.items.find(i => i.id === made.nota.id).can_edit === true && h.items.find(i => i.id === adminNote.id).can_edit === false, 'professora: edita o que registrou, não o da administração');
const hb = await hist(admin, L3);
ok(hb.items.filter(i => i.kind !== 'sistema').every(i => i.can_edit) && hb.items.filter(i => i.kind === 'sistema').every(i => !i.can_edit), 'administrador: edita qualquer interação, nunca as movimentações');
let seen = [], cur = '', pages = 0;
do { const p = await hist(ana, L3, `?limit=4${cur ? '&cursor=' + cur : ''}`); seen.push(...p.items.map(i => i.id)); cur = p.next_cursor; pages++; } while (cur && pages < 10);
ok(pages === 3 && seen.length === 9 && new Set(seen).size === 9 && seen.join() === h.items.map(i => i.id).join(), 'paginação do histórico por cursor (4+4+1), sem repetir nem pular');
ok((await call(ana, 'GET', `/api/crm/leads/${L3}/interactions?limit=101`)).status === 400 && (await call(ana, 'GET', `/api/crm/leads/${L3}/interactions?cursor=abc`)).status === 400, 'histórico: limite acima de 100 ou cursor inválido = 400');

console.log('-- edição e exclusão: autoria e prazo de 7 dias --');
const U = (ck, id, b) => call(ck, 'PUT', `/api/crm/interactions/${id}`, b);
const edit = await U(ana, made.ligacao.id, { kind: 'ligacao', body: 'Ligou e pediu horários', occurred_at: localAt(H) });
ok(edit.status === 200 && edit.body.interaction.body === 'Ligou e pediu horários' && edit.body.interaction.updated_at, 'autora edita a própria interação recente');
a = lastAudit('crm_interaction_updated');
ok(a.d.interacao === made.ligacao.id && a.d.campos.includes('body') && !a.detail.includes('horários'), 'edição auditada só com os nomes dos campos');
const denied = await U(beto, made.whatsapp.id, { kind: 'whatsapp', body: 'outro texto', occurred_at: localAt(2 * H) });
ok(denied.status === 403, 'outro professor não edita (403)');
a = lastAudit('action_denied');
ok(a && a.actor_id === BETO && a.d.acao === 'crm_interaction_update' && a.d.motivo === 'autoria_ou_prazo', 'negação registrada (action_denied: autoria_ou_prazo)');
ok((await call(beto, 'DELETE', `/api/crm/interactions/${made.whatsapp.id}`)).status === 403 && lastAudit('action_denied').d.acao === 'crm_interaction_delete', 'outro professor não exclui (403 + action_denied)');
raw.prepare("UPDATE crm_interactions SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-8 days') WHERE id = ?").run(made.email.id);
ok((await U(ana, made.email.id, { kind: 'email', body: 'mudou', occurred_at: localAt(3 * H) })).status === 403 && (await call(ana, 'DELETE', `/api/crm/interactions/${made.email.id}`)).status === 403, 'autora não edita nem exclui com 7 dias ou mais');
ok(!(await hist(ana, L3)).items.find(i => i.id === made.email.id).can_edit, 'tela recebe can_edit = false depois do prazo');
ok((await U(admin, made.email.id, { kind: 'email', body: 'Corrigido pela administração', occurred_at: localAt(3 * H) })).status === 200, 'administrador edita depois do prazo e de outra pessoa');
ok((await U(ana, made.visita.id, { kind: 'aula_experimental', body: 'Na verdade foi aula experimental', occurred_at: localAt(4 * H), lesson_id: aula.id })).body.interaction.lesson.id === aula.id, 'edição troca o tipo e liga uma aula');
ok((await U(ana, made.visita.id, { kind: 'nota', body: 'x', occurred_at: localAt(4 * H), lesson_id: aula.id })).status === 400, 'edição: aula fora de aula experimental = 400');
const noChange = await U(ana, made.nota.id, { kind: 'nota', body: made.nota.body, occurred_at: localAt(5 * H) });
const evBefore = one("SELECT count(*) n FROM audit_log WHERE event = 'crm_interaction_updated'").n;
ok((await U(ana, made.nota.id, { kind: 'nota', body: made.nota.body, occurred_at: localAt(5 * H) })).status === 200 && one("SELECT count(*) n FROM audit_log WHERE event = 'crm_interaction_updated'").n === evBefore, 'edição sem mudança não gera evento');
ok(noChange.status === 200, 'edição sem mudança: 200');
const sys = (await hist(admin, L3)).items.find(i => i.kind === 'sistema');
ok((await U(admin, sys.id, { kind: 'nota', body: 'x', occurred_at: localAt() })).status === 409 && (await call(admin, 'DELETE', `/api/crm/interactions/${sys.id}`)).status === 409, 'movimentação no funil não é editada nem excluída (nem pelo administrador): 409');
ok((await call(ana, 'DELETE', `/api/crm/interactions/${made.nota.id}`)).status === 200 && !one('SELECT 1 x FROM crm_interactions WHERE id = ?', made.nota.id), 'autora exclui a própria interação recente');
a = lastAudit('crm_interaction_deleted');
ok(a.d.interacao === made.nota.id && a.d.tipo === 'nota' && a.d.lead === L3, 'exclusão auditada (ids e tipo)');
ok((await call(admin, 'DELETE', `/api/crm/interactions/${made.whatsapp.id}`)).status === 200, 'administrador exclui interação de outra pessoa');
ok((await call(ana, 'DELETE', '/api/crm/interactions/00000000-0000-4000-8000-000000000000')).status === 404 && (await U(ana, '00000000-0000-4000-8000-000000000000', { kind: 'nota', body: 'x', occurred_at: localAt() })).status === 404, 'interação inexistente: 404');

console.log('-- interessado arquivado, convertido e perdido --');
await call(ana, 'POST', `/api/crm/leads/${L3}/archive`);
ok((await I(ana, L3, { kind: 'nota', body: 'x', occurred_at: localAt() })).status === 409 && (await U(ana, made.ligacao.id, { kind: 'ligacao', body: 'y', occurred_at: localAt(H) })).status === 409
  && (await call(ana, 'POST', `/api/crm/leads/${L3}/stage`, { stage_id: S.neg })).status === 409 && (await call(ana, 'POST', `/api/crm/leads/${L3}/lose`, { category: 'preco' })).status === 409, 'arquivado: não registra, não edita, não move, não perde (409)');
ok((await hist(ana, L3)).items.every(i => !i.can_edit), 'arquivado: histórico só leitura (can_edit = false)');
await call(ana, 'POST', `/api/crm/leads/${L3}/archive`, { archived: false });
const L4 = await lead(ana, { name: 'Convertido Silva', phone: '(11) 91111-0004', source: 'site' });
raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), stage_id = ? WHERE id = ?").run(aluno.id, S.ganho, L4);
ok((await I(ana, L4, { kind: 'nota', body: 'x', occurred_at: localAt() })).status === 409 && (await call(ana, 'POST', `/api/crm/leads/${L4}/stage`, { stage_id: S.novo })).status === 409
  && (await call(ana, 'POST', `/api/crm/leads/${L4}/lose`, { category: 'preco' })).status === 409, 'convertido: não registra interação, não move, não perde (409)');
await call(ana, 'POST', `/api/crm/leads/${L1}/lose`, { category: 'sem_resposta' });
ok((await I(ana, L1, { kind: 'ligacao', body: 'Tentou de novo, sem resposta', occurred_at: localAt() })).status === 201, 'perdido: ainda recebe interações (o histórico continua)');
ok(count(await funnel(), S.ganho) === 1, 'funil: convertido conta na etapa de ganho');

console.log('-- sessão, CSRF e Portal --');
const routes = [['GET', '/api/crm/funnel'], ['POST', `/api/crm/leads/${L3}/stage`, { stage_id: S.neg }], ['POST', `/api/crm/leads/${L3}/lose`, { category: 'preco' }],
  ['GET', `/api/crm/leads/${L3}/interactions`], ['POST', `/api/crm/leads/${L3}/interactions`, { kind: 'nota', body: 'x', occurred_at: localAt() }],
  ['PUT', `/api/crm/interactions/${made.ligacao.id}`, { kind: 'nota', body: 'x', occurred_at: localAt() }], ['DELETE', `/api/crm/interactions/${made.ligacao.id}`]];
let all401 = true;
for (const [m, p, b] of routes) if ((await call('', m, p, b)).status !== 401) all401 = false;
ok(all401, 'sem sessão: 401 em todas as rotas novas');
let csrf = true;
for (const [m, p, b] of routes.filter(r => r[0] !== 'GET')) if ((await call(ana, m, p, b, { 'x-tatame': '' })).status !== 403) csrf = false;
ok(csrf, 'escrita sem o cabeçalho x-tatame: 403 (CSRF)');
const portalStu = (await call(admin, 'POST', '/api/students', { name: 'Aluna Do Portal', birth_date: '1995-01-01', start_date: '2024-02-01' })).body.student;
const inv = (await call(admin, 'POST', `/api/students/${portalStu.id}/portal/invite`, { kind: 'student', email: 'portal@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'portal@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
let portal = /^tatame_pid=/.test(pck);
for (const [m, p, b] of routes) if ((await call(pck, m, p, b)).status !== 401) portal = false;
ok(portal, 'sessão do Portal não abre nenhuma rota nova do CRM (401)');
ok(one('SELECT count(*) n FROM crm_interactions WHERE id = ?', made.ligacao.id).n === 1, 'nada foi gravado pelas tentativas sem permissão');

console.log('-- integridade, presença e anonimização --');
ck = null; try { raw.prepare("INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, from_stage_id) VALUES ('11111111-1111-4111-8111-111111111111', ?, 'nota', 'x', '2026-01-01T00:00:00.000Z', ?)").run(L3, S.novo); } catch (e) { ck = e; }
ok(ck && /CHECK/.test(ck.message), 'banco: só registro "sistema" guarda etapa de/para (CHECK)');
ok(one('SELECT count(*) n FROM attendance').n === ATT0 && JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id')) === ATT_ROWS0, 'nenhuma presença criada, alterada ou apagada em toda a suíte');
ok(!all("SELECT detail FROM audit_log WHERE event LIKE 'crm_%'").some(r => /manhã|Registro|Nota|Ligou|horários|administração/.test(r.detail || '')), 'auditoria do CRM sem texto livre');
await call(ana, 'POST', `/api/crm/leads/${L3}/lose`, { category: 'outro', reason: 'Mudou-se para Campinas' });
const anon = loadSql(dumpSql(raw)), { sensitive } = anonymize(anon);
const leak = leakReport(anon, sensitive);
ok(leak.count === 0, 'anonimização: sem vazamento (texto das interações e detalhe da perda)' + (leak.count ? ' ' + JSON.stringify(leak) : ''));
const al = anon.prepare('SELECT lost_category, lost_reason, lost_stage_id FROM crm_leads WHERE id = ?').get(L3);
ok(al.lost_category === 'outro' && al.lost_reason !== 'Mudou-se para Campinas' && al.lost_stage_id === S.contato, 'anonimização: motivo da lista e etapa ficam; o detalhe livre é substituído');
ok(anon.prepare("SELECT count(*) n FROM crm_interactions WHERE kind = 'sistema' AND to_stage_id IS NOT NULL").get().n >= 5, 'anonimização: movimentações (de/para) preservadas para relatório');
const delRes = await call(admin, 'DELETE', `/api/crm/leads/${L3}`);
ok(delRes.status === 200 && one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', L3).n === 0, 'exclusão definitiva (admin) leva interações e movimentações junto');

console.log(fails ? `\n${fails} FALHA(S)` : '\nCRM FUNIL OK');
process.exit(fails ? 1 : 0);
