// Portal do Aluno, migração 005: aplica sobre a cadeia 000..004, prova as restrições do banco e prova que o rollback
// volta EXATAMENTE ao schema 000..004 (texto de cada objeto em sqlite_schema, mais colunas, FKs e índices por tabela).
import assert from 'node:assert';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { RULES } from '../tools/db/anonymize.mjs';

const P = p => fileURLToPath(new URL(p, import.meta.url));
const MIG = P('../db/migrations/'), UP = fs.readFileSync(P('../db/migrations/005_portal_aluno.sql'), 'utf8'), DOWN = fs.readFileSync(P('../db/rollbacks/005_portal_aluno.down.sql'), 'utf8');
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
const PORTAL = ['portal_accounts', 'portal_invites', 'portal_links', 'portal_sessions', 'student_instructors'];

// Cadeia oficial até a 004, arquivo por arquivo (não o schema.sql).
const chain = (upto) => {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  for (const f of fs.readdirSync(MIG).filter(f => f.endsWith('.sql')).sort()) if (f <= upto) db.exec(fs.readFileSync(MIG + f, 'utf8'));
  return db;
};
// Retrato completo do schema: SQL de cada objeto + colunas, FKs e índices (com parcial/único) de cada tabela.
const shape = db => {
  const q = s => db.prepare(s).all().map(r => ({ ...r }));
  const objs = q("SELECT type, name, tbl_name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name");
  const tables = Object.fromEntries(objs.filter(o => o.type === 'table').map(t => [t.name, {
    cols: q(`PRAGMA table_xinfo('${t.name}')`), fks: q(`PRAGMA foreign_key_list('${t.name}')`), idx: q(`PRAGMA index_list('${t.name}')`)
  }]));
  return JSON.stringify({ objs, tables });
};

// ---------- 1. a 005 aplica sobre 000..004 ----------
const db = chain('004_agenda_cancelamento.sql');
const before = shape(db), nBefore = db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").get().n;
ok(!PORTAL.some(t => db.prepare('SELECT 1 FROM sqlite_schema WHERE name = ?').get(t)), 'cadeia 000..004 não tem nenhuma tabela do portal');
db.exec(UP);
const objs = db.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").all();
ok(PORTAL.every(t => objs.some(o => o.type === 'table' && o.name === t)), 'a 005 cria as 5 tabelas: ' + PORTAL.join(', '));
ok(['portal_links_kind_ins', 'portal_links_immutable', 'portal_links_no_unrevoke'].every(t => objs.some(o => o.type === 'trigger' && o.name === t)), 'a 005 cria os 3 gatilhos dos vínculos');
ok(objs.length - nBefore === 20, `a 005 acrescenta 20 objetos (5 tabelas, 12 índices, 3 gatilhos): ${nBefore} → ${objs.length}`);
ok(db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && db.prepare('PRAGMA foreign_key_check').all().length === 0, 'integridade e FKs ok depois da 005');

// ---------- 2. restrições ----------
const refuses = (f, re, m) => { let err = null; try { f(); } catch (e) { err = e; } ok(err && re.test(err.message), m + (err ? ` (${err.message.slice(0, 50)})` : ' (NÃO recusou)')); };
db.exec("INSERT INTO staff (id, name, email, pass_hash, pass_salt, role) VALUES ('s1', 'Admin', 'a@x.test', 'h', 's', 'admin')");
db.exec("INSERT INTO students (id, name, start_date, belt_since, degree_since) VALUES ('a1','Aluno Um','2026-01-01','2026-01-01','2026-01-01'), ('a2','Aluno Dois','2026-01-01','2026-01-01','2026-01-01')");
const acc = (id, kind, email) => db.prepare('INSERT INTO portal_accounts (id, kind, name, email) VALUES (?,?,?,?)').run(id, kind, 'Conta ' + id, email);
const link = (id, a, s, r) => db.prepare('INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?,?,?,?)').run(id, a, s, r);
acc('c1', 'student', 'aluno1@x.test'); acc('g1', 'guardian', 'resp@x.test');
refuses(() => acc('c2', 'student', 'ALUNO1@X.TEST'), /UNIQUE/, 'contas: e-mail único sem diferenciar maiúsculas');
refuses(() => acc('c3', 'admin', 'z@x.test'), /CHECK/, 'contas: tipo fora de student/guardian recusado (portal nunca cria admin)');
refuses(() => acc('c3', 'student', 'sem-arroba'), /CHECK/, 'contas: e-mail sem @ recusado');
refuses(() => db.exec("INSERT INTO portal_accounts (id, kind, name, email, pass_hash) VALUES ('c4','student','Conta c4','c4@x.test','h')"), /CHECK/, 'contas: hash sem salt recusado');
refuses(() => db.exec("INSERT INTO portal_accounts (id, kind, name, email, activated_at) VALUES ('c4','student','Conta c4','c4@x.test','2026-01-01')"), /CHECK/, 'contas: ativada sem senha recusada');
link('l1', 'c1', 'a1', 'self'); ok(true, 'vínculos: conta student + self aceito');
refuses(() => link('l2', 'c1', 'a1', 'guardian'), /vinculo_incoerente/, 'vínculos: conta student com relação guardian recusada');
refuses(() => link('l3', 'g1', 'a1', 'self'), /vinculo_incoerente/, 'vínculos: conta guardian com relação self recusada');
refuses(() => link('l3', 'nao-existe', 'a1', 'guardian'), /vinculo_incoerente|FOREIGN KEY/, 'vínculos: conta inexistente recusada');
link('l4', 'g1', 'a1', 'guardian'); link('l5', 'g1', 'a2', 'guardian'); ok(true, 'vínculos: responsável com dois alunos aceito');
refuses(() => link('l6', 'g1', 'a1', 'guardian'), /UNIQUE/, 'vínculos: par ativo duplicado recusado');
acc('c5', 'student', 'aluno1b@x.test');
refuses(() => link('l7', 'c5', 'a1', 'self'), /UNIQUE/, 'vínculos: segunda conta própria ativa para o mesmo aluno recusada');
acc('c6', 'student', 'aluno2@x.test'); link('l8', 'c6', 'a2', 'self');
refuses(() => link('l9', 'c6', 'a1', 'self'), /UNIQUE/, 'vínculos: conta de aluno ligada a dois alunos recusada');
refuses(() => db.exec("UPDATE portal_links SET student_id = 'a2' WHERE id = 'l1'"), /vinculo_imutavel/, 'vínculos: trocar o aluno de um vínculo recusado');
refuses(() => db.exec("UPDATE portal_links SET relation = 'guardian' WHERE id = 'l1'"), /vinculo_imutavel/, 'vínculos: trocar o tipo de um vínculo recusado');
db.exec("UPDATE portal_links SET revoked_at = '2026-11-16T00:00:00Z', revoked_by = 's1' WHERE id = 'l1'"); ok(true, 'vínculos: revogar aceito');
refuses(() => db.exec("UPDATE portal_links SET revoked_at = NULL WHERE id = 'l1'"), /vinculo_revogado/, 'vínculos: revogado não volta a valer');
link('l10', 'c5', 'a1', 'self'); ok(true, 'vínculos: depois de revogar, um novo vínculo próprio do aluno é uma nova linha');
const H = n => String(n).padStart(64, '0');
const invite = (id, a, n) => db.prepare("INSERT INTO portal_invites (id, account_id, code_hash, expires_at) VALUES (?,?,?,'2026-12-01T00:00:00Z')").run(id, a, H(n));
invite('i1', 'c1', 1);
refuses(() => invite('i2', 'c1', 2), /UNIQUE/, 'convites: um único pendente por conta');
refuses(() => invite('i3', 'g1', 1), /UNIQUE/, 'convites: hash de código repetido recusado');
refuses(() => db.exec("INSERT INTO portal_invites (id, account_id, code_hash, expires_at) VALUES ('i4','g1','curto','2026-12-01')"), /CHECK/, 'convites: hash fora de SHA-256 hex (64) recusado');
db.exec("UPDATE portal_invites SET revoked_at = '2026-11-16T00:00:00Z' WHERE id = 'i1'"); invite('i5', 'c1', 5); ok(true, 'convites: reemitir = revogar o anterior e criar outro');
refuses(() => db.exec("UPDATE portal_invites SET used_at = '2026-11-16', revoked_at = '2026-11-16' WHERE id = 'i5'"), /CHECK/, 'convites: usado e revogado ao mesmo tempo recusado');
refuses(() => db.exec("UPDATE portal_invites SET attempts = 101 WHERE id = 'i5'"), /CHECK/, 'convites: tentativas limitadas no banco');
db.exec("INSERT INTO portal_sessions (token_hash, account_id, expires_at) VALUES ('t1', 'c1', '2026-12-01')");
refuses(() => db.exec("INSERT INTO portal_sessions (token_hash, account_id, expires_at) VALUES ('t2', 'nao-existe', '2026-12-01')"), /FOREIGN KEY/, 'sessões: só de conta existente');
db.exec("INSERT INTO student_instructors (id, student_id, staff_id, since) VALUES ('p1', 'a1', 's1', '2026-01-01')");
refuses(() => db.exec("INSERT INTO student_instructors (id, student_id, staff_id, since) VALUES ('p2', 'a1', 's1', '2026-02-01')"), /UNIQUE/, 'professor do aluno: vínculo ativo duplicado recusado');
refuses(() => db.exec("INSERT INTO student_instructors (id, student_id, staff_id, since, ended_at) VALUES ('p3', 'a2', 's1', '2026-02-01', '2026-01-01')"), /CHECK/, 'professor do aluno: fim antes do início recusado');
refuses(() => db.exec("INSERT INTO student_instructors (id, student_id, staff_id, since) VALUES ('p4', 'a2', 's1', '01/02/2026')"), /CHECK/, 'professor do aluno: data fora de AAAA-MM-DD recusada');
db.exec("DELETE FROM students WHERE id = 'a2'");
ok(db.prepare("SELECT count(*) n FROM portal_links WHERE student_id = 'a2'").get().n === 0, 'cascata: excluir aluno remove seus vínculos');
db.exec("DELETE FROM portal_accounts WHERE id = 'c1'");
ok(db.prepare("SELECT (SELECT count(*) FROM portal_sessions WHERE account_id = 'c1') + (SELECT count(*) FROM portal_invites WHERE account_id = 'c1') + (SELECT count(*) FROM portal_links WHERE account_id = 'c1') n").get().n === 0, 'cascata: excluir conta remove sessões, convites e vínculos');
ok(db.prepare('PRAGMA foreign_key_check').all().length === 0, 'FKs ok depois dos cenários');

// ---------- 3. rollback volta exatamente a 000..004 ----------
db.exec(DOWN);
ok(shape(db) === before, 'rollback da 005: schema idêntico ao da cadeia 000..004 (texto de cada objeto, colunas, FKs e índices)');
ok(db.prepare("SELECT count(*) n FROM students WHERE id = 'a1'").get().n === 1, 'rollback não toca nos alunos');
db.exec(UP); ok(true, 'depois do rollback a 005 aplica de novo (ciclo completo)');
db.close();

// ---------- 4. coerência com schema.sql e com a anonimização ----------
{ const s = new DatabaseSync(':memory:'); s.exec(fs.readFileSync(P('../db/schema.sql'), 'utf8')); const c = chain('005_portal_aluno.sql');
  // schema.sql também traz a 006 (Diário de Aulas, lesson_journal*), a 007 (Check-in, checkin_requests*), a 008 (CRM, crm_*), a 009 (Estoque, stock_*), a 010 (Graduação, grad_*), a 011 (Avisos, notices*), a 012 (Turmas/Matrículas, class_enrollments*) a 013 (Eventos/Campeonatos, events* / event_*), a 014 (Financeiro, fin_*) e a 015 (Comunicação, comm_*): fora isso, os objetos são os mesmos da cadeia 000..005.
  ok(shape(s) .length > 0 && JSON.parse(shape(c)).objs.map(o => o.name).join() === JSON.parse(shape(s)).objs.map(o => o.name).filter(n => !n.startsWith('lesson_journal') && !n.startsWith('checkin_requests') && !n.startsWith('crm_') && !n.startsWith('stock_') && !n.startsWith('grad_') && !n.startsWith('notices') && !n.startsWith('class_enrollments') && !n.startsWith('events') && !n.startsWith('event_') && !n.startsWith('comm_') && !n.startsWith('fin_') && !n.startsWith('access_invites') && !n.startsWith('terms_') && !['invite_acceptance_guard', 'portal_links_same_academy', 'portal_accounts_keep_link_academy', 'students_keep_link_academy'].includes(n) && !n.startsWith('students_free_limit_') && !n.startsWith('academies') && !n.startsWith('academy_settings') && !n.endsWith('_academy')).join(), 'schema.sql e cadeia 000..005 têm os mesmos objetos (além dos da 006 a 019)');
  s.close(); c.close(); }
ok(PORTAL.every(t => RULES[t]), 'anonimização tem regra para todas as tabelas do portal');
ok(RULES.portal_invites.drop && RULES.portal_sessions.drop, 'anonimização descarta convites e sessões');
ok(RULES.portal_accounts.columns.email !== 'keep' && RULES.portal_accounts.columns.name !== 'keep' && RULES.portal_accounts.columns.pass_hash !== 'keep', 'anonimização substitui nome, e-mail e senha das contas');
console.log('\nportal_schema: tudo certo');
