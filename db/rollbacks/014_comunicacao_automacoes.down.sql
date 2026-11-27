-- Reversão da migração 014 (central de comunicação e automações).
DROP TABLE IF EXISTS comm_automation_runs;
DROP TABLE IF EXISTS comm_deliveries;
DROP TABLE IF EXISTS comm_campaigns;
DROP TABLE IF EXISTS comm_automations;
DROP TABLE IF EXISTS comm_providers;
