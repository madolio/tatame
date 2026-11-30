// Portal do Aluno e da Família: Mensalidades e recibos (SOMENTE LEITURA).
// Mostra o que o Financeiro da academia já registrou, por aluno: plano, cobranças, situação, pagamentos e recibos.
// Nada é calculado, criado ou simulado aqui; não há botão de pagar. Toda regra de acesso é do servidor
// (/api/portal/students/:id/finance): aluno vê o que é dele, responsável vê cada filho separado, e a academia decide se exibe
// (desligado por padrão: o servidor responde 501 e a tela simplesmente não aparece).
// Arquivo fora da lista offline da PWA do portal (mesmo padrão de aluno/autoservico.js).
(() => {
  'use strict';
  const P = window.TatamePortal;
  if (!P) return;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const brl = c => BRL.format((c || 0) / 100);
  const dbr = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
  const first = n => String(n || '').split(' ')[0];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const STATUS = { aberta: ['A vencer', ''], parcial: ['Parcial', 'warn'], vencida: ['Vencida', 'red'], paga: ['Paga', 'good'] };
  const multi = c => c.me.students.length > 1;
  const arg = () => decodeURIComponent((location.hash.replace(/^#\/?/, '').split('/')[1]) || '');
  const ST = { ctx: null, data: null, receipt: null };

  const back = to => `<a class="link-btn ps-back" href="#/${to}">‹ ${to === 'inicio' ? 'Voltar ao Início' : 'Voltar às mensalidades'}</a>`;

  // Cartão do Início: uma linha de situação, sem tom de cobrança. Some sozinho se a academia não exibe (501) ou sem o módulo.
  // Alerta de atraso (decisão 2A): valor em destaque, sem tom de cobrança; o pagamento continua sendo feito na academia.
  function pfOverdueAlert(c, s) {
    if (!s || !(s.overdue_cents > 0)) return '';
    const quem = multi(c) ? ` de ${esc(first(c.student.name))}` : '';
    return `<div class="pf-alert" role="status"><b>${brl(s.overdue_cents)} em atraso${quem}</b><span>${s.overdue_count === 1 ? '1 mensalidade vencida' : `${s.overdue_count} mensalidades vencidas`}. O pagamento é feito na academia; se já pagou, a recepção atualiza aqui.</span></div>`;
  }
  window.TatamePortalFinanceCard = async function financeCard(c) {
    if (!c.me.finance) return '';   // desligado (padrão): nem pede à API
    let d;
    try { d = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/finance`); }
    catch (e) { if (e.status === 401) throw e; return ''; }
    const s = d.summary;
    const line = s.overdue_cents > 0
      ? `<b class="pf-bad">${brl(s.overdue_cents)}</b> ${s.overdue_count === 1 ? 'vencido' : `vencidos em ${s.overdue_count} mensalidades`}.`
      : s.next_due ? `Em dia. Próximo vencimento em <b>${dbr(s.next_due.date)}</b> · ${brl(s.next_due.cents)}.`
      : s.open_cents > 0 ? `${brl(s.open_cents)} em aberto.` : 'Nenhuma mensalidade em aberto.';
    return `<section class="card" aria-label="Mensalidades">
      <div class="sec-head"><h2>Mensalidades${multi(c) ? ` de ${esc(first(c.student.name))}` : ''}</h2><a class="link-btn" href="#/mensalidades">Ver e recibos</a></div>
      ${s.overdue_cents > 0 ? pfOverdueAlert(c, s) : `<p class="pf-line">${line}</p>`}</section>`;
  };

  function chargeRow(ch) {
    const [label, tone] = STATUS[ch.status] || [ch.status, ''];
    const extra = [ch.discount_cents ? `desconto de ${brl(ch.discount_cents)}` : '', ch.surcharge_cents ? `acréscimo de ${brl(ch.surcharge_cents)}` : ''].filter(Boolean).join(' · ');
    return `<article class="ps-card pf-charge${ch.status === 'vencida' ? ' is-late' : ''}">
      <div class="ps-card-top"><div class="grow"><div class="ps-card-title">${esc(ch.description)}</div>
        <div class="ps-meta">Vence em ${dbr(ch.due_date)}${ch.days_late ? ` · ${ch.days_late} dia${ch.days_late === 1 ? '' : 's'} de atraso` : ''}</div></div>
        <span class="pill ${tone}">${label}</span></div>
      <div class="pf-amt"><b class="pf-num">${brl(ch.total_cents)}</b>${extra ? `<span class="ps-meta">${esc(extra)}</span>` : ''}</div>
      ${ch.paid_cents > 0 && ch.status !== 'paga' ? `<div class="ps-meta">Pago ${brl(ch.paid_cents)} · falta ${brl(ch.open_cents)}</div>` : ''}
    </article>`;
  }
  function paymentRow(p) {
    return `<a class="ps-card pf-pay" href="#/mensalidades/${esc(p.id)}" aria-label="Recibo número ${p.receipt_no}">
      <div class="ps-card-top"><div class="grow"><div class="ps-card-title">${esc(p.charge_description)}</div>
        <div class="ps-meta">Pago em ${dbr(p.paid_at)} · ${esc(p.method_label)} · recibo nº ${p.receipt_no}</div></div>
        <b class="pf-num">${brl(p.amount_cents)}</b></div>
      <span class="pf-go">Ver recibo ›</span></a>`;
  }
  function listBody(c) {
    const d = ST.data, s = d.summary, nome = esc(first(c.student.name));
    return `${back('inicio')}${pfOverdueAlert(c, s)}
      <section class="stats two" aria-label="Resumo">
        <div class="stat"><span class="stat-n">${brl(s.open_cents)}</span><span class="stat-l">em aberto</span></div>
        <div class="stat"><span class="stat-n${s.overdue_cents > 0 ? ' pf-bad' : ''}">${brl(s.overdue_cents)}</span><span class="stat-l">${s.overdue_cents > 0 ? `vencido${s.overdue_count > 1 ? 's' : ''} (${s.overdue_count})` : 'vencido'}</span></div>
      </section>
      ${d.plans.length ? `<div class="ps-sec"><h2>${multi(c) ? `Plano de ${nome}` : 'Meu plano'}</h2></div>
        <div class="ps-list">${d.plans.map(p => `<article class="ps-card"><div class="ps-card-top"><div class="grow"><div class="ps-card-title">${esc(p.name)}</div>
          <div class="ps-meta">${esc(p.period_label)} · vence todo dia ${p.due_day}</div></div><b class="pf-num">${brl(p.total_cents)}</b></div></article>`).join('')}</div>` : ''}
      <div class="ps-sec"><h2>Mensalidades</h2><span class="hint">${d.charges.length} registro${d.charges.length === 1 ? '' : 's'}</span></div>
      ${d.charges.length ? `<div class="ps-list">${d.charges.map(chargeRow).join('')}</div>`
        : `<div class="card empty">Nenhuma mensalidade registrada${multi(c) ? ` para ${nome}` : ''} ainda.</div>`}
      <div class="ps-sec"><h2>Pagamentos e recibos</h2><span class="hint">${d.payments.length}</span></div>
      ${d.payments.length ? `<div class="ps-list">${d.payments.map(paymentRow).join('')}</div>` : '<div class="card empty">Nenhum pagamento registrado ainda.</div>'}
      <p class="hint pf-foot">Os valores vêm do financeiro da academia, que registra cada pagamento. Aqui você só consulta.</p>`;
  }
  function receiptBody() {
    const r = ST.receipt.receipt;
    return `${back('mensalidades')}
      <article class="pf-receipt card" aria-label="Recibo">
        <header><b>${esc(r.academy)}</b><span>Recibo nº ${r.number}</span></header>
        <p>Recebemos de <b>${esc(r.payer_name || r.student_name)}</b>${r.payer_role === 'responsavel' ? ' (responsável)' : ''} a quantia de <b class="pf-num">${brl(r.amount_cents)}</b>, referente a <b>${esc(r.charge.description)}${r.payer_role === 'responsavel' ? ` de ${esc(r.student_name)}` : ''}</b> (vencimento ${dbr(r.charge.due_date)}).</p>
        <dl class="pf-dl"><div><dt>Data do pagamento</dt><dd>${dbr(r.paid_at)}</dd></div><div><dt>Forma</dt><dd>${esc(r.method_label)}</dd></div>
          <div><dt>Situação da cobrança</dt><dd>${r.charge_open_cents === 0 ? 'Quitada' : `Em aberto: ${brl(r.charge_open_cents)}`}</dd></div></dl>
        <footer class="hint">Pagamento registrado pela academia.</footer>
      </article>
      <div class="ps-ag-bar pf-noprint"><button type="button" class="btn sm" data-pf="print">Imprimir ou salvar em PDF</button></div>`;
  }

  P.addPage('mensalidades', {
    label: 'Mensalidades',
    title: () => (UUID.test(arg()) ? 'Recibo' : 'Mensalidades'),
    sub: c => (UUID.test(arg()) ? 'Comprovante de um pagamento registrado pela academia' : multi(c) ? `Situação e recibos de ${esc(first(c.student.name))}` : 'Situação, pagamentos e recibos'),
    async render(c) {
      ST.ctx = c;
      const id = arg(), sid = encodeURIComponent(c.student.id);
      try {
        if (id) {
          if (!UUID.test(id)) return `${back('mensalidades')}<div class="card empty">Recibo não encontrado.</div>`;
          ST.receipt = await c.api('GET', `/api/portal/students/${sid}/finance/receipts/${encodeURIComponent(id)}`);
          if (!P.isCurrent(c, 'mensalidades')) return null;
          return receiptBody();
        }
        ST.data = await c.api('GET', `/api/portal/students/${sid}/finance`);
      } catch (e) {
        if (e.status === 401) throw e;
        const gone = e.status === 501;
        return `${back(id ? 'mensalidades' : 'inicio')}<div class="card empty"><b>${gone ? 'Indisponível' : 'Não encontrado'}</b>${gone ? 'A academia ainda não exibe as mensalidades no Portal.' : esc(e.message)}</div>`;
      }
      if (!P.isCurrent(c, 'mensalidades')) return null;
      return listBody(c);
    }
  }, 'inicio');

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-pf=print]'); if (!b) return;
    document.body.classList.add('pf-printing');
    setTimeout(() => { window.print(); document.body.classList.remove('pf-printing'); }, 30);
  });
})();
