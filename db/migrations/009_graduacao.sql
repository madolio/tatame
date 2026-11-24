-- Migração 009 (GRD-01): graduação e evolução técnica configurável por modalidade. NUMERAÇÃO PROVISÓRIA: a base principal
-- (a5dd82f) ainda não foi integrada; na integração, este arquivo pode ganhar outro número. O conteúdo não depende de ser a
-- última migração.
--
-- Convive com a graduação de jiu-jitsu que já existe (students.belt/degrees, promotions, rules): nada daquilo muda aqui.
-- Esta migração não cria dados: nenhum sistema, faixa, trajetória, presença, aluno ou acesso.
--
-- Sistema (grad_systems) = sequência de faixas/níveis de uma modalidade, configurada pela academia. Faixa (grad_levels) tem
-- ordem (position), quantidade de graus e cor. Trajetória (grad_enrollments) = graduação vigente de um aluno em um sistema.
-- Registro (grad_records) = cada mudança da graduação vigente: inicial, promoção ou correção. Registro não se altera nem se
-- apaga (gatilhos); erro se corrige com um registro de correção que aponta para o original. A graduação vigente muda no
-- MESMO batch do registro, condicionada à versão lida (duas promoções ao mesmo tempo: só uma grava).
-- Avaliação (grad_evaluations) não promove ninguém: a promoção é sempre uma ação explícita.
--
-- Textos livres (observações, justificativas) só podem ser trocados por '[anonimizado]' (cópia anonimizada de staging).

CREATE TABLE grad_systems (
  id TEXT PRIMARY KEY,
  modality TEXT NOT NULL CHECK (length(trim(modality)) BETWEEN 2 AND 40),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 500),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX grad_systems_name ON grad_systems (modality COLLATE NOCASE, name COLLATE NOCASE);

-- Faixa ou nível. position = ordem de progressão (1 = primeira); única no sistema. degrees = graus da faixa (0 = sem graus).
-- color/color2 = identificação visual (#rrggbb; color2 para faixa de duas cores). A API usa 1..60; a folga até 200 é só a
-- troca de ordem em duas fases dentro do mesmo batch.
CREATE TABLE grad_levels (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 40),
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 200),
  degrees INTEGER NOT NULL DEFAULT 0 CHECK (degrees BETWEEN 0 AND 10),
  color TEXT NOT NULL DEFAULT '#e8e6e1' CHECK (length(color) = 7 AND color GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'),
  color2 TEXT CHECK (color2 IS NULL OR (length(color2) = 7 AND color2 GLOB '#[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX grad_levels_name ON grad_levels (system_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX grad_levels_position ON grad_levels (system_id, position);

-- Critérios de avaliação do sistema (Técnica, Defesa, Disciplina...). Cada sistema tem os seus; nenhum é obrigatório.
CREATE TABLE grad_criteria (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 300),
  position INTEGER NOT NULL DEFAULT 1 CHECK (position BETWEEN 1 AND 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX grad_criteria_name ON grad_criteria (system_id, name COLLATE NOCASE);

-- Trajetória: a graduação vigente do aluno em um sistema (uma por aluno e sistema). record_id = registro que a definiu;
-- version sobe a cada mudança (a promoção só grava se a versão ainda é a lida). notes = observações técnicas da equipe.
CREATE TABLE grad_enrollments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE RESTRICT,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  level_id TEXT NOT NULL REFERENCES grad_levels (id) ON DELETE RESTRICT,
  degree INTEGER NOT NULL DEFAULT 0 CHECK (degree BETWEEN 0 AND 10),
  since TEXT NOT NULL CHECK (since GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  record_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  notes TEXT CHECK (notes IS NULL OR length(notes) BETWEEN 1 AND 2000),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX grad_enrollments_student ON grad_enrollments (student_id, system_id);
CREATE INDEX grad_enrollments_level ON grad_enrollments (system_id, level_id);

-- Registro de graduação. kind: inicial (entrada na trajetória), promocao (fluxo normal: só para cima) ou correcao
-- (administrativa, aponta para o registro corrigido). from_* / to_* guardam a faixa como era NO REGISTRO (nome e ordem):
-- renomear ou reordenar faixas depois não reescreve o histórico. skipped = a promoção pulou etapas (justificativa
-- obrigatória). prev_id = registro vigente antes deste. request_id = chave de idempotência enviada pela tela.
CREATE TABLE grad_records (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES grad_enrollments (id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE RESTRICT,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('inicial', 'promocao', 'correcao')),
  from_level_id TEXT REFERENCES grad_levels (id) ON DELETE RESTRICT,
  from_degree INTEGER CHECK (from_degree IS NULL OR from_degree BETWEEN 0 AND 10),
  from_label TEXT CHECK (from_label IS NULL OR length(from_label) BETWEEN 1 AND 40),
  from_position INTEGER,
  to_level_id TEXT NOT NULL REFERENCES grad_levels (id) ON DELETE RESTRICT,
  to_degree INTEGER NOT NULL CHECK (to_degree BETWEEN 0 AND 10),
  to_label TEXT NOT NULL CHECK (length(to_label) BETWEEN 1 AND 40),
  to_position INTEGER NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
  justification TEXT CHECK (justification IS NULL OR length(trim(justification)) BETWEEN 1 AND 500),
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  effective_date TEXT NOT NULL CHECK (effective_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  prev_id TEXT REFERENCES grad_records (id) ON DELETE RESTRICT,
  corrects_id TEXT REFERENCES grad_records (id) ON DELETE RESTRICT,
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((from_level_id IS NULL) = (from_degree IS NULL) AND (from_level_id IS NULL) = (from_position IS NULL) AND (from_level_id IS NULL) = (from_label IS NULL)),
  CHECK (kind <> 'inicial' OR (from_level_id IS NULL AND prev_id IS NULL)),
  CHECK (kind <> 'promocao' OR (from_level_id IS NOT NULL AND prev_id IS NOT NULL)),
  CHECK ((kind = 'correcao') = (corrects_id IS NOT NULL)),
  CHECK (kind = 'promocao' OR skipped = 0),
  CHECK (skipped = 0 OR justification IS NOT NULL),
  CHECK (kind <> 'correcao' OR justification IS NOT NULL),
  -- Sem regressão no fluxo normal: a promoção sempre sobe (ordem da faixa, depois o grau, como eram no registro).
  CHECK (kind <> 'promocao' OR to_position > from_position OR (to_position = from_position AND to_degree > from_degree))
);
CREATE UNIQUE INDEX grad_records_request ON grad_records (request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX grad_records_corrects ON grad_records (corrects_id) WHERE corrects_id IS NOT NULL;
CREATE INDEX grad_records_enrollment ON grad_records (enrollment_id, created_at);
CREATE INDEX grad_records_student ON grad_records (student_id, effective_date);
CREATE INDEX grad_records_date ON grad_records (effective_date);

-- Avaliação técnica. status: agendada (data prevista), realizada (com resultado), cancelada (agendada que não aconteceu) ou
-- anulada (realizada, invalidada pelo administrador com motivo). Nada se apaga. level_id/degree = graduação do aluno quando a
-- avaliação foi registrada. criteria_count = quantos critérios foram avaliados (as notas entram no mesmo batch).
CREATE TABLE grad_evaluations (
  id TEXT PRIMARY KEY,
  enrollment_id TEXT NOT NULL REFERENCES grad_enrollments (id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE RESTRICT,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('agendada', 'realizada', 'cancelada', 'anulada')),
  scheduled_for TEXT CHECK (scheduled_for IS NULL OR scheduled_for GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  date TEXT CHECK (date IS NULL OR date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  evaluator_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  level_id TEXT REFERENCES grad_levels (id) ON DELETE RESTRICT,
  degree INTEGER CHECK (degree IS NULL OR degree BETWEEN 0 AND 10),
  level_label TEXT CHECK (level_label IS NULL OR length(level_label) BETWEEN 1 AND 40),
  result TEXT CHECK (result IS NULL OR result IN ('aprovado', 'em_desenvolvimento', 'reprovado', 'inconclusiva')),
  notes TEXT CHECK (notes IS NULL OR length(trim(notes)) BETWEEN 1 AND 2000),
  next_steps TEXT CHECK (next_steps IS NULL OR length(trim(next_steps)) BETWEEN 1 AND 1000),
  criteria_count INTEGER NOT NULL DEFAULT 0 CHECK (criteria_count BETWEEN 0 AND 60),
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(trim(cancel_reason)) BETWEEN 1 AND 300),
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  recorded_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  recorded_at TEXT,
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancelled_at TEXT,
  CHECK ((status IN ('realizada', 'anulada')) = (result IS NOT NULL)),
  CHECK (result IS NULL OR (date IS NOT NULL AND level_id IS NOT NULL AND degree IS NOT NULL AND level_label IS NOT NULL AND recorded_at IS NOT NULL)),
  CHECK (status <> 'agendada' OR (scheduled_for IS NOT NULL AND date IS NULL)),
  CHECK ((status IN ('cancelada', 'anulada')) = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL)),
  CHECK (status = 'realizada' OR status = 'anulada' OR criteria_count = 0)
);
CREATE UNIQUE INDEX grad_evaluations_request ON grad_evaluations (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX grad_evaluations_enrollment ON grad_evaluations (enrollment_id, date);
CREATE INDEX grad_evaluations_status ON grad_evaluations (status, scheduled_for);
CREATE INDEX grad_evaluations_date ON grad_evaluations (date) WHERE date IS NOT NULL;

-- Nota de cada critério avaliado (1 a 5, opcional) e comentário. criterion_name = nome do critério na avaliação.
CREATE TABLE grad_evaluation_scores (
  evaluation_id TEXT NOT NULL REFERENCES grad_evaluations (id) ON DELETE RESTRICT,
  criterion_id TEXT NOT NULL REFERENCES grad_criteria (id) ON DELETE RESTRICT,
  criterion_name TEXT NOT NULL CHECK (length(criterion_name) BETWEEN 2 AND 60),
  score INTEGER CHECK (score IS NULL OR score BETWEEN 1 AND 5),
  comment TEXT CHECK (comment IS NULL OR length(trim(comment)) BETWEEN 1 AND 300),
  PRIMARY KEY (evaluation_id, criterion_id),
  CHECK (score IS NOT NULL OR comment IS NOT NULL)
);

-- ---------- integridade ----------
-- Faixa da trajetória e dos registros é do mesmo sistema, e o grau cabe na faixa.
CREATE TRIGGER grad_enrollments_level_ok BEFORE INSERT ON grad_enrollments
WHEN NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.degree)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
CREATE TRIGGER grad_enrollments_level_ok_upd BEFORE UPDATE OF level_id, degree, system_id, student_id ON grad_enrollments
WHEN NEW.system_id IS NOT OLD.system_id OR NEW.student_id IS NOT OLD.student_id
  OR NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.degree)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
CREATE TRIGGER grad_records_level_ok BEFORE INSERT ON grad_records
WHEN NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.to_level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.to_degree)
  OR (NEW.from_level_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.from_level_id AND l.system_id = NEW.system_id))
  OR NOT EXISTS (SELECT 1 FROM grad_enrollments e WHERE e.id = NEW.enrollment_id AND e.student_id = NEW.student_id AND e.system_id = NEW.system_id)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
-- Diminuir os graus de uma faixa não pode deixar aluno com grau que não existe mais.
CREATE TRIGGER grad_levels_degrees_in_use BEFORE UPDATE OF degrees ON grad_levels
WHEN NEW.degrees < OLD.degrees AND EXISTS (SELECT 1 FROM grad_enrollments e WHERE e.level_id = NEW.id AND e.degree > NEW.degrees)
BEGIN SELECT RAISE(ABORT, 'graduacao_grau_em_uso'); END;
CREATE TRIGGER grad_levels_system_fixed BEFORE UPDATE OF system_id ON grad_levels
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;

-- ---------- histórico preservado ----------
-- Registro de graduação: os fatos não mudam e nada se apaga. Observação e justificativa só podem virar '[anonimizado]'.
CREATE TRIGGER grad_records_immutable BEFORE UPDATE ON grad_records
WHEN NEW.id IS NOT OLD.id OR NEW.enrollment_id IS NOT OLD.enrollment_id OR NEW.student_id IS NOT OLD.student_id OR NEW.system_id IS NOT OLD.system_id
  OR NEW.kind IS NOT OLD.kind OR NEW.from_level_id IS NOT OLD.from_level_id OR NEW.from_degree IS NOT OLD.from_degree OR NEW.from_label IS NOT OLD.from_label
  OR NEW.from_position IS NOT OLD.from_position OR NEW.to_level_id IS NOT OLD.to_level_id OR NEW.to_degree IS NOT OLD.to_degree OR NEW.to_label IS NOT OLD.to_label
  OR NEW.to_position IS NOT OLD.to_position OR NEW.skipped IS NOT OLD.skipped OR NEW.effective_date IS NOT OLD.effective_date OR NEW.prev_id IS NOT OLD.prev_id
  OR NEW.corrects_id IS NOT OLD.corrects_id OR NEW.request_id IS NOT OLD.request_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.created_at IS NOT OLD.created_at
  OR (NEW.note IS NOT OLD.note AND NEW.note IS NOT '[anonimizado]') OR (NEW.justification IS NOT OLD.justification AND NEW.justification IS NOT '[anonimizado]')
BEGIN SELECT RAISE(ABORT, 'registro_graduacao_imutavel'); END;
CREATE TRIGGER grad_records_no_delete BEFORE DELETE ON grad_records
BEGIN SELECT RAISE(ABORT, 'registro_graduacao_imutavel'); END;

-- Avaliação: enquanto agendada, pode ser registrada (realizada) ou cancelada. Depois disso os fatos não mudam; a única
-- transição é realizada -> anulada (com motivo). Textos só podem virar '[anonimizado]'. Nada se apaga.
-- Cancelamento/anulação: quem (cancelled_by) e quando (cancelled_at) são fatos e só se gravam na transição; o motivo só
-- troca por '[anonimizado]' quando já existe (anonimizar o motivo não abre os outros dois campos nem cria motivo novo).
CREATE TRIGGER grad_evaluations_immutable BEFORE UPDATE ON grad_evaluations
WHEN OLD.status <> 'agendada' AND (
  NEW.id IS NOT OLD.id OR NEW.enrollment_id IS NOT OLD.enrollment_id OR NEW.student_id IS NOT OLD.student_id OR NEW.system_id IS NOT OLD.system_id
  OR NEW.scheduled_for IS NOT OLD.scheduled_for OR NEW.date IS NOT OLD.date OR NEW.evaluator_id IS NOT OLD.evaluator_id OR NEW.level_id IS NOT OLD.level_id
  OR NEW.degree IS NOT OLD.degree OR NEW.level_label IS NOT OLD.level_label OR NEW.result IS NOT OLD.result OR NEW.criteria_count IS NOT OLD.criteria_count
  OR NEW.request_id IS NOT OLD.request_id OR NEW.created_by IS NOT OLD.created_by OR NEW.created_at IS NOT OLD.created_at
  OR NEW.recorded_by IS NOT OLD.recorded_by OR NEW.recorded_at IS NOT OLD.recorded_at
  OR (NEW.notes IS NOT OLD.notes AND NEW.notes IS NOT '[anonimizado]') OR (NEW.next_steps IS NOT OLD.next_steps AND NEW.next_steps IS NOT '[anonimizado]')
  OR (NEW.status IS NOT OLD.status AND NOT (OLD.status = 'realizada' AND NEW.status = 'anulada'))
  OR (NOT (OLD.status = 'realizada' AND NEW.status = 'anulada') AND (NEW.cancelled_by IS NOT OLD.cancelled_by OR NEW.cancelled_at IS NOT OLD.cancelled_at
      OR (NEW.cancel_reason IS NOT OLD.cancel_reason AND (NEW.cancel_reason IS NOT '[anonimizado]' OR OLD.cancel_reason IS NULL)))))
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
CREATE TRIGGER grad_evaluations_no_delete BEFORE DELETE ON grad_evaluations
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
-- Notas: entram só numa avaliação realizada e até o número de critérios declarado nela; depois não mudam nem se apagam.
CREATE TRIGGER grad_scores_insert_ok BEFORE INSERT ON grad_evaluation_scores
WHEN NOT EXISTS (SELECT 1 FROM grad_evaluations v WHERE v.id = NEW.evaluation_id AND v.status = 'realizada'
    AND v.criteria_count > (SELECT count(*) FROM grad_evaluation_scores s WHERE s.evaluation_id = NEW.evaluation_id))
  OR NOT EXISTS (SELECT 1 FROM grad_criteria c JOIN grad_evaluations v ON v.system_id = c.system_id WHERE c.id = NEW.criterion_id AND v.id = NEW.evaluation_id)
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
CREATE TRIGGER grad_scores_immutable BEFORE UPDATE ON grad_evaluation_scores
WHEN NEW.evaluation_id IS NOT OLD.evaluation_id OR NEW.criterion_id IS NOT OLD.criterion_id OR NEW.criterion_name IS NOT OLD.criterion_name OR NEW.score IS NOT OLD.score
  OR (NEW.comment IS NOT OLD.comment AND NEW.comment IS NOT '[anonimizado]')
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
CREATE TRIGGER grad_scores_no_delete BEFORE DELETE ON grad_evaluation_scores
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
