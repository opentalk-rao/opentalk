'use strict';
const $ = (id) => document.getElementById(id);
const msg = $('setup-msg');

function show(text, ok) {
  msg.textContent = text;
  msg.className = ok ? 'success' : 'error';
}

async function loadStatus() {
  try {
    const resp = await fetch('/api/admin/setup-status');
    const data = await resp.json();
    if (data.brevoSetupDone) {
      $('setup-status').textContent = 'Brevo setup is already done. This page is now closed.';
      $('setup-form').hidden = true;
    } else if (data.brevoConfigured) {
      $('setup-status').textContent = 'A Brevo key is already added.';
    } else {
      $('setup-status').textContent = 'No Brevo key added yet.';
    }
  } catch {
    $('setup-status').textContent = '';
  }
}

$('btn-setup').addEventListener('click', async () => {
  const setupCode = $('setup-code').value.trim();
  const apiKey = $('setup-key').value.trim();
  if (!setupCode || !apiKey) {
    show('Enter both the setup code and the Brevo key.', false);
    return;
  }
  const btn = $('btn-setup');
  btn.disabled = true;
  btn.textContent = 'Checking…';
  show('', false);
  try {
    const resp = await fetch('/api/admin/setup-brevo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupCode, apiKey }),
    });
    const data = await resp.json().catch(() => ({}));
    $('setup-key').value = '';
    if (resp.ok && data.ok) {
      $('setup-code').value = '';
      $('setup-form').hidden = true;
      show(data.message || 'Done! The Brevo key is added.', true);
      loadStatus();
    } else {
      show(data.error || 'Something went wrong. Please try again.', false);
    }
  } catch {
    $('setup-key').value = '';
    show('Could not connect to the server. Check your internet and try again.', false);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Add key';
  }
});

loadStatus();
