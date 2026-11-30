// Diário de Aulas: migração 006, permissões da equipe, publicação e isolamento no Portal (só quem tem presença na aula).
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
let ipN = 0;
const call = async (method, path, { body, cookie = '' } = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie, 'cf-connecting-ip': `10.1.${++ipN % 250}.1` }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {}
  return { status: r.status, body: j, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addD = (s, k) => new Date(Date.parse(s + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => addD(today, -365.25 * y | 0);

// ---------- cenário ----------
const setup = generateCode(); raw.exec(buildSetupSql(setup));
const admin = (await call('POST', '/api/setup', { body: { academy_name: 'Academia', name: 'Admin', email: 'admin@x.test', password: 'cordafina-71', setup_code: setup } })).cookie;
for (const [n, e] of [['Prof Rafa', 'rafa@x.test'], ['Prof Bia', 'bia@x.test']]) await call('POST', '/api/staff', { cookie: admin, body: { name: n, email: e, password: 'senhaprof1', role: 'professor' } });
const rafa = (await call('POST', '/api/login', { body: { email: 'rafa@x.test', password: 'senhaprof1' } })).cookie, bia = (await call('POST', '/api/login', { body: { email: 'bia@x.test', password: 'senhaprof1' } })).cookie;
const RAFA = raw.prepare("SELECT id FROM staff WHERE email = 'rafa@x.test'").get().id;
const stu = async name => (await call('POST', '/api/students', { cookie: admin, body: { name, birth_date: yearsAgo(30), start_date: '2024-01-01' } })).body.student.id;
const ANA = await stu('Ana Adulta'), BRUNO = await stu('Bruno Adulto'), CAIO = await stu('Caio Adulto');
const cls = (await call('POST', '/api/classes', { cookie: admin, body: { name: 'Turma Noite', weekday: 2, start_time: '19:00', end_time: '20:30', instructor_id: RAFA } })).body;
// Aula do Rafa (registrada pelo admin, com o Rafa de professor): Ana e Bruno presentes. Aula avulsa da Bia: só o Bruno.
const L1 = (await call('POST', '/api/lessons', { cookie: admin, body: { date: addD(today, -2), start_time: '19:00', end_time: '20:30', class_id: cls.id, instructor_id: RAFA, title: 'TEMA-INTERNO', notes: 'NOTA-INTERNA', student_ids: [ANA, BRUNO] } })).body;
const L2 = (await call('POST', '/api/lessons', { cookie: bia, body: { date: addD(today, -5), start_time: '07:00', end_time: '08:00', student_ids: [BRUNO] } })).body;
const L3 = (await call('POST', '/api/lessons', { cookie: admin, body: { date: addD(today, -9), start_time: '19:00', end_time: '20:00', instructor_id: RAFA, student_ids: [ANA] } })).body;
const T = raw.prepare("SELECT id FROM techniques ORDER BY id LIMIT 3").all().map(r => r.id);
const entry = { content: 'Passagem de guarda toreando e controle lateral.', objective: 'Passar a guarda com postura.', guidance: 'Treine a postura em casa.', movements: ['Toreando', 'Pressão no quadril'], technique_ids: T.slice(0, 2), published: true };
ok(L1.id && L2.id && L3.id, 'cenário: três aulas gravadas com presenças diferentes');

// ================= migração 006 =================
console.log('-- banco --');
{ const bad = (sql, ...a) => { try { raw.prepare(sql).run(...a); return false; } catch { return true; } };
  ok(bad("INSERT INTO lesson_journal (lesson_id, content) VALUES (?, 'ab')", L3.id), 'conteúdo com menos de 3 caracteres: recusado no banco');
  ok(bad("INSERT INTO lesson_journal (lesson_id, content, movements) VALUES (?, 'abc', '{}')", L3.id), 'movimentos que não são lista: recusado');
  ok(bad("INSERT INTO lesson_journal (lesson_id, content, published) VALUES (?, 'abc', 1)", L3.id), 'publicado sem data de publicação: recusado');
  ok(bad("INSERT INTO lesson_journal (lesson_id, content) VALUES ('nao-existe', 'abc')"), 'aula inexistente: recusado (chave estrangeira)'); }

// ================= equipe: permissões =================
console.log('-- permissões da equipe --');
ok((await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: bia, body: entry })).status === 403, 'professora que não deu nem registrou a aula não escreve o diário (403)');
ok(raw.prepare("SELECT count(*) n FROM audit_log WHERE event = 'action_denied' AND json_extract(detail, '$.acao') = 'journal_save'").get().n === 1, '...e a negação é auditada (journal_save)');
{ const r = await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: rafa, body: entry });
  ok(r.status === 200 && r.body.journal.published && r.body.journal.technique_ids.length === 2 && r.body.journal.movements.join() === 'Toreando,Pressão no quadril', 'o professor da aula escreve e publica (200)'); }
ok((await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: bia, body: { ...entry, content: 'Outra versão' } })).status === 403, 'outra professora não edita o diário já escrito');
ok((await call('PUT', `/api/lessons/${L2.id}/journal`, { cookie: bia, body: { content: 'Aula de quedas, rascunho.', published: false } })).status === 200, 'quem registrou a aula avulsa escreve (rascunho)');
{ raw.prepare('UPDATE lesson_journal SET created_at = ? WHERE lesson_id = ?').run(new Date(Date.now() - 8 * 864e5).toISOString(), L2.id);
  ok((await call('PUT', `/api/lessons/${L2.id}/journal`, { cookie: bia, body: { content: 'Edição tardia.' } })).status === 403, 'autora não edita diário com 7 dias ou mais');
  ok((await call('PUT', `/api/lessons/${L2.id}/journal`, { cookie: admin, body: { content: 'Aula de quedas: osoto-gari e defesa.', published: false } })).status === 200, 'administrador edita qualquer diário'); }
for (const [b, l] of [[{ content: 'ok' }, 'conteúdo curto'], [{ content: 'x'.repeat(4001) }, 'conteúdo longo'], [{ content: 'Válido', movements: 'Toreando' }, 'movimentos fora de lista'],
  [{ content: 'Válido', movements: Array(21).fill('a') }, '21 movimentos'], [{ content: 'Válido', technique_ids: [999999] }, 'técnica inexistente'], [{ content: 'Válido', published: 'sim' }, 'publicado não booleano'],
  [{ content: 'Válido', created_by: 'x' }, 'campo extra']])
  ok((await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: admin, body: b })).status === 400, `validação: ${l} = 400`);
{ const fut = (await call('POST', '/api/lessons', { cookie: admin, body: { date: addD(today, 3), start_time: '19:00', end_time: '20:00', instructor_id: RAFA } })).body;
  ok((await call('PUT', `/api/lessons/${fut.id}/journal`, { cookie: rafa, body: entry })).status === 409, 'aula futura não recebe diário (409)'); }
{ const r = await call('GET', '/api/journal', { cookie: rafa });
  const i1 = r.body.items.find(i => i.id === L1.id), i2 = r.body.items.find(i => i.id === L2.id), i3 = r.body.items.find(i => i.id === L3.id);
  ok(r.status === 200 && i1.journal.published && i1.can_edit && !i2.journal.published && !i2.can_edit && i3.journal === null && i3.can_edit, 'lista da equipe: situação de cada aula e se a pessoa pode editar');
  ok(i1.present === 2 && i1.name === 'Turma Noite', 'lista mostra presentes e turma'); }
{ const a = raw.prepare("SELECT detail FROM audit_log WHERE event = 'journal_saved'").all().map(r => r.detail).join();
  ok(a.length > 0 && !/Toreando|Passagem|postura|quedas/i.test(a), 'auditoria journal_saved sem o texto do diário'); }

// ================= portal: isolamento =================
console.log('-- portal --');
const issue = async (sid, email) => (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body: { kind: 'student', email } })).body.issued.code;
const act = async (email, code) => (await call('POST', '/api/portal/activate', { body: { email, code, password: 'luta-limpa-2026' } })).cookie;
const anaCk = await act('ana@x.test', await issue(ANA, 'ana@x.test')), brunoCk = await act('bruno@x.test', await issue(BRUNO, 'bruno@x.test')), caioCk = await act('caio@x.test', await issue(CAIO, 'caio@x.test'));
{ const r = await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: anaCk });
  ok(r.status === 200 && r.body.items.length === 1 && r.body.items[0].lesson_id === L1.id, 'Ana vê só o diário publicado da aula em que esteve');
  const e = r.body.items[0];
  ok(Object.keys(e).sort().join() === ['content', 'date', 'end_time', 'guidance', 'instructor', 'lesson_id', 'modality', 'movements', 'name', 'objective', 'published_at', 'start_time', 'techniques'].sort().join(), 'projeção fechada (lista exata de chaves)');
  ok(e.techniques.length === 2 && e.techniques.every(t => Object.keys(t).join() === 'name,category') && e.name === 'Turma Noite' && e.instructor === 'Prof Rafa', 'técnicas com nome e categoria; turma e professor');
  ok(!/TEMA-INTERNO|NOTA-INTERNA|admin@|rafa@|Bruno|student_ids|created_by|updated_by/.test(r.text), 'sem tema/nota internos, e-mails da equipe, autor ou outros alunos'); }
ok((await call('GET', `/api/portal/students/${BRUNO}/journal`, { cookie: brunoCk })).body.items.map(i => i.lesson_id).join() === L1.id, 'Bruno esteve em L1 e L2, mas L2 é rascunho: só L1');
ok((await call('GET', `/api/portal/students/${CAIO}/journal`, { cookie: caioCk })).body.items.length === 0, 'Caio não esteve em nenhuma: lista vazia (a turma não basta)');
ok((await call('GET', `/api/portal/students/${CAIO}/journal/${L1.id}`, { cookie: caioCk })).status === 404, 'Caio pedindo o detalhe de L1 pelo id: 404');
ok((await call('GET', `/api/portal/students/${ANA}/journal/${L1.id}`, { cookie: anaCk })).status === 200, 'Ana abre o detalhe de L1');
ok((await call('GET', `/api/portal/students/${ANA}/journal/${L2.id}`, { cookie: anaCk })).status === 404, 'Ana pedindo L2 (não esteve): 404');
ok((await call('GET', `/api/portal/students/${BRUNO}/journal`, { cookie: anaCk })).status === 404, 'Ana pedindo o diário do Bruno: 404');
{ await call('PUT', `/api/lessons/${L2.id}/journal`, { cookie: admin, body: { content: 'Aula de quedas: osoto-gari e defesa.', published: true } });
  ok((await call('GET', `/api/portal/students/${BRUNO}/journal`, { cookie: brunoCk })).body.items.length === 2 && (await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: anaCk })).body.items.length === 1, 'publicar L2: aparece para o Bruno, não para a Ana'); }
{ await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: admin, body: { ...entry, published: false } });
  ok((await call('GET', `/api/portal/students/${ANA}/journal/${L1.id}`, { cookie: anaCk })).status === 404, 'despublicar: some do portal na hora');
  await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: admin, body: entry }); }
{ raw.prepare('DELETE FROM attendance WHERE lesson_id = ? AND student_id = ?').run(L1.id, ANA);
  ok((await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: anaCk })).body.items.length === 0, 'presença retirada da chamada: o diário daquela aula some para o aluno');
  raw.prepare('INSERT INTO attendance (lesson_id, student_id) VALUES (?, ?)').run(L1.id, ANA); }
// Responsável com dois alunos: Ana (presente em L1) e Caio (ausente em tudo). Bruno não é vinculado a ele.
{ const inv = async sid => (await call('POST', `/api/students/${sid}/portal/invite`, { cookie: admin, body: { kind: 'guardian', email: 'mae@x.test', name: 'Mãe' } }));
  const gCk = await act('mae@x.test', (await inv(ANA)).body.issued.code);
  ok((await inv(CAIO)).status === 200, 'cenário: responsável vinculado a Ana e a Caio');
  const kids = (await call('GET', '/api/portal/me', { cookie: gCk })).body.students.map(s => s.id).sort().join();
  ok(kids === [ANA, CAIO].sort().join(), 'responsável enxerga exatamente os dois alunos vinculados');
  ok((await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: gCk })).body.items.map(i => i.lesson_id).join() === L1.id, 'responsável: diário da Ana mostra só L1 (onde ela esteve)');
  ok((await call('GET', `/api/portal/students/${ANA}/journal/${L1.id}`, { cookie: gCk })).status === 200, 'responsável: detalhe de L1 pela Ana');
  ok((await call('GET', `/api/portal/students/${CAIO}/journal`, { cookie: gCk })).body.items.length === 0, 'responsável: diário do Caio (ausente) vazio');
  ok((await call('GET', `/api/portal/students/${CAIO}/journal/${L1.id}`, { cookie: gCk })).status === 404, 'responsável: detalhe de L1 pelo Caio (ausente) = 404');
  ok((await call('GET', `/api/portal/students/${ANA}/journal/${L2.id}`, { cookie: gCk })).status === 404, 'responsável: detalhe de L2 pela Ana (ausente) = 404');
  ok((await call('GET', `/api/portal/students/${BRUNO}/journal`, { cookie: gCk })).status === 404, 'responsável: aluno não vinculado (Bruno) = 404');
  ok((await call('GET', `/api/portal/students/${BRUNO}/journal/${L1.id}`, { cookie: gCk })).status === 404, 'responsável: detalhe pelo aluno não vinculado = 404');
  const link = raw.prepare("SELECT l.id FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE a.email = 'mae@x.test' AND l.student_id = ?").get(ANA).id;
  ok((await call('POST', `/api/portal/links/${link}/revoke`, { cookie: admin })).status === 200, 'administrador revoga o vínculo com a Ana');
  ok((await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: gCk })).status === 404 && (await call('GET', `/api/portal/students/${ANA}/journal/${L1.id}`, { cookie: gCk })).status === 404, 'vínculo revogado: lista e detalhe da Ana = 404 na hora');
  ok((await call('GET', `/api/portal/students/${CAIO}/journal`, { cookie: gCk })).status === 200, '...e o vínculo com o Caio continua valendo'); }
for (const qs of [`from=${addD(today, -366)}&to=${today}`, 'from=2026-02-30&to=2026-03-01', `from=${today}&to=${addD(today, -1)}`])
  ok((await call('GET', `/api/portal/students/${ANA}/journal?${qs}`, { cookie: anaCk })).status === 400, `período inválido (${qs.slice(0, 22)}…): 400`);
ok((await call('GET', '/api/journal', { cookie: anaCk })).status === 401 && (await call('GET', `/api/lessons/${L1.id}/journal`, { cookie: anaCk })).status === 401, 'cookie do portal não abre o diário da equipe');
ok((await call('GET', `/api/portal/students/${ANA}/journal`, { cookie: admin })).status === 401, 'cookie da equipe não abre o diário do portal');
{ await call('DELETE', `/api/lessons/${L3.id}`, { cookie: admin }); await call('PUT', `/api/lessons/${L1.id}/journal`, { cookie: admin, body: entry });
  const before = raw.prepare('SELECT count(*) n FROM lesson_journal').get().n;
  ok((await call('DELETE', `/api/lessons/${L2.id}`, { cookie: admin })).status === 200 && raw.prepare('SELECT count(*) n FROM lesson_journal').get().n === before - 1, 'excluir a aula apaga o diário dela (cascata)'); }

console.log('\njournal: tudo certo');
