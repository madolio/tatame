// Portal do Aluno como aplicativo (P9). Independente de portal.js: não lê sessão, cookie nem dado do aluno.
//  - registra /aluno/sw.js (escopo /aluno/, separado do app da equipe);
//  - convite de instalação: botão nativo (Android/Chrome/Edge) ou instrução no iPhone; só depois de entrar no portal,
//    nunca quando já instalado, e "Agora não" vale 30 dias;
//  - aviso de versão nova, que espera enquanto o aluno digita, enquanto um pedido está em andamento e enquanto não há
//    conexão (atualizar nessas horas perderia o que foi digitado ou a resposta do servidor);
//  - tela offline: "Tentar de novo" e a volta da conexão só recarregam quando o portal responde de verdade;
//  - faixa "Sem conexão" dentro do portal: só informa; nada é guardado nem reenviado (quem confirma é o servidor);
//  - abertura direta numa área (?abrir=checkin: atalhos do ícone e, no futuro, toque numa notificação). O pedido passa
//    pela tela de entrada e só vale se o próprio portal mostrar um link para a área: nenhuma tela paralela aqui.
// Guarda só a data em que o convite foi recusado (localStorage) e o nome da área pedida (sessionStorage); nada do aluno.
// API para telas futuras: window.TatameAluno (ver o fim do arquivo e docs/pwa-aluno-checkin.md).
(() => {
  'use strict';
  const root = document.documentElement;

  // Ambiente de PREVIEW (preview.tatame.com.br e o *.pages.dev do projeto tatame-preview): faixa fixa no topo para nunca
  // confundir com a produção. Decidido só pelo endereço (nenhuma variável, segredo ou chamada à API); em qualquer outro
  // endereço, inclusive a produção, nada acontece. A versão publicada vem de /preview-version.json, gerado no deploy do preview.
  if (/^(preview\.tatame\.com\.br|([0-9a-z-]+\.)?tatame-preview\.pages\.dev)$/i.test(location.hostname)) {
    root.classList.add('is-preview');
    const flag = document.createElement('div');
    flag.className = 'preview-flag'; flag.setAttribute('role', 'note'); flag.textContent = 'PREVIEW · dados fictícios';
    const put = () => { if (!document.querySelector('.preview-flag')) document.body.appendChild(flag); };
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
    fetch('/preview-version.json', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(v => {
      if (v && /^[0-9a-f]{7,40}$/.test(String(v.commit || ''))) flag.textContent = `PREVIEW · dados fictícios · ${String(v.commit).slice(0, 7)}`;
    }).catch(() => {});
  }
  const mq = window.matchMedia('(display-mode: standalone)');
  const standalone = () => mq.matches || window.navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosSafari = ios && !/crios|fxios|edgios|opios/i.test(navigator.userAgent);
  const sync = () => root.classList.toggle('pa-standalone', standalone());
  sync(); mq.addEventListener?.('change', sync);
  const offlinePage = document.body?.classList.contains('pa-offline-page') ?? false;
  // Área de check-in do portal (rota de portal.js, entregue pelo Chat 2). Aqui só se abre o link que o portal mostrar.
  const CHECKIN = 'checkin';

  // ---------- tela offline ----------
  // A volta é conferida pelo mesmo caminho que a recarga vai usar (GET de /aluno/ passando pelo service worker). O evento
  // "online" sozinho não basta: alguns aparelhos não o disparam, ou disparam antes de a rede funcionar. Tentativas
  // espaçadas (4 s, 8 s, 16 s… até 60 s): nunca um laço de recargas.
  if (offlinePage) {
    const status = t => { const s = document.getElementById('pa-off-status'); if (s) s.textContent = t; };
    const reachable = () => fetch('/aluno/?pa-probe=1', { cache: 'no-store', credentials: 'omit' }).then(r => r.ok).catch(() => false);
    let wait = 4000, timer = 0, trying = false;
    const attempt = async manual => {
      if (trying) return; trying = true; clearTimeout(timer);
      if (manual) status('Tentando conectar…');
      const ok = await reachable(); trying = false;
      if (ok) { status('Conexão de volta. Abrindo o portal…'); setTimeout(() => location.reload(), 400); return; }
      if (manual) status('Ainda sem conexão. Vamos tentar de novo sozinhos.');
      timer = setTimeout(() => attempt(false), wait); wait = Math.min(wait * 2, 60000);
    };
    document.getElementById('pa-retry')?.addEventListener('click', e => { e.preventDefault(); wait = 4000; attempt(true); });
    window.addEventListener('online', () => { wait = 4000; attempt(false); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') attempt(false); });
    timer = setTimeout(() => attempt(false), wait);
  }

  // ---------- preferência local (só a recusa do convite) ----------
  const KEY = 'tatame.aluno.install-dismissed', DAYS = 30;
  const dismissed = () => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < DAYS * 864e5; } catch { return false; } };
  const dismiss = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* sem armazenamento */ } };

  // ---------- cartões (instalar / atualizar) ----------
  const cards = {};
  function card(id, html, actions) {
    hide(id);
    const el = document.createElement('div');
    el.className = `pa-card pa-${id}`; el.setAttribute('role', 'dialog'); el.setAttribute('aria-live', 'polite'); el.setAttribute('aria-label', id === 'install' ? 'Instalar o app' : 'Atualização disponível');
    el.innerHTML = `<div class="pa-card-body">${html}</div><div class="pa-card-actions"></div>`;
    for (const [label, cls, fn] of actions) {
      const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
      b.addEventListener('click', fn); el.lastChild.appendChild(b);
    }
    document.body.appendChild(el); cards[id] = el;
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('on')));
    return el;
  }
  function hide(id) { const el = cards[id]; if (el) { el.remove(); delete cards[id]; } }
  // O aluno está dentro do portal (não na entrada nem na ativação).
  const inPortal = () => !!document.querySelector('#root .app');
  // O portal mostra um link para a área (menu ou botão de uma tela).
  const hasArea = a => !!document.querySelector(`#root .app a[href="#/${a}"]`);
  // Digitando: foco num campo ou formulário com algo preenchido. Atualizar agora apagaria o que foi digitado.
  const editing = () => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== 'pick') return true;
    return [...document.querySelectorAll('#root form input, #root form textarea')].some(i => i.type !== 'hidden' && i.value);
  };
  // Pedido em andamento: botão "Aguarde" do portal (.spin) ou tela marcada com aria-busy. Recarregar agora perderia a
  // resposta do servidor (o aluno não saberia se o pedido chegou).
  const busy = () => !!document.querySelector('#root .spin, #root [aria-busy="true"]');
  // Os cartões só aparecem fora da edição e de pedidos; reavaliado a cada interação e mudança de tela.
  // O aviso de versão nova também espera a conexão: a recarga sem internet cairia na tela offline.
  const syncVisibility = () => {
    const wait = editing() || busy();
    for (const [id, el] of Object.entries(cards)) el.classList.toggle('pa-wait', wait || (id === 'update' && !online));
  };
  ['focusin', 'focusout', 'input'].forEach(ev => document.addEventListener(ev, () => setTimeout(syncVisibility, 0)));

  // ---------- conexão dentro do portal ----------
  // Só informa. html.pa-net-off fica disponível para as telas desabilitarem botões que enviam dados.
  const netListeners = new Set();
  let online = navigator.onLine !== false, netTimer = 0;
  function netBar(state) {
    if (offlinePage || !document.body) return;
    let el = document.getElementById('pa-net');
    if (!el) {
      el = document.createElement('div'); el.id = 'pa-net'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    clearTimeout(netTimer);
    // Logo abaixo da barra do topo (que é fixa): não cobre a academia, o aluno nem a barra inferior.
    const top = document.querySelector('#root .topbar');
    el.style.top = top ? `${Math.round(top.getBoundingClientRect().bottom) + 8}px` : '';
    el.className = `pa-net ${state}`; el.textContent = state === 'off' ? 'Sem conexão. Nada é enviado.' : 'Conexão de volta.';
    requestAnimationFrame(() => el.classList.add('on'));
    if (state === 'back') netTimer = setTimeout(() => el.classList.remove('on'), 2500);
  }
  function setOnline(v) {
    if (v === online) return;
    online = v; root.classList.toggle('pa-net-off', !v); netBar(v ? 'back' : 'off'); syncVisibility();
    netListeners.forEach(f => { try { f(v); } catch { /* ignora */ } });
    if (v && pendingReg) offerUpdate(pendingReg);
  }
  if (!offlinePage) {
    window.addEventListener('offline', () => setOnline(false));
    window.addEventListener('online', () => setOnline(true));
    if (!online) { root.classList.add('pa-net-off'); netBar('off'); }
  }

  // ---------- abrir direto numa área (?abrir=checkin) ----------
  // O pedido é só o nome de uma área, guardado até o aluno estar dentro do portal (pode passar pela entrada). Só é
  // aplicado se o portal mostrar um link para ela; senão é descartado e o aluno fica onde o portal o pôs.
  const INTENT = 'tatame.aluno.abrir', INTENT_TTL = 10 * 60e3, INTENT_WAIT = 8000;
  const intent = {
    get: () => { try { return JSON.parse(sessionStorage.getItem(INTENT) || 'null'); } catch { return null; } },
    set: v => { try { if (v) sessionStorage.setItem(INTENT, JSON.stringify(v)); else sessionStorage.removeItem(INTENT); } catch { /* sem armazenamento */ } }
  };
  const validArea = a => typeof a === 'string' && /^[a-z]{2,24}$/.test(a);
  let intentSince = 0, intentTimer = 0;
  function applyIntent() {
    const it = intent.get();
    if (!it) return clearInterval(intentTimer);
    if (!validArea(it.area) || !(Date.now() - it.at < INTENT_TTL)) { intent.set(null); return clearInterval(intentTimer); }
    if (!inPortal()) { intentSince = 0; return; }                 // entrada ou ativação: espera o aluno entrar
    if (hasArea(it.area)) {
      intent.set(null); clearInterval(intentTimer);
      if (location.hash !== '#/' + it.area) location.hash = '#/' + it.area;
      return;
    }
    if (!intentSince) intentSince = Date.now();
    if (Date.now() - intentSince > INTENT_WAIT) { intent.set(null); clearInterval(intentTimer); }   // área inexistente
  }
  function openArea(area) {
    if (!validArea(area)) return false;
    intent.set({ area, at: Date.now() }); intentSince = 0;
    clearInterval(intentTimer); intentTimer = setInterval(applyIntent, 500); applyIntent();
    return true;
  }
  if (!offlinePage) {
    const q = new URLSearchParams(location.search), a = q.get('abrir');
    if (q.has('abrir') || q.has('pa-probe')) {
      q.delete('abrir'); q.delete('pa-probe');
      history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    }
    if (validArea(a)) openArea(a); else if (intent.get()) { intentTimer = setInterval(applyIntent, 500); }
    const mo = new MutationObserver(() => { applyIntent(); syncVisibility(); });
    const watch = () => { const r = document.getElementById('root'); if (r) mo.observe(r, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-busy'] }); applyIntent(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
  }

  // ---------- instalação ----------
  let deferred = null;
  const listeners = new Set();
  const notify = () => listeners.forEach(f => { try { f(api.canInstall()); } catch { /* ignora */ } });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; notify(); scheduleInvite(); });
  window.addEventListener('appinstalled', () => { deferred = null; hide('install'); root.classList.add('pa-standalone'); notify(); });

  async function install() {
    if (!deferred) return false;
    const ev = deferred; deferred = null; hide('install');
    ev.prompt();
    const { outcome } = await ev.userChoice.catch(() => ({ outcome: 'dismissed' }));
    if (outcome !== 'accepted') dismiss();
    notify();
    return outcome === 'accepted';
  }
  const ICON = '<img class="pa-card-icon" src="/aluno/icons/icon-192.png" alt="" width="48" height="48">';
  const SHARE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M12 8v8M8 12h8"/></svg>';
  // Com check-in no portal, o convite fala dele (é o motivo de abrir o app na academia).
  const pitch = () => hasArea(CHECKIN)
    ? 'Faça check-in na academia e veja agenda e progresso com um toque, em tela cheia.'
    : 'Abra sua agenda, presença e progresso com um toque, em tela cheia, como um app.';
  let inviteTimer = 0, updating = false;
  function scheduleInvite(delay = 3500) {
    clearTimeout(inviteTimer);
    inviteTimer = setTimeout(() => {
      if (offlinePage || standalone() || dismissed() || cards.install) return;
      if (!inPortal()) return scheduleInvite(4000);
      if (deferred) {
        card('install', `${ICON}<div><b>Tatame Aluno na tela inicial</b><p>${pitch()}</p></div>`,
          [['Agora não', 'btn ghost sm', () => { dismiss(); hide('install'); }], ['Instalar app', 'btn sm', install]]);
      } else if (iosSafari) {
        card('install', `${ICON}<div><b>Instale o Tatame Aluno</b><ol class="pa-steps">
            <li><span class="pa-step-ic">${SHARE}</span><span>Toque em <b>Compartilhar</b> na barra do Safari</span></li>
            <li><span class="pa-step-ic">${PLUS}</span><span>Escolha <b>Adicionar à Tela de Início</b></span></li></ol></div>`,
          [['Entendi', 'btn ghost sm', () => { dismiss(); hide('install'); }]]);
      }
      syncVisibility();
    }, delay);
  }
  // iPhone não tem o evento de instalação: o convite com instrução é agendado direto (só no Safari, que é quem instala).
  if (iosSafari && !offlinePage) scheduleInvite(5000);
  window.addEventListener('hashchange', () => { if (deferred || iosSafari) scheduleInvite(1500); });

  // ---------- service worker e atualização ----------
  const canSW = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  let pendingReg = null;
  function offerUpdate(reg) {
    if (offlinePage || !reg.waiting || !navigator.serviceWorker.controller || cards.update) return;
    // Sem conexão a recarga cairia na tela offline: o aviso espera a internet voltar.
    if (!online) { pendingReg = reg; return; }
    pendingReg = null;
    card('update', `${ICON}<div><b>Nova versão do Portal</b><p>Atualize para ver as últimas melhorias. Leva só um instante.</p></div>`,
      [['Atualizar', 'btn sm', () => {
        if (editing() || busy() || !online) return;     // segurança extra: o cartão já fica escondido nesses casos
        hide('update'); updating = true; reg.waiting && reg.waiting.postMessage('skip-waiting');
      }]]);
    syncVisibility();
  }
  if (canSW) {
    // Recarrega UMA vez, e só quando o aluno pediu a atualização. A primeira instalação (clients.claim) também troca o
    // controlador, mas não recarrega: sem laço e sem recarga surpresa. A sessão é um cookie do servidor e a rota fica no
    // endereço (#/…): a recarga volta para a mesma tela, ainda conectado.
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!updating || reloading) return; reloading = true; location.reload(); });
    const start = () => navigator.serviceWorker.register('/aluno/sw.js', { scope: '/aluno/', updateViaCache: 'none' }).then(reg => {
      offerUpdate(reg);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed') offerUpdate(reg); });
      });
      // App instalado fica aberto por dias: procura versão nova ao voltar para ele.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && online) reg.update().catch(() => {}); });
    }).catch(() => { /* sem service worker o portal funciona igual, só sem instalação/offline */ });
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
  }

  const api = {
    isStandalone: standalone,
    isIOS: () => ios,
    canInstall: () => !!deferred,
    install,
    onInstallChange: f => { listeners.add(f); return () => listeners.delete(f); },
    // Conexão: só informativo (não substitui a resposta do servidor). onNetworkChange(f) chama f(true|false).
    isOnline: () => online,
    onNetworkChange: f => { netListeners.add(f); return () => netListeners.delete(f); },
    // Abre uma área do portal assim que ela existir na tela (mesma regra de ?abrir=). Ex.: TatameAluno.openArea('checkin').
    openArea,
    CHECKIN
  };
  window.TatameAluno = api;
})();
