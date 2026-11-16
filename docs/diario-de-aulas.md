# Diário de Aulas

O professor registra o que foi trabalhado numa aula e publica para os alunos que estiveram nela. Branch `diario-aulas`; integrada à P9 em
`diario-p9-integrado` (seção 9).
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

O prazo de 7 dias conta da **criação** do registro, não da última edição. Edições do administrador não mudam a autoria: o autor
continua sendo quem escreveu o primeiro registro, e o prazo dele não é reiniciado.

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
  conteúdo, objetivo, técnicas com busca no catálogo, movimentos em lista, orientações e os botões "Salvar rascunho" e, conforme o
  estado, "Publicar" (registro novo ou em rascunho) ou "Salvar e manter publicado" (registro já publicado). Aviso de que tudo ali
  é escrito para os alunos.
- **Portal, Diário:** números (aulas com diário, técnicas trabalhadas, último registro), lista por mês, cartão por aula, blocos de
  180 dias com "ver anteriores", até 4 blocos (cerca de 2 anos; depois aparece "Mostrando os últimos 2 anos"); detalhe com objetivo em destaque, conteúdo, técnicas por categoria, movimentos numerados e a
  orientação do professor. Estados de carregamento, vazio, erro e não encontrado.

## 7. Testes
- `tests/journal.mjs` (no `npm test`): restrições da 006, permissões, validação, auditoria sem texto, isolamento por presença,
  rascunho, despublicar, presença retirada, período, cookies cruzados, cascata; responsável com dois alunos (um presente, um
  ausente), aluno não vinculado, detalhe não autorizado (404) e vínculo revogado bloqueando na hora.
- `tests/permissions.mjs`: linhas das cinco rotas.
- `npm run test:e2e:journal`: professor escreve e publica pela tela; aluna lê lista e detalhe; aula alheia; outro aluno; vazio; erro.

## 8. Limitações e pendências
- **Sem matrícula em turma (evolução futura):** hoje o diário só alcança quem esteve na aula (seção 2). A matrícula permitiria
  liberar o diário também para os alunos da turma que faltaram; exige a nova relação aluno ↔ turma e uma decisão da academia. A
  regra atual (só quem tem presença) não muda até lá.
- Só aulas **gravadas** (com chamada feita) têm diário; aula prevista na grade sem chamada não aparece na lista.
- No Portal, o aluno vê no máximo cerca de 2 anos de diário (4 blocos de 180 dias); registros mais antigos não aparecem.
- Sem anexos (vídeo, foto) nesta versão.
- Nada rodou no D1 remoto (mesma limitação do `workerd` nesta máquina Windows); a migração 006 nunca foi aplicada em staging ou produção.

## 9. Integração com a P9 (branch `diario-p9-integrado`)
Base `portal-p9-integrado` (`9f776f3`) + merge local de `diario-aulas` (`9406a19`). Único conflito: `package.json` (os dois
acrescentaram ao fim do `npm test`); ficaram `tests/journal.mjs` e `tests/portal_pwa.mjs` no `npm test`, o `test:pwa` da P9 e o
`test:e2e:journal`. Nenhum arquivo da PWA (service workers, `pwa.js`, `pwa-aluno.js`, manifestos, ícones) foi alterado aqui.

`tests/journal.mjs` ganhou o caso do responsável: dois alunos vinculados (um presente, um ausente), aluno não vinculado, detalhe
não autorizado (404) e vínculo revogado bloqueando na hora.

### Encaminhado ao Chat 1 (dono da PWA)
- **CSS da tela offline:** `/aluno/sw.js` guarda `/aluno/portal.css` na lista SHELL, e o Diário mudou esse arquivo. Online nada
  muda (rede primeiro); quem já instalou continua com a cópia antiga só na tela offline, até a versão do cache (`VERSION`) subir.
  Cabe ao Chat 1 avaliar subir a versão e garantir o CSS offline correto.
- **`test:pwa` instável (pendência herdada):** falha intermitente no primeiro acesso ("Execution context was destroyed"), que
  derruba os passos seguintes. Já acontecia na base anterior sem o Diário (`7150559`: 1 falha em 4 execuções). Não foi corrigida
  nesta integração.
