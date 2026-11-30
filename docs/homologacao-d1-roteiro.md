# Roteiro de homologação em D1 real

Estado: **preparado, não executado**. Nenhum recurso foi criado, nenhuma migração foi aplicada, nenhum deploy foi feito e nenhum comando
remoto foi rodado. Este documento só descreve o que fazer depois da sua autorização. Complementa `docs/staging-d1-preparacao.md`
(recursos, variáveis, revisão das migrações) e `docs/financeiro-consolidacao.md` §3 (o que ainda não está provado no motor do D1).

Cada comando traz o efeito esperado. Etiquetas: **[OFFLINE]** não toca a rede · **[LEITURA]** consulta remota sem gravar ·
**[ALTERA REMOTO]** grava no banco descartável · **[CRIA RECURSO]** cria algo na Cloudflare · **[PAINEL]** feito por você no painel.

## 1. Conferências já feitas (offline)

| Pergunta | Resposta |
|---|---|
| A branch contém a consolidação? | Sim. `feat/login-portal-financeiro` descende de `43b7009` (que descende de `94c1ab2`) e tem só 3 commits depois: `f94e2f1`, `5e4a847`, `705abc6`. `git merge-base --is-ancestor 43b7009 HEAD` confirma. |
| `tatame-restore-test` é descartável? | Sim. `db/environments.json` o marca `disposable: true`, e ele não é `protected`. UUID `1f76de57-…`, diferente da produção (`3b3cbeec-…`) e do staging (`463bb48d-…`). |
| Há risco de apontar para a produção? | Não pelo wrapper (`tools/db.mjs`): ver §2. O único ponto fora do alcance do wrapper é o **binding do Pages, feito no painel** (§5); por isso há uma prova explícita no passo F3.5. |
| Há `wrangler.toml` na raiz? | Não, por decisão do projeto: o binding do Pages é do painel, e um arquivo com `pages_build_output_dir` o substituiria. `tools/homologacao-deploy.mjs` recusa pacote com esse arquivo. |

## 2. Por que o wrapper não alcança a produção

- O banco vem só de `--env <nome>` (`db/environments.json`); `--db`, `--remote`, `--config` etc. são recusados.
- `sql`, `import`, `restore-test` e `timetravel-restore` só aceitam como destino `staging` ou `restore-test`, e exigem `--confirm-destination=<nome exato>`.
- Antes de qualquer operação remota, o wrapper recusa se o UUID ou o nome do destino for o da produção, ou se dois ambientes compartilharem UUID ou nome.
- O wrapper confere na Cloudflare o UUID real do **nome** do banco e compara com o arquivo. Se divergir, nada executa.
- Sem `TATAME_EVIDENCE_DIR` válido, nenhuma operação remota real roda. Cada uma deixa um registro de evidências.
- `tests/db_identity.mjs` varre `tools/` e `tests/` e falha se qualquer arquivo fora do núcleo do wrapper executar o `wrangler d1`.

## 3. Recursos Cloudflare necessários

| # | Recurso | Situação | Ação |
|---|---|---|---|
| 1 | D1 `tatame-restore-test` | **existe** (`disposable: true`) | nenhuma criação; é o banco da homologação (recomendado) |
| 2 | Projeto Pages `tatame-homolog` (nome fixo em `tools/homologacao-deploy.mjs`) | **não existe** | criar (F3.1); autorização C |
| 3 | Binding `DB` → `tatame-restore-test` no projeto | não existe | painel (F3.2) |
| 4 | Login do wrangler | só você | `wrangler whoami` mostra as permissões (leitura) |
| 5 | Domínio, KV, R2, segredos, variáveis | **nenhum** | não configurar. Em especial, **sem** `COMM_*` |

**Alternativa B (não recomendada):** criar um D1 novo (`tatame-homologacao`). Exige `wrangler d1 create` (fora do wrapper), um ambiente novo em
`db/environments.json` e em `db/wrangler.migrations.jsonc`, e mudanças nas listas de destino do wrapper. Só vale se o `restore-test` tiver
dados que você quer guardar. Antes de decidir, o passo F1.2 mostra o estado atual dele.

Os gatilhos de imutabilidade do financeiro impedem apagar as linhas de teste. "Limpar" é voltar pelo Time Travel ao bookmark guardado no `migrate`.

## 4. Autorizações

| Autorização | Libera | Passos |
|---|---|---|
| **A: leitura remota** | consultar a Cloudflare e o banco, sem gravar | F1 |
| **B: banco descartável** | gravar em `tatame-restore-test`: migrações e smoke tests | F2 |
| **C: Pages** | criar o projeto, configurar binding e publicar | F3 |
| **D: HTTP** | exercitar as rotas no app publicado (cria dados de teste no banco descartável) | F4 |

Nenhuma implica a outra. Produção, `tatame-staging` e `tatame-preview` ficam fora de todas.

## 5. Roteiro

Terminal único, na raiz do repositório (`C:\tatame-evolucao`). As variáveis valem só nesta sessão.

### F0. Antes de tudo [OFFLINE]. Pode rodar agora, sem autorização

```powershell
git status --short                                    # esperado: vazio
git merge-base --is-ancestor 43b7009 HEAD; $LASTEXITCODE   # esperado: 0
node tools\homologacao-preflight.mjs                  # esperado: 0 ERRO; "pendente" só do que é seu (variáveis, chave)
node tests\homologacao_roteiro.mjs                    # esperado: ROTEIRO DA HOMOLOGAÇÃO OK
node tools\homologacao-deploy.mjs --commit HEAD       # esperado: SIMULAÇÃO, 59 arquivos de web/, comando do deploy, nada enviado
```

Variáveis (você define; nunca em arquivo do repositório):

```powershell
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'        # pasta fora do repositório e do OneDrive (crie antes)
```

### F1. Leitura remota (autorização A)

```powershell
node tools\db.mjs identify --env restore-test         # [LEITURA] esperado: nome tatame-restore-test, UUID 1f76de57…, "diferente da produção"
node tools\db.mjs check --env restore-test            # [LEITURA] esperado: schema atual, quick_check ok, 0 FK. Anote até que migração ele já está
node tools\db.mjs timetravel-info --env restore-test  # [LEITURA] esperado: um bookmark. Anote: é o ponto de volta
node tools\db.mjs migrate --env restore-test --dry-run   # [LEITURA] esperado: lista de pendentes (000..016 se o banco estiver vazio)
```

**Interrompe** se: o UUID/nome não bater, o `check` apontar `quick_check` ou FK com problema, ou o banco tiver equipe cadastrada que
você queira preservar (o primeiro acesso da F3.5 exige banco sem equipe).

### F2. Banco descartável (autorização B)

```powershell
node tools\db.mjs migrate --env restore-test          # [ALTERA REMOTO: restore-test] aplica 000..016 pendentes; guarda o bookmark ANTES; verifica antes e depois
node tools\db.mjs check --env restore-test            # [LEITURA] esperado: cadeia 000..016, schema = esperado (5f57ef75…), integridade ok
```

Smoke tests. Cada um é um comando separado:

```powershell
# F2.1 Fumaça do financeiro: ON CONFLICT com índice parcial, changes() e gatilhos de pagamento
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --file db\homologacao\financeiro_d1_smoke.sql
#      [ALTERA REMOTO] esperado: "arquivo executado sem erro". O --file não mostra o SELECT; confira no próximo comando.

# F2.2 Conferência do F2.1
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "SELECT (SELECT count(*) FROM fin_charges WHERE subscription_id = 'd1c00000-0000-4000-8000-0000000000b1' AND competence = '2026-02') AS c, (SELECT count(*) FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada') AS h, (SELECT json_extract(detail, '$.v') FROM fin_history WHERE action = 'smoke_pago') AS pago, (SELECT paid_cents FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1') AS depois_estorno"
#      [LEITURA] esperado: c = 1, h = 1, pago = 5000, depois_estorno = 0
```

| Ponto do motor | Como o F2.1/F2.2 prova | Se divergir |
|---|---|---|
| `ON CONFLICT (colunas) WHERE <índice parcial> DO NOTHING` | a 2ª geração da mesma competência não cria nada: **c = 1** | parar; ajustar o Worker, nunca o teste |
| `changes()` entre comandos do mesmo lote | o histórico condicionado a `changes() = 1` só entra na 1ª geração: **h = 1** | idem |
| Gatilhos de pagamento | soma ao pagar (**pago = 5000**) e subtrai ao estornar (**depois_estorno = 0**) | idem |

```powershell
# F2.3 RAISE(ABORT) isolado: cada comando DEVE FALHAR com o erro indicado (o erro prova que o gatilho dispara no D1)
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "DELETE FROM fin_payments"
#      esperado: falha com pagamento_imutavel
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "UPDATE fin_payments SET amount_cents = 1 WHERE id = 'd1c00000-0000-4000-8000-0000000000d1'"
#      esperado: falha com pagamento_imutavel
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "DELETE FROM fin_charges"
#      esperado: falha com cobranca_imutavel
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "UPDATE fin_charges SET paid_cents = 999999 WHERE id = 'd1c00000-0000-4000-8000-0000000000c1'"
#      esperado: falha com CHECK constraint failed
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "DELETE FROM fin_history"
#      esperado: falha com historico_imutavel

# F2.4 RAISE(ABORT) dentro de um lote: o arquivo DEVE FALHAR com pagamento_imutavel no 2º comando
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --file db\homologacao\d1_batch_abort.sql
#      [ALTERA REMOTO] esperado: falha com pagamento_imutavel
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "SELECT count(*) AS marcador FROM settings WHERE key = 'hom_batch_marker'"
#      [LEITURA] esperado: marcador = 0 (o 1º comando foi desfeito junto: o lote é atômico, como o Worker assume)
#      marcador = 1: PARAR e reportar; depois limpar com o comando abaixo
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "DELETE FROM settings WHERE key = 'hom_batch_marker'"
#      só se o marcador sobrou. [ALTERA REMOTO]

node tools\db.mjs check --env restore-test            # [LEITURA] esperado: schema igual ao esperado, quick_check ok, 0 FK
```

Se o `check` acusar divergência depois dos testes, é sinal de alteração de schema fora da cadeia; parar.

### F3. Projeto Pages (autorização C)

```powershell
# F3.1 [CRIA RECURSO] projeto sem nenhum deploy ainda
node node_modules\wrangler\bin\wrangler.js pages project create tatame-homolog --production-branch main
#      esperado: projeto criado, URL https://tatame-homolog.pages.dev (ainda sem conteúdo)
```

**F3.2 [PAINEL].** Pages › `tatame-homolog` › Settings › Bindings › Add › D1 database: variável **`DB`** = **`tatame-restore-test`**, ambiente
Production. **Não adicionar nenhuma variável nem segredo.** Conferir que o projeto `tatame-staging` (somente leitura) usa as mesmas
configurações de compatibilidade (data e flags) e repeti-las. O repositório não as registra.

```powershell
# F3.3 [OFFLINE] ensaio do pacote, sem enviar
node tools\homologacao-deploy.mjs --commit HEAD
#      esperado: SIMULAÇÃO, destino tatame-homolog, nada enviado

# F3.4 [ALTERA REMOTO: projeto de homologação] publica o commit (não a pasta); exige árvore limpa
node tools\homologacao-deploy.mjs --commit HEAD --publish --confirm-project=tatame-homolog
#      esperado: deployment criado em tatame-homolog; https://tatame-homolog.pages.dev/homologacao-version.json mostra o commit
```

**F3.5 Prova de que o binding NÃO é a produção.** O primeiro acesso só abre em banco sem equipe, e o código nasce no banco do `restore-test`:

```powershell
node tools\db.mjs setup-code --env restore-test       # [ALTERA REMOTO: restore-test] mostra um código de uso único (exige terminal interativo)
```

Abra `https://tatame-homolog.pages.dev` e use o código no primeiro acesso. Se a tela pedir o código e ele for aceito, o app lê o
`restore-test`. Se disser que a academia já está configurada ou recusar o código, o binding aponta para **outro** banco: **parar**,
corrigir no painel e não prosseguir. A produção tem academia e equipe, então nunca aceitaria esse código.

### F4. HTTP (autorização D)

Só com F3.5 aprovada. Em `https://tatame-homolog.pages.dev`, com a academia criada em F3.5 (dados fictícios):

1. Financeiro: criar um plano, uma assinatura, gerar a cobrança do mês **duas vezes** (a segunda não cria nada), registrar pagamento parcial, estornar.
2. Pagamento acima do saldo: o app deve recusar (409), sem lançar nada.
3. Portal: criar o convite de um aluno, ativar, ligar as mensalidades em Financeiro › Planos e abrir `/aluno/#/mensalidades` e um recibo.
4. Conferir que nada saiu da conta: nenhuma mensagem externa (`COMM_*` não está configurado).
5. `node tools\db.mjs check --env restore-test`: esperado schema igual ao esperado e integridade ok.

### F5. Encerramento

- **Voltar ao estado anterior:** `node tools\db.mjs timetravel-restore --env restore-test --confirm-destination=tatame-restore-test --bookmark=<o da F1>` (terminal interativo; sobrescreve o banco inteiro).
- Apagar o projeto Pages (painel) é por sua conta; este roteiro não o faz.
- Guardar o registro de evidências em `TATAME_EVIDENCE_DIR` (fora do repositório).
- Anexar ao relatório: saída do F2.2, as cinco falhas do F2.3, o resultado do F2.4 e o do F3.5.

## 6. Critérios

| Resultado | Decisão |
|---|---|
| F2.2 = (1, 1, 5000, 0), F2.3 com os cinco erros, F2.4 com marcador 0, F3.5 aceita | os três pontos do motor estão provados; o financeiro está liberado para a próxima etapa |
| Qualquer divergência | parar; a correção é no Worker, nunca no teste; reavaliar antes de repetir |

## 7. O que este roteiro nunca faz

Não toca `tatame-db` (produção), `tatame-staging` nem `tatame-preview`; não usa `--remote` fora do wrapper; não configura segredo; não envia
mensagem externa; não cria domínio; não faz push; não restaura backup com dados reais.

## 8. Atualização: a cadeia passou a ter a migração 016 (Gestão de Convites) — APLICADA em 27/11/2026

O código da branch `feat/admin-evolution` inclui `db/migrations/016_convites_acesso.sql` (tabela `access_invites`, aditiva, com reversão). O banco
`tatame-restore-test` foi migrado até a 015 na F2 (schema `5f1f3945f8a0a1d5…`) e, em **27/11/2026**, recebeu a **016**: registro 000–016 completo, sem
pendentes; `integrity_check` ok e 0 violações de FK; schema `5f57ef75…` (o esperado da cadeia 000..016); dados preservados (equipe 1, 36 alunos,
1 cobrança, 1 pagamento, 130 presenças). Bookmark de volta: `00000011-00000000-00005130-0a463e8057d777fb9e715e7ebc1cb6a6`.
O ambiente publicado `tatame-homolog` passou a servir o commit `fe72984` (deployment `0173b7bf`, PWA `tatame-pwa-27`), com o binding no D1 certo.
Evidências: `C:\TatameEvidence\sprints-1-2-homologacao-2026-11-27.json` (na máquina que executou).

Executado com autorização própria (fase B): `node tools\db.mjs migrate --env restore-test` (aplicou só a 016) e `check`. As rotas `/api/admin/invites`
passam a responder nesse banco (sem sessão: 401; rota pública de convite sem token: 404). Produção (`tatame-db`) e staging não foram tocados.

## 9. Migração 017, F4 autenticada e encerramento da F5 — APROVADO em 30/11/2026

- **017 (multi-academia, planos e assinatura):** aplicada no `tatame-restore-test` antes de 30/11 (registro 000–017, sem pendentes).
- **Versão homologada:** `main` em **`e18d342`** (inclui o PR #1: convites e Radar por turma), PWA **`tatame-pwa-32`**, publicada em
  `tatame-homolog` em 30/11/2026 (deployment `9ad7bc85`). Antes do deploy: `check` ok, schema igual ao esperado da cadeia 000..017, 0 FK;
  bookmark de volta `0000001f-00000000-00005133-248c782bf18b13c7fb5d85fbad13e6b8`.
- **F4 (HTTP autenticada): 25/25 itens aprovados.** Conta de teste criada pelo fluxo normal (cadastro self-service): academia
  `hom-f4-20261130t1330 Academia de Teste`, isolada da Academia Paridade. Cobertos: autenticação e sessão; multi-academia (isolamento e assinatura
  em teste); permissões (professor 403 em Financeiro, Inteligência e Convites; 401 sem sessão); Portal e Família (dois filhos, vínculo revogado);
  Financeiro (geração idempotente; pagamento acima do saldo recusado sem gravar nada; mensalidade no Portal só depois de ligada); check-in ≠ presença;
  Comunicação sem credenciais externas bloqueada (nunca simulada); as quatro correções do PR #1 (convite não queima no 409, recuperação derruba
  sessões, reemissão de convite usado recusada, Radar por turma) e a tela de Convites sem "Reemitir" no convite usado.
- **Prova do banco:** a academia criada pelo site publicado existe no `tatame-restore-test` (lida pelo wrapper) e o "Aluno Homologacao" está na
  academia padrão desse mesmo banco, invisível para a academia de teste (404). Integridade depois da F4: `quick_check` ok, 0 FK.
- **F5 (encerramento): aprovada em 30/11/2026, por decisão do responsável.** O `tatame-restore-test` **fica como está** (sem Time Travel): a academia
  de teste `hom-f4` e os dados da Academia Paridade permanecem. Evidências mantidas em `C:\TatameEvidence` (na máquina que executou):
  `f4-resultado-20261130T1330.json`, `f4-convites-20261130T1330.png` e `f4-credenciais-hom-f4.json` (senhas da academia de teste; não vai ao repositório).

## 10. Padronização do `tatame-homolog` pelo painel (decisão 4A, 30/11/2026)

O `tatame-homolog` passa a ser gerenciado **pelo painel da Cloudflare**, como a produção. Nenhum arquivo `wrangler.toml/json/jsonc` é
versionado (o repositório não tem nenhum) e a publicação usa só `node tools\homologacao-deploy.mjs --commit <ref> --publish --confirm-project=tatame-homolog`,
que **recusa** pacote com arquivo de configuração. As publicações de 27 a 30/11 usaram, fora do repositório, um `wrangler.jsonc` temporário com o binding
e a compatibilidade (o painel não estava acessível nesta máquina); por isso o projeto ficou marcado como configurado por arquivo
(`pages download config` mostra `pages_build_output_dir`). Antes da primeira publicação sem esse arquivo, conferir no painel:

1. Pages › `tatame-homolog` › Settings › Bindings › Production: D1 `DB` = `tatame-restore-test` (UUID `1f76de57-…`). Preview: nenhum binding.
2. Settings › Runtime: compatibility date **2026-11-11** (igual à produção) e **nenhuma** compatibility flag.
3. Settings › Variables and Secrets: **vazio** (sem `COMM_*`).
4. Se a tela disser que as configurações são gerenciadas por arquivo, publicar uma vez pela ferramenta oficial (sem arquivo) e conferir de novo os itens 1–3.
5. Depois: `pages download config tatame-homolog` (leitura) deve mostrar o mesmo binding; `/api/status` 200 e `check --env restore-test` ok.
