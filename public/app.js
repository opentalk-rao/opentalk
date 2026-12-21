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
  pendingChatFile: null,
  fileSharingEnabled: true,
  fileMaxMb: 25,
  guest: false,
  guestReturn: null,
  googleLoginConfigured: null,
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
  attach: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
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
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor" stroke="none"/>',
  pin: '<path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3Z"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/>',
  'bell-off': '<path d="M8.7 3A6 6 0 0 1 18 8c0 7 3 9 3 9H9"/><path d="M6.3 6.3C6.1 7.1 6 8 6 8c0 7-3 9-3 9h14"/><path d="m2 2 20 20"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  layers: '<path d="m12 2 9 5-9 5-9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  megaphone: '<path d="m3 11 18-7v16L3 13Z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  reply: '<path d="M9 17l-5-5 5-5"/><path d="M4 12h9a7 7 0 0 1 7 7v1"/>',
  forward: '<path d="m15 17 5-5-5-5"/><path d="M20 12H11a7 7 0 0 0-7 7v1"/>',
  edit: '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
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
function fillAvatar(node, name, username, avatar, online, source) {
  applyFrameEffect(node, source);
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
function avatarNode(name, username, online, avatar, source) {
  return fillAvatar(el('div', 'avatar'), name, username, avatar, online, source);
}
// Badge: admin dwara diya nishan, naam ke paas har jagah.
// Backend: user/author par badge:'none'|'blue'|'silver'|'golden'|'owner',
// title:string|null. Kuch jagah senderBadge/senderTitle, status par flat
// badge/title aata hai. Purana verified:true ho to blue tick fallback hai.

// Special effects: user.effects {frame,name,bg,badgeAnim}; kuch jagah flat
// senderEffects/effects aata hai. Template id ke naam alag ho sakte hain,
// isliye keyword se canonical CSS class bhi lagti hai.
function sanitizeEffectId(id) {
  return String(id || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
function effectsOf(source) {
  if (!source || typeof source !== 'object') return {};
  const fx = source.effects || source.senderEffects || {};
  const out = {
    frame: fx.frame || null,
    name: fx.name || null,
    bg: fx.bg || null,
    badgeAnim: fx.badgeAnim || fx.badge_anim || null,
  };
  // Owner hamesha khaas: effect none ho to bhi golden frame default.
  const isOwner = source.badge === 'owner' || source.senderBadge === 'owner';
  if (isOwner && (!out.frame || out.frame === 'none')) out.frame = 'golden-glow';
  if (isOwner && (!out.bg || out.bg === 'none')) out.bg = 'dark-royal';
  return out;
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
function effectClasses(kind, id) {
  const canon = canonicalEffect(kind, id);
  if (!canon) return [];
  const prefix = kind === 'frame' ? 'effect-frame-'
    : kind === 'name' ? 'effect-name-'
    : kind === 'bg' ? 'effect-bg-' : 'effect-badge-anim-';
  const classes = [`${prefix}${canon}`];
  const raw = sanitizeEffectId(id);
  if (raw && raw !== canon) classes.push(`${prefix}${raw}`);
  return classes;
}
function applyFrameEffect(node, source) {
  if (!node) return node;
  for (const cls of [...node.classList]) {
    if (cls.startsWith('effect-frame-')) node.classList.remove(cls);
  }
  const fx = effectsOf(source);
  for (const cls of effectClasses('frame', fx.frame)) node.classList.add(cls);
  return node;
}
function applyBgEffect(node, source) {
  if (!node) return node;
  for (const cls of [...node.classList]) {
    if (cls.startsWith('effect-bg-')) node.classList.remove(cls);
  }
  const fx = effectsOf(source);
  for (const cls of effectClasses('bg', fx.bg)) node.classList.add(cls);
  return node;
}
function nameTextNode(text, source) {
  const node = el('span', 'name-text', text);
  const fx = effectsOf(source);
  for (const cls of effectClasses('name', fx.name)) node.classList.add(cls);
  return node;
}
const BADGE_LABELS = {
  blue: 'Blue tick — verified account',
  silver: 'Silver tick — khaas verified account',
  golden: 'Golden tick — sabse khaas verified account',
  owner: 'Owner — OpenTalk ke malik',
};
function badgeInfo(source) {
  if (!source) return { kind: 'none', title: null };
  if (source === true) return { kind: 'blue', title: null };
  if (typeof source === 'string') {
    return { kind: BADGE_LABELS[source] ? source : 'none', title: null };
  }
  let kind = source.badge || source.senderBadge || 'none';
  if (!BADGE_LABELS[kind]) kind = 'none';
  if (kind === 'none' && (source.verified || source.senderVerified)) kind = 'blue';
  const rawTitle = source.title != null ? source.title : source.senderTitle;
  let title = rawTitle ? String(rawTitle).trim().slice(0, 40) : null;
  if (!title && kind === 'owner') title = 'Founder';
  return { kind, title: title || null, username: source.username || source.senderUsername || null };
}
function badgeNode(source, opts = {}) {
  const info = badgeInfo(source);
  if (info.kind === 'none') return null;
  const node = el('span', `verified-badge user-badge badge-${info.kind}`);
  node.title = BADGE_LABELS[info.kind];
  node.setAttribute('aria-label', BADGE_LABELS[info.kind]);
  node.dataset.badge = info.kind;
  for (const cls of effectClasses('badgeAnim', effectsOf(source).badgeAnim)) node.classList.add(cls);
  if (info.kind === 'owner') {
    node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" stroke="rgba(120,72,0,.55)" stroke-width="1" stroke-linejoin="round" d="M3 8.2 7.4 12 12 4.8 16.6 12 21 8.2l-1.7 9.3H4.7Z"/><circle cx="3" cy="6.4" r="1.7" fill="currentColor"/><circle cx="12" cy="3.4" r="1.7" fill="currentColor"/><circle cx="21" cy="6.4" r="1.7" fill="currentColor"/><path d="M5.4 20.4h13.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  } else {
    node.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 1.8 14.5 4l3.2-.5 1 3.1 3 1.3-1.2 3 1.2 3-3 1.3-1 3.1-3.2-.5L12 20.2 9.5 17.8l-3.2.5-1-3.1-3-1.3 1.2-3-1.2-3 3-1.3 1-3.1 3.2.5Z"/><path d="m8.6 12.4 2.3 2.3 4.5-4.8" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  if (opts.tapNote) {
    node.classList.add('badge-tappable');
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    const open = (e) => { e.stopPropagation(); e.preventDefault(); openBadgeMeaning(info); };
    node.addEventListener('click', open);
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
  }
  return node;
}
function verifiedBadge() { return badgeNode('blue'); }
function titlePill(source, opts = {}) {
  const info = badgeInfo(source);
  if (!info.title) return null;
  const pill = el('span', `title-pill title-${info.kind}`, info.title);
  pill.title = info.title;
  if (opts.tapNote) {
    pill.classList.add('badge-tappable');
    pill.setAttribute('role', 'button');
    pill.tabIndex = 0;
    const open = (e) => { e.stopPropagation(); e.preventDefault(); openBadgeMeaning(info); };
    pill.addEventListener('click', open);
    pill.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
  }
  return pill;
}
function appendBadgeTitle(node, source, opts = {}) {
  const badge = badgeNode(source, opts);
  if (badge) node.appendChild(badge);
  if (!opts.hideTitle) {
    const pill = titlePill(source, opts);
    if (pill) node.appendChild(pill);
  }
  return node;
}
function openBadgeMeaning(info) {
  const meanings = {
    blue: 'Blue tick ka matlab hai ye account verified hai — ye asli pehchan wala account hai.',
    silver: 'Silver tick khaas verified account ko milta hai — blue tick se upar ki pehchan.',
    golden: 'Golden tick sabse khaas verified account ko milta hai.',
    owner: 'Taaj (crown) ka matlab hai ye OpenTalk ke owner / malik ka account hai.',
    none: 'Is account par koi badge nahi hai.',
  };
  if (typeof openGenericSheet === 'function') {
    openGenericSheet('Badge ka matlab', (body) => {
      const row = el('p', 'badge-meaning-row');
      const b = badgeNode(info.kind);
      if (b) row.appendChild(b);
      row.appendChild(el('strong', '', BADGE_LABELS[info.kind] || 'Badge'));
      body.appendChild(row);
      body.appendChild(el('p', 'muted', meanings[info.kind] || meanings.none));
      if (info.title) {
        body.appendChild(el('p', 'muted', `Naam ke paas wali pill "${info.title}" is account ka khaas title hai, jo admin ne diya hai.`));
      }
      body.appendChild(el('p', 'muted small', 'Badge aur title sirf admin de sakta hai. Koi badge khareeda ya khud lagaya nahi ja sakta.'));
    });
  } else {
    alert(meanings[info.kind] || meanings.none);
  }
}
function nameNode(text, source, className = 'chat-name', opts = {}) {
  const node = el('span', `${className} name-with-badge`);
  node.appendChild(nameTextNode(text, source));
  appendBadgeTitle(node, source, opts);
  return node;
}
function setNameWithBadge(node, text, source, opts = {}) {
  node.textContent = '';
  node.classList.add('name-with-badge');
  node.appendChild(nameTextNode(text, source));
  appendBadgeTitle(node, source, opts);
}
function showView(id) {
  if (id !== 'view-main') document.body.classList.remove('reels-active');
  for (const v of ['view-login', 'view-profile', 'view-main']) {
    $(v).hidden = v !== id;
  }
}

// ---------------------------------------------------------------- Google login
// "Continue with Google": browser Google ke official login page par jata
// hai, password wahi rehta hai. Setup baaki ho to saaf message, nakli
// login bilkul nahi.
const GOOGLE_SETUP_MSG = 'Google login setup baaki hai. Abhi email code se login karo.';
async function startGoogleLogin(errorEl) {
  if (state.googleLoginConfigured === null) {
    try {
      const data = await api('/api/site-status');
      state.googleLoginConfigured = !!data.googleLoginConfigured;
    } catch { state.googleLoginConfigured = false; }
  }
  if (!state.googleLoginConfigured) {
    if (errorEl) errorEl.textContent = GOOGLE_SETUP_MSG;
    return;
  }
  if (state.guestReturn) {
    try {
      sessionStorage.setItem('ot-guest-return', JSON.stringify(state.guestReturn));
    } catch { /* private mode me wapas wahi video nahi milega, login chalega */ }
  }
  window.location.href = '/auth/google';
}
function googleButton(errorEl) {
  const btn = el('button', 'btn google-btn block');
  btn.type = 'button';
  const g = el('span', 'google-g-letter', 'G');
  g.setAttribute('aria-hidden', 'true');
  btn.append(g, document.createTextNode('Continue with Google'));
  btn.addEventListener('click', () => startGoogleLogin(errorEl));
  return btn;
}
const GOOGLE_ERROR_MESSAGES = {
  setup: GOOGLE_SETUP_MSG,
  cancelled: 'Google login beech me ruk gaya. Dobara try karo ya email code se login karo.',
  state: 'Google login ka link purana ho gaya. Dobara Continue with Google dabao.',
  unverified: 'Tumhare Google email ki pushti (verify) nahi hui. Email code se login karo.',
  maintenance: 'App abhi maintenance me hai. Thodi der baad dobara login karo.',
  registration_closed: 'Abhi naye account band hain. Baad me try karo.',
  suspended: 'Tumhara account admin ne band (suspend) kar diya hai.',
  failed: 'Google login nahi ho paya. Dobara try karo ya email code se login karo.',
};

// ---------------------------------------------------------------- guest mode
// Bina login sirf public YouTube Shorts / Instagram reel. Like/comment/
// share/save/chat/post dabane par email OTP sign-up sheet khulti hai,
// login ke baad wahi video par wapas aate hain.
function currentGuestContext(action) {
  const mode = state.reelsMode === 'instagram' ? 'instagram' : 'youtube';
  if (mode === 'youtube' && state.ytView === 'watch' && state.ytWatchVideo) {
    return { action: action || 'login', mode, view: 'watch',
      videoId: state.ytWatchVideo.videoId };
  }
  const feed = $(mode === 'instagram' ? 'ig-feed' : 'yt-shorts-feed');
  const items = feed ? [...feed.querySelectorAll('.reel-item')] : [];
  const item = items.find((x) => x.dataset.playing === '1')
    || items.find((x) => {
      const r = x.getBoundingClientRect();
      return r.bottom > 80 && r.top < window.innerHeight - 80;
    }) || items[0];
  return {
    action: action || 'login',
    mode,
    shortId: item ? item.dataset.shortId : null,
    videoId: item ? item.dataset.videoId : null,
    embedId: item ? item.dataset.embedId : null,
    shortcode: item ? item.dataset.shortcode : null,
  };
}
function showReelsPane(load = true) {
  document.body.classList.add('reels-active');
  document.querySelectorAll('.tab').forEach((t) =>
    t.classList.toggle('active', t.dataset.tab === 'reels'));
  for (const pane of ['chats', 'updates', 'reels', 'communities', 'calls', 'you']) {
    $(`pane-${pane}`).hidden = pane !== 'reels';
  }
  $('pane-calls').classList.remove('calls-overlay');
  $('btn-new-chat').hidden = true;
  if (load) loadReels(true);
}
function enterGuest() {
  state.guest = true;
  state.me = null;
  document.body.classList.add('guest-mode');
  $('btn-guest-login').hidden = false;
  hideSplash();
  showView('view-main');
  showReelsPane(true);
}
function exitGuestUi() {
  state.guest = false;
  document.body.classList.remove('guest-mode');
  $('btn-guest-login').hidden = true;
}
async function restoreGuestReturn() {
  const ret = state.guestReturn;
  if (!ret) return false;
  state.guestReturn = null;
  showReelsPane(false);
  setReelsMode(ret.mode, false);
  if (ret.mode === 'youtube' && ret.view === 'watch' && ret.videoId) {
    await openYtWatch({ videoId: ret.videoId });
    return true;
  }
  const feed = $(ret.mode === 'instagram' ? 'ig-feed' : 'yt-shorts-feed');
  let item = null;
  const findItem = () => [...feed.querySelectorAll('.reel-item')].find((x) =>
    (ret.videoId && x.dataset.videoId === String(ret.videoId))
    || (ret.shortId && x.dataset.shortId === String(ret.shortId))
    || (ret.shortcode && x.dataset.shortcode === String(ret.shortcode))
    || (ret.embedId && x.dataset.embedId === String(ret.embedId)));
  item = findItem();
  if (!item) {
    await loadReels(true);
    item = findItem();
  }
  if (item) {
    item.scrollIntoView({ block: 'start' });
    // IntersectionObserver playing item ko khud chalu karega; pakka karne
    // ke liye thodi der baad ek baar phir wahi jagah rakho.
    setTimeout(() => item.scrollIntoView({ block: 'start' }), 350);
  }
  return true;
}
function openGuestSignup(action, context) {
  state.guestReturn = context || currentGuestContext(action);
  const labels = {
    like: 'Like karne ke liye login karo',
    comment: 'Comment karne ke liye login karo',
    share: 'Share karne ke liye login karo',
    save: 'Save karne ke liye login karo',
    chat: 'Chat karne ke liye login karo',
    post: 'Post karne ke liye login karo',
    login: 'OpenTalk me login karo',
  };
  openGenericSheet(labels[action] || labels.login, (body, close) => {
    const googleError = el('p', 'error');
    googleError.setAttribute('role', 'alert');
    body.appendChild(googleButton(googleError));
    body.appendChild(googleError);
    body.appendChild(el('p', 'muted small',
      'Apne Gmail account se login karo — password Google par hi rahega. '
      + 'Ya neeche email par 6-digit code mangao. SIM ya number ki zaroorat nahi. '
      + 'Login ke baad tum wahi video par wapas aa jaoge.'));
    const emailLabel = el('label', '', 'Tumhara email');
    const email = el('input', 'guest-signup-input');
    email.type = 'email'; email.autocomplete = 'email';
    email.placeholder = 'naam@example.com';
    const sendBtn = el('button', 'btn primary block', 'Code bhejo');
    sendBtn.type = 'button';
    const codeWrap = el('div', 'guest-signup-code');
    codeWrap.hidden = true;
    const sentMsg = el('p', 'muted small');
    const codeLabel = el('label', '', '6-digit code');
    const code = el('input', 'guest-signup-input');
    code.type = 'text'; code.inputMode = 'numeric';
    code.autocomplete = 'one-time-code'; code.maxLength = 6;
    code.placeholder = '123456';
    const verifyBtn = el('button', 'btn primary block', 'Login karo');
    verifyBtn.type = 'button';
    const error = el('p', 'error');
    error.setAttribute('role', 'alert');
    codeWrap.append(sentMsg, codeLabel, code, verifyBtn);
    body.append(emailLabel, email, sendBtn, codeWrap, error);
    sendBtn.addEventListener('click', async () => {
      error.textContent = '';
      const value = email.value.trim();
      if (!value) { error.textContent = 'Pehle email daalo.'; return; }
      sendBtn.disabled = true;
      try {
        const data = await api('/api/auth/request-otp',
          { method: 'POST', body: { email: value } });
        state.email = value;
        sentMsg.textContent = data.message;
        codeWrap.hidden = false;
        code.focus();
      } catch (e) { error.textContent = e.message; }
      finally { sendBtn.disabled = false; }
    });
    verifyBtn.addEventListener('click', async () => {
      if (verifyBtn.disabled) return;
      error.textContent = '';
      verifyBtn.disabled = true;
      try {
        const data = await api('/api/auth/verify-otp', {
          method: 'POST',
          body: { email: state.email || email.value.trim(), code: code.value.trim() },
        });
        state.me = data.user;
        close();
        afterLogin();
      } catch (e) { error.textContent = e.message; }
      finally { verifyBtn.disabled = false; }
    });
    email.focus();
  });
}
function requireLoginFor(action, context) {
  if (!state.guest && state.me) return false;
  openGuestSignup(action, context);
  return true;
}
document.addEventListener('DOMContentLoaded', () => {
  const guestBtn = $('btn-guest-shorts');
  if (guestBtn) guestBtn.addEventListener('click', enterGuest);
  const loginBtn = $('btn-guest-login');
  if (loginBtn) loginBtn.addEventListener('click', () => openGuestSignup('login'));
  // Document capture: purane button handler se pehle guest rok lage.
  document.addEventListener('click', (e) => {
    if (!state.guest) return;
    const hit = e.target.closest(
      '#btn-header-create, #btn-notifications, #btn-header-dm, #btn-calls-history, #btn-new-chat');
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    openGuestSignup(hit.id === 'btn-header-create' ? 'post' : 'chat');
  }, true);
});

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
$('btn-google-login').addEventListener('click', () => startGoogleLogin($('login-error')));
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
    maybeShowOnboarding();
  } catch (e) {
    $('profile-error').textContent = e.message;
  } finally {
    $('btn-save-profile').disabled = false;
  }
});

function afterLogin() {
  if (!state.guestReturn) {
    try {
      const saved = sessionStorage.getItem('ot-guest-return');
      if (saved) state.guestReturn = JSON.parse(saved);
      sessionStorage.removeItem('ot-guest-return');
    } catch { /* ignore */ }
  }
  exitGuestUi();
  hideSplash();
  if (!state.me.profileComplete) {
    if (state.me.name && !$('profile-name').value) {
      $('profile-name').value = state.me.name;
    }
    showView('view-profile');
  } else {
    enterApp();
  }
}

// ---------------------------------------------------------------- app
async function enterApp() {
  exitGuestUi();
  hideSplash();
  showView('view-main');
  const guestBack = state.guestReturn ? restoreGuestReturn() : null;
  renderYou();
  connectSocket();
  loadAnnouncements();
  loadStatuses();
  loadFeed(true);
  loadNotifications();
  loadMySocial();
  loadNotes();
  loadCloseFriends();
  await loadChats();
  if (guestBack) await guestBack;
  else await openPendingQrUser();
}
function renderYou() {
  const me = state.me;
  fillAvatar($('you-avatar'), me.name, me.username, me.avatar, false, me);
  if (me.avatar) fillAvatar($('tab-avatar'), me.name, me.username, me.avatar, false, me);
  else { $('tab-avatar').textContent = ''; $('tab-avatar').appendChild(iconNode('user')); }
  $('btn-remove-photo').hidden = !me.avatar;
  if (me.username) {
    $('you-qr').src = `/api/users/${encodeURIComponent(me.username)}/qr.png`;
    $('you-qr-username').textContent = `@${me.username}`;
    $('you-qr-link').textContent = profileLink(me.username);
  }
  setNameWithBadge($('you-name'), me.name || '', me, { tapNote: true });
  $('admin-link-card').hidden = !me.isAdmin;
  $('you-username').textContent = me.username ? `@${me.username}` : '';
  $('you-about').textContent = me.about || '';
  $('you-edit-name').value = me.name || '';
  $('you-edit-about').value = me.about || '';
  const youHead = document.querySelector('.you-head');
  if (youHead) {
    applyBgEffect(youHead, me);
    youHead.classList.toggle('effect-owner', me.badge === 'owner');
  }
  renderMyEffects();
  $('set-last-seen').checked = !!me.showLastSeen;
  $('set-read-receipts').checked = !!me.readReceipts;
  syncNotificationToggle();
}

async function loadChats() {
  if (!state.chats.length && !$('chat-list').childNodes.length) {
    $('chat-list').appendChild(skeletonRows(5));
  }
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
  row.appendChild(avatarNode(name, username, chat.other && chat.other.online, chat.other && chat.other.avatar, chat.type === 'dm' ? chat.other : null));
  const main = el('div', 'chat-row-main');
  const top = el('div', 'chat-row-top');
  top.appendChild(nameNode(chat.title, chat.type === 'dm' ? chat.other : null));
  if (chat.lastMessage) top.appendChild(el('span', 'chat-time', fmtTime(chat.lastMessage.createdAt)));
  main.appendChild(top);
  const sub = el('div', 'chat-sub');
  const who = chat.type === 'group'
    ? `${chat.memberCount} log`
    : (username ? `@${username}` : '');
  const last = chat.lastMessage ? (chat.lastMessage.body || (chat.lastMessage.mediaUrl ? 'Photo / voice note' : 'Message')) : 'Chat shuru karo';
  sub.textContent = who ? `${who} · ${last}` : last;
  main.appendChild(sub);
  row.appendChild(main);
  const flags = el('span', 'chat-flags');
  if (chat.pinned) { const i = iconNode('pin', 'chat-flag-icon'); i.title = 'Pinned'; flags.appendChild(i); }
  if (chat.muted) { const i = iconNode('bell-off', 'chat-flag-icon'); i.title = 'Muted'; flags.appendChild(i); }
  if (flags.childNodes.length) row.appendChild(flags);
  if (chat.unread > 0) row.appendChild(el('span', 'unread-badge', String(chat.unread)));
  row.addEventListener('click', () => openChat(chat.id));
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); openChatPrefsMenu(chat); });
  addLongPress(row, () => openChatPrefsMenu(chat));
  return row;
}
function renderChatList() {
  const list = $('chat-list');
  list.textContent = '';
  const active = state.chats.filter((c) => !c.archived)
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  const archived = state.chats.filter((c) => c.archived);
  for (const chat of active) list.appendChild(chatRow(chat));
  if (archived.length) {
    const toggle = el('button', 'archived-toggle');
    toggle.type = 'button';
    toggle.appendChild(iconNode('archive'));
    toggle.appendChild(el('span', '', `Archived (${archived.length})`));
    toggle.appendChild(el('span', 'archived-arrow', state.showArchived ? 'Band karo' : 'Dikhao'));
    toggle.addEventListener('click', () => { state.showArchived = !state.showArchived; renderChatList(); });
    list.appendChild(toggle);
    if (state.showArchived) for (const chat of archived) list.appendChild(chatRow(chat));
  }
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
    const name = tab.dataset.tab;
    if (state.guest && name !== 'reels') {
      openGuestSignup(name === 'chats' ? 'chat' : 'login');
      return;
    }
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
    document.body.classList.toggle('reels-active', name === 'reels');
    for (const pane of ['chats', 'updates', 'reels', 'communities', 'calls', 'you']) {
      $(`pane-${pane}`).hidden = pane !== name;
    }
    $('pane-calls').classList.remove('calls-overlay');
    if (name !== 'reels') pauseAllReels();
    $('btn-new-chat').hidden = name !== 'chats';
    if (name === 'updates') { loadStatuses(); loadFeed(true); }
    if (name === 'chats') loadNotes();
    if (name === 'you') { loadMySocial(); loadCloseFriends(); }
    if (name === 'communities') { renderGroupList(); loadChannels(); loadLifeVerse(); }
    if (name === 'reels') loadReels(true);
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
  state.guestReturn = null;
  exitGuestUi();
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
  row.appendChild(avatarNode(u.name, u.username, u.online, u.avatar, u));
  const main = el('div', 'chat-row-main');
  main.appendChild(nameNode(u.name || `@${u.username}`, u));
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
    setNameWithBadge($('chat-title'), data.chat.title, data.chat.type === 'dm' ? data.chat.other : null);
    updateChatSubtitle(data.chat);
    fillAvatar(
      $('chat-avatar'),
      data.chat.other ? data.chat.other.name : data.chat.title,
      data.chat.other ? data.chat.other.username : null,
      data.chat.other ? data.chat.other.avatar : null,
      false,
      data.chat.type === 'dm' ? data.chat.other : null
    );
    renderGroupMembers(data.chat, data.members || []);
    const canCall = data.chat.type === 'dm' && !!data.chat.other;
    $('btn-voice-call').hidden = !canCall;
    $('btn-video-call').hidden = !canCall;
    clearComposerContext();
    clearChatPhoto();
    closeChatSearch();
    updateChatMenuLabels();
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
    item.appendChild(avatarNode(member.name, member.username, member.online, member.avatar, member));
    item.appendChild(nameNode(member.id === state.me.id ? 'Tum' : (member.name || `@${member.username}`), member, 'group-member-name'));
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
function fmtFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
function fileExtLabel(m) {
  const name = m.fileName || '';
  const ext = (name.split('.').pop() || '').toUpperCase();
  return ext && ext.length <= 5 ? ext : 'FILE';
}
function confirmDangerousDownload(m) {
  if (!m.dangerousFile) return true;
  return window.confirm(
    'Chetaavni: ye app/program wali file hai (' + (m.fileName || 'file') + ').\n'
    + 'Sirf bharosemand dost ki bheji file hi download karke kholo. '
    + 'Anjaan file se phone kharab ho sakta hai.\n\nDownload karu?');
}
function fileBubbleNode(m) {
  const wrap = el('div', 'msg-file');
  const icon = el('span', 'msg-file-icon');
  icon.appendChild(iconNode('file'));
  icon.appendChild(el('span', 'msg-file-ext', fileExtLabel(m)));
  const main = el('span', 'msg-file-main');
  main.appendChild(el('span', 'msg-file-name', m.fileName || 'File'));
  main.appendChild(el('span', 'msg-file-sub',
    `${fmtFileSize(m.fileSize)}${m.dangerousFile ? ' · App/program file — dhyaan se kholo' : ''}`));
  const dl = el('button', 'msg-file-download');
  dl.type = 'button';
  dl.appendChild(iconNode('download'));
  dl.setAttribute('aria-label', 'File download karo');
  dl.title = 'Download karo';
  dl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!confirmDangerousDownload(m)) return;
    downloadMedia(m.downloadUrl || m.mediaUrl, (m.fileName || 'file').replace(/\.[^.]+$/, ''));
  });
  wrap.append(icon, main, dl);
  if (m.dangerousFile) wrap.classList.add('dangerous');
  return wrap;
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
  const node = el('div', `msg ${mine ? 'me' : 'them'}${m.deletedEveryone ? ' deleted' : ''}`);
  node.dataset.messageId = m.id;
  if (!mine && state.currentChat && state.currentChat.type === 'group') {
    const senderRow = el('div', 'sender-row');
    senderRow.appendChild(avatarNode(m.senderName, m.senderUsername, false, m.senderAvatar, m));
    senderRow.appendChild(nameNode(m.senderName ? `${m.senderName} · @${m.senderUsername}` : 'Deleted user', m, 'sender'));
    node.appendChild(senderRow);
  }
  if (m.forwarded && !m.deletedEveryone) {
    const fwd = el('div', 'msg-forwarded');
    fwd.appendChild(iconNode('forward'));
    fwd.appendChild(el('span', '', 'Forward kiya gaya'));
    node.appendChild(fwd);
  }
  if (m.replyTo && !m.deletedEveryone) {
    const quote = el('div', 'msg-quote');
    quote.appendChild(el('strong', '', m.replyTo.senderName || 'Message'));
    quote.appendChild(el('span', '', m.replyTo.body || (m.replyTo.type === 'image' ? 'Photo' : m.replyTo.type === 'audio' ? 'Voice note' : 'Message')));
    node.appendChild(quote);
  }
  if (m.deletedEveryone) {
    node.appendChild(el('div', 'msg-deleted-text', 'Ye message hata diya gaya'));
  } else {
    const mime = m.mediaMime || '';
    if (m.mediaUrl && m.type === 'file') {
      node.appendChild(fileBubbleNode(m));
    } else if (m.mediaUrl && (m.type === 'image' || mime.startsWith('image/'))) {
      const img = document.createElement('img');
      img.src = m.mediaUrl; img.alt = m.body || 'Chat photo'; img.loading = 'lazy';
      img.className = 'msg-photo';
      img.addEventListener('click', () => window.open(m.mediaUrl, '_blank', 'noopener'));
      node.appendChild(img);
    } else if (m.mediaUrl && (m.type === 'audio' || m.type === 'voice' || mime.startsWith('audio/'))) {
      node.appendChild(voicePlayerNode(m));
    } else if (m.mediaUrl && (m.type === 'video' || mime.startsWith('video/'))) {
      const video = document.createElement('video');
      video.src = m.mediaUrl; video.controls = true; video.playsInline = true;
      video.className = 'msg-photo';
      node.appendChild(video);
    }
    if (m.mediaUrl && m.fileName && m.type !== 'file') node.appendChild(fileBubbleNode(m));
    if (m.body) node.appendChild(el('div', 'msg-body', m.body));
  }
  if (m.reactions && m.reactions.length && !m.deletedEveryone) {
    const row = el('div', 'msg-reactions');
    for (const r of m.reactions) {
      const chip = el('button', `reaction-chip${r.mine ? ' mine' : ''}`, `${r.emoji}${r.count > 1 ? ` ${r.count}` : ''}`);
      chip.type = 'button';
      chip.title = 'Reaction badlo ya hatao';
      chip.addEventListener('click', (e) => { e.stopPropagation(); sendReaction(m, r.emoji); });
      row.appendChild(chip);
    }
    node.appendChild(row);
  }
  const meta = el('div', 'meta');
  if (m.editedAt && !m.deletedEveryone) meta.appendChild(document.createTextNode('edited · '));
  meta.appendChild(document.createTextNode(fmtTime(m.createdAt) + ' '));
  if (mine && !m.deletedEveryone) {
    const tick = el('span', `tick${m.status === 'read' ? ' read' : ''}`);
    tick.appendChild(tickNode(m.status));
    meta.appendChild(tick);
  }
  node.appendChild(meta);
  if (!m.deletedEveryone) attachMessageGestures(node, m);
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
  if (!state.currentChat) return;
  const chatId = state.currentChat.id;
  // Edit mode
  if (state.editingMessage) {
    if (!body) return;
    const target = state.editingMessage;
    try {
      const data = await api(`/api/messages/${target.id}`, { method: 'PATCH', body: { body } });
      applyMessageUpdate(data.message || { ...target, body, editedAt: Date.now() });
      input.value = '';
      clearComposerContext();
    } catch (err) { alert(err.message); }
    return;
  }
  // File pending: caption ke saath file bhejo (progress ke saath)
  if (state.pendingChatFile) {
    const pending = state.pendingChatFile;
    try {
      const data = await uploadChatFile(chatId, pending, body);
      input.value = '';
      clearChatFile();
      clearComposerContext();
      if (data.message) upsertMessage(data.message);
      if (data.warning) alert(data.warning);
      loadChats();
    } catch (err) { alert(err.message); }
    return;
  }
  // Photo pending: caption ke saath media bhejo
  if (state.pendingChatPhoto) {
    const media = state.pendingChatPhoto;
    try {
      const data = await api(`/api/chats/${chatId}/media`, {
        method: 'POST',
        body: { media, caption: body, replyToId: state.replyTo ? state.replyTo.id : undefined },
      });
      input.value = '';
      clearChatPhoto();
      clearComposerContext();
      if (data.message) upsertMessage(data.message);
      loadChats();
    } catch (err) { alert(err.message); }
    return;
  }
  if (!body) return;
  input.value = '';
  stopTyping();
  const replyTo = state.replyTo;
  clearComposerContext();
  if (replyTo) {
    try {
      const data = await api(`/api/chats/${chatId}/messages`, {
        method: 'POST', body: { body, replyToId: replyTo.id },
      });
      if (data.message) upsertMessage(data.message);
      loadChats();
    } catch (err) { alert(err.message); input.value = body; }
    return;
  }
  if (state.socket && state.socket.connected) {
    state.socket.emit('message:send', { chatId, body }, (ack) => {
      if (ack && !ack.ok) alert(ack.error || 'Message nahi gaya.');
    });
  } else {
    try {
      const data = await api(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body } });
      if (data.message) upsertMessage(data.message);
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
  fillAvatar($('my-status-avatar'), state.me.name, state.me.username, state.me.avatar, false, state.me);
  const wrap = $('my-status-avatar-wrap');
  wrap.classList.toggle('status-ring', mine.length > 0);
  wrap.classList.toggle('close-ring', mine.some((x) => x.audience === 'close'));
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
    const isClose = items.some((x) => x.audience === 'close' || x.closeFriends);
    const wrap = el('span', `status-avatar-wrap status-ring${allSeen ? ' seen' : ''}${isClose ? ' close-ring' : ''}`);
    wrap.appendChild(avatarNode(latest.name, latest.username, false, latest.avatar, latest));
    item.appendChild(wrap);
    item.appendChild(nameNode(latest.name || `@${latest.username}`, latest, 'ring-label', { hideTitle: true }));
    item.appendChild(el('span', 'ring-sub', isClose ? 'Close friends' : fmtTime(latest.createdAt)));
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
  renderStatusDrafts();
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
    const opts = readStatusOptions('text');
    if (opts.error) { $('status-sheet-error').textContent = opts.error; return; }
    await api('/api/status', { method: 'POST', body: { body, audience: opts.audience, sticker: opts.sticker } });
    $('status-input').value = '';
    resetStatusOptions('text');
    closeStatusSheet();
    showToast('Status lag gaya.');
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
  $('status-caption').dispatchEvent(new Event('input', { bubbles: true }));
  $('status-compose-note').textContent = '';
  $('status-ratio-row').hidden = true;
  $('status-media-preview-img').style.aspectRatio = '';
  state.statusRatio = 'original';
  syncRatioButtons('status-ratio', 'original');
  state.currentStatusDraftId = null;
}
async function prepareStatusMedia(file, kind) {
  closeStatusSheet();
  $('status-compose-note').textContent = kind === 'video' ? 'Video check ho raha hai…' : 'Photo taiyaar ho rahi hai…';
  $('status-media-compose').hidden = false;
  try {
    if (kind === 'image') {
      const media = await fileToStatusImageDataUrl(file);
      state.pendingStatusMedia = { kind, media, originalMedia: media, previewUrl: null, durationSeconds: null };
      state.currentStatusDraftId = null;
      state.statusRatio = 'original';
      syncRatioButtons('status-ratio', 'original');
      $('status-ratio-row').hidden = false;
      $('status-media-preview-img').style.aspectRatio = '';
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
      state.currentStatusDraftId = null;
      $('status-ratio-row').hidden = true;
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
$('btn-cancel-status-media').addEventListener('click', () => {
  const draft = saveStatusDraft(false);
  if (draft) showToast('Status draft save ho gaya — Status lagao wale sheet me milega.');
  clearPendingStatusMedia();
});
$('btn-post-status-media').addEventListener('click', () => {
  const pending = state.pendingStatusMedia;
  if (!pending) return;
  const opts = readStatusOptions('media');
  if (opts.error) { $('status-compose-note').textContent = opts.error; return; }
  const body = {
    media: pending.media,
    caption: $('status-caption').value.trim(),
    durationSeconds: pending.durationSeconds,
    audience: opts.audience,
    sticker: opts.sticker,
  };
  const draftId = state.currentStatusDraftId;
  resetStatusOptions('media');
  clearPendingStatusMedia();
  startUploadJob({
    label: 'Status upload ho raha hai…',
    failLabel: 'Status upload fail ho gaya',
    path: '/api/status/media',
    body,
    draftId,
    successMsg: 'Status lag gaya.',
    onSuccess: () => loadStatuses(),
  });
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

  fillAvatar($('status-viewer-avatar'), item.name, item.username, item.avatar, false, item);
  setNameWithBadge($('status-viewer-name'), item.mine ? 'Mera status' : (item.name || `@${item.username}`), item);
  $('status-viewer-time').textContent = `${fmtTime(item.createdAt)}${item.username ? ` · @${item.username}` : ''}${item.audience === 'close' ? ' · Close friends' : ''}`;
  $('btn-delete-status').hidden = !item.mine;
  $('btn-status-download').hidden = !item.mediaUrl;
  $('btn-status-highlight').hidden = !item.mine;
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
    textNode.className = `status-viewer-text${item.cardStyle ? ` card-${item.cardStyle}` : ''}`;
    video.removeAttribute('src');
  } else if (item.type === 'image') {
    img.src = item.mediaUrl;
    video.removeAttribute('src');
  } else if (item.type === 'video') {
    video.src = item.mediaUrl;
    video.currentTime = 0;
    video.play().catch(() => {});
  }
  renderStatusSticker(item);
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
    startStatusProgress(item.sticker ? 15000 : 5000);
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
  socket.on('message:update', ({ message }) => { if (message) applyMessageUpdate(message); });
  socket.on('message:reaction', ({ message, messageId, reactions }) => {
    if (message) applyMessageUpdate(message);
    else if (messageId) {
      const m = state.messages.find((x) => x.id === messageId);
      if (m) { m.reactions = reactions || []; replaceMessageNode(m); }
    }
  });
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
  fillAvatar($('call-avatar'), call.other.name, call.other.username, call.other.avatar, false, call.other);
  setNameWithBadge($('call-name'), call.other.name || `@${call.other.username}`, call.other);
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
  row.appendChild(avatarNode(other.name, other.username, other.online, other.avatar, other));
  const main = el('div', 'chat-row-main');
  main.appendChild(nameNode(other.name || `@${other.username}`, other));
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
  // OpenTalk ka apna Shorts share link (?shorts=<videoId>): khulne par
  // wahi Short website ke andar chale, YouTube par redirect nahi.
  const shortId = params.get('shorts');
  if (shortId && /^[A-Za-z0-9_-]{5,20}$/.test(shortId)) {
    sessionStorage.setItem('ot-pending-short', shortId);
  }
  const watchId = params.get('watch');
  if (watchId && /^[A-Za-z0-9_-]{11}$/.test(watchId)) {
    sessionStorage.setItem('ot-pending-watch', watchId);
  }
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

$('btn-download-qr').addEventListener('click', () => {
  if (!state.me || !state.me.username) return;
  downloadMedia(`/api/users/${encodeURIComponent(state.me.username)}/qr.png`, `qr-${state.me.username}`);
});
$('btn-share-qr-image').addEventListener('click', async () => {
  if (!state.me || !state.me.username) return;
  const url = profileLink(state.me.username);
  try {
    const resp = await fetch(`/api/users/${encodeURIComponent(state.me.username)}/qr.png`);
    if (!resp.ok) throw new Error('qr fail');
    const blob = await resp.blob();
    const file = new File([blob], `opentalk-${state.me.username}-qr.png`, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'Mera OpenTalk QR',
        text: `Google Lens ya camera se scan karo — mera OpenTalk @${state.me.username}`,
        url,
        files: [file],
      });
    } else {
      downloadMedia(`/api/users/${encodeURIComponent(state.me.username)}/qr.png`, `qr-${state.me.username}`);
      $('you-msg').textContent = 'Is phone par QR photo seedha share nahi hoti, isliye QR download kar diya — wahi photo bhej do.';
    }
  } catch (e) {
    if (!e || e.name !== 'AbortError') $('you-msg').textContent = 'QR photo share nahi ho payi. QR download karke bhej do.';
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
  body.appendChild(skeletonProfile());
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
  setNameWithBadge($('profile-head-name'), `@${profile.username}`, profile, { tapNote: true });
  const head = el('div', 'profile-head');
  const av = avatarNode(profile.name, profile.username, profile.online, profile.avatar, profile);
  av.classList.add('big');
  head.appendChild(av);
  const counts = el('div', 'profile-counts');
  counts.append(
    countItem(profile.postsCount, 'Post'),
    countItem(profile.followers, 'Followers', () => openFollowList(profile.username, 'followers')),
    countItem(profile.following, 'Following', () => openFollowList(profile.username, 'following'))
  );
  head.appendChild(counts);
  const hero = el('div', 'profile-hero');
  applyBgEffect(hero, profile);
  if (profile.badge === 'owner') hero.classList.add('effect-owner');
  hero.appendChild(head);
  body.appendChild(hero);
  const info = el('div', 'profile-info');
  info.appendChild(nameNode(profile.name || `@${profile.username}`, profile, 'profile-name', { tapNote: true }));
  if (profile.isBot) {
    info.appendChild(citizenPill());
    const lvBtn = el('button', 'btn ghost small-btn', '🌍 LifeVerse me dekho');
    lvBtn.type = 'button';
    lvBtn.addEventListener('click', () => {
      $('profile-screen').hidden = true;
      openCitizen(profile.username);
    });
    info.appendChild(lvBtn);
  }
  if (profile.about) info.appendChild(el('p', 'profile-bio', profile.about));
  if (profile.followsMe && !profile.mine) info.appendChild(el('p', 'muted small', 'Ye tumhe follow karta hai'));
  hero.appendChild(info);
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
  } else {
    const edit = el('button', 'btn ghost small-btn edit-profile-btn', 'Edit Profile');
    edit.type = 'button';
    edit.addEventListener('click', () => {
      $('profile-screen').hidden = true;
      document.querySelector('[data-tab="you"]').click();
      $('btn-edit-profile').click();
    });
    actions.appendChild(edit);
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
  qrImg.width = 180; qrImg.height = 180;
  const qrLink = el('p', 'qr-link muted small', profileLink(profile.username));
  const qrDownload = el('button', 'btn ghost small-btn icon-label');
  qrDownload.type = 'button';
  qrDownload.append(iconNode('download'), el('span', '', 'QR download karo'));
  qrDownload.addEventListener('click', () => downloadMedia(
    `/api/users/${encodeURIComponent(profile.username)}/qr.png`, `qr-${profile.username}`));
  qr.append(qrImg, el('p', 'qr-username', `@${profile.username}`), qrLink, qrDownload);
  body.appendChild(qr);
  const hlRow = el('div', 'highlights-row profile-highlights');
  body.appendChild(hlRow);
  renderHighlightsRow(hlRow, profile.highlights, profile);
  if (!profile.highlights) {
    api(`/api/users/${encodeURIComponent(profile.username)}/highlights`)
      .then((d) => renderHighlightsRow(hlRow, d.highlights, profile)).catch(() => {});
  }
  const tabs = el('div', 'feed-chips profile-tabs');
  const postsTab = el('button', 'feed-chip active'); postsTab.type = 'button';
  postsTab.append(iconNode('grid'), el('span', 'profile-tab-label', 'Posts'));
  postsTab.setAttribute('aria-label', 'Posts');
  const reelsTab = el('button', 'feed-chip'); reelsTab.type = 'button';
  reelsTab.append(iconNode('video'), el('span', 'profile-tab-label', 'Reels'));
  reelsTab.setAttribute('aria-label', 'Reels');
  const taggedTab = el('button', 'feed-chip'); taggedTab.type = 'button';
  taggedTab.append(iconNode('user'), el('span', 'profile-tab-label', 'Tagged'));
  taggedTab.setAttribute('aria-label', 'Tagged');
  tabs.append(postsTab, reelsTab, taggedTab);
  body.appendChild(tabs);
  const gridWrap = el('div', '');
  gridWrap.appendChild(postsGrid(posts, 'Abhi koi post nahi hai.'));
  body.appendChild(gridWrap);
  const setProfileTab = (active) => [postsTab, reelsTab, taggedTab].forEach((t) => t.classList.toggle('active', t === active));
  reelsTab.addEventListener('click', async () => {
    setProfileTab(reelsTab);
    gridWrap.textContent = '';
    gridWrap.appendChild(skeletonProfile());
    const reels = await fetchUserReels(profile);
    gridWrap.textContent = '';
    gridWrap.appendChild(reelsGrid(reels));
  });
  postsTab.addEventListener('click', () => {
    setProfileTab(postsTab);
    gridWrap.textContent = ''; gridWrap.appendChild(postsGrid(posts, 'Abhi koi post nahi hai.'));
  });
  taggedTab.addEventListener('click', () => {
    setProfileTab(taggedTab);
    gridWrap.textContent = '';
    gridWrap.appendChild(el('p', 'empty muted', 'Abhi tagged post nahi hai.'));
  });
}
function postsGrid(posts, emptyText, masonry = false) {
  const wrap = el('div', '');
  if (!posts || !posts.length) {
    wrap.appendChild(el('p', 'empty muted', emptyText || 'Abhi koi post nahi hai.'));
    return wrap;
  }
  const grid = el('div', `posts-grid${masonry ? ' explore-grid' : ''}`);
  posts.forEach((post, idx) => {
    const cell = el('button', `grid-cell${masonry && idx % 7 === 0 ? ' grid-tall' : ''}${masonry && idx % 11 === 5 ? ' grid-wide' : ''}`);
    cell.type = 'button';
    const firstItem = post.mediaItems && post.mediaItems[0];
    const firstUrl = firstItem ? firstItem.url : post.mediaUrl;
    const firstType = firstItem ? firstItem.type : post.type;
    if (firstType === 'image' && firstUrl) {
      const img = document.createElement('img');
      img.src = firstUrl; img.alt = post.caption || 'Post photo'; img.loading = 'lazy';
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
    if (post.type === 'reel' || post.isReel) {
      const badge = iconNode('video', 'grid-carousel-badge grid-reel-badge');
      badge.title = 'Reel';
      cell.appendChild(badge);
    }
    if ((post.mediaItems && post.mediaItems.length > 1) || post.isCarousel) {
      const badge = iconNode('layers', 'grid-carousel-badge');
      badge.title = `${post.mediaCount || (post.mediaItems || []).length} photo`;
      cell.appendChild(badge);
    }
    cell.addEventListener('click', () => {
      if (post.type === 'reel' || post.isReel) openReelById(post.id);
      else openPost(post.id);
    });
    grid.appendChild(cell);
  });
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
      main.appendChild(avatarNode(u.name, u.username, u.online, u.avatar, u));
      const text = el('span', 'chat-row-main');
      text.appendChild(nameNode(u.name || `@${u.username}`, u));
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
  authorBtn.appendChild(avatarNode(post.author.name, post.author.username, false, post.author.avatar, post.author));
  const authorText = el('span', 'chat-row-main');
  authorText.appendChild(nameNode(`@${post.author.username}`, post.author));
  if (post.author.name) authorText.appendChild(el('span', 'chat-sub', post.author.name));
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

  if ((post.mediaItems && post.mediaItems.length > 1) || post.isCarousel) {
    card.appendChild(carouselNode(post, card));
  } else if (post.type === 'image' && post.mediaUrl) {
    const mediaWrap = el('div', 'post-media-wrap post-media-square');
    const img = document.createElement('img');
    img.src = post.mediaUrl; img.alt = post.caption || 'Post photo'; img.loading = 'lazy';
    img.className = 'post-media';
    mediaWrap.appendChild(img);
    addDoubleTapLike(mediaWrap, post, card);
    card.appendChild(mediaWrap);
  } else if (post.type === 'video' && post.mediaUrl) {
    const mediaWrap = el('div', 'post-media-wrap post-media-square');
    const video = document.createElement('video');
    video.src = post.mediaUrl; video.controls = true; video.playsInline = true;
    video.preload = 'metadata'; video.className = 'post-media';
    mediaWrap.appendChild(video);
    enhanceVideoMute(video, mediaWrap);
    card.appendChild(mediaWrap);
  } else if (post.caption) {
    const textPost = el('div', `post-text-body${post.cardStyle ? ` card-${post.cardStyle}` : ''}`);
    textPost.appendChild(richTextNode(post.caption));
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
      if (data.savedCollection !== undefined) post.savedCollection = data.savedCollection;
      saveBtn.classList.toggle('saved', data.saved);
    } catch (e) { alert(e.message); }
  });
  actions.append(likeBtn, commentBtn, shareBtn, saveBtn);
  card.appendChild(actions);

  if (post.saved && post.savedCollection) {
    const coll = el('p', 'saved-collection');
    coll.appendChild(iconNode('bookmark'));
    coll.appendChild(el('span', '', `Saved collection: ${post.savedCollection}`));
    coll.dataset.role = 'saved-collection';
    card.appendChild(coll);
  }
  const likes = el('p', 'post-likes', post.likeCount ? `${fmtCount(post.likeCount)} like` : 'Pehla like tum karo');
  likes.dataset.role = 'likes';
  card.appendChild(likes);
  // AI Citizen engagement insaan ke like/comment se hamesha alag dikhta hai.
  const aiTotal = (post.aiReactionCount || 0) + (post.aiCommentCount || 0) + (post.aiShareCount || 0);
  if (aiTotal > 0) {
    const aiLine = el('button', 'post-ai-reactions',
      `🤖 ${fmtCount(post.aiReactionCount || 0)} AI reactions`
      + (post.aiCommentCount ? ` · ${fmtCount(post.aiCommentCount)} AI comment` : '')
      + (post.aiShareCount ? ` · ${fmtCount(post.aiShareCount)} AI share` : ''));
    aiLine.type = 'button';
    aiLine.title = 'Ye LifeVerse AI Citizens ki pratikriya hai — insaan ke like/comment se alag gini jati hai.';
    aiLine.addEventListener('click', () => openComments(post));
    card.appendChild(aiLine);
  }
  if (post.caption && post.type !== 'text') {
    const cap = el('p', 'post-caption');
    cap.appendChild(el('strong', '', `@${post.author.username} `));
    cap.appendChild(richTextNode(post.caption));
    card.appendChild(cap);
  }
  if (post.commentCount > 0 || post.aiCommentCount > 0) {
    const view = el('button', 'post-view-comments',
      post.commentCount > 0
        ? `Saare ${fmtCount(post.commentCount)} comment dekho`
        : `🤖 ${fmtCount(post.aiCommentCount)} AI comment dekho`);
    view.type = 'button';
    view.dataset.role = 'comment-count';
    view.addEventListener('click', () => openComments(post));
    card.appendChild(view);
  }
  const addComment = el('button', 'post-add-comment', 'Comment karo…');
  addComment.type = 'button';
  addComment.addEventListener('click', () => openComments(post, true));
  card.appendChild(addComment);
  card.appendChild(el('p', 'post-time', fmtRelative(post.createdAt)));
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
  node.addEventListener('click', (e) => {
    const t = Date.now();
    if (t - lastTap < 350) {
      const img = node.querySelector('img.post-media');
      if (img) {
        const rect = img.getBoundingClientRect();
        if (e && e.clientX) {
          img.style.transformOrigin = `${((e.clientX - rect.left) / Math.max(1, rect.width)) * 100}% ${((e.clientY - rect.top) / Math.max(1, rect.height)) * 100}%`;
        }
        img.classList.toggle('zoomed');
      }
      const heart = iconNode('heart', 'double-tap-heart');
      node.appendChild(heart);
      setTimeout(() => heart.remove(), 700);
      if (!post.liked) toggleLike(post, card);
      lastTap = 0;
    } else lastTap = t;
  });
}
function postMenu(post, card) {
  openGenericSheet('Post', (body, close) => {
    const items = postMediaItems(post);
    items.forEach((item, i) => {
      const label = items.length > 1
        ? `${item.type === 'video' ? 'Video' : 'Photo'} ${i + 1} download karo`
        : 'Media download karo';
      body.appendChild(sheetActionBtn(label, 'download', () => {
        close();
        downloadMedia(item.url, `post-${post.id}${items.length > 1 ? `-${i + 1}` : ''}`);
      }));
    });
    body.appendChild(sheetActionBtn('Share karo', 'share', () => { close(); sharePost(post); }));
    body.appendChild(sheetActionBtn('Link copy karo', 'copy', async () => {
      close();
      try { await navigator.clipboard.writeText(`${location.origin}/?p=${post.id}`); showToast('Link copy ho gaya.'); }
      catch { prompt('Ye link copy kar lo:', `${location.origin}/?p=${post.id}`); }
    }));
    if (post.mine) {
      body.appendChild(sheetActionBtn('Post hatao', 'trash', async () => {
        close();
        if (!confirm('Ye post hamesha ke liye hat jayegi. Pakka?')) return;
        try {
          const data = await api(`/api/posts/${post.id}`, { method: 'DELETE' });
          showToast(data.message || 'Post hat gayi.');
          card.remove();
          state.feedPosts = state.feedPosts.filter((x) => x.id !== post.id);
          loadMySocial();
        } catch (e) { alert(e.message); }
      }, true));
    } else {
      body.appendChild(sheetActionBtn('Report karo', 'flag', async () => {
        close();
        const reason = prompt('Report ki wajah likho:');
        if (!reason) return;
        try {
          const data = await api(`/api/posts/${post.id}/report`, { method: 'POST', body: { reason } });
          showToast(data.message || 'Report bhej di.');
        } catch (e) { alert(e.message); }
      }, true));
      body.appendChild(sheetActionBtn('Author ko block karo', 'block', async () => {
        close();
        if (!confirm(`@${post.author.username} ko block kar dein?`)) return;
        try {
          const data = await api(`/api/users/${post.author.username}/block`, { method: 'POST' });
          showToast(data.message || 'Block ho gaya.');
          loadFeed(true); loadStatuses();
        } catch (e) { alert(e.message); }
      }, true));
    }
  });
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
function sharePost(post) {
  const items = postMediaItems(post);
  openShareSheet({
    title: 'Post share karo',
    text: `@${post.author.username} ki OpenTalk post`,
    url: `${location.origin}/?p=${post.id}`,
    mediaUrl: items.length === 1 ? items[0].url : null,
    mediaName: `post-${post.id}`,
    onSendFriend: (username) => api(`/api/posts/${post.id}/share`, { method: 'POST', body: { username } }),
  });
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
  if (reset) { list.textContent = ''; list.appendChild(skeletonFeed()); }
  try {
    const pathName = state.feedMode === 'explore'
      ? `/api/explore?limit=20&offset=${state.feedOffset}&q=${encodeURIComponent(state.exploreQuery)}`
      : `/api/feed?limit=20&offset=${state.feedOffset}`;
    const data = await api(pathName);
    if (reset) list.textContent = '';
    list.classList.toggle('explore-mode', state.feedMode === 'explore');
    if (state.feedMode === 'explore') {
      for (const post of data.posts) state.feedPosts.push(post);
      const wrap = postsGrid(data.posts, '', true);
      const inner = wrap.querySelector('.posts-grid');
      if (inner) { inner.classList.add('explore-grid-inner'); list.appendChild(inner); }
    } else {
      for (const post of data.posts) {
        state.feedPosts.push(post);
        list.appendChild(postCard(post));
      }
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
async function openComments(post, focusInput = false, kind = 'post') {
  state.commentsPost = post;
  state.commentsKind = kind;
  $('comments-backdrop').hidden = false;
  const list = $('comments-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Comments aa rahe hain…'));
  try {
    const data = await api(kind === 'reel' ? `/api/reels/${post.id}/comments` : `/api/posts/${post.id}/comments`);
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
  avBtn.appendChild(avatarNode(c.author.name, c.author.username, false, c.author.avatar, c.author));
  avBtn.addEventListener('click', () => {
    $('comments-backdrop').hidden = true;
    openProfile(c.author.username);
  });
  row.appendChild(avBtn);
  const main = el('div', 'comment-main');
  const line = el('p', 'comment-line');
  const commentName = nameTextNode(`@${c.author.username} `, c.author);
  commentName.style.fontWeight = '700';
  line.appendChild(commentName);
  appendBadgeTitle(line, c.author);
  if (c.isAiCitizen || (c.author && c.author.isCitizen)) {
    line.appendChild(el('span', 'citizen-pill citizen-pill-small', '🤖 AI Citizen'));
    line.appendChild(document.createTextNode(' '));
  }
  line.appendChild(richTextNode(c.body));
  main.appendChild(line);
  main.appendChild(el('p', 'muted small', fmtRelative(c.createdAt)));
  row.appendChild(main);
  if (c.isAiCitizen) return row; // AI comment par like/delete nahi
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
        if (post) { post.commentCount = Math.max(0, post.commentCount - 1); if (state.commentsKind === 'reel') refreshReelCounts(post); else refreshPostCard(post); }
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
    const data = await api(state.commentsKind === 'reel' ? `/api/reels/${post.id}/comments` : `/api/posts/${post.id}/comments`, { method: 'POST', body: { body } });
    $('comments-empty').hidden = true;
    $('comments-list').appendChild(commentRow(data.comment));
    $('comments-list').scrollTop = $('comments-list').scrollHeight;
    if (data.commentCount != null) post.commentCount = data.commentCount;
    else post.commentCount = (post.commentCount || 0) + 1;
    if (state.commentsKind === 'reel') refreshReelCounts(post);
    else refreshPostCard(post);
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
  renderPostDrafts();
  $('create-post-backdrop').hidden = false;
  $('create-post-error').textContent = '';
}
function closeCreatePost(opts = {}) {
  if (!opts.skipDraft) {
    const draft = savePostDraft(false);
    if (draft) showToast('Draft save ho gaya — Nayi post me upar milega.');
  }
  $('create-post-backdrop').hidden = true;
  resetPostCompose();
}
$('btn-create-post').addEventListener('click', openCreatePost);
$('btn-header-create').addEventListener('click', () => {
  document.querySelector('[data-tab="updates"]').click();
  openCreatePost();
});
$('btn-header-dm').addEventListener('click', () => {
  document.querySelector('[data-tab="chats"]').click();
});
$('btn-edit-profile').addEventListener('click', () => {
  const field = $('you-edit-name');
  field.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => field.focus({ preventScroll: true }), 350);
});
$('btn-close-create-post').addEventListener('click', closeCreatePost);
$('create-post-backdrop').addEventListener('click', (e) => {
  if (e.target === $('create-post-backdrop')) closeCreatePost();
});
$('post-kind-photo').addEventListener('click', () => $('post-photo-file').click());
$('post-kind-video').addEventListener('click', () => $('post-video-file').click());
$('post-kind-text').addEventListener('click', () => {
  state.pendingPostMedia = null;
  state.pendingPostPhotos = null;
  state.pendingPostPhotosOriginal = null;
  $('post-ratio-row').hidden = true;
  $('post-preview-grid').hidden = true;
  $('post-preview-img').hidden = true;
  $('post-preview-video').hidden = true;
  $('post-compose-note').textContent = 'Text post: neeche caption likho aur Share karo dabao.';
  $('post-caption').focus();
});
async function preparePostMedia(file, kind) {
  $('create-post-error').textContent = '';
  try {
    if (kind === 'image') {
      const dataUrl = await fileToStatusImageDataUrl(file);
      state.pendingPostMedia = { media: dataUrl, originalMedia: dataUrl, kind };
      state.pendingPostPhotos = null;
      state.pendingPostPhotosOriginal = null;
      state.postRatio = 'original';
      syncRatioButtons('post-ratio', 'original');
      $('post-ratio-row').hidden = false;
      $('post-preview-grid').hidden = true;
      $('post-preview-img').style.aspectRatio = '';
      $('post-preview-img').src = dataUrl;
      $('post-preview-img').hidden = false;
      $('post-preview-video').hidden = true;
      $('post-compose-note').textContent = 'Photo taiyaar hai. Ratio chuno, caption likhkar Share karo.';
    } else {
      if (file.size > 20 * 1024 * 1024) throw new Error('Video 20 MB se bada hai. Chhota video chuno.');
      const duration = await videoDurationSeconds(file);
      if (duration && duration > 60.5) throw new Error('Video 60 second se lamba hai. Chhota video chuno.');
      const dataUrl = await readFileAsDataUrl(file);
      state.pendingPostMedia = { media: dataUrl, kind, durationSeconds: duration || undefined };
      state.pendingPostPhotos = null;
      state.pendingPostPhotosOriginal = null;
      $('post-ratio-row').hidden = true;
      $('post-preview-grid').hidden = true;
      $('post-preview-video').src = URL.createObjectURL(file);
      $('post-preview-video').hidden = false;
      $('post-preview-img').hidden = true;
      $('post-compose-note').textContent = 'Video taiyaar hai. Caption likhkar Share karo.';
    }
  } catch (e) {
    $('create-post-error').textContent = e.message;
  }
}
$('post-photo-file').addEventListener('change', async () => {
  const files = [...($('post-photo-file').files || [])];
  $('post-photo-file').value = '';
  if (!files.length) return;
  if (files.length === 1) { preparePostMedia(files[0], 'image'); return; }
  if (files.length > 10) { $('create-post-error').textContent = 'Ek post me zyada se zyada 10 photo chun sakte ho.'; return; }
  $('create-post-error').textContent = '';
  $('post-compose-note').textContent = `${files.length} photo taiyaar ho rahi hain…`;
  try {
    const urls = [];
    for (const f of files) urls.push(await fileToStatusImageDataUrl(f));
    state.pendingPostPhotos = urls;
    state.pendingPostPhotosOriginal = [...urls];
    state.pendingPostMedia = null;
    state.postRatio = 'original';
    syncRatioButtons('post-ratio', 'original');
    $('post-ratio-row').hidden = false;
    $('post-preview-img').hidden = true;
    $('post-preview-video').hidden = true;
    const grid = $('post-preview-grid');
    grid.textContent = '';
    urls.forEach((u, i) => {
      const cell = el('div', 'post-preview-cell');
      const img = document.createElement('img'); img.src = u; img.alt = `Photo ${i + 1}`;
      cell.appendChild(img);
      cell.appendChild(el('span', 'post-preview-num', String(i + 1)));
      grid.appendChild(cell);
    });
    grid.hidden = false;
    $('post-compose-note').textContent = `${urls.length} photo wali post (carousel) taiyaar hai. Ratio chuno, caption likhkar Share karo.`;
  } catch (e) { $('create-post-error').textContent = e.message; }
});
$('post-video-file').addEventListener('change', () => {
  const f = $('post-video-file').files[0];
  if (f) preparePostMedia(f, 'video');
  $('post-video-file').value = '';
});
$('btn-publish-post').addEventListener('click', () => {
  const caption = $('post-caption').value.trim();
  if (!state.pendingPostMedia && !state.pendingPostPhotos && !caption) {
    $('create-post-error').textContent = 'Photo/video chuno ya kuch likho.';
    return;
  }
  const body = { caption };
  if (state.pendingPostPhotos && state.pendingPostPhotos.length > 1) {
    body.mediaArray = state.pendingPostPhotos;
  } else if (state.pendingPostPhotos && state.pendingPostPhotos.length === 1) {
    body.media = state.pendingPostPhotos[0];
  } else if (state.pendingPostMedia) {
    body.media = state.pendingPostMedia.media;
    if (state.pendingPostMedia.durationSeconds) body.durationSeconds = state.pendingPostMedia.durationSeconds;
  }
  const draftId = state.currentPostDraftId;
  closeCreatePost({ skipDraft: true });
  document.querySelector('[data-tab="updates"]').click();
  startUploadJob({
    label: 'Post upload ho raha hai…',
    failLabel: 'Post upload fail ho gaya',
    path: '/api/posts',
    body,
    draftId,
    successMsg: 'Post ho gayi.',
    onSuccess: () => { setFeedMode('feed'); loadMySocial(); },
  });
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
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const todayStart = startOfDay(Date.now());
  const groupOf = (ts) => {
    const t = startOfDay(ts);
    if (t >= todayStart) return 'Aaj';
    if (t >= todayStart - 86400000) return 'Kal';
    if (t >= todayStart - 6 * 86400000) return 'Is hafte';
    return 'Pehle';
  };
  let lastGroup = '';
  for (const n of data.notifications) {
    const group = groupOf(n.createdAt);
    if (group !== lastGroup) {
      lastGroup = group;
      list.appendChild(el('h3', 'activity-group-title', group));
    }
    const row = el('div', `notif-row${n.read ? '' : ' unread'}`);
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.appendChild(avatarNode(
      n.actor ? n.actor.name : null, n.actor ? n.actor.username : null,
      false, n.actor ? n.actor.avatar : null, n.actor));
    const main = el('span', 'chat-row-main');
    const notifLine = el('span', 'notif-text');
    if (n.actor) {
      notifLine.appendChild(nameNode(`@${n.actor.username}`, n.actor, 'notif-actor'));
      notifLine.appendChild(document.createTextNode(` ${n.body || ''}`));
    } else notifLine.textContent = notifText(n);
    main.appendChild(notifLine);
    main.appendChild(el('span', 'chat-sub', fmtRelative(n.createdAt)));
    row.appendChild(main);
    if (n.type === 'follow' && n.actor && state.me && n.actor.username !== state.me.username) {
      row.appendChild(followButton({ username: n.actor.username, isFollowing: false }));
    }
    const openNotif = () => {
      $('notif-backdrop').hidden = true;
      if (n.postId) openPost(n.postId);
      else if (n.actor) openProfile(n.actor.username);
    };
    row.addEventListener('click', openNotif);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNotif(); }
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
    const hlRow = $('you-highlights');
    if (data.profile.highlights) renderHighlightsRow(hlRow, data.profile.highlights, data.profile);
    else {
      api(`/api/users/${encodeURIComponent(state.me.username)}/highlights`)
        .then((d) => renderHighlightsRow(hlRow, d.highlights, data.profile)).catch(() => renderHighlightsRow(hlRow, [], data.profile));
    }
    if (state.youGridMode === 'posts') renderYouGrid(data.posts);
    else if (state.youGridMode === 'reels') {
      const reels = await fetchUserReels(data.profile);
      renderYouReelsGrid(reels);
    }
    else if (state.youGridMode === 'tagged') renderYouGrid([]);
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
    : state.youGridMode === 'tagged'
      ? 'Abhi tagged post nahi hai.'
      : state.youGridMode === 'reels'
        ? 'Abhi koi purani reel nahi hai.'
      : 'Abhi koi post nahi hai. Feed tab se pehli post banao.';
}
function setYouGridMode(mode) {
  state.youGridMode = mode;
  $('chip-my-posts').classList.toggle('active', mode === 'posts');
  $('chip-saved-posts').classList.toggle('active', mode === 'saved');
  $('chip-reels-posts').classList.toggle('active', mode === 'reels');
  $('chip-tagged-posts').classList.toggle('active', mode === 'tagged');
  loadMySocial();
}
$('chip-my-posts').addEventListener('click', () => setYouGridMode('posts'));
$('chip-saved-posts').addEventListener('click', () => setYouGridMode('saved'));
$('chip-tagged-posts').addEventListener('click', () => setYouGridMode('tagged'));
$('chip-reels-posts').addEventListener('click', () => setYouGridMode('reels'));



// ---------------------------------------------------------------- bundle: carousel/status-sticker/highlights/notes/chat-media/channels
state.replyTo = null;
state.editingMessage = null;
state.pendingChatPhoto = null;
state.showArchived = false;
state.notes = [];
state.closeFriends = [];
state.channels = [];
state.currentChannel = null;
state.voiceRec = null;

function addLongPress(node, fn) {
  let timer = null; let fired = false;
  node.addEventListener('touchstart', () => {
    fired = false;
    timer = setTimeout(() => { fired = true; fn(); }, 550);
  }, { passive: true });
  const clear = () => clearTimeout(timer);
  node.addEventListener('touchend', (e) => { clear(); if (fired) e.preventDefault(); });
  node.addEventListener('touchmove', clear, { passive: true });
  node.addEventListener('touchcancel', clear);
}

// Generic bottom sheet (message actions, pickers, forms)
function genericSheet() {
  let back = $('generic-sheet-backdrop');
  if (back) return back;
  back = el('div', 'sheet-backdrop'); back.id = 'generic-sheet-backdrop'; back.hidden = true;
  const sheet = el('div', 'sheet sheet-tall generic-sheet');
  const title = el('h2', 'generic-sheet-title'); title.id = 'generic-sheet-title';
  const body = el('div', 'generic-sheet-body'); body.id = 'generic-sheet-body';
  const closeBtn = el('button', 'btn ghost block', 'Band karo'); closeBtn.type = 'button';
  closeBtn.addEventListener('click', closeGenericSheet);
  sheet.append(title, body, closeBtn);
  back.appendChild(sheet);
  back.addEventListener('click', (e) => { if (e.target === back) closeGenericSheet(); });
  document.body.appendChild(back);
  return back;
}
function openGenericSheet(title, builder) {
  const back = genericSheet();
  $('generic-sheet-title').textContent = title;
  const body = $('generic-sheet-body');
  body.textContent = '';
  builder(body, closeGenericSheet);
  back.hidden = false;
}
function closeGenericSheet() {
  const back = $('generic-sheet-backdrop');
  if (back) back.hidden = true;
}
function sheetActionBtn(label, icon, onClick, danger = false) {
  const btn = el('button', `sheet-action-btn${danger ? ' danger' : ''}`);
  btn.type = 'button';
  if (icon) btn.appendChild(iconNode(icon));
  btn.appendChild(el('span', '', label));
  btn.addEventListener('click', onClick);
  return btn;
}

// ---- carousel
function carouselNode(post, card) {
  const items = (post.mediaItems && post.mediaItems.length)
    ? post.mediaItems
    : [{ url: post.mediaUrl, type: post.type }];
  const wrap = el('div', 'post-media-wrap carousel-wrap');
  const track = el('div', 'carousel-track');
  items.forEach((item, i) => {
    const slide = el('div', 'carousel-slide');
    if (item.type === 'video' || (item.mime || '').startsWith('video/')) {
      const v = document.createElement('video');
      v.src = item.url; v.controls = true; v.playsInline = true; v.preload = 'metadata';
      v.className = 'post-media';
      slide.appendChild(v);
      enhanceVideoMute(v, slide);
    } else {
      const img = document.createElement('img');
      img.src = item.url; img.alt = post.caption || `Photo ${i + 1}`; img.loading = 'lazy';
      img.className = 'post-media';
      slide.appendChild(img);
    }
    track.appendChild(slide);
  });
  const counter = el('span', 'carousel-counter', `1/${items.length}`);
  const dots = el('div', 'carousel-dots');
  items.forEach((_, i) => dots.appendChild(el('span', `carousel-dot${i === 0 ? ' active' : ''}`)));
  track.addEventListener('scroll', () => {
    const idx = Math.min(items.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
    counter.textContent = `${idx + 1}/${items.length}`;
    dots.querySelectorAll('.carousel-dot').forEach((d, i) => d.classList.toggle('active', i === idx));
  }, { passive: true });
  wrap.append(track, counter, dots);
  addDoubleTapLike(track, post, card);
  return wrap;
}

// ---- status audience + sticker options
function buildStatusOptions() {
  document.querySelectorAll('[data-status-options]').forEach((box) => {
    const prefix = box.dataset.statusOptions;
    box.textContent = '';
    const audRow = el('div', 'audience-row');
    audRow.appendChild(el('span', 'audience-label', 'Kisko dikhe?'));
    const audBtns = el('div', 'audience-btns');
    for (const [value, label] of [['public', 'Sabko'], ['close', 'Close friends']]) {
      const b = el('button', `audience-btn${value === 'public' ? ' active' : ''}`, label);
      b.type = 'button'; b.dataset.audience = value;
      b.addEventListener('click', () => {
        audBtns.querySelectorAll('.audience-btn').forEach((x) => x.classList.toggle('active', x === b));
      });
      audBtns.appendChild(b);
    }
    audRow.appendChild(audBtns);
    box.appendChild(audRow);

    const stickerLabel = el('label', '', 'Sticker jodo (chaaho to)');
    const select = document.createElement('select');
    select.className = 'sticker-type-select';
    select.setAttribute('aria-label', 'Sticker chuno');
    for (const [value, label] of [['', 'Koi sticker nahi'], ['poll', 'Poll (do option)'], ['question', 'Sawaal pucho'], ['slider', 'Emoji slider']]) {
      const opt = document.createElement('option'); opt.value = value; opt.textContent = label;
      select.appendChild(opt);
    }
    box.append(stickerLabel, select);
    const fields = el('div', 'sticker-fields');
    const mk = (cls, ph, max = 120) => {
      const input = document.createElement('input');
      input.type = 'text'; input.className = cls; input.placeholder = ph; input.maxLength = max;
      fields.appendChild(input); return input;
    };
    mk('sticker-question', 'Sawaal likho…');
    mk('sticker-option-a', 'Pehla option', 60);
    mk('sticker-option-b', 'Dusra option', 60);
    mk('sticker-emoji', 'Emoji (jaise 🔥)', 8);
    box.appendChild(fields);
    const sync = () => {
      const t = select.value;
      fields.hidden = !t;
      fields.querySelector('.sticker-option-a').hidden = t !== 'poll';
      fields.querySelector('.sticker-option-b').hidden = t !== 'poll';
      fields.querySelector('.sticker-emoji').hidden = t !== 'slider';
      fields.querySelector('.sticker-question').placeholder =
        t === 'poll' ? 'Poll ka sawaal…' : t === 'slider' ? 'Slider ka sawaal…' : 'Apna sawaal likho…';
    };
    select.addEventListener('change', sync);
    sync();
    box.dataset.prefix = prefix;
  });
}
function statusOptionsBox(prefix) {
  return document.querySelector(`[data-status-options="${prefix}"]`);
}
function readStatusOptions(prefix) {
  const box = statusOptionsBox(prefix);
  if (!box) return { audience: 'public', sticker: undefined };
  const active = box.querySelector('.audience-btn.active');
  const audience = active ? active.dataset.audience : 'public';
  const type = box.querySelector('.sticker-type-select').value;
  if (!type) return { audience, sticker: undefined };
  const question = box.querySelector('.sticker-question').value.trim();
  if (!question) return { error: 'Sticker ka sawaal likho, ya sticker hata do.' };
  if (type === 'poll') {
    const optionA = box.querySelector('.sticker-option-a').value.trim();
    const optionB = box.querySelector('.sticker-option-b').value.trim();
    if (!optionA || !optionB) return { error: 'Poll ke dono option likho.' };
    return { audience, sticker: { type, question, optionA, optionB } };
  }
  if (type === 'slider') {
    const emoji = box.querySelector('.sticker-emoji').value.trim() || '🔥';
    return { audience, sticker: { type, question, emoji } };
  }
  return { audience, sticker: { type, question } };
}
function resetStatusOptions(prefix) {
  const box = statusOptionsBox(prefix);
  if (!box) return;
  box.querySelectorAll('.audience-btn').forEach((b) => b.classList.toggle('active', b.dataset.audience === 'public'));
  const select = box.querySelector('.sticker-type-select');
  select.value = ''; select.dispatchEvent(new Event('change'));
  box.querySelectorAll('input').forEach((i) => { i.value = ''; });
}
buildStatusOptions();

// ---- status sticker viewer
function pauseStatusForSticker() {
  const viewer = state.statusViewer;
  if (viewer) { viewer.paused = true; stopStatusTimer(); $('status-viewer-video').pause(); }
}
function resumeStatusAfterSticker() {
  const viewer = state.statusViewer;
  if (!viewer) return;
  viewer.paused = false;
  const item = viewer.items[viewer.index];
  if (item && item.type !== 'video') startStatusProgress(6000);
}
function applyStickerResponse(item, data) {
  const sticker = (data && (data.sticker || (data.status && data.status.sticker))) || null;
  if (sticker) item.sticker = { ...item.sticker, ...sticker };
  else if (data && data.counts) item.sticker.counts = data.counts;
  const inState = state.statuses.find((x) => x.id === item.id);
  if (inState) inState.sticker = item.sticker;
  renderStatusSticker(item);
}
function renderStatusSticker(item) {
  const box = $('status-sticker');
  box.textContent = '';
  const st = item && item.sticker;
  box.hidden = !st;
  if (!st) return;
  if (!box.dataset.pauseBound) { box.dataset.pauseBound = '1'; box.addEventListener('pointerdown', pauseStatusForSticker); }
  const card = el('div', 'sticker-card');
  card.appendChild(el('p', 'sticker-question', st.question || ''));
  if (st.type === 'poll') {
    const counts = st.counts || { a: 0, b: 0 };
    const total = st.total != null ? st.total : (counts.a || 0) + (counts.b || 0);
    for (const [key, label] of [['a', st.optionA || 'Haan'], ['b', st.optionB || 'Nahi']]) {
      const pct = total ? Math.round(((counts[key] || 0) / total) * 100) : 0;
      const btn = el('button', `poll-option${st.myVote === key ? ' voted' : ''}`);
      btn.type = 'button';
      const fill = el('span', 'poll-fill'); fill.style.width = (st.myVote || item.mine) ? `${pct}%` : '0';
      btn.appendChild(fill);
      btn.appendChild(el('span', 'poll-label', label));
      if (st.myVote || item.mine) btn.appendChild(el('span', 'poll-pct', `${pct}%`));
      btn.disabled = !!item.mine;
      btn.addEventListener('click', async () => {
        pauseStatusForSticker();
        try {
          const data = await api(`/api/statuses/${item.id}/poll-vote`, { method: 'POST', body: { option: key } });
          st.myVote = key;
          applyStickerResponse(item, data);
          resumeStatusAfterSticker();
        } catch (e) { alert(e.message); }
      });
      card.appendChild(btn);
    }
    card.appendChild(el('p', 'sticker-meta', item.mine ? `${total} vote aaye` : (st.myVote ? `${total} vote · tumhara vote lag gaya` : 'Ek option chuno')));
  } else if (st.type === 'question') {
    if (item.mine) {
      card.appendChild(el('p', 'sticker-meta', 'Doston ke jawab tumhe message me milenge.'));
    } else {
      const form = el('form', 'sticker-answer-form');
      const input = document.createElement('input');
      input.type = 'text'; input.maxLength = 500; input.placeholder = 'Apna jawab likho…';
      input.setAttribute('aria-label', 'Sawaal ka jawab');
      const send = el('button', 'btn primary small-btn', 'Bhejo'); send.type = 'submit';
      form.append(input, send);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = input.value.trim();
        if (!body) return;
        pauseStatusForSticker();
        try {
          await api(`/api/statuses/${item.id}/question-answer`, { method: 'POST', body: { body } });
          form.replaceWith(el('p', 'sticker-meta', 'Jawab bhej diya.'));
          resumeStatusAfterSticker();
        } catch (err) { alert(err.message); }
      });
      card.appendChild(form);
    }
  } else if (st.type === 'slider') {
    const emoji = st.emoji || '🔥';
    const row = el('div', 'slider-row');
    row.appendChild(el('span', 'slider-emoji', emoji));
    const range = document.createElement('input');
    range.type = 'range'; range.min = '0'; range.max = '100';
    range.value = st.mySlider != null ? st.mySlider : 50;
    range.disabled = !!item.mine;
    range.setAttribute('aria-label', 'Slider');
    const val = el('span', 'slider-value', `${range.value}%`);
    range.addEventListener('input', () => { val.textContent = `${range.value}%`; pauseStatusForSticker(); });
    range.addEventListener('change', async () => {
      try {
        const data = await api(`/api/statuses/${item.id}/slider-vote`, { method: 'POST', body: { value: Number(range.value) } });
        st.mySlider = Number(range.value);
        applyStickerResponse(item, data);
        resumeStatusAfterSticker();
      } catch (e) { alert(e.message); }
    });
    row.append(range, val);
    card.appendChild(row);
    const meta = [];
    if (st.sliderAvg != null) meta.push(`Average ${Math.round(st.sliderAvg)}%`);
    if (st.total) meta.push(`${st.total} jawab`);
    card.appendChild(el('p', 'sticker-meta', item.mine ? (meta.join(' · ') || 'Abhi koi jawab nahi') : (st.mySlider != null ? meta.join(' · ') || 'Tumhara jawab lag gaya' : 'Slider ghumakar jawab do')));
  }
  box.appendChild(card);
}

// ---- close friends
async function loadCloseFriends() {
  if (!state.me) return;
  try {
    const data = await api('/api/me/close-friends');
    state.closeFriends = data.closeFriends || data.users || data.friends || [];
  } catch { state.closeFriends = state.closeFriends || []; }
  renderCloseFriends();
}
function renderCloseFriends() {
  const list = $('close-friends-list');
  if (!list) return;
  list.textContent = '';
  for (const u of state.closeFriends) {
    const row = el('div', 'follow-row');
    const main = el('button', 'follow-row-main'); main.type = 'button';
    main.appendChild(avatarNode(u.name, u.username, u.online, u.avatar, u));
    const text = el('span', 'chat-row-main');
    text.appendChild(nameNode(u.name || `@${u.username}`, u));
    text.appendChild(el('span', 'chat-sub', `@${u.username}`));
    main.appendChild(text);
    main.addEventListener('click', () => openProfile(u.username));
    const remove = el('button', 'btn ghost small-btn', 'Hatao'); remove.type = 'button';
    remove.addEventListener('click', async () => {
      try {
        await api(`/api/me/close-friends/${encodeURIComponent(u.username)}`, { method: 'DELETE' });
        state.closeFriends = state.closeFriends.filter((x) => x.username !== u.username);
        renderCloseFriends();
        $('close-friends-msg').textContent = `@${u.username} close friends se hat gaya.`;
      } catch (e) { $('close-friends-msg').textContent = e.message; }
    });
    row.append(main, remove);
    list.appendChild(row);
  }
  $('close-friends-empty').hidden = state.closeFriends.length > 0;
}
$('btn-add-close-friend').addEventListener('click', async () => {
  const input = $('close-friend-username');
  const username = input.value.trim().replace(/^@/, '');
  if (!username) { $('close-friends-msg').textContent = 'Pehle dost ka @username likho.'; return; }
  try {
    const data = await api('/api/me/close-friends', { method: 'POST', body: { username } });
    input.value = '';
    $('close-friends-msg').textContent = data.message || `@${username} close friends me jud gaya.`;
    await loadCloseFriends();
  } catch (e) { $('close-friends-msg').textContent = e.message; }
});

// ---- highlights
function renderHighlightsRow(row, highlights, profile) {
  if (!row) return;
  row.textContent = '';
  const mine = profile ? (profile.mine || (state.me && profile.username === state.me.username)) : false;
  if (mine) {
    const add = el('button', 'highlight-item'); add.type = 'button';
    const circle = el('span', 'highlight-circle highlight-add');
    circle.appendChild(iconNode('plus'));
    add.append(circle, el('span', 'highlight-title', 'Naya'));
    add.addEventListener('click', () => openCreateHighlight());
    row.appendChild(add);
  }
  for (const h of highlights || []) {
    const item = el('button', 'highlight-item'); item.type = 'button';
    const circle = el('span', 'highlight-circle');
    if (h.coverUrl) {
      const img = document.createElement('img'); img.src = h.coverUrl; img.alt = ''; img.loading = 'lazy';
      circle.appendChild(img);
    } else {
      circle.appendChild(el('span', 'highlight-initial', (h.title || 'H').charAt(0).toUpperCase()));
    }
    item.append(circle, el('span', 'highlight-title', h.title || 'Highlight'));
    item.title = `${h.title || 'Highlight'} · ${h.itemCount || 0} status`;
    item.addEventListener('click', () => openHighlight(h.id, h.mine || mine));
    row.appendChild(item);
  }
  row.hidden = !row.childNodes.length;
}
function openCreateHighlight(preselectId) {
  const mine = myStatuses();
  openGenericSheet('Highlight banao', (body, close) => {
    const label = el('label', '', 'Highlight ka naam');
    const title = document.createElement('input');
    title.type = 'text'; title.maxLength = 30; title.placeholder = 'Jaise: Yatra, Dost, Kaam';
    body.append(label, title);
    if (!mine.length) {
      body.appendChild(el('p', 'muted small', 'Highlight ke liye pehle ek status lagao. Active status yahan chunne ko milenge.'));
      return;
    }
    body.appendChild(el('p', 'muted small', 'Apne active status chuno jo highlight me rahenge:'));
    const checks = [];
    for (const st of mine) {
      const row = el('label', 'highlight-pick-row');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = preselectId ? st.id === preselectId : true;
      const thumb = el('span', 'highlight-pick-thumb');
      if (st.type === 'image' && st.mediaUrl) {
        const img = document.createElement('img'); img.src = st.mediaUrl; img.alt = '';
        thumb.appendChild(img);
      } else thumb.appendChild(iconNode(st.type === 'video' ? 'video' : 'chat'));
      row.append(cb, thumb, el('span', '', st.body || st.caption || (st.type === 'video' ? 'Video status' : 'Photo status')));
      body.appendChild(row);
      checks.push({ cb, id: st.id });
    }
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Highlight banao'); save.type = 'button';
    save.addEventListener('click', async () => {
      const statusIds = checks.filter((c) => c.cb.checked).map((c) => c.id);
      if (!title.value.trim()) { err.textContent = 'Highlight ka naam likho.'; return; }
      if (!statusIds.length) { err.textContent = 'Kam se kam ek status chuno.'; return; }
      save.disabled = true;
      try {
        await api('/api/me/highlights', { method: 'POST', body: { title: title.value.trim(), statusIds } });
        close();
        loadMySocial();
        alert('Highlight ban gaya. Profile par dikhega.');
      } catch (e) { err.textContent = e.message; save.disabled = false; }
    });
    body.append(err, save);
  });
}
$('btn-status-highlight').addEventListener('click', () => {
  const viewer = state.statusViewer;
  const item = viewer && viewer.items[viewer.index];
  pauseStatusForSticker();
  openCreateHighlight(item ? item.id : undefined);
});
async function openHighlight(id, mine) {
  let overlay = $('highlight-viewer');
  if (!overlay) {
    overlay = el('section', 'status-viewer highlight-viewer');
    overlay.id = 'highlight-viewer';
    overlay.setAttribute('aria-label', 'Highlight dekho');
    document.body.appendChild(overlay);
  }
  overlay.hidden = false;
  overlay.textContent = '';
  overlay.appendChild(el('p', 'highlight-loading', 'Highlight khul raha hai…'));
  try {
    const data = await api(`/api/highlights/${id}`);
    const h = data.highlight || data;
    const items = h.items || [];
    let idx = 0;
    const render = () => {
      overlay.textContent = '';
      const head = el('header', 'status-viewer-head');
      const meta = el('div', 'status-viewer-meta');
      meta.appendChild(el('p', 'highlight-head-title', h.title || 'Highlight'));
      meta.appendChild(el('p', 'highlight-head-sub', `${h.owner ? `@${h.owner.username || h.owner}` : ''} · ${idx + 1}/${items.length}`));
      head.appendChild(meta);
      if (mine || h.mine) {
        const del = el('button', 'icon-btn status-viewer-icon'); del.type = 'button';
        del.appendChild(iconNode('trash')); del.setAttribute('aria-label', 'Highlight hatao');
        del.addEventListener('click', async () => {
          if (!confirm('Ye highlight hata dein? Status nahi hatega, sirf highlight hatega.')) return;
          try {
            await api(`/api/me/highlights/${id}`, { method: 'DELETE' });
            overlay.hidden = true;
            loadMySocial();
          } catch (e) { alert(e.message); }
        });
        head.appendChild(del);
      }
      const closeBtn = el('button', 'icon-btn status-viewer-icon'); closeBtn.type = 'button';
      closeBtn.appendChild(iconNode('close')); closeBtn.setAttribute('aria-label', 'Band karo');
      closeBtn.addEventListener('click', () => { overlay.hidden = true; });
      head.appendChild(closeBtn);
      overlay.appendChild(head);
      const stage = el('div', 'status-viewer-stage');
      const item = items[idx];
      if (!item) stage.appendChild(el('div', 'status-viewer-text', 'Is highlight me abhi kuch nahi hai.'));
      else if (item.type === 'image' && item.mediaUrl) {
        const img = document.createElement('img');
        img.src = item.mediaUrl; img.alt = item.body || 'Highlight photo'; img.className = 'status-viewer-media';
        stage.appendChild(img);
      } else if (item.type === 'video' && item.mediaUrl) {
        const v = document.createElement('video');
        v.src = item.mediaUrl; v.controls = true; v.autoplay = true; v.playsInline = true;
        v.className = 'status-viewer-media';
        stage.appendChild(v);
      } else stage.appendChild(el('div', 'status-viewer-text', item.body || ''));
      const prev = el('button', 'status-nav-zone prev'); prev.type = 'button'; prev.setAttribute('aria-label', 'Pichla');
      prev.addEventListener('click', () => { if (idx > 0) { idx -= 1; render(); } });
      const next = el('button', 'status-nav-zone next'); next.type = 'button'; next.setAttribute('aria-label', 'Agla');
      next.addEventListener('click', () => { if (idx < items.length - 1) { idx += 1; render(); } else overlay.hidden = true; });
      stage.append(prev, next);
      overlay.appendChild(stage);
      if (item && item.body && item.type !== 'text') overlay.appendChild(el('p', 'status-viewer-caption', item.body));
    };
    render();
  } catch (e) {
    overlay.textContent = '';
    const p = el('p', 'highlight-loading', e.message);
    const closeBtn = el('button', 'btn ghost', 'Band karo'); closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => { overlay.hidden = true; });
    overlay.append(p, closeBtn);
  }
}

// ---- notes
async function loadNotes() {
  if (!state.me) return;
  try {
    const data = await api('/api/notes');
    state.notes = data.notes || [];
  } catch { state.notes = state.notes || []; }
  renderNotes();
}
function renderNotes() {
  const row = $('notes-row');
  if (!row || !state.me) return;
  row.textContent = '';
  const mine = state.notes.find((n) => n.mine);
  const others = state.notes.filter((n) => !n.mine);
  const myBtn = el('button', 'note-item'); myBtn.type = 'button';
  myBtn.appendChild(el('span', `note-bubble${mine ? '' : ' note-bubble-empty'}`, mine ? mine.body : 'Note lagao…'));
  const myAv = avatarNode(state.me.name, state.me.username, false, state.me.avatar, state.me);
  myAv.classList.add('note-avatar');
  myBtn.append(myAv, nameNode('Tum', state.me, 'note-name', { hideTitle: true }));
  myBtn.addEventListener('click', () => openNoteEditor(mine));
  row.appendChild(myBtn);
  for (const n of others) {
    const u = n.user || {};
    const btn = el('button', 'note-item'); btn.type = 'button';
    btn.appendChild(el('span', 'note-bubble', n.body));
    const av = avatarNode(u.name, u.username, u.online, u.avatar, u);
    av.classList.add('note-avatar');
    btn.append(av, nameNode(u.name || `@${u.username}`, u, 'note-name', { hideTitle: true }));
    btn.title = u.username ? `@${u.username}` : '';
    btn.addEventListener('click', () => { if (u.username) openProfile(u.username); });
    row.appendChild(btn);
  }
}
function openNoteEditor(existing) {
  openGenericSheet('Meri note', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Chhoti si note (60 akshar tak) doston ko Chats ke upar dikhegi, 24 ghante ke liye.'));
    const input = document.createElement('input');
    input.type = 'text'; input.maxLength = 60; input.placeholder = 'Aaj ka mood…';
    input.value = existing ? existing.body : '';
    const count = el('p', 'muted small', `${input.value.length}/60`);
    input.addEventListener('input', () => { count.textContent = `${input.value.length}/60`; });
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Note lagao'); save.type = 'button';
    save.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) { err.textContent = 'Pehle note likho.'; return; }
      try {
        await api('/api/me/note', { method: 'POST', body: { body: text } });
        close(); loadNotes();
      } catch (e) { err.textContent = e.message; }
    });
    body.append(input, count, err, save);
    if (existing) {
      const del = el('button', 'btn ghost block', 'Note hatao'); del.type = 'button';
      del.addEventListener('click', async () => {
        try { await api('/api/me/note', { method: 'DELETE' }); close(); loadNotes(); }
        catch (e) { err.textContent = e.message; }
      });
      body.appendChild(del);
    }
    setTimeout(() => input.focus(), 50);
  });
}

// ---- chat message helpers
function replaceMessageNode(m) {
  const node = document.querySelector(`#messages .msg[data-message-id="${m.id}"]`);
  if (node) node.replaceWith(messageNode(m));
}
function applyMessageUpdate(m) {
  const idx = state.messages.findIndex((x) => x.id === m.id);
  if (idx >= 0) { state.messages[idx] = { ...state.messages[idx], ...m }; replaceMessageNode(state.messages[idx]); }
  loadChats();
}
function upsertMessage(m) {
  if (!state.currentChat || (m.chatId && m.chatId !== state.currentChat.id)) return;
  const idx = state.messages.findIndex((x) => x.id === m.id);
  if (idx >= 0) { state.messages[idx] = m; replaceMessageNode(m); return; }
  state.messages.push(m);
  $('messages').appendChild(messageNode(m));
  $('messages').scrollTop = $('messages').scrollHeight;
}
function voicePlayerNode(m) {
  const wrap = el('div', 'voice-player');
  const audio = document.createElement('audio');
  audio.src = m.mediaUrl; audio.preload = 'metadata';
  const playBtn = el('button', 'voice-play-btn'); playBtn.type = 'button';
  playBtn.appendChild(iconNode('play'));
  playBtn.setAttribute('aria-label', 'Voice note suno');
  const bar = el('div', 'voice-bar');
  const fill = el('div', 'voice-bar-fill');
  bar.appendChild(fill);
  const time = el('span', 'voice-time', fmtDuration(m.durationSeconds || 0));
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.voice-player audio').forEach((a) => { if (a !== audio) a.pause(); });
    if (audio.paused) audio.play().catch(() => alert('Voice note chal nahi paya.'));
    else audio.pause();
  });
  audio.addEventListener('play', () => { playBtn.textContent = ''; playBtn.appendChild(iconNode('pause')); });
  const reset = () => { playBtn.textContent = ''; playBtn.appendChild(iconNode('play')); };
  audio.addEventListener('pause', reset);
  audio.addEventListener('ended', () => { reset(); fill.style.width = '0'; });
  audio.addEventListener('timeupdate', () => {
    if (audio.duration) fill.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
    time.textContent = fmtDuration(audio.currentTime || 0);
  });
  audio.addEventListener('loadedmetadata', () => {
    if (!m.durationSeconds && Number.isFinite(audio.duration)) time.textContent = fmtDuration(audio.duration);
  });
  wrap.append(playBtn, bar, time, audio);
  return wrap;
}
const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];
async function sendReaction(m, emoji) {
  try {
    const data = await api(`/api/messages/${m.id}/reaction`, { method: 'POST', body: { emoji } });
    if (data.message) applyMessageUpdate(data.message);
    else if (data.reactions) { m.reactions = data.reactions; replaceMessageNode(m); }
  } catch (e) { alert(e.message); }
}
function attachMessageGestures(node, m) {
  node.addEventListener('contextmenu', (e) => { e.preventDefault(); openMessageActions(m); });
  addLongPress(node, () => openMessageActions(m));
  let lastTap = 0;
  node.addEventListener('click', (e) => {
    if (e.target.closest('button, img, video, audio, a')) return;
    const t = Date.now();
    if (t - lastTap < 350) { sendReaction(m, '❤️'); lastTap = 0; }
    else lastTap = t;
  });
}
function setComposerContext(title, bodyText) {
  $('composer-context-title').textContent = title;
  $('composer-context-body').textContent = bodyText || '';
  $('composer-context').hidden = false;
  $('composer-input').focus();
}
function clearComposerContext() {
  state.replyTo = null;
  state.editingMessage = null;
  const bar = $('composer-context');
  if (bar) bar.hidden = true;
}
$('btn-cancel-composer-context').addEventListener('click', () => {
  if (state.editingMessage) $('composer-input').value = '';
  clearComposerContext();
});
function openMessageActions(m) {
  const mine = m.senderId === state.me.id;
  openGenericSheet('Message', (body, close) => {
    const reactRow = el('div', 'reaction-picker');
    for (const emoji of REACTION_EMOJIS) {
      const b = el('button', 'reaction-pick', emoji); b.type = 'button';
      b.setAttribute('aria-label', `Reaction ${emoji}`);
      b.addEventListener('click', () => { close(); sendReaction(m, emoji); });
      reactRow.appendChild(b);
    }
    body.appendChild(reactRow);
    body.appendChild(sheetActionBtn('Reply karo', 'reply', () => {
      close();
      state.editingMessage = null;
      state.replyTo = m;
      setComposerContext(`Reply: ${m.senderName || 'Message'}`, m.body || (m.mediaUrl ? 'Photo / voice note' : ''));
    }));
    body.appendChild(sheetActionBtn('Forward karo', 'forward', () => openForwardPicker(m)));
    if (m.mediaUrl && m.type !== 'audio' && m.type !== 'voice') {
      body.appendChild(sheetActionBtn('Media download karo', 'download', () => {
        close();
        downloadMedia(m.mediaUrl, `chat-${m.id}`);
      }));
    }
    if (mine && m.body && !m.mediaUrl) {
      body.appendChild(sheetActionBtn('Edit karo', 'edit', () => {
        close();
        state.replyTo = null;
        state.editingMessage = m;
        $('composer-input').value = m.body;
        setComposerContext('Message edit karo', m.body);
      }));
    }
    if (m.body) {
      body.appendChild(sheetActionBtn('Copy karo', 'file', async () => {
        close();
        try { await navigator.clipboard.writeText(m.body); alert('Copy ho gaya.'); }
        catch { prompt('Ye copy kar lo:', m.body); }
      }));
    }
    body.appendChild(sheetActionBtn('Mere liye hatao', 'trash', async () => {
      close();
      try {
        await api(`/api/messages/${m.id}?scope=me`, { method: 'DELETE' });
        state.messages = state.messages.filter((x) => x.id !== m.id);
        const node = document.querySelector(`#messages .msg[data-message-id="${m.id}"]`);
        if (node) node.remove();
      } catch (e) { alert(e.message); }
    }, true));
    if (mine) {
      body.appendChild(sheetActionBtn('Sabke liye hatao', 'trash', async () => {
        close();
        if (!confirm('Ye message sabke liye hat jayega. Pakka?')) return;
        try {
          const data = await api(`/api/messages/${m.id}?scope=everyone`, { method: 'DELETE' });
          applyMessageUpdate(data.message || { ...m, deletedEveryone: true, body: '', mediaUrl: null, reactions: [] });
        } catch (e) { alert(e.message); }
      }, true));
    }
  });
}
function openForwardPicker(m) {
  openGenericSheet('Kisko forward karein?', (body, close) => {
    const chats = state.chats.filter((c) => !c.archived);
    if (!chats.length) { body.appendChild(el('p', 'muted', 'Forward karne ke liye pehle koi chat banao.')); return; }
    for (const chat of chats) {
      const row = el('button', 'user-row'); row.type = 'button';
      row.appendChild(avatarNode(chat.title, chat.other && chat.other.username, false, chat.other && chat.other.avatar, chat.type === 'dm' ? chat.other : null));
      const main = el('span', 'chat-row-main');
      main.appendChild(nameNode(chat.title, chat.type === 'dm' ? chat.other : null));
      main.appendChild(el('span', 'chat-sub', chat.type === 'group' ? `${chat.memberCount} log` : (chat.other ? `@${chat.other.username}` : '')));
      row.appendChild(main);
      row.addEventListener('click', async () => {
        try {
          await api(`/api/chats/${chat.id}/messages`, {
            method: 'POST',
            body: { body: m.body || '', forwardedFromMessageId: m.id },
          });
          close();
          alert(`"${chat.title}" ko forward ho gaya.`);
          loadChats();
        } catch (e) { alert(e.message); }
      });
      body.appendChild(row);
    }
  });
}

// ---- chat prefs (pin/archive/mute) + search
async function updateChatPref(chat, patch) {
  try {
    const data = await api(`/api/chats/${chat.id}/prefs`, { method: 'PATCH', body: patch });
    const updated = data.chat || { ...chat, ...patch, ...(data.prefs || {}) };
    const idx = state.chats.findIndex((c) => c.id === chat.id);
    if (idx >= 0) state.chats[idx] = { ...state.chats[idx], ...updated };
    if (state.currentChat && state.currentChat.id === chat.id) {
      state.currentChat = { ...state.currentChat, ...updated };
      updateChatMenuLabels();
    }
    renderChatList(); renderGroupList();
  } catch (e) { alert(e.message); }
}
function currentChatWithPrefs() {
  if (!state.currentChat) return null;
  return state.chats.find((c) => c.id === state.currentChat.id) || state.currentChat;
}
function updateChatMenuLabels() {
  const chat = currentChatWithPrefs();
  if (!chat) return;
  $('chat-pin').textContent = chat.pinned ? 'Pin hatao' : 'Pin karo';
  $('chat-archive').textContent = chat.archived ? 'Archive se nikalo' : 'Archive karo';
  $('chat-mute').textContent = chat.muted ? 'Unmute karo' : 'Mute karo';
}
function openChatPrefsMenu(chat) {
  openGenericSheet(chat.title || 'Chat', (body, close) => {
    body.appendChild(sheetActionBtn(chat.pinned ? 'Pin hatao' : 'Pin karo', 'pin', () => { close(); updateChatPref(chat, { pinned: !chat.pinned }); }));
    body.appendChild(sheetActionBtn(chat.archived ? 'Archive se nikalo' : 'Archive karo', 'archive', () => { close(); updateChatPref(chat, { archived: !chat.archived }); }));
    body.appendChild(sheetActionBtn(chat.muted ? 'Unmute karo' : 'Mute karo', 'bell-off', () => { close(); updateChatPref(chat, { muted: !chat.muted }); }));
    body.appendChild(sheetActionBtn('Chat kholo', 'chat', () => { close(); openChat(chat.id); }));
  });
}
$('chat-pin').addEventListener('click', () => { $('chat-dropdown').hidden = true; const c = currentChatWithPrefs(); if (c) updateChatPref(c, { pinned: !c.pinned }); });
$('chat-archive').addEventListener('click', () => { $('chat-dropdown').hidden = true; const c = currentChatWithPrefs(); if (c) updateChatPref(c, { archived: !c.archived }); });
$('chat-mute').addEventListener('click', () => { $('chat-dropdown').hidden = true; const c = currentChatWithPrefs(); if (c) updateChatPref(c, { muted: !c.muted }); });

function openChatSearch() {
  $('chat-search-bar').hidden = false;
  $('chat-search-input').focus();
}
function closeChatSearch() {
  const bar = $('chat-search-bar');
  if (bar) bar.hidden = true;
  const res = $('chat-search-results');
  if (res) { res.hidden = true; res.textContent = ''; }
  const input = $('chat-search-input');
  if (input) input.value = '';
}
$('btn-chat-search').addEventListener('click', openChatSearch);
$('chat-search-menu').addEventListener('click', () => { $('chat-dropdown').hidden = true; openChatSearch(); });
$('btn-close-chat-search').addEventListener('click', closeChatSearch);
let chatSearchTimer = null;
$('chat-search-input').addEventListener('input', () => {
  clearTimeout(chatSearchTimer);
  const q = $('chat-search-input').value.trim();
  chatSearchTimer = setTimeout(async () => {
    const box = $('chat-search-results');
    box.textContent = '';
    if (!q || !state.currentChat) { box.hidden = true; return; }
    try {
      const data = await api(`/api/chats/${state.currentChat.id}/search?q=${encodeURIComponent(q)}`);
      const msgs = data.messages || [];
      box.hidden = false;
      if (!msgs.length) { box.appendChild(el('p', 'muted small chat-search-empty', `"${q}" is chat me nahi mila.`)); return; }
      for (const m of msgs) {
        const row = el('button', 'chat-search-row'); row.type = 'button';
        row.appendChild(el('span', 'chat-search-body', m.body || 'Photo / voice note'));
        row.appendChild(el('span', 'chat-time', fmtTime(m.createdAt)));
        row.addEventListener('click', () => {
          const node = document.querySelector(`#messages .msg[data-message-id="${m.id}"]`);
          if (node) {
            node.scrollIntoView({ behavior: 'smooth', block: 'center' });
            node.classList.add('msg-highlight');
            setTimeout(() => node.classList.remove('msg-highlight'), 1600);
          } else alert('Ye purana message abhi screen par load nahi hai.');
        });
        box.appendChild(row);
      }
    } catch (e) {
      box.hidden = false;
      box.appendChild(el('p', 'muted small chat-search-empty', e.message));
    }
  }, 350);
});

// ---- chat photo attach
function clearChatPhoto() {
  state.pendingChatPhoto = null;
  const input = $('composer-input');
  if (input) input.placeholder = 'Message likho';
  const bar = $('chat-photo-preview');
  if (bar) bar.hidden = true;
  const img = $('chat-photo-preview-img');
  if (img) img.removeAttribute('src');
}
$('btn-attach-photo').addEventListener('click', () => $('chat-photo-file').click());
$('chat-photo-file').addEventListener('change', async () => {
  const file = $('chat-photo-file').files && $('chat-photo-file').files[0];
  $('chat-photo-file').value = '';
  if (!file) return;
  try {
    const dataUrl = await fileToStatusImageDataUrl(file);
    state.pendingChatPhoto = dataUrl;
    $('chat-photo-preview-img').src = dataUrl;
    $('chat-photo-preview').hidden = false;
    $('composer-input').placeholder = 'Caption likho (chaaho to)';
    $('composer-input').focus();
  } catch (e) { alert(e.message); }
});
$('btn-cancel-chat-photo').addEventListener('click', () => {
  clearChatPhoto();
  $('composer-input').placeholder = 'Message likho';
});

// ---- chat file attach (PDF/doc/zip/audio/video/photo/APK, progress ke saath)
function clearChatFile() {
  state.pendingChatFile = null;
  const bar = $('chat-file-preview');
  if (bar) bar.hidden = true;
  const prog = $('chat-file-progress');
  if (prog) prog.hidden = true;
  const fill = $('chat-file-progress-fill');
  if (fill) fill.style.width = '0';
  const input = $('composer-input');
  if (input && !state.pendingChatPhoto) input.placeholder = 'Message likho';
}
function uploadChatFile(chatId, pending, caption) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/chats/${chatId}/file`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    const prog = $('chat-file-progress');
    const fill = $('chat-file-progress-fill');
    if (prog) prog.hidden = false;
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && fill) {
        fill.style.width = `${Math.round((e.loaded / e.total) * 100)}%`;
      }
    });
    xhr.addEventListener('load', () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve(data);
      else reject(new Error(data.error || 'File nahi gayi. Dobara try karo.'));
    });
    xhr.addEventListener('error', () => reject(new Error('Net band ho gaya. File dobara bhejo.')));
    xhr.send(JSON.stringify({
      fileName: pending.file.name,
      media: pending.dataUrl.startsWith('data:;')
        ? pending.dataUrl.replace('data:;', 'data:application/octet-stream;') : pending.dataUrl,
      caption,
      replyToId: state.replyTo ? state.replyTo.id : undefined,
    }));
  });
}
$('btn-attach-file').addEventListener('click', () => {
  if (!state.fileSharingEnabled) { alert('Admin ne file bhejna band kiya hai.'); return; }
  $('chat-attach-file').click();
});
$('chat-attach-file').addEventListener('change', async () => {
  const file = $('chat-attach-file').files && $('chat-attach-file').files[0];
  $('chat-attach-file').value = '';
  if (!file) return;
  const maxMb = state.fileMaxMb || 25;
  if (file.size > maxMb * 1024 * 1024) {
    alert(`File bahut badi hai. ${maxMb} MB se chhoti file bhejo.`);
    return;
  }
  try {
    const dataUrl = await readFileAsDataUrl(file);
    state.pendingChatFile = { file, dataUrl };
    clearChatPhoto();
    $('chat-file-preview-text').textContent =
      `${file.name} · ${fmtFileSize(file.size)} — caption likhkar bhejo dabao.`;
    $('chat-file-preview').hidden = false;
    $('composer-input').placeholder = 'Caption likho (chaaho to)';
    $('composer-input').focus();
  } catch { alert('File padhi nahi gayi. Dobara chuno.'); }
});
$('btn-cancel-chat-file').addEventListener('click', clearChatFile);

// ---- voice note
async function startVoiceNote() {
  if (state.voiceRec) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    alert('Is browser me voice note record nahi ho sakta. Chrome me kholo.');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    alert('Mic ki permission nahi mili. Browser setting me permission do, phir dobara try karo.');
    return;
  }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
    .find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const rec = { recorder, stream, chunks: [], startedAt: Date.now(), cancelled: false, timer: null };
  state.voiceRec = rec;
  recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) rec.chunks.push(e.data); });
  recorder.addEventListener('stop', async () => {
    clearInterval(rec.timer);
    stream.getTracks().forEach((t) => t.stop());
    $('voice-record-bar').hidden = true;
    const durationSeconds = Math.max(1, Math.round((Date.now() - rec.startedAt) / 1000));
    state.voiceRec = null;
    if (rec.cancelled || !rec.chunks.length || !state.currentChat) return;
    const type = (recorder.mimeType || mime || 'audio/webm').split(';')[0];
    const blob = new Blob(rec.chunks, { type });
    if (blob.size > 8 * 1024 * 1024) { alert('Voice note bahut lamba ho gaya. Chhota record karo.'); return; }
    try {
      const media = await readFileAsDataUrl(blob);
      const data = await api(`/api/chats/${state.currentChat.id}/media`, {
        method: 'POST',
        body: { media, caption: '', durationSeconds, replyToId: state.replyTo ? state.replyTo.id : undefined },
      });
      clearComposerContext();
      if (data.message) upsertMessage(data.message);
      loadChats();
    } catch (e) { alert(e.message); }
  });
  recorder.start();
  $('voice-record-bar').hidden = false;
  $('voice-record-time').textContent = '0:00';
  rec.timer = setInterval(() => {
    $('voice-record-time').textContent = fmtDuration((Date.now() - rec.startedAt) / 1000);
    if (Date.now() - rec.startedAt > 5 * 60 * 1000) stopVoiceNote(false);
  }, 250);
}
function stopVoiceNote(cancelled) {
  const rec = state.voiceRec;
  if (!rec) return;
  rec.cancelled = cancelled;
  if (rec.recorder.state !== 'inactive') rec.recorder.stop();
}
$('btn-voice-note').addEventListener('click', startVoiceNote);
$('btn-cancel-voice').addEventListener('click', () => stopVoiceNote(true));
$('btn-send-voice').addEventListener('click', () => stopVoiceNote(false));

// ---- channels
function canCreateChannel() {
  return !!(state.me && (state.me.isAdmin || state.me.verified || (state.me.badge && state.me.badge !== 'none')));
}
async function loadChannels() {
  const btn = $('btn-create-channel');
  const note = $('channel-create-note');
  if (btn) btn.hidden = !canCreateChannel();
  if (note) note.hidden = canCreateChannel();
  try {
    const data = await api('/api/channels');
    state.channels = data.channels || [];
  } catch (e) {
    state.channels = [];
    const empty = $('channels-empty');
    if (empty) { empty.hidden = false; empty.textContent = e.message; }
    renderChannels();
    return;
  }
  renderChannels();
}
function channelAvatar(ch) {
  const av = el('div', 'avatar channel-avatar');
  av.appendChild(iconNode('megaphone'));
  return av;
}
function renderChannels() {
  const list = $('channel-list');
  if (!list) return;
  list.textContent = '';
  for (const ch of state.channels) {
    const row = el('button', 'chat-row channel-row'); row.type = 'button';
    row.appendChild(channelAvatar(ch));
    const main = el('div', 'chat-row-main');
    const top = el('div', 'chat-row-top');
    top.appendChild(nameNode(ch.name, ch.owner));
    if (ch.lastPost) top.appendChild(el('span', 'chat-time', fmtTime(ch.lastPost.createdAt)));
    main.appendChild(top);
    const subText = ch.lastPost && ch.lastPost.body
      ? ch.lastPost.body
      : (ch.description || `${fmtCount(ch.followerCount)} follower`);
    main.appendChild(el('div', 'chat-sub', `${fmtCount(ch.followerCount)} follower · ${subText}`));
    row.appendChild(main);
    if (ch.following) row.appendChild(el('span', 'following-badge', 'Following'));
    row.addEventListener('click', () => openChannel(ch.id));
    list.appendChild(row);
  }
  const empty = $('channels-empty');
  if (empty && state.channels.length) empty.hidden = true;
  else if (empty) { empty.hidden = false; empty.textContent = 'Abhi koi channel nahi hai.'; }
}
$('btn-create-channel').addEventListener('click', () => {
  openGenericSheet('Channel banao', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Broadcast channel: tum post karoge, follower padhenge.'));
    const nameLabel = el('label', '', 'Channel ka naam');
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 60; name.placeholder = 'Jaise: OpenTalk Updates';
    const descLabel = el('label', '', 'Description (chaaho to)');
    const desc = document.createElement('input');
    desc.type = 'text'; desc.maxLength = 200; desc.placeholder = 'Channel kis baare me hai';
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Channel banao'); save.type = 'button';
    save.addEventListener('click', async () => {
      if (!name.value.trim()) { err.textContent = 'Channel ka naam likho.'; return; }
      save.disabled = true;
      try {
        const data = await api('/api/channels', { method: 'POST', body: { name: name.value.trim(), description: desc.value.trim() } });
        close();
        await loadChannels();
        if (data.channel) openChannel(data.channel.id);
      } catch (e) { err.textContent = e.message; save.disabled = false; }
    });
    body.append(nameLabel, name, descLabel, desc, err, save);
  });
});
async function openChannel(id) {
  const screen = $('channel-screen');
  const body = $('channel-body');
  screen.hidden = false;
  body.textContent = '';
  body.appendChild(el('p', 'empty muted', 'Channel khul raha hai…'));
  try {
    const data = await api(`/api/channels/${id}`);
    state.currentChannel = data.channel;
    renderChannel(data.channel, data.posts || []);
  } catch (e) {
    body.textContent = '';
    body.appendChild(el('p', 'empty muted', e.message));
  }
}
function renderChannel(ch, posts) {
  const body = $('channel-body');
  body.textContent = '';
  setNameWithBadge($('channel-head-name'), ch.name, ch.owner);
  const head = el('div', 'channel-head');
  head.appendChild(channelAvatar(ch));
  const headText = el('div', 'chat-row-main');
  headText.appendChild(nameNode(ch.name, ch.owner, 'profile-name'));
  headText.appendChild(el('p', 'muted small', `${fmtCount(ch.followerCount)} follower${ch.owner ? ` · @${ch.owner.username}` : ''}`));
  if (ch.description) headText.appendChild(el('p', 'profile-bio', ch.description));
  head.appendChild(headText);
  body.appendChild(head);

  const actions = el('div', 'profile-actions');
  if (!ch.mine) {
    const follow = el('button', `btn small-btn ${ch.following ? 'ghost' : 'primary'}`, ch.following ? 'Following' : 'Follow karo');
    follow.type = 'button';
    follow.addEventListener('click', async () => {
      follow.disabled = true;
      try {
        if (ch.following) await api(`/api/channels/${ch.id}/follow`, { method: 'DELETE' });
        else await api(`/api/channels/${ch.id}/follow`, { method: 'POST' });
        openChannel(ch.id);
        loadChannels();
      } catch (e) { alert(e.message); follow.disabled = false; }
    });
    actions.appendChild(follow);
  } else {
    const del = el('button', 'btn ghost small-btn', 'Channel hatao'); del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm('Ye channel aur iski saari post hat jayengi. Pakka?')) return;
      try {
        await api(`/api/channels/${ch.id}`, { method: 'DELETE' });
        $('channel-screen').hidden = true;
        loadChannels();
      } catch (e) { alert(e.message); }
    });
    actions.appendChild(del);
  }
  body.appendChild(actions);

  if (ch.mine) {
    const form = el('div', 'channel-post-form');
    const input = document.createElement('textarea');
    input.maxLength = 2000; input.rows = 3; input.placeholder = 'Channel par update likho…';
    input.className = 'channel-post-input';
    const file = document.createElement('input');
    file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    let pendingPhoto = null;
    const photoBtn = el('button', 'btn ghost small-btn icon-label'); photoBtn.type = 'button';
    photoBtn.append(iconNode('image'), el('span', '', 'Photo jodo'));
    const preview = document.createElement('img');
    preview.className = 'post-preview'; preview.alt = 'Channel post photo'; preview.hidden = true;
    photoBtn.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0]; file.value = '';
      if (!f) return;
      try {
        pendingPhoto = await fileToStatusImageDataUrl(f);
        preview.src = pendingPhoto; preview.hidden = false;
      } catch (e) { alert(e.message); }
    });
    const postBtn = el('button', 'btn primary small-btn', 'Post karo'); postBtn.type = 'button';
    postBtn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text && !pendingPhoto) { alert('Kuch likho ya photo jodo.'); return; }
      postBtn.disabled = true;
      try {
        await api(`/api/channels/${ch.id}/posts`, { method: 'POST', body: { body: text, media: pendingPhoto || undefined } });
        openChannel(ch.id);
        loadChannels();
      } catch (e) { alert(e.message); postBtn.disabled = false; }
    });
    const btnRow = el('div', 'channel-post-btns');
    btnRow.append(photoBtn, postBtn);
    form.append(input, preview, file, btnRow);
    body.appendChild(form);
  }

  const list = el('div', 'channel-posts');
  if (!posts.length) list.appendChild(el('p', 'empty muted', 'Abhi is channel par koi post nahi hai.'));
  for (const post of posts) {
    const card = el('article', 'channel-post-card');
    const meta = el('p', 'muted small channel-post-meta');
    if (post.author) meta.appendChild(nameNode(`@${post.author.username}`, post.author, 'channel-post-author'));
    else meta.appendChild(el('span', '', ch.name));
    meta.appendChild(document.createTextNode(` · ${fmtTime(post.createdAt)}`));
    card.appendChild(meta);
    if (post.mediaUrl) {
      const img = document.createElement('img');
      img.src = post.mediaUrl; img.alt = post.body || 'Channel photo'; img.loading = 'lazy';
      img.className = 'channel-post-media';
      card.appendChild(img);
      const dl = el('button', 'btn ghost small-btn icon-label channel-post-download');
      dl.type = 'button';
      dl.append(iconNode('download'), el('span', '', 'Photo download karo'));
      dl.addEventListener('click', () => downloadMedia(post.mediaUrl, `channel-post-${post.id}`));
      card.appendChild(dl);
    }
    if (post.body) card.appendChild(el('p', 'channel-post-body', post.body));
    list.appendChild(card);
  }
  body.appendChild(list);
}
$('btn-close-channel').addEventListener('click', () => { $('channel-screen').hidden = true; });



// ---------------------------------------------------------------- micro-polish bundle
let splashHidden = false;
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  const splash = $('splash');
  if (!splash) return;
  setTimeout(() => {
    splash.classList.add('splash-hide');
    setTimeout(() => splash.remove(), 450);
  }, 350);
}
setTimeout(hideSplash, 6000); // network atke to bhi splash hamesha na ruke

function skeletonBlock(cls) { return el('div', `skeleton ${cls || ''}`); }
function skeletonRows(n) {
  const wrap = el('div', 'skeleton-list');
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < n; i += 1) {
    const row = el('div', 'skeleton-row');
    const main = el('div', 'skeleton-main');
    main.append(skeletonBlock('sk-line sk-w60'), skeletonBlock('sk-line sk-w40'));
    row.append(skeletonBlock('sk-avatar'), main);
    wrap.appendChild(row);
  }
  return wrap;
}
function skeletonFeed() {
  const wrap = el('div', 'skeleton-feed');
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 2; i += 1) {
    const card = el('div', 'skeleton-post');
    const head = el('div', 'skeleton-row');
    const main = el('div', 'skeleton-main');
    main.append(skeletonBlock('sk-line sk-w40'), skeletonBlock('sk-line sk-w60'));
    head.append(skeletonBlock('sk-avatar sk-avatar-sm'), main);
    card.append(head, skeletonBlock('sk-media'), skeletonBlock('sk-line sk-w80'), skeletonBlock('sk-line sk-w60'));
    wrap.appendChild(card);
  }
  return wrap;
}
function skeletonProfile() {
  const wrap = el('div', 'skeleton-profile');
  wrap.setAttribute('aria-hidden', 'true');
  const head = el('div', 'skeleton-row');
  const main = el('div', 'skeleton-main');
  main.append(skeletonBlock('sk-line sk-w80'), skeletonBlock('sk-line sk-w60'));
  head.append(skeletonBlock('sk-avatar sk-avatar-lg'), main);
  const grid = el('div', 'skeleton-grid');
  for (let i = 0; i < 6; i += 1) grid.appendChild(skeletonBlock('sk-cell'));
  wrap.append(head, skeletonBlock('sk-line sk-w40'), grid);
  return wrap;
}

function fmtRelative(ts) {
  const diff = Date.now() - new Date(ts).getTime();
  if (!Number.isFinite(diff) || diff < 0) return fmtTime(ts);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'abhi';
  if (min < 60) return `${min} minute pehle`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ghante pehle`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} din pehle`;
  return fmtTime(ts);
}

// Caption/comment me #hashtag aur @mention rang + tap (XSS-safe textContent)
function richTextNode(text) {
  const wrap = el('span', 'rich-text');
  const parts = String(text || '').split(/([#@][A-Za-z0-9_]+)/g);
  for (const part of parts) {
    if (/^#[A-Za-z0-9_]+$/.test(part)) {
      const b = el('button', 'rich-tag', part); b.type = 'button';
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        document.querySelector('[data-tab="updates"]').click();
        $('explore-search').value = part;
        state.exploreQuery = part;
        setFeedMode('explore');
      });
      wrap.appendChild(b);
    } else if (/^@[A-Za-z0-9_]{3,20}$/.test(part)) {
      const b = el('button', 'rich-mention', part); b.type = 'button';
      b.addEventListener('click', (e) => { e.stopPropagation(); openProfile(part.slice(1)); });
      wrap.appendChild(b);
    } else if (part) wrap.appendChild(document.createTextNode(part));
  }
  return wrap;
}

// Video tap mute/unmute + nishan
function enhanceVideoMute(video, wrap) {
  video.muted = true;
  wrap.classList.add('video-mute-wrap');
  const badge = el('button', 'video-mute-badge'); badge.type = 'button';
  const sync = () => {
    badge.textContent = '';
    badge.appendChild(iconNode(video.muted ? 'bell-off' : 'speaker'));
    badge.setAttribute('aria-label', video.muted ? 'Awaaz chalu karo' : 'Mute karo');
    badge.title = video.muted ? 'Mute hai — tap karke awaaz chalu karo' : 'Awaaz chalu hai — tap karke mute karo';
  };
  badge.addEventListener('click', (e) => {
    e.stopPropagation();
    video.muted = !video.muted;
    if (!video.muted && video.paused) video.play().catch(() => {});
    sync();
  });
  video.addEventListener('volumechange', sync);
  sync();
  wrap.appendChild(badge);
}

// Pull-to-refresh (feed)
(function initPullRefresh() {
  const pane = $('pane-updates');
  const scroller = document.querySelector('.tab-panes');
  const indicator = $('pull-refresh');
  if (!pane || !scroller || !indicator) return;
  let startY = null; let pulling = false;
  pane.addEventListener('touchstart', (e) => {
    if (scroller.scrollTop <= 0 && !$('pane-updates').hidden) {
      startY = e.touches[0].clientY; pulling = false;
    } else startY = null;
  }, { passive: true });
  pane.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    const dy = e.touches[0].clientY - startY;
    if (dy > 24 && scroller.scrollTop <= 0) {
      pulling = dy > 72;
      indicator.hidden = false;
      indicator.textContent = pulling ? 'Chhodo, refresh hoga' : 'Neeche kheecho, refresh hoga…';
      indicator.style.transform = `translateY(${Math.min(44, dy / 2.4)}px)`;
    }
  }, { passive: true });
  const end = async () => {
    if (startY == null) return;
    const should = pulling;
    startY = null; pulling = false;
    if (!should) { indicator.hidden = true; indicator.style.transform = ''; return; }
    indicator.textContent = 'Refresh ho raha hai…';
    try { await Promise.all([loadFeed(true), loadStatuses()]); }
    finally {
      setTimeout(() => { indicator.hidden = true; indicator.style.transform = ''; }, 350);
    }
  };
  pane.addEventListener('touchend', end);
  pane.addEventListener('touchcancel', end);
})();

// Story viewer swipe: baayein = agla user, daayein = pichhla user
function swipeStatusUser(delta) {
  const viewer = state.statusViewer;
  if (!viewer || !viewer.items.length) return;
  const groups = [];
  const mine = myStatuses();
  if (mine.length) groups.push(mine);
  groups.push(...statusGroups());
  const currentKey = viewer.items[0].mine ? 'me' : viewer.items[0].userId;
  const idx = groups.findIndex((g) => (g[0].mine ? 'me' : g[0].userId) === currentKey);
  const next = groups[idx + delta];
  if (next) openStatusViewer(next);
  else if (delta > 0) closeStatusViewer();
}
(function initStorySwipe() {
  const viewerEl = $('status-viewer');
  let startX = null; let startY = null;
  viewerEl.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, form, .status-sticker, button.status-viewer-icon')) { startX = null; return; }
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
  }, { passive: true });
  viewerEl.addEventListener('touchend', (e) => {
    if (startX == null) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    startX = null;
    if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const suppress = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      viewerEl.addEventListener('click', suppress, { capture: true, once: true });
      setTimeout(() => viewerEl.removeEventListener('click', suppress, { capture: true }), 400);
      swipeStatusUser(dx < 0 ? 1 : -1);
    }
  }, { passive: true });
})();

// Onboarding: pehli baar profile ke baad dost dhundho / follow sujhav
function maybeShowOnboarding() {
  if (localStorage.getItem('ot-onboarded') === '1') return;
  setTimeout(openOnboarding, 600);
}
function finishOnboarding(close) {
  localStorage.setItem('ot-onboarded', '1');
  if (close) close();
}
async function openOnboarding() {
  openGenericSheet('Dost dhundho, follow karo', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Jinhe follow karoge unki post aur status tumhari feed me aayegi. Baad me bhi dhundh sakte ho — abhi skip bhi kar sakte ho.'));
    const search = document.createElement('input');
    search.type = 'search'; search.placeholder = '@username ya naam dhundho';
    search.setAttribute('aria-label', 'Dost dhundho');
    const results = el('div', 'onboarding-list');
    const suggestTitle = el('h3', 'section-title', 'Sujhav');
    const suggestions = el('div', 'onboarding-list');
    suggestions.appendChild(skeletonRows(3));
    let timer = null;
    const renderUsers = (box, users) => {
      box.textContent = '';
      const list = (users || []).filter((u) => !u.mine && u.username !== (state.me && state.me.username));
      if (!list.length) { box.appendChild(el('p', 'muted small', 'Abhi koi sujhav nahi mila. @username se dost ko dhundho.')); return; }
      for (const u of list.slice(0, 12)) {
        const row = el('div', 'follow-row');
        const main = el('button', 'follow-row-main'); main.type = 'button';
        main.appendChild(avatarNode(u.name, u.username, u.online, u.avatar, u));
        const text = el('span', 'chat-row-main');
        text.appendChild(nameNode(u.name || `@${u.username}`, u));
        text.appendChild(el('span', 'chat-sub', `@${u.username}`));
        main.appendChild(text);
        main.addEventListener('click', () => { finishOnboarding(close); openProfile(u.username); });
        row.append(main, followButton(u));
        box.appendChild(row);
      }
    };
    search.addEventListener('input', () => {
      clearTimeout(timer);
      const q = search.value.trim().replace(/^@/, '');
      timer = setTimeout(async () => {
        if (!q) { results.textContent = ''; return; }
        try {
          const data = await api(`/api/users/search?q=${encodeURIComponent(q)}`);
          renderUsers(results, data.users);
        } catch { results.textContent = ''; }
      }, 300);
    });
    const actions = el('div', 'onboarding-actions');
    const skip = el('button', 'btn ghost small-btn', 'Skip karo'); skip.type = 'button';
    skip.addEventListener('click', () => finishOnboarding(close));
    const done = el('button', 'btn primary small-btn', 'Shuru karo'); done.type = 'button';
    done.addEventListener('click', () => { finishOnboarding(close); loadFeed(true); loadStatuses(); });
    actions.append(skip, done);
    body.append(search, results, suggestTitle, suggestions, actions);
    // Sujhav: explore post ke author (asli log, fake nahi)
    api('/api/explore?limit=30&offset=0&q=')
      .then((data) => {
        const seen = new Map();
        for (const post of data.posts || []) {
          if (post.author && !seen.has(post.author.username)) {
            seen.set(post.author.username, { ...post.author, isFollowing: post.authorFollowing });
          }
        }
        renderUsers(suggestions, [...seen.values()]);
      })
      .catch(() => renderUsers(suggestions, []));
  });
}



// ---------------------------------------------------------------- reels + site status
state.reels = [];
state.reelsMuted = true;
state.reelObserver = null;
state.reelsMode = 'youtube'; // 'youtube' | 'instagram' (purani profile reel alag viewer me)
state.igEmbeds = [];
state.igLoadedAt = 0;
state.igScriptPromise = null;
state.ytShorts = [];
state.ytShortsLoadedAt = 0;
state.ytShortsMuted = true;
state.ytCategory = 'mix'; // filter screen nahi — seedha mix feed (comedy 40% andar ka niyam)
state.ytSearchQuery = '';
state.ytSearchSuggestions = [];
state.ytSearchTimer = null;
state.ytObserver = null;
state.ytView = 'home'; // 'home' | 'shorts' | 'watch' | 'channel' | 'search'
state.ytHomeCategory = 'mix';
state.ytWatchVideo = null;

function pauseAllReels() {
  document.querySelectorAll('#reel-feed video').forEach((v) => v.pause());
  unloadYtShorts();
}
function unloadYtShorts(exceptItem) {
  document.querySelectorAll('#yt-shorts-feed .yt-short-iframe').forEach((frame) => {
    if (exceptItem && exceptItem.contains(frame)) return;
    frame.removeAttribute('src');
    frame.hidden = true;
    const item = frame.closest('.yt-short-item');
    if (item) item.dataset.playing = '';
  });
}
async function loadReels() {
  // Reels tab: YouTube wali poori jagah (home/Shorts/watch/channel/
  // search) ya Instagram embed — sab OpenTalk ke andar.
  if (state.reelsMode === 'instagram') return loadIgEmbeds();
  if (state.ytView === 'shorts') return loadYtShorts();
  if (['watch', 'channel', 'search'].includes(state.ytView)
      && $('yt-home').children.length) return undefined;
  return loadYtHome();
}

// Shorts search: title/channel/category se, guest bhi khoj sakta hai.
function renderShortsSearchSuggestions(box, suggestions) {
  box.textContent = '';
  for (const s of suggestions || []) {
    const chip = el('button', 'shorts-search-chip', `${s.label} (${s.count})`);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      $('shorts-search-input').value = s.id;
      $('shorts-search-bar').hidden = false;
      state.ytSearchQuery = s.id;
      openYtSearch(s.id);
    });
    box.appendChild(chip);
  }
}
function openShortsSearch() {
  if (state.reelsMode !== 'youtube') setReelsMode('youtube', false);
  $('shorts-search-bar').hidden = false;
  renderShortsSearchSuggestions($('shorts-search-suggestions'), state.ytSearchSuggestions);
  setTimeout(() => $('shorts-search-input').focus(), 30);
}
function clearShortsSearch(reload = true) {
  state.ytSearchQuery = '';
  $('shorts-search-input').value = '';
  $('btn-shorts-search-clear').hidden = true;
  $('shorts-search-bar').hidden = true;
  if (reload && state.reelsMode === 'youtube') setYtView('home');
}
function runShortsSearch() {
  const q = $('shorts-search-input').value.trim().slice(0, 80);
  $('btn-shorts-search-clear').hidden = !q;
  if (!q) { clearShortsSearch(); return; }
  if (q.length < 2) { showToast('Kam se kam 2 akshar likho.'); return; }
  state.ytSearchQuery = q;
  openYtSearch(q);
}
$('btn-shorts-search').addEventListener('click', openShortsSearch);
$('shorts-search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  clearTimeout(state.ytSearchTimer);
  runShortsSearch();
});
$('shorts-search-input').addEventListener('input', () => {
  $('btn-shorts-search-clear').hidden = !$('shorts-search-input').value.trim();
  clearTimeout(state.ytSearchTimer);
  state.ytSearchTimer = setTimeout(runShortsSearch, 450);
});
$('btn-shorts-search-clear').addEventListener('click', () => clearShortsSearch());
function renderLegacyReels() {
  const feed = $('reel-feed');
  feed.textContent = '';
  for (const reel of state.reels) feed.appendChild(reelNode(reel));
  observeReels();
}
function observeReels() {
  if (state.reelObserver) state.reelObserver.disconnect();
  const feed = $('reel-feed');
  state.reelObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const video = entry.target.querySelector('video');
      if (!video) continue;
      if (entry.isIntersecting && entry.intersectionRatio >= 0.6 && !$('pane-reels').hidden && !feed.hidden) {
        video.muted = state.reelsMuted;
        video.play().catch(() => {});
      } else video.pause();
    }
  }, { root: feed, threshold: [0.6] });
  feed.querySelectorAll('.reel-item').forEach((item) => state.reelObserver.observe(item));
}

// ---------------------------------------------------------------- YouTube Shorts
// Sirf YouTube ka official embed player chalta hai — download/copy nahi,
// view asal channel ko jata hai. Dikhne wale Short ka hi iframe load hota hai.
function setReelsMode(mode, load = true) {
  state.reelsMode = mode === 'instagram' ? 'instagram' : 'youtube';
  for (const m of ['youtube', 'instagram']) {
    const btn = $(`reels-mode-${m}`);
    btn.classList.toggle('active', m === state.reelsMode);
    btn.setAttribute('aria-selected', String(m === state.reelsMode));
  }
  document.querySelectorAll('#reel-feed video').forEach((v) => v.pause());
  $('reel-feed').hidden = true;
  $('yt-shorts-feed').hidden = state.reelsMode !== 'youtube' || state.ytView !== 'shorts';
  $('yt-home').hidden = state.reelsMode !== 'youtube' || state.ytView === 'shorts';
  $('yt-subnav').hidden = state.reelsMode !== 'youtube';
  $('ig-feed').hidden = state.reelsMode !== 'instagram';
  $('btn-shorts-search').hidden = state.reelsMode !== 'youtube';
  if (state.reelsMode !== 'youtube') $('shorts-search-bar').hidden = true;
  if (state.reelsMode !== 'youtube') { unloadYtShorts(); $('yt-shorts-empty').hidden = true; }
  if (state.reelsMode !== 'instagram') $('ig-empty').hidden = true;
  if (load) loadReels();
}
$('reels-mode-youtube').addEventListener('click', () => setReelsMode('youtube'));
$('reels-mode-instagram').addEventListener('click', () => setReelsMode('instagram'));

async function loadYtShorts() {
  state.ytView = 'shorts';
  syncYtViewUi();
  const pendingShort = sessionStorage.getItem('ot-pending-short');
  if (pendingShort && !state.ytSearchQuery) {
    sessionStorage.removeItem('ot-pending-short');
    state.ytSearchQuery = pendingShort;
    $('shorts-search-input').value = pendingShort;
    $('shorts-search-bar').hidden = false;
    $('btn-shorts-search-clear').hidden = false;
    history.replaceState(null, '', location.pathname);
  }
  const feed = $('yt-shorts-feed');
  // Har baar khulne par nayi list + alag kram (shuffle), taaki wahi
  // video baar-baar na aaye aur scroll par nayi-nayi milti rahein.
  feed.textContent = '';
  feed.appendChild(skeletonFeed());
  $('yt-shorts-empty').hidden = true;
  try {
    const params = new URLSearchParams({ category: state.ytCategory || 'mix' });
    if (state.ytSearchQuery) params.set('q', state.ytSearchQuery);
    const data = await api(`/api/youtube-shorts?${params.toString()}`);
    state.ytShorts = data.shorts || [];
    state.ytSearchSuggestions = data.suggestions || state.ytSearchSuggestions;
    state.ytShortsLoadedAt = Date.now();
    renderYtShorts();
  } catch (e) {
    feed.textContent = '';
    $('yt-shorts-empty').hidden = false;
    $('yt-shorts-empty-title').textContent = e.message;
    $('yt-shorts-empty-text').textContent = 'Thodi der baad phir koshish karo.';
    $('yt-shorts-empty-suggestions').textContent = '';
  }
}
function ytEmbedSrc(short) {
  const params = new URLSearchParams({
    autoplay: '1',
    mute: state.ytShortsMuted ? '1' : '0',
    playsinline: '1',
    controls: '1',
    rel: '0',
    loop: '1',
    playlist: short.videoId,
  });
  return `${short.embedUrl}?${params.toString()}`;
}
function renderYtShorts() {
  const feed = $('yt-shorts-feed');
  feed.textContent = '';
  $('yt-shorts-empty').hidden = state.ytShorts.length > 0;
  if (!state.ytShorts.length) {
    if (state.ytSearchQuery) {
      $('yt-shorts-empty-title').textContent = `“${state.ytSearchQuery}” se koi Short nahi mili`;
      $('yt-shorts-empty-text').textContent = 'Doosra shabd likho, ya neeche wale sujhav chuno:';
      renderShortsSearchSuggestions($('yt-shorts-empty-suggestions'), state.ytSearchSuggestions);
    } else {
      $('yt-shorts-empty-title').textContent = 'Abhi koi YouTube Short nahi hai';
      $('yt-shorts-empty-text').textContent = 'Taaza Shorts khud aate rahenge, yahan official YouTube player me chalenge.';
      $('yt-shorts-empty-suggestions').textContent = '';
    }
  }
  renderShortsSearchSuggestions($('shorts-search-suggestions'), state.ytSearchSuggestions);
  for (const short of state.ytShorts) feed.appendChild(ytShortNode(short));
  observeYtShorts();
}
function observeYtShorts() {
  if (state.ytObserver) state.ytObserver.disconnect();
  const feed = $('yt-shorts-feed');
  state.ytObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const item = entry.target;
      const frame = item.querySelector('.yt-short-iframe');
      if (!frame) continue;
      if (entry.isIntersecting && entry.intersectionRatio >= 0.6
          && !$('pane-reels').hidden && state.reelsMode === 'youtube') {
        if (item.dataset.playing !== '1') {
          unloadYtShorts(item);
          const short = state.ytShorts.find((x) => String(x.id) === item.dataset.shortId);
          if (short) {
            frame.src = ytEmbedSrc(short);
            frame.hidden = false;
            item.dataset.playing = '1';
          }
        }
      } else if (item.dataset.playing === '1') {
        frame.removeAttribute('src');
        frame.hidden = true;
        item.dataset.playing = '';
      }
    }
  }, { root: feed, threshold: [0.6] });
  feed.querySelectorAll('.yt-short-item').forEach((item) => state.ytObserver.observe(item));
}
function embedActionRail(context, shareUrl, shareTitle) {
  const actions = el('div', 'yt-short-actions embed-actions');
  const defs = [
    ['like', 'heart', 'Like'],
    ['comment', 'comment', 'Comment'],
    ['save', 'bookmark', 'Save'],
    ['share', 'send', 'Share'],
  ];
  for (const [action, icon, label] of defs) {
    const wrap = el('div', 'yt-short-action');
    const btn = el('button', 'yt-short-action-btn');
    btn.type = 'button';
    btn.dataset.role = `embed-${action}`;
    btn.setAttribute('aria-label', label);
    btn.appendChild(iconNode(icon));
    btn.addEventListener('click', async () => {
      if (requireLoginFor(action, context)) return;
      if (action === 'share') {
        try {
          if (navigator.share) await navigator.share({ title: shareTitle, url: shareUrl });
          else {
            await navigator.clipboard.writeText(shareUrl);
            showToast('Link copy ho gaya.');
          }
        } catch { /* user ne share band kiya */ }
        return;
      }
      showToast('Ye official player me chalta hai — like/comment wahi hoga.');
    });
    wrap.append(btn, el('span', 'yt-short-action-label', label));
    actions.appendChild(wrap);
  }
  return actions;
}

// Screenshot jaisa neeche ka hissa: gol DP, @id, safed Subscribe/Follow
// button aur ek line title. DP ke liye asal photo na ho to naam ka pehla
// akshar dikhta hai — nakli photo/ginti nahi banti.
function embedCreatorBar({ handle, name, url, actionLabel, title,
  onCreator = null, onAction = null, onTitle = null, actionText = '' }) {
  const clean = String(handle || '').trim();
  const displayHandle = clean ? (clean.startsWith('@') ? clean : `@${clean}`) : '';
  const bottom = el('div', 'embed-creator-bottom');
  const row = el('div', 'embed-creator-row');
  const avatar = el(onCreator ? 'button' : 'span', 'embed-creator-avatar',
    initials(name, clean.replace(/^@/, '')));
  if (onCreator) {
    avatar.type = 'button';
    avatar.setAttribute('aria-label', `${displayHandle || name} ka channel OpenTalk me dekho`);
    avatar.addEventListener('click', onCreator);
  } else {
    avatar.setAttribute('aria-hidden', 'true');
  }
  row.appendChild(avatar);
  if (onCreator && (displayHandle || name)) {
    // YouTube Shorts: channel tap OpenTalk ke andar hi usi channel ki
    // Shorts kholta hai — YouTube app/site par redirect kabhi nahi.
    const idBtn = el('button', 'embed-creator-id', displayHandle || name);
    idBtn.type = 'button';
    idBtn.setAttribute('aria-label', `${displayHandle || name} ka channel OpenTalk me dekho`);
    idBtn.addEventListener('click', onCreator);
    row.appendChild(idBtn);
    const action = el('button', 'embed-subscribe-btn', actionText || actionLabel);
    action.type = 'button';
    action.addEventListener('click', () => { if (onAction) onAction(action); });
    row.appendChild(action);
  } else if (displayHandle && url) {
    const idLink = el('a', 'embed-creator-id', displayHandle);
    idLink.href = url;
    idLink.target = '_blank';
    idLink.rel = 'noopener noreferrer';
    idLink.setAttribute('aria-label', `${displayHandle} ka channel kholo`);
    row.appendChild(idLink);
    const action = el('a', 'embed-subscribe-btn', actionLabel);
    action.href = url;
    action.target = '_blank';
    action.rel = 'noopener noreferrer';
    row.appendChild(action);
  } else if (name) {
    row.appendChild(el('span', 'embed-creator-id', name));
  }
  bottom.appendChild(row);
  if (title && onTitle) {
    const titleBtn = el('button', 'embed-creator-title', title);
    titleBtn.type = 'button';
    titleBtn.addEventListener('click', onTitle);
    bottom.appendChild(titleBtn);
  } else if (title) {
    bottom.appendChild(el('p', 'embed-creator-title', title));
  }
  const progress = el('div', 'embed-progress');
  progress.setAttribute('aria-hidden', 'true');
  progress.appendChild(el('span', 'embed-progress-fill'));
  bottom.appendChild(progress);
  return bottom;
}
function ytShortNode(short) {
  const item = el('article', 'reel-item yt-short-item');
  item.dataset.shortId = short.id;
  item.dataset.videoId = short.videoId;

  const wrap = el('div', 'yt-short-frame-wrap');
  const thumb = document.createElement('img');
  thumb.className = 'yt-short-thumb';
  thumb.src = short.thumbnailUrl;
  thumb.alt = short.title || 'YouTube Short';
  thumb.loading = 'lazy';
  wrap.appendChild(thumb);
  const frame = document.createElement('iframe');
  frame.className = 'yt-short-iframe';
  frame.title = short.title || 'YouTube Short';
  frame.hidden = true;
  frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  wrap.appendChild(frame);
  item.appendChild(wrap);
  // YouTube Shorts ka har tap OpenTalk ke andar rahega: channel tap par
  // andar hi usi channel ki Shorts search, Subscribe andar ki pasand,
  // title tap par wahi Short andar phir chale, share par OpenTalk ka
  // apna link. Asal YouTube link data me rehta hai (admin/attribution),
  // aam user ko YouTube app/site par kabhi nahi bhejte.
  const subKey = String(short.channelHandle || short.channelName || '').toLowerCase();
  const readSubs = () => {
    try { return JSON.parse(localStorage.getItem('opentalk-yt-subs') || '[]'); }
    catch { return []; }
  };
  item.appendChild(embedCreatorBar({
    handle: short.channelHandle, name: short.channelName, url: '',
    actionLabel: 'Subscribe', title: short.title,
    actionText: subKey && readSubs().includes(subKey) ? 'Subscribed' : 'Subscribe',
    onCreator: () => openYtChannel(short),
    onAction: (btn) => {
      if (!subKey) return;
      const subs = readSubs();
      const at = subs.indexOf(subKey);
      if (at >= 0) subs.splice(at, 1); else subs.push(subKey);
      try { localStorage.setItem('opentalk-yt-subs', JSON.stringify(subs)); } catch { /* ignore */ }
      btn.textContent = at >= 0 ? 'Subscribe' : 'Subscribed';
      showToast(at >= 0 ? 'Subscribe hata diya.' : 'Subscribe ho gaya — OpenTalk me hi rahega.');
    },
    onTitle: () => {
      item.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (item.dataset.playing === '1') frame.src = ytEmbedSrc(short);
    },
  }));

  const actions = embedActionRail(
    { mode: 'youtube', shortId: short.id, videoId: short.videoId },
    `${location.origin}/?shorts=${encodeURIComponent(short.videoId)}`,
    short.title || 'YouTube Short');
  const soundWrap = el('div', 'yt-short-action');
  const soundBtn = el('button', 'yt-short-action-btn');
  soundBtn.appendChild(iconNode(state.ytShortsMuted ? 'bell-off' : 'speaker'));
  soundBtn.type = 'button';
  soundBtn.setAttribute('aria-label', 'Awaaz chalu ya band karo');
  const soundLabel = el('span', 'yt-short-action-label', state.ytShortsMuted ? 'Awaaz chalu' : 'Mute karo');
  soundBtn.addEventListener('click', () => {
    state.ytShortsMuted = !state.ytShortsMuted;
    document.querySelectorAll('#yt-shorts-feed .yt-short-action-btn[data-role="yt-sound"]')
      .forEach((b) => setIcon(b, state.ytShortsMuted ? 'bell-off' : 'speaker'));
    document.querySelectorAll('#yt-shorts-feed .yt-short-action-label[data-role="yt-sound-label"]')
      .forEach((b) => { b.textContent = state.ytShortsMuted ? 'Awaaz chalu' : 'Mute karo'; });
    if (item.dataset.playing === '1') frame.src = ytEmbedSrc(short);
  });
  soundBtn.dataset.role = 'yt-sound';
  soundLabel.dataset.role = 'yt-sound-label';
  soundWrap.append(soundBtn, soundLabel);

  actions.append(soundWrap);
  item.appendChild(actions);

  return item;
}



// ---------------------------------------------------------------- YouTube home/watch/channel/search
// Poori YouTube-jaisi jagah OpenTalk ke andar: home par lambi video +
// Shorts kataar, tap par andar hi original YouTube player, channel page
// aur search bhi andar. youtube.com iframe me nahi dal sakte (YouTube
// rokta hai), isliye ye apni jagah hai — nakli YouTube nahi, video
// YouTube se aati hain aur official player me chalti hain.
function syncYtViewUi() {
  const yt = state.reelsMode === 'youtube';
  $('yt-home').hidden = !yt || state.ytView === 'shorts';
  $('yt-shorts-feed').hidden = !yt || state.ytView !== 'shorts';
  $('yt-subnav').hidden = !yt;
  for (const v of ['home', 'shorts']) {
    const btn = $(`yt-view-${v}`);
    const active = state.ytView === v
      || (v === 'home' && ['watch', 'channel', 'search'].includes(state.ytView));
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  if (state.ytView !== 'shorts') { unloadYtShorts(); $('yt-shorts-empty').hidden = true; }
  if (state.ytView !== 'watch') {
    const frame = document.querySelector('#yt-home .yt-watch-iframe');
    if (frame) frame.removeAttribute('src');
  }
}
function setYtView(view) {
  state.ytView = view;
  if (state.reelsMode !== 'youtube') setReelsMode('youtube', false);
  syncYtViewUi();
  if (view === 'home') loadYtHome();
  else if (view === 'shorts') loadYtShorts();
}
$('yt-view-home').addEventListener('click', () => setYtView('home'));
$('yt-view-shorts').addEventListener('click', () => setYtView('shorts'));
function ytTimeAgo(publishedAt) {
  const pub = Number(publishedAt) || 0;
  if (!pub) return '';
  const mins = Math.max(1, Math.round((Date.now() - pub) / 60000));
  if (mins < 60) return `${mins} minute pehle`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ghante pehle`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} din pehle`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} mahine pehle`;
  return `${Math.round(months / 12)} saal pehle`;
}
function ytSubKey(video) {
  return String(video.channelHandle || video.channelId || video.channelName || '')
    .toLowerCase();
}
function ytReadSubs() {
  try { return JSON.parse(localStorage.getItem('opentalk-yt-subs') || '[]'); }
  catch { return []; }
}
function ytSubscribeBtn(video) {
  const key = ytSubKey(video);
  const btn = el('button', 'yt-subscribe-btn',
    key && ytReadSubs().includes(key) ? 'Subscribed' : 'Subscribe');
  btn.type = 'button';
  btn.addEventListener('click', () => {
    if (!key) return;
    const subs = ytReadSubs();
    const at = subs.indexOf(key);
    if (at >= 0) subs.splice(at, 1); else subs.push(key);
    try { localStorage.setItem('opentalk-yt-subs', JSON.stringify(subs)); } catch { /* ignore */ }
    btn.textContent = at >= 0 ? 'Subscribe' : 'Subscribed';
    showToast(at >= 0 ? 'Subscribe hata diya.' : 'Subscribe ho gaya — OpenTalk me hi rahega.');
  });
  return btn;
}
function ytChannelBtn(video, className) {
  const btn = el('button', className,
    video.channelHandle || video.channelName || 'Channel');
  btn.type = 'button';
  btn.addEventListener('click', (e) => { e.stopPropagation(); openYtChannel(video); });
  return btn;
}
function ytLongCard(video) {
  const card = el('article', 'yt-long-card');
  const thumbBtn = el('button', 'yt-long-thumb-btn');
  thumbBtn.type = 'button';
  thumbBtn.setAttribute('aria-label', `${video.title} OpenTalk me dekho`);
  const img = document.createElement('img');
  img.className = 'yt-long-thumb';
  img.src = video.thumbnailUrl;
  img.alt = video.title || 'YouTube video';
  img.loading = 'lazy';
  thumbBtn.appendChild(img);
  thumbBtn.addEventListener('click', () => openYtWatch(video));
  card.appendChild(thumbBtn);
  const meta = el('div', 'yt-long-meta');
  const avatar = el('button', 'yt-channel-avatar',
    initials(video.channelName, String(video.channelHandle || '').replace(/^@/, '')));
  avatar.type = 'button';
  avatar.setAttribute('aria-label', `${video.channelName} ka channel OpenTalk me dekho`);
  avatar.addEventListener('click', () => openYtChannel(video));
  const texts = el('div', 'yt-long-texts');
  const title = el('button', 'yt-long-title', video.title || 'YouTube video');
  title.type = 'button';
  title.addEventListener('click', () => openYtWatch(video));
  const sub = el('div', 'yt-long-sub');
  sub.appendChild(ytChannelBtn(video, 'yt-channel-name'));
  const when = ytTimeAgo(video.publishedAt);
  if (when) sub.appendChild(el('span', '', ` • ${when}`));
  texts.append(title, sub);
  meta.append(avatar, texts);
  card.appendChild(meta);
  return card;
}
function ytShortShelfCard(video) {
  const card = el('button', 'yt-shelf-card');
  card.type = 'button';
  const img = document.createElement('img');
  img.className = 'yt-shelf-thumb';
  img.src = video.thumbnailUrl;
  img.alt = video.title || 'YouTube Short';
  img.loading = 'lazy';
  card.append(img, el('span', 'yt-shelf-title', video.title || 'Short'));
  card.addEventListener('click', () => {
    state.ytSearchQuery = video.videoId;
    $('shorts-search-input').value = video.videoId;
    setYtView('shorts');
  });
  return card;
}
function ytShortsShelf(videos, heading = '📱 Shorts') {
  const wrap = el('section', 'yt-shorts-shelf');
  const head = el('div', 'yt-shelf-head');
  head.appendChild(el('h3', '', heading));
  const all = el('button', 'yt-shelf-all', 'Sab Shorts ›');
  all.type = 'button';
  all.addEventListener('click', () => {
    state.ytSearchQuery = '';
    $('shorts-search-input').value = '';
    setYtView('shorts');
  });
  head.appendChild(all);
  const row = el('div', 'yt-shelf-row');
  for (const v of videos) row.appendChild(ytShortShelfCard(v));
  wrap.append(head, row);
  return wrap;
}
async function loadYtHome() {
  state.ytView = 'home';
  syncYtViewUi();
  const pendingWatch = sessionStorage.getItem('ot-pending-watch');
  if (pendingWatch) {
    sessionStorage.removeItem('ot-pending-watch');
    history.replaceState(null, '', location.pathname);
    return openYtWatch({ videoId: pendingWatch });
  }
  const home = $('yt-home');
  home.textContent = '';
  home.appendChild(skeletonFeed());
  try {
    const data = await api(`/api/youtube-home?category=${encodeURIComponent(state.ytHomeCategory)}`);
    renderYtHome(data);
  } catch (e) {
    home.textContent = '';
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', e.message), el('p', 'muted', 'Thodi der baad phir koshish karo.'));
    home.appendChild(box);
  }
  return undefined;
}
function renderYtHome(data) {
  const home = $('yt-home');
  home.textContent = '';
  home.scrollTop = 0;
  const head = el('div', 'yt-home-head');
  head.appendChild(el('h2', 'yt-home-title', '▶ YouTube — OpenTalk ke andar'));
  head.appendChild(el('p', 'yt-home-note',
    'Shorts aur lambi video, sab yahi chalengi. Video YouTube se aati hain, '
    + 'official player me chalti hain — Chrome ya YouTube app par nahi bhejegi.'));
  home.appendChild(head);
  const chips = el('div', 'yt-chips');
  for (const c of data.categories || []) {
    const chip = el('button', 'yt-chip' + (c.id === data.category ? ' active' : ''),
      c.id === 'mix' ? 'Sab' : c.label.replace(/^\S+\s/, ''));
    chip.type = 'button';
    chip.addEventListener('click', () => {
      state.ytHomeCategory = c.id;
      loadYtHome();
    });
    chips.appendChild(chip);
  }
  home.appendChild(chips);
  if (!data.items || !data.items.length) {
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', 'Abhi is category me koi video nahi hai.'),
      el('p', 'muted', 'Taaza video khud aati rahengi.'));
    home.appendChild(box);
    return;
  }
  for (const item of data.items) {
    if (item.type === 'long') home.appendChild(ytLongCard(item.video));
    else if (item.type === 'shorts' && item.videos.length) {
      home.appendChild(ytShortsShelf(item.videos));
    }
  }
}
async function openYtWatch(video) {
  state.ytView = 'watch';
  if (state.reelsMode !== 'youtube') setReelsMode('youtube', false);
  syncYtViewUi();
  const home = $('yt-home');
  home.textContent = '';
  home.appendChild(skeletonFeed());
  try {
    const data = await api(`/api/youtube-watch/${encodeURIComponent(video.videoId)}`);
    const full = { ...data.video };
    if (video.title && full.source === 'link') Object.assign(full, video);
    state.ytWatchVideo = full;
    renderYtWatch(full, data.related || { longs: [], shorts: [] });
  } catch (e) {
    home.textContent = '';
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', e.message));
    const back = el('button', 'btn ghost', '‹ Home');
    back.type = 'button';
    back.addEventListener('click', () => setYtView('home'));
    box.appendChild(back);
    home.appendChild(box);
  }
}
function renderYtWatch(video, related) {
  const home = $('yt-home');
  home.textContent = '';
  home.scrollTop = 0;
  const back = el('button', 'yt-back-btn', '‹ Home');
  back.type = 'button';
  back.addEventListener('click', () => setYtView('home'));
  home.appendChild(back);
  const playerWrap = el('div', 'yt-watch-player');
  const frame = document.createElement('iframe');
  frame.className = 'yt-watch-iframe';
  frame.title = video.title || 'YouTube video';
  frame.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
  frame.allowFullscreen = true;
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  const params = new URLSearchParams({
    autoplay: '1', playsinline: '1', controls: '1', rel: '0',
  });
  frame.src = `${video.embedUrl}?${params.toString()}`;
  playerWrap.appendChild(frame);
  home.appendChild(playerWrap);
  home.appendChild(el('h2', 'yt-watch-title', video.title || 'YouTube video'));
  const when = ytTimeAgo(video.publishedAt);
  if (when) home.appendChild(el('p', 'yt-watch-when', when));
  const chanRow = el('div', 'yt-watch-channel');
  const avatar = el('button', 'yt-channel-avatar',
    initials(video.channelName, String(video.channelHandle || '').replace(/^@/, '')));
  avatar.type = 'button';
  avatar.addEventListener('click', () => openYtChannel(video));
  chanRow.append(avatar, ytChannelBtn(video, 'yt-channel-name'), ytSubscribeBtn(video));
  home.appendChild(chanRow);
  const actions = el('div', 'yt-watch-actions');
  for (const [action, label] of [['like', '👍 Like'], ['comment', '💬 Comment'],
    ['save', '🔖 Save'], ['share', '↗ Share']]) {
    const btn = el('button', 'yt-action-chip', label);
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      if (requireLoginFor(action, { mode: 'youtube', view: 'watch', videoId: video.videoId })) return;
      if (action === 'share') {
        const url = `${location.origin}/?watch=${encodeURIComponent(video.videoId)}`;
        try {
          if (navigator.share) await navigator.share({ title: video.title, url });
          else { await navigator.clipboard.writeText(url); showToast('OpenTalk link copy ho gaya.'); }
        } catch { /* share band kiya */ }
        return;
      }
      showToast('Ye official player me chalta hai — like/comment wahi hoga.');
    });
    actions.appendChild(btn);
  }
  home.appendChild(actions);
  if (related.shorts && related.shorts.length) {
    home.appendChild(ytShortsShelf(related.shorts));
  }
  if (related.longs && related.longs.length) {
    home.appendChild(el('h3', 'yt-related-head', 'Aur video'));
    for (const v of related.longs) home.appendChild(ytLongCard(v));
  }
}
async function openYtChannel(video) {
  state.ytView = 'channel';
  if (state.reelsMode !== 'youtube') setReelsMode('youtube', false);
  syncYtViewUi();
  const home = $('yt-home');
  home.textContent = '';
  home.appendChild(skeletonFeed());
  const params = new URLSearchParams();
  if (video.channelId) params.set('channelId', video.channelId);
  else if (video.channelHandle) params.set('handle', video.channelHandle);
  else params.set('name', video.channelName || '');
  try {
    const data = await api(`/api/youtube-channel?${params.toString()}`);
    renderYtChannel(data);
  } catch (e) {
    home.textContent = '';
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', e.message),
      el('p', 'muted', 'Search me channel ka naam likhkar bhi khoj sakte ho.'));
    const back = el('button', 'btn ghost', '‹ Home');
    back.type = 'button';
    back.addEventListener('click', () => setYtView('home'));
    box.appendChild(back);
    home.appendChild(box);
  }
}
function renderYtChannel(data) {
  const home = $('yt-home');
  home.textContent = '';
  home.scrollTop = 0;
  const back = el('button', 'yt-back-btn', '‹ Home');
  back.type = 'button';
  back.addEventListener('click', () => setYtView('home'));
  home.appendChild(back);
  const ch = data.channel;
  const head = el('div', 'yt-channel-head');
  head.appendChild(el('div', 'yt-channel-avatar big',
    initials(ch.name, String(ch.handle || '').replace(/^@/, ''))));
  head.appendChild(el('h2', 'yt-channel-title', ch.name || ch.handle));
  if (ch.handle) head.appendChild(el('p', 'muted', ch.handle));
  head.appendChild(ytSubscribeBtn({
    channelHandle: ch.handle, channelId: ch.channelId, channelName: ch.name,
  }));
  home.appendChild(head);
  if (data.shorts && data.shorts.length) {
    home.appendChild(ytShortsShelf(data.shorts, '📱 Is channel ki Shorts'));
  }
  if (data.longs && data.longs.length) {
    home.appendChild(el('h3', 'yt-related-head', '🎬 Lambi video'));
    for (const v of data.longs) home.appendChild(ytLongCard(v));
  }
  if (!(data.shorts || []).length && !(data.longs || []).length) {
    home.appendChild(el('p', 'muted', 'Abhi is channel ki video pool me nahi hain.'));
  }
}
async function openYtSearch(q) {
  state.ytView = 'search';
  if (state.reelsMode !== 'youtube') setReelsMode('youtube', false);
  syncYtViewUi();
  const home = $('yt-home');
  home.textContent = '';
  home.appendChild(skeletonFeed());
  try {
    const data = await api(`/api/youtube-search?q=${encodeURIComponent(q)}`);
    renderYtSearch(data);
  } catch (e) {
    home.textContent = '';
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', e.message));
    home.appendChild(box);
  }
}
function renderYtSearch(data) {
  const home = $('yt-home');
  home.textContent = '';
  home.scrollTop = 0;
  home.appendChild(el('h2', 'yt-search-title', `“${data.query}” ke nateeje`));
  if (data.scopeNote) home.appendChild(el('p', 'yt-home-note', data.scopeNote));
  if (!data.videos || !data.videos.length) {
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', 'Koi video nahi mili.'),
      el('p', 'muted', 'Doosra shabd likho, ya sujhav chuno:'));
    const sugg = el('div', 'shorts-search-suggestions');
    renderShortsSearchSuggestions(sugg, data.suggestions);
    box.appendChild(sugg);
    home.appendChild(box);
    return;
  }
  if (data.shorts && data.shorts.length) {
    home.appendChild(ytShortsShelf(data.shorts));
  }
  for (const v of data.longs || []) home.appendChild(ytLongCard(v));
}

// ---------------------------------------------------------------- Instagram embeds
// Sirf Instagram ka official embed dikhta hai — download/copy nahi,
// view asal account ko jata hai. Bahari button nahi hai; reel app me hi chalti hai.
function loadInstagramScript() {
  if (window.instgrm && window.instgrm.Embeds) return Promise.resolve(true);
  if (state.igScriptPromise) return state.igScriptPromise;
  state.igScriptPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://www.instagram.com/embed.js';
    script.async = true;
    script.onload = () => resolve(!!(window.instgrm && window.instgrm.Embeds));
    script.onerror = () => { state.igScriptPromise = null; resolve(false); };
    document.head.appendChild(script);
    setTimeout(() => resolve(!!(window.instgrm && window.instgrm.Embeds)), 8000);
  });
  return state.igScriptPromise;
}
async function loadIgEmbeds() {
  const feed = $('ig-feed');
  if (state.igEmbeds.length && Date.now() - state.igLoadedAt < 20000
      && feed.querySelector('.ig-item')) {
    processIgEmbeds();
    return;
  }
  feed.textContent = '';
  feed.appendChild(skeletonFeed());
  $('ig-empty').hidden = true;
  try {
    const data = await api('/api/instagram-embeds');
    state.igEmbeds = data.embeds || [];
    state.igLoadedAt = Date.now();
    renderIgEmbeds();
  } catch (e) {
    feed.textContent = '';
    $('ig-empty').hidden = false;
    $('ig-empty').querySelector('p strong').textContent = e.message;
  }
}
function renderIgEmbeds() {
  const feed = $('ig-feed');
  feed.textContent = '';
  $('ig-empty').hidden = state.igEmbeds.length > 0;
  for (const embed of state.igEmbeds) feed.appendChild(igEmbedNode(embed));
  processIgEmbeds();
}
async function processIgEmbeds() {
  const ok = await loadInstagramScript();
  if (ok && window.instgrm && window.instgrm.Embeds) {
    try { window.instgrm.Embeds.process(); } catch { /* app ke andar fallback jaankari hai */ }
  }
}
function igEmbedNode(embed) {
  const item = el('article', 'reel-item ig-item');
  item.dataset.embedId = embed.id;
  item.dataset.shortcode = embed.shortcode;
  const wrap = el('div', 'ig-embed-wrap');

  const quote = document.createElement('blockquote');
  quote.className = 'instagram-media';
  quote.dataset.instgrmPermalink = embed.permalink;
  quote.dataset.instgrmVersion = '14';
  const quoteText = el('span', '', 'Instagram reel yahi app me load ho rahi hai…');
  quote.appendChild(quoteText);
  wrap.appendChild(quote);

  const fallback = el('div', 'ig-fallback');
  fallback.appendChild(el('p', 'muted small',
    'Reel yahi app me chalegi. Load na ho to scroll karke agli reel dekho.'));
  wrap.appendChild(fallback);

  item.appendChild(wrap);
  item.appendChild(embedCreatorBar({
    handle: embed.accountHandle,
    name: embed.accountName,
    url: embed.profileUrl,
    actionLabel: 'Follow', title: embed.title,
  }));
  item.appendChild(embedActionRail(
    { mode: 'instagram', embedId: embed.id, shortcode: embed.shortcode },
    embed.permalink, embed.title || 'Instagram reel'));
  return item;
}

function reelActionBtn(icon, label, activeClass) {
  const wrap = el('div', 'reel-action');
  const btn = el('button', `reel-action-btn${activeClass ? ` ${activeClass}` : ''}`);
  btn.type = 'button';
  btn.appendChild(iconNode(icon));
  btn.setAttribute('aria-label', label);
  const count = el('span', 'reel-action-count');
  wrap.append(btn, count);
  return { wrap, btn, count };
}
function refreshReelCounts(reel) {
  document.querySelectorAll(`.reel-item[data-reel-id="${reel.id}"]`).forEach((item) => {
    const like = item.querySelector('[data-role="reel-likes"]');
    if (like) like.textContent = fmtCount(reel.likeCount || 0);
    const comments = item.querySelector('[data-role="reel-comments"]');
    if (comments) comments.textContent = fmtCount(reel.commentCount || 0);
    const likeBtn = item.querySelector('[data-role="reel-like-btn"]');
    if (likeBtn) likeBtn.classList.toggle('liked', !!reel.liked);
    const saveBtn = item.querySelector('[data-role="reel-save-btn"]');
    if (saveBtn) saveBtn.classList.toggle('saved', !!reel.saved);
  });
}
function reelNode(reel) {
  const item = el('article', 'reel-item');
  item.dataset.reelId = reel.id;
  const video = document.createElement('video');
  video.src = reel.mediaUrl;
  video.loop = true; video.playsInline = true; video.preload = 'metadata';
  video.muted = state.reelsMuted;
  video.className = 'reel-video';
  item.appendChild(video);

  const muteBadge = el('span', 'reel-mute-badge');
  const syncMute = () => {
    muteBadge.textContent = '';
    muteBadge.appendChild(iconNode(state.reelsMuted ? 'bell-off' : 'speaker'));
    muteBadge.title = state.reelsMuted ? 'Mute hai — tap karke awaaz chalu karo' : 'Awaaz chalu hai';
  };
  syncMute();
  item.appendChild(muteBadge);

  let lastTap = 0;
  video.addEventListener('click', () => {
    const t = Date.now();
    if (t - lastTap < 350) {
      const heart = iconNode('heart', 'double-tap-heart');
      item.appendChild(heart);
      setTimeout(() => heart.remove(), 700);
      if (!reel.liked) toggleReelLike(reel);
      lastTap = 0;
      return;
    }
    lastTap = t;
    setTimeout(() => {
      if (!lastTap) return;
      state.reelsMuted = !state.reelsMuted;
      document.querySelectorAll('#reel-feed video').forEach((v) => { v.muted = state.reelsMuted; });
      document.querySelectorAll('.reel-mute-badge').forEach((b) => {
        b.textContent = '';
        b.appendChild(iconNode(state.reelsMuted ? 'bell-off' : 'speaker'));
      });
      if (video.paused) video.play().catch(() => {});
    }, 360);
  });

  // side action rail
  const rail = el('div', 'reel-rail');
  const like = reelActionBtn('heart', 'Like karo', reel.liked ? 'liked' : '');
  like.btn.dataset.role = 'reel-like-btn';
  like.count.dataset.role = 'reel-likes';
  like.count.textContent = fmtCount(reel.likeCount || 0);
  like.btn.addEventListener('click', () => toggleReelLike(reel));
  const comment = reelActionBtn('comment', 'Comments dekho');
  comment.count.dataset.role = 'reel-comments';
  comment.count.textContent = fmtCount(reel.commentCount || 0);
  comment.btn.addEventListener('click', () => openComments(reel, false, 'reel'));
  const share = reelActionBtn('send', 'Share karo');
  share.count.textContent = 'Share';
  share.btn.addEventListener('click', () => shareReel(reel));
  const save = reelActionBtn('bookmark', 'Save karo', reel.saved ? 'saved' : '');
  save.btn.dataset.role = 'reel-save-btn';
  save.count.textContent = reel.savedCollection || 'Save';
  save.btn.addEventListener('click', async () => {
    try {
      const data = await api(`/api/reels/${reel.id}/save`, { method: 'POST' });
      reel.saved = data.saved;
      if (data.savedCollection !== undefined) reel.savedCollection = data.savedCollection;
      refreshReelCounts(reel);
    } catch (e) { alert(e.message); }
  });
  const menu = reelActionBtn('menu', 'Reel menu');
  menu.count.textContent = '';
  menu.btn.addEventListener('click', () => reelMenu(reel, item));
  rail.append(like.wrap, comment.wrap, save.wrap, share.wrap, menu.wrap);
  item.appendChild(rail);

  // neeche author + caption
  const bottom = el('div', 'reel-bottom');
  const authorRow = el('div', 'reel-author-row');
  const authorBtn = el('button', 'reel-author'); authorBtn.type = 'button';
  authorBtn.appendChild(avatarNode(reel.author.name, reel.author.username, false, reel.author.avatar, reel.author));
  authorBtn.appendChild(nameNode(reel.author.name || `@${reel.author.username}`, reel.author, 'reel-author-name'));
  authorBtn.addEventListener('click', () => { pauseAllReels(); openProfile(reel.author.username); });
  authorRow.appendChild(authorBtn);
  if (!reel.mine && !reel.authorFollowing) {
    const userRef = { username: reel.author.username, isFollowing: false };
    const follow = followButton(userRef, () => { reel.authorFollowing = true; follow.remove(); });
    follow.classList.add('reel-follow-btn');
    authorRow.appendChild(follow);
  }
  bottom.appendChild(authorRow);
  if (reel.caption) {
    const cap = el('p', 'reel-caption');
    cap.appendChild(richTextNode(reel.caption));
    bottom.appendChild(cap);
  }
  const reelAiTotal = (reel.aiReactionCount || 0) + (reel.aiCommentCount || 0);
  if (reelAiTotal > 0) {
    bottom.appendChild(el('p', 'reel-ai-reactions',
      `🤖 ${fmtCount(reel.aiReactionCount || 0)} AI reactions`
      + (reel.aiCommentCount ? ` · ${fmtCount(reel.aiCommentCount)} AI comment` : '')));
  }
  bottom.appendChild(el('p', 'reel-time', fmtRelative(reel.createdAt)));
  const progress = el('div', 'embed-progress reel-progress');
  const progressFill = el('span', 'embed-progress-fill');
  progress.appendChild(progressFill);
  video.addEventListener('timeupdate', () => {
    if (video.duration > 0) progressFill.style.width = `${Math.min(100, (video.currentTime / video.duration) * 100)}%`;
  });
  bottom.appendChild(progress);
  item.appendChild(bottom);
  return item;
}
async function toggleReelLike(reel) {
  try {
    const data = await api(`/api/reels/${reel.id}/like`, { method: 'POST' });
    reel.liked = data.liked;
    reel.likeCount = data.likeCount;
    refreshReelCounts(reel);
  } catch (e) { alert(e.message); }
}
function shareReel(reel) {
  openShareSheet({
    title: 'Reel share karo',
    text: `@${reel.author.username} ki OpenTalk reel`,
    url: `${location.origin}/?reel=${reel.id}`,
    mediaUrl: reel.mediaUrl || null,
    mediaName: `reel-${reel.id}`,
    onSendFriend: (username) => api(`/api/reels/${reel.id}/share`, { method: 'POST', body: { username } }),
  });
}
function reelMenu(reel, item) {
  openGenericSheet('Reel', (body, close) => {
    if (reel.mediaUrl) {
      body.appendChild(sheetActionBtn('Reel download karo', 'download', () => {
        close();
        downloadMedia(reel.mediaUrl, `reel-${reel.id}`);
      }));
    }
    body.appendChild(sheetActionBtn('Share karo', 'share', () => { close(); shareReel(reel); }));
    body.appendChild(sheetActionBtn('Link copy karo', 'copy', async () => {
      close();
      try { await navigator.clipboard.writeText(`${location.origin}/?reel=${reel.id}`); showToast('Link copy ho gaya.'); }
      catch { prompt('Ye link copy kar lo:', `${location.origin}/?reel=${reel.id}`); }
    }));
    if (reel.mine) {
      body.appendChild(sheetActionBtn('Reel hatao', 'trash', async () => {
        close();
        if (!confirm('Ye reel hamesha ke liye hat jayegi. Pakka?')) return;
        try {
          await api(`/api/reels/${reel.id}`, { method: 'DELETE' });
          state.reels = state.reels.filter((r) => r.id !== reel.id);
          item.remove();
          observeReels();
        } catch (e) { alert(e.message); }
      }, true));
    } else {
      body.appendChild(sheetActionBtn('Report karo', 'flag', async () => {
        close();
        const reason = prompt('Report ki wajah likho:');
        if (!reason) return;
        try {
          const data = await api(`/api/reels/${reel.id}/report`, { method: 'POST', body: { reason } });
          alert(data.message || 'Report bhej di. Dhanyavaad.');
        } catch (e) { alert(e.message); }
      }, true));
    }
  });
}
async function fetchUserReels(profile) {
  if (profile && profile.reels) return profile.reels;
  try {
    const data = await api(`/api/reels?username=${encodeURIComponent(profile.username)}`);
    return (data.reels || []).filter((r) => !r.author || r.author.username === profile.username);
  } catch { return []; }
}
function reelsGrid(reels) {
  if (!reels || !reels.length) return el('p', 'empty muted', 'Abhi koi reel nahi hai.');
  const grid = el('div', 'posts-grid reels-grid');
  for (const reel of reels) {
    const cell = el('button', 'grid-cell reel-grid-cell'); cell.type = 'button';
    const video = document.createElement('video');
    video.src = reel.mediaUrl; video.muted = true; video.playsInline = true; video.preload = 'metadata';
    cell.appendChild(video);
    const badge = iconNode('video', 'grid-carousel-badge grid-reel-badge');
    cell.appendChild(badge);
    cell.appendChild(el('span', 'grid-meta', `${fmtCount(reel.likeCount || 0)} like · ${fmtCount(reel.commentCount || 0)} comment`));
    cell.addEventListener('click', () => openReelById(reel.id));
    grid.appendChild(cell);
  }
  return grid;
}
function renderYouReelsGrid(reels) {
  const grid = $('you-posts-grid');
  const fresh = reelsGrid(reels);
  if (fresh.classList && fresh.classList.contains('posts-grid')) {
    fresh.id = 'you-posts-grid';
    grid.replaceWith(fresh);
    $('you-posts-empty').hidden = true;
  } else {
    grid.textContent = '';
    $('you-posts-empty').textContent = 'Abhi koi purani reel nahi hai.';
    $('you-posts-empty').hidden = false;
  }
}
async function openReelById(id) {
  // Purani OpenTalk reel sirf profile/link se khulti hai; Reels tab ke
  // YouTube/Instagram hisse waise hi rehte hain, upload wapas nahi aata.
  $('profile-screen').hidden = true;
  $('post-screen').hidden = true;
  document.querySelector('[data-tab="reels"]').click();
  try {
    const data = await api(`/api/reels/${id}`);
    state.reels = data.reel ? [data.reel] : [];
  } catch {
    state.reels = [];
  }
  if (!state.reels.length) {
    alert('Ye purani reel nahi mili.');
    setReelsMode(state.reelsMode);
    return;
  }
  unloadYtShorts();
  for (const m of ['youtube', 'instagram']) {
    const btn = $(`reels-mode-${m}`);
    btn.classList.remove('active');
    btn.setAttribute('aria-selected', 'false');
  }
  $('yt-shorts-feed').hidden = true;
  $('yt-shorts-empty').hidden = true;
  $('yt-home').hidden = true;
  $('yt-subnav').hidden = true;
  $('ig-feed').hidden = true;
  $('ig-empty').hidden = true;
  $('reel-feed').hidden = false;
  renderLegacyReels();
}
// Calls overlay (header phone button)
$('btn-calls-history').addEventListener('click', () => {
  const pane = $('pane-calls');
  pane.hidden = false;
  pane.classList.add('calls-overlay');
  loadCallHistory();
});
$('btn-close-calls').addEventListener('click', () => {
  const pane = $('pane-calls');
  pane.hidden = true;
  pane.classList.remove('calls-overlay');
});

// Site status: maintenance banner + login note
async function loadSiteStatus() {
  try {
    const data = await api('/api/site-status');
    const maintenance = !!(data.maintenanceMode || data.maintenance);
    const registrationOpen = data.registrationOpen !== false && data.registration !== false;
    state.fileSharingEnabled = data.fileSharingEnabled !== false;
    state.fileMaxMb = Number(data.fileMaxMb) || 25;
    state.googleLoginConfigured = !!data.googleLoginConfigured;
    const attachBtn = $('btn-attach-file');
    if (attachBtn) attachBtn.hidden = !state.fileSharingEnabled;
    const banner = $('maintenance-banner');
    if (maintenance) {
      banner.textContent = data.message || 'OpenTalk abhi maintenance me hai. Kuch der me dobara try karo.';
      banner.hidden = false;
      document.body.classList.add('has-maintenance');
    } else {
      banner.hidden = true;
      document.body.classList.remove('has-maintenance');
    }
    const note = $('site-status-note');
    if (maintenance) {
      note.textContent = 'Site abhi maintenance me hai — login ya kuch features kuch der band reh sakte hain.';
      note.hidden = false;
    } else if (!registrationOpen) {
      note.textContent = 'Abhi naye account band hain. Pehle se account hai to usi email se login karo.';
      note.hidden = false;
    } else note.hidden = true;
  } catch { /* site-status na mile to banner nahi, app normal chalegi */ }
}
loadSiteStatus();



// ---------------------------------------------------------------- badge/upload/download/draft bundle
// Instagram-jaisa upload: preview + ratio crop (photo), caption tools,
// Share par upar progress bar, background upload, fail par retry.
// Draft localStorage me (caption + chhota media), download + share sheet.
state.postRatio = 'original';
state.statusRatio = 'original';
state.currentPostDraftId = null;
state.currentStatusDraftId = null;
state.currentReelDraftId = null;

let appToastTimer = null;
function showToast(message, ms = 3200) {
  const node = $('app-toast');
  if (!node) { alert(message); return; }
  node.textContent = message;
  node.hidden = false;
  clearTimeout(appToastTimer);
  appToastTimer = setTimeout(() => { node.hidden = true; }, ms);
}
function fmtBytes(bytes) {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function dataUrlBytes(dataUrl) {
  return dataUrl ? Math.round(String(dataUrl).length * 0.75) : 0;
}

// ---- background upload with XHR progress (upar bar, retry ke saath)
function xhrUpload(pathName, body, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', pathName);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    });
    xhr.addEventListener('load', () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data.error || 'Upload nahi ho paya. Dobara try karo.'));
    });
    xhr.addEventListener('error', () => reject(new Error('Network gaya. Internet check karke retry karo.')));
    xhr.addEventListener('abort', () => reject(new Error('Upload ruk gaya. Retry karo.')));
    xhr.send(JSON.stringify(body));
  });
}
function startUploadJob(job) {
  const box = $('upload-progress');
  const row = el('div', 'upload-job');
  const label = el('span', 'upload-job-label', job.label || 'Upload ho raha hai…');
  const barWrap = el('span', 'upload-bar');
  const fill = el('span', 'upload-bar-fill');
  barWrap.appendChild(fill);
  const pct = el('span', 'upload-job-pct', '0%');
  const retry = el('button', 'btn primary small-btn upload-retry', 'Retry karo');
  retry.type = 'button'; retry.hidden = true;
  const dismiss = el('button', 'icon-btn upload-dismiss');
  dismiss.type = 'button'; dismiss.setAttribute('aria-label', 'Band karo');
  dismiss.appendChild(iconNode('close'));
  dismiss.addEventListener('click', () => { row.remove(); if (!box.childNodes.length) box.hidden = true; });
  row.append(label, barWrap, pct, retry, dismiss);
  box.appendChild(row);
  box.hidden = false;
  const run = async () => {
    retry.hidden = true;
    row.classList.remove('failed', 'done');
    label.textContent = job.label || 'Upload ho raha hai…';
    fill.style.width = '2%'; pct.textContent = '0%';
    try {
      const data = await xhrUpload(job.path, job.body, (p) => {
        fill.style.width = `${Math.max(2, p)}%`;
        pct.textContent = `${p}%`;
        if (p >= 100) label.textContent = 'Upload ho gaya, post taiyaar ho rahi hai…';
      });
      fill.style.width = '100%'; pct.textContent = '100%';
      row.classList.add('done');
      label.textContent = job.successMsg || 'Ho gaya!';
      showToast(job.successMsg || 'Upload ho gaya.');
      if (job.draftId) deleteDraft(job.draftId);
      if (job.onSuccess) { try { await job.onSuccess(data); } catch { /* refresh fail chup */ } }
      setTimeout(() => { row.remove(); if (!box.childNodes.length) box.hidden = true; }, 4000);
    } catch (e) {
      row.classList.add('failed');
      label.textContent = `${job.failLabel || 'Upload fail ho gaya'} — ${e.message}`;
      pct.textContent = '';
      retry.hidden = false;
      showToast('Upload fail ho gaya. Upar retry ka button hai.', 4500);
    }
  };
  retry.addEventListener('click', run);
  run();
  return row;
}

// ---- download media (fetch blob, sahi naam ke saath)
function extForMedia(url, blobType) {
  const byType = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
    'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg',
  };
  if (blobType && byType[blobType.split(';')[0]]) return byType[blobType.split(';')[0]];
  const m = String(url || '').split('?')[0].match(/\.([a-z0-9]{2,5})$/i);
  return m ? m[1].toLowerCase() : 'jpg';
}
async function downloadMedia(url, baseName) {
  if (!url) { showToast('Download ke liye media nahi mila.'); return; }
  showToast('Download ho raha hai…');
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('download fail');
    const blob = await resp.blob();
    const ext = extForMedia(url, blob.type);
    const safe = String(baseName || 'media').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'media';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `opentalk-${safe}.${ext}`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    showToast('Download ho gaya.');
  } catch {
    window.open(url, '_blank', 'noopener');
    showToast('Seedha download nahi hua, media naye tab me khol diya — wahan se save kar lo.', 4500);
  }
}
function postMediaItems(post) {
  if (post.mediaItems && post.mediaItems.length) return post.mediaItems;
  if (post.mediaUrl) return [{ url: post.mediaUrl, type: post.type }];
  return [];
}

// ---- share sheet: dost ko bhejo / link copy / WhatsApp / system share / download
function openShareSheet(opts) {
  openGenericSheet(opts.title || 'Share karo', (body, close) => {
    if (opts.onSendFriend) {
      body.appendChild(el('p', 'muted small', 'Dost ko OpenTalk chat me bhejo:'));
      const row = el('div', 'share-friend-row');
      const input = document.createElement('input');
      input.type = 'text'; input.maxLength = 20; input.placeholder = 'dost_ka_username';
      input.setAttribute('aria-label', 'Dost ka username');
      const send = el('button', 'btn primary small-btn', 'Bhejo'); send.type = 'button';
      const err = el('p', 'error');
      send.addEventListener('click', async () => {
        const username = input.value.trim().replace(/^@/, '');
        if (!/^[a-z0-9_]{3,20}$/i.test(username)) { err.textContent = 'Sahi @username likho.'; return; }
        send.disabled = true;
        try {
          const data = await opts.onSendFriend(username);
          close();
          showToast((data && data.message) || `@${username} ko bhej diya.`);
        } catch (e) { err.textContent = e.message; send.disabled = false; }
      });
      row.append(input, send);
      body.append(row, err);
    }
    if (opts.url) {
      body.appendChild(sheetActionBtn('WhatsApp par bhejo', 'send', () => {
        const text = encodeURIComponent(`${opts.text || 'OpenTalk par dekho'} ${opts.url}`);
        window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener');
        close();
      }));
      body.appendChild(sheetActionBtn('Link copy karo', 'copy', async () => {
        close();
        try { await navigator.clipboard.writeText(opts.url); showToast('Link copy ho gaya.'); }
        catch { prompt('Ye link copy kar lo:', opts.url); }
      }));
      if (navigator.share) {
        body.appendChild(sheetActionBtn('Aur apps me share karo', 'share', async () => {
          close();
          try { await navigator.share({ title: 'OpenTalk', text: opts.text || '', url: opts.url }); }
          catch { /* user ne band kiya */ }
        }));
      }
    }
    if (opts.mediaUrl) {
      body.appendChild(sheetActionBtn('Media download karo', 'download', () => {
        close();
        downloadMedia(opts.mediaUrl, opts.mediaName || 'media');
      }));
    }
  });
}

// ---- photo ratio crop (canvas, center crop)
function cropDataUrl(dataUrl, ratio) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = async () => {
      try {
        const srcRatio = img.naturalWidth / img.naturalHeight;
        let sw = img.naturalWidth; let sh = img.naturalHeight;
        if (srcRatio > ratio) sw = Math.round(img.naturalHeight * ratio);
        else sh = Math.round(img.naturalWidth / ratio);
        const sx = Math.round((img.naturalWidth - sw) / 2);
        const sy = Math.round((img.naturalHeight - sh) / 2);
        const maxSide = 1080;
        const scale = Math.min(1, maxSide / Math.max(sw, sh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(sw * scale));
        canvas.height = Math.max(1, Math.round(sh * scale));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.86, 0.76, 0.66]) {
          const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
          if (blob && blob.size <= 2 * 1024 * 1024) { resolve(await readFileAsDataUrl(blob)); return; }
        }
        reject(new Error('Crop ki hui photo bahut badi hai.'));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('Photo crop nahi ho payi.'));
    img.src = dataUrl;
  });
}
function syncRatioButtons(attr, value) {
  document.querySelectorAll(`[data-${attr}]`).forEach((b) => {
    b.classList.toggle('active', b.dataset[attr === 'post-ratio' ? 'postRatio' : 'statusRatio'] === String(value));
  });
}
async function applyPostRatio(value) {
  state.postRatio = value;
  syncRatioButtons('post-ratio', value);
  const ratio = value === 'original' ? null : Number(value);
  try {
    if (state.pendingPostPhotosOriginal && state.pendingPostPhotosOriginal.length) {
      state.pendingPostPhotos = ratio
        ? await Promise.all(state.pendingPostPhotosOriginal.map((u) => cropDataUrl(u, ratio)))
        : [...state.pendingPostPhotosOriginal];
      const grid = $('post-preview-grid');
      grid.querySelectorAll('img').forEach((img, i) => { if (state.pendingPostPhotos[i]) img.src = state.pendingPostPhotos[i]; });
      $('post-compose-note').textContent = ratio
        ? `${state.pendingPostPhotos.length} photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio me crop ho gayi. Caption likhkar Share karo.`
        : `${state.pendingPostPhotos.length} photo wali post (carousel) taiyaar hai. Caption likhkar Share karo.`;
    } else if (state.pendingPostMedia && state.pendingPostMedia.kind === 'image') {
      const original = state.pendingPostMedia.originalMedia || state.pendingPostMedia.media;
      state.pendingPostMedia.originalMedia = original;
      state.pendingPostMedia.media = ratio ? await cropDataUrl(original, ratio) : original;
      const preview = $('post-preview-img');
      preview.src = state.pendingPostMedia.media;
      preview.style.aspectRatio = ratio ? String(ratio) : '';
      preview.classList.toggle('preview-cropped', !!ratio);
      $('post-compose-note').textContent = ratio
        ? `Photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio me crop ho gayi. Caption likhkar Share karo.`
        : 'Photo taiyaar hai. Caption likhkar Share karo.';
    }
  } catch (e) { $('create-post-error').textContent = e.message; }
}
async function applyStatusRatio(value) {
  state.statusRatio = value;
  syncRatioButtons('status-ratio', value);
  const pending = state.pendingStatusMedia;
  if (!pending || pending.kind !== 'image') return;
  const ratio = value === 'original' ? null : Number(value);
  try {
    const original = pending.originalMedia || pending.media;
    pending.originalMedia = original;
    pending.media = ratio ? await cropDataUrl(original, ratio) : original;
    const preview = $('status-media-preview-img');
    preview.src = pending.media;
    preview.style.aspectRatio = ratio ? String(ratio) : '';
    preview.classList.toggle('preview-cropped', !!ratio);
    $('status-compose-note').textContent = ratio
      ? `Photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio me crop ho gayi, 24 ghante ke status me lagegi.`
      : 'Photo 24 ghante ke status me lagegi.';
  } catch (e) { $('status-compose-note').textContent = e.message; }
}
document.querySelectorAll('[data-post-ratio]').forEach((b) => {
  b.addEventListener('click', () => applyPostRatio(b.dataset.postRatio));
});
document.querySelectorAll('[data-status-ratio]').forEach((b) => {
  b.addEventListener('click', () => applyStatusRatio(b.dataset.statusRatio));
});

// ---- caption tools: #hashtag / @mention insert + mention sujhav + counter
function attachCaptionTools(field, box, maxLen) {
  if (!field || !box || box.dataset.toolsDone) return;
  box.dataset.toolsDone = '1';
  const tagBtn = el('button', 'caption-tool-btn', '# Hashtag');
  tagBtn.type = 'button';
  const mentionBtn = el('button', 'caption-tool-btn', '@ Mention');
  mentionBtn.type = 'button';
  const counter = el('span', 'caption-counter', `0/${maxLen}`);
  const suggest = el('div', 'mention-suggest');
  suggest.hidden = true;
  const insert = (token) => {
    const start = field.selectionStart != null ? field.selectionStart : field.value.length;
    const before = field.value.slice(0, start);
    const sep = before && !/\s$/.test(before) ? ' ' : '';
    field.value = before + sep + token + field.value.slice(start);
    const pos = (before + sep + token).length;
    field.focus();
    try { field.setSelectionRange(pos, pos); } catch { /* ignore */ }
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  tagBtn.addEventListener('click', () => insert('#'));
  mentionBtn.addEventListener('click', () => insert('@'));
  let timer = null;
  field.addEventListener('input', () => {
    counter.textContent = `${field.value.length}/${maxLen}`;
    const upto = field.value.slice(0, field.selectionStart != null ? field.selectionStart : field.value.length);
    const m = upto.match(/@([a-z0-9_]{1,20})$/i);
    clearTimeout(timer);
    if (!m) { suggest.hidden = true; suggest.textContent = ''; return; }
    timer = setTimeout(async () => {
      try {
        const data = await api(`/api/users/search?q=${encodeURIComponent(m[1])}`);
        suggest.textContent = '';
        for (const u of (data.users || []).slice(0, 5)) {
          const chip = el('button', 'mention-chip');
          chip.type = 'button';
          chip.appendChild(nameNode(`@${u.username}`, u, 'mention-chip-name', { hideTitle: true }));
          chip.addEventListener('click', () => {
            const pos = field.selectionStart != null ? field.selectionStart : field.value.length;
            const before = field.value.slice(0, pos).replace(/@[a-z0-9_]{1,20}$/i, `@${u.username} `);
            field.value = before + field.value.slice(pos);
            suggest.hidden = true;
            field.focus();
            try { field.setSelectionRange(before.length, before.length); } catch { /* ignore */ }
            field.dispatchEvent(new Event('input', { bubbles: true }));
          });
          suggest.appendChild(chip);
        }
        suggest.hidden = !suggest.childNodes.length;
      } catch { suggest.hidden = true; }
    }, 300);
  });
  box.append(tagBtn, mentionBtn, counter, suggest);
}
attachCaptionTools($('post-caption'), $('post-caption-tools'), 2200);
attachCaptionTools($('status-caption'), $('status-caption-tools'), 280);

// ---- drafts (localStorage: caption + chhota media, size note ke saath)
const DRAFT_KEY = 'ot-drafts-v1';
const DRAFT_MEDIA_LIMIT = 1800000; // dataUrl akshar; isse bada media draft me nahi
function loadDrafts() {
  try {
    const list = JSON.parse(localStorage.getItem(DRAFT_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function persistDrafts(list) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(list));
    return true;
  } catch {
    // jagah kam hai: sabse purane draft ka media hata kar dobara try karo
    const trimmed = list.map((d, i) => (i < list.length - 1 && (d.media || d.mediaArray)
      ? { ...d, media: null, mediaArray: null, mediaOmitted: true } : d));
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(trimmed)); return true; }
    catch { return false; }
  }
}
function draftSize(d) {
  let bytes = (d.caption || '').length;
  if (d.media) bytes += dataUrlBytes(d.media);
  if (d.mediaArray) for (const u of d.mediaArray) bytes += dataUrlBytes(u);
  return bytes;
}
function saveDraft(kind, data) {
  let media = data.media || null;
  let mediaArray = data.mediaArray && data.mediaArray.length ? data.mediaArray : null;
  let mediaOmitted = false;
  const mediaChars = (media ? media.length : 0)
    + (mediaArray ? mediaArray.reduce((sum, u) => sum + u.length, 0) : 0);
  if (mediaChars > DRAFT_MEDIA_LIMIT) {
    media = null; mediaArray = null; mediaOmitted = true;
  }
  const draft = {
    id: data.id || `d${Date.now()}`,
    kind,
    caption: data.caption || '',
    media,
    mediaArray,
    mediaKind: data.mediaKind || null,
    durationSeconds: data.durationSeconds || null,
    ratio: data.ratio || 'original',
    audience: data.audience || null,
    mediaOmitted,
    updatedAt: Date.now(),
  };
  const list = loadDrafts().filter((d) => d.id !== draft.id);
  list.unshift(draft);
  if (!persistDrafts(list.slice(0, 12))) {
    showToast('Draft save nahi hua — browser ki jagah bhari hai. Purane draft hatao.', 4500);
    return null;
  }
  return draft;
}
function deleteDraft(id) {
  if (!id) return;
  persistDrafts(loadDrafts().filter((d) => d.id !== id));
  renderPostDrafts();
  renderStatusDrafts();
}
function draftRow(d, onContinue) {
  const row = el('div', 'draft-row');
  const thumbUrl = d.mediaKind === 'image' ? (d.media || (d.mediaArray && d.mediaArray[0])) : null;
  if (thumbUrl) {
    const img = document.createElement('img');
    img.src = thumbUrl; img.alt = ''; img.className = 'draft-thumb';
    row.appendChild(img);
  } else {
    const icon = el('span', 'draft-thumb draft-thumb-icon');
    icon.appendChild(iconNode(d.mediaKind === 'video' ? 'video' : 'chat'));
    row.appendChild(icon);
  }
  const main = el('div', 'draft-main');
  main.appendChild(el('span', 'draft-caption', d.caption || '(bina caption)'));
  const when = new Date(d.updatedAt).toLocaleString('hi-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  main.appendChild(el('span', 'draft-meta',
    `${when} · ${fmtBytes(draftSize(d))}${d.mediaOmitted ? ' · media bada tha, draft me nahi rakha — dobara chuno' : ''}`));
  row.appendChild(main);
  const cont = el('button', 'btn primary small-btn', 'Pura karo'); cont.type = 'button';
  cont.addEventListener('click', () => onContinue(d));
  const del = el('button', 'icon-btn draft-del'); del.type = 'button';
  del.setAttribute('aria-label', 'Draft hatao'); del.title = 'Draft hatao';
  del.appendChild(iconNode('trash'));
  del.addEventListener('click', () => { deleteDraft(d.id); showToast('Draft hata diya.'); });
  row.append(cont, del);
  return row;
}
function renderDraftsInto(box, kind, onContinue) {
  if (!box) return;
  const drafts = loadDrafts().filter((d) => d.kind === kind);
  box.textContent = '';
  if (!drafts.length) { box.hidden = true; return; }
  box.hidden = false;
  box.appendChild(el('p', 'drafts-title', `Draft (${drafts.length}) — isi browser me save hai`));
  for (const d of drafts) box.appendChild(draftRow(d, onContinue));
  box.appendChild(el('p', 'muted small drafts-note',
    'Draft sirf isi phone/browser me rehta hai. Bada video/photo draft me nahi rakha jata, sirf caption bachta hai.'));
}
function renderPostDrafts() {
  renderDraftsInto($('post-drafts'), 'post', continuePostDraft);
}
function renderStatusDrafts() {
  renderDraftsInto($('status-drafts'), 'status', continueStatusDraft);
}
function resetPostCompose() {
  state.pendingPostMedia = null;
  state.pendingPostPhotos = null;
  state.pendingPostPhotosOriginal = null;
  state.currentPostDraftId = null;
  state.postRatio = 'original';
  syncRatioButtons('post-ratio', 'original');
  $('post-ratio-row').hidden = true;
  $('post-caption').value = '';
  $('post-caption').dispatchEvent(new Event('input', { bubbles: true }));
  $('post-preview-grid').hidden = true;
  $('post-preview-grid').textContent = '';
  $('post-preview-img').hidden = true;
  $('post-preview-img').removeAttribute('src');
  $('post-preview-img').style.aspectRatio = '';
  $('post-preview-video').hidden = true;
  $('post-preview-video').removeAttribute('src');
  $('post-compose-note').textContent = '';
  $('create-post-error').textContent = '';
}
function currentPostDraftData() {
  const data = { id: state.currentPostDraftId, caption: $('post-caption').value.trim(), ratio: state.postRatio };
  if (state.pendingPostPhotos && state.pendingPostPhotos.length > 1) {
    data.mediaArray = state.pendingPostPhotos;
    data.mediaKind = 'image';
  } else if (state.pendingPostMedia) {
    data.media = state.pendingPostMedia.media;
    data.mediaKind = state.pendingPostMedia.kind;
    data.durationSeconds = state.pendingPostMedia.durationSeconds || null;
  }
  return data;
}
function savePostDraft(announce) {
  const data = currentPostDraftData();
  if (!data.caption && !data.media && !data.mediaArray) {
    if (announce) $('create-post-error').textContent = 'Draft ke liye pehle photo/video chuno ya caption likho.';
    return null;
  }
  const draft = saveDraft('post', data);
  if (draft) {
    state.currentPostDraftId = draft.id;
    if (announce) {
      showToast(draft.mediaOmitted
        ? 'Draft save ho gaya (media bada tha, sirf caption rakha — media dobara chunna hoga).'
        : `Draft save ho gaya (${fmtBytes(draftSize(draft))}).`);
    }
    renderPostDrafts();
  }
  return draft;
}
async function continuePostDraft(d) {
  resetPostCompose();
  state.currentPostDraftId = d.id;
  $('post-caption').value = d.caption || '';
  $('post-caption').dispatchEvent(new Event('input', { bubbles: true }));
  if (d.mediaArray && d.mediaArray.length > 1) {
    state.pendingPostPhotosOriginal = [...d.mediaArray];
    state.pendingPostPhotos = [...d.mediaArray];
    const grid = $('post-preview-grid');
    grid.textContent = '';
    d.mediaArray.forEach((u, i) => {
      const cell = el('div', 'post-preview-cell');
      const img = document.createElement('img'); img.src = u; img.alt = `Photo ${i + 1}`;
      cell.appendChild(img);
      cell.appendChild(el('span', 'post-preview-num', String(i + 1)));
      grid.appendChild(cell);
    });
    grid.hidden = false;
    $('post-ratio-row').hidden = false;
    $('post-compose-note').textContent = 'Draft khul gaya. Caption check karke Share karo.';
  } else if (d.media && d.mediaKind === 'image') {
    state.pendingPostMedia = { media: d.media, originalMedia: d.media, kind: 'image' };
    $('post-preview-img').src = d.media;
    $('post-preview-img').hidden = false;
    $('post-ratio-row').hidden = false;
    $('post-compose-note').textContent = 'Draft khul gaya. Caption check karke Share karo.';
  } else if (d.media && d.mediaKind === 'video') {
    state.pendingPostMedia = { media: d.media, kind: 'video', durationSeconds: d.durationSeconds || undefined };
    $('post-preview-video').src = d.media;
    $('post-preview-video').hidden = false;
    $('post-compose-note').textContent = 'Draft khul gaya. Caption check karke Share karo.';
  } else {
    $('post-compose-note').textContent = d.mediaOmitted
      ? 'Draft ka caption aa gaya. Media bada tha isliye draft me nahi tha — photo/video dobara chuno.'
      : 'Draft khul gaya. Photo/video chuno ya text post Share karo.';
  }
  if (d.ratio && d.ratio !== 'original') await applyPostRatio(d.ratio);
  $('post-caption').focus();
}
$('btn-draft-post').addEventListener('click', () => {
  const draft = savePostDraft(true);
  if (draft) { resetPostCompose(); closeCreatePost({ skipDraft: true }); }
});
function saveStatusDraft(announce) {
  const pending = state.pendingStatusMedia;
  const caption = $('status-caption').value.trim();
  if (!pending && !caption) {
    if (announce) $('status-compose-note').textContent = 'Draft ke liye pehle photo/video ya caption chahiye.';
    return null;
  }
  const draft = saveDraft('status', {
    id: state.currentStatusDraftId,
    caption,
    media: pending ? pending.media : null,
    mediaKind: pending ? pending.kind : null,
    durationSeconds: pending ? pending.durationSeconds : null,
    ratio: state.statusRatio,
  });
  if (draft) {
    state.currentStatusDraftId = draft.id;
    if (announce) {
      showToast(draft.mediaOmitted
        ? 'Status draft save ho gaya (media bada tha, sirf caption rakha).'
        : `Status draft save ho gaya (${fmtBytes(draftSize(draft))}).`);
    }
    renderStatusDrafts();
  }
  return draft;
}
async function continueStatusDraft(d) {
  closeStatusSheet();
  clearPendingStatusMedia();
  state.currentStatusDraftId = d.id;
  $('status-caption').value = d.caption || '';
  $('status-caption').dispatchEvent(new Event('input', { bubbles: true }));
  $('status-media-compose').hidden = false;
  if (d.media && d.mediaKind === 'image') {
    state.pendingStatusMedia = { kind: 'image', media: d.media, originalMedia: d.media, previewUrl: null, durationSeconds: null };
    $('status-media-preview-img').src = d.media;
    $('status-media-preview-img').hidden = false;
    $('status-ratio-row').hidden = false;
    $('status-compose-note').textContent = 'Draft khul gaya. Caption check karke Share karo.';
  } else if (d.media && d.mediaKind === 'video') {
    state.pendingStatusMedia = { kind: 'video', media: d.media, previewUrl: null, durationSeconds: d.durationSeconds || null };
    const video = $('status-media-preview-video');
    video.src = d.media;
    video.hidden = false;
    $('status-compose-note').textContent = 'Draft khul gaya. Caption check karke Share karo.';
  } else {
    $('status-compose-note').textContent = 'Draft ka caption aa gaya. Photo/video dobara chuno, phir Share karo.';
  }
  if (d.ratio && d.ratio !== 'original') await applyStatusRatio(d.ratio);
  $('status-caption').focus();
}
$('btn-draft-status-media').addEventListener('click', () => {
  const draft = saveStatusDraft(true);
  if (draft) clearPendingStatusMedia();
});

// status viewer download/share
function currentStatusItem() {
  const viewer = state.statusViewer;
  return viewer ? viewer.items[viewer.index] : null;
}
$('btn-status-download').addEventListener('click', () => {
  const item = currentStatusItem();
  if (item && item.mediaUrl) downloadMedia(item.mediaUrl, `status-${item.username || 'user'}-${item.id}`);
});
$('btn-status-share').addEventListener('click', () => {
  const item = currentStatusItem();
  if (!item) return;
  pauseStatusForSticker();
  openShareSheet({
    title: 'Status share karo',
    text: `@${item.username || ''} ka OpenTalk status${item.caption || item.body ? `: ${item.caption || item.body}` : ''}`,
    url: item.username ? profileLink(item.username) : location.origin,
    mediaUrl: item.mediaUrl || null,
    mediaName: `status-${item.username || 'user'}-${item.id}`,
  });
});


// ---- Mere effects (You tab): owner ke diye hue (granted) me se chuno
state.effectTemplates = null;
state.effectTemplatesPromise = null;
state.myEffectsSignature = '';
const EFFECT_CATEGORIES = [
  ['frame', 'frames', 'Avatar frame'],
  ['name', 'nameEffects', 'Naam rang'],
  ['bg', 'backgrounds', 'Profile background'],
  ['badgeAnim', 'badgeAnims', 'Badge animation'],
];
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
function loadEffectTemplates() {
  if (state.effectTemplates) return Promise.resolve(state.effectTemplates);
  if (!state.effectTemplatesPromise) {
    state.effectTemplatesPromise = api('/api/effects/templates')
      .then((data) => { state.effectTemplates = normalizeTemplates(data); return state.effectTemplates; })
      .catch(() => { state.effectTemplatesPromise = null; return null; });
  }
  return state.effectTemplatesPromise;
}
function grantedIdMatches(granted, templateId) {
  const g = sanitizeEffectId(String(granted).split(/[:/]/).pop());
  const t = sanitizeEffectId(templateId);
  return g === t;
}
async function renderMyEffects(force = false) {
  const box = $('my-effects-body');
  if (!box || !state.me) return;
  const granted = Array.isArray(state.me.grantedEffects) ? state.me.grantedEffects : [];
  const signature = JSON.stringify([state.me.id, granted, state.me.effects || {}, state.me.badge]);
  if (!force && signature === state.myEffectsSignature && box.dataset.built) return;
  state.myEffectsSignature = signature;
  const templates = await loadEffectTemplates();
  if (!state.me) return;
  box.textContent = '';
  box.dataset.built = '1';
  const current = state.me.effects || {};
  // Preview: avatar + naam + badge, chune hue effect ke saath live
  const preview = el('div', 'my-effects-preview');
  const previewAvatar = avatarNode(state.me.name, state.me.username, false, state.me.avatar, state.me);
  const previewName = el('span', '');
  preview.append(previewAvatar, previewName);
  box.appendChild(preview);
  const syncPreview = (fx) => {
    const source = { ...state.me, effects: fx };
    applyFrameEffect(previewAvatar, source);
    applyBgEffect(preview, source);
    previewName.textContent = '';
    previewName.appendChild(nameNode(state.me.name || `@${state.me.username}`, source, 'profile-name', { tapNote: true }));
  };
  syncPreview(current);

  if (!templates) {
    box.appendChild(el('p', 'muted small',
      'Effects ki list abhi nahi aayi. Internet check karke You tab dobara kholo.'));
    return;
  }
  const grantedByCategory = {};
  let grantedCount = 0;
  for (const [key, templateKey] of EFFECT_CATEGORIES) {
    grantedByCategory[key] = templates[templateKey].filter((t) => granted.some((g) => grantedIdMatches(g, t.id)));
    // abhi laga hua effect granted list me na ho to bhi dikhao (hataya ja sake)
    const cur = current[key];
    if (cur && cur !== 'none' && !grantedByCategory[key].some((t) => grantedIdMatches(cur, t.id))) {
      const tpl = templates[templateKey].find((t) => grantedIdMatches(cur, t.id));
      grantedByCategory[key].push(tpl || { id: cur, label: cur });
    }
    grantedCount += grantedByCategory[key].length;
  }
  if (!grantedCount) {
    box.appendChild(el('p', 'muted small', state.me.isAdmin
      ? 'Abhi tumhe koi effect grant nahi hai. Admin Panel ke Special Effects tab se khud ko effect lagao aur grant karo, phir yahan se chun sakoge.'
      : 'Abhi owner ne tumhe koi special effect nahi diya hai. Jab owner effect dega, yahan se avatar frame, naam rang, profile background aur badge animation chun sakoge.'));
    return;
  }
  box.appendChild(el('p', 'muted small', 'Owner ke diye hue effects me se chuno. "Koi nahi" chunne se wo effect hat jayega.'));
  const grid = el('div', 'my-effects-grid');
  const selects = {};
  for (const [key, , label] of EFFECT_CATEGORIES) {
    const wrap = el('label', '', label);
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    const noneOpt = document.createElement('option');
    noneOpt.value = 'none'; noneOpt.textContent = 'Koi nahi';
    select.appendChild(noneOpt);
    for (const t of grantedByCategory[key]) {
      const opt = document.createElement('option');
      opt.value = t.id; opt.textContent = t.label;
      select.appendChild(opt);
    }
    select.value = current[key] && [...select.options].some((o) => o.value === current[key])
      ? current[key] : 'none';
    select.disabled = grantedByCategory[key].length === 0;
    select.addEventListener('change', () => {
      const fx = {};
      for (const [k] of EFFECT_CATEGORIES) fx[k] = selects[k].value;
      syncPreview(fx);
    });
    selects[key] = select;
    wrap.appendChild(select);
    grid.appendChild(wrap);
  }
  box.appendChild(grid);
  const msg = el('p', 'muted small');
  msg.setAttribute('role', 'status');
  const save = el('button', 'btn primary block', 'Effects save karo');
  save.type = 'button'; save.id = 'btn-save-my-effects';
  save.addEventListener('click', async () => {
    const fx = {};
    for (const [k] of EFFECT_CATEGORIES) fx[k] = selects[k].value;
    save.disabled = true;
    save.textContent = 'Save ho raha hai…';
    try {
      const data = await api('/api/me/effects', { method: 'PATCH', body: fx });
      if (data.user) state.me = { ...state.me, ...data.user };
      else if (data.effects) state.me.effects = data.effects;
      else state.me.effects = fx;
      state.myEffectsSignature = '';
      renderYou();
      showToast(data.message || 'Effects lag gaye.');
    } catch (e) {
      msg.textContent = e.message;
    } finally {
      save.disabled = false;
      save.textContent = 'Effects save karo';
    }
  });
  box.append(save, msg);
}


// ---------------------------------------------------------------- LifeVerse
// AI citizens ki duniya: har citizen par "AI Citizen / Bot" nishan saaf
// dikhta hai. Citizen follow/chat ho sakta hai, jawab AI likh kar aata hai.
function citizenPill() {
  return el('span', 'citizen-pill', '🤖 AI Citizen');
}
function citizenCardNode(citizen) {
  const card = el('button', 'citizen-card');
  card.type = 'button';
  const av = avatarNode(citizen.name, citizen.username, false, citizen.avatar, citizen);
  av.classList.add('citizen-avatar');
  card.appendChild(av);
  card.appendChild(nameNode(citizen.name || `@${citizen.username}`, citizen, 'citizen-name'));
  card.appendChild(el('span', 'muted small', `@${citizen.username}`));
  card.appendChild(citizenPill());
  if (citizen.personality) card.appendChild(el('span', 'citizen-personality', citizen.personality));
  const meta = el('span', 'citizen-meta muted small',
    `${citizen.moodEmoji || ''} ${citizen.moodLabel || ''}${citizen.city ? ` · 📍 ${citizen.city}` : ''}`);
  card.appendChild(meta);
  if (citizen.interests && citizen.interests.length) {
    card.appendChild(el('span', 'citizen-interests muted small',
      `Pasand: ${citizen.interests.join(', ')}`));
  }
  card.addEventListener('click', () => openCitizen(citizen.username));
  return card;
}
async function loadLifeVerse() {
  const citizensBox = $('lifeverse-citizens');
  const communitiesBox = $('lifeverse-communities');
  if (!citizensBox || !communitiesBox) return;
  try {
    const data = await api('/api/lifeverse');
    $('lifeverse-stats').textContent =
      `${data.stats.citizens} AI Citizens · ${data.stats.communities} mohalle · ${data.stats.friendships} AI dostiyan`;
    communitiesBox.textContent = '';
    for (const community of data.communities) {
      const chip = el('button', 'lifeverse-community-chip');
      chip.type = 'button';
      chip.appendChild(el('span', 'lifeverse-community-emoji', community.emoji));
      const text = el('span', 'lifeverse-community-text');
      text.appendChild(el('strong', '', community.name));
      text.appendChild(el('span', 'muted small',
        `${community.memberCount} citizen · ${community.postCount} post`));
      chip.appendChild(text);
      chip.addEventListener('click', () => openLifeVerseCommunity(community.id));
      communitiesBox.appendChild(chip);
    }
    citizensBox.textContent = '';
    for (const citizen of data.citizens) citizensBox.appendChild(citizenCardNode(citizen));
    $('lifeverse-empty').hidden = data.citizens.length > 0;
    if (!data.citizens.length) $('lifeverse-empty').textContent = 'Abhi koi AI Citizen nahi hai.';
  } catch (e) {
    $('lifeverse-empty').hidden = false;
    $('lifeverse-empty').textContent = e.message;
  }
}
function lifeVerseChips(label, items) {
  const wrap = el('div', 'lifeverse-chip-block');
  wrap.appendChild(el('h4', '', label));
  const row = el('div', 'lifeverse-chip-row');
  for (const item of items) row.appendChild(el('span', 'lifeverse-chip', item));
  wrap.appendChild(row);
  return wrap;
}
async function openCitizen(username) {
  const screen = $('lifeverse-screen');
  const body = $('lifeverse-body');
  screen.hidden = false;
  $('lifeverse-head-name').textContent = '🌍 LifeVerse';
  body.textContent = '';
  body.appendChild(el('p', 'empty muted', 'Citizen load ho raha hai…'));
  try {
    const data = await api(`/api/lifeverse/citizens/${encodeURIComponent(username)}`);
    const citizen = data.citizen;
    $('lifeverse-head-name').textContent = `@${citizen.username} · AI Citizen`;
    body.textContent = '';
    const head = el('div', 'citizen-detail-head');
    const av = avatarNode(citizen.name, citizen.username, false, citizen.avatar, citizen);
    av.classList.add('big');
    head.appendChild(av);
    const headText = el('div', 'citizen-detail-text');
    headText.appendChild(nameNode(citizen.name || `@${citizen.username}`, citizen, 'profile-name'));
    headText.appendChild(el('p', 'muted small', `@${citizen.username}`));
    headText.appendChild(citizenPill());
    headText.appendChild(el('p', 'muted small',
      `${citizen.moodEmoji} Mood: ${citizen.moodLabel}${citizen.city ? ` · 📍 ${citizen.city}` : ''} · ${citizen.followersCount} followers · ${citizen.friendsCount} AI dost`));
    head.appendChild(headText);
    body.appendChild(head);
    const actions = el('div', 'profile-actions');
    actions.appendChild(followButton(
      { username: citizen.username, isFollowing: citizen.isFollowing }, () => loadLifeVerse()));
    const chatBtn = el('button', 'btn primary small-btn', 'Chat karo');
    chatBtn.type = 'button';
    chatBtn.addEventListener('click', async () => {
      chatBtn.disabled = true;
      try {
        const chatData = await api(
          `/api/lifeverse/citizens/${encodeURIComponent(citizen.username)}/chat`,
          { method: 'POST' });
        screen.hidden = true;
        document.querySelector('[data-tab="chats"]').click();
        await loadChats();
        openChat(chatData.chat.id);
      } catch (e) { alert(e.message); }
      finally { chatBtn.disabled = false; }
    });
    actions.appendChild(chatBtn);
    const profileBtn = el('button', 'btn ghost small-btn', 'Profile dekho');
    profileBtn.type = 'button';
    profileBtn.addEventListener('click', () => { screen.hidden = true; openProfile(citizen.username); });
    actions.appendChild(profileBtn);
    body.appendChild(actions);
    if (citizen.story) {
      const story = el('section', 'lifeverse-section');
      story.appendChild(el('h4', '', 'Meri kahani'));
      story.appendChild(el('p', '', citizen.story));
      body.appendChild(story);
    }
    if (citizen.personality) {
      const pers = el('section', 'lifeverse-section');
      pers.appendChild(el('h4', '', 'Personality'));
      pers.appendChild(el('p', '', citizen.personality));
      body.appendChild(pers);
    }
    if (citizen.traits && citizen.traits.length) {
      body.appendChild(lifeVerseChips('Swabhaav', citizen.traits));
    }
    if (citizen.interests && citizen.interests.length) {
      body.appendChild(lifeVerseChips('Pasand', citizen.interests));
    }
    if (citizen.communities && citizen.communities.length) {
      const sec = el('section', 'lifeverse-section');
      sec.appendChild(el('h4', '', 'Mere mohalle'));
      const row = el('div', 'lifeverse-chip-row');
      for (const community of citizen.communities) {
        const chip = el('button', 'lifeverse-chip lifeverse-chip-btn',
          `${community.emoji} ${community.name}`);
        chip.type = 'button';
        chip.addEventListener('click', () => openLifeVerseCommunity(community.id));
        row.appendChild(chip);
      }
      sec.appendChild(row);
      body.appendChild(sec);
    }
    if (citizen.friends && citizen.friends.length) {
      const sec = el('section', 'lifeverse-section');
      sec.appendChild(el('h4', '', 'AI dost'));
      const grid = el('div', 'lifeverse-citizens');
      for (const friend of citizen.friends) grid.appendChild(citizenCardNode(friend));
      sec.appendChild(grid);
      body.appendChild(sec);
    }
    if (citizen.diary && citizen.diary.length) {
      const sec = el('section', 'lifeverse-section');
      sec.appendChild(el('h4', '', '📔 Memory diary'));
      for (const entry of citizen.diary) {
        const row = el('div', 'citizen-diary-row');
        row.appendChild(el('p', '', entry.body));
        row.appendChild(el('p', 'muted small', fmtTime(entry.createdAt)));
        sec.appendChild(row);
      }
      body.appendChild(sec);
    }
    const postsSec = el('section', 'lifeverse-section');
    postsSec.appendChild(el('h4', '', 'Citizen ki post'));
    if (citizen.posts && citizen.posts.length) {
      for (const post of citizen.posts) postsSec.appendChild(postCard(post));
    } else {
      postsSec.appendChild(el('p', 'muted small', 'Abhi koi post nahi hai.'));
    }
    body.appendChild(postsSec);
    body.appendChild(el('p', 'muted small lifeverse-tagline-foot',
      `LifeVerse — ${data.tagline || 'Two Worlds. One Social Network.'}`));
  } catch (e) {
    body.textContent = '';
    body.appendChild(el('p', 'empty muted', e.message));
  }
}
async function openLifeVerseCommunity(id) {
  const screen = $('lifeverse-screen');
  const body = $('lifeverse-body');
  screen.hidden = false;
  body.textContent = '';
  body.appendChild(el('p', 'empty muted', 'Mohalla load ho raha hai…'));
  try {
    const data = await api(`/api/lifeverse/communities/${id}`);
    const community = data.community;
    $('lifeverse-head-name').textContent = `${community.emoji} ${community.name}`;
    body.textContent = '';
    const hero = el('section', 'lifeverse-hero');
    hero.appendChild(el('p', 'lifeverse-kicker', `${community.emoji} LifeVerse mohalla`));
    hero.appendChild(el('h3', 'lifeverse-title', community.name));
    if (community.description) hero.appendChild(el('p', 'muted small', community.description));
    hero.appendChild(el('p', 'muted small',
      `${community.memberCount} AI Citizens · ${community.postCount} post · ${data.tagline || ''}`));
    body.appendChild(hero);
    const form = el('div', 'channel-post-form');
    const input = el('textarea', 'channel-post-input');
    input.maxLength = 2200;
    input.rows = 3;
    input.placeholder = `${community.name} me apni post likho…`;
    const btns = el('div', 'channel-post-btns');
    const postBtn = el('button', 'btn primary small-btn', 'Post karo');
    postBtn.type = 'button';
    postBtn.addEventListener('click', async () => {
      const caption = input.value.trim();
      if (!caption) return;
      postBtn.disabled = true;
      try {
        await api(`/api/lifeverse/communities/${id}/posts`,
          { method: 'POST', body: { caption } });
        input.value = '';
        openLifeVerseCommunity(id);
      } catch (e) { alert(e.message); }
      finally { postBtn.disabled = false; }
    });
    btns.appendChild(postBtn);
    form.append(input, btns);
    body.appendChild(form);
    if (data.citizens && data.citizens.length) {
      const sec = el('section', 'lifeverse-section');
      sec.appendChild(el('h4', '', 'Yahan ke AI Citizens'));
      const grid = el('div', 'lifeverse-citizens');
      for (const citizen of data.citizens) grid.appendChild(citizenCardNode(citizen));
      sec.appendChild(grid);
      body.appendChild(sec);
    }
    const postsSec = el('section', 'lifeverse-section');
    postsSec.appendChild(el('h4', '', 'Mohalle ki post'));
    if (data.posts && data.posts.length) {
      for (const post of data.posts) postsSec.appendChild(postCard(post));
    } else {
      postsSec.appendChild(el('p', 'muted small', 'Abhi is mohalle me koi post nahi hai. Pehli post tum karo!'));
    }
    body.appendChild(postsSec);
  } catch (e) {
    body.textContent = '';
    body.appendChild(el('p', 'empty muted', e.message));
  }
}
$('btn-close-lifeverse').addEventListener('click', () => { $('lifeverse-screen').hidden = true; });

// ---------------------------------------------------------------- boot
hydrateIcons();
rememberQrUserFromUrl();
(async () => {
  const googleError = new URLSearchParams(location.search).get('google_error');
  if (googleError) {
    history.replaceState(null, '', location.pathname);
  }
  try {
    const data = await api('/api/me');
    state.me = data.user;
    afterLogin();
  } catch (e) {
    const suspended = e && /suspend|band/.test(e.message || '');
    const pending = sessionStorage.getItem('ot-pending-user')
      || sessionStorage.getItem('ot-pending-post');
    if (!suspended && !pending && !googleError) {
      enterGuest();
    } else {
      hideSplash();
      showView('view-login');
      if (suspended) $('login-error').textContent = e.message;
      else if (googleError) {
        $('login-error').textContent =
          GOOGLE_ERROR_MESSAGES[googleError] || GOOGLE_ERROR_MESSAGES.failed;
      }
    }
  }
})();
