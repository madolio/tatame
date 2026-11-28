// Portal do Aluno: Check-in (migração 007). O aluno (ou o responsável) avisa que está na aula; a presença só vale depois que o
// professor confirma. Esta tela só mostra o que GET /api/portal/students/:id/checkin devolveu e envia o pedido: janela de horário,
// aula cancelada, duplicidade e permissão são decididas no servidor. Arquivo próprio (fora da lista offline da PWA do portal).
(() => {
  'use strict';
  const P = window.TatamePortal;
  if (!P) return;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = n => String(n || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '·';
  const first = n => String(n || '').split(' ')[0];
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const IC = {
    nav: svg('<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><path d="m9.2 10.2 2 2 3.6-3.8"/>'),
    check: svg('<path d="M20 6 9 17l-5-5"/>'), clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    x: svg('<path d="M6 6l12 12M18 6 6 18"/>'), cal: svg('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'),
    alert: svg('<path d="M12 3 2 20h20zM12 10v4M12 17v.5"/>')
  };
  const MOD = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Treino livre' };
  const POLL_MS = 15000;

  // Estado da tela (só o que veio da API) e do último aviso mostrado.
  const CI = { sid: null, data: null, flash: null, busy: '', armed: '', ctx: null, timer: null };
  const self = c => c.me.account.kind !== 'guardian';
  const who = c => self(c) ? 'você' : esc(first(c.student.name));

  function stateOf(s) {
    const r = s.request && s.request.status !== 'cancelled' ? s.request : null;
    if (s.attended || (r && r.status === 'confirmed')) return 'confirmed';
    if (r && r.status === 'pending') return 'pending';
    if (s.cancelled) return 'cancelled';
    if (r && r.status === 'rejected') return s.open ? 'rejected-open' : 'rejected';
    if (s.open) return 'open';
    return s.phase === 'em_breve' ? 'soon' : 'ended';
  }
  // Aula em destaque: a que aguarda o professor; senão a confirmada que ainda está acontecendo (o aluno acabou de ver a resposta);
  // senão a que aceita check-in agora; senão a próxima a abrir; senão a última confirmada do dia. As outras ficam na lista abaixo.
  function heroOf(slots) {
    const by = (k, f = () => true) => slots.find(s => stateOf(s) === k && f(s));
    return by('pending') || by('confirmed', s => s.open) || by('rejected-open') || by('open') || by('soon')
      || slots.filter(s => stateOf(s) === 'confirmed').pop() || null;
  }
  const meta = s => [`${esc(s.start_time)}–${esc(s.end_time)}`, MOD[s.modality], s.instructor && esc(s.instructor)].filter(Boolean).join(' · ');
  const askLabel = c => self(c) ? 'Estou nesta aula' : `${esc(first(c.student.name))} está nesta aula`;

  function heroHtml(c, s) {
    const st = stateOf(s), busy = CI.busy === s.slot;
    const prof = s.instructor ? `<div class="teacher ci-teacher"><span class="avatar sm">${esc(initials(s.instructor))}</span><div><div class="eyebrow">Professor</div><b>${esc(s.instructor)}</b></div></div>` : '';
    // Contrato com a PWA (docs/pwa-aluno-checkin.md): durante o pedido o botão mostra "Aguarde" com .spin e a tela fica aria-busy.
    const askBtn = (label = askLabel(c)) => `<button class="btn ci-ask" data-ci="ask" data-slot="${esc(s.slot)}" ${busy ? 'disabled aria-busy="true"' : ''}>${busy ? '<span class="spin" aria-hidden="true"></span> Aguarde' : `${IC.nav}<span class="ci-on">${label}</span><span class="ci-off">Sem conexão</span>`}</button>`;
    // Só o estado atual é montado (cada um lê os campos que existem nele).
    const BODY = {
      open: () => `${askBtn()}<p class="hint ci-how">O professor recebe o aviso e confirma a presença.</p>`,
      'rejected-open': () => `<div class="ci-status bad">${IC.x}<div><b>Solicitação recusada</b><span>O professor não confirmou ${self(c) ? 'sua presença' : 'a presença'}. Se ${self(c) ? 'você está' : `${esc(first(c.student.name))} está`} na aula, fale com ele ou peça de novo.</span></div></div>${askBtn('Pedir de novo')}`,
      pending: () => `<div class="ci-status wait"><span class="ci-pulse" aria-hidden="true"></span><div><b>Aguardando confirmação do professor</b><span>Check-in solicitado às ${esc(timeOf(s.request.requested_at))}. Ainda não é presença oficial: vale depois que o professor confirmar. Esta tela se atualiza sozinha.</span></div></div>
        <button class="link-btn ci-cancel" data-ci="cancel" data-id="${esc(s.request.id)}" ${CI.busy ? 'disabled' : ''}>${CI.armed === s.request.id ? 'Toque de novo para cancelar o pedido' : 'Cancelar pedido'}</button>`,
      confirmed: () => `<div class="ci-status good">${IC.check}<div><b>Presença oficial confirmada</b><span>${s.request && s.request.decided_at ? `Confirmada pelo professor às ${esc(timeOf(s.request.decided_at))}.` : 'A presença nesta aula está registrada na chamada.'} Bom treino!</span></div></div>`,
      soon: () => `<button class="btn ci-ask" disabled>${IC.clock}Check-in abre às ${esc(s.opens_at)}</button><p class="hint ci-how">Dá para avisar a partir de ${CI.data.window_before_min} minutos antes do início.</p>`
    };
    const body = BODY[st] ? BODY[st]() : '';
    const eyebrow = st === 'confirmed' ? 'Hoje' : st === 'soon' ? 'Próxima aula' : s.phase === 'em_andamento' ? 'Acontecendo agora' : 'Começa em breve';
    return `<section class="card hero ci-hero is-${st}"><div class="ci-hero-top"><div class="ci-time"><b>${esc(s.start_time)}</b><span>${esc(s.end_time)}</span></div>
        <div class="grow"><div class="eyebrow">${eyebrow}</div><h2 class="hero-title ci-title">${esc(s.name)}</h2><div class="ci-meta">${meta(s)}</div></div></div>
      ${prof}<div class="ci-action">${body}</div></section>`;
  }
  function chip(s) {
    const st = stateOf(s);
    return {
      open: `<button class="btn sm ci-mini" data-ci="ask" data-slot="${esc(s.slot)}" ${CI.busy ? 'disabled' : ''}>${CI.busy === s.slot ? '<span class="spin" aria-hidden="true"></span>Aguarde' : `${IC.nav}<span class="ci-on">Estou aqui</span><span class="ci-off">Sem conexão</span>`}</button>`,
      'rejected-open': `<button class="btn sm ghost ci-mini" data-ci="ask" data-slot="${esc(s.slot)}" ${CI.busy ? 'disabled' : ''}><span class="ci-on">Pedir de novo</span><span class="ci-off">Sem conexão</span></button>`,
      pending: '<span class="pill warn">Aguardando professor</span>', confirmed: '<span class="pill good">Presença oficial</span>',
      rejected: '<span class="pill red">Recusada</span>', cancelled: '<span class="pill st-off">Cancelada</span>',
      soon: `<span class="pill">Abre ${esc(s.opens_at)}</span>`, ended: '<span class="pill st-off">Encerrada</span>'
    }[st];
  }
  const rowHtml = s => `<div class="ci-row is-${stateOf(s)}"><div class="ci-rtime"><b>${esc(s.start_time)}</b><span>${esc(s.end_time)}</span></div>
      <div class="grow"><b class="ci-rname">${esc(s.name)}</b><span class="ci-rmeta">${[MOD[s.modality], s.instructor && esc(s.instructor)].filter(Boolean).join(' · ')}</span></div>${chip(s)}</div>`;
  const HIST = { pending: ['warn', 'Aguardando professor'], confirmed: ['good', 'Presença oficial'], rejected: ['red', 'Recusada'], cancelled: ['st-off', 'Cancelada'], expired: ['st-off', 'Expirada'] };
  const timeOf = iso => { try { return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)); } catch { return ''; } };
  function dayLabel(d, today) {
    if (d === today) return 'Hoje';
    const diff = Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 864e5);
    return diff === 1 ? 'Ontem' : `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  }
  function flashHtml(c) {
    const f = CI.flash; if (!f) return '';
    if (f.kind === 'sent') return `<div class="ci-flash ok" role="status"><span class="ci-burst">${IC.check}</span><div><b>Pedido enviado!</b><span>${self(c) ? 'Agora é com o professor: ele confirma a sua presença na aula.' : `O professor vai confirmar a presença de ${esc(first(c.student.name))}.`}</span></div></div>`;
    if (f.kind === 'cancelled') return `<div class="alert info" role="status">Pedido cancelado.</div>`;
    return `<div class="alert error" role="alert">${esc(f.msg)}</div>`;
  }

  function bodyHtml(c) {
    const d = CI.data, slots = d.slots, hero = heroOf(slots);
    const open = slots.filter(s => ['open', 'rejected-open'].includes(stateOf(s))).length;
    let top;
    if (!slots.length) top = `<div class="card ci-empty"><div class="ico">${IC.cal}</div><h2>Nenhuma aula hoje</h2><p>A grade da academia não tem aula para hoje. Quando houver, o check-in aparece aqui.</p></div>`;
    else if (hero) top = heroHtml(c, hero);
    else top = `<div class="card ci-empty"><div class="ico">${IC.check}</div><h2>As aulas de hoje terminaram</h2><p>O check-in abre ${d.window_before_min} minutos antes de cada aula e fecha no fim dela.</p></div>`;
    return `<div id="ci-flash" aria-live="polite">${flashHtml(c)}</div>${top}
      ${slots.length ? `<div class="ci-sec"><h2>Aulas de hoje</h2><span class="hint">${open ? `${open} aberta${open === 1 ? '' : 's'} para check-in` : `${slots.length} aula${slots.length === 1 ? '' : 's'}`}</span></div>
      <div class="card ci-list">${slots.map(rowHtml).join('')}</div>` : ''}
      <div class="ci-sec"><h2>Solicitações recentes</h2><span class="hint">últimos 30 dias</span></div>
      ${d.history.length ? `<div class="card ci-hist">${d.history.map(h => `<div class="ci-hrow"><div class="date-chip${h.date === d.today ? ' now' : ''}"><b>${esc(h.date.slice(8, 10))}</b><span>${esc(dayLabel(h.date, d.today) === 'Hoje' ? 'HOJE' : h.date.slice(5, 7) + '/' + h.date.slice(2, 4))}</span></div>
        <div class="grow"><b>${esc(h.name)}</b><span class="ci-rmeta">${esc(dayLabel(h.date, d.today))} · ${esc(h.start_time)} · pedido às ${esc(timeOf(h.requested_at))}</span></div><span class="pill ${HIST[h.status][0]}">${HIST[h.status][1]}</span></div>`).join('')}</div>`
        : `<div class="card ci-none"><p class="hint">Nenhuma solicitação ainda. Quando ${who(c)} avisar que está numa aula, ela aparece aqui com a resposta do professor.</p></div>`}
      <p class="hint note">O pedido não é a presença: ela só conta na frequência e no progresso depois que o professor confirma.</p>`;
  }

  async function load(c) {
    CI.data = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/checkin`);
  }
  function paint() {
    const c = CI.ctx, b = $('#view-body');
    if (!c || !b || !P.isCurrent(c, 'checkin') || !CI.data) return;
    b.innerHTML = bodyHtml(c);
  }
  function schedule() {
    clearTimeout(CI.timer);
    CI.timer = setTimeout(async () => {
      const c = CI.ctx;
      if (!c || !P.isCurrent(c, 'checkin')) return;
      if (document.visibilityState === 'visible' && !CI.busy) { try { await load(c); if (CI.flash && CI.flash.kind === 'sent' && Date.now() - CI.flash.at > 8000) CI.flash = null; paint(); } catch { /* tenta de novo no próximo ciclo */ } }
      schedule();
    }, POLL_MS);
  }

  P.addView('checkin', {
    label: 'Check-in', title: () => 'Check-in',
    sub: c => self(c) ? 'Chegou na academia? Avise o professor por aqui.' : `Avise o professor que ${esc(first(c.student.name))} chegou para a aula.`,
    render: async c => {
      if (CI.sid !== c.student.id) { CI.sid = c.student.id; CI.flash = null; CI.data = null; CI.armed = ''; }
      CI.ctx = c;
      try { await load(c); }
      catch (e) {
        if (e.status === 401) throw e;
        if (e.status === 501) return `<div class="card ci-empty"><div class="ico">${IC.alert}</div><h2>Check-in ainda não disponível</h2><p>A academia ainda não liberou o check-in pelo portal.</p></div>`;
        throw e;
      }
      schedule();
      return bodyHtml(c);
    }
  }, IC.nav, 'inicio');

  async function act(kind, el) {
    const c = CI.ctx; if (!c || CI.busy) return;
    if (kind === 'cancel' && CI.armed !== el.dataset.id) { CI.armed = el.dataset.id; paint(); setTimeout(() => { if (CI.armed === el.dataset.id) { CI.armed = ''; paint(); } }, 4000); return; }
    CI.busy = kind === 'ask' ? el.dataset.slot : el.dataset.id; CI.armed = ''; paint();
    const vb = $('#view-body'); if (vb) vb.setAttribute('aria-busy', 'true');
    const base = `/api/portal/students/${encodeURIComponent(c.student.id)}/checkin`;
    try {
      CI.data = kind === 'ask' ? await c.api('POST', base, { slot: el.dataset.slot }) : await c.api('POST', `${base}/${encodeURIComponent(el.dataset.id)}/cancel`);
      CI.flash = { kind: kind === 'ask' ? 'sent' : 'cancelled', at: Date.now() };
      if (navigator.vibrate && kind === 'ask') try { navigator.vibrate(30); } catch {}
    } catch (e) {
      if (e.status === 401) return;
      CI.flash = { kind: 'err', msg: e.message, at: Date.now() };
      try { await load(c); } catch {}
    } finally { CI.busy = ''; paint(); const vb2 = $('#view-body'); if (vb2) vb2.removeAttribute('aria-busy'); const f = $('#ci-flash'); if (f && f.firstElementChild) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-ci]'); if (!el || el.disabled) return;
    e.preventDefault(); act(el.dataset.ci, el);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && CI.ctx && P.isCurrent(CI.ctx, 'checkin')) { load(CI.ctx).then(paint).catch(() => {}); } });
})();
