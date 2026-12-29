const $ = (s) => document.querySelector(s);
let setup = false;

async function api(url, body) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}

async function init() {
  const s = await api('/api/auth/status');
  if (s.user) return location.replace('/');
  if (s.setupNeeded) {
    if (!s.setupAllowed) {
      $('#intro').textContent = 'Not set up yet. The first user must be created on the server PC, at http://localhost:4870.';
      $('#submit').disabled = true;
      return;
    }
    setup = true;
    $('#intro').textContent = 'Welcome. Create the administrator account. Administrators can add the other users later.';
    $('#password-label').textContent = 'Password (at least 8 characters)';
    $('#password').autocomplete = 'new-password';
    $('#confirm-field').hidden = false;
    $('#confirm').required = true;
    $('#submit').textContent = 'Create account';
  } else {
    $('#intro').textContent = 'Sign in to issue test certificates.';
  }
}

$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#error').textContent = '';
  const name = $('#name').value.trim();
  const password = $('#password').value;
  if (setup && password !== $('#confirm').value) return ($('#error').textContent = 'The passwords do not match.');
  $('#submit').disabled = true;
  try {
    await api(setup ? '/api/auth/setup' : '/api/auth/login', { name, password });
    location.replace('/');
  } catch (err) {
    $('#error').textContent = err.message;
    $('#submit').disabled = false;
    $('#password').select();
  }
});

init().catch((err) => ($('#error').textContent = err.message));
