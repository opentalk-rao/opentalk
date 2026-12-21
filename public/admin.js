'use strict';
/* OpenTalk Admin Panel. Saara user text textContent se render hota hai. */
const $ = (id) => document.getElementById(id);

function applyTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('ot-theme', dark ? 'dark' : 'light');
  $('btn-theme').textContent = dark ? 'Light mode' : 'Dark mode';
}
applyTheme(localStorage.getItem('ot-theme') === 'dark');
$('btn-theme').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme !== 'dark');
});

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
  if (!resp.ok) {
    const err = new Error(data.error || 'Kuch gadbad ho gayi. Dobara try karo.');
    err.status = resp.status;
    err.code = data.code;
    throw err;
  }
  return data;
}
let toastTimer = null;
function toast(message, isError = false) {
  const node = $('toast');
  node.textContent = message;
  node.classList.toggle('error', isError);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4500);
}
function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('hi-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}
function verifiedBadge() {
  const node = el('span', 'verified-badge');
  node.title = 'Verified account';
  node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.8 14.5 4l3.2-.5 1 3.1 3 1.3-1.2 3 1.2 3-3 1.3-1 3.1-3.2-.5L12 20.2 9.5 17.8l-3.2.5-1-3.1-3-1.3 1.2-3-1.2-3 3-1.3 1-3.1 3.2.5Z"/><path d="m8.6 12.4 2.3 2.3 4.5-4.8" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return node;
}
function avatarNode(user) {
  const node = el('div', 'avatar');
  if (user.avatar) {
    const img = document.createElement('img');
    img.src = user.avatar;
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      node.textContent = (user.name || user.username || '?').charAt(0).toUpperCase();
    }, { once: true });
    node.appendChild(img);
  } else {
    node.textContent = (user.name || user.username || '?').charAt(0).toUpperCase();
  }
  return node;
}
function actionBtn(label, className, onClick) {
  const btn = el('button', `btn small-btn ${className}`, label);
  btn.type = 'button';
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    try { await onClick(); } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; }
  });
  return btn;
}

// ---------------------------------------------------------------- dashboard
const STAT_LABELS = [
  ['totalUsers', 'Kul users'],
  ['onlineNow', 'Abhi online'],
  ['newToday', 'Aaj naye users'],
  ['new7d', '7 din me naye'],
  ['totalChats', 'Kul chats'],
  ['groups', 'Groups'],
  ['messagesToday', 'Aaj ke messages'],
  ['callsToday', 'Aaj ki calls'],
  ['statusesActive', 'Active status'],
  ['totalPosts', 'Kul post'],
  ['postsToday', 'Aaj ki post'],
  ['totalFollows', 'Kul follow'],
  ['reportsPending', 'Pending reports'],
  ['feedbackNew', 'Naya feedback'],
  ['verifiedUsers', 'Blue tick wale'],
  ['suspendedUsers', 'Suspend users'],
];
function userItem(u, withActions) {
  const item = el('div', 'item');
  const top = el('div', 'item-top');
  top.appendChild(avatarNode(u));
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  name.appendChild(el('span', '', u.name || '(naam nahi banaya)'));
  if (u.verified) name.appendChild(verifiedBadge());
  if (u.isAdmin) name.appendChild(el('span', 'tag resolved', 'ADMIN'));
  if (u.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPEND'));
  if (u.online) name.appendChild(el('span', 'tag online', 'online'));
  main.appendChild(name);
  main.appendChild(el('div', 'item-sub',
    `${u.username ? `@${u.username} · ` : ''}${u.email}`));
  main.appendChild(el('div', 'item-sub',
    `Join: ${fmtDate(u.createdAt)} · Last active: ${u.lastSeenAt ? fmtDate(u.lastSeenAt) : 'kabhi nahi'}`));
  top.appendChild(main);
  item.appendChild(top);
  if (withActions && !u.isAdmin) {
    const actions = el('div', 'actions');
    actions.appendChild(actionBtn(
      u.verified ? 'Blue tick hatao' : 'Blue tick do', u.verified ? 'ghost' : 'primary',
      async () => {
        const data = await api(`/api/admin/users/${u.id}`, {
          method: 'PATCH', body: { verified: !u.verified },
        });
        toast(data.message);
        await Promise.all([loadUsers(), loadStats()]);
      }));
    actions.appendChild(actionBtn(
      u.suspended ? 'Suspend hatao' : 'Suspend karo', u.suspended ? 'ok' : 'warn',
      async () => {
        if (!u.suspended && !confirm(`@${u.username || u.email} ko suspend kar dein? Uska login, chat, call, status sab band ho jayega.`)) return;
        const data = await api(`/api/admin/users/${u.id}`, {
          method: 'PATCH', body: { suspended: !u.suspended },
        });
        toast(data.message);
        await Promise.all([loadUsers(), loadStats()]);
      }));
    actions.appendChild(actionBtn('Delete karo', 'danger', async () => {
      if (!confirm(`@${u.username || u.email} ko hamesha ke liye delete kar dein? Uska data wapas nahi aayega.`)) return;
      const data = await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      toast(data.message);
      await Promise.all([loadUsers(), loadStats()]);
    }));
    item.appendChild(actions);
  }
  return item;
}
async function loadStats() {
  const data = await api('/api/admin/stats');
  $('admin-who').textContent =
    `Admin: ${data.admin.name || ''} ${data.admin.username ? `@${data.admin.username}` : ''} · ${data.admin.email}`;
  const grid = $('stats-grid');
  grid.textContent = '';
  for (const [key, label] of STAT_LABELS) {
    const card = el('div', 'stat-card');
    card.appendChild(el('div', 'stat-num', String(data.stats[key] ?? 0)));
    card.appendChild(el('div', 'stat-label', label));
    grid.appendChild(card);
  }
  const recent = $('recent-signups');
  recent.textContent = '';
  for (const u of data.recentSignups) recent.appendChild(userItem(u, false));
  $('recent-empty').hidden = data.recentSignups.length > 0;
  const rb = $('badge-reports');
  rb.hidden = !data.stats.reportsPending;
  rb.textContent = String(data.stats.reportsPending || '');
  const fb = $('badge-feedback');
  fb.hidden = !data.stats.feedbackNew;
  fb.textContent = String(data.stats.feedbackNew || '');
}
$('btn-refresh-stats').addEventListener('click', async () => {
  try { await loadStats(); toast('Dashboard refresh ho gaya.'); }
  catch (e) { toast(e.message, true); }
});

// ---------------------------------------------------------------- users
let userSearchTimer = null;
async function loadUsers() {
  const q = $('user-search').value.trim();
  const data = await api(`/api/admin/users?q=${encodeURIComponent(q)}&limit=100`);
  const list = $('users-list');
  list.textContent = '';
  for (const u of data.users) list.appendChild(userItem(u, true));
  $('users-empty').hidden = data.users.length > 0;
}
$('user-search').addEventListener('input', () => {
  clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(() => loadUsers().catch((e) => toast(e.message, true)), 300);
});

// ---------------------------------------------------------------- reports
async function loadReports() {
  const status = $('reports-filter').value;
  const data = await api(`/api/admin/reports${status ? `?status=${status}` : ''}`);
  const list = $('reports-list');
  list.textContent = '';
  for (const r of data.reports) {
    const item = el('div', 'item');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', `Report: ${r.reported.name || ''} @${r.reported.username || ''}`));
    if (r.reported.verified) name.appendChild(verifiedBadge());
    if (r.reported.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPEND'));
    name.appendChild(el('span', `tag ${r.status}`, r.status));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub',
      `Report karne wala: ${r.reporter.name || ''} @${r.reporter.username || ''} · ${fmtDate(r.createdAt)} · Reported email: ${r.reported.email}`));
    item.appendChild(el('div', 'item-body', r.reason));
    if (r.post) {
      item.appendChild(el('div', 'item-sub',
        `Post #${r.post.id} (${r.post.type})${r.post.caption ? `: ${r.post.caption}` : ''}`));
    }
    const actions = el('div', 'actions');
    if (r.status !== 'resolved') {
      actions.appendChild(actionBtn('Resolve karo', 'ok', async () => {
        const d = await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'resolved' } });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (r.status !== 'dismissed') {
      actions.appendChild(actionBtn('Dismiss karo', 'ghost', async () => {
        const d = await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'dismissed' } });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (r.post) {
      actions.appendChild(actionBtn('Post delete karo', 'danger', async () => {
        if (!confirm(`Post #${r.post.id} delete kar dein?`)) return;
        const d = await api(`/api/admin/posts/${r.post.id}`, { method: 'DELETE' });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (!r.reported.suspended) {
      actions.appendChild(actionBtn('User suspend karo', 'warn', async () => {
        if (!confirm(`@${r.reported.username} ko suspend kar dein?`)) return;
        const d = await api(`/api/admin/users/${r.reported.id}`, {
          method: 'PATCH', body: { suspended: true },
        });
        toast(d.message);
        await Promise.all([loadReports(), loadStats(), loadUsers()]);
      }));
    }
    item.appendChild(actions);
    list.appendChild(item);
  }
  $('reports-empty').hidden = data.reports.length > 0;
}
$('reports-filter').addEventListener('change', () => loadReports().catch((e) => toast(e.message, true)));

// ---------------------------------------------------------------- posts moderation
async function loadPosts() {
  const q = $('post-search').value.trim();
  const data = await api(`/api/admin/posts?q=${encodeURIComponent(q)}`);
  const list = $('posts-list');
  list.textContent = '';
  for (const post of data.posts) {
    const item = el('div', 'item');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', `${post.author.name || ''} @${post.author.username || ''}`));
    if (post.author.verified) name.appendChild(verifiedBadge());
    name.appendChild(el('span', 'tag', post.type));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub',
      `${post.authorEmail || ''} · ${fmtDate(post.createdAt)} · ${post.likeCount} like · ${post.commentCount} comment`));
    if (post.caption) item.appendChild(el('div', 'item-body', post.caption));
    if (post.type === 'image' && post.mediaUrl) {
      const img = document.createElement('img');
      img.src = post.mediaUrl; img.alt = 'Post photo'; img.className = 'admin-post-media'; img.loading = 'lazy';
      item.appendChild(img);
    } else if (post.type === 'video' && post.mediaUrl) {
      const video = document.createElement('video');
      video.src = post.mediaUrl; video.controls = true; video.playsInline = true;
      video.className = 'admin-post-media'; video.preload = 'metadata';
      item.appendChild(video);
    }
    const actions = el('div', 'actions');
    actions.appendChild(actionBtn('Post delete karo', 'danger', async () => {
      if (!confirm(`@${post.author.username} ki ye post delete kar dein?`)) return;
      const d = await api(`/api/admin/posts/${post.id}`, { method: 'DELETE' });
      toast(d.message);
      await Promise.all([loadPosts(), loadStats()]);
    }));
    item.appendChild(actions);
    list.appendChild(item);
  }
  $('posts-empty').hidden = data.posts.length > 0;
}
let postSearchTimer = null;
$('post-search').addEventListener('input', () => {
  clearTimeout(postSearchTimer);
  postSearchTimer = setTimeout(() => loadPosts().catch((e) => toast(e.message, true)), 300);
});

// ---------------------------------------------------------------- feedback
const CATEGORY_LABELS = {
  bug: 'Dikkat / bug', feature: 'Naya feature', account: 'Account', other: 'Kuch aur',
};
async function loadFeedback() {
  const status = $('feedback-filter').value;
  const data = await api(`/api/admin/feedback${status ? `?status=${status}` : ''}`);
  const list = $('feedback-list');
  list.textContent = '';
  for (const f of data.feedback) {
    const item = el('div', 'item');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', `${f.user.name || ''} @${f.user.username || ''}`));
    if (f.user.verified) name.appendChild(verifiedBadge());
    name.appendChild(el('span', 'tag', CATEGORY_LABELS[f.category] || f.category));
    name.appendChild(el('span', `tag ${f.status}`, f.status));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub', `${f.user.email} · ${fmtDate(f.createdAt)}`));
    item.appendChild(el('div', 'item-body', f.message));
    if (f.adminReply) {
      item.appendChild(el('div', 'item-sub', `Tumhara reply: ${f.adminReply}`));
    }
    const actions = el('div', 'actions');
    if (f.status === 'new') {
      actions.appendChild(actionBtn('Padha hua mark karo', 'ghost', async () => {
        const d = await api(`/api/admin/feedback/${f.id}`, { method: 'PATCH', body: { status: 'read' } });
        toast(d.message);
        await Promise.all([loadFeedback(), loadStats()]);
      }));
    }
    if (f.status !== 'resolved') {
      actions.appendChild(actionBtn('Resolve karo', 'ok', async () => {
        const d = await api(`/api/admin/feedback/${f.id}`, { method: 'PATCH', body: { status: 'resolved' } });
        toast(d.message);
        await Promise.all([loadFeedback(), loadStats()]);
      }));
    }
    item.appendChild(actions);
    const replyRow = el('div', 'reply-row');
    const input = el('input');
    input.type = 'text';
    input.maxLength = 1000;
    input.placeholder = 'User ko chat me reply bhejo…';
    replyRow.appendChild(input);
    replyRow.appendChild(actionBtn('Reply bhejo', 'primary', async () => {
      const reply = input.value.trim();
      if (!reply) { toast('Pehle reply likho.', true); input.focus(); return; }
      const d = await api(`/api/admin/feedback/${f.id}`, { method: 'PATCH', body: { reply } });
      toast(d.message);
      await Promise.all([loadFeedback(), loadStats()]);
    }));
    item.appendChild(replyRow);
    list.appendChild(item);
  }
  $('feedback-empty').hidden = data.feedback.length > 0;
}
$('feedback-filter').addEventListener('change', () => loadFeedback().catch((e) => toast(e.message, true)));

// ---------------------------------------------------------------- announcements
async function loadAnnouncements() {
  const data = await api('/api/admin/announcements');
  const list = $('ann-list');
  list.textContent = '';
  for (const a of data.announcements) {
    const item = el('div', 'item');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', a.title));
    name.appendChild(el('span', `tag ${a.active ? 'resolved' : 'dismissed'}`,
      a.active ? 'CHALU' : 'BAND'));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub',
      `${fmtDate(a.createdAt)}${a.expiresAt ? ` · Khatam: ${fmtDate(a.expiresAt)}` : ' · Koi expiry nahi'}`));
    item.appendChild(el('div', 'item-body', a.body));
    const actions = el('div', 'actions');
    actions.appendChild(actionBtn(a.active ? 'Band karo' : 'Chalu karo', 'ghost', async () => {
      const d = await api(`/api/admin/announcements/${a.id}`, {
        method: 'PATCH', body: { active: !a.active },
      });
      toast(d.message);
      await loadAnnouncements();
    }));
    actions.appendChild(actionBtn('Delete karo', 'danger', async () => {
      if (!confirm('Ye announcement delete kar dein?')) return;
      const d = await api(`/api/admin/announcements/${a.id}`, { method: 'DELETE' });
      toast(d.message);
      await loadAnnouncements();
    }));
    item.appendChild(actions);
    list.appendChild(item);
  }
  $('ann-empty').hidden = data.announcements.length > 0;
}
$('btn-create-ann').addEventListener('click', async () => {
  const btn = $('btn-create-ann');
  if (btn.disabled) return;
  const title = $('ann-title').value.trim();
  const body = $('ann-body').value.trim();
  if (!title || !body) { toast('Title aur baat dono likho.', true); return; }
  btn.disabled = true;
  btn.textContent = 'Lag raha hai…';
  try {
    const data = await api('/api/admin/announcements', {
      method: 'POST',
      body: { title, body, expiresInDays: Number($('ann-days').value) },
    });
    toast(data.message);
    $('ann-title').value = '';
    $('ann-body').value = '';
    await loadAnnouncements();
  } catch (e) {
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Announcement lagao';
  }
});

// ---------------------------------------------------------------- audit
const ACTION_LABELS = {
  'user.verify': 'Blue tick diya', 'user.unverify': 'Blue tick hataya',
  'user.suspend': 'User suspend kiya', 'user.unsuspend': 'Suspend hataya',
  'user.delete': 'User delete kiya',
  'report.resolved': 'Report resolve ki', 'report.dismissed': 'Report dismiss ki',
  'report.pending': 'Report pending me ki',
  'feedback.read': 'Feedback padha', 'feedback.resolved': 'Feedback resolve kiya',
  'feedback.new': 'Feedback naya mark kiya', 'feedback.reply': 'Feedback ka reply bheja',
  'announcement.create': 'Announcement lagaya', 'announcement.on': 'Announcement chalu kiya',
  'announcement.off': 'Announcement band kiya', 'announcement.delete': 'Announcement delete kiya',
};
async function loadAudit() {
  const data = await api('/api/admin/audit');
  const list = $('audit-list');
  list.textContent = '';
  for (const a of data.audit) {
    const item = el('div', 'item');
    item.appendChild(el('div', 'item-name', ACTION_LABELS[a.action] || a.action));
    item.appendChild(el('div', 'item-sub',
      `${fmtDate(a.createdAt)} · ${a.adminEmail || ''}${a.detail ? ` · ${a.detail}` : ''}`));
    list.appendChild(item);
  }
  $('audit-empty').hidden = data.audit.length > 0;
}

// ---------------------------------------------------------------- tabs + boot
const LOADERS = {
  dashboard: loadStats, users: loadUsers, posts: loadPosts, reports: loadReports,
  feedback: loadFeedback, announcements: loadAnnouncements, audit: loadAudit,
};
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    const name = tab.dataset.section;
    for (const key of Object.keys(LOADERS)) {
      $(`section-${key}`).hidden = key !== name;
    }
    LOADERS[name]().catch((e) => toast(e.message, true));
  });
});
(async () => {
  try {
    await loadStats();
    $('state-loading').hidden = true;
    $('panel').hidden = false;
    loadUsers().catch(() => {});
  } catch (e) {
    $('state-loading').hidden = true;
    $('state-denied').hidden = false;
    if (e.status === 401) {
      $('denied-title').textContent = 'Pehle login karo';
      $('denied-text').textContent =
        'Admin panel ke liye pehle OpenTalk me owner wale email se login karo, phir ye page dobara kholo.';
      $('admin-who').textContent = 'Login nahi hai';
    } else {
      $('denied-text').textContent = e.message;
      $('admin-who').textContent = 'Admin access nahi hai';
    }
  }
})();
