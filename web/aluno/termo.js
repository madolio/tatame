// Portal do Aluno e da Família: Termo de Responsabilidade e PAR-Q digital (primeiro acesso).
// Só aparece quando a academia exige (servidor: /api/portal/me → terms.pending > 0). O aluno adulto aceita por si; o responsável aceita
// por cada filho pendente. O servidor registra quem aceitou, quando, a versão e as respostas; aqui só se coleta e se envia.
// Arquivo fora da lista offline da PWA do portal (mesmo padrão de aluno/mensalidades.js).
(() => {
  'use strict';
  const P = window.TatamePortal; if (!P || !P.authed) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let busy = false;

  async function show() {
    const root = P.root, me = P.getMe();
    root.innerHTML = '<div class="tm-wrap"><div class="tm-card"><div class="skeleton" style="height:240px"></div></div></div>';
    let v;
    try { v = await P.authed('GET', '/api/portal/terms'); } catch (e) { root.innerHTML = `<div class="tm-wrap"><div class="tm-card"><p>Não foi possível abrir o termo agora.</p><button class="btn" id="tm-retry">Tentar de novo</button></div></div>`; document.getElementById('tm-retry').onclick = show; return; }
    const pend = v.items.filter(i => !i.accepted), guardian = me.account.kind === 'guardian', D = v.document;
    const names = pend.map(i => i.name);
    root.innerHTML = `<div class="tm-wrap"><div class="tm-card" role="form" aria-labelledby="tm-h">
      <div class="tm-brand"><span class="mark" aria-hidden="true">T</span><div><b>Tatame</b><small>${esc(P.academy() || 'Portal do Aluno')}</small></div></div>
      <h1 id="tm-h">${esc(D.title)}</h1><p class="tm-lead">${esc(D.intro)}</p>
      <section class="tm-doc" aria-label="Termo">${D.sections.map(s => `<h2>${esc(s.h)}</h2><p>${esc(s.p)}</p>`).join('')}</section>
      <form id="tm-form" novalidate>
        <h2 class="tm-h2">Declaração de saúde (PAR-Q)</h2>
        <p class="tm-sub">${guardian ? 'Responda pelo(s) aluno(s) abaixo.' : 'Responda com sinceridade.'}</p>
        <ol class="tm-q">${D.parq.map((q, i) => `<li><span>${esc(q)}</span><span class="tm-yn" role="radiogroup" aria-label="Pergunta ${i + 1}">
          <label><input type="radio" name="q${i}" value="0"><span>Não</span></label><label><input type="radio" name="q${i}" value="1"><span>Sim</span></label></span></li>`).join('')}</ol>
        <label class="tm-field"><span>Observações de saúde <small id="tm-notes-hint">(obrigatório se respondeu “Sim” em alguma pergunta)</small></span>
          <textarea name="notes" rows="3" maxlength="500" placeholder="Ex.: operei o joelho em 2024; uso medicação para pressão."></textarea></label>
        <fieldset class="tm-who"><legend>${guardian ? 'Estou aceitando como responsável legal por' : 'Estou aceitando por'}</legend>
          ${pend.map(i => `<label><input type="checkbox" name="sid" value="${esc(i.student_id)}" checked><span>${esc(i.name)}${i.minor ? ' <small>(menor de idade)</small>' : ''}</span></label>`).join('')}</fieldset>
        <label class="tm-agree"><input type="checkbox" name="agree"><span>${guardian ? `Li e concordo com o termo e declaro ser o responsável legal por ${esc(names.join(', '))}.` : 'Li e concordo com o termo e confirmo que as respostas de saúde são verdadeiras.'}</span></label>
        <p class="tm-err" id="tm-err" role="alert"></p>
        <button class="btn block" type="submit" id="tm-go">Aceitar e continuar</button>
      </form>
      <p class="tm-foot">Versão ${esc(v.version)} · fica registrado com a data e a hora do aceite.</p></div></div>`;
    const form = document.getElementById('tm-form'), err = document.getElementById('tm-err');
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (busy) return; err.textContent = '';
      const fd = new FormData(form), answers = D.parq.map((_, i) => fd.get('q' + i));
      if (answers.some(a => a === null)) { err.textContent = 'Responda Sim ou Não em todas as perguntas.'; return; }
      const sids = fd.getAll('sid'); if (!sids.length) { err.textContent = 'Marque por quem você está aceitando.'; return; }
      const bools = answers.map(a => a === '1'), notes = String(fd.get('notes') || '').trim();
      if (bools.some(Boolean) && notes.length < 3) { err.textContent = 'Você respondeu “Sim”: descreva nas observações.'; return; }
      if (!fd.get('agree')) { err.textContent = 'Marque que leu e concorda com o termo.'; return; }
      busy = true; const btn = document.getElementById('tm-go'); btn.disabled = true; btn.textContent = 'Registrando…';
      try { await P.authed('POST', '/api/portal/terms/accept', { version: v.version, student_ids: sids, answers: bools, notes: notes || undefined, agree: true }); await P.refreshMe(); busy = false; P.render(); }
      catch (ex) { busy = false; err.textContent = ex.message || 'Não foi possível registrar agora.'; btn.disabled = false; btn.textContent = 'Aceitar e continuar'; }
    });
  }
  window.PortalTermo = Object.freeze({ show });
})();
