// Portal do Aluno e da Família: Mensalidades e recibos. A cobrança e sua baixa permanecem sob controle da equipe.
// Mostra o que o Financeiro da academia registrou; Pix manual não altera o saldo até a equipe lançar a baixa.
// Simulação existe somente no ambiente Pages de demonstração, com flag explícita. Toda regra de acesso é do servidor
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
  const ST = { ctx: null, data: null, receipt: null, pix: null, pixBusy: false, pixError: '' };

  function pixQrSvg(code) {
    const s = String(code || 'TATAME'), n = 21;
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    const cells = [];
    const finder = (r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
    const finderOn = (r, c) => {
      const lr = r >= n - 7 ? r - (n - 7) : r, lc = c >= n - 7 ? c - (n - 7) : c;
      return lr === 0 || lr === 6 || lc === 0 || lc === 6 || (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4);
    };
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      let on = false;
      if (finder(r, c)) on = finderOn(r, c);
      else { h ^= (r * 31 + c * 17 + s.charCodeAt((r * n + c) % s.length)); h = Math.imul(h, 16777619); on = ((h >>> 0) % 2) === 0; }
      if (on) cells.push(`<rect x="${c + 1}" y="${r + 1}" width="1" height="1" fill="#111"/>`);
    }
    return `<svg viewBox="0 0 ${n + 2} ${n + 2}" width="156" height="156" role="img" aria-label="QR ilustrativo da demonstração Pix" style="background:#fff;border-radius:10px;padding:6px;display:block">${cells.join('')}</svg>`;
  }

  function pixBox(ch) {
    if (!ST.pix || ST.pix.charge_id !== ch.id) return '';
    const px = ST.pix;
    return `<div class="pf-pix-box" style="margin-top:12px;padding:14px;border-radius:12px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.1)">
      <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:center">
        ${px.mode === 'sandbox' ? pixQrSvg(px.br_code) : ''}
        <div style="flex:1;min-width:200px">
          <div style="font-weight:600;margin-bottom:4px">Pix · ${brl(px.amount_cents)} ${px.simulated ? '<span class="pill warn pf-sim-tag" style="margin-left:6px">Simulação</span>' : ''}</div>
          <div class="ps-meta" style="margin-bottom:8px">${px.mode === 'sandbox'
            ? '<b>Demonstração:</b> QR e código copia-e-cola são ilustrativos e não recebem dinheiro. Use apenas “Simular pagamento”.'
            : px.mode === 'manual'
              ? 'Pix manual da academia. Envie o comprovante à equipe; a cobrança permanece pendente até a baixa manual autorizada.'
              : 'Use o código Pix copia-e-cola. A cobrança só será baixada após confirmação do provedor.'}</div>
          <textarea readonly rows="2" style="width:100%;font-size:11.5px;padding:8px;border-radius:8px;background:rgba(0,0,0,0.35);color:inherit;border:1px solid rgba(255,255,255,0.12);resize:none">${esc(px.br_code)}</textarea>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">
            <button type="button" class="btn sm" data-pf-copy="${esc(px.br_code)}">${px.mode === 'sandbox' ? 'Copiar código ilustrativo' : 'Pix Copia e Cola'}</button>
            ${px.simulated ? `<button type="button" class="btn sm ghost" data-pf-sandbox="${esc(ch.id)}" ${ST.pixBusy ? 'disabled' : ''}>${ST.pixBusy ? 'Simulando…' : 'Simular pagamento'}</button>` : ''}
          </div>
        </div>
      </div>
    </div>`;
  }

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
      ${ch.status !== 'paga' && ch.open_cents > 0 ? (ST.data?.pix?.available ? `<div style="margin-top:10px"><button type="button" class="btn sm" data-pf-pix="${esc(ch.id)}">${ST.pix && ST.pix.charge_id === ch.id ? 'Ocultar Pix' : `Pagar com Pix${ST.data.pix.simulated ? ' (simulação)' : ''}`}</button></div>${pixBox(ch)}` : `<div class="ps-meta pf-pix-off" style="margin-top:10px">Pix indisponível no momento.${ST.pixError ? ` ${esc(ST.pixError)}` : ''}</div>`) : ''}
    </article>`;
  }
  function paymentRow(p) {
    return `<a class="ps-card pf-pay" href="#/mensalidades/${esc(p.id)}" aria-label="Recibo número ${p.receipt_no}">
      <div class="ps-card-top"><div class="grow"><div class="ps-card-title">${esc(p.charge_description)}</div>
        <div class="ps-meta">Pago em ${dbr(p.paid_at)} · ${esc(p.method_label)} · recibo nº ${p.receipt_no}${p.simulated ? ' <span class="pill warn pf-sim-tag">Simulação</span>' : ''}</div></div>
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
        <header><b>${esc(r.academy)}</b><span>Recibo nº ${r.number}${r.simulated ? ' · <b class="pf-sim-tag">SIMULAÇÃO</b>' : ''}</span></header>
        <p>Recebemos de <b>${esc(r.payer_name || r.student_name)}</b>${r.payer_role === 'responsavel' ? ' (responsável)' : ''} a quantia de <b class="pf-num">${brl(r.amount_cents)}</b>, referente a <b>${esc(r.charge.description)}${r.payer_role === 'responsavel' ? ` de ${esc(r.student_name)}` : ''}</b> (vencimento ${dbr(r.charge.due_date)}).</p>
        <dl class="pf-dl"><div><dt>Data do pagamento</dt><dd>${dbr(r.paid_at)}</dd></div><div><dt>Forma</dt><dd>${esc(r.method_label)}</dd></div>
          <div><dt>Situação da cobrança</dt><dd>${r.charge_open_cents === 0 ? 'Quitada' : `Em aberto: ${brl(r.charge_open_cents)}`}</dd></div></dl>
        <footer class="hint">${r.simulated ? 'Pagamento SIMULADO em ambiente de demonstração: não houve transferência de dinheiro.' : 'Pagamento registrado pela academia.'}</footer>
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

  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-pf=print]');
    if (b) {
      document.body.classList.add('pf-printing');
      setTimeout(() => { window.print(); document.body.classList.remove('pf-printing'); }, 30);
      return;
    }
    const pixBtn = e.target.closest('[data-pf-pix]');
    if (pixBtn && ST.ctx) {
      const cid = pixBtn.dataset.pfPix;
      if (ST.pix && ST.pix.charge_id === cid) { ST.pix = null; P.refresh?.(); return; }
      pixBtn.disabled = true;
      try {
        const sid = encodeURIComponent(ST.ctx.student.id);
        const r = await ST.ctx.api('POST', `/api/portal/students/${sid}/finance/charges/${encodeURIComponent(cid)}/pix`, {});
        ST.pix = r.pix;
        const main = $('#main') || $('#root');
        if (main && ST.data) {
          const wrap = document.querySelector('.pf-charge');
          if (wrap) { location.hash = '#/mensalidades'; window.dispatchEvent(new HashChangeEvent('hashchange')); }
        }
      } catch (err) {
        ST.pixError = err.message || 'Não foi possível gerar o Pix agora.';
        if (err.status === 503) ST.data.pix = { available: false, simulated: false };
        P.refresh?.();
      } finally {
        pixBtn.disabled = false;
      }
      return;
    }
    const copyBtn = e.target.closest('[data-pf-copy]');
    if (copyBtn) {
      try { if (navigator.clipboard) await navigator.clipboard.writeText(copyBtn.dataset.pfCopy); } catch {}
      copyBtn.textContent = 'Código Pix copiado!';
      setTimeout(() => { copyBtn.textContent = 'Pix Copia e Cola'; }, 2200);
      return;
    }
    const sbBtn = e.target.closest('[data-pf-sandbox]');
    if (sbBtn && ST.ctx && !ST.pixBusy) {
      ST.pixBusy = true;
      sbBtn.disabled = true;
      sbBtn.textContent = 'Confirmando…';
      try {
        const sid = encodeURIComponent(ST.ctx.student.id), cid = encodeURIComponent(sbBtn.dataset.pfSandbox);
        await ST.ctx.api('POST', `/api/portal/students/${sid}/finance/charges/${cid}/pix/sandbox-confirm`, {});
        ST.pix = null;
        window.dispatchEvent(new HashChangeEvent('hashchange'));
      } catch (err) {
        alert(err.message || 'Falha ao simular pagamento.');
      } finally {
        ST.pixBusy = false;
      }
    }
  });
})();
