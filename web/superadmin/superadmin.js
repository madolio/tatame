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
  const STATUS_LABEL = { active: 'Ativa', trialing: 'Trial 7d', expired: 'Expirada', past_due: 'Atrasada', canceled: 'Suspensa' };

  const STATE = {
    page: 'indicadores', // 'indicadores' | 'academias' | 'plans' | 'domains' | 'style'
    period: '30',
    data: null,
    cfg: null,
    q: '',
    status: 'all',
    loading: false,
    savingCfg: false,
    detail: null,
    detailLoading: false,
    auditQ: '',
    auditType: 'all'
  };

  function academyAlerts(a, plans) {
    const out = [];
    const plan = (plans || []).find(p => p.code === a.plan_code);
    const maxStu = plan ? Number(plan.max_students || 0) : 0;
    const activeStu = Number(a.active_students || 0);
    if (a.subscription_status === 'trialing' && Number(a.days_remaining ?? 99) <= 2) {
      out.push({ kind: 'trial', label: `Trial expira em ${a.days_remaining}d` });
    }
    if (maxStu > 0 && activeStu / maxStu >= 0.8) {
      out.push({ kind: 'limit', label: `Limite ${activeStu}/${maxStu} alunos` });
    }
    const lastMs = a.last_activity ? new Date(a.last_activity).getTime() : 0;
    if (!lastMs || (Date.now() - lastMs) > 14 * 864e5) {
      out.push({ kind: 'inactive', label: 'Sem atividade >14d' });
    }
    return out;
  }

  function showToast(msg) {
    const old = document.querySelector('.sa-toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'sa-toast';
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function endConsoleSession(all) {
    if (all && !window.confirm('Encerrar as sessões desta conta de equipe em todos os aparelhos?')) return;
    try {
      const response = await api('POST', all ? '/api/logout-all' : '/api/logout', {});
      if (!response.ok && response.status !== 401) return window.alert(response.data?.error || 'Não foi possível encerrar a sessão.');
      STATE.overview = null; STATE.cfg = null;
      renderLogin();
    } catch {
      window.alert('Não foi possível encerrar a sessão.');
    }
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
      <h1>Tatame · Super-Admin</h1>
      <p class="sa-muted">Entre com a conta autorizada da gestão da plataforma.</p>
      ${errMsg ? `<div class="sa-msg">${esc(errMsg)}</div>` : ''}
      <form id="sa-login">
        <label class="sa-field"><span>E-mail</span><input type="email" name="email" required autocomplete="email"></label>
        <label class="sa-field"><span>Senha</span><input type="password" name="password" required autocomplete="current-password"></label>
        <button type="submit" class="sa-btn primary" style="width:100%;padding:10px">Entrar</button>
      </form>
      <p style="margin-top:16px;font-size:13px"><a class="sa-muted" href="/">← Voltar para o app Tatame</a></p>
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
        <button type="button" class="sa-btn" id="sa-logout">Trocar conta</button>
      </div>
    </div>`;
    document.getElementById('sa-logout').onclick = () => endConsoleSession(false);
  }

  function renderDrawer() {
    const old = document.querySelector('.sa-drawer-bg');
    if (old) old.remove();
    if (!STATE.detail && !STATE.detailLoading) return;
    const bg = document.createElement('div');
    bg.className = 'sa-drawer-bg';
    if (STATE.detailLoading) {
      bg.innerHTML = `<aside class="sa-drawer"><p class="sa-muted">Carregando dados da academia…</p></aside>`;
    } else {
      const d = STATE.detail, a = d.academy;
      bg.innerHTML = `<aside class="sa-drawer" aria-label="Detalhes da academia">
        <div class="sa-drawer-head">
          <div><h2>${esc(a.name)}</h2><span class="sa-muted">${esc(a.slug)} · ${esc(a.primary_modality || 'Jiu-Jitsu')}</span></div>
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
        <h3>Equipe da academia</h3>
        ${(() => {
          const adminEmail = (d.staff || []).find(s => s.role === 'admin' && s.email)?.email || (d.staff || [])[0]?.email || '';
          return adminEmail ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <a class="sa-btn" href="mailto:${esc(adminEmail)}?subject=${encodeURIComponent(`Suporte Tatame · ${a.name}`)}">Enviar e-mail ao admin</a>
            <button type="button" class="sa-btn" id="sa-copy-email" data-email="${esc(adminEmail)}">Copiar e-mail</button>
          </div>` : '';
        })()}
        ${(d.staff || []).length ? `<ul class="sa-list">${d.staff.map(s => `
          <li><span><b>${esc(s.name)}</b> <span class="sa-muted">(${esc(s.role)})</span><br><span class="sa-muted">${esc(s.email)}</span></span>
          <span class="sa-pill ${s.active ? 'active' : 'canceled'}">${s.active ? 'Ativo' : 'Inativo'}</span></li>`).join('')}</ul>` : '<p class="sa-muted">Nenhum membro cadastrado.</p>'}
        <h3>Auditoria recente (${(d.recent_audit || []).length})</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
          ${[['all', 'Todos'], ['superadmin', 'Super-Admin'], ['login', 'Acesso']].map(([k, l]) =>
            `<button type="button" class="sa-chip${STATE.auditType === k ? ' active' : ''}" data-audit-type="${k}">${l}</button>`).join('')}
        </div>
        <input type="search" id="sa-audit-q" class="sa-search" style="width:100%;margin-bottom:10px" placeholder="Filtrar eventos de auditoria…" value="${esc(STATE.auditQ)}">
        ${(() => {
          const aq = STATE.auditQ.trim().toLowerCase();
          const evs = (d.recent_audit || []).filter(ev => {
            if (STATE.auditType === 'superadmin' && !String(ev.event || '').startsWith('superadmin_')) return false;
            if (STATE.auditType === 'login' && !String(ev.event || '').includes('login')) return false;
            const detStr = ev.detail ? (typeof ev.detail === 'string' ? ev.detail : JSON.stringify(ev.detail)) : '';
            return !aq || `${ev.event} ${detStr} ${fmtDate(ev.at)}`.toLowerCase().includes(aq);
          });
          return evs.length ? `<ul class="sa-list">${evs.map(ev => {
            const detStr = ev.detail && typeof ev.detail === 'string' ? ev.detail : (ev.detail ? JSON.stringify(ev.detail) : '');
            return `<li><span><b>${esc(ev.event)}</b>${detStr && detStr !== '{}' ? `<br><span class="sa-muted" style="font-size:11.5px">${esc(detStr)}</span>` : ''}</span><span class="sa-muted">${fmtDate(ev.at)}</span></li>`;
          }).join('')}</ul>` : '<p class="sa-muted">Nenhum evento para este filtro.</p>';
        })()}
      </aside>`;
    }
    bg.addEventListener('click', e => {
      if (e.target === bg || e.target.id === 'sa-close-drawer') { STATE.detail = null; STATE.detailLoading = false; STATE.auditQ = ''; STATE.auditType = 'all'; bg.remove(); }
    });
    const cpBtn = bg.querySelector('#sa-copy-email');
    if (cpBtn) cpBtn.onclick = async () => {
      try { await navigator.clipboard.writeText(cpBtn.dataset.email || ''); showToast('E-mail copiado!'); } catch { showToast(cpBtn.dataset.email || ''); }
    };
    bg.querySelectorAll('[data-audit-type]').forEach(btn => {
      btn.onclick = () => { STATE.auditType = btn.dataset.auditType; renderDrawer(); };
    });
    const aqInp = bg.querySelector('#sa-audit-q');
    if (aqInp) aqInp.oninput = e => {
      STATE.auditQ = e.target.value;
      renderDrawer();
      const n = document.getElementById('sa-audit-q');
      if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
    };
    document.body.appendChild(bg);
  }

  async function openDetail(id) {
    STATE.detail = null; STATE.detailLoading = true; renderDrawer();
    const r = await api('GET', `/api/superadmin/academies/${encodeURIComponent(id)}`);
    STATE.detailLoading = false;
    if (!r.ok) { showToast(r.data.error || 'Erro ao carregar detalhes da academia.'); renderDrawer(); return; }
    STATE.detail = r.data; renderDrawer();
  }

  function renderIndicadores() {
    const k = STATE.data.kpis, comp = STATE.data.composition || [], list = STATE.data.academies || [];
    const days = STATE.period === 'all' ? null : Number(STATE.period);
    const cutoff = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
    const createdInPeriod = cutoff ? list.filter(a => a.created_at >= cutoff).length : list.length;
    const maxMrr = Math.max(1, ...comp.map(c => c.mrr_cents));
    const plans = STATE.data.plans || [];
    const alertCounts = { trial: 0, limit: 0, inactive: 0, total: 0 };
    list.forEach(a => {
      const al = academyAlerts(a, plans);
      if (al.length) alertCounts.total++;
      al.forEach(x => { if (alertCounts[x.kind] !== undefined) alertCounts[x.kind]++; });
    });

    return `
      <div class="sa-top">
        <div><h1>Visão Geral · Rede Tatame</h1><span class="sa-muted">Operação SaaS (${days ? `últimos ${days} dias` : 'todo o histórico'})</span></div>
        <div class="sa-filters">
          ${[['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['all', 'Tudo']].map(([v, l]) =>
            `<button type="button" class="sa-chip${STATE.period === v ? ' active' : ''}" data-period="${v}">${l}</button>`).join('')}
        </div>
      </div>
      <section class="sa-kpis">
        <div class="sa-kpi accent"><span>MRR Estimado</span><strong>${brl(k.mrr_cents)}</strong><small>${k.active} academias pagantes</small></div>
        <div class="sa-kpi"><span>Academias ativas</span><strong>${k.active}</strong><small>${k.total_academies} cadastradas no total</small></div>
        <div class="sa-kpi"><span>Ticket médio</span><strong>${brl(k.ticket_medio_cents || 0)}</strong><small>por academia pagante</small></div>
        <div class="sa-kpi"><span>Churn</span><strong>${k.churn_pct ?? 0}%</strong><small>${k.canceled} suspensas · ${k.expired} expiradas</small></div>
      </section>
      <div class="sa-grid-2">
        <section class="sa-card sa-card-pad">
          <h2>Composição de MRR por plano</h2>
          ${comp.map(c => {
            const w = Math.round((c.mrr_cents / maxMrr) * 100);
            return `<div class="sa-bar-row">
              <div class="sa-bar-head"><span><b>${esc(c.name)}</b> · ${c.active_count} ativa${c.active_count === 1 ? '' : 's'}</span><strong>${brl(c.mrr_cents)}</strong></div>
              <div class="sa-bar"><i style="width:${w}%"></i></div>
            </div>`;
          }).join('')}
        </section>
        <section class="sa-card sa-card-pad">
          <h2>Saúde da rede Tatame</h2>
          <ul class="sa-list">
            <li><span>Novas academias no período</span><b>${createdInPeriod}</b></li>
            <li><span>Academias em trial de 7 dias</span><b>${k.trialing}</b></li>
            <li><span>Total de alunos ativos na rede</span><b>${k.total_active_students ?? 0}</b></li>
            <li><span>Total de turmas ativas na rede</span><b>${k.total_active_classes ?? 0}</b></li>
            <li><span>Gateway de cobrança</span><b>${STATE.data.gateway?.configured ? 'Conectado (Live)' : 'Modo Sandbox'}</b></li>
          </ul>
        </section>
      </div>
      <section class="sa-card sa-card-pad" style="margin-top:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:10px">
          <div><h2 style="margin:0">Alertas operacionais</h2><span class="sa-muted" style="font-size:12.5px">Academias que exigem atenção proativa de retenção ou upgrade</span></div>
          <button type="button" class="sa-btn" id="sa-open-alerts">Ver academias com alerta (${alertCounts.total})</button>
        </div>
        <ul class="sa-list">
          <li><span>Trials prestes a expirar (≤ 2 dias)</span><b>${alertCounts.trial}</b></li>
          <li><span>Próximas do limite de alunos do plano (≥ 80%)</span><b>${alertCounts.limit}</b></li>
          <li><span>Sem atividade recente (&gt; 14 dias)</span><b>${alertCounts.inactive}</b></li>
        </ul>
      </section>`;
  }

  function renderAcademias() {
    const k = STATE.data.kpis, plans = STATE.data.plans || [];
    const q = STATE.q.trim().toLowerCase();
    const allAcads = STATE.data.academies || [];
    const withAlertsCount = allAcads.filter(a => academyAlerts(a, plans).length > 0).length;
    const items = allAcads.filter(a => {
      if (STATE.status === 'alerts' && academyAlerts(a, plans).length === 0) return false;
      else if (STATE.status !== 'all' && STATE.status !== 'alerts' && a.subscription_status !== STATE.status) return false;
      if (q && !`${a.name} ${a.slug} ${a.primary_modality || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const filters = [
      ['all', `Todas (${k.total_academies})`], ['alerts', `Alertas (${withAlertsCount})`], ['active', `Ativas (${k.active})`],
      ['trialing', `Trial 7d (${k.trialing})`], ['expired', `Expiradas (${k.expired})`], ['canceled', `Suspensas (${k.canceled})`]
    ];
    return `
      <div class="sa-top">
        <div><h1>Academias</h1><span class="sa-muted">Gestão de assinaturas, trials, planos e suporte por academia</span></div>
        <button type="button" class="sa-btn" id="sa-refresh">${STATE.loading ? 'Atualizando…' : 'Atualizar'}</button>
      </div>
      <section class="sa-card">
        <div class="sa-toolbar">
          <input type="search" id="sa-search" class="sa-search" placeholder="Buscar por academia, slug ou modalidade…" value="${esc(STATE.q)}">
          <div class="sa-filters">${filters.map(([v, l]) => `<button type="button" class="sa-chip${STATE.status === v ? ' active' : ''}" data-filter="${v}">${l}</button>`).join('')}</div>
        </div>
        ${items.length ? `<div class="sa-table-wrap"><table class="sa-table">
          <thead><tr><th>Academia &amp; Modalidade</th><th>Status / Plano</th><th>Trial</th><th>Operação</th><th>Última atividade</th><th>Ações de suporte</th></tr></thead>
          <tbody>${items.map(a => {
            const als = academyAlerts(a, plans);
            return `<tr>
            <td><strong>${esc(a.name)}</strong><br><span class="sa-muted" style="font-size:12px">${esc(a.slug)} · ${esc(a.primary_modality || 'Jiu-Jitsu')}</span>${als.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">${als.map(x => `<span class="sa-pill ${x.kind === 'trial' ? 'trialing' : 'expired'}" style="font-size:11px;padding:2px 7px">${esc(x.label)}</span>`).join('')}</div>` : ''}</td>
            <td><span class="sa-pill ${esc(a.subscription_status)}">${esc(STATUS_LABEL[a.subscription_status] || a.subscription_status)}</span> <span class="sa-muted">· ${esc(a.plan_name)}</span></td>
            <td>${a.subscription_status === 'trialing' ? `${a.days_remaining}d` : '—'}</td>
            <td>${a.active_students} alunos · ${a.active_classes || 0} turmas · ${a.active_staff || 0} eq.</td>
            <td class="sa-muted">${fmtDate(a.last_activity)}</td>
            <td><div class="sa-acts">
              <button type="button" class="sa-btn" data-detail="${esc(a.id)}">Detalhes</button>
              <select class="sa-select" data-plan-for="${esc(a.id)}">${plans.map(p => `<option value="${esc(p.code)}"${p.code === a.plan_code ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
              <button type="button" class="sa-btn primary" data-act="activate" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Ativar</button>
              ${a.plan_code === 'free' ? '' : `<select class="sa-select" data-days-for="${esc(a.id)}" aria-label="Dias de extensão"><option value="7">+7d</option><option value="14">+14d</option><option value="30">+30d</option></select>
              <button type="button" class="sa-btn" data-act="extend_trial" data-id="${esc(a.id)}" data-name="${esc(a.name)}" data-days="${a.days_remaining ?? 0}">Estender</button>`}
              <button type="button" class="sa-btn danger" data-act="suspend" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Suspender</button>
            </div></td>
          </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="sa-empty">Nenhuma academia encontrada para o filtro atual.</div>`}
      </section>`;
  }

  function renderPlans() {
    const c = STATE.cfg?.config;
    if (!c) return `<div class="sa-top"><h1>Planos &amp; Trial</h1></div><div class="sa-card sa-card-pad"><p class="sa-muted">Carregando…</p></div>`;
    const plans = STATE.cfg.plans || [];
    return `
      <form id="sa-cfg-form" data-cfg-sec="plans">
        <div class="sa-top">
          <div><h1>Planos &amp; Trial</h1><span class="sa-muted">Plano Gratuito, catálogo de planos pagos e cobrança</span></div>
          <button type="submit" class="sa-btn primary" ${STATE.savingCfg ? 'disabled' : ''}>${STATE.savingCfg ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
        <div class="sa-split">
          <div class="sa-split-info"><h2>Regras de entrada e cobrança</h2><p>Novas academias entram no Plano Gratuito. As configurações de teste são mantidas para a operação comercial.</p></div>
          <div class="sa-card sa-card-pad">
            <label class="sa-field"><span>Dias de teste grátis (trial)</span><input type="number" min="1" max="30" name="trial_days" value="${esc(c.plans.trial_days)}"></label>
            <label class="sa-field"><span>Plano padrão no trial</span><select name="default_plan">
              ${plans.map(p => `<option value="${esc(p.code)}"${p.code === c.plans.default_plan ? ' selected' : ''}>${esc(p.name)} (${brl(p.price_monthly_cents)}/mês)</option>`).join('')}
            </select></label>
            <div style="margin-top:8px;padding:12px;border-radius:8px;background:var(--bg);border:1px solid var(--border);font-size:13px">
              <b>Gateway SaaS / Pix:</b> ${STATE.cfg.gateway?.configured ? `Conectado (${esc(STATE.cfg.gateway.provider)})` : 'Modo Sandbox (configure BILLING_PROVIDER e BILLING_API_KEY na Cloudflare)'}
            </div>
          </div>
        </div>
      </form>
      <section class="sa-card sa-card-pad" style="margin-top:20px">
        <h2>Catálogo de planos Tatame</h2>
        <ul class="sa-list">${plans.map(p => `
          <li>
            <span><b>${esc(p.name)}</b> <span class="sa-muted">(${esc(p.code)} · até ${p.max_students} alunos)</span></span>
            <b>${brl(p.price_monthly_cents)}/mês · ${brl(p.price_yearly_monthly_cents || p.price_monthly_cents)}/mês (anual)</b>
          </li>`).join('')}</ul>
      </section>`;
  }

  function renderDomains() {
    const c = STATE.cfg?.config;
    if (!c) return `<div class="sa-top"><h1>Domínios &amp; Portais</h1></div><div class="sa-card sa-card-pad"><p class="sa-muted">Carregando…</p></div>`;
    const quickLinks = [
      ['App da Equipe (Admin & Professor)', 'https://tatame.madolio.com.br/'],
      ['Portal do Aluno & Família', 'https://tatame.madolio.com.br/aluno/'],
      ['Landing Page Oficial (/lp)', 'https://tatame.madolio.com.br/lp'],
      ['Cadastro Self-Service (Plano Gratuito)', 'https://tatame.madolio.com.br/#criar-academia'],
      ['Política de Privacidade (Lojas)', 'https://tatame.madolio.com.br/privacidade'],
      ['Termos de Uso (Lojas)', 'https://tatame.madolio.com.br/termos'],
      ['Suporte e Exclusão de Dados (Lojas)', 'https://tatame.madolio.com.br/suporte']
    ];
    return `
      <form id="sa-cfg-form" data-cfg-sec="domains">
        <div class="sa-top">
          <div><h1>Domínios &amp; Portais</h1><span class="sa-muted">Rotas oficiais do Tatame em produção e páginas legais das lojas</span></div>
          <button type="submit" class="sa-btn primary" ${STATE.savingCfg ? 'disabled' : ''}>${STATE.savingCfg ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
        <div class="sa-split">
          <div class="sa-split-info"><h2>Domínios configurados</h2><p>Endereços principais do App, da Landing Page (/lp) e do painel Super-Admin.</p></div>
          <div class="sa-card sa-card-pad">
            <label class="sa-field"><span>Domínio do App</span><input name="app_domain" value="${esc(c.domains.app_domain)}"></label>
            <label class="sa-field"><span>Domínio da Landing Page</span><input name="lp_domain" value="${esc(c.domains.lp_domain)}"></label>
            <label class="sa-field"><span>Domínio Super-Admin</span><input name="admin_domain" value="${esc(c.domains.admin_domain)}"></label>
            <label class="sa-field"><span>Upstream do proxy /lp</span><input name="lp_upstream_url" value="${esc(c.domains.lp_upstream_url)}"></label>
          </div>
        </div>
      </form>
      <section class="sa-card sa-card-pad" style="margin-top:20px">
        <h2>Atalhos de validação em produção</h2>
        <ul class="sa-list">${quickLinks.map(([t, u]) => `
          <li><span><b>${esc(t)}</b><br><span class="sa-muted" style="font-size:12px">${esc(u)}</span></span>
          <a class="sa-btn" href="${esc(u)}" target="_blank" rel="noopener noreferrer">Abrir</a></li>`).join('')}</ul>
      </section>`;
  }

  function renderStyle() {
    const c = STATE.cfg?.config;
    if (!c) return `<div class="sa-top"><h1>Identidade &amp; Suporte</h1></div><div class="sa-card sa-card-pad"><p class="sa-muted">Carregando…</p></div>`;
    return `
      <form id="sa-cfg-form" data-cfg-sec="style">
        <div class="sa-top">
          <div><h1>Identidade &amp; Suporte</h1><span class="sa-muted">Marca Tatame e canais oficiais de atendimento às academias</span></div>
          <button type="submit" class="sa-btn primary" ${STATE.savingCfg ? 'disabled' : ''}>${STATE.savingCfg ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
        <div class="sa-split">
          <div class="sa-split-info"><h2>Marca e atendimento</h2><p>Informações institucionais exibidas nas páginas legais e nos canais de suporte das lojas.</p></div>
          <div class="sa-card sa-card-pad">
            <label class="sa-field"><span>Nome da plataforma</span><input name="brand_name" value="${esc(c.style.brand_name)}"></label>
            <label class="sa-field"><span>Cor de destaque (hex)</span><input name="primary_color" value="${esc(c.style.primary_color)}"></label>
            <label class="sa-field"><span>E-mail de suporte</span><input name="support_email" value="${esc(c.style.support_email)}"></label>
            <label class="sa-field"><span>WhatsApp de suporte</span><input name="support_whatsapp" value="${esc(c.style.support_whatsapp)}"></label>
          </div>
        </div>
      </form>`;
  }

  function renderApp() {
    const content = STATE.page === 'indicadores' ? renderIndicadores()
      : STATE.page === 'academias' ? renderAcademias()
      : STATE.page === 'plans' ? renderPlans()
      : STATE.page === 'domains' ? renderDomains()
      : renderStyle();

    root.innerHTML = `<div class="sa-layout">
      <aside class="sa-side">
        <div class="sa-brand"><span class="sa-mark">T</span><div><b>Tatame</b><span>Super-Admin SaaS</span></div></div>
        <div class="sa-nav-group">
          <div class="sa-nav-label">Operação SaaS</div>
          <button type="button" class="sa-nav-btn${STATE.page === 'indicadores' ? ' active' : ''}" data-page="indicadores">Visão Geral</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'academias' ? ' active' : ''}" data-page="academias">Academias</button>
        </div>
        <div class="sa-nav-group">
          <div class="sa-nav-label">Plataforma Tatame</div>
          <button type="button" class="sa-nav-btn${STATE.page === 'plans' ? ' active' : ''}" data-page="plans">Planos &amp; Trial</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'domains' ? ' active' : ''}" data-page="domains">Domínios &amp; Portais</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'style' ? ' active' : ''}" data-page="style">Identidade &amp; Suporte</button>
        </div>
        <div class="sa-side-foot">
          <a class="sa-btn" href="https://tatame.madolio.com.br/" style="text-align:center">Abrir App Tatame</a>
          <button type="button" class="sa-btn danger" id="sa-logout">Trocar conta</button>
          <button type="button" class="sa-btn" id="sa-logout-all">Sair de todos os aparelhos</button>
        </div>
      </aside>
      <main class="sa-main">${content}</main>
    </div>`;

    document.getElementById('sa-logout').onclick = () => endConsoleSession(false);
    document.getElementById('sa-logout-all').onclick = () => endConsoleSession(true);
    root.querySelectorAll('[data-page]').forEach(b => b.onclick = async () => {
      STATE.page = b.dataset.page;
      if (['plans', 'domains', 'style'].includes(STATE.page) && !STATE.cfg) {
        const r = await api('GET', '/api/superadmin/config');
        if (r.ok) STATE.cfg = r.data;
      }
      renderApp();
    });
    root.querySelectorAll('[data-period]').forEach(b => b.onclick = () => { STATE.period = b.dataset.period; renderApp(); });
    const refBtn = document.getElementById('sa-refresh');
    if (refBtn) refBtn.onclick = load;
    const searchEl = document.getElementById('sa-search');
    if (searchEl) searchEl.oninput = e => { STATE.q = e.target.value; renderApp(); const inp = document.getElementById('sa-search'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } };
    root.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { STATE.status = b.dataset.filter; renderApp(); });
    root.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => openDetail(b.dataset.detail));
    const openAl = document.getElementById('sa-open-alerts');
    if (openAl) openAl.onclick = () => { STATE.page = 'academias'; STATE.status = 'alerts'; renderApp(); };
    root.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const id = b.dataset.id, act = b.dataset.act, name = b.dataset.name || 'academia';
      const planSel = root.querySelector(`[data-plan-for="${CSS.escape(id)}"]`);
      const planCode = planSel ? planSel.value : '';
      const planObj = (STATE.data?.plans || []).find(p => p.code === planCode);
      if (act === 'suspend' && !window.confirm(`Suspender a assinatura da academia "${name}"?`)) return;
      if (act === 'activate' && !window.confirm(`Confirmar ativação/troca de plano?\n\nAcademia: ${name}\nPlano: ${planObj ? `${planObj.name} (até ${planObj.max_students} alunos · ${brl(planObj.price_monthly_cents)}/mês)` : planCode}`)) return;
      const payload = { action: act };
      if (act === 'extend_trial') {
        const daysSel = root.querySelector(`[data-days-for="${CSS.escape(id)}"]`);
        const addDays = Number(daysSel ? daysSel.value : 7) || 7;
        const reason = window.prompt(`Estender trial de "${name}" em +${addDays} dias (atual: ${b.dataset.days || 0}d).\nInforme o motivo para auditoria:`, 'Suporte comercial / onboarding');
        if (reason === null) return;
        payload.days = addDays;
        payload.reason = reason.trim();
      }
      if (act === 'activate' && planSel) payload.plan_code = planSel.value;
      b.disabled = true;
      const r = await api('POST', `/api/superadmin/academies/${encodeURIComponent(id)}/action`, payload);
      if (!r.ok) { showToast(r.data.error || 'Erro ao executar ação.'); b.disabled = false; return; }
      showToast('Ação registrada em auditoria.');
      load();
    });
    const cfgForm = document.getElementById('sa-cfg-form');
    if (cfgForm) cfgForm.onsubmit = async e => {
      e.preventDefault();
      const sec = cfgForm.dataset.cfgSec;
      STATE.savingCfg = true; renderApp();
      const fd = new FormData(e.target);
      const secData = Object.fromEntries(fd.entries());
      const r = await api('PUT', '/api/superadmin/config', { section: sec, [sec]: secData });
      STATE.savingCfg = false;
      if (!r.ok) showToast(r.data.error || 'Erro ao salvar.');
      else { if (STATE.cfg) STATE.cfg.config = r.data.config; showToast('Alterações salvas e auditadas.'); }
      renderApp();
    };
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
    renderApp();
  }

  load();
})();
