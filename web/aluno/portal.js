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
  const previousLogout = store.get('tp-logout');
  store.set('tp-logout', null);
  const logoutNotice = previousLogout === 'all' ? 'Você saiu de todos os aparelhos.' : 'Você saiu do portal.';
  const S = { academy: '', me: null, sid: null, notice: previousLogout ? { kind: 'info', text: logoutNotice } : null, agFilter: 'all', agCache: null, attDay: null, attCache: null };

  // ---------- API ----------
  class ApiError extends Error { constructor(status, msg, code) { super(msg); this.status = status; this.code = code; } }
  async function api(method, path, body) {
    let r;
    try {
      r = await fetch(path, { method, credentials: 'same-origin', cache: 'no-store', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: body ? JSON.stringify(body) : undefined });
    } catch { throw new ApiError(0, 'Sem conexão. Verifique sua internet e tente de novo.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiError(r.status, data.error || 'Algo deu errado. Tente de novo.', data.code);
    return data;
  }
  // Chamada autenticada: 401 = sessão encerrada (expirou, saiu de outro aparelho, acesso revogado ou regra de acesso).
  async function authed(method, path, body) {
    try { return await api(method, path, body); }
    catch (e) {
      if (e.code === 'PLAN_UPGRADE_REQUIRED') endSession('O Portal do Aluno está indisponível no plano atual da academia.');
      else if (e.status === 401) endSession('Sua sessão terminou. Entre novamente para continuar.');
      throw e;
    }
  }
  function endSession(msg) {
    // Duas chamadas podem receber 401 juntas (a tela e a reconferência): só a primeira encerra, senão a segunda redesenha a
    // entrada e apaga o aviso que a primeira mostrou.
    if (!S.me) return;
    S.me = null; S.sid = null; S.agFilter = 'all'; S.agCache = null; S.attDay = null; S.attCache = null; jCache = null; jQuery = ''; jOnlyGuide = false; store.set('tp-sid', null);
    S.notice = msg ? { kind: 'info', text: msg } : null;
    go('entrar');
  }

  // ---------- roteamento (hash: funciona sem configuração no servidor) ----------
  const PUBLIC = ['entrar', 'ativar', 'convite', 'recuperar'];
  // A rota ignora a query do hash: o link de convite chega como #/convite?token=… (ou #/recuperar?token=…).
  const route = () => (location.hash.replace(/^#\/?/, '') || '').split('?')[0].split('/')[0];
  const hashToken = () => new URLSearchParams(location.hash.split('?')[1] || '').get('token') || '';
  const routeArg = () => decodeURIComponent((location.hash.replace(/^#\/?/, '') || '').split('/')[1] || '');
  const go = r => { if (route() !== r) location.hash = '#/' + r; else render(); };
  window.addEventListener('hashchange', render);

  // ---------- ícones ----------
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  const ICON = {
    inicio: svg('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>'),
    agenda: svg('<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>'),
    presenca: svg('<path d="M20 6 9 17l-5-5"/>'),
    diario: svg('<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11M9 8h6M9 11h4"/>'),
    progresso: svg('<path d="M3 17h18M6 17V11M11 17V7M16 17v-4M21 17V9"/>'),
    familia: svg('<circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.5"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M14.5 15.2c.8-.5 1.6-.7 2.5-.7 2.5 0 4 1.7 4 4.5"/>'),
    perfil: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>')
  };

  // ---------- datas e rótulos (datas da API: AAAA-MM-DD no fuso da academia) ----------
  const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const dnum = s => Date.parse(s + 'T00:00:00Z') / 864e5;
  const addDays = (s, n) => new Date((dnum(s) + n) * 864e5).toISOString().slice(0, 10);
  const mondayOf = s => addDays(s, -((new Date(s + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'], WDS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
  const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const dparts = s => { const d = new Date(s + 'T00:00:00Z'); return { wd: d.getUTCDay(), day: d.getUTCDate(), mon: d.getUTCMonth() }; };
  const dshort = s => { const p = dparts(s); return `${p.day} ${MON[p.mon]}`; };
  const relDay = (s, today) => { const n = dnum(s) - dnum(today); return n === 0 ? 'Hoje' : n === 1 ? 'Amanhã' : n === -1 ? 'Ontem' : WD[dparts(s).wd]; };
  const ago = (s, today) => { if (!s) return 'nenhuma ainda'; const n = dnum(today) - dnum(s); return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`; };
  const MOD = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Livre' };
  const LEVEL = { todos: 'Todos os níveis', iniciante: 'Iniciante', intermediario: 'Intermediário', avancado: 'Avançado', kids: 'Kids', competicao: 'Competição' };
  const BELT = { branca: '#F1F1F1', cinza: '#8C8C8C', amarela: '#E9C33B', laranja: '#E8833A', verde: '#3E9A4E', azul: '#2F6FD6', roxa: '#7C3FBF', marrom: '#7A4A2A', preta: '#111' };
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
  const beltName = (b, g) => `Faixa ${b}${g ? ` · ${g} grau${g > 1 ? 's' : ''}` : ''}`;
  // Faixa desenhada: cor da faixa e a ponteira (preta; vermelha na faixa preta) com um traço por grau.
  const beltBar = (b, g) => `<div class="belt" style="--belt:${BELT[b] || '#888'}" role="img" aria-label="${esc(beltName(b, g))}">
      <span class="belt-tip${b === 'preta' ? ' red' : ''}">${Array.from({ length: Math.min(g || 0, 6) }, () => '<i></i>').join('')}</span></div>`;
  const nextLabel = n => !n ? null : n.kind === 'grau' ? `${n.to_degrees}º grau na faixa ${n.to_belt}` : n.to_belt ? `Faixa ${n.to_belt}` : 'Próxima faixa';
  const STATE = { prevista: ['Prevista', 'st-plan'], registrada: ['Realizada', 'st-done'], cancelada: ['Cancelada', 'st-off'] };
  const lessonMeta = l => [MOD[l.modality], LEVEL[l.level], l.instructor].filter(Boolean).map(esc).join(' · ');
  // Uma resposta que chega depois da troca de aluno ou de tela é descartada (não pinta dados de outro aluno na tela atual).
  const stale = c => c.student.id !== S.sid;

  // Mural de avisos (migração 011): os no ar hoje para o tipo desta conta (aluno ou responsável). Sem a migração (501) ou com erro,
  // a seção não aparece e o resto da tela segue normal. Texto longo: começo visível e o resto em "Ler tudo" (sem duplicar ao abrir).
  async function noticesBlock(c) {
    let d; try { d = await c.api('GET', '/api/portal/notices'); } catch { return ''; }
    if (!d || !d.notices || !d.notices.length) return '';
    const body = t => t.length > 280 ? `<p class="n-preview">${esc(t.slice(0, 240).trimEnd())}…</p><details class="n-more"><summary><span class="n-more-open">Ler tudo</span><span class="n-more-close">Mostrar menos</span></summary><p>${esc(t)}</p></details>` : `<p>${esc(t)}</p>`;
    return `<section class="card notices" aria-label="Avisos da academia"><div class="sec-head"><h2>Avisos da academia</h2></div>
      <ul class="notice-list">${d.notices.map(n => `<li class="notice${n.pinned ? ' pinned' : ''}">
        <b>${n.pinned ? '<span class="pill">Fixado</span> ' : ''}${esc(n.title)}</b>${body(n.body)}
        <span class="n-meta">${n.class ? `Turma ${esc(n.class.name)} · ${WD[n.class.weekday]} ${esc(n.class.start_time)} · ` : ''}${n.ends_on ? `até ${dshort(n.ends_on)}` : `desde ${dshort(n.starts_on)}`}</span></li>`).join('')}</ul></section>`;
  }

  // Atalho de check-in no Início: só leitura do que a API de check-in já devolve para hoje. Sem aulas hoje, sem migração (501)
  // ou em erro transitório, o bloco não aparece e o Início segue normal. Nenhuma escrita sai daqui: a ação continua em #/checkin.
  function ciStateOf(s) {
    const r = s.request && s.request.status !== 'cancelled' ? s.request : null;
    if (s.attended || (r && r.status === 'confirmed')) return 'confirmed';
    if (r && r.status === 'pending') return 'pending';
    if (s.cancelled) return 'cancelled';
    if (r && r.status === 'rejected') return s.open ? 'rejected-open' : 'rejected';
    if (s.open) return 'open';
    return s.phase === 'em_breve' ? 'soon' : 'ended';
  }
  // Check-in de hoje (GET .../checkin), buscado UMA vez e usado pelo cartão de check-in, pela Rotina da Semana e pela Agenda.
  // Sem o módulo (501) ou com erro: null, e as telas seguem sem o estado de check-in. 401 continua encerrando a sessão.
  async function fetchCheckin(c) {
    if (!VIEWS.checkin) return null;
    try { return await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/checkin`); }
    catch (err) { if (err.status === 401) throw err; return null; }
  }
  // Estado de check-in de UMA aula de hoje (mesmo horário e nome da grade). Presença oficial = attended (chamada) ou confirmação.
  const ciSlotFor = (ci, l) => ci && Array.isArray(ci.slots) ? ci.slots.find(s => s.start_time === l.start_time && s.name === l.name) || null : null;
  const CI_TAG = {
    open: ['ci-avail', 'Disponível para check-in'], 'rejected-open': ['ci-avail', 'Disponível para check-in'],
    pending: ['ci-wait', 'Check-in solicitado · aguardando confirmação do professor'],
    confirmed: ['ci-ok', 'Presença oficial confirmada'], rejected: ['ci-bad', 'Check-in recusado pelo professor']
  };
  function homeCheckinBlock(c, d) {
    if (stale(c) || !d || !Array.isArray(d.slots) || !d.slots.length) return '';
    const by = (k, f = () => true) => d.slots.find(s => ciStateOf(s) === k && f(s));
    const slot = by('pending') || by('confirmed', s => s.open) || by('rejected-open') || by('open') || by('soon')
      || d.slots.filter(s => ciStateOf(s) === 'confirmed').pop() || null;
    if (!slot) return '';
    const st = ciStateOf(slot);
    const meta = `${esc(slot.start_time)}–${esc(slot.end_time)}${MOD[slot.modality] ? ' · ' + MOD[slot.modality] : ''}`;
    const cfg = {
      open: ['is-open', 'Check-in aberto agora', 'Fazer check-in', true, 'Chegou na academia? Avise o professor em um toque.'],
      'rejected-open': ['is-open', 'Check-in disponível', 'Abrir check-in', true, 'A solicitação anterior foi recusada; você pode conferir ou pedir de novo.'],
      pending: ['is-wait', 'Aguardando confirmação', 'Ver status', false, 'Pedido enviado. O professor confirma a presença na aula.'],
      confirmed: ['is-good', 'Presença oficial confirmada hoje', 'Ver check-in', false, 'O professor confirmou: esta aula já conta na sua frequência. Bom treino!'],
      soon: ['is-soon', `Check-in abre às ${esc(slot.opens_at)}`, 'Ir para check-in', false, `Dá para avisar a partir de ${d.window_before_min} min antes da aula.`]
    }[st];
    if (!cfg) return '';
    const [cls, badge, cta, solid, note] = cfg;
    return `<section class="card home-ci ${cls}" aria-label="Check-in de hoje">
      <div class="home-ci-top">
        <div class="grow">
          <div class="home-ci-badge">${badge}</div>
          <b class="home-ci-name">${esc(slot.name)}</b>
          <div class="l-meta">${meta}</div>
        </div>
        <a class="btn sm${solid ? '' : ' ghost'} home-ci-cta" href="#/checkin">${cta} <span aria-hidden="true">→</span></a>
      </div>
      <p class="hint home-ci-note">${note}</p></section>`;
  }

  // ---------- Rotina da Semana (Sprint 3 · Aluno Completo, parte 1) ----------
  // Só leitura do que a API do portal já entrega para ESTE aluno: próxima aula, grade da semana (agenda), presenças oficiais
  // (attendance = chamada confirmada pela equipe) e o check-in de hoje. Check-in pedido NÃO conta como presença.
  const MONTH = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const soft = p => p.catch(e => { if (e.status === 401) throw e; return null; });
  function routineBlock(c, d, ci, wk, mo) {
    const today = d.today, mon = mondayOf(today), sun = addDays(mon, 6);
    const nx = d.next_lessons[0] || null;
    let state = '';
    if (nx && nx.date === today) {
      const sl = ciSlotFor(ci, nx), st = sl ? ciStateOf(sl) : null;
      if (st && CI_TAG[st]) state = `<span class="rt-state ${CI_TAG[st][0]}">${CI_TAG[st][1]}</span>`;
      else if (st === 'soon') state = `<span class="rt-state ci-soon">Check-in abre às ${esc(sl.opens_at)}</span>`;
    } else if (nx && VIEWS.checkin) state = '<span class="rt-state ci-soon">Check-in abre 30 min antes, no dia</span>';
    const next = nx ? `<div class="rt-next">
        <div class="date-chip${nx.date === today ? ' now' : ''}"><b>${dparts(nx.date).day}</b><span>${WDS[dparts(nx.date).wd]}</span></div>
        <div class="grow"><div class="eyebrow">Próxima aula · ${relDay(nx.date, today)}</div>
          <div class="l-top"><b>${esc(nx.name)}</b><span class="time">${esc(nx.start_time)}–${esc(nx.end_time)}</span></div>
          ${lessonMeta(nx) ? `<div class="l-meta">${lessonMeta(nx)}</div>` : ''}${state}</div></div>`
      : '<div class="rt-next rt-none"><div class="grow"><div class="eyebrow">Próxima aula</div><b>Nenhuma aula prevista nas próximas duas semanas.</b></div></div>';
    const items = wk && Array.isArray(wk.items) ? wk.items : null;
    const weekClasses = items ? items.filter(i => i.status !== 'cancelada').length : null;
    const weekOfficial = items ? items.filter(i => i.attended).length : null;
    const monthOfficial = mo && Array.isArray(mo.items) ? mo.items.length : null;
    const n = v => v == null ? '–' : v;
    const stat = (v, l) => `<div class="rt-stat"><b>${n(v)}</b><span>${l}</span></div>`;
    const act = (href, label, sub, primary) => `<a class="rt-act${primary ? ' primary' : ''}" href="${href}"><b>${label}</b><small>${sub}</small></a>`;
    const ciSub = !ci || !Array.isArray(ci.slots) || !ci.slots.length ? 'Sem aula hoje' : ci.slots.some(s => ['open', 'rejected-open'].includes(ciStateOf(s))) ? 'Aberto agora'
      : ci.slots.some(s => ciStateOf(s) === 'pending') ? 'Aguardando professor' : 'Ver aulas de hoje';
    return `<section class="card rt" aria-label="Rotina da semana">
        <div class="sec-head"><h2>Rotina da semana</h2><span class="rt-range">${dshort(mon)} – ${dshort(sun)}</span></div>
        ${next}
        <div class="rt-stats">${stat(weekClasses, 'aulas na grade da semana')}${stat(weekOfficial, 'presenças oficiais na semana')}${stat(monthOfficial, `presenças oficiais em ${MONTH[dparts(today).mon]}`)}</div>
        <nav class="rt-acts" aria-label="Atalhos da rotina">
          ${VIEWS.checkin ? act('#/checkin', 'Fazer check-in', ciSub, ci && ci.slots && ci.slots.some(s => ['open', 'rejected-open'].includes(ciStateOf(s)))) : ''}
          ${act('#/agenda', 'Ver agenda', 'Semana e presenças', false)}
          ${VIEWS.mensalidades ? act('#/mensalidades', 'Mensalidades', 'Situação e recibos', false) : ''}
        </nav>
        <p class="hint rt-note">Check-in é um aviso de que você chegou. A presença só vale oficialmente depois que o professor confirma.</p>
      </section>`;
  }
  // Espaço reservado para o módulo de Evolução/Graduação e Eventos: prioriza override em TatamePortalSlots.evolucao
  // e, por padrão, injeta o cartão compacto window.TatameAlunoEvolucao.renderSummaryCard usando EXCLUSIVAMENTE presenças oficiais.
  async function evolutionSlot(c, homeData) {
    const f = window.TatamePortalSlots && typeof window.TatamePortalSlots.evolucao === 'function' ? window.TatamePortalSlots.evolucao : null;
    let html = '';
    if (f) {
      try { html = await f(c) || ''; } catch (e) { if (e && e.status === 401) throw e; html = ''; }
    } else if (homeData && window.TatameAlunoEvolucao && typeof window.TatameAlunoEvolucao.renderSummaryCard === 'function') {
      html = window.TatameAlunoEvolucao.renderSummaryCard({
        student: homeData.student,
        official_attendances: homeData.attendance.total,
        last_30d: homeData.attendance.last_30d,
        progress: homeData.progress,
        studentName: c.me.students.length > 1 ? c.student.name : '',
        href: '#/progresso'
      }) || '';
    }
    return `<section class="pt-slot" id="pt-slot-evolucao" data-slot="evolucao-eventos" aria-label="Evolução e eventos"${html ? '' : ' hidden'}>${html}</section>`;
  }

  async function homeView(c) {
    const sid = encodeURIComponent(c.student.id), t0 = todaySP(), mon0 = mondayOf(t0);
    const [d, nb, ciData, extra, wk, mo] = await Promise.all([
      c.api('GET', `/api/portal/students/${sid}`),
      noticesBlock(c),
      fetchCheckin(c),
      window.TatamePortalHomeBlocks ? window.TatamePortalHomeBlocks(c) : Promise.resolve({ top: '', bottom: '' }),
      soft(c.api('GET', `/api/portal/students/${sid}/agenda?from=${mon0}&to=${addDays(mon0, 6)}`)),
      soft(c.api('GET', `/api/portal/students/${sid}/attendance?from=${t0.slice(0, 8)}01&to=${t0}`))
    ]);
    if (stale(c)) return null;
    const slot = await evolutionSlot(c, d);
    if (stale(c)) return null;
    const ci = homeCheckinBlock(c, ciData), rt = routineBlock(c, d, ciData, wk, mo);
    const s = d.student, a = d.attendance, p = d.progress, today = d.today, nx = nextLabel(p.next);
    const lessons = d.next_lessons.map(l => `<li class="lesson">
        <div class="date-chip${l.date === today ? ' now' : ''}"><b>${dparts(l.date).day}</b><span>${WDS[dparts(l.date).wd]}</span></div>
        <div class="grow"><div class="l-top"><b>${esc(l.name)}</b><span class="time">${esc(l.start_time)}–${esc(l.end_time)}</span></div>
          <div class="l-meta">${relDay(l.date, today)}${lessonMeta(l) ? ' · ' + lessonMeta(l) : ''}</div></div></li>`).join('');
    return rt + ci + slot + (extra && extra.top ? extra.top : '') + nb + `<section class="card hero">
        <div class="hero-row"><div><div class="eyebrow">Graduação atual</div><h2 class="hero-title">${esc(beltName(s.belt, s.degrees))}</h2></div>
          ${s.status === 'trancado' ? '<span class="pill warn">Matrícula trancada</span>' : ''}</div>
        ${beltBar(s.belt, s.degrees)}
        ${d.instructors.length ? `<div class="teacher"><span class="avatar sm">${esc(initials(d.instructors[0]))}</span><div><div class="eyebrow">Professor responsável</div><b>${d.instructors.map(esc).join(', ')}</b></div></div>` : ''}
      </section>
      <section class="stats">
        <div class="stat"><span class="stat-n">${a.last_30d}</span><span class="stat-l">aulas em 30 dias</span></div>
        <div class="stat"><span class="stat-n">${String(a.weekly_avg).replace('.', ',')}</span><span class="stat-l">por semana (média)</span></div>
        <div class="stat"><span class="stat-n">${a.total}</span><span class="stat-l">aulas no total</span></div>
        <div class="stat"><span class="stat-n sm">${ago(a.last, today)}</span><span class="stat-l">última aula</span></div>
      </section>
      <section class="card">
        <div class="sec-head"><h2>Próxima graduação</h2><div class="sec-head-r">${p.ready ? '<span class="pill good">Critérios cumpridos</span>' : ''}<a class="link-btn" href="#/progresso">Ver critérios</a></div></div>
        ${nx ? `<div class="prog"><div class="prog-top"><b>${esc(nx)}</b><span>${p.pct}%</span></div>
            <div class="bar" role="progressbar" aria-valuenow="${p.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Progresso até ${esc(nx)}"><i style="width:${Math.max(2, Math.min(100, p.pct))}%"></i></div>
            <p class="hint">${p.ready ? 'Você já cumpriu os critérios. A graduação é decidida pelo seu professor.' : 'Tempo de faixa, aulas e técnicas definidos pela academia.'}</p></div>`
          : '<p class="hint">Nenhuma graduação prevista agora.</p>'}
      </section>
      <section class="card">
        <div class="sec-head"><h2>Próximas aulas</h2><a class="link-btn" href="#/agenda">Ver agenda</a></div>
        ${lessons ? `<ul class="lessons">${lessons}</ul>` : '<div class="empty">Nenhuma aula prevista nas próximas duas semanas.</div>'}
      </section>` + (extra && extra.bottom ? extra.bottom : '');
  }

  // Agenda: uma semana por vez (segunda a domingo), até 6 semanas para trás ou para frente da atual. 7 dias por consulta (a API aceita até 42).
  const WEEK_SPAN = 6;
  function renderAgendaHtml(d, from, to, off) {
    const mods = ['gi', 'nogi', 'livre'].filter(m => d.items.some(i => i.modality === m));
    const mineTotal = d.items.filter(i => i.attended).length;
    const validFilters = new Set(['all', ...mods, ...(mineTotal ? ['mine'] : [])]);
    if (!validFilters.has(S.agFilter)) S.agFilter = 'all';
    const match = it => S.agFilter === 'all' ? true : S.agFilter === 'mine' ? !!it.attended : it.modality === S.agFilter;
    const allByDay = new Map(); for (const it of d.items) { if (!allByDay.has(it.date)) allByDay.set(it.date, []); allByDay.get(it.date).push(it); }
    const byDay = new Map(); for (const it of d.items) { if (!match(it)) continue; if (!byDay.has(it.date)) byDay.set(it.date, []); byDay.get(it.date).push(it); }
    const total = d.items.filter(i => i.status !== 'cancelada').length;
    const shown = [...byDay.values()].reduce((t, arr) => t + arr.filter(i => i.status !== 'cancelada').length, 0);
    const weekDays = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const strip = `<div class="day-strip" role="navigation" aria-label="Dias da semana">${weekDays.map(day => {
      const p = dparts(day), arr = allByDay.get(day) || [], hasMine = arr.some(i => i.attended), hasActive = arr.some(i => i.status !== 'cancelada');
      const isToday = day === d.today;
      return `<button type="button" class="ds-btn${isToday ? ' today' : ''}${hasMine ? ' mine' : hasActive ? ' has' : ''}" data-act="jump-day" data-day="${day}" aria-label="${WD[p.wd]}, ${dshort(day)}${isToday ? ' (hoje)' : ''}">
        <span>${WDS[p.wd]}</span><b>${p.day}</b><i class="ds-dot" aria-hidden="true"></i></button>`;
    }).join('')}</div>`;
    const showFilters = mods.length > 1 || mineTotal > 0;
    const filters = showFilters ? `<div class="ag-filters" role="group" aria-label="Filtrar aulas da semana">
        <button type="button" class="f-chip${S.agFilter === 'all' ? ' on' : ''}" data-act="ag-filter" data-v="all" aria-pressed="${S.agFilter === 'all'}">Todas</button>
        ${mods.map(m => `<button type="button" class="f-chip${S.agFilter === m ? ' on' : ''}" data-act="ag-filter" data-v="${m}" aria-pressed="${S.agFilter === m}">${MOD[m]}</button>`).join('')}
        ${mineTotal ? `<button type="button" class="f-chip${S.agFilter === 'mine' ? ' on' : ''}" data-act="ag-filter" data-v="mine" aria-pressed="${S.agFilter === 'mine'}">Minhas presenças (${mineTotal})</button>` : ''}
      </div>` : '';
    const days = weekDays.map(day => {
      const list = byDay.get(day) || [], isToday = day === d.today, past = day < d.today;
      return `<section class="day${isToday ? ' today' : ''}${past ? ' past' : ''}" id="day-${day}" aria-label="${WD[dparts(day).wd]}, ${dshort(day)}">
        <header class="day-head"><span class="day-wd">${isToday ? 'Hoje' : WD[dparts(day).wd]}</span><span class="day-dt">${dshort(day)}</span></header>
        ${list.length ? `<ul class="slots">${list.map(l => { const [lab, cls] = STATE[l.status] || [l.status, ''];
            const sl = isToday && !l.attended && l.status !== 'cancelada' ? ciSlotFor(d.ci, l) : null, cst = sl ? ciStateOf(sl) : null;
            const canCi = isToday && l.status === 'prevista' && !l.attended && !!VIEWS.checkin && (!d.ci || !cst || ['open', 'rejected-open'].includes(cst));
            const ciTag = l.attended ? '<span class="pill good ci-ok">Presença oficial</span>'
              : cst === 'pending' ? '<span class="pill warn ci-wait">Check-in solicitado · aguardando professor</span>'
              : cst === 'rejected' ? '<span class="pill red ci-bad">Check-in recusado</span>'
              : cst === 'soon' ? `<span class="pill ci-soon">Check-in às ${esc(sl.opens_at)}</span>` : '';
            return `<li class="slot ${cls}${l.attended ? ' mine' : ''}">
            <span class="slot-time">${esc(l.start_time)}<small>${esc(l.end_time)}</small></span>
            <div class="grow"><b>${esc(l.name)}</b><div class="l-meta">${lessonMeta(l)}</div></div>
            <div class="slot-tags">${ciTag}<span class="pill ${cls}">${l.status === 'cancelada' && l.cancel_kind === 'holiday' ? 'Feriado' : lab}</span>${canCi ? '<a class="slot-ci" href="#/checkin">Disponível para check-in →</a>' : ''}</div></li>`; }).join('')}</ul>`
          : `<div class="day-empty">${S.agFilter === 'all' ? 'Sem aulas' : 'Nenhuma aula neste filtro'}</div>`}</section>`;
    }).join('');
    return `<div class="ps-ag-bar"><a class="btn ghost sm" href="#/turmas">Turmas e matrículas</a><a class="btn ghost sm" href="#/eventos">Eventos e campeonatos</a></div>
      <div class="weekbar">
        <button class="icon-btn" data-act="week" data-d="-1" ${off <= -WEEK_SPAN ? 'disabled' : ''} aria-label="Semana anterior">‹</button>
        <div class="week-label"><b>${dshort(from)} – ${dshort(to)}</b><span>${off === 0 ? 'Esta semana' : off === 1 ? 'Próxima semana' : off === -1 ? 'Semana passada' : off > 0 ? `Daqui a ${off} semanas` : `Há ${-off} semanas`}</span></div>
        <button class="icon-btn" data-act="week" data-d="1" ${off >= WEEK_SPAN ? 'disabled' : ''} aria-label="Próxima semana">›</button></div>
      ${off !== 0 ? '<div class="center"><button class="link-btn" data-act="week" data-d="0">Voltar para esta semana</button></div>' : ''}
      ${strip}${filters}
      <p class="week-sum">${S.agFilter === 'all' ? `${total} aula${total === 1 ? '' : 's'} na semana${mineTotal ? ` · <b>você esteve em ${mineTotal}</b>` : ''}` : `Mostrando ${shown} de ${total} aula${total === 1 ? '' : 's'} · <button type="button" class="link-btn" data-act="ag-filter" data-v="all">Mostrar todas</button>`}</p>
      <div class="legend"><span><i class="dot st-plan"></i>Prevista</span><span><i class="dot st-done"></i>Realizada</span><span><i class="dot st-off"></i>Cancelada</span><span><i class="dot mine"></i>Presença oficial</span></div>
      ${d.ci ? '<p class="hint ci-legend"><b>Check-in:</b> <span class="pill ci-avail-l">disponível</span> → <span class="pill warn">aguardando professor</span> → <span class="pill good">presença oficial</span>. Só a confirmação do professor conta como presença.</p>' : ''}
      <div class="week">${days}</div>
      <p class="hint note">A agenda mostra a grade de toda a academia; as presenças marcadas são só suas.</p>`;
  }
  async function agendaView(c) {
    const today = todaySP(), base = mondayOf(today);
    if (!S.week) S.week = base;
    const off = Math.round((dnum(S.week) - dnum(base)) / 7);
    const from = S.week, to = addDays(S.week, 6);
    const [d, ci] = await Promise.all([
      c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/agenda?from=${from}&to=${to}`),
      from <= today && today <= to ? fetchCheckin(c) : Promise.resolve(null)
    ]);
    if (stale(c)) return null;
    d.ci = ci;   // estados de check-in de hoje (o filtro redesenha a partir do cache e continua com eles)
    S.agCache = { sid: c.student.id, from, to, off, d };
    return renderAgendaHtml(d, from, to, off);
  }

  // ---------- telas autenticadas: registro pronto para a P6 (início, agenda) e a P7 (presença, progresso, perfil) ----------
  // Cada tela recebe { student, me, api: authed } e devolve HTML (ou uma Promise). O aluno vem SEMPRE da lista de /api/portal/me.
  const soon = (title, text, icon) => `<div class="card soon"><div class="ico">${ICON[icon]}</div><h2>${title}</h2><p>${text}</p></div>`;
  const VIEWS = {
    inicio: { label: 'Início', title: c => `Olá, ${esc(c.me.account.name.split(' ')[0])}`, sub: c => c.me.students.length > 1 ? `Vendo: ${esc(c.student.name)}` : 'Seu treino em um lugar só.',
      render: homeView },
    agenda: { label: 'Agenda', title: () => 'Agenda', sub: c => c.me.students.length > 1 ? `Grade da academia · presenças de ${esc(c.student.name.split(' ')[0])}` : 'Grade da academia e as suas presenças.',
      render: agendaView },
    presenca: { label: 'Presença', title: () => 'Presença', sub: c => c.me.students.length > 1 ? `Aulas em que ${esc(c.student.name.split(' ')[0])} esteve.` : 'Aulas em que você esteve.',
      render: attendanceView },
    progresso: { label: 'Progresso', title: () => 'Progresso', sub: () => 'Faixa, graus e o caminho até a próxima graduação.',
      render: progressView },
    perfil: { label: 'Perfil', title: () => 'Perfil', sub: () => 'Sua conta no portal.', render: profileView },
    familia: { label: 'Família', title: () => 'Meus filhos', wide: true,
      sub: c => c.me.students.length > 1 ? `O dia de cada um, lado a lado. Toque em um nome para ver o portal dele.` : `O dia de ${firstName(c.me.students[0].name)}, em um só lugar.`, render: familyView }
  };
  VIEWS.diario = { label: 'Diário', title: () => routeArg() ? 'Diário da aula' : 'Diário de aulas',
    sub: c => routeArg() ? 'O que o professor registrou desta aula.' : c.me.students.length > 1 ? `Aulas em que ${esc(c.student.name.split(' ')[0])} esteve, com o que foi trabalhado.` : 'O que foi trabalhado nas aulas em que você esteve.',
    render: c => routeArg() ? journalDetail(c, routeArg()) : journalView(c) };
  const NAV = ['inicio', 'agenda', 'diario', 'presenca', 'progresso', 'perfil'];
  const NAV_PARENT = {};
  // Telas em arquivos próprios (ex.: aluno/checkin.js e aluno/autoservico.js) se registram aqui: tela, ícone e posição na
  // navegação. Recebem o mesmo contexto das outras telas ({ student, me, api }); toda regra de acesso continua no servidor.
  window.TatamePortal = Object.freeze({
    addView(key, view, icon, after) { if (VIEWS[key]) return; VIEWS[key] = view; ICON[key] = icon; NAV.splice(NAV.indexOf(after) + 1, 0, key); },
    addPage(key, view, parentNav) { if (VIEWS[key]) return; VIEWS[key] = view; if (parentNav) NAV_PARENT[key] = parentNav; },
    isCurrent: (c, key) => route() === key && !stale(c),
    // Família (Sprint 4): agrupar entregas iguais de irmãos e o selo com o nome do filho, para as telas de mensagens.
    groupMessages: items => groupMessages(items),
    kidTag: (me, kid) => kidTag(me, kid),
    // Termo e PAR-Q (aluno/termo.js): a tela precisa da sessão, da raiz e de recarregar a conta depois do aceite.
    authed: (...a) => authed(...a), root, getMe: () => S.me, academy: () => S.academy, render: () => render(),
    refreshMe: async () => { S.me = await authed('GET', '/api/portal/me'); }
  });

  // ---------- Diário de aulas (Portal) ----------
  // O servidor só devolve registros PUBLICADOS de aulas em que este aluno tem presença. Blocos de 180 dias, do mais recente.
  const J_BLOCK = 180;
  let jBlocks = 1, jFor = null, jCache = null, jQuery = '', jOnlyGuide = false;
  const MONTHS_L = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const normTxt = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const techGroups = list => { const g = new Map(); for (const t of list) { if (!g.has(t.category)) g.set(t.category, []); g.get(t.category).push(t.name); } return [...g.entries()]; };
  function renderJournalResults(items, today, oldest) {
    const q = normTxt(jQuery.trim());
    const filtered = items.filter(i => {
      if (jOnlyGuide && !i.guidance) return false;
      if (!q) return true;
      const hay = normTxt([i.name, i.objective, i.content, i.guidance, ...i.techniques.map(t => t.name)].filter(Boolean).join(' '));
      return hay.includes(q);
    });
    const active = !!q || jOnlyGuide;
    const status = active ? `<div class="j-res-bar"><span>${filtered.length} de ${items.length} registro${items.length === 1 ? '' : 's'}</span><button type="button" class="link-btn" data-act="j-clear">Limpar filtro</button></div>` : '';
    if (!filtered.length) {
      return `${status}<div class="card j-empty"><h2>Nenhum registro encontrado</h2>
        <p>Tente outro termo ou limpe o filtro para ver todas as aulas com diário.</p>
        <p style="margin-top:12px"><button type="button" class="btn ghost sm" data-act="j-clear">Limpar filtro</button></p></div>`;
    }
    const byMonth = new Map(); for (const i of filtered) { const k = i.date.slice(0, 7); if (!byMonth.has(k)) byMonth.set(k, []); byMonth.get(k).push(i); }
    return `${status}${[...byMonth.entries()].map(([k, arr]) => `<h2 class="j-month">${cap(MONTHS_L[+k.slice(5) - 1])} <span>${k.slice(0, 4)}</span></h2>
        <div class="j-list">${arr.map(i => `<a class="j-card" href="#/diario/${encodeURIComponent(i.lesson_id)}">
          <div class="date-chip${i.date === today ? ' now' : ''}"><b>${dparts(i.date).day}</b><span>${WDS[dparts(i.date).wd]}</span></div>
          <div class="grow"><div class="l-top"><b>${esc(i.name)}</b><span class="time">${esc(i.start_time)}</span></div>
            ${i.objective ? `<div class="j-obj">${esc(i.objective)}</div>` : ''}
            <p class="j-excerpt">${esc(i.content)}</p>
            <div class="j-tags">${i.techniques.slice(0, 3).map(t => `<span class="pill">${esc(t.name)}</span>`).join('')}${i.techniques.length > 3 ? `<span class="pill">+${i.techniques.length - 3}</span>` : ''}${i.guidance ? '<span class="pill red">Orientação</span>' : ''}</div></div>
          <span class="j-arrow" aria-hidden="true">›</span></a>`).join('')}</div>`).join('')}
      <div class="center" style="margin-top:14px">${jBlocks < 4 ? `<button class="btn ghost sm" data-act="j-more">Ver registros anteriores a ${dshort(oldest)}</button>` : '<span class="hint">Mostrando os últimos 2 anos.</span>'}</div>`;
  }
  async function journalView(c) {
    if (jFor !== c.student.id) { jFor = c.student.id; jBlocks = 1; jQuery = ''; jOnlyGuide = false; }
    const today = todaySP(), calls = [];
    for (let b = 0; b < jBlocks; b++) { const to = addDays(today, -J_BLOCK * b), from = addDays(to, -(J_BLOCK - 1)); calls.push(c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/journal?from=${from}&to=${to}`)); }
    const res = await Promise.all(calls);
    if (stale(c)) return null;
    const items = res.flatMap(r => r.items), oldest = res.at(-1).from;
    jCache = { sid: c.student.id, items, today, oldest };
    if (!items.length && jBlocks === 1) return `<div class="card j-empty"><div class="ico">${ICON.diario}</div><h2>Nenhum registro ainda</h2>
      <p>Quando o professor publicar o diário de uma aula em que ${c.me.students.length > 1 ? esc(c.student.name.split(' ')[0]) + ' esteve' : 'você esteve'}, ele aparece aqui: o conteúdo, as técnicas e as orientações.</p></div>
      <div class="center"><button class="link-btn" data-act="j-more">Procurar em meses anteriores</button></div>`;
    const tech = new Set(items.flatMap(i => i.techniques.map(t => t.name)));
    const guideN = items.filter(i => i.guidance).length;
    if (!guideN) jOnlyGuide = false;
    const tools = items.length >= 2 ? `<div class="j-tools" role="search">
        <input class="input j-search" id="j-q" type="search" inputmode="search" placeholder="Buscar aula, técnica ou objetivo…" value="${esc(jQuery)}" aria-label="Buscar no diário de aulas">
        ${guideN ? `<button type="button" class="f-chip${jOnlyGuide ? ' on' : ''}" data-act="j-guide" aria-pressed="${jOnlyGuide}">Com orientação (${guideN})</button>` : ''}
      </div>` : '';
    return `<section class="stats j-sum">
        <div class="stat"><span class="stat-n">${items.length}</span><span class="stat-l">aula${items.length === 1 ? '' : 's'} com diário</span></div>
        <div class="stat"><span class="stat-n">${tech.size}</span><span class="stat-l">técnica${tech.size === 1 ? '' : 's'} trabalhada${tech.size === 1 ? '' : 's'}</span></div>
        <div class="stat"><span class="stat-n sm">${items[0] ? relDay(items[0].date, today).replace(/^(\w)/, x => x.toUpperCase()) : '—'}</span><span class="stat-l">último registro</span></div></section>
      ${tools}<div id="j-results">${renderJournalResults(items, today, oldest)}</div>`;
  }
  async function journalDetail(c, lessonId) {
    const e = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/journal/${encodeURIComponent(lessonId)}`).catch(err => { if (err.status === 404) return null; throw err; });
    if (stale(c)) return null;
    if (!e) return `<div class="card soon"><h2>Registro não encontrado</h2><p>Este diário não está disponível para ${c.me.students.length > 1 ? esc(c.student.name.split(' ')[0]) : 'você'}.</p><p style="margin-top:14px"><a class="btn ghost sm" href="#/diario">Voltar ao diário</a></p></div>`;
    const p = dparts(e.date);
    return `<a class="link-btn j-back" href="#/diario">‹ Diário de aulas</a>
      <section class="card hero j-hero"><div class="j-hero-top"><div class="date-chip big"><b>${p.day}</b><span>${MONTHS_L[p.mon].slice(0, 3).toUpperCase()}</span></div>
        <div class="grow"><h2 class="hero-title" style="margin:0 0 4px !important">${esc(e.name)}</h2>
          <div class="l-meta">${WD[p.wd]}, ${dshort(e.date)} de ${e.date.slice(0, 4)} · ${esc(e.start_time)}–${esc(e.end_time)}${MOD[e.modality] ? ' · ' + MOD[e.modality] : ''}</div>
          ${e.instructor ? `<div class="teacher" style="margin-top:12px;padding-top:12px"><span class="avatar sm">${esc(initials(e.instructor))}</span><div><div class="eyebrow">Professor</div><b>${esc(e.instructor)}</b></div></div>` : ''}</div></div>
        <span class="pill good j-present">Você esteve nesta aula</span></section>
      ${e.objective ? `<section class="card j-goal"><div class="eyebrow">Objetivo da aula</div><p>${esc(e.objective)}</p></section>` : ''}
      <section class="card"><h2>O que foi trabalhado</h2><p class="j-text">${esc(e.content)}</p></section>
      ${e.techniques.length ? `<section class="card"><h2>Técnicas</h2>${techGroups(e.techniques).map(([cat, names]) => `<div class="j-cat"><span class="eyebrow">${esc(cat)}</span><div class="j-tags">${names.map(n => `<span class="pill">${esc(n)}</span>`).join('')}</div></div>`).join('')}</section>` : ''}
      ${e.movements.length ? `<section class="card"><h2>Movimentos e detalhes</h2><ol class="j-moves">${e.movements.map(m => `<li>${esc(m)}</li>`).join('')}</ol></section>` : ''}
      ${e.guidance ? `<section class="card j-guide"><div class="j-guide-h">${ICON.perfil}<div><div class="eyebrow">Orientação do professor</div><b>Para treinar até a próxima aula</b></div></div><p class="j-text">${esc(e.guidance)}</p></section>` : ''}
      <div class="j-foot"><a class="btn ghost sm" href="#/diario">‹ Voltar ao diário</a></div>
      <p class="hint note">Registro publicado em ${dshort(e.published_at.slice(0, 10))} de ${e.published_at.slice(0, 4)}.</p>`;
  }
  // A tela Família só existe para contas com dois ou mais alunos liberados pelo servidor.
  // Hub "Meus filhos": todo responsável (mesmo com um filho só) e qualquer conta com mais de um aluno vinculado.
  const hasFamily = me => !!me && (me.students.length > 1 || (me.account && me.account.kind === 'guardian'));
  const navFor = me => hasFamily(me) ? ['familia', ...NAV] : NAV;
  // Barra de filhos (2 ou mais): "Família" leva ao hub; cada nome troca o contexto de QUALQUER tela sem recarregar.
  function kidBar(r, student, many) {
    if (!many) return '';
    const onHub = r === 'familia';
    return `<div class="kid-bar" role="group" aria-label="Escolher filho">
      ${hasFamily(S.me) ? `<button type="button" class="kb-item kb-all${onHub ? ' on' : ''}" data-act="kid-hub" aria-pressed="${onHub}">Família</button>` : ''}
      ${S.me.students.map(s => { const on = !onHub && s.id === student.id; return `<button type="button" class="kb-item${on ? ' on' : ''}" data-act="switch-kid" data-id="${esc(s.id)}" aria-pressed="${on}"><span class="kb-av" aria-hidden="true">${esc(initials(s.name))}</span>${esc(String(s.name).split(' ')[0])}</button>`; }).join('')}
    </div>`;
  }
  // Trocar de filho: nada do anterior sobrevive (caches por aluno, busca e filtros do diário, dia escolhido na presença); os módulos
  // (check-in, mensalidades, evolução) já conferem o aluno a cada desenho (P.isCurrent / CI.sid) e recebem o evento abaixo.
  function switchKid(id, to) {
    const changed = id !== S.sid;
    S.sid = id; store.set('tp-sid', id);
    if (changed) {
      S.agCache = null; S.attCache = null; S.attDay = null; jCache = null; jQuery = ''; jOnlyGuide = false; jBlocks = 1; S.kidSwap = true;
      document.dispatchEvent(new CustomEvent('tatame:kid-change', { detail: { id } }));
    }
    if (to && route() !== to) go(to); else render();
  }

  // ---------- Família (P8): visão consolidada. Uma consulta GET /api/portal/students/:id por aluno da lista do servidor ----------
  // Cada aluno é pedido e exibido isolado (o Worker confere cada id). Falha de um não derruba os outros. Uma rodada que termina
  // depois de o responsável sair da tela (ou de outra rodada começar) é descartada.
  // ---------- Meus filhos (Sprint 4 · Experiência da Família) ----------
  // Hub do responsável: um cartão por filho com VÍNCULO ATIVO (a lista vem de /api/portal/me; o servidor recusa qualquer outro).
  // Hoje: presença oficial (chamada) > check-in aguardando > check-in disponível > próxima aula. Mensalidade: só leitura.
  let famSeq = 0;
  const firstName = n => esc(String(n || '').split(' ')[0]);
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const brl = cents => BRL.format((cents || 0) / 100);
  const dbr = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '';
  function kidToday(d, ci) {
    const slots = ci && Array.isArray(ci.slots) ? ci.slots : [];
    const by = k => slots.find(s => (Array.isArray(k) ? k : [k]).includes(ciStateOf(s)));
    const conf = by('confirmed'), pend = by('pending'), open = by(['open', 'rejected-open']);
    if (conf) return { tone: 'ok', text: 'Presença oficial confirmada hoje', sub: `${conf.start_time}, ${conf.name}` };
    if (pend) return { tone: 'wait', text: 'Check-in aguardando o professor', sub: `${pend.start_time}, ${pend.name}. Ainda não conta como presença.` };
    if (open) return { tone: 'avail', text: 'Check-in disponível agora', sub: `${open.start_time}, ${open.name}` };
    const n = d.next_lessons[0];
    return n ? { tone: 'next', text: `Próxima aula: ${relDay(n.date, d.today).toLowerCase()}, ${n.start_time}`, sub: n.name }
      : { tone: 'none', text: 'Nenhuma aula nas próximas duas semanas', sub: '' };
  }
  function kidFinance(fin) {
    if (!fin || !fin.summary) return null;
    const s = fin.summary;
    if (s.overdue_cents > 0) return { bad: true, text: `${brl(s.overdue_cents)} vencido${s.overdue_count > 1 ? 's' : ''}` };
    if (s.next_due) return { bad: false, text: `Em dia, vence em ${dbr(s.next_due.date)}` };
    if (s.open_cents > 0) return { bad: false, text: `${brl(s.open_cents)} em aberto` };
    return { bad: false, text: 'Nada em aberto' };
  }
  function kidCard(c, kid, d, ci, fin) {
    const s = d.student, a = d.attendance, p = d.progress, nx = nextLabel(p.next), t = kidToday(d, ci), f = kidFinance(fin);
    const links = [VIEWS.checkin && ['checkin', 'Check-in'], ['agenda', 'Agenda'], ['diario', 'Diário'], c.me.finance && VIEWS.mensalidades && ['mensalidades', 'Mensalidades']].filter(Boolean);
    return `<article class="kc" aria-label="${esc(kid.name)}" style="--belt:${BELT[s.belt] || '#888'}">
      ${beltBar(s.belt, s.degrees)}
      <div class="kc-id"><h2 class="kc-name">${esc(kid.name)}</h2>
        <p class="kc-belt">${esc(beltName(s.belt, s.degrees))}${s.status === 'trancado' ? ' <span class="pill warn">Matrícula trancada</span>' : ''}</p></div>
      <div class="kc-today kc-${t.tone}"><span class="kc-dot" aria-hidden="true"></span><div class="grow"><b>${esc(t.text)}</b>${t.sub ? `<span>${esc(t.sub)}</span>` : ''}</div></div>
      <dl class="kc-facts">
        <div><dt>Presenças oficiais</dt><dd><b>${a.last_30d}</b> nos últimos 30 dias</dd></div>
        ${nx ? `<div><dt>Próxima graduação</dt><dd><b>${p.pct}%</b> até ${esc(nx.replace(/ na faixa .*/, '').replace(/^([0-9]+º grau)$/, 'o $1'))}</dd></div>` : ''}
        ${f ? `<div><dt>Mensalidade</dt><dd${f.bad ? ' class="kc-bad"' : ''}>${esc(f.text)}</dd></div>` : ''}
      </dl>
      <div class="kc-acts"><button type="button" class="btn ghost kc-open" data-act="open-kid" data-id="${esc(kid.id)}">Ver o portal de ${firstName(kid.name)}</button>
        <div class="kc-links" role="group" aria-label="Atalhos de ${esc(kid.name)}">${links.map(([k, l]) => `<button type="button" class="kc-link" data-act="open-kid-area" data-id="${esc(kid.id)}" data-area="${k}">${l}</button>`).join('')}</div></div>
    </article>`;
  }
  const kidCardErr = (kid, err) => `<article class="kc kc-err" aria-label="${esc(kid.name)}"><div class="kc-id"><h2 class="kc-name">${esc(kid.name)}</h2>
      <p class="kc-belt">${esc(err && err.message || 'Não foi possível carregar os dados agora.')}</p></div>
      <div class="kc-acts"><button class="btn ghost sm" data-act="retry">Tentar de novo</button></div></article>`;

  // Mensagens da família. O servidor gera UMA entrega por (responsável, filho) e já identifica o filho; a mesma comunicação para
  // dois irmãos chega como duas entregas iguais. Aqui elas viram UM item com o selo de cada filho (nada é duplicado na tela) e
  // confirmar a leitura confirma todas as entregas do grupo. Textos diferentes (personalizados por filho) continuam separados.
  function groupMessages(items) {
    const map = new Map();
    for (const m of items || []) {
      const k = [m.title, m.body, m.category, (m.sent_at || '').slice(0, 10)].join('\u0000');
      let g = map.get(k);
      if (!g) { g = { key: k, ids: [], unreadIds: [], title: m.title, body: m.body, category: m.category, sent_at: m.sent_at, kids: [], general: false }; map.set(k, g); }
      g.ids.push(m.id); if (!m.read) g.unreadIds.push(m.id);
      if ((m.sent_at || '') > (g.sent_at || '')) g.sent_at = m.sent_at;
      if (m.student_id) { if (!g.kids.some(x => x.id === m.student_id)) g.kids.push({ id: m.student_id, name: m.student_name || 'Aluno' }); }
      else g.general = true;
    }
    return [...map.values()].map(g => ({ ...g, read: !g.unreadIds.length })).sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')));
  }
  // Selo do filho: a cor é a da faixa dele (identidade do próprio aluno, nunca azul de interface).
  const kidTag = (me, kid) => {
    const s = me.students.find(x => x.id === kid.id);
    return `<span class="kid-tag"><span class="kid-tag-av" aria-hidden="true">${esc(initials(kid.name))}</span>${firstName(s ? s.name : kid.name)}</span>`;
  };

  async function familyView(c) {
    const seq = ++famSeq, kids = c.me.students;
    const per = kid => { const sid = encodeURIComponent(kid.id); return Promise.all([
      c.api('GET', `/api/portal/students/${sid}`),
      VIEWS.checkin ? soft(c.api('GET', `/api/portal/students/${sid}/checkin`)) : null,
      c.me.finance ? soft(c.api('GET', `/api/portal/students/${sid}/finance`)) : null
    ]); };
    const [res, msgs, nb] = await Promise.all([Promise.allSettled(kids.map(per)), soft(c.api('GET', '/api/portal/messages')), noticesBlock(c)]);
    if (seq !== famSeq || route() !== 'familia') return null;
    if (res.some(r => r.status === 'rejected' && r.reason && r.reason.status === 401)) return null;
    const cards = res.map((r, i) => {
      const kid = kids[i];
      return r.status === 'fulfilled' && r.value[0] && r.value[0].student && r.value[0].student.id === kid.id ? kidCard(c, kid, ...r.value) : kidCardErr(kid, r.reason);
    }).join('');
    const groups = msgs && Array.isArray(msgs.items) ? groupMessages(msgs.items) : [];
    const unread = groups.filter(g => !g.read).length;
    const msgList = groups.slice(0, 3).map(g => `<li class="fm-item${g.read ? '' : ' is-new'}">
        <div class="fm-kids">${g.kids.map(k => kidTag(c.me, k)).join('')}${g.general ? '<span class="kid-tag kid-tag-all">Para você</span>' : ''}</div>
        <b>${esc(g.title)}</b><span class="fm-when">${g.sent_at ? dshort(g.sent_at.slice(0, 10)) : ''}</span></li>`).join('');
    const msgSec = msgs ? `<section class="card fam-msgs" aria-label="Recados da academia">
        <div class="sec-head"><h2>Recados da academia</h2>${groups.length ? `<a class="link-btn" href="#/mensagens">${unread ? `${unread} novo${unread === 1 ? '' : 's'}` : 'Ver todos'}</a>` : ''}</div>
        ${groups.length ? `<ul class="fm-list">${msgList}</ul>` : '<p class="fam-quiet">Quando a academia mandar um recado sobre um dos seus filhos, ele aparece aqui com o nome de quem ele trata.</p>'}
      </section>` : '';
    return `<div class="fam-hub${kids.length === 1 ? ' is-one' : ''}">${cards}</div>${msgSec}${nb}`;
  }

  // ---------- Presença (P7): um mês por consulta (a API aceita até 366 dias), até 24 meses para trás ----------
  // A API devolve só as aulas em que o aluno ESTEVE. Ausências não são calculadas aqui (não há dado oficial de "deveria ter ido").
  const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const MONTH_SPAN = 24;
  const monthOf = s => s.slice(0, 7);
  const monthAdd = (m, k) => { const [y, mo] = m.split('-').map(Number); const t = y * 12 + (mo - 1) + k; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
  const monthDiff = (a, b) => { const [ya, ma] = a.split('-').map(Number), [yb, mb] = b.split('-').map(Number); return (ya - yb) * 12 + (ma - mb); };
  const monthEnd = m => addDays(monthAdd(m, 1) + '-01', -1);
  function renderAttendanceHtml(d, m, off) {
    const [y, mo] = m.split('-').map(Number), n = d.items.length, today = todaySP();
    const weeks = new Map(); for (const it of d.items) { const w = mondayOf(it.date); weeks.set(w, (weeks.get(w) || 0) + 1); }
    const byDay = new Map(); for (const it of d.items) { if (!byDay.has(it.date)) byDay.set(it.date, []); byDay.get(it.date).push(it); }
    if (S.attDay && !byDay.has(S.attDay)) S.attDay = null;
    // Mini calendário do mês: dias com presença marcados (só o que a API devolveu) e clicáveis para filtrar a lista.
    const first = m + '-01', lead = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7, last = Number(monthEnd(m).slice(8));
    const cells = [...Array(lead).fill('<span class="cal-x"></span>'), ...Array.from({ length: last }, (_, i) => {
      const day = `${m}-${String(i + 1).padStart(2, '0')}`, k = (byDay.get(day) || []).length, fut = day > today;
      const cls = `cal-d${k ? ' on' : ''}${day === today ? ' today' : ''}${fut ? ' fut' : ''}${S.attDay === day ? ' sel' : ''}`;
      if (k) return `<button type="button" class="${cls}" data-act="cal-day" data-day="${day}" aria-pressed="${S.attDay === day}" aria-label="Dia ${i + 1}: ${k} aula${k > 1 ? 's' : ''} registrada${k > 1 ? 's' : ''}" title="${k} aula${k > 1 ? 's' : ''}">${i + 1}${k > 1 ? `<i class="cal-mul" aria-hidden="true">${k}</i>` : ''}</button>`;
      return `<span class="${cls}">${i + 1}</span>`;
    })].join('');
    const shownDays = S.attDay ? [[S.attDay, byDay.get(S.attDay) || []]] : [...byDay.entries()];
    const list = shownDays.map(([day, arr]) => `<li class="att-day${S.attDay === day ? ' focused' : ''}"><div class="date-chip"><b>${dparts(day).day}</b><span>${WDS[dparts(day).wd]}</span></div>
        <div class="grow">${arr.map(l => `<div class="att-row"><div class="l-top"><b>${esc(l.name)}</b><span class="time">${esc(l.start_time)}–${esc(l.end_time)}</span></div>
          <div class="l-meta">${[relDay(day, today), MOD[l.modality]].filter(Boolean).join(' · ')}</div></div>`).join('')}</div>
        <span class="pill good">Presente</span></li>`).join('');
    return `<div class="weekbar">
        <button class="icon-btn" data-act="month" data-d="-1" ${off <= -MONTH_SPAN ? 'disabled' : ''} aria-label="Mês anterior">‹</button>
        <div class="week-label"><b>${cap(MONTHS[mo - 1])} de ${y}</b><span>${off === 0 ? 'Este mês (até hoje)' : off === -1 ? 'Mês passado' : `Há ${-off} meses`}</span></div>
        <button class="icon-btn" data-act="month" data-d="1" ${off >= 0 ? 'disabled' : ''} aria-label="Próximo mês">›</button></div>
      ${off !== 0 ? '<div class="center"><button class="link-btn" data-act="month" data-d="0">Voltar para este mês</button></div>' : ''}
      <section class="stats" style="margin-top:12px">
        <div class="stat"><span class="stat-n">${n}</span><span class="stat-l">presença${n === 1 ? '' : 's'} no mês</span></div>
        <div class="stat"><span class="stat-n">${byDay.size}</span><span class="stat-l">dia${byDay.size === 1 ? '' : 's'} de treino</span></div>
        <div class="stat"><span class="stat-n">${weeks.size}</span><span class="stat-l">semana${weeks.size === 1 ? '' : 's'} com treino</span></div>
        <div class="stat"><span class="stat-n">${d.total}</span><span class="stat-l">aulas no total</span></div>
      </section>
      <section class="card"><div class="cal-head">${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map(x => `<span>${x}</span>`).join('')}</div><div class="cal">${cells}</div>
        <p class="hint" style="margin-top:10px"><i class="dot mine"></i> ${byDay.size ? 'dia com presença registrada (toque para filtrar)' : 'dia com presença registrada'}</p></section>
      <section class="card" id="att-list"><div class="sec-head"><h2>${S.attDay ? `Aulas de ${dshort(S.attDay)}` : 'Aulas no mês'}</h2>${S.attDay ? '<button type="button" class="link-btn" data-act="cal-clear">Ver mês inteiro</button>' : '<span class="l-meta">mais recentes primeiro</span>'}</div>
        ${n ? `<ul class="lessons">${list}</ul>` : `<div class="empty">Nenhuma presença registrada em ${MONTHS[mo - 1]}.</div>`}</section>
      <p class="hint note">Aqui aparecem as aulas em que a presença foi registrada pela academia. Faltou alguma? Fale com seu professor.</p>`;
  }
  async function attendanceView(c) {
    const cur = monthOf(todaySP());
    if (!S.month) S.month = cur;
    const m = S.month, off = monthDiff(m, cur), from = m + '-01', to = off === 0 ? todaySP() : monthEnd(m);
    const d = await c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/attendance?from=${from}&to=${to}`);
    if (stale(c)) return null;
    if (S.attCache && (S.attCache.sid !== c.student.id || S.attCache.m !== m)) S.attDay = null;
    S.attCache = { sid: c.student.id, m, off, d };
    return renderAttendanceHtml(d, m, off);
  }

  // ---------- Progresso (P7): só o que /progress devolve. Critérios, percentual e "pronto" são os calculados pela academia. ----------
  const fmtNum = (v, unit) => unit === 'meses' || (typeof v === 'number' && v % 1) ? String(Math.round(v * 10) / 10).replace('.', ',') : String(v);
  function critGap(x) {
    if (x.met) return 'Cumprido';
    const rem = Math.round(((Number(x.target) || 0) - (Number(x.current) || 0)) * 10) / 10;
    if (!(rem > 0)) return 'Ainda não cumprido';
    const u = String(x.unit || '').trim();
    const sing = { meses: 'mês', aulas: 'aula', técnicas: 'técnica', anos: 'ano', dias: 'dia' };
    if (rem === 1 && sing[u]) return `Falta 1 ${sing[u]}`;
    return u ? `Faltam ${fmtNum(rem, u)} ${esc(u)}` : 'Ainda não cumprido';
  }
  async function progressView(c) {
    const [d, extra] = await Promise.all([
      c.api('GET', `/api/portal/students/${encodeURIComponent(c.student.id)}/progress`),
      window.TatamePortalEvolutionBlocks ? window.TatamePortalEvolutionBlocks(c) : Promise.resolve('')
    ]);
    if (stale(c)) return null;
    const s = d.student, nx = nextLabel(d.next), crit = d.criteria || [], done = crit.filter(x => x.met).length;
    const critHtml = crit.map(x => { const pct = x.target > 0 ? Math.min(100, Math.round(x.current / x.target * 100)) : 100;
      return `<li class="crit${x.met ? ' met' : ''}"><span class="crit-ico" aria-hidden="true">${x.met ? '✓' : ''}</span>
        <div class="grow"><div class="l-top"><b>${esc(x.label)}</b><span class="time">${fmtNum(x.current, x.unit)} / ${fmtNum(x.target, x.unit)} ${esc(x.unit || '')}</span></div>
          <div class="bar thin"><i style="width:${Math.max(2, pct)}%"></i></div>
          <div class="l-meta">${critGap(x)}</div></div></li>`; }).join('');
    const promos = (d.promotions || []).map(p => `<li class="promo"><span class="promo-belt" style="--belt:${BELT[p.to_belt] || '#888'}"></span>
        <div class="grow"><b>${p.kind === 'grau' ? `${p.to_degrees}º grau na faixa ${esc(p.to_belt)}` : `Faixa ${esc(p.to_belt)}`}</b><div class="l-meta">${dshort(p.date)} de ${p.date.slice(0, 4)}</div></div></li>`).join('');
    return `<section class="card hero">
        <div class="eyebrow">Graduação atual</div><h2 class="hero-title">${esc(beltName(s.belt, s.degrees))}</h2>${beltBar(s.belt, s.degrees)}
        <div class="rows" style="margin-top:14px">
          <div class="row-kv"><span>Na faixa desde</span><b>${s.belt_since ? `${dshort(s.belt_since)} de ${s.belt_since.slice(0, 4)}` : '—'}</b></div>
          <div class="row-kv"><span>Tempo na faixa</span><b>${fmtNum(d.months_in_belt, 'meses')} meses</b></div>
          <div class="row-kv"><span>Aulas desde o último grau</span><b>${d.classes_since_degree}</b></div>
          <div class="row-kv"><span>Aulas na faixa</span><b>${d.classes_since_belt}</b></div></div></section>
      <section class="card">
        <div class="sec-head"><h2>${nx ? 'Próxima graduação' : 'Graduação'}</h2>${d.ready ? '<span class="pill good">Critérios cumpridos</span>' : nx && crit.length ? `<span class="pill">${done} de ${crit.length} cumpridos</span>` : ''}</div>
        ${nx ? `<div class="prog"><div class="prog-top"><b>${esc(nx)}</b><span>${d.pct}%</span></div>
            <div class="bar" role="progressbar" aria-valuenow="${d.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Progresso até ${esc(nx)}"><i style="width:${Math.max(2, Math.min(100, d.pct))}%"></i></div></div>
          ${d.ready ? '<div class="alert ok" style="margin:14px 0 0">Você cumpriu os critérios definidos pela academia. A graduação não é automática: a decisão final é do seu professor.</div>' : ''}
          ${crit.length ? `<ul class="crits">${critHtml}</ul>` : '<p class="hint">A academia não definiu critérios para esta graduação.</p>'}`
          : '<p class="hint">Nenhuma graduação prevista agora.</p>'}
      </section>
      <section class="stats two">
        <div class="stat"><span class="stat-l">Experiência</span><span class="stat-n sm">${esc(d.experience.label || '—')}</span><span class="stat-l">nível ${d.experience.level ?? '—'} · ${fmtNum(d.training_months, 'meses')} meses de treino</span></div>
        <div class="stat"><span class="stat-l">Aprendizado</span><span class="stat-n sm">${d.learning.pct ?? 0}% · ${esc(d.learning.label || '')}</span><span class="stat-l">${d.learning.mastered ?? 0} de ${d.learning.curriculum_size ?? 0} técnicas do currículo</span></div>
      </section>
      <section class="card"><h2>Histórico de graduações</h2>
        ${promos ? `<ul class="lessons">${promos}</ul>` : '<div class="empty">Nenhuma graduação registrada no sistema ainda.</div>'}</section>
      <section class="pt-slot" id="pe-evolucao-mount" data-pe-mount="1" aria-label="Evolução completa, diário e eventos"></section>
      ${extra || ''}
      <p class="hint note">Critérios e percentuais são calculados pela academia a partir das aulas registradas. Eles orientam, mas não substituem a avaliação do professor.</p>`;
  }

  function profileView(c) {
    const kind = c.me.account.kind === 'guardian' ? 'Responsável' : 'Aluno';
    return `<div class="card"><div class="profile-head"><span class="avatar lg">${esc(initials(c.me.account.name))}</span>
          <div><h2 style="margin:0">${esc(c.me.account.name)}</h2><span class="pill">${kind === 'Responsável' ? 'Conta de responsável' : 'Conta do aluno'}</span></div></div>
        <div class="rows" style="margin-top:10px">
        <div class="row-kv"><span>${c.me.students.length > 1 ? 'Alunos vinculados' : 'Aluno'}</span><b style="text-align:right">${c.me.students.map(s => esc(s.name)).join('<br>')}</b></div></div></div>
      <div class="card"><h2>Trocar senha</h2><p class="hint" style="margin-bottom:14px">Ao trocar, os outros aparelhos conectados saem do portal. Este continua conectado.</p>
        <div id="pw-msg"></div>
        <form class="form" id="f-pw" novalidate>
          ${pwField('current', 'Senha atual', 'current-password')}
          ${pwField('password', 'Nova senha', 'new-password', 'minlength="10" maxlength="128"')}
          ${pwField('confirm', 'Repita a nova senha', 'new-password', 'maxlength="128"')}
          <p class="hint">De 10 a 128 caracteres, diferente da atual. Evite senhas óbvias e não use seu e-mail ou nome.</p>
          <button class="btn" type="submit">Salvar nova senha</button></form></div>
      <div class="card"><h2>Sessão</h2><p class="hint" style="margin-bottom:14px">Esqueceu a senha? Peça à academia um novo convite: ele serve para criar outra senha.</p>
        <div class="stack"><a class="btn ghost" href="/">Voltar ao app da equipe</a><button class="btn ghost" data-act="logout">Trocar conta</button>
        <button class="btn ghost" data-act="logout-all">Sair de todos os aparelhos</button></div></div>`;
  }
  // Troca de senha: POST /api/portal/password { current, password }. O servidor confere a senha atual (com limite), encerra
  // todas as sessões e devolve uma sessão nova neste aparelho. Nada é guardado: o formulário é limpo em qualquer resultado.
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'f-pw') return;
    e.preventDefault(); const f = e.target, box = $('#pw-msg');
    const msg = (kind, text) => { box.innerHTML = `<div class="alert ${kind}" role="${kind === 'error' ? 'alert' : 'status'}">${esc(text)}</div>`; };
    const current = f.current.value, password = f.password.value, confirm = f.confirm.value;
    if (!current || !password) return msg('error', 'Informe a senha atual e a nova senha.');
    if (password.length < 10) return msg('error', 'A nova senha precisa ter pelo menos 10 caracteres.');
    if (password !== confirm) return msg('error', 'As novas senhas não conferem.');
    box.innerHTML = '';
    await submitting(f, async () => {
      try { await authed('POST', '/api/portal/password', { current, password }); f.reset(); msg('ok', 'Senha alterada. Os outros aparelhos foram desconectados; este continua conectado.'); }
      catch (err) { f.reset(); if (err.status !== 401) msg('error', err.message); }
    });
  });

  // ---------- renderização ----------
  async function render() {
    const r = route();
    // O link de convite abre mesmo com outra sessão aberta: quem o recebeu cria a própria senha e entra com a conta do convite.
    if (r === 'convite' || r === 'recuperar') return renderInviteLink(r);
    if (PUBLIC.includes(r)) { if (S.me) return go('inicio'); return r === 'ativar' ? renderActivate() : renderLogin(); }
    if (!S.me) return go('entrar');
    // Termo de Responsabilidade e PAR-Q: enquanto houver aceite pendente (e a academia exigir), nenhuma outra tela abre.
    if (S.me.terms && S.me.terms.pending > 0 && window.PortalTermo) return window.PortalTermo.show();
    if (!VIEWS[r] || (r === 'familia' && !hasFamily(S.me))) return go('inicio');
    renderShell(r);
  }

  function authFrame(inner, tab = 'entrar') {
    root.innerHTML = `<div class="auth"><div class="auth-top"><div class="brand"><span class="mark" aria-hidden="true">T</span>
        <div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div>
        <a class="auth-staff-link" href="/">Sou da academia</a></div>
      <div class="auth-main">
        <div class="auth-kicker">Portal do Aluno</div>
        <div class="auth-tabs" role="tablist" aria-label="Modo de acesso">
          <a href="#/entrar" role="tab" aria-selected="${tab === 'entrar'}" class="${tab === 'entrar' ? 'on' : ''}">Entrar</a>
          <a href="#/ativar" role="tab" aria-selected="${tab === 'ativar'}" class="${tab === 'ativar' ? 'on' : ''}">Já tenho convite</a>
        </div>
        ${inner}
      </div>
      <p class="auth-foot">Portal do Aluno · O acesso é liberado por convite da academia; não há cadastro aberto.</p></div>`;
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
      <p class="switch" style="margin-top:6px"><span class="hint">Esqueceu a senha? Peça à academia um link de nova senha.</span></p>`);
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

  // "Já tenho convite" sem link aberto: o acesso nasce só do LINK enviado pela academia (uso único, 72 horas). Quem tem o link em
  // mãos pode colá-lo aqui; o convite por código foi desativado.
  function renderActivate() {
    document.title = 'Ativar acesso · Portal do Aluno';
    authFrame(`<h1>Ative seu <em>acesso.</em></h1><p class="lead">Abra o <b>link de convite</b> que a academia enviou para você. Ele vale uma única vez, por 72 horas.</p>
      ${noticeHtml()}<div id="err"></div>
      <form class="form" id="f-link" novalidate>
        <label class="field"><span>Ou cole aqui o link do convite</span><input class="input" name="link" autocomplete="off" spellcheck="false" placeholder="https://…/aluno/#/convite?token=…" required autofocus></label>
        <button class="btn" type="submit">Continuar</button></form>
      <p class="hint">Responsável por mais de um aluno? Um único acesso vale para todos os seus filhos vinculados.</p>
      <p class="switch">Já ativou? <a class="link-btn" href="#/entrar">Entrar</a></p>`, 'ativar');
    $('#f-link').onsubmit = e => {
      e.preventDefault();
      const raw = e.target.link.value.trim(), m = raw.match(/#\/(convite|recuperar)\?token=([A-Za-z0-9%_-]{32,})/) || raw.match(/^()([A-Za-z0-9_-]{32,})$/);
      if (!m) return showErr('Link de convite inválido. Copie o link completo enviado pela academia.');
      location.hash = `#/${m[1] || 'convite'}?token=${m[2]}`;
    };
  }
  const INV_STATUS_MSG = { invalido: 'Este link de convite não é válido. Confira se copiou o link completo ou peça um novo à academia.',
    utilizado: 'Este link já foi usado (vale uma única vez). Se a conta já existe, entre com o seu e-mail e senha.',
    revogado: 'Este link foi cancelado pela academia. Peça um novo convite.', expirado: 'Este link expirou (validade de 72 horas). Peça um novo convite à academia.' };
  const INV_ROLE = { student: 'Aluno', guardian: 'Responsável', professor: 'Professor', admin: 'Administrador' };
  async function renderInviteLink(kind) {
    const token = hashToken();
    if (!token) return renderActivate();
    const recovery = kind === 'recuperar';
    document.title = (recovery ? 'Criar nova senha' : 'Ativar acesso') + ' · Portal do Aluno';
    authFrame(`<h1>${recovery ? 'Crie sua <em>nova senha.</em>' : 'Ative seu <em>acesso.</em>'}</h1><div id="inv-box"><p class="lead">Conferindo o link…</p></div>`, 'ativar');
    let info;
    try {
      const r = await fetch('/api/invites/public/check?token=' + encodeURIComponent(token), { cache: 'no-store', credentials: 'same-origin' });
      info = await r.json().catch(() => ({}));
      if (r.status === 501) info = { status: 'indisponivel' };
    } catch { info = { status: 'sem_rede' }; }
    const box = $('#inv-box'); if (!box || hashToken() !== token) return;
    if (!info.valid) {
      const msg = ['PLAN_UPGRADE_REQUIRED', 'INVITE_INELIGIBLE'].includes(info.code) ? info.error : info.status === 'sem_rede' ? 'Sem conexão. Verifique sua internet e tente de novo.' : info.status === 'indisponivel' ? 'Os convites por link ainda não estão disponíveis nesta academia.' : (INV_STATUS_MSG[info.status] || INV_STATUS_MSG.invalido);
      box.innerHTML = `<div class="alert error" role="alert">${esc(msg)}</div><p class="switch"><a class="link-btn" href="#/entrar">Ir para o login</a></p>`;
      return;
    }
    // Convite da equipe (professor/administrador) é aceito na entrada da equipe, não no Portal.
    if (info.target_role === 'admin' || info.target_role === 'professor') { location.href = `/#/${kind}?token=${encodeURIComponent(token)}`; return; }
    const until = new Date(info.expires_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
    box.innerHTML = `<p class="lead">${recovery ? 'Link de nova senha' : 'Convite'} para <b>${esc(info.email)}</b> · ${esc(INV_ROLE[info.target_role] || '')} · válido até ${esc(until)}.</p>
      <div id="err"></div>
      <form class="form" id="f-inv" novalidate>
        ${recovery ? '' : `<label class="field"><span>Seu nome</span><input class="input" name="name" maxlength="100" autocomplete="name" value="${esc(info.name || '')}" required></label>`}
        ${pwField('password', recovery ? 'Nova senha' : 'Crie uma senha', 'new-password', 'minlength="10" maxlength="128"')}
        ${pwField('confirm', 'Repita a senha', 'new-password', 'maxlength="128"')}
        <p class="hint">De 10 a 128 caracteres. Evite senhas óbvias e não use seu e-mail ou nome.</p>
        <button class="btn" type="submit">${recovery ? 'Salvar nova senha e entrar' : 'Ativar e entrar'}</button></form>`;
    $('#f-inv').onsubmit = async e => {
      e.preventDefault(); const f = e.target;
      const password = f.password.value, confirm = f.confirm.value, name = f.name ? f.name.value.trim() : undefined;
      if (f.name && name.length < 2) return showErr('Informe o seu nome.');
      if (password.length < 10) return showErr('A senha precisa ter pelo menos 10 caracteres.');
      if (password !== confirm) return showErr('As senhas não conferem.');
      await submitting(f, async () => {
        try {
          const r = await api('POST', '/api/invites/public/consume', { token, password, ...(name ? { name } : {}) });
          f.reset();   // a senha some do formulário assim que o servidor aceita
          history.replaceState(null, '', location.pathname + '#/entrar');   // o token não fica no endereço nem no histórico
          if (r.session) { S.notice = { kind: 'ok', text: recovery ? 'Senha nova criada. As outras sessões foram encerradas.' : 'Acesso ativado. Bem-vindo ao portal!' }; await enter(); }
          else if (['conta_existente', 'login_necessario'].includes(r.motivo)) { S.notice = { kind: 'ok', text: 'Acesso confirmado. Entre com a sua senha.' }; render(); }
          else { S.notice = { kind: 'error', text: blockedMsg({ message: 'Sua conta foi criada, mas o acesso ao portal ainda não está liberado. Fale com a academia.' }) }; render(); }
        } catch (err) { f.password.value = ''; f.confirm.value = ''; showErr(err.message); }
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
    // Responsável com mais de um aluno começa pela visão da família.
    if (PUBLIC.includes(route())) go(hasFamily(S.me) ? 'familia' : 'inicio'); else render();
  }

  let lastRouteKey = null, evoHandle = null;
  function unmountEvolucao() { if (evoHandle) { try { evoHandle.destroy(); } catch {} evoHandle = null; } }
  function renderShell(r) {
    unmountEvolucao();
    const routeKey = `${r}/${routeArg()}`;
    if (lastRouteKey && lastRouteKey !== routeKey) window.scrollTo(0, 0);
    lastRouteKey = routeKey;
    const v = VIEWS[r], student = S.me.students.find(s => s.id === S.sid) || S.me.students[0];
    const ctx = { me: S.me, student, api: authed };
    document.title = `${v.label} · Portal do Aluno`;
    const many = S.me.students.length > 1;
    root.innerHTML = `<div class="app">
      <header class="topbar"><div class="brand"><span class="mark" aria-hidden="true">T</span><div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div>
        <div class="who">${(() => { const nm = r === 'familia' ? S.me.account.name : student.name; return `<div class="who-chip"><span class="avatar">${esc(initials(nm))}</span><span class="nm">${esc(nm)}</span></div>`; })()}</div></header>
      <nav class="nav${navFor(S.me).length > 6 ? ' many' : ''}" aria-label="Seções" style="grid-template-columns:repeat(${navFor(S.me).length},minmax(0,1fr))"><div class="side-brand brand"><span class="mark" aria-hidden="true">T</span><div><b>Tatame</b><small>${esc(S.academy || 'Portal do Aluno')}</small></div></div>
        ${navFor(S.me).map(k => `<a href="#/${k}" ${k === r || NAV_PARENT[r] === k ? 'aria-current="page"' : ''}>${ICON[k]}<span>${VIEWS[k].label}</span></a>`).join('')}</nav>
      <main class="view${v.wide ? ' wide' : ''}" id="main">${kidBar(r, student, many)}<div class="view-head"><h1>${v.title(ctx)}</h1><p>${v.sub(ctx)}</p></div>${noticeHtml()}<div id="view-body"><div class="skeleton"></div><div class="skeleton"></div></div></main></div>`;
    const pick = $('#pick');
    if (pick) pick.onchange = () => { if (S.me.students.some(s => s.id === pick.value)) switchKid(pick.value); };
    if (S.kidSwap) { S.kidSwap = false; const vb = $('#view-body'); if (vb) vb.classList.add('kid-swap'); }
    Promise.resolve().then(() => v.render(ctx)).then(html => {
      const b = $('#view-body');
      if (b && html != null && route() === r && !stale(ctx)) {
        b.innerHTML = html;
        const mountEl = $('#pe-evolucao-mount', b);
        if (mountEl && window.TatameAlunoEvolucao && typeof window.TatameAlunoEvolucao.mount === 'function') {
          evoHandle = window.TatameAlunoEvolucao.mount(mountEl, { student: ctx.student, me: ctx.me, api: ctx.api, initialTab: 'tudo' });
        }
      }
    })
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
    if (act === 'j-more') { if (jBlocks < 4) { jBlocks++; render(); } return; }
    if (act === 'j-guide') {
      if (jCache && jCache.sid === S.sid && route() === 'diario' && !routeArg()) {
        jOnlyGuide = !jOnlyGuide;
        el.classList.toggle('on', jOnlyGuide); el.setAttribute('aria-pressed', String(jOnlyGuide));
        const resEl = $('#j-results'); if (resEl) resEl.innerHTML = renderJournalResults(jCache.items, jCache.today, jCache.oldest);
      }
      return;
    }
    if (act === 'j-clear') {
      if (jCache && jCache.sid === S.sid && route() === 'diario' && !routeArg()) {
        jQuery = ''; jOnlyGuide = false;
        const qi = $('#j-q'); if (qi) qi.value = '';
        const gb = $('[data-act="j-guide"]'); if (gb) { gb.classList.remove('on'); gb.setAttribute('aria-pressed', 'false'); }
        const resEl = $('#j-results'); if (resEl) resEl.innerHTML = renderJournalResults(jCache.items, jCache.today, jCache.oldest);
      }
      return;
    }
    if (act === 'open-kid') { const id = el.dataset.id; if (S.me && S.me.students.some(s => s.id === id)) switchKid(id, 'inicio'); return; }
    if (act === 'switch-kid') { const id = el.dataset.id; if (S.me && S.me.students.some(s => s.id === id)) switchKid(id, route() === 'familia' ? 'inicio' : null); return; }
    if (act === 'kid-hub') { if (hasFamily(S.me)) go('familia'); return; }
    if (act === 'open-kid-area') { const id = el.dataset.id, area = el.dataset.area; if (S.me && S.me.students.some(s => s.id === id) && VIEWS[area] && area !== 'familia') switchKid(id, area); return; }
    if (act === 'month') { const d = +el.dataset.d, cur = monthOf(todaySP()); const next = d === 0 ? cur : monthAdd(S.month || cur, d), off = monthDiff(next, cur);
      if (off <= 0 && off >= -MONTH_SPAN) { S.month = next; S.attDay = null; render(); } return; }
    if (act === 'week') { const d = +el.dataset.d, base = mondayOf(todaySP()); const next = d === 0 ? base : addDays(S.week || base, 7 * d);
      if (Math.abs(dnum(next) - dnum(base)) / 7 <= WEEK_SPAN) { S.week = next; S.agFilter = 'all'; render(); } return; }
    if (act === 'jump-day') { const t = document.getElementById('day-' + el.dataset.day); if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); t.classList.remove('day-flash'); void t.offsetWidth; t.classList.add('day-flash'); } return; }
    if (act === 'ag-filter') { if (S.agCache && S.agCache.sid === S.sid && route() === 'agenda') { S.agFilter = el.dataset.v || 'all'; const b = $('#view-body'); if (b) b.innerHTML = renderAgendaHtml(S.agCache.d, S.agCache.from, S.agCache.to, S.agCache.off); } return; }
    if (act === 'cal-day' || act === 'cal-clear') {
      if (S.attCache && S.attCache.sid === S.sid && route() === 'presenca') {
        const day = act === 'cal-clear' ? null : (S.attDay === el.dataset.day ? null : el.dataset.day);
        S.attDay = day; const b = $('#view-body');
        if (b) { b.innerHTML = renderAttendanceHtml(S.attCache.d, S.attCache.m, S.attCache.off); if (day) { const listEl = $('#att-list'); if (listEl) listEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } }
      }
      return;
    }
    if (act === 'logout' || act === 'logout-all') {
      el.disabled = true;
      try { await api('POST', act === 'logout' ? '/api/portal/logout' : '/api/portal/logout-all'); }
      catch (e) { if (e.status !== 401) { S.notice = { kind: 'error', text: e.message }; render(); return; } }
      store.set('tp-sid', null);
      store.set('tp-logout', act === 'logout-all' ? 'all' : 'current');
      history.replaceState(null, '', location.pathname + '#/entrar');
      location.reload();
    }
  });
  document.addEventListener('input', e => {
    if (e.target && e.target.id === 'j-q' && jCache && jCache.sid === S.sid && route() === 'diario' && !routeArg()) {
      jQuery = e.target.value;
      const resEl = $('#j-results'); if (resEl) resEl.innerHTML = renderJournalResults(jCache.items, jCache.today, jCache.oldest);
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
