// Portal do Aluno: casca, navegação e entrada (P5). Sessão própria (cookie tatame_pid, HttpOnly, só /api/portal): este arquivo
// nunca lê nem grava cookie, e nunca guarda senha ou código de convite (nem em memória depois do envio, nem no navegador).
// Do armazenamento local só sai o id do aluno escolhido pelo responsável, e ele é sempre conferido contra /api/portal/me.
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initials = n => String(n || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '·';
  const root = $('#root');
  const store = { get: k => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} } };

  // Estado: só o que a API devolveu. me = { account: { name, kind }, students: [{ id, name }] }.
  const S = { academy: '', me: null, sid: null, notice: null };

  // ---------- API ----------
  class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  async function api(method, path, body) {
    let r;
    try {
      r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw new ApiError(0, 'Sem conexão. Verifique sua internet e tente de novo.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, data.error || 'Algo deu errado. Tente de novo.');
    return data;
  }
  // Chamada autenticada: 401 = sessão encerrada (expirou, saiu de outro aparelho, acesso revogado ou regra de acesso).
  async function authed(method, path, body) {
    try { return await api(method, path, body); }
    catch (e) { if (e.status === 401) endSession('Sua sessão terminou. Entre novamente para continuar.'); throw e; }
  }
  function endSession(msg) {
    S.me = null; S.sid = null; store.set('tp-sid', null);
    S.notice = msg ? { kind: 'info', text: msg } : null;
    go('entrar');
  }

  // ---------- roteamento (hash: funciona sem configuração no servidor) ----------
  const PUBLIC = ['entrar', 'ativar'];
  const route = () => (location.hash.replace(/^#\/?/, '') || '').split('/')[0];
  const go = r => { if (route() !== r) location.hash = '#/' + r; else render(); };
  window.addEventListener('hashchange', render);

  // ---------- ícones ----------
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON = {
    inicio: svg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>'),
    agenda: svg('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'),
    presenca: svg('<path d="M20 6 9 17l-5-5"/>'),
    progresso: svg('<path d="M3 17h18M6 17V11M11 17V7M16 17v-4M21 17V9"/>'),
    perfil: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>')
  };

  // ---------- telas autenticadas: registro pronto para a P6 (início, agenda) e a P7 (presença, progresso, perfil) ----------
  // Cada tela recebe { student, me, api: authed } e devolve HTML (ou uma Promise). O aluno vem SEMPRE da lista de /api/portal/me.
  const soon = (title, text, icon) => `<div class="card soon"><div class="ico">${ICON[icon]}</div><h2>${title}</h2><p>${text}</p></div>`;
  const VIEWS = {
    inicio: { label: 'Início', title: c => `Olá, ${esc(c.me.account.name.split(' ')[0])}`, sub: c => c.me.students.length > 1 ? `Vendo: ${esc(c.student.name)}` : 'Seu treino em um lugar só.',
      render: () => soon('Seu resumo chega em breve', 'Próximas aulas, frequência e progresso da faixa vão aparecer aqui.', 'inicio') },
    agenda: { label: 'Agenda', title: () => 'Agenda', sub: () => 'Aulas da academia e as suas presenças.',
      render: () => soon('Agenda em preparação', 'Você vai ver os horários das próximas semanas, cancelamentos e feriados.', 'agenda') },
    presenca: { label: 'Presença', title: () => 'Presença', sub: () => 'Seu histórico de aulas.',
      render: () => soon('Histórico em preparação', 'A lista das aulas em que você esteve vai aparecer aqui.', 'presenca') },
    progresso: { label: 'Progresso', title: () => 'Progresso', sub: () => 'Faixa, graus e o caminho até a próxima graduação.',
      render: () => soon('Progresso em preparação', 'Critérios da próxima graduação e seu histórico de faixas.', 'progresso') },
    perfil: { label: 'Perfil', title: () => 'Perfil', sub: () => 'Sua conta no portal.', render: profileView }
  };
  const NAV = ['inicio', 'agenda', 'presenca', 'progresso', 'perfil'];

  function profileView(c) {
    const kind = c.me.account.kind === 'guardian' ? 'Responsável' : 'Aluno';
    return `<div class="card"><h2>Conta</h2><div class="rows">
        <div class="row-kv"><span>Nome</span><b>${esc(c.me.account.name)}</b></div>
        <div class="row-kv"><span>Tipo de conta</span><b>${kind}</b></div>
        <div class="row-kv"><span>${c.me.students.length > 1 ? 'Alunos vinculados' : 'Aluno'}</span><b>${c.me.students.map(s => esc(s.name)).join('<br>')}</b></div></div></div>
      <div class="card"><h2>Sessão</h2><p class="hint" style="margin-bottom:14px">Esqueceu a senha? Peça à academia um novo convite: ele serve para criar outra senha.</p>
        <div class="stack"><button class="btn ghost" data-act="logout">Sair</button>
        <button class="btn ghost" data-act="logout-all">Sair de todos os aparelhos</button></div></div>`;
  }

  // ---------- renderização ----------
  async function render() {
    const r = route();
    if (PUBLIC.includes(r)) { if (S.me) return go('inicio'); return r === 'ativar' ? renderActivate() : renderLogin(); }
    if (!S.me) return go('entrar');
    if (!VIEWS[r]) return go('inicio');
    renderShell(r);
  }

  function authFrame(inner) {
    root.innerHTML = `<div class="auth"><div class="auth-top"><div class="brand"><span class="mark" aria-hidden="true">T</span>
        <div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div></div>
      <div class="auth-main">${inner}</div>
      <p class="auth-foot">Portal do Aluno. O acesso é liberado pela academia; não há cadastro aberto.</p></div>`;
  }
  const noticeHtml = () => { const n = S.notice; S.notice = null; return n ? `<div class="alert ${n.kind}" role="status">${esc(n.text)}</div>` : ''; };
  const pwField = (name, label, ac, extra = '') => `<label class="field"><span>${label}</span><div class="input-wrap">
      <input class="input" type="password" name="${name}" autocomplete="${ac}" required ${extra}>
      <button type="button" class="peek" data-act="peek" aria-label="Mostrar senha">Mostrar</button></div></label>`;

  function renderLogin() {
    document.title = 'Entrar · Portal do Aluno';
    authFrame(`<h1>Seu treino, <em>na palma da mão.</em></h1><p class="lead">Entre com o e-mail e a senha do portal.</p>
      ${noticeHtml()}<div id="err"></div>
      <form class="form" id="f-login" novalidate>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="email" autocomplete="username" inputmode="email" required autofocus></label>
        ${pwField('password', 'Senha', 'current-password')}
        <button class="btn" type="submit">Entrar</button></form>
      <p class="switch">Recebeu um convite da academia? <a class="link-btn" href="#/ativar">Ativar acesso</a></p>
      <p class="switch" style="margin-top:6px"><span class="hint">Esqueceu a senha? Peça um novo convite à academia.</span></p>`);
    $('#f-login').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const email = f.email.value.trim(), password = f.password.value;
      if (!email || !password) return showErr('Informe o e-mail e a senha.');
      await submitting(f, async () => {
        try { await api('POST', '/api/portal/login', { email, password }); f.reset(); await enter(); }
        catch (err) { f.password.value = ''; showErr(err.status === 403 ? blockedMsg(err) : err.message); f.password.focus(); }
      });
    };
  }

  function renderActivate() {
    document.title = 'Ativar acesso · Portal do Aluno';
    authFrame(`<h1>Ative seu <em>acesso.</em></h1><p class="lead">Use o e-mail cadastrado na academia e o código do convite. Depois, crie sua senha.</p>
      ${noticeHtml()}<div id="err"></div>
      <form class="form" id="f-act" novalidate>
        <label class="field"><span>E-mail</span><input class="input" type="email" name="email" autocomplete="username" inputmode="email" required autofocus></label>
        <label class="field"><span>Código do convite</span><input class="input code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X" required></label>
        <p class="hint">O código vale uma única vez, por 72 horas.</p>
        ${pwField('password', 'Crie uma senha', 'new-password', 'minlength="10" maxlength="128"')}
        ${pwField('confirm', 'Repita a senha', 'new-password', 'maxlength="128"')}
        <p class="hint">De 10 a 128 caracteres. Evite senhas óbvias e não use seu e-mail ou nome.</p>
        <button class="btn" type="submit">Ativar e entrar</button></form>
      <p class="switch">Já ativou? <a class="link-btn" href="#/entrar">Entrar</a></p>`);
    $('#f-act').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const email = f.email.value.trim(), code = f.code.value.trim(), password = f.password.value, confirm = f.confirm.value;
      if (!email || !code || !password) return showErr('Preencha e-mail, código e senha.');
      if (password.length < 10) return showErr('A senha precisa ter pelo menos 10 caracteres.');
      if (password !== confirm) return showErr('As senhas não conferem.');
      await submitting(f, async () => {
        try {
          const r = await api('POST', '/api/portal/activate', { email, code, password, password_confirm: confirm });
          f.reset();   // o código e a senha somem do formulário assim que o servidor aceita
          S.notice = { kind: 'ok', text: r.recuperacao ? 'Senha nova criada. As outras sessões foram encerradas.' : 'Acesso ativado. Bem-vindo ao portal!' };
          await enter();
        } catch (err) { f.password.value = ''; f.confirm.value = ''; showErr(err.status === 403 ? blockedMsg(err) : err.message); }
      });
    };
  }
  // 403 = a conta existe e a credencial confere, mas a regra de acesso barra (conta desativada, sem vínculo, política etária).
  const blockedMsg = err => err.message || 'O acesso ao portal não está disponível para esta conta. Fale com a academia.';
  function showErr(msg) { const el = $('#err'); if (el) { el.innerHTML = `<div class="alert error" role="alert">${esc(msg)}</div>`; el.scrollIntoView({ block: 'nearest' }); } }
  async function submitting(form, fn) {
    const btn = form.querySelector('button[type=submit]'), label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<span class="spin" aria-hidden="true"></span> Aguarde';
    try { await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
  }

  // Depois de entrar ou ativar: carrega a conta e escolhe o aluno (sempre um da lista do servidor).
  async function enter(first = false) {
    S.me = await (first ? api : authed)('GET', '/api/portal/me');
    const saved = store.get('tp-sid');
    S.sid = S.me.students.some(s => s.id === saved) ? saved : (S.me.students[0] || {}).id || null;
    if (!S.sid) return endSession('Nenhum aluno está liberado para esta conta. Fale com a academia.');
    store.set('tp-sid', S.sid);
    if (PUBLIC.includes(route())) go('inicio'); else render();
  }

  function renderShell(r) {
    const v = VIEWS[r], student = S.me.students.find(s => s.id === S.sid) || S.me.students[0];
    const ctx = { me: S.me, student, api: authed };
    document.title = `${v.label} · Portal do Aluno`;
    const many = S.me.students.length > 1;
    root.innerHTML = `<div class="app">
      <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true">T</span><div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div>
        <div class="who">${many ? `<label class="who-chip"><span class="avatar">${esc(initials(student.name))}</span><span class="nm">${esc(student.name)}</span><span class="caret">▼</span>
            <select id="pick" aria-label="Escolher aluno">${S.me.students.map(s => `<option value="${esc(s.id)}" ${s.id === student.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`
          : `<div class="who-chip"><span class="avatar">${esc(initials(student.name))}</span><span class="nm">${esc(student.name)}</span></div>`}</div></header>
      <nav class="nav" aria-label="Seções"><div class="side-brand brand"><span class="mark" aria-hidden="true">T</span><div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div>
        ${NAV.map(k => `<a href="#/${k}" ${k === r ? 'aria-current="page"' : ''}>${ICON[k]}<span>${VIEWS[k].label}</span></a>`).join('')}</nav>
      <main class="view" id="main"><div class="view-head"><h1>${v.title(ctx)}</h1><p>${v.sub(ctx)}</p></div>${noticeHtml()}<div id="view-body"><div class="skeleton"></div><div class="skeleton"></div></div></main></div>`;
    const pick = $('#pick');
    if (pick) pick.onchange = () => { if (S.me.students.some(s => s.id === pick.value)) { S.sid = pick.value; store.set('tp-sid', S.sid); render(); } };
    Promise.resolve().then(() => v.render(ctx)).then(html => { const b = $('#view-body'); if (b && route() === r) b.innerHTML = html; })
      .catch(e => { const b = $('#view-body'); if (b && e.status !== 401) b.innerHTML = `<div class="card soon"><h2>Não foi possível carregar</h2><p>${esc(e.message)}</p><p style="margin-top:14px"><button class="btn ghost sm" data-act="retry">Tentar de novo</button></p></div>`; });
    revalidate();
  }
  // A cada troca de tela, a conta é reconferida no servidor: sessão encerrada ou revogada = volta para a entrada; vínculo
  // revogado = o aluno some da lista (e, se era o escolhido, passa para o primeiro que restou).
  let checking = null;
  function revalidate() {
    if (checking) return;
    checking = authed('GET', '/api/portal/me').then(me => {
      if (JSON.stringify(me) === JSON.stringify(S.me)) return;
      S.me = me;
      if (!me.students.some(s => s.id === S.sid)) { S.sid = (me.students[0] || {}).id || null; store.set('tp-sid', S.sid); }
      if (!S.sid) return endSession('Nenhum aluno está liberado para esta conta. Fale com a academia.');
      render();
    }).catch(() => {}).finally(() => { checking = null; });
  }

  // ---------- ações ----------
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const act = el.dataset.act;
    if (act === 'peek') { const i = el.parentElement.querySelector('input'); const show = i.type === 'password'; i.type = show ? 'text' : 'password'; el.textContent = show ? 'Ocultar' : 'Mostrar'; el.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha'); return; }
    if (act === 'retry') return render();
    if (act === 'logout' || act === 'logout-all') {
      el.disabled = true;
      try { await api('POST', act === 'logout' ? '/api/portal/logout' : '/api/portal/logout-all'); } catch {}
      endSession(act === 'logout' ? 'Você saiu do portal.' : 'Você saiu de todos os aparelhos.');
    }
  });

  // ---------- início ----------
  (async function init() {
    api('GET', '/api/status').then(s => { S.academy = s.academy_name || ''; const b = document.querySelectorAll('.brand small'); b.forEach(x => { x.textContent = S.academy || 'Portal do Aluno'; }); }).catch(() => {});
    try { await enter(true); }
    catch (e) {
      if (e.status === 401 || e.status === 403) return render();   // sem sessão: tela de entrada (ou ativação, se o link pedir)
      root.innerHTML = `<div class="auth"><div class="auth-main"><div class="alert error" role="alert">${esc(e.message)}</div><button class="btn ghost" data-act="retry">Tentar de novo</button></div></div>`;
    }
  })();
})();
