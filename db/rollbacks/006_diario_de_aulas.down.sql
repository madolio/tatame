-- Reversão da 006 (Diário de Aulas): apaga os registros do diário. Aulas, presenças e técnicas ficam como estão.
DROP TABLE IF EXISTS lesson_journal_techniques;
DROP INDEX IF EXISTS lesson_journal_published;
DROP TABLE IF EXISTS lesson_journal;
