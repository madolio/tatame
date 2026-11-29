-- Reverte a migração 005: remove as tabelas do portal (contas, vínculos, convites, sessões, professor do aluno) e seus gatilhos.
-- Alunos, aulas, presenças e o audit_log não são tocados (eventos portal_* já gravados permanecem no audit_log).
DROP TABLE IF EXISTS student_instructors;
DROP TABLE IF EXISTS portal_sessions;
DROP TABLE IF EXISTS portal_invites;
DROP TRIGGER IF EXISTS portal_links_no_unrevoke;
DROP TRIGGER IF EXISTS portal_links_immutable;
DROP TRIGGER IF EXISTS portal_links_kind_ins;
DROP TABLE IF EXISTS portal_links;
DROP TABLE IF EXISTS portal_accounts;
