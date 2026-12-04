/* Checkout manual do Tatame.
   Ajuste nesta constante os planos e preços, a chave Pix e o WhatsApp de atendimento. */
const CHECKOUT_CONFIG = {
  academy: 'Tatame',
  pixKey: '52823595880',
  whatsapp: '5511982322989',
  currency: 'BRL',
  plans: [
    { id: 'free', name: 'Plano Gratuito', description: 'Cadastro de até 40 alunos ativos e chamada avulsa, sem grade de horários.', priceMonthlyCents: 0, priceYearlyCents: 0, priceYearlyMonthlyCents: 0 },
    { id: 'essencial', name: 'Essencial', description: 'Agenda, chamada, check-in, graduações e Portal do Aluno.', priceMonthlyCents: 9900, priceYearlyCents: 94800, priceYearlyMonthlyCents: 7900 },
    { id: 'pro', name: 'Pro', description: 'Financeiro, CRM, eventos, automações e gestão de convites.', priceMonthlyCents: 17900, priceYearlyCents: 171600, priceYearlyMonthlyCents: 14300 },
    { id: 'master', name: 'Master', description: 'Alunos ilimitados, inteligência, estoque e exportações.', priceMonthlyCents: 29900, priceYearlyCents: 286800, priceYearlyMonthlyCents: 23900 },
  ],
};

let selectedCycle = 'monthly';
const planList = document.querySelector('#plan-list');
const orderForm = document.querySelector('#order-form');
const formView = document.querySelector('#checkout-form-view');
const orderView = document.querySelector('#order-view');
const errorBox = document.querySelector('#form-error');
const money = cents => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: CHECKOUT_CONFIG.currency }).format(cents / 100);
const onlyDigits = value => value.replace(/\D/g, '');
const safeText = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function renderPlans() {
  planList.innerHTML = CHECKOUT_CONFIG.plans.map((plan, index) => {
    const selected = planList.querySelector(`input[name="plan"][value="${plan.id}"]`)?.checked;
    const priceCents = selectedCycle === 'yearly' ? plan.priceYearlyMonthlyCents : plan.priceMonthlyCents;
    const billingNote = plan.id === 'free'
      ? 'Sem cartão e sem prazo'
      : selectedCycle === 'yearly'
        ? `Cobrado anualmente (${money(plan.priceYearlyCents)}/ano)`
        : 'Sem fidelidade · cancele quando quiser';
    return `
  <label class="plan-option">
    <input type="radio" name="plan" value="${safeText(plan.id)}" ${selected || (!selected && index === 0) ? 'checked' : ''}>
    <span class="plan-radio" aria-hidden="true"></span>
    <span class="plan-info"><b>${safeText(plan.name)}</b><small>${safeText(plan.description)}</small></span>
    <span class="plan-price">${money(priceCents)}<small>${safeText(selectedCycle === 'yearly' && plan.id !== 'free' ? 'por mês · anual' : selectedCycle === 'yearly' ? 'por mês' : 'por mês')}</small></span>
    <span class="plan-note">${safeText(billingNote)}</span>
  </label>`;
  }).join('');
}

renderPlans();
document.querySelectorAll('[data-cycle]').forEach(button => button.addEventListener('click', () => {
  selectedCycle = button.dataset.cycle === 'yearly' ? 'yearly' : 'monthly';
  document.querySelectorAll('[data-cycle]').forEach(option => {
    const active = option === button;
    option.classList.toggle('is-active', active);
    option.setAttribute('aria-pressed', String(active));
  });
  renderPlans();
}));

function setError(message, input = null) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  input?.setAttribute('aria-invalid', 'true');
  input?.focus();
}

function getOrder(form) {
  const data = new FormData(form);
  const nameInput = form.elements.name;
  const phoneInput = form.elements.phone;
  const emailInput = form.elements.email;
  const name = nameInput.value.trim().replace(/\s+/g, ' ');
  const phone = onlyDigits(phoneInput.value);
  const email = emailInput.value.trim();
  const plan = CHECKOUT_CONFIG.plans.find(item => item.id === data.get('plan'));

  [nameInput, phoneInput, emailInput].forEach(input => input.removeAttribute('aria-invalid'));
  errorBox.hidden = true;

  if (name.length < 2) return setError('Informe seu nome para a equipe saber como chamar você.', nameInput);
  if (phone.length < 10 || phone.length > 13) return setError('Confira o número do WhatsApp com DDD.', phoneInput);
  if (email && !emailInput.validity.valid) return setError('Confira o formato do seu e-mail.', emailInput);
  if (!plan) return setError('Escolha um plano para continuar.');
  const priceCents = selectedCycle === 'yearly' ? plan.priceYearlyCents : plan.priceMonthlyCents;
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) return setError('Este plano está indisponível. Fale com a equipe pelo WhatsApp.');

  const now = new Date();
  const dateCode = `${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const random = crypto.getRandomValues(new Uint8Array(4));
  const orderCode = `TAT-${dateCode}-${Array.from(random, n => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  return { orderCode, name, phone, email, note: form.elements.note.value.trim(), plan, priceCents, cycle: selectedCycle, payment: data.get('payment') };
}

function messageFor(order) {
  return [
    `Olá! Quero confirmar este pedido na ${CHECKOUT_CONFIG.academy}.`,
    `Pedido: ${order.orderCode}`,
    `Plano: ${order.plan.name}`,
    `Valor: ${money(order.cycle === 'yearly' ? order.plan.priceYearlyCents : order.plan.priceMonthlyCents)}${order.cycle === 'yearly' && order.plan.id !== 'free' ? ` por ano (${money(order.plan.priceYearlyCents)} à vista)` : ' por mês'}`,
    `Nome: ${order.name}`,
    `WhatsApp: ${order.phone}`,
    order.email ? `E-mail: ${order.email}` : '',
    order.note ? `Observação: ${order.note}` : '',
    order.payment === 'pix' ? 'Vou pagar por Pix e envio o comprovante nesta conversa.' : 'Quero combinar a forma de pagamento nesta conversa.',
  ].filter(Boolean).join('\n');
}

function showOrder(order) {
  const rows = [
    ['Plano', order.plan.name],
    ['Forma de pagamento', order.payment === 'pix' ? 'Pix' : 'Combinar pelo WhatsApp'],
    ['Nome', order.name],
    ['WhatsApp', order.phone],
    ...(order.email ? [['E-mail', order.email]] : []),
    ...(order.note ? [['Observação', order.note]] : []),
  ];
  const whatsappUrl = `https://wa.me/${CHECKOUT_CONFIG.whatsapp}?text=${encodeURIComponent(messageFor(order))}`;

  formView.hidden = true;
  orderView.hidden = false;
  orderView.className = 'order-view';
  orderView.innerHTML = `
    <div class="order-top"><div><span class="eyebrow">PEDIDO CRIADO</span><h2>Confira tudo antes de enviar</h2><p class="order-intro">A equipe confirma a matrícula pelo WhatsApp.</p></div></div>
    <div class="order-items">
      <div class="order-code">${order.orderCode}</div>
      ${rows.map(([label, value]) => `<div class="order-row"><span>${safeText(label)}</span><span>${safeText(value)}</span></div>`).join('')}
      <div class="order-row order-total"><span>Total</span><span>${money(order.priceCents)} / mês</span></div>
      ${order.cycle === 'yearly' && order.plan.id !== 'free' ? `<div class="order-row"><span>Pagamento anual à vista</span><span>${money(order.plan.priceYearlyCents)} / ano</span></div>` : ''}
    </div>
    ${order.payment === 'pix' ? `<section class="pix-panel" aria-label="Chave Pix"><b>Chave Pix · telefone</b><div class="pix-key"><code>${safeText(CHECKOUT_CONFIG.pixKey)}</code><button class="copy-button" id="copy-pix" type="button">Copiar chave</button></div><p>Confira o valor com a equipe antes de pagar. Depois, envie o comprovante pelo WhatsApp para confirmar sua matrícula.</p></section>` : '<section class="pix-panel"><b>Pagamento combinado</b><p>A equipe conversa com você pelo WhatsApp para combinar o pagamento e confirmar a matrícula.</p></section>'}
    <div class="order-actions">
      <a class="primary-button" href="${whatsappUrl}" target="_blank" rel="noopener noreferrer">${order.payment === 'pix' ? 'Enviar comprovante no WhatsApp' : 'Confirmar pedido no WhatsApp'} <span aria-hidden="true">↗</span></a>
      <button class="secondary-button" id="copy-order" type="button">Copiar resumo do pedido</button>
      <button class="secondary-button" id="edit-order" type="button">Voltar e editar</button>
    </div>
    <p class="toast" id="copy-feedback" hidden role="status"></p>
    <p class="order-footnote">O pedido ainda não é uma confirmação de pagamento ou de vaga.</p>`;

  const feedback = orderView.querySelector('#copy-feedback');
  const copyText = async (value, success) => {
    try {
      await navigator.clipboard.writeText(value);
      feedback.textContent = success;
    } catch {
      feedback.textContent = 'A cópia foi bloqueada pelo navegador. Selecione o texto e copie.';
    }
    feedback.hidden = false;
  };
  orderView.querySelector('#copy-pix')?.addEventListener('click', event => copyText(CHECKOUT_CONFIG.pixKey, 'Chave Pix copiada.'));
  orderView.querySelector('#copy-order').addEventListener('click', () => copyText(messageFor(order), 'Resumo copiado para você guardar.'));
  orderView.querySelector('#edit-order').addEventListener('click', () => {
    orderView.hidden = true;
    formView.hidden = false;
    orderForm.elements.name.focus();
  });
}

orderForm.addEventListener('submit', event => {
  event.preventDefault();
  const order = getOrder(orderForm);
  if (order) showOrder(order);
});

orderForm.addEventListener('input', event => event.target.removeAttribute('aria-invalid'));
