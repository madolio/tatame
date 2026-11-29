# Portal: mensalidades e recibos, e o login único

## Login

Existe **um só fluxo de login**: `web/acesso.js` (sobrescreve `window.renderLogin` e `window.renderReset`). O bloco antigo que
`web/app.js` ainda carregava foi removido (código morto), e o `app.js` continua chamando `renderLogin` em tempo de execução
(401, sair, inicialização). Autenticação, recuperação de senha, convites e permissões não mudaram. A identidade Tatame
(selo "T", classe `.mark`, preto e vermelho) está integrada nessa tela. Teste: `npm run test:e2e:login` (Admin, Professor,
Aluno e Família; convite, recuperação, erro de senha; 360 px e 1280 px).

## Mensalidades e recibos (somente leitura)

O Aluno e o Responsável veem, em **Mensalidades** no Portal, o resumo (em aberto, em atraso, próximo vencimento), as cobranças
e os pagamentos, e abrem o recibo (imprimir ou salvar em PDF). Mensagem fixa: pagamento é feito na academia.

- Não há botão de pagar, nada inicia operação financeira e nenhuma cobrança existente é alterada.
- **Desligado por padrão.** A academia liga em Financeiro, aba Planos, cartão do Portal (`PUT /api/fin/portal-settings`,
  gravado em `settings.fin_portal_visible` e auditado como `fin_portal_visibility`).
- Rotas: `GET /api/portal/students/:id/finance` e `.../finance/receipts/:paymentId`. O `:id` é conferido contra `me.students`
  (aluno de outra conta e inexistente recebem o mesmo 404). Resposta é uma projeção fechada: sem nome da equipe, motivos,
  histórico interno, `request_id` ou `external_ref`. Cobrança cancelada e pagamento estornado não aparecem.
- Sem a migração do financeiro ou com o interruptor desligado, a rota responde 501 e o Portal não mostra o cartão nem a página.
- Nenhuma migração nova: usa as tabelas `fin_*`.

Testes: `tests/portal_financeiro.mjs` (projeção, isolamento, interruptor), `tests/e2e_portal_financeiro.mjs` (360 e 1280 px, família
com dois filhos, recibo, impressão), `tests/permissions.mjs` (rotas novas).

## Decisões de produto ainda em aberto

1. Mostrar o valor em atraso ao próprio aluno (hoje mostra, sem tom de cobrança).
2. Check-in de aluno inadimplente (o Tatame não bloqueia por dívida).
3. Menor de idade: o recibo sai no nome do aluno; não há campo de responsável pagador.
4. Pagamento online: fora do escopo enquanto não houver gateway.

## Pendências

Validação em aparelho físico, impressão do recibo em impressora real e revisão independente. Detalhes de staging: `docs/staging-d1-preparacao.md`.
