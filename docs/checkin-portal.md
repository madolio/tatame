# Check-in pelo Portal do Aluno

Branch `checkin-aluno` (a partir de `checkin-tela`, `c6f90ce`), integrada com a PWA do portal (`pwa-checkin-prep`) na branch local
`integracao-checkin-pwa`. O aluno, ou o responsável pelos filhos vinculados, avisa pelo Portal
que está na aula; a equipe confirma ou recusa na tela de Check-in. **A solicitação não é presença**: a presença oficial continua só
em `attendance` e só nasce da confirmação (ou da chamada, como antes).

## Elegibilidade: DECISÃO APROVADA (16/11/2026)
**Origem:** aprovada pelo responsável pelo produto em 16/11/2026, na conversa de trabalho do Check-in (Chat 2), ao autorizar a
integração local. Antes disso era regra provisória de trabalho (escolhida no mesmo dia). Registro geral: `Decisões.md`, D-001.
- O aluno pode solicitar check-in em qualquer aula **não cancelada** da grade do **dia**. Não existe matrícula em turma: o
  controle é a decisão do professor.
- A solicitação fica disponível de **30 minutos antes do início** da aula **até o seu encerramento**.
- O responsável pode solicitar pelo dependente vinculado (e liberado na sessão do Portal). A política de menores não mudou.
- A presença oficial só é registrada após a **confirmação do professor**.
Mudar qualquer item exige nova decisão registrada em `Decisões.md`.

Onde a decisão entra no código (trocar a regra = mexer só aqui):
| Ponto | O quê |
|---|---|
| `checkinSlots` (`web/_worker.js`) | **quais aulas** o aluno pode pedir: hoje, todas as da grade (`agenda()`). Matrícula ou outro critério filtra aqui. |
| `checkinWindow` + `CHECKIN_BEFORE_MIN` | **quando**: 30 min antes até o fim. |
| `checkinRequest` | confere de novo no servidor na hora do pedido (a tela nunca decide). |
| `web/aluno/checkin.js` | só exibe o que o servidor devolve (`open`, `phase`, `opens_at`); o texto "a partir de N minutos" vem da API. |
| `tests/checkin_requests.mjs` | bloco "janela" fixa a regra atual. |
A migração 007 **não** depende da regra (a solicitação guarda turma + data ou a aula). Uma matrícula seria uma tabela nova, à parte.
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
Sem conexão (`html.pa-net-off`): "Estou aqui", "Pedir de novo" e "Cancelar pedido" ficam indisponíveis e o rótulo vira "Sem conexão".
Na integração (`baa1f68`), o dono da PWA atualizou `tests/portal_pwa_browser.mjs` para a tela real de Check-in.

## Testes
`tests/checkin_requests.mjs` (no `npm test`), linhas na matriz de `tests/permissions.mjs`, `tests/e2e_checkin_portal.mjs`
(dois perfis, Chrome real, contra `node tools/dev-checkin.mjs`).

## Pendências
- Notificação push ao aluno quando o professor decide: planejada pela PWA, não implementada.
