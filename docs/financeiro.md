# Financeiro (FIN-01)

Branch `feat/financeiro` (worktree `C:\tatame-financeiro`), a partir de `7f914ee` (turmas e matrículas, que contém a release
`f752a8d`). Migração **013** (`db/migrations/013_financeiro.sql`, reversão em `db/rollbacks/013_financeiro.down.sql`).
Nada foi aplicado em banco remoto.

## 1. O que a academia faz com ele

| Área | Na tela | Regras |
|---|---|---|
| Planos | Financeiro › Planos | Valor por período, periodicidade (mensal, bimestral, trimestral, semestral, anual), duração opcional (meses), dia de vencimento (1–28), ativo/inativo. Reajuste com opção de aplicar às assinaturas ativas. Histórico com valor antes/depois. |
| Plano do aluno | Ficha › Financeiro | Associa plano (valor, desconto e periodicidade copiados na associação), início, término (calculado pela duração), dia de vencimento, observação. Mudar valor/desconto exige motivo. Encerrar exige motivo. Um plano ativo igual por aluno; planos diferentes podem coexistir. |
| Mensalidades | Visão geral › "Lançamentos de <mês> a gerar" | Prévia (quem, quanto, vencimento) e confirmação. Uma cobrança por (plano do aluno, mês): gerar de novo não duplica, nem com duas gerações simultâneas. Não gera para aluno trancado/inativo nem para plano isento (valor − desconto = 0). Gera o mês atual e o próximo pela tela (até 3 meses à frente pela API). |
| Cobrança avulsa | "+ Cobrança" / ficha | Taxas, exames, eventos. Idempotente (clique duplo não duplica). |
| Ajuste | Cobrança › Ajustar | Desconto, acréscimo (multa/juros combinados), vencimento e descrição, com motivo. O valor original nunca muda. Não deixa o total abaixo do já pago. |
| Cancelamento | Cobrança › Cancelar | Só sem pagamento ativo (estorne antes). Motivo obrigatório. Cancelada fica no histórico e não muda mais. |
| Pagamento | Cobrança › Registrar pagamento | Baixa manual: valor (parcial ou integral; sugere o saldo), forma (Pix, dinheiro, débito, crédito, transferência, boleto, outro), data (não futura), observação. Recibo numerado na hora (imprimir/salvar em PDF). |
| Estorno | Recibo › Estornar | Motivo obrigatório. O pagamento continua no histórico, marcado como estornado; o valor volta a ficar em aberto. Definitivo. |
| Inadimplência | Financeiro › Inadimplência | Total em atraso, alunos, atraso médio, taxa (em atraso ÷ total já vencido), faixas (até 15, 16–30, 31–60, mais de 60 dias), filtro por atraso mínimo, lista por aluno (toque abre a ficha na aba Financeiro) e histórico de regularização (pagamentos feitos depois do vencimento, 90 dias). |
| Despesas | Financeiro › Despesas | Avulsa ou fixa ("Repete todo mês": cria a recorrência e lança o mês). Categorias (8 padrão + próprias). Pagar, estornar pagamento (motivo), cancelar (motivo), editar enquanto não paga. Fixas: reajuste, pausa, último mês. |
| Fluxo de caixa | Financeiro › Fluxo de caixa | Por mês: entradas (pagamentos), saídas (despesas pagas), resultado, saldo acumulado (com saldo anterior ao período). Meses futuros: previsto (cobranças e despesas lançadas) + estimativa (planos ativos e despesas fixas ainda não gerados) e saldo projetado. Planilha CSV. Relatório do mês: por forma de pagamento e por categoria de despesa. |
| Painel | Financeiro › Visão geral | Recebido, previsto, em aberto do mês, em atraso (com taxa), despesas pagas, resultado, evolução de 12 meses, vencimentos dos próximos 7 dias, lançamentos pendentes de geração. |

Situação da cobrança (derivada, nunca gravada): cancelada, paga, vencida (inclui parcialmente paga), parcial, aberta ("a vencer").

## 2. Garantias (no banco, valem para qualquer caminho de escrita)

- Valores em centavos inteiros. Nenhum dado de cartão é recebido ou guardado.
- `fin_charges.paid_cents` só muda pelos gatilhos de `fin_payments` (inserir soma; estornar subtrai). `CHECK` impede pago acima do
  total; gatilho impede pagar cobrança cancelada ou de outro aluno. O teste confere a cada etapa que pago = soma dos pagamentos não estornados.
- Pagamento: não se apaga nem se edita (só o estorno, uma vez). Cobrança: não se apaga; valor original, aluno, plano e competência
  não mudam; cancelada não muda. Despesa: não se apaga; cancelada não muda. `fin_history`: só acréscimo.
- Idempotência: índice único (assinatura, competência) e (recorrência, competência) + `ON CONFLICT DO NOTHING`; `request_id` único
  em cobrança avulsa, pagamento e despesa. Número de recibo único (repetição automática em corrida).
- Concorrência: escritas com condição (`updated_at`, saldo) no mesmo batch; histórico e auditoria só entram se a escrita entrou.
- Aluno com plano, cobrança ou histórico financeiro não é excluído (bloqueio `financeiro` na exclusão segura P3-3; o banco também
  recusa por FK sem cascata). Marcar como inativo.

## 3. Permissões e isolamento

- Todas as rotas `/api/fin/*` (consulta inclusive) são **só do administrador**. Professor: 403 + `action_denied` (`fin_admin`).
  A tela some para o professor (sem atalho em Ajustes, sem aba na ficha).
- Cada academia tem o próprio D1 (arquitetura atual): nenhum dado financeiro atravessa academias. Testado com três bancos.
- Auditoria (`audit_log`): só ids, ação e contagens (`fin_plan_saved`, `fin_subscription_saved`, `fin_charge_saved`, `fin_generated`,
  `fin_payment_saved`, `fin_expense_saved`, `fin_exported`). Valores, motivos e textos ficam em `fin_history`.
- Anonimização (cópia de staging): textos livres substituídos, valores e datas mantidos; gatilhos suspensos só na cópia e recriados.

## 4. Preparação para gateway (não implementado, nada simulado)

- `fin_payments.source` (`manual` | `gateway`) e `external_ref` (id da transação no provedor, único); `fin_charges.external_ref`
  (id do boleto/link/Pix no provedor, único).
- Caminho futuro: webhook do provedor → validação de assinatura → `INSERT` em `fin_payments` com `source = 'gateway'` e
  `external_ref` (idempotente pelo índice único). Os gatilhos já mantêm o saldo e recusam pagamento acima do devido.

## 5. API

`GET /api/fin/overview?from&to` · `POST /api/fin/generate {competence, dry_run}` · `GET|POST /api/fin/plans` · `PUT /api/fin/plans/:id {..., apply_to_active}` ·
`GET /api/fin/plans/:id/history` · `GET|POST /api/fin/subscriptions` · `PUT /api/fin/subscriptions/:id {..., reason}` · `POST /api/fin/subscriptions/:id/end {reason, end_date}` ·
`GET /api/fin/charges?status&q&student&competence&from&to&limit&offset` · `POST /api/fin/charges` · `GET|PUT /api/fin/charges/:id` · `POST /api/fin/charges/:id/cancel` ·
`GET|POST /api/fin/payments` · `GET /api/fin/payments/:id` (recibo) · `POST /api/fin/payments/:id/reverse` · `GET /api/fin/delinquency?min_days&q` ·
`GET|POST /api/fin/expense-categories` · `PUT /api/fin/expense-categories/:id` · `GET|POST /api/fin/expenses` · `PUT /api/fin/expenses/:id` ·
`POST /api/fin/expenses/:id/(pay|unpay|cancel)` · `GET /api/fin/expenses/:id/history` · `PUT /api/fin/expense-recurrences/:id` ·
`GET /api/fin/cashflow?from&to` · `GET /api/fin/cashflow.csv` · `GET /api/fin/report?month` · `GET /api/fin/students/:id`.

## 6. Testes

- `tests/financeiro.mjs` (no `npm test`): regras, consistência, idempotência e corridas, permissões, CSRF, 501 sem a migração,
  isolamento, exclusão segura, anonimização.
- `tests/e2e_financeiro.mjs` (`npm run test:e2e:financeiro`): fluxo completo no Chrome em 360px e 1280px.
- Atualizados para a cadeia 000–013: `schema_check`, `migration`, `db_migrate`, `db_synthetic`, `backup`, `backup_key`,
  `portal_schema`, `permissions` (matriz com todas as rotas), `sw_offline` (PWA 17).

## 7. O que ainda falta

- Portal do Aluno: o aluno ainda não vê as próprias mensalidades e recibos.
- Geração automática (agendada) das mensalidades: hoje é um toque na visão geral (o Pages não tem tarefa agendada; exigiria um
  Worker com Cron Trigger).
- Multa e juros automáticos por atraso (hoje: acréscimo manual com motivo).
- Envio de cobrança/recibo por WhatsApp ou e-mail.
- Integração com gateway (Pix/boleto/cartão), conciliação bancária e emissão de nota fiscal.
- Pró-rata na entrada no meio do mês e reajuste agendado.
- Ensaio em D1 real (só testado em `node:sqlite`; o `workerd` não roda nesta máquina). Roteiro pronto em `db/homologacao/financeiro_d1_smoke.sql` e `docs/financeiro-consolidacao.md` §3; só com autorização.
- Consolidação: a migração 013 conflita em número com `013_eventos_campeonatos` (proposta: Financeiro → 014) e o Portal do Aluno ainda não mostra mensalidades e recibos. Plano em `docs/financeiro-consolidacao.md` §2 e §4.
