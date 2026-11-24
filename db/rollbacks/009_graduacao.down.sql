-- Rollback da 009 (GRD-01, numeração provisória). APAGA sistemas de graduação, faixas, critérios, trajetórias, registros de
-- graduação e avaliações: só com backup e por decisão explícita. A graduação de jiu-jitsu de antes (students.belt,
-- promotions, rules) não é tocada. Ordem: gatilhos, índices e tabelas dependentes primeiro.
DROP TRIGGER IF EXISTS grad_scores_no_delete;
DROP TRIGGER IF EXISTS grad_scores_immutable;
DROP TRIGGER IF EXISTS grad_scores_insert_ok;
DROP TRIGGER IF EXISTS grad_evaluations_no_delete;
DROP TRIGGER IF EXISTS grad_evaluations_immutable;
DROP TRIGGER IF EXISTS grad_records_no_delete;
DROP TRIGGER IF EXISTS grad_records_immutable;
DROP TRIGGER IF EXISTS grad_levels_system_fixed;
DROP TRIGGER IF EXISTS grad_levels_degrees_in_use;
DROP TRIGGER IF EXISTS grad_records_level_ok;
DROP TRIGGER IF EXISTS grad_enrollments_level_ok_upd;
DROP TRIGGER IF EXISTS grad_enrollments_level_ok;
DROP TABLE IF EXISTS grad_evaluation_scores;
DROP INDEX IF EXISTS grad_evaluations_date;
DROP INDEX IF EXISTS grad_evaluations_status;
DROP INDEX IF EXISTS grad_evaluations_enrollment;
DROP INDEX IF EXISTS grad_evaluations_request;
DROP TABLE IF EXISTS grad_evaluations;
DROP INDEX IF EXISTS grad_records_date;
DROP INDEX IF EXISTS grad_records_student;
DROP INDEX IF EXISTS grad_records_enrollment;
DROP INDEX IF EXISTS grad_records_corrects;
DROP INDEX IF EXISTS grad_records_request;
DROP TABLE IF EXISTS grad_records;
DROP INDEX IF EXISTS grad_enrollments_level;
DROP INDEX IF EXISTS grad_enrollments_student;
DROP TABLE IF EXISTS grad_enrollments;
DROP INDEX IF EXISTS grad_criteria_name;
DROP TABLE IF EXISTS grad_criteria;
DROP INDEX IF EXISTS grad_levels_position;
DROP INDEX IF EXISTS grad_levels_name;
DROP TABLE IF EXISTS grad_levels;
DROP INDEX IF EXISTS grad_systems_name;
DROP TABLE IF EXISTS grad_systems;
