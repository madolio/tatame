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

  function renderDashboard(data) {
    const k = data.kpis;
    root.innerHTML = `
      <header class="sa-top">
        <div class="sa-brand">
          <span class="sa-mark" aria-hidden="true">T</span>
          <div>
            <h1>Super-Admin · Tatame SaaS</h1>
            <span class="sa-muted">Gestão global de academias, trials e assinaturas</span>
          </div>
        </div>
        <div style="display:flex;gap:8px">
          <button type="button" class="sa-btn" id="sa-refresh">Atualizar</button>
          <a class="sa-btn" href="/">Abrir painel</a>
          <button type="button" class="sa-btn danger" id="sa-logout">Sair</button>
        </div>
      </header>
      <section class="sa-kpis" aria-label="KPIs do SaaS">
        <div class="sa-kpi"><span>Total de academias</span><strong>${k.total_academies}</strong></div>
        <div class="sa-kpi"><span>Em trial (7 dias)</span><strong>${k.trialing}</strong></div>
        <div class="sa-kpi"><span>Pagantes / Ativas</span><strong>${k.active}</strong></div>
        <div class="sa-kpi"><span>Expiradas</span><strong>${k.expired}</strong></div>
        <div class="sa-kpi"><span>MRR estimado</span><strong>${brl(k.mrr_cents)}</strong></div>
      </section>
      <section class="sa-card">
        <div class="sa-card-head">
          <h2>Academias (${data.academies.length})</h2>
          <span class="sa-muted">Todas as ações ficam registradas em auditoria</span>
        </div>
        <div class="sa-table-wrap">
          <table class="sa-table">
            <thead>
              <tr>
                <th>Academia</th>
                <th>Slug</th>
                <th>Criada em</th>
                <th>Plano / Status</th>
                <th>Dias restantes</th>
                <th>Alunos ativos</th>
                <th>Última atividade</th>
                <th>Ações de suporte</th>
              </tr>
            </thead>
            <tbody>
              ${data.academies.map(a => `
                <tr data-academy="${esc(a.id)}">
                  <td><strong>${esc(a.name)}</strong></td>
                  <td class="sa-muted">${esc(a.slug)}</td>
                  <td>${fmtDate(a.created_at)}</td>
                  <td>
                    <span class="sa-pill ${esc(a.subscription_status)}">${esc(STATUS_LABEL[a.subscription_status] || a.subscription_status)}</span>
                    <span class="sa-muted"> · ${esc(a.plan_name)}</span>
                  </td>
                  <td>${a.subscription_status === 'trialing' ? `${a.days_remaining}d` : '—'}</td>
                  <td>${a.active_students}</td>
                  <td class="sa-muted">${fmtDate(a.last_activity)}</td>
                  <td>
                    <div class="sa-acts">
                      <button type="button" class="sa-btn" data-act="extend_trial" data-id="${esc(a.id)}">+7d trial</button>
                      <button type="button" class="sa-btn primary" data-act="activate" data-id="${esc(a.id)}">Ativar</button>
                      <button type="button" class="sa-btn danger" data-act="suspend" data-id="${esc(a.id)}">Suspender</button>
                    </div>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;

    document.getElementById('sa-refresh').onclick = load;
    document.getElementById('sa-logout').onclick = async () => {
      await api('POST', '/api/logout', {});
      renderLogin();
    };
    root.querySelectorAll('[data-act]').forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.id, act = btn.dataset.act;
        btn.disabled = true;
        const r = await api('POST', `/api/superadmin/academies/${encodeURIComponent(id)}/action`, { action: act });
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
    const r = await api('GET', '/api/superadmin/overview');
    if (r.status === 401) return renderLogin();
    if (r.status === 403) return renderForbidden();
    if (!r.ok) {
      root.innerHTML = `<div class="sa-box"><h1>Erro</h1><p class="sa-muted">${esc(r.data.error || 'Não foi possível carregar.')}</p></div>`;
      return;
    }
    renderDashboard(r.data);
  }

  load();
})();
