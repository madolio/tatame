# Reconciliação da homologação do Gemini

Branch `homologacao/consolidada`, baseada exatamente em `94c1ab2` (consolidação geral). Nada foi enviado (push), publicado ou
aplicado em banco remoto. A branch e a worktree do Gemini não foram alteradas.

## 1. O que o Gemini deixou

Worktree `C:\tatame-homologacao`, branch `fix/homologacao-integrada`, base `2a18490` (um commit **antes** de `94c1ab2`).
**Nenhum commit**: 15 arquivos modificados (78 linhas de código) e 2 testes novos, tudo sem commit e sem staged. Nenhum arquivo que
ele modificou mudou entre `2a18490` e `94c1ab2`, então os patches aplicam sem conflito.

Preservação (antes de qualquer análise), em `C:\tatame-gemini-preservado`: `gemini-unstaged.patch` (diff completo),
`gemini-staged.patch` (vazio), cópias dos dois testes, `status.txt` e `base-commit.txt`; mais os recortes `parte-visual.patch`,
`parte-navegacao-inteligencia.patch` e `parte-pwa-package.patch`. A worktree dele segue com as mesmas 17 entradas.

## 2. Classificação e destino de cada alteração

| Arquivo | Alteração | Classe | Prova | Destino |
|---|---|---|---|---|
| `web/_worker.js` `commResolveRecipients` | dedupe do responsável por (conta, filho) em vez de por conta | **correção legítima** | o teste dele falha em `94c1ab2` ("responsável com 2 filhos ... uma entrega para cada filho") e passa com a correção; o `target_key` e o texto já eram por filho | aplicado (`e366e43`) |
| `web/_worker.js` `portalMessagesView`, `portalMarkMessageRead` | mensagens só de alunos vinculados agora | **correção legítima (privacidade)** | o teste falha em `94c1ab2` ("vínculo revogado remove imediatamente mensagens de Sofia") e passa | aplicado (`e366e43`) |
| 7 CSS (`acesso`, `autoservico`, `comunicacao`, `eventos`, `financeiro`, `inteligencia`, `turmas`) | variáveis inexistentes e azuis fixos trocados pelos tokens do sistema | **correção legítima** | em `94c1ab2` havia 29 usos de `--border`/`--radius`/`--fg`/`--font-display` sem definição; o E2E dele mede borda `0px` no `.cm-kpi`; depois, 0 usos | aplicado (`85e2cc1`) |
| `web/eventos.js` | `var(--fg)` para `var(--text)` | correção legítima | mesmo token inexistente | aplicado |
| `web/aluno/autoservico.js` | cor do cartão de mensagens (azul antigo para o vermelho atual) | cosmética coerente com o visual | consistência de identidade | aplicado |
| `web/app.js` | Inteligência como item de Gestão (só admin) e rota do "Mais"; ícone `send` | correção de **inconsistência da consolidação** | o E2E dele pede o "Mais" ativo em `#inteligencia`; na consolidação o item estava no menu "Mais" mas destacava o Painel | aplicado |
| `web/inteligencia.js` | aviso de escopo no bloco financeiro quando há filtro de modalidade, turma ou professor | melhoria de honestidade dos dados | mensalidades e caixa não pertencem a uma turma; o E2E dele cobre | aplicado |
| `web/sw.js`, `tests/sw_offline.mjs` | PWA 22 | necessário | os CSS em cache mudaram | aplicado |
| `package.json` | entradas do `npm test` e `test:e2e:homologacao` | só teste | , | aplicado |
| `tests/homologacao_integrada.mjs` (novo) | migrations, isolamento entre perfis, fluxos cruzados | só teste | passa em `npm test` | aplicado, **com uma correção na cópia** |
| `tests/e2e_homologacao_integrada.mjs` (novo) | E2E Admin/Professor/Portal Família em 360 e 1280 | só teste | 4 passos | aplicado sem alteração |

Nada foi descartado. Nada do que ele alterou ficou de fora.

## 3. Pontos que não eram do produto

- **Teste dele com nome de campo errado.** `tests/homologacao_integrada.mjs` procurava `rendered_title` no histórico da ficha; o
  endpoint devolve `title` (alias). O teste falhava **também na worktree dele**, ou seja, era trabalho incompleto. Corrigido só na
  cópia da branch; o original está preservado.
- **Duas asserções minhas ficaram desatualizadas.** `e2e_estoque` e `e2e_graduacao` conferem a lista exata da navegação; ganharam
  Inteligência.

## 4. Decisão de comportamento que merece conferência

A correção 1 muda a **quantidade de entregas** para responsáveis com mais de um filho: um comunicado geral ao público "responsáveis"
passa a chegar uma vez por filho (cada uma já identifica o filho: "Fulano (resp. Teo)"), e não uma só por conta. É o desenho que o
`target_key` e o texto já pressupunham, e evita perder o alerta individual do 2º filho. Se a academia preferir uma mensagem única
para comunicados gerais (e uma por filho só nas automações), é um ajuste de produto separado; a decisão é de quem decide produto.

## 5. Pendências que continuam

- Ensaio em D1 real de homologação (exige banco remoto descartável e autorização; `workerd` não roda nesta máquina).
- Mensalidades e recibos no Portal do Aluno e da Família (planejado, não implementado, por instrução).
- Tela de login: `web/acesso.js` redefine `renderLogin`; o login redesenhado no visual fica sem uso.
- Validação em aparelho físico (iPhone e Android).
- Revisão independente das frentes e desta reconciliação.
