// Service worker do Tatame (PWA, entrega 1).
// Regras:
//  1. /api/ NUNCA passa pelo cache: dados de alunos, sessão e cookies ficam só entre o navegador e o servidor.
//     Sair da conta não deixa nada pessoal guardado no aparelho.
//  2. Arquivos do app (HTML, CSS, JS, ícones): rede primeiro, cache como reserva. Depois de um deploy o aparelho
//     recebe a versão nova na próxima abertura; o cache só é usado sem conexão.
//  3. Sem conexão, uma navegação cai em /offline.html (o app depende da API para mostrar dados).
// Mudou a lista de arquivos ou a lógica? Suba VERSION: os caches antigos DA EQUIPE (tatame-pwa-*) são apagados na ativação;
// os do portal (tatame-aluno-*) são do /aluno/sw.js e ficam.
const VERSION = 'tatame-pwa-12';   // 3: check-in (casa) e telas do CRM; 4 a 8: CRM-04 a CRM-08; 9: integração Check-in + CRM (integracao-final); 10: estoque e graduação (crm-02-nucleo) e, à parte, mural de avisos (avisos-mural); 11: integracao-final-2 com Estoque e Graduação; 12: integracao-final-2 com o mural de avisos
const SHELL = ['/', '/app.css', '/app.js', '/charts.js', '/agenda.css', '/agenda.js', '/checkin.css', '/checkin.js', '/crm.css', '/crm.js', '/estoque.css', '/estoque.js', '/graduacao.css', '/graduacao.js', '/avisos.css', '/avisos.js', '/pwa.css', '/pwa.js', '/offline.html', '/manifest.webmanifest',
  '/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('tatame-pwa-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// A página pede para ativar a versão nova (botão "Atualizar").
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // fontes do Google etc.: o navegador cuida
  if (url.pathname.startsWith('/api/')) return;            // regra 1
  if (url.pathname === '/sw.js') return;
  // Portal do Aluno: tem service worker próprio (/aluno/sw.js). Mesmo antes de ele ser registrado neste aparelho,
  // este aqui não toca no portal (nem offline da equipe, nem cache).
  if (url.pathname === '/aluno' || url.pathname.startsWith('/aluno/')) return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(async () => (await caches.match('/offline.html')) || Response.error()));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || Response.error()));
});
