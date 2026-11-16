# Agenda V1: checkpoint de continuidade

Branch `agenda-v1`, base `5508ac3` (Etapa 6.4-D, estável do Chat 1). Este arquivo é só da frente de produto; não altera arquivos do Chat 1.
Detalhes de funcionamento: `docs/agenda.md`. Migração 004 (integrada na branch `entrega-2-agenda`): `db/migrations/004_agenda_cancelamento.sql` e `db/rollbacks/004_agenda_cancelamento.down.sql`.

## 1. Estado da branch
| Commit | Conteúdo |
|---|---|
| `762f98a` | API `GET /api/agenda`, aula programada, conflito de professor (app) |
| `e2557e6` | Interface: semana/dia, programar/editar, chamada pela agenda, e2e |
| `08a66cc` | Filtros, duplicar aula, aviso de conflito, atalhos, base visual de cancelamento |
| `ceaf71e` | Polimento mobile e capturas no e2e |
| `83eb6bb` | Servidor: cancelar, feriado, restaurar, reposição, eventos de auditoria, trava de conflito; SQL da migração 004 (proposta); `tests/agenda_cancel.mjs` |
| `02cbf4c` | Interface de cancelar/feriado/restaurar/reposição + passo e2e |
| seguinte | Correções do e2e e atualização deste documento |

Entrega 2 (branch `entrega-2-agenda`, integrada à `main` local por fast-forward, sem push): `e1855a0` integra a Agenda sobre a main `6eba6f6`; `0dbcb54` tolera CRLF em `tests/backup.mjs`; `9457531` põe a 004 na cadeia oficial; `227ef98` roteiro de implantação (`docs/entrega-2-implantacao.md`); `7b47ac4` trava de professor no dia de Brasília (UTC-3) + `tests/agenda_fuso.mjs`.
Staging (`tatame-staging`) já está na 004 (schema `29cbcc48…`), com as travas ensaiadas no D1 real. Produção ainda não recebeu a 004. A validação do Worker contra o D1 remoto está pendente (o `workerd` não inicia nesta máquina).

## 2. Implementado e testado
- Agenda por dia e semana (grade semanal + aulas gravadas, nada gravado em massa), estados, filtros por professor/modalidade, "Agora/Próxima", atalhos ← → T.
- Programar, editar, duplicar e remover aula programada; conflito de professor (aviso no formulário e 409 no servidor).
- Chamada pela agenda (editor existente), sem duplicidade, correção com antes/depois na auditoria.
- Servidor de cancelamento (testado com a SQL aplicada num banco de teste): cancelar ocorrência da grade (admin) ou aula gravada (autor ≤ 7 dias ou admin), feriado (admin), restaurar, reposição (uma por cancelamento), eventos `lesson_cancelled` e `lesson_restored` (sem o texto do motivo), presença nunca tocada, trava atômica de conflito por trigger.

## 3. Decisões de arquitetura e design
- Recorrência = grade semanal existente (ocorrências calculadas por consulta). Aula gravada substitui a ocorrência prevista.
- Cancelar = registro à parte em `agenda_exceptions` (não altera `lessons`): preserva histórico; restaurar preenche `restored_at`.
- Autorização reaproveitada, nada novo: aula gravada = `ownRecent`; grade e feriado = `admin()`. Negações usam `auditDenied` (ações novas `lesson_cancel`, `agenda_holiday` no catálogo).
- Recurso detecta a tabela (`hasAgendaExt`): sem ela, rotas respondem 501 e a interface não mostra os botões (`capabilities.cancel`).
- Visual: preto + vermelho `#D91F27`, Schibsted Grotesk (SIL OFL), escopo `.ag`, sem redesenho global.

## 4. Migração 004 (integrada na Entrega 2, branch `entrega-2-agenda`)
A 004 entrou na cadeia oficial (`db/migrations/`, `db/rollbacks/`), em `db/schema.sql` e nos testes que enumeram a cadeia (`schema_check`, `migration`, `db_migrate`, `db_synthetic`, `backup`, `backup_key`, `admin_integrity`, `anonymize`) e em `tools/db-synthetic.mjs` e `tools/db/anonymize.mjs` (o motivo do cancelamento é redigido na anonimização). `agenda.mjs` e `agenda_cancel.mjs` rodam no `npm test`. A trava do banco contra conflito de professor vale só para aulas de dias futuros; o Worker confere sempre as futuras. Aplicar em staging e produção só pelas ferramentas de banco gated (`docs/operacao-banco.md`); o Worker novo funciona antes ou depois da migração (sem a tabela, 501 nas rotas de cancelamento).

## 5. Testes e resultados (no último estado verificado)
- Passam: `api_test` (inclui `agenda.mjs` e `agenda_cancel.mjs`), `setup`, `bruteforce`, `password_change`, `reset`, `admin_integrity`, `audit`, `student_delete`, `permissions`, `lessons_auth`, `limits`, `validation`, `migration`, `parity`, `db_guard`, `schema_check`, `db_migrate`, `backup_crypto`, `backup_temp`, `backup_key`, `anonymize` (rodadas no commit `83eb6bb`).
- Na Entrega 2 (`7b47ac4`): `npm test` completo passa, inclusive `tests/backup.mjs` (corrigido para CRLF do Windows) e `tests/agenda_fuso.mjs`.
- E2E (`tests/e2e.mjs`): os 14 passos passam, sem erros no console, incluindo "cancelar, reposição e restaurar" (com a 004 já no schema). Corrigidos nesta rodada: toasts antigos, filtro de professor e a navegação de volta ao dia cancelado; o erro de console esperado do 409 "mesma turma no mesmo dia" passou a ser ignorado (aparecia só quando a turma de hoje era a das 07:00).
- Capturas `22` e `23` revisadas: formulário de cancelamento e cartão "Cancelada" legíveis no celular.

## 6. Limitações conhecidas
- Cancelada aparece também na aba "Chamadas" (lista de aulas) como aula comum sem presença.
- Reposição não gera evento de auditoria próprio (é uma `lesson_created` e a ligação fica em `makeup_lesson_id`).
- Cache de "tabela existe" por instância do Worker: após rollback da migração é preciso reiniciar/reimplantar.
- Edição simultânea da mesma aula: vale a última gravação.
- Feriado vale para todas as turmas; sem feriado por turma ou recorrente (anual).
- Acessibilidade só com contraste medido, sem teste de leitor de tela.

## 7. Próximos passos concretos
1. Publicação: seguir `docs/entrega-2-implantacao.md` (produção: conferência `check` ao vivo, backup, 004, push, deploy, testes E1 a E13), com autorização para cada operação remota.
2. Pendência de estabilização: validar o Worker contra o D1 remoto de staging em máquina onde o `workerd` inicie.
3. Integrar a PWA (branch `pwa-v1`, Chat 1) depois da confirmação do Chat 1; `package.json` tem a linha `test` alterada pelos dois lados.
4. Depois: Portal do Aluno (não iniciado).

## 8. Recuperar em outro computador
```
git clone https://github.com/madolio/tatame.git tatame
cd tatame
git fetch origin agenda-v1
git worktree add ../tatame-agenda agenda-v1      # ou: git checkout -b agenda-v1 origin/agenda-v1
cd ../tatame-agenda
npm install
node tests/api_test.mjs && node tests/permissions.mjs
# e2e (precisa de playwright-core e do Chrome):
#   TATAME_CHROME="<caminho do chrome.exe>" node tests/e2e.mjs
git log --oneline 5508ac3..HEAD       # deve listar os commits da seção 1 da seção 1
```
Não faça merge com `etapa-0-seguranca` sem a revisão conjunta. O trabalho do Chat 1 fica na pasta/branch dele; esta branch não depende dele.
