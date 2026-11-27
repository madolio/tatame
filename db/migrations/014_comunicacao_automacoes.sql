-- Central de Comunicação e Automações (migração 014).
-- Comunicados gerais, segmentados, individuais e programados; caixa interna de mensagens (equipe, alunos e responsáveis);
-- arquitetura real de provedores (Tatame interno + conectores reais para e-mail e WhatsApp, sem simular envios externos);
-- automações configuráveis com idempotência por chave única e integração ao acompanhamento do CRM.
-- 100% aditiva sobre 000..013 (sem alterar tabelas existentes nem adicionar gatilhos em tabelas antigas).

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
  ran_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS comm_automation_runs_at ON comm_automation_runs (ran_at DESC);
CREATE INDEX IF NOT EXISTS comm_automation_runs_rule ON comm_automation_runs (automation_id, ran_at DESC);
