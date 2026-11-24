# Graduação e evolução técnica por modalidade (GRD-01)

Estado: implementado na branch `crm-02-nucleo` (migração **009, numeração provisória**). Nada publicado, nenhuma migração
aplicada fora do ambiente local.

A academia configura o sistema de faixas de cada modalidade (jiu-jitsu, judô, karatê ou qualquer outra) e acompanha a
trajetória de cada aluno: graduação atual, promoções, avaliações técnicas e indicadores. Nenhuma sequência de faixas está
fixa no código.

## 1. Convivência com a graduação de jiu-jitsu existente

O Tatame já tinha uma graduação de jiu-jitsu: faixa e graus no cadastro do aluno (`students.belt`, `students.degrees`), a tabela
`promotions`, os critérios de `rules` e a lista de "aptos" do Painel. **Nada disso muda.**

- A aba **Graduação** da ficha, o Painel, o Portal do Aluno e os critérios continuam usando essa graduação.
- A GRD-01 é um módulo **separado**. Fica na aba **Evolução** da ficha e em Ajustes › Graduação por modalidade.
- Um aluno de jiu-jitsu pode ter a faixa do cadastro e também uma trajetória num sistema de jiu-jitsu da GRD-01. As duas não se
  sincronizam.
- Unificar as duas é uma decisão para depois, porque mexe no Portal, nos critérios de "aptos" e no currículo de técnicas.

## 2. Onde fica

- **Ajustes › Graduação por modalidade** (`#graduacao`). A navegação principal (6 itens, a barra inferior do celular) não
  ganhou item; nas telas da graduação a aba Ajustes fica acesa.
- **Abas:**

  | Aba | Endereço | Conteúdo |
  |---|---|---|
  | Visão geral | `#graduacao` | indicadores do período |
  | Histórico | `#graduacao/historico` | registros de graduação |
  | Avaliações | `#graduacao/avaliacoes` | avaliações realizadas e agendadas |
  | Sistemas | `#graduacao/sistemas` | sistemas de graduação |

- **Sistema:** `#grad-sistema/<id>`, com as faixas na ordem de progressão e os critérios. O administrador configura nessa tela.
- **Ficha do aluno, aba Evolução:** uma trajetória por sistema, com:
  - faixa e grau atuais;
  - data da última graduação e quem a registrou;
  - informação de apoio;
  - observações técnicas;
  - histórico e avaliações;
  - as ações Promover, Avaliar, Agendar e Incluir em uma modalidade.

## 3. Banco (migração 009)

| Tabela | Para quê | Regras |
|---|---|---|
| `grad_systems` | modalidade e nome do sistema | único por modalidade e nome (sem diferenciar maiúsculas); descrição; ativo ou inativo |
| `grad_levels` | faixa ou nível | ordem (`position`, única no sistema), graus (0 a 10), cor e segunda cor (`#rrggbb`), ativa ou inativa |
| `grad_criteria` | critérios de avaliação do sistema | nome único no sistema; descrição; ativo ou inativo; nenhum é obrigatório |
| `grad_enrollments` | trajetória: graduação vigente do aluno no sistema | uma por aluno e sistema; faixa, grau, data (`since`), registro vigente (`record_id`), `version`, observações técnicas |
| `grad_records` | cada mudança da graduação | `inicial`, `promocao` ou `correcao`; origem e destino (faixa, grau, nome e ordem **como eram no registro**), salto, justificativa, observação, data efetiva, registro anterior, registro corrigido, `request_id`, responsável |
| `grad_evaluations` | avaliação técnica | `agendada`, `realizada`, `cancelada` ou `anulada`; data prevista ou data, avaliador, faixa na data, resultado, observações, próximos pontos, motivo do cancelamento |
| `grad_evaluation_scores` | nota de cada critério avaliado | nota de 1 a 5 e/ou comentário; nome do critério na avaliação |

O banco garante:

- **Sem regressão:** uma promoção sobe sempre (`CHECK`: a ordem da faixa de destino, ou o grau na mesma faixa, é maior).
- **Justificativa:** salto e correção sem justificativa são recusados (`CHECK`).
- **Consistência:**
  - a faixa da trajetória e dos registros é do mesmo sistema;
  - o grau existe na faixa;
  - diminuir os graus de uma faixa não pode deixar um aluno com um grau que não existe mais (gatilhos).
- **Histórico preservado (gatilhos):**
  - registros de graduação não se alteram nem se apagam;
  - avaliações realizadas, canceladas e anuladas não mudam, a não ser na transição de realizada para anulada;
  - notas de critério não mudam nem se apagam, e só entram numa avaliação realizada, até o número de critérios declarado nela;
  - textos livres (observação, justificativa, próximos pontos, motivo, comentário) só podem virar `'[anonimizado]'`, o valor da
    cópia anonimizada de staging;
  - no cancelamento e na anulação, quem cancelou (`cancelled_by`) e quando (`cancelled_at`) só se gravam na própria transição.
    Anonimizar o motivo não libera esses dois campos, e `'[anonimizado]'` não cria motivo onde não havia.
- **Integridade:** chaves estrangeiras com `RESTRICT`. Sistema com faixas, faixa usada e aluno com trajetória não se apagam.
- **Isolamento:** cada academia tem o próprio banco (D1). O teste usa dois bancos e confere que nada cruza.
- **Rollback:** `db/rollbacks/009_graduacao.down.sql` apaga só as tabelas `grad_*`. A graduação antiga, os alunos e o estoque
  ficam. Só se usa com backup e decisão explícita.
- **Cadeia:** `db/schema.sql` espelha a 009, e ela entra nos testes de schema, backup, banco sintético e reversão. A 009 não supõe
  ser a última migração: na integração com a base principal (`a5dd82f`), pode ganhar outro número.
- **Anonimização:**
  - nomes de modalidade, sistema, faixa e critério passam pela varredura de vazamento;
  - descrições, observações, justificativas, próximos pontos, motivos e comentários são substituídos;
  - ids, faixas, graus, datas, resultados e notas ficam.
- **Sem dados novos:** a migração não cria sistema, faixa, trajetória, presença, aluno nem acesso.

## 4. Configuração

- **Quem configura:** só o administrador cria e edita sistemas, faixas, a ordem de progressão e os critérios.
- **Modelos:** o formulário oferece "Jiu-jitsu adulto", "Jiu-jitsu infantil" e "Em branco". Modelo só preenche o formulário; tudo
  pode ser mudado antes de salvar.
- **Editar sem reescrever o histórico:** cada registro guarda o nome e a ordem da faixa de quando foi feito. Renomear,
  reordenar, mudar a cor ou inativar uma faixa vale para o que vier depois.
- **Faixa usada:** faixa com aluno, registro ou avaliação não se exclui (409); o caminho é inativar.
  - Faixa inativa sai da sequência das próximas promoções.
  - Quem já está nela continua.
- **Graus:** diminuir os graus de uma faixa abaixo do grau de um aluno é recusado (409 e gatilho).
- **Sistema inativo:** não recebe alunos, promoções nem avaliações novas. O histórico fica.

## 5. Trajetória e promoções

- **Inclusão:**
  - o aluno entra num sistema com a graduação que já tem (registro `inicial`, com a data);
  - pode ser qualquer faixa ativa: é o ponto de partida, não uma promoção;
  - um aluno pode estar em vários sistemas, cada um com a própria trajetória.
- **Etapas:** cada grau é uma etapa, e entrar numa faixa nova (com 0 grau) é outra.
  - Exemplo: azul com 2 de 4 graus → 3º grau (1 etapa), 4º grau (2), roxa (3).
  - Faixas inativas não contam.
- **Promoção normal:** para a próxima etapa, sem justificativa.
- **Salto:** para qualquer etapa além da próxima, como pular graus ou faixas.
  - É permitido, com justificativa obrigatória.
  - O registro fica marcado com `skipped`, e a auditoria guarda o número de etapas.
- **Regressão:** voltar ou repetir a graduação atual pelo fluxo normal é recusado (409), também para o administrador. Erro se
  corrige com correção.
- **Data efetiva:** não pode estar no futuro nem ser anterior à graduação atual.
- **Atomicidade e concorrência:**
  - o registro entra com `INSERT ... SELECT` a partir da trajetória, condicionado à versão lida e à ordem das faixas;
  - a trajetória só muda se o registro entrou, no mesmo batch;
  - duas promoções ao mesmo tempo: uma grava e a outra recebe 409.
  - A tela envia a versão que mostrou (`expected_version`). Se alguém mudou a graduação depois, a resposta é 409.
- **Idempotência:** a tela gera um `request_id` ao abrir o formulário. Vale para inclusão no sistema, promoção, correção e
  avaliação nova (na inclusão, a intenção é aluno, sistema, faixa, grau, data e observação, e o replay devolve só a trajetória,
  no mesmo formato do 201).
  - Repetir a requisição com o mesmo conteúdo devolve o registro já gravado (`replay`), sem registro, evento ou versão nova.
  - O "mesmo conteúdo" é a intenção inteira: na promoção e na correção, trajetória, destino, data efetiva, justificativa e
    observação; na avaliação, trajetória, situação, data (ou data prevista), avaliador, resultado, textos e notas dos critérios
    (em qualquer ordem). Também precisa ser a mesma pessoa.
  - O mesmo id com outro conteúdo, de outra pessoa ou em outra trajetória recebe 409, e nada é gravado.
  - Duas requisições iguais ao mesmo tempo: a segunda esbarra no índice único do `request_id` ou, se chegou depois de a
    primeira gravar, na versão da trajetória. Nos dois casos devolve o registro da primeira.
  - Avaliação criada como agendada e já registrada: repetir a criação devolve a mesma avaliação (avaliador e observações podem
    ter mudado no registro; a data prevista não).
- **Confirmação:** a tela mostra o resumo ("Azul 2º grau → Azul 3º grau, em …") antes de gravar.
- **Sem bloqueio nem promoção automática:**
  - idade, tempo na faixa, número de aulas, frequência e avaliações não bloqueiam nem promovem;
  - aparecem como informação de apoio: idade, tempo desde a última graduação, presenças desde então e última avaliação;
  - as presenças são só as **oficiais**, da chamada do Diário de Aula (`attendance`); check-in não conta e nada cria presença;
  - as turmas não estão ligadas às modalidades deste módulo, então as presenças contam todas as aulas com chamada do aluno.
- **Sem previsão:** não há previsão de graduação nem classificação de "apto" neste módulo.

## 6. Correção administrativa

- **Quem corrige:** só o administrador (403 e `action_denied` `grad_correct` para o professor), sempre com justificativa.
- **Como funciona:** a correção é um **registro novo**, ligado ao registro errado (`corrects_id`).
  - De: a graduação anterior ao erro.
  - Para: a graduação certa.
  - A data efetiva também pode ser corrigida.
- **O original:** fica idêntico no histórico, marcado como corrigido.
- **A graduação vigente:** passa a ser a corrigida, no mesmo batch.
- **Regressão:** a correção pode voltar a faixa. Por exemplo, uma promoção lançada por engano volta à graduação anterior; é o
  único caminho para isso.
- **Data sugerida:** a tela sugere voltar à graduação anterior e, nesse caso, a data efetiva do registro anterior (a data em
  que o aluno chegou àquela graduação). Escolhendo outra graduação, sugere a data do registro corrigido. A data escolhida pela
  pessoa (digitada ou pelo seletor, que em alguns celulares só dispara `change`) não é trocada, e a
  tela não aceita data anterior à do registro anterior (a API também recusa). Cada registro traz o
  anterior em `prev` (`id` e `effective_date`).
- **Limite:** só o registro vigente (o último da trajetória) se corrige, e cada registro uma vez. Para consertar um registro
  antigo, com outros registros depois dele, não se corrige por esta ferramenta: ela não reconstrói uma cadeia no meio.

## 7. Avaliações técnicas

- **Registro:** aluno e modalidade (pela trajetória), data, avaliador (membro ativo da equipe), critérios avaliados (nota de 1 a 5
  e/ou comentário), resultado, observações e próximos pontos de desenvolvimento.
- **Resultados:** aprovado, em desenvolvimento, reprovado ou avaliação inconclusiva.
- **Critérios:**
  - vêm do sistema e só os ativos entram;
  - nenhum é obrigatório: critério sem nota e sem comentário fica de fora;
  - sistema sem critérios tem avaliação só com resultado e observações.
- **Agendada:** tem data prevista e pode ser futura. Depois é registrada (vira realizada) ou cancelada com motivo.
  - Os dois perfis registram e cancelam.
  - Agendada com data passada aparece como atrasada.
- **Anulação:** só o administrador anula uma avaliação realizada, com motivo. Ela fica no histórico, com resultado e notas,
  marcada como anulada, e sai das contagens.
- **Faixa na data:** a avaliação guarda a faixa e o grau do aluno quando foi registrada.
- **Concorrência:** se o sistema for inativado entre a leitura e a gravação de uma avaliação nova, nada é gravado (nem as notas
  dos critérios, que só entram se a avaliação entrou no mesmo batch) e a resposta é 409. Duas pessoas registrando a mesma
  agendada ao mesmo tempo: uma vence, a outra recebe 409, e as notas são só as da vencedora.
- **Sem promoção:** avaliação **nunca promove**. A promoção é outra ação, explícita.

## 8. Indicadores

`GET /api/grad/overview`, na aba Visão geral:

- alunos por modalidade e por faixa (graduação vigente; total e ativos);
- promoções no período (pela data efetiva), quantos alunos e quantas com salto;
- correções e graduações iniciais no período;
- últimas graduações (promoções e correções);
- avaliações realizadas no período, por resultado (anuladas fora);
- avaliações agendadas pendentes e atrasadas, com as próximas.

Filtros: sistema, modalidade, faixa, professor (quem registrou ou o avaliador) e período (padrão: últimos 90 dias). O histórico e
as avaliações têm listas próprias com filtros e paginação.

**Faixa nas avaliações:** realizada e anulada guardam a faixa do dia da avaliação, e o filtro usa essa. Agendada (e cancelada
antes de acontecer) ainda não tem faixa gravada, e o filtro usa a faixa **atual** do aluno na trajetória, a mesma da distribuição
de alunos da tela. Vale no painel (`/api/grad/overview`) e na lista (`/api/grad/evaluations`).

## 9. API

Exige sessão da equipe, e as escritas exigem o cabeçalho `x-tatame` (CSRF). O Portal recebe 401, e sem sessão a resposta é 401.

| Rota | Quem | O que faz |
|---|---|---|
| `GET /api/grad/systems` | os dois perfis | sistemas com faixas (alunos em cada uma, se já foi usada) e critérios (`status` = ativos, inativos, todos) |
| `POST /api/grad/systems` | administrador | sistema com faixas (na ordem) e critérios |
| `GET`, `PUT /api/grad/systems/:id` | os dois perfis / administrador | detalhe; editar modalidade, nome, descrição, ativo |
| `POST /api/grad/systems/:id/levels` | administrador | faixa nova (no fim da sequência) |
| `PUT /api/grad/systems/:id/order` | administrador | nova ordem (lista completa de faixas) |
| `PUT`, `DELETE /api/grad/levels/:id` | administrador | editar nome, graus, cores, ativa; excluir só faixa nunca usada |
| `POST /api/grad/systems/:id/criteria`, `PUT /api/grad/criteria/:id` | administrador | critério novo; editar ou inativar |
| `POST /api/grad/enrollments` | os dois perfis | incluir aluno num sistema (registro inicial) |
| `GET /api/grad/enrollments/:id` | os dois perfis | trajetória, faixas, critérios ativos, etapas à frente (`ahead`), apoio, registros e avaliações |
| `PUT /api/grad/enrollments/:id/notes` | os dois perfis | observações técnicas |
| `POST /api/grad/enrollments/:id/promote` | os dois perfis | promoção (`level_id`, `degree`, `effective_date`, `justification`, `note`, `expected_version`, `request_id`) |
| `POST /api/grad/records/:id/correct` | administrador | correção do registro vigente |
| `GET /api/grad/records` | os dois perfis | histórico (`system`, `modality`, `level`, `staff`, `student`, `kind`, `from`, `to`, `limit`, `offset`) |
| `GET /api/grad/evaluations` | os dois perfis | avaliações (`system`, `modality`, `level`, `staff`, `student`, `status`, `result`, `from`, `to`, `limit`, `offset`) |
| `POST /api/grad/evaluations` | os dois perfis | avaliação realizada ou agendada |
| `POST /api/grad/evaluations/:id/record` | os dois perfis | registrar o resultado de uma agendada |
| `POST /api/grad/evaluations/:id/cancel` | os dois perfis (agendada) / administrador (realizada) | cancelar ou anular, com motivo |
| `GET /api/grad/overview` | os dois perfis | indicadores |
| `GET /api/students/:id/evolution` | os dois perfis | trajetórias do aluno com apoio, registros e avaliações, e sistemas em que ele ainda não está |

## 10. Permissões

| Ação | Administrador | Professor |
|---|---|---|
| Consultar sistemas, trajetórias, histórico, avaliações e indicadores | sim | sim |
| Incluir aluno num sistema | sim | sim |
| Promover (passo normal ou salto com justificativa) | sim | sim |
| Observações técnicas | sim | sim |
| Avaliar, agendar, registrar e cancelar avaliação agendada | sim | sim |
| Configurar sistemas, faixas, ordem e critérios | sim | não (403, `action_denied` `grad_admin`) |
| Corrigir registro de graduação | sim | não (403, `action_denied` `grad_correct`) |
| Anular avaliação realizada | sim | não (403, `action_denied` `grad_evaluation_annul`) |

Não há permissão individual por professor nesta etapa, e todos os professores acessam todos os alunos, como no resto do sistema.
A tela esconde o que a pessoa não pode, mas quem decide é a API. Nada aqui cria contas, acessos ou administradores.

**Auditoria:** os eventos `grad_*` estão em `docs/auditoria.md`. Guardam ids, campos alterados, número de etapas, se houve
salto e o resultado. Nunca guardam nomes de aluno, faixa, sistema ou critério, nem textos livres.

**Exclusão de aluno:** aluno com trajetória não pode ser excluído (409; a tela oferece inativar).

## 11. Testes

- **API:** `tests/graduacao.mjs` (no `npm test`, 163 verificações) cobre:
  - configuração por modalidade e aluno em duas modalidades;
  - promoção normal, salto com e sem justificativa, regressão (API e `CHECK`), data efetiva e idempotência;
  - duas promoções simultâneas (corrida real com barreira no batch);
  - idempotência em sequência e em corrida para promoção, correção e avaliação: mesma requisição (um registro), mesmo
    `request_id` com outro conteúdo, outra pessoa ou outra trajetória (409);
  - idempotência da inclusão no sistema (sequência e corrida) e corrida na correção com mesmo `request_id` e conteúdo diferente;
  - avaliação com critérios com o sistema inativado no meio (409, sem nota órfã) e registro simultâneo da mesma agendada;
  - filtro de faixa com avaliações agendadas, no painel e na lista, e com canceladas (`status=cancelada&level=...`);
  - gatilho de imutabilidade do cancelamento (motivo anonimizado sem mexer em quem e quando);
  - correção vinculada, com o original idêntico;
  - avaliações em todos os estados e ausência de promoção automática por frequência ou avaliação;
  - configuração sem reescrever o histórico, indicadores e filtros, e a ficha;
  - permissões, CSRF, Portal e isolamento;
  - integridade, imutabilidade, anonimização, rollback e auditoria;
  - a graduação de jiu-jitsu antiga intacta.
- **E2E:** `tests/e2e_graduacao.mjs` (`npm run test:e2e:graduacao`), 15 passos: administrador no desktop (1280x800) e professor
  no celular (390x844). A correção confere a data sugerida (a do registro anterior ao voltar, a do corrigido nas outras opções).
- **Demais suítes:** a matriz de permissões (`tests/permissions.mjs`), o catálogo de auditoria (`tests/audit.mjs`) e a cadeia de
  migrações (schema, backup, banco sintético, reversão e integridade) incluem a 009.

## 12. Limitações

- As duas graduações de jiu-jitsu (a do cadastro e a da GRD-01) não se sincronizam (ver a seção 1).
- O Portal do Aluno não mostra a graduação por modalidade.
- O Painel não mostra os indicadores deste módulo; o acesso é pelos Ajustes e pela ficha.
- As presenças de apoio não se separam por modalidade, porque as turmas não estão ligadas aos sistemas.
- Só o registro vigente se corrige.
- Não há permissão individual por professor.
- A numeração 009 e a versão 10 da PWA são provisórias até a integração com a base principal.
