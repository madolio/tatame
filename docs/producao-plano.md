# Plano de lançamento em produção (release `integracao-p3-3-acesso` sobre `6eba6f6`)

Estado em **26/11/2026**. Prioridade definida pelo usuário: **produção real**; o preview está **suspenso** (nada dele foi criado
na Cloudflare). Este plano substitui a seção 4 de `docs/lancamento.md` como referência. Nenhuma operação remota de escrita foi
feita para montá-lo. Legenda: **[LEITURA]**, **[LOCAL]**, **[ALTERA REMOTO]**, **[USUÁRIO]** (só o usuário pode fazer).

## 1. Estado real (com evidência)

| Item | Estado | Evidência |
|---|---|---|
| Código em produção | `6eba6f6` (Entrega 1), deployment `3742165f`, projeto Pages `tatame`, branch `main` | `wrangler pages deployment list --project-name tatame` (leitura, 26/11) |
| Service worker em produção | **não existe** em `6eba6f6` (sem `sw.js`): nenhum celular preso em cache antigo | `git ls-tree 6eba6f6 web/` |
| Banco `tatame-db` | **000–003** registradas em **16/11 12:51 UTC**, schema `94804b6c…` (o mesmo do `restore-test` conferido em 25/11) | `C:\TatameEvidence\evidencias-2026-11-16.jsonl` (registro do wrapper: `export` 12:49, `baseline-register` 000 12:50, `migrate` 000→003 12:51, código `6eba6f6`) |
| Depois de 16/11 | nenhuma operação do wrapper na produção (neste PC). Houve escrita **fora** do wrapper: contas de teste inseridas pelo conector da Cloudflare (dados, não schema — a confirmar) | relato do usuário; `docs/producao-readiness.md` §3 (branch `producao-readiness`) |
| Backup existente | `C:\TatameBackups\production-20261116T124915Z` (feito **antes** da linha de base de 16/11; serve de histórico, **não** substitui o backup pré-lançamento) | pasta local |
| Chave de backup | `C:\TatameKeys\tatame-prod.key` existe neste PC; `TATAME_BACKUP_KEY_FILE`, `TATAME_BACKUP_DIR` e `TATAME_EVIDENCE_DIR` definidas | leitura de nomes, 26/11 (conteúdo não lido) |
| Disco `C:` | **BitLocker desligado** (propriedade do volume = 0; em 24/11: `FullyDecrypted`). Bloqueia exportar dados reais por regra do projeto (o export passa por SQL em claro no temporário) | 26/11 |
| Staging | 000–008, `quick_check` ok, 0 FK; código `integracao-final` (24/11) | `check --env staging` 25/11 |
| Restore-test | 000–003 | `check --env restore-test` 25/11 |
| Release candidate | `integracao-p3-3-acesso`, `npm test` 3.106 OK (26/11), E2E todos OK (25/11; check-in 26/11), `producao_compat` OK | `docs/CONTINUIDADE.md` §4 |

**Ainda falta confirmar ao vivo** (só leitura, terminal interativo, pelo usuário): `check --env production` — ver §5, passo 1.

## 2. O que está pronto

- Código da release: P3-3 (exclusão segura), redesign de acesso, check-in, agenda, diário, Portal, CRM, estoque, graduação, mural,
  D-002. Testado localmente (unidade, permissões, isolamento, auditoria, anonimização, E2E desktop e celular).
- Migrações 004–011 **aditivas** sobre 000–003 com dados (`tests/producao_compat.mjs`): dados antigos intactos, schema final =
  `db/schema.sql`, FK e `quick_check` limpos. O único gatilho novo em tabela antiga (sobreposição de professor, 004) vale só para
  aulas **futuras**. Código antigo funciona no banco novo (rollback do código não exige banco). Código novo **quebra** no banco
  antigo: migrar **antes** de publicar.
- Wrapper do banco com identidade conferida, evidência, travas de produção (`--confirm-production`, terminal, nome redigitado).
- Segurança verificada nos testes: sessão e CSRF (`x-tatame`), D-002 (professor não cria admin; guarda atômica), Portal com sessão
  própria (`Path=/api/portal`), exclusão com `preview_token` assinado só no corpo, auditoria sem dados pessoais. Isolamento entre
  academias = um D1 por academia (só existe a sua).

## 3. O que bloqueia a produção

1. **BitLocker desligado** → sem backup pré-lançamento com dados reais. Ativar no `C:` (Configurações › Privacidade e segurança ›
   Criptografia do dispositivo/BitLocker; exige administrador) **ou** usar outra máquina com disco cifrado.
2. **Incidente das contas de teste** (senhas expostas numa conversa; escrita direta pelo conector): risco **ativo hoje**, com ou sem
   lançamento. Ver §4.
3. **Estado ao vivo do `tatame-db` não lido desde 16/11** (o `check` só roda em terminal interativo).
4. **Decisão de produto:** o botão principal da entrada diz **"Criar minha academia e testar grátis"** (`web/acesso.js`). Numa
   instalação já configurada (a produção) ele só leva a uma tela explicativa; não existe teste grátis nem multi-academia. Proposta:
   **mostrar esse caminho só quando a instalação ainda não tem academia** (`setup_needed`), ou trocar o texto. Correção pequena,
   depois da sua escolha.

Não bloqueia, mas registrar: o login do wrangler deste PC tem **escrita** em D1/Pages/Workers da conta inteira; e o conector da
Cloudflare desta sessão tem consulta SQL em D1. Ambos alcançam a produção fora do wrapper. Recomendação no §4.

## 4. Incidente das contas de teste (fazer primeiro; independe do lançamento)

Tudo pelo app ou pelo painel, **nunca por SQL**; sem apagar contas (preserva a autoria e a auditoria) e sem eventos retroativos.

1. **[USUÁRIO]** Entrar em `https://tatame-2rx.pages.dev` com a conta administrativa **original** (a do primeiro acesso). Se a
   senha dela apareceu na conversa, trocar em Ajustes › Minha conta.
2. **[USUÁRIO]** Ajustes › Equipe: anotar (sem senhas) quais contas são de teste.
3. **[USUÁRIO]** Para cada conta de teste: Editar acesso › desmarcar "Pode acessar o sistema" (encerra as sessões e invalida
   códigos de recuperação; grava `staff_deactivated` com o autor verdadeiro). Se alguma for a **única** administradora ativa, o
   sistema impede: primeiro garantir a administradora legítima.
4. **[USUÁRIO]** Cloudflare: remover o acesso de escrita do conector ao D1 (ou desconectá-lo) e não usar SQL direto na produção.
   Opcional depois do lançamento: token de API dedicado, com permissão só do necessário, em vez do login amplo do wrangler.
5. **[LOCAL]** Registrar o incidente (data, contas afetadas por e-mail/papel, ações tomadas) num documento próprio.
6. Na análise do backup pré-lançamento (§5, passo 4), conferir se essas contas criaram registros de negócio (aulas, alunos,
   graduações); se sim, decisão caso a caso pelos fluxos normais do app.

## 5. Sequência exata da publicação

PowerShell **interativo**, na worktree `C:\tatame-integracao-acesso` (branch `integracao-p3-3-acesso`), fora do horário de aula.
Cada passo [ALTERA REMOTO] só com a sua autorização.

```powershell
cd C:\tatame-integracao-acesso
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'; $env:TATAME_BACKUP_DIR = 'C:\TatameBackups'; $env:TATAME_BACKUP_KEY_FILE = 'C:\TatameKeys\tatame-prod.key'
$W = 'node node_modules\wrangler\bin\wrangler.js'
$REL = git rev-parse integracao-p3-3-acesso        # commit que será publicado
```

**Passo 0 — testes locais [LOCAL]:** `npm test`; `npm run test:producao-compat`; `npm run test:e2e:exclusao`;
`node tests\e2e_acesso.mjs` (com `$env:TATAME_CHROME`). Tudo verde.

**Passo 1 — estado real [LEITURA, USUÁRIO no terminal]:**
```powershell
node tools\db.mjs identify --env production --confirm-production=tatame-db
node tools\db.mjs check    --env production --confirm-production=tatame-db
```
Esperado: 000–003 registradas, schema `94804b6c…`, `quick_check` ok, 0 FK. **Qualquer outra coisa: PARAR** e me mandar a saída.

**Passo 2 — ensaio completo no staging [ALTERA REMOTO: staging]:**
```powershell
node tools\db.mjs migrate --env staging        # 009, 010, 011
node tools\db.mjs check   --env staging        # 000..011, ok
$D = Join-Path $env:TEMP "tatame-rel-$($REL.Substring(0,7))"; New-Item -ItemType Directory $D | Out-Null
git archive --format=tar -o "$D\web.tar" $REL web; tar -xf "$D\web.tar" -C $D
iex "$W pages deploy $D\web --project-name tatame-staging --branch main --commit-hash $REL --commit-message staging-$($REL.Substring(0,7))"
node tools\db.mjs staging-check --env staging --confirm-destination=tatame-staging
```
Depois, no celular, `https://tatame-staging.pages.dev`: entrar, Painel, Alunos (ficha, Interessados, Acompanhamento), Check-in,
Agenda, Diário, Estoque, Graduação, Mural, exclusão segura de um aluno de teste, Portal em `/aluno/`. Staging verde = seguir.

**Passo 3 — BitLocker ligado [USUÁRIO]** (ou outra máquina cifrada) e incidente do §4 resolvido.

**Passo 4 — backup e prova de restauração [LEITURA + ALTERA REMOTO: restore-test]:**
```powershell
node tools\db.mjs export   --env production --confirm-production=tatame-db           # backup cifrado novo
node tools\db.mjs verify   --backup <id>                                               # autêntico, íntegro, importável
node tools\db.mjs restore-test --env restore-test --backup <id> --confirm-destination=tatame-restore-test   # dados reais: autorização específica
node tools\db.mjs timetravel-info --env production --confirm-production=tatame-db    # ANOTAR o bookmark
```
Guardar a cópia da chave conferida (`key-verify-copy`) fora deste disco, se ainda não houver.

**Passo 5 — migração [ALTERA REMOTO: PRODUÇÃO]:**
```powershell
node tools\db.mjs migrate --env production --confirm-production=tatame-db --dry-run   # esperado: 004..011, nessa ordem
node tools\db.mjs migrate --env production --confirm-production=tatame-db
node tools\db.mjs check   --env production --confirm-production=tatame-db             # 000..011, ok, schema = esperado
```
Até aqui o app em uso continua o `6eba6f6`, que funciona no banco migrado: **nada muda para os usuários**.

**Passo 6 — publicação do código [ALTERA REMOTO: PRODUÇÃO]** (mesmo pacote do passo 2):
```powershell
iex "$W pages deploy $D\web --project-name tatame --branch main --commit-hash $REL --commit-message release-$($REL.Substring(0,7))"
```

**Passo 7 — verificação e testes reais controlados** (§6), `check` de novo, e **backup pós-lançamento** (`export` + `verify`).

## 6. Testes reais controlados (produção, sem dados reais destrutivos)

Usar somente registros de teste com nome inequívoco (`TESTE LANÇAMENTO`), criados e removidos pelos fluxos normais:

| Módulo | Teste | Limpeza |
|---|---|---|
| Acesso | entrar e sair (equipe); recuperação não é testada em produção | — |
| Alunos | criar "TESTE LANÇAMENTO", abrir a ficha | excluir pela exclusão segura (sem histórico: permitido) — testa o P3-3 de verdade |
| Portal | convite para o aluno de teste com um e-mail seu; ativar em `/aluno/`; ver agenda e mural | a exclusão do aluno de teste remove o vínculo e a conta órfã |
| CRM | criar interessado "TESTE", mover de etapa, arquivar | excluir (administrador, não convertido) |
| Mural | aviso "TESTE" com início numa data **futura** (fora da vigência, não aparece no Portal); conferir na lista da equipe | excluir o aviso (fica `notice_deleted` na auditoria) |
| Check-in, chamada, estoque, graduação | **não criar dados de teste** (presença, movimentação e registro de graduação são histórico imutável): validar só a abertura das telas e usar no primeiro dia real (a primeira aula real é o teste do check-in) | — |
| Leitura | Painel, Agenda, Diário, Técnicas, relatórios do CRM, celular (iPhone: Safari › Adicionar à Tela de Início) | — |
| Console | sem erros de JavaScript; nenhuma resposta 5xx | — |

## 7. Interromper e voltar

**Parar** se: `check` do passo 1 diferente do esperado; staging não fica verde; backup não verifica ou não restaura; `migrate`
falha; `check` pós-migração diverge; qualquer 5xx ou erro de console na verificação.

**Voltar o código:** painel do Pages › Deployments › `3742165f` › *Rollback* (o código antigo funciona no banco migrado; durante
a volta, não excluir alunos: o código antigo não conhece as proteções novas). **Voltar o banco** (raro, migrações são aditivas):
só com autorização, pelo Time Travel ao bookmark do passo 4 (o wrapper não faz isso na produção; é pelo painel/wrangler), ou o
backup do passo 4 como última linha.

## 8. Autorizações pendentes (resumo)

1. Decisão do botão "Criar minha academia e testar grátis" (§3.4).
2. Passo 2 (staging: migrar 009–011, publicar a release, `staging-check`).
3. Passos 4–7 (backup, restore-test com dados reais, migração 004–011, publicação), depois do passo 1 conferido, BitLocker ligado e
   incidente resolvido.
