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
      if (d.academy?.plan_code !== S.academyInfo?.plan_code) await refresh();
      else if (d.academy) S.academyInfo = d.academy;
    } catch (e) {
      SUB.err = e.message || 'Não foi possível carregar os dados do plano e assinatura.';
    } finally {
      SUB.loading = false;
      if (route()[0] === 'assinatura') render();
    }
  }

  let sdkLoad;
  function loadAbacatePay() {
    if (window.AbacatePay?.create) return Promise.resolve(window.AbacatePay);
    sdkLoad ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://abacatepay.com/abacatepay.js';
      const fail = () => {
        script.remove();
        reject(new Error('Não foi possível carregar o formulário da AbacatePay.'));
      };
      script.onload = () => window.AbacatePay?.create ? resolve(window.AbacatePay) : fail();
      script.onerror = fail;
      document.head.appendChild(script);
    }).catch(error => { sdkLoad = null; throw error; });
    return sdkLoad;
  }

  async function openAbacatePayDev(planCode, cycle) {
    const plan = SUB.data.plans.find(item => item.code === planCode);
    if (!plan || plan.code === 'free') return;
    const amount = cycle === 'yearly' ? plan.price_yearly_cents : plan.price_monthly_cents;
    let checkout, closed = false, ready = false, canTokenize = false, busy = false, finished = false;
    let request, customer;
    const dialog = sheet(`${sheetHead('Pagamento de teste · AbacatePay')}
      <p>${esc(plan.name)} · ${brl(amount)} · ${cycle === 'yearly' ? 'Total anual' : 'Mensal'}</p>
      <p class="muted small">Use apenas os dados de teste. A assinatura da academia continua como está.</p>
      <form class="stack" id="sub-dev-card-form">
        <label class="field"><span>Nome</span><input class="input" name="name" required minlength="2" maxlength="100"></label>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="email" required></label>
        <label class="field"><span>CPF ou CNPJ</span><input class="input" name="taxId" inputmode="numeric" required maxlength="18"></label>
        <label class="field"><span>Celular com DDD</span><input class="input" type="tel" name="cellphone" required maxlength="22"></label>
        <div id="sub-dev-card" style="background:#fff;border-radius:12px;padding:12px"></div>
        <p class="small" role="status" aria-live="polite">Carregando formulário do cartão…</p>
        <button type="submit" class="btn primary full" disabled>Pagar ${brl(amount)} em DEV</button>
      </form>`, { onClose() { closed = true; checkout?.destroy(); } });
    const form = dialog.querySelector('form');
    const pay = form.querySelector('button');
    const message = form.querySelector('[role=status]');
    const updateButton = () => { pay.disabled = !ready || !canTokenize || busy || finished; };
    const onError = error => {
      if (closed) return;
      message.textContent = error?.code === 'THREE_DS_FAILED'
        ? 'A autenticação do cartão não foi concluída. Tente novamente.'
        : error?.code === 'NETWORK'
          ? 'A conexão falhou ao preparar o cartão. Confira a internet e tente novamente.'
        : 'Não foi possível preparar o cartão de teste. Confira os dados e tente novamente.';
    };
    const charge = async result => {
      if (!result?.token) { onError(); return; }
      try {
        const payment = await api('POST', '/api/admin/subscription/abacatepay-dev', {
          token: result.token, customer, amount, plan_code: plan.code, billing_cycle: cycle
        });
        const approved = ['APPROVED', 'PAID'].includes(payment.status);
        finished = approved || ['PENDING', 'PROCESSING', 'AUTHORIZED'].includes(payment.status);
        message.textContent = approved
          ? 'Pagamento DEV aprovado.'
          : finished ? 'Pagamento DEV em processamento. Confira o resultado no painel da AbacatePay.'
            : 'Pagamento DEV encerrado sem aprovação. Confira os dados antes de tentar novamente.';
      } catch (error) {
        const connectionLost = error.status === 0;
        finished = connectionLost || error.data?.code === 'CHECKOUT_STATUS_UNKNOWN';
        message.textContent = connectionLost
          ? 'A conexão caiu. Confira a cobrança no painel DEV antes de tentar novamente.'
          : error.message;
      }
    };
    const onSuccess = result => {
      if (!closed && busy && !request) request = charge(result);
    };
    try {
      const sdk = await loadAbacatePay();
      if (closed) return;
      checkout = sdk.create({
        publicKey: 'pk_RLfnmrWHmK5dcynsPDJ03zGF', amount,
        onCardChange(state) { canTokenize = state.canTokenize; updateButton(); },
        onSuccess, onError
      });
      await checkout.mount(form.querySelector('#sub-dev-card'));
      if (closed) { checkout.destroy(); return; }
      ready = true;
      message.textContent = 'Confira os dados e pague com o cartão de teste.';
      updateButton();
    } catch {
      if (!closed) message.textContent = 'O formulário do cartão está indisponível. Feche esta tela e tente novamente.';
      return;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy || finished) return;
      if (!ready || !checkout.canTokenize) { onError(); return; }
      busy = true;
      request = null;
      customer = Object.fromEntries(new FormData(form));
      updateButton();
      message.textContent = 'Processando pagamento de teste…';
      try {
        onSuccess(await checkout.tokenize(customer));
        await request;
      } catch (error) {
        onError(error);
      } finally {
        customer = null;
        busy = false;
        canTokenize = checkout.canTokenize;
        updateButton();
      }
    };
  }

  async function selectPlan(planCode) {
    if (!isAdmin() || SUB.busyPlan) return;
    if (SUB.data?.abacatepay_dev) return openAbacatePayDev(planCode, SUB.cycle);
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
        if (res.subscription.academy?.plan_code !== S.academyInfo?.plan_code) await refresh();
      }
      toast(res.message || 'Intenção de plano registrada.', 'success');
    } catch (e) {
      toast(e.message || 'Não foi possível preparar a troca de plano.', 'error');
    } finally {
      SUB.busyPlan = null;
      if (route()[0] === 'assinatura') render();
    }
  }

  async function sandboxActivate(planCode, cycle) {
    if (!isAdmin() || SUB.busyPlan) return;
    SUB.busyPlan = planCode;
    if (route()[0] === 'assinatura') render();
    try {
      const res = await api('POST', '/api/admin/subscription/sandbox-activate', {
        plan_code: planCode,
        billing_cycle: cycle || SUB.cycle
      });
      SUB.lastCheckout = res;
      if (res.subscription) {
        SUB.data = res.subscription;
        if (res.subscription.academy) S.academyInfo = res.subscription.academy;
      }
      toast(res.message || 'Assinatura ativada em modo sandbox.', 'success');
    } catch (e) {
      toast(e.message || 'Não foi possível ativar o plano em sandbox.', 'error');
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

      ${ac.subscription_status === 'trialing' && (ac.trial_expired || Number(ac.trial_days_left || 0) <= 3) ? `<div class="tk-alert ${ac.trial_expired ? 'error' : 'warn'}" role="status">
        <div><b>${ac.trial_expired ? 'Período de teste encerrado' : `Seu teste grátis vence em ${esc(trialDaysText(ac.trial_days_left))}`}</b><br>Escolha um plano abaixo para manter sua academia ativa sem interrupções.</div>
      </div>` : ''}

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
            ${ac.plan_code === 'free' ? 'Até 40 alunos ativos e chamada, sem prazo de expiração.' : ac.subscription_status === 'trialing'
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
            <div style="display:flex;gap:8px;align-items:center">
              <span class="tk-badge pending">Aguardando gateway</span>
              ${gw.sandbox_enabled ? `<button type="button" class="tk-btn primary sm" data-sub-sandbox="${esc(intent.plan_code)}" data-sub-sb-cycle="${esc(intent.billing_cycle)}">Ativar agora (Sandbox)</button>` : ''}
            </div>
          </div>` : ''}
        </section>

        ${gw.configured ? `<section class="tk-card">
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
          <p class="tk-muted" style="margin:10px 0 0">Os alunos e responsáveis podem pagar mensalidades via Pix diretamente no Portal, com baixa automática via webhook.</p>
        </section>` : ''}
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
          const yearlyNote = p.code === 'free' ? 'Sem cartão e sem prazo' : isYearly ? `Cobrado anualmente (${brl(p.price_yearly_cents)}/ano)` : 'Sem fidelidade · cancele quando quiser';
          const ctaLabel = d.abacatepay_dev && !isCurrent && p.code !== 'free' ? 'Testar pagamento com cartão' : isBusy
            ? 'Registrando…'
            : isCurrent
              ? 'Plano atual'
              : p.code === 'free' ? 'Plano de entrada' : isPending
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
              <button type="button" class="tk-btn ${p.highlight ? 'primary' : 'secondary'}" data-sub-pick="${esc(p.code)}" ${isCurrent || isBusy || p.code === 'free' ? 'disabled' : ''}>
                ${isBusy ? '<span class="tk-spin" aria-hidden="true"></span>' : ''}${esc(ctaLabel)}
              </button>
            </div>
          </article>`;
        }).join('')}
      </div>

      <section class="tk-card" style="margin-top:20px" aria-label="Histórico de assinatura e renovações">
        <div class="tk-card-head">
          <div>
            <div class="tk-eyebrow">Histórico</div>
            <h2 class="tk-card-title" style="margin-top:3px">Cobranças, ativações e renovações</h2>
          </div>
          <span class="tk-badge muted">${(d.history || []).length} registro${(d.history || []).length === 1 ? '' : 's'}</span>
        </div>
        ${(d.history || []).length ? `<ul style="list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:8px">
          ${d.history.map(h => {
            const labels = {
              academy_registered: 'Academia cadastrada',
              subscription_checkout_intent: 'Solicitação de plano registrada',
              subscription_activated: 'Assinatura ativada / renovada',
              superadmin_activate: 'Assinatura ativada pelo suporte',
              superadmin_extend_trial: 'Trial estendido (+7 dias)',
              superadmin_suspend: 'Assinatura suspensa'
            };
            const det = h.detail ? [h.detail.plano ? `plano ${h.detail.plano}` : '', h.detail.ciclo ? h.detail.ciclo : '', h.detail.modo ? `(${h.detail.modo})` : ''].filter(Boolean).join(' · ') : '';
            return `<li style="display:flex;justify-content:space-between;gap:12px;padding:8px 10px;border-radius:8px;background:rgba(255,255,255,0.03);font-size:13.5px">
              <span><b>${esc(labels[h.event] || h.event)}</b>${det ? ` <span class="tk-muted">· ${esc(det)}</span>` : ''}</span>
              <span class="tk-muted">${fmtDateBr(h.at)}</span>
            </li>`;
          }).join('')}
        </ul>` : '<p class="tk-muted" style="margin:8px 0 0">Nenhum evento de assinatura registrado ainda.</p>'}
      </section>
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
        $$('[data-sub-sandbox]', el).forEach(btn => {
          btn.onclick = () => sandboxActivate(btn.dataset.subSandbox, btn.dataset.subSbCycle);
        });
      }
    };
  };
})();
