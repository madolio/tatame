# Exclusão segura de alunos (P3-3, Política A+): interface e contrato

Integrado na branch `integracao-p3-3`: backend `implementacao-p3-3-backend` @ `7cb656b` (Gemini) + frontend
`implementacao-p3-3-frontend` @ `fdbf608`, sobre `integracao-final-2` @ `e7aedad`. A regra é do servidor; a tela só mostra o
que a API devolve e nunca decide se pode ou não excluir. Contrato final: **v2** (seção 2).

## 1. Fluxo na ficha do aluno (aba Dados, só administrador)

1. **Excluir** continua aparecendo como antes (aluno sem presenças, graduações ou avaliações de técnica). Com esse histórico,
   a tela segue mostrando o aviso e **Inativar**, sem mudança.
2. Ao tocar em Excluir, a tela pede `GET /api/students/:id/delete-preview` e abre uma folha:
   - **Bloqueado** (`allowed: false`): "Exclusão não permitida", com a lista de motivos da API (`blockers[].message` e a
     contagem) e **Inativar** (ou "Fechar", se já estiver inativo). Nenhum campo de confirmação.
   - **Permitido**: o que será removido junto, só as contagens maiores que zero; **tarefas abertas** e **contas do Portal que
     serão excluídas** com a marca "atenção", e o aviso de que as tarefas abertas somem do painel de quem é responsável. Contas
     de responsável que continuam (com outros alunos) aparecem numa nota. Sem nada a remover: "Nenhum outro registro será
     removido".
3. **Confirmação:** o administrador redigita o nome do aluno. O botão "Excluir definitivamente" só é liberado com o nome
   igual ao do cadastro (sem diferença de espaços ou maiúsculas; acentos contam). Enter com o nome errado não envia nada.
   Não há `confirm()` do navegador.
4. `DELETE /api/students/:id` com `{ "preview_token": "<o da prévia>" }`. Duplo toque não envia duas vezes.
5. Respostas:

| Resposta | Tela |
|---|---|
| 200 | "Aluno excluído.", recarrega os dados e volta para a lista de alunos |
| 409 `code: "preview_stale"` | busca uma prévia nova e reabre a folha com o aviso "Os registros deste aluno mudaram desde a prévia"; o nome precisa ser redigitado. **Nunca repete a exclusão sozinha** |
| 409 `code: "preview_expired"` (prévia com mais de 10 min) | busca uma prévia nova e reabre a folha com a mensagem de expiração do servidor; nome redigitado de novo |
| 409 sem `code` (histórico surgiu) | busca a prévia nova e mostra a folha de bloqueio com a mensagem do servidor e Inativar |
| 400 `code: "preview_required"` ou `"preview_invalid"` | tratado como prévia desatualizada: prévia nova e nova confirmação |
| 403 | mensagem da API na própria folha; nada é apagado |
| 404 (no `DELETE`, na prévia nova ou ao abrir a prévia) | a tela confere a ficha (`GET /api/students/:id`). Se ela também dá 404, o aluno foi excluído por outra pessoa: fecha a folha, mostra "Este aluno não existe mais…" (informativo, não é sucesso), recarrega e volta para a lista, **sem repetir o `DELETE`**. Se a ficha existe (404 de outra origem), a mensagem fica na folha como erro |
| 401 | tela de login (comportamento geral do app) |
| falha de rede | "Sem conexão…" na folha; o botão volta a ficar disponível para uma nova tentativa manual |

Se a prévia nova também falhar, a mensagem original fica na folha com um pedido para tentar de novo. Erros nunca são escondidos.

## 2. Contrato final (v2, backend `7cb656b`)

`GET /api/students/:id/delete-preview`: a autorização vem **antes** da existência (professor recebe 403 com `action_denied`
mesmo para um id que não existe, sem enumeração); administrador com aluno inexistente recebe 404.

```json
{
  "student_id": "uuid",
  "allowed": true,
  "blockers": [{ "code": "attendance", "count": 3, "message": "Presenças registradas em aula." }],
  "counts": {
    "checkins": 0, "crm_interactions": 0, "crm_tasks_open": 0, "crm_tasks_done": 0,
    "portal_links": 0, "portal_accounts_delete": 0, "portal_accounts_preserve": 0,
    "portal_sessions": 0, "portal_invites": 0, "crm_referrals": 0, "student_instructors": 0
  },
  "open_tasks": 0,
  "portal_accounts": { "delete": 0, "preserve": 0, "affected": [{ "id": "uuid", "kind": "student", "action": "delete", "other_active_students": 0, "sessions": 0, "invites": 0 }] },
  "referrals_to_clear": 0,
  "preview_token": "v2.<student_id>.<emitido_em>.<10 contagens>.<state_hash>.<hmac>"
}
```

**`preview_token` v2:** `v2.<uuid do aluno>.<segundos Unix da emissão>.<10 contagens>.<32 hex do estado>.<64 hex de HMAC>`.

- **Assinado:** HMAC-SHA256 com chave derivada (HKDF-SHA256) do `pass_hash` do administrador que pediu a prévia, sobre
  `v2|<id do administrador>|<id do aluno>|<carga>`. Só serve para esse administrador e esse aluno; trocar a senha invalida os
  tokens anteriores. A tela trata o token como opaco.
- **Validade:** 10 minutos (`DELETE_PREVIEW_TTL_SEC = 600`); emissão até 60 s no futuro é tolerada (relógio).
- **Estado:** o `state_hash` resume o snapshot inteiro (bloqueios, check-ins, interações, tarefas, vínculos e contas do Portal,
  indicações, professores); as 10 contagens são conferidas de novo **dentro** do batch de exclusão.
- **Sem dado pessoal** no token. Não vai para a auditoria (`student_deleted` guarda só contagens).

Códigos de bloqueio: `attendance`, `promotions`, `skills`, `skill_history`, `grad_enrollments`, `grad_records`,
`grad_evaluations`, `stock_movements`, `crm_converted`, `checkin_confirmed`. A tela usa `message` e `count`, nunca o código para
montar texto, então códigos novos aparecem sem mudança na interface.

`DELETE /api/students/:id` com corpo JSON `{ "preview_token": "..." }`; **o token é obrigatório e só vale no corpo**. Parâmetro
`?preview_token=` na URL ou cabeçalho `x-delete-preview` (mesmo vazios, mesmo com um token válido também no corpo) são
**recusados**, sem fallback: na URL o token iria para logs de acesso e histórico, no cabeçalho para logs de proxy. Ordem das
verificações e respostas:

| Ordem | Situação | Resposta |
|---|---|---|
| 1 | não é administrador | 403 (`action_denied`) |
| 2 | token (ou o parâmetro/cabeçalho) na URL ou em `x-delete-preview` | 400 `preview_token_location` (não ecoa o token) |
| 3 | corpo maior que o limite | 413 |
| 4 | sem token no corpo | 400 `preview_required` |
| 5 | formato inválido, outro aluno ou assinatura que não confere | 400 `preview_invalid` |
| 6 | emitido há mais de 10 min | 409 `preview_expired` |
| 7 | histórico oficial (bloqueio) | 409 com a mensagem do bloqueio (sem `code`) |
| 8 | estado diferente do da prévia | 409 `preview_stale` |
| 9 | batch não apagou (corrida): ator sem acesso / aluno sumiu / histórico novo / outro | 401 / 403 / 404 / 409 / 409 `preview_stale` |
| — | sucesso | 200 `{ "ok": true }` |

As respostas `preview_required`, `preview_invalid`, `preview_expired` e `preview_stale` trazem `requires_preview: true`
(`preview_token_location` é erro do cliente: a tela nunca envia o token fora do corpo). A exclusão (auditoria com contagens reais, limpeza explícita
dos registros auxiliares, contas órfãs do Portal, vínculos e o aluno) é **um batch só**, condicionado ao administrador ativo, à
ausência de histórico oficial e às contagens da prévia.

Para ler o `code`, o `ApiError` do app passou a guardar o corpo da resposta de erro em `e.data` (compatível com todos os usos).

## 3. Pendências (registradas na integração)

Resolvidos no backend `7cb656b`: o token passou a ser obrigatório, a prévia verifica a autorização antes da existência e o
token ficou vinculado ao aluno (e ao administrador) por assinatura. Resolvido na integração: o token só é aceito no corpo JSON
(URL e cabeçalho são recusados com `preview_token_location`), e a exclusão concorrente (outro administrador exclui o aluno entre a
prévia e a confirmação) encerra o fluxo com aviso e volta para a lista.

1. **Janela entre o `state_hash` e o batch:** o hash completo é conferido antes do batch; dentro dele, só as 10 contagens.
   Uma troca que mantenha as contagens (um check-in apagado e outro criado no mesmo instante) passaria. Impacto baixo: são
   registros auxiliares que a exclusão removeria de qualquer forma.
2. A chave do HMAC deriva do `pass_hash`: quem tem leitura do banco consegue forjar um token, mas ainda precisaria da sessão do
   administrador e do cabeçalho CSRF para usá-lo.

## 4. Testes

- `npm run test:e2e:exclusao` (`tests/e2e_student_delete.mjs`, Chrome, desktop 1280×800 e celular 390×844): exclusão
  concorrente (404 direto, `preview_stale` seguido de 404, aluno sumido antes da prévia e um 404 que não é aluno sumido), prévia sem
  histórico, nome incorreto (botão desabilitado e Enter sem envio), cancelamento, prévia com registros (contagens, destaques),
  `preview_stale` com prévia nova e nome redigitado, 409 de histórico com o motivo real e Inativar, aluno bloqueado desde o
  início, falha de rede e nova tentativa manual, administrador rebaixado (403 na folha), professor sem o botão e com 403 na API,
  exclusão concluída com a lista atualizada, folhas sem rolagem horizontal, nenhum erro de JavaScript.
- `tests/e2e.mjs`: o passo de exclusão usa o fluxo novo.
- Na branch integrada, os E2E usam o `web/_worker.js` local (`tests/worker_ref.mjs` só lê outro ref pelo git quando o worker
  local não tem a prévia). Testes de API do backend: `tests/student_delete.mjs` (no `npm test`).
