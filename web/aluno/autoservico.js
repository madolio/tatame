// Portal do Aluno: Autosserviço completo (Turmas, Eventos, Minha Evolução e Dashboard Pessoal).
// Reutiliza exclusivamente as rotas /api/portal/students/:id/* com sessão própria do portal (tatame_pid).
// Arquivo fora da lista offline da PWA do portal (mesmo padrão de aluno/checkin.js).
(() => {
  'use strict';
  const P = window.TatamePortal;
  if (!P) return;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const first = n => String(n || '').split(' ')[0];
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const IC = {
    turmas: svg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
    eventos: svg('<circle cx="12" cy="8.5" r="5.5"/><path d="M8.5 13.5 7 21l5-2.5L17 21l-1.5-7.5"/>'),
    mensagens: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
    presenca: svg('<path d="M20 6 9 17l-5-5"/>'),
    diario: svg('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6M9 11h4"/>')
  };
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const MOD = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Livre' };
  const LEVEL = { todos: 'Todos os níveis', iniciante: 'Iniciante', intermediario: 'Intermediário', avancado: 'Avançado', kids: 'Kids', competicao: 'Competição' };
  const EV_KIND = { campeonato: 'Campeonato', seminario: 'Seminário', exame: 'Exame de faixa', festival: 'Festival', treino_especial: 'Treino especial', outro: 'Outro' };
  const EV_SEX = { livre: 'Livre / Misto', m: 'Masculino', f: 'Feminino' };
  const EV_OUTCOME = { podium: 'Pódio', participated: 'Participação', walkover: 'W.O.', disqualified: 'Desclassificado' };
  const EV_PLACE = { 1: '1º lugar · Ouro', 2: '2º lugar · Prata', 3: '3º lugar · Bronze' };
  const EVAL_RES = { aprovado: 'Aprovado', em_desenvolvimento: 'Em desenvolvimento', reprovado: 'Não aprovado', inconclusiva: 'Inconclusiva' };
  const dshort = s => { if (!s) return ''; const d = new Date(s + 'T00:00:00Z'); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
  const dparts = s => { const d = new Date(s + 'T00:00:00Z'); return { day: d.getUTCDate(), mon: MON[d.getUTCMonth()].toUpperCase() }; };
  const durTxt = m => !m ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
  const self = c => c.me.account.kind !== 'guardian';

  // Estado local das telas de autosserviço
  const ST = {
    cls: { sid: null, data: null, flash: null, busy: '', armed: '', filter: 'all', ctx: null },
    ev: { sid: null, data: null, flash: null, busy: '', armed: '', tab: 'abertos', ctx: null },
    msg: { data: null, busy: '', ctx: null, kid: 'all' }
  };

  function flashHtml(f) {
    if (!f) return '';
    return `<div class="alert ${f.kind}" role="${f.kind === 'error' ? 'alert' : 'status'}" style="margin-bottom:12px">${esc(f.msg)}</div>`;
  }

  // =====================================================================
  // 1. TURMAS NO PORTAL (#/turmas)
  // =====================================================================
  function clsOccBar(c) {
    if (c.max_capacity == null) return `<div class="ps-occ"><div class="ps-occ-row"><span><b>${c.enrolled_count}</b> matriculado${c.enrolled_count === 1 ? '' : 's'}</span><span>vagas livres</span></div></div>`;
    const pct = Math.min(100, Math.round((c.enrolled_count / Math.max(1, c.max_capacity)) * 100));
    return `<div class="ps-occ">
      <div class="ps-occ-row"><span><b>${c.enrolled_count}/${c.max_capacity}</b> vagas ocupadas</span><span>${c.is_full ? 'Turma lotada' : `${c.spots_left} vaga${c.spots_left === 1 ? '' : 's'} livre${c.spots_left === 1 ? '' : 's'}`}${c.waitlist_count ? ` · ${c.waitlist_count} na espera` : ''}</span></div>
      <div class="bar thin"><i style="width:${Math.max(2, pct)}%"></i></div>
    </div>`;
  }

  function renderClassesBody(c) {
    const d = ST.cls.data, f = ST.cls.filter, busy = ST.cls.busy, armed = ST.cls.armed;
    const filtered = d.classes.filter(x => {
      if (f === 'vagas') return !x.is_full;
      if (['gi', 'nogi', 'livre'].includes(f)) return x.modality === f;
      return true;
    });
    const mineHtml = d.my_enrollments.length
      ? d.my_enrollments.map(e => {
          const isWl = e.status === 'waitlist', isArmed = armed === e.id;
          return `<article class="ps-card ${isWl ? 'is-wl' : 'is-mine'}">
            <div class="ps-card-top">
              <div class="grow">
                <div class="ps-card-title">${esc(e.class_name)}</div>
                <div class="ps-meta">${WD[e.weekday]} · ${esc(e.start_time)}–${esc(e.end_time)}${e.duration_min ? ` (${durTxt(e.duration_min)})` : ''}</div>
                <div class="ps-meta">${[MOD[e.modality], LEVEL[e.level], e.instructor && `Prof. ${esc(e.instructor)}`].filter(Boolean).join(' · ')}</div>
              </div>
              <span class="pill ${isWl ? 'warn' : 'good'}">${isWl ? `Espera #${e.position}` : 'Matriculado'}</span>
            </div>
            <div class="ps-card-acts">
              <button type="button" class="btn ghost sm" data-ps="cls-cancel" data-id="${esc(e.id)}" ${busy ? 'disabled' : ''}>${busy === e.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : isArmed ? 'Toque de novo para confirmar' : isWl ? 'Sair da lista de espera' : 'Cancelar matrícula'}</button>
            </div>
          </article>`;
        }).join('')
      : `<div class="card empty">Nenhuma matrícula ativa em turmas ainda. Escolha uma turma disponível abaixo.</div>`;

    const chips = [['all', 'Todas'], ['vagas', 'Com vagas'], ['gi', 'Kimono'], ['nogi', 'Sem kimono'], ['livre', 'Livre']];
    const availHtml = filtered.length
      ? filtered.map(cl => {
          const m = cl.my_enrollment;
          const actBtn = m
            ? `<span class="pill ${m.status === 'waitlist' ? 'warn' : 'good'}">${m.status === 'waitlist' ? `Na fila (#${m.position})` : 'Matriculado'}</span>
               <button type="button" class="link-btn" data-ps="cls-cancel" data-id="${esc(m.id)}" ${busy ? 'disabled' : ''}>${armed === m.id ? 'Confirmar cancelamento' : m.status === 'waitlist' ? 'Sair da fila' : 'Cancelar'}</button>`
            : !d.can_enroll
              ? `<span class="hint">Matrícula trancada · fale com a academia</span>`
              : cl.is_full
                ? `<button type="button" class="btn ghost sm" data-ps="cls-enroll" data-id="${esc(cl.id)}" data-wl="1" ${busy ? 'disabled' : ''}>${busy === cl.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : 'Entrar na lista de espera'}</button>`
                : `<button type="button" class="btn sm" data-ps="cls-enroll" data-id="${esc(cl.id)}" data-wl="0" ${busy ? 'disabled' : ''}>${busy === cl.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : 'Solicitar matrícula'}</button>`;
          return `<article class="ps-card${m ? (m.status === 'waitlist' ? ' is-wl' : ' is-mine') : ''}">
            <div class="ps-card-top">
              <div class="grow">
                <div class="ps-card-title">${esc(cl.name)}</div>
                <div class="ps-meta">${WD[cl.weekday]} · ${esc(cl.start_time)}–${esc(cl.end_time)}${cl.duration_min ? ` (${durTxt(cl.duration_min)})` : ''}</div>
                <div class="ps-meta">${[MOD[cl.modality], LEVEL[cl.level], cl.instructor && `Prof. ${esc(cl.instructor)}`].filter(Boolean).join(' · ')}</div>
              </div>
              <span class="pill${cl.is_full ? ' warn' : ''}">${cl.is_full ? 'Lotada' : cl.spots_left == null ? 'Aberta' : `${cl.spots_left} vaga${cl.spots_left === 1 ? '' : 's'}`}</span>
            </div>
            ${clsOccBar(cl)}
            <div class="ps-card-acts">${actBtn}</div>
          </article>`;
        }).join('')
      : `<div class="card empty">Nenhuma turma encontrada neste filtro.</div>`;

    const histHtml = d.history && d.history.length
      ? `<div class="ps-sec"><h2>Cancelamentos recentes</h2><span class="hint">${d.history.length}</span></div>
         <div class="card"><ul class="lessons">${d.history.map(h => `<li class="lesson"><div class="grow"><b>${esc(h.class_name)}</b><div class="l-meta">${WD[h.weekday]} · ${esc(h.start_time)}–${esc(h.end_time)} · cancelada em ${dshort(h.cancelled_at.slice(0, 10))}</div></div><span class="pill st-off">Cancelada</span></li>`).join('')}</ul></div>`
      : '';

    return `<a class="link-btn ps-back" href="#/inicio">‹ Voltar ao Início</a>
      <div id="ps-cls-flash" aria-live="polite">${flashHtml(ST.cls.flash)}</div>
      <div class="ps-sec" style="margin-top:4px"><h2>${self(c) ? 'Minhas turmas' : `Turmas de ${esc(first(c.student.name))}`}</h2><span class="hint">${d.my_enrollments.length} ativa${d.my_enrollments.length === 1 ? '' : 's'}</span></div>
      <div class="ps-list">${mineHtml}</div>
      <div class="ps-sec"><h2>Turmas disponíveis</h2><span class="hint">${d.classes.length} na grade</span></div>
      <div class="ag-filters" role="group" aria-label="Filtrar turmas" style="margin:0 0 10px">${chips.map(([k, l]) => `<button type="button" class="f-chip${f === k ? ' on' : ''}" data-ps="cls-filter" data-v="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
      <div class="ps-list">${availHtml}</div>
      ${histHtml}`;
  }

  function paintClasses() {
    const c = ST.cls.ctx, b = $('#view-body');
    if (!c || !b || !P.isCurrent(c, 'turmas') || !ST.cls.data) return;
    b.innerHTML = renderClassesBody(c);
  }

  P.addPage('turmas', {
    label: 'Turmas',
    title: () => 'Turmas e matrículas',
    sub: c => self(c) ? 'Consulte horários, vagas disponíveis e gerencie suas matrículas.' : `Turmas e matrículas de ${esc(first(c.student.name))}.`,
    render: async c => {
      if (ST.cls.sid !== c.student.id) { ST.cls.sid = c.student.id; ST.cls.data = null; ST.cls.flash = null; ST.cls.armed = ''; ST.cls.filter = 'all'; }
      ST.cls.ctx = c;
      try { ST.cls.data = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/classes`); }
      catch (e) {
        if (e.status === 401) throw e;
        if (e.status === 501) return `<div class="card soon"><h2>Turmas ainda não disponíveis</h2><p>A academia ainda não ativou as matrículas por turma no portal.</p></div>`;
        throw e;
      }
      if (!P.isCurrent(c, 'turmas')) return null;
      return renderClassesBody(c);
    }
  }, 'agenda');

  // =====================================================================
  // 2. EVENTOS E CAMPEONATOS NO PORTAL (#/eventos)
  // =====================================================================
  function catCriteriaTags(cat) {
    const t = [];
    if (cat.sex && cat.sex !== 'livre') t.push(EV_SEX[cat.sex]);
    if (cat.belt_list && cat.belt_list.length) t.push(`Faixa: ${cat.belt_list.map(cap).join(', ')}`);
    if (cat.min_age != null || cat.max_age != null) {
      t.push(cat.min_age != null && cat.max_age != null ? `${cat.min_age}–${cat.max_age} anos` : cat.min_age != null ? `${cat.min_age}+ anos` : `até ${cat.max_age} anos`);
    }
    if (cat.min_weight_kg != null || cat.max_weight_kg != null) {
      t.push(cat.min_weight_kg != null && cat.max_weight_kg != null ? `${cat.min_weight_kg}–${cat.max_weight_kg} kg` : cat.min_weight_kg != null ? `${cat.min_weight_kg}+ kg` : `até ${cat.max_weight_kg} kg`);
    }
    return t;
  }

  function renderEventsBody(c) {
    const d = ST.ev.data, sum = d.summary, tab = ST.ev.tab, busy = ST.ev.busy, armed = ST.ev.armed;
    const medals = (sum.podiums || sum.total_events) ? `<section class="ps-medals" aria-label="Resumo de conquistas">
      <div class="ps-mstat"><b style="color:#f5c451">${sum.gold}</b><span>Ouro (1º)</span></div>
      <div class="ps-mstat"><b style="color:#d6dde8">${sum.silver}</b><span>Prata (2º)</span></div>
      <div class="ps-mstat"><b style="color:#e29b67">${sum.bronze}</b><span>Bronze (3º)</span></div>
      <div class="ps-mstat"><b>${sum.total_events}</b><span>Eventos</span></div>
    </section>` : '';

    const tabs = [
      ['abertos', `Abertos (${d.events.length})`],
      ['inscricoes', `Minhas inscrições (${d.registrations.length})`],
      ['resultados', `Resultados (${d.results.length})`]
    ];
    let body = '';
    if (tab === 'abertos') {
      body = d.events.length ? `<div class="ps-list">${d.events.map(ev => {
        const dp = dparts(ev.event_date), reg = ev.my_registration;
        const occ = ev.max_participants != null
          ? `<div class="ps-occ"><div class="ps-occ-row"><span><b>${ev.registered_count}/${ev.max_participants}</b> inscritos</span><span>${ev.is_full ? 'Lotado' : `${ev.spots_left} vaga${ev.spots_left === 1 ? '' : 's'}`}${ev.waitlist_count ? ` · ${ev.waitlist_count} na espera` : ''}</span></div><div class="bar thin"><i style="width:${Math.max(2, Math.min(100, Math.round(ev.registered_count / Math.max(1, ev.max_participants) * 100)))}%"></i></div></div>`
          : `<div class="ps-occ"><div class="ps-occ-row"><span><b>${ev.registered_count}</b> inscrito${ev.registered_count === 1 ? '' : 's'}</span><span>vagas livres</span></div></div>`;
        let actionArea = '';
        if (reg) {
          const isWl = reg.status === 'waitlist', isArmed = armed === reg.id;
          actionArea = `<div class="ps-card-acts">
            <span class="pill ${isWl ? 'warn' : 'good'}">${isWl ? `Lista de espera (#${reg.position})` : reg.checked_in ? 'Presença confirmada' : 'Inscrito'}${reg.category_name ? ` · ${esc(reg.category_name)}` : ''}</span>
            ${reg.result ? `<span class="pill">${reg.result.outcome === 'podium' ? EV_PLACE[reg.result.placement] : EV_OUTCOME[reg.result.outcome]}</span>` : ''}
            ${reg.can_cancel ? `<button type="button" class="btn ghost sm" data-ps="ev-cancel" data-id="${esc(reg.id)}" ${busy ? 'disabled' : ''}>${busy === reg.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : isArmed ? 'Toque de novo para cancelar' : isWl ? 'Sair da espera' : 'Cancelar inscrição'}</button>` : ''}
          </div>`;
        } else if (!d.can_register) {
          actionArea = `<div class="ps-card-acts"><span class="hint">Matrícula trancada · fale com a academia para se inscrever.</span></div>`;
        } else if (ev.categories.length) {
          actionArea = `<div class="ps-cats">${ev.categories.map(cat => {
            const cTags = catCriteriaTags(cat);
            const full = ev.is_full || cat.is_full;
            const canTry = cat.eligible || cat.needs_weight;
            const btnKey = `${ev.id}|${cat.id}`;
            return `<div class="ps-cat${canTry ? '' : ' ineligible'}">
              <div class="ps-cat-head">
                <b>${esc(cat.name)}</b>
                <span class="pill${full ? ' warn' : ''}">${full ? 'Lotada' : cat.spots_left == null ? 'Vagas livres' : `${cat.spots_left} vaga${cat.spots_left === 1 ? '' : 's'}`}</span>
              </div>
              <div class="ps-tags">${cTags.map(t => `<span class="pill">${esc(t)}</span>`).join('') || '<span class="hint">Aberta a todos os perfis</span>'}</div>
              ${!cat.eligible && !cat.needs_weight ? `<div class="hint" style="color:var(--warn)">${esc(cat.ineligible_reason)}</div>` : ''}
              <div class="ps-cat-foot">
                ${cat.needs_weight ? `<input class="input ps-weight-in" type="number" step="0.1" min="10" max="250" id="w-${esc(cat.id)}" placeholder="Peso (kg)" aria-label="Peso em kg para ${esc(cat.name)}">` : `<span class="hint">${cat.eligible ? 'Você atende aos critérios' : ''}</span>`}
                ${canTry ? `<button type="button" class="btn ${full ? 'ghost ' : ''}sm" data-ps="ev-reg" data-ev="${esc(ev.id)}" data-cat="${esc(cat.id)}" data-wl="${full ? '1' : '0'}" ${busy ? 'disabled' : ''}>${busy === btnKey ? '<span class="spin" aria-hidden="true"></span> Aguarde' : full ? 'Entrar na espera' : 'Inscrever-se'}</button>` : ''}
              </div>
            </div>`;
          }).join('')}</div>`;
        } else {
          const full = ev.is_full;
          actionArea = `<div class="ps-card-acts">
            <button type="button" class="btn ${full ? 'ghost ' : ''}sm" data-ps="ev-reg" data-ev="${esc(ev.id)}" data-cat="" data-wl="${full ? '1' : '0'}" ${busy ? 'disabled' : ''}>${busy === ev.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : full ? 'Entrar na lista de espera' : 'Inscrever-se no evento'}</button>
          </div>`;
        }
        return `<article class="ps-card${reg ? (reg.status === 'waitlist' ? ' is-wl' : ' is-mine') : ''}">
          <div class="ps-card-top">
            <div class="date-chip${ev.event_date === d.today ? ' now' : ''}"><b>${dp.day}</b><span>${dp.mon}</span></div>
            <div class="grow">
              <div class="ps-card-title">${esc(ev.name)}</div>
              <div class="ps-meta">${esc(EV_KIND[ev.kind] || ev.kind)} · ${esc(ev.modality)} · ${esc(ev.start_time)}${ev.end_time ? `–${esc(ev.end_time)}` : ''}</div>
              ${ev.location || ev.responsible ? `<div class="ps-meta">${[ev.location && esc(ev.location), ev.responsible && `Resp.: ${esc(ev.responsible)}`].filter(Boolean).join(' · ')}</div>` : ''}
            </div>
          </div>
          ${ev.description ? `<p class="hint" style="margin:0;color:var(--text)">${esc(ev.description)}</p>` : ''}
          ${occ}
          ${actionArea}
        </article>`;
      }).join('')}</div>`
        : `<div class="card empty">Nenhum evento aberto para inscrições no momento. Quando a academia publicar campeonatos ou seminários, eles aparecem aqui.</div>`;
    } else if (tab === 'inscricoes') {
      body = d.registrations.length ? `<div class="ps-list">${d.registrations.map(r => {
        const dp = dparts(r.event_date), isWl = r.status === 'waitlist', isCanc = r.status === 'cancelled', isArmed = armed === r.id;
        return `<article class="ps-card${isWl ? ' is-wl' : !isCanc ? ' is-mine' : ''}">
          <div class="ps-card-top">
            <div class="date-chip"><b>${dp.day}</b><span>${dp.mon}</span></div>
            <div class="grow">
              <div class="ps-card-title">${esc(r.event_name)}</div>
              <div class="ps-meta">${esc(r.category_name || r.event_modality)} · ${esc(r.start_time)}${r.event_location ? ` · ${esc(r.event_location)}` : ''}</div>
              <div class="ps-tags" style="margin-top:6px">
                <span class="pill ${isCanc ? 'st-off' : isWl ? 'warn' : 'good'}">${isCanc ? 'Cancelada' : isWl ? `Lista de espera #${r.position}` : r.checked_in ? 'Presente confirmado' : 'Inscrito'}</span>
                ${r.result ? `<span class="pill">${r.result.outcome === 'podium' ? EV_PLACE[r.result.placement] : EV_OUTCOME[r.result.outcome]}</span>` : ''}
              </div>
            </div>
          </div>
          ${r.can_cancel ? `<div class="ps-card-acts"><button type="button" class="btn ghost sm" data-ps="ev-cancel" data-id="${esc(r.id)}" ${busy ? 'disabled' : ''}>${busy === r.id ? '<span class="spin" aria-hidden="true"></span> Aguarde' : isArmed ? 'Toque de novo para cancelar' : 'Cancelar inscrição'}</button></div>` : ''}
        </article>`;
      }).join('')}</div>`
        : `<div class="card empty">Nenhuma inscrição em eventos registrada ainda.</div>`;
    } else {
      body = d.results.length ? `<div class="ps-list">${d.results.map(r => {
        const pc = r.outcome === 'podium' && r.placement ? `p${r.placement}` : '';
        return `<div class="ps-podium-row ${pc}">
          <div class="ps-badge ${pc}">${r.outcome === 'podium' && r.placement ? `${r.placement}º` : '•'}</div>
          <div class="grow" style="min-width:0">
            <b>${esc(r.event_name)}</b>
            <div class="ps-meta">${dshort(r.event_date)} · ${esc(r.category_name || r.event_modality)} · ${r.outcome === 'podium' ? EV_PLACE[r.placement] : EV_OUTCOME[r.outcome]}</div>
          </div>
        </div>`;
      }).join('')}</div>`
        : `<div class="card empty">Nenhum resultado registrado ainda. Seus pódios e participações em campeonatos aparecerão aqui.</div>`;
    }

    return `<a class="link-btn ps-back" href="#/inicio">‹ Voltar ao Início</a>
      <div id="ps-ev-flash" aria-live="polite">${flashHtml(ST.ev.flash)}</div>
      ${medals}
      <div class="ag-filters ps-tabs" role="tablist" aria-label="Seções de eventos">${tabs.map(([k, l]) => `<button type="button" class="f-chip${tab === k ? ' on' : ''}" data-ps="ev-tab" data-v="${k}" role="tab" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
      ${body}`;
  }

  function paintEvents() {
    const c = ST.ev.ctx, b = $('#view-body');
    if (!c || !b || !P.isCurrent(c, 'eventos') || !ST.ev.data) return;
    b.innerHTML = renderEventsBody(c);
  }

  P.addPage('eventos', {
    label: 'Eventos',
    title: () => 'Eventos e campeonatos',
    sub: c => self(c) ? 'Inscreva-se em campeonatos, seminários e acompanhe seus resultados.' : `Eventos e resultados de ${esc(first(c.student.name))}.`,
    render: async c => {
      if (ST.ev.sid !== c.student.id) { ST.ev.sid = c.student.id; ST.ev.data = null; ST.ev.flash = null; ST.ev.armed = ''; ST.ev.tab = 'abertos'; }
      ST.ev.ctx = c;
      try { ST.ev.data = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/events`); }
      catch (e) {
        if (e.status === 401) throw e;
        if (e.status === 501) return `<div class="card soon"><h2>Eventos ainda não disponíveis</h2><p>A academia ainda não ativou o módulo de eventos e campeonatos.</p></div>`;
        throw e;
      }
      if (!P.isCurrent(c, 'eventos')) return null;
      return renderEventsBody(c);
    }
  }, 'agenda');

  // =====================================================================
  // 3. BLOCOS CONTEXTUAIS NO INÍCIO (#/inicio) E EVOLUÇÃO (#/progresso)
  // =====================================================================
  window.TatamePortalHomeBlocks = async function homeBlocks(c) {
    const sid = encodeURIComponent(c.student.id);
    const [clsRes, evRes, msgRes] = await Promise.all([
      c.api('GET', `/api/portal/students/${sid}/classes`).catch(e => { if (e.status === 401) throw e; return null; }),
      c.api('GET', `/api/portal/students/${sid}/events`).catch(e => { if (e.status === 401) throw e; return null; }),
      c.api('GET', '/api/portal/messages').catch(e => { if (e.status === 401) throw e; return null; })
    ]);
    const myCls = clsRes ? clsRes.my_enrollments : [];
    const openEvs = evRes ? evRes.events : [];
    // No Início de um filho, só o que é dele (ou geral da conta): a mensagem do irmão não aparece na tela de outro filho.
    // A caixa (#/mensagens) continua com tudo, cada item com o nome do filho e o filtro por filho.
    const msgGroups = msgRes ? P.groupMessages(msgRes.items).filter(g => g.general || !g.kids.length || g.kids.some(k => k.id === c.student.id)) : [];
    const unreadMsgs = msgGroups.filter(g => !g.read).length;
    const quick = `<nav class="ps-quick" aria-label="Atalhos rápidos">
      <a class="ps-qcard" href="#/turmas">${IC.turmas}<span class="ps-qcard-txt"><b>Turmas</b><small>${clsRes ? `${myCls.length} ativa${myCls.length === 1 ? '' : 's'}` : 'Ver grade'}</small></span></a>
      <a class="ps-qcard" href="#/eventos">${IC.eventos}<span class="ps-qcard-txt"><b>Eventos</b><small>${evRes ? `${openEvs.length} aberto${openEvs.length === 1 ? '' : 's'}` : 'Ver eventos'}</small></span></a>
      <a class="ps-qcard" href="#/mensagens">${IC.mensagens}<span class="ps-qcard-txt"><b>Mensagens</b><small>${unreadMsgs ? `${unreadMsgs} nova${unreadMsgs === 1 ? '' : 's'}` : 'Caixa interna'}</small></span></a>
      <a class="ps-qcard" href="#/presenca">${IC.presenca}<span class="ps-qcard-txt"><b>Presença</b><small>Calendário</small></span></a>
    </nav>`;

    const msgCard = msgRes && unreadMsgs > 0 ? `<section class="card" aria-label="Mensagens da academia" style="border-color:rgba(229,56,59,.45)">
      <div class="sec-head"><h2>Mensagens novas (${unreadMsgs})</h2><a class="link-btn" href="#/mensagens">Abrir caixa</a></div>
      <ul class="lessons">${msgGroups.filter(m => !m.read).slice(0, 2).map(m => `<li class="lesson">
        <div class="grow">${kidsLine(c, m)}<b>${esc(m.title)}</b><div class="l-meta">${esc(m.body.length > 90 ? m.body.slice(0, 90) + '…' : m.body)}</div></div>
        <a class="pill warn" href="#/mensagens" style="text-decoration:none">Nova</a>
      </li>`).join('')}</ul>
    </section>` : '';

    const clsCard = clsRes ? `<section class="card" aria-label="Minhas turmas">
      <div class="sec-head"><h2>Minhas turmas</h2><a class="link-btn" href="#/turmas">${myCls.length ? 'Gerenciar' : 'Escolher turma'}</a></div>
      ${myCls.length ? `<ul class="lessons">${myCls.slice(0, 4).map(e => `<li class="lesson">
        <div class="grow"><div class="l-top"><b>${esc(e.class_name)}</b><span class="time">${esc(e.start_time)}–${esc(e.end_time)}</span></div>
          <div class="l-meta">${WD[e.weekday]}${MOD[e.modality] ? ` · ${MOD[e.modality]}` : ''}${e.instructor ? ` · Prof. ${esc(e.instructor)}` : ''}</div></div>
        <span class="pill ${e.status === 'waitlist' ? 'warn' : 'good'}">${e.status === 'waitlist' ? `Espera #${e.position}` : 'Ativa'}</span></li>`).join('')}</ul>`
        : `<p class="hint" style="margin:0">Você ainda não escolheu uma turma fixa. <a class="link-btn" href="#/turmas">Ver turmas disponíveis →</a></p>`}
    </section>` : '';

    const evCard = evRes && openEvs.length ? `<section class="card" aria-label="Próximos eventos">
      <div class="sec-head"><h2>Próximos eventos</h2><a class="link-btn" href="#/eventos">Ver todos</a></div>
      <ul class="lessons">${openEvs.slice(0, 3).map(e => {
        const dp = dparts(e.event_date), reg = e.my_registration;
        return `<li class="lesson">
          <div class="date-chip${e.event_date === evRes.today ? ' now' : ''}"><b>${dp.day}</b><span>${dp.mon}</span></div>
          <div class="grow"><div class="l-top"><b>${esc(e.name)}</b><span class="time">${esc(e.start_time)}</span></div>
            <div class="l-meta">${esc(e.modality)}${e.location ? ` · ${esc(e.location)}` : ''}</div></div>
          <a class="pill ${reg ? (reg.status === 'waitlist' ? 'warn' : 'good') : ''}" href="#/eventos" style="text-decoration:none">${reg ? (reg.status === 'waitlist' ? `Espera #${reg.position}` : 'Inscrito') : e.is_full ? 'Lotado' : 'Aberto'}</a>
        </li>`;
      }).join('')}</ul>
    </section>` : '';

    // Mensalidades (aluno/mensalidades.js): só aparece se a academia exibe no Portal; some sozinho no 501.
    const finCard = window.TatamePortalFinanceCard ? await window.TatamePortalFinanceCard(c) : '';
    return { top: quick + msgCard + finCard, bottom: clsCard + evCard };
  };

  // Caixa de mensagens internas no Portal (#/mensagens)
  // Selos dos filhos de uma mensagem (só faz sentido com mais de um aluno na conta). "Para você" = mensagem sem aluno.
  function kidsLine(c, g) {
    if (!c || c.me.students.length < 2) return '';
    const tags = g.kids.map(k => P.kidTag(c.me, k)).join('') + (g.general ? '<span class="kid-tag kid-tag-all">Para você</span>' : '');
    return tags ? `<div class="fm-kids">${tags}</div>` : '';
  }
  // Caixa de mensagens internas no Portal (#/mensagens). Entregas iguais para irmãos viram UM item com o selo de cada filho;
  // "Confirmar leitura" confirma todas as entregas do item. Com 2 ou mais filhos, filtro por filho (mensagens sem aluno ficam em "Todos").
  function renderMessagesBody() {
    const d = ST.msg.data, c = ST.msg.ctx;
    const back = '<a class="link-btn ps-back" href="#/inicio">‹ Voltar ao Início</a>';
    const groups = d ? P.groupMessages(d.items) : [];
    if (!groups.length) {
      return `${back}<div class="card fam-empty-msg"><b>Nenhuma mensagem ainda</b><p>Comunicados e lembretes da academia chegam aqui${c && c.me.students.length > 1 ? ', com o nome do filho de quem eles tratam' : ''}.</p></div>`;
    }
    const many = c && c.me.students.length > 1;
    if (many && ST.msg.kid !== 'all' && !c.me.students.some(s => s.id === ST.msg.kid)) ST.msg.kid = 'all';
    const shown = ST.msg.kid === 'all' ? groups : groups.filter(g => g.kids.some(k => k.id === ST.msg.kid));
    const unread = groups.filter(g => !g.read).length;
    const chips = many ? `<div class="ag-filters fm-filter" role="group" aria-label="Filtrar por filho">
        <button type="button" class="f-chip${ST.msg.kid === 'all' ? ' on' : ''}" data-ps="msg-kid" data-v="all" aria-pressed="${ST.msg.kid === 'all'}">Todos</button>
        ${c.me.students.map(s => `<button type="button" class="f-chip${ST.msg.kid === s.id ? ' on' : ''}" data-ps="msg-kid" data-v="${esc(s.id)}" aria-pressed="${ST.msg.kid === s.id}">${esc(first(s.name))}</button>`).join('')}
      </div>` : '';
    return `${back}
      <div class="ps-sec" style="margin-top:4px"><h2>Caixa de entrada</h2><span class="hint">${unread ? `${unread} não lida${unread === 1 ? '' : 's'}` : 'Tudo lido'}</span></div>
      ${chips}
      <div class="ps-list">${shown.length ? shown.map(m => `<article class="ps-card fm-card ${m.read ? '' : 'is-mine'}" data-msg-ids="${esc(m.ids.join(','))}">
        <div class="ps-card-top">
          <div class="grow">
            ${kidsLine(c, m)}
            <div class="ps-card-title">${esc(m.title)}</div>
            <div class="ps-meta">${m.sent_at ? dshort(m.sent_at.slice(0, 10)) : ''}</div>
          </div>
          <span class="pill ${m.read ? '' : 'good'}">${m.read ? 'Lida' : 'Nova'}</span>
        </div>
        <p class="fm-body">${esc(m.body)}</p>
        ${m.read ? '' : `<div class="ps-card-acts"><button type="button" class="btn ghost sm" data-ps="msg-read" data-ids="${esc(m.unreadIds.join(','))}" ${ST.msg.busy ? 'disabled' : ''}>${ST.msg.busy === m.key ? 'Confirmando…' : 'Confirmar leitura'}</button></div>`}
      </article>`).join('') : '<div class="card fam-empty-msg"><b>Nada sobre este filho</b><p>Escolha "Todos" para ver as outras mensagens.</p></div>'}</div>`;
  }
  function paintMessages() {
    const c = ST.msg.ctx, b = $('#view-body');
    if (c && b && P.isCurrent(c, 'mensagens')) b.innerHTML = renderMessagesBody();
  }
  P.addPage('mensagens', {
    label: 'Mensagens',
    title: () => 'Mensagens',
    sub: () => 'Comunicados e lembretes enviados pela academia para você',
    async render(c) {
      ST.msg.ctx = c;
      ST.msg.data = await c.api('GET', '/api/portal/messages');
      if (!P.isCurrent(c, 'mensagens')) return null;
      return renderMessagesBody();
    }
  }, 'inicio');

  window.TatamePortalEvolutionBlocks = async function evolutionBlocks(c) {
    const sid = encodeURIComponent(c.student.id);
    const [evo, evRes] = await Promise.all([
      c.api('GET', `/api/portal/students/${sid}/evolution`).catch(e => { if (e.status === 401) throw e; return null; }),
      c.api('GET', `/api/portal/students/${sid}/events`).catch(e => { if (e.status === 401) throw e; return null; })
    ]);
    let html = '';
    if (evo && (evo.trajectories.length || evo.evaluations.length)) {
      html += `<section class="card" aria-label="Evolução por modalidade">
        <div class="sec-head"><h2>Evolução por modalidade</h2></div>
        ${evo.trajectories.map(t => `<div class="ps-evo-item">
          <span class="ps-evo-swatch" style="background:${esc(t.color || '#888')}"></span>
          <div class="grow"><b>${esc(t.modality)} · ${esc(t.level)}${t.degree ? ` (${t.degree}º grau)` : ''}</b>
            <div class="l-meta">${esc(t.system)} · desde ${dshort(t.since)} de ${t.since.slice(0, 4)}</div></div>
        </div>`).join('')}
        ${evo.evaluations.length ? `<div class="ps-sec" style="margin:12px 0 6px"><h2 style="font-size:13.5px">Avaliações técnicas</h2></div>
          <ul class="lessons">${evo.evaluations.slice(0, 6).map(v => `<li class="lesson"><div class="grow"><b>${esc(v.modality)} · ${esc(v.level)}</b>
            <div class="l-meta">${dshort(v.date)} de ${v.date.slice(0, 4)} · ${v.status === 'agendada' ? 'Agendada' : EVAL_RES[v.result] || 'Realizada'}</div></div>
            <span class="pill ${v.result === 'aprovado' ? 'good' : ''}">${v.status === 'agendada' ? 'Agendada' : EVAL_RES[v.result] || 'Feita'}</span></li>`).join('')}</ul>` : ''}
      </section>`;
    }
    if (evRes && (evRes.results.length || evRes.summary.total_events > 0)) {
      const s = evRes.summary;
      html += `<section class="card" aria-label="Eventos e conquistas">
        <div class="sec-head"><h2>Eventos e conquistas</h2><a class="link-btn" href="#/eventos">Ver eventos</a></div>
        <div class="ps-medals" style="margin-bottom:${evRes.results.length ? '10px' : '0'}">
          <div class="ps-mstat"><b style="color:#f5c451">${s.gold}</b><span>Ouro</span></div>
          <div class="ps-mstat"><b style="color:#d6dde8">${s.silver}</b><span>Prata</span></div>
          <div class="ps-mstat"><b style="color:#e29b67">${s.bronze}</b><span>Bronze</span></div>
          <div class="ps-mstat"><b>${s.total_events}</b><span>Eventos</span></div>
        </div>
        ${evRes.results.length ? `<div class="ps-list">${evRes.results.slice(0, 5).map(r => {
          const pc = r.outcome === 'podium' && r.placement ? `p${r.placement}` : '';
          return `<div class="ps-podium-row ${pc}"><div class="ps-badge ${pc}">${r.outcome === 'podium' && r.placement ? `${r.placement}º` : '•'}</div>
            <div class="grow" style="min-width:0"><b>${esc(r.event_name)}</b><div class="ps-meta">${dshort(r.event_date)} · ${esc(r.category_name || r.event_modality)}</div></div></div>`;
        }).join('')}</div>` : ''}
      </section>`;
    }
    html += `<div class="ps-ag-bar"><a class="btn ghost sm" href="#/presenca">Ver frequência e presença</a><a class="btn ghost sm" href="#/diario">Abrir diário de aulas</a></div>`;
    return html;
  };

  // =====================================================================
  // 4. INTERAÇÕES (Matricular, Cancelar Turma, Inscrever, Cancelar Evento)
  // =====================================================================
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-ps]');
    if (!el || el.disabled) return;
    e.preventDefault();
    const act = el.dataset.ps;

    if (act === 'cls-filter') { ST.cls.filter = el.dataset.v || 'all'; paintClasses(); return; }
    if (act === 'ev-tab') { ST.ev.tab = el.dataset.v || 'abertos'; paintEvents(); return; }
    if (act === 'msg-kid') { ST.msg.kid = el.dataset.v || 'all'; paintMessages(); return; }
    if (act === 'msg-read') {
      const c = ST.msg.ctx; if (!c || ST.msg.busy) return;
      const ids = String(el.dataset.ids || '').split(',').filter(x => /^[0-9a-f-]{36}$/.test(x));
      if (!ids.length) return;
      const art = el.closest('[data-msg-ids]'); ST.msg.busy = art ? (P.groupMessages(ST.msg.data.items).find(g => g.ids.join(',') === art.dataset.msgIds) || {}).key || 'x' : 'x'; paintMessages();
      try { for (const id of ids) ST.msg.data = await c.api('POST', `/api/portal/messages/${encodeURIComponent(id)}/read`, {}); }
      catch (err) { if (err.status === 401) return; }
      finally { ST.msg.busy = ''; paintMessages(); }
      return;
    }

    if (act === 'cls-enroll' || act === 'cls-cancel') {
      const c = ST.cls.ctx; if (!c || ST.cls.busy) return;
      const id = el.dataset.id;
      if (act === 'cls-cancel' && ST.cls.armed !== id) {
        ST.cls.armed = id; paintClasses();
        setTimeout(() => { if (ST.cls.armed === id) { ST.cls.armed = ''; paintClasses(); } }, 4000);
        return;
      }
      ST.cls.busy = id; ST.cls.armed = ''; paintClasses();
      const base = `/api/portal/students/${encodeURIComponent(c.student.id)}/classes`;
      try {
        const res = act === 'cls-enroll'
          ? await c.api('POST', `${base}/${encodeURIComponent(id)}/enroll`, { allow_waitlist: el.dataset.wl === '1' })
          : await c.api('POST', `${base}/${encodeURIComponent(id)}/cancel`, {});
        ST.cls.data = res;
        ST.cls.flash = { kind: res.action === 'cancelled' ? 'info' : 'ok', msg: res.action === 'waitlist' ? 'Você entrou na lista de espera desta turma.' : res.action === 'cancelled' ? 'Matrícula cancelada.' : 'Matrícula confirmada na turma!' };
      } catch (err) {
        if (err.status === 401) return;
        ST.cls.flash = { kind: 'error', msg: err.message };
        try { ST.cls.data = await c.api('GET', base); } catch {}
      } finally {
        ST.cls.busy = ''; paintClasses();
        const f = $('#ps-cls-flash'); if (f && f.firstElementChild) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return;
    }

    if (act === 'ev-reg' || act === 'ev-cancel') {
      const c = ST.ev.ctx; if (!c || ST.ev.busy) return;
      const base = `/api/portal/students/${encodeURIComponent(c.student.id)}/events`;
      if (act === 'ev-cancel') {
        const id = el.dataset.id;
        if (ST.ev.armed !== id) {
          ST.ev.armed = id; paintEvents();
          setTimeout(() => { if (ST.ev.armed === id) { ST.ev.armed = ''; paintEvents(); } }, 4000);
          return;
        }
        ST.ev.busy = id; ST.ev.armed = ''; paintEvents();
        try {
          const res = await c.api('POST', `${base}/${encodeURIComponent(id)}/cancel`, {});
          ST.ev.data = res;
          ST.ev.flash = { kind: 'info', msg: 'Inscrição cancelada.' };
        } catch (err) {
          if (err.status === 401) return;
          ST.ev.flash = { kind: 'error', msg: err.message };
          try { ST.ev.data = await c.api('GET', base); } catch {}
        } finally {
          ST.ev.busy = ''; paintEvents();
          const f = $('#ps-ev-flash'); if (f && f.firstElementChild) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
        return;
      }
      const evId = el.dataset.ev, catId = el.dataset.cat || '', wl = el.dataset.wl === '1';
      const wtEl = catId ? document.getElementById('w-' + catId) : null;
      const weightKg = wtEl && wtEl.value !== '' ? Number(wtEl.value) : null;
      ST.ev.busy = catId ? `${evId}|${catId}` : evId; ST.ev.armed = ''; paintEvents();
      try {
        const res = await c.api('POST', `${base}/${encodeURIComponent(evId)}/register`, {
          ...(catId ? { category_id: catId } : {}),
          ...(weightKg !== null ? { weight_kg: weightKg } : {}),
          allow_waitlist: wl
        });
        ST.ev.data = res;
        ST.ev.flash = { kind: 'ok', msg: res.action === 'waitlist' ? 'Você entrou na lista de espera do evento.' : 'Inscrição realizada com sucesso!' };
      } catch (err) {
        if (err.status === 401) return;
        ST.ev.flash = { kind: 'error', msg: err.message };
        try { ST.ev.data = await c.api('GET', base); } catch {}
      } finally {
        ST.ev.busy = ''; paintEvents();
        const f = $('#ps-ev-flash'); if (f && f.firstElementChild) f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  });
})();
