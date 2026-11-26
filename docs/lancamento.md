# Lançamento: release candidate, preview permanente e produção

Estado em **25/11/2026**. Release candidate: branch `integracao-p3-3-acesso` (worktree `C:\tatame-integracao-acesso`). Todos
os comandos abaixo são para o **PowerShell interativo**, na pasta da worktree. Legenda: **[LEITURA]**, **[LOCAL]**,
**[ALTERA REMOTO]**. Nada aqui foi executado contra a Cloudflare, exceto as leituras da seção 2.

## 1. Release candidate

`integracao-p3-3-acesso` = `integracao-p3-3` (`b00b5d0`: integração final 2 + exclusão segura P3-3, aprovada) + redesign de acesso
(`redesign-acesso` @ `ed0894f`, sem conflitos) + preparação do preview + o teste de compatibilidade da produção (cópia de
`8370f40`). Nenhuma branch original foi alterada.

O que a produção ganha em relação a `6eba6f6`: check-in, agenda com cancelamento, diário de aulas, Portal do Aluno (convite,
ativação, check-in, agenda, diário, mural), CRM (interessados, funil, tarefas, conversão, retenção, relatórios), estoque e entrega
de materiais, graduação por modalidade, mural de avisos, cadastro de professor por professor (D-002), exclusão segura de alunos
(P3-3) e a nova entrada (criação da academia, convite, recuperação). O que **não** existe: criar academia nova numa instalação já
configurada (multi-academia), convite por código para equipe e teste grátis — a tela só explica (`docs/redesign-acesso.md`).

## 2. Bancos: estado real × código

O código da release precisa das migrações **000 a 011** (`tests/producao_compat.mjs`: publicar antes de migrar quebra a ficha do
aluno; o código antigo continua funcionando no banco migrado).

| Banco | Migrações registradas (conferido) | Pendentes para a release | Situação |
|---|---|---|---|
| `tatame-staging` | 000–008 (`check`, 25/11, só leitura; `quick_check` ok, 0 FK) | 009, 010, 011 | pronto para ensaio |
| `tatame-restore-test` | 000–003 (`check`, 25/11) | — (descartável) | usado só para provar backup |
| `tatame-db` (produção) | **não conferido**: o wrapper exige terminal interativo e o nome redigitado; a sessão do agente não é interativa e a trava não foi contornada. Pela documentação: 000–003 | 004–011 (se o `check` confirmar 000–003) | ver seção 4 |
| `tatame-preview` | não existe ainda | 000–011 | seção 3 |

## 3. Preview permanente: `https://preview.tatame.com.br`

### 3.1 Arquitetura (a mais simples que atende os requisitos)

```
celular ──HTTPS──> preview.tatame.com.br ──> Pages "tatame-preview" (Worker web/_worker.js + web/, upload direto)
                                               └── binding DB ──> D1 "tatame-preview" (só dados fictícios)
produção (intocada):  tatame-2rx.pages.dev ──> Pages "tatame" ──> D1 "tatame-db"
```

- **Isolamento:** projeto Pages e banco D1 próprios. O Worker só usa o binding `DB` e `ASSETS` (nenhuma variável, nenhum
  segredo, nenhum domínio fixo no código): no preview não existe credencial nem binding da produção, então ele **não consegue**
  escrever no banco de produção. O wrapper do banco tem o ambiente `preview` separado; `import`, `restore-test`, `sql` e
  `timetravel-restore` nunca aceitam o preview (nenhum backup, nem anonimizado, entra lá).
- **Dados fictícios:** o banco nasce vazio; o primeiro acesso é pelo código de ativação (`setup-code --env preview`) e o resto é
  criado no próprio app.
- **Identificação:** faixa amarela "PREVIEW · dados fictícios · <commit>" fixa no topo, na equipe e no Portal, só nos endereços do
  preview (`tests/preview_flag.mjs`). Produção e staging não mostram nem consultam nada.
- **Publicação:** `npm run preview:deploy -- --commit <ref>` (`tools/preview-deploy.mjs`): pacote montado do COMMIT, destino fixo
  `tatame-preview` (nenhum argumento muda), grava `/preview-version.json` (o commit aparece na faixa).
- **Custo:** zero no plano gratuito (Pages, D1 e domínio personalizado). Opcional e também gratuito: Cloudflare Access para
  restringir `preview.tatame.com.br` ao seu e-mail.

### 3.2 Recursos necessários e dependências

| Recurso | Como | Dependência |
|---|---|---|
| D1 `tatame-preview` | `wrangler d1 create` | login do wrangler com permissão de D1 (o login atual deste PC mostrou escopo de leitura do usuário; se o `create` recusar, `wrangler login` de novo) |
| Pages `tatame-preview` | `wrangler pages project create` | idem, permissão de Pages |
| Binding `DB` → `tatame-preview` | **painel** (Pages › tatame-preview › Settings › Bindings); sem `wrangler.toml` por decisão do projeto | — |
| `preview.tatame.com.br` | painel (Pages › Custom domains) | a zona `tatame.com.br` já usa o DNS da Cloudflare (`eve`/`watson.ns.cloudflare.com`, conferido em 25/11); se estiver nesta mesma conta, o CNAME é criado sozinho; se estiver em outra conta, criar lá um CNAME `preview` → `tatame-preview.pages.dev`. O domínio raiz hoje aponta para outra hospedagem (responde 406) e não é tocado |

### 3.3 Comandos (na ordem; cada passo [ALTERA REMOTO] precisa da sua autorização)

```powershell
cd C:\tatame-integracao-acesso
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'      # fora do repositório e do OneDrive
$W = 'node node_modules\wrangler\bin\wrangler.js'

# 1. [ALTERA REMOTO] banco do preview (anote o "database_id" da saída)
iex "$W d1 create tatame-preview"
# 2. [LOCAL] troque PENDENTE pelo UUID em db\environments.json (preview.database_id) e em db\wrangler.migrations.jsonc
#    (env.preview), rode `node tests\preview_deploy.mjs` e faça um commit só com isso
node tools\db.mjs identify --env preview                      # [LEITURA] nome e UUID conferidos; diferente da produção
node tools\db.mjs migrate  --env preview --dry-run            # [LEITURA] esperado: 000..011 pendentes
node tools\db.mjs migrate  --env preview                      # [ALTERA REMOTO: preview] aplica 000..011
node tools\db.mjs check    --env preview                      # [LEITURA] 000..011, quick_check ok, 0 FK
# 3. [ALTERA REMOTO] projeto Pages do preview
iex "$W pages project create tatame-preview --production-branch main"
# 4. [PAINEL] Pages › tatame-preview › Settings › Bindings › Add › D1 database: variável DB = tatame-preview (Production).
#    Não adicionar nenhuma variável nem segredo.
# 5. [ALTERA REMOTO: preview] primeira publicação (do commit, não da pasta)
npm run preview:deploy -- --commit integracao-p3-3-acesso
# 6. [PAINEL/DNS] Pages › tatame-preview › Custom domains › preview.tatame.com.br (aguardar "Active")
# 7. [ALTERA REMOTO: preview] primeiro acesso + academia fictícia completa, só pela API (tools/preview-seed.mjs):
node tools\db.mjs setup-code --env preview                                    # mostra o código de ativação
npm run preview:seed -- --setup-code <código>                                 # cria e popula; mostra a senha UMA vez
#    Recusa qualquer endereço que não seja o do preview e qualquer banco que já tenha academia (nunca duplica nem altera
#    dados). Cria: academia "Academia Preview (dados fictícios)", administrador, professora, 70 técnicas, 4 turmas (duas
#    hoje), 12 alunos, 4 semanas de aulas com presença, CRM (5 interessados, tarefas), estoque com uma entrega, graduação
#    por modalidade (3 trajetórias, 1 avaliação agendada), um aviso e a conta do Portal aluno@preview.tatame.invalid.
#    Contas: admin@ / professor@ / aluno@preview.tatame.invalid, todas com a senha mostrada (ou TATAME_PREVIEW_PASSWORD).
```

### 3.4 Prova de que o preview publicado funciona (não basta o deploy passar)

```powershell
curl.exe -s https://preview.tatame.com.br/api/status                  # 200, JSON do app
curl.exe -s https://preview.tatame.com.br/preview-version.json        # commit = git rev-parse integracao-p3-3-acesso
node tools\db.mjs check --env preview                                  # schema igual ao esperado
```

No celular: abrir `https://preview.tatame.com.br` (faixa PREVIEW com o commit), criar a academia com o código, cadastrar um
aluno fictício, chamada, check-in pelo Portal (`/aluno/`), CRM, estoque, graduação, mural e exclusão segura de um aluno de teste;
instalar na tela inicial (Safari › Compartilhar › Adicionar à Tela de Início). Conferir também que `https://tatame-2rx.pages.dev`
**não** mudou (sem faixa, mesma versão).

### 3.5 Atualização contínua

1. O agente implementa e roda `npm test`, os E2E do módulo e `npm run test:preview`.
2. Commit na branch da entrega.
3. Com a sua autorização: se a entrega trouxer migração nova, `node tools\db.mjs migrate --env preview` **antes**; depois
   `npm run preview:deploy -- --commit <branch ou commit>`.
4. Você abre o mesmo endereço no celular: a faixa mostra o commit novo.
5. Validou: a próxima entrega segue o mesmo caminho (nada é recriado; o banco fictício continua).
6. Banco do preview bagunçado: `wrangler d1 delete tatame-preview` + passos 1–2 e 7 (é descartável).

**Versões antigas no celular:** o service worker da equipe e o do Portal buscam na **rede primeiro** (o cache só é usado sem
conexão) e o Pages entrega os arquivos com revalidação; por isso cada publicação aparece na próxima abertura. A faixa mostra o
commit: se não for o esperado, feche o app (no iPhone, arraste para cima) e abra de novo. Quando a lógica do service worker ou a
lista de arquivos mudar, sobe o `VERSION` em `web/sw.js` ou `web/aluno/sw.js` (o Portal mostra "Atualizar").

## 4. Produção (`tatame-db`, projeto Pages `tatame`)

Pré-requisitos ainda em aberto de 24/11 (`docs/publicacao-integracao-final.md`, seção 3): disco com BitLocker (ou outra máquina
cifrada) para o backup com dados reais, e a chave de backup (`key-generate` + cópia verificada). Incidente das contas de teste
inseridas pelo conector: procedimento na branch `producao-readiness` (`docs/producao-readiness.md`, seção 3).

```powershell
cd C:\tatame-integracao-acesso
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'; $env:TATAME_BACKUP_DIR = 'C:\TatameBackups'; $env:TATAME_BACKUP_KEY_FILE = '<chave>'
npm test; npm run test:producao-compat                                                           # [LOCAL] tudo verde
# Ensaio no staging [ALTERA REMOTO: staging]
node tools\db.mjs migrate --env staging                                                          # 009..011
node tools\db.mjs check   --env staging
# Produção: leitura, backup e prova de restauração
node tools\db.mjs identify --env production --confirm-production=tatame-db                       # [LEITURA]
node tools\db.mjs check    --env production --confirm-production=tatame-db                       # [LEITURA] guarde a saída
#   000..003 registradas -> seguir | sem d1_migrations -> baseline (seção 5 de operacao-banco.md) | outra coisa -> PARAR
node tools\db.mjs export   --env production --confirm-production=tatame-db                       # backup cifrado
node tools\db.mjs verify   --backup <id>                                                          # autêntico e importável
node tools\db.mjs restore-test --env restore-test --backup <id> --confirm-destination=tatame-restore-test   # prova de restauração (dados reais: autorização específica)
node tools\db.mjs timetravel-info --env production --confirm-production=tatame-db                # ANOTE o bookmark
# Migração [ALTERA REMOTO: PRODUÇÃO]
node tools\db.mjs migrate  --env production --confirm-production=tatame-db --dry-run             # esperado: 004..011
node tools\db.mjs migrate  --env production --confirm-production=tatame-db
node tools\db.mjs check    --env production --confirm-production=tatame-db                       # 000..011, ok
# Código [ALTERA REMOTO: PRODUÇÃO] — do commit, com o tar do Windows (PowerShell)
$sha = git rev-parse integracao-p3-3-acesso; $D = Join-Path $env:TEMP "tatame-prod-$($sha.Substring(0,7))"
New-Item -ItemType Directory $D | Out-Null; git archive --format=tar -o "$D\web.tar" $sha web; tar -xf "$D\web.tar" -C $D
iex "$W pages deploy $D\web --project-name tatame --branch main --commit-hash $sha --commit-message release-$($sha.Substring(0,7))"
```

Depois: a mesma fumaça da seção 3.4 em `https://tatame-2rx.pages.dev` (sem faixa) e `check` de novo. **Parar** se: `check` antes
diferente do esperado, backup que não verifica ou não restaura, falha no `migrate`, schema divergente depois, 5xx ou erro de console
na fumaça. **Voltar:** código pelo painel (Deployments › `3742165f` › Rollback; funciona no banco migrado, janela curta e sem
excluir alunos); banco só com autorização, pelo bookmark do Time Travel ou pelo backup.
