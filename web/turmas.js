// =====================================================================
// Gestão de Turmas e Matrículas (migração 012).
// Telas: #turmas (visão geral, vagas, filtros, lista/grade) e #turma/<id>
// (detalhe da turma, matriculados, vagas, lista de espera, cancelamentos),
// além da aba "Turmas" na ficha do aluno (tmStudentSection).
// Reaproveita classes, lessons, attendance, students e staff existentes —
// não cria segunda agenda nem segunda estrutura de presença.
// Toda regra de capacidade, duplicidade, conflito de horário e concorrência
// é garantida no servidor (/api/classes e /api/classes/:id/enrollments/*).
// =====================================================================
'use strict';

const TM = {
  list: null, listErr: '',
  detail: null, detailId: '', detailErr: '',
  f: { q: '', mod: '', prof: '', status: 'ativas', view: 'lista' },
  seq: 0
};

function tmOnNav() {
  TM.detail = null; TM.detailId = ''; TM.detailErr = '';
}

const tmNorm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const tmWhen = iso => {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit' }); }
  catch { return String(iso).slice(0, 10); }
};
const tmDur = c => {
  const m = c.duration_min != null ? c.duration_min : (hm(c.end_time) - hm(c.start_time));
  return m > 0 ? dur(m) : '';
};

function tmCapacityTag(c) {
  const enr = c.enrolled_count || 0, wl = c.waitlist_count || 0, cap = c.max_capacity;
  if (cap == null) {
    return `<span class="tag">${enr} matriculado${enr === 1 ? '' : 's'} · sem limite</span>`;
  }
  const full = enr >= cap;
  const cls = full ? 'bad' : (cap - enr <= Math.max(2, Math.ceil(cap * 0.15)) ? 'warn' : 'good');
  const txt = full ? `Lotada (${enr}/${cap})` : `${enr}/${cap} · ${cap - enr} vaga${cap - enr === 1 ? '' : 's'}`;
  return `<span class="tag ${cls}">${txt}</span>${wl ? ` <span class="tag warn">${wl} na espera</span>` : ''}`;
}

function tmOccBar(c) {
  if (c.max_capacity == null) return '';
  const p = Math.min(100, Math.round(((c.enrolled_count || 0) / c.max_capacity) * 100));
  const bg = c.is_full ? 'var(--bad)' : p >= 85 ? 'var(--warn)' : 'var(--good)';
  return `<div class="bar thin tm-bar" aria-hidden="true"><i style="width:${Math.max(p ? 4 : 0, p)}%;background:${bg}"></i></div>`;
}

// ---------- Visão geral: #turmas ----------
async function tmLoadList(force = false) {
  if (!force && TM.list) return;
  const seq = ++TM.seq;
  try {
    const r = await api('GET', '/api/classes');
    if (seq !== TM.seq) return;
    TM.list = r; TM.listErr = '';
  } catch (e) {
    if (seq !== TM.seq || e.status === 401) return;
    TM.listErr = e.message;
  }
  if (route()[0] === 'turmas') render();
}

function tmFilterItems(items) {
  const f = TM.f, q = tmNorm(f.q.trim());
  return items.filter(c => {
    if (f.status === 'ativas' && !c.active) return false;
    if (f.status === 'vagas' && (!c.active || c.is_full)) return false;
    if (f.status === 'lotadas' && (!c.active || !c.is_full)) return false;
    if (f.status === 'inativas' && c.active) return false;
    if (f.mod && c.modality !== f.mod) return false;
    if (f.prof && c.instructor_id !== f.prof) return false;
    if (q && !tmNorm(c.name).includes(q) && !tmNorm(c.instructor_name).includes(q) && !tmNorm(WD[c.weekday]).includes(q)) return false;
    return true;
  });
}

function tmClassCard(c) {
  const d = tmDur(c);
  const meta = [cap(WD[c.weekday]), `${c.start_time}–${c.end_time}${d ? ` (${d})` : ''}`, MOD[c.modality], LEVEL[c.level], c.instructor_name && esc(c.instructor_name)].filter(Boolean).join(' · ');
  return `<div class="tm-card${c.active ? '' : ' off'}${c.is_full ? ' full' : ''}">
    <a class="tm-card-link" href="#turma/${c.id}">
      <div class="tm-card-head">
        <div class="grow">
          <div class="tm-card-title"><b>${esc(c.name)}</b>${c.active ? '' : ' <span class="tag">Desativada</span>'}</div>
          <div class="muted xs tm-card-meta">${meta}</div>
        </div>
        <div class="tm-card-tags">${tmCapacityTag(c)}</div>
      </div>
      ${tmOccBar(c)}
    </a>
    <div class="tm-card-acts">
      <a class="btn ghost sm" href="#turma/${c.id}">Matrículas${c.waitlist_count ? ` (${c.waitlist_count} espera)` : ''}</a>
      <button type="button" class="icon-btn" data-act="class-edit" data-id="${c.id}" aria-label="Editar turma ${esc(c.name)}" title="Editar turma">${I('edit', 15)}</button>
    </div>
  </div>`;
}

function tmWeekGrid(items) {
  const wdToday = pd(S.today).getDay();
  return `<div class="week tm-week">${[1, 2, 3, 4, 5, 6, 0].map(w => {
    const arr = items.filter(c => c.weekday === w).sort((a, b) => a.start_time.localeCompare(b.start_time));
    return `<div class="wcol ${arr.length ? '' : 'none'} ${w === wdToday ? 'today' : ''}">
      <div class="wcol-h">${cap(WD[w])}${w === wdToday ? '<span class="tag accent">hoje</span>' : ''}</div>
      ${arr.map(c => `<a class="cls tm-wcls ${c.active ? '' : 'off'}" href="#turma/${c.id}">
        <span class="cls-t num">${c.start_time}–${c.end_time}</span>
        <b>${esc(c.name)}</b>
        <span class="muted xs">${classMeta(c)}${c.active ? '' : ' · desativada'}</span>
        <span class="tm-wocc">${c.max_capacity != null ? `<b class="num${c.is_full ? ' bad' : ''}">${c.enrolled_count}/${c.max_capacity}</b> <span class="muted xs">${c.is_full ? 'lotada' : 'vagas'}</span>` : `<b class="num">${c.enrolled_count}</b> <span class="muted xs">matriculados</span>`}${c.waitlist_count ? ` · <span class="tm-wl-txt">${c.waitlist_count} esp.</span>` : ''}</span>
      </a>`).join('') || '<span class="wcol-none">Sem turma</span>'}
    </div>`;
  }).join('')}</div>`;
}

VIEWS.turmas = () => {
  if (!TM.list && !TM.listErr) {
    tmLoadList(true);
    return {
      html: `<div class="top"><div><h1>Turmas e matrículas</h1><div class="sub">Capacidade, vagas, matriculados e lista de espera</div></div></div>
        <div class="skeleton" style="height:90px"></div><div class="skeleton" style="height:120px"></div>`
    };
  }
  if (TM.listErr && !TM.list) {
    return {
      html: `<div class="top"><div><h1>Turmas e matrículas</h1></div></div>
        <div class="card empty"><b>Não foi possível carregar as turmas</b>${esc(TM.listErr)}<div style="margin-top:12px"><button class="btn ghost sm" data-act="tm-retry-list">Tentar de novo</button></div></div>`
    };
  }
  const d = TM.list, sum = d.summary, items = tmFilterItems(d.items), f = TM.f;
  const profs = [...new Map(d.items.filter(c => c.instructor_id).map(c => [c.instructor_id, c.instructor_name])).entries()];
  const statusChips = [
    ['ativas', 'Ativas'],
    ['vagas', 'Com vagas'],
    ['lotadas', 'Lotadas'],
    ['inativas', 'Inativas'],
    ['todas', 'Todas']
  ];
  return {
    html: `<div class="top"><div><h1>Turmas e matrículas</h1><div class="sub">Grade operacional, vagas disponíveis e lista de espera</div></div>
      <div class="row tm-top-acts"><a class="btn ghost sm" href="#aulas">${I('calendar', 15)} Agenda</a><button class="btn sm" data-act="class-edit">${I('plus', 15)} Nova turma</button></div></div>
    <div class="stats tm-stats">
      <div class="stat"><div class="stat-label">Turmas ativas</div><div class="stat-value">${sum.total_active}</div><div class="delta">${sum.full_classes ? `${sum.full_classes} lotada${sum.full_classes === 1 ? '' : 's'}` : 'nenhuma lotada'}</div></div>
      <div class="stat"><div class="stat-label">Matrículas ativas</div><div class="stat-value">${sum.total_enrolled}</div><div class="delta">vínculos em turmas ativas</div></div>
      <div class="stat"><div class="stat-label">Vagas livres</div><div class="stat-value">${sum.spots_available}</div><div class="delta">em turmas com capacidade</div></div>
      <div class="stat"><div class="stat-label">Lista de espera</div><div class="stat-value"${sum.total_waitlist ? ' style="color:var(--warn)"' : ''}>${sum.total_waitlist}</div><div class="delta">${sum.total_waitlist ? 'aguardando vaga' : 'fila vazia'}</div></div>
    </div>
    <div class="tm-bar-tools">
      <div class="chips">${statusChips.map(([k, l]) => `<button type="button" class="chip ${f.status === k ? 'on' : ''}" data-act="tm-status" data-id="${k}">${l}</button>`).join('')}</div>
      <div class="seg tm-view-seg" role="group" aria-label="Modo de exibição">
        <button type="button" class="${f.view === 'lista' ? 'on' : ''}" data-act="tm-view" data-id="lista">Lista</button>
        <button type="button" class="${f.view === 'grade' ? 'on' : ''}" data-act="tm-view" data-id="grade">Grade</button>
      </div>
    </div>
    <div class="tm-filters">
      <label class="search grow">${I('search', 15)}<input class="input" id="tm-q" type="search" placeholder="Buscar turma, dia ou professor…" value="${esc(f.q)}" aria-label="Buscar turma"></label>
      <select class="input" id="tm-mod" aria-label="Filtrar por modalidade">
        <option value="">Todas modalidades</option>
        ${Object.entries(MOD).map(([k, l]) => `<option value="${k}" ${f.mod === k ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      ${profs.length ? `<select class="input" id="tm-prof" aria-label="Filtrar por professor">
        <option value="">Todos professores</option>
        ${profs.map(([id, n]) => `<option value="${esc(id)}" ${f.prof === id ? 'selected' : ''}>${esc(n || '—')}</option>`).join('')}
      </select>` : ''}
    </div>
    ${!d.items.length
      ? `<div class="card empty"><b>Nenhuma turma cadastrada</b>Cadastre as turmas da academia com dia, horário, duração, modalidade, professor e capacidade máxima.<div style="margin-top:12px"><button class="btn sm" data-act="class-edit">${I('plus', 15)} Nova turma</button></div></div>`
      : !items.length
        ? `<div class="card empty"><b>Nenhuma turma neste filtro</b>Ajuste a busca ou os filtros acima.</div>`
        : f.view === 'grade' ? tmWeekGrid(items) : `<div class="tm-list">${items.map(tmClassCard).join('')}</div>`}`,
    after() {
      const qi = $('#tm-q');
      if (qi) qi.oninput = () => { TM.f.q = qi.value; const pos = qi.selectionStart; render(); const n = $('#tm-q'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
      const mi = $('#tm-mod'); if (mi) mi.onchange = e => { TM.f.mod = e.target.value; render(); };
      const pi = $('#tm-prof'); if (pi) pi.onchange = e => { TM.f.prof = e.target.value; render(); };
    }
  };
};

// ---------- Detalhe da turma: #turma/<id> ----------
async function tmLoadDetail(id, force = false) {
  if (!force && TM.detail && TM.detailId === id) return;
  const seq = ++TM.seq;
  TM.detailId = id; TM.detailErr = '';
  try {
    const r = await api('GET', `/api/classes/${id}`);
    if (seq !== TM.seq || TM.detailId !== id) return;
    TM.detail = r;
  } catch (e) {
    if (seq !== TM.seq || e.status === 401) return;
    TM.detailErr = e.message;
  }
  if (route()[0] === 'turma' && route()[1] === id) render();
}

VIEWS.turma = id => {
  if (TM.detailId !== id || (!TM.detail && !TM.detailErr)) {
    tmLoadDetail(id, true);
    return {
      html: `<div class="top crumbs"><a class="back" href="#turmas">${I('left', 16)} Turmas</a></div>
        <div class="skeleton" style="height:130px"></div><div class="skeleton" style="height:180px"></div>`
    };
  }
  if (TM.detailErr && !TM.detail) {
    return {
      html: `<div class="top crumbs"><a class="back" href="#turmas">${I('left', 16)} Turmas</a></div>
        <div class="card empty"><b>Não foi possível abrir esta turma</b>${esc(TM.detailErr)}<div style="margin-top:12px"><button class="btn ghost sm" data-act="tm-retry-detail" data-id="${esc(id)}">Tentar de novo</button></div></div>`
    };
  }
  const { class: c, enrolled, waitlist, cancelled } = TM.detail;
  const d = tmDur(c);
  const canEnroll = !!c.active;
  const isTodayClass = c.weekday === pd(S.today).getDay();
  return {
    html: `<div class="top crumbs"><a class="back" href="#turmas">${I('left', 16)} Turmas</a>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn ghost sm" data-act="class-edit" data-id="${c.id}">${I('edit', 14)} Editar turma</button>
        ${c.active ? `<button class="btn ghost sm" data-act="lesson-new" data-class="${c.id}" data-date="${S.today}">${I('check', 14)} ${isTodayClass ? 'Chamada de hoje' : 'Fazer chamada'}</button>` : ''}
      </div></div>
    <section class="card tm-hero">
      <div class="tm-hero-top">
        <div class="grow">
          <div class="row" style="gap:8px;flex-wrap:wrap"><h1 class="tm-title">${esc(c.name)}</h1>${c.active ? '' : '<span class="tag">Desativada</span>'}</div>
          <div class="muted small" style="margin-top:4px">${cap(WD[c.weekday])} · <b class="num" style="color:var(--text)">${c.start_time}–${c.end_time}</b>${d ? ` (${d})` : ''} · ${MOD[c.modality]} · ${LEVEL[c.level]}</div>
          <div class="muted xs" style="margin-top:4px">Professor responsável: <b style="color:var(--text-2)">${c.instructor_name ? esc(c.instructor_name) : 'Não definido'}</b></div>
        </div>
        ${canEnroll ? `<button class="btn sm tm-enroll-cta" data-act="tm-enroll-open" data-id="${c.id}">${I('plus', 15)} ${c.is_full ? 'Adicionar à espera' : 'Matricular aluno'}</button>` : ''}
      </div>
      ${tmOccBar(c)}
      <div class="tm-kpis">
        <div><b class="num">${c.enrolled_count}</b><span>matriculado${c.enrolled_count === 1 ? '' : 's'}</span></div>
        <div><b class="num${c.is_full ? ' bad' : ''}">${c.max_capacity != null ? c.spots_left : '∞'}</b><span>${c.max_capacity != null ? `vaga${c.spots_left === 1 ? '' : 's'} livre${c.spots_left === 1 ? '' : 's'} (cap. ${c.max_capacity})` : 'sem limite de vagas'}</span></div>
        <div><b class="num${c.waitlist_count ? ' warn' : ''}">${c.waitlist_count}</b><span>na lista de espera</span></div>
      </div>
    </section>

    <div class="section-title"><h2>Alunos matriculados</h2><span class="muted xs num">${enrolled.length}${c.max_capacity != null ? ` / ${c.max_capacity}` : ''}</span></div>
    ${enrolled.length ? `<div class="list" id="tm-enrolled-list">${enrolled.map(e => `<div class="item tm-erow">
      <a class="row grow tm-stu-link" href="#aluno/${e.student_id}">
        <span class="avatar">${esc(initials(e.student_name))}</span>
        <span class="grow"><b class="small ellipsis" style="display:block">${esc(e.student_name)}${e.student_status !== 'ativo' ? ` <span class="tag warn">${STATUS[e.student_status]}</span>` : ''}</b>
          <span class="row" style="gap:6px;margin-top:3px;flex-wrap:wrap">${belt(e.student_belt, e.student_degrees)}<span class="muted xs">desde ${tmWhen(e.enrolled_at)}${e.notes ? ` · ${esc(e.notes)}` : ''}</span></span>
        </span>
      </a>
      <button type="button" class="btn ghost sm" data-act="tm-cancel" data-cid="${c.id}" data-eid="${e.id}" data-st="enrolled" data-name="${esc(e.student_name)}">Cancelar</button>
    </div>`).join('')}</div>`
      : `<div class="card empty tight">Nenhum aluno matriculado nesta turma ainda.${canEnroll ? ' Use <b>Matricular aluno</b> acima.' : ''}</div>`}

    <div class="section-title"><h2>Lista de espera</h2><span class="muted xs num">${waitlist.length}</span></div>
    ${waitlist.length ? `<div class="list" id="tm-waitlist">${waitlist.map(w => `<div class="item tm-erow">
      <span class="tm-pos num" aria-label="${w.position}º na fila">${w.position}º</span>
      <a class="row grow tm-stu-link" href="#aluno/${w.student_id}">
        <span class="grow"><b class="small ellipsis" style="display:block">${esc(w.student_name)}${w.student_status !== 'ativo' ? ` <span class="tag warn">${STATUS[w.student_status]}</span>` : ''}</b>
          <span class="row" style="gap:6px;margin-top:3px;flex-wrap:wrap">${belt(w.student_belt, w.student_degrees)}<span class="muted xs">entrou em ${tmWhen(w.enrolled_at)}${w.notes ? ` · ${esc(w.notes)}` : ''}</span></span>
        </span>
      </a>
      <div class="row" style="gap:6px;flex:none">
        ${c.active && !c.is_full && w.student_status === 'ativo' ? `<button type="button" class="btn sm" data-act="tm-promote" data-cid="${c.id}" data-eid="${w.id}" data-name="${esc(w.student_name)}">Promover</button>` : ''}
        <button type="button" class="btn ghost sm" data-act="tm-cancel" data-cid="${c.id}" data-eid="${w.id}" data-st="waitlist" data-name="${esc(w.student_name)}">Remover</button>
      </div>
    </div>`).join('')}</div>`
      : `<div class="card empty tight">${c.is_full ? 'Turma lotada e sem alunos na lista de espera.' : 'Nenhum aluno na lista de espera.'}</div>`}

    ${cancelled.length ? `<details class="tm-hist"><summary>Histórico recente de cancelamentos (${cancelled.length})</summary>
      <div class="list">${cancelled.map(x => `<div class="item tm-hrow">
        <div class="grow"><b class="small">${esc(x.student_name)}</b>
          <div class="muted xs">cancelado em ${tmWhen(x.cancelled_at)}${x.cancelled_by_name ? ` por ${esc(x.cancelled_by_name)}` : ''}</div></div>
      </div>`).join('')}</div></details>` : ''}`
  };
};

// ---------- Sheet: Matricular aluno / Lista de espera ----------
function tmOpenEnroll(classId) {
  const c = (TM.detail && TM.detail.class && TM.detail.class.id === classId) ? TM.detail.class : clsById(classId);
  if (!c) return;
  const taken = new Map();
  if (TM.detail && TM.detail.class.id === classId) {
    for (const e of TM.detail.enrolled) taken.set(e.student_id, 'enrolled');
    for (const w of TM.detail.waitlist) taken.set(w.student_id, 'waitlist');
  } else {
    for (const sid of (c.enrolled_ids || [])) taken.set(sid, 'enrolled');
  }
  const full = !!c.is_full;
  let picked = '', q = '';
  const w = sheet(`${sheetHead(full ? 'Adicionar à lista de espera' : 'Matricular aluno')}
    <p class="muted small" style="margin:0 0 12px"><b>${esc(c.name)}</b> · ${cap(WD[c.weekday])} ${c.start_time}–${c.end_time}${c.max_capacity != null ? ` · ${c.enrolled_count}/${c.max_capacity}` : ''}</p>
    ${full ? '<div class="card tight tm-warn-box"><b>Turma lotada.</b> O aluno selecionado entrará na lista de espera por ordem de chegada.</div>' : ''}
    <form id="tm-enr-form" class="stack" novalidate>
      <label class="field"><span>Buscar aluno ativo</span><input class="input" id="tm-stu-q" type="search" placeholder="Digite nome ou apelido…" autofocus></label>
      <div class="tm-pick-list" id="tm-pick-list" role="listbox" aria-label="Alunos ativos"></div>
      <label class="field"><span>Observação (opcional)</span><input class="input" name="notes" maxlength="300" placeholder="Ex.: horário fixo, transferência de turma"></label>
      <div class="err" id="tm-enr-err" role="alert"></div>
      <button class="btn block" type="submit" id="tm-enr-btn" disabled>${full ? 'Incluir na lista de espera' : 'Confirmar matrícula'}</button>
    </form>`);
  const paint = () => {
    const nq = tmNorm(q.trim());
    const list = S.students.filter(s => s.status === 'ativo' && (!nq || tmNorm(s.name).includes(nq) || tmNorm(s.nickname).includes(nq))).slice(0, 30);
    const box = $('#tm-pick-list', w);
    box.innerHTML = list.map(s => {
      const st = taken.get(s.id);
      const sel = picked === s.id;
      return `<button type="button" class="tm-pick${sel ? ' on' : ''}${st ? ' taken' : ''}" data-sid="${s.id}" ${st ? 'disabled' : ''} role="option" aria-selected="${sel}">
        <span class="avatar">${esc(initials(s.name))}</span>
        <span class="grow"><b class="small">${esc(s.name)}</b><span class="row" style="gap:6px;margin-top:2px">${belt(s.belt, s.degrees)}<span class="muted xs">${cap(s.belt)}</span></span></span>
        ${st ? `<span class="tag">${st === 'enrolled' ? 'Matriculado' : 'Na espera'}</span>` : sel ? `<span class="tag accent">Selecionado</span>` : ''}
      </button>`;
    }).join('') || '<div class="empty">Nenhum aluno ativo encontrado.</div>';
    $('#tm-enr-btn', w).disabled = !picked;
  };
  paint();
  $('#tm-stu-q', w).oninput = e => { q = e.target.value; paint(); };
  $('#tm-pick-list', w).onclick = e => {
    const b = e.target.closest('[data-sid]');
    if (!b || b.disabled) return;
    picked = b.dataset.sid;
    $('#tm-enr-err', w).textContent = '';
    paint();
  };
  $('#tm-enr-form', w).onsubmit = async e => {
    e.preventDefault();
    if (!picked) return;
    const notes = e.target.notes.value.trim();
    const errEl = $('#tm-enr-err', w); errEl.textContent = '';
    const submitBtn = $('#tm-enr-btn', w);
    const trySend = async allowWaitlist => {
      submitBtn.classList.add('loading'); submitBtn.disabled = true;
      try {
        const res = await fetch(`/api/classes/${classId}/enrollments`, {
          method: 'POST', credentials: 'same-origin',
          headers: { 'content-type': 'application/json', 'x-tatame': '1' },
          body: JSON.stringify({ student_id: picked, allow_waitlist: allowWaitlist, notes: notes || undefined })
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 409 && data.code === 'class_full' && !allowWaitlist) {
          submitBtn.classList.remove('loading'); submitBtn.disabled = false;
          if (await confirmBox('Turma lotou agora', 'Todas as vagas foram preenchidas. Deseja incluir este aluno na lista de espera?', 'Incluir na fila', false)) {
            return trySend(true);
          }
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Não foi possível concluir a matrícula.');
        TM.detail = data; TM.detailId = classId; TM.list = null; detail = null;
        closeSheet();
        toast(data.enrollment && data.enrollment.status === 'waitlist' ? 'Aluno incluído na lista de espera.' : 'Matrícula confirmada.', 'success');
        await refresh(); render();
      } catch (err) {
        errEl.textContent = err.message;
      } finally {
        if (submitBtn.isConnected) { submitBtn.classList.remove('loading'); submitBtn.disabled = !picked; }
      }
    };
    await trySend(full);
  };
}

// ---------- Sheet: Cancelar matrícula / remover da fila ----------
function tmOpenCancel(classId, eid, status, studentName) {
  const isWl = status === 'waitlist';
  const hasQueue = !isWl && TM.detail && TM.detail.class.id === classId && TM.detail.waitlist.length > 0;
  const firstQueue = hasQueue ? TM.detail.waitlist[0] : null;
  const w = sheet(`${sheetHead(isWl ? 'Remover da lista de espera' : 'Cancelar matrícula')}
    <p class="muted small" style="margin:0 0 14px">${isWl ? `Remover <b>${esc(studentName)}</b> da lista de espera desta turma?` : `Cancelar a matrícula de <b>${esc(studentName)}</b>? O histórico de presenças anteriores permanece intacto.`}</p>
    <form id="tm-can-form" class="stack" novalidate>
      ${firstQueue ? `<label class="field row" style="gap:8px"><input type="checkbox" name="promote" checked> <span style="margin:0">Promover automaticamente <b>${esc(firstQueue.student_name)}</b> (1º da fila) para a vaga</span></label>` : ''}
      <div class="row" style="gap:8px;margin-top:6px">
        <button type="button" class="btn ghost grow" data-act="close-sheet">Voltar</button>
        <button type="submit" class="btn danger grow">${isWl ? 'Remover da fila' : 'Cancelar matrícula'}</button>
      </div>
    </form>`);
  $('#tm-can-form', w).onsubmit = async e => {
    e.preventDefault();
    const promote_waitlist = !!(e.target.promote && e.target.promote.checked);
    const r = await busy(e.target.querySelector('button[type=submit]'), () => api('POST', `/api/classes/${classId}/enrollments/${eid}/cancel`, { promote_waitlist }));
    if (!r) return;
    TM.detail = r; TM.detailId = classId; TM.list = null; detail = null;
    closeSheet();
    toast(r.promoted ? `Matrícula cancelada e ${r.promoted.student_name} promovido(a) da fila.` : (isWl ? 'Removido da lista de espera.' : 'Matrícula cancelada.'), 'success');
    await refresh(); render();
  };
}

// ---------- Seção "Turmas" na ficha do aluno ----------
function tmStudentSection(s, enrollments = []) {
  const activeClasses = S.classes.filter(c => c.active);
  const canQuickEnroll = s.status === 'ativo' && activeClasses.length > 0;
  return `<div class="card tight row between">
      <div><b class="small">Turmas e matrículas</b><div class="muted xs">Vínculos ativos do aluno nas turmas da academia</div></div>
      ${canQuickEnroll ? `<button type="button" class="btn sm" data-act="tm-stu-enroll" data-sid="${s.id}">${I('plus', 14)} Matricular em turma</button>` : ''}
    </div>
    ${enrollments.length ? `<div class="list">${enrollments.map(e => `<div class="item tm-erow">
      <a class="grow tm-stu-link" href="#turma/${e.class_id}">
        <b class="small">${esc(e.class_name)}</b>
        <div class="muted xs">${cap(WD[e.weekday])} · ${e.start_time}–${e.end_time} · ${MOD[e.modality]}${e.instructor_name ? ` · ${esc(e.instructor_name)}` : ''}</div>
      </a>
      <span class="tag ${e.status === 'enrolled' ? 'good' : 'warn'}">${e.status === 'enrolled' ? 'Matriculado' : 'Lista de espera'}</span>
      <button type="button" class="btn ghost sm" data-act="tm-cancel" data-cid="${e.class_id}" data-eid="${e.id}" data-st="${e.status}" data-name="${esc(s.name)}">Cancelar</button>
    </div>`).join('')}</div>`
      : `<div class="card empty tight">${s.status === 'ativo' ? 'Este aluno ainda não está matriculado em nenhuma turma fixa.' : 'Aluno inativo/trancado não possui matrículas ativas.'}</div>`}`;
}

function tmOpenStudentEnroll(studentId) {
  const s = stuById(studentId); if (!s) return;
  const active = S.classes.filter(c => c.active).sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
  const w = sheet(`${sheetHead('Matricular em turma')}
    <p class="muted small" style="margin:0 0 12px">Aluno: <b>${esc(s.name)}</b></p>
    <form id="tm-se-form" class="stack" novalidate>
      <label class="field"><span>Turma</span><select class="input" name="class_id" required>
        ${active.map(c => `<option value="${c.id}">${cap(WD[c.weekday])} ${c.start_time}–${c.end_time} · ${esc(c.name)}${c.is_full ? ' (Lotada — fila de espera)' : c.max_capacity != null ? ` (${c.spots_left} vagas)` : ''}</option>`).join('')}
      </select></label>
      <label class="field"><span>Observação (opcional)</span><input class="input" name="notes" maxlength="300" placeholder="Ex.: turma principal"></label>
      <div class="err" id="tm-se-err" role="alert"></div>
      <button class="btn block" type="submit">Confirmar</button>
    </form>`);
  $('#tm-se-form', w).onsubmit = async e => {
    e.preventDefault();
    const cid = e.target.class_id.value, cls = clsById(cid), notes = e.target.notes.value.trim();
    const errEl = $('#tm-se-err', w); errEl.textContent = '';
    const r = await busy(e.target.querySelector('button[type=submit]'), () => api('POST', `/api/classes/${cid}/enrollments`, { student_id: studentId, allow_waitlist: !!(cls && cls.is_full), notes: notes || undefined }));
    if (!r) return;
    TM.list = null; detail = null;
    closeSheet();
    toast(r.enrollment && r.enrollment.status === 'waitlist' ? 'Aluno incluído na lista de espera.' : 'Matrícula confirmada.', 'success');
    await refresh(); render();
  };
}

// ---------- Ações delegadas (ACT de app.js) ----------
Object.assign(ACT, {
  'tm-retry-list': () => { TM.list = null; TM.listErr = ''; render(); },
  'tm-retry-detail': el => { TM.detail = null; TM.detailErr = ''; tmLoadDetail(el.dataset.id, true); render(); },
  'tm-status': el => { TM.f.status = el.dataset.id; render(); },
  'tm-view': el => { TM.f.view = el.dataset.id; render(); },
  'tm-enroll-open': el => tmOpenEnroll(el.dataset.id),
  'tm-stu-enroll': el => tmOpenStudentEnroll(el.dataset.sid),
  'tm-cancel': el => tmOpenCancel(el.dataset.cid, el.dataset.eid, el.dataset.st, el.dataset.name),
  'tm-promote': async el => {
    const cid = el.dataset.cid, eid = el.dataset.eid, name = el.dataset.name;
    if (!(await confirmBox('Promover para vaga?', `Confirmar a matrícula de ${name} nesta turma?`, 'Promover', false))) return;
    const r = await busy(el, () => api('POST', `/api/classes/${cid}/enrollments/${eid}/promote`), `${name} matriculado(a) na turma.`);
    if (!r) return;
    TM.detail = r; TM.detailId = cid; TM.list = null; detail = null;
    await refresh(); render();
  }
});
