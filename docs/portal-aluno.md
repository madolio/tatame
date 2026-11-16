# Portal do Aluno V1

Estado: **P1** a **P8** prontas na branch `portal-p8-visao-familia` (migração, autenticação, administração pela equipe,
leituras, casca em `/aluno/`, Início, Agenda, Presença, Progresso, Perfil e Família). PWA do portal (P9) e abuso completo
(P10) a seguir. Nada publicado.

## Família (P8)
- Só para contas com **dois ou mais** alunos liberados pelo servidor: entra na navegação e é a primeira tela depois de entrar.
  Com um só aluno, a seção não aparece e `#/familia` volta ao Início.
- Uma consulta `GET /api/portal/students/:id` por filho (sem endpoint novo; o Worker confere cada id). Falha de um filho aparece
  só no card dele, com "Tentar de novo"; uma rodada que termina depois de o responsável sair da tela é descartada.
- Resumo (alunos, aulas da família em 30 dias, quantos cumpriram os critérios), um card por filho (faixa, aulas em 30 dias,
  última aula, percentual da próxima graduação, próxima aula, professor, "Abrir portal de …", que seleciona o filho e abre o
  Início), avisos **só com fatos da API** (critérios cumpridos, matrícula trancada, nenhuma presença registrada em 30 dias) e
  próximas aulas. Como a grade é da academia, cada aula aparece uma vez, sem atribuí-la a um filho; a tela diz isso.
- Ativação: o texto explica que o código mais recente substitui o anterior e que um acesso vale para todos os filhos.
  O painel da equipe não foi alterado nesta etapa (fora do escopo autorizado).

## Presença, Progresso e Perfil (P7)
- **Presença** (`.../attendance?from&to`): um mês por consulta (mês atual até hoje), navegação até 24 meses para trás, sem
  meses futuros. Números do mês (presenças, dias de treino, semanas com treino) e total geral da API; calendário do mês com os
  dias de presença; lista por dia (turma, horário, modalidade). **A API só devolve presenças registradas**: a tela não mostra
  nem calcula ausências (não existe dado oficial de "deveria ter ido"), e diz isso ao aluno.
- **Progresso** (`.../progress`): graduação atual e datas; próxima graduação com o percentual da API; cada critério com
  atual/meta, barra e "cumprido"/"ainda não cumprido" (campo `met` da API); quando `ready`, aviso de que **a graduação não é
  automática e a decisão é do professor** (nenhuma escrita é feita); experiência, aprendizado e histórico de graduações (data,
  tipo, faixa, graus; sem autor nem observação).
- **Perfil**: conta (nome, tipo) e alunos vinculados; **troca de senha** por `POST /api/portal/password` com a senha atual
  (o Worker valida política, limite de tentativas e "diferente da atual"; a mensagem de erro é a do servidor). Sucesso: as
  outras sessões caem e esta recebe sessão nova (cookie HttpOnly); o formulário é limpo em qualquer resultado. Sair e sair de
  todos os aparelhos continuam. Esqueceu a senha = novo convite da academia (sem e-mail).

## Início e Agenda (P6)
- **Início** (`GET /api/portal/students/:id`): graduação com a faixa desenhada (cor + ponteira com um traço por grau; ponteira
  vermelha na preta), professor responsável, quatro números de presença (30 dias, média semanal, total, última aula), barra até
  a próxima graduação (com "critérios cumpridos" quando for o caso; quem gradua é o professor) e até 5 próximas aulas em 14 dias.
- **Agenda** (`.../agenda?from&to`): uma semana por vez, de segunda a domingo (7 dias por consulta; a API aceita até 42), com
  navegação até 6 semanas para trás e para frente e "voltar para esta semana". Cada dia mostra as aulas ou "Sem aulas"; cada aula,
  horário, turma, modalidade, nível e professor, com estado **prevista**, **realizada** ou **cancelada** (feriado indicado) e a
  marca **"Você foi"** quando o aluno escolhido esteve. Resumo da semana e legenda.
- **Limitação (assumida, não contornada):** a agenda é a **grade de toda a academia**, porque a API não tem a noção de "turmas
  do aluno" e a P6 não inventa essa regra. Só a marca de presença é individual. A tela diz isso ao aluno.
- Estados: esqueleto ao carregar, "Não foi possível carregar" com "Tentar de novo", vazio por dia e na lista de próximas aulas.
  Ao trocar de aluno, as telas pedem os dados de novo; uma resposta que chega depois da troca é descartada.
- Só rotas `/api/portal/*`; o id vem da lista de `/api/portal/me` e o Worker confere de novo (P4).

## Interface (P5)
`web/aluno/` (`index.html`, `portal.css`, `portal.js`): arquivos próprios, sem nada do app da equipe. `/aluno` → 308 → `/aluno/`.
Rotas por hash: `#/entrar`, `#/ativar` (públicas) e `#/inicio`, `#/agenda`, `#/presenca`, `#/progresso`, `#/perfil`.
- Celular: barra superior com o aluno (seletor só se houver mais de um vinculado) e navegação inferior; desktop (≥ 900 px): barra lateral.
- `VIEWS` em `portal.js` é o ponto de encaixe da P6/P7: cada tela recebe `{ me, student, api }` e devolve HTML. Hoje, Início,
  Todas as cinco telas estão implementadas (P6 e P7).
- Sessão: o JS não toca no cookie (`tatame_pid` é HttpOnly). Qualquer 401 encerra a sessão local e volta à entrada com aviso;
  cada troca de tela reconfere `/api/portal/me` (sessão revogada cai; filho desvinculado some do seletor). 403 na entrada mostra
  a mensagem de bloqueio do servidor (conta desativada, sem vínculo, política etária).
- Senha e código: nunca guardados; o formulário é limpo após o envio e as senhas são apagadas após erro. Só o id do aluno
  escolhido vai para `sessionStorage`, sempre conferido contra a lista do servidor.
- Pendência coordenada com o Chat 1 (P9): o `sw.js` da raiz tem escopo `/` e hoje também atende `/aluno/` (rede primeiro, cache
  dos arquivos). Precisa da guarda `if (url.pathname.startsWith('/aluno/')) return;` antes de publicar o portal.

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

A conferência vale na emissão do convite pela equipe (409, nada é criado), na ativação, no login **e em cada requisição com
sessão**: corrigir a data de nascimento para menor tira o acesso na hora. Para liberar adolescentes, a política aprovada entra
em `portalAgeBlock` (ponto único, usado por `portalEligibility` e pela emissão), com testes.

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

Toda escrita exige `x-tatame: 1`. `/api/portal/*` desconhecido nunca cai nas rotas da equipe (sem sessão do portal: 401; com
ela: 404), exceto `/api/portal/accounts/…` e `/api/portal/links/…`, que são rotas da equipe (abaixo).

## Administração pela equipe (P3)
Sessão da **equipe** (o cookie do portal não serve). Na ficha do aluno, aba **Portal**.

| Rota | Quem | Observação |
|---|---|---|
| `GET /api/students/:id/portal` | equipe | situação: `sem_acesso`, `convite_pendente`, `ativo`, `bloqueado` (com motivo); contas vinculadas; se a conta própria pode ser convidada |
| `POST /api/students/:id/portal/invite` | equipe | `{ kind: 'student'\|'guardian', email, name? }` cria conta + vínculo + convite; `{ account_id }` reemite (primeiro acesso ou nova senha) |
| `POST /api/portal/links/:id/revoke` | admin, ou quem criou o vínculo há menos de 7 dias | o aluno sai daquela conta; se era o último vínculo, sessões e convite pendente acabam |
| `POST /api/portal/accounts/:id/revoke` | admin, ou quem criou a conta há menos de 7 dias | desativa a conta: todos os vínculos, sessões e convite pendente |

- **Código:** gerado no Worker (26 caracteres Crockford), devolvido **só na resposta da emissão** (`issued.code`, `no-store`);
  no banco e na auditoria nunca aparece. O app mostra numa folha e não guarda; perdeu, reemite.
- **Reemitir:** revoga o convite pendente anterior no mesmo lote (um pendente por conta). Numa conta já ativada é a recuperação
  de senha; as sessões antigas só caem quando o código novo é usado.
- **Conta própria:** o nome vem do cadastro do aluno; recusada (409) para menor de 18, sem data de nascimento ou aluno inativo,
  e se o aluno já tem conta própria. **Responsável:** com nome; se o e-mail já é de um responsável ativo, só ganha o vínculo
  (ativado: sem convite novo; a senha continua).
- **E-mail:** único entre as contas do portal; o de uma conta desativada não é reaproveitado (limitação: reativar fica para depois).
- Campos fora de `account_id`, `kind`, `email`, `name` = 400. Nenhuma rota cria conta da equipe. Não há cadastro público.

## Leituras (P4)
Sessão do **portal**. `:id` é sempre um aluno da lista da sessão, que `currentPortal` remonta a cada requisição (conta ativa,
vínculo não revogado, aluno não inativo, regra etária). Fora da lista = **404**, com a mesma resposta de aluno inexistente.
Parâmetros extras na URL são ignorados; a interface não filtra nada que o Worker não tenha filtrado.

| Rota | Conteúdo |
|---|---|
| `GET /api/portal/students/:id` | início: aluno (id, nome, faixa, graus, situação), próximas aulas (até 5 em 14 dias), presença resumida, progresso resumido, professor responsável (nome) |
| `GET /api/portal/students/:id/agenda?from&to` | agenda da academia (padrão: 14 dias; máx. 42): horário, turma, modalidade, nível, professor, `prevista`/`registrada`/`cancelada`, e se **este** aluno esteve |
| `GET /api/portal/students/:id/attendance?from&to` | aulas em que o aluno esteve (padrão: 90 dias; máx. 366) e o total |
| `GET /api/portal/students/:id/progress` | faixa e datas, critérios da próxima graduação, experiência, aprendizado, histórico de graduações (data, tipo, faixa, graus) |

Projeção fechada (`portalPick`, campo a campo). **Nunca** saem: observações, objetivos, telefone, e-mail, nascimento, peso,
notas de técnica, tema/observações da aula (aula avulsa aparece como "Aula avulsa"), motivo de cancelamento, autor de
graduação, ids/e-mails da equipe, lista ou contagem de presentes, "costumam vir", outros alunos. O nome do professor aparece
(aula e professor responsável). Respostas com `no-store`.

## Testes
`tests/portal_schema.mjs` (P1), `tests/portal_auth.mjs` (P2), `tests/portal_staff.mjs` (P3) e `tests/portal_isolation.mjs`
(P4), no `npm test`; linhas do portal em `tests/permissions.mjs`. Navegador: `npm run test:e2e:portal` (`tests/e2e_portal.mjs`).
Auditoria: `docs/auditoria.md`, seção do Portal do Aluno.
