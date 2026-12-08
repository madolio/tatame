/* TATAME — Experiência de acesso, onboarding multi-academia (Plano Gratuito) e primeiro acesso.
   Carregado depois de app.js. Usa os helpers e tokens de app.js ($, esc, api, belt, formObj, start, S, BELTS, cap).
   Regras de segurança preservadas integralmente:
   - Criação self-service de nova academia via POST /api/public/academies/register (Plano Gratuito, tenant isolado);
   - Criação inicial via POST /api/setup quando o servidor indica setup_needed = true (com setup_code);
   - Convite por LINK (72h, uso único; /api/invites/public/check e /consume): o link de equipe abre aqui (#/convite?token=…,
     #/recuperar?token=…); o de aluno/responsável abre no Portal (/aluno/). O convite por código foi desativado;
   - Recuperação de acesso da equipe via POST /api/reset;
   - Login da equipe via POST /api/login. */
'use strict';

(function () {
  const AX_MODALITIES = [
    'Jiu-Jitsu',
    'Jiu-Jitsu & No-Gi',
    'Judô',
    'Muay Thai',
    'MMA',
    'Boxe',
    'Karatê',
    'Wrestling / Luta Livre',
    'Artes Marciais Mistas'
  ];
  const AX_IC = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    ticket: '<path d="M4 8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.2a1.8 1.8 0 0 0 0 3.6V16a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.2a1.8 1.8 0 0 0 0-3.6z"/><path d="M10 6v12"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    shield: '<path d="M12 3 5 6v6c0 5 3.4 8.3 7 9.5 3.6-1.2 7-4.5 7-9.5V6z"/><path d="m9.5 12.2 1.8 1.8 3.6-3.8"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    alert: '<path d="M12 3 2 20h20zM12 10v4M12 17v.5"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6 6 0 0 1 3.5 5.5"/>',
    medal: '<circle cx="12" cy="15" r="6"/><path d="M8.5 10 6 3h4l2 4 2-4h4l-2.5 7"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    key: '<circle cx="8.5" cy="12" r="4.5"/><path d="M13 12h8M18 12v3M21 12v2"/>',
    external: '<path d="M14 5h5v5M10 14 19 5M19 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>'
  };
  const axIco = (n, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${AX_IC[n] || ''}</svg>`;

  const AX = {
    view: 'entry',       // 'entry' | 'setup' | 'create-info' | 'invite' | 'reset' | 'done'
    inviteTab: 'portal', // 'portal' | 'staff'
    notice: null,        // { kind: 'ok'|'info'|'warn'|'err', text }
    done: null           // { title, text, ctaLabel, onCta }
  };

  function axShell(panelHtml, { heroTitle, heroLead, kicker } = {}) {
    const acadStr = (typeof S.academy === 'string' ? S.academy : S.academy?.name) || '';
    const acad = acadStr || 'Gestão de academias';
    const title = heroTitle || 'Sua academia organizada <em>desde o primeiro treino.</em>';
    const lead = heroLead || (S.setupNeeded ? 'Comece criando sua academia ou entre usando o convite enviado pela sua equipe.'
      : 'Entre na sua academia, ative um convite ou crie sua academia no Plano Gratuito.');
    const kick = kicker || (S.setupNeeded ? 'Primeiro acesso · Nova instalação' : 'Tatame SaaS · Multi-academia');

    $('#root').innerHTML = `<div class="ax-page"><div class="ax-shell">
      <header class="ax-topbar">
        <a class="ax-brand" href="#acesso" data-ax="home">
          <span class="mark" aria-hidden="true">${typeof window.brandMarkHtml === 'function' ? window.brandMarkHtml() : 'T'}</span>
          <span class="ax-brand-text"><b>Tatame</b><span>${esc(acad)}</span></span>
        </a>
        <a class="ax-portal-link" href="/aluno/">Portal do Aluno ${axIco('external', 14)}</a>
      </header>
      <div class="ax-grid">
        <section class="ax-hero" aria-label="Apresentação do Tatame">
          <div class="ax-kicker"><span class="ax-kicker-dot" aria-hidden="true"></span>${esc(kick)}</div>
          <h1>${title}</h1>
          <p class="ax-lead">${lead}</p>
          <div class="ax-pillars">
            <div class="ax-pillar"><span class="ax-pillar-ic">${axIco('calendar', 18)}</span><div><b>Chamada avulsa no Plano Gratuito</b><span>Cadastre seus alunos e registre presenças sem configurar turmas ou horários fixos.</span></div></div>
            <div class="ax-pillar"><span class="ax-pillar-ic">${axIco('medal', 18)}</span><div><b>Graduação e evolução técnica</b><span>Critérios claros por faixa, histórico imutável e acompanhamento individual.</span></div></div>
            <div class="ax-pillar"><span class="ax-pillar-ic">${axIco('users', 18)}</span><div><b>Portal do aluno e CRM integrados</b><span>Comunicação com alunos, responsáveis e interessados sem planilhas soltas.</span></div></div>
          </div>
          <div class="ax-trust">${axIco('shield', 18)}<span>Dados isolados por academia · Plano Gratuito sem cartão</span></div>
        </section>
        <section class="ax-panel" aria-live="polite">${panelHtml}</section>
      </div>
      <footer class="ax-foot">
        <span>Tatame · Plataforma multi-academia com isolamento estrito por academia.</span>
        <nav class="ax-foot-links" aria-label="Links institucionais e legais">
          <a href="/site">Apresentação</a> · <a href="/privacidade">Privacidade</a> · <a href="/termos">Termos</a> · <a href="/suporte">Suporte</a>
        </nav>
      </footer>
    </div></div>`;

    bindAxCommon();
  }

  function pwInput(name, label, ac, { min = 8, hint = '', extra = '' } = {}) {
    return `<label class="field"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <div class="ax-pw-wrap">
        <input class="input" name="${name}" type="password" autocomplete="${ac}" minlength="${min}" required ${extra}>
        <button type="button" class="ax-peek" data-ax-peek aria-label="Mostrar senha">Mostrar</button>
      </div></label>`;
  }

  function alertHtml(id, kind, text) {
    if (!text) return `<div class="ax-alert" id="${id}" role="alert"></div>`;
    const ico = kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'info';
    return `<div class="ax-alert ${kind}" id="${id}" role="${kind === 'err' ? 'alert' : 'status'}">${axIco(ico, 17)}<span>${esc(text)}</span></div>`;
  }

  function setAlert(id, kind, text) {
    const el = $('#' + id);
    if (!el) return;
    if (!text) { el.className = 'ax-alert'; el.innerHTML = ''; return; }
    const ico = kind === 'ok' ? 'check' : kind === 'err' ? 'alert' : 'info';
    el.className = `ax-alert ${kind}`;
    el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
    el.innerHTML = `${axIco(ico, 17)}<span>${esc(text)}</span>`;
  }

  function bindPwRules(form, pwName, confirmName) {
    const pw = form.elements[pwName], cf = confirmName ? form.elements[confirmName] : null;
    const rLen = form.querySelector('[data-rule="len"]'), rMatch = form.querySelector('[data-rule="match"]');
    const update = () => {
      if (rLen && pw) rLen.classList.toggle('ok', pw.value.length >= 10);
      if (rMatch && pw && cf) rMatch.classList.toggle('ok', pw.value.length >= 10 && pw.value === cf.value);
    };
    if (pw) pw.addEventListener('input', update);
    if (cf) cf.addEventListener('input', update);
    update();
  }

  function bindAxCommon() {
    $$('[data-ax-peek]').forEach(btn => {
      btn.onclick = () => {
        const inp = btn.parentElement.querySelector('input');
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Ocultar' : 'Mostrar';
        btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
      };
    });
    $$('[data-ax]').forEach(el => {
      el.onclick = e => {
        e.preventDefault();
        const act = el.dataset.ax;
        if (act === 'home') return renderEntry();
        if (act === 'path-create') return S.setupNeeded ? renderSetup() : renderRegisterAcademy();
        if (act === 'path-invite') return renderInvite('portal');
        if (act === 'invite-portal') return renderInvite('portal');
        if (act === 'invite-staff') return renderInvite('staff');
        if (act === 'reset') return renderResetView();
      };
    });
  }

  // ===================================================================
  // 1. Entrada inicial: Dois caminhos claros + Login existente
  // ===================================================================
  function renderEntry(msg = '', kind = 'err') {
    AX.view = 'entry';
    const note = AX.notice; AX.notice = null;
    const bannerText = msg || (note && note.text) || '';
    const bannerKind = msg ? kind : (note ? note.kind : 'err');
    const isSuccess = /Senha redefinida/i.test(bannerText);

    const fresh = !!S.setupNeeded;
    const createPath = `
        <button type="button" class="ax-path primary" data-ax="path-create" id="ax-path-create">
          <span class="ax-path-ic">${axIco('plus', 20)}</span>
          <span class="ax-path-body">
            <span class="ax-path-top"><b>${fresh ? 'Criar minha academia' : 'Criar minha academia — Plano Gratuito'}</b><span class="ax-badge good">${fresh ? 'Disponível agora' : 'Plano Gratuito'}</span></span>
            <span>${fresh ? 'Configure sua academia e o primeiro acesso administrativo.' : 'Cadastre até 40 alunos ativos e faça a chamada sem cartão.'}</span>
          </span>
          <span class="ax-path-arr">${axIco('right', 18)}</span>
        </button>`;
    axShell(`
      <div class="ax-paths" role="navigation" aria-label="Como começar no Tatame">
        ${createPath}
        <button type="button" class="ax-path" data-ax="path-invite" id="ax-path-invite">
          <span class="ax-path-ic">${axIco('ticket', 20)}</span>
          <span class="ax-path-body">
            <span class="ax-path-top"><b>Já tenho um convite</b><span class="ax-badge">Primeiro acesso</span></span>
            <span>Ative seu acesso com o link de convite enviado pela sua academia (válido por 72 horas).</span>
          </span>
          <span class="ax-path-arr">${axIco('right', 18)}</span>
        </button>
      </div>

      <div class="ax-divider">ou entrar na minha academia</div>

      ${alertHtml('auth-err', isSuccess ? 'ok' : bannerKind, bannerText)}

      <form id="auth" class="stack ax-form" novalidate>
        <label class="field"><span>E-mail</span>
          <input class="input" name="email" type="email" autocomplete="email" inputmode="email" placeholder="voce@academia.com" required></label>
        ${pwInput('password', 'Senha', 'current-password', { min: 8 })}
        <button class="btn block ax-submit" type="submit">Entrar</button>
      </form>

      <div class="ax-sub-actions">
        <button type="button" class="ax-link-btn" id="to-reset" data-ax="reset">${axIco('key', 15)} Tenho um código de recuperação</button>
        <a class="ax-link-btn" href="/aluno/#/entrar">Sou aluno</a>
      </div>
    `);

    $('#auth').onsubmit = async e => {
      e.preventDefault();
      const b = formObj(e.target);
      setAlert('auth-err', 'err', '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email).trim())) return setAlert('auth-err', 'err', 'Informe um e-mail válido.');
      if (String(b.password).length < 8) return setAlert('auth-err', 'err', 'A senha precisa ter pelo menos 8 caracteres.');
      const btn = e.target.querySelector('button[type=submit]');
      btn.classList.add('loading'); btn.disabled = true;
      try {
        await api('POST', '/api/login', b);
        await start();
      } catch (ex) {
        setAlert('auth-err', 'err', ex.message);
      } finally {
        btn.classList.remove('loading'); btn.disabled = false;
      }
    };
  }

  // ===================================================================
  // 2. Caminho A — Criação da academia (quando setup_needed === true)
  // ===================================================================
  function renderSetup(msg = '') {
    AX.view = 'setup';
    axShell(`
      <div class="ax-flow-head">
        <button type="button" class="ax-back" data-ax="home">${axIco('left', 16)} Voltar</button>
        <h2>Criar minha academia</h2>
        <p>Configure o nome da academia e a conta do administrador responsável para iniciar o primeiro acesso.</p>
      </div>

      <div class="ax-steps" aria-label="Etapas do cadastro">
        <div class="ax-step on"><i>1</i><span>Academia</span></div>
        <div class="ax-step on"><i>2</i><span>Responsável</span></div>
        <div class="ax-step"><i>3</i><span>Pronto</span></div>
      </div>

      ${alertHtml('auth-err', 'err', msg)}

      <form id="auth" class="stack ax-form" novalidate>
        <div class="ax-section stack">
          <div class="ax-section-label"><em>1</em> Dados da academia</div>
          ${S.setupCode ? `<label class="field"><span>Código de ativação <small>fornecido na implantação</small></span>
            <input class="input ax-code" name="setup_code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X" required autofocus></label>` : ''}
          <label class="field"><span>Nome da academia</span>
            <input class="input" name="academy_name" maxlength="80" placeholder="Ex.: Academia Tatame Central" required ${S.setupCode ? '' : 'autofocus'}></label>
        </div>

        <div class="ax-section stack">
          <div class="ax-section-label"><em>2</em> Conta do responsável (administrador)</div>
          <label class="field"><span>Seu nome completo</span>
            <input class="input" name="name" autocomplete="name" maxlength="80" placeholder="Ex.: Prof. Carlos Silva" required></label>
          <label class="field"><span>E-mail de acesso</span>
            <input class="input" name="email" type="email" autocomplete="email" inputmode="email" placeholder="carlos@academia.com" required></label>
          <label class="field"><span>Sua faixa <small>opcional</small></span>
            <select class="input" name="belt"><option value="">Não informar agora</option>${BELTS.map(b => `<option value="${b}">${cap(b)}</option>`).join('')}</select></label>
          <div>
            ${pwInput('password', 'Crie uma senha', 'new-password', { min: 10, hint: 'mín. 10 caracteres' })}
            <div class="ax-pw-rules"><span class="ax-pw-rule" data-rule="len">Pelo menos 10 caracteres</span></div>
          </div>
        </div>

        <button class="btn block ax-submit" type="submit">Criar academia e entrar</button>
      </form>
    `, {
      kicker: 'Caminho A · Primeiro acesso',
      heroTitle: 'Configure sua academia <em>em poucos minutos.</em>',
      heroLead: 'Comece cadastrando seus alunos. No Plano Gratuito, abra Chamadas para registrar uma aula avulsa, sem configurar turmas ou horários fixos.'
    });

    const form = $('#auth');
    bindPwRules(form, 'password', null);
    form.onsubmit = async e => {
      e.preventDefault();
      const b = formObj(e.target);
      if (!b.belt) delete b.belt;
      setAlert('auth-err', 'err', '');
      if (S.setupCode && !String(b.setup_code || '').trim()) return setAlert('auth-err', 'err', 'Informe o código de ativação.');
      if (String(b.academy_name || '').trim().length < 2) return setAlert('auth-err', 'err', 'Informe o nome da academia.');
      if (String(b.name || '').trim().length < 2) return setAlert('auth-err', 'err', 'Informe seu nome.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || '').trim())) return setAlert('auth-err', 'err', 'Informe um e-mail válido.');
      if (String(b.password || '').length < 10) return setAlert('auth-err', 'err', 'A senha precisa ter pelo menos 10 caracteres.');
      const btn = e.target.querySelector('button[type=submit]');
      btn.classList.add('loading'); btn.disabled = true;
      try {
        await api('POST', '/api/setup', b);
        S.setupNeeded = false;
        S.academy = String(b.academy_name).trim();
        await start();
      } catch (ex) {
        setAlert('auth-err', 'err', ex.message);
      } finally {
        btn.classList.remove('loading'); btn.disabled = false;
      }
    };
  }

  // ===================================================================
  // 2b. Onboarding SaaS self-service — Criar minha academia (Plano Gratuito)
  // ===================================================================
  function renderRegisterAcademy(msg = '') {
    AX.view = 'register';
    axShell(`
      <div class="ax-flow-head">
        <button type="button" class="ax-back" data-ax="home">${axIco('left', 16)} Voltar</button>
        <h2>Criar minha academia — Plano Gratuito</h2>
        <p>Comece em menos de 1 minuto com ambiente exclusivo, dados isolados e sem cartão.</p>
      </div>

      <div class="ax-steps" aria-label="Etapas do cadastro">
        <div class="ax-step on"><i>1</i><span>Academia</span></div>
        <div class="ax-step on"><i>2</i><span>Responsável</span></div>
        <div class="ax-step"><i>3</i><span>Plano Gratuito</span></div>
      </div>

      ${alertHtml('reg-err', 'err', msg)}

      <form id="ax-register-form" class="stack ax-form" novalidate>
        <div class="ax-section stack">
          <div class="ax-section-label"><em>1</em> Dados da academia</div>
          <label class="field"><span>Nome da academia</span>
            <input class="input" name="academy_name" maxlength="80" placeholder="Ex.: Gracie Barra Centro" required autofocus></label>
          <label class="field"><span>Modalidade principal</span>
            <select class="input" name="primary_modality" required>
              ${AX_MODALITIES.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}
            </select></label>
        </div>

        <div class="ax-section stack">
          <div class="ax-section-label"><em>2</em> Conta do responsável (administrador)</div>
          <label class="field"><span>Nome do responsável</span>
            <input class="input" name="name" autocomplete="name" maxlength="80" placeholder="Ex.: Prof. Ricardo Almeida" required></label>
          <label class="field"><span>E-mail de acesso</span>
            <input class="input" name="email" type="email" autocomplete="email" inputmode="email" placeholder="ricardo@suaacademia.com" required></label>
          <div>
            ${pwInput('password', 'Crie uma senha', 'new-password', { min: 10, hint: 'mín. 10 caracteres' })}
            <div class="ax-pw-rules"><span class="ax-pw-rule" data-rule="len">Pelo menos 10 caracteres</span></div>
          </div>
        </div>

        <button class="btn block ax-submit" type="submit">Criar academia no Plano Gratuito</button>
      </form>

      <div class="ax-sub-actions" style="margin-top:14px">
        <button type="button" class="ax-link-btn" data-ax="home">Entrar na minha academia</button>
        <button type="button" class="ax-link-btn" data-ax="path-invite">Já tenho um convite</button>
      </div>
    `, {
      kicker: 'Onboarding self-service · Plano Gratuito',
      heroTitle: 'Sua academia no ar <em>em poucos minutos.</em>',
      heroLead: 'Cadastre até 40 alunos ativos e faça a chamada no Plano Gratuito.'
    });

    const form = $('#ax-register-form');
    bindPwRules(form, 'password', null);
    form.onsubmit = async e => {
      e.preventDefault();
      const b = formObj(e.target);
      setAlert('reg-err', 'err', '');
      if (String(b.academy_name || '').trim().length < 2) return setAlert('reg-err', 'err', 'Informe o nome da academia (mín. 2 caracteres).');
      if (String(b.primary_modality || '').trim().length < 2) return setAlert('reg-err', 'err', 'Selecione a modalidade principal.');
      if (String(b.name || '').trim().length < 2) return setAlert('reg-err', 'err', 'Informe o nome do responsável.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || '').trim())) return setAlert('reg-err', 'err', 'Informe um e-mail válido.');
      if (String(b.password || '').length < 10) return setAlert('reg-err', 'err', 'A senha precisa ter pelo menos 10 caracteres.');

      const btn = e.target.querySelector('button[type=submit]');
      btn.classList.add('loading'); btn.disabled = true;
      try {
        const res = await api('POST', '/api/public/academies/register', b);
        S.setupNeeded = false;
        S.academy = (res && res.academy && res.academy.name) || String(b.academy_name).trim();
        S.academyInfo = (res && res.academy) || null;
        await start();
      } catch (ex) {
        setAlert('reg-err', 'err', ex.message);
      } finally {
        btn.classList.remove('loading'); btn.disabled = false;
      }
    };
  }

  // ===================================================================
  // 3. Caminho B — Já tenho convite (Portal do Aluno end-to-end + Equipe)
  // ===================================================================
  // Caminho B: o acesso nasce do LINK de convite enviado pela academia. Sem o link aberto, a pessoa pode colá-lo aqui;
  // o link do Portal (aluno/responsável) segue para /aluno/ e o da equipe abre a tela de convite desta página.
  function renderInvite(tab = 'portal', msg = '') {
    AX.view = 'invite';
    AX.inviteTab = tab;
    axShell(`
      <div class="ax-flow-head">
        <button type="button" class="ax-back" data-ax="home">${axIco('left', 16)} Voltar</button>
        <h2>Entrar com convite</h2>
        <p>Abra o <b>link de convite</b> que a academia enviou para você (uso único, válido por 72 horas). Se preferir, cole o link abaixo.</p>
      </div>
      ${alertHtml('inv-err', 'err', msg)}
      <form id="ax-invite-form" class="stack ax-form" novalidate>
        <label class="field"><span>Link do convite</span>
          <input class="input" name="link" autocomplete="off" spellcheck="false" placeholder="https://…/#/convite?token=…" required autofocus></label>
        <button class="btn block ax-submit" type="submit">Continuar</button>
      </form>
      <p class="muted xs" style="margin:12px 0 0;line-height:1.5">Vale para alunos, responsáveis e equipe. Link expirado ou já usado? Peça um novo convite ao administrador da academia.</p>
    `, {
      kicker: 'Caminho B · Primeiro acesso por convite',
      heroTitle: 'Ative seu acesso <em>com segurança.</em>',
      heroLead: 'O convite conecta sua conta diretamente à academia correta, sem cadastro aberto.'
    });
    $('#ax-invite-form').onsubmit = e => {
      e.preventDefault();
      const raw = String(formObj(e.target).link || '').trim();
      const m = raw.match(/(\/aluno\/)?#\/(convite|recuperar)\?token=([A-Za-z0-9%_-]{32,})/);
      if (!m) return setAlert('inv-err', 'err', 'Link de convite inválido. Copie o link completo enviado pela academia.');
      location.href = `${m[1] ? '/aluno/' : '/'}#/${m[2]}?token=${m[3]}`;
      if (!m[1]) renderTokenInvite(m[2], decodeURIComponent(m[3]));
    };
  }

  // Link de convite/recuperação da EQUIPE (#/convite?token=… ou #/recuperar?token=…): confere o link, pede nome e senha e entra.
  const TK_STATUS_MSG = { invalido: 'Este link de convite não é válido. Confira se copiou o link completo ou peça um novo ao administrador.',
    utilizado: 'Este link já foi usado (vale uma única vez). Se a sua conta já existe, entre com o seu e-mail e senha.',
    revogado: 'Este link foi cancelado pela academia. Peça um novo convite.', expirado: 'Este link expirou (validade de 72 horas). Peça um novo convite ao administrador.' };
  const TK_ROLE = { admin: 'Administrador', professor: 'Professor', student: 'Aluno', guardian: 'Responsável' };
  async function renderTokenInvite(kind, token) {
    AX.view = 'token-invite';
    const recovery = kind === 'recuperar';
    const frame = inner => axShell(`
      <div class="ax-flow-head">
        <button type="button" class="ax-back" data-ax="home">${axIco('left', 16)} Voltar</button>
        <h2>${recovery ? 'Criar nova senha' : 'Aceitar convite'}</h2>
      </div>${inner}`, {
      kicker: recovery ? 'Recuperação de acesso · link de 72h' : 'Convite da academia · link de 72h',
      heroTitle: recovery ? 'Volte ao tatame <em>com segurança.</em>' : 'Bem-vindo à <em>equipe.</em>',
      heroLead: 'O link vale uma única vez. A senha é sua: a academia não a conhece.'
    });
    frame('<p class="muted">Conferindo o link…</p>');
    let info;
    try {
      const r = await fetch('/api/invites/public/check?token=' + encodeURIComponent(token), { cache: 'no-store', credentials: 'same-origin' });
      info = await r.json().catch(() => ({}));
      if (r.status === 501) info = { status: 'indisponivel' };
    } catch { info = { status: 'sem_rede' }; }
    if (AX.view !== 'token-invite') return;
    if (!info.valid) {
      const m = info.status === 'sem_rede' ? 'Sem conexão com o servidor. Verifique sua internet e tente novamente.'
        : ['PLAN_UPGRADE_REQUIRED', 'INVITE_INELIGIBLE'].includes(info.code) ? info.error : info.status === 'indisponivel' ? 'Os convites por link ainda não estão disponíveis nesta instalação.' : (TK_STATUS_MSG[info.status] || TK_STATUS_MSG.invalido);
      return frame(`${alertHtml('tk-err', 'err', m)}<button type="button" class="btn block ax-submit" data-ax="home">Ir para o login</button>`);
    }
    if (info.target_role === 'student' || info.target_role === 'guardian') { location.href = `/aluno/#/${kind}?token=${encodeURIComponent(token)}`; return; }
    const until = new Date(info.expires_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    frame(`
      <p class="muted" style="margin:0 0 12px">${recovery ? 'Link de nova senha' : 'Convite'} para <b>${esc(info.email)}</b> · ${esc(TK_ROLE[info.target_role] || '')} · válido até ${esc(until)}.</p>
      ${alertHtml('tk-err', 'err', '')}
      <form id="ax-token-form" class="stack ax-form" novalidate>
        ${recovery ? '' : `<label class="field"><span>Seu nome</span><input class="input" name="name" maxlength="100" autocomplete="name" value="${esc(info.name || '')}" required></label>`}
        <div>${pwInput('password', recovery ? 'Nova senha' : 'Crie sua senha', 'new-password', { min: 10, hint: 'mín. 10 caracteres' })}</div>
        <div>${pwInput('password_confirm', 'Repita a senha', 'new-password', { min: 10 })}
          <div class="ax-pw-rules"><span class="ax-pw-rule" data-rule="len">Pelo menos 10 caracteres</span><span class="ax-pw-rule" data-rule="match">As senhas conferem</span></div></div>
        <button class="btn block ax-submit" type="submit">${recovery ? 'Salvar nova senha e entrar' : 'Aceitar convite e entrar'}</button>
      </form>`);
    const form = $('#ax-token-form');
    bindPwRules(form, 'password', 'password_confirm');
    form.onsubmit = async e => {
      e.preventDefault();
      const b = formObj(e.target), password = String(b.password || ''), confirm = String(b.password_confirm || ''), name = b.name !== undefined ? String(b.name).trim() : undefined;
      setAlert('tk-err', 'err', '');
      if (name !== undefined && name.length < 2) return setAlert('tk-err', 'err', 'Informe o seu nome.');
      if (password.length < 10) return setAlert('tk-err', 'err', 'A senha precisa ter pelo menos 10 caracteres.');
      if (password !== confirm) return setAlert('tk-err', 'err', 'As senhas não conferem.');
      const btn = e.target.querySelector('button[type=submit]');
      btn.classList.add('loading'); btn.disabled = true;
      try {
        const res = await fetch('/api/invites/public/consume', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-tatame': '1' },
          body: JSON.stringify({ token, password, ...(name !== undefined ? { name } : {}) }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { form.elements.password.value = ''; form.elements.password_confirm.value = ''; return setAlert('tk-err', 'err', data.error || 'Não foi possível aceitar o convite. Tente novamente.'); }
        form.reset();
        history.replaceState(null, '', location.pathname);   // o token não fica no endereço nem no histórico
        if (!data.session) {
          history.replaceState(null, '', location.pathname + '#entrar');
          return renderEntry('Acesso confirmado. Entre com a sua senha.', 'ok');
        }
        location.reload();
      } catch {
        setAlert('tk-err', 'err', 'Sem conexão com o servidor. Verifique sua internet e tente novamente.');
      } finally { btn.classList.remove('loading'); btn.disabled = false; }
    };
  }

  // ===================================================================
  // 4. Confirmação e conclusão (estado de sucesso)
  // ===================================================================
  function renderDone({ title, text, ctaLabel, href }) {
    AX.view = 'done';
    axShell(`
      <div class="ax-success">
        <div class="ax-success-ic">${axIco('check', 26)}</div>
        <h2>${esc(title)}</h2>
        <p>${esc(text)}</p>
        <a class="btn block ax-submit" href="${esc(href)}">${esc(ctaLabel)}</a>
      </div>
    `, {
      kicker: 'Tudo pronto',
      heroTitle: 'Bem-vindo ao <em>Tatame.</em>',
      heroLead: 'Sua conta foi validada com segurança.'
    });
  }

  // ===================================================================
  // 5. Recuperação de senha da equipe (POST /api/reset)
  // ===================================================================
  function renderResetView(msg = '') {
    AX.view = 'reset';
    axShell(`
      <div class="ax-flow-head">
        <button type="button" class="ax-back" id="to-login" data-ax="home">${axIco('left', 16)} Voltar para o login</button>
        <h2>Recuperar acesso</h2>
        <p>Informe o e-mail da sua conta, o código de recuperação recebido (válido por 30 minutos) e crie uma nova senha.</p>
      </div>

      ${alertHtml('reset-err', 'err', msg)}

      <form id="reset" class="stack ax-form" novalidate>
        <label class="field"><span>E-mail da conta</span>
          <input class="input" name="email" type="email" autocomplete="email" inputmode="email" required autofocus></label>
        <label class="field"><span>Código de recuperação <small>uso único · 30 min</small></span>
          <input class="input ax-code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-X" required></label>
        <div>
          ${pwInput('password', 'Nova senha', 'new-password', { min: 10, hint: 'mín. 10 caracteres' })}
        </div>
        <div>
          ${pwInput('password_confirm', 'Repita a nova senha', 'new-password', { min: 10 })}
          <div class="ax-pw-rules">
            <span class="ax-pw-rule" data-rule="len">Pelo menos 10 caracteres</span>
            <span class="ax-pw-rule" data-rule="match">As senhas conferem</span>
          </div>
        </div>
        <button class="btn block ax-submit" type="submit">Redefinir senha</button>
      </form>
    `, {
      kicker: 'Recuperação de acesso',
      heroTitle: 'Volte ao tatame <em>com segurança.</em>',
      heroLead: 'Ao redefinir a senha, todas as sessões anteriores desta conta são encerradas automaticamente.'
    });

    const form = $('#reset');
    bindPwRules(form, 'password', 'password_confirm');
    form.onsubmit = async e => {
      e.preventDefault();
      const b = formObj(e.target);
      setAlert('reset-err', 'err', '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email).trim())) return setAlert('reset-err', 'err', 'Informe um e-mail válido.');
      if (!String(b.code).trim()) return setAlert('reset-err', 'err', 'Informe o código de recuperação.');
      if (String(b.password).length < 10) return setAlert('reset-err', 'err', 'A senha precisa ter pelo menos 10 caracteres.');
      if (b.password !== b.password_confirm) return setAlert('reset-err', 'err', 'As senhas não conferem.');
      const btn = e.target.querySelector('button[type=submit]');
      btn.classList.add('loading'); btn.disabled = true;
      try {
        await api('POST', '/api/reset', b);
        renderEntry('Senha redefinida. Entre com a nova senha.', 'ok');
      } catch (ex) {
        setAlert('reset-err', 'err', ex.message);
      } finally {
        btn.classList.remove('loading'); btn.disabled = false;
      }
    };
  }

  // ===================================================================
  // 6. Novo Fluxo de Onboarding Mobile em 60fps (Hero + 4 etapas + Aha!)
  // ===================================================================
  const OB = {
    step: 0, // 0=hero, 1=papel, 2=modalidade, 3=tamanho, 4=prioridade, 5=aha
    dir: 'next',
    splashDone: false,
    role: '',
    modality: 'Jiu-Jitsu',
    size: '41-150',
    planRec: 'Pro',
    priority: 'Organizar chamada e presenças'
  };
  const splitBlurChars = text => String(text).split('').map((ch, i) => `<span class="ob-split-ch" style="--i:${i}">${ch === ' ' ? '&nbsp;' : esc(ch)}</span>`).join('');
  const splitBlurWords = words => words.map(([w, em], i) => `<span class="ob-blur-word" style="--i:${i}">${em ? `<em>${esc(w)}</em>` : esc(w)}</span>`).join(' ');
  const OB_ROLES = [
    ['owner', 'Dono / Gestor de academia', 'Quero organizar alunos, chamada, graduação e financeiro.'],
    ['teacher', 'Professor', 'Quero dar aula com chamada rápida, diário e evolução.'],
    ['student', 'Aluno / Responsável', 'Quero acessar meu Portal do Aluno, frequência e mensalidades.']
  ];
  const OB_MODS = ['Jiu-Jitsu', 'No-Gi', 'Muay Thai', 'Judô', 'MMA', 'Boxe', 'Outra'];
  const OB_SIZES = [
    ['0-40', 'Até 40 alunos', 'Plano Gratuito · até 40 alunos + chamada', 'Plano Gratuito'],
    ['41-80', '41 a 80 alunos', 'Comece no Plano Gratuito · evolua para o Essencial', 'Essencial'],
    ['81-250', '81 a 250 alunos', 'Comece no Plano Gratuito · evolua para o Pro', 'Pro'],
    ['251+', '251 alunos ou mais', 'Comece no Plano Gratuito · desbloqueie alunos ilimitados no Master', 'Master']
  ];
  const OB_PRIOS = [
    ['Organizar chamada e presenças', 'Check-in em 1 toque e controle de frequência por turma.'],
    ['Controlar mensalidades e Pix', 'Cobrança automática, recibos e visão de inadimplência.'],
    ['Acompanhar graduações', 'Critérios de faixa/grau e histórico completo de cada aluno.'],
    ['Reduzir evasão', 'Radar de alunos ausentes e ações rápidas de retenção.']
  ];

  function renderOnboarding(step = 0, dir = 'next', errMsg = '') {
    OB.step = step;
    OB.dir = dir;
    AX.view = 'onboarding';
    const showTop = step >= 1;
    const progStep = Math.min(4, step);
    let bodyHtml = '';

    if (step === 0) {
      const heroWords = [['Sua', false], ['academia', false], ['no', false], ['ritmo', true], ['do', true], ['tatame.', true]];
      bodyHtml = `
        <div class="ob-hero-center">
          <div class="ob-stag-1" style="margin-bottom:18px">${typeof window.brandFullHtml === 'function' ? window.brandFullHtml(175) : '<div class="ob-mark" aria-hidden="true">T</div>'}</div>
          <span class="ob-kicker ob-stag-1">Plano Gratuito · Até 40 alunos + chamada avulsa</span>
          <h1 class="ob-h1">${splitBlurWords(heroWords)}</h1>
          <p class="ob-lead ob-stag-3">Comece grátis com até 40 alunos ativos. Cadastre os alunos e abra Chamadas para registrar uma aula avulsa em 1 toque, sem montar uma grade de horários.</p>
        </div>
        <div class="ob-foot ob-stag-4">
          <button type="button" class="ob-cta" id="ob-start">Começar grátis</button>
          <div class="ob-links">
            <button type="button" class="ob-link" id="ob-login">Já tenho conta</button>
            <button type="button" class="ob-link" id="ob-invite">Recebi um convite</button>
          </div>
        </div>`;
    } else if (step === 1) {
      bodyHtml = `
        <span class="ob-kicker">Etapa 1 de 4</span>
        <h1 class="ob-h1">Qual é o seu <em>papel</em>?</h1>
        <p class="ob-lead">Toque em uma opção para adaptarmos o app ao seu dia a dia.</p>
        <div class="ob-cards">
          ${OB_ROLES.map(([k, t, d]) => `<button type="button" class="ob-card${OB.role === k ? ' on' : ''}" data-ob-role="${k}">
            <span><b>${t}</b><small>${d}</small></span>${axIco('right', 18)}
          </button>`).join('')}
        </div>`;
    } else if (step === 2) {
      bodyHtml = `
        <span class="ob-kicker">Etapa 2 de 4</span>
        <h1 class="ob-h1">Modalidade <em>principal</em></h1>
        <p class="ob-lead">Usamos isso para personalizar o cadastro e sua experiência de chamada.</p>
        <div class="ob-chips">
          ${OB_MODS.map(m => `<button type="button" class="ob-chip${OB.modality === m ? ' on' : ''}" data-ob-mod="${esc(m)}">${esc(m)}</button>`).join('')}
        </div>`;
    } else if (step === 3) {
      bodyHtml = `
        <span class="ob-kicker">Etapa 3 de 4</span>
        <h1 class="ob-h1">Tamanho da <em>academia</em></h1>
        <p class="ob-lead">No Plano Gratuito, cadastre até 40 alunos ativos e faça chamadas avulsas sem cartão ou grade de horários.</p>
        <div class="ob-cards">
          ${OB_SIZES.map(([k, t, d, p]) => `<button type="button" class="ob-card${OB.size === k ? ' on' : ''}" data-ob-size="${k}" data-ob-plan="${p}">
            <span><b>${t}</b><small>${d}</small></span>${axIco('right', 18)}
          </button>`).join('')}
        </div>`;
    } else if (step === 4) {
      bodyHtml = `
        <span class="ob-kicker">Etapa 4 de 4</span>
        <h1 class="ob-h1">Principal <em>prioridade</em> hoje</h1>
        <p class="ob-lead">Vamos destacar esse objetivo assim que você entrar no app.</p>
        <div class="ob-cards">
          ${OB_PRIOS.map(([t, d]) => `<button type="button" class="ob-card${OB.priority === t ? ' on' : ''}" data-ob-prio="${esc(t)}">
            <span><b>${t}</b><small>${d}</small></span>${axIco('right', 18)}
          </button>`).join('')}
        </div>`;
    } else {
      bodyHtml = `
        <span class="ob-kicker">Plano Gratuito · Até 40 alunos + chamada avulsa</span>
        <h1 class="ob-h1">Preparamos o Tatame para <em>${esc(OB.modality)}.</em></h1>
        <p class="ob-lead">Foco inicial: <b>${esc(OB.priority)}</b></p>
        <div class="ob-wins">
          <div class="ob-win"><i>✓</i><span><b>Até 40 alunos ativos</b> cadastrados na academia</span><span class="ob-lock-tag" style="background:var(--accent-soft);color:var(--accent-fg)">Gratuito</span></div>
          <div class="ob-win"><i>✓</i><span><b>Chamada avulsa em 1 toque</b> e registro de presenças, sem grade fixa</span><span class="ob-lock-tag" style="background:var(--accent-soft);color:var(--accent-fg)">Gratuito</span></div>
          <div class="ob-win locked"><i>🔒</i><span><b>Acima de 40 alunos</b> + Portal do Aluno completo</span><span class="ob-lock-tag">Plano Pago</span></div>
          <div class="ob-win locked"><i>🔒</i><span><b>Mensalidades, Pix, graduações, relatórios &amp; radar</b></span><span class="ob-lock-tag">Plano Pago</span></div>
        </div>
        ${alertHtml('ob-reg-err', 'err', errMsg)}
        <form id="ob-reg-form" class="stack" style="gap:10px" novalidate>
          <label class="field"><span>Nome da academia</span>
            <input class="input" name="academy_name" maxlength="80" placeholder="Ex.: Tatame Central BJJ" required></label>
          <label class="field"><span>Seu e-mail</span>
            <input class="input" name="email" type="email" autocomplete="email" inputmode="email" placeholder="voce@academia.com" required></label>
          ${pwInput('password', 'Crie uma senha (mín. 10 caracteres)', 'new-password', { min: 10 })}
          <div class="ob-foot" style="padding-top:8px">
            <button type="submit" class="ob-cta">Entrar no Plano Gratuito</button>
            <div class="ob-links">
              <button type="button" class="ob-link" id="ob-login">Já tenho conta</button>
            </div>
          </div>
        </form>`;
    }

    const showSplash = step === 0 && !OB.splashDone && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (showSplash) OB.splashDone = true;

    $('#root').innerHTML = `<div class="ob-shell">
      ${showSplash ? `<div class="ob-splash" id="ob-splash" role="presentation" title="Toque para pular">
        <div class="ob-aurora" aria-hidden="true"></div>
        <div class="ob-stag-1">${typeof window.brandFullHtml === 'function' ? window.brandFullHtml(240) : `<div class="ob-splash-mark" aria-hidden="true">T</div>`}</div>
      </div>` : ''}
      <div class="ob-bg-grid" aria-hidden="true"></div>
      <div class="ob-orb ob-orb-1" aria-hidden="true"></div>
      <div class="ob-orb ob-orb-2" aria-hidden="true"></div>
      <div class="ob-wrap">
        ${showTop ? `<div class="ob-top">
          <button type="button" class="ob-back" id="ob-back" aria-label="Voltar">${axIco('left', 18)}</button>
          <div class="ob-progress" aria-hidden="true">${[1, 2, 3, 4].map(n => `<i class="${progStep >= n ? 'on' : ''}"></i>`).join('')}</div>
          <span class="ob-step-lbl">${step <= 4 ? `${step}/4` : 'Pronto'}</span>
        </div>` : ''}
        <div class="ob-stage dir-${dir}">${bodyHtml}</div>
      </div>
    </div>`;

    const splashEl = $('#ob-splash');
    if (splashEl) {
      const dismissSplash = () => {
        if (splashEl.classList.contains('out')) return;
        splashEl.classList.add('out');
        setTimeout(() => splashEl.remove(), 440);
      };
      splashEl.onclick = dismissSplash;
      setTimeout(dismissSplash, 1950);
    }

    const backBtn = $('#ob-back');
    if (backBtn) backBtn.onclick = () => renderOnboarding(Math.max(0, step - 1), 'prev');
    const startBtn = $('#ob-start');
    if (startBtn) startBtn.onclick = () => renderOnboarding(1, 'next');
    const loginBtn = $('#ob-login');
    if (loginBtn) loginBtn.onclick = () => renderEntry();
    const invBtn = $('#ob-invite');
    if (invBtn) invBtn.onclick = () => renderInvite();

    $$('[data-ob-role]').forEach(b => b.onclick = () => {
      OB.role = b.dataset.obRole;
      if (OB.role === 'student') {
        const st = $('.ob-stage');
        if (st) { st.style.transition = 'opacity 220ms ease, transform 220ms ease'; st.style.opacity = '0'; st.style.transform = 'translate3d(-16px, 0px, 0)'; }
        setTimeout(() => { location.href = '/aluno/'; }, 210);
        return;
      }
      renderOnboarding(2, 'next');
    });
    $$('[data-ob-mod]').forEach(b => b.onclick = () => {
      OB.modality = b.dataset.obMod;
      renderOnboarding(3, 'next');
    });
    $$('[data-ob-size]').forEach(b => b.onclick = () => {
      OB.size = b.dataset.obSize;
      OB.planRec = b.dataset.obPlan || 'Pro';
      renderOnboarding(4, 'next');
    });
    $$('[data-ob-prio]').forEach(b => b.onclick = () => {
      OB.priority = b.dataset.obPrio;
      try { localStorage.setItem('tatame_onboarding_prefs', JSON.stringify({ role: OB.role, modality: OB.modality, size: OB.size, planRec: OB.planRec, priority: OB.priority, at: Date.now() })); } catch {}
      renderOnboarding(5, 'next');
    });

    const regForm = $('#ob-reg-form');
    if (regForm) {
      regForm.onsubmit = async e => {
        e.preventDefault();
        const b = formObj(regForm);
        setAlert('ob-reg-err', 'err', '');
        if (!String(b.academy_name || '').trim() || String(b.academy_name).trim().length < 2) return setAlert('ob-reg-err', 'err', 'Informe o nome da sua academia.');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email || '').trim())) return setAlert('ob-reg-err', 'err', 'Informe um e-mail válido.');
        if (String(b.password || '').length < 10) return setAlert('ob-reg-err', 'err', 'A senha precisa ter pelo menos 10 caracteres.');
        const btn = regForm.querySelector('button[type=submit]');
        btn.disabled = true; btn.textContent = 'Criando sua academia…';
        const emailPrefix = String(b.email).trim().split('@')[0].replace(/[._-]+/g, ' ').trim();
        const adminName = emailPrefix.length >= 2 ? emailPrefix.replace(/\b\w/g, c => c.toUpperCase()) : 'Gestor Tatame';
        try {
          await api('POST', '/api/public/academies/register', {
            academy_name: String(b.academy_name).trim(),
            primary_modality: OB.modality === 'Outra' ? 'Artes Marciais Mistas' : OB.modality,
            name: adminName,
            email: String(b.email).trim(),
            password: b.password
          });
          try { localStorage.setItem('tatame_onboarding_prefs', JSON.stringify({ role: OB.role, modality: OB.modality, size: OB.size, planRec: OB.planRec, priority: OB.priority, at: Date.now() })); } catch {}
          location.hash = '#painel';
          await start();
        } catch (ex) {
          setAlert('ob-reg-err', 'err', ex.message || 'Não foi possível criar a academia.');
          btn.disabled = false; btn.textContent = 'Entrar no Plano Gratuito';
        }
      };
    }
  }

  // Sobrescreve os pontos de entrada de app.js mantendo compatibilidade total com init(), logout e 401.
  window.renderLogin = function (msg = '', setup = false) {
    S.setupNeeded = !!setup;
    const tk = location.hash.match(/^#\/(convite|recuperar)\?token=([A-Za-z0-9%_-]{32,})/);
    if (tk && !setup) return renderTokenInvite(tk[1], decodeURIComponent(tk[2]));
    if (!setup && location.hash === '#criar-academia') return renderOnboarding(1, 'next');
    if (setup) return renderSetup(msg);
    if (msg || location.hash === '#entrar') return renderEntry(msg, msg && /redefinida/i.test(msg) ? 'ok' : 'err');
    return renderOnboarding(0, 'next');
  };
  window.renderReset = function (msg = '') {
    return renderResetView(msg);
  };
})();
