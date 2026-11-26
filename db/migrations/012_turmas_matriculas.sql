-- Migração 012: gestão de turmas e matrículas (capacidade máxima, matrículas e lista de espera).
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: ALTER TABLE e CREATE TABLE sem IF NOT EXISTS.
-- Ordem de publicação: aditiva sobre 000..011 (o código antigo ignora a coluna e a tabela nova). Sem a tabela, o Worker novo
-- responde 501 nas rotas de matrículas e as demais telas continuam funcionando.
-- Reversão: db/rollbacks/012_turmas_matriculas.down.sql (remove class_enrollments e classes.max_capacity; nada mais é tocado).

ALTER TABLE classes ADD COLUMN max_capacity INTEGER CHECK (max_capacity IS NULL OR max_capacity BETWEEN 1 AND 500);

CREATE TABLE class_enrollments (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('enrolled', 'waitlist', 'cancelled')),
  waitlist_pos INTEGER CHECK (waitlist_pos IS NULL OR waitlist_pos >= 1),
  notes TEXT CHECK (notes IS NULL OR length(trim(notes)) <= 300),
  enrolled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  enrolled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancelled_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((status = 'waitlist' AND waitlist_pos IS NOT NULL) OR (status <> 'waitlist' AND waitlist_pos IS NULL)),
  CHECK ((status = 'cancelled' AND cancelled_at IS NOT NULL) OR (status <> 'cancelled' AND cancelled_at IS NULL))
);

-- No máximo um vínculo ativo (matriculado ou na lista de espera) por (turma, aluno): bloqueia duplicidade inclusive sob concorrência.
CREATE UNIQUE INDEX class_enrollments_active_unique ON class_enrollments (class_id, student_id) WHERE status IN ('enrolled', 'waitlist');
CREATE INDEX class_enrollments_class_status ON class_enrollments (class_id, status, waitlist_pos, enrolled_at);
CREATE INDEX class_enrollments_student_status ON class_enrollments (student_id, status);
