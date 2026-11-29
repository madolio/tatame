# Entrega 2 (Agenda V1): roteiro de implantação

**Estado deste documento: roteiro. Nada abaixo foi executado.** Branch `entrega-2-agenda` (commit `9457531` + este documento), 11 commits à frente da `main` `6eba6f6` e 0 atrás (a `main` é ancestral: integração possível por fast-forward). Nenhuma operação remota, push ou deploy foi feito.

Legenda: **[LEITURA]** não altera nada. **[LOCAL]** altera só a máquina do operador (arquivos, git local). **[ALTERA REMOTO]** altera staging, produção ou o GitHub; só com autorização explícita do responsável, passo a passo.

## 0. Pontos que precisam de decisão ANTES de começar

1. **Estado real das migrações na produção.** A documentação do repositório (`docs/validacao-d1.md`, seção 4, 2026-11-16) diz que a produção (`tatame-db`) **nunca foi acessada** e que **001 a 003 não foram aplicadas**. Já a Entrega 1 foi dada como concluída com a produção rodando `6eba6f6`, e esse Worker exige 001 e 002. Os dois fatos não fecham sem uma conferência. O passo C1 (somente leitura) resolve isso, e o resto da fase C depende do resultado:
   - **Cenário P1 (esperado):** `check` mostra 000 a 003 registradas, schema esperado → aplicar só a 004.
   - **Cenário P2:** sem `d1_migrations` / formato `17f1fbd` → o caminho é linha de base + 001 a 004 de uma vez. Esse caminho **nunca foi ensaiado no D1 real** (blocos D, E e F do ensaio não foram executados). Nesse caso, não seguir para a produção sem antes ensaiá-lo em staging (fase B, variante B-P2).
   - **Qualquer outro resultado** (`divergente`, `contem_alteracoes_posteriores`): parar e decidir com o responsável.
2. **Como a produção é publicada.** O repositório não documenta o método (o projeto Pages é configurado pelo painel). Preciso saber se é: (a) integração Git do Pages com a `main`, ou (b) `wrangler pages deploy` manual. Isso muda a fase D.
3. **Ambiente de preview do Pages.** Se a integração Git estiver ativa, **dar push em `entrega-2-agenda` pode disparar um preview automático**. Os previews usam os bindings do ambiente *Preview* do painel. Se o binding `DB` do Preview apontar para a produção, o preview **gravaria na produção**. Conferir no painel (Settings → Bindings → Preview) **antes de qualquer push**: o `DB` do Preview tem de ser inexistente ou apontar para `tatame-staging`. Se não der para garantir, publicar a branch só depois de desativar previews de branch.
4. **Rollback de banco em produção.** O wrapper só executa `sql` e `timetravel-restore` em `staging`/`restore-test`; **produção não é aceita** para esses (documentado em 8 e 12 de `docs/operacao-banco.md`). Por isso não há caminho gated para reverter a 004 em produção. Veja a seção 7: a reversão de banco é, em regra, desnecessária (a 004 é aditiva e inerte sem o Worker novo), e um restore de produção exigiria um procedimento com autorização própria, ainda não implementado.

## 1. Pré-requisitos (máquina do operador)

| # | Passo | Tipo | Comando / critério |
|---|---|---|---|
| 1.1 | Worktree limpa, commit conferido | [LEITURA] | `git -C C:\Users\kik3p\tatame-entrega-2 status -sb` → `## entrega-2-agenda`, sem alterações; `git log --oneline -3` → topo = este documento sobre `9457531` |
| 1.2 | Dependências e wrangler fixado | [LOCAL] | `npm install`; `node node_modules/wrangler/bin/wrangler.js --version` → `4.155.0` |
| 1.3 | Login Cloudflare (conta de menor permissão: D1 e Pages) | [ALTERA remoto: só sessão local] | `node node_modules/wrangler/bin/wrangler.js login`. Nunca colar token em arquivo ou chat |
| 1.4 | Variáveis fora do repositório e fora do OneDrive | [LOCAL] | `set TATAME_EVIDENCE_DIR=C:\TatameEvidence` · `set TATAME_BACKUP_DIR=<disco cifrado>` · `set TATAME_BACKUP_KEY_FILE=<arquivo da chave>` |
| 1.5 | Chave de backup válida | [LEITURA] | `node tools/db.mjs key-check` → chave conferida (id exibido, sem o valor) |
| 1.6 | Suíte completa verde | [LOCAL] | `npm test` → exit 0; e2e: `set TATAME_CHROME=<chrome.exe>` e `node tests/e2e.mjs` → 14 passos, "sem erros no console" |

Nota sobre `TATAME_EVIDENCE_DIR`: o checkpoint registra que testes locais herdam essa variável e poluem o arquivo de evidências. Antes de `npm test`, **limpe a variável** (`set TATAME_EVIDENCE_DIR=`) e só a defina para as operações remotas.

## 2. Fase A: ensaio dos arquivos, sem rede

| # | Passo | Tipo | Critério de aprovação |
|---|---|---|---|
| A1 | Backup sintético sem a 004 e `migrate` local: coberto por `tests/db_synthetic.mjs` ("migrate: aplica 001 a 004, nesta ordem") e `tests/db_migrate.mjs` | [LOCAL] | `npm test` verde (já exigido em 1.6) |
| A2 | Rollback local da 004 | [LOCAL] | já coberto por `npm test`: "rollback da 004 remove tabela e travas sem apagar aulas" e "aplicar os rollbacks 004, 003, 002 e 001 volta exatamente ao schema de 000_base" |
| A3 | Conteúdo da 004 | [LEITURA] | `db/migrations/004_agenda_cancelamento.sql`: 1 tabela, 4 índices, 3 triggers (`BEGIN … END`). **Risco a confirmar no D1 real:** execução de `CREATE TRIGGER` com ponto e vírgula interno por `wrangler d1 migrations apply`. A 003 também tem triggers e também nunca rodou no D1 real, então é a mesma dúvida; o staging responde |

## 3. Fase B: staging (`tatame-staging`, dados sintéticos)

Staging tem `app_url` `PENDENTE` (não existe projeto Pages de staging). Logo, o ensaio é **só de banco**; testes HTTP do Worker não são possíveis ali sem criar esse projeto (fora do escopo atual).

| # | Passo | Tipo | Comando | Critério de aprovação |
|---|---|---|---|---|
| B1 | Identidade do banco | [LEITURA] | `node tools/db.mjs identify --env staging` | nome `tatame-staging` e UUID conferem; diferente do da produção |
| B2 | Estado antes | [LEITURA] | `node tools/db.mjs check --env staging` | registra quais migrações estão registradas, schema esperado, `quick_check` ok, FKs ok. **Guardar a saída** |
| B3 | Bookmark Time Travel | [LEITURA] | `node tools/db.mjs timetravel-info --env staging` | bookmark anotado |
| B4 | Simulação | [LEITURA] | `node tools/db.mjs migrate --env staging --dry-run` | lista as pendentes (esperado: `004`; se também 001 a 003, esse é o ensaio E que faltava) |
| B5 | Aplicar | **[ALTERA REMOTO: staging]** | `node tools/db.mjs migrate --env staging` | "aplicada: 004_agenda_cancelamento.sql"; verificação posterior: registro completo, schema esperado, `quick_check` e FKs ok |
| B6 | Estado depois | [LEITURA] | `node tools/db.mjs check --env staging` | 000 a 004 registradas; `agenda_exceptions` e os 3 triggers no schema |
| B7 | Ensaio das travas (dados sintéticos) | **[ALTERA REMOTO: staging]** | ver 3.1 | resultados esperados em 3.1 |
| B8 | Limpeza do ensaio | **[ALTERA REMOTO: staging]** | `node tools/db.mjs sql --env staging --confirm-destination=tatame-staging --command "DELETE FROM lessons WHERE id LIKE 'ens-%'"` | 0 linhas `ens-%` restantes; `check` ainda ok |
| B9 | (Opcional, recomendado) Ensaio do rollback em staging | **[ALTERA REMOTO: staging]** | `node tools/db.mjs sql --env staging --confirm-destination=tatame-staging --file db/rollbacks/004_agenda_cancelamento.down.sql`, depois remover a linha da 004 de `d1_migrations` e reaplicar com `migrate` | tabela e triggers somem; `check` ok; reaplicar volta ao estado de B6. Confirma também a atomicidade de arquivo SQL (dúvida D do ensaio) |

**Variante B-P2** (só se o cenário P2 da seção 0 valer): antes de B5, no staging, `node tools/db-synthetic.mjs --base` → backup sintético no formato `17f1fbd`; importar em staging (`import`), rodar `baseline` → `identica`, `baseline-register --confirm-baseline=000_base.sql`, `migrate`. Critério: 000 a 004 aplicadas e `check` ok. Isso ensaia o caminho exato da produção.

### 3.1 Ensaio das travas no staging (B7), um comando por vez

Usam o primeiro cadastro de equipe existente como professor. Datas relativas a hoje (UTC).

1. Aula futura A (deve **passar**): `... sql --env staging --confirm-destination=tatame-staging --command "INSERT INTO lessons (id,date,start_time,end_time,instructor_id) SELECT 'ens-0001',date('now','+30 day'),'09:00','10:00',id FROM staff LIMIT 1"`
2. Aula futura B sobreposta, mesmo professor (deve **FALHAR** com `conflito_professor`): mesmo comando com `'ens-0002'` e `'09:30','10:30'`. O comando falhar é o resultado esperado.
3. Aula futura C encostada (deve **passar**): `'ens-0003'`, `'10:00','11:00'`.
4. Aulas passadas D e E sobrepostas, mesmo professor (**ambas passam**: chamadas retroativas e de hoje continuam livres): `'ens-0004'` e `'ens-0005'` com `date('now','-30 day')`, `'09:00','10:00'` e `'09:30','10:30'`.
5. Tabela e triggers: `... --command "SELECT name FROM sqlite_schema WHERE name IN ('agenda_exceptions','lessons_no_instructor_overlap_ins','lessons_no_instructor_overlap_upd','agenda_exc_restore_no_overlap') ORDER BY name"` → 4 nomes.

Critério: 1, 3, 4 e 5 passam; 2 falha com a mensagem `conflito_professor`; nenhuma linha fora de `ens-%` foi tocada. Interromper se 2 **não** falhar (trava inativa) ou se 4 falhar (a regra "só futuras" não está valendo).

Fuso: as travas comparam a data da aula com `date('now', '-3 hours')` (dia de Brasília, igual ao Worker). A janela 21h–24h está coberta por `tests/agenda_fuso.mjs` (relógio fixado). Em staging, antes do ensaio, confirmar que o D1 aceita a expressão: `... sql --env staging --confirm-destination=tatame-staging --command "SELECT date('now','-3 hours') AS d_br, date('now') AS d_utc"` (somente leitura; `d_br` é o dia de Brasília).

## 4. Fase C: produção, banco (`tatame-db`)

Todos os comandos de produção exigem `--confirm-production=tatame-db`, terminal interativo e redigitar o nome. Nenhum deles é executado sem autorização.

| # | Passo | Tipo | Comando | Critério |
|---|---|---|---|---|
| C1 | Identidade | [LEITURA] | `node tools/db.mjs identify --env production --confirm-production=tatame-db` | nome/UUID conferem |
| C2 | **Estado real** (resolve a seção 0, item 1) | [LEITURA] | `node tools/db.mjs check --env production --confirm-production=tatame-db` | Cenário P1: 000 a 003 registradas e schema esperado. Se vier `baseline`/sem registro → P2; parar |
| C3 | Se P2: veredito da linha de base | [LEITURA] | `node tools/db.mjs baseline --env production --confirm-production=tatame-db` | `identica` para seguir; qualquer outro: parar |
| C4 | Backup antes de migrar, fora do horário de aula | [LEITURA do banco; grava arquivo local] | `node tools/db.mjs export --env production --confirm-production=tatame-db` | backup `.tbk` criado e verificado |
| C5 | Verificar o backup | [LEITURA] | `node tools/db.mjs verify --backup <id>` | autenticado, íntegro, contagens e schema ok |
| C6 | Bookmark Time Travel | [LEITURA] | `node tools/db.mjs timetravel-info --env production --confirm-production=tatame-db` | **anotar** (insumo do rollback) |
| C7 | Simulação | [LEITURA] | `node tools/db.mjs migrate --env production --confirm-production=tatame-db --dry-run` | P1: só `004` pendente |
| C8 | **Aplicar a 004** | **[ALTERA REMOTO: PRODUÇÃO]** | `node tools/db.mjs migrate --env production --confirm-production=tatame-db` | "aplicada: 004…"; verificação posterior ok |
| C9 | Estado depois | [LEITURA] | `node tools/db.mjs check --env production --confirm-production=tatame-db` | 000 a 004 registradas, schema esperado, `quick_check` e FKs ok; contagens de alunos, aulas e presenças iguais às do manifesto de C4 |

A ordem **banco antes do código** é segura: o Worker atual não conhece `agenda_exceptions` e não cria aulas futuras (rejeita datas futuras), então as travas nunca disparam para ele. O Worker novo, por sua vez, funciona antes ou depois da 004 (sem a tabela responde 501 nas rotas de cancelamento).

## 5. Fase D: publicação do código

Pré-condições: C9 ok (ou decisão explícita de publicar antes) e a seção 0, itens 2 e 3, resolvidos.

| # | Passo | Tipo | Comando | Critério |
|---|---|---|---|---|
| D1 | Conferir o destino do push e que a branch não existe no remoto | [LEITURA] | `git remote -v` → `github.com/madolio/tatame`; `git ls-remote --heads origin entrega-2-agenda` → vazio | |
| D2 | Conferir preview do Pages (seção 0, item 3) | [LEITURA, no painel] | Settings → Bindings → Preview | `DB` do Preview ausente ou = `tatame-staging` |
| D3 | Publicar a branch | **[ALTERA REMOTO: GitHub]** | `git push -u origin entrega-2-agenda` | branch criada; `origin/entrega-2-agenda` = `git rev-parse HEAD` |
| D4 | Revisão conjunta do diff (conflitos já simulados: nenhum) | [LEITURA] | `git diff --stat main...entrega-2-agenda`; PR no GitHub | só `web/`, testes, `db/`, `tools/db*`, `docs/` |
| D5 | Integrar na `main` (preserva os 11 commits, sem merge cego) | **[ALTERA REMOTO: GitHub]** | opção 1 (recomendada, revisável): PR `entrega-2-agenda` → `main`, "merge commit" ou "rebase and merge". Opção 2: `git switch main && git merge --ff-only entrega-2-agenda && git push origin main` | `main` = commit da branch; `git rev-list --left-right --count origin/main...origin/entrega-2-agenda` → `0 0` |
| D6 | Deploy | **[ALTERA REMOTO: PRODUÇÃO]** | (a) integração Git: automático ao atualizar a `main`; (b) manual: o comando de deploy atual do projeto Pages | o deployment novo no painel aponta para o commit de D5 |

Anotar **antes de D5/D6** o ID do deployment de produção atual no painel do Pages (insumo do rollback de código).

## 6. Fase E: testes funcionais após a publicação

Em produção, com dados reais: use **uma aula de teste claramente nomeada** ("TESTE-AGENDA") e remova-a no fim. Cada gravação deixa linhas de auditoria (esperado). Faça com uma conta de administrador e uma de professor.

| # | Verificação | Tipo | Esperado |
|---|---|---|---|
| E1 | Carrega o painel e login/logout | [LEITURA] | sem erro; aba Agenda aparece e abre na semana atual; sem erro no console |
| E2 | Semana e dia, mobile e desktop | [LEITURA] | aulas da grade aparecem; navegação de semana; filtros |
| E3 | Aula de hoje e chamada | [ALTERA] | "Fazer chamada" abre o editor; **não salvar chamada real**; só abrir e fechar |
| E4 | Programar aula futura (TESTE-AGENDA) | [ALTERA PRODUÇÃO] | aparece "Programada" |
| E5 | Conflito de professor (futuro) | [ALTERA PRODUÇÃO] | segunda aula sobreposta do mesmo professor → mensagem "já tem aula"; nada gravado |
| E6 | Chamada retroativa não afetada | [LEITURA] | registrar chamadas de passado/hoje com o mesmo responsável em horários que se cruzam continua permitido (já provado em `agenda.mjs`; só conferir que a tela não bloqueia) |
| E7 | Cancelar a aula de teste | [ALTERA PRODUÇÃO] | professor autor: cancela; aparece "Cancelada"; `lesson_cancelled` na auditoria |
| E8 | Reposição | [ALTERA PRODUÇÃO] | "Marcar reposição" cria a aula nova ligada; segunda reposição recusada |
| E9 | Restaurar | [ALTERA PRODUÇÃO] | volta normal; `lesson_restored` na auditoria; restaurar de novo → recusado |
| E10 | Permissões | [ALTERA PRODUÇÃO] | professor **não** vê "Marcar feriado" nem cancela turma da grade; administrador vê |
| E11 | Presença preservada | [LEITURA] | uma aula já realizada não oferece "Cancelar" |
| E12 | Limpeza | [ALTERA PRODUÇÃO] | remover as aulas TESTE-AGENDA (cancelamentos e reposição de teste) |
| E13 | `check` final | [LEITURA] | `node tools/db.mjs check --env production --confirm-production=tatame-db` → ok; contagens de alunos e presenças inalteradas desde C4 |

Interromper e acionar a seção 7 se: erro 500 em `/api/agenda`, qualquer perda de presença, login/sessão afetados, ou o `check` do E13 acusar divergência.

## 7. Rollback

### 7.1 Código (rápido, sem tocar no banco)
1. **Preferido:** no painel do Pages, promover/reverter para o deployment de produção anterior (ID anotado em D5). Efeito imediato.
2. **Git:** `git revert -m 1 <merge>` (ou `git revert <faixa>`) numa branch, PR, merge e deploy. **Nunca** `reset --hard`/force-push na `main`.
3. Efeito no banco: **nenhum**. O Worker anterior não usa a 004 e a ignora. As travas só disparam para aulas de data futura, que o Worker anterior não cria; aulas futuras já criadas pelo Worker novo continuam no banco; **não verifiquei** como o painel antigo as exibe na lista de chamadas (as métricas do painel já as excluem por `data <= hoje`). Se isso incomodar, removê-las pela Agenda antes do rollback.

### 7.2 Banco (só se a 004 causar dano real, o que não se espera)
1. **Não reverter sozinho.** Parar alterações e avisar a equipe (`docs/operacao-banco.md`, 9.1).
2. Guardar a saída de `check` e as evidências.
3. A reversão de arquivo está testada (`db/rollbacks/004_agenda_cancelamento.down.sql`: remove os 3 triggers e a tabela, sem apagar aulas; `npm test` prova schema idêntico ao de 000..003). **O wrapper não executa `sql` em produção.** Aplicá-la exigiria `wrangler d1 execute tatame-db --remote --file db/rollbacks/004_agenda_cancelamento.down.sql` fora do wrapper e remover a linha da 004 de `d1_migrations`: **procedimento manual com autorização própria do responsável**, fora do portão de identidade/evidências. Decisão pendente: autorizar esse caminho excepcional ou estender o wrapper (trabalho novo, não feito).
4. Dano de dados: Time Travel até o bookmark de C6 (janela de 7 dias no plano gratuito). **O wrapper não restaura produção**; restore de produção é procedimento separado, ainda não implementado e que exige autorização específica. Alternativa: último backup verificado (C4/C5) importado em banco novo e troca do binding no painel (9.2 da documentação).
5. Depois de qualquer reversão: `check`, e só então decidir sobre reaplicar.

Critério de decisão: **dano só de funcionalidade** (Agenda) → 7.1 resolve. **Dano de dados** → 7.2.

## 8. Sequência de execução, em ordem

| Ordem | Passo | Tipo |
|---|---|---|
| 1 | 1.1–1.6 pré-requisitos (1.3 abre sessão) | [LEITURA/LOCAL] |
| 2 | A1–A3 ensaio local | [LOCAL/LEITURA] |
| 3 | B1–B4 staging: identidade, estado, bookmark, simulação | [LEITURA] |
| 4 | B5 migrate em staging | **[ALTERA REMOTO: staging]** |
| 5 | B6 check | [LEITURA] |
| 6 | B7–B8 ensaio das travas e limpeza (B9 opcional) | **[ALTERA REMOTO: staging]** |
| 7 | C1–C3 produção: identidade, estado real, baseline se P2 | [LEITURA] |
| 8 | **Parada de decisão:** resultado de C2 (P1/P2) e seção 0, itens 2 e 3 | decisão |
| 9 | C4–C7 backup, verify, bookmark, simulação | [LEITURA; grava backup local] |
| 10 | C8 migrate 004 em produção | **[ALTERA REMOTO: PRODUÇÃO]** |
| 11 | C9 check | [LEITURA] |
| 12 | D1–D2, D4 conferências | [LEITURA] |
| 13 | D3 push da branch | **[ALTERA REMOTO: GitHub]** |
| 14 | D5 integração na `main` | **[ALTERA REMOTO: GitHub]** |
| 15 | D6 deploy | **[ALTERA REMOTO: PRODUÇÃO]** |
| 16 | E1–E13 testes funcionais (E4–E12 gravam e limpam dados de teste) | [LEITURA/ALTERA PRODUÇÃO] |
| 17 | Registrar o encerramento: evidências, commit da documentação | [LOCAL] |

## 9. Fora do escopo desta entrega
- Portal do Aluno (não iniciado).
- Projeto Pages de staging e `staging-check` HTTP.
- Correção da herança de `TATAME_EVIDENCE_DIR` pelos testes.
- Restore de produção por Time Travel pelo wrapper.

## 10. Registro: ensaio em staging (2026-11-16)
- `tatame-staging` estava em 000 a 003 (schema `94804b6c328f5089…`, o mesmo que o registro local de evidências mostra para a produção após a migração de 2026-11-16 09:51 local). `migrate --env staging` aplicou só a 004: schema `29cbcc484d66c326…`, `integrity_check` e FKs ok, contagens iguais (35 alunos, 81 aulas, 130 presenças, 0 exceções).
- Ensaio das travas no D1 real (via `sql --env staging`, linhas `ens-*`, removidas ao fim): sobreposição futura e de amanhã bloqueada; encostada, hoje e passada passam; UPDATE futuro bloqueado e de hoje preservado; restaurar sobre aula ativa bloqueado e livre passa; feriado duplicado ativo bloqueado. O wrapper oculta o texto do erro: os bloqueios foram provados pelo estado do banco e por controle em horário livre.
- Não validado: o Worker contra o D1 remoto (o `workerd` não inicia nesta máquina). Pendência da fase de estabilização.
- Produção: o `check` ao vivo continua pendente. A confirmação interativa de `--env production` recusou o nome digitado em uma tentativa; causa não demonstrada.
