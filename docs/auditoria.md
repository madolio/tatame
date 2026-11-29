# Auditoria (`audit_log`)

Etapa 6.4-C (V6). Este documento descreve o que fica registrado, o que **não** fica, as garantias de cada registro e o que
ainda falta decidir (retenção). Estrutura da tabela: migrações 001 e 003; código: `web/_worker.js`, seção "auditoria (V6)".

## Colunas

| Coluna | Conteúdo |
|---|---|
| `at` | Quando (UTC, ISO 8601, gerado pelo banco). |
| `event` | O que aconteceu (catálogo abaixo). |
| `actor_id` | Quem fez (id da conta da equipe). Nulo só nos limites atingidos por tentativas anônimas (`login_locked`, `reset_failed`). |
| `target_type`, `target_id` | Entidade afetada: `staff`, `student`, `lesson`, `promotion`, `class`, `technique`, `rules`, `settings`, `export`. |
| `outcome` | `ok` (feito), `denied` (negado com identidade conhecida), `limit` (limite de tentativas atingido). |
| `detail` | JSON pequeno, só com as chaves permitidas para o evento (allowlist), cada valor conferido. |
| `staff_id` | **Legado.** Só os eventos anteriores à 6.4-C o preenchem, com o significado que já tinham (tabela abaixo). Nos eventos novos fica `NULL`: use `actor_id` e `target_*`. |

Registros gravados antes da migração 003 têm as quatro colunas novas nulas; nada foi preenchido retroativamente.

## Catálogo de eventos

Eventos anteriores à 6.4-C (mesmo `event`, mesmo `staff_id`, mesmo `detail`; agora também com as colunas estruturadas):

| Evento | `staff_id` (legado) | Alvo | Resultado | `detail` |
|---|---|---|---|---|
| `login_ok` | a conta | staff | ok | `rede`, `aparelho_conhecido` |
| `login_locked` | a conta visada (se existe) | staff ou nenhum | limit | `limites`, `rede`, `conta_existe` |
| `reset_failed` | a conta (se tinha código) | staff ou nenhum | limit | `limites`, `rede` |
| `reset_used` | a conta | staff | ok | texto fixo "senha redefinida; sessões encerradas" |
| `reset_issued` | a conta | — | — | texto fixo; gravado pela ferramenta do operador (`tools/reset-code.mjs`), **sem** colunas estruturadas (o operador não é conta da equipe; a recuperação de senha não mudou nesta etapa) |
| `password_changed` | quem trocou | staff (a própria) | ok | `por`, `sessoes_encerradas`, `codigos_de_recuperacao_invalidados` |
| `password_change_failed` | quem tentou | staff (a própria) | limit | `tentativas`, `janela_min` |
| `staff_password_reset` | **quem fez** (o admin) | staff (a conta) | ok | `conta`, `sessoes_encerradas`, `codigos_de_recuperacao_invalidados` |
| `lesson_updated` | quem editou | lesson | ok | `lesson_id`, `before`, `after` (retrato da chamada, **sem** tema e observações) |
| `lesson_deleted` | quem excluiu | lesson | ok | `lesson_id`, `before` (idem) |

Retrato da chamada: `before` = `id`, `class_id`, `date`, `start_time`, `end_time`, `modality`, `instructor_id`,
`created_by`, `created_at`, `roll_called`, `student_ids`, `technique_ids`; `after` = os mesmos, menos `id`, `created_by` e
`created_at`. Registros gravados antes do ajuste da 6.4-C podem conter `title` e `notes` no retrato: continuam como estão
(nenhum evento antigo é reescrito; sem migração). Quem lê a tabela deve tratar essas chaves como opcionais.

Eventos novos (6.4-C, `staff_id` nulo):

| Evento | Alvo | `detail` |
|---|---|---|
| `setup_completed` | staff (o primeiro administrador, que é também o ator) | `papel` |
| `logout` | staff (a conta da sessão) | — |
| `staff_created` | staff | `papel` (`admin` = criação de administrador), `ator_papel` (papel de quem cadastrou, conferido no mesmo comando do `INSERT`; professor só cadastra professor). Eventos anteriores não têm `ator_papel` |
| `staff_role_changed` | staff | `de`, `para` |
| `staff_deactivated` / `staff_reactivated` | staff | `sessoes_encerradas`, `codigos_de_recuperacao_invalidados` / — |
| `staff_updated` | staff | `campos` (só nomes: `name`, `belt`) |
| `student_created` | student | `situacao`, `faixa`, `graus` |
| `student_updated` | student | `campos` (só os nomes dos campos alterados, nunca os valores) |
| `student_status_changed` | student | `de`, `para` (desativação, trancamento, reativação) |
| `student_graduation_corrected` | student | `antes`, `depois` (datas de faixa/grau e aulas anteriores ao sistema) |
| `student_deleted` | student | `presencas`, `graduacoes`, `avaliacoes` (sempre 0), mais contagens reais calculadas dentro da transação (Política A+): `checkins`, `interacoes`, `tarefas_abertas`, `tarefas_concluidas`, `portal_vinculos`, `portal_contas`, `portal_sessoes`, `portal_convites`, `indicacoes`, `professores` |
| `promotion_created` | promotion | `aluno`, `tipo`, `de_faixa`, `de_graus`, `para_faixa`, `para_graus`, `data`, `criterios_cumpridos` |
| `promotion_undone` | promotion | `aluno`, `tipo`, de/para da graduação desfeita |
| `lesson_created` | lesson | `turma`, `data`, `alunos`, `tecnicas`, `chamada` |
| `class_created` / `class_updated` / `class_deleted` | class | dia, horários, nível, modalidade, ativa, instrutor / `campos` / — |
| `technique_created` / `technique_updated` / `technique_deleted` | technique | categoria, faixa mínima, ativa / `campos` / — |
| `rules_updated` | rules | `faixas` (as que mudaram de fato) |
| `settings_updated` | settings (`academy_name`) | — (o valor não é registrado) |
| `students_exported` | export (`alunos.csv`) | `linhas` (exportação processada e arquivo preparado para a resposta; não confirma download) |
| `action_denied` | o alvo tentado, se conhecido | `acao`, `motivo` (`requer_admin`, `autoria_ou_prazo`, `ultimo_admin`) |

Eventos sem mudança real não são gravados (salvar uma turma, técnica, critério ou ajuste sem alterar nada; PUT de equipe
igual ao estado atual).

Portal do Aluno (P2, migração 005). `staff_id`, `actor_id` e alvo ficam **nulos** (essas colunas são da equipe); a conta do
portal vai em `detail.conta` (UUID). Nunca há e-mail, nome, código de convite, senha ou token. Leituras do portal não são
registradas; só ativação, login, senha, sessões e negações.

| Evento | Resultado | `detail` |
|---|---|---|
| `portal_activated` | ok | `conta`, `tipo` (`student`/`guardian`), `recuperacao` (convite reemitido numa conta já ativada), `rede` |
| `portal_activation_failed` | limit | `limites` (`par`, `rede`, `convite` = convite revogado na 5ª tentativa errada), `rede`, `conta` (se havia convite pendente) |
| `portal_login_ok` | ok | `conta`, `rede` |
| `portal_login_failed` | limit | `limites` (`par`, `rede`, `conta`), `rede`, `conta_existe` |
| `portal_password_changed` | ok | `conta`, `sessoes_encerradas`, `convites_invalidados` |
| `portal_password_change_failed` | limit | `conta`, `tentativas`, `janela_min` |
| `portal_sessions_revoked` | ok | `conta`, `por` (`propria_conta`) |
| `portal_access_denied` | denied | `conta`, `etapa` (`ativacao`/`login`), `motivo` (`conta_inativa`, `sem_vinculo`, `aluno_inativo`, `idade_desconhecida`, `politica_etaria_pendente`) |

Como os `*_failed`, `portal_access_denied` só acontece depois de a pessoa provar o convite ou a senha (não dá para encher a
tabela sem credencial). Com credencial, desde a P10 grava no máximo um evento por (conta, etapa, motivo) a cada 15 minutos.

Administração do portal pela equipe (P3). Aqui `actor_id` é quem da equipe agiu (`staff_id` nulo, como os eventos novos) e o
alvo é o aluno, exceto na desativação de conta, que pode valer para vários alunos (alvo nulo). Nunca o código do convite (só o
hash fica em `portal_invites`), e-mail ou nome.

| Evento | Alvo | `detail` |
|---|---|---|
| `portal_invite_created` | student | `conta`, `aluno`, `convite` (id), `tipo`, `motivo` (`primeiro_acesso`/`recuperacao`), `anterior_revogado` |
| `portal_link_created` | student | `conta`, `aluno`, `vinculo`, `relacao` (`self`/`guardian`), `conta_nova` |
| `portal_link_revoked` | student | `conta`, `aluno`, `vinculo`, `relacao`, `sessoes_encerradas`, `convites_invalidados` (verdadeiros quando era o último vínculo) |
| `portal_account_revoked` | — | `conta`, `tipo`, `vinculos_revogados`, `sessoes_encerradas`, `convites_invalidados` |

Negações (`action_denied`, motivo `autoria_ou_prazo`): `portal_link_revoke` e `portal_account_revoke` (professor tentando
revogar o que outra pessoa criou, ou o que ele criou há 7 dias ou mais).

### CRM: interessados (CRM-02, migração 007 provisória)

O interessado não é um tipo de alvo do `audit_log`: o `CHECK` de `target_type` (migração 003) é fechado e só se amplia
reconstruindo a tabela. Por isso (decisão D1) os eventos do CRM têm **alvo nulo** e o UUID do interessado vai em `lead`,
validado como UUID pelo catálogo. Nunca entram nome, telefone, e-mail, contato ou texto livre.

| Evento | Alvo | `detail` |
|---|---|---|
| `crm_lead_created` | — | `lead`, `origem` (lista fechada), `duplicatas` (quantas possíveis duplicatas foram apontadas, até 100) |
| `crm_lead_updated` | — | `lead`, `campos` (só os NOMES dos campos alterados, de uma lista fechada; nunca os valores) |
| `crm_lead_archived` | — | `lead`, `arquivado` (`true` ao arquivar, `false` ao restaurar) |
| `crm_lead_deleted` | — | `lead`, `interacoes`, `tarefas` (quantas foram apagadas junto) |

Negação (`action_denied`, motivo `requer_admin`): `crm_lead_delete` (professor tentando excluir um interessado).

CRM-04 (funil, perda e interações). Mesmas regras: alvo nulo, só ids e listas fechadas. O texto da interação e o detalhe
da perda nunca entram.

| Evento | Alvo | `detail` |
|---|---|---|
| `crm_lead_stage_moved` | — | `lead`, `de` e `para` (ids das etapas), `reaberto` (`true` quando saiu de Perdido) |
| `crm_lead_lost` | — | `lead`, `motivo` (lista fechada), `etapa` (id da etapa de onde saiu) |
| `crm_interaction_created` | — | `lead`, `interacao`, `tipo` (lista fechada, sem `sistema`), `aula` (se aponta para uma aula) |
| `crm_interaction_updated` | — | `lead`, `interacao`, `campos` (só os nomes: `kind`, `body`, `occurred_at`, `lesson_id`) |
| `crm_interaction_deleted` | — | `lead`, `interacao`, `tipo` |

Negação (`action_denied`, motivo `autoria_ou_prazo`): `crm_interaction_update` e `crm_interaction_delete`. Ocorre quando o
professor tenta mexer numa interação de outra pessoa ou registrada há 7 dias ou mais.

CRM-05 (tarefas). Alvo nulo, só ids e marcadores. O título e a descrição da tarefa nunca entram.

| Evento | Alvo | `detail` |
|---|---|---|
| `crm_task_created` | — | `tarefa`, `lead` **ou** `aluno` (a ficha), `responsavel`, `horario` (se tem horário) |
| `crm_task_updated` | — | `tarefa`, `campos` (só os nomes: `title`, `notes`, `due_date`, `due_time`, `assignee_id`) |
| `crm_task_done` | — | `tarefa`, `concluida` (`true` ao concluir, `false` ao reabrir) |
| `crm_task_deleted` | — | `tarefa`, `concluida` (se estava concluída) |

Negação (`action_denied`, motivo `autoria_ou_prazo`): `crm_task_update` e `crm_task_delete` (tarefa de outra pessoa ou criada
há 7 dias ou mais) e `crm_task_done` (concluir sem ser responsável nem autor; reabrir sem ter concluído ou depois de 7 dias).

CRM-06 (conversão). Alvo nulo, só ids e marcadores; nenhum dado pessoal. No modo novo, o `student_created` do aluno entra no
mesmo batch (alvo: o aluno), com a mesma condição.

| Evento | Alvo | `detail` |
|---|---|---|
| `crm_lead_converted` | — | `lead`, `aluno`, `modo` (`novo` ou `vincular`), `etapa` (id da etapa de onde saiu), `perdido` (se estava perdido) |

CRM-07 (retenção). Contato com aluno: `crm_interaction_created`, `crm_interaction_updated` e `crm_interaction_deleted` levam `aluno`
(no lugar de `lead`); o criado leva também `resultado` (domínio fechado) e `tarefa` (id), e a tarefa de retorno gera
`crm_task_created` no mesmo batch. Reativação: `student_status_changed` (alvo: o aluno, `de` e `para`). Limite de risco:
`settings_updated` com alvo `settings`/`risk_days` e `de`/`para` (números de 7 a 60); professor recebe `action_denied`
(`settings_update`). Nenhum texto do contato entra.

CRM-08 (relatórios). Ver não grava nada. Professor tentando ver ou exportar: `action_denied` (`crm_reports` ou
`crm_reports_export`).

| Evento | Alvo | `detail` |
|---|---|---|
| `crm_report_exported` | `export` / `crm_relatorio.csv` | `linhas`, `todo_periodo` e `filtros` (lista fechada: `responsavel`, `etapa`, `situacao`; nunca nomes ou ids escolhidos) |

## O que nunca é registrado

Senha, hash, sal, token ou cookie de sessão, cookie de aparelho, código de recuperação ou de ativação; nome, apelido, e-mail,
telefone, data de nascimento, objetivos e observações de alunos; nome e e-mail da equipe; nome da academia, de turmas e de
técnicas; textos livres (tema e observações de aula, descrições, observações de graduação, avaliações); corpos de requisição.

Para reconstruir o texto de uma aula alterada ou excluída, use os backups (o retrato na auditoria tem ids, datas, horários e
as listas de presença e técnicas, sem texto livre).

## Como o helper impede conteúdo arbitrário

`audit(db, evento, { actor, target, outcome, detail }, condição)` monta o comando a partir do catálogo `AUDIT_EVENTS`:
evento fora do catálogo, tipo de alvo ou resultado não previstos, ator que não é um id, chave de `detail` fora da lista,
valor fora do domínio (lista fechada, inteiro com limites, data, id) ou JSON acima do limite **lançam exceção antes do
batch**: a operação não acontece e os testes acusam. Não existe chave que aceite texto livre (no retrato de aula, `title` e
`notes` são recusados mesmo vazios).
Nenhum `INSERT INTO audit_log` existe fora do helper (conferido em `tests/audit.mjs`).

## Garantias

- **Escritas:** o evento vai no **mesmo batch** (uma transação no D1) da escrita principal. Falhou a escrita, não há evento;
  falhou o evento, a escrita é desfeita. Testado com falhas forçadas nos dois sentidos.
- **Escritas condicionais:** o evento leva a mesma condição da escrita. Equipe (V8): a guarda de admin ativo e último
  administrador; papel e ativo só registram se o valor muda no banco naquele instante. Alunos, aulas, turmas, técnicas e
  graduações: o evento só é gravado se a entidade ainda existe no batch (excluída por outra requisição no meio do caminho =
  nenhum evento). Setup: só se este batch criou o administrador.
- **Exportação (sem escrita):** o CSV é montado, o evento é gravado e só então a resposta com o arquivo é devolvida; se a
  gravação falhar, a resposta é 500 e nenhum dado é entregue. O evento representa uma **exportação processada e um arquivo
  preparado para a resposta**. Ele **não confirma** que o download terminou nem que o navegador recebeu o arquivo: o
  servidor não tem como saber disso (a conexão pode cair ou o cliente desistir depois). Testado: o evento já existe antes de
  o corpo da resposta ser lido e continua igual se o download é abandonado.
- **Logout:** evento e fim da sessão no mesmo batch, e o evento só se a sessão ainda existe (dois logouts simultâneos = um
  evento). **Exceção deliberada:** se a gravação do evento falhar, a sessão é encerrada mesmo assim, sem evento. Sair é a
  operação que aumenta a segurança; a auditoria não pode impedi-la.
- **Negações (`action_denied`):** só com identidade autenticada. Melhor esforço: se a gravação falhar, a resposta 403/409 é
  a mesma (a auditoria não altera a segurança da operação). No máximo **um por (ator, ação) a cada 15 minutos**, para que
  uma conta logada não encha a tabela repetindo a tentativa. Senhas erradas anônimas continuam sem evento por tentativa
  (só `login_locked`/`reset_failed` quando um limite é atingido).

## Limites conhecidos

- Os `campos` de `student_updated`/`class_updated`/`technique_updated`/`staff_updated`, o `de` de `student_status_changed`,
  o `antes` de `student_graduation_corrected`, e as `faixas` de `rules_updated` são
  calculados contra o estado lido no início da requisição. Com duas edições simultâneas do mesmo registro, podem refletir a
  leitura e não o instante exato da gravação (ator, alvo e o fato de ter havido a gravação continuam exatos).
- Avaliações de técnica (`/skills`) não geram evento: já ficam em `skill_history` com quem avaliou.
- `reset_issued` (ferramenta do operador) segue no formato anterior.
- Tudo validado com o simulador local (node:sqlite). Comportamento no D1 real: ver `docs/validacao-d1.md`.

## Consultas úteis

```sql
-- últimas ações de uma pessoa da equipe
SELECT at, event, target_type, target_id, outcome, detail FROM audit_log WHERE actor_id = ? ORDER BY id DESC LIMIT 50;
-- histórico de um aluno (pelo id)
SELECT at, event, actor_id, detail FROM audit_log WHERE target_type = 'student' AND target_id = ? ORDER BY id;
-- negações recentes
SELECT at, actor_id, json_extract(detail, '$.acao') acao, json_extract(detail, '$.motivo') motivo FROM audit_log WHERE outcome = 'denied' ORDER BY id DESC LIMIT 50;
```

Não há índice em `actor_id`/`target_id` (a 003 não criou; a leitura atual é por data, `audit_log_at`). Se essas consultas
virarem rotina e a tabela crescer, um índice exige uma migração nova.

## Retenção (PENDENTE de decisão)

Nada é apagado automaticamente: a tabela cresce sem limite até haver uma política aprovada. A política precisa equilibrar:

- **Rastreabilidade administrativa:** quem mudou papel, desativou, corrigiu graduação ou exportou dados precisa ser
  verificável por tempo suficiente para apurar incidentes e contestações.
- **Minimização (LGPD, art. 6º, III):** os eventos não guardam dados pessoais diretos, mas guardam **ids** de alunos e da
  equipe, que continuam vinculáveis enquanto a pessoa existe no banco ou em backups.
- **Ids históricos:** após a exclusão de um aluno (desde a 6.4-D, só de cadastro sem histórico), o id no evento deixa de apontar para
  um cadastro, mas pode ser casado com backups antigos durante a retenção deles.
- **Pedidos de titulares e obrigações legais:** um pedido de eliminação pode conflitar com a guarda de registros de
  segurança; a política deve dizer o que prevalece e por quanto tempo.

A sugestão de **24 meses** (auditoria da Etapa 6.4) é uma hipótese, **não** uma decisão aprovada. Quando aprovada, a
remoção deve ser uma operação explícita e registrada (e alinhada à retenção dos backups), não um efeito colateral.

## Exclusão de aluno (V12, Etapa 6.4-D e Política A+ P3-3)

- **Exclusão definitiva:** só administrador, e só de aluno **sem histórico oficial**: nenhuma linha em `attendance`, `promotions`,
  `skills`, `skill_history`, `grad_enrollments`, `grad_records`, `grad_evaluations`, `stock_movements`, `crm_leads.student_id`
  ou `checkin_requests` com `status = 'confirmed'` (mesmo sem presença atual). Com histórico: **409** e nada é apagado; o caminho é
  **inativar** (situação "inativo"), que preserva tudo.
- **Prévia (`GET /api/students/:id/delete-preview`):** consulta administrativa que valida a autorização (`admin`, **403** com
  `action_denied` para professor) **antes** de verificar a existência do aluno (**404** só para administrador), impedindo
  enumeração de IDs. Informa `allowed`, `blockers`, contagens dos registros auxiliares que serão removidos, contas do Portal
  afetadas (sem dados pessoais) e um `preview_token` assinado (`v2`, validade de 10 minutos, HMAC-SHA256 derivado via
  HKDF-SHA256 do `pass_hash` do administrador com separação de domínio, vinculando criptograficamente ator, `student_id`,
  timestamp de emissão, contagens do snapshot e `stateHash`).
- **Token obrigatório no `DELETE /api/students/:id`:** a ausência de `preview_token` é recusada com **400** (`preview_required`),
  sem fallback para exclusão direta. Token malformado, adulterado, de outro aluno ou de outro administrador retorna **400**
  (`preview_invalid`); token expirado retorna **409** (`preview_expired`); mudança de estado desde a prévia retorna **409**
  (`preview_stale`). Em todos os casos, exige-se nova prévia e nenhuma alteração é feita no banco.
- **Limpeza explícita e atomicidade:** tudo ocorre em um único `db.batch` (revalidando administrador ativo e ausência de bloqueios
  dentro da transação, sem depender de `ON DELETE CASCADE`): grava `student_deleted` com as contagens reais calculadas no banco,
  remove `checkin_requests`, `crm_interactions`, `crm_tasks`, `student_instructors`, zera `crm_leads.referred_student_id`, exclui
  fisicamente contas do Portal órfãs (sem outro vínculo ativo) junto com suas sessões e convites (preservando integralmente contas
  de responsável com outros alunos ativos), remove `portal_links` e, por último, exclui o registro em `students`. Testado em
  `tests/student_delete.mjs`.

EST-01 (produtos e estoque, migração 009). Alvo nulo; ids, campos e quantidades; nunca nome de produto, observação ou dado do
aluno. Entradas, saídas e entregas comuns ficam na própria `stock_movements` (imutável), sem evento duplicado. Negações:
`action_denied` com `stock_admin` (catálogo) ou `stock_adjust` (ajuste e correção).

| Evento | `detail` |
|---|---|
| `stock_category_created` / `stock_category_updated` | `categoria`; `campos` (`name`, `active`) |
| `stock_product_created` / `stock_product_updated` | `produto`, `variacoes`, `categoria`; `campos` (`name`, `description`, `category_id`, `active`) |
| `stock_variant_created` / `stock_variant_updated` | `produto`, `variacao`, `saldo_inicial`; `campos` (`name`, `size`, `color`, `sku`, `min_qty`, `active`) |
| `stock_adjusted` | `movimento`, `variacao`, `motivo` (`ajuste_entrada`, `ajuste_saida`, `correcao`), `quantidade`, `corrige` |

GRD-01 (graduação por modalidade, migração 010). Configuração com alvo nulo; trajetória, promoção, correção, observações e
avaliações com o aluno como alvo. Ids, campos alterados, número de etapas, salto e resultado; nunca nome de aluno, faixa,
sistema ou critério, observação, justificativa ou comentário. Registros de graduação e avaliações ficam nas próprias tabelas
(imutáveis). Negações: `action_denied` com `grad_admin` (configuração), `grad_correct` (correção) ou `grad_evaluation_annul`
(anular avaliação realizada).

| Evento | `detail` |
|---|---|
| `grad_system_created` / `grad_system_updated` | `sistema`, `faixas`, `criterios`; `campos` (`modality`, `name`, `description`, `active`) |
| `grad_level_created` / `grad_level_updated` / `grad_level_deleted` | `sistema`, `faixa`; `campos` (`name`, `degrees`, `color`, `color2`, `active`) |
| `grad_levels_reordered` | `sistema`, `faixas` |
| `grad_criterion_created` / `grad_criterion_updated` | `sistema`, `criterio`; `campos` (`name`, `description`, `active`) |
| `grad_enrolled` | `sistema`, `trajetoria`, `registro` |
| `grad_promoted` | `sistema`, `trajetoria`, `registro`, `etapas`, `salto` |
| `grad_corrected` | `sistema`, `trajetoria`, `registro`, `corrige` |
| `grad_notes_updated` | `sistema`, `trajetoria` |
| `grad_evaluation_saved` | `sistema`, `avaliacao`, `situacao` (`agendada`, `realizada`), `resultado`, `criterios` |
| `grad_evaluation_cancelled` | `sistema`, `avaliacao`, `de` (`agendada` = cancelada, `realizada` = anulada) |
