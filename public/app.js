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
  scanStream: null,
  scanTimer: null,
  statuses: [],
  statusViewer: null,
  pendingStatusMedia: null,
};


// Clean inline SVG icons (koi emoji UI icon nahi). Sirf ye static paths
// innerHTML se lagte hain; user text hamesha textContent se render hota hai.
const ICON_PATHS = {
  chat: '<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>',
  status: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
  menu: '<circle cx="12" cy="5" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.6" fill="currentColor" stroke="none"/>',
  'new-chat': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M12 7v6M9 10h6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  video: '<path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/>',
  'video-off': '<path d="m16 16 6 4V8l-6 4"/><path d="M2 8a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/><path d="m2 2 20 20"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>',
  'mic-off': '<path d="m2 2 20 20"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/><path d="M12 19v3"/>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2Z"/><circle cx="12" cy="13" r="4"/>',
  'switch-camera': '<path d="M17 2.5 21 6.5l-4 4"/><path d="M3 12.5v-1a5 5 0 0 1 5-5h13"/><path d="m7 21.5-4-4 4-4"/><path d="M21 11.5v1a5 5 0 0 1-5 5H3"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3"/><path d="M1.5 14h5M9.5 8h5M17.5 16h5"/>',
  block: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1Z"/><path d="M4 22v-7"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM21 14v.01M14 21v.01M18 18h3v3h-3z"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
  speaker: '<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  shield: '<path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10Z"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M9 13h6M9 17h6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  checks: '<path d="m18 6-8.5 8.5L5 10"/><path d="m22 6-8.5 8.5"/>',
  'arrow-out': '<path d="M7 17 17 7M8 7h9v9"/>',
  'arrow-in': '<path d="m17 7-10 10M17 16V7H8"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  comment: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M9 22V12h6v10"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
};
function iconSvg(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ICON_PATHS.chat}</svg>`;
}
function iconNode(name, className = 'icon') {
  const node = el('span', className);
  node.innerHTML = iconSvg(name);
  return node;
}
function setIcon(node, name) {
  if (!node) return;
  node.textContent = '';
  node.appendChild(iconNode(name));
}
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((node) => {
    if (!node.dataset.iconDone) {
      node.innerHTML = iconSvg(node.dataset.icon);
      node.dataset.iconDone = '1';
    }
  });
}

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
function fillAvatar(node, name, username, avatar, online) {
  node.textContent = '';
  if (avatar) {
    const img = document.createElement('img');
    img.src = avatar;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      node.textContent = initials(name, username);
      if (online) node.appendChild(el('span', 'dot'));
    }, { once: true });
    node.appendChild(img);
  } else {
    node.textContent = initials(name, username);
  }
  if (online) node.appendChild(el('span', 'dot'));
  return node;
}
function avatarNode(name, username, online, avatar) {
  return fillAvatar(el('div', 'avatar'), name, username, avatar, online);
}
// Blue tick: admin dwara verified account ka nishan, naam ke paas har jagah.
function verifiedBadge() {
  const node = el('span', 'verified-badge');
  node.title = 'Verified account';
  node.setAttribute('aria-label', 'Verified account');
  node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 1.8 14.5 4l3.2-.5 1 3.1 3 1.3-1.2 3 1.2 3-3 1.3-1 3.1-3.2-.5L12 20.2 9.5 17.8l-3.2.5-1-3.1-3-1.3 1.2-3-1.2-3 3-1.3 1-3.1 3.2.5Z"/><path d="m8.6 12.4 2.3 2.3 4.5-4.8" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return node;
}
function nameNode(text, verified, className = 'chat-name') {
  const node = el('span', `${className} name-with-badge`);
  node.appendChild(el('span', 'name-text', text));
  if (verified) node.appendChild(verifiedBadge());
  return node;
}
function setNameWithBadge(node, text, verified) {
  node.textContent = '';
  node.classList.add('name-with-badge');
  node.appendChild(el('span', 'name-text', text));
  if (verified) node.appendChild(verifiedBadge());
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
  if ($('btn-verify-code').disabled) return;
  $('login-error').textContent = '';
  $('btn-verify-code').disabled = true;
  try {
    const data = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: { email: state.email, code: $('login-code').value.trim() },
    });
    state.me = data.user;
    afterLogin();
  } catch (e) {
    $('login-error').textContent = e.message;
  } finally {
    $('btn-verify-code').disabled = false;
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
  if ($('btn-save-profile').disabled) return;
  $('profile-error').textContent = '';
  $('btn-save-profile').disabled = true;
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
  } finally {
    $('btn-save-profile').disabled = false;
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
  loadAnnouncements();
  loadStatuses();
  loadFeed(true);
  loadNotifications();
  loadMySocial();
  await loadChats();
  await openPendingQrUser();
}
function renderYou() {
  const me = state.me;
  fillAvatar($('you-avatar'), me.name, me.username, me.avatar, false);
  if (me.avatar) fillAvatar($('tab-avatar'), me.name, me.username, me.avatar, false);
  else { $('tab-avatar').textContent = ''; $('tab-avatar').appendChild(iconNode('user')); }
  $('btn-remove-photo').hidden = !me.avatar;
  if (me.username) {
    $('you-qr').src = `/api/users/${encodeURIComponent(me.username)}/qr.png`;
    $('you-qr-username').textContent = `@${me.username}`;
  }
  setNameWithBadge($('you-name'), me.name || '', me.verified);
  $('admin-link-card').hidden = !me.isAdmin;
  $('you-username').textContent = me.username ? `@${me.username}` : '';
  $('you-about').textContent = me.about || '';
  $('you-edit-name').value = me.name || '';
  $('you-edit-about').value = me.about || '';
  $('set-last-seen').checked = !!me.showLastSeen;
  $('set-read-receipts').checked = !!me.readReceipts;
  syncNotificationToggle();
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
  row.appendChild(avatarNode(name, username, chat.other && chat.other.online, chat.other && chat.other.avatar));
  const main = el('div', 'chat-row-main');
  const top = el('div', 'chat-row-top');
  top.appendChild(nameNode(chat.title, chat.type === 'dm' && chat.other && chat.other.verified));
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
    if (name === 'updates') { loadStatuses(); loadFeed(true); }
    if (name === 'you') loadMySocial();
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
        box.appendChild(userRow(u, () => { box.hidden = true; openProfile(u.username); }));
      }
    } catch { /* search fail chup rahe */ }
    box.hidden = box.childNodes.length === 0;
  }, 300);
});
function userRow(u, onClick) {
  const row = el('button', 'user-row');
  row.appendChild(avatarNode(u.name, u.username, u.online, u.avatar));
  const main = el('div', 'chat-row-main');
  main.appendChild(nameNode(u.name || `@${u.username}`, u.verified));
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
    setNameWithBadge($('chat-title'), data.chat.title, data.chat.type === 'dm' && data.chat.other && data.chat.other.verified);
    updateChatSubtitle(data.chat);
    fillAvatar(
      $('chat-avatar'),
      data.chat.other ? data.chat.other.name : data.chat.title,
      data.chat.other ? data.chat.other.username : null,
      data.chat.other ? data.chat.other.avatar : null,
      false
    );
    renderGroupMembers(data.chat, data.members || []);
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
function renderGroupMembers(chat, members) {
  const box = $('group-members');
  box.textContent = '';
  box.hidden = chat.type !== 'group' || !members.length;
  if (box.hidden) return;
  for (const member of members) {
    const item = el('div', 'group-member');
    item.appendChild(avatarNode(member.name, member.username, member.online, member.avatar));
    item.appendChild(nameNode(member.id === state.me.id ? 'Tum' : (member.name || `@${member.username}`), member.verified, 'group-member-name'));
    item.title = member.username ? `@${member.username}` : '';
    box.appendChild(item);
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
  $('group-members').hidden = true;
  loadChats();
});
$('chat-avatar').addEventListener('click', () => {
  if (state.currentChat && state.currentChat.other) openProfile(state.currentChat.other.username);
});
$('chat-title').addEventListener('click', () => {
  if (state.currentChat && state.currentChat.other) openProfile(state.currentChat.other.username);
});
function tickNode(status) {
  const node = iconNode(status === 'sent' ? 'check' : 'checks', 'tick-icon');
  node.setAttribute('aria-label', status);
  return node;
}
function renderMessages() {
  const box = $('messages');
  box.textContent = '';
  for (const m of state.messages) box.appendChild(messageNode(m));
  box.scrollTop = box.scrollHeight;
}
function messageNode(m) {
  if (m.type === 'call') {
    const node = el('div', `msg system${m.callStatus === 'missed' || m.callStatus === 'rejected' ? ' missed' : ''}`);
    node.appendChild(iconNode(m.callKind === 'video' ? 'video' : 'phone'));
    node.appendChild(el('span', '', String(m.body || '').replace(/^[\u{1F4DE}\u{1F3A5}]\s*/u, '')));
    node.appendChild(el('span', 'meta', fmtTime(m.createdAt)));
    node.dataset.messageId = m.id;
    return node;
  }
  const mine = m.senderId === state.me.id;
  const node = el('div', `msg ${mine ? 'me' : 'them'}`);
  if (!mine && state.currentChat && state.currentChat.type === 'group') {
    const senderRow = el('div', 'sender-row');
    senderRow.appendChild(avatarNode(m.senderName, m.senderUsername, false, m.senderAvatar));
    senderRow.appendChild(nameNode(m.senderName ? `${m.senderName} · @${m.senderUsername}` : 'Deleted user', m.senderVerified, 'sender'));
    node.appendChild(senderRow);
  }
  node.appendChild(el('div', '', m.body));
  const meta = el('div', 'meta');
  meta.appendChild(document.createTextNode(fmtTime(m.createdAt) + ' '));
  if (mine) {
    const tick = el('span', `tick${m.status === 'read' ? ' read' : ''}`);
    tick.appendChild(tickNode(m.status));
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
function myStatuses() {
  return state.statuses.filter((s) => s.mine);
}
function updateMyStatusUi() {
  if (!state.me) return;
  const mine = myStatuses();
  fillAvatar($('my-status-avatar'), state.me.name, state.me.username, state.me.avatar, false);
  const wrap = $('my-status-avatar-wrap');
  wrap.classList.toggle('status-ring', mine.length > 0);
  wrap.classList.remove('seen');
  $('my-status-sub').textContent = mine.length
    ? `${mine.length} active · dekho`
    : 'Status lagao';
  const photoBtn = $('btn-avatar-photo');
  if (photoBtn) photoBtn.classList.toggle('has-status', mine.length > 0);
}
function statusGroups() {
  const groups = new Map();
  for (const s of state.statuses) {
    if (s.mine) continue;
    if (!groups.has(s.userId)) groups.set(s.userId, []);
    groups.get(s.userId).push(s);
  }
  return [...groups.values()]
    .map((items) => items.sort((a, b) => a.createdAt - b.createdAt))
    .sort((a, b) => {
      const aSeen = a.every((s) => s.seen);
      const bSeen = b.every((s) => s.seen);
      if (aSeen !== bSeen) return aSeen ? 1 : -1;
      return b[b.length - 1].createdAt - a[a.length - 1].createdAt;
    });
}
function renderStatuses() {
  updateMyStatusUi();
  const list = $('status-list');
  list.textContent = '';
  const groups = statusGroups();
  for (const items of groups) {
    const latest = items[items.length - 1];
    const allSeen = items.every((s) => s.seen);
    const item = el('button', 'ring-item');
    item.type = 'button';
    const wrap = el('span', `status-avatar-wrap status-ring${allSeen ? ' seen' : ''}`);
    wrap.appendChild(avatarNode(latest.name, latest.username, false, latest.avatar));
    item.appendChild(wrap);
    item.appendChild(el('span', 'ring-label', latest.name || `@${latest.username}`));
    item.appendChild(el('span', 'ring-sub', fmtTime(latest.createdAt)));
    item.title = `@${latest.username} ka status`;
    item.addEventListener('click', () => openStatusViewer(items));
    list.appendChild(item);
  }
  $('status-empty').hidden = groups.length > 0;
}
async function loadStatuses() {
  try {
    const data = await api('/api/status');
    state.statuses = data.statuses || [];
    renderStatuses();
  } catch (e) { console.error(e); }
}
function openStatusSheet(showText = false) {
  $('status-sheet-backdrop').hidden = false;
  $('status-sheet-error').textContent = '';
  $('status-text-compose').hidden = !showText;
  if (showText) $('status-input').focus();
}
function closeStatusSheet() { $('status-sheet-backdrop').hidden = true; }
$('my-status-row').addEventListener('click', () => {
  const mine = myStatuses();
  if (mine.length) openStatusViewer(mine);
  else openStatusSheet(false);
});
$('btn-add-status-text').addEventListener('click', () => openStatusSheet(true));
$('sheet-status-text').addEventListener('click', () => openStatusSheet(true));
$('btn-close-status-sheet').addEventListener('click', closeStatusSheet);
$('status-sheet-backdrop').addEventListener('click', (e) => {
  if (e.target === $('status-sheet-backdrop')) closeStatusSheet();
});
$('btn-post-status').addEventListener('click', async () => {
  const body = $('status-input').value.trim();
  if (!body) { $('status-sheet-error').textContent = 'Pehle status likho.'; return; }
  try {
    await api('/api/status', { method: 'POST', body: { body } });
    $('status-input').value = '';
    closeStatusSheet();
    await loadStatuses();
  } catch (e) { $('status-sheet-error').textContent = e.message; }
});
$('status-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-post-status').click();
});

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('File padh nahi payi. Dobara chuno.'));
    reader.readAsDataURL(file);
  });
}
async function fileToStatusImageDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Photo wali file chuno.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Ye photo khul nahi payi. Dusri photo chuno.'); }
  const maxSide = 1080;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  try {
    for (const quality of [0.86, 0.78, 0.68, 0.58]) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= 2 * 1024 * 1024) return readFileAsDataUrl(blob);
    }
  } finally {
    if (bitmap.close) bitmap.close();
  }
  throw new Error('Photo bahut badi hai. Chhoti photo chuno.');
}
function videoDurationSeconds(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const duration = video.duration;
      URL.revokeObjectURL(url);
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error('Video ki lambai padh nahi payi. Dusra video chuno.'));
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Ye video khul nahi paya. MP4/WebM video chuno.'));
    };
    video.src = url;
  });
}
function clearPendingStatusMedia() {
  if (state.pendingStatusMedia && state.pendingStatusMedia.previewUrl) {
    URL.revokeObjectURL(state.pendingStatusMedia.previewUrl);
  }
  state.pendingStatusMedia = null;
  $('status-media-compose').hidden = true;
  $('status-media-preview-img').hidden = true;
  $('status-media-preview-img').removeAttribute('src');
  const video = $('status-media-preview-video');
  video.pause();
  video.hidden = true;
  video.removeAttribute('src');
  $('status-caption').value = '';
  $('status-compose-note').textContent = '';
}
async function prepareStatusMedia(file, kind) {
  closeStatusSheet();
  $('status-compose-note').textContent = kind === 'video' ? 'Video check ho raha hai…' : 'Photo taiyaar ho rahi hai…';
  $('status-media-compose').hidden = false;
  try {
    if (kind === 'image') {
      const media = await fileToStatusImageDataUrl(file);
      state.pendingStatusMedia = { kind, media, previewUrl: null, durationSeconds: null };
      $('status-media-preview-img').src = media;
      $('status-media-preview-img').hidden = false;
      $('status-media-preview-video').hidden = true;
      $('status-compose-note').textContent = 'Photo 24 ghante ke status me lagegi.';
    } else {
      if (!file.type.startsWith('video/')) throw new Error('Video wali file chuno.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Video bahut bada hai. 10 MB se chhota, 30 second tak ka video chuno.');
      const durationSeconds = await videoDurationSeconds(file);
      if (durationSeconds > 30.5) throw new Error('Video 30 second se lamba hai. Chhota video chuno.');
      const media = await readFileAsDataUrl(file);
      const previewUrl = URL.createObjectURL(file);
      state.pendingStatusMedia = { kind, media, previewUrl, durationSeconds };
      const video = $('status-media-preview-video');
      video.src = previewUrl;
      video.hidden = false;
      $('status-media-preview-img').hidden = true;
      $('status-compose-note').textContent = `Video ${Math.ceil(durationSeconds)} second ka hai, 24 ghante rahega.`;
    }
    $('status-caption').focus();
  } catch (e) {
    clearPendingStatusMedia();
    alert(e.message);
  }
}
$('btn-add-status-photo').addEventListener('click', () => $('status-photo-file').click());
$('sheet-status-photo').addEventListener('click', () => $('status-photo-file').click());
$('btn-add-status-video').addEventListener('click', () => $('status-video-file').click());
$('sheet-status-video').addEventListener('click', () => $('status-video-file').click());
$('status-photo-file').addEventListener('change', () => {
  const file = $('status-photo-file').files && $('status-photo-file').files[0];
  $('status-photo-file').value = '';
  if (file) prepareStatusMedia(file, 'image');
});
$('status-video-file').addEventListener('change', () => {
  const file = $('status-video-file').files && $('status-video-file').files[0];
  $('status-video-file').value = '';
  if (file) prepareStatusMedia(file, 'video');
});
$('btn-cancel-status-media').addEventListener('click', clearPendingStatusMedia);
$('btn-post-status-media').addEventListener('click', async () => {
  const pending = state.pendingStatusMedia;
  if (!pending) return;
  $('btn-post-status-media').disabled = true;
  $('status-compose-note').textContent = 'Status lag raha hai…';
  try {
    await api('/api/status/media', {
      method: 'POST',
      body: {
        media: pending.media,
        caption: $('status-caption').value.trim(),
        durationSeconds: pending.durationSeconds,
      },
    });
    clearPendingStatusMedia();
    await loadStatuses();
  } catch (e) {
    $('status-compose-note').textContent = e.message;
  } finally {
    $('btn-post-status-media').disabled = false;
  }
});

// Status viewer: progress, tap next/prev, auto-advance, seen, reply.
function stopStatusTimer() {
  const viewer = state.statusViewer;
  if (!viewer) return;
  clearTimeout(viewer.timer);
  clearInterval(viewer.progressTimer);
  viewer.timer = null;
  viewer.progressTimer = null;
}
function closeStatusViewer() {
  stopStatusTimer();
  const video = $('status-viewer-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  $('status-viewer').hidden = true;
  state.statusViewer = null;
  renderStatuses();
}
function openStatusViewer(items) {
  if (!items || !items.length) return;
  state.statusViewer = { items: [...items], index: 0, timer: null, progressTimer: null, paused: false };
  $('status-viewer').hidden = false;
  showStatusItem(0);
}
function markStatusSeen(item) {
  if (item.mine || item.seen) return;
  item.seen = true;
  const inState = state.statuses.find((s) => s.id === item.id);
  if (inState) inState.seen = true;
  api(`/api/statuses/${item.id}/view`, { method: 'POST' }).catch(() => {});
}
function startStatusProgress(durationMs) {
  const viewer = state.statusViewer;
  if (!viewer) return;
  stopStatusTimer();
  const fill = document.querySelectorAll('.status-progress-fill')[viewer.index];
  const startedAt = Date.now();
  viewer.progressTimer = setInterval(() => {
    if (!state.statusViewer || viewer.paused) return;
    const pct = Math.min(100, ((Date.now() - startedAt) / durationMs) * 100);
    if (fill) fill.style.width = `${pct}%`;
  }, 50);
  viewer.timer = setTimeout(() => nextStatus(1), durationMs);
}
function showStatusItem(index) {
  const viewer = state.statusViewer;
  if (!viewer) return;
  if (index < 0) index = 0;
  if (index >= viewer.items.length) { closeStatusViewer(); return; }
  viewer.index = index;
  viewer.paused = false;
  const item = viewer.items[index];
  markStatusSeen(item);

  const progress = $('status-progress');
  progress.textContent = '';
  viewer.items.forEach((_, i) => {
    const seg = el('span', 'status-progress-seg');
    const fill = el('span', 'status-progress-fill');
    fill.style.display = 'block';
    fill.style.width = i < index ? '100%' : '0';
    seg.appendChild(fill);
    progress.appendChild(seg);
  });

  fillAvatar($('status-viewer-avatar'), item.name, item.username, item.avatar, false);
  setNameWithBadge($('status-viewer-name'), item.mine ? 'Mera status' : (item.name || `@${item.username}`), item.verified);
  $('status-viewer-time').textContent = `${fmtTime(item.createdAt)}${item.username ? ` · @${item.username}` : ''}`;
  $('btn-delete-status').hidden = !item.mine;
  $('status-reply-form').hidden = !!item.mine;
  $('status-viewer-views').hidden = !item.mine;
  $('status-viewer-views').textContent = item.mine ? `${item.viewCount || 0} logon ne dekha` : '';

  const textNode = $('status-viewer-text');
  const img = $('status-viewer-img');
  const video = $('status-viewer-video');
  textNode.hidden = item.type !== 'text';
  img.hidden = item.type !== 'image';
  video.hidden = item.type !== 'video';
  video.pause();
  if (item.type === 'text') {
    textNode.textContent = item.body;
    video.removeAttribute('src');
  } else if (item.type === 'image') {
    img.src = item.mediaUrl;
    video.removeAttribute('src');
  } else if (item.type === 'video') {
    video.src = item.mediaUrl;
    video.currentTime = 0;
    video.play().catch(() => {});
  }
  const caption = item.type === 'text' ? '' : (item.caption || item.body || '');
  $('status-viewer-caption').hidden = !caption;
  $('status-viewer-caption').textContent = caption;

  if (item.type === 'video') {
    stopStatusTimer();
    const fill = document.querySelectorAll('.status-progress-fill')[index];
    viewer.progressTimer = setInterval(() => {
      if (!state.statusViewer || !video.duration) return;
      if (fill) fill.style.width = `${Math.min(100, (video.currentTime / video.duration) * 100)}%`;
    }, 100);
  } else {
    startStatusProgress(5000);
  }
}
function nextStatus(delta) {
  const viewer = state.statusViewer;
  if (!viewer) return;
  showStatusItem(viewer.index + delta);
}
$('status-next-zone').addEventListener('click', () => nextStatus(1));
$('status-prev-zone').addEventListener('click', () => nextStatus(-1));
$('btn-close-status-viewer').addEventListener('click', closeStatusViewer);
$('status-viewer-video').addEventListener('ended', () => nextStatus(1));
$('status-viewer-video').addEventListener('error', () => {
  if (state.statusViewer) startStatusProgress(5000);
});
$('status-reply-input').addEventListener('focus', () => {
  const viewer = state.statusViewer;
  if (viewer) {
    viewer.paused = true;
    stopStatusTimer();
    $('status-viewer-video').pause();
  }
});
$('status-reply-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const viewer = state.statusViewer;
  if (!viewer) return;
  const item = viewer.items[viewer.index];
  const body = $('status-reply-input').value.trim();
  if (!body) return;
  try {
    const data = await api(`/api/statuses/${item.id}/reply`, { method: 'POST', body: { body } });
    $('status-reply-input').value = '';
    closeStatusViewer();
    await loadChats();
    document.querySelector('[data-tab="chats"]').click();
    openChat(data.chatId);
  } catch (err) {
    alert(err.message);
  }
});
$('btn-delete-status').addEventListener('click', async () => {
  const viewer = state.statusViewer;
  if (!viewer) return;
  const item = viewer.items[viewer.index];
  if (!confirm('Ye status hata dein?')) return;
  try {
    await api(`/api/statuses/${item.id}`, { method: 'DELETE' });
    state.statuses = state.statuses.filter((s) => s.id !== item.id);
    viewer.items.splice(viewer.index, 1);
    if (!viewer.items.length) closeStatusViewer();
    else showStatusItem(Math.min(viewer.index, viewer.items.length - 1));
    renderStatuses();
  } catch (err) {
    alert(err.message);
  }
});
document.addEventListener('keydown', (e) => {
  if (!state.statusViewer || $('status-viewer').hidden) return;
  if (e.key === 'Escape') closeStatusViewer();
  if (e.key === 'ArrowRight') nextStatus(1);
  if (e.key === 'ArrowLeft') nextStatus(-1);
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

// ---------------------------------------------------------------- browser notifications
// Tab background me ho tab Notification API; browser poori band ho to bina
// Web Push service ke notification/ring nahi ho sakti (agla phase).
function notificationsEnabled() {
  return localStorage.getItem('ot-notifications') !== 'off' &&
    'Notification' in window && Notification.permission === 'granted';
}
function syncNotificationToggle() {
  const toggle = $('set-notifications');
  const note = $('notification-note');
  if (!toggle) return;
  if (!('Notification' in window)) {
    toggle.checked = false;
    toggle.disabled = true;
    note.textContent = 'Is browser me notification nahi chalti. Chrome me kholo to call/message ki notification milegi.';
    return;
  }
  toggle.disabled = false;
  toggle.checked = notificationsEnabled();
  note.textContent = Notification.permission === 'denied'
    ? 'Notification band hai. Browser ki site setting me OpenTalk ko notification ki permission do, phir ye on karo.'
    : 'Tab background me ho to incoming call aur naye message ki notification aayegi. Browser poori band ho to abhi notification nahi aayegi.';
}
async function setNotifications(on) {
  if (!on) {
    localStorage.setItem('ot-notifications', 'off');
    syncNotificationToggle();
    return;
  }
  if (!('Notification' in window)) { syncNotificationToggle(); return; }
  let permission = Notification.permission;
  if (permission === 'default') {
    try { permission = await Notification.requestPermission(); } catch { permission = 'denied'; }
  }
  localStorage.setItem('ot-notifications', permission === 'granted' ? 'on' : 'off');
  syncNotificationToggle();
  if (permission !== 'granted') {
    $('you-msg').textContent = 'Notification ki permission nahi mili. Browser setting se permission do.';
  } else {
    $('you-msg').textContent = 'Notification on ho gayi.';
  }
}
function showBrowserNotification(title, body, tag, onClick) {
  if (!notificationsEnabled() || !document.hidden) return;
  try {
    const n = new Notification(title, { body, tag, icon: '/logo.png', renotify: true });
    n.onclick = () => {
      window.focus();
      n.close();
      if (onClick) onClick();
    };
  } catch { /* notification na bane to call screen phir bhi aayegi */ }
}
$('set-notifications').addEventListener('change', () => setNotifications($('set-notifications').checked));

// ---------------------------------------------------------------- socket
function connectSocket() {
  if (state.socket) state.socket.disconnect();
  const socket = io();
  state.socket = socket;
  socket.on('message:new', ({ message }) => {
    if (message.senderId !== state.me.id && message.actorId !== state.me.id) {
      const inThisChat = state.currentChat && message.chatId === state.currentChat.id && !document.hidden;
      if (!inThisChat) {
        showBrowserNotification(
          message.type === 'call' ? 'OpenTalk call' : (message.senderName || 'OpenTalk'),
          message.body || 'Naya message aaya hai',
          `ot-msg-${message.chatId}`,
          () => openChat(message.chatId)
        );
      }
    }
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
  socket.on('announcement:new', () => loadAnnouncements());
  socket.on('notification:new', ({ notification }) => {
    setNotifBadge(state.notifUnread + 1);
    if (notification) {
      showBrowserNotification('OpenTalk', notifText(notification), `ot-notif-${notification.id}`, () => {
        if (notification.postId) openPost(notification.postId);
        else if (notification.actor) openProfile(notification.actor.username);
      });
    }
  });
  socket.on('post:new', () => {
    if (!$('pane-updates').hidden && state.feedMode === 'feed') loadFeed(true);
  });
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
// Asli 1-1 voice/video call: WebRTC + Socket.IO signaling + free STUN/TURN.
// OpenRelay free TURN sakht NAT par madad karta hai; phir bhi network fail ho
// to imaandaar error dikhega, fake "connected" kabhi nahi.
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  {
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turns:openrelay.metered.ca:443',
    ],
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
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

function updateLocalPreview(call) {
  const local = $('local-video');
  local.muted = true;
  local.classList.toggle('mirror', call.facingMode !== 'environment');
  if (call.kind === 'video' && call.localStream) {
    if (local.srcObject !== call.localStream) local.srcObject = call.localStream;
    local.hidden = false;
    local.play().catch(() => {});
  }
}
function showCallScreen(call, statusText) {
  $('call-screen').hidden = false;
  const hasRemoteVideo = !!(call.remoteStream && call.remoteStream.getVideoTracks().length);
  $('call-screen').classList.toggle('has-remote-video', hasRemoteVideo);
  $('remote-video').hidden = !hasRemoteVideo;
  fillAvatar($('call-avatar'), call.other.name, call.other.username, call.other.avatar, false);
  setNameWithBadge($('call-name'), call.other.name || `@${call.other.username}`, call.other.verified);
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
  setIcon($('btn-call-mute'), 'mic');
  $('label-mute').textContent = 'Mute';
  $('btn-call-camera').classList.remove('off');
  setIcon($('btn-call-camera'), 'video');
  $('label-camera').textContent = 'Camera';
}

function startRingtone() {
  stopRingtone();
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    if (ctx.resume) ctx.resume().catch(() => {});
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
  const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS, iceCandidatePoolSize: 10 });
  call.pc = pc;
  call.remoteStream = new MediaStream();
  $('remote-video').srcObject = call.remoteStream;
  pc.ontrack = (event) => {
    const incoming = event.streams && event.streams[0] ? event.streams[0] : null;
    if (incoming) {
      call.remoteStream = incoming;
    } else if (!call.remoteStream.getTracks().includes(event.track)) {
      call.remoteStream.addTrack(event.track);
    }
    const remoteVideo = $('remote-video');
    if (remoteVideo.srcObject !== call.remoteStream) remoteVideo.srcObject = call.remoteStream;
    remoteVideo.muted = false;
    const showRemote = () => {
      if (call.kind === 'video' && call.remoteStream.getVideoTracks().length) {
        remoteVideo.hidden = false;
        $('call-screen').classList.add('has-remote-video');
      }
      remoteVideo.play().catch(() => {
        callNote('Video chalane ke liye screen par ek baar tap karo.');
      });
    };
    event.track.onunmute = showRemote;
    event.track.onmute = () => {
      if (event.track.kind === 'video') callNote('Dost ka camera ruk gaya hai ya net kamzor hai…');
    };
    showRemote();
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
        callNote('Connected');
        setTimeout(() => { if (state.call === call) callNote(''); }, 2500);
        stopRingtone();
        showCallScreen(call, '00:00');
        if (call.kind === 'video') $('local-video').hidden = false;
        call.timer = setInterval(() => {
          if (state.call === call && call.connectedAt) {
            callStatusText(fmtDuration((Date.now() - call.connectedAt) / 1000));
          }
        }, 500);
      }
    } else if (s === 'checking' || s === 'connecting') {
      if (!call.connectedAt) callStatusText('Connect ho raha hai…');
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
    updateLocalPreview(call);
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
    updateLocalPreview(call);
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
  showBrowserNotification(
    'OpenTalk call aa rahi hai',
    `${from.name || `@${from.username}`} · ${kind === 'video' ? 'Video' : 'Voice'} call`,
    'ot-incoming-call',
    () => { if (state.call) showCallScreen(state.call, $('call-status').textContent); }
  );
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
  setIcon($('btn-call-mute'), track.enabled ? 'mic' : 'mic-off');
  $('label-mute').textContent = track.enabled ? 'Mute' : 'Unmute';
});
$('btn-call-camera').addEventListener('click', () => {
  const call = state.call;
  if (!call || !call.localStream) return;
  const track = call.localStream.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  $('btn-call-camera').classList.toggle('off', !track.enabled);
  setIcon($('btn-call-camera'), track.enabled ? 'video' : 'video-off');
  $('label-camera').textContent = track.enabled ? 'Camera' : 'Camera on';
  $('local-video').hidden = !track.enabled;
});
$('btn-call-switch').addEventListener('click', async () => {
  const call = state.call;
  if (!call || !call.pc || call.kind !== 'video' || call.switchingCamera) return;
  call.switchingCamera = true;
  const nextFacing = call.facingMode === 'user' ? 'environment' : 'user';
  try {
    if (navigator.mediaDevices.enumerateDevices) {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cameras = devices.filter((d) => d.kind === 'videoinput');
      if (cameras.length <= 1) {
        callNote('Is phone me ek hi camera mila, isliye flip nahi ho sakta.');
        return;
      }
    }
    let stream = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { exact: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch {
      // Kuch phone exact facingMode nahi mante; ideal se dobara try karo.
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    }
    const newTrack = stream.getVideoTracks()[0];
    if (!newTrack) throw new Error('no-track');
    const actualFacing = (newTrack.getSettings && newTrack.getSettings().facingMode) || nextFacing;
    if (actualFacing === call.facingMode && call.localStream.getVideoTracks().length) {
      // Wahi camera dobara mila = dusra camera asal me nahi hai.
      newTrack.stop();
      callNote('Dusra camera nahi mila. Yehi camera chal raha hai.');
      return;
    }
    const sender = call.pc.getSenders().find((x) => x.track && x.track.kind === 'video');
    if (!sender) throw new Error('no-sender');
    await sender.replaceTrack(newTrack);
    const oldTrack = call.localStream.getVideoTracks()[0];
    if (oldTrack) { call.localStream.removeTrack(oldTrack); oldTrack.stop(); }
    call.localStream.addTrack(newTrack);
    call.facingMode = actualFacing;
    updateLocalPreview(call);
    callNote(actualFacing === 'environment' ? 'Back camera chal raha hai.' : 'Front camera chal raha hai.');
    setTimeout(() => { if (state.call === call) callNote(''); }, 2200);
  } catch {
    callNote('Camera flip nahi ho paya. Permission check karke dobara try karo.');
  } finally {
    call.switchingCamera = false;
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
  row.appendChild(avatarNode(other.name, other.username, other.online, other.avatar));
  const main = el('div', 'chat-row-main');
  main.appendChild(nameNode(other.name || `@${other.username}`, other.verified));
  const arrow = iconNode(c.direction === 'outgoing' ? 'arrow-out' : 'arrow-in', 'call-kind-icon');
  const kindIcon = iconNode(c.kind === 'video' ? 'video' : 'phone', 'call-kind-icon');
  const kindText = c.kind === 'video' ? 'Video' : 'Voice';
  let statusText = '';
  if (c.status === 'missed') statusText = c.direction === 'incoming' ? 'Missed call' : 'Jawab nahi mila';
  else if (c.status === 'rejected') statusText = c.direction === 'incoming' ? 'Kaati gayi' : 'Dost ne kaat di';
  else statusText = fmtDuration(c.durationSeconds || 0);
  const sub = el('div', 'chat-sub');
  const statusSpan = el('span', c.status === 'missed' && c.direction === 'incoming' ? 'missed' : '', statusText);
  sub.append(
    arrow,
    document.createTextNode(' '),
    kindIcon,
    document.createTextNode(` ${kindText} · `),
    statusSpan,
    document.createTextNode(` · ${fmtTime(c.startedAt)}${other.username ? ` · @${other.username}` : ''}`)
  );
  main.appendChild(sub);
  row.appendChild(main);
  if (c.other) {
    const btns = el('div', 'call-back-btns');
    const voice = el('button', 'icon-btn');
    voice.appendChild(iconNode('phone'));
    voice.setAttribute('aria-label', 'Voice call karo');
    voice.addEventListener('click', () => startCall(c.other, 'audio'));
    const video = el('button', 'icon-btn');
    video.appendChild(iconNode('video'));
    video.setAttribute('aria-label', 'Video call karo');
    video.addEventListener('click', () => startCall(c.other, 'video'));
    btns.append(voice, video);
    row.appendChild(btns);
  }
  return row;
}



// ---------------------------------------------------------------- profile photo + QR
function profileLink(username) {
  return `${location.origin}/?u=${encodeURIComponent(username)}`;
}
function rememberQrUserFromUrl() {
  const params = new URLSearchParams(location.search);
  const username = params.get('u');
  if (username && /^[a-z0-9_]{3,20}$/i.test(username.trim().replace(/^@/, ''))) {
    sessionStorage.setItem('ot-pending-user', username.trim().toLowerCase().replace(/^@/, ''));
  }
  const postId = params.get('p');
  if (postId && /^\d+$/.test(postId)) sessionStorage.setItem('ot-pending-post', postId);
}
async function openPendingQrUser() {
  const username = sessionStorage.getItem('ot-pending-user');
  if (!state.me || !state.me.profileComplete) return;
  if (!username) {
    const postId = sessionStorage.getItem('ot-pending-post');
    if (postId) {
      sessionStorage.removeItem('ot-pending-post');
      history.replaceState(null, '', location.pathname);
      openPost(Number(postId));
    }
    return;
  }
  sessionStorage.removeItem('ot-pending-user');
  history.replaceState(null, '', location.pathname);
  if (username === state.me.username) {
    document.querySelector('[data-tab="you"]').click();
  } else {
    openProfile(username);
  }
  const postId = sessionStorage.getItem('ot-pending-post');
  if (postId) {
    sessionStorage.removeItem('ot-pending-post');
    openPost(Number(postId));
  }
}

async function fileToAvatarDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Photo wali file chuno.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('Ye photo khul nahi payi. Dusri photo chuno.');
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.floor((bitmap.width - side) / 2);
  const sy = Math.floor((bitmap.height - side) / 2);
  for (const [size, quality] of [[512, 0.82], [448, 0.76], [384, 0.7], [320, 0.64]]) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= 300 * 1024) {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      if (bitmap.close) bitmap.close();
      return dataUrl;
    }
  }
  if (bitmap.close) bitmap.close();
  throw new Error('Photo bahut badi hai. Chhoti photo chuno.');
}

async function uploadAvatar(file) {
  $('you-msg').textContent = 'Photo lag rahi hai…';
  try {
    const avatar = await fileToAvatarDataUrl(file);
    const data = await api('/api/me/avatar', { method: 'POST', body: { avatar } });
    state.me = data.user;
    renderYou();
    await loadChats();
    $('you-msg').textContent = data.message || 'Profile photo lag gayi.';
  } catch (e) {
    $('you-msg').textContent = e.message;
  } finally {
    $('avatar-file').value = '';
  }
}
$('btn-avatar-photo').addEventListener('click', () => $('avatar-file').click());
$('btn-change-photo').addEventListener('click', () => $('avatar-file').click());
$('avatar-file').addEventListener('change', () => {
  const file = $('avatar-file').files && $('avatar-file').files[0];
  if (file) uploadAvatar(file);
});
$('btn-remove-photo').addEventListener('click', async () => {
  if (!confirm('Profile photo hata dein?')) return;
  try {
    const data = await api('/api/me/avatar', { method: 'POST', body: { avatar: null } });
    state.me = data.user;
    renderYou();
    await loadChats();
    $('you-msg').textContent = data.message || 'Profile photo hat gayi.';
  } catch (e) { $('you-msg').textContent = e.message; }
});
$('btn-share-qr').addEventListener('click', async () => {
  if (!state.me || !state.me.username) return;
  const url = profileLink(state.me.username);
  try {
    if (navigator.share) {
      await navigator.share({ title: 'OpenTalk par mujhse chat karo', text: `Mera OpenTalk @${state.me.username}`, url });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      $('you-msg').textContent = 'Profile link copy ho gaya.';
    } else {
      prompt('Ye profile link copy karo:', url);
    }
  } catch (e) {
    if (!e || e.name !== 'AbortError') $('you-msg').textContent = 'Link share nahi ho paya. Dobara try karo.';
  }
});

// ---------------------------------------------------------------- QR scanner
function usernameFromQrText(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const fromQuery = url.searchParams.get('u');
    if (fromQuery && /^[a-z0-9_]{3,20}$/i.test(fromQuery.replace(/^@/, ''))) {
      return fromQuery.toLowerCase().replace(/^@/, '');
    }
  } catch { /* URL nahi hai, neeche username check hoga */ }
  const match = raw.match(/@?([a-z0-9_]{3,20})/i);
  return match ? match[1].toLowerCase() : null;
}
function scanStatus(text) { $('scan-status').textContent = text; }
function stopScanner() {
  clearInterval(state.scanTimer);
  state.scanTimer = null;
  if (state.scanStream) {
    for (const track of state.scanStream.getTracks()) track.stop();
    state.scanStream = null;
  }
  $('scan-video').srcObject = null;
  $('scan-screen').hidden = true;
}
async function handleScannedText(text) {
  const username = usernameFromQrText(text);
  if (!username) {
    scanStatus('Ye OpenTalk profile QR nahi laga. Sahi QR scan karo ya @username haath se likho.');
    return false;
  }
  stopScanner();
  closeSheet();
  if (state.me && username === state.me.username) {
    alert('Ye tumhara apna QR hai.');
    document.querySelector('[data-tab="you"]').click();
    return true;
  }
  await startDm(username);
  return true;
}
async function openScanner() {
  $('scan-screen').hidden = false;
  scanStatus('Camera shuru ho raha hai…');
  if (!('BarcodeDetector' in window)) {
    scanStatus('Is browser me camera se QR scan nahi hota. Neeche QR photo chuno ya @username haath se likho.');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    scanStatus('Camera nahi mila. Neeche QR photo chuno ya @username haath se likho.');
    return;
  }
  try {
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    state.scanStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    const video = $('scan-video');
    video.srcObject = state.scanStream;
    await video.play();
    scanStatus('QR ko frame ke andar rakho…');
    let busy = false;
    state.scanTimer = setInterval(async () => {
      if (busy || !state.scanStream || video.readyState < 2) return;
      busy = true;
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) await handleScannedText(codes[0].rawValue);
      } catch { /* agla frame try hoga */ }
      busy = false;
    }, 350);
  } catch (e) {
    scanStatus(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      ? 'Camera ki permission nahi mili. Browser setting me permission do, ya neeche QR photo chuno.'
      : 'Camera shuru nahi ho paya. Neeche QR photo chuno ya @username haath se likho.');
  }
}
$('btn-scan-qr').addEventListener('click', openScanner);
$('btn-scan-qr-you').addEventListener('click', openScanner);
$('btn-close-scan').addEventListener('click', stopScanner);
$('btn-scan-upload').addEventListener('click', () => $('scan-file').click());
$('scan-file').addEventListener('change', async () => {
  const file = $('scan-file').files && $('scan-file').files[0];
  $('scan-file').value = '';
  if (!file) return;
  if (!('BarcodeDetector' in window)) {
    scanStatus('Is browser me QR photo bhi scan nahi hoti. Chrome me kholo ya @username haath se likho.');
    return;
  }
  scanStatus('QR photo padh raha hu…');
  try {
    const bitmap = await createImageBitmap(file);
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const codes = await detector.detect(bitmap);
    if (bitmap.close) bitmap.close();
    if (!codes.length || !codes[0].rawValue) {
      scanStatus('Is photo me QR nahi mila. Saaf QR wali photo chuno.');
      return;
    }
    await handleScannedText(codes[0].rawValue);
  } catch {
    scanStatus('QR photo padh nahi paya. Dusri saaf photo chuno.');
  }
});

// ---------------------------------------------------------------- announcement + feedback
let currentAnnouncement = null;
function dismissedAnnouncements() {
  try { return JSON.parse(localStorage.getItem('ot-dismissed-announcements') || '[]'); }
  catch { return []; }
}
async function loadAnnouncements() {
  try {
    const data = await api('/api/announcements');
    const dismissed = dismissedAnnouncements();
    currentAnnouncement = (data.announcements || []).find((a) => !dismissed.includes(a.id)) || null;
    const banner = $('announcement-banner');
    if (!currentAnnouncement) { banner.hidden = true; return; }
    $('announcement-title').textContent = currentAnnouncement.title;
    $('announcement-body').textContent = currentAnnouncement.body;
    banner.hidden = false;
  } catch { /* announcement na aaye to app chalta rahe */ }
}
$('btn-dismiss-announcement').addEventListener('click', () => {
  if (currentAnnouncement) {
    const dismissed = dismissedAnnouncements();
    dismissed.push(currentAnnouncement.id);
    localStorage.setItem('ot-dismissed-announcements', JSON.stringify(dismissed.slice(-50)));
  }
  currentAnnouncement = null;
  $('announcement-banner').hidden = true;
});
$('btn-send-feedback').addEventListener('click', async () => {
  const btn = $('btn-send-feedback');
  if (btn.disabled) return;
  const message = $('feedback-message').value.trim();
  $('feedback-msg').textContent = '';
  if (message.length < 3) {
    $('feedback-msg').textContent = 'Pehle apni baat thoda saaf likho (kam se kam 3 akshar).';
    $('feedback-message').focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Bhej raha hai…';
  try {
    const data = await api('/api/feedback', {
      method: 'POST',
      body: { category: $('feedback-category').value, message },
    });
    $('feedback-message').value = '';
    $('feedback-msg').textContent = data.message;
  } catch (e) {
    $('feedback-msg').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Feedback bhejo';
  }
});


// ---------------------------------------------------------------- social (feed/post/profile)
// Instagram-jaisa: status rings, post feed, like/comment/share/save, follow,
// profile grid, explore, notifications. Reels nahi hain.
state.feedMode = 'feed';
state.feedOffset = 0;
state.feedPosts = [];
state.exploreQuery = '';
state.pendingPostMedia = null;
state.commentsPost = null;
state.currentProfile = null;
state.youGridMode = 'posts';
state.notifUnread = 0;

function fmtCount(n) {
  n = Number(n) || 0;
  if (n >= 100000) return `${(n / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}
function followButton(user, onChange) {
  const btn = el('button', `btn small-btn follow-btn${user.isFollowing ? ' ghost' : ' primary'}`,
    user.isFollowing ? 'Following' : 'Follow');
  btn.type = 'button';
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const data = user.isFollowing
        ? await api(`/api/users/${user.username}/follow`, { method: 'DELETE' })
        : await api(`/api/users/${user.username}/follow`, { method: 'POST' });
      user.isFollowing = data.following;
      btn.textContent = data.following ? 'Following' : 'Follow';
      btn.className = `btn small-btn follow-btn${data.following ? ' ghost' : ' primary'}`;
      if (onChange) onChange(data);
    } catch (err) { alert(err.message); }
    finally { btn.disabled = false; }
  });
  return btn;
}
function openProfile(username) {
  if (!username) return;
  if (state.me && username === state.me.username) {
    document.querySelector('[data-tab="you"]').click();
    return;
  }
  loadProfile(username);
}
async function loadProfile(username) {
  const screen = $('profile-screen');
  const body = $('profile-body');
  screen.hidden = false;
  body.textContent = '';
  body.appendChild(el('p', 'empty muted', 'Profile khul rahi hai…'));
  $('profile-head-name').textContent = `@${username}`;
  try {
    const data = await api(`/api/users/${encodeURIComponent(username)}/profile`);
    state.currentProfile = data.profile;
    renderProfile(data.profile, data.posts);
  } catch (e) {
    body.textContent = '';
    body.appendChild(el('p', 'empty muted', e.message));
  }
}
function countItem(value, label, onClick) {
  const item = el(onClick ? 'button' : 'div', 'count-item');
  if (onClick) { item.type = 'button'; item.addEventListener('click', onClick); }
  item.appendChild(el('strong', '', fmtCount(value)));
  item.appendChild(el('span', '', label));
  return item;
}
function renderProfile(profile, posts) {
  const body = $('profile-body');
  body.textContent = '';
  setNameWithBadge($('profile-head-name'), `@${profile.username}`, profile.verified);
  const head = el('div', 'profile-head');
  const av = avatarNode(profile.name, profile.username, profile.online, profile.avatar);
  av.classList.add('big');
  head.appendChild(av);
  const counts = el('div', 'profile-counts');
  counts.append(
    countItem(profile.postsCount, 'Post'),
    countItem(profile.followers, 'Followers', () => openFollowList(profile.username, 'followers')),
    countItem(profile.following, 'Following', () => openFollowList(profile.username, 'following'))
  );
  head.appendChild(counts);
  body.appendChild(head);
  const info = el('div', 'profile-info');
  info.appendChild(nameNode(profile.name || `@${profile.username}`, profile.verified, 'profile-name'));
  if (profile.about) info.appendChild(el('p', 'profile-bio', profile.about));
  if (profile.followsMe && !profile.mine) info.appendChild(el('p', 'muted small', 'Ye tumhe follow karta hai'));
  body.appendChild(info);
  const actions = el('div', 'profile-actions');
  if (!profile.mine) {
    const userRef = { username: profile.username, isFollowing: profile.isFollowing };
    actions.appendChild(followButton(userRef, (data) => {
      profile.followers = data.followers;
      renderProfile(profile, posts);
    }));
    const msg = el('button', 'btn ghost small-btn', 'Message');
    msg.type = 'button';
    msg.addEventListener('click', async () => {
      $('profile-screen').hidden = true;
      document.querySelector('[data-tab="chats"]').click();
      await startDm(profile.username);
    });
    actions.appendChild(msg);
  }
  const share = el('button', 'btn ghost small-btn', 'Profile share karo');
  share.type = 'button';
  share.addEventListener('click', () => shareLink(profileLink(profile.username), `${profile.name} (@${profile.username}) OpenTalk par hai`));
  actions.appendChild(share);
  body.appendChild(actions);
  const qr = el('div', 'profile-qr');
  const qrImg = document.createElement('img');
  qrImg.src = `/api/users/${encodeURIComponent(profile.username)}/qr.png`;
  qrImg.alt = `@${profile.username} ka QR code`;
  qrImg.width = 140; qrImg.height = 140;
  qr.append(qrImg, el('p', 'muted small', `@${profile.username} ka QR`));
  body.appendChild(qr);
  body.appendChild(postsGrid(posts, 'Abhi koi post nahi hai.'));
}
function postsGrid(posts, emptyText) {
  const wrap = el('div', '');
  if (!posts || !posts.length) {
    wrap.appendChild(el('p', 'empty muted', emptyText || 'Abhi koi post nahi hai.'));
    return wrap;
  }
  const grid = el('div', 'posts-grid');
  for (const post of posts) {
    const cell = el('button', 'grid-cell');
    cell.type = 'button';
    if (post.type === 'image' && post.mediaUrl) {
      const img = document.createElement('img');
      img.src = post.mediaUrl; img.alt = post.caption || 'Post photo'; img.loading = 'lazy';
      cell.appendChild(img);
    } else if (post.type === 'video' && post.mediaUrl) {
      const video = document.createElement('video');
      video.src = post.mediaUrl; video.muted = true; video.playsInline = true; video.preload = 'metadata';
      cell.appendChild(video);
      const play = iconNode('play', 'grid-play');
      cell.appendChild(play);
    } else {
      cell.appendChild(el('span', 'grid-text', post.caption || 'Post'));
    }
    const meta = el('span', 'grid-meta', `${fmtCount(post.likeCount)} like · ${fmtCount(post.commentCount)} comment`);
    cell.appendChild(meta);
    cell.addEventListener('click', () => openPost(post.id));
    grid.appendChild(cell);
  }
  wrap.appendChild(grid);
  return wrap;
}
async function openFollowList(username, kind) {
  $('follow-title').textContent = kind === 'followers' ? 'Followers' : 'Following';
  $('follow-backdrop').hidden = false;
  const list = $('follow-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Khul raha hai…'));
  try {
    const data = await api(`/api/users/${encodeURIComponent(username)}/${kind}`);
    list.textContent = '';
    for (const u of data.users) {
      const row = el('div', 'follow-row');
      const main = el('button', 'follow-row-main');
      main.type = 'button';
      main.appendChild(avatarNode(u.name, u.username, u.online, u.avatar));
      const text = el('span', 'chat-row-main');
      text.appendChild(nameNode(u.name || `@${u.username}`, u.verified));
      text.appendChild(el('span', 'chat-sub', `@${u.username}`));
      main.appendChild(text);
      main.addEventListener('click', () => {
        $('follow-backdrop').hidden = true;
        openProfile(u.username);
      });
      row.appendChild(main);
      if (!u.mine) row.appendChild(followButton(u));
      list.appendChild(row);
    }
    $('follow-empty').hidden = data.users.length > 0;
  } catch (e) {
    list.textContent = '';
    list.appendChild(el('p', 'empty muted', e.message));
  }
}
$('btn-close-follow').addEventListener('click', () => { $('follow-backdrop').hidden = true; });
$('follow-backdrop').addEventListener('click', (e) => {
  if (e.target === $('follow-backdrop')) $('follow-backdrop').hidden = true;
});
$('btn-close-profile').addEventListener('click', () => { $('profile-screen').hidden = true; });
$('btn-profile-menu').addEventListener('click', async () => {
  const profile = state.currentProfile;
  if (!profile || profile.mine) return;
  const choice = prompt(`@${profile.username} ke liye likho:\n1 = Block karo\n2 = Report karo`);
  if (choice === '1') {
    if (!confirm(`@${profile.username} ko block kar dein?`)) return;
    try {
      const data = await api(`/api/users/${profile.username}/block`, { method: 'POST' });
      alert(data.message);
      $('profile-screen').hidden = true;
      loadFeed(true); loadStatuses();
    } catch (e) { alert(e.message); }
  } else if (choice === '2') {
    const reason = prompt('Report ki wajah likho:');
    if (!reason) return;
    try {
      const data = await api(`/api/users/${profile.username}/report`, { method: 'POST', body: { reason } });
      alert(data.message);
    } catch (e) { alert(e.message); }
  }
});

// ---- post card
function postCard(post) {
  const card = el('article', 'post-card');
  card.dataset.postId = post.id;
  const head = el('div', 'post-head');
  const authorBtn = el('button', 'post-author');
  authorBtn.type = 'button';
  authorBtn.appendChild(avatarNode(post.author.name, post.author.username, false, post.author.avatar));
  const authorText = el('span', 'chat-row-main');
  authorText.appendChild(nameNode(post.author.name || `@${post.author.username}`, post.author.verified));
  authorText.appendChild(el('span', 'chat-sub', `@${post.author.username} · ${fmtTime(post.createdAt)}`));
  authorBtn.appendChild(authorText);
  authorBtn.addEventListener('click', () => openProfile(post.author.username));
  head.appendChild(authorBtn);
  if (!post.mine && !post.authorFollowing) {
    const userRef = { username: post.author.username, isFollowing: false };
    head.appendChild(followButton(userRef, () => { post.authorFollowing = true; }));
  }
  const menu = el('button', 'icon-btn', '');
  menu.type = 'button';
  menu.appendChild(iconNode('menu'));
  menu.setAttribute('aria-label', 'Post menu');
  menu.addEventListener('click', () => postMenu(post, card));
  head.appendChild(menu);
  card.appendChild(head);

  if (post.type === 'image' && post.mediaUrl) {
    const mediaWrap = el('div', 'post-media-wrap');
    const img = document.createElement('img');
    img.src = post.mediaUrl; img.alt = post.caption || 'Post photo'; img.loading = 'lazy';
    img.className = 'post-media';
    mediaWrap.appendChild(img);
    addDoubleTapLike(mediaWrap, post, card);
    card.appendChild(mediaWrap);
  } else if (post.type === 'video' && post.mediaUrl) {
    const mediaWrap = el('div', 'post-media-wrap');
    const video = document.createElement('video');
    video.src = post.mediaUrl; video.controls = true; video.playsInline = true;
    video.preload = 'metadata'; video.className = 'post-media';
    mediaWrap.appendChild(video);
    card.appendChild(mediaWrap);
  } else if (post.caption) {
    const textPost = el('div', 'post-text-body', post.caption);
    addDoubleTapLike(textPost, post, card);
    card.appendChild(textPost);
  }

  const actions = el('div', 'post-actions');
  const likeBtn = el('button', `post-action${post.liked ? ' liked' : ''}`);
  likeBtn.type = 'button';
  likeBtn.appendChild(iconNode('heart'));
  likeBtn.setAttribute('aria-label', 'Like karo');
  likeBtn.addEventListener('click', () => toggleLike(post, card));
  const commentBtn = el('button', 'post-action');
  commentBtn.type = 'button';
  commentBtn.appendChild(iconNode('comment'));
  commentBtn.setAttribute('aria-label', 'Comments dekho');
  commentBtn.addEventListener('click', () => openComments(post));
  const shareBtn = el('button', 'post-action');
  shareBtn.type = 'button';
  shareBtn.appendChild(iconNode('send'));
  shareBtn.setAttribute('aria-label', 'Share karo');
  shareBtn.addEventListener('click', () => sharePost(post));
  const saveBtn = el('button', `post-action save-action${post.saved ? ' saved' : ''}`);
  saveBtn.type = 'button';
  saveBtn.appendChild(iconNode('bookmark'));
  saveBtn.setAttribute('aria-label', 'Save karo');
  saveBtn.addEventListener('click', async () => {
    try {
      const data = await api(`/api/posts/${post.id}/save`, { method: 'POST' });
      post.saved = data.saved;
      saveBtn.classList.toggle('saved', data.saved);
    } catch (e) { alert(e.message); }
  });
  actions.append(likeBtn, commentBtn, shareBtn, saveBtn);
  card.appendChild(actions);

  const likes = el('p', 'post-likes', post.likeCount ? `${fmtCount(post.likeCount)} like` : 'Pehla like tum karo');
  likes.dataset.role = 'likes';
  card.appendChild(likes);
  if (post.caption && post.type !== 'text') {
    const cap = el('p', 'post-caption');
    cap.appendChild(el('strong', '', `@${post.author.username} `));
    cap.appendChild(document.createTextNode(post.caption));
    card.appendChild(cap);
  }
  if (post.commentCount > 0) {
    const view = el('button', 'post-view-comments', `Saare ${fmtCount(post.commentCount)} comment dekho`);
    view.type = 'button';
    view.dataset.role = 'comment-count';
    view.addEventListener('click', () => openComments(post));
    card.appendChild(view);
  }
  const addComment = el('button', 'post-add-comment', 'Comment karo…');
  addComment.type = 'button';
  addComment.addEventListener('click', () => openComments(post, true));
  card.appendChild(addComment);
  return card;
}
function refreshPostCard(post) {
  document.querySelectorAll(`.post-card[data-post-id="${post.id}"]`).forEach((card) => {
    const likeBtn = card.querySelector('.post-action');
    if (likeBtn) likeBtn.classList.toggle('liked', post.liked);
    const likes = card.querySelector('[data-role="likes"]');
    if (likes) likes.textContent = post.likeCount ? `${fmtCount(post.likeCount)} like` : 'Pehla like tum karo';
    const cc = card.querySelector('[data-role="comment-count"]');
    if (cc) cc.textContent = `Saare ${fmtCount(post.commentCount)} comment dekho`;
  });
}
async function toggleLike(post) {
  try {
    const data = await api(`/api/posts/${post.id}/like`, { method: 'POST' });
    post.liked = data.liked;
    post.likeCount = data.likeCount;
    refreshPostCard(post);
  } catch (e) { alert(e.message); }
}
function addDoubleTapLike(node, post, card) {
  let lastTap = 0;
  node.addEventListener('click', () => {
    const t = Date.now();
    if (t - lastTap < 350) {
      const heart = iconNode('heart', 'double-tap-heart');
      node.appendChild(heart);
      setTimeout(() => heart.remove(), 700);
      if (!post.liked) toggleLike(post, card);
      lastTap = 0;
    } else lastTap = t;
  });
}
async function postMenu(post, card) {
  const options = post.mine
    ? '1 = Post hatao\n2 = Link copy karo'
    : '1 = Report karo\n2 = Link copy karo\n3 = Author ko block karo';
  const choice = prompt(`Post ke liye likho:\n${options}`);
  if (!choice) return;
  try {
    if (choice === '2') { await shareLink(`${location.origin}/?p=${post.id}`, 'OpenTalk post dekho'); return; }
    if (post.mine && choice === '1') {
      if (!confirm('Ye post hamesha ke liye hat jayegi. Pakka?')) return;
      const data = await api(`/api/posts/${post.id}`, { method: 'DELETE' });
      alert(data.message);
      card.remove();
      state.feedPosts = state.feedPosts.filter((p) => p.id !== post.id);
      loadMySocial();
      return;
    }
    if (!post.mine && choice === '1') {
      const reason = prompt('Report ki wajah likho:');
      if (!reason) return;
      const data = await api(`/api/posts/${post.id}/report`, { method: 'POST', body: { reason } });
      alert(data.message);
      return;
    }
    if (!post.mine && choice === '3') {
      if (!confirm(`@${post.author.username} ko block kar dein?`)) return;
      const data = await api(`/api/users/${post.author.username}/block`, { method: 'POST' });
      alert(data.message);
      loadFeed(true); loadStatuses();
    }
  } catch (e) { alert(e.message); }
}
async function shareLink(url, text) {
  if (navigator.share) {
    try { await navigator.share({ title: 'OpenTalk', text, url }); return; } catch { /* copy par jao */ }
  }
  try {
    await navigator.clipboard.writeText(url);
    alert('Link copy ho gaya. Jahan chaaho bhej do.');
  } catch {
    prompt('Ye link copy kar lo:', url);
  }
}
async function sharePost(post) {
  const choice = prompt('Post share karo:\n1 = Dost ko chat me bhejo (@username likho)\n2 = Link copy/share karo');
  if (!choice) return;
  if (choice.trim() === '2') {
    await shareLink(`${location.origin}/?p=${post.id}`, `@${post.author.username} ki OpenTalk post`);
    return;
  }
  const username = choice.trim().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,20}$/i.test(username)) { alert('Sahi @username likho, ya 2 likhkar link lo.'); return; }
  try {
    const data = await api(`/api/posts/${post.id}/share`, { method: 'POST', body: { username } });
    alert(data.message);
  } catch (e) { alert(e.message); }
}
async function openPost(postId) {
  const screen = $('post-screen');
  const body = $('post-body');
  screen.hidden = false;
  body.textContent = '';
  body.appendChild(el('p', 'empty muted', 'Post khul rahi hai…'));
  try {
    const data = await api(`/api/posts/${postId}`);
    body.textContent = '';
    body.appendChild(postCard(data.post));
  } catch (e) {
    body.textContent = '';
    body.appendChild(el('p', 'empty muted', e.message));
  }
}
$('btn-close-post').addEventListener('click', () => { $('post-screen').hidden = true; });

// ---- feed / explore
async function loadFeed(reset = false) {
  if (reset) { state.feedOffset = 0; state.feedPosts = []; }
  const list = $('feed-list');
  if (reset) { list.textContent = ''; list.appendChild(el('p', 'empty muted', 'Post aa rahi hain…')); }
  try {
    const pathName = state.feedMode === 'explore'
      ? `/api/explore?limit=20&offset=${state.feedOffset}&q=${encodeURIComponent(state.exploreQuery)}`
      : `/api/feed?limit=20&offset=${state.feedOffset}`;
    const data = await api(pathName);
    if (reset) list.textContent = '';
    for (const post of data.posts) {
      state.feedPosts.push(post);
      list.appendChild(postCard(post));
    }
    state.feedOffset += data.posts.length;
    $('feed-empty').hidden = state.feedPosts.length > 0;
    $('btn-feed-more').hidden = !data.hasMore;
  } catch (e) {
    if (reset) { list.textContent = ''; list.appendChild(el('p', 'empty muted', e.message)); }
  }
}
function setFeedMode(mode) {
  state.feedMode = mode;
  $('chip-feed').classList.toggle('active', mode === 'feed');
  $('chip-explore').classList.toggle('active', mode === 'explore');
  $('explore-search-wrap').hidden = mode !== 'explore';
  loadFeed(true);
}
$('chip-feed').addEventListener('click', () => setFeedMode('feed'));
$('chip-explore').addEventListener('click', () => setFeedMode('explore'));
$('btn-feed-more').addEventListener('click', () => loadFeed(false));
let exploreTimer = null;
$('explore-search').addEventListener('input', () => {
  clearTimeout(exploreTimer);
  exploreTimer = setTimeout(() => {
    state.exploreQuery = $('explore-search').value.trim();
    loadFeed(true);
  }, 350);
});

// ---- comments
async function openComments(post, focusInput = false) {
  state.commentsPost = post;
  $('comments-backdrop').hidden = false;
  const list = $('comments-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Comments aa rahe hain…'));
  try {
    const data = await api(`/api/posts/${post.id}/comments`);
    renderComments(data.comments);
  } catch (e) {
    list.textContent = '';
    list.appendChild(el('p', 'empty muted', e.message));
  }
  if (focusInput) $('comment-input').focus();
}
function renderComments(comments) {
  const list = $('comments-list');
  list.textContent = '';
  for (const c of comments) list.appendChild(commentRow(c));
  $('comments-empty').hidden = comments.length > 0;
}
function commentRow(c) {
  const row = el('div', 'comment-row');
  const avBtn = el('button', 'comment-avatar-btn');
  avBtn.type = 'button';
  avBtn.appendChild(avatarNode(c.author.name, c.author.username, false, c.author.avatar));
  avBtn.addEventListener('click', () => {
    $('comments-backdrop').hidden = true;
    openProfile(c.author.username);
  });
  row.appendChild(avBtn);
  const main = el('div', 'comment-main');
  const line = el('p', 'comment-line');
  line.appendChild(el('strong', '', `@${c.author.username} `));
  if (c.author.verified) line.appendChild(verifiedBadge());
  line.appendChild(document.createTextNode(c.body));
  main.appendChild(line);
  main.appendChild(el('p', 'muted small', fmtTime(c.createdAt)));
  row.appendChild(main);
  const likeBtn = el('button', `comment-like${c.liked ? ' liked' : ''}`);
  likeBtn.type = 'button';
  likeBtn.appendChild(iconNode('heart'));
  likeBtn.appendChild(el('span', '', c.likeCount ? fmtCount(c.likeCount) : ''));
  likeBtn.setAttribute('aria-label', 'Comment like karo');
  likeBtn.addEventListener('click', async () => {
    try {
      const data = await api(`/api/comments/${c.id}/like`, { method: 'POST' });
      c.liked = data.liked; c.likeCount = data.likeCount;
      likeBtn.classList.toggle('liked', data.liked);
      likeBtn.querySelector('span').textContent = data.likeCount ? fmtCount(data.likeCount) : '';
    } catch (e) { alert(e.message); }
  });
  row.appendChild(likeBtn);
  const post = state.commentsPost;
  if (c.mine || (post && post.mine)) {
    const del = el('button', 'icon-btn comment-del');
    del.type = 'button';
    del.appendChild(iconNode('trash'));
    del.setAttribute('aria-label', 'Comment hatao');
    del.addEventListener('click', async () => {
      if (!confirm('Ye comment hat jayega. Pakka?')) return;
      try {
        await api(`/api/comments/${c.id}`, { method: 'DELETE' });
        row.remove();
        if (post) { post.commentCount = Math.max(0, post.commentCount - 1); refreshPostCard(post); }
      } catch (e) { alert(e.message); }
    });
    row.appendChild(del);
  }
  return row;
}
$('comment-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const post = state.commentsPost;
  const input = $('comment-input');
  const body = input.value.trim();
  if (!post || !body) return;
  input.value = '';
  try {
    const data = await api(`/api/posts/${post.id}/comments`, { method: 'POST', body: { body } });
    $('comments-empty').hidden = true;
    $('comments-list').appendChild(commentRow(data.comment));
    $('comments-list').scrollTop = $('comments-list').scrollHeight;
    post.commentCount = data.commentCount;
    refreshPostCard(post);
  } catch (err) {
    input.value = body;
    alert(err.message);
  }
});
$('btn-close-comments').addEventListener('click', () => { $('comments-backdrop').hidden = true; });
$('comments-backdrop').addEventListener('click', (e) => {
  if (e.target === $('comments-backdrop')) $('comments-backdrop').hidden = true;
});

// ---- create post
function openCreatePost() {
  $('create-post-backdrop').hidden = false;
  $('create-post-error').textContent = '';
}
function closeCreatePost() {
  $('create-post-backdrop').hidden = true;
  state.pendingPostMedia = null;
  $('post-preview-img').hidden = true;
  $('post-preview-video').hidden = true;
  $('post-preview-video').removeAttribute('src');
  $('post-compose-note').textContent = '';
}
$('btn-create-post').addEventListener('click', openCreatePost);
$('btn-close-create-post').addEventListener('click', closeCreatePost);
$('create-post-backdrop').addEventListener('click', (e) => {
  if (e.target === $('create-post-backdrop')) closeCreatePost();
});
$('post-kind-photo').addEventListener('click', () => $('post-photo-file').click());
$('post-kind-video').addEventListener('click', () => $('post-video-file').click());
$('post-kind-text').addEventListener('click', () => {
  state.pendingPostMedia = null;
  $('post-preview-img').hidden = true;
  $('post-preview-video').hidden = true;
  $('post-compose-note').textContent = 'Text post: neeche caption likho aur Post karo dabao.';
  $('post-caption').focus();
});
async function preparePostMedia(file, kind) {
  $('create-post-error').textContent = '';
  try {
    if (kind === 'image') {
      const dataUrl = await fileToStatusImageDataUrl(file);
      state.pendingPostMedia = { media: dataUrl, kind };
      $('post-preview-img').src = dataUrl;
      $('post-preview-img').hidden = false;
      $('post-preview-video').hidden = true;
      $('post-compose-note').textContent = 'Photo taiyaar hai. Caption likhkar Post karo.';
    } else {
      if (file.size > 20 * 1024 * 1024) throw new Error('Video 20 MB se bada hai. Chhota video chuno.');
      const duration = await videoDurationSeconds(file);
      if (duration && duration > 60.5) throw new Error('Video 60 second se lamba hai. Chhota video chuno.');
      const dataUrl = await readFileAsDataUrl(file);
      state.pendingPostMedia = { media: dataUrl, kind, durationSeconds: duration || undefined };
      $('post-preview-video').src = URL.createObjectURL(file);
      $('post-preview-video').hidden = false;
      $('post-preview-img').hidden = true;
      $('post-compose-note').textContent = 'Video taiyaar hai. Caption likhkar Post karo.';
    }
  } catch (e) {
    $('create-post-error').textContent = e.message;
  }
}
$('post-photo-file').addEventListener('change', () => {
  const f = $('post-photo-file').files[0];
  if (f) preparePostMedia(f, 'image');
  $('post-photo-file').value = '';
});
$('post-video-file').addEventListener('change', () => {
  const f = $('post-video-file').files[0];
  if (f) preparePostMedia(f, 'video');
  $('post-video-file').value = '';
});
$('btn-publish-post').addEventListener('click', async () => {
  const btn = $('btn-publish-post');
  if (btn.disabled) return;
  const caption = $('post-caption').value.trim();
  if (!state.pendingPostMedia && !caption) {
    $('create-post-error').textContent = 'Photo/video chuno ya kuch likho.';
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Post ho raha hai…';
  try {
    const body = { caption };
    if (state.pendingPostMedia) {
      body.media = state.pendingPostMedia.media;
      if (state.pendingPostMedia.durationSeconds) body.durationSeconds = state.pendingPostMedia.durationSeconds;
    }
    await api('/api/posts', { method: 'POST', body });
    $('post-caption').value = '';
    closeCreatePost();
    document.querySelector('[data-tab="updates"]').click();
    setFeedMode('feed');
    loadMySocial();
  } catch (e) {
    $('create-post-error').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Post karo';
  }
});

// ---- notifications
function setNotifBadge(count) {
  state.notifUnread = count;
  const badge = $('notif-badge');
  badge.hidden = !count;
  badge.textContent = count > 99 ? '99+' : String(count || '');
}
async function loadNotifications() {
  try {
    const data = await api('/api/notifications');
    setNotifBadge(data.unread);
    return data;
  } catch { return null; }
}
function notifText(n) {
  const who = n.actor ? `@${n.actor.username}` : 'Koi';
  return `${who} ${n.body || ''}`.trim();
}
$('btn-notifications').addEventListener('click', async () => {
  $('notif-backdrop').hidden = false;
  const list = $('notif-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Notifications aa rahi hain…'));
  const data = await loadNotifications();
  list.textContent = '';
  if (!data) {
    list.appendChild(el('p', 'empty muted', 'Notifications nahi aayi. Dobara try karo.'));
    return;
  }
  for (const n of data.notifications) {
    const row = el('button', `notif-row${n.read ? '' : ' unread'}`);
    row.type = 'button';
    row.appendChild(avatarNode(
      n.actor ? n.actor.name : null, n.actor ? n.actor.username : null,
      false, n.actor ? n.actor.avatar : null));
    const main = el('span', 'chat-row-main');
    main.appendChild(el('span', 'notif-text', notifText(n)));
    main.appendChild(el('span', 'chat-sub', fmtTime(n.createdAt)));
    row.appendChild(main);
    row.addEventListener('click', () => {
      $('notif-backdrop').hidden = true;
      if (n.postId) openPost(n.postId);
      else if (n.actor) openProfile(n.actor.username);
    });
    list.appendChild(row);
  }
  $('notif-empty').hidden = data.notifications.length > 0;
  if (data.unread) {
    api('/api/notifications/read', { method: 'POST', body: {} })
      .then(() => setNotifBadge(0)).catch(() => {});
  }
});
$('btn-close-notif').addEventListener('click', () => { $('notif-backdrop').hidden = true; });
$('notif-backdrop').addEventListener('click', (e) => {
  if (e.target === $('notif-backdrop')) $('notif-backdrop').hidden = true;
});

// ---- You tab social (counts + grid)
async function loadMySocial() {
  if (!state.me || !state.me.username) return;
  try {
    const data = await api(`/api/users/${encodeURIComponent(state.me.username)}/profile`);
    const counts = $('you-counts');
    counts.textContent = '';
    counts.append(
      countItem(data.profile.postsCount, 'Post'),
      countItem(data.profile.followers, 'Followers', () => openFollowList(state.me.username, 'followers')),
      countItem(data.profile.following, 'Following', () => openFollowList(state.me.username, 'following'))
    );
    if (state.youGridMode === 'posts') renderYouGrid(data.posts);
    else {
      const saved = await api('/api/me/saved');
      renderYouGrid(saved.posts);
    }
  } catch (e) { console.error(e); }
}
function renderYouGrid(posts) {
  const grid = $('you-posts-grid');
  grid.textContent = '';
  const wrap = postsGrid(posts, '');
  const inner = wrap.querySelector('.posts-grid');
  if (inner) grid.replaceWith(inner), inner.id = 'you-posts-grid';
  $('you-posts-empty').hidden = !!(posts && posts.length);
  $('you-posts-empty').textContent = state.youGridMode === 'saved'
    ? 'Abhi koi post save nahi ki hai.'
    : 'Abhi koi post nahi hai. Feed tab se pehli post banao.';
}
$('chip-my-posts').addEventListener('click', () => {
  state.youGridMode = 'posts';
  $('chip-my-posts').classList.add('active');
  $('chip-saved-posts').classList.remove('active');
  loadMySocial();
});
$('chip-saved-posts').addEventListener('click', () => {
  state.youGridMode = 'saved';
  $('chip-saved-posts').classList.add('active');
  $('chip-my-posts').classList.remove('active');
  loadMySocial();
});


// ---------------------------------------------------------------- boot
hydrateIcons();
rememberQrUserFromUrl();
(async () => {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    afterLogin();
  } catch (e) {
    showView('view-login');
    if (e && /suspend|band/.test(e.message || '')) $('login-error').textContent = e.message;
  }
})();
