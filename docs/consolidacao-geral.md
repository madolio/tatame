# Consolidação geral dos módulos

Branch `integration/consolidacao-geral` (worktree `C:\tatame-consolidacao`), criada a partir de `077a351`. Nada foi enviado
(push), publicado (deploy) ou aplicado em banco remoto. As branches e worktrees de origem não foram alteradas.

## 1. Origem de cada entrega (ancestrais conferidos com `git merge-base`)

| Frente | Branch / commit | Ancestral real | Situação |
|---|---|---|---|
| Base principal | `077a351` (Turmas + Eventos + Portal completo) | , | ponto de partida |
| Dashboard e Inteligência | `feat/dashboard-inteligencia` `baa558a` | `077a351` (1 commit) | merge sem conflito |
| Comunicação e Automações | `feat/comunicacao-automacoes` `93c156c` | `077a351` (1 commit) | 6 arquivos em conflito |
| Financeiro | `feat/financeiro` `276a4c6` (entrega) + `faa8fd5` (documentação) | `7f914ee` (Turmas), 2 commits | 15 arquivos em conflito |
| Reconstrução visual | `crm-02-nucleo` `3c7e497` (outro repositório, `C:\Users\kik3p\tatame-crm`) | `7eb5202`, 68 commits antes da base | 7 arquivos em conflito |

`crm-02-nucleo` vive em outro repositório Git. Ele foi trazido por `git fetch` local para a referência
`refs/remotes/local-crm/crm-02-nucleo` (somente leitura na origem).

Commits da integração (ordem): `ce744b9` Inteligência, `bb7b0f0` Comunicação, `904845a` Financeiro + renumeração, `2a18490` Visual,
e as correções posteriores. Todos os commits originais das frentes continuam no histórico (merges `--no-ff`).

## 2. Cadeia de migrations (definitiva)

| Nº | Arquivo | Origem |
|---|---|---|
| 000 a 012 | base até Turmas e Matrículas | inalteradas |
| 013 | `013_eventos_campeonatos.sql` | Eventos (inalterada) |
| **014** | `014_financeiro.sql` | era `013_financeiro.sql` |
| **015** | `015_comunicacao_automacoes.sql` | era `014_comunicacao_automacoes.sql` |

Nenhuma migration renumerada tinha sido aplicada em banco remoto. Reversões (`db/rollbacks/`) renumeradas junto e conferidas
(`db_migrate`: 015 a 001 volta exatamente ao schema de `000_base`). `db/schema.sql` carrega duas vezes sem erro e é idêntico à cadeia
(`schema_check`). Renumerar também exigiu corrigir dependências escondidas no número: o teste da Comunicação pulava os arquivos com
prefixo `014_`, e a lista de gatilhos, as contagens e os textos dos testes de cadeia.

## 3. Conflitos e como foram resolvidos (integração funcional, nenhum arquivo escolhido inteiro)

- **`web/_worker.js`:** os blocos de Inteligência e Comunicação são grandes inserções no mesmo ponto; o Git os entrelaçou com
  trechos comuns no meio. Cada módulo foi remontado inteiro (bloco completo da Inteligência, depois o da Comunicação). Ações negadas,
  catálogo de auditoria e alvos de exportação receberam a união. Colisão de nome real: Comunicação e Financeiro declaravam `finSeen`;
  ficou um só detector (`hasFin`), que a Comunicação usa como `hasFinanceiro`. A exclusão segura de aluno soma o bloqueio
  `event_history` (Eventos) ao `financeiro`, com consulta e parâmetros conferidos.
- **`web/app.js`:** destaque do menu, ficha do aluno (abas Eventos, Mensagens e Financeiro), cartões de Ajustes (o do Dashboard fica
  dentro do bloco do administrador; o do Financeiro tem bloco próprio) e ganchos `igOnNav`, `cmOnNav`, `evOnNav`, `finOnNav`.
- **`web/sw.js`:** uma só versão do PWA (**21**) e a união das listas de arquivos (36 itens, todos existentes).
- **`package.json`, `web/index.html`, `tests/permissions.mjs`, `tools/db/anonymize.mjs`, `db/schema.sql`:** união.
- **Visual:** a barra inferior do celular passa a 6 itens (Painel, Alunos, Check-in, Agenda, Diário, Mais), porque o Check-in nasceu
  depois do visual. A barra lateral ganha a seção Gestão (Estoque, Graduação, Comunicação, Financeiro, Ajustes); o menu "Mais" traz
  Comunicação, Financeiro e Dashboard conforme o perfil. Turmas e Eventos seguem sob a Agenda; o Dashboard sob o Painel. Itens de
  administrador usam `data-admin`, ocultados em `renderSide`, porque o shell é desenhado antes de o perfil ser conhecido.

## 4. Integração real entre módulos (sem esquema simulado)

As frentes Inteligência e Comunicação tinham sido escritas contra o Financeiro e testadas com tabelas `fin_*` **reduzidas e
simuladas**. Isso foi trocado:

- Inteligência: o dashboard consome cobranças, pagamentos e despesas criados pela **API real** do Financeiro. Valores conferidos:
  recebido R$ 250,00, previsto R$ 450,00, despesas R$ 90,00, resultado R$ 160,00, atraso R$ 200,00, inadimplência 100%. O modo
  "sem módulo" usa a reversão real da migração (`available = false`, CSV 501).
- Comunicação: o filtro de segmentação por inadimplência e a automação `mensalidade_vencida` usam cobrança criada pelo Financeiro
  real. Sem o módulo (Academia B sem as tabelas), o filtro responde 409 e a automação é pulada com explicação.
- As colunas que as duas frentes consultam (`amount_cents`, `discount_cents`, `surcharge_cents`, `paid_cents`, `cancelled_at`,
  `due_date`, `paid_at`, `reversed_at`, `fin_subscriptions.status`) coincidem com o schema do Financeiro.

## 5. Testes (resultados reais, árvore consolidada)

- `npm test`: **3651 verificações, 0 falhas** (inclui `financeiro`, `comunicacao`, `inteligencia`, `eventos`, `turmas_matriculas`,
  `permissions` com todas as rotas, `schema_check`, `migration`, `db_migrate`, `backup`, `anonymize`, `sw_offline`, `pwa_cache`).
- E2E em Chrome, todos com exit 0: `pwa_browser` 21, `portal_pwa_browser` 30, e2e 15, acesso 7, exclusão 10, estoque 12,
  graduação 15, turmas 7, eventos 7, inteligência 2, comunicação 3, financeiro 13, CRM 73, portal 46, portal completo 6,
  diário 10, check-in 117, avisos 2, portal UX 10, `producao_compat` 18.
- `producao_compat`: as migrations 004 a 015 aplicam sobre um banco com dados (12 de 12), os dados ficam intactos, `foreign_key_check`
  e `quick_check` limpos, objetos iguais a `db/schema.sql`.
- Varredura de navegação como Administrador e Professor, em 360 px e 1280 px, em 22 telas mais a ficha do aluno: nenhuma rolagem
  lateral, nenhum título espremido, nenhum erro de JavaScript. O Professor não vê Financeiro nem Dashboard (recusados pelo servidor).
- Um defeito real achado nessa varredura e corrigido: o nome longo da aula de hoje no Painel era cortado em 360 px.
- Um falso alarme esclarecido: o E2E do check-in falhou uma vez porque duas execuções minhas disputaram as mesmas portas; sozinho,
  passa (117 verificações, 3 de 3 em repetição).

## 6. O que ainda não foi feito

- **Ensaio em D1 real.** O `workerd` não roda nesta máquina (`access violation`); a validação em D1 de homologação exige banco remoto
  descartável e autorização. Roteiro e script de fumaça prontos (`docs/financeiro-consolidacao.md` §3, `db/homologacao/`).
- **Portal do Aluno e Família: mensalidades e recibos.** Planejado (`docs/financeiro-consolidacao.md` §4), não implementado.
- **Tela de login do visual.** A reconstrução visual redesenhou o login no `app.js`, mas `web/acesso.js` redefine `renderLogin` e
  continua sendo a tela ativa; o código do visual para login fica sem uso.
- **Revisão independente** (Gemini) das frentes e desta integração ainda não aconteceu.
- Eventos e Turmas não têm item próprio na navegação (ficam sob a Agenda, como nas entregas originais).
