# Reformulação visual do Painel (Login, Administrador e Professor) — `feat/design-reform-core`

Base: `feat/aluno-evolution` @ `4bc9617` (Sprints 1, 2 e 3 integradas). Só camada visual: nenhuma rota, regra de negócio, permissão
ou migração mudou. Fora do escopo desta etapa (Gemini, `feat/design-reform-portal`): `web/aluno/*` e `web/ui-kit.css`.

## Referência
- Skill **saas-ui-skills** (github.com/param087/saas-ui-skills): `design-tokens-theming`, `dashboard-layout`, `navigation-patterns`,
  `data-tables`, `empty-and-loading-states`, `auth-screens`, `responsive-layout`, `accessible-components`. As skills são escritas para
  React/Tailwind/shadcn; aqui foram aplicados os **princípios** sobre o CSS/JS próprio do Tatame.
- Identidade Tatame: fundo `#0A0A0B`, superfícies `#121214 / #18181B / #222226`, bordas finas, vermelho `#E5383B` / `#C8191F`,
  Plus Jakarta Sans, secundário `#94A3B8`, densidade compacta.

## O que mudou
| Princípio da skill | No Tatame |
|---|---|
| Tokens por papel, escala curta | `app.css :root`: `--surface-2 #18181B`, `--surface-3 #222226`, `--track #222226`, `--muted #94A3B8`, `--text-2 #CBD5E1`, `--faint #7C8799` (contraste ≥ 4,5:1 sobre as superfícies; o `#64748B` não passa). Os mesmos valores do `ui-kit.css` (`--tk-*`). |
| Layout responsivo, mobile primeiro | Cabeçalho de página (`.top`) em até 599px: título com a linha toda; ações com texto (`.btn` **ou** `.tk-btn`) vão para baixo do subtítulo; subtítulo quebra em até 2 linhas. Corrige Gestão de Convites (botões sobre o título), Graduação e Comunicação (título em 3 linhas). |
| Navegação: estado ativo visível | Abas, chips e tabelas roláveis (`.tabs`, `.chips`, `.dp-tabs`, `.ax-seg`, `.table-wrap`, `.tk-table-wrap`) esmaecem a borda quando há mais conteúdo para o lado (`markScrollRows` em `app.js` + máscara em `app.css`). Antes o texto era cortado sem indicação ("Finance…", "Trancados/inativ…"). A barra lateral já usava `aria-current="page"` + indicador. |
| Estado além da cor | `.delta.up` / `.delta.down` ganham ▲ / ▼ (KPIs do Painel e da Inteligência), além do sinal e da cor. |
| Estados não felizes | Componente `.es` (ícone, frase, ação). Gestão de Convites: "Nenhum convite emitido ainda" + Novo convite (primeiro uso) ≠ "Nenhum convite com esses filtros" (sem resultados). |
| Componentes acessíveis | `[hidden] { display: none !important }`: componentes com `display` próprio (`.tk-badge`) ignoravam o atributo e o Painel do professor mostrava "0 check-ins aguardando" em vermelho em toda aula. |
| Hierarquia do dashboard | Painel › "Hoje no tatame": o nome da aula só quebra entre palavras ("Fundament/os" em 360px) e, até 420px, o horário fica numa linha e o nome ganha a largura toda. Centro de Comando: lista "nome + aula" em duas linhas com reticências. |
| Filtros | Graduação: até 420px cada seletor ocupa a linha ("Todos os sister…"). |

PWA da equipe: `tatame-pwa-28` (arquivos do pré-cache mudaram).

## Telas conferidas (1280px e 360px, administrador e professor)
Login; Painel / Centro de Comando; Alunos, Interessados, Acompanhamento; Ficha 360° do aluno; Check-in; Agenda; Turmas; Modo Aula /
Chamada unificada; Diário; Diário e Radar; Graduação; Comunicação; Eventos; Estoque; Financeiro; Inteligência; Gestão de Convites;
Técnicas; Ajustes. Checagem automática em todas: sem rolagem lateral, título presente, sem erro de console, sem 5xx.

## Regras preservadas
Financeiro, Inteligência e Convites continuam só do administrador (o menu do professor não os mostra; o servidor recusa);
check-in ≠ presença oficial; Portal financeiro somente leitura (Portal não foi tocado).
