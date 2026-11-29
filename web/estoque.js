// =====================================================================
// EST-01: produtos e estoque. Telas em #estoque (visão geral), #estoque/produtos, #estoque/movimentacoes e #produto/<id>, e a
// aba Materiais na ficha do aluno. Entra pelos Ajustes (a navegação principal não ganha item). Toda regra é do servidor
// (/api/stock/*): permissão, saldo nunca negativo, idempotência (request_id gerado ao abrir o formulário) e correções.
// Sem preço, venda ou cobrança: só quantidade.
// =====================================================================
const STK_KIND = { saldo_inicial: 'Saldo inicial', compra: 'Compra ou reposição', devolucao: 'Devolução', ajuste_entrada: 'Ajuste (entrada)',
  entrega: 'Entrega a aluno', uso_interno: 'Uso interno', perda: 'Perda ou avaria', ajuste_saida: 'Ajuste (saída)', correcao: 'Correção' };
const STK_IN_K = ['compra', 'devolucao', 'ajuste_entrada'], STK_OUT_K = ['entrega', 'uso_interno', 'perda', 'ajuste_saida'];
const STK_ST = { zerado: ['Sem estoque', ' bad'], baixo: ['Estoque baixo', ' warn'], ok: ['', ''] };
const STK_TEMPLATES = {
  quimono: ['Quimono A0–A4', ['A0', 'A1', 'A2', 'A3', 'A4'].map(n => ({ name: n, size: n }))],
  camiseta: ['Camiseta PP–GG', ['PP', 'P', 'M', 'G', 'GG'].map(n => ({ name: n, size: n }))],
  faixa: ['Faixas adulto', ['Branca', 'Azul', 'Roxa', 'Marrom', 'Preta'].map(n => ({ name: n, color: n }))]
};
const STK = {
  ov: null, ovErr: '', prod: null, prodErr: '', pf: { q: '', category: '', status: 'ativos', stock: '' },
  mov: null, movErr: '', mf: { product: '', category: '', direction: '', kind: '', staff: '', from: '', to: '' }, movMore: false,
  cats: null, detail: null, detailErr: '', dhist: null, mat: null, qt: 0, seq: 0
};
const stkRid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const stkWhen = iso => { const d = new Date(iso); return d.toLocaleString('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }); };
const stkVarLabel = v => [v.name, v.size && v.size !== v.name ? v.size : '', v.color && v.color !== v.name ? v.color : ''].filter(Boolean).map(esc).join(' · ');
const stkTag = st => STK_ST[st] && STK_ST[st][0] ? `<span class="tag${STK_ST[st][1]}">${STK_ST[st][0]}</span>` : '';
async function stkCats(force = false) { if (!STK.cats || force) { try { STK.cats = (await api('GET', '/api/stock/categories')).items; } catch { STK.cats = STK.cats || []; } } return STK.cats; }
function stkOnNav() { STK.detail = null; STK.dhist = null; STK.mat = null; }

// ---------- peças ----------
const stkTop = () => `<div class="top"><div><h1>Produtos e estoque</h1><div class="sub">Materiais da academia: saldos, entradas, saídas e entregas aos alunos</div></div>
  <div class="row stk-top-acts"><button class="btn ghost sm" data-act="stk-move">${I('plus', 15)} Movimentar</button>${isAdmin() ? `<button class="btn sm" data-act="stk-prod-new">${I('plus', 15)} Novo produto</button>` : ''}</div></div>`;
const stkTabs = cur => `<div class="tabs" role="tablist" aria-label="Estoque">${[['', 'Visão geral'], ['produtos', 'Produtos'], ['movimentacoes', 'Movimentações']].map(([k, l]) => `<a href="#estoque${k ? '/' + k : ''}" class="${cur === k ? 'on' : ''}" role="tab" aria-selected="${cur === k}">${l}</a>`).join('')}</div>`;
const stkSkel = n => `<div class="crm-skel" aria-hidden="true">${'<div class="skeleton"></div>'.repeat(n)}</div>`;
const stkErr = (msg, act) => `<div class="card empty"><b>Não foi possível carregar</b>${esc(msg)}<div class="crm-empty-act"><button class="btn ghost sm" data-act="${act}">Tentar de novo</button></div></div>`;
function stkMovRow(m, ctx = '') {
  const sign = m.direction === 'entrada' ? '+' : '−';
  const who = m.student ? `<a href="#aluno/${m.student.id}">${esc(m.student.name)}</a>` : '';
  return `<div class="item stk-mov${m.corrected_by ? ' corrected' : ''}" data-id="${m.id}">
    <span class="stk-q ${m.direction}" aria-label="${m.direction === 'entrada' ? 'Entrada' : 'Saída'} de ${m.quantity}">${sign}${m.quantity}</span>
    <div class="stk-mov-b"><div class="stk-mov-h"><b>${STK_KIND[m.kind] || esc(m.kind)}</b>${ctx === 'product' ? '' : `<a class="stk-mov-p" href="#produto/${m.product.id}">${esc(m.product.name)}</a>`}<span class="muted">${stkVarLabel(m.variant)}</span></div>
      <div class="muted xs stk-mov-m">${stkWhen(m.occurred_at)} · ${m.staff ? esc(m.staff.name) : 'pessoa removida'} · saldo ${m.qty_before} → ${m.qty_after}${who && ctx !== 'student' ? ` · para ${who}` : ''}</div>
      ${m.note ? `<p class="stk-note">${esc(m.note)}</p>` : ''}
      ${m.corrected_by ? '<span class="tag warn">Corrigida</span>' : ''}${m.corrects ? `<span class="muted xs">corrige ${STK_KIND[m.corrects.kind] ? STK_KIND[m.corrects.kind].toLowerCase() : 'movimentação'}</span>` : ''}</div>
    ${m.can_correct ? `<button class="btn ghost sm" data-act="stk-correct" data-id="${m.id}">${I('undo', 14)} Corrigir</button>` : ''}</div>`;
}

// ---------- visão geral ----------
async function stkLoadOv() {
  try { STK.ov = await api('GET', '/api/stock/overview'); STK.ovErr = ''; } catch (e) { if (e.status !== 401) STK.ovErr = e.message; }
  const b = $('#stk-ov'); if (b) { b.innerHTML = stkOvHtml(); b.setAttribute('aria-busy', 'false'); }
}
function stkOvHtml() {
  if (STK.ovErr && !STK.ov) return stkErr(STK.ovErr, 'stk-ov-retry');
  if (!STK.ov) return stkSkel(3);
  const d = STK.ov, k = d.kpis;
  const stat = (key, l, v, sub = '', cls = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="stat stk-k${cls}" data-k="${key}"><div class="stat-label">${l}</div><div class="stat-value">${v}</div>${sub ? `<div class="delta">${sub}</div>` : ''}</${href ? 'a' : 'div'}>`;
  if (!k.produtos && !d.recentes.length) return `<div class="card empty stk-empty"><b>Nenhum produto cadastrado</b>${isAdmin() ? 'Cadastre quimonos, faixas, camisetas e outros materiais com as variações (tamanhos, cores) e o saldo de cada uma.<div class="crm-empty-act"><button class="btn sm" data-act="stk-prod-new">' + I('plus', 15) + ' Novo produto</button></div>' : 'O administrador cadastra os produtos e as variações.'}</div>`;
  return `<div class="stats stk-stats">${stat('produtos', 'Produtos ativos', k.produtos, `${k.variacoes} variaç${k.variacoes === 1 ? 'ão' : 'ões'}`, '', '#estoque/produtos')}
      <a href="#estoque/produtos" data-act="stk-filter-go" data-v="baixo" class="stat stk-k${k.baixo ? ' warn' : ''}" data-k="baixo"><div class="stat-label">Estoque baixo</div><div class="stat-value">${k.baixo}</div><div class="delta">no mínimo ou abaixo</div></a>
      <a href="#estoque/produtos" data-act="stk-filter-go" data-v="zerado" class="stat stk-k${k.zerado ? ' bad' : ''}" data-k="zerado"><div class="stat-label">Sem estoque</div><div class="stat-value">${k.zerado}</div><div class="delta">variações zeradas</div></a>
      ${stat('fluxo', 'Últimos 30 dias', `<span class="stk-in">+${k.entradas.unidades}</span> <span class="stk-out">−${k.saidas.unidades}</span>`, `${k.entradas.movimentos} entrada${k.entradas.movimentos === 1 ? '' : 's'}, ${k.saidas.movimentos} saída${k.saidas.movimentos === 1 ? '' : 's'}`)}</div>
    <div class="stk-grid"><section><div class="section-title"><h2>Precisa de reposição</h2><a class="link" href="#estoque/produtos" data-act="stk-alert-list">Ver produtos</a></div>
      ${d.alerta.length ? `<div class="list stk-alert">${d.alerta.map(v => `<div class="stk-av-wrap ${v.status === 'zerado' ? 'is-zero' : 'is-low'}"><a class="item stk-av" href="#produto/${v.product_id}"><span class="grow"><b class="ellipsis">${esc(v.product_name)}</b><span class="muted xs">${stkVarLabel(v)}${v.min_qty ? ` · mínimo ${v.min_qty}` : ''}</span></span>
        <span class="stk-qty${v.status === 'zerado' ? ' bad' : ' warn'}"><b class="num">${v.qty}</b><span>${v.status === 'zerado' ? 'zerado' : 'baixo'}</span></span></a>
        <div class="stk-quick-acts"><button type="button" class="tk-btn secondary sm stk-qbtn-in" data-act="stk-quick-in" data-product="${v.product_id}" data-variant="${v.id}" aria-label="Entrada rápida de ${esc(v.product_name)}">+ Entrada</button>${v.qty > 0 ? `<button type="button" class="tk-btn ghost sm stk-qbtn-out" data-act="stk-quick-out" data-product="${v.product_id}" data-variant="${v.id}" aria-label="Saída rápida de ${esc(v.product_name)}">− Saída</button>` : ''}</div></div>`).join('')}</div>` : '<div class="card empty tight">Nenhuma variação abaixo do mínimo ou zerada.</div>'}</section>
    <section><div class="section-title"><h2>Últimas movimentações</h2><a class="link" href="#estoque/movimentacoes">Histórico</a></div>
      ${d.recentes.length ? `<div class="list stk-movs">${d.recentes.map(m => stkMovRow(m)).join('')}</div>` : '<div class="card empty tight">Nenhuma movimentação ainda.</div>'}</section></div>`;
}

// ---------- produtos ----------
async function stkLoadProd() {
  const seq = ++STK.seq, f = STK.pf, p = new URLSearchParams({ status: f.status });
  if (f.q.trim()) p.set('q', f.q.trim()); if (f.category) p.set('category', f.category); if (f.stock) p.set('stock', f.stock);
  const b = $('#stk-prod'); if (b) b.setAttribute('aria-busy', 'true');
  try { const r = await api('GET', '/api/stock/products?' + p); if (seq !== STK.seq) return; STK.prod = r.items; STK.prodErr = ''; } catch (e) { if (seq !== STK.seq) return; if (e.status !== 401) STK.prodErr = e.message; }
  const b2 = $('#stk-prod'); if (b2) { b2.innerHTML = stkProdHtml(); b2.setAttribute('aria-busy', 'false'); }
}
function stkProdChips() {
  const cur = STK.pf.stock || '';
  const items = [
    ['', 'Todos'],
    ['alerta', 'Abaixo do mínimo'],
    ['baixo', 'Estoque baixo'],
    ['zerado', 'Zerados']
  ];
  return `<div class="chips stk-quick-chips" id="stk-quick-chips" role="group" aria-label="Filtro rápido de estoque">${items.map(([v, lbl]) => `<button type="button" class="chip${cur === v ? ' on' : ''}" data-act="stk-chip" data-v="${v}" aria-pressed="${cur === v}">${lbl}</button>`).join('')}</div>`;
}
function stkProdHtml() {
  if (STK.prodErr && !STK.prod) return stkErr(STK.prodErr, 'stk-prod-retry');
  if (!STK.prod) return stkSkel(4);
  const f = STK.pf, filtered = f.q.trim() || f.category || f.stock || f.status !== 'ativos';
  if (!STK.prod.length) return `<div class="card empty stk-empty"><b>${filtered ? 'Nenhum produto encontrado' : 'Nenhum produto cadastrado'}</b>${filtered ? 'Mude a busca ou os filtros.' : isAdmin() ? 'Use Novo produto para cadastrar o primeiro.' : 'O administrador cadastra os produtos.'}</div>`;
  return `<div class="list stk-plist" id="stk-plist">${STK.prod.map(p => `<div class="stk-p-wrap${p.zero ? ' is-zero' : p.low ? ' is-low' : ''}"><a class="item stk-p" href="#produto/${p.id}"><span class="grow"><b class="ellipsis">${esc(p.name)}</b>
      <span class="muted xs">${p.category ? esc(p.category.name) : 'Sem categoria'} · ${p.variants} variaç${p.variants === 1 ? 'ão' : 'ões'}</span></span>
      <span class="stk-p-tags">${p.active ? '' : '<span class="tag">Inativo</span>'}${p.zero ? `<span class="tag bad">${p.zero} sem estoque</span>` : ''}${p.low ? `<span class="tag warn">${p.low} baixo</span>` : ''}</span>
      <span class="stk-qty${p.zero ? ' bad' : p.low ? ' warn' : ''}"><b class="num">${p.total_qty}</b><span>unidades</span></span></a>
      ${p.active ? `<div class="stk-quick-acts"><button type="button" class="tk-btn secondary sm stk-qbtn-in" data-act="stk-quick-in" data-product="${p.id}" aria-label="Registrar entrada de ${esc(p.name)}">+ Entrada</button>${p.total_qty > 0 ? `<button type="button" class="tk-btn ghost sm stk-qbtn-out" data-act="stk-quick-out" data-product="${p.id}" aria-label="Registrar saída de ${esc(p.name)}">− Saída</button>` : ''}</div>` : ''}</div>`).join('')}</div>`;
}
function stkProdTools() {
  const f = STK.pf, cats = STK.cats || [];
  return `<div class="crm-toolbar stk-tools">${stkProdChips()}<label class="search">${I('search', 15)}<input class="input" id="stk-q" maxlength="80" placeholder="Produto, variação ou código" value="${esc(f.q)}" aria-label="Buscar produto" autocomplete="off" enterkeyhint="search"></label>
    <div class="crm-filters"><select class="input" id="stk-f-cat" aria-label="Categoria">${crmOpt('', 'Todas as categorias', f.category)}${crmOpt('nenhuma', 'Sem categoria', f.category)}${cats.map(c => crmOpt(c.id, esc(c.name), f.category)).join('')}</select>
      <select class="input" id="stk-f-stock" aria-label="Estoque">${crmOpt('', 'Qualquer saldo', f.stock)}${crmOpt('alerta', 'Baixo ou zerado', f.stock)}${crmOpt('baixo', 'Estoque baixo', f.stock)}${crmOpt('zerado', 'Sem estoque', f.stock)}</select>
      <select class="input" id="stk-f-st" aria-label="Situação">${crmOpt('ativos', 'Ativos', f.status)}${crmOpt('inativos', 'Inativos', f.status)}${crmOpt('todos', 'Ativos e inativos', f.status)}</select>
      ${isAdmin() ? `<button class="btn ghost sm" data-act="stk-cats">${I('list', 15)} Categorias</button>` : ''}</div></div>`;
}
function stkSyncChips() {
  const box = $('#stk-quick-chips');
  if (!box) return;
  $$('[data-act=stk-chip]', box).forEach(b => {
    const on = (b.dataset.v || '') === (STK.pf.stock || '');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  });
}
function stkProdBind() {
  const q = $('#stk-q'); q.oninput = () => { STK.pf.q = q.value; clearTimeout(STK.qt); STK.qt = setTimeout(stkLoadProd, 300); };
  for (const [id, k] of [['cat', 'category'], ['stock', 'stock'], ['st', 'status']]) {
    const s = $('#stk-f-' + id);
    s.onchange = () => { STK.pf[k] = s.value; if (k === 'stock') stkSyncChips(); stkLoadProd(); };
  }
}

// ---------- movimentações ----------
function stkMovQuery(offset = 0) {
  const p = new URLSearchParams({ limit: '30' }); for (const [k, v] of Object.entries(STK.mf)) if (v) p.set(k, v); if (offset) p.set('offset', offset); return p;
}
async function stkLoadMov(more = false) {
  const seq = more ? STK.seq : ++STK.seq, b = $('#stk-movs');
  if (more) { STK.movMore = true; } else if (b) b.setAttribute('aria-busy', 'true');
  try {
    const r = await api('GET', '/api/stock/movements?' + stkMovQuery(more ? STK.mov.next : 0)); if (seq !== STK.seq) return;
    STK.mov = { items: more ? [...STK.mov.items, ...r.items] : r.items, next: r.next_offset }; STK.movErr = '';
  } catch (e) { if (seq !== STK.seq) return; if (e.status !== 401) STK.movErr = e.message; }
  STK.movMore = false;
  const b2 = $('#stk-movs'); if (b2) { b2.innerHTML = stkMovHtml(); b2.setAttribute('aria-busy', 'false'); }
}
function stkMovHtml() {
  if (STK.movErr && !STK.mov) return stkErr(STK.movErr, 'stk-mov-retry');
  if (!STK.mov) return stkSkel(4);
  if (!STK.mov.items.length) return `<div class="card empty stk-empty"><b>Nenhuma movimentação</b>${Object.values(STK.mf).some(Boolean) ? 'Mude os filtros.' : 'Entradas, saídas e entregas aparecem aqui.'}</div>`;
  return `<div class="list stk-movs-l">${STK.mov.items.map(m => stkMovRow(m)).join('')}</div>${STK.mov.next != null ? `<div class="crm-more"><button class="btn ghost${STK.movMore ? ' loading' : ''}" data-act="stk-mov-more">Carregar mais</button></div>` : ''}`;
}
function stkMovTools() {
  const f = STK.mf, prods = STK.prodAll || [], cats = STK.cats || [];
  return `<div class="crm-toolbar stk-tools"><div class="crm-filters stk-mfilters">
    <select class="input" id="stk-m-product" aria-label="Produto">${crmOpt('', 'Todos os produtos', f.product)}${prods.map(p => crmOpt(p.id, esc(p.name), f.product)).join('')}</select>
    <select class="input" id="stk-m-category" aria-label="Categoria">${crmOpt('', 'Todas as categorias', f.category)}${cats.map(c => crmOpt(c.id, esc(c.name), f.category)).join('')}</select>
    <select class="input" id="stk-m-direction" aria-label="Tipo">${crmOpt('', 'Entradas e saídas', f.direction)}${crmOpt('entrada', 'Entradas', f.direction)}${crmOpt('saida', 'Saídas', f.direction)}</select>
    <select class="input" id="stk-m-kind" aria-label="Motivo">${crmOpt('', 'Qualquer motivo', f.kind)}${Object.entries(STK_KIND).map(([k, l]) => crmOpt(k, l, f.kind)).join('')}</select>
    <select class="input" id="stk-m-staff" aria-label="Responsável">${crmOpt('', 'Toda a equipe', f.staff)}${S.staff.map(s => crmOpt(s.id, esc(s.name), f.staff)).join('')}</select>
    <label class="field stk-date"><span>De</span><input class="input" type="date" id="stk-m-from" value="${esc(f.from)}" max="${S.today}"></label>
    <label class="field stk-date"><span>Até</span><input class="input" type="date" id="stk-m-to" value="${esc(f.to)}" max="${S.today}"></label></div></div>`;
}
function stkMovBind() { for (const k of Object.keys(STK.mf)) { const s = $('#stk-m-' + k); if (s) s.onchange = () => { STK.mf[k] = s.value; stkLoadMov(); }; } }

VIEWS.estoque = sub => {
  const tab = sub === 'produtos' || sub === 'movimentacoes' ? sub : '';
  stkCats();
  let body;
  if (tab === 'produtos') {
    if (lastRoute !== 'estoque/produtos') { STK.prod = null; stkLoadProd(); }
    body = `${stkProdTools()}<div id="stk-prod" aria-busy="${!STK.prod}">${stkProdHtml()}</div>`;
  } else if (tab === 'movimentacoes') {
    if (lastRoute !== 'estoque/movimentacoes') { STK.mov = null; stkLoadMov(); if (!STK.prodAll) api('GET', '/api/stock/products?status=todos').then(r => { STK.prodAll = r.items; if (route()[1] === 'movimentacoes' && !$('#sheet')) render(); }).catch(() => {}); }
    body = `${stkMovTools()}<div id="stk-movs" aria-busy="${!STK.mov}">${stkMovHtml()}</div>`;
  } else {
    if (lastRoute !== 'estoque/') { STK.ov = null; stkLoadOv(); }
    body = `<div id="stk-ov" aria-busy="${!STK.ov}">${stkOvHtml()}</div>`;
  }
  return { html: `${stkTop()}${stkTabs(tab)}<div class="tab-body">${body}</div>`, after: tab === 'produtos' ? stkProdBind : tab === 'movimentacoes' ? stkMovBind : null };
};

// ---------- produto ----------
async function stkLoadDetail(id) {
  STK.detailErr = '';
  try { const [d, h] = await Promise.all([api('GET', `/api/stock/products/${id}`), api('GET', `/api/stock/movements?product=${id}&limit=50`)]); STK.detail = d; STK.dhist = h; }
  catch (e) { if (e.status !== 401) STK.detailErr = e.message; }
  if (route()[0] === 'produto' && route()[1] === id && !$('#sheet')) render();
}
VIEWS.produto = id => {
  if (STK.detailErr && (!STK.detail || STK.detail.product.id !== id)) return { html: `<a class="back" href="#estoque/produtos">${I('left', 16)} Produtos</a>${stkErr(STK.detailErr, 'stk-detail-retry')}` };
  if (!STK.detail || STK.detail.product.id !== id) { if (!STK.loadingId || STK.loadingId !== id) { STK.loadingId = id; stkLoadDetail(id).finally(() => { STK.loadingId = null; }); } return { html: `<div class="skeleton" style="height:120px;margin-top:20px"></div>${stkSkel(3)}` }; }
  const { product: p, variants } = STK.detail, adm = isAdmin(), h = STK.dhist || { items: [] };
  const total = variants.filter(v => v.active).reduce((t, v) => t + v.qty, 0);
  return { html: `<a class="back" href="#estoque/produtos">${I('left', 16)} Produtos</a>
    <div class="top stk-ptop"><div><h1>${esc(p.name)}</h1><div class="sub">${p.category ? esc(p.category.name) : 'Sem categoria'}${p.active ? '' : ' · <span class="tag">Inativo</span>'} · ${total} unidade${total === 1 ? '' : 's'} em estoque</div></div>
      <div class="row stk-top-acts">${adm ? `<button class="btn ghost sm" data-act="stk-prod-edit">${I('edit', 15)} Editar</button><button class="btn ghost sm" data-act="stk-var-new">${I('plus', 15)} Variação</button>` : ''}${p.active ? `<button class="btn sm" data-act="stk-move" data-product="${p.id}">${I('plus', 15)} Movimentar</button>` : ''}</div></div>
    ${p.description ? `<p class="stk-desc">${esc(p.description)}</p>` : ''}
    <p class="muted xs">Cadastrado em ${stkWhen(p.created_at)}${p.created_by ? ` por ${esc(p.created_by)}` : ''} · atualizado em ${stkWhen(p.updated_at)}</p>
    <div class="section-title"><h2>Variações e saldo</h2><span class="muted xs">baixo = no mínimo ou abaixo</span></div>
    <div class="stk-vars">${variants.map(v => `<div class="card stk-var${v.active ? (v.status === 'zerado' ? ' is-zero' : v.status === 'baixo' ? ' is-low' : '') : ' off'}" data-id="${v.id}"><div class="stk-var-h"><b>${esc(v.name)}</b>${v.active ? stkTag(v.status) : '<span class="tag">Inativa</span>'}</div>
        <div class="stk-var-q"><b class="num">${v.qty}</b><span>${v.min_qty ? `mínimo ${v.min_qty}` : 'sem mínimo'}</span></div>
        <div class="muted xs stk-var-d">${[v.size ? 'Tamanho ' + esc(v.size) : '', v.color ? 'Cor ' + esc(v.color) : '', v.sku ? 'Código ' + esc(v.sku) : ''].filter(Boolean).map(x => '<span>' + x + '</span>').join(' · ') || '&nbsp;'}</div>
        <div class="stk-var-a">${v.active && p.active ? `<button class="btn ghost sm" data-act="stk-move" data-product="${p.id}" data-variant="${v.id}">Movimentar</button><button class="tk-btn secondary sm stk-qbtn-in" data-act="stk-quick-in" data-product="${p.id}" data-variant="${v.id}" aria-label="Entrada de ${esc(v.name)}">+ Entrada</button>${v.qty > 0 ? `<button class="tk-btn ghost sm stk-qbtn-out" data-act="stk-quick-out" data-product="${p.id}" data-variant="${v.id}" aria-label="Saída de ${esc(v.name)}">− Saída</button>` : ''}` : ''}${adm ? `<button class="btn ghost sm" data-act="stk-var-edit" data-id="${v.id}">Editar</button>` : ''}</div></div>`).join('')}</div>
    <div class="section-title"><h2>Histórico</h2><span class="muted xs">nada é apagado; erros se corrigem com uma correção</span></div>
    ${h.items.length ? `<div class="list stk-movs-l">${h.items.map(m => stkMovRow(m, 'product')).join('')}</div>${h.next_offset != null ? `<a class="link" href="#estoque/movimentacoes" data-act="stk-hist-all" data-id="${p.id}">Ver todo o histórico</a>` : ''}` : '<div class="card empty tight">Nenhuma movimentação ainda.</div>'}` };
};

// ---------- ficha do aluno: materiais recebidos ----------
async function stkLoadMat(sid) {
  const o = STK.mat = { sid, items: null, error: '' };
  try { o.items = (await api('GET', `/api/students/${sid}/materials`)).items; } catch (e) { if (STK.mat !== o) return; if (e.status !== 401) o.error = e.message; }
  if (STK.mat !== o) return;
  const el = $('#stk-mat'); if (el) { el.innerHTML = stkMatHtml(); el.setAttribute('aria-busy', 'false'); }
}
function stkMatHtml() {
  const o = STK.mat; if (!o) return '';
  if (o.error) return `<p class="muted small">${esc(o.error)} <button class="link" data-act="stk-mat-retry">Tentar de novo</button></p>`;
  if (!o.items) return stkSkel(2);
  if (!o.items.length) return '<div class="card empty tight stk-mat-empty">Nenhum material entregue a este aluno.</div>';
  return `<div class="list stk-movs-l">${o.items.map(m => stkMovRow(m, 'student')).join('')}</div>`;
}
function stkStudentSection(s) {
  if (!STK.mat || STK.mat.sid !== s.id) stkLoadMat(s.id);
  // No celular a fileira de abas rola de lado: a aba Materiais fica à vista quando escolhida.
  requestAnimationFrame(() => { const t = document.querySelector('.tabs [data-id=materiais].on'); if (t) { const box = t.parentElement; box.scrollLeft = Math.max(0, t.offsetLeft - box.offsetLeft - 16); } });
  return `<section class="stk-mat-sec" aria-label="Materiais recebidos"><div class="section-title"><h2>Materiais recebidos</h2><button class="btn ghost sm" data-act="stk-deliver" data-id="${s.id}">${I('plus', 15)} Entregar material</button></div>
    <p class="muted xs crm-tk-note">Quimonos, faixas e outros materiais entregues pela academia. Não é presença, cobrança nem pagamento.</p>
    <div id="stk-mat" aria-busy="${!STK.mat.items}">${stkMatHtml()}</div></section>`;
}

// ---------- folha: movimentar (entrada, saída, entrega, ajuste) ----------
async function stkMoveSheet({ product = '', variant = '', student = '', kind = '' } = {}, btn = null) {
  if (btn) btn.classList.add('loading');
  let prods;
  try { prods = (await api('GET', '/api/stock/products')).items; } catch (e) { if (btn) btn.classList.remove('loading'); if (e.status !== 401) toast(e.message, 'error'); return; }
  if (btn) btn.classList.remove('loading');
  const adm = isAdmin(), rid = stkRid(), stu = student ? stuById(student) : null;
  const kinds = d => (d === 'entrada' ? STK_IN_K : STK_OUT_K).filter(k => adm || !k.startsWith('ajuste'));
  let dir = kind ? (STK_IN_K.includes(kind) ? 'entrada' : 'saida') : student ? 'saida' : 'entrada';
  const actives = S.students.filter(x => x.status === 'ativo' || x.id === student).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (!prods.length) { sheet(`${sheetHead('Movimentar estoque')}<div class="card empty tight">Nenhum produto ativo. ${adm ? 'Cadastre um produto primeiro.' : 'O administrador cadastra os produtos.'}</div>`); return; }
  const w = sheet(`${sheetHead(student ? 'Entregar material' : 'Movimentar estoque')}${stu ? `<p class="muted small crm-conv-sub">Para ${esc(stu.name)}</p>` : ''}
    <form id="stk-mv" class="stk-form" novalidate>
      ${student ? '' : `<div class="seg stk-dir" role="group" aria-label="Tipo">${['entrada', 'saida'].map(d => `<button type="button" data-dir="${d}" class="${dir === d ? 'on' : ''}" aria-pressed="${dir === d}">${d === 'entrada' ? 'Entrada' : 'Saída'}</button>`).join('')}</div>`}
      <label class="field"><span>Produto</span><select class="input" name="product">${prods.map(p => crmOpt(p.id, esc(p.name), product || prods[0].id)).join('')}</select></label>
      <label class="field"><span>Variação</span><select class="input" name="variant"></select></label>
      <p class="stk-saldo muted small" data-saldo></p>
      <div class="field" data-kinds${student ? ' hidden' : ''}><span>Motivo</span><div class="crm-kinds stk-kinds" role="radiogroup" aria-label="Motivo"></div></div>
      <label class="field" data-stu hidden><span>Aluno *</span><select class="input" name="student_id">${crmOpt('', 'Escolha o aluno', student)}${actives.map(x => crmOpt(x.id, esc(x.name), student)).join('')}</select></label>
      <label class="field"><span>Quantidade *</span><input class="input" type="number" name="quantity" min="1" max="100000" step="1" inputmode="numeric" value="1"></label>
      <label class="field"><span data-note-l>Observação</span><textarea class="input" name="note" rows="2" maxlength="500"></textarea></label>
      <p class="muted xs crm-hint" data-hint></p>
      <div class="err" id="stk-mv-err" role="alert"></div>
      <button class="btn full" type="submit">Registrar</button></form>`);
  const f = $('#stk-mv', w), err = $('#stk-mv-err', w), selP = f.elements.namedItem('product'), selV = f.elements.namedItem('variant');
  let detail = null;
  const cur = () => detail && detail.variants.find(v => v.id === selV.value);
  const paintKinds = () => {
    const box = $('.stk-kinds', w), keep = (f.querySelector('[name=kind]:checked') || {}).value;
    const ks = kinds(dir), pick = ks.includes(keep) ? keep : ks.includes(kind) ? kind : student ? 'entrega' : ks[0];
    box.innerHTML = ks.map(k => `<label class="crm-kind"><input type="radio" name="kind" value="${k}"${k === pick ? ' checked' : ''}><span>${STK_KIND[k]}</span></label>`).join('');
    sync();
  };
  const sync = () => {
    const k = (f.querySelector('[name=kind]:checked') || {}).value, v = cur(), adj = k && k.startsWith('ajuste');
    $('[data-stu]', w).hidden = k !== 'entrega' || !!student;
    $('[data-note-l]', w).textContent = adj ? 'Justificativa *' : 'Observação';
    $('[data-saldo]', w).innerHTML = v ? `Saldo atual: <b class="num">${v.qty}</b>${v.min_qty ? ` · mínimo ${v.min_qty}` : ''}` : '';
    $('[data-hint]', w).textContent = k === 'entrega' ? 'Dá baixa no estoque e fica na ficha do aluno. Não cria presença, cobrança nem pagamento.' : adj ? 'Ajuste guarda o saldo anterior e o posterior. Use para acertar a contagem física.' : '';
  };
  const loadVariants = async () => {
    selV.innerHTML = '<option value="">Carregando…</option>'; selV.disabled = true;
    try { detail = await api('GET', `/api/stock/products/${selP.value}`); } catch (e) { err.textContent = e.message; return; }
    const vs = detail.variants.filter(v => v.active);
    selV.innerHTML = vs.map(v => crmOpt(v.id, `${stkVarLabel(v)} (${v.qty})`, variant || vs[0] && vs[0].id)).join('') || '<option value="">Nenhuma variação ativa</option>';
    selV.disabled = !vs.length; variant = ''; sync();
  };
  $$('.stk-dir [data-dir]', w).forEach(b => { b.onclick = () => { dir = b.dataset.dir; $$('.stk-dir [data-dir]', w).forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); paintKinds(); }; });
  selP.onchange = loadVariants; selV.onchange = sync;
  f.addEventListener('change', e => { err.textContent = ''; if (e.target.name === 'kind') sync(); });
  f.addEventListener('input', () => { err.textContent = ''; });
  paintKinds(); await loadVariants();
  f.onsubmit = async e => {
    e.preventDefault();
    const k = (f.querySelector('[name=kind]:checked') || {}).value, v = cur(), q = f.elements.namedItem('quantity').value.trim(), note = f.elements.namedItem('note').value.trim();
    const sid = student || f.elements.namedItem('student_id').value;
    if (!v) { err.textContent = 'Escolha a variação.'; return; }
    if (!/^\d+$/.test(q) || +q < 1) { err.textContent = 'Informe uma quantidade inteira maior que zero.'; f.elements.namedItem('quantity').focus(); return; }
    if (dir === 'saida' && +q > v.qty) { err.textContent = `Saldo insuficiente: há ${v.qty}. O saldo não pode ficar negativo.`; return; }
    if (k === 'entrega' && !sid) { err.textContent = 'Escolha o aluno.'; return; }
    if (k.startsWith('ajuste') && !note) { err.textContent = 'Ajuste precisa de justificativa.'; f.elements.namedItem('note').focus(); return; }
    const b = { request_id: rid, variant_id: v.id, kind: k, quantity: +q, note, ...(k === 'entrega' ? { student_id: sid } : {}), ...(k.startsWith('ajuste') ? { expected_qty: v.qty } : {}) };
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading'); sub.disabled = true;
    try {
      const r = await api('POST', '/api/stock/movements', b);
      closeSheet(); toast(`${STK_KIND[k]} registrada: saldo ${r.movement.qty_before} → ${r.movement.qty_after}.`, 'success'); stkChanged();
    } catch (e2) { if (e2.status !== 401) { err.textContent = e2.message; if (e2.status === 409) loadVariants(); } }
    finally { sub.classList.remove('loading'); sub.disabled = false; }
  };
}
// Depois de qualquer gravação: o que está na tela volta do servidor.
function stkChanged() {
  const [r, id] = route();
  if (r === 'produto') { STK.detail = null; STK.loadingId = null; render(); }
  else if (r === 'estoque') { lastRoute = ''; render(); }
  else if (r === 'aluno' && STK.mat) { stkLoadMat(STK.mat.sid); }
  STK.ov = null;
}

// ---------- folhas do catálogo (administrador) ----------
const stkVarRow = (v = {}) => `<div class="stk-vrow"><input class="input" name="v_name" maxlength="60" placeholder="Identificação *" value="${esc(v.name || '')}" aria-label="Identificação">
  <input class="input" name="v_size" maxlength="20" placeholder="Tamanho" value="${esc(v.size || '')}" aria-label="Tamanho"><input class="input" name="v_color" maxlength="30" placeholder="Cor" value="${esc(v.color || '')}" aria-label="Cor">
  <input class="input" name="v_sku" maxlength="40" placeholder="Código" aria-label="Código (SKU)"><input class="input" name="v_min" type="number" min="0" inputmode="numeric" placeholder="Mín." aria-label="Estoque mínimo">
  <input class="input" name="v_qty" type="number" min="0" inputmode="numeric" placeholder="Saldo" aria-label="Saldo inicial"><button type="button" class="icon-btn" data-vrm aria-label="Remover variação">${I('x', 15)}</button></div>`;
async function stkProdSheet(p) {
  const cats = (await stkCats(true)).filter(c => c.active || (p && p.category && p.category.id === c.id)), n = !p;
  const w = sheet(`${sheetHead(n ? 'Novo produto' : 'Editar produto')}<form id="stk-pf" class="stk-form" novalidate>
    <label class="field"><span>Nome *</span><input class="input" name="name" maxlength="80" value="${esc(p ? p.name : '')}" ${n ? 'autofocus' : ''}></label>
    <label class="field"><span>Categoria</span><select class="input" name="category_id">${crmOpt('', 'Sem categoria', p && p.category ? p.category.id : '')}${cats.map(c => crmOpt(c.id, esc(c.name), p && p.category ? p.category.id : '')).join('')}</select></label>
    <label class="field"><span>Descrição</span><textarea class="input" name="description" rows="2" maxlength="1000">${esc(p ? p.description || '' : '')}</textarea></label>
    ${n ? `<div class="field"><span>Variações</span><p class="muted xs" style="margin:0 0 8px">Cada variação tem o próprio saldo. Só a identificação é obrigatória. Sem variação, o produto ganha uma única.</p>
      <div class="row stk-tpl">${Object.entries(STK_TEMPLATES).map(([k, [l]]) => `<button type="button" class="chip" data-tpl="${k}">${l}</button>`).join('')}</div>
      <div class="stk-vhead muted xs" aria-hidden="true"><span>Identificação</span><span>Tamanho</span><span>Cor</span><span>Código</span><span>Mínimo</span><span>Saldo inicial</span><span></span></div>
      <div id="stk-vrows">${stkVarRow()}</div><button type="button" class="btn ghost sm" data-vadd>${I('plus', 15)} Mais uma variação</button></div>`
      : `<label class="field full row stk-check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> <span style="margin:0">Produto ativo</span></label>`}
    <div class="err" id="stk-pf-err" role="alert"></div><button class="btn full" type="submit">${n ? 'Cadastrar' : 'Salvar'}</button></form>`);
  const f = $('#stk-pf', w), err = $('#stk-pf-err', w), rows = $('#stk-vrows', w);
  if (rows) {
    w.addEventListener('click', e => {
      const t = e.target.closest('[data-vrm],[data-vadd],[data-tpl]'); if (!t) return;
      if (t.matches('[data-vrm]')) { t.closest('.stk-vrow').remove(); if (!rows.children.length) rows.insertAdjacentHTML('beforeend', stkVarRow()); }
      else if (t.matches('[data-vadd]')) rows.insertAdjacentHTML('beforeend', stkVarRow());
      else rows.innerHTML = STK_TEMPLATES[t.dataset.tpl][1].map(stkVarRow).join('');
    });
  }
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const b = { name: f.elements.namedItem('name').value.trim(), category_id: f.elements.namedItem('category_id').value || null, description: f.elements.namedItem('description').value.trim() };
    if (b.name.length < 2) { err.textContent = 'Informe o nome do produto.'; f.elements.namedItem('name').focus(); return; }
    if (n) {
      b.variants = $$('.stk-vrow', w).map(r => { const g = k => r.querySelector(`[name=${k}]`).value.trim(); return { name: g('v_name'), size: g('v_size'), color: g('v_color'), sku: g('v_sku'), min_qty: g('v_min') || 0, initial_qty: g('v_qty') || 0 }; })
        .filter(v => v.name || v.size || v.color || v.sku || +v.initial_qty);
      if (b.variants.some(v => !v.name)) { err.textContent = 'Toda variação precisa de identificação (ex.: A2, M, Azul).'; return; }
    } else b.active = f.elements.namedItem('active').checked;
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading'); sub.disabled = true;
    try {
      const r = n ? await api('POST', '/api/stock/products', b) : await api('PUT', `/api/stock/products/${p.id}`, b);
      closeSheet(); toast(n ? 'Produto cadastrado.' : 'Produto atualizado.', 'success');
      if (n) location.hash = 'produto/' + r.product_id; else stkChanged();
    } catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
    finally { sub.classList.remove('loading'); sub.disabled = false; }
  };
}
function stkVarSheet(pid, v) {
  const n = !v;
  const w = sheet(`${sheetHead(n ? 'Nova variação' : 'Editar variação')}<form id="stk-vf" class="stk-form" novalidate>
    <label class="field"><span>Identificação *</span><input class="input" name="name" maxlength="60" value="${esc(v ? v.name : '')}" placeholder="Ex.: A2, M, Azul"></label>
    <div class="crm-conv-row"><label class="field"><span>Tamanho</span><input class="input" name="size" maxlength="20" value="${esc(v ? v.size || '' : '')}"></label><label class="field"><span>Cor</span><input class="input" name="color" maxlength="30" value="${esc(v ? v.color || '' : '')}"></label></div>
    <div class="crm-conv-row"><label class="field"><span>Código (SKU)</span><input class="input" name="sku" maxlength="40" value="${esc(v ? v.sku || '' : '')}"></label><label class="field"><span>Estoque mínimo</span><input class="input" name="min_qty" type="number" min="0" inputmode="numeric" value="${v ? v.min_qty : 0}"></label></div>
    ${n ? '<label class="field"><span>Saldo inicial</span><input class="input" name="initial_qty" type="number" min="0" inputmode="numeric" value="0"></label>' : `<label class="field full row stk-check"><input type="checkbox" name="active" ${v.active ? 'checked' : ''}> <span style="margin:0">Variação ativa</span></label>
      <p class="muted xs">O saldo (${v.qty}) não se edita aqui: registre uma entrada, saída ou ajuste.</p>`}
    <div class="err" id="stk-vf-err" role="alert"></div><button class="btn full" type="submit">${n ? 'Adicionar' : 'Salvar'}</button></form>`);
  const f = $('#stk-vf', w), err = $('#stk-vf-err', w);
  f.oninput = () => { err.textContent = ''; };
  f.onsubmit = async e => {
    e.preventDefault();
    const g = k => f.elements.namedItem(k).value.trim();
    const b = { name: g('name'), size: g('size'), color: g('color'), sku: g('sku'), min_qty: g('min_qty') || 0, ...(n ? { initial_qty: g('initial_qty') || 0 } : { active: f.elements.namedItem('active').checked }) };
    if (!b.name) { err.textContent = 'Informe a identificação.'; return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading'); sub.disabled = true;
    try { await (n ? api('POST', `/api/stock/products/${pid}/variants`, b) : api('PUT', `/api/stock/variants/${v.id}`, b)); closeSheet(); toast(n ? 'Variação adicionada.' : 'Variação atualizada.', 'success'); stkChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
    finally { sub.classList.remove('loading'); sub.disabled = false; }
  };
}
async function stkCatsSheet() {
  const cats = await stkCats(true);
  const w = sheet(`${sheetHead('Categorias')}<p class="muted small" style="margin:0 0 12px">Categorias da academia (Quimonos, Faixas, Camisetas...). Inativar esconde a categoria do cadastro de produtos.</p>
    <div class="list stk-cats">${cats.map(c => `<div class="item stk-cat"><form class="row grow" data-cat="${c.id}" novalidate><input class="input grow" name="name" maxlength="40" value="${esc(c.name)}" aria-label="Nome da categoria">
      <label class="row stk-check"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> <span class="xs">ativa</span></label><button class="btn ghost sm">Salvar</button></form><span class="muted xs">${c.products} produto${c.products === 1 ? '' : 's'}</span></div>`).join('') || '<p class="muted small">Nenhuma categoria ainda.</p>'}</div>
    <form id="stk-cat-new" class="row stk-cat-new" novalidate><input class="input grow" name="name" maxlength="40" placeholder="Nova categoria" aria-label="Nova categoria"><button class="btn sm">${I('plus', 15)} Adicionar</button></form>
    <div class="err" id="stk-cat-err" role="alert"></div>`);
  const err = $('#stk-cat-err', w);
  $('#stk-cat-new', w).onsubmit = async e => {
    e.preventDefault(); const name = e.target.elements.namedItem('name').value.trim();
    if (name.length < 2) { err.textContent = 'Informe o nome da categoria.'; return; }
    try { await api('POST', '/api/stock/categories', { name }); toast('Categoria criada.', 'success'); closeSheet(); stkCatsSheet(); STK.cats = null; } catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  };
  $$('[data-cat]', w).forEach(fm => { fm.onsubmit = async e => {
    e.preventDefault();
    try { await api('PUT', `/api/stock/categories/${fm.dataset.cat}`, { name: fm.elements.namedItem('name').value.trim(), active: fm.elements.namedItem('active').checked }); toast('Categoria salva.', 'success'); STK.cats = null; }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
  }; });
}
function stkCorrectSheet(mv) {
  const w = sheet(`${sheetHead('Corrigir movimentação')}<p class="small" style="margin:0 0 10px">${STK_KIND[mv.kind]} de ${mv.quantity} · ${esc(mv.product.name)} ${stkVarLabel(mv.variant)} · ${stkWhen(mv.occurred_at)}</p>
    <p class="muted small" style="margin:0 0 14px">A correção é uma movimentação no sentido contrário, com a mesma quantidade. A original continua no histórico, marcada como corrigida. Não se desfaz.</p>
    <form id="stk-cf" novalidate><label class="field"><span>Motivo da correção *</span><textarea class="input" name="note" rows="2" maxlength="500" autofocus></textarea></label>
    <div class="err" id="stk-cf-err" role="alert"></div><button class="btn full danger" type="submit">Registrar correção</button></form>`);
  const f = $('#stk-cf', w), err = $('#stk-cf-err', w), rid = stkRid();
  f.onsubmit = async e => {
    e.preventDefault(); const note = f.elements.namedItem('note').value.trim();
    if (note.length < 3) { err.textContent = 'Explique o motivo da correção.'; return; }
    const sub = f.querySelector('[type=submit]'); sub.classList.add('loading'); sub.disabled = true;
    try { const r = await api('POST', `/api/stock/movements/${mv.id}/correct`, { request_id: rid, note }); closeSheet(); toast(`Correção registrada: saldo ${r.movement.qty_before} → ${r.movement.qty_after}.`, 'success'); stkChanged(); }
    catch (e2) { if (e2.status !== 401) err.textContent = e2.message; }
    finally { sub.classList.remove('loading'); sub.disabled = false; }
  };
}
const stkFindMov = id => [STK.ov && STK.ov.recentes, STK.mov && STK.mov.items, STK.dhist && STK.dhist.items, STK.mat && STK.mat.items].flatMap(x => x || []).find(m => m.id === id);

Object.assign(ACT, {
  'stk-move': el => stkMoveSheet({ product: el.dataset.product || '', variant: el.dataset.variant || '' }, el),
  'stk-quick-in': el => stkMoveSheet({ product: el.dataset.product || '', variant: el.dataset.variant || '', kind: 'compra' }, el),
  'stk-quick-out': el => stkMoveSheet({ product: el.dataset.product || '', variant: el.dataset.variant || '', kind: 'entrega' }, el),
  'stk-deliver': el => stkMoveSheet({ student: el.dataset.id, kind: 'entrega' }, el),
  'stk-chip': el => {
    STK.pf.stock = el.dataset.v || '';
    const sel = $('#stk-f-stock');
    if (sel) sel.value = STK.pf.stock;
    stkSyncChips();
    stkLoadProd();
  },
  'stk-filter-go': el => { STK.pf.stock = el.dataset.v || ''; },
  'stk-prod-new': () => stkProdSheet(null),
  'stk-prod-edit': () => { if (STK.detail) stkProdSheet(STK.detail.product); },
  'stk-var-new': () => { if (STK.detail) stkVarSheet(STK.detail.product.id, null); },
  'stk-var-edit': el => { const v = STK.detail && STK.detail.variants.find(x => x.id === el.dataset.id); if (v) stkVarSheet(STK.detail.product.id, v); },
  'stk-cats': () => stkCatsSheet(),
  'stk-correct': el => { const m = stkFindMov(el.dataset.id); if (m) stkCorrectSheet(m); },
  'stk-alert-list': () => { STK.pf.stock = 'alerta'; },
  'stk-hist-all': el => { STK.mf = { product: el.dataset.id, category: '', direction: '', kind: '', staff: '', from: '', to: '' }; },
  'stk-mov-more': () => stkLoadMov(true),
  'stk-ov-retry': () => { STK.ovErr = ''; stkLoadOv(); },
  'stk-prod-retry': () => { STK.prodErr = ''; stkLoadProd(); },
  'stk-mov-retry': () => { STK.movErr = ''; stkLoadMov(); },
  'stk-detail-retry': () => { STK.detailErr = ''; render(); },
  'stk-mat-retry': () => { if (STK.mat) stkLoadMat(STK.mat.sid); }
});
