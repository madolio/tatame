# Portal do Aluno V1

Estado: **P1 a P8 e P10** prontas na branch `portal-p10-protecao-portal` (migração, autenticação, administração pela
equipe, leituras, interface em `/aluno/`, Família e proteção). A **P9** (PWA do portal) está com o Chat 1, em branch própria.
Nada publicado: sem push, merge ou deploy; produção e staging não foram tocados.

## 1. Arquitetura
| Camada | Onde | O quê |
|---|---|---|
| Banco | `db/migrations/005_portal_aluno.sql` | `portal_accounts`, `portal_links`, `portal_invites`, `portal_sessions`, `student_instructors`; triggers de coerência e imutabilidade dos vínculos |
| Worker | `web/_worker.js`, bloco do portal | sessão própria (`currentPortal`), regra de acesso única (`portalEligibility` + `portalAgeBlock`), rotas `/api/portal/*` (aluno) e rotas da equipe; projeções fechadas (`portalPick`) |
| Interface do aluno | `web/aluno/` (`index.html`, `portal.css`, `portal.js`) | aplicação própria (não carrega nada do app da equipe); `/aluno` → 308 → `/aluno/`; navegação por hash |
| Interface da equipe | `web/app.js`, aba **Portal** da ficha do aluno | situação do acesso, convites, revogação |

Princípios: o servidor decide tudo (a interface só mostra o que a API devolveu); cada requisição do aluno reconfere conta,
vínculo, situação do aluno e regra etária; nenhuma resposta do portal leva dado interno da equipe ou de outro aluno.

## 2. Decisões aprovadas
- Não existe cadastro público. A conta só nasce de um **convite emitido pela equipe**.
- Recuperação de senha = a equipe emite **novo convite** (uso único, 72 h). Não há e-mail automático.
- Adolescentes menores de 18 anos **poderão** ter conta individual, com regras próprias, **ainda não definidas** (seção 6).

## 3. Rotas e permissões
### Aluno ou responsável (cookie `tatame_pid`)
| Rota | Sessão | Observação |
|---|---|---|
| `POST /api/portal/activate` | não | `email`, `code`, `password` (`password_confirm` opcional) |
| `POST /api/portal/login` | não | `email`, `password` |
| `POST /api/portal/logout` | opcional | encerra só esta sessão; sempre apaga o cookie |
| `POST /api/portal/logout-all` | sim | encerra todas as sessões da conta |
| `POST /api/portal/password` | sim | `current`, `password` |
| `GET /api/portal/me` | sim | `{ account: { name, kind }, students: [{ id, name }] }` |
| `GET /api/portal/students/:id` | sim | início: aluno (id, nome, faixa, graus, situação), até 5 próximas aulas em 14 dias, presença e progresso resumidos, professor |
| `GET /api/portal/students/:id/agenda?from&to` | sim | grade da academia (padrão 14 dias, máx. 42) com estado da aula e se **este** aluno esteve |
| `GET /api/portal/students/:id/attendance?from&to` | sim | aulas em que o aluno esteve (padrão 90 dias, máx. 366) e o total |
| `GET /api/portal/students/:id/progress` | sim | faixa e datas, critérios, percentual, experiência, aprendizado, histórico de graduações |

- `:id` precisa estar na lista de alunos liberados da sessão; fora dela = **404**, idêntico ao de aluno inexistente.
- Toda escrita exige `x-tatame: 1` (CSRF). Corpo acima de 256 KB, JSON inválido ou tipos errados = 4xx, sem detalhes internos.
- `/api/portal/*` desconhecido nunca cai nas rotas da equipe (sem sessão: 401; com sessão: 404).
- Projeção fechada: **nunca** saem observações, objetivos, telefone, e-mail, nascimento, peso, notas de técnica, tema ou
  observações de aula, motivo de cancelamento, autor de graduação, ids ou e-mails da equipe, lista ou contagem de presentes,
  outros alunos. O nome do professor aparece. Respostas com `no-store`.

### Equipe (cookie da equipe; o do portal não serve)
| Rota | Quem | Observação |
|---|---|---|
| `GET /api/students/:id/portal` | equipe | situação (`sem_acesso`, `convite_pendente`, `ativo`, `bloqueado` + motivo), contas vinculadas |
| `POST /api/students/:id/portal/invite` | equipe | `{ kind, email, name? }` cria conta + vínculo + convite; `{ account_id }` reemite |
| `POST /api/portal/links/:id/revoke` | admin, ou quem criou o vínculo há menos de 7 dias | o aluno sai daquela conta |
| `POST /api/portal/accounts/:id/revoke` | admin, ou quem criou a conta há menos de 7 dias | desativa a conta inteira |

Negações registradas como `action_denied` (`portal_link_revoke`, `portal_account_revoke`). Nenhuma rota do portal cria
conta da equipe ou administrador.

## 4. Ativação e recuperação
1. A equipe emite o convite na ficha do aluno (aba Portal). O código (26 caracteres, 130 bits) aparece **uma única vez**; no
   banco fica só `SHA-256('tatame-portal-invite:' + código normalizado)`; na auditoria, nunca.
2. A pessoa abre `/aluno/`, "Ativar acesso", e informa e-mail, código e uma senha nova. Consumo atômico: duas ativações
   simultâneas com o mesmo código, uma vence.
3. Validade 72 h, uso único, **um convite pendente por conta**: emitir outro antes da ativação **substitui** o anterior (o
   código antigo deixa de valer). 5 códigos errados com o e-mail da conta revogam o convite.
4. **Recuperação:** numa conta já ativada, o convite novo serve para criar outra senha; ao ser usado, encerra todas as sessões.
   As sessões antigas **não** caem na emissão (quem perdeu a senha ainda não usou o código).
5. Responsável com vários filhos: **um** acesso vale para todos. Se o responsável já está ativo, vincular outro filho não gera
   convite (a senha dele continua). Se ainda não ativou, o segundo vínculo reemite o convite: vale o código mais recente.

## 5. Sessão
- Cookie `tatame_pid`: `Path=/api/portal`, HttpOnly, Secure, SameSite=Strict. O JS do portal não lê nem grava cookie.
- 14 dias de inatividade (renovada quando faltam menos de 7), teto de 60 dias desde o login.
- **No máximo 10 sessões por conta** (P10): o login acima do teto encerra as mais antigas.
- Troca de senha: exige a atual (5 conferências por 15 min), encerra todas as sessões, invalida convites pendentes e devolve
  uma sessão nova. "Sair de todos os aparelhos" encerra todas.
- Acesso retirado (conta desativada, vínculo revogado, aluno inativo, regra etária) vale na **próxima requisição** (401). Aluno
  trancado mantém leitura. A interface reconfere `/api/portal/me` a cada troca de tela.

## 6. Política etária (implementada: regra fechada; definição pendente)
A divisão de idades e a exigência de autorização do responsável **não foram definidas**. O Worker aplica a regra **fechada**
(`PORTAL_MINOR_POLICY = null`, ponto único `portalAgeBlock`):

| Conta | Situação | Emitir convite | Ativar / entrar |
|---|---|---|---|
| `student` | 18 anos ou mais (fuso da academia) | sim | sim |
| `student` | menor de 18 | não (409) | não (403, `politica_etaria_pendente`) |
| `student` | sem data de nascimento | não (409) | não (403, `idade_desconhecida`) |
| `guardian` | qualquer idade do aluno vinculado | sim | sim |

A conferência vale em cada requisição: corrigir a data de nascimento para menor tira o acesso na hora.
**Pendente de decisão do produto:** faixas de idade, autorização do responsável e o que um adolescente pode ver.

## 7. Responsáveis e vários alunos
- O responsável vê só os alunos vinculados e liberados (lista de `/api/portal/me`, montada pelo servidor).
- Com dois ou mais alunos, a tela **Família** é a primeira depois de entrar: resumo, um card por filho e atalho para o portal
  individual; avisos só com fatos da API (critérios cumpridos, matrícula trancada, nenhuma presença registrada em 30 dias).
  Uma consulta por filho; falha de um aparece só no card dele.
- O seletor no topo troca o aluno; o id escolhido fica em `sessionStorage` e é sempre conferido contra a lista do servidor.
  Respostas atrasadas do aluno anterior são descartadas.

## 8. Telas
Família (2+ alunos), Início, Agenda (semana a semana, ±6 semanas), Presença (mês a mês, até 24 meses), Progresso (critérios e
histórico; graduação nunca é automática) e Perfil (conta, troca de senha, sair, sair de todos). Estados de carregamento, erro
com "Tentar de novo" e vazio em todas. Celular primeiro (navegação inferior); desktop com barra lateral.

## 9. Proteções contra abuso (verificadas por `tests/portal_abuse.mjs`)
| Risco | Proteção |
|---|---|
| Descobrir se um e-mail tem conta | login: mesma resposta 401 (e mesmo cálculo de hash) para e-mail inexistente, senha errada, conta não ativada e desativada; ativação: mesma 400 para e-mail inexistente, código errado, usado, vencido |
| Descobrir ids de alunos | 404 idêntico para aluno alheio e inexistente |
| Força bruta de senha | 15 min: 8 erros por (e-mail, rede), 20 por conta (todas as redes), 30 por rede |
| Força bruta de convite | 8 por (e-mail, rede), 30 por rede; 5 erros revogam o convite; 130 bits |
| Convite reutilizado, vencido ou substituído | uso único, 72 h, um pendente por conta |
| Sessão roubada ou esquecida | sair, sair de todos, troca de senha, revogação pela equipe; teto de 10 sessões |
| Token forjado ou da equipe no cookie do portal | 401 (só hash de 64 hex que exista em `portal_sessions`) |
| Cookie do portal nas rotas da equipe (e vice-versa) | 401 |
| CSRF | `x-tatame: 1` em toda escrita; SameSite=Strict |
| Erro revelando detalhes | mensagens fixas; nenhuma pilha, SQL ou caminho |
| Encher a auditoria com credencial válida de conta barrada | `portal_access_denied` limitado a 1 por (conta, etapa, motivo) a cada 15 min |

## 10. Auditoria
Eventos em `docs/auditoria.md` (seção Portal do Aluno): ativação, login (sucesso e limite), troca de senha, sair de todos,
negação de acesso, convite emitido, vínculo criado e revogado, conta desativada, negações da equipe. Nunca: senha, código,
token, e-mail ou nome (a conta vai como UUID em `detail.conta`). Leituras não são registradas.

## 11. Procedimentos da equipe
- **Dar acesso:** ficha do aluno → aba Portal → "Convidar o aluno" (adulto com data de nascimento) ou "Convidar responsável".
  Entregue o código pessoalmente ou por canal de confiança; ele não aparece de novo.
- **Esqueceu a senha:** na mesma aba, "Nova senha (novo convite)". Avise que o código anterior deixa de valer.
- **Código perdido antes de ativar:** "Reemitir convite". Só o mais recente vale.
- **Tirar o acesso de um filho:** "Desvincular" (a conta continua para os outros filhos). **Encerrar a conta:** "Desativar
  conta" (todas as sessões caem). Professor só desfaz o que ele mesmo criou há menos de 7 dias; o resto é com o administrador.
- **Conta própria recusada por idade ou data de nascimento:** é a política fechada (seção 6); use conta de responsável.

## 12. Limitações conhecidas
- **D1 real:** nada do portal rodou no D1 remoto. O `workerd` quebra nesta máquina Windows (access violation, VC++ ausente);
  a validação foi local (SQLite com o mesmo esquema e o Worker importado nos testes).
- **Agenda:** é a grade da academia; a API não liga aluno a turma (a tela diz isso).
- **Presença:** só presenças registradas; não há dado oficial de ausência.
- **Conta desativada:** não pode ser reativada pela interface; o e-mail fica bloqueado para novos convites.
- **PWA:** o `sw.js` da raiz tem escopo `/` e também atende `/aluno/` (rede primeiro); a guarda e o manifest próprio do portal
  são a P9 (Chat 1).
- **Cálculo:** Início e Progresso recalculam as métricas da academia inteira por requisição (como a ficha da equipe).
- Limites de tentativa usam a rede informada por `cf-connecting-ip` (Cloudflare); sem ela, todas as tentativas caem no mesmo balde.

## 13. Testes
| Suíte | Cobre |
|---|---|
| `tests/portal_schema.mjs` | migração 005, rollback, restrições |
| `tests/portal_auth.mjs` | ativação, login, sessão, senha, política etária |
| `tests/portal_staff.mjs` | rotas da equipe, permissões, convites, revogação |
| `tests/portal_isolation.mjs` | leituras, projeção fechada, IDOR, revalidação |
| `tests/portal_abuse.mjs` | enumeração, limites, convites, sessões, cookies cruzados, erros, auditoria |
| `tests/permissions.mjs` | linha de matriz para cada rota |
| `npm run test:e2e:portal` | navegador (390 px e 1280 px): todas as telas, estados, sessões, Família |
