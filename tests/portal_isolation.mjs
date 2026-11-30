// Portal do Aluno, P4: leituras (início, agenda, presença, progresso) com isolamento por aluno vinculado.
// Prova no Worker, sem depender da interface: id de outro aluno = 404 igual ao inexistente; projeção fechada (lista exata de
// chaves); nenhum texto interno da equipe ou dado de outro aluno; revalidação de vínculo, conta e regra a cada requisição.
import assert from 'node:assert';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const W = comConviteLink((await import('../web/_worker.js')).default);
const DB = makeD1();
DB.load(fileURLToPath(new URL('../db/schema.sql', import.meta.url))); DB.load(fileURLToPath(new URL('../db/seed_tecnicas.sql', import.meta.url)));
const env = { DB, ASSETS: { fetch: () => new Response('') } };
const raw = DB.raw;
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
let ipSeq = 1;
const call = async (method, path, { body, cookie = '' } = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': '203.0.113.' + (ipSeq++ % 250 + 1) }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0], headers: r.headers };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => { const [Y, M, D] = today.split('-').map(Number); return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10); };
const keys = o => Object.keys(o).sort().join();
const same = (o, list) => keys(o) === [...list].sort().join();

// ---------- cenário (pela API da equipe, como na vida real) ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin Secreto', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
await call('POST', '/api/staff', { cookie: admin, body: { name: 'Professor Joao', email: 'prof@x.test', password: 'senhaprof1', role: 'professor' } });
const PROF = raw.prepare("SELECT id FROM staff WHERE email = 'prof@x.test'").get().id, ADMIN = raw.prepare("SELECT id FROM staff WHERE email = 'admin@x.test'").get().id;
const mk = async (name, birth, extra = {}) => (await call('POST', '/api/students', { cookie: admin, body: { name, birth_date: birth, start_date: addDays(today, -400), belt_since: addDays(today, -400), degree_since: addDays(today, -200),
  phone: '11 98888-7777', notes: 'OBS-PRIVADA-' + name, goals: 'OBJETIVO-PRIVADO', ...extra } })).body.student.id;
const ANA = await mk('Ana Adulta', yearsAgo(30)), BRUNO = await mk('Bruno Vizinho', yearsAgo(33)), TEO = await mk('Teo Menor', yearsAgo(12)), LU = await mk('Lu Menor', yearsAgo(10));
const BIA = await mk('Bia Trancada', yearsAgo(25));
raw.prepare("UPDATE students SET status = 'trancado' WHERE id = ?").run(BIA);
const cls = (await call('POST', '/api/classes', { cookie: admin, body: { name: 'Turma Noite', weekday: new Date(today + 'T00:00:00Z').getUTCDay(), start_time: '23:58', end_time: '23:59', instructor_id: PROF } })).body;
const past = addDays(today, -3), past2 = addDays(today, -10);
const L1 = (await call('POST', '/api/lessons', { cookie: admin, body: { date: past, start_time: '19:00', end_time: '20:00', class_id: cls.id, title: 'TEMA-SECRETO', notes: 'NOTA-DE-AULA-SECRETA', student_ids: [ANA, BRUNO, TEO] } })).body;
const L2 = (await call('POST', '/api/lessons', { cookie: admin, body: { date: past2, start_time: '07:00', end_time: '08:00', title: 'AVULSA-TEMA-SECRETO', notes: 'NOTA2', student_ids: [BRUNO, LU] } })).body;
await call('POST', `/api/students/${ANA}/promote`, { cookie: admin, body: { kind: 'grau', override: true, notes: 'NOTA-GRADUACAO-SECRETA' } });
raw.prepare('INSERT INTO student_instructors (id, student_id, staff_id, since, created_by) VALUES (?,?,?,?,?)').run(randomUUID(), ANA, PROF, addDays(today, -100), ADMIN);
raw.prepare("INSERT INTO agenda_exceptions (id, kind, date, class_id, reason, created_by) VALUES (?, 'cancel', ?, ?, 'MOTIVO-INTERNO-SECRETO', ?)").run(randomUUID(), addDays(today, 7), cls.id, ADMIN);

const issue = async (sid, body) => (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body })).body.issued;
const activate = async (email, code) => (await call('POST', '/api/portal/activate', { body: { email, code, password: 'luta-limpa-2026' } })).cookie;
const anaCk = await activate('ana@x.test', (await issue(ANA, { kind: 'student', email: 'ana@x.test' })).code);
const brunoCk = await activate('bruno@x.test', (await issue(BRUNO, { kind: 'student', email: 'bruno@x.test' })).code);
const maeCk = await activate('mae@x.test', (await issue(TEO, { kind: 'guardian', email: 'mae@x.test', name: 'Mae Dos Dois' })).code);
await issue(LU, { kind: 'guardian', email: 'mae@x.test', name: 'Mae Dos Dois' });
const biaCk = await activate('bia@x.test', (await issue(BIA, { kind: 'student', email: 'bia@x.test' })).code);
ok([anaCk, brunoCk, maeCk, biaCk].every(c => /^tatame_pid=/.test(c)), 'cenário: quatro contas ativadas por convite da equipe');

const R = (sid, sub = '', ck = anaCk, qs = '') => call('GET', `/api/portal/students/${sid}${sub ? '/' + sub : ''}${qs}`, { cookie: ck });
const SUBS = ['', 'agenda', 'attendance', 'progress'];
const SECRETS = ['OBS-PRIVADA', 'OBJETIVO-PRIVADO', '98888', 'TEMA-SECRETO', 'NOTA-DE-AULA', 'NOTA2', 'NOTA-GRADUACAO', 'MOTIVO-INTERNO', 'admin@x.test', 'prof@x.test',
  PROF, ADMIN, 'birth_date', 'phone', 'notes', 'goals', 'student_ids', 'attendees', 'regulars', 'instructor_id', 'created_by', 'staff_id', 'cancel_reason', 'title', 'weight_kg', 'email'];

// ================= projeção fechada =================
console.log('-- projeção fechada (conta própria) --');
{ const h = await R(ANA);
  ok(h.status === 200 && same(h.body, ['student', 'today', 'next_lessons', 'attendance', 'progress', 'instructors']), 'início: 200 e exatamente as chaves previstas');
  ok(same(h.body.student, ['id', 'name', 'belt', 'degrees', 'status']) && h.body.student.id === ANA, 'início: aluno só com id, nome, faixa, graus e situação');
  ok(same(h.body.attendance, ['total', 'last_30d', 'last', 'weekly_avg']) && h.body.attendance.total === 1 && same(h.body.progress, ['next', 'pct', 'ready']), 'início: presença e progresso resumidos');
  ok(h.body.instructors.join() === 'Professor Joao', 'início: só o nome do professor responsável');
  ok(h.headers.get('cache-control') === 'no-store', 'leituras sem cache'); }
const ITEM = ['date', 'start_time', 'end_time', 'name', 'modality', 'level', 'instructor', 'status', 'cancel_kind', 'attended'];
{ const a = await R(ANA, 'agenda', anaCk, `?from=${past2}&to=${addDays(today, 10)}`);
  ok(a.status === 200 && same(a.body, ['from', 'to', 'today', 'items']) && a.body.items.length > 0 && a.body.items.every(i => same(i, ITEM)), 'agenda: cada item só com as chaves previstas');
  const l1 = a.body.items.find(i => i.date === past && i.start_time === '19:00'), l2 = a.body.items.find(i => i.date === past2);
  ok(l1.attended === true && l1.name === 'Turma Noite' && l1.status === 'registrada', 'agenda: aula em que a aluna esteve = attended true, com o nome da turma');
  ok(l2.attended === false && l2.name === 'Aula avulsa', 'agenda: aula só de outros alunos = attended false; aula avulsa sem o tema');
  const c = a.body.items.find(i => i.date === addDays(today, 7));
  ok(c.status === 'cancelada' && c.cancel_kind === 'cancel', 'agenda: cancelamento aparece, sem o motivo'); }
{ const t = await R(ANA, 'attendance', anaCk, `?from=${addDays(today, -30)}&to=${today}`);
  ok(t.status === 200 && t.body.total === 1 && t.body.items.length === 1 && t.body.items[0].date === past && same(t.body.items[0], ['date', 'start_time', 'end_time', 'modality', 'name']), 'presença: só as aulas da própria aluna'); }
{ const p = await R(ANA, 'progress');
  ok(p.status === 200 && same(p.body, ['student', 'months_in_belt', 'classes_since_degree', 'classes_since_belt', 'training_months', 'next', 'pct', 'ready', 'criteria', 'experience', 'learning', 'promotions']), 'progresso: chaves previstas');
  ok(p.body.promotions.length === 1 && same(p.body.promotions[0], ['date', 'kind', 'to_belt', 'to_degrees']) && p.body.criteria.every(c => same(c, ['key', 'label', 'current', 'target', 'unit', 'met'])), 'progresso: graduações e critérios sem autor nem observação'); }
{ let all = '';
  for (const s of SUBS) all += (await R(ANA, s, anaCk, s === 'agenda' || s === 'attendance' ? `?from=${addDays(today, -20)}&to=${addDays(today, 10)}` : '')).text;
  const leaked = [...SECRETS, BRUNO, TEO, LU, 'Bruno Vizinho', 'Teo Menor', 'Lu Menor'].filter(x => all.includes(x));
  ok(leaked.length === 0, 'nenhuma resposta contém texto interno, contato, ids da equipe ou dado de outro aluno' + (leaked.length ? ': ' + leaked.join(', ') : '')); }

// ================= IDOR =================
console.log('-- troca de id na requisição --');
const NF = (await R(randomUUID())).text;
for (const s of SUBS) {
  const r = await R(BRUNO, s);
  ok(r.status === 404 && r.text === NF, `conta própria pedindo outro aluno (${s || 'início'}): 404 idêntico ao de aluno inexistente`);
}
for (const id of ['../' + BRUNO, BRUNO.toUpperCase(), BRUNO + '%00', "x' OR 1=1--"]) ok([404].includes((await R(encodeURIComponent(id))).status), `id manipulado (${id.slice(0, 14)}…): 404`);
{ const r = await R(ANA, '', anaCk, `?student_id=${BRUNO}&id=${BRUNO}`); ok(r.status === 200 && r.body.student.id === ANA, 'parâmetros extras na URL são ignorados: continua sendo a própria aluna'); }
{ const r = await R(ANA, '', brunoCk); ok(r.status === 404, 'e o contrário: Bruno não lê a Ana'); }
{ const r = await call('POST', `/api/portal/students/${ANA}`, { cookie: anaCk, body: {} }); ok(r.status === 404, 'leitura não aceita escrita (POST): 404'); }

// ================= responsável com vários alunos =================
console.log('-- responsável --');
{ const me = await call('GET', '/api/portal/me', { cookie: maeCk });
  ok(me.body.students.map(s => s.name).sort().join() === 'Lu Menor,Teo Menor', 'responsável vê os dois filhos vinculados');
  ok((await R(TEO, '', maeCk)).status === 200 && (await R(LU, 'progress', maeCk)).status === 200, 'lê os dados de cada filho');
  ok((await R(ANA, '', maeCk)).status === 404 && (await R(BRUNO, 'attendance', maeCk)).status === 404, 'não lê aluno que não é vinculado');
  const t = await R(TEO, 'attendance', maeCk, `?from=${addDays(today, -30)}&to=${today}`), l = await R(LU, 'attendance', maeCk, `?from=${addDays(today, -30)}&to=${today}`);
  ok(t.body.items.length === 1 && t.body.items[0].date === past && l.body.items.length === 1 && l.body.items[0].date === past2, 'a presença de cada filho é só a dele (não mistura os dois)');
  const a = await R(TEO, 'agenda', maeCk, `?from=${past2}&to=${today}`);
  ok(a.body.items.find(i => i.date === past2).attended === false, 'agenda do Teo não marca a aula em que só a Lu esteve'); }
{ const link = raw.prepare('SELECT id FROM portal_links WHERE student_id = ? AND revoked_at IS NULL AND relation = ?').get(LU, 'guardian').id;
  ok((await call('POST', `/api/portal/links/${link}/revoke`, { cookie: admin })).status === 200, 'equipe revoga o vínculo com a Lu');
  ok((await R(LU, '', maeCk)).status === 404 && (await R(TEO, '', maeCk)).status === 200, 'na requisição seguinte: Lu = 404, Teo continua'); }

// ================= revalidação a cada requisição =================
console.log('-- revalidação --');
{ raw.prepare("UPDATE students SET status = 'inativo' WHERE id = ?").run(TEO);
  ok((await R(TEO, '', maeCk)).status === 401, 'filho único restante inativado: a sessão do responsável deixa de valer (401)');
  raw.prepare("UPDATE students SET status = 'ativo' WHERE id = ?").run(TEO);
  ok((await R(TEO, '', maeCk)).status === 200, 'reativado: volta a ler'); }
ok((await R(BIA, '', biaCk)).status === 200 && (await R(BIA, 'progress', biaCk)).body.student.status === 'trancado', 'aluno trancado continua lendo');
{ raw.prepare('UPDATE students SET birth_date = ? WHERE id = ?').run(yearsAgo(16), BRUNO);
  ok((await R(BRUNO, '', brunoCk)).status === 401, 'data de nascimento corrigida para menor: conta própria perde o acesso na hora (política fechada)');
  raw.prepare('UPDATE students SET birth_date = NULL WHERE id = ?').run(BRUNO);
  ok((await R(BRUNO, '', brunoCk)).status === 401, 'sem data de nascimento: também bloqueado'); }
{ const acc = raw.prepare("SELECT id FROM portal_accounts WHERE email = 'ana@x.test'").get().id;
  raw.prepare('UPDATE portal_accounts SET active = 0 WHERE id = ?').run(acc);
  ok((await R(ANA, '', anaCk)).status === 401, 'conta desativada: 401');
  raw.prepare('UPDATE portal_accounts SET active = 1 WHERE id = ?').run(acc); }

// ================= sessões separadas =================
console.log('-- sessões separadas --');
for (const s of SUBS) ok((await R(ANA, s, admin)).status === 401, `cookie da equipe (admin) não lê o portal (${s || 'início'})`);
ok((await call('GET', `/api/students/${ANA}`, { cookie: anaCk })).status === 401 && (await call('GET', '/api/agenda?from=' + today + '&to=' + today, { cookie: anaCk })).status === 401, 'cookie do portal não abre a ficha nem a agenda da equipe');
ok((await R(ANA, '', '')).status === 401, 'sem cookie: 401');

// ================= período =================
console.log('-- período --');
ok((await R(ANA, 'agenda', anaCk, `?from=${today}&to=${addDays(today, 42)}`)).status === 400, 'agenda com mais de 42 dias: 400');
ok((await R(ANA, 'agenda', anaCk, `?from=${today}&to=${addDays(today, 41)}`)).status === 200, 'agenda com 42 dias: 200');
ok((await R(ANA, 'attendance', anaCk, `?from=${addDays(today, -366)}&to=${today}`)).status === 400, 'presença com mais de 366 dias: 400');
for (const qs of ['?from=ontem&to=hoje', `?from=${today}&to=${addDays(today, -1)}`, '?from=2026-02-30&to=2026-03-01']) ok((await R(ANA, 'agenda', anaCk, qs)).status === 400, `período inválido (${qs}): 400`);
{ const a = await R(ANA, 'agenda'); ok(a.status === 200 && a.body.from === today && a.body.to === addDays(today, 13), 'agenda sem período: próximos 14 dias'); }

console.log('\nportal_isolation: tudo certo');
