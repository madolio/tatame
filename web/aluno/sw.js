// Service worker do Portal do Aluno (P9). Escopo /aluno/ (o do arquivo): o navegador o escolhe para as páginas do portal
// no lugar do /sw.js da equipe (vale o escopo mais longo). O /sw.js da equipe também ignora /aluno/.
// Regras:
//  1. Só trata GET da própria origem dentro de /aluno/. Tudo o mais (/api/portal/*, /api/status, fontes) vai direto ao
//     servidor, sem passar por aqui: nenhuma resposta autenticada, sessão, presença ou progresso entra em cache.
//  2. Navegação: rede primeiro; sem conexão, /aluno/offline.html (sem dado nenhum do aluno). A página do portal não é guardada.
//  3. Arquivos do portal: rede primeiro. O cache só guarda o necessário para a tela offline (lista SHELL), nunca o que
//     passa pela rede depois: o aparelho não acumula versões nem respostas.
//  4. Nenhum pedido é guardado para depois (sem fila nem Background Sync): um check-in ou qualquer POST feito sem conexão
//     falha na hora, na tela que o fez. Só a resposta do servidor confirma uma ação; aqui nada simula sucesso.
// Mudou a lista ou a lógica? Suba VERSION: os caches antigos do portal são apagados na ativação.
// 2: portal.css mudou com o Diário de Aulas; a tela offline precisa do CSS novo.
// 3: preparação do check-in: tela offline confere a volta pelo portal, faixa de conexão, abertura direta (?abrir=),
//    manifest com atalho de check-in e launch_handler (pwa-aluno.js, pwa-aluno.css, offline.html e manifest mudaram).
const VERSION = 'tatame-aluno-20';   // 20: junção da main: Pix do aluno só como simulação marcada (TATAME_PIX_SANDBOX=1); em produção, Pix indisponível. 19: Pix do Portal com demo marcada e indisponibilidade de produção; preserva navegação e sessão. 18: navegação e sessão do portal. 17: tipografia Inclusive Sans + Archivo nos títulos. 16: Cy Grotesk Grand Dark (700-800, cy-grotesk-grand-dark.otf). 15: Pix no Portal (QR Code, Copia e Cola e baixa automática). 14: termo de responsabilidade e PAR-Q no primeiro acesso (termo.js/css). 13: fontes do próprio app (Cy Grotesk Grand Light nos títulos, Plus Jakarta Sans no texto) no pré-cache, rótulos da barra inferior e atalhos da rotina sem corte. 12: ativação só pelo link de convite (72h), valor em atraso em destaque e recibo do menor no nome do responsável. 11: release de produção — Portal da Família (hub Meus filhos, barra de filhos, recados por filho) junto da revisão de ícones/seletores; 10: revisão global de ícones e seletores CSS (portal.css, aluno/checkin.css); 9: reformulação visual saas-ui-skills (portal.css, pwa-aluno.css) e integração do módulo Evolução/Diário/Eventos; 8: portal.css (Rotina da Semana, estados de check-in, Plus Jakarta Sans); 7: tela offline guardada sem redirecionamento (o Pages responde 308 a /aluno/offline.html); 6: atualização garantida (sw.js sem cache, demais arquivos revalidados, updateViaCache 'none'); 5: redesign da tela de entrada e ativação por convite (portal.css e portal.js)
const SHELL = ['/fonts/fonts.css', '/fonts/cy-grotesk-grand-dark.otf', '/fonts/archivo-latin.woff2', '/fonts/plus-jakarta-sans-latin.woff2', '/fonts/plus-jakarta-sans-latin-ext.woff2', '/aluno/offline.html', '/aluno/portal.css', '/aluno/pwa-aluno.css', '/aluno/pwa-aluno.js', '/aluno/manifest.webmanifest',
  '/aluno/icons/icon-192.png', '/aluno/icons/apple-touch-icon.png'];

// Tela offline. O Cloudflare Pages publica cada .html no endereço sem extensão e responde 308 a /aluno/offline.html
// (→ /aluno/offline). Uma resposta que chegou por redirecionamento não pode ser o documento de uma navegação: o navegador
// a recusa (net::ERR_FAILED) e a pessoa vê o erro do navegador no lugar da tela offline. Por isso a tela é buscada seguindo
// o redirecionamento, conferida (200 e HTML) e guardada como resposta nova, sem a marca de redirecionada, sempre sob o
// nome OFFLINE. Sem uma tela válida a instalação falha, e a versão anterior do service worker continua valendo.
const OFFLINE = '/aluno/offline.html';
const DROP_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding']);   // o corpo copiado já vem decodificado
async function offlineCopy(res) {
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !/^text\/html/i.test(type)) throw new Error(`tela offline inválida (${res.status} ${type})`);
  const headers = new Headers();
  res.headers.forEach((v, k) => { if (!DROP_HEADERS.has(k)) headers.set(k, v); });   // mantém CSP e demais cabeçalhos de segurança
  return new Response(await res.blob(), { status: 200, statusText: 'OK', headers });
}
async function offlinePage() {
  const r = await caches.match(OFFLINE, { cacheName: VERSION });
  if (!r) return Response.error();
  return r.redirected ? offlineCopy(r) : r;   // defesa: uma resposta redirecionada nunca vira documento
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(SHELL.filter(u => u !== OFFLINE).map(u => new Request(u, { cache: 'reload' })));
    await c.put(OFFLINE, await offlineCopy(await fetch(new Request(OFFLINE, { cache: 'reload' }))));
  }));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('tatame-aluno-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// O portal pede para ativar a versão nova (botão "Atualizar").
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !(url.pathname.startsWith('/aluno/') || url.pathname.startsWith('/fonts/'))) return;   // regra 1 (as fontes do app também ficam offline no Portal)
  if (url.pathname === '/aluno/sw.js') return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(offlinePage));
    return;
  }
  e.respondWith(fetch(req).catch(async () => (await caches.match(req, { ignoreSearch: true })) || Response.error()));
});
