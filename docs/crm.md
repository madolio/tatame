# CRM do Tatame

Estado: **CRM-02** (banco e API de interessados), **CRM-03** (telas, seção 9), **CRM-04** (funil, perda e histórico, seção
10), **CRM-05** (tarefas e lembretes, seção 11), **CRM-06** (conversão em aluno, seção 12) , **CRM-07** (retenção, seção 13) e
**CRM-08** (relatórios, seção 14) implementados na branch `crm-02-nucleo` (`b306fd8`) e integrados com o Check-in na branch
`integracao-final` (seção 1).
Especificação de origem: relatório CRM-01 (auditoria arquitetural), com as decisões D1 a D7 abaixo.

## 1. Numeração da migração: 008 (definitiva desde a integração)

A migração do CRM é `db/migrations/008_crm.sql`, com a reversão `db/rollbacks/008_crm.down.sql`. Ela nasceu como `007_crm`
(número provisório) e foi renumerada na integração com a base de casa (`a5dd82f`), que já usava a 007 para o Check-in
(`007_checkin_solicitacoes.sql`). A 008 não depende da 007 (o CRM não usa `checkin_requests`); a ordem só importa para o registro
em `d1_migrations`: aplica-se 007 e depois 008; reverte-se 008 e depois 007. Nenhuma das duas tinha sido aplicada em ambiente algum.

O que foi feito na integração (registro do procedimento original):
1. Conferir qual número está livre depois das migrações de casa.
2. Renomear os dois arquivos (`git mv`) para o número livre.
3. Atualizar as referências por nome: `tools/db-synthetic.mjs` (lista de `d1_migrations`, `down('007_crm')` e a variante
   `sem-002`), `tests/backup.mjs`, `tests/backup_key.mjs`, `tests/db_migrate.mjs`, `tests/db_synthetic.mjs`,
   `tests/schema_check.mjs`, `tests/migration.mjs` e `tests/crm.mjs` (seção "reversão").
4. No `db/schema.sql`, o bloco do CRM vai para depois dos blocos de casa.
5. Rodar a suíte inteira.

Feito: passos 1 a 5 (inclusive o comentário de cabeçalho da 008 e `tests/crm.mjs`, que agora aplica 000 a 008). A decisão D5 está
cumprida: a integração existe e a numeração é definitiva.

## 2. Decisões aprovadas (CRM-01)

| # | Decisão |
|---|---|
| D1 | Eventos de auditoria de interessados com **alvo nulo** e o UUID em `lead` (o `audit_log` não é reconstruído) |
| D2 | Telas do CRM dentro de **Alunos**, em subabas (Alunos, Interessados, Acompanhamento), sem uma 7ª aba |
| D3 | Contato = só quem falou com a academia. **Não** é responsável legal nem financeiro. |
| D4 | Paginação por cursor nas rotas do CRM, com limite de no máximo 100 |
| D5 | Nenhuma migração publicada nem integração definitiva antes de conferir a base de casa |
| D6 | Motivo de saída do aluno fica para a CRM-07 |
| D7 | Etapas e origens iniciais da seção 3 |

## 3. Modelo de dados

**Princípio:** a pessoa que treina tem **uma** ficha, em `students`. O interessado é um registro comercial à parte; ao ser
convertido (CRM-06), ele **aponta** para a ficha do aluno (`crm_leads.student_id`) e o histórico continua com ele. Nada é
copiado nem apagado. **Nada no CRM é presença:** aula experimental é uma interação, nunca uma linha de `attendance`.

| Tabela | Para que serve | Regras no banco |
|---|---|---|
| `crm_stages` | Funil configurável | Exatamente uma etapa ativa de `ganho` e uma de `perdido`; nome de etapa ativa único (sem diferenciar maiúsculas) |
| `crm_leads` | Interessados | Telefone **ou** e-mail obrigatório; `convertido` ⇔ `student_id` preenchido; aluno relacionado só para indicação ou ex-aluno; `student_id` com `ON DELETE RESTRICT` e único |
| `crm_interactions` | Histórico de contatos (API na CRM-04) | De um interessado **ou** de um aluno, nunca dos dois; só `aula_experimental` aponta para uma aula |
| `crm_tasks` | Retornos e lembretes (CRM-05, seção 11) | De um interessado **ou** de um aluno |

**Gatilhos:**
- `crm_leads_conversion_final`: depois de convertido, o interessado não volta, não troca de aluno e não perde a data da conversão.
- `crm_leads_converted_no_delete`: interessado convertido não é apagado.

**Etapas iniciais (ids fixos):** Novo (0), Contato feito (10), Aula experimental agendada (20), Aula experimental feita (30),
Negociação (40), Matriculado (90, `ganho`) e Perdido (100, `perdido`).

**Origens:** `indicacao`, `instagram`, `whatsapp`, `site`, `passou_na_porta`, `evento`, `ex_aluno` e `outro`.

**Quem fez o contato:** `proprio`, `pai_mae` ou `outro`. Com `proprio`, o nome de contato é descartado.

**Aluno relacionado** (`referred_student_id`): em indicação, quem indicou; em ex-aluno, a ficha anterior da pessoa. Não é o
aluno resultante da conversão (esse é `student_id`).

## 4. API (sessão da equipe; toda escrita exige `x-tatame: 1`)

| Rota | O que faz |
|---|---|
| `GET /api/crm/leads` | Lista com filtros `status` (`aberto` padrão, `convertido`, `perdido`, `todos`), `archived` (`0` padrão, `1` só arquivados), `stage`, `owner` (UUID, `eu` ou `nenhum`), `source`, `q` (nome, contato, e-mail ou trecho do telefone) e `limit` (1 a 100, padrão 50). Devolve `items`, `next_cursor` e as etapas ativas. |
| `POST /api/crm/leads` | Cadastra. Etapa padrão: a primeira etapa aberta ativa. Responsável padrão: quem cadastrou (`owner_id: null` = sem responsável). Devolve `lead` e `possible_duplicates`. |
| `GET /api/crm/leads/:id` | Dados, aluno relacionado, aluno da conversão, quem cadastrou, interações e tarefas |
| `PUT /api/crm/leads/:id` | Substitui os dados (mesma validação do cadastro). Etapa e responsável omitidos ficam como estão. Arquivado, convertido ou perdido: 409. |
| `POST /api/crm/leads/:id/archive` | Arquiva (sem corpo ou `{ "archived": true }`) ou restaura (`{ "archived": false }`) |
| `DELETE /api/crm/leads/:id` | Exclusão definitiva: só administrador e só de não convertido. Interações e tarefas vão junto. |
| `GET /api/crm/duplicates?phone=&email=&name=&exclude=` | Possíveis duplicatas entre interessados e alunos. Valores incompletos são ignorados. |

**Paginação (D4):** o cursor é opaco e marca a posição `(created_at, id)` do último item. A ordem é dos mais recentes para
os mais antigos. Como `created_at` não muda, a paginação é estável mesmo com edições no meio do caminho. Essa é uma escolha
mais estável que a `(updated_at, id)` citada no CRM-01.

**Duplicidade:** é um **aviso, nunca um bloqueio**, porque famílias dividem telefone e e-mail. O sistema compara:
- telefone pelos últimos 8 dígitos (o mesmo número com ou sem DDD ou `+55`);
- e-mail sem diferenciar maiúsculas;
- nome por igualdade exata. Maiúsculas e minúsculas só são equivalentes nas letras sem acento, pela limitação do `NOCASE` do SQLite.

A comparação vale contra interessados e contra alunos (`students.phone` e `students.email`).

**Validação:**
- nome de 2 a 80 caracteres;
- telefone de 8 a 15 dígitos (guardado como digitado e só com os dígitos);
- e-mail válido, guardado em minúsculas;
- nascimento nem no futuro nem inexistente;
- origem, relação do contato e etapa em listas fechadas;
- etapa só aberta e ativa: ganho e perda têm fluxo próprio, na CRM-06 e na CRM-04;
- responsável só da equipe ativa.

## 5. Permissões

| Ação | Professor | Admin | Portal |
|---|---|---|---|
| Listar, ver, cadastrar, editar, arquivar e restaurar | sim | sim | não (401) |
| Consultar duplicatas | sim | sim | não (401) |
| Exclusão definitiva (não convertido) | não (403 + `action_denied`) | sim | não (401) |
| Exclusão de convertido | não | não (409; o banco também impede) | não |

A sessão do Portal (`tatame_pid`) nunca abre rotas da equipe. Matriz em `tests/permissions.mjs`.

## 6. Auditoria, backup e anonimização

- **Auditoria:** `crm_lead_created`, `crm_lead_updated` (só os nomes dos campos), `crm_lead_archived` e `crm_lead_deleted`,
  com alvo nulo e o UUID em `lead`. Detalhes em `docs/auditoria.md`.
- **Anonimização** (`tools/db/anonymize.mjs`, regra fechada):
  - nome vira "Interessado N" e o e-mail vira um endereço fictício (a tabela exige telefone ou e-mail);
  - telefone vai a nulo e o contato vira "Contato";
  - nascimento fica com só o ano;
  - interesse, detalhe da origem, motivo da perda, texto das interações e títulos de tarefa são substituídos;
  - os nomes de etapa passam pela varredura de vazamento.

  Os campos pessoais do CRM entram na varredura.

## 7. Testes

- **`tests/crm.mjs`**, no `npm test`. Cobre:
  - campos obrigatórios e opcionais, telefone e e-mail;
  - duplicidade, etapas e responsável;
  - edição, permissões, CSRF e bloqueio do Portal;
  - arquivamento, paginação e filtros;
  - conversão protegida, exclusão permitida e proibida;
  - integridade do banco e "nenhuma presença criada";
  - auditoria, anonimização (com um controle positivo) e reversão.
- **Cadeia de migração atualizada:** `migration.mjs`, `schema_check.mjs`, `db_migrate.mjs`, `db_synthetic.mjs`, `backup.mjs`,
  `backup_key.mjs` e `portal_schema.mjs`.
- **`audit.mjs` e `permissions.mjs`** incluem o CRM.
- **`tests/e2e_crm.mjs`** (CRM-03, `npm run test:e2e:crm`): as telas no navegador, como professor no celular (390x844) e como
  administrador no desktop (1280x800). Detalhes na seção 9.
- **PWA:** `tests/pwa.mjs` confere que todo CSS e JS do `index.html` está no pré-cache. `tests/pwa_browser.mjs` instala
  uma versão nova do service worker e confere: "Atualizar" recarrega uma vez, o cache antigo sai e Interessados abre.

## 8. Pendências

- **Configurar as etapas (administrador):** previsto para a CRM-04 no CRM-01, mas fora do pedido da CRM-04. As etapas
  continuam as sete iniciais.
- **Integração com a base de casa:** renumerar a migração (seção 1) e reconciliar a matriz de permissões com as regras de
  equipe de casa. O CRM não toca em `attendance`, `lessons`, `staff` nem senhas.
- **Telas, fora da CRM-03:**
  - a exclusão definitiva (só administrador) existe na API e não está na tela; arquivar cobre o uso do dia a dia;
  - histórico de interações: CRM-04; tarefas e a subaba Acompanhamento: CRM-05; conversão: CRM-06 (seção 12).

## 9. Telas (CRM-03)

Arquivos: `web/crm.js` e `web/crm.css`, carregados depois de `app.js` e no mesmo escopo, como a Agenda. No `app.js`
mudaram só a barra de subabas de Alunos, a marcação da barra de navegação e a ação de trocar de subaba.

**Endereços.** Cada subaba tem o próprio endereço: `#alunos`, `#interessados` e `#acompanhamento`. A ficha fica em
`#interessado/<id>`. A barra inferior continua com 6 itens e marca Alunos em todas essas telas. Os atalhos do Painel para
`#alunos` continuam caindo na lista de alunos.

**Lista** (`GET /api/crm/leads`):
- busca no servidor com espera de digitação (350 ms); só a área de resultados é redesenhada, e a busca não perde o foco;
- filtros da API:
  - situação: em aberto, convertidos, perdidos, todas ou arquivados;
  - etapa, que vem da própria resposta;
  - responsável: toda a equipe, comigo, sem responsável ou uma pessoa;
  - origem;
- 50 por página, "Carregar mais" pelo cursor; respostas de uma consulta já substituída são descartadas;
- estados de carregamento, lista vazia (com e sem filtro) e erro com "Tentar de novo";
- a lista é recarregada sempre que a subaba é aberta, então reflete criações, edições, arquivamentos e restaurações.

Na lista: nome, contato (telefone ou e-mail), etapa, origem, responsável e data de atualização. No celular, cada linha
vira um cartão (nome em cima e duas linhas de dados); no desktop, uma tabela com cabeçalho.

**Cadastro e edição** (`POST` e `PUT /api/crm/leads/:id`):
- os campos do contrato da API, com validação na tela igual à do servidor; a palavra final é sempre a do servidor, e a
  mensagem dele aparece no formulário;
- o aluno relacionado só aparece para indicação ou ex-aluno; o nome do contato, só quando não é a própria pessoa (D3);
- possível duplicidade: consulta `/api/crm/duplicates` enquanto se digita (400 ms) e mostra os parecidos (interessados e
  alunos, com o motivo); é só um aviso, nunca bloqueia;
- na edição, a consulta exclui o próprio interessado; etapa e responsável só vão no `PUT` se mudaram (assim um responsável
  desativado depois não impede editar o resto);
- cadastrar não cria aluno nem presença; depois do cadastro a tela vai para a ficha.

**Ficha** (`GET /api/crm/leads/:id`):
- dados, aluno relacionado e quem cadastrou;
- possível duplicidade, com links para as fichas;
- WhatsApp, telefone e e-mail clicáveis;
- "Editar dados" e "Arquivar" (com confirmação); arquivado mostra "Restaurar" e não edita; convertido e perdido são só
  leitura;
- se o servidor recusar (por exemplo, arquivado por outra pessoa com a ficha aberta), a mensagem dele aparece e a ficha
  passa a mostrar o estado atual.

**Acompanhamento:** preparada para as próximas etapas, sem funções inventadas. Diz o que virá e aponta para o filtro "Sem
treinar 14+ dias", que já existe e vem das presenças confirmadas na chamada.

**PWA:** `crm.js` e `crm.css` estão no pré-cache e o service worker subiu para `tatame-pwa-3`. Na ativação, o cache
`tatame-pwa-2` é apagado.

## 10. Funil, perda e histórico (CRM-04)

**Banco.** A 007 foi ampliada no próprio arquivo, sem uma 008, porque ainda não foi aplicada em nenhum ambiente (D5).
- `crm_leads` ganhou `lost_category` (lista fechada), `lost_at`, `lost_by` e `lost_stage_id` (a etapa de onde saiu).
  - `CHECK`: perdido exige motivo e data;
  - `CHECK`: os dados de perda só existem com situação perdido.
- `crm_interactions` ganhou `from_stage_id`, `to_stage_id` e `updated_at`.
  - `CHECK`: só registro `sistema` guarda etapa de/para.

Assim a CRM-08 tem perdas por motivo, etapa, pessoa e período, e cada transição do funil, sem depender de texto.

**Motivos de perda:** preço, horário das aulas, distância, parou de responder, escolheu outra academia, desistiu de
treinar e outro motivo. "Outro motivo" exige descrição.

**API** (sessão da equipe e `x-tatame` em toda escrita; o Portal recebe 401):

| Rota | O que faz |
|---|---|
| `GET /api/crm/funnel` | Contadores por etapa ativa (não arquivados) e totais por situação, com os filtros `owner`, `source` e `q` da lista |
| `POST /api/crm/leads/:id/stage` | Move para uma etapa aberta e ativa. Saindo de Perdido, reabre (os dados da perda saem da ficha e ficam no histórico). Ganho e Perdido: 400. Mesma etapa, arquivado ou convertido: 409. |
| `POST /api/crm/leads/:id/lose` | `{ category, reason }`: vai para a etapa de perda e grava quando, quem e a etapa anterior. Nada é apagado. |
| `GET /api/crm/leads/:id/interactions` | Histórico com cursor, do mais recente para o mais antigo, pela data e hora da ocorrência. Traz autor, aula ligada, etapas de/para e `can_edit` (o que esta pessoa pode editar). |
| `POST /api/crm/leads/:id/interactions` | `{ kind, body, occurred_at, lesson_id }`. `occurred_at` em hora local da academia (`AAAA-MM-DDTHH:MM`), gravado em UTC, nunca no futuro e no máximo 2 anos atrás. `lesson_id` só em aula experimental. Perdido aceita; arquivado e convertido, não. |
| `PUT` e `DELETE /api/crm/interactions/:id` | Autor em até 7 dias ou administrador (`ownRecent`, com `action_denied`). Registros `sistema` nunca: 409. |

Movimentação e perda gravam, na mesma transação e com a mesma condição sobre o estado lido, o evento de auditoria, o
registro `sistema` no histórico e a mudança do interessado. Se alguém mexeu no meio do caminho, nada é gravado (409).

**A aula experimental não é presença.** A interação só aponta para uma aula existente; nenhuma rota do CRM escreve em
`attendance`. Os testes de API e E2E conferem as linhas de presença antes e depois.

**Telas:**
- **Lista:** as etapas viraram uma fileira com contadores, no lugar do seletor de etapa, e servem de filtro. Aparecem na
  situação "Em aberto". A situação "Perdidos" mostra o motivo de cada um.
- **Funil** (`#interessados/funil`, botão Lista ou Funil):
  - no desktop, uma coluna por etapa aberta, com contador. O cartão é arrastável e tem um botão de mover, para teclado e
    toque;
  - no celular, uma linha por etapa com o tamanho relativo, e tocar abre a lista daquela etapa (sem quadro espremido);
  - nas duas versões, um atalho para os perdidos.
- **Ficha:**
  - o cartão de etapas destaca a atual e oferece "Avançar para…", "Mover para…" e "Marcar como perdido";
  - o perdido mostra motivo, detalhe, data, quem marcou e onde estava, com o botão "Reabrir", que sugere a etapa anterior;
  - o histórico tem a ação rápida "Registrar interação";
  - o histórico mostra autor, data e hora, "editado" e a aula ligada, com Editar e Excluir só onde `can_edit` vem verdadeiro;
  - no desktop, funil e histórico ficam à esquerda e os dados à direita.
- **PWA:** o service worker subiu para `tatame-pwa-4`.

**Testes:**
- `tests/crm_funil.mjs` (API, no `npm test`).
- `tests/e2e_crm_funil.mjs` (`npm run test:e2e:crm` roda os dois E2E do CRM).
- Matriz de permissões e catálogo de auditoria atualizados.

## 11. Tarefas e lembretes (CRM-05)

**Banco.** A 007 foi ampliada no próprio arquivo (ainda não aplicada em nenhum ambiente, D5). `crm_tasks` já existia
(CRM-02) e ganhou:
- `notes`: descrição, até 1000 caracteres;
- `due_time`: horário local da academia (`HH:MM`), opcional. Sem horário, a tarefa vence no fim do dia;
- `updated_at`: última edição;
- o índice `crm_tasks_open`, para as pendentes por vencimento.

A tarefa continua sendo de um interessado **ou** de um aluno, nunca dos dois (`CHECK`). Não há estrutura paralela.

**Situações** (calculadas no servidor, no fuso da academia):

| Situação | Regra |
|---|---|
| Atrasada | Pendente com data anterior a hoje, ou de hoje com o horário já passado |
| Hoje | Pendente com vencimento hoje (inclui as de hoje que já atrasaram) |
| Próxima | Pendente com vencimento depois de hoje |
| Concluída | Tem `done_at` e `done_by` |

Ordem: pendentes primeiro, pelo vencimento (as atrasadas vêm antes; sem horário conta como fim do dia); depois as
concluídas, da mais recente para a mais antiga.

**API** (sessão da equipe e `x-tatame` em toda escrita; o Portal recebe 401):

| Rota | O que faz |
|---|---|
| `GET /api/crm/tasks` | Lista com `status` (`pendentes`, `atrasadas`, `hoje`, `proximas`, `concluidas`, `todas`), `assignee` (`eu`, `nenhum` ou id), `from` e `to` (vencimento), `q` (título e nome do interessado ou aluno), `lead` ou `student`, `limit` e `offset`. Devolve `counts` por situação (com os filtros de pessoa, ficha e busca), `today`, e em cada tarefa `overdue`, `today`, a ficha e `can` |
| `POST /api/crm/tasks` | `{ lead_id \| student_id, title, notes, due_date, due_time, assignee_id }`. Responsável: pessoa ativa da equipe (professor ou administrador). Vencimento de 1 ano atrás a 2 anos à frente |
| `GET`, `PUT` e `DELETE /api/crm/tasks/:id` | Ver, editar e excluir |
| `POST /api/crm/tasks/:id/done` | `{}` conclui; `{ done: false }` reabre |

Sem ficha escolhida, a central deixa de fora as tarefas de interessados arquivados (elas continuam na ficha).

**Permissões** (o servidor decide; `can` só diz à tela o que oferecer):

| Ação | Professor | Administrador |
|---|---|---|
| Ver as tarefas de toda a equipe e criar (para si ou para outra pessoa) | sim | sim |
| Editar e excluir | só as que criou, em até 7 dias (`ownRecent`) | todas |
| Concluir | as que criou ou de que é responsável | todas |
| Reabrir | as que ele mesmo concluiu, em até 7 dias da conclusão | todas |

Concluída não é editada: reabra antes. Interessado arquivado: as tarefas ficam só leitura e não há tarefa nova (409).
Cada negação grava `action_denied` (`crm_task_update`, `crm_task_delete` ou `crm_task_done`, motivo `autoria_ou_prazo`).

**Interessado convertido em aluno.** A tarefa continua no interessado. A ficha do aluno a encontra por
`crm_leads.student_id`, junto com as tarefas do próprio aluno, sem cópia e sem duplicar. Tarefas antigas continuam sendo
editadas e concluídas. Tarefa nova vai para a ficha do aluno (no interessado convertido: 409).

**Tarefa não é presença.** Nenhuma rota de tarefa escreve em `attendance`, `lessons` ou no histórico oficial. Aluno com
tarefas e sem aulas continua podendo ser excluído pelo administrador (as tarefas vão junto). Os testes de API e E2E
conferem as presenças antes e depois.

**Auditoria:** `crm_task_created`, `crm_task_updated`, `crm_task_done` e `crm_task_deleted`, no mesmo batch da escrita e
com a mesma condição sobre o estado lido (se alguém mexeu no meio, 409 e nada é gravado). Título e descrição nunca entram
(`docs/auditoria.md`). **Anonimização:** título e descrição substituídos; datas, horário e responsável preservados.

**Telas:**
- **Alunos › Acompanhamento** (a central):
  - "Minhas tarefas" ou "Toda a equipe";
  - situações com contadores, com destaque para as atrasadas;
  - busca por título ou nome, período (próximos 7 ou 30 dias, últimos 30) e responsável (em "Toda a equipe");
  - "Carregar mais" e "Nova tarefa", que pede o interessado (aberto ou perdido) ou o aluno;
  - no rodapé, o atalho para os alunos sem treinar há 14+ dias.
- **Linha da tarefa:**
  - círculo para concluir com um toque (desativado para quem não pode);
  - título, que abre a tarefa;
  - vencimento ("Atrasada · 22 nov às 10:00", "Hoje", "Amanhã às 18:30");
  - nome da ficha, que abre a ficha, e o responsável.
- **Tarefa (folha):** descrição, vencimento, ficha, responsável, quem criou e quem concluiu, com Concluir, Reabrir, Editar e
  Excluir conforme `can`, e o motivo quando não pode.
- **Formulário:** título, descrição, data com atalhos (Hoje, Amanhã, Em 3 dias, Em 1 semana), horário opcional e
  responsável.
- **Ficha do interessado:** seção Tarefas, acima do histórico, com "Nova tarefa" sem sair da ficha. Concluídas ficam
  recolhidas em "Ver concluídas".
- **Ficha do aluno:** aba Tarefas, separada de Presenças, incluindo as tarefas de quando era interessado.
- **Painel:** "Acompanhamento", com vencidas, para hoje e próximas da própria pessoa, e as 5 primeiras até 7 dias. Cada
  item abre a tarefa ou a ficha; os números abrem a central já filtrada.
- **Lembretes:** só dentro do app (Painel, central e destaque das atrasadas). Nada de notificação, WhatsApp ou e-mail.
- **PWA:** o service worker subiu para `tatame-pwa-5` (`crm.js` e `crm.css` mudaram; nenhum arquivo novo).

**Testes:**
- `tests/crm_tarefas.mjs` (API, no `npm test`);
- `tests/e2e_crm_tarefas.mjs` (`npm run test:e2e:crm` roda os três E2E do CRM);
- matriz de permissões e catálogo de auditoria atualizados.

**Limitações:**
- a escolha do interessado em "Nova tarefa" pela central lista os 100 mais recentes (pela ficha, qualquer um);
- sem tarefas recorrentes;
- o "hoje" da tela é o do carregamento do app: aberta além da meia-noite, os rótulos relativos só se atualizam ao recarregar.
  A situação "atrasada" vem sempre do servidor.

## 12. Conversão em aluno (CRM-06)

**Banco.** Nada novo: a 007 já tinha `student_id`, `converted_at` e `converted_by` em `crm_leads`, o índice único (um aluno
para no máximo um interessado), o gatilho `crm_leads_conversion_final` (a conversão não se desfaz) e
`crm_leads_converted_no_delete` (convertido não é excluído).

**API:** `POST /api/crm/leads/:id/convert` (sessão da equipe, `x-tatame`; os dois perfis; o Portal recebe 401).

| Corpo | O que faz |
|---|---|
| `{ mode: 'novo', student: { ... } }` | Cria o aluno pelo **mesmo** cadastro de alunos (`STUDENT_FIELDS`: nome, nascimento, telefone, e-mail, início, faixa, graus e as mesmas validações) |
| `{ mode: 'vincular', student_id }` | Aponta para um aluno que já existe. Nenhum cadastro novo. Aluno já ligado a outro interessado: 409 |

- **Uma transação**, condicionada ao estado lido do interessado (situação, etapa, fora do arquivo e ainda sem aluno). Todos
  os comandos levam a mesma condição:
  - `crm_lead_converted` e, no modo novo, `student_created`;
  - o aluno novo;
  - o registro `sistema` no histórico ("Convertido em aluno: …", da etapa de origem para a de ganho);
  - o interessado convertido, com data, quem converteu e o aluno, na etapa de ganho.
- **Concorrência e repetição:** se outra conversão ou mudança chegou antes, nada é gravado (409). Converter de novo também
  é 409, sem aluno a mais. Dois interessados para o mesmo aluno ao mesmo tempo: o índice único barra o segundo (409, não
  500). Uma falha no meio do batch desfaz tudo, e a nova tentativa funciona.
- **Quem converte:** aberto ou perdido (os dados da perda saem da ficha e o registro da perda fica no histórico). Arquivado:
  409 (restaure antes). Etapa de ganho inativa: 409.
- **Não se desfaz:** mover, perder, editar e excluir um convertido dá 409, e o banco também recusa (gatilho). O aluno vindo de
  uma conversão não é excluído (`DELETE /api/students/:id`: 409 claro, "inative"); antes era um erro genérico da chave
  estrangeira.
- **Duplicidade:** a tela consulta `GET /api/crm/duplicates` (telefone, e-mail, nome) e mostra os alunos parecidos como
  aviso, com "Vincular". O servidor não bloqueia.
- **Ficha do aluno:** `GET /api/students/:id` traz `crm_lead` (o interessado de origem, quando e por quem). Interações e
  tarefas continuam no interessado. A ficha do aluno as mostra por esse vínculo, sem cópia e sem duplicar.

**O que a conversão NÃO faz:**
- não cria conta no Portal nem acesso de responsável (convite continua manual, pela ficha do aluno);
- não grava presença;
- não toca no financeiro;
- não muda permissões da equipe;
- o contato do interessado (pai, mãe, outra pessoa) não vira responsável legal nem financeiro, e a tela avisa para conferir
  telefone e e-mail quando quem fez o contato não foi a própria pessoa;
- para menores, as regras atuais continuam: caminho de faixas infantil pela idade e conta própria no Portal bloqueada
  (`PORTAL_MINOR_POLICY`).

**Indicadores:** o funil conta os convertidos na etapa de ganho e no total `convertido`. A lista tem o filtro "Convertidos".

**Telas:**
- **Botão "Converter em aluno":** no cartão de etapas e no aviso de perdido.
- **Folha:**
  - aviso de possível cadastro da mesma pessoa, com "Vincular";
  - "Cadastrar aluno novo", com os dados do interessado para conferir e completar;
  - ou "Aluno já cadastrado";
  - "Continuar" mostra o resumo, e só "Confirmar conversão" envia ("Voltar" volta ao formulário).
- **Convertido:**
  - aviso com o aluno, a data e quem converteu;
  - botão "Ficha do aluno";
  - histórico e tarefas preservados, só para consulta;
  - nenhuma ação de funil.
- **Ficha do aluno:** a aba "Acompanhamento" (antes "Tarefas") tem as tarefas e o histórico comercial do interessado de
  origem, só para consulta, com o link para a ficha do interessado.
- **PWA:** o service worker subiu para `tatame-pwa-6`.

**Testes:**
- `tests/crm_conversao.mjs` (API, no `npm test`). A corrida é de verdade: as duas requisições fazem todas as leituras antes de
  qualquer escrita, e a segunda é barrada pela condição do batch ou pelo índice único. Cobre também a falha simulada no meio
  do batch.
- `tests/e2e_crm_conversao.mjs` (no `npm run test:e2e:crm`).
- Matriz de permissões e catálogo de auditoria atualizados.

**Limitações:**
- os dados do aluno novo na folha são os essenciais (nome, nascimento, início, telefone, e-mail, faixa e graus); o resto se
  completa na ficha do aluno;
- a lista de alunos para vincular é a da tela (todos os alunos), com as duplicidades no topo;
- a exclusão de um aluno vindo de conversão continua impossível (por decisão: o histórico comercial fica).

## 13. Retenção e recuperação de alunos (CRM-07)

**Fonte única de presença:** `attendance`, a chamada confirmada pelo professor. Contato, resultado, tarefa concluída, "quer voltar"
e reativação do cadastro nunca viram presença nem retorno. Não há check-in no sistema; se um dia houver, ele não entra aqui.

**Classificação (servidor):**
- dias sem treinar = `days_absent` da ficha (desde a última presença ou, sem nenhuma, desde o início do cadastro);
- faixas: 7 a 13, 14 a 20, 21 a 29 e 30 ou mais dias; abaixo de 7 o aluno não aparece;
- **em risco** = o `at_risk` que já existia (ficha, lista de alunos, Painel). Nenhuma classificação paralela: o limite, que era 14
  fixo, virou configuração (`settings.risk_days`, de 7 a 60, padrão 14);
- professor: o vínculo do aluno (`student_instructors`, o mesmo do Portal) ou, sem vínculo, quem deu a última aula em que ele
  esteve (a tela diz "Última aula com"). Não existe tela para o vínculo; ele é gravado direto no banco (é o mesmo que o Portal mostra).

**Contato de retenção:** ligação, WhatsApp, e-mail ou visita registrados no aluno quando ele estava há 7 dias ou mais sem presença
(contando da última presença antes do contato). Nota não é contato.

**Retorno efetivo:** a primeira presença oficial numa aula que começa no horário do contato ou depois. É calculado, não marcado à mão.

**Situação** (enquanto ausente, desde a última presença): "Não pretende voltar" ou "Quer voltar" pelo resultado mais recente;
senão "Contatado" se houve contato; senão "Sem contato".

**Indicadores** (`GET /api/crm/retention`, período `from`–`to`, padrão os últimos 30 dias):

| Indicador | Definição |
|---|---|
| Em risco agora | ativos com `at_risk` hoje (igual ao Painel) |
| Acompanhamentos pendentes | tarefas abertas de alunos, incluindo as de quando eram interessados (e as atrasadas) |
| Contatados | alunos com pelo menos um contato de retenção no período |
| Retornaram | desses, os que tiveram presença oficial depois de um desses contatos (até hoje) |
| Taxa de recuperação | retornaram ÷ contatados (denominador: alunos contatados no período); sem contatos, "–" |

**Banco:** `crm_interactions.outcome` (migração 007, provisória): `sem_resposta`, `conversou`, `quer_voltar`, `nao_volta`; só em
interação de aluno do tipo contato. Interação de aluno aceita ligação, WhatsApp, e-mail, visita, nota e `sistema` (reativação).

**API** (sessão da equipe, `x-tatame`; o Portal recebe 401):

| Rota | Quem | O que faz |
|---|---|---|
| `GET /api/crm/retention` | os dois perfis | lista (`bucket` todos, 7, 14, 21, 30, risco, retornaram; `cadastro` ativo ou afastado; `professor` id ou nenhum; `situacao`; `q`), contagens por faixa e indicadores |
| `PUT /api/settings/retention` | administrador | `{ risk_days }`; professor: 403 com `action_denied` |
| `GET /api/students/:id/interactions` | os dois perfis | histórico de acompanhamento do aluno (cursor) e, na primeira página, o resumo de retenção |
| `POST /api/students/:id/interactions` | os dois perfis | contato ou nota, com `outcome` e, opcional, `task` (tarefa de retorno) na mesma transação |
| `POST /api/students/:id/reactivate` | os dois perfis | trancado ou inativo volta a ativo no MESMO cadastro, com registro `sistema` no histórico |

Editar e excluir contato usa `/api/crm/interactions/:id` (autor em até 7 dias ou administrador), como no interessado.

**Histórico sem duplicar:** o histórico comercial do interessado convertido continua no interessado (seção 12) e aparece na ficha
do aluno só para consulta. O histórico de retenção é do aluno (`student_id`). Nada é copiado.

**Telas:**
- **Alunos › Acompanhamento:** botões Tarefas e Retenção (`#acompanhamento/retencao`). Retenção mostra o limite (com "Alterar
  limite" para o administrador), os indicadores com as definições, as faixas, a busca e os filtros (professor, situação,
  cadastro, período). Cada linha abre a ficha e tem "Registrar contato" (e "Reativar" para trancado ou inativo).
- **Ficha do aluno, aba Acompanhamento:** seção Retenção (dias sem treinar, em risco, situação, retorno, professor, reativar), os
  contatos com resultado e autor, depois as tarefas e o histórico comercial.
- **Folha de contato:** tipo, resultado (oculto para nota), texto, quando e "Criar tarefa de retorno" (marcada sozinha em "Quer
  voltar"; título, data e responsável).
- **PWA:** `tatame-pwa-7`.

**Testes:** `tests/crm_retencao.mjs` (API, no `npm test`) e `tests/e2e_crm_retencao.mjs` (no `npm run test:e2e:crm`); matriz de
permissões e catálogo de auditoria atualizados.

**Limitações:**
- o painel calcula tudo na hora a partir de todas as presenças (como o Painel e a lista de alunos); serve para o tamanho de uma
  academia, não para milhares de alunos;
- a lista mostra até 300 alunos por filtro (o total aparece);
- o vínculo de professor responsável não tem tela própria;
- relatórios completos ficam para a CRM-08.

## 14. Relatórios e indicadores (CRM-08)

**Onde:** Alunos › Acompanhamento › Relatórios (`#acompanhamento/relatorios`). Só o administrador: o botão não aparece para o
professor, a tela diz que é do administrador e a API responde 403 com `action_denied` (`crm_reports`, `crm_reports_export`).
Nenhum item novo na navegação principal.

**API:** `GET /api/crm/reports` e `GET /api/crm/reports.csv`, com os mesmos filtros:
- `from` e `to` (datas da academia, inclusivas). Sem `from`: todo o período (desde o primeiro cadastro). `to` padrão: hoje.
- `owner` (id ou `nenhum`): responsável do interessado; nas atividades, quem registrou; nas tarefas, o responsável.
- `stage` e `status` (`aberto`, `convertido`, `perdido`): só no funil, na origem e no tempo na etapa.
- A retenção não usa esses filtros (os indicadores da CRM-07 não têm responsável).

Tudo é agregado no servidor (GROUP BY e contagens). O navegador só desenha. Datas no fuso da academia
(`date(x, '-3 hours')`, a mesma regra dos gatilhos do banco). Séries: por dia até 31 dias, por semana (segunda-feira) até 120
dias, por mês acima disso, com os intervalos vazios em zero. Os relatórios não gravam nada; só a exportação grava o evento de
auditoria.

**Indicadores e fórmulas:**

| Quadro | Indicador | Definição |
|---|---|---|
| Funil | Cadastrados | interessados com data de cadastro no período, sem os arquivados (coorte) |
| Funil | Em aberto, convertidos, perdidos | a coorte pela situação de HOJE; cada interessado conta uma vez |
| Funil | Por etapa | a coorte pela etapa atual (soma = cadastrados) |
| Funil | Taxa de conversão | convertidos ÷ cadastrados no período (sem cadastrados: "–") |
| Funil | Taxa de perda | perdidos ÷ cadastrados no período |
| Funil | Período anterior | mesmo número de dias, imediatamente antes; só com período definido e se houver cadastros |
| Origem | Interessados, convertidos e taxa | a mesma coorte por origem; "Não informada" sempre tem linha própria |
| Perdas | Perdidos | perdidos hoje com a data da perda no período; motivo e etapa como foram registrados |
| Atividades | Registros | interações de interessados e de alunos com data no período, sem os registros automáticos do funil |
| Atividades | Resultados | resultado dos contatos com aluno (CRM-07); interessado não tem resultado registrado |
| Tarefas | Pendentes e atrasadas | agora (sem as de interessado arquivado, como na central) |
| Tarefas | Concluídas | concluídas no período. Tarefa concluída não é conversão |
| Conversão | Convertidos | pela data da conversão no período |
| Conversão | Tempo até a conversão | dias corridos entre a data de cadastro e a de conversão; média, mediana, menor, maior e faixas só com datas válidas; conversão anterior ao cadastro é ignorada e contada à parte |
| Conversão | Convertidos e perdidos | quantidade, dias médios até a conversão ou a perda e interações por interessado (sem as automáticas), no período |
| Tempo na etapa | Em aberto agora | dias desde a última entrada na etapa atual (registro do funil) ou, sem movimentação, desde o cadastro |
| Retenção | Em risco, contatados, retornaram, taxa, tarefas | `retentionData` e `retentionKpis` da CRM-07, sem nenhuma regra nova (o teste compara com `/api/crm/retention`) |

**CSV:** uma linha por número (Seção, Indicador, Item, Valor, Observação), com os filtros aplicados no topo. UTF-8 com BOM, `;`,
aspas duplicadas e apóstrofo na frente de `= + - @`, como em `alunos.csv`. Não entram telefone, e-mail, texto de interação,
texto do motivo de perda nem título de tarefa. Entram os nomes da equipe e, em "Há mais tempo na etapa", o nome do interessado.
Evento `crm_report_exported` (linhas, todo o período sim ou não e QUAIS filtros), gravado antes de o arquivo sair.

**Isolamento:** cada academia tem o próprio banco (D1). Os relatórios só leem o banco da requisição. O teste usa dois bancos e
confere que um não aparece no outro e que a sessão de um não vale no outro.

**Telas:** períodos prontos (7, 30 e 90 dias, todo o período) e personalizado (De e Até, com validação); filtros de responsável, etapa
e situação; o período considerado e a definição de cada quadro; números, barras, tabelas e gráficos por período; estados de
carregamento, vazio ("–" quando não há denominador) e erro (com "Tentar de novo"); interessados parados com link para a ficha;
"Exportar CSV". Celular a 390px e desktop. PWA: `tatame-pwa-8`.

**Testes:** `tests/crm_relatorios.mjs` (API, no `npm test`) e `tests/e2e_crm_relatorios.mjs` (no `npm run test:e2e:crm`); matriz de
permissões e catálogo de auditoria atualizados.

**Limitações:**
- **Origem não informada:** o cadastro exige origem (`source NOT NULL`), então a linha fica em zero, a não ser com dados de fora.
- **Etapa trocada na edição:** a edição troca a etapa sem deixar registro. Se a etapa mudou assim depois de alguma movimentação,
  o tempo conta da última movimentação e aparece como "estimado". Se mudou antes de qualquer movimentação, conta desde o cadastro.
- **Situação atual, não histórica:** o funil não reconstrói "quantos estavam em cada etapa no dia X". Interessado reaberto
  depois de perdido não conta como perda (o registro da perda continua no histórico dele).
- **Interações de interessado sem resultado:** não têm campo de resultado, então os resultados vêm só dos contatos com aluno.
- **Fuso fixo:** o fuso fixo em UTC-3 vale enquanto o Brasil não tiver horário de verão.
- **Volume:** a retenção recalcula as presenças a cada pedido (como na CRM-07).
- **Downloads no E2E:** no teste automatizado, o download interceptado pelo Playwright é cancelado. O conteúdo do CSV é conferido
  pela API e por `fetch`.
