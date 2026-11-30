// Experiência do Professor — Parte 1: Operação de Aula.
//  - Painel do professor: "Minhas aulas hoje" (turmas em que ele é o instrutor), com status da chamada, check-ins aguardando e "Abrir chamada".
//  - Modo Aula (#aula/<turma>[/<data>]): a chamada unificada da turma, separando check-in aguardando confirmação, presença oficial e sem presença.
// Regras: check-in NÃO é presença; a presença oficial nasce só da confirmação (POST /api/checkin/requests/:id/confirm) ou da marcação manual
// (a chamada da aula, /api/lessons). Nada aqui cria rota nova: as permissões, a auditoria e a regra "quem abriu a chamada decide" são as do servidor.
// Financeiro, Inteligência e Gestão de Convites não aparecem para o professor.

const MA = { key: null, loading: false, data: null, err: null, busy: false };
// Sair do Modo Aula descarta o estado: voltar à aula sempre recarrega (check-ins novos, decisões de outra pessoa da equipe).
window.addEventListener('hashchange', () => { if (route()[0] !== 'aula') { MA.key = null; MA.data = null; } });
const maToday = () => S.today;
const maHHMM = t => String(t || '').slice(0, 5);
const maCalled = l => !!l && (l.roll_called === 1 || l.n > 0);

// Ponto de extensão do cabeçalho da aula (o "Diário da Aula" entra aqui depois): window.TatameModoAula.registerHeaderAction(ctx => html).
window.TatameModoAula = window.TatameModoAula || { actions: [], registerHeaderAction(fn) { if (typeof fn === 'function') { this.actions.push(fn); if (route()[0] === 'aula') render(); } } };

// ---------------- Painel do professor ----------------
function maProfPanel() {
  const todays = todaysSorted(), mine = todays.filter(c => c.instructor_id === S.me.id), others = todays.filter(c => c.instructor_id !== S.me.id);
  const row = c => {
    const done = maCalled(c.lesson);
    return `<tr data-ma-class="${c.id}">
      <td class="ma-when"><b class="num">${maHHMM(c.start_time)}</b><span class="muted xs">até ${maHHMM(c.end_time)}</span></td>
      <td class="ma-what"><b class="ellipsis">${esc(c.name)}</b><span class="muted xs ellipsis">${classMeta(c)}</span></td>
      <td class="ma-st"><span class="tk-badge ${done ? 'used' : 'pending'}">${done ? `Chamada concluída · ${c.lesson.n}` : 'Chamada pendente'}</span>
        <span class="tk-badge accent" data-ma-pend="${c.id}" hidden></span></td>
      <td class="ma-go"><a class="tk-btn ${done ? 'secondary' : 'primary'} sm" href="#aula/${c.id}">${done ? 'Ver chamada' : 'Abrir chamada'}</a></td></tr>`;
  };
  const table = list => `<div class="tk-table-wrap ma-today"><table class="tk-table"><tbody>${list.map(row).join('')}</tbody></table></div>`;
  return `<section class="cc ma-home" aria-label="Minhas aulas hoje">
    <div class="section-title"><h2>Minhas aulas hoje</h2><span class="muted xs" id="ma-home-pend"></span></div>
    ${mine.length ? table(mine) : `<div class="tk-card ma-empty"><b>Nenhuma aula sua hoje</b><span class="muted xs">${todays.length ? 'As aulas de hoje estão com outros professores. Você ainda pode abrir a chamada delas abaixo.' : 'Não há horário fixo hoje.'}</span></div>`}
    ${others.length ? `<div class="section-title sub"><h2>Demais aulas de hoje</h2><span class="muted xs">com outros professores</span></div>${table(others)}` : ''}
    <div class="cc-actions" style="margin-top:10px"><button class="btn ghost sm" data-act="student-new">${I('plus', 14)} Novo aluno</button>
      <button class="btn ghost sm" data-act="lesson-new" data-date="${S.today}">${I('calendar', 14)} Aula avulsa</button>
      <a class="btn ghost sm" href="#diario-prof">${I('edit', 14)} Diário e radar</a></div>
  </section>`;
}
async function maProfLoad() {
  try {
    const d = await api('GET', '/api/checkin/requests?date=' + maToday());
    if (route()[0] !== 'painel') return;
    const pend = d.items.filter(r => r.status === 'pending'), by = {};
    for (const r of pend) if (r.class_id) by[r.class_id] = (by[r.class_id] || 0) + 1;
    for (const el of $$('[data-ma-pend]')) { const n = by[el.dataset.maPend] || 0; el.hidden = !n; el.textContent = `${n} check-in${n === 1 ? '' : 's'} aguardando`; }
    const h = $('#ma-home-pend'); if (h) h.textContent = pend.length ? `${pend.length} check-in${pend.length === 1 ? '' : 's'} aguardando confirmação` : 'Nenhum check-in aguardando';
  } catch (e) { if (e.status !== 501) { const h = $('#ma-home-pend'); if (h) h.textContent = 'Fila de check-ins indisponível agora.'; } }
}

// ---------------- Modo Aula ----------------
async function maLoad(cid, date) {
  const key = cid + '|' + date; MA.key = key; MA.loading = true; MA.err = null;
  try {
    const cls = clsById(cid);
    if (!cls) throw new Error('Turma não encontrada.');
    const [enr, chk, lessons] = await Promise.all([
      api('GET', `/api/classes/${cid}/enrollments`).then(d => d.enrolled || []).catch(e => { if (e.status === 501) return []; throw e; }),
      api('GET', '/api/checkin/requests?date=' + date).then(d => d.items.filter(r => r.class_id === cid)).catch(e => { if (e.status === 501) return null; throw e; }),
      api('GET', `/api/lessons?from=${date}&to=${date}`).then(rows => rows.filter(l => l.class_id === cid))
    ]);
    const lessonRow = lessons[0] || null;
    const lesson = lessonRow ? await api('GET', '/api/lessons/' + lessonRow.id) : null;
    if (MA.key !== key) return;
    const roster = new Map();
    const put = (sid, patch) => { const cur = roster.get(sid) || { sid, enrolled: false, present: false, checkin: null }; roster.set(sid, { ...cur, ...patch }); };
    for (const e of enr) put(e.student_id, { enrolled: true, name: e.student_name, belt: e.student_belt, degrees: e.student_degrees, fin: !!e.fin_pending });
    for (const r of chk || []) { const prev = roster.get(r.student_id); if (!prev || !prev.checkin || prev.checkin.status !== 'pending') put(r.student_id, { checkin: r, name: r.student_name, belt: r.belt, degrees: r.degrees, fin: (prev && prev.fin) || !!r.fin_pending }); }
    for (const sid of (lesson ? lesson.student_ids : [])) put(sid, { present: true });
    for (const v of roster.values()) { const s = stuById(v.sid); if (s) Object.assign(v, { name: v.name || s.name, belt: v.belt || s.belt, degrees: v.degrees ?? s.degrees }); }
    MA.data = { cls, date, lesson, checkinOn: chk !== null, rows: [...roster.values()].sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR')) };
  } catch (e) { if (MA.key === key) MA.err = e.message || 'Não foi possível abrir a aula.'; }
  finally { if (MA.key === key) { MA.loading = false; if (route()[0] === 'aula') render(); } }
}

const maRank = v => v.belt ? `<span class="ma-belt">${belt(v.belt, v.degrees || 0)}</span>` : '';
function maRow(v, kind, canDecide) {
  const who = `<td class="ma-who"><div class="ma-stu">${maRank(v)}<span class="grow"><b class="ellipsis">${esc(v.name || 'Aluno')}</b>${v.enrolled ? '' : '<span class="muted xs">fora da turma fixa</span>'}${v.fin ? '<span class="tk-badge pending ma-fin" title="Pendência financeira: a recepção orienta o aluno. A presença segue liberada.">Pendência financeira</span>' : ''}</span></div></td>`;
  if (kind === 'pend') {
    const c = v.checkin;
    return `<tr>${who}<td class="ma-st"><span class="tk-badge pending">Check-in às ${new Date(c.requested_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span></td>
      <td class="ma-act"><div class="tk-actions">${c.can_decide && canDecide ? `<button class="tk-btn primary sm" data-act="ma-confirm" data-id="${c.id}">Confirmar presença</button><button class="tk-btn ghost sm" data-act="ma-reject" data-id="${c.id}">Recusar</button>`
        : '<span class="muted xs">Só quem abriu a chamada ou o administrador decide</span>'}</div></td></tr>`;
  }
  if (kind === 'ok') return `<tr>${who}<td class="ma-st"><span class="tk-badge used">Presença oficial</span>${v.checkin && v.checkin.status === 'confirmed' ? '<span class="muted xs"> via check-in</span>' : ''}</td><td class="ma-act"><div class="tk-actions"></div></td></tr>`;
  const why = v.checkin && v.checkin.status === 'rejected' ? '<span class="tk-badge revoked">Check-in recusado</span>' : v.checkin && v.checkin.status === 'cancelled' ? '<span class="tk-badge expired">Check-in cancelado</span>' : '<span class="tk-badge expired">Sem check-in</span>';
  return `<tr>${who}<td class="ma-st">${why}</td><td class="ma-act"><div class="tk-actions">${canDecide ? `<button class="tk-btn secondary sm" data-act="ma-mark" data-id="${v.sid}">Marcar presença</button>` : ''}</div></td></tr>`;
}

// Diário da Aula (web/diario_prof.js, contrato window.TatameDiarioProf). O diário pertence a uma aula registrada: sem chamada aberta ainda,
// o cabeçalho explica isso em vez de mostrar um botão que não teria aula para abrir.
function maDiaryButton(cls, lesson) {
  const D = window.TatameDiarioProf;
  if (!D || typeof D.renderLessonDiaryButton !== 'function') return '<span class="tk-badge ma-slot" title="O módulo do Diário da Aula não está carregado">Diário da aula · indisponível</span>';
  if (!lesson) return '<span class="tk-badge ma-slot" title="Confirme um check-in ou marque uma presença para abrir a chamada">Diário da aula · após abrir a chamada</span>';
  return D.renderLessonDiaryButton({ id: lesson.id, class_id: cls.id, name: cls.name }) || '';
}

VIEWS.aula = cid => {
  const date = route()[2] && /^\d{4}-\d{2}-\d{2}$/.test(route()[2]) ? route()[2] : maToday();
  if (MA.key !== cid + '|' + date) { MA.data = null; maLoad(cid, date); }
  const back = `<div class="top crumbs"><a class="back" href="#painel">${I('left', 16)} Painel</a></div>`;
  if (MA.err) return { html: `${back}<div class="tk-card ma-empty"><b>Não foi possível abrir a aula</b><span class="muted xs">${esc(MA.err)}</span></div>` };
  if (!MA.data) return { html: `${back}<div class="skeleton" style="height:120px;margin-top:12px"></div><div class="skeleton"></div>` };
  const { cls, lesson, rows, checkinOn } = MA.data;
  const future = date > maToday();
  const canDecide = !future && cls.active !== 0;
  const pend = rows.filter(v => v.checkin && v.checkin.status === 'pending' && !v.present);
  const ok = rows.filter(v => v.present);
  const none = rows.filter(v => !v.present && !(v.checkin && v.checkin.status === 'pending'));
  const decidable = pend.filter(v => v.checkin.can_decide);
  const done = maCalled(lesson ? { roll_called: lesson.roll_called, n: lesson.student_ids.length } : null);
  const ctx = { classId: cls.id, date, lessonId: lesson ? lesson.id : null, className: cls.name };
  const ext = (window.TatameModoAula.actions || []).map(fn => { try { return fn(ctx) || ''; } catch { return ''; } }).join('');
  const group = (title, list, kind, empty) => `<section class="tk-card ma-group" aria-label="${title}">
      <div class="tk-card-head"><h3 class="tk-card-title">${title} <span class="muted num">${list.length}</span></h3>${kind === 'pend' && decidable.length && canDecide ? `<button class="tk-btn primary sm" data-act="ma-confirm-all">${I('check', 14)} Confirmar todos os check-ins (${decidable.length})</button>` : ''}</div>
      ${list.length ? `<div class="tk-table-wrap"><table class="tk-table ma-table"><tbody>${list.map(v => maRow(v, kind, canDecide)).join('')}</tbody></table></div>` : `<p class="muted xs ma-none">${empty}</p>`}</section>`;
  const html = `${back}
    <header class="tk-card ma-head">
      <div class="ma-head-main"><div class="ma-time"><b class="num">${maHHMM(cls.start_time)}</b><span class="muted xs">até ${maHHMM(cls.end_time)}</span></div>
        <div class="grow"><h1 class="ma-title">${esc(cls.name)}</h1><div class="muted xs">${cap(WD[pd(date).getDay()])}, ${ld(date)} · ${classMeta(cls)}</div></div>
        <span class="tk-badge ${done ? 'used' : 'pending'}">${done ? 'Chamada concluída' : 'Chamada pendente'}</span></div>
      <div class="ma-head-bar">
        <span class="muted xs"><b class="num">${ok.length}</b> presença${ok.length === 1 ? '' : 's'} oficial${ok.length === 1 ? '' : 'is'} · <b class="num">${pend.length}</b> check-in${pend.length === 1 ? '' : 's'} aguardando</span>
        <div class="ma-ext" id="ma-ext" data-slot="aula-header" aria-label="Ações da aula">${ext}${maDiaryButton(cls, lesson)}
          <button class="tk-btn ghost sm" data-act="ma-full">Chamada completa</button></div></div>
      ${future ? '<p class="muted xs" style="margin:8px 0 0">Aula futura: presença só no dia da aula.</p>' : ''}
      ${checkinOn ? '' : '<p class="muted xs" style="margin:8px 0 0">O check-in pelo portal não está habilitado nesta academia: marque a presença manualmente.</p>'}
      <p class="muted xs ma-rule">Check-in é o pedido do aluno. A presença oficial só existe depois da sua confirmação.</p></header>
    ${group('Check-in aguardando confirmação', pend, 'pend', 'Nenhum check-in aguardando.')}
    ${group('Presença oficial', ok, 'ok', 'Ninguém com presença confirmada ainda.')}
    ${group('Sem presença', none, 'none', 'Todos os alunos da turma estão com presença.')}`;
  return { html };
};

// ---------- ações ----------
async function maAfter(msg) { await refresh(); const [, cid, d] = route(); MA.key = null; if (msg) toast(msg); await maLoad(cid, d && /^\d{4}-/.test(d) ? d : maToday()); }
const maDecide = (id, action) => api('POST', `/api/checkin/requests/${id}/${action}`, {});
ACT['ma-confirm'] = el => busy(el, async () => { await maDecide(el.dataset.id, 'confirm'); await maAfter('Presença confirmada.'); });
ACT['ma-reject'] = el => busy(el, async () => { await maDecide(el.dataset.id, 'reject'); await maAfter('Check-in recusado.'); });
ACT['ma-confirm-all'] = el => busy(el, async () => {
  const ids = MA.data.rows.filter(v => v.checkin && v.checkin.status === 'pending' && !v.present && v.checkin.can_decide).map(v => v.checkin.id);
  let okN = 0, fail = 0;
  for (const id of ids) { try { await maDecide(id, 'confirm'); okN++; } catch { fail++; } }   // um a um: cada confirmação segue a regra do servidor
  await maAfter(fail ? `${okN} confirmado${okN === 1 ? '' : 's'}; ${fail} não ${fail === 1 ? 'pôde' : 'puderam'} ser confirmado${fail === 1 ? '' : 's'} (a tela foi atualizada).` : `${okN} presença${okN === 1 ? '' : 's'} confirmada${okN === 1 ? '' : 's'}.`);
});
// Marcação manual: entra na chamada da aula pela rota de sempre (a mesma regra de autoria e a mesma auditoria da tela de chamada).
ACT['ma-mark'] = el => busy(el, async () => {
  const { cls, date, lesson } = MA.data, sid = el.dataset.id;
  if (lesson) {
    const L = await api('GET', '/api/lessons/' + lesson.id);
    const ids = [...new Set([...L.student_ids, sid])];
    await api('PUT', '/api/lessons/' + L.id, { class_id: L.class_id, date: L.date, start_time: L.start_time, end_time: L.end_time, modality: L.modality, title: L.title, notes: L.notes, roll_called: true, student_ids: ids, technique_ids: L.technique_ids });
  } else {
    await api('POST', '/api/lessons', { class_id: cls.id, date, start_time: cls.start_time, end_time: cls.end_time, modality: cls.modality, title: '', notes: '', roll_called: true, student_ids: [sid], technique_ids: [] });
  }
  await maAfter('Presença marcada.');
});
ACT['ma-full'] = () => { const { cls, date, lesson } = MA.data; openLesson(lesson ? { id: lesson.id } : { classId: cls.id, date }); };
