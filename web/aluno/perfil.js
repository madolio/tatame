'use strict';
/* Portal do Aluno: Meu Perfil (alterar nome + foto de perfil com redimensionamento local). */
(() => {
  const P = window.TatamePortal;
  if (!P) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ST = { data: null, saving: false, msg: '', err: '' };

  function applyTheme(theme) {
    if (theme && /^#[0-9a-fA-F]{6}$/.test(theme.accent_color || '')) {
      document.documentElement.style.setProperty('--accent', theme.accent_color);
    }
  }

  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const reader = new FileReader();
      reader.onload = () => { img.src = reader.result; };
      reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        const min = Math.min(img.width, img.height);
        const sx = (img.width - min) / 2, sy = (img.height - min) / 2;
        ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => reject(new Error('Formato de imagem inválido.'));
      reader.readAsDataURL(file);
    });
  }

  P.addPage('perfil', {
    label: 'Perfil',
    title: () => 'Meu perfil',
    sub: () => 'Atualize seu nome e foto de perfil',
    async render(c) {
      const sid = encodeURIComponent(c.student.id);
      ST.data = await c.api('GET', `/api/portal/students/${sid}/profile`);
      if (!P.isCurrent(c, 'perfil')) return null;
      applyTheme(ST.data.theme);
      const stu = ST.data.student;
      const ini = String(stu.name || 'A').trim().slice(0, 2).toUpperCase();
      return `<a class="link-btn ps-back" href="#/inicio">‹ Voltar ao Início</a>
        <section class="card" style="padding:20px;margin-top:12px">
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px">
            ${stu.avatar_url
              ? `<img src="${esc(stu.avatar_url)}" alt="Foto de ${esc(stu.name)}" style="width:64px;height:64px;border-radius:999px;object-fit:cover;border:2px solid var(--accent,#ef4444)">`
              : `<div style="width:64px;height:64px;border-radius:999px;display:grid;place-items:center;background:rgba(239,68,68,0.16);color:#fca5a5;font-weight:700;font-size:20px">${esc(ini)}</div>`}
            <div>
              <strong>${esc(stu.name)}</strong>
              <div class="hint" style="margin-top:2px">Sua foto aparece apenas no seu Portal.</div>
            </div>
          </div>
          ${ST.msg ? `<div class="card" style="padding:10px 12px;margin-bottom:12px;border-color:#22c55e;color:#4ade80">${esc(ST.msg)}</div>` : ''}
          ${ST.err ? `<div class="card" style="padding:10px 12px;margin-bottom:12px;border-color:#ef4444;color:#fca5a5">${esc(ST.err)}</div>` : ''}
          <form id="pf-profile-form">
            <label class="field"><span>Nome completo</span>
              <input class="input" name="name" value="${esc(stu.name)}" minlength="2" maxlength="80" required>
            </label>
            <label class="field" style="margin-top:12px"><span>Foto de perfil (PNG, JPEG ou WebP)</span>
              <input class="input" type="file" name="avatar" accept="image/png,image/jpeg,image/webp">
            </label>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:16px">
              <button type="submit" class="btn primary" ${ST.saving ? 'disabled' : ''}>${ST.saving ? 'Salvando…' : 'Salvar perfil'}</button>
              ${stu.avatar_url ? `<button type="button" class="btn ghost" id="pf-rm-avatar">Remover foto</button>` : ''}
            </div>
          </form>
        </section>`;
    },
    after(c, el) {
      const sid = encodeURIComponent(c.student.id);
      const form = el.querySelector('#pf-profile-form');
      if (form) form.onsubmit = async e => {
        e.preventDefault();
        ST.saving = true; ST.msg = ''; ST.err = '';
        try {
          const payload = { name: form.elements.name.value.trim() };
          const file = form.elements.avatar?.files?.[0];
          if (file) payload.avatar_url = await resizeImage(file);
          const r = await c.api('PUT', `/api/portal/students/${sid}/profile`, payload);
          c.student.name = r.student.name;
          ST.msg = 'Perfil atualizado com sucesso!';
        } catch (err) {
          ST.err = err.message || 'Erro ao salvar perfil.';
        } finally {
          ST.saving = false;
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }
      };
      const rm = el.querySelector('#pf-rm-avatar');
      if (rm) rm.onclick = async () => {
        ST.saving = true; ST.msg = ''; ST.err = '';
        try {
          await c.api('PUT', `/api/portal/students/${sid}/profile`, { avatar_url: '' });
          ST.msg = 'Foto removida.';
        } catch (err) {
          ST.err = err.message || 'Erro ao remover foto.';
        } finally {
          ST.saving = false;
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }
      };
    }
  }, 'inicio');
})();
