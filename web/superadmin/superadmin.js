'use strict';
(function () {
  const root = document.getElementById('sa-root');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = c => 'R$ ' + ((c || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtDate = iso => {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? esc(iso) : d.toLocaleDateString('pt-BR');
  };
  const STATUS_LABEL = {
    active: 'Ativa',
    trialing: 'Trial',
    expired: 'Expirada',
    past_due: 'Atrasada',
    canceled: 'Suspensa'
  };

  const STATE = { data: null, q: '', status: 'all', loading: false, detail: null, detailLoading: false };

  function showToast(msg) {
    const old = document.querySelector('.sa-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'sa-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-tatame': '1' },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    return { status: res.status, ok: res.ok, data };
  }

  function renderLogin(errMsg = '') {
    root.innerHTML = `<div class="sa-box">
      <h1>Super-Admin Tatame</h1>
      <p class="sa-muted">Entre com a conta autorizada da plataforma.</p>
      ${errMsg ? `<div class="sa-msg">${esc(errMsg)}</div>` : ''}
      <form id="sa-login">
        <label class="sa-field"><span>E-mail</span><input type="email" name="email" required autocomplete="email"></label>
        <label class="sa-field"><span>Senha</span><input type="password" name="password" required autocomplete="current-password"></label>
        <button type="submit" class="sa-btn primary" style="width:100%;padding:10px">Entrar</button>
      </form>
      <p style="margin-top:16px;font-size:13px"><a class="sa-muted" href="/">← Voltar para o app</a></p>
    </div>`;
    document.getElementById('sa-login').onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api('POST', '/api/login', { email: fd.get('email'), password: fd.get('password') });
      if (!r.ok) return renderLogin(r.data.error || 'Falha no login.');
      load();
    };
  }

  function renderForbidden() {
    root.innerHTML = `<div class="sa-box">
      <h1>Acesso restrito</h1>
      <p class="sa-muted">Esta área é exclusiva do Super-Admin da plataforma Tatame.</p>
      <div style="display:flex;gap:10px;margin-top:18px">
        <a class="sa-btn primary" href="/">Voltar ao painel</a>
        <button type="button" class="sa-btn" id="sa-logout">Sair da conta</button>
      </div>
    </div>`;
    document.getElementById('sa-logout').onclick = async () => {
      await api('POST', '/api/logout', {});
      renderLogin();
    };
  }

  function filteredAcademies() {
    const list = STATE.data?.academies || [];
    const q = STATE.q.trim().toLowerCase();
    return list.filter(a => {
      if (STATE.status !== 'all' && a.subscription_status !== STATE.status) return false;
      if (q && !`${a.name} ${a.slug} ${a.primary_modality || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderDrawer() {
    const old = document.querySelector('.sa-drawer-bg');
    if (old) old.remove();
    if (!STATE.detail && !STATE.detailLoading) return;
    const bg = document.createElement('div');
    bg.className = 'sa-drawer-bg';
    if (STATE.detailLoading) {
      bg.innerHTML = `<aside class="sa-drawer"><p class="sa-muted">Carregando detalhes da academia…</p></aside>`;
    } else {
      const d = STATE.detail, a = d.academy;
      bg.innerHTML = `<aside class="sa-drawer" aria-label="Detalhes da academia">
        <div class="sa-drawer-head">
          <div>
            <h2>${esc(a.name)}</h2>
            <span class="sa-muted">${esc(a.slug)} · ${esc(a.primary_modality || 'Jiu-Jitsu')}</span>
          </div>
          <button type="button" class="sa-btn" id="sa-close-drawer">Fechar</button>
        </div>
        <div>
          <span class="sa-pill ${esc(a.subscription_status)}">${esc(STATUS_LABEL[a.subscription_status] || a.subscription_status)}</span>
          <span class="sa-muted"> · Plano ${esc(a.plan_name)} (${a.billing_cycle === 'yearly' ? 'Anual' : 'Mensal'})</span>
        </div>
        <div class="sa-meta-grid">
          <div class="sa-meta-box"><small>Alunos ativos</small><b>${a.active_students}</b></div>
          <div class="sa-meta-box"><small>Turmas ativas</small><b>${a.active_classes}</b></div>
          <div class="sa-meta-box"><small>Equipe</small><b>${(d.staff || []).length}</b></div>
        </div>
        <h3>Equipe cadastrada</h3>
        ${(d.staff || []).length ? `<ul class="sa-list">${d.staff.map(s => `
          <li><span><b>${esc(s.name)}</b> <span class="sa-muted">(${esc(s.role)})</span><br><span class="sa-muted">${esc(s.email)}</span></span>
          <span class="sa-pill ${s.active ? 'active' : 'canceled'}">${s.active ? 'Ativo' : 'Inativo'}</span></li>`).join('')}</ul>` : '<p class="sa-muted">Nenhum membro cadastrado.</p>'}
        <h3>Auditoria recente</h3>
        ${(d.recent_audit || []).length ? `<ul class="sa-list">${d.recent_audit.map(ev => `
          <li><span>${esc(ev.event)}</span><span class="sa-muted">${fmtDate(ev.at)}</span></li>`).join('')}</ul>` : '<p class="sa-muted">Sem eventos registrados.</p>'}
      </aside>`;
    }
    bg.addEventListener('click', e => {
      if (e.target === bg || e.target.id === 'sa-close-drawer') {
        STATE.detail = null; STATE.detailLoading = false; bg.remove();
      }
    });
    document.body.appendChild(bg);
  }

  async function openDetail(id) {
    STATE.detail = null;
    STATE.detailLoading = true;
    renderDrawer();
    const r = await api('GET', `/api/superadmin/academies/${encodeURIComponent(id)}`);
    STATE.detailLoading = false;
    if (!r.ok) {
      showToast(r.data.error || 'Erro ao carregar detalhes.');
      renderDrawer();
      return;
    }
    STATE.detail = r.data;
    renderDrawer();
  }

  function renderDashboard() {
    const data = STATE.data, k = data.kpis, plans = data.plans || [
      { code: 'essencial', name: 'Essencial' }, { code: 'pro', name: 'Pro' }, { code: 'master', name: 'Master' }
    ];
    const items = filteredAcademies();
    const filters = [
      ['all', `Todas (${k.total_academies})`],
      ['active', `Ativas (${k.active})`],
      ['trialing', `Trial (${k.trialing})`],
      ['expired', `Expiradas (${k.expired})`],
      ['canceled', `Suspensas (${k.canceled})`]
    ];

    root.innerHTML = `
      <header class="sa-top">
        <div class="sa-brand">
          <span class="sa-mark" aria-hidden="true">T</span>
          <div>
            <h1>Super-Admin · Tatame SaaS</h1>
            <span class="sa-muted">Gestão global de academias, trials, planos e auditoria</span>
          </div>
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="sa-btn" id="sa-refresh" ${STATE.loading ? 'disabled' : ''}>${STATE.loading ? 'Atualizando…' : 'Atualizar'}</button>
          <a class="sa-btn" href="/">Abrir painel</a>
          <button type="button" class="sa-btn danger" id="sa-logout">Sair</button>
        </div>
      </header>
      <section class="sa-kpis" aria-label="KPIs do SaaS">
        <div class="sa-kpi"><span>Total de academias</span><strong>${k.total_academies}</strong></div>
        <div class="sa-kpi"><span>Em trial (7 dias)</span><strong>${k.trialing}</strong></div>
        <div class="sa-kpi"><span>Pagantes / Ativas</span><strong>${k.active}</strong></div>
        <div class="sa-kpi"><span>Expiradas</span><strong>${k.expired}</strong></div>
        <div class="sa-kpi accent"><span>MRR estimado</span><strong>${brl(k.mrr_cents)}</strong></div>
      </section>
      <section class="sa-card">
        <div class="sa-toolbar">
          <input type="search" id="sa-search" class="sa-search" placeholder="Buscar por nome, slug ou modalidade…" value="${esc(STATE.q)}">
          <div class="sa-filters" role="tablist" aria-label="Filtrar por status">
            ${filters.map(([val, label]) => `<button type="button" class="sa-chip${STATE.status === val ? ' active' : ''}" data-filter="${val}">${label}</button>`).join('')}
          </div>
        </div>
        ${items.length ? `<div class="sa-table-wrap">
          <table class="sa-table">
            <thead>
              <tr>
                <th>Academia</th>
                <th>Criada em</th>
                <th>Plano / Status</th>
                <th>Dias</th>
                <th>Alunos / Equipe</th>
                <th>Última atividade</th>
                <th>Ações de suporte</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(a => `
                <tr data-academy="${esc(a.id)}">
                  <td><strong>${esc(a.name)}</strong><br><span class="sa-muted" style="font-size:12px">${esc(a.slug)}</span></td>
                  <td>${fmtDate(a.created_at)}</td>
                  <td>
                    <span class="sa-pill ${esc(a.subscription_status)}">${esc(STATUS_LABEL[a.subscription_status] || a.subscription_status)}</span>
                    <span class="sa-muted"> · ${esc(a.plan_name)}</span>
                  </td>
                  <td>${a.subscription_status === 'trialing' ? `${a.days_remaining}d` : '—'}</td>
                  <td>${a.active_students} alunos · ${a.active_staff || 0} eq.</td>
                  <td class="sa-muted">${fmtDate(a.last_activity)}</td>
                  <td>
                    <div class="sa-acts">
                      <button type="button" class="sa-btn" data-detail="${esc(a.id)}">Detalhes</button>
                      <select class="sa-select" data-plan-for="${esc(a.id)}" aria-label="Plano para ativação">
                        ${plans.map(p => `<option value="${esc(p.code)}"${p.code === a.plan_code ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
                      </select>
                      <button type="button" class="sa-btn primary" data-act="activate" data-id="${esc(a.id)}">Ativar</button>
                      <button type="button" class="sa-btn" data-act="extend_trial" data-id="${esc(a.id)}">+7d</button>
                      <button type="button" class="sa-btn danger" data-act="suspend" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Suspender</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>` : `<div class="sa-empty">Nenhuma academia encontrada para o filtro atual.</div>`}
      </section>
    `;

    document.getElementById('sa-refresh').onclick = load;
    document.getElementById('sa-logout').onclick = async () => {
      await api('POST', '/api/logout', {});
      renderLogin();
    };
    const searchEl = document.getElementById('sa-search');
    searchEl.oninput = e => { STATE.q = e.target.value; renderDashboard(); const inp = document.getElementById('sa-search'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } };
    root.querySelectorAll('[data-filter]').forEach(btn => {
      btn.onclick = () => { STATE.status = btn.dataset.filter; renderDashboard(); };
    });
    root.querySelectorAll('[data-detail]').forEach(btn => {
      btn.onclick = () => openDetail(btn.dataset.detail);
    });
    root.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.id, act = btn.dataset.act;
        if (act === 'suspend' && !window.confirm(`Suspender a assinatura de "${btn.dataset.name}"?`)) return;
        const planSel = root.querySelector(`[data-plan-for="${CSS.escape(id)}"]`);
        const payload = { action: act };
        if (act === 'activate' && planSel) payload.plan_code = planSel.value;
        btn.disabled = true;
        const r = await api('POST', `/api/superadmin/academies/${encodeURIComponent(id)}/action`, payload);
        if (!r.ok) {
          showToast(r.data.error || 'Erro ao executar ação.');
          btn.disabled = false;
          return;
        }
        showToast('Ação registrada em auditoria.');
        load();
      };
    });
  }

  async function load() {
    STATE.loading = true;
    const r = await api('GET', '/api/superadmin/overview');
    STATE.loading = false;
    if (r.status === 401) return renderLogin();
    if (r.status === 403) return renderForbidden();
    if (!r.ok) {
      root.innerHTML = `<div class="sa-box"><h1>Erro ao carregar</h1><p class="sa-muted">${esc(r.data.error || 'Não foi possível carregar os dados.')}</p><button type="button" class="sa-btn primary" id="sa-retry" style="margin-top:14px">Tentar novamente</button></div>`;
      document.getElementById('sa-retry').onclick = load;
      return;
    }
    STATE.data = r.data;
    renderDashboard();
  }

  load();
})();
