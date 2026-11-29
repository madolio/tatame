-- Reversão da migração 017 (remove apenas academies, academy_settings e as colunas/índices academy_id criados pela 017).

DROP INDEX IF EXISTS access_invites_academy;
ALTER TABLE access_invites DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_history_academy;
ALTER TABLE fin_history DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_expenses_academy;
ALTER TABLE fin_expenses DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_expense_recurrences_academy;
ALTER TABLE fin_expense_recurrences DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_payments_academy;
ALTER TABLE fin_payments DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_charges_academy;
ALTER TABLE fin_charges DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_subscriptions_academy;
ALTER TABLE fin_subscriptions DROP COLUMN academy_id;

DROP INDEX IF EXISTS fin_plans_academy;
ALTER TABLE fin_plans DROP COLUMN academy_id;

DROP INDEX IF EXISTS comm_automation_runs_academy;
ALTER TABLE comm_automation_runs DROP COLUMN academy_id;

DROP INDEX IF EXISTS comm_deliveries_academy;
ALTER TABLE comm_deliveries DROP COLUMN academy_id;

DROP INDEX IF EXISTS comm_campaigns_academy;
ALTER TABLE comm_campaigns DROP COLUMN academy_id;

DROP INDEX IF EXISTS events_academy;
ALTER TABLE events DROP COLUMN academy_id;

DROP INDEX IF EXISTS notices_academy;
ALTER TABLE notices DROP COLUMN academy_id;

DROP INDEX IF EXISTS grad_evaluations_academy;
ALTER TABLE grad_evaluations DROP COLUMN academy_id;

DROP INDEX IF EXISTS grad_records_academy;
ALTER TABLE grad_records DROP COLUMN academy_id;

DROP INDEX IF EXISTS grad_enrollments_academy;
ALTER TABLE grad_enrollments DROP COLUMN academy_id;

DROP INDEX IF EXISTS grad_systems_academy;
ALTER TABLE grad_systems DROP COLUMN academy_id;

DROP INDEX IF EXISTS stock_movements_academy;
ALTER TABLE stock_movements DROP COLUMN academy_id;

DROP INDEX IF EXISTS stock_products_academy;
ALTER TABLE stock_products DROP COLUMN academy_id;

DROP INDEX IF EXISTS stock_categories_academy;
ALTER TABLE stock_categories DROP COLUMN academy_id;

DROP INDEX IF EXISTS crm_tasks_academy;
ALTER TABLE crm_tasks DROP COLUMN academy_id;

DROP INDEX IF EXISTS crm_interactions_academy;
ALTER TABLE crm_interactions DROP COLUMN academy_id;

DROP INDEX IF EXISTS crm_leads_academy;
ALTER TABLE crm_leads DROP COLUMN academy_id;

DROP INDEX IF EXISTS checkin_requests_academy;
ALTER TABLE checkin_requests DROP COLUMN academy_id;

DROP INDEX IF EXISTS portal_accounts_academy;
ALTER TABLE portal_accounts DROP COLUMN academy_id;

DROP INDEX IF EXISTS agenda_exceptions_academy;
ALTER TABLE agenda_exceptions DROP COLUMN academy_id;

DROP INDEX IF EXISTS lessons_academy;
ALTER TABLE lessons DROP COLUMN academy_id;

DROP INDEX IF EXISTS classes_academy;
ALTER TABLE classes DROP COLUMN academy_id;

DROP INDEX IF EXISTS students_academy;
ALTER TABLE students DROP COLUMN academy_id;

DROP INDEX IF EXISTS audit_log_academy;
ALTER TABLE audit_log DROP COLUMN academy_id;

DROP INDEX IF EXISTS staff_academy;
ALTER TABLE staff DROP COLUMN academy_id;

DROP TABLE IF EXISTS academy_settings;
DROP INDEX IF EXISTS academies_status;
DROP TABLE IF EXISTS academies;
