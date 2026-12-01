'use strict';
/* Tatame — Personalização do Professor/Admin (logo da academia, ícone, cor da academia, visibilidade do Portal e notas privadas de alunos). */
(function () {
  const ICONS = [
    ['kimono', 'Kimono'], ['belt', 'Faixa'], ['medal', 'Medalha'], ['shield', 'Escudo'],
    ['fire', 'Fogo'], ['star', 'Estrela'], ['trophy', 'Troféu'], ['fist', 'Tatame']
  ];
  const PRESETS = ['#ef4444', '#dc2626', '#f97316', '#eab308', '#22c55e', '#3b82f6', '#8b5cf6', '#ec4899'];
  const CZ = { data: null, loaded: false, saving: false, noteSaving: false, studentId: '', pendingLogo: null };

  function hexToRgb(hex) {
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex || '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
  }
  function mixHex(hex, target, amount) {
    const rgb = hexToRgb(hex);
    if (!rgb) return hex;
    const out = rgb.map((c, i) => Math.round(c + (target[i] - c) * amount));
    return '#' + out.map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
  }

  function applyTheme(theme) {
    if (!theme) return;
    const col = theme.accent_color || '';
    const rgb = hexToRgb(col);
    if (rgb) {
      const root = document.documentElement.style;
      root.setProperty('--accent', col);
      root.setProperty('--accent-2', mixHex(col, [0, 0, 0], 0.16));
      root.setProperty('--accent-hover', mixHex(col, [0, 0, 0], 0.08));
      root.setProperty('--accent-fg', mixHex(col, [255, 255, 255], 0.28));
      root.setProperty('--accent-soft', `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.14)`);
      root.setProperty('--accent-line', `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.42)`);
      root.setProperty('--red', col);
    }
    const logo = theme.logo_url || '';
    document.querySelectorAll('.side-brand .mark, .mob-brand .mark').forEach(el => {
      if (logo) {
        el.innerHTML = `<img src="${esc(logo)}" alt="Logo" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;display:block">`;
        el.style.padding = '0';
        el.style.overflow = 'hidden';
      } else {
        el.textContent = 'T';
        el.style.padding = '';
        el.style.overflow = '';
      }
    });
  }

  function resizeImageToDataUrl(file, maxSize = 256) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Falha ao ler a imagem.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
        img.onload = () => {
          const scale = Math.min(1, maxSize / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const mime = file.type === 'image/png' || file.type === 'image/webp' ? 'image/png' : 'image/jpeg';
          resolve(canvas.toDataURL(mime, 0.88));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function loadCustomization(force = false) {
    if (!S.me) return;
    if (CZ.loaded && !force) return;
    try {
      CZ.data = await api('GET', '/api/customization');
      CZ.loaded = true;
      CZ.pendingLogo = null;
      applyTheme(CZ.data.theme);
    } catch {}
  }

  // Aplica tema e logo assim que o app autentica
  const origStart = window.start;
  if (typeof origStart === 'function') {
    window.start = async function (...args) {
      const r = await origStart.apply(this, args);
      loadCustomization(true);
      return r;
    };
  }

  if (typeof VIEWS === 'object') {
    VIEWS.personalizacao = () => {
      if (!CZ.loaded) {
        loadCustomization().then(() => { if (route()[0] === 'personalizacao') render(); });
        return { html: `<div class="top"><div><h1>Personalização</h1><div class="sub">Carregando preferências…</div></div></div>` };
      }
      const d = CZ.data || { staff_icon: 'belt', theme: { accent_color: '#ef4444', logo_url: '' }, visibility: { show_attendance: true, show_progress: true, show_journal: true, show_events: true, show_notices: true } };
      const currentLogo = CZ.pendingLogo !== null ? CZ.pendingLogo : (d.theme?.logo_url || '');
      const students = (S.students || []).filter(s => s.status === 'ativo');
      const selStu = students.find(s => s.id === CZ.studentId) || students[0] || null;
      if (selStu && !CZ.studentId) CZ.studentId = selStu.id;

      const html = `
        <div class="top"><div><h1>Personalização</h1><div class="sub">Logo da academia, seu ícone, cor principal, visibilidade no Portal do Aluno e notas privadas</div></div></div>
        <form id="cz-form" class="card" style="padding:20px;margin-bottom:18px">
          <h2 style="margin:0 0 10px">Logo da academia</h2>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px;margin-bottom:20px">
            <div id="cz-logo-preview" style="width:64px;height:64px;border-radius:14px;border:1px solid var(--border);background:var(--surface-2);display:grid;place-items:center;overflow:hidden;flex:none">
              ${currentLogo
                ? `<img src="${esc(currentLogo)}" alt="Logo da academia" style="width:100%;height:100%;object-fit:cover;display:block">`
                : `<span style="font-weight:800;font-size:22px;color:var(--accent-fg)">T</span>`}
            </div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px">
              <label class="btn" style="cursor:pointer;margin:0">
                ${currentLogo ? 'Trocar logo' : 'Adicionar logo'}
                <input type="file" id="cz-logo-file" accept="image/png,image/jpeg,image/webp" hidden>
              </label>
              ${currentLogo ? `<button type="button" class="btn ghost" id="cz-logo-remove">Remover logo</button>` : ''}
              <span class="muted xs" style="width:100%">PNG, JPG ou WebP (ajustada automaticamente para o topo do app).</span>
            </div>
          </div>

          <h2 style="margin:0 0 12px">Meu ícone no app</h2>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:18px">
            ${ICONS.map(([k, l]) => `<label style="display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:9px;border:1px solid ${d.staff_icon === k ? 'var(--accent-line)' : 'var(--border)'};cursor:pointer;background:${d.staff_icon === k ? 'var(--accent-soft)' : 'transparent'}">
              <input type="radio" name="staff_icon" value="${k}"${d.staff_icon === k ? ' checked' : ''}><span>${l}</span>
            </label>`).join('')}
          </div>

          <h2 style="margin:0 0 10px">Cor principal da academia</h2>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:18px">
            <input type="color" name="accent_color" value="${esc(d.theme.accent_color || '#ef4444')}" style="width:44px;height:36px;border:0;background:transparent;cursor:pointer">
            ${PRESETS.map(c => `<button type="button" data-cz-color="${c}" aria-label="Cor ${c}" style="width:26px;height:26px;border-radius:999px;border:2px solid ${(d.theme.accent_color || '').toLowerCase() === c ? '#fff' : 'transparent'};background:${c};cursor:pointer"></button>`).join('')}
          </div>

          <h2 style="margin:0 0 8px">O que mostrar para os alunos no Portal</h2>
          <p class="muted xs" style="margin:0 0 12px">Notas privadas do professor nunca são exibidas aos alunos.</p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin-bottom:18px">
            ${[
              ['show_attendance', 'Frequência e presenças'],
              ['show_progress', 'Evolução e técnicas'],
              ['show_journal', 'Diário de aulas'],
              ['show_events', 'Eventos e campeonatos'],
              ['show_notices', 'Mural de avisos']
            ].map(([k, l]) => `<label style="display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;border:1px solid var(--border);cursor:pointer">
              <input type="checkbox" name="${k}"${d.visibility[k] !== false ? ' checked' : ''}><span>${l}</span>
            </label>`).join('')}
          </div>

          <button type="submit" class="btn primary" ${CZ.saving ? 'disabled' : ''}>${CZ.saving ? 'Salvando…' : 'Salvar personalização'}</button>
        </form>

        <section class="card" style="padding:20px">
          <h2 style="margin:0 0 6px">Notas privadas sobre alunos</h2>
          <p class="muted xs" style="margin:0 0 12px">Visíveis apenas para professores e administradores da academia.</p>
          ${students.length ? `
            <form id="cz-note-form">
              <label class="field"><span>Aluno</span>
                <select class="input" id="cz-stu-sel">${students.map(s => `<option value="${esc(s.id)}"${s.id === selStu.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
              </label>
              <label class="field" style="margin-top:10px"><span>Observações pedagógicas / técnicas (privadas)</span>
                <textarea class="input" name="notes" rows="4" placeholder="Ex.: trabalhar passagem de guarda, cuidar do joelho esquerdo…">${esc(selStu?.notes || '')}</textarea>
              </label>
              <div style="margin-top:12px"><button type="submit" class="btn primary" ${CZ.noteSaving ? 'disabled' : ''}>${CZ.noteSaving ? 'Salvando…' : 'Salvar notas do aluno'}</button></div>
            </form>
          ` : '<p class="muted">Nenhum aluno ativo cadastrado ainda.</p>'}
        </section>`;

      return {
        html,
        after(el) {
          const logoFile = el.querySelector('#cz-logo-file');
          if (logoFile) logoFile.onchange = async () => {
            const f = logoFile.files && logoFile.files[0];
            if (!f) return;
            try {
              CZ.pendingLogo = await resizeImageToDataUrl(f, 256);
              applyTheme({ ...(CZ.data?.theme || {}), logo_url: CZ.pendingLogo });
              render();
            } catch (err) {
              if (typeof toast === 'function') toast(err.message || 'Erro ao carregar logo.', 'error');
            }
          };
          const logoRem = el.querySelector('#cz-logo-remove');
          if (logoRem) logoRem.onclick = () => {
            CZ.pendingLogo = '';
            applyTheme({ ...(CZ.data?.theme || {}), logo_url: '' });
            render();
          };
          const colorInp = el.querySelector('input[name=accent_color]');
          if (colorInp) colorInp.oninput = () => applyTheme({ ...(CZ.data?.theme || {}), accent_color: colorInp.value, logo_url: currentLogo });
          el.querySelectorAll('[data-cz-color]').forEach(btn => {
            btn.onclick = () => {
              if (colorInp) colorInp.value = btn.dataset.czColor;
              applyTheme({ ...(CZ.data?.theme || {}), accent_color: btn.dataset.czColor, logo_url: currentLogo });
            };
          });
          const form = el.querySelector('#cz-form');
          if (form) form.onsubmit = async e => {
            e.preventDefault();
            CZ.saving = true; render();
            const fd = new FormData(form);
            const payload = {
              staff_icon: fd.get('staff_icon') || 'belt',
              theme: {
                accent_color: fd.get('accent_color') || '#ef4444',
                logo_url: CZ.pendingLogo !== null ? CZ.pendingLogo : (CZ.data?.theme?.logo_url || '')
              },
              visibility: {
                show_attendance: form.elements.show_attendance.checked,
                show_progress: form.elements.show_progress.checked,
                show_journal: form.elements.show_journal.checked,
                show_events: form.elements.show_events.checked,
                show_notices: form.elements.show_notices.checked
              }
            };
            try {
              CZ.data = await api('PUT', '/api/customization', payload);
              CZ.pendingLogo = null;
              applyTheme(CZ.data.theme);
              if (typeof toast === 'function') toast('Personalização salva!', 'success');
            } catch (err) {
              if (typeof toast === 'function') toast(err.message || 'Erro ao salvar.', 'error');
            } finally {
              CZ.saving = false; render();
            }
          };
          const sel = el.querySelector('#cz-stu-sel');
          if (sel) sel.onchange = () => { CZ.studentId = sel.value; render(); };
          const nForm = el.querySelector('#cz-note-form');
          if (nForm && selStu) nForm.onsubmit = async e => {
            e.preventDefault();
            CZ.noteSaving = true; render();
            const notes = nForm.elements.notes.value;
            try {
              await api('PUT', `/api/students/${encodeURIComponent(selStu.id)}/notes`, { notes });
              selStu.notes = notes;
              if (typeof toast === 'function') toast('Notas salvas (privadas à equipe)!', 'success');
            } catch (err) {
              if (typeof toast === 'function') toast(err.message || 'Erro ao salvar notas.', 'error');
            } finally {
              CZ.noteSaving = false; render();
            }
          };
        }
      };
    };
  }
})();
