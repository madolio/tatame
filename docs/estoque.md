`# Produtos e estoque (EST-01)
`
`Estado: implementado na branch `crm-02-nucleo` (migração **008, numeração provisória**). Nada publicado, nenhuma migração
`aplicada fora do ambiente local.
`
`O módulo controla **quantidade** de materiais da academia: quimonos, faixas, camisetas, luvas, protetores, equipamentos,
`garrafas. Não há preço, venda, cobrança, pagamento, caixa, fornecedor nem contas a pagar ou receber. Entrega a aluno é saída de
`estoque, não venda.
`
`## 1. Onde fica
`
`- **Ajustes › Produtos e estoque** (\`#estoque\`). A navegação principal (6 itens, que no celular é a barra inferior) não ganhou
`  item; nas telas do estoque a aba Ajustes fica acesa.
`- **Abas:** Visão geral (\`#estoque\`), Produtos (\`#estoque/produtos\`) e Movimentações (\`#estoque/movimentacoes\`).
`- **Produto:** \`#produto/<id>\`, com as variações, o saldo e o histórico.
`- **Ficha do aluno, aba Materiais:** materiais recebidos e o botão "Entregar material". Fica separada de Presenças, de
`  Acompanhamento (tarefas e CRM) e do Portal.
`
`## 2. Banco (migração 008)
`
`| Tabela | Para quê | Regras |
`|---|---|---|
`| \`stock_categories\` | categorias da academia | nome único (sem diferenciar maiúsculas), ativa ou inativa |
`| \`stock_products\` | produto (o "quimono") | nome único; descrição e categoria opcionais; ativo ou inativo; autor; criação e atualização |
`| \`stock_variants\` | variação (A2, M, Azul) | identificação única no produto; tamanho, cor e SKU opcionais (SKU único quando informado); mínimo; **saldo \`qty\` >= 0**; ativa ou inativa |
`| \`stock_movements\` | toda mudança de saldo | entrada ou saída, motivo, quantidade de 1 a 100.000, **saldo anterior e posterior**, observação, aluno (entrega), correção de (id), \`request_id\` único, responsável, data e hora |
`
`- **Saldo:** fica na própria variação (uma linha por variação). Toda mudança passa por uma movimentação gravada no mesmo batch.
`- **Movimentação:** o banco confere a conta (anterior ± quantidade = posterior), o sentido do motivo, que entrega tem aluno, que
`  ajuste e correção têm justificativa e que uma movimentação tem no máximo uma correção.
`- **Imutável:** gatilhos impedem alterar os fatos de uma movimentação ou apagá-la. A observação, texto livre, só é trocada na
`  cópia anonimizada de staging.
`- **Integridade:** chaves estrangeiras com \`RESTRICT\`. Produto com variações, variação com movimentações e aluno com entregas não
`  se apagam.
`- **Índices:** por variação e data, por aluno, por data, por \`request_id\` e por correção, além dos de unicidade.
`- **Isolamento:** cada academia tem o próprio banco (D1). O teste usa dois bancos e confere que nada cruza.
`- **Rollback:** \`db/rollbacks/008_estoque.down.sql\`. Apaga o estoque inteiro, então só se usa com backup e decisão explícita.
`- **Cadeia de testes:** \`db/schema.sql\` espelha a 008, e a migração entra na cadeia de testes do schema, do backup, do banco
`  sintético e da reversão.
`- **Numeração:** a 008 não supõe ser a última. Na integração com a base principal (\`a5dd82f\`) ela pode ganhar outro número.
`- **Anonimização:** nomes do catálogo passam pela varredura; a observação da movimentação e a descrição do produto são
`  substituídas; quantidades, saldos, motivos, datas e ids ficam.
`- **Imagem:** a infraestrutura atual não tem armazenamento de arquivos (nenhum bucket ligado ao Worker). Fica de fora.
`
`## 3. Movimentações
`
`| Tipo | Motivo (\`kind\`) | Quem pode |
`|---|---|---|
`| Entrada | \`compra\` (compra ou reposição), \`devolucao\` | administrador e professor |
`| Entrada | \`ajuste_entrada\` (justificativa obrigatória) | administrador |
`| Entrada | \`saldo_inicial\` (só no cadastro da variação) | administrador |
`| Saída | \`entrega\` (a um aluno existente), \`uso_interno\`, \`perda\` (perda ou avaria) | administrador e professor |
`| Saída | \`ajuste_saida\` (justificativa obrigatória) | administrador |
`| Contrária à original | \`correcao\` (justificativa obrigatória) | administrador |
`
`**Atomicidade.** A linha da movimentação é inserida com \`INSERT ... SELECT v.qty, v.qty ± n\`, com a condição de saldo
`suficiente e de variação e produto ativos. O saldo é atualizado no mesmo batch, e só se a linha entrou. Duas movimentações
`simultâneas são duas transações: a segunda já vê o saldo alterado pela primeira e, sem saldo, não grava nada (409). Se o saldo
`negativo ainda assim chegasse ao banco, o \`CHECK\` também recusa.
`
`**Idempotência.** A tela gera um \`request_id\` ao abrir o formulário.
`- Repetir a mesma requisição devolve a movimentação já gravada (200, \`replay\`), e o saldo não muda de novo.
`- O mesmo id com outro conteúdo ou de outra pessoa recebe 409.
`- Duas cópias simultâneas: o índice único deixa uma só gravar.
`
`**Ajuste.** Exige justificativa e guarda o saldo anterior e o posterior. A tela manda também o saldo que mostrou
`(\`expected_qty\`): se alguém mexeu antes, a resposta é 409 com o saldo atual.
`
`**Correção.** Nada se apaga. A correção é uma movimentação no sentido contrário, com a mesma quantidade e o motivo, apontando para
`a original.
`- A original continua no histórico, marcada como corrigida.
`- Correção não se corrige, e saldo inicial não se corrige (para ele, faça um ajuste).
`- A correção de uma entrega devolve o item ao estoque e aparece na ficha do aluno.
`
`**Estoque baixo.** Uma variação está baixa quando o saldo está no mínimo dela ou abaixo (mínimo maior que 0). Está sem estoque com
`saldo 0. Só contam variações e produtos ativos.
`
`## 4. Entrega ao aluno
`
`- **Na tela:** aluno existente, produto, variação, quantidade, observação opcional e quem entregou (a sessão).
`- **Efeito:** baixa no estoque na mesma transação, e a entrega aparece na aba Materiais.
`- **O que não faz:** não cria aluno, conta ou convite do Portal, presença, cobrança ou pagamento, e não mexe em dado financeiro.
`  O contato do aluno não é tratado como responsável.
`- **Exclusão de aluno:** aluno que recebeu material não pode ser excluído (409, a tela oferece inativar), porque o histórico do
`  estoque fica.
`
`## 5. API
`
`Exige sessão da equipe, e as escritas exigem o cabeçalho \`x-tatame\` (CSRF). O Portal recebe 401 e sem sessão é 401.
`
`| Rota | Quem | O que faz |
`|---|---|---|
`| \`GET /api/stock/categories\` | os dois perfis | categorias (com número de produtos) |
`| \`POST /api/stock/categories\`, \`PUT /api/stock/categories/:id\` | administrador | criar, renomear, ativar ou inativar |
`| \`GET /api/stock/products\` | os dois perfis | lista (\`q\` em nome, variação e SKU; \`category\`; \`status\`; \`stock\` = baixo, zerado ou alerta) |
`| \`POST /api/stock/products\` | administrador | produto com variações e saldo inicial (sem variação: uma, "Único") |
`| \`GET /api/stock/products/:id\` | os dois perfis | produto e variações com saldo e situação |
`| \`PUT /api/stock/products/:id\` | administrador | nome, descrição, categoria, ativo |
`| \`POST /api/stock/products/:id/variants\` | administrador | nova variação (com saldo inicial) |
`| \`PUT /api/stock/variants/:id\` | administrador | identificação, tamanho, cor, SKU, mínimo, ativa (o saldo não se edita) |
`| \`GET /api/stock/movements\` | os dois perfis | histórico (\`product\`, \`variant\`, \`category\`, \`student\`, \`staff\`, \`direction\`, \`kind\`, \`from\`, \`to\`, \`limit\`, \`offset\`) |
`| \`POST /api/stock/movements\` | ver a seção 3 | entrada, saída, entrega ou ajuste |
`| \`POST /api/stock/movements/:id/correct\` | administrador | correção |
`| \`GET /api/stock/overview\` | os dois perfis | indicadores, entradas e saídas do período (padrão: 30 dias), reposição e últimas movimentações |
`| \`GET /api/students/:id/materials\` | os dois perfis | materiais recebidos pelo aluno |
`
`## 6. Permissões
`
`| Ação | Administrador | Professor |
`|---|---|---|
`| Consultar estoque, produtos, histórico e materiais do aluno | sim | sim |
`| Entrada (compra, devolução) | sim | sim |
`| Saída (uso interno, perda) | sim | sim |
`| Entrega a aluno | sim | sim |
`| Categorias, produtos e variações (inclui saldo inicial) | sim | não (403, \`action_denied\` \`stock_admin\`) |
`| Ajuste e correção | sim | não (403, \`action_denied\` \`stock_adjust\`) |
`
`A tela esconde o que a pessoa não pode, mas quem decide é a API. Nada disso cria ou altera contas da equipe.
`
`**Auditoria:** criação e edição de categoria, produto e variação, além de ajuste e correção, ficam no \`audit_log\` (ids, campos,
`motivo e quantidade; nunca nomes de produto, observações ou dados do aluno). Entradas, saídas e entregas comuns ficam registradas
`na própria \`stock_movements\`, que não se altera nem se apaga.
`
`## 7. Testes
`
`- **API:** \`tests/estoque.mjs\` (no \`npm test\`) cobre catálogo, variações, saldo inicial, entradas e saídas, saldo negativo,
`  corrida real (barreira no batch), idempotência, ajuste, correção, entrega, ficha do aluno, permissões, CSRF, Portal,
`  isolamento, integridade referencial, imutabilidade, rollback, anonimização e auditoria.
`- **E2E:** \`tests/e2e_estoque.mjs\` (\`npm run test:e2e:estoque\`), no celular a 390px e no desktop.
`- **Demais suítes:** matriz de permissões, catálogo de auditoria e a cadeia de migrações (schema, backup, banco sintético e
`  reversão) incluem a 008.
`
`## 8. Limitações
`
`- Sem imagem de produto (falta armazenamento de arquivos).
`- Saldo é só uma contagem: não há lote, validade, local de armazenamento nem custo.
`- A lista de alunos para entrega é a da tela (alunos ativos); o aluno inativo não aparece no seletor, mas a API aceita qualquer
`  aluno existente.
`- A visão geral não aparece no Painel. O acesso é pelos Ajustes e pela ficha do aluno.
`- A numeração 008 é provisória até a integração com a base principal.
