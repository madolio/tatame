/* =====================================================================
   TATAME — Sprint 3: Evolução, Graduação, Diário Pedagógico e Eventos do Aluno
   Módulo 100% isolado e SOMENTE LEITURA (zero escrita, zero acesso financeiro).
   Exporta globalmente `window.TatameAlunoEvolucao`:
     - mount(containerEl, context) -> { destroy(), reload(), setTab(tab), ready }
     - renderSummaryCard(data)     -> HTML compacto (faixa atual + presenças oficiais)
     - sanitizeGuidance(text, studentName) -> filtra anotações de outros alunos
   Arquivo fora da lista offline da PWA do portal (mesmo padrão de aluno/autoservico.js).
   ===================================================================== */
(() => {
  'use strict';

  const BELT_HEX = {
    branca: '#F1F1F1',
    cinza: '#8C8C8C',
    amarela: '#E9C33B',
    laranja: '#E8833A',
    verde: '#3E9A4E',
    azul: '#2F6FD6',
    roxa: '#7C3FBF',
    marrom: '#7A4A2A',
    preta: '#111113'
  };
  const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const MOD = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Livre' };
  const EV_KIND = {
    campeonato: 'Campeonato',
    seminario: 'Seminário',
    exame: 'Exame de faixa',
    festival: 'Festival',
    treino_especial: 'Treino especial',
    outro: 'Outro'
  };
  const EV_OUTCOME = {
    podium: 'Pódio',
    participated: 'Participação',
    walkover: 'W.O.',
    disqualified: 'Desclassificado'
  };
  const EV_PLACE = { 1: '1º lugar · Ouro', 2: '2º lugar · Prata', 3: '3º lugar · Bronze' };
  const EVAL_RES = {
    aprovado: ['Aprovado', 'good'],
    em_desenvolvimento: ['Em desenvolvimento', 'warn'],
    reprovado: ['Não aprovado', 'red'],
    inconclusiva: ['Inconclusiva', 'muted']
  };
  const VALID_TABS = new Set(['tudo', 'graduacao', 'diario', 'eventos']);

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
  const normTxt = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const todaySP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const addDays = (iso, delta) => {
    const ms = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(ms) ? new Date(ms + delta * 864e5).toISOString().slice(0, 10) : iso;
  };
  const dparts = iso => {
    const d = new Date(String(iso || '') + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return { day: '—', mon: '', year: '' };
    return { day: d.getUTCDate(), mon: MON[d.getUTCMonth()], year: d.getUTCFullYear() };
  };
  const dshort = iso => {
    if (!iso) return '—';
    const p = dparts(iso);
    return p.mon ? `${p.day} ${p.mon} ${p.year}` : String(iso);
  };
  const fmtNum = (v, unit) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return '0';
    return unit === 'meses' || n % 1 !== 0 ? String(Math.round(n * 10) / 10).replace('.', ',') : String(n);
  };
  const safeColor = c => /^#[0-9a-f]{3,8}$/i.test(String(c || '').trim()) ? String(c).trim() : '#666666';
  const beltColor = b => BELT_HEX[String(b || '').toLowerCase()] || '#666666';
  const beltLabel = (belt, degrees) => {
    const b = String(belt || 'branca').toLowerCase();
    const g = Math.max(0, Math.min(6, Number(degrees) || 0));
    return `Faixa ${b}${g ? ` · ${g} grau${g > 1 ? 's' : ''}` : ''}`;
  };
  const beltBarHtml = (belt, degrees, small = false) => {
    const b = String(belt || 'branca').toLowerCase();
    const g = Math.max(0, Math.min(6, Number(degrees) || 0));
    const stripes = Array.from({ length: g }, () => '<i></i>').join('');
    return `<div class="pe-belt${small ? ' sm' : ''}" style="--pe-belt-color:${beltColor(b)}" role="img" aria-label="${esc(beltLabel(b, g))}">
      <span class="pe-belt-tip${b === 'preta' ? ' is-red' : ''}">${stripes}</span>
    </div>`;
  };
  const nextGoalLabel = n => {
    if (!n) return '';
    if (n.kind === 'grau') return `${n.to_degrees}º grau na faixa ${n.to_belt}`;
    return n.to_belt ? `Faixa ${n.to_belt}` : 'Próxima faixa';
  };

  // Defesa em profundidade no cliente (o servidor também filtra em portalJournal):
  // separa orientação coletiva e eventual nota individual do PRÓPRIO aluno;
  // nunca exibe linhas `[Aluno: Outro Aluno]` de terceiros.
  function sanitizeGuidance(guidance, studentName = '') {
    const raw = String(guidance || '');
    if (!raw.trim()) return { general: '', personal: '' };
    const meNorm = normTxt(studentName);
    const general = [];
    const personal = [];
    for (const ln of raw.split(/\r?\n/)) {
      const mOwn = ln.match(/^\s*\[Nota individual\]\s*(.*)$/i);
      if (mOwn) {
        if (mOwn[1].trim()) personal.push(mOwn[1].trim());
        continue;
      }
      const mStu = ln.match(/^\s*\[Aluno:\s*(.+?)\]\s*(.*)$/i);
      if (mStu) {
        if (meNorm && normTxt(mStu[1]) === meNorm && mStu[2].trim()) {
          personal.push(mStu[2].trim());
        }
        continue;
      }
      general.push(ln);
    }
    return {
      general: general.join('\n').trim(),
      personal: personal.join('\n').trim()
    };
  }

  // Extrai exclusivamente presenças oficiais confirmadas — NUNCA soma check-ins pendentes.
  function extractOfficialAttendances(data) {
    if (!data || typeof data !== 'object') return 0;
    const candidates = [
      data.official_attendances,
      data.officialAttendances,
      data.attendance && data.attendance.total,
      data.evolution && data.evolution.official_attendances
    ];
    for (const v of candidates) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return Math.floor(v);
    }
    return 0;
  }

  async function defaultGetApi(method, path) {
    if (String(method || 'GET').toUpperCase() !== 'GET') {
      throw new Error('Operação não permitida: módulo somente leitura.');
    }
    const r = await fetch(path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'x-tatame': '1' }
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(d.error || 'Não foi possível carregar os dados.');
      err.status = r.status;
      throw err;
    }
    return d;
  }

  // =====================================================================
  // 1. Cartão compacto para a Home do Aluno — renderSummaryCard(data)
  // =====================================================================
  function renderSummaryCard(data) {
    if (!data || typeof data !== 'object') return '';
    const stu = data.student && typeof data.student === 'object' ? data.student : data;
    const belt = stu.belt || 'branca';
    const degrees = Number(stu.degrees) || 0;
    const official = extractOfficialAttendances(data);
    const last30 = typeof data.last_30d === 'number'
      ? data.last_30d
      : (data.attendance && typeof data.attendance.last_30d === 'number' ? data.attendance.last_30d : null);
    const prog = data.progress && typeof data.progress === 'object' ? data.progress : data;
    const nextLbl = nextGoalLabel(prog.next);
    const pct = typeof prog.pct === 'number' && Number.isFinite(prog.pct) ? Math.max(0, Math.min(100, Math.round(prog.pct))) : null;
    const ready = !!prog.ready;
    const href = typeof data.href === 'string' && /^#\/[a-z0-9/_-]+$/i.test(data.href) ? data.href : '#/progresso';
    const titlePrefix = data.studentName ? `Evolução de ${esc(String(data.studentName).split(' ')[0])}` : 'Minha evolução';

    return `<section class="pe-summary" aria-label="Resumo de evolução do aluno">
      <div class="pe-summary-top">
        <div class="pe-grow">
          <div class="pe-eyebrow">${titlePrefix}</div>
          <h2 class="pe-title">${esc(beltLabel(belt, degrees))}</h2>
        </div>
        ${ready ? '<span class="pe-badge good">Pronto p/ avaliação</span>' : `<a class="pe-link" href="${esc(href)}">Ver evolução ›</a>`}
      </div>
      ${beltBarHtml(belt, degrees, true)}
      <div class="pe-summary-metrics">
        <span class="pe-summary-stat"><b>${official}</b> presença${official === 1 ? '' : 's'} oficia${official === 1 ? 'l' : 'is'}</span>
        ${last30 !== null ? `<span class="pe-summary-stat"><b>${last30}</b> nos últimos 30 dias</span>` : ''}
      </div>
      ${nextLbl && pct !== null ? `<div class="pe-summary-foot">
        <span>Próxima meta: <b>${esc(nextLbl)}</b></span>
        <span><b>${pct}%</b> · <a class="pe-link" href="${esc(href)}">Detalhes ›</a></span>
      </div>` : ''}
    </section>`;
  }

  // =====================================================================
  // 2. Renderização da tela completa — mount(containerEl, context)
  // =====================================================================
  function buildUnifiedHistory(progress, evolution) {
    const items = [];
    for (const p of (progress?.promotions || [])) {
      items.push({
        date: p.date || '',
        kind: 'promotion',
        title: p.kind === 'grau' ? `${p.to_degrees}º grau na faixa ${p.to_belt}` : `Faixa ${p.to_belt}`,
        meta: 'Graduação registrada',
        color: beltColor(p.to_belt),
        badge: ['Graduação', 'good']
      });
    }
    for (const r of (evolution?.records || [])) {
      items.push({
        date: r.date || '',
        kind: 'record',
        title: `${r.modality} · ${r.level}${r.degree ? ` (${r.degree}º grau)` : ''}`,
        meta: r.system || 'Registro de graduação',
        color: '#E5383B',
        badge: [r.kind === 'grau' ? 'Grau' : 'Faixa', 'good']
      });
    }
    for (const v of (evolution?.evaluations || [])) {
      const [lbl, tone] = v.status === 'agendada'
        ? ['Agendada', 'warn']
        : (EVAL_RES[v.result] || ['Realizada', 'muted']);
      items.push({
        date: v.date || '',
        kind: 'evaluation',
        title: `Avaliação · ${v.modality} (${v.level}${v.degree ? ` · ${v.degree}º grau` : ''})`,
        meta: v.system || 'Avaliação técnica',
        color: '#94A3B8',
        badge: [lbl, tone]
      });
    }
    items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    return items;
  }

  function renderGraduationSection(st) {
    const p = st.progress;
    const evo = st.evolution;
    const stu = p?.student || { belt: 'branca', degrees: 0 };
    const official = st.officialAttendances;
    const last30 = st.recent30Count;
    const nx = nextGoalLabel(p?.next);
    const crit = p?.criteria || [];
    const doneCount = crit.filter(c => c.met).length;
    const history = buildUnifiedHistory(p, evo);
    const trajectories = evo?.trajectories || [];

    const critHtml = crit.length ? `<ul class="pe-crits">${crit.map(c => {
      const pct = c.target > 0 ? Math.min(100, Math.round((Number(c.current) / Number(c.target)) * 100)) : 100;
      return `<li class="pe-crit${c.met ? ' is-met' : ''}">
        <span class="pe-crit-dot" aria-hidden="true">${c.met ? '✓' : ''}</span>
        <div class="pe-crit-main">
          <div class="pe-crit-row">
            <b>${esc(c.label)}</b>
            <span>${fmtNum(c.current, c.unit)} / ${fmtNum(c.target, c.unit)} ${esc(c.unit || '')}</span>
          </div>
          <div class="pe-bar${c.met ? ' is-good' : ''}" style="margin-top:5px"><i style="width:${Math.max(2, pct)}%"></i></div>
        </div>
      </li>`;
    }).join('')}</ul>` : '';

    const trajHtml = trajectories.length ? `<div class="pe-subhead">
        <h3>Graduação por modalidade</h3>
        <span class="pe-badge muted">${trajectories.length}</span>
      </div>
      <ul class="pe-list">${trajectories.map(t => `<li class="pe-row">
        <span class="pe-swatch" style="--pe-sw:${safeColor(t.color)}"></span>
        <div class="pe-grow">
          <div class="pe-row-title">${esc(t.modality)} · ${esc(t.level)}${t.degree ? ` (${t.degree}º grau)` : ''}</div>
          <div class="pe-row-meta">${esc(t.system)}${t.since ? ` · desde ${dshort(t.since)}` : ''}</div>
        </div>
      </li>`).join('')}</ul>` : '';

    const histHtml = `<div class="pe-subhead">
        <h3>Histórico de graduações e avaliações</h3>
        <span class="pe-badge muted">${history.length}</span>
      </div>
      ${history.length ? `<ul class="pe-list">${history.map(h => `<li class="pe-row">
        <span class="pe-swatch" style="--pe-sw:${safeColor(h.color)}"></span>
        <div class="pe-grow">
          <div class="pe-row-title">${esc(h.title)}</div>
          <div class="pe-row-meta">${dshort(h.date)} · ${esc(h.meta)}</div>
        </div>
        <span class="pe-badge ${h.badge[1]}">${esc(h.badge[0])}</span>
      </li>`).join('')}</ul>` : '<div class="pe-empty">Nenhuma graduação ou avaliação registrada ainda.</div>'}`;

    return `<section class="pe-card is-hero" aria-label="Cartão de Graduação Atual">
      <div class="pe-head">
        <div class="pe-grow">
          <div class="pe-eyebrow">Graduação atual</div>
          <h2 class="pe-hero-title">${esc(beltLabel(stu.belt, stu.degrees))}</h2>
          ${stu.belt_since ? `<p class="pe-sub">Na faixa desde ${dshort(stu.belt_since)} · ${fmtNum(p?.months_in_belt || 0, 'meses')} meses</p>` : ''}
        </div>
        ${p?.ready
          ? '<span class="pe-badge good">Critérios cumpridos</span>'
          : nx && crit.length
            ? `<span class="pe-badge red">${doneCount}/${crit.length} critérios</span>`
            : '<span class="pe-badge muted">Em evolução</span>'}
      </div>
      ${beltBarHtml(stu.belt, stu.degrees)}
      <div class="pe-kpis">
        <div class="pe-kpi is-accent">
          <span class="pe-kpi-val">${official}</span>
          <span class="pe-kpi-lbl">Presenças oficiais</span>
        </div>
        <div class="pe-kpi">
          <span class="pe-kpi-val">${p?.classes_since_belt ?? 0}</span>
          <span class="pe-kpi-lbl">Aulas na faixa</span>
        </div>
        <div class="pe-kpi">
          <span class="pe-kpi-val">${last30}</span>
          <span class="pe-kpi-lbl">Últimos 30 dias</span>
        </div>
        <div class="pe-kpi${p?.ready ? ' is-good' : ''}">
          <span class="pe-kpi-val">${nx ? `${p?.pct ?? 0}%` : '—'}</span>
          <span class="pe-kpi-lbl">Próxima meta</span>
        </div>
      </div>
      ${nx ? `<div class="pe-prog">
        <div class="pe-prog-top"><b>Próxima graduação: ${esc(nx)}</b><span>${p?.pct ?? 0}%</span></div>
        <div class="pe-bar${p?.ready ? ' is-good' : ''}" role="progressbar" aria-valuenow="${p?.pct ?? 0}" aria-valuemin="0" aria-valuemax="100" aria-label="Progresso até ${esc(nx)}">
          <i style="width:${Math.max(2, Math.min(100, p?.pct ?? 0))}%"></i>
        </div>
        ${critHtml}
      </div>` : ''}
      ${trajHtml}
      ${histHtml}
      <p class="pe-note">Contagem exclusiva de presenças oficiais confirmadas em chamada (check-ins pendentes nunca são somados). A graduação é sempre decidida pelo professor.</p>
    </section>`;
  }

  function renderJournalSection(st) {
    const allItems = st.journal || [];
    const q = normTxt(st.journalQuery);
    const filtered = allItems.filter(it => {
      if (!q) return true;
      const g = sanitizeGuidance(it.guidance, st.studentName);
      const hay = normTxt([
        it.name,
        it.objective,
        it.content,
        it.instructor,
        g.general,
        g.personal,
        ...(it.movements || []),
        ...(it.techniques || []).map(t => t.name)
      ].filter(Boolean).join(' '));
      return hay.includes(q);
    });

    const listHtml = filtered.length ? `<ol class="pe-timeline">${filtered.map(it => {
      const g = sanitizeGuidance(it.guidance, st.studentName);
      const tags = [
        ...(it.techniques || []).map(t => t.name),
        ...(it.movements || [])
      ].slice(0, 8);
      return `<li class="pe-tl-item">
        <div class="pe-tl-top">
          <span class="pe-tl-title">${esc(it.name)}</span>
          <span class="pe-tl-date">${dshort(it.date)} · ${esc(it.start_time)}–${esc(it.end_time)}</span>
        </div>
        <div class="pe-row-meta">${[MOD[it.modality], it.instructor && `Prof. ${esc(it.instructor)}`].filter(Boolean).join(' · ')}</div>
        ${it.objective ? `<div class="pe-tl-obj">${esc(it.objective)}</div>` : ''}
        <p class="pe-tl-content">${esc(it.content)}</p>
        ${tags.length ? `<div class="pe-tags">${tags.map(t => `<span class="pe-tag">${esc(t)}</span>`).join('')}</div>` : ''}
        ${g.general ? `<div class="pe-guidance"><strong>Orientação da turma</strong>${esc(g.general)}</div>` : ''}
        ${g.personal ? `<div class="pe-guidance is-personal"><strong>Sua nota individual</strong>${esc(g.personal)}</div>` : ''}
      </li>`;
    }).join('')}</ol>` : `<div class="pe-empty">${allItems.length
      ? 'Nenhum registro encontrado para este filtro.'
      : 'Ainda não há registros publicados no diário das aulas em que você teve presença confirmada.'}</div>`;

    return `<section class="pe-card" aria-label="Linha do Tempo Pedagógica">
      <div class="pe-head">
        <div class="pe-grow">
          <div class="pe-eyebrow">Diário do aluno</div>
          <h2 class="pe-title">Linha do Tempo Pedagógica</h2>
          <p class="pe-sub">Conteúdo técnico e orientações das aulas em que você participou.</p>
        </div>
        <span class="pe-badge muted">${allItems.length} registro${allItems.length === 1 ? '' : 's'}</span>
      </div>
      ${allItems.length > 1 ? `<input class="pe-search" type="search" inputmode="search" data-pe-search placeholder="Buscar aula, técnica ou objetivo…" value="${esc(st.journalQuery)}" aria-label="Buscar na linha do tempo pedagógica">` : ''}
      ${listHtml}
      <p class="pe-note">Privacidade garantida: aparecem apenas diários publicados das suas presenças oficiais, sem anotações individuais de outros alunos.</p>
    </section>`;
  }

  function splitEvents(evData) {
    if (!evData) return { available: [], past: [] };
    const today = evData.today || todaySP();
    const available = [];
    const pastMap = new Map();

    for (const ev of (evData.events || [])) {
      if (ev.event_date >= today) available.push(ev);
      else pastMap.set(ev.id, { ...ev, is_past: true });
    }
    for (const ev of (evData.past_events || [])) {
      if (!pastMap.has(ev.id)) pastMap.set(ev.id, { ...ev, is_past: true });
    }
    for (const r of (evData.registrations || [])) {
      if (r.event_date < today || r.event_status === 'closed') {
        if (!pastMap.has(r.event_id)) {
          pastMap.set(r.event_id, {
            id: r.event_id,
            name: r.event_name,
            kind: r.event_kind,
            modality: r.event_modality,
            location: r.event_location,
            event_date: r.event_date,
            start_time: r.start_time,
            end_time: r.end_time,
            status: r.event_status,
            is_past: true,
            my_registration: {
              id: r.id,
              category_name: r.category_name,
              status: r.status,
              checked_in: r.checked_in,
              result: r.result
            }
          });
        }
      }
    }
    const past = [...pastMap.values()].sort((a, b) => String(b.event_date).localeCompare(String(a.event_date)));
    return { available, past };
  }

  function renderEventCard(ev, today, isPast) {
    const dp = dparts(ev.event_date);
    const reg = ev.my_registration;
    const badges = [];
    if (reg) {
      if (reg.status === 'waitlist') badges.push(`<span class="pe-badge warn">Lista de espera${reg.position ? ` #${reg.position}` : ''}</span>`);
      else if (reg.status === 'cancelled') badges.push('<span class="pe-badge muted">Inscrição cancelada</span>');
      else badges.push(`<span class="pe-badge good">${reg.checked_in ? 'Presença confirmada' : 'Inscrito'}</span>`);
      if (reg.category_name) badges.push(`<span class="pe-badge muted">${esc(reg.category_name)}</span>`);
      if (reg.result) {
        const resTxt = reg.result.outcome === 'podium' && reg.result.placement
          ? (EV_PLACE[reg.result.placement] || `${reg.result.placement}º lugar`)
          : (EV_OUTCOME[reg.result.outcome] || reg.result.outcome);
        badges.push(`<span class="pe-badge red">${esc(resTxt)}</span>`);
      }
    } else if (isPast) {
      badges.push('<span class="pe-badge muted">Encerrado</span>');
    } else {
      badges.push(ev.is_full
        ? '<span class="pe-badge warn">Lotado</span>'
        : `<span class="pe-badge red">${ev.spots_left == null ? 'Inscrições abertas' : `${ev.spots_left} vaga${ev.spots_left === 1 ? '' : 's'}`}</span>`);
    }

    return `<li class="pe-ev-item${reg && reg.status === 'registered' ? ' is-mine' : ''}${isPast ? ' is-past' : ''}">
      <div class="pe-date-chip${!isPast && ev.event_date === today ? ' is-now' : ''}">
        <b>${dp.day}</b>
        <span>${String(dp.mon || '').toUpperCase()}</span>
      </div>
      <div class="pe-grow">
        <div class="pe-row-title">${esc(ev.name)}</div>
        <div class="pe-row-meta">${[
          EV_KIND[ev.kind] || ev.kind,
          ev.modality,
          ev.start_time ? `${ev.start_time}${ev.end_time ? `–${ev.end_time}` : ''}` : ''
        ].filter(Boolean).map(esc).join(' · ')}</div>
        ${ev.location ? `<div class="pe-row-meta">${esc(ev.location)}</div>` : ''}
        <div class="pe-ev-badges">${badges.join('')}</div>
      </div>
    </li>`;
  }

  function renderEventsSection(st) {
    if (st.eventsUnavailable) {
      return `<section class="pe-card" aria-label="Eventos da Academia">
        <div class="pe-head">
          <div class="pe-grow">
            <div class="pe-eyebrow">Eventos</div>
            <h2 class="pe-title">Eventos da Academia</h2>
          </div>
        </div>
        <div class="pe-empty">O módulo de eventos ainda não está ativado nesta academia.</div>
      </section>`;
    }
    const ev = st.events;
    const today = ev?.today || todaySP();
    const sum = ev?.summary || { gold: 0, silver: 0, bronze: 0, total_events: 0 };
    const { available, past } = splitEvents(ev);

    const medalsHtml = (sum.podiums > 0 || sum.total_events > 0) ? `<div class="pe-medals" aria-label="Conquistas em eventos">
      <div class="pe-medal"><b style="color:#F5C451">${sum.gold || 0}</b><span>Ouro</span></div>
      <div class="pe-medal"><b style="color:#D6DDE8">${sum.silver || 0}</b><span>Prata</span></div>
      <div class="pe-medal"><b style="color:#E29B67">${sum.bronze || 0}</b><span>Bronze</span></div>
      <div class="pe-medal"><b>${sum.total_events || 0}</b><span>Eventos</span></div>
    </div>` : '';

    return `<section class="pe-card" aria-label="Eventos da Academia">
      <div class="pe-head">
        <div class="pe-grow">
          <div class="pe-eyebrow">Calendário competitivo & seminários</div>
          <h2 class="pe-title">Eventos da Academia</h2>
        </div>
        <a class="pe-link" href="#/eventos">Gerenciar inscrições ›</a>
      </div>
      ${medalsHtml}
      <div class="pe-subhead" style="margin-top:4px;padding-top:0;border-top:0">
        <h3>Disponíveis</h3>
        <span class="pe-badge muted">${available.length}</span>
      </div>
      ${available.length
        ? `<ul class="pe-list">${available.map(e => renderEventCard(e, today, false)).join('')}</ul>`
        : '<div class="pe-empty">Nenhum evento disponível no momento.</div>'}
      <div class="pe-subhead">
        <h3>Passados e encerrados</h3>
        <span class="pe-badge muted">${past.length}</span>
      </div>
      ${past.length
        ? `<ul class="pe-list">${past.map(e => renderEventCard(e, today, true)).join('')}</ul>`
        : '<div class="pe-empty">Nenhum evento passado registrado ainda.</div>'}
    </section>`;
  }

  // Registro ativo por container para evitar vazamento de listeners em remontagens sucessivas.
  const activeMounts = new WeakMap();

  function mount(containerEl, context = {}) {
    if (!containerEl || typeof containerEl !== 'object') {
      throw new Error('TatameAlunoEvolucao.mount requer um elemento container válido.');
    }
    const prev = activeMounts.get(containerEl);
    if (prev) prev.destroy();

    const studentId = context?.student?.id || context?.studentId || '';
    const studentName = context?.student?.name || context?.studentName || '';
    const apiFn = typeof context?.api === 'function' ? context.api : defaultGetApi;
    const initTab = VALID_TABS.has(context?.initialTab) ? context.initialTab : 'tudo';

    const st = {
      destroyed: false,
      seq: 0,
      tab: initTab,
      loading: true,
      err: '',
      studentId,
      studentName,
      progress: null,
      evolution: null,
      officialAttendances: 0,
      recent30Count: 0,
      journal: [],
      journalQuery: '',
      events: null,
      eventsUnavailable: false
    };

    function paint() {
      if (st.destroyed) return;
      if (st.loading) {
        containerEl.innerHTML = `<div class="pe-root" aria-busy="true">
          <div class="pe-skel"></div>
          <div class="pe-skel"></div>
          <div class="pe-skel"></div>
        </div>`;
        return;
      }
      if (st.err) {
        containerEl.innerHTML = `<div class="pe-root">
          <div class="pe-error" role="alert">
            <span>${esc(st.err)}</span>
            <button type="button" class="pe-btn" data-pe-reload>Tentar novamente</button>
          </div>
        </div>`;
        return;
      }
      const tabs = [
        ['tudo', 'Tudo'],
        ['graduacao', 'Graduação'],
        ['diario', `Diário (${st.journal.length})`],
        ['eventos', 'Eventos']
      ];
      const sections = [];
      if (st.tab === 'tudo' || st.tab === 'graduacao') sections.push(renderGraduationSection(st));
      if (st.tab === 'tudo' || st.tab === 'diario') sections.push(renderJournalSection(st));
      if (st.tab === 'tudo' || st.tab === 'eventos') sections.push(renderEventsSection(st));

      containerEl.innerHTML = `<div class="pe-root">
        <div class="pe-tabs" role="tablist" aria-label="Seções de evolução do aluno">
          ${tabs.map(([k, lbl]) => `<button type="button" class="pe-tab${st.tab === k ? ' is-active' : ''}" role="tab" aria-selected="${st.tab === k}" data-pe-tab="${k}">${esc(lbl)}</button>`).join('')}
        </div>
        ${sections.join('')}
      </div>`;
    }

    async function load() {
      if (!st.studentId) {
        st.loading = false;
        st.err = 'Nenhum aluno selecionado para exibir a evolução.';
        paint();
        return;
      }
      const mySeq = ++st.seq;
      st.loading = true;
      st.err = '';
      paint();

      const sid = encodeURIComponent(st.studentId);
      const today = todaySP();
      const from30 = addDays(today, -29);
      const from180 = addDays(today, -180);

      try {
        const [progRes, evoRes, attRes, jourRes, evRes] = await Promise.all([
          apiFn('GET', `/api/portal/students/${sid}/progress`),
          apiFn('GET', `/api/portal/students/${sid}/evolution`).catch(e => {
            if (e && e.status === 401) throw e;
            return { official_attendances: null, trajectories: [], records: [], evaluations: [] };
          }),
          apiFn('GET', `/api/portal/students/${sid}/attendance?from=${from30}&to=${today}`),
          apiFn('GET', `/api/portal/students/${sid}/journal?from=${from180}&to=${today}`),
          apiFn('GET', `/api/portal/students/${sid}/events`).catch(e => {
            if (e && e.status === 401) throw e;
            if (e && e.status === 501) return { __unavailable: true };
            return null;
          })
        ]);
        if (st.destroyed || mySeq !== st.seq) return;

        st.progress = progRes;
        st.evolution = evoRes || { trajectories: [], records: [], evaluations: [] };
        // Contagem exclusivamente oficial (tabela attendance; nunca check-ins pendentes).
        st.officialAttendances = typeof attRes?.total === 'number'
          ? attRes.total
          : extractOfficialAttendances({ evolution: st.evolution });
        st.recent30Count = Array.isArray(attRes?.items) ? attRes.items.length : 0;
        st.journal = Array.isArray(jourRes?.items) ? jourRes.items : [];
        if (progRes?.student?.name && !st.studentName) st.studentName = progRes.student.name;
        if (evRes && evRes.__unavailable) {
          st.events = null;
          st.eventsUnavailable = true;
        } else {
          st.events = evRes;
          st.eventsUnavailable = false;
        }
        st.loading = false;
        paint();
      } catch (err) {
        if (st.destroyed || mySeq !== st.seq) return;
        st.loading = false;
        st.err = err?.status === 401
          ? 'Sua sessão expirou. Entre novamente para continuar.'
          : (err?.message || 'Não foi possível carregar os dados de evolução.');
        paint();
      }
    }

    function onClick(e) {
      const tabBtn = e.target?.closest?.('[data-pe-tab]');
      if (tabBtn) {
        const next = tabBtn.dataset.peTab;
        if (VALID_TABS.has(next) && next !== st.tab) {
          st.tab = next;
          paint();
        }
        return;
      }
      if (e.target?.closest?.('[data-pe-reload]')) {
        load();
      }
    }

    function onInput(e) {
      if (e.target && e.target.matches && e.target.matches('[data-pe-search]')) {
        st.journalQuery = e.target.value || '';
        const pos = e.target.selectionStart;
        paint();
        const inp = containerEl.querySelector('[data-pe-search]');
        if (inp) {
          inp.focus();
          if (typeof pos === 'number') try { inp.setSelectionRange(pos, pos); } catch {}
        }
      }
    }

    if (typeof containerEl.addEventListener === 'function') {
      containerEl.addEventListener('click', onClick);
      containerEl.addEventListener('input', onInput);
    }

    const handle = {
      destroy() {
        if (st.destroyed) return;
        st.destroyed = true;
        if (typeof containerEl.removeEventListener === 'function') {
          containerEl.removeEventListener('click', onClick);
          containerEl.removeEventListener('input', onInput);
        }
        if (activeMounts.get(containerEl) === handle) activeMounts.delete(containerEl);
      },
      reload() {
        return load();
      },
      setTab(tab) {
        if (!VALID_TABS.has(tab)) return;
        st.tab = tab;
        paint();
      },
      ready: null
    };

    activeMounts.set(containerEl, handle);
    handle.ready = load();
    return handle;
  }

  window.TatameAlunoEvolucao = Object.freeze({
    mount,
    renderSummaryCard,
    sanitizeGuidance
  });
})();
