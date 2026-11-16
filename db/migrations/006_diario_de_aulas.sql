-- Migração 006: Diário de Aulas. O professor registra o que foi trabalhado numa aula GRAVADA (lessons) e pode publicar para os alunos.
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS não é idempotente.
-- Ordem de publicação: pode ser aplicada ANTES do Worker que usa o diário; o Worker atual não conhece estas tabelas e as ignora.
-- Reversão: db/rollbacks/006_diario_de_aulas.down.sql (apaga os registros do diário; aulas, presenças e técnicas não são tocadas).
--
-- Quem vê: não existe matrícula em turma. A única ligação aluno↔aula é a presença (attendance). Por isso o registro PUBLICADO só
-- aparece no Portal para quem tem presença registrada naquela aula (regra no Worker). Rascunho nunca sai da equipe.
-- Tudo aqui é texto escrito PARA os alunos. As observações internas continuam em lessons.notes, que o Portal nunca lê.
CREATE TABLE lesson_journal (
  lesson_id TEXT PRIMARY KEY REFERENCES lessons (id) ON DELETE CASCADE,
  content TEXT NOT NULL CHECK (length(trim(content)) BETWEEN 3 AND 4000),
  objective TEXT CHECK (objective IS NULL OR length(objective) <= 600),
  guidance TEXT CHECK (guidance IS NULL OR length(guidance) <= 2000),
  movements TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(movements) AND json_type(movements) = 'array' AND json_array_length(movements) <= 20),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  published_at TEXT,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (published = 0 OR published_at IS NOT NULL)
);
CREATE INDEX lesson_journal_published ON lesson_journal (published, lesson_id);

-- Técnicas do catálogo citadas no diário (separadas de lesson_techniques: o diário não mexe nas métricas da chamada).
CREATE TABLE lesson_journal_techniques (
  lesson_id TEXT NOT NULL REFERENCES lesson_journal (lesson_id) ON DELETE CASCADE,
  technique_id INTEGER NOT NULL REFERENCES techniques (id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, technique_id)
);
