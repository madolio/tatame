-- Reversão da migração 016 (remove apenas access_invites e seus índices).
DROP INDEX IF EXISTS access_invites_status;
DROP INDEX IF EXISTS access_invites_student;
DROP INDEX IF EXISTS access_invites_email;
DROP TABLE IF EXISTS access_invites;
