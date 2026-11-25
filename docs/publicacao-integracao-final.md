# Publicação da integração (`integracao-final`): estado e roteiro

Estado em **24/11/2026**. Branch `integracao-final` (worktree `C:\tatame-final`), base `a5dd82f` (Check-in + PWA) + merge do CRM
`b306fd8` (CRM-02 a CRM-08). Nada foi enviado ao GitHub. Legenda: **[LEITURA]**, **[LOCAL]**, **[ALTERA REMOTO]**.

## 1. Ambientes (conferidos na Cloudflare em 24/11/2026)

| Ambiente | App | Banco D1 | Migrações | Código |
|---|---|---|---|---|
| Produção | `https://tatame-2rx.pages.dev` (projeto Pages `tatame`, branch `main`, upload direto) | `tatame-db` (`3b3cbeec…`), binding `DB` só no ambiente Production | **não conferido daqui** (o wrapper exige terminal interativo); pela documentação: 000 a 003 | deployment `3742165f` = `6eba6f6` (Entrega 1) |
| Staging | `https://tatame-staging.pages.dev` (projeto Pages `tatame-staging`, criado em 24/11) | `tatame-staging` (`463bb48d…`) | **000 a 008** (005 a 008 aplicadas em 24/11 pelo `migrate`; bookmark anterior `00000009-00000002-0000512e-01e2d1986e10fcaaab8e80e475aab835`) | `integracao-final` |
| Preview do projeto `tatame` | `*.tatame-2rx.pages.dev` | **nenhum** binding (um preview não grava na produção) | — | — |

Segredos e variáveis: o projeto `tatame` não tem nenhum (o Worker só usa o binding `DB`). Nada foi trocado no projeto de produção.

## 2. Validação feita em staging (Worker + D1 reais, HTTPS)

- `migrate --env staging`: 005, 006, 007 e 008 aplicadas; `integrity_check` e FKs ok; schema igual ao esperado (`12702aab…`).
- `tools/staging-check.mjs`: **23/23** cenários (B1/B2 concorrência de administradores, C1–C9 auditoria, D1–D8 exclusão de alunos).
- Fumaça própria (46 verificações): login e cookies (`HttpOnly; Secure; SameSite=Strict`), agenda, check-in, diário, CRM completo
  (cadastro, lista, funil, tarefas, retenção, relatórios, CSV, arquivar), D-002 (professor cadastrado), Portal (convite, ativação,
  check-in, agenda, diário, isolamento entre alunos, cookie do Portal não abre a API da equipe), navegador em tamanho de iPhone
  (9 telas da equipe e 6 do Portal sem rolagem horizontal, service workers registrados, manifest e apple-touch-icon), **nenhum
  erro de console, requisição falha ou 4xx/5xx inesperado**.
- Conta de validação no staging: `validacao-claude@tatame.invalid` (administradora, só no staging).

## 3. Por que a produção parou (decisão sua)

1. **Disco sem criptografia.** `C:` deste PC está com BitLocker **desligado** (`FullyDecrypted`). `docs/operacao-banco.md` (seção 2,
   item 5) proíbe exportar dados reais assim: o export passa por SQL em claro no temporário do sistema. Sem backup, não migrar.
2. **Chave de backup.** A chave dos backups de produção ficou no PC antigo (`C:\TatameKeys\tatame-prod.key`). Opções: trazê-la por
   pen drive, ou gerar uma chave nova neste PC (`key-generate`, procedimento 7.0.1) e guardar a cópia no gerenciador de senhas.
3. **Terminal interativo.** Toda operação de produção do wrapper exige terminal interativo e o nome do banco redigitado. É uma trava
   de projeto e não foi contornada.
4. **Ordem obrigatória:** o Worker novo depende das tabelas de 004 a 008 (ex.: excluir aluno consulta `crm_leads`; o Portal usa
   `portal_*`). Publicar o código antes das migrações quebraria telas que hoje funcionam. Por isso o código também não foi publicado.

## 4. Roteiro da produção (PowerShell, terminal interativo, nesta ordem)

Antes: ative o BitLocker em `C:` (Configurações › Privacidade e segurança › Criptografia do dispositivo / BitLocker) **ou** use
uma máquina com disco cifrado. Fora do horário de aula.

```powershell
cd C:\tatame-final
$env:TATAME_EVIDENCE_DIR = 'C:\TatameEvidence'
$env:TATAME_BACKUP_DIR   = 'C:\TatameBackups'          # crie a pasta antes; fora do repositório e do OneDrive
# Chave: a antiga (pen drive) OU uma nova:
node tools/db.mjs key-generate --out C:\TatameKeys\tatame-backup-casa.key
icacls C:\TatameKeys\tatame-backup-casa.key /inheritance:r /grant:r "$($env:USERNAME):R"
$env:TATAME_BACKUP_KEY_FILE = 'C:\TatameKeys\tatame-backup-casa.key'
#   -> copie o conteúdo da chave para o gerenciador de senhas e confira com key-verify-copy (seção 7.0 de operacao-banco.md)

node tools/db.mjs identify --env production --confirm-production=tatame-db                 # [LEITURA]
node tools/db.mjs check    --env production --confirm-production=tatame-db                 # [LEITURA] guarde a saída
#   esperado: 000 a 003 (ou 004) registradas, quick_check ok. Sem registro/divergente: PARE e me mande a saída.
node tools/db.mjs export   --env production --confirm-production=tatame-db                 # backup criptografado
node tools/db.mjs verify   --backup <id mostrado pelo export>                               # autêntico, íntegro, importável
node tools/db.mjs timetravel-info --env production --confirm-production=tatame-db          # ANOTE o bookmark
node tools/db.mjs migrate  --env production --confirm-production=tatame-db --dry-run       # esperado: pendentes 004 (se faltar) a 008
node tools/db.mjs migrate  --env production --confirm-production=tatame-db                 # [ALTERA REMOTO: PRODUÇÃO]
node tools/db.mjs check    --env production --confirm-production=tatame-db                 # 000 a 008, quick_check e FKs ok
```

As migrações 004 a 008 **só acrescentam** (tabelas, índices e gatilhos novos; nenhuma linha existente é alterada ou apagada) e o
Worker atual (`6eba6f6`) continua funcionando com o banco migrado. Foram ensaiadas exatamente assim no staging (seção 2).

## 5. Publicação do código (depois do passo 4)

O conteúdo publicado é o do commit (não da pasta de trabalho). Do PowerShell ou do Git Bash:

```bash
D=$(mktemp -d); git -C C:/tatame-final archive integracao-final web | tar -x -C "$D"
cd "$D" && node C:/tatame-final/node_modules/wrangler/bin/wrangler.js pages deploy web --project-name tatame --branch main \
  --commit-hash $(git -C C:/tatame-final rev-parse integracao-final) --commit-message "integracao-final"
```

Sem `wrangler.toml` na pasta: os bindings continuam os do painel (`DB` → `tatame-db`). Depois: abrir
`https://tatame-2rx.pages.dev`, entrar, conferir Painel, Alunos (com Interessados e Acompanhamento), Check-in, Agenda, Diário e
Ajustes, e o Portal em `/aluno/`.

**Rollback do código:** no painel do Pages, *Deployments* › `3742165f` (6eba6f6) › *Rollback to this deployment*. Não precisa
mexer no banco (as migrações são aditivas e o Worker antigo as ignora).

## 6. Instalar no iPhone (PWA, não App Store)

1. No iPhone, abra o **Safari** (precisa ser o Safari) em `https://tatame-2rx.pages.dev` (equipe) ou
   `https://tatame-2rx.pages.dev/aluno/` (Portal do Aluno).
2. Toque em **Compartilhar** (quadrado com a seta para cima) › **Adicionar à Tela de Início** › **Adicionar**.
3. Abra pelo ícone novo ("Tatame" ou "Tatame Aluno"): abre em tela cheia, sem a barra do Safari.
4. Entre de novo **dentro do app instalado**: o iOS guarda a sessão do app separada da do Safari.
5. Atualizações chegam sozinhas: os arquivos vêm da rede primeiro (o cache só é usado sem conexão); no Portal aparece o aviso
   "Atualizar" quando há versão nova. Sem conexão, aparece a tela "Você está sem conexão".

Para testar a instalação antes da produção: `https://tatame-staging.pages.dev` (dados sintéticos).
