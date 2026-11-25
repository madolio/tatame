-- Migração 011: mural de avisos da academia (equipe publica; o Portal do Aluno mostra).
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS não é idempotente.
-- Ordem de publicação: pode ser aplicada ANTES do Worker que usa os avisos; sem a tabela, o Worker novo responde 501 nas rotas de
-- avisos e as telas escondem o mural. Reversão: db/rollbacks/011_avisos.down.sql (apaga os avisos; nada mais é tocado).
--
-- Público (docs/avisos.md): por TIPO de conta do Portal, que já existe (aluno ou responsável). Não há matrícula aluno-turma; a turma
-- é só uma referência informativa ("sobre a turma X") e não restringe quem vê.
CREATE TABLE notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 80),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  audience TEXT NOT NULL DEFAULT 'todos' CHECK (audience IN ('todos', 'alunos', 'responsaveis')),
  class_id TEXT REFERENCES classes (id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  -- Vigência em datas LOCAIS da academia (America/Sao_Paulo): aparece no Portal de starts_on até ends_on (inclusive; sem fim = até sair).
  starts_on TEXT NOT NULL CHECK (starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ends_on TEXT CHECK (ends_on IS NULL OR (ends_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ends_on >= starts_on)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT
);
CREATE INDEX notices_live ON notices (starts_on, ends_on);
