-- Reversão da migração 014 (módulo financeiro).
-- Remove apenas as tabelas fin_* (e, com elas, índices e gatilhos). Alunos, equipe, aulas e os demais módulos ficam intactos.
-- ATENÇÃO: apaga o histórico financeiro. Só com backup verificado e autorização (docs/operacao-banco.md).
DROP TABLE IF EXISTS fin_history;
DROP TABLE IF EXISTS fin_payments;
DROP TABLE IF EXISTS fin_charges;
DROP TABLE IF EXISTS fin_subscriptions;
DROP TABLE IF EXISTS fin_plans;
DROP TABLE IF EXISTS fin_expenses;
DROP TABLE IF EXISTS fin_expense_recurrences;
DROP TABLE IF EXISTS fin_expense_categories;
