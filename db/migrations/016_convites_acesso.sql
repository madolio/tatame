-- Migração 016: Gestão de Convites de Entrada e Recuperação de Acesso (validade estrita 72h, uso único).
-- Aditiva sobre 000..015. Reversão: db/rollbacks/016_convites_acesso.down.sql.

CREATE TABLE access_invites (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'recovery')),
  target_role TEXT NOT NULL CHECK (target_role IN ('admin', 'professor', 'student', 'guardian')),
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 5 AND 160),
  name TEXT CHECK (name IS NULL OR length(trim(name)) BETWEEN 2 AND 100),
  student_id TEXT REFERENCES students (id) ON DELETE CASCADE,
  guardian_name TEXT CHECK (guardian_name IS NULL OR length(trim(guardian_name)) BETWEEN 2 AND 100),
  guardian_email TEXT CHECK (guardian_email IS NULL OR length(trim(guardian_email)) BETWEEN 5 AND 160),
  staff_id TEXT REFERENCES staff (id) ON DELETE CASCADE,
  portal_account_id TEXT REFERENCES portal_accounts (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  reissued_from_id TEXT REFERENCES access_invites (id) ON DELETE SET NULL,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX access_invites_email ON access_invites (email, created_at DESC);
CREATE INDEX access_invites_student ON access_invites (student_id, created_at DESC);
CREATE INDEX access_invites_status ON access_invites (used_at, revoked_at, expires_at);
