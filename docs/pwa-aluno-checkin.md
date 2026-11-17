# PWA do Portal do Aluno: preparação para o Check-in

Branch `pwa-checkin-prep`, criada a partir de `integracao-diario-p9-pwa` (`5f2386a`). Só mexe na camada de aplicativo do
Portal (P9). A tela de Check-in, as APIs e o banco são do Chat 2 (`checkin-tela`): nada daqui depende deles para
funcionar, e nada deles foi copiado ou reimplementado aqui.

## O que mudou

| Área | Antes | Agora |
|---|---|---|
| Abrir direto numa área | Atalhos `/aluno/#/agenda`: a rota se perdia se o aluno precisasse entrar antes. | `?abrir=<área>` (atalhos, links e, no futuro, notificações). O pedido passa pela tela de entrada e é aplicado quando o portal mostra um link para a área. Se a área não existir, é descartado em 8 s e o aluno fica onde o portal o pôs. |
| Atalho do ícone | Agenda, Presença, Progresso. | **Check-in** primeiro, depois Agenda, Presença e Progresso. |
| Abrir pelo atalho com o app já aberto | Abria outra janela ou recarregava. | `launch_handler: navigate-existing`: reaproveita a janela do app. |
| Convite de instalação | Texto fixo. | Fala do check-in quando a área existe no portal. |
| Atualização | Esperava só a digitação. | Espera também **pedido em andamento** (`.spin` do botão "Aguarde" ou `aria-busy="true"`) e **falta de conexão**. Continua recarregando uma vez só, na mesma tela, com a sessão. |
| Sem conexão dentro do app | Nada (só o erro de cada tela). | Faixa "Sem conexão. Nada é enviado." abaixo do topo, mais "Conexão de volta." quando volta. Classe `html.pa-net-off` para as telas. |
| Tela offline | Recarregava no evento `online` (não confiável: falhava no teste e pode cair de novo na tela offline). | Confere a volta com um GET de `/aluno/` passando pelo service worker, sem cookie e sem cache, e só então recarrega. Tentativas a cada 4 s, 8 s, 16 s… até 60 s, nunca em laço. O texto diz que check-in, diário e presença só valem com a confirmação do servidor. |
| Cache | `tatame-aluno-2`. | `tatame-aluno-3` (arquivos da lista `SHELL` mudaram). A lista não mudou e continua sem API, sem `portal.js` e sem dado do aluno. |
| Fila de pedidos | Não havia. | Continua não havendo, agora conferido em teste: sem `sync`/`push`/IndexedDB no SW, POST sem conexão falha de verdade. |

Arquivos: `web/aluno/pwa-aluno.js`, `web/aluno/pwa-aluno.css`, `web/aluno/sw.js`, `web/aluno/manifest.webmanifest`,
`web/aluno/offline.html`, `tests/portal_pwa.mjs`, `tests/portal_pwa_browser.mjs` e este documento.
`portal.js`, `portal.css`, `index.html`, a API e o banco **não** foram alterados.

## Contrato com a tela de Check-in (Chat 2)

1. **Rota `#/checkin`** em `portal.js` (constante `CHECKIN` em `pwa-aluno.js`). Se o nome for outro, basta trocar a
   constante e a URL do atalho no manifest. O atalho e `?abrir=checkin` só funcionam quando existe um link
   `a[href="#/checkin"]` dentro de `#root .app` (no menu ou num botão do Início). Sem o link, o aluno fica no Início.
2. **Pedido em andamento**: enviar o check-in com `submitting()` (botão "Aguarde" com `.spin`) ou marcar a tela com
   `aria-busy="true"` enquanto espera o servidor. Assim nenhuma atualização do app recarrega a página no meio do pedido.
3. **Sem conexão**: `api()` do portal já lança `ApiError(0, 'Sem conexão…')`. A tela deve mostrar o erro e **nunca**
   marcar o pedido como enviado sem resposta 2xx do servidor. Pode usar `html.pa-net-off` ou
   `TatameAluno.isOnline()` / `TatameAluno.onNetworkChange(f)` para desabilitar o botão, mas a decisão final é sempre a
   resposta do servidor (o navegador pode achar que tem rede e não ter).
4. **Nada em cache**: o check-in usa só `/api/portal/*`, que o service worker não toca. Não gravar solicitações nem
   estado de presença em `localStorage`/`sessionStorage`/IndexedDB.
5. **CSS**: se a tela de Check-in mudar `portal.css`, que está na lista `SHELL` porque a tela offline usa esse CSS,
   subir `VERSION` em `web/aluno/sw.js` na integração (para `tatame-aluno-4`, se esta branch entrar antes).

## Integração (quando as duas branches estiverem validadas)

1. Integrar `checkin-tela` e `pwa-checkin-prep` numa branch nova a partir de `5f2386a`. Esperam-se conflitos só se as duas
   mexerem nos mesmos arquivos da PWA; esta branch não toca em `portal.js` nem em `portal.css`.
2. Conferir o item 5 do contrato (versão do cache).
3. Rodar `npm test`, `npm run test:pwa`, `node tests\e2e_portal.mjs` e `node tests\e2e_journal.mjs`, e acrescentar ao
   `portal_pwa_browser.mjs` um passo com a tela real: `/aluno/?abrir=checkin` deve parar em `#/checkin`.

## Notificações de mudança de status (planejado, NÃO implementado)

Nada de push foi implementado: não há pedido de permissão, `PushManager`, chaves VAPID nem handler `push` no SW.
O que já está pronto e serve para isso é o caminho de abertura: tocar numa notificação abriria
`/aluno/?abrir=checkin`, que passa pela entrada e só abre a área se ela existir.

Antes de implementar, cada item abaixo precisa de decisão e autorização:
- **Servidor**: tabela de inscrições por conta (endpoint e chaves), migração D1, chaves VAPID como segredo do Pages e
  envio quando o professor confirma ou recusa. Isso é API e banco, ou seja, fora desta camada.
- **Permissão**: pedir só por um gesto do aluno, depois de um check-in ("Avisar quando o professor confirmar?"), nunca
  ao abrir o app. No iPhone, push só funciona com o app instalado na Tela de Início (iOS 16.4+).
- **Conteúdo**: texto sem dado sensível ("Seu check-in foi confirmado"), sem nome de outro aluno. Ao sair da conta,
  apagar a inscrição no servidor.
- **SW**: `push` mostra a notificação e `notificationclick` foca a janela do app ou abre `/aluno/?abrir=checkin`
  (só URLs dentro de `/aluno/`). Subir `VERSION`.

## Validações pendentes (dependem de HTTPS, isto é, de uma prévia no Cloudflare Pages)

- **Android (Chrome)**: instalar, atalho "Check-in" (toque longo no ícone) com o app aberto e fechado, faixa sem conexão
  (modo avião), tela offline voltando sozinha, aviso de atualização esperando um pedido.
- **iPhone (Safari)**: instalar pela instrução, abrir em tela cheia, offline e volta, atualização. O iOS não tem atalhos
  de ícone nem `launch_handler`: lá, o check-in se abre pelo próprio portal.
- **Cloudflare**: a prévia precisa de um banco com as migrações 004 a 006 e mais as do check-in (Chat 2). Produção e
  GitHub continuam em `6eba6f6`.
