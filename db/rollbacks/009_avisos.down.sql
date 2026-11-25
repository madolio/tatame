-- Reversão da 009 (mural de avisos): apaga os avisos. Alunos, equipe, aulas, presenças, Portal e CRM ficam como estão.
DROP INDEX IF EXISTS notices_live;
DROP TABLE IF EXISTS notices;
