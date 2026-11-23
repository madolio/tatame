# CRM do Tatame

Estado: **CRM-02 implementado** (banco e API de interessados) na branch `crm-02-nucleo`. Telas (CRM-03), funil e histórico
(CRM-04), tarefas (CRM-05), conversão (CRM-06), retenção (CRM-07) e indicadores (CRM-08) a seguir. Nada publicado.
Especificação de origem: relatório CRM-01 (auditoria arquitetural), com as decisões D1 a D7 abaixo.

## 1. Numeração PROVISÓRIA da migração

A migração do CRM é `db/migrations/007_crm.sql`, com a reversão `db/rollbacks/007_crm.down.sql`. **O número é provisório.**
A versão desenvolvida em casa (`a5dd82f`, com o Check-in) ainda não foi integrada e pode já usar o 007.

Na integração com a base de casa:
1. Conferir qual número está livre depois das migrações de casa.
2. Renomear os dois arquivos (`git mv`) para o número livre.
3. Atualizar as referências por nome: `tools/db-synthetic.mjs` (lista de `d1_migrations`, `down('007_crm')` e a variante
   `sem-002`), `tests/backup.mjs`, `tests/backup_key.mjs`, `tests/db_migrate.mjs`, `tests/db_synthetic.mjs`,
   `tests/schema_check.mjs`, `tests/migration.mjs` e `tests/crm.mjs` (seção "reversão").
4. No `db/schema.sql`, o bloco do CRM vai para depois dos blocos de casa.
5. Rodar a suíte inteira.

**Não aplicar a 007 em staging nem em produção antes disso** (decisão D5).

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
| `crm_tasks` | Retornos e lembretes (API na CRM-05) | De um interessado **ou** de um aluno |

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

## 8. Pendências

- **CRM-03 (telas):** subabas em Alunos (D2), lista com "carregar mais", formulário com aviso de duplicata e a ficha do interessado.
- **CRM-04:** rotas de interações; mover de etapa; marcar como perdido (`lost_reason`); configurar as etapas (admin).
- **CRM-05:** rotas de tarefas.
- **CRM-06 (conversão transacional):** a exclusão de aluno (`DELETE /api/students/:id`) ainda não conhece o CRM. Um aluno
  vindo de um interessado convertido é protegido pela chave estrangeira (`RESTRICT`), mas a API devolveria um 400 genérico
  em vez do 409 "tem histórico". Ajustar junto com a conversão, que é quando esse vínculo passa a existir.
- **Integração com a base de casa:** renumerar a migração (seção 1) e reconciliar a matriz de permissões com as regras de
  equipe de casa. O CRM não toca em `attendance`, `lessons`, `staff` nem senhas.
