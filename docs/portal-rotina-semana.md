# Portal do Aluno: Rotina da Semana e estados de check-in (Sprint 3 · Aluno Completo, parte 1)

Branch `feat/aluno-evolution` (a partir de `fe72984`). Só front-end do Portal: nenhuma rota, migração ou regra do servidor mudou.

## Regras de produto (obrigatórias)
1. **Check-in não é presença oficial.** O aluno vê três estados diferentes, sempre com o mesmo texto e a mesma cor:
   - **Disponível para check-in** (vermelho, ação): a janela está aberta e ainda não houve pedido;
   - **Check-in solicitado · aguardando confirmação do professor** (âmbar): o pedido existe, ainda não conta;
   - **Presença oficial confirmada** (verde): a presença está na chamada (`attendance`), por confirmação do professor ou chamada.
   Também: "Check-in abre às HH:MM" (antes da janela) e "Check-in recusado" (quando o professor recusa).
2. **Mensalidades continuam somente leitura.** A Rotina só leva até `#/mensalidades` (tela existente, sem pagamento online), e o atalho
   só aparece se a tela existir.
3. **Evolução/Graduação e Eventos não foram tocados** (módulo à parte). Há só um espaço reservado (abaixo).

## Início: Rotina da Semana
Cartão no topo do Início (`web/aluno/portal.js`, `routineBlock`):
- próxima aula (das próximas duas semanas) com o estado de check-in, quando é hoje;
- **aulas na grade da semana** (agenda da academia, sem as canceladas), **presenças oficiais na semana** e **presenças oficiais no mês**
  (contagens da chamada; pedido de check-in não entra);
- atalhos: Fazer check-in (destacado quando a janela está aberta), Ver agenda, Mensalidades;
- aviso fixo: "Check-in é um aviso de que você chegou. A presença só vale oficialmente depois que o professor confirma."

Dados (todos já existentes, da sessão do portal, só deste aluno): `GET /api/portal/students/:id`, `.../agenda?from&to` (semana atual),
`.../attendance?from=<1º do mês>&to=<hoje>` e `.../checkin`. Falha ou 501 em qualquer um: o número aparece como "–" e o resto segue.

## Espaço reservado: Evolução/Graduação e Eventos
O Início renderiza `<section class="pt-slot" id="pt-slot-evolucao" data-slot="evolucao-eventos">`, vazio e oculto. Contrato para o
módulo plugar sem editar `portal.js`:

```js
window.TatamePortalSlots = Object.assign(window.TatamePortalSlots || {}, {
  evolucao: async c => '<section class="card">…</section>'   // c = { student, me, api }; devolve HTML ou '' (vazio = oculto)
});
```
Erro do módulo: o espaço fica oculto; 401 continua encerrando a sessão.

## Agenda
Em cada aula de **hoje**, o estado vem de `GET .../checkin` (mesmo horário e nome da grade): disponível (link para o check-in),
aguardando professor, recusado ou "Check-in às HH:MM". Em **qualquer dia**, aula com presença na chamada mostra "Presença oficial"
(antes: "Você foi"). Legenda dos três estados abaixo da semana. No celular (até 520px) as etiquetas vão para a linha de baixo, e nome
e detalhes da aula usam a largura toda.

## Check-in
Mesma tela; textos: "Check-in solicitado às HH:MM. Ainda não é presença oficial…", "Presença oficial confirmada", etiquetas
"Aguardando professor" / "Presença oficial" no histórico.

## Identidade visual
Fundo `#0A0A0B`, superfícies grafite, bordas discretas, vermelho `#E5383B` / `#C8191F` (os tokens do portal já eram esses). A fonte do
portal passou a ser **Plus Jakarta Sans** (como a equipe). Exceção funcional: os rótulos da barra inferior do celular seguem na Archivo
condensada (eixo de largura), única forma de caber 7–8 abas em 320–390px sem cortar texto (`tests/e2e_portal_mobile.mjs`).
Cache da PWA do portal: `tatame-aluno-8`.

## Testes
`npm test` 3798 ok. E2E: `e2e_portal` 46, `e2e_portal_ux` 10, `e2e_portal_completo` 6, `e2e_portal_financeiro` 12,
`portal_pwa_browser` 30, `e2e_checkin_portal` 32, `e2e_portal_mobile` 63, `e2e_checkin` 22. Isolamento e permissões (dentro do
`npm test`): `portal_isolation` 51, `portal_auth` 66, `portal_abuse` 57, `permissions` 789.
