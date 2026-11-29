# Preparação da homologação em D1

> Roteiro de execução, comando a comando, com efeito esperado e autorizações: **`docs/homologacao-d1-roteiro.md`**.

Este documento **não executa nada remoto**. Ele reúne o que já está pronto neste computador e o que depende de autorização.
Nenhum banco foi criado, nenhuma migração remota foi aplicada e nenhum recurso Cloudflare foi alterado.

Complementa `docs/financeiro-consolidacao.md` §3 (roteiro do financeiro) e `docs/validacao-d1.md` (ensaio geral de backup e restauração).

## 1. Verificação offline (rode antes de pedir qualquer autorização)

```powershell
node tools\homologacao-preflight.mjs   # relatório; sai com 1 só se houver ERRO
node tests\staging_preflight.mjs       # teste do revisor de migrações e do preflight (faz parte do npm test)
```

O preflight não acessa rede, não grava nada e **nunca imprime o valor** de variável de ambiente. "pendente" significa que depende
de você (variável, chave, autorização); "ERRO" significa código ou configuração quebrados.

## 2. Recursos necessários

| Recurso | Situação | Observação |
|---|---|---|
| Banco D1 descartável `tatame-restore-test` | existe (`db/environments.json`, `disposable: true`) | é o banco do ensaio: os gatilhos de imutabilidade do financeiro impedem apagar linhas de teste, então "limpar" é restaurar ou aplicar a reversão |
| Banco D1 `tatame-staging` | existe | **não** receber o teste do financeiro (ficaria com dados imutáveis) |
| Projeto Pages ligado ao banco descartável | **não existe** | só o ensaio das rotas HTTP precisa dele; criar projeto é alteração na Cloudflare e exige autorização |
| `wrangler` autenticado | só você | `wrangler login` ou token de escopo mínimo, nunca em arquivo do repositório |
| Chave de backup **de ensaio** | a gerar | `node tools\db.mjs key-generate --out <caminho fora do repositório e do OneDrive>`; diferente da de produção |
| Diretórios de evidência e de backup | a criar | fora do repositório e do OneDrive |

O `workerd` não inicia nesta máquina (access violation), então não existe D1 local. A prova do motor do D1 só acontece num banco remoto descartável.

## 3. Preparar o banco descartável

1. Confirmar o destino: `node tools\db.mjs identify --env restore-test` (leitura; nome e UUID reais, e que não é produção).
2. Dados sintéticos (sem dado real): `node tools\db-synthetic.mjs --base` gera o conteúdo; a carga entra com
   `node tools\db.mjs import --env restore-test --replace --confirm-destination=tatame-restore-test` (passos 3 a 7 de `docs/validacao-d1.md`).
3. Aplicar as migrações pendentes (próxima seção) e conferir com `check`.

Nenhum dado de produção é usado em nenhum momento. Anonimização de cópia real é outro fluxo (`tools/db/anonymize.mjs`) e não faz parte desta etapa.

## 4. Revisão das migrações 004 a 015

Feita por `tools/db/migration-review.mjs` (estática, sem executar SQL) e travada em `tests/staging_preflight.mjs`.

| Regra | Resultado |
|---|---|
| Só CREATE (tabela, índice, gatilho), `ALTER TABLE ... ADD COLUMN` e sementes na própria migração | 004 a 015 cumprem |
| Nenhum DROP, DELETE, UPDATE nem recriação de tabela depois da 003 | cumprem |
| Cada migração tem reversão em `db/rollbacks/` que remove só o que ela criou | cumprem |
| Numeração contígua 000 a 015 | cumpre |
| Inventário 004 a 015 | 43 tabelas, 100 índices, 34 gatilhos |
| Colunas novas em tabelas antigas | só `lessons.roll_called` (002), `audit_log` (003) e `classes.max_capacity` (012) |
| Gatilhos em tabela antiga | só os de sobreposição de professor da 004 |

Exceções conhecidas e **já aplicadas em produção**: a `000` não tem reversão (é a linha de base) e a `002` preenche
`lessons.roll_called` com um UPDATE único. O teste falha se surgir qualquer outra exceção, ou se o inventário mudar sem revisão.

Cadeia: 004 cancelamento de aula, 005 Portal, 006 Diário, 007 Check-in, 008 CRM, 009 Estoque, 010 Graduação, 011 Avisos, 012 Turmas e matrículas, 013 Eventos, 014 Financeiro, 015 Comunicação.

## 5. Smoke test

Script: `db/homologacao/financeiro_d1_smoke.sql`. O preflight já o executa sobre a cadeia 000 a 015 em SQLite local (resultado `ok = 1`);
o que falta provar é o motor do D1 em três pontos: `changes()` entre comandos de um lote, `ON CONFLICT ... WHERE` com índice parcial
e `RAISE(ABORT)` em gatilho dentro de lote. Roteiro remoto completo, consulta de conferência e os cinco casos que devem falhar:
`docs/financeiro-consolidacao.md` §3.3. Se algum ponto divergir do SQLite local, parar e reportar (a correção é no Worker, nunca no teste).

```powershell
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'   # fora do repositório e do OneDrive
node tools\db.mjs check   --env restore-test      # [LEITURA]
node tools\db.mjs migrate --env restore-test --dry-run   # [LEITURA]
# a partir daqui altera o banco remoto descartável: só com autorização explícita
node tools\db.mjs migrate --env restore-test
node tools\db.mjs sql --env restore-test --confirm-destination=tatame-restore-test --file db\homologacao\financeiro_d1_smoke.sql
```

## 6. Variáveis e segredos

Todas só na sessão do terminal. Nenhuma vai para arquivo, para o repositório ou para o chat.

| Nome | Para quê | Regra |
|---|---|---|
| `TATAME_EVIDENCE_DIR` | pasta das evidências; sem ela nenhuma operação remota do wrapper roda | fora do repositório e do OneDrive |
| `TATAME_BACKUP_DIR` | backups sintéticos de ensaio | idem |
| `TATAME_BACKUP_KEY_FILE` | caminho da chave de ensaio | arquivo fora do repositório e do OneDrive; chave **diferente** da de produção |
| `TATAME_CHECK_EMAIL`, `TATAME_CHECK_PASSWORD` | só o `staging-check` | conta do staging, nunca de produção |
| `COMM_EMAIL_API_KEY`, `COMM_WHATSAPP_TOKEN`, `COMM_WEBHOOK_SECRET` | segredos do Worker, só para Comunicação externa | **não configurar na homologação** (sem envio real); o preflight dá ERRO se estiverem definidas no terminal |

O binding do banco no Pages é `DB`. O isolamento por academia vem do banco próprio de cada uma, sem segredo adicional.

## 7. O que exige a sua autorização explícita

- criar banco D1 ou projeto Pages de homologação;
- aplicar migrações em qualquer banco remoto, inclusive o descartável;
- executar o smoke test remoto e qualquer teste HTTP contra D1;
- configurar variável ou segredo no Pages;
- qualquer deploy, push ou toque em produção.

## 8. Pendências

- Prova do motor do D1 (os três pontos da seção 5): não executada.
- Ensaio das rotas HTTP em D1 real: depende do projeto Pages descartável.
- Validação em aparelho físico (PWA instalado, impressão do recibo): não feita.
- Revisão independente do conjunto: pendente.
