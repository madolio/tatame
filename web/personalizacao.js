'use strict';
/* Tatame — Personalização do Professor/Admin (logo da academia, ícone, cor principal, visibilidade do Portal, pré-visualização ao vivo e notas privadas). */
(function () {
  const ICONS = [
    ['kimono', 'Kimono', '🥋'],
    ['belt', 'Faixa', '🎗️'],
    ['medal', 'Medalha', '🏅'],
    ['shield', 'Escudo', '🛡️'],
    ['fire', 'Fogo', '🔥'],
    ['star', 'Estrela', '⭐'],
    ['trophy', 'Troféu', '🏆'],
    ['fist', 'Tatame', '👊']
  ];
  const PRESETS = [
    ['#ef4444', 'Vermelho Tatame'],
    ['#dc2626', 'Rubi'],
    ['#f97316', 'Laranja'],
    ['#eab308', 'Ouro'],
    ['#22c55e', 'Esmeralda'],
    ['#06b6d4', 'Ciano'],
    ['#3b82f6', 'Azul'],
    ['#8b5cf6', 'Roxo'],
    ['#ec4899', 'Rosa']
  ];
  const VIS_ITEMS = [
    ['show_attendance', 'Frequência e presenças', 'Histórico de aulas assistidas, sequência semanal e taxa de presença.'],
    ['show_progress', 'Evolução e técnicas', 'Currículo de técnicas vistas em aula e nível de domínio.'],
    ['show_graduation', 'Graduação e faixas', 'Faixa atual, graus, critérios de graduação e histórico de promoções.'],
    ['show_journal', 'Diário de aulas', 'Resumo das aulas recentes e observações públicas da turma.'],
    ['show_events', 'Eventos e campeonatos', 'Calendário de seminários, exames de faixa e inscrições abertas.'],
    ['show_notices', 'Mural de avisos', 'Comunicados da academia, horários especiais e recados da equipe.'],
    ['show_finance', 'Mensalidades e recibos', 'Faturas em aberto, pagamento via Pix e histórico de recibos.']
  ];
  const NOTE_CATS = [
    ['geral', 'Geral'],
    ['tecnica', 'Técnica'],
    ['evolucao', 'Evolução'],
    ['atencao', 'Atenção']
  ];

  const CZ = { data: null, loaded: false, saving: false, noteSaving: false, studentId: '', studentQuery: '', noteFilter: 'all', noteCat: 'geral', noteRemind: false, draft: null, dirty: false };

  function ensureStyles() {
    if (document.getElementById('cz-styles')) return;
    const st = document.createElement('style');
    st.id = 'cz-styles';
    st.textContent = `
      .cz-grid{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:18px;align-items:start}
      @media(max-width:960px){.cz-grid{grid-template-columns:1fr}}
      .cz-stack{display:flex;flex-direction:column;gap:16px}
      .cz-card{padding:20px;border-radius:14px;background:var(--surface,#121216);border:1px solid var(--border,rgba(255,255,255,.08))}
      .cz-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px}
      .cz-head h2{margin:0;font-size:16px;font-weight:700;letter-spacing:-.01em}
      .cz-head p{margin:3px 0 0;font-size:12.5px;color:var(--muted,#9ca3af)}
      .cz-badge{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;font-size:11px;font-weight:600;background:var(--accent-soft);color:var(--accent-fg);border:1px solid var(--accent-line);white-space:nowrap}
      .cz-logo-row{display:flex;flex-wrap:wrap;align-items:center;gap:16px;padding:14px;border-radius:12px;background:var(--surface-2,rgba(255,255,255,.025));border:1px dashed var(--border,rgba(255,255,255,.12))}
      .cz-logo-box{width:68px;height:68px;border-radius:14px;border:1px solid var(--border);background:var(--accent);display:grid;place-items:center;overflow:hidden;flex:none;box-shadow:0 6px 18px rgba(0,0,0,.28)}
      .cz-logo-box img{width:100%;height:100%;object-fit:cover;display:block}
      .cz-logo-box span{font-weight:800;font-size:24px;color:#fff}
      .cz-logo-actions{display:flex;flex-direction:column;gap:6px;min-width:200px;flex:1}
      .cz-logo-btns{display:flex;flex-wrap:wrap;gap:8px}
      .cz-divider{height:1px;background:var(--border,rgba(255,255,255,.07));margin:18px 0}
      .cz-color-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
      .cz-color-pick{display:inline-flex;align-items:center;gap:8px;padding:5px 10px 5px 6px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2,rgba(255,255,255,.03))}
      .cz-color-pick input[type=color]{width:28px;height:28px;border:0;background:transparent;cursor:pointer;padding:0;border-radius:6px}
      .cz-color-pick input[type=text]{width:74px;background:transparent;border:0;color:var(--text,#f4f4f5);font-family:ui-monospace,monospace;font-size:12.5px;text-transform:uppercase;outline:none}
      .cz-swatches{display:flex;flex-wrap:wrap;gap:8px}
      .cz-swatch{width:28px;height:28px;border-radius:999px;border:2px solid transparent;cursor:pointer;transition:transform .12s ease,box-shadow .12s ease}
      .cz-swatch:hover{transform:scale(1.1)}
      .cz-swatch.on{border-color:#fff;box-shadow:0 0 0 2px var(--accent-line)}
      .cz-icons{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:10px}
      .cz-icon-card{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:12px 8px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2,rgba(255,255,255,.02));cursor:pointer;transition:border-color .15s,background .15s,transform .12s}
      .cz-icon-card:hover{border-color:var(--accent-line);transform:translateY(-1px)}
      .cz-icon-card.on{border-color:var(--accent-line);background:var(--accent-soft);box-shadow:inset 0 0 0 1px var(--accent-line)}
      .cz-icon-card .em{font-size:22px;line-height:1}
      .cz-icon-card .lb{font-size:12.5px;font-weight:600;color:var(--text,#f4f4f5)}
      .cz-vis-list{display:flex;flex-direction:column;gap:8px}
      .cz-vis-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 14px;border-radius:11px;border:1px solid var(--border);background:var(--surface-2,rgba(255,255,255,.02));cursor:pointer}
      .cz-vis-row:hover{border-color:rgba(255,255,255,.16)}
      .cz-vis-text b{display:block;font-size:13.5px;font-weight:600;color:var(--text,#f4f4f5)}
      .cz-vis-text small{display:block;margin-top:2px;font-size:12px;color:var(--muted,#9ca3af);line-height:1.35}
      .cz-switch{position:relative;width:42px;height:24px;flex:none}
      .cz-switch input{opacity:0;width:0;height:0;position:absolute}
      .cz-slider{position:absolute;inset:0;border-radius:999px;background:rgba(255,255,255,.14);transition:background .18s}
      .cz-slider::before{content:'';position:absolute;width:18px;height:18px;left:3px;top:3px;border-radius:50%;background:#fff;transition:transform .18s;box-shadow:0 1px 3px rgba(0,0,0,.35)}
      .cz-switch input:checked + .cz-slider{background:var(--accent)}
      .cz-switch input:checked + .cz-slider::before{transform:translateX(18px)}
      .cz-savebar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 18px;border-radius:12px;background:var(--surface,#121216);border:1px solid var(--border)}
      .cz-preview{position:sticky;top:18px}
      .cz-mock{border-radius:14px;border:1px solid var(--border);background:#0b0b0e;overflow:hidden}
      .cz-mock-top{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid rgba(255,255,255,.07);background:rgba(255,255,255,.02)}
      .cz-mock-mark{width:32px;height:32px;border-radius:8px;background:var(--accent);display:grid;place-items:center;color:#fff;font-weight:800;font-size:14px;overflow:hidden;flex:none}
      .cz-mock-mark img{width:100%;height:100%;object-fit:cover;display:block}
      .cz-mock-body{padding:14px;display:flex;flex-direction:column;gap:10px}
      .cz-mock-btn{display:inline-flex;align-items:center;justify-content:center;padding:8px 12px;border-radius:8px;background:var(--accent-2);color:#fff;font-size:12px;font-weight:600;width:100%}
      .cz-mock-pills{display:flex;flex-wrap:wrap;gap:6px}
      .cz-mock-pill{font-size:11px;padding:4px 8px;border-radius:999px;border:1px solid var(--accent-line);background:var(--accent-soft);color:var(--accent-fg)}
      .cz-mock-pill.off{border-color:rgba(255,255,255,.08);background:transparent;color:var(--muted,#6b7280);text-decoration:line-through}
    `;
    document.head.appendChild(st);
  }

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
      const dark = mixHex(col, [0, 0, 0], 0.16);
      const hover = mixHex(col, [0, 0, 0], 0.08);
      const fg = mixHex(col, [255, 255, 255], 0.28);
      const soft = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.14)`;
      const line = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},.42)`;
      const rgbStr = `${rgb[0]}, ${rgb[1]}, ${rgb[2]}`;
      root.setProperty('--accent', col);
      root.setProperty('--accent-2', dark);
      root.setProperty('--accent-hover', hover);
      root.setProperty('--accent-fg', fg);
      root.setProperty('--accent-soft', soft);
      root.setProperty('--accent-line', line);
      root.setProperty('--accent-rgb', rgbStr);
      root.setProperty('--red', col);
      // Tokens do ui-kit.css (Painel, Comando, Executiva, Assinatura, Convites, Financeiro, Inteligência)
      root.setProperty('--tk-red', col);
      root.setProperty('--tk-red-dark', dark);
      root.setProperty('--tk-red-hover', hover);
      root.setProperty('--tk-red-fg', fg);
      root.setProperty('--tk-red-soft', soft);
      root.setProperty('--tk-red-line', line);
      root.setProperty('--tk-ring', `0 0 0 2px #0A0A0B, 0 0 0 4px rgba(${rgbStr}, .65)`);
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

  function initDraft() {
    const d = CZ.data || { staff_icon: 'belt', theme: { accent_color: '#ef4444', logo_url: '' }, visibility: { show_attendance: true, show_progress: true, show_graduation: true, show_journal: true, show_events: true, show_notices: true, show_finance: true } };
    CZ.draft = {
      staff_icon: d.staff_icon || 'belt',
      theme: { accent_color: d.theme?.accent_color || '#ef4444', logo_url: d.theme?.logo_url || '' },
      visibility: {
        show_attendance: d.visibility?.show_attendance !== false,
        show_progress: d.visibility?.show_progress !== false,
        show_graduation: d.visibility?.show_graduation !== false,
        show_journal: d.visibility?.show_journal !== false,
        show_events: d.visibility?.show_events !== false,
        show_notices: d.visibility?.show_notices !== false,
        show_finance: d.visibility?.show_finance !== false
      }
    };
    CZ.dirty = false;
  }

  async function loadCustomization(force = false) {
    if (!S.me || onFreePlan()) return;
    if (CZ.loaded && !force) return;
    try {
      CZ.data = await api('GET', '/api/customization');
      CZ.loaded = true;
      initDraft();
      applyTheme(CZ.data.theme);
    } catch {}
  }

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
      ensureStyles();
      if (!CZ.loaded) {
        loadCustomization().then(() => { if (route()[0] === 'personalizacao') render(); });
        return { html: `<div class="top"><div><h1>Personalização</h1><div class="sub">Carregando preferências…</div></div></div>` };
      }
      if (!CZ.draft) initDraft();
      const dr = CZ.draft;
      const iconMeta = ICONS.find(([k]) => k === dr.staff_icon) || ICONS[1];
      const acadName = (S.settings && S.settings.academy_name) || 'Sua Academia';
      const studentsAll = (S.students || []).filter(s => s.status === 'ativo');
      const noteMeta = (CZ.data && CZ.data.note_meta) || {};
      const q = (CZ.studentQuery || '').trim().toLowerCase();
      const students = studentsAll.filter(s => {
        if (q && !String(s.name || '').toLowerCase().includes(q)) return false;
        const m = noteMeta[s.id];
        if (CZ.noteFilter === 'attention') return Boolean(m && (m.remind_next_class || m.category === 'atencao'));
        if (CZ.noteFilter === 'empty') return !String(s.notes || '').trim();
        return true;
      });
      const selStu = students.find(s => s.id === CZ.studentId) || students[0] || null;
      if (selStu && CZ.studentId !== selStu.id) {
        CZ.studentId = selStu.id;
        const m = noteMeta[selStu.id];
        CZ.noteCat = (m && m.category) || 'geral';
        CZ.noteRemind = Boolean(m && m.remind_next_class);
      }
      const rgbAccent = hexToRgb(dr.theme.accent_color) || [239, 68, 68];
      const lum = (0.299 * rgbAccent[0] + 0.587 * rgbAccent[1] + 0.114 * rgbAccent[2]) / 255;
      const btnTextCol = lum > 0.65 ? '#0a0a0b' : '#ffffff';

      const html = `
        <div class="top">
          <div>
            <h1>Personalização</h1>
            <div class="sub">Identidade visual da academia, ícone do professor, controle do Portal do Aluno e notas privadas</div>
          </div>
        </div>

        <div class="cz-grid">
          <div class="cz-stack">
            <form id="cz-form" class="cz-stack">
              <section class="cz-card">
                <div class="cz-head">
                  <div>
                    <h2>Identidade da academia</h2>
                    <p>Logo exibida no topo do app e cor principal aplicada em botões, destaques e navegação.</p>
                  </div>
                  <span class="cz-badge">App + Portal</span>
                </div>

                <div class="cz-logo-row">
                  <div class="cz-logo-box">
                    ${dr.theme.logo_url
                      ? `<img src="${esc(dr.theme.logo_url)}" alt="Logo da academia">`
                      : `<span>T</span>`}
                  </div>
                  <div class="cz-logo-actions">
                    <div class="cz-logo-btns">
                      <label class="btn ghost" style="cursor:pointer;margin:0">
                        ${dr.theme.logo_url ? 'Trocar logo' : 'Adicionar logo'}
                        <input type="file" id="cz-logo-file" accept="image/png,image/jpeg,image/webp" hidden>
                      </label>
                      ${dr.theme.logo_url ? `<button type="button" class="btn ghost" id="cz-logo-remove">Remover</button>` : ''}
                    </div>
                    <span class="muted xs">PNG, JPG ou WebP · recomendada quadrada (256×256 px).</span>
                  </div>
                </div>

                <div class="cz-divider"></div>

                <div class="cz-head" style="margin-bottom:10px">
                  <div>
                    <h2>Cor principal</h2>
                    <p>Escolha uma cor pronta ou informe o código HEX da sua marca.</p>
                  </div>
                </div>
                <div class="cz-color-row">
                  <div class="cz-color-pick">
                    <input type="color" id="cz-color-inp" name="accent_color" value="${esc(dr.theme.accent_color)}">
                    <input type="text" id="cz-color-hex" value="${esc(dr.theme.accent_color)}" maxlength="7" aria-label="Código HEX da cor">
                  </div>
                  <div class="cz-swatches">
                    ${PRESETS.map(([c, name]) => `<button type="button" class="cz-swatch${dr.theme.accent_color.toLowerCase() === c ? ' on' : ''}" data-cz-color="${c}" title="${name}" aria-label="${name}" style="background:${c}"></button>`).join('')}
                  </div>
                </div>
              </section>

              <section class="cz-card">
                <div class="cz-head">
                  <div>
                    <h2>Meu ícone no app</h2>
                    <p>Identifica seu perfil de professor/administrador nas interações da equipe.</p>
                  </div>
                  <span class="cz-badge">${iconMeta[2]} ${iconMeta[1]}</span>
                </div>
                <div class="cz-icons">
                  ${ICONS.map(([k, l, em]) => `<button type="button" class="cz-icon-card${dr.staff_icon === k ? ' on' : ''}" data-cz-icon="${k}" aria-pressed="${dr.staff_icon === k}">
                    <span class="em" aria-hidden="true">${em}</span>
                    <span class="lb">${l}</span>
                  </button>`).join('')}
                </div>
              </section>

              <section class="cz-card">
                <div class="cz-head">
                  <div>
                    <h2>O que mostrar no Portal do Aluno</h2>
                    <p>Ative ou oculte módulos visíveis para os alunos em <b>/aluno/</b>.</p>
                  </div>
                  <span class="cz-badge">Notas sempre privadas</span>
                </div>
                <div class="cz-vis-list">
                  ${VIS_ITEMS.map(([k, title, desc]) => `<label class="cz-vis-row">
                    <span class="cz-vis-text"><b>${title}</b><small>${desc}</small></span>
                    <span class="cz-switch">
                      <input type="checkbox" data-cz-vis="${k}"${dr.visibility[k] ? ' checked' : ''}>
                      <span class="cz-slider"></span>
                    </span>
                  </label>`).join('')}
                </div>
              </section>

              <div class="cz-savebar">
                <span class="muted xs">${CZ.dirty ? 'Você tem alterações não salvas.' : 'Todas as preferências estão sincronizadas.'}</span>
                <div style="display:flex;gap:8px">
                  ${CZ.dirty ? `<button type="button" class="btn ghost" id="cz-reset">Descartar</button>` : ''}
                  <button type="submit" class="btn primary" ${CZ.saving ? 'disabled' : ''}>${CZ.saving ? 'Salvando…' : 'Salvar personalização'}</button>
                </div>
              </div>
            </form>

            <section class="cz-card">
              <div class="cz-head">
                <div>
                  <h2>Notas privadas sobre alunos</h2>
                  <p>Anotações pedagógicas, técnicas ou restrições físicas — visíveis apenas para a equipe.</p>
                </div>
                <span class="cz-badge">Privado · Equipe</span>
              </div>
              ${studentsAll.length ? `
                <form id="cz-note-form">
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px">
                    ${[['all', `Todos (${studentsAll.length})`], ['attention', 'Atenção / Lembrete'], ['empty', 'Sem nota']].map(([k, l]) => `<button type="button" data-cz-nfilter="${k}" style="padding:5px 10px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid ${CZ.noteFilter === k ? 'var(--accent-line)' : 'var(--border)'};background:${CZ.noteFilter === k ? 'var(--accent-soft)' : 'transparent'};color:${CZ.noteFilter === k ? 'var(--accent-fg)' : 'var(--muted)'}">${l}</button>`).join('')}
                  </div>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px">
                    <label class="field"><span>Buscar aluno pelo nome</span>
                      <input class="input" id="cz-stu-search" type="search" value="${esc(CZ.studentQuery)}" placeholder="Filtrar por nome…">
                    </label>
                    <label class="field"><span>Aluno (${students.length})</span>
                      <select class="input" id="cz-stu-sel">${students.length ? students.map(s => {
                        const m = noteMeta[s.id];
                        const flag = m && (m.remind_next_class || m.category === 'atencao') ? ' 🔔' : '';
                        return `<option value="${esc(s.id)}"${selStu && s.id === selStu.id ? ' selected' : ''}>${esc(s.name)}${flag}</option>`;
                      }).join('') : '<option value="">Nenhum aluno encontrado</option>'}</select>
                    </label>
                  </div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:12px">
                    ${NOTE_CATS.map(([k, l]) => `<button type="button" data-cz-ncat="${k}" style="padding:5px 10px;border-radius:999px;font-size:12px;font-weight:600;cursor:pointer;border:1px solid ${CZ.noteCat === k ? 'var(--accent-line)' : 'var(--border)'};background:${CZ.noteCat === k ? 'var(--accent-soft)' : 'transparent'};color:${CZ.noteCat === k ? 'var(--accent-fg)' : 'var(--muted)'}">${l}</button>`).join('')}
                  </div>
                  <label class="field" style="margin-top:10px"><span>Observações privadas (${NOTE_CATS.find(([k]) => k === CZ.noteCat)?.[1] || 'Geral'})</span>
                    <textarea class="input" name="notes" rows="4" maxlength="2000" placeholder="Ex.: trabalhar passagem de guarda, cuidar do joelho esquerdo…">${esc(selStu?.notes || '')}</textarea>
                  </label>
                  <label style="display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;cursor:pointer">
                    <input type="checkbox" id="cz-note-remind"${CZ.noteRemind ? ' checked' : ''}>
                    <span>Sinalizar lembrete de acompanhamento para a próxima aula</span>
                  </label>
                  <div style="margin-top:12px;display:flex;justify-content:flex-end">
                    <button type="submit" class="btn primary" ${CZ.noteSaving || !selStu ? 'disabled' : ''}>${CZ.noteSaving ? 'Salvando…' : 'Salvar notas do aluno'}</button>
                  </div>
                </form>
              ` : '<p class="muted xs" style="margin:0">Nenhum aluno ativo cadastrado ainda. Assim que houver alunos ativos, você poderá registrar notas privadas aqui.</p>'}
            </section>
          </div>

          <aside class="cz-card cz-preview">
            <div class="cz-head" style="margin-bottom:12px">
              <div>
                <h2>Pré-visualização ao vivo</h2>
                <p>Operação, chamada e Portal do Aluno.</p>
              </div>
            </div>
            <div class="cz-mock">
              <div class="cz-mock-top">
                <div class="cz-mock-mark">${dr.theme.logo_url ? `<img src="${esc(dr.theme.logo_url)}" alt="Logo">` : 'T'}</div>
                <div style="min-width:0;flex:1">
                  <div style="font-size:13px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(acadName)}</div>
                  <div style="font-size:11px;color:#9ca3af">${iconMeta[2]} ${esc(S.me?.name || 'Professor')}</div>
                </div>
              </div>
              <div class="cz-mock-body">
                <div style="padding:9px 10px;border-radius:9px;border:1px solid var(--accent-line);background:var(--accent-soft);display:flex;justify-content:space-between;align-items:center">
                  <span style="font-size:11.5px;font-weight:600;color:#fff">${iconMeta[2]} Turma · Chamada</span>
                  <span style="font-size:10.5px;font-weight:700;color:var(--accent-fg)">Ao vivo</span>
                </div>
                <div class="cz-mock-btn" style="color:${btnTextCol}">Confirmar presença</div>
                <div style="font-size:11px;font-weight:600;color:#9ca3af;margin-top:2px">Módulos no Portal do Aluno</div>
                <div class="cz-mock-pills">
                  ${VIS_ITEMS.map(([k, title]) => `<span class="cz-mock-pill${dr.visibility[k] ? '' : ' off'}">${title.split(' ')[0]}</span>`).join('')}
                </div>
              </div>
            </div>
          </aside>
        </div>`;

      return {
        html,
        after(el) {
          const logoFile = el.querySelector('#cz-logo-file');
          if (logoFile) logoFile.onchange = async () => {
            const f = logoFile.files && logoFile.files[0];
            if (!f) return;
            try {
              dr.theme.logo_url = await resizeImageToDataUrl(f, 256);
              CZ.dirty = true;
              applyTheme(dr.theme);
              render();
            } catch (err) {
              if (typeof toast === 'function') toast(err.message || 'Erro ao carregar logo.', 'error');
            }
          };
          const logoRem = el.querySelector('#cz-logo-remove');
          if (logoRem) logoRem.onclick = () => {
            dr.theme.logo_url = '';
            CZ.dirty = true;
            applyTheme(dr.theme);
            render();
          };

          const setColor = col => {
            if (!/^#[0-9a-fA-F]{6}$/.test(col)) return;
            dr.theme.accent_color = col.toLowerCase();
            CZ.dirty = true;
            applyTheme(dr.theme);
            render();
          };
          const colorInp = el.querySelector('#cz-color-inp');
          if (colorInp) colorInp.oninput = () => {
            dr.theme.accent_color = colorInp.value.toLowerCase();
            CZ.dirty = true;
            const hexInp = el.querySelector('#cz-color-hex');
            if (hexInp) hexInp.value = dr.theme.accent_color;
            applyTheme(dr.theme);
          };
          const colorHex = el.querySelector('#cz-color-hex');
          if (colorHex) colorHex.onchange = () => {
            let v = colorHex.value.trim();
            if (v && !v.startsWith('#')) v = '#' + v;
            setColor(v);
          };
          el.querySelectorAll('[data-cz-color]').forEach(btn => {
            btn.onclick = () => setColor(btn.dataset.czColor);
          });

          el.querySelectorAll('[data-cz-icon]').forEach(btn => {
            btn.onclick = () => {
              dr.staff_icon = btn.dataset.czIcon;
              CZ.dirty = true;
              render();
            };
          });

          el.querySelectorAll('[data-cz-vis]').forEach(cb => {
            cb.onchange = () => {
              dr.visibility[cb.dataset.czVis] = cb.checked;
              CZ.dirty = true;
              render();
            };
          });

          const resetBtn = el.querySelector('#cz-reset');
          if (resetBtn) resetBtn.onclick = () => {
            initDraft();
            applyTheme(CZ.draft.theme);
            render();
          };

          const form = el.querySelector('#cz-form');
          if (form) form.onsubmit = async e => {
            e.preventDefault();
            CZ.saving = true; render();
            const payload = {
              staff_icon: dr.staff_icon,
              theme: { accent_color: dr.theme.accent_color, logo_url: dr.theme.logo_url },
              visibility: { ...dr.visibility }
            };
            try {
              CZ.data = await api('PUT', '/api/customization', payload);
              initDraft();
              applyTheme(CZ.data.theme);
              if (typeof toast === 'function') toast('Personalização salva!', 'success');
            } catch (err) {
              if (typeof toast === 'function') toast(err.message || 'Erro ao salvar.', 'error');
            } finally {
              CZ.saving = false; render();
            }
          };

          el.querySelectorAll('[data-cz-nfilter]').forEach(btn => {
            btn.onclick = () => { CZ.noteFilter = btn.dataset.czNfilter; render(); };
          });
          const sSearch = el.querySelector('#cz-stu-search');
          if (sSearch) sSearch.oninput = () => { CZ.studentQuery = sSearch.value; render(); };
          el.querySelectorAll('[data-cz-ncat]').forEach(btn => {
            btn.onclick = () => { CZ.noteCat = btn.dataset.czNcat; render(); };
          });
          const rCb = el.querySelector('#cz-note-remind');
          if (rCb) rCb.onchange = () => { CZ.noteRemind = rCb.checked; };
          const sel = el.querySelector('#cz-stu-sel');
          if (sel) sel.onchange = () => {
            CZ.studentId = sel.value;
            const m = noteMeta[sel.value];
            CZ.noteCat = (m && m.category) || 'geral';
            CZ.noteRemind = Boolean(m && m.remind_next_class);
            render();
          };
          const nForm = el.querySelector('#cz-note-form');
          if (nForm && selStu) nForm.onsubmit = async e => {
            e.preventDefault();
            CZ.noteSaving = true; render();
            const notes = nForm.elements.notes.value;
            try {
              const res = await api('PUT', `/api/students/${encodeURIComponent(selStu.id)}/notes`, { notes, category: CZ.noteCat, remind_next_class: CZ.noteRemind });
              selStu.notes = notes;
              if (CZ.data) {
                CZ.data.note_meta = CZ.data.note_meta || {};
                CZ.data.note_meta[selStu.id] = res.meta || { category: CZ.noteCat, remind_next_class: CZ.noteRemind };
              }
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
