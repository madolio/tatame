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
