-- Migração 007: Check-in pelo Portal do Aluno. O aluno (ou o responsável) SOLICITA presença numa aula; o professor confirma ou recusa.
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS não é idempotente.
-- Ordem de publicação: pode ser aplicada ANTES do Worker que usa as solicitações; o Worker atual não conhece a tabela e a ignora.
-- Reversão: db/rollbacks/007_checkin_solicitacoes.down.sql (apaga as solicitações; presenças já confirmadas ficam em attendance).
--
-- Uma solicitação NÃO é presença: a presença oficial continua só em attendance, gravada pela equipe (chamada ou confirmação).
-- Indicadores, histórico, Portal e Diário leem attendance e não esta tabela.
-- A aula é identificada pela turma da grade + data (aula prevista, ainda sem chamada) ou pela aula gravada (lessons).
-- Horário e nome são cópia do momento do pedido, para o histórico do aluno continuar legível se a grade mudar.
CREATE TABLE checkin_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES portal_accounts (id) ON DELETE SET NULL,
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  class_id TEXT REFERENCES classes (id) ON DELETE SET NULL,
  lesson_id TEXT REFERENCES lessons (id) ON DELETE SET NULL,
  slot TEXT NOT NULL CHECK (length(slot) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  decided_at TEXT,
  CHECK (status = 'pending' OR decided_at IS NOT NULL)
);
-- Uma solicitação aberta (pendente ou confirmada) por aluno e aula: pedir de novo, clicar duas vezes ou duas abas ao mesmo tempo
-- não criam outra. Recusada ou cancelada libera um novo pedido.
CREATE UNIQUE INDEX checkin_requests_open ON checkin_requests (student_id, slot) WHERE status IN ('pending', 'confirmed');
CREATE INDEX checkin_requests_day ON checkin_requests (date, status);
CREATE INDEX checkin_requests_student ON checkin_requests (student_id, requested_at);
