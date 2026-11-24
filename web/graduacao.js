// =====================================================================
// GRD-01: graduação e evolução técnica por modalidade. Telas em #graduacao (visão geral), #graduacao/historico,
// #graduacao/avaliacoes, #graduacao/sistemas e #grad-sistema/<id>, e a aba Evolução na ficha do aluno. Entra pelos Ajustes
// (a navegação principal não ganha item). Toda regra é do servidor (/api/grad/*): permissão, ordem da sequência, salto com
// justificativa, sem regressão, idempotência (request_id gerado ao abrir o formulário), versão da graduação e correções.
// Convive com a graduação de jiu-jitsu antiga (aba Graduação da ficha), que não muda. Nada aqui promove sozinho nem diz
// quem está "apto": frequência, idade e avaliações aparecem só como apoio ao professor.
// =====================================================================
const GRD_RES = { aprovado: ['Aprovado', ' good'], em_desenvolvimento: ['Em desenvolvimento', ' warn'], reprovado: ['Reprovado', ' bad'], inconclusiva: ['Inconclusiva', ''] };
const GRD_ST = { agendada: 'Agendada', realizada: 'Realizada', cancelada: 'Cancelada', anulada: 'Anulada' };
const GRD_KIND = { inicial: 'Graduação inicial', promocao: 'Promoção', correcao: 'Correção' };
const GRD_CRIT = ['Técnica', 'Defesa', 'Ataque', 'Condicionamento', 'Disciplina', 'Conhecimento teórico', 'Participação'];
// Modelos só preenchem o formulário: a academia ajusta nomes, cores, graus e a ordem antes de salvar.
const GRD_TEMPLATES = {
  bjj: ['Jiu-jitsu adulto', { modality: 'Jiu-jitsu', name: 'Adulto', levels: [['Branca', '#ededed', 4], ['Azul', '#2563eb', 4], ['Roxa', '#7c3aed', 4], ['Marrom', '#7b4b2a', 4], ['Preta', '#1f2023', 6]], criteria: GRD_CRIT }],
  bjjkids: ['Jiu-jitsu infantil', { modality: 'Jiu-jitsu', name: 'Infantil', levels: [['Branca', '#ededed', 4], ['Cinza', '#8c8f96', 4], ['Amarela', '#e6c229', 4], ['Laranja', '#e07b28', 4], ['Verde', '#2e9e5b', 4]], criteria: GRD_CRIT }],
  vazio: ['Em branco', { modality: '', name: '', levels: [['', '#ededed', 0]], criteria: [] }]
};
const GRD = {
  ov: null, ovErr: '', of: { system: '', level: '', staff: '', from: '', to: '' },
  rec: null, recErr: '', rf: { system: '', level: '', staff: '', kind: '', from: '', to: '' },
  ev: null, evErr: '', ef: { system: '', staff: '', status: '', result: '', from: '', to: '' },
  systems: null, sysErr: '', sys: null, sysDErr: '', evo: null, seq: 0, more: false
};
const grdRid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
function grdOnNav() { GRD.evo = null; }
// Faixa desenhada com a cor configurada (e a segunda cor, se houver) e os graus como marcas na ponta.
const grdBelt = (color, color2, deg = 0, total = 0, lg = false) => `<span class="grd-belt${lg ? ' lg' : ''}" style="--c:${esc(color || '#e8e6e1')};--c2:${esc(color2 || color || '#e8e6e1')}" aria-hidden="true">${total ? `<span class="grd-tab">${Array.from({ length: total }, (_, i) => `<i${i < deg ? ' class="on"' : ''}></i>`).join('')}</span>` : ''}</span>`;
const grdDeg = d => d ? ` · ${d}º grau` : '';
const grdLabel = (name, d) => `${esc(name)}${grdDeg(d)}`;
const grdSysName = s => `${esc(s.modality)} · ${esc(s.name)}`;
const grdSkel = n => `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
const grdErr = (msg, act) => `<div class="card empty"><b>Não foi possível carregar</b>${esc(msg)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="${act}">Tentar de novo</button></div></div>`;
async function grdSystems(force = false) { if (!GRD.systems || force) { try { GRD.systems = (await api('GET', '/api/grad/systems')).items; GRD.sysErr = ''; } catch (e) { if (e.status !== 401) GRD.sysErr = e.message; GRD.systems = GRD.systems || null; } } return GRD.systems || []; }

// ---------- peças ----------
const grdTop = () => `<div class="top"><div><h1>Graduação por modalidade</h1><div class="sub">Sistemas de faixas da academia, promoções, avaliações técnicas e a evolução dos alunos</div></div>
  ${isAdmin() ? `<div class="row stk-top-acts"><button class="btn sm" data-act="grd-sys-new">${I('plus', 15)} Novo sistema</button></div>` : ''}</div>`;
const grdTabs = cur => `<div class="tabs" role="tablist" aria-label="Graduação">${[['', 'Visão geral'], ['historico', 'Histórico'], ['avaliacoes', 'Avaliações'], ['sistemas', 'Sistemas']].map(([k, l]) => `<a href="#graduacao${k ? '/' + k : ''}" class="${cur === k ? 'on' : ''}" role="tab" aria-selected="${cur === k}">${l}</a>`).join('')}</div>`;
function grdRecRow(r, ctx = '') {
  const tags = [r.kind === 'inicial' ? '<span class="tag">Inicial</span>' : '', r.skipped ? '<span class="tag warn">Salto de etapa</span>' : '', r.kind === 'correcao' ? '<span class="tag">Correção</span>' : '',
    r.corrected_by ? '<span class="tag bad">Corrigido</span>' : ''].join('');
  return `<div class="item grd-rec${r.corrected_by ? ' corrected' : ''}" data-id="${r.id}">${grdBelt(r.to.color, r.to.color2, r.to.degree, r.to.degree)}
    <div class="grd-rec-b"><div class="grd-rec-h"><b>${r.from ? `${grdLabel(r.from.label, r.from.degree)} → ` : ''}${grdLabel(r.to.label, r.to.degree)}</b>${tags}</div>
      <div class="muted xs grd-rec-m">${ld(r.effective_date)}${ctx === 'student' ? '' : ` · <a href="#aluno/${r.student.id}">${esc(r.student.name)}</a> · ${grdSysName(r.system)}`} · ${r.staff ? 'por ' + esc(r.staff.name) : 'pessoa removida'}</div>
      ${r.justification ? `<p class="grd-note"><b>Justificativa:</b> ${esc(r.justification)}</p>` : ''}${r.note ? `<p class="grd-note">${esc(r.note)}</p>` : ''}</div>
    ${r.can_correct ? `<button class="btn ghost sm" data-act="grd-correct" data-id="${r.id}" data-enr="${r.enrollment_id}">${I('undo', 14)} Corrigir</button>` : ''}</div>`;
}
function grdEvRow(v, ctx = '') {
  const res = v.result ? GRD_RES[v.result] : null, late = v.status === 'agendada' && v.scheduled_for < S.today;
  const head = v.status === 'agendada' ? `<span class="tag${late ? ' warn' : ''}">${late ? 'Atrasada' : 'Agendada'}</span>` : v.status === 'cancelada' ? '<span class="tag">Cancelada</span>'
    : `<span class="tag${res[1]}">${res[0]}</span>${v.status === 'anulada' ? '<span class="tag bad">Anulada</span>' : ''}`;
  const when = v.status === 'agendada' || (v.status === 'cancelada' && !v.date) ? `prevista para ${ld(v.scheduled_for)}` : ld(v.date);
  return `<div class="item grd-ev${v.status === 'anulada' || v.status === 'cancelada' ? ' corrected' : ''}" data-id="${v.id}">
    <div class="grd-rec-b"><div class="grd-rec-h">${head}<b>${ctx === 'student' ? 'Avaliação técnica' : `<a href="#aluno/${v.student.id}">${esc(v.student.name)}</a>`}</b>${ctx === 'student' ? '' : `<span class="muted">${grdSysName(v.system)}</span>`}</div>
      <div class="muted xs grd-rec-m">${when}${v.evaluator ? ` · avaliador ${esc(v.evaluator.name)}` : ''}${v.level ? ` · na faixa ${grdLabel(v.level.label, v.level.degree)}` : ''}</div>
      ${v.scores.length ? `<div class="grd-scores">${v.scores.map(s => `<span class="grd-score"><span>${esc(s.name)}</span>${s.score ? `<b class="num">${s.score}/5</b>` : ''}${s.comment ? `<em>${esc(s.comment)}</em>` : ''}</span>`).join('')}</div>` : ''}
      ${v.notes ? `<p class="grd-note">${esc(v.notes)}</p>` : ''}${v.next_steps ? `<p class="grd-note"><b>Próximos pontos:</b> ${esc(v.next_steps)}</p>` : ''}
      ${v.cancel_reason ? `<p class="grd-note muted"><b>${v.status === 'anulada' ? 'Anulada' : 'Cancelada'}:</b> ${esc(v.cancel_reason)}${v.cancelled_by ? ` (${esc(v.cancelled_by.name)})` : ''}</p>` : ''}</div>
    <div class="grd-ev-a">${v.can_record ? `<button class="btn ghost sm" data-act="grd-ev-record" data-id="${v.id}" data-enr="${v.enrollment_id}">Registrar resultado</button>` : ''}
      ${v.can_cancel ? `<button class="btn ghost sm" data-act="grd-ev-cancel" data-id="${v.id}">Cancelar</button>` : ''}${v.can_annul ? `<button class="btn ghost sm" data-act="grd-ev-cancel" data-id="${v.id}">Anular</button>` : ''}</div></div>`;
}
const grdSysOpts = (cur, all = true) => `${crmOpt('', all ? 'Todos os sistemas' : 'Escolha o sistema', cur)}${(GRD.systems || []).map(s => crmOpt(s.id, `${grdSysName(s)}${s.active ? '' : ' (inativo)'}`, cur)).join('')}`;
const grdLevelOpts = (sysId, cur) => { const s = (GRD.systems || []).find(x => x.id === sysId); return `${crmOpt('', 'Todas as faixas', cur)}${s ? s.levels.map(l => crmOpt(l.id, esc(l.name), cur)).join('') : ''}`; };
const grdStaffOpts = (cur, label = 'Toda a equipe') => `${crmOpt('', label, cur)}${S.staff.map(s => crmOpt(s.id, esc(s.name), cur)).join('')}`;
const grdDates = (pre, f) => `<label class="field stk-date"><span>De</span><input class="input" type="date" id="${pre}-from" value="${esc(f.from)}"></label>
  <label class="field stk-date"><span>Até</span><input class="input" type="date" id="${pre}-to" value="${esc(f.to)}"></label>`;
function grdBindFilters(pre, f, reload) {
  for (const k of Object.keys(f)) { const el = $(`#${pre}-${k}`); if (el) el.onchange = () => { f[k] = el.value; if (k === 'system') { f.level = ''; } reload(k === 'system'); }; }
}

// ---------- visão geral ----------
async function grdLoadOv() {
  const seq = ++GRD.seq, p = new URLSearchParams(); for (const [k, v] of Object.entries(GRD.of)) if (v) p.set(k, v);
  const b = $('#grd-ov'); if (b) b.setAttribute('aria-busy', 'true');
  try { const r = await api('GET', '/api/grad/overview?' + p); if (seq !== GRD.seq) return; GRD.ov = r; GRD.ovErr = ''; } catch (e) { if (seq !== GRD.seq) return; if (e.status !== 401) GRD.ovErr = e.message; }
  const b2 = $('#grd-ov'); if (b2) { b2.innerHTML = grdOvHtml(); b2.setAttribute('aria-busy', 'false'); }
}
function grdOvTools() {
  const f = GRD.of;
  return `<div class="crm-toolbar stk-tools"><div class="crm-filters stk-mfilters grd-filters">
    <select class="input" id="grd-o-system" aria-label="Sistema">${grdSysOpts(f.system)}</select>
    <select class="input" id="grd-o-level" aria-label="Faixa" ${f.system ? '' : 'disabled'}>${grdLevelOpts(f.system, f.level)}</select>
    <select class="input" id="grd-o-staff" aria-label="Professor">${grdStaffOpts(f.staff, 'Todos os professores')}</select>${grdDates('grd-o', f)}</div></div>`;
}
function grdOvHtml() {
  if (GRD.ovErr && !GRD.ov) return grdErr(GRD.ovErr, 'grd-ov-retry');
  if (!GRD.ov) return grdSkel(3);
  const d = GRD.ov, k = d.kpis;
  if (!d.systems.length && !GRD.of.system) return `<div class="card empty stk-empty"><b>Nenhum sistema de graduação</b>${isAdmin() ? 'Configure as faixas de cada modalidade (jiu-jitsu, judô, karatê...) com a ordem, os graus e a cor de cada uma.<div class="crm-empty-act"><button class="btn sm" data-act="grd-sys-new">' + I('plus', 15) + ' Novo sistema</button></div>' : 'O administrador configura os sistemas de graduação.'}</div>`;
  const stat = (key, l, v, sub = '', cls = '') => `<div class="stat stk-k${cls}" data-k="${key}"><div class="stat-label">${l}</div><div class="stat-value">${v}</div>${sub ? `<div class="delta">${sub}</div>` : ''}</div>`;
  const period = `${sd(d.period.from)} a ${sd(d.period.to)}`;
  return `<p class="muted xs grd-period">Período: ${period}${GRD.of.from || GRD.of.to ? '' : ' (últimos 90 dias)'}</p>
    <div class="stats stk-stats">${stat('alunos', 'Alunos com graduação', k.alunos, `${k.alunos_ativos} ativo${k.alunos_ativos === 1 ? '' : 's'}`)}
      ${stat('promocoes', 'Promoções no período', k.promocoes, `${k.alunos_promovidos} aluno${k.alunos_promovidos === 1 ? '' : 's'}${k.saltos ? ` · ${k.saltos} com salto` : ''}`)}
      ${stat('avaliacoes', 'Avaliações no período', k.avaliacoes, k.correcoes ? `${k.correcoes} correç${k.correcoes === 1 ? 'ão' : 'ões'} de registro` : 'realizadas')}
      ${stat('pendentes', 'Avaliações agendadas', k.pendentes, k.atrasadas ? `${k.atrasadas} atrasada${k.atrasadas === 1 ? '' : 's'}` : 'pendentes', k.atrasadas ? ' warn' : '')}</div>
    <div class="stk-grid"><section><div class="section-title"><h2>Alunos por modalidade e faixa</h2><span class="muted xs">graduação atual</span></div>
      ${d.systems.map(s => { const max = Math.max(1, ...s.levels.map(l => l.total)); return `<div class="card grd-dist" data-sys="${s.id}"><div class="grd-dist-h"><b>${grdSysName(s)}</b><span class="muted xs">${plural(s.total, 'aluno', 'alunos')}${s.active ? '' : ' · inativo'}</span></div>
        ${s.levels.map(l => `<div class="grd-dist-r${l.active ? '' : ' off'}">${grdBelt(l.color, l.color2)}<span class="grd-dist-n ellipsis">${esc(l.name)}</span><span class="grd-bar" aria-hidden="true">${l.total ? `<i style="width:${(l.total / max) * 100}%"></i>` : ''}</span><b class="num" aria-label="${plural(l.total, 'aluno', 'alunos')}">${l.total}</b></div>`).join('')}</div>`; }).join('') || '<div class="card empty tight">Nenhuma faixa com esse filtro.</div>'}</section>
      <section><div class="section-title"><h2>Últimas graduações</h2><a class="link" href="#graduacao/historico">Histórico</a></div>
        ${d.recentes.length ? `<div class="list">${d.recentes.map(r => grdRecRow(r)).join('')}</div>` : '<div class="card empty tight">Nenhuma promoção no período.</div>'}
        <div class="section-title"><h2>Avaliações no período</h2><a class="link" href="#graduacao/avaliacoes">Todas</a></div>
        <div class="grd-res">${Object.entries(GRD_RES).map(([key, [l, c]]) => `<span class="tag${c}">${l} <b class="num">${d.avaliacoes_por_resultado[key]}</b></span>`).join('')}</div>
        <div class="section-title"><h2>Agendadas</h2><span class="muted xs">${plural(k.pendentes, 'pendente', 'pendentes')}</span></div>
        ${d.pendentes.length ? `<div class="list">${d.pendentes.map(v => grdEvRow(v)).join('')}</div>` : '<div class="card empty tight">Nenhuma avaliação agendada.</div>'}</section></div>`;
}

// ---------- histórico e avaliações (listas com filtros) ----------
async function grdLoadList(kind, more = false) {
  const st = kind === 'rec' ? 'rec' : 'ev', f = kind === 'rec' ? GRD.rf : GRD.ef, box = kind === 'rec' ? '#grd-recs' : '#grd-evs';
  const seq = more ? GRD.seq : ++GRD.seq, p = new URLSearchParams({ limit: '30' });
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v);
  if (more) { p.set('offset', GRD[st].next); GRD.more = true; } else { const b = $(box); if (b) b.setAttribute('aria-busy', 'true'); }
  try {
    const r = await api('GET', `/api/grad/${kind === 'rec' ? 'records' : 'evaluations'}?` + p); if (seq !== GRD.seq) return;
    GRD[st] = { items: more ? [...GRD[st].items, ...r.items] : r.items, next: r.next_offset }; GRD[st + 'Err'] = '';
  } catch (e) { if (seq !== GRD.seq) return; if (e.status !== 401) GRD[st + 'Err'] = e.message; }
  GRD.more = false;
  const b2 = $(box); if (b2) { b2.innerHTML = grdListHtml(kind); b2.setAttribute('aria-busy', 'false'); }
}
function grdListHtml(kind) {
  const st = kind === 'rec' ? 'rec' : 'ev', o = GRD[st], err = GRD[st + 'Err'], f = kind === 'rec' ? GRD.rf : GRD.ef;
  if (err && !o) return grdErr(err, 'grd-list-retry');
  if (!o) return grdSkel(4);
  if (!o.items.length) return `<div class="card empty stk-empty"><b>${kind === 'rec' ? 'Nenhum registro de graduação' : 'Nenhuma avaliação'}</b>${Object.values(f).some(Boolean) ? 'Mude os filtros.' : kind === 'rec' ? 'Promoções, graduações iniciais e correções aparecem aqui.' : 'Avaliações realizadas e agendadas aparecem aqui.'}</div>`;
  return `<div class="list">${o.items.map(x => kind === 'rec' ? grdRecRow(x) : grdEvRow(x)).join('')}</div>${o.next != null ? `<div class="crm-more"><button class="btn ghost${GRD.more ? ' loading' : ''}" data-act="grd-more" data-id="${kind}">Carregar mais</button></div>` : ''}`;
}
function grdRecTools() {
  const f = GRD.rf;
  return `<div class="crm-toolbar stk-tools"><div class="crm-filters stk-mfilters grd-filters">
    <select class="input" id="grd-r-system" aria-label="Sistema">${grdSysOpts(f.system)}</select>
    <select class="input" id="grd-r-level" aria-label="Faixa" ${f.system ? '' : 'disabled'}>${grdLevelOpts(f.system, f.level)}</select>
    <select class="input" id="grd-r-kind" aria-label="Tipo">${crmOpt('', 'Todos os tipos', f.kind)}${Object.entries(GRD_KIND).map(([k, l]) => crmOpt(k, l, f.kind)).join('')}</select>
    <select class="input" id="grd-r-staff" aria-label="Professor">${grdStaffOpts(f.staff, 'Todos os professores')}</select>${grdDates('grd-r', f)}</div></div>`;
}
function grdEvTools() {
  const f = GRD.ef;
  return `<div class="crm-toolbar stk-tools"><div class="crm-filters stk-mfilters grd-filters">
    <select class="input" id="grd-e-system" aria-label="Sistema">${grdSysOpts(f.system)}</select>
    <select class="input" id="grd-e-status" aria-label="Situação">${crmOpt('', 'Qualquer situação', f.status)}${Object.entries(GRD_ST).map(([k, l]) => crmOpt(k, l, f.status)).join('')}</select>
    <select class="input" id="grd-e-result" aria-label="Resultado">${crmOpt('', 'Qualquer resultado', f.result)}${Object.entries(GRD_RES).map(([k, [l]]) => crmOpt(k, l, f.result)).join('')}</select>
    <select class="input" id="grd-e-staff" aria-label="Avaliador">${grdStaffOpts(f.staff, 'Todos os avaliadores')}</select>${grdDates('grd-e', f)}</div></div>`;
}

// ---------- sistemas ----------
function grdSysListHtml() {
  if (GRD.sysErr && !GRD.systems) return grdErr(GRD.sysErr, 'grd-sys-retry');
  if (!GRD.systems) return grdSkel(3);
  if (!GRD.systems.length) return `<div class="card empty stk-empty"><b>Nenhum sistema de graduação</b>${isAdmin() ? 'Cada modalidade tem a sua sequência: cadastre as faixas, a ordem, os graus e a cor.<div class="crm-empty-act"><button class="btn sm" data-act="grd-sys-new">' + I('plus', 15) + ' Novo sistema</button></div>' : 'O administrador configura os sistemas.'}</div>`;
  return `<div class="grd-syslist">${GRD.systems.map(s => `<a class="card grd-sys${s.active ? '' : ' off'}" href="#grad-sistema/${s.id}"><div class="grd-dist-h"><b>${grdSysName(s)}</b>${s.active ? '' : '<span class="tag">Inativo</span>'}</div>
    <div class="grd-chips">${s.levels.filter(l => l.active).map(l => `<span class="grd-chip">${grdBelt(l.color, l.color2)}<span>${esc(l.name)}</span></span>`).join('')}</div>
    <span class="muted xs">${plural(s.levels.length, 'faixa', 'faixas')} · ${plural(s.criteria.filter(c => c.active).length, 'critério', 'critérios')} de avaliação · ${plural(s.students, 'aluno', 'alunos')}</span></a>`).join('')}</div>`;
}

VIEWS.graduacao = sub => {
  const tab = ['historico', 'avaliacoes', 'sistemas'].includes(sub) ? sub : '';
  const fresh = lastRoute !== 'graduacao/' + (sub || '');
  if (fresh || !GRD.systems) grdSystems(fresh).then(() => { if (route()[0] === 'graduacao' && !$('#sheet') && (fresh || tab === 'sistemas')) { const c = $('#grd-filters-slot'); if (c) c.innerHTML = tab === 'historico' ? grdRecTools() : tab === 'avaliacoes' ? grdEvTools() : tab === '' ? grdOvTools() : ''; const l = $('#grd-syslist'); if (l) l.innerHTML = grdSysListHtml(); grdBindAll(tab); } });
  let body;
  if (tab === 'historico') { if (fresh) { GRD.rec = null; grdLoadList('rec'); } body = `<div id="grd-filters-slot">${grdRecTools()}</div><div id="grd-recs" aria-busy="${!GRD.rec}">${grdListHtml('rec')}</div>`; }
  else if (tab === 'avaliacoes') { if (fresh) { GRD.ev = null; grdLoadList('ev'); } body = `<div id="grd-filters-slot">${grdEvTools()}</div><div id="grd-evs" aria-busy="${!GRD.ev}">${grdListHtml('ev')}</div>`; }
  else if (tab === 'sistemas') body = `<div id="grd-syslist">${grdSysListHtml()}</div>`;
  else { if (fresh) { GRD.ov = null; grdLoadOv(); } body = `<div id="grd-filters-slot">${grdOvTools()}</div><div id="grd-ov" aria-busy="${!GRD.ov}">${grdOvHtml()}</div>`; }
  return { html: `${grdTop()}${grdTabs(tab)}<div class="tab-body">${body}</div>`, after: () => grdBindAll(tab) };
};
function grdBindAll(tab) {
  if (tab === '') grdBindFilters('grd-o', GRD.of, sys => { if (sys) { const c = $('#grd-filters-slot'); if (c) { c.innerHTML = grdOvTools(); grdBindAll(''); } } grdLoadOv(); });
  else if (tab === 'historico') grdBindFilters('grd-r', GRD.rf, sys => { if (sys) { const c = $('#grd-filters-slot'); if (c) { c.innerHTML = grdRecTools(); grdBindAll('historico'); } } grdLoadList('rec'); });
  else if (tab === 'avaliacoes') grdBindFilters('grd-e', GRD.ef, () => grdLoadList('ev'));
}

// ---------- detalhe do sistema (configuração) ----------
async function grdLoadSys(id) {
  GRD.sysDErr = '';
  try { GRD.sys = (await api('GET', `/api/grad/systems/${id}`)).system; } catch (e) { if (e.status !== 401) GRD.sysDErr = e.message; }
  if (route()[0] === 'grad-sistema' && route()[1] === id && !$('#sheet')) render();
}
VIEWS['grad-sistema'] = id => {
  if (GRD.sysDErr && (!GRD.sys || GRD.sys.id !== id)) return { html: `<a class="back" href="#graduacao/sistemas">${I('left', 16)} Sistemas</a>${grdErr(GRD.sysDErr, 'grd-sysd-retry')}` };
  if (!GRD.sys || GRD.sys.id !== id) { if (GRD.loadingSys !== id) { GRD.loadingSys = id; grdLoadSys(id).finally(() => { GRD.loadingSys = null; }); } return { html: `<div class="skeleton" style="height:120px;margin-top:20px"></div>${grdSkel(3)}` }; }
  const s = GRD.sys, adm = isAdmin(), n = s.levels.length;
  return { html: `<a class="back" href="#graduacao/sistemas">${I('left', 16)} Sistemas</a>
    <div class="top stk-ptop"><div><h1>${esc(s.name)}</h1><div class="sub">${esc(s.modality)}${s.active ? '' : ' · <span class="tag">Inativo</span>'} · ${plural(s.students, 'aluno', 'alunos')}</div></div>
      ${adm ? `<div class="row stk-top-acts"><button class="btn ghost sm" data-act="grd-sys-edit">${I('edit', 15)} Editar</button><button class="btn sm" data-act="grd-level-new">${I('plus', 15)} Faixa</button></div>` : ''}</div>
    ${s.description ? `<p class="stk-desc">${esc(s.description)}</p>` : ''}
    <div class="section-title"><h2>Faixas e ordem de progressão</h2><span class="muted xs">${adm ? 'renomear ou reordenar não muda o histórico' : 'só o administrador altera'}</span></div>
    <div class="list grd-levels">${s.levels.map((l, i) => `<div class="item grd-level${l.active ? '' : ' off'}" data-id="${l.id}"><span class="grd-pos num">${i + 1}</span>${grdBelt(l.color, l.color2, 0, l.degrees, true)}
      <span class="grow"><b>${esc(l.name)}</b><span class="muted xs">${l.degrees ? plural(l.degrees, 'grau', 'graus') : 'sem graus'} · ${plural(l.students, 'aluno', 'alunos')}${l.active ? '' : ' · inativa'}</span></span>
      ${adm ? `<span class="grd-level-a"><button class="icon-btn" data-act="grd-level-move" data-id="${l.id}" data-dir="-1" aria-label="Subir ${esc(l.name)}" ${i === 0 ? 'disabled' : ''}>${I('left', 15)}</button><button class="icon-btn" data-act="grd-level-move" data-id="${l.id}" data-dir="1" aria-label="Descer ${esc(l.name)}" ${i === n - 1 ? 'disabled' : ''}>${I('right', 15)}</button>
        <button class="btn ghost sm" data-act="grd-level-edit" data-id="${l.id}">Editar</button>${l.in_use ? '' : `<button class="icon-btn" data-act="grd-level-del" data-id="${l.id}" aria-label="Excluir ${esc(l.name)}">${I('trash', 15)}</button>`}</span>` : ''}</div>`).join('') || '<div class="card empty tight">Nenhuma faixa.</div>'}</div>
    <div class="section-title"><h2>Critérios de avaliação</h2><span class="muted xs">nenhum é obrigatório</span></div>
    <div class="list grd-crits">${s.criteria.map(c => `<div class="item${c.active ? '' : ' off'}"><span class="grow"><b>${esc(c.name)}</b>${c.description ? `<span class="muted xs">${esc(c.description)}</span>` : ''}</span>${c.active ? '' : '<span class="tag">Inativo</span>'}
      ${adm ? `<button class="btn ghost sm" data-act="grd-crit-edit" data-id="${c.id}">Editar</button>` : ''}</div>`).join('') || '<div class="card empty tight">Nenhum critério: as avaliações deste sistema ficam só com resultado e observações.</div>'}</div>
    ${adm ? `<button class="btn ghost sm grd-add" data-act="grd-crit-new">${I('plus', 15)} Critério</button>` : ''}
    <p class="muted xs">Criado em ${ld(s.created_at.slice(0, 10))}${s.created_by ? ` por ${esc(s.created_by)}` : ''}.</p>` };
};

// ---------- ficha do aluno: evolução por modalidade ----------
async function grdLoadEvo(sid) {
  const o = GRD.evo = { sid, data: null, error: '' };
  try { o.data = await api('GET', `/api/students/${sid}/evolution`); } catch (e) { if (GRD.evo !== o) return; if (e.status !== 401) o.error = e.message; }
  if (GRD.evo !== o) return;
  const el = $('#grd-evo'); if (el) { el.innerHTML = grdEvoHtml(); el.setAttribute('aria-busy', 'false'); }
}
function grdSupportHtml(sp) {
  return `<div class="grd-support"><span><b class="num">${sp.age == null ? '–' : sp.age}</b><span>${sp.age == null ? 'idade não informada' : 'anos'}</span></span>
    <span><b class="num">${sp.months_since >= 1 ? n1(sp.months_since) : sp.days_since}</b><span>${sp.months_since >= 1 ? (sp.months_since >= 2 ? 'meses' : 'mês') : sp.days_since === 1 ? 'dia' : 'dias'} desde a última graduação</span></span>
    <span><b class="num">${sp.classes_since}</b><span>presença${sp.classes_since === 1 ? '' : 's'} desde então</span></span>
    <span><b>${sp.last_evaluation ? GRD_RES[sp.last_evaluation.result][0] : '–'}</b><span>${sp.last_evaluation ? 'última avaliação, ' + sd(sp.last_evaluation.date) : 'sem avaliação'}</span></span></div>`;
}
function grdEvoHtml() {
  const o = GRD.evo; if (!o) return '';
  if (o.error) return `<p class="muted small">${esc(o.error)} <button class="link" data-act="grd-evo-retry">Tentar de novo</button></p>`;
  if (!o.data) return grdSkel(2);
  const { items, available } = o.data;
  const add = available.length ? `<button class="btn ghost sm" data-act="grd-enroll" data-id="${o.sid}">${I('plus', 15)} Incluir em uma modalidade</button>` : '';
  if (!items.length) return `<div class="card empty tight grd-evo-empty"><b>Sem graduação por modalidade</b>${available.length ? 'Inclua o aluno em um sistema com a faixa que ele já tem.' : isAdmin() ? 'Configure os sistemas em Ajustes › Graduação por modalidade.' : 'O administrador configura os sistemas de graduação.'}${add ? `<div class="crm-empty-act">${add}</div>` : ''}</div>`;
  return items.map(e => `<div class="card grd-enr" data-enr="${e.id}">
      <div class="grd-enr-h"><div class="grd-enr-t"><span class="muted xs">${esc(e.system.modality)} · ${esc(e.system.name)}${e.system.active ? '' : ' (inativo)'}</span>
        <div class="grd-cur">${grdBelt(e.level.color, e.level.color2, e.degree, e.level.degrees, true)}<b>${grdLabel(e.level.name, e.degree)}</b></div>
        <span class="muted xs">desde ${ld(e.since)}${e.recorded_by ? ` · registrado por ${esc(e.recorded_by.name)}` : ''}</span></div>
        <div class="grd-enr-a">${e.system.active ? `<button class="btn sm" data-act="grd-promote" data-id="${e.id}">${I('medal', 15)} Promover</button><button class="btn ghost sm" data-act="grd-eval" data-id="${e.id}">Avaliar</button><button class="btn ghost sm" data-act="grd-eval" data-id="${e.id}" data-mode="agendada">Agendar</button>` : ''}</div></div>
      <p class="muted xs grd-sup-l">Informação de apoio (não bloqueia nem promove). Presenças = chamada do Diário de Aula, em qualquer turma.</p>${grdSupportHtml(e.support)}
      <div class="grd-notes"><div class="grd-notes-h"><h3>Observações técnicas</h3><button class="link" data-act="grd-notes" data-id="${e.id}">${e.notes ? 'Editar' : 'Escrever'}</button></div>${e.notes ? `<p class="grd-note">${esc(e.notes)}</p>` : '<p class="muted xs">Nenhuma observação.</p>'}</div>
      <details class="grd-det" open><summary><b>Histórico de graduação</b> <span class="muted xs">${plural(e.records.length, 'registro', 'registros')}</span></summary>
        <div class="list">${e.records.map(r => grdRecRow(r, 'student')).join('')}</div></details>
      <details class="grd-det"${e.evaluations.length ? ' open' : ''}><summary><b>Avaliações</b> <span class="muted xs">${plural(e.evaluations.length, 'avaliação', 'avaliações')}</span></summary>
        ${e.evaluations.length ? `<div class="list">${e.evaluations.map(v => grdEvRow(v, 'student')).join('')}</div>` : '<p class="muted xs">Nenhuma avaliação ainda.</p>'}</details></div>`).join('') + (add ? `<div class="grd-add">${add}</div>` : '');
}
function grdStudentSection(s) {
  if (!GRD.evo || GRD.evo.sid !== s.id) grdLoadEvo(s.id);
  requestAnimationFrame(() => { const t = document.querySelector('.tabs [data-id=evolucao].on'); if (t) { const box = t.parentElement; box.scrollLeft = Math.max(0, t.offsetLeft - box.offsetLeft - 16); } });
  return `<section class="grd-evo-sec" aria-label="Evolução por modalidade"><div class="section-title"><h2>Graduação por modalidade</h2></div>
    <p class="muted xs crm-tk-note">Trajetória em cada sistema de faixas da academia. A faixa de jiu-jitsu do cadastro continua na aba Graduação.</p>
    <div id="grd-evo" aria-busy="${!(GRD.evo && GRD.evo.data)}">${grdEvoHtml()}</div></section>`;
}
const grdFindEnr = id => GRD.evo && GRD.evo.data && GRD.evo.data.items.find(e => e.id === id);
const grdFindEv = id => [GRD.ov && GRD.ov.pendentes, GRD.ev && GRD.ev.items, ...(GRD.evo && GRD.evo.data ? GRD.evo.data.items.map(e => e.evaluations) : [])].flatMap(x => x || []).find(v => v.id === id);
const grdFindRec = id => [GRD.ov && GRD.ov.recentes, GRD.rec && GRD.rec.items, ...(GRD.evo && GRD.evo.data ? GRD.evo.data.items.map(e => e.records) : [])].flatMap(x => x || []).find(r => r.id === id);
// Depois de qualquer gravação: o que está na tela volta do servidor.
function grdChanged() {
  const [r, id] = route();
  if (r === 'aluno' && GRD.evo) grdLoadEvo(GRD.evo.sid);
  else if (r === 'graduacao') { lastRoute = ''; render(); }
  else if (r === 'grad-sistema') { GRD.sys = null; GRD.systems = null; render(); }
  GRD.ov = null;
}
const grdSubmit = async (f, fn) => { const sub = f.querySelector('[type=submit]'); sub.classList.add('loading'); sub.disabled = true; try { return await fn(); } finally { sub.classList.remove('loading'); sub.disabled = false; } };

// ---------- folhas: sistema, faixa e critério (administrador) ----------
const grdLvRow = (l = {}) => `<div class="grd-lvrow"><input class="input" name="l_name" maxlength="40" placeholder="Faixa *" value="${esc(l.name || '')}" aria-label="Nome da faixa">
  <input class="input grd-color" type="color" name="l_color" value="${esc(l.color || '#ededed')}" aria-label="Cor"><input class="input" name="l_deg" type="number" min="0" max="10" inputmode="numeric" value="${l.degrees ?? 0}" aria-label="Graus" title="Graus">
  <button type="button" class="icon-btn" data-lrm aria-label="Remover faixa">${I('x', 15)}</button></div>`;
function grdSysSheet(s) {
  const n = !s;
  const w = sheet(`${sheetHead(n ? 'Novo sistema de graduação' : 'Editar sistema')}<form id="grd-sf" class="stk-form" novalidate>
    ${n ? `<div class="row stk-tpl">${Object.entries(GRD_TEMPLATES).map(([k, [l]]) => `<button type="button" class="chip" data-tpl="${k}">${l}</button>`).join('')}</div>` : ''}
    <div class="crm-conv-row"><label class="field"><span>Modalidade *</span><input class="input" name="modality" maxlength="40" value="${esc(s ? s.modality : '')}" placeholder="Ex.: Jiu-jitsu, Judô, Karatê" ${n ? 'autofocus' : ''}></label>
      <label class="field"><span>Nome do sistema *</span><input class="input" name="name" maxlength="60" value="${esc(s ? s.name : '')}" placeholder="Ex.: Adulto, Infantil"></label></div>
    <label class="field"><span>Descrição</span><textarea class="input" name="description" rows="2" maxlength="500">${esc(s ? s.description || '' : '')}</textarea></label>
    ${n ? `<div class="field"><span>Faixas, na ordem de progressão</span><p class="muted xs" style="margin:0 0 8px">De cima para baixo: a primeira é a faixa inicial. Graus = quantos graus a faixa tem (0 = sem graus).</p>
      <div class="grd-lvhead muted xs" aria-hidden="true"><span>Faixa</span><span>Cor</span><span>Graus</span><span></span></div><div id="grd-lvrows">${grdLvRow()}</div>
      <button type="button" class="btn ghost sm" data-ladd>${I('plus', 15)} Mais uma faixa</button></div>
      <label class="field"><span>Critérios de avaliação</span><textarea class="input" name="criteria" rows="3" maxlength="1200" placeholder="Um por linha (opcional). Ex.: Técnica"></textarea></label>`
      : `<label class="field full row stk-check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> <span style="margin:0">Sistema ativo</span></label><p class="muted xs">Inativo: o histórico fica, mas não entram promoções, avaliações nem alunos novos.</p>`}
    <div class="err" id="grd-sf-err" role="alert"></div><button class="btn full" type="submit">${n ? 'Cadastrar' : 'Salvar'}</button></form>`);
  const f = $('#grd-sf', w), err = $('#grd-sf-err', w), rows = $('#grd-lvrows', w);
  if (rows) w.addEventListener('click', e => {
    const t = e.target.closest('[data-lrm],[data-ladd],[data-tpl]'); if (!t) return;
    if (t.matches('[data-lrm]')) { t.closest('.grd-lvrow').remove(); if (!rows.children.length) rows.insertAdjacentHTML('beforeend', grdLvRow()); }
    else if (t.matches('[data-ladd]')) rows.insertAdjacentHTML('beforeend', grdLvRow());
    else { const tp = GRD_TEMPLATES[t.dataset.tpl][1]; f.elements.namedItem('modality').value = tp.modality; f.elements.namedItem('name').value = tp.name; f.elements.namedItem('criteria').value = tp.criteria.join('\n');
      rows.innerHTML = tp.levels.map(([name, color, degrees]) => grdLvRow({ name, color, degrees })).join(''); }
  });
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const g = k => f.elements.namedItem(k).value.trim();
    const b = { modality: g('modality'), name: g('name'), description: g('description') };
    if (b.modality.length < 2) { err.textContent = 'Informe a modalidade.'; f.elements.namedItem('modality').focus(); return; }
    if (b.name.length < 2) { err.textContent = 'Informe o nome do sistema.'; f.elements.namedItem('name').focus(); return; }
    if (n) {
      b.levels = $$('.grd-lvrow', w).map(r => ({ name: r.querySelector('[name=l_name]').value.trim(), color: r.querySelector('[name=l_color]').value, degrees: r.querySelector('[name=l_deg]').value || 0 })).filter(l => l.name);
      if (!b.levels.length) { err.textContent = 'Cadastre pelo menos uma faixa.'; return; }
      b.criteria = g('criteria').split('\n').map(x => x.trim()).filter(Boolean).map(name => ({ name }));
    } else b.active = f.elements.namedItem('active').checked;
    try {
      const r = await grdSubmit(f, () => n ? api('POST', '/api/grad/systems', b) : api('PUT', `/api/grad/systems/${s.id}`, b));
      closeSheet(); toast(n ? 'Sistema cadastrado.' : 'Sistema atualizado.', 'success'); GRD.systems = null;
      if (n) location.hash = 'grad-sistema/' + r.system.id; else { GRD.sys = r.system; render(); }
    } catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}
function grdLevelSheet(s, l) {
  const n = !l;
  const w = sheet(`${sheetHead(n ? 'Nova faixa' : 'Editar faixa')}<form id="grd-lf" class="stk-form" novalidate>
    <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="40" value="${esc(l ? l.name : '')}" autofocus></label>
    <div class="crm-conv-row"><label class="field"><span>Cor</span><input class="input grd-color" type="color" name="color" value="${esc(l ? l.color : '#ededed')}"></label>
      <label class="field"><span>Segunda cor</span><span class="row grd-c2"><input class="input grd-color" type="color" name="color2" value="${esc(l && l.color2 ? l.color2 : '#ffffff')}"><label class="row stk-check"><input type="checkbox" name="two" ${l && l.color2 ? 'checked' : ''}> <span class="xs">usar</span></label></span></label></div>
    <label class="field"><span>Graus</span><input class="input" name="degrees" type="number" min="0" max="10" inputmode="numeric" value="${l ? l.degrees : 0}"></label>
    ${n ? '<p class="muted xs">Entra no fim da sequência. Depois dá para mudar a ordem.</p>' : `<label class="field full row stk-check"><input type="checkbox" name="active" ${l.active ? 'checked' : ''}> <span style="margin:0">Faixa ativa</span></label>
      <p class="muted xs">${l.students ? `${plural(l.students, 'aluno está', 'alunos estão')} nesta faixa. ` : ''}Inativa: sai da sequência das próximas promoções; quem já está nela continua. O nome antigo fica nos registros já feitos.</p>`}
    <div class="err" id="grd-lf-err" role="alert"></div><button class="btn full" type="submit">${n ? 'Adicionar' : 'Salvar'}</button></form>`);
  const f = $('#grd-lf', w), err = $('#grd-lf-err', w);
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { name: f.elements.namedItem('name').value.trim(), color: f.elements.namedItem('color').value, color2: f.elements.namedItem('two').checked ? f.elements.namedItem('color2').value : null, degrees: f.elements.namedItem('degrees').value || 0 };
    if (!b.name) { err.textContent = 'Informe o nome da faixa.'; return; }
    if (!n) b.active = f.elements.namedItem('active').checked;
    try { const r = await grdSubmit(f, () => n ? api('POST', `/api/grad/systems/${s.id}/levels`, b) : api('PUT', `/api/grad/levels/${l.id}`, b)); closeSheet(); toast(n ? 'Faixa adicionada.' : 'Faixa atualizada.', 'success'); GRD.sys = r.system; GRD.systems = null; render(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}
function grdCritSheet(s, c) {
  const n = !c;
  const w = sheet(`${sheetHead(n ? 'Novo critério' : 'Editar critério')}<form id="grd-cf" class="stk-form" novalidate>
    <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="60" value="${esc(c ? c.name : '')}" placeholder="Ex.: Técnica, Defesa" autofocus></label>
    <label class="field"><span>Descrição</span><input class="input" name="description" maxlength="300" value="${esc(c ? c.description || '' : '')}"></label>
    ${n ? '' : `<label class="field full row stk-check"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> <span style="margin:0">Critério ativo</span></label>`}
    <div class="err" id="grd-cf-err" role="alert"></div><button class="btn full" type="submit">${n ? 'Adicionar' : 'Salvar'}</button></form>`);
  const f = $('#grd-cf', w), err = $('#grd-cf-err', w);
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { name: f.elements.namedItem('name').value.trim(), description: f.elements.namedItem('description').value.trim(), ...(n ? {} : { active: f.elements.namedItem('active').checked }) };
    if (b.name.length < 2) { err.textContent = 'Informe o nome do critério.'; return; }
    try { const r = await grdSubmit(f, () => n ? api('POST', `/api/grad/systems/${s.id}/criteria`, b) : api('PUT', `/api/grad/criteria/${c.id}`, b)); closeSheet(); toast(n ? 'Critério adicionado.' : 'Critério atualizado.', 'success'); GRD.sys = r.system; GRD.systems = null; render(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}

// ---------- folhas: incluir aluno, promover, corrigir, observações ----------
async function grdEnrollSheet(sid, btn) {
  const avail = GRD.evo && GRD.evo.data ? GRD.evo.data.available : [];
  const systems = (await busy(btn, () => grdSystems(true))) || [];
  const opts = systems.filter(s => avail.some(a => a.id === s.id));
  if (!opts.length) { toast('O aluno já está em todos os sistemas ativos.', 'info'); return; }
  const stu = stuById(sid), rid = grdRid();
  const w = sheet(`${sheetHead('Incluir em uma modalidade')}${stu ? `<p class="muted small crm-conv-sub">${esc(stu.name)}</p>` : ''}<form id="grd-ef" class="stk-form" novalidate>
    <label class="field"><span>Sistema *</span><select class="input" name="system_id">${opts.map(s => crmOpt(s.id, grdSysName(s), opts[0].id)).join('')}</select></label>
    <div class="crm-conv-row"><label class="field"><span>Faixa atual *</span><select class="input" name="level_id"></select></label><label class="field"><span>Grau</span><select class="input" name="degree"></select></label></div>
    <label class="field"><span>Desde *</span><input class="input" type="date" name="since" value="${S.today}" max="${S.today}"></label>
    <label class="field"><span>Observação</span><textarea class="input" name="note" rows="2" maxlength="500" placeholder="Ex.: graduado em outra academia"></textarea></label>
    <p class="muted xs crm-hint">É o ponto de partida da trajetória (a faixa que o aluno já tem), não uma promoção. Não cria presença, conta ou cobrança.</p>
    <div class="err" id="grd-ef-err" role="alert"></div><button class="btn full" type="submit">Incluir</button></form>`);
  const f = $('#grd-ef', w), err = $('#grd-ef-err', w), sel = n => f.elements.namedItem(n);
  const paintDeg = () => { const s = opts.find(x => x.id === sel('system_id').value), l = s && s.levels.find(x => x.id === sel('level_id').value); sel('degree').innerHTML = Array.from({ length: (l ? l.degrees : 0) + 1 }, (_, d) => crmOpt(String(d), d ? `${d}º grau` : 'Sem grau', '0')).join(''); };
  const paint = () => { const s = opts.find(x => x.id === sel('system_id').value), ls = s ? s.levels.filter(l => l.active) : []; sel('level_id').innerHTML = ls.map(l => crmOpt(l.id, esc(l.name), ls[0] && ls[0].id)).join(''); paintDeg(); };
  sel('system_id').onchange = paint; sel('level_id').onchange = paintDeg; paint();
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { request_id: rid, student_id: sid, system_id: sel('system_id').value, level_id: sel('level_id').value, degree: +sel('degree').value, since: sel('since').value, note: sel('note').value.trim() };
    if (!b.level_id) { err.textContent = 'Escolha a faixa.'; return; }
    if (!b.since) { err.textContent = 'Informe desde quando o aluno tem essa graduação.'; return; }
    try { await grdSubmit(f, () => api('POST', '/api/grad/enrollments', b)); closeSheet(); toast('Aluno incluído na modalidade.', 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}
async function grdPromoteSheet(eid, btn) {
  const d = await busy(btn, () => api('GET', `/api/grad/enrollments/${eid}`)); if (!d) return;
  const e = d.enrollment, rid = grdRid();
  if (!d.ahead.length) { sheet(`${sheetHead('Promover')}<div class="card empty tight">${grdLabel(e.level.name, e.degree)} é a última etapa ativa deste sistema.</div>`); return; }
  const lv = id => d.levels.find(l => l.id === id);
  const optLabel = a => `${esc(a.level_name)}${grdDeg(a.degree)}${a.steps === 1 ? ' (próxima etapa)' : ` (pula ${plural(a.steps - 1, 'etapa', 'etapas')})`}`;
  const w = sheet(`${sheetHead('Promover')}<p class="muted small crm-conv-sub">${esc(e.student.name)} · ${grdSysName(e.system)}</p><form id="grd-pf" class="stk-form" novalidate>
    <div class="grd-now"><span class="muted xs">Graduação atual</span><div class="grd-cur">${grdBelt(e.level.color, e.level.color2, e.degree, e.level.degrees, true)}<b>${grdLabel(e.level.name, e.degree)}</b></div><span class="muted xs">desde ${ld(e.since)}</span></div>
    <label class="field"><span>Nova graduação *</span><select class="input" name="target">${d.ahead.map((a, i) => crmOpt(String(i), optLabel(a), '0')).join('')}</select></label>
    <div class="grd-now grd-next" data-next></div>
    <div class="crm-conv-row"><label class="field"><span>Data efetiva *</span><input class="input" type="date" name="effective_date" value="${S.today}" min="${e.since}" max="${S.today}"></label></div>
    <label class="field" data-just hidden><span>Justificativa do salto *</span><textarea class="input" name="justification" rows="2" maxlength="500" placeholder="Por que esta promoção pula etapas da sequência"></textarea></label>
    <label class="field"><span>Observação</span><textarea class="input" name="note" rows="2" maxlength="500"></textarea></label>
    <details class="grd-det"><summary><b>Informação de apoio</b> <span class="muted xs">não bloqueia a promoção</span></summary>${grdSupportHtml(d.support)}</details>
    <div class="grd-confirm" data-confirm hidden></div>
    <div class="err" id="grd-pf-err" role="alert"></div><button class="btn full" type="submit">Revisar promoção</button></form>`);
  const f = $('#grd-pf', w), err = $('#grd-pf-err', w), sel = n => f.elements.namedItem(n);
  const cur = () => d.ahead[+sel('target').value];
  const sync = () => { const a = cur(), l = lv(a.level_id); $('[data-just]', w).hidden = a.steps === 1;
    $('[data-next]', w).innerHTML = `<span class="muted xs">Nova graduação</span><div class="grd-cur">${grdBelt(l.color, l.color2, a.degree, l.degrees, true)}<b>${grdLabel(l.name, a.degree)}</b>${a.steps > 1 ? '<span class="tag warn">Salto de etapa</span>' : ''}</div>`; };
  // Confirmação em duas etapas na mesma folha: revisar mostra o resumo; qualquer mudança volta para a revisão.
  let armed = false;
  const disarm = () => { armed = false; $('[data-confirm]', w).hidden = true; f.querySelector('[type=submit]').textContent = 'Revisar promoção'; };
  sel('target').onchange = () => { err.textContent = ''; sync(); disarm(); }; sync();
  f.oninput = () => { err.textContent = ''; disarm(); };
  f.onsubmit = async ev => {
    ev.preventDefault();
    const a = cur(), when = sel('effective_date').value, just = sel('justification').value.trim();
    if (!when) { err.textContent = 'Informe a data efetiva.'; return; }
    if (when > S.today) { err.textContent = 'A data efetiva não pode estar no futuro.'; return; }
    if (when < e.since) { err.textContent = 'A data efetiva não pode ser anterior à graduação atual.'; return; }
    if (a.steps > 1 && just.length < 5) { err.textContent = 'Esta promoção pula etapas: escreva a justificativa.'; sel('justification').focus(); return; }
    const b = { request_id: rid, level_id: a.level_id, degree: a.degree, effective_date: when, justification: a.steps > 1 ? just : '', note: sel('note').value.trim(), expected_version: e.version };
    if (!armed) {
      armed = true; const c = $('[data-confirm]', w); c.hidden = false;
      c.innerHTML = `<b>Confirme a promoção</b><span>${esc(e.student.name)}: ${grdLabel(e.level.name, e.degree)} → ${grdLabel(a.level_name, a.degree)}, em ${ld(when)}${a.steps > 1 ? ', com salto de etapa' : ''}.</span><span class="muted xs">O registro fica no histórico e não se apaga. Erro só se corrige com uma correção do administrador.</span>`;
      f.querySelector('[type=submit]').textContent = 'Confirmar promoção'; c.scrollIntoView({ block: 'nearest' }); return;
    }
    try { await grdSubmit(f, () => api('POST', `/api/grad/enrollments/${eid}/promote`, b)); closeSheet(); toast(`Promoção registrada: ${a.level_name}${a.degree ? ` ${a.degree}º grau` : ''}.`, 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; disarm(); } }
  };
}
async function grdCorrectSheet(rec, btn) {
  const d = await busy(btn, () => api('GET', `/api/grad/enrollments/${rec.enrollment_id}`)); if (!d) return;
  const prev = rec.from, rid = grdRid();
  const opts = d.levels.flatMap(l => Array.from({ length: l.degrees + 1 }, (_, g) => ({ id: l.id, g, label: `${l.name}${grdDeg(g)}${l.active ? '' : ' (inativa)'}` })));
  const pre = prev ? opts.findIndex(o => o.id === prev.level_id && o.g === prev.degree) : opts.findIndex(o => o.id === rec.to.level_id && o.g === rec.to.degree);
  // Voltar à graduação anterior (anular uma promoção lançada por engano): a data sugerida é a do registro anterior (prev), em
  // que o aluno chegou naquela graduação. Outra graduação: a data do registro corrigido. A data nunca vai antes da anterior.
  const prevDate = rec.prev && rec.prev.effective_date, isPrev = o => !!(prev && o && o.id === prev.level_id && o.g === prev.degree);
  const suggest = o => (isPrev(o) && prevDate) || rec.effective_date;
  const w = sheet(`${sheetHead('Corrigir registro de graduação')}<p class="small" style="margin:0 0 8px">${GRD_KIND[rec.kind]}: ${rec.from ? `${grdLabel(rec.from.label, rec.from.degree)} → ` : ''}${grdLabel(rec.to.label, rec.to.degree)} em ${ld(rec.effective_date)}${rec.staff ? ` · ${esc(rec.staff.name)}` : ''}</p>
    <p class="muted small" style="margin:0 0 14px">A correção é um registro novo, ligado a este. O original continua no histórico, marcado como corrigido, e a graduação atual passa a ser a corrigida. Só o administrador corrige, sempre com justificativa.</p>
    <form id="grd-kf" class="stk-form" novalidate><label class="field"><span>Graduação correta *</span><select class="input" name="target">${opts.map((o, i) => crmOpt(String(i), esc(o.label), String(Math.max(0, pre)))).join('')}</select></label>
    ${prev ? `<p class="muted xs">Para anular uma promoção lançada por engano, escolha a graduação anterior (${grdLabel(prev.label, prev.degree)}).</p>` : ''}
    <label class="field"><span>Data efetiva correta *</span><input class="input" type="date" name="effective_date" value="${suggest(opts[Math.max(0, pre)])}" ${prevDate ? `min="${prevDate}" ` : ''}max="${S.today}"></label>
    <label class="field"><span>Justificativa *</span><textarea class="input" name="justification" rows="2" maxlength="500" autofocus></textarea></label>
    <label class="field"><span>Observação</span><textarea class="input" name="note" rows="2" maxlength="500"></textarea></label>
    <div class="err" id="grd-kf-err" role="alert"></div><button class="btn full danger" type="submit">Registrar correção</button></form>`);
  const f = $('#grd-kf', w), err = $('#grd-kf-err', w), sel = n => f.elements.namedItem(n);
  let dateTouched = false;
  f.oninput = e => { err.textContent = ''; if (e.target === sel('effective_date')) dateTouched = true; };
  // Trocar a graduação escolhida acompanha a data sugerida, até a pessoa mexer na data ela mesma.
  sel('target').addEventListener('change', () => { if (!dateTouched) sel('effective_date').value = suggest(opts[+sel('target').value]); });
  // Alguns seletores de data (nativos do celular) só disparam "change", sem "input": também contam como data escolhida pela pessoa.
  sel('effective_date').addEventListener('change', () => { dateTouched = true; });
  f.onsubmit = async e => {
    e.preventDefault();
    const o = opts[+sel('target').value], just = sel('justification').value.trim();
    if (just.length < 5) { err.textContent = 'Explique o motivo da correção.'; sel('justification').focus(); return; }
    const b = { request_id: rid, level_id: o.id, degree: o.g, effective_date: sel('effective_date').value, justification: just, note: sel('note').value.trim(), expected_version: d.enrollment.version };
    try { await grdSubmit(f, () => api('POST', `/api/grad/records/${rec.id}/correct`, b)); closeSheet(); toast('Correção registrada. O registro original ficou no histórico.', 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}
function grdNotesSheet(e) {
  const w = sheet(`${sheetHead('Observações técnicas')}<p class="muted small crm-conv-sub">${esc(e.student.name)} · ${grdSysName(e.system)}</p><form id="grd-nf" class="stk-form" novalidate>
    <label class="field"><span>Observações</span><textarea class="input" name="notes" rows="5" maxlength="2000" autofocus>${esc(e.notes || '')}</textarea></label>
    <div class="err" id="grd-nf-err" role="alert"></div><button class="btn full" type="submit">Salvar</button></form>`);
  const f = $('#grd-nf', w), err = $('#grd-nf-err', w);
  f.onsubmit = async ev => {
    ev.preventDefault();
    try { await grdSubmit(f, () => api('PUT', `/api/grad/enrollments/${e.id}/notes`, { notes: f.elements.namedItem('notes').value.trim() })); closeSheet(); toast('Observações salvas.', 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}

// ---------- folhas: avaliação ----------
async function grdEvalSheet(eid, mode, scheduled, btn) {
  const d = await busy(btn, () => api('GET', `/api/grad/enrollments/${eid}`)); if (!d) return;
  const e = d.enrollment, rid = grdRid(), sched = mode === 'agendada';
  const crit = d.criteria;
  const w = sheet(`${sheetHead(scheduled ? 'Registrar resultado' : sched ? 'Agendar avaliação' : 'Avaliação técnica')}<p class="muted small crm-conv-sub">${esc(e.student.name)} · ${grdSysName(e.system)} · ${grdLabel(e.level.name, e.degree)}</p>
    <form id="grd-vf" class="stk-form" novalidate>
    <div class="crm-conv-row"><label class="field"><span>${sched ? 'Data prevista *' : 'Data *'}</span><input class="input" type="date" name="date" value="${sched ? '' : S.today}" ${sched ? `min="${S.today}"` : `max="${S.today}"`}></label>
      <label class="field"><span>Avaliador${sched ? '' : ' *'}</span><select class="input" name="evaluator_id">${sched ? crmOpt('', 'A definir', '') : ''}${S.staff.filter(s => s.active !== 0 && s.active !== false).map(s => crmOpt(s.id, esc(s.name), scheduled && scheduled.evaluator ? scheduled.evaluator.id : sched ? '' : S.me.id)).join('')}</select></label></div>
    ${sched ? '' : `<div class="field"><span>Resultado *</span><div class="crm-kinds stk-kinds" role="radiogroup" aria-label="Resultado">${Object.entries(GRD_RES).map(([k, [l]]) => `<label class="crm-kind"><input type="radio" name="result" value="${k}"><span>${l}</span></label>`).join('')}</div></div>
      ${crit.length ? `<div class="field"><span>Critérios avaliados</span><p class="muted xs" style="margin:0 0 6px">Nota de 1 a 5 (opcional). Critério sem nota e sem comentário fica de fora.</p>
        <div class="grd-crit-f">${crit.map(c => `<div class="grd-crit" data-crit="${c.id}"><b>${esc(c.name)}</b><div class="seg grd-seg" role="group" aria-label="Nota de ${esc(c.name)}">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-n="${n}" aria-pressed="false">${n}</button>`).join('')}</div>
          <input class="input" name="c_${c.id}" maxlength="300" placeholder="Comentário" aria-label="Comentário sobre ${esc(c.name)}"></div>`).join('')}</div></div>` : '<p class="muted xs">Este sistema não tem critérios configurados: a avaliação fica com resultado e observações.</p>'}`}
    <label class="field"><span>Observações</span><textarea class="input" name="notes" rows="2" maxlength="2000">${esc(scheduled && scheduled.notes ? scheduled.notes : '')}</textarea></label>
    ${sched ? '' : '<label class="field"><span>Próximos pontos de desenvolvimento</span><textarea class="input" name="next_steps" rows="2" maxlength="1000"></textarea></label>'}
    <p class="muted xs crm-hint">${sched ? 'Fica como pendente até alguém registrar o resultado.' : 'A avaliação não promove o aluno: a promoção é uma ação separada.'}</p>
    <div class="err" id="grd-vf-err" role="alert"></div><button class="btn full" type="submit">${sched ? 'Agendar' : 'Registrar avaliação'}</button></form>`);
  const f = $('#grd-vf', w), err = $('#grd-vf-err', w), sel = n => f.elements.namedItem(n), score = {};
  $$('.grd-crit', w).forEach(row => $$('[data-n]', row).forEach(b => { b.onclick = () => { const id = row.dataset.crit, n = +b.dataset.n; score[id] = score[id] === n ? null : n;
    $$('[data-n]', row).forEach(x => { const on = +x.dataset.n === score[id]; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); }); }; }));
  f.addEventListener('input', () => { err.textContent = ''; }); f.addEventListener('change', () => { err.textContent = ''; });
  f.onsubmit = async ev => {
    ev.preventDefault();
    const date = sel('date').value;
    if (!date) { err.textContent = sched ? 'Informe a data prevista.' : 'Informe a data da avaliação.'; return; }
    let b;
    if (sched) b = { request_id: rid, enrollment_id: eid, status: 'agendada', scheduled_for: date, evaluator_id: sel('evaluator_id').value || null, notes: sel('notes').value.trim() };
    else {
      const result = (f.querySelector('[name=result]:checked') || {}).value;
      if (!result) { err.textContent = 'Escolha o resultado.'; return; }
      if (date > S.today) { err.textContent = 'A data da avaliação não pode estar no futuro.'; return; }
      b = { date, evaluator_id: sel('evaluator_id').value, result, notes: sel('notes').value.trim(), next_steps: sel('next_steps').value.trim(),
        scores: crit.map(c => ({ criterion_id: c.id, score: score[c.id] || null, comment: sel('c_' + c.id).value.trim() })).filter(s => s.score || s.comment) };
      if (!scheduled) Object.assign(b, { request_id: rid, enrollment_id: eid, status: 'realizada' });
    }
    try { await grdSubmit(f, () => scheduled ? api('POST', `/api/grad/evaluations/${scheduled.id}/record`, b) : api('POST', '/api/grad/evaluations', b)); closeSheet(); toast(sched ? 'Avaliação agendada.' : 'Avaliação registrada.', 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}
function grdCancelSheet(v) {
  const annul = v.status === 'realizada';
  const w = sheet(`${sheetHead(annul ? 'Anular avaliação' : 'Cancelar avaliação agendada')}<p class="muted small" style="margin:0 0 14px">${annul ? 'A avaliação continua no histórico, com o resultado e as notas, marcada como anulada. Não se desfaz.' : 'A avaliação agendada fica no histórico como cancelada.'}</p>
    <form id="grd-xf" novalidate><label class="field"><span>Motivo *</span><textarea class="input" name="reason" rows="2" maxlength="300" autofocus></textarea></label>
    <div class="err" id="grd-xf-err" role="alert"></div><button class="btn full danger" type="submit">${annul ? 'Anular' : 'Cancelar avaliação'}</button></form>`);
  const f = $('#grd-xf', w), err = $('#grd-xf-err', w);
  f.onsubmit = async e => {
    e.preventDefault(); const reason = f.elements.namedItem('reason').value.trim();
    if (reason.length < 3) { err.textContent = 'Informe o motivo.'; return; }
    try { await grdSubmit(f, () => api('POST', `/api/grad/evaluations/${v.id}/cancel`, { reason })); closeSheet(); toast(annul ? 'Avaliação anulada.' : 'Avaliação cancelada.', 'success'); grdChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
}

Object.assign(ACT, {
  'grd-sys-new': () => grdSysSheet(null),
  'grd-sys-edit': () => { if (GRD.sys) grdSysSheet(GRD.sys); },
  'grd-level-new': () => { if (GRD.sys) grdLevelSheet(GRD.sys, null); },
  'grd-level-edit': el => { const l = GRD.sys && GRD.sys.levels.find(x => x.id === el.dataset.id); if (l) grdLevelSheet(GRD.sys, l); },
  'grd-level-del': async el => {
    const s = GRD.sys, l = s && s.levels.find(x => x.id === el.dataset.id); if (!l) return;
    if (!(await confirmBox('Excluir faixa', `Excluir a faixa ${l.name}? Ela nunca foi usada por nenhum aluno.`, 'Excluir'))) return;
    const r = await busy(null, () => api('DELETE', `/api/grad/levels/${l.id}`), 'Faixa excluída.'); if (r) { GRD.sys = r.system; GRD.systems = null; render(); }
  },
  'grd-level-move': async el => {
    const s = GRD.sys; if (!s) return;
    const ids = s.levels.map(l => l.id), i = ids.indexOf(el.dataset.id), j = i + +el.dataset.dir; if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    const r = await busy(el, () => api('PUT', `/api/grad/systems/${s.id}/order`, { level_ids: ids })); if (r) { GRD.sys = r.system; GRD.systems = null; render(); }
  },
  'grd-crit-new': () => { if (GRD.sys) grdCritSheet(GRD.sys, null); },
  'grd-crit-edit': el => { const c = GRD.sys && GRD.sys.criteria.find(x => x.id === el.dataset.id); if (c) grdCritSheet(GRD.sys, c); },
  'grd-enroll': el => grdEnrollSheet(el.dataset.id, el),
  'grd-promote': el => grdPromoteSheet(el.dataset.id, el),
  'grd-correct': el => { const r = grdFindRec(el.dataset.id); if (r) grdCorrectSheet(r, el); },
  'grd-notes': el => { const e = grdFindEnr(el.dataset.id); if (e) grdNotesSheet(e); },
  'grd-eval': el => grdEvalSheet(el.dataset.id, el.dataset.mode || 'realizada', null, el),
  'grd-ev-record': el => { const v = grdFindEv(el.dataset.id); if (v) grdEvalSheet(v.enrollment_id, 'realizada', v, el); },
  'grd-ev-cancel': el => { const v = grdFindEv(el.dataset.id); if (v) grdCancelSheet(v); },
  'grd-more': el => grdLoadList(el.dataset.id, true),
  'grd-ov-retry': () => { GRD.ovErr = ''; grdLoadOv(); },
  'grd-list-retry': () => { GRD.recErr = ''; GRD.evErr = ''; lastRoute = ''; render(); },
  'grd-sys-retry': () => { GRD.sysErr = ''; grdSystems(true).then(() => render()); },
  'grd-sysd-retry': () => { GRD.sysDErr = ''; render(); },
  'grd-evo-retry': () => { if (GRD.evo) grdLoadEvo(GRD.evo.sid); }
});
