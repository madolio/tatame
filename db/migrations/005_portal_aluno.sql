-- Migração 005: Portal do Aluno V1: contas do portal, vínculos conta↔aluno, convites de ativação, sessões e professor do aluno.
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS não é idempotente.
-- Ordem de publicação: pode ser aplicada ANTES do Worker que usa o portal; o Worker atual não conhece estas tabelas e as ignora.
-- Reversão: db/rollbacks/005_portal_aluno.down.sql (apaga contas, vínculos, convites e sessões do portal; alunos, aulas e presenças não são tocados).
--
-- Modelo: não existe cadastro público. A conta só nasce de um convite emitido pela equipe (portal_invites). A sessão do portal é separada da sessão da equipe.
--   kind = 'student'   conta do próprio aluno (vínculo relation = 'self')
--   kind = 'guardian'  conta de responsável, com um ou mais alunos (relation = 'guardian')
-- Só o hash do código de convite e o hash da sessão são gravados. Revogar = preencher revoked_at (a linha fica, é o histórico).
CREATE TABLE portal_accounts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('student', 'guardian')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 5 AND 120 AND instr(email, '@') > 1),
  pass_hash TEXT,
  pass_salt TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  activated_at TEXT,
  last_login_at TEXT,
  CHECK ((pass_hash IS NULL) = (pass_salt IS NULL)),
  CHECK (activated_at IS NULL OR pass_hash IS NOT NULL)
);
CREATE UNIQUE INDEX portal_accounts_email ON portal_accounts (email);

CREATE TABLE portal_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK (relation IN ('self', 'guardian')),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  revoked_at TEXT
);
-- No máximo um vínculo ativo por par; um aluno tem no máximo uma conta própria ativa; uma conta de aluno vale para um único aluno.
CREATE UNIQUE INDEX portal_links_active_pair ON portal_links (account_id, student_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX portal_links_active_self_student ON portal_links (student_id) WHERE revoked_at IS NULL AND relation = 'self';
CREATE UNIQUE INDEX portal_links_active_self_account ON portal_links (account_id) WHERE revoked_at IS NULL AND relation = 'self';
CREATE INDEX portal_links_account ON portal_links (account_id) WHERE revoked_at IS NULL;
CREATE INDEX portal_links_student ON portal_links (student_id);

-- Coerência: conta 'student' só tem vínculo 'self'; conta 'guardian' só tem vínculo 'guardian'.
CREATE TRIGGER portal_links_kind_ins BEFORE INSERT ON portal_links
WHEN NOT EXISTS (SELECT 1 FROM portal_accounts a WHERE a.id = NEW.account_id
  AND ((a.kind = 'student' AND NEW.relation = 'self') OR (a.kind = 'guardian' AND NEW.relation = 'guardian')))
BEGIN SELECT RAISE(ABORT, 'vinculo_incoerente'); END;
-- Vínculo não muda de dono nem de tipo; vínculo revogado não volta (um novo vínculo é uma nova linha).
CREATE TRIGGER portal_links_immutable BEFORE UPDATE OF account_id, student_id, relation, created_at ON portal_links
WHEN NEW.account_id IS NOT OLD.account_id OR NEW.student_id IS NOT OLD.student_id OR NEW.relation IS NOT OLD.relation OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'vinculo_imutavel'); END;
CREATE TRIGGER portal_links_no_unrevoke BEFORE UPDATE OF revoked_at ON portal_links
WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at
BEGIN SELECT RAISE(ABORT, 'vinculo_revogado'); END;

CREATE TABLE portal_invites (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  used_at TEXT,
  revoked_at TEXT,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (used_at IS NULL OR revoked_at IS NULL)
);
-- Um convite pendente (nem usado nem revogado) por conta; reemitir = revogar o anterior e criar outro, no mesmo lote.
CREATE UNIQUE INDEX portal_invites_pending ON portal_invites (account_id) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX portal_invites_code ON portal_invites (code_hash);

CREATE TABLE portal_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT
);
CREATE INDEX portal_sessions_account ON portal_sessions (account_id);
CREATE INDEX portal_sessions_expires ON portal_sessions (expires_at);

-- Professor responsável pelo aluno (só exibição no portal: "seu professor").
CREATE TABLE student_instructors (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  since TEXT NOT NULL CHECK (since GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ended_at TEXT CHECK (ended_at IS NULL OR (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ended_at >= since)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX student_instructors_active ON student_instructors (student_id, staff_id) WHERE ended_at IS NULL;
CREATE INDEX student_instructors_student ON student_instructors (student_id);
