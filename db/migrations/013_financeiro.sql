-- Migração 013: módulo financeiro (planos, assinaturas, cobranças, pagamentos, despesas e histórico).
-- Aplicar somente via `node tools/db.mjs migrate` (docs/operacao-banco.md). UMA vez: CREATE TABLE sem IF NOT EXISTS.
-- Ordem de publicação: aditiva sobre 000..012 (o código antigo ignora as tabelas novas). Sem as tabelas, o Worker novo responde
-- 501 nas rotas /api/fin/* e as demais telas continuam funcionando.
-- Reversão: db/rollbacks/013_financeiro.down.sql (remove só as tabelas fin_*; nada mais é tocado).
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

CREATE TABLE fin_plans (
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX fin_plans_name ON fin_plans (name COLLATE NOCASE);

-- Plano do aluno. Valor, desconto e periodicidade são copiados do plano na associação: mudar o plano depois não altera o que
-- já foi combinado com o aluno (o administrador pode aplicar o novo valor às assinaturas ativas, com histórico).
CREATE TABLE fin_subscriptions (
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
  CHECK (discount_cents <= amount_cents),
  CHECK ((status = 'encerrada') = (ended_at IS NOT NULL))
);
-- No máximo uma assinatura ativa do mesmo plano por aluno (o aluno pode ter planos diferentes ao mesmo tempo).
CREATE UNIQUE INDEX fin_subscriptions_active ON fin_subscriptions (student_id, plan_id) WHERE status = 'ativa';
CREATE INDEX fin_subscriptions_student ON fin_subscriptions (student_id, status);
CREATE INDEX fin_subscriptions_plan ON fin_subscriptions (plan_id, status);

-- Cobrança. Situação derivada: cancelada (cancelled_at), paga (paid_cents = total), parcial, vencida (due_date < hoje), aberta.
-- total = amount_cents - discount_cents + surcharge_cents.
CREATE TABLE fin_charges (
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
  CHECK (discount_cents <= amount_cents + surcharge_cents),
  CHECK (paid_cents <= amount_cents - discount_cents + surcharge_cents),
  CHECK ((kind = 'mensalidade') = (subscription_id IS NOT NULL AND competence IS NOT NULL)),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CHECK (cancelled_at IS NULL OR paid_cents = 0)
);
CREATE UNIQUE INDEX fin_charges_recurrence ON fin_charges (subscription_id, competence) WHERE subscription_id IS NOT NULL;
CREATE INDEX fin_charges_due ON fin_charges (due_date, cancelled_at);
CREATE INDEX fin_charges_student ON fin_charges (student_id, due_date);

-- Pagamento (baixa manual nesta entrega; source/external_ref preparam a integração com gateway, sem simular nenhuma).
CREATE TABLE fin_payments (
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
  CHECK ((reversed_at IS NULL) = (reverse_reason IS NULL))
);
CREATE INDEX fin_payments_charge ON fin_payments (charge_id);
CREATE INDEX fin_payments_paid ON fin_payments (paid_at, reversed_at);
CREATE INDEX fin_payments_student ON fin_payments (student_id, paid_at);

CREATE TRIGGER fin_payments_check BEFORE INSERT ON fin_payments
BEGIN
  SELECT RAISE(ABORT, 'pagamento_cobranca_invalida') WHERE NOT EXISTS (
    SELECT 1 FROM fin_charges c WHERE c.id = NEW.charge_id AND c.student_id = NEW.student_id AND c.cancelled_at IS NULL);
  SELECT RAISE(ABORT, 'pagamento_estornado_na_criacao') WHERE NEW.reversed_at IS NOT NULL;
END;
CREATE TRIGGER fin_payments_apply AFTER INSERT ON fin_payments
BEGIN
  UPDATE fin_charges SET paid_cents = paid_cents + NEW.amount_cents, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.charge_id;
END;
CREATE TRIGGER fin_payments_immutable BEFORE UPDATE ON fin_payments
WHEN OLD.reversed_at IS NOT NULL OR NEW.reversed_at IS NULL
  OR NEW.id IS NOT OLD.id OR NEW.charge_id IS NOT OLD.charge_id OR NEW.student_id IS NOT OLD.student_id
  OR NEW.amount_cents IS NOT OLD.amount_cents OR NEW.method IS NOT OLD.method OR NEW.paid_at IS NOT OLD.paid_at
  OR NEW.note IS NOT OLD.note OR NEW.receipt_no IS NOT OLD.receipt_no OR NEW.source IS NOT OLD.source
  OR NEW.external_ref IS NOT OLD.external_ref OR NEW.request_id IS NOT OLD.request_id OR NEW.staff_id IS NOT OLD.staff_id
  OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'pagamento_imutavel');
END;
CREATE TRIGGER fin_payments_reverse AFTER UPDATE OF reversed_at ON fin_payments
WHEN OLD.reversed_at IS NULL AND NEW.reversed_at IS NOT NULL
BEGIN
  UPDATE fin_charges SET paid_cents = paid_cents - OLD.amount_cents, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = OLD.charge_id;
END;
CREATE TRIGGER fin_payments_no_delete BEFORE DELETE ON fin_payments
BEGIN
  SELECT RAISE(ABORT, 'pagamento_imutavel');
END;
CREATE TRIGGER fin_charges_no_delete BEFORE DELETE ON fin_charges
BEGIN
  SELECT RAISE(ABORT, 'cobranca_imutavel');
END;
CREATE TRIGGER fin_charges_cancelled_final BEFORE UPDATE ON fin_charges
WHEN OLD.cancelled_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'cobranca_cancelada');
END;
CREATE TRIGGER fin_charges_identity BEFORE UPDATE ON fin_charges
WHEN NEW.id IS NOT OLD.id OR NEW.student_id IS NOT OLD.student_id OR NEW.subscription_id IS NOT OLD.subscription_id
  OR NEW.competence IS NOT OLD.competence OR NEW.kind IS NOT OLD.kind OR NEW.amount_cents IS NOT OLD.amount_cents
  OR NEW.request_id IS NOT OLD.request_id OR NEW.created_at IS NOT OLD.created_at
BEGIN
  SELECT RAISE(ABORT, 'cobranca_imutavel');
END;

CREATE TABLE fin_expense_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX fin_expense_categories_name ON fin_expense_categories (name COLLATE NOCASE);
INSERT INTO fin_expense_categories (id, name) VALUES
  ('f1a00000-0000-4000-8000-000000000001', 'Aluguel'),
  ('f1a00000-0000-4000-8000-000000000002', 'Água, luz e internet'),
  ('f1a00000-0000-4000-8000-000000000003', 'Salários e equipe'),
  ('f1a00000-0000-4000-8000-000000000004', 'Materiais e equipamentos'),
  ('f1a00000-0000-4000-8000-000000000005', 'Manutenção e limpeza'),
  ('f1a00000-0000-4000-8000-000000000006', 'Marketing'),
  ('f1a00000-0000-4000-8000-000000000007', 'Impostos e taxas'),
  ('f1a00000-0000-4000-8000-000000000008', 'Outros');

-- Despesa fixa que se repete todo mês (aluguel, salários): gera uma despesa por competência entre start_month e end_month.
CREATE TABLE fin_expense_recurrences (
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
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE fin_expenses (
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
  CHECK ((paid_at IS NULL) = (paid_method IS NULL)),
  CHECK (paid_at IS NULL OR cancelled_at IS NULL),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  CHECK ((recurrence_id IS NULL) = (competence IS NULL))
);
CREATE UNIQUE INDEX fin_expenses_recurrence ON fin_expenses (recurrence_id, competence) WHERE recurrence_id IS NOT NULL;
CREATE INDEX fin_expenses_due ON fin_expenses (due_date, cancelled_at);
CREATE INDEX fin_expenses_paid ON fin_expenses (paid_at);
CREATE TRIGGER fin_expenses_no_delete BEFORE DELETE ON fin_expenses
BEGIN
  SELECT RAISE(ABORT, 'despesa_imutavel');
END;
CREATE TRIGGER fin_expenses_cancelled_final BEFORE UPDATE ON fin_expenses
WHEN OLD.cancelled_at IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'despesa_cancelada');
END;

-- Histórico financeiro (quem, quando, o quê, valores antes/depois). Só acréscimo.
CREATE TABLE fin_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL CHECK (entity IN ('plano', 'assinatura', 'cobranca', 'pagamento', 'despesa', 'recorrencia', 'categoria')),
  entity_id TEXT NOT NULL,
  student_id TEXT REFERENCES students (id),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 2 AND 40),
  detail TEXT CHECK (detail IS NULL OR (json_valid(detail) AND length(detail) <= 2000)),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX fin_history_entity ON fin_history (entity, entity_id, id);
CREATE INDEX fin_history_student ON fin_history (student_id, id);
CREATE TRIGGER fin_history_no_update BEFORE UPDATE ON fin_history
BEGIN
  SELECT RAISE(ABORT, 'historico_imutavel');
END;
CREATE TRIGGER fin_history_no_delete BEFORE DELETE ON fin_history
BEGIN
  SELECT RAISE(ABORT, 'historico_imutavel');
END;
