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
  const STATUS_LABEL = { active: 'Ativa', trialing: 'Trial', expired: 'Expirada', past_due: 'Atrasada', canceled: 'Suspensa' };

  const STATE = {
    page: 'indicadores', // 'indicadores' | 'style' | 'domains' | 'scripts' | 'plans' | 'clientes' | 'ofertas'
    subTab: 'geral',
    period: '30',
    offerTab: 'ativos',  // 'ativos' | 'expirados' | 'planos'
    offerQ: '',
    data: null,
    cfg: null,
    q: '',
    status: 'all',
    loading: false,
    savingCfg: false,
    detail: null,
    detailLoading: false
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
    document.getElementById('sa-logout').onclick = async () => { await api('POST', '/api/logout', {}); renderLogin(); };
  }

  function renderDrawer() {
    const old = document.querySelector('.sa-drawer-bg');
    if (old) old.remove();
    if (!STATE.detail && !STATE.detailLoading) return;
    const bg = document.createElement('div');
    bg.className = 'sa-drawer-bg';
    if (STATE.detailLoading) {
      bg.innerHTML = `<aside class="sa-drawer"><p class="sa-muted">Carregando detalhes da conta…</p></aside>`;
    } else {
      const d = STATE.detail, a = d.academy;
      bg.innerHTML = `<aside class="sa-drawer" aria-label="Detalhes da conta">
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
      if (e.target === bg || e.target.id === 'sa-close-drawer') { STATE.detail = null; STATE.detailLoading = false; bg.remove(); }
    });
    document.body.appendChild(bg);
  }

  async function openDetail(id) {
    STATE.detail = null; STATE.detailLoading = true; renderDrawer();
    const r = await api('GET', `/api/superadmin/academies/${encodeURIComponent(id)}`);
    STATE.detailLoading = false;
    if (!r.ok) { showToast(r.data.error || 'Erro ao carregar detalhes.'); renderDrawer(); return; }
    STATE.detail = r.data; renderDrawer();
  }

  function renderIndicadores() {
    const k = STATE.data.kpis, comp = STATE.data.composition || [], list = STATE.data.academies || [];
    const days = STATE.period === 'all' ? null : Number(STATE.period);
    const cutoff = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
    const createdInPeriod = cutoff ? list.filter(a => a.created_at >= cutoff).length : list.length;
    const maxMrr = Math.max(1, ...comp.map(c => c.mrr_cents));

    return `
      <div class="sa-top">
        <div><h1>Visão Geral</h1><span class="sa-muted">Resumo do período (${days ? `últimos ${days} dias` : 'todo o histórico'})</span></div>
        <div class="sa-filters">
          ${[['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['all', 'Tudo']].map(([v, l]) =>
            `<button type="button" class="sa-chip${STATE.period === v ? ' active' : ''}" data-period="${v}">${l}</button>`).join('')}
        </div>
      </div>
      <section class="sa-kpis">
        <div class="sa-kpi accent"><span>Receita Recorrente (MRR)</span><strong>${brl(k.mrr_cents)}</strong><small>${k.active} pagantes ativos</small></div>
        <div class="sa-kpi"><span>Clientes ativos</span><strong>${k.active}</strong><small>${k.total_academies} academias no total</small></div>
        <div class="sa-kpi"><span>Ticket médio</span><strong>${brl(k.ticket_medio_cents || 0)}</strong><small>MRR / clientes ativos</small></div>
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
          <h2>Resumo operacional</h2>
          <ul class="sa-list">
            <li><span>Novas academias no período</span><b>${createdInPeriod}</b></li>
            <li><span>Em período de trial (7 dias)</span><b>${k.trialing}</b></li>
            <li><span>Trials expirados aguardando ação</span><b>${k.expired}</b></li>
            <li><span>Gateway de pagamento</span><b>${STATE.data.gateway?.configured ? 'Conectado (Live)' : 'Modo Sandbox'}</b></li>
          </ul>
        </section>
      </div>`;
  }

  function renderClientes() {
    const k = STATE.data.kpis, plans = STATE.data.plans || [];
    const q = STATE.q.trim().toLowerCase();
    const items = (STATE.data.academies || []).filter(a => {
      if (STATE.status !== 'all' && a.subscription_status !== STATE.status) return false;
      if (q && !`${a.name} ${a.slug} ${a.primary_modality || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const filters = [
      ['all', `Todas (${k.total_academies})`], ['active', `Ativas (${k.active})`],
      ['trialing', `Trial (${k.trialing})`], ['expired', `Expiradas (${k.expired})`], ['canceled', `Suspensas (${k.canceled})`]
    ];
    return `
      <div class="sa-top">
        <div><h1>Clientes e Usuários</h1><span class="sa-muted">Encontre academias por nome, slug/domínio ou modalidade</span></div>
        <button type="button" class="sa-btn" id="sa-refresh">${STATE.loading ? 'Atualizando…' : 'Atualizar'}</button>
      </div>
      <section class="sa-card">
        <div class="sa-toolbar">
          <input type="search" id="sa-search" class="sa-search" placeholder="Encontrar por nome, slug ou modalidade…" value="${esc(STATE.q)}">
          <div class="sa-filters">${filters.map(([v, l]) => `<button type="button" class="sa-chip${STATE.status === v ? ' active' : ''}" data-filter="${v}">${l}</button>`).join('')}</div>
        </div>
        ${items.length ? `<div class="sa-table-wrap"><table class="sa-table">
          <thead><tr><th>Conta / Academia</th><th>Status / Plano</th><th>Dias</th><th>Base</th><th>Última atividade</th><th>Ações</th></tr></thead>
          <tbody>${items.map(a => `<tr>
            <td><strong>${esc(a.name)}</strong><br><span class="sa-muted" style="font-size:12px">${esc(a.slug)}</span></td>
            <td><span class="sa-pill ${esc(a.subscription_status)}">${esc(STATUS_LABEL[a.subscription_status] || a.subscription_status)}</span> <span class="sa-muted">· ${esc(a.plan_name)}</span></td>
            <td>${a.subscription_status === 'trialing' ? `${a.days_remaining}d` : '—'}</td>
            <td>${a.active_students} alunos · ${a.active_staff || 0} eq.</td>
            <td class="sa-muted">${fmtDate(a.last_activity)}</td>
            <td><div class="sa-acts">
              <button type="button" class="sa-btn" data-detail="${esc(a.id)}">Detalhes da conta</button>
              <select class="sa-select" data-plan-for="${esc(a.id)}">${plans.map(p => `<option value="${esc(p.code)}"${p.code === a.plan_code ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
              <button type="button" class="sa-btn primary" data-act="activate" data-id="${esc(a.id)}">Ativar</button>
              <button type="button" class="sa-btn" data-act="extend_trial" data-id="${esc(a.id)}">+7d</button>
              <button type="button" class="sa-btn danger" data-act="suspend" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Suspender</button>
            </div></td>
          </tr>`).join('')}</tbody>
        </table></div>` : `<div class="sa-empty">Nenhuma conta encontrada para o filtro atual.</div>`}
      </section>`;
  }

  function renderOfertas() {
    const c = STATE.cfg?.config;
    const plans = STATE.data.plans || [];
    const baseLinks = [
      { title: 'Cadastro Trial 7 dias', url: 'https://tatame.madolio.com.br/#criar-academia', status: 'ativos' },
      { title: 'Landing Page Oficial (/lp)', url: 'https://tatame.madolio.com.br/lp', status: 'ativos' },
      { title: 'Portal do Aluno (/aluno/)', url: 'https://tatame.madolio.com.br/aluno/', status: 'ativos' },
      { title: 'Política de Privacidade', url: 'https://tatame.madolio.com.br/privacidade', status: 'ativos' },
      { title: 'Termos de Uso', url: 'https://tatame.madolio.com.br/termos', status: 'ativos' },
      { title: 'Suporte e Exclusão', url: 'https://tatame.madolio.com.br/suporte', status: 'ativos' }
    ];
    const q = STATE.offerQ.trim().toLowerCase();
    const filteredLinks = baseLinks.filter(l => l.status === STATE.offerTab && (!q || `${l.title} ${l.url}`.toLowerCase().includes(q)));

    return `
      <div class="sa-top">
        <div><h1>Ofertas</h1><span class="sa-muted">Links de aquisição, campanhas e planos públicos</span></div>
      </div>
      <div class="sa-subtabs">
        ${[['ativos', 'Links ativos'], ['expirados', 'Links expirados'], ['planos', 'Planos e oferta principal']].map(([v, l]) =>
          `<button type="button" class="sa-subtab${STATE.offerTab === v ? ' active' : ''}" data-offertab="${v}">${l}</button>`).join('')}
      </div>
      ${STATE.offerTab === 'planos' ? `
        <form id="sa-cfg-form" data-cfg-sec="offers" class="sa-split">
          <div class="sa-split-info"><h2>Oferta e CTA principal</h2><p>Configure o banner promocional e o link principal de conversão exibidos nas campanhas.</p></div>
          <div class="sa-card sa-card-pad">
            <label class="sa-field"><span>Banner promocional</span><input name="promo_banner" value="${esc(c?.offers?.promo_banner || '')}" placeholder="Ex.: 20% OFF no plano anual"></label>
            <label class="sa-field"><span>Texto do CTA principal</span><input name="cta_label" value="${esc(c?.offers?.cta_label || '')}"></label>
            <label class="sa-field"><span>URL do CTA principal</span><input name="cta_url" value="${esc(c?.offers?.cta_url || '')}"></label>
            <div style="display:flex;justify-content:flex-end"><button type="submit" class="sa-btn primary" ${STATE.savingCfg ? 'disabled' : ''}>${STATE.savingCfg ? 'Salvando…' : 'Salvar alterações'}</button></div>
          </div>
        </form>
        <div class="sa-card sa-card-pad" style="margin-top:18px">
          <h2>Tabela de planos ativos</h2>
          <ul class="sa-list">${plans.map(p => `<li><span><b>${esc(p.name)}</b> <span class="sa-muted">(${esc(p.code)})</span></span><b>${brl(p.price_monthly_cents)}/mês · ${brl(p.price_yearly_monthly_cents || p.price_monthly_cents)}/mês anual</b></li>`).join('')}</ul>
        </div>
      ` : `
        <section class="sa-card">
          <div class="sa-toolbar">
            <input type="search" id="sa-offer-search" class="sa-search" placeholder="Encontrar links…" value="${esc(STATE.offerQ)}">
          </div>
          ${filteredLinks.length ? `<div class="sa-table-wrap"><table class="sa-table">
            <thead><tr><th>Link</th><th>URL</th><th>Status</th><th>Ação</th></tr></thead>
            <tbody>${filteredLinks.map(l => `<tr>
              <td><strong>${esc(l.title)}</strong></td>
              <td class="sa-muted">${esc(l.url)}</td>
              <td><span class="sa-pill active">Ativo</span></td>
              <td><a class="sa-btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Abrir</a></td>
            </tr>`).join('')}</tbody>
          </table></div>` : `<div class="sa-empty">Nenhum link ${STATE.offerTab === 'expirados' ? 'expirado' : 'encontrado'}.</div>`}
        </section>
      `}`;
  }

  function renderCfgPage(sec) {
    const c = STATE.cfg?.config;
    if (!c) return `<div class="sa-top"><h1>Carregando…</h1></div>`;
    const meta = {
      style: { title: 'Configurações de Estilo', info: 'Estilos gerais', desc: 'Identidade visual, nome da marca e canais de suporte aplicados na plataforma.' },
      domains: { title: 'Domínios e E-mail', info: 'Links da plataforma e e-mail', desc: 'Domínios oficiais (App, LP e Super-Admin) e remetente de comunicação.' },
      scripts: { title: 'Javascript e CSS', info: 'Códigos de JavaScript & CSS', desc: 'Snippets de analytics, chat ou estilos customizados salvos com auditoria.' },
      plans: { title: 'Contratação e Planos', info: 'Geral e pagamento', desc: 'Regras de trial (7 dias), plano padrão e status do gateway de cobrança.' }
    }[sec];

    let fields = '';
    if (sec === 'style') {
      fields = `
        <label class="sa-field"><span>Nome da empresa / plataforma *</span><input name="brand_name" value="${esc(c.style.brand_name)}"></label>
        <label class="sa-field"><span>Cor primária dos botões (hex)</span><input name="primary_color" value="${esc(c.style.primary_color)}"></label>
        <label class="sa-field"><span>E-mail de suporte</span><input name="support_email" value="${esc(c.style.support_email)}"></label>
        <label class="sa-field"><span>WhatsApp de suporte</span><input name="support_whatsapp" value="${esc(c.style.support_whatsapp)}"></label>`;
    } else if (sec === 'domains') {
      fields = `
        <label class="sa-field"><span>Domínio do App</span><input name="app_domain" value="${esc(c.domains.app_domain)}"></label>
        <label class="sa-field"><span>Domínio da Landing Page</span><input name="lp_domain" value="${esc(c.domains.lp_domain)}"></label>
        <label class="sa-field"><span>Domínio do Super-Admin</span><input name="admin_domain" value="${esc(c.domains.admin_domain)}"></label>
        <label class="sa-field"><span>Upstream do proxy /lp</span><input name="lp_upstream_url" value="${esc(c.domains.lp_upstream_url)}"></label>`;
    } else if (sec === 'scripts') {
      fields = `
        <label class="sa-field"><span>Snippet de &lt;head&gt; (JavaScript / Analytics)</span><textarea name="head_snippet">${esc(c.scripts.head_snippet)}</textarea></label>
        <label class="sa-field"><span>CSS customizado global</span><textarea name="custom_css">${esc(c.scripts.custom_css)}</textarea></label>`;
    } else {
      fields = `
        <label class="sa-field"><span>Dias de teste grátis (trial)</span><input type="number" min="1" max="30" name="trial_days" value="${esc(c.plans.trial_days)}"></label>
        <label class="sa-field"><span>Plano padrão no trial</span><select name="default_plan">
          ${(STATE.cfg.plans || []).map(p => `<option value="${esc(p.code)}"${p.code === c.plans.default_plan ? ' selected' : ''}>${esc(p.name)} (${brl(p.price_monthly_cents)}/mês)</option>`).join('')}
        </select></label>
        <div style="margin-top:8px;padding:12px;border-radius:8px;background:var(--bg);border:1px solid var(--border);font-size:13px">
          <b>Gateway de pagamento:</b> ${STATE.cfg.gateway?.configured ? `Conectado (${esc(STATE.cfg.gateway.provider)})` : 'Modo Sandbox (configure BILLING_PROVIDER e BILLING_API_KEY na Cloudflare para produção)'}
        </div>`;
    }

    return `
      <form id="sa-cfg-form" data-cfg-sec="${sec}">
        <div class="sa-top">
          <div><h1>${meta.title}</h1></div>
          <button type="submit" class="sa-btn primary" ${STATE.savingCfg ? 'disabled' : ''}>${STATE.savingCfg ? 'Salvando…' : 'Salvar alterações'}</button>
        </div>
        <div class="sa-split">
          <div class="sa-split-info"><h2>${meta.info}</h2><p>${meta.desc}</p></div>
          <div class="sa-card sa-card-pad">${fields}</div>
        </div>
      </form>`;
  }

  function renderApp() {
    const content = STATE.page === 'indicadores' ? renderIndicadores()
      : STATE.page === 'clientes' ? renderClientes()
      : STATE.page === 'ofertas' ? renderOfertas()
      : renderCfgPage(STATE.page);

    root.innerHTML = `<div class="sa-layout">
      <aside class="sa-side">
        <div class="sa-brand"><span class="sa-mark">T</span><div><b>Tatame</b><span>Super-Admin SaaS</span></div></div>
        <div class="sa-nav-group">
          <div class="sa-nav-label">Indicadores</div>
          <button type="button" class="sa-nav-btn${STATE.page === 'indicadores' ? ' active' : ''}" data-page="indicadores">Visão Geral</button>
        </div>
        <div class="sa-nav-group">
          <div class="sa-nav-label">Configurações</div>
          <button type="button" class="sa-nav-btn${STATE.page === 'style' ? ' active' : ''}" data-page="style">Configurações de Estilo</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'domains' ? ' active' : ''}" data-page="domains">Domínios e E-mail</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'scripts' ? ' active' : ''}" data-page="scripts">Javascript e CSS</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'plans' ? ' active' : ''}" data-page="plans">Contratação e Planos</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'clientes' ? ' active' : ''}" data-page="clientes">Clientes e Usuários</button>
          <button type="button" class="sa-nav-btn${STATE.page === 'ofertas' ? ' active' : ''}" data-page="ofertas">Ofertas</button>
        </div>
        <div class="sa-side-foot">
          <a class="sa-btn" href="/" style="text-align:center">Abrir painel do App</a>
          <button type="button" class="sa-btn danger" id="sa-logout">Sair</button>
        </div>
      </aside>
      <main class="sa-main">${content}</main>
    </div>`;

    document.getElementById('sa-logout').onclick = async () => { await api('POST', '/api/logout', {}); renderLogin(); };
    root.querySelectorAll('[data-page]').forEach(b => b.onclick = async () => {
      STATE.page = b.dataset.page;
      if (['style', 'domains', 'scripts', 'plans', 'ofertas'].includes(STATE.page) && !STATE.cfg) {
        const r = await api('GET', '/api/superadmin/config');
        if (r.ok) STATE.cfg = r.data;
      }
      renderApp();
    });
    root.querySelectorAll('[data-period]').forEach(b => b.onclick = () => { STATE.period = b.dataset.period; renderApp(); });
    root.querySelectorAll('[data-offertab]').forEach(b => b.onclick = () => { STATE.offerTab = b.dataset.offertab; renderApp(); });
    const refBtn = document.getElementById('sa-refresh');
    if (refBtn) refBtn.onclick = load;
    const searchEl = document.getElementById('sa-search');
    if (searchEl) searchEl.oninput = e => { STATE.q = e.target.value; renderApp(); const inp = document.getElementById('sa-search'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } };
    const offerSearch = document.getElementById('sa-offer-search');
    if (offerSearch) offerSearch.oninput = e => { STATE.offerQ = e.target.value; renderApp(); const inp = document.getElementById('sa-offer-search'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } };
    root.querySelectorAll('[data-filter]').forEach(b => b.onclick = () => { STATE.status = b.dataset.filter; renderApp(); });
    root.querySelectorAll('[data-detail]').forEach(b => b.onclick = () => openDetail(b.dataset.detail));
    root.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      const id = b.dataset.id, act = b.dataset.act;
      if (act === 'suspend' && !window.confirm(`Suspender a assinatura de "${b.dataset.name}"?`)) return;
      const planSel = root.querySelector(`[data-plan-for="${CSS.escape(id)}"]`);
      const payload = { action: act };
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
