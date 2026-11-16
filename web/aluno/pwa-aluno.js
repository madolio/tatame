// Portal do Aluno como aplicativo (P9). Independente de portal.js: não lê sessão, cookie nem dado do aluno.
//  - registra /aluno/sw.js (escopo /aluno/, separado do app da equipe);
//  - convite de instalação: botão nativo (Android/Chrome/Edge) ou instrução no iPhone; só depois de entrar no portal,
//    nunca quando já instalado, e "Agora não" vale 30 dias;
//  - aviso de versão nova, que espera enquanto o aluno digita num formulário;
//  - tela offline: "Tentar de novo" recarrega o endereço pedido, e a volta da conexão recarrega sozinha.
// Guarda só a data em que o convite foi recusado (localStorage); nada do aluno.
// API para telas futuras (ex.: item "Instalar o app" no Perfil): window.TatameAluno.
(() => {
  'use strict';
  const root = document.documentElement;
  const mq = window.matchMedia('(display-mode: standalone)');
  const standalone = () => mq.matches || window.navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const iosSafari = ios && !/crios|fxios|edgios|opios/i.test(navigator.userAgent);
  const sync = () => root.classList.toggle('pa-standalone', standalone());
  sync(); mq.addEventListener?.('change', sync);
  const offlinePage = document.body?.classList.contains('pa-offline-page') ?? false;

  // ---------- tela offline ----------
  if (offlinePage) {
    const retry = () => location.reload();
    document.getElementById('pa-retry')?.addEventListener('click', e => { e.preventDefault(); retry(); });
    window.addEventListener('online', () => { const s = document.getElementById('pa-off-status'); if (s) s.textContent = 'Conexão de volta. Abrindo o portal…'; setTimeout(retry, 600); });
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
  // Digitando: foco num campo ou formulário com algo preenchido. Atualizar agora apagaria o que foi digitado.
  const editing = () => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== 'pick') return true;
    return [...document.querySelectorAll('#root form input, #root form textarea')].some(i => i.type !== 'hidden' && i.value);
  };
  // Os cartões só aparecem fora da edição; um observador reavalia quando a tela muda.
  const syncVisibility = () => { const busy = editing(); for (const el of Object.values(cards)) el.classList.toggle('pa-wait', busy); };
  ['focusin', 'focusout', 'input'].forEach(ev => document.addEventListener(ev, () => setTimeout(syncVisibility, 0)));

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
  let inviteTimer = 0, updating = false;
  function scheduleInvite(delay = 3500) {
    clearTimeout(inviteTimer);
    inviteTimer = setTimeout(() => {
      if (offlinePage || standalone() || dismissed() || cards.install) return;
      if (!inPortal()) return scheduleInvite(4000);
      if (deferred) {
        card('install', `${ICON}<div><b>Tatame Aluno na tela inicial</b><p>Abra sua agenda, presença e progresso com um toque, em tela cheia, como um app.</p></div>`,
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
  function offerUpdate(reg) {
    if (offlinePage || !reg.waiting || !navigator.serviceWorker.controller || cards.update) return;
    card('update', `${ICON}<div><b>Nova versão do Portal</b><p>Atualize para ver as últimas melhorias. Leva só um instante.</p></div>`,
      [['Atualizar', 'btn sm', () => {
        if (editing()) return;                          // segurança extra: o cartão já fica escondido durante a edição
        hide('update'); updating = true; reg.waiting && reg.waiting.postMessage('skip-waiting');
      }]]);
    syncVisibility();
  }
  if (canSW) {
    // Recarrega UMA vez, e só quando o aluno pediu a atualização. A primeira instalação (clients.claim) também troca o
    // controlador, mas não recarrega: sem laço e sem recarga surpresa.
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!updating || reloading) return; reloading = true; location.reload(); });
    const start = () => navigator.serviceWorker.register('/aluno/sw.js', { scope: '/aluno/' }).then(reg => {
      offerUpdate(reg);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        w.addEventListener('statechange', () => { if (w.state === 'installed') offerUpdate(reg); });
      });
      // App instalado fica aberto por dias: procura versão nova ao voltar para ele.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => { /* sem service worker o portal funciona igual, só sem instalação/offline */ });
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
  }

  const api = {
    isStandalone: standalone,
    isIOS: () => ios,
    canInstall: () => !!deferred,
    install,
    onInstallChange: f => { listeners.add(f); return () => listeners.delete(f); }
  };
  window.TatameAluno = api;
})();
