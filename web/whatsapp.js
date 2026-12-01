// Atalhos de WhatsApp (wa.me): abrem o WhatsApp do próprio celular/computador da pessoa da equipe com a mensagem já escrita.
// Nada é enviado pelo Tatame (sem provedor, sem credencial): quem decide enviar é a pessoa, no WhatsApp dela. Por isso funciona
// em qualquer academia, com ou sem COMM_* configurado. Sem telefone cadastrado, abre o WhatsApp para escolher o contato.
// Mensagens: Convite (link de 72 h), Cobrança (vencendo / atrasada) e Resgate (aluno em risco de evasão).
(function () {
  const digits = v => String(v || '').replace(/\D/g, '');
  // Número brasileiro para o wa.me: DDD + número (10/11 dígitos) ganha o 55; já com 55 (12/13 dígitos) fica como está.
  const waNumber = v => { const d = digits(v).replace(/^0+/, ''); if (d.length === 10 || d.length === 11) return '55' + d; if ((d.length === 12 || d.length === 13) && d.startsWith('55')) return d; return ''; };
  const link = (phone, text) => { const n = waNumber(phone); return `https://wa.me/${n}?text=${encodeURIComponent(text)}`; };
  const first = n => String(n || '').trim().split(/\s+/)[0] || '';
  // S, ACT e I são constantes globais do app.js (não ficam em window): acessadas direto, com guarda.
  const gS = () => (typeof S !== 'undefined' ? S : null);
  const acad = () => { const s = gS(); return (s && s.settings && s.settings.academy_name) || 'nossa academia'; };
  const brlTxt = c => 'R$ ' + ((c || 0) / 100).toFixed(2).replace('.', ',');
  const dm = d => { const [, m, dd] = String(d || '').split('-'); return dd && m ? `${dd}/${m}` : ''; };
  // Menor de idade: a conversa é com o responsável, então a mensagem fala do aluno em vez de chamar a criança pelo nome.
  const isMinor = s => { if (!s || !s.birth_date) return false; const t = (gS() && gS().today) || new Date().toISOString().slice(0, 10); const a = +t.slice(0, 4) - +s.birth_date.slice(0, 4) - (t.slice(5) < s.birth_date.slice(5) ? 1 : 0); return a < 18; };
  const studentOf = id => { const s = gS(); return (s && Array.isArray(s.students) ? s.students.find(x => x.id === id) : null) || null; };

  const TEXT = {
    // Convite de acesso (link de 72 h, uso único)
    invite: ({ name, link: url }) => `Olá${name ? ', ' + first(name) : ''}! Aqui é da ${acad()}. Seu acesso ao Tatame está pronto. Abra o link para criar sua senha (vale por 72 horas e só pode ser usado uma vez):\n${url}`,
    // Cobrança cordial: vencendo (due_date futuro ou hoje) ou atrasada
    charge: ({ student, minor, open_cents, due_date, late }) => {
      const quem = minor ? `Olá! Aqui é da ${acad()}.` : `Olá, ${first(student)}! Aqui é da ${acad()}.`;
      const de = minor ? ` de ${first(student)}` : '';
      return late
        ? `${quem} Passando para lembrar, com todo o carinho, da mensalidade${de} de ${brlTxt(open_cents)}, que venceu em ${dm(due_date)} e segue em aberto. Se já pagou, desconsidere. Qualquer dúvida é só responder por aqui. Obrigado!`
        : `${quem} Um lembrete: a mensalidade${de} de ${brlTxt(open_cents)} vence em ${dm(due_date)}. Qualquer dúvida é só responder por aqui. Obrigado!`;
    },
    // Resgate de quem sumiu dos treinos
    rescue: ({ student, minor, days }) => minor
      ? `Olá! Aqui é da ${acad()}. Sentimos falta de ${first(student)} nos treinos${days ? ` (já são ${days} dias)` : ''}. Está tudo bem? Quando puderem, venham treinar: temos um lugar esperando por ele(a). 🥋`
      : `Oi, ${first(student)}! Aqui é da ${acad()}. Sentimos sua falta nos treinos${days ? ` (já são ${days} dias)` : ''}. Está tudo bem? Quando puder, volte: seu lugar no tatame está guardado. 🥋`
  };

  const esc2 = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const ic = () => (typeof I === 'function' ? I('send', 14) : '');
  // <a> de verdade (para linhas que não são links)
  const anchor = (url, label = 'WhatsApp', cls = 'btn ghost sm wa-btn') => `<a class="${cls}" href="${esc2(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc2(label)} (abre o WhatsApp)">${ic()} ${label}</a>`;
  // Dentro de uma linha que já é um link (<a>): botão que o app abre com data-act (a navegação da linha é cancelada pelo despachante)
  const inRow = (url, label = 'WhatsApp') => `<span class="btn ghost sm wa-btn" role="link" tabindex="0" data-act="wa-open" data-url="${esc2(url)}" aria-label="${esc2(label)} (abre o WhatsApp)">${ic()} ${label}</span>`;

  window.TatameWA = { digits, waNumber, link, TEXT, anchor, inRow, studentOf, isMinor,
    // atalhos prontos por tipo
    forInvite(inv, url) { const s = inv && inv.student_id ? studentOf(inv.student_id) : null; const phone = inv && inv.target_role === 'student' && s ? s.phone : ''; return link(phone, TEXT.invite({ name: (inv && inv.name) || (s && s.name), link: url })); },
    forCharge(studentId, name, open_cents, due_date, late) { const s = studentOf(studentId); return link(s && s.phone, TEXT.charge({ student: name || (s && s.name), minor: isMinor(s), open_cents, due_date, late })); },
    forRescue(studentId, name, days) { const s = studentOf(studentId); return link(s && s.phone, TEXT.rescue({ student: name || (s && s.name), minor: isMinor(s), days })); }
  };
  if (typeof ACT !== 'undefined') ACT['wa-open'] = el => { const u = el.dataset.url; if (u && /^https:\/\/wa\.me\//.test(u)) window.open(u, '_blank', 'noopener,noreferrer'); };
  document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.dataset && e.target.dataset.act === 'wa-open') { e.preventDefault(); e.target.click(); } });
})();
