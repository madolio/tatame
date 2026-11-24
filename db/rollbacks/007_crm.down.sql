-- Reversão da 007 (CRM, numeração provisória): apaga TODOS os dados do CRM (interessados, interações, tarefas e etapas).
-- Alunos, equipe, aulas e presenças ficam como estão. Fazer backup antes (docs/operacao-banco.md).
DROP INDEX IF EXISTS crm_tasks_open;
DROP INDEX IF EXISTS crm_tasks_student;
DROP INDEX IF EXISTS crm_tasks_lead;
DROP INDEX IF EXISTS crm_tasks_assignee;
DROP TABLE IF EXISTS crm_tasks;
DROP INDEX IF EXISTS crm_interactions_student;
DROP INDEX IF EXISTS crm_interactions_lead;
DROP TABLE IF EXISTS crm_interactions;
DROP TRIGGER IF EXISTS crm_leads_converted_no_delete;
DROP TRIGGER IF EXISTS crm_leads_conversion_final;
DROP INDEX IF EXISTS crm_leads_referred;
DROP INDEX IF EXISTS crm_leads_email;
DROP INDEX IF EXISTS crm_leads_phone;
DROP INDEX IF EXISTS crm_leads_owner;
DROP INDEX IF EXISTS crm_leads_stage;
DROP INDEX IF EXISTS crm_leads_list;
DROP INDEX IF EXISTS crm_leads_student;
DROP TABLE IF EXISTS crm_leads;
DROP INDEX IF EXISTS crm_stages_active_name;
DROP INDEX IF EXISTS crm_stages_one_final;
DROP TABLE IF EXISTS crm_stages;
