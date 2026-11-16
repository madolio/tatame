# Portal do Aluno V1

Estado: **P1** (migração 005) e **P2** (autenticação) prontas na branch `portal-p2-auth`. Equipe (P3), leituras (P4), telas
(P5 a P8), PWA do portal (P9) e abuso completo (P10) a seguir. Nada publicado.

## Decisões aprovadas
- Não existe cadastro público. A conta do portal só nasce de um **convite emitido pela equipe** (P3).
- Recuperação de senha = a equipe emite **novo convite** (uso único, 72 h). Sem e-mail automático nesta versão.
- Adolescentes menores de 18 anos **poderão** ter conta individual, com regras próprias de proteção e autorização.

## Pendente de decisão: política etária
A divisão de idades e a exigência de autorização do responsável **ainda não foram definidas**. Até lá, o Worker aplica a regra
**fechada** (`PORTAL_MINOR_POLICY = null` em `web/_worker.js`):

| Conta | Situação | Ativar / entrar |
|---|---|---|
| `student` | 18 anos ou mais (no fuso da academia, no dia) | permitido |
| `student` | menor de 18 | **recusado** (403, `politica_etaria_pendente`) |
| `student` | sem data de nascimento | **recusado** (403, `idade_desconhecida`) |
| `guardian` | qualquer idade do aluno vinculado | permitido |

A conferência vale na ativação, no login **e em cada requisição com sessão**: corrigir a data de nascimento para menor tira o
acesso na hora. Para liberar adolescentes, a política aprovada entra em `portalEligibility` (ponto único), com testes.

## Autenticação (P2)
- **Convite:** 26 caracteres Crockford (130 bits); no banco só `SHA-256('tatame-portal-invite:' + código normalizado)`.
  Validade 72 h; uso único; 5 tentativas erradas com o e-mail da conta revogam o convite; um convite pendente por conta.
  Ativação = e-mail + código + senha nova; consumo atômico (duas ativações simultâneas: uma vence). Numa conta já ativada,
  o convite novo redefine a senha e encerra todas as sessões (`recuperacao: true`).
- **Login:** e-mail e senha; limites de 15 min por (e-mail, rede) 8, por rede 30, por conta 20; resposta e tempo iguais para
  e-mail inexistente, senha errada e conta não ativada.
- **Sessão:** cookie `tatame_pid` (`Path=/api/portal`, HttpOnly, Secure, SameSite=Strict), tabela `portal_sessions`;
  14 dias de inatividade (renovada quando faltam menos de 7), teto de 60 dias desde o login. O cookie da equipe nunca autentica
  no portal e vice-versa.
- **Senha:** política da equipe (10 a 128, sem senhas comuns, diferente de e-mail e nome). Troca exige a atual (5 conferências
  por 15 min), encerra todas as sessões, invalida convites pendentes e devolve uma sessão nova.
- **Acesso retirado:** conta desativada, vínculo revogado ou aluno inativo valem na próxima requisição (401). Aluno trancado
  mantém leitura.

## Rotas (P2)
| Rota | Sessão | Observação |
|---|---|---|
| `POST /api/portal/activate` | não | `email`, `code`, `password` (`password_confirm` opcional) |
| `POST /api/portal/login` | não | `email`, `password` |
| `POST /api/portal/logout` | opcional | encerra só esta sessão; sempre apaga o cookie |
| `GET /api/portal/me` | sim | `{ account: { name, kind }, students: [{ id, name }] }` |
| `POST /api/portal/password` | sim | `current`, `password` |
| `POST /api/portal/logout-all` | sim | encerra todas as sessões da conta |

Toda escrita exige `x-tatame: 1`. `/api/portal/*` desconhecido = 404 (nunca cai nas rotas da equipe), exceto
`/api/portal/accounts/…` e `/api/portal/links/…`, reservados às rotas da equipe da P3.

## Testes
`tests/portal_schema.mjs` (P1) e `tests/portal_auth.mjs` (P2), no `npm test`; linhas do portal em `tests/permissions.mjs`.
Auditoria: `docs/auditoria.md`, seção do Portal do Aluno.
