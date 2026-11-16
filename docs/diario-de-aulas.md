# Diário de Aulas

O professor registra o que foi trabalhado numa aula e publica para os alunos que estiveram nela. Branch `diario-aulas`.
Nada publicado: sem push, merge ou deploy; produção e staging não foram tocados.

## 1. Diagnóstico do modelo (antes de implementar)
| Tabela | O que liga | Observação |
|---|---|---|
| `classes` | turma da grade (dia, horário, professor) | **não tem lista de alunos** |
| `lessons` | aula gravada (data, horário, `class_id` opcional, professor, quem registrou) | `title` (tema) e `notes` são texto interno da equipe |
| `attendance` | aluno ↔ aula | **única ligação entre aluno e aula** |
| `lesson_techniques` | técnicas marcadas na chamada | alimentam as métricas de aprendizado |

**Não existe matrícula em turma.** Mostrar o diário "para a turma" exigiria uma relação nova (aluno ↔ turma) que o sistema não
tem. Não foi criada.

## 2. Regra de acesso adotada
Um registro aparece no Portal para um aluno **se e somente se**:
1. está **publicado** (rascunho nunca sai da equipe); e
2. o aluno tem **presença registrada** naquela aula (`attendance`); e
3. o aluno está na lista liberada da sessão (conta ativa, vínculo, aluno não inativo, regra etária: a mesma do Portal).

A regra está na consulta do Worker (`portalJournal`), não na interface. Consequências, todas testadas:
- aluno da mesma turma que faltou **não** vê; quem esteve vê;
- presença retirada da chamada = o registro some para aquele aluno; despublicar = some para todos;
- responsável vê o diário de cada filho conforme as presenças **daquele** filho;
- id de aula alheia na URL = 404, igual a aula inexistente.

**Se a academia quiser** que o aluno veja o diário de aulas da turma em que não esteve (para revisar a aula perdida), é preciso
decidir e criar a matrícula em turma; fica como pendência de produto.

## 3. Banco (migração 006)
`db/migrations/006_diario_de_aulas.sql` + `db/rollbacks/006_diario_de_aulas.down.sql`.
- `lesson_journal` (1 por aula, cascata ao excluir a aula): `content` (3–4000, obrigatório), `objective` (≤600), `guidance`
  (≤2000), `movements` (lista JSON, ≤20), `published` + `published_at`, autor e datas.
- `lesson_journal_techniques`: técnicas do catálogo citadas. Separada de `lesson_techniques` de propósito: o diário não altera as
  métricas calculadas a partir da chamada (a tela sugere as técnicas da chamada como ponto de partida).
- Anonimização: o texto do diário é sempre substituído; movimentos zerados.

## 4. Permissões da equipe
| Ação | Quem |
|---|---|
| Ver a lista e qualquer diário | equipe |
| Escrever o primeiro registro de uma aula | administrador, o professor da aula ou quem registrou a aula |
| Editar um registro existente | administrador, ou quem o escreveu há menos de 7 dias (mesma regra de editar chamada) |
| Aula futura | não recebe diário (409) |

Negação gravada como `action_denied` (`journal_save`, `autoria_ou_prazo`). Salvar grava `journal_saved` com contagens
(técnicas, movimentos, publicado), **nunca o texto**.

## 5. Rotas
| Rota | Sessão | O quê |
|---|---|---|
| `GET /api/journal?from&to` | equipe | aulas gravadas do período (máx. 92 dias, padrão 30) com situação do diário, presentes e `can_edit` |
| `GET /api/lessons/:id/journal` | equipe | aula, registro (se houver), técnicas da chamada (sugestão), `can_edit` |
| `PUT /api/lessons/:id/journal` | equipe | `{ content, objective, guidance, movements, technique_ids, published }`; outros campos = 400 |
| `GET /api/portal/students/:id/journal?from&to` | portal | registros visíveis (padrão 180 dias, máx. 366) |
| `GET /api/portal/students/:id/journal/:aula` | portal | um registro visível, ou 404 |

Projeção do Portal (lista fechada): data, horário, turma (ou "Aula avulsa"), modalidade, professor, conteúdo, objetivo, orientação,
movimentos, técnicas (nome e categoria), data de publicação. **Nunca**: tema ou observações internas da aula, ids ou e-mails da
equipe, autor, outros alunos, presentes, rascunhos.

## 6. Telas
- **Equipe, aba Diário:** números do período (aulas, publicadas, rascunhos, sem registro), filtros, períodos de 30 dias, lista por
  dia com situação e ação ("Escrever", "Editar", "Ver"). Editor: cabeçalho da aula com quantos alunos presentes veem o registro,
  conteúdo, objetivo, técnicas com busca no catálogo, movimentos em lista, orientações, "Salvar rascunho" e "Publicar". Aviso de que
  tudo ali é escrito para os alunos.
- **Portal, Diário:** números (aulas com diário, técnicas trabalhadas, último registro), lista por mês, cartão por aula, blocos de
  180 dias com "ver anteriores"; detalhe com objetivo em destaque, conteúdo, técnicas por categoria, movimentos numerados e a
  orientação do professor. Estados de carregamento, vazio, erro e não encontrado.

## 7. Testes
- `tests/journal.mjs` (no `npm test`): restrições da 006, permissões, validação, auditoria sem texto, isolamento por presença,
  rascunho, despublicar, presença retirada, período, cookies cruzados, cascata.
- `tests/permissions.mjs`: linhas das cinco rotas.
- `npm run test:e2e:journal`: professor escreve e publica pela tela; aluna lê lista e detalhe; aula alheia; outro aluno; vazio; erro.

## 8. Limitações e pendências
- Sem matrícula em turma (seção 2): o diário só alcança quem esteve na aula.
- Só aulas **gravadas** (com chamada feita) têm diário; aula prevista na grade sem chamada não aparece na lista.
- Sem anexos (vídeo, foto) nesta versão.
- Nada rodou no D1 remoto (mesma limitação do `workerd` nesta máquina Windows); a migração 006 nunca foi aplicada em staging ou produção.
