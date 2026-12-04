// =====================================================================
// FIN-01: financeiro. Telas em #financeiro (visão geral), #financeiro/cobrancas, /inadimplencia, /pagamentos, /despesas,
// /caixa e /planos, e a aba Financeiro na ficha do aluno. Só o administrador (o servidor recusa o professor com 403).
// Toda regra fica no servidor (/api/fin/*): valores em centavos, saldo da cobrança mantido pelo banco, pagamento imutável
// (corrige-se com estorno), idempotência (request_id gerado ao abrir o formulário) e geração mensal sem duplicar.
// Pagamento é registrado à mão (baixa manual): nada de cartão, nada de gateway simulado.
// =====================================================================
P.money = '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6 9.5v5M18 9.5v5"/>';
const FIN_TABS = [['', 'Visão geral'], ['cobrancas', 'Cobranças'], ['inadimplencia', 'Inadimplência'], ['pagamentos', 'Pagamentos'], ['despesas', 'Despesas'], ['caixa', 'Fluxo de caixa'], ['planos', 'Planos']];
const FIN_METHOD = { pix: 'Pix', dinheiro: 'Dinheiro', cartao_debito: 'Cartão de débito', cartao_credito: 'Cartão de crédito', transferencia: 'Transferência', boleto: 'Boleto', outro: 'Outro' };
const FIN_PERIOD = { mensal: 'Mensal', bimestral: 'Bimestral', trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual' };
const FIN_ST = { aberta: ['A vencer', ''], parcial: ['Parcial', ' warn'], vencida: ['Vencida', ' bad'], paga: ['Paga', ' good'], cancelada: ['Cancelada', ' off'] };
const FIN_EST = { a_pagar: ['A pagar', ''], vencida: ['Vencida', ' bad'], paga: ['Paga', ' good'], cancelada: ['Cancelada', ' off'] };
const FIN_HIST_ACT = { criado: 'Criado', alterado: 'Alterado', criada: 'Criada', alterada: 'Alterada', encerrada: 'Encerrada', gerada: 'Gerada', ajustada: 'Ajustada', cancelada: 'Cancelada',
  registrado: 'Pagamento registrado', estornado: 'Pagamento estornado', paga: 'Paga', pagamento_estornado: 'Pagamento estornado', valor_do_plano_aplicado: 'Novo valor do plano aplicado' };
const FIN_ENT = { plano: 'Plano', assinatura: 'Plano do aluno', cobranca: 'Cobrança', pagamento: 'Pagamento', despesa: 'Despesa', recorrencia: 'Despesa fixa', categoria: 'Categoria' };
const FIN = {
  month: null, ov: null, ovErr: '', ch: null, chErr: '', cf: { status: 'pendentes', q: '' }, del: null, delErr: '', dmin: 1,
  pays: null, paysErr: '', pf: { method: '', status: 'validos' }, exp: null, expErr: '', emonth: null, ef: { status: 'todas' }, cats: null,
  flow: null, flowErr: '', rep: null, rmonth: null, plans: null, plansErr: '', portal: null, stu: null, seq: 0
};
const finMoney = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = c => finMoney.format((c || 0) / 100);
// "1.234,56", "1234,5", "1234.56" ou "R$ 80" → centavos. Vazio = null; inválido = NaN.
const finParse = v => {
  let s = String(v ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Math.round(parseFloat(s) * 100);
};
const centsIn = c => c == null ? '' : (c / 100).toFixed(2).replace('.', ',');
const finRid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const mAdd = (m, n) => { const t = +m.slice(0, 4) * 12 + +m.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const mLabel = m => `${MONTHS[+m.slice(5, 7) - 1]}/${m.slice(0, 4)}`;
const mEnd = m => { const [y, mm] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mm, 0)).getUTCDate()).padStart(2, '0')}`; };
const finTag = (st, map = FIN_ST) => map[st] ? `<span class="tag fin-tag${map[st][1]}">${map[st][0]}</span>` : '';
const finSkel = n => `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
const finErr = (msg, act) => `<div class="card empty"><b>Não foi possível carregar</b>${esc(msg)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="${act}">Tentar de novo</button></div></div>`;
const finOpt = (v, l, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${l}</option>`;
const finWhen = iso => iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const finDate = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '–';
function finOnNav() { FIN.stu = null; }
function finReload() { FIN.ov = FIN.ch = FIN.del = FIN.pays = FIN.exp = FIN.flow = FIN.rep = FIN.plans = null; FIN.stu = null; }
async function finCats(force = false) { if (!FIN.cats || force) { try { FIN.cats = (await api('GET', '/api/fin/expense-categories')).items; } catch { FIN.cats = FIN.cats || []; } } return FIN.cats; }

// ---------- carregamento (só a área da aba é redesenhada, sem perder o foco da busca) ----------
async function finLoad(key, path) {
  const seq = ++FIN.seq;
  try { const r = await api('GET', path); if (seq !== FIN.seq) return; FIN[key] = r; FIN[key + 'Err'] = ''; }
  catch (e) { if (seq !== FIN.seq) return; if (e.status !== 401) FIN[key + 'Err'] = e.message; }
  finPaint();
}
function finPaint() { const b = $('#fin-body'); if (b && route()[0] === 'financeiro') { b.innerHTML = finBody(route()[1] || ''); b.setAttribute('aria-busy', 'false'); finBind(b); } }
function finFetch(tab) {
  const today = S.today;
  if (tab === '') { FIN.month = FIN.month || today.slice(0, 7); FIN.ov = null; finLoad('ov', `/api/fin/overview?from=${FIN.month}-01&to=${mEnd(FIN.month)}`); }
  else if (tab === 'cobrancas') { FIN.ch = null; const p = new URLSearchParams({ status: FIN.cf.status, limit: '300' }); if (FIN.cf.q.trim()) p.set('q', FIN.cf.q.trim()); finLoad('ch', '/api/fin/charges?' + p); }
  else if (tab === 'inadimplencia') { FIN.del = null; finLoad('del', `/api/fin/delinquency?min_days=${FIN.dmin}`); }
  else if (tab === 'pagamentos') { FIN.pays = null; const p = new URLSearchParams({ from: addDaysISO(today, -60), to: today, status: FIN.pf.status }); if (FIN.pf.method) p.set('method', FIN.pf.method); finLoad('pays', '/api/fin/payments?' + p); }
  else if (tab === 'despesas') { FIN.emonth = FIN.emonth || today.slice(0, 7); FIN.exp = null; finCats(); finLoad('exp', `/api/fin/expenses?from=${FIN.emonth}-01&to=${mEnd(FIN.emonth)}&status=${FIN.ef.status}`); }
  else if (tab === 'caixa') {
    FIN.rmonth = FIN.rmonth || today.slice(0, 7); FIN.flow = null; FIN.rep = null;
    finLoad('flow', '/api/fin/cashflow');
    api('GET', `/api/fin/report?month=${FIN.rmonth}`).then(r => { FIN.rep = r; finPaint(); }).catch(() => {});
  } else if (tab === 'planos') { FIN.plans = null; FIN.portal = null; finLoad('plans', '/api/fin/plans'); api('GET', '/api/fin/portal-settings').then(r => { FIN.portal = r.enabled; finPaint(); }).catch(() => {}); }
}
const addDaysISO = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

// ---------- tela ----------
const finTop = () => `<div class="top"><div><h1>Financeiro</h1><div class="sub">Mensalidades, pagamentos, despesas e caixa da academia</div></div>
  <div class="row fin-top-acts"><button class="btn ghost sm" data-act="fin-charge-new">${I('plus', 15)} Cobrança</button><button class="btn sm" data-act="fin-expense-new">${I('plus', 15)} Despesa</button></div></div>`;
const finTabs = cur => `<div class="tabs fin-tabs" role="tablist" aria-label="Financeiro">${FIN_TABS.map(([k, l]) => `<a href="#financeiro${k ? '/' + k : ''}" class="${cur === k ? 'on' : ''}" role="tab" aria-selected="${cur === k}">${l}</a>`).join('')}</div>`;
VIEWS.financeiro = sub => {
  const tab = FIN_TABS.some(([k]) => k === sub) ? sub : '';
  if (!isAdmin()) return { html: `<div class="top"><div><h1>Financeiro</h1></div></div><div class="card empty"><b>Só o administrador</b>O financeiro da academia é visto e operado pelo administrador.</div>` };
  if (lastRoute !== 'financeiro/' + (sub || '')) finFetch(tab);
  return { html: `${finTop()}${finTabs(tab)}<div class="tab-body"><div id="fin-body" aria-busy="true">${finBody(tab)}</div></div>`, after: m => finBind($('#fin-body', m)) };
};
function finBody(tab) {
  if (tab === 'cobrancas') return finChargesHtml();
  if (tab === 'inadimplencia') return finDelHtml();
  if (tab === 'pagamentos') return finPaysHtml();
  if (tab === 'despesas') return finExpHtml();
  if (tab === 'caixa') return finFlowHtml();
  if (tab === 'planos') return finPlansHtml();
  return finOvHtml();
}
function finBind(b) {
  if (!b) return;
  const q = $('#fin-q', b);
  if (q) { let t; q.oninput = () => { clearTimeout(t); t = setTimeout(() => { FIN.cf.q = q.value; finFetchList(); }, 280); }; }
  const sel = $('#fin-method', b); if (sel) sel.onchange = () => { FIN.pf.method = sel.value; finFetch('pagamentos'); };
}
// Só a lista de cobranças (a busca não redesenha o campo de busca).
async function finFetchList() {
  const seq = ++FIN.seq, p = new URLSearchParams({ status: FIN.cf.status, limit: '300' }); if (FIN.cf.q.trim()) p.set('q', FIN.cf.q.trim());
  try { const r = await api('GET', '/api/fin/charges?' + p); if (seq !== FIN.seq) return; FIN.ch = r; FIN.chErr = ''; } catch (e) { if (seq !== FIN.seq) return; FIN.chErr = e.message; }
  const l = $('#fin-ch-list'); if (l) l.innerHTML = finChargeListHtml();
}

// ---------- visão geral ----------
const finStat = (l, v, sub = '', cls = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="stat fin-k${cls}"><div class="stat-label">${l}</div><div class="stat-value num">${v}</div>${sub ? `<div class="delta">${sub}</div>` : ''}</${href ? 'a' : 'div'}>`;
function finOvHtml() {
  if (FIN.ovErr && !FIN.ov) return finErr(FIN.ovErr, 'fin-retry');
  const m = FIN.month || S.today.slice(0, 7);
  const nav = `<div class="fin-month" role="group" aria-label="Mês"><button class="icon-btn" data-act="fin-month" data-d="-1" aria-label="Mês anterior">${I('left', 18)}</button><b>${mLabel(m)}</b><button class="icon-btn" data-act="fin-month" data-d="1" aria-label="Próximo mês">${I('right', 18)}</button></div>`;
  if (!FIN.ov) return nav + finSkel(3);
  const d = FIN.ov, pend = d.pending_generation.filter(g => g.charges || g.expenses);
  const bars = (() => {
    const max = Math.max(1, ...d.series.map(x => Math.max(x.received_cents, x.expenses_cents)));
    return `<div class="fin-bars" role="img" aria-label="Recebido e despesas pagas nos últimos 12 meses">${d.series.map(x => `<div class="fin-bar" title="${mLabel(x.month)}: recebido ${brl(x.received_cents)}, despesas ${brl(x.expenses_cents)}">
      <div class="fin-bar-c"><span class="in" style="height:${Math.round(x.received_cents / max * 100)}%"></span><span class="out" style="height:${Math.round(x.expenses_cents / max * 100)}%"></span></div>
      <span class="fin-bar-l">${MONTHS[+x.month.slice(5, 7) - 1]}</span></div>`).join('')}</div>
      <div class="fin-legend muted xs"><span class="in"></span>Recebido <span class="out"></span>Despesas pagas</div>`;
  })();
  return `${nav}
    ${pend.length ? pend.map(g => `<div class="card fin-gen row"><span class="grow"><b>Lançamentos de ${mLabel(g.competence)} a gerar</b><span class="muted xs" style="display:block">${g.charges ? `${g.charges} mensalidade${g.charges === 1 ? '' : 's'} (${brl(g.charges_cents)})` : ''}${g.charges && g.expenses ? ' · ' : ''}${g.expenses ? `${g.expenses} despesa${g.expenses === 1 ? '' : 's'} fixa${g.expenses === 1 ? '' : 's'} (${brl(g.expenses_cents)})` : ''}</span></span>
      <button class="btn sm" data-act="fin-generate" data-c="${g.competence}">Gerar</button></div>`).join('') : ''}
    <div class="stats fin-stats">
      ${finStat('Recebido no mês', brl(d.received_cents), `${d.payments} pagamento${d.payments === 1 ? '' : 's'}`, ' good', '#financeiro/pagamentos')}
      ${finStat('Previsto no mês', brl(d.expected_cents), `${d.charges} cobrança${d.charges === 1 ? '' : 's'} com vencimento no mês`, '', '#financeiro/cobrancas')}
      ${finStat('Em aberto no mês', brl(d.open_cents), 'ainda a receber das cobranças do mês', d.open_cents ? ' warn' : '', '#financeiro/cobrancas')}
      ${finStat('Em atraso', brl(d.overdue_cents), `${d.overdue_students} aluno${d.overdue_students === 1 ? '' : 's'} · inadimplência ${String(d.delinquency_pct).replace('.', ',')}%`, d.overdue_cents ? ' bad' : '', '#financeiro/inadimplencia')}
      ${finStat('Despesas pagas', brl(d.expenses_paid_cents), `${brl(d.expenses_due_cents)} com vencimento no mês`, '', '#financeiro/despesas')}
      ${finStat('Resultado do mês', brl(d.result_cents), 'recebido menos despesas pagas', d.result_cents < 0 ? ' bad' : ' good', '#financeiro/caixa')}
    </div>
    <div class="section-title"><h2>Evolução em 12 meses</h2></div>${bars}
    <div class="section-title"><h2>Vencendo nos próximos 7 dias</h2><a class="link" href="#financeiro/cobrancas">Todas</a></div>
    ${d.upcoming.length ? `<div class="list">${d.upcoming.map(finChargeRow).join('')}</div>` : '<div class="card empty tight">Nenhuma cobrança vencendo nos próximos 7 dias.</div>'}
    <p class="muted xs fin-foot">${d.active_subscriptions} plano${d.active_subscriptions === 1 ? '' : 's'} ativo${d.active_subscriptions === 1 ? '' : 's'} em ${d.students_with_plan} aluno${d.students_with_plan === 1 ? '' : 's'}. Pagamentos são registrados à mão (baixa manual).</p>`;
}

// ---------- cobranças ----------
const finChargeRow = c => `<button class="item fin-row" data-act="fin-charge" data-id="${c.id}">
  <span class="grow"><b class="ellipsis">${esc(c.student.name)}</b><span class="muted xs ellipsis" style="display:block">${esc(c.description)} · vence ${finDate(c.due_date)}${c.days_late ? ` · <span class="fin-late">${c.days_late} dia${c.days_late === 1 ? '' : 's'} de atraso</span>` : ''}</span></span>
  <span class="fin-amt"><b class="num">${brl(c.status === 'paga' || c.status === 'cancelada' ? c.total_cents : c.open_cents)}</b>${finTag(c.status)}${c.partial && c.status === 'vencida' ? '<span class="tag fin-tag warn">Parcial</span>' : ''}</span>${window.TatameWA && c.open_cents > 0 && c.status !== 'paga' && c.status !== 'cancelada' ? TatameWA.inRow(TatameWA.forCharge(c.student.id, c.student.name, c.open_cents, c.due_date, c.status === 'vencida'), c.status === 'vencida' ? 'Cobrar' : 'Lembrar') : ''}</button>`;
function finChargeListHtml() {
  if (FIN.chErr && !FIN.ch) return finErr(FIN.chErr, 'fin-retry');
  if (!FIN.ch) return finSkel(4);
  const d = FIN.ch;
  if (!d.items.length) return `<div class="card empty"><b>Nenhuma cobrança aqui</b>${FIN.cf.status === 'pendentes' ? 'Associe planos aos alunos e gere as mensalidades na visão geral, ou crie uma cobrança avulsa.' : 'Troque o filtro para ver outras cobranças.'}</div>`;
  return `<p class="muted xs fin-sum">${d.total} cobrança${d.total === 1 ? '' : 's'} · ${brl(d.total_cents)}${d.open_cents ? ` · em aberto ${brl(d.open_cents)}` : ''}${d.total > d.items.length ? ` · mostrando ${d.items.length}` : ''}</p>
    <div class="list">${d.items.map(finChargeRow).join('')}</div>`;
}
function finChargesHtml() {
  const f = FIN.cf;
  return `<div class="toolbar fin-tools"><div class="chips">${[['pendentes', 'Pendentes'], ['vencidas', 'Vencidas'], ['abertas', 'A vencer'], ['pagas', 'Pagas'], ['canceladas', 'Canceladas'], ['todas', 'Todas']]
      .map(([k, l]) => `<button class="chip ${f.status === k ? 'on' : ''}" data-act="fin-ch-filter" data-id="${k}">${l}</button>`).join('')}</div>
    <div class="toolbar-r"><input class="input search" id="fin-q" type="search" placeholder="Buscar aluno ou descrição" value="${esc(f.q)}" aria-label="Buscar cobranças"></div></div>
    <div id="fin-ch-list">${finChargeListHtml()}</div>`;
}

// ---------- inadimplência ----------
function finDelHtml() {
  if (FIN.delErr && !FIN.del) return finErr(FIN.delErr, 'fin-retry');
  if (!FIN.del) return finSkel(4);
  const d = FIN.del, B = { ate_15: 'Até 15 dias', ate_30: '16 a 30 dias', ate_60: '31 a 60 dias', mais_60: 'Mais de 60 dias' };
  return `<div class="stats fin-stats">
      ${finStat('Em atraso', brl(d.total_cents), `${d.charges.length} cobrança${d.charges.length === 1 ? '' : 's'} vencida${d.charges.length === 1 ? '' : 's'}`, d.total_cents ? ' bad' : '')}
      ${finStat('Alunos inadimplentes', d.students_count, `atraso médio de ${d.avg_days} dia${d.avg_days === 1 ? '' : 's'}`)}
      ${finStat('Inadimplência', `${String(d.delinquency_pct).replace('.', ',')}%`, 'do valor que já venceu')}
      ${finStat('Regularizado (90 dias)', brl(d.regularized_cents), `${d.regularizations.length} pagamento${d.regularizations.length === 1 ? '' : 's'} em atraso`, ' good')}
    </div>
    <div class="fin-buckets">${Object.entries(B).map(([k, l]) => `<div class="fin-bucket"><span class="muted xs">${l}</span><b class="num">${brl(d.buckets[k].cents)}</b><span class="muted xs">${d.buckets[k].charges} cobrança${d.buckets[k].charges === 1 ? '' : 's'}</span></div>`).join('')}</div>
    <div class="toolbar fin-tools"><div class="chips">${[[1, 'Todos os atrasos'], [16, 'Mais de 15 dias'], [31, 'Mais de 30 dias'], [61, 'Mais de 60 dias']].map(([n, l]) => `<button class="chip ${FIN.dmin === n ? 'on' : ''}" data-act="fin-del-min" data-id="${n}">${l}</button>`).join('')}</div></div>
    ${d.students.length ? `<div class="list">${d.students.map(s => `<a class="item fin-row" href="#aluno/${s.student.id}" data-act="fin-open-student" data-id="${s.student.id}">
      <span class="grow"><b class="ellipsis">${esc(s.student.name)}</b><span class="muted xs" style="display:block">${s.charges} cobrança${s.charges === 1 ? '' : 's'} vencida${s.charges === 1 ? '' : 's'} · desde ${finDate(s.oldest_due)}</span></span>
      <span class="fin-amt"><b class="num">${brl(s.open_cents)}</b><span class="tag fin-tag bad">${s.max_days} dia${s.max_days === 1 ? '' : 's'}</span></span>${window.TatameWA ? TatameWA.inRow(TatameWA.forCharge(s.student.id, s.student.name, s.open_cents, s.oldest_due, true), 'Cobrar') : ''}</a>`).join('')}</div>`
    : '<div class="card empty"><b>Ninguém em atraso</b>Nenhuma cobrança vencida neste filtro.</div>'}
    <div class="section-title"><h2>Histórico de regularização</h2><span class="muted xs">últimos 90 dias</span></div>
    ${d.regularizations.length ? `<div class="list">${d.regularizations.map(finPayRow).join('')}</div>` : '<div class="card empty tight">Nenhum pagamento em atraso nos últimos 90 dias.</div>'}`;
}

// ---------- pagamentos ----------
const finPayRow = p => `<button class="item fin-row${p.reversed_at ? ' fin-rev' : ''}" data-act="fin-receipt" data-id="${p.id}">
  <span class="grow"><b class="ellipsis">${esc(p.student.name)}</b><span class="muted xs ellipsis" style="display:block">${finDate(p.paid_at)} · ${FIN_METHOD[p.method]} · ${esc(p.charge.description)}${p.late_days ? ` · pago com ${p.late_days} dia${p.late_days === 1 ? '' : 's'} de atraso` : ''}</span></span>
  <span class="fin-amt"><b class="num">${brl(p.amount_cents)}</b>${p.simulated ? '<span class="tag fin-tag warn">Simulação</span>' : ''}${p.reversed_at ? '<span class="tag fin-tag off">Estornado</span>' : `<span class="muted xs">recibo nº ${p.receipt_no}</span>`}</span></button>`;
function finPaysHtml() {
  const f = FIN.pf;
  const tools = `<div class="toolbar fin-tools"><div class="chips">${[['validos', 'Válidos'], ['estornados', 'Estornados'], ['todos', 'Todos']].map(([k, l]) => `<button class="chip ${f.status === k ? 'on' : ''}" data-act="fin-pay-filter" data-id="${k}">${l}</button>`).join('')}</div>
    <div class="toolbar-r"><select class="input" id="fin-method" aria-label="Forma de pagamento">${finOpt('', 'Todas as formas', f.method)}${Object.entries(FIN_METHOD).map(([k, l]) => finOpt(k, l, f.method)).join('')}</select></div></div>`;
  if (FIN.paysErr && !FIN.pays) return tools + finErr(FIN.paysErr, 'fin-retry');
  if (!FIN.pays) return tools + finSkel(4);
  const d = FIN.pays;
  return `${tools}<p class="muted xs fin-sum">Últimos 60 dias · ${d.items.length} lançamento${d.items.length === 1 ? '' : 's'} · ${brl(d.total_cents)} recebidos</p>
    ${d.items.length ? `<div class="list">${d.items.map(finPayRow).join('')}</div>` : '<div class="card empty"><b>Nenhum pagamento no período</b>Os pagamentos registrados aparecem aqui, com o recibo.</div>'}`;
}

// ---------- despesas ----------
const finExpRow = e => `<button class="item fin-row" data-act="fin-expense" data-id="${e.id}">
  <span class="grow"><b class="ellipsis">${esc(e.description)}</b><span class="muted xs ellipsis" style="display:block">${esc(e.category.name)} · vence ${finDate(e.due_date)}${e.recurrence_id ? ' · fixa' : ''}${e.paid_at ? ` · paga em ${finDate(e.paid_at)}` : ''}${e.days_late ? ` · <span class="fin-late">${e.days_late} dia${e.days_late === 1 ? '' : 's'} de atraso</span>` : ''}</span></span>
  <span class="fin-amt"><b class="num">${brl(e.amount_cents)}</b>${finTag(e.status, FIN_EST)}</span></button>`;
function finExpHtml() {
  const m = FIN.emonth || S.today.slice(0, 7), f = FIN.ef;
  const head = `<div class="fin-month" role="group" aria-label="Mês"><button class="icon-btn" data-act="fin-emonth" data-d="-1" aria-label="Mês anterior">${I('left', 18)}</button><b>${mLabel(m)}</b><button class="icon-btn" data-act="fin-emonth" data-d="1" aria-label="Próximo mês">${I('right', 18)}</button></div>
    <div class="toolbar fin-tools"><div class="chips">${[['todas', 'Todas'], ['pendentes', 'Pendentes'], ['vencidas', 'Vencidas'], ['pagas', 'Pagas'], ['canceladas', 'Canceladas']].map(([k, l]) => `<button class="chip ${f.status === k ? 'on' : ''}" data-act="fin-exp-filter" data-id="${k}">${l}</button>`).join('')}</div>
    <div class="toolbar-r"><button class="btn ghost sm" data-act="fin-cats">Categorias</button></div></div>`;
  if (FIN.expErr && !FIN.exp) return head + finErr(FIN.expErr, 'fin-retry');
  if (!FIN.exp) return head + finSkel(4);
  const d = FIN.exp;
  return `${head}<p class="muted xs fin-sum">Pagas ${brl(d.totals.paid_cents)} · a pagar ${brl(d.totals.open_cents)}${d.totals.late_cents ? ` · <span class="fin-late">vencidas ${brl(d.totals.late_cents)}</span>` : ''}</p>
    ${d.items.length ? `<div class="list">${d.items.map(finExpRow).join('')}</div>` : '<div class="card empty"><b>Nenhuma despesa neste mês</b>Registre aluguel, contas, salários e compras. Despesas fixas se repetem todo mês ao gerar os lançamentos.</div>'}
    <div class="section-title"><h2>Despesas fixas</h2><span class="muted xs">lançadas todo mês</span></div>
    ${d.recurrences.length ? `<div class="list">${d.recurrences.map(r => `<button class="item fin-row${r.active ? '' : ' fin-rev'}" data-act="fin-rec" data-id="${r.id}"><span class="grow"><b class="ellipsis">${esc(r.description)}</b>
      <span class="muted xs" style="display:block">${esc(r.category.name)} · todo dia ${r.due_day} · desde ${mLabel(r.start_month)}${r.end_month ? ` até ${mLabel(r.end_month)}` : ''}</span></span>
      <span class="fin-amt"><b class="num">${brl(r.amount_cents)}</b>${r.active ? '' : '<span class="tag fin-tag off">Pausada</span>'}</span></button>`).join('')}</div>`
    : '<div class="card empty tight">Nenhuma despesa fixa. Marque "Repete todo mês" ao registrar uma despesa.</div>'}`;
}

// ---------- fluxo de caixa ----------
function finFlowHtml() {
  if (FIN.flowErr && !FIN.flow) return finErr(FIN.flowErr, 'fin-retry');
  if (!FIN.flow) return finSkel(4);
  const d = FIN.flow, cur = S.today.slice(0, 7);
  const rows = d.months.map(x => `<tr class="${x.month === cur ? 'cur' : ''}${x.future && x.month !== cur ? ' fut' : ''}"><th scope="row">${mLabel(x.month)}${x.month === cur ? ' <span class="muted xs">atual</span>' : ''}</th>
    <td class="num in" data-l="Entradas">${brl(x.in_cents)}${x.future && (x.expected_in_cents || x.estimated_in_cents) ? `<small>+ ${brl(x.expected_in_cents + x.estimated_in_cents)} previsto</small>` : ''}</td>
    <td class="num out" data-l="Saídas">${brl(x.out_cents)}${x.future && (x.expected_out_cents || x.estimated_out_cents) ? `<small>+ ${brl(x.expected_out_cents + x.estimated_out_cents)} previsto</small>` : ''}</td>
    <td class="num${x.net_cents < 0 ? ' neg' : ''}" data-l="Resultado">${brl(x.net_cents)}</td><td class="num${x.balance_cents < 0 ? ' neg' : ''}" data-l="Saldo">${brl(x.balance_cents)}${x.future ? `<small>projetado ${brl(x.projected_balance_cents)}</small>` : ''}</td></tr>`).join('');
  const r = FIN.rep, rm = FIN.rmonth || cur;
  const rep = !r ? finSkel(2) : `<div class="stats fin-stats">${finStat('Recebido', brl(r.received_cents), '', ' good')}${finStat('Despesas pagas', brl(r.expenses_cents))}${finStat('Resultado', brl(r.result_cents), '', r.result_cents < 0 ? ' bad' : ' good')}
      ${finStat('Cobranças do mês', brl(r.charges.total_cents), `${r.charges.count} · em aberto ${brl(r.charges.open_cents)}${r.charges.discounts_cents ? ` · descontos ${brl(r.charges.discounts_cents)}` : ''}`)}</div>
    <div class="fin-cols"><section><h3 class="fin-h3">Por forma de pagamento</h3>${r.by_method.length ? `<div class="list">${r.by_method.map(x => `<div class="item"><span class="grow">${esc(x.label)} <span class="muted xs">${x.count}</span></span><b class="num">${brl(x.cents)}</b></div>`).join('')}</div>` : '<p class="muted small">Nenhum recebimento.</p>'}</section>
      <section><h3 class="fin-h3">Despesas por categoria</h3>${r.by_category.length ? `<div class="list">${r.by_category.map(x => `<div class="item"><span class="grow">${esc(x.name)} <span class="muted xs">${x.count}</span></span><b class="num">${brl(x.cents)}</b></div>`).join('')}</div>` : '<p class="muted small">Nenhuma despesa paga.</p>'}</section></div>`;
  return `<p class="muted xs fin-sum">Saldo de ${brl(d.opening_cents)} antes de ${mLabel(d.from)}. Entradas = pagamentos recebidos; saídas = despesas pagas. "Previsto" vem das cobranças e despesas lançadas e dos planos ativos ainda não gerados.</p>
    <div class="table-wrap fin-table-wrap"><table class="fin-flow"><thead><tr><th>Mês</th><th>Entradas</th><th>Saídas</th><th>Resultado</th><th>Saldo</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row fin-csv"><a class="btn ghost sm" href="/api/fin/cashflow.csv" download>${I('download', 15)} Baixar planilha (CSV)</a></div>
    <div class="section-title"><h2>Relatório de ${mLabel(rm)}</h2><span class="fin-month sm"><button class="icon-btn" data-act="fin-rmonth" data-d="-1" aria-label="Mês anterior">${I('left', 16)}</button><button class="icon-btn" data-act="fin-rmonth" data-d="1" aria-label="Próximo mês">${I('right', 16)}</button></span></div>${rep}`;
}

// ---------- planos ----------
function finPlansHtml() {
  if (FIN.plansErr && !FIN.plans) return finErr(FIN.plansErr, 'fin-retry');
  if (!FIN.plans) return finSkel(3);
  const items = FIN.plans.items;
  const pv = FIN.portal;
  const portalCard = pv === null ? '' : `<div class="card fin-portal row"><span class="grow"><b>Mensalidades no Portal do Aluno</b><span class="muted xs" style="display:block">Alunos e responsáveis consultam as próprias mensalidades, pagamentos e recibos (somente leitura; nada é cobrado pelo Portal). ${pv ? 'Está <b>ligado</b>.' : 'Está <b>desligado</b>: ninguém vê dinheiro no Portal até você ligar.'}</span></span>
    <button class="btn ${pv ? 'ghost' : ''} sm" data-act="fin-portal-toggle" data-on="${pv ? 0 : 1}">${pv ? 'Desligar' : 'Ligar no Portal'}</button></div>`;
  return `${portalCard}<div class="row fin-plan-head"><p class="muted xs grow" style="margin:0">Valor por período. O aluno recebe uma cópia do valor ao entrar no plano; reajustes só valem para quem já tem o plano se você escolher aplicar.</p><button class="btn sm" data-act="fin-plan-new">${I('plus', 15)} Novo plano</button></div>
    ${items.length ? `<div class="list">${items.map(p => `<button class="item fin-row${p.active ? '' : ' fin-rev'}" data-act="fin-plan" data-id="${p.id}"><span class="grow"><b class="ellipsis">${esc(p.name)}</b>
      <span class="muted xs" style="display:block">${p.period_label} · vence dia ${p.due_day}${p.duration_months ? ` · ${p.duration_months} meses` : ''} · ${p.active_subscriptions} aluno${p.active_subscriptions === 1 ? '' : 's'}</span></span>
      <span class="fin-amt"><b class="num">${brl(p.amount_cents)}</b>${p.active ? '' : '<span class="tag fin-tag off">Inativo</span>'}</span></button>`).join('')}</div>`
    : '<div class="card empty"><b>Nenhum plano cadastrado</b>Crie os planos da academia (Mensal, Trimestral, Kids...) e associe cada aluno ao seu plano na ficha dele.</div>'}`;
}

// ---------- financeiro do aluno (aba na ficha) ----------
async function finLoadStudent(id) {
  try { FIN.stu = { sid: id, ...(await api('GET', `/api/fin/students/${id}`)) }; }
  catch (e) { FIN.stu = { sid: id, err: e.status === 501 ? 'O financeiro ainda não está disponível nesta instalação.' : e.message }; }
  const b = $('#fin-stu'); if (b && FIN.stu.sid === id) b.innerHTML = finStudentHtml();
}
function finStudentSection(s) {
  if (!isAdmin()) return '<div class="card empty">O financeiro do aluno é visto pelo administrador.</div>';
  if (!FIN.stu || FIN.stu.sid !== s.id) { FIN.stu = { sid: s.id }; finLoadStudent(s.id); }
  requestAnimationFrame(() => { const t = document.querySelector('.tabs [data-id=financeiro].on'); if (t) { const box = t.parentElement; box.scrollLeft = Math.max(0, t.offsetLeft - box.offsetLeft - 16); } });
  return `<section aria-label="Financeiro do aluno"><div id="fin-stu">${finStudentHtml()}</div></section>`;
}
function finStudentHtml() {
  const d = FIN.stu;
  if (!d) return '';
  if (d.err) return `<div class="card empty"><b>Não foi possível carregar</b>${esc(d.err)}</div>`;
  if (!d.charges) return finSkel(3);
  const t = d.totals, sid = d.sid;
  const subs = d.subscriptions;
  return `<div class="stats fin-stats">${finStat('Em aberto', brl(t.open_cents), '', t.open_cents ? ' warn' : '')}${finStat('Em atraso', brl(t.overdue_cents), `${t.overdue_charges} cobrança${t.overdue_charges === 1 ? '' : 's'}`, t.overdue_cents ? ' bad' : '')}${finStat('Total pago', brl(t.paid_cents), '', ' good')}</div>
    <div class="section-title"><h2>Plano</h2><button class="btn ghost sm" data-act="fin-sub-new" data-id="${sid}">${I('plus', 15)} Associar plano</button></div>
    ${subs.length ? `<div class="list">${subs.map(x => `<button class="item fin-row${x.status === 'ativa' ? '' : ' fin-rev'}" data-act="fin-sub" data-id="${x.id}"><span class="grow"><b class="ellipsis">${esc(x.plan.name)}</b>
      <span class="muted xs" style="display:block">${x.period_label} · vence dia ${x.due_day} · desde ${finDate(x.start_date)}${x.end_date ? ` até ${finDate(x.end_date)}` : ''}${x.discount_cents ? ` · desconto ${brl(x.discount_cents)}` : ''}</span></span>
      <span class="fin-amt"><b class="num">${brl(x.total_cents)}</b>${x.status === 'ativa' ? '<span class="tag fin-tag good">Ativo</span>' : '<span class="tag fin-tag off">Encerrado</span>'}</span></button>`).join('')}</div>`
    : '<div class="card empty tight">Sem plano. Associe um plano para gerar as mensalidades.</div>'}
    <div class="section-title"><h2>Cobranças</h2><button class="btn ghost sm" data-act="fin-charge-new" data-id="${sid}">${I('plus', 15)} Avulsa</button></div>
    ${d.charges.length ? `<div class="list">${d.charges.map(c => finChargeRow(c)).join('')}</div>` : '<div class="card empty tight">Nenhuma cobrança.</div>'}
    <div class="section-title"><h2>Pagamentos</h2></div>
    ${d.payments.length ? `<div class="list">${d.payments.map(finPayRow).join('')}</div>` : '<div class="card empty tight">Nenhum pagamento registrado.</div>'}
    <div class="section-title"><h2>Histórico financeiro</h2></div>${finHistHtml(d.history)}`;
}
const finHistDetail = h => {
  const d = h.detail || {}, out = [];
  if (d.valor !== undefined && typeof d.valor === 'number') out.push(brl(d.valor));
  if (Array.isArray(d.valor)) out.push(`${brl(d.valor[0])} → ${brl(d.valor[1])}`);
  if (d.forma) out.push(FIN_METHOD[d.forma] || d.forma);
  if (d.competencia) out.push(mLabel(d.competencia));
  if (d.campos) out.push(Object.entries(d.campos).map(([k, [a, b]]) => {
    const L = { amount_cents: 'valor', discount_cents: 'desconto', surcharge_cents: 'acréscimo', due_date: 'vencimento', due_day: 'dia de vencimento', description: 'descrição', name: 'nome', end_date: 'término', notes: 'observação', period: 'periodicidade', duration_months: 'duração', active: 'ativo', category_id: 'categoria', end_month: 'último mês' }[k] || k;
    const f = v => v === null ? '–' : /cents$/.test(k) ? brl(v) : /date$/.test(k) ? finDate(v) : k === 'active' ? (v ? 'sim' : 'não') : esc(String(v));
    return `${L}: ${f(a)} → ${f(b)}`;
  }).join('; '));
  if (d.motivo) out.push(`motivo: ${esc(d.motivo)}`);
  return out.join(' · ');
};
const finHistHtml = items => items && items.length ? `<ol class="fin-hist">${items.map(h => `<li><span class="muted xs">${finWhen(h.at)}${h.staff ? ` · ${esc(h.staff.name)}` : ''}</span>
  <span><b>${FIN_ENT[h.entity] || h.entity}: ${FIN_HIST_ACT[h.action] || esc(h.action)}</b>${finHistDetail(h) ? ` <span class="muted small">${finHistDetail(h)}</span>` : ''}</span></li>`).join('')}</ol>` : '<div class="card empty tight">Sem histórico.</div>';

// ---------- folhas (formulários) ----------
const finMoneyField = (name, label, val, req = false) => `<label class="field"><span>${label}${req ? ' *' : ''}</span><input class="input num" name="${name}" inputmode="decimal" autocomplete="off" placeholder="0,00" value="${centsIn(val)}"></label>`;
const finErrBox = id => `<div class="err" id="${id}" role="alert"></div>`;
const finRefreshAfter = () => { finReload(); const [r, id] = route(); if (r === 'aluno' && id) { FIN.stu = null; render(); } else if (r === 'financeiro') finFetch(id || ''); };
function finSubmit(w, f, fn, okMsg) {
  const err = $('.err', w);
  f.addEventListener('input', () => { err.textContent = ''; });
  f.onsubmit = async e => {
    e.preventDefault();
    const btn = f.querySelector('[type=submit]'); if (btn.classList.contains('loading')) return;
    btn.classList.add('loading'); err.textContent = '';
    try { const r = await fn(formObj(f)); closeSheet(); if (okMsg) toast(okMsg, 'success'); finRefreshAfter(); return r; }
    catch (x) { err.textContent = x.message; if (x.status === 401) closeSheet(); }
    finally { btn.classList.remove('loading'); }
  };
}
const money = (v, label, req) => { const c = finParse(v); if (Number.isNaN(c)) throw new Error(`${label}: valor inválido. Use, por exemplo, 150,00.`); if (req && !c) throw new Error(`${label} é obrigatório.`); return c; };

async function finChargeSheet(id) {
  const w = sheet(`${sheetHead('Cobrança')}<div id="fin-cs">${finSkel(3)}</div>`);
  let d; try { d = await api('GET', `/api/fin/charges/${id}`); } catch (e) { $('#fin-cs', w).innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const c = d.charge, live = c.status !== 'cancelada' && c.status !== 'paga';
  $('#fin-cs', w).innerHTML = `<p class="fin-cs-who"><b>${esc(c.student.name)}</b><span class="muted small">${esc(c.description)}</span></p>
    <dl class="fin-dl"><div><dt>Situação</dt><dd>${finTag(c.status)}${c.days_late ? ` <span class="fin-late small">${c.days_late} dia${c.days_late === 1 ? '' : 's'} de atraso</span>` : ''}</dd></div>
      <div><dt>Vencimento</dt><dd>${finDate(c.due_date)}</dd></div><div><dt>Valor</dt><dd class="num">${brl(c.amount_cents)}</dd></div>
      ${c.discount_cents ? `<div><dt>Desconto</dt><dd class="num">− ${brl(c.discount_cents)}</dd></div>` : ''}${c.surcharge_cents ? `<div><dt>Acréscimo</dt><dd class="num">+ ${brl(c.surcharge_cents)}</dd></div>` : ''}
      <div><dt>Total</dt><dd class="num"><b>${brl(c.total_cents)}</b></dd></div><div><dt>Pago</dt><dd class="num">${brl(c.paid_cents)}</dd></div>
      ${c.status !== 'cancelada' ? `<div><dt>Em aberto</dt><dd class="num"><b>${brl(c.open_cents)}</b></dd></div>` : `<div><dt>Motivo</dt><dd>${esc(c.cancel_reason)}</dd></div>`}</dl>
    ${live ? `<div class="row fin-acts"><button class="btn grow" data-x="pay">Registrar pagamento</button><button class="btn ghost" data-x="adjust">Ajustar</button>${c.paid_cents ? '' : '<button class="btn danger" data-x="cancel">Cancelar</button>'}</div>` : ''}
    <h3 class="fin-h3">Pagamentos</h3>${d.payments.length ? `<div class="list">${d.payments.map(finPayRow).join('')}</div>` : '<p class="muted small">Nenhum pagamento.</p>'}
    <h3 class="fin-h3">Histórico</h3>${finHistHtml(d.history)}`;
  w.addEventListener('click', e => {
    const x = e.target.closest('[data-x]'); if (!x) return;
    if (x.dataset.x === 'pay') finPaySheet(c); else if (x.dataset.x === 'adjust') finAdjustSheet(c); else if (x.dataset.x === 'cancel') finReasonSheet('Cancelar cobrança', `${c.description} · ${brl(c.total_cents)}. A cobrança fica no histórico como cancelada.`, 'Cancelar cobrança', reason => api('POST', `/api/fin/charges/${c.id}/cancel`, { reason }), 'Cobrança cancelada.');
  });
}
function finPaySheet(c) {
  const rid = finRid();
  const w = sheet(`${sheetHead('Registrar pagamento')}<p class="muted small fin-sub">${esc(c.student.name)} · ${esc(c.description)} · em aberto <b class="num">${brl(c.open_cents)}</b></p>
    <form class="fin-form" novalidate>${finMoneyField('amount', 'Valor recebido', c.open_cents, true)}
      <p class="muted xs fin-hint">Valor menor que o saldo registra um pagamento parcial; o restante continua em aberto.</p>
      <div class="field"><span>Forma de pagamento *</span><div class="crm-kinds fin-methods" role="radiogroup" aria-label="Forma de pagamento">${Object.entries(FIN_METHOD).map(([k, l], i) => `<label class="crm-kind"><input type="radio" name="method" value="${k}"${i === 0 ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
      <label class="field"><span>Data do pagamento *</span><input class="input" type="date" name="paid_at" value="${S.today}" max="${S.today}"></label>
      <label class="field"><span>Observação</span><input class="input" name="note" maxlength="200" placeholder="Ex.: pago na recepção"></label>
      ${finErrBox('fin-pay-err')}<button class="btn full" type="submit">Confirmar pagamento</button></form>`);
  const f = $('form', w);
  finSubmit(w, f, async o => {
    const amount = money(o.amount, 'Valor recebido', true);
    const r = await api('POST', '/api/fin/payments', { charge_id: c.id, amount_cents: amount, method: o.method, paid_at: o.paid_at, note: o.note || null, request_id: rid });
    setTimeout(() => finReceiptSheet(r.payment.id), 50);
    return r;
  }, 'Pagamento registrado.');
}
function finAdjustSheet(c) {
  const w = sheet(`${sheetHead('Ajustar cobrança')}<p class="muted small fin-sub">${esc(c.student.name)} · valor original <b class="num">${brl(c.amount_cents)}</b>${c.paid_cents ? ` · já pago ${brl(c.paid_cents)}` : ''}</p>
    <form class="fin-form" novalidate><label class="field"><span>Descrição *</span><input class="input" name="description" maxlength="120" value="${esc(c.description)}"></label>
      <div class="fin-2">${finMoneyField('discount', 'Desconto', c.discount_cents)}${finMoneyField('surcharge', 'Acréscimo (multa, juros)', c.surcharge_cents)}</div>
      <label class="field"><span>Vencimento *</span><input class="input" type="date" name="due_date" value="${c.due_date}"></label>
      <label class="field"><span>Motivo do ajuste *</span><input class="input" name="reason" maxlength="200" placeholder="Ex.: desconto combinado por indicação"></label>
      <p class="muted xs fin-hint">O valor original não muda. O ajuste fica no histórico com o motivo.</p>${finErrBox('fin-adj-err')}<button class="btn full" type="submit">Salvar ajuste</button></form>`);
  finSubmit(w, $('form', w), o => api('PUT', `/api/fin/charges/${c.id}`, { description: o.description, discount_cents: money(o.discount, 'Desconto') ?? 0, surcharge_cents: money(o.surcharge, 'Acréscimo') ?? 0, due_date: o.due_date, reason: o.reason }), 'Cobrança ajustada.');
}
function finReasonSheet(title, text, label, fn, okMsg) {
  const w = sheet(`${sheetHead(esc(title))}<p class="muted small fin-sub">${text}</p><form class="fin-form" novalidate>
    <label class="field"><span>Motivo *</span><input class="input" name="reason" maxlength="200" autofocus></label>${finErrBox('fin-rs-err')}<button class="btn danger full" type="submit">${esc(label)}</button></form>`);
  finSubmit(w, $('form', w), o => fn(o.reason), okMsg);
}
function finStudentOpts(cur) {
  return S.students.filter(x => x.status !== 'inativo' || x.id === cur).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(x => finOpt(x.id, esc(x.name), cur)).join('');
}
function finNewChargeSheet(studentId) {
  const rid = finRid();
  const w = sheet(`${sheetHead('Nova cobrança avulsa')}<form class="fin-form" novalidate>
    <label class="field"><span>Aluno *</span><select class="input" name="student_id">${finOpt('', 'Escolha o aluno', studentId || '')}${finStudentOpts(studentId)}</select></label>
    <label class="field"><span>Descrição *</span><input class="input" name="description" maxlength="120" placeholder="Ex.: Taxa de exame de faixa"></label>
    <div class="fin-2">${finMoneyField('amount', 'Valor', null, true)}${finMoneyField('discount', 'Desconto', null)}</div>
    <label class="field"><span>Vencimento *</span><input class="input" type="date" name="due_date" value="${S.today}"></label>
    <p class="muted xs fin-hint">Mensalidades de plano são geradas na visão geral. Use a avulsa para taxas, exames, eventos ou materiais.</p>${finErrBox('fin-nc-err')}<button class="btn full" type="submit">Criar cobrança</button></form>`);
  finSubmit(w, $('form', w), o => {
    if (!o.student_id) throw new Error('Escolha o aluno.');
    return api('POST', '/api/fin/charges', { student_id: o.student_id, description: o.description, amount_cents: money(o.amount, 'Valor', true), discount_cents: money(o.discount, 'Desconto') ?? 0, due_date: o.due_date, request_id: rid });
  }, 'Cobrança criada.');
}
async function finGenerateSheet(comp) {
  const w = sheet(`${sheetHead(`Gerar lançamentos de ${mLabel(comp)}`)}<div id="fin-gen">${finSkel(2)}</div>`);
  let d; try { d = await api('POST', '/api/fin/generate', { competence: comp, dry_run: true }); } catch (e) { $('#fin-gen', w).innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const c = d.charges, x = d.expenses;
  $('#fin-gen', w).innerHTML = `<p class="small">Mensalidades: <b>${c.created}</b> a gerar (${brl(c.total_cents)})${c.existing ? ` · ${c.existing} já gerada${c.existing === 1 ? '' : 's'}` : ''}${c.exempt ? ` · ${c.exempt} isenta${c.exempt === 1 ? '' : 's'}` : ''}${c.inactive_student ? ` · ${c.inactive_student} de aluno trancado/inativo (não gera)` : ''}.</p>
    ${c.items.length ? `<div class="list fin-gen-list">${c.items.map(i => `<div class="item"><span class="grow"><b class="ellipsis">${esc(i.student.name)}</b><span class="muted xs" style="display:block">${esc(i.plan_name)} · vence ${finDate(i.due_date)}</span></span><b class="num">${brl(i.total_cents)}</b></div>`).join('')}</div>` : ''}
    <p class="small">Despesas fixas: <b>${x.created}</b> a lançar (${brl(x.total_cents)})${x.existing ? ` · ${x.existing} já lançada${x.existing === 1 ? '' : 's'}` : ''}.</p>
    <p class="muted xs fin-hint">Gerar de novo o mesmo mês não duplica nada: só entra o que ainda não existe.</p>
    ${c.created || x.created ? '<button class="btn full" data-x="go">Gerar agora</button>' : '<div class="card empty tight">Nada a gerar neste mês.</div>'}`;
  const go = $('[data-x=go]', w);
  if (go) go.onclick = () => busy(go, async () => { const r = await api('POST', '/api/fin/generate', { competence: comp }); closeSheet(); toast(`${r.charges.created} mensalidade${r.charges.created === 1 ? '' : 's'} e ${r.expenses.created} despesa${r.expenses.created === 1 ? '' : 's'} lançada${r.expenses.created === 1 ? '' : 's'}.`, 'success'); finRefreshAfter(); });
}
function finPlanSheet(p) {
  const n = !p, x = p || { period: 'mensal', due_day: 10, active: true };
  const w = sheet(`${sheetHead(n ? 'Novo plano' : 'Editar plano')}<form class="fin-form" novalidate>
    <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="60" value="${esc(x.name || '')}" placeholder="Ex.: Mensal adulto" ${n ? 'autofocus' : ''}></label>
    <div class="fin-2">${finMoneyField('amount', 'Valor por período', x.amount_cents ?? null, true)}<label class="field"><span>Periodicidade</span><select class="input" name="period">${Object.entries(FIN_PERIOD).map(([k, l]) => finOpt(k, l, x.period)).join('')}</select></label></div>
    <div class="fin-2"><label class="field"><span>Dia de vencimento</span><input class="input" type="number" name="due_day" min="1" max="28" value="${x.due_day}"></label><label class="field"><span>Duração (meses)</span><input class="input" type="number" name="duration_months" min="1" max="120" value="${x.duration_months || ''}" placeholder="sem prazo"></label></div>
    <label class="field"><span>Descrição</span><input class="input" name="description" maxlength="300" value="${esc(x.description || '')}"></label>
    ${n ? '' : `<label class="crm-check"><input type="checkbox" name="active"${x.active ? ' checked' : ''}> Plano ativo (aceita novos alunos)</label>
      <label class="crm-check" data-apply hidden><input type="checkbox" name="apply"> Aplicar o novo valor aos ${x.active_subscriptions} aluno${x.active_subscriptions === 1 ? '' : 's'} com este plano (próximas cobranças)</label>`}
    ${finErrBox('fin-pl-err')}<button class="btn full" type="submit">${n ? 'Criar plano' : 'Salvar'}</button>
    ${n ? '' : '<button class="btn ghost full fin-mt" type="button" data-x="hist">Histórico de alterações</button>'}</form>`);
  const f = $('form', w);
  if (!n) {
    const sync = () => { const c = finParse(f.elements.namedItem('amount').value); $('[data-apply]', w).hidden = !(x.active_subscriptions && c !== x.amount_cents && !Number.isNaN(c)); };
    f.elements.namedItem('amount').addEventListener('input', sync);
    $('[data-x=hist]', w).onclick = () => finPlanHistSheet(x);
  }
  finSubmit(w, f, o => {
    const b = { name: o.name, amount_cents: money(o.amount, 'Valor', false) ?? 0, period: o.period, due_day: +o.due_day || 10, duration_months: o.duration_months ? +o.duration_months : null, description: o.description || null };
    if (n) return api('POST', '/api/fin/plans', b);
    return api('PUT', `/api/fin/plans/${x.id}`, { ...b, active: !!o.active, apply_to_active: !!o.apply });
  }, n ? 'Plano criado.' : 'Plano salvo.');
}
async function finPlanHistSheet(p) {
  const w = sheet(`${sheetHead('Histórico do plano')}<p class="muted small fin-sub">${esc(p.name)}</p><div id="fin-ph">${finSkel(2)}</div>`);
  try { const d = await api('GET', `/api/fin/plans/${p.id}/history`); $('#fin-ph', w).innerHTML = finHistHtml(d.items); } catch (e) { $('#fin-ph', w).innerHTML = `<div class="card empty">${esc(e.message)}</div>`; }
}
async function finSubSheet(studentId, sub) {
  const n = !sub;
  let plans = [];
  if (n) { try { plans = (await api('GET', '/api/fin/plans')).items.filter(p => p.active); } catch (e) { toast(e.message, 'error'); return; } }
  if (n && !plans.length) { sheet(`${sheetHead('Associar plano')}<div class="card empty"><b>Nenhum plano ativo</b>Crie os planos em Financeiro › Planos.<div class="crm-empty-act"><a class="btn ghost sm" href="#financeiro/planos" data-act="close-sheet">Ir para planos</a></div></div>`); return; }
  const x = sub || { due_day: plans[0].due_day, discount_cents: 0 };
  const w = sheet(`${sheetHead(n ? 'Associar plano' : 'Plano do aluno')}${n ? '' : `<p class="muted small fin-sub">${esc(sub.plan.name)} · ${sub.period_label} · desde ${finDate(sub.start_date)}${sub.status !== 'ativa' ? ` · encerrado (${esc(sub.end_reason || '')})` : ''}</p>`}
    <form class="fin-form" novalidate>
      ${n ? `<label class="field"><span>Plano *</span><select class="input" name="plan_id">${plans.map(p => finOpt(p.id, `${esc(p.name)} · ${brl(p.amount_cents)} ${p.period_label.toLowerCase()}`, plans[0].id)).join('')}</select></label>
        <label class="field"><span>Início *</span><input class="input" type="date" name="start_date" value="${S.today}"></label>` : finMoneyField('amount', 'Valor por período', sub.amount_cents, true)}
      <div class="fin-2">${finMoneyField('discount', 'Desconto por período', x.discount_cents)}<label class="field"><span>Dia de vencimento</span><input class="input" type="number" name="due_day" min="1" max="28" value="${x.due_day}"></label></div>
      ${n ? '' : `<label class="field"><span>Término</span><input class="input" type="date" name="end_date" value="${sub.end_date || ''}"></label>`}
      <label class="field"><span>Observação</span><input class="input" name="notes" maxlength="300" value="${esc(x.notes || '')}"></label>
      ${n ? '' : '<label class="field"><span>Motivo (obrigatório se mudar valor ou desconto)</span><input class="input" name="reason" maxlength="200"></label>'}
      ${finErrBox('fin-sub-err')}${!n && sub.status !== 'ativa' ? '' : `<button class="btn full" type="submit">${n ? 'Associar' : 'Salvar'}</button>`}
      ${!n && sub.status === 'ativa' ? '<button class="btn danger full fin-mt" type="button" data-x="end">Encerrar plano</button>' : ''}</form>`);
  const f = $('form', w);
  if (n) f.elements.namedItem('plan_id').onchange = e => { const p = plans.find(q => q.id === e.target.value); if (p) f.elements.namedItem('due_day').value = p.due_day; };
  const end = $('[data-x=end]', w);
  if (end) end.onclick = () => finReasonSheet('Encerrar plano do aluno', `${esc(sub.plan.name)}. Novas mensalidades deixam de ser geradas a partir de hoje; as já lançadas continuam.`, 'Encerrar plano',
    reason => api('POST', `/api/fin/subscriptions/${sub.id}/end`, { reason }), 'Plano encerrado.');
  finSubmit(w, f, o => {
    if (n) return api('POST', '/api/fin/subscriptions', { student_id: studentId, plan_id: o.plan_id, start_date: o.start_date, due_day: +o.due_day, discount_cents: money(o.discount, 'Desconto') ?? 0, notes: o.notes || null });
    return api('PUT', `/api/fin/subscriptions/${sub.id}`, { amount_cents: money(o.amount, 'Valor', false) ?? 0, discount_cents: money(o.discount, 'Desconto') ?? 0, due_day: +o.due_day, end_date: o.end_date || null, notes: o.notes || null, reason: o.reason || undefined });
  }, n ? 'Plano associado.' : 'Plano do aluno salvo.');
}
async function finExpenseSheet(e) {
  const n = !e, cats = (await finCats()).filter(k => k.active || (e && k.id === e.category.id));
  const rid = finRid(), x = e || { due_date: S.today };
  const w = sheet(`${sheetHead(n ? 'Nova despesa' : 'Despesa')}${!n ? `<p class="muted small fin-sub">${finTag(e.status, FIN_EST)}${e.recurrence_id ? ' · despesa fixa' : ''}${e.paid_at ? ` · paga em ${finDate(e.paid_at)} (${FIN_METHOD[e.paid_method]})` : ''}${e.cancel_reason ? ` · ${esc(e.cancel_reason)}` : ''}</p>` : ''}
    <form class="fin-form" novalidate>
      <label class="field"><span>Descrição *</span><input class="input" name="description" maxlength="120" value="${esc(x.description || '')}" placeholder="Ex.: Aluguel" ${n ? 'autofocus' : ''}></label>
      <div class="fin-2"><label class="field"><span>Categoria *</span><select class="input" name="category_id">${cats.map(k => finOpt(k.id, esc(k.name), x.category ? x.category.id : cats[0] && cats[0].id)).join('')}</select></label>${finMoneyField('amount', 'Valor', x.amount_cents ?? null, true)}</div>
      <label class="field"><span>Vencimento *</span><input class="input" type="date" name="due_date" value="${x.due_date}"></label>
      <label class="field"><span>Observação</span><input class="input" name="note" maxlength="300" value="${esc(x.note || '')}"></label>
      ${n ? `<label class="crm-check"><input type="checkbox" name="recurring"> Repete todo mês (despesa fixa)</label>
        <label class="crm-check"><input type="checkbox" name="paid"> Já está paga</label>
        <label class="field" data-paid hidden><span>Forma de pagamento</span><select class="input" name="paid_method">${Object.entries(FIN_METHOD).map(([k, l]) => finOpt(k, l, 'pix')).join('')}</select></label>` : ''}
      ${finErrBox('fin-exp-err')}
      ${n || (e.status !== 'paga' && e.status !== 'cancelada') ? `<button class="btn full" type="submit">${n ? 'Registrar despesa' : 'Salvar alterações'}</button>` : ''}
      ${!n ? `<div class="row fin-acts fin-mt">${e.status === 'paga' ? '<button class="btn ghost grow" type="button" data-x="unpay">Estornar pagamento</button>' : e.status !== 'cancelada' ? '<button class="btn grow" type="button" data-x="pay">Marcar como paga</button><button class="btn danger" type="button" data-x="cancel">Cancelar</button>' : ''}</div>
        <button class="btn ghost full fin-mt" type="button" data-x="hist">Histórico</button>` : ''}</form>`);
  const f = $('form', w);
  if (n) f.elements.namedItem('paid').onchange = ev => { $('[data-paid]', w).hidden = !ev.target.checked; };
  if (!n) w.addEventListener('click', ev => {
    const b = ev.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'pay') finExpPaySheet(e);
    else if (b.dataset.x === 'unpay') finReasonSheet('Estornar pagamento da despesa', `${esc(e.description)} · ${brl(e.amount_cents)}. A despesa volta a ficar a pagar.`, 'Estornar', reason => api('POST', `/api/fin/expenses/${e.id}/unpay`, { reason }), 'Pagamento estornado.');
    else if (b.dataset.x === 'cancel') finReasonSheet('Cancelar despesa', `${esc(e.description)} · ${brl(e.amount_cents)}.`, 'Cancelar despesa', reason => api('POST', `/api/fin/expenses/${e.id}/cancel`, { reason }), 'Despesa cancelada.');
    else if (b.dataset.x === 'hist') finExpHistSheet(e);
  });
  finSubmit(w, f, o => {
    const b = { description: o.description, category_id: o.category_id, amount_cents: money(o.amount, 'Valor', true), due_date: o.due_date, note: o.note || null };
    if (n) return api('POST', '/api/fin/expenses', { ...b, recurring: !!o.recurring, paid: !!o.paid, paid_method: o.paid ? o.paid_method : undefined, request_id: rid });
    return api('PUT', `/api/fin/expenses/${e.id}`, b);
  }, n ? 'Despesa registrada.' : 'Despesa salva.');
}
function finExpPaySheet(e) {
  const w = sheet(`${sheetHead('Pagar despesa')}<p class="muted small fin-sub">${esc(e.description)} · <b class="num">${brl(e.amount_cents)}</b></p><form class="fin-form" novalidate>
    <label class="field"><span>Forma de pagamento *</span><select class="input" name="method">${Object.entries(FIN_METHOD).map(([k, l]) => finOpt(k, l, 'pix')).join('')}</select></label>
    <label class="field"><span>Data *</span><input class="input" type="date" name="paid_at" value="${S.today}" max="${S.today}"></label>${finErrBox('fin-ep-err')}<button class="btn full" type="submit">Confirmar pagamento</button></form>`);
  finSubmit(w, $('form', w), o => api('POST', `/api/fin/expenses/${e.id}/pay`, { method: o.method, paid_at: o.paid_at }), 'Despesa paga.');
}
async function finExpHistSheet(e) {
  const w = sheet(`${sheetHead('Histórico da despesa')}<p class="muted small fin-sub">${esc(e.description)}</p><div id="fin-eh">${finSkel(2)}</div>`);
  try { const d = await api('GET', `/api/fin/expenses/${e.id}/history`); $('#fin-eh', w).innerHTML = finHistHtml(d.items); } catch (x) { $('#fin-eh', w).innerHTML = `<div class="card empty">${esc(x.message)}</div>`; }
}
async function finRecSheet(r) {
  const cats = (await finCats()).filter(k => k.active || k.id === r.category.id);
  const w = sheet(`${sheetHead('Despesa fixa')}<form class="fin-form" novalidate>
    <label class="field"><span>Descrição *</span><input class="input" name="description" maxlength="120" value="${esc(r.description)}"></label>
    <div class="fin-2"><label class="field"><span>Categoria</span><select class="input" name="category_id">${cats.map(k => finOpt(k.id, esc(k.name), r.category.id)).join('')}</select></label>${finMoneyField('amount', 'Valor', r.amount_cents, true)}</div>
    <div class="fin-2"><label class="field"><span>Dia de vencimento</span><input class="input" type="number" name="due_day" min="1" max="28" value="${r.due_day}"></label><label class="field"><span>Último mês</span><input class="input" type="month" name="end_month" value="${r.end_month || ''}"></label></div>
    <label class="crm-check"><input type="checkbox" name="active"${r.active ? ' checked' : ''}> Ativa (lança nos próximos meses)</label>
    <p class="muted xs fin-hint">Mudanças valem para os próximos lançamentos; despesas já lançadas não mudam.</p>${finErrBox('fin-rec-err')}<button class="btn full" type="submit">Salvar</button></form>`);
  finSubmit(w, $('form', w), o => api('PUT', `/api/fin/expense-recurrences/${r.id}`, { description: o.description, category_id: o.category_id, amount_cents: money(o.amount, 'Valor', true), due_day: +o.due_day, end_month: o.end_month || null, active: !!o.active }), 'Despesa fixa salva.');
}
async function finCatsSheet() {
  const cats = await finCats(true);
  const w = sheet(`${sheetHead('Categorias de despesa')}<div class="list">${cats.map(k => `<div class="item"><span class="grow">${esc(k.name)} <span class="muted xs">${k.expenses}</span></span>
      <button class="btn ghost sm" data-k="${k.id}" data-on="${k.active ? 0 : 1}">${k.active ? 'Desativar' : 'Ativar'}</button></div>`).join('')}</div>
    <form class="fin-form row" novalidate><input class="input grow" name="name" maxlength="40" placeholder="Nova categoria"><button class="btn sm" type="submit">Adicionar</button></form>${finErrBox('fin-cat-err')}`);
  const err = $('.err', w);
  w.addEventListener('click', async e => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    try { await api('PUT', `/api/fin/expense-categories/${b.dataset.k}`, { active: b.dataset.on === '1' }); FIN.cats = null; finCatsSheet(); } catch (x) { err.textContent = x.message; }
  });
  $('form', w).onsubmit = async e => {
    e.preventDefault(); const name = e.target.elements.namedItem('name').value;
    try { await api('POST', '/api/fin/expense-categories', { name }); FIN.cats = null; finCatsSheet(); } catch (x) { err.textContent = x.message; }
  };
}
async function finReceiptSheet(id) {
  const w = sheet(`${sheetHead('Recibo')}<div id="fin-rc">${finSkel(3)}</div>`);
  let d; try { d = await api('GET', `/api/fin/payments/${id}`); } catch (e) { $('#fin-rc', w).innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const p = d.payment, c = d.charge;
  $('#fin-rc', w).innerHTML = `<article class="fin-rcpt">
      <header><b>${esc(d.receipt.academy)}</b><span>Recibo nº ${p.receipt_no}</span></header>
      ${p.reversed_at ? `<p class="fin-rcpt-rev">ESTORNADO em ${finWhen(p.reversed_at)}${p.reverse_reason ? ` · ${esc(p.reverse_reason)}` : ''}</p>` : ''}
      <p>Recebemos de <b>${esc(d.receipt.payer_name || p.student.name)}</b>${d.receipt.payer_role === 'responsavel' ? ' (responsável)' : ''} a quantia de <b class="num">${brl(p.amount_cents)}</b>, referente a <b>${esc(c.description)}${d.receipt.payer_role === 'responsavel' ? ` de ${esc(d.receipt.student_name || p.student.name)}` : ''}</b> (vencimento ${finDate(c.due_date)}).</p>
      <dl class="fin-dl"><div><dt>Data do pagamento</dt><dd>${finDate(p.paid_at)}</dd></div><div><dt>Forma</dt><dd>${FIN_METHOD[p.method]}</dd></div>
        <div><dt>Situação da cobrança</dt><dd>${c.status === 'paga' ? 'Quitada' : `Em aberto: ${brl(c.open_cents)}`}</dd></div>${p.note ? `<div><dt>Observação</dt><dd>${esc(p.note)}</dd></div>` : ''}</dl>
      <footer class="muted xs">Registrado por ${esc(p.staff ? p.staff.name : '—')} em ${finWhen(p.created_at)}. Pagamento registrado manualmente pela academia.</footer></article>
    <div class="row fin-acts no-print"><button class="btn grow" data-x="print">${I('download', 15)} Imprimir ou salvar em PDF</button>${p.reversed_at ? '' : '<button class="btn danger" data-x="reverse">Estornar</button>'}</div>`;
  w.addEventListener('click', e => {
    const b = e.target.closest('[data-x]'); if (!b) return;
    if (b.dataset.x === 'print') { document.body.classList.add('fin-printing'); setTimeout(() => { window.print(); document.body.classList.remove('fin-printing'); }, 30); }
    else if (b.dataset.x === 'reverse') finReasonSheet('Estornar pagamento', `Recibo nº ${p.receipt_no} · ${brl(p.amount_cents)}. O pagamento fica no histórico como estornado e o valor volta a ficar em aberto na cobrança.`, 'Estornar pagamento',
      reason => api('POST', `/api/fin/payments/${p.id}/reverse`, { reason }), 'Pagamento estornado.');
  });
}

// Linha com data-id é botão dentro de .list: abre o detalhe certo.
const finFind = id => [FIN.ov && FIN.ov.upcoming, FIN.ch && FIN.ch.items, FIN.stu && FIN.stu.charges].flatMap(x => x || []).find(c => c.id === id);
Object.assign(ACT, {
  'fin-retry': () => finFetch(route()[1] || ''),
  'fin-month': el => { FIN.month = mAdd(FIN.month || S.today.slice(0, 7), +el.dataset.d); finFetch(''); finPaint(); },
  'fin-emonth': el => { FIN.emonth = mAdd(FIN.emonth || S.today.slice(0, 7), +el.dataset.d); finFetch('despesas'); finPaint(); },
  'fin-rmonth': el => { FIN.rmonth = mAdd(FIN.rmonth || S.today.slice(0, 7), +el.dataset.d); FIN.rep = null; finPaint(); api('GET', `/api/fin/report?month=${FIN.rmonth}`).then(r => { FIN.rep = r; finPaint(); }).catch(e => toast(e.message, 'error')); },
  'fin-ch-filter': el => { FIN.cf.status = el.dataset.id; finFetch('cobrancas'); finPaint(); },
  'fin-del-min': el => { FIN.dmin = +el.dataset.id; finFetch('inadimplencia'); finPaint(); },
  'fin-pay-filter': el => { FIN.pf.status = el.dataset.id; finFetch('pagamentos'); finPaint(); },
  'fin-exp-filter': el => { FIN.ef.status = el.dataset.id; finFetch('despesas'); finPaint(); },
  'fin-charge': el => finChargeSheet(el.dataset.id),
  'fin-charge-new': el => finNewChargeSheet(el.dataset.id || ''),
  'fin-receipt': el => finReceiptSheet(el.dataset.id),
  'fin-generate': el => finGenerateSheet(el.dataset.c),
  'fin-expense-new': () => finExpenseSheet(null),
  'fin-expense': el => { const e = FIN.exp && FIN.exp.items.find(x => x.id === el.dataset.id); if (e) finExpenseSheet(e); },
  'fin-rec': el => { const r = FIN.exp && FIN.exp.recurrences.find(x => x.id === el.dataset.id); if (r) finRecSheet(r); },
  'fin-cats': () => finCatsSheet(),
  'fin-portal-toggle': async el => {
    try { const r = await api('PUT', '/api/fin/portal-settings', { enabled: el.dataset.on === '1' }); FIN.portal = r.enabled; toast(r.enabled ? 'Mensalidades ligadas no Portal do Aluno.' : 'Mensalidades desligadas no Portal.', 'success'); finPaint(); }
    catch (e) { if (e.status !== 401) toast(e.message, 'error'); }
  },
  'fin-plan-new': () => finPlanSheet(null),
  'fin-plan': el => { const p = FIN.plans && FIN.plans.items.find(x => x.id === el.dataset.id); if (p) finPlanSheet(p); },
  'fin-sub-new': el => finSubSheet(el.dataset.id, null),
  'fin-sub': el => { const s = FIN.stu && FIN.stu.subscriptions && FIN.stu.subscriptions.find(x => x.id === el.dataset.id); if (s) finSubSheet(s.student.id, s); },
  'fin-open-student': el => { S.ui.nextTab = 'financeiro'; FIN.stu = null; }   // o link (href #aluno/id) navega; a ficha abre na aba Financeiro
});
