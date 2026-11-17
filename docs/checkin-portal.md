# Check-in pelo Portal do Aluno

Branch `checkin-aluno` (a partir de `checkin-tela`, `c6f90ce`). O aluno, ou o responsável pelos filhos vinculados, avisa pelo Portal
que está na aula; a equipe confirma ou recusa na tela de Check-in. **A solicitação não é presença**: a presença oficial continua só
em `attendance` e só nasce da confirmação (ou da chamada, como antes).

## Regra aprovada (16/11/2026)
- Qualquer aula **não cancelada** da grade de **hoje**, de **30 min antes do início até o fim** (`checkinWindow` em `web/_worker.js`,
  ponto único). Não existe matrícula em turma: o controle é a decisão do professor. Quando houver matrícula, troca-se só essa função.
- Responsável pode pedir pelos filhos vinculados e liberados na sessão do Portal. A política de menores não mudou.
- Quem decide: a mesma regra de alterar a chamada (autor da chamada há menos de 7 dias, ou administrador). Aula ainda sem chamada:
  qualquer pessoa da equipe; a confirmação abre a chamada pela regra existente (`saveLesson`) e quem confirmou passa a ser o autor.

## Migração 007 (`db/migrations/007_checkin_solicitacoes.sql`)
- Cria só `checkin_requests` (+3 índices). Não altera tabela existente. Rollback: `db/rollbacks/007_checkin_solicitacoes.down.sql`
  (apaga as solicitações; presenças já confirmadas ficam em `attendance`).
- Pode ser aplicada antes do Worker novo. Sem ela, o Worker novo responde 501 nas rotas de check-in e as telas escondem o recurso.
- **Não aplicada em staging nem em produção.** Ajustados: `schema.sql`, testes de cadeia/rollback/backup/base sintética e a anonimização.

## Rotas
| Rota | Sessão | O quê |
|---|---|---|
| `GET /api/portal/students/:id/checkin` | portal | aulas de hoje com janela e estado, histórico de 30 dias (projeção fechada) |
| `POST /api/portal/students/:id/checkin` | portal | `{ slot }`; pedir de novo devolve a mesma solicitação |
| `POST /api/portal/students/:id/checkin/:rid/cancel` | portal | cancela a própria solicitação pendente |
| `GET /api/checkin/requests` | equipe | solicitações do dia, com `can_decide` calculado no servidor |
| `POST /api/checkin/requests/:rid/confirm` · `/reject` | equipe | decisão; uma única transição de pendente, presença no mesmo batch |

Auditoria: `checkin_requested`, `checkin_cancelled`, `checkin_confirmed`, `checkin_rejected` (só ids) e `action_denied`/`checkin_decide`.

## Contrato com a PWA do portal (`pwa-checkin-prep`)
Rota `#/checkin` com link no menu; "Aguarde" + `aria-busy` durante o pedido; "enviado" só com 2xx; nada guardado offline.
A tela fica em `web/aluno/checkin.js` e `web/aluno/checkin.css` (fora da lista offline): `portal.css` e os arquivos da PWA não mudaram.
Na integração, dois passos de `tests/portal_pwa_browser.mjs` (que supõem a tela ausente) precisam ser atualizados pelo dono da PWA.

## Testes
`tests/checkin_requests.mjs` (no `npm test`), linhas na matriz de `tests/permissions.mjs`, `tests/e2e_checkin_portal.mjs`
(dois perfis, Chrome real, contra `node tools/dev-checkin.mjs`).

## Pendências
- Início do Portal: nome de aula longo na lista "Próximas aulas" estoura a largura em 360px (preexistente, fora deste escopo).
- Notificação push ao aluno quando o professor decide: planejada pela PWA, não implementada.
