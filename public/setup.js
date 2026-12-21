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
      $('setup-status').textContent = 'Brevo setup pehle hi ho chuka hai. Ye page ab band hai.';
      $('setup-form').hidden = true;
    } else if (data.brevoConfigured) {
      $('setup-status').textContent = 'Brevo key pehle se lagi hui hai.';
    } else {
      $('setup-status').textContent = 'Brevo key abhi nahi lagi hai.';
    }
  } catch {
    $('setup-status').textContent = '';
  }
}

$('btn-setup').addEventListener('click', async () => {
  const setupCode = $('setup-code').value.trim();
  const apiKey = $('setup-key').value.trim();
  if (!setupCode || !apiKey) {
    show('Setup code aur Brevo key dono daalo.', false);
    return;
  }
  const btn = $('btn-setup');
  btn.disabled = true;
  btn.textContent = 'Check ho raha hai…';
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
      show(data.message || 'Ho gaya! Brevo key lag gayi hai.', true);
      loadStatus();
    } else {
      show(data.error || 'Kuch gadbad ho gayi. Dobara try karo.', false);
    }
  } catch {
    $('setup-key').value = '';
    show('Server se connect nahi ho paya. Internet check karke dobara try karo.', false);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Key lagao';
  }
});

loadStatus();
