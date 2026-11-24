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
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('ok', 'denied', 'limit'))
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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

-- ---------- CRM, núcleo comercial (migração 007, NUMERAÇÃO PROVISÓRIA até a integração da base de casa) ----------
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
  CHECK ((lead_id IS NULL) <> (student_id IS NULL)),
  CHECK (done_by IS NULL OR done_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS crm_tasks_assignee ON crm_tasks (assignee_id, done_at, due_date);
CREATE INDEX IF NOT EXISTS crm_tasks_lead ON crm_tasks (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_tasks_student ON crm_tasks (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS crm_tasks_open ON crm_tasks (due_date, due_time) WHERE done_at IS NULL;

-- ---------- Produtos e estoque (migração 008, EST-01; numeração provisória) ----------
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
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

-- Etapas iniciais (CRM-01, D7). IDs fixos: iguais em db/schema.sql e nesta migração. Editáveis pelo administrador (CRM-04).
INSERT OR IGNORE INTO crm_stages (id, name, position, outcome) VALUES
  ('0c7a0000-0000-4000-8000-000000000001', 'Novo', 0, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000002', 'Contato feito', 10, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000003', 'Aula experimental agendada', 20, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000004', 'Aula experimental feita', 30, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000005', 'Negociação', 40, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000006', 'Matriculado', 90, 'ganho'),
  ('0c7a0000-0000-4000-8000-000000000007', 'Perdido', 100, 'perdido');

INSERT OR IGNORE INTO settings (key, value) VALUES ('academy_name', NULL), ('setup_done', '0');
