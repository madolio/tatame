// Service worker do Tatame (PWA, entrega 1).
// Regras:
//  1. /api/ NUNCA passa pelo cache: dados de alunos, sessão e cookies ficam só entre o navegador e o servidor.
//     Sair da conta não deixa nada pessoal guardado no aparelho.
//  2. Arquivos do app (HTML, CSS, JS, ícones): rede primeiro, cache como reserva. Depois de um deploy o aparelho
//     recebe a versão nova na próxima abertura; o cache só é usado sem conexão.
//  3. Sem conexão, uma navegação cai em /offline.html (o app depende da API para mostrar dados), guardada sem redirecionamento.
// Mudou a lista de arquivos ou a lógica? Suba VERSION: os caches antigos DA EQUIPE (tatame-pwa-*) são apagados na ativação;
// os do portal (tatame-aluno-*) são do /aluno/sw.js e ficam.
const VERSION = 'tatame-pwa-59';   // 59: junção da main (Pix só como simulação com TATAME_PIX_SANDBOX=1, sem chave fixa; tela do Plano Gratuito) com vínculos de academia e plano gratuito no banco. 58: Pix do Portal com demo isolada, marcada e atualizada; preserva Plano Gratuito e vínculos. 57: Sessões e vínculos de academia. 56: Plano Gratuito e upgrade. 55: centralização exata da logo na Splash/Hero e ícones launcher #0A0A0B para iOS/Android. 54: logo inteira sem recorte (Hero, Splash, ícones, favicon e LP /lp). 53: ícones PNG 100% transparentes sem caixa/borda. 52: nova logo oficial (pantera + jacaré) em brand.js, Splash, Hero e ícones PWA/Capacitor. 51: brand.js centralizado, modal de upgrade Free (41º aluno) e chamada 1 mão no mobile. 50: heatmap Horários mais cheios segue --accent-rgb. 49: Onboarding mobile 60fps (Hero + 4 perguntas + Tela Aha!). 48: Full Experience v2 (Carteirinha/Progresso/Diário do Aluno, Notas com Lembrete/Filtro e Super-Admin Trial Customizado + Auditoria). 47: Perfil do Aluno (presets/graduação/meta), Personalização (visibilidade expandida/notas categorizadas) e Alertas Super-Admin. 46: cor personalizada aplicada em todos os módulos (--tk-red* e --accent-rgb). 45: UI refinada de Personalização (cards, switches, ícones visuais e pré-visualização ao vivo). 44: logo da academia, tema completo (--accent-2/hover/fg/soft/line) e menu Personalização. 43: personalização de usuário (/personalizacao.js no pré-cache). 42: tipografia separada (Inclusive Sans + Archivo no Admin/Apps; Cy Grotesk + Saqtah na LP). 41: ponte nativa Capacitor (/native.js no pré-cache). 40: Cy Grotesk Grand Dark (700-800, cy-grotesk-grand-dark.otf) nos títulos e destaques. 39: Fase 3 Monetização (Pix no Portal + Assinatura SaaS com histórico e sandbox). 38: atalhos de WhatsApp (whatsapp.js), link da Aula Experimental, termo e PAR-Q na Ficha 360° e em Ajustes. 37: Landing Page (/site), páginas legais (/privacidade, /termos, /suporte), Onboarding de 5 min na Home Executiva e Painel Super-Admin (/superadmin). 36: fontes do próprio app (Cy Grotesk Grand Light nos títulos, Plus Jakarta Sans no texto; sem Google Fonts, no pré-cache e offline), Home Executiva com carregamento progressivo, ajustes de layout (Comunicação, títulos de seção, Portal). 35: Home Executiva do administrador (executiva.js/css): KPIs do negócio, ações gerenciais e receita; Hoje no Tatame compacto com atalho do Financeiro. 34: entrada (acesso.js): o caminho "Já tenho um convite" fala do link de 72h, não mais de código. 33: convite só por link de 72h (acesso.js com as telas do link; ficha › Portal pela Gestão de Convites), alerta de pendência financeira no check-in e na chamada, recibo de menor no nome do responsável. 32: Convites não oferecem Reemitir para convite já utilizado (convites.js). 31: release de produção — Família (Sprint 4), Gestão Inteligente (Sprint 5: Radar, CRM->Convites, Estoque rápido, Comunicação) e SaaS multi-academia com Plano e Assinatura (assinatura.js/css); 30: revisão global de ícones e seletores CSS (acesso, inteligencia, app, comando, ui-kit, checkin); 29: ui-kit.css elevado ao padrão saas-ui-skills e integração final do design reform; 28: reformulação visual (tokens do Design System, cabeçalho e abas no celular, estado vazio, [hidden]); 27: integração do Diário Pedagógico e Radar (diario_prof.js/css) com o Modo Aula e a navegação. 26: Professor: Minhas aulas hoje e Modo Aula (modoaula.js/css); Diário Pedagógico e Radar de Evolução por Turma (diario_prof.js/css). js/css). 25: integração da Gestão de Convites (convites.js, ui-kit.css) com o centro de comando e a Ficha 360°. 24: centro de comando do Painel e Ficha 360° do aluno (comando.js/css); Gestão de Convites e Recuperação 72h + UI Kit Admin (ui-kit.css, convites.css, convites.js). js/css). 23: login com o selo T (acesso.js único, sem o login antigo no app.js) e interruptor das mensalidades no Portal (financeiro.js); 22: homologação integrada (tokens visuais unificados em Comunicação/Inteligência/Eventos/Turmas/Financeiro/Acesso, ícone send e navegação Inteligência); 21: reconstrução visual Tatame (preto, vermelho e Plus Jakarta Sans; app.css, ícones e navegação com Check-in e Mais); 20: Financeiro (financeiro.css e financeiro.js); 19: integração: Dashboard e Inteligência (inteligencia.css e inteligencia.js) + Comunicação e Automações (comunicacao.css e comunicacao.js); 17: módulo de Eventos e Campeonatos (eventos.css e eventos.js); 16: módulo de Gestão de Turmas e Matrículas (turmas.css e turmas.js); 15: tela offline guardada sem redirecionamento (o Pages responde 308 a /offline.html); 14: atualização garantida (sw.js sem cache, demais arquivos revalidados, updateViaCache 'none'); 13: redesign da experiência de acesso e primeiro acesso (acesso.css e acesso.js)
const SHELL = ['/', '/brand.js', '/native.js', '/app.css', '/acesso.css', '/app.js', '/whatsapp.js', '/acesso.js', '/charts.js', '/agenda.css', '/agenda.js', '/checkin.css', '/checkin.js', '/crm.css', '/crm.js', '/estoque.css', '/estoque.js', '/graduacao.css', '/graduacao.js', '/avisos.css', '/avisos.js', '/turmas.css', '/turmas.js', '/eventos.css', '/eventos.js', '/inteligencia.css', '/inteligencia.js', '/pwa.css', '/pwa.js', '/offline.html', '/manifest.webmanifest', '/comunicacao.css', '/comunicacao.js', '/financeiro.css', '/financeiro.js', '/comando.css', '/comando.js', '/executiva.css', '/executiva.js', '/fonts/fonts.css', '/fonts/cy-grotesk-grand-dark.otf', '/fonts/archivo-latin.woff2', '/fonts/plus-jakarta-sans-latin.woff2', '/fonts/plus-jakarta-sans-latin-ext.woff2', '/modoaula.css', '/modoaula.js', '/ui-kit.css', '/convites.css', '/convites.js', '/diario_prof.css', '/diario_prof.js', '/assinatura.css', '/assinatura.js', '/personalizacao.js',
  '/icon.svg', '/icons/logo-full.png', '/icons/logo-mark.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

// Tela offline. O Cloudflare Pages publica cada .html no endereço sem extensão e responde 308 a /offline.html
// (→ /offline). Uma resposta que chegou por redirecionamento não pode ser o documento de uma navegação: o navegador
// a recusa (net::ERR_FAILED) e a pessoa vê o erro do navegador no lugar da tela offline. Por isso a tela é buscada seguindo
// o redirecionamento, conferida (200 e HTML) e guardada como resposta nova, sem a marca de redirecionada, sempre sob o
// nome OFFLINE. Sem uma tela válida a instalação falha, e a versão anterior do service worker continua valendo.
const OFFLINE = '/offline.html';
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
  if (url.pathname.startsWith('/api/')) return;
  if (/^\/superadmin(?:\/|$)/.test(url.pathname)) return;            // regra 1
  if (url.pathname === '/sw.js') return;
  // Portal do Aluno: tem service worker próprio (/aluno/sw.js). Mesmo antes de ele ser registrado neste aparelho,
  // este aqui não toca no portal (nem offline da equipe, nem cache).
  if (url.pathname === '/aluno' || url.pathname.startsWith('/aluno/')) return;

  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(offlinePage));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }).catch(async () => (await caches.match(req, { ignoreSearch: true })) || Response.error()));
});
