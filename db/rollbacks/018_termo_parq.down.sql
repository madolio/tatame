-- Reversão da migração 018 (remove apenas terms_acceptances, seus índices e o gatilho).
DROP TRIGGER IF EXISTS terms_acceptances_imutavel;
DROP INDEX IF EXISTS terms_acceptances_account;
DROP INDEX IF EXISTS terms_acceptances_student;
DROP TABLE IF EXISTS terms_acceptances;
