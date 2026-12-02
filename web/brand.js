'use strict';
/* =========================================================================
   TATAME — Configuração Central de Marca (Nome, Logo e Tokens de Assets)
   -------------------------------------------------------------------------
   Para trocar o nome ou a logo do app no futuro, altere apenas este arquivo
   e substitua os arquivos de imagem nos caminhos abaixo:
     - PWA Ícone 192x192 (PNG):         /icons/icon-192.png
     - PWA Ícone 512x512 (PNG):         /icons/icon-512.png
     - iOS Apple Touch 180x180 (PNG):   /icons/apple-touch-icon.png
     - Favicon / Vetor (SVG):           /icon.svg
     - Capacitor Android/iOS Splash:    2732x2732 PNG (área segura central 1024x1024)
     - Logo horizontal / emblema:       PNG/SVG transparente, altura recomendada 64–128px
   ========================================================================= */
(function () {
  window.TATAME_BRAND = Object.freeze({
    name: 'Tatame',
    shortName: 'Tatame',
    tagline: 'Gestão inteligente para quem vive a arte suave.',
    markText: 'T',
    logoUrl: '/icons/logo-mark.png',
    fullLogoUrl: '/icons/logo-full.png',
    freePlanMaxStudents: 40,
    assets: {
      iconSvg: '/icon.svg',
      icon192: '/icons/icon-192.png',
      icon512: '/icons/icon-512.png',
      appleTouch: '/icons/apple-touch-icon.png',
      splash: '/icons/splash-1024.png'
    }
  });

  // Helper reutilizável para renderizar o selo da marca (emblema pantera + jacaré)
  window.brandMarkHtml = function () {
    const b = window.TATAME_BRAND;
    if (b.logoUrl) {
      return `<img src="${b.logoUrl}" alt="${b.name}" style="width:100%;height:100%;object-fit:contain;border-radius:inherit;display:block;padding:2px">`;
    }
    return b.markText;
  };

  window.brandFullHtml = function (maxH = 220) {
    const b = window.TATAME_BRAND;
    return `<img src="${b.fullLogoUrl}" alt="${b.name} — ${b.tagline}" style="max-height:${maxH}px;width:auto;max-width:86%;object-fit:contain;display:block;margin:0 auto;filter:drop-shadow(0 12px 32px rgba(229,56,59,.28))">`;
  };

  // Modal não destrutivo de upgrade do Plano Gratuito (41º aluno ou recurso pago)
  window.showFreeUpgradeModal = function ({ title, reason, feature } = {}) {
    const old = document.getElementById('free-upgrade-modal');
    if (old) old.remove();
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ttl = title || 'Limite do Plano Gratuito atingido';
    const msg = reason || `O Plano Gratuito inclui até ${window.TATAME_BRAND.freePlanMaxStudents} alunos ativos e chamada. Evolua para um plano completo para continuar crescendo sem limites.`;
    const featHtml = feature ? `<div style="padding:10px 12px;border-radius:10px;background:var(--accent-soft,rgba(229,56,59,.14));border:1px solid var(--accent-line,rgba(229,56,59,.38));font-size:13px;margin:12px 0"><b>Recurso selecionado:</b> ${esc(feature)}</div>` : '';
    const bg = document.createElement('div');
    bg.id = 'free-upgrade-modal';
    bg.setAttribute('role', 'dialog');
    bg.setAttribute('aria-modal', 'true');
    bg.style.cssText = 'position:fixed;inset:0;z-index:120;background:rgba(0,0,0,.72);backdrop-filter:blur(4px);display:grid;place-items:center;padding:20px';
    bg.innerHTML = `<div style="width:100%;max-width:400px;border-radius:16px;background:var(--surface,#121216);border:1px solid var(--border,rgba(255,255,255,.12));padding:22px;box-shadow:0 24px 60px rgba(0,0,0,.55)">
      <div style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;font-size:11.5px;font-weight:700;background:var(--accent-soft,rgba(229,56,59,.14));color:var(--accent-fg,#FF6B6E);margin-bottom:12px">🔒 Plano Completo</div>
      <h2 style="margin:0 0 8px;font-size:19px;font-family:var(--title,'Archivo',sans-serif)">${esc(ttl)}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:var(--muted,#94A3B8)">${esc(msg)}</p>
      ${featHtml}
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:16px">
        <a href="#assinatura" id="fum-go" class="btn primary block" style="text-align:center;text-decoration:none">Ver planos e desbloquear</a>
        <button type="button" id="fum-close" class="btn ghost block">Agora não</button>
      </div>
    </div>`;
    const close = () => bg.remove();
    bg.addEventListener('click', e => { if (e.target === bg) close(); });
    bg.querySelector('#fum-close').onclick = close;
    bg.querySelector('#fum-go').onclick = close;
    document.body.appendChild(bg);
  };
})();
