// CRM-08: relatórios do CRM. Funil por coorte (cada interessado uma vez, pela situação atual), taxas e denominadores, períodos e
// datas-limite (fuso da academia), período anterior, origem (com "não informada"), perdas (motivo, etapa, série), atividades e
// tarefas (concluída não é conversão), tempo de conversão (datas inconsistentes ignoradas), tempo na etapa, retenção idêntica à
// CRM-07, filtros, permissões, isolamento entre academias (um banco por academia), CSV (BOM, aspas, ponto e vírgula, fórmula,
// nada de contato), banco vazio e "relatório não grava nada". Banco em memória (d1shim). Nenhum acesso remoto.
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
function academy() {
  const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body, headers = {}) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer()); let j = null; try { j = JSON.parse(text); } catch { /* CSV */ }
    return { status: r.status, body: j, text, headers: r.headers, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  return { raw: DB.raw, call };
}
const TZP = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const nowP = () => Object.fromEntries(TZP.formatToParts(new Date(Date.now() - 60e3)).map(x => [x.type, x.value]));
const T = (p => `${p.year}-${p.month}-${p.day}`)(nowP()), NOW = (p => `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`)(nowP());
const addD = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const noon = d => `${d}T15:00:00.000Z`;   // 12:00 no horário da academia
const S = n => `0c7a0000-0000-4000-8000-00000000000${n}`;

// ---------- academia A ----------
const A = academy(), { raw, call } = A;
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setup })).cookie;
for (const [n, e, pw] of [['Ana "Rápida", Souza', 'ana@x.com', 'senhaprof1'], ['Beto Lima', 'beto@x.com', 'senhaprof2']]) await call(admin, 'POST', '/api/staff', { name: n, email: e, password: pw, role: 'professor' });
const ana = (await call('', 'POST', '/api/login', { email: 'ana@x.com', password: 'senhaprof1' })).cookie;
const beto = (await call('', 'POST', '/api/login', { email: 'beto@x.com', password: 'senhaprof2' })).cookie;
const ids = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ANA = ids['ana@x.com'], BETO = ids['beto@x.com'];
const lead = async (ck, b) => (await call(ck, 'POST', '/api/crm/leads', b)).body.lead.id;
// Datas de cenário: o gatilho "conversão definitiva" sai só durante o ajuste e volta idêntico (o mesmo SQL do schema).
const TRG = one("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'crm_leads_conversion_final'").sql;
const setL = (id, cols) => { raw.exec('DROP TRIGGER crm_leads_conversion_final'); try { for (const [k, v] of Object.entries(cols)) raw.prepare(`UPDATE crm_leads SET ${k} = ? WHERE id = ?`).run(v, id); } finally { raw.exec(TRG); } };
let tel = 10;
const L = async (ck, name, source, owner) => lead(ck, { name, phone: `(11) 9${String(tel++).padStart(4, '0')}-0000`, source, owner_id: owner });
// Coorte dos últimos 30 dias (T-29 a T): L1, L2, L3, L5, L8. Fora: L4 e L7 (antes), L6 (arquivado), L9 (UTC T-29, local T-30).
const L1 = await L(ana, '=Soma Teste', 'instagram', ANA);                     // aberto, Novo, cadastro T-5
const L2 = await L(ana, 'Júlia "Ju", Ramos', 'instagram', ANA);               // convertido T-2, cadastro T-10 (8 dias)
const L3 = await L(beto, 'Caio Perdido', 'site', BETO);                       // perdido T-3 (preço) em "Contato feito"
const L4 = await L(beto, 'Davi Antigo', 'whatsapp', BETO);                    // cadastro T-40, convertido T-1 (39 dias)
const L5 = await L(ana, 'Eva Sem Dono', 'indicacao', null);                   // aberto, movido para "Aula experimental agendada"
const L6 = await L(ana, 'Fabio Arquivado', 'site', ANA);                      // arquivado
const L7 = await L(beto, 'Gil Velho', 'evento', BETO);                        // cadastro T-35, perdido T-33 (horário)
const L8 = await L(ana, 'Hana Datas', 'evento', null);                        // cadastro T-6, convertido "T-8" (inconsistente)
const L9 = await L(beto, 'Ivo Fuso', 'outro', BETO);                          // cadastro 02:00Z de T-29 = 23:00 de T-30 local
const T_L6 = (await call(ana, 'POST', '/api/crm/tasks', { lead_id: L6, title: 'Tarefa de arquivado', due_date: addD(T, -1), assignee_id: ANA })).body.task.id;
await call(ana, 'POST', `/api/crm/leads/${L6}/archive`);
await call(beto, 'POST', `/api/crm/leads/${L3}/stage`, { stage_id: S(2) });
await call(beto, 'POST', `/api/crm/leads/${L3}/lose`, { category: 'preco' });
await call(beto, 'POST', `/api/crm/leads/${L7}/lose`, { category: 'horario' });
await call(ana, 'POST', `/api/crm/leads/${L5}/stage`, { stage_id: S(3) });
for (const [id, nm] of [[L2, 'Júlia Ramos'], [L4, 'Davi Antigo'], [L8, 'Hana Datas']]) await call(admin, 'POST', `/api/crm/leads/${id}/convert`, { mode: 'novo', student: { name: nm } });
setL(L1, { created_at: noon(addD(T, -5)) }); setL(L2, { created_at: noon(addD(T, -10)), converted_at: noon(addD(T, -2)) });
setL(L3, { created_at: noon(addD(T, -20)), lost_at: noon(addD(T, -3)) }); setL(L4, { created_at: noon(addD(T, -40)), converted_at: noon(addD(T, -1)) });
setL(L5, { created_at: noon(addD(T, -3)) }); setL(L6, { created_at: noon(addD(T, -4)) }); setL(L7, { created_at: noon(addD(T, -35)), lost_at: noon(addD(T, -33)) });
setL(L8, { created_at: noon(addD(T, -6)), converted_at: noon(addD(T, -8)) }); setL(L9, { created_at: `${addD(T, -29)}T02:00:00.000Z` });
// Atividades: 3 com interessados (Ana 2, Beto 1), 1 contato com aluno (Ana, "quer voltar"), 1 antiga (fora do período).
await call(ana, 'POST', `/api/crm/leads/${L1}/interactions`, { kind: 'ligacao', body: 'Ligou', occurred_at: NOW });
await call(ana, 'POST', `/api/crm/leads/${L5}/interactions`, { kind: 'whatsapp', body: 'Mandou mensagem', occurred_at: NOW });
await call(beto, 'POST', `/api/crm/leads/${L3}/interactions`, { kind: 'nota', body: 'Achou caro', occurred_at: NOW });
const old = await call(ana, 'POST', `/api/crm/leads/${L1}/interactions`, { kind: 'visita', body: 'Visita antiga', occurred_at: NOW });
raw.prepare('UPDATE crm_interactions SET occurred_at = ? WHERE id = ?').run(noon(addD(T, -40)), old.body.interaction.id);
// Retenção (CRM-07): S1 sem treinar há 20 dias com contato ontem; S2 contatado há 5 dias e voltou há 2 (presença oficial).
const stu = async name => (await call(admin, 'POST', '/api/students', { name, birth_date: '1990-01-01', start_date: addD(T, -90) })).body.student.id;
const S1 = await stu('Sara Ausente'), S2 = await stu('Tomás Voltou');
let h = 6; const lesson = async (d, sids) => { const t = String(h++).padStart(2, '0'); await call(admin, 'POST', '/api/lessons', { date: d, start_time: `${t}:00`, end_time: `${t}:50`, student_ids: sids }); };
await lesson(addD(T, -20), [S1]); await lesson(addD(T, -30), [S2]);
await call(ana, 'POST', `/api/students/${S1}/interactions`, { kind: 'ligacao', body: 'Quer voltar', occurred_at: `${addD(T, -1)}T10:00`, outcome: 'quer_voltar' });
await call(ana, 'POST', `/api/students/${S2}/interactions`, { kind: 'whatsapp', body: 'Combinou', occurred_at: `${addD(T, -5)}T10:00`, outcome: 'conversou' });
await lesson(addD(T, -2), [S2]);
// Tarefas: pendente atrasada (Ana), pendente futura (Beto), concluída hoje (Ana); a do arquivado não entra nas pendentes.
await call(ana, 'POST', '/api/crm/tasks', { lead_id: L1, title: 'Retornar', due_date: addD(T, -2), assignee_id: ANA });
await call(ana, 'POST', '/api/crm/tasks', { lead_id: L5, title: 'Confirmar aula', due_date: addD(T, 3), assignee_id: BETO });
const TD = (await call(ana, 'POST', '/api/crm/tasks', { student_id: S1, title: 'Ligar de novo', due_date: T, assignee_id: ANA })).body.task.id;
const conv0 = one("SELECT count(*) n FROM crm_leads WHERE status = 'convertido'").n;
await call(ana, 'POST', `/api/crm/tasks/${TD}/done`, {});

const snap = () => JSON.stringify(['crm_leads', 'students', 'attendance', 'crm_interactions', 'crm_tasks', 'settings'].map(t => one(`SELECT count(*) n FROM ${t}`).n));
const SNAP0 = snap();
const R = async (q = '', ck = admin) => call(ck, 'GET', '/api/crm/reports' + q);
const F30 = `?from=${addD(T, -29)}&to=${T}`;

console.log('-- funil --');
let r = await R(F30); const F = r.body.funil;
ok(r.status === 200 && r.body.periodo.from === addD(T, -29) && r.body.periodo.to === T && r.body.periodo.agrupamento === 'dia', 'período e agrupamento informados (até 31 dias: por dia)');
ok(F.total === 5 && F.aberto === 2 && F.convertido === 2 && F.perdido === 1, 'coorte: 5 cadastrados no período (2 em aberto, 2 convertidos, 1 perdido)');
ok(F.taxa_conversao === 40 && F.taxa_perda === 20, 'taxas: convertidos ÷ cadastrados = 40%; perdidos ÷ cadastrados = 20%');
ok(F.etapas.reduce((t, s) => t + s.count, 0) === F.total, 'cada interessado conta uma vez: soma das etapas = total');
const ec = id => F.etapas.find(s => s.id === id).count;
ok(ec(S(1)) === 1 && ec(S(3)) === 1 && ec(S(6)) === 2 && ec(S(7)) === 1 && ec(S(2)) === 0, 'por etapa atual (o perdido conta em Perdido, não onde estava)');
ok(F.arquivados_fora === 1, 'arquivado fica fora dos cálculos (e é informado)');
ok(F.serie.reduce((t, s) => t + s.cadastrados, 0) === 5 && F.serie[0].start <= addD(T, -29) && F.serie.every(s => 'convertidos' in s && 'perdidos' in s), 'série por dia cobre o período e soma o total');
ok((await R(`?from=${addD(T, -89)}&to=${T}`)).body.periodo.agrupamento === 'semana', 'até 120 dias: por semana');
ok(F.anterior && F.anterior.from === addD(T, -59) && F.anterior.to === addD(T, -30) && F.anterior.total === 3 && F.anterior.convertido === 1 && F.anterior.taxa_conversao === 33.3 && F.anterior.suficiente,
  'período anterior do mesmo tamanho: 3 cadastrados (L4, L7 e L9 pelo fuso), 33,3%');
r = await R(`?from=${addD(T, -5)}&to=${T}`);
ok(r.body.funil.total === 2 && r.body.periodo.agrupamento === 'dia', 'data-limite inclusiva: cadastro em T-5 entra no período T-5..T (com L5)');
r = await R(`?from=${addD(T, -6)}&to=${addD(T, -6)}`);
ok(r.body.funil.total === 1 && r.body.funil.convertido === 1, 'período de um dia');
r = await R(`?from=${addD(T, -30)}&to=${addD(T, -30)}`);
ok(r.body.funil.total === 1 && (await R(`?from=${addD(T, -29)}&to=${addD(T, -29)}`)).body.funil.total === 0, 'fuso: 02:00 UTC de T-29 é 23:00 de T-30 na academia');
r = await R('');
ok(r.body.periodo.total && r.body.periodo.from === null && r.body.periodo.inicio_dados === addD(T, -40) && r.body.funil.total === 8 && r.body.funil.anterior === null && r.body.periodo.agrupamento === 'semana',
  'todo o período: 8 interessados (sem o arquivado), desde o primeiro cadastro (40 dias: por semana), sem comparação');
ok((await R(`?from=${addD(T, -200)}&to=${T}`)).body.periodo.agrupamento === 'mes', 'acima de 120 dias: por mês');

console.log('-- filtros --');
ok((await R(F30 + '&owner=' + ANA)).body.funil.total === 2 && (await R(F30 + '&owner=' + ANA)).body.funil.taxa_conversao === 50, 'responsável: Ana tem 2 (1 convertido, 50%)');
ok((await R(F30 + '&owner=nenhum')).body.funil.total === 2, 'sem responsável: 2');
ok((await R(F30 + '&status=perdido')).body.funil.total === 1 && (await R(F30 + '&stage=' + S(1))).body.funil.total === 1, 'situação e etapa');
for (const [q, why] of [[`?from=${T}&to=${addD(T, -1)}`, 'início depois do fim'], ['?owner=abc', 'responsável inválido'], ['?stage=00000000-0000-4000-8000-000000000000', 'etapa inexistente'],
  ['?status=ganho', 'situação inválida'], ['?from=2026-13-01', 'data inválida'], ['?owner=00000000-0000-4000-8000-000000000000', 'responsável inexistente']])
  ok((await R(q)).status === 400, `filtro recusado: ${why} (400)`);

console.log('-- origem --');
r = await R(F30); const O = Object.fromEntries(r.body.origem.map(o => [o.source, o]));
ok(O.instagram.total === 2 && O.instagram.convertidos === 1 && O.instagram.taxa_conversao === 50 && O.evento.total === 1 && O.evento.taxa_conversao === 100 && O.site.taxa_conversao === 0, 'por origem: total, convertidos e taxa');
ok(O.nao_informada && O.nao_informada.total === 0 && O.nao_informada.taxa_conversao === null && !O.whatsapp && !O.passou_na_porta, '"Não informada" sempre tem linha própria; origens sem interessados não aparecem (nada inventado)');
ok(r.body.origem.reduce((t, o) => t + o.total, 0) === r.body.funil.total, 'soma das origens = total da coorte');
let threw = false; try { raw.prepare("INSERT INTO crm_leads (id, name, phone, phone_digits, stage_id) VALUES ('99999999-9999-4999-8999-999999999999', 'Sem Origem', '11 90000-9999', '11900009999', ?)").run(S(1)); } catch { threw = true; }
ok(threw, 'o banco exige origem no cadastro: "não informada" só aparece com dados importados de fora');

console.log('-- perdas --');
const PD = r.body.perdas;
ok(PD.total === 1 && PD.motivos.length === 1 && PD.motivos[0].motivo === 'preco' && PD.motivos[0].label === 'Preço' && PD.etapas[0].name === 'Contato feito', 'perdas no período: motivo registrado e etapa em que perdeu');
r = await R('');
ok(r.body.perdas.total === 2 && r.body.perdas.motivos.map(m => m.motivo).sort().join() === 'horario,preco' && r.body.perdas.serie.reduce((t, s) => t + s.perdidos, 0) === 2, 'todo o período: 2 perdas, motivos como registrados, série por mês');
ok(one('SELECT lost_category c FROM crm_leads WHERE id = ?', L3).c === 'preco', 'motivo registrado não muda');

console.log('-- atividades e tarefas --');
r = await R(F30); const AT = r.body.atividades, tk = k => AT.tipos.find(t => t.kind === k);
ok(AT.total === 5 && tk('ligacao').interessados === 1 && tk('ligacao').alunos === 1 && tk('whatsapp').interessados === 1 && tk('whatsapp').alunos === 1 && tk('nota').interessados === 1 && tk('visita').total === 0,
  'por tipo, separando interessados e alunos (movimentações automáticas e a visita antiga não contam)');
ok(AT.pessoas.find(p => p.id === ANA).total === 4 && AT.pessoas.find(p => p.id === BETO).total === 1, 'por pessoa');
ok(AT.resultados.find(o => o.outcome === 'quer_voltar').count === 1 && AT.resultados.find(o => o.outcome === 'conversou').count === 1 && AT.resultados.find(o => o.outcome === 'nao_volta').count === 0, 'resultados dos contatos com aluno no período');
ok(AT.tarefas.pendentes === 2 && AT.tarefas.atrasadas === 1 && AT.tarefas.concluidas === 1, 'tarefas: 2 pendentes (a do arquivado não), 1 atrasada, 1 concluída no período');
const tp = id => AT.tarefas.pessoas.find(p => p.id === id);
ok(tp(ANA).pendentes === 1 && tp(ANA).atrasadas === 1 && tp(ANA).concluidas === 1 && tp(BETO).pendentes === 1 && tp(BETO).concluidas === 0, 'tarefas por responsável');
ok(one("SELECT count(*) n FROM crm_leads WHERE status = 'convertido'").n === conv0 && r.body.funil.convertido === 2, 'tarefa concluída não é conversão');
ok((await R(F30 + '&owner=' + BETO)).body.atividades.total === 1 && (await R(F30 + '&owner=' + BETO)).body.atividades.tarefas.pendentes === 1, 'responsável filtra atividades (autor) e tarefas (responsável)');

console.log('-- conversão e tempo --');
const CV = (await R(F30)).body.conversao;
ok(CV.total === 3 && CV.com_tempo === 2 && CV.ignorados === 1, 'convertidos no período pela data da conversão: 3; a data inconsistente (conversão antes do cadastro) é ignorada no tempo');
ok(CV.media_dias === 23.5 && CV.mediana_dias === 23.5 && CV.min_dias === 8 && CV.max_dias === 39, 'tempo: média 23,5, mediana 23,5, menor 8, maior 39 dias');
ok(CV.faixas.find(x => x.label === '8 a 30 dias').count === 1 && CV.faixas.find(x => x.label === '31 a 90 dias').count === 1 && CV.faixas.reduce((t, x) => t + x.count, 0) === CV.com_tempo, 'faixas de tempo');
ok(CV.comparacao.perdidos.total === 1 && CV.comparacao.perdidos.media_dias === 17 && CV.comparacao.convertidos.total === 3, 'comparação: perdido levou 17 dias até a perda');
ok(CV.comparacao.perdidos.media_interacoes === 1 && CV.comparacao.convertidos.media_interacoes === 0, 'comparação: média de interações (sem as automáticas)');
const par = Object.fromEntries(CV.parados.map(p => [p.id, p]));
ok(CV.parados_total === 3 && CV.parados[0].id === L9 && par[L9].dias === 30 && par[L1].dias === 5 && par[L5].dias === 0 && par[L5].exato && par[L1].exato, 'parados: em aberto, do mais antigo na etapa (desde o cadastro ou a última entrada)');
ok(CV.etapas.find(s => s.id === S(1)).count === 2 && CV.etapas.find(s => s.id === S(1)).media_dias === 17.5 && CV.etapas.find(s => s.id === S(1)).max_dias === 30, 'tempo médio e maior tempo por etapa');
await call(ana, 'PUT', `/api/crm/leads/${L5}`, { name: 'Eva Sem Dono', phone: '(11) 90014-0000', source: 'indicacao', stage_id: S(4) });
ok(!(await R(F30)).body.conversao.parados.find(p => p.id === L5).exato, 'etapa trocada pela edição (sem registro do funil): tempo marcado como estimado');

console.log('-- retenção (CRM-07) --');
r = await R(F30);
const ret = await call(admin, 'GET', `/api/crm/retention?from=${addD(T, -29)}&to=${T}`), st = (await call(admin, 'GET', '/api/state')).body;
ok(JSON.stringify({ risk_days: ret.body.risk_days, ...ret.body.kpis }) === JSON.stringify(r.body.retencao), 'retenção = os mesmos indicadores da CRM-07 (mesma fonte, nenhuma regra nova)');
ok(r.body.retencao.em_risco === st.dashboard.kpis.at_risk && r.body.retencao.contatados === 2 && r.body.retencao.retornaram === 1 && r.body.retencao.taxa.pct === 50, 'em risco igual ao Painel; 2 contatados, 1 retorno com presença oficial, 50%');
ok(r.body.retencao.pendentes === 0 && r.body.retencao.atrasadas === 0, 'tarefas de alunos pendentes e atrasadas (a do aluno foi concluída)');

console.log('-- permissões --');
const den0 = one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied'").n;
ok((await R(F30, ana)).status === 403 && (await call(ana, 'GET', '/api/crm/reports.csv')).status === 403, 'professor não vê nem exporta (403)');
ok(one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied'").n === den0 + 2, 'negações na auditoria (action_denied)');
ok((await R(F30, '')).status === 401 && (await call('', 'GET', '/api/crm/reports.csv')).status === 401, 'sem sessão: 401');
const pinv = (await call(admin, 'POST', `/api/students/${S1}/portal/invite`, { kind: 'student', email: 'sara@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'sara@x.com', code: pinv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
ok((await R(F30, pck)).status === 401 && (await call(pck, 'GET', '/api/crm/reports.csv')).status === 401, 'sessão do Portal: 401');

console.log('-- CSV --');
const cnt0 = one("SELECT count(*) n FROM audit_log WHERE event = 'crm_report_exported'").n;
const c = await call(admin, 'GET', `/api/crm/reports.csv${F30}&owner=${ANA}`);
const parse = s => { const rows = []; let row = [], f = '', q = false; for (let i = 0; i < s.length; i++) { const ch = s[i];
  if (q) { if (ch === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
  else if (ch === '"') q = true; else if (ch === ';') { row.push(f); f = ''; } else if (ch === '\r' && s[i + 1] === '\n') { row.push(f); rows.push(row); row = []; f = ''; i++; } else f += ch; }
  row.push(f); rows.push(row); return rows; };
ok(c.status === 200 && /text\/csv; charset=utf-8/.test(c.headers.get('content-type')) && /attachment; filename="crm-relatorio-.+\.csv"/.test(c.headers.get('content-disposition')), 'CSV: tipo e nome do arquivo');
ok(c.text.charCodeAt(0) === 0xfeff, 'CSV com BOM (acentos no Excel)');
const rows = parse(c.text.slice(1));
ok(rows[0].join('|') === 'Seção|Indicador|Item|Valor|Observação' && rows.every(x => x.length === 5), 'cabeçalhos claros; todas as linhas com 5 campos (aspas e ponto e vírgula tratados)');
ok(rows.some(x => x[0] === 'Filtros' && x[1] === 'Responsável' && x[3] === 'Ana "Rápida", Souza'), 'aspas, vírgula e acento preservados no campo');
ok(rows.some(x => x[1] === 'Taxa de conversão (%)' && x[2] === '' && x[3] === '50'), 'CSV respeita o filtro (Ana: 50%)');
ok(rows.some(x => x[1] === 'Há mais tempo na etapa' && x[2].startsWith("'=Soma Teste")), 'nome começando com = vira texto (sem fórmula)');
ok(!['(11) 9', '@x.com', 'Ligou', 'Achou caro', 'Mandou mensagem', 'Combinou', 'Retornar', 'Confirmar aula', 'Ligar de novo'].some(x => c.text.includes(x)), 'sem telefone, e-mail, texto de interação nem título de tarefa');
ok(rows.some(x => x[0] === 'Retenção' && x[1] === 'Taxa de recuperação (%)' && x[3] === '50'), 'retenção no CSV');
ok(rows.some(x => x[1] === 'Tempo médio até a conversão (dias)') && rows.find(x => x[1] === 'Tempo médio até a conversão (dias)')[3] === '8', 'tempo de conversão filtrado (Ana: 8 dias)');
const ev = one("SELECT * FROM audit_log WHERE event = 'crm_report_exported' ORDER BY id DESC LIMIT 1"), evd = JSON.parse(ev.detail);
ok(one("SELECT count(*) n FROM audit_log WHERE event = 'crm_report_exported'").n === cnt0 + 1 && ev.target_id === 'crm_relatorio.csv' && evd.linhas === rows.length - 1 && evd.filtros.join() === 'responsavel' && evd.todo_periodo === false && !/Ana/.test(ev.detail),
  'auditoria: crm_report_exported com linhas e quais filtros (sem nomes)');
ok((await R('?status=x')).status === 400 && (await call(admin, 'GET', '/api/crm/reports.csv?status=x')).status === 400, 'CSV com filtro inválido: 400, nada exportado');

console.log('-- relatório não grava nada --');
ok(snap() === SNAP0, 'nenhum interessado, aluno, presença, interação, tarefa ou configuração criados pelos relatórios');

// ---------- academia B: banco próprio ----------
console.log('-- isolamento e banco vazio --');
const B = academy(), sB = generateCode(); B.raw.exec(buildSetupSql(sB));
const adminB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Academia Tigre', name: 'Admin Caio', email: 'caio@y.com', password: 'cordafina-72', setup_code: sB })).cookie;
let e = await B.call(adminB, 'GET', '/api/crm/reports');
ok(e.status === 200 && e.body.funil.total === 0 && e.body.funil.taxa_conversao === null && e.body.periodo.inicio_dados === null && e.body.conversao.media_dias === null && e.body.atividades.total === 0
  && e.body.perdas.total === 0 && e.body.retencao.em_risco === 0 && e.body.retencao.taxa.pct === null && e.body.conversao.parados.length === 0, 'banco vazio: zeros e taxas "sem dado" (null), nada inventado');
e = await B.call(adminB, 'GET', '/api/crm/reports.csv');
ok(e.status === 200 && /nenhum interessado cadastrado/.test(e.text), 'CSV do banco vazio');
ok((await B.call(admin, 'GET', '/api/crm/reports')).status === 401, 'a sessão da academia A não vale na academia B');
await B.call(adminB, 'POST', '/api/crm/leads', { name: 'Lead Tigre', phone: '(21) 98888-0000', source: 'site' });
ok((await B.call(adminB, 'GET', '/api/crm/reports')).body.funil.total === 1 && (await R('')).body.funil.total === 8, 'cada academia só vê o próprio banco');

console.log(fails ? `\n${fails} FALHA(S) NOS RELATÓRIOS` : '\nCRM RELATÓRIOS OK');
process.exit(fails ? 1 : 0);
