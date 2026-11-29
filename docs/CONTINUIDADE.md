# Continuidade do Tatame (leia primeiro)

> **26/11/2026 — prioridade mudou para a PRODUÇÃO real.** O preview está **suspenso** (nada dele foi criado na Cloudflare; o
> código de preview fica na branch, inofensivo fora dos endereços de preview). Plano vigente: **`docs/producao-plano.md`**.
> As seções 6 e 9 abaixo (preview) ficam só como registro.

Estado em **25/11/2026**. Este documento é o ponto de partida para continuar o trabalho em qualquer PC, sem refazer etapas.
Detalhes operacionais (comandos de preview e de produção) estão em `docs/lancamento.md`.

## 1. Onde está o trabalho

| Item | Valor |
|---|---|
| Release candidate | branch **`integracao-p3-3-acesso`** (no PC de origem: worktree `C:\tatame-integracao-acesso`) |
| HEAD da RC antes deste documento | `5cd7fb0` |
| Produção hoje | código `6eba6f6` (Entrega 1), projeto Pages `tatame` (`https://tatame-2rx.pages.dev`), D1 `tatame-db` |

Branches de referência (todas preservadas, nenhuma deve ser alterada; trabalho novo sai de `integracao-p3-3-acesso`):

| Branch | Commit | O que é |
|---|---|---|
| `integracao-final-2` | `e7aedad` | baseline: Check-in + PWA + CRM + Estoque + Graduação + Mural, migrações 000–011 |
| `implementacao-p3-3-backend` | `7cb656b` | exclusão segura de alunos, backend (Gemini) |
| `implementacao-p3-3-frontend` | `fdbf608` | exclusão segura de alunos, interface |
| `integracao-p3-3` | `b00b5d0` | P3-3 integrado e aprovado (token só no corpo, exclusão concorrente) |
| `redesign-acesso` | `ed0894f` | redesign da entrada e primeiro acesso (Gemini) |
| `producao-readiness` | `15ba9ad` | diagnóstico da produção, incidente das contas de teste, teste de compatibilidade |
| `integracao-p3-3-acesso` | `5cd7fb0` + este doc | **release candidate** = `integracao-p3-3` + redesign + preparação do preview |

Worktrees no PC de origem (uma branch por pasta; nunca dois agentes na mesma pasta): `C:\tatame-integracao-acesso` (RC),
`C:\tatame-integracao-p3-3`, `C:\tatame-p3-3-frontend`, `C:\tatame-redesign-acesso`, `C:\tatame-producao-readiness` e
`C:\tatame-integracao-final-2` (pasta do Gemini, em `implementacao-p3-3-backend`). As pastas `node_modules` delas são junções
locais para `C:\Users\kik3p\tatame-crm\node_modules` (ignoradas pelo git); em outro PC, use `npm ci`.
Existe também `C:\Tatame-transferencia-2026-11-25\tatame-release.bundle` (bundle verificado da RC, feito antes da decisão de não
transferir arquivos); pode ser ignorado e **não deve ser apagado**.

## 2. Arquitetura e decisões já tomadas

- **Stack:** Cloudflare Pages com Worker avançado (`web/_worker.js`) + D1 (binding `DB`) + front estático em `web/` (equipe) e
  `web/aluno/` (Portal), PWA com service workers "rede primeiro". Sem build. Node ≥ 22.5 (testes usam `node:sqlite`).
- **Uma academia por banco D1.** Não existe multi-academia nem cadastro público; a academia nasce pelo código de ativação
  (`tools/db.mjs setup-code`). A tela "criar minha academia" numa instalação configurada só explica (`docs/redesign-acesso.md`).
- **Bindings pelo painel** do Pages; **proibido** `wrangler.toml`/`wrangler.json` com `pages_build_output_dir` (teste confere).
- **Banco só pelo wrapper** `node tools/db.mjs` (identidade conferida na Cloudflare, evidência em `TATAME_EVIDENCE_DIR`).
  Produção exige `--confirm-production=tatame-db`, **terminal interativo e nome redigitado**: não contornar.
- **Migrações:** só por arquivo novo e numerado em `db/migrations/`; `db/schema.sql` espelha a cadeia; nunca editar migração já
  aplicada num ambiente remoto.
- **Exclusão de alunos (P3-3, Política A+):** prévia `GET /api/students/:id/delete-preview` + `DELETE` com `preview_token` v2
  (assinado, 10 min, só no corpo JSON). Histórico oficial bloqueia; auxiliares são limpos; contas órfãs do Portal são excluídas.
  Contrato em `docs/exclusao-de-alunos.md`.
- **D-002:** professor cadastra professor; só o administrador cadastra administrador e edita a equipe.
- **Backup:** cifrado (`TATAMEBK`), chave fora do repositório e do OneDrive, disco com BitLocker para dados reais
  (`docs/operacao-banco.md`).
- **Preview:** projeto Pages e D1 próprios (`tatame-preview`), só dados fictícios, faixa "PREVIEW", publicação a partir do commit
  com destino fixo (seção 6).

## 3. O que está integrado na release candidate

Check-in (equipe e Portal), agenda com cancelamento, diário de aulas, Portal do Aluno (convite, ativação, agenda, diário, check-in,
mural), CRM (interessados, funil, interações, tarefas, conversão, retenção, relatórios), estoque e entrega de materiais, graduação
por modalidade (GRD-01), mural de avisos, D-002, exclusão segura de alunos (P3-3) e o redesign da entrada (primeiro acesso,
convite, recuperação). Não existe (só explicado na tela): multi-academia, teste grátis, convite por código para a equipe,
Portal para menores de 18 (`PORTAL_MINOR_POLICY = null`). Módulo financeiro: fora do escopo.

Commits da RC sobre `integracao-p3-3`:

| Commit | O que fez |
|---|---|
| `e4cbcf3` | merge do redesign (`ed0894f`), sem conflitos |
| `59006f7` | faixa PREVIEW (só `preview.tatame.com.br` e `*.tatame-preview.pages.dev`) |
| `807e22c` | E2E do redesign no celular (`tests/e2e_acesso.mjs`) |
| `d4559c2` | `tools/preview-deploy.mjs` + `npm run preview:deploy` |
| `f276514` | `tests/producao_compat.mjs` (cópia de `8370f40`) |
| `d52af19` | ambiente `preview` no wrapper (ID **PENDENTE**) |
| `5cd7fb0` | `docs/lancamento.md` |

## 4. Testes (25/11, na RC)

| Suíte | Resultado |
|---|---|
| `npm test` (47 suítes) | exit 0, 3.106 verificações |
| `npm run test:producao-compat` | OK (004–011 aditivas; código antigo funciona no banco novo; código novo **quebra** sem as migrações) |
| `npm run test:preview` (`preview_deploy` + `preview_seed` + `preview_flag`) | OK (26/11) |
| `e2e_checkin` às 09:5x de 26/11 (antes das 19:00) | OK, 22/22: a falha do dia 25 era só o horário |
| `student_delete.mjs` antes das 12:05 | falhava (interação com hora de hoje no futuro); corrigido em `7e2b801` (ontem às 10:00) |
| E2E: acesso, exclusão segura, principal, Portal, Portal no celular, PWA da equipe e do Portal, CRM (6), estoque, graduação, diário, check-in do Portal, mural | todos OK |
| `e2e_checkin` | falha depois das 20:00 (asserção "aula das 19:00"); **falha igual na baseline `e7aedad`**: fragilidade antiga do teste, dependente do relógio, não regressão. Rode antes das 19:00 ou ignore esse passo |

Os E2E rodam com Chrome do sistema: `$env:TATAME_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'`. Os de
check-in, Portal no celular e mural precisam do servidor de demonstração: `npm run test:e2e:checkin` e `npm run test:e2e:avisos`
(usam `tests/with_dev_server.mjs`).

## 5. Ambientes e migrações

| Banco | Estado conferido | Pendente para a RC |
|---|---|---|
| `tatame-staging` (Pages `tatame-staging`) | 000–008 (`check`, 25/11, `quick_check` ok, 0 FK) | 009, 010, 011 |
| `tatame-restore-test` | 000–003 (`check`, 25/11) | descartável |
| `tatame-db` (produção) | **não conferido** (exige terminal interativo); pela documentação 000–003 | 004–011 |
| `tatame-preview` | **não existe** | 000–011 |

Ordem obrigatória em qualquer ambiente: **migrar antes de publicar o código**.

## 6. Preview permanente (próxima missão)

Pronto no código: faixa PREVIEW, `npm run preview:deploy -- --commit <ref>` (pacote do commit, destino fixo `tatame-preview`,
grava `/preview-version.json`), ambiente `preview` no wrapper (`setup-code`/`reset-code`/`migrate`/`check`; nunca
`import`/`sql`/`restore-test`), comandos e prova do ambiente publicado em `docs/lancamento.md` §3.3–3.5.

Falta (cada item precisa de autorização do usuário):

1. `wrangler d1 create tatame-preview` e preencher o UUID em `db/environments.json` (`preview.database_id`) e
   `db/wrangler.migrations.jsonc` (`env.preview`), rodar `node tests/preview_deploy.mjs`, commit só com isso.
2. `node tools/db.mjs migrate --env preview` (000–011) e `check --env preview`.
3. `wrangler pages project create tatame-preview --production-branch main`.
4. Painel: binding `DB` → `tatame-preview` (Production) no projeto `tatame-preview`; nenhuma variável nem segredo.
5. `npm run preview:deploy -- --commit integracao-p3-3-acesso`.
6. Painel: domínio `preview.tatame.com.br` no projeto. A zona `tatame.com.br` usa o DNS da Cloudflare
   (`eve`/`watson.ns.cloudflare.com`); confirmar se está nesta conta (senão, CNAME `preview` → `tatame-preview.pages.dev` na
   conta dona da zona). O domínio raiz aponta para outra hospedagem e não deve ser tocado.
7. `node tools/db.mjs setup-code --env preview` e `npm run preview:seed -- --setup-code <código>`: academia fictícia completa
   pela API (equipe, turmas, técnicas, alunos, aulas, CRM, estoque, graduação, mural e conta do Portal), testada em
   `tests/preview_seed.mjs` e conferida visualmente no celular (26/11). Mostra a senha das contas fictícias uma vez.
8. Provar o publicado (`docs/lancamento.md` §3.4): `/api/status`, `/preview-version.json` = commit, `check --env preview`,
   roteiro no celular, e `https://tatame-2rx.pages.dev` inalterado.

Login do wrangler neste PC (conferido em 26/11 com `wrangler whoami`, só leitura): tem `d1 (write)`, `pages (write)` e
`zone (read)` — suficiente para criar o D1 e o projeto Pages; não precisa refazer o login. O binding e o domínio são pelo painel.

## 7. Produção (depois do preview)

Roteiro completo em `docs/lancamento.md` §4. Bloqueios em aberto: BitLocker (ou máquina com disco cifrado) e chave de backup;
confirmação do estado real das migrações (`check --env production --confirm-production=tatame-db`, rodado pelo usuário num
PowerShell interativo); incidente das contas de teste inseridas pelo conector da Cloudflare e senhas expostas numa conversa
(procedimento em `docs/producao-readiness.md` §3, na branch `producao-readiness`: desativar pelo app, sem SQL, sem eventos
retroativos, e revogar a escrita do conector no D1 de produção).

## 8. Restrições de segurança (valem sempre)

- Sem push, deploy, migração remota, DNS ou mudança em staging/produção **sem autorização explícita** do usuário a cada vez.
- Nunca usar o conector da Cloudflare (MCP) para SQL em banco remoto: banco só pelo wrapper.
- Nunca copiar segredos, tokens ou dados reais; nunca registrar senhas, hashes ou tokens em documento ou mensagem.
- Não editar migrações aplicadas; não criar `wrangler.toml` de Pages; não contornar a trava de terminal da produção.
- Não alterar as branches de referência; trabalho novo em branch própria, commits pequenos em português, autoria `madolio`
  (se o clone não tiver identidade: `git -c user.name=madolio -c user.email=<e-mail do usuário> commit ...`, sem mudar a config).
- Uma branch por worktree; não trabalhar na pasta de outro agente.
- Nada de módulo financeiro; nada de multi-academia ou teste grátis inventado.

## 9. Retomada no outro PC (sem refazer trabalho)

```powershell
cd <pasta do repositório Tatame>
git fetch --all            # se o repositório tiver remoto com estas branches; senão pule
git switch integracao-p3-3-acesso
git log -1 --oneline       # deve ser o commit deste documento (pai: 5cd7fb0)
git status --short --branch   # árvore limpa
npm ci
npm test                   # esperado: exit 0
npm run test:preview; npm run test:producao-compat
```

Se a branch `integracao-p3-3-acesso` não existir no outro PC, **pare**: o trabalho desta sessão está só no PC de origem (worktree
`C:\tatame-integracao-acesso` e o bundle citado na seção 1). Não recrie nada de memória.

**Próximo passo exato:** seção 6, item 1 (criar o D1 `tatame-preview`), depois de pedir a autorização do usuário para os itens
1–7 da seção 6.
