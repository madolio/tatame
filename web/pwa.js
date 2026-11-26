// Experiência de aplicativo (PWA, entrega 1). Independente de app.js: não lê nem altera o estado do app.
//  - registra o service worker (web/sw.js);
//  - convite para instalar: botão nativo no Android/Chrome/Edge; instrução no iPhone (Safari não tem o evento);
//  - aviso de versão nova com botão "Atualizar";
//  - aviso de sem conexão;
//  - classes no <html>: is-standalone (aberto como app instalado), is-ios, is-offline.
// API para telas futuras (ex.: um item "Instalar app" em Ajustes): window.TatamePWA.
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
  root.classList.toggle('is-standalone', standalone());
  root.classList.toggle('is-ios', ios);
  mq.addEventListener?.('change', () => root.classList.toggle('is-standalone', standalone()));

  // ---------- preferências locais (só conveniência: falhar não quebra nada) ----------
  const KEY = 'tatame.pwa.install-dismissed';
  const DAYS = 30;
  const dismissed = () => { try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < DAYS * 864e5; } catch { return false; } };
  const dismiss = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* sem armazenamento */ } };

  // ---------- faixa de aviso (instalar / atualizar / offline) ----------
  const bars = {};
  function bar(id, html, actions = []) {
    hide(id);
    const el = document.createElement('div');
    el.className = `pwa-bar pwa-${id}`; el.setAttribute('role', 'status');
    el.innerHTML = `<div class="pwa-bar-text">${html}</div><div class="pwa-bar-actions"></div>`;
    for (const [label, cls, fn] of actions) {
      const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label;
      b.addEventListener('click', fn); el.lastChild.appendChild(b);
    }
    document.body.appendChild(el); bars[id] = el;
    requestAnimationFrame(() => el.classList.add('on'));
  }
  function hide(id) { const el = bars[id]; if (el) { el.remove(); delete bars[id]; } }
  // Só convida depois do login, com o app aberto há alguns segundos (não na tela de entrada).
  const inApp = () => !!document.querySelector('.shell');

  // ---------- instalação ----------
  let deferred = null;
  const listeners = new Set();
  const notify = () => listeners.forEach(f => { try { f(api.canInstall()); } catch { /* ignora */ } });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; notify(); scheduleInvite(); });
  window.addEventListener('appinstalled', () => { deferred = null; hide('install'); root.classList.add('is-standalone'); notify(); });

  async function install() {
    if (!deferred) return false;
    const ev = deferred; deferred = null; hide('install');
    ev.prompt();
    const { outcome } = await ev.userChoice.catch(() => ({ outcome: 'dismissed' }));
    if (outcome !== 'accepted') dismiss();
    notify();
    return outcome === 'accepted';
  }
  const ICON = '<img src="/icons/icon-192.png" alt="" width="36" height="36">';
  let inviteTimer = 0;
  function scheduleInvite(delay = 4000) {
    clearTimeout(inviteTimer);
    inviteTimer = setTimeout(() => {
      if (standalone() || dismissed()) return;
      if (!inApp()) return scheduleInvite(5000);
      if (deferred) {
        bar('install', `${ICON}<span><b>Instale o Tatame</b><small>Abra direto da tela inicial, em tela cheia.</small></span>`,
          [['Agora não', 'btn ghost sm', () => { dismiss(); hide('install'); }], ['Instalar', 'btn sm', install]]);
      } else if (ios && !standalone()) {
        bar('install', `${ICON}<span><b>Instale o Tatame no iPhone</b><small>No Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</small></span>`,
          [['Entendi', 'btn ghost sm', () => { dismiss(); hide('install'); }]]);
      }
    }, delay);
  }
  if (ios) scheduleInvite(6000);

  // ---------- conexão ----------
  function online() {
    const off = navigator.onLine === false;
    root.classList.toggle('is-offline', off);
    if (off) bar('offline', '<span><b>Sem conexão</b><small>O que você alterar agora não será salvo.</small></span>');
    else hide('offline');
  }
  window.addEventListener('online', online); window.addEventListener('offline', online);
  online();

  // ---------- service worker e atualização ----------
  let updating = false;
  const canSW = 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1');
  function offerUpdate(reg) {
    if (!reg.waiting || !navigator.serviceWorker.controller) return;   // primeira instalação: nada a atualizar
    bar('update', '<span><b>Nova versão do Tatame</b><small>Atualize para usar as últimas mudanças.</small></span>',
      [['Atualizar', 'btn sm', () => { hide('update'); updating = true; reg.waiting && reg.waiting.postMessage('skip-waiting'); }]]);
  }
  if (canSW) {
    // Recarrega UMA vez, e só quando o usuário pediu a atualização. A primeira instalação (clients.claim) também troca o
    // controlador; recarregar ali derrubaria quem está digitando no login na primeira visita.
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!updating || reloading) return; reloading = true; location.reload(); });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(reg => {
        offerUpdate(reg);
        reg.addEventListener('updatefound', () => {
          const w = reg.installing; if (!w) return;
          w.addEventListener('statechange', () => { if (w.state === 'installed') offerUpdate(reg); });
        });
        // App instalado fica aberto por horas: procura versão nova ao voltar para ele.
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
      }).catch(() => { /* sem service worker o app funciona igual, só sem instalação/offline */ });
    });
  }

  const api = {
    isStandalone: standalone,
    isIOS: () => ios,
    canInstall: () => !!deferred,
    install,
    onInstallChange: f => { listeners.add(f); return () => listeners.delete(f); }
  };
  window.TatamePWA = api;
})();
