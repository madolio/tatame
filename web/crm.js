/* TATAME — CRM, telas (CRM-03 a CRM-05): subabas Interessados e Acompanhamento de Alunos (decisão D2), a ficha do interessado,
   o funil e o histórico (CRM-04) e as tarefas (CRM-05: central, fichas e resumo no Painel).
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
const CRM_PAGE = 50, CRM_COL = 20;           // página da lista; cartões por coluna no funil do desktop
// CRM-04: tipos de interação registrados pela equipe ('sistema' = movimentação no funil, só o servidor grava) e motivos de perda.
const CRM_KIND = { ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail', visita: 'Visita', aula_experimental: 'Aula experimental', nota: 'Nota' };
const CRM_KIND_IC = { ligacao: 'phone', whatsapp: 'chat', email: 'mail', visita: 'pin', aula_experimental: 'calendar', nota: 'edit' };
const CRM_LOST = { preco: 'Preço', horario: 'Horário das aulas', distancia: 'Distância', sem_resposta: 'Parou de responder', outra_academia: 'Escolheu outra academia',
  desistiu: 'Desistiu de treinar', outro: 'Outro motivo' };
P.archive = '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>';
P.chat = '<path d="M4 5h16v11H9l-5 4z"/>';
P.mail = '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>';
P.pin = '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>';
P.funnel = '<path d="M3 4h18l-7 8v6l-4 2v-8z"/>';
const crmNoFilter = () => ({ q: '', view: 'aberto', stage: '', owner: '', source: '' });
const CRM = {
  f: crmNoFilter(), items: [], next: null, stages: null, loaded: false, loading: false, more: false, error: '', stale: true, seq: 0, qt: 0,
  detail: null, detailErr: '', dLoading: null, dseq: 0, dups: null, dupSeq: 0,
  // CRM-04: visualização (lista ou funil), contadores por etapa, colunas do funil no desktop, histórico da ficha e aulas.
  mode: 'lista', fun: null, funSeq: 0, board: {}, hist: null, histSeq: 0, lessons: null, stagesTried: false
};
const crmWide = () => matchMedia('(min-width: 900px)').matches;
const crmOpenStages = () => (CRM.stages || []).filter(s => s.outcome === 'aberto');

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
// Recarrega o que está na tela com os filtros atuais: lista e contadores, ou o funil.
function crmRefreshData() { if (CRM.mode === 'funil') crmLoadFunnel(); else { crmLoad(false); crmLoadFun(); } crmPaint(); }
const crmBusy = () => CRM.mode === 'funil' ? !CRM.fun || CRM.funLoading || Object.values(CRM.board).some(c => c.loading) : CRM.loading;
// Atualiza só as áreas de resultado (etapas e lista, ou o funil): a busca não perde o foco nem o que está sendo digitado.
function crmPaint() {
  const box = $('#crm-results'); if (!box) return;
  box.innerHTML = CRM.mode === 'funil' ? crmFunnelHtml() : crmResults();
  box.setAttribute('aria-busy', String(crmBusy()));
  const chips = $('#crm-stages'); if (chips) chips.innerHTML = crmChips();
}
// Etapas abertas com contadores: o filtro por etapa da lista. Só em "Em aberto" (é o funil em andamento).
function crmChips() {
  if (CRM.mode !== 'lista' || CRM.f.view !== 'aberto' || !CRM.fun) return '';
  const chip = (id, label, n) => `<button class="chip${CRM.f.stage === id ? ' on' : ''}" data-act="crm-stage" data-id="${id}" aria-pressed="${CRM.f.stage === id}">${label} <span class="muted num">${n}</span></button>`;
  return `<div class="chips crm-chips" role="group" aria-label="Filtrar por etapa">${chip('', 'Todas', CRM.fun.totals.aberto)}${CRM.fun.stages.filter(s => s.outcome === 'aberto').map(s => chip(s.id, esc(s.name), s.count)).join('')}</div>`;
}

// ---------- funil (CRM-04): contadores por etapa; no desktop, colunas com arrastar e soltar; no celular, lista por etapa ----------
function crmFunQuery(extra = {}) {
  const p = new URLSearchParams(extra);
  for (const k of ['owner', 'source']) if (CRM.f[k]) p.set(k, CRM.f[k]);
  if (CRM.f.q.trim()) p.set('q', CRM.f.q.trim());
  return p.toString();
}
async function crmLoadFun() {
  const seq = ++CRM.funSeq;
  CRM.funLoading = true;
  let r = null, err = '';
  try { r = await api('GET', '/api/crm/funnel?' + crmFunQuery()); } catch (e) { if (e.status === 401) { CRM.funLoading = false; CRM.funStale = true; return; } err = e.message; }
  if (seq !== CRM.funSeq) return;
  CRM.funLoading = false;
  if (r) { CRM.fun = r; CRM.funErr = ''; CRM.stages = r.stages.map(({ count, ...s }) => s); } else CRM.funErr = err;
  crmPaint();
}
// Uma coluna do funil (desktop): interessados em aberto daquela etapa, com os filtros da tela e "Carregar mais" pelo cursor.
async function crmLoadCol(stageId, more = false) {
  const col = CRM.board[stageId] || (CRM.board[stageId] = { items: [], next: null, loading: false, more: false, seq: 0, error: '' });
  if (more && (!col.next || col.more || col.loading)) return;
  const seq = more ? col.seq : ++col.seq;
  if (more) col.more = true; else col.loading = true;
  let r = null;
  try { r = await api('GET', '/api/crm/leads?' + crmFunQuery({ status: 'aberto', stage: stageId, limit: CRM_COL, ...(more ? { cursor: col.next } : {}) })); }
  catch (e) { if (e.status === 401) { col.loading = col.more = false; return; } if (seq === col.seq) col.error = e.message; }
  if (seq !== col.seq) return;
  col.loading = col.more = false;
  if (r) { col.items = more ? col.items.concat(r.items.filter(i => !col.items.some(x => x.id === i.id))) : r.items; col.next = r.next_cursor; col.error = ''; }
  crmPaint();
}
async function crmLoadFunnel() {
  CRM.funStale = false;
  await crmLoadFun();
  if (CRM.mode === 'funil' && crmWide()) for (const s of crmOpenStages()) crmLoadCol(s.id);
}
function crmFunnelHtml() {
  if (!CRM.fun) return CRM.funErr ? `<div class="card empty"><b>Não foi possível carregar o funil</b>${esc(CRM.funErr)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-fun-retry">Tentar de novo</button></div></div>`
    : `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(3)}</div>`;
  const open = CRM.fun.stages.filter(s => s.outcome === 'aberto'), lost = CRM.fun.totals.perdido, total = CRM.fun.totals.aberto;
  const lostLabel = `${lost} perdido${lost === 1 ? '' : 's'}`;
  if (!crmWide()) {   // celular: uma linha por etapa, com o tamanho relativo; tocar abre a lista daquela etapa
    const max = Math.max(1, ...open.map(s => s.count));
    return `<p class="muted xs crm-fun-sum">${total} em aberto · ${lostLabel}</p>
      <div class="list crm-funnel">${open.map(s => `<button class="item crm-frow" data-act="crm-funnel-stage" data-id="${s.id}" aria-label="${esc(s.name)}: ${s.count} interessado${s.count === 1 ? '' : 's'}">
        <span class="grow"><b>${esc(s.name)}</b><span class="crm-fbar" aria-hidden="true"><i style="width:${Math.round(s.count / max * 100)}%"></i></span></span><span class="num crm-fnum">${s.count}</span>${I('right', 16)}</button>`).join('')}
      <button class="item crm-frow lost" data-act="crm-funnel-lost" aria-label="Perdidos: ${lost}"><span class="grow"><b>Perdidos</b><span class="muted xs">Consultar oportunidades perdidas</span></span><span class="num crm-fnum">${lost}</span>${I('right', 16)}</button></div>`;
  }
  return `<p class="muted xs crm-fun-sum">${total} em aberto. Arraste um cartão para outra etapa ou use o botão de mover. <button class="link" data-act="crm-funnel-lost">Ver ${lostLabel}</button></p>
    <div class="crm-board">${open.map(crmColHtml).join('')}</div>`;
}
function crmColHtml(s) {
  const col = CRM.board[s.id];
  const body = !col || (col.loading && !col.items.length) ? '<div class="skeleton" style="height:64px"></div>'
    : col.error && !col.items.length ? `<p class="muted xs">${esc(col.error)}</p>`
    : col.items.length ? col.items.map(crmCardHtml).join('') + (col.next ? `<button class="btn ghost sm${col.more ? ' loading' : ''}" data-act="crm-col-more" data-id="${s.id}">Carregar mais</button>` : '')
    : '<p class="crm-col-empty">Nenhum interessado</p>';
  return `<section class="crm-col" data-drop="${s.id}" aria-label="${esc(s.name)}: ${s.count} interessado${s.count === 1 ? '' : 's'}">
    <header><b>${esc(s.name)}</b><span class="num">${s.count}</span></header><div class="crm-col-body">${body}</div></section>`;
}
function crmCardHtml(l) {
  return `<article class="crm-kcard" draggable="true" data-lead="${l.id}" data-stage="${l.stage.id}">
    <a class="crm-kname ellipsis" href="#interessado/${l.id}" draggable="false">${esc(l.name)}</a>
    <span class="muted xs ellipsis">${esc(l.phone || l.email || '')}</span>
    <span class="muted xs ellipsis">${l.owner ? esc(l.owner.name) : 'Sem responsável'}</span>
    <span class="crm-kfoot"><span class="xs muted">${crmWhen(l.updated_at)}</span>
      <button class="icon-btn" data-act="crm-move-open" data-id="${l.id}" aria-label="Mover ${esc(l.name)} de etapa" title="Mover de etapa">${I('right', 15)}</button></span></article>`;
}
const crmBoardLead = id => { for (const c of Object.values(CRM.board)) { const l = c.items.find(x => x.id === id); if (l) return l; } return null; };

// No funil a situação é sempre "em aberto" (as perdas aparecem como total, com link); a etapa vira coluna ou linha.
function crmToolbar() {
  const f = CRM.f, staff = S.staff.filter(s => s.id !== S.me.id), funil = CRM.mode === 'funil';
  return `<div class="crm-toolbar">
    <label class="search">${I('search', 15)}<input class="input" id="crm-q" maxlength="80" placeholder="Nome, e-mail ou telefone" value="${esc(f.q)}" aria-label="Buscar interessado por nome, contato, e-mail ou telefone" autocomplete="off" enterkeyhint="search"></label>
    <div class="crm-filters">
      ${funil ? '' : `<select class="input" id="crm-view" aria-label="Situação">${Object.entries(CRM_VIEWS).map(([k, l]) => crmOpt(k, l, f.view)).join('')}</select>`}
      <select class="input" id="crm-owner" aria-label="Responsável">${crmOpt('', 'Toda a equipe', f.owner)}${crmOpt('eu', 'Comigo', f.owner)}${crmOpt('nenhum', 'Sem responsável', f.owner)}${staff.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativo)'), f.owner)).join('')}</select>
      <select class="input" id="crm-source" aria-label="Origem">${crmOpt('', 'Todas as origens', f.source)}${Object.entries(CRM_SRC).map(([k, l]) => crmOpt(k, l, f.source)).join('')}</select>
      <div class="seg crm-mode" role="group" aria-label="Visualização"><button type="button" data-act="crm-mode" data-v="lista" class="${funil ? '' : 'on'}" aria-pressed="${!funil}">${I('list', 15)} Lista</button><button type="button" data-act="crm-mode" data-v="funil" class="${funil ? 'on' : ''}" aria-pressed="${funil}">${I('funnel', 15)} Funil</button></div>
    </div></div><div id="crm-stages">${crmChips()}</div>`;
}

function crmRow(l) {
  const via = crmVia(l);
  return `<a class="item crm-row" href="#interessado/${l.id}">
    <span class="crm-c-name"><span class="avatar">${esc(initials(l.name))}</span><span class="grow"><b class="ellipsis">${esc(l.name)}</b>${via ? `<span class="muted xs ellipsis">${via}</span>` : ''}</span></span>
    <span class="crm-meta"><span class="crm-l">
      <span class="crm-c-stage">${crmStageTag(l)}${crmStatusTag(l)}${l.archived && CRM.f.view !== 'arquivados' ? '<span class="tag">Arquivado</span>' : ''}${l.lost && l.lost.label ? `<span class="crm-lost-l">${esc(l.lost.label)}</span>` : ''}</span>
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
  qi.oninput = () => { CRM.f.q = qi.value; clearTimeout(CRM.qt); CRM.qt = setTimeout(crmRefreshData, 350); };
  qi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(CRM.qt); crmRefreshData(); } };
  for (const k of ['view', 'owner', 'source']) {
    const s = $('#crm-' + k); if (!s) continue;
    // Fora de "Em aberto" o filtro de etapa não vale (perdido está na etapa de perda; arquivado pode estar em qualquer uma).
    s.onchange = () => { CRM.f[k] = s.value; if (k === 'view' && s.value !== 'aberto') CRM.f.stage = ''; crmRefreshData(); };
  }
}

const crmTop = tab => `<div class="top"><div><h1>${tab === 'interessados' ? 'Interessados' : 'Acompanhamento'}</h1><div class="sub">${tab === 'interessados' ? 'Quem procurou a academia para treinar' : 'Tarefas, retornos e retenção de alunos'}</div></div>
  ${tab === 'interessados' ? `<button class="btn ghost sm" data-act="crm-new">${I('plus', 15)} Novo interessado</button>` : `<button class="btn ghost sm" data-act="crm-tk-new">${I('plus', 15)} Nova tarefa</button>`}</div>`;

// #interessados = lista; #interessados/funil = funil (CRM-04). Ao entrar, lista e contadores vêm sempre do servidor.
VIEWS.interessados = sub => {
  const mode = sub === 'funil' ? 'funil' : 'lista';
  if (lastRoute !== 'interessados/' + (sub || '')) { CRM.stale = true; CRM.funStale = true; }
  CRM.mode = mode;
  if (mode === 'lista' && CRM.stale && !CRM.loading) crmLoad(false);
  if (CRM.funStale) crmLoadFunnel();
  return {
    html: `${crmTop('interessados')}${alunosTabs('interessados')}<div class="tab-body">${crmToolbar()}<div id="crm-results" aria-busy="${crmBusy()}">${mode === 'funil' ? crmFunnelHtml() : crmResults()}</div></div>`,
    after: crmBindList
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
  } else { CRM.detail = d; CRM.detailErr = ''; crmLoadDups(d.lead); if (!CRM.hist || CRM.hist.id !== id) crmLoadHist(); }
  if (route()[0] === 'interessado' && route()[1] === id) render();
}

// ---------- histórico (CRM-04): interações e movimentações, da mais recente para a mais antiga ----------
async function crmLoadHist(more = false) {
  const id = CRM.detail && CRM.detail.lead.id; if (!id) return;
  const h = CRM.hist && CRM.hist.id === id ? CRM.hist : (CRM.hist = { id, items: [], next: null, loading: false, more: false, error: '' });
  if (more && (!h.next || h.more || h.loading)) return;
  const seq = ++CRM.histSeq;
  if (more) h.more = true; else h.loading = true;
  crmPaintHist();
  let r = null;
  try { r = await api('GET', `/api/crm/leads/${id}/interactions?limit=30${more ? '&cursor=' + encodeURIComponent(h.next) : ''}`); }
  catch (e) { if (e.status !== 401 && seq === CRM.histSeq) h.error = e.message; }
  if (seq !== CRM.histSeq || CRM.hist !== h) return;
  h.loading = h.more = false;
  if (r) { h.items = more ? h.items.concat(r.items.filter(i => !h.items.some(x => x.id === i.id))) : r.items; h.next = r.next_cursor; h.error = ''; }
  crmPaintHist();
}
function crmPaintHist() { const box = $('#crm-hist'); if (box) { box.innerHTML = crmHistHtml(); box.setAttribute('aria-busy', String(!!(CRM.hist && (CRM.hist.loading || CRM.hist.more)))); } }
// Data e hora no fuso da academia (TZ_FMT de app.js): "hoje, 14:05", "22 nov, 19:30", "3 mar de 2025, 10:00".
const crmLocal = iso => { const p = Object.fromEntries(TZ_FMT.formatToParts(new Date(iso)).map(x => [x.type, x.value])); return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }; };
const crmDateTime = iso => { const { date, time } = crmLocal(iso), n = dayDiff(date); return `${n === 0 ? 'hoje' : n === 1 ? 'ontem' : sd(date) + (date.slice(0, 4) !== S.today.slice(0, 4) ? ` de ${date.slice(0, 4)}` : '')}, ${time}`; };
const crmInputAt = iso => { const { date, time } = crmLocal(iso || new Date().toISOString()); return `${date}T${time}`; };   // valor de um datetime-local
const crmLessonLabel = le => `${WDS[pd(le.date).getDay()]} ${sd(le.date)} · ${le.start_time}${le.class_name ? ` · ${esc(le.class_name)}` : le.title ? ` · ${esc(le.title)}` : ''}`;
function crmEvHtml(i, scope = '') {
  const sys = i.kind === 'sistema';
  const st = id => (CRM.stages || []).find(s => s.id === id);
  const ic = !sys ? CRM_KIND_IC[i.kind] : i.to_stage && st(i.to_stage.id) && st(i.to_stage.id).outcome === 'perdido' ? 'x'
    : i.from_stage && st(i.from_stage.id) && st(i.from_stage.id).outcome === 'perdido' ? 'undo'
    : i.to_stage && st(i.to_stage.id) && st(i.to_stage.id).outcome === 'ganho' ? 'check' : 'right';
  return `<li class="crm-ev${sys ? ' sys' : ''}" data-kind="${i.kind}" data-id="${i.id}">
    <span class="crm-ev-ic" aria-hidden="true">${I(ic, 15)}</span>
    <div class="crm-ev-main"><div class="crm-ev-h"><b>${sys ? esc(i.body) : CRM_KIND[i.kind] || esc(i.kind)}</b>
      ${i.outcome ? `<span class="tag crm-ev-out${CRM_OUT_CLS[i.outcome] || ''}">${CRM_OUT[i.outcome]}</span>` : ''}
      <span class="muted xs crm-ev-meta"><time datetime="${esc(i.occurred_at)}">${crmDateTime(i.occurred_at)}</time> · por ${i.staff ? esc(i.staff.name) : 'pessoa removida da equipe'}${i.updated_at ? ' · editado' : ''}</span></div>
      ${sys ? '' : `<p class="crm-ev-b">${esc(i.body)}</p>`}
      ${i.lesson ? `<span class="crm-ev-l">${I('calendar', 13)} Aula ${crmLessonLabel(i.lesson)}</span>` : ''}</div>
    ${i.can_edit ? `<span class="crm-ev-acts"><button class="icon-btn" data-act="crm-int-edit" data-id="${i.id}"${scope ? ` data-scope="${scope}"` : ''} aria-label="Editar interação" title="Editar">${I('edit', 15)}</button><button class="icon-btn" data-act="crm-int-del" data-id="${i.id}"${scope ? ` data-scope="${scope}"` : ''} aria-label="Excluir interação" title="Excluir">${I('trash', 15)}</button></span>` : ''}
  </li>`;
}
function crmHistHtml() {
  const h = CRM.hist;
  if (!h || (h.loading && !h.items.length)) return '<div class="skeleton" style="height:64px"></div>';
  if (h.error && !h.items.length) return `<p class="muted small">${esc(h.error)} <button class="link" data-act="crm-hist-retry">Tentar de novo</button></p>`;
  if (!h.items.length) return '<p class="muted small crm-hist-empty">Nenhuma interação registrada ainda.</p>';
  return `<ol class="crm-tl">${h.items.map(crmEvHtml).join('')}</ol>${h.next ? `<button class="btn ghost sm${h.more ? ' loading' : ''}" data-act="crm-hist-more">Carregar mais antigos</button>` : ''}`;
}
// Etapas abertas do funil, com a atual destacada, e as ações de movimentação.
function crmStepsHtml(l) {
  const open = crmOpenStages(), idx = open.findIndex(s => s.id === l.stage.id), next = idx >= 0 ? open[idx + 1] : null;
  return `<section class="card crm-funil" aria-label="Etapa no funil">
    <div class="crm-funil-h"><span class="muted xs">Etapa atual</span><b>${esc(l.stage.name)}</b>${idx >= 0 ? `<span class="muted xs">${idx + 1} de ${open.length}</span>` : ''}</div>
    ${open.length ? `<ol class="crm-steps">${open.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'on' : ''}"${i === idx ? ' aria-current="step"' : ''} title="${esc(s.name)}"><span>${esc(s.name)}</span></li>`).join('')}</ol>` : ''}
    <div class="crm-funil-acts">${next ? `<button class="btn" data-act="crm-move-to" data-id="${next.id}">${I('right', 15)} Avançar para ${esc(next.name)}</button>` : ''}
      <button class="btn ghost" data-act="crm-move-open" data-id="${l.id}">Mover para…</button>
      <button class="btn ghost" data-act="crm-tk-new" data-type="lead" data-id="${l.id}">${I('plus', 15)} Tarefa rápida</button>
      <button class="btn danger" data-act="crm-lose-open">${I('x', 15)} Marcar como perdido</button>
      <button class="btn ghost crm-conv-btn" data-act="crm-convert">${I('check', 15)} Converter em aluno</button></div></section>`;
}

VIEWS.interessado = id => {
  // Ao abrir, sempre do servidor: dados, histórico e a lista de aulas da aula experimental.
  if (lastRoute !== 'interessado/' + id) { CRM.detail = null; CRM.detailErr = ''; CRM.dups = null; CRM.dLoading = null; CRM.hist = null; CRM.lessons = null; }
  // Ficha ausente ou de OUTRO interessado (uma carga atrasada de outra ficha pode ter chegado depois): carrega esta.
  if ((!CRM.detail || CRM.detail.lead.id !== id) && !CRM.detailErr && CRM.dLoading !== id) crmLoadDetail(id);
  if (!CRM.stages && !CRM.stagesTried) { CRM.stagesTried = true; crmLoadStages().then(() => { if (route()[0] === 'interessado') render(); }); }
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
  else if (l.status === 'convertido') {
    const canInv = typeof isAdmin === 'function' && isAdmin() && typeof window !== 'undefined' && window.TatameConvites && typeof window.TatameConvites.openQuickModal === 'function';
    const opsBar = stu ? `<div class="tk-card crm-ops-bar" role="region" aria-label="Ações operacionais pós-conversão">
      <div class="crm-ops-copy"><span class="tk-eyebrow">Operação pós-conversão</span><b>Onboarding rápido de ${esc(stu.name)}</b><span class="muted xs">Emita o convite do Portal (72h) ou agende o primeiro acompanhamento sem sair do CRM.</span></div>
      <div class="crm-ops-acts">
        ${canInv ? `<button type="button" class="tk-btn primary sm" data-act="crm-invite-stu" data-id="${stu.id}" data-email="${esc(stu.email || l.email || '')}">Emitir convite 72h</button>` : ''}
        <button type="button" class="tk-btn secondary sm" data-act="crm-tk-quick-stu" data-id="${stu.id}">${I('plus', 14)} Tarefa rápida</button>
      </div>
    </div>` : '';
    note = `<div class="crm-note good"><div class="grow"><b>Convertido em aluno</b><span>${stu ? `<a href="#aluno/${stu.id}">${esc(stu.name)}</a> · ` : ''}${ld(crmDay(l.converted_at))}${l.converted_by ? ` por ${esc(l.converted_by.name)}` : ''}. Os dados agora ficam na ficha do aluno; o histórico comercial continua aqui.</span></div>${stu ? `<a class="btn sm" href="#aluno/${stu.id}">${I('right', 15)} Ficha do aluno</a>` : ''}</div>${opsBar}`;
  }
  else if (l.status === 'perdido') {
    const lo = l.lost || {};
    // Quando, quem e de qual etapa saiu: dá para reabrir (volta para uma etapa aberta; a perda fica no histórico).
    note = `<div class="crm-note crm-lost"><div class="grow"><b>Perdido${lo.label ? `: ${esc(lo.label)}` : ''}</b>${lo.reason ? `<span class="crm-lost-r">${esc(lo.reason)}</span>` : ''}
      <span class="muted xs">${lo.at ? `Em ${ld(crmDay(lo.at))}` : ''}${lo.by ? ` por ${esc(lo.by.name)}` : ''}${lo.from_stage ? ` · estava em ${esc(lo.from_stage.name)}` : ''}</span></div>
      ${l.archived ? '' : `<span class="crm-lost-acts"><button class="btn sm" data-act="crm-reopen">${I('undo', 15)} Reabrir</button><button class="btn ghost sm" data-act="crm-convert">${I('check', 15)} Converter em aluno</button></span>`}</div>`;
  }
  const acts = [];
  if (!l.archived && l.status === 'aberto') acts.push(`<button class="btn ghost" data-act="crm-edit">${I('edit', 15)} Editar dados</button>`);
  if (!l.archived) acts.push(`<button class="btn ghost" data-act="crm-archive" data-v="1">${I('archive', 15)} Arquivar</button>`);
  const canLog = !l.archived && l.status !== 'convertido';   // perdido continua recebendo interações
  return {
    html: `<div class="top crumbs">${back}${digits ? `<a class="btn ghost sm" href="https://wa.me/${digits.replace(/^(?!55)/, '55')}" target="_blank" rel="noopener">${I('phone', 15)} WhatsApp</a>` : ''}</div>
    <div class="hero crm-hero"><div class="hero-id"><div class="avatar">${esc(initials(l.name))}</div>
      <div class="grow"><h1>${esc(l.name)}</h1><div class="sub crm-sub">${crmStageTag(l)}${crmStatusTag(l)}${l.archived ? '<span class="tag">Arquivado</span>' : ''}<span>Interessado · ${CRM_SRC[l.source] || esc(l.source)}</span></div></div></div></div>
    ${note}
    <div class="crm-detail"><div class="crm-detail-main">
      ${!l.archived && l.status === 'aberto' ? crmStepsHtml(l) : ''}
      ${crmBoxSection('lead', l.id, !l.archived && l.status !== 'convertido', l.status === 'convertido' ? 'Já é aluno: as tarefas novas ficam na ficha do aluno.' : l.archived ? 'Arquivado: restaure para criar ou alterar tarefas.' : '')}
      <section class="crm-hist-sec" aria-label="Histórico de interações"><div class="section-title"><h2>Histórico</h2>
        ${canLog ? `<button class="btn sm" data-act="crm-int-new">${I('plus', 15)} Registrar interação</button>` : ''}</div>
        <div id="crm-hist" aria-busy="${!!(CRM.hist && CRM.hist.loading)}">${crmHistHtml()}</div></section>
    </div><div class="crm-detail-side">
      <section class="card crm-card" aria-label="Dados do interessado"><dl class="crm-dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></section>
      <div id="crm-ddups">${CRM.dups ? crmDupsHtml(CRM.dups, true) : ''}</div>
      ${acts.length ? `<div class="crm-acts">${acts.join('')}</div>` : ''}
    </div></div>`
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

// ---------- movimentação, perda e interações (CRM-04) ----------
// Depois de mover, perder ou reabrir: a ficha aberta (dados e histórico) e o funil (contadores e as colunas envolvidas).
function crmAfterLeadChange(id, lead, stageIds = []) {
  CRM.stale = true; CRM.funStale = true;
  if (CRM.detail && CRM.detail.lead.id === id) { if (lead) CRM.detail = { ...CRM.detail, lead }; else crmLoadDetail(id); crmLoadHist(); }
  if (route()[0] === 'interessados') {
    crmLoadFun(); CRM.funStale = false;
    if (CRM.mode === 'funil' && crmWide()) for (const s of new Set(stageIds.filter(Boolean))) crmLoadCol(s);
    if (CRM.mode === 'lista') crmLoad(false);
  }
  if (route()[0] === 'interessado') render();
}
async function crmMove(id, stageId, from, reopen) {
  try {
    const r = await api('POST', `/api/crm/leads/${id}/stage`, { stage_id: stageId });
    toast(`${reopen ? 'Reaberto em' : 'Movido para'} ${r.lead.stage.name}.`, 'success');
    crmAfterLeadChange(id, r.lead, [from, stageId]);
  } catch (e) { if (e.status !== 401) { toast(e.message, 'error'); crmAfterLeadChange(id, null, [from, stageId]); } }   // recusado: mostra o estado do servidor
}
// Interessado do contexto: a ficha aberta ou um cartão do funil.
const crmLeadOf = id => (CRM.detail && (!id || CRM.detail.lead.id === id)) ? CRM.detail.lead : crmBoardLead(id);
function crmMoveSheet(l) {
  const open = crmOpenStages(), reopen = l.status === 'perdido', back = reopen && l.lost && l.lost.from_stage ? l.lost.from_stage.id : null;
  sheet(`${sheetHead(reopen ? 'Reabrir no funil' : 'Mover de etapa')}
    <p class="muted small crm-move-sub">${esc(l.name)} · ${reopen ? 'escolha a etapa em que volta' : `hoje em ${esc(l.stage.name)}`}</p>
    <div class="crm-move-list">${open.map(s => {
      const cur = !reopen && s.id === l.stage.id;
      return `<button class="crm-move-opt${s.id === back ? ' suggest' : ''}" data-act="crm-move-to" data-lead="${l.id}" data-id="${s.id}"${cur ? ' disabled aria-current="true"' : ''}>
        <span>${esc(s.name)}</span>${cur ? '<em>etapa atual</em>' : s.id === back ? '<em>onde estava</em>' : ''}</button>`; }).join('')}</div>
    <p class="muted xs crm-move-note">Matriculado é a conversão em aluno (botão Converter em aluno, na ficha).${reopen ? '' : ' Perdido pede o motivo.'}</p>
    ${reopen ? '' : `<button class="btn danger full" data-act="crm-lose-open" data-lead="${l.id}">${I('x', 15)} Marcar como perdido</button>`}`);
}
function crmLoseSheet(l) {
  const w = sheet(`${sheetHead('Marcar como perdido')}
    <p class="muted small" style="margin:-6px 0 14px">${esc(l.name)} sai das oportunidades em aberto e passa a aparecer em Perdidos. Nada é apagado e dá para reabrir depois.</p>
    <form id="crm-lose-form" novalidate>
      <div class="crm-reasons" role="radiogroup" aria-label="Motivo da perda">${Object.entries(CRM_LOST).map(([k, v]) => `<label class="crm-reason"><input type="radio" name="category" value="${k}"><span>${v}</span></label>`).join('')}</div>
      <label class="field"><span>Detalhe <span class="muted">(obrigatório em "Outro motivo")</span></span><textarea class="input" name="reason" maxlength="300" rows="3" placeholder="Ex.: só consegue treinar de manhã cedo"></textarea></label>
      <div class="err" id="crm-lose-err" role="alert"></div>
      <button class="btn danger full" type="submit">Marcar como perdido</button></form>`);
  const f = $('#crm-lose-form', w), err = $('#crm-lose-err', w);
  f.addEventListener('change', () => { err.textContent = ''; }); f.addEventListener('input', () => { err.textContent = ''; });
  f.onsubmit = async e => {
    e.preventDefault();
    const c = f.querySelector('[name=category]:checked'), reason = f.elements.namedItem('reason').value.trim();
    if (!c) { err.textContent = 'Escolha o motivo da perda.'; return; }
    if (c.value === 'outro' && !reason) { err.textContent = 'Descreva o motivo da perda.'; f.elements.namedItem('reason').focus(); return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      const r = await api('POST', `/api/crm/leads/${l.id}/lose`, { category: c.value, reason });
      closeSheet(); toast('Marcado como perdido.', 'success');
      crmAfterLeadChange(l.id, r.lead, [l.stage.id]);
    } catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; if (e2.status === 409) crmAfterLeadChange(l.id, null, [l.stage.id]); } }
    finally { sub.classList.remove('loading'); }
  };
}
const crmAddDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// Aulas para ligar a uma aula experimental: 30 dias para trás e 14 para frente (GET /api/lessons). É só referência: não é presença.
async function crmLoadLessons() {
  if (!CRM.lessons) { try { CRM.lessons = await api('GET', `/api/lessons?from=${crmAddDays(S.today, -30)}&to=${crmAddDays(S.today, 14)}`); } catch { CRM.lessons = []; } }
  return CRM.lessons;
}
function crmIntSheet(it) {
  const n = !it, kind = it ? it.kind : 'ligacao', now = crmInputAt();
  const w = sheet(`${sheetHead(n ? 'Registrar interação' : 'Editar interação')}
    <form id="crm-int-form" class="crm-int-form" novalidate>
      <div class="crm-kinds" role="radiogroup" aria-label="Tipo de interação">${Object.entries(CRM_KIND).map(([k, v]) => `<label class="crm-kind"><input type="radio" name="kind" value="${k}"${k === kind ? ' checked' : ''}><span>${I(CRM_KIND_IC[k], 15)}${v}</span></label>`).join('')}</div>
      <label class="field"><span>O que aconteceu *</span><textarea class="input" name="body" maxlength="2000" rows="4" ${n ? 'autofocus' : ''} placeholder="Ex.: ligou perguntando os horários da turma iniciante">${esc(it ? it.body : '')}</textarea></label>
      <label class="field"><span>Quando</span><input class="input" type="datetime-local" name="occurred_at" value="${it ? crmInputAt(it.occurred_at) : now}" max="${now}"></label>
      <label class="field" data-crm-lesson${kind === 'aula_experimental' ? '' : ' hidden'}><span>Aula (opcional)</span><select class="input" name="lesson_id"><option value="">Nenhuma</option>${it && it.lesson ? crmOpt(it.lesson.id, crmLessonLabel(it.lesson), it.lesson.id) : ''}</select></label>
      <p class="muted xs crm-hint" data-crm-lesson${kind === 'aula_experimental' ? '' : ' hidden'}>Registrar a aula experimental aqui não marca presença. Presença é só a chamada do professor.</p>
      <div class="err" id="crm-int-err" role="alert"></div>
      <button class="btn full" type="submit">${n ? 'Registrar' : 'Salvar'}</button></form>`);
  const f = $('#crm-int-form', w), err = $('#crm-int-err', w), sel = f.elements.namedItem('lesson_id');
  const fillLessons = async () => {
    const list = await crmLoadLessons(), cur = sel.value;
    if (!sel.isConnected) return;
    sel.innerHTML = '<option value="">Nenhuma</option>' + (it && it.lesson && !list.some(x => x.id === it.lesson.id) ? crmOpt(it.lesson.id, crmLessonLabel(it.lesson), cur) : '')
      + list.map(x => crmOpt(x.id, crmLessonLabel(x), cur)).join('');
  };
  const sync = () => {
    const k = f.querySelector('[name=kind]:checked').value;
    $$('[data-crm-lesson]', f).forEach(x => { x.hidden = k !== 'aula_experimental'; });
    if (k === 'aula_experimental') fillLessons(); else sel.value = '';
  };
  f.addEventListener('change', e => { err.textContent = ''; if (e.target.name === 'kind') sync(); });
  f.addEventListener('input', () => { err.textContent = ''; });
  if (kind === 'aula_experimental') fillLessons();
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { kind: f.querySelector('[name=kind]:checked').value, body: f.elements.namedItem('body').value.trim(), occurred_at: f.elements.namedItem('occurred_at').value, lesson_id: sel.value };
    if (b.kind !== 'aula_experimental') b.lesson_id = '';
    if (!b.body) { err.textContent = 'Descreva a interação.'; f.elements.namedItem('body').focus(); return; }
    if (!b.occurred_at) { err.textContent = 'Informe a data e a hora.'; return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      await (n ? api('POST', `/api/crm/leads/${CRM.detail.lead.id}/interactions`, b) : api('PUT', `/api/crm/interactions/${it.id}`, b));
      closeSheet(); toast(n ? 'Interação registrada.' : 'Interação atualizada.', 'success'); crmLoadHist();
    } catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; if (e2.status === 403 || e2.status === 409) crmLoadHist(); } }
    finally { sub.classList.remove('loading'); }
  };
}
// Funil no desktop: arrastar um cartão para outra coluna move o interessado (o botão do cartão faz o mesmo pelo teclado).
document.addEventListener('dragstart', e => {
  const c = e.target.closest && e.target.closest('.crm-kcard'); if (!c) return;
  CRM.drag = { id: c.dataset.lead, from: c.dataset.stage };
  e.dataTransfer.setData('text/plain', c.dataset.lead); e.dataTransfer.effectAllowed = 'move'; c.classList.add('dragging');
});
document.addEventListener('dragend', e => {
  const c = e.target.closest && e.target.closest('.crm-kcard'); if (c) c.classList.remove('dragging');
  $$('.crm-col.over').forEach(x => x.classList.remove('over'));
});
document.addEventListener('dragover', e => {
  const col = e.target.closest && e.target.closest('.crm-col[data-drop]'); if (!col || !CRM.drag) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  $$('.crm-col.over').forEach(x => { if (x !== col) x.classList.remove('over'); }); col.classList.add('over');
});
document.addEventListener('drop', e => {
  const col = e.target.closest && e.target.closest('.crm-col[data-drop]'); if (!col || !CRM.drag) return;
  e.preventDefault(); col.classList.remove('over');
  const d = CRM.drag; CRM.drag = null;
  if (d.from !== col.dataset.drop) crmMove(d.id, col.dataset.drop, d.from, false);
});
// Celular e desktop têm funis diferentes: ao cruzar a largura, a tela do funil é redesenhada (sem atrapalhar uma folha aberta).
matchMedia('(min-width: 900px)').addEventListener('change', () => { if (S.loaded && route()[0] === 'interessados' && CRM.mode === 'funil' && !$('#sheet')) { CRM.funStale = true; render(); } });

Object.assign(ACT, {
  'crm-mode': el => { if (el.dataset.v !== CRM.mode) location.hash = el.dataset.v === 'funil' ? 'interessados/funil' : 'interessados'; },
  'crm-stage': el => { CRM.f.stage = el.dataset.id; crmLoad(false); crmPaint(); },
  'crm-funnel-stage': el => { CRM.f.stage = el.dataset.id; CRM.f.view = 'aberto'; location.hash = 'interessados'; },
  'crm-funnel-lost': () => { CRM.f.stage = ''; CRM.f.view = 'perdido'; location.hash = 'interessados'; },
  'crm-fun-retry': () => { crmLoadFunnel(); crmPaint(); },
  'crm-col-more': el => { crmLoadCol(el.dataset.id, true); crmPaint(); },
  'crm-move-open': el => { const l = crmLeadOf(el.dataset.id); if (l) crmMoveSheet(l); },
  'crm-move-to': el => {
    const l = crmLeadOf(el.dataset.lead); if (!l) return;
    closeSheet(); el.classList.add('loading');
    crmMove(l.id, el.dataset.id, l.stage.id, l.status === 'perdido');
  },
  'crm-reopen': () => { if (CRM.detail) crmMoveSheet(CRM.detail.lead); },
  'crm-lose-open': el => { const l = crmLeadOf(el.dataset.lead); if (l) { closeSheet(); crmLoseSheet(l); } },
  'crm-int-new': () => { if (CRM.detail) crmIntSheet(null); },
  'crm-int-edit': el => {
    if (el.dataset.scope === 'stu') { const it = RTS && RTS.items && RTS.items.find(x => x.id === el.dataset.id), s = RTS && stuById(RTS.sid); if (it && s) crmRetSheet(s, it); return; }
    const it = CRM.hist && CRM.hist.items.find(x => x.id === el.dataset.id); if (it) crmIntSheet(it);
  },
  'crm-int-del': async el => {
    const stu = el.dataset.scope === 'stu';
    if (!(await confirmBox(stu ? 'Excluir contato?' : 'Excluir interação?', `O registro sai do histórico do ${stu ? 'aluno' : 'interessado'}. A exclusão fica na auditoria.`, 'Excluir'))) return;
    await busy(null, () => api('DELETE', `/api/crm/interactions/${el.dataset.id}`), stu ? 'Contato excluído.' : 'Interação excluída.');
    if (stu) { crmRetChanged(false); return; }
    crmLoadHist();   // excluída ou recusada (autoria, prazo, mudança): o histórico mostra o que está no servidor
  },
  'crm-hist-more': () => crmLoadHist(true),
  'crm-hist-retry': () => crmLoadHist(),
  'crm-new': el => crmOpenForm(null, el),
  'crm-edit': el => { if (CRM.detail) crmOpenForm(CRM.detail.lead, el); },
  'crm-archive': async el => {
    const l = CRM.detail && CRM.detail.lead; if (!l) return;
    const arch = el.dataset.v !== '0';
    if (arch && !(await confirmBox('Arquivar interessado?', 'Ele sai da lista de interessados. Os dados ficam guardados e dá para restaurar em Arquivados.', 'Arquivar', false))) return;
    const r = await busy(el, () => api('POST', `/api/crm/leads/${l.id}/archive`, arch ? undefined : { archived: false }), arch ? 'Interessado arquivado.' : 'Interessado restaurado.');
    CRM.stale = true; CRM.funStale = true;
    if (r) { CRM.detail = { ...CRM.detail, lead: r.lead }; render(); }
    else crmLoadDetail(l.id);   // recusado (409/404): a ficha volta a mostrar o que está no servidor
    crmLoadHist();              // arquivado não edita o histórico: as permissões de cada registro mudam
    if (TK.box) crmBoxLoad();   // nem as tarefas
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

// =====================================================================
// CRM-05: tarefas e lembretes. Central em Alunos › Acompanhamento, tarefas nas fichas do interessado e do aluno e resumo no
// Painel. Toda regra é do servidor (/api/crm/tasks): permissão, autoria e prazo, validação e o que está atrasado (fuso da
// academia). Tarefa é gestão interna do próximo contato: não é presença, não é aula e não aparece no histórico oficial.
// =====================================================================
const CRM_TK_ST = [['atrasadas', 'Atrasadas'], ['hoje', 'Hoje'], ['proximas', 'Próximas'], ['pendentes', 'Pendentes'], ['concluidas', 'Concluídas']];
const CRM_TK_EMPTY = { atrasadas: 'Nenhuma tarefa atrasada', hoje: 'Nada para hoje', proximas: 'Nenhuma tarefa nas próximas datas', pendentes: 'Nenhuma tarefa pendente', concluidas: 'Nenhuma tarefa concluída' };
const CRM_TK_PER = { '': 'Qualquer data', '7': 'Próximos 7 dias', '30': 'Próximos 30 dias', '-30': 'Últimos 30 dias' };
const TK = {
  f: { who: 'eu', assignee: '', status: 'pendentes', period: '', q: '' },
  items: [], counts: null, next: null, loaded: false, loading: false, more: false, error: '', seq: 0, stale: true, qt: 0,
  box: null,    // tarefas da ficha aberta: { key: 'lead:<id>' | 'student:<id>', items, ... }
  dash: null    // resumo do Painel (tarefas da própria pessoa)
};
// Ao trocar de tela (app.js, hashchange), tudo volta a vir do servidor na próxima vez.
function crmOnNav() { TK.box = null; TK.dash = null; TK.stale = true; CRM.orig = null; RTS = null; }

// ---------- vencimento ----------
function crmTkWhen(d, time) {
  const n = dayDiff(d);   // positivo = passou
  const day = n === 0 ? 'hoje' : n === -1 ? 'amanhã' : n === 1 ? 'ontem' : n < 0 && n > -7 ? WD[pd(d).getDay()] : `${sd(d)}${d.slice(0, 4) !== S.today.slice(0, 4) ? ` de ${d.slice(0, 4)}` : ''}`;
  return `${day}${time ? ` às ${time}` : ''}`;
}
const crmTkDue = t => t.done ? `Concluída ${crmWhen(t.done_at)}` : t.overdue ? `Atrasada · ${crmTkWhen(t.due_date, t.due_time)}` : cap(crmTkWhen(t.due_date, t.due_time));
const crmTkHref = g => g.type === 'lead' ? `#interessado/${g.id}` : `#aluno/${g.id}`;
// Ficha da tarefa (na própria ficha não se repete; na do aluno, as tarefas de quando ele era interessado levam à ficha antiga).
function crmTkTarget(t, ctx) {
  const g = t.target;
  if (ctx && ctx.type === g.type && ctx.id === g.id) return '';
  const kind = g.type === 'lead' ? (ctx && ctx.type === 'student' ? 'quando era interessado' : 'interessado') : 'aluno';
  return `<a class="crm-tk-who" href="${crmTkHref(g)}"><span class="ellipsis">${esc(g.name)}</span><span class="muted crm-tk-kind">· ${kind}</span></a>`;
}
// Linha: concluir com um toque (o círculo), abrir a tarefa (o título) e ir para a ficha (o nome).
function crmTkRow(t, ctx = null) {
  const st = t.overdue ? ' late' : t.today && !t.done ? ' hoje' : '';
  return `<div class="item crm-tk${t.overdue ? ' late' : ''}${t.done ? ' done' : ''}" data-id="${t.id}">
    ${t.done ? `<span class="crm-tk-check on" title="Concluída">${I('check', 14)}</span>`
      : `<button class="crm-tk-check" data-act="crm-tk-done" data-id="${t.id}"${t.can.complete ? '' : ' disabled'} aria-label="Concluir: ${esc(t.title)}" title="${t.can.complete ? 'Concluir' : 'Só o responsável, quem criou ou o administrador conclui'}">${I('check', 14)}</button>`}
    <div class="crm-tk-body"><button class="crm-tk-title" data-act="crm-tk-open" data-id="${t.id}">${esc(t.title)}</button>
      <div class="crm-tk-meta"><span class="crm-due${st}">${crmTkDue(t)}</span>${crmTkTarget(t, ctx)}<span class="crm-tk-as">${t.assignee ? (t.assignee.id === S.me.id ? 'Você' : esc(t.assignee.name)) : 'Sem responsável'}</span></div></div></div>`;
}

// ---------- central (Alunos › Acompanhamento) ----------
function crmTkQuery(offset) {
  const f = TK.f, p = new URLSearchParams({ status: f.status, limit: '30' });
  if (f.who === 'eu') p.set('assignee', 'eu'); else if (f.assignee) p.set('assignee', f.assignee);
  if (f.period) { const n = +f.period; p.set('from', n > 0 ? S.today : crmAddDays(S.today, n)); p.set('to', n > 0 ? crmAddDays(S.today, n) : S.today); }
  if (f.q.trim()) p.set('q', f.q.trim());
  if (offset) p.set('offset', String(offset));
  return '/api/crm/tasks?' + p;
}
async function crmTkLoad(more = false) {
  if (more && (TK.next == null || TK.loading || TK.more)) return;
  const seq = more ? TK.seq : ++TK.seq;
  if (more) TK.more = true; else { TK.loading = true; TK.more = false; TK.stale = false; }
  let r = null, error = '';
  try { r = await api('GET', crmTkQuery(more ? TK.next : 0)); }
  catch (e) {
    if (e.status === 401) { if (seq === TK.seq) { TK.loading = TK.more = false; TK.stale = true; } return; }
    error = e.message;
  }
  if (seq !== TK.seq) return;   // filtro mudou no meio: vale a consulta mais nova
  if (more) TK.more = false; else TK.loading = false;
  if (r) {
    if (more) { const seen = new Set(TK.items.map(i => i.id)); TK.items = TK.items.concat(r.items.filter(i => !seen.has(i.id))); } else TK.items = r.items;
    TK.next = r.next_offset; TK.counts = r.counts; TK.loaded = true; TK.error = '';
  } else if (more) toast(error, 'error');
  else { TK.error = error; TK.loaded = false; TK.items = []; TK.next = null; }
  crmTkPaint();
}
function crmTkReload() { crmTkLoad(false); crmTkPaint(); }
function crmTkPaint() {
  const b = $('#crm-tk-results'); if (b) { b.innerHTML = crmTkResults(); b.setAttribute('aria-busy', String(TK.loading)); }
  const c = $('#crm-tk-chips'); if (c) c.innerHTML = crmTkChips();
}
function crmTkChips() {
  const c = TK.counts || {};
  return `<div class="chips crm-tk-chips" role="group" aria-label="Situação">${CRM_TK_ST.map(([k, l]) => `<button class="chip${TK.f.status === k ? ' on' : ''}${k === 'atrasadas' && c.atrasadas ? ' late' : ''}" data-act="crm-tk-st" data-id="${k}" aria-pressed="${TK.f.status === k}">${l}${c[k] != null ? ` <span class="muted num">${c[k]}</span>` : ''}</button>`).join('')}</div>`;
}
function crmTkResults() {
  if (TK.error) return `<div class="card empty"><b>Não foi possível carregar as tarefas</b>${esc(TK.error)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-tk-retry">Tentar de novo</button></div></div>`;
  if (!TK.loaded) return `<div class="crm-skel">${'<div class="skeleton"></div>'.repeat(4)}</div>`;
  const filtered = !!(TK.f.q.trim() || TK.f.period || TK.f.assignee);
  if (!TK.items.length) return `<div class="card empty crm-tk-empty"><b>${CRM_TK_EMPTY[TK.f.status]}${TK.f.who === 'eu' ? ' com você' : ''}</b>${filtered ? 'Mude a busca ou os filtros para ver outras tarefas.' : 'Crie tarefas pelo botão Nova tarefa ou pela ficha de um interessado ou aluno.'}</div>`;
  return `<div class="list crm-tk-list" id="crm-tk-list">${TK.items.map(t => crmTkRow(t)).join('')}</div>
    ${TK.next != null ? `<div class="crm-more"><button class="btn ghost${TK.more ? ' loading' : ''}" data-act="crm-tk-more">Carregar mais</button></div>` : ''}`;
}
function crmTkToolbar() {
  const f = TK.f, others = S.staff.filter(s => s.id !== S.me.id);
  return `<div class="crm-toolbar crm-tk-tools">
    <div class="seg crm-tk-seg" role="group" aria-label="De quem são as tarefas">
      <button type="button" data-act="crm-tk-who" data-v="eu" class="${f.who === 'eu' ? 'on' : ''}" aria-pressed="${f.who === 'eu'}">Minhas tarefas</button>
      <button type="button" data-act="crm-tk-who" data-v="equipe" class="${f.who === 'equipe' ? 'on' : ''}" aria-pressed="${f.who === 'equipe'}">Toda a equipe</button></div>
    <div id="crm-tk-chips">${crmTkChips()}</div>
    <label class="search">${I('search', 15)}<input class="input" id="crm-tk-q" maxlength="80" placeholder="Título ou nome" value="${esc(f.q)}" aria-label="Buscar tarefa pelo título ou pelo nome do interessado ou aluno" autocomplete="off" enterkeyhint="search"></label>
    <div class="crm-filters">
      <select class="input" id="crm-tk-period" aria-label="Período do vencimento">${Object.entries(CRM_TK_PER).map(([k, l]) => crmOpt(k, l, f.period)).join('')}</select>
      ${f.who === 'equipe' ? `<select class="input" id="crm-tk-assignee" aria-label="Responsável">${crmOpt('', 'Qualquer pessoa', f.assignee)}${crmOpt(S.me.id, 'Você', f.assignee)}${others.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativo)'), f.assignee)).join('')}</select>` : ''}
    </div></div>`;
}
function crmTkBind() {
  const qi = $('#crm-tk-q');
  qi.oninput = () => { TK.f.q = qi.value; clearTimeout(TK.qt); TK.qt = setTimeout(crmTkReload, 350); };
  qi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(TK.qt); crmTkReload(); } };
  const per = $('#crm-tk-period'); per.onchange = () => { TK.f.period = per.value; crmTkReload(); };
  const as = $('#crm-tk-assignee'); if (as) as.onchange = () => { TK.f.assignee = as.value; crmTkReload(); };
}
VIEWS.acompanhamento = sub => {
  if (sub === 'retencao') return crmRetencaoView();   // CRM-07
  if (sub === 'relatorios') return crmRelatoriosView();   // CRM-08 (só administrador)
  if (TK.stale && !TK.loading) crmTkLoad(false);
  const risk = S.dashboard.risk_list.length;
  return {
    html: `${crmTop('acompanhamento')}${alunosTabs('acompanhamento')}<div class="tab-body">${crmAcSeg('tarefas')}${crmTkToolbar()}<div id="crm-tk-results" aria-busy="${TK.loading}">${crmTkResults()}</div>
      <p class="muted small crm-tk-risk">${risk ? `<a class="link" href="#acompanhamento/retencao">${risk} aluno${risk === 1 ? '' : 's'} sem treinar há ${crmRiskDays()}+ dias</a>: veja em Retenção e registre o contato.` : `Todos os alunos ativos treinaram nos últimos ${crmRiskDays()} dias.`}</p></div>`,
    after: crmTkBind
  };
};

// ---------- tarefas de uma ficha (interessado ou aluno) ----------
function crmBoxEnsure(type, id) {
  const key = type + ':' + id;
  if (!TK.box || TK.box.key !== key) { TK.box = { key, type, id, items: null, error: '', loading: false, seq: 0, showDone: false }; crmBoxLoad(); }
}
async function crmBoxLoad() {
  const b = TK.box; if (!b) return;
  const seq = ++b.seq; b.loading = true; crmBoxPaint();
  try {
    const r = await api('GET', `/api/crm/tasks?status=todas&limit=100&${b.type === 'lead' ? 'lead' : 'student'}=${b.id}`);
    if (TK.box !== b || seq !== b.seq) return;
    b.items = r.items; b.error = '';
  } catch (e) { if (TK.box !== b || seq !== b.seq) return; if (e.status !== 401) b.error = e.message; }
  b.loading = false; crmBoxPaint();
}
function crmBoxHtml() {
  const b = TK.box; if (!b) return '';
  if (b.error && !b.items) return `<p class="muted small crm-tk-none">${esc(b.error)} <button class="link" data-act="crm-box-retry">Tentar de novo</button></p>`;
  if (!b.items) return '<div class="skeleton" style="height:52px"></div>';
  const ctx = { type: b.type, id: b.id }, open = b.items.filter(t => !t.done), done = b.items.filter(t => t.done);
  return `${open.length ? `<div class="list crm-tk-list">${open.map(t => crmTkRow(t, ctx)).join('')}</div>` : '<p class="muted small crm-tk-none">Nenhuma tarefa pendente.</p>'}
    ${done.length ? `<button class="link crm-tk-toggle" data-act="crm-box-done" aria-expanded="${b.showDone}">${b.showDone ? 'Esconder' : 'Ver'} concluídas (${done.length})</button>
      ${b.showDone ? `<div class="list crm-tk-list">${done.map(t => crmTkRow(t, ctx)).join('')}</div>` : ''}` : ''}`;
}
function crmBoxPaint() {
  const el = $('#crm-tasks');
  if (el && TK.box && el.dataset.key === TK.box.key) { el.innerHTML = crmBoxHtml(); el.setAttribute('aria-busy', String(TK.box.loading)); }
}
function crmBoxSection(type, id, canNew, note = '') {
  crmBoxEnsure(type, id);
  return `<section class="crm-tk-sec" aria-label="Tarefas"><div class="section-title"><h2>Tarefas</h2>
      ${canNew ? `<button class="btn ghost sm" data-act="crm-tk-new" data-type="${type}" data-id="${id}">${I('plus', 15)} Nova tarefa</button>` : ''}</div>
    ${note ? `<p class="muted xs crm-tk-note">${note}</p>` : ''}<div id="crm-tasks" data-key="${type}:${id}" aria-busy="${!!TK.box.loading}">${crmBoxHtml()}</div></section>`;
}
// Ficha do aluno (aba Tarefas, app.js): as do aluno e as de quando ele era interessado, sem misturar com presenças.
// CRM-06: se o aluno veio de um interessado convertido, o histórico comercial dele aparece logo abaixo (só consulta).
// CRM-07: a seção Retenção (situação, contatos e reativação) vem antes das tarefas.
const crmStudentTasks = (s, lead) => crmRetSection(s) + crmBoxSection('student', s.id, true, 'Retornos e contatos com o aluno. Não são presença: a frequência continua sendo só a chamada.') + (lead ? crmOrigSection(lead) : '');

// ---------- Painel: o que vence para a própria pessoa ----------
function crmDashSection() {
  return `<section class="crm-dash" id="crm-dash" style="--o:0" aria-label="Acompanhamento"><div class="section-title"><h2>Acompanhamento</h2>
    <a class="link" href="#acompanhamento" data-act="crm-dash-go" data-v="pendentes">Minhas tarefas</a></div><div id="crm-dash-body">${crmDashBody()}</div></section>`;
}
function crmDashBody() {
  const d = TK.dash;
  if (!d || (!d.counts && !d.error)) return '<div class="skeleton" style="height:64px"></div>';
  if (!d.counts) return `<p class="muted small">${esc(d.error)} <button class="link" data-act="crm-dash-retry">Tentar de novo</button></p>`;
  const c = d.counts;
  if (!c.pendentes) return '<div class="empty crm-dash-empty">Nenhuma tarefa pendente para você.</div>';
  const k = (v, n, l, cls) => `<a class="crm-dash-k${n && cls ? ' ' + cls : ''}" href="#acompanhamento" data-act="crm-dash-go" data-v="${v}"><b>${n}</b><span>${l}</span></a>`;
  return `<div class="crm-dash-ks">${k('atrasadas', c.atrasadas, c.atrasadas === 1 ? 'vencida' : 'vencidas', 'late')}${k('hoje', c.hoje, 'para hoje', 'hoje')}${k('proximas', c.proximas, c.proximas === 1 ? 'próxima' : 'próximas', '')}</div>
    ${d.items.length ? `<div class="list crm-tk-list">${d.items.map(t => crmTkRow(t)).join('')}</div>` : ''}`;
}
// As 5 primeiras pendentes até 7 dias à frente (atrasadas primeiro). Recarregar mantém o que já está na tela até a resposta.
async function crmDashLoad(force = false) {
  const old = TK.dash;
  if (old && !force) return;
  const d = TK.dash = { items: old ? old.items : [], counts: old ? old.counts : null, error: '' };
  try {
    const r = await api('GET', `/api/crm/tasks?assignee=eu&status=pendentes&to=${crmAddDays(S.today, 7)}&limit=5`);
    if (TK.dash !== d) return;
    d.items = r.items; d.counts = r.counts;
  } catch (e) { if (TK.dash !== d) return; if (e.status !== 401) d.error = e.message; }
  const el = $('#crm-dash-body'); if (el) el.innerHTML = crmDashBody();
}

// ---------- depois de criar, editar, concluir, reabrir ou excluir: tudo o que está na tela volta do servidor ----------
function crmTasksChanged() {
  TK.stale = true;
  if ($('#crm-tk-results')) crmTkLoad(false);
  if ($('#crm-tasks') && TK.box) crmBoxLoad();
  if ($('#crm-dash-body')) crmDashLoad(true); else TK.dash = null;
}
const crmTkFind = id => [TK.items, TK.box && TK.box.items, TK.dash && TK.dash.items].flatMap(x => x || []).find(t => t.id === id);

// ---------- folhas: ver, criar e editar ----------
function crmTkView(t) {
  const g = t.target;
  const rows = [
    ['Vencimento', `<span class="crm-due${t.overdue ? ' late' : ''}">${ld(t.due_date)}${t.due_time ? ` às ${t.due_time}` : ''}${t.overdue ? ' · atrasada' : ''}</span>`],
    [g.type === 'lead' ? 'Interessado' : 'Aluno', `<a href="${crmTkHref(g)}">${esc(g.name)}</a>${g.type === 'lead' && g.student_id ? ' <span class="muted">(já é aluno)</span>' : ''}`],
    ['Responsável', t.assignee ? esc(t.assignee.name) + (t.assignee.active ? '' : ' <span class="muted">(inativo)</span>') : '<span class="muted">Sem responsável</span>'],
    ['Criada', `${ld(crmDay(t.created_at))}${t.created_by ? ` por ${esc(t.created_by.name)}` : ''}${t.updated_at ? `<br><span class="muted">editada ${crmWhen(t.updated_at)}</span>` : ''}`],
    t.done ? ['Concluída', `${crmStamp(t.done_at)}${t.done_by ? ` por ${esc(t.done_by.name)}` : ''}`] : null
  ].filter(Boolean);
  const acts = [];
  if (t.can.complete) acts.push(`<button class="btn" data-act="crm-tk-done" data-id="${t.id}">${I('check', 15)} Concluir</button>`);
  if (t.can.reopen) acts.push(`<button class="btn ghost" data-act="crm-tk-reopen" data-id="${t.id}">${I('undo', 15)} Reabrir</button>`);
  if (t.can.edit) acts.push(`<button class="btn ghost" data-act="crm-tk-edit" data-id="${t.id}">${I('edit', 15)} Editar</button>`);
  if (t.can.delete) acts.push(`<button class="btn ghost" data-act="crm-tk-del" data-id="${t.id}">${I('trash', 15)} Excluir</button>`);
  const why = g.archived ? 'Interessado arquivado: restaure a ficha para alterar as tarefas.'
    : !t.can.edit && !t.done ? 'Só quem criou a tarefa (em até 7 dias) ou o administrador edita e exclui.' : '';
  sheet(`${sheetHead('Tarefa')}<div class="crm-tk-view"><h3 class="crm-tk-vt">${esc(t.title)}</h3>${t.notes ? `<p class="crm-tk-notes">${esc(t.notes)}</p>` : ''}
    <dl class="crm-dl crm-tk-dl">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    ${why ? `<p class="muted xs crm-tk-why">${why}</p>` : ''}${acts.length ? `<div class="crm-tk-acts">${acts.join('')}</div>` : ''}</div>`);
}
// ctx: a ficha de onde a tarefa nasce ({ type, id, name }). Sem ctx (central), escolhe-se o interessado ou o aluno.
async function crmTkForm(t, ctx = null, btn = null) {
  const n = !t;
  let leads = [];
  if (n && !ctx) {   // interessados em aberto e perdidos (os 100 mais recentes); convertidos e arquivados não recebem tarefa nova
    if (btn) btn.classList.add('loading');
    try { leads = (await api('GET', '/api/crm/leads?status=todas&limit=100')).items.filter(l => l.status !== 'convertido'); } catch { /* só alunos */ }
    if (btn) btn.classList.remove('loading');
  }
  const staff = S.staff.filter(s => s.active).map(s => ({ id: s.id, name: s.name }));
  if (t && t.assignee && !staff.some(s => s.id === t.assignee.id)) staff.push({ id: t.assignee.id, name: `${t.assignee.name} (inativo)` });
  const asg = t ? (t.assignee ? t.assignee.id : '') : S.me.id;
  const studs = S.students.filter(s => s.status !== 'inativo').sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const quick = [['Hoje', 0], ['Amanhã', 1], ['Em 3 dias', 3], ['Em 1 semana', 7]];
  const who = t ? `${t.target.type === 'lead' ? 'Interessado' : 'Aluno'}: <b>${esc(t.target.name)}</b>` : ctx ? `Para ${ctx.type === 'lead' ? 'o interessado' : 'o aluno'} <b>${esc(ctx.name)}</b>` : '';
  const w = sheet(`${sheetHead(n ? 'Nova tarefa' : 'Editar tarefa')}
    <form id="crm-tk-form" class="crm-tk-form" novalidate>
      ${who ? `<p class="muted small crm-tk-for">${who}</p>` : `<label class="field"><span>Para quem *</span><select class="input" name="target"><option value="">Escolha…</option>
        ${leads.length ? `<optgroup label="Interessados">${leads.map(l => crmOpt('lead:' + l.id, esc(l.name) + (l.status === 'perdido' ? ' (perdido)' : ''), '')).join('')}</optgroup>` : ''}
        <optgroup label="Alunos">${studs.map(s => crmOpt('student:' + s.id, esc(s.name) + (s.status !== 'ativo' ? ` (${crmStuSt(s.status)})` : ''), '')).join('')}</optgroup></select></label>`}
      <label class="field"><span>O que fazer *</span><input class="input" name="title" maxlength="120" value="${esc(t ? t.title : '')}" placeholder="Ex.: ligar para confirmar a aula" autocomplete="off"${who && n ? ' autofocus' : ''}></label>
      <label class="field"><span>Descrição</span><textarea class="input" name="notes" maxlength="1000" rows="3" placeholder="Detalhes para quem vai fazer o contato">${esc(t && t.notes || '')}</textarea></label>
      <div class="crm-tk-when"><label class="field"><span>Vence em *</span><input class="input" type="date" name="due_date" value="${t ? t.due_date : S.today}"></label>
        <label class="field"><span>Horário</span><input class="input" type="time" name="due_time" value="${t && t.due_time || ''}"></label></div>
      <div class="chips crm-tk-quick" role="group" aria-label="Atalhos de data">${quick.map(([l, d]) => `<button type="button" class="chip" data-d="${crmAddDays(S.today, d)}">${l}</button>`).join('')}</div>
      <label class="field"><span>Responsável *</span><select class="input" name="assignee_id">${staff.map(s => crmOpt(s.id, esc(s.name) + (s.id === S.me.id ? ' (você)' : ''), asg)).join('')}</select></label>
      <p class="muted xs crm-hint">Sem horário, a tarefa vence no fim do dia. Lembretes aparecem aqui no app (Painel e Acompanhamento); nada é enviado por mensagem.</p>
      <div class="err" id="crm-tk-err" role="alert"></div>
      <button class="btn full" type="submit">${n ? 'Criar tarefa' : 'Salvar'}</button></form>`);
  const f = $('#crm-tk-form', w), err = $('#crm-tk-err', w), el = k => f.elements.namedItem(k);
  const quickSync = () => $$('.crm-tk-quick .chip', f).forEach(c => c.classList.toggle('on', c.dataset.d === el('due_date').value));
  $$('.crm-tk-quick .chip', f).forEach(c => { c.onclick = () => { el('due_date').value = c.dataset.d; quickSync(); err.textContent = ''; }; });
  quickSync();
  f.addEventListener('input', () => { err.textContent = ''; quickSync(); }); f.addEventListener('change', () => { err.textContent = ''; quickSync(); });
  const fail = (msg, k) => { err.textContent = msg; if (k && el(k)) el(k).focus(); };
  f.onsubmit = async e => {
    e.preventDefault();
    const g = k => (el(k) ? el(k).value : '').trim();
    const b = { title: g('title'), notes: g('notes'), due_date: g('due_date'), due_time: g('due_time'), assignee_id: g('assignee_id') };
    if (n) {
      const tg = ctx ? `${ctx.type}:${ctx.id}` : g('target');
      if (!tg) return fail('Escolha o interessado ou o aluno.', 'target');
      const [ty, id] = tg.split(':'); b[ty === 'lead' ? 'lead_id' : 'student_id'] = id;
    }
    if (b.title.length < 2) return fail('Descreva a tarefa (pelo menos 2 letras).', 'title');
    if (!b.due_date) return fail('Informe a data de vencimento.', 'due_date');
    if (!b.assignee_id) return fail('Escolha o responsável.', 'assignee_id');
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      await (n ? api('POST', '/api/crm/tasks', b) : api('PUT', '/api/crm/tasks/' + t.id, b));
      closeSheet(); toast(n ? 'Tarefa criada.' : 'Tarefa atualizada.', 'success'); crmTasksChanged();
    } catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; if ([403, 404, 409].includes(e2.status)) crmTasksChanged(); } }
    finally { sub.classList.remove('loading'); }
  };
}
const crmCtxName = (type, id) => type === 'lead' ? (CRM.detail && CRM.detail.lead.id === id ? CRM.detail.lead.name : '') : ((stuById(id) || {}).name || '');
async function crmTkSetDone(el, done) {
  el.classList.add('loading');
  const r = await busy(null, () => api('POST', `/api/crm/tasks/${el.dataset.id}/done`, done ? {} : { done: false }), done ? 'Tarefa concluída.' : 'Tarefa reaberta.');
  el.classList.remove('loading');
  if (r) closeSheet();
  crmTasksChanged();   // concluída, reaberta ou recusada: a lista mostra o que está no servidor
}

Object.assign(ACT, {
  'crm-tk-new': el => crmTkForm(null, el.dataset.type ? { type: el.dataset.type, id: el.dataset.id, name: crmCtxName(el.dataset.type, el.dataset.id) } : null, el),
  'crm-tk-open': el => { const t = crmTkFind(el.dataset.id); if (t) crmTkView(t); },
  'crm-tk-edit': el => { const t = crmTkFind(el.dataset.id); if (t) crmTkForm(t); },
  'crm-tk-done': el => crmTkSetDone(el, true),
  'crm-tk-reopen': el => crmTkSetDone(el, false),
  'crm-tk-del': async el => {
    const id = el.dataset.id; closeSheet();
    if (!(await confirmBox('Excluir tarefa?', 'A tarefa sai da lista e da ficha. A exclusão fica registrada na auditoria.', 'Excluir'))) return;
    await busy(null, () => api('DELETE', '/api/crm/tasks/' + id), 'Tarefa excluída.');
    crmTasksChanged();
  },
  'crm-tk-st': el => { TK.f.status = el.dataset.id; crmTkReload(); },
  'crm-tk-who': el => { if (TK.f.who === el.dataset.v) return; TK.f.who = el.dataset.v; TK.f.assignee = ''; crmTkLoad(false); render(); },
  'crm-tk-more': () => { crmTkLoad(true); crmTkPaint(); },
  'crm-tk-retry': () => crmTkReload(),
  'crm-box-retry': () => crmBoxLoad(),
  'crm-box-done': () => { if (TK.box) { TK.box.showDone = !TK.box.showDone; crmBoxPaint(); } },
  // Painel → central já filtrada (o link navega; o filtro vale ao chegar).
  'crm-dash-go': el => { TK.f = { who: 'eu', assignee: '', status: el.dataset.v, period: '', q: '' }; TK.stale = true; },
  'crm-dash-retry': () => crmDashLoad(true)
});

// =====================================================================
// CRM-06: conversão do interessado em aluno. A regra é do servidor (POST /api/crm/leads/:id/convert): uma transação, sem
// aluno duplicado e sem volta. A tela mostra as possíveis duplicidades (aviso, nunca bloqueio), pede a confirmação e, depois,
// leva à ficha do aluno. Não cria conta no Portal nem acesso de responsável; o contato não vira responsável.
// =====================================================================
const crmCanConvert = l => !l.archived && (l.status === 'aberto' || l.status === 'perdido');
async function crmConvertSheet(l, btn) {
  if (btn) btn.classList.add('loading');
  let dups = { students: [] };
  const q = crmDupParams(l, l.id);
  if (q) { try { dups = await api('GET', '/api/crm/duplicates?' + q); } catch { /* sem sugestões: segue */ } }
  if (btn) btn.classList.remove('loading');
  const sug = dups.students || [];
  const studs = [...S.students].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const MATCH = { telefone: 'telefone', email: 'e-mail', nome: 'nome' };
  const via = crmVia(l);
  const w = sheet(`${sheetHead('Converter em aluno')}
    <p class="muted small crm-conv-sub"><b>${esc(l.name)}</b> passa a ser aluno. Interações e tarefas continuam ligadas e aparecem na ficha do aluno. <b>A conversão não pode ser desfeita.</b></p>
    ${sug.length ? `<div class="crm-conv-dups" role="note"><b>Possível cadastro desta pessoa</b>${sug.map(s => `<div class="crm-conv-dup"><span class="grow"><a href="#aluno/${s.id}" target="_blank" rel="noopener">${esc(s.name)}</a>
        <span class="muted xs">${s.status !== 'ativo' ? crmStuSt(s.status) + ' · ' : ''}mesmo ${s.matches.map(m => MATCH[m] || m).join(', ')}</span></span>
        <button type="button" class="btn ghost sm" data-conv-link="${s.id}">Vincular</button></div>`).join('')}
      <span class="muted xs">É só um aviso: confira antes de cadastrar outro aluno.</span></div>` : ''}
    <form id="crm-conv-form" class="crm-conv-form" novalidate>
      <div class="seg crm-conv-mode" role="radiogroup" aria-label="Como converter">
        <button type="button" data-mode="novo" class="${sug.length ? '' : 'on'}" aria-pressed="${!sug.length}">Cadastrar aluno novo</button>
        <button type="button" data-mode="vincular" class="${sug.length ? 'on' : ''}" aria-pressed="${!!sug.length}">Aluno já cadastrado</button></div>
      <div data-pane="novo"${sug.length ? ' hidden' : ''}>
        <label class="field"><span>Nome do aluno *</span><input class="input" name="name" maxlength="80" value="${esc(l.name)}" autocomplete="off"></label>
        <div class="crm-conv-row"><label class="field"><span>Nascimento</span><input class="input" type="date" name="birth_date" value="${l.birth_date || ''}" max="${S.today}"></label>
          <label class="field"><span>Início na academia *</span><input class="input" type="date" name="start_date" value="${S.today}" max="${S.today}"></label></div>
        <div class="crm-conv-row"><label class="field"><span>Telefone</span><input class="input" name="phone" type="tel" maxlength="30" value="${esc(l.phone || '')}" autocomplete="off"></label>
          <label class="field"><span>E-mail</span><input class="input" name="email" type="email" maxlength="120" value="${esc(l.email || '')}" autocomplete="off"></label></div>
        ${via ? `<p class="muted xs crm-hint">${via} fez o contato: confira se o telefone e o e-mail são do aluno. Quem fez o contato não vira responsável legal nem financeiro.</p>` : ''}
        <div class="crm-conv-row"><label class="field"><span>Faixa</span><select class="input" name="belt">${BELTS.map(b => crmOpt(b, cap(b), 'branca')).join('')}</select></label>
          <label class="field"><span>Graus</span><select class="input" name="degrees">${[0, 1, 2, 3, 4].map(n => crmOpt(String(n), String(n), '0')).join('')}</select></label></div>
        <p class="muted xs crm-hint">Os demais dados (apelido, peso, objetivos) se completam depois, na ficha do aluno. Conta no Portal só por convite, como hoje.</p>
      </div>
      <div data-pane="vincular"${sug.length ? '' : ' hidden'}>
        <label class="field"><span>Aluno *</span><select class="input" name="student_id"><option value="">Escolha…</option>
          ${sug.length ? `<optgroup label="Possível cadastro desta pessoa">${sug.map(s => crmOpt(s.id, esc(s.name), sug.length === 1 ? s.id : '')).join('')}</optgroup>` : ''}
          <optgroup label="Todos os alunos">${studs.map(s => crmOpt(s.id, esc(s.name) + (s.status !== 'ativo' ? ` (${crmStuSt(s.status)})` : ''), '')).join('')}</optgroup></select></label>
        <p class="muted xs crm-hint">Nenhum cadastro novo é criado: o interessado passa a apontar para este aluno.</p>
      </div>
      <div class="crm-conv-confirm" hidden><b>Confirme a conversão</b><p class="crm-conv-what"></p>
        <div class="row"><button type="button" class="btn ghost grow" data-conv-back>Voltar</button><button type="button" class="btn grow" data-conv-go>Confirmar conversão</button></div></div>
      <div class="err" id="crm-conv-err" role="alert"></div>
      <button class="btn full" type="submit">Continuar</button></form>`);
  const f = $('#crm-conv-form', w), err = $('#crm-conv-err', w), el = k => f.elements.namedItem(k);
  const box = $('.crm-conv-confirm', f), sub = f.querySelector('[type=submit]');
  let mode = sug.length ? 'vincular' : 'novo', payload = null;
  const setMode = m => {
    mode = m; payload = null; box.hidden = true; sub.hidden = false; err.textContent = '';
    $$('.crm-conv-mode button', f).forEach(b => { b.classList.toggle('on', b.dataset.mode === m); b.setAttribute('aria-pressed', String(b.dataset.mode === m)); });
    $$('[data-pane]', f).forEach(p => { p.hidden = p.dataset.pane !== m; });
  };
  $$('.crm-conv-mode button', f).forEach(b => { b.onclick = () => setMode(b.dataset.mode); });
  $$('[data-conv-link]', w).forEach(b => { b.onclick = () => { setMode('vincular'); el('student_id').value = b.dataset.convLink; }; });
  const edited = () => { if (payload) { payload = null; box.hidden = true; sub.hidden = false; } err.textContent = ''; };
  f.addEventListener('input', edited); f.addEventListener('change', edited);
  const fail = (msg, k) => { err.textContent = msg; if (k && el(k)) el(k).focus(); };
  // 1º passo: confere e mostra o resumo; 2º: "Confirmar conversão" envia.
  f.onsubmit = e => {
    e.preventDefault();
    const g = k => (el(k).value || '').trim();
    if (mode === 'novo') {
      const st = { name: g('name'), birth_date: g('birth_date'), start_date: g('start_date'), phone: g('phone'), email: g('email'), belt: g('belt'), degrees: +g('degrees') };
      if (st.name.length < 2) return fail('Informe o nome do aluno (pelo menos 2 letras).', 'name');
      if (!st.start_date) return fail('Informe a data de início na academia.', 'start_date');
      if (st.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(st.email)) return fail('E-mail inválido.', 'email');
      payload = { mode, student: st };
      $('.crm-conv-what', f).innerHTML = `Cadastrar o aluno <b>${esc(st.name)}</b> (faixa ${esc(st.belt)}${st.degrees ? `, ${st.degrees}º grau` : ''}) e marcar <b>${esc(l.name)}</b> como convertido. Não dá para desfazer.`;
    } else {
      const sid = g('student_id'); if (!sid) return fail('Escolha o aluno.', 'student_id');
      const s = stuById(sid);
      payload = { mode, student_id: sid };
      $('.crm-conv-what', f).innerHTML = `Vincular <b>${esc(l.name)}</b> ao aluno <b>${esc(s ? s.name : 'escolhido')}</b>, sem novo cadastro. Não dá para desfazer.`;
    }
    box.hidden = false; sub.hidden = true; $('[data-conv-go]', f).focus();
  };
  $('[data-conv-back]', f).onclick = () => { payload = null; box.hidden = true; sub.hidden = false; };
  $('[data-conv-go]', f).onclick = async ev => {
    if (!payload) return;
    const go = ev.currentTarget; go.classList.add('loading');
    try {
      const r = await api('POST', `/api/crm/leads/${l.id}/convert`, payload);
      closeSheet(); toast(`Convertido em aluno: ${r.student.name}.`, 'success');
      await crmAfterConvert(l.id);
    } catch (e2) {
      if (e2.status === 401) return;
      err.textContent = e2.message; box.hidden = true; sub.hidden = false; payload = null;
      if (e2.status === 409 || e2.status === 404) crmAfterConvert(l.id);   // outra pessoa converteu ou algo mudou: a ficha mostra o estado atual
    } finally { go.classList.remove('loading'); }
  };
}
// Depois da conversão: a lista de alunos (o aluno novo), a ficha (agora convertida), o histórico, as tarefas e o funil.
async function crmAfterConvert(id) {
  CRM.stale = true; CRM.funStale = true;
  try { await refresh(); } catch { /* a ficha mostra o que der */ }
  // Só recarrega a ficha se a pessoa ainda está nela (senão a resposta atrasada atropelaria a ficha aberta depois).
  if (route()[0] === 'interessado' && route()[1] === id) { crmLoadDetail(id); crmLoadHist(); if (TK.box) crmBoxLoad(); }
}

// ---------- ficha do aluno: de qual interessado veio e o histórico comercial (só consulta) ----------
async function crmOrigLoad(lead) {
  const o = CRM.orig = { id: lead.id, items: null, next: null, error: '' };
  try { const r = await api('GET', `/api/crm/leads/${lead.id}/interactions?limit=20`); if (CRM.orig !== o) return; o.items = r.items; o.next = r.next_cursor; }
  catch (e) { if (CRM.orig !== o) return; if (e.status !== 401) o.error = e.message; }
  const box = $('#crm-orig-hist'); if (box) box.innerHTML = crmOrigHtml();
}
function crmOrigHtml() {
  const o = CRM.orig;
  if (!o || (!o.items && !o.error)) return '<div class="skeleton" style="height:64px"></div>';
  if (o.error) return `<p class="muted small">${esc(o.error)}</p>`;
  if (!o.items.length) return '<p class="muted small">Nenhuma interação registrada.</p>';
  return `<ol class="crm-tl">${o.items.map(crmEvHtml).join('')}</ol>${o.next ? `<a class="link" href="#interessado/${o.id}">Ver o histórico completo na ficha do interessado</a>` : ''}`;
}
function crmOrigSection(lead) {
  if (!CRM.orig || CRM.orig.id !== lead.id) crmOrigLoad(lead);
  return `<section class="crm-orig" aria-label="Histórico comercial"><div class="section-title"><h2>Histórico comercial</h2><a class="link" href="#interessado/${lead.id}">Ficha do interessado</a></div>
    <p class="muted small crm-orig-sub">Veio do interessado <b>${esc(lead.name)}</b>, convertido em ${ld(crmDay(lead.converted_at))}${lead.converted_by_name ? ` por ${esc(lead.converted_by_name)}` : ''}. Os registros ficam com o interessado; aqui são só para consulta.</p>
    <div id="crm-orig-hist">${crmOrigHtml()}</div></section>`;
}

Object.assign(ACT, {
  'crm-convert': el => { const l = CRM.detail && CRM.detail.lead; if (l && crmCanConvert(l)) crmConvertSheet(l, el); },
  'crm-invite-stu': el => {
    if (typeof isAdmin !== 'function' || !isAdmin()) { toast('Apenas administradores podem emitir convites.', 'error'); return; }
    if (!window.TatameConvites || typeof window.TatameConvites.openQuickModal !== 'function') { toast('Módulo de convites indisponível.', 'error'); return; }
    const sid = el.dataset.id;
    const st = (typeof stuById === 'function' ? stuById(sid) : null) || (CRM.detail && CRM.detail.student && CRM.detail.student.id === sid ? CRM.detail.student : null) || (RT.data && RT.data.items && RT.data.items.find(x => x.id === sid));
    if (!st) { toast('Aluno não encontrado.', 'error'); return; }
    window.TatameConvites.openQuickModal({
      mode: 'entry',
      targetRole: 'student',
      studentId: st.id,
      studentName: st.name,
      email: el.dataset.email || st.email || ''
    });
  },
  'crm-tk-quick-stu': el => {
    const sid = el.dataset.id;
    const st = (typeof stuById === 'function' ? stuById(sid) : null) || (CRM.detail && CRM.detail.student && CRM.detail.student.id === sid ? CRM.detail.student : null);
    if (st) crmTkForm(null, { type: 'student', id: st.id, name: st.name }, el);
  },
  'crm-rt-task': el => {
    const sid = el.dataset.id;
    const st = (RT.data && RT.data.items && RT.data.items.find(x => x.id === sid)) || (typeof stuById === 'function' ? stuById(sid) : null);
    if (st) crmTkForm(null, { type: 'student', id: st.id, name: st.name }, el);
  }
});

// =====================================================================
// CRM-07: retenção e recuperação de alunos. Alunos › Acompanhamento › Retenção (#acompanhamento/retencao) e a seção Retenção
// na ficha do aluno (aba Acompanhamento). Toda regra é do servidor: ausência pela chamada oficial (attendance), limite de risco,
// situação, retorno efetivo e indicadores. Nada aqui grava presença; reativar o cadastro também não é retorno.
// =====================================================================
const CRM_OUT = { sem_resposta: 'Sem resposta', conversou: 'Conversou', quer_voltar: 'Quer voltar', nao_volta: 'Não pretende voltar' };
const CRM_OUT_CLS = { quer_voltar: ' good', nao_volta: ' warn' };
const CRM_SIT = { sem_contato: 'Sem contato', contatado: 'Contatado', quer_voltar: 'Quer voltar', nao_volta: 'Não pretende voltar' };
const CRM_SIT_CLS = { contatado: ' accent', quer_voltar: ' good', nao_volta: ' warn' };
const CRM_RT_KINDS = ['ligacao', 'whatsapp', 'email', 'visita', 'nota'];
const CRM_RT_PER = { '7': 'Últimos 7 dias', '30': 'Últimos 30 dias', '90': 'Últimos 90 dias' };
const crmRiskDays = () => (S.retention && S.retention.risk_days) || 14;
const crmRtBuckets = () => [['todos', 'Todos'], ['7', '7 a 13 dias'], ['14', '14 a 20'], ['21', '21 a 29'], ['30', '30 ou mais'], ['risco', `Em risco (${crmRiskDays()}+)`], ['retornaram', 'Retornaram']];
const RT = { f: { bucket: 'todos', cadastro: 'ativo', situacao: '', professor: '', q: '', period: '30' }, data: null, loading: false, error: '', seq: 0, stale: true, qt: 0 };
let RTS = null;   // ficha do aluno: { sid, items, next, retention, error, more }

// ---------- painel ----------
function crmRtQuery() {
  const f = RT.f, p = new URLSearchParams({ bucket: f.bucket, cadastro: f.cadastro, from: crmAddDays(S.today, -(+f.period - 1)), to: S.today });
  if (f.situacao) p.set('situacao', f.situacao);
  if (f.professor) p.set('professor', f.professor);
  if (f.q.trim()) p.set('q', f.q.trim());
  return '/api/crm/retention?' + p;
}
async function crmRtLoad() {
  const seq = ++RT.seq; RT.loading = true; RT.stale = false; crmRtPaint();
  try { const r = await api('GET', crmRtQuery()); if (seq !== RT.seq) return; RT.data = r; RT.error = ''; }
  catch (e) { if (seq !== RT.seq) return; if (e.status !== 401) RT.error = e.message; }
  RT.loading = false; crmRtPaint();
}
function crmRtPaint() {
  const b = $('#crm-rt-results'); if (b) { b.innerHTML = crmRtResults(); b.setAttribute('aria-busy', String(RT.loading)); }
  const k = $('#crm-rt-kpis'); if (k) k.innerHTML = crmRtKpis();
  const c = $('#crm-rt-chips'); if (c) { c.innerHTML = crmRtChips(); crmRtChipShow(); }
}
// No celular a fileira de faixas rola de lado: a escolhida fica sempre à vista.
function crmRtChipShow() {
  const on = $('.crm-rt-chips .chip.on'); if (!on) return;
  const box = on.parentElement, l = on.offsetLeft - box.offsetLeft;
  if (l < box.scrollLeft || l + on.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = Math.max(0, l - 16);
}
// Indicadores: "em risco" e pendentes são de agora; contatados, retornaram e a taxa são do período escolhido.
function crmRtKpis() {
  const d = RT.data;
  if (!d) return '<div class="skeleton" style="height:104px"></div>';
  const k = d.kpis, per = `${sd(d.period.from)} a ${sd(d.period.to)}`;
  const t = (key, label, v, sub, cls = '') => `<div class="stat crm-rt-k${cls}" data-k="${key}"><div class="stat-label">${label}</div><div class="stat-value">${v}</div><div class="delta">${sub}</div></div>`;
  return `<div class="stats crm-rt-stats">
    ${t('em_risco', 'Em risco agora', k.em_risco, `ativos há ${d.risk_days}+ dias sem presença`, k.em_risco ? ' warn' : '')}
    ${t('pendentes', 'Acompanhamentos pendentes', k.pendentes, k.atrasadas ? `${k.atrasadas} atrasada${k.atrasadas === 1 ? '' : 's'}` : 'tarefas abertas de alunos', k.atrasadas ? ' late' : '')}
    ${t('contatados', 'Contatados', k.contatados, `${k.contatados === 1 ? 'aluno' : 'alunos'}, de ${per}`)}
    ${t('retornaram', 'Retornaram', k.retornaram, 'presença confirmada depois do contato')}
    ${t('taxa', 'Taxa de recuperação', k.taxa.pct == null ? '–' : `${k.taxa.pct}<small>%</small>`, `${k.taxa.retornaram} de ${k.taxa.contatados} ${k.taxa.contatados === 1 ? 'aluno contatado' : 'alunos contatados'} de ${per} ${k.taxa.retornaram === 1 ? 'voltou' : 'voltaram'} a treinar`, ' crm-rt-rate')}
  </div>
  <p class="muted xs crm-rt-def">Contato de retenção: ligação, WhatsApp, e-mail ou visita com um aluno que estava há 7 dias ou mais sem presença. Retorno: a primeira presença confirmada na chamada depois desse contato. Tarefa concluída, “quer voltar” e reativação do cadastro não contam como retorno.</p>`;
}
function crmRtChips() {
  const c = RT.data ? RT.data.counts : {};
  return `<div class="chips crm-rt-chips" role="group" aria-label="Tempo sem treinar">${crmRtBuckets().map(([k, l]) => `<button class="chip${RT.f.bucket === k ? ' on' : ''}" data-act="crm-rt-b" data-id="${k}" aria-pressed="${RT.f.bucket === k}">${l}${c[k] != null ? ` <span class="muted num">${c[k]}</span>` : ''}</button>`).join('')}</div>`;
}
function crmRtToolbar() {
  const f = RT.f;
  return `<div class="crm-toolbar crm-rt-tools">
    <div id="crm-rt-chips">${crmRtChips()}</div>
    <label class="search">${I('search', 15)}<input class="input" id="crm-rt-q" maxlength="80" placeholder="Nome do aluno" value="${esc(f.q)}" aria-label="Buscar aluno pelo nome" autocomplete="off" enterkeyhint="search"></label>
    <div class="crm-filters">
      <select class="input" id="crm-rt-prof" aria-label="Professor">${crmOpt('', 'Professores', f.professor)}${crmOpt('nenhum', 'Sem professor', f.professor)}${S.staff.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativo)'), f.professor)).join('')}</select>
      <select class="input" id="crm-rt-sit" aria-label="Situação do acompanhamento">${crmOpt('', 'Qualquer situação', f.situacao)}${Object.entries(CRM_SIT).map(([k, l]) => crmOpt(k, l, f.situacao)).join('')}</select>
      <select class="input" id="crm-rt-cad" aria-label="Cadastro">${crmOpt('ativo', 'Cadastro ativo', f.cadastro)}${crmOpt('afastado', 'Trancados e inativos', f.cadastro)}</select>
      <select class="input" id="crm-rt-per" aria-label="Período dos indicadores">${Object.entries(CRM_RT_PER).map(([k, l]) => crmOpt(k, l, f.period)).join('')}</select>
    </div></div>`;
}
const crmRtProf = r => r.instructors.length ? `${r.instructor_source === 'ultima_aula' ? 'Última aula com' : 'Professor:'} ${r.instructors.map(i => esc(i.name)).join(', ')}` : 'Sem professor';
function crmRtRow(r) {
  const back = RT.f.bucket === 'retornaram';
  const lc = r.last_contact ? `${CRM_KIND[r.last_contact.kind] || esc(r.last_contact.kind)} ${crmWhen(r.last_contact.occurred_at)}${r.last_contact.staff ? ` · ${esc(r.last_contact.staff.name)}` : ''}` : '';
  const days = back ? `<span class="crm-rt-days back"><b>${sd(r.returned_on)}</b><span>voltou</span></span>`
    : `<span class="crm-rt-days${r.at_risk ? ' risk' : ''}" title="${r.days_absent} dias sem presença"><b class="num">${r.days_absent}</b><span>dia${r.days_absent === 1 ? '' : 's'}</span></span>`;
  const meta = back ? `<span>Contato em ${sd(r.contacted_on)}, com ${r.absent_at_contact} dias sem treinar</span>`
    : `<span class="crm-rt-last">${r.last_attendance ? `Última presença ${sd(r.last_attendance)}` : `Nunca treinou · início ${sd(r.start_date)}`}</span>
      ${r.status !== 'ativo' ? `<span class="tag">${STATUS[r.status] || esc(r.status)}</span>` : ''}<span class="tag crm-rt-sit${CRM_SIT_CLS[r.situacao] || ''}">${CRM_SIT[r.situacao]}</span>
      ${lc ? `<span class="muted crm-rt-lc">${lc}</span>` : ''}`;
  return `<div class="item crm-rt" data-id="${r.id}">
    <a class="crm-rt-who" href="#aluno/${r.id}"><span class="avatar">${esc(initials(r.name))}</span><span class="grow"><b class="ellipsis">${esc(r.name)}</b><span class="muted xs ellipsis">${crmRtProf(r)}</span></span></a>
    ${days}
    <div class="crm-rt-meta">${meta}${r.open_tasks ? `<span class="crm-rt-tk${r.late_tasks ? ' late' : ''}">${I('check', 13)} ${r.open_tasks} tarefa${r.open_tasks === 1 ? '' : 's'}${r.late_tasks ? `, ${r.late_tasks} atrasada${r.late_tasks === 1 ? '' : 's'}` : ''}</span>` : ''}</div>
    <div class="crm-rt-acts">${window.TatameWA && !back && r.status === 'ativo' ? TatameWA.anchor(TatameWA.forRescue(r.id, r.name, r.days_absent), 'WhatsApp') : ''}${r.status !== 'ativo' && !back ? `<button class="btn ghost sm" data-act="crm-rt-reactivate" data-id="${r.id}">${I('undo', 15)} Reativar</button>` : ''}<button class="btn ghost sm" data-act="crm-rt-task" data-id="${r.id}" aria-label="Criar tarefa rápida para ${esc(r.name)}">${I('plus', 14)} Tarefa</button>${typeof isAdmin === 'function' && isAdmin() && window.TatameConvites ? `<button class="btn ghost sm" data-act="crm-invite-stu" data-id="${r.id}" aria-label="Emitir convite 72h para ${esc(r.name)}">Convite 72h</button>` : ''}<button class="btn ghost sm" data-act="crm-rt-contact" data-id="${r.id}" aria-label="Registrar contato com ${esc(r.name)}">${I('phone', 15)} Registrar contato</button></div>
  </div>`;
}
function crmRtResults() {
  if (RT.error) return `<div class="card empty"><b>Não foi possível carregar a retenção</b>${esc(RT.error)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-rt-retry">Tentar de novo</button></div></div>`;
  if (!RT.data) return `<div class="crm-skel">${'<div class="skeleton"></div>'.repeat(4)}</div>`;
  const d = RT.data, f = RT.f, filtered = !!(f.q.trim() || f.professor || f.situacao);
  if (!d.items.length) {
    const b = f.bucket === 'retornaram' ? ['Nenhum retorno no período', 'Retorno é a primeira presença confirmada na chamada depois de um contato de retenção.']
      : f.cadastro === 'afastado' ? ['Nenhum aluno trancado ou inativo nesta lista', '']
      : f.bucket === 'todos' ? ['Ninguém sem treinar há 7 dias ou mais', 'Todos os alunos ativos têm presença confirmada na última semana.'] : ['Nenhum aluno nesta faixa', ''];
    return `<div class="card empty crm-rt-empty"><b>${b[0]}</b>${filtered ? 'Mude a busca ou os filtros para ver outros alunos.' : b[1]}</div>`;
  }
  return `<div class="crm-status"><span class="muted xs" id="crm-rt-count">${d.total} aluno${d.total === 1 ? '' : 's'}${d.total > d.items.length ? ` · mostrando ${d.items.length}` : ''}</span></div>
    <div class="list crm-rt-list" id="crm-rt-list">${d.items.map(crmRtRow).join('')}</div>`;
}
function crmRtBind() {
  const qi = $('#crm-rt-q');
  qi.oninput = () => { RT.f.q = qi.value; clearTimeout(RT.qt); RT.qt = setTimeout(crmRtLoad, 350); };
  qi.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(RT.qt); crmRtLoad(); } };
  for (const [id, k] of [['prof', 'professor'], ['sit', 'situacao'], ['cad', 'cadastro'], ['per', 'period']]) { const s = $('#crm-rt-' + id); s.onchange = () => { RT.f[k] = s.value; crmRtLoad(); }; }
}
const crmAcSeg = cur => `<div class="seg crm-ac-seg" role="group" aria-label="Acompanhamento">${[['tarefas', 'check', 'Tarefas'], ['retencao', 'users', 'Retenção'], ...(S.me.role === 'admin' ? [['relatorios', 'list', 'Relatórios']] : [])].map(([v, ic, l]) => `<button type="button" data-act="crm-ac" data-v="${v}" class="${cur === v ? 'on' : ''}" aria-pressed="${cur === v}">${I(ic, 15)} ${l}</button>`).join('')}</div>`;
const crmRtNote = () => `<p class="muted small crm-rt-note">Pela chamada oficial: só a presença confirmada pelo professor conta. Em risco a partir de <b id="crm-rt-limit">${crmRiskDays()} dias</b> sem presença.${S.me.role === 'admin' ? ' <button class="link" data-act="crm-rt-limit">Alterar limite</button>' : ''}</p>`;
function crmRetencaoView() {
  if (lastRoute !== 'acompanhamento/retencao') RT.stale = true;
  if (RT.stale && !RT.loading) crmRtLoad();
  return {
    html: `${crmTop('acompanhamento')}${alunosTabs('acompanhamento')}<div class="tab-body">${crmAcSeg('retencao')}${crmRtNote()}<div id="crm-rt-kpis">${crmRtKpis()}</div>
      ${crmRtToolbar()}<div id="crm-rt-results" aria-busy="${RT.loading}">${crmRtResults()}</div></div>`,
    after: () => { crmRtBind(); crmRtChipShow(); }
  };
}
function crmRtLimitSheet() {
  const w = sheet(`${sheetHead('Limite de risco')}<form id="crm-rt-lim" novalidate>
    <p class="muted small" style="margin:0 0 14px">Aluno ativo sem presença confirmada há este número de dias ou mais aparece como em risco no Painel, na lista de alunos, na ficha e na retenção. Padrão: 14 dias.</p>
    <label class="field"><span>Dias sem treinar (de 7 a 60)</span><input class="input" type="number" name="d" min="7" max="60" step="1" inputmode="numeric" value="${crmRiskDays()}"></label>
    <div class="err" id="crm-rt-lim-err" role="alert"></div><button class="btn full" type="submit">Salvar</button></form>`);
  const f = $('#crm-rt-lim', w), err = $('#crm-rt-lim-err', w);
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const v = f.elements.namedItem('d').value.trim();
    if (!/^\d+$/.test(v) || +v < 7 || +v > 60) { err.textContent = 'Informe um número inteiro de 7 a 60.'; return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      await api('PUT', '/api/settings/retention', { risk_days: +v });
      await refresh(); closeSheet(); toast('Limite de risco atualizado.', 'success'); RT.stale = true; render();
    } catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
    finally { sub.classList.remove('loading'); }
  };
}

// ---------- ficha do aluno: retenção e histórico de acompanhamento ----------
function crmRetEnsure(sid) { if (!RTS || RTS.sid !== sid) { RTS = { sid, items: null, next: null, retention: null, error: '', more: false }; crmRetLoad(); } }
async function crmRetLoad(more = false) {
  const o = RTS; if (!o) return;
  if (more) { if (!o.next || o.more) return; o.more = true; crmRetPaint(); }
  try {
    const r = await api('GET', `/api/students/${o.sid}/interactions?limit=20${more ? '&cursor=' + encodeURIComponent(o.next) : ''}`);
    if (RTS !== o) return;
    o.items = more ? [...o.items, ...r.items] : r.items; o.next = r.next_cursor; if (r.retention) o.retention = r.retention; o.error = '';
  } catch (e) { if (RTS !== o) return; if (e.status !== 401) o.error = e.message; }
  o.more = false; crmRetPaint();
}
function crmRetStatus(t) {
  if (!t) return '';
  const head = t.days_absent == null ? '<b>Início no futuro</b> · a ausência ainda não conta'
    : !t.last_attendance ? `<b>Ainda não treinou</b> · cadastro há ${t.days_absent} dia${t.days_absent === 1 ? '' : 's'}`
    : t.days_absent < 7 ? `<b>Treinando</b> · última presença ${ago(t.last_attendance)}`
    : `<b>${t.days_absent} dias sem treinar</b> · última presença em ${sd(t.last_attendance)}`;
  const tags = `${t.status !== 'ativo' ? `<span class="tag">${STATUS[t.status] || esc(t.status)}</span>` : ''}${t.at_risk ? `<span class="tag warn">Em risco (${t.risk_days}+ dias)</span>` : ''}${t.bucket ? `<span class="tag crm-rt-sit${CRM_SIT_CLS[t.situacao] || ''}">${CRM_SIT[t.situacao]}</span>` : ''}`;
  const ret = t.last_return ? `<p class="crm-ret-back">${I('check', 14)} Voltou a treinar em ${sd(t.last_return.returned_on)}, depois do contato de ${sd(t.last_return.contacted_on)} (presença confirmada na chamada).</p>` : '';
  return `<div class="crm-ret-st${t.at_risk ? ' risk' : ''}"><div class="grow"><p class="crm-ret-h">${head}</p>${tags ? `<div class="crm-ret-tags">${tags}</div>` : ''}${ret}
      <p class="muted xs crm-ret-prof">${crmRtProf(t)}</p></div>
    ${t.status !== 'ativo' ? `<button class="btn sm" data-act="crm-rt-reactivate" data-id="${t.id}">${I('undo', 15)} Reativar cadastro</button>` : ''}</div>`;
}
function crmRetHtml() {
  const o = RTS; if (!o) return '';
  if (o.error && !o.items) return `<p class="muted small">${esc(o.error)} <button class="link" data-act="crm-ret-retry">Tentar de novo</button></p>`;
  if (!o.items) return '<div class="skeleton" style="height:88px"></div>';
  return `${crmRetStatus(o.retention)}
    ${o.items.length ? `<ol class="crm-tl crm-ret-tl">${o.items.map(i => crmEvHtml(i, 'stu')).join('')}</ol>` : '<p class="muted small crm-ret-none">Nenhum contato registrado com o aluno.</p>'}
    ${o.next ? `<button class="btn ghost sm${o.more ? ' loading' : ''}" data-act="crm-ret-more">Carregar mais antigos</button>` : ''}`;
}
function crmRetPaint() { const el = $('#crm-ret'); if (el && RTS && el.dataset.sid === RTS.sid) { el.innerHTML = crmRetHtml(); el.setAttribute('aria-busy', String(!RTS.items || RTS.more)); } }
function crmRetSection(s) {
  crmRetEnsure(s.id);
  return `<section class="crm-ret" aria-label="Retenção"><div class="section-title"><h2>Retenção</h2>
      <button class="btn ghost sm" data-act="crm-ret-new" data-id="${s.id}">${I('plus', 15)} Registrar contato</button></div>
    <p class="muted xs crm-tk-note">Contatos com o aluno (ligação, WhatsApp, e-mail, visita) e notas. Não são presença: a volta conta só com a chamada.</p>
    <div id="crm-ret" data-sid="${s.id}" aria-busy="${!RTS.items}">${crmRetHtml()}</div></section>`;
}
// Depois de registrar, editar, excluir ou reativar: o que está na tela volta do servidor.
function crmRetChanged(task) {
  RT.stale = true;
  if ($('#crm-rt-results')) crmRtLoad();
  if ($('#crm-ret') && RTS) crmRetLoad();
  if (task) crmTasksChanged();
}

// ---------- folha: registrar ou editar um contato com o aluno ----------
function crmRetSheet(s, it) {
  const n = !it, kind = it ? it.kind : 'ligacao', now = crmInputAt(), first = s.name.split(/\s+/)[0];
  const w = sheet(`${sheetHead(n ? 'Registrar contato' : 'Editar contato')}
    <p class="muted small crm-conv-sub">${esc(s.name)}</p>
    <form id="crm-ret-form" class="crm-int-form" novalidate>
      <div class="crm-kinds" role="radiogroup" aria-label="Tipo de contato">${CRM_RT_KINDS.map(k => `<label class="crm-kind"><input type="radio" name="kind" value="${k}"${k === kind ? ' checked' : ''}><span>${I(CRM_KIND_IC[k], 15)}${CRM_KIND[k]}</span></label>`).join('')}</div>
      <div class="crm-ret-out" data-ret-out${kind === 'nota' ? ' hidden' : ''}><span class="crm-ret-l">Resultado</span>
        <div class="crm-kinds crm-outs" role="radiogroup" aria-label="Resultado do contato">${Object.entries(CRM_OUT).map(([k, v]) => `<label class="crm-kind"><input type="radio" name="outcome" value="${k}"${it && it.outcome === k ? ' checked' : ''}><span>${v}</span></label>`).join('')}</div></div>
      <label class="field"><span>O que aconteceu *</span><textarea class="input" name="body" maxlength="2000" rows="3" placeholder="Ex.: disse que volta depois das férias">${esc(it ? it.body : '')}</textarea></label>
      <label class="field"><span>Quando</span><input class="input" type="datetime-local" name="occurred_at" value="${it ? crmInputAt(it.occurred_at) : now}" max="${now}"></label>
      ${n ? `<label class="crm-ret-mk"><input type="checkbox" name="mk_task"><span>Criar tarefa de retorno</span></label>
      <div class="crm-ret-task" data-ret-task hidden>
        <label class="field"><span>Tarefa</span><input class="input" name="t_title" maxlength="120" value="${esc('Retorno: ' + first)}"></label>
        <div class="crm-conv-row"><label class="field"><span>Data</span><input class="input" type="date" name="t_due" value="${crmAddDays(S.today, 3)}" min="${S.today}"></label>
          <label class="field"><span>Responsável</span><select class="input" name="t_as">${S.staff.filter(x => x.active).map(x => crmOpt(x.id, x.id === S.me.id ? 'Você' : esc(x.name), S.me.id)).join('')}</select></label></div></div>` : ''}
      <p class="muted xs crm-hint">Registrar contato não marca presença. A volta só conta com a presença confirmada na chamada.</p>
      <div class="err" id="crm-ret-err" role="alert"></div>
      <button class="btn full" type="submit">${n ? 'Registrar' : 'Salvar'}</button></form>`);
  const f = $('#crm-ret-form', w), err = $('#crm-ret-err', w), mk = f.elements.namedItem('mk_task'), box = $('[data-ret-task]', w);
  let touched = false;
  const syncTask = () => { if (box) box.hidden = !mk.checked; };
  f.addEventListener('input', () => { err.textContent = ''; });
  f.addEventListener('change', e => {
    err.textContent = '';
    if (e.target.name === 'kind') {
      const nota = e.target.value === 'nota'; $('[data-ret-out]', w).hidden = nota;
      if (nota) $$('[name=outcome]', f).forEach(x => { x.checked = false; });
    }
    // "Quer voltar" sugere a tarefa de acompanhamento (a pessoa pode desmarcar).
    if (e.target.name === 'outcome' && mk && !touched && e.target.value === 'quer_voltar') { mk.checked = true; syncTask(); }
    if (e.target === mk) { touched = true; syncTask(); }
  });
  f.onsubmit = async e => {
    e.preventDefault();
    const k = f.querySelector('[name=kind]:checked').value, oc = f.querySelector('[name=outcome]:checked');
    const b = { kind: k, body: f.elements.namedItem('body').value.trim(), occurred_at: f.elements.namedItem('occurred_at').value, outcome: k === 'nota' || !oc ? null : oc.value };
    if (!b.body) { err.textContent = 'Descreva o contato.'; f.elements.namedItem('body').focus(); return; }
    if (!b.occurred_at) { err.textContent = 'Informe a data e a hora.'; return; }
    if (mk && mk.checked) {
      const title = f.elements.namedItem('t_title').value.trim(), due = f.elements.namedItem('t_due').value;
      if (title.length < 2) { err.textContent = 'Dê um título à tarefa.'; f.elements.namedItem('t_title').focus(); return; }
      if (!due) { err.textContent = 'Informe a data da tarefa.'; return; }
      b.task = { title, due_date: due, assignee_id: f.elements.namedItem('t_as').value };
    }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading');
    try {
      await (n ? api('POST', `/api/students/${s.id}/interactions`, b) : api('PUT', `/api/crm/interactions/${it.id}`, b));
      closeSheet(); toast(n ? (b.task ? 'Contato e tarefa registrados.' : 'Contato registrado.') : 'Contato atualizado.', 'success'); crmRetChanged(!!b.task);
    } catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; if (e2.status === 403 || e2.status === 409) crmRetChanged(false); } }
    finally { sub.classList.remove('loading'); }
  };
}
async function crmReactivate(id, btn) {
  const s = stuById(id) || (RT.data && RT.data.items.find(x => x.id === id)); if (!s) return;
  if (!(await confirmBox('Reativar cadastro?', `${s.name} volta a ativo no mesmo cadastro e entra na chamada. O retorno só conta com a presença confirmada pelo professor.`, 'Reativar', false))) return;
  const r = await busy(btn, () => api('POST', `/api/students/${id}/reactivate`), 'Cadastro reativado.');
  try { await refresh(); } catch { /* a tela mostra o que der */ }
  if (route()[0] === 'aluno' && route()[1] === id) { try { detail = await api('GET', '/api/students/' + id); } catch { detail = null; } render(); }
  crmRetChanged(false);
  return r;
}

Object.assign(ACT, {
  'crm-ac': el => { location.hash = el.dataset.v === 'tarefas' ? 'acompanhamento' : 'acompanhamento/' + el.dataset.v; },
  'crm-rt-b': el => { RT.f.bucket = el.dataset.id; crmRtLoad(); },
  'crm-rt-retry': () => crmRtLoad(),
  'crm-rt-limit': () => crmRtLimitSheet(),
  'crm-rt-contact': el => { const s = stuById(el.dataset.id) || (RT.data && RT.data.items.find(x => x.id === el.dataset.id)); if (s) crmRetSheet(s, null); },
  'crm-rt-reactivate': el => crmReactivate(el.dataset.id, el),
  'crm-ret-new': el => { const s = stuById(el.dataset.id); if (s) crmRetSheet(s, null); },
  'crm-ret-more': () => crmRetLoad(true),
  'crm-ret-retry': () => { if (RTS) { RTS.error = ''; crmRetLoad(); crmRetPaint(); } }
});

// =====================================================================
// CRM-08: relatórios do CRM (#acompanhamento/relatorios, só administrador). Todos os números vêm agregados do servidor
// (GET /api/crm/reports); a tela só desenha. A exportação (CSV) usa os mesmos filtros.
// =====================================================================
const RP_PER = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['total', 'Todo o período'], ['custom', 'Personalizado']];
const RP_UNIT = { dia: 'dia', semana: 'semana', mes: 'mês' };
const RP = { f: { period: '30', from: '', to: '', owner: '', stage: '', status: '' }, data: null, loading: false, error: '', seq: 0, stale: true };
const rpPct = v => v == null ? '–' : `${String(v).replace('.', ',')}<small>%</small>`;
const rpNum = v => v == null ? '–' : String(v).replace('.', ',');
const rpDays = v => v == null ? '–' : `${rpNum(v)}<small>dia${v === 1 ? '' : 's'}</small>`;
const rpFullDate = s => s ? `${sd(s)} de ${s.slice(0, 4)}` : '–';
function rpRange() {
  const f = RP.f;
  if (f.period === 'total') return { from: '', to: S.today };
  if (f.period === 'custom') return { from: f.from, to: f.to || S.today };
  return { from: crmAddDays(S.today, -(+f.period - 1)), to: S.today };
}
function rpQuery() {
  const f = RP.f, { from, to } = rpRange(), p = new URLSearchParams();
  if (from) p.set('from', from); p.set('to', to);
  for (const k of ['owner', 'stage', 'status']) if (f[k]) p.set(k, f[k]);
  return p.toString();
}
// Mesmo nome que o servidor manda no Content-Disposition.
const rpFile = () => { const { from, to } = rpRange(); return `crm-relatorio-${from || 'inicio'}-a-${to}.csv`; };
async function rpLoad() {
  const seq = ++RP.seq; RP.loading = true; RP.stale = false; rpPaint();
  try { const r = await api('GET', '/api/crm/reports?' + rpQuery()); if (seq !== RP.seq) return; RP.data = r; RP.error = ''; }
  catch (e) { if (seq !== RP.seq) return; if (e.status !== 401) RP.error = e.message; }
  RP.loading = false; rpPaint();
}
function rpPaint() {
  const b = $('#crm-rp-body'); if (!b) return;
  b.innerHTML = rpBody(); b.setAttribute('aria-busy', String(RP.loading));
  const ex = $('#crm-rp-export'); if (ex) { ex.href = '/api/crm/reports.csv?' + rpQuery(); ex.download = rpFile(); }
  if (RP.data && !RP.error) rpCharts();
}
// ---------- peças ----------
const rpStat = (key, label, value, sub = '', cls = '') => `<div class="stat crm-rp-k${cls}" data-k="${key}"><div class="stat-label">${label}</div><div class="stat-value">${value}</div>${sub ? `<div class="delta">${sub}</div>` : ''}</div>`;
// Barras horizontais: [{ label, value, note }]. Proporcionais ao maior valor; o número aparece sempre.
function rpHBars(items, empty) {
  if (!items.length || items.every(i => !i.value)) return `<p class="muted small crm-rp-none">${empty}</p>`;
  const max = Math.max(...items.map(i => i.value || 0)) || 1;
  return `<ul class="crm-rp-hbars">${items.map(i => `<li><span class="crm-rp-hl">${i.label}</span><span class="crm-rp-hv num">${i.value}${i.note ? ` <span class="muted">${i.note}</span>` : ''}</span>
    <span class="crm-rp-track" aria-hidden="true"><span style="width:${Math.round((i.value || 0) / max * 100)}%"></span></span></li>`).join('')}</ul>`;
}
const rpTable = (head, rows, empty, cls = '') => rows.length ? `<div class="crm-rp-tw"><table class="crm-rp-table${cls}"><thead><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="muted small crm-rp-none">${empty}</p>`;
const rpSec = (id, title, def, body) => `<section class="crm-rp-sec" id="rp-${id}" aria-labelledby="rp-${id}-h"><div class="section-title"><h2 id="rp-${id}-h">${title}</h2></div>
  ${def ? `<p class="muted xs crm-rp-def">${def}</p>` : ''}${body}</section>`;
const rpChart = (id, label) => `<div class="crm-rp-chart"><div class="muted xs crm-rp-cl">${label}</div><div class="chart-host" id="${id}"></div></div>`;
const rpDelta = (cur, prev, pct) => {
  if (!prev || !prev.suficiente || cur == null || prev[pct] == null) return '';
  const d = Math.round((cur - prev[pct]) * 10) / 10;
  return `${d > 0 ? '+' : ''}${rpNum(d)} ${pct.startsWith('taxa') ? 'p.p.' : ''} vs. período anterior`;
};
// ---------- corpo ----------
function rpBody() {
  if (RP.error) return `<div class="card empty"><b>Não foi possível carregar os relatórios</b>${esc(RP.error)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="crm-rp-retry">Tentar de novo</button></div></div>`;
  if (!RP.data) return `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton" style="height:120px"></div>'.repeat(3)}</div>`;
  const d = RP.data, per = d.periodo, F = d.funil, P = d.perdas, A = d.atividades, C = d.conversao, T = d.retencao, prev = F.anterior;
  const unit = RP_UNIT[per.agrupamento];
  const range = per.total ? (per.inicio_dados ? `todo o período: de ${rpFullDate(per.inicio_dados)} a ${rpFullDate(per.to)}` : `todo o período até ${rpFullDate(per.to)} (nenhum interessado cadastrado)`) : `de ${rpFullDate(per.from)} a ${rpFullDate(per.to)}`;
  const kindL = k => CRM_KIND[k] || esc(k), srcL = k => k === 'nao_informada' ? 'Não informada' : CRM_SRC[k] || esc(k), who = n => n ? esc(n) : 'pessoa removida';
  const funil = rpSec('funil', 'Funil', 'Interessados cadastrados no período, pela situação de hoje (cada um conta uma vez). Taxa de conversão = convertidos ÷ cadastrados no período; taxa de perda = perdidos ÷ cadastrados. Arquivados ficam fora.',
    `<div class="stats crm-rp-stats" style="--n:6">${rpStat('total', 'Cadastrados', F.total, prev && prev.suficiente ? `${prev.total} no período anterior` : '')}${rpStat('aberto', 'Em aberto', F.aberto)}
      ${rpStat('convertido', 'Convertidos em aluno', F.convertido)}${rpStat('perdido', 'Perdidos', F.perdido)}
      ${rpStat('taxa_conversao', 'Taxa de conversão', rpPct(F.taxa_conversao), rpDelta(F.taxa_conversao, prev, 'taxa_conversao'), ' good')}${rpStat('taxa_perda', 'Taxa de perda', rpPct(F.taxa_perda), rpDelta(F.taxa_perda, prev, 'taxa_perda'))}</div>
    ${prev ? `<p class="muted xs crm-rp-cmp">Período anterior (${rpFullDate(prev.from)} a ${rpFullDate(prev.to)}): ${prev.suficiente ? `${prev.total} cadastrado${prev.total === 1 ? '' : 's'}, ${rpNum(prev.taxa_conversao)}% de conversão, ${rpNum(prev.taxa_perda)}% de perda.` : 'nenhum interessado cadastrado, sem comparação.'}</p>` : '<p class="muted xs crm-rp-cmp">Sem comparação: escolha um período definido para comparar com o anterior.</p>'}
    ${F.arquivados_fora ? `<p class="muted xs">${F.arquivados_fora} arquivado${F.arquivados_fora === 1 ? '' : 's'} no período, fora dos cálculos.</p>` : ''}
    <div class="crm-rp-grid"><div><h3 class="crm-rp-h3">Por etapa atual</h3>${rpHBars(F.etapas.map(s => ({ label: esc(s.name) + (s.active ? '' : ' <span class="muted">(inativa)</span>'), value: s.count })), 'Nenhum interessado cadastrado no período.')}</div>
      ${rpChart('rp-ch-funil', `Cadastrados por ${unit}`)}</div>`);
  const origem = rpSec('origem', 'Origem', 'Como o interessado chegou, na mesma coorte do funil. Taxa = convertidos ÷ interessados da origem. "Não informada" tem linha própria; o cadastro exige origem, então ela só aparece com dados importados.',
    rpTable(['Origem', 'Interessados', 'Convertidos', 'Taxa'], d.origem.map(o => [srcL(o.source), o.total, o.convertidos, o.taxa_conversao == null ? '–' : rpNum(o.taxa_conversao) + '%']), 'Sem dados.'));
  const perdas = rpSec('perdas', 'Perdas', 'Interessados perdidos hoje com a data da perda no período. Motivo e etapa como foram registrados. Quem foi reaberto ou convertido depois não conta.',
    `<div class="stats crm-rp-stats one">${rpStat('perdas', 'Perdidos no período', P.total)}</div>
    <div class="crm-rp-grid"><div><h3 class="crm-rp-h3">Motivos</h3>${rpHBars(P.motivos.map(m => ({ label: esc(m.label), value: m.count })), 'Nenhuma perda no período.')}
      <h3 class="crm-rp-h3">Etapa em que perdeu</h3>${rpHBars(P.etapas.map(e => ({ label: e.name ? esc(e.name) : 'Não registrada', value: e.count })), 'Nenhuma perda no período.')}</div>
      ${rpChart('rp-ch-perdas', `Perdidos por ${unit}`)}</div>`);
  const out = { sem_resposta: 'Sem resposta', conversou: 'Conversou', quer_voltar: 'Quer voltar', nao_volta: 'Não pretende voltar', null: 'Sem resultado' };
  const atividades = rpSec('atividades', 'Atividades', 'Registros com data no período, de interessados e de alunos. Movimentações automáticas do funil não contam. Resultado do contato existe só nos contatos com aluno (CRM-07). Tarefa concluída não é conversão.',
    `<div class="stats crm-rp-stats" style="--n:4">${rpStat('atividades', 'Registros no período', A.total)}${rpStat('pendentes', 'Tarefas pendentes', A.tarefas.pendentes, 'agora')}
      ${rpStat('atrasadas', 'Tarefas atrasadas', A.tarefas.atrasadas, 'agora', A.tarefas.atrasadas ? ' late' : '')}${rpStat('concluidas', 'Tarefas concluídas', A.tarefas.concluidas, 'no período')}</div>
    <div class="crm-rp-grid"><div><h3 class="crm-rp-h3">Por tipo</h3>${rpTable(['Tipo', 'Interessados', 'Alunos'], A.tipos.filter(t => t.total).map(t => [kindL(t.kind), t.interessados, t.alunos]), 'Nenhum registro no período.')}</div>
      ${rpChart('rp-ch-ativ', `Registros por ${unit}`)}</div>
    <div class="crm-rp-grid"><div><h3 class="crm-rp-h3">Por pessoa</h3>${rpTable(['Pessoa', 'Interessados', 'Alunos', 'Total'], A.pessoas.map(p => [who(p.name), p.interessados, p.alunos, p.total]), 'Nenhum registro no período.')}</div>
      <div><h3 class="crm-rp-h3">Resultado dos contatos com aluno</h3>${rpHBars(A.resultados.map(o => ({ label: out[o.outcome], value: o.count })), 'Nenhum contato com aluno no período.')}</div></div>
    <h3 class="crm-rp-h3">Tarefas por responsável</h3>${rpTable(['Responsável', 'Pendentes', 'Atrasadas', 'Concluídas'], A.tarefas.pessoas.map(p => [p.name ? esc(p.name) : 'Sem responsável', p.pendentes, p.atrasadas, p.concluidas]), 'Nenhuma tarefa.')}`);
  const cmp = C.comparacao;
  const conversao = rpSec('conversao', 'Conversão e tempo', `Convertidos pela data da conversão. Tempo = dias corridos entre a data de cadastro e a data de conversão, no fuso da academia; média e mediana só com datas válidas${C.ignorados ? ` (${C.ignorados} ignorado${C.ignorados === 1 ? '' : 's'}: conversão antes do cadastro)` : ''}.`,
    `<div class="stats crm-rp-stats" style="--n:4">${rpStat('convertidos', 'Convertidos no período', C.total)}${rpStat('media', 'Tempo médio', rpDays(C.media_dias), C.com_tempo ? `${C.com_tempo} com datas válidas` : '')}
      ${rpStat('mediana', 'Mediana', rpDays(C.mediana_dias))}${rpStat('faixa', 'Menor e maior', C.min_dias == null ? '–' : `${C.min_dias}–${C.max_dias}<small>dias</small>`)}</div>
    <div class="crm-rp-grid"><div><h3 class="crm-rp-h3">Tempo até a conversão</h3>${rpHBars(C.faixas.map(x => ({ label: x.label, value: x.count })), 'Nenhuma conversão com datas válidas no período.')}
      <h3 class="crm-rp-h3">Convertidos e perdidos no período</h3>${rpTable(['', 'Convertidos', 'Perdidos'], [['Quantidade', cmp.convertidos.total, cmp.perdidos.total], ['Dias até a conversão ou perda (média)', rpNum(cmp.convertidos.media_dias), rpNum(cmp.perdidos.media_dias)], ['Interações por interessado (média)', rpNum(cmp.convertidos.media_interacoes), rpNum(cmp.perdidos.media_interacoes)]], '')}</div>
      ${rpChart('rp-ch-conv', `Conversões por ${unit}`)}</div>
    <h3 class="crm-rp-h3">Tempo na etapa atual (em aberto, hoje)</h3>
    <p class="muted xs crm-rp-def">Desde a última entrada na etapa (registro do funil) ou, sem movimentação, desde o cadastro. "Estimado": a etapa foi trocada na edição, que não deixa registro; conta desde a última movimentação.</p>
    ${rpTable(['Etapa', 'Em aberto', 'Média de dias', 'Maior'], C.etapas.map(s => [esc(s.name), s.count, rpNum(s.media_dias), s.max_dias == null ? '–' : s.max_dias]), 'Nenhuma etapa aberta.')}
    ${C.parados.length ? `<h3 class="crm-rp-h3">Há mais tempo na mesma etapa${C.parados_total > C.parados.length ? ` <span class="muted">(${C.parados.length} de ${C.parados_total})</span>` : ''}</h3>
      <div class="list crm-rp-stuck">${C.parados.map(p => `<a class="item crm-rp-p" href="#interessado/${p.id}"><span class="grow"><b class="ellipsis">${esc(p.name)}</b><span class="muted xs ellipsis">${esc(p.stage || '')} · ${p.owner ? esc(p.owner) : 'sem responsável'}${p.exato ? '' : ' · estimado'}</span></span><span class="crm-rt-days"><b class="num">${p.dias}</b><span>dia${p.dias === 1 ? '' : 's'}</span></span></a>`).join('')}</div>` : ''}`);
  const retencao = rpSec('retencao', 'Retenção', `Os mesmos números de Retenção (CRM-07). Em risco: ativos há ${T.risk_days}+ dias sem presença confirmada (agora). Contatados: alunos com contato de retenção no período. Retornaram: desses, os que tiveram presença confirmada na chamada depois do contato. Taxa = retornaram ÷ contatados. Reativação, tarefa concluída e "quer voltar" não contam.`,
    `<div class="stats crm-rp-stats" style="--n:6">${rpStat('em_risco', 'Em risco agora', T.em_risco, '', T.em_risco ? ' warn' : '')}${rpStat('contatados', 'Contatados', T.contatados)}${rpStat('retornaram', 'Retornaram', T.retornaram)}
      ${rpStat('taxa', 'Taxa de recuperação', rpPct(T.taxa.pct), `${T.taxa.retornaram} de ${T.taxa.contatados}`)}${rpStat('ret_pend', 'Tarefas de alunos pendentes', T.pendentes)}${rpStat('ret_late', 'Tarefas de alunos atrasadas', T.atrasadas, '', T.atrasadas ? ' late' : '')}</div>
    <a class="link" href="#acompanhamento/retencao">Abrir Retenção</a>`);
  return `<p class="crm-rp-range" id="crm-rp-range"><b>Período:</b> ${range}. <span class="muted">Datas no horário da academia. Séries por ${unit}.</span></p>${funil}${origem}${perdas}${atividades}${conversao}${retencao}`;
}
function rpCharts() {
  const d = RP.data, lab = s => d.periodo.agrupamento === 'mes' ? `${MONTHS[pd(s.start).getMonth()]}` : sd(s.start), unit = d.periodo.agrupamento;
  const tipOf = (s, n, what) => `<b>${n} ${what}</b><br>${unit === 'dia' ? sd(s.start) : unit === 'semana' ? `semana de ${sd(s.start)}` : `${MONTHS[pd(s.start).getMonth()]} de ${s.start.slice(0, 4)}`}`;
  const draw = (id, serie, k, what, empty, color) => { const h = $('#' + id); if (h) Charts.bars(h, serie.map(s => ({ label: lab(s), value: s[k], tip: tipOf(s, s[k], what) })), { empty, color, label: what, fmt: v => Number.isInteger(v) ? String(v) : '' }); };
  draw('rp-ch-funil', d.funil.serie, 'cadastrados', 'cadastrados', 'Nenhum interessado cadastrado no período');
  draw('rp-ch-perdas', d.perdas.serie, 'perdidos', 'perdidos', 'Nenhuma perda no período', 'var(--warn)');
  draw('rp-ch-ativ', d.atividades.serie, 'contatos', 'registros', 'Nenhum registro no período');
  draw('rp-ch-conv', d.conversao.serie, 'convertidos', 'conversões', 'Nenhuma conversão no período', 'var(--good)');
}
// ---------- filtros e tela ----------
function rpToolbar() {
  const f = RP.f, stages = (CRM.stages || []);
  return `<div class="crm-toolbar crm-rp-tools">
    <div class="chips crm-rp-per" role="group" aria-label="Período">${RP_PER.map(([k, l]) => `<button class="chip${f.period === k ? ' on' : ''}" data-act="crm-rp-per" data-id="${k}" aria-pressed="${f.period === k}">${l}</button>`).join('')}</div>
    <div class="crm-rp-dates"${f.period === 'custom' ? '' : ' hidden'}><label class="field"><span>De</span><input class="input" type="date" id="crm-rp-from" value="${esc(f.from)}" max="${S.today}"></label>
      <label class="field"><span>Até</span><input class="input" type="date" id="crm-rp-to" value="${esc(f.to || S.today)}" max="${S.today}"></label></div>
    <div class="crm-filters">
      <select class="input" id="crm-rp-owner" aria-label="Responsável">${crmOpt('', 'Toda a equipe', f.owner)}${crmOpt('nenhum', 'Sem responsável', f.owner)}${S.staff.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativo)'), f.owner)).join('')}</select>
      <select class="input" id="crm-rp-stage" aria-label="Etapa">${crmOpt('', 'Todas as etapas', f.stage)}${stages.map(s => crmOpt(s.id, esc(s.name) + (s.active ? '' : ' (inativa)'), f.stage)).join('')}</select>
      <select class="input" id="crm-rp-status" aria-label="Situação">${crmOpt('', 'Todas as situações', f.status)}${Object.entries(CRM_ST).map(([k, l]) => crmOpt(k, l, f.status)).join('')}</select>
      <a class="btn ghost sm crm-rp-csv" id="crm-rp-export" href="/api/crm/reports.csv?${rpQuery()}" download="${rpFile()}">${I('download', 15)} Exportar CSV</a>
    </div>
    <p class="muted xs crm-rp-fnote">Responsável vale para os quadros de interessados, atividades (quem registrou) e tarefas (responsável). Etapa e situação valem para o funil, a origem e o tempo na etapa. A retenção não usa esses filtros.</p></div>`;
}
function rpBind() {
  for (const [id, k] of [['owner', 'owner'], ['stage', 'stage'], ['status', 'status']]) { const s = $('#crm-rp-' + id); s.onchange = () => { RP.f[k] = s.value; rpLoad(); }; }
  const fi = $('#crm-rp-from'), ti = $('#crm-rp-to'), err = () => $('#crm-rp-derr');
  const go = () => {
    RP.f.from = fi.value; RP.f.to = ti.value;
    const e = !fi.value ? 'Informe a data inicial.' : ti.value && fi.value > ti.value ? 'A data inicial deve ser antes da final.' : '';
    let box = err(); if (!box) { box = document.createElement('div'); box.className = 'err'; box.id = 'crm-rp-derr'; box.setAttribute('role', 'alert'); fi.closest('.crm-rp-dates').after(box); }
    box.textContent = e; if (!e) rpLoad();
  };
  fi.onchange = go; ti.onchange = go;
}
function crmRelatoriosView() {
  if (S.me.role !== 'admin') return { html: `${crmTop('acompanhamento')}${alunosTabs('acompanhamento')}<div class="tab-body">${crmAcSeg('relatorios')}<div class="card empty"><b>Relatórios do CRM</b>Só o administrador vê os relatórios.</div></div>` };
  if (lastRoute !== 'acompanhamento/relatorios') RP.stale = true;
  if (!CRM.stages) crmLoadStages().then(() => { if (route()[1] === 'relatorios' && !$('#sheet')) render(); });
  if (RP.stale && !RP.loading && (RP.f.period !== 'custom' || RP.f.from)) rpLoad();
  return {
    html: `${crmTop('acompanhamento')}${alunosTabs('acompanhamento')}<div class="tab-body">${crmAcSeg('relatorios')}${rpToolbar()}<div id="crm-rp-body" aria-busy="${RP.loading}">${rpBody()}</div></div>`,
    after: () => { rpBind(); if (RP.data && !RP.error) rpCharts(); }
  };
}
Object.assign(ACT, {
  'crm-rp-per': el => {
    RP.f.period = el.dataset.id;
    if (el.dataset.id === 'custom') { if (!RP.f.from) RP.f.from = crmAddDays(S.today, -29); if (!RP.f.to) RP.f.to = S.today; }
    RP.stale = true; render();
  },
  'crm-rp-retry': () => rpLoad()
});
