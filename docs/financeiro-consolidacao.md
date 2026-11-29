# Financeiro: preparo para a consolidação

Branch `feat/financeiro`. Este documento **não executa nada**: registra o que a consolidação futura precisa fazer, com os
comandos prontos. Nada aqui foi rodado em Cloudflare, nenhum banco remoto foi tocado, nenhuma branch foi integrada.

> **Atualização (27/11/2026):** a renumeração do §2 foi executada na consolidação geral (`integration/consolidacao-geral`): o Financeiro
> é `014_financeiro` e a Comunicação `015_comunicacao_automacoes`. Ver `docs/consolidacao-geral.md`. Os §3 (homologação em D1) e §4
> (Portal) continuam pendentes; nos comandos do §3, use os nomes novos.

## 1. Preservação do módulo

O Financeiro (`276a4c6`) é um módulo existente. A consolidação **mescla** a branch; não reescreve, não recria e não
"reaproveita ideias". Arquivos exclusivos do módulo (não colidem com nenhuma outra branch conhecida):
`db/migrations/013_financeiro.sql`, `db/rollbacks/013_financeiro.down.sql`, `web/financeiro.js`, `web/financeiro.css`,
`tests/financeiro.mjs`, `tests/e2e_financeiro.mjs`, `db/homologacao/financeiro_d1_smoke.sql`, `docs/financeiro*.md`.
Arquivos compartilhados que o módulo **edita** (aqui estão os conflitos de texto previsíveis): ver §2.3.

## 2. Conflito da migração 013

### 2.1 Fatos (conferidos em 26/11)

| Branch | Migração 013 |
|---|---|
| `feat/eventos-campeonatos` | `013_eventos_campeonatos.sql` |
| `feat/comunicacao-automacoes` | `013_eventos_campeonatos.sql` (contém Eventos) |
| `feat/portal-completo` | `013_eventos_campeonatos.sql` (contém Eventos; o Portal já usa Eventos) |
| `feat/financeiro` | `013_financeiro.sql` |

Não há colisão de objetos: Eventos cria `events`, `event_categories`, `event_registrations`, `event_results`; o Financeiro cria
`fin_*`. As duas migrações são independentes entre si (nenhuma referencia a outra), então a **ordem na cadeia é livre**; só o
número precisa ser único. Nenhuma das duas foi aplicada em banco remoto, então renomear é seguro (migração aplicada nunca se
renomeia nem se edita).

### 2.2 Recomendação: o Financeiro passa a **014**

Eventos está em três branches e já é pré-requisito do Portal completo; o Financeiro está em uma. Renumerar o que está em
menos lugares custa menos e não mexe no que o Portal já usa. (Se a decisão for outra, o procedimento é o mesmo com os
números trocados.) **Decisão pendente de quem decide arquitetura.**

### 2.3 Procedimento (numa branch de consolidação, depois da revisão do Gemini, não antes)

1. `git mv db/migrations/013_financeiro.sql db/migrations/014_financeiro.sql` e
   `git mv db/rollbacks/013_financeiro.down.sql db/rollbacks/014_financeiro.down.sql`.
2. Trocar o texto `013_financeiro` por `014_financeiro` e o comentário "Migração 013"/"migração 013"/"da 013" por 014 nos
   arquivos abaixo (lista exata de ocorrências em 26/11, `grep` por `013`):

   | Arquivo | Ocorrências |
   |---|---|
   | `db/migrations/014_financeiro.sql` | 2 (cabeçalho) |
   | `db/rollbacks/014_financeiro.down.sql` | 1 |
   | `db/schema.sql` | 1 (comentário do bloco) |
   | `tests/admin_integrity.mjs` | 1 (texto) |
   | `tests/backup.mjs` | 3 |
   | `tests/backup_key.mjs` | 1 |
   | `tests/db_migrate.mjs` | 2 |
   | `tests/db_synthetic.mjs` | 2 |
   | `tests/financeiro.mjs` | 2 |
   | `tests/migration.mjs` | 1 |
   | `tests/portal_schema.mjs` | 1 |
   | `tests/schema_check.mjs` | 2 |
   | `tools/db-synthetic.mjs` | 3 |
   | `tools/db/anonymize.mjs` | 1 |
   | `web/_worker.js` | 3 (comentários) |
3. **Depois do merge com Eventos**, as listas que enumeram a cadeia passam a ter 15 migrações (000 a 014), com `013_eventos_campeonatos`
   entre `012` e `014`. Pontos que dependem do tamanho da cadeia e precisam ser conferidos juntos: `tests/schema_check.mjs`
   (nome e ordem das migrações), `tests/db_synthetic.mjs` (`mf.migrations.length`), `tests/migration.mjs` (lista de gatilhos,
   em ordem alfabética: as do `fin_*` ficam entre `crm_*` e `grad_*`), `tests/portal_schema.mjs` (prefixos `fin_` e `event`),
   `tests/backup*.mjs`, `tools/db-synthetic.mjs` (a ordem dos `down()` é decrescente) e a matriz `tests/permissions.mjs`.
4. Conflitos de texto previsíveis (as duas branches editam as mesmas linhas): `web/_worker.js` (lista `DENY_ACTIONS`, catálogo
   de auditoria, `TARGET_ID.export`, ponto de entrada das rotas), `web/app.js` (cartões de Ajustes, abas da ficha, `hashchange`),
   `web/index.html` (links), `web/sw.js` (**versão do PWA e lista SHELL**: usar uma única versão nova que some os dois),
   `tools/db/anonymize.mjs`, `db/schema.sql`, `package.json` (scripts), `tests/permissions.mjs`. Resolver mantendo os dois lados.
5. Validar: `npm test` inteiro, `tests/e2e_financeiro.mjs`, `tests/e2e_eventos.mjs`, `test:e2e:exclusao`, `pwa_browser`,
   `sw_offline`. Conferir também que `db/schema.sql` e a cadeia de migrações geram o mesmo schema (`schema_check`).

## 3. Compatibilidade em D1 de homologação

### 3.1 O que já está provado e o que não está

- Provado no SQLite local (`node:sqlite`, mesmo motor SQL do D1): gatilhos, `CHECK`, índices únicos, regras de consistência,
  idempotência e corridas simuladas (`tests/financeiro.mjs`, 85 verificações).
- **Não provado**: comportamento no motor do D1 de três pontos: `changes()` entre comandos de um mesmo lote,
  `ON CONFLICT (colunas) WHERE <índice parcial> DO NOTHING` e gatilhos com `RAISE(ABORT)` dentro de lote.
  O módulo depende dos três (histórico e auditoria só entram se a escrita principal entrou).
- **Não dá para provar localmente nesta máquina**: `wrangler d1 execute --local` e `wrangler pages dev` falham com
  `The Workers runtime failed to start ... access violation` (`workerd` 4.155.0, conferido em 26/11). Por isso o teste em D1
  real precisa de um banco de homologação remoto, **que só pode ser usado com autorização explícita**.

### 3.2 Banco a usar

Usar um banco **descartável**. As tabelas do Financeiro têm gatilhos de imutabilidade: as linhas criadas pelo teste não podem
ser apagadas (`DELETE` é recusado de propósito). Limpar = restaurar o banco ou aplicar `db/rollbacks/014_financeiro.down.sql`
(que remove só as tabelas `fin_*`). O ambiente `restore-test` (`tatame-restore-test`, `disposable: true` em
`db/environments.json`) já é descartável. O `staging` **não** deve receber o teste (ele ficaria com dados de teste imutáveis).

### 3.3 Roteiro (nada abaixo foi executado; cada passo remoto pede autorização)

```powershell
cd C:\tatame-financeiro   # ou a branch de consolidação, com a migração já renumerada
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'
node tools\db.mjs identify --env restore-test                       # [LEITURA] nome e UUID reais; não é produção
node tools\db.mjs check    --env restore-test                       # [LEITURA] estado atual
node tools\db.mjs migrate  --env restore-test --dry-run             # [LEITURA] pendentes esperadas
node tools\db.mjs migrate  --env restore-test                       # [ALTERA REMOTO: restore-test] guarda o bookmark do Time Travel
node tools\db.mjs check    --env restore-test                       # esperado: cadeia completa, schema = esperado, FKs e integridade ok
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --file db\homologacao\financeiro_d1_smoke.sql
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --command "<consulta de conferência abaixo>"
```

Com `--file` o wrapper só informa "executado sem erro" e **não mostra** o resultado de `SELECT`; por isso a conferência é um
comando à parte (esperado: `c = 1, h = 1, pago = 5000, depois_estorno = 0`):

```sql
SELECT (SELECT count(*) FROM fin_charges WHERE subscription_id = 'd1c00000-0000-4000-8000-0000000000b1' AND competence = '2026-02') AS c,
       (SELECT count(*) FROM fin_history WHERE entity = 'cobranca' AND action = 'gerada') AS h,
       (SELECT json_extract(detail, '$.v') FROM fin_history WHERE action = 'smoke_pago') AS pago,
       (SELECT paid_cents FROM fin_charges WHERE id = 'd1c00000-0000-4000-8000-0000000000c1') AS depois_estorno;
```

Casos que **devem falhar** (cada um com `--command`; o erro esperado confirma que o gatilho dispara no D1). Rodar depois da fumaça:

| Comando | Erro esperado |
|---|---|
| `DELETE FROM fin_payments` | `pagamento_imutavel` |
| `UPDATE fin_payments SET amount_cents = 1 WHERE id = 'd1c00000-0000-4000-8000-0000000000d1'` | `pagamento_imutavel` |
| `DELETE FROM fin_charges` | `cobranca_imutavel` |
| `UPDATE fin_charges SET paid_cents = 999999 WHERE id = 'd1c00000-0000-4000-8000-0000000000c1'` | `CHECK constraint failed` |
| `DELETE FROM fin_history` | `historico_imutavel` |

Se qualquer um dos três pontos de §3.1 divergir do SQLite local, **parar e reportar**: a correção é no Worker (por exemplo,
trocar `changes() = 1` por uma condição explícita sobre a linha), nunca no teste.

### 3.4 Teste do Worker contra o D1 (HTTP)

A fumaça acima prova o SQL, não as rotas. Para exercitar `/api/fin/*` em D1 real é preciso um projeto Pages ligado ao banco de
homologação. Hoje só existe `tatame-staging` (ligado ao banco `tatame-staging`), e criar outro projeto é alteração na
Cloudflare. **Decisão pendente**: qual projeto/banco usar e quando. Até lá, as rotas ficam cobertas pelo teste local, e o
restante dos módulos já passou em Pages + D1 reais em 24/11 (a mesma API `batch`/`meta.changes`).

> **Atualização:** o plano abaixo foi implementado (somente leitura, desligado por padrão, com interruptor por academia). Ver `docs/portal-mensalidades.md`. A preparação do §3 está em `docs/staging-d1-preparacao.md`.

## 4. Plano: mensalidades e recibos no Portal do Aluno (implementado)

### 4.1 Princípios (os do Portal atual)

- Leitura apenas. O aluno não paga, não ajusta, não estorna, não vê despesas, caixa, inadimplência geral nem dados de outros.
- Autorização igual às demais rotas do Portal: o `:id` da URL é conferido contra a lista da sessão (`me.students`); aluno de
  outra conta e aluno inexistente recebem o mesmo 404. Resposta é uma **projeção fechada** montada campo a campo.
- Responsável vê os filhos vinculados (conta de família); aluno adulto vê só o seu. Vínculo revogado = sem acesso.
- Nada de dados internos: sem nome da equipe, sem motivos de ajuste/estorno, sem histórico interno (`fin_history`), sem `request_id`,
  `external_ref` nem ids de pagamento além do necessário para abrir o recibo.

### 4.2 API proposta

- `GET /api/portal/students/:id/finance` → `{ plan: { name, period_label, total_cents, due_day } | null, open_cents, overdue_cents,
  charges: [{ id, description, due_date, total_cents, paid_cents, open_cents, status }], payments: [{ id, paid_at, amount_cents,
  method_label, receipt_no, charge_description }] }`. Cobranças canceladas e pagamentos estornados **não aparecem** (para o
  aluno, o que foi desfeito não existe; o estorno que reabre saldo já aparece no saldo da cobrança).
- `GET /api/portal/students/:id/finance/receipts/:paymentId` → recibo (mesma projeção do recibo da equipe, sem "registrado por").
  Pagamento de outro aluno = 404.
- Sem `503/501`: sem a migração do financeiro, a rota responde "indisponível" e o Portal simplesmente não mostra a aba.

### 4.3 Tela

Aba **Mensalidades** no Portal (barra inferior já comporta 8 itens em 320 px depois da correção de `minmax(0, 1fr)`): resumo
(em aberto / em atraso), lista de cobranças (a vencer, vencida, parcial, paga), lista de pagamentos com recibo
(imprimir/salvar em PDF), mensagem fixa "Pagamento é feito na academia". Sem botão de pagar enquanto não houver gateway.

### 4.4 Decisões de produto pendentes (não assumir)

1. Mostrar o valor em atraso ao próprio aluno/responsável? (Sensibilidade de cobrança; padrão proposto: sim, sem tom de cobrança.)
2. A academia pode **desligar** a aba (alguns não querem expor)? (Padrão proposto: configuração por academia, desligada até ativar.)
3. Aluno inadimplente continua com check-in? (Fora do escopo; hoje o Tatame não bloqueia presença por dívida.)
4. Menor de idade: o recibo sai em nome do aluno ou do responsável? (Hoje só há aluno; o recibo usa o nome do aluno.)

### 4.5 Ordem sugerida e testes

1. Migração: nenhuma (usa as tabelas `fin_*`); 2. rotas + projeção fechada; 3. testes de isolamento (irmãos, outra conta,
vínculo revogado, aluno de outra academia), de projeção (nenhum campo interno vaza, varredura por texto no JSON) e de 404
igual; 4. tela e E2E no celular (`portal_pwa_browser`, 320/390 px); 5. versão do PWA do Portal.
Dependência: consolidar antes com `feat/portal-completo` (mesmos arquivos: `portal.js`, `portal.css`, `_worker.js`).
