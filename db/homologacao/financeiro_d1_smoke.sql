-- Fumaça do financeiro (migração 014) em D1 REAL de homologação. NÃO rodar em produção.
-- Roteiro: docs/financeiro-consolidacao.md §2. Rodar uma vez, num banco DESCARTÁVEL (os gatilhos de imutabilidade impedem apagar
-- as linhas criadas aqui; limpar = restaurar o banco ou aplicar db/rollbacks/014_financeiro.down.sql).
--
-- O que prova (e o SQLite local não prova, porque é o motor do D1 que decide):
--  1. ON CONFLICT (colunas) WHERE <índice parcial> DO NOTHING: a segunda geração da mesma competência não cria nada;
--  2. changes() logo depois de um INSERT ... DO NOTHING vale 0, então o histórico condicionado a "changes() = 1" NÃO entra;
--  3. os gatilhos de pagamento (soma ao pagar, subtrai ao estornar) disparam e mantêm fin_charges.paid_cents;
--  4. json_valid/json_extract no CHECK e nas leituras do histórico.
-- No fim, UMA linha de resultado: todas as colunas "c_*" devem ser 1 e "ok" deve ser 1.

INSERT INTO students (id, name, start_date, belt_since, degree_since)
  VALUES ('d1c00000-0000-4000-8000-000000000001', 'Aluno Homologacao', '2026-01-01', '2026-01-01', '2026-01-01');
INSERT INTO fin_plans (id, name, amount_cents, period) VALUES ('d1c00000-0000-4000-8000-0000000000a1', 'Plano Homologacao', 20000, 'mensal');
INSERT INTO fin_subscriptions (id, student_id, plan_id, amount_cents, period, due_day, start_date)
  VALUES ('d1c00000-0000-4000-8000-0000000000b1', 'd1c00000-0000-4000-8000-000000000001', 'd1c00000-0000-4000-8000-0000000000a1', 20000, 'mensal', 10, '2026-01-01');

-- 1ª geração da competência: cria a cobrança e o histórico.
INSERT INTO fin_charges (id, student_id, subscription_id, competence, kind, description, due_date, amount_cents)
  VALUES ('d1c00000-0000-4000-8000-0000000000c1', 'd1c00000-0000-4000-8000-000000000001', 'd1c00000-0000-4000-8000-0000000000b1', '2026-02', 'mensalidade', 'Mensalidade 02/2026', '2026-02-10', 20000)
  ON CONFLICT (subscription_id, competence) WHERE subscription_id IS NOT NULL DO NOTHING;
INSERT INTO fin_history (entity, entity_id, student_id, action, detail)
  SELECT 'cobranca', 'd1c00000-0000-4000-8000-0000000000c1', 'd1c00000-0000-4000-8000-000000000001', 'gerada', '{"competencia":"2026-02"}' WHERE changes() = 1;

-- 2ª geração (outro id, mesma competência): não cria; changes() = 0, então o histórico não entra.
INSERT INTO fin_charges (id, student_id, subscription_id, competence, kind, description, due_date, amount_cents)
  VALUES ('d1c00000-0000-4000-8000-0000000000c2', 'd1c00000-0000-4000-8000-000000000001', 'd1c00000-0000-4000-8000-0000000000b1', '2026-02', 'mensalidade', 'Mensalidade 02/2026', '2026-02-10', 20000)
  ON CONFLICT (subscription_id, competence) WHERE subscription_id IS NOT NULL DO NOTHING;
INSERT INTO fin_history (entity, entity_id, student_id, action, detail)
  SELECT 'cobranca', 'd1c00000-0000-4000-8000-0000000000c2', 'd1c00000-0000-4000-8000-000000000001', 'gerada', '{"competencia":"2026-02"}' WHERE changes() = 1;

-- Pagamento parcial (recibo calculado na hora, saldo conferido na própria escrita) e o gatilho soma ao pago.
INSERT INTO fin_payments (id, charge_id, student_id, amount_cents, method, paid_at, receipt_no, staff_id)
  SELECT 'd1c00000-0000-4000-8000-0000000000d1', c.id, c.student_id, 5000, 'pix', '2026-02-11', (SELECT coalesce(max(receipt_no), 0) + 1 FROM fin_payments), NULL
  FROM fin_charges c WHERE c.id = 'd1c00000-0000-4000-8000-0000000000c1' AND c.cancelled_at IS NULL AND c.paid_cents + 5000 <= c.amount_cents - c.discount_cents + c.surcharge_cents;
-- Guarda o pago logo após o pagamento numa linha de histórico (sem tabela temporária, que o D1 pode tratar diferente).
INSERT INTO fin_history (entity, entity_id, action, detail)
  SELECT 'pagamento', 'd1c00000-0000-4000-8000-0000000000d1', 'smoke_pago', json_object('v', paid_cents) FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1';

-- Estorno: o gatilho subtrai.
UPDATE fin_payments SET reversed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), reverse_reason = 'homologacao' WHERE id = 'd1c00000-0000-4000-8000-0000000000d1' AND reversed_at IS NULL;

SELECT
  (SELECT count(*) FROM fin_charges WHERE subscription_id = 'd1c00000-0000-4000-8000-0000000000b1' AND competence = '2026-02') AS charges,
  (SELECT count(*) FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada' AND json_extract(detail, '$.competencia') = '2026-02') AS gerada_hist,
  (SELECT json_extract(detail, '$.v') FROM fin_history WHERE action = 'smoke_pago') AS paid_after_pay,
  (SELECT paid_cents FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1') AS paid_after_reverse,
  (SELECT count(*) FROM fin_payments WHERE reversed_at IS NOT NULL) AS reversed,
  (SELECT count(*) FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c2') AS second_charge,
  (SELECT count(*) FROM fin_charges WHERE subscription_id = 'd1c00000-0000-4000-8000-0000000000b1' AND competence = '2026-02') = 1 AS c_idempotente,
  (SELECT count(*) FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada') = 1 AS c_changes_condiciona_historico,
  (SELECT json_extract(detail, '$.v') FROM fin_history WHERE action = 'smoke_pago') = 5000 AS c_gatilho_soma,
  (SELECT paid_cents FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1') = 0 AS c_gatilho_estorno,
  ((SELECT count(*) FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1' AND paid_cents = (SELECT coalesce(sum(amount_cents), 0) FROM fin_payments WHERE charge_id = 'd1c00000-0000-4000-8000-0000000000c1' AND reversed_at IS NULL))) = 1 AS c_saldo_consistente,
  (
    (SELECT count(*) FROM fin_charges WHERE subscription_id = 'd1c00000-0000-4000-8000-0000000000b1' AND competence = '2026-02') = 1
    AND (SELECT count(*) FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada') = 1
    AND (SELECT json_extract(detail, '$.v') FROM fin_history WHERE action = 'smoke_pago') = 5000
    AND (SELECT paid_cents FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1') = 0
  ) AS ok;
