// Página pública de Aula Experimental: /<slug>/experimental. Lê a grade da academia e envia o pedido para o CRM (Interessados).
(function () {
  const root = document.getElementById('xp');
  const slug = (location.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WD = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const GOALS = ['Condicionamento', 'Defesa pessoal', 'Competir', 'Emagrecer', 'Diversão e hobby'];
  const api = async (method, body) => {
    const r = await fetch('/api/public/academies/' + encodeURIComponent(slug) + '/experimental', { method, headers: method === 'POST' ? { 'content-type': 'application/json', 'x-tatame': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) { const e = new Error(j.error || 'Não foi possível concluir agora.'); e.status = r.status; throw e; } return j;
  };
  const gone = () => { root.innerHTML = '<div class="xp-brand"><span class="xp-mark" aria-hidden="true">T</span><b>Tatame</b></div><h1>Página indisponível</h1><p class="xp-lead">Este endereço não está recebendo pedidos agora. Confira o link com a academia.</p>'; document.title = 'Página indisponível'; };
  api('GET').then(d => {
    document.title = 'Aula experimental · ' + d.academy.name;
    const opts = d.classes.map(c => `<option value="${esc(c.id)}">${WD[c.weekday]} · ${esc(c.start_time)}–${esc(c.end_time)} · ${esc(c.name)}</option>`).join('');
    root.innerHTML = `<div class="xp-brand"><span class="xp-mark" aria-hidden="true">${esc(d.academy.name.trim().charAt(0).toUpperCase() || 'T')}</span><span><b>${esc(d.academy.name)}</b><small>${esc(d.academy.modality || '')}</small></span></div>
      <h1>Sua primeira aula é por nossa conta</h1>
      <p class="xp-lead">Escolha o horário que combina com você. A ${esc(d.academy.name)} chama você no WhatsApp para confirmar.</p>
      <div class="xp-card" id="xp-card"><form id="xp-form" novalidate>
        <label>Seu nome<input name="name" autocomplete="name" maxlength="80" required placeholder="Como podemos te chamar?"></label>
        <label>WhatsApp <small>com DDD</small><input name="phone" type="tel" inputmode="tel" autocomplete="tel" maxlength="20" required placeholder="(11) 91234-5678"></label>
        ${opts ? `<label>Qual horário você prefere? <small>opcional</small><select name="class_id"><option value="">Ainda não sei, me ajudem</option>${opts}</select></label>` : ''}
        <div><label style="margin-bottom:8px">Seu objetivo <small>opcional</small></label><div class="xp-chips" role="group" aria-label="Seu objetivo">${GOALS.map(g => `<button type="button" class="xp-chip" aria-pressed="false" data-goal="${esc(g)}">${esc(g)}</button>`).join('')}</div></div>
        <div class="xp-hp" aria-hidden="true"><label>Não preencha<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <p class="xp-err" id="xp-err" role="alert"></p>
        <button class="xp-btn" type="submit">Quero minha aula experimental</button>
      </form>
      <p class="xp-note">Ao enviar, você autoriza a academia a entrar em contato pelo WhatsApp sobre a sua aula experimental.</p></div>
      <p class="xp-foot">Página criada com o <b>Tatame</b></p>`;
    let goal = '';
    root.querySelectorAll('.xp-chip').forEach(b => b.addEventListener('click', () => { const on = b.getAttribute('aria-pressed') === 'true'; root.querySelectorAll('.xp-chip').forEach(x => x.setAttribute('aria-pressed', 'false')); b.setAttribute('aria-pressed', String(!on)); goal = on ? '' : b.dataset.goal; }));
    const form = document.getElementById('xp-form'), err = document.getElementById('xp-err');
    form.addEventListener('submit', async e => {
      e.preventDefault(); err.textContent = '';
      const f = Object.fromEntries(new FormData(form).entries());
      if (String(f.name || '').trim().length < 2) { err.textContent = 'Diga seu nome para a gente te chamar.'; return; }
      if (String(f.phone || '').replace(/\D/g, '').length < 10) { err.textContent = 'Informe seu WhatsApp com DDD.'; return; }
      const btn = form.querySelector('.xp-btn'); btn.disabled = true; btn.textContent = 'Enviando…';
      try {
        await api('POST', { name: f.name, phone: f.phone, class_id: f.class_id || undefined, objective: goal || undefined, website: f.website || '' });
        document.getElementById('xp-card').innerHTML = `<div class="xp-ok"><div class="xp-tick" aria-hidden="true">✓</div><h2>Pedido enviado!</h2><p class="xp-lead" style="margin:0">A ${esc(d.academy.name)} vai chamar você no WhatsApp para confirmar a sua aula. Até já! 🥋</p></div>`;
      } catch (ex) { err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Quero minha aula experimental'; }
    });
  }).catch(gone);
})();
