-- Migração 017: SaaS Multi-Academia, Trial de 7 dias e Planos/Assinatura.
-- Aditiva sobre 000..016: preserva integralmente todos os dados existentes vinculando-os à academia padrão
-- ('00000000-0000-4000-8000-000000000001') via DEFAULT sem perda nem mutação de linhas.
-- Reversão: db/rollbacks/017_saas_academies_plans.down.sql.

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
CREATE INDEX IF NOT EXISTS academies_status ON academies (subscription_status, trial_ends_at);

INSERT OR IGNORE INTO academies (id, name, slug, primary_modality, plan_code, subscription_status, billing_cycle, trial_ends_at)
VALUES ('00000000-0000-4000-8000-000000000001', 'Academia Padrão', 'academia-padrao', 'jiu-jitsu', 'pro', 'active', 'monthly', NULL);

CREATE TABLE IF NOT EXISTS academy_settings (
  academy_id TEXT NOT NULL REFERENCES academies (id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 80),
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (academy_id, key)
);

-- Isolamento por academia nas entidades-raiz (DEFAULT vincula todos os dados pré-existentes à academia padrão)
ALTER TABLE staff ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS staff_academy ON staff (academy_id);

ALTER TABLE audit_log ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS audit_log_academy ON audit_log (academy_id);

ALTER TABLE students ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS students_academy ON students (academy_id);

ALTER TABLE classes ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS classes_academy ON classes (academy_id);

ALTER TABLE lessons ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS lessons_academy ON lessons (academy_id);

ALTER TABLE agenda_exceptions ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS agenda_exceptions_academy ON agenda_exceptions (academy_id);

ALTER TABLE portal_accounts ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS portal_accounts_academy ON portal_accounts (academy_id);

ALTER TABLE checkin_requests ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS checkin_requests_academy ON checkin_requests (academy_id);

ALTER TABLE crm_leads ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS crm_leads_academy ON crm_leads (academy_id);

ALTER TABLE crm_interactions ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS crm_interactions_academy ON crm_interactions (academy_id);

ALTER TABLE crm_tasks ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS crm_tasks_academy ON crm_tasks (academy_id);

ALTER TABLE stock_categories ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS stock_categories_academy ON stock_categories (academy_id);

ALTER TABLE stock_products ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS stock_products_academy ON stock_products (academy_id);

ALTER TABLE stock_movements ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS stock_movements_academy ON stock_movements (academy_id);

ALTER TABLE grad_systems ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS grad_systems_academy ON grad_systems (academy_id);

ALTER TABLE grad_enrollments ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS grad_enrollments_academy ON grad_enrollments (academy_id);

ALTER TABLE grad_records ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS grad_records_academy ON grad_records (academy_id);

ALTER TABLE grad_evaluations ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS grad_evaluations_academy ON grad_evaluations (academy_id);

ALTER TABLE notices ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS notices_academy ON notices (academy_id);

ALTER TABLE events ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS events_academy ON events (academy_id);

ALTER TABLE comm_campaigns ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS comm_campaigns_academy ON comm_campaigns (academy_id);

ALTER TABLE comm_deliveries ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS comm_deliveries_academy ON comm_deliveries (academy_id);

ALTER TABLE comm_automation_runs ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS comm_automation_runs_academy ON comm_automation_runs (academy_id);

ALTER TABLE fin_plans ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_plans_academy ON fin_plans (academy_id);

ALTER TABLE fin_subscriptions ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_subscriptions_academy ON fin_subscriptions (academy_id);

ALTER TABLE fin_charges ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_charges_academy ON fin_charges (academy_id);

ALTER TABLE fin_payments ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_payments_academy ON fin_payments (academy_id);

ALTER TABLE fin_expense_recurrences ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_expense_recurrences_academy ON fin_expense_recurrences (academy_id);

ALTER TABLE fin_expenses ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_expenses_academy ON fin_expenses (academy_id);

ALTER TABLE fin_history ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS fin_history_academy ON fin_history (academy_id);

ALTER TABLE access_invites ADD COLUMN academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001';
CREATE INDEX IF NOT EXISTS access_invites_academy ON access_invites (academy_id);
