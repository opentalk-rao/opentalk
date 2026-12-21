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
// Badge: none/blue/silver/golden tick, owner crown + khaas title pill.
// verified:true ho to blue tick fallback hai (purana data).
const BADGE_OPTIONS = [
  ['none', 'Koi badge nahi'],
  ['blue', 'Blue tick'],
  ['silver', 'Silver tick'],
  ['golden', 'Golden tick'],
  ['owner', 'Owner crown'],
];
const BADGE_LABELS = {
  blue: 'Blue tick — verified account',
  silver: 'Silver tick — khaas verified account',
  golden: 'Golden tick — sabse khaas verified account',
  owner: 'Owner — OpenTalk ke malik',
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
  ['totalReels', 'Kul reels'],
  ['postsToday', 'Aaj ki post'],
  ['totalFollows', 'Kul follow'],
  ['reportsPending', 'Pending reports'],
  ['feedbackNew', 'Naya feedback'],
  ['verifiedUsers', 'Badge wale users'],
  ['suspendedUsers', 'Suspend users'],
];
function userItem(u, withActions) {
  const item = el('div', 'item');
  const top = el('div', 'item-top');
  top.appendChild(avatarNode(u));
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  const userNameText = el('span', '', u.name || '(naam nahi banaya)');
  if (typeof effectClass === 'function') {
    const nameCls = effectClass('name', effectsOfUser(u).name);
    if (nameCls) userNameText.classList.add('effect-name-text', nameCls);
  }
  name.appendChild(userNameText);
  appendBadgeTitle(name, u);
  if (u.isAdmin) name.appendChild(el('span', 'tag resolved', 'ADMIN'));
  if (u.isBot) name.appendChild(el('span', 'tag pending', 'BOT'));
  if (u.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPEND'));
  if (u.online) name.appendChild(el('span', 'tag online', 'online'));
  main.appendChild(name);
  main.appendChild(el('div', 'item-sub',
    `${u.username ? `@${u.username} · ` : ''}${u.email}`));
  main.appendChild(el('div', 'item-sub',
    `Join: ${fmtDate(u.createdAt)} · Last active: ${u.lastSeenAt ? fmtDate(u.lastSeenAt) : 'kabhi nahi'}`));
  top.appendChild(main);
  item.appendChild(top);
  if (withActions) {
    const badgeRow = el('div', 'badge-controls');
    const badgeLabel = el('label', 'badge-control-label', 'Badge');
    const badgeSelect = document.createElement('select');
    badgeSelect.className = 'badge-select';
    badgeSelect.setAttribute('aria-label', 'Badge chuno');
    for (const [value, label] of BADGE_OPTIONS) {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = label;
      badgeSelect.appendChild(opt);
    }
    badgeSelect.value = badgeKindOf(u);
    badgeLabel.appendChild(badgeSelect);
    const titleLabel = el('label', 'badge-control-label badge-title-label', 'Khaas title (40 akshar tak)');
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'badge-title-input';
    titleInput.maxLength = 40;
    titleInput.placeholder = 'Jaise: Founder, Creator, VIP';
    titleInput.value = u.title || '';
    titleInput.setAttribute('aria-label', 'Khaas title');
    titleLabel.appendChild(titleInput);
    const preview = el('span', 'badge-preview');
    const syncPreview = () => {
      preview.textContent = '';
      appendBadgeTitle(preview, { badge: badgeSelect.value, title: titleInput.value.trim() || null });
      if (!preview.childNodes.length) preview.appendChild(el('span', 'muted small', 'koi badge nahi'));
    };
    badgeSelect.addEventListener('change', syncPreview);
    titleInput.addEventListener('input', syncPreview);
    syncPreview();
    const saveBadge = actionBtn('Badge save karo', 'primary', async () => {
      const title = titleInput.value.trim().slice(0, 40);
      const data = await api(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: { badge: badgeSelect.value, title: title || null },
      });
      u.badge = badgeSelect.value;
      u.title = title || null;
      u.verified = badgeSelect.value !== 'none';
      toast(data.message || 'Badge save ho gaya.');
      await Promise.all([loadUsers(), loadStats()]);
    });
    badgeRow.append(badgeLabel, titleLabel, preview, saveBadge);
    item.appendChild(badgeRow);
  }
  if (withActions && !u.isAdmin) {
    const actions = el('div', 'actions');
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
  try { await loadStats(); loadAnalytics(); toast('Dashboard refresh ho gaya.'); }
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
    actions.appendChild(actionBtn(post.featured ? 'Featured hatao' : 'Featured karo', post.featured ? 'ghost' : 'ok', async () => {
      const d = await api(`/api/admin/content/posts/${post.id}`, {
        method: 'PATCH', body: { featured: !post.featured },
      });
      toast(d.message || (post.featured ? 'Featured hat gaya.' : 'Featured ho gaya.'));
      await loadPosts();
    }));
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
    appendBadgeTitle(name, f.user);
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
  'user.verify': 'Blue tick diya', 'user.unverify': 'Blue tick hataya', 'user.badge': 'Badge/title badla', 'user.effects': 'Special effects badle',
  'user.suspend': 'User suspend kiya', 'user.unsuspend': 'Suspend hataya',
  'user.delete': 'User delete kiya',
  'report.resolved': 'Report resolve ki', 'report.dismissed': 'Report dismiss ki',
  'report.pending': 'Report pending me ki',
  'feedback.read': 'Feedback padha', 'feedback.resolved': 'Feedback resolve kiya',
  'feedback.new': 'Feedback naya mark kiya', 'feedback.reply': 'Feedback ka reply bheja',
  'content.delete': 'Content delete kiya', 'content.featured': 'Featured badla',
  'settings.update': 'Site settings badli', 'reel.delete': 'Reel delete ki',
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


// ---------------------------------------------------------------- analytics
let analyticsDays = 7;
async function loadAnalytics(days = analyticsDays) {
  analyticsDays = days;
  $('btn-analytics-7').className = `btn small-btn ${days === 7 ? 'primary' : 'ghost'}`;
  $('btn-analytics-30').className = `btn small-btn ${days === 30 ? 'primary' : 'ghost'}`;
  const chart = $('analytics-chart');
  chart.textContent = '';
  chart.appendChild(el('p', 'muted small', 'Analytics aa raha hai…'));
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
        ? new Date(d.date).toLocaleDateString('hi-IN', { day: 'numeric', month: 'short' })
        : (d.label || '');
      group.appendChild(el('span', 'chart-label', label));
      group.title = `${label} · Users ${d.users || 0} · Posts ${d.posts || 0} · Reels ${d.reels || 0}`;
      chart.appendChild(group);
    }
  } catch (e) {
    chart.textContent = '';
    $('analytics-empty').hidden = false;
    $('analytics-empty').textContent = `Analytics nahi aaya: ${e.message}`;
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
  list.appendChild(el('p', 'muted small', 'Content aa raha hai…'));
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
    actions.appendChild(actionBtn(item.featured ? 'Featured hatao' : 'Featured karo', item.featured ? 'ghost' : 'ok', async () => {
      const d = await api(`/api/admin/content/${type}/${item.id}`, {
        method: 'PATCH', body: { featured: !item.featured },
      });
      toast(d.message || (item.featured ? 'Featured hat gaya.' : 'Featured ho gaya.'));
      await loadModeration(type);
    }));
  }
  actions.appendChild(actionBtn(`${MOD_LABELS[type]} delete karo`, 'danger', async () => {
    if (!confirm(`Ye ${MOD_LABELS[type].toLowerCase()} hamesha ke liye delete kar dein?`)) return;
    const d = await api(`/api/admin/content/${type}/${item.id}${item.kind ? `?kind=${encodeURIComponent(item.kind)}` : ''}`, { method: 'DELETE' });
    toast(d.message || 'Delete ho gaya.');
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
      ? '✅ Google login chalu hai — GOOGLE_CLIENT_ID aur GOOGLE_CLIENT_SECRET lage hue hain.'
      : '⚠️ Google login setup baaki hai — Railway Variables me GOOGLE_CLIENT_ID aur GOOGLE_CLIENT_SECRET nahi lage hain. Neeche ke kadam follow karo.';
  }
  const gUri = $('google-redirect-uri');
  if (gUri && google.redirectUri) gUri.textContent = google.redirectUri;
}
$('btn-save-settings').addEventListener('click', async () => {
  const btn = $('btn-save-settings');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Save ho raha hai…';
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
    $('settings-msg').textContent = data.message || 'Settings save ho gayi.';
    toast(data.message || 'Settings save ho gayi.');
  } catch (e) {
    $('settings-msg').textContent = e.message;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Settings save karo';
  }
});



// ---------------------------------------------------------------- special effects
let effectTemplates = null;
let effectsSelectedUser = null;
let adminSelf = null;
const EFFECT_CATEGORIES = [
  ['frame', 'frames', 'Avatar frame', 'effects-frame', 'gallery-frames'],
  ['name', 'nameEffects', 'Naam rang', 'effects-name', 'gallery-name'],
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
    noneOpt.value = 'none'; noneOpt.textContent = 'Koi nahi (hatao)';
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
    box.appendChild(el('p', 'muted small', 'Grant karne ke liye koi template nahi mila.'));
  }
}
function selectEffectsUser(user) {
  effectsSelectedUser = user;
  document.querySelectorAll('.effects-user-row').forEach((row) => {
    row.classList.toggle('selected', String(row.dataset.userId) === String(user.id));
  });
  $('effects-editor').hidden = false;
  $('effects-editor-title').textContent =
    `${user.name || ''} ${user.username ? `@${user.username}` : ''} ko effect lagao`.trim();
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
    const nameText = el('span', '', u.name || '(naam nahi banaya)');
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
    noneCard.append(el('span', 'muted', 'Koi nahi'), el('span', 'effect-card-label', 'Effect hatao'));
    noneCard.addEventListener('click', () => {
      $(selectId).value = 'none';
      syncEffectsPreview();
      if (!effectsSelectedUser) toast('Pehle upar se user chuno, phir Save dabao.');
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
        if (!effectsSelectedUser) toast('Pehle upar se user chuno, phir Save dabao.');
        else $('effects-msg').textContent = `${t.label} select ho gaya — Save dabane par lagega.`;
      });
      gallery.appendChild(card);
    }
  }
  const total = EFFECT_CATEGORIES.reduce((sum, [, k]) => sum + effectTemplates[k].length, 0);
  $('effects-gallery-note').textContent = total
    ? ''
    : 'Template list khaali aayi hai — backend se effects templates nahi mile.';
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
    else toast('Owner wala account list me nahi mila. Search me apna @username likhkar chuno.', true);
  } catch (e) { toast(e.message, true); }
});
$('btn-effects-clear').addEventListener('click', () => {
  for (const [, , , selectId] of EFFECT_CATEGORIES) $(selectId).value = 'none';
  syncEffectsPreview();
  $('effects-msg').textContent = 'Saare effect hatane ke liye select ho gaye — Save dabao. Grant wale checkbox waise hi rahenge.';
});
$('btn-effects-grant-all').addEventListener('click', () => {
  document.querySelectorAll('.grant-checkbox').forEach((cb) => { cb.checked = true; });
  $('effects-msg').textContent = 'Sab grant select ho gaye — Save dabao.';
});
$('btn-effects-save').addEventListener('click', async () => {
  const btn = $('btn-effects-save');
  if (!effectsSelectedUser) { toast('Pehle user chuno.', true); return; }
  if (btn.disabled) return;
  const effects = currentEditorEffects();
  const grantedEffects = [...document.querySelectorAll('.grant-checkbox:checked')]
    .map((cb) => cb.dataset.effectId);
  btn.disabled = true;
  btn.textContent = 'Save ho raha hai…';
  try {
    const data = await api(`/api/admin/users/${effectsSelectedUser.id}`, {
      method: 'PATCH',
      body: { effects, grantedEffects },
    });
    effectsSelectedUser.effects = effects;
    effectsSelectedUser.grantedEffects = grantedEffects;
    if (adminSelf && String(adminSelf.id) === String(effectsSelectedUser.id)) adminSelf = effectsSelectedUser;
    $('effects-msg').textContent = data.message || 'Effects save ho gaye.';
    toast(data.message || 'Effects save ho gaye.');
    await loadEffectsUsers();
    syncEffectsPreview();
  } catch (e) {
    $('effects-msg').textContent = e.message;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Effects save karo';
  }
});


// ---------------------------------------------------------------- bots
const BOT_FREQUENCY_OPTIONS = [
  ['off', 'Band (post nahi)'],
  ['slow', 'Dheere (12–18 ghante)'],
  ['normal', 'Normal (4–6 ghante)'],
  ['fast', 'Tez (1–2 ghante)'],
];
function botField(labelText, input) {
  const label = el('label', 'bot-field', labelText);
  label.appendChild(input);
  return label;
}
function botInput(value, maxLength, placeholder) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = value || '';
  if (maxLength) input.maxLength = maxLength;
  if (placeholder) input.placeholder = placeholder;
  return input;
}
async function botPhotoDataUrl(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const size = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, (img.naturalWidth - size) / 2, (img.naturalHeight - size) / 2,
      size, size, 0, 0, 512, 512);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally { URL.revokeObjectURL(url); }
}
// ---- AI Bot Factory (categories/personas/content types server se aate hain) ----
let factoryMeta = null;
const FALLBACK_CONTENT_TYPES = [
  { id: 'text', label: 'Text' }, { id: 'image', label: 'Image' },
  { id: 'video', label: 'Video' },
  { id: 'status', label: 'Status' },
];
const JOB_KIND_LABELS = {
  image: 'Image', video: 'Video', reel: 'Reel', 'status-image': 'Status image',
};
const JOB_STATUS_LABELS = {
  queued: 'Line me hai', running: 'Ban raha hai', done: 'Ho gaya', failed: 'Fail',
};
function factoryContentTypes() {
  const types = factoryMeta && factoryMeta.contentTypes;
  return Array.isArray(types) && types.length ? types : FALLBACK_CONTENT_TYPES;
}
function contentTypeLabel(id) {
  const found = factoryContentTypes().find((t) => t.id === id)
    || FALLBACK_CONTENT_TYPES.find((t) => t.id === id);
  return found ? found.label : id;
}
function personaLabel(id) {
  if (!id) return '';
  const found = ((factoryMeta && factoryMeta.personas) || []).find((p) => p.id === id);
  return found ? found.label : id;
}
function fillFactorySelect(select, items, emptyLabel) {
  const keep = select.value;
  select.textContent = '';
  if (!items.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = emptyLabel;
    select.appendChild(opt);
    return;
  }
  for (const item of items) {
    const opt = document.createElement('option');
    opt.value = item.id; opt.textContent = item.label || item.id;
    select.appendChild(opt);
  }
  if (keep && items.some((i) => i.id === keep)) select.value = keep;
}
function contentTypeChecks(container, selected) {
  container.textContent = '';
  const chosen = new Set(selected || []);
  for (const type of factoryContentTypes()) {
    const row = el('label', 'content-type-check');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = type.id;
    cb.checked = chosen.has(type.id);
    row.append(cb, el('span', '', type.label || type.id));
    container.appendChild(row);
  }
  return container;
}
function checkedContentTypes(container) {
  return [...container.querySelectorAll('input[type="checkbox"]:checked')]
    .map((cb) => cb.value);
}
function renderTrafficMode(mode) {
  document.querySelectorAll('.traffic-btn').forEach((btn) => {
    const active = btn.dataset.trafficMode === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}
function factoryJobItem(job) {
  const item = el('div', 'factory-job');
  if (job.mediaUrl && (job.kind === 'video' || job.kind === 'reel')) {
    const video = document.createElement('video');
    video.src = job.mediaUrl;
    video.className = 'factory-job-media';
    video.controls = true; video.playsInline = true; video.muted = true;
    video.preload = 'metadata';
    item.appendChild(video);
  } else if (job.mediaUrl) {
    const img = document.createElement('img');
    img.src = job.mediaUrl;
    img.alt = `${JOB_KIND_LABELS[job.kind] || job.kind} preview`;
    img.className = 'factory-job-media';
    img.loading = 'lazy';
    img.addEventListener('error', () => img.remove(), { once: true });
    item.appendChild(img);
  } else {
    item.appendChild(el('div', 'factory-job-media factory-job-placeholder',
      JOB_KIND_LABELS[job.kind] || job.kind || 'Media'));
  }
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  name.appendChild(el('span', '',
    `${job.botName || 'Bot'}${job.botUsername ? ` @${job.botUsername}` : ''}`));
  name.appendChild(el('span', 'tag', JOB_KIND_LABELS[job.kind] || job.kind));
  name.appendChild(el('span', `tag job-${job.status}`,
    JOB_STATUS_LABELS[job.status] || job.status));
  main.appendChild(name);
  main.appendChild(el('div', 'item-sub',
    `Shuru: ${fmtDate(job.createdAt)}${job.finishedAt ? ` · Khatam: ${fmtDate(job.finishedAt)}` : ''}`));
  if (job.status === 'failed' && job.error) {
    main.appendChild(el('div', 'item-sub factory-job-error', String(job.error)));
  }
  item.appendChild(main);
  return item;
}
function renderFactory(data) {
  factoryMeta = data;
  fillFactorySelect($('factory-category'), data.categories || [], 'Category nahi mili');
  fillFactorySelect($('factory-persona'), data.personas || [], 'Persona nahi mila');
  const checks = $('factory-content-types');
  const previous = checkedContentTypes(checks);
  contentTypeChecks(checks, previous.length ? previous : ['text', 'image', 'status']);
  renderTrafficMode(data.trafficMode || 'normal');
  const note = $('factory-ffmpeg-note');
  if (data.ffmpegAvailable === false) {
    note.hidden = false;
    note.textContent = 'Sach ye hai: server par ffmpeg nahi mila, isliye video generation abhi nahi chalegi. Text, image aur status chalenge; video ke liye server par ffmpeg install hona chahiye.';
  } else {
    note.hidden = true;
    note.textContent = '';
  }
  const s = data.stats || {};
  $('factory-stats').textContent =
    `Kul bot: ${s.totalBots ?? 0} · Chalu: ${s.enabledBots ?? 0} · Aaj ki post: ${s.postsToday ?? 0}`
    + ` · Jobs — line me: ${s.jobsQueued ?? 0}, ho gaye: ${s.jobsDone ?? 0}, fail: ${s.jobsFailed ?? 0}`;
  const jobsBox = $('factory-jobs');
  jobsBox.textContent = '';
  const jobs = Array.isArray(data.jobs) ? data.jobs : [];
  for (const job of jobs) jobsBox.appendChild(factoryJobItem(job));
  $('factory-jobs-empty').hidden = jobs.length > 0;
  $('factory-msg').textContent = '';
}
async function loadFactory() {
  try {
    const data = await api('/api/admin/bots/factory');
    renderFactory(data);
    return data;
  } catch (e) {
    // Factory API na mile to bhi purani bot list chalti rahe.
    $('factory-msg').textContent = `Factory load nahi hui: ${e.message}`;
    $('factory-stats').textContent = 'Factory stats nahi aaye.';
    if (!$('factory-content-types').childNodes.length) {
      contentTypeChecks($('factory-content-types'), ['text', 'image', 'status']);
    }
    return null;
  }
}
document.querySelectorAll('.traffic-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    const mode = btn.dataset.trafficMode;
    document.querySelectorAll('.traffic-btn').forEach((b) => { b.disabled = true; });
    try {
      const data = await api('/api/admin/bots/traffic', { method: 'POST', body: { mode } });
      renderTrafficMode(data.trafficMode || mode);
      toast(data.message || 'Traffic mode badal gaya.');
      await loadBots();
    } catch (e) { toast(e.message, true); }
    finally {
      document.querySelectorAll('.traffic-btn').forEach((b) => { b.disabled = false; });
    }
  });
});
$('btn-factory-create').addEventListener('click', async () => {
  const btn = $('btn-factory-create');
  if (btn.disabled) return;
  const category = $('factory-category').value;
  const persona = $('factory-persona').value;
  const count = Number($('factory-count').value);
  const contentTypes = checkedContentTypes($('factory-content-types'));
  if (!category) { toast('Pehle category chuno.', true); return; }
  if (!persona) { toast('Pehle persona chuno.', true); return; }
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    toast('Bot ki sankhya 1 se 20 ke beech rakho.', true);
    $('factory-count').focus();
    return;
  }
  if (!contentTypes.length) { toast('Kam se kam ek content type tick karo.', true); return; }
  btn.disabled = true;
  btn.textContent = 'Bot ban rahe hain…';
  try {
    const data = await api('/api/admin/bots/factory', {
      method: 'POST',
      body: {
        category, count, persona,
        frequency: $('factory-frequency').value,
        contentTypes,
      },
    });
    const made = Array.isArray(data.bots) ? data.bots.length : count;
    toast(data.message || `${made} bot ban gaye.`);
    $('factory-msg').textContent = data.message || `${made} bot ban gaye — neeche list me dikh rahe hain.`;
    await loadBots();
  } catch (e) {
    $('factory-msg').textContent = e.message;
    toast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Bot banao';
  }
});

let allBotsCache = [];
async function loadBots() {
  const [, data] = await Promise.all([loadFactory(), api('/api/admin/bots')]);
  allBotsCache = data.bots;
  const select = $('bot-category-filter');
  if (select) {
    const current = select.value;
    select.textContent = '';
    const all = document.createElement('option');
    all.value = ''; all.textContent = 'Saari category';
    select.appendChild(all);
    for (const c of data.categories || []) {
      const opt = document.createElement('option');
      opt.value = c; opt.textContent = c;
      select.appendChild(opt);
    }
    select.value = [...select.options].some((o) => o.value === current) ? current : '';
  }
  renderBots();
}
function renderBots() {
  const q = ($('bot-search') ? $('bot-search').value : '').trim().toLowerCase();
  const cat = $('bot-category-filter') ? $('bot-category-filter').value : '';
  const bots = allBotsCache.filter((bot) =>
    (!cat || bot.category === cat)
    && (!q || [bot.name, bot.username, bot.category]
      .some((x) => String(x || '').toLowerCase().includes(q))));
  const list = $('bots-list');
  list.textContent = '';
  for (const bot of bots) list.appendChild(botItem(bot));
  $('bots-empty').hidden = bots.length > 0;
  $('bots-empty').textContent = allBotsCache.length
    ? 'Is search/category me koi bot nahi mila.'
    : 'Abhi koi bot nahi hai. Neeche se naya bot banao.';
}
async function botBulk(action, scope, btn) {
  const category = scope === 'category' ? $('bot-category-filter').value : null;
  if (scope === 'category' && !category) {
    toast('Pehle upar category chuno, phir ye button dabao.', true);
    return;
  }
  const keepPosts = $('bot-bulk-keep-posts').checked;
  if (action === 'delete') {
    const who = category ? `"${category}" category ke saare bot` : 'SAARE bot';
    if (!confirm(`${who} ${keepPosts ? 'band (retire) kar dein? Purani post rahengi.' : 'unki post samet hamesha ke liye delete kar dein? Wapas nahi aayenge.'}`)) return;
  }
  if (action === 'suspend' && !confirm(
    `${category ? `"${category}" category ke` : 'Saare'} bot suspend kar dein? Unki post/profile bhi band ho jayegi.`)) return;
  if (action === 'hide' && !confirm(
    `${category ? `"${category}" category ke` : 'Saare'} bot dusre users se chhupa dein? Bot post karte rahenge, par aam user ko kahin nahi dikhenge. Sirf admin ko dikhenge.`)) return;
  btn.disabled = true;
  try {
    const data = await api('/api/admin/bots/bulk', {
      method: 'POST',
      body: { action, category, keepPosts, confirm: action === 'delete' },
    });
    toast(data.message);
    $('bot-bulk-msg').textContent = data.message;
    await loadBots();
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
}
function botItem(bot) {
  const item = el('div', 'item bot-item');
  const top = el('div', 'item-top');
  top.appendChild(avatarNode(bot));
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  name.appendChild(el('span', '', bot.name || 'Bot'));
  appendBadgeTitle(name, bot);
  name.appendChild(el('span', `tag ${bot.enabled ? 'online' : 'dismissed'}`,
    bot.enabled ? 'CHALU' : 'PAUSE'));
  if (bot.suspended) name.appendChild(el('span', 'tag suspended', 'SUSPEND'));
  if (bot.hiddenFromUsers) name.appendChild(el('span', 'tag dismissed', '🙈 CHHUPA HAI'));
  main.appendChild(name);
  main.appendChild(el('div', 'item-sub',
    `@${bot.username} · ${bot.category} · ${bot.followersCount} followers`));
  if (bot.hiddenFromUsers) main.appendChild(el('div', 'item-sub',
    '🙈 Dusre users se chhupa hai — feed/search/profile/status/reels/LifeVerse me aam user ko nahi dikhta. Sirf admin ko dikhta hai, post karta rehta hai.'));
  main.appendChild(el('div', 'item-sub',
    `Kul post: ${bot.postCount} · Active status: ${bot.statusCount} · Content: ${bot.contentCount} lines (${bot.contentSource === 'custom' ? 'owner ki jodi hui' : 'library'})`));
  main.appendChild(el('div', 'item-sub',
    `Aakhri post: ${bot.lastPostAt ? fmtDate(bot.lastPostAt) : 'abhi nahi'} · Agli post: ${bot.nextPostAt ? fmtDate(bot.nextPostAt) : '—'}`));
  const botContentTypes = Array.isArray(bot.contentTypes) ? bot.contentTypes : [];
  main.appendChild(el('div', 'item-sub',
    `Persona: ${personaLabel(bot.persona) || '—'} · Content: ${botContentTypes.length ? botContentTypes.map(contentTypeLabel).join(', ') : '—'}`));
  if (bot.mediaCounts) {
    main.appendChild(el('div', 'item-sub',
      `Media: ${bot.mediaCounts.image ?? 0} image · ${bot.mediaCounts.video ?? 0} video · ${bot.mediaCounts.reel ?? 0} reel`));
  }
  if (bot.jobs) {
    main.appendChild(el('div', 'item-sub',
      `Generation jobs: ${bot.jobs.queued ?? 0} line me · ${bot.jobs.done ?? 0} ho gaye · ${bot.jobs.failed ?? 0} fail`));
  }
  if (bot.trend) {
    main.appendChild(el('div', 'item-sub',
      `Khabar source: ${bot.trend.sourceEnabled ? 'CHALU' : 'BAND'} · ${bot.trend.sources.join(', ')} · Dekhi khabar: ${bot.trend.seenCount}`));
    if (bot.trend.lastCheckedAt) main.appendChild(el('div', 'item-sub',
      `Aakhri source check: ${fmtDate(bot.trend.lastCheckedAt)}${bot.trend.lastError ? ` · Dikkat: ${bot.trend.lastError}` : ''}`));
  }
  main.appendChild(el('div', 'item-sub',
    bot.avatarSource === 'owner'
      ? 'DP: owner ki lagayi photo (auto-change se surakshit)'
      : `DP: bot ki khud banayi generated design ${bot.avatarVariant || 1}${bot.avatarNextChangeAt ? ` · agli khud badlegi: ${fmtDate(bot.avatarNextChangeAt)}` : ''}`));
  if (bot.health) {
    const healthLabel = {
      theek: '🟢 Health theek', pause: '⏸ Pause hai',
      suspend: '⛔ Suspend hai', dikkat: '🟠 Dikkat hai',
    }[bot.health.status] || bot.health.status;
    main.appendChild(el('div', 'item-sub',
      `${healthLabel} · Aakhri post: ${bot.health.lastPostAt ? fmtDate(bot.health.lastPostAt) : 'abhi nahi'}`
      + ` · Fail job: ${bot.health.failedJobs} · Line me job: ${bot.health.queuedJobs}`
      + (bot.health.lastError ? ` · Aakhri dikkat: ${bot.health.lastError}` : '')));
  }
  if (bot.about) main.appendChild(el('div', 'item-body', bot.about));
  top.appendChild(main);
  item.appendChild(top);

  // On/off + frequency + abhi post
  const controls = el('div', 'actions bot-controls');
  const freqSelect = document.createElement('select');
  freqSelect.setAttribute('aria-label', 'Bot frequency');
  for (const [value, label] of BOT_FREQUENCY_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label;
    freqSelect.appendChild(opt);
  }
  freqSelect.value = bot.frequency || 'normal';
  controls.appendChild(botField('Kitni baar post kare', freqSelect));
  controls.appendChild(actionBtn(bot.enabled ? 'Pause karo' : 'Chalu karo',
    bot.enabled ? 'warn' : 'ok', async () => {
      const data = await api(`/api/admin/bots/${bot.id}`, {
        method: 'PATCH',
        body: { enabled: !bot.enabled, frequency: freqSelect.value },
      });
      toast(data.message);
      await loadBots();
    }));
  controls.appendChild(actionBtn(
    bot.hiddenFromUsers ? '👀 Dusre user ko dikhao' : '🙈 Dusre user se chhupao',
    bot.hiddenFromUsers ? 'ok' : 'warn', async () => {
      if (!bot.hiddenFromUsers && !confirm(
        `@${bot.username} ko dusre users se chhupa dein? Bot post karta rahega, par aam user ko kahin nahi dikhega. Sirf admin ko dikhega.`)) return;
      const data = await api(`/api/admin/bots/${bot.id}`, {
        method: 'PATCH', body: { hiddenFromUsers: !bot.hiddenFromUsers },
      });
      toast(data.message);
      await loadBots();
    }));
  controls.appendChild(actionBtn('🗑 Bot delete karo', 'danger', async () => {
    if (!confirm(`@${bot.username} aur uski saari post hamesha ke liye delete kar dein? Wapas nahi aayega.`)) return;
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'DELETE', body: { keepPosts: false },
    });
    toast(data.message);
    await loadBots();
  }));
  controls.appendChild(actionBtn('Frequency save karo', 'ghost', async () => {
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'PATCH', body: { frequency: freqSelect.value },
    });
    toast(data.message);
    await loadBots();
  }));
  controls.appendChild(actionBtn('Abhi post karo', 'primary', async () => {
    const data = await api(`/api/admin/bots/${bot.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    toast(data.message);
    await loadBots();
  }));
  controls.appendChild(actionBtn('Abhi status lagao', 'ghost', async () => {
    const data = await api(`/api/admin/bots/${bot.id}/post-now`, {
      method: 'POST', body: { kind: 'status' },
    });
    toast(data.message);
    await loadBots();
  }));
  for (const [label, kind] of [['Image banao', 'image'], ['Video banao', 'video']]) {
    controls.appendChild(actionBtn(label, 'ghost', async () => {
      const data = await api(`/api/admin/bots/${bot.id}/post-now`, {
        method: 'POST', body: { kind },
      });
      toast(data.message || (data.queued
        ? `${label.replace(' banao', '')} line me lag gaya — upar jobs me dikhega.`
        : 'Ho gaya.'));
      await loadBots();
    }));
  }
  if (bot.trend) {
    controls.appendChild(actionBtn(
      bot.trend.sourceEnabled ? 'Khabar source band karo' : 'Khabar source chalu karo',
      bot.trend.sourceEnabled ? 'warn' : 'ok', async () => {
        const data = await api(`/api/admin/bots/${bot.id}`, {
          method: 'PATCH', body: { trendSourceEnabled: !bot.trend.sourceEnabled },
        });
        toast(data.message);
        await loadBots();
      }));
  }
  item.appendChild(controls);

  // Naam / category / bio / photo
  const edit = el('div', 'bot-edit');
  const nameInput = botInput(bot.name, 50);
  const catInput = botInput(bot.category, 30);
  const bioInput = document.createElement('textarea');
  bioInput.rows = 2; bioInput.maxLength = 140; bioInput.value = bot.about || '';
  edit.append(botField('Naam', nameInput), botField('Category', catInput),
    botField('Bio', bioInput));
  const photoInput = document.createElement('input');
  photoInput.type = 'file'; photoInput.accept = 'image/*'; photoInput.hidden = true;
  edit.appendChild(photoInput);
  const editActions = el('div', 'actions');
  editActions.appendChild(actionBtn('Naam/bio save karo', 'primary', async () => {
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'PATCH',
      body: { name: nameInput.value.trim(), category: catInput.value.trim(), about: bioInput.value.trim() },
    });
    toast(data.message);
    await loadBots();
  }));
  editActions.appendChild(actionBtn('Nayi DP banao', 'ghost', async () => {
    const data = await api(`/api/admin/bots/${bot.id}/avatar/regenerate`, { method: 'POST', body: {} });
    toast(data.message);
    await loadBots();
  }));
  editActions.appendChild(actionBtn('Photo badlo', 'ghost', async () => { photoInput.click(); }));
  editActions.appendChild(actionBtn('Photo hatao', 'ghost', async () => {
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'PATCH', body: { avatar: null },
    });
    toast(data.message);
    await loadBots();
  }));
  photoInput.addEventListener('change', async () => {
    const file = photoInput.files && photoInput.files[0];
    photoInput.value = '';
    if (!file) return;
    try {
      const avatar = await botPhotoDataUrl(file);
      const data = await api(`/api/admin/bots/${bot.id}`, {
        method: 'PATCH', body: { avatar },
      });
      toast(data.message);
      await loadBots();
    } catch (e) { toast(e.message || 'Photo nahi lagi.', true); }
  });
  edit.appendChild(editActions);
  item.appendChild(edit);

  // Badge / title / effects
  const badgeRow = el('div', 'bot-edit');
  const badgeSelect = document.createElement('select');
  for (const [value, label] of BADGE_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = value; opt.textContent = label;
    badgeSelect.appendChild(opt);
  }
  badgeSelect.value = badgeKindOf(bot);
  const titleInput = botInput(bot.title || 'Bot', 40, 'Jaise: Bot, Creator, VIP');
  badgeRow.append(botField('Badge', badgeSelect), botField('Title', titleInput));
  const effectSelects = {};
  for (const [key, label] of [['frame', 'Frame'], ['name', 'Naam rang'],
    ['bg', 'Background'], ['badgeAnim', 'Badge animation']]) {
    const select = document.createElement('select');
    const none = document.createElement('option');
    none.value = 'none'; none.textContent = 'Koi nahi';
    select.appendChild(none);
    select.dataset.effectKey = key;
    effectSelects[key] = select;
    badgeRow.appendChild(botField(label, select));
  }
  loadEffectTemplates().then((templates) => {
    const byKey = {
      frame: templates.frames, name: templates.nameEffects,
      bg: templates.backgrounds, badgeAnim: templates.badgeAnims,
    };
    for (const [key, select] of Object.entries(effectSelects)) {
      for (const t of byKey[key] || []) {
        const opt = document.createElement('option');
        opt.value = t.id; opt.textContent = t.label;
        select.appendChild(opt);
      }
      const current = (bot.effects && bot.effects[key]) || 'none';
      select.value = [...select.options].some((o) => o.value === current) ? current : 'none';
    }
  }).catch(() => {});
  const badgeActions = el('div', 'actions');
  badgeActions.appendChild(actionBtn('Badge/title/effect save karo', 'primary', async () => {
    const effects = {};
    for (const [key, select] of Object.entries(effectSelects)) effects[key] = select.value;
    const data = await api(`/api/admin/users/${bot.id}`, {
      method: 'PATCH',
      body: { badge: badgeSelect.value, title: titleInput.value.trim() || null, effects },
    });
    toast(data.message);
    await loadBots();
  }));
  badgeRow.appendChild(badgeActions);
  item.appendChild(badgeRow);

  // Persona + content types edit
  const factoryRow = el('div', 'bot-edit');
  const personaSelect = document.createElement('select');
  personaSelect.setAttribute('aria-label', 'Bot persona');
  const personaOptions = [...((factoryMeta && factoryMeta.personas) || [])];
  if (bot.persona && !personaOptions.some((p) => p.id === bot.persona)) {
    personaOptions.push({ id: bot.persona, label: bot.persona });
  }
  if (!personaOptions.length) {
    const opt = document.createElement('option');
    opt.value = ''; opt.textContent = 'Persona list nahi aayi';
    personaSelect.appendChild(opt);
  }
  for (const p of personaOptions) {
    const opt = document.createElement('option');
    opt.value = p.id; opt.textContent = p.label || p.id;
    personaSelect.appendChild(opt);
  }
  if (bot.persona) personaSelect.value = bot.persona;
  factoryRow.appendChild(botField('Persona (andaaz)', personaSelect));
  const botTypeChecks = el('div', 'content-type-row');
  contentTypeChecks(botTypeChecks, botContentTypes);
  const typesField = el('div', 'bot-field');
  typesField.appendChild(el('span', '', 'Content type'));
  typesField.appendChild(botTypeChecks);
  factoryRow.appendChild(typesField);
  const factoryActions = el('div', 'actions');
  factoryActions.appendChild(actionBtn('Persona/content save karo', 'primary', async () => {
    const contentTypes = checkedContentTypes(botTypeChecks);
    if (!contentTypes.length) { toast('Kam se kam ek content type tick karo.', true); return; }
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'PATCH',
      body: { persona: personaSelect.value || null, contentTypes },
    });
    toast(data.message || 'Persona aur content type save ho gaye.');
    await loadBots();
  }));
  factoryRow.appendChild(factoryActions);
  item.appendChild(factoryRow);

  // Content lines + posts (khulne par load)
  const detail = el('div', 'bot-detail');
  detail.hidden = true;
  const detailActions = el('div', 'actions');
  detailActions.appendChild(actionBtn('Content aur post dekho', 'ghost', async () => {
    if (!detail.hidden) { detail.hidden = true; return; }
    detail.textContent = 'Load ho raha hai…';
    detail.hidden = false;
    const [content, postsData] = await Promise.all([
      api(`/api/admin/bots/${bot.id}/content`),
      api(`/api/admin/bots/${bot.id}/posts?limit=30`),
    ]);
    detail.textContent = '';
    detail.appendChild(el('h4', '', `Content lines (${content.source === 'custom' ? 'owner ki' : 'library'})`));
    const linesBox = el('div', 'bot-lines');
    for (const line of content.lines) {
      const row = el('div', 'bot-line');
      row.appendChild(el('span', '', line.body));
      if (line.id) {
        row.appendChild(actionBtn('Hatao', 'danger', async () => {
          const data = await api(`/api/admin/bots/${bot.id}/content/${line.id}`, { method: 'DELETE' });
          toast(data.message);
          await loadBots();
        }));
      }
      linesBox.appendChild(row);
    }
    detail.appendChild(linesBox);
    const addBox = document.createElement('textarea');
    addBox.rows = 3;
    addBox.placeholder = 'Nayi content line likho — har line ek post/status. Jodte hi bot yahi lines use karega.';
    detail.appendChild(addBox);
    detail.appendChild(actionBtn('Content lines jodo', 'primary', async () => {
      const data = await api(`/api/admin/bots/${bot.id}/content`, {
        method: 'POST', body: { lines: addBox.value },
      });
      toast(data.message);
      await loadBots();
    }));
    detail.appendChild(el('h4', '', 'Bot ki post'));
    if (!postsData.posts.length) detail.appendChild(el('p', 'muted small', 'Abhi koi post nahi hai.'));
    for (const post of postsData.posts) {
      const row = el('div', 'bot-line');
      row.appendChild(el('span', '',
        `${fmtDate(post.createdAt)} · ${String(post.caption || '').slice(0, 140)} · ${post.likeCount} like`));
      row.appendChild(actionBtn('Post delete', 'danger', async () => {
        if (!confirm('Ye bot post delete kar dein?')) return;
        const data = await api(`/api/admin/posts/${post.id}`, { method: 'DELETE' });
        toast(data.message || 'Post delete ho gayi.');
        await loadBots();
      }));
      detail.appendChild(row);
    }
    if (postsData.statuses.length) {
      detail.appendChild(el('h4', '', 'Bot ke status'));
      for (const st of postsData.statuses) {
        detail.appendChild(el('div', 'bot-line',
          `${fmtDate(st.createdAt)} · ${String(st.body || '').slice(0, 140)}`));
      }
    }
  }));
  detailActions.appendChild(actionBtn(
    bot.suspended ? 'Suspend hatao' : 'Suspend karo', bot.suspended ? 'ok' : 'warn',
    async () => {
      const data = await api(`/api/admin/users/${bot.id}`, {
        method: 'PATCH', body: { suspended: !bot.suspended },
      });
      toast(data.message);
      await loadBots();
    }));
  detailActions.appendChild(actionBtn('Bot band karo, post rakho', 'warn', async () => {
    if (!confirm(`@${bot.username} band (retire) kar dein? Purani post feed me dikhti rahengi, nayi post nahi aayegi.`)) return;
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'DELETE', body: { keepPosts: true },
    });
    toast(data.message);
    await loadBots();
  }));
  detailActions.appendChild(actionBtn('Bot + post delete karo', 'danger', async () => {
    if (!confirm(`@${bot.username} aur uski saari post hamesha ke liye delete kar dein?`)) return;
    const data = await api(`/api/admin/bots/${bot.id}`, {
      method: 'DELETE', body: { keepPosts: false },
    });
    toast(data.message);
    await loadBots();
  }));
  item.append(detailActions, detail);
  return item;
}
$('btn-create-bot').addEventListener('click', async () => {
  const btn = $('btn-create-bot');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const data = await api('/api/admin/bots', {
      method: 'POST',
      body: {
        name: $('bot-new-name').value.trim(),
        username: $('bot-new-username').value.trim(),
        category: $('bot-new-category').value.trim() || 'custom',
        about: $('bot-new-about').value.trim(),
        frequency: $('bot-new-frequency').value,
        lines: $('bot-new-lines').value,
      },
    });
    toast(data.message);
    $('bot-new-name').value = '';
    $('bot-new-username').value = '';
    $('bot-new-about').value = '';
    $('bot-new-lines').value = '';
    await loadBots();
  } catch (e) { toast(e.message, true); }
  finally { btn.disabled = false; }
});
$('btn-bots-new-dp').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const data = await api('/api/admin/bots/avatar/regenerate-all', { method: 'POST', body: {} });
    toast(data.message);
    await loadBots();
  } catch (err) { toast(err.message, true); }
  finally { btn.disabled = false; }
});
$('bot-search').addEventListener('input', renderBots);
$('bot-category-filter').addEventListener('change', renderBots);
document.querySelectorAll('[data-bulk]').forEach((btn) => {
  btn.addEventListener('click', () => botBulk(btn.dataset.bulk, btn.dataset.scope, btn));
});
$('btn-refresh-bots').addEventListener('click', () => {
  loadBots().then(() => toast('Bots refresh ho gaye.')).catch((e) => toast(e.message, true));
});


// ---------------------------------------------------------------- LifeVerse admin
let lifeVerseMoods = [];
async function loadLifeVerseAdmin() {
  const data = await api('/api/admin/lifeverse');
  lifeVerseMoods = data.moods || [];
  $('lifeverse-admin-stats').textContent =
    `${data.stats.citizens} AI Citizens · ${data.stats.communities} mohalle · ${data.stats.friendships} AI dostiyan — ${data.tagline}`;
  const fillSelect = (id, items, keepFirst) => {
    const select = $(id);
    const current = select.value;
    const first = keepFirst ? select.querySelector('option') : null;
    select.textContent = '';
    if (first) select.appendChild(first);
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.label;
      select.appendChild(opt);
    }
    if ([...select.options].some((o) => o.value === current)) select.value = current;
  };
  renderEngineAdmin(data.engine);
  fillSelect('lv-category', data.categories || [], false);
  fillSelect('lv-persona', data.personas || [], false);
  fillSelect('lv-community-category', data.categories || [], true);

  const communitiesList = $('lv-communities-list');
  communitiesList.textContent = '';
  for (const community of data.communities) {
    const item = el('div', 'item');
    const top = el('div', 'item-top');
    const main = el('div', 'item-main');
    const name = el('div', 'item-name');
    name.appendChild(el('span', '', `${community.emoji} ${community.name}`));
    main.appendChild(name);
    main.appendChild(el('p', 'muted small',
      `${community.memberCount} citizen · ${community.postCount} post${community.description ? ` · ${community.description}` : ''}`));
    top.appendChild(main);
    item.appendChild(top);
    const actions = el('div', 'actions');
    const del = el('button', 'btn danger', 'Mohalla hatao');
    del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm(`"${community.name}" mohalla hata dein? Post feed me rahengi, sirf mohalla jayega.`)) return;
      del.disabled = true;
      try {
        const result = await api(`/api/admin/lifeverse/communities/${community.id}`,
          { method: 'DELETE' });
        toast(result.message);
        await loadLifeVerseAdmin();
      } catch (e) { toast(e.message, true); }
      finally { del.disabled = false; }
    });
    actions.appendChild(del);
    item.appendChild(actions);
    communitiesList.appendChild(item);
  }
  $('lv-communities-empty').hidden = data.communities.length > 0;

  const citizensList = $('lv-citizens-list');
  citizensList.textContent = '';
  for (const citizen of data.citizens) citizensList.appendChild(lifeVerseCitizenItem(citizen));
  $('lv-citizens-empty').hidden = data.citizens.length > 0;
}
function renderEngineAdmin(engine) {
  if (!engine) return;
  $('lv-engine-enabled').value = engine.enabled ? '1' : '0';
  $('lv-engine-speed').value = engine.speed;
  const st = engine.stats || {};
  $('lv-engine-stats').textContent =
    `${engine.enabled ? '🟢 Chalu' : '⏸ Band'} · raftaar ${engine.speed} · line me ${st.queuedJobs || 0} post`
    + ` · aaj 🤖 ${st.reactionsToday || 0} AI reaction, ${st.commentsToday || 0} AI comment,`
    + ` ${st.sharesToday || 0} AI share, ${st.ignoresToday || 0} ignore`
    + ` · kul ${st.doneJobs || 0} post par faisla ho chuka`;
  const list = $('lv-engine-actions');
  list.textContent = '';
  for (const a of engine.recentActions || []) {
    const item = el('div', 'item');
    const main = el('div', 'item-main');
    const kindLabel = { react: '🤖 AI reaction', comment: '🤖 AI comment', share: '🤖 AI share' }[a.kind] || a.kind;
    main.appendChild(el('div', 'item-name', `${kindLabel} — ${a.citizen} (@${a.username})`));
    main.appendChild(el('p', 'muted small',
      `${a.targetType === 'reel' ? 'Reel' : 'Post'} #${a.targetId}${a.reason ? ` · wajah: ${a.reason}` : ''}`));
    if (a.body) main.appendChild(el('p', 'small', a.body));
    item.appendChild(main);
    list.appendChild(item);
  }
  $('lv-engine-actions-empty').hidden = (engine.recentActions || []).length > 0;
}
function lifeVerseCitizenItem(citizen) {
  const item = el('div', 'item bot-item');
  const top = el('div', 'item-top');
  top.appendChild(avatarNode(citizen));
  const main = el('div', 'item-main');
  const name = el('div', 'item-name');
  name.appendChild(el('span', '', citizen.name || 'AI Citizen'));
  appendBadgeTitle(name, citizen);
  name.appendChild(el('span', 'tag online', 'AI CITIZEN'));
  if (citizen.paused) name.appendChild(el('span', 'tag dismissed', 'PAUSE'));
  if (citizen.hiddenFromUsers) name.appendChild(el('span', 'tag dismissed', '🙈 CHHUPA HAI'));
  main.appendChild(name);
  main.appendChild(el('p', 'muted small',
    `@${citizen.username} · ${citizen.moodEmoji} ${citizen.moodLabel}${citizen.city ? ` · 📍 ${citizen.city}` : ''} · ${citizen.friendsCount} AI dost · diary ${citizen.diaryCount} entry`));
  if (citizen.personality) main.appendChild(el('p', 'small', citizen.personality));
  if (citizen.communities && citizen.communities.length) {
    main.appendChild(el('p', 'muted small',
      `Mohalle: ${citizen.communities.map((c) => `${c.emoji} ${c.name}`).join(', ')}`));
  }
  top.appendChild(main);
  item.appendChild(top);

  const form = el('div', 'factory-grid');
  const moodLabel = el('label', 'bot-field', 'Mood');
  const moodSelect = document.createElement('select');
  const autoOpt = document.createElement('option');
  autoOpt.value = 'auto';
  autoOpt.textContent = 'Auto (samay se badle)';
  moodSelect.appendChild(autoOpt);
  for (const mood of lifeVerseMoods) {
    const opt = document.createElement('option');
    opt.value = mood.id;
    opt.textContent = `${mood.emoji} ${mood.label}`;
    moodSelect.appendChild(opt);
  }
  moodSelect.value = citizen.moodSource === 'admin' ? citizen.mood : 'auto';
  moodLabel.appendChild(moodSelect);
  const personalityLabel = el('label', 'bot-field', 'Personality');
  const personalityInput = document.createElement('input');
  personalityInput.type = 'text';
  personalityInput.maxLength = 200;
  personalityInput.value = citizen.personality || '';
  personalityLabel.appendChild(personalityInput);
  const cityLabel = el('label', 'bot-field', 'Sheher');
  const cityInput = document.createElement('input');
  cityInput.type = 'text';
  cityInput.maxLength = 60;
  cityInput.value = citizen.city || '';
  cityLabel.appendChild(cityInput);
  const interestsLabel = el('label', 'bot-field', 'Pasand (comma se alag)');
  const interestsInput = document.createElement('input');
  interestsInput.type = 'text';
  interestsInput.value = (citizen.interests || []).join(', ');
  interestsLabel.appendChild(interestsInput);
  form.append(moodLabel, personalityLabel, cityLabel, interestsLabel);
  item.appendChild(form);

  const actions = el('div', 'actions');
  const save = el('button', 'btn primary', 'Save karo');
  save.type = 'button';
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const result = await api(`/api/admin/lifeverse/citizens/${citizen.id}`, {
        method: 'PATCH',
        body: {
          mood: moodSelect.value,
          personality: personalityInput.value.trim(),
          city: cityInput.value.trim(),
          interests: interestsInput.value,
        },
      });
      toast(result.message);
      await loadLifeVerseAdmin();
    } catch (e) { toast(e.message, true); }
    finally { save.disabled = false; }
  });
  const pause = el('button', `btn ${citizen.paused ? 'ok' : 'ghost'}`,
    citizen.paused ? 'Citizen chalu karo' : 'Citizen pause karo');
  pause.type = 'button';
  pause.addEventListener('click', async () => {
    pause.disabled = true;
    try {
      await api(`/api/admin/lifeverse/citizens/${citizen.id}`, {
        method: 'PATCH', body: { paused: !citizen.paused },
      });
      toast(citizen.paused ? 'Citizen chalu ho gaya.' : 'Citizen pause ho gaya — post aur jawab band.');
      await loadLifeVerseAdmin();
    } catch (e) { toast(e.message, true); }
    finally { pause.disabled = false; }
  });
  const hide = el('button', `btn ${citizen.hiddenFromUsers ? 'ok' : 'warn'}`,
    citizen.hiddenFromUsers ? '👀 Dusre user ko dikhao' : '🙈 Dusre user se chhupao');
  hide.type = 'button';
  hide.addEventListener('click', async () => {
    if (!citizen.hiddenFromUsers && !confirm(
      `@${citizen.username} ko dusre users se chhupa dein? Citizen post karta rahega, par aam user ko kahin nahi dikhega.`)) return;
    hide.disabled = true;
    try {
      const result = await api(`/api/admin/lifeverse/citizens/${citizen.id}`, {
        method: 'PATCH', body: { hiddenFromUsers: !citizen.hiddenFromUsers },
      });
      toast(result.message || (citizen.hiddenFromUsers
        ? 'Citizen dusre users ko phir dikhne laga.' : 'Citizen dusre users se chhup gaya.'));
      await loadLifeVerseAdmin();
    } catch (e) { toast(e.message, true); }
    finally { hide.disabled = false; }
  });
  const del = el('button', 'btn danger', 'Citizen delete karo');
  del.type = 'button';
  del.addEventListener('click', async () => {
    if (!confirm(`@${citizen.username} citizen uski post samet hamesha ke liye delete kar dein?`)) return;
    del.disabled = true;
    try {
      const result = await api(`/api/admin/lifeverse/citizens/${citizen.id}`,
        { method: 'DELETE', body: { keepPosts: false } });
      toast(result.message);
      await loadLifeVerseAdmin();
    } catch (e) { toast(e.message, true); }
    finally { del.disabled = false; }
  });
  actions.append(save, pause, hide, del);
  item.appendChild(actions);
  return item;
}
$('btn-lv-engine-save').addEventListener('click', async () => {
  const btn = $('btn-lv-engine-save');
  btn.disabled = true;
  try {
    const data = await api('/api/admin/lifeverse/engine', {
      method: 'POST',
      body: {
        enabled: $('lv-engine-enabled').value === '1',
        speed: $('lv-engine-speed').value,
      },
    });
    $('lv-engine-msg').textContent = data.message;
    toast(data.message);
    renderEngineAdmin(data.engine);
  } catch (e) { $('lv-engine-msg').textContent = e.message; toast(e.message, true); }
  finally { btn.disabled = false; }
});
$('btn-lv-engine-run').addEventListener('click', async () => {
  const btn = $('btn-lv-engine-run');
  btn.disabled = true;
  try {
    const data = await api('/api/admin/lifeverse/engine/run', { method: 'POST' });
    $('lv-engine-msg').textContent = data.message;
    toast(data.message);
    renderEngineAdmin(data.engine);
  } catch (e) { $('lv-engine-msg').textContent = e.message; toast(e.message, true); }
  finally { btn.disabled = false; }
});
$('btn-refresh-lifeverse').addEventListener('click', () => {
  loadLifeVerseAdmin().catch((e) => toast(e.message, true));
});
$('btn-lv-create').addEventListener('click', async () => {
  const btn = $('btn-lv-create');
  btn.disabled = true;
  try {
    const data = await api('/api/admin/lifeverse/citizens', {
      method: 'POST',
      body: {
        category: $('lv-category').value,
        count: Number($('lv-count').value) || 1,
        persona: $('lv-persona').value,
      },
    });
    $('lv-create-msg').textContent = data.message;
    toast(data.message);
    await loadLifeVerseAdmin();
  } catch (e) {
    $('lv-create-msg').textContent = e.message;
    toast(e.message, true);
  } finally { btn.disabled = false; }
});
$('btn-lv-community-create').addEventListener('click', async () => {
  const btn = $('btn-lv-community-create');
  btn.disabled = true;
  try {
    const data = await api('/api/admin/lifeverse/communities', {
      method: 'POST',
      body: {
        name: $('lv-community-name').value.trim(),
        emoji: $('lv-community-emoji').value.trim(),
        description: $('lv-community-desc').value.trim(),
        category: $('lv-community-category').value || undefined,
      },
    });
    $('lv-community-msg').textContent = data.message;
    toast(data.message);
    $('lv-community-name').value = '';
    $('lv-community-desc').value = '';
    await loadLifeVerseAdmin();
  } catch (e) {
    $('lv-community-msg').textContent = e.message;
    toast(e.message, true);
  } finally { btn.disabled = false; }
});


// Ek ya kai link (har line me ek) ek-ek karke jodo; duplicate/galat chhod do.
async function addEmbedLinks({ textareaId, msgId, path, extra, common, render, listKey, noun }) {
  const urls = [...new Set($(textareaId).value.split(/\s+/).map((x) => x.trim()).filter(Boolean))];
  if (!urls.length) throw new Error('Pehle link dalo.');
  if (urls.length > 50) throw new Error('Ek baar me 50 link tak dalo.');
  let added = 0; const failed = []; const failedUrls = []; let latest = null;
  for (const url of urls) {
    try {
      latest = await api(path, { method: 'POST', body: { url, ...(common ? common() : {}), ...(urls.length === 1 ? extra() : {}) } });
      added += 1;
    } catch (e) { failed.push(e.message); failedUrls.push(url); }
  }
  if (latest) render(latest[listKey] || []);
  const msg = `${added} ${noun} jud gaya${failed.length ? `, ${failed.length} nahi juda (${failed[0]})` : ''}. App ke andar hi chalega.`;
  $(msgId).textContent = msg;
  toast(msg, added === 0);
  if (added) $(textareaId).value = failedUrls.join('\n');
  return added;
}

// ---------------------------------------------------------------- YouTube Shorts
const YT_SIZE_LABELS = { bada: '⭐ Bada', medium: '👤 Medium', chhota: '🌱 Chhota' };
const YT_KIND_LABELS = { short: '📱 Short', long: '🎬 Lambi (~4%)' };
function ytKindSelect(current, onChange) {
  const sel = document.createElement('select');
  sel.className = 'yt-kind-select';
  sel.title = 'Video prakar — lambi video feed me sirf ~4% aati hai';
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
  sel.title = 'Creator size — bada feed me ~5%, medium sabse zyada';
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
    ? '⏸️ Paused — YouTube RSS se nayi video nahi aa rahi. Pool ki purani video home/Shorts me dikhti rahengi. Resume karne ke liye upar wala switch chalu karo.'
    : '🟢 Auto feed chalu hai — channel RSS se nayi video khud aati rahengi.';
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
      (ch.lastFetchedAt ? ` · aakhri check ${new Date(ch.lastFetchedAt).toLocaleString('hi-IN')}` : ' · abhi check nahi hua') +
      (ch.lastError ? ` · dikkat: ${ch.lastError}` : '');
    info.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'yt-admin-actions';
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'btn small-btn danger'; del.textContent = 'Channel hatao';
    del.addEventListener('click', async () => {
      if (!confirm(`"${ch.name || ch.channelId}" aur uski auto video hat jayengi. Pakka?`)) return;
      try {
        const d = await api(`/api/admin/youtube-auto/channels/${ch.id}`, { method: 'DELETE' });
        renderYouTubeShorts(d.shorts || []); renderYouTubeAuto(d);
        toast(d.message || 'Channel hat gaya.');
      } catch (e) { toast(e.message, true); }
    });
    actions.appendChild(ytSizeSelect(ch.creatorSize, async (creatorSize) => {
      try {
        const d = await api(`/api/admin/youtube-auto/channels/${ch.id}`, {
          method: 'PATCH', body: { creatorSize },
        });
        renderYouTubeShorts(d.shorts || []); renderYouTubeAuto(d);
        toast(d.message || 'Creator size badal gaya.');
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
      short.publishedAt ? (short.isFresh ? '🆕 nayi (1 mahine ke andar)' : new Date(short.publishedAt).toLocaleDateString('hi-IN')) : '',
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
        toast('Video prakar badal gaya.');
      } catch (e) { toast(e.message, true); loadYouTubeShorts().catch(() => {}); }
    }));
    actions.appendChild(ytSizeSelect(short.creatorSize, async (creatorSize) => {
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, {
          method: 'PATCH', body: { creatorSize },
        });
        renderYouTubeShorts(data.shorts || []);
        toast('Creator size badal gaya.');
      } catch (e) { toast(e.message, true); loadYouTubeShorts().catch(() => {}); }
    }));
    if (index > 0) actions.appendChild(mkBtn('↑ Upar', 'ghost', () => move('up')));
    if (index < shorts.length - 1) actions.appendChild(mkBtn('↓ Neeche', 'ghost', () => move('down')));
    actions.appendChild(mkBtn('Hatao', 'danger', async () => {
      if (!confirm(`"${short.title || short.videoId}" list se hat jayega. Pakka?`)) return;
      try {
        const data = await api(`/api/admin/youtube-shorts/${short.id}`, { method: 'DELETE' });
        renderYouTubeShorts(data.shorts || []);
        toast(data.message || 'Short hat gaya.');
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
      e.target.checked ? 'Auto feed resume ho gaya.' : '⏸️ Auto feed paused — pool ki purani video dikhti rahengi.');
  } catch (err) { toast(err.message, true); e.target.checked = !e.target.checked; }
});
$('btn-yt-auto-refresh').addEventListener('click', async () => {
  try {
    const d = await youtubeAutoAction({ refresh: true });
    $('yt-auto-msg').textContent = d.refresh && d.refresh.paused
      ? '⏸️ Auto feed paused hai — pehle resume karo.'
      : `Taaza check ho gaya — ${d.refresh && d.refresh.added ? d.refresh.added + ' nayi video judi.' : 'koi nayi video nahi mili.'}`;
  } catch (err) { toast(err.message, true); }
});
$('btn-add-yt-channel').addEventListener('click', async () => {
  const url = $('yt-channel-url').value.trim();
  if (!url) { toast('Channel link ya ID dalo.', true); return; }
  try {
    const data = await api('/api/admin/youtube-auto/channels', {
      method: 'POST', body: { url, name: $('yt-channel-name').value.trim(), category: $('yt-channel-category').value, creatorSize: $('yt-channel-size').value },
    });
    renderYouTubeShorts(data.shorts || []); renderYouTubeAuto(data);
    $('yt-channel-url').value = ''; $('yt-channel-name').value = '';
    $('yt-auto-msg').textContent = data.message || 'Channel jud gaya.';
    toast(data.message || 'Channel jud gaya.');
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
  for (const id of ['btn-ig-bot-discover', 'btn-ig-bot-post-now']) {
    const btn = $(id);
    if (btn) btn.disabled = !bot.enabled;
  }
  const bits = [
    bot.enabled ? '🟢 Bot chalu hai'
      : '⏸️ Paused — discovery aur queue se reel lagna ruka hai, feed ki reel dikhti rahengi. Resume ke liye "Bot chalu (resume)" tick karke setting save karo',
    `roz ${bot.perDay} link`,
    bot.autoApprove ? 'auto-approve ON' : 'manzoori zaroori',
    `queue me ${bot.queuedCount}`,
    `manzoori me ${bot.pendingCount}`,
    `feed me kul ${bot.activeCount}`,
    `source: ${bot.discoverySource}`,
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
      meta.textContent = `🤖 Bot · category: ${row.category} · source: ${row.source} · ${row.seenCount || 1} jagah dikhi${(row.seenCount || 1) > 1 ? ' (popular)' : ''}`;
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
function renderIgBots(bot) {
  const bots = bot.bots || [];
  $('ig-bots-summary').textContent =
    `Kul ${bot.totalBots} bot (${bot.enabledBots} chalu) · aaj ${bot.postedToday} reel lagi · kul ${bot.postedTotal} reel bot ne dali`;
  const list = $('ig-bots-list');
  list.textContent = '';
  bots.forEach((b) => {
    const row = document.createElement('div');
    row.className = 'yt-admin-row';
    const info = document.createElement('div');
    info.className = 'yt-admin-info';
    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = `🤖 ${b.name} · ${b.category} · ${b.enabled ? '🟢 chalu' : '🔴 band'}`;
    title.appendChild(strong);
    const meta = document.createElement('p');
    meta.className = 'muted small';
    meta.textContent = `dali reel: ${b.reelsPosted} · queue me: ${b.queuedCount} · manzoori me: ${b.pendingCount}`
      + (b.lastPostedAt ? ` · aakhri: ${new Date(b.lastPostedAt).toLocaleString('hi-IN')}` : ' · abhi tak koi reel nahi');
    info.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'yt-admin-actions';
    const viewBtn = document.createElement('button');
    viewBtn.type = 'button'; viewBtn.className = 'btn small-btn ghost';
    viewBtn.textContent = 'Reel dekho';
    viewBtn.addEventListener('click', () => showIgBotDetail(b.id).catch((e) => toast(e.message, true)));
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = `btn small-btn ${b.enabled ? 'danger' : 'primary'}`;
    toggleBtn.textContent = b.enabled ? 'Band karo' : 'Chalu karo';
    toggleBtn.addEventListener('click', () => {
      igBotAction({ botId: b.id, botEnabled: !b.enabled }).catch((e) => toast(e.message, true));
    });
    actions.append(viewBtn, toggleBtn);
    row.append(info, actions);
    list.appendChild(row);
  });
}
async function showIgBotDetail(botId) {
  const data = await api(`/api/admin/instagram-link-bot/bots/${botId}`);
  const box = $('ig-bot-detail');
  box.textContent = '';
  const head = document.createElement('h4');
  head.textContent = `🤖 ${data.bot.name} (${data.bot.category}) — dali hui reel (${data.reels.length})`;
  box.appendChild(head);
  if (!data.reels.length) {
    box.appendChild(Object.assign(document.createElement('p'),
      { className: 'muted small', textContent: 'Is bot ne abhi tak koi reel nahi dali.' }));
  }
  data.reels.forEach((reel) => {
    const p = document.createElement('p');
    p.className = 'small';
    const a = document.createElement('a');
    a.href = reel.permalink; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = reel.permalink;
    p.append(a, document.createTextNode(
      ` · ${new Date(reel.createdAt || Date.now()).toLocaleString('hi-IN')}`));
    box.appendChild(p);
  });
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function igBotAction(body) {
  const data = await api('/api/admin/instagram-link-bot', { method: 'POST', body });
  renderInstagramEmbeds(data.embeds || []);
  renderIgLinkBot(data.bot);
  toast(data.message || 'Ho gaya.');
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
      .filter(Boolean).join(' ') || 'Account naam nahi diya';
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
    if (index > 0) actions.appendChild(mkBtn('↑ Upar', 'ghost', () => move('up')));
    if (index < embeds.length - 1) actions.appendChild(mkBtn('↓ Neeche', 'ghost', () => move('down')));
    actions.appendChild(mkBtn('Hatao', 'danger', async () => {
      if (!confirm(`"${embed.title || embed.shortcode}" list se hat jayega. Pakka?`)) return;
      try {
        const data = await api(`/api/admin/instagram-embeds/${embed.id}`, { method: 'DELETE' });
        renderInstagramEmbeds(data.embeds || []);
        toast(data.message || 'Instagram item hat gaya.');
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
    if (!urls.length) throw new Error('Pehle link dalo.');
    if (urls.length > 50) throw new Error('Ek baar me 50 link tak dalo.');
    if (urls.length > 1) {
      // Kai link ek saath: bot ki queue me, seedha feed me nahi.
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

// ---------------------------------------------------------------- tabs + boot
const LOADERS = {
  dashboard: async () => { await loadStats(); loadAnalytics(); },
  users: loadUsers, effects: loadEffectsAdmin, bots: loadBots, lifeverse: loadLifeVerseAdmin, posts: loadPosts, moderation: () => loadModeration(),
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
