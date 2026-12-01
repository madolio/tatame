'use strict';
/* Portal do Aluno: Meu Perfil (nome, presets rápidos de avatar, foto local, faixa/graduação, contato e meta de treino). */
(() => {
  const P = window.TatamePortal;
  if (!P) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PRESETS = [
    ['kimono', 'Kimono', '🥋'],
    ['belt', 'Faixa', '🎗️'],
    ['medal', 'Medalha', '🏅'],
    ['shield', 'Escudo', '🛡️'],
    ['fire', 'Fogo', '🔥'],
    ['star', 'Estrela', '⭐'],
    ['trophy', 'Troféu', '🏆'],
    ['fist', 'Tatame', '👊']
  ];
  const ST = { data: null, saving: false, msg: '', err: '' };

  function hexToRgb(hex) {
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex || '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
  }
  function applyTheme(theme) {
    const col = theme && theme.accent_color;
    const rgb = hexToRgb(col);
    if (!rgb) return;
    const r = document.documentElement.style;
    r.setProperty('--accent', col);
    r.setProperty('--accent-soft', `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.14)`);
    r.setProperty('--accent-line', `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.42)`);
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
    sub: () => 'Avatar, graduação, contato e meta de treino',
    async render(c) {
      const sid = encodeURIComponent(c.student.id);
      ST.data = await c.api('GET', `/api/portal/students/${sid}/profile`);
      if (!P.isCurrent(c, 'perfil')) return null;
      applyTheme(ST.data.theme);
      const stu = ST.data.student;
      const vis = ST.data.visibility || {};
      const ini = String(stu.name || 'A').trim().slice(0, 2).toUpperCase();
      const presetObj = PRESETS.find(([k]) => k === stu.avatar_preset);
      const grads = Array.isArray(stu.graduations) ? stu.graduations : [];

      return `<a class="link-btn ps-back" href="#/inicio">‹ Voltar ao Início</a>
        <section class="card" style="padding:20px;margin-top:12px">
          <div style="display:flex;align-items:center;gap:14px;margin-bottom:16px">
            ${stu.avatar_url
              ? `<img src="${esc(stu.avatar_url)}" alt="Foto de ${esc(stu.name)}" style="width:64px;height:64px;border-radius:999px;object-fit:cover;border:2px solid var(--accent,#ef4444)">`
              : `<div style="width:64px;height:64px;border-radius:999px;display:grid;place-items:center;background:var(--accent-soft,rgba(239,68,68,0.16));border:1px solid var(--accent-line,rgba(239,68,68,0.4));color:var(--accent,#fca5a5);font-weight:700;font-size:${presetObj ? '28px' : '20px'}">${presetObj ? presetObj[2] : esc(ini)}</div>`}
            <div>
              <strong>${esc(stu.name)}</strong>
              ${stu.belt && vis.show_graduation !== false
                ? `<div class="hint" style="margin-top:3px">Faixa <b>${esc(stu.belt)}</b>${stu.stripes ? ` · ${stu.stripes}º grau` : ''}</div>`
                : `<div class="hint" style="margin-top:2px">Seu avatar aparece apenas no seu Portal.</div>`}
            </div>
          </div>

          ${ST.msg ? `<div class="card" style="padding:10px 12px;margin-bottom:12px;border-color:#22c55e;color:#4ade80">${esc(ST.msg)}</div>` : ''}
          ${ST.err ? `<div class="card" style="padding:10px 12px;margin-bottom:12px;border-color:#ef4444;color:#fca5a5">${esc(ST.err)}</div>` : ''}

          <div style="margin-bottom:14px">
            <div class="hint" style="margin-bottom:8px;font-weight:600">Avatares rápidos</div>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${PRESETS.map(([k, l, em]) => `<button type="button" data-pf-preset="${k}" title="${l}" style="display:inline-flex;align-items:center;gap:6px;padding:6px 10px;border-radius:10px;border:1px solid ${stu.avatar_preset === k ? 'var(--accent-line,#ef4444)' : 'var(--border,rgba(255,255,255,.12))'};background:${stu.avatar_preset === k ? 'var(--accent-soft,rgba(239,68,68,.14))' : 'transparent'};color:inherit;cursor:pointer;font-size:13px"><span>${em}</span><span>${l}</span></button>`).join('')}
            </div>
          </div>

          <form id="pf-profile-form">
            <label class="field"><span>Nome completo</span>
              <input class="input" name="name" value="${esc(stu.name)}" minlength="2" maxlength="80" required>
            </label>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:12px">
              <label class="field"><span>Seu telefone / WhatsApp</span>
                <input class="input" name="phone" value="${esc(stu.phone || '')}" maxlength="30" placeholder="(11) 99999-9999">
              </label>
              <label class="field"><span>Responsável (opcional)</span>
                <input class="input" name="guardian_name" value="${esc(stu.guardian_name || '')}" maxlength="80" placeholder="Nome do responsável">
              </label>
              <label class="field"><span>Telefone do responsável</span>
                <input class="input" name="guardian_phone" value="${esc(stu.guardian_phone || '')}" maxlength="30" placeholder="(11) 99999-9999">
              </label>
            </div>
            <label class="field" style="margin-top:12px"><span>Meta de treino</span>
              <input class="input" name="training_goal" value="${esc(stu.training_goal || '')}" maxlength="240" placeholder="Ex.: Treinar 3x por semana e melhorar passagem de guarda">
            </label>
            <label class="field" style="margin-top:12px"><span>Ou enviar foto de perfil (PNG, JPEG ou WebP)</span>
              <input class="input" type="file" name="avatar" accept="image/png,image/jpeg,image/webp">
            </label>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:16px">
              <button type="submit" class="btn primary" ${ST.saving ? 'disabled' : ''}>${ST.saving ? 'Salvando…' : 'Salvar perfil'}</button>
              ${(stu.avatar_url || stu.avatar_preset) ? `<button type="button" class="btn ghost" id="pf-rm-avatar">Remover avatar</button>` : ''}
            </div>
          </form>
        </section>

        ${vis.show_graduation !== false && grads.length ? `
        <section class="card" style="padding:20px;margin-top:12px">
          <h3 style="margin:0 0 10px;font-size:15px">Histórico de graduação</h3>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${grads.map(g => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-radius:8px;border:1px solid var(--border,rgba(255,255,255,.08))">
              <span>Faixa <b>${esc(g.to_belt || '—')}</b>${g.to_stripes ? ` · ${g.to_stripes}º grau` : ''}</span>
              <span class="hint">${esc(String(g.promoted_at || '').slice(0, 10))}</span>
            </div>`).join('')}
          </div>
        </section>` : ''}`;
    },
    after(c, el) {
      const sid = encodeURIComponent(c.student.id);
      el.querySelectorAll('[data-pf-preset]').forEach(btn => {
        btn.onclick = async () => {
          ST.saving = true; ST.msg = ''; ST.err = '';
          try {
            await c.api('PUT', `/api/portal/students/${sid}/profile`, { avatar_preset: btn.dataset.pfPreset });
            ST.msg = 'Avatar atualizado!';
          } catch (err) {
            ST.err = err.message || 'Erro ao atualizar avatar.';
          } finally {
            ST.saving = false;
            window.dispatchEvent(new HashChangeEvent('hashchange'));
          }
        };
      });
      const form = el.querySelector('#pf-profile-form');
      if (form) form.onsubmit = async e => {
        e.preventDefault();
        ST.saving = true; ST.msg = ''; ST.err = '';
        try {
          const payload = {
            name: form.elements.name.value.trim(),
            phone: form.elements.phone.value.trim(),
            guardian_name: form.elements.guardian_name.value.trim(),
            guardian_phone: form.elements.guardian_phone.value.trim(),
            training_goal: form.elements.training_goal.value.trim()
          };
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
          await c.api('PUT', `/api/portal/students/${sid}/profile`, { avatar_url: '', avatar_preset: '' });
          ST.msg = 'Avatar removido.';
        } catch (err) {
          ST.err = err.message || 'Erro ao remover avatar.';
        } finally {
          ST.saving = false;
          window.dispatchEvent(new HashChangeEvent('hashchange'));
        }
      };
    }
  }, 'inicio');
})();
