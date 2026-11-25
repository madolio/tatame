/* TATAME — Mural de avisos (migração 009, docs/avisos.md): seção no Painel, lista completa e folha de publicar/editar.
   Carregado depois de app.js e usa o mesmo escopo (S, api, sheet, render, ACT, confirmBox...). Toda regra é do servidor
   (/api/notices): validação, vigência, público e autoria (autor em até 7 dias ou administrador). A tela só exibe e envia.
   O aviso NÃO é presença, chamada nem diário; o Portal mostra os que estão no ar para o tipo de conta (aluno ou responsável). */
'use strict';

const AV_AUD = { todos: 'Todos', alunos: 'Só alunos', responsaveis: 'Só responsáveis' };
const AV_PHASE = { no_ar: ['No ar', 'good'], agendado: ['Agendado', 'accent'], encerrado: ['Encerrado', ''] };
const AV = { items: null, error: '', loading: false, unavailable: false, all: false, seq: 0 };
P.megaphone = '<path d="M3 10v4a1 1 0 0 0 1 1h3l5 4V5L7 9H4a1 1 0 0 0-1 1z"/><path d="M16 8.5a4 4 0 0 1 0 7M19 6a7.5 7.5 0 0 1 0 12"/>';
P.pinned = '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>';

const avPeriod = n => n.ends_on
  ? (n.starts_on === n.ends_on ? `só em ${sd(n.starts_on)}` : `${sd(n.starts_on)} a ${sd(n.ends_on)}`)
  : (n.phase === 'agendado' ? `a partir de ${sd(n.starts_on)}` : `desde ${sd(n.starts_on)}`);
const avClass = c => c ? `${esc(c.name)} · ${WDS[c.weekday]} ${c.start_time}` : '';
function avRow(n) {
  const [pl, pc] = AV_PHASE[n.phase] || ['', ''];
  return `<button class="item av-row" data-act="av-open" data-id="${n.id}">
    <span class="av-ic${n.pinned ? ' pin' : ''}" aria-hidden="true">${I(n.pinned ? 'pinned' : 'megaphone', 17)}</span>
    <span class="grow av-main"><b class="small">${esc(n.title)}</b>
      <span class="muted xs av-meta">${AV_AUD[n.audience]} · ${avPeriod(n)}${n.class ? ` · ${avClass(n.class)}` : ''}</span></span>
    <span class="tag ${pc}">${pl}</span></button>`;
}
function avBody() {
  if (AV.unavailable) return '<p class="muted small">O mural de avisos ainda não está disponível nesta instalação (falta a migração 009).</p>';
  if (AV.error) return `<p class="muted small">${esc(AV.error)} <button class="link" data-act="av-retry">Tentar de novo</button></p>`;
  if (!AV.items) return '<div class="skeleton" style="height:64px"></div>';
  const live = AV.items.filter(n => n.phase !== 'encerrado'), shown = AV.all ? AV.items : live.slice(0, 4);
  if (!AV.items.length) return '<div class="empty av-empty">Nenhum aviso publicado. Avisos aparecem no Portal do Aluno, na tela Início.</div>';
  const hidden = AV.all ? 0 : AV.items.length - shown.length;
  return `<div class="list">${shown.map(avRow).join('') || '<div class="empty av-empty">Nenhum aviso no ar ou agendado.</div>'}</div>
    ${hidden || AV.all ? `<button class="link av-more" data-act="av-all">${AV.all ? 'Mostrar só os atuais' : `Ver todos (${AV.items.length})`}</button>` : ''}`;
}
function avDashSection() {
  return `<section class="av-dash" id="av-dash" style="--o:0" aria-label="Mural de avisos"><div class="section-title"><h2>Mural de avisos</h2>
    <button class="link" data-act="av-new">+ Novo aviso</button></div><div id="av-body">${avBody()}</div></section>`;
}
const avPaint = () => { const el = $('#av-body'); if (el) el.innerHTML = avBody(); };
async function avLoad(force = false) {
  if (AV.loading || (AV.items && !force)) return avPaint();
  AV.loading = true; AV.error = ''; const seq = ++AV.seq;
  try { const r = await api('GET', '/api/notices'); if (seq === AV.seq) { AV.items = r.notices; AV.unavailable = false; } }
  catch (e) { if (seq === AV.seq) { if (e.status === 501) AV.unavailable = true; else if (e.status !== 401) AV.error = e.message; } }
  finally { if (seq === AV.seq) AV.loading = false; }
  avPaint();
}

// ---------- folhas: ver e publicar/editar ----------
function avView(n) {
  const [pl, pc] = AV_PHASE[n.phase] || ['', ''];
  sheet(`${sheetHead(esc(n.title))}
    <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px"><span class="tag ${pc}">${pl}</span><span class="tag">${AV_AUD[n.audience]}</span>${n.pinned ? `<span class="tag accent">${I('pinned', 12)} Fixado</span>` : ''}</div>
    <p class="av-text">${esc(n.body)}</p>
    <div class="muted xs av-foot">${avPeriod(n)}${n.class ? ` · sobre a turma ${avClass(n.class)}` : ''}<br>Publicado por ${esc(n.author || 'alguém que saiu da equipe')} em ${ld(n.created_at.slice(0, 10))}${n.updated_at ? ' · editado' : ''}</div>
    ${n.can_edit ? `<div class="row" style="gap:8px;margin-top:16px"><button class="btn ghost" data-act="av-del" data-id="${n.id}">${I('trash', 15)} Excluir</button><button class="btn grow" data-act="av-edit" data-id="${n.id}">${I('edit', 15)} Editar</button></div>`
      : '<p class="muted xs" style="margin-top:14px">Só quem publicou (em até 7 dias) ou o administrador altera este aviso.</p>'}`);
}
function avForm(n) {
  const v = n || { audience: 'todos', starts_on: S.today, pinned: false };
  const classes = (S.classes || []).filter(c => c.active !== 0).sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
  const w = sheet(`${sheetHead(n ? 'Editar aviso' : 'Novo aviso')}<form id="av-f" class="form-grid" novalidate>
    <label class="field full"><span>Título</span><input class="input" name="title" maxlength="80" required value="${esc(v.title || '')}" ${n ? '' : 'autofocus'}></label>
    <label class="field full"><span>Texto</span><textarea class="input" name="body" rows="5" maxlength="2000" required>${esc(v.body || '')}</textarea></label>
    <label class="field"><span>Quem vê no Portal</span><select class="input" name="audience">${Object.entries(AV_AUD).map(([k, l]) => `<option value="${k}" ${v.audience === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="field"><span>Sobre a turma (opcional)</span><select class="input" name="class_id"><option value="">Nenhuma</option>${classes.map(c => `<option value="${c.id}" ${v.class && v.class.id === c.id ? 'selected' : ''}>${esc(c.name)} · ${WDS[c.weekday]} ${c.start_time}</option>`).join('')}</select></label>
    <label class="field"><span>Aparece a partir de</span><input class="input" type="date" name="starts_on" value="${v.starts_on || S.today}"></label>
    <label class="field"><span>Até (opcional)</span><input class="input" type="date" name="ends_on" value="${v.ends_on || ''}"></label>
    <label class="field full row" style="gap:8px"><input type="checkbox" name="pinned" ${v.pinned ? 'checked' : ''}> <span style="margin:0">Fixar no topo do mural</span></label>
    <p class="muted xs full" style="margin:0">A turma é só referência: não existe matrícula em turma, então quem vê é definido pelo público.</p>
    <div class="err full" id="av-err"></div><button class="btn full">${n ? 'Salvar' : 'Publicar'}</button></form>`);
  $('#av-f', w).onsubmit = async e => {
    e.preventDefault();
    const f = e.target, b = { title: f.title.value, body: f.body.value, audience: f.audience.value, class_id: f.class_id.value || null,
      starts_on: f.starts_on.value || null, ends_on: f.ends_on.value || null, pinned: f.pinned.checked };
    if (b.title.trim().length < 2) return $('#av-err', w).textContent = 'Escreva um título (pelo menos 2 caracteres).';
    if (!b.body.trim()) return $('#av-err', w).textContent = 'Escreva o texto do aviso.';
    if (b.ends_on && b.starts_on && b.ends_on < b.starts_on) return $('#av-err', w).textContent = 'A data de fim não pode ser antes do início.';
    const r = await busy(f.querySelector('button.full'), () => n ? api('PUT', '/api/notices/' + n.id, b) : api('POST', '/api/notices', b), n ? 'Aviso salvo.' : 'Aviso publicado.');
    if (!r) return; closeSheet(); avLoad(true);
  };
}
const avFind = id => (AV.items || []).find(n => n.id === id);
Object.assign(ACT, {
  'av-new': () => avForm(null),
  'av-open': el => { const n = avFind(el.dataset.id); if (n) avView(n); },
  'av-edit': el => { const n = avFind(el.dataset.id); if (n) avForm(n); },
  'av-del': async el => {
    const id = el.dataset.id; closeSheet();
    if (!(await confirmBox('Excluir aviso?', 'O aviso sai do mural e do Portal na hora. A exclusão fica registrada na auditoria.', 'Excluir'))) return;
    if (await busy(null, () => api('DELETE', '/api/notices/' + id), 'Aviso excluído.')) avLoad(true);
  },
  'av-all': () => { AV.all = !AV.all; avPaint(); },
  'av-retry': () => avLoad(true)
});
