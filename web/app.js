/* TATAME — painel do professor de jiu-jitsu.
   Os indicadores (prontidão para graduar, experiência, aprendizado, frequência) são calculados
   pela API no servidor; a interface só exibe e envia ações. */
'use strict';

// =====================================================================
// Utilidades
// =====================================================================
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const n0 = v => v == null || isNaN(v) ? '–' : Math.round(v).toLocaleString('pt-BR');
const n1 = v => v == null || isNaN(v) ? '–' : nf1.format(v);
const pct = (a, b) => b > 0 ? Math.max(0, Math.min(100, (a / b) * 100)) : 0;
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WD = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const WDS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const sd = s => s ? `${pd(s).getDate()} ${MONTHS[pd(s).getMonth()]}` : '–';
const ld = s => s ? `${pd(s).getDate()} de ${MONTHS[pd(s).getMonth()]} de ${pd(s).getFullYear()}` : '–';
const dayDiff = s => s ? Math.round((pd(S.today) - pd(s)) / 864e5) : null;
const ago = s => { const d = dayDiff(s); return d == null ? 'nunca' : d === 0 ? 'hoje' : d === 1 ? 'ontem' : `há ${d} dias`; };
const months = m => m < 1 ? `${Math.round(m * 30)} dias` : m < 12 ? `${n1(m)} ${m >= 2 ? 'meses' : 'mês'}` : `${n1(m / 12)} ${m >= 24 ? 'anos' : 'ano'}`;
const initials = n => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const BELTS = ['branca', 'cinza', 'amarela', 'laranja', 'verde', 'azul', 'roxa', 'marrom', 'preta'];
const ADULT = ['branca', 'azul', 'roxa', 'marrom', 'preta'];
const BELT_HEX = { branca: '#F1F1F1', cinza: '#8C8F96', amarela: '#E9C33B', laranja: '#E8833A', verde: '#3E9A4E', azul: '#2F6FD6', roxa: '#7C3FBF', marrom: '#7A4A2A', preta: '#3A3D44' };
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const CATS = ['Fundamentos', 'Quedas', 'Guarda', 'Raspagens', 'Passagens', 'Controle', 'Costas', 'Finalizações', 'Defesas e saídas'];
const LEVEL = { todos: 'Todos os níveis', iniciante: 'Iniciante', intermediario: 'Intermediário', avancado: 'Avançado', kids: 'Kids', competicao: 'Competição' };
const MOD = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Treino livre' };
const STATUS = { ativo: 'Ativo', trancado: 'Trancado', inativo: 'Inativo' };

const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h7z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  left: '<path d="m15 18-6-6 6-6"/>', right: '<path d="m9 18 6-6-6-6"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', medal: '<circle cx="12" cy="15" r="6"/><path d="M8.5 10 6 3h4l2 4 2-4h4l-2.5 7"/>',
  alert: '<path d="M12 3 2 20h20zM12 10v4M12 17v.5"/>', logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', undo: '<path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>', bolt: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  box: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12 4 7.5M12 12l8-4.5M12 12v9"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M2.5 10h19M7 15h4"/>',
  more: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>'
};
const I = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ''}</svg>`;
const belt = (b, deg = 0, lg = false) => {
  const w = lg ? 4 : 2, tabR = lg ? 14 : 8, tabW = lg ? 40 : 22, pad = lg ? 5 : 3;
  const step = Math.min(w + (lg ? 4 : 3), (tabW - pad * 2) / Math.max(deg, 1));
  return `<span class="belt ${lg ? 'lg' : ''}" data-b="${b}" role="img" aria-label="Faixa ${b}${deg ? `, ${deg} grau${deg > 1 ? 's' : ''}` : ''}">${[...Array(deg)].map((_, i) => `<i style="right:${(tabR + tabW - pad - w - i * step).toFixed(1)}px"></i>`).join('')}</span>`;
};
const beltName = (b, d) => `Faixa ${b}${d ? ` · ${d}º grau` : ''}`;
const nextLabel = n => !n ? 'Faixa preta máxima' : n.kind === 'grau' ? `${n.to_degrees}º grau` : n.to_belt ? `Faixa ${n.to_belt}` : 'Faixa a definir';

function toast(msg, type = 'info') {
  $$('.toast').forEach(t => t.remove());
  const t = document.createElement('div');
  t.className = `toast ${type}`; t.setAttribute('role', type === 'error' ? 'alert' : 'status');
  t.innerHTML = `<span class="dot"></span><span>${esc(msg)}</span>`;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), type === 'error' ? 5200 : 2800);
}

// ---------- API ----------
// data: o corpo JSON da resposta de erro (ex.: { error, code: 'preview_stale', requires_preview }), para quem precisa do código.
class ApiError extends Error { constructor(status, msg, data = null) { super(msg); this.status = status; this.data = data; } }
async function api(method, path, body) {
  let r;
  try {
    r = await fetch(path, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new ApiError(0, 'Sem conexão com o servidor. Verifique sua internet.'); }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { S.loaded = false; renderLogin('Sua sessão expirou. Entre novamente.'); throw new ApiError(401, data.error || 'Sessão expirada.'); }
  if (data.code === 'FREE_STUDENT_LIMIT') window.showFreeUpgradeModal?.({ reason: data.error });
  if (data.code === 'PLAN_UPGRADE_REQUIRED') showPaidFeature();
  if (!r.ok) throw new ApiError(r.status, data.error || 'Algo deu errado. Tente de novo.', data);
  return data;
}
async function busy(btn, fn, okMsg) {
  if (btn) btn.classList.add('loading');
  try { const r = await fn(); if (okMsg) toast(okMsg, 'success'); return r; }
  catch (e) { if (e.status !== 401 && !['FREE_STUDENT_LIMIT', 'PLAN_UPGRADE_REQUIRED'].includes(e.data?.code)) { toast(e.message || 'Erro inesperado.', 'error'); console.error(e); } return undefined; }
  finally { if (btn) btn.classList.remove('loading'); }
}

// ---------- Sheets ----------
function sheet(html, { onClose } = {}) {
  closeSheet();
  const w = document.createElement('div');
  w.className = 'sheet-wrap'; w.id = 'sheet';
  w.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  w.addEventListener('click', e => { if (e.target === w) closeSheet(); });
  w._onClose = onClose;
  document.body.appendChild(w);
  // Só foca o primeiro campo se a pessoa ainda não começou a digitar em outro.
  const f = w.querySelector('[autofocus]'); if (f) setTimeout(() => { if (!w.contains(document.activeElement)) f.focus(); }, 60);
  return w;
}
function closeSheet() { const w = $('#sheet'); if (w) { w.remove(); if (w._onClose) w._onClose(); } }
const sheetHead = t => `<div class="sheet-head"><h2>${t}</h2><button class="icon-btn" data-act="close-sheet" aria-label="Fechar">${I('x', 18)}</button></div>`;
function confirmBox(title, text, okLabel = 'Confirmar', danger = true) {
  return new Promise(res => {
    const w = sheet(`${sheetHead(esc(title))}<p class="muted" style="margin:0 0 18px">${esc(text)}</p>
      <div class="row"><button class="btn ghost grow" data-x="no">Cancelar</button><button class="btn ${danger ? 'danger' : ''} grow" data-x="ok">${esc(okLabel)}</button></div>`, { onClose: () => res(false) });
    w.querySelector('[data-x=no]').onclick = () => { w._onClose = null; closeSheet(); res(false); };
    w.querySelector('[data-x=ok]').onclick = () => { w._onClose = null; closeSheet(); res(true); };
  });
}
const formObj = f => Object.fromEntries(new FormData(f).entries());

// =====================================================================
// Estado
// =====================================================================
const S = { loaded: false, ui: { stuFilter: 'ativos', stuBelt: '', q: '', aulasTab: 'agenda', techCat: '', techQ: '', techSt: '', detailTab: 'geral', skillFilter: 'curriculo' } };
const stuById = id => S.students.find(s => s.id === id);
const techById = id => S.techniques.find(t => t.id === id);
const clsById = id => S.classes.find(c => c.id === id);
const isAdmin = () => S.me && S.me.role === 'admin';
// Espelho da regra do servidor: professor só exclui chamada ou desfaz graduação que ele mesmo registrou nos últimos 7 dias.
const canUndo = (staffId, createdAt) => isAdmin() || (staffId === S.me.id && Date.now() - Date.parse(createdAt) < 7 * 864e5);

async function refresh() {
  const st = await api('GET', '/api/state');
  const acadInfo = st.academy || null;
  if (S.academyInfo?.plan_code !== acadInfo?.plan_code) { detail = null; lessonsCache = null; S.ui.stuFilter = 'ativos'; }
  delete st.academy;
  Object.assign(S, st, { loaded: true, academyInfo: acadInfo });
  if (st.settings && st.settings.academy_name) S.academy = st.settings.academy_name;
  else if (acadInfo && acadInfo.name) S.academy = acadInfo.name;
}

// =====================================================================
// Login, primeiro acesso, convite e recuperação
// =====================================================================
// Uma só implementação: web/acesso.js (carregado logo depois deste arquivo) define window.renderLogin e window.renderReset.
// As chamadas abaixo (init, 401 e sair) resolvem para elas em tempo de execução; o init só avança depois de um fetch, quando o
// acesso.js já foi carregado. Não existe mais uma segunda tela de login neste arquivo.

// =====================================================================
// Shell
// =====================================================================
const TABS_MAIN = [['painel', 'Painel', 'home', false], ['alunos', 'Alunos', 'users', false], ['checkin', 'Check-in', 'check', false], ['aulas', 'Agenda', 'calendar', false], ['diario', 'Diário', 'edit', false], ['tecnicas', 'Técnicas', 'book', true]];
// Gestão (só no desktop; no celular entram pelo "Mais"). Financeiro e Inteligência são exclusivos do administrador (data-admin: o shell é desenhado antes de o perfil ser conhecido).
const TABS_MGMT = [['diario-prof', 'Diário e radar', 'edit', true], ['estoque', 'Estoque', 'box', true], ['graduacao', 'Graduação', 'medal', true], ['comunicacao', 'Comunicação', 'send', true], ['financeiro', 'Financeiro', 'money', true, true], ['inteligencia', 'Inteligência', 'list', true, true], ['convites', 'Convites', 'users', true, true], ['assinatura', 'Assinatura', 'card', true, true], ['personalizacao', 'Personalização', 'gear', true], ['ajustes', 'Ajustes', 'gear', true]];
const MORE_ROUTES = ['diario-prof', 'tecnicas', 'estoque', 'produto', 'graduacao', 'grad-sistema', 'comunicacao', 'comunicado', 'financeiro', 'inteligencia', 'convites', 'assinatura', 'personalizacao', 'ajustes'];
const onFreePlan = () => S.academyInfo?.plan_code === 'free';
const freeRoutes = new Set(['painel', 'alunos', 'aluno', 'aulas', 'assinatura', 'conta']);
const showPaidFeature = feature => window.showFreeUpgradeModal?.({
  title: 'Recurso de plano pago',
  reason: 'Este recurso está disponível nos planos pagos.',
  feature
});
const route = () => (location.hash.replace('#', '') || 'painel').split('/');
// Alunos tem subabas (CRM, decisão D2 em docs/crm.md), cada uma com o próprio endereço: #alunos, #interessados e #acompanhamento.
// A barra inferior do celular tem 6 itens (Painel, Alunos, Check-in, Agenda, Diário e Mais); o resto entra pelo "Mais".
const ALUNOS_TABS = [['alunos', 'Alunos'], ['interessados', 'Interessados'], ['acompanhamento', 'Acompanhamento']];
const ALUNOS_ROUTES = ['aluno', 'interessados', 'interessado', 'acompanhamento'];
const alunosTabs = cur => `<div class="tabs" role="tablist" aria-label="Alunos e interessados">${ALUNOS_TABS.map(([k, l]) => `<button data-act="alunos-tab" data-id="${k}" class="${cur === k ? 'on' : ''}" role="tab" aria-selected="${cur === k}">${l}</button>`).join('')}</div>`;
const navLink = ([k, l, i, desk, adm]) => `<a href="#${k}" data-tab="${k}"${desk ? ' class="desk-only"' : ''}${adm ? ' data-admin="1" hidden' : ''}>${I(i, 20)}<span>${l}</span><em class="nav-count" data-count="${k}"></em></a>`;
// Desktop: sidebar integrada com selo T, navegação principal + gestão (Estoque, Graduação, Ajustes) e conta.
// Mobile: topbar fixa com selo T + barra inferior de 5 itens (Painel, Alunos, Agenda, Diário, Mais).
function renderShell() {
  const bName = (window.TATAME_BRAND && window.TATAME_BRAND.name) || 'Tatame';
  const bMark = typeof window.brandMarkHtml === 'function' ? window.brandMarkHtml() : 'T';
  $('#root').innerHTML = `<div class="shell"><header class="mob-bar">
      <a class="mob-brand" href="#painel"><span class="mark" aria-hidden="true">${bMark}</span><span><b>${esc(bName)}</b><small class="mob-acad"></small></span></a>
      <a class="mob-me" href="#ajustes"></a></header>
    <aside class="side">
      <a class="side-brand" href="#painel"><span class="mark" aria-hidden="true">${bMark}</span><span class="grow"><b>${esc(bName)}</b><span class="side-acad ellipsis"></span></span></a>
      <nav class="nav" aria-label="Navegação principal">${TABS_MAIN.map(navLink).join('')}
        <span class="nav-sep" aria-hidden="true">Gestão</span>${TABS_MGMT.map(navLink).join('')}
        <button type="button" class="nav-more" data-act="more-menu" aria-label="Mais seções">${I('more', 20)}<span>Mais</span></button></nav>
      <div class="side-foot"><div class="side-date"></div><a class="side-me" href="#ajustes"></a></div>
    </aside><main class="app" id="main" aria-live="polite"></main></div><div id="overlay"></div>`;
}
let lastRoute = '';
function renderSide(r) {
  $$('.nav a').forEach(a => {
    const t = a.dataset.tab;
    // Turmas e Eventos vivem sob a Agenda; Estoque, Graduação, Comunicação, Financeiro e Inteligência têm item próprio em Gestão (e ficam sob "Mais" no celular).
    const on = t === r || (ALUNOS_ROUTES.includes(r) && t === 'alunos') || (['turmas', 'turma', 'eventos', 'evento'].includes(r) && t === 'aulas')
      || (r === 'produto' && t === 'estoque') || (r === 'grad-sistema' && t === 'graduacao') || (r === 'comunicado' && t === 'comunicacao');
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    if (a.dataset.admin) a.hidden = !isAdmin();
    if (t === 'aulas') a.querySelector('span').textContent = onFreePlan() ? 'Chamadas' : 'Agenda';
  });
  const mb = $('.nav button.nav-more');
  if (mb) mb.classList.toggle('on', MORE_ROUTES.includes(r));
  const due = S.dashboard.todays.filter(c => !c.lesson).length;
  $('[data-count=alunos]').textContent = S.students.filter(s => s.status === 'ativo').length;
  const dc = $('[data-count=aulas]'); dc.textContent = due || ''; dc.classList.toggle('due', due > 0); dc.title = due ? `${due} chamada${due > 1 ? 's' : ''} pendente${due > 1 ? 's' : ''} hoje` : '';
  const acad = S.settings.academy_name || 'Academia';
  $('.side-acad').textContent = acad;
  const ma = $('.mob-acad'); if (ma) ma.textContent = acad;
  $('.side-date').textContent = `${WDS[pd(S.today).getDay()]} · ${pd(S.today).getDate()} ${MONTHS[pd(S.today).getMonth()]}`;
  const adm = S.me.role === 'admin';
  const roleTag = `<span class="role-pill${adm ? ' admin' : ''}">${adm ? 'Gestor' : 'Professor'}</span>`;
  $('.side-me').innerHTML = `<span class="avatar${adm ? ' brand' : ''}">${esc(initials(S.me.name))}</span><span class="grow"><b class="ellipsis">${esc(S.me.name)}</b><small>${roleTag}</small></span>`;
  const mm = $('.mob-me');
  if (mm) mm.href = '#conta';
  $('.side-me').href = onFreePlan() ? '#conta' : '#ajustes';
  if (mm) mm.innerHTML = `<span class="avatar${adm ? ' brand' : ''}">${esc(initials(S.me.name))}</span>${roleTag}`;
}
function openMoreMenu() {
  const r = route()[0];
  const item = (href, ic, title, sub, active) => `<a class="more-item${active ? ' on' : ''}" href="${href}" data-act="close-sheet"><span class="more-ic">${I(ic, 20)}</span><span class="grow"><b>${title}</b><small>${sub}</small></span>${I('right', 16)}</a>`;
  sheet(`${sheetHead('Mais seções')}<div class="more-list" id="more-menu">
    ${item('#diario-prof', 'edit', 'Diário pedagógico e radar', 'Registro das aulas e evolução dos alunos por turma', r === 'diario-prof')}
    ${item('#tecnicas', 'book', 'Técnicas', 'Currículo da academia e níveis por faixa', r === 'tecnicas')}
    ${item('#estoque', 'box', 'Produtos e estoque', 'Quimonos, faixas, saldos e entregas aos alunos', r === 'estoque' || r === 'produto')}
    ${item('#graduacao', 'medal', 'Graduação por modalidade', 'Sistemas de faixas, promoções e avaliações', r === 'graduacao' || r === 'grad-sistema')}
    ${item('#comunicacao', 'send', 'Comunicação e automações', 'Comunicados segmentados, caixa interna e regras automáticas', r === 'comunicacao' || r === 'comunicado')}
    ${isAdmin() ? item('#financeiro', 'money', 'Financeiro', 'Planos, mensalidades, pagamentos, inadimplência e caixa', r === 'financeiro') : ''}
    ${isAdmin() ? item('#inteligencia', 'list', 'Dashboard gerencial', 'Indicadores executivos, retenção e relatórios', r === 'inteligencia') : ''}
    ${isAdmin() ? item('#convites', 'users', 'Gestão de convites', 'Convites de entrada e recuperação de senha (72h)', r === 'convites') : ''}
    ${isAdmin() ? item('#assinatura', 'card', 'Plano e Assinatura', 'Planos Tatame e status da assinatura', r === 'assinatura') : ''}
    ${item('#personalizacao', 'gear', 'Personalização', 'Logo da academia, ícone, cor e visibilidade do Portal', r === 'personalizacao')}
    ${item('#ajustes', 'gear', 'Ajustes', 'Critérios, equipe, conta e exportação', r === 'ajustes')}
    ${item('#conta', 'gear', 'Minha conta', 'Senha e sessões da equipe', r === 'conta')}
    <button type="button" class="more-item danger" data-act="logout"><span class="more-ic">${I('logout', 19)}</span><span class="grow"><b>Trocar conta</b><small>Encerrar sessão da equipe neste aparelho</small></span></button>
  </div>`);
}
function render() {
  if (!S.loaded) return;
  const [r, id] = route();
  if (onFreePlan() && !freeRoutes.has(r)) {
    history.replaceState(null, '', '#painel');
    showPaidFeature([...TABS_MAIN, ...TABS_MGMT].find(([key]) => key === r)?.[1]);
    return render();
  }
  renderSide(r);
  const v = (VIEWS[r] || VIEWS.painel)(id);
  const main = $('#main');
  // Animação de entrada só ao trocar de tela; filtros e busca re-renderizam sem animar.
  const key = r + '/' + (id || '');
  main.classList.remove('enter');
  if (key !== lastRoute) { lastRoute = key; void main.offsetWidth; main.classList.add('enter'); }
  const trialBanner = (r !== 'assinatura' && typeof renderTrialBanner === 'function') ? renderTrialBanner() : '';
  main.innerHTML = trialBanner + v.html;
  if (v.after) v.after(main);
}
const VIEWS = {};

// =====================================================================
// PAINEL
// =====================================================================
// ---------- Relógio da academia ----------
// O servidor define "hoje" no fuso fixo da academia (TZ em _worker.js). A hora atual é lida no mesmo
// fuso, para o estado das aulas não depender do relógio ou do fuso do aparelho.
const TZ = 'America/Sao_Paulo';
const TZ_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const hm = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const dur = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`;
function nowMin() {
  const p = Object.fromEntries(TZ_FMT.formatToParts(new Date()).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  // Se a tela ficou aberta além da meia-noite, as aulas do "hoje" carregado já passaram.
  return date > S.today ? 24 * 60 : date < S.today ? -1 : +p.hour * 60 + +p.minute;
}
function classState(c) {
  const now = nowMin(), s = hm(c.start_time), e = hm(c.end_time);
  if (c.lesson) return { k: 'done', t: `chamada feita` };
  if (now < s) return { k: 'next', t: `começa em ${dur(s - now)}` };
  if (now < e) return { k: 'live', t: 'em andamento' };
  return { k: 'past', t: `terminou às ${c.end_time} · chamada pendente` };
}
const todaysSorted = () => [...S.dashboard.todays].sort((a, b) => a.start_time.localeCompare(b.start_time));
// Próxima chamada pendente: a aula em andamento; senão a última que terminou sem chamada; senão a próxima do dia.
function nextPending() {
  const pend = todaysSorted().filter(c => !c.lesson).map(c => ({ c, k: classState(c).k }));
  const pick = pend.find(x => x.k === 'live') || pend.filter(x => x.k === 'past').pop() || pend.find(x => x.k === 'next');
  return pick ? pick.c : null;
}
// Nível só aparece quando não repete o nome da turma.
const classMeta = c => { const prof = c.instructor_id && S.staff.find(x => x.id === c.instructor_id); return [c.name !== LEVEL[c.level] && LEVEL[c.level], MOD[c.modality], prof && esc(prof.name)].filter(Boolean).join(' · '); };
// Atualiza só os textos de estado a cada 30 s, sem re-renderizar a tela.
setInterval(() => { if (S.loaded) $$('[data-clock]').forEach(el => { const c = S.dashboard.todays.find(x => x.id === el.dataset.clock); if (c) el.textContent = classState(c).t; }); }, 30000);

// ---------- Progressão da graduação ----------
// Componente só visual: desenha o que o servidor calculou (degrees, next, progress, ready).
// As casas da ponteira seguem o mesmo limite que o servidor valida: 6 graus na preta, 4 nas demais.
const degSlots = b => b === 'preta' ? 6 : 4;
function rankLabel(s) {
  const m = s.metrics, n = m.next, st = m.ready ? 'critérios cumpridos' : `${m.progress}% dos critérios`;
  return `Faixa ${s.belt}, ${s.degrees} de ${degSlots(s.belt)} graus. ${!n ? 'Graduação máxima.' : n.kind === 'grau' ? `Próximo: ${n.to_degrees}º grau, ${st}.` : `Próximo: ${n.to_belt ? `faixa ${n.to_belt}` : 'faixa a definir'}, ${st}.`}`;
}
function rank(s, lg = false) {
  const m = s.metrics, n = m.next, f = m.ready ? 1 : Math.max(0, Math.min(100, m.progress)) / 100;
  const slots = [...Array(degSlots(s.belt))].map((_, i) => {
    const d = i + 1;
    if (d <= s.degrees) return `<i class="on" data-n="${d}º"></i>`;
    if (n && n.kind === 'grau' && n.to_degrees === d) return `<i class="pend${m.ready ? ' ready' : ''}" style="--f:${f}" data-n="${d}º"></i>`;
    return `<i data-n="${d}º"></i>`;
  }).join('');
  return `<span class="rank${lg ? ' lg' : ''}" data-b="${s.belt}" role="img" aria-label="${rankLabel(s)}"><span class="rk-belt"><span class="rk-tab">${slots}</span></span>${n && n.kind === 'faixa' && n.to_belt ? `<span class="rk-next${m.ready ? ' ready' : ''}" data-b="${n.to_belt}" style="--f:${f}"></span>` : ''}${!n && lg ? '<span class="rk-max">graduação máxima</span>' : ''}</span>`;
}

function stuRow(s, extra = '') {
  return `<a class="item" href="#aluno/${s.id}"><div class="avatar">${esc(initials(s.name))}</div>
    <div class="grow"><b class="sname ellipsis">${esc(s.name)}${s.nickname ? ` <span class="muted small">“${esc(s.nickname)}”</span>` : ''}</b>
    <div class="stu"><div class="meta">${rank(s)}<span class="muted xs">${extra}</span></div></div></div></a>`;
}
// Aula de hoje em linha: hora, turma, estado. Só a próxima chamada pendente recebe o botão sólido.
const slotRow = (c, primary = false) => `<div class="item slot ${c.lesson ? 'done' : ''}"><div class="slot-time"><b>${c.start_time}</b><span>${c.end_time}</span></div>
  <div class="grow"><b>${esc(c.name)}</b><div class="muted small">${classMeta(c)}${c.lesson ? '' : ` · <span data-clock="${c.id}">${classState(c).t}</span>`}</div></div>
  ${c.lesson ? `<button class="btn ghost sm" data-act="lesson-open" data-id="${c.lesson.id}">${I('check', 14)} ${c.lesson.n} presentes</button>` : `<button class="btn ${primary ? '' : 'ghost '}sm" data-act="lesson-new" data-class="${c.id}" data-date="${S.today}">Fazer chamada</button>`}</div>`;

VIEWS.painel = () => {
  if (onFreePlan()) return { html: `<div class="top"><div><h1>Plano Gratuito</h1><div class="sub">${S.students.filter(s => s.status === 'ativo').length} de ${window.TATAME_BRAND.freePlanMaxStudents} alunos ativos · chamada avulsa</div></div></div>
        <div class="row"><a class="btn" href="#aulas">Fazer chamada avulsa</a><a class="btn ghost" href="#alunos">Gerenciar alunos</a></div>` };
  const D = S.dashboard, K = D.kpis;
  const base = K.attendance_last_week_same_period;
  const dWeek = base ? Math.round((K.attendance_this_week - base) / base * 100) : null;
  const ready = D.ready_list.map(stuById).filter(Boolean), near = D.near_list.map(stuById).filter(Boolean), risk = D.risk_list.map(stuById).filter(Boolean);
  const hard = S.techniques.filter(t => t.assessed >= 2 && t.avg_level != null && t.times_taught > 0).sort((a, b) => a.avg_level - b.avg_level).slice(0, 5);
  const hours = [...new Set(D.heat.map(h => h.hour))].sort((a, b) => a - b);
  const wds = [1, 2, 3, 4, 5, 6, 0].filter(w => D.heat.some(h => h.weekday === w));
  const maxAvg = Math.max(1, ...D.heat.map(h => h.avg));
  const beltTotal = D.belts.reduce((a, b) => a + b.count, 0);
  const todays = todaysSorted(), nx = nextPending(), others = todays.filter(c => c !== nx);
  const occ = nx && D.occupancy.find(o => o.class_id === nx.id);
  const done = todays.filter(c => c.lesson), presentToday = done.reduce((a, c) => a + c.lesson.n, 0);
  const hero = !todays.length
    ? `<section class="today quiet"><div class="today-k">Hoje no tatame</div><div class="row"><p class="grow">Nenhum horário fixo hoje.</p><button class="btn ghost sm" data-act="lesson-new" data-date="${S.today}">${I('plus', 14)} Aula avulsa</button></div></section>`
    : nx ? `<section class="today" aria-label="Próxima chamada"><div class="today-k">Hoje no tatame · <span data-clock="${nx.id}">${classState(nx).t}</span></div>
        <div class="today-row"><div class="today-time"><b>${nx.start_time}</b><span>até ${nx.end_time}</span></div>
          <div class="today-info"><h2>${esc(nx.name)}</h2><div class="muted">${classMeta(nx)}${occ && occ.avg > 0 ? ` · ${n1(occ.avg)} alunos por aula` : ''}</div></div>
          <button class="btn today-cta" data-act="lesson-new" data-class="${nx.id}" data-date="${S.today}">${I('check', 16)} Fazer chamada</button></div></section>`
    : `<section class="today quiet"><div class="today-k">Hoje no tatame</div><h2>Chamadas de hoje feitas</h2><p class="muted">${presentToday} presença${presentToday === 1 ? '' : 's'} em ${done.length} aula${done.length === 1 ? '' : 's'}.</p></section>`;
  // Administrador: Home Executiva (web/executiva.js) no topo; "Hoje no Tatame" vem depois, compacto. Professor: Painel operacional.
  const exec = isAdmin() && typeof exPanel === 'function';
  const html = `
  <div class="top"><div><h1>${esc(S.settings.academy_name || 'Academia')}</h1><div class="sub">${cap(WD[pd(S.today).getDay()])}, ${ld(S.today)}</div></div></div>
  ${exec ? `${exPanel()}<section class="ex-today" aria-label="Hoje no Tatame"><div class="section-title"><h2>Hoje no Tatame</h2><a class="link" href="#aulas">Agenda</a></div>
    ${hero}${typeof ccPanel === 'function' ? ccPanel() : ''}</section>` : `
  ${isAdmin() || typeof maProfPanel !== 'function' ? hero : ''}
  ${typeof ccPanel === 'function' ? ccPanel() : ''}
  <div class="stats">
    <a class="stat" href="#alunos"><div class="stat-label">Alunos ativos</div><div class="stat-value">${K.active_students}</div><div class="delta">${K.new_this_month} novo${K.new_this_month === 1 ? '' : 's'} no mês</div></a>
    <div class="stat"><div class="stat-label">Presenças na semana</div><div class="stat-value">${K.attendance_this_week}</div><div class="delta ${dWeek > 0 ? 'up' : dWeek < 0 ? 'down' : ''}">${dWeek == null ? `${K.attendance_last_week} na semana passada` : dWeek === 0 ? 'igual à semana passada' : `${dWeek > 0 ? '+' : ''}${dWeek}% vs semana passada`}</div></div>
    <div class="stat"><div class="stat-label">Média por aula (30d)</div><div class="stat-value">${n1(K.avg_per_lesson_30d)}<small>alunos</small></div><div class="delta">${K.lessons_30d} aulas registradas</div></div>
    <a class="stat${K.at_risk ? ' accent-glow' : ''}" href="#alunos" data-act="${K.at_risk ? 'filter-risk' : 'filter-ready'}"><div class="stat-label">Atenção</div><div class="stat-value"><span style="color:${K.ready ? 'var(--good)' : 'var(--text)'}">${K.ready}</span><small>aptos</small></div><div class="delta">${K.at_risk ? `<span style="color:var(--warn)">${K.at_risk} sem treinar há ${crmRiskDays()}+ dias</span>` : 'Nenhum aluno ausente'}</div></a>
  </div>`}
    ${typeof igDashSection === 'function' ? igDashSection() : ''}
  <div class="dash">
    <div class="dash-col">
      ${crmDashSection()}
      ${others.length && (isAdmin() || typeof maProfPanel !== 'function') ? `<section style="--o:1"><div class="section-title"><h2>${nx ? 'Outras aulas de hoje' : 'Aulas de hoje'}</h2><a class="link" href="#aulas">Horários</a></div><div class="list">${others.map(c => slotRow(c)).join('')}</div></section>` : ''}
      <section style="--o:3"><div class="section-title"><h2>Presenças por semana</h2><span class="muted xs">12 semanas</span></div><div id="ch-week"></div></section>
      <section style="--o:5"><div class="section-title"><h2>Horários mais cheios</h2><span class="muted xs">média de alunos · 8 semanas</span></div>
        ${D.heat.length ? `<div class="heat" style="grid-template-columns:40px repeat(${wds.length},1fr)"><div></div>${wds.map(w => `<div class="h">${WDS[w]}</div>`).join('')}
          ${hours.map(h => `<div class="h">${String(h).padStart(2, '0')}h</div>${wds.map(w => { const c = D.heat.find(x => x.weekday === w && x.hour === h); return c ? `<div class="c" title="${WD[w]} ${h}h: ${n1(c.avg)} alunos em média (${c.lessons} aulas)" style="background:rgba(var(--accent-rgb,229,56,59),${(0.14 + 0.72 * c.avg / maxAvg).toFixed(2)})">${n1(c.avg)}</div>` : '<div class="c" style="background:var(--surface)"></div>'; }).join('')}`).join('')}</div>`
          : '<div class="chart-empty">Faça chamadas para ver os horários com mais alunos</div>'}</section>
      <section style="--o:6"><div class="section-title"><h2>Técnicas com mais dificuldade</h2><span class="muted xs">menor nível médio</span></div>
        ${hard.length ? hard.map(t => `<div class="macro"><span class="small">${esc(t.name)}</span><span class="small num">${n1(t.avg_level)}<span class="muted">/5</span></span><div class="bar thin"><i style="width:${pct(t.avg_level, 5)}%;background:var(--warn)"></i></div></div>`).join('')
          : '<div class="chart-empty">Avalie os alunos nas técnicas ensinadas para identificar dificuldades</div>'}</section>
    </div>
    <div class="dash-col">
      ${avDashSection()}
      ${typeof cmDashSection === 'function' ? cmDashSection() : ''}
      <section style="--o:2"><div class="section-title"><h2>Aptos para graduar</h2><span class="muted xs num">${ready.length}</span></div>
        <div class="list">${ready.map(s => stuRow(s, `pronto para <b style="color:var(--good)">${nextLabel(s.metrics.next)}</b>`)).join('') || '<div class="empty">Ninguém cumpre todos os critérios ainda.</div>'}</div>
        ${near.length ? `<div class="section-title sub"><h2>Quase lá</h2><span class="muted xs">75%+ dos critérios</span></div><div class="list">${near.map(s => stuRow(s, `${s.metrics.progress}% para ${nextLabel(s.metrics.next)}`)).join('')}</div>` : ''}
        <div class="section-title sub"><h2>Sem treinar há ${crmRiskDays()}+ dias</h2><span class="muted xs num">${risk.length}</span></div>
        <div class="list">${risk.slice(0, 10).map(s => stuRow(s, `<span style="color:var(--warn)">${s.metrics.last_attendance ? `última aula ${ago(s.metrics.last_attendance)}` : 'ainda não treinou'}</span>`)).join('') || `<div class="empty">Todos os ativos treinaram nos últimos ${crmRiskDays()} dias.</div>`}</div></section>
      <section style="--o:4"><div class="section-title"><h2>Alunos por faixa</h2><span class="muted xs">ativos</span></div>
        ${D.belts.length ? `<div class="belt-dist" role="img" aria-label="Distribuição de alunos ativos por faixa">${D.belts.map(b => `<i style="flex:${b.count};background:${BELT_HEX[b.belt]}" title="${cap(b.belt)}: ${b.count}"></i>`).join('')}</div>
          <div class="belt-legend">${D.belts.map(b => `<div class="row">${belt(b.belt)}<span class="grow small">${cap(b.belt)}</span><span class="num small">${b.count}</span><span class="num xs muted">${Math.round(pct(b.count, beltTotal))}%</span></div>`).join('')}</div>`
          : '<div class="chart-empty">Cadastre alunos para ver a distribuição</div>'}</section>
    </div>
  </div>`;
  return {
    html, after() {
      if (typeof ccLoad === 'function') ccLoad();   // centro de comando (web/comando.js)
      if (exec) exLoad();                            // Home Executiva do administrador (web/executiva.js)
      crmDashLoad();   // CRM-05: tarefas da própria pessoa (web/crm.js)
      avLoad(true);    // mural de avisos (web/avisos.js), sempre atual ao abrir o Painel
      Charts.bars($('#ch-week'), D.weekly.map(w => ({ label: sd(w.week), value: w.attendance, tip: `<b>${w.attendance} presenças</b> · ${w.unique_students} alunos · ${w.lessons} aulas<br>semana de ${sd(w.week)}` })), { empty: 'Faça a primeira chamada para ver a frequência' });
    }
  };
};

// =====================================================================
// ALUNOS
// =====================================================================
// Linha da tabela de alunos. No desktop vira colunas; no mobile, nome em cima e metadados embaixo.
function stuTableRow(s) {
  const m = s.metrics;
  return `<a class="item trow" href="#aluno/${s.id}">
    <span class="t-name"><span class="avatar">${esc(initials(s.name))}</span><span class="grow"><b class="ellipsis">${esc(s.name)}</b>${s.nickname ? `<span class="muted xs ellipsis">“${esc(s.nickname)}”</span>` : ''}</span>${s.status !== 'ativo' ? `<span class="tag">${STATUS[s.status]}</span>` : ''}</span>
    <span class="t-belt">${rank(s)}<span class="small">${cap(s.belt)}${s.degrees ? ` · ${s.degrees}º` : ''}</span></span>
    <span class="t-freq"><span class="num">${n1(m.weekly_avg)}</span><span class="muted xs">/sem</span></span>
    <span class="t-last xs" ${m.at_risk ? 'style="color:var(--warn)"' : ''}>${m.last_attendance ? ago(m.last_attendance) : 'ainda não treinou'}</span>
    ${onFreePlan() ? '' : `<span class="t-next">${!m.next ? '<span class="muted xs">graduação máxima</span>' : m.ready ? `<span class="tag good">${I('check', 12)} ${nextLabel(m.next)}</span>`
      : `<span class="num small">${m.progress}%</span><span class="muted xs t-next-l">para ${nextLabel(m.next)}</span>`}</span>`}</a>`;
}
VIEWS.alunos = () => {
  const f = S.ui.stuFilter, q = S.ui.q.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let list = S.students.filter(s => {
    if (f === 'ativos' && s.status !== 'ativo') return false;
    if (f === 'aptos' && !(s.status === 'ativo' && s.metrics.ready)) return false;
    if (f === 'risco' && !s.metrics.at_risk) return false;
    if (f === 'inativos' && s.status === 'ativo') return false;
    if (S.ui.stuBelt && s.belt !== S.ui.stuBelt) return false;
    return !q || norm(s.name).includes(q) || norm(s.nickname).includes(q);
  });
  if (f === 'risco') list.sort((a, b) => b.metrics.days_absent - a.metrics.days_absent);
  if (f === 'aptos') list.sort((a, b) => BELTS.indexOf(b.belt) - BELTS.indexOf(a.belt));
  const counts = { todos: S.students.length, ativos: S.students.filter(s => s.status === 'ativo').length, aptos: S.dashboard.ready_list?.length || 0, risco: S.dashboard.risk_list?.length || 0, inativos: S.students.filter(s => s.status !== 'ativo').length };
  return {
    html: `<div class="top"><div><h1>Alunos</h1><div class="sub">${counts.ativos} ativos · ${counts.todos} cadastrados</div></div>
      <div class="row">${isAdmin() ? `<a class="icon-btn" href="/api/export/alunos.csv" download data-paid-feature="Exportação CSV" aria-label="Exportar planilha" title="Exportar CSV">${I('download', 18)}</a>` : ''}<button class="btn ghost sm" data-act="student-new">${I('plus', 15)} Novo aluno</button></div></div>
    ${alunosTabs('alunos')}<div class="tab-body">
    <div class="toolbar">
      <div class="chips">${[['ativos', 'Ativos'], ['aptos', 'Aptos a graduar'], ['risco', 'Sem treinar 14+ dias'], ['inativos', 'Trancados/inativos'], ['todos', 'Todos']].filter(([k]) => !onFreePlan() || !['aptos', 'risco'].includes(k)).map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="stu-filter" data-id="${k}">${l} <span class="muted">${counts[k]}</span></button>`).join('')}</div>
      <div class="toolbar-r"><label class="search">${I('search', 15)}<input class="input" id="stu-q" placeholder="Buscar por nome ou apelido" value="${esc(S.ui.q)}" aria-label="Buscar aluno"></label>
        <select class="input" id="stu-belt" aria-label="Filtrar por faixa"><option value="">Todas as faixas</option>${BELTS.map(b => `<option value="${b}" ${S.ui.stuBelt === b ? 'selected' : ''}>${cap(b)}</option>`).join('')}</select></div>
    </div>
    <div class="thead"><span>Aluno</span><span>Faixa</span><span>Frequência</span><span>Última aula</span>${onFreePlan() ? '' : '<span>Próxima graduação</span>'}</div>
    <div class="list" id="stu-list">${list.map(stuTableRow).join('') || `<div class="empty"><b>${S.students.length ? 'Nenhum aluno nesse filtro' : 'Nenhum aluno cadastrado'}</b>${S.students.length ? '' : 'Cadastre os alunos com faixa, graus e data da última graduação.'}</div>`}</div></div>`,
    after() {
      const qi = $('#stu-q');
      qi.oninput = () => { S.ui.q = qi.value; const pos = qi.selectionStart; render(); const n = $('#stu-q'); n.focus(); n.setSelectionRange(pos, pos); };
      $('#stu-belt').onchange = e => { S.ui.stuBelt = e.target.value; render(); };
    }
  };
};

// ---------- Ficha do aluno ----------
let detail = null;
VIEWS.aluno = id => {
  if (!detail || detail.student.id !== id) {
    api('GET', '/api/students/' + id).then(d => { detail = d; if (route()[1] === id) render(); }).catch(e => { toast(e.message, 'error'); location.hash = 'alunos'; });
    return { html: `<div class="skeleton" style="height:120px;margin-top:20px"></div><div class="skeleton"></div><div class="skeleton"></div>` };
  }
  const { student: s, promotions, skills, lessons, weekly, by_class, seen } = detail;
  const m = s.metrics, tab = onFreePlan() && !['dados', 'presencas'].includes(S.ui.detailTab) ? 'dados' : S.ui.detailTab;
  const skillMap = Object.fromEntries((skills || []).map(x => [x.technique_id, x]));
  let body = '';
  if (tab === 'geral') {
    body = f360Section(s, detail);   // web/comando.js: Ficha 360° (só consome o que já existe)
  } else if (tab === 'graduacao') {
    const lastP = promotions[0];
    body = `<div class="card"><div class="row between"><div><div class="muted xs">Próxima graduação</div><h2 style="font-size:18px;margin:2px 0 4px;font-weight:600">${nextLabel(m.next)}</h2></div>
        ${m.next ? `<span class="tag ${m.ready ? 'good' : ''}">${m.ready ? 'Critérios cumpridos' : `${m.progress}% dos critérios`}</span>` : ''}</div>
      ${m.criteria.map(c => `<div class="crit"><span class="small">${c.met ? `<span class="ok">${I('check', 14)}</span>` : `<span class="no">○</span>`} ${c.label}</span>
        <span class="small num"><b>${c.key === 'months' ? n1(c.current) : n0(c.current)}</b><span class="muted"> / ${c.key === 'months' ? n1(c.target) : c.target} ${c.unit}</span></span>
        <div class="bar thin"><i style="width:${pct(c.current, c.target || 1)}%;background:${c.met ? 'var(--good)' : 'var(--accent)'}"></i></div></div>`).join('')}
      ${m.needs_profile ? `<p class="muted xs">Cadastro incompleto: informe a data de nascimento${m.next && m.next.choice_needed ? ' (ou escolha a faixa ao graduar)' : ' para conferir a idade mínima'}.</p>` : ''}
      ${m.next ? `<div class="row" style="margin-top:14px;flex-wrap:wrap">
        ${m.next.kind === 'grau' ? `<button class="btn grow" data-act="promote" data-kind="grau">${I('medal', 16)} Dar ${m.next.to_degrees}º grau</button>` : ''}
        <button class="btn ${m.next.kind === 'faixa' ? '' : 'ghost'} grow" data-act="promote" data-kind="faixa">${I('bolt', 16)} ${m.next.kind === 'faixa' ? (m.next.to_belt ? `Graduar faixa ${m.next.to_belt}` : 'Graduar faixa') : 'Trocar de faixa'}</button></div>` : ''}
      <p class="muted xs" style="margin-bottom:0">Critérios da faixa ${s.belt} definidos em Ajustes. Tempos mínimos de faixa e idades seguem o sistema de graduação da IBJJF.</p></div>
    <div class="section-title"><h2>Histórico de graduações</h2></div>
    <div class="list">${promotions.map(p => `<div class="item">${belt(p.to_belt, p.to_degrees)}<div class="grow"><b class="small">${p.kind === 'grau' ? `${p.to_degrees}º grau na faixa ${p.to_belt}` : `Faixa ${p.to_belt}`}</b>
        <div class="muted xs">${ld(p.date)}${p.staff_name ? ` · ${esc(p.staff_name)}` : ''}${p.criteria_met ? '' : ' · <span style="color:var(--warn)">antes dos critérios</span>'}${p.notes ? ` · “${esc(p.notes)}”` : ''}</div></div>
        ${p === lastP && canUndo(p.staff_id, p.created_at) ? `<button class="icon-btn plain" data-act="promo-undo" data-id="${p.id}" aria-label="Desfazer graduação" title="Desfazer">${I('undo', 16)}</button>` : ''}</div>`).join('') || `<div class="empty">Sem graduações registradas no app. Faixa atual desde ${ld(s.belt_since)}.</div>`}</div>`;
  } else if (tab === 'tecnicas') {
    const sf = S.ui.skillFilter;
    const rank = ADULT.indexOf(['cinza', 'amarela', 'laranja', 'verde'].includes(s.belt) ? 'branca' : s.belt);
    const diffIds = new Set(m.difficulties.map(d => d.technique_id));
    let techs = S.techniques.filter(t => t.active);
    if (sf === 'curriculo') techs = techs.filter(t => ADULT.indexOf(t.min_belt) <= rank);
    if (sf === 'dificuldades') techs = techs.filter(t => diffIds.has(t.id));
    if (sf === 'vistas') techs = techs.filter(t => seen[t.id]);
    const groups = CATS.map(c => [c, techs.filter(t => t.category === c)]).filter(([, a]) => a.length);
    body = `<div class="card tight row between"><div><div class="small"><b>${m.learning.pct}%</b> · ${m.learning.label}</div><div class="muted xs">${m.learning.mastered} de ${m.learning.curriculum_size} técnicas do currículo com nível 3+</div></div>
        <div class="mini-ring" style="--p:${m.learning.pct};width:46px;height:46px"><span style="width:38px;height:38px">${m.learning.pct}%</span></div></div>
      <div class="chips" style="margin:12px 0">${[['curriculo', 'Currículo da faixa'], ['dificuldades', `Dificuldades (${m.difficulties.length})`], ['vistas', 'Vistas em aula'], ['todas', 'Todas']].map(([k, l]) => `<button class="chip ${sf === k ? 'on' : ''}" data-act="skill-filter" data-id="${k}">${l}</button>`).join('')}</div>
      <div class="muted xs" style="margin-bottom:10px">${S.labels.skills.map((l, i) => `<b>${i}</b> ${l}`).join(' · ')}</div>
      ${groups.map(([c, arr]) => `<div class="section-title" style="margin-top:14px"><h2 style="font-size:14px">${c}</h2></div><div class="list">${arr.map(t => {
        const lv = skillMap[t.id]?.level ?? 0;
        return `<div class="tech-row" data-tid="${t.id}"><div><div class="small"><b>${esc(t.name)}</b>${diffIds.has(t.id) ? ' <span class="tag warn">dificuldade</span>' : ''}</div>
          <div class="muted xs">${cap(t.min_belt)} · <span class="diff" title="Dificuldade ${t.difficulty}/5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= t.difficulty ? 'on' : ''}"></i>`).join('')}</span>${seen[t.id] ? ` · vista em ${seen[t.id]} aula${seen[t.id] > 1 ? 's' : ''}` : ''}</div></div>
          <div class="lvl" role="radiogroup" aria-label="Nível em ${esc(t.name)}">${[0, 1, 2, 3, 4, 5].map(l => `<button data-act="skill-set" data-l="${l}" data-tid="${t.id}" class="${l === lv ? 'on' : ''}" role="radio" aria-checked="${l === lv}" title="${S.labels.skills[l]}">${l}</button>`).join('')}</div></div>`;
      }).join('')}</div>`).join('') || '<div class="card empty">Nenhuma técnica neste filtro.</div>'}`;
  } else if (tab === 'presencas') {
    const fav = Object.entries(by_class || {}).sort((a, b) => b[1] - a[1]);
    body = `<div class="card"><div class="row between"><h3>Frequência semanal</h3><span class="muted xs">26 semanas</span></div><div id="ch-stu" style="margin-top:10px"></div></div>
      ${fav.length ? `<div class="card"><h3>Horários que mais frequenta</h3>${fav.slice(0, 4).map(([k, v]) => `<div class="macro"><span class="small">${esc(k)}</span><span class="small num">${v}</span><div class="bar thin"><i style="width:${pct(v, fav[0][1])}%"></i></div></div>`).join('')}</div>` : ''}
      <div class="section-title"><h2>Aulas</h2><span class="muted xs">${m.classes_total} no total</span></div>
      <div class="list">${lessons.map(l => `<button class="item" data-act="lesson-open" data-id="${l.id}"><div class="grow"><b class="small">${sd(l.date)} · ${l.start_time}</b><div class="muted xs">${esc(l.class_name || 'Aula avulsa')}${l.title ? ` · ${esc(l.title)}` : ''}</div></div>${I('right', 15)}</button>`).join('') || '<div class="empty">Nenhuma presença registrada.</div>'}</div>`;
  } else if (tab === 'acompanhamento') {
    body = crmStudentTasks(s, detail.crm_lead);   // CRM (web/crm.js): tarefas e histórico comercial, separados das presenças
  } else if (tab === 'mensagens') {
    body = cmStudentSection(s);   // Comunicação e automações (web/comunicacao.js)
  } else if (tab === 'evolucao') {
    body = grdStudentSection(s);   // GRD-01 (web/graduacao.js): graduação por modalidade, separada da faixa de jiu-jitsu do cadastro
  } else if (tab === 'turmas') {
    body = tmStudentSection(s, detail.enrollments || []);   // Turmas e matrículas (web/turmas.js)
  } else if (tab === 'eventos') {
    body = evStudentSection(s);   // Eventos e campeonatos (web/eventos.js)
  } else if (tab === 'financeiro' && isAdmin()) {
    body = finStudentSection(s);   // FIN-01 (web/financeiro.js): plano, cobranças, pagamentos e histórico (só administrador)
  } else if (tab === 'materiais') {
    body = stkStudentSection(s);   // EST-01 (web/estoque.js): materiais recebidos, separados de presença, tarefas e CRM
  } else if (tab === 'portal') {
    body = portalPanel(s);
  } else {
    body = studentForm(s, historyOf(detail));
  }
  return {
    html: `<div class="top crumbs"><a class="back" href="#alunos">${I('left', 16)} Alunos</a>
      <div class="row" style="gap:6px">
        <button class="btn ghost sm" data-act="cm-msg-stu" data-paid-feature="Comunicação" data-id="${s.id}">${I('send', 14)} Mensagem</button>
        ${s.phone ? `<a class="btn ghost sm" href="https://wa.me/${esc(s.phone.replace(/\D/g, '').replace(/^(?!55)/, '55'))}" target="_blank" rel="noopener">${I('phone', 15)} WhatsApp</a>` : ''}
      </div></div>
    <div class="hero"><div class="hero-id"><div class="avatar">${esc(initials(s.name))}</div>
      <div class="grow"><h1>${esc(s.name)}</h1><div class="sub">${s.nickname ? `“${esc(s.nickname)}” · ` : ''}${m.age != null ? `${m.age} anos · ` : ''}${STATUS[s.status]}</div></div></div>
      ${onFreePlan() ? '' : `<div class="hero-belt">${rank(s, true)}<div><b>${beltName(cap(s.belt), s.degrees)}</b><div class="muted xs">há ${months(m.months_in_belt)} · desde ${ld(s.belt_since)}</div></div></div>`}</div>
    ${onFreePlan() ? '' : `<div class="stats">
      <div class="stat"><div class="stat-label">Experiência</div><div class="stat-value">${m.experience.label}</div><div class="delta">nível ${m.experience.level}/5 · ${months(m.training_months)} de treino</div></div>
      <div class="stat"><div class="stat-label">Aprendizado</div><div class="stat-value">${m.learning.pct}%<small>${m.learning.label}</small></div><div class="delta">${m.techniques_seen} técnicas vistas em aula</div></div>
      <div class="stat"><div class="stat-label">Frequência</div><div class="stat-value">${n1(m.weekly_avg)}<small>aulas/sem</small></div><div class="delta ${m.at_risk ? 'down' : ''}">${m.classes_last_30d} em 30 dias · última ${ago(m.last_attendance)}</div></div>
      <div class="stat"><div class="stat-label">No sistema</div><div class="stat-value">${m.classes_total}<small>aulas</small></div><div class="delta">${n1(m.mat_hours)} h de tatame${s.imported_classes_belt ? ` · +${s.imported_classes_belt} antes` : ''}</div></div>
    </div>`}
    <div class="tabs" role="tablist">${[['geral', 'Visão 360°'], ['graduacao', 'Graduação'], ['evolucao', 'Evolução'], ['turmas', 'Turmas'], ['eventos', 'Eventos'], ['tecnicas', 'Técnicas'], ['presencas', 'Presenças'], ['acompanhamento', 'Acompanhamento'], ['mensagens', 'Mensagens'], ['materiais', 'Materiais'], ...(isAdmin() ? [['financeiro', 'Financeiro']] : []), ['dados', 'Dados'], ['portal', 'Portal']].map(([k, l]) => `<button data-act="detail-tab" data-id="${k}" class="${tab === k ? 'on' : ''}" role="tab" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
    <div class="tab-body">${body}</div>`,
    after() {
      if (tab === 'presencas') Charts.bars($('#ch-stu'), weekly.map(w => ({ label: sd(w.week), value: w.count, tip: `<b>${w.count} aula${w.count === 1 ? '' : 's'}</b> · semana de ${sd(w.week)}` })), { empty: 'Ainda sem presenças' });
      if (tab === 'dados') bindStudentForm(s);
    }
  };
};

// V12: histórico que impede a exclusão definitiva (a API é quem decide; aqui é só para mostrar o botão certo). Mesmas quatro
// fontes que o servidor confere: presenças, graduações, avaliações atuais (skills) e registros de avaliação (skill_history).
const historyOf = d => d.history_counts || ({ presencas: d.student.metrics.classes_total, graduacoes: d.promotions.length, avaliacoes: d.skills.length, registros: d.history.length });
const hasHistory = h => !!(h && (h.presencas || h.graduacoes || h.avaliacoes || h.registros));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
// Ações de fim de cadastro (só admin): sem histórico, Excluir; com histórico, Inativar (ou o aviso de que já está inativo).
function studentEndActions(s, h) {
  if (!hasHistory(h)) return `<button type="button" class="btn danger" data-act="student-delete" data-id="${s.id}">${I('trash', 15)} Excluir</button>`;
  const what = [plural(h.presencas, 'presença', 'presenças'), plural(h.graduacoes, 'graduação', 'graduações'), plural(Math.max(h.avaliacoes, h.registros), 'avaliação', 'avaliações')].join(', ');
  return `<p class="full muted xs" id="stu-history-note" style="margin:0">Este aluno tem histórico (${what}). Para preservá-lo, a exclusão definitiva não é permitida${s.status === 'inativo' ? '; ele já está inativo.' : ': inative para tirá-lo das listas de ativos e das novas chamadas.'}</p>
    ${s.status === 'inativo' ? '' : `<button type="button" class="btn ghost" data-act="student-inactivate" data-id="${s.id}">${I('x', 15)} Inativar</button>`}`;
}

function studentForm(s, hist) {
  const n = !s; s = s || {};
  const endActions = !n && isAdmin() ? studentEndActions(s, hist) : '';
  const twoButtons = /data-act="student-(delete|inactivate)"/.test(endActions);
  // Campos que mudam a contagem para graduação: depois do cadastro, só o administrador corrige (o servidor também confere).
  const lock = !n && !isAdmin() ? 'disabled' : '';
  return `<form id="stu-form" class="card form-grid" novalidate>
    <label class="field full"><span>Nome completo *</span><input class="input" name="name" maxlength="80" value="${esc(s.name || '')}" required ${n ? 'autofocus' : ''}></label>
    <label class="field"><span>Apelido</span><input class="input" name="nickname" maxlength="40" value="${esc(s.nickname || '')}"></label>
    <label class="field"><span>Nascimento</span><input class="input" type="date" name="birth_date" value="${s.birth_date || ''}" max="${S.today}"></label>
    <label class="field"><span>Telefone (WhatsApp)</span><input class="input" name="phone" inputmode="tel" maxlength="30" value="${esc(s.phone || '')}"></label>
    <label class="field"><span>E-mail</span><input class="input" type="email" name="email" maxlength="120" value="${esc(s.email || '')}"></label>
    <label class="field"><span>Início na academia *</span><input class="input" type="date" name="start_date" value="${s.start_date || S.today}" max="${S.today}" required></label>
    <label class="field"><span>Experiência anterior (meses)</span><input class="input" name="prior_months" inputmode="numeric" value="${s.prior_months ?? 0}"></label>
    ${n ? `<label class="field"><span>Faixa atual</span><select class="input" name="belt">${BELTS.map(b => `<option value="${b}">${cap(b)}</option>`).join('')}</select></label>
      <label class="field"><span>Graus</span><select class="input" name="degrees">${[0, 1, 2, 3, 4, 5, 6].map(d => `<option>${d}</option>`).join('')}</select></label>` : ''}
    <label class="field"><span>Na faixa atual desde</span><input class="input" type="date" name="belt_since" value="${s.belt_since || ''}" max="${S.today}" placeholder="início" ${lock}></label>
    <label class="field"><span>Data do último grau</span><input class="input" type="date" name="degree_since" value="${s.degree_since || ''}" max="${S.today}" ${lock}></label>
    <label class="field"><span>Aulas na faixa atual antes do sistema</span><input class="input" name="imported_classes_belt" inputmode="numeric" value="${s.imported_classes_belt ?? 0}" ${lock}></label>
    <label class="field"><span>Aulas desde o último grau antes do sistema</span><input class="input" name="imported_classes_degree" inputmode="numeric" value="${s.imported_classes_degree ?? 0}" ${lock}></label>
    <p class="full muted xs" style="margin:-4px 0 0">Para alunos antigos: estimativa das aulas feitas antes de usar o Tatame. Entram na contagem para grau e faixa e zeram na próxima graduação.${lock ? ' Depois do cadastro, só o administrador altera as datas de graduação e essas aulas.' : ''}</p>
    <label class="field"><span>Peso (kg)</span><input class="input" name="weight_kg" inputmode="decimal" value="${s.weight_kg ?? ''}"></label>
    <label class="field"><span>Situação</span><select class="input" name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${(s.status || 'ativo') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Sexo</span><select class="input" name="sex"><option value="">–</option>${[['m', 'Masculino'], ['f', 'Feminino'], ['x', 'Outro / não informar']].map(([k, l]) => `<option value="${k}" ${s.sex === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field full"><span>Objetivos</span><input class="input" name="goals" maxlength="500" value="${esc(s.goals || '')}" placeholder="Ex.: competir, defesa pessoal, condicionamento"></label>
    ${onFreePlan() ? '' : `<label class="field full"><span>Observações do professor</span><textarea class="input" name="notes" maxlength="2000">${esc(s.notes || '')}</textarea></label>`}
    <div class="err full" id="stu-err"></div>
    ${endActions}
    <button class="btn ${twoButtons ? '' : 'full'}" type="submit">${n ? 'Cadastrar aluno' : 'Salvar dados'}</button>
  </form>`;
}

function bindStudentForm(s) {
  $('#stu-form').onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target), err = $('#stu-err'); err.textContent = '';
    if (String(b.name).trim().length < 2) return err.textContent = 'Informe o nome do aluno.';
    if (!b.start_date) return err.textContent = 'Informe a data de início.';
    if (b.belt_since && b.degree_since && b.degree_since < b.belt_since) return err.textContent = 'O último grau não pode ser anterior à faixa atual.';
    if (+b.imported_classes_degree > +b.imported_classes_belt) return err.textContent = 'As aulas desde o último grau não podem ser mais que as aulas na faixa.';
    if (!b.belt_since) delete b.belt_since; if (!b.degree_since) delete b.degree_since;
    const btn = e.target.querySelector('[type=submit]');
    const d = await busy(btn, () => s ? api('PUT', '/api/students/' + s.id, b) : api('POST', '/api/students', b), s ? 'Dados salvos.' : 'Aluno cadastrado.');
    if (!d) return;
    detail = d; await refresh(); closeSheet();
    if (!s) { S.ui.detailTab = 'geral'; location.hash = 'aluno/' + d.student.id; } else render();
  };
}

function openPromote(kind) {
  const s = detail.student, m = s.metrics;
  const proposed = kind === 'grau' ? { belt: s.belt, deg: s.degrees + 1 } : { belt: m.next && m.next.kind === 'faixa' ? m.next.to_belt : m.next && m.next.choice_needed ? null : BELTS[BELTS.indexOf(s.belt) + 1], deg: 0 };
  const ok = m.ready && m.next && m.next.kind === kind;
  const w = sheet(`${sheetHead(kind === 'grau' ? 'Dar grau' : 'Graduar faixa')}
    <div class="row" style="gap:12px;margin-bottom:14px">${belt(s.belt, s.degrees, true)} ${I('right', 18)} <span id="pv-belt">${proposed.belt ? belt(proposed.belt, proposed.deg, true) : '<span class="muted small">faixa a definir</span>'}</span></div>
    ${ok ? '<div class="card tight" style="border-color:rgba(61,190,139,.4)"><span class="small" style="color:var(--good)">Critérios cumpridos.</span></div>'
      : `<div class="card tight" style="border-color:rgba(227,179,65,.4)"><div class="small" style="color:var(--warn)">Critérios ainda não cumpridos:</div><div class="muted xs" style="margin-top:4px">${m.next && m.next.kind === kind ? m.criteria.filter(c => !c.met).map(c => `${c.label}: ${c.key === 'months' ? n1(c.current) : n0(c.current)} de ${c.target} ${c.unit}`).join(' · ') : 'Esta graduação é diferente da próxima prevista.'}</div><div class="muted xs" style="margin-top:4px">Você pode graduar mesmo assim; fica registrado.</div></div>`}
    <form id="promo" class="form-grid" style="margin-top:12px" novalidate>
      ${kind === 'faixa' ? `<label class="field full"><span>Nova faixa</span><select class="input" name="to_belt" ${proposed.belt ? '' : 'required'}>${proposed.belt ? '' : '<option value="">Escolha a faixa…</option>'}${BELTS.slice(BELTS.indexOf(s.belt) + 1).map(b => `<option value="${b}" ${b === proposed.belt ? 'selected' : ''}>${cap(b)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Data</span><input class="input" type="date" name="date" value="${S.today}" max="${S.today}" min="${s.degree_since}" required></label>
      <label class="field full"><span>Observação</span><input class="input" name="notes" maxlength="500" placeholder="Ex.: exame de faixa, cerimônia de fim de ano"></label>
      <button class="btn full ${ok ? '' : ''}">${ok ? 'Confirmar graduação' : 'Graduar mesmo assim'}</button></form>`);
  const sel = $('[name=to_belt]', w);
  if (sel) sel.onchange = () => { $('#pv-belt', w).innerHTML = sel.value ? belt(sel.value, 0, true) : '<span class="muted small">faixa a definir</span>'; };
  $('#promo', w).onsubmit = async e => {
    e.preventDefault();
    const b = { ...formObj(e.target), kind, override: !ok };
    const d = await busy(e.target.querySelector('button'), () => api('POST', `/api/students/${s.id}/promote`, b), kind === 'grau' ? 'Grau registrado. Oss!' : 'Nova faixa registrada. Oss!');
    if (!d) return;
    detail = d; closeSheet(); await refresh(); render();
  };
}

// =====================================================================
// AULAS: chamadas e horários
// =====================================================================
let lessonsCache = null;
VIEWS.aulas = () => {
  const tab = onFreePlan() ? 'chamadas' : S.ui.aulasTab;
  if (tab === 'chamadas' && !lessonsCache) {
    api('GET', '/api/lessons').then(r => { lessonsCache = r; if (route()[0] === 'aulas') render(); }).catch(e => toast(e.message, 'error'));
  }
  let body = '';
  if (tab === 'agenda') body = agendaBody();   // web/agenda.js
  else if (tab === 'chamadas') {
    const todays = S.dashboard.todays;
    // Agenda: as aulas registradas agrupadas por dia, com a data numa coluna à esquerda.
    const days = [];
    for (const l of lessonsCache || []) { const d = days[days.length - 1]; if (d && d[0] === l.date) d[1].push(l); else days.push([l.date, [l]]); }
    body = `${todays.length ? `<div class="section-title"><h2>Hoje</h2></div><div class="list">${todaysSorted().map(c => slotRow(c, c === nextPending())).join('')}</div>` : ''}
      <div class="section-title"><h2>Últimas aulas</h2><span class="muted xs">60 dias</span></div>
      ${!lessonsCache ? '<div class="skeleton"></div>' : lessonsCache.length ? `<div class="agenda">${days.map(([d, arr]) => `<div class="agenda-day"><div class="agenda-date"><b>${pd(d).getDate()}</b><span>${WDS[pd(d).getDay()]}</span><span>${MONTHS[pd(d).getMonth()]}</span></div>
        <div class="list">${arr.map(l => `<button class="item lrow" data-act="lesson-open" data-id="${l.id}"><span class="slot-time"><b>${l.start_time}</b></span>
          <div class="grow"><b class="ellipsis" style="display:block">${esc(l.class_name || 'Aula avulsa')}${l.title ? `<span class="muted"> · ${esc(l.title)}</span>` : ''}</b><div class="muted xs">${onFreePlan() ? esc(l.instructor_name || '') : `${l.technique_ids.length} técnica${l.technique_ids.length === 1 ? '' : 's'}${l.instructor_name ? ` · ${esc(l.instructor_name)}` : ''}`}</div></div>
          <span class="l-count"><b class="num">${l.attendees}</b><span class="muted xs">${!l.attendees && l.roll_called === 0 ? 'sem chamada' : `aluno${l.attendees === 1 ? '' : 's'}`}</span></span></button>`).join('')}</div></div>`).join('')}</div>`
        : '<div class="card empty"><b>Nenhuma aula registrada</b>Faça a chamada para registrar quem treinou.</div>'}`;
  } else {
    // Grade semanal: uma coluna por dia no desktop; no mobile, só os dias com aula, empilhados.
    // Só a aula de hoje em andamento (ou a próxima) ganha destaque, pelo relógio da academia.
    const occ = Object.fromEntries(S.dashboard.occupancy.map(o => [o.class_id, o]));
    const wdToday = pd(S.today).getDay(), now = nowMin();
    const todayCls = S.classes.filter(c => c.active && c.weekday === wdToday).sort((a, b) => a.start_time.localeCompare(b.start_time));
    const live = todayCls.find(c => now >= hm(c.start_time) && now < hm(c.end_time)), soon = !live && todayCls.find(c => now < hm(c.start_time));
    body = `<div class="card tight tm-banner"><div><b class="small">Turmas, matrículas e eventos</b><div class="muted xs">Gerencie capacidade e lista de espera das turmas ou organize campeonatos e seminários.</div></div><div class="row" style="gap:6px;flex-wrap:wrap"><a class="btn ghost sm" href="#turmas">${I('users', 14)} Turmas</a><a class="btn ghost sm" href="#eventos">${I('medal', 14)} Eventos</a></div></div>` + (S.classes.length ? `<div class="week">${[1, 2, 3, 4, 5, 6, 0].map(w => {
      const arr = S.classes.filter(c => c.weekday === w).sort((a, b) => a.start_time.localeCompare(b.start_time));
      return `<div class="wcol ${arr.length ? '' : 'none'} ${w === wdToday ? 'today' : ''}"><div class="wcol-h">${cap(WD[w])}${w === wdToday ? '<span class="tag accent">hoje</span>' : ''}</div>
        ${arr.map(c => { const hl = c === live ? 'agora' : c === soon ? 'próxima' : ''; const capTxt = c.max_capacity != null ? `${c.enrolled_count || 0}/${c.max_capacity} vagas${c.waitlist_count ? ` · ${c.waitlist_count} esp.` : ''}` : (c.enrolled_count ? `${c.enrolled_count} matriculados` : ''); return `<button class="cls ${c.active ? '' : 'off'} ${hl ? 'now' : ''}" data-act="class-edit" data-id="${c.id}"><span class="cls-t num">${c.start_time}–${c.end_time}${hl ? ` <em>${hl}</em>` : ''}</span><b>${esc(c.name)}</b>
          <span class="muted xs">${classMeta(c)}${c.active ? '' : ' · desativado'}</span>
          ${capTxt ? `<span class="xs" style="color:${c.is_full ? 'var(--bad)' : 'var(--accent-fg)'}">${capTxt}</span>` : ''}
          <span class="cls-occ"><b class="num">${occ[c.id] ? n1(occ[c.id].avg) : '–'}</b> <span class="muted xs">alunos/aula</span></span></button>`; }).join('') || '<span class="wcol-none">Sem aula</span>'}</div>`;
    }).join('')}</div>`
      : '<div class="card empty"><b>Nenhum horário cadastrado</b>Cadastre a grade da academia (dia, horário, nível). A chamada já vem preenchida com a turma certa.</div>');
  }
  return {
    html: `<div class="top"><div><h1>${onFreePlan() ? 'Chamadas' : 'Agenda'}</h1>${onFreePlan() ? '' : '<div class="sub">Aulas da semana, chamada e horários</div>'}</div>
      ${tab === 'agenda' ? `<button class="btn sm" data-act="ag-new">${I('plus', 15)} Nova aula</button>` : tab === 'chamadas' ? `<button class="btn ghost sm" data-act="lesson-new" data-date="${S.today}">${I('plus', 15)} ${onFreePlan() ? 'Nova chamada avulsa' : 'Nova chamada'}</button>` : `<button class="btn ghost sm" data-act="class-edit">${I('plus', 15)} Novo horário</button>`}</div>
    <div class="tabs" role="tablist"><button data-act="aulas-tab" data-id="agenda" class="${tab === 'agenda' ? 'on' : ''}" role="tab" aria-selected="${tab === 'agenda'}">Agenda</button><button data-act="aulas-tab" data-id="chamadas" class="${tab === 'chamadas' ? 'on' : ''}" role="tab" aria-selected="${tab === 'chamadas'}">Chamadas</button><button data-act="aulas-tab" data-id="horarios" class="${tab === 'horarios' ? 'on' : ''}" role="tab" aria-selected="${tab === 'horarios'}">Horários <span class="muted num">${S.classes.length}</span></button></div>
    <div class="tab-body">${body}</div>`
  };
};

// ---------- Editor de chamada ----------
async function openLesson({ id, classId, date }) {
  let L;
  if (id) { L = await busy(null, () => api('GET', '/api/lessons/' + id)); if (!L) return; }
  else {
    const c = classId ? clsById(classId) : null;
    L = { id: null, class_id: c ? c.id : null, date: date || S.today, start_time: c ? c.start_time : '19:00', end_time: c ? c.end_time : '20:30', modality: c ? c.modality : 'gi', title: '', notes: '', roll_called: null, student_ids: [], technique_ids: [] };
  }
  S.ui.lesson = { ...L, student_ids: new Set(L.student_ids), technique_ids: new Set(L.technique_ids), q: '', tq: '' };
  renderLesson();
}

function renderLesson() {
  const L = S.ui.lesson, o = $('#overlay');
  const scroll = $('#lesson-screen') ? $('#lesson-screen').scrollTop : 0;
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  // Matriculados na turma aparecem primeiro na chamada (e podem ser marcados com 1 toque).
  const curCls = L.class_id ? clsById(L.class_id) : null;
  const enrolledSet = new Set(curCls && Array.isArray(curCls.enrolled_ids) ? curCls.enrolled_ids : []);
  const activeEnrolledCount = S.students.filter(s => s.status === 'ativo' && enrolledSet.has(s.id)).length;
  const pool = S.students.filter(s => s.status === 'ativo' || L.student_ids.has(s.id))
    .filter(s => !L.q || norm(s.name).includes(norm(L.q)) || norm(s.nickname).includes(norm(L.q)))
    .sort((a, b) => (L.student_ids.has(b.id) - L.student_ids.has(a.id)) || (enrolledSet.has(b.id) - enrolledSet.has(a.id)) || (b.metrics.weekly_avg - a.metrics.weekly_avg) || a.name.localeCompare(b.name));
  const techs = S.techniques.filter(t => t.active && (!L.tq || norm(t.name).includes(norm(L.tq)) || norm(t.category).includes(norm(L.tq))));
  o.innerHTML = `<div class="full-screen" id="lesson-screen"><div class="app">
    <div class="top"><button class="icon-btn" data-act="lesson-close" aria-label="Fechar">${I('left', 18)}</button><h1 style="font-size:20px">${L.id ? (canUndo(L.created_by, L.created_at) ? 'Editar chamada' : 'Chamada (só leitura)') : 'Chamada'}</h1>
      ${L.id && canUndo(L.created_by, L.created_at) ? `<button class="icon-btn" data-act="lesson-delete" aria-label="Excluir aula">${I('trash', 17)}</button>` : '<span style="width:38px"></span>'}</div>
    <div class="card form-grid">
      <label class="field full"><span>Horário</span><select class="input" id="ls-class"><option value="">Aula avulsa</option>${S.classes.filter(c => c.active || c.id === L.class_id).map(c => `<option value="${c.id}" ${c.id === L.class_id ? 'selected' : ''}>${WDS[c.weekday]} ${c.start_time} · ${esc(c.name)}</option>`).join('')}</select></label>
      <label class="field"><span>Data</span><input class="input" type="date" id="ls-date" value="${L.date}" max="${S.today}"></label>
      <label class="field"><span>Modalidade</span><select class="input" id="ls-mod">${Object.entries(MOD).map(([k, l]) => `<option value="${k}" ${L.modality === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field"><span>Início</span><input class="input" type="time" id="ls-start" value="${L.start_time}"></label>
      <label class="field"><span>Fim</span><input class="input" type="time" id="ls-end" value="${L.end_time}"></label>
      <label class="field full"><span>Tema da aula</span><input class="input" id="ls-title" maxlength="120" value="${esc(L.title || '')}" placeholder="Ex.: passagem de guarda aberta"></label>
    </div>
    <div class="section-title"><h2>Presença</h2><span class="tag accent" id="att-count">${L.student_ids.size} presente${L.student_ids.size === 1 ? '' : 's'}</span></div>
    ${activeEnrolledCount ? `<div class="ls-enr-bar"><span class="muted xs">${activeEnrolledCount} matriculado${activeEnrolledCount === 1 ? '' : 's'} nesta turma</span><button type="button" class="btn ghost sm" data-act="att-mark-enrolled">${I('check', 14)} Marcar matriculados</button></div>` : ''}
    <label class="field full row" id="ls-roll-row" style="gap:8px;margin-bottom:8px;${L.student_ids.size ? 'display:none' : ''}"><input type="checkbox" id="ls-roll" ${L.roll_called === 1 ? 'checked' : ''}> <span style="margin:0">Chamada feita: ninguém compareceu${L.id && L.roll_called == null ? ' <span class="muted xs">(chamada ainda não registrada)</span>' : ''}</span></label>
    <input class="input" id="ls-q" placeholder="Buscar aluno" value="${esc(L.q)}" style="margin-bottom:8px">
    <div class="list" id="att-list">${pool.map(s => `<button class="att ${L.student_ids.has(s.id) ? 'on' : ''}" data-act="att-toggle" data-id="${s.id}" aria-pressed="${L.student_ids.has(s.id)}">
      <span class="box">${I('check', 15)}</span><div class="grow"><b class="small">${esc(s.name)}</b><div class="row" style="gap:6px;margin-top:3px;flex-wrap:wrap">${belt(s.belt, s.degrees)}${enrolledSet.has(s.id) ? '<span class="tag accent">Matriculado</span>' : ''}<span class="muted xs">${n1(s.metrics.weekly_avg)}/sem</span></div></div></button>`).join('') || '<div class="empty">Nenhum aluno ativo encontrado. Cadastre alunos primeiro.</div>'}</div>
    ${onFreePlan() ? '<button class="btn ghost" data-paid-feature="Técnicas da aula">Técnicas · Plano pago</button>' : `<div class="section-title"><h2>Técnicas passadas</h2><span class="tag">${L.technique_ids.size}</span></div>
    ${L.technique_ids.size ? `<div class="chips" style="flex-wrap:wrap;margin-bottom:10px">${[...L.technique_ids].map(id => techById(id)).filter(Boolean).map(t => `<button class="chip on" data-act="tech-toggle" data-id="${t.id}">${esc(t.name)} ${I('x', 12)}</button>`).join('')}</div>` : ''}
    <input class="input" id="ls-tq" placeholder="Buscar técnica ou categoria" value="${esc(L.tq)}" style="margin-bottom:8px">
    <div class="list" style="max-height:320px;overflow:auto">${techs.map(t => `<button class="att ${L.technique_ids.has(t.id) ? 'on' : ''}" data-act="tech-toggle" data-id="${t.id}"><span class="box">${I('check', 15)}</span><div class="grow"><b class="small">${esc(t.name)}</b><div class="muted xs">${t.category} · ${cap(t.min_belt)}</div></div></button>`).join('')}</div>
    <label class="field" style="margin-top:12px"><span>Observações</span><textarea class="input" id="ls-notes" maxlength="2000" placeholder="Como foi a aula, quem precisa de atenção">${esc(L.notes || '')}</textarea></label>
    <p class="muted xs">Ao salvar, os alunos presentes passam a ter as técnicas da aula como “vistas em aula” (nível 1), sem rebaixar quem já tem nível maior.</p>`}
    <div class="sticky-bar">${!L.id || canUndo(L.created_by, L.created_at) ? `<button class="btn block" data-act="lesson-save">${I('check', 16)} Salvar chamada (${L.student_ids.size})</button>` : '<p class="muted small" style="margin:0;text-align:center">Só o administrador altera chamadas de outra pessoa ou com 7 dias ou mais.</p>'}</div>
  </div></div>`;
  $('#lesson-screen').scrollTop = scroll;
  const bind = (sel, key) => { const el = $(sel); el.oninput = el.onchange = () => { L[key] = el.value; }; };
  $('#ls-roll').onchange = e => { L.roll_called = e.target.checked ? 1 : 0; };
  bind('#ls-date', 'date'); bind('#ls-mod', 'modality'); bind('#ls-start', 'start_time'); bind('#ls-end', 'end_time'); bind('#ls-title', 'title'); if (!onFreePlan()) bind('#ls-notes', 'notes');
  $('#ls-class').onchange = e => { L.class_id = e.target.value || null; const c = clsById(L.class_id); if (c) { L.start_time = c.start_time; L.end_time = c.end_time; L.modality = c.modality; } renderLesson(); };
  const live = (sel, key) => { const el = $(sel); el.oninput = () => { L[key] = el.value; const pos = el.selectionStart; renderLesson(); const n = $(sel); n.focus(); n.setSelectionRange(pos, pos); }; };
  live('#ls-q', 'q'); if (!onFreePlan()) live('#ls-tq', 'tq');
}

async function saveLesson(btn) {
  const L = S.ui.lesson;
  if (!L.date) return toast('Informe a data.', 'error');
  if (!L.start_time || !L.end_time || L.end_time <= L.start_time) return toast('Confira o horário de início e fim.', 'error');
  if (!L.student_ids.size && L.roll_called !== 1 && !(await confirmBox('Salvar sem chamada?', 'Nenhum aluno foi marcado como presente, então a aula fica sem chamada e não entra na média de presença. Se a chamada foi feita e ninguém veio, marque "Chamada feita: ninguém compareceu".', 'Salvar', false))) return;
  const b = { class_id: L.class_id, date: L.date, start_time: L.start_time, end_time: L.end_time, modality: L.modality, title: L.title, ...(onFreePlan() ? {} : { notes: L.notes, technique_ids: [...L.technique_ids] }), roll_called: L.student_ids.size ? true : L.roll_called == null ? null : L.roll_called === 1, student_ids: [...L.student_ids] };
  const r = await busy(btn, () => L.id ? api('PUT', '/api/lessons/' + L.id, b) : api('POST', '/api/lessons', b), 'Chamada salva.');
  if (!r) return;
  $('#overlay').innerHTML = ''; S.ui.lesson = null; lessonsCache = null; detail = null;
  await refresh(); render();
}

function openClass(id) {
  const c = id ? clsById(id) : { weekday: 1, start_time: '19:00', end_time: '20:30', level: 'todos', modality: 'gi', active: 1, max_capacity: null };
  const curDur = (c.start_time && c.end_time && c.end_time > c.start_time) ? hm(c.end_time) - hm(c.start_time) : 90;
  const durOpts = [...new Set([30, 45, 60, 75, 90, 120, curDur])].filter(n => n >= 15 && n <= 360).sort((a, b) => a - b);
  const w = sheet(`${sheetHead(id ? 'Editar turma' : 'Nova turma')}<form id="cls" class="form-grid" novalidate>
    <label class="field full"><span>Nome da turma</span><input class="input" name="name" maxlength="60" value="${esc(c.name || '')}" placeholder="Ex.: Fundamentos, Avançada, Kids" autofocus required></label>
    <label class="field"><span>Dia da semana</span><select class="input" name="weekday">${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${+c.weekday === d ? 'selected' : ''}>${cap(WD[d])}</option>`).join('')}</select></label>
    <label class="field"><span>Nível</span><select class="input" name="level">${Object.entries(LEVEL).map(([k, l]) => `<option value="${k}" ${c.level === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Início</span><input class="input" type="time" name="start_time" value="${c.start_time}" required></label>
    <label class="field"><span>Fim</span><input class="input" type="time" name="end_time" value="${c.end_time}" required></label>
    <label class="field"><span>Duração</span><select class="input" name="duration_preset">${durOpts.map(n => `<option value="${n}" ${n === curDur ? 'selected' : ''}>${dur(n)}</option>`).join('')}<option value="">Personalizado</option></select></label>
    <label class="field"><span>Capacidade máxima</span><input class="input" type="number" name="max_capacity" min="1" max="500" inputmode="numeric" value="${c.max_capacity ?? ''}" placeholder="Sem limite"></label>
    <label class="field"><span>Modalidade</span><select class="input" name="modality">${Object.entries(MOD).map(([k, l]) => `<option value="${k}" ${c.modality === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Professor</span><select class="input" name="instructor_id"><option value="">–</option>${S.staff.filter(s => s.active).map(s => `<option value="${s.id}" ${c.instructor_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    ${!id ? `<div class="field full"><span>Repetir em outros dias (opcional)</span><div class="tm-days">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label class="tm-day-chk"><input type="checkbox" name="extra_days" value="${d}"><span>${WDS[d]}</span></label>`).join('')}</div></div>` : ''}
    ${id ? `<label class="field full row" style="gap:8px"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> <span style="margin:0">Turma ativa</span></label>` : ''}
    ${id ? `<a class="btn ghost full" href="#turma/${id}">${I('users', 15)} Matrículas e lista de espera (${c.enrolled_count || 0}${c.max_capacity != null ? `/${c.max_capacity}` : ''}) →</a>` : ''}
    <div class="err full" id="cls-err"></div>
    ${id && isAdmin() ? `<button type="button" class="btn danger" id="cls-del">${I('trash', 15)} Excluir</button>` : ''}<button class="btn ${id && isAdmin() ? '' : 'full'}">Salvar</button></form>`);
  const f = $('#cls', w);
  const syncEndFromDur = () => {
    const mins = +f.duration_preset.value;
    if (!mins || !f.start_time.value) return;
    const endM = hm(f.start_time.value) + mins;
    if (endM <= 23 * 60 + 59) f.end_time.value = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
  };
  const syncDurFromEnd = () => {
    if (!f.start_time.value || !f.end_time.value || f.end_time.value <= f.start_time.value) return;
    const mins = hm(f.end_time.value) - hm(f.start_time.value);
    f.duration_preset.value = [...f.duration_preset.options].some(o => +o.value === mins) ? String(mins) : '';
  };
  f.duration_preset.onchange = syncEndFromDur;
  f.start_time.onchange = () => { if (f.duration_preset.value) syncEndFromDur(); else syncDurFromEnd(); };
  f.end_time.onchange = syncDurFromEnd;
  f.onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target); b.weekday = +b.weekday; b.active = id ? !!e.target.active.checked : true;
    delete b.duration_preset; delete b.extra_days;
    b.max_capacity = b.max_capacity === '' || b.max_capacity == null ? null : Number(b.max_capacity);
    if (String(b.name).trim().length < 2) return $('#cls-err', w).textContent = 'Informe o nome da turma.';
    if (!b.start_time || !b.end_time || b.end_time <= b.start_time) return $('#cls-err', w).textContent = 'O fim precisa ser depois do início.';
    if (b.max_capacity !== null && (!Number.isInteger(b.max_capacity) || b.max_capacity < 1 || b.max_capacity > 500)) return $('#cls-err', w).textContent = 'Capacidade deve ser entre 1 e 500.';
    const extraDays = !id ? [...f.querySelectorAll('input[name=extra_days]:checked')].map(x => +x.value).filter(d => d !== b.weekday) : [];
    const days = [b.weekday, ...new Set(extraDays)];
    const btn = e.target.querySelector('button:not([type=button])');
    const r = await busy(btn, async () => {
      if (id) return api('PUT', '/api/classes/' + id, b);
      let last = null;
      for (const wd of days) last = await api('POST', '/api/classes', { ...b, weekday: wd });
      return last;
    }, days.length > 1 ? `${days.length} turmas salvas.` : 'Horário salvo.');
    if (!r) return;
    if (typeof TM !== 'undefined') { TM.list = null; TM.detail = null; }
    closeSheet(); await refresh(); render();
  };
  if (id && isAdmin()) $('#cls-del', w).onclick = async () => {
    w._onClose = null;
    if (!(await confirmBox('Excluir horário?', 'As aulas já registradas continuam no histórico como aulas avulsas. Para só pausar, desative.', 'Excluir'))) return;
    await busy(null, async () => { await api('DELETE', '/api/classes/' + id); if (typeof TM !== 'undefined') { TM.list = null; TM.detail = null; } if (route()[0] === 'turma' && route()[1] === id) location.hash = '#turmas'; await refresh(); render(); }, 'Horário excluído.');
  };
}

// =====================================================================
// TÉCNICAS
// =====================================================================
VIEWS.tecnicas = () => {
  const cat = S.ui.techCat, st = S.ui.techSt;
  const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const q = norm(S.ui.techQ);
  const list = S.techniques.filter(t => (!cat || t.category === cat)
    && (!st || (st === 'nunca' && t.active && !t.times_taught) || (st === 'avaliadas' && t.avg_level != null) || (st === 'off' && !t.active))
    && (!q || norm(t.name).includes(q) || norm(t.category).includes(q) || norm(t.description).includes(q)));
  const never = S.techniques.filter(t => t.active && !t.times_taught);
  const dots = d => `<span class="diff" title="Dificuldade ${d}/5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= d ? 'on' : ''}"></i>`).join('')}</span>`;
  return {
    html: `<div class="top"><div><h1>Técnicas</h1><div class="sub">${S.techniques.filter(t => t.active).length} no currículo · ${never.length} nunca ensinadas</div></div>${isAdmin() ? `<button class="btn ghost sm" data-act="tech-edit">${I('plus', 15)} Nova técnica</button>` : ''}</div>
    <div class="lib">
      <div class="chips lib-cats" role="group" aria-label="Categorias"><button class="chip ${!cat ? 'on' : ''}" data-act="tech-cat" data-id="">Todas <span class="muted">${S.techniques.length}</span></button>${CATS.map(c => `<button class="chip ${cat === c ? 'on' : ''}" data-act="tech-cat" data-id="${c}">${c} <span class="muted">${S.techniques.filter(t => t.category === c).length}</span></button>`).join('')}</div>
      <div class="lib-main">
        <div class="toolbar-r lib-tools"><label class="search">${I('search', 15)}<input class="input" id="tech-q" placeholder="Buscar técnica" value="${esc(S.ui.techQ)}" aria-label="Buscar técnica"></label>
          <select class="input" id="tech-st" aria-label="Filtrar por situação">${[['', 'Todas as situações'], ['nunca', 'Nunca ensinadas'], ['avaliadas', 'Com avaliação'], ['off', 'Desativadas']].map(([k, l]) => `<option value="${k}" ${st === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${ADULT.map(b => { const arr = list.filter(t => t.min_belt === b); return arr.length ? `<div class="section-title"><h2>${belt(b)} Currículo ${b}</h2><span class="muted xs num">${arr.length}</span></div>
          <div class="list">${arr.map(t => `<button class="item tlib ${t.active ? '' : 'off'}" data-act="tech-edit" data-id="${t.id}">
            <span class="tl-name"><b>${esc(t.name)}</b><span class="muted xs">${t.category}${t.active ? '' : ' · desativada'}</span></span>
            <span class="tl-diff">${dots(t.difficulty)}</span>
            <span class="tl-use xs">${t.times_taught ? `<span class="num">${t.times_taught}×</span> <span class="muted">· última ${sd(t.last_taught)}</span>` : '<span style="color:var(--warn)">nunca ensinada</span>'}</span>
            <span class="tl-lvl">${t.avg_level != null ? `<span class="bar thin"><i style="width:${pct(t.avg_level, 5)}%"></i></span><span class="num small">${n1(t.avg_level)}</span>` : '<span class="muted xs">sem avaliação</span>'}</span></button>`).join('')}</div>` : ''; }).join('') || '<div class="empty"><b>Nenhuma técnica encontrada</b>Mude a busca ou os filtros.</div>'}
      </div>
    </div>`,
    after() {
      const qi = $('#tech-q');
      qi.oninput = () => { S.ui.techQ = qi.value; const pos = qi.selectionStart; render(); const n = $('#tech-q'); n.focus(); n.setSelectionRange(pos, pos); };
      $('#tech-st').onchange = e => { S.ui.techSt = e.target.value; render(); };
    }
  };
};

function openTech(id) {
  const t = id ? techById(id) : { category: S.ui.techCat || 'Fundamentos', min_belt: 'branca', difficulty: 2, active: 1 };
  // Professor: folha limpa de consulta (sem inputs desabilitados). Administrador: formulário completo de edição.
  if (!isAdmin()) {
    const dots = `<span class="diff" title="Dificuldade ${t.difficulty}/5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= t.difficulty ? 'on' : ''}"></i>`).join('')}</span>`;
    sheet(`${sheetHead(esc(t.name || 'Técnica'))}<div id="tech-view">
      <div class="tech-ro-head">${belt(t.min_belt)}<span class="tag">${esc(t.category)}</span><span class="tag${t.active ? ' good' : ''}">${t.active ? 'No currículo' : 'Desativada'}</span><span class="muted xs">Dificuldade ${dots}</span></div>
      ${t.description ? `<p class="tech-ro-desc">${esc(t.description)}</p>` : '<p class="tech-ro-desc muted">Sem descrição cadastrada.</p>'}
      <div class="tech-ro-meta"><div><b>${t.times_taught || 0}×</b><span>vezes ensinada</span></div><div><b>${t.assessed || 0}</b><span>alunos avaliados</span></div><div><b>${t.proficient || 0}</b><span>com nível 3+</span></div></div>
      <p class="muted xs" style="margin:0">Só o administrador edita o catálogo de técnicas.</p></div>`);
    return;
  }
  const w = sheet(`${sheetHead(id ? 'Editar técnica' : 'Nova técnica')}<form id="tf" class="form-grid" novalidate>
    <label class="field full"><span>Nome</span><input class="input" name="name" maxlength="80" value="${esc(t.name || '')}" autofocus required></label>
    <label class="field"><span>Categoria</span><select class="input" name="category">${CATS.map(c => `<option ${t.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="field"><span>Currículo da faixa</span><select class="input" name="min_belt">${ADULT.map(b => `<option value="${b}" ${t.min_belt === b ? 'selected' : ''}>${cap(b)}</option>`).join('')}</select></label>
    <label class="field full"><span>Dificuldade (1 a 5)</span><div class="seg" id="tf-diff">${[1, 2, 3, 4, 5].map(i => `<button type="button" data-d="${i}" class="${+t.difficulty === i ? 'on' : ''}">${i}</button>`).join('')}</div></label>
    <label class="field full"><span>Descrição</span><textarea class="input" name="description" maxlength="500">${esc(t.description || '')}</textarea></label>
    ${id ? `<label class="field full row" style="gap:8px"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> <span style="margin:0">Faz parte do currículo (ativa)</span></label>
      <div class="full muted xs">${t.times_taught ? `Ensinada ${t.times_taught} vezes · ${t.assessed} aluno(s) avaliado(s) · ${t.proficient} com nível 3+` : 'Ainda não foi ensinada.'}</div>` : ''}
    <div class="err full" id="tf-err"></div>
    ${id && !t.times_taught && !t.assessed ? `<button type="button" class="btn danger" id="tf-del">${I('trash', 15)} Excluir</button>` : ''}<button class="btn ${id && !t.times_taught && !t.assessed ? '' : 'full'}">Salvar</button></form>`);
  let diff = +t.difficulty;
  $$('#tf-diff button', w).forEach(b => b.onclick = () => { diff = +b.dataset.d; $$('#tf-diff button', w).forEach(x => x.classList.toggle('on', x === b)); });
  $('#tf', w).onsubmit = async e => {
    e.preventDefault();
    const b = { ...formObj(e.target), difficulty: diff, active: id ? !!e.target.active.checked : true };
    if (String(b.name).trim().length < 2) return $('#tf-err', w).textContent = 'Informe o nome da técnica.';
    const r = await busy(e.target.querySelector('button:not([type=button])'), () => id ? api('PUT', '/api/techniques/' + id, b) : api('POST', '/api/techniques', b), 'Técnica salva.');
    if (!r) return; closeSheet(); await refresh(); render();
  };
  const del = $('#tf-del', w);
  if (del) del.onclick = async () => { w._onClose = null; if (!(await confirmBox('Excluir técnica?', 'Ela sai do catálogo.', 'Excluir'))) return; await busy(null, async () => { await api('DELETE', '/api/techniques/' + id); await refresh(); render(); }, 'Técnica excluída.'); };
}

// =====================================================================
// AJUSTES
// =====================================================================
async function endStaffSession(all) {
  if (all && !(await confirmBox('Sair de todos os aparelhos?', 'As sessões desta conta de equipe serão encerradas.', 'Sair'))) return;
  try {
    await api('POST', all ? '/api/logout-all' : '/api/logout');
  } catch (e) {
    if (e.status !== 401) { toast(e.message, 'error'); return; }
  }
  history.replaceState(null, '', location.pathname + '#entrar');
  location.reload();
}

VIEWS.conta = () => ({
  html: `<div class="top"><div><h1>Minha conta</h1><div class="sub">Sessão da equipe</div></div></div>
    <form id="free-password" class="card form-grid">
      <label class="field"><span>Senha atual</span><input class="input" type="password" name="current" autocomplete="current-password" required></label>
      <label class="field"><span>Nova senha</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="10" required></label>
      <button class="btn full">Trocar senha</button>
    </form><div class="stack"><a class="btn ghost" href="/aluno/">Abrir Portal do Aluno</a><button class="btn ghost" data-act="logout">Trocar conta</button><button class="btn ghost" data-act="logout-all">Sair de todos os aparelhos</button></div>`,
  after() {
    $('#free-password').onsubmit = async e => {
      e.preventDefault();
      const form = e.currentTarget;
      if (await busy(form.querySelector('button'), () => api('PUT', '/api/me/password', formObj(form)), 'Senha alterada.')) form.reset();
    };
  }
});

VIEWS.ajustes = () => {
  const adm = isAdmin();
  return {
    html: `<div class="top"><div><h1>Ajustes</h1><div class="sub">${esc(S.me.name)} · ${S.me.role === 'admin' ? 'Administrador' : 'Professor'}</div></div><button class="icon-btn" data-act="logout" aria-label="Sair">${I('logout', 18)}</button></div>
    ${adm ? `<form id="acad" class="card row" novalidate><label class="field grow"><span>Nome da academia</span><input class="input" name="academy_name" maxlength="80" value="${esc(S.settings.academy_name || '')}"></label><button class="btn" style="align-self:flex-end">Salvar</button></form>
    ${adm ? `<label class="card row" id="terms-toggle">${I('check', 20)}<span class="grow"><b>Termo de Responsabilidade e PAR-Q no Portal</b><span class="muted xs" style="display:block">Exigir o aceite no primeiro acesso (aluno ou responsável). Fica registrado na ficha do aluno.</span></span><input type="checkbox" id="terms-required" ${S.settings.portal_terms_required === '1' ? 'checked' : ''} aria-label="Exigir o termo no Portal"></label>` : ''}
    <a class="card row stk-entry ig-entry" href="#inteligencia">${I('list', 20)}<span class="grow"><b>Dashboard gerencial e inteligência</b><span class="muted xs" style="display:block">Indicadores executivos, retenção, frequência, turmas, funil comercial, eventos e relatórios CSV</span></span>${I('right', 16)}</a>` : ''}
    ${adm ? `<a class="card row fin-entry" href="#financeiro">${I('money', 20)}<span class="grow"><b>Financeiro</b><span class="muted xs" style="display:block">Planos, mensalidades, pagamentos, inadimplência, despesas e fluxo de caixa</span></span>${I('right', 18)}</a>` : ''}
    <a class="card row stk-entry tm-entry" href="#turmas">${I('users', 20)}<span class="grow"><b>Turmas e matrículas</b><span class="muted xs" style="display:block">Capacidade máxima, vagas disponíveis, alunos matriculados e lista de espera</span></span>${I('right', 16)}</a>
    <a class="card row stk-entry ev-entry" href="#eventos">${I('medal', 20)}<span class="grow"><b>Eventos e campeonatos</b><span class="muted xs" style="display:block">Campeonatos, seminários, categorias, inscrições, presença e pódios</span></span>${I('right', 16)}</a>
    <a class="card row stk-entry cm-entry" href="#comunicacao">${I('send', 20)}<span class="grow"><b>Comunicação e automações</b><span class="muted xs" style="display:block">Comunicados segmentados, agendamentos, caixa interna, regras automáticas e canais</span></span>${I('right', 16)}</a>
    <a class="card row stk-entry" href="#estoque">${I('box', 20)}<span class="grow"><b>Produtos e estoque</b><span class="muted xs" style="display:block">Quimonos, faixas e materiais: saldos, entradas, saídas e entregas aos alunos</span></span>${I('right', 16)}</a>
    <a class="card row stk-entry grd-entry" href="#graduacao">${I('medal', 20)}<span class="grow"><b>Graduação por modalidade</b><span class="muted xs" style="display:block">Sistemas de faixas de cada modalidade, promoções, avaliações técnicas e indicadores</span></span>${I('right', 16)}</a>
    <div class="section-title"><h2>Critérios de graduação</h2>${adm ? '' : '<span class="muted xs">consulta · só o administrador edita</span>'}</div>
    ${adm ? `<form id="rules" class="card" novalidate><div class="table-wrap"><table class="rules"><thead><tr><th>Faixa</th><th>Meses entre graus</th><th>Aulas entre graus</th><th>Meses na faixa</th><th>Aulas na faixa</th><th>Currículo %</th><th>Idade p/ próxima</th></tr></thead>
      <tbody>${BELTS.map(b => { const r = S.rules.find(x => x.belt === b); const black = b === 'preta'; const inp = (k, v) => `<td><input class="input" name="${b}.${k}" inputmode="decimal" value="${v ?? ''}" ${!(black && k !== 'degree_months' && k !== 'degree_classes') ? '' : 'disabled'} aria-label="${k} ${b}"></td>`;
        return `<tr><td><span class="row" style="gap:8px">${belt(b)} ${cap(b)}</span></td>${inp('degree_months', r.degree_months)}${inp('degree_classes', r.degree_classes)}${inp('belt_months', r.belt_months)}${inp('belt_classes', r.belt_classes)}${inp('curriculum_pct', r.curriculum_pct)}${inp('next_min_age', r.next_min_age)}</tr>`; }).join('')}</tbody></table></div>
      <p class="muted xs">Padrões: tempo mínimo na faixa azul (24 meses), roxa (18) e marrom (12) e idades mínimas (azul/roxa 16, marrom 18, preta 19; amarela 7, laranja 10, verde 13) seguem o Sistema Geral de Graduação da IBJJF. Meses e aulas entre graus e o % de currículo são escolha da academia. “Currículo %” é a parcela das técnicas até a faixa atual com nível 3 (executa sozinho) ou mais.</p>
      <button class="btn">Salvar critérios</button></form>`
      : `<div class="card" id="rules-ro"><div class="table-wrap"><table class="rules rules-ro"><thead><tr><th>Faixa</th><th>Meses/grau</th><th>Aulas/grau</th><th>Meses na faixa</th><th>Aulas na faixa</th><th>Currículo %</th><th>Idade mín.</th></tr></thead>
      <tbody>${BELTS.map(b => { const r = S.rules.find(x => x.belt === b); const cell = (v, suf = '') => v == null || v === '' ? '<td class="num empty-val">—</td>' : `<td class="num">${String(v).replace('.', ',')}${suf}</td>`;
        return `<tr><td><span class="row" style="gap:8px">${belt(b)} <b>${cap(b)}</b></span></td>${cell(r.degree_months)}${cell(r.degree_classes)}${cell(r.belt_months)}${cell(r.belt_classes)}${cell(r.curriculum_pct, '%')}${cell(r.next_min_age)}</tr>`; }).join('')}</tbody></table></div>
      <p class="muted xs" style="margin-bottom:0">Padrões de tempo mínimo e idade seguem o Sistema Geral de Graduação da IBJJF. Somente o administrador pode alterar estes critérios.</p></div>`}
    <div class="section-title"><h2>Níveis calculados</h2></div>
    <div class="card small"><b>Experiência</b> (aulas registradas + meses de experiência anterior × 8): ${S.labels.experience.map(([n, l]) => `${l} ${n}+`).join(' · ')}<hr class="sep">
      <b>Aprendizado</b> (média do nível 0–5 nas técnicas do currículo até a faixa do aluno): ${S.labels.learning.map(([n, l]) => `${l} ${n}%+`).join(' · ')}<hr class="sep">
      <b>Dificuldade do aluno</b>: técnica vista em 2 ou mais aulas e ainda com nível 2 ou menos. <b>Sem treinar</b>: aluno ativo sem presença há ${crmRiskDays()} dias ou mais (limite em Alunos › Acompanhamento › Retenção).</div>
    ${adm ? `<div class="section-title"><h2>Equipe</h2><button class="link" data-act="staff-edit">+ Adicionar</button></div>
      <div class="list">${S.staff.map(p => `<button class="item" data-act="staff-edit" data-id="${p.id}" style="${p.active ? '' : 'opacity:.5'}"><div class="avatar">${esc(initials(p.name))}</div><div class="grow"><b class="small">${esc(p.name)}</b><div class="muted xs">${esc(p.email || '')} · ${p.role === 'admin' ? 'Administrador' : 'Professor'}${p.active ? '' : ' · sem acesso'}</div></div>${p.belt ? belt(p.belt) : ''}</button>`).join('')}</div>`
      : `<div class="section-title"><h2>Equipe</h2><button class="link" data-act="staff-edit">+ Adicionar professor</button></div>
      <div class="list" id="staff-ro">${S.staff.map(p => `<div class="item" style="${p.active ? '' : 'opacity:.5'}"><div class="avatar">${esc(initials(p.name))}</div><div class="grow"><b class="small">${esc(p.name)}</b><div class="muted xs">${p.role === 'admin' ? 'Administrador' : 'Professor'}${p.active ? '' : ' · sem acesso'}</div></div>${p.belt ? belt(p.belt) : ''}</div>`).join('')}</div>
      <p class="muted xs">Você pode cadastrar professores. Cadastrar administradores, editar, trocar função ou senha e desativar acessos é com o administrador.</p>`}
    <div class="section-title"><h2>Minha conta</h2></div>
    <form id="pw" class="card form-grid" novalidate><label class="field"><span>Senha atual</span><input class="input" type="password" name="current" autocomplete="current-password"></label>
      <label class="field"><span>Nova senha</span><input class="input" type="password" name="password" autocomplete="new-password" minlength="10"></label><button class="btn ghost full">Trocar senha</button></form>
    <div class="row" style="flex-wrap:wrap">${adm ? `<a class="btn ghost grow" href="/api/export/alunos.csv" download>${I('download', 16)} Exportar alunos (CSV)</a>` : ''}<button class="btn ghost grow" data-act="logout">${I('logout', 16)} Sair</button></div>`,
    after() {
      if (adm) {
        const tt = $('#terms-required'); if (tt) tt.onchange = async () => { const on = tt.checked; try { await api('PUT', '/api/settings/terms', { required: on }); S.settings.portal_terms_required = on ? '1' : '0'; toast(on ? 'Termo exigido no primeiro acesso ao Portal.' : 'Termo não é mais exigido no Portal.', 'success'); } catch (e) { tt.checked = !on; toast(e.message, 'error'); } };
        $('#acad').onsubmit = async e => { e.preventDefault(); const r = await busy(e.target.querySelector('button'), () => api('PUT', '/api/settings', formObj(e.target)), 'Nome salvo.'); if (r) { await refresh(); render(); } };
        $('#rules').onsubmit = async e => {
          e.preventDefault();
          const rules = BELTS.map(b => { const o = { belt: b }; for (const k of ['degree_months', 'degree_classes', 'belt_months', 'belt_classes', 'curriculum_pct', 'next_min_age']) { const el = e.target.elements[`${b}.${k}`]; o[k] = el && !el.disabled && el.value !== '' ? Number(el.value.replace(',', '.')) : null; } return o; });
          const r = await busy(e.target.querySelector('button'), () => api('PUT', '/api/rules', { rules }), 'Critérios salvos. Os alunos foram recalculados.');
          if (r) { await refresh(); render(); }
        };
      }
      $('#pw').onsubmit = async e => {
        e.preventDefault(); const b = formObj(e.target);
        if (String(b.password).length < 10) return toast('A nova senha precisa ter pelo menos 10 caracteres.', 'error');
        if (await busy(e.target.querySelector('button'), () => api('PUT', '/api/me/password', b), 'Senha alterada.')) e.target.reset();
      };
    }
  };
};

// Administrador: cadastra e edita (função, senha, acesso). Professor: só cadastra professor; não edita ninguém (a API também
// recusa: POST com função administrador e qualquer PUT são 403) e não vê e-mails da equipe.
function openStaff(id) {
  const adm = isAdmin();
  if (id && !adm) return;
  const p = id ? S.staff.find(x => x.id === id) : { role: 'professor', active: 1 };
  const w = sheet(`${sheetHead(id ? 'Editar acesso' : 'Novo professor')}<form id="sf" class="form-grid" novalidate>
    <label class="field full"><span>Nome</span><input class="input" name="name" maxlength="80" value="${esc(p.name || '')}" autofocus required></label>
    ${id ? '' : '<label class="field full"><span>E-mail (login)</span><input class="input" type="email" name="email" required></label>'}
    ${adm ? `<label class="field"><span>Função</span><select class="input" name="role"><option value="professor" ${p.role === 'professor' ? 'selected' : ''}>Professor</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>Administrador</option></select></label>`
      : '<input type="hidden" name="role" value="professor"><div class="field"><span>Função</span><div class="input" aria-readonly="true">Professor</div></div>'}
    <label class="field"><span>Faixa</span><select class="input" name="belt"><option value="">–</option>${BELTS.map(b => `<option value="${b}" ${p.belt === b ? 'selected' : ''}>${cap(b)}</option>`).join('')}</select></label>
    <label class="field full"><span>${id ? 'Nova senha (deixe em branco para manter)' : 'Senha inicial (mín. 10)'}</span><input class="input" type="text" name="password" autocomplete="new-password"></label>
    ${id ? `<label class="field full row" style="gap:8px"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> <span style="margin:0">Pode acessar o sistema</span></label>` : ''}
    <div class="err full" id="sf-err"></div><button class="btn full">Salvar</button></form>`);
  $('#sf', w).onsubmit = async e => {
    e.preventDefault();
    const b = formObj(e.target); if (id) b.active = !!e.target.active.checked; if (!b.password) delete b.password;
    if (!id && String(b.password || '').length < 10) return $('#sf-err', w).textContent = 'Defina uma senha inicial com pelo menos 10 caracteres.';
    const r = await busy(e.target.querySelector('button'), () => id ? api('PUT', '/api/staff/' + id, b) : api('POST', '/api/staff', b), 'Acesso salvo.');
    if (!r) return; closeSheet(); await refresh(); render();
  };
}

// ---------- Acesso ao portal (aba "Portal" da ficha) ----------
// A situação vem do servidor a cada abertura da aba. O acesso nasce só do convite por LINK (72h, uso único) da Gestão de Convites
// (convites.js, só administrador); o convite por código foi desativado. O link aparece uma vez, no modal da emissão.
let portalInfo = null;   // { sid, data }
const PORTAL_STATE = { sem_acesso: ['Sem acesso', ''], convite_pendente: ['Convite pendente', ''], ativo: ['Ativo', 'good'], bloqueado: ['Bloqueado', 'warn'] };
const PORTAL_WHY = {
  conta_inativa: 'conta desativada', sem_vinculo: 'sem aluno vinculado', aluno_inativo: 'aluno inativo',
  idade_desconhecida: 'falta a data de nascimento do aluno', politica_etaria_pendente: 'conta própria de menor de 18 anos ainda não liberada'
};
const portalTag = st => { const [l, c] = PORTAL_STATE[st] || [st, '']; return `<span class="tag ${c}">${l}</span>`; };
const portalWhen = iso => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
function loadPortal(sid) {
  api('GET', `/api/students/${sid}/portal`).then(d => { portalInfo = { sid, data: d }; if (route()[1] === sid && S.ui.detailTab === 'portal') render(); })
    .catch(e => { if (e.status !== 401) toast(e.message, 'error'); });
}
function portalPanel(s) {
  if (!portalInfo || portalInfo.sid !== s.id) { loadPortal(s.id); return '<div class="skeleton" style="height:120px"></div>'; }
  const d = portalInfo.data, canInvite = isAdmin() && !!(window.TatameConvites && window.TatameConvites.openQuickModal);
  const acc = d.accounts.map(a => `<div class="item"><div class="grow"><b class="small">${esc(a.name)}</b> ${portalTag(a.state)}
      <div class="muted xs">${a.relation === 'self' ? 'Conta do próprio aluno' : 'Responsável'} · ${esc(a.email)}</div>
      <div class="muted xs">${a.state === 'ativo' && a.last_login_at ? `Último acesso ${ld(a.last_login_at.slice(0, 10))}` : ''}${a.motivo ? `Bloqueado: ${esc(PORTAL_WHY[a.motivo] || a.motivo)}` : ''}</div>
      <div class="row" style="margin-top:8px;flex-wrap:wrap;gap:6px">
        ${canInvite && a.activated_at ? `<button class="btn ghost sm" data-act="portal-recovery" data-email="${esc(a.email)}" data-kind="${a.kind}">Nova senha (link de 72h)</button>` : ''}
        ${a.can_revoke_link ? `<button class="btn ghost sm" data-act="portal-revoke-link" data-id="${a.link_id}">Desvincular</button>` : ''}
        ${a.can_revoke_account ? `<button class="btn ghost sm" data-act="portal-revoke-account" data-id="${a.account_id}">Desativar conta</button>` : ''}</div></div></div>`).join('');
  const links = (d.link_invites || []).map(i => `<div class="item"><div class="grow"><b class="small">${esc(i.name || i.email)}</b> <span class="tag">Convite por link pendente</span>
      <div class="muted xs">${i.target_role === 'guardian' ? 'Responsável' : 'Conta do próprio aluno'} · ${esc(i.email)} · válido até ${portalWhen(i.expires_at)}</div></div></div>`).join('');
  return `<div class="card"><div class="row between"><h3 style="margin:0">Acesso ao portal</h3>${portalTag(d.state)}</div>
      <p class="muted xs" style="margin-bottom:0">O aluno ou o responsável recebe um <b>link de convite</b> (uso único, válido por 72 horas) e cria a própria senha ao abri-lo. Não há cadastro público: o acesso só nasce do convite.</p>
    <div class="list">${acc || links ? acc + links : '<div class="empty">Nenhuma conta do portal vinculada a este aluno.</div>'}</div>
    ${canInvite ? `<div class="row" style="margin-top:12px;flex-wrap:wrap;gap:8px">
      ${d.self_invite.allowed ? '<button class="btn grow" data-act="portal-invite" data-kind="student">Convidar o aluno (link 72h)</button>' : ''}
      ${d.guardian_invite.allowed ? '<button class="btn ghost grow" data-act="portal-invite" data-kind="guardian">Convidar responsável (link 72h)</button>' : ''}</div>`
      : '<p class="muted xs" style="margin:12px 0 0">Os convites do portal são emitidos pelo administrador, na Gestão de convites.</p>'}
    ${canInvite && !d.self_invite.allowed && d.self_invite.motivo ? `<p class="muted xs">Conta própria indisponível: ${esc(PORTAL_WHY[d.self_invite.motivo] || d.self_invite.motivo)}.</p>` : ''}`;
}
// Emissão pelo fluxo de link (convites.js): o modal já vem com o aluno e o perfil escolhidos. Ao emitir, a aba Portal recarrega.
function openPortalInvite(kind) {
  const s = detail && detail.student; if (!s || !window.TatameConvites) return;
  window.TatameConvites.openQuickModal({ mode: 'entry', targetRole: kind === 'guardian' ? 'guardian' : 'student', studentId: s.id,
    email: kind === 'guardian' ? '' : (s.email || ''), name: kind === 'guardian' ? '' : s.name });
}
document.addEventListener('tatame:invite-issued', () => { if (portalInfo && route()[0] === 'aluno' && S.ui.detailTab === 'portal') loadPortal(portalInfo.sid); });

// =====================================================================
// DIÁRIO DE AULAS (equipe)
// =====================================================================
// O professor registra o que foi trabalhado numa aula já gravada. Publicado, o registro aparece no Portal SÓ para os alunos com
// presença naquela aula (regra do servidor). Rascunho fica só na equipe. Nada aqui sai das observações internas da aula.
let jList = null, jEdit = null;   // jList = { off, data }; jEdit = { id, data, mov: [], tech: Set, q }
const J_STATE = { none: ['Sem registro', ''], draft: ['Rascunho', 'warn'], pub: ['Publicado', 'good'] };
const jStateOf = it => !it.journal ? 'none' : it.journal.published ? 'pub' : 'draft';
const jRange = off => { const to = addDaysStr(S.today, -30 * off), from = addDaysStr(to, -29); return { from, to }; };
function addDaysStr(s, n) { const d = pd(s); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
VIEWS.diario = id => id ? journalEditor(id) : journalList();
function journalList() {
  const off = jList ? jList.off : 0;
  if (!jList || !jList.data) {
    const { from, to } = jRange(off); jList = { off, data: null };
    api('GET', `/api/journal?from=${from}&to=${to}`).then(d => { if (jList && jList.off === off) { jList.data = d; if (route()[0] === 'diario' && !route()[1]) render(); } }).catch(e => toast(e.message, 'error'));
    return { html: `<div class="top"><div><h1>Diário de aulas</h1></div></div><div class="skeleton" style="height:90px"></div><div class="skeleton"></div><div class="skeleton"></div>` };
  }
  const d = jList.data, f = S.ui.jFilter || 'todas';
  const n = { none: 0, draft: 0, pub: 0 }; d.items.forEach(i => n[jStateOf(i)]++);
  const items = d.items.filter(i => f === 'todas' || jStateOf(i) === f);
  const byDay = new Map(); items.forEach(i => { if (!byDay.has(i.date)) byDay.set(i.date, []); byDay.get(i.date).push(i); });
  return { html: `<div class="top"><div><h1>Diário de aulas</h1><p class="muted" style="margin:4px 0 0">O que foi trabalhado em cada aula. Publicado, aparece no Portal só para os alunos presentes.</p></div></div>
    <div class="j-stats">
      <div class="j-stat"><b>${d.items.length}</b><span>aulas no período</span></div>
      <div class="j-stat good"><b>${n.pub}</b><span>publicadas</span></div>
      <div class="j-stat warn"><b>${n.draft}</b><span>rascunhos</span></div>
      <div class="j-stat"><b>${n.none}</b><span>sem registro</span></div></div>
    <div class="j-bar"><div class="chips">${[['todas', 'Todas'], ['none', 'Sem registro'], ['draft', 'Rascunhos'], ['pub', 'Publicadas']].map(([k, l]) => `<button class="chip ${f === k ? 'on' : ''}" data-act="j-filter" data-id="${k}">${l}</button>`).join('')}</div>
      <div class="j-range"><button class="btn ghost sm" data-act="j-range" data-d="1" ${off >= 2 ? 'disabled' : ''} aria-label="30 dias anteriores">${I('left', 15)}</button>
        <span class="small">${sd(d.from)} – ${sd(d.to)}</span>
        <button class="btn ghost sm" data-act="j-range" data-d="-1" ${off <= 0 ? 'disabled' : ''} aria-label="30 dias seguintes">${I('right', 15)}</button></div></div>
    ${byDay.size ? [...byDay.entries()].map(([day, arr]) => `<div class="section-title"><h2>${WDS[pd(day).getDay()]}, ${sd(day)}</h2></div>
      <div class="list">${arr.map(i => { const st = jStateOf(i), [lab, cls] = J_STATE[st]; return `<a class="item j-item" href="#diario/${i.id}">
        <div class="j-time"><b>${esc(i.start_time)}</b><small>${esc(i.end_time)}</small></div>
        <div class="grow"><b class="small">${esc(i.name)}</b><div class="muted xs">${i.instructor ? esc(i.instructor) + ' · ' : ''}${i.present} presente${i.present === 1 ? '' : 's'}</div></div>
        <span class="tag ${cls}">${lab}</span><span class="j-go">${i.can_edit ? (st === 'none' ? 'Escrever' : 'Editar') : 'Ver'}</span></a>`; }).join('')}</div>`).join('')
      : `<div class="card empty" style="margin-top:20px"><b>${d.items.length ? 'Nenhuma aula neste filtro' : 'Nenhuma aula gravada no período'}</b>${d.items.length ? 'Troque o filtro acima.' : 'As aulas aparecem aqui depois que a chamada é registrada na Agenda.'}</div>`}` };
}
function journalEditor(id) {
  if (!jEdit || jEdit.id !== id) {
    jEdit = { id, data: null };
    api('GET', `/api/lessons/${id}/journal`).then(d => {
      if (!jEdit || jEdit.id !== id) return;
      const j = d.journal;
      jEdit = { id, data: d, mov: j ? [...j.movements] : [], tech: new Set(j ? j.technique_ids : d.lesson_technique_ids), suggested: !j && d.lesson_technique_ids.length > 0, q: '', dirty: false };
      if (route()[1] === id) render();
    }).catch(e => { toast(e.message, 'error'); location.hash = 'diario'; });
    return { html: `<div class="skeleton" style="height:130px;margin-top:20px"></div><div class="skeleton" style="height:260px"></div>` };
  }
  if (!jEdit.data) return { html: `<div class="skeleton" style="height:130px;margin-top:20px"></div>` };
  const { lesson: l, journal: j, can_edit: ce } = jEdit.data, ro = !ce;
  const techs = S.techniques.filter(t => t.active || jEdit.tech.has(t.id));
  const chosen = techs.filter(t => jEdit.tech.has(t.id));
  const q = (jEdit.q || '').toLowerCase();
  const found = q.length >= 2 ? techs.filter(t => !jEdit.tech.has(t.id) && t.name.toLowerCase().includes(q)).slice(0, 8) : [];
  const st = j ? (j.published ? 'pub' : 'draft') : 'none';
  return { html: `<div class="top crumbs"><a class="back" href="#diario">${I('left', 16)} Diário</a><span class="tag ${J_STATE[st][1]}">${J_STATE[st][0]}</span></div>
    <div class="j-head card"><div class="j-date"><b>${pd(l.date).getDate()}</b><span>${MONTHS[pd(l.date).getMonth()]}</span></div>
      <div class="grow"><h1 class="j-title">${esc(l.name)}</h1><div class="muted small">${WDS[pd(l.date).getDay()]}, ${ld(l.date)} · ${esc(l.start_time)}–${esc(l.end_time)}${l.instructor ? ' · ' + esc(l.instructor) : ''}</div>
        <div class="j-vis">${I('users', 15)} ${l.present} aluno${l.present === 1 ? '' : 's'} presente${l.present === 1 ? '' : 's'} · ${st === 'pub' ? 'veem este registro no Portal' : 'verão este registro quando ele for publicado'}</div></div></div>
    ${ro ? `<div class="card j-ro"><b>Somente leitura.</b> Escreve o diário o professor da aula ou quem a registrou; depois de salvo, edita quem escreveu (por 7 dias) ou o administrador.</div>` : ''}
    <form id="j-form" class="j-form" novalidate>
      <section class="card"><label class="field full"><span class="j-lab">Conteúdo da aula <em>obrigatório</em></span>
        <textarea class="input" name="content" maxlength="4000" rows="5" placeholder="O que foi trabalhado: aquecimento, posições, drills, rola…" ${ro ? 'readonly' : ''}>${esc(j?.content || '')}</textarea></label>
        <label class="field full" style="margin-top:14px"><span class="j-lab">Objetivo da aula</span>
        <input class="input" name="objective" maxlength="600" placeholder="Ex.: passar a guarda mantendo a postura" value="${esc(j?.objective || '')}" ${ro ? 'readonly' : ''}></label></section>
      <section class="card"><div class="j-lab">Técnicas do catálogo ${jEdit.suggested ? '<em class="sug">sugeridas pela chamada</em>' : ''}</div>
        <div class="j-chips">${chosen.map(t => `<span class="j-chip tech">${esc(t.name)}<small>${esc(t.category)}</small>${ro ? '' : `<button type="button" data-act="j-tech" data-id="${t.id}" aria-label="Remover ${esc(t.name)}">×</button>`}</span>`).join('') || '<span class="muted xs">Nenhuma técnica escolhida.</span>'}</div>
        ${ro ? '' : `<input class="input" id="j-q" placeholder="Buscar técnica para adicionar…" value="${esc(jEdit.q || '')}" autocomplete="off">
        ${found.length ? `<div class="j-found">${found.map(t => `<button type="button" class="j-opt" data-act="j-tech" data-id="${t.id}"><b>${esc(t.name)}</b><span>${esc(t.category)} · ${cap(t.min_belt)}</span></button>`).join('')}</div>` : q.length >= 2 ? '<div class="muted xs" style="margin-top:6px">Nada encontrado no catálogo.</div>' : ''}`}
        <div class="j-lab" style="margin-top:16px">Movimentos e detalhes</div>
        <div class="j-chips">${jEdit.mov.map((m, i) => `<span class="j-chip">${esc(m)}${ro ? '' : `<button type="button" data-act="j-mov-del" data-i="${i}" aria-label="Remover">×</button>`}</span>`).join('') || '<span class="muted xs">Nenhum movimento.</span>'}</div>
        ${ro ? '' : `<div class="row" style="gap:8px"><input class="input" id="j-mov" maxlength="80" placeholder="Ex.: pegada na lapela, giro de quadril (Enter adiciona)"><button type="button" class="btn ghost" data-act="j-mov-add">Adicionar</button></div>`}</section>
      <section class="card"><label class="field full"><span class="j-lab">Orientações e recomendações</span>
        <textarea class="input" name="guidance" maxlength="2000" rows="3" placeholder="O que o aluno pode revisar, treinar ou observar até a próxima aula" ${ro ? 'readonly' : ''}>${esc(j?.guidance || '')}</textarea></label>
        <p class="muted xs" style="margin:10px 0 0">${I('alert', 13)} Tudo nesta página é escrito <b>para os alunos</b>. Observações internas da aula continuam na Agenda e nunca vão para o Portal.</p></section>
      ${ro ? '' : `<div class="j-actions"><div class="err" id="j-err"></div>
        <button type="submit" class="btn ghost" data-pub="0">${I('edit', 16)} Salvar rascunho</button>
        <button type="submit" class="btn" data-pub="1">${I('check', 16)} ${st === 'pub' ? 'Salvar e manter publicado' : 'Publicar para os alunos'}</button></div>`}
    </form>`,
    after() {
      if (ro) return;
      const f = $('#j-form'), sync = () => { jEdit.form = { content: f.content.value, objective: f.objective.value, guidance: f.guidance.value }; };
      if (jEdit.form) { f.content.value = jEdit.form.content; f.objective.value = jEdit.form.objective; f.guidance.value = jEdit.form.guidance; }
      f.addEventListener('input', sync);
      const qi = $('#j-q'); qi.oninput = () => { sync(); jEdit.q = qi.value; const p = qi.selectionStart; render(); const n = $('#j-q'); n.focus(); n.setSelectionRange(p, p); };
      $('#j-mov').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ACT['j-mov-add'](); } };
      f.onsubmit = async e => {
        e.preventDefault(); sync();
        const pub = e.submitter ? e.submitter.dataset.pub === '1' : false;
        if (f.content.value.trim().length < 3) return $('#j-err').textContent = 'Escreva o conteúdo da aula (pelo menos 3 caracteres).';
        const b = { content: f.content.value, objective: f.objective.value, guidance: f.guidance.value, movements: jEdit.mov, technique_ids: [...jEdit.tech], published: pub };
        const r = await busy(e.submitter, () => api('PUT', `/api/lessons/${jEdit.id}/journal`, b), pub ? 'Publicado. Os alunos presentes já podem ver.' : 'Rascunho salvo. Só a equipe vê.');
        if (!r) return;
        jEdit = { id: jEdit.id, data: r, mov: [...r.journal.movements], tech: new Set(r.journal.technique_ids), suggested: false, q: '' }; jList = null; render();
      };
    }
  };
}

// =====================================================================
// Ações
// =====================================================================
// Inativar (V12) = PUT com o cadastro COMPLETO lido agora do servidor, trocando só a situação. O PUT de aluno trata campo
// ausente como vazio (mandar só { status } apagaria apelido, telefone, observações...). As datas de graduação e as aulas
// anteriores ao sistema ficam de fora de propósito: ausentes, o servidor as mantém como estão.
const STUDENT_PUT_FIELDS = ['name', 'nickname', 'birth_date', 'sex', 'phone', 'email', 'start_date', 'prior_months', 'weight_kg', 'goals', 'notes'];
// =====================================================================
// P3-3: exclusão segura de aluno (Política A+). Contrato em docs/exclusao-de-alunos.md.
// 1. GET /api/students/:id/delete-preview: bloqueios (histórico oficial) ou o que será removido junto, e um preview_token.
// 2. Bloqueado: mostra os motivos reais e oferece inativar (o caminho de sempre). Permitido: lista o que sai, destaca tarefas
//    abertas e contas do Portal, e só libera "Excluir" com o nome do aluno redigitado.
// 3. DELETE com { preview_token }. 409 preview_stale (algo mudou desde a prévia): nova prévia e nova confirmação, nunca repete
//    sozinho. 409 de histórico: volta para a tela de bloqueio com o motivo do servidor. Nada aqui decide regra: a API decide.
// =====================================================================
const DEL_ROWS = [
  ['checkins', n => plural(n, 'pedido de check-in não confirmado', 'pedidos de check-in não confirmados')],
  ['crm_interactions', n => plural(n, 'interação do acompanhamento (CRM)', 'interações do acompanhamento (CRM)')],
  ['crm_tasks_open', n => plural(n, 'tarefa aberta', 'tarefas abertas'), 'warn'],
  ['crm_tasks_done', n => plural(n, 'tarefa concluída', 'tarefas concluídas')],
  ['portal_links', n => plural(n, 'vínculo com o Portal do Aluno', 'vínculos com o Portal do Aluno')],
  ['portal_accounts_delete', n => plural(n, 'conta do Portal sem outro aluno (é excluída)', 'contas do Portal sem outro aluno (são excluídas)'), 'warn'],
  ['portal_sessions', n => plural(n, 'sessão aberta no Portal (é encerrada)', 'sessões abertas no Portal (são encerradas)')],
  ['portal_invites', n => plural(n, 'convite do Portal', 'convites do Portal')],
  ['crm_referrals', n => plural(n, 'indicação de interessado (o interessado fica, sem o indicador)', 'indicações de interessados (os interessados ficam, sem o indicador)')],
  ['student_instructors', n => plural(n, 'professor responsável desvinculado', 'professores responsáveis desvinculados')]
];
// Nome redigitado: sem diferença de espaços nem de maiúsculas; acentos contam (é o nome como está no cadastro).
const delNameKey = v => String(v || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
// Exclusão concorrente: outro administrador pode ter excluído o aluno. Um 404 só vira "o aluno não existe mais" depois de
// confirmado pela ficha (GET /api/students/:id também 404); qualquer outra resposta (aluno ainda existe, rota inexistente,
// erro de rede) continua sendo erro. Nunca é tratado como exclusão feita por esta pessoa e nunca repete o DELETE.
async function studentGone(id) {
  try { await api('GET', '/api/students/' + id); return false; }
  catch (e) { return e.status === 404 ? true : null; }
}
async function studentGoneExit() {
  closeSheet(); toast('Este aluno não existe mais: provavelmente foi excluído por outra pessoa. A lista foi atualizada.');
  detail = null; await refresh(); location.hash = 'alunos';
}
async function openStudentDelete(id, btn) {
  const s = stuById(id) || (detail && detail.student && detail.student.id === id ? detail.student : null);
  if (btn) btn.classList.add('loading');
  let pv = null;
  try { pv = await api('GET', `/api/students/${id}/delete-preview`); }
  catch (e) {
    if (e.status === 401) return;
    if (e.status === 404 && await studentGone(id)) return studentGoneExit();
    toast(e.message || 'Erro inesperado.', 'error');
  } finally { if (btn) btn.classList.remove('loading'); }
  if (pv) studentDeleteSheet(id, s, pv);
}
function studentDeleteBlocked(id, s, blockers, msg) {
  const inactive = s && s.status === 'inativo';
  const w = sheet(`${sheetHead('Exclusão não permitida')}
    <p class="small" style="margin:0 0 12px">${esc(msg || 'Este aluno tem histórico oficial e não pode ser excluído.')}</p>
    ${blockers && blockers.length ? `<div class="list" id="del-blockers" aria-label="Motivos do bloqueio">${blockers.map(b => `<div class="item"><div class="grow small">${esc(b.message)}</div><span class="tag">${b.count}</span></div>`).join('')}</div>` : ''}
    <p class="muted small" style="margin:4px 0 18px">${inactive ? 'O aluno já está inativo: o histórico fica guardado e ele não aparece nas listas de ativos.' : 'Inativar tira o aluno das listas de ativos e das novas chamadas, guarda todo o histórico e dá para reativar depois em Situação.'}</p>
    <div class="row"><button class="btn ghost grow" data-x="no">${inactive ? 'Fechar' : 'Cancelar'}</button>${inactive ? '' : '<button class="btn grow" data-x="inactivate">Inativar</button>'}</div>`);
  w.querySelector('[data-x=no]').onclick = () => closeSheet();
  const ia = w.querySelector('[data-x=inactivate]');
  if (ia) ia.onclick = async () => { closeSheet(); await inactivateStudent(id); };
}
function studentDeleteSheet(id, s, pv, notice = '') {
  if (!pv.allowed) return studentDeleteBlocked(id, s, pv.blockers, notice || (pv.blockers.length ? 'Este aluno tem registros oficiais que ficam no histórico:' : ''));
  const name = (s && s.name) || '';
  const c = pv.counts || {};
  const rows = DEL_ROWS.filter(([k]) => c[k] > 0);
  const kept = c.portal_accounts_preserve > 0 ? `<p class="muted xs" style="margin:6px 0 0">${plural(c.portal_accounts_preserve, 'conta de responsável continua', 'contas de responsável continuam')} no Portal, com os outros alunos vinculados.</p>` : '';
  const w = sheet(`${sheetHead('Excluir aluno')}
    ${notice ? `<p class="small" role="status" id="del-notice" style="margin:0 0 12px;color:var(--warn)">${esc(notice)}</p>` : ''}
    <p class="small" style="margin:0 0 12px">O cadastro de <b>${esc(name)}</b> será apagado definitivamente. Não há presenças, graduações, avaliações nem outro histórico oficial.</p>
    ${rows.length ? `<p class="muted xs" style="margin:0 0 4px">Também serão removidos:</p>
      <div class="list" id="del-effects">${rows.map(([k, label, tone]) => `<div class="item" data-k="${k}"><div class="grow small">${esc(label(c[k]))}</div>${tone ? '<span class="tag warn">atenção</span>' : ''}</div>`).join('')}</div>${kept}`
      : '<p class="muted small" id="del-effects-none" style="margin:0 0 12px">Nenhum outro registro será removido.</p>'}
    ${c.crm_tasks_open > 0 ? `<p class="small" style="margin:6px 0 0;color:var(--warn)">${plural(c.crm_tasks_open, 'tarefa aberta deixará', 'tarefas abertas deixarão')} de aparecer para quem é responsável.</p>` : ''}
    <form id="del-form" novalidate style="margin-top:16px">
      <label class="field"><span>Para confirmar, digite o nome do aluno: <b>${esc(name)}</b></span>
        <input class="input" name="confirm_name" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus aria-describedby="del-err"></label>
      <div class="err" id="del-err" role="alert"></div>
      <div class="row" style="margin-top:14px"><button type="button" class="btn ghost grow" data-x="no">Cancelar</button>
        <button type="submit" class="btn danger grow" id="del-ok" disabled aria-disabled="true">Excluir definitivamente</button></div>
    </form>`);
  const f = $('#del-form', w), inp = f.elements.namedItem('confirm_name'), ok = $('#del-ok', w), err = $('#del-err', w);
  const matches = () => !!name && delNameKey(inp.value) === delNameKey(name);
  inp.oninput = () => { err.textContent = ''; const m = matches(); ok.disabled = !m; ok.setAttribute('aria-disabled', String(!m)); };
  w.querySelector('[data-x=no]').onclick = () => closeSheet();
  let sending = false;
  f.onsubmit = async e => {
    e.preventDefault();
    if (sending) return;
    if (!matches()) { err.textContent = 'O nome digitado não confere com o cadastro.'; inp.focus(); return; }
    sending = true; ok.disabled = true; ok.classList.add('loading');
    try {
      await api('DELETE', '/api/students/' + id, { preview_token: pv.preview_token });
      w._onClose = null; closeSheet(); toast('Aluno excluído.', 'success');
      detail = null; await refresh(); location.hash = 'alunos';
    } catch (x) {
      sending = false; ok.classList.remove('loading');
      if (x.status === 401) return;
      if (x.status === 404) {
        const gone = await studentGone(id);
        if (gone) return studentGoneExit();
        ok.disabled = !matches(); err.textContent = x.message || 'Erro inesperado.'; return;
      }
      if (x.status === 409 || x.status === 400) {
        // Algo mudou desde a prévia (preview_stale), a prévia ficou inválida (400) ou surgiu histórico (409): nova prévia, nova confirmação.
        const stale = x.status === 400 || (x.data && x.data.code === 'preview_stale');
        let fresh = null; try { fresh = await api('GET', `/api/students/${id}/delete-preview`); }
        catch (y) { if (y.status === 401) return; if (y.status === 404 && await studentGone(id)) return studentGoneExit(); }
        if (!fresh) { ok.disabled = !matches(); err.textContent = x.message + ' Não foi possível carregar a prévia nova; tente de novo.'; return; }
        if (!fresh.allowed) { detail = null; return studentDeleteBlocked(id, s, fresh.blockers, x.message); }
        return studentDeleteSheet(id, s, fresh, stale ? 'Os registros deste aluno mudaram desde a prévia. Confira a lista atualizada e confirme de novo.' : x.message);
      }
      // 403, falha de rede e demais erros: a mensagem fica na própria folha, nada é repetido sozinho.
      ok.disabled = !matches(); err.textContent = x.message || 'Erro inesperado.';
    }
  };
}
async function inactivateStudent(id) {
  const d = await busy(null, async () => {
    const cur = (await api('GET', '/api/students/' + id)).student;
    return api('PUT', '/api/students/' + id, { ...Object.fromEntries(STUDENT_PUT_FIELDS.map(k => [k, cur[k] ?? null])), status: 'inativo' });
  }, 'Aluno inativado. O histórico foi preservado.');
  if (!d) return;
  detail = d; await refresh(); render();
}

const ACT = {
  'close-sheet': () => closeSheet(),
  'logout-all': () => endStaffSession(true),
  'more-menu': () => openMoreMenu(),
  reload: () => location.reload(),
  'filter-ready': () => { S.ui.stuFilter = 'aptos'; },
  'filter-risk': () => { S.ui.stuFilter = 'risco'; },
  'stu-filter': el => { S.ui.stuFilter = el.dataset.id; render(); },
  'alunos-tab': el => { location.hash = el.dataset.id; },
  'student-new': () => { const w = sheet(`${sheetHead('Novo aluno')}${studentForm(null)}`); w.querySelector('#stu-form').classList.remove('card'); bindStudentForm(null); },
  'student-delete': el => openStudentDelete(el.dataset.id, el),
  'student-inactivate': async el => {
    if (!(await confirmBox('Inativar aluno?', 'O aluno sai das listas de ativos e das novas chamadas. Presenças, graduações e avaliações continuam guardadas, e dá para reativar depois em Situação.', 'Inativar', false))) return;
    await inactivateStudent(el.dataset.id);
  },
  'detail-tab': el => { S.ui.detailTab = el.dataset.id; if (el.dataset.id === 'portal') portalInfo = null; render(); },
  'j-filter': el => { S.ui.jFilter = el.dataset.id; render(); },
  'j-range': el => { const off = Math.max(0, Math.min(2, (jList ? jList.off : 0) + Number(el.dataset.d))); jList = { off, data: null }; render(); },
  'j-tech': el => { const id = Number(el.dataset.id); if (jEdit.tech.has(id)) jEdit.tech.delete(id); else { jEdit.tech.add(id); jEdit.q = ''; } jEdit.suggested = false; render(); },
  'j-mov-del': el => { jEdit.mov.splice(Number(el.dataset.i), 1); render(); },
  'j-mov-add': () => { const i = $('#j-mov'); const v = (i ? i.value : '').trim().slice(0, 80); if (!v) return; if (jEdit.mov.length >= 20) return toast('Até 20 movimentos por aula.', 'error'); jEdit.mov.push(v); render(); const n = $('#j-mov'); if (n) n.focus(); },
  'portal-invite': el => openPortalInvite(el.dataset.kind),
  'portal-recovery': el => window.TatameConvites && window.TatameConvites.openQuickModal({ mode: 'recovery', targetRole: el.dataset.kind === 'guardian' ? 'guardian' : 'student', email: el.dataset.email }),
  'portal-revoke-link': async el => {
    if (!(await confirmBox('Desvincular do portal?', 'Esta conta deixa de ver este aluno na hora. Se não sobrar nenhum aluno vinculado, as sessões da conta são encerradas.', 'Desvincular'))) return;
    if (await busy(null, () => api('POST', `/api/portal/links/${el.dataset.id}/revoke`), 'Vínculo revogado.')) loadPortal(portalInfo.sid);
  },
  'portal-revoke-account': async el => {
    if (!(await confirmBox('Desativar conta do portal?', 'A conta perde o acesso a todos os alunos, as sessões são encerradas e o convite pendente deixa de valer.', 'Desativar'))) return;
    if (await busy(null, () => api('POST', `/api/portal/accounts/${el.dataset.id}/revoke`), 'Conta do portal desativada.')) loadPortal(portalInfo.sid);
  },
  'skill-filter': el => { S.ui.skillFilter = el.dataset.id; render(); },
  'skill-set': async el => {
    const tid = +el.dataset.tid, level = +el.dataset.l, sid = detail.student.id;
    const row = el.closest('.lvl'); $$('button', row).forEach(b => { b.classList.toggle('on', b === el); b.setAttribute('aria-checked', b === el); });
    try { detail = await api('PUT', `/api/students/${sid}/skills`, { technique_id: tid, level }); refresh().then(() => { if (route()[1] === sid) render(); }); }
    catch (e) { toast(e.message, 'error'); render(); }
  },
  promote: el => openPromote(el.dataset.kind),
  'promo-undo': async el => {
    if (!(await confirmBox('Desfazer graduação?', 'O aluno volta para a faixa e os graus anteriores, com as datas anteriores.', 'Desfazer'))) return;
    const d = await busy(null, () => api('DELETE', '/api/promotions/' + el.dataset.id), 'Graduação desfeita.');
    if (d) { detail = d; await refresh(); render(); }
  },
  'aulas-tab': el => { S.ui.aulasTab = el.dataset.id; render(); },
  'lesson-new': el => openLesson({ classId: el.dataset.class, date: el.dataset.date }),
  'lesson-open': el => openLesson({ id: el.dataset.id }),
  'lesson-close': () => { $('#overlay').innerHTML = ''; S.ui.lesson = null; },
  'lesson-save': el => saveLesson(el),
  'lesson-delete': async () => {
    const L = S.ui.lesson;
    if (!(await confirmBox('Excluir aula?', 'A presença e as técnicas desta aula serão apagadas. Avaliações de técnicas dos alunos continuam.', 'Excluir'))) return;
    await busy(null, async () => { await api('DELETE', '/api/lessons/' + L.id); $('#overlay').innerHTML = ''; S.ui.lesson = null; lessonsCache = null; detail = null; await refresh(); render(); }, 'Aula excluída.');
  },
  'att-toggle': el => {
    const L = S.ui.lesson, id = el.dataset.id;
    if (L.student_ids.has(id)) L.student_ids.delete(id); else L.student_ids.add(id);
    const on = L.student_ids.has(id); el.classList.toggle('on', on); el.setAttribute('aria-pressed', on);
    const n = L.student_ids.size; $('#ls-roll-row').style.display = n ? 'none' : ''; $('#att-count').textContent = `${n} presente${n === 1 ? '' : 's'}`;
    const save = $('[data-act=lesson-save]'); if (save) save.innerHTML = `${I('check', 16)} Salvar chamada (${n})`;
  },
  'att-mark-enrolled': () => {
    const L = S.ui.lesson, c = L && L.class_id ? clsById(L.class_id) : null;
    if (!L || !c || !Array.isArray(c.enrolled_ids)) return;
    const activeIds = new Set(S.students.filter(s => s.status === 'ativo').map(s => s.id));
    for (const sid of c.enrolled_ids) if (activeIds.has(sid)) L.student_ids.add(sid);
    renderLesson();
  },
  'tech-toggle': el => { const L = S.ui.lesson, id = +el.dataset.id; if (L.technique_ids.has(id)) L.technique_ids.delete(id); else L.technique_ids.add(id); renderLesson(); },
  'class-edit': el => openClass(el.dataset.id),
  'tech-cat': el => { S.ui.techCat = el.dataset.id; render(); },
  'tech-edit': el => openTech(el.dataset.id ? +el.dataset.id : null),
  'staff-edit': el => openStaff(el.dataset.id),
  logout: async () => {
    if (!(await confirmBox('Sair?', 'Você precisará da senha para entrar de novo.', 'Sair', false))) return;
    await api('POST', '/api/logout').catch(() => {}); S.loaded = false; S.academyInfo = null; detail = null; lessonsCache = null; history.replaceState(null, '', location.pathname); renderLogin();
  }
};
document.addEventListener('click', e => {
  if (onFreePlan()) {
    const link = e.target.closest('a[href^="#"]');
    const targetRoute = link?.getAttribute('href').slice(1).split('/')[0];
    const paid = e.target.closest('[data-paid-feature], [data-act="detail-tab"], [data-act="aulas-tab"], [data-act="alunos-tab"]');
    const { act, id, paidFeature } = paid?.dataset || {};
    const blockedTab = (act === 'detail-tab' && !['dados', 'presencas'].includes(id))
      || (act === 'aulas-tab' && id !== 'chamadas') || (act === 'alunos-tab' && id !== 'alunos');
    if ((targetRoute && !freeRoutes.has(targetRoute)) || blockedTab || paidFeature) {
      e.preventDefault();
      showPaidFeature(paidFeature || (blockedTab ? paid.textContent.trim() : link.textContent.trim()));
      return;
    }
  }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACT[el.dataset.act];
  if (!fn) return;
  if (el.tagName !== 'A') e.preventDefault();
  fn(el, e);
});
window.addEventListener('hashchange', () => {
  closeSheet();
  if (onFreePlan() && !freeRoutes.has(route()[0])) return render();
  crmOnNav();   // CRM-05: tarefas voltam do servidor ao trocar de tela (web/crm.js)
  stkOnNav();   // EST-01: produto e materiais voltam do servidor (web/estoque.js)
  grdOnNav();   // GRD-01: a evolução do aluno volta do servidor (web/graduacao.js)
  tmOnNav();    // Turmas e matrículas (web/turmas.js)
  evOnNav();    // Eventos e campeonatos (web/eventos.js)
  if (typeof igOnNav === 'function') igOnNav();
  if (typeof cmOnNav === 'function') cmOnNav();   // Comunicação e automações (web/comunicacao.js)
  finOnNav();   // FIN-01: financeiro do aluno volta do servidor (web/financeiro.js)
  if (typeof subOnNav === 'function') subOnNav();   // Plano e Assinatura SaaS (web/assinatura.js)
  const [r, id] = route();
  // nextTab: quem abriu a ficha pediu uma aba (ex.: a inadimplência abre direto em Financeiro); senão, Graduação.
  if (r === 'aluno' && (!detail || detail.student.id !== id)) { S.ui.detailTab = S.ui.nextTab || (onFreePlan() ? 'dados' : 'geral'); S.ui.nextTab = null; detail = null; }
  S.ui.nextTab = null;
  if (r === 'aulas') lessonsCache = null;
  if (r === 'diario') { jList = null; jEdit = null; }
  render(); window.scrollTo(0, 0);
});

// =====================================================================
// Início
// =====================================================================
async function start() {
  if (['#entrar', '#criar-academia'].includes(location.hash)) history.replaceState(null, '', '#painel');
  renderShell();
  $('#main').innerHTML = '<div class="skeleton" style="height:60px"></div><div class="skeleton" style="height:150px"></div><div class="skeleton"></div>';
  try { await refresh(); render(); }
  catch (e) { if (e.status !== 401) $('#main').innerHTML = `<div class="card empty" style="margin-top:40px"><b>Não foi possível carregar</b>${esc(e.message)}<div style="margin-top:14px"><button class="btn" data-act="reload">Tentar de novo</button></div></div>`; }
}
(async function init() {
  try {
    const st = await fetch('/api/status').then(r => r.json());
    S.academy = st.academy_name; S.setupCode = st.setup_code_required;
    if (st.setup_needed) return renderLogin('', true);
    const me = await fetch('/api/me', { credentials: 'same-origin' });
    if (me.status === 401) return renderLogin();
    await start();
  } catch { $('#root').innerHTML = '<div class="auth"><div class="auth-box card"><h2 style="margin-top:0">Sem conexão</h2><p class="muted">Não foi possível falar com o servidor. Verifique sua internet e recarregue.</p></div></div>'; }
})();

// ---------- Linhas roláveis (abas e chips): avisam quando há mais itens para o lado ----------
// Só visual: marca .ov-r / .ov-l quando a linha transborda (a borda esmaece em app.css). Telas dos módulos chegam depois
// (innerHTML assíncrono), por isso um MutationObserver; rAF evita trabalho repetido no mesmo quadro.
const SCROLL_ROWS = '.tabs, .chips, .dp-tabs, .ax-seg, .table-wrap, .tk-table-wrap';
function markScrollRows() {
  for (const el of document.querySelectorAll(SCROLL_ROWS)) {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle('ov-r', max > 2 && el.scrollLeft < max - 2);
    el.classList.toggle('ov-l', max > 2 && el.scrollLeft > 2);
  }
}
let scrollRowsRaf = 0;
const markScrollRowsSoon = () => { cancelAnimationFrame(scrollRowsRaf); scrollRowsRaf = requestAnimationFrame(markScrollRows); };
new MutationObserver(markScrollRowsSoon).observe(document.body, { childList: true, subtree: true });
addEventListener('resize', markScrollRowsSoon);
document.addEventListener('scroll', e => { if (e.target instanceof Element && e.target.matches(SCROLL_ROWS)) markScrollRowsSoon(); }, true);
