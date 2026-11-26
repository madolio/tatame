-- Eventos e campeonatos (migração 013).
-- Gestão operacional de eventos esportivos, categorias flexíveis, inscrições com vagas e lista de espera,
-- controle de presença no evento e registro de pódio/resultados integrados ao histórico do aluno.
-- Sem cobrança/pagamento nesta entrega. Sem alterar tabelas existentes (100% aditiva).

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
