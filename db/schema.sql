-- =====================================================================
-- TATAME — gestão de academia de jiu-jitsu (Cloudflare D1 / SQLite)
-- Pode rodar de novo sem apagar dados (CREATE ... IF NOT EXISTS / INSERT OR IGNORE).
-- =====================================================================
-- (D1 já aplica chaves estrangeiras; o teste local liga PRAGMA foreign_keys no emulador)

-- ---------- Equipe e autenticação ----------
CREATE TABLE IF NOT EXISTS staff (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'professor' CHECK (role IN ('admin', 'professor')),
  belt TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);

-- migração 003: nenhuma atualização pode deixar o banco sem administrador ativo (segunda camada do V8).
CREATE TRIGGER IF NOT EXISTS staff_keep_active_admin BEFORE UPDATE OF role, active ON staff
FOR EACH ROW
WHEN OLD.role = 'admin' AND OLD.active = 1 AND NOT (NEW.role = 'admin' AND NEW.active = 1)
  AND NOT EXISTS (SELECT 1 FROM staff WHERE role = 'admin' AND active = 1 AND id <> OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'ultimo_admin_ativo');
END;

CREATE TRIGGER IF NOT EXISTS staff_keep_active_admin_on_delete BEFORE DELETE ON staff
FOR EACH ROW
WHEN OLD.role = 'admin' AND OLD.active = 1
  AND NOT EXISTS (SELECT 1 FROM staff WHERE role = 'admin' AND active = 1 AND id <> OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'ultimo_admin_ativo');
END;

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS auth_sessions_staff ON auth_sessions (staff_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS login_attempts_key ON login_attempts (key, at);

-- ---------- Recuperação de senha e eventos de segurança (migração 001) ----------
-- Um código pendente por pessoa. Guarda apenas o hash (SHA-256) do código, nunca o código.
CREATE TABLE IF NOT EXISTS password_resets (
  staff_id TEXT PRIMARY KEY REFERENCES staff (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Eventos relevantes de segurança. Nunca recebe senha nem código.
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  event TEXT NOT NULL,
  staff_id TEXT,
  detail TEXT,
  -- migração 003: auditoria estruturada (anuláveis; registros antigos ficam NULL)
  actor_id TEXT,
  target_type TEXT CHECK (target_type IS NULL OR target_type IN ('staff', 'student', 'lesson', 'promotion', 'class', 'technique', 'rules', 'settings', 'export')),
  target_id TEXT,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('ok', 'denied', 'limit')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log (at);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- ---------- Alunos ----------
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  nickname TEXT,
  birth_date TEXT,                                  -- AAAA-MM-DD
  sex TEXT CHECK (sex IN ('m', 'f', 'x')),
  phone TEXT,
  email TEXT,
  start_date TEXT NOT NULL,                         -- início na academia
  prior_months INTEGER NOT NULL DEFAULT 0 CHECK (prior_months BETWEEN 0 AND 600),  -- experiência antes da academia
  belt TEXT NOT NULL DEFAULT 'branca' CHECK (belt IN ('branca','cinza','amarela','laranja','verde','azul','roxa','marrom','preta')),
  degrees INTEGER NOT NULL DEFAULT 0 CHECK (degrees BETWEEN 0 AND 6),
  belt_since TEXT NOT NULL,                          -- data em que recebeu a faixa atual
  degree_since TEXT NOT NULL,                        -- data do último grau (ou da faixa)
  imported_classes_belt INTEGER NOT NULL DEFAULT 0 CHECK (imported_classes_belt BETWEEN 0 AND 5000),     -- aulas na faixa atual feitas antes do sistema
  imported_classes_degree INTEGER NOT NULL DEFAULT 0 CHECK (imported_classes_degree BETWEEN 0 AND 5000), -- aulas desde o último grau feitas antes do sistema
  weight_kg REAL CHECK (weight_kg IS NULL OR weight_kg BETWEEN 10 AND 250),
  status TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'trancado', 'inativo')),
  goals TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX IF NOT EXISTS students_status ON students (status, name);

-- ---------- Horários (turmas fixas) ----------
CREATE TABLE IF NOT EXISTS classes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),     -- 0 = domingo
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  level TEXT NOT NULL DEFAULT 'todos' CHECK (level IN ('todos', 'iniciante', 'intermediario', 'avancado', 'kids', 'competicao')),
  modality TEXT NOT NULL DEFAULT 'gi' CHECK (modality IN ('gi', 'nogi', 'livre')),
  instructor_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  max_capacity INTEGER CHECK (max_capacity IS NULL OR max_capacity BETWEEN 1 AND 500),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (end_time > start_time)
);

-- ---------- Aulas dadas, presença e técnicas passadas ----------
CREATE TABLE IF NOT EXISTS lessons (
  id TEXT PRIMARY KEY,
  class_id TEXT REFERENCES classes (id) ON DELETE SET NULL,
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  modality TEXT NOT NULL DEFAULT 'gi' CHECK (modality IN ('gi', 'nogi', 'livre')),
  title TEXT,
  notes TEXT,
  instructor_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  roll_called INTEGER CHECK (roll_called IN (0, 1)), -- 1 chamada feita, 0 sem chamada, NULL desconhecido (migração 002)
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (end_time > start_time)
);
CREATE INDEX IF NOT EXISTS lessons_date ON lessons (date DESC, start_time);
CREATE UNIQUE INDEX IF NOT EXISTS lessons_class_date ON lessons (class_id, date) WHERE class_id IS NOT NULL;

-- ---------- Agenda: cancelamento, feriado e reposição (migração 004) ----------
CREATE TABLE IF NOT EXISTS agenda_exceptions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('cancel', 'holiday')),
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  class_id TEXT REFERENCES classes (id) ON DELETE CASCADE,
  lesson_id TEXT REFERENCES lessons (id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 200),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  restored_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  restored_at TEXT,
  makeup_lesson_id TEXT REFERENCES lessons (id) ON DELETE SET NULL,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (kind = 'cancel' OR (class_id IS NULL AND lesson_id IS NULL)),
  CHECK (kind = 'holiday' OR class_id IS NOT NULL OR lesson_id IS NOT NULL)
);
-- No máximo uma exceção ativa por alvo: a mesma aula (ou turma+dia, ou o dia inteiro) não é cancelada duas vezes, nem em requisições simultâneas.
CREATE UNIQUE INDEX IF NOT EXISTS agenda_exc_active_lesson ON agenda_exceptions (lesson_id) WHERE restored_at IS NULL AND lesson_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agenda_exc_active_class_day ON agenda_exceptions (class_id, date) WHERE restored_at IS NULL AND lesson_id IS NULL AND class_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agenda_exc_active_holiday ON agenda_exceptions (date) WHERE restored_at IS NULL AND kind = 'holiday';
CREATE INDEX IF NOT EXISTS agenda_exc_date ON agenda_exceptions (date);

-- Proteção atômica contra o mesmo professor em duas aulas sobrepostas (corrida entre duas requisições: a checagem do Worker
-- é só a mensagem amigável; esta trava é a garantia). Aula cancelada não ocupa o professor. Edição só é checada quando data, horário
-- ou professor mudam (conflito antigo não impede corrigir a chamada).
-- "Hoje" é o dia de Brasília (UTC-3 fixo, sem horário de verão desde 2019), igual ao Worker (America/Sao_Paulo): date('now') sozinho é UTC e,
-- entre 21h e 24h em Brasília, já é o dia seguinte, o que deixaria a aula de amanhã sem a trava. Se o horário de verão voltar, mudar o deslocamento aqui e no Worker.
CREATE TRIGGER IF NOT EXISTS lessons_no_instructor_overlap_ins BEFORE INSERT ON lessons
WHEN NEW.instructor_id IS NOT NULL AND NEW.date > date('now', '-3 hours') AND EXISTS (
  SELECT 1 FROM lessons o WHERE o.instructor_id = NEW.instructor_id AND o.date = NEW.date AND o.id <> NEW.id
    AND o.start_time < NEW.end_time AND o.end_time > NEW.start_time
    AND NOT EXISTS (SELECT 1 FROM agenda_exceptions x WHERE x.lesson_id = o.id AND x.restored_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'conflito_professor'); END;

CREATE TRIGGER IF NOT EXISTS lessons_no_instructor_overlap_upd BEFORE UPDATE OF instructor_id, date, start_time, end_time ON lessons
WHEN NEW.instructor_id IS NOT NULL AND NEW.date > date('now', '-3 hours')
  AND (OLD.instructor_id IS NOT NEW.instructor_id OR OLD.date <> NEW.date OR OLD.start_time <> NEW.start_time OR OLD.end_time <> NEW.end_time)
  AND EXISTS (
  SELECT 1 FROM lessons o WHERE o.instructor_id = NEW.instructor_id AND o.date = NEW.date AND o.id <> NEW.id
    AND o.start_time < NEW.end_time AND o.end_time > NEW.start_time
    AND NOT EXISTS (SELECT 1 FROM agenda_exceptions x WHERE x.lesson_id = o.id AND x.restored_at IS NULL))
BEGIN SELECT RAISE(ABORT, 'conflito_professor'); END;

-- Restaurar uma aula cancelada a coloca de volta na escala do professor: também não pode sobrepor outra aula dele.
CREATE TRIGGER IF NOT EXISTS agenda_exc_restore_no_overlap BEFORE UPDATE OF restored_at ON agenda_exceptions
WHEN OLD.restored_at IS NULL AND NEW.restored_at IS NOT NULL AND NEW.lesson_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM lessons n JOIN lessons o ON o.instructor_id = n.instructor_id AND o.date = n.date AND o.id <> n.id
    AND o.start_time < n.end_time AND o.end_time > n.start_time
  WHERE n.id = NEW.lesson_id AND n.instructor_id IS NOT NULL AND n.date > date('now', '-3 hours')
    AND NOT EXISTS (SELECT 1 FROM agenda_exceptions x WHERE x.lesson_id = o.id AND x.restored_at IS NULL AND x.id <> NEW.id))
BEGIN SELECT RAISE(ABORT, 'conflito_professor'); END;

CREATE TABLE IF NOT EXISTS attendance (
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, student_id)
);
CREATE INDEX IF NOT EXISTS attendance_student ON attendance (student_id);

CREATE TABLE IF NOT EXISTS techniques (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  category TEXT NOT NULL CHECK (category IN ('Fundamentos','Quedas','Guarda','Raspagens','Passagens','Controle','Costas','Finalizações','Defesas e saídas')),
  min_belt TEXT NOT NULL DEFAULT 'branca' CHECK (min_belt IN ('branca','azul','roxa','marrom','preta')),
  difficulty INTEGER NOT NULL DEFAULT 2 CHECK (difficulty BETWEEN 1 AND 5),
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS lesson_techniques (
  lesson_id TEXT NOT NULL REFERENCES lessons (id) ON DELETE CASCADE,
  technique_id INTEGER NOT NULL REFERENCES techniques (id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, technique_id)
);

-- Nível de aprendizado do aluno em cada técnica (0 a 5) e o histórico das avaliações.
CREATE TABLE IF NOT EXISTS skills (
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  technique_id INTEGER NOT NULL REFERENCES techniques (id) ON DELETE CASCADE,
  level INTEGER NOT NULL CHECK (level BETWEEN 0 AND 5),
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  PRIMARY KEY (student_id, technique_id)
);
CREATE TABLE IF NOT EXISTS skill_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  technique_id INTEGER NOT NULL REFERENCES techniques (id) ON DELETE CASCADE,
  level INTEGER NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS skill_history_student ON skill_history (student_id, at);

-- ---------- Graduações ----------
CREATE TABLE IF NOT EXISTS promotions (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('grau', 'faixa')),
  from_belt TEXT NOT NULL, from_degrees INTEGER NOT NULL,
  to_belt TEXT NOT NULL, to_degrees INTEGER NOT NULL,
  from_belt_since TEXT, from_degree_since TEXT,       -- para desfazer com segurança
  from_imported_belt INTEGER NOT NULL DEFAULT 0, from_imported_degree INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL,
  criteria_met INTEGER NOT NULL DEFAULT 1,           -- 0 = graduado antes de cumprir os critérios
  notes TEXT,
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS promotions_student ON promotions (student_id, date DESC);

-- Critérios de graduação por faixa (editáveis pela academia).
CREATE TABLE IF NOT EXISTS rules (
  belt TEXT PRIMARY KEY,
  degree_months REAL NOT NULL,        -- tempo mínimo entre graus
  degree_classes INTEGER NOT NULL,    -- aulas mínimas desde o último grau
  belt_months REAL,                   -- tempo mínimo na faixa para a próxima (null = não se aplica)
  belt_classes INTEGER,               -- aulas mínimas na faixa
  curriculum_pct INTEGER,             -- % do currículo da faixa com nível >= 3
  next_min_age INTEGER                -- idade mínima para a próxima faixa
);

-- Padrões: tempos mínimos de faixa (azul 2 anos, roxa 1,5, marrom 1) e idades mínimas
-- (azul/roxa 16, marrom 18, preta 19; amarela 7, laranja 10, verde 13) seguem o Sistema Geral
-- de Graduação da IBJJF (2022). Tempos entre graus e número de aulas são sugestões da academia.
INSERT OR IGNORE INTO rules VALUES
  ('branca',  3,  24, 12,  120, 70, 16),
  ('cinza',   3,  24, 12,   96, 60, 7),
  ('amarela', 3,  24, 12,   96, 60, 10),
  ('laranja', 3,  24, 12,   96, 60, 13),
  ('verde',   3,  24, 12,   96, 70, 16),
  ('azul',    6,  48, 24,  200, 70, 16),
  ('roxa',    4.5,36, 18,  150, 75, 18),
  ('marrom',  3,  24, 12,  100, 80, 19),
  ('preta',  36,   0, NULL, NULL, NULL, NULL);


-- ---------- Portal do Aluno (migração 005) ----------
-- Modelo: não existe cadastro público. A conta só nasce de um convite emitido pela equipe (portal_invites). A sessão do portal é separada da sessão da equipe.
--   kind = 'student'   conta do próprio aluno (vínculo relation = 'self')
--   kind = 'guardian'  conta de responsável, com um ou mais alunos (relation = 'guardian')
-- Só o hash do código de convite e o hash da sessão são gravados. Revogar = preencher revoked_at (a linha fica, é o histórico).
CREATE TABLE IF NOT EXISTS portal_accounts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('student', 'guardian')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  email TEXT NOT NULL COLLATE NOCASE CHECK (length(email) BETWEEN 5 AND 120 AND instr(email, '@') > 1),
  pass_hash TEXT,
  pass_salt TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  activated_at TEXT,
  last_login_at TEXT,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((pass_hash IS NULL) = (pass_salt IS NULL)),
  CHECK (activated_at IS NULL OR pass_hash IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_accounts_email ON portal_accounts (email);

CREATE TABLE IF NOT EXISTS portal_links (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  relation TEXT NOT NULL CHECK (relation IN ('self', 'guardian')),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  revoked_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  revoked_at TEXT
);
-- No máximo um vínculo ativo por par; um aluno tem no máximo uma conta própria ativa; uma conta de aluno vale para um único aluno.
CREATE UNIQUE INDEX IF NOT EXISTS portal_links_active_pair ON portal_links (account_id, student_id) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS portal_links_active_self_student ON portal_links (student_id) WHERE revoked_at IS NULL AND relation = 'self';
CREATE UNIQUE INDEX IF NOT EXISTS portal_links_active_self_account ON portal_links (account_id) WHERE revoked_at IS NULL AND relation = 'self';
CREATE INDEX IF NOT EXISTS portal_links_account ON portal_links (account_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS portal_links_student ON portal_links (student_id);

-- Coerência: conta 'student' só tem vínculo 'self'; conta 'guardian' só tem vínculo 'guardian'.
CREATE TRIGGER IF NOT EXISTS portal_links_kind_ins BEFORE INSERT ON portal_links
WHEN NOT EXISTS (SELECT 1 FROM portal_accounts a WHERE a.id = NEW.account_id
  AND ((a.kind = 'student' AND NEW.relation = 'self') OR (a.kind = 'guardian' AND NEW.relation = 'guardian')))
BEGIN SELECT RAISE(ABORT, 'vinculo_incoerente'); END;
-- Vínculo não muda de dono nem de tipo; vínculo revogado não volta (um novo vínculo é uma nova linha).
CREATE TRIGGER IF NOT EXISTS portal_links_immutable BEFORE UPDATE OF account_id, student_id, relation, created_at ON portal_links
WHEN NEW.account_id IS NOT OLD.account_id OR NEW.student_id IS NOT OLD.student_id OR NEW.relation IS NOT OLD.relation OR NEW.created_at IS NOT OLD.created_at
BEGIN SELECT RAISE(ABORT, 'vinculo_imutavel'); END;
CREATE TRIGGER IF NOT EXISTS portal_links_no_unrevoke BEFORE UPDATE OF revoked_at ON portal_links
WHEN OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS NOT OLD.revoked_at
BEGIN SELECT RAISE(ABORT, 'vinculo_revogado'); END;

CREATE TABLE IF NOT EXISTS portal_invites (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 100),
  used_at TEXT,
  revoked_at TEXT,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (used_at IS NULL OR revoked_at IS NULL)
);
-- Um convite pendente (nem usado nem revogado) por conta; reemitir = revogar o anterior e criar outro, no mesmo lote.
CREATE UNIQUE INDEX IF NOT EXISTS portal_invites_pending ON portal_invites (account_id) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS portal_invites_code ON portal_invites (code_hash);

CREATE TABLE IF NOT EXISTS portal_sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES portal_accounts (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS portal_sessions_account ON portal_sessions (account_id);
CREATE INDEX IF NOT EXISTS portal_sessions_expires ON portal_sessions (expires_at);

-- Professor responsável pelo aluno (só exibição no portal: "seu professor").
CREATE TABLE IF NOT EXISTS student_instructors (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
  since TEXT NOT NULL CHECK (since GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ended_at TEXT CHECK (ended_at IS NULL OR (ended_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ended_at >= since)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS student_instructors_active ON student_instructors (student_id, staff_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS student_instructors_student ON student_instructors (student_id);

-- ---------- Diário de Aulas (migração 006) ----------
--
-- Quem vê: não existe matrícula em turma. A única ligação aluno↔aula é a presença (attendance). Por isso o registro PUBLICADO só
-- aparece no Portal para quem tem presença registrada naquela aula (regra no Worker). Rascunho nunca sai da equipe.
-- Tudo aqui é texto escrito PARA os alunos. As observações internas continuam em lessons.notes, que o Portal nunca lê.
CREATE TABLE IF NOT EXISTS lesson_journal (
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
CREATE INDEX IF NOT EXISTS lesson_journal_published ON lesson_journal (published, lesson_id);

-- Técnicas do catálogo citadas no diário (separadas de lesson_techniques: o diário não mexe nas métricas da chamada).
CREATE TABLE IF NOT EXISTS lesson_journal_techniques (
  lesson_id TEXT NOT NULL REFERENCES lesson_journal (lesson_id) ON DELETE CASCADE,
  technique_id INTEGER NOT NULL REFERENCES techniques (id) ON DELETE CASCADE,
  PRIMARY KEY (lesson_id, technique_id)
);

-- ---------- Check-in pelo Portal do Aluno (migração 007) ----------
--
-- Uma solicitação NÃO é presença: a presença oficial continua só em attendance, gravada pela equipe (chamada ou confirmação).
-- A aula é identificada pela turma da grade + data (aula prevista) ou pela aula gravada; `slot` é essa chave.
CREATE TABLE IF NOT EXISTS checkin_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES portal_accounts (id) ON DELETE SET NULL,
  date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  class_id TEXT REFERENCES classes (id) ON DELETE SET NULL,
  lesson_id TEXT REFERENCES lessons (id) ON DELETE SET NULL,
  slot TEXT NOT NULL CHECK (length(slot) BETWEEN 1 AND 80),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  end_time TEXT NOT NULL CHECK (end_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  requested_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  decided_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  decided_at TEXT,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (status = 'pending' OR decided_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS checkin_requests_open ON checkin_requests (student_id, slot) WHERE status IN ('pending', 'confirmed');
CREATE INDEX IF NOT EXISTS checkin_requests_day ON checkin_requests (date, status);
CREATE INDEX IF NOT EXISTS checkin_requests_student ON checkin_requests (student_id, requested_at);

-- ---------- CRM, núcleo comercial (migração 008) ----------
-- A pessoa que treina tem uma ficha só (students); o interessado aponta para ela ao ser convertido. Nada aqui é presença.
-- Contato = quem falou com a academia, NÃO responsável legal nem financeiro. Detalhes em docs/crm.md.
-- Funil configurável. Exatamente uma etapa ativa de "ganho" e uma de "perdido"; as demais são etapas abertas.
CREATE TABLE IF NOT EXISTS crm_stages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 1000),
  outcome TEXT NOT NULL DEFAULT 'aberto' CHECK (outcome IN ('aberto', 'ganho', 'perdido')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_stages_one_final ON crm_stages (outcome) WHERE active = 1 AND outcome IN ('ganho', 'perdido');
CREATE UNIQUE INDEX IF NOT EXISTS crm_stages_active_name ON crm_stages (name COLLATE NOCASE) WHERE active = 1;

CREATE TABLE IF NOT EXISTS crm_leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  birth_date TEXT CHECK (birth_date IS NULL OR birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  phone TEXT CHECK (phone IS NULL OR length(phone) BETWEEN 8 AND 30),
  phone_digits TEXT CHECK (phone_digits IS NULL OR (length(phone_digits) BETWEEN 8 AND 15 AND phone_digits NOT GLOB '*[^0-9]*')),
  email TEXT COLLATE NOCASE CHECK (email IS NULL OR (length(email) BETWEEN 5 AND 120 AND instr(email, '@') > 1)),
  interest TEXT CHECK (interest IS NULL OR length(interest) <= 80),
  contact_name TEXT CHECK (contact_name IS NULL OR length(trim(contact_name)) BETWEEN 2 AND 80),
  contact_relation TEXT NOT NULL DEFAULT 'proprio' CHECK (contact_relation IN ('proprio', 'pai_mae', 'outro')),
  source TEXT NOT NULL CHECK (source IN ('indicacao', 'instagram', 'whatsapp', 'site', 'passou_na_porta', 'evento', 'ex_aluno', 'outro')),
  source_detail TEXT CHECK (source_detail IS NULL OR length(source_detail) <= 120),
  -- Aluno relacionado: quem indicou (indicação) ou a ficha anterior da pessoa (ex-aluno). Não é o aluno resultante da conversão.
  referred_student_id TEXT REFERENCES students (id) ON DELETE SET NULL,
  stage_id TEXT NOT NULL REFERENCES crm_stages (id),
  owner_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'convertido', 'perdido')),
  lost_reason TEXT CHECK (lost_reason IS NULL OR length(lost_reason) <= 300),
  -- Perda (CRM-04): motivo em lista fechada (relatórios da CRM-08), detalhe livre em lost_reason, quando, quem e a etapa de
  -- onde saiu. Reabrir limpa os quatro; o histórico da perda fica em crm_interactions (registro 'sistema').
  lost_category TEXT CHECK (lost_category IS NULL OR lost_category IN ('preco', 'horario', 'distancia', 'sem_resposta', 'outra_academia', 'desistiu', 'outro')),
  lost_at TEXT,
  lost_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  lost_stage_id TEXT REFERENCES crm_stages (id),
  -- Conversão (CRM-06): o aluno que esta pessoa virou. Não pode ser apagado enquanto o vínculo existir.
  student_id TEXT REFERENCES students (id) ON DELETE RESTRICT,
  converted_at TEXT,
  converted_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Exclusão lógica: arquivado some das listas, mas a linha e o histórico ficam.
  archived_at TEXT,
  archived_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK ((phone IS NULL) = (phone_digits IS NULL)),
  CHECK ((status = 'convertido') = (student_id IS NOT NULL)),
  CHECK (status <> 'convertido' OR converted_at IS NOT NULL),
  CHECK (lost_reason IS NULL OR status = 'perdido'),
  CHECK (status <> 'perdido' OR (lost_category IS NOT NULL AND lost_at IS NOT NULL)),
  CHECK (status = 'perdido' OR (lost_category IS NULL AND lost_at IS NULL AND lost_by IS NULL AND lost_stage_id IS NULL)),
  CHECK (referred_student_id IS NULL OR source IN ('indicacao', 'ex_aluno')),
  CHECK (archived_by IS NULL OR archived_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_leads_student ON crm_leads (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_leads_list ON crm_leads (status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS crm_leads_stage ON crm_leads (stage_id);
CREATE INDEX IF NOT EXISTS crm_leads_owner ON crm_leads (owner_id);
CREATE INDEX IF NOT EXISTS crm_leads_phone ON crm_leads (phone_digits) WHERE phone_digits IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_leads_email ON crm_leads (email) WHERE email IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_leads_referred ON crm_leads (referred_student_id) WHERE referred_student_id IS NOT NULL;

-- Conversão é definitiva: depois de convertido, o interessado não volta, não troca de aluno e não é apagado.
CREATE TRIGGER IF NOT EXISTS crm_leads_conversion_final BEFORE UPDATE OF status, student_id, converted_at ON crm_leads
WHEN OLD.status = 'convertido' AND (NEW.status IS NOT OLD.status OR NEW.student_id IS NOT OLD.student_id OR NEW.converted_at IS NOT OLD.converted_at)
BEGIN SELECT RAISE(ABORT, 'conversao_definitiva'); END;
CREATE TRIGGER IF NOT EXISTS crm_leads_converted_no_delete BEFORE DELETE ON crm_leads
WHEN OLD.status = 'convertido'
BEGIN SELECT RAISE(ABORT, 'interessado_convertido'); END;

-- Histórico de contatos (API na CRM-04: interações e movimentações no funil). Cada interação é de um interessado OU de um aluno, nunca dos dois.
-- Depois da conversão as interações continuam no interessado; a ficha do aluno as encontra por crm_leads.student_id.
CREATE TABLE IF NOT EXISTS crm_interactions (
  id TEXT PRIMARY KEY,
  lead_id TEXT REFERENCES crm_leads (id) ON DELETE CASCADE,
  student_id TEXT REFERENCES students (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ligacao', 'whatsapp', 'email', 'visita', 'aula_experimental', 'nota', 'sistema')),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  occurred_at TEXT NOT NULL,
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  -- Só a aula experimental aponta para uma aula. Isso NÃO é presença (attendance continua só a chamada do professor).
  lesson_id TEXT REFERENCES lessons (id) ON DELETE SET NULL,
  -- Movimentação no funil (CRM-04): só os registros automáticos ('sistema') guardam de qual etapa para qual. Eles não são
  -- editados nem apagados pela API (só saem junto com o interessado).
  from_stage_id TEXT REFERENCES crm_stages (id),
  to_stage_id TEXT REFERENCES crm_stages (id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,   -- última edição (autor em até 7 dias, ou o administrador)
  -- Retenção (CRM-07): resultado de um contato com ALUNO (ligação, WhatsApp, e-mail ou visita). Interessado e nota não têm.
  -- "Quer voltar" é intenção: o retorno efetivo só existe com presença confirmada na chamada (attendance).
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('sem_resposta', 'conversou', 'quer_voltar', 'nao_volta')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((lead_id IS NULL) <> (student_id IS NULL)),
  CHECK (lesson_id IS NULL OR kind = 'aula_experimental'),
  CHECK (kind = 'sistema' OR (from_stage_id IS NULL AND to_stage_id IS NULL)),
  CHECK (student_id IS NULL OR kind IN ('ligacao', 'whatsapp', 'email', 'visita', 'nota', 'sistema')),
  CHECK (outcome IS NULL OR (student_id IS NOT NULL AND kind IN ('ligacao', 'whatsapp', 'email', 'visita')))
);
CREATE INDEX IF NOT EXISTS crm_interactions_lead ON crm_interactions (lead_id, occurred_at) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_interactions_student ON crm_interactions (student_id, occurred_at) WHERE student_id IS NOT NULL;

-- Retornos e lembretes (API na CRM-05). De um interessado OU de um aluno, nunca dos dois. Tarefa NÃO é presença nem histórico de aula.
-- Depois da conversão a tarefa continua no interessado; a ficha do aluno a encontra por crm_leads.student_id (nada é copiado).
-- Vencimento: data e, opcionalmente, horário LOCAIS da academia (America/Sao_Paulo). Sem horário = vence no fim do dia.
CREATE TABLE IF NOT EXISTS crm_tasks (
  id TEXT PRIMARY KEY,
  lead_id TEXT REFERENCES crm_leads (id) ON DELETE CASCADE,
  student_id TEXT REFERENCES students (id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 120),
  notes TEXT CHECK (notes IS NULL OR length(notes) BETWEEN 1 AND 1000),   -- descrição (CRM-05)
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  due_time TEXT CHECK (due_time IS NULL OR (due_time GLOB '[0-2][0-9]:[0-5][0-9]' AND due_time <= '23:59')),
  assignee_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  done_at TEXT,
  done_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,   -- última edição (autor em até 7 dias, ou o administrador)
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((lead_id IS NULL) <> (student_id IS NULL)),
  CHECK (done_by IS NULL OR done_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS crm_tasks_assignee ON crm_tasks (assignee_id, done_at, due_date);
CREATE INDEX IF NOT EXISTS crm_tasks_lead ON crm_tasks (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_tasks_student ON crm_tasks (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_tasks_open ON crm_tasks (due_date, due_time) WHERE done_at IS NULL;

-- ---------- Produtos e estoque (migração 009, EST-01) ----------
--
-- Sem preço, venda, cobrança, pagamento ou fornecedor: é controle de quantidade. Entrega a aluno é saída de estoque, não venda.
-- Nada aqui é presença, aluno novo ou acesso ao Portal.
--
-- Saldo: coluna stock_variants.qty (uma por variação), sempre >= 0 pelo CHECK. Toda mudança de saldo passa por uma linha de
-- stock_movements gravada no MESMO batch (saldo anterior e posterior na linha). Movimentação não se altera nem se apaga
-- (gatilhos): erro se corrige com uma movimentação de correção que aponta para a original.

-- Categorias próprias da academia (Quimonos, Faixas, Camisetas...). Nome único, sem diferenciar maiúsculas.
CREATE TABLE IF NOT EXISTS stock_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_categories_name ON stock_categories (name COLLATE NOCASE);

-- Produto (o "quimono", a "camiseta"). Nome único (evita o mesmo produto cadastrado duas vezes). Categoria opcional.
-- Imagem: sem armazenamento de arquivos na infraestrutura atual, fica de fora nesta etapa.
CREATE TABLE IF NOT EXISTS stock_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 1000),
  category_id TEXT REFERENCES stock_categories (id) ON DELETE RESTRICT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_products_name ON stock_products (name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS stock_products_category ON stock_products (category_id);

-- Variação (A2, M, Azul). Cada uma tem o próprio saldo e o próprio mínimo. Tamanho, cor e SKU são opcionais.
CREATE TABLE IF NOT EXISTS stock_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES stock_products (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  size TEXT CHECK (size IS NULL OR length(trim(size)) BETWEEN 1 AND 20),
  color TEXT CHECK (color IS NULL OR length(trim(color)) BETWEEN 1 AND 30),
  sku TEXT CHECK (sku IS NULL OR length(trim(sku)) BETWEEN 1 AND 40),
  min_qty INTEGER NOT NULL DEFAULT 0 CHECK (min_qty BETWEEN 0 AND 100000),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty BETWEEN 0 AND 1000000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_variants_name ON stock_variants (product_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS stock_variants_sku ON stock_variants (sku COLLATE NOCASE) WHERE sku IS NOT NULL;

-- Movimentação. direction = tipo (entrada/saída); kind = motivo. Entrega leva o aluno; correção aponta para a original
-- (uma correção por movimentação; correção não se corrige). request_id = chave de idempotência enviada pela tela.
CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES stock_variants (id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('entrada', 'saida')),
  kind TEXT NOT NULL CHECK (kind IN ('saldo_inicial', 'compra', 'devolucao', 'ajuste_entrada', 'entrega', 'uso_interno', 'perda', 'ajuste_saida', 'correcao')),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  qty_before INTEGER NOT NULL CHECK (qty_before >= 0),
  qty_after INTEGER NOT NULL CHECK (qty_after >= 0),
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  student_id TEXT REFERENCES students (id) ON DELETE RESTRICT,
  corrects_id TEXT REFERENCES stock_movements (id) ON DELETE RESTRICT,
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (kind = 'correcao' OR direction = CASE WHEN kind IN ('saldo_inicial', 'compra', 'devolucao', 'ajuste_entrada') THEN 'entrada' ELSE 'saida' END),
  CHECK (qty_after = qty_before + CASE direction WHEN 'entrada' THEN quantity ELSE -quantity END),
  CHECK ((kind = 'correcao') = (corrects_id IS NOT NULL)),
  CHECK (kind <> 'entrega' OR student_id IS NOT NULL),
  CHECK (student_id IS NULL OR kind IN ('entrega', 'correcao')),
  CHECK (kind NOT IN ('ajuste_entrada', 'ajuste_saida', 'correcao') OR note IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_request ON stock_movements (request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS stock_movements_corrects ON stock_movements (corrects_id) WHERE corrects_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_variant ON stock_movements (variant_id, occurred_at);
CREATE INDEX IF NOT EXISTS stock_movements_student ON stock_movements (student_id, occurred_at) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_movements_at ON stock_movements (occurred_at);
-- Histórico preservado: os fatos de uma movimentação não mudam e ela não se apaga. (A observação, texto livre, só é trocada na
-- cópia anonimizada de staging; a API nunca altera.)
CREATE TRIGGER IF NOT EXISTS stock_movements_immutable BEFORE UPDATE OF variant_id, direction, kind, quantity, qty_before, qty_after, student_id, corrects_id, request_id, staff_id, occurred_at ON stock_movements
BEGIN SELECT RAISE(ABORT, 'movimentacao_imutavel'); END;
CREATE TRIGGER IF NOT EXISTS stock_movements_no_delete BEFORE DELETE ON stock_movements
BEGIN SELECT RAISE(ABORT, 'movimentacao_imutavel'); END;

-- ---------- Graduação e evolução técnica (migração 010, GRD-01) ----------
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

CREATE TABLE IF NOT EXISTS grad_systems (
  id TEXT PRIMARY KEY,
  modality TEXT NOT NULL CHECK (length(trim(modality)) BETWEEN 2 AND 40),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 500),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE UNIQUE INDEX IF NOT EXISTS grad_systems_name ON grad_systems (modality COLLATE NOCASE, name COLLATE NOCASE);

-- Faixa ou nível. position = ordem de progressão (1 = primeira); única no sistema. degrees = graus da faixa (0 = sem graus).
-- color/color2 = identificação visual (#rrggbb; color2 para faixa de duas cores). A API usa 1..60; a folga até 200 é só a
-- troca de ordem em duas fases dentro do mesmo batch.
CREATE TABLE IF NOT EXISTS grad_levels (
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
CREATE UNIQUE INDEX IF NOT EXISTS grad_levels_name ON grad_levels (system_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX IF NOT EXISTS grad_levels_position ON grad_levels (system_id, position);

-- Critérios de avaliação do sistema (Técnica, Defesa, Disciplina...). Cada sistema tem os seus; nenhum é obrigatório.
CREATE TABLE IF NOT EXISTS grad_criteria (
  id TEXT PRIMARY KEY,
  system_id TEXT NOT NULL REFERENCES grad_systems (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 300),
  position INTEGER NOT NULL DEFAULT 1 CHECK (position BETWEEN 1 AND 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS grad_criteria_name ON grad_criteria (system_id, name COLLATE NOCASE);

-- Trajetória: a graduação vigente do aluno em um sistema (uma por aluno e sistema). record_id = registro que a definiu;
-- version sobe a cada mudança (a promoção só grava se a versão ainda é a lida). notes = observações técnicas da equipe.
CREATE TABLE IF NOT EXISTS grad_enrollments (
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE UNIQUE INDEX IF NOT EXISTS grad_enrollments_student ON grad_enrollments (student_id, system_id);
CREATE INDEX IF NOT EXISTS grad_enrollments_level ON grad_enrollments (system_id, level_id);

-- Registro de graduação. kind: inicial (entrada na trajetória), promocao (fluxo normal: só para cima) ou correcao
-- (administrativa, aponta para o registro corrigido). from_* / to_* guardam a faixa como era NO REGISTRO (nome e ordem):
-- renomear ou reordenar faixas depois não reescreve o histórico. skipped = a promoção pulou etapas (justificativa
-- obrigatória). prev_id = registro vigente antes deste. request_id = chave de idempotência enviada pela tela.
CREATE TABLE IF NOT EXISTS grad_records (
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
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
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
CREATE UNIQUE INDEX IF NOT EXISTS grad_records_request ON grad_records (request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS grad_records_corrects ON grad_records (corrects_id) WHERE corrects_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS grad_records_enrollment ON grad_records (enrollment_id, created_at);
CREATE INDEX IF NOT EXISTS grad_records_student ON grad_records (student_id, effective_date);
CREATE INDEX IF NOT EXISTS grad_records_date ON grad_records (effective_date);

-- Avaliação técnica. status: agendada (data prevista), realizada (com resultado), cancelada (agendada que não aconteceu) ou
-- anulada (realizada, invalidada pelo administrador com motivo). Nada se apaga. level_id/degree = graduação do aluno quando a
-- avaliação foi registrada. criteria_count = quantos critérios foram avaliados (as notas entram no mesmo batch).
CREATE TABLE IF NOT EXISTS grad_evaluations (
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
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((status IN ('realizada', 'anulada')) = (result IS NOT NULL)),
  CHECK (result IS NULL OR (date IS NOT NULL AND level_id IS NOT NULL AND degree IS NOT NULL AND level_label IS NOT NULL AND recorded_at IS NOT NULL)),
  CHECK (status <> 'agendada' OR (scheduled_for IS NOT NULL AND date IS NULL)),
  CHECK ((status IN ('cancelada', 'anulada')) = (cancel_reason IS NOT NULL AND cancelled_at IS NOT NULL)),
  CHECK (status = 'realizada' OR status = 'anulada' OR criteria_count = 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS grad_evaluations_request ON grad_evaluations (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS grad_evaluations_enrollment ON grad_evaluations (enrollment_id, date);
CREATE INDEX IF NOT EXISTS grad_evaluations_status ON grad_evaluations (status, scheduled_for);
CREATE INDEX IF NOT EXISTS grad_evaluations_date ON grad_evaluations (date) WHERE date IS NOT NULL;

-- Nota de cada critério avaliado (1 a 5, opcional) e comentário. criterion_name = nome do critério na avaliação.
CREATE TABLE IF NOT EXISTS grad_evaluation_scores (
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
CREATE TRIGGER IF NOT EXISTS grad_enrollments_level_ok BEFORE INSERT ON grad_enrollments
WHEN NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.degree)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
CREATE TRIGGER IF NOT EXISTS grad_enrollments_level_ok_upd BEFORE UPDATE OF level_id, degree, system_id, student_id ON grad_enrollments
WHEN NEW.system_id IS NOT OLD.system_id OR NEW.student_id IS NOT OLD.student_id
  OR NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.degree)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
CREATE TRIGGER IF NOT EXISTS grad_records_level_ok BEFORE INSERT ON grad_records
WHEN NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.to_level_id AND l.system_id = NEW.system_id AND l.degrees >= NEW.to_degree)
  OR (NEW.from_level_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM grad_levels l WHERE l.id = NEW.from_level_id AND l.system_id = NEW.system_id))
  OR NOT EXISTS (SELECT 1 FROM grad_enrollments e WHERE e.id = NEW.enrollment_id AND e.student_id = NEW.student_id AND e.system_id = NEW.system_id)
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;
-- Diminuir os graus de uma faixa não pode deixar aluno com grau que não existe mais.
CREATE TRIGGER IF NOT EXISTS grad_levels_degrees_in_use BEFORE UPDATE OF degrees ON grad_levels
WHEN NEW.degrees < OLD.degrees AND EXISTS (SELECT 1 FROM grad_enrollments e WHERE e.level_id = NEW.id AND e.degree > NEW.degrees)
BEGIN SELECT RAISE(ABORT, 'graduacao_grau_em_uso'); END;
CREATE TRIGGER IF NOT EXISTS grad_levels_system_fixed BEFORE UPDATE OF system_id ON grad_levels
BEGIN SELECT RAISE(ABORT, 'graduacao_faixa_invalida'); END;

-- ---------- histórico preservado ----------
-- Registro de graduação: os fatos não mudam e nada se apaga. Observação e justificativa só podem virar '[anonimizado]'.
CREATE TRIGGER IF NOT EXISTS grad_records_immutable BEFORE UPDATE ON grad_records
WHEN NEW.id IS NOT OLD.id OR NEW.enrollment_id IS NOT OLD.enrollment_id OR NEW.student_id IS NOT OLD.student_id OR NEW.system_id IS NOT OLD.system_id
  OR NEW.kind IS NOT OLD.kind OR NEW.from_level_id IS NOT OLD.from_level_id OR NEW.from_degree IS NOT OLD.from_degree OR NEW.from_label IS NOT OLD.from_label
  OR NEW.from_position IS NOT OLD.from_position OR NEW.to_level_id IS NOT OLD.to_level_id OR NEW.to_degree IS NOT OLD.to_degree OR NEW.to_label IS NOT OLD.to_label
  OR NEW.to_position IS NOT OLD.to_position OR NEW.skipped IS NOT OLD.skipped OR NEW.effective_date IS NOT OLD.effective_date OR NEW.prev_id IS NOT OLD.prev_id
  OR NEW.corrects_id IS NOT OLD.corrects_id OR NEW.request_id IS NOT OLD.request_id OR NEW.staff_id IS NOT OLD.staff_id OR NEW.created_at IS NOT OLD.created_at
  OR (NEW.note IS NOT OLD.note AND NEW.note IS NOT '[anonimizado]') OR (NEW.justification IS NOT OLD.justification AND NEW.justification IS NOT '[anonimizado]')
BEGIN SELECT RAISE(ABORT, 'registro_graduacao_imutavel'); END;
CREATE TRIGGER IF NOT EXISTS grad_records_no_delete BEFORE DELETE ON grad_records
BEGIN SELECT RAISE(ABORT, 'registro_graduacao_imutavel'); END;

-- Avaliação: enquanto agendada, pode ser registrada (realizada) ou cancelada. Depois disso os fatos não mudam; a única
-- transição é realizada -> anulada (com motivo). Textos só podem virar '[anonimizado]'. Nada se apaga.
-- Cancelamento/anulação: quem (cancelled_by) e quando (cancelled_at) são fatos e só se gravam na transição; o motivo só
-- troca por '[anonimizado]' quando já existe (anonimizar o motivo não abre os outros dois campos nem cria motivo novo).
CREATE TRIGGER IF NOT EXISTS grad_evaluations_immutable BEFORE UPDATE ON grad_evaluations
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
CREATE TRIGGER IF NOT EXISTS grad_evaluations_no_delete BEFORE DELETE ON grad_evaluations
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
-- Notas: entram só numa avaliação realizada e até o número de critérios declarado nela; depois não mudam nem se apagam.
CREATE TRIGGER IF NOT EXISTS grad_scores_insert_ok BEFORE INSERT ON grad_evaluation_scores
WHEN NOT EXISTS (SELECT 1 FROM grad_evaluations v WHERE v.id = NEW.evaluation_id AND v.status = 'realizada'
    AND v.criteria_count > (SELECT count(*) FROM grad_evaluation_scores s WHERE s.evaluation_id = NEW.evaluation_id))
  OR NOT EXISTS (SELECT 1 FROM grad_criteria c JOIN grad_evaluations v ON v.system_id = c.system_id WHERE c.id = NEW.criterion_id AND v.id = NEW.evaluation_id)
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
CREATE TRIGGER IF NOT EXISTS grad_scores_immutable BEFORE UPDATE ON grad_evaluation_scores
WHEN NEW.evaluation_id IS NOT OLD.evaluation_id OR NEW.criterion_id IS NOT OLD.criterion_id OR NEW.criterion_name IS NOT OLD.criterion_name OR NEW.score IS NOT OLD.score
  OR (NEW.comment IS NOT OLD.comment AND NEW.comment IS NOT '[anonimizado]')
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;
CREATE TRIGGER IF NOT EXISTS grad_scores_no_delete BEFORE DELETE ON grad_evaluation_scores
BEGIN SELECT RAISE(ABORT, 'avaliacao_imutavel'); END;

-- Etapas iniciais (CRM-01, D7). IDs fixos: iguais em db/schema.sql e nesta migração. Editáveis pelo administrador (CRM-04).
INSERT OR IGNORE INTO crm_stages (id, name, position, outcome) VALUES
  ('0c7a0000-0000-4000-8000-000000000001', 'Novo', 0, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000002', 'Contato feito', 10, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000003', 'Aula experimental agendada', 20, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000004', 'Aula experimental feita', 30, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000005', 'Negociação', 40, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000006', 'Matriculado', 90, 'ganho'),
  ('0c7a0000-0000-4000-8000-000000000007', 'Perdido', 100, 'perdido');

-- ---------- Mural de avisos (migração 011, docs/avisos.md) ----------
-- Público por TIPO de conta do Portal (aluno ou responsável); a turma é só referência informativa (não existe matrícula em turma).
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 80),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  audience TEXT NOT NULL DEFAULT 'todos' CHECK (audience IN ('todos', 'alunos', 'responsaveis')),
  class_id TEXT REFERENCES classes (id) ON DELETE SET NULL,
  pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  -- Vigência em datas LOCAIS da academia (America/Sao_Paulo): aparece no Portal de starts_on até ends_on (inclusive; sem fim = até sair).
  starts_on TEXT NOT NULL CHECK (starts_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  ends_on TEXT CHECK (ends_on IS NULL OR (ends_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND ends_on >= starts_on)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX IF NOT EXISTS notices_live ON notices (starts_on, ends_on);

-- ---------- Turmas e matrículas (migração 012) ----------
CREATE TABLE IF NOT EXISTS class_enrollments (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('enrolled', 'waitlist', 'cancelled')),
  waitlist_pos INTEGER CHECK (waitlist_pos IS NULL OR waitlist_pos >= 1),
  notes TEXT CHECK (notes IS NULL OR length(trim(notes)) <= 300),
  enrolled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  enrolled_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancelled_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((status = 'waitlist' AND waitlist_pos IS NOT NULL) OR (status <> 'waitlist' AND waitlist_pos IS NULL)),
  CHECK ((status = 'cancelled' AND cancelled_at IS NOT NULL) OR (status <> 'cancelled' AND cancelled_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS class_enrollments_active_unique ON class_enrollments (class_id, student_id) WHERE status IN ('enrolled', 'waitlist');
CREATE INDEX IF NOT EXISTS class_enrollments_class_status ON class_enrollments (class_id, status, waitlist_pos, enrolled_at);
CREATE INDEX IF NOT EXISTS class_enrollments_student_status ON class_enrollments (student_id, status);

-- ---------- Eventos e campeonatos (migração 015) ----------
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  kind TEXT NOT NULL DEFAULT 'campeonato' CHECK (kind IN ('campeonato', 'seminario', 'exame', 'festival', 'treino_especial', 'outro')),
  description TEXT CHECK (description IS NULL OR length(description) <= 2000),
  modality TEXT NOT NULL CHECK (length(trim(modality)) BETWEEN 2 AND 40),
  location TEXT CHECK (location IS NULL OR length(trim(location)) <= 160),
  event_date TEXT NOT NULL CHECK (event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  start_time TEXT NOT NULL CHECK (start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time <= '23:59'),
  end_time TEXT CHECK (end_time IS NULL OR (end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time <= '23:59' AND end_time > start_time)),
  responsible_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  max_participants INTEGER CHECK (max_participants IS NULL OR max_participants BETWEEN 1 AND 5000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'closed', 'cancelled')),
  published_at TEXT,
  closed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(trim(cancel_reason)) BETWEEN 3 AND 300),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL),
  CHECK (status = 'cancelled' OR cancel_reason IS NULL)
);
CREATE INDEX IF NOT EXISTS events_status_date ON events (status, event_date DESC, start_time DESC);
CREATE INDEX IF NOT EXISTS events_responsible ON events (responsible_id);

CREATE TABLE IF NOT EXISTS event_categories (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  modality TEXT CHECK (modality IS NULL OR length(trim(modality)) BETWEEN 2 AND 40),
  belt_filter TEXT CHECK (belt_filter IS NULL OR length(belt_filter) <= 200),
  grad_system_id TEXT REFERENCES grad_systems (id) ON DELETE SET NULL,
  min_age INTEGER CHECK (min_age IS NULL OR min_age BETWEEN 3 AND 100),
  max_age INTEGER CHECK (max_age IS NULL OR max_age BETWEEN 3 AND 100),
  min_weight_kg REAL CHECK (min_weight_kg IS NULL OR (min_weight_kg >= 10 AND min_weight_kg <= 250)),
  max_weight_kg REAL CHECK (max_weight_kg IS NULL OR (max_weight_kg >= 10 AND max_weight_kg <= 250)),
  sex TEXT NOT NULL DEFAULT 'livre' CHECK (sex IN ('m', 'f', 'livre')),
  max_participants INTEGER CHECK (max_participants IS NULL OR max_participants BETWEEN 1 AND 2000),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT,
  CHECK (min_age IS NULL OR max_age IS NULL OR min_age <= max_age),
  CHECK (min_weight_kg IS NULL OR max_weight_kg IS NULL OR min_weight_kg <= max_weight_kg)
);
CREATE INDEX IF NOT EXISTS event_categories_event ON event_categories (event_id, position, name);

CREATE TABLE IF NOT EXISTS event_registrations (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  category_id TEXT REFERENCES event_categories (id) ON DELETE SET NULL,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('registered', 'waitlist', 'cancelled')),
  waitlist_pos INTEGER CHECK ((status = 'waitlist' AND waitlist_pos >= 1) OR (status <> 'waitlist' AND waitlist_pos IS NULL)),
  weight_kg REAL CHECK (weight_kg IS NULL OR (weight_kg >= 10 AND weight_kg <= 250)),
  checked_in INTEGER NOT NULL DEFAULT 0 CHECK (checked_in IN (0, 1)),
  checked_in_at TEXT,
  checked_in_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  seed INTEGER CHECK (seed IS NULL OR seed BETWEEN 1 AND 5000),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  registered_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  registered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancelled_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)),
  CHECK (checked_in = 0 OR (status = 'registered' AND checked_in_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS event_registrations_active_unique ON event_registrations (event_id, student_id) WHERE status IN ('registered', 'waitlist');
CREATE INDEX IF NOT EXISTS event_registrations_event ON event_registrations (event_id, status, category_id, waitlist_pos, registered_at);
CREATE INDEX IF NOT EXISTS event_registrations_student ON event_registrations (student_id, registered_at DESC);

CREATE TABLE IF NOT EXISTS event_results (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  category_id TEXT REFERENCES event_categories (id) ON DELETE SET NULL,
  registration_id TEXT NOT NULL REFERENCES event_registrations (id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  placement INTEGER CHECK (placement IS NULL OR placement BETWEEN 1 AND 3),
  outcome TEXT NOT NULL DEFAULT 'podium' CHECK (outcome IN ('podium', 'participated', 'disqualified', 'walkover')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 500),
  recorded_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((outcome = 'podium') = (placement IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS event_results_reg_unique ON event_results (registration_id);
CREATE UNIQUE INDEX IF NOT EXISTS event_results_podium_unique ON event_results (event_id, coalesce(category_id, ''), placement) WHERE placement IN (1, 2);
CREATE INDEX IF NOT EXISTS event_results_student ON event_results (student_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS event_results_event ON event_results (event_id, category_id, placement);

-- ---------- Central de Comunicação e Automações (migração 015) ----------
CREATE TABLE IF NOT EXISTS comm_providers (
  channel TEXT PRIMARY KEY CHECK (channel IN ('internal', 'email', 'whatsapp')),
  provider TEXT NOT NULL CHECK (provider IN ('tatame', 'none', 'resend', 'smtp_relay', 'whatsapp_cloud', 'webhook_https')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  endpoint_url TEXT CHECK (endpoint_url IS NULL OR (length(trim(endpoint_url)) BETWEEN 8 AND 300 AND endpoint_url GLOB 'https://*')),
  sender_id TEXT CHECK (sender_id IS NULL OR length(trim(sender_id)) BETWEEN 2 AND 120),
  sender_name TEXT CHECK (sender_name IS NULL OR length(trim(sender_name)) BETWEEN 2 AND 80),
  updated_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((channel = 'internal' AND provider = 'tatame' AND enabled = 1) OR (channel <> 'internal' AND provider <> 'tatame'))
);

INSERT OR IGNORE INTO comm_providers (channel, provider, enabled) VALUES
  ('internal', 'tatame', 1),
  ('email', 'none', 0),
  ('whatsapp', 'none', 0);

CREATE TABLE IF NOT EXISTS comm_automations (
  id TEXT PRIMARY KEY,
  trigger_type TEXT NOT NULL UNIQUE CHECK (trigger_type IN ('proxima_aula', 'faltas_consecutivas', 'sem_frequencia', 'evento_lembrete', 'mudanca_horario', 'mensalidade_vencida', 'boas_vindas', 'aniversario')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  channels TEXT NOT NULL DEFAULT '["internal"]' CHECK (json_valid(channels) AND json_type(channels) = 'array' AND json_array_length(channels) BETWEEN 1 AND 3),
  audience_type TEXT NOT NULL DEFAULT 'students_and_guardians' CHECK (audience_type IN ('students', 'guardians', 'students_and_guardians')),
  threshold_days INTEGER CHECK (threshold_days IS NULL OR threshold_days BETWEEN 1 AND 365),
  threshold_count INTEGER CHECK (threshold_count IS NULL OR threshold_count BETWEEN 1 AND 60),
  cooldown_days INTEGER NOT NULL DEFAULT 7 CHECK (cooldown_days BETWEEN 0 AND 365),
  daily_limit INTEGER NOT NULL DEFAULT 100 CHECK (daily_limit BETWEEN 1 AND 500),
  log_crm INTEGER NOT NULL DEFAULT 1 CHECK (log_crm IN (0, 1)),
  create_crm_task INTEGER NOT NULL DEFAULT 0 CHECK (create_crm_task IN (0, 1)),
  template_title TEXT NOT NULL CHECK (length(trim(template_title)) BETWEEN 2 AND 120),
  template_body TEXT NOT NULL CHECK (length(trim(template_body)) BETWEEN 2 AND 2000),
  last_run_at TEXT,
  updated_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO comm_automations (id, trigger_type, name, enabled, channels, audience_type, threshold_days, threshold_count, cooldown_days, daily_limit, log_crm, create_crm_task, template_title, template_body) VALUES
  ('c0a00000-0000-4000-8000-000000000001', 'proxima_aula', 'Lembrete de próxima aula', 0, '["internal"]', 'students_and_guardians', 1, NULL, 1, 150, 0, 0, 'Sua próxima aula na {academia}', 'Olá, {aluno}! Lembramos que você tem aula de {turma} ({horario}) programada para {data}. Bom treino!'),
  ('c0a00000-0000-4000-8000-000000000002', 'faltas_consecutivas', 'Alerta de faltas consecutivas', 0, '["internal"]', 'students_and_guardians', NULL, 3, 7, 100, 1, 1, 'Sentimos sua falta nas últimas aulas', 'Olá, {aluno}! Notamos {faltas} aulas seguidas sem presença registrada na turma {turma}. Está tudo bem? Conte conosco para retomar seus treinos.'),
  ('c0a00000-0000-4000-8000-000000000003', 'sem_frequencia', 'Alunos sem frequência recente', 0, '["internal"]', 'students_and_guardians', 14, NULL, 14, 100, 1, 1, 'Vamos retomar os treinos na {academia}?', 'Olá, {aluno}! Já faz {dias} dias desde seu último treino registrado. Quando quiser voltar ao tatame, estamos esperando você!'),
  ('c0a00000-0000-4000-8000-000000000004', 'evento_lembrete', 'Lembrete de eventos e inscrições', 0, '["internal"]', 'students_and_guardians', 5, NULL, 5, 200, 0, 0, 'Evento próximo: {evento}', 'Olá, {aluno}! O evento {evento} acontece em {data} às {horario}. Confira os detalhes e sua participação no Portal do Aluno.'),
  ('c0a00000-0000-4000-8000-000000000005', 'mudanca_horario', 'Aviso de mudança de horário', 0, '["internal"]', 'students_and_guardians', NULL, NULL, 0, 200, 1, 0, 'Atualização de horário: {turma}', 'Olá, {aluno}! O horário da turma {turma} foi atualizado para {horario}. Confira sua agenda no Portal do Aluno.'),
  ('c0a00000-0000-4000-8000-000000000006', 'mensalidade_vencida', 'Lembrete de mensalidade vencida', 0, '["internal"]', 'students_and_guardians', 3, NULL, 7, 100, 1, 0, 'Aviso sobre mensalidade em aberto', 'Olá, {aluno}! Identificamos uma cobrança vencida há {dias} dias. Caso já tenha regularizado, desconsidere esta mensagem ou fale com a secretaria.'),
  ('c0a00000-0000-4000-8000-000000000007', 'boas_vindas', 'Boas-vindas a novos alunos', 0, '["internal"]', 'students_and_guardians', 7, NULL, 365, 100, 1, 0, 'Bem-vindo(a) à {academia}!', 'Olá, {aluno}! Seja muito bem-vindo(a) à {academia}. Acompanhe seus horários, turmas e evolução pelo Portal do Aluno. Bom treino!'),
  ('c0a00000-0000-4000-8000-000000000008', 'aniversario', 'Mensagem de aniversário', 0, '["internal"]', 'students_and_guardians', NULL, NULL, 360, 100, 1, 0, 'Feliz aniversário, {aluno}!', 'Olá, {aluno}! Toda a equipe da {academia} deseja a você um excelente aniversário, com muita saúde e evolução dentro e fora do tatame!');

CREATE TABLE IF NOT EXISTS comm_campaigns (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'geral' CHECK (kind IN ('geral', 'segmentado', 'individual', 'agendado', 'automacao')),
  category TEXT NOT NULL DEFAULT 'aviso' CHECK (category IN ('aviso', 'aula', 'frequencia', 'retencao', 'evento', 'horario', 'financeiro', 'boas_vindas', 'aniversario', 'equipe', 'geral')),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 120),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 2 AND 4000),
  channels TEXT NOT NULL DEFAULT '["internal"]' CHECK (json_valid(channels) AND json_type(channels) = 'array' AND json_array_length(channels) BETWEEN 1 AND 3),
  audience_type TEXT NOT NULL DEFAULT 'students' CHECK (audience_type IN ('students', 'guardians', 'students_and_guardians', 'staff', 'individual')),
  segment_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(segment_json) AND json_type(segment_json) = 'object' AND length(segment_json) <= 4000),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'processing', 'completed', 'partial', 'failed', 'cancelled')),
  scheduled_for TEXT,
  scheduled_local TEXT,
  automation_id TEXT REFERENCES comm_automations (id) ON DELETE SET NULL,
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 80),
  total_recipients INTEGER NOT NULL DEFAULT 0 CHECK (total_recipients >= 0),
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  read_count INTEGER NOT NULL DEFAULT 0 CHECK (read_count >= 0),
  log_crm INTEGER NOT NULL DEFAULT 1 CHECK (log_crm IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  executed_at TEXT,
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancelled_at TEXT,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(trim(cancel_reason)) BETWEEN 2 AND 300),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (status <> 'scheduled' OR scheduled_for IS NOT NULL),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS comm_campaigns_request ON comm_campaigns (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS comm_campaigns_schedule ON comm_campaigns (status, scheduled_for) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS comm_campaigns_list ON comm_campaigns (created_at DESC, status, category);

CREATE TABLE IF NOT EXISTS comm_deliveries (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES comm_campaigns (id) ON DELETE CASCADE,
  recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('student', 'guardian', 'staff')),
  student_id TEXT REFERENCES students (id) ON DELETE CASCADE,
  portal_account_id TEXT REFERENCES portal_accounts (id) ON DELETE SET NULL,
  staff_id TEXT REFERENCES staff (id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('internal', 'email', 'whatsapp')),
  provider TEXT NOT NULL CHECK (provider IN ('tatame', 'none', 'resend', 'smtp_relay', 'whatsapp_cloud', 'webhook_https')),
  destination TEXT CHECK (destination IS NULL OR length(destination) <= 160),
  rendered_title TEXT NOT NULL CHECK (length(trim(rendered_title)) BETWEEN 2 AND 140),
  rendered_body TEXT NOT NULL CHECK (length(trim(rendered_body)) BETWEEN 2 AND 4000),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'blocked_unconfigured', 'skipped_no_contact', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 20),
  provider_ref TEXT CHECK (provider_ref IS NULL OR length(provider_ref) <= 160),
  error_code TEXT CHECK (error_code IS NULL OR length(error_code) <= 60),
  error_detail TEXT CHECK (error_detail IS NULL OR length(error_detail) <= 300),
  dedupe_key TEXT NOT NULL CHECK (length(dedupe_key) BETWEEN 8 AND 180),
  crm_interaction_id TEXT REFERENCES crm_interactions (id) ON DELETE SET NULL,
  last_attempt_at TEXT,
  sent_at TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((recipient_kind = 'staff' AND staff_id IS NOT NULL AND student_id IS NULL) OR (recipient_kind IN ('student', 'guardian') AND (student_id IS NOT NULL OR portal_account_id IS NOT NULL) AND staff_id IS NULL)),
  CHECK (status NOT IN ('sent', 'delivered', 'read') OR sent_at IS NOT NULL),
  CHECK (channel = 'internal' OR status NOT IN ('sent', 'delivered', 'read') OR (provider <> 'none' AND provider_ref IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS comm_deliveries_dedupe ON comm_deliveries (dedupe_key);
CREATE INDEX IF NOT EXISTS comm_deliveries_campaign ON comm_deliveries (campaign_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS comm_deliveries_student ON comm_deliveries (student_id, channel, created_at DESC) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS comm_deliveries_portal ON comm_deliveries (portal_account_id, channel, created_at DESC) WHERE portal_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS comm_deliveries_staff ON comm_deliveries (staff_id, channel, created_at DESC) WHERE staff_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS comm_automation_runs (
  id TEXT PRIMARY KEY,
  automation_id TEXT REFERENCES comm_automations (id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES comm_campaigns (id) ON DELETE SET NULL,
  trigger_type TEXT NOT NULL CHECK (trigger_type IN ('proxima_aula', 'faltas_consecutivas', 'sem_frequencia', 'evento_lembrete', 'mudanca_horario', 'mensalidade_vencida', 'boas_vindas', 'aniversario', 'agendamento')),
  mode TEXT NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'scheduled', 'event_hook')),
  status TEXT NOT NULL CHECK (status IN ('ok', 'partial', 'skipped', 'failed')),
  matched_count INTEGER NOT NULL DEFAULT 0 CHECK (matched_count >= 0),
  dispatched_count INTEGER NOT NULL DEFAULT 0 CHECK (dispatched_count >= 0),
  skipped_dedupe_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_dedupe_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  triggered_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  ran_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX IF NOT EXISTS comm_automation_runs_at ON comm_automation_runs (ran_at DESC);
CREATE INDEX IF NOT EXISTS comm_automation_runs_rule ON comm_automation_runs (automation_id, ran_at DESC);

-- ---------- 014: módulo financeiro (db/migrations/014_financeiro.sql) ----------
--
-- Regras garantidas pelo próprio banco (valem para qualquer caminho de escrita, inclusive uma futura integração com gateway):
--  - valores em centavos inteiros; nunca dado de cartão (só método, referência externa opcional e observação);
--  - o pago de uma cobrança (fin_charges.paid_cents) é mantido SÓ pelos gatilhos de fin_payments: inserir soma, estornar subtrai;
--    o CHECK da cobrança impede pagar além do devido e o gatilho impede pagar cobrança cancelada ou de outro aluno;
--  - pagamento é imutável: não se apaga nem se edita; corrige-se com estorno (motivo obrigatório), que também é definitivo;
--  - cobrança não se apaga (cancela-se, sem pagamento ativo); cancelada não muda mais;
--  - uma cobrança recorrente por (assinatura, competência) e uma despesa recorrente por (recorrência, competência): gerar o
--    mesmo mês de novo não duplica (idempotência pelo índice único, inclusive sob concorrência);
--  - fin_history é só de acréscimo (sem UPDATE nem DELETE).

CREATE TABLE IF NOT EXISTS fin_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 60),
  description TEXT CHECK (description IS NULL OR length(description) <= 300),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 0 AND 100000000),
  period TEXT NOT NULL CHECK (period IN ('mensal', 'bimestral', 'trimestral', 'semestral', 'anual')),
  duration_months INTEGER CHECK (duration_months IS NULL OR duration_months BETWEEN 1 AND 120),
  due_day INTEGER NOT NULL DEFAULT 10 CHECK (due_day BETWEEN 1 AND 28),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_plans_name ON fin_plans (name COLLATE NOCASE);

-- Plano do aluno. Valor, desconto e periodicidade são copiados do plano na associação: mudar o plano depois não altera o que
-- já foi combinado com o aluno (o administrador pode aplicar o novo valor às assinaturas ativas, com histórico).
CREATE TABLE IF NOT EXISTS fin_subscriptions (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id),
  plan_id TEXT NOT NULL REFERENCES fin_plans (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 0 AND 100000000),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  period TEXT NOT NULL CHECK (period IN ('mensal', 'bimestral', 'trimestral', 'semestral', 'anual')),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  end_date TEXT CHECK (end_date IS NULL OR (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND end_date >= start_date)),
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'encerrada')),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 300),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  ended_at TEXT,
  end_reason TEXT CHECK (end_reason IS NULL OR length(end_reason) <= 200),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (discount_cents <= amount_cents),
  CHECK ((status = 'encerrada') = (ended_at IS NOT NULL))
);
-- No máximo uma assinatura ativa do mesmo plano por aluno (o aluno pode ter planos diferentes ao mesmo tempo).
CREATE UNIQUE INDEX IF NOT EXISTS fin_subscriptions_active ON fin_subscriptions (student_id, plan_id) WHERE status = 'ativa';
CREATE INDEX IF NOT EXISTS fin_subscriptions_student ON fin_subscriptions (student_id, status);
CREATE INDEX IF NOT EXISTS fin_subscriptions_plan ON fin_subscriptions (plan_id, status);

-- Cobrança. Situação derivada: cancelada (cancelled_at), paga (paid_cents = total), parcial, vencida (due_date < hoje), aberta.
-- total = amount_cents - discount_cents + surcharge_cents.
CREATE TABLE IF NOT EXISTS fin_charges (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id),
  subscription_id TEXT REFERENCES fin_subscriptions (id),
  competence TEXT CHECK (competence IS NULL OR competence GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  kind TEXT NOT NULL CHECK (kind IN ('mensalidade', 'avulsa')),
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 2 AND 120),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  surcharge_cents INTEGER NOT NULL DEFAULT 0 CHECK (surcharge_cents BETWEEN 0 AND 100000000),
  paid_cents INTEGER NOT NULL DEFAULT 0 CHECK (paid_cents >= 0),
  cancelled_at TEXT,
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 200),
  request_id TEXT UNIQUE CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  external_ref TEXT UNIQUE CHECK (external_ref IS NULL OR length(external_ref) <= 120),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK (discount_cents <= amount_cents + surcharge_cents),
  CHECK (paid_cents <= amount_cents - discount_cents + surcharge_cents),
  CHECK ((kind = 'mensalidade') = (subscription_id IS NOT NULL AND competence IS NOT NULL)),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CHECK (cancelled_at IS NULL OR paid_cents = 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_charges_recurrence ON fin_charges (subscription_id, competence) WHERE subscription_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fin_charges_due ON fin_charges (due_date, cancelled_at);
CREATE INDEX IF NOT EXISTS fin_charges_student ON fin_charges (student_id, due_date);

-- Pagamento (baixa manual nesta entrega; source/external_ref preparam a integração com gateway, sem simular nenhuma).
CREATE TABLE IF NOT EXISTS fin_payments (
  id TEXT PRIMARY KEY,
  charge_id TEXT NOT NULL REFERENCES fin_charges (id),
  student_id TEXT NOT NULL REFERENCES students (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  method TEXT NOT NULL CHECK (method IN ('dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro')),
  paid_at TEXT NOT NULL CHECK (paid_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  note TEXT CHECK (note IS NULL OR length(note) <= 200),
  receipt_no INTEGER NOT NULL UNIQUE CHECK (receipt_no >= 1),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'gateway')),
  external_ref TEXT UNIQUE CHECK (external_ref IS NULL OR length(external_ref) <= 120),
  request_id TEXT UNIQUE CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  reversed_at TEXT,
  reversed_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  reverse_reason TEXT CHECK (reverse_reason IS NULL OR length(reverse_reason) BETWEEN 3 AND 200),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((reversed_at IS NULL) = (reverse_reason IS NULL))
);
CREATE INDEX IF NOT EXISTS fin_payments_charge ON fin_payments (charge_id);
CREATE INDEX IF NOT EXISTS fin_payments_paid ON fin_payments (paid_at, reversed_at);
CREATE INDEX IF NOT EXISTS fin_payments_student ON fin_payments (student_id, paid_at);

CREATE TRIGGER IF NOT EXISTS fin_payments_check BEFORE INSERT ON fin_payments
BEGIN
  SELECT RAISE(ABORT, 'pagamento_cobranca_invalida') WHERE NOT EXISTS (
    SELECT 1 FROM fin_charges c WHERE c.id = NEW.charge_id AND c.student_id = NEW.student_id AND c.cancelled_at IS NULL);
  SELECT RAISE(ABORT, 'pagamento_estornado_na_criacao') WHERE NEW.reversed_at IS NOT NULL;
END;
CREATE TRIGGER IF NOT EXISTS fin_payments_apply AFTER INSERT ON fin_payments
BEGIN
  UPDATE fin_charges SET paid_cents = paid_cents + NEW.amount_cents, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.charge_id;
END;
CREATE TRIGGER IF NOT EXISTS fin_payments_immutable BEFORE UPDATE ON fin_payments
WHEN OLD.reversed_at IS NOT NULL OR NEW.reversed_at IS NULL
  OR NEW.id IS NOT OLD.id OR NEW.charge_id IS NOT OLD.charge_id OR NEW.student_id IS NOT OLD.student_id
  OR NEW.amount_cents IS NOT OLD.amount_cents OR NEW.method IS NOT OLD.method OR NEW.paid_at IS NOT OLD.paid_at
  OR NEW.note IS NOT OLD.note OR NEW.receipt_no IS NOT OLD.receipt_no OR NEW.source IS NOT OLD.source
  OR NEW.external_ref IS NOT OLD.external_ref OR NEW.request_id IS NOT OLD.request_id OR NEW.staff_id IS NOT OLD.staff_id
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'pagamento_imutavel');
END;
CREATE TRIGGER IF NOT EXISTS fin_payments_reverse AFTER UPDATE OF reversed_at ON fin_payments
WHEN OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL
BEGIN
  UPDATE fin_charges SET paid_cents = paid_cents - OLD.amount_cents, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.charge_id;
END;
CREATE TRIGGER IF NOT EXISTS fin_payments_no_delete BEFORE DELETE ON fin_payments
BEGIN
  SELECT RAISE(ABORT, 'pagamento_imutavel');
END;
CREATE TRIGGER IF NOT EXISTS fin_charges_no_delete BEFORE DELETE ON fin_charges
BEGIN
  SELECT RAISE(ABORT, 'cobranca_imutavel');
END;
CREATE TRIGGER IF NOT EXISTS fin_charges_cancelled_final BEFORE UPDATE ON fin_charges
WHEN OLD.cancelled_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'cobranca_cancelada');
END;
CREATE TRIGGER IF NOT EXISTS fin_charges_identity BEFORE UPDATE ON fin_charges
WHEN NEW.id IS NOT OLD.id OR NEW.student_id IS NOT OLD.student_id OR NEW.subscription_id IS NOT OLD.subscription_id
  OR NEW.competence IS NOT OLD.competence OR NEW.kind IS NOT OLD.kind OR NEW.amount_cents IS NOT OLD.amount_cents
  OR NEW.request_id IS NOT OLD.request_id OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'cobranca_imutavel');
END;

CREATE TABLE IF NOT EXISTS fin_expense_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_expense_categories_name ON fin_expense_categories (name COLLATE NOCASE);
INSERT OR IGNORE INTO fin_expense_categories (id, name) VALUES
  ('f1a00000-0000-4000-8000-000000000001', 'Aluguel'),
  ('f1a00000-0000-4000-8000-000000000002', 'Água, luz e internet'),
  ('f1a00000-0000-4000-8000-000000000003', 'Salários e equipe'),
  ('f1a00000-0000-4000-8000-000000000004', 'Materiais e equipamentos'),
  ('f1a00000-0000-4000-8000-000000000005', 'Manutenção e limpeza'),
  ('f1a00000-0000-4000-8000-000000000006', 'Marketing'),
  ('f1a00000-0000-4000-8000-000000000007', 'Impostos e taxas'),
  ('f1a00000-0000-4000-8000-000000000008', 'Outros');

-- Despesa fixa que se repete todo mês (aluguel, salários): gera uma despesa por competência entre start_month e end_month.
CREATE TABLE IF NOT EXISTS fin_expense_recurrences (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 2 AND 120),
  category_id TEXT NOT NULL REFERENCES fin_expense_categories (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 28),
  start_month TEXT NOT NULL CHECK (start_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  end_month TEXT CHECK (end_month IS NULL OR (end_month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]' AND end_month >= start_month)),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE TABLE IF NOT EXISTS fin_expenses (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL CHECK (length(trim(description)) BETWEEN 2 AND 120),
  category_id TEXT NOT NULL REFERENCES fin_expense_categories (id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  due_date TEXT NOT NULL CHECK (due_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  recurrence_id TEXT REFERENCES fin_expense_recurrences (id),
  competence TEXT CHECK (competence IS NULL OR competence GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  paid_at TEXT CHECK (paid_at IS NULL OR paid_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  paid_method TEXT CHECK (paid_method IS NULL OR paid_method IN ('dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro')),
  paid_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  note TEXT CHECK (note IS NULL OR length(note) <= 300),
  cancelled_at TEXT,
  cancelled_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  cancel_reason TEXT CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 200),
  request_id TEXT UNIQUE CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001',
  CHECK ((paid_at IS NULL) = (paid_method IS NULL)),
  CHECK (paid_at IS NULL OR cancelled_at IS NULL),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CHECK ((recurrence_id IS NULL) = (competence IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_expenses_recurrence ON fin_expenses (recurrence_id, competence) WHERE recurrence_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fin_expenses_due ON fin_expenses (due_date, cancelled_at);
CREATE INDEX IF NOT EXISTS fin_expenses_paid ON fin_expenses (paid_at);
CREATE TRIGGER IF NOT EXISTS fin_expenses_no_delete BEFORE DELETE ON fin_expenses
BEGIN
  SELECT RAISE(ABORT, 'despesa_imutavel');
END;
CREATE TRIGGER IF NOT EXISTS fin_expenses_cancelled_final BEFORE UPDATE ON fin_expenses
WHEN OLD.cancelled_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'despesa_cancelada');
END;

-- Histórico financeiro (quem, quando, o quê, valores antes/depois). Só acréscimo.
CREATE TABLE IF NOT EXISTS fin_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL CHECK (entity IN ('plano', 'assinatura', 'cobranca', 'pagamento', 'despesa', 'recorrencia', 'categoria')),
  entity_id TEXT NOT NULL,
  student_id TEXT REFERENCES students (id),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 2 AND 40),
  detail TEXT CHECK (detail IS NULL OR (json_valid(detail) AND length(detail) <= 2000)),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX IF NOT EXISTS fin_history_entity ON fin_history (entity, entity_id, id);
CREATE INDEX IF NOT EXISTS fin_history_student ON fin_history (student_id, id);
CREATE TRIGGER IF NOT EXISTS fin_history_no_update BEFORE UPDATE ON fin_history
BEGIN
  SELECT RAISE(ABORT, 'historico_imutavel');
END;
CREATE TRIGGER IF NOT EXISTS fin_history_no_delete BEFORE DELETE ON fin_history
BEGIN
  SELECT RAISE(ABORT, 'historico_imutavel');
END;

INSERT OR IGNORE INTO settings (key, value) VALUES ('academy_name', NULL), ('setup_done', '0');

-- ---------- Gestão de Convites e Recuperação de Acesso (migração 016) ----------
CREATE TABLE access_invites (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('entry', 'recovery')),
  target_role TEXT NOT NULL CHECK (target_role IN ('admin', 'professor', 'student', 'guardian')),
  email TEXT NOT NULL CHECK (length(trim(email)) BETWEEN 5 AND 160),
  name TEXT CHECK (name IS NULL OR length(trim(name)) BETWEEN 2 AND 100),
  student_id TEXT REFERENCES students (id) ON DELETE CASCADE,
  guardian_name TEXT CHECK (guardian_name IS NULL OR length(trim(guardian_name)) BETWEEN 2 AND 100),
  guardian_email TEXT CHECK (guardian_email IS NULL OR length(trim(guardian_email)) BETWEEN 5 AND 160),
  staff_id TEXT REFERENCES staff (id) ON DELETE CASCADE,
  portal_account_id TEXT REFERENCES portal_accounts (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  reissued_from_id TEXT REFERENCES access_invites (id) ON DELETE SET NULL,
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  academy_id TEXT NOT NULL DEFAULT '00000000-0000-4000-8000-000000000001'
);
CREATE INDEX access_invites_email ON access_invites (email, created_at DESC);
CREATE INDEX access_invites_student ON access_invites (student_id, created_at DESC);
CREATE INDEX access_invites_status ON access_invites (used_at, revoked_at, expires_at);

-- ---------- SaaS Multi-Academia, Trial de 7 dias e Planos/Assinatura (migração 017) ----------
CREATE TABLE IF NOT EXISTS academies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  slug TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(slug)) BETWEEN 2 AND 80),
  primary_modality TEXT NOT NULL DEFAULT 'jiu-jitsu' CHECK (length(trim(primary_modality)) BETWEEN 2 AND 60),
  plan_code TEXT NOT NULL DEFAULT 'essencial' CHECK (plan_code IN ('free', 'essencial', 'pro', 'master')),
  subscription_status TEXT NOT NULL DEFAULT 'trialing' CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  trial_ends_at TEXT,
  pending_plan_code TEXT CHECK (pending_plan_code IS NULL OR pending_plan_code IN ('essencial', 'pro', 'master')),
  pending_billing_cycle TEXT CHECK (pending_billing_cycle IS NULL OR pending_billing_cycle IN ('monthly', 'yearly')),
  pending_requested_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS academies_status ON academies (subscription_status, trial_ends_at);

INSERT OR IGNORE INTO academies (id, name, slug, primary_modality, plan_code, subscription_status, billing_cycle, trial_ends_at)
VALUES ('00000000-0000-4000-8000-000000000001', 'Academia Padrão', 'academia-padrao', 'jiu-jitsu', 'pro', 'active', 'monthly', NULL);

CREATE TABLE IF NOT EXISTS academy_settings (
  academy_id TEXT NOT NULL REFERENCES academies (id) ON DELETE CASCADE,
  key TEXT NOT NULL CHECK (length(trim(key)) BETWEEN 1 AND 80),
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (academy_id, key)
);

CREATE INDEX IF NOT EXISTS staff_academy ON staff (academy_id);
CREATE INDEX IF NOT EXISTS audit_log_academy ON audit_log (academy_id);
CREATE INDEX IF NOT EXISTS students_academy ON students (academy_id);
CREATE INDEX IF NOT EXISTS classes_academy ON classes (academy_id);
CREATE INDEX IF NOT EXISTS lessons_academy ON lessons (academy_id);
CREATE INDEX IF NOT EXISTS agenda_exceptions_academy ON agenda_exceptions (academy_id);
CREATE INDEX IF NOT EXISTS portal_accounts_academy ON portal_accounts (academy_id);
CREATE INDEX IF NOT EXISTS checkin_requests_academy ON checkin_requests (academy_id);
CREATE INDEX IF NOT EXISTS crm_leads_academy ON crm_leads (academy_id);
CREATE INDEX IF NOT EXISTS crm_interactions_academy ON crm_interactions (academy_id);
CREATE INDEX IF NOT EXISTS crm_tasks_academy ON crm_tasks (academy_id);
CREATE INDEX IF NOT EXISTS stock_categories_academy ON stock_categories (academy_id);
CREATE INDEX IF NOT EXISTS stock_products_academy ON stock_products (academy_id);
CREATE INDEX IF NOT EXISTS stock_movements_academy ON stock_movements (academy_id);
CREATE INDEX IF NOT EXISTS grad_systems_academy ON grad_systems (academy_id);
CREATE INDEX IF NOT EXISTS grad_enrollments_academy ON grad_enrollments (academy_id);
CREATE INDEX IF NOT EXISTS grad_records_academy ON grad_records (academy_id);
CREATE INDEX IF NOT EXISTS grad_evaluations_academy ON grad_evaluations (academy_id);
CREATE INDEX IF NOT EXISTS notices_academy ON notices (academy_id);
CREATE INDEX IF NOT EXISTS events_academy ON events (academy_id);
CREATE INDEX IF NOT EXISTS comm_campaigns_academy ON comm_campaigns (academy_id);
CREATE INDEX IF NOT EXISTS comm_deliveries_academy ON comm_deliveries (academy_id);
CREATE INDEX IF NOT EXISTS comm_automation_runs_academy ON comm_automation_runs (academy_id);
CREATE INDEX IF NOT EXISTS fin_plans_academy ON fin_plans (academy_id);
CREATE INDEX IF NOT EXISTS fin_subscriptions_academy ON fin_subscriptions (academy_id);
CREATE INDEX IF NOT EXISTS fin_charges_academy ON fin_charges (academy_id);
CREATE INDEX IF NOT EXISTS fin_payments_academy ON fin_payments (academy_id);
CREATE INDEX IF NOT EXISTS fin_expense_recurrences_academy ON fin_expense_recurrences (academy_id);
CREATE INDEX IF NOT EXISTS fin_expenses_academy ON fin_expenses (academy_id);
CREATE INDEX IF NOT EXISTS fin_history_academy ON fin_history (academy_id);
CREATE INDEX IF NOT EXISTS access_invites_academy ON access_invites (academy_id);

-- Migração 018: Termo de Responsabilidade e PAR-Q digital (aceite no Portal, por aluno; registro imutável).
CREATE TABLE IF NOT EXISTS terms_acceptances (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  account_id TEXT REFERENCES portal_accounts (id) ON DELETE SET NULL,
  accepted_name TEXT NOT NULL CHECK (length(trim(accepted_name)) BETWEEN 2 AND 80),
  accepted_role TEXT NOT NULL CHECK (accepted_role IN ('aluno', 'responsavel')),
  terms_version TEXT NOT NULL CHECK (length(terms_version) BETWEEN 3 AND 20),
  parq_answers TEXT NOT NULL CHECK (json_valid(parq_answers)),
  health_status TEXT NOT NULL CHECK (health_status IN ('sem_restricao', 'com_restricao')),
  health_notes TEXT CHECK (health_notes IS NULL OR length(health_notes) <= 500),
  accepted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (student_id, terms_version)
);
CREATE INDEX IF NOT EXISTS terms_acceptances_student ON terms_acceptances (student_id, accepted_at DESC);
CREATE INDEX IF NOT EXISTS terms_acceptances_account ON terms_acceptances (account_id) WHERE account_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS terms_acceptances_imutavel BEFORE UPDATE ON terms_acceptances
BEGIN SELECT RAISE(ABORT, 'terms_acceptances_imutavel'); END;

CREATE TRIGGER students_free_limit_insert BEFORE INSERT ON students
WHEN NEW.status = 'ativo'
  AND EXISTS (SELECT 1 FROM academies WHERE id = NEW.academy_id AND plan_code = 'free')
  AND (SELECT count(*) FROM students WHERE academy_id = NEW.academy_id AND status = 'ativo') >= 40
BEGIN
  SELECT RAISE(ABORT, 'FREE_STUDENT_LIMIT');
END;

CREATE TRIGGER students_free_limit_activate BEFORE UPDATE OF status, academy_id ON students
WHEN NEW.status = 'ativo' AND (OLD.status <> 'ativo' OR OLD.academy_id <> NEW.academy_id)
  AND EXISTS (SELECT 1 FROM academies WHERE id = NEW.academy_id AND plan_code = 'free')
  AND (SELECT count(*) FROM students WHERE academy_id = NEW.academy_id AND status = 'ativo') >= 40
BEGIN
  SELECT RAISE(ABORT, 'FREE_STUDENT_LIMIT');
END;

CREATE TRIGGER academies_free_limit_switch BEFORE UPDATE OF plan_code ON academies
WHEN NEW.plan_code = 'free' AND OLD.plan_code <> 'free'
  AND (SELECT count(*) FROM students WHERE academy_id = NEW.id AND status = 'ativo') > 40
BEGIN
  SELECT RAISE(ABORT, 'FREE_STUDENT_LIMIT');
END;

CREATE TABLE invite_acceptance_guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

CREATE TRIGGER portal_links_same_academy BEFORE INSERT ON portal_links
WHEN NOT EXISTS (
  SELECT 1 FROM portal_accounts a JOIN students s ON s.academy_id = a.academy_id
  WHERE a.id = NEW.account_id AND s.id = NEW.student_id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;

CREATE TRIGGER portal_accounts_keep_link_academy BEFORE UPDATE OF academy_id ON portal_accounts
WHEN NEW.academy_id <> OLD.academy_id AND EXISTS (
  SELECT 1 FROM portal_links WHERE account_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;

CREATE TRIGGER students_keep_link_academy BEFORE UPDATE OF academy_id ON students
WHEN NEW.academy_id <> OLD.academy_id AND EXISTS (
  SELECT 1 FROM portal_links WHERE student_id = OLD.id
)
BEGIN
  SELECT RAISE(ABORT, 'PORTAL_ACADEMY_MISMATCH');
END;
