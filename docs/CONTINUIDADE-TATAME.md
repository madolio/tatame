# Continuidade do Tatame

Atualizado em 2026-12-04. Este registro permite retomar o trabalho em outro computador. Não contém segredos, dumps ou dados pessoais.

## Código e branches

- Branch de trabalho: `feat/vinculo-academia`.
- Base de continuidade antes deste documento: `1a4acc3` (`fix(onboarding): guide free plan to first open call`), sobre `8730787`.
- Os commits Pix `990c40c`, `82a3152` e `532dd88` são ancestrais de `1a4acc3`.
- A candidata Pix separada `origin/fix/pix-aluno-demo-producao` está em `a7231c5`, diretamente sobre `main` (`914a0d8`).
- O catálogo Free permanece em até 40 alunos ativos e chamadas avulsas. O Free não promete turmas nem horários fixos.

## O que foi validado

### Homologação remota

No site `tatame-homolog.pages.dev`, então publicado com o código até `532dd88`, em viewport de celular e usando uma academia sintética:

- “Começar grátis” criou uma academia e iniciou a sessão (`201`).
- Repetir o envio com o mesmo e-mail foi recusado com `409`; não houve segunda conta.
- O login de uma academia preexistente funcionou em sessão separada.
- Foi possível cadastrar aluno (`201`), abrir uma chamada avulsa (`201`) e ver a presença na Ficha 360°.
- Não foi criada turma: horário fixo não faz parte do Plano Gratuito. O percurso validado usou chamada avulsa.
- A chamada e a Ficha 360° não geraram erros de JavaScript.

Este ensaio remoto antecede a correção de copy `1a4acc3`; essa correção foi validada localmente, não publicada em homologação.

### Ensaios locais

- O ensaio da migração 019 parte do esquema 000–018 e inclui academia legada, plano/status/ciclo, configuração, equipe, aluno, conta do Portal e vínculo. Após reconstruir `academies` e `academy_settings`, o teste confere linhas, IDs, planos, contagens e `foreign_key_check`; passou.
- `tests/free_plan.mjs`, `tests/e2e_free_plan.mjs`, `tests/e2e_acesso.mjs` e `tests/gtm_onboarding_superadmin.mjs` passaram.
- `npm.cmd test` passou com código 0 depois da correção `1a4acc3`.
- `git diff --check` passou.
- O checklist Free agora guia academia → primeiro aluno → primeira chamada avulsa. O painel aponta para “Fazer chamada avulsa”.

## Bloqueio atual em produção

Consulta somente leitura ao D1 `tatame-db` (UUID `3b3cbeec…`):

- Migrações registradas: `000_base` até `017_saas_academies_plans`.
- Pendentes: `018_termo_parq`, `019_free_plan` e `020_vinculo_academia`.
- `quick_check`: OK; violações de FK: 0.
- O schema contém `terms_acceptances` e o gatilho `terms_acceptances_imutavel`, embora 018 não esteja registrada. O `check` sinaliza esses objetos como divergência do schema esperado para 000–017 e termina com erro.
- A existência dos objetos com nomes de 018 não prova que definições, índices e conteúdo coincidam integralmente com a migração.
- O precheck de `node tools/db.mjs migrate` recusa a divergência antes de escrever. Não contornar com SQL/Wrangler direto; reconciliar a origem do 018 por um procedimento controlado e verificável.

019 é necessária para o cadastro Free (`plan_code='free'`) e o teto de 40 alunos. Ela reconstrói `academies` e `academy_settings`. 020 instala gatilhos de integridade dos vínculos do Portal e deve acompanhar a branch completa.

**Não houve backup cifrado de produção neste trabalho.** A prontidão do armazenamento cifrado precisa ser confirmada antes da exportação; o roteiro operacional anterior registrava BitLocker desligado, e a consulta local nesta sessão não conseguiu confirmar a proteção. Restaurar dados pessoais no `restore-test` também requer autorização específica.

## Service workers e deploy atual

Metadados de Pages consultados: último deployment `9bbb3d63`, branch `main`, source `914a0d8`. O endereço de deployment e o domínio principal serviram os mesmos service workers:

| Arquivo | Publicado | `main` (`914a0d8`) | `feat/vinculo-academia` | Diferença a preservar |
|---|---|---|---|---|
| `/sw.js` da equipe | `tatame-pwa-56` | `tatame-pwa-55` | `tatame-pwa-58` | A lógica publicada coincide com `main`, exceto a versão do cache. A branch também evita cache em `/superadmin`; preservar essa proteção e a atualização de cache. A origem do bump publicado de 55 para 56 não foi identificada nos metadados. |
| `/aluno/sw.js` do Portal | `tatame-aluno-17` | `tatame-aluno-17` | `tatame-aluno-19` | A lógica publicada coincide com `main`; manter a atualização de versão do Portal para invalidar caches antigos. |

Não presumir que o conteúdo publicado veio da branch de vínculo: o metadado do Pages aponta para `main`/`914a0d8`.

## Pix separado

`a7231c5` é uma candidata isolada baseada em `main` e não requer as migrações 019/020. Pode servir de base para um hotfix Pix enquanto o cadastro aguarda, mas não publicar a branch completa de vínculo como atalho.

Antes de usar essa candidata, comparar e levar seletivamente os complementos validados em:

- `82a3152`: garantir as regressões adicionais de que `TATAME_BILLING_SANDBOX` não ativa Pix, que desligar mensalidades bloqueia leitura/simulação pelo backend inclusive por PWA antiga, mantendo a baixa manual; preservar a proteção de hostname de produção e a identificação/idempotência de simulações. Alguns cenários já existem em `a7231c5`; comparar por comportamento/teste e portar apenas lacunas, sem duplicar lógica.
- `532dd88`: a baixa manual não deve devolver falso `409` quando o D1 confirma o batch mas não devolve `meta.changes`; conferir o pagamento pelo ID persistido e testar esse caso. Esse fallback não está em `a7231c5`.

Depois do port, rodar `tests/pix_aluno.mjs`, `tests/fase3_pix_assinatura.mjs`, `tests/e2e_pix_aluno.mjs` e a suíte completa sobre a branch hotfix derivada de `main`. Não aplicar migração para entregar somente o Pix.

## Ordem para a publicação completa

Só prosseguir após aprovação explícita; nada abaixo foi executado em produção:

1. Resolver a divergência da 018 e confirmar que o `check` de produção fica coerente. Não avançar enquanto o precheck de migração reprovar.
2. Confirmar destino e chave de backup em armazenamento cifrado; executar `identify` e `check` em terminal interativo.
3. Exportar backup cifrado com `node tools/db.mjs export --env production --confirm-production=tatame-db`; verificar com `node tools/db.mjs verify --backup <id>`; ensaiar restauração em `restore-test` com a autorização exigida para dados pessoais; anotar `timetravel-info` antes de migrar.
4. Reensaiar 019/020 na cópia restaurada, conferindo IDs, planos, vínculos, contagens e integridade. O ensaio local sintético não substitui esta conferência com a cópia do destino.
5. Reconciliar/registrar 018 pelo caminho controlado aprovado e rodar `check` até 018 ficar registrada sem divergência.
6. Rodar `migrate --dry-run`; esperado: 019 e 020. Depois de aprovado, executar `migrate` e `check`. A ferramenta aplica as pendentes em ordem; 019 reconstrói tabelas.
7. Integrar o commit aprovado à `main`, gerar o pacote Pages a partir do commit imutável e publicar pelo fluxo documentado do projeto.
8. Validar cadastro, academia preexistente, aluno, chamada avulsa, Ficha 360°, limite 40/41, vínculos, atualização dos dois service workers e rotas de checkout. Não simular pagamentos Pix em produção.

### Recuperação

- Se uma migração falhar, parar, registrar a saída e conferir estado antes de tentar novamente. O wrapper não faz rollback automático.
- Manter o bookmark e o backup anteriores como recuperação. Time Travel/restore ao ponto anterior apaga as gravações posteriores; reconciliar essas gravações antes de restaurar.
- O rollback 019 contém uma guarda que recusa academias com plano `free`. Depois que o cadastro público criar academias Free, não usar o rollback 019. Se houver incidente após o deploy, priorizar rollback de código mantendo o schema aditivo e corrigir à frente.
- Não fazer merge, migração, deploy ou alteração adicional na produção sem aprovação.
