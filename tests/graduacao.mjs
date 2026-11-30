// GRD-01: graduação e evolução técnica configurável. Sistemas por modalidade (faixas, ordem, graus, cor, critérios), aluno em
// mais de uma modalidade, promoção normal, salto com e sem justificativa, regressão recusada, data efetiva, idempotência,
// concorrência entre promoções, correção administrativa vinculada à original com o histórico preservado, avaliações
// (agendada, realizada, cancelada, anulada) sem promoção automática, apoio ao professor só com presença oficial (chamada),
// configuração editável sem reescrever o histórico, indicadores e filtros, ficha do aluno, permissões, CSRF, Portal,
// isolamento entre academias, integridade, imutabilidade, rollback, anonimização e auditoria. Banco em memória (d1shim).
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';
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
    return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  // Corrida de verdade: os batches esperam uns pelos outros (todas as leituras antes de qualquer escrita).
  const race = (n = 2) => {
    let waiting = 0, release; const gate = new Promise(r => { release = r; });
    const db = { ...DB, batch: async stmts => { if (++waiting >= n) release(); await Promise.race([gate, new Promise(r => setTimeout(r, 2000))]); return DB.batch(stmts); } };
    const e = { DB: db, ASSETS: env.ASSETS };
    return (ck, method, path, b) => W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: JSON.stringify(b) }), e)
      .then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
  };
  // Escrita concorrente determinística: fn roda logo antes do próximo batch (o que outra requisição grava entre a leitura e a
  // escrita desta). Só o primeiro batch da chamada é interceptado.
  const hooked = fn => {
    let pending = fn;
    const db = { ...DB, batch: async stmts => { if (pending) { const h = pending; pending = null; await h(stmts); } return DB.batch(stmts); } };
    const e = { DB: db, ASSETS: env.ASSETS };
    return (ck, method, path, b) => W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: JSON.stringify(b) }), e)
      .then(async r => ({ status: r.status, body: await r.json().catch(() => null) }));
  };
  return { DB, raw: DB.raw, call, race, hooked };
}
const A = academy(), { raw, call } = A;
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const all = (sql, ...p) => raw.prepare(sql).all(...p);
const nAudit = ev => one('SELECT count(*) n FROM audit_log WHERE event = ?', ev).n;
const lastAudit = ev => { const r = one('SELECT * FROM audit_log WHERE event = ? ORDER BY id DESC LIMIT 1', ev); return r && { ...r, d: JSON.parse(r.detail) }; };
const denied = acao => one("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND json_extract(detail, '$.acao') = ?", acao).n;
const attSnap = () => JSON.stringify(all('SELECT * FROM attendance ORDER BY lesson_id, student_id'));
const nRec = () => one('SELECT count(*) n FROM grad_records').n;
const throws = sql => { try { raw.exec(sql); return false; } catch { return true; } };
let rq = 0; const RID = () => `req-grad-${String(++rq).padStart(4, '0')}`;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const ago = d => new Date(Date.parse(today) - d * 864e5).toISOString().slice(0, 10);
const ahead = d => new Date(Date.parse(today) + d * 864e5).toISOString().slice(0, 10);

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Leão', name: 'Admin Bia', email: 'admin@x.com', password: 'cordafina-71', setup_code: setup })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professor Rafael', email: 'rafa@x.com', password: 'senhaprof1', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'rafa@x.com', password: 'senhaprof1' })).cookie;
const RAFA = one("SELECT id FROM staff WHERE email = 'rafa@x.com'").id, BIA = one("SELECT id FROM staff WHERE email = 'admin@x.com'").id;
const HEN = (await call(admin, 'POST', '/api/students', { name: 'Henrique Prado', birth_date: '1990-01-01', start_date: '2023-01-10', belt: 'azul', degrees: 2, belt_since: '2024-01-10', degree_since: '2024-06-01' })).body.student.id;
const LUCAS = (await call(admin, 'POST', '/api/students', { name: 'Lucas Pequeno', birth_date: '2016-06-01', start_date: '2024-01-10' })).body.student.id;
for (const d of [40, 30, 20, 10, 5]) await call(admin, 'POST', '/api/lessons', { date: ago(d), start_time: '07:00', end_time: '08:00', student_ids: [HEN, LUCAS] });
const LEGACY0 = JSON.stringify(all('SELECT id, belt, degrees, belt_since, degree_since FROM students ORDER BY id')), PROMO0 = one('SELECT count(*) n FROM promotions').n;
const ATT0 = attSnap(), STU0 = one('SELECT count(*) n FROM students').n;

console.log('-- configuração dos sistemas --');
const BJJ_LEVELS = [['Branca', 4, '#f4f4f1'], ['Azul', 4, '#1f5fbf'], ['Roxa', 4, '#6b3fa0'], ['Marrom', 4, '#6d4426'], ['Preta', 6, '#111111']].map(([name, degrees, color]) => ({ name, degrees, color }));
let r = await call(admin, 'POST', '/api/grad/systems', { modality: 'Jiu-jitsu', name: 'Adulto', description: 'Faixas adultas da academia', levels: BJJ_LEVELS,
  criteria: [{ name: 'Técnica' }, { name: 'Defesa' }, { name: 'Disciplina', description: 'Pontualidade e respeito' }] });
const BJJ = r.body.system, L = Object.fromEntries(BJJ.levels.map(l => [l.name, l])), C = Object.fromEntries(BJJ.criteria.map(c => [c.name, c]));
ok(r.status === 201 && BJJ.levels.map(l => `${l.position}${l.name}${l.degrees}`).join() === '1Branca4,2Azul4,3Roxa4,4Marrom4,5Preta6' && BJJ.criteria.length === 3 && lastAudit('grad_system_created').d.faixas === 5,
  'administrador cria sistema de jiu-jitsu: faixas em ordem, graus por faixa, cor e critérios (auditado)');
ok((await call(admin, 'POST', '/api/grad/systems', { modality: 'jiu-jitsu', name: 'adulto', levels: [{ name: 'X' }] })).status === 409, 'mesmo sistema na mesma modalidade (sem diferenciar maiúsculas): 409');
r = await call(prof, 'POST', '/api/grad/systems', { modality: 'Judô', name: 'Kyu', levels: [{ name: 'Branca' }] });
ok(r.status === 403 && denied('grad_admin') === 1, 'professor não configura sistema (403 e action_denied grad_admin)');
r = await call(admin, 'POST', '/api/grad/systems', { modality: 'Judô', name: 'Kyu da academia', levels: [{ name: 'Branca', color: '#ffffff' }, { name: 'Cinza', color: '#9a9a9a' }, { name: 'Azul', color: '#2050c0' }, { name: 'Amarela', color: '#e8c52a' }, { name: 'Laranja', color: '#e07a1f', color2: '#ffffff' }] });
const JUDO = r.body.system;
ok(r.status === 201 && JUDO.levels.every(l => l.degrees === 0) && JUDO.criteria.length === 0 && JUDO.levels[4].color2 === '#ffffff', 'judô com sequência própria, sem graus e sem critérios (nada é obrigatório nem universal)');
ok((await call(admin, 'POST', '/api/grad/systems', { modality: 'Karatê', name: 'Shotokan', levels: [{ name: 'Branca' }, { name: 'branca' }] })).status === 400
  && (await call(admin, 'POST', '/api/grad/systems', { modality: 'Karatê', name: 'Shotokan', levels: [] })).status === 400
  && (await call(admin, 'POST', '/api/grad/systems', { modality: 'Karatê', name: 'Shotokan', levels: [{ name: 'Branca', color: 'azul' }] })).status === 400
  && (await call(admin, 'POST', '/api/grad/systems', { modality: 'Karatê', name: 'Shotokan', levels: [{ name: 'Branca', degrees: 11 }] })).status === 400, 'faixa repetida, sem faixas, cor inválida e graus fora do limite: 400');
r = await call(admin, 'POST', `/api/grad/systems/${JUDO.id}/levels`, { name: 'Verde', color: '#2a9d4a' });
ok(r.status === 201 && r.body.system.levels.at(-1).name === 'Verde' && r.body.system.levels.at(-1).position === 6, 'nova faixa entra no fim da sequência');
const JL = r.body.system.levels, order = [JL[0], JL[1], JL[3], JL[4], JL[2], JL[5]].map(l => l.id);
r = await call(admin, 'PUT', `/api/grad/systems/${JUDO.id}/order`, { level_ids: order });
ok(r.status === 200 && r.body.system.levels.map(l => l.name).join() === 'Branca,Cinza,Amarela,Laranja,Azul,Verde' && nAudit('grad_levels_reordered') === 1, 'ordem de progressão reorganizada pelo administrador');
ok((await call(admin, 'PUT', `/api/grad/systems/${JUDO.id}/order`, { level_ids: order.slice(1) })).status === 400 && (await call(prof, 'PUT', `/api/grad/systems/${JUDO.id}/order`, { level_ids: order })).status === 403, 'ordem incompleta: 400; professor: 403');
ok((await call(prof, 'GET', '/api/grad/systems')).body.items.length === 2 && (await call(prof, 'GET', `/api/grad/systems/${BJJ.id}`)).body.system.levels.length === 5, 'professor consulta os sistemas');

console.log('-- aluno no sistema (trajetória) --');
const ENROLL = (ck, b) => call(ck, 'POST', '/api/grad/enrollments', { request_id: RID(), ...b });
r = await ENROLL(prof, { student_id: HEN, system_id: BJJ.id, level_id: L.Azul.id, degree: 2, since: '2024-06-01', note: 'Veio de outra academia' });
const EH = r.body.enrollment;
ok(r.status === 201 && EH.level.name === 'Azul' && EH.degree === 2 && EH.since === '2024-06-01' && EH.recorded_by.id === RAFA && EH.version === 1, 'professor inclui o aluno com a graduação que ele já tem (registro inicial)');
const init = one('SELECT * FROM grad_records WHERE enrollment_id = ?', EH.id);
ok(init.kind === 'inicial' && init.from_level_id === null && init.to_label === 'Azul' && lastAudit('grad_enrolled').target_id === HEN, 'registro inicial gravado e auditado');
ok((await ENROLL(admin, { student_id: HEN, system_id: BJJ.id, level_id: L.Branca.id, since: '2024-01-01' })).status === 409, 'o mesmo aluno não entra duas vezes no mesmo sistema');
ok((await ENROLL(admin, { student_id: LUCAS, system_id: BJJ.id, level_id: L.Azul.id, degree: 5, since: '2024-01-01' })).status === 400
  && (await ENROLL(admin, { student_id: LUCAS, system_id: BJJ.id, level_id: JL[0].id, since: '2024-01-01' })).status === 400
  && (await ENROLL(admin, { student_id: LUCAS, system_id: BJJ.id, level_id: L.Branca.id, since: ahead(3) })).status === 400
  && (await ENROLL(admin, { student_id: '00000000-0000-4000-8000-000000000000', system_id: BJJ.id, level_id: L.Branca.id, since: '2024-01-01' })).status === 404, 'grau que a faixa não tem, faixa de outro sistema, data futura e aluno inexistente: recusados');
const EL = (await ENROLL(admin, { student_id: LUCAS, system_id: BJJ.id, level_id: L.Branca.id, degree: 0, since: '2024-01-10' })).body.enrollment;
const ELJ = (await ENROLL(prof, { student_id: LUCAS, system_id: JUDO.id, level_id: JL[0].id, since: '2024-03-01' })).body.enrollment;
r = await call(prof, 'GET', `/api/students/${LUCAS}/evolution`);
ok(r.status === 200 && r.body.items.length === 2 && r.body.items.map(i => i.system.modality).sort().join() === 'Jiu-jitsu,Judô' && r.body.available.length === 0, 'um aluno em duas modalidades, cada uma com a sua trajetória');

console.log('-- promoção normal e apoio ao professor --');
r = await call(prof, 'GET', `/api/grad/enrollments/${EH.id}`);
ok(r.body.ahead[0].level_id === L.Azul.id && r.body.ahead[0].degree === 3 && r.body.ahead[0].steps === 1 && r.body.ahead[2].level_id === L.Roxa.id && r.body.ahead[2].steps === 3, 'próxima etapa = próximo grau; a faixa seguinte vem depois dos graus');
const sup = r.body.support;
ok(sup.age >= 30 && sup.classes_since === 5 && sup.classes_total === 5 && sup.last_evaluation === null && sup.days_since > 0, 'apoio: idade, tempo e presenças oficiais (chamada) desde a última graduação');
ok(!/"ready"|"apto|"aptos"|previs/.test(JSON.stringify(r.body)), 'nenhum campo de "apto" ou previsão de graduação');
const PROMOTE = (ck, eid, b) => call(ck, 'POST', `/api/grad/enrollments/${eid}/promote`, { request_id: RID(), ...b });
const ridN = RID();
r = await call(prof, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: ridN, level_id: L.Azul.id, degree: 3, effective_date: ago(2), note: 'Boa evolução', expected_version: 1 });
const P1 = r.body.record;
ok(r.status === 201 && !P1.skipped && P1.from.label === 'Azul' && P1.from.degree === 2 && P1.to.degree === 3 && P1.effective_date === ago(2) && P1.staff.id === RAFA, 'professor promove: graduação anterior e nova, data efetiva, observação');
ok(r.body.enrollment.degree === 3 && r.body.enrollment.version === 2 && r.body.enrollment.since === ago(2) && r.body.enrollment.recorded_by.id === RAFA, 'graduação vigente atualizada (versão sobe)');
const pa = lastAudit('grad_promoted');
ok(pa.d.etapas === 1 && pa.d.salto === false && pa.target_id === HEN, 'promoção auditada (etapas, sem salto)');
r = await call(prof, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: ridN, level_id: L.Azul.id, degree: 3, effective_date: ago(2), note: 'Boa evolução', expected_version: 1 });
ok(r.status === 200 && r.body.replay && r.body.record.id === P1.id && nRec() === 4, 'repetir a mesma requisição não duplica a promoção');
ok((await call(prof, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: ridN, level_id: L.Azul.id, degree: 3, effective_date: ago(2) })).status === 409 && nRec() === 4,
  'mesmo id de requisição sem a observação (outro conteúdo): 409, não devolve o registro como se fosse o pedido');
ok((await call(prof, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: ridN, level_id: L.Azul.id, degree: 4 })).status === 409, 'mesmo id de requisição com outro conteúdo: 409');

console.log('-- salto de etapa --');
const n0 = nRec();
r = await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 0, effective_date: today });
ok(r.status === 400 && /justificativa/i.test(r.body.error) && nRec() === n0, 'salto (azul 3 -> roxa, pula o 4º grau) sem justificativa: recusado, nada gravado');
r = await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 0, effective_date: today, justification: 'Campeão estadual; banca avaliou' });
const P2 = r.body.record;
ok(r.status === 201 && P2.skipped && P2.justification === 'Campeão estadual; banca avaliou' && lastAudit('grad_promoted').d.salto === true && lastAudit('grad_promoted').d.etapas === 2, 'salto com justificativa: permitido e marcado');

console.log('-- regressão e validações --');
const n1 = nRec();
r = await PROMOTE(admin, EH.id, { level_id: L.Azul.id, degree: 4, effective_date: today });
ok(r.status === 409 && /n[ãa]o volta/i.test(r.body.error), 'regressão pelo fluxo normal: 409 (mesmo para o administrador)');
ok((await PROMOTE(admin, EH.id, { level_id: L.Roxa.id, degree: 0, effective_date: today })).status === 409 && nRec() === n1, 'repetir a graduação atual: 409, nada gravado');
ok(throws(`INSERT INTO grad_records (id, enrollment_id, student_id, system_id, kind, from_level_id, from_degree, from_label, from_position, to_level_id, to_degree, to_label, to_position, effective_date, prev_id)
  VALUES ('r0000000-0000-4000-8000-000000000001', '${EH.id}', '${HEN}', '${BJJ.id}', 'promocao', '${L.Roxa.id}', 0, 'Roxa', 3, '${L.Azul.id}', 4, 'Azul', 2, '${today}', '${P2.id}')`), 'o banco também recusa promoção para baixo (CHECK)');
ok(throws(`INSERT INTO grad_records (id, enrollment_id, student_id, system_id, kind, from_level_id, from_degree, from_label, from_position, to_level_id, to_degree, to_label, to_position, effective_date, prev_id, skipped)
  VALUES ('r0000000-0000-4000-8000-000000000002', '${EH.id}', '${HEN}', '${BJJ.id}', 'promocao', '${L.Roxa.id}', 0, 'Roxa', 3, '${L.Preta.id}', 0, 'Preta', 5, '${today}', '${P2.id}', 1)`), 'o banco recusa salto sem justificativa (CHECK)');
ok((await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 1, effective_date: ahead(2) })).status === 400 && (await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 1, effective_date: ago(30) })).status === 400,
  'data efetiva no futuro ou antes da graduação atual: 400');
ok((await PROMOTE(prof, EH.id, { level_id: JL[1].id, degree: 0 })).status === 400 && (await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 9 })).status === 400, 'faixa de outro sistema e grau inexistente: 400');
ok((await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 1, expected_version: 1 })).status === 409, 'versão antiga (outra pessoa mudou a graduação): 409');

console.log('-- concorrência entre promoções --');
{ const go = A.race(2), nb = nRec(), v0 = one('SELECT version FROM grad_enrollments WHERE id = ?', EL.id).version;
  const res = await Promise.all([go(admin, 'POST', `/api/grad/enrollments/${EL.id}/promote`, { request_id: RID(), level_id: L.Branca.id, degree: 1 }),
    go(prof, 'POST', `/api/grad/enrollments/${EL.id}/promote`, { request_id: RID(), level_id: L.Branca.id, degree: 1 })]);
  const st = res.map(x => x.status).sort().join();
  ok(st === '201,409' && nRec() === nb + 1 && one('SELECT version, degree FROM grad_enrollments WHERE id = ?', EL.id).version === v0 + 1, `duas promoções simultâneas: só uma grava (${st}), a outra 409`);
  const go2 = A.race(2), nc = nRec();
  const res2 = await Promise.all([go2(admin, 'POST', `/api/grad/enrollments/${EL.id}/promote`, { request_id: RID(), level_id: L.Branca.id, degree: 2 }),
    go2(prof, 'POST', `/api/grad/enrollments/${EL.id}/promote`, { request_id: RID(), level_id: L.Branca.id, degree: 3, justification: 'Duas etapas de uma vez' })]);
  const e = one('SELECT * FROM grad_enrollments WHERE id = ?', EL.id), last = one('SELECT * FROM grad_records WHERE id = ?', e.record_id);
  ok(res2.map(x => x.status).sort().join() === '201,409' && nRec() === nc + 1 && last.to_degree === e.degree && last.from_degree === 1, 'promoções diferentes ao mesmo tempo: uma grava, a vigente bate com o último registro'); }

console.log('-- correção administrativa --');
const P2row = JSON.stringify(one('SELECT * FROM grad_records WHERE id = ?', P2.id));
const CORR = (ck, id, b) => call(ck, 'POST', `/api/grad/records/${id}/correct`, { request_id: RID(), ...b });
r = await CORR(prof, P2.id, { level_id: L.Azul.id, degree: 4, effective_date: today, justification: 'Lançado errado' });
ok(r.status === 403 && denied('grad_correct') === 1, 'professor não corrige registro (403 e action_denied grad_correct)');
ok((await CORR(admin, P1.id, { level_id: L.Azul.id, degree: 4, effective_date: ago(2), justification: 'Grau errado' })).status === 409, 'só o registro vigente se corrige (o antigo: 409)');
ok((await CORR(admin, P2.id, { level_id: L.Azul.id, degree: 4, effective_date: today })).status === 400, 'correção sem justificativa: 400');
ok((await CORR(admin, P2.id, { level_id: L.Roxa.id, degree: 0, effective_date: today, justification: 'Sem mudança nenhuma' })).status === 400, 'correção igual ao registro: 400 (nada a corrigir)');
r = await CORR(admin, P2.id, { level_id: L.Azul.id, degree: 4, effective_date: today, justification: 'A banca deu o 4º grau, não a roxa', note: 'Conferido com a ata' });
const K1 = r.body.record;
ok(r.status === 201 && K1.kind === 'correcao' && K1.corrects_id === P2.id && K1.from.label === 'Azul' && K1.from.degree === 3 && K1.to.label === 'Azul' && K1.to.degree === 4,
  'correção = registro novo vinculado ao original (de: a graduação anterior ao erro; para: a certa), com regressão permitida só aqui');
ok(r.body.enrollment.level.id === L.Azul.id && r.body.enrollment.degree === 4 && lastAudit('grad_corrected').d.corrige === P2.id, 'graduação vigente corrigida e auditada');
ok(JSON.stringify(one('SELECT * FROM grad_records WHERE id = ?', P2.id)) === P2row, 'o registro original continua idêntico (nada sobrescrito)');
r = await call(prof, 'GET', `/api/grad/enrollments/${EH.id}`);
const hist = r.body.records;
ok(hist.length === 4 && hist.map(x => x.kind).join() === 'correcao,promocao,promocao,inicial' && hist.find(x => x.id === P2.id).corrected_by === K1.id && hist[0].current, 'histórico completo preservado: inicial, promoções, original corrigido e a correção');
ok((await CORR(admin, P2.id, { level_id: L.Azul.id, degree: 3, effective_date: today, justification: 'De novo' })).status === 409, 'registro já corrigido não se corrige outra vez');
ok(throws(`UPDATE grad_records SET to_degree = 1 WHERE id = '${P2.id}'`) && throws(`DELETE FROM grad_records WHERE id = '${P2.id}'`) && throws(`UPDATE grad_records SET note = 'outra coisa' WHERE id = '${P1.id}'`)
  && throws(`UPDATE grad_records SET justification = 'troquei' WHERE id = '${P2.id}'`), 'registro de graduação não se altera nem se apaga no banco (nem a justificativa)');
// promoção normal continua de onde a correção deixou
r = await PROMOTE(prof, EH.id, { level_id: L.Roxa.id, degree: 0, effective_date: today });
ok(r.status === 201 && !r.body.record.skipped && r.body.record.from.degree === 4, 'depois da correção, azul 4 -> roxa é o passo normal');

console.log('-- avaliações técnicas --');
const enrV0 = one('SELECT * FROM grad_enrollments WHERE id = ?', EL.id);
const EVAL = (ck, b) => call(ck, 'POST', '/api/grad/evaluations', { request_id: RID(), ...b });
r = await EVAL(prof, { enrollment_id: EL.id, result: 'aprovado', date: today, notes: 'Muito bem na defesa', next_steps: 'Trabalhar quedas',
  scores: [{ criterion_id: C.Técnica.id, score: 4 }, { criterion_id: C.Defesa.id, score: 5, comment: 'Ótima base' }, { criterion_id: C.Disciplina.id }] });
const EV1 = r.body.evaluation;
ok(r.status === 201 && EV1.status === 'realizada' && EV1.result === 'aprovado' && EV1.scores.length === 2 && EV1.scores[1].comment === 'Ótima base' && EV1.evaluator.id === RAFA && EV1.level.label === 'Branca',
  'avaliação realizada: avaliador, critérios avaliados (o não avaliado fica de fora), resultado, observações e próximos pontos');
ok(JSON.stringify(one('SELECT * FROM grad_enrollments WHERE id = ?', EL.id)) === JSON.stringify(enrV0), 'avaliação aprovada NÃO promove o aluno (graduação vigente intacta)');
ok((await EVAL(prof, { enrollment_id: EL.id, result: 'otimo' })).status === 400 && (await EVAL(prof, { enrollment_id: EL.id, result: 'aprovado', scores: [{ criterion_id: C.Técnica.id, score: 6 }] })).status === 400
  && (await EVAL(prof, { enrollment_id: EL.id, result: 'aprovado', scores: [{ criterion_id: C.Técnica.id, score: 3 }, { criterion_id: C.Técnica.id, score: 2 }] })).status === 400
  && (await EVAL(prof, { enrollment_id: ELJ.id, result: 'aprovado', scores: [{ criterion_id: C.Técnica.id, score: 3 }] })).status === 400, 'resultado inválido, nota fora de 1..5, critério repetido e critério de outro sistema: 400');
r = await EVAL(prof, { enrollment_id: ELJ.id, result: 'em_desenvolvimento', date: today });
ok(r.status === 201 && r.body.evaluation.scores.length === 0, 'avaliação sem critérios (judô não tem critérios configurados)');
for (const res of ['reprovado', 'inconclusiva']) await EVAL(admin, { enrollment_id: EH.id, result: res, date: today, evaluator_id: RAFA });
r = await EVAL(prof, { enrollment_id: EL.id, status: 'agendada', scheduled_for: ahead(7), evaluator_id: BIA });
const AG1 = r.body.evaluation;
ok(r.status === 201 && AG1.status === 'agendada' && AG1.scheduled_for === ahead(7) && AG1.result === null, 'avaliação agendada para uma data futura');
r = await call(prof, 'POST', `/api/grad/evaluations/${AG1.id}/cancel`, { reason: 'Aluno viajou' });
ok(r.status === 200 && r.body.evaluation.status === 'cancelada' && r.body.evaluation.cancel_reason === 'Aluno viajou', 'agendada cancelada com motivo (nada se apaga)');
ok((await call(prof, 'POST', `/api/grad/evaluations/${AG1.id}/record`, { result: 'aprovado' })).status === 409, 'avaliação cancelada não se registra');
const AG2 = (await EVAL(admin, { enrollment_id: EL.id, status: 'agendada', scheduled_for: ago(1) })).body.evaluation;
r = await call(prof, 'POST', `/api/grad/evaluations/${AG2.id}/record`, { result: 'em_desenvolvimento', date: today, scores: [{ criterion_id: C.Técnica.id, score: 2 }], next_steps: 'Mais treino de guarda' });
ok(r.status === 200 && r.body.evaluation.status === 'realizada' && r.body.evaluation.scores.length === 1 && r.body.evaluation.level.label === 'Branca', 'agendada registrada como realizada');
ok((await call(prof, 'POST', `/api/grad/evaluations/${AG2.id}/record`, { result: 'aprovado' })).status === 409, 'registrar de novo: 409');
r = await call(prof, 'POST', `/api/grad/evaluations/${EV1.id}/cancel`, { reason: 'Quero apagar' });
ok(r.status === 403 && denied('grad_evaluation_annul') === 1, 'professor não anula avaliação realizada (403 e action_denied)');
r = await call(admin, 'POST', `/api/grad/evaluations/${AG2.id}/cancel`, { reason: 'Registrada no aluno errado' });
ok(r.status === 200 && r.body.evaluation.status === 'anulada' && r.body.evaluation.result === 'em_desenvolvimento' && r.body.evaluation.scores.length === 1, 'administrador anula: a avaliação fica, com resultado e notas, marcada como anulada');
ok(throws(`UPDATE grad_evaluations SET result = 'reprovado' WHERE id = '${EV1.id}'`) && throws(`DELETE FROM grad_evaluations WHERE id = '${EV1.id}'`) && throws(`UPDATE grad_evaluation_scores SET score = 1 WHERE evaluation_id = '${EV1.id}'`)
  && throws(`INSERT INTO grad_evaluation_scores (evaluation_id, criterion_id, criterion_name, score) VALUES ('${EV1.id}', '${C.Disciplina.id}', 'Disciplina', 5)`)
  && throws(`UPDATE grad_evaluations SET status = 'realizada' WHERE id = '${AG2.id}'`) && throws(`DELETE FROM grad_evaluation_scores WHERE evaluation_id = '${EV1.id}'`), 'avaliação realizada, notas e anulação não se alteram nem se apagam no banco');

console.log('-- sem promoção automática --');
{ const before = JSON.stringify(all('SELECT * FROM grad_enrollments ORDER BY id')), nr = nRec();
  for (const d of [4, 3, 2, 1]) await call(admin, 'POST', '/api/lessons', { date: ago(d), start_time: '18:00', end_time: '19:00', student_ids: [LUCAS] });
  await EVAL(prof, { enrollment_id: EL.id, result: 'aprovado', scores: [{ criterion_id: C.Técnica.id, score: 5 }, { criterion_id: C.Defesa.id, score: 5 }] });
  ok(JSON.stringify(all('SELECT * FROM grad_enrollments ORDER BY id')) === before && nRec() === nr, 'muitas presenças e avaliação aprovada: ninguém é promovido sozinho');
  r = await call(prof, 'GET', `/api/grad/enrollments/${EL.id}`);
  ok(r.body.support.classes_total === 9 && r.body.support.classes_since === 0 && r.body.support.last_evaluation.result === 'aprovado', 'as presenças (9 no total; 0 desde a graduação de hoje) e a avaliação só aparecem como apoio');
  ok(one('SELECT count(*) n FROM attendance').n === 14 && one('SELECT count(*) n FROM students').n === STU0, 'nenhuma presença ou aluno criado pelo módulo'); }
ok(JSON.stringify(all('SELECT id, belt, degrees, belt_since, degree_since FROM students ORDER BY id')) === LEGACY0 && one('SELECT count(*) n FROM promotions').n === PROMO0, 'a graduação de jiu-jitsu antiga (faixa no cadastro, promotions) não muda');

console.log('-- configuração sem reescrever o histórico --');
r = await call(admin, 'PUT', `/api/grad/levels/${L.Azul.id}`, { name: 'Azul royal', degrees: 4, color: '#1f5fbf' });
ok(r.status === 200 && lastAudit('grad_level_updated').d.campos.join() === 'name', 'renomeia faixa (auditado)');
ok(one('SELECT count(*) n FROM grad_records WHERE to_label = ?', 'Azul').n >= 3 && one('SELECT count(*) n FROM grad_records WHERE to_label = ?', 'Azul royal').n === 0, 'registros antigos guardam o nome de quando foram feitos');
ok((await call(admin, 'PUT', `/api/grad/levels/${L.Branca.id}`, { name: 'Branca', degrees: 1, color: '#f4f4f1' })).status === 409, 'menos graus do que um aluno já tem na faixa: 409');
ok(throws(`UPDATE grad_levels SET degrees = 0 WHERE id = '${L.Branca.id}'`), 'o banco também impede (gatilho)');
ok((await call(admin, 'DELETE', `/api/grad/levels/${L.Azul.id}`)).status === 409 && (await call(admin, 'DELETE', `/api/grad/levels/${JL[0].id}`)).status === 409, 'faixa com aluno ou histórico não se exclui (409)');
r = await call(admin, 'DELETE', `/api/grad/levels/${JL[5].id}`);
ok(r.status === 200 && r.body.system.levels.length === 5 && nAudit('grad_level_deleted') === 1 && (await call(prof, 'DELETE', `/api/grad/levels/${JL[4].id}`)).status === 403, 'faixa nunca usada sai; professor não exclui');
await call(admin, 'PUT', `/api/grad/levels/${L.Marrom.id}`, { name: 'Marrom', degrees: 4, color: '#6d4426', active: false });
r = await call(prof, 'GET', `/api/grad/enrollments/${EH.id}`);
ok(r.body.ahead.every(s => s.level_id !== L.Marrom.id) && (await PROMOTE(prof, EH.id, { level_id: L.Marrom.id, degree: 0, justification: 'teste de faixa inativa' })).status === 409, 'faixa inativa fica fora da sequência e não recebe promoção');
await call(admin, 'PUT', `/api/grad/levels/${L.Marrom.id}`, { name: 'Marrom', degrees: 4, color: '#6d4426', active: true });
const posBefore = JSON.stringify(all('SELECT id, from_position, to_position FROM grad_records ORDER BY id'));
await call(admin, 'PUT', `/api/grad/systems/${BJJ.id}/order`, { level_ids: [L.Branca.id, L.Roxa.id, L.Azul.id, L.Marrom.id, L.Preta.id] });
ok(JSON.stringify(all('SELECT id, from_position, to_position FROM grad_records ORDER BY id')) === posBefore, 'reordenar não reescreve a ordem guardada nos registros');
await call(admin, 'PUT', `/api/grad/systems/${BJJ.id}/order`, { level_ids: [L.Branca.id, L.Azul.id, L.Roxa.id, L.Marrom.id, L.Preta.id] });
r = await call(admin, 'PUT', `/api/grad/systems/${JUDO.id}`, { modality: 'Judô', name: 'Kyu da academia', active: false });
ok(r.status === 200 && (await PROMOTE(prof, ELJ.id, { level_id: JL[1].id, degree: 0 })).status === 409 && (await EVAL(prof, { enrollment_id: ELJ.id, result: 'aprovado' })).status === 409, 'sistema inativo: sem novas promoções ou avaliações (histórico continua)');
await call(admin, 'PUT', `/api/grad/systems/${JUDO.id}`, { modality: 'Judô', name: 'Kyu da academia', active: true });
r = await call(admin, 'POST', `/api/grad/systems/${BJJ.id}/criteria`, { name: 'Conhecimento teórico' });
ok(r.status === 201 && r.body.system.criteria.length === 4 && (await call(admin, 'POST', `/api/grad/systems/${BJJ.id}/criteria`, { name: 'técnica' })).status === 409, 'critério novo; repetido: 409');
r = await call(admin, 'PUT', `/api/grad/criteria/${C.Disciplina.id}`, { name: 'Disciplina', active: false });
ok(r.status === 200 && (await EVAL(prof, { enrollment_id: EL.id, result: 'aprovado', scores: [{ criterion_id: C.Disciplina.id, score: 3 }] })).status === 400, 'critério inativo não entra em avaliação nova');
r = await call(prof, 'PUT', `/api/grad/enrollments/${EH.id}/notes`, { notes: 'Guarda forte; melhorar passagem' });
ok(r.status === 200 && r.body.enrollment.notes === 'Guarda forte; melhorar passagem' && nAudit('grad_notes_updated') === 1, 'observações técnicas da trajetória (professor)');

console.log('-- indicadores e filtros --');
r = await call(prof, 'GET', '/api/grad/overview');
const O = r.body, bjj = O.systems.find(s => s.id === BJJ.id);
ok(r.status === 200 && O.modalities.length === 2 && O.modalities.find(x => x.modality === 'Jiu-jitsu').total === 2 && bjj.levels.find(l => l.id === L.Roxa.id).total === 1 && bjj.levels.find(l => l.id === L.Branca.id).total === 1,
  'alunos por modalidade e por faixa (graduação vigente)');
const skips = one("SELECT count(*) n FROM grad_records WHERE kind = 'promocao' AND skipped = 1").n;   // a corrida decide se a promoção vencedora do Lucas foi salto
ok(O.kpis.promocoes === 5 && skips >= 1 && O.kpis.saltos === skips && O.kpis.correcoes === 1 && O.kpis.alunos_promovidos === 2, `promoções no período (${O.kpis.promocoes}), saltos e correções`);
ok(O.recentes.length === 6 && O.recentes[0].effective_date >= O.recentes.at(-1).effective_date && O.recentes.every(x => x.kind !== 'inicial'), 'últimas graduações registradas');
ok(O.avaliacoes_por_resultado.aprovado === 2 && O.avaliacoes_por_resultado.reprovado === 1 && O.avaliacoes_por_resultado.inconclusiva === 1 && O.avaliacoes_por_resultado.em_desenvolvimento === 1 && O.kpis.pendentes === 0,
  'avaliações realizadas por resultado (anulada fora) e pendentes');
await EVAL(prof, { enrollment_id: EH.id, status: 'agendada', scheduled_for: ago(3), evaluator_id: RAFA });
await EVAL(prof, { enrollment_id: EL.id, status: 'agendada', scheduled_for: ahead(10), evaluator_id: BIA });
r = await call(prof, 'GET', '/api/grad/overview');
ok(r.body.kpis.pendentes === 2 && r.body.kpis.atrasadas === 1 && r.body.pendentes[0].scheduled_for === ago(3), 'avaliações agendadas: pendentes e atrasadas');
const OV = async q => (await call(prof, 'GET', '/api/grad/overview?' + q)).body;
ok((await OV(`system=${JUDO.id}`)).systems.length === 1 && (await OV(`system=${JUDO.id}`)).kpis.promocoes === 0 && (await OV('modality=Jiu-jitsu')).systems.every(s => s.modality === 'Jiu-jitsu'), 'filtro por sistema e modalidade');
ok((await OV(`staff=${RAFA}`)).recentes.every(x => x.staff.id === RAFA) && (await OV(`staff=${RAFA}`)).kpis.pendentes === 1 && (await OV(`level=${L.Roxa.id}`)).recentes.every(x => x.to.level_id === L.Roxa.id), 'filtro por professor e por faixa');
ok((await OV('from=2020-01-01&to=2020-12-31')).kpis.promocoes === 0 && (await call(prof, 'GET', '/api/grad/overview?from=2021-01-01&to=2020-01-01')).status === 400, 'filtro de período');
const RF = async q => (await call(prof, 'GET', '/api/grad/records?' + q)).body.items;
ok((await RF(`student=${HEN}`)).length === 5 && (await RF('kind=correcao')).length === 1 && (await RF(`system=${BJJ.id}&kind=promocao`)).length === 5 && (await RF(`staff=${BIA}`)).every(x => x.staff.id === BIA), 'histórico com filtros (aluno, tipo, sistema, responsável)');
const EF = async q => (await call(prof, 'GET', '/api/grad/evaluations?' + q)).body.items;
ok((await EF('status=agendada')).length === 2 && (await EF('result=aprovado')).length === 2 && (await EF(`staff=${BIA}`)).every(v => v.evaluator && v.evaluator.id === BIA) && (await EF(`student=${LUCAS}`)).every(v => v.student.id === LUCAS), 'avaliações com filtros');

console.log('-- ficha do aluno --');
r = await call(prof, 'GET', `/api/students/${HEN}/evolution`);
const it = r.body.items[0];
ok(r.status === 200 && it.level.name === 'Roxa' && it.degree === 0 && it.since === today && it.recorded_by.id === RAFA && it.records.length === 5 && it.evaluations.length === 3 && it.notes && it.support.classes_since >= 0,
  'ficha: modalidade, faixa e grau atuais, data da última graduação, quem registrou, histórico, avaliações e observações');
ok(r.body.available.map(s => s.id).join() === JUDO.id, 'ficha: sistemas em que o aluno ainda não está');
ok((await call(prof, 'GET', '/api/students/00000000-0000-4000-8000-000000000000/evolution')).status === 404, 'aluno inexistente: 404');
const pvLuc = await call(admin, 'GET', `/api/students/${LUCAS}/delete-preview`);
ok((await call(admin, 'DELETE', `/api/students/${LUCAS}`, { preview_token: pvLuc.body.preview_token })).status === 409 && one('SELECT count(*) n FROM students WHERE id = ?', LUCAS).n === 1, 'aluno com trajetória de graduação não se exclui (409, inativar)');

console.log('-- sessão, CSRF e Portal --');
const routes = [['GET', '/api/grad/systems'], ['GET', `/api/grad/systems/${BJJ.id}`], ['GET', '/api/grad/overview'], ['GET', '/api/grad/records'], ['GET', '/api/grad/evaluations'],
  ['GET', `/api/grad/enrollments/${EH.id}`], ['GET', `/api/students/${HEN}/evolution`],
  ['POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: 'req-csrf-0001', level_id: L.Roxa.id, degree: 1 }], ['POST', '/api/grad/evaluations', { request_id: 'req-csrf-0002', enrollment_id: EH.id, result: 'aprovado' }],
  ['POST', '/api/grad/systems', { modality: 'Muay thai', name: 'Prajied', levels: [{ name: 'Branca' }] }]];
let anon = true; for (const [m, p, b] of routes) if ((await call('', m, p, b)).status !== 401) anon = false;
ok(anon, 'sem sessão: 401 em todas as rotas');
let csrf = true; for (const [m, p, b] of routes.filter(x => x[0] !== 'GET')) if ((await call(admin, m, p, b, { 'x-tatame': '' })).status !== 403) csrf = false;
ok(csrf, 'escrita sem x-tatame: 403 (CSRF)');
const inv = (await call(admin, 'POST', `/api/students/${HEN}/portal/invite`, { kind: 'student', email: 'hen@x.com' })).body.issued;
const pck = (await call('', 'POST', '/api/portal/activate', { email: 'hen@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' })).cookie;
let portal = /^tatame_pid=/.test(pck); for (const [m, p, b] of routes) if ((await call(pck, m, p, b)).status !== 401) portal = false;
ok(portal, 'sessão do Portal: 401 em todas as rotas da graduação por modalidade');
ok(!all("SELECT name FROM pragma_table_info('grad_records')").concat(all("SELECT name FROM pragma_table_info('grad_evaluations')")).some(c => /price|preco|valor|pag|amount/.test(c.name)), 'nenhum campo financeiro');

console.log('-- pós-revisão: filtro de faixa com avaliações agendadas --');
{ const agIn = lid => one("SELECT count(*) n FROM grad_evaluations v JOIN grad_enrollments e ON e.id = v.enrollment_id WHERE v.status = 'agendada' AND e.level_id = ?", lid).n;
  ok(agIn(L.Roxa.id) === 1 && agIn(L.Branca.id) === 1 && one("SELECT count(*) n FROM grad_evaluations WHERE status = 'agendada' AND level_id IS NOT NULL").n === 0,
    'cenário: uma agendada de aluno na roxa, uma na branca, e nenhuma agendada tem faixa gravada (level_id NULL)');
  let o = await OV(`level=${L.Roxa.id}`);
  ok(o.kpis.pendentes === 1 && o.pendentes.length === 1 && o.pendentes[0].student.id === HEN, 'painel filtrado pela faixa: a agendada do aluno que está nela aparece e conta nas pendentes');
  o = await OV(`level=${L.Branca.id}`);
  ok(o.kpis.pendentes === 1 && o.pendentes.every(v => v.student.id === LUCAS) && o.kpis.atrasadas === 0, 'outra faixa: só a agendada de quem está nela (sem atrasada)');
  ok((await OV(`level=${L.Preta.id}`)).kpis.pendentes === 0, 'faixa sem ninguém: nenhuma pendente');
  ok((await OV(`level=${L.Roxa.id}&staff=${RAFA}`)).kpis.pendentes === 1 && (await OV(`level=${L.Roxa.id}&staff=${BIA}`)).kpis.pendentes === 0, 'faixa + avaliador continuam combinando');
  const ag = await EF(`status=agendada&level=${L.Roxa.id}`);
  ok(ag.length === 1 && ag[0].student.id === HEN && ag[0].level === null, 'lista de avaliações: agendada filtrada pela faixa atual do aluno (sem inventar faixa na avaliação)');
  const done = await EF(`status=realizada&level=${L.Branca.id}`);
  ok(done.length >= 1 && done.every(v => v.level.id === L.Branca.id), 'realizada continua filtrada pela faixa gravada nela (a do dia da avaliação)');
  ok((await EF(`level=${L.Roxa.id}`)).some(v => v.status === 'agendada') && (await EF(`status=agendada&level=${L.Preta.id}`)).length === 0, 'sem filtro de situação, as agendadas também entram; faixa vazia: nenhuma'); }

console.log('-- pós-revisão: idempotência e concorrência --');
{ const MAR = (await call(admin, 'POST', '/api/students', { name: 'Marina Souza', start_date: '2024-01-10' })).body.student.id;
  const EM = (await ENROLL(admin, { student_id: MAR, system_id: BJJ.id, level_id: L.Branca.id, degree: 0, since: ago(60) })).body.enrollment;
  const nProm = () => nAudit('grad_promoted'), nCorr = () => nAudit('grad_corrected'), nEvSaved = () => nAudit('grad_evaluation_saved');
  const ver = () => one('SELECT version FROM grad_enrollments WHERE id = ?', EM.id).version;
  const PR = (ck, rid, b) => call(ck, 'POST', `/api/grad/enrollments/${EM.id}/promote`, { request_id: rid, ...b });
  // promoção, em sequência
  const rp = RID(), bp = { level_id: L.Branca.id, degree: 1, effective_date: ago(40), note: 'Primeiro grau' };
  let n = nRec(), a = nProm();
  r = await PR(prof, rp, bp); const RP = r.body.record;
  ok(r.status === 201 && nRec() === n + 1 && nProm() === a + 1, 'promoção nova: 201, um registro e um evento');
  r = await PR(prof, rp, bp);
  ok(r.status === 200 && r.body.replay && r.body.record.id === RP.id && nRec() === n + 1 && nProm() === a + 1 && ver() === 2, 'repetição idêntica: devolve o mesmo registro (sem registro, evento ou versão nova)');
  ok((await PR(prof, rp, { ...bp, note: 'Outra observação' })).status === 409 && (await PR(prof, rp, { ...bp, effective_date: ago(39) })).status === 409
    && (await PR(prof, rp, { ...bp, justification: 'Outro motivo qualquer' })).status === 409 && (await PR(prof, rp, { ...bp, degree: 2 })).status === 409,
    'mesmo request_id com outra observação, data, justificativa ou destino: 409');
  r = await PR(admin, rp, bp);
  ok(r.status === 409 && /requisição/.test(r.body.error) && nRec() === n + 1, 'mesmo request_id e mesmo conteúdo por OUTRA pessoa: 409');
  ok((await call(prof, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: rp, ...bp })).status === 409, 'mesmo request_id em outra trajetória: 409');
  // promoção, concorrente: mesma requisição duas vezes ao mesmo tempo
  { const go = A.race(2), rid = RID(), b = { level_id: L.Branca.id, degree: 2, effective_date: ago(30) }; n = nRec(); a = nProm(); const v0 = ver();
    const res = await Promise.all([go(prof, 'POST', `/api/grad/enrollments/${EM.id}/promote`, { request_id: rid, ...b }), go(prof, 'POST', `/api/grad/enrollments/${EM.id}/promote`, { request_id: rid, ...b })]);
    const st = res.map(x => x.status).sort().join();
    ok(st === '200,201' && res[0].body.record.id === res[1].body.record.id && nRec() === n + 1 && nProm() === a + 1 && ver() === v0 + 1,
      `mesma promoção duas vezes ao mesmo tempo (${st}): um registro, um evento, a versão sobe uma vez e as duas respostas apontam para ele`); }
  // promoção, concorrente: mesmo request_id com conteúdos diferentes
  { const go = A.race(2), rid = RID(); n = nRec(); a = nProm();
    const res = await Promise.all([go(prof, 'POST', `/api/grad/enrollments/${EM.id}/promote`, { request_id: rid, level_id: L.Branca.id, degree: 3, effective_date: ago(20) }),
      go(prof, 'POST', `/api/grad/enrollments/${EM.id}/promote`, { request_id: rid, level_id: L.Branca.id, degree: 3, effective_date: ago(20), note: 'Diferente' })]);
    ok(res.map(x => x.status).sort().join() === '201,409' && nRec() === n + 1 && nProm() === a + 1, 'mesmo request_id com conteúdos diferentes ao mesmo tempo: um grava, o outro 409'); }
  // correção, em sequência
  const cur = () => one('SELECT record_id FROM grad_enrollments WHERE id = ?', EM.id).record_id;
  const CR = (rid, id, b) => call(admin, 'POST', `/api/grad/records/${id}/correct`, { request_id: rid, ...b });
  let target = cur(), rc = RID();
  const bc = { level_id: L.Branca.id, degree: 2, effective_date: ago(20), justification: 'Grau lançado a mais', note: 'Conferido' };
  n = nRec(); a = nCorr();
  r = await CR(rc, target, bc); const RC = r.body.record;
  ok(r.status === 201 && RC.corrects_id === target && nRec() === n + 1 && nCorr() === a + 1, 'correção nova: 201, um registro e um evento');
  r = await CR(rc, target, bc);
  ok(r.status === 200 && r.body.replay && r.body.record.id === RC.id && nRec() === n + 1 && nCorr() === a + 1, 'repetição idêntica da correção: devolve a mesma (não responde "já foi corrigido")');
  r = await CR(rc, target, { ...bc, justification: 'Outra justificativa' });
  ok(r.status === 409 && /requisição/.test(r.body.error) && (await CR(rc, target, { ...bc, effective_date: ago(19) })).status === 409 && (await CR(rc, target, { ...bc, note: null })).status === 409,
    'mesmo request_id da correção com outra justificativa, data ou observação: 409');
  r = await CR(RID(), target, bc);
  ok(r.status === 409 && /já foi corrigido/.test(r.body.error) && nRec() === n + 1, 'outra requisição para o mesmo registro: "já foi corrigido"');
  // correção, concorrente: mesma requisição duas vezes
  await PR(prof, RID(), { level_id: L.Branca.id, degree: 3, effective_date: ago(10) });
  { const go = A.race(2), rid = RID(), id = cur(), b = { level_id: L.Branca.id, degree: 4, effective_date: ago(10), justification: 'Era o quarto grau' }; n = nRec(); a = nCorr();
    const res = await Promise.all([go(admin, 'POST', `/api/grad/records/${id}/correct`, { request_id: rid, ...b }), go(admin, 'POST', `/api/grad/records/${id}/correct`, { request_id: rid, ...b })]);
    const st = res.map(x => x.status).sort().join();
    ok(st === '200,201' && res[0].body.record.id === res[1].body.record.id && nRec() === n + 1 && nCorr() === a + 1, `mesma correção duas vezes ao mesmo tempo (${st}): uma correção, um evento`); }
  // correção, concorrente: requisições diferentes para o mesmo registro vigente
  { const go = A.race(2), id = cur(); n = nRec(); a = nCorr();
    const res = await Promise.all([go(admin, 'POST', `/api/grad/records/${id}/correct`, { request_id: RID(), level_id: L.Branca.id, degree: 3, effective_date: ago(10), justification: 'Volta ao terceiro' }),
      go(admin, 'POST', `/api/grad/records/${id}/correct`, { request_id: RID(), level_id: L.Branca.id, degree: 2, effective_date: ago(10), justification: 'Volta ao segundo' })]);
    ok(res.map(x => x.status).sort().join() === '201,409' && nRec() === n + 1 && nCorr() === a + 1, 'duas correções diferentes do mesmo registro ao mesmo tempo: uma grava, a outra 409'); }
  const e = one('SELECT * FROM grad_enrollments WHERE id = ?', EM.id), last = one('SELECT * FROM grad_records WHERE id = ?', e.record_id);
  ok(last.to_level_id === e.level_id && last.to_degree === e.degree && last.effective_date === e.since, 'depois das corridas, a graduação vigente bate com o último registro (atomicidade)');
  // avaliação, em sequência
  const EV = (ck, rid, b) => call(ck, 'POST', '/api/grad/evaluations', { request_id: rid, enrollment_id: EM.id, ...b });
  const nEv = () => one('SELECT count(*) n FROM grad_evaluations').n;
  const re = RID(), be = { result: 'aprovado', date: today, notes: 'Boa base', scores: [{ criterion_id: C.Técnica.id, score: 4 }, { criterion_id: C.Defesa.id, comment: 'Ótima' }] };
  n = nEv(); a = nEvSaved();
  r = await EV(prof, re, be); const RE = r.body.evaluation;
  ok(r.status === 201 && nEv() === n + 1 && nEvSaved() === a + 1, 'avaliação nova: 201, uma avaliação e um evento');
  r = await EV(prof, re, { ...be, scores: [...be.scores].reverse() });
  ok(r.status === 200 && r.body.replay && r.body.evaluation.id === RE.id && nEv() === n + 1 && nEvSaved() === a + 1, 'repetição (critérios em outra ordem): devolve a mesma avaliação');
  ok((await EV(prof, re, { ...be, result: 'reprovado' })).status === 409 && (await EV(prof, re, { ...be, scores: [{ criterion_id: C.Técnica.id, score: 5 }] })).status === 409
    && (await EV(prof, re, { ...be, notes: 'Outra' })).status === 409 && (await EV(prof, re, { status: 'agendada', scheduled_for: ahead(3) })).status === 409
    && (await EV(admin, re, be)).status === 409 && (await call(prof, 'POST', '/api/grad/evaluations', { request_id: re, enrollment_id: EH.id, ...be })).status === 409 && nEv() === n + 1,
    'mesmo request_id com outro resultado, notas, observação, situação, autor ou trajetória: 409, nada gravado');
  const ra = RID(), ba = { status: 'agendada', scheduled_for: ahead(5), evaluator_id: BIA, notes: 'Banca de fim de ano' };
  r = await EV(prof, ra, ba); const RA = r.body.evaluation;
  ok(r.status === 201 && (await EV(prof, ra, ba)).body.evaluation.id === RA.id && (await EV(prof, ra, { ...ba, scheduled_for: ahead(6) })).status === 409 && (await EV(prof, ra, { ...ba, evaluator_id: RAFA })).status === 409,
    'agendada: repetição devolve a mesma; outra data ou outro avaliador: 409');
  await call(prof, 'POST', `/api/grad/evaluations/${RA.id}/record`, { result: 'aprovado', date: today, evaluator_id: RAFA });
  r = await EV(prof, ra, ba);
  ok(r.status === 200 && r.body.evaluation.id === RA.id && r.body.evaluation.status === 'realizada', 'agendada já registrada: repetir a criação ainda devolve a mesma (é a mesma intenção)');
  // avaliação, concorrente
  { const go = A.race(2), rid = RID(), b = { request_id: rid, enrollment_id: EM.id, result: 'em_desenvolvimento', date: today }; n = nEv(); a = nEvSaved();
    const res = await Promise.all([go(prof, 'POST', '/api/grad/evaluations', b), go(prof, 'POST', '/api/grad/evaluations', b)]);
    const st = res.map(x => x.status).sort().join();
    ok(st === '200,201' && res[0].body.evaluation.id === res[1].body.evaluation.id && nEv() === n + 1 && nEvSaved() === a + 1, `mesma avaliação duas vezes ao mesmo tempo (${st}): uma avaliação, um evento`); }
  { const go = A.race(2), rid = RID(); n = nEv();
    const res = await Promise.all([go(prof, 'POST', '/api/grad/evaluations', { request_id: rid, enrollment_id: EM.id, result: 'aprovado', date: today }),
      go(prof, 'POST', '/api/grad/evaluations', { request_id: rid, enrollment_id: EM.id, result: 'reprovado', date: today })]);
    ok(res.map(x => x.status).sort().join() === '201,409' && nEv() === n + 1 && one('SELECT count(*) n FROM grad_evaluation_scores WHERE evaluation_id IN (SELECT id FROM grad_evaluations WHERE request_id = ?)', rid).n === 0,
      'mesmo request_id com resultados diferentes ao mesmo tempo: uma avaliação, a outra 409'); } }

console.log('-- pós-revisão: gatilho de imutabilidade da avaliação --');
{ const db = loadSql(dumpSql(raw)), T = sql => { try { db.exec(sql); return false; } catch { return true; } };
  const canc = one("SELECT * FROM grad_evaluations WHERE status = 'cancelada' LIMIT 1"), anul = one("SELECT * FROM grad_evaluations WHERE status = 'anulada' LIMIT 1"),
    real = one("SELECT * FROM grad_evaluations WHERE status = 'realizada' LIMIT 1");
  ok(canc && anul && real && canc.cancelled_by && anul.cancelled_by, 'cenário: cancelada, anulada e realizada no banco');
  for (const v of [canc, anul]) {
    const other = v.cancelled_by === BIA ? RAFA : BIA;
    ok(T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]', cancelled_by = '${other}' WHERE id = '${v.id}'`), `${v.status}: anonimizar o motivo junto com outro cancelled_by é recusado`);
    ok(T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]', cancelled_at = '2000-01-01T00:00:00.000Z' WHERE id = '${v.id}'`) && T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]', cancelled_by = NULL WHERE id = '${v.id}'`),
      `${v.status}: anonimizar o motivo junto com outra data ou apagando quem cancelou é recusado`);
    ok(T(`UPDATE grad_evaluations SET cancelled_by = '${other}' WHERE id = '${v.id}'`) && T(`UPDATE grad_evaluations SET cancel_reason = 'Outro motivo' WHERE id = '${v.id}'`), `${v.status}: quem, quando e motivo não mudam`);
    ok(!T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]' WHERE id = '${v.id}'`)
      && JSON.stringify(db.prepare('SELECT cancelled_by, cancelled_at FROM grad_evaluations WHERE id = ?').get(v.id)) === JSON.stringify({ cancelled_by: v.cancelled_by, cancelled_at: v.cancelled_at }),
      `${v.status}: anonimizar só o motivo continua permitido (quem e quando intactos)`);
  }
  ok(T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]' WHERE id = '${real.id}'`) && T(`UPDATE grad_evaluations SET cancel_reason = '[anonimizado]', cancelled_by = '${BIA}', cancelled_at = '2000-01-01T00:00:00.000Z' WHERE id = '${real.id}'`),
    'realizada: "[anonimizado]" não cria motivo nem cancelamento onde não havia');
  ok(!T(`UPDATE grad_evaluations SET notes = '[anonimizado]' WHERE id = '${real.id}' AND notes IS NOT NULL`), 'anonimizar observações da realizada continua permitido');
  db.close(); }

console.log('-- pós-revisão: data do registro anterior --');
{ const recs = (await call(admin, 'GET', `/api/grad/enrollments/${EH.id}`)).body.records;
  ok(recs.every(x => x.kind === 'inicial' ? x.prev === null : x.prev && x.prev.effective_date === one('SELECT effective_date d FROM grad_records WHERE id = ?', x.prev.id).d), 'cada registro traz o anterior (id e data efetiva); o inicial não tem');
  const curR = recs.find(x => x.current), prevR = one('SELECT * FROM grad_records WHERE id = ?', curR.prev.id);
  ok(curR.from.level_id === prevR.to_level_id && curR.from.degree === prevR.to_degree, 'o anterior é o registro da graduação "de" (a que a correção sugere para voltar)');
  ok(JSON.stringify(Object.keys(curR)).includes('"prev"') && (await call(prof, 'GET', `/api/grad/records?student=${HEN}`)).body.items.every(x => 'prev' in x), 'prev também no histórico com filtros'); }

console.log('-- fechamento: avaliação com critérios x sistema inativado no meio --');
{ const QUI = (await call(admin, 'POST', '/api/students', { name: 'Quirina Vasconcelos', start_date: '2024-01-10' })).body.student.id;
  const EQ = (await ENROLL(admin, { student_id: QUI, system_id: BJJ.id, level_id: L.Branca.id, degree: 0, since: ago(50) })).body.enrollment;
  const nEv = one('SELECT count(*) n FROM grad_evaluations').n, nSc = one('SELECT count(*) n FROM grad_evaluation_scores').n, nAu = nAudit('grad_evaluation_saved'), rid = RID();
  const go = A.hooked(() => { raw.exec(`UPDATE grad_systems SET active = 0 WHERE id = '${BJJ.id}'`); });
  r = await go(prof, 'POST', '/api/grad/evaluations', { request_id: rid, enrollment_id: EQ.id, result: 'aprovado', date: today,
    scores: [{ criterion_id: C.Técnica.id, score: 4 }, { criterion_id: C.Defesa.id, score: 3, comment: 'Firme' }] });
  ok(r.status === 409 && /mudou/.test(r.body.error), 'sistema inativado entre a leitura e a escrita de avaliação com critérios: 409 (antes: 500)');
  ok(one('SELECT count(*) n FROM grad_evaluations').n === nEv && one('SELECT count(*) n FROM grad_evaluation_scores').n === nSc && nAudit('grad_evaluation_saved') === nAu
    && !one('SELECT 1 x FROM grad_evaluations WHERE request_id = ?', rid), 'nada gravado: nenhuma avaliação, nenhuma nota órfã, nenhum evento');
  ok(one('SELECT count(*) n FROM grad_evaluation_scores s WHERE NOT EXISTS (SELECT 1 FROM grad_evaluations v WHERE v.id = s.evaluation_id)').n === 0, 'nenhuma nota sem avaliação no banco');
  raw.exec(`UPDATE grad_systems SET active = 1 WHERE id = '${BJJ.id}'`);
  r = await call(prof, 'POST', '/api/grad/evaluations', { request_id: rid, enrollment_id: EQ.id, result: 'aprovado', date: today,
    scores: [{ criterion_id: C.Técnica.id, score: 4 }, { criterion_id: C.Defesa.id, score: 3, comment: 'Firme' }] });
  ok(r.status === 201 && r.body.evaluation.scores.length === 2, 'sistema reativado: o mesmo pedido grava normalmente, com as notas (o request_id não ficou preso)');
  // agendada registrada ao mesmo tempo por duas pessoas: a segunda não anexa notas à avaliação da primeira
  const AGX = (await call(prof, 'POST', '/api/grad/evaluations', { request_id: RID(), enrollment_id: EQ.id, status: 'agendada', scheduled_for: ahead(2) })).body.evaluation;
  const go2 = A.race(2);
  const res = await Promise.all([go2(prof, 'POST', `/api/grad/evaluations/${AGX.id}/record`, { result: 'aprovado', date: today, scores: [{ criterion_id: C.Técnica.id, score: 5 }] }),
    go2(admin, 'POST', `/api/grad/evaluations/${AGX.id}/record`, { result: 'reprovado', date: today, scores: [{ criterion_id: C.Técnica.id, score: 1 }, { criterion_id: C.Defesa.id, score: 1 }] })]);
  const v = one('SELECT * FROM grad_evaluations WHERE id = ?', AGX.id);
  ok(res.map(x => x.status).sort().join() === '200,409' && one('SELECT count(*) n FROM grad_evaluation_scores WHERE evaluation_id = ?', AGX.id).n === v.criteria_count,
    'mesma agendada registrada duas vezes ao mesmo tempo: uma vence, a outra 409, e as notas são só as da vencedora'); }

console.log('-- fechamento: idempotência da inclusão no sistema --');
{ const UBI = (await call(admin, 'POST', '/api/students', { name: 'Ubiratan Kowalski', start_date: '2024-01-10' })).body.student.id;
  const nEnr = () => one('SELECT count(*) n FROM grad_enrollments').n, nIni = () => nAudit('grad_enrolled');
  const rid = RID(), bE = { student_id: UBI, system_id: JUDO.id, level_id: JL[1].id, degree: 0, since: ago(40), note: 'Veio de outra academia' };
  let n = nEnr(), a = nIni(), nr = nRec();
  r = await call(prof, 'POST', '/api/grad/enrollments', { request_id: rid, ...bE }); const EU = r.body.enrollment;
  ok(r.status === 201 && nEnr() === n + 1 && nIni() === a + 1 && nRec() === nr + 1, 'inclusão nova: 201, uma trajetória, um registro inicial, um evento');
  r = await call(prof, 'POST', '/api/grad/enrollments', { request_id: rid, ...bE });
  ok(r.status === 200 && r.body.replay && r.body.enrollment.id === EU.id && !('record' in r.body) && nEnr() === n + 1 && nIni() === a + 1 && nRec() === nr + 1,
    'repetição idêntica: 200 com a mesma trajetória (mesmo formato do 201), nada novo');
  let all409 = true;
  for (const diff of [{ level_id: JL[2].id }, { since: ago(39) }, { note: 'Outra observação' }, { note: null }, { system_id: BJJ.id, level_id: L.Branca.id }])
    if ((await call(prof, 'POST', '/api/grad/enrollments', { request_id: rid, ...bE, ...diff })).status !== 409) all409 = false;
  ok(all409 && nEnr() === n + 1 && nRec() === nr + 1, 'mesmo request_id com outra faixa, data, observação (ou sem ela) ou outro sistema: 409, nada gravado');
  r = await call(admin, 'POST', '/api/grad/enrollments', { request_id: rid, ...bE });
  ok(r.status === 409 && /requisição/.test(r.body.error), 'mesmo request_id e mesmo conteúdo por outra pessoa: 409');
  ok((await call(prof, 'POST', '/api/grad/enrollments', { request_id: RID(), ...bE })).status === 409 && nEnr() === n + 1, 'outra requisição para o mesmo aluno e sistema: 409 (já está no sistema)');
  // corrida: mesma requisição duas vezes
  { const go = A.race(2), rid2 = RID(), b = { request_id: rid2, student_id: UBI, system_id: BJJ.id, level_id: L.Azul.id, degree: 1, since: ago(30) }; n = nEnr(); a = nIni(); nr = nRec();
    const res = await Promise.all([go(prof, 'POST', '/api/grad/enrollments', b), go(prof, 'POST', '/api/grad/enrollments', b)]);
    const st = res.map(x => x.status).sort().join();
    ok(st === '200,201' && res[0].body.enrollment.id === res[1].body.enrollment.id && nEnr() === n + 1 && nIni() === a + 1 && nRec() === nr + 1,
      `mesma inclusão duas vezes ao mesmo tempo (${st}): uma trajetória, um registro, um evento, as duas respostas com ela`); }
  // corrida: mesmo request_id com conteúdos diferentes
  { const VAL = (await call(admin, 'POST', '/api/students', { name: 'Valquiria Bittencourt', start_date: '2024-01-10' })).body.student.id;
    const go = A.race(2), rid3 = RID(); n = nEnr(); nr = nRec();
    const res = await Promise.all([go(prof, 'POST', '/api/grad/enrollments', { request_id: rid3, student_id: VAL, system_id: JUDO.id, level_id: JL[0].id, since: ago(20) }),
      go(prof, 'POST', '/api/grad/enrollments', { request_id: rid3, student_id: VAL, system_id: JUDO.id, level_id: JL[1].id, since: ago(20) })]);
    ok(res.map(x => x.status).sort().join() === '201,409' && nEnr() === n + 1 && nRec() === nr + 1, 'mesmo request_id com faixas diferentes ao mesmo tempo: uma trajetória, a outra 409'); }

  console.log('-- fechamento: corrida na correção com mesmo request_id e conteúdo diferente --');
  await call(prof, 'POST', `/api/grad/enrollments/${EU.id}/promote`, { request_id: RID(), level_id: JL[2].id, degree: 0, effective_date: ago(10) });
  const target = one('SELECT record_id FROM grad_enrollments WHERE id = ?', EU.id).record_id, ridC = RID(), go = A.race(2), nc = nRec(), ac = nAudit('grad_corrected');
  const res = await Promise.all([go(admin, 'POST', `/api/grad/records/${target}/correct`, { request_id: ridC, level_id: JL[1].id, degree: 0, effective_date: ago(10), justification: 'Promoção lançada por engano' }),
    go(admin, 'POST', `/api/grad/records/${target}/correct`, { request_id: ridC, level_id: JL[1].id, degree: 0, effective_date: ago(10), justification: 'Outra justificativa qualquer' })]);
  const st = res.map(x => x.status).sort().join(), lose = res.find(x => x.status === 409);
  ok(st === '201,409' && /requisição/.test(lose.body.error) && nRec() === nc + 1 && nAudit('grad_corrected') === ac + 1 && one('SELECT count(*) n FROM grad_records WHERE corrects_id = ?', target).n === 1,
    `correção com mesmo request_id e justificativas diferentes ao mesmo tempo (${st}): uma correção, um evento, a outra 409 por reuso da requisição`); }

console.log('-- fechamento: filtro de faixa nas canceladas --');
{ const canc = one("SELECT v.id, e.level_id cur FROM grad_evaluations v JOIN grad_enrollments e ON e.id = v.enrollment_id WHERE v.id = ?", AG1.id);
  ok(one('SELECT status, level_id FROM grad_evaluations WHERE id = ?', AG1.id).status === 'cancelada' && one('SELECT level_id FROM grad_evaluations WHERE id = ?', AG1.id).level_id === null && canc.cur === L.Branca.id,
    'cenário: agendada cancelada antes de acontecer (sem faixa gravada), aluno hoje na branca');
  const inB = await EF(`status=cancelada&level=${L.Branca.id}`);
  ok(inB.some(v => v.id === AG1.id) && inB.every(v => v.status === 'cancelada'), 'status=cancelada&level=branca: a cancelada aparece (pela faixa atual do aluno)');
  ok(!(await EF(`status=cancelada&level=${L.Roxa.id}`)).some(v => v.id === AG1.id) && (await EF(`status=cancelada&level=${L.Preta.id}`)).length === 0, 'status=cancelada com outra faixa: não aparece; faixa vazia: nenhuma'); }

console.log('-- integridade --');
ok(throws(`INSERT INTO grad_enrollments (id, student_id, system_id, level_id, degree, since, record_id) VALUES ('e0000000-0000-4000-8000-000000000001', '${HEN}', '${JUDO.id}', '${L.Azul.id}', 0, '2024-01-01', 'x')`), 'trajetória com faixa de outro sistema: recusada (gatilho)');
ok(throws(`UPDATE grad_enrollments SET degree = 9 WHERE id = '${EH.id}'`) && throws(`DELETE FROM grad_systems WHERE id = '${BJJ.id}'`) && throws(`DELETE FROM students WHERE id = '${HEN}'`), 'grau inexistente, sistema e aluno com histórico: o banco recusa');
ok(raw.prepare('PRAGMA foreign_key_check').all().length === 0 && raw.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'foreign_key_check e integrity_check limpos');
ok(all('SELECT e.*, r.to_level_id, r.to_degree, r.effective_date FROM grad_enrollments e JOIN grad_records r ON r.id = e.record_id').every(x => x.level_id === x.to_level_id && x.degree === x.to_degree && x.since === x.effective_date)
  && all('SELECT id FROM grad_enrollments').every(e => one('SELECT count(*) n FROM grad_records WHERE enrollment_id = ? AND id NOT IN (SELECT prev_id FROM grad_records WHERE prev_id IS NOT NULL) AND id NOT IN (SELECT corrects_id FROM grad_records WHERE corrects_id IS NOT NULL)', e.id).n === 1),
  'toda graduação vigente = o último registro da trajetória (único registro sem sucessor)');

console.log('-- anonimização --');
{ const db = loadSql(dumpSql(raw)); const { sensitive } = anonymize(db); const rep = leakReport(db, sensitive); if (rep.count) console.log('   vazamento:', JSON.stringify(rep));
  ok(rep.count === 0, 'cópia anonimizada sem vazamento');
  ok(db.prepare("SELECT count(*) n FROM grad_records WHERE (note IS NOT NULL AND note <> '[anonimizado]') OR (justification IS NOT NULL AND justification <> '[anonimizado]')").get().n === 0
    && db.prepare("SELECT count(*) n FROM grad_evaluations WHERE (notes IS NOT NULL AND notes <> '[anonimizado]') OR (next_steps IS NOT NULL AND next_steps <> '[anonimizado]') OR (cancel_reason IS NOT NULL AND cancel_reason <> '[anonimizado]')").get().n === 0
    && db.prepare("SELECT count(*) n FROM grad_enrollments WHERE notes IS NOT NULL AND notes <> '[anonimizado]'").get().n === 0, 'observações, justificativas, próximos passos e motivos substituídos (os gatilhos aceitam só esse valor)');
  ok(db.prepare('SELECT count(*) n FROM grad_records').get().n === nRec() && db.prepare("SELECT group_concat(result) g FROM (SELECT result FROM grad_evaluations ORDER BY id)").get().g === one("SELECT group_concat(result) g FROM (SELECT result FROM grad_evaluations ORDER BY id)").g, 'registros, resultados e vínculos preservados');
  db.close(); }

console.log('-- rollback --');
{ const db = loadSql(dumpSql(raw)); const before = db.prepare('SELECT count(*) n FROM students').get().n, promo = db.prepare('SELECT count(*) n FROM promotions').get().n;
  db.exec(readFileSync(P('../db/rollbacks/010_graduacao.down.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'grad%'").get().n === 0 && db.prepare('SELECT count(*) n FROM students').get().n === before && db.prepare('SELECT count(*) n FROM promotions').get().n === promo
    && db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'stock%'").get().n === 19 && db.prepare('PRAGMA foreign_key_check').all().length === 0, 'rollback 010 remove só a graduação por modalidade; alunos, graduação antiga e estoque intactos');
  db.exec(readFileSync(P('../db/migrations/010_graduacao.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'grad%'").get().n === 34, 'a 010 aplica de novo (7 tabelas, 15 índices, 12 gatilhos)');
  db.close(); }

console.log('-- isolamento entre academias --');
const B = academy(), sB = generateCode(); B.raw.exec(buildSetupSql(sB));
const adminB = (await B.call('', 'POST', '/api/setup', { academy_name: 'Academia Tigre', name: 'Admin Caio', email: 'caio@y.com', password: 'cordafina-72', setup_code: sB })).cookie;
ok((await B.call(adminB, 'GET', '/api/grad/systems')).body.items.length === 0 && (await B.call(adminB, 'GET', '/api/grad/overview')).body.kpis.promocoes === 0, 'academia B não vê os sistemas nem as graduações da A');
ok((await B.call(adminB, 'POST', '/api/grad/systems', { modality: 'Jiu-jitsu', name: 'Adulto', levels: [{ name: 'Branca' }] })).status === 201, 'o mesmo sistema vale em outra academia (cada uma tem seu banco)');
ok((await B.call(admin, 'GET', '/api/grad/systems')).status === 401 && (await B.call(adminB, 'POST', `/api/grad/enrollments/${EH.id}/promote`, { request_id: RID(), level_id: L.Roxa.id, degree: 1 })).status === 404, 'sessão e ids de A não valem em B');

console.log('-- auditoria --');
const evs = all("SELECT event, detail FROM audit_log WHERE event LIKE 'grad_%'");
ok(evs.length >= 25 && evs.every(e => !/Henrique|Lucas|Azul|Roxa|Branca|Jiu|Judô|Técnica|banca|Campeão|Guarda|viajou|errado|ata/.test(e.detail || '')), 'eventos da graduação sem nomes de aluno, faixa, sistema ou critério e sem textos livres');

console.log(fails ? `\n${fails} FALHA(S) NA GRADUAÇÃO` : '\nGRADUAÇÃO OK');
process.exit(fails ? 1 : 0);
