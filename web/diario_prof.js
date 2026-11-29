/* =====================================================================
   TATAME — Sprint 2: Diário Pedagógico de Aula + Radar de Evolução por Turma
   Reaproveita integralmente o UI Kit (.tk-*) de web/ui-kit.css.
   Exporta window.TatameDiarioProf para integração direta na tela de Chamada.
   ===================================================================== */
'use strict';

(() => {
  const DP = {
    tab: 'diario',
    items: [],
    loaded: false,
    loading: false,
    err: '',
    filters: { class_id: '', from: '', to: '' },
    radarClassId: '',
    radarData: null,
    radarLoading: false,
    radarErr: ''
  };

  const READY_BADGE = {
    pronto: ['Pronto p/ avaliação', 'used'],
    acompanhar: ['Acompanhar', 'pending'],
    em_evolucao: ['Em evolução', 'expired']
  };

  function closeModal() {
    const m = $('#tk-dp-modal');
    if (m) m.remove();
  }

  function parseStudentNotes(guidanceText) {
    const map = {};
    const lines = String(guidanceText || '').split('\n');
    const general = [];
    for (const ln of lines) {
      const m = ln.match(/^\[Aluno:\s*(.+?)\]\s*(.*)$/);
      if (m) map[m[1].trim()] = m[2].trim();
      else general.push(ln);
    }
    return { general: general.join('\n').trim(), byStudent: map };
  }

  function composeGuidance(generalText, noteInputs) {
    const parts = [];
    const g = String(generalText || '').trim();
    if (g) parts.push(g);
    for (const { name, val } of noteInputs) {
      const v = String(val || '').trim();
      if (v) parts.push(`[Aluno: ${name}] ${v}`);
    }
    return parts.join('\n') || null;
  }

  async function loadJournal(force = false) {
    if (DP.loading) return;
    if (!force && DP.loaded) return;
    DP.loading = true;
    DP.err = '';
    try {
      const qs = new URLSearchParams();
      if (!isAdmin()) qs.set('mine', '1');
      if (DP.filters.class_id) qs.set('class_id', DP.filters.class_id);
      if (DP.filters.from) qs.set('from', DP.filters.from);
      if (DP.filters.to) qs.set('to', DP.filters.to);
      const d = await api('GET', '/api/journal' + (qs.toString() ? '?' + qs.toString() : ''));
      DP.items = d.items || [];
      if (!DP.filters.from && d.from) DP.filters.from = d.from;
      if (!DP.filters.to && d.to) DP.filters.to = d.to;
      DP.loaded = true;
    } catch (e) {
      DP.err = e.message || 'Não foi possível carregar o diário pedagógico.';
    } finally {
      DP.loading = false;
      if (route()[0] === 'diario-prof') render();
    }
  }

  async function loadRadar(classId) {
    if (!classId) { DP.radarData = null; return; }
    DP.radarClassId = classId;
    DP.radarLoading = true;
    DP.radarErr = '';
    if (route()[0] === 'diario-prof') render();
    try {
      DP.radarData = await api('GET', `/api/professor/classes/${encodeURIComponent(classId)}/radar`);
    } catch (e) {
      DP.radarErr = e.message || 'Não foi possível carregar o radar da turma.';
      DP.radarData = null;
    } finally {
      DP.radarLoading = false;
      if (route()[0] === 'diario-prof') render();
    }
  }

  async function openLessonDiaryModal({ lessonId, classId, title } = {}) {
    if (!lessonId) {
      toast('Selecione uma aula gravada para registrar o diário.', 'error');
      return;
    }
    closeModal();
    const wrap = document.createElement('div');
    wrap.className = 'tk-modal-backdrop';
    wrap.id = 'tk-dp-modal';
    wrap.innerHTML = `<div class="tk-modal dp-modal-wide" role="dialog" aria-modal="true" aria-label="Diário pedagógico da aula">
      <div class="tk-modal-head">
        <h2>Diário da Aula${title ? ` · ${esc(title)}` : ''}</h2>
        <button type="button" class="tk-btn ghost sm" data-dp-close aria-label="Fechar">${I('x', 16)}</button>
      </div>
      <div id="tk-dp-body" class="tk-sub">Carregando dados da aula…</div>
    </div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-dp-close]')) closeModal(); });
    document.body.appendChild(wrap);

    try {
      const d = await api('GET', `/api/lessons/${encodeURIComponent(lessonId)}/journal`);
      const j = d.journal || {};
      const parsed = parseStudentNotes(j.guidance || '');
      const present = d.present_students || [];
      const movsStr = Array.isArray(j.movements) ? j.movements.join(', ') : '';
      const readOnly = !d.can_edit;

      $('#tk-dp-body', wrap).innerHTML = `<form id="tk-dp-form" class="stack" novalidate>
        <div class="tk-sub" style="margin-bottom:4px">
          <b>${esc(d.lesson.name)}</b> · ${sd(d.lesson.date)} · ${esc(d.lesson.start_time)}–${esc(d.lesson.end_time)} · ${d.lesson.present} presente(s)
          ${readOnly ? '<span class="tk-badge revoked" style="margin-left:6px">Somente leitura</span>' : ''}
        </div>
        <label class="tk-field"><span>Conteúdo técnico da aula (obrigatório)</span>
          <textarea class="tk-input" name="content" rows="3" style="height:auto;padding:9px 11px" required ${readOnly ? 'disabled' : ''} placeholder="Ex.: Passagem de guarda fechada com postura e controle de quadril">${esc(j.content || '')}</textarea>
        </label>
        <div class="dp-grid-2">
          <label class="tk-field"><span>Objetivo pedagógico</span>
            <input class="tk-input" type="text" name="objective" maxlength="600" ${readOnly ? 'disabled' : ''} placeholder="Ex.: Consolidar base e pressão" value="${esc(j.objective || '')}">
          </label>
          <label class="tk-field"><span>Movimentos / técnicas (separados por vírgula)</span>
            <input class="tk-input" type="text" name="movements" ${readOnly ? 'disabled' : ''} placeholder="Ex.: Postura, Abertura de guarda, Passagem toreando" value="${esc(movsStr)}">
          </label>
        </div>
        <label class="tk-field"><span>Observações gerais da turma</span>
          <textarea class="tk-input" name="general_guidance" rows="2" style="height:auto;padding:9px 11px" ${readOnly ? 'disabled' : ''} placeholder="Pontos coletivos observados no treino">${esc(parsed.general)}</textarea>
        </label>
        ${present.length ? `<div class="tk-field"><span>Anotações individuais rápidas (${present.length} presentes)</span>
          <div class="dp-stu-notes">
            ${present.map(st => `<div class="dp-stu-note-row">
              <b title="${esc(st.name)}">${esc(st.name)}</b>
              <input class="tk-input" style="height:32px;font-size:12.5px" data-dp-stu-note="${esc(st.name)}" ${readOnly ? 'disabled' : ''} placeholder="Anotação rápida opcional…" value="${esc(parsed.byStudent[st.name] || '')}">
            </div>`).join('')}
          </div>
        </div>` : '<div class="tk-sub">Nenhum aluno marcado na chamada desta aula ainda.</div>'}
        <label class="row" style="gap:8px;font-size:12.5px;color:var(--tk-text-sec);cursor:pointer">
          <input type="checkbox" name="published" ${j.published ? 'checked' : ''} ${readOnly ? 'disabled' : ''}>
          <span>Publicar no Portal para os alunos presentes nesta aula</span>
        </label>
        <div class="err" id="tk-dp-err" role="alert"></div>
        <div class="tk-modal-foot">
          <button type="button" class="tk-btn ghost" data-dp-close>Fechar</button>
          ${readOnly ? '' : '<button type="submit" class="tk-btn primary">Salvar diário</button>'}
        </div>
      </form>`;

      const form = $('#tk-dp-form', wrap);
      if (form && !readOnly) {
        form.onsubmit = async e => {
          e.preventDefault();
          const err = $('#tk-dp-err', wrap);
          err.textContent = '';
          const fd = formObj(form);
          const movements = String(fd.movements || '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 20);
          const noteInputs = [...form.querySelectorAll('[data-dp-stu-note]')].map(inp => ({ name: inp.dataset.dpStuNote, val: inp.value }));
          const guidance = composeGuidance(fd.general_guidance, noteInputs);
          const btn = form.querySelector('button[type="submit"]');
          btn.disabled = true;
          try {
            await api('PUT', `/api/lessons/${encodeURIComponent(lessonId)}/journal`, {
              content: String(fd.content || '').trim(),
              objective: String(fd.objective || '').trim() || null,
              guidance,
              movements,
              technique_ids: j.technique_ids || d.lesson_technique_ids || [],
              published: !!form.elements.published?.checked
            });
            closeModal();
            toast('Diário pedagógico salvo com sucesso.', 'success');
            DP.loaded = false;
            if (route()[0] === 'diario-prof') await loadJournal(true);
          } catch (ex) {
            err.textContent = ex.message || 'Erro ao salvar diário.';
          } finally {
            btn.disabled = false;
          }
        };
      }
    } catch (ex) {
      $('#tk-dp-body', wrap).innerHTML = `<div style="color:var(--tk-bad)">${esc(ex.message || 'Erro ao abrir o diário.')}</div>
        <div class="tk-modal-foot"><button type="button" class="tk-btn secondary" data-dp-close>Fechar</button></div>`;
    }
  }

  function renderDiarioTab(allowedClasses) {
    const rows = DP.items.length ? DP.items.map(it => {
      const hasJ = !!it.journal;
      const badge = !hasJ
        ? '<span class="tk-badge expired">Sem diário</span>'
        : it.journal.published
          ? '<span class="tk-badge used">Publicado</span>'
          : '<span class="tk-badge pending">Rascunho</span>';
      const movs = (it.journal?.movements || []).slice(0, 4);
      const preview = it.journal?.content
        ? `<div class="tk-sub" style="margin-top:2px">${esc(it.journal.content.length > 90 ? it.journal.content.slice(0, 90) + '…' : it.journal.content)}</div>`
        : '';
      return `<tr>
        <td><b>${esc(it.name)}</b><div class="tk-sub">${sd(it.date)} · ${esc(it.start_time)}–${esc(it.end_time)}</div></td>
        <td>${preview}${movs.length ? `<div class="dp-movs">${movs.map(m => `<span class="tk-badge">${esc(m)}</span>`).join('')}</div>` : '<span class="tk-sub">–</span>'}</td>
        <td class="mono">${it.present}</td>
        <td>${badge}</td>
        <td><div class="tk-actions"><button type="button" class="tk-btn ${hasJ ? 'secondary' : 'primary'} sm" data-dp-open="${esc(it.id)}" data-dp-title="${esc(it.name)}">${hasJ ? 'Abrir diário' : 'Registrar'}</button></div></td>
      </tr>`;
    }).join('') : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--tk-text-sec)">${DP.loading ? 'Carregando aulas…' : 'Nenhuma aula encontrada no período selecionado.'}</td></tr>`;

    return `<div class="dp-filters">
        <select class="tk-select" id="dp-class">
          <option value="">Todas as turmas permitidas</option>
          ${allowedClasses.map(c => `<option value="${esc(c.id)}" ${DP.filters.class_id === c.id ? 'selected' : ''}>${esc(c.name)} (${WDS[c.weekday]} ${esc(c.start_time)})</option>`).join('')}
        </select>
        <input class="tk-input" type="date" id="dp-from" value="${esc(DP.filters.from)}" max="${S.today}">
        <input class="tk-input" type="date" id="dp-to" value="${esc(DP.filters.to)}" max="${S.today}">
      </div>
      ${DP.err ? `<div class="tk-card" style="margin-bottom:12px;border-color:rgba(255,92,108,.4);color:var(--tk-bad)">${esc(DP.err)}</div>` : ''}
      <div class="tk-table-wrap">
        <table class="tk-table">
          <thead><tr><th>Aula / Turma</th><th>Conteúdo e movimentos</th><th>Presenças</th><th>Status</th><th style="text-align:right">Ação</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function renderRadarTab(allowedClasses) {
    const selId = DP.radarClassId || (allowedClasses[0]?.id || '');
    const rd = DP.radarData;
    const rows = rd && rd.students.length ? rd.students.map(st => {
      const [lbl, cls] = READY_BADGE[st.readiness_status] || READY_BADGE.em_evolucao;
      return `<tr>
        <td><b>${esc(st.name)}</b></td>
        <td>${belt(st.belt, st.degrees)} <span class="tk-sub" style="margin-left:6px">${cap(st.belt)}${st.degrees ? ` · ${st.degrees}º` : ''}</span></td>
        <td class="mono"><b>${st.official_attendances}</b> <span class="tk-sub">oficiais</span></td>
        <td><span class="dp-progress-bar ${st.ready ? 'ready' : ''}"><i style="width:${Math.min(100, st.progress || 0)}%"></i></span><span class="mono">${st.progress || 0}%</span></td>
        <td><span class="tk-badge ${cls}">${lbl}</span></td>
      </tr>`;
    }).join('') : `<tr><td colspan="5" style="text-align:center;padding:24px;color:var(--tk-text-sec)">${DP.radarLoading ? 'Calculando radar da turma…' : 'Selecione uma turma para visualizar o radar de evolução.'}</td></tr>`;

    return `<div class="tk-card" style="margin-bottom:12px">
        <div class="row between" style="gap:10px;flex-wrap:wrap">
          <div class="grow">
            <h3 class="tk-card-title">Radar de Evolução por Turma</h3>
            <div class="tk-sub">Contagem baseada exclusivamente em presenças oficiais confirmadas (nunca soma check-ins pendentes). Sem dados financeiros.</div>
          </div>
          <select class="tk-select" id="dp-radar-class" style="max-width:290px">
            ${allowedClasses.map(c => `<option value="${esc(c.id)}" ${selId === c.id ? 'selected' : ''}>${esc(c.name)} (${WDS[c.weekday]} ${esc(c.start_time)})</option>`).join('') || '<option value="">Nenhuma turma disponível</option>'}
          </select>
        </div>
      </div>
      ${DP.radarErr ? `<div class="tk-card" style="margin-bottom:12px;border-color:rgba(255,92,108,.4);color:var(--tk-bad)">${esc(DP.radarErr)}</div>` : ''}
      <div class="tk-table-wrap">
        <table class="tk-table">
          <thead><tr><th>Aluno</th><th>Faixa / Nível</th><th>Presenças oficiais</th><th>Progresso</th><th>Prontidão</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  VIEWS['diario-prof'] = () => {
    const allowedClasses = (S.classes || []).filter(c => c.active !== 0 && (isAdmin() || !c.instructor_id || c.instructor_id === S.me.id));
    if (DP.tab === 'diario' && !DP.loaded && !DP.loading) loadJournal();
    if (DP.tab === 'radar' && !DP.radarData && !DP.radarLoading && allowedClasses.length) loadRadar(DP.radarClassId || allowedClasses[0].id);

    return {
      html: `<div class="top">
          <div><h1>Diário Pedagógico e Evolução</h1><div class="sub">Registro técnico das aulas, anotações por aluno presente e radar de prontidão por turma</div></div>
        </div>
        <div class="dp-tabs" role="tablist">
          <button type="button" class="tk-btn ${DP.tab === 'diario' ? 'primary' : 'secondary'} sm" data-act="dp-tab" data-id="diario">Diário Pedagógico</button>
          <button type="button" class="tk-btn ${DP.tab === 'radar' ? 'primary' : 'secondary'} sm" data-act="dp-tab" data-id="radar">Radar de Evolução</button>
        </div>
        ${DP.tab === 'diario' ? renderDiarioTab(allowedClasses) : renderRadarTab(allowedClasses)}`,
      after() {
        const cls = $('#dp-class'), f = $('#dp-from'), t = $('#dp-to'), rc = $('#dp-radar-class');
        if (cls) cls.onchange = () => { DP.filters.class_id = cls.value; DP.loaded = false; loadJournal(true); };
        if (f) f.onchange = () => { DP.filters.from = f.value; DP.loaded = false; loadJournal(true); };
        if (t) t.onchange = () => { DP.filters.to = t.value; DP.loaded = false; loadJournal(true); };
        if (rc) rc.onchange = () => loadRadar(rc.value);
      }
    };
  };

  Object.assign(ACT, {
    'dp-tab': el => {
      DP.tab = el.dataset.id === 'radar' ? 'radar' : 'diario';
      render();
    }
  });

  // Contrato público global para o Claude injetar na tela de Chamada
  window.TatameDiarioProf = {
    renderLessonDiaryButton(lesson) {
      if (!lesson || !lesson.id) return '';
      const title = lesson.name || lesson.class_name || 'Aula';
      return `<button type="button" class="tk-btn secondary sm" data-dp-open="${esc(lesson.id)}" data-dp-class="${esc(lesson.class_id || '')}" data-dp-title="${esc(title)}">Diário da Aula</button>`;
    },
    openLessonDiaryModal(opts = {}) {
      return openLessonDiaryModal(opts);
    }
  };

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-dp-open]');
    if (!btn) return;
    e.preventDefault();
    openLessonDiaryModal({
      lessonId: btn.dataset.dpOpen,
      classId: btn.dataset.dpClass || '',
      title: btn.dataset.dpTitle || ''
    });
  });
})();
