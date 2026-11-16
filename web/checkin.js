/* TATAME — Check-in (recepção / tatame).
   Carregado depois de app.js e usa o mesmo escopo (S, api, toast, belt, canUndo, nowMin...).
   Não cria regra nova: lê as aulas do dia em GET /api/agenda e grava a presença pela chamada existente
   (POST /api/lessons para a primeira presença de uma aula prevista, PUT /api/lessons/:id para as seguintes).
   Quem pode registrar, aula cancelada, conflito de professor e aula futura continuam sendo decididos pelo servidor. */
'use strict';

const CK = {
  data: null, loading: false, error: '', loadedAt: 0,
  sel: '',                 // chave da aula escolhida (id da aula gravada ou turma|data da aula prevista)
  lesson: null,            // aula gravada escolhida (GET /api/lessons/:id), com student_ids
  lessonErr: '',
  q: '', hi: 0,
  busy: '',                // id do aluno sendo registrado
  flash: null,             // { kind: 'ok' | 'dup' | 'err', sid, name, msg, undo }
  recent: [],              // ids registrados nesta tela (mostrados primeiro em "Presentes")
  anim: ''                 // último registrado: o chip dele entra com animação uma vez
};
const ckKey = it => it.id || `${it.class_id}|${it.date}`;
const ckItems = () => CK.data ? CK.data.items.filter(it => it.date === S.today) : [];
const ckItem = () => ckItems().find(it => ckKey(it) === CK.sel) || null;
const ckNorm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ckPresent = () => new Set(CK.lesson ? CK.lesson.student_ids : []);
const ckCount = it => it.kind === 'lesson' ? (CK.lesson && CK.lesson.id === it.id ? CK.lesson.student_ids.length : it.attendees || 0) : 0;
// Mesma regra exibida no editor de chamada: alterar a chamada de outra pessoa é só do administrador (o servidor confere de novo).
const ckCanEdit = () => !CK.lesson || canUndo(CK.lesson.created_by, CK.lesson.created_at);

function ckState(it) {
  if (it.status === 'cancelled') return { k: 'cancelled', t: it.cancel_kind === 'holiday' ? 'Feriado' : 'Cancelada' };
  const now = nowMin(), s = hm(it.start_time), e = hm(it.end_time);
  if (now < s) return { k: 'next', t: `Começa em ${dur(s - now)}` };
  if (now < e) return { k: 'live', t: 'Em andamento' };
  return { k: 'past', t: `Encerrada às ${it.end_time}` };
}
// Aula sugerida ao abrir: a que está acontecendo; senão a próxima; senão a última que terminou.
function ckAutoPick(items) {
  const open = items.filter(it => it.status !== 'cancelled').map(it => ({ it, k: ckState(it).k }));
  const p = open.find(x => x.k === 'live') || open.find(x => x.k === 'next') || open.filter(x => x.k === 'past').pop() || (items[0] && { it: items[0] });
  return p ? ckKey(p.it) : '';
}

async function ckLoad(keepSel) {
  CK.loading = true; CK.error = ''; ckPaint();
  try {
    CK.data = await api('GET', `/api/agenda?from=${S.today}&to=${S.today}`);
    CK.loadedAt = Date.now();
  } catch (e) { if (e.status === 401) return; CK.error = e.message; }
  CK.loading = false;
  const items = ckItems();
  if (!keepSel || !items.some(it => ckKey(it) === CK.sel)) CK.sel = ckAutoPick(items);
  await ckLoadLesson();
}
async function ckLoadLesson() {
  const it = ckItem();
  CK.lesson = null; CK.lessonErr = '';
  if (it && it.kind === 'lesson') {
    ckPaint();
    try { CK.lesson = await api('GET', '/api/lessons/' + it.id); } catch (e) { if (e.status === 401) return; CK.lessonErr = e.message; }
  }
  ckPaint();
}

// ---------- gravação ----------
const ckBody = (L, ids) => ({ class_id: L.class_id, date: L.date, start_time: L.start_time, end_time: L.end_time, modality: L.modality, title: L.title || '', notes: L.notes || '',
  roll_called: ids.length ? true : false, student_ids: ids, technique_ids: L.technique_ids || [] });

async function ckCheckIn(sid) {
  const it = ckItem(), s = stuById(sid);
  if (!it || !s || CK.busy) return;
  if (it.status === 'cancelled') return ckFlash({ kind: 'err', sid, name: s.name, msg: 'Esta aula está cancelada. Restaure a aula na Agenda antes de registrar presença.' });
  CK.busy = sid; ckPaintResults();
  try {
    let L;
    if (it.kind === 'lesson') L = await ckAddTo(it.id, sid);
    else {
      try {
        L = await api('POST', '/api/lessons', ckBody({ class_id: it.class_id, date: S.today, start_time: it.start_time, end_time: it.end_time, modality: it.modality }, [sid]));
      } catch (e) {
        // Outra pessoa abriu a chamada desta turma agora há pouco: recarrega e acrescenta nela.
        if (e.status !== 409 || !/chamada desta turma/.test(e.message)) throw e;
        await ckLoad(false);
        const again = ckItems().find(x => x.kind === 'lesson' && x.class_id === it.class_id);
        if (!again) throw e;
        CK.sel = ckKey(again);
        L = await ckAddTo(again.id, sid);
      }
    }
    if (L === 'dup') { ckFlash({ kind: 'dup', sid, name: s.name }); return; }
    ckApply(L);
    CK.recent = [sid, ...CK.recent.filter(x => x !== sid)]; CK.anim = sid;
    CK.q = ''; CK.hi = 0;
    ckFlash({ kind: 'ok', sid, name: s.name, undo: true });
    refresh().catch(() => {});                       // painel, contadores e médias se atualizam em segundo plano
  } catch (e) {
    if (e.status === 401) return;
    ckFlash({ kind: 'err', sid, name: s.name, msg: e.message });
  } finally { CK.busy = ''; const q = $('#ck-q'); if (q && q.value !== CK.q) q.value = CK.q; ckPaint(); ckFocus(); }
}
// Lê a chamada atual no servidor (nunca a cópia da tela) e acrescenta o aluno: duas pessoas fazendo check-in ao mesmo tempo não se apagam.
async function ckAddTo(lessonId, sid) {
  const cur = await api('GET', '/api/lessons/' + lessonId);
  if (cur.student_ids.includes(sid)) { ckApply(cur); return 'dup'; }
  return api('PUT', '/api/lessons/' + lessonId, ckBody(cur, [...cur.student_ids, sid]));
}
async function ckUndo(sid) {
  const s = stuById(sid);
  if (!CK.lesson || CK.busy) return;
  CK.busy = sid; ckPaint();
  try {
    const cur = await api('GET', '/api/lessons/' + CK.lesson.id);
    const L = await api('PUT', '/api/lessons/' + cur.id, ckBody(cur, cur.student_ids.filter(x => x !== sid)));
    ckApply(L);
    CK.recent = CK.recent.filter(x => x !== sid);
    CK.flash = null; toast(`Presença de ${s ? s.name : 'aluno'} desfeita.`, 'success');
    refresh().catch(() => {});
  } catch (e) { if (e.status !== 401) ckFlash({ kind: 'err', sid, name: s ? s.name : '', msg: e.message }); }
  finally { CK.busy = ''; ckPaint(); ckFocus(); }
}
// Atualiza a tela com a aula devolvida pelo servidor (a aula prevista vira aula gravada com o id novo).
function ckApply(L) {
  CK.lesson = L;
  if (!CK.data) return;
  const items = CK.data.items;
  const i = items.findIndex(x => x.id === L.id || (!x.id && x.class_id && x.class_id === L.class_id && x.date === L.date));
  const base = i >= 0 ? items[i] : {};
  const next = { ...base, kind: 'lesson', id: L.id, class_id: L.class_id, date: L.date, start_time: L.start_time, end_time: L.end_time, attendees: L.student_ids.length, roll_called: L.roll_called, created_by: L.created_by };
  if (i >= 0) items[i] = next; else items.push(next);
  CK.sel = L.id;
}
function ckFlash(f) { CK.flash = { ...f, at: Date.now() }; ckPaint(); }

// ---------- desenho ----------
VIEWS.checkin = () => ({
  html: `<div class="top ck-top"><div><h1>Check-in</h1><div class="sub"><span class="ck-live-dot" aria-hidden="true"></span><span id="ck-now"></span></div></div>
      <a class="btn ghost sm" href="#aulas">${I('calendar', 15)} Agenda</a></div>
    <div class="ck-grid">
      <section class="ck-col-classes" aria-labelledby="ck-h-classes">
        <div class="ck-label" id="ck-h-classes">Aulas de hoje</div>
        <div id="ck-classes" class="ck-classes" role="listbox" aria-label="Aulas de hoje"></div>
      </section>
      <section class="ck-col-main" aria-labelledby="ck-h-search">
        <div class="ck-panel">
          <div id="ck-head" class="ck-head"></div>
          <div id="ck-flash" aria-live="polite"></div>
          <label class="ck-search" for="ck-q"><span class="ck-search-ico">${I('search', 20)}</span>
            <input id="ck-q" type="search" autocomplete="off" spellcheck="false" placeholder="Buscar por nome ou apelido" aria-describedby="ck-h-search" aria-controls="ck-results">
            <kbd class="ck-kbd" aria-hidden="true">/</kbd></label>
          <div class="ck-label ck-label-row" id="ck-h-search"></div>
          <div id="ck-results" class="ck-results" role="list"></div>
        </div>
        <div class="ck-panel ck-present-panel">
          <div class="ck-label ck-label-row" id="ck-present-h"></div>
          <div id="ck-present" class="ck-present"></div>
        </div>
      </section>
    </div>`,
  after: () => {
    const q = $('#ck-q');
    q.value = CK.q;
    q.oninput = () => { CK.q = q.value; CK.hi = 0; if (CK.flash && CK.flash.kind !== 'err') CK.flash = null; ckPaintFlash(); ckPaintResults(); };
    q.onkeydown = e => {
      const rows = ckResults().list;
      if (e.key === 'ArrowDown') { e.preventDefault(); CK.hi = Math.min(rows.length - 1, CK.hi + 1); ckPaintResults(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); CK.hi = Math.max(0, CK.hi - 1); ckPaintResults(); }
      else if (e.key === 'Enter') { e.preventDefault(); const s = rows[CK.hi]; if (s) ckCheckIn(s.id); }
      else if (e.key === 'Escape') { CK.q = ''; q.value = ''; CK.hi = 0; ckPaintResults(); }
    };
    ckPaint();
    if (!CK.data || Date.now() - CK.loadedAt > 60000) ckLoad(true); else ckLoadLesson();
    if (matchMedia('(min-width: 900px)').matches) setTimeout(() => q.focus(), 30);
  }
});
const ckOn = () => route()[0] === 'checkin' && $('#ck-classes');
function ckFocus() { const q = $('#ck-q'); if (q && matchMedia('(min-width: 900px)').matches) q.focus(); }
function ckPaint() { if (!ckOn()) return; ckPaintNow(); ckPaintClasses(); ckPaintHead(); ckPaintFlash(); ckPaintResults(); ckPaintPresent(); }
function ckPaintNow() {
  const el = $('#ck-now'); if (!el) return;
  const p = Object.fromEntries(TZ_FMT.formatToParts(new Date()).map(x => [x.type, x.value]));
  el.textContent = `${cap(WD[pd(S.today).getDay()])}, ${ld(S.today)} · ${p.hour}:${p.minute}`;
}

function ckPaintClasses() {
  const box = $('#ck-classes'); if (!box) return;
  if (CK.loading && !CK.data) { box.innerHTML = '<div class="skeleton ck-sk"></div><div class="skeleton ck-sk"></div>'; return; }
  if (CK.error && !CK.data) { box.innerHTML = `<div class="ck-msg bad">${I('alert', 18)}<div><b>Não foi possível carregar as aulas</b><span>${esc(CK.error)}</span></div><button class="btn ghost sm" data-act="ck-reload">Tentar de novo</button></div>`; return; }
  const items = ckItems();
  if (!items.length) { box.innerHTML = `<div class="ck-msg">${I('calendar', 18)}<div><b>Nenhuma aula hoje</b><span>A grade não tem horário para hoje. Crie uma aula na Agenda para registrar presença.</span></div><a class="btn ghost sm" href="#aulas">Abrir Agenda</a></div>`; return; }
  box.innerHTML = items.map(it => {
    const st = ckState(it), on = ckKey(it) === CK.sel, n = ckCount(it);
    const meta = [MOD[it.modality], it.instructor_name && esc(it.instructor_name)].filter(Boolean).join(' · ');
    return `<button class="ck-class ${on ? 'on' : ''} s-${st.k}" data-act="ck-pick" data-key="${esc(ckKey(it))}" role="option" aria-selected="${on}">
      <span class="ck-time"><b>${it.start_time}</b><span>${it.end_time}</span></span>
      <span class="ck-cinfo"><b class="ellipsis">${esc(it.name)}</b><span class="ck-cmeta ellipsis">${meta}</span>
        <span class="ck-status s-${st.k}" data-ck-clock="${esc(ckKey(it))}">${st.t}</span></span>
      <span class="ck-ccount" aria-label="${n} presente${n === 1 ? '' : 's'}"><b class="num">${n}</b><span>${n === 1 ? 'presente' : 'presentes'}</span></span></button>`;
  }).join('');
  // Celular: a faixa de aulas rola até a escolhida (sem mexer na rolagem da página).
  const on = box.querySelector('.ck-class.on');
  if (on && box.scrollWidth > box.clientWidth) box.scrollLeft = Math.max(0, on.offsetLeft - box.offsetLeft - 16);
}

function ckPaintHead() {
  const el = $('#ck-head'); if (!el) return;
  const it = ckItem();
  if (!it) { el.innerHTML = ''; return; }
  const st = ckState(it);
  let note = '';
  if (it.status === 'cancelled') note = `<div class="ck-note bad">${I('alert', 15)} ${it.cancel_kind === 'holiday' ? 'Feriado' : 'Aula cancelada'}${it.cancel_reason ? `: ${esc(it.cancel_reason)}` : ''}. Restaure a aula na Agenda para registrar presença.</div>`;
  else if (CK.lessonErr) note = `<div class="ck-note bad">${I('alert', 15)} ${esc(CK.lessonErr)}</div>`;
  else if (CK.lesson && !ckCanEdit()) note = `<div class="ck-note warn">${I('alert', 15)} Esta chamada foi aberta por outra pessoa da equipe. Só o administrador ou quem a abriu registra presença nela.</div>`;
  else if (it.kind === 'planned') note = `<div class="ck-note">${I('bolt', 15)} A chamada desta aula é aberta no primeiro check-in.</div>`;
  el.innerHTML = `<div class="ck-head-main"><span class="ck-head-time num">${it.start_time}–${it.end_time}</span><h2 class="ellipsis">${esc(it.name)}</h2>
      <span class="ck-status s-${st.k}">${st.t}</span></div>${note}`;
}

function ckPaintFlash() {
  const el = $('#ck-flash'); if (!el) return;
  const f = CK.flash;
  if (!f) { el.innerHTML = ''; return; }
  const it = ckItem(), n = it ? ckCount(it) : 0;
  const s = stuById(f.sid);
  // Anima só quando o aviso é novo (redesenhar ao digitar não pode piscar).
  const still = el.dataset.at === String(f.at) ? ' still' : '';
  el.dataset.at = f.at;
  if (f.kind === 'ok') el.innerHTML = `<div class="ck-flash ok${still}" role="status"><span class="ck-flash-ico">${I('check', 22)}</span>
      <div class="grow"><b>${esc(f.name)}</b><span>Presença registrada${it ? ` em ${esc(it.name)} · ${it.start_time}` : ''} · ${n} presente${n === 1 ? '' : 's'}</span></div>
      ${f.undo && ckCanEdit() ? `<button class="btn ghost sm" data-act="ck-undo" data-id="${f.sid}">${I('undo', 14)} Desfazer</button>` : ''}
      <button class="icon-btn" data-act="ck-flash-x" aria-label="Fechar aviso">${I('x', 16)}</button></div>`;
  else if (f.kind === 'dup') el.innerHTML = `<div class="ck-flash dup${still}" role="status"><span class="ck-flash-ico">${I('check', 22)}</span>
      <div class="grow"><b>${esc(f.name)} já está presente</b><span>A presença nesta aula já tinha sido registrada. Nada foi alterado.</span></div>
      <button class="icon-btn" data-act="ck-flash-x" aria-label="Fechar aviso">${I('x', 16)}</button></div>`;
  else el.innerHTML = `<div class="ck-flash err${still}" role="alert"><span class="ck-flash-ico">${I('alert', 22)}</span>
      <div class="grow"><b>Presença não registrada${f.name ? `: ${esc(f.name)}` : ''}</b><span>${esc(f.msg)}</span></div>
      ${s && ckItem() && ckItem().status !== 'cancelled' ? `<button class="btn ghost sm" data-act="ck-retry" data-id="${f.sid}">Tentar de novo</button>` : ''}
      <button class="icon-btn" data-act="ck-flash-x" aria-label="Fechar aviso">${I('x', 16)}</button></div>`;
}

// Busca entre os alunos ativos (como a chamada). Sem texto: quem costuma vir nesta turma (dado do servidor) e, depois, os mais frequentes.
function ckResults() {
  const q = ckNorm(CK.q.trim()), active = S.students.filter(s => s.status === 'ativo'), it = ckItem();
  if (q) {
    const words = q.split(/\s+/);
    const hit = s => { const hay = ckNorm(s.name) + ' ' + ckNorm(s.nickname); return words.every(w => hay.includes(w)); };
    const score = s => { const n = ckNorm(s.name), k = ckNorm(s.nickname); return n.startsWith(q) || k.startsWith(q) ? 0 : n.split(/\s+/).some(w => w.startsWith(words[0])) ? 1 : 2; };
    const list = active.filter(hit).sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name, 'pt-BR'));
    return { mode: 'search', list: list.slice(0, 20), total: list.length };
  }
  const reg = (it && it.class_id && CK.data && CK.data.regulars[it.class_id]) || [];
  const regSet = new Set(reg);
  const regs = reg.map(stuById).filter(s => s && s.status === 'ativo');
  const rest = active.filter(s => !regSet.has(s.id)).sort((a, b) => (b.metrics.weekly_avg - a.metrics.weekly_avg) || a.name.localeCompare(b.name, 'pt-BR'));
  // Quem já fez check-in nesta aula vai para o fim: no balcão interessa quem ainda falta.
  const present = ckPresent();
  const list = [...regs, ...rest].map((s, i) => [s, i]).sort((a, b) => (present.has(a[0].id) - present.has(b[0].id)) || a[1] - b[1]).map(x => x[0]);
  return { mode: 'suggest', list: list.slice(0, 12), regulars: regs.length, total: active.length };
}

function ckRow(s, i, present, can) {
  const m = s.metrics, busyMe = CK.busy === s.id, hi = i === CK.hi && CK.q;
  const last = m.last_attendance ? `Treinou ${ago(m.last_attendance)}` : 'Ainda sem presenças';
  const action = present
    ? `<span class="ck-done">${I('check', 15)} Presente</span>`
    : `<span class="btn sm ck-go ${busyMe ? 'loading' : ''}">${busyMe ? '' : I('check', 15)}<span>Registrar</span></span>`;
  return `<button class="ck-row ${present ? 'is-present' : ''} ${hi ? 'hi' : ''}" role="listitem" data-act="ck-in" data-id="${s.id}" ${!can || CK.busy ? 'disabled' : ''}
      aria-label="${esc(s.name)}${present ? ', já presente' : ', registrar presença'}">
    <span class="avatar ck-av" data-b="${s.belt}">${esc(initials(s.name))}</span>
    <span class="ck-rinfo"><b class="ellipsis">${esc(s.name)}${s.nickname ? ` <span class="muted">“${esc(s.nickname)}”</span>` : ''}</b>
      <span class="ck-rmeta">${belt(s.belt, s.degrees)}<span class="ellipsis">${last} · ${n1(m.weekly_avg)}/sem</span></span></span>
    ${action}</button>`;
}

function ckPaintResults() {
  const box = $('#ck-results'), h = $('#ck-h-search'); if (!box) return;
  const it = ckItem();
  const r = ckResults(), present = ckPresent();
  const can = !!it && it.status !== 'cancelled' && !CK.lessonErr && ckCanEdit() && !(it.kind === 'lesson' && !CK.lesson);
  if (CK.hi >= r.list.length) CK.hi = Math.max(0, r.list.length - 1);
  h.innerHTML = r.mode === 'search'
    ? `<span>${r.total ? `${r.total} aluno${r.total === 1 ? '' : 's'} encontrado${r.total === 1 ? '' : 's'}` : 'Nenhum aluno encontrado'}</span>${r.total > r.list.length ? `<span class="muted">mostrando ${r.list.length}</span>` : ''}`
    : `<span>${r.regulars ? 'Costumam vir nesta turma' : 'Alunos ativos mais frequentes'}</span><span class="muted">${r.total} ativo${r.total === 1 ? '' : 's'}</span>`;
  if (!S.students.some(s => s.status === 'ativo')) { box.innerHTML = `<div class="ck-empty">${I('users', 22)}<b>Nenhum aluno ativo</b><span>Cadastre alunos em Alunos para fazer check-in.</span></div>`; return; }
  if (!r.list.length) { box.innerHTML = `<div class="ck-empty">${I('search', 22)}<b>Ninguém com “${esc(CK.q.trim())}”</b><span>Confira a grafia ou busque pelo apelido. Só alunos ativos aparecem aqui.</span></div>`; return; }
  box.innerHTML = r.list.map((s, i) => ckRow(s, i, present.has(s.id), can)).join('');
  const hiEl = box.querySelector('.ck-row.hi'); if (hiEl) hiEl.scrollIntoView({ block: 'nearest' });
}

function ckPaintPresent() {
  const box = $('#ck-present'), h = $('#ck-present-h'); if (!box) return;
  const it = ckItem();
  const ids = CK.lesson ? CK.lesson.student_ids : [];
  h.innerHTML = `<span>Presentes nesta aula</span><span class="tag ${ids.length ? 'good' : ''} num">${ids.length}</span>`;
  if (!it) { box.innerHTML = ''; return; }
  if (it.kind === 'lesson' && !CK.lesson && !CK.lessonErr) { box.innerHTML = '<div class="skeleton" style="height:44px"></div>'; return; }
  if (!ids.length) { box.innerHTML = `<div class="ck-empty sm"><span>Ninguém registrado ainda. Os check-ins aparecem aqui.</span></div>`; return; }
  const order = [...CK.recent.filter(x => ids.includes(x)), ...ids.filter(x => !CK.recent.includes(x)).sort((a, b) => ((stuById(a) || {}).name || '').localeCompare((stuById(b) || {}).name || '', 'pt-BR'))];
  box.innerHTML = order.map(id => {
    const s = stuById(id);
    const name = s ? s.name : 'Aluno';
    return `<span class="ck-chip ${CK.recent.includes(id) ? 'new' : ''} ${CK.anim === id ? 'pop' : ''}">${s ? belt(s.belt, s.degrees) : ''}<span class="ellipsis">${esc(name)}</span></span>`;
  }).join('');
  CK.anim = '';
}

// ---------- ações ----------
Object.assign(ACT, {
  'ck-pick': async el => { if (CK.sel === el.dataset.key) return; CK.sel = el.dataset.key; CK.flash = null; CK.recent = []; CK.hi = 0; await ckLoadLesson(); ckFocus(); },
  'ck-in': el => { const sid = el.dataset.id; if (ckPresent().has(sid)) { const s = stuById(sid); return ckFlash({ kind: 'dup', sid, name: s ? s.name : '' }); } ckCheckIn(sid); },
  'ck-retry': el => ckCheckIn(el.dataset.id),
  'ck-undo': el => ckUndo(el.dataset.id),
  'ck-flash-x': () => { CK.flash = null; ckPaintFlash(); ckFocus(); },
  'ck-reload': () => ckLoad(true)
});
// "/" leva para a busca (como em outros sistemas de balcão), sem atrapalhar quem digita em outro campo.
document.addEventListener('keydown', e => {
  if (e.key !== '/' || !ckOn() || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) return;
  e.preventDefault(); $('#ck-q').focus();
});
// Relógio e estado das aulas a cada 30 s, sem redesenhar a busca.
setInterval(() => {
  if (!S.loaded || !ckOn()) return;
  ckPaintNow();
  for (const el of $$('[data-ck-clock]')) { const it = ckItems().find(x => ckKey(x) === el.dataset.ckClock); if (it) { const st = ckState(it); el.textContent = st.t; el.className = `ck-status s-${st.k}`; } }
}, 30000);
