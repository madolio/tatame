-- Migração 007 (NUMERAÇÃO PROVISÓRIA): CRM, núcleo comercial (CRM-02).
-- ATENÇÃO: a versão desenvolvida em casa (a5dd82f, com o Check-in) ainda não foi integrada e pode já usar o número 007.
-- Este arquivo será RENUMERADO na integração (renomear o arquivo e a reversão, e atualizar tools/db-synthetic.mjs e os testes
-- da cadeia). Não aplicar em staging nem em produção antes disso.
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS não é idempotente.
-- Ordem de publicação: pode ser aplicada ANTES do Worker que usa o CRM; o Worker atual não conhece estas tabelas e as ignora.
-- Reversão: db/rollbacks/007_crm.down.sql (apaga os dados do CRM; alunos, equipe, aulas e presenças não são tocados).
--
-- Modelo (docs/crm.md): a pessoa que treina tem UMA ficha, em students. O interessado (crm_leads) é um registro comercial à parte;
-- ao ser convertido ele APONTA para a ficha do aluno (student_id), e o histórico fica com o interessado. Nada é copiado nem apagado.
-- Nada aqui é presença: aula experimental é uma interação (crm_interactions), nunca uma linha de attendance.
-- Contato (contact_name/contact_relation) é só quem falou com a academia; NÃO é responsável legal nem financeiro.

-- Funil configurável. Exatamente uma etapa ativa de "ganho" e uma de "perdido"; as demais são etapas abertas.
CREATE TABLE crm_stages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 1000),
  outcome TEXT NOT NULL DEFAULT 'aberto' CHECK (outcome IN ('aberto', 'ganho', 'perdido')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX crm_stages_one_final ON crm_stages (outcome) WHERE active = 1 AND outcome IN ('ganho', 'perdido');
CREATE UNIQUE INDEX crm_stages_active_name ON crm_stages (name COLLATE NOCASE) WHERE active = 1;

CREATE TABLE crm_leads (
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
CREATE UNIQUE INDEX crm_leads_student ON crm_leads (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX crm_leads_list ON crm_leads (status, created_at DESC, id);
CREATE INDEX crm_leads_stage ON crm_leads (stage_id);
CREATE INDEX crm_leads_owner ON crm_leads (owner_id);
CREATE INDEX crm_leads_phone ON crm_leads (phone_digits) WHERE phone_digits IS NOT NULL;
CREATE INDEX crm_leads_email ON crm_leads (email) WHERE email IS NOT NULL;
CREATE INDEX crm_leads_referred ON crm_leads (referred_student_id) WHERE referred_student_id IS NOT NULL;

-- Conversão é definitiva: depois de convertido, o interessado não volta, não troca de aluno e não é apagado.
CREATE TRIGGER crm_leads_conversion_final BEFORE UPDATE OF status, student_id, converted_at ON crm_leads
WHEN OLD.status = 'convertido' AND (NEW.status IS NOT OLD.status OR NEW.student_id IS NOT OLD.student_id OR NEW.converted_at IS NOT OLD.converted_at)
BEGIN SELECT RAISE(ABORT, 'conversao_definitiva'); END;
CREATE TRIGGER crm_leads_converted_no_delete BEFORE DELETE ON crm_leads
WHEN OLD.status = 'convertido'
BEGIN SELECT RAISE(ABORT, 'interessado_convertido'); END;

-- Histórico de contatos (API na CRM-04: interações e movimentações no funil). Cada interação é de um interessado OU de um aluno, nunca dos dois.
-- Depois da conversão as interações continuam no interessado; a ficha do aluno as encontra por crm_leads.student_id.
CREATE TABLE crm_interactions (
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
CREATE INDEX crm_interactions_lead ON crm_interactions (lead_id, occurred_at) WHERE lead_id IS NOT NULL;
CREATE INDEX crm_interactions_student ON crm_interactions (student_id, occurred_at) WHERE student_id IS NOT NULL;

-- Retornos e lembretes (API na CRM-05). De um interessado OU de um aluno, nunca dos dois. Tarefa NÃO é presença nem histórico de aula.
-- Depois da conversão a tarefa continua no interessado; a ficha do aluno a encontra por crm_leads.student_id (nada é copiado).
-- Vencimento: data e, opcionalmente, horário LOCAIS da academia (America/Sao_Paulo). Sem horário = vence no fim do dia.
CREATE TABLE crm_tasks (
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
CREATE INDEX crm_tasks_assignee ON crm_tasks (assignee_id, done_at, due_date);
CREATE INDEX crm_tasks_lead ON crm_tasks (lead_id) WHERE lead_id IS NOT NULL;
CREATE INDEX crm_tasks_student ON crm_tasks (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX crm_tasks_open ON crm_tasks (due_date, due_time) WHERE done_at IS NULL;

-- Etapas iniciais (CRM-01, D7). IDs fixos: iguais em db/schema.sql e nesta migração. Editáveis pelo administrador (CRM-04).
INSERT INTO crm_stages (id, name, position, outcome) VALUES
  ('0c7a0000-0000-4000-8000-000000000001', 'Novo', 0, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000002', 'Contato feito', 10, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000003', 'Aula experimental agendada', 20, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000004', 'Aula experimental feita', 30, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000005', 'Negociação', 40, 'aberto'),
  ('0c7a0000-0000-4000-8000-000000000006', 'Matriculado', 90, 'ganho'),
  ('0c7a0000-0000-4000-8000-000000000007', 'Perdido', 100, 'perdido');
