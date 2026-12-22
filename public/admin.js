'use strict';
/* OpenTalk Admin Panel. All user text is rendered with textContent. */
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
    const err = new Error(data.error || 'Something went wrong. Please try again.');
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
  return new Date(ts).toLocaleString('en-IN', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}
// Badge: none/blue/silver/golden tick, owner crown + special title pill.
// If verified:true, blue tick is the fallback (old data).
const BADGE_OPTIONS = [
  ['none', 'No badge'],
  ['blue', 'Blue tick'],
  ['silver', 'Silver tick'],
  ['golden', 'Golden tick'],
  ['owner', 'Owner crown'],
];
const BADGE_LABELS = {
  blue: 'Blue tick — verified account',
  silver: 'Silver tick — special verified account',
  golden: 'Golden tick — most special verified account',
  owner: 'Owner — owner of OpenTalk',
};
function badgeKindOf(user) {
  if (!user) return 'none';
  let kind = user.badge || 'none';
  if (!BADGE_LABELS[kind]) kind = 'none';
  if (kind === 'none' && user.verified) kind = 'blue';
  return kind;
}
function badgeNode(user) {
  const kind = typeof user === 'string' ? user : badgeKindOf(user);
  if (!BADGE_LABELS[kind]) return null;
  const node = el('span', `verified-badge user-badge badge-${kind}`);
  node.title = BADGE_LABELS[kind];
  node.setAttribute('aria-label', BADGE_LABELS[kind]);
  if (kind === 'owner') {
    node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" stroke="rgba(120,72,0,.55)" stroke-width="1" stroke-linejoin="round" d="M3 8.2 7.4 12 12 4.8 16.6 12 21 8.2l-1.7 9.3H4.7Z"/><circle cx="3" cy="6.4" r="1.7" fill="currentColor"/><circle cx="12" cy="3.4" r="1.7" fill="currentColor"/><circle cx="21" cy="6.4" r="1.7" fill="currentColor"/><path d="M5.4 20.4h13.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  } else {
    node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.8 14.5 4l3.2-.5 1 3.1 3 1.3-1.2 3 1.2 3-3 1.3-1 3.1-3.2-.5L12 20.2 9.5 17.8l-3.2.5-1-3.1-3-1.3 1.2-3-1.2-3 3-1.3 1-3.1 3.2.5Z"/><path d="m8.6 12.4 2.3 2.3 4.5-4.8" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  return node;
}
function verifiedBadge() { return badgeNode('blue'); }
function appendBadgeTitle(nameEl, user) {
  const badge = badgeNode(user);
  if (badge) {
    const animCls = typeof effectClass === 'function'
      ? effectClass('badgeAnim', effectsOfUser(user).badgeAnim) : null;
    if (animCls) badge.classList.add(animCls);
    nameEl.appendChild(badge);
  }
  let title = user && user.title ? String(user.title).trim().slice(0, 40) : '';
  if (!title && badgeKindOf(user) === 'owner') title = 'Founder';
  if (title) {
    const pill = el('span', `title-pill title-${badgeKindOf(user)}`, title);
    pill.title = title;
    nameEl.appendChild(pill);
  }
}
function avatarNode(user) {
  const node = el('div', 'avatar');
  if (typeof applyAvatarFrame === 'function') applyAvatarFrame(node, user);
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
  ['totalUsers', 'Total users'],
  ['onlineNow', 'Online now'],
  ['newToday', 'New users today'],
  ['new7d', 'New in 7 days'],
  ['totalChats', 'Total chats'],
  ['groups', 'Groups'],
  ['messagesToday', 'Messages today'],
  ['callsToday', 'Calls today'],
  ['statusesActive', 'Active status'],
  ['totalPosts', 'Total posts'],
  ['totalReels', 'Total reels'],
  ['postsToday', 'Posts today'],
  ['totalFollows', 'Total follows'],
  ['reportsPending', 'Pending reports'],
  ['feedbackNew', 'New feedback'],
  ['verifiedUsers', 'Users with a badge'],
  ['suspendedUsers', 'Suspended users'],
];
function userItem(u, withActions) {
  const item = el('div', 'item');
  const top = el('div', 'item-top');
  top.appendChild(avatarNode(u));
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  const userNameText = el('span', '', u.name || '(no name set)');
  if (typeof effectClass === 'function') {
    const nameCls = effectClass('name', effectsOfUser(u).name);
    if (nameCls) userNameText.classList.add('effect-name-text', nameCls);
  }
  name.appendChild(userNameText);
  appendBadgeTitle(name, u);
  if (u.isAdmin) name.appendChild(el('span', 'tag resolved', 'ADMIN'));
  if (u.isBot) name.appendChild(el('span', 'tag pending', 'BOT'));
  if (u.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPENDED'));
  if (u.online) name.appendChild(el('span', 'tag online', 'online'));
  main.appendChild(name);
  main.appendChild(el('div', 'item-sub',
    `${u.username ? `@${u.username} · ` : ''}${u.email}`));
  main.appendChild(el('div', 'item-sub',
    `Join: ${fmtDate(u.createdAt)} · Last active: ${u.lastSeenAt ? fmtDate(u.lastSeenAt) : 'never'}`));
  top.appendChild(main);
  item.appendChild(top);
  if (withActions) {
    const badgeRow = el('div', 'badge-controls');
    const badgeLabel = el('label', 'badge-control-label', 'Badge');
    const badgeSelect = document.createElement('select');
    badgeSelect.className = 'badge-select';
    badgeSelect.setAttribute('aria-label', 'Choose a badge');
    for (const [value, label] of BADGE_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = label;
      badgeSelect.appendChild(opt);
    }
    badgeSelect.value = badgeKindOf(u);
    badgeLabel.appendChild(badgeSelect);
    const titleLabel = el('label', 'badge-control-label badge-title-label', 'Special title (up to 40 characters)');
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'badge-title-input';
    titleInput.maxLength = 40;
    titleInput.placeholder = 'Example: Founder, Creator, VIP';
    titleInput.value = u.title || '';
    titleInput.setAttribute('aria-label', 'Special title');
    titleLabel.appendChild(titleInput);
    const preview = el('span', 'badge-preview');
    const syncPreview = () => {
      preview.textContent = '';
      appendBadgeTitle(preview, { badge: badgeSelect.value, title: titleInput.value.trim() || null });
      if (!preview.childNodes.length) preview.appendChild(el('span', 'muted small', 'no badge'));
    };
    badgeSelect.addEventListener('change', syncPreview);
    titleInput.addEventListener('input', syncPreview);
    syncPreview();
    const saveBadge = actionBtn('Save badge', 'primary', async () => {
      const title = titleInput.value.trim().slice(0, 40);
      const data = await api(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: { badge: badgeSelect.value, title: title || null },
      });
      u.badge = badgeSelect.value;
      u.title = title || null;
      u.verified = badgeSelect.value !== 'none';
      toast(data.message || 'Badge saved.');
      await Promise.all([loadUsers(), loadStats()]);
    });
    badgeRow.append(badgeLabel, titleLabel, preview, saveBadge);
    item.appendChild(badgeRow);
  }
  if (withActions && !u.isAdmin) {
    const actions = el('div', 'actions');
    actions.appendChild(actionBtn(
      u.suspended ? 'Remove suspend' : 'Suspend', u.suspended ? 'ok' : 'warn',
      async () => {
        if (!u.suspended && !confirm(`@${u.username || u.email}: suspend this user? Their login, chat, calls and status will all stop.`)) return;
        const data = await api(`/api/admin/users/${u.id}`, {
          method: 'PATCH', body: { suspended: !u.suspended },
        });
        toast(data.message);
        await Promise.all([loadUsers(), loadStats()]);
      }));
    actions.appendChild(actionBtn('Delete', 'danger', async () => {
      if (!confirm(`@${u.username || u.email}: delete forever? Their data cannot come back.`)) return;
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
  if (data.admin && data.admin.id) adminSelf = data.admin;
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
  try { await loadStats(); loadAnalytics(); toast('Dashboard refreshed.'); }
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
    appendBadgeTitle(name, r.reported);
    if (r.reported.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPENDED'));
    name.appendChild(el('span', `tag ${r.status}`, r.status));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub',
      `Reported by: ${r.reporter.name || ''} @${r.reporter.username || ''} · ${fmtDate(r.createdAt)} · Reported email: ${r.reported.email}`));
    item.appendChild(el('div', 'item-body', r.reason));
    if (r.post) {
      item.appendChild(el('div', 'item-sub',
        `Post #${r.post.id} (${r.post.type})${r.post.caption ? `: ${r.post.caption}` : ''}`));
    }
    const actions = el('div', 'actions');
    if (r.status !== 'resolved') {
      actions.appendChild(actionBtn('Resolve', 'ok', async () => {
        const d = await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'resolved' } });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (r.status !== 'dismissed') {
      actions.appendChild(actionBtn('Dismiss', 'ghost', async () => {
        const d = await api(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: { status: 'dismissed' } });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (r.post) {
      actions.appendChild(actionBtn('Delete post', 'danger', async () => {
        if (!confirm(`Post #${r.post.id} — delete this?`)) return;
        const d = await api(`/api/admin/posts/${r.post.id}`, { method: 'DELETE' });
        toast(d.message);
        await Promise.all([loadReports(), loadStats()]);
      }));
    }
    if (!r.reported.suspended) {
      actions.appendChild(actionBtn('Suspend user', 'warn', async () => {
        if (!confirm(`@${r.reported.username}: suspend this user?`)) return;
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
    appendBadgeTitle(name, post.author);
    name.appendChild(el('span', 'tag', post.type));
    if (post.featured) name.appendChild(el('span', 'tag resolved', 'FEATURED'));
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
    actions.appendChild(actionBtn(post.featured ? 'Remove featured' : 'Make featured', post.featured ? 'ghost' : 'ok', async () => {
      const d = await api(`/api/admin/content/posts/${post.id}`, {
        method: 'PATCH', body: { featured: !post.featured },
      });
      toast(d.message || (post.featured ? 'Featured removed.' : 'Now featured.'));
      await loadPosts();
    }));
    actions.appendChild(actionBtn('Delete post', 'danger', async () => {
      if (!confirm(`@${post.author.username}: delete this post?`)) return;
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
  bug: 'Problem / bug', feature: 'New feature', account: 'Account', other: 'Something else',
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
    appendBadgeTitle(name, f.user);
    name.appendChild(el('span', 'tag', CATEGORY_LABELS[f.category] || f.category));
    name.appendChild(el('span', `tag ${f.status}`, f.status));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub', `${f.user.email} · ${fmtDate(f.createdAt)}`));
    item.appendChild(el('div', 'item-body', f.message));
    if (f.adminReply) {
      item.appendChild(el('div', 'item-sub', `Your reply: ${f.adminReply}`));
    }
    const actions = el('div', 'actions');
    if (f.status === 'new') {
      actions.appendChild(actionBtn('Mark as read', 'ghost', async () => {
        const d = await api(`/api/admin/feedback/${f.id}`, { method: 'PATCH', body: { status: 'read' } });
        toast(d.message);
        await Promise.all([loadFeedback(), loadStats()]);
      }));
    }
    if (f.status !== 'resolved') {
      actions.appendChild(actionBtn('Resolve', 'ok', async () => {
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
    input.placeholder = 'Send a reply to the user in chat…';
    replyRow.appendChild(input);
    replyRow.appendChild(actionBtn('Send reply', 'primary', async () => {
      const reply = input.value.trim();
      if (!reply) { toast('Write a reply first.', true); input.focus(); return; }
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
      a.active ? 'ON' : 'OFF'));
    item.appendChild(name);
    item.appendChild(el('div', 'item-sub',
      `${fmtDate(a.createdAt)}${a.expiresAt ? ` · Ends: ${fmtDate(a.expiresAt)}` : ' · No expiry'}`));
    item.appendChild(el('div', 'item-body', a.body));
    const actions = el('div', 'actions');
    actions.appendChild(actionBtn(a.active ? 'Turn off' : 'Turn on', 'ghost', async () => {
      const d = await api(`/api/admin/announcements/${a.id}`, {
        method: 'PATCH', body: { active: !a.active },
      });
      toast(d.message);
      await loadAnnouncements();
    }));
    actions.appendChild(actionBtn('Delete', 'danger', async () => {
      if (!confirm('Delete this announcement?')) return;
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
  if (!title || !body) { toast('Write both a title and a message.', true); return; }
  btn.disabled = true;
  btn.textContent = 'Posting…';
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
    btn.textContent = 'Post announcement';
  }
});

// ---------------------------------------------------------------- audit
const ACTION_LABELS = {
  'user.verify': 'Blue tick given', 'user.unverify': 'Blue tick removed', 'user.badge': 'Badge/title changed', 'user.effects': 'Special effects changed',
  'user.suspend': 'User suspended', 'user.unsuspend': 'Suspend removed',
  'user.delete': 'User deleted',
  'report.resolved': 'Report resolved', 'report.dismissed': 'Report dismissed',
  'report.pending': 'Report set to pending',
  'feedback.read': 'Feedback read', 'feedback.resolved': 'Feedback resolved',
  'feedback.new': 'Feedback marked as new', 'feedback.reply': 'Feedback reply sent',
  'content.delete': 'Content deleted', 'content.featured': 'Featured changed',
  'settings.update': 'Site settings changed', 'reel.delete': 'Reel deleted',
  'announcement.create': 'Announcement posted', 'announcement.on': 'Announcement turned on',
  'announcement.off': 'Announcement turned off', 'announcement.delete': 'Announcement deleted',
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


// ---------------------------------------------------------------- analytics
let analyticsDays = 7;
async function loadAnalytics(days = analyticsDays) {
  analyticsDays = days;
  $('btn-analytics-7').className = `btn small-btn ${days === 7 ? 'primary' : 'ghost'}`;
  $('btn-analytics-30').className = `btn small-btn ${days === 30 ? 'primary' : 'ghost'}`;
  const chart = $('analytics-chart');
  chart.textContent = '';
  chart.appendChild(el('p', 'muted small', 'Loading analytics…'));
  try {
    const data = await api(`/api/admin/analytics?days=${days}`);
    const series = data.series || data.days || data.analytics || [];
    chart.textContent = '';
    $('analytics-empty').hidden = series.length > 0;
    if (!series.length) return;
    const max = Math.max(1, ...series.flatMap((d) => [d.users || 0, d.posts || 0, d.reels || 0]));
    for (const d of series) {
      const group = el('div', 'chart-group');
      const bars = el('div', 'chart-bars');
      for (const key of ['users', 'posts', 'reels']) {
        const bar = el('div', `chart-bar ${key}`);
        const value = d[key] || 0;
        bar.style.height = `${Math.max(2, Math.round((value / max) * 100))}%`;
        bar.title = `${key}: ${value}`;
        bars.appendChild(bar);
      }
      group.appendChild(bars);
      const label = d.date
        ? new Date(d.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
        : (d.label || '');
      group.appendChild(el('span', 'chart-label', label));
      group.title = `${label} · Users ${d.users || 0} · Posts ${d.posts || 0} · Reels ${d.reels || 0}`;
      chart.appendChild(group);
    }
  } catch (e) {
    chart.textContent = '';
    $('analytics-empty').hidden = false;
    $('analytics-empty').textContent = `Could not load analytics: ${e.message}`;
  }
}
$('btn-analytics-7').addEventListener('click', () => loadAnalytics(7));
$('btn-analytics-30').addEventListener('click', () => loadAnalytics(30));

// ---------------------------------------------------------------- moderation
let moderationType = 'posts';
const MOD_LABELS = { posts: 'Post', reels: 'Reel', status: 'Status', comments: 'Comment' };
async function loadModeration(type = moderationType) {
  moderationType = type;
  document.querySelectorAll('.mod-chip').forEach((c) => c.classList.toggle('active', c.dataset.modType === type));
  const list = $('moderation-list');
  list.textContent = '';
  list.appendChild(el('p', 'muted small', 'Loading content…'));
  try {
    const data = await api(`/api/admin/content?type=${encodeURIComponent(type)}`);
    const items = data.items || data[type] || data.content || [];
    list.textContent = '';
    for (const item of items) list.appendChild(moderationItem(type, item));
    $('moderation-empty').hidden = items.length > 0;
  } catch (e) {
    list.textContent = '';
    $('moderation-empty').hidden = false;
    $('moderation-empty').textContent = e.message;
  }
}
function moderationItem(type, item) {
  const node = el('div', 'item');
  const author = item.author || item.user || {};
  const name = el('div', 'item-name');
  name.appendChild(el('span', '', `${author.name || ''} @${author.username || ''}`.trim() || MOD_LABELS[type]));
  appendBadgeTitle(name, author);
  name.appendChild(el('span', 'tag', MOD_LABELS[type]));
  if (item.featured) name.appendChild(el('span', 'tag resolved', 'FEATURED'));
  if (item.type && type === 'status') name.appendChild(el('span', 'tag', item.type));
  node.appendChild(name);
  node.appendChild(el('div', 'item-sub',
    `${item.authorEmail || author.email || ''} · ${fmtDate(item.createdAt)}${item.likeCount != null ? ` · ${item.likeCount} like` : ''}${item.commentCount != null ? ` · ${item.commentCount} comment` : ''}`));
  const text = item.caption || item.body || '';
  if (text) node.appendChild(el('div', 'item-body', text));
  const mediaUrl = item.mediaUrl || (item.mediaItems && item.mediaItems[0] && item.mediaItems[0].url);
  const mediaType = item.type || (item.mediaItems && item.mediaItems[0] && item.mediaItems[0].type);
  if (mediaUrl && (mediaType === 'image' || type === 'posts' || type === 'status')) {
    if (mediaType !== 'video' && type !== 'reels') {
      const img = document.createElement('img');
      img.src = mediaUrl; img.alt = 'Content photo'; img.className = 'admin-post-media'; img.loading = 'lazy';
      img.addEventListener('error', () => img.remove(), { once: true });
      node.appendChild(img);
    }
  }
  if (mediaUrl && (mediaType === 'video' || type === 'reels')) {
    const video = document.createElement('video');
    video.src = mediaUrl; video.controls = true; video.playsInline = true;
    video.className = 'admin-post-media'; video.preload = 'metadata';
    node.appendChild(video);
  }
  const actions = el('div', 'actions');
  if (type === 'posts' || type === 'reels') {
    actions.appendChild(actionBtn(item.featured ? 'Remove featured' : 'Make featured', item.featured ? 'ghost' : 'ok', async () => {
      const d = await api(`/api/admin/content/${type}/${item.id}`, {
        method: 'PATCH', body: { featured: !item.featured },
      });
      toast(d.message || (item.featured ? 'Featured removed.' : 'Now featured.'));
      await loadModeration(type);
    }));
  }
  actions.appendChild(actionBtn(`Delete ${MOD_LABELS[type]}`, 'danger', async () => {
    if (!confirm(`Delete this ${MOD_LABELS[type].toLowerCase()} forever?`)) return;
    const d = await api(`/api/admin/content/${type}/${item.id}${item.kind ? `?kind=${encodeURIComponent(item.kind)}` : ''}`, { method: 'DELETE' });
    toast(d.message || 'Deleted.');
    await loadModeration(type);
    loadStats().catch(() => {});
  }));
  node.appendChild(actions);
  return node;
}
document.querySelectorAll('.mod-chip').forEach((chip) => {
  chip.addEventListener('click', () => loadModeration(chip.dataset.modType));
});

// ---------------------------------------------------------------- settings
async function loadSettings() {
  const data = await api('/api/admin/settings');
  const settings = data.settings || data;
  $('set-maintenance').checked = !!(settings.maintenanceMode || settings.maintenance);
  $('set-registration').checked = settings.registrationOpen !== false && settings.registration !== false;
  const words = settings.wordFilter || settings.word_filter || settings.blockedWords || [];
  $('set-word-filter').value = Array.isArray(words) ? words.join('\n') : String(words || '');
  $('set-file-sharing').checked = settings.fileSharingEnabled !== false;
  $('set-file-max').value = settings.fileMaxMb || 25;
  $('settings-msg').textContent = '';
  const google = settings.googleLogin || {};
  const gStatus = $('google-login-status');
  if (gStatus) {
    gStatus.textContent = google.configured
      ? '✅ Google login is on — GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.'
      : '⚠️ Google login setup is pending — GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set in Railway Variables. Follow the steps below.';
  }
  const gUri = $('google-redirect-uri');
  if (gUri && google.redirectUri) gUri.textContent = google.redirectUri;
}
$('btn-save-settings').addEventListener('click', async () => {
  const btn = $('btn-save-settings');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const wordFilter = $('set-word-filter').value.split('\n').map((w) => w.trim()).filter(Boolean);
    const data = await api('/api/admin/settings', {
      method: 'PATCH',
      body: {
        maintenanceMode: $('set-maintenance').checked,
        registrationOpen: $('set-registration').checked,
        fileSharingEnabled: $('set-file-sharing').checked,
        fileMaxMb: Number($('set-file-max').value) || 25,
        wordFilter,
      },
    });
    $('settings-msg').textContent = data.message || 'Settings saved.';
    toast(data.message || 'Settings saved.');
  } catch (e) {
    $('settings-msg').textContent = e.message;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save settings';
  }
});



// ---------------------------------------------------------------- special effects
let effectTemplates = null;
let effectsSelectedUser = null;
let adminSelf = null;
const EFFECT_CATEGORIES = [
  ['frame', 'frames', 'Avatar frame', 'effects-frame', 'gallery-frames'],
  ['name', 'nameEffects', 'Name color', 'effects-name', 'gallery-name'],
  ['bg', 'backgrounds', 'Profile background', 'effects-bg', 'gallery-bg'],
  ['badgeAnim', 'badgeAnims', 'Badge animation', 'effects-badge-anim', 'gallery-badge-anim'],
];
function sanitizeEffectId(id) {
  return String(id || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function canonicalEffect(kind, id) {
  const v = sanitizeEffectId(id);
  if (!v || v === 'none') return null;
  if (kind === 'frame') {
    if (/gold/.test(v)) return 'golden-glow';
    if (/blue|neela|gradient/.test(v)) return 'blue-gradient';
    if (/flame|fire/.test(v)) return 'flame';
    if (/frost|ice|snow/.test(v)) return 'frost';
    if (/lightning|thunder|bijli/.test(v)) return 'lightning';
    if (/rainbow/.test(v)) return 'rainbow';
    if (/crown|royal/.test(v)) return 'royal-crown';
    if (/vip|shine|diamond/.test(v)) return 'vip-shine';
  }
  if (kind === 'bg') {
    if (/sunset/.test(v)) return 'sunset';
    if (/ocean|sea|neela|blue/.test(v)) return 'ocean';
    if (/galaxy|star|space/.test(v)) return 'galaxy';
    if (/royal|dark|gold/.test(v)) return 'dark-royal';
  }
  if (kind === 'name') {
    if (/gold/.test(v)) return 'golden';
    if (/rainbow/.test(v)) return 'rainbow';
    if (/pink|rose/.test(v)) return 'pink';
    if (/purple|violet/.test(v)) return 'purple';
    if (/green|emerald/.test(v)) return 'green';
    if (/flame|fire|red/.test(v)) return 'flame';
    if (/silver/.test(v)) return 'silver';
    if (/sunset/.test(v)) return 'sunset';
    if (/ocean/.test(v)) return 'ocean';
    if (/galaxy/.test(v)) return 'galaxy';
    if (/frost|ice/.test(v)) return 'frost';
    if (/blue|neela/.test(v)) return 'blue';
  }
  if (kind === 'badgeAnim') {
    if (/pulse|heartbeat/.test(v)) return 'pulse';
    if (/bounce|jump/.test(v)) return 'bounce';
    if (/float/.test(v)) return 'float';
    if (/spin|rotate/.test(v)) return 'spin';
    if (/shine|sparkle/.test(v)) return 'shine';
    if (/glow/.test(v)) return 'glow';
  }
  return v;
}
function effectClass(kind, id) {
  const canon = canonicalEffect(kind, id);
  if (!canon) return null;
  const prefix = kind === 'frame' ? 'effect-frame-'
    : kind === 'name' ? 'effect-name-'
    : kind === 'bg' ? 'effect-bg-' : 'effect-badge-anim-';
  return `${prefix}${canon}`;
}
function effectsOfUser(user) {
  const fx = (user && user.effects) || {};
  const out = {
    frame: fx.frame || 'none', name: fx.name || 'none',
    bg: fx.bg || 'none', badgeAnim: fx.badgeAnim || 'none',
  };
  if (user && user.badge === 'owner') {
    if (out.frame === 'none') out.frame = 'golden-glow';
    if (out.bg === 'none') out.bg = 'dark-royal';
  }
  return out;
}
function applyAvatarFrame(node, user) {
  for (const cls of [...node.classList]) {
    if (cls.startsWith('effect-frame-')) node.classList.remove(cls);
  }
  const cls = effectClass('frame', effectsOfUser(user).frame);
  if (cls) node.classList.add(cls);
  return node;
}
function normalizeTemplates(data) {
  const pick = (list) => (Array.isArray(list) ? list : []).map((t) => (
    typeof t === 'string' ? { id: t, label: t } : { id: t.id, label: t.label || t.id }
  )).filter((t) => t.id);
  return {
    frames: pick(data && data.frames),
    nameEffects: pick(data && (data.nameEffects || data.names)),
    backgrounds: pick(data && (data.backgrounds || data.bgs)),
    badgeAnims: pick(data && (data.badgeAnims || data.badgeAnimations)),
  };
}
async function loadEffectTemplates() {
  if (effectTemplates) return effectTemplates;
  const data = await api('/api/effects/templates');
  effectTemplates = normalizeTemplates(data);
  return effectTemplates;
}
function effectSelectValue(selectId) {
  const select = $(selectId);
  return select ? select.value : 'none';
}
function currentEditorEffects() {
  return {
    frame: effectSelectValue('effects-frame'),
    name: effectSelectValue('effects-name'),
    bg: effectSelectValue('effects-bg'),
    badgeAnim: effectSelectValue('effects-badge-anim'),
  };
}
function syncEffectsPreview() {
  const preview = $('effects-preview');
  if (!preview || !effectsSelectedUser) return;
  const fx = currentEditorEffects();
  const user = { ...effectsSelectedUser, effects: fx };
  preview.textContent = '';
  preview.className = 'effects-preview';
  const bgCls = effectClass('bg', fx.bg);
  if (bgCls) preview.classList.add(bgCls);
  preview.appendChild(avatarNode(user));
  const nameWrap = el('div', 'item-main');
  const name = el('div', 'item-name');
  const nameText = el('span', '', user.name || `@${user.username || ''}`);
  const nameCls = effectClass('name', fx.name);
  if (nameCls) nameText.classList.add('effect-name-text', nameCls);
  name.appendChild(nameText);
  appendBadgeTitle(name, user);
  nameWrap.appendChild(name);
  nameWrap.appendChild(el('div', 'item-sub', user.username ? `@${user.username}` : user.email || ''));
  preview.appendChild(nameWrap);
  // gallery selected state
  document.querySelectorAll('.effect-card').forEach((card) => {
    card.classList.toggle('selected', fx[card.dataset.category] === card.dataset.effectId);
  });
}
function fillEffectSelects() {
  for (const [key, templateKey, , selectId] of EFFECT_CATEGORIES) {
    const select = $(selectId);
    select.textContent = '';
    const noneOpt = document.createElement('option');
    noneOpt.value = 'none'; noneOpt.textContent = 'None (remove)';
    select.appendChild(noneOpt);
    for (const t of effectTemplates[templateKey]) {
      const opt = document.createElement('option');
      opt.value = t.id; opt.textContent = t.label;
      select.appendChild(opt);
    }
    select.onchange = syncEffectsPreview;
  }
}
function renderEffectsGrants() {
  const box = $('effects-grants');
  box.textContent = '';
  const granted = new Set((effectsSelectedUser && effectsSelectedUser.grantedEffects) || []);
  const grantedNorm = new Set([...granted].map((g) => sanitizeEffectId(String(g).split(/[:/]/).pop())));
  for (const [key, templateKey, label] of EFFECT_CATEGORIES) {
    for (const t of effectTemplates[templateKey]) {
      const row = el('label', 'grant-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'grant-checkbox';
      cb.dataset.effectId = t.id;
      cb.dataset.category = key;
      cb.checked = granted.has(t.id) || grantedNorm.has(sanitizeEffectId(t.id));
      row.append(cb, el('span', '', `${label}: ${t.label}`));
      box.appendChild(row);
    }
  }
  if (!box.childNodes.length) {
    box.appendChild(el('p', 'muted small', 'No template found to grant.'));
  }
}
function selectEffectsUser(user) {
  effectsSelectedUser = user;
  document.querySelectorAll('.effects-user-row').forEach((row) => {
    row.classList.toggle('selected', String(row.dataset.userId) === String(user.id));
  });
  $('effects-editor').hidden = false;
  $('effects-editor-title').textContent =
    `${user.name || ''} ${user.username ? `@${user.username}` : ''} — set effects`.trim();
  $('effects-msg').textContent = '';
  const fx = user.effects || {};
  for (const [key, , , selectId] of EFFECT_CATEGORIES) {
    const select = $(selectId);
    const value = fx[key] || 'none';
    select.value = [...select.options].some((o) => o.value === value) ? value : 'none';
  }
  renderEffectsGrants();
  syncEffectsPreview();
  $('effects-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function loadEffectsUsers() {
  const q = $('effects-user-search').value.trim();
  const data = await api(`/api/admin/users?q=${encodeURIComponent(q)}&limit=50`);
  const list = $('effects-user-list');
  list.textContent = '';
  for (const u of data.users) {
    if (u.isAdmin && !adminSelf) adminSelf = u;
    const row = el('button', 'effects-user-row');
    row.type = 'button';
    row.dataset.userId = u.id;
    row.appendChild(avatarNode(u));
    const main = el('span', 'effects-user-main');
    const name = el('span', 'item-name');
    const nameText = el('span', '', u.name || '(no name set)');
    const nameCls = effectClass('name', effectsOfUser(u).name);
    if (nameCls) nameText.classList.add('effect-name-text', nameCls);
    name.appendChild(nameText);
    appendBadgeTitle(name, u);
    if (u.isAdmin) name.appendChild(el('span', 'tag resolved', 'OWNER/ADMIN'));
    main.appendChild(name);
    main.appendChild(el('span', 'item-sub', `${u.username ? `@${u.username} · ` : ''}${u.email}`));
    row.appendChild(main);
    if (effectsSelectedUser && String(effectsSelectedUser.id) === String(u.id)) row.classList.add('selected');
    row.addEventListener('click', () => selectEffectsUser(u));
    list.appendChild(row);
  }
  $('effects-users-empty').hidden = data.users.length > 0;
  return data.users;
}
function renderEffectsGallery() {
  for (const [key, templateKey, , selectId, galleryId] of EFFECT_CATEGORIES) {
    const gallery = $(galleryId);
    gallery.textContent = '';
    const noneCard = el('button', 'effect-card');
    noneCard.type = 'button';
    noneCard.dataset.category = key;
    noneCard.dataset.effectId = 'none';
    noneCard.append(el('span', 'muted', 'None'), el('span', 'effect-card-label', 'Remove effect'));
    noneCard.addEventListener('click', () => {
      $(selectId).value = 'none';
      syncEffectsPreview();
      if (!effectsSelectedUser) toast('Choose a user above first, then press Save.');
    });
    gallery.appendChild(noneCard);
    for (const t of effectTemplates[templateKey]) {
      const card = el('button', 'effect-card');
      card.type = 'button';
      card.dataset.category = key;
      card.dataset.effectId = t.id;
      if (key === 'frame') {
        const av = el('span', 'avatar', 'R');
        const cls = effectClass('frame', t.id);
        if (cls) av.classList.add(cls);
        card.appendChild(av);
      } else if (key === 'name') {
        const sample = el('span', 'effect-name-sample', 'Rao Kumar');
        const cls = effectClass('name', t.id);
        if (cls) sample.classList.add('effect-name-text', cls);
        card.appendChild(sample);
      } else if (key === 'bg') {
        const swatch = el('span', 'effect-bg-swatch');
        const cls = effectClass('bg', t.id);
        if (cls) swatch.classList.add(cls);
        card.appendChild(swatch);
      } else {
        const sample = el('span', 'effect-badge-sample user-badge badge-golden');
        const cls = effectClass('badgeAnim', t.id);
        if (cls) sample.classList.add(cls);
        sample.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.8 14.5 4l3.2-.5 1 3.1 3 1.3-1.2 3 1.2 3-3 1.3-1 3.1-3.2-.5L12 20.2 9.5 17.8l-3.2.5-1-3.1-3-1.3 1.2-3-1.2-3 3-1.3 1-3.1 3.2.5Z"/><path d="m8.6 12.4 2.3 2.3 4.5-4.8" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        card.appendChild(sample);
      }
      card.appendChild(el('span', 'effect-card-label', t.label));
      card.addEventListener('click', () => {
        $(selectId).value = t.id;
        syncEffectsPreview();
        if (!effectsSelectedUser) toast('Choose a user above first, then press Save.');
        else $('effects-msg').textContent = `${t.label} selected — it will apply when you press Save.`;
      });
      gallery.appendChild(card);
    }
  }
  const total = EFFECT_CATEGORIES.reduce((sum, [, k]) => sum + effectTemplates[k].length, 0);
  $('effects-gallery-note').textContent = total
    ? ''
    : 'The template list is empty — no effect templates came from the server.';
}
async function loadEffectsAdmin() {
  await loadEffectTemplates();
  fillEffectSelects();
  renderEffectsGallery();
  await loadEffectsUsers();
  if (effectsSelectedUser) syncEffectsPreview();
}
let effectsSearchTimer = null;
$('effects-user-search').addEventListener('input', () => {
  clearTimeout(effectsSearchTimer);
  effectsSearchTimer = setTimeout(() => loadEffectsUsers().catch((e) => toast(e.message, true)), 300);
});
$('btn-effects-self').addEventListener('click', async () => {
  try {
    if (!adminSelf) {
      const users = await loadEffectsUsers();
      adminSelf = users.find((u) => u.isAdmin) || adminSelf;
    }
    if (adminSelf) selectEffectsUser(adminSelf);
    else toast('The owner account was not found in the list. Search for your @username and choose it.', true);
  } catch (e) { toast(e.message, true); }
});
$('btn-effects-clear').addEventListener('click', () => {
  for (const [, , , selectId] of EFFECT_CATEGORIES) $(selectId).value = 'none';
  syncEffectsPreview();
  $('effects-msg').textContent = 'All effects are set to be removed — press Save. Grant checkboxes will stay as they are.';
});
$('btn-effects-grant-all').addEventListener('click', () => {
  document.querySelectorAll('.grant-checkbox').forEach((cb) => { cb.checked = true; });
  $('effects-msg').textContent = 'All grants selected — press Save.';
});
$('btn-effects-save').addEventListener('click', async () => {
  const btn = $('btn-effects-save');
  if (!effectsSelectedUser) { toast('Choose a user first.', true); return; }
  if (btn.disabled) return;
  const effects = currentEditorEffects();
  const grantedEffects = [...document.querySelectorAll('.grant-checkbox:checked')]
    .map((cb) => cb.dataset.effectId);
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const data = await api(`/api/admin/users/${effectsSelectedUser.id}`, {
      method: 'PATCH',
      body: { effects, grantedEffects },
    });
    effectsSelectedUser.effects = effects;
    effectsSelectedUser.grantedEffects = grantedEffects;
    if (adminSelf && String(adminSelf.id) === String(effectsSelectedUser.id)) adminSelf = effectsSelectedUser;
    $('effects-msg').textContent = data.message || 'Effects saved.';
    toast(data.message || 'Effects saved.');
    await loadEffectsUsers();
    syncEffectsPreview();
  } catch (e) {
    $('effects-msg').textContent = e.message;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save effects';
  }
});


// ---------------------------------------------------------------- YouTube Shorts
const YT_SIZE_LABELS = { bada: '⭐ Big', medium: '👤 Medium', chhota: '🌱 Small' };
const YT_KIND_LABELS = { short: '📱 Short', long: '🎬 Long (~4%)' };
function ytKindSelect(current, onChange) {
  const sel = document.createElement('select');
  sel.className = 'yt-kind-select';
  sel.title = 'Video type — long videos are only ~4% of the feed';
  for (const [value, label] of Object.entries(YT_KIND_LABELS)) {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label;
    if ((current || 'short') === value) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
function ytSizeSelect(current, onChange) {
  const sel = document.createElement('select');
  sel.className = 'yt-size-select';
  sel.title = 'Creator size — big is ~5% of the feed, medium the most';
  for (const [value, label] of Object.entries(YT_SIZE_LABELS)) {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label;
    if ((current || 'medium') === value) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
async function loadYouTubeShorts() {
  const data = await api('/api/admin/youtube-shorts');
  renderYouTubeShorts(data.shorts || []);
  renderYouTubeAuto(data);
}
function renderYouTubeAuto(data) {
  const toggle = $('yt-auto-enabled');
  if (toggle) toggle.checked = data.autoEnabled !== false;
  const paused = data.autoPaused === true || data.autoEnabled === false;
  const statusEl = $('yt-auto-status');
  if (statusEl) statusEl.textContent = paused
    ? '⏸️ Paused — no new videos are coming from YouTube RSS. Old videos from the pool will keep showing on home/Shorts. Turn on the switch above to resume.'
    : '🟢 Auto feed is on — new videos will keep coming on their own from channel RSS.';
  const refreshBtn = $('btn-yt-auto-refresh');
  if (refreshBtn) refreshBtn.disabled = paused;
  const list = $('yt-channels-list');
  if (!list) return;
  list.textContent = '';
  for (const ch of data.channels || []) {
    const row = document.createElement('div');
    row.className = 'yt-admin-row';
    const info = document.createElement('div');
    info.className = 'yt-admin-info';
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `🤖 ${ch.name || ch.channelId} ${ch.handle || ''}`;
    title.appendChild(strong);
    const meta = document.createElement('p');
    meta.className = 'muted small';
    meta.textContent = `${ch.category || 'mix'} · ${YT_SIZE_LABELS[ch.creatorSize] || '👤 Medium'} · ${ch.videoCount} auto video` +
      (ch.lastFetchedAt ? ` · last check ${new Date(ch.lastFetchedAt).toLocaleString('en-IN')}` : ' · not checked yet') +
      (ch.lastError ? ` · problem: ${ch.lastError}` : '');
    info.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'yt-admin-actions';
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn small-btn danger'; del.textContent = 'Remove channel';
    del.addEventListener('click', async () => {
      if (!confirm(`"${ch.name || ch.channelId}" and its auto videos will be removed. Sure?`)) return;
      try {
        const d = await api(`/api/admin/youtube-auto/channels/${ch.id}`, { method: 'DELETE' });
        renderYouTubeShorts(d.shorts || []); renderYouTubeAuto(d);
        toast(d.message || 'Channel removed.');
      } catch (e) { toast(e.message, true); }
    });
    actions.appendChild(ytSizeSelect(ch.creatorSize, async (creatorSize) => {
      try {
        const d = await api(`/api/admin/youtube-auto/channels/${ch.id}`, {
          method: 'PATCH', body: { creatorSize },
        });
        renderYouTubeShorts(d.shorts || []); renderYouTubeAuto(d);
        toast(d.message || 'Creator size changed.');
      } catch (e) { toast(e.message, true); loadYouTubeShorts().catch(() => {}); }
    }));
    actions.appendChild(del);
    row.append(info, actions);
    list.appendChild(row);
  }
}
async function youtubeAutoAction(body, msg) {
  const data = await api('/api/admin/youtube-auto', { method: 'POST', body });
  renderYouTubeShorts(data.shorts || []);
  renderYouTubeAuto(data);
  $('yt-auto-msg').textContent = msg || data.message || '';
  return data;
}
function renderYouTubeShorts(shorts) {
  const list = $('youtube-list');
  list.textContent = '';
  $('youtube-empty').hidden = shorts.length > 0;
  shorts.forEach((short, index) => {
    const row = document.createElement('div');
    row.className = 'yt-admin-row';
    const thumb = document.createElement('img');
    thumb.className = 'yt-admin-thumb';
    thumb.src = short.thumbnailUrl;
    thumb.alt = '';
    thumb.loading = 'lazy';
    const info = document.createElement('div');
    info.className = 'yt-admin-info';
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `${index + 1}. ${short.title || short.videoId}`;
    title.appendChild(strong);
    const channel = document.createElement('p');
    channel.className = 'muted small';
    channel.textContent = [short.category || 'mix', YT_SIZE_LABELS[short.creatorSize] || '👤 Medium',
      YT_KIND_LABELS[short.videoKind] || '📱 Short',
      short.publishedAt ? (short.isFresh ? '🆕 new (within 1 month)' : new Date(short.publishedAt).toLocaleDateString('en-IN')) : '',
      short.channelName, short.channelHandle].filter(Boolean).join(' · ');
    const link = document.createElement('a');
    link.href = short.watchUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = short.watchUrl;
    const linkP = document.createElement('p');
    linkP.className = 'small';
    linkP.appendChild(link);
    info.append(title, channel, linkP);

    const actions = document.createElement('div');
    actions.className = 'yt-admin-actions';
    const mkBtn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn small-btn ${cls}`;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };
    const move = async (direction) => {
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, {
          method: 'PATCH', body: { direction },
        });
        renderYouTubeShorts(data.shorts || []);
      } catch (e) { toast(e.message, true); }
    };
    actions.appendChild(ytKindSelect(short.videoKind, async (videoKind) => {
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, {
          method: 'PATCH', body: { videoKind },
        });
        renderYouTubeShorts(data.shorts || []);
        toast('Video type changed.');
      } catch (e) { toast(e.message, true); loadYouTubeShorts().catch(() => {}); }
    }));
    actions.appendChild(ytSizeSelect(short.creatorSize, async (creatorSize) => {
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, {
          method: 'PATCH', body: { creatorSize },
        });
        renderYouTubeShorts(data.shorts || []);
        toast('Creator size changed.');
      } catch (e) { toast(e.message, true); loadYouTubeShorts().catch(() => {}); }
    }));
    if (index > 0) actions.appendChild(mkBtn('↑ Up', 'ghost', () => move('up')));
    if (index < shorts.length - 1) actions.appendChild(mkBtn('↓ Down', 'ghost', () => move('down')));
    actions.appendChild(mkBtn('Remove', 'danger', async () => {
      if (!confirm(`"${short.title || short.videoId}" will be removed from the list. Sure?`)) return;
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, { method: 'DELETE' });
        renderYouTubeShorts(data.shorts || []);
        toast(data.message || 'Short removed.');
      } catch (e) { toast(e.message, true); }
    }));
    row.append(thumb, info, actions);
    list.appendChild(row);
  });
}
$('btn-refresh-youtube').addEventListener('click', () => {
  loadYouTubeShorts().catch((e) => toast(e.message, true));
});
$('yt-auto-enabled').addEventListener('change', async (e) => {
  try {
    await youtubeAutoAction({ enabled: e.target.checked },
      e.target.checked ? 'Auto feed resumed.' : '⏸️ Auto feed paused — old videos from the pool will keep showing.');
  } catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; }
});
$('btn-yt-auto-refresh').addEventListener('click', async () => {
  try {
    const d = await youtubeAutoAction({ refresh: true });
    $('yt-auto-msg').textContent = d.refresh && d.refresh.paused
      ? '⏸️ Auto feed is paused — resume it first.'
      : `Fresh check done — ${d.refresh && d.refresh.added ? d.refresh.added + ' new videos added.' : 'no new videos found.'}`;
  } catch (err) { toast(err.message, true); }
});
$('btn-add-yt-channel').addEventListener('click', async () => {
  const url = $('yt-channel-url').value.trim();
  if (!url) { toast('Add a channel link or ID.', true); return; }
  try {
    const data = await api('/api/admin/youtube-auto/channels', {
      method: 'POST', body: { url, name: $('yt-channel-name').value.trim(), category: $('yt-channel-category').value, creatorSize: $('yt-channel-size').value },
    });
    renderYouTubeShorts(data.shorts || []); renderYouTubeAuto(data);
    $('yt-channel-url').value = ''; $('yt-channel-name').value = '';
    $('yt-auto-msg').textContent = data.message || 'Channel added.';
    toast(data.message || 'Channel added.');
  } catch (err) { $('yt-auto-msg').textContent = err.message; toast(err.message, true); }
});
$('btn-add-youtube').addEventListener('click', async () => {
  const btn = $('btn-add-youtube');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    await addEmbedLinks({
      textareaId: 'yt-url', msgId: 'youtube-msg', path: '/api/admin/youtube-shorts',
      common: () => ({
        category: $('yt-category').value,
        creatorSize: $('yt-size').value,
        ...($('yt-kind').value ? { videoKind: $('yt-kind').value } : {}),
      }),
      extra: () => ({
        title: $('yt-title').value.trim(),
        channelName: $('yt-channel').value.trim(),
        channelHandle: $('yt-handle').value.trim(),
      }),
      render: renderYouTubeShorts, listKey: 'shorts', noun: 'Short',
    });
    $('yt-title').value = '';
  } catch (e) {
    $('youtube-msg').textContent = e.message;
    toast(e.message, true);
  } finally { btn.disabled = false; }
});


// ---------------------------------------------------------------- Instagram embeds
async function loadInstagramEmbeds() {
  const data = await api('/api/admin/instagram-embeds');
  renderInstagramEmbeds(data.embeds || []);
  renderIgLinkBot(data.bot);
}
function renderIgLinkBot(bot) {
  if (!bot) return;
  $('ig-bot-enabled').checked = !!bot.enabled;
  $('ig-bot-auto-approve').checked = !!bot.autoApprove;
  const speedMin = Math.round(1440 / (bot.perDay || 96));
  $('ig-bot-speed').value = [15, 30, 60, 120].includes(speedMin) ? String(speedMin) : '15';
  renderIgBots(bot);
  // Bots are deleted: discovery is off, adding by hand from the queue is on.
  const postBtn = $('btn-ig-bot-post-now');
  if (postBtn) postBtn.disabled = !(bot.queuedCount > 0);
  const bits = [
    'Feed reels keep showing; waiting reels can be added by hand',
    `in queue ${bot.queuedCount}`,
    `waiting for approval ${bot.pendingCount}`,
    `total in feed ${bot.activeCount}`,
  ];
  if (bot.lastMessage) bits.push(bot.lastMessage);
  if (bot.lastError) bits.push(`⚠️ ${bot.lastError}`);
  $('ig-bot-status').textContent = bits.join(' · ');
  const renderRows = (wrapId, listId, rows, withApproval) => {
    $(wrapId).hidden = !rows.length;
    const list = $(listId);
    list.textContent = '';
    rows.forEach((row) => {
      const div = document.createElement('div');
      div.className = 'yt-admin-row';
      const info = document.createElement('div');
      info.className = 'yt-admin-info';
      const a = document.createElement('a');
      a.href = row.permalink; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = row.permalink;
      const meta = document.createElement('p');
      meta.className = 'muted small';
      meta.textContent = `Category: ${row.category} · source: ${row.source} · ${row.seenCount || 1} places seen${(row.seenCount || 1) > 1 ? ' (popular)' : ''}`;
      info.append(a, meta);
      div.appendChild(info);
      if (withApproval) {
        const actions = document.createElement('div');
        actions.className = 'yt-admin-actions';
        const mk = (label, cls, body) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = `btn small-btn ${cls}`; b.textContent = label;
          b.addEventListener('click', () => igBotAction(body).catch((e) => toast(e.message, true)));
          return b;
        };
        actions.append(mk('Approve', 'primary', { approveId: row.id }),
          mk('Reject', 'danger', { rejectId: row.id }));
        div.appendChild(actions);
      }
      list.appendChild(div);
    });
  };
  renderRows('ig-bot-pending-wrap', 'ig-bot-pending', bot.pending || [], true);
  renderRows('ig-bot-queue-wrap', 'ig-bot-queue', bot.queued || [], false);
}
function renderIgBots() { $('ig-bots-summary').textContent=''; $('ig-bots-list').textContent=''; $('ig-bot-detail').textContent=''; }
async function showIgBotDetail(botId) {
  const data = await api(`/api/admin/instagram-link-bot/bots/${botId}`);
  const box = $('ig-bot-detail');
  box.textContent = '';
  const head = document.createElement('h4');
  head.textContent = `🤖 ${data.bot.name} (${data.bot.category}) — added reels (${data.reels.length})`;
  box.appendChild(head);
  if (!data.reels.length) {
    box.appendChild(Object.assign(document.createElement('p'),
      { className: 'muted small', textContent: 'This bot has not added any reels yet.' }));
  }
  data.reels.forEach((reel) => {
    const p = document.createElement('p');
    p.className = 'small';
    const a = document.createElement('a');
    a.href = reel.permalink; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = reel.permalink;
    p.append(a, document.createTextNode(
      ` · ${new Date(reel.createdAt || Date.now()).toLocaleString('en-IN')}`));
    box.appendChild(p);
  });
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function igBotAction(body) {
  const data = await api('/api/admin/instagram-link-bot', { method: 'POST', body });
  renderInstagramEmbeds(data.embeds || []);
  renderIgLinkBot(data.bot);
  toast(data.message || 'Done.');
  return data;
}
$('btn-ig-bot-save').addEventListener('click', () => {
  igBotAction({
    enabled: $('ig-bot-enabled').checked,
    autoApprove: $('ig-bot-auto-approve').checked,
    perDay: Math.round(1440 / (Number($('ig-bot-speed').value) || 15)),
  }).catch((e) => toast(e.message, true));
});
$('btn-ig-bot-discover').addEventListener('click', () => {
  igBotAction({ discoverNow: true }).catch((e) => toast(e.message, true));
});
$('btn-ig-bot-post-now').addEventListener('click', () => {
  igBotAction({ postNow: true }).catch((e) => toast(e.message, true));
});
$('btn-ig-bots-all-on').addEventListener('click', () => {
  igBotAction({ allBotsEnabled: true }).catch((e) => toast(e.message, true));
});
$('btn-ig-bots-all-off').addEventListener('click', () => {
  igBotAction({ allBotsEnabled: false }).catch((e) => toast(e.message, true));
});
$('btn-ig-approve-all').addEventListener('click', () => {
  igBotAction({ approveAll: true }).catch((e) => toast(e.message, true));
});
$('btn-ig-reject-all').addEventListener('click', () => {
  igBotAction({ rejectAll: true }).catch((e) => toast(e.message, true));
});
function renderInstagramEmbeds(embeds) {
  const list = $('instagram-list');
  list.textContent = '';
  $('instagram-empty').hidden = embeds.length > 0;
  embeds.forEach((embed, index) => {
    const row = document.createElement('div');
    row.className = 'yt-admin-row';
    const info = document.createElement('div');
    info.className = 'yt-admin-info';
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `${index + 1}. ${embed.title || embed.shortcode} (${embed.kind})`;
    title.appendChild(strong);
    const account = document.createElement('p');
    account.className = 'muted small';
    account.textContent = [embed.botLabel, embed.accountName, embed.accountHandle,
      embed.addedBy === 'bot' ? `source: ${embed.source} · ${embed.category}` : '']
      .filter(Boolean).join(' ') || 'No account name given';
    const link = document.createElement('a');
    link.href = embed.permalink;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = embed.permalink;
    const linkP = document.createElement('p');
    linkP.className = 'small';
    linkP.appendChild(link);
    info.append(title, account, linkP);

    const actions = document.createElement('div');
    actions.className = 'yt-admin-actions';
    const mkBtn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn small-btn ${cls}`;
      b.textContent = label;
      b.addEventListener('click', fn);
      return b;
    };
    const move = async (direction) => {
      try {
        const data = await api(`/api/admin/instagram-embeds/${embed.id}`, {
          method: 'PATCH', body: { direction },
        });
        renderInstagramEmbeds(data.embeds || []);
      } catch (e) { toast(e.message, true); }
    };
    if (index > 0) actions.appendChild(mkBtn('↑ Up', 'ghost', () => move('up')));
    if (index < embeds.length - 1) actions.appendChild(mkBtn('↓ Down', 'ghost', () => move('down')));
    actions.appendChild(mkBtn('Remove', 'danger', async () => {
      if (!confirm(`"${embed.title || embed.shortcode}" will be removed from the list. Sure?`)) return;
      try {
        const data = await api(`/api/admin/instagram-embeds/${embed.id}`, { method: 'DELETE' });
        renderInstagramEmbeds(data.embeds || []);
        toast(data.message || 'Instagram item removed.');
      } catch (e) { toast(e.message, true); }
    }));
    row.append(info, actions);
    list.appendChild(row);
  });
}
$('btn-refresh-instagram').addEventListener('click', () => {
  loadInstagramEmbeds().catch((e) => toast(e.message, true));
});
$('btn-add-instagram').addEventListener('click', async () => {
  const btn = $('btn-add-instagram');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const urls = [...new Set($('ig-url').value.split(/\s+/).map((x) => x.trim()).filter(Boolean))];
    if (!urls.length) throw new Error('Add a link first.');
    if (urls.length > 50) throw new Error('Add up to 50 links at a time.');
    if (urls.length > 1) {
      // Many links at once: into the bot queue, not straight into the feed.
      const data = await api('/api/admin/instagram-embeds', {
        method: 'POST', body: { urls },
      });
      renderInstagramEmbeds(data.embeds || []);
      renderIgLinkBot(data.bot);
      $('instagram-msg').textContent = data.message;
      toast(data.message);
      $('ig-url').value = '';
    } else {
      await addEmbedLinks({
        textareaId: 'ig-url', msgId: 'instagram-msg', path: '/api/admin/instagram-embeds',
        extra: () => ({
          title: $('ig-title').value.trim(),
          accountName: $('ig-account').value.trim(),
          accountHandle: $('ig-handle').value.trim(),
        }),
        render: renderInstagramEmbeds, listKey: 'embeds', noun: 'Instagram reel/post',
      });
    }
    $('ig-title').value = '';
  } catch (e) {
    $('instagram-msg').textContent = e.message;
    toast(e.message, true);
  } finally { btn.disabled = false; }
});


// ---------------------------------------------------------------- coins & gifts
let coinsSearchTimer = null;
async function loadCoins() {
  const q = $('coins-user-search') ? $('coins-user-search').value.trim() : '';
  const data = await api(`/api/admin/coins?q=${encodeURIComponent(q)}`);
  const stats = $('coins-stats');
  stats.textContent = '';
  for (const [label, value] of [
    ['Coins in wallets', data.totals.coinsInWallets],
    ['Gifts sent', data.totals.giftsSent],
    ['Gift coins spent', data.totals.giftCoinsSpent],
    ['Frozen users', data.totals.frozenUsers],
    ['Gift types', (data.catalog || []).length],
  ]) {
    const card = el('div', 'stat-card');
    card.appendChild(el('div', 'stat-num', String(value ?? 0)));
    card.appendChild(el('div', 'stat-label', label));
    stats.appendChild(card);
  }
  const users = $('coins-users-list');
  users.textContent = '';
  for (const u of data.users) {
    const item = el('div', 'item');
    const top = el('div', 'item-top');
    top.appendChild(avatarNode(u));
    const main = el('div', 'item-main');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', u.name || '(no name set)'));
    appendBadgeTitle(name, u);
    if (u.coinsFrozen) name.appendChild(el('span', 'tag suspended', 'COINS FROZEN'));
    main.appendChild(name);
    main.appendChild(el('div', 'item-sub',
      `${u.username ? `@${u.username} · ` : ''}${u.email}`));
    main.appendChild(el('div', 'item-sub',
      u.coinUnlimited ? `Unlimited coins (owner) · ${u.giftsReceived} gifts received`
        : `${u.coinBalance} coins · ${u.giftsReceived} gifts received`));
    top.appendChild(main);
    item.appendChild(top);
    const actions = el('div', 'actions');
    if (!u.coinUnlimited) actions.appendChild(actionBtn(u.coinsFrozen ? 'Unfreeze coins' : 'Freeze coins',
      u.coinsFrozen ? 'ok' : 'warn', async () => {
        const d = await api(`/api/admin/coins/users/${u.id}`, {
          method: 'PATCH', body: { frozen: !u.coinsFrozen },
        });
        toast(d.message);
        await loadCoins();
      }));
    if (!u.coinUnlimited) actions.appendChild(actionBtn('Give coins', 'primary', async () => {
      const amount = prompt(`Give how many coins to @${u.username || u.email}? (1-100000)`);
      if (!amount) return;
      const reason = prompt('Note (optional):') || '';
      const d = await api(`/api/admin/coins/users/${u.id}`, {
        method: 'PATCH', body: { adjustment: Number(amount), reason },
      });
      toast(d.message);
      await loadCoins();
    }));
    if (!u.coinUnlimited) actions.appendChild(actionBtn('Remove coins', 'danger', async () => {
      const amount = prompt(`Remove how many coins from @${u.username || u.email}? (1-1000)`);
      if (!amount) return;
      const reason = prompt('Reason for removing coins:');
      if (!reason) return;
      const d = await api(`/api/admin/coins/users/${u.id}`, {
        method: 'PATCH', body: { adjustment: -Math.abs(Number(amount)), reason },
      });
      toast(d.message);
      await loadCoins();
    }));
    item.appendChild(actions);
    users.appendChild(item);
  }
  $('coins-users-empty').hidden = data.users.length > 0;
  const gifts = $('coins-gifts-list');
  gifts.textContent = '';
  for (const g of data.gifts) {
    const item = el('div', 'item');
    const main = el('div', 'item-main');
    main.appendChild(el('div', 'item-name',
      `${g.name} gift · ${g.cost} coins${g.status === 'removed' ? ' · REMOVED' : ''}${g.refunded ? ' · REFUNDED' : ''}`));
    main.appendChild(el('div', 'item-sub',
      `@${g.senderUsername} → @${g.receiverUsername} · ${g.contextType} · ${fmtDate(g.createdAt)}${g.note ? ` · ${g.note}` : ''}`));
    item.appendChild(main);
    if (g.status !== 'removed' || !g.refunded) {
      const actions = el('div', 'actions');
      if (g.status !== 'removed') {
        actions.appendChild(actionBtn('Remove gift', 'warn', async () => {
          if (!confirm('Remove this gift from the receiver gallery?')) return;
          const d = await api(`/api/admin/gifts/${g.id}`, { method: 'DELETE', body: { refund: false } });
          toast(d.message);
          await loadCoins();
        }));
      }
      if (!g.refunded) {
        actions.appendChild(actionBtn('Remove + refund', 'danger', async () => {
          if (!confirm(`Remove this gift and refund ${g.cost} coins to @${g.senderUsername}?`)) return;
          const d = await api(`/api/admin/gifts/${g.id}`, { method: 'DELETE', body: { refund: true } });
          toast(d.message);
          await loadCoins();
        }));
      }
      item.appendChild(actions);
    }
    gifts.appendChild(item);
  }
  $('coins-gifts-empty').hidden = data.gifts.length > 0;
  const tx = $('coins-tx-list');
  tx.textContent = '';
  for (const t of data.transactions) {
    const item = el('div', 'item');
    const main = el('div', 'item-main');
    main.appendChild(el('div', 'item-name',
      `@${t.username || 'user'} · ${t.amount >= 0 ? '+' : ''}${t.amount} coins · balance ${t.balanceAfter}`));
    main.appendChild(el('div', 'item-sub', `${t.reason || t.kind} · ${fmtDate(t.createdAt)}`));
    item.appendChild(main);
    tx.appendChild(item);
  }
  $('coins-tx-empty').hidden = data.transactions.length > 0;
}
if ($('btn-refresh-coins')) $('btn-refresh-coins').addEventListener('click', () => {
  loadCoins().then(() => toast('Coins refreshed.')).catch((e) => toast(e.message, true));
});
if ($('coins-user-search')) $('coins-user-search').addEventListener('input', () => {
  clearTimeout(coinsSearchTimer);
  coinsSearchTimer = setTimeout(() => loadCoins().catch((e) => toast(e.message, true)), 300);
});

// ---------------------------------------------------------------- tabs + boot
const LOADERS = {
  dashboard: async () => { await loadStats(); loadAnalytics(); },
  users: loadUsers, coins: loadCoins, effects: loadEffectsAdmin, posts: loadPosts, moderation: () => loadModeration(),
  settings: loadSettings, reports: loadReports, youtube: loadYouTubeShorts, instagram: loadInstagramEmbeds,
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
    loadAnalytics();
    $('state-loading').hidden = true;
    $('panel').hidden = false;
    loadUsers().catch(() => {});
  } catch (e) {
    $('state-loading').hidden = true;
    $('state-denied').hidden = false;
    if (e.status === 401) {
      $('denied-title').textContent = 'Log in first';
      $('denied-text').textContent =
        'For the admin panel, first log in to OpenTalk with the owner email, then open this page again.';
      $('admin-who').textContent = 'Not logged in';
    } else {
      $('denied-text').textContent = e.message;
      $('admin-who').textContent = 'No admin access';
    }
  }
})();
