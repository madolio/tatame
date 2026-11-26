// Gestão de Turmas e Matrículas (migração 012):
//   - cadastro/edição com duração, capacidade máxima, conflito de professor e de alunos matriculados;
//   - matrícula, vagas, lista de espera FIFO, cancelamento com/sem promoção automática e promoção explícita;
//   - concorrência real (última vaga, matrícula duplicada, conflito de horário do aluno);
//   - integração com Agenda, Presença, Ficha do Aluno, Exclusão Segura (P3-3) e auditoria sem PII;
//   - permissões (professor não exclui turma e não cria admin), isolamento multiacademia, degradação 501 e rollback 012.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const W = (await import('../web/_worker.js')).default;
const P = rel => fileURLToPath(new URL(rel, import.meta.url));
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };

function mkWorld() {
  const DB = makeD1();
  DB.load(P('../db/schema.sql'));
  DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('') } };
  const call = async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://t.test' + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
      body: body === undefined ? undefined : JSON.stringify(body)
    }), env);
    return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  return { DB, raw: DB.raw, call };
}

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const wdToday = new Date(today + 'T00:00:00Z').getUTCDay();

const w = mkWorld();
const code = generateCode(); w.raw.exec(buildSetupSql(code));
const admin = (await w.call('', 'POST', '/api/setup', { academy_name: 'Academia Alpha', name: 'Admin Alpha', email: 'admin@a.test', password: 'cordafina-71', setup_code: code })).cookie;
await w.call(admin, 'POST', '/api/staff', { name: 'Prof. Marcos', email: 'marcos@a.test', password: 'senhaprof1', role: 'professor' });
await w.call(admin, 'POST', '/api/staff', { name: 'Prof. Julia', email: 'julia@a.test', password: 'senhaprof2', role: 'professor' });
const prof = (await w.call('', 'POST', '/api/login', { email: 'marcos@a.test', password: 'senhaprof1' })).cookie;
const staffId = email => w.raw.prepare('SELECT id FROM staff WHERE email = ?').get(email).id;
const MARCOS = staffId('marcos@a.test'), JULIA = staffId('julia@a.test');
const mkStu = async (name, extra = {}) => (await w.call(admin, 'POST', '/api/students', { name, start_date: '2025-01-10', ...extra })).body.student.id;
const [S1, S2, S3, S4, S5, S6, S7] = await Promise.all([
  mkStu('Ana Silva'), mkStu('Bruno Costa'), mkStu('Carla Dias'),
  mkStu('Diego Melo'), mkStu('Eva Rocha'), mkStu('Fábio Lima'), mkStu('Gabi Nunes')
]);
const SINAT = await mkStu('Henrique Inativo', { status: 'inativo' });

// ---------- 1. Turmas: duração, capacidade e conflito de professor ----------
console.log('-- turmas: duração, capacidade e conflito de professor --');
{
  const c1 = await w.call(admin, 'POST', '/api/classes', { name: 'Fundamentos Noite', weekday: wdToday, start_time: '19:00', duration_min: 90, modality: 'gi', level: 'iniciante', instructor_id: MARCOS, max_capacity: 2 });
  ok(c1.status === 201 && c1.body.end_time === '20:30' && c1.body.duration_min === 90 && c1.body.max_capacity === 2 && c1.body.spots_left === 2, 'cria turma usando duration_min (19:00 + 90min = 20:30) e max_capacity = 2');

  const badDur = await w.call(admin, 'POST', '/api/classes', { name: 'Inconsistente', weekday: 1, start_time: '19:00', end_time: '20:00', duration_min: 90 });
  ok(badDur.status === 400, 'recusa duration_min divergente de end_time (400)');
  const badOver = await w.call(admin, 'POST', '/api/classes', { name: 'Madrugada', weekday: 1, start_time: '23:30', duration_min: 60 });
  ok(badOver.status === 400, 'recusa duração que ultrapassa 23:59 (400)');
  const badCap = await w.call(admin, 'POST', '/api/classes', { name: 'Cap Zero', weekday: 1, start_time: '10:00', end_time: '11:00', max_capacity: 0 });
  ok(badCap.status === 400, 'recusa capacidade 0 (400)');
  const badCap2 = await w.call(admin, 'POST', '/api/classes', { name: 'Cap Alta', weekday: 1, start_time: '10:00', end_time: '11:00', max_capacity: 501 });
  ok(badCap2.status === 400, 'recusa capacidade > 500 (400)');

  // Conflito de professor na grade
  const clash = await w.call(admin, 'POST', '/api/classes', { name: 'Sobreposta', weekday: wdToday, start_time: '20:00', end_time: '21:00', instructor_id: MARCOS });
  ok(clash.status === 409 && /já tem outra turma ativa/.test(clash.body.error), 'bloqueia turma ativa sobreposta do mesmo professor (409)');
  const adj = await w.call(admin, 'POST', '/api/classes', { name: 'Avançado Noite', weekday: wdToday, start_time: '20:30', end_time: '21:30', instructor_id: MARCOS, modality: 'nogi', max_capacity: 1 });
  ok(adj.status === 201, 'permite turma adjacente do mesmo professor (20:30 após 20:30)');
  const otherProf = await w.call(admin, 'POST', '/api/classes', { name: 'Kids Tatame 2', weekday: wdToday, start_time: '19:30', end_time: '20:30', instructor_id: JULIA, level: 'kids', max_capacity: 10 });
  ok(otherProf.status === 201, 'permite outro professor no mesmo horário (outro tatame)');

  const list = await w.call(prof, 'GET', '/api/classes?modality=gi');
  ok(list.status === 200 && list.body.items.length === 2 && list.body.summary.total_active === 3, 'GET /api/classes retorna lista filtrada e resumo operacional');
}

const C_MAIN = w.raw.prepare("SELECT id FROM classes WHERE name = 'Fundamentos Noite'").get().id;
const C_ADJ = w.raw.prepare("SELECT id FROM classes WHERE name = 'Avançado Noite'").get().id;
const C_OVERLAP = w.raw.prepare("SELECT id FROM classes WHERE name = 'Kids Tatame 2'").get().id;

// ---------- 2. Matrículas, capacidade, lista de espera, conflito de aluno e promoção ----------
console.log('-- matrículas, vagas, lista de espera e conflito de horário do aluno --');
{
  const e1 = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S1, notes: 'Prefere lado esquerdo do tatame' });
  ok(e1.status === 201 && e1.body.enrollment.status === 'enrolled' && e1.body.class.enrolled_count === 1 && e1.body.class.spots_left === 1, 'matricula 1º aluno (1/2, 1 vaga livre)');

  const dup = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S1 });
  ok(dup.status === 409 && /já está matriculado/.test(dup.body.error), 'recusa matrícula duplicada do mesmo aluno (409)');

  const inat = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: SINAT });
  ok(inat.status === 409 && /ativos/.test(inat.body.error), 'recusa matrícula de aluno inativo (409)');

  // Conflito de horário do aluno: S1 já está em 19:00-20:30, não pode matricular em 19:30-20:30 no mesmo dia
  const stuClash = await w.call(prof, 'POST', `/api/classes/${C_OVERLAP}/enrollments`, { student_id: S1 });
  ok(stuClash.status === 409 && /Conflito de horário/.test(stuClash.body.error), 'recusa matrícula de aluno em turma de horário sobreposto (409)');
  // Horário adjacente (20:30-21:30) para o mesmo aluno: permitido!
  const stuAdj = await w.call(prof, 'POST', `/api/classes/${C_ADJ}/enrollments`, { student_id: S1 });
  ok(stuAdj.status === 201, 'permite matricular o mesmo aluno em turma adjacente (20:30 após 20:30)');

  // 2º aluno lota C_MAIN (2/2)
  const e2 = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S2 });
  ok(e2.status === 201 && e2.body.class.is_full === true && e2.body.class.spots_left === 0, '2º aluno lota a turma (2/2, is_full = true)');

  // Não pode reduzir capacidade abaixo de 2
  const shrink = await w.call(admin, 'PUT', `/api/classes/${C_MAIN}`, { name: 'Fundamentos Noite', weekday: wdToday, start_time: '19:00', end_time: '20:30', modality: 'gi', level: 'iniciante', instructor_id: MARCOS, max_capacity: 1 });
  ok(shrink.status === 409 && /já tem 2 alunos/.test(shrink.body.error), 'impede reduzir capacidade abaixo dos matriculados atuais (409)');

  // Não pode mover C_OVERLAP para conflitar com S1? (S1 está em C_MAIN e C_ADJ; mover C_ADJ para 19:30-20:30 conflitaria com S1 em C_MAIN!)
  const moveClash = await w.call(admin, 'PUT', `/api/classes/${C_ADJ}`, { name: 'Avançado Noite', weekday: wdToday, start_time: '19:30', end_time: '20:30', modality: 'nogi', level: 'todos', instructor_id: null, max_capacity: 1 });
  ok(moveClash.status === 409 && /aluno matriculado já tem outra turma/.test(moveClash.body.error), 'impede alterar horário de turma criando conflito para aluno matriculado (409)');

  // 3º aluno sem allow_waitlist → 409 class_full
  const full = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S3 });
  ok(full.status === 409 && full.body.code === 'class_full' && full.body.waitlist_available === true, 'turma lotada sem allow_waitlist devolve 409 class_full');

  // 3º e 4º alunos entram na lista de espera FIFO
  const w1 = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S3, allow_waitlist: true });
  const w2 = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S4, allow_waitlist: true });
  ok(w1.status === 201 && w1.body.enrollment.status === 'waitlist' && w1.body.enrollment.position === 1, '3º aluno entra na lista de espera na posição 1');
  ok(w2.status === 201 && w2.body.enrollment.status === 'waitlist' && w2.body.enrollment.position === 2, '4º aluno entra na lista de espera na posição 2');
  const wDup = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments`, { student_id: S3, allow_waitlist: true });
  ok(wDup.status === 409 && /lista de espera/.test(wDup.body.error), 'recusa duplicidade na lista de espera (409)');

  // Promover com turma cheia → 409
  const badProm = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments/${w1.body.enrollment.id}/promote`);
  ok(badProm.status === 409, 'recusa promoção da fila quando não há vaga livre (409)');

  // Cancelar matrícula de S1 com promote_waitlist: true → S3 (1º da fila) é promovido automaticamente!
  const canAuto = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments/${e1.body.enrollment.id}/cancel`, { promote_waitlist: true });
  ok(canAuto.status === 200 && canAuto.body.promoted && canAuto.body.promoted.student_id === S3 && canAuto.body.class.enrolled_count === 2 && canAuto.body.class.waitlist_count === 1 && canAuto.body.waitlist[0].student_id === S4 && canAuto.body.waitlist[0].position === 1,
    'cancelamento com promote_waitlist promove 1º da fila (FIFO) e reordena restante');

  // Cancelar matrícula de S2 SEM promoção automática → abre 1 vaga; depois promoção manual de S4
  const canManual = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments/${e2.body.enrollment.id}/cancel`, { promote_waitlist: false });
  ok(canManual.status === 200 && !canManual.body.promoted && canManual.body.class.spots_left === 1 && canManual.body.waitlist.length === 1, 'cancelamento sem promoção automática abre 1 vaga');
  const promManual = await w.call(prof, 'POST', `/api/classes/${C_MAIN}/enrollments/${w2.body.enrollment.id}/promote`);
  ok(promManual.status === 200 && promManual.body.enrollment.status === 'enrolled' && promManual.body.class.enrolled_count === 2 && promManual.body.class.waitlist_count === 0, 'promoção explícita da fila preenche a vaga livre');
}

// ---------- 3. Concorrência: última vaga, duplicidade e conflito de horário ----------
console.log('-- concorrência (última vaga, duplicidade e conflito de horário) --');
{
  const cRace = (await w.call(admin, 'POST', '/api/classes', { name: 'Corrida Vaga', weekday: (wdToday + 1) % 7, start_time: '07:00', end_time: '08:00', max_capacity: 1 })).body.id;
  const tries = await Promise.all([S1, S2, S3, S4, S5].map(sid => w.call(admin, 'POST', `/api/classes/${cRace}/enrollments`, { student_id: sid })));
  const wins = tries.filter(r => r.status === 201), fulls = tries.filter(r => r.status === 409 && r.body.code === 'class_full');
  const nInDb = w.raw.prepare("SELECT count(*) n FROM class_enrollments WHERE class_id = ? AND status = 'enrolled'").get(cRace).n;
  ok(wins.length === 1 && fulls.length === 4 && nInDb === 1, '5 requisições simultâneas por 1 vaga: exatamente 1 matriculado e 4 recusas class_full (zero overbooking)');

  const cDup = (await w.call(admin, 'POST', '/api/classes', { name: 'Corrida Dup', weekday: (wdToday + 2) % 7, start_time: '07:00', end_time: '08:00', max_capacity: 10 })).body.id;
  const dTries = await Promise.all([1, 2, 3, 4].map(() => w.call(admin, 'POST', `/api/classes/${cDup}/enrollments`, { student_id: S5 })));
  ok(dTries.filter(r => r.status === 201).length === 1 && dTries.filter(r => r.status === 409).length === 3, '4 requisições simultâneas do mesmo aluno na mesma turma: exatamente 1 matrícula');

  const cA = (await w.call(admin, 'POST', '/api/classes', { name: 'Conflito A', weekday: (wdToday + 3) % 7, start_time: '18:00', end_time: '19:00', max_capacity: 10 })).body.id;
  const cB = (await w.call(admin, 'POST', '/api/classes', { name: 'Conflito B', weekday: (wdToday + 3) % 7, start_time: '18:30', end_time: '19:30', max_capacity: 10 })).body.id;
  const cTries = await Promise.all([
    w.call(admin, 'POST', `/api/classes/${cA}/enrollments`, { student_id: S6 }),
    w.call(admin, 'POST', `/api/classes/${cB}/enrollments`, { student_id: S6 })
  ]);
  const s6Enr = w.raw.prepare("SELECT count(*) n FROM class_enrollments WHERE student_id = ? AND status = 'enrolled' AND class_id IN (?, ?)").get(S6, cA, cB).n;
  ok(cTries.filter(r => r.status === 201).length === 1 && cTries.filter(r => r.status === 409).length === 1 && s6Enr === 1, 'corrida de conflito de horário do aluno em 2 turmas sobrepostas: só 1 matrícula vence');
}

// ---------- 4. Integração com Agenda, Presença, Ficha do Aluno e Exclusão Segura (P3-3) ----------
console.log('-- integração com agenda, presença, ficha do aluno e P3-3 --');
{
  const ag = await w.call(prof, 'GET', `/api/agenda?from=${today}&to=${today}`);
  const mainSlot = ag.body.items.find(i => i.class_id === C_MAIN);
  ok(mainSlot && mainSlot.max_capacity === 2 && mainSlot.enrolled_count === 2 && mainSlot.is_full === true, 'Agenda traz capacidade, matriculados e is_full da turma');

  const st = await w.call(prof, 'GET', '/api/state');
  const mainCls = st.body.classes.find(c => c.id === C_MAIN);
  ok(mainCls && Array.isArray(mainCls.enrolled_ids) && mainCls.enrolled_ids.includes(S3) && mainCls.enrolled_ids.includes(S4), '/api/state expõe enrolled_ids para destaque na chamada');

  const stuDet = await w.call(prof, 'GET', `/api/students/${S3}`);
  ok(stuDet.status === 200 && Array.isArray(stuDet.body.enrollments) && stuDet.body.enrollments.some(e => e.class_id === C_MAIN && e.status === 'enrolled'), 'ficha do aluno retorna suas matrículas ativas');

  // Presença continua usando lessons + attendance (sem segunda estrutura)
  const les = await w.call(prof, 'POST', '/api/lessons', { class_id: C_MAIN, date: today, start_time: '19:00', end_time: '20:30', student_ids: [S3, S4] });
  ok(les.status === 201 && w.raw.prepare('SELECT count(*) n FROM attendance WHERE lesson_id = ?').get(les.body.id).n === 2, 'presença grava normalmente em lessons + attendance');

  // Exclusão segura (P3-3) de aluno matriculado sem histórico oficial libera a vaga
  const enrS7 = await w.call(admin, 'POST', `/api/classes/${C_OVERLAP}/enrollments`, { student_id: S7 });
  ok(enrS7.status === 201, 'S7 matriculado em C_OVERLAP');
  const pv = await w.call(admin, 'GET', `/api/students/${S7}/delete-preview`);
  ok(pv.status === 200 && pv.body.allowed === true, 'P3-3: prévia permite excluir S7 sem histórico oficial');
  const del = await w.call(admin, 'DELETE', `/api/students/${S7}`, { preview_token: pv.body.preview_token });
  ok(del.status === 200 && w.raw.prepare('SELECT count(*) n FROM class_enrollments WHERE student_id = ?').get(S7).n === 0, 'P3-3: exclusão limpa class_enrollments e libera a vaga');
}

// ---------- 5. Permissões, auditoria sem PII e isolamento multiacademia ----------
console.log('-- permissões, auditoria sem PII e isolamento multiacademia --');
{
  const delByProf = await w.call(prof, 'DELETE', `/api/classes/${C_OVERLAP}`);
  ok(delByProf.status === 403, 'professor não pode excluir turma (403)');
  const adminByProf = await w.call(prof, 'POST', '/api/staff', { name: 'Intruso', email: 'intruso@a.test', password: 'senhaint123', role: 'admin' });
  ok(adminByProf.status === 403, 'professor continua impedido de criar administrador (D-002)');

  const evs = w.raw.prepare("SELECT event, target_type, detail FROM audit_log WHERE event LIKE 'class_enrollment_%'").all();
  ok(evs.length >= 6 && evs.every(e => e.target_type === 'class'), 'auditoria registra criação, espera, promoção e cancelamento de matrículas');
  ok(!evs.some(e => /Ana Silva|Bruno Costa|Prefere lado esquerdo/.test(e.detail || '')), 'auditoria de matrículas não expõe nomes nem observações livres');

  // Isolamento multiacademia (outro D1 dedicado)
  const wB = mkWorld();
  const codeB = generateCode(); wB.raw.exec(buildSetupSql(codeB));
  const adminB = (await wB.call('', 'POST', '/api/setup', { academy_name: 'Academia Beta', name: 'Admin Beta', email: 'admin@b.test', password: 'cordafina-72', setup_code: codeB })).cookie;
  ok((await wB.call(adminB, 'GET', `/api/classes/${C_MAIN}`)).status === 404, 'isolamento multiacademia: academia B não vê turma de A (404)');
  ok((await wB.call(admin, 'GET', '/api/classes')).status === 401, 'isolamento multiacademia: sessão de A não autentica em B (401)');
}

// ---------- 6. Degradação limpa sem migração 012 e rollback ----------
console.log('-- degradação 501 sem 012 e rollback 012 --');
{
  const wOld = mkWorld();
  wOld.raw.exec(readFileSync(P('../db/rollbacks/012_turmas_matriculas.down.sql'), 'utf8'));
  const codeO = generateCode(); wOld.raw.exec(buildSetupSql(codeO));
  const admO = (await wOld.call('', 'POST', '/api/setup', { academy_name: 'Acad Antiga', name: 'Admin', email: 'o@x.test', password: 'cordafina-73', setup_code: codeO })).cookie;
  const cO = await wOld.call(admO, 'POST', '/api/classes', { name: 'Turma Sem 012', weekday: 1, start_time: '18:00', end_time: '19:00' });
  ok(cO.status === 201, 'sem 012: POST /api/classes continua funcionando normalmente');
  const eO = await wOld.call(admO, 'POST', `/api/classes/${cO.body.id}/enrollments`, { student_id: S1 });
  ok(eO.status === 501, 'sem 012: rota de matrículas responde 501 graciosamente');
  const agO = await wOld.call(admO, 'GET', `/api/agenda?from=${today}&to=${today}`);
  ok(agO.status === 200, 'sem 012: GET /api/agenda continua funcionando normalmente');

  // Rollback sobre banco com dados preserva classes, students, lessons e attendance
  const nCls = w.raw.prepare('SELECT count(*) n FROM classes').get().n;
  const nAtt = w.raw.prepare('SELECT count(*) n FROM attendance').get().n;
  w.raw.exec(readFileSync(P('../db/rollbacks/012_turmas_matriculas.down.sql'), 'utf8'));
  ok(!w.raw.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='class_enrollments'").get(), 'rollback 012 remove class_enrollments');
  ok(!w.raw.prepare("PRAGMA table_info('classes')").all().some(c => c.name === 'max_capacity'), 'rollback 012 remove classes.max_capacity');
  ok(w.raw.prepare('SELECT count(*) n FROM classes').get().n === nCls && w.raw.prepare('SELECT count(*) n FROM attendance').get().n === nAtt, 'rollback 012 preserva turmas e presenças');
  ok(w.raw.prepare('PRAGMA foreign_key_check').all().length === 0, 'integridade referencial limpa após rollback');
}

console.log('\nTURMAS E MATRÍCULAS OK');
