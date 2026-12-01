// Centro de comando diário (Painel) e Ficha 360° do aluno (aba "Visão 360°").
// Só consome rotas que já existem: /api/checkin/requests (fila de check-ins), /api/fin/delinquency e /api/fin/students/:id (só
// administrador; o servidor já recusa os demais com 403, e aqui o professor nem pede), /api/students/:id e /api/students/:id/portal.
// Regras de produto: check-in NÃO é presença oficial até a equipe confirmar; o financeiro aparece só para o administrador.
// Nada aqui escreve no banco: as ações levam às telas e fluxos que já existem (Check-in, chamada, convite do portal).

const CC = { seq: 0 };
const ccBrl = c => (typeof brl === 'function' ? brl(c) : 'R$ ' + ((c || 0) / 100).toFixed(2).replace('.', ','));
const ccAddDays = (s, n) => new Date(Date.parse(s + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const ccPlural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ---------- Painel: Centro de comando ----------
function ccPanel() {
  if (!isAdmin() && typeof maProfPanel === 'function') return maProfPanel();   // professor: "Minhas aulas hoje" (web/modoaula.js), sem financeiro nem convites
  const todays = todaysSorted(), done = todays.filter(c => c.lesson), pending = todays.length - done.length;
  const present = done.reduce((a, c) => a + c.lesson.n, 0), K = S.dashboard.kpis;
  const today = !todays.length
    ? '<p class="cc-big">Sem aulas hoje</p><p class="muted xs">Nenhum horário fixo neste dia.</p>'
    : `<p class="cc-big">${ccPlural(todays.length, 'aula', 'aulas')}</p>
       <p class="muted xs">${done.length ? `${ccPlural(done.length, 'chamada feita', 'chamadas feitas')} · ${ccPlural(present, 'presença', 'presenças')}` : 'Nenhuma chamada feita ainda'}${pending ? ` · <b class="cc-warn">${pending} por fazer</b>` : ''}</p>`;
  return `<section class="cc" aria-label="Centro de comando do dia">
    <div class="cc-actions" role="group" aria-label="Atalhos">
      <button class="btn sm" data-act="student-new">${I('plus', 14)} Novo aluno</button>
      <button class="btn ghost sm" data-act="lesson-new" data-date="${S.today}">${I('calendar', 14)} Nova aula</button>
      <button class="btn ghost sm" data-act="cc-invite" aria-label="Emitir convite do portal">${I('send', 14)} <span class="cc-lg">Emitir </span>convite</button>
      ${isAdmin() ? `<a class="btn ghost sm" href="#financeiro">${I('money', 14)} Financeiro</a>` : ''}
    </div>
    <div class="cc-grid">
      <article class="cc-card" aria-label="Aulas de hoje"><div class="cc-k">Aulas de hoje</div>${today}<a class="cc-link" href="#aulas">Ver agenda</a></article>
      <article class="cc-card" aria-label="Check-ins para validar"><div class="cc-k">Check-ins para validar</div><div id="cc-checkins">${ccSkel()}</div></article>
      <article class="cc-card" aria-label="Alunos"><div class="cc-k">Alunos</div><p class="cc-big">${K.active_students}<small> ativos</small></p>
        <div id="cc-people">${isAdmin() ? ccSkel() : `<p class="muted xs">${K.at_risk ? `<b class="cc-warn">${ccPlural(K.at_risk, 'aluno', 'alunos')}</b> sem treinar há ${crmRiskDays()}+ dias` : 'Ninguém sumiu da academia.'}</p>`}</div>
        <a class="cc-link" href="#alunos">Ver alunos</a></article>
    </div></section>`;
}
const ccSkel = () => '<div class="skeleton" style="height:34px;margin-top:8px"></div>';

// Carrega a fila de check-ins (toda a equipe) e, só para o administrador, a inadimplência (leitura do financeiro atual).
async function ccLoad() {
  if (!isAdmin() && typeof maProfLoad === 'function') return maProfLoad();
  const my = ++CC.seq, stale = () => my !== CC.seq || route()[0] !== 'painel';
  api('GET', '/api/checkin/requests?date=' + S.today).then(d => {
    const box = $('#cc-checkins'); if (!box || stale()) return;
    const pend = d.items.filter(r => r.status === 'pending');
    box.innerHTML = !pend.length
      ? `<p class="cc-big">Nenhum</p><p class="muted xs">${d.items.length ? `${ccPlural(d.items.filter(r => r.status === 'confirmed').length, 'confirmado', 'confirmados')} hoje.` : 'Nenhum pedido de check-in hoje.'}</p>`
      : `<p class="cc-big">${pend.length}<small> aguardando</small></p>
         <ul class="cc-list">${pend.slice(0, 4).map(r => `<li><b class="ellipsis">${esc(r.student_name)}</b><span class="muted xs">${esc(r.name || 'Aula')} · ${esc((r.start_time || '').slice(0, 5))}</span></li>`).join('')}</ul>
         ${pend.length > 4 ? `<p class="muted xs">e mais ${pend.length - 4}</p>` : ''}
         <p class="muted xs">Só vira presença quando você confirma.</p>`;
    box.insertAdjacentHTML('afterend', '<a class="cc-link" href="#checkin">Validar na tela de Check-in</a>');
  }).catch(e => {
    const box = $('#cc-checkins'); if (!box || stale()) return;
    box.innerHTML = e.status === 501 ? '<p class="muted xs">O check-in pelo portal ainda não está disponível nesta instalação.</p>' : '<p class="muted xs">Não foi possível carregar a fila agora.</p>';
  });
  if (!isAdmin()) return;
  api('GET', '/api/fin/delinquency').then(d => {
    const box = $('#cc-people'); if (!box || stale()) return;
    box.innerHTML = d.students_count
      ? `<p class="muted xs"><b class="cc-bad">${ccPlural(d.students_count, 'inadimplente', 'inadimplentes')}</b> · ${ccBrl(d.total_cents)} em atraso</p>`
      : '<p class="muted xs"><b class="cc-good">Nenhum inadimplente</b> no momento.</p>';
    box.insertAdjacentHTML('afterend', '<a class="cc-link" href="#financeiro">Abrir Financeiro</a>');
  }).catch(e => {
    const box = $('#cc-people'); if (!box || stale()) return;
    box.innerHTML = e.status === 501 ? '<p class="muted xs">Financeiro ainda não habilitado.</p>' : '<p class="muted xs">Inadimplência indisponível agora.</p>';
  });
}

// Atalho "Emitir convite": escolhe o aluno e abre a aba Portal da ficha, onde o convite nasce pelo fluxo normal.
// Administrador: abre a Gestão de Convites (módulo convites.js, convite de entrada de 72 h). Sem o módulo, ou para o professor, cai no fluxo antigo:
// escolhe o aluno e abre a aba Portal da ficha.
ACT['cc-invite'] = () => {
  if (isAdmin() && window.TatameConvites?.openQuickModal) return window.TatameConvites.openQuickModal({ mode: 'entry' });
  const w = sheet(`${sheetHead('Emitir convite do portal')}<p class="muted small" style="margin:0 0 10px">Escolha o aluno. O convite é emitido na aba Portal da ficha, pelo fluxo normal.</p>
    <input class="input" id="cc-q" type="search" placeholder="Buscar aluno" autocomplete="off" autofocus aria-label="Buscar aluno"><div class="list" id="cc-pick" style="margin-top:10px"></div>`);
  const draw = () => {
    const q = ($('#cc-q', w).value || '').trim().toLowerCase();
    const rows = S.students.filter(s => s.status === 'ativo' && (!q || s.name.toLowerCase().includes(q))).slice(0, 8);
    $('#cc-pick', w).innerHTML = rows.map(s => `<button class="item" data-act="cc-open-portal" data-id="${s.id}"><span class="avatar">${esc(initials(s.name))}</span><span class="grow"><b class="small ellipsis">${esc(s.name)}</b></span>${I('right', 16)}</button>`).join('')
      || '<div class="empty">Nenhum aluno ativo encontrado.</div>';
  };
  $('#cc-q', w).addEventListener('input', draw); draw();
};
ACT['cc-open-portal'] = el => { closeSheet(); S.ui.nextTab = 'portal'; location.hash = 'aluno/' + el.dataset.id; };

// ---------- Ficha 360° (aba "Visão 360°") ----------
const F360 = { sid: null, portal: null, fin: null, terms: null };
// Estados do check-in com as etiquetas do UI Kit (ui-kit.css): pendente / utilizado / revogado / expirado têm as mesmas cores dos convites.
const CHK = { pending: ['Aguardando', 'pending'], confirmed: ['Confirmado', 'used'], rejected: ['Recusado', 'revoked'], cancelled: ['Cancelado', 'expired'] };

function f360Load(sid) {
  F360.sid = sid; F360.portal = null; F360.fin = null; F360.terms = null;
  // Termo de Responsabilidade e PAR-Q (018): situação do aceite, visível para a equipe toda (o professor precisa saber das restrições de saúde).
  api('GET', `/api/students/${sid}/terms`).then(d => { if (F360.sid === sid) { F360.terms = { d }; f360Paint('terms'); } }).catch(() => { if (F360.sid === sid) { F360.terms = { err: true }; f360Paint('terms'); } });
  api('GET', `/api/students/${sid}/portal`).then(d => { if (F360.sid === sid) { F360.portal = { d }; f360Paint('portal'); } })
    .catch(e => { if (F360.sid === sid) { F360.portal = { err: e.status === 403 ? 'Sem permissão para ver os vínculos.' : e.status === 501 ? 'Portal não habilitado nesta instalação.' : 'Não foi possível carregar os vínculos.' }; f360Paint('portal'); } });
  if (!isAdmin()) return;
  api('GET', `/api/fin/students/${sid}`).then(d => { if (F360.sid === sid) { F360.fin = { d }; f360Paint('fin'); } })
    .catch(e => { if (F360.sid === sid) { F360.fin = { err: e.status === 501 ? 'Financeiro ainda não habilitado.' : 'Não foi possível carregar o financeiro.' }; f360Paint('fin'); } });
}
function f360Paint(which) {
  const el = $('#f360-' + which); if (!el || F360.sid !== route()[1]) return;
  el.innerHTML = which === 'portal' ? f360PortalHtml() : which === 'terms' ? f360TermsHtml() : f360FinHtml();
}
function f360TermsHtml() {
  const t = F360.terms;
  if (!t) return ccSkel();
  if (t.err || !t.d.available) return '<p class="muted xs">O termo digital ainda não está disponível nesta academia.</p>';
  const a = t.d.accepted, when = iso => { const d = new Date(iso); return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) + ' às ' + d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); };
  if (!a) return `<p class="muted xs" style="margin:0"><span class="tag warn">Pendente</span> ${t.d.required ? 'O aceite é exigido no primeiro acesso ao Portal.' : 'A academia ainda não exige o aceite no Portal.'}</p>`;
  const sim = a.answers.filter(Boolean).length;
  return `<p class="small" style="margin:0"><span class="tag good">${I('check', 12)} Aceito</span> em ${when(a.accepted_at)}</p>
    <p class="muted xs" style="margin:6px 0 0">Por ${esc(a.accepted_by)} (${a.role === 'responsavel' ? 'responsável legal' : 'o próprio aluno'}) · versão ${esc(a.version)}</p>
    <p class="small" style="margin:8px 0 0">${a.health_status === 'com_restricao' ? `<span class="tag warn">Com restrição de saúde</span> ${sim} resposta${sim === 1 ? '' : 's'} “Sim”` : '<span class="tag good">Sem restrição declarada</span>'}</p>
    ${a.health_notes ? `<p class="muted xs" style="margin:6px 0 0">“${esc(a.health_notes)}”</p>` : ''}`;
}
function f360PortalHtml() {
  const p = F360.portal;
  if (!p) return ccSkel();
  if (p.err) return `<p class="muted xs">${esc(p.err)}</p>`;
  const accs = p.d.accounts || [], links = p.d.link_invites || [];   // convites por link (72h) ainda não aceitos também aparecem
  const pend = links.map(i => `<li><span class="grow"><b class="ellipsis">${esc(i.name || i.email)}</b><span class="muted xs">${i.target_role === 'guardian' ? 'Responsável' : 'Conta do próprio aluno'} · convite por link pendente</span></span></li>`).join('');
  return accs.length || links.length
    ? `<ul class="cc-list">${pend}${accs.map(a => `<li><span class="grow"><b class="ellipsis">${esc(a.name)}</b><span class="muted xs">${a.relation === 'self' ? 'Conta do próprio aluno' : 'Responsável'} · ${esc((PORTAL_STATE[a.state] || [a.state])[0])}</span></span></li>`).join('')}</ul>`
    : '<p class="muted xs">Nenhuma conta do portal vinculada. Convide o aluno ou um responsável pela aba Portal.</p>';
}
function f360FinHtml() {
  const f = F360.fin;
  if (!f) return ccSkel();
  if (f.err) return `<p class="muted xs">${esc(f.err)}</p>`;
  const t = f.d.totals, sub = (f.d.subscriptions || []).find(s => s.status === 'ativa');
  return `<div class="f360-kv"><div><span class="muted xs">Em aberto</span><b class="num">${ccBrl(t.open_cents)}</b></div>
      <div><span class="muted xs">Em atraso</span><b class="num ${t.overdue_cents ? 'cc-bad' : ''}">${ccBrl(t.overdue_cents)}</b></div>
      <div><span class="muted xs">Pago</span><b class="num">${ccBrl(t.paid_cents)}</b></div></div>
    <p class="muted xs">${sub ? `Plano: <b>${esc((sub.plan && sub.plan.name) || 'ativo')}</b>` : 'Sem plano ativo.'}${t.overdue_charges ? ` · ${ccPlural(t.overdue_charges, 'cobrança vencida', 'cobranças vencidas')}` : ''}</p>`;
}

function f360Section(s, detail) {
  if (F360.sid !== s.id) f360Load(s.id);
  const m = s.metrics, checkins = detail.checkins || [], lessons = detail.lessons || [];
  const since = ccAddDays(S.today, -30), off30 = lessons.filter(l => l.date >= since).length;
  const cnt = k => checkins.filter(c => c.status === k).length;
  const adm = isAdmin();
  const enr = detail.enrollments || [];
  const age = m.age != null ? `${m.age} anos` : null;
  return `<div class="f360">
    <article class="card f360-id"><div class="row between"><h3 style="margin:0">Dados básicos</h3><button class="link-btn" data-act="detail-tab" data-id="dados">Editar dados</button></div>
      <div class="f360-kv" style="margin-top:12px">
        <div><span class="muted xs">Situação</span><b class="small">${s.status === 'ativo' ? 'Ativo' : cap(s.status)}</b></div>
        <div><span class="muted xs">Nascimento</span><b class="small">${s.birth_date ? `${ld(s.birth_date)}${age ? ` · ${age}` : ''}` : '—'}</b></div>
        <div><span class="muted xs">Início no tatame</span><b class="small">${s.start_date ? ld(s.start_date) : '—'}</b></div>
        <div><span class="muted xs">Telefone</span><b class="small ellipsis">${esc(s.phone || '—')}</b></div>
        <div><span class="muted xs">E-mail</span><b class="small ellipsis">${esc(s.email || '—')}</b></div></div></article>

    <article class="card"><div class="row between"><h3 style="margin:0">Graduação</h3><button class="link-btn" data-act="detail-tab" data-id="graduacao">Detalhes</button></div>
      <div class="row" style="margin:10px 0 6px">${rank(s)}<b class="small">Faixa ${cap(s.belt)}${s.degrees ? ` · ${s.degrees}º grau` : ''}</b></div>
      ${m.next ? `<div class="bar thin"><i style="width:${m.progress}%"></i></div><p class="muted xs" style="margin:6px 0 0">${m.ready ? `<b class="cc-good">Critérios cumpridos</b> para ${nextLabel(m.next)}` : `${m.progress}% para ${nextLabel(m.next)}`}</p>` : '<p class="muted xs" style="margin:6px 0 0">Graduação máxima.</p>'}
      <p class="muted xs" style="margin:8px 0 0">Graduação por modalidade (GRD-01): <button class="link-btn" data-act="detail-tab" data-id="evolucao">abrir Evolução</button></p></article>

    <article class="card"><div class="row between"><h3 style="margin:0">Turmas</h3><button class="link-btn" data-act="detail-tab" data-id="turmas">Gerenciar</button></div>
      ${enr.length ? `<ul class="cc-list">${enr.map(e => `<li><span class="grow"><b class="ellipsis">${esc(e.class_name)}</b><span class="muted xs">${cap(WD[e.weekday])} · ${e.start_time}–${e.end_time}</span></span><span class="tag ${e.status === 'enrolled' ? 'good' : 'warn'}">${e.status === 'enrolled' ? 'Matriculado' : 'Espera'}</span></li>`).join('')}</ul>`
        : '<p class="muted xs" style="margin:8px 0 0">Sem matrícula em turma fixa.</p>'}</article>

    <article class="card f360-wide"><div class="row between"><h3 style="margin:0">Presença oficial × check-in</h3><button class="link-btn" data-act="detail-tab" data-id="presencas">Histórico</button></div>
      <div class="f360-kv" style="margin:10px 0"><div><span class="muted xs">Presenças oficiais (30 dias)</span><b class="num">${off30}</b></div>
        <div><span class="muted xs">Check-ins confirmados</span><b class="num">${cnt('confirmed')}</b></div>
        <div><span class="muted xs">Aguardando</span><b class="num ${cnt('pending') ? 'cc-warn' : ''}">${cnt('pending')}</b></div>
        <div><span class="muted xs">Recusados</span><b class="num">${cnt('rejected')}</b></div></div>
      <p class="muted xs" style="margin:0 0 8px">Check-in é o pedido do aluno pelo portal. Só a confirmação da equipe cria a presença oficial.</p>
      <div class="f360-two"><div><div class="muted xs f360-h">Últimas presenças oficiais</div>
        ${lessons.length ? `<ul class="cc-list">${lessons.slice(0, 5).map(l => `<li><b class="small">${sd(l.date)}</b><span class="muted xs ellipsis">${esc(l.class_name || l.title || 'Aula')}</span></li>`).join('')}</ul>` : '<p class="muted xs">Ainda sem presença.</p>'}</div>
        <div><div class="muted xs f360-h">Últimos check-ins</div>
        ${checkins.length ? `<ul class="cc-list">${checkins.slice(0, 5).map(c => `<li><b class="small">${sd(c.date)}</b><span class="muted xs ellipsis">${esc(c.name || 'Aula')}</span><span class="tk-badge ${(CHK[c.status] || ['', ''])[1]}">${(CHK[c.status] || [c.status])[0]}</span></li>`).join('')}</ul>` : '<p class="muted xs">Nenhum pedido de check-in.</p>'}</div></div></article>

    <article class="card"><div class="row between"><h3 style="margin:0">Vínculos familiares</h3><span class="row" style="gap:8px">${isAdmin() ? (window.TatameConvites?.renderStudentActionButton(s) || '') : ''}<button class="link-btn" data-act="detail-tab" data-id="portal">Portal</button></span></div>
      <div id="f360-portal" style="margin-top:8px">${f360PortalHtml()}</div></article>

    <article class="card"><div class="row between"><h3 style="margin:0">Termo e PAR-Q</h3></div>
      <div id="f360-terms" style="margin-top:8px">${f360TermsHtml()}</div></article>

    ${adm ? `<article class="card"><div class="row between"><h3 style="margin:0">Financeiro</h3><button class="link-btn" data-act="detail-tab" data-id="financeiro">Abrir</button></div>
      <div id="f360-fin" style="margin-top:8px">${f360FinHtml()}</div></article>` : ''}
  </div>`;
}
