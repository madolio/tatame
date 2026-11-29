/* =====================================================================
   TATAME — Dashboard Gerencial e Inteligência da Academia (#inteligencia)
   Consolida alunos, frequência, turmas, CRM comercial, eventos e financeiro
   com critérios explícitos, gráficos SVG reais e exportação CSV auditada.
   ===================================================================== */
'use strict';

const IG_STORE_KEY = 'tatame.ig.filters.v1';
const IG_TABS = [
  ['visao', 'Visão Executiva'],
  ['retencao', 'Retenção e Evasão'],
  ['frequencia', 'Frequência'],
  ['turmas', 'Turmas'],
  ['comercial', 'Comercial (CRM)'],
  ['financeiro', 'Financeiro'],
  ['eventos', 'Eventos'],
  ['relatorios', 'Relatórios e CSV']
];
const IG_SRC_LABEL = {
  indicacao: 'Indicação', instagram: 'Instagram', whatsapp: 'WhatsApp',
  site: 'Site', passou_na_porta: 'Passou na porta', evento: 'Evento',
  ex_aluno: 'Ex-aluno', outro: 'Outro', nao_informada: 'Não informada'
};
const IG_EV_STATUS = { draft: 'Rascunho', published: 'Publicado', closed: 'Encerrado', cancelled: 'Cancelado' };

const IG = {
  tab: 'visao',
  filters: null,
  data: null,
  cacheKey: '',
  loading: false,
  stale: true,
  err: ''
};

function igBrl(cents) {
  return ((cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function igDeltaBadge(d, invert = false) {
  if (d === null || d === undefined || isNaN(d)) return '<span class="ig-delta">sem base anterior</span>';
  if (d === 0) return '<span class="ig-delta">0% vs anterior</span>';
  const good = invert ? d < 0 : d > 0;
  return `<span class="ig-delta ${good ? 'up' : 'down'}">${d > 0 ? '+' : ''}${n1(d)}% vs ant.</span>`;
}

function igPresetRange(preset, today) {
  if (preset === '7d') return { from: addDaysStr(today, -6), to: today };
  if (preset === 'mes') return { from: today.slice(0, 8) + '01', to: today };
  if (preset === '90d') return { from: addDaysStr(today, -89), to: today };
  return { from: addDaysStr(today, -29), to: today };
}

function igInitFilters() {
  if (IG.filters) return IG.filters;
  const today = S.today;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(IG_STORE_KEY) || 'null'); } catch { saved = null; }
  const preset = saved && ['7d', '30d', 'mes', '90d', 'custom'].includes(saved.preset) ? saved.preset : '30d';
  const def = igPresetRange(preset === 'custom' ? '30d' : preset, today);
  IG.filters = {
    preset,
    from: (saved && saved.from) || def.from,
    to: (saved && saved.to) || def.to,
    modality: (saved && saved.modality) || '',
    class_id: (saved && saved.class_id) || '',
    instructor_id: (saved && saved.instructor_id) || ''
  };
  if (IG.filters.from > IG.filters.to) { IG.filters.from = def.from; IG.filters.to = def.to; }
  return IG.filters;
}

function igSaveFilters() {
  try { sessionStorage.setItem(IG_STORE_KEY, JSON.stringify(IG.filters)); } catch {}
}

function igBuildQuery(f, extra = {}) {
  const p = new URLSearchParams();
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.modality) p.set('modality', f.modality);
  if (f.class_id) p.set('class_id', f.class_id);
  if (f.instructor_id) p.set('instructor_id', f.instructor_id);
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  return p.toString();
}

function igOnNav() {
  if (route()[0] !== 'inteligencia') IG.stale = true;
}

function igDashSection() {
  if (!isAdmin()) return '';
  return `<a class="ig-dash-card" href="#inteligencia" aria-label="Abrir Dashboard Gerencial e Inteligência">
    <div>
      <b>Central de Inteligência e Gestão da Academia</b>
      <span>Retenção objetiva, ocupação de turmas, evolução de frequência, funil comercial, eventos e relatórios CSV.</span>
    </div>
    <span class="btn ghost sm" style="pointer-events:none;flex-shrink:0">Abrir painel ${I('right', 14)}</span>
  </a>`;
}

async function igLoad(force = false) {
  const f = igInitFilters();
  const q = igBuildQuery(f);
  if (!force && !IG.stale && IG.data && IG.cacheKey === q) return;
  if (IG.loading) return;
  IG.loading = true;
  IG.err = '';
  try {
    const d = await api('GET', '/api/intelligence/dashboard?' + q);
    IG.data = d;
    IG.cacheKey = q;
    IG.stale = false;
  } catch (e) {
    IG.err = e.message || 'Não foi possível carregar os indicadores.';
  } finally {
    IG.loading = false;
    if (route()[0] === 'inteligencia') render();
  }
}

function igRenderFilterBar(d) {
  const f = igInitFilters();
  const opts = d ? d.filter_options : { classes: S.classes || [], instructors: S.staff || [], modalities: [{ value: 'gi', label: 'Kimono (Gi)' }, { value: 'nogi', label: 'Sem kimono (No-Gi)' }, { value: 'livre', label: 'Treino livre' }] };
  const presets = [['7d', '7 dias'], ['30d', '30 dias'], ['mes', 'Este mês'], ['90d', '90 dias']];
  const hasExtra = !!(f.modality || f.class_id || f.instructor_id || f.preset !== '30d');
  const srv = d ? d.filters : null;
  return `<form id="ig-filter-form" class="ig-filter-bar" novalidate>
    <div class="ig-presets" role="group" aria-label="Atalhos de período">
      ${presets.map(([k, l]) => `<button type="button" class="chip ${f.preset === k ? 'on' : ''}" data-act="ig-preset" data-id="${k}">${l}</button>`).join('')}
      ${hasExtra ? `<button type="button" class="btn ghost sm" data-act="ig-reset" style="margin-left:auto">Limpar filtros</button>` : ''}
    </div>
    <div class="ig-filter-grid">
      <label class="field"><span>Início</span><input class="input" type="date" name="from" value="${esc(f.from)}" max="${S.today}"></label>
      <label class="field"><span>Fim</span><input class="input" type="date" name="to" value="${esc(f.to)}" max="${S.today}"></label>
      <label class="field"><span>Modalidade</span><select class="input" name="modality">
        <option value="">Todas as modalidades</option>
        ${opts.modalities.map(m => `<option value="${esc(m.value)}" ${f.modality === m.value ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
      </select></label>
      <label class="field"><span>Turma</span><select class="input" name="class_id">
        <option value="">Todas as turmas</option>
        ${opts.classes.map(c => `<option value="${esc(c.id)}" ${f.class_id === c.id ? 'selected' : ''}>${esc(c.name)} (${WDS[c.weekday]} ${esc(c.start_time)})</option>`).join('')}
      </select></label>
      <label class="field"><span>Professor / Resp.</span><select class="input" name="instructor_id">
        <option value="">Toda a equipe</option>
        ${opts.instructors.map(i => `<option value="${esc(i.id)}" ${f.instructor_id === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}
      </select></label>
    </div>
    ${srv ? `<div class="ig-filter-meta">
      <span>Período analisado: <b>${sd(srv.from)} a ${sd(srv.to)}</b> (${srv.span_days} dia${srv.span_days === 1 ? '' : 's'}) · comparado com <b>${sd(srv.prev_from)} a ${sd(srv.prev_to)}</b></span>
      <a class="link" href="#inteligencia/relatorios">${I('download', 14)} Exportar CSV</a>
    </div>` : ''}
  </form>`;
}

function igRenderRadar(d) {
  const radar = d.radar;
  if (!radar) return '';
  const s = radar.summary || {};
  const actions = radar.actions || [];
  const csvHref = `/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'radar' })}`;

  const pill = (label, val, sub, cls, href, act = '') => `<a class="ig-radar-pill ${cls}" href="${href}"${act ? ` data-act="${act}"` : ''}>
    <span class="ig-radar-pill-lbl">${label}</span>
    <b class="ig-radar-pill-val num">${val}</b>
    <span class="ig-radar-pill-sub">${sub}</span>
  </a>`;

  const pillsHtml = `<div class="ig-radar-pills">
    ${pill('Retenção (chamada oficial)', n0(s.retention_risk || 0), s.retention_risk ? 'alunos em alerta' : 'sem alertas', s.retention_risk ? 'warn' : 'good', '#acompanhamento/retencao')}
    ${pill('Leads sem follow-up', n0(s.unattended_leads || 0), '7+ dias em aberto', s.unattended_leads ? 'warn' : 'good', '#interessados')}
    ${pill('Estoque crítico', n0(s.stock_alerts || 0), s.stock_zero ? `${s.stock_zero} zerado${s.stock_zero === 1 ? '' : 's'}` : 'abaixo do mínimo', s.stock_zero ? 'bad' : s.stock_alerts ? 'warn' : 'good', '#estoque/produtos', 'stk-alert-list')}
    ${s.financial_available
      ? pill('Inadimplência', n0(s.financial_overdue_students || 0), s.financial_overdue_cents ? igBrl(s.financial_overdue_cents) + ' vencidos' : 'em dia no período', s.financial_overdue_students ? 'warn' : 'good', '#financeiro')
      : pill('Financeiro', '–', 'não integrado', '', '#inteligencia/financeiro')}
  </div>`;

  const sevBadge = sev => sev === 'bad'
    ? '<span class="tk-badge revoked">Crítico</span>'
    : sev === 'warn'
      ? '<span class="tk-badge pending">Atenção</span>'
      : '<span class="tk-badge active">Em dia</span>';

  const cardsHtml = actions.length
    ? `<div class="ig-radar-grid">${actions.map(a => `<article class="tk-card ig-radar-card ${a.severity === 'bad' ? 'is-bad' : a.severity === 'warn' ? 'is-warn' : 'is-good'}">
        <div class="ig-radar-head">
          <div class="ig-radar-meta">
            <span class="tk-eyebrow">${esc(a.domain_label || a.domain)}</span>
            ${sevBadge(a.severity)}
          </div>
          <a class="tk-btn secondary sm" href="${esc(a.href)}"${a.domain === 'estoque' ? ' data-act="stk-alert-list"' : ''}>${esc(a.cta_label)} →</a>
        </div>
        <h4 class="ig-radar-title">${esc(a.title)}</h4>
        <p class="ig-radar-detail">${esc(a.detail)}</p>
        ${a.items && a.items.length ? `<div class="ig-radar-items">${a.items.slice(0, 4).map(it => `<a class="ig-radar-item" href="${esc(it.href)}">
          <span class="ig-radar-item-main"><b class="ellipsis">${esc(it.label)}</b><span class="muted xs ellipsis">${esc(it.meta)}</span></span>
          <span class="tag ${a.severity === 'bad' ? 'bad' : 'warn'} num">${esc(it.badge)}</span>
        </a>`).join('')}</div>` : ''}
      </article>`).join('')}</div>`
    : `<div class="tk-empty"><strong>Academia sem pendências críticas no radar</strong><p>Retenção, funil comercial, estoque e financeiro estão sob controle no período selecionado.</p></div>`;

  return `<section class="tk-card ig-radar" aria-label="Radar da Academia e Ações Recomendadas">
    <div class="ig-radar-top">
      <div>
        <div class="tk-eyebrow">Radar da Academia</div>
        <h3 class="ig-radar-h">Ações Recomendadas</h3>
        <p class="tk-sub" style="margin:2px 0 0">Cruzamento em tempo real de retenção (somente presenças oficiais), CRM, estoque mínimo e financeiro.</p>
      </div>
      <a class="tk-btn secondary sm" href="${csvHref}" download data-ig-csv="radar">${I('download', 14)} CSV Radar</a>
    </div>
    ${pillsHtml}
    ${cardsHtml}
  </section>`;
}

function igRenderVisao(d) {
  const p = d.principal, fin = d.financial, c = d.commercial.kpis;
  const alertsHtml = p.alerts.length ? `<div class="ig-alerts" aria-label="Alertas acionáveis">
    ${p.alerts.map(a => `<a class="ig-alert ${a.severity === 'warn' ? 'warn' : ''}" href="${esc(a.href)}">
      <div><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div>
      <span class="tag ${a.severity === 'warn' ? 'warn' : ''}">Agir →</span>
    </a>`).join('')}
  </div>` : '';

  const finCard = fin.available
    ? `<a class="ig-kpi" href="#inteligencia/financeiro">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Receita recebida</span>${igDeltaBadge(fin.deltas.received_pct)}</div>
        <div class="ig-kpi-val">${igBrl(fin.current.received_cents)}</div>
        <div class="ig-kpi-sub">Resultado: ${igBrl(fin.current.result_cents)} · Inadimp.: ${n1(fin.delinquency.delinquency_pct)}%</div>
      </a>`
    : `<a class="ig-kpi" href="#inteligencia/eventos">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Eventos próximos</span><span class="ig-delta">${d.events.summary ? d.events.summary.registrations + ' inscr.' : 'agenda'}</span></div>
        <div class="ig-kpi-val">${p.upcoming_events.length}<small>publicados</small></div>
        <div class="ig-kpi-sub">${d.events.summary ? `${d.events.summary.medals.total_podium} pódios registrados` : 'Campeonatos e seminários'}</div>
      </a>`;

  return `${alertsHtml}
    <div class="ig-kpis">
      <a class="ig-kpi" href="#alunos">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Alunos ativos</span><span class="ig-delta">${p.students.total} cadastros</span></div>
        <div class="ig-kpi-val">${n0(p.students.active)}</div>
        <div class="ig-kpi-sub">${p.students.locked} trancado${p.students.locked === 1 ? '' : 's'} · ${p.students.inactive} inativo${p.students.inactive === 1 ? '' : 's'}</div>
      </a>
      <a class="ig-kpi" href="#alunos">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Novos no período</span>${igDeltaBadge(p.students.new_period.delta_pct)}</div>
        <div class="ig-kpi-val">${n0(p.students.new_period.cur)}<small>ant.: ${n0(p.students.new_period.prev)}</small></div>
        <div class="ig-kpi-sub">Inícios registrados no intervalo selecionado</div>
      </a>
      <a class="ig-kpi" href="#inteligencia/retencao">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Saídas / cancelamentos</span>${igDeltaBadge(p.students.cancellations.delta_pct, true)}</div>
        <div class="ig-kpi-val">${n0(p.students.cancellations.cur)}<small>ant.: ${n0(p.students.cancellations.prev)}</small></div>
        <div class="ig-kpi-sub">${p.students.cancellations.status_inactivations} inativ./tranc. · ${p.students.cancellations.class_cancellations} matrículas canc.</div>
      </a>
      <a class="ig-kpi" href="#inteligencia/frequencia">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Frequência média / aula</span>${igDeltaBadge(p.attendance.avg_per_lesson.delta_pct)}</div>
        <div class="ig-kpi-val">${n1(p.attendance.avg_per_lesson.cur)}<small>alunos/aula</small></div>
        <div class="ig-kpi-sub">${n0(p.attendance.avg_per_lesson.numerator)} presenças ÷ ${n0(p.attendance.avg_per_lesson.denominator)} aulas (${n1(p.attendance.avg_per_active_student)}/ativo)</div>
      </a>
      <a class="ig-kpi" href="#inteligencia/turmas">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Ocupação das turmas</span><span class="ig-delta">${p.occupancy.available_spots} livres</span></div>
        <div class="ig-kpi-val">${p.occupancy.pct != null ? `${n1(p.occupancy.pct)}%` : 'Livre'}</div>
        <div class="ig-kpi-sub">${p.occupancy.enrolled_in_capped}/${p.occupancy.total_capacity} vagas · ${p.occupancy.waitlist_total} na fila de espera</div>
      </a>
      <a class="ig-kpi" href="#aulas">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Aulas realizadas</span>${igDeltaBadge(p.attendance.lessons_held.delta_pct)}</div>
        <div class="ig-kpi-val">${n0(p.attendance.lessons_held.cur)}<small>ant.: ${n0(p.attendance.lessons_held.prev)}</small></div>
        <div class="ig-kpi-sub">${p.attendance.lessons_held.pending_roll_call ? `${p.attendance.lessons_held.pending_roll_call} aula(s) sem chamada no período` : 'Todas com chamada registrada'}</div>
      </a>
      <a class="ig-kpi" href="#inteligencia/comercial">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Conversões (CRM)</span>${igDeltaBadge(c.conversions.delta_pct)}</div>
        <div class="ig-kpi-val">${n0(c.conversions.cur)}<small>de ${n0(c.new_leads.cur)} novos</small></div>
        <div class="ig-kpi-sub">${c.cohort_conversion_rate.pct != null ? `${n1(c.cohort_conversion_rate.pct)}% da safra convertida` : 'Sem novos contatos no período'}</div>
      </a>
      ${finCard}
    </div>

    ${igRenderRadar(d)}

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Evolução da base ativa</h3><span class="muted xs">últimos 6 meses</span></div>
        <div id="ig-ch-base" style="margin-top:8px"></div>
        <div class="ig-table-scroll" style="margin-top:10px">
          <table class="ig-table"><thead><tr><th>Mês</th><th class="num">Entradas</th><th class="num">Saídas</th><th class="num">Saldo</th><th class="num">Base ativa</th></tr></thead>
          <tbody>${p.base_evolution.map(b => `<tr><td>${esc(b.label)}</td><td class="num">+${b.new_students}</td><td class="num">${b.exits ? '-' + b.exits : '0'}</td><td class="num">${b.net > 0 ? '+' + b.net : b.net}</td><td class="num"><b>${b.active_cohort}</b></td></tr>`).join('')}</tbody></table>
        </div>
      </section>
      <section class="card">
        <div class="row between"><h3>Presenças por semana</h3><span class="muted xs">12 semanas</span></div>
        <div id="ig-ch-week" style="margin-top:8px"></div>
        <p class="muted xs" style="margin:10px 0 0">${esc(d.definitions.avg_attendance_per_lesson)}</p>
      </section>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Atenção prioritária (retenção)</h3><a class="link" href="#inteligencia/retencao">Ver todos (${d.retention.watchlist.length})</a></div>
        <div class="list" style="margin-top:8px">${d.retention.watchlist.slice(0, 6).map(w => `<a class="item" href="#aluno/${esc(w.id)}">
          <div class="avatar">${esc(initials(w.name))}</div>
          <div class="grow"><b class="small">${esc(w.name)}</b><div class="muted xs">${esc(w.reasons.join(' · '))}</div></div>
          <span class="tag warn">Ver ficha</span>
        </a>`).join('') || '<div class="empty">Nenhum aluno ativo nos critérios de alerta de retenção.</div>'}</div>
      </section>
      <section class="card">
        <div class="row between"><h3>Eventos publicados próximos</h3><a class="link" href="#eventos">Gerenciar eventos</a></div>
        <div class="list" style="margin-top:8px">${p.upcoming_events.map(e => `<a class="item" href="#evento/${esc(e.id)}">
          <div class="grow"><b class="small">${esc(e.name)}</b><div class="muted xs">${sd(e.event_date)} às ${esc(e.start_time)} · ${esc(e.modality)}</div></div>
          <span class="tag">${e.registered_count}${e.max_participants ? '/' + e.max_participants : ''} inscr.</span>
        </a>`).join('') || '<div class="empty">Nenhum evento futuro publicado no momento.</div>'}</div>
      </section>
    </div>`;
}

function igRenderRetencao(d) {
  const r = d.retention;
  return `<div class="ig-note"><b>Critérios objetivos e auditáveis (sem escore opaco):</b> o Tatame sinaliza apenas fatos verificáveis na base — (1) ausência recente ≥ <b>${r.risk_days} dias</b> sem presença na chamada; (2) queda ≥ <b>50%</b> nas presenças em relação ao período anterior para alunos com pelo menos <b>3 aulas</b> no período anterior; e (3) <b>3 ou mais faltas consecutivas</b> em chamadas realizadas da turma matriculada.</div>
    <div class="ig-kpis">
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Permanência da base</span><span class="ig-delta">${r.cohort_retention.retained}/${r.cohort_retention.base_start}</span></div>
        <div class="ig-kpi-val">${r.cohort_retention.pct != null ? `${n1(r.cohort_retention.pct)}%` : '–'}</div>
        <div class="ig-kpi-sub">${esc(d.definitions.cohort_retention_pct)}</div>
      </div>
      <a class="ig-kpi" href="#acompanhamento">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Sem presença (${r.risk_days}+ dias)</span><span class="ig-delta down">ausência</span></div>
        <div class="ig-kpi-val">${n0(r.no_recent_attendance.total)}</div>
        <div class="ig-kpi-sub">14–29d: ${r.no_recent_attendance.buckets.d14_29} · 30–59d: ${r.no_recent_attendance.buckets.d30_59} · 60+d: ${r.no_recent_attendance.buckets.d60_plus}</div>
      </a>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Queda de frequência ≥ 50%</span><span class="ig-delta down">mín. 3 ant.</span></div>
        <div class="ig-kpi-val">${n0(r.frequency_drop.total)}</div>
        <div class="ig-kpi-sub">Comparativo direto entre o período atual e o anterior</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">3+ faltas seguidas na turma</span><span class="ig-delta">inativ.: ${r.cancellations_comparison.cur_inactivations}</span></div>
        <div class="ig-kpi-val">${n0(r.consecutive_absences.total)}</div>
        <div class="ig-kpi-sub">Matrículas canceladas no período: ${r.cancellations_comparison.cur_enrollment_cancels} (ant.: ${r.cancellations_comparison.prev_enrollment_cancels})</div>
      </div>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Saídas e inativações por mês</h3><span class="muted xs">6 meses</span></div>
        <div id="ig-ch-ret" style="margin-top:8px"></div>
      </section>
      <section class="card">
        <div class="row between"><h3>Queda acentuada de frequência</h3><span class="muted xs">${r.frequency_drop.items.length} aluno(s)</span></div>
        <div class="list" style="margin-top:8px">${r.frequency_drop.items.slice(0, 12).map(x => `<a class="item" href="#aluno/${esc(x.id)}">
          <div class="grow"><b class="small">${esc(x.name)}</b><div class="muted xs">${x.prev_attendances} aulas ant. → ${x.cur_attendances} no período · última: ${x.last_attendance ? sd(x.last_attendance) : 'nunca'}</div></div>
          <span class="tag warn">-${x.drop_pct}%</span>
        </a>`).join('') || '<div class="empty">Nenhum aluno com queda ≥ 50% (com amostra mínima de 3 aulas no período anterior).</div>'}</div>
      </section>
    </div>

    <section class="card" style="margin-bottom:14px">
      <div class="row between"><h3>Lista acionável de acompanhamento (${r.watchlist.length})</h3><div class="row" style="gap:8px"><a class="btn ghost sm" href="#acompanhamento">Abrir CRM Retenção</a><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'retencao' })}" download>${I('download', 14)} CSV Retenção</a></div></div>
      <div class="ig-table-scroll" style="margin-top:10px">
        ${r.watchlist.length ? `<table class="ig-table"><thead><tr><th>Aluno</th><th>Faixa</th><th>Critérios identificados</th><th>Última presença</th><th>Último contato CRM</th><th class="num">Tarefas abertas</th></tr></thead>
        <tbody>${r.watchlist.map(w => `<tr>
          <td><a href="#aluno/${esc(w.id)}">${esc(w.name)}</a></td>
          <td>${cap(w.belt)}${w.degrees ? ` · ${w.degrees}º` : ''}</td>
          <td>${esc(w.reasons.join(' · '))}</td>
          <td>${w.last_attendance ? sd(w.last_attendance) : 'Nunca treinou'}</td>
          <td>${w.last_crm_at ? sd(w.last_crm_at.slice(0, 10)) : 'Sem registro'}</td>
          <td class="num">${w.open_tasks}</td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">Todos os alunos ativos estão com frequência regular.</div>'}
      </div>
    </section>`;
}

function igRenderFrequencia(d) {
  const a = d.attendance;
  return `<div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Evolução semanal de presenças</h3><span class="muted xs">12 semanas</span></div>
        <div id="ig-ch-fweek" style="margin-top:8px"></div>
      </section>
      <section class="card">
        <div class="row between"><h3>Média de alunos por aula (mensal)</h3><span class="muted xs">6 meses</span></div>
        <div id="ig-ch-fmon" style="margin-top:8px"></div>
      </section>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Frequência por modalidade</h3><span class="muted xs">no período</span></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          ${a.by_modality.length ? `<table class="ig-table"><thead><tr><th>Modalidade</th><th class="num">Aulas</th><th class="num">Presenças</th><th class="num">Média/aula</th><th class="num">Part. %</th></tr></thead>
          <tbody>${a.by_modality.map(m => `<tr><td>${esc(MOD[m.modality] || m.modality)}</td><td class="num">${m.lessons_count}</td><td class="num">${m.total_present}</td><td class="num"><b>${n1(m.avg_present)}</b></td><td class="num">${n1(m.share_pct)}%</td></tr>`).join('')}</tbody></table>`
            : '<div class="empty">Sem aulas com chamada no período.</div>'}
        </div>
      </section>
      <section class="card">
        <div class="row between"><h3>Frequência por professor</h3><span class="muted xs">no período</span></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          ${a.by_instructor.length ? `<table class="ig-table"><thead><tr><th>Professor</th><th class="num">Aulas</th><th class="num">Presenças</th><th class="num">Média/aula</th><th class="num">Turmas</th></tr></thead>
          <tbody>${a.by_instructor.map(i => `<tr><td>${esc(i.name)}</td><td class="num">${i.lessons_count}</td><td class="num">${i.total_present}</td><td class="num"><b>${n1(i.avg_present)}</b></td><td class="num">${i.active_classes}</td></tr>`).join('')}</tbody></table>`
            : '<div class="empty">Sem aulas registradas por professor no período.</div>'}
        </div>
      </section>
    </div>

    ${a.consecutive_absences.length ? `<section class="card" style="margin-bottom:14px">
      <div class="row between"><h3>Faltas consecutivas em turmas matriculadas (3+ chamadas)</h3><span class="muted xs">${a.consecutive_absences.length} ocorrência(s)</span></div>
      <div class="list" style="margin-top:8px">${a.consecutive_absences.slice(0, 15).map(x => `<div class="item">
        <div class="grow"><a href="#aluno/${esc(x.student_id)}" style="color:inherit;text-decoration:none"><b>${esc(x.student_name)}</b></a>
          <div class="muted xs"><a class="link" href="#turma/${esc(x.class_id)}">${esc(x.class_name)}</a> · última presença: ${x.last_attendance ? sd(x.last_attendance) : 'nunca'}</div></div>
        <span class="tag warn">${x.consecutive_misses} faltas seguidas</span>
      </div>`).join('')}</div>
    </section>` : ''}

    <section class="card">
      <div class="row between"><h3>Frequência individual dos alunos ativos</h3><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'frequencia' })}" download>${I('download', 14)} CSV Frequência</a></div>
      <div class="ig-table-scroll" style="margin-top:10px">
        ${a.by_student.length ? `<table class="ig-table"><thead><tr><th>Aluno</th><th>Faixa</th><th class="num">No período</th><th class="num">Anterior</th><th class="num">Saldo</th><th class="num">Média/sem</th><th>Última aula</th></tr></thead>
        <tbody>${a.by_student.slice(0, 60).map(s => `<tr>
          <td><a href="#aluno/${esc(s.id)}">${esc(s.name)}</a></td>
          <td>${cap(s.belt)}${s.degrees ? ` · ${s.degrees}º` : ''}</td>
          <td class="num"><b>${s.cur_count}</b></td>
          <td class="num">${s.prev_count}</td>
          <td class="num">${s.delta > 0 ? '+' + s.delta : s.delta}</td>
          <td class="num">${n1(s.weekly_avg)}</td>
          <td>${s.last_attendance ? sd(s.last_attendance) : 'Nunca'}</td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">Nenhum aluno ativo neste escopo.</div>'}
      </div>
    </section>`;
}

function igRenderTurmas(d) {
  const c = d.classes, s = c.summary;
  return `<div class="ig-kpis">
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Taxa de ocupação</span><span class="ig-delta">${s.active_classes} turmas</span></div>
        <div class="ig-kpi-val">${s.occupancy_pct != null ? `${n1(s.occupancy_pct)}%` : 'Livre'}</div>
        <div class="ig-kpi-sub">${s.total_enrolled} matrículas ativas · capacidade ${s.total_capacity || 'livre'}</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Vagas disponíveis</span><span class="ig-delta up">abertas</span></div>
        <div class="ig-kpi-val">${n0(s.available_spots)}</div>
        <div class="ig-kpi-sub">Em ${s.classes_with_capacity} turma(s) com limite definido</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Turmas lotadas</span><span class="ig-delta ${s.full_count ? 'down' : ''}">fila: ${s.waitlist_total}</span></div>
        <div class="ig-kpi-val">${n0(s.full_count)}</div>
        <div class="ig-kpi-sub">${s.waitlist_total} aluno(s) aguardando vaga na lista de espera</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Baixa ocupação (&lt; 40%)</span><span class="ig-delta">ociosas</span></div>
        <div class="ig-kpi-val">${n0(s.low_occupancy_count)}</div>
        <div class="ig-kpi-sub">Turmas com capacidade ≥ 4 e ocupação inferior a 40%</div>
      </div>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Comparativo por faixa de horário</h3><span class="muted xs">matrículas e média</span></div>
        <div id="ig-ch-tband" style="margin-top:8px"></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          <table class="ig-table"><thead><tr><th>Faixa</th><th class="num">Turmas</th><th class="num">Matrículas</th><th class="num">Ocupação</th><th class="num">Média/aula</th></tr></thead>
          <tbody>${c.by_time_band.map(b => `<tr><td>${esc(b.label)}</td><td class="num">${b.classes_count}</td><td class="num">${b.enrolled_count}</td><td class="num">${b.occupancy_pct != null ? n1(b.occupancy_pct) + '%' : 'Livre'}</td><td class="num">${n1(b.avg_present)}</td></tr>`).join('')}</tbody></table>
        </div>
      </section>
      <section class="card">
        <div class="row between"><h3>Comparativo por modalidade</h3><span class="muted xs">turmas ativas</span></div>
        <div id="ig-ch-tmod" style="margin-top:8px"></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          <table class="ig-table"><thead><tr><th>Modalidade</th><th class="num">Turmas</th><th class="num">Matrículas</th><th class="num">Ocupação</th><th class="num">Fila</th></tr></thead>
          <tbody>${c.by_modality.map(m => `<tr><td>${esc(MOD[m.modality] || m.modality)}</td><td class="num">${m.classes_count}</td><td class="num">${m.enrolled_count}</td><td class="num">${m.occupancy_pct != null ? n1(m.occupancy_pct) + '%' : 'Livre'}</td><td class="num">${m.waitlist_count}</td></tr>`).join('')}</tbody></table>
        </div>
      </section>
    </div>

    <section class="card">
      <div class="row between"><h3>Mapa completo de turmas (${c.items.length})</h3><div class="row" style="gap:8px"><a class="btn ghost sm" href="#turmas">Gerenciar turmas</a><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'turmas' })}" download>${I('download', 14)} CSV Turmas</a></div></div>
      <div class="ig-table-scroll" style="margin-top:10px">
        ${c.items.length ? `<table class="ig-table"><thead><tr><th>Turma</th><th>Dia / Hora</th><th>Modalidade</th><th>Professor</th><th class="num">Matrículas</th><th>Ocupação</th><th class="num">Espera</th><th class="num">Média/aula</th></tr></thead>
        <tbody>${c.items.map(t => `<tr>
          <td><a href="#turma/${esc(t.id)}">${esc(t.name)}</a></td>
          <td>${WDS[t.weekday]} · ${esc(t.start_time)}–${esc(t.end_time)}</td>
          <td>${esc(MOD[t.modality] || t.modality)}</td>
          <td>${esc(t.instructor_name || '–')}</td>
          <td class="num"><b>${t.enrolled_count}</b>${t.max_capacity != null ? '/' + t.max_capacity : ''}</td>
          <td>${t.occupancy_pct != null ? `<div class="row" style="gap:6px"><div class="ig-occ-bar ${t.state === 'full' ? 'full' : t.state === 'low' ? 'low' : ''}"><i style="width:${Math.min(100, t.occupancy_pct)}%"></i></div><span class="xs">${n1(t.occupancy_pct)}%</span></div>` : '<span class="muted xs">Livre</span>'}</td>
          <td class="num">${t.waitlist_count ? `<span class="tag warn">${t.waitlist_count}</span>` : '0'}</td>
          <td class="num">${n1(t.avg_present)} (${t.lessons_held} a.)</td>
        </tr>`).join('')}</tbody></table>` : '<div class="empty">Nenhuma turma ativa encontrada para os filtros atuais.</div>'}
      </div>
    </section>`;
}

function igRenderComercial(d) {
  const c = d.commercial, k = c.kpis;
  return `<div class="ig-kpis">
      <a class="ig-kpi" href="#interessados">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Novos contatos</span>${igDeltaBadge(k.new_leads.delta_pct)}</div>
        <div class="ig-kpi-val">${n0(k.new_leads.cur)}<small>ant.: ${n0(k.new_leads.prev)}</small></div>
        <div class="ig-kpi-sub">Interessados cadastrados no período</div>
      </a>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Conversões no período</span>${igDeltaBadge(k.conversions.delta_pct)}</div>
        <div class="ig-kpi-val">${n0(k.conversions.cur)}<small>ant.: ${n0(k.conversions.prev)}</small></div>
        <div class="ig-kpi-sub">Taxa fechados (ganhos ÷ encerrados): ${k.closed_win_rate.pct != null ? n1(k.closed_win_rate.pct) + '%' : '–'}</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Conversão da safra</span><span class="ig-delta">${k.cohort_conversion_rate.converted}/${k.cohort_conversion_rate.total}</span></div>
        <div class="ig-kpi-val">${k.cohort_conversion_rate.pct != null ? `${n1(k.cohort_conversion_rate.pct)}%` : '–'}</div>
        <div class="ig-kpi-sub">${esc(d.definitions.cohort_conversion_pct)}</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Tempo médio até matrícula</span><span class="ig-delta">amostra: ${k.avg_conversion_days.sample_size}</span></div>
        <div class="ig-kpi-val">${k.avg_conversion_days.days != null ? `${n1(k.avg_conversion_days.days)}<small>dias</small>` : 'Sem amostra'}</div>
        <div class="ig-kpi-sub">${k.avg_conversion_days.median_days != null ? `Mediana: ${n1(k.avg_conversion_days.median_days)} dias` : 'Nenhuma conversão com datas no período'}</div>
      </div>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Funil comercial atual</h3><a class="link" href="#interessados">Abrir funil</a></div>
        <div id="ig-ch-funnel" style="margin-top:8px"></div>
      </section>
      <section class="card">
        <div class="row between"><h3>Desempenho por origem</h3><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'comercial' })}" download>${I('download', 14)} CSV Comercial</a></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          ${c.by_source.length ? `<table class="ig-table"><thead><tr><th>Origem</th><th class="num">Novos</th><th class="num">Ant.</th><th class="num">Conv.</th><th class="num">Taxa %</th></tr></thead>
          <tbody>${c.by_source.map(s => `<tr><td>${esc(IG_SRC_LABEL[s.source] || s.source)}</td><td class="num"><b>${s.leads_cur}</b></td><td class="num">${s.leads_prev}</td><td class="num">${s.converted_cur}</td><td class="num">${s.conversion_pct != null ? n1(s.conversion_pct) + '%' : '–'}</td></tr>`).join('')}</tbody></table>`
            : '<div class="empty">Sem novos contatos registrados no período atual ou anterior.</div>'}
        </div>
        ${c.lost_reasons.length ? `<div style="margin-top:12px"><div class="muted xs" style="margin-bottom:6px"><b>Motivos de perda no período</b></div>
          <div class="chips">${c.lost_reasons.map(r => `<span class="tag">${esc(r.label)}: <b>${r.count}</b></span>`).join('')}</div></div>` : ''}
      </section>
    </div>

    <section class="card">
      <div class="row between"><h3>Contatos em aberto sem acompanhamento há 7+ dias (${c.unattended_leads.length})</h3><a class="link" href="#acompanhamento">Ver tarefas</a></div>
      <div class="list" style="margin-top:8px">${c.unattended_leads.map(l => `<a class="item" href="#interessado/${esc(l.id)}">
        <div class="grow"><b class="small">${esc(l.name)}</b><div class="muted xs">Etapa: ${esc(l.stage_name)} · Origem: ${esc(IG_SRC_LABEL[l.source] || l.source || 'Não informada')}${l.owner_name ? ` · Resp.: ${esc(l.owner_name)}` : ''}</div></div>
        <span class="tag warn">${l.days_without_followup}d sem contato</span>
      </a>`).join('') || '<div class="empty">Todos os contatos em aberto possuem acompanhamento recente ou tarefa ativa.</div>'}</div>
    </section>`;
}

function igRenderFinanceiro(d) {
  const fin = d.financial;
  if (!fin.available) {
    return `<div class="card empty" style="padding:28px 20px">
      <b>Módulo Financeiro ainda não integrado neste banco</b>
      <p class="muted small" style="max-width:520px;margin:8px auto 0">Esta central consome diretamente as tabelas oficiais de mensalidades, recebimentos e despesas (<code>fin_charges</code>, <code>fin_payments</code> e <code>fin_expenses</code>) sem duplicar regras nem inventar estimativas. Assim que a frente Financeira estiver unificada na mesma base, os indicadores de receita, inadimplência e resultado líquido aparecerão automaticamente aqui.</p>
    </div>`;
  }
  const cur = fin.current, del = fin.delinquency;
  const f = IG.filters || {};
  const scopeBanner = (f.modality || f.class_id || f.instructor_id)
    ? `<div class="ig-note" data-ig-fin-scope="1"><b>Escopo consolidado da academia:</b> mensalidades, recebimentos e despesas são vinculados ao aluno e ao caixa geral (não a uma turma, modalidade ou professor isolado); os indicadores abaixo refletem toda a academia no período selecionado.</div>`
    : '';
  return `${scopeBanner}<div class="ig-kpis">
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Receita recebida</span>${igDeltaBadge(fin.deltas.received_pct)}</div>
        <div class="ig-kpi-val">${igBrl(cur.received_cents)}</div>
        <div class="ig-kpi-sub">${cur.payments_count} pagamento(s) confirmado(s) no período</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Receita prevista</span>${igDeltaBadge(fin.deltas.expected_pct)}</div>
        <div class="ig-kpi-val">${igBrl(cur.expected_cents)}</div>
        <div class="ig-kpi-sub">Em aberto do período: ${igBrl(cur.open_cents)} (${cur.charges_count} cobr.)</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Inadimplência atual</span><span class="ig-delta ${del.overdue_cents > 0 ? 'down' : 'up'}">${n1(del.delinquency_pct)}%</span></div>
        <div class="ig-kpi-val">${igBrl(del.overdue_cents)}</div>
        <div class="ig-kpi-sub">${del.overdue_students} aluno(s) · ${del.overdue_charges} cobrança(s) vencida(s)</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Resultado líquido</span><span class="ig-delta ${cur.result_cents >= 0 ? 'up' : 'down'}">${fin.active_subscriptions} planos</span></div>
        <div class="ig-kpi-val">${igBrl(cur.result_cents)}</div>
        <div class="ig-kpi-sub">Despesas pagas: ${igBrl(cur.expenses_paid_cents)} (prev.: ${igBrl(cur.expenses_due_cents)})</div>
      </div>
    </div>

    <section class="card">
      <div class="row between"><h3>Evolução financeira mensal (6 meses)</h3><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'financeiro' })}" download>${I('download', 14)} CSV Financeiro</a></div>
      <div id="ig-ch-fin" style="margin-top:8px"></div>
      <div class="ig-table-scroll" style="margin-top:10px">
        <table class="ig-table"><thead><tr><th>Competência</th><th class="num">Recebido</th><th class="num">Previsto</th><th class="num">Despesas pagas</th><th class="num">Resultado</th></tr></thead>
        <tbody>${fin.monthly_series.map(m => `<tr><td>${esc(m.label)}</td><td class="num"><b>${igBrl(m.received_cents)}</b></td><td class="num">${igBrl(m.expected_cents)}</td><td class="num">${igBrl(m.expenses_cents)}</td><td class="num">${igBrl(m.result_cents)}</td></tr>`).join('')}</tbody></table>
      </div>
    </section>`;
}

function igRenderEventos(d) {
  const ev = d.events;
  if (!ev.available || !ev.summary) {
    return `<div class="card empty">Módulo de Eventos e Campeonatos sem dados disponíveis.</div>`;
  }
  const s = ev.summary, md = s.medals;
  return `<div class="ig-kpis">
      <a class="ig-kpi" href="#eventos">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Eventos analisados</span><span class="ig-delta">${ev.period_scoped ? 'no período' : 'histórico'}</span></div>
        <div class="ig-kpi-val">${n0(s.total_events)}</div>
        <div class="ig-kpi-sub">${s.published_events} publicado(s) · ${s.closed_events} encerrado(s)</div>
      </a>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Inscrições confirmadas</span><span class="ig-delta">${s.unique_participants} alunos</span></div>
        <div class="ig-kpi-val">${n0(s.registrations)}</div>
        <div class="ig-kpi-sub">${s.waitlist_count} na lista de espera</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Comparecimento (check-in)</span><span class="ig-delta">${s.checked_in_count}/${s.registrations}</span></div>
        <div class="ig-kpi-val">${s.attendance_rate_pct != null ? `${n1(s.attendance_rate_pct)}%` : '–'}</div>
        <div class="ig-kpi-sub">Participantes com presença confirmada</div>
      </div>
      <div class="ig-kpi">
        <div class="ig-kpi-top"><span class="ig-kpi-lbl">Total de pódios</span><span class="ig-delta up">+${md.participated} part.</span></div>
        <div class="ig-kpi-val">${n0(md.total_podium)}</div>
        <div class="ig-kpi-sub">Ouro: ${md.gold} · Prata: ${md.silver} · Bronze: ${md.bronze}</div>
      </div>
    </div>

    <div class="ig-medals" aria-label="Quadro de medalhas">
      <div class="ig-medal-box"><b style="color:#f5c451">${md.gold}</b><span>1º Lugar (Ouro)</span></div>
      <div class="ig-medal-box"><b style="color:#d6dde8">${md.silver}</b><span>2º Lugar (Prata)</span></div>
      <div class="ig-medal-box"><b style="color:#e29b67">${md.bronze}</b><span>3º Lugar (Bronze)</span></div>
      <div class="ig-medal-box"><b>${md.participated}</b><span>Participações</span></div>
    </div>

    <div class="ig-grid-2">
      <section class="card">
        <div class="row between"><h3>Participação por modalidade</h3><span class="muted xs">eventos</span></div>
        <div class="ig-table-scroll" style="margin-top:8px">
          ${ev.by_modality.length ? `<table class="ig-table"><thead><tr><th>Modalidade</th><th class="num">Eventos</th><th class="num">Inscritos</th><th class="num">Presentes</th><th class="num">Medalhas</th></tr></thead>
          <tbody>${ev.by_modality.map(m => `<tr><td>${esc(m.modality)}</td><td class="num">${m.events_count}</td><td class="num">${m.registrations}</td><td class="num">${m.checked_in}</td><td class="num"><b>${m.medals}</b></td></tr>`).join('')}</tbody></table>`
            : '<div class="empty">Nenhum evento registrado para as modalidades filtradas.</div>'}
        </div>
      </section>
      <section class="card">
        <div class="row between"><h3>Eventos e campeonatos (${ev.items.length})</h3><a class="btn sm" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type: 'eventos' })}" download>${I('download', 14)} CSV Eventos</a></div>
        <div class="list" style="margin-top:8px">${ev.items.slice(0, 12).map(e => `<a class="item" href="#evento/${esc(e.id)}">
          <div class="grow"><b class="small">${esc(e.name)}</b><div class="muted xs">${sd(e.event_date)} · ${esc(e.modality)} · ${IG_EV_STATUS[e.status] || e.status}</div></div>
          <span class="tag">${e.registered_count} inscr. · ${e.medals_count} med.</span>
        </a>`).join('') || '<div class="empty">Nenhum evento cadastrado.</div>'}</div>
      </section>
    </div>`;
}

function igRenderRelatorios(d) {
  const reports = [
    ['operacional', 'Resumo Operacional Executivo', 'Indicadores consolidados de alunos, saídas, aulas realizadas, frequência média e ocupação com variação percentual ante o período anterior.'],
    ['retencao', 'Retenção e Acompanhamento Prioritário', 'Lista acionável de alunos com ausência recente, queda de frequência ≥ 50% ou 3+ faltas consecutivas, com última presença e tarefas abertas.'],
    ['frequencia', 'Frequência Detalhada por Aluno', 'Contagem de presenças no período atual, período anterior, saldo, média semanal e total histórico de aulas de cada aluno ativo.'],
    ['turmas', 'Ocupação e Desempenho de Turmas', 'Mapa de todas as turmas ativas com dia, horário, professor, matriculados, capacidade, vagas disponíveis, fila de espera e média por aula.'],
    ['comercial', 'Aquisição Comercial e Conversão por Origem', 'Novos contatos no período vs período anterior, conversões da safra e taxa de conversão por canal de origem do CRM.'],
    ['eventos', 'Eventos, Presença e Medalhas', 'Histórico de eventos e campeonatos com inscritos, lista de espera, check-ins confirmados e medalhas registradas.']
  ];
  if (d.financial.available) {
    reports.push(['financeiro', 'Evolução Financeira Mensal', 'Série de 6 competências com receita recebida, receita prevista, despesas pagas e resultado líquido em reais.']);
  }
  reports.push(['radar', 'Radar da Academia (Ações Recomendadas)', 'Cruzamento executivo de alunos em risco (presença oficial), leads sem follow-up, itens de estoque crítico e situação financeira.']);

  return `<div class="ig-note"><b>Exportação segura e auditada:</b> todos os arquivos CSV respeitam exatamente os filtros selecionados acima, utilizam separador <code>;</code> com BOM UTF-8 (pronto para Excel/Planilhas), aplicam proteção contra injeção de fórmulas e registram evento na trilha de auditoria (<code>intelligence_exported</code>).</div>
    <div class="ig-rpt-list">
      ${reports.map(([type, title, desc]) => `<article class="ig-rpt-card">
        <div><h3>${esc(title)}</h3><p>${esc(desc)}</p></div>
        <div class="row between" style="margin-top:4px">
          <span class="muted xs">${sd(d.filters.from)} a ${sd(d.filters.to)}</span>
          <a class="btn sm" data-ig-csv="${type}" href="/api/intelligence/export.csv?${igBuildQuery(IG.filters, { type })}" download>${I('download', 14)} Baixar CSV</a>
        </div>
      </article>`).join('')}
    </div>
    <section class="card" style="margin-top:14px">
      <h3 style="margin-top:0">Dicionário transparente de fórmulas</h3>
      <div class="stack" style="gap:8px;font-size:12.5px">
        <div><b>Frequência média por aula:</b> <span class="muted">${esc(d.definitions.avg_attendance_per_lesson)}</span></div>
        <div><b>Taxa de ocupação das turmas:</b> <span class="muted">${esc(d.definitions.class_occupancy_pct)}</span></div>
        <div><b>Taxa de permanência da base:</b> <span class="muted">${esc(d.definitions.cohort_retention_pct)}</span></div>
        <div><b>Queda acentuada de frequência:</b> <span class="muted">${esc(d.definitions.frequency_drop)}</span></div>
        <div><b>Taxa de conversão da safra (CRM):</b> <span class="muted">${esc(d.definitions.cohort_conversion_pct)}</span></div>
      </div>
    </section>`;
}

function igMountCharts(d, tab) {
  if (!d || typeof Charts === 'undefined') return;
  if (tab === 'visao') {
    const cb = $('#ig-ch-base'), cw = $('#ig-ch-week');
    if (cb) Charts.line(cb, d.principal.base_evolution.map(b => ({ label: b.label, value: b.active_cohort, tip: `<b>${b.active_cohort} ativos</b> em ${b.label}<br>+${b.new_students} entrada(s) · -${b.exits} saída(s)` })), { zero: true, fmt: v => String(Math.round(v)), label: 'Evolução da base ativa' });
    if (cw) Charts.bars(cw, d.attendance.weekly_evolution.map(w => ({ label: w.label, value: w.present, tip: `<b>${w.present} presenças</b> · ${w.lessons} aulas (média ${n1(w.avg)})<br>semana ${w.label}` })), { empty: 'Sem chamadas registradas nas últimas 12 semanas', label: 'Presenças semanais' });
  } else if (tab === 'retencao') {
    const cr = $('#ig-ch-ret');
    if (cr) Charts.bars(cr, d.retention.cancellations_comparison.monthly.map(m => ({ label: m.label, value: m.exits, tip: `<b>${m.exits} saída(s)</b> · +${m.new_students} entrada(s) em ${m.label}` })), { color: 'var(--warn)', empty: 'Nenhuma inativação ou trancamento nos últimos 6 meses', label: 'Saídas mensais' });
  } else if (tab === 'frequencia') {
    const fw = $('#ig-ch-fweek'), fm = $('#ig-ch-fmon');
    if (fw) Charts.bars(fw, d.attendance.weekly_evolution.map(w => ({ label: w.label, value: w.present, tip: `<b>${w.present} presenças</b> · ${w.lessons} aulas` })), { empty: 'Sem chamadas registradas nas últimas 12 semanas' });
    if (fm) Charts.line(fm, d.attendance.monthly_comparison.map(m => ({ label: m.label, value: m.avg_per_lesson, tip: `<b>${n1(m.avg_per_lesson)} alunos/aula</b> (${m.present} presenças em ${m.lessons} aulas)` })), { zero: true, label: 'Média mensal por aula' });
  } else if (tab === 'turmas') {
    const tb = $('#ig-ch-tband'), tm = $('#ig-ch-tmod');
    if (tb) Charts.bars(tb, d.classes.by_time_band.map(b => ({ label: b.label.split(' ')[0], value: b.enrolled_count, tip: `<b>${b.enrolled_count} matrículas</b> · ${b.classes_count} turma(s) · ocupação ${b.occupancy_pct != null ? n1(b.occupancy_pct) + '%' : 'livre'}` })), { empty: 'Sem matrículas ativas por horário' });
    if (tm) Charts.bars(tm, d.classes.by_modality.map(m => ({ label: MOD[m.modality] || m.modality, value: m.enrolled_count, tip: `<b>${m.enrolled_count} matrículas</b> · ${m.classes_count} turma(s)` })), { empty: 'Sem matrículas ativas por modalidade' });
  } else if (tab === 'comercial') {
    const cf = $('#ig-ch-funnel');
    if (cf) Charts.bars(cf, d.commercial.funnel.map(st => ({ label: st.name.slice(0, 10), value: st.current_count, tip: `<b>${st.current_count} contato(s)</b> em ${esc(st.name)}` })), { empty: 'Funil comercial vazio' });
  } else if (tab === 'financeiro' && d.financial.available) {
    const cfin = $('#ig-ch-fin');
    if (cfin) Charts.bars(cfin, d.financial.monthly_series.map(m => ({ label: m.label, value: Math.round(m.received_cents / 100), tip: `<b>${igBrl(m.received_cents)}</b> recebidos<br>Despesas: ${igBrl(m.expenses_cents)} · Resultado: ${igBrl(m.result_cents)}` })), { fmt: v => 'R$' + Math.round(v), empty: 'Sem recebimentos nos últimos 6 meses' });
  }
}

VIEWS.inteligencia = sub => {
  if (!isAdmin()) {
    return { html: `<div class="top"><div><h1>Inteligência da Academia</h1></div></div><div class="card empty"><b>Acesso restrito ao administrador</b><p class="muted small">Os relatórios gerenciais consolidados são exclusivos da administração da academia.</p><div style="margin-top:12px"><a class="btn ghost sm" href="#painel">Voltar ao Painel</a></div></div>` };
  }
  if (sub && IG_TABS.some(([k]) => k === sub)) IG.tab = sub;
  else if (!sub) IG.tab = IG.tab || 'visao';

  igInitFilters();
  const q = igBuildQuery(IG.filters);
  if (IG.stale || !IG.data || IG.cacheKey !== q) igLoad();

  const d = IG.data;
  const tab = IG.tab;
  const tabsHtml = `<div class="tabs ig-tabs" role="tablist" aria-label="Áreas de inteligência">${IG_TABS.map(([k, l]) => `<button type="button" data-act="ig-tab" data-id="${k}" class="${tab === k ? 'on' : ''}" role="tab" aria-selected="${tab === k}">${l}</button>`).join('')}</div>`;

  let body = '';
  if (IG.err) {
    body = `<div class="card empty"><b>Não foi possível carregar os indicadores</b><p class="muted small">${esc(IG.err)}</p><div style="margin-top:12px"><button class="btn sm" data-act="ig-reload">Tentar novamente</button></div></div>`;
  } else if (!d) {
    body = `<div class="skeleton" style="height:110px;margin-bottom:12px"></div><div class="skeleton" style="height:220px"></div>`;
  } else if (tab === 'visao') body = igRenderVisao(d);
  else if (tab === 'retencao') body = igRenderRetencao(d);
  else if (tab === 'frequencia') body = igRenderFrequencia(d);
  else if (tab === 'turmas') body = igRenderTurmas(d);
  else if (tab === 'comercial') body = igRenderComercial(d);
  else if (tab === 'financeiro') body = igRenderFinanceiro(d);
  else if (tab === 'eventos') body = igRenderEventos(d);
  else body = igRenderRelatorios(d);

  return {
    html: `<div class="top"><div><h1>Inteligência da Academia</h1><div class="sub">Central gerencial para acompanhamento de retenção, ocupação, frequência e crescimento</div></div>
      <button type="button" class="btn ghost sm" data-act="ig-reload">${I('undo', 14)} Atualizar</button></div>
      ${igRenderFilterBar(d)}
      ${tabsHtml}
      <div id="ig-body">${body}</div>`,
    after() {
      const ff = $('#ig-filter-form');
      if (ff) {
        ff.onchange = e => {
          const t = e.target;
          if (!t || !t.name) return;
          if (t.name === 'from' || t.name === 'to') {
            const nf = ff.elements.from.value, nt = ff.elements.to.value;
            if (!nf || !nt || nf > nt) { toast('O início do período deve ser anterior ou igual ao fim.', 'error'); return; }
            IG.filters.preset = 'custom';
            IG.filters.from = nf;
            IG.filters.to = nt;
          } else {
            IG.filters[t.name] = t.value || '';
          }
          igSaveFilters();
          IG.stale = true;
          igLoad(true);
          render();
        };
      }
      if (d && !IG.err) igMountCharts(d, tab);
    }
  };
};

Object.assign(ACT, {
  'ig-tab': el => {
    const id = el.dataset.id || 'visao';
    IG.tab = id;
    const nextHash = id === 'visao' ? '#inteligencia' : '#inteligencia/' + id;
    if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
    render();
  },
  'ig-preset': el => {
    const p = el.dataset.id || '30d';
    const r = igPresetRange(p, S.today);
    IG.filters = { ...igInitFilters(), preset: p, from: r.from, to: r.to };
    igSaveFilters();
    IG.stale = true;
    igLoad(true);
    render();
  },
  'ig-reset': () => {
    const r = igPresetRange('30d', S.today);
    IG.filters = { preset: '30d', from: r.from, to: r.to, modality: '', class_id: '', instructor_id: '' };
    igSaveFilters();
    IG.stale = true;
    igLoad(true);
    render();
  },
  'ig-reload': () => {
    IG.stale = true;
    igLoad(true);
    render();
  }
});
