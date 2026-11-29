// =====================================================================
// Eventos e campeonatos (migração 013)
// Referência de experiência: AgoFlow integrado ao sistema visual do Tatame.
// Sem cobrança/pagamento nesta entrega. Usa alunos, modalidades e graduações existentes.
// =====================================================================
const EV_KIND = {
  campeonato: 'Campeonato',
  seminario: 'Seminário',
  exame: 'Exame de faixa',
  festival: 'Festival',
  treino_especial: 'Treino especial',
  outro: 'Outro'
};
const EV_STATUS = {
  draft: ['Rascunho', 'ev-status-draft'],
  published: ['Publicado', 'ev-status-published'],
  closed: ['Encerrado', 'ev-status-closed'],
  cancelled: ['Cancelado', 'ev-status-cancelled']
};
const EV_SEX = { livre: 'Livre / Misto', m: 'Masculino', f: 'Feminino' };
const EV_OUTCOME = {
  podium: 'Pódio',
  participated: 'Participação',
  walkover: 'W.O.',
  disqualified: 'Desclassificado'
};
const EV_PLACE_LABEL = { 1: '1º lugar · Ouro', 2: '2º lugar · Prata', 3: '3º lugar · Bronze' };

const EV = {
  list: null, listErr: '',
  detail: null, detailId: null, detailErr: '',
  stuData: new Map(), stuErr: new Map(),
  gradSystems: null,
  seq: 0,
  f: { filter: 'proximos', kind: '', modality: '', q: '' },
  tab: 'participantes',
  pf: { status: 'inscritos', category: '', q: '' }
};

function evNorm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function evOnNav() {
  const [r, id] = route();
  if (r === 'eventos') { EV.list = null; EV.listErr = ''; }
  if (r === 'evento') {
    if (EV.detailId !== id) { EV.detail = null; EV.detailId = id; EV.detailErr = ''; EV.tab = 'participantes'; EV.pf = { status: 'inscritos', category: '', q: '' }; }
  }
  if (r === 'aluno' && id) { EV.stuData.delete(id); EV.stuErr.delete(id); }
}
function evInvalidate(id) {
  EV.list = null; EV.listErr = '';
  if (!id || EV.detailId === id) { EV.detail = null; EV.detailErr = ''; }
  EV.stuData.clear(); EV.stuErr.clear();
}

async function evLoadList(force = false) {
  if (EV.list && !force) return;
  const seq = ++EV.seq;
  try {
    const r = await api('GET', '/api/events');
    if (seq !== EV.seq) return;
    EV.list = r; EV.listErr = '';
  } catch (e) {
    if (seq !== EV.seq || e.status === 401) return;
    EV.listErr = e.message;
  }
  if (route()[0] === 'eventos') render();
}

async function evLoadDetail(id, force = false) {
  if (EV.detail && EV.detail.event.id === id && !force) return;
  const seq = ++EV.seq;
  EV.detailId = id;
  try {
    const r = await api('GET', '/api/events/' + id);
    if (seq !== EV.seq) return;
    EV.detail = r; EV.detailErr = '';
  } catch (e) {
    if (seq !== EV.seq || e.status === 401) return;
    EV.detailErr = e.message;
  }
  if (route()[0] === 'evento' && route()[1] === id) render();
}

async function evLoadGradSystems() {
  if (EV.gradSystems) return EV.gradSystems;
  try {
    const r = await api('GET', '/api/grad/systems');
    EV.gradSystems = (r && r.systems) || [];
  } catch { EV.gradSystems = []; }
  return EV.gradSystems;
}

function evDatePill(iso) {
  const d = pd(iso);
  return `<div class="ev-date-pill"><b>${String(d.getDate()).padStart(2, '0')}</b><span>${MONTHS[d.getMonth()]}</span></div>`;
}
function evStatusTag(st) {
  const [label, cls] = EV_STATUS[st] || [st, ''];
  return `<span class="tag ${cls}">${label}</span>`;
}
function evOccBar(reg, max, wl) {
  if (max == null) {
    return `<div class="ev-occ"><div class="ev-occ-row"><span><b class="num">${reg}</b> inscrito${reg === 1 ? '' : 's'}</span><span class="muted">vagas livres${wl ? ` · ${wl} na espera` : ''}</span></div></div>`;
  }
  const p = Math.min(100, Math.round((reg / Math.max(1, max)) * 100));
  const cls = reg >= max ? 'bad' : p >= 80 ? 'warn' : '';
  const left = Math.max(0, max - reg);
  return `<div class="ev-occ">
    <div class="ev-occ-row"><span><b class="num">${reg}/${max}</b> inscritos</span><span class="${reg >= max ? 'bad' : 'muted'}">${reg >= max ? 'Lotado' : `${left} vaga${left === 1 ? '' : 's'}`}${wl ? ` · ${wl} espera` : ''}</span></div>
    <div class="ev-occ-bar"><i class="${cls}" style="width:${p}%"></i></div>
  </div>`;
}
function evPlacementBadge(outcome, placement) {
  if (outcome === 'podium' && placement) {
    const cls = placement === 1 ? 'p1' : placement === 2 ? 'p2' : 'p3';
    return `<span class="tag ev-medal-tag ${cls}">${placement}º lugar</span>`;
  }
  return `<span class="tag">${EV_OUTCOME[outcome] || outcome}</span>`;
}

// =====================================================================
// Lista e Dashboard (#eventos)
// =====================================================================
function evFilterItems(items, today) {
  const f = EV.f, q = evNorm(f.q.trim());
  return items.filter(e => {
    if (f.filter === 'proximos' && (e.event_date < today || e.status === 'cancelled' || e.status === 'closed')) return false;
    if (f.filter === 'publicados' && e.status !== 'published') return false;
    if (f.filter === 'rascunhos' && e.status !== 'draft') return false;
    if (f.filter === 'encerrados' && e.status !== 'closed') return false;
    if (f.filter === 'cancelados' && e.status !== 'cancelled') return false;
    if (f.kind && e.kind !== f.kind) return false;
    if (f.modality && evNorm(e.modality) !== evNorm(f.modality)) return false;
    if (q && !evNorm(e.name).includes(q) && !evNorm(e.modality).includes(q) && !evNorm(e.location).includes(q) && !evNorm(e.responsible_name).includes(q)) return false;
    return true;
  });
}

VIEWS.eventos = () => {
  if (!EV.list && !EV.listErr) {
    evLoadList(true);
    return {
      html: `<div class="top"><div><h1>Eventos e campeonatos</h1><div class="sub">Campeonatos, seminários, categorias, inscrições e pódios</div></div></div>
        <div class="skeleton" style="height:90px"></div><div class="skeleton" style="height:140px"></div>`
    };
  }
  if (EV.listErr && !EV.list) {
    return {
      html: `<div class="top"><div><h1>Eventos e campeonatos</h1></div></div>
        <div class="card empty"><b>Não foi possível carregar os eventos</b>${esc(EV.listErr)}<div style="margin-top:12px"><button class="btn ghost sm" data-act="ev-retry-list">Tentar de novo</button></div></div>`
    };
  }
  const d = EV.list, sum = d.summary, items = evFilterItems(d.items, d.today || S.today), f = EV.f;
  const filterChips = [
    ['proximos', 'Próximos'],
    ['publicados', `Publicados (${sum.published})`],
    ['rascunhos', `Rascunhos (${sum.draft})`],
    ['encerrados', `Encerrados (${sum.closed})`],
    ['cancelados', `Cancelados (${sum.cancelled})`],
    ['todos', `Todos (${sum.total})`]
  ];
  return {
    html: `<div class="top">
      <div><h1>Eventos e campeonatos</h1><div class="sub">Organização de eventos, categorias, inscrições, presença e resultados</div></div>
      <div class="ev-top-acts"><a class="btn ghost sm" href="#aulas">${I('calendar', 15)} Agenda</a><button class="btn sm" data-act="ev-new">${I('plus', 15)} Novo evento</button></div>
    </div>
    <div class="stats ev-stats">
      <div class="stat"><div class="stat-label">Eventos publicados</div><div class="stat-value">${sum.published}</div><div class="delta">${sum.upcoming} próximo${sum.upcoming === 1 ? '' : 's'} · ${sum.draft} rascunho${sum.draft === 1 ? '' : 's'}</div></div>
      <div class="stat"><div class="stat-label">Inscrições ativas</div><div class="stat-value">${sum.active_registrations}</div><div class="delta">em eventos publicados</div></div>
      <div class="stat"><div class="stat-label">Lista de espera</div><div class="stat-value"${sum.waitlist_total ? ' style="color:var(--warn)"' : ''}>${sum.waitlist_total}</div><div class="delta">${sum.waitlist_total ? 'aguardando vaga' : 'fila vazia'}</div></div>
      <div class="stat"><div class="stat-label">Pódios registrados</div><div class="stat-value">${sum.podiums_total}</div><div class="delta">${sum.closed} encerrado${sum.closed === 1 ? '' : 's'}</div></div>
    </div>
    <div class="ev-bar-tools">
      <div class="chips">${filterChips.map(([k, l]) => `<button type="button" class="chip ${f.filter === k ? 'on' : ''}" data-act="ev-filter" data-id="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="ev-filters">
      <label class="search grow">${I('search', 15)}<input class="input" id="ev-q" type="search" placeholder="Buscar evento, modalidade, local ou responsável…" value="${esc(f.q)}" aria-label="Buscar evento"></label>
      <select class="input" id="ev-kind" aria-label="Filtrar por tipo">
        <option value="">Todos os tipos</option>
        ${Object.entries(EV_KIND).map(([k, l]) => `<option value="${k}" ${f.kind === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <select class="input" id="ev-mod" aria-label="Filtrar por modalidade">
        <option value="">Todas modalidades</option>
        ${(d.modalities || []).map(m => `<option value="${esc(m)}" ${evNorm(f.modality) === evNorm(m) ? 'selected' : ''}>${esc(m)}</option>`).join('')}
      </select>
    </div>
    ${items.length
      ? `<div class="ev-cards">${items.map(e => `<div class="ev-card ${e.status === 'cancelled' ? 'cancelled' : ''}">
          <a class="ev-card-link" href="#evento/${e.id}">
            <div class="ev-card-top">
              ${evDatePill(e.event_date)}
              <div class="grow" style="min-width:0">
                <div class="ev-card-title"><b>${esc(e.name)}</b>${evStatusTag(e.status)}</div>
                <div class="muted xs ev-card-meta">${esc(EV_KIND[e.kind] || e.kind)} · ${esc(e.modality)} · ${e.start_time}${e.end_time ? `–${e.end_time}` : ''}</div>
                <div class="muted xs ev-card-meta">${e.location ? `${esc(e.location)} · ` : ''}${e.responsible_name ? `Resp.: ${esc(e.responsible_name)}` : 'Sem responsável'}</div>
                <div class="ev-card-badges">
                  <span class="tag">${e.categories_count} categoria${e.categories_count === 1 ? '' : 's'}</span>
                  ${e.checked_in_count ? `<span class="tag good">${e.checked_in_count} presente${e.checked_in_count === 1 ? '' : 's'}</span>` : ''}
                  ${e.podiums_count ? `<span class="tag accent">${e.podiums_count} pódio${e.podiums_count === 1 ? '' : 's'}</span>` : ''}
                </div>
              </div>
            </div>
            ${evOccBar(e.registered_count, e.max_participants, e.waitlist_count)}
          </a>
          <div class="ev-card-acts">
            <a class="btn ghost sm" href="#evento/${e.id}">Abrir evento</a>
            ${e.status !== 'cancelled' ? `<button type="button" class="icon-btn" data-act="ev-edit" data-id="${e.id}" aria-label="Editar ${esc(e.name)}" title="Editar evento">${I('edit', 15)}</button>` : ''}
          </div>
        </div>`).join('')}</div>`
      : `<div class="card empty"><b>${d.items.length ? 'Nenhum evento neste filtro' : 'Nenhum evento cadastrado'}</b>${d.items.length ? 'Troque o filtro ou limpe a busca acima.' : 'Crie campeonatos internos, festivais, seminários ou exames com categorias, inscrições e pódio.'}${d.items.length ? '' : '<div style="margin-top:12px"><button class="btn sm" data-act="ev-new">+ Novo evento</button></div>'}</div>`}`,
    after() {
      const qi = $('#ev-q');
      if (qi) qi.oninput = () => { EV.f.q = qi.value; const p = qi.selectionStart; render(); const n = $('#ev-q'); if (n) { n.focus(); n.setSelectionRange(p, p); } };
      const ki = $('#ev-kind'); if (ki) ki.onchange = () => { EV.f.kind = ki.value; render(); };
      const mi = $('#ev-mod'); if (mi) mi.onchange = () => { EV.f.modality = mi.value; render(); };
    }
  };
};

// =====================================================================
// Detalhe do evento (#evento/<id>)
// =====================================================================
function evCatSummaryTags(c) {
  const tags = [];
  if (c.modality) tags.push(esc(c.modality));
  if (c.sex && c.sex !== 'livre') tags.push(EV_SEX[c.sex]);
  if (c.belt_list && c.belt_list.length) tags.push(`Faixa: ${c.belt_list.map(cap).join(', ')}`);
  if (c.min_age != null || c.max_age != null) {
    tags.push(c.min_age != null && c.max_age != null ? `${c.min_age}–${c.max_age} anos` : c.min_age != null ? `${c.min_age}+ anos` : `até ${c.max_age} anos`);
  }
  if (c.min_weight_kg != null || c.max_weight_kg != null) {
    tags.push(c.min_weight_kg != null && c.max_weight_kg != null ? `${c.min_weight_kg}–${c.max_weight_kg} kg` : c.min_weight_kg != null ? `${c.min_weight_kg}+ kg` : `até ${c.max_weight_kg} kg`);
  }
  if (c.grad_system_name) tags.push(`Sistema: ${esc(c.grad_system_name)}`);
  return tags;
}

function evRenderParticipants(d) {
  const ev = d.event, pf = EV.pf, q = evNorm(pf.q.trim());
  const regs = d.registrations.filter(r => {
    if (pf.status === 'inscritos' && r.status !== 'registered') return false;
    if (pf.status === 'espera' && r.status !== 'waitlist') return false;
    if (pf.status === 'presentes' && !(r.status === 'registered' && r.checked_in)) return false;
    if (pf.status === 'cancelados' && r.status !== 'cancelled') return false;
    if (pf.category && r.category_id !== pf.category) return false;
    if (q && !evNorm(r.student_name).includes(q) && !evNorm(r.nickname).includes(q) && !evNorm(r.category_name).includes(q)) return false;
    return true;
  });
  const canEnroll = ev.status === 'published';
  const canCheckin = ev.status === 'published' || ev.status === 'closed';
  const chips = [
    ['inscritos', `Inscritos (${d.summary.registered})`],
    ['espera', `Espera (${d.summary.waitlist})`],
    ['presentes', `Presentes (${d.summary.checked_in})`],
    ['cancelados', `Cancelados (${d.summary.cancelled})`],
    ['todos', 'Todos']
  ];
  return `<div class="ev-bar-tools" style="margin-top:0">
    <div class="chips">${chips.map(([k, l]) => `<button type="button" class="chip ${pf.status === k ? 'on' : ''}" data-act="ev-pstatus" data-id="${k}">${l}</button>`).join('')}</div>
    ${canEnroll ? `<button class="btn sm" data-act="ev-reg-open" data-id="${ev.id}">${I('plus', 15)} Inscrever aluno</button>` : ''}
  </div>
  <div class="ev-filters">
    <label class="search grow">${I('search', 15)}<input class="input" id="ev-pq" type="search" placeholder="Buscar participante…" value="${esc(pf.q)}" aria-label="Buscar participante"></label>
    ${d.categories.length ? `<select class="input" id="ev-pcat" aria-label="Filtrar por categoria">
      <option value="">Todas categorias</option>
      ${d.categories.map(c => `<option value="${c.id}" ${pf.category === c.id ? 'selected' : ''}>${esc(c.name)} (${c.registered_count})</option>`).join('')}
    </select>` : ''}
  </div>
  ${regs.length ? `<div class="list">${regs.map(r => `<div class="ev-part-row ${r.status === 'cancelled' ? 'off' : ''}">
    ${belt(r.belt, r.degrees)}
    <div class="ev-part-main">
      <a class="ev-part-name" href="#aluno/${r.student_id}">${esc(r.student_name)}${r.seed ? `<span class="ev-seed">#${r.seed}</span>` : ''}</a>
      <div class="muted xs" style="margin-top:2px">
        ${r.category_name ? `<b>${esc(r.category_name)}</b> · ` : ''}${cap(r.belt)}${r.age_on_event != null ? ` · ${r.age_on_event} anos` : ''}${r.effective_weight_kg != null ? ` · ${r.effective_weight_kg} kg` : ''}
        ${r.status === 'waitlist' ? ` · <span style="color:var(--warn)">Lista de espera (#${r.position})</span>` : ''}
        ${r.status === 'cancelled' ? ` · Cancelado em ${sd(r.cancelled_at.slice(0, 10))}` : ''}
      </div>
      ${r.notes ? `<div class="muted xs" style="margin-top:2px">“${esc(r.notes)}”</div>` : ''}
    </div>
    <div class="ev-part-acts">
      ${r.result_id ? evPlacementBadge(r.result_outcome, r.result_placement) : ''}
      ${r.status === 'registered' && canCheckin ? `<button type="button" class="ev-chk-btn ${r.checked_in ? 'on' : ''}" data-act="ev-checkin" data-id="${r.id}" data-on="${r.checked_in ? '0' : '1'}">${I('check', 13)} ${r.checked_in ? 'Presente' : 'Presença'}</button>` : ''}
      ${r.status === 'registered' && canCheckin && !r.result_id ? `<button type="button" class="btn ghost sm" data-act="ev-res-new" data-reg="${r.id}">${I('medal', 14)} Resultado</button>` : ''}
      ${r.status === 'waitlist' && canEnroll ? `<button type="button" class="btn sm" data-act="ev-promote" data-id="${r.id}">Promover</button>` : ''}
      ${r.status !== 'cancelled' && ev.status !== 'cancelled' ? `<button type="button" class="icon-btn" data-act="ev-reg-edit" data-id="${r.id}" aria-label="Editar inscrição" title="Categoria / chave / peso">${I('edit', 14)}</button>` : ''}
      ${r.status !== 'cancelled' && !r.result_id ? `<button type="button" class="icon-btn" data-act="ev-reg-cancel" data-id="${r.id}" aria-label="Cancelar inscrição" title="Cancelar inscrição">${I('x', 14)}</button>` : ''}
    </div>
  </div>`).join('')}</div>`
    : `<div class="card empty"><b>Nenhum participante neste filtro</b>${canEnroll && !d.registrations.length ? 'Inscreva alunos ativos para começar a organizar o evento.' : 'Altere os filtros acima.'}</div>`}`;
}

function evRenderCategories(d) {
  const ev = d.event, canEdit = ev.status !== 'cancelled', canEnroll = ev.status === 'published', adm = isAdmin();
  return `<div class="row between" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
    <div class="muted small">Configure divisões por modalidade, faixa/graduação, idade, peso, sexo e limite de vagas.</div>
    ${canEdit ? `<button class="btn sm" data-act="ev-cat-open" data-id="">${I('plus', 15)} Nova categoria</button>` : ''}
  </div>
  ${d.categories.length ? `<div class="ev-cat-grid">${d.categories.map(c => {
    const tags = evCatSummaryTags(c);
    return `<div class="ev-cat-card">
      <div class="row between" style="align-items:flex-start;gap:8px">
        <div class="grow" style="min-width:0"><b>${esc(c.name)}</b></div>
        <div class="row" style="gap:4px">
          ${canEdit ? `<button type="button" class="icon-btn" data-act="ev-cat-open" data-id="${c.id}" aria-label="Editar categoria" title="Editar">${I('edit', 14)}</button>` : ''}
          ${adm && c.registered_count === 0 && c.waitlist_count === 0 ? `<button type="button" class="icon-btn" data-act="ev-cat-del" data-id="${c.id}" aria-label="Excluir categoria" title="Excluir">${I('trash', 14)}</button>` : ''}
        </div>
      </div>
      <div class="ev-cat-crit">${tags.map(t => `<span class="tag">${t}</span>`).join('') || '<span class="muted xs">Aberta a todos os perfis</span>'}</div>
      ${evOccBar(c.registered_count, c.max_participants, c.waitlist_count)}
      <div class="row between" style="padding-top:6px;border-top:1px solid var(--line)">
        <span class="muted xs">${c.checked_in_count} presente${c.checked_in_count === 1 ? '' : 's'}</span>
        ${canEnroll ? `<button type="button" class="link small" data-act="ev-reg-open" data-id="${ev.id}" data-cat="${c.id}">+ Inscrever</button>` : ''}
      </div>
    </div>`;
  }).join('')}</div>`
    : `<div class="card empty"><b>Sem categorias configuradas</b>Eventos sem categorias aceitam inscrições diretas; crie categorias para validar faixa, idade, peso e sexo automaticamente.</div>`}`;
}

function evRenderResults(d) {
  const ev = d.event, canRecord = ev.status === 'published' || ev.status === 'closed';
  const eligible = d.registrations.filter(r => r.status === 'registered' && !r.result_id);
  const groups = new Map();
  for (const r of d.results) {
    const key = r.category_id || '_geral';
    if (!groups.has(key)) groups.set(key, { name: r.category_name || 'Classificação geral', items: [] });
    groups.get(key).items.push(r);
  }
  return `<div class="row between" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
    <div class="muted small">Pódios (1º, 2º e até dois 3º lugares por categoria) e histórico oficial do aluno.</div>
    ${canRecord && eligible.length ? `<button class="btn sm" data-act="ev-res-new" data-reg="">${I('medal', 15)} Registrar resultado</button>` : ''}
  </div>
  ${groups.size ? [...groups.values()].map(g => `<div class="ev-podium-group">
    <div class="section-title"><h2>${esc(g.name)}</h2><span class="muted xs">${g.items.length} registro${g.items.length === 1 ? '' : 's'}</span></div>
    <div class="ev-podium-list">${g.items.map(r => {
      const pc = r.outcome === 'podium' && r.placement ? `p${r.placement}` : '';
      const badgeTxt = r.outcome === 'podium' && r.placement ? `${r.placement}º` : '•';
      const canDel = isAdmin() || (r.recorded_by === S.me.id);
      return `<div class="ev-podium-card ${pc}">
        <div class="ev-medal ${pc}">${badgeTxt}</div>
        <div class="grow" style="min-width:0">
          <a class="ev-part-name" href="#aluno/${r.student_id}">${esc(r.student_name)}</a>
          <div class="muted xs">${r.outcome === 'podium' ? EV_PLACE_LABEL[r.placement] : EV_OUTCOME[r.outcome]} · ${cap(r.belt)}</div>
          ${r.notes ? `<div class="muted xs" style="margin-top:2px">“${esc(r.notes)}”</div>` : ''}
        </div>
        ${canDel ? `<button type="button" class="icon-btn plain" data-act="ev-res-del" data-id="${r.id}" aria-label="Remover resultado" title="Remover resultado">${I('trash', 14)}</button>` : ''}
      </div>`;
    }).join('')}</div>
  </div>`).join('')
    : `<div class="card empty"><b>Nenhum resultado registrado ainda</b>${canRecord ? 'Registre 1º, 2º, 3º lugares ou participação dos inscritos; o histórico aparece automaticamente na ficha de cada aluno.' : 'Publique ou encerre o evento para registrar resultados.'}</div>`}`;
}

function evRenderOverview(d) {
  const ev = d.event;
  return `<div class="card">
    <h3 style="margin-top:0">Histórico do evento</h3>
    <div class="ev-timeline">${d.timeline.map(t => `<div class="ev-tl-item">
      <span class="ev-tl-dot ${t.kind}"></span>
      <div class="grow"><b>${esc(t.label)}</b><div class="muted xs">${ld(t.at.slice(0, 10))}${t.by ? ` · por ${esc(t.by)}` : ''}</div>${t.reason ? `<div class="xs" style="margin-top:4px;color:var(--bad)">Motivo: ${esc(t.reason)}</div>` : ''}</div>
    </div>`).join('')}</div>
  </div>
  ${d.categories.length ? `<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Ocupação por categoria</h3>
    ${d.categories.map(c => `<div style="margin-bottom:10px"><div class="small" style="margin-bottom:4px"><b>${esc(c.name)}</b></div>${evOccBar(c.registered_count, c.max_participants, c.waitlist_count)}</div>`).join('')}
  </div>` : ''}`;
}

VIEWS.evento = id => {
  if (!id) { location.hash = 'eventos'; return { html: '' }; }
  if ((!EV.detail || EV.detail.event.id !== id) && !EV.detailErr) {
    evLoadDetail(id, true);
    return { html: `<div class="top crumbs"><a class="back" href="#eventos">${I('left', 16)} Eventos</a></div><div class="skeleton" style="height:130px"></div><div class="skeleton" style="height:200px"></div>` };
  }
  if (EV.detailErr && (!EV.detail || EV.detail.event.id !== id)) {
    return { html: `<div class="top crumbs"><a class="back" href="#eventos">${I('left', 16)} Eventos</a></div><div class="card empty"><b>Não foi possível abrir o evento</b>${esc(EV.detailErr)}</div>` };
  }
  const d = EV.detail, ev = d.event, adm = isAdmin(), tab = EV.tab;
  const tabBody = tab === 'participantes' ? evRenderParticipants(d)
    : tab === 'categorias' ? evRenderCategories(d)
    : tab === 'resultados' ? evRenderResults(d)
    : evRenderOverview(d);
  return {
    html: `<div class="top crumbs"><a class="back" href="#eventos">${I('left', 16)} Eventos</a>${evStatusTag(ev.status)}</div>
    <div class="ev-hero">
      <div class="ev-hero-top">
        <div class="ev-hero-id">
          ${evDatePill(ev.event_date)}
          <div class="grow" style="min-width:0">
            <h1 class="ev-hero-title">${esc(ev.name)}</h1>
            <div class="muted small" style="margin-top:4px">${esc(EV_KIND[ev.kind] || ev.kind)} · ${esc(ev.modality)} · ${ld(ev.event_date)} às ${ev.start_time}${ev.end_time ? `–${ev.end_time}` : ''}</div>
            <div class="muted xs" style="margin-top:3px">${ev.location ? `${esc(ev.location)} · ` : ''}${ev.responsible_name ? `Responsável: ${esc(ev.responsible_name)}` : 'Sem responsável'}</div>
          </div>
        </div>
        <div class="ev-hero-acts">
          ${ev.status === 'draft' ? `<button class="btn sm" data-act="ev-status" data-st="publish">${I('check', 15)} Publicar</button>` : ''}
          ${ev.status === 'published' ? `<button class="btn ghost sm" data-act="ev-status" data-st="close">Encerrar</button>` : ''}
          ${ev.status === 'closed' && adm ? `<button class="btn ghost sm" data-act="ev-status" data-st="reopen">Reabrir</button>` : ''}
          ${ev.status !== 'cancelled' ? `<button class="btn ghost sm" data-act="ev-edit" data-id="${ev.id}">${I('edit', 14)} Editar</button>` : ''}
          ${adm && (ev.status === 'draft' || ev.status === 'published') ? `<button class="btn danger sm" data-act="ev-cancel-sheet">${I('x', 14)} Cancelar</button>` : ''}
        </div>
      </div>
      ${ev.description ? `<p class="small" style="margin:0;color:var(--text)">${esc(ev.description)}</p>` : ''}
      ${ev.status === 'cancelled' && ev.cancel_reason ? `<div class="ev-cancel-box"><b>Evento cancelado:</b> ${esc(ev.cancel_reason)}</div>` : ''}
      ${evOccBar(ev.registered_count, ev.max_participants, ev.waitlist_count)}
    </div>
    <div class="stats ev-stats">
      <div class="stat"><div class="stat-label">Inscritos</div><div class="stat-value">${ev.registered_count}${ev.max_participants != null ? `<small>/${ev.max_participants}</small>` : ''}</div><div class="delta">${ev.spots_left == null ? 'sem limite' : ev.spots_left === 0 ? 'lotado' : `${ev.spots_left} vaga${ev.spots_left === 1 ? '' : 's'} livre${ev.spots_left === 1 ? '' : 's'}`}</div></div>
      <div class="stat"><div class="stat-label">Presentes</div><div class="stat-value">${ev.checked_in_count}</div><div class="delta">${ev.registered_count ? `${Math.round(ev.checked_in_count / ev.registered_count * 100)}% dos inscritos` : 'sem inscritos'}</div></div>
      <div class="stat"><div class="stat-label">Lista de espera</div><div class="stat-value"${ev.waitlist_count ? ' style="color:var(--warn)"' : ''}>${ev.waitlist_count}</div><div class="delta">${ev.waitlist_count ? 'aguardando vaga' : 'fila vazia'}</div></div>
      <div class="stat"><div class="stat-label">Pódios</div><div class="stat-value">${ev.podiums_count}</div><div class="delta">${ev.categories_count} categoria${ev.categories_count === 1 ? '' : 's'}</div></div>
    </div>
    <div class="tabs" role="tablist">${[['participantes', `Participantes (${ev.registered_count})`], ['categorias', `Categorias (${ev.categories_count})`], ['resultados', `Resultados (${ev.results_count})`], ['resumo', 'Resumo']].map(([k, l]) => `<button type="button" data-act="ev-tab" data-id="${k}" class="${tab === k ? 'on' : ''}" role="tab" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
    <div class="tab-body">${tabBody}</div>`,
    after() {
      const pq = $('#ev-pq');
      if (pq) pq.oninput = () => { EV.pf.q = pq.value; const p = pq.selectionStart; render(); const n = $('#ev-pq'); if (n) { n.focus(); n.setSelectionRange(p, p); } };
      const pc = $('#ev-pcat');
      if (pc) pc.onchange = () => { EV.pf.category = pc.value; render(); };
    }
  };
};

// =====================================================================
// Folhas (Modais): Evento, Categoria, Inscrição, Edição, Cancelamento, Resultado
// =====================================================================
async function evOpenEventSheet(id) {
  const listData = EV.list || await api('GET', '/api/events').catch(() => ({ modalities: ['Jiu-jitsu (Gi)', 'Jiu-jitsu (No-Gi)', 'Jiu-jitsu'], items: [] }));
  let ev = id && EV.detail && EV.detail.event.id === id ? EV.detail.event : (id && listData.items ? listData.items.find(x => x.id === id) : null);
  if (id && !ev) ev = (await api('GET', '/api/events/' + id)).event;
  ev = ev || { kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: addDaysStr(S.today, 14), start_time: '09:00', end_time: '17:00', responsible_id: S.me.id };
  const activeStaff = S.staff.filter(s => s.active || s.id === ev.responsible_id);
  const mods = [...new Set([...(listData.modalities || ['Jiu-jitsu (Gi)', 'Jiu-jitsu (No-Gi)', 'Jiu-jitsu']), ev.modality].filter(Boolean))];
  const w = sheet(`${sheetHead(id ? 'Editar evento' : 'Novo evento')}<form id="ev-form" class="form-grid" novalidate>
    <label class="field full"><span>Nome do evento</span><input class="input" name="name" maxlength="120" value="${esc(ev.name || '')}" placeholder="Ex.: Copa Interna de Outono" required autofocus></label>
    <label class="field"><span>Tipo</span><select class="input" name="kind">${Object.entries(EV_KIND).map(([k, l]) => `<option value="${k}" ${ev.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Modalidade</span><input class="input" name="modality" list="ev-mod-list" maxlength="40" value="${esc(ev.modality || '')}" required><datalist id="ev-mod-list">${mods.map(m => `<option value="${esc(m)}">`).join('')}</datalist></label>
    <label class="field"><span>Data</span><input class="input" type="date" name="event_date" value="${esc(ev.event_date || '')}" required></label>
    <label class="field"><span>Início</span><input class="input" type="time" name="start_time" value="${esc(ev.start_time || '09:00')}" required></label>
    <label class="field"><span>Término (opcional)</span><input class="input" type="time" name="end_time" value="${esc(ev.end_time || '')}"></label>
    <label class="field"><span>Limite de participantes</span><input class="input" type="number" name="max_participants" min="1" max="5000" placeholder="Sem limite" value="${ev.max_participants ?? ''}"></label>
    <label class="field full"><span>Local</span><input class="input" name="location" maxlength="160" value="${esc(ev.location || '')}" placeholder="Ex.: Tatame Principal · Sede Centro"></label>
    <label class="field full"><span>Responsável</span><select class="input" name="responsible_id"><option value="">Sem responsável</option>${activeStaff.map(p => `<option value="${p.id}" ${ev.responsible_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <label class="field full"><span>Descrição e regras</span><textarea class="input" name="description" rows="3" maxlength="2000" placeholder="Informações sobre pesagem, regulamento, premiação…">${esc(ev.description || '')}</textarea></label>
    ${!id ? `<label class="field full row" style="gap:8px"><input type="checkbox" name="publish" checked><span style="margin:0">Publicar agora (abrir inscrições imediatamente)</span></label>` : ''}
    <div class="err full" id="ev-err"></div>
    <button class="btn full">${id ? 'Salvar alterações' : 'Criar evento'}</button>
  </form>`);
  $('#ev-form', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-err', w); err.textContent = '';
    if (String(b.name).trim().length < 2) return err.textContent = 'Informe o nome do evento.';
    if (String(b.modality).trim().length < 2) return err.textContent = 'Informe a modalidade.';
    if (!b.event_date) return err.textContent = 'Informe a data do evento.';
    if (!b.start_time) return err.textContent = 'Informe o horário de início.';
    if (b.end_time && b.end_time <= b.start_time) return err.textContent = 'O término precisa ser depois do início.';
    const payload = {
      name: b.name, kind: b.kind, modality: b.modality, location: b.location || null,
      event_date: b.event_date, start_time: b.start_time, end_time: b.end_time || null,
      responsible_id: b.responsible_id || null,
      max_participants: b.max_participants === '' ? null : Number(b.max_participants),
      description: b.description || null,
      ...(id ? {} : { publish: !!e.target.publish.checked })
    };
    const r = await busy(e.target.querySelector('button'), () => id ? api('PUT', '/api/events/' + id, payload) : api('POST', '/api/events', payload), id ? 'Evento atualizado.' : 'Evento criado.');
    if (!r) return;
    EV.detail = r; EV.detailId = r.event.id; EV.list = null;
    closeSheet();
    if (!id) location.hash = 'evento/' + r.event.id; else render();
  };
}

async function evOpenCategorySheet(cid) {
  const d = EV.detail; if (!d) return;
  const systems = await evLoadGradSystems();
  const c = cid ? d.categories.find(x => x.id === cid) : { sex: 'livre', belt_list: [], position: d.categories.length };
  const chosenBelts = new Set(c.belt_list || []);
  const w = sheet(`${sheetHead(cid ? 'Editar categoria' : 'Nova categoria')}<form id="ev-cat-form" class="form-grid" novalidate>
    <label class="field full"><span>Nome da categoria</span><input class="input" name="name" maxlength="100" value="${esc(c.name || '')}" placeholder="Ex.: Adulto Masculino · Branca/Azul até 76 kg" required autofocus></label>
    <label class="field"><span>Sexo / Divisão</span><select class="input" name="sex">${Object.entries(EV_SEX).map(([k, l]) => `<option value="${k}" ${c.sex === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Limite de vagas</span><input class="input" type="number" name="max_participants" min="1" max="2000" placeholder="Sem limite" value="${c.max_participants ?? ''}"></label>
    <label class="field"><span>Idade mínima</span><input class="input" type="number" name="min_age" min="3" max="100" placeholder="Livre" value="${c.min_age ?? ''}"></label>
    <label class="field"><span>Idade máxima</span><input class="input" type="number" name="max_age" min="3" max="100" placeholder="Livre" value="${c.max_age ?? ''}"></label>
    <label class="field"><span>Peso mínimo (kg)</span><input class="input" type="number" step="0.1" name="min_weight_kg" min="10" max="250" placeholder="Livre" value="${c.min_weight_kg ?? ''}"></label>
    <label class="field"><span>Peso máximo (kg)</span><input class="input" type="number" step="0.1" name="max_weight_kg" min="10" max="250" placeholder="Livre" value="${c.max_weight_kg ?? ''}"></label>
    <label class="field full"><span>Modalidade específica (opcional)</span><input class="input" name="modality" maxlength="40" value="${esc(c.modality || '')}" placeholder="Herda ${esc(d.event.modality)}"></label>
    ${systems.length ? `<label class="field full"><span>Sistema de graduação (opcional)</span><select class="input" name="grad_system_id"><option value="">Faixa padrão do cadastro (Jiu-jitsu)</option>${systems.map(g => `<option value="${g.id}" ${c.grad_system_id === g.id ? 'selected' : ''}>${esc(g.modality)} · ${esc(g.name)}</option>`).join('')}</select></label>` : ''}
    <div class="field full"><span>Faixas / graduações aceitas (vazio = todas)</span>
      <div class="ev-belt-checks">${BELTS.map(b => `<label class="ev-belt-opt"><input type="checkbox" name="belt_chk" value="${b}" ${chosenBelts.has(b) ? 'checked' : ''}>${cap(b)}</label>`).join('')}</div>
      <input class="input" name="belt_custom" maxlength="160" style="margin-top:6px" placeholder="Ou informe nomes separados por vírgula (ex.: graduado, instrutor)" value="${esc((c.belt_list || []).filter(b => !BELTS.includes(b)).join(', '))}">
    </div>
    <div class="err full" id="ev-cat-err"></div>
    <button class="btn full">${cid ? 'Salvar categoria' : 'Adicionar categoria'}</button>
  </form>`);
  $('#ev-cat-form', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-cat-err', w); err.textContent = '';
    if (String(b.name).trim().length < 2) return err.textContent = 'Informe o nome da categoria.';
    const belts = [...$$('input[name=belt_chk]:checked', w).map(i => i.value), ...String(b.belt_custom || '').split(',').map(s => s.trim()).filter(Boolean)];
    const payload = {
      name: b.name,
      modality: b.modality || null,
      sex: b.sex || 'livre',
      grad_system_id: b.grad_system_id || null,
      belt_filter: belts.length ? belts : null,
      min_age: b.min_age === '' ? null : Number(b.min_age),
      max_age: b.max_age === '' ? null : Number(b.max_age),
      min_weight_kg: b.min_weight_kg === '' ? null : Number(b.min_weight_kg),
      max_weight_kg: b.max_weight_kg === '' ? null : Number(b.max_weight_kg),
      max_participants: b.max_participants === '' ? null : Number(b.max_participants),
      position: c.position ?? 0
    };
    const r = await busy(e.target.querySelector('button'), () => cid
      ? api('PUT', `/api/events/${d.event.id}/categories/${cid}`, payload)
      : api('POST', `/api/events/${d.event.id}/categories`, payload), cid ? 'Categoria atualizada.' : 'Categoria criada.');
    if (!r) return;
    EV.detail = r; EV.list = null; closeSheet(); render();
  };
}

function evOpenRegisterSheet(eventId, presetCatId = '', presetStudentId = '') {
  const d = EV.detail && EV.detail.event.id === eventId ? EV.detail : null;
  if (!d) return;
  const activeIds = new Set(d.registrations.filter(r => r.status !== 'cancelled').map(r => r.student_id));
  const students = S.students.filter(s => s.status === 'ativo' && !activeIds.has(s.id)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const w = sheet(`${sheetHead('Inscrever aluno')}<form id="ev-reg-form" class="form-grid" novalidate>
    <label class="field full"><span>Aluno ativo</span>
      <select class="input" name="student_id" required ${presetStudentId ? 'disabled' : ''}>
        <option value="">Selecione um aluno…</option>
        ${students.map(s => `<option value="${s.id}" ${presetStudentId === s.id ? 'selected' : ''}>${esc(s.name)} · ${cap(s.belt)}${s.metrics && s.metrics.age != null ? ` (${s.metrics.age} anos)` : ''}${s.weight_kg ? ` · ${s.weight_kg} kg` : ''}</option>`).join('')}
      </select>
    </label>
    ${d.categories.length ? `<label class="field full"><span>Categoria</span><select class="input" name="category_id" required>
      <option value="">Escolha a categoria…</option>
      ${d.categories.map(c => `<option value="${c.id}" ${presetCatId === c.id ? 'selected' : ''}>${esc(c.name)}${c.max_participants != null ? ` (${c.registered_count}/${c.max_participants})` : ''}</option>`).join('')}
    </select></label>` : ''}
    <label class="field"><span>Peso na inscrição (kg)</span><input class="input" type="number" step="0.1" name="weight_kg" min="10" max="250" placeholder="Usa peso da ficha"></label>
    <label class="field"><span>Chave / Ordem (opcional)</span><input class="input" type="number" name="seed" min="1" max="5000" placeholder="Ex.: 1"></label>
    <label class="field full"><span>Observações</span><input class="input" name="notes" maxlength="500" placeholder="Ex.: uniforme, restrição, observação de chaveamento"></label>
    <label class="field full row" style="gap:8px"><input type="checkbox" name="allow_waitlist" ${d.event.is_full ? 'checked' : ''}><span style="margin:0">Se não houver vaga, incluir automaticamente na lista de espera</span></label>
    <div class="err full" id="ev-reg-err"></div>
    <button class="btn full">Confirmar inscrição</button>
  </form>`);
  const stuSel = $('[name=student_id]', w), wtIn = $('[name=weight_kg]', w);
  if (stuSel) stuSel.onchange = () => { const st = stuById(stuSel.value); if (st && st.weight_kg && !wtIn.value) wtIn.placeholder = `${st.weight_kg} kg (da ficha)`; };
  $('#ev-reg-form', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-reg-err', w); err.textContent = '';
    const sid = presetStudentId || b.student_id;
    if (!sid) return err.textContent = 'Selecione um aluno.';
    if (d.categories.length && !b.category_id) return err.textContent = 'Selecione uma categoria.';
    const payload = {
      student_id: sid,
      category_id: b.category_id || null,
      weight_kg: b.weight_kg === '' ? null : Number(b.weight_kg),
      seed: b.seed === '' ? null : Number(b.seed),
      notes: b.notes || null,
      allow_waitlist: !!e.target.allow_waitlist.checked
    };
    const btn = e.target.querySelector('button');
    btn.classList.add('loading');
    try {
      const r = await api('POST', `/api/events/${eventId}/registrations`, payload);
      EV.detail = r; EV.list = null; EV.stuData.delete(sid);
      toast(r.registration && r.registration.status === 'waitlist' ? 'Aluno incluído na lista de espera.' : 'Inscrição confirmada.');
      closeSheet(); render();
    } catch (ex) {
      if (ex.status === 409 && /lista de espera/i.test(ex.message)) {
        e.target.allow_waitlist.checked = true;
        err.textContent = ex.message + ' A opção de lista de espera foi marcada — clique novamente para confirmar.';
      } else err.textContent = ex.message;
    } finally { btn.classList.remove('loading'); }
  };
}

function evOpenRegEditSheet(rid) {
  const d = EV.detail; if (!d) return;
  const reg = d.registrations.find(r => r.id === rid); if (!reg) return;
  const w = sheet(`${sheetHead('Organizar participante')}<form id="ev-reg-edit" class="form-grid" novalidate>
    <div class="full small"><b>${esc(reg.student_name)}</b> · ${cap(reg.belt)}</div>
    ${d.categories.length ? `<label class="field full"><span>Categoria</span><select class="input" name="category_id" required>
      ${d.categories.map(c => `<option value="${c.id}" ${reg.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
    </select></label>` : ''}
    <label class="field"><span>Peso (kg)</span><input class="input" type="number" step="0.1" name="weight_kg" min="10" max="250" value="${reg.weight_kg ?? ''}"></label>
    <label class="field"><span>Chave / Ordem</span><input class="input" type="number" name="seed" min="1" max="5000" value="${reg.seed ?? ''}"></label>
    <label class="field full"><span>Observações</span><input class="input" name="notes" maxlength="500" value="${esc(reg.notes || '')}"></label>
    <div class="err full" id="ev-re-err"></div>
    <button class="btn full">Salvar alterações</button>
  </form>`);
  $('#ev-reg-edit', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-re-err', w); err.textContent = '';
    const payload = {
      ...(d.categories.length ? { category_id: b.category_id } : {}),
      weight_kg: b.weight_kg === '' ? null : Number(b.weight_kg),
      seed: b.seed === '' ? null : Number(b.seed),
      notes: b.notes || null
    };
    const r = await busy(e.target.querySelector('button'), () => api('PUT', `/api/events/${d.event.id}/registrations/${rid}`, payload), 'Inscrição atualizada.');
    if (!r) return;
    EV.detail = r; EV.list = null; closeSheet(); render();
  };
}

function evOpenRegCancelSheet(rid) {
  const d = EV.detail; if (!d) return;
  const reg = d.registrations.find(r => r.id === rid); if (!reg) return;
  const hasWl = reg.status === 'registered' && d.summary.waitlist > 0 && d.event.status === 'published';
  const w = sheet(`${sheetHead('Cancelar inscrição')}<form id="ev-rc-form" class="form-grid" novalidate>
    <p class="full small" style="margin:0">Cancelar a inscrição de <b>${esc(reg.student_name)}</b>${reg.category_name ? ` em <b>${esc(reg.category_name)}</b>` : ''}? O registro fica preservado no histórico.</p>
    ${hasWl ? `<label class="field full row" style="gap:8px"><input type="checkbox" name="promote_waitlist" checked><span style="margin:0">Promover automaticamente o próximo aluno elegível da lista de espera</span></label>` : ''}
    <div class="err full" id="ev-rc-err"></div>
    <button class="btn danger full">Confirmar cancelamento</button>
  </form>`);
  $('#ev-rc-form', w).onsubmit = async e => {
    e.preventDefault();
    const promote = !!(e.target.promote_waitlist && e.target.promote_waitlist.checked);
    const r = await busy(e.target.querySelector('button'), () => api('POST', `/api/events/${d.event.id}/registrations/${rid}/cancel`, { promote_waitlist: promote }));
    if (!r) return;
    EV.detail = r; EV.list = null; EV.stuData.clear();
    toast(r.promoted ? `Inscrição cancelada. ${r.promoted.student_name} foi promovido(a) da lista de espera.` : 'Inscrição cancelada.');
    closeSheet(); render();
  };
}

function evOpenResultSheet(presetRegId = '') {
  const d = EV.detail; if (!d) return;
  const eligible = d.registrations.filter(r => r.status === 'registered' && !r.result_id);
  const w = sheet(`${sheetHead('Registrar resultado')}<form id="ev-res-form" class="form-grid" novalidate>
    <label class="field full"><span>Participante</span><select class="input" name="registration_id" required>
      <option value="">Selecione o participante…</option>
      ${eligible.map(r => `<option value="${r.id}" ${presetRegId === r.id ? 'selected' : ''}>${esc(r.student_name)}${r.category_name ? ` · ${esc(r.category_name)}` : ''}</option>`).join('')}
    </select></label>
    <label class="field"><span>Classificação / Tipo</span><select class="input" name="outcome">
      <option value="podium">Pódio (1º, 2º ou 3º)</option>
      <option value="participated">Participação</option>
      <option value="walkover">W.O.</option>
      <option value="disqualified">Desclassificado</option>
    </select></label>
    <label class="field" id="ev-place-wrap"><span>Colocação</span><select class="input" name="placement">
      <option value="1">1º lugar · Ouro</option>
      <option value="2">2º lugar · Prata</option>
      <option value="3">3º lugar · Bronze</option>
    </select></label>
    <label class="field full"><span>Observações (opcional)</span><input class="input" name="notes" maxlength="500" placeholder="Ex.: finalização na final, destaque técnico"></label>
    <div class="err full" id="ev-res-err"></div>
    <button class="btn full">Salvar resultado</button>
  </form>`);
  const outSel = $('[name=outcome]', w), pWrap = $('#ev-place-wrap', w);
  outSel.onchange = () => { pWrap.style.display = outSel.value === 'podium' ? '' : 'none'; };
  $('#ev-res-form', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-res-err', w); err.textContent = '';
    if (!b.registration_id) return err.textContent = 'Selecione o participante.';
    const payload = {
      registration_id: b.registration_id,
      outcome: b.outcome,
      placement: b.outcome === 'podium' ? Number(b.placement) : null,
      notes: b.notes || null
    };
    const r = await busy(e.target.querySelector('button'), () => api('POST', `/api/events/${d.event.id}/results`, payload), 'Resultado registrado.');
    if (!r) return;
    EV.detail = r; EV.list = null; EV.stuData.clear();
    closeSheet(); render();
  };
}

function evOpenCancelEventSheet() {
  const d = EV.detail; if (!d) return;
  const w = sheet(`${sheetHead('Cancelar evento')}<form id="ev-cancel-form" class="form-grid" novalidate>
    <p class="full small" style="margin:0">O evento <b>${esc(d.event.name)}</b> será marcado como cancelado e deixará de aceitar inscrições. Todos os registros históricos permanecem preservados.</p>
    <label class="field full"><span>Motivo do cancelamento</span><input class="input" name="reason" minlength="3" maxlength="300" placeholder="Ex.: alteração de calendário da federação" required autofocus></label>
    <div class="err full" id="ev-ce-err"></div>
    <button class="btn danger full">Confirmar cancelamento do evento</button>
  </form>`);
  $('#ev-cancel-form', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#ev-ce-err', w); err.textContent = '';
    if (String(b.reason).trim().length < 3) return err.textContent = 'Informe o motivo (mínimo 3 caracteres).';
    const r = await busy(e.target.querySelector('button'), () => api('POST', `/api/events/${d.event.id}/status`, { action: 'cancel', reason: b.reason }), 'Evento cancelado.');
    if (!r) return;
    EV.detail = r; EV.list = null; closeSheet(); render();
  };
}

// =====================================================================
// Integração na Ficha do Aluno (#aluno/<id> → aba Eventos)
// =====================================================================
function evStudentSection(student) {
  const sid = student.id;
  if (!EV.stuData.has(sid) && !EV.stuErr.has(sid)) {
    api('GET', `/api/students/${sid}/events`).then(r => {
      EV.stuData.set(sid, r);
      if (route()[0] === 'aluno' && route()[1] === sid && S.ui.detailTab === 'eventos') render();
    }).catch(e => {
      EV.stuErr.set(sid, e.message);
      if (route()[0] === 'aluno' && route()[1] === sid && S.ui.detailTab === 'eventos') render();
    });
    return `<div class="skeleton" style="height:80px"></div><div class="skeleton" style="height:120px"></div>`;
  }
  if (EV.stuErr.has(sid)) return `<div class="card empty"><b>Não foi possível carregar os eventos do aluno</b>${esc(EV.stuErr.get(sid))}</div>`;
  const d = EV.stuData.get(sid), sum = d.summary;
  return `<div class="row between" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
    <div class="muted small">Histórico de campeonatos, participações e medalhas deste aluno.</div>
    <a class="btn ghost sm" href="#eventos">${I('medal', 15)} Ver todos os eventos</a>
  </div>
  <div class="ev-medals-strip">
    <div class="ev-medal-stat"><b style="color:#f5c451">${sum.gold}</b><span>1º · Ouro</span></div>
    <div class="ev-medal-stat"><b style="color:#d6dde8">${sum.silver}</b><span>2º · Prata</span></div>
    <div class="ev-medal-stat"><b style="color:#e29b67">${sum.bronze}</b><span>3º · Bronze</span></div>
    <div class="ev-medal-stat"><b>${sum.total_events}</b><span>Participações</span></div>
  </div>
  ${d.results.length ? `<div class="section-title"><h2>Resultados e pódios</h2><span class="muted xs">${d.results.length}</span></div>
    <div class="list" style="margin-bottom:14px">${d.results.map(r => `<a class="item" href="#evento/${r.event_id}">
      <div class="ev-medal ${r.outcome === 'podium' && r.placement ? `p${r.placement}` : ''}">${r.outcome === 'podium' && r.placement ? `${r.placement}º` : '•'}</div>
      <div class="grow"><b class="small">${esc(r.event_name)}</b>
        <div class="muted xs">${ld(r.event_date)} · ${esc(r.category_name || r.event_modality)}${r.notes ? ` · “${esc(r.notes)}”` : ''}</div></div>
      ${evPlacementBadge(r.outcome, r.placement)}
    </a>`).join('')}</div>` : ''}
  <div class="section-title"><h2>Histórico de inscrições em eventos</h2><span class="muted xs">${d.registrations.length}</span></div>
  <div class="list">${d.registrations.map(r => `<a class="item" href="#evento/${r.event_id}">
    ${evDatePill(r.event_date)}
    <div class="grow"><b class="small">${esc(r.event_name)}</b>
      <div class="muted xs">${esc(EV_KIND[r.event_kind] || r.event_kind)} · ${esc(r.category_name || r.event_modality)} · ${r.status === 'registered' ? (r.checked_in ? 'Presente confirmado' : 'Inscrito') : r.status === 'waitlist' ? 'Lista de espera' : 'Cancelado'}</div></div>
    ${evStatusTag(r.event_status)}
  </a>`).join('') || '<div class="empty">Nenhuma inscrição ou participação em eventos registrada para este aluno.</div>'}</div>`;
}

// =====================================================================
// Ações (ACT)
// =====================================================================
Object.assign(ACT, {
  'ev-retry-list': () => { EV.list = null; EV.listErr = ''; render(); },
  'ev-filter': el => { EV.f.filter = el.dataset.id; render(); },
  'ev-new': () => evOpenEventSheet(null),
  'ev-edit': el => evOpenEventSheet(el.dataset.id),
  'ev-tab': el => { EV.tab = el.dataset.id; render(); },
  'ev-pstatus': el => { EV.pf.status = el.dataset.id; render(); },
  'ev-status': async el => {
    const d = EV.detail; if (!d) return;
    const st = el.dataset.st;
    const labels = { publish: ['Publicar evento?', 'O evento ficará aberto para inscrições de alunos.', 'Publicar'], close: ['Encerrar evento?', 'Novas inscrições serão fechadas, mas você ainda poderá registrar presença e resultados.', 'Encerrar'], reopen: ['Reabrir evento?', 'O evento voltará a aceitar inscrições.', 'Reabrir'] };
    const [t, msg, okLbl] = labels[st];
    if (!(await confirmBox(t, msg, okLbl, false))) return;
    const r = await busy(el, () => api('POST', `/api/events/${d.event.id}/status`, { action: st }), st === 'publish' ? 'Evento publicado.' : st === 'close' ? 'Evento encerrado.' : 'Evento reaberto.');
    if (!r) return;
    EV.detail = r; EV.list = null; render();
  },
  'ev-cancel-sheet': () => evOpenCancelEventSheet(),
  'ev-cat-open': el => evOpenCategorySheet(el.dataset.id || null),
  'ev-cat-del': async el => {
    const d = EV.detail; if (!d) return;
    if (!(await confirmBox('Excluir categoria?', 'A categoria não tem inscrições e será removida do evento.', 'Excluir'))) return;
    const r = await busy(el, () => api('DELETE', `/api/events/${d.event.id}/categories/${el.dataset.id}`), 'Categoria excluída.');
    if (!r) return;
    EV.detail = r; EV.list = null; render();
  },
  'ev-reg-open': el => evOpenRegisterSheet(el.dataset.id, el.dataset.cat || ''),
  'ev-reg-edit': el => evOpenRegEditSheet(el.dataset.id),
  'ev-reg-cancel': el => evOpenRegCancelSheet(el.dataset.id),
  'ev-promote': async el => {
    const d = EV.detail; if (!d) return;
    const r = await busy(el, () => api('POST', `/api/events/${d.event.id}/registrations/${el.dataset.id}/promote`, {}), 'Aluno promovido da lista de espera.');
    if (!r) return;
    EV.detail = r; EV.list = null; EV.stuData.clear(); render();
  },
  'ev-checkin': async el => {
    const d = EV.detail; if (!d) return;
    const on = el.dataset.on === '1';
    const r = await busy(el, () => api('POST', `/api/events/${d.event.id}/registrations/${el.dataset.id}/checkin`, { checked_in: on }), on ? 'Presença confirmada.' : 'Presença removida.');
    if (!r) return;
    EV.detail = r; EV.list = null; EV.stuData.clear(); render();
  },
  'ev-res-new': el => evOpenResultSheet(el.dataset.reg || ''),
  'ev-res-del': async el => {
    const d = EV.detail; if (!d) return;
    if (!(await confirmBox('Remover resultado?', 'O pódio/resultado sairá do evento e do histórico do aluno.', 'Remover'))) return;
    const r = await busy(el, () => api('DELETE', `/api/events/${d.event.id}/results/${el.dataset.id}`), 'Resultado removido.');
    if (!r) return;
    EV.detail = r; EV.list = null; EV.stuData.clear(); render();
  }
});
