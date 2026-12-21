'use strict';
/* OpenTalk frontend. Saara user text textContent se render hota hai (XSS-safe). */
const $ = (id) => document.getElementById(id);
const state = {
  me: null,
  chats: [],
  currentChat: null,
  messages: [],
  socket: null,
  email: '',
  typingTimer: null,
  call: null,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
async function api(pathName, options = {}) {
  const resp = await fetch(pathName, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = {};
  try { data = await resp.json(); } catch { /* ignore */ }
  if (!resp.ok) throw new Error(data.error || 'Kuch gadbad ho gayi. Dobara try karo.');
  return data;
}
function fmtTime(ts) {
  const d = new Date(ts);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString('hi-IN', { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' });
}
function initials(name, username) {
  const s = (name || username || '?').trim();
  return s.charAt(0).toUpperCase();
}
function avatarNode(name, username, online) {
  const a = el('div', 'avatar', initials(name, username));
  if (online) a.appendChild(el('span', 'dot'));
  return a;
}
function showView(id) {
  for (const v of ['view-login', 'view-profile', 'view-main']) {
    $(v).hidden = v !== id;
  }
}

// ---------------------------------------------------------------- theme
function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('ot-theme', dark ? 'dark' : 'light');
  const t = $('set-dark');
  if (t) t.checked = dark;
}
applyTheme(localStorage.getItem('ot-theme') === 'dark');

// ---------------------------------------------------------------- login
async function sendCode() {
  const email = $('login-email').value.trim();
  $('login-error').textContent = '';
  if (!email) { $('login-error').textContent = 'Pehle email daalo.'; return; }
  $('btn-send-code').disabled = true;
  try {
    const data = await api('/api/auth/request-otp', { method: 'POST', body: { email } });
    state.email = email;
    $('login-step-email').hidden = true;
    $('login-step-code').hidden = false;
    $('code-sent-msg').textContent = data.message;
    $('login-code').focus();
  } catch (e) {
    $('login-error').textContent = e.message;
  } finally {
    $('btn-send-code').disabled = false;
  }
}
async function verifyCode() {
  $('login-error').textContent = '';
  try {
    const data = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: { email: state.email, code: $('login-code').value.trim() },
    });
    state.me = data.user;
    afterLogin();
  } catch (e) {
    $('login-error').textContent = e.message;
  }
}
$('btn-send-code').addEventListener('click', sendCode);
$('login-email').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCode(); });
$('btn-verify-code').addEventListener('click', verifyCode);
$('login-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') verifyCode(); });
$('btn-resend-code').addEventListener('click', sendCode);
$('btn-change-email').addEventListener('click', () => {
  $('login-step-code').hidden = true;
  $('login-step-email').hidden = false;
});

// ---------------------------------------------------------------- profile
$('btn-save-profile').addEventListener('click', async () => {
  $('profile-error').textContent = '';
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: {
        name: $('profile-name').value.trim(),
        username: $('profile-username').value.trim(),
        about: $('profile-about').value.trim(),
      },
    });
    state.me = data.user;
    enterApp();
  } catch (e) {
    $('profile-error').textContent = e.message;
  }
});

function afterLogin() {
  if (!state.me.profileComplete) {
    showView('view-profile');
  } else {
    enterApp();
  }
}

// ---------------------------------------------------------------- app
async function enterApp() {
  showView('view-main');
  renderYou();
  connectSocket();
  await loadChats();
}
function renderYou() {
  const me = state.me;
  $('you-avatar').textContent = initials(me.name, me.username);
  $('tab-avatar').textContent = initials(me.name, me.username);
  $('you-name').textContent = me.name || '';
  $('you-username').textContent = me.username ? `@${me.username}` : '';
  $('you-about').textContent = me.about || '';
  $('you-edit-name').value = me.name || '';
  $('you-edit-about').value = me.about || '';
  $('set-last-seen').checked = !!me.showLastSeen;
  $('set-read-receipts').checked = !!me.readReceipts;
}

async function loadChats() {
  try {
    const data = await api('/api/chats');
    state.chats = data.chats;
    renderChatList();
    renderGroupList();
  } catch (e) {
    console.error(e);
  }
}
function chatRow(chat) {
  const row = el('button', 'chat-row' + (state.currentChat && state.currentChat.id === chat.id ? ' active' : ''));
  const name = chat.type === 'group' ? chat.title : (chat.other ? chat.other.name : chat.title);
  const username = chat.other ? chat.other.username : null;
  row.appendChild(avatarNode(name, username, chat.other && chat.other.online));
  const main = el('div', 'chat-row-main');
  const top = el('div', 'chat-row-top');
  top.appendChild(el('span', 'chat-name', chat.title));
  if (chat.lastMessage) top.appendChild(el('span', 'chat-time', fmtTime(chat.lastMessage.createdAt)));
  main.appendChild(top);
  const sub = el('div', 'chat-sub');
  const who = chat.type === 'group'
    ? `${chat.memberCount} log`
    : (username ? `@${username}` : '');
  const last = chat.lastMessage ? chat.lastMessage.body : 'Chat shuru karo';
  sub.textContent = who ? `${who} · ${last}` : last;
  main.appendChild(sub);
  row.appendChild(main);
  if (chat.unread > 0) row.appendChild(el('span', 'unread-badge', String(chat.unread)));
  row.addEventListener('click', () => openChat(chat.id));
  return row;
}
function renderChatList() {
  const list = $('chat-list');
  list.textContent = '';
  for (const chat of state.chats) list.appendChild(chatRow(chat));
  $('chats-empty').hidden = state.chats.length > 0;
}
function renderGroupList() {
  const groups = state.chats.filter(c => c.type === 'group');
  const list = $('group-list');
  list.textContent = '';
  for (const chat of groups) list.appendChild(chatRow(chat));
  $('groups-empty').hidden = groups.length > 0;
}

// tabs
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    const name = tab.dataset.tab;
    for (const pane of ['chats', 'updates', 'communities', 'calls', 'you']) {
      $(`pane-${pane}`).hidden = pane !== name;
    }
    $('btn-new-chat').hidden = name !== 'chats';
    if (name === 'updates') loadStatuses();
    if (name === 'communities') renderGroupList();
    if (name === 'calls') loadCallHistory();
  });
});

// menu
$('btn-menu').addEventListener('click', () => { $('menu-dropdown').hidden = !$('menu-dropdown').hidden; });
document.addEventListener('click', (e) => {
  if (!e.target.closest('.header-actions')) {
    $('menu-dropdown').hidden = true;
    $('chat-dropdown').hidden = true;
  }
});
$('menu-dark').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark');
  $('menu-dropdown').hidden = true;
});
$('menu-privacy').addEventListener('click', () => { location.href = '/privacy'; });
$('menu-terms').addEventListener('click', () => { location.href = '/terms'; });
async function logout() {
  if (state.call) endCallLocal('Call kat gayi.');
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  if (state.socket) state.socket.disconnect();
  state.me = null; state.chats = []; state.currentChat = null;
  showView('view-login');
}
$('menu-logout').addEventListener('click', logout);
$('btn-logout').addEventListener('click', logout);

// search
let searchTimer = null;
$('search-input').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('search-input').value.trim().toLowerCase();
  searchTimer = setTimeout(async () => {
    const box = $('search-results');
    box.textContent = '';
    if (!q) { box.hidden = true; renderChatList(); return; }
    const matched = state.chats.filter(c =>
      c.title.toLowerCase().includes(q) ||
      (c.other && c.other.username && c.other.username.includes(q.replace(/^@/, ''))));
    for (const chat of matched) box.appendChild(chatRow(chat));
    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(q.replace(/^@/, ''))}`);
      for (const u of data.users) {
        if (state.chats.some(c => c.other && c.other.id === u.id)) continue;
        box.appendChild(userRow(u, () => startDm(u.username)));
      }
    } catch { /* search fail chup rahe */ }
    box.hidden = box.childNodes.length === 0;
  }, 300);
});
function userRow(u, onClick) {
  const row = el('button', 'user-row');
  row.appendChild(avatarNode(u.name, u.username, u.online));
  const main = el('div', 'chat-row-main');
  main.appendChild(el('div', 'chat-name', u.name || `@${u.username}`));
  main.appendChild(el('div', 'chat-sub', `@${u.username}${u.online ? ' · online' : ''}`));
  row.appendChild(main);
  row.addEventListener('click', onClick);
  return row;
}

// ---------------------------------------------------------------- sheet
function openSheet(kind) {
  $('sheet-backdrop').hidden = false;
  $('sheet-error').textContent = '';
  $('sheet-new-chat').hidden = kind !== 'chat';
  $('sheet-new-group').hidden = kind !== 'group';
  $('sheet-title').textContent = kind === 'group' ? 'Naya group' : 'Nayi chat';
}
function closeSheet() { $('sheet-backdrop').hidden = true; }
$('btn-new-chat').addEventListener('click', () => openSheet('chat'));
$('btn-new-group').addEventListener('click', () => openSheet('group'));
$('btn-close-sheet').addEventListener('click', closeSheet);
$('sheet-backdrop').addEventListener('click', (e) => { if (e.target === $('sheet-backdrop')) closeSheet(); });

let sheetSearchTimer = null;
$('sheet-username').addEventListener('input', () => {
  clearTimeout(sheetSearchTimer);
  const q = $('sheet-username').value.trim().replace(/^@/, '');
  sheetSearchTimer = setTimeout(async () => {
    const box = $('sheet-search-results');
    box.textContent = '';
    if (!q) return;
    try {
      const data = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
      for (const u of data.users) box.appendChild(userRow(u, () => startDm(u.username)));
    } catch { /* ignore */ }
  }, 300);
});
async function startDm(username) {
  $('sheet-error').textContent = '';
  try {
    const data = await api('/api/chats/dm', { method: 'POST', body: { username } });
    closeSheet();
    await loadChats();
    openChat(data.chat.id);
  } catch (e) {
    $('sheet-error').textContent = e.message;
  }
}
$('btn-start-chat').addEventListener('click', () => startDm($('sheet-username').value.trim()));
$('btn-create-group').addEventListener('click', async () => {
  $('sheet-error').textContent = '';
  const usernames = $('sheet-group-members').value.split(',').map(s => s.trim()).filter(Boolean);
  try {
    const data = await api('/api/chats/group', {
      method: 'POST',
      body: { name: $('sheet-group-name').value.trim(), usernames },
    });
    closeSheet();
    await loadChats();
    openChat(data.chat.id);
  } catch (e) {
    $('sheet-error').textContent = e.message;
  }
});

// ---------------------------------------------------------------- chat view
async function openChat(chatId) {
  try {
    const data = await api(`/api/chats/${chatId}/messages`);
    state.currentChat = data.chat;
    state.messages = data.messages;
    $('chat-view').hidden = false;
    $('chat-placeholder').style.display = 'none';
    $('chat-title').textContent = data.chat.title;
    updateChatSubtitle(data.chat);
    $('chat-avatar').textContent = initials(
      data.chat.other ? data.chat.other.name : data.chat.title,
      data.chat.other ? data.chat.other.username : null
    );
    const canCall = data.chat.type === 'dm' && !!data.chat.other;
    $('btn-voice-call').hidden = !canCall;
    $('btn-video-call').hidden = !canCall;
    renderMessages();
    markRead();
    renderChatList();
    $('composer-input').focus();
  } catch (e) {
    alert(e.message);
  }
}
function updateChatSubtitle(chat) {
  if (chat.type === 'group') {
    $('chat-subtitle').textContent = `${chat.memberCount} log`;
  } else if (chat.other) {
    $('chat-subtitle').textContent = chat.other.online
      ? `@${chat.other.username} · online`
      : `@${chat.other.username}`;
  }
}
$('btn-back').addEventListener('click', () => {
  $('chat-view').hidden = true;
  $('chat-placeholder').style.display = '';
  state.currentChat = null;
  loadChats();
});
function tickText(status) {
  if (status === 'read') return '✓✓';
  if (status === 'delivered') return '✓✓';
  return '✓';
}
function renderMessages() {
  const box = $('messages');
  box.textContent = '';
  for (const m of state.messages) box.appendChild(messageNode(m));
  box.scrollTop = box.scrollHeight;
}
function messageNode(m) {
  const mine = m.senderId === state.me.id;
  const node = el('div', `msg ${mine ? 'me' : 'them'}`);
  if (!mine && state.currentChat && state.currentChat.type === 'group') {
    node.appendChild(el('div', 'sender', m.senderName ? `${m.senderName} · @${m.senderUsername}` : 'Deleted user'));
  }
  node.appendChild(el('div', '', m.body));
  const meta = el('div', 'meta');
  meta.appendChild(document.createTextNode(fmtTime(m.createdAt) + ' '));
  if (mine) {
    const tick = el('span', `tick${m.status === 'read' ? ' read' : ''}`, tickText(m.status));
    meta.appendChild(tick);
  }
  node.appendChild(meta);
  node.dataset.messageId = m.id;
  return node;
}
function markRead() {
  if (!state.currentChat || !state.messages.length) return;
  const lastId = state.messages[state.messages.length - 1].id;
  if (state.socket) state.socket.emit('chat:read', { chatId: state.currentChat.id, messageId: lastId });
  const chat = state.chats.find(c => c.id === state.currentChat.id);
  if (chat) { chat.unread = 0; renderChatList(); }
}
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('composer-input');
  const body = input.value.trim();
  if (!body || !state.currentChat) return;
  input.value = '';
  stopTyping();
  const chatId = state.currentChat.id;
  if (state.socket && state.socket.connected) {
    state.socket.emit('message:send', { chatId, body }, (ack) => {
      if (ack && !ack.ok) alert(ack.error || 'Message nahi gaya.');
    });
  } else {
    try {
      await api(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body } });
    } catch (err) {
      alert(err.message);
    }
  }
});
$('composer-input').addEventListener('input', () => {
  if (!state.socket || !state.currentChat) return;
  state.socket.emit('typing', { chatId: state.currentChat.id, isTyping: true });
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(stopTyping, 2000);
});
function stopTyping() {
  if (state.socket && state.currentChat) {
    state.socket.emit('typing', { chatId: state.currentChat.id, isTyping: false });
  }
}
$('btn-chat-menu').addEventListener('click', () => {
  $('chat-dropdown').hidden = !$('chat-dropdown').hidden;
});
$('chat-block').addEventListener('click', async () => {
  $('chat-dropdown').hidden = true;
  if (!state.currentChat || !state.currentChat.other) { alert('Block sirf 1-1 chat me hota hai.'); return; }
  if (!confirm(`@${state.currentChat.other.username} ko block kar dein?`)) return;
  try {
    const data = await api(`/api/users/${state.currentChat.other.username}/block`, { method: 'POST' });
    alert(data.message);
    $('btn-back').click();
  } catch (e) { alert(e.message); }
});
$('chat-report').addEventListener('click', async () => {
  $('chat-dropdown').hidden = true;
  if (!state.currentChat || !state.currentChat.other) { alert('Report sirf 1-1 chat me hota hai.'); return; }
  const reason = prompt('Report ki wajah likho:');
  if (!reason) return;
  try {
    const data = await api(`/api/users/${state.currentChat.other.username}/report`, {
      method: 'POST', body: { reason },
    });
    alert(data.message);
  } catch (e) { alert(e.message); }
});

// ---------------------------------------------------------------- status
async function loadStatuses() {
  try {
    const data = await api('/api/status');
    const list = $('status-list');
    list.textContent = '';
    for (const s of data.statuses) {
      const row = el('div', 'status-row');
      row.appendChild(avatarNode(s.name, s.username, false));
      const main = el('div', 'chat-row-main');
      main.appendChild(el('div', 'chat-name', s.mine ? 'Mera status' : `${s.name} · @${s.username}`));
      main.appendChild(el('div', '', s.body));
      main.appendChild(el('div', 'chat-sub', fmtTime(s.createdAt)));
      row.appendChild(main);
      list.appendChild(row);
    }
    $('status-empty').hidden = data.statuses.length > 0;
  } catch (e) { console.error(e); }
}
$('btn-post-status').addEventListener('click', async () => {
  const body = $('status-input').value.trim();
  if (!body) return;
  try {
    await api('/api/status', { method: 'POST', body: { body } });
    $('status-input').value = '';
    loadStatuses();
  } catch (e) { alert(e.message); }
});

// ---------------------------------------------------------------- you / settings
$('btn-save-you').addEventListener('click', async () => {
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: { name: $('you-edit-name').value.trim(), about: $('you-edit-about').value.trim() },
    });
    state.me = data.user;
    renderYou();
    $('you-msg').textContent = 'Save ho gaya.';
  } catch (e) { $('you-msg').textContent = e.message; }
});
async function savePrivacy() {
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: { showLastSeen: $('set-last-seen').checked, readReceipts: $('set-read-receipts').checked },
    });
    state.me = data.user;
    $('you-msg').textContent = 'Privacy setting save ho gayi.';
  } catch (e) { $('you-msg').textContent = e.message; }
}
$('set-last-seen').addEventListener('change', savePrivacy);
$('set-read-receipts').addEventListener('change', savePrivacy);
$('set-dark').addEventListener('change', () => applyTheme($('set-dark').checked));
$('btn-delete-account').addEventListener('click', async () => {
  if (!confirm('Pakka? Tumhara account, profile aur bheje hue message hamesha ke liye delete ho jayenge.')) return;
  try {
    await api('/api/me', { method: 'DELETE' });
    if (state.socket) state.socket.disconnect();
    state.me = null;
    showView('view-login');
    alert('Account delete ho gaya.');
  } catch (e) { alert(e.message); }
});

// ---------------------------------------------------------------- socket
function connectSocket() {
  if (state.socket) state.socket.disconnect();
  const socket = io();
  state.socket = socket;
  socket.on('message:new', ({ message }) => {
    if (state.currentChat && message.chatId === state.currentChat.id) {
      if (!state.messages.some(m => m.id === message.id)) {
        state.messages.push(message);
        $('messages').appendChild(messageNode(message));
        $('messages').scrollTop = $('messages').scrollHeight;
      }
      if (message.senderId !== state.me.id) markRead();
    }
    loadChats();
  });
  socket.on('chat:new', () => loadChats());
  socket.on('call:invite', onIncomingCall);
  socket.on('call:answer', async ({ sdp }) => {
    const call = state.call;
    if (!call || !call.pc || call.direction !== 'outgoing') return;
    try {
      await call.pc.setRemoteDescription(sdp);
      await flushIce(call);
      callStatusText('Jud raha hai…');
    } catch {
      failCall(call, 'Call connect nahi ho payi. Dobara try karo.');
    }
  });
  socket.on('call:ice', ({ candidate }) => {
    if (state.call) addIce(state.call, candidate);
  });
  socket.on('call:reject', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Dost ne call kaat di.');
  });
  socket.on('call:busy', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Dost abhi dusri call par hai.');
  });
  socket.on('call:unavailable', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Dost abhi online nahi hai. Baad me try karo.');
  });
  socket.on('call:end', ({ reason }) => {
    if (!state.call) return;
    const wasConnected = !!state.call.connectedAt;
    cleanupCall(state.call);
    if (!wasConnected) {
      alert(reason === 'disconnect' ? 'Dost ka connection toot gaya.' : 'Call khatam ho gayi.');
    }
  });
  socket.on('disconnect', () => {
    if (state.call) {
      cleanupCall(state.call);
      alert('Internet connection toot gaya, call kat gayi.');
    }
  });
  socket.on('typing', ({ chatId, username, isTyping }) => {
    if (!state.currentChat || chatId !== state.currentChat.id) return;
    const line = $('typing-line');
    line.hidden = !isTyping;
    if (isTyping) line.textContent = `@${username} likh raha hai…`;
  });
  socket.on('presence', ({ userId, online }) => {
    for (const chat of state.chats) {
      if (chat.other && chat.other.id === userId) chat.other.online = online;
    }
    renderChatList();
    if (state.currentChat && state.currentChat.other && state.currentChat.other.id === userId) {
      state.currentChat.other.online = online;
      updateChatSubtitle(state.currentChat);
    }
  });
  socket.on('message:read', ({ chatId, upToMessageId }) => {
    if (!state.currentChat || chatId !== state.currentChat.id) return;
    let changed = false;
    for (const m of state.messages) {
      if (m.senderId === state.me.id && m.id <= upToMessageId && m.status !== 'read') {
        m.status = 'read';
        changed = true;
      }
    }
    if (changed) renderMessages();
  });
}

// ---------------------------------------------------------------- calling
// Asli 1-1 voice/video call: WebRTC + Socket.IO signaling + free STUN.
// Koi paid TURN server nahi hai, isliye kuch network (sakht NAT) par call
// connect nahi hogi — tab imaandaar error dikhega, fake "connected" kabhi nahi.
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

function callStatusText(text) { $('call-status').textContent = text; }
function callNote(text) {
  const n = $('call-note');
  n.hidden = !text;
  n.textContent = text || '';
}
function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? `${h}:` : ''}${mm}:${String(r).padStart(2, '0')}`;
}

function showCallScreen(call, statusText) {
  $('call-screen').hidden = false;
  $('call-screen').classList.remove('has-remote-video');
  $('remote-video').hidden = true;
  $('call-avatar').textContent = initials(call.other.name, call.other.username);
  $('call-name').textContent = call.other.name || `@${call.other.username}`;
  $('call-username').textContent = call.other.username ? `@${call.other.username}` : '';
  callStatusText(statusText);
  callNote('');
  const incoming = call.direction === 'incoming' && call.phase === 'ringing';
  $('ctl-accept-wrap').hidden = !incoming;
  $('label-end').textContent = incoming ? 'Kaato' : 'Kaato';
  const inCall = !incoming;
  $('ctl-mute-wrap').hidden = !inCall;
  $('ctl-speaker-wrap').hidden = !inCall;
  $('ctl-camera-wrap').hidden = !(inCall && call.kind === 'video');
  $('ctl-switch-wrap').hidden = !(inCall && call.kind === 'video');
  $('btn-call-mute').classList.remove('off');
  $('btn-call-mute').textContent = '🎙️';
  $('label-mute').textContent = 'Mute';
  $('btn-call-camera').classList.remove('off');
  $('label-camera').textContent = 'Camera';
}

function startRingtone() {
  stopRingtone();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const beep = () => {
      if (!state.call || state.call.phase !== 'ringing') return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.7);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.75);
    };
    beep();
    const timer = setInterval(beep, 1800);
    if (state.call) state.call.ringtone = { ctx, timer };
  } catch { /* ringtone na baje to bhi call screen dikhegi */ }
  if (navigator.vibrate) navigator.vibrate([400, 200, 400]);
}
function stopRingtone() {
  if (state.call && state.call.ringtone) {
    clearInterval(state.call.ringtone.timer);
    state.call.ringtone.ctx.close().catch(() => {});
    state.call.ringtone = null;
  }
  if (navigator.vibrate) navigator.vibrate(0);
}

async function getCallMedia(kind, facingMode) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Is browser me camera/mic nahi chal sakta. Chrome me kholo aur HTTPS link use karo.');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: kind === 'video'
        ? { facingMode: facingMode || 'user', width: { ideal: 1280 }, height: { ideal: 720 } }
        : false,
    });
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
      throw new Error(kind === 'video'
        ? 'Camera aur mic ki permission nahi mili. Browser setting me permission do, phir dobara try karo.'
        : 'Mic ki permission nahi mili. Browser setting me permission do, phir dobara try karo.');
    }
    if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) {
      throw new Error(kind === 'video' ? 'Camera nahi mila.' : 'Mic nahi mila.');
    }
    throw new Error('Camera/mic shuru nahi ho paya. Dobara try karo.');
  }
}

function makePeer(call) {
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  call.pc = pc;
  call.remoteStream = new MediaStream();
  $('remote-video').srcObject = call.remoteStream;
  pc.ontrack = (event) => {
    for (const track of event.streams[0] ? event.streams[0].getTracks() : [event.track]) {
      if (!call.remoteStream.getTracks().includes(track)) call.remoteStream.addTrack(track);
    }
    if (call.kind === 'video' && event.track.kind === 'video') {
      $('remote-video').hidden = false;
      $('call-screen').classList.add('has-remote-video');
    }
    $('remote-video').play().catch(() => {});
  };
  pc.onicecandidate = (event) => {
    if (event.candidate && state.socket && state.call === call) {
      state.socket.emit('call:ice', {
        toUserId: call.other.id,
        candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate,
      });
    }
  };
  const onState = () => {
    if (state.call !== call) return;
    const s = pc.connectionState || pc.iceConnectionState;
    if (s === 'connected' || s === 'completed') {
      if (!call.connectedAt) {
        call.connectedAt = Date.now();
        call.phase = 'active';
        stopRingtone();
        showCallScreen(call, '00:00');
        if (call.kind === 'video') $('local-video').hidden = false;
        call.timer = setInterval(() => {
          if (state.call === call && call.connectedAt) {
            callStatusText(fmtDuration((Date.now() - call.connectedAt) / 1000));
          }
        }, 500);
      }
    } else if (s === 'failed') {
      failCall(call, 'Call connect nahi ho payi. Dono ke network ki wajah se seedha connection nahi bana — Wi-Fi badal kar ya mobile data par dobara try karo.');
    } else if (s === 'disconnected') {
      callNote('Connection kamzor hai, dobara judne ki koshish ho rahi hai…');
      clearTimeout(call.disconnectTimer);
      call.disconnectTimer = setTimeout(() => {
        if (state.call === call && pc.connectionState !== 'connected') {
          failCall(call, 'Call kat gayi — network connection toot gaya. Dobara try karo.');
        }
      }, 12000);
    } else if (s === 'closed') {
      // cleanupCall sambhal lega
    }
  };
  pc.onconnectionstatechange = onState;
  pc.oniceconnectionstatechange = onState;
  return pc;
}

async function addIce(call, candidate) {
  if (!call.pc) return;
  if (!call.pc.remoteDescription) {
    call.pendingIce.push(candidate);
    return;
  }
  try { await call.pc.addIceCandidate(candidate); } catch { /* purana candidate ignore */ }
}
async function flushIce(call) {
  const queued = call.pendingIce.splice(0);
  for (const c of queued) {
    try { await call.pc.addIceCandidate(c); } catch { /* ignore */ }
  }
}

function cleanupCall(call) {
  stopRingtone();
  if (!call) return;
  clearInterval(call.timer);
  clearTimeout(call.ringTimeout);
  clearTimeout(call.disconnectTimer);
  if (call.localStream) for (const t of call.localStream.getTracks()) t.stop();
  if (call.pc) { try { call.pc.close(); } catch { /* ignore */ } }
  $('local-video').srcObject = null;
  $('local-video').hidden = true;
  $('remote-video').srcObject = null;
  $('remote-video').hidden = true;
  $('call-screen').classList.remove('has-remote-video');
  $('call-screen').hidden = true;
  if (state.call === call) state.call = null;
  loadCallHistory();
}
function endCallLocal(message) {
  const call = state.call;
  if (!call) return;
  if (state.socket) {
    const event = call.direction === 'incoming' && call.phase === 'ringing' ? 'call:reject' : 'call:end';
    state.socket.emit(event, { toUserId: call.other.id });
  }
  cleanupCall(call);
  if (message) alert(message);
}
function failCall(call, message) {
  if (state.call !== call) return;
  if (state.socket) state.socket.emit('call:end', { toUserId: call.other.id });
  cleanupCall(call);
  alert(message);
}

async function startCall(other, kind) {
  if (!other || !other.id) { alert('Call sirf 1-1 chat me hoti hai.'); return; }
  if (state.call) { alert('Tum pehle se ek call par ho.'); return; }
  if (!state.socket || !state.socket.connected) { alert('Internet connection nahi hai. Thodi der baad try karo.'); return; }
  const call = {
    other, kind, direction: 'outgoing', phase: 'ringing',
    pc: null, localStream: null, pendingIce: [], facingMode: 'user',
    connectedAt: null, timer: null, ringtone: null,
  };
  state.call = call;
  showCallScreen(call, kind === 'video' ? 'Video call lag rahi hai…' : 'Call lag rahi hai…');
  try {
    call.localStream = await getCallMedia(kind, call.facingMode);
    if (state.call !== call) { for (const t of call.localStream.getTracks()) t.stop(); return; }
    if (kind === 'video') {
      $('local-video').srcObject = call.localStream;
      $('local-video').hidden = false;
    }
    const pc = makePeer(call);
    for (const track of call.localStream.getTracks()) pc.addTrack(track, call.localStream);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    call.ringTimeout = setTimeout(() => {
      if (state.call === call && !call.connectedAt) {
        endCallLocal('Dost ne call nahi uthayi.');
      }
    }, 45000);
    state.socket.emit('call:invite', { toUserId: other.id, kind, sdp: pc.localDescription }, (ack) => {
      if (state.call !== call) return;
      if (!ack || !ack.ok) {
        cleanupCall(call);
        alert((ack && ack.error) || 'Call nahi lagi. Dobara try karo.');
      } else {
        call.callId = ack.callId;
        callStatusText('Ghanti ja rahi hai…');
      }
    });
  } catch (e) {
    cleanupCall(call);
    alert(e.message || 'Call shuru nahi ho payi.');
  }
}

async function acceptCall() {
  const call = state.call;
  if (!call || call.direction !== 'incoming' || call.phase !== 'ringing') return;
  call.phase = 'connecting';
  stopRingtone();
  showCallScreen(call, 'Jud raha hai…');
  try {
    call.localStream = await getCallMedia(call.kind, call.facingMode);
    if (state.call !== call) { for (const t of call.localStream.getTracks()) t.stop(); return; }
    if (call.kind === 'video') {
      $('local-video').srcObject = call.localStream;
      $('local-video').hidden = false;
    }
    const pc = makePeer(call);
    for (const track of call.localStream.getTracks()) pc.addTrack(track, call.localStream);
    await pc.setRemoteDescription(call.remoteSdp);
    await flushIce(call);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    state.socket.emit('call:answer', { toUserId: call.other.id, sdp: pc.localDescription }, (ack) => {
      if (state.call === call && ack && !ack.ok) {
        cleanupCall(call);
        alert('Call khatam ho gayi.');
      }
    });
  } catch (e) {
    if (state.socket) state.socket.emit('call:reject', { toUserId: call.other.id });
    cleanupCall(call);
    alert(e.message || 'Call uth nahi payi.');
  }
}

function onIncomingCall({ callId, kind, sdp, from }) {
  if (!from || !from.id) return;
  if (state.call) {
    if (state.socket) state.socket.emit('call:busy', { toUserId: from.id });
    return;
  }
  const call = {
    callId, other: from, kind: kind === 'video' ? 'video' : 'audio',
    direction: 'incoming', phase: 'ringing', remoteSdp: sdp,
    pc: null, localStream: null, pendingIce: [], facingMode: 'user',
    connectedAt: null, timer: null, ringtone: null,
  };
  state.call = call;
  showCallScreen(call, kind === 'video' ? 'Video call aa rahi hai…' : 'Voice call aa rahi hai…');
  startRingtone();
  call.ringTimeout = setTimeout(() => {
    if (state.call === call && call.phase === 'ringing') cleanupCall(call);
  }, 45000);
}

$('btn-voice-call').addEventListener('click', () => {
  if (state.currentChat) startCall(state.currentChat.other, 'audio');
});
$('btn-video-call').addEventListener('click', () => {
  if (state.currentChat) startCall(state.currentChat.other, 'video');
});
$('btn-call-accept').addEventListener('click', acceptCall);
$('btn-call-end').addEventListener('click', () => endCallLocal(''));
$('btn-call-mute').addEventListener('click', () => {
  const call = state.call;
  if (!call || !call.localStream) return;
  const track = call.localStream.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('btn-call-mute').classList.toggle('off', !track.enabled);
  $('btn-call-mute').textContent = track.enabled ? '🎙️' : '🔇';
  $('label-mute').textContent = track.enabled ? 'Mute' : 'Unmute';
});
$('btn-call-camera').addEventListener('click', () => {
  const call = state.call;
  if (!call || !call.localStream) return;
  const track = call.localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('btn-call-camera').classList.toggle('off', !track.enabled);
  $('label-camera').textContent = track.enabled ? 'Camera' : 'Camera on';
  $('local-video').hidden = !track.enabled;
});
$('btn-call-switch').addEventListener('click', async () => {
  const call = state.call;
  if (!call || !call.pc || call.kind !== 'video') return;
  const nextFacing = call.facingMode === 'user' ? 'environment' : 'user';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { exact: nextFacing } }, audio: false,
    });
    const newTrack = stream.getVideoTracks()[0];
    const sender = call.pc.getSenders().find(s => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(newTrack);
    const oldTrack = call.localStream.getVideoTracks()[0];
    if (oldTrack) { call.localStream.removeTrack(oldTrack); oldTrack.stop(); }
    call.localStream.addTrack(newTrack);
    $('local-video').srcObject = call.localStream;
    $('local-video').hidden = false;
    call.facingMode = nextFacing;
  } catch {
    callNote('Dusra camera nahi mila. Yehi camera chal raha hai.');
  }
});
$('btn-call-speaker').addEventListener('click', async () => {
  const video = $('remote-video');
  if (video.setSinkId) {
    try {
      await video.setSinkId('');
      callNote('Awaaz speaker par hai. Volume phone ke button se badhao.');
      return;
    } catch { /* neeche wala note dikhega */ }
  }
  callNote('Is browser me speaker alag se nahi badalta — awaaz phone ke speaker/earpiece se aayegi, volume button se badhao.');
});
window.addEventListener('beforeunload', () => {
  if (state.call && state.socket) {
    state.socket.emit('call:end', { toUserId: state.call.other.id });
  }
});

// ---------------------------------------------------------------- call history
async function loadCallHistory() {
  const list = $('call-list');
  if (!list) return;
  try {
    const data = await api('/api/calls');
    list.textContent = '';
    for (const c of data.calls) list.appendChild(callRow(c));
    $('calls-empty').hidden = data.calls.length > 0;
  } catch (e) { console.error(e); }
}
function callRow(c) {
  const row = el('div', 'call-row');
  const other = c.other || { name: 'Deleted user', username: null };
  row.appendChild(avatarNode(other.name, other.username, other.online));
  const main = el('div', 'chat-row-main');
  main.appendChild(el('div', 'chat-name', other.name || `@${other.username}`));
  const arrow = c.direction === 'outgoing' ? '↗' : '↙';
  const kindText = c.kind === 'video' ? '🎥 Video' : '📞 Voice';
  let statusText = '';
  if (c.status === 'missed') statusText = c.direction === 'incoming' ? 'Missed call' : 'Jawab nahi mila';
  else if (c.status === 'rejected') statusText = c.direction === 'incoming' ? 'Kaati gayi' : 'Dost ne kaat di';
  else statusText = fmtDuration(c.durationSeconds || 0);
  const sub = el('div', 'chat-sub');
  const statusSpan = el('span', c.status === 'missed' && c.direction === 'incoming' ? 'missed' : '', statusText);
  sub.append(
    document.createTextNode(`${arrow} ${kindText} · `),
    statusSpan,
    document.createTextNode(` · ${fmtTime(c.startedAt)}${other.username ? ` · @${other.username}` : ''}`)
  );
  main.appendChild(sub);
  row.appendChild(main);
  if (c.other) {
    const btns = el('div', 'call-back-btns');
    const voice = el('button', 'icon-btn', '📞');
    voice.setAttribute('aria-label', 'Voice call karo');
    voice.addEventListener('click', () => startCall(c.other, 'audio'));
    const video = el('button', 'icon-btn', '🎥');
    video.setAttribute('aria-label', 'Video call karo');
    video.addEventListener('click', () => startCall(c.other, 'video'));
    btns.append(voice, video);
    row.appendChild(btns);
  }
  return row;
}


// ---------------------------------------------------------------- boot
(async () => {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    afterLogin();
  } catch {
    showView('view-login');
  }
})();
