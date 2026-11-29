/* TATAME — Central de Comunicação e Automações (migração 015)
   Comunicados gerais, segmentados, individuais e programados; caixa interna da equipe;
   regras automáticas configuráveis e idempotentes; arquitetura real de provedores (Tatame, E-mail e WhatsApp). */
'use strict';

const CM_CAT = {
  aviso: 'Aviso geral',
  aula: 'Aula / treino',
  frequencia: 'Frequência',
  retencao: 'Retenção',
  evento: 'Evento / campeonato',
  horario: 'Mudança de horário',
  financeiro: 'Financeiro',
  boas_vindas: 'Boas-vindas',
  aniversario: 'Aniversário',
  equipe: 'Equipe interna',
  geral: 'Geral'
};
const CM_AUD = {
  students: 'Alunos',
  guardians: 'Responsáveis',
  students_and_guardians: 'Alunos e responsáveis',
  staff: 'Equipe da academia',
  individual: 'Individual (seleção direta)'
};
const CM_CH = {
  internal: 'Notificação Tatame',
  email: 'E-mail',
  whatsapp: 'WhatsApp'
};
const CM_CAMP_ST = {
  draft: ['Rascunho', ''],
  scheduled: ['Agendado', 'accent'],
  processing: ['Processando', 'warn'],
  completed: ['Concluído', 'good'],
  partial: ['Parcial', 'warn'],
  failed: ['Falhou', 'bad'],
  cancelled: ['Cancelado', '']
};
const CM_DELIV_ST = {
  queued: ['Na fila', ''],
  sent: ['Enviada', 'good'],
  delivered: ['Entregue', 'good'],
  read: ['Lida', 'good'],
  failed: ['Falha no provedor', 'bad'],
  blocked_unconfigured: ['Bloqueada (sem provedor)', 'warn'],
  skipped_no_contact: ['Sem contato válido', 'warn'],
  cancelled: ['Cancelada', '']
};
const CM_PROV_LABELS = {
  tatame: 'Interno Tatame',
  none: 'Desativado',
  resend: 'Resend API (HTTPS)',
  smtp_relay: 'Relay SMTP HTTPS',
  whatsapp_cloud: 'WhatsApp Cloud API (Meta)',
  webhook_https: 'Webhook HTTPS autenticado'
};

P.send = '<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4z"/>';
P.bell = '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>';

const CM = {
  tab: 'visao',
  ov: null, ovErr: '', ovLoading: false,
  hist: null, histErr: '', histLoading: false,
  hf: { q: '', category: 'todas', status: 'todos', channel: 'todos' },
  detail: null, detailId: null, detailErr: '',
  autos: null, autosErr: '', autosLoading: false,
  inbox: null, inboxFilter: 'todas',
  provs: null,
  stuHist: new Map(),
  seq: 0,
  pvSeq: 0,
  pvTimer: 0,
  preview: null,
  pvLoading: false,
  compose: null
};

function cmDefaultCompose() {
  return {
    title: '',
    body: '',
    category: 'aviso',
    audience_type: 'students',
    channels: new Set(['internal']),
    schedule_mode: 'now',
    scheduled_for: '',
    log_crm: true,
    confirm_mass: false,
    pickerQ: '',
    segment: {
      student_status: 'ativo',
      class_id: '',
      modality: '',
      instructor_id: '',
      enrollment_status: '',
      event_id: '',
      event_reg_status: 'registered',
      financial_overdue: false,
      staff_role: 'todos',
      student_ids: new Set(),
      staff_ids: new Set()
    }
  };
}

function cmResetCompose(preset = null) {
  const c = cmDefaultCompose();
  if (preset) {
    if (preset.category) c.category = preset.category;
    if (preset.audience_type) c.audience_type = preset.audience_type;
    if (preset.schedule_mode) c.schedule_mode = preset.schedule_mode;
    if (preset.title) c.title = preset.title;
    if (preset.body) c.body = preset.body;
    if (preset.student_id) {
      c.audience_type = 'individual';
      c.segment.student_ids.add(preset.student_id);
    }
    if (preset.class_id) c.segment.class_id = preset.class_id;
  }
  CM.compose = c;
  CM.preview = null;
}

function cmOnNav() {
  const [r, id] = route();
  if (r === 'comunicacao') {
    CM.ov = null; CM.ovErr = '';
    if (!CM.compose) cmResetCompose();
  }
  if (r === 'comunicado' && CM.detailId !== id) {
    CM.detail = null; CM.detailId = id; CM.detailErr = '';
  }
  if (r === 'aluno' && id) CM.stuHist.delete(id);
}

const cmFmtStamp = iso => iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';
const cmFmtLocal = loc => {
  if (!loc) return '–';
  const [d, t] = String(loc).split('T');
  return d && t ? `${sd(d)} às ${t}` : loc;
};

// Seção compacta no Painel administrativo
function cmDashSection() {
  if (!CM.ov && !CM.ovLoading && !CM.ovErr) {
    CM.ovLoading = true;
    api('GET', '/api/comm/overview').then(r => { CM.ov = r; CM.ovLoading = false; const el = $('#cm-dash-body'); if (el) el.innerHTML = cmDashBody(); })
      .catch(e => { CM.ovLoading = false; if (e.status !== 401 && e.status !== 501) CM.ovErr = e.message; const el = $('#cm-dash-body'); if (el) el.innerHTML = cmDashBody(); });
  }
  return `<section class="cm-dash-box" id="cm-dash" style="--o:1" aria-label="Comunicação e automações">
    <div class="section-title"><h2>Comunicação e automações</h2><a class="link" href="#comunicacao">Abrir central</a></div>
    <div id="cm-dash-body">${cmDashBody()}</div>
  </section>`;
}
function cmDashBody() {
  if (CM.ovErr) return `<p class="muted small">${esc(CM.ovErr)}</p>`;
  if (!CM.ov) return '<div class="skeleton" style="height:58px"></div>';
  const k = CM.ov.kpis;
  return `<div class="card tight">
    <div class="row between" style="gap:8px;flex-wrap:wrap">
      <div class="small"><b>${k.sent_30d}</b> envios em 30d · <b>${k.read_rate_30d}%</b> lidos${k.scheduled_pending ? ` · <span style="color:var(--accent-fg)">${k.scheduled_pending} agendado${k.scheduled_pending === 1 ? '' : 's'}</span>` : ''}${k.unread_inbox ? ` · <b style="color:var(--warn)">${k.unread_inbox} na sua caixa</b>` : ''}</div>
      <div class="row" style="gap:6px"><button class="btn ghost sm" data-act="cm-go-new">${I('plus', 14)} Mensagem</button><a class="btn sm" href="#comunicacao">Central</a></div>
    </div>
    <div class="muted xs" style="margin-top:6px">${k.active_automations} regra${k.active_automations === 1 ? '' : 's'} automática${k.active_automations === 1 ? '' : 's'} ativa${k.active_automations === 1 ? '' : 's'} · ${CM.ov.followups.length} aluno${CM.ov.followups.length === 1 ? '' : 's'} pedindo acompanhamento de frequência.</div>
  </div>`;
}

// =====================================================================
// Carregamento de dados da Central
// =====================================================================
async function cmLoadOverview(force = false) {
  if (CM.ov && !force) return;
  CM.ovLoading = true; CM.ovErr = '';
  try { CM.ov = await api('GET', '/api/comm/overview'); }
  catch (e) { if (e.status !== 401) CM.ovErr = e.message; }
  finally { CM.ovLoading = false; }
  if (route()[0] === 'comunicacao') render();
}

async function cmLoadHistory() {
  const seq = ++CM.seq;
  CM.histLoading = true; CM.histErr = '';
  const p = new URLSearchParams();
  if (CM.hf.q.trim()) p.set('q', CM.hf.q.trim());
  if (CM.hf.category !== 'todas') p.set('category', CM.hf.category);
  if (CM.hf.status !== 'todos') p.set('status', CM.hf.status);
  if (CM.hf.channel !== 'todos') p.set('channel', CM.hf.channel);
  try {
    const r = await api('GET', '/api/comm/campaigns?' + p.toString());
    if (seq !== CM.seq) return;
    CM.hist = r.items;
  } catch (e) {
    if (seq !== CM.seq || e.status === 401) return;
    CM.histErr = e.message;
  } finally {
    if (seq === CM.seq) CM.histLoading = false;
  }
  const box = $('#cm-hist-results');
  if (box) box.innerHTML = cmRenderHistoryList();
  else if (route()[0] === 'comunicacao' && CM.tab === 'historico') render();
}

async function cmLoadAutomations(force = false) {
  if (CM.autos && !force) return;
  CM.autosLoading = true; CM.autosErr = '';
  try { CM.autos = await api('GET', '/api/comm/automations'); }
  catch (e) { if (e.status !== 401) CM.autosErr = e.message; }
  finally { CM.autosLoading = false; }
  if (route()[0] === 'comunicacao' && CM.tab === 'automacoes') render();
}

async function cmLoadInboxAndProviders() {
  try {
    const [ib, pv] = await Promise.all([api('GET', '/api/comm/inbox'), api('GET', '/api/comm/providers')]);
    CM.inbox = ib;
    CM.provs = pv;
  } catch (e) {
    if (e.status !== 401) toast(e.message, 'error');
  }
  if (route()[0] === 'comunicacao' && CM.tab === 'caixa') render();
}

function cmBuildComposePayload() {
  if (!CM.compose) cmResetCompose();
  const c = CM.compose, s = c.segment;
  const seg = {};
  if (c.audience_type === 'staff') {
    if (s.staff_role && s.staff_role !== 'todos') seg.staff_role = s.staff_role;
  } else if (c.audience_type === 'individual') {
    if (s.student_ids.size) seg.student_ids = [...s.student_ids];
    if (s.staff_ids.size) seg.staff_ids = [...s.staff_ids];
  } else {
    seg.student_status = s.student_status || 'ativo';
    if (s.class_id) seg.class_id = s.class_id;
    if (s.modality) seg.modality = s.modality;
    if (s.instructor_id) seg.instructor_id = s.instructor_id;
    if (s.enrollment_status) seg.enrollment_status = s.enrollment_status;
    if (s.event_id) {
      seg.event_id = s.event_id;
      seg.event_reg_status = s.event_reg_status || 'registered';
    }
    if (s.financial_overdue) seg.financial_overdue = true;
  }
  return {
    title: c.title,
    body: c.body,
    category: c.category,
    audience_type: c.audience_type,
    channels: [...c.channels],
    segment: seg,
    log_crm: c.log_crm,
    confirm_mass: c.confirm_mass,
    scheduled_for: c.schedule_mode === 'later' ? (c.scheduled_for || null) : null
  };
}

async function cmRefreshPreview() {
  const seq = ++CM.pvSeq;
  CM.pvLoading = true;
  const box = $('#cm-pv-box');
  if (box) box.style.opacity = '0.7';
  try {
    const p = cmBuildComposePayload();
    const r = await api('POST', '/api/comm/segment-preview', {
      audience_type: p.audience_type,
      channels: p.channels,
      segment: p.segment,
      title: p.title,
      body: p.body
    });
    if (seq !== CM.pvSeq) return;
    CM.preview = r;
  } catch (e) {
    if (seq !== CM.pvSeq) return;
    CM.preview = { error: e.message };
  } finally {
    if (seq === CM.pvSeq) CM.pvLoading = false;
  }
  const el = $('#cm-pv-box');
  if (el) { el.style.opacity = '1'; el.innerHTML = cmRenderPreviewInner(); }
}

function cmSchedulePreview() {
  clearTimeout(CM.pvTimer);
  CM.pvTimer = setTimeout(cmRefreshPreview, 180);
}

// =====================================================================
// Renderização das abas da Central (#comunicacao)
// =====================================================================
VIEWS.comunicacao = () => {
  if (!CM.compose) cmResetCompose();
  if (!CM.ov && !CM.ovLoading && !CM.ovErr) cmLoadOverview();
  if (CM.tab === 'historico' && !CM.hist && !CM.histLoading) cmLoadHistory();
  if (CM.tab === 'automacoes' && !CM.autos && !CM.autosLoading) cmLoadAutomations();
  if (CM.tab === 'caixa' && !CM.inbox) cmLoadInboxAndProviders();

  const unreadBadge = CM.ov && CM.ov.kpis.unread_inbox ? ` <span class="num" style="color:var(--warn)">(${CM.ov.kpis.unread_inbox})</span>` : '';
  const schedBadge = CM.ov && CM.ov.kpis.scheduled_pending ? ` <span class="muted num">${CM.ov.kpis.scheduled_pending}</span>` : '';
  const tabs = [
    ['visao', 'Painel'],
    ['nova', 'Nova mensagem'],
    ['historico', 'Histórico'],
    ['agendados', `Agendados${schedBadge}`],
    ['automacoes', 'Automações'],
    ['caixa', `Caixa e Canais${unreadBadge}`]
  ];

  let bodyHtml = '';
  if (CM.tab === 'visao') bodyHtml = cmRenderOverviewTab();
  else if (CM.tab === 'nova') bodyHtml = cmRenderComposeTab();
  else if (CM.tab === 'historico') bodyHtml = cmRenderHistoryTab();
  else if (CM.tab === 'agendados') bodyHtml = cmRenderScheduledTab();
  else if (CM.tab === 'automacoes') bodyHtml = cmRenderAutomationsTab();
  else if (CM.tab === 'caixa') bodyHtml = cmRenderInboxTab();

  return {
    html: `<div class="top">
      <div><h1>Central de Comunicação</h1><div class="sub">Relacionamento com alunos, responsáveis e equipe, segmentação e automações</div></div>
      <div class="row" style="gap:8px">
        ${CM.tab !== 'nova' ? `<button class="btn sm" data-act="cm-tab" data-id="nova">${I('plus', 15)} Nova mensagem</button>` : ''}
      </div>
    </div>
    <div class="cm-tabs-wrap"><div class="tabs" role="tablist" aria-label="Seções da Central de Comunicação">
      ${tabs.map(([k, lbl]) => `<button data-act="cm-tab" data-id="${k}" class="${CM.tab === k ? 'on' : ''}" role="tab" aria-selected="${CM.tab === k}">${lbl}</button>`).join('')}
    </div></div>
    <div class="tab-body">${bodyHtml}</div>`,
    after(main) {
      if (CM.tab === 'nova') cmBindCompose(main);
      if (CM.tab === 'historico') cmBindHistory(main);
    }
  };
};

function cmCampaignCard(c) {
  const [stLbl, stCls] = CM_CAMP_ST[c.status] || [c.status, ''];
  const chBadges = (c.channels || []).map(ch => `<span class="tag">${CM_CH[ch] || ch}</span>`).join('');
  return `<article class="cm-card">
    <div class="cm-card-head">
      <div class="grow" style="min-width:0">
        <a class="cm-card-title" href="#comunicado/${c.id}" style="color:inherit;text-decoration:none">${esc(c.title)}</a>
        <div class="cm-meta">
          <span>${esc(CM_CAT[c.category] || c.category)}</span> ·
          <span>${esc(CM_AUD[c.audience_type] || c.audience_type)}</span> ·
          <span>${c.status === 'scheduled' ? `Programado para ${esc(cmFmtLocal(c.scheduled_local))}` : cmFmtStamp(c.executed_at || c.created_at)}</span>
        </div>
      </div>
      <span class="tag ${stCls}">${stLbl}</span>
    </div>
    <p class="cm-body-preview">${esc(c.body.length > 180 ? c.body.slice(0, 180) + '…' : c.body)}</p>
    <div class="row between" style="gap:8px;flex-wrap:wrap">
      <div class="row" style="gap:6px;flex-wrap:wrap">${chBadges}
        <span class="muted xs">${c.sent_count}/${c.total_recipients} enviadas · ${c.read_count} lidas${c.failed_count ? ` · <span style="color:var(--warn)">${c.failed_count} pendências</span>` : ''}</span>
      </div>
      <div class="row" style="gap:6px">
        ${c.can_cancel ? `<button class="btn ghost sm" data-act="cm-cancel-sched" data-id="${c.id}">Cancelar</button>` : ''}
        <a class="btn ghost sm" href="#comunicado/${c.id}">Detalhes</a>
      </div>
    </div>
  </article>`;
}

function cmExternalStatusBanner(provs = null) {
  const list = provs || (CM.provs && CM.provs.providers) || (CM.ov && CM.ov.providers) || [];
  const ext = list.filter(p => p.channel === 'email' || p.channel === 'whatsapp');
  if (!ext.length) return '';
  const notReady = ext.filter(p => !p.ready);
  if (!notReady.length) return '';
  const allMissing = notReady.length === ext.length;
  const names = notReady.map(p => CM_CH[p.channel] || p.channel).join(' e ');
  return `<div class="tk-card cm-ext-banner" role="status">
    <div class="cm-ext-banner-head">
      <span class="tk-badge pending">Modo interno/manual</span>
      <b>${allMissing ? 'Canal externo não configurado — operando em modo interno/manual' : `Canal externo parcial (${esc(names)} não configurado)`}</b>
    </div>
    <p class="muted xs" style="margin:4px 0 0">As credenciais <code>COMM_*</code> para ${esc(names)} não estão configuradas no servidor. Nenhum envio externo é simulado; notificações internas no Portal do Aluno e na Caixa da Equipe continuam ativas.</p>
  </div>`;
}

function cmRenderOverviewTab() {
  if (CM.ovErr) return `<div class="card empty"><b>Erro ao carregar central</b>${esc(CM.ovErr)}<div style="margin-top:12px"><button class="btn sm" data-act="cm-reload">Tentar de novo</button></div></div>`;
  if (!CM.ov) return '<div class="skeleton" style="height:96px"></div><div class="skeleton" style="height:180px"></div>';
  const ov = CM.ov, k = ov.kpis;
  const provBadges = ov.providers.map(p => {
    const cls = p.ready ? 'ready' : p.enabled ? 'warn' : 'off';
    const txt = p.channel === 'internal' ? 'Notificação Tatame: ativa'
      : p.ready ? `${CM_CH[p.channel]}: ativo (${CM_PROV_LABELS[p.provider] || p.provider})`
      : p.enabled ? `${CM_CH[p.channel]}: pendente credencial`
      : `${CM_CH[p.channel]}: não configurado`;
    return `<span class="cm-prov-badge ${cls}">${txt}</span>`;
  }).join('');

  return `<div class="cm-kpis">
    <div class="cm-kpi good"><b>${k.sent_30d}</b><span>Entregas confirmadas (30d)</span></div>
    <div class="cm-kpi accent"><b>${k.read_rate_30d}%</b><span>Taxa de leitura (${k.read_30d} lidas)</span></div>
    <div class="cm-kpi"><b>${k.scheduled_pending}</b><span>Comunicados agendados</span></div>
    <div class="cm-kpi"><b>${k.active_automations}</b><span>Automações ativas</span></div>
    <div class="cm-kpi ${k.failed_30d ? 'warn' : ''}"><b>${k.failed_30d}</b><span>Bloqueios / falhas (30d)</span></div>
    <div class="cm-kpi ${k.unread_inbox ? 'warn' : ''}"><b>${k.unread_inbox}</b><span>Não lidas na sua caixa</span></div>
  </div>

  <div class="card tight" style="margin-bottom:12px">
    <div class="row between" style="gap:8px;flex-wrap:wrap">
      <div class="row" style="gap:6px;flex-wrap:wrap">${provBadges}</div>
      <button class="link" data-act="cm-tab" data-id="caixa">Configurar canais →</button>
    </div>
  </div>
  ${cmExternalStatusBanner(ov.providers)}

  <div class="cm-grid-2">
    <div>
      <div class="section-title"><h2>Alunos que precisam de acompanhamento</h2><span class="muted xs">${ov.risk_days}+ dias sem presença</span></div>
      ${ov.followups.length ? `<div class="list">${ov.followups.slice(0, 10).map(f => `<div class="item" style="flex-wrap:wrap;gap:8px">
        <div class="avatar">${esc(initials(f.name))}</div>
        <div class="grow" style="min-width:150px">
          <a href="#aluno/${f.id}" style="color:inherit;text-decoration:none"><b class="small">${esc(f.name)}</b></a>
          <div class="muted xs">Há <b>${f.days_without_training} dias</b> sem treinar${f.last_contact_at ? ` · último CRM ${sd(f.last_contact_at.slice(0, 10))}` : ' · sem contato CRM'}${f.open_tasks ? ` · ${f.open_tasks} tarefa aberta` : ''}</div>
        </div>
        <button class="btn ghost sm" data-act="cm-msg-stu" data-id="${f.id}">${I('send', 13)} Mensagem</button>
      </div>`).join('')}</div>` : `<div class="card empty">Todos os alunos ativos treinaram nos últimos ${ov.risk_days} dias.</div>`}
    </div>

    <div>
      <div class="section-title"><h2>Últimos comunicados</h2><button class="link" data-act="cm-tab" data-id="historico">Ver todos</button></div>
      ${ov.recent_campaigns.length ? `<div class="cm-card-list">${ov.recent_campaigns.slice(0, 5).map(cmCampaignCard).join('')}</div>`
        : '<div class="card empty">Nenhum comunicado enviado ainda. Crie mensagens direcionadas ou configure regras automáticas.</div>'}
    </div>
  </div>`;
}

function cmRenderPreviewInner() {
  if (CM.pvLoading && !CM.preview) return '<div class="skeleton" style="height:110px"></div>';
  const pv = CM.preview;
  if (!pv) return '<p class="muted small" style="margin:0">Ajuste os filtros ao lado para calcular os destinatários.</p>';
  if (pv.error) return `<p class="small" style="color:var(--warn);margin:0">${esc(pv.error)}</p>`;
  const r = pv.reach;
  const fam = pv.family_summary;
  const usesChildVar = CM.compose && (/\{aluno\}/i.test(CM.compose.title || '') || /\{aluno\}/i.test(CM.compose.body || ''));
  const famHtml = fam && fam.guardian_deliveries > 0 ? `<div class="cm-fam-box">
    <div class="row between" style="gap:6px;flex-wrap:wrap"><b class="xs">Vínculos familiares ativos</b><span class="tag">${fam.unique_guardians} responsável${fam.unique_guardians === 1 ? '' : 'is'} único${fam.unique_guardians === 1 ? '' : 's'}</span></div>
    <div class="muted xs" style="margin-top:4px">${fam.multi_child_count > 0
      ? (usesChildVar
        ? `${fam.multi_child_count} família${fam.multi_child_count === 1 ? '' : 's'} com 2+ filhos: usando <code>{aluno}</code>, cada filho recebe entrega individual identificada (${fam.guardian_deliveries} entregas).`
        : `${fam.multi_child_count} família${fam.multi_child_count === 1 ? '' : 's'} com 2+ filhos: aviso geral deduplicado em 1 entrega por responsável, listando cada filho (${fam.multi_child_guardians.slice(0, 2).map(g => `${esc(g.name)}: ${g.children.map(esc).join(', ')}`).join('; ')}).`)
      : 'Cada filho é identificado individualmente na entrega. Vínculos revogados são bloqueados automaticamente.'}</div>
  </div>` : '';
  return `<div class="row between"><b class="small">Alcance estimado</b><span class="tag ${r.total ? 'accent' : ''}">${r.total} destinatário${r.total === 1 ? '' : 's'}</span></div>
    <div class="cm-reach-grid">
      <div class="cm-reach-item"><b>${r.internal}</b><span>Caixa interna Tatame</span></div>
      <div class="cm-reach-item"><b>${r.portal_active}</b><span>Com Portal vinculado</span></div>
      <div class="cm-reach-item"><b>${r.email}</b><span>Com e-mail cadastrado</span></div>
      <div class="cm-reach-item"><b>${r.whatsapp}</b><span>Com telefone WhatsApp</span></div>
    </div>
    ${famHtml}
    ${(pv.channel_warnings || []).map(w => `<div class="card tight" style="border-color:rgba(227,179,65,.45);margin-bottom:8px"><span class="xs" style="color:var(--warn)">${esc(w.message)}</span></div>`).join('')}
    ${pv.sample && pv.sample.length ? `<div class="muted xs" style="margin-top:6px"><b>Amostra:</b> ${pv.sample.slice(0, 6).map(s => esc(s.display_name)).join(', ')}${r.total > 6 ? ` e mais ${r.total - 6}` : ''}.</div>` : '<div class="muted xs">Nenhum destinatário corresponde aos filtros atuais.</div>'}
    ${pv.requires_mass_confirm ? `<label class="row small" style="gap:8px;margin-top:10px;color:var(--warn)"><input type="checkbox" id="cm-mass-chk" ${CM.compose.confirm_mass ? 'checked' : ''}> <span>Confirmo o disparo em lote para ${r.total} destinatários</span></label>` : ''}`;
}

function cmRenderComposeTab() {
  const c = CM.compose, s = c.segment;
  const classes = (S.classes || []).filter(x => x.active !== 0);
  const profs = (S.staff || []).filter(x => x.active !== 0);
  const events = (CM.ov && CM.ov.filter_options && CM.ov.filter_options.events) || [];
  const finAvail = !!(CM.ov && CM.ov.financial_available);

  const isStaff = c.audience_type === 'staff';
  const isInd = c.audience_type === 'individual';
  const isStuSeg = !isStaff && !isInd;

  const qLow = (c.pickerQ || '').trim().toLowerCase();
  const stuPool = isInd ? (S.students || []).filter(st => !qLow || st.name.toLowerCase().includes(qLow) || c.segment.student_ids.has(st.id)).slice(0, 60) : [];
  const staffPool = isInd ? profs.filter(st => !qLow || st.name.toLowerCase().includes(qLow) || c.segment.staff_ids.has(st.id)) : [];

  return `${cmExternalStatusBanner()}
  <div class="cm-compose-layout">
    <form id="cm-form" class="card form-grid" novalidate>
      <label class="field"><span>Categoria</span>
        <select class="input" name="category">${Object.entries(CM_CAT).map(([k, l]) => `<option value="${k}" ${c.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </label>
      <label class="field"><span>Público-alvo</span>
        <select class="input" name="audience_type">${Object.entries(CM_AUD).map(([k, l]) => `<option value="${k}" ${c.audience_type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </label>

      ${isStaff ? `<label class="field full"><span>Filtro da equipe</span>
        <select class="input" name="staff_role">
          <option value="todos" ${s.staff_role === 'todos' ? 'selected' : ''}>Toda a equipe ativa</option>
          <option value="professor" ${s.staff_role === 'professor' ? 'selected' : ''}>Somente professores</option>
          <option value="admin" ${s.staff_role === 'admin' ? 'selected' : ''}>Somente administradores</option>
        </select></label>` : ''}

      ${isInd ? `<div class="field full">
        <span>Selecionar destinatários (${s.student_ids.size} aluno(s), ${s.staff_ids.size} da equipe)</span>
        <input class="input" type="search" id="cm-pick-q" placeholder="Buscar aluno ou membro da equipe por nome…" value="${esc(c.pickerQ)}" style="margin-bottom:6px">
        <div class="cm-picker-list">
          ${stuPool.map(st => `<label class="cm-picker-row"><input type="checkbox" data-pick-stu="${st.id}" ${s.student_ids.has(st.id) ? 'checked' : ''}> <span class="grow">${esc(st.name)}</span><span class="muted xs">Aluno (${STATUS[st.status] || st.status})</span></label>`).join('')}
          ${staffPool.map(st => `<label class="cm-picker-row"><input type="checkbox" data-pick-staff="${st.id}" ${s.staff_ids.has(st.id) ? 'checked' : ''}> <span class="grow">${esc(st.name)}</span><span class="muted xs">Equipe</span></label>`).join('')}
        </div>
      </div>` : ''}

      ${isStuSeg ? `
        <label class="field"><span>Situação do aluno</span>
          <select class="input" name="student_status">
            <option value="ativo" ${s.student_status === 'ativo' ? 'selected' : ''}>Alunos ativos</option>
            <option value="trancado" ${s.student_status === 'trancado' ? 'selected' : ''}>Alunos trancados</option>
            <option value="inativo" ${s.student_status === 'inativo' ? 'selected' : ''}>Alunos inativos</option>
            <option value="todos" ${s.student_status === 'todos' ? 'selected' : ''}>Todos (ativos, trancados e inativos)</option>
          </select>
        </label>
        <label class="field"><span>Turma</span>
          <select class="input" name="class_id"><option value="">Todas as turmas</option>
            ${classes.map(cl => `<option value="${cl.id}" ${s.class_id === cl.id ? 'selected' : ''}>${esc(cl.name)} · ${WDS[cl.weekday]} ${cl.start_time}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Situação da matrícula em turma</span>
          <select class="input" name="enrollment_status">
            <option value="" ${!s.enrollment_status ? 'selected' : ''}>Qualquer</option>
            <option value="enrolled" ${s.enrollment_status === 'enrolled' ? 'selected' : ''}>Matriculados na turma</option>
            <option value="waitlist" ${s.enrollment_status === 'waitlist' ? 'selected' : ''}>Na lista de espera</option>
            <option value="sem_turma" ${s.enrollment_status === 'sem_turma' ? 'selected' : ''}>Sem matrícula em turma fixa</option>
          </select>
        </label>
        <label class="field"><span>Modalidade</span>
          <select class="input" name="modality">
            <option value="" ${!s.modality ? 'selected' : ''}>Todas as modalidades</option>
            <option value="gi" ${s.modality === 'gi' ? 'selected' : ''}>Kimono (Gi)</option>
            <option value="nogi" ${s.modality === 'nogi' ? 'selected' : ''}>Sem kimono (No-Gi)</option>
            <option value="livre" ${s.modality === 'livre' ? 'selected' : ''}>Treino livre</option>
          </select>
        </label>
        <label class="field"><span>Professor</span>
          <select class="input" name="instructor_id"><option value="">Qualquer professor</option>
            ${profs.map(p => `<option value="${p.id}" ${s.instructor_id === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
          </select>
        </label>
        <label class="field"><span>Participantes de evento</span>
          <select class="input" name="event_id"><option value="">Qualquer (sem filtro de evento)</option>
            ${events.map(ev => `<option value="${ev.id}" ${s.event_id === ev.id ? 'selected' : ''}>${esc(ev.name)} (${sd(ev.event_date)})</option>`).join('')}
          </select>
        </label>
        ${s.event_id ? `<label class="field full"><span>Situação no evento</span>
          <select class="input" name="event_reg_status">
            <option value="registered" ${s.event_reg_status === 'registered' ? 'selected' : ''}>Inscritos confirmados</option>
            <option value="waitlist" ${s.event_reg_status === 'waitlist' ? 'selected' : ''}>Na lista de espera do evento</option>
            <option value="checked_in" ${s.event_reg_status === 'checked_in' ? 'selected' : ''}>Com presença confirmada no evento</option>
          </select></label>` : ''}
        <label class="field full row" style="gap:8px">
          <input type="checkbox" name="financial_overdue" ${s.financial_overdue ? 'checked' : ''} ${finAvail ? '' : 'disabled'}>
          <span style="margin:0">Somente com mensalidade/cobrança vencida ${finAvail ? '' : '<em class="muted xs">(disponível quando o módulo Financeiro estiver integrado)</em>'}</span>
        </label>
      ` : ''}

      <div class="field full">
        <span>Canais de entrega</span>
        <div class="cm-check-pills">
          ${Object.entries(CM_CH).map(([ch, lbl]) => `<label class="cm-check-pill"><input type="checkbox" data-ch="${ch}" ${c.channels.has(ch) ? 'checked' : ''}> <span>${lbl}</span></label>`).join('')}
        </div>
      </div>

      <label class="field full"><span>Assunto / título *</span>
        <input class="input" name="title" maxlength="120" required placeholder="Ex.: Treino especial de sexta-feira" value="${esc(c.title)}">
      </label>
      <label class="field full"><span>Mensagem *</span>
        <textarea class="input" name="body" rows="5" maxlength="4000" required placeholder="Escreva o comunicado. Você pode usar {aluno}, {responsavel} e {academia}.">${esc(c.body)}</textarea>
      </label>
      <div class="cm-vars-hint full">Variáveis automáticas disponíveis: <code>{aluno}</code>, <code>{responsavel}</code>, <code>{academia}</code>.</div>

      <label class="field"><span>Quando enviar</span>
        <select class="input" name="schedule_mode">
          <option value="now" ${c.schedule_mode === 'now' ? 'selected' : ''}>Enviar imediatamente</option>
          <option value="later" ${c.schedule_mode === 'later' ? 'selected' : ''}>Programar data e horário</option>
        </select>
      </label>
      ${c.schedule_mode === 'later' ? `<label class="field"><span>Data e horário (horário da academia) *</span>
        <input class="input" type="datetime-local" name="scheduled_for" value="${esc(c.scheduled_for)}" required>
      </label>` : '<div class="field"></div>'}

      ${!isStaff ? `<label class="field full row" style="gap:8px">
        <input type="checkbox" name="log_crm" ${c.log_crm ? 'checked' : ''}>
        <span style="margin:0">Registrar interação no histórico de acompanhamento (CRM) do aluno</span>
      </label>` : ''}

      <div class="err full" id="cm-compose-err" role="alert"></div>
      <button class="btn full" type="submit">${I('send', 15)} ${c.schedule_mode === 'later' ? 'Agendar comunicado' : 'Enviar comunicado'}</button>
    </form>

    <aside class="card cm-preview-box" aria-label="Prévia de destinatários">
      <div id="cm-pv-box">${cmRenderPreviewInner()}</div>
    </aside>
  </div>`;
}

function cmBindCompose(main) {
  const f = $('#cm-form', main);
  if (!f) return;
  cmRefreshPreview();

  const syncFields = () => {
    const c = CM.compose;
    c.category = f.category.value;
    c.title = f.title.value;
    c.body = f.body.value;
    if (f.log_crm) c.log_crm = f.log_crm.checked;
    if (f.scheduled_for) c.scheduled_for = f.scheduled_for.value;
  };

  f.addEventListener('input', e => {
    const prevChildVar = /\{aluno\}/i.test(CM.compose.title || '') || /\{aluno\}/i.test(CM.compose.body || '');
    syncFields();
    const nextChildVar = /\{aluno\}/i.test(CM.compose.title || '') || /\{aluno\}/i.test(CM.compose.body || '');
    if (prevChildVar !== nextChildVar) cmSchedulePreview();
    if (e.target.id === 'cm-pick-q') {
      CM.compose.pickerQ = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const inp = $('#cm-pick-q');
      if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
    }
  });

  f.addEventListener('change', e => {
    const t = e.target, c = CM.compose, s = c.segment;
    syncFields();
    if (t.name === 'audience_type') { c.audience_type = t.value; c.confirm_mass = false; render(); return; }
    if (t.name === 'schedule_mode') { c.schedule_mode = t.value; render(); return; }
    if (t.name === 'event_id') { s.event_id = t.value; render(); return; }
    if (t.name === 'student_status') s.student_status = t.value;
    if (t.name === 'class_id') s.class_id = t.value;
    if (t.name === 'enrollment_status') s.enrollment_status = t.value;
    if (t.name === 'modality') s.modality = t.value;
    if (t.name === 'instructor_id') s.instructor_id = t.value;
    if (t.name === 'event_reg_status') s.event_reg_status = t.value;
    if (t.name === 'financial_overdue') s.financial_overdue = t.checked;
    if (t.name === 'staff_role') s.staff_role = t.value;
    if (t.dataset.ch) {
      if (t.checked) c.channels.add(t.dataset.ch);
      else if (c.channels.size > 1) c.channels.delete(t.dataset.ch);
      else t.checked = true;
    }
    if (t.dataset.pickStu) {
      if (t.checked) s.student_ids.add(t.dataset.pickStu); else s.student_ids.delete(t.dataset.pickStu);
    }
    if (t.dataset.pickStaff) {
      if (t.checked) s.staff_ids.add(t.dataset.pickStaff); else s.staff_ids.delete(t.dataset.pickStaff);
    }
    c.confirm_mass = false;
    cmSchedulePreview();
  });

  main.addEventListener('change', e => {
    if (e.target && e.target.id === 'cm-mass-chk') CM.compose.confirm_mass = e.target.checked;
  });

  f.onsubmit = async e => {
    e.preventDefault();
    syncFields();
    const err = $('#cm-compose-err', main);
    err.textContent = '';
    const p = cmBuildComposePayload();
    if (p.title.trim().length < 2) return err.textContent = 'Informe um título com pelo menos 2 caracteres.';
    if (p.body.trim().length < 2) return err.textContent = 'Escreva a mensagem do comunicado.';
    if (CM.compose.schedule_mode === 'later' && !p.scheduled_for) return err.textContent = 'Informe a data e o horário para o agendamento.';
    p.request_id = 'req-cm-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const btn = f.querySelector('button[type=submit]');
    btn.classList.add('loading');
    try {
      const r = await api('POST', '/api/comm/campaigns', p);
      toast(p.scheduled_for ? 'Comunicado agendado com sucesso.' : 'Comunicado processado.', 'success');
      cmResetCompose();
      CM.ov = null; CM.hist = null;
      location.hash = 'comunicado/' + r.campaign.id;
    } catch (ex) {
      if (ex.data && ex.data.code === 'mass_confirm_required') {
        await cmRefreshPreview();
        err.textContent = ex.message;
      } else {
        err.textContent = ex.message;
      }
    } finally {
      btn.classList.remove('loading');
    }
  };
}

function cmRenderHistoryList() {
  if (CM.histErr) return `<div class="card empty"><b>Erro ao buscar histórico</b>${esc(CM.histErr)}</div>`;
  if (CM.histLoading && !CM.hist) return '<div class="skeleton" style="height:80px"></div><div class="skeleton" style="height:80px"></div>';
  const items = CM.hist || [];
  if (!items.length) return '<div class="card empty"><b>Nenhum comunicado encontrado</b>Ajuste os filtros ou envie um novo comunicado.</div>';
  return `<div class="cm-card-list">${items.map(cmCampaignCard).join('')}</div>`;
}

function cmRenderHistoryTab() {
  return `<div class="cm-filters">
    <input class="input" type="search" id="cm-hq" placeholder="Pesquisar por título ou texto…" value="${esc(CM.hf.q)}">
    <select class="input" id="cm-hcat">
      <option value="todas">Todas as categorias</option>
      ${Object.entries(CM_CAT).map(([k, l]) => `<option value="${k}" ${CM.hf.category === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
    <select class="input" id="cm-hst">
      <option value="todos">Todos os status</option>
      ${Object.entries(CM_CAMP_ST).map(([k, [l]]) => `<option value="${k}" ${CM.hf.status === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
    <select class="input" id="cm-hch">
      <option value="todos">Todos os canais</option>
      ${Object.entries(CM_CH).map(([k, l]) => `<option value="${k}" ${CM.hf.channel === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select>
  </div>
  <div id="cm-hist-results">${cmRenderHistoryList()}</div>`;
}

function cmBindHistory(main) {
  let qt = 0;
  const qEl = $('#cm-hq', main);
  if (qEl) qEl.oninput = () => { CM.hf.q = qEl.value; clearTimeout(qt); qt = setTimeout(cmLoadHistory, 220); };
  const bindSel = (sel, key) => { const el = $(sel, main); if (el) el.onchange = () => { CM.hf[key] = el.value; cmLoadHistory(); }; };
  bindSel('#cm-hcat', 'category');
  bindSel('#cm-hst', 'status');
  bindSel('#cm-hch', 'channel');
}

function cmRenderScheduledTab() {
  if (!CM.ov) return '<div class="skeleton" style="height:100px"></div>';
  const sched = CM.ov.scheduled || [];
  const schedRuns = (CM.ov.recent_runs || []).filter(r => r.trigger_type === 'agendamento');
  return `<div class="row between" style="gap:8px;flex-wrap:wrap;margin-bottom:12px">
    <p class="muted small" style="margin:0">Agende avisos para datas e horários futuros no fuso da academia.</p>
    <div class="row" style="gap:8px">
      <button class="btn ghost sm" data-act="cm-run-due">Processar vencidos agora</button>
      <button class="btn sm" data-act="cm-new-sched">${I('plus', 14)} Agendar comunicado</button>
    </div>
  </div>
  ${sched.length ? `<div class="cm-card-list">${sched.map(cmCampaignCard).join('')}</div>`
    : '<div class="card empty"><b>Nenhum agendamento pendente</b>Clique em "Agendar comunicado" para programar um envio futuro.</div>'}
  ${schedRuns.length ? `<div class="section-title" style="margin-top:18px"><h2>Histórico de agendamentos executados</h2></div>
    <div class="list">${schedRuns.map(r => `<div class="item"><div class="grow"><b class="small">Execução programada</b><div class="muted xs">${cmFmtStamp(r.ran_at)} · ${r.dispatched_count} enviadas, ${r.failed_count} falhas</div></div>
      ${r.campaign_id ? `<a class="link" href="#comunicado/${r.campaign_id}">Ver envio</a>` : ''}</div>`).join('')}</div>` : ''}`;
}

function cmRenderAutomationsTab() {
  if (CM.autosErr) return `<div class="card empty"><b>Erro ao carregar automações</b>${esc(CM.autosErr)}</div>`;
  if (!CM.autos) return '<div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:120px"></div>';
  const adm = isAdmin();
  const rules = CM.autos.automations || [];
  const runs = CM.autos.runs || [];

  return `${cmExternalStatusBanner()}
  <div class="row between" style="gap:8px;flex-wrap:wrap;margin-bottom:14px">
    <p class="muted small" style="margin:0">Regras idempotentes com janela de proteção contra envios repetidos.${adm ? '' : ' Apenas o administrador altera ou dispara regras.'}</p>
    ${adm ? `<div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn ghost sm" data-act="cm-auto-dry">Simular (dry-run)</button>
      <button class="btn sm" data-act="cm-auto-run">${I('bolt', 14)} Executar regras ativas</button>
    </div>` : ''}
  </div>

  <div class="cm-card-list">
    ${rules.map(r => `<div class="cm-rule-row">
      <div class="cm-card-head">
        <div class="grow">
          <b class="cm-card-title">${esc(r.name)}</b>
          <div class="cm-meta">
            <span>Público: ${esc(CM_AUD[r.audience_type] || r.audience_type)}</span> ·
            <span>Canais: ${(r.channels || []).map(c => CM_CH[c] || c).join(', ')}</span> ·
            <span>Proteção: ${r.cooldown_days}d · Limite: ${r.daily_limit}/exec</span>
            ${r.threshold_days != null ? ` · <span>Referência: ${r.threshold_days} dia(s)</span>` : ''}
            ${r.threshold_count != null ? ` · <span>Gatilho: ${r.threshold_count} faltas</span>` : ''}
          </div>
        </div>
        <div class="row" style="gap:6px">
          ${!r.available ? '<span class="tag warn">Aguardando Financeiro</span>' : ''}
          <span class="tag ${r.enabled ? 'good' : ''}">${r.enabled ? 'Ativa' : 'Desativada'}</span>
        </div>
      </div>
      <div class="muted xs"><b>Modelo:</b> ${esc(r.template_title)} — ${esc(r.template_body.slice(0, 140))}${r.template_body.length > 140 ? '…' : ''}</div>
      <div class="row between" style="gap:8px;flex-wrap:wrap">
        <span class="muted xs">${r.last_run_at ? `Última execução: ${cmFmtStamp(r.last_run_at)}` : 'Ainda não executada'}${r.log_crm ? ' · Registra no CRM' : ''}${r.create_crm_task ? ' · Cria tarefa de retenção' : ''}</span>
        <div class="row" style="gap:6px">
          ${adm && r.available ? `<button class="btn ghost sm" data-act="cm-auto-run-one" data-id="${r.id}">Executar agora</button>` : ''}
          <button class="btn ghost sm" data-act="cm-auto-edit" data-id="${r.id}">${adm ? 'Configurar' : 'Ver regra'}</button>
        </div>
      </div>
    </div>`).join('')}
  </div>

  <div class="section-title" style="margin-top:20px"><h2>Histórico de execuções</h2><span class="muted xs">${runs.length} recentes</span></div>
  ${runs.length ? `<div class="list">${runs.map(r => `<div class="item" style="flex-wrap:wrap;gap:8px">
    <div class="grow">
      <b class="small">${esc(r.automation_name)}</b> <span class="tag ${r.status === 'ok' ? 'good' : r.status === 'skipped' ? '' : 'warn'}">${esc(r.status)}</span>
      <div class="muted xs">${cmFmtStamp(r.ran_at)} · ${r.matched_count} elegíveis · <b>${r.dispatched_count} enviadas</b> · ${r.skipped_dedupe_count} protegidas contra duplicidade${r.failed_count ? ` · ${r.failed_count} falhas` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div>
    </div>
    ${r.campaign_id ? `<a class="link" href="#comunicado/${r.campaign_id}">Ver lote</a>` : ''}
  </div>`).join('')}</div>` : '<div class="card empty">Nenhuma execução automática registrada ainda.</div>'}`;
}

function cmRenderInboxTab() {
  if (!CM.inbox || !CM.provs) return '<div class="skeleton" style="height:120px"></div>';
  const adm = isAdmin();
  const items = (CM.inbox.items || []).filter(i => CM.inboxFilter === 'nao_lidas' ? !i.read_at : true);
  const provs = CM.provs.providers || [];

  return `<div class="cm-grid-2">
    <div>
      <div class="section-title"><h2>Sua caixa de entrada (Equipe)</h2>
        <div class="chips">
          <button class="chip ${CM.inboxFilter === 'todas' ? 'on' : ''}" data-act="cm-ib-filter" data-id="todas">Todas (${CM.inbox.items.length})</button>
          <button class="chip ${CM.inboxFilter === 'nao_lidas' ? 'on' : ''}" data-act="cm-ib-filter" data-id="nao_lidas">Não lidas (${CM.inbox.unread})</button>
        </div>
      </div>
      ${items.length ? `<div class="cm-card-list">${items.map(m => `<article class="cm-card ${m.read_at ? '' : 'unread'}">
        <div class="cm-card-head">
          <div class="grow">
            <b class="cm-card-title">${esc(m.title)}</b>
            <div class="cm-meta">${esc(CM_CAT[m.category] || m.category)}${m.author_name ? ` · por ${esc(m.author_name)}` : ''} · ${cmFmtStamp(m.sent_at)}</div>
          </div>
          ${m.read_at ? '<span class="tag">Lida</span>' : `<button class="btn sm" data-act="cm-ib-read" data-id="${m.id}">Marcar como lida</button>`}
        </div>
        <p class="cm-body-preview">${esc(m.body)}</p>
      </article>`).join('')}</div>` : '<div class="card empty">Nenhuma mensagem interna para você neste filtro.</div>'}
    </div>

    <div>
      <div class="section-title"><h2>Canais e Provedores</h2><span class="muted xs">sem simulação de envio</span></div>
      ${cmExternalStatusBanner(provs)}
      <div class="cm-card-list">
        ${provs.map(p => `<div class="cm-card">
          <div class="cm-card-head">
            <div>
              <b class="cm-card-title">${esc(CM_CH[p.channel] || p.channel)}</b>
              <div class="cm-meta">${esc(CM_PROV_LABELS[p.provider] || p.provider)}</div>
            </div>
            <span class="tag ${p.ready ? 'good' : p.enabled ? 'warn' : ''}">${p.ready ? 'Pronto e confirmado' : p.enabled ? 'Falta credencial' : 'Desativado'}</span>
          </div>
          ${p.channel === 'internal'
            ? '<p class="muted xs" style="margin:0">Entrega imediata no Portal do Aluno/Responsável e na Caixa da Equipe, com confirmação real de leitura.</p>'
            : `<div class="muted xs">
                Remetente: <b>${esc(p.sender_id || 'não definido')}</b>${p.endpoint_url ? ` · Endpoint: <code>${esc(p.endpoint_url)}</code>` : ''}<br>
                Credencial no servidor: <b>${p.secret_configured ? 'Configurada no ambiente' : 'Ausente (defina o secret no Worker)'}</b>.
                Mensagens externas só são marcadas como enviadas quando o provedor responde HTTP 2xx com ID de confirmação.
              </div>
              ${adm ? `<div><button class="btn ghost sm" data-act="cm-prov-edit" data-ch="${p.channel}">Configurar provedor</button></div>` : ''}`}
        </div>`).join('')}
      </div>
    </div>
  </div>`;
}

// =====================================================================
// Detalhe de um comunicado (#comunicado/:id)
// =====================================================================
VIEWS.comunicado = id => {
  if (!CM.detail || CM.detailId !== id) {
    CM.detailId = id;
    api('GET', '/api/comm/campaigns/' + id).then(r => { CM.detail = r; CM.detailErr = ''; if (route()[0] === 'comunicado' && route()[1] === id) render(); })
      .catch(e => { CM.detailErr = e.message; if (route()[0] === 'comunicado' && route()[1] === id) render(); });
    return { html: '<div class="skeleton" style="height:100px"></div><div class="skeleton" style="height:220px"></div>' };
  }
  if (CM.detailErr) return { html: `<div class="top crumbs"><a class="back" href="#comunicacao">${I('left', 16)} Central</a></div><div class="card empty"><b>Não foi possível abrir</b>${esc(CM.detailErr)}</div>` };

  const { campaign: c, deliveries } = CM.detail;
  const [stLbl, stCls] = CM_CAMP_ST[c.status] || [c.status, ''];

  return {
    html: `<div class="top crumbs">
      <a class="back" href="#comunicacao">${I('left', 16)} Central de Comunicação</a>
      <div class="row" style="gap:8px">
        ${c.can_cancel ? `<button class="btn danger sm" data-act="cm-cancel-sched" data-id="${c.id}">Cancelar agendamento</button>` : ''}
        <span class="tag ${stCls}">${stLbl}</span>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <h1 style="font-size:20px;margin:0 0 6px">${esc(c.title)}</h1>
      <div class="cm-meta" style="margin-bottom:12px">
        <span>Categoria: <b>${esc(CM_CAT[c.category] || c.category)}</b></span> ·
        <span>Público: <b>${esc(CM_AUD[c.audience_type] || c.audience_type)}</b></span> ·
        <span>Canais: <b>${(c.channels || []).map(ch => CM_CH[ch] || ch).join(', ')}</b></span> ·
        <span>${c.author_name ? `Criado por ${esc(c.author_name)} em ${cmFmtStamp(c.created_at)}` : cmFmtStamp(c.created_at)}</span>
        ${c.scheduled_local ? ` · <span>Agendado para <b>${esc(cmFmtLocal(c.scheduled_local))}</b></span>` : ''}
      </div>
      <p class="cm-body-preview" style="background:var(--surface-2);padding:12px;border-radius:8px">${esc(c.body)}</p>
      ${c.cancel_reason ? `<p class="small" style="color:var(--warn);margin:10px 0 0">Cancelado: ${esc(c.cancel_reason)}</p>` : ''}
    </div>

    <div class="cm-kpis">
      <div class="cm-kpi"><b>${c.total_recipients}</b><span>Destinatários</span></div>
      <div class="cm-kpi good"><b>${c.sent_count}</b><span>Entregas confirmadas</span></div>
      <div class="cm-kpi accent"><b>${c.read_count}</b><span>Leituras confirmadas</span></div>
      <div class="cm-kpi ${c.failed_count ? 'warn' : ''}"><b>${c.failed_count}</b><span>Bloqueios / falhas</span></div>
    </div>

    <div class="section-title"><h2>Histórico individual de envio e leitura</h2><span class="muted xs">${deliveries.length} registros</span></div>
    ${deliveries.length ? `<div class="list">${deliveries.map(d => {
      const [dl, dc] = CM_DELIV_ST[d.status] || [d.status, ''];
      return `<div class="item" style="flex-wrap:wrap;gap:8px">
        <div class="grow" style="min-width:180px">
          <div class="small"><b>${d.student_id ? `<a href="#aluno/${d.student_id}" style="color:inherit">${esc(d.recipient_name)}</a>` : esc(d.recipient_name)}</b> · <span class="muted">${esc(CM_CH[d.channel] || d.channel)}</span></div>
          <div class="muted xs">
            ${d.sent_at ? `Enviado em ${cmFmtStamp(d.sent_at)}` : `Tentativas: ${d.attempts}`}
            ${d.read_at ? ` · <span style="color:var(--good)">Lido em ${cmFmtStamp(d.read_at)}</span>` : ''}
            ${d.provider_ref ? ` · ref: <code>${esc(d.provider_ref)}</code>` : ''}
            ${d.error_detail ? ` · <span style="color:var(--warn)">${esc(d.error_detail)}</span>` : ''}
          </div>
        </div>
        <div class="row" style="gap:6px">
          <span class="tag ${dc}">${dl}</span>
          ${d.can_retry ? `<button class="btn ghost sm" data-act="cm-retry-deliv" data-id="${d.id}">Reenviar</button>` : ''}
        </div>
      </div>`;
    }).join('')}</div>` : `<div class="card empty">${c.status === 'scheduled' ? 'As entregas individuais serão geradas no horário agendado.' : 'Nenhum registro de entrega gerado.'}</div>`}`
  };
};

// =====================================================================
// Seção na ficha do aluno (aba "Mensagens")
// =====================================================================
function cmStudentSection(s) {
  if (!CM.stuHist.has(s.id)) {
    api('GET', `/api/students/${s.id}/communications`).then(r => {
      CM.stuHist.set(s.id, r.items || []);
      if (route()[0] === 'aluno' && route()[1] === s.id && S.ui.detailTab === 'mensagens') render();
    }).catch(() => CM.stuHist.set(s.id, []));
    return '<div class="skeleton" style="height:110px"></div>';
  }
  const items = CM.stuHist.get(s.id) || [];
  return `<div class="row between" style="margin-bottom:12px;flex-wrap:wrap;gap:8px">
    <span class="muted small">Histórico de comunicados e automações enviados para ${esc(s.name)} ou responsáveis.</span>
    <button class="btn sm" data-act="cm-msg-stu" data-id="${s.id}">${I('send', 14)} Enviar mensagem</button>
  </div>
  ${items.length ? `<div class="list">${items.map(d => {
    const [dl, dc] = CM_DELIV_ST[d.status] || [d.status, ''];
    return `<a class="item" href="#comunicado/${d.campaign_id}">
      <div class="grow">
        <b class="small">${esc(d.title)}</b>
        <div class="muted xs">${esc(CM_CH[d.channel] || d.channel)} · ${esc(CM_CAT[d.category] || d.category)} · ${cmFmtStamp(d.sent_at || d.created_at)}${d.read_at ? ` · lida em ${cmFmtStamp(d.read_at)}` : ''}${d.error_detail ? ` · ${esc(d.error_detail)}` : ''}</div>
      </div>
      <span class="tag ${dc}">${dl}</span>
    </a>`;
  }).join('')}</div>` : '<div class="card empty">Nenhuma mensagem enviada para este aluno ainda.</div>'}`;
}

// =====================================================================
// Folhas de configuração (Automação e Provedor externo)
// =====================================================================
function cmOpenAutomationSheet(id) {
  const r = (CM.autos && CM.autos.automations || []).find(x => x.id === id);
  if (!r) return;
  const ro = !isAdmin(), dis = ro ? 'disabled' : '';
  const chSet = new Set(r.channels || ['internal']);
  const w = sheet(`${sheetHead(esc(r.name))}
    <form id="cm-af" class="form-grid" novalidate>
      <label class="field full row" style="gap:8px">
        <input type="checkbox" name="enabled" ${r.enabled ? 'checked' : ''} ${dis}>
        <span style="margin:0"><b>Regra ativa</b> (executa com proteção anti-duplicidade)</span>
      </label>
      <label class="field"><span>Público</span>
        <select class="input" name="audience_type" ${dis}>
          <option value="students" ${r.audience_type === 'students' ? 'selected' : ''}>Somente alunos</option>
          <option value="guardians" ${r.audience_type === 'guardians' ? 'selected' : ''}>Somente responsáveis</option>
          <option value="students_and_guardians" ${r.audience_type === 'students_and_guardians' ? 'selected' : ''}>Alunos e responsáveis</option>
        </select>
      </label>
      <label class="field"><span>Janela anti-repetição (dias)</span>
        <input class="input" type="number" name="cooldown_days" min="0" max="365" value="${r.cooldown_days}" ${dis}>
      </label>
      ${r.threshold_days !== null || ['proxima_aula', 'sem_frequencia', 'evento_lembrete', 'mensalidade_vencida', 'boas_vindas'].includes(r.trigger_type) ? `<label class="field"><span>Dias de referência</span>
        <input class="input" type="number" name="threshold_days" min="1" max="365" value="${r.threshold_days ?? 7}" ${dis}></label>` : ''}
      ${r.threshold_count !== null || r.trigger_type === 'faltas_consecutivas' ? `<label class="field"><span>Faltas consecutivas</span>
        <input class="input" type="number" name="threshold_count" min="1" max="60" value="${r.threshold_count ?? 3}" ${dis}></label>` : ''}
      <label class="field"><span>Limite por execução</span>
        <input class="input" type="number" name="daily_limit" min="1" max="500" value="${r.daily_limit}" ${dis}>
      </label>
      <div class="field full"><span>Canais</span>
        <div class="cm-check-pills">
          ${Object.entries(CM_CH).map(([ch, lbl]) => `<label class="cm-check-pill"><input type="checkbox" data-ach="${ch}" ${chSet.has(ch) ? 'checked' : ''} ${dis}> <span>${lbl}</span></label>`).join('')}
        </div>
      </div>
      <label class="field full"><span>Título da mensagem</span>
        <input class="input" name="template_title" maxlength="120" value="${esc(r.template_title)}" required ${dis}>
      </label>
      <label class="field full"><span>Texto da mensagem</span>
        <textarea class="input" name="template_body" rows="4" maxlength="2000" required ${dis}>${esc(r.template_body)}</textarea>
      </label>
      <div class="cm-vars-hint full">Variáveis: <code>{aluno}</code>, <code>{academia}</code>, <code>{turma}</code>, <code>{horario}</code>, <code>{evento}</code>, <code>{data}</code>, <code>{dias}</code>, <code>{faltas}</code>.</div>
      <label class="field full row" style="gap:8px">
        <input type="checkbox" name="log_crm" ${r.log_crm ? 'checked' : ''} ${dis}>
        <span style="margin:0">Registrar interação no CRM do aluno</span>
      </label>
      <label class="field full row" style="gap:8px">
        <input type="checkbox" name="create_crm_task" ${r.create_crm_task ? 'checked' : ''} ${dis}>
        <span style="margin:0">Criar tarefa aberta de acompanhamento se não houver</span>
      </label>
      <div class="err full" id="cm-af-err"></div>
      ${ro ? '<p class="muted xs full" style="margin:0">Somente o administrador altera regras automáticas.</p>' : '<button class="btn full" type="submit">Salvar regra</button>'}
    </form>`);
  if (ro) return;
  $('#cm-af', w).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const chs = [...w.querySelectorAll('[data-ach]:checked')].map(x => x.dataset.ach);
    if (!chs.length) return $('#cm-af-err', w).textContent = 'Selecione pelo menos um canal.';
    const payload = {
      enabled: f.enabled.checked,
      audience_type: f.audience_type.value,
      cooldown_days: Number(f.cooldown_days.value),
      daily_limit: Number(f.daily_limit.value),
      channels: chs,
      template_title: f.template_title.value,
      template_body: f.template_body.value,
      log_crm: f.log_crm.checked,
      create_crm_task: f.create_crm_task.checked
    };
    if (f.threshold_days) payload.threshold_days = Number(f.threshold_days.value);
    if (f.threshold_count) payload.threshold_count = Number(f.threshold_count.value);
    const res = await busy(f.querySelector('button[type=submit]'), () => api('PUT', '/api/comm/automations/' + r.id, payload), 'Regra salva.');
    if (!res) return;
    CM.autos = res; CM.ov = null; closeSheet(); render();
  };
}

function cmOpenProviderSheet(channel) {
  const p = (CM.provs && CM.provs.providers || []).find(x => x.channel === channel);
  if (!p) return;
  const opts = channel === 'email'
    ? [['none', 'Desativado'], ['resend', 'Resend API (HTTPS)'], ['smtp_relay', 'Relay SMTP HTTPS'], ['webhook_https', 'Webhook HTTPS']]
    : [['none', 'Desativado'], ['whatsapp_cloud', 'WhatsApp Cloud API (Meta)'], ['webhook_https', 'Webhook HTTPS']];
  const secretName = channel === 'email' ? 'COMM_EMAIL_API_KEY (ou COMM_WEBHOOK_SECRET)' : 'COMM_WHATSAPP_TOKEN (ou COMM_WEBHOOK_SECRET)';
  const w = sheet(`${sheetHead('Configurar ' + CM_CH[channel])}
    <form id="cm-pf" class="form-grid" novalidate>
      <label class="field"><span>Provedor</span>
        <select class="input" name="provider">${opts.map(([k, l]) => `<option value="${k}" ${p.provider === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </label>
      <label class="field row" style="gap:8px;align-self:end;padding-bottom:10px">
        <input type="checkbox" name="enabled" ${p.enabled ? 'checked' : ''}> <span style="margin:0">Ativar canal</span>
      </label>
      <label class="field full"><span>${channel === 'email' ? 'E-mail remetente (ex.: contato@academia.com.br)' : 'Phone Number ID (WhatsApp Cloud) ou identificador'}</span>
        <input class="input" name="sender_id" maxlength="120" value="${esc(p.sender_id || '')}">
      </label>
      <label class="field full"><span>Nome de exibição (opcional)</span>
        <input class="input" name="sender_name" maxlength="80" value="${esc(p.sender_name || '')}">
      </label>
      <label class="field full"><span>Endpoint HTTPS (obrigatório p/ Webhook ou Relay; opcional p/ API padrão)</span>
        <input class="input" name="endpoint_url" maxlength="300" placeholder="https://..." value="${esc(p.endpoint_url || '')}">
      </label>
      <p class="muted xs full" style="margin:0">Por segurança, tokens e chaves ficam apenas nas variáveis secretas do Worker (<code>${secretName}</code>), nunca expostos no navegador nem gravados no banco. Sem confirmação real do provedor, nenhuma mensagem é marcada como enviada.</p>
      <div class="err full" id="cm-pf-err"></div>
      <button class="btn full" type="submit">Salvar configuração</button>
    </form>`);
  $('#cm-pf', w).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const body = {
      provider: f.provider.value,
      enabled: f.enabled.checked,
      sender_id: f.sender_id.value || null,
      sender_name: f.sender_name.value || null,
      endpoint_url: f.endpoint_url.value || null
    };
    const res = await busy(f.querySelector('button[type=submit]'), () => api('PUT', '/api/comm/providers/' + channel, body), 'Provedor atualizado.');
    if (!res) return;
    CM.provs = res; CM.ov = null; closeSheet(); render();
  };
}

// =====================================================================
// Ações globais
// =====================================================================
Object.assign(ACT, {
  'cm-tab': el => {
    CM.tab = el.dataset.id;
    if (route()[0] !== 'comunicacao') location.hash = 'comunicacao';
    else render();
  },
  'cm-go-new': () => { cmResetCompose(); CM.tab = 'nova'; location.hash = 'comunicacao'; },
  'cm-new-sched': () => { cmResetCompose({ schedule_mode: 'later' }); CM.tab = 'nova'; render(); },
  'cm-msg-stu': el => {
    cmResetCompose({ student_id: el.dataset.id, category: 'retencao' });
    CM.tab = 'nova';
    location.hash = 'comunicacao';
  },
  'cm-reload': () => cmLoadOverview(true),
  'cm-cancel-sched': async el => {
    const id = el.dataset.id;
    if (!(await confirmBox('Cancelar agendamento?', 'O comunicado programado não será enviado e ficará marcado como cancelado no histórico.', 'Cancelar agendamento'))) return;
    const r = await busy(el, () => api('POST', `/api/comm/campaigns/${id}/cancel`, { reason: 'Cancelado pela equipe no painel' }), 'Agendamento cancelado.');
    if (!r) return;
    CM.ov = null; CM.hist = null;
    if (route()[0] === 'comunicado') { CM.detail = r; render(); } else cmLoadOverview(true);
  },
  'cm-run-due': async el => {
    const r = await busy(el, () => api('POST', '/api/comm/process-due', {}), null);
    if (!r) return;
    toast(r.processed ? `${r.processed} agendamento(s) executado(s) (${r.sent} entregas).` : 'Nenhum agendamento vencido pendente.', 'success');
    CM.ov = null; cmLoadOverview(true);
  },
  'cm-auto-edit': el => cmOpenAutomationSheet(el.dataset.id),
  'cm-auto-dry': async el => {
    const r = await busy(el, () => api('POST', '/api/comm/automations/run', { dry_run: true }));
    if (!r) return;
    const total = (r.results || []).reduce((a, x) => a + (x.eligible || 0), 0);
    toast(`Simulação concluída: ${total} envio(s) elegível(is) nas regras ativas.`, 'info');
  },
  'cm-auto-run': async el => {
    const r = await busy(el, () => api('POST', '/api/comm/automations/run', {}));
    if (!r) return;
    CM.autos = r; CM.ov = null;
    const sent = (r.results || []).reduce((a, x) => a + (x.sent || 0), 0);
    toast(`Automações processadas (${sent} entrega(s) enviada(s)).`, 'success');
    render();
  },
  'cm-auto-run-one': async el => {
    const r = await busy(el, () => api('POST', '/api/comm/automations/run', { automation_id: el.dataset.id }));
    if (!r) return;
    CM.autos = r; CM.ov = null;
    const one = (r.results || [])[0];
    toast(one && one.sent ? `${one.sent} mensagem(ns) enviada(s).` : (one && one.note) || 'Execução concluída (nenhum novo envio necessário).', 'success');
    render();
  },
  'cm-ib-filter': el => { CM.inboxFilter = el.dataset.id; render(); },
  'cm-ib-read': async el => {
    const r = await busy(el, () => api('POST', `/api/comm/inbox/${el.dataset.id}/read`, {}), 'Mensagem marcada como lida.');
    if (!r) return;
    CM.inbox = r; CM.ov = null; render();
  },
  'cm-prov-edit': el => cmOpenProviderSheet(el.dataset.ch),
  'cm-retry-deliv': async el => {
    const r = await busy(el, () => api('POST', `/api/comm/deliveries/${el.dataset.id}/retry`, {}));
    if (!r) return;
    CM.detail = r; CM.ov = null;
    toast('Tentativa de reenvio processada.', 'info');
    render();
  }
});
