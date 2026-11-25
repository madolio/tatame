# Mural de avisos

Integrado na `integracao-final-2` (vindo da branch `avisos-mural`, onde era a 009). Migração **011** (`db/migrations/011_avisos.sql`,
reversão em `db/rollbacks/011_avisos.down.sql`). Não publicado.

## Para que serve
A equipe publica avisos da academia (graduação, feriado, mudança de horário, reunião de pais) e eles aparecem no **Portal do
Aluno**, no topo do Início (aluno) e da Família (responsável com dois ou mais filhos). Não é presença, chamada, diário nem
notificação por push: é um mural que o aluno vê ao abrir o Portal.

## Regras
- **Quem publica:** professor e administrador. **Editar e excluir:** quem publicou, em até 7 dias, ou o administrador (a mesma regra
  de autoria das chamadas e do CRM). Negação: 403 e `action_denied` (`notice_update`/`notice_delete`, `autoria_ou_prazo`).
- **Público:** `todos`, `alunos` (contas de aluno) ou `responsaveis` (contas de responsável). É o único filtro de quem vê.
- **Turma:** opcional e **só referência** ("sobre a turma Noite · seg 19:00"). Não existe matrícula aluno-turma no Tatame, então a
  turma não restringe quem vê. Turma excluída: o aviso fica, sem a referência (`ON DELETE SET NULL`).
- **Vigência:** datas locais da academia. Começa em `starts_on` (padrão: hoje; pode ser no passado ou até 1 ano à frente) e termina
  em `ends_on` (opcional, inclusive, nunca antes do início). Fases na tela da equipe: **Agendado**, **No ar**, **Encerrado**. O
  Portal mostra só os **no ar**, no máximo 20, fixados primeiro e depois os mais recentes.
- **Projeção do Portal:** título, texto, turma de referência, fixado e datas. Nada do autor nem de dados da equipe.
- **Auditoria:** `notice_created` (público, se tem turma, se é fixado), `notice_updated` (só os nomes dos campos alterados),
  `notice_deleted` (fase em que estava). Título e texto **nunca** entram na auditoria. Alvo nulo (como o CRM, decisão D1).
- **Sem a migração 011:** as rotas respondem 501, o Painel mostra "ainda não está disponível" e o Portal simplesmente não mostra a
  seção. O resto do app não muda (pode-se publicar o Worker antes ou depois da 011).
- **Anonimização:** título e texto sempre substituídos; público, turma, datas e ids ficam.

## API
| Rota | Sessão | O quê |
|---|---|---|
| `GET /api/notices` | equipe | todos os avisos (até 200), com `phase`, `author`, `can_edit` e `today` |
| `POST /api/notices` | equipe | `{ title, body, audience?, class_id?, pinned?, starts_on?, ends_on? }` → 201 |
| `PUT /api/notices/:id` | equipe (autor ≤ 7 dias ou admin) | campo ausente = mantém; sem mudança real = nada gravado |
| `DELETE /api/notices/:id` | equipe (autor ≤ 7 dias ou admin) | remove e audita |
| `GET /api/portal/notices` | Portal | os no ar para o tipo da conta (projeção fechada) |

## Telas
- **Equipe:** Painel › "Mural de avisos" (`web/avisos.js`, `web/avisos.css`): os atuais (no ar e agendados, até 4) e "Ver todos";
  folha para ler, publicar e editar (público, turma, datas, fixar). Cache da PWA `tatame-pwa-10`.
- **Portal:** "Avisos da academia" no Início e na Família (`web/aluno/portal.js`, `portal.css`); texto longo com "Ler tudo".
  Cache da PWA do Portal `tatame-aluno-4` (`portal.css` e `portal.js` mudaram).

## Testes
- `tests/avisos.mjs` (no `npm test`): validação, vigência, público, projeção, autoria, auditoria, turma excluída, 501 sem a
  tabela e reversão.
- `tests/permissions.mjs`: 9 linhas novas na matriz (inclusive a cobertura "toda rota tem linha").
- Cadeias de migração e rollback (000 a 011) em `schema_check`, `db_migrate`, `db_synthetic`, `backup`, `backup_key` e
  `portal_schema`; `tools/db-synthetic.mjs` e `tools/db/anonymize.mjs` acompanham.
- `npm run test:e2e:avisos`: Chrome real (professora no celular publica e edita; administrador fixa, agenda e exclui no desktop;
  aluna e responsável veem só o que é para elas; sem rolagem lateral; sem erros).

## Publicação (quando decidida)
Mesmo rito das outras migrações (`docs/operacao-banco.md`): integrar a branch em `integracao-final`, `npm test` e E2E,
`migrate` em staging, validar, backup, `migrate` em produção, deploy. A 011 é só acréscimo.

## Fora do escopo (próximos passos possíveis)
- Notificação push (exige permissão no iPhone e infraestrutura de envio).
- Público por turma de verdade, que depende de existir matrícula aluno-turma (decisão de produto).
- Confirmação de leitura.
