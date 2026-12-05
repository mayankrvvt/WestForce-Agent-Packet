const form = document.getElementById('lead-form');
const errorBox = document.getElementById('form-error');
const submitButton = document.getElementById('submit-button');
const successState = document.getElementById('success-state');
const sendAnother = document.getElementById('send-another');
const menuToggle = document.querySelector('.menu-toggle');
const navigation = document.getElementById('primary-nav');

document.getElementById('year').textContent = new Date().getFullYear();

menuToggle.addEventListener('click', () => {
  const open = navigation.classList.toggle('open');
  menuToggle.setAttribute('aria-expanded', String(open));
  menuToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
});

navigation.addEventListener('click', event => {
  if (event.target.closest('a')) {
    navigation.classList.remove('open');
    menuToggle.setAttribute('aria-expanded', 'false');
  }
});

document.querySelectorAll('.filter-row button').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.filter-row button').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    const filter = button.dataset.filter;
    document.querySelectorAll('#resource-grid article').forEach(card => {
      card.hidden = filter !== 'all' && card.dataset.category !== filter;
    });
  });
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  errorBox.textContent = '';
  if (!form.reportValidity()) return;

  const data = new FormData(form);
  const payload = Object.fromEntries(data.entries());
  payload.consent = data.has('consent');
  payload.name = payload.agentName;
  payload.email = payload.agentEmail;
  payload.phone = payload.agentPhone;
  payload.interest = payload.preferredService;

  submitButton.disabled = true;
  submitButton.textContent = 'Submitting...';

  try {
    const response = await fetch('/api/leads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'We could not submit your referral. Please try again.');
    form.hidden = true;
    successState.hidden = false;
  } catch (error) {
    errorBox.textContent = error.message || 'Something went wrong. Please try again.';
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = 'Submit Referral <span>→</span>';
  }
});

sendAnother.addEventListener('click', () => {
  form.reset();
  form.hidden = false;
  successState.hidden = true;
  errorBox.textContent = '';
  form.querySelector('input').focus();
});
