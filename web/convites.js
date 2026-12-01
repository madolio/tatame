/* =====================================================================
   TATAME — Gestão de Convites e Recuperação de Acesso (72h)
   Usa exclusivamente o UI Kit padronizado (.tk-*) de web/ui-kit.css.
   Exporta window.TatameConvites para integração direta na Ficha 360° do Aluno.
   ===================================================================== */
'use strict';

(() => {
  const INV_ROLE_LABEL = {
    admin: 'Administrador',
    professor: 'Professor',
    student: 'Aluno',
    guardian: 'Responsável / Família'
  };
  const INV_KIND_LABEL = {
    entry: 'Convite de entrada',
    recovery: 'Recuperação de senha (72h)'
  };
  const INV_STATUS_META = {
    pendente: ['Pendente', 'pending'],
    utilizado: ['Utilizado', 'used'],
    expirado: ['Expirado', 'expired'],
    revogado: ['Revogado', 'revoked']
  };

  const INV = {
    items: [],
    counts: { total: 0, pendente: 0, utilizado: 0, expirado: 0, revogado: 0 },
    externalConfigured: false,
    loaded: false,
    loading: false,
    err: '',
    filters: { kind: '', status: '', q: '' },
    lastIssued: null
  };

  function fmtDateTime(iso) {
    if (!iso) return '–';
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit', month: '2-digit', year: '2-digit',
        hour: '2-digit', minute: '2-digit'
      }).format(new Date(iso));
    } catch { return iso.slice(0, 16).replace('T', ' '); }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('Link copiado para a área de transferência.', 'success');
    } catch {
      toast('Não foi possível copiar automaticamente. Selecione e copie o link manualmente.', 'error');
    }
  }

  async function invLoad(force = false) {
    if (INV.loading) return;
    if (!force && INV.loaded) return;
    INV.loading = true;
    INV.err = '';
    try {
      const qs = new URLSearchParams();
      if (INV.filters.kind) qs.set('kind', INV.filters.kind);
      if (INV.filters.status) qs.set('status', INV.filters.status);
      if (INV.filters.q.trim()) qs.set('q', INV.filters.q.trim());
      const d = await api('GET', '/api/admin/invites' + (qs.toString() ? '?' + qs.toString() : ''));
      INV.items = d.items || [];
      INV.counts = d.counts || INV.counts;
      INV.externalConfigured = !!d.comm_external_configured;
      INV.loaded = true;
    } catch (e) {
      INV.err = e.message || 'Não foi possível carregar os convites.';
    } finally {
      INV.loading = false;
      if (route()[0] === 'convites') render();
    }
  }

  function closeTkModal() {
    const m = $('#tk-inv-modal');
    if (m) m.remove();
  }

  function openInviteModal(preset = {}) {
    if (!isAdmin()) { toast('Apenas administradores podem gerenciar convites.', 'error'); return; }
    closeTkModal();
    const mode = preset.mode === 'recovery' ? 'recovery' : 'entry';
    const role = preset.targetRole || (preset.studentId ? 'student' : 'student');
    const students = (S.students || []).filter(s => s.status !== 'inativo');
    const wrap = document.createElement('div');
    wrap.className = 'tk-modal-backdrop';
    wrap.id = 'tk-inv-modal';
    wrap.innerHTML = `<div class="tk-modal" role="dialog" aria-modal="true" aria-label="${mode === 'recovery' ? 'Emitir recuperação de senha' : 'Emitir novo convite'}">
      <div class="tk-modal-head">
        <h2>${mode === 'recovery' ? 'Recuperação de senha (72h)' : 'Novo convite de acesso'}</h2>
        <button type="button" class="tk-btn ghost sm" data-inv-close aria-label="Fechar">${I('x', 16)}</button>
      </div>
      <form id="tk-inv-form" class="stack" novalidate>
        <input type="hidden" name="kind" value="${mode}">
        <div class="inv-grid-2">
          <label class="tk-field"><span>Perfil</span>
            <select class="tk-select" name="target_role" id="tk-inv-role">
              ${Object.entries(INV_ROLE_LABEL).map(([k, l]) => `<option value="${k}" ${k === role ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </label>
          <label class="tk-field"><span>E-mail de acesso</span>
            <input class="tk-input" type="email" name="email" required placeholder="pessoa@academia.com" value="${esc(preset.email || '')}">
          </label>
        </div>
        ${mode === 'entry' ? `<label class="tk-field"><span>Nome completo</span>
          <input class="tk-input" type="text" name="name" maxlength="100" placeholder="Nome do convidado" value="${esc(preset.name || preset.studentName || '')}">
        </label>` : ''}
        <div id="tk-inv-student-box" style="display:${role === 'student' || role === 'guardian' ? 'block' : 'none'}">
          <label class="tk-field"><span>Aluno vinculado</span>
            <select class="tk-select" name="student_id">
              <option value="">Selecione um aluno…</option>
              ${students.map(s => `<option value="${esc(s.id)}" ${s.id === preset.studentId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
          </label>
          ${mode === 'entry' ? `<div class="inv-grid-2" style="margin-top:8px">
            <label class="tk-field"><span>Responsável (se menor de 18)</span>
              <input class="tk-input" type="text" name="guardian_name" maxlength="100" placeholder="Opcional se já vinculado">
            </label>
            <label class="tk-field"><span>E-mail do responsável</span>
              <input class="tk-input" type="email" name="guardian_email" placeholder="Opcional se já vinculado">
            </label>
          </div>` : ''}
        </div>
        <div class="inv-notice" style="margin:0">
          <div><b>Validade estrita de 72 horas · uso único.</b> ${INV.externalConfigured ? 'Envio externo configurado.' : 'Sem credenciais externas configuradas: o link será exibido pronto para cópia manual.'}</div>
        </div>
        <div class="err" id="tk-inv-err" role="alert"></div>
        <div class="tk-modal-foot">
          <button type="button" class="tk-btn ghost" data-inv-close>Cancelar</button>
          <button type="submit" class="tk-btn primary">${mode === 'recovery' ? 'Gerar link de recuperação' : 'Gerar link de convite'}</button>
        </div>
      </form>
    </div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-inv-close]')) closeTkModal(); });
    document.body.appendChild(wrap);

    const roleSel = $('#tk-inv-role', wrap);
    const stuBox = $('#tk-inv-student-box', wrap);
    if (roleSel && stuBox) {
      roleSel.onchange = () => {
        const v = roleSel.value;
        stuBox.style.display = (v === 'student' || v === 'guardian') ? 'block' : 'none';
      };
    }

    $('#tk-inv-form', wrap).onsubmit = async e => {
      e.preventDefault();
      const fd = formObj(e.target);
      const err = $('#tk-inv-err', wrap);
      err.textContent = '';
      const btn = e.target.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const res = await api('POST', '/api/admin/invites', fd);
        if (res.linked) {   // a pessoa já tem conta ativa no portal: o aluno foi vinculado direto, sem gerar link
          closeTkModal();
          toast(res.already_linked ? 'Esta conta já estava vinculada a este aluno.' : 'Já tinha conta no portal: aluno vinculado. Nenhum link foi gerado.', 'success');
          document.dispatchEvent(new CustomEvent('tatame:invite-issued', { detail: { linked: true } }));
          return;
        }
        INV.lastIssued = res;
        document.dispatchEvent(new CustomEvent('tatame:invite-issued', { detail: { id: res.invite && res.invite.id, kind: res.invite && res.invite.kind } }));
        closeTkModal();
        toast(mode === 'recovery' ? 'Link de recuperação (72h) gerado.' : 'Link de convite (72h) gerado.', 'success');
        if (route()[0] === 'convites') {
          INV.loaded = false;
          await invLoad(true);
        } else {
          openLinkReadyModal(res);
        }
      } catch (ex) {
        err.textContent = ex.message || 'Erro ao gerar link.';
      } finally {
        btn.disabled = false;
      }
    };
  }

  function openLinkReadyModal(res) {
    closeTkModal();
    const wrap = document.createElement('div');
    wrap.className = 'tk-modal-backdrop';
    wrap.id = 'tk-inv-modal';
    wrap.innerHTML = `<div class="tk-modal" role="dialog" aria-modal="true" aria-label="Link pronto para envio manual">
      <div class="tk-modal-head">
        <h2>Link pronto para cópia manual</h2>
        <button type="button" class="tk-btn ghost sm" data-inv-close aria-label="Fechar">${I('x', 16)}</button>
      </div>
      <p class="tk-sub" style="margin:0 0 10px">Uso único · expira em <b>${fmtDateTime(res.expires_at)}</b> (72 horas). Nenhum e-mail ou WhatsApp foi enviado automaticamente.</p>
      <div class="tk-copy-box">
        <code>${esc(res.invite_link)}</code>
        <button type="button" class="tk-btn primary sm" id="tk-inv-copy-now">Copiar link</button>
      </div>
      ${window.TatameWA ? `<a class="tk-btn secondary" id="tk-inv-wa" href="${esc(TatameWA.forInvite(res.invite, res.invite_link))}" target="_blank" rel="noopener noreferrer">${I('send', 15)} Enviar por WhatsApp</a>
      <p class="tk-sub" style="margin:6px 0 0">Abre o seu WhatsApp com a mensagem pronta. O Tatame não envia nada sozinho.</p>` : ''}
      <div class="tk-modal-foot">
        <button type="button" class="tk-btn secondary" data-inv-close>Fechar</button>
      </div>
    </div>`;
    wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-inv-close]')) closeTkModal(); });
    document.body.appendChild(wrap);
    $('#tk-inv-copy-now', wrap).onclick = () => copyText(res.invite_link);
  }

  // Link público da Aula Experimental (/<slug>/experimental): para a bio do Instagram, status do WhatsApp e o site da academia.
  // Quem preenche cai em Interessados (CRM) desta academia, com origem "site" e a turma escolhida.
  const expUrl = () => { const slug = S.academyInfo && S.academyInfo.slug; return slug ? location.origin + '/' + slug + '/experimental' : ''; };
  const expBox = () => {
    const u = expUrl(); if (!u) return '';
    const wa = window.TatameWA ? TatameWA.link('', `Quer conhecer o jiu-jitsu na ${(S.settings && S.settings.academy_name) || 'nossa academia'}? Agende sua aula experimental pelo link:
${u}`) : '';
    return `<div class="inv-result-box" id="exp-box" data-exp-url="${esc(u)}">
      <div class="row between"><b style="font-size:13px">Link da Aula Experimental</b><span class="tk-badge">Público</span></div>
      <div class="tk-copy-box"><code>${esc(u)}</code><button type="button" class="tk-btn primary sm" data-act="exp-copy">Copiar link</button>${wa ? `<a class="tk-btn secondary sm" href="${esc(wa)}" target="_blank" rel="noopener noreferrer">${I('send', 14)} WhatsApp</a>` : ''}</div>
      <div class="tk-sub">Divulgue no Instagram (bio), no status do WhatsApp ou no site. Os pedidos chegam em <a href="#acompanhamento">Interessados</a>.</div>
    </div>`;
  };

  VIEWS.convites = () => {
    if (!isAdmin()) {
      return {
        html: `<div class="top"><div><h1>Gestão de Convites</h1></div></div>
          <div class="tk-card" style="text-align:center;padding:28px 18px">
            <h3 class="tk-card-title">Acesso restrito ao administrador</h3>
            <p class="tk-sub" style="margin:6px 0 14px">Apenas administradores podem emitir, revogar ou reemitir convites e links de recuperação de acesso.</p>
            <a class="tk-btn secondary" href="#painel">Voltar ao Painel</a>
          </div>`
      };
    }

    if (!INV.loaded && !INV.loading) invLoad();
    const c = INV.counts;
    const lastBox = INV.lastIssued ? `<div class="inv-result-box">
      <div class="row between">
        <b style="font-size:13px">${INV_KIND_LABEL[INV.lastIssued.invite.kind]} emitido para ${esc(INV.lastIssued.invite.email)}</b>
        <span class="tk-badge accent">Expira em ${fmtDateTime(INV.lastIssued.expires_at)}</span>
      </div>
      <div class="tk-copy-box">
        <code>${esc(INV.lastIssued.invite_link)}</code>
        <button type="button" class="tk-btn primary sm" data-act="inv-copy-last">Copiar link</button>
        ${window.TatameWA ? `<a class="tk-btn secondary sm" data-wa="invite" href="${esc(TatameWA.forInvite(INV.lastIssued.invite, INV.lastIssued.invite_link))}" target="_blank" rel="noopener noreferrer">${I('send', 14)} WhatsApp</a>` : ''}
      </div>
      <div class="tk-sub">Envio externo não simulado: copie o link acima e envie manualmente pelo canal oficial da academia.</div>
    </div>` : '';

    const rowsHtml = INV.items.length ? INV.items.map(it => {
      const [stLabel, stCls] = INV_STATUS_META[it.status] || ['Pendente', 'pending'];
      const canRevoke = it.status === 'pendente';
      return `<tr>
        <td><div class="inv-who"><b>${esc(it.name || it.email)}</b><small>${esc(it.email)}${it.student_name ? ` · Aluno: ${esc(it.student_name)}` : ''}</small></div></td>
        <td><span class="tk-badge">${esc(INV_ROLE_LABEL[it.target_role] || it.target_role)}</span></td>
        <td>${esc(INV_KIND_LABEL[it.kind] || it.kind)}</td>
        <td><span class="tk-badge ${stCls}">${stLabel}</span></td>
        <td class="mono">${fmtDateTime(it.expires_at)}</td>
        <td>
          <div class="tk-actions">
            ${it.status !== 'utilizado' ? `<button type="button" class="tk-btn secondary sm" data-act="inv-reissue" data-id="${esc(it.id)}">Reemitir</button>` : ''}
            ${canRevoke ? `<button type="button" class="tk-btn danger sm" data-act="inv-revoke" data-id="${esc(it.id)}">Revogar</button>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('') : `<tr><td colspan="6">${INV.loading ? '<div class="es"><p>Carregando convites…</p></div>'
      : (INV.filters.kind || INV.filters.status || INV.filters.q.trim())
        ? `<div class="es"><span class="es-ic">${I('search', 18)}</span><b>Nenhum convite com esses filtros</b><p>Ajuste a busca, o tipo ou o status para ver outros convites.</p></div>`
        : `<div class="es"><span class="es-ic">${I('users', 18)}</span><b>Nenhum convite emitido ainda</b><p>Convide alunos, responsáveis ou professores. Cada convite tem uso único e vale 72 horas.</p>
            <div class="es-act"><button type="button" class="tk-btn primary sm" data-act="inv-new-entry">${I('plus', 14)} Novo convite</button></div></div>`}</td></tr>`;

    return {
      html: `<div class="top">
          <div><h1>Gestão de Convites</h1><div class="sub">Convites de entrada e recuperação de senha com uso único e validade estrita de 72 horas</div></div>
          <div class="inv-top-acts">
            <button type="button" class="tk-btn secondary" data-act="inv-new-recovery">Recuperar senha (72h)</button>
            <button type="button" class="tk-btn primary" data-act="inv-new-entry">${I('plus', 15)} Novo convite</button>
          </div>
        </div>
        <div class="tk-kpi-grid">
          <div class="tk-kpi"><span class="tk-kpi-lbl">Total emitidos</span><span class="tk-kpi-val">${c.total}</span></div>
          <div class="tk-kpi warn"><span class="tk-kpi-lbl">Pendentes</span><span class="tk-kpi-val">${c.pendente}</span></div>
          <div class="tk-kpi good"><span class="tk-kpi-lbl">Utilizados</span><span class="tk-kpi-val">${c.utilizado}</span></div>
          <div class="tk-kpi accent"><span class="tk-kpi-lbl">Expirados / Revogados</span><span class="tk-kpi-val">${c.expirado + c.revogado}</span></div>
        </div>
        ${!INV.externalConfigured ? `<div class="inv-notice"><div><b>Modo de cópia manual ativo:</b> as credenciais externas (<code>COMM_*</code>) não estão configuradas neste ambiente. Nenhum e-mail ou WhatsApp é simulado; cada emissão gera o link pronto para cópia manual.</div></div>` : ''}
        ${expBox()}
        ${lastBox}
        ${INV.err ? `<div class="tk-card" style="margin-bottom:12px;border-color:rgba(255,92,108,.4);color:var(--tk-bad)">${esc(INV.err)}</div>` : ''}
        <div class="inv-filters">
          <input class="tk-input" id="inv-q" type="search" placeholder="Buscar por nome ou e-mail…" value="${esc(INV.filters.q)}">
          <select class="tk-select" id="inv-kind">
            <option value="">Todos os tipos</option>
            <option value="entry" ${INV.filters.kind === 'entry' ? 'selected' : ''}>Convite de entrada</option>
            <option value="recovery" ${INV.filters.kind === 'recovery' ? 'selected' : ''}>Recuperação (72h)</option>
          </select>
          <select class="tk-select" id="inv-status">
            <option value="">Todos os status</option>
            <option value="pendente" ${INV.filters.status === 'pendente' ? 'selected' : ''}>Pendente</option>
            <option value="utilizado" ${INV.filters.status === 'utilizado' ? 'selected' : ''}>Utilizado</option>
            <option value="expirado" ${INV.filters.status === 'expirado' ? 'selected' : ''}>Expirado</option>
            <option value="revogado" ${INV.filters.status === 'revogado' ? 'selected' : ''}>Revogado</option>
          </select>
        </div>
        <div class="tk-table-wrap">
          <table class="tk-table">
            <thead><tr><th>Destinatário</th><th>Perfil</th><th>Tipo</th><th>Status</th><th>Validade (72h)</th><th style="text-align:right">Ações</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>`,
      after() {
        const q = $('#inv-q'), k = $('#inv-kind'), st = $('#inv-status');
        if (q) q.oninput = () => { INV.filters.q = q.value; INV.loaded = false; invLoad(true); };
        if (k) k.onchange = () => { INV.filters.kind = k.value; INV.loaded = false; invLoad(true); };
        if (st) st.onchange = () => { INV.filters.status = st.value; INV.loaded = false; invLoad(true); };
      }
    };
  };

  Object.assign(ACT, {
    'inv-new-entry': () => openInviteModal({ mode: 'entry' }),
    'inv-new-recovery': () => openInviteModal({ mode: 'recovery' }),
    'exp-copy': () => { const u = expUrl(); if (u) copyText(u); },
    'inv-copy-last': () => { if (INV.lastIssued?.invite_link) copyText(INV.lastIssued.invite_link); },
    'inv-revoke': async el => {
      const id = el.dataset.id;
      if (!id) return;
      if (!(await confirmBox('Revogar convite?', 'O link deixará de funcionar imediatamente.', 'Revogar'))) return;
      await busy(el, async () => {
        await api('POST', `/api/admin/invites/${encodeURIComponent(id)}/revoke`, {});
        INV.loaded = false;
        await invLoad(true);
      }, 'Convite revogado.');
    },
    'inv-reissue': async el => {
      const id = el.dataset.id;
      if (!id) return;
      await busy(el, async () => {
        const res = await api('POST', `/api/admin/invites/${encodeURIComponent(id)}/reissue`, {});
        INV.lastIssued = res;
        INV.loaded = false;
        await invLoad(true);
      }, 'Novo link emitido com validade de 72 horas.');
    }
  });

  // API pública para integração na Ficha 360° do Aluno (Claude)
  window.TatameConvites = {
    openQuickModal(opts = {}) {
      openInviteModal(opts);
    },
    renderStudentActionButton(student) {
      if (!isAdmin() || !student || !student.id) return '';
      return `<button type="button" class="tk-btn secondary sm" data-inv-student="${esc(student.id)}" data-inv-name="${esc(student.name || '')}" data-inv-email="${esc(student.email || '')}">Emitir convite / Recuperar acesso</button>`;
    }
  };

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-inv-student]');
    if (!btn) return;
    e.preventDefault();
    openInviteModal({
      mode: 'entry',
      targetRole: 'student',
      studentId: btn.dataset.invStudent,
      studentName: btn.dataset.invName,
      email: btn.dataset.invEmail
    });
  });
})();
