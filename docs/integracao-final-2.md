# Integração final 2 (`integracao-final-2`)

Estado: integrada e validada localmente, num clone isolado (`C:\tatame-integracao-final-2`). **Nada foi enviado (push),
publicado nem aplicado em banco remoto.** O repositório original `C:\tatame` e as branches dele não foram alterados.

## 1. Ancestralidade

```
41fec25 integracao-final ── já contém a5dd82f (integracao-checkin-pwa) e b306fd8 (CRM-08)
   │
   ├── 522ac11  merge  crm-02-nucleo @ 7eb5202  (20 commits desde b306fd8: EST-01, GRD-01, D-002 de d6e1220)
   ├── 50da87c  merge  avisos-mural  @ 6c9087b  (1 commit sobre 00b34c3, pai de 41fec25: D-004)
   ├── 6f8abd7  pendências da auditoria (anonimização e mensagens da cadeia)
   └── db0df2a  E2E de Estoque e Graduação com a barra de 7 itens
```

- `integracao-checkin-pwa` (`a5dd82f`) é ancestral de `41fec25`: já estava integrada (merge seria vazio).
- `crm-02-nucleo` @ `7eb5202` descende de `b306fd8` (base comum com `41fec25`); `7eb5202 → d792f6e → d6e1220 → 64d7260`.
- Origem da 3ª linha: `tatame-crm-02-nucleo-7eb5202.bundle`, SHA-256 `77f6e0e9…2569461`, `git bundle verify` ok.

## 2. Conflitos e resolução

| Arquivo | Conflito | Resolução |
|---|---|---|
| `tests/schema_check`, `migration`, `db_migrate`, `db_synthetic`, `backup`, `backup_key`, `portal_schema`, `tools/db-synthetic.mjs` | listas da cadeia (000..008 × 000..009) | cadeia final 000..011, ordem crescente na aplicação e decrescente nos rollbacks |
| `web/_worker.js` (limites de taxa, catálogo de auditoria) | listas dos dois lados | união (checkin, stock_*, grad_*, notice_*) |
| `web/_worker.js` (`POST /api/staff`) | D-002 em duas versões (`23cf330` × `d6e1220`) | `d6e1220` (superconjunto: papel validado, guarda atômica, 409, `ator_papel`) |
| `web/app.js` (Ajustes › Equipe) | D-002 nas duas versões | `d6e1220` (e-mails ocultos e aviso para o professor) |
| `tests/admin_integrity.mjs` | bloco D-002 | `23cf330` (superconjunto do de `d6e1220` no mesmo ponto; as corridas ficam em `staff_create.mjs`) |
| `tests/permissions.mjs` | linhas de `POST /api/staff` | as duas listas (10 linhas, e-mails distintos) |
| `README.md` | Perfis | `d6e1220` (cobre a regra de `23cf330` e acrescenta Estoque e Graduação) |
| `web/sw.js` | versão e SHELL | `tatame-pwa-12`, SHELL com check-in, CRM, estoque, graduação e avisos |
| `web/index.html`, `package.json`, `tools/db/anonymize.mjs` | acréscimos dos dois lados | união |

Nenhuma funcionalidade descartada. Ajuste de teste fora dos conflitos: `e2e_estoque` e `e2e_graduacao` esperavam 6 itens na barra
inferior; com o Check-in (D-003) são 7 (mesmo ajuste do `e2e_crm` em `9df8e15`).

## 3. Migrações 000–011

| Nº | Arquivo | Linha | Tabelas / índices / gatilhos | Ambientes |
|---|---|---|---|---|
| 000–006 | base … diário | comum | 24 / 26 / 8 | produção 000–003 (pela documentação); staging 000–008 |
| 007 | `007_checkin_solicitacoes.sql` | Check-in | 1 / 3 / 0 | staging |
| 008 | `008_crm.sql` | CRM | 4 / 15 / 2 | staging |
| 009 | `009_estoque.sql` (era `008_estoque`) | EST-01 | 4 / 10 / 2 | nenhum |
| 010 | `010_graduacao.sql` (era `009_graduacao`) | GRD-01 | 7 / 15 / 12 | nenhum |
| 011 | `011_avisos.sql` (era `009_avisos`) | Mural | 1 / 1 / 0 | nenhum |

- O SQL de 009, 010 e 011 é idêntico ao de `7eb5202` e `6c9087b` (só o cabeçalho mudou). A 010 é a versão de `64d7260`
  (gatilho corrigido); a versão anterior (`6f765ab`) nunca saiu de ambiente local.
- Cadeia aplicada do zero: 41 tabelas e 24 gatilhos, mesmos objetos de `db/schema.sql`; cada rollback volta exatamente ao
  estado anterior; `foreign_key_check` e `integrity_check` limpos.

## 4. Validação

| Verificação | Resultado |
|---|---|
| `npm test` (oficial) | exit 0 |
| Suíte a suíte (linhas `ok`) | 3035 em 47 suítes, 0 falhas |
| Permissões / integridade administrativa / equipe | 511 / 41 / 30 |
| E2E (Chrome real, banco em memória) | equipe 15, Portal 46, Diário 10, Check-in 22 + 32 + 63, CRM 16 + 16 + 13 + 10 + 10 + 8, Estoque 12, Graduação 15, Avisos 16 |
| PWA no navegador | equipe 18, Portal 30 |
| Pré-cache | todo item dos dois SHELL existe; todo CSS/JS do `index.html` está no SHELL da equipe |

Comparação (linhas `ok`): `41fec25` 2521, `7eb5202` 2874, `6c9087b` 2588, final 3035. Toda suíte tem no final pelo menos o maior
número entre as três linhas. Diferenças: `permissions` 511 (união), `pwa` 64 (mais itens no pré-cache), `anonymize` 31 (+5 novas).

Diferença 2859 → 2875 da 3ª linha: é exatamente `tests/graduacao.mjs` de 147 para 163 verificações em `7eb5202` (corrida inativação ×
avaliação, registro simultâneo, idempotência da inclusão, correção com o mesmo `request_id` e conteúdo divergente, cancelada por
faixa). Pela contagem de linhas `ok` usada aqui: `d792f6e` 2858 e `7eb5202` 2874 (a diferença de 1 para os números citados vem do
método de contagem, não de suíte).

## 5. Pendências

1. Relatório independente (Gemini) da **Fase 2** sobre `7eb5202`: não está disponível. Só existe a transcrição da revisão de
   `64d7260`, `d6e1220` e `d792f6e` (`relatorio-gemini.md`). Os achados dela foram tratados por `7eb5202` (500 → 409, idempotência
   da inclusão, `change` no seletor, testes de cancelada por faixa e de colisão) e por `6f8abd7` (mensagens da cadeia).
2. Opcional do Gemini, não feito: assimetria na anonimização de NULL em `notes`/`next_steps` e `grad_records.note`/`justification`.
3. Decisões de produto citadas pelo Gemini, em aberto: faixa da avaliação cancelada, replay depois do registro, 409 de e-mail
   repetido, seletor de faixa na aba Avaliações.
4. Ambientes: confirmar ao vivo que staging não tem `009_*`, `010_*` nem `011_*` registradas e que a produção está em 000–003
   Staging e produção não foram consultados nesta etapa. O roteiro de `docs/publicacao-integracao-final.md` foi escrito para
   000–008 (registro de 24/11, não alterado) e precisa ser revisto para 000–011 antes de recriar o staging ou ir à produção.
5. Push, publicação e migrações em staging/produção: aguardam autorização.
