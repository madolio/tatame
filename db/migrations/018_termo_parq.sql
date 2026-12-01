-- Migração 018: Termo de Responsabilidade e PAR-Q digital (aceite no Portal, por aluno).
-- Aditiva sobre 000..017: cria só terms_acceptances (sem alterar nenhuma tabela existente). O isolamento por academia vem do aluno
-- (student_id -> students.academy_id), como em portal_links. O registro é imutável (histórico legal): sem UPDATE; um novo termo
-- (outra versão) gera uma linha nova. Reversão: db/rollbacks/018_termo_parq.down.sql.

CREATE TABLE IF NOT EXISTS terms_acceptances (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES portal_accounts (id) ON DELETE SET NULL,
  accepted_name TEXT NOT NULL CHECK (length(trim(accepted_name)) BETWEEN 2 AND 80),
  accepted_role TEXT NOT NULL CHECK (accepted_role IN ('aluno', 'responsavel')),
  terms_version TEXT NOT NULL CHECK (length(terms_version) BETWEEN 3 AND 20),
  parq_answers TEXT NOT NULL CHECK (json_valid(parq_answers)),
  health_status TEXT NOT NULL CHECK (health_status IN ('sem_restricao', 'com_restricao')),
  health_notes TEXT CHECK (health_notes IS NULL OR length(health_notes) <= 500),
  accepted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (student_id, terms_version)
);
CREATE INDEX IF NOT EXISTS terms_acceptances_student ON terms_acceptances (student_id, accepted_at DESC);
CREATE INDEX IF NOT EXISTS terms_acceptances_account ON terms_acceptances (account_id) WHERE account_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS terms_acceptances_imutavel BEFORE UPDATE ON terms_acceptances
BEGIN SELECT RAISE(ABORT, 'terms_acceptances_imutavel'); END;
