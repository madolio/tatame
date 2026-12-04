/* Tatame — Ponte nativa Capacitor (Android e iOS).
   No navegador web: API_BASE_URL fica vazio ("") e nada muda.
   No app nativo (Capacitor.isNativePlatform()): aponta chamadas /api/* para https://tatame.madolio.com.br
   (configurável via localStorage 'tatame_api_base' para homolog/local), mantém sessão com credenciais +
   fallback por header x-tatame-token e configura StatusBar, SplashScreen e botão Voltar físico do Android. */
'use strict';
(function () {
  const cap = window.Capacitor;
  const isNative = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const defaultBase = isNative ? 'https://tatame.madolio.com.br' : '';
  const customBase = isNative ? (localStorage.getItem('tatame_api_base') || '').replace(/\/+$/, '') : '';
  const API_BASE_URL = customBase || defaultBase;

  window.TATAME_IS_NATIVE = isNative;
  window.TATAME_API_BASE = API_BASE_URL;

  if (!isNative || !API_BASE_URL) return;

  const portalPage = /^\/aluno(?:\/|$)/.test(location.pathname);
  const TOKEN_KEY = portalPage ? 'tatame_portal_token' : 'tatame_staff_token';
  const origFetch = window.fetch.bind(window);

  window.fetch = async function (input, init) {
    let urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    if (urlStr.startsWith('/api/')) {
      const target = API_BASE_URL + urlStr;
      const nextInit = Object.assign({}, init || {}, { credentials: 'include' });
      const headers = new Headers(nextInit.headers || (input instanceof Request ? input.headers : undefined));
      const tok = localStorage.getItem(TOKEN_KEY);
      const portalApi = /^\/api\/portal\/(?!accounts\/|links\/)/.test(urlStr);
      const sameSession = portalApi === portalPage;
      if (tok && sameSession && !headers.has('x-tatame-token')) headers.set('x-tatame-token', tok);
      nextInit.headers = headers;
      const res = await origFetch(target, nextInit);
      const newTok = res.headers.get('x-tatame-token');
      if (newTok && (sameSession || urlStr === '/api/invites/public/consume')) localStorage.setItem(TOKEN_KEY, newTok);
      if (sameSession && /\/logout(?:-all)?$/.test(urlStr) && (res.ok || res.status === 401)) localStorage.removeItem(TOKEN_KEY);
      return res;
    }
    return origFetch(input, init);
  };

  // StatusBar dark (#09090b) e SplashScreen
  const plugins = cap.Plugins || {};
  if (plugins.StatusBar) {
    plugins.StatusBar.setStyle({ style: 'DARK' }).catch(() => {});
    plugins.StatusBar.setBackgroundColor({ color: '#09090b' }).catch(() => {});
  }
  if (plugins.SplashScreen) {
    plugins.SplashScreen.hide().catch(() => {});
  }

  // Botão físico "Voltar" do Android: navega no histórico em vez de fechar o app na primeira tela interna
  if (plugins.App && typeof plugins.App.addListener === 'function') {
    plugins.App.addListener('backButton', ({ canGoBack }) => {
      const hasHash = location.hash && location.hash !== '#' && location.hash !== '#painel' && location.hash !== '#/inicio';
      if (canGoBack || hasHash) {
        window.history.back();
      } else if (typeof plugins.App.exitApp === 'function') {
        plugins.App.exitApp();
      }
    });
  }
})();
