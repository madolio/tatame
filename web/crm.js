/* TATAME — CRM, telas (CRM-03): subabas Interessados e Acompanhamento de Alunos (decisão D2) e a ficha do interessado.
   Carregado depois de app.js e usa o mesmo escopo (S, api, sheet, render, VIEWS, ACT...). Toda regra é do servidor
   (/api/crm/*, docs/crm.md): validação, permissão, duplicidade e paginação. A tela só exibe, avisa e envia.
   Nada aqui grava presença, cria aluno ou converte interessado. */
'use strict';

const CRM_SRC = { indicacao: 'Indicação', instagram: 'Instagram', whatsapp: 'WhatsApp', site: 'Site', passou_na_porta: 'Passou na porta', evento: 'Evento', ex_aluno: 'Ex-aluno', outro: 'Outro' };
const CRM_REL = { proprio: 'A própria pessoa', pai_mae: 'Pai ou mãe', outro: 'Outra pessoa' };
const CRM_ST = { aberto: 'Em aberto', convertido: 'Convertido', perdido: 'Perdido' };
// Lista: a situação da API (status) e os arquivados (exclusão lógica, à parte da situação) num só seletor.
const CRM_VIEWS = { aberto: 'Em aberto', convertido: 'Convertidos', perdido: 'Perdidos', todos: 'Todas as situações', arquivados: 'Arquivados' };
const CRM_REF = ['indicacao', 'ex_aluno'];   // origens que aceitam aluno relacionado (quem indicou / ficha anterior)
const CRM_PAGE = 50;
P.archive = '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>';
const crmNoFilter = () => ({ q: '', view: 'aberto', stage: '', owner: '', source: '' });
const CRM = {
  f: crmNoFilter(), items: [], next: null, stages: null, loaded: false, loading: false, more: false, error: '', stale: true, seq: 0, qt: 0,
  detail: null, detailErr: '', dLoading: null, dseq: 0, dups: null, dupSeq: 0
};

// ---------- formatação ----------
const CRM_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const crmDay = iso => iso ? CRM_DAY.format(new Date(iso)) : null;   // dia do registro no fuso da academia
function crmWhen(iso) {
  const d = crmDay(iso); if (!d) return '–';
  const n = dayDiff(d);
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : n < 7 ? `há ${n} dias` : `${sd(d)}${d.slice(0, 4) !== S.today.slice(0, 4) ? ` de ${d.slice(0, 4)}` : ''}`;
}
const crmStamp = iso => iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
function crmAge(b) {
  if (!b) return null;
  const [y, m, d] = b.split('-').map(Number), [ty, tm, td] = S.today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
const crmStageTag = l => `<span class="tag${l.stage.outcome === 'ganho' ? ' good' : l.stage.outcome === 'perdido' ? ' warn' : ''}">${esc(l.stage.name)}</span>`;
const crmStatusTag = l => l.status !== 'aberto' ? `<span class="tag">${CRM_ST[l.status] || esc(l.status)}</span>` : '';
// Situação em minúsculas para o meio da frase (aluno: ativo/trancado/inativo; interessado: aberto/convertido/perdido).
const crmStuSt = st => esc((STATUS[st] || st || '').toLowerCase());
const crmLeadSt = st => esc((CRM_ST[st] || st || '').toLowerCase());
// Quem fez o contato, quando não foi a própria pessoa (D3: não é responsável legal nem financeiro).
const crmVia = l => l.contact_relation === 'proprio' ? '' : `${l.contact_relation === 'pai_mae' ? 'Pai ou mãe' : 'Contato'}${l.contact_name ? `: ${esc(l.contact_name)}` : ''}`;
const crmOpt = (v, label, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${label}</option>`;

// ---------- lista (GET /api/crm/leads, paginação por cursor) ----------
function crmQuery(cursor) {
  const f = CRM.f, p = new URLSearchParams(), arch = f.view === 'arquivados';
  p.set('status', arch ? 'todos' : f.view);
  if (arch) p.set('archived', '1');
  for (const k of ['stage', 'owner', 'source']) if (f[k]) p.set(k, f[k]);
  if (f.q.trim()) p.set('q', f.q.trim());
  p.set('limit', String(CRM_PAGE));
  if (cursor) p.set('cursor', cursor);
  return '/api/crm/leads?' + p;
}
const crmFiltered = () => { const f = CRM.f; return !!(f.q.trim() || f.stage || f.owner || f.source || f.view !== 'aberto'); };

// more = false: primeira página com os filtros atuais; true: próxima página (cursor). Respostas de uma consulta já
// substituída (filtro mudou no meio) são descartadas pelo número de sequência.
async function crmLoad(more = false) {
  if (more && (!CRM.next || CRM.loading || CRM.more)) return;
  const seq = more ? CRM.seq : ++CRM.seq;
  if (more) CRM.more = true; else { CRM.loading = true; CRM.more = false; CRM.stale = false; }
  let r = null, error = '';
  try { r = await api('GET', crmQuery(more ? CRM.next : null)); }
  catch (e) {
    if (e.status === 401) { if (seq === CRM.seq) { CRM.loading = CRM.more = false; CRM.stale = true; } return; }   // login de novo: recarrega depois
    error = e.message;
  }
  if (seq !== CRM.seq) return;
  if (more) CRM.more = false; else CRM.loading = false;
  if (r) {
    CRM.stages = r.stages;
    if (more) { const seen = new Set(CRM.items.map(i => i.id)); CRM.items = CRM.items.concat(r.items.filter(i => !seen.has(i.id))); }
    else CRM.items = r.items;
    CRM.next = r.next_cursor; CRM.loaded = true; CRM.error = '';
  } else if (more) toast(error, 'error');
  else { CRM.error = error; CRM.loaded = false; CRM.items = []; CRM.next = null; }
  crmPaint();
}
function crmReload() { crmLoad(false); crmPaint(); }
// Atualiza só a área de resultados: a busca não perde o foco nem o que está sendo digitado.
function crmPaint() {
  const box = $('#crm-results'); if (!box) return;
  box.innerHTML = crmResults();
  box.setAttribute('aria-busy', String(CRM.loading));
  const st = $('#crm-stage');   // as etapas chegam com a primeira página
  if (st && CRM.stages && st.dataset.n !== String(CRM.stages.length)) { st.innerHTML = crmStageOpts(); st.dataset.n = CRM.stages.length; }
}
const crmStageOpts = () => crmOpt('', 'Todas as etapas', CRM.f.stage) + (CRM.stages || []).map(s => crmOpt(s.id, esc(s.name), CRM.f.stage)).join('');

function crmToolbar() {
  const f = CRM.f, staff = S.staff.filter(s => s.id !== S.me.id);
  return `<div class="crm-toolbar">
    <label class="search">${I('search', 15)}<input class="input" id="crm-q" maxlength="80" placeholder="Nome, e-mail ou telefone" value="${esc(f.q)}" aria-label="Buscar interessado por nome, contato, e-mail ou telefone" autocomplete="off" enterkeyhint="search"></label>
    <div class="crm-filters">
      <select class="input" id="crm-view" aria-label="Situação">${Object.entries(CRM_VIEWS).map(([k, l]) => crmOpt(k, l, f.view)).join('')}</select>
      <select class="input" id="crm-stage" aria-label="Etapa" data-n="${CRM.stages ? CRM.stages.length : ''}">${crmStageOpts()}</select>
      <select class="input" id="crm-owner" aria-label="Responsável">${crmOpt('', 'Toda a equipe', f.owner)}${crmOpt('eu', 'Comigo', f.owner)}${crmOpt('nenhum', 'Sem responsável', f.owner)}${staff.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativo)'), f.owner)).join('')}</select>
      <select class="input" id="crm-source" aria-label="Origem">${crmOpt('', 'Todas as origens', f.source)}${Object.entries(CRM_SRC).map(([k, l]) => crmOpt(k, l, f.source)).join('')}</select>
    </div></div>`;
}

function crmRow(l) {
  const via = crmVia(l);
  return `<a class="item crm-row" href="#interessado/${l.id}">
    <span class="crm-c-name"><span class="avatar">${esc(initials(l.name))}</span><span class="grow"><b class="ellipsis">${esc(l.name)}</b>${via ? `<span class="muted xs ellipsis">${via}</span>` : ''}</span></span>
    <span class="crm-meta"><span class="crm-l">
      <span class="crm-c-stage">${crmStageTag(l)}${crmStatusTag(l)}${l.archived && CRM.f.view !== 'arquivados' ? '<span class="tag">Arquivado</span>' : ''}</span>
      <span class="crm-c-contact ellipsis">${esc(l.phone || l.email || '')}</span>
      <span class="crm-c-source">${CRM_SRC[l.source] || esc(l.source)}</span></span><span class="crm-l">
      <span class="crm-c-owner ellipsis">${l.owner ? `<span class="crm-m-l">Responsável: </span>${esc(l.owner.name)}` : 'Sem responsável'}</span>
      <span class="crm-c-upd" title="Atualizado em ${crmStamp(l.updated_at)}"><span class="crm-m-l">atualizado </span>${crmWhen(l.updated_at)}</span>
    </span></span></a>`;
}

function crmEmpty() {
  const f = CRM.f, other = f.q.trim() || f.stage || f.owner || f.source;
  const clear = '<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-clear">Limpar filtros</button></div>';
  if (other) return `<div class="card empty"><b>Nenhum interessado encontrado</b>Revise a busca ou os filtros.${clear}</div>`;
  if (f.view === 'arquivados') return `<div class="card empty"><b>Nenhum interessado arquivado</b>Quem for arquivado sai da lista e fica aqui, para restaurar quando quiser.${clear}</div>`;
  if (f.view !== 'aberto') return `<div class="card empty"><b>Nenhum interessado nesta situação</b>${clear}</div>`;
  return `<div class="card empty"><b>Nenhum interessado em aberto</b>Cadastre quem procurou a academia: nome, telefone ou e-mail e a origem do contato. O cadastro não cria aluno nem presença.
    <div class="crm-empty-act"><button class="btn sm" data-act="crm-new">${I('plus', 15)} Novo interessado</button></div></div>`;
}
function crmResults() {
  if (CRM.error) return `<div class="card empty"><b>Não foi possível carregar os interessados</b>${esc(CRM.error)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-retry">Tentar de novo</button></div></div>`;
  if (!CRM.loaded) return `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(4)}</div>`;
  const n = CRM.items.length;
  if (!n) return crmEmpty();
  return `<div class="crm-status"><span class="muted xs" id="crm-count">${CRM.next ? `Mostrando ${n}` : `${n} interessado${n === 1 ? '' : 's'}`}</span>${crmFiltered() ? '<button class="link" data-act="crm-clear">Limpar filtros</button>' : ''}</div>
    <div class="crm-thead" aria-hidden="true"><span>Interessado</span><span>Contato</span><span>Etapa</span><span>Origem</span><span>Responsável</span><span>Atualizado</span></div>
    <div class="list crm-list" id="crm-list">${CRM.items.map(crmRow).join('')}</div>
    ${CRM.next ? `<div class="crm-more"><button class="btn ghost${CRM.more ? ' loading' : ''}" data-act="crm-more" ${CRM.loading ? 'disabled' : ''}>Carregar mais</button></div>` : ''}`;
}
function crmBindList() {
  const qi = $('#crm-q');
  qi.oninput = () => { CRM.f.q = qi.value; clearTimeout(CRM.qt); CRM.qt = setTimeout(crmReload, 350); };
  qi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(CRM.qt); crmReload(); } };
  for (const k of ['view', 'stage', 'owner', 'source']) { const s = $('#crm-' + k); s.onchange = () => { CRM.f[k] = s.value; crmReload(); }; }
}

const crmTop = tab => `<div class="top"><div><h1>Alunos</h1><div class="sub">${tab === 'interessados' ? 'Quem procurou a academia para treinar' : 'Acompanhamento de quem já treina'}</div></div>
  ${tab === 'interessados' ? `<button class="btn ghost sm" data-act="crm-new">${I('plus', 15)} Novo interessado</button>` : ''}</div>`;

VIEWS.interessados = () => {
  if (lastRoute !== 'interessados/') CRM.stale = true;   // ao entrar na subaba a lista é sempre recarregada (a equipe toda cadastra)
  if (CRM.stale && !CRM.loading) crmLoad(false);
  return {
    html: `${crmTop('interessados')}${alunosTabs('interessados')}<div class="tab-body">${crmToolbar()}<div id="crm-results" aria-busy="${CRM.loading}">${crmResults()}</div></div>`,
    after: crmBindList
  };
};

// Ainda sem funções próprias (retornos e tarefas de alunos vêm depois). Só aponta para o que já existe: o filtro de ausência,
// calculado pelas presenças confirmadas na chamada.
VIEWS.acompanhamento = () => {
  const risk = S.dashboard.risk_list.length;
  return {
    html: `${crmTop('acompanhamento')}${alunosTabs('acompanhamento')}<div class="tab-body"><div class="card empty crm-soon"><b>Acompanhamento dos alunos</b>
      Aqui vão ficar os retornos e as tarefas de acompanhamento de quem já treina, como o contato com quem parou de vir. Esta parte ainda está em construção: nada é registrado por aqui.
      <div class="crm-empty-act">${risk ? `<a class="btn ghost sm" href="#alunos" data-act="filter-risk">Ver ${risk} aluno${risk === 1 ? '' : 's'} sem treinar há 14+ dias</a>` : '<span class="muted xs">Todos os alunos ativos treinaram nas últimas duas semanas.</span>'}</div></div></div>`
  };
};

// ---------- duplicidade (aviso, nunca bloqueio) ----------
function crmDupParams(v, exclude) {
  const p = new URLSearchParams(), name = (v.name || '').trim(), phone = (v.phone || '').trim(), email = (v.email || '').trim();
  if (name.length >= 2) p.set('name', name);
  if (phone.replace(/\D/g, '').length >= 8) p.set('phone', phone);
  if (email.includes('@')) p.set('email', email);
  if (![...p.keys()].length) return null;   // nada completo o bastante para comparar
  if (exclude) p.set('exclude', exclude);
  return p.toString();
}
// links = false no formulário: sair dele perderia o que foi digitado.
function crmDupsHtml(r, links) {
  const list = [...r.students.map(s => ({ ...s, kind: 'aluno' })), ...r.leads.map(x => ({ ...x, kind: 'interessado' }))];
  if (!list.length) return '';
  const why = m => m.map(k => ({ telefone: 'mesmo telefone', email: 'mesmo e-mail', nome: 'mesmo nome' }[k])).join(', ');
  const what = x => x.kind === 'aluno' ? `aluno${x.status !== 'ativo' ? ` ${crmStuSt(x.status)}` : ''}`
    : `interessado${x.status !== 'aberto' ? ` ${crmLeadSt(x.status)}` : ''}${x.archived ? ' arquivado' : ''} · ${esc(x.stage)}`;
  return `<div class="crm-dups"><div class="crm-dups-h">${I('alert', 15)}<b>Possível duplicidade</b></div>
    <p>${links ? 'Há cadastros parecidos com este.' : 'Confira antes de salvar.'} Famílias costumam dividir telefone e e-mail; o cadastro não é bloqueado.</p>
    <ul>${list.map(x => `<li>${links ? `<a href="#${x.kind === 'aluno' ? 'aluno' : 'interessado'}/${x.id}">${esc(x.name)}</a>` : `<b>${esc(x.name)}</b>`} <span class="muted">${what(x)} · ${why(x.matches)}</span></li>`).join('')}</ul></div>`;
}
async function crmFormDups(f, l) {
  const box = $('#crm-dups', f); if (!box) return;
  const val = k => f.elements.namedItem(k).value;
  const q = crmDupParams({ name: val('name'), phone: val('phone'), email: val('email') }, l && l.id);
  const seq = ++CRM.dupSeq;
  if (!q) { box.innerHTML = ''; return; }
  let r;
  try { r = await api('GET', '/api/crm/duplicates?' + q); } catch { return; }   // o aviso é só ajuda: falhar não impede o cadastro
  if (seq === CRM.dupSeq && box.isConnected) box.innerHTML = crmDupsHtml(r, false);
}
async function crmLoadDups(l) {
  CRM.dups = null;
  if (l.status === 'convertido') return;   // já é aluno: a ficha do aluno é a referência
  const q = crmDupParams(l, l.id); if (!q) return;
  let r;
  try { r = await api('GET', '/api/crm/duplicates?' + q); } catch { return; }
  if (!CRM.detail || CRM.detail.lead.id !== l.id) return;
  CRM.dups = r;
  const box = $('#crm-ddups'); if (box) box.innerHTML = crmDupsHtml(r, true);
}

// ---------- ficha (GET /api/crm/leads/:id) ----------
async function crmLoadDetail(id) {
  const seq = ++CRM.dseq;
  CRM.dLoading = id;
  let d = null, err = null;
  try { d = await api('GET', '/api/crm/leads/' + id); } catch (e) { err = e; }
  if (seq !== CRM.dseq) return;
  CRM.dLoading = null;
  if (err) {
    if (err.status === 401) return;
    if (err.status === 404) { toast(err.message, 'error'); CRM.stale = true; if (route()[0] === 'interessado') location.hash = 'interessados'; return; }
    CRM.detailErr = err.message;
  } else { CRM.detail = d; CRM.detailErr = ''; crmLoadDups(d.lead); }
  if (route()[0] === 'interessado' && route()[1] === id) render();
}

VIEWS.interessado = id => {
  if (lastRoute !== 'interessado/' + id) { CRM.detail = null; CRM.detailErr = ''; CRM.dups = null; CRM.dLoading = null; }   // ao abrir, sempre do servidor
  if (!CRM.detail && !CRM.detailErr && CRM.dLoading !== id) crmLoadDetail(id);
  const back = `<a class="back" href="#interessados">${I('left', 16)} Interessados</a>`;
  if (CRM.detailErr) return { html: `<div class="top crumbs">${back}</div><div class="card empty"><b>Não foi possível abrir o interessado</b>${esc(CRM.detailErr)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-detail-retry">Tentar de novo</button></div></div>` };
  if (!CRM.detail || CRM.detail.lead.id !== id) return { html: `<div class="top crumbs">${back}</div><div class="skeleton" style="height:90px"></div><div class="skeleton" style="height:180px"></div>` };
  const { lead: l, referred_student: ref, student: stu, created_by: by } = CRM.detail;
  const digits = l.phone ? l.phone.replace(/\D/g, '') : '';
  const age = crmAge(l.birth_date);
  const none = '<span class="muted">Não informado</span>';
  const rows = [
    ['Telefone', l.phone ? `<a href="tel:${l.phone.trim().startsWith('+') ? '+' : ''}${digits}">${esc(l.phone)}</a>` : none],
    ['E-mail', l.email ? `<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : none],
    ['Etapa', esc(l.stage.name)],
    ['Responsável', l.owner ? esc(l.owner.name) : '<span class="muted">Sem responsável</span>'],
    ['Origem', `${CRM_SRC[l.source] || esc(l.source)}${l.source_detail ? `<br><span class="muted">${esc(l.source_detail)}</span>` : ''}`],
    ref ? [l.source === 'ex_aluno' ? 'Ficha anterior' : 'Indicado por', `<a href="#aluno/${ref.id}">${esc(ref.name)}</a>${ref.status !== 'ativo' ? ` <span class="muted">(${crmStuSt(ref.status)})</span>` : ''}`] : null,
    ['Quem fez o contato', l.contact_relation === 'proprio' ? CRM_REL.proprio : `${CRM_REL[l.contact_relation]}${l.contact_name ? `: ${esc(l.contact_name)}` : ''}`],
    l.interest ? ['Interesse', esc(l.interest)] : null,
    l.birth_date ? ['Nascimento', `${ld(l.birth_date)}${age != null ? ` <span class="muted">· ${age} ano${age === 1 ? '' : 's'}</span>` : ''}`] : null,
    ['Cadastro', `${ld(crmDay(l.created_at))}${by ? `<br><span class="muted">por ${esc(by.name)}</span>` : ''}`],
    ['Última atualização', `<span title="${crmStamp(l.updated_at)}">${cap(crmWhen(l.updated_at))}</span>`]
  ].filter(Boolean);
  let note = '';
  if (l.archived) note = `<div class="crm-note"><div class="grow"><b>Arquivado</b><span>Fora da lista de interessados desde ${ld(crmDay(l.archived_at))}. Para editar, restaure.</span></div><button class="btn sm" data-act="crm-archive" data-v="0">${I('undo', 15)} Restaurar</button></div>`;
  else if (l.status === 'convertido') note = `<div class="crm-note good"><div class="grow"><b>Convertido em aluno</b><span>${stu ? `<a href="#aluno/${stu.id}">${esc(stu.name)}</a> · ` : ''}${ld(crmDay(l.converted_at))}. Os dados agora ficam na ficha do aluno.</span></div></div>`;
  else if (l.status === 'perdido') note = `<div class="crm-note"><div class="grow"><b>Marcado como perdido</b><span>${l.lost_reason ? esc(l.lost_reason) : 'Sem motivo registrado.'}</span></div></div>`;
  const acts = [];
  if (!l.archived && l.status === 'aberto') acts.push(`<button class="btn" data-act="crm-edit">${I('edit', 15)} Editar dados</button>`);
  if (!l.archived) acts.push(`<button class="btn ghost" data-act="crm-archive" data-v="1">${I('archive', 15)} Arquivar</button>`);
  return {
    html: `<div class="top crumbs">${back}${digits ? `<a class="btn ghost sm" href="https://wa.me/${digits.replace(/^(?!55)/, '55')}" target="_blank" rel="noopener">${I('phone', 15)} WhatsApp</a>` : ''}</div>
    <div class="hero crm-hero"><div class="hero-id"><div class="avatar">${esc(initials(l.name))}</div>
      <div class="grow"><h1>${esc(l.name)}</h1><div class="sub crm-sub">${crmStageTag(l)}${crmStatusTag(l)}${l.archived ? '<span class="tag">Arquivado</span>' : ''}<span>Interessado · ${CRM_SRC[l.source] || esc(l.source)}</span></div></div></div></div>
    ${note}
    <section class="card crm-card" aria-label="Dados do interessado"><dl class="crm-dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
    <div id="crm-ddups">${CRM.dups ? crmDupsHtml(CRM.dups, true) : ''}</div>
    ${acts.length ? `<div class="crm-acts">${acts.join('')}</div>` : ''}`
  };
};

// ---------- cadastro e edição (POST / PUT) ----------
// As etapas vêm com a lista. Quem abriu a ficha direto (sem passar pela lista) busca uma página mínima só para tê-las.
async function crmLoadStages() {
  if (CRM.stages) return;
  try { CRM.stages = (await api('GET', '/api/crm/leads?limit=1')).stages; } catch { /* sem etapas: o servidor usa a primeira */ }
}
function crmFormHtml(l) {
  const n = !l, v = l || { contact_relation: 'proprio', source: '', owner: { id: S.me.id } };
  const stages = (CRM.stages || []).filter(s => s.outcome === 'aberto');
  // Edição: a etapa e o responsável atuais aparecem mesmo se desativados depois (e só são enviados se mudarem).
  if (!n && !stages.some(s => s.id === l.stage.id)) stages.unshift({ id: l.stage.id, name: l.stage.name });
  const owners = S.staff.filter(s => s.active).map(s => ({ id: s.id, name: s.name }));
  if (!n && l.owner && !owners.some(s => s.id === l.owner.id)) owners.push({ id: l.owner.id, name: `${l.owner.name} (inativo)` });
  const owner = v.owner ? v.owner.id : '';
  const studs = [...S.students].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const showRef = CRM_REF.includes(v.source), showContact = v.contact_relation !== 'proprio';
  return `<form id="crm-form" class="form-grid" novalidate>
    <label class="field full"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(v.name || '')}" autocomplete="off" required ${n ? 'autofocus' : ''}></label>
    <label class="field"><span>Telefone (WhatsApp)</span><input class="input" name="phone" type="tel" inputmode="tel" maxlength="30" value="${esc(v.phone || '')}" autocomplete="off"></label>
    <label class="field"><span>E-mail</span><input class="input" name="email" type="email" maxlength="120" value="${esc(v.email || '')}" autocomplete="off"></label>
    <p class="full muted xs crm-hint">Informe pelo menos um telefone ou um e-mail para retorno.</p>
    <div class="full" id="crm-dups" aria-live="polite"></div>
    <label class="field"><span>Origem *</span><select class="input" name="source" required>${v.source ? '' : '<option value="">Escolha…</option>'}${Object.entries(CRM_SRC).map(([k, s]) => crmOpt(k, s, v.source)).join('')}</select></label>
    <label class="field"><span>Detalhe da origem</span><input class="input" name="source_detail" maxlength="120" value="${esc(v.source_detail || '')}" placeholder="Ex.: post da turma kids"></label>
    <label class="field full" data-crm-ref ${showRef ? '' : 'hidden'}><span id="crm-ref-l">${v.source === 'ex_aluno' ? 'Ficha anterior (ex-aluno)' : 'Aluno que indicou'}</span>
      <select class="input" name="referred_student_id">${crmOpt('', 'Nenhum', v.referred_student_id || '')}${studs.map(s => crmOpt(s.id, esc(s.name) + (s.status !== 'ativo' ? ` (${crmStuSt(s.status)})` : ''), v.referred_student_id || '')).join('')}</select></label>
    <label class="field full"><span>Interesse</span><input class="input" name="interest" maxlength="80" value="${esc(v.interest || '')}" placeholder="Ex.: turma kids, adulto iniciante, competição"></label>
    <label class="field"><span>Nascimento</span><input class="input" type="date" name="birth_date" value="${v.birth_date || ''}" max="${S.today}"></label>
    <label class="field"><span>Quem fez o contato</span><select class="input" name="contact_relation">${Object.entries(CRM_REL).map(([k, s]) => crmOpt(k, s, v.contact_relation)).join('')}</select></label>
    <label class="field full" data-crm-contact ${showContact ? '' : 'hidden'}><span>Nome de quem fez o contato</span><input class="input" name="contact_name" maxlength="80" value="${esc(v.contact_name || '')}" autocomplete="off"></label>
    <p class="full muted xs crm-hint" data-crm-contact ${showContact ? '' : 'hidden'}>Só registra quem falou com a academia. Não é responsável legal nem financeiro.</p>
    <label class="field"><span>Etapa</span><select class="input" name="stage_id">${stages.length ? stages.map(s => crmOpt(s.id, esc(s.name), n ? stages[0].id : l.stage.id)).join('') : crmOpt('', 'Primeira etapa do funil', '')}</select></label>
    <label class="field"><span>Responsável</span><select class="input" name="owner_id">${crmOpt('', 'Sem responsável', owner)}${owners.map(s => crmOpt(s.id, esc(s.name) + (s.id === S.me.id ? ' (você)' : ''), owner)).join('')}</select></label>
    <div class="err full" id="crm-err" role="alert"></div>
    <button class="btn full" type="submit">${n ? 'Cadastrar interessado' : 'Salvar dados'}</button>
  </form>`;
}
// PUT substitui todos os dados: campos vazios vão vazios (o servidor grava nulo). Etapa e responsável, na edição, só se mudaram.
function crmPayload(f, l) {
  const g = k => (f.elements.namedItem(k).value || '').trim();
  const b = { name: g('name'), phone: g('phone'), email: g('email'), source: g('source'), source_detail: g('source_detail'), interest: g('interest'),
    birth_date: g('birth_date'), contact_relation: g('contact_relation') || 'proprio', contact_name: g('contact_name'),
    referred_student_id: g('referred_student_id'), stage_id: g('stage_id'), owner_id: g('owner_id') };
  if (!CRM_REF.includes(b.source)) b.referred_student_id = '';
  if (b.contact_relation === 'proprio') b.contact_name = '';
  if (!b.stage_id || (l && b.stage_id === l.stage.id)) delete b.stage_id;
  if (l && b.owner_id === (l.owner ? l.owner.id : '')) delete b.owner_id;
  return b;
}
// Mesmas regras do servidor, para avisar antes de enviar. A palavra final é sempre a do servidor.
function crmCheck(b) {
  if (b.name.length < 2) return ['Informe o nome do interessado (pelo menos 2 letras).', 'name'];
  if (!b.phone && !b.email) return ['Informe um telefone ou um e-mail para retorno.', 'phone'];
  const d = b.phone.replace(/\D/g, '');
  if (b.phone && (d.length < 8 || d.length > 15)) return ['Telefone inválido: informe o número com DDD (8 a 15 dígitos).', 'phone'];
  if (b.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email)) return ['E-mail inválido.', 'email'];
  if (!b.source) return ['Escolha a origem do contato.', 'source'];
  if (b.contact_name && b.contact_name.length < 2) return ['O nome de quem fez o contato precisa ter pelo menos 2 letras.', 'contact_name'];
  return null;
}
async function crmOpenForm(l, btn) {
  if (!CRM.stages) { if (btn) btn.classList.add('loading'); await crmLoadStages(); if (btn) btn.classList.remove('loading'); }
  const n = !l;
  const w = sheet(`${sheetHead(n ? 'Novo interessado' : 'Editar interessado')}${crmFormHtml(l)}`);
  const f = $('#crm-form', w), el = k => f.elements.namedItem(k);
  const sync = () => {
    const src = el('source').value, rel = el('contact_relation').value;
    $$('[data-crm-ref]', f).forEach(x => { x.hidden = !CRM_REF.includes(src); });
    $('#crm-ref-l', f).textContent = src === 'ex_aluno' ? 'Ficha anterior (ex-aluno)' : 'Aluno que indicou';
    $$('[data-crm-contact]', f).forEach(x => { x.hidden = rel === 'proprio'; });
  };
  el('source').onchange = sync; el('contact_relation').onchange = sync;
  let t = 0;
  const typed = () => { clearTimeout(t); t = setTimeout(() => crmFormDups(f, l), 400); };
  for (const k of ['name', 'phone', 'email']) el(k).addEventListener('input', typed);
  if (!n) crmFormDups(f, l);
  const clearErr = () => { const x = $('#crm-err', f); if (x && x.textContent) x.textContent = ''; };   // a pessoa está corrigindo
  f.addEventListener('input', clearErr); f.addEventListener('change', clearErr);
  f.onsubmit = async e => {
    e.preventDefault();
    const err = $('#crm-err', f); err.textContent = '';
    const b = crmPayload(f, l), bad = crmCheck(b);
    if (bad) { err.textContent = bad[0]; el(bad[1]).focus(); return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      const r = n ? await api('POST', '/api/crm/leads', b) : await api('PUT', '/api/crm/leads/' + l.id, b);
      CRM.stale = true; clearTimeout(t);
      closeSheet();
      if (n) {
        const d = r.possible_duplicates, dup = d && d.leads.length + d.students.length;
        toast(dup ? 'Interessado cadastrado. Há possível duplicidade: confira na ficha.' : 'Interessado cadastrado.', 'success');
        location.hash = 'interessado/' + r.lead.id;
      } else {
        const rs = r.lead.referred_student_id ? stuById(r.lead.referred_student_id) : null;
        CRM.detail = { ...CRM.detail, lead: r.lead, referred_student: rs ? { id: rs.id, name: rs.name, status: rs.status } : null };
        toast('Dados salvos.', 'success'); render(); crmLoadDups(r.lead);
      }
    } catch (e2) {
      if (e2.status === 401) return;
      err.textContent = e2.message;
      if (e2.status === 409 && !n) crmLoadDetail(l.id);   // mudou no servidor (arquivado, convertido...): a ficha mostra o estado atual
    } finally { sub.classList.remove('loading'); }
  };
}

Object.assign(ACT, {
  'crm-new': el => crmOpenForm(null, el),
  'crm-edit': el => { if (CRM.detail) crmOpenForm(CRM.detail.lead, el); },
  'crm-archive': async el => {
    const l = CRM.detail && CRM.detail.lead; if (!l) return;
    const arch = el.dataset.v !== '0';
    if (arch && !(await confirmBox('Arquivar interessado?', 'Ele sai da lista de interessados. Os dados ficam guardados e dá para restaurar em Arquivados.', 'Arquivar', false))) return;
    const r = await busy(el, () => api('POST', `/api/crm/leads/${l.id}/archive`, arch ? undefined : { archived: false }), arch ? 'Interessado arquivado.' : 'Interessado restaurado.');
    CRM.stale = true;
    if (r) { CRM.detail = { ...CRM.detail, lead: r.lead }; render(); }
    else crmLoadDetail(l.id);   // recusado (409/404): a ficha volta a mostrar o que está no servidor
  },
  'crm-more': () => {
    const n0 = CRM.items.length;
    crmLoad(true).then(() => { const rows = $$('#crm-list .crm-row'); if (rows[n0]) rows[n0].focus({ preventScroll: true }); });
    crmPaint();
  },
  'crm-retry': () => crmReload(),
  'crm-clear': () => { CRM.f = crmNoFilter(); CRM.stale = true; render(); },
  'crm-detail-retry': () => { CRM.detailErr = ''; render(); }
});
