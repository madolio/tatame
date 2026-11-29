# Decisões de produto

Registro das regras de negócio aprovadas. Cada decisão traz data, origem, o que vale e onde está no código. Decisões técnicas da
Etapa 0 ficam em `docs/decisoes-etapa-0.md`. Mudar uma regra aprovada exige uma nova entrada aqui (a antiga fica, marcada como
substituída).

## D-001: Elegibilidade do check-in pelo Portal do Aluno
- **Situação:** aprovada.
- **Data:** 16/11/2026.
- **Origem:** aprovação do responsável pelo produto na conversa de trabalho do Check-in (Chat 2), ao autorizar a integração local
  `integracao-checkin-pwa`. Substitui a regra provisória de trabalho escolhida no mesmo dia.
- **Regra:**
  1. O aluno pode solicitar check-in em qualquer aula não cancelada da grade do dia.
  2. A solicitação fica disponível 30 minutos antes do início da aula e até o seu encerramento.
  3. O responsável pode solicitar pelo dependente vinculado.
  4. A presença oficial só é registrada após confirmação do professor.
- **Fora da regra:** não existe matrícula aluno-turma; o filtro é a decisão do professor. Quem confirma segue a regra de alterar a
  chamada (autor há menos de 7 dias, ou administrador).
- **Onde está:** `web/_worker.js` (`checkinSlots`, `checkinWindow`, `CHECKIN_BEFORE_MIN = 30`, `checkinRequest`, rotas de
  confirmação); teste `tests/checkin_requests.mjs` (bloco "janela"). Detalhes: `docs/checkin-portal.md`.

## D-002: Professor cadastra outros professores
- **Situação:** aprovada.
- **Data:** 24/11/2026.
- **Origem:** regra de negócio do responsável pelo produto no pedido de consolidação (integração Check-in + CRM).
- **Regra:**
  1. Não existe cadastro público (inalterado: primeiro acesso só com código de ativação; Portal só por convite).
  2. O professor cadastra alunos (já valia) e **outros professores** (`POST /api/staff` com papel `professor` ou sem papel).
  3. Criar administrador continua só do administrador (`role: 'admin'` por um professor → 403 e `action_denied` com
     `staff_create`/`requer_admin`, nada gravado).
  4. Editar, desativar, promover ou trocar a senha de alguém da equipe (`PUT /api/staff/:id`) continua só do administrador.
- **Substitui:** a regra anterior "o administrador gerencia a equipe" no item de criação (README, Perfis).
- **Onde está:** `web/_worker.js` (`POST /api/staff`), `web/app.js` (Ajustes › Equipe e `openStaff`); testes
  `tests/permissions.mjs` (cinco linhas de `POST /api/staff`) e `tests/admin_integrity.mjs` (bloco "regressão").
- **Implementação na `integracao-final-2` (D-005):** a de `d6e1220` — papel validado (ausente = professor; outro valor = 400),
  guarda atômica no INSERT (quem cadastra ainda ativo e com o mesmo papel), 409 em e-mail repetido, `ator_papel` em
  `staff_created` e e-mails da equipe ocultos para o professor. Testes: os acima e `tests/staff_create.mjs`.

## D-003: Integração Check-in + CRM (branch `integracao-final`)
- **Situação:** aprovada (técnica).
- **Data:** 24/11/2026.
- **Regra:**
  1. Migrações: `007_checkin_solicitacoes` (casa) e **`008_crm`** (renumerada da 007 provisória; nunca aplicada como 007).
  2. Barra inferior da equipe com 7 itens (o Check-in entra; o CRM fica nas subabas de Alunos, decisão D2 do CRM).
  3. Cache da PWA da equipe `tatame-pwa-9` (SHELL com `checkin.*` e `crm.*`); Portal segue no cache próprio (`tatame-aluno-*`).
  4. "Isolamento entre academias" = uma instalação (Worker + banco D1) por academia. O código não é multi-inquilino (não há
     `academy_id`); o isolamento dentro da academia (aluno x aluno, família x família no Portal) é o de `tests/portal_isolation.mjs`.

## D-004: Mural de avisos (migração 011; era 009 na branch `avisos-mural`)
- **Situação:** implementada em branch isolada; não publicada.
- **Data:** 24/11/2026.
- **Origem:** pedido de consolidação (etapa 9: próxima funcionalidade de maior valor operacional, interna ao app).
- **Regra:** professor e administrador publicam; editar/excluir = autor em até 7 dias ou administrador; público por tipo de conta
  do Portal (todos, alunos, responsáveis); turma só como referência (não existe matrícula aluno-turma); o Portal mostra só os
  avisos no ar; auditoria sem título nem texto. Detalhes: `docs/avisos.md`.
- **Por que esta e não outra:** usa dados que já existem (contas do Portal, turmas), não depende de decisão de produto pendente
  (matrícula em turma, push no iPhone) e dá à academia um canal oficial com alunos e famílias, que hoje não existe no app.

## D-005: Integração final 2 (branch `integracao-final-2`)
- **Situação:** aprovada (técnica); não publicada.
- **Data:** 25/11/2026.
- **Regra:**
  1. Base `integracao-final` @ `41fec25` (já contém `integracao-checkin-pwa` @ `a5dd82f` e o CRM `b306fd8`). Entram por merge,
     com o histórico preservado: `crm-02-nucleo` @ `7eb5202` (EST-01 e GRD-01, 20 commits desde `b306fd8`) e `avisos-mural`
     @ `6c9087b` (D-004).
  2. Numeração final das migrações: 007 Check-in, 008 CRM (as duas já em staging), **009 Estoque**, **010 Graduação**,
     **011 Avisos**. As três últimas eram provisórias (008, 009 e 009) e nunca foram aplicadas em ambiente compartilhado; só o
     cabeçalho dos arquivos mudou (o SQL é o mesmo de `7eb5202` e `6c9087b`).
  3. D-002 em uma implementação só: a de `d6e1220` (papel validado, guarda atômica no INSERT, 409 em e-mail repetido,
     `ator_papel` na auditoria, e-mails ocultos para o professor). Os testes de `23cf330` continuam.
  4. Cache da PWA da equipe `tatame-pwa-12` (acima de 9, 10 e 11 de todas as linhas); Portal em `tatame-aluno-4`.
- **Onde está:** `docs/integracao-final-2.md` (conflitos, testes, comparação com as linhas de origem e pendências).
