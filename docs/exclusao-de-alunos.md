# Exclusão segura de alunos (P3-3, Política A+): interface e contrato

Frontend: branch `implementacao-p3-3-frontend` (base `e7aedad`). Backend de referência: `implementacao-p3-3-backend` @ `4ce8530`
(Gemini). A regra é do servidor; a tela só mostra o que a API devolve e nunca decide se pode ou não excluir.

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
| 409 sem `code` (histórico surgiu) | busca a prévia nova e mostra a folha de bloqueio com a mensagem do servidor e Inativar |
| 400 (token inválido) | tratado como prévia desatualizada: prévia nova e nova confirmação |
| 403 | mensagem da API na própria folha; nada é apagado |
| 404 | "Aluno não encontrado", recarrega e volta para a lista |
| 401 | tela de login (comportamento geral do app) |
| falha de rede | "Sem conexão…" na folha; o botão volta a ficar disponível para uma nova tentativa manual |

Se a prévia nova também falhar, a mensagem original fica na folha com um pedido para tentar de novo. Erros nunca são escondidos.

## 2. Contrato usado (backend `4ce8530`)

`GET /api/students/:id/delete-preview` (só administrador; 403 com `action_denied` para professor; 404 se o aluno não existe):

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
  "preview_token": "v1.<10 contagens>.<digest>"
}
```

Códigos de bloqueio: `attendance`, `promotions`, `skills`, `skill_history`, `grad_enrollments`, `grad_records`,
`grad_evaluations`, `stock_movements`, `crm_converted`, `checkin_confirmed`. A tela usa `message` e `count`, nunca o código para
montar texto, então códigos novos aparecem sem mudança na interface.

`DELETE /api/students/:id` com corpo `{ "preview_token": "..." }` (também aceito em `x-delete-preview` ou `?preview_token=`).
Estado diferente da prévia: `409 { "error", "code": "preview_stale", "requires_preview": true }`.

Para ler o `code`, o `ApiError` do app passou a guardar o corpo da resposta de erro em `e.data` (compatível com todos os usos).

## 3. Pontos do backend para revisão (não alterados aqui)

1. **`preview_token` é opcional no `DELETE`:** sem ele, a exclusão acontece sem conferir o snapshot. A tela sempre envia; um
   cliente antigo ou outra ferramenta não. Sugestão: exigir o token (400/409 sem ele) depois que a interface for integrada.
2. **404 antes de 403 na prévia:** o professor consegue saber se um id de aluno existe. Baixo impacto (ids são UUID), mas a
   ordem do `DELETE` é a inversa.
3. `parseStudentDeleteToken(token, id)` ignora o segundo argumento; o vínculo com o aluno vem do digest comparado com a prévia
   atual, o que basta.

## 4. Testes

- `npm run test:e2e:exclusao` (`tests/e2e_student_delete.mjs`, Chrome, desktop 1280×800 e celular 390×844): prévia sem
  histórico, nome incorreto (botão desabilitado e Enter sem envio), cancelamento, prévia com registros (contagens, destaques),
  `preview_stale` com prévia nova e nome redigitado, 409 de histórico com o motivo real e Inativar, aluno bloqueado desde o
  início, falha de rede e nova tentativa manual, administrador rebaixado (403 na folha), professor sem o botão e com 403 na API,
  exclusão concluída com a lista atualizada, folhas sem rolagem horizontal, nenhum erro de JavaScript.
- `tests/e2e.mjs`: o passo de exclusão usa o fluxo novo.
- Antes da integração, os E2E carregam o worker do backend de referência pelo git (`tests/worker_ref.mjs`, ref em
  `TATAME_WORKER_REF`); depois, o `web/_worker.js` local.
