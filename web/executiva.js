// Home Executiva do administrador (Painel). O professor continua com o Painel operacional (chamada, Minhas aulas hoje).
// Topo: 4 indicadores do negócio (Receita do mês, Inadimplência, Base & Retenção, Frequência & Operação); depois as Ações
// gerenciais (alertas consolidados, cada um leva à tela que resolve) e o gráfico Recebido x Em aberto dos últimos 6 meses.
// Só LÊ rotas que já existem: /api/fin/overview, /api/stock/overview, /api/admin/invites e /api/checkin/requests (todas
// recusam o professor no servidor; aqui ele nem pede). Base, retenção e frequência vêm do S.dashboard (o mesmo at_risk do Radar).
// Cada bloco carrega sozinho: um módulo indisponível (501) ou com erro mostra o aviso no próprio cartão, sem derrubar a home.

const EX = { seq: 0 };
const exBrl = c => (typeof brl === 'function' ? brl(c) : 'R$ ' + ((c || 0) / 100).toFixed(2).replace('.', ','));
// Valor compacto para eixos e cartões estreitos: R$ 12,3 mil.
const exBrlShort = c => { const v = (c || 0) / 100; return v >= 1000 ? `R$ ${(v / 1000).toFixed(1).replace('.', ',')} mil` : exBrl(c); };
const exPl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const exPct = (a, b) => b > 0 ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : 0;
const EX_MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const exMonth = m => EX_MES[+m.slice(5, 7) - 1] + (m.slice(5, 7) === '01' ? `/${m.slice(2, 4)}` : '');
const exSkel = (h = 40) => `<div class="skeleton" style="height:${h}px;margin-top:8px"></div>`;

function exPanel() {
  if (!isAdmin()) return '';
  const K = S.dashboard.kpis, base = K.attendance_last_week_same_period;
  const dWeek = base ? Math.round((K.attendance_this_week - base) / base * 100) : null;
  return `<section class="ex" aria-label="Indicadores do negócio">
    <div id="ex-onboarding"></div>
    <div class="ex-kpis">
      <a class="ex-kpi" href="#financeiro" data-k="receita" aria-label="Receita do mês: abrir o Financeiro">
        <div class="ex-k">${I('money', 15)} Receita do mês</div><div id="ex-receita">${exSkel(58)}</div></a>
      <a class="ex-kpi" href="#financeiro/inadimplencia" data-k="inadimplencia" aria-label="Inadimplência: abrir no Financeiro">
        <div class="ex-k">${I('alert', 15)} Inadimplência</div><div id="ex-inad">${exSkel(58)}</div></a>
      <a class="ex-kpi" href="#acompanhamento" data-k="base" aria-label="Base e retenção: abrir o acompanhamento">
        <div class="ex-k">${I('users', 15)} Base &amp; Retenção</div>
        <p class="ex-big">${K.active_students}<small> ativos</small></p>
        <p class="ex-sub"><span class="ex-up">+${K.new_this_month}</span> novo${K.new_this_month === 1 ? '' : 's'} no mês</p>
        <p class="ex-sub">${K.at_risk ? `<b class="ex-warn">${exPl(K.at_risk, 'aluno', 'alunos')} em risco</b> de evasão` : '<b class="ex-good">Nenhum aluno em risco</b>'}</p></a>
      <a class="ex-kpi" href="#checkin" data-k="frequencia" aria-label="Frequência e operação: abrir o Check-in">
        <div class="ex-k">${I('check', 15)} Frequência &amp; Operação</div>
        <p class="ex-big">${K.attendance_this_week}<small> presenças na semana</small></p>
        <p class="ex-sub">${dWeek == null ? `${K.attendance_last_week} na semana passada` : dWeek === 0 ? 'igual à semana passada' : `<span class="${dWeek > 0 ? 'ex-up' : 'ex-down'}">${dWeek > 0 ? '+' : ''}${dWeek}%</span> vs semana passada`}</p>
        <p class="ex-sub" id="ex-ck">Check-ins pendentes hoje: …</p></a>
    </div></section>
  <div class="ex-row">
    <section class="ex-card" aria-label="Ações gerenciais"><div class="section-title"><h2>Ações gerenciais</h2><span class="muted xs">o que pede atenção agora</span></div>
      <ul class="ex-alerts" id="ex-alerts"></ul></section>
    <section class="ex-card" aria-label="Receita recebida e em aberto"><div class="section-title"><h2>Receita</h2><span class="muted xs">mensalidades por vencimento · 6 meses</span></div>
      <div id="ex-rev">${exSkel(170)}</div></section>
  </div>`;
}

// Alerta: [chave, severidade (bad | warn | info | ok), texto, destino]
const exAlert = ([k, sev, txt, href]) => `<li data-alert="${k}" class="ex-al ${sev}"><a href="${href}"><span class="ex-dot" aria-hidden="true"></span><span class="grow">${txt}</span>${I('right', 14)}</a></li>`;

function exRevChart(series) {
  // Últimos 6 meses, a partir do primeiro com mensalidade (academia nova não vê meses vazios antes de começar a cobrar).
  const last = series.slice(-6), first = last.findIndex(x => x.expected_cents);
  if (first < 0) return '<div class="chart-empty">Nenhuma mensalidade lançada nos últimos 6 meses</div>';
  const s = last.slice(first), max = Math.max(1, ...s.map(x => x.expected_cents));
  const paidTot = s.reduce((a, x) => a + x.expected_cents - x.open_cents, 0), openTot = s.reduce((a, x) => a + x.open_cents, 0);
  return `<div class="ex-bars" role="img" aria-label="Mensalidades dos últimos 6 meses: ${exBrl(paidTot)} recebidos e ${exBrl(openTot)} em aberto">
    ${s.map(x => { const paid = x.expected_cents - x.open_cents, h = exPct(x.expected_cents, max), ph = x.expected_cents ? Math.round(paid / x.expected_cents * 100) : 0;
      return `<div class="ex-bar" title="${exMonth(x.month)}: ${exBrl(paid)} recebido, ${exBrl(x.open_cents)} em aberto (de ${exBrl(x.expected_cents)})">
        <span class="ex-bar-v">${x.expected_cents ? exBrlShort(x.expected_cents) : ''}</span>
        <div class="ex-bar-col"><div class="ex-bar-stack" style="height:${h}%"><i class="open" style="flex:${100 - ph}"></i><i class="paid" style="flex:${ph}"></i></div></div>
        <span class="ex-bar-m">${exMonth(x.month)}</span></div>`; }).join('')}</div>
    <div class="ex-legend"><span><i class="paid"></i>Recebido ${exBrl(paidTot)}</span><span><i class="open"></i>Em aberto ${exBrl(openTot)}</span></div>`;
}

// Carregamento progressivo: a estrutura e os números locais (S.dashboard) aparecem na hora; cada bloco remoto se preenche assim que a
// sua própria rota responde (o Financeiro é a mais lenta e não segura os demais).
async function exLoad() {
  if (!isAdmin()) return;
  const my = ++EX.seq, stale = () => my !== EX.seq || route()[0] !== 'painel';
  const K = S.dashboard.kpis, soft = p => api('GET', p).then(d => ({ d }), e => ({ e }));
  const set = (id, html) => { const el = $('#' + id); if (el) el.innerHTML = html; };
  const off = r => r.e && r.e.status === 501 ? 'não habilitado nesta academia' : 'indisponível agora';
  const order = { bad: 0, warn: 1, info: 2, ok: 3 }, A = new Map(); let waiting = 4;
  const paint = () => set('ex-alerts', [...A.values()].sort((a, b) => order[a[1]] - order[b[1]]).map(exAlert).join('')
    + (waiting > 0 ? '<li class="ex-al ex-al-wait" aria-hidden="true"><a><span class="ex-dot"></span><span class="grow muted">Conferindo financeiro, estoque e convites…</span></a></li>' : ''));
  const put = (...a) => { A.set(a[0], a); }, done = () => { waiting--; if (!stale()) paint(); };

  // Imediato (dados já carregados no app): risco de evasão e aptos à graduação.
  put('risco', ...(K.at_risk ? ['warn', `<b>${exPl(K.at_risk, 'aluno', 'alunos')}</b> em risco de evasão (sem treinar há ${crmRiskDays()}+ dias)`, '#acompanhamento'] : ['ok', 'Nenhum aluno em risco de evasão', '#acompanhamento']));
  put('graduacao', ...(K.ready ? ['info', `<b>${exPl(K.ready, 'aluno apto', 'alunos aptos')}</b> à graduação`, '#graduacao'] : ['ok', 'Nenhum aluno apto à graduação agora', '#graduacao']));
  paint();

  // Checklist de Onboarding de 5 minutos (desaparece quando os 4 itens são concluídos ou dispensado).
  const paintOnboarding = d => {
    const host = $('#ex-onboarding');
    if (!host) return;
    if (!d || !d.show) { host.innerHTML = ''; return; }
    const pct = exPct(d.done_count, d.total_count);
    host.innerHTML = `<section class="ex-ob" aria-label="Primeiros passos da academia">
      <div class="ex-ob-head">
        <div>
          <span class="ex-ob-kicker">Primeiros passos · ${d.done_count} de ${d.total_count} concluídos</span>
          <h2>Configure sua academia em 5 minutos</h2>
        </div>
        <button type="button" class="btn ghost sm" id="ex-ob-dismiss">Dispensar</button>
      </div>
      <div class="ex-ob-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>
      <ul class="ex-ob-list">${d.steps.map(s => `<li class="ex-ob-item ${s.done ? 'done' : ''}" data-step="${s.key}">
        <a class="ex-ob-link" href="${s.href}">
          <span class="ex-ob-chk" aria-hidden="true">${s.done ? I('check', 13) : ''}</span>
          <span class="ex-ob-txt"><b>${esc(s.title)}</b><small>${esc(s.desc)}</small></span>
          ${s.done ? '<span class="ex-ob-tag">Concluído</span>' : I('right', 14)}
        </a>
        ${s.key === 'invite' && !s.done ? `<button type="button" class="btn ghost sm ex-ob-copy" id="ex-ob-copy">Copiar link da Aula Experimental</button>` : ''}
      </li>`).join('')}</ul>
    </section>`;
    const btnDis = $('#ex-ob-dismiss');
    if (btnDis) btnDis.onclick = async () => {
      btnDis.disabled = true;
      await api('POST', '/api/admin/onboarding/dismiss', {}).catch(() => {});
      host.innerHTML = '';
    };
    const btnCopy = $('#ex-ob-copy');
    if (btnCopy) btnCopy.onclick = async () => {
      const fullUrl = location.origin + (d.trial_url || ('/' + (d.academy_slug || 'academia') + '/experimental'));
      try { if (navigator.clipboard) await navigator.clipboard.writeText(fullUrl); } catch {}
      await api('POST', '/api/admin/onboarding/trial-copied', {}).catch(() => {});
      const fresh = await soft('/api/admin/onboarding');
      if (!stale() && fresh.d) paintOnboarding(fresh.d);
      if (typeof toast === 'function') toast('Link da Aula Experimental copiado!');
    };
  };
  soft('/api/admin/onboarding').then(ob => { if (!stale() && ob.d) paintOnboarding(ob.d); });

  soft('/api/checkin/requests?date=' + S.today).then(ck => {
    if (!stale()) { const pend = ck.d ? ck.d.items.filter(r => r.status === 'pending').length : null;
      set('ex-ck', pend == null ? 'Check-in pelo portal indisponível' : pend ? `<b class="ex-warn">${exPl(pend, 'check-in pendente', 'check-ins pendentes')}</b> hoje` : 'Nenhum check-in pendente hoje'); }
    done();
  });
  soft('/api/fin/overview?lite=1').then(fin => {
    if (stale()) return done();
    if (fin.d) {
      const o = fin.d, pct = exPct(o.expected_paid_cents, o.expected_cents), up = (o.upcoming || []).length;
      set('ex-receita', `<p class="ex-big">${exBrl(o.received_cents)}</p>
        <p class="ex-sub">recebido · previsto ${exBrl(o.expected_cents)}</p>
        <div class="ex-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Adimplência do mês"><i style="width:${pct}%"></i></div>
        <p class="ex-sub"><b class="${pct >= 80 ? 'ex-good' : pct >= 50 ? 'ex-warn' : 'ex-bad'}">${pct}%</b> das mensalidades do mês pagas</p>`);
      set('ex-inad', o.overdue_cents
        ? `<p class="ex-big ex-bad">${exBrl(o.overdue_cents)}</p><p class="ex-sub">em atraso · <b>${exPl(o.overdue_students, 'aluno', 'alunos')}</b></p>
           <p class="ex-sub">inadimplência ${String(o.delinquency_pct).replace('.', ',')}% do vencido</p>`
        : '<p class="ex-big ex-good">R$ 0,00</p><p class="ex-sub">Nenhum aluno em atraso</p>');
      set('ex-rev', exRevChart(o.series || []));
      put('atraso', ...(o.overdue_charges ? ['bad', `<b>${exPl(o.overdue_charges, 'mensalidade atrasada', 'mensalidades atrasadas')}</b> · ${exBrl(o.overdue_cents)}`, '#financeiro/inadimplencia'] : ['ok', 'Nenhuma mensalidade atrasada', '#financeiro/inadimplencia']));
      if (up) put('vencendo', 'info', `<b>${exPl(up, 'mensalidade vence', 'mensalidades vencem')}</b> nos próximos 7 dias`, '#financeiro/cobrancas');
    } else {
      set('ex-receita', `<p class="ex-sub">Financeiro ${off(fin)}.</p>`); set('ex-inad', `<p class="ex-sub">Financeiro ${off(fin)}.</p>`);
      set('ex-rev', `<div class="chart-empty">Financeiro ${off(fin)}</div>`);
      put('atraso', 'info', `Mensalidades: financeiro ${off(fin)}`, '#financeiro');
    }
    done();
  });
  soft('/api/stock/overview').then(stk => {
    if (!stale() && stk.d) { const n = (stk.d.kpis.baixo || 0) + (stk.d.kpis.zerado || 0);
      put('estoque', ...(n ? ['warn', `<b>${exPl(n, 'item', 'itens')}</b> com estoque baixo ou zerado`, '#estoque'] : ['ok', 'Estoque sem alertas', '#estoque'])); }
    done();
  });
  soft('/api/admin/invites').then(inv => {
    if (!stale() && inv.d) { const n = inv.d.counts.pendente;
      put('convites', ...(n ? ['info', `<b>${exPl(n, 'convite pendente', 'convites pendentes')}</b> de aceite`, '#convites'] : ['ok', 'Nenhum convite pendente', '#convites'])); }
    done();
  });
}
