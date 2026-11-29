/* =====================================================================
   TATAME — Plano e Assinatura SaaS (exclusivo Admin) + Pill de Trial
   Usa os componentes de web/ui-kit.css (.tk-card, .tk-badge, .tk-btn, .tk-tabs, .tk-alert).
   ===================================================================== */
'use strict';

(() => {
  const SUB = {
    data: null,
    loaded: false,
    loading: false,
    err: '',
    cycle: 'monthly', // 'monthly' | 'yearly'
    busyPlan: null,
    lastCheckout: null
  };

  const STATUS_META = {
    trialing: ['Teste grátis', 'pending'],
    active: ['Ativo', 'good'],
    past_due: ['Pagamento pendente', 'danger'],
    canceled: ['Cancelado', 'muted']
  };

  function brl(cents) {
    return (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  }

  function fmtDateBr(iso) {
    if (!iso) return '–';
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit', month: '2-digit', year: 'numeric'
      }).format(new Date(iso));
    } catch { return String(iso).slice(0, 10); }
  }

  function trialDaysText(days) {
    const d = Math.max(0, Number(days || 0));
    return d === 1 ? '1 dia restante' : `${d} dias restantes`;
  }

  // Banner/pill discreto no cabeçalho do Painel do Admin quando em trial
  window.renderTrialBanner = function () {
    if (!isAdmin()) return '';
    const ac = S.academyInfo;
    if (!ac || ac.subscription_status !== 'trialing') return '';
    const expired = !!ac.trial_expired;
    const label = expired
      ? 'Teste grátis encerrado'
      : `Teste grátis · ${trialDaysText(ac.trial_days_left)}`;
    return `<div class="tk-trial-bar" id="tk-trial-bar">
      <a class="tk-trial-pill${expired ? ' is-expired' : ''}" href="#assinatura" id="tk-trial-pill">
        <span class="tk-trial-dot" aria-hidden="true"></span>
        <span>${esc(label)}</span>
        <span aria-hidden="true">·</span>
        <span class="tk-trial-cta">Escolher plano</span>
      </a>
    </div>`;
  };

  async function subLoad(force = false) {
    if (!isAdmin()) return;
    if (SUB.loading) return;
    if (!force && SUB.loaded) return;
    SUB.loading = true;
    SUB.err = '';
    try {
      const d = await api('GET', '/api/admin/subscription');
      SUB.data = d;
      SUB.loaded = true;
      if (d && d.academy) S.academyInfo = d.academy;
    } catch (e) {
      SUB.err = e.message || 'Não foi possível carregar os dados do plano e assinatura.';
    } finally {
      SUB.loading = false;
      if (route()[0] === 'assinatura') render();
    }
  }

  async function selectPlan(planCode) {
    if (!isAdmin() || SUB.busyPlan) return;
    SUB.busyPlan = planCode;
    SUB.lastCheckout = null;
    if (route()[0] === 'assinatura') render();
    try {
      const res = await api('POST', '/api/admin/subscription/checkout', {
        plan_code: planCode,
        billing_cycle: SUB.cycle
      });
      SUB.lastCheckout = res;
      if (res.subscription) {
        SUB.data = res.subscription;
        if (res.subscription.academy) S.academyInfo = res.subscription.academy;
      }
      toast(res.message || 'Intenção de plano registrada.', 'success');
    } catch (e) {
      toast(e.message || 'Não foi possível preparar a troca de plano.', 'error');
    } finally {
      SUB.busyPlan = null;
      if (route()[0] === 'assinatura') render();
    }
  }

  window.subOnNav = function () {
    if (route()[0] !== 'assinatura') {
      SUB.loaded = false;
      SUB.err = '';
    }
  };

  VIEWS.assinatura = () => {
    if (!isAdmin()) {
      return {
        html: `<div class="top"><div><h1>Plano e Assinatura</h1></div></div>
          <div class="tk-alert error" role="alert">Acesso restrito: apenas administradores da academia podem visualizar e gerenciar o plano e a assinatura.</div>`
      };
    }
    if (!SUB.loaded && !SUB.loading && !SUB.err) subLoad();
    if (SUB.loading && !SUB.data) {
      return {
        html: `<div class="top"><div><h1>Plano e Assinatura</h1><div class="sub">Carregando status da assinatura…</div></div></div>
          <div class="tk-card"><span class="tk-skel tk-skel-line lg"></span><span class="tk-skel tk-skel-line" style="margin-top:10px"></span></div>`
      };
    }
    if (SUB.err && !SUB.data) {
      return {
        html: `<div class="top"><div><h1>Plano e Assinatura</h1></div></div>
          <div class="tk-error-state" role="alert"><span>${esc(SUB.err)}</span><button type="button" class="tk-btn secondary sm" data-sub-retry>Tentar novamente</button></div>`,
        after(el) {
          const btn = $('[data-sub-retry]', el);
          if (btn) btn.onclick = () => subLoad(true);
        }
      };
    }

    const d = SUB.data;
    const ac = d.academy;
    const curPlan = d.current_plan;
    const gw = d.gateway;
    const [stLabel, stCls] = STATUS_META[ac.subscription_status] || [ac.subscription_status, 'muted'];
    const isYearly = SUB.cycle === 'yearly';
    const intent = ac.pending_intent;
    const intentPlan = intent ? (d.plans || []).find(p => p.code === intent.plan_code) : null;

    const html = `<div class="sub-wrap">
      <div class="top sub-head-row">
        <div>
          <h1>Plano e Assinatura</h1>
          <div class="sub">Gerencie o ciclo da academia <b>${esc(ac.name)}</b> (${esc(ac.primary_modality)}).</div>
        </div>
        <span class="tk-badge ${stCls}">${esc(stLabel)}</span>
      </div>

      ${SUB.lastCheckout ? `<div class="tk-alert ${SUB.lastCheckout.charged ? 'ok' : 'warn'}" role="status">
        <div><b>${esc(SUB.lastCheckout.status_label || 'Solicitação registrada')}</b><br>${esc(SUB.lastCheckout.message)}</div>
      </div>` : ''}

      <div class="sub-summary-grid">
        <section class="tk-card">
          <div class="tk-card-head">
            <div>
              <div class="tk-eyebrow">Ciclo atual</div>
              <h2 class="tk-card-title" style="margin-top:4px">Plano ${esc(curPlan.name)} · ${ac.billing_cycle === 'yearly' ? 'Anual' : 'Mensal'}</h2>
            </div>
            <span class="tk-badge ${stCls}">${esc(stLabel)}</span>
          </div>
          <p class="tk-sub" style="margin:0">
            ${ac.subscription_status === 'trialing'
              ? (ac.trial_expired
                ? `Seu período de teste grátis encerrou em <b>${fmtDateBr(ac.trial_ends_at)}</b>. Escolha um plano abaixo para continuar.`
                : `Você está no teste grátis de 7 dias: <b>${esc(trialDaysText(ac.trial_days_left))}</b> (até <b>${fmtDateBr(ac.trial_ends_at)}</b>).`)
              : `Sua assinatura está com status <b>${esc(stLabel.toLowerCase())}</b> no plano <b>${esc(curPlan.name)}</b>.`}
          </p>
          <div class="sub-meta-list">
            <div class="sub-meta-box"><small>Alunos ativos</small><b>${n0(d.usage?.active_students)}</b></div>
            <div class="sub-meta-box"><small>Equipe ativa</small><b>${n0(d.usage?.active_staff)}</b></div>
            <div class="sub-meta-box"><small>Turmas ativas</small><b>${n0(d.usage?.active_classes)}</b></div>
          </div>
          ${intent ? `<div class="tk-card-foot">
            <span class="tk-sub">Intenção registrada: <b>${esc(intentPlan ? intentPlan.name : intent.plan_code)}</b> (${intent.billing_cycle === 'yearly' ? 'Anual' : 'Mensal'}) em ${fmtDateBr(intent.requested_at)}</span>
            <span class="tk-badge pending">Aguardando gateway</span>
          </div>` : ''}
        </section>

        <section class="tk-card">
          <div class="tk-card-head">
            <div>
              <div class="tk-eyebrow">Integração de cobrança</div>
              <h2 class="tk-card-title" style="margin-top:4px">${gw.configured ? 'Gateway conectado' : 'Modo demonstração'}</h2>
            </div>
            <span class="tk-badge ${gw.configured ? 'good' : 'pending'}">${gw.configured ? 'Configurado' : 'Sem BILLING_*'}</span>
          </div>
          <div class="tk-alert ${gw.configured ? 'ok' : 'warn'}" style="margin-top:6px">
            <div><b>${esc(gw.status_label)}</b><br>${esc(gw.message)}</div>
          </div>
          <p class="tk-muted" style="margin:10px 0 0">O Portal do Aluno e da Família permanece 100% somente leitura no financeiro — nenhuma cobrança de mensalidade online é exposta aos alunos.</p>
        </section>
      </div>

      <div class="sub-cycle-bar">
        <div>
          <div class="tk-eyebrow">Catálogo Tatame SaaS</div>
          <h2 class="tk-card-title" style="margin-top:3px">Escolha o plano ideal para sua academia</h2>
        </div>
        <div class="tk-tabs" role="tablist" aria-label="Periodicidade do plano">
          <button type="button" class="tk-tab${!isYearly ? ' is-active' : ''}" role="tab" aria-selected="${!isYearly}" data-sub-cycle="monthly">Mensal</button>
          <button type="button" class="tk-tab${isYearly ? ' is-active' : ''}" role="tab" aria-selected="${isYearly}" data-sub-cycle="yearly">Anual <span class="tk-badge good" style="margin-left:4px">-20%</span></button>
        </div>
      </div>

      <div class="sub-plans-grid">
        ${(d.plans || []).map(p => {
          const isCurrent = ac.plan_code === p.code && ac.subscription_status === 'active';
          const isPending = intent && intent.plan_code === p.code && intent.billing_cycle === SUB.cycle;
          const isBusy = SUB.busyPlan === p.code;
          const priceCents = isYearly ? p.price_yearly_monthly_cents : p.price_monthly_cents;
          const yearlyNote = isYearly ? `Cobrado anualmente (${brl(p.price_yearly_cents)}/ano)` : 'Sem fidelidade · cancele quando quiser';
          const ctaLabel = isBusy
            ? 'Registrando…'
            : isCurrent
              ? 'Plano atual'
              : isPending
                ? 'Intenção registrada'
                : (ac.subscription_status === 'trialing' ? `Escolher ${p.name}` : `Mudar para ${p.name}`);
          return `<article class="tk-card sub-plan-card${p.highlight ? ' is-highlight' : ''}${isCurrent ? ' is-current' : ''}">
            <div class="sub-plan-top">
              <div class="sub-plan-header">
                <h3 class="sub-plan-name">${esc(p.name)}</h3>
                ${isCurrent ? '<span class="tk-badge good">Atual</span>' : (p.badge ? `<span class="tk-badge accent">${esc(p.badge)}</span>` : '')}
              </div>
              <p class="tk-sub" style="margin:0">${esc(p.tagline)}</p>
              <div class="sub-price-row">
                <span class="sub-price-val">${brl(priceCents)}</span>
                <span class="sub-price-per">/mês</span>
              </div>
              <div class="sub-price-note">${esc(yearlyNote)}</div>
              <ul class="sub-features">
                ${(p.features || []).map(f => `<li>${I('check', 15)}<span>${esc(f)}</span></li>`).join('')}
              </ul>
            </div>
            <div class="sub-plan-foot">
              <button type="button" class="tk-btn ${p.highlight ? 'primary' : 'secondary'}" data-sub-pick="${esc(p.code)}" ${isCurrent || isBusy ? 'disabled' : ''}>
                ${isBusy ? '<span class="tk-spin" aria-hidden="true"></span>' : ''}${esc(ctaLabel)}
              </button>
            </div>
          </article>`;
        }).join('')}
      </div>
    </div>`;

    return {
      html,
      after(el) {
        $$('[data-sub-cycle]', el).forEach(btn => {
          btn.onclick = () => {
            SUB.cycle = btn.dataset.subCycle === 'yearly' ? 'yearly' : 'monthly';
            render();
          };
        });
        $$('[data-sub-pick]', el).forEach(btn => {
          btn.onclick = () => selectPlan(btn.dataset.subPick);
        });
      }
    };
  };
})();
