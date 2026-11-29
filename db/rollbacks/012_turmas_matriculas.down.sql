-- Reversão da migração 012 (gestão de turmas e matrículas).
-- Remove apenas a tabela class_enrollments e a coluna classes.max_capacity; turmas, aulas, presenças e alunos permanecem intactos.
DROP TABLE IF EXISTS class_enrollments;
ALTER TABLE classes DROP COLUMN max_capacity;
