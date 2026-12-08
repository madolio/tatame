-- Requer que as academias sejam retiradas do Plano Gratuito antes da reversão.
CREATE TABLE free_plan_rollback_guard (plan_code TEXT CHECK (plan_code <> 'free'));
INSERT INTO free_plan_rollback_guard SELECT plan_code FROM academies;
DROP TABLE free_plan_rollback_guard;
DROP TRIGGER academies_free_limit_switch;
DROP TRIGGER students_free_limit_insert;
DROP TRIGGER students_free_limit_activate;
CREATE TABLE academy_settings_copy AS SELECT * FROM academy_settings;
CREATE TABLE academies_next AS SELECT * FROM academies;
DROP TABLE academy_settings;
DROP TABLE academies;
CREATE TABLE IF NOT EXISTS academies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(slug)) BETWEEN 2 AND 80),
  primary_modality TEXT NOT NULL DEFAULT 'jiu-jitsu' CHECK (length(trim(primary_modality)) BETWEEN 2 AND 60),
  plan_code TEXT NOT NULL DEFAULT 'essencial' CHECK (plan_code IN ('essencial', 'pro', 'master')),
  subscription_status TEXT NOT NULL DEFAULT 'trialing' CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  trial_ends_at TEXT,
  pending_plan_code TEXT CHECK (pending_plan_code IS NULL OR pending_plan_code IN ('essencial', 'pro', 'master')),
  pending_billing_cycle TEXT CHECK (pending_billing_cycle IS NULL OR pending_billing_cycle IN ('monthly', 'yearly')),
  pending_requested_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
INSERT INTO academies SELECT * FROM academies_next;
CREATE INDEX IF NOT EXISTS academies_status ON academies (subscription_status, trial_ends_at);
CREATE TABLE IF NOT EXISTS academy_settings (
  academy_id TEXT NOT NULL REFERENCES academies (id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 80),
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (academy_id, key)
);
INSERT INTO academy_settings SELECT * FROM academy_settings_copy;
DROP TABLE academy_settings_copy;
DROP TABLE academies_next;
