'use strict';
/* Splash failsafe sabse pehle: baad me koi galti ho tab bhi splash hate. */
setTimeout(function () {
  var sp = document.getElementById('splash');
  if (sp) { sp.classList.add('splash-hide'); setTimeout(function () { sp.remove(); }, 500); }
}, 6000);
/* OpenTalk frontend. Saara user text textContent se render hota hai (XSS-safe). */
const $ = (id) => document.getElementById(id);
let splashHidden = false;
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
  pendingSends: [],
  sendTimers: new Map(),
  pendingVoiceNote: null,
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
  'thumbs-up': '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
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
  star: '<path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.11 6.47L12 17.35l-5.81 3.05L7.3 13.93 2.6 9.35l6.5-.95Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  timer: '<path d="M10 2h4"/><path d="M12 14l3-3"/><circle cx="12" cy="14" r="8"/>',
  'map-pin': '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  poll: '<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>',
  palette: '<circle cx="12" cy="12" r="9"/><circle cx="8.5" cy="10" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="10" r="1" fill="currentColor" stroke="none"/><path d="M12 21a2.5 2.5 0 0 1 0-5h2.5a4.5 4.5 0 0 0 0-9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  type: '<path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2"/><path d="M12 4v16M9 20h6"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  navigation: '<path d="m3 11 19-8-8 19-2.5-8.5Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/>',
  languages: '<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>',
  translate: '<path d="M4 5h9"/><path d="M9 3v2c0 4.4-2.5 8.4-6 10"/><path d="m5 9 3.5 3.5L12 9"/><path d="m13 21 4-9 4 9"/><path d="M14.5 17.5h5"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  hand: '<path d="M18 11V6.5a1.5 1.5 0 0 0-3 0V11m0-5.5v-2a1.5 1.5 0 0 0-3 0V11m0-7.5a1.5 1.5 0 0 0-3 0V12m6-1a1.5 1.5 0 0 1 3 0v3c0 4-2.5 7-7 7s-6-2-7.5-5L2.6 12c-.4-1 .8-1.9 1.7-1.3L6 12V6.5a1.5 1.5 0 0 1 3 0"/>',
  flame: '<path d="M12 22c4.4 0 7-2.8 7-6.5 0-3-2-5.5-3.5-7C14 6.8 13 5 13 2c-3 2-5 4.8-5 8-1-.7-1.7-1.7-2-3-1.2 1.6-2 3.5-2 5.5C4 18.2 7 22 12 22Z"/>',
  'pen-check': '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/><path d="m9 11 2 2 4-4"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M15 9.2c-.7-1-4.3-1.2-5.2.3-.8 1.4.7 2.3 2.2 2.7 1.7.4 3.2 1.2 2.4 2.8-.8 1.5-4.4 1.3-5.4 0"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M12 8v13"/><path d="M12 8H7.5a2.5 2.5 0 1 1 2.5-2.5c0 1.4 2 2.5 2 2.5ZM12 8h4.5A2.5 2.5 0 1 0 14 5.5C14 6.9 12 8 12 8Z"/>',
  flower: '<circle cx="12" cy="12" r="2.6"/><path d="M12 2.8a3 3 0 0 1 3 3c0 2-1.3 3.6-3 3.6S9 7.8 9 5.8a3 3 0 0 1 3-3ZM21.2 12a3 3 0 0 1-3 3c-2 0-3.6-1.3-3.6-3s1.6-3 3.6-3a3 3 0 0 1 3 3ZM12 21.2a3 3 0 0 1-3-3c0-2 1.3-3.6 3-3.6s3 1.6 3 3.6a3 3 0 0 1-3 3ZM2.8 12a3 3 0 0 1 3-3c2 0 3.6 1.3 3.6 3s-1.6 3-3.6 3a3 3 0 0 1-3-3Z"/>',
  cake: '<path d="M4 21h16M5 21v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6"/><path d="M5 16c2 1.4 4 1.4 6 0s4-1.4 6 0 2 .8 2 .8M12 9V6"/><path d="M12 3.2c.8.8.8 1.8 0 2.6-.8-.8-.8-1.8 0-2.6Z"/>',
  trophy: '<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0Z"/><path d="M7 6H4a2 2 0 0 0 2 4h1M17 6h3a2 2 0 0 1-2 4h-1"/>',
  crown: '<path d="m3 8 4.5 3.5L12 5l4.5 6.5L21 8l-1.6 9H4.6Z"/><path d="M5 20h14"/>',
  rocket: '<path d="M5 15c-1.5 1.2-2 5-2 5s3.8-.5 5-2M14 4c3-2 7-2 7-2s0 4-2 7l-8.5 8.5a2.1 2.1 0 0 1-3-3Z"/><circle cx="15" cy="9" r="2"/><path d="m9 12-4-1 2.5-2.5M12 15l1 4 2.5-2.5"/>',
  tea: '<path d="M4 10h13v5a5 5 0 0 1-5 5h-3a5 5 0 0 1-5-5Z"/><path d="M17 11h1.5a2.5 2.5 0 0 1 0 5H17M7 6c0-1.2 1-1.3 1-2.5M11 6c0-1.2 1-1.3 1-2.5"/>',
  candy: '<circle cx="12" cy="12" r="4.5"/><path d="M8.5 8.5 3 5l1.5 4L3 13l5.5-1.5M15.5 15.5 21 19l-1.5-4L21 11l-5.5 1.5"/>',
  balloon: '<path d="M12 3a6 6 0 0 1 6 6c0 4-3.5 7-6 7s-6-3-6-7a6 6 0 0 1 6-6Z"/><path d="m10.5 16 1.5 2 1.5-2M12 18c0 2-2 2-2 4"/>',
  chocolate: '<rect x="5" y="4" width="14" height="16" rx="2"/><path d="M5 9.3h14M5 14.6h14M12 4v16"/>',
  teddy: '<circle cx="7" cy="6" r="2.6"/><circle cx="17" cy="6" r="2.6"/><circle cx="12" cy="10" r="5"/><ellipse cx="12" cy="17.5" rx="5" ry="4"/><circle cx="10" cy="9.5" r=".6" fill="currentColor"/><circle cx="14" cy="9.5" r=".6" fill="currentColor"/><path d="M11 12h2"/>',
  coffee: '<path d="M4 9h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 5.5c0-1.2 1-1.3 1-2.5M12 5.5c0-1.2 1-1.3 1-2.5"/>',
  medal: '<circle cx="12" cy="14" r="5"/><path d="m12 11.5 1 2 2.2.3-1.6 1.6.4 2.2-2-1-2 1 .4-2.2-1.6-1.6L11 13.5Z"/><path d="m8.5 9.8-2-6.8h4l1.5 4 1.5-4h4l-2 6.8"/>',
  guitar: '<path d="m13 5 6-2-1 6"/><path d="M13.5 6.5 8 12"/><path d="M8 12a4.5 4.5 0 1 0 4 7 4.5 4.5 0 0 0 3-7.5L11 8a4.5 4.5 0 0 0-3 4Z"/><circle cx="10" cy="15" r="1.6"/>',
  bike: '<circle cx="6" cy="17" r="3.5"/><circle cx="18" cy="17" r="3.5"/><path d="M6 17 10 9h5l3 8M10 9 8.5 5H6M15 9l-1.5-4H16"/>',
  gem: '<path d="M7 3h10l4 6-9 12L3 9Z"/><path d="M3 9h18M12 21 8.5 9 12 3l3.5 6L12 21"/>',
  ring: '<circle cx="12" cy="15" r="6"/><path d="m9 6 3-3 3 3-3 3Z"/><path d="M9 6h6"/>',
  car: '<path d="M4 16 6 9a2 2 0 0 1 2-1.5h8A2 2 0 0 1 18 9l2 7"/><path d="M3 16h18v4h-2.5M3 20h2.5"/><circle cx="7.5" cy="18" r="1.8"/><circle cx="16.5" cy="18" r="1.8"/><path d="M9.3 18h5.4"/>',
  yacht: '<path d="M4 15h16l-2.5 5h-11Z"/><path d="M12 15V4l7 8h-7ZM12 7 7 12h5"/>',
  plane: '<path d="M2.5 12 21 4l-5 16-3.5-6.5Z"/><path d="M12.5 13.5 21 4"/>',
  island: '<path d="M12 13c0-4 1-7 4-9M12 13c-1-3.5-3.5-5.5-7-6M12 13c.5-3.5 2.5-6 6-6.5"/><path d="M3 20c3-2 6-2 9 0s6 2 9 0M5 16.5c2.5-1.5 5-1.5 7 0 2-1.5 4.5-1.5 7 0"/>',
  castle: '<path d="M5 21V9h3V5h3v4h2V5h3v4h3v12"/><path d="M3 21h18M10 21v-4a2 2 0 0 1 4 0v4"/>',
  palace: '<path d="M3 21h18M5 21v-8M9.5 21v-8M14.5 21v-8M19 21v-8"/><path d="m2.5 13 9.5-7 9.5 7Z"/><circle cx="12" cy="4" r="1.4"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2"/><circle cx="9" cy="9.5" r=".8" fill="currentColor"/><circle cx="15" cy="9.5" r=".8" fill="currentColor"/>',
  sparkles: '<path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
  'user-plus': '<circle cx="10" cy="8" r="4"/><path d="M2 21c0-4 3.5-6 8-6 2 0 3.8.5 5.2 1.4M19 14v6M16 17h6"/>',
  bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M8 4h8"/><circle cx="9" cy="13.5" r=".9" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r=".9" fill="currentColor" stroke="none"/><path d="M9.5 17h5"/>',
  seat: '<path d="M6 11V6a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v5"/><path d="M4 13a2 2 0 0 1 4 0v1h8v-1a2 2 0 0 1 4 0v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M6 20v1M18 20v1"/>',
};
function iconSvg(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS[name] || ICON_PATHS.chat}</svg>`;
}
// Saaf professional patli line wale icon har jagah (tab jaise hi style).
// AI realistic icon Rao ko bekar lage, isliye hata diye. Gift ke apne
// icon (public/gifts) waise hi rahe taaki gift pehchan me aaye.
function fillIcon(node, name) {
  node.textContent = '';
  node.innerHTML = iconSvg(name);
  return node;
}
function iconNode(name, className = 'icon') {
  return fillIcon(el('span', className), name);
}
// Patli line wale icon (design image jaise tab + Instagram jaisa like dil)
const LINE_ICON_PATHS = {
  heart: '<path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>',
  person: '<circle cx="12" cy="8" r="3.6"/><path d="M5 20c1.2-3.4 3.8-5 7-5s5.8 1.6 7 5"/>',
};
function lineIconNode(name, className = 'icon line-icon') {
  const node = el('span', className);
  node.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${LINE_ICON_PATHS[name] || LINE_ICON_PATHS.heart}</svg>`;
  return node;
}
function burstHeart() { return lineIconNode('heart', 'double-tap-heart'); }
function setIcon(node, name) {
  if (!node) return;
  node.textContent = '';
  node.appendChild(iconNode(name));
}
function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((node) => {
    if (!node.dataset.iconDone) {
      fillIcon(node, node.dataset.icon);
      node.dataset.iconDone = '1';
    }
  });
}
const AI_BANNERS = ['nebula', 'ocean', 'city', 'aurora', 'hearts', 'rocket'];
function hashPick(text, count) {
  let hash = 0;
  for (const ch of String(text || 'opentalk')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % count;
}
// Koi fake profile photo nahi: asal photo na ho to naam ka pehla akshar.
function defaultBannerUrl(username) {
  return `/banners/${AI_BANNERS[hashPick(username, AI_BANNERS.length)]}.webp`;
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
  if (resp.status === 401) {
    const err = new Error('Your login has ended. Please log in again.');
    err.status = 401;
    throw err;
  }
  if (!resp.ok) {
    const err = new Error(data.error || 'Something went wrong. Try again.');
    err.status = resp.status;
    throw err;
  }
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
  silver: 'Silver tick — special verified account',
  golden: 'Golden tick — most special verified account',
  owner: 'Owner — owner of OpenTalk',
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
    blue: 'A blue tick means this account is verified — it is a real identity account.',
    silver: 'A silver tick is given to special verified accounts — a level above the blue tick.',
    golden: 'A golden tick is given to the most special verified accounts.',
    owner: 'A crown means this is the account of the OpenTalk owner.',
    none: 'This account has no badge.',
  };
  if (typeof openGenericSheet === 'function') {
    openGenericSheet('What badges mean', (body) => {
      const row = el('p', 'badge-meaning-row');
      const b = badgeNode(info.kind);
      if (b) row.appendChild(b);
      row.appendChild(el('strong', '', BADGE_LABELS[info.kind] || 'Badge'));
      body.appendChild(row);
      body.appendChild(el('p', 'muted', meanings[info.kind] || meanings.none));
      if (info.title) {
        body.appendChild(el('p', 'muted', `The pill next to the name "${info.title}" is a special title for this account, given by the admin.`));
      }
      body.appendChild(el('p', 'muted small', 'Only the admin can give badges and titles. A badge cannot be bought or added by yourself.'));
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
const GOOGLE_SETUP_MSG = 'Google login setup is not done yet. Log in with an email code for now.';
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
  cancelled: 'Google login stopped in between. Try again or log in with an email code.',
  state: 'The Google login link is old. Tap Continue with Google again.',
  unverified: 'Your Google email is not verified. Log in with an email code.',
  maintenance: 'The app is under maintenance. Log in again after a short time.',
  registration_closed: 'New accounts are closed for now. Try again later.',
  suspended: 'Your account has been suspended by the admin.',
  failed: 'Google login failed. Try again or log in with an email code.',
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
  for (const pane of ['chats', 'updates', 'reels', 'communities', 'voice', 'calls', 'you']) {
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
    like: 'Log in to like',
    comment: 'Log in to comment',
    share: 'Log in to share',
    save: 'Log in to save',
    chat: 'Log in to chat',
    post: 'Log in to post',
    login: 'Log in to OpenTalk',
  };
  openGenericSheet(labels[action] || labels.login, (body, close) => {
    const googleError = el('p', 'error');
    googleError.setAttribute('role', 'alert');
    body.appendChild(googleButton(googleError));
    body.appendChild(googleError);
    body.appendChild(el('p', 'muted small',
      'Log in with your Gmail account — your password stays with Google. '
      + 'Or get a 6-digit code on email below. No SIM or number needed. '
      + 'After logging in, you will come back to the same video.'));
    const emailLabel = el('label', '', 'Your email');
    const email = el('input', 'guest-signup-input');
    email.type = 'email'; email.autocomplete = 'email';
    email.placeholder = 'name@example.com';
    const sendBtn = el('button', 'btn primary block', 'Send code');
    sendBtn.type = 'button';
    const codeWrap = el('div', 'guest-signup-code');
    codeWrap.hidden = true;
    const sentMsg = el('p', 'muted small');
    const codeLabel = el('label', '', '6-digit code');
    const code = el('input', 'guest-signup-input');
    code.type = 'text'; code.inputMode = 'numeric';
    code.autocomplete = 'one-time-code'; code.maxLength = 6;
    code.placeholder = '123456';
    const verifyBtn = el('button', 'btn primary block', 'Log in');
    verifyBtn.type = 'button';
    const error = el('p', 'error');
    error.setAttribute('role', 'alert');
    codeWrap.append(sentMsg, codeLabel, code, verifyBtn);
    body.append(emailLabel, email, sendBtn, codeWrap, error);
    sendBtn.addEventListener('click', async () => {
      error.textContent = '';
      const value = email.value.trim();
      if (!value) { error.textContent = 'First enter your email.'; return; }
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
  const t = $('set-dark');
  if (t) t.checked = dark;
}
function appearanceMode() {
  return localStorage.getItem('ot-appearance')
    || (localStorage.getItem('ot-theme') === 'light' ? 'light' : 'dark');
}
function applyAppearance() {
  const mode = appearanceMode();
  const dark = mode === 'dark'
    || (mode === 'auto' && window.matchMedia
      && window.matchMedia('(prefers-color-scheme: dark)').matches);
  applyTheme(dark);
  const sel = $('set-appearance');
  if (sel) sel.value = mode;
}
function setAppearance(mode) {
  localStorage.setItem('ot-appearance', mode);
  localStorage.setItem('ot-theme', mode === 'dark' ? 'dark' : 'light');
  applyAppearance();
}
function applyFontSize() {
  const size = localStorage.getItem('ot-font-size') || 'medium';
  document.documentElement.dataset.fontSize = size;
  const sel = $('set-font-size');
  if (sel) sel.value = size;
}
applyAppearance();
applyFontSize();
if (window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  if (mq.addEventListener) mq.addEventListener('change', () => {
    if (appearanceMode() === 'auto') applyAppearance();
  });
}

// ---------------------------------------------------------------- login
async function sendCode() {
  const email = $('login-email').value.trim();
  $('login-error').textContent = '';
  if (!email) { $('login-error').textContent = 'First enter your email.'; return; }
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
        nativeLanguage: $('profile-native') ? $('profile-native').value : '',
        learningLanguage: $('profile-learning') ? $('profile-learning').value : '',
        country: $('profile-country') ? $('profile-country').value : '',
        proficiency: $('profile-proficiency') ? $('profile-proficiency').value : '',
        interests: $('profile-interests') ? $('profile-interests').value.trim() : '',
        learningGoals: $('profile-goals') ? $('profile-goals').value.trim() : '',
        dateOfBirth: $('profile-dob') ? $('profile-dob').value : '',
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
  else { $('tab-avatar').textContent = ''; $('tab-avatar').appendChild(lineIconNode('person', 'tab-line-icon')); }
  $('btn-remove-photo').hidden = !me.avatar;
  if (me.username) {
    $('you-qr').src = `/api/users/${encodeURIComponent(me.username)}/qr.png`;
    $('you-qr-username').textContent = `@${me.username}`;
    $('you-qr-link').textContent = profileLink(me.username);
  }
  setNameWithBadge($('you-name'), me.name || '', me, { tapNote: true });
  $('admin-link-card').hidden = !me.isAdmin;
  syncOwnerAssistantUi();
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
  fillLanguageSelects();
  if ($('you-native')) $('you-native').value = me.nativeLanguage || '';
  if ($('you-learning')) $('you-learning').value = me.learningLanguage || '';
  if ($('you-country')) $('you-country').value = me.country || '';
  if ($('you-age-group')) $('you-age-group').value = me.ageGroup || '';
  if ($('set-discover-visible')) $('set-discover-visible').checked = me.discoverVisible !== false;
  if ($('set-stranger-messages')) $('set-stranger-messages').value = me.strangerMessages || 'everyone';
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
const COUNTRY_CODES = { India:'IN', Pakistan:'PK', Bangladesh:'BD', Nepal:'NP', 'Sri Lanka':'LK', 'United States':'US', 'United Kingdom':'GB', Canada:'CA', Australia:'AU', UAE:'AE', 'Saudi Arabia':'SA', Japan:'JP', 'South Korea':'KR', China:'CN', Spain:'ES', France:'FR', Germany:'DE', Italy:'IT', Brazil:'BR', Mexico:'MX', Russia:'RU', Turkey:'TR', Indonesia:'ID', Egypt:'EG', Nigeria:'NG', Philippines:'PH', Vietnam:'VN', Thailand:'TH' };
function countryCode(country) { return COUNTRY_CODES[country] || String(country || '').slice(0, 2).toUpperCase(); }
function chatRow(chat) {
  const row = el('button', 'chat-row' + (state.currentChat && state.currentChat.id === chat.id ? ' active' : ''));
  const name = chat.type === 'group' ? chat.title : (chat.other ? chat.other.name : chat.title);
  const username = chat.other ? chat.other.username : null;
  const avWrap = el('span', 'avatar-wrap');
  avWrap.appendChild(avatarNode(name, username, chat.other && chat.other.online, chat.other && chat.other.avatar, chat.type === 'dm' ? chat.other : null));
  if (chat.other && chat.other.country) {
    const cc = el('span', 'country-badge', countryCode(chat.other.country));
    cc.title = chat.other.country; avWrap.appendChild(cc);
  }
  row.appendChild(avWrap);
  const main = el('div', 'chat-row-main');
  const top = el('div', 'chat-row-top');
  top.appendChild(nameNode(chat.title, chat.type === 'dm' ? chat.other : null));
  if (chat.lastMessage) top.appendChild(el('span', 'chat-time', fmtTime(chat.lastMessage.createdAt)));
  main.appendChild(top);
  const sub = el('div', 'chat-sub');
  const last = chat.lastMessage ? (chat.lastMessage.body || (chat.lastMessage.mediaUrl ? 'Photo / voice note' : 'Message')) : 'Start chat';
  const draft = chatDraft(chat.id);
  if (draft.trim()) {
    const d = el('span', 'chat-draft', `Draft: ${draft.trim()}`);
    sub.appendChild(d);
  } else {
    sub.textContent = last;
  }
  main.appendChild(sub);
  row.appendChild(main);
  if (chat.unread > 0) row.appendChild(el('span', 'unread-badge', String(chat.unread)));
  row.addEventListener('click', () => openChat(chat.id));
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); openChatPrefsMenu(chat); });
  addLongPress(row, () => openChatPrefsMenu(chat));
  return row;
}
function renderChatList() {
  const list = $('chat-list');
  list.textContent = '';
  const unreadTotal = state.chats.reduce((n, c) => n + (c.unread || 0), 0);
  const badge = $('talks-badge');
  if (badge) { badge.hidden = !unreadTotal; badge.textContent = unreadTotal > 99 ? '99+' : String(unreadTotal); }
  const filter = state.chatFilter || 'all';
  const active = state.chats.filter((c) => !c.archived)
    .filter((c) => filter === 'all' || (filter === 'online' && c.other && c.other.online)
      || (filter === 'unread' && c.unread > 0) || (filter === 'groups' && c.type === 'group'))
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  const archived = state.chats.filter((c) => c.archived);
  for (const chat of active) list.appendChild(chatRow(chat));
  if (archived.length) {
    const toggle = el('button', 'archived-toggle');
    toggle.type = 'button';
    toggle.appendChild(iconNode('archive'));
    toggle.appendChild(el('span', '', `Archived (${archived.length})`));
    toggle.appendChild(el('span', 'archived-arrow', state.showArchived ? 'Close' : 'Show'));
    toggle.addEventListener('click', () => { state.showArchived = !state.showArchived; renderChatList(); });
    list.appendChild(toggle);
    if (state.showArchived) for (const chat of archived) list.appendChild(chatRow(chat));
  }
  const emptyBox = $('chats-empty');
  if (!state.chats.length) {
    emptyBox.hidden = false;
  } else if (!active.length && !archived.length) {
    emptyBox.hidden = false;
    const title = emptyBox.querySelector('strong');
    const sub = emptyBox.querySelector('.muted');
    if (title) title.textContent = filter === 'online' ? 'No one is online' : filter === 'unread' ? 'No unread chats' : filter === 'groups' ? 'No groups yet' : 'No chats yet';
    if (sub) sub.textContent = 'Chats will show here when there are any.';
  } else {
    emptyBox.hidden = true;
    const title = emptyBox.querySelector('strong');
    const sub = emptyBox.querySelector('.muted');
    if (title) title.textContent = 'No chats yet';
    if (sub) sub.textContent = "Start a chat with a friend's @username.";
  }
}
function renderGroupList() {
  const groups = state.chats.filter(c => c.type === 'group');
  const list = $('group-list');
  list.textContent = '';
  for (const chat of groups) list.appendChild(chatRow(chat));
  $('groups-empty').hidden = groups.length > 0;
}

document.querySelectorAll('[data-chat-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.chatFilter = chip.dataset.chatFilter;
    document.querySelectorAll('[data-chat-filter]').forEach((c) => c.classList.toggle('active', c === chip));
    renderChatList();
  });
});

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
    for (const pane of ['chats', 'updates', 'reels', 'communities', 'voice', 'calls', 'you']) {
      $(`pane-${pane}`).hidden = pane !== name;
    }
    $('pane-calls').classList.remove('calls-overlay');
    if (name !== 'reels') pauseAllReels();
    $('btn-new-chat').hidden = name !== 'chats';
    if (name === 'updates') { loadStatuses(); loadFeed(true); }
    if (name === 'chats') loadNotes();
    if (name === 'you') { loadMySocial(); loadCloseFriends(); loadLearningTools(); loadCoinCard(); }
    if (name === 'communities') { if (window.loadFindPeople) loadFindPeople(); renderGroupList(); loadChannels(); loadDiscover(); loadLearningTools(); }
    if (name === 'updates') loadMoments(true);
    if (name === 'voice') loadRooms();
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
  setAppearance(document.documentElement.dataset.theme !== 'dark' ? 'dark' : 'light');
  $('menu-dropdown').hidden = true;
});
$('menu-privacy').addEventListener('click', () => { location.href = '/privacy'; });
$('menu-terms').addEventListener('click', () => { location.href = '/terms'; });
async function logout() {
  if (state.call) endCallLocal('Call ended.');
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* ignore */ }
  if (state.socket) state.socket.disconnect();
  state.me = null; state.chats = []; state.currentChat = null;
  state.guestReturn = null;
  exitGuestUi();
  showView('view-login');
}
$('menu-logout').addEventListener('click', logout);
if ($('menu-reels')) $('menu-reels').addEventListener('click', () => { $('menu-dropdown').hidden = true; showReelsPane(true); });
if ($('btn-moments-videos')) $('btn-moments-videos').addEventListener('click', () => showReelsPane(true));
if ($('btn-you-moments')) $('btn-you-moments').addEventListener('click', () => document.querySelector('[data-tab="updates"]').click());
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
    if (q.length >= 2) {
      try {
        const found = await api(`/api/search/messages?q=${encodeURIComponent(q)}`);
        const msgs = found.messages || [];
        if (msgs.length) {
          box.appendChild(el('p', 'search-section-title', 'Messages'));
          for (const m of msgs.slice(0, 10)) {
            const row = el('button', 'chat-search-row'); row.type = 'button';
            row.appendChild(iconNode('chat'));
            const main = el('span', 'feature-row-main');
            main.appendChild(el('span', 'chat-search-body', m.body || 'Message'));
            main.appendChild(el('span', 'muted small',
              `${m.chatTitle || m.senderName || 'Chat'} · ${fmtTime(m.createdAt)}`));
            row.appendChild(main);
            row.addEventListener('click', () => { box.hidden = true; openChat(m.chatId); });
            box.appendChild(row);
          }
        }
      } catch { /* message search fail chup rahe */ }
    }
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
async function loadOwnerContactRow() {
  const box = $('sheet-owner-contact');
  if (!box) return;
  box.textContent = '';
  try {
    const data = await api('/api/people');
    if (!data.owner) return;
    const owner = data.owner;
    const row = el('button', 'user-row owner-contact-row');
    row.type = 'button';
    row.appendChild(avatarNode(owner.name, owner.username, owner.online, owner.avatar, owner));
    const main = el('div', 'chat-row-main');
    main.appendChild(el('div', 'chat-name', 'Contact with Owner'));
    main.appendChild(el('div', 'chat-sub',
      `${owner.name || 'Owner'} · @${owner.username} · ${owner.assistantWillReply ? 'AI Assistant will reply' : (owner.online ? 'online now' : 'offline')}`));
    row.appendChild(main);
    row.addEventListener('click', () => startDm(owner.username));
    box.appendChild(row);
  } catch { /* owner row na aaye to new chat waise hi chalega */ }
}
function openSheet(kind) {
  $('sheet-backdrop').hidden = false;
  if (kind === 'chat') loadOwnerContactRow();
  $('sheet-error').textContent = '';
  $('sheet-new-chat').hidden = kind !== 'chat';
  $('sheet-new-group').hidden = kind !== 'group';
  $('sheet-title').textContent = kind === 'group' ? 'New group' : 'New chat';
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
function messagesStateNode(kind, title, detail, onRetry) {
  const box = el('div', `messages-state messages-state-${kind}`);
  box.appendChild(el('strong', '', title));
  if (detail) box.appendChild(el('span', '', detail));
  if (onRetry) {
    const btn = el('button', 'btn primary small-btn', 'Retry');
    btn.type = 'button';
    btn.addEventListener('click', onRetry);
    box.appendChild(btn);
  }
  return box;
}
function removeMessagesState() {
  const node = document.querySelector('#messages .messages-state');
  if (node) node.remove();
}
// Chat draft: likha hua message localStorage me, chat list me "Draft:" dikhta hai.
const CHAT_DRAFT_KEY = 'ot-chat-drafts-v1';
function loadChatDrafts() {
  try { return JSON.parse(localStorage.getItem(CHAT_DRAFT_KEY) || '{}') || {}; }
  catch { return {}; }
}
function chatDraft(chatId) {
  return String(loadChatDrafts()[chatId] || '');
}
function saveChatDraft() {
  if (!state.currentChat) return;
  const drafts = loadChatDrafts();
  const text = $('composer-input') ? $('composer-input').value : '';
  if (text.trim()) drafts[state.currentChat.id] = text;
  else delete drafts[state.currentChat.id];
  try { localStorage.setItem(CHAT_DRAFT_KEY, JSON.stringify(drafts)); } catch { /* ignore */ }
}
function restoreDraft(chatId) {
  const input = $('composer-input');
  if (input) input.value = chatDraft(chatId);
}
function clearDraft(chatId) {
  const drafts = loadChatDrafts();
  delete drafts[chatId];
  try { localStorage.setItem(CHAT_DRAFT_KEY, JSON.stringify(drafts)); } catch { /* ignore */ }
}
const CHAT_WALLPAPERS = [
  ['default', 'Default'], ['blue', 'Blue'], ['green', 'Green'], ['pink', 'Pink'],
  ['sand', 'Sand'], ['night', 'Night'], ['dots', 'Dots'], ['waves', 'Waves'],
];
function applyChatWallpaper(wallpaper) {
  const box = $('messages');
  if (!box) return;
  const name = CHAT_WALLPAPERS.some(([id]) => id === wallpaper) ? wallpaper : 'default';
  if (name === 'default') box.removeAttribute('data-wallpaper');
  else box.dataset.wallpaper = name;
}
function openWallpaperSheet() {
  if (!state.currentChat) return;
  const chatId = state.currentChat.id;
  const current = state.currentChat.wallpaper || 'default';
  openGenericSheet('Chat wallpaper', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Only you will see this wallpaper in this chat.'));
    const grid = el('div', 'wallpaper-grid');
    for (const [id, label] of CHAT_WALLPAPERS) {
      const btn = el('button', `wallpaper-choice${id === current ? ' active' : ''}`);
      btn.type = 'button';
      const swatch = el('span', 'wallpaper-swatch');
      swatch.dataset.wallpaper = id;
      btn.append(swatch, el('span', '', label));
      if (id === current) {
        const check = el('span', 'wallpaper-check');
        check.appendChild(iconNode('check'));
        btn.appendChild(check);
      }
      btn.addEventListener('click', async () => {
        try {
          const data = await api(`/api/chats/${chatId}/prefs`, {
            method: 'PATCH', body: { wallpaper: id },
          });
          if (state.currentChat && state.currentChat.id === chatId) {
            state.currentChat.wallpaper = data.prefs.wallpaper;
          }
          applyChatWallpaper(data.prefs.wallpaper);
          showToast('Wallpaper saved.');
          close();
        } catch (e) { showToast(e.message); }
      });
      grid.appendChild(btn);
    }
    body.appendChild(grid);
  });
}
if ($('chat-wallpaper')) $('chat-wallpaper').addEventListener('click', openWallpaperSheet);
function renderPinnedBar(chat) {
  const bar = $('pinned-bar');
  if (!bar) return;
  const pinned = chat && chat.pinnedMessage;
  bar.hidden = !pinned;
  if (pinned) {
    $('pinned-bar-text').textContent =
      `${pinned.senderName ? `${pinned.senderName}: ` : ''}${pinned.body || 'Message'}`;
    bar.dataset.messageId = pinned.id;
  } else {
    delete bar.dataset.messageId;
  }
}
if ($('pinned-bar-main')) $('pinned-bar-main').addEventListener('click', () => {
  const id = $('pinned-bar') && $('pinned-bar').dataset.messageId;
  const node = id && document.querySelector(`#messages .msg[data-message-id="${id}"]`);
  if (node) {
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    popEffect(node);
  } else showToast('Pinned message is not loaded in this chat yet.');
});
if ($('btn-unpin-message')) $('btn-unpin-message').addEventListener('click', async () => {
  if (!state.currentChat) return;
  try {
    const data = await api(`/api/chats/${state.currentChat.id}/pin-message`, {
      method: 'POST', body: { messageId: null },
    });
    state.currentChat.pinnedMessage = data.chat.pinnedMessage;
    renderPinnedBar(state.currentChat);
    showToast('Message unpinned.');
  } catch (e) { showToast(e.message); }
});
function disappearingLabel(seconds) {
  if (!seconds) return '';
  if (seconds === 86400) return '24 hours';
  if (seconds === 604800) return '7 days';
  if (seconds === 7776000) return '90 days';
  return `${Math.round(seconds / 3600)} hours`;
}
function renderDisappearingBanner(chat) {
  const banner = $('disappearing-banner');
  if (!banner) return;
  const seconds = chat ? Number(chat.disappearingSeconds) || 0 : 0;
  banner.hidden = !seconds;
  if (seconds) {
    $('disappearing-banner-text').textContent =
      `Disappearing messages are on. New messages delete themselves after ${disappearingLabel(seconds)}.`;
  }
}
function openDisappearingSheet() {
  if (!state.currentChat) return;
  const chatId = state.currentChat.id;
  const current = Number(state.currentChat.disappearingSeconds) || 0;
  openGenericSheet('Disappearing messages', (body, close) => {
    body.appendChild(el('p', 'muted small',
      'New messages in this chat will delete themselves after the chosen time.'));
    for (const [seconds, label] of [[0, 'Off'], [86400, '24 hours'], [604800, '7 days'], [7776000, '90 days']]) {
      const btn = el('button', `btn ${seconds === current ? 'primary' : 'ghost'} block`, label);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        try {
          const data = await api(`/api/chats/${chatId}/disappearing`, {
            method: 'POST', body: { seconds },
          });
          if (state.currentChat && state.currentChat.id === chatId) {
            state.currentChat.disappearingSeconds = data.chat.disappearingSeconds;
            renderDisappearingBanner(state.currentChat);
          }
          showToast(seconds ? `Disappearing messages on: ${label}.` : 'Disappearing messages off.');
          close();
        } catch (e) { showToast(e.message); }
      });
      body.appendChild(btn);
    }
  });
}
if ($('chat-disappearing')) $('chat-disappearing').addEventListener('click', openDisappearingSheet);
function openReminderSheet(message) {
  if (!message || !message.id) return;
  openGenericSheet('Remind me', (body, close) => {
    body.appendChild(el('p', 'muted small', 'OpenTalk will remind you about this message.'));
    const choices = [
      ['In 1 hour', Date.now() + 3600 * 1000],
      ['Tomorrow morning', (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); })()],
    ];
    for (const [label, remindAt] of choices) {
      const btn = el('button', 'btn ghost block', label);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/messages/${message.id}/remind`, {
            method: 'POST', body: { remindAt },
          });
          showToast('Reminder set.');
          close();
        } catch (e) { showToast(e.message); }
      });
      body.appendChild(btn);
    }
    const label = el('label', '', 'Or choose a time');
    const input = document.createElement('input');
    input.type = 'datetime-local';
    const save = el('button', 'btn primary block', 'Set reminder');
    save.type = 'button';
    save.addEventListener('click', async () => {
      const remindAt = input.value ? new Date(input.value).getTime() : NaN;
      if (!Number.isFinite(remindAt)) { showToast('Choose a reminder time.'); return; }
      try {
        await api(`/api/messages/${message.id}/remind`, {
          method: 'POST', body: { remindAt },
        });
        showToast('Reminder set.');
        close();
      } catch (e) { showToast(e.message); }
    });
    body.append(label, input, save);
  });
}
async function openChat(chatId) {
  const openSeq = (state.openChatSeq = (state.openChatSeq || 0) + 1);
  // Load hote hi saaf haal dikhao: purani chat ke message ya kaala khaali
  // hissa kabhi na dikhe.
  const known = (state.chats || []).find((c) => c.id === chatId);
  if (!state.currentChat || state.currentChat.id !== chatId) {
    state.currentChat = null;
    state.messages = [];
    $('chat-view').hidden = false;
    $('chat-placeholder').style.display = 'none';
    $('chat-title').textContent = known ? known.title : 'Chat';
    $('chat-subtitle').textContent = '';
    const box = $('messages');
    box.textContent = '';
    box.appendChild(messagesStateNode('loading', 'Loading messages…'));
  }
  try {
    const data = await api(`/api/chats/${chatId}/messages`);
    if (openSeq !== state.openChatSeq) return;
    state.currentChat = data.chat;
    state.currentChatMembers = data.members || [];
    state.messages = data.messages;
    reconcilePendingSends(data.messages);
    for (const pending of state.pendingSends) {
      if (pending.chatId === chatId) state.messages.push(pending);
    }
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
    stopTyping();
    hideTypingLine();
    clearComposerContext();
    clearChatPhoto();
    clearChatFile();
    closeChatSearch();
    updateChatMenuLabels();
    applyChatWallpaper(data.chat.wallpaper);
    renderPinnedBar(data.chat);
    renderStrangerBanner(data.chat);
    renderDisappearingBanner(data.chat);
    restoreDraft(chatId);
    updateComposerButtons();
    renderMessages();
    markRead();
    renderChatList();
    $('composer-input').focus();
  } catch (e) {
    if (openSeq !== state.openChatSeq) return;
    // Load fail: chat khuli rakho, saaf error + Retry dikhao. currentChat
    // khaali rakho taaki galti se purani chat me message na chala jaye.
    state.currentChat = null;
    state.messages = [];
    $('chat-view').hidden = false;
    $('chat-placeholder').style.display = 'none';
    if (known) $('chat-title').textContent = known.title;
    $('chat-subtitle').textContent = '';
    const box = $('messages');
    box.textContent = '';
    box.appendChild(messagesStateNode(
      'error',
      'Messages could not be loaded.',
      e.message || 'Please check your internet and try again.',
      () => openChat(chatId)
    ));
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
    item.appendChild(nameNode(member.id === state.me.id ? 'You' : (member.name || `@${member.username}`), member, 'group-member-name'));
    item.title = member.username ? `@${member.username}` : '';
    box.appendChild(item);
  }
}
function updateChatSubtitle(chat) {
  if (chat.type === 'saved') {
    $('chat-subtitle').textContent = 'Notes and files for yourself';
  } else if (chat.type === 'group') {
    $('chat-subtitle').textContent = `${chat.memberCount} people`;
  } else if (chat.other) {
    $('chat-subtitle').textContent = chat.other.online
      ? 'Online'
      : (chat.other.lastSeenAt ? `Last seen ${fmtTime(chat.other.lastSeenAt)}` : `@${chat.other.username}`);
  }
}
$('btn-back').addEventListener('click', () => {
  stopTyping();
  hideTypingLine();
  clearChatFile();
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
  if (!state.messages.length) {
    const saved = state.currentChat && state.currentChat.type === 'saved';
    box.appendChild(messagesStateNode(
      'empty',
      'No messages yet',
      saved ? 'Write a note or send a file to yourself.'
        : 'Say hello to start the conversation.'
    ));
    return;
  }
  for (const m of state.messages) {
    try {
      box.appendChild(messageNode(m));
    } catch (err) {
      // Ek kharab message poori chat kaali na kare: saaf fallback bubble.
      console.error('message render fail', err);
      const fallback = el('div', `msg ${m.senderId === state.me.id ? 'me' : 'them'}`,
        m.body || 'This message could not be shown.');
      fallback.dataset.messageId = m.id;
      box.appendChild(fallback);
    }
  }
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
    'Warning: this is an app/program file (' + (m.fileName || 'file') + ').\n'
    + 'Only download and open files sent by a trusted friend. '
    + 'An unknown file can harm your phone.\n\nDownload it?');
}
function fileBubbleNode(m) {
  const wrap = el('div', 'msg-file');
  const icon = el('span', 'msg-file-icon');
  icon.appendChild(iconNode('file'));
  icon.appendChild(el('span', 'msg-file-ext', fileExtLabel(m)));
  const main = el('span', 'msg-file-main');
  main.appendChild(el('span', 'msg-file-name', m.fileName || 'File'));
  main.appendChild(el('span', 'msg-file-sub',
    `${fmtFileSize(m.fileSize)}${m.dangerousFile ? ' · App/program file — open with care' : ''}`));
  const dl = el('button', 'msg-file-download');
  dl.type = 'button';
  dl.appendChild(iconNode('download'));
  dl.setAttribute('aria-label', 'File download');
  dl.title = 'Download';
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
  if (m.type === 'system') {
    const node = el('div', 'msg system');
    node.appendChild(iconNode('timer'));
    node.appendChild(el('span', '', m.body || ''));
    node.dataset.messageId = m.id;
    return node;
  }
  if (m.type === 'call') {
    const node = el('div', `msg system${m.callStatus === 'missed' || m.callStatus === 'rejected' ? ' missed' : ''}`);
    node.appendChild(iconNode(m.callKind === 'video' ? 'video' : 'phone'));
    node.appendChild(el('span', '', String(m.body || '').replace(/^[\u{1F4DE}\u{1F3A5}]\s*/u, '')));
    node.appendChild(el('span', 'meta', fmtTime(m.createdAt)));
    node.dataset.messageId = m.id;
    return node;
  }
  const mine = m.senderId === state.me.id;
  const node = el('div', `msg ${mine ? 'me' : 'them'}${m.deletedEveryone ? ' deleted' : ''}${m.localStatus ? ` ${m.localStatus}` : ''}`);
  node.dataset.messageId = m.id;
  if (m.clientMsgId) node.dataset.clientMsgId = m.clientMsgId;
  if (!mine && state.currentChat && state.currentChat.type === 'group') {
    const senderRow = el('div', 'sender-row');
    senderRow.appendChild(avatarNode(m.senderName, m.senderUsername, false, m.senderAvatar, m));
    senderRow.appendChild(nameNode(m.senderName ? `${m.senderName} · @${m.senderUsername}` : 'Deleted user', m, 'sender'));
    node.appendChild(senderRow);
  }
  if (m.forwarded && !m.deletedEveryone) {
    const fwd = el('div', 'msg-forwarded');
    fwd.appendChild(iconNode('forward'));
    fwd.appendChild(el('span', '', 'Forwarded'));
    node.appendChild(fwd);
  }
  if (m.replyTo && !m.deletedEveryone) {
    const quote = el('div', 'msg-quote');
    quote.appendChild(el('strong', '', m.replyTo.senderName || 'Message'));
    quote.appendChild(el('span', '', m.replyTo.body || (m.replyTo.type === 'image' ? 'Photo' : m.replyTo.type === 'audio' ? 'Voice note' : 'Message')));
    node.appendChild(quote);
  }
  if (m.deletedEveryone) {
    node.appendChild(el('div', 'msg-deleted-text', 'This message was deleted'));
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
    if (m.aiAssistant) node.appendChild(el('div', 'ai-assistant-label', 'AI Assistant'));
    if (m.type === 'gif' && m.gifUrl) {
      const img = document.createElement('img');
      img.src = m.gifUrl; img.alt = m.gifLabel || 'GIF'; img.loading = 'lazy';
      img.className = 'msg-gif';
      node.appendChild(img);
    } else if (m.type === 'gift') node.appendChild(giftMessageNode(m));
    else if (m.type === 'poll' && m.poll) node.appendChild(pollNode(m));
    else if (m.type === 'location' && m.location) node.appendChild(locationNode(m));
    else if (m.body) node.appendChild(el('div', m.type === 'sticker' ? 'msg-body sticker-msg' : 'msg-body', m.body));
  }
  if (m.corrections && m.corrections.length && !m.deletedEveryone) {
    const corrBox = el('div', 'msg-corrections');
    for (const c of m.corrections) {
      const item = el('div', 'msg-correction');
      const head = el('div', 'msg-correction-head');
      head.appendChild(iconNode('pen-check'));
      head.appendChild(el('strong', '', `Correction by @${c.authorUsername || 'user'}`));
      if (c.mine || mine) {
        const del = el('button', 'msg-correction-del'); del.type = 'button';
        del.appendChild(iconNode('trash'));
        del.setAttribute('aria-label', 'Delete correction');
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          try {
            const data = await api(`/api/message-corrections/${c.id}`, { method: 'DELETE' });
            if (data.message) applyMessageUpdate(data.message);
          } catch (err) { alert(err.message); }
        });
        head.appendChild(del);
      }
      item.appendChild(head);
      item.appendChild(el('div', 'msg-correction-text', c.correctedText));
      if (c.note) item.appendChild(el('div', 'msg-correction-note', c.note));
      corrBox.appendChild(item);
    }
    node.appendChild(corrBox);
  }
  if (m.reactions && m.reactions.length && !m.deletedEveryone) {
    const row = el('div', 'msg-reactions');
    for (const r of m.reactions) {
      const chip = el('button', `reaction-chip${r.mine ? ' mine' : ''}`, `${r.emoji}${r.count > 1 ? ` ${r.count}` : ''}`);
      chip.type = 'button';
      chip.title = 'Change or remove reaction';
      chip.addEventListener('click', (e) => { e.stopPropagation(); sendReaction(m, r.emoji); });
      row.appendChild(chip);
    }
    node.appendChild(row);
  }
  const meta = el('div', 'meta');
  if (m.starred && !m.deletedEveryone) {
    const st = iconNode('star', 'icon msg-star-icon');
    st.title = 'Starred';
    meta.appendChild(st);
  }
  if (m.expiresAt && !m.deletedEveryone) {
    const tm = iconNode('timer', 'icon msg-star-icon');
    tm.title = 'This message will delete itself';
    meta.appendChild(tm);
  }
  if (m.editedAt && !m.deletedEveryone) meta.appendChild(document.createTextNode('edited · '));
  meta.appendChild(document.createTextNode(fmtTime(m.createdAt) + ' '));
  if (mine && !m.deletedEveryone && !m.localStatus) {
    const tick = el('span', `tick${m.status === 'read' ? ' read' : ''}`);
    tick.appendChild(tickNode(m.status));
    meta.appendChild(tick);
  }
  if (m.localStatus === 'sending') {
    meta.appendChild(el('span', 'msg-send-state', 'Sending…'));
  }
  node.appendChild(meta);
  if (m.localStatus === 'failed') {
    if (m.sendError) node.appendChild(el('div', 'msg-send-error', m.sendError));
    const retryBtn = el('button', 'msg-retry-btn', 'Not sent — Tap to retry');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      retrySendMessage(m.clientMsgId);
    });
    node.appendChild(retryBtn);
  }
  if (!m.deletedEveryone && !m.localStatus) attachMessageGestures(node, m);
  return node;
}
function markRead() {
  if (!state.currentChat || !state.messages.length) return;
  const real = state.messages.filter((m) => Number.isInteger(m.id));
  if (!real.length) return;
  const lastId = real[real.length - 1].id;
  if (state.socket) state.socket.emit('chat:read', { chatId: state.currentChat.id, messageId: lastId });
  const chat = state.chats.find(c => c.id === state.currentChat.id);
  if (chat) { chat.unread = 0; renderChatList(); }
}

// ---- optimistic text send: bubble turant, ack par asal message, fail par retry
const SEND_TIMEOUT_MS = 10000;
function newClientMsgId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}
function clearSendTimer(clientMsgId) {
  const timer = state.sendTimers.get(clientMsgId);
  if (timer) { clearTimeout(timer); state.sendTimers.delete(clientMsgId); }
}
function replaceBubbleNode(oldId, m) {
  const node = document.querySelector(`#messages .msg[data-message-id="${oldId}"]`);
  if (node) node.replaceWith(messageNode(m));
}
function refreshPendingBubble(msg) {
  if (!state.currentChat || state.currentChat.id !== msg.chatId) return;
  if (!state.messages.includes(msg)) return;
  replaceBubbleNode(msg.id, msg);
}
function reconcilePendingSends(serverMessages) {
  const confirmed = new Set((serverMessages || []).map((m) => m.clientMsgId).filter(Boolean));
  if (!confirmed.size) return;
  state.pendingSends = state.pendingSends.filter((pending) => {
    if (!confirmed.has(pending.clientMsgId)) return true;
    clearSendTimer(pending.clientMsgId);
    return false;
  });
}
function confirmSentMessage(clientMsgId, serverMessage) {
  if (clientMsgId) clearSendTimer(clientMsgId);
  state.pendingSends = state.pendingSends.filter((x) => x.clientMsgId !== clientMsgId);
  if (!serverMessage || !state.currentChat || serverMessage.chatId !== state.currentChat.id) {
    loadChats();
    return;
  }
  const localIdx = clientMsgId
    ? state.messages.findIndex((x) => x.clientMsgId === clientMsgId && x.localStatus) : -1;
  const realIdx = state.messages.findIndex((x) => x.id === serverMessage.id);
  if (realIdx >= 0 && realIdx !== localIdx) {
    // Broadcast pehle aa gaya tha: optimistic bubble hatao, dohra na bane.
    if (localIdx >= 0) {
      const local = state.messages[localIdx];
      state.messages.splice(localIdx, 1);
      const node = document.querySelector(`#messages .msg[data-message-id="${local.id}"]`);
      if (node) node.remove();
    }
    const idx = state.messages.findIndex((x) => x.id === serverMessage.id);
    state.messages[idx] = serverMessage;
    replaceBubbleNode(serverMessage.id, serverMessage);
  } else if (localIdx >= 0) {
    const localId = state.messages[localIdx].id;
    state.messages[localIdx] = serverMessage;
    replaceBubbleNode(localId, serverMessage);
  } else {
    upsertMessage(serverMessage);
  }
  loadChats();
}
function failSentMessage(msg, error) {
  clearSendTimer(msg.clientMsgId);
  if (!state.pendingSends.includes(msg)) return; // pehle hi confirm ho chuka
  msg.localStatus = 'failed';
  msg.sendError = error && error.message ? error.message : null;
  refreshPendingBubble(msg);
}
function attemptSendMessage(msg) {
  msg.localStatus = 'sending';
  msg.sendError = null;
  refreshPendingBubble(msg);
  clearSendTimer(msg.clientMsgId);
  state.sendTimers.set(msg.clientMsgId, setTimeout(() => {
    if (msg.localStatus === 'sending') failSentMessage(msg, null);
  }, SEND_TIMEOUT_MS));
  const payload = {
    chatId: msg.chatId,
    body: msg.body,
    replyToId: msg.replyToId || undefined,
    clientMsgId: msg.clientMsgId,
  };
  if (state.socket && state.socket.connected) {
    msg.transport = 'socket';
    state.socket.emit('message:send', payload, (ack) => {
      if (ack && ack.ok && ack.message) confirmSentMessage(msg.clientMsgId, ack.message);
      else failSentMessage(msg, new Error((ack && ack.error) || 'Message was not sent.'));
    });
  } else {
    msg.transport = 'http';
    api(`/api/chats/${msg.chatId}/messages`, { method: 'POST', body: payload })
      .then((data) => {
        if (data.message) confirmSentMessage(msg.clientMsgId, data.message);
        else failSentMessage(msg, new Error('Message was not sent.'));
      })
      .catch((err) => failSentMessage(msg, err));
  }
}
function retrySendMessage(clientMsgId) {
  const msg = state.pendingSends.find((x) => x.clientMsgId === clientMsgId);
  if (!msg || msg.localStatus === 'sending') return;
  attemptSendMessage(msg); // wahi clientMsgId: server dohra nahi banayega
}
function markStuckSendingAsFailed() {
  for (const msg of [...state.pendingSends]) {
    if (msg.localStatus === 'sending' && msg.transport === 'socket') {
      failSentMessage(msg, null);
    }
  }
}
function sendTextMessage(chatId, body, replyTo) {
  const clientMsgId = newClientMsgId();
  const msg = {
    id: `local-${clientMsgId}`,
    clientMsgId,
    chatId,
    senderId: state.me.id,
    senderName: state.me.name,
    type: 'text',
    body,
    replyTo: replyTo ? {
      id: replyTo.id,
      body: replyTo.body || (replyTo.type === 'image' ? 'Photo' : replyTo.type === 'audio' ? 'Voice note' : 'Message'),
      senderName: replyTo.senderName || 'Message',
      type: replyTo.type || 'text',
    } : null,
    replyToId: replyTo ? replyTo.id : null,
    reactions: [],
    createdAt: Date.now(),
    status: 'sending',
    localStatus: 'sending',
    sendError: null,
  };
  state.pendingSends.push(msg);
  if (state.currentChat && state.currentChat.id === chatId) {
    removeMessagesState();
    state.messages.push(msg);
    $('messages').appendChild(messageNode(msg));
    $('messages').scrollTop = $('messages').scrollHeight;
  }
  attemptSendMessage(msg);
  return msg;
}
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('composer-input');
  const body = input.value.trim();
  if (!state.currentChat || state.sendingComposer) return;
  state.sendingComposer = true;
  try {
    await submitComposer(body);
  } finally {
    state.sendingComposer = false;
    updateComposerButtons();
  }
});
async function submitComposer(body) {
  const input = $('composer-input');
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
    } catch (err) {
      alert(`${err.message}\nYour file and caption are still here — tap Send to try again.`);
    }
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
    } catch (err) {
      alert(`${err.message}\nYour photo and caption are still here — tap Send to try again.`);
    }
    return;
  }
  if (!body) return; // khaali message nahi jayega
  if (body.length > 4000) {
    alert('This message is too long. Keep it under 4000 characters.');
    return;
  }
  input.value = '';
  clearDraft(chatId);
  stopTyping();
  const replyTo = state.replyTo;
  clearComposerContext();
  // Reply ho ya aam text: bubble turant dikhta hai, fail par retry bubble
  // par hi milta hai — likha message gayab nahi hota.
  sendTextMessage(chatId, body, replyTo);
}
function updateComposerButtons() {
  const input = $('composer-input');
  const sendBtn = $('btn-send-message');
  const micBtn = $('btn-voice-note');
  if (!input || !sendBtn || !micBtn) return;
  const hasText = !!input.value.trim() || !!state.pendingChatPhoto || !!state.pendingChatFile;
  sendBtn.hidden = !hasText;
  micBtn.hidden = hasText;
}
$('composer-input').addEventListener('input', () => {
  saveChatDraft();
  updateComposerButtons();
  if (!state.socket || !state.currentChat) return;
  const isTyping = !!$('composer-input').value.trim();
  state.socket.emit('typing', { chatId: state.currentChat.id, isTyping });
  clearTimeout(state.typingTimer);
  if (isTyping) state.typingTimer = setTimeout(stopTyping, 2000);
});
function renderTypingLine() {
  const line = $('typing-line');
  const names = [...(state.typingUsers || new Map()).keys()];
  line.hidden = !names.length;
  if (names.length) {
    const shown = names.map((n) => (n === 'AI Assistant' ? n : `@${n}`));
    line.textContent = names.length === 1
      ? `${shown[0]} is typing…`
      : `${shown.join(', ')} are typing…`;
  }
}
function hideTypingLine() {
  if (state.typingUsers) state.typingUsers.clear();
  const line = $('typing-line');
  if (line) line.hidden = true;
}
function stopTyping() {
  if (state.socket && state.currentChat) {
    state.socket.emit('typing', { chatId: state.currentChat.id, isTyping: false });
  }
}
$('btn-chat-menu').addEventListener('click', () => {
  $('chat-dropdown').hidden = !$('chat-dropdown').hidden;
});
$('chat-scheduled').addEventListener('click', () => {
  $('chat-dropdown').hidden = true;
  if ($('btn-you-scheduled')) $('btn-you-scheduled').click();
});
$('chat-export').addEventListener('click', async () => {
  $('chat-dropdown').hidden = true;
  if (!state.currentChat) { alert('Open a chat first.'); return; }
  try {
    const data = await api(`/api/chats/${state.currentChat.id}/messages`);
    const lines = (data.messages || []).map((m) =>
      `[${new Date(m.createdAt).toLocaleString('en-IN')}] ${m.senderName || m.senderUsername || ''}: ${m.body || '[media]'}`);
    const blob = new Blob([lines.join('\n') || 'No messages yet.'], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'opentalk-chat.txt';
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (e) { alert(e.message); }
});
$('chat-block').addEventListener('click', async () => {
  $('chat-dropdown').hidden = true;
  if (!state.currentChat || !state.currentChat.other) { alert('Block works only in 1-1 chats.'); return; }
  if (!confirm(`Block @${state.currentChat.other.username}?`)) return;
  try {
    const data = await api(`/api/users/${state.currentChat.other.username}/block`, { method: 'POST' });
    alert(data.message);
    $('btn-back').click();
  } catch (e) { alert(e.message); }
});
$('chat-report').addEventListener('click', async () => {
  $('chat-dropdown').hidden = true;
  if (!state.currentChat || !state.currentChat.other) { alert('Report works only in 1-1 chats.'); return; }
  const reason = prompt('Write the reason for the report:');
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
    ? `${mine.length} active · view`
    : 'Add status';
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
    item.title = `Status of @${latest.username}`;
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
$('sheet-status-text').addEventListener('click', () => openStatusSheet(true));
$('btn-close-status-sheet').addEventListener('click', closeStatusSheet);
$('status-sheet-backdrop').addEventListener('click', (e) => {
  if (e.target === $('status-sheet-backdrop')) closeStatusSheet();
});
$('btn-post-status').addEventListener('click', async () => {
  const body = $('status-input').value.trim();
  if (!body) { $('status-sheet-error').textContent = 'First write a status.'; return; }
  try {
    const opts = readStatusOptions('text');
    if (opts.error) { $('status-sheet-error').textContent = opts.error; return; }
    await api('/api/status', { method: 'POST', body: { body, audience: opts.audience, sticker: opts.sticker } });
    $('status-input').value = '';
    resetStatusOptions('text');
    closeStatusSheet();
    showToast('Status added.');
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
    reader.onerror = () => reject(new Error('File could not be read. Choose it again.'));
    reader.readAsDataURL(file);
  });
}
async function fileToStatusImageDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Choose a photo file.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('This photo could not open. Choose another photo.'); }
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
  throw new Error('Photo is too large. Choose a smaller photo.');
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
      else reject(new Error('Video length could not be read. Choose another video.'));
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This video could not open. Choose an MP4/WebM video.'));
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
  $('status-compose-note').textContent = kind === 'video' ? 'Checking video…' : 'Preparing photo…';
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
      $('status-compose-note').textContent = 'Photo will be added to your 24-hour status.';
    } else {
      if (!file.type.startsWith('video/')) throw new Error('Choose a video file.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Video is too large. Choose a video smaller than 10 MB and up to 30 seconds.');
      const durationSeconds = await videoDurationSeconds(file);
      if (durationSeconds > 30.5) throw new Error('Video is longer than 30 seconds. Choose a smaller video.');
      const media = await readFileAsDataUrl(file);
      const previewUrl = URL.createObjectURL(file);
      state.pendingStatusMedia = { kind, media, previewUrl, durationSeconds };
      state.currentStatusDraftId = null;
      $('status-ratio-row').hidden = true;
      const video = $('status-media-preview-video');
      video.src = previewUrl;
      video.hidden = false;
      $('status-media-preview-img').hidden = true;
      $('status-compose-note').textContent = `Video is ${Math.ceil(durationSeconds)} seconds long and will stay for 24 hours.`;
    }
    $('status-caption').focus();
  } catch (e) {
    clearPendingStatusMedia();
    alert(e.message);
  }
}
$('sheet-status-photo').addEventListener('click', () => $('status-photo-file').click());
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
  if (draft) showToast('Status draft saved — you will find it in the Add status sheet.');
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
    label: 'Uploading status…',
    failLabel: 'Status upload failed',
    path: '/api/status/media',
    body,
    draftId,
    successMsg: 'Status added.',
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
  setNameWithBadge($('status-viewer-name'), item.mine ? 'My status' : (item.name || `@${item.username}`), item);
  $('status-viewer-time').textContent = `${fmtTime(item.createdAt)}${item.username ? ` · @${item.username}` : ''}${item.audience === 'close' ? ' · Close friends' : ''}`;
  $('btn-delete-status').hidden = !item.mine;
  $('btn-status-download').hidden = !item.mediaUrl;
  $('btn-status-highlight').hidden = !item.mine;
  $('status-reply-form').hidden = !!item.mine;
  $('status-viewer-views').hidden = !item.mine;
  $('status-viewer-views').textContent = item.mine ? `Seen by ${item.viewCount || 0} people` : '';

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
  if (!confirm('Delete this status?')) return;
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
    $('you-msg').textContent = 'Saved.';
  } catch (e) { $('you-msg').textContent = e.message; }
});
async function savePrivacy() {
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: { showLastSeen: $('set-last-seen').checked, readReceipts: $('set-read-receipts').checked },
    });
    state.me = data.user;
    $('you-msg').textContent = 'Privacy settings saved.';
  } catch (e) { $('you-msg').textContent = e.message; }
}
$('set-last-seen').addEventListener('change', savePrivacy);
$('set-read-receipts').addEventListener('change', savePrivacy);
$('set-dark').addEventListener('change', () => setAppearance($('set-dark').checked ? 'dark' : 'light'));
if ($('set-appearance')) $('set-appearance').addEventListener('change', () => setAppearance($('set-appearance').value));
if ($('set-font-size')) $('set-font-size').addEventListener('change', () => {
  localStorage.setItem('ot-font-size', $('set-font-size').value);
  applyFontSize();
});
$('btn-delete-account').addEventListener('click', async () => {
  if (!confirm('Are you sure? Your account, profile and sent messages will be deleted forever.')) return;
  try {
    await api('/api/me', { method: 'DELETE' });
    if (state.socket) state.socket.disconnect();
    state.me = null;
    showView('view-login');
    alert('Account deleted.');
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
    note.textContent = 'Notifications do not work in this browser. Open in Chrome to get call/message notifications.';
    return;
  }
  toggle.disabled = false;
  toggle.checked = notificationsEnabled();
  note.textContent = Notification.permission === 'denied'
    ? 'Notifications are off. Allow notifications for OpenTalk in browser site settings, then turn this on.'
    : 'You will get notifications for incoming calls and new messages when this tab is in the background. If the browser is fully closed, notifications will not come yet.';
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
    $('you-msg').textContent = 'Notification permission was not given. Allow it in browser settings.';
  } else {
    $('you-msg').textContent = 'Notifications are on.';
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
          message.body || 'New message',
          `ot-msg-${message.chatId}`,
          () => openChat(message.chatId)
        );
      }
    }
    if (state.currentChat && message.chatId === state.currentChat.id) {
      upsertMessage(message);
      if (message.senderId !== state.me.id) markRead();
    } else if (message.clientMsgId) {
      // Dusri chat me bheja tha aur wahan se hat gaye: pending saaf karo.
      confirmSentMessage(message.clientMsgId, message);
    }
    loadChats();
  });
  socket.on('chat:new', () => loadChats());
  socket.on('chat:pin', ({ chatId, pinnedMessage }) => {
    if (state.currentChat && state.currentChat.id === chatId) {
      state.currentChat.pinnedMessage = pinnedMessage;
      renderPinnedBar(state.currentChat);
    }
  });
  socket.on('reminder:due', ({ note, chatId }) => {
    showBrowserNotification('OpenTalk reminder', note || 'Reminder', 'ot-reminder',
      () => { if (chatId) openChat(chatId); });
    alert(`Reminder: ${note || ''}`);
  });
  socket.on('message:update', ({ message, messageId, deletedForMe }) => {
    if (message) applyMessageUpdate(message);
    else if (deletedForMe && messageId) {
      state.messages = state.messages.filter((x) => x.id !== messageId);
      const node = document.querySelector(`#messages .msg[data-message-id="${messageId}"]`);
      if (node) node.remove();
    }
  });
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
  socket.on('coins:update', ({ balance }) => {
    if (state.me && Number.isFinite(balance)) state.me.coinBalance = balance;
    loadCoinCard();
  });
  socket.on('gift:received', ({ gift }) => {
    if (gift) { showToast(`You received a ${gift.name} gift.`); playGiftEffect(gift); }
    loadCoinCard();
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
      callStatusText('Connecting…');
    } catch {
      failCall(call, 'The call could not connect. Try again.');
    }
  });
  socket.on('call:ice', ({ candidate }) => {
    if (state.call) addIce(state.call, candidate);
  });
  socket.on('call:reject', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Your friend ended the call.');
  });
  socket.on('call:busy', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Your friend is on another call.');
  });
  socket.on('call:unavailable', () => {
    if (!state.call) return;
    cleanupCall(state.call);
    alert('Your friend is not online. Try again later.');
  });
  socket.on('call:end', ({ reason }) => {
    if (!state.call) return;
    const wasConnected = !!state.call.connectedAt;
    cleanupCall(state.call);
    if (!wasConnected) {
      alert(reason === 'disconnect' ? 'Your friend lost connection.' : 'Call ended.');
    }
  });
  socket.on('disconnect', () => {
    markStuckSendingAsFailed();
    if (state.call) {
      cleanupCall(state.call);
      alert('Internet connection was lost, call ended.');
    }
  });
  socket.on('connect', () => {
    // Reconnect par bhi koi purana sending atka ho to retry haal me lao.
    markStuckSendingAsFailed();
  });
  socket.on('typing', ({ chatId, username, isTyping, aiAssistant }) => {
    if (!state.currentChat || chatId !== state.currentChat.id) return;
    state.typingUsers = state.typingUsers || new Map();
    // Bot typing kare to saaf "AI Assistant" dikhe, owner ka naam nahi.
    const label = aiAssistant ? 'AI Assistant' : username;
    if (isTyping) {
      state.typingUsers.set(label, Date.now());
      clearTimeout(state.typingHideTimer);
      state.typingHideTimer = setTimeout(hideTypingLine, 3500);
    } else {
      state.typingUsers.delete(label);
    }
    renderTypingLine();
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
      if (m.senderId === state.me.id && !m.localStatus && m.id <= upToMessageId && m.status !== 'read') {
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
  $('label-end').textContent = incoming ? 'End' : 'End';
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
    throw new Error('Camera/mic cannot work in this browser. Open in Chrome and use the HTTPS link.');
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
        ? 'Camera and mic permission was not given. Allow it in browser settings, then try again.'
        : 'Mic permission was not given. Allow it in browser settings, then try again.');
    }
    if (e && (e.name === 'NotFoundError' || e.name === 'OverconstrainedError')) {
      throw new Error(kind === 'video' ? 'No camera found.' : 'No mic found.');
    }
    throw new Error('Camera/mic could not start. Try again.');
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
        callNote('Tap the screen once to play the video.');
      });
    };
    event.track.onunmute = showRemote;
    event.track.onmute = () => {
      if (event.track.kind === 'video') callNote('The camera of your friend has stopped, or the network is weak…');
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
      if (!call.connectedAt) callStatusText('Connecting…');
    } else if (s === 'failed') {
      failCall(call, 'The call could not connect. A direct connection could not be made on these networks — change Wi-Fi or try again on mobile data.');
    } else if (s === 'disconnected') {
      callNote('Connection is weak. Trying to reconnect…');
      clearTimeout(call.disconnectTimer);
      call.disconnectTimer = setTimeout(() => {
        if (state.call === call && pc.connectionState !== 'connected') {
          failCall(call, 'Call ended — the network connection was lost. Try again.');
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
  if (!other || !other.id) { alert('Calls work only in 1-1 chats.'); return; }
  if (state.call) { alert('You are already on a call.'); return; }
  if (!state.socket || !state.socket.connected) { alert('No internet connection. Try again after a short time.'); return; }
  const call = {
    other, kind, direction: 'outgoing', phase: 'ringing',
    pc: null, localStream: null, pendingIce: [], facingMode: 'user',
    connectedAt: null, timer: null, ringtone: null,
  };
  state.call = call;
  showCallScreen(call, kind === 'video' ? 'Calling by video…' : 'Calling…');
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
        endCallLocal('Your friend did not answer the call.');
      }
    }, 45000);
    state.socket.emit('call:invite', { toUserId: other.id, kind, sdp: pc.localDescription }, (ack) => {
      if (state.call !== call) return;
      if (!ack || !ack.ok) {
        cleanupCall(call);
        alert((ack && ack.error) || 'The call did not go through. Try again.');
      } else {
        call.callId = ack.callId;
        callStatusText('Ringing…');
      }
    });
  } catch (e) {
    cleanupCall(call);
    alert(e.message || 'The call could not start.');
  }
}

async function acceptCall() {
  const call = state.call;
  if (!call || call.direction !== 'incoming' || call.phase !== 'ringing') return;
  call.phase = 'connecting';
  stopRingtone();
  showCallScreen(call, 'Connecting…');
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
        alert('Call ended.');
      }
    });
  } catch (e) {
    if (state.socket) state.socket.emit('call:reject', { toUserId: call.other.id });
    cleanupCall(call);
    alert(e.message || 'The call could not be answered.');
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
  showCallScreen(call, kind === 'video' ? 'Incoming video call…' : 'Incoming voice call…');
  startRingtone();
  showBrowserNotification(
    'Incoming OpenTalk call',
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
        callNote('Only one camera was found on this phone, so it cannot switch.');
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
      callNote('No other camera found. This camera is still on.');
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
    callNote(actualFacing === 'environment' ? 'Back camera is on.' : 'Front camera is on.');
    setTimeout(() => { if (state.call === call) callNote(''); }, 2200);
  } catch {
    callNote('The camera could not switch. Check permission and try again.');
  } finally {
    call.switchingCamera = false;
  }
});
$('btn-call-speaker').addEventListener('click', async () => {
  const video = $('remote-video');
  if (video.setSinkId) {
    try {
      await video.setSinkId('');
      callNote('Sound is on the speaker. Use the phone volume buttons to make it louder.');
      return;
    } catch { /* neeche wala note dikhega */ }
  }
  callNote('The speaker cannot be changed separately in this browser — sound will come from the phone speaker/earpiece. Use the volume buttons to make it louder.');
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
  if (c.status === 'missed') statusText = c.direction === 'incoming' ? 'Missed call' : 'No answer yet';
  else if (c.status === 'rejected') statusText = c.direction === 'incoming' ? 'Ended' : 'Your friend ended it';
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
    voice.setAttribute('aria-label', 'Start voice call');
    voice.addEventListener('click', () => startCall(c.other, 'audio'));
    const video = el('button', 'icon-btn');
    video.appendChild(iconNode('video'));
    video.setAttribute('aria-label', 'Start video call');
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
  if (!file || !file.type.startsWith('image/')) throw new Error('Choose a photo file.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This photo could not open. Choose another photo.');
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
  throw new Error('Photo is too large. Choose a smaller photo.');
}

async function uploadAvatar(file) {
  $('you-msg').textContent = 'Adding photo…';
  try {
    const avatar = await fileToAvatarDataUrl(file);
    const data = await api('/api/me/avatar', { method: 'POST', body: { avatar } });
    state.me = data.user;
    renderYou();
    await loadChats();
    $('you-msg').textContent = data.message || 'Profile photo added.';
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
  if (!confirm('Remove profile photo?')) return;
  try {
    const data = await api('/api/me/avatar', { method: 'POST', body: { avatar: null } });
    state.me = data.user;
    renderYou();
    await loadChats();
    $('you-msg').textContent = data.message || 'Profile photo removed.';
  } catch (e) { $('you-msg').textContent = e.message; }
});
$('btn-share-qr').addEventListener('click', async () => {
  if (!state.me || !state.me.username) return;
  const url = profileLink(state.me.username);
  try {
    if (navigator.share) {
      await navigator.share({ title: 'Chat with me on OpenTalk', text: `My OpenTalk @${state.me.username}`, url });
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(url);
      $('you-msg').textContent = 'Profile link copied.';
    } else {
      prompt('Copy this profile link:', url);
    }
  } catch (e) {
    if (!e || e.name !== 'AbortError') $('you-msg').textContent = 'Link could not be shared. Try again.';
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
        title: 'My OpenTalk QR',
        text: `Scan with Google Lens or a camera — my OpenTalk @${state.me.username}`,
        url,
        files: [file],
      });
    } else {
      downloadMedia(`/api/users/${encodeURIComponent(state.me.username)}/qr.png`, `qr-${state.me.username}`);
      $('you-msg').textContent = 'QR photos cannot be shared directly on this phone, so the QR code was downloaded — send that photo.';
    }
  } catch (e) {
    if (!e || e.name !== 'AbortError') $('you-msg').textContent = 'QR photo could not be shared. Download the QR code and send it.';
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
    scanStatus('This does not look like an OpenTalk profile QR code. Scan the right QR code or type the @username by hand.');
    return false;
  }
  stopScanner();
  closeSheet();
  if (state.me && username === state.me.username) {
    alert('This is your own QR code.');
    document.querySelector('[data-tab="you"]').click();
    return true;
  }
  await startDm(username);
  return true;
}
async function openScanner() {
  $('scan-screen').hidden = false;
  scanStatus('Starting camera…');
  if (!('BarcodeDetector' in window)) {
    scanStatus('QR codes cannot be scanned with the camera in this browser. Choose a QR photo below or type the @username by hand.');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    scanStatus('No camera found. Choose a QR photo below or type the @username by hand.');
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
    scanStatus('Keep the QR code inside the frame…');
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
      ? 'Camera permission was not given. Allow it in browser settings, or choose a QR photo below.'
      : 'The camera could not start. Choose a QR photo below or type the @username by hand.');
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
    scanStatus('QR photos also cannot be scanned in this browser. Open in Chrome or type the @username by hand.');
    return;
  }
  scanStatus('Reading QR photo…');
  try {
    const bitmap = await createImageBitmap(file);
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const codes = await detector.detect(bitmap);
    if (bitmap.close) bitmap.close();
    if (!codes.length || !codes[0].rawValue) {
      scanStatus('No QR code found in this photo. Choose a clear QR photo.');
      return;
    }
    await handleScannedText(codes[0].rawValue);
  } catch {
    scanStatus('QR photo could not be read. Choose another clear photo.');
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
    $('feedback-msg').textContent = 'First write your message clearly (at least 3 characters).';
    $('feedback-message').focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Sending…';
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
    btn.textContent = 'Send feedback';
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
  const hero = el('div', 'profile-hero ai-banner');
  hero.style.backgroundImage = `linear-gradient(rgba(8,8,20,.45), rgba(8,8,20,.72)), url("${profile.cover || defaultBannerUrl(profile.username)}")`;
  applyBgEffect(hero, profile);
  if (profile.badge === 'owner') hero.classList.add('effect-owner');
  hero.appendChild(head);
  body.appendChild(hero);
  const info = el('div', 'profile-info');
  info.appendChild(nameNode(profile.name || `@${profile.username}`, profile, 'profile-name', { tapNote: true }));
  if (profile.about) info.appendChild(el('p', 'profile-bio', profile.about));
  const langBits = [];
  if (profile.nativeLanguage) langBits.push(`Speaks ${profile.nativeLanguage}`);
  if (profile.learningLanguage) langBits.push(`Learning ${profile.learningLanguage}`);
  if (profile.country) langBits.push(profile.country);
  if (profile.ageGroup) langBits.push(profile.ageGroup === 'teen' ? 'Age 13-17' : 'Age 18+');
  if (langBits.length) {
    const langLine = el('p', 'profile-lang-line');
    langLine.appendChild(iconNode('languages'));
    langLine.appendChild(el('span', '', langBits.join(' · ')));
    info.appendChild(langLine);
  }
  if (profile.followsMe && !profile.mine) info.appendChild(el('p', 'muted small', 'Follows you'));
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
    const giftBtn = el('button', 'btn primary small-btn icon-label');
    giftBtn.type = 'button';
    giftBtn.append(iconNode('gift'), el('span', '', 'Gift'));
    giftBtn.addEventListener('click', () => openGiftSheet({
      recipient: profile, contextType: 'profile',
      onSent: () => loadProfile(profile.username),
    }));
    actions.appendChild(giftBtn);
    if (state.me && state.me.isAdmin) {
      const giveBtn = el('button', 'btn ghost small-btn icon-label');
      giveBtn.type = 'button';
      giveBtn.append(iconNode('coin'), el('span', '', 'Give coins'));
      giveBtn.addEventListener('click', () => openGiveCoinsSheet(profile));
      actions.appendChild(giveBtn);
    }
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
  const share = el('button', 'btn ghost small-btn', 'Share profile');
  share.type = 'button';
  share.addEventListener('click', () => shareLink(profileLink(profile.username), `${profile.name} (@${profile.username}) is on OpenTalk`));
  actions.appendChild(share);
  body.appendChild(actions);
  if (profile.gifts) body.appendChild(giftGalleryNode(profile.gifts));
  const qr = el('div', 'profile-qr');
  const qrImg = document.createElement('img');
  qrImg.src = `/api/users/${encodeURIComponent(profile.username)}/qr.png`;
  qrImg.alt = `QR code of @${profile.username}`;
  qrImg.width = 180; qrImg.height = 180;
  const qrLink = el('p', 'qr-link muted small', profileLink(profile.username));
  const qrDownload = el('button', 'btn ghost small-btn icon-label');
  qrDownload.type = 'button';
  qrDownload.append(iconNode('download'), el('span', '', 'Download QR'));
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
  gridWrap.appendChild(postsGrid(posts, 'No posts yet.'));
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
    gridWrap.textContent = ''; gridWrap.appendChild(postsGrid(posts, 'No posts yet.'));
  });
  taggedTab.addEventListener('click', () => {
    setProfileTab(taggedTab);
    gridWrap.textContent = '';
    gridWrap.appendChild(el('p', 'empty muted', 'No tagged posts yet.'));
  });
}
function postsGrid(posts, emptyText, masonry = false) {
  const wrap = el('div', '');
  if (!posts || !posts.length) {
    wrap.appendChild(el('p', 'empty muted', emptyText || 'No posts yet.'));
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
  list.appendChild(el('p', 'empty muted', 'Opening…'));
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
  const choice = prompt(`For @${profile.username}, type:\n1 = Block\n2 = Report`);
  if (choice === '1') {
    if (!confirm(`Block @${profile.username}?`)) return;
    try {
      const data = await api(`/api/users/${profile.username}/block`, { method: 'POST' });
      alert(data.message);
      $('profile-screen').hidden = true;
      loadFeed(true); loadStatuses();
    } catch (e) { alert(e.message); }
  } else if (choice === '2') {
    const reason = prompt('Write the reason for the report:');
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

  if (post.isMoment && post.language) {
    const langRow = el('p', 'moment-lang-row');
    langRow.appendChild(iconNode('languages'));
    langRow.appendChild(el('span', '', `Moment in ${post.language}`));
    card.appendChild(langRow);
  }
  const actions = el('div', 'post-actions');
  const likeBtn = el('button', `post-action${post.liked ? ' liked' : ''}`);
  likeBtn.type = 'button';
  likeBtn.appendChild(lineIconNode('heart'));
  likeBtn.setAttribute('aria-label', 'Like');
  likeBtn.addEventListener('click', () => { if (!post.liked) popEffect(likeBtn); toggleLike(post, card); });
  const commentBtn = el('button', 'post-action');
  commentBtn.type = 'button';
  commentBtn.appendChild(iconNode('comment'));
  commentBtn.setAttribute('aria-label', 'View comments');
  commentBtn.addEventListener('click', () => openComments(post));
  const shareBtn = el('button', 'post-action');
  shareBtn.type = 'button';
  shareBtn.appendChild(iconNode('send'));
  shareBtn.setAttribute('aria-label', 'Share');
  shareBtn.addEventListener('click', () => sharePost(post));
  const saveBtn = el('button', `post-action save-action${post.saved ? ' saved' : ''}`);
  saveBtn.type = 'button';
  saveBtn.appendChild(iconNode('bookmark'));
  saveBtn.setAttribute('aria-label', 'Save');
  saveBtn.addEventListener('click', async () => {
    try {
      const data = await api(`/api/posts/${post.id}/save`, { method: 'POST' });
      post.saved = data.saved;
      if (data.savedCollection !== undefined) post.savedCollection = data.savedCollection;
      saveBtn.classList.toggle('saved', data.saved);
    } catch (e) { alert(e.message); }
  });
  actions.append(likeBtn, commentBtn, shareBtn, saveBtn);
  if (post.isMoment) {
    const corrBtn = el('button', 'post-action moment-correct-btn');
    corrBtn.type = 'button';
    corrBtn.appendChild(iconNode('pen-check'));
    corrBtn.appendChild(el('span', 'moment-correct-count',
      post.correctionCount ? String(post.correctionCount) : ''));
    corrBtn.setAttribute('aria-label', 'Corrections');
    corrBtn.title = 'See or add a correction';
    corrBtn.addEventListener('click', () => openMomentCorrections(post));
    actions.appendChild(corrBtn);
    const trBtn = el('button', 'post-action');
    trBtn.type = 'button';
    trBtn.appendChild(iconNode('translate'));
    trBtn.setAttribute('aria-label', 'Translate');
    trBtn.addEventListener('click', () => openTranslateSheet(post.caption || ''));
    actions.appendChild(trBtn);
  }
  card.appendChild(actions);

  if (post.saved && post.savedCollection) {
    const coll = el('p', 'saved-collection');
    coll.appendChild(iconNode('bookmark'));
    coll.appendChild(el('span', '', `Saved collection: ${post.savedCollection}`));
    coll.dataset.role = 'saved-collection';
    card.appendChild(coll);
  }
  const likes = el('p', 'post-likes', post.likeCount ? `${fmtCount(post.likeCount)} like` : 'Be the first to like');
  likes.dataset.role = 'likes';
  card.appendChild(likes);
  if (post.caption && post.type !== 'text') {
    const cap = el('p', 'post-caption');
    cap.appendChild(el('strong', '', `@${post.author.username} `));
    cap.appendChild(richTextNode(post.caption));
    card.appendChild(cap);
  }
  if (post.commentCount > 0) {
    const view = el('button', 'post-view-comments',
      `View all ${fmtCount(post.commentCount)} comments`);
    view.type = 'button';
    view.dataset.role = 'comment-count';
    view.addEventListener('click', () => openComments(post));
    card.appendChild(view);
  }
  const addComment = el('button', 'post-add-comment', 'Write a comment…');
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
    if (likes) likes.textContent = post.likeCount ? `${fmtCount(post.likeCount)} like` : 'Be the first to like';
    const cc = card.querySelector('[data-role="comment-count"]');
    if (cc) cc.textContent = `View all ${fmtCount(post.commentCount)} comments`;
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
      const heart = burstHeart();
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
        ? `${item.type === 'video' ? 'Video' : 'Photo'} ${i + 1} download`
        : 'Media download';
      body.appendChild(sheetActionBtn(label, 'download', () => {
        close();
        downloadMedia(item.url, `post-${post.id}${items.length > 1 ? `-${i + 1}` : ''}`);
      }));
    });
    body.appendChild(sheetActionBtn('Share', 'share', () => { close(); sharePost(post); }));
    body.appendChild(sheetActionBtn('Copy link', 'copy', async () => {
      close();
      try { await navigator.clipboard.writeText(`${location.origin}/?p=${post.id}`); showToast('Link copied.'); }
      catch { prompt('Copy this link:', `${location.origin}/?p=${post.id}`); }
    }));
    if (post.mine) {
      body.appendChild(sheetActionBtn('Edit post', 'edit', () => {
        close();
        openGenericSheet('Edit post', (b2, close2) => {
          const input = document.createElement('textarea');
          input.rows = 4; input.maxLength = 2200; input.value = post.caption || '';
          const topic = document.createElement('input');
          topic.maxLength = 60; topic.placeholder = 'Topic (optional)'; topic.value = post.topic || '';
          const err = el('p', 'error');
          const save = el('button', 'btn primary block', 'Save changes'); save.type = 'button';
          save.addEventListener('click', async () => {
            try {
              const data = await api(`/api/posts/${post.id}`, { method: 'PATCH', body: { caption: input.value.trim(), topic: topic.value.trim() } });
              Object.assign(post, data.post);
              refreshPostCard(post); close2(); showToast('Post updated.');
            } catch (e) { err.textContent = e.message; }
          });
          b2.append(input, topic, err, save);
        });
      }));
      body.appendChild(sheetActionBtn('Delete post', 'trash', async () => {
        close();
        if (!confirm('This post will be deleted forever. Are you sure?')) return;
        try {
          const data = await api(`/api/posts/${post.id}`, { method: 'DELETE' });
          showToast(data.message || 'Post deleted.');
          card.remove();
          state.feedPosts = state.feedPosts.filter((x) => x.id !== post.id);
          loadMySocial();
        } catch (e) { alert(e.message); }
      }, true));
    } else {
      body.appendChild(sheetActionBtn('Report', 'flag', async () => {
        close();
        const reason = prompt('Write the reason for the report:');
        if (!reason) return;
        try {
          const data = await api(`/api/posts/${post.id}/report`, { method: 'POST', body: { reason } });
          showToast(data.message || 'Report sent.');
        } catch (e) { alert(e.message); }
      }, true));
      body.appendChild(sheetActionBtn('Block author', 'block', async () => {
        close();
        if (!confirm(`Block @${post.author.username}?`)) return;
        try {
          const data = await api(`/api/users/${post.author.username}/block`, { method: 'POST' });
          showToast(data.message || 'Blocked.');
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
    alert('Link copied. Send it anywhere you like.');
  } catch {
    prompt('Copy this link:', url);
  }
}
function sharePost(post) {
  const items = postMediaItems(post);
  openShareSheet({
    title: 'Share post',
    text: `OpenTalk post by @${post.author.username}`,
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
  body.appendChild(el('p', 'empty muted', 'Opening post…'));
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
  loadFeed(true);
}
$('chip-feed').addEventListener('click', () => setFeedMode('feed'));
$('chip-explore').addEventListener('click', () => setFeedMode('explore'));
$('btn-feed-more').addEventListener('click', () => loadFeed(false));

// ---- comments
async function openComments(post, focusInput = false, kind = 'post') {
  state.commentsPost = post;
  state.commentsKind = kind;
  $('comments-backdrop').hidden = false;
  const list = $('comments-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Loading comments…'));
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
  line.appendChild(richTextNode(c.body));
  main.appendChild(line);
  const meta = el('p', 'muted small', fmtRelative(c.createdAt) + (c.parentId ? ' · reply' : ''));
  main.appendChild(meta);
  if (c.parentId) row.style.marginLeft = '36px';
  const replyBtn = el('button', 'comment-reply-btn', 'Reply'); replyBtn.type = 'button';
  replyBtn.addEventListener('click', () => {
    state.commentReplyTo = c;
    $('comment-input').placeholder = `Reply to @${c.author.username}…`;
    $('comment-input').focus();
  });
  main.appendChild(replyBtn);
  row.appendChild(main);
  const likeBtn = el('button', `comment-like${c.liked ? ' liked' : ''}`);
  likeBtn.type = 'button';
  likeBtn.appendChild(lineIconNode('heart'));
  likeBtn.appendChild(el('span', '', c.likeCount ? fmtCount(c.likeCount) : ''));
  likeBtn.setAttribute('aria-label', 'Like comment');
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
    del.setAttribute('aria-label', 'Delete comment');
    del.addEventListener('click', async () => {
      if (!confirm('This comment will be deleted. Are you sure?')) return;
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
    const data = await api(state.commentsKind === 'reel' ? `/api/reels/${post.id}/comments` : `/api/posts/${post.id}/comments`, { method: 'POST', body: { body, parentId: state.commentReplyTo ? state.commentReplyTo.id : null } });
    state.commentReplyTo = null;
    $('comment-input').placeholder = 'Add a comment…';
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
    if (draft) showToast('Draft saved — you will find it at the top of New post.');
  }
  $('create-post-backdrop').hidden = true;
  resetPostCompose();
}
$('btn-header-create').addEventListener('click', () => {
  document.querySelector('[data-tab="updates"]').click();
  openCreatePost();
});
$('btn-header-dm').addEventListener('click', () => {
  $('menu-dropdown').hidden = true;
  document.querySelector('[data-tab="chats"]').click();
});
$('btn-edit-profile').addEventListener('click', () => {
  const sec = $('you-profile-section'); if (sec) sec.open = true;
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
  $('post-compose-note').textContent = 'Text post: write a caption below and tap Share.';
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
      $('post-compose-note').textContent = 'Photo is ready. Choose a ratio, write a caption and tap Share.';
    } else {
      if (file.size > 20 * 1024 * 1024) throw new Error('Video is larger than 20 MB. Choose a smaller video.');
      const duration = await videoDurationSeconds(file);
      if (duration && duration > 60.5) throw new Error('Video is longer than 60 seconds. Choose a smaller video.');
      const dataUrl = await readFileAsDataUrl(file);
      state.pendingPostMedia = { media: dataUrl, kind, durationSeconds: duration || undefined };
      state.pendingPostPhotos = null;
      state.pendingPostPhotosOriginal = null;
      $('post-ratio-row').hidden = true;
      $('post-preview-grid').hidden = true;
      $('post-preview-video').src = URL.createObjectURL(file);
      $('post-preview-video').hidden = false;
      $('post-preview-img').hidden = true;
      $('post-compose-note').textContent = 'Video is ready. Write a caption and tap Share.';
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
  if (files.length > 10) { $('create-post-error').textContent = 'You can choose up to 10 photos in one post.'; return; }
  $('create-post-error').textContent = '';
  $('post-compose-note').textContent = `Preparing ${files.length} photos…`;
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
    $('post-compose-note').textContent = `${urls.length} photo post (carousel) is ready. Choose a ratio, write a caption and tap Share.`;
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
    $('create-post-error').textContent = 'Choose a photo/video or write something.';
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
    label: 'Uploading post…',
    failLabel: 'Post upload failed',
    path: '/api/posts',
    body,
    draftId,
    successMsg: 'Posted.',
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
  const who = n.actor ? `@${n.actor.username}` : 'Someone';
  return `${who} ${n.body || ''}`.trim();
}
$('btn-notifications').addEventListener('click', async () => {
  $('notif-backdrop').hidden = false;
  const list = $('notif-list');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Loading notifications…'));
  const data = await loadNotifications();
  list.textContent = '';
  if (!data) {
    list.appendChild(el('p', 'empty muted', 'Notifications did not load. Try again.'));
    return;
  }
  const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
  const todayStart = startOfDay(Date.now());
  const groupOf = (ts) => {
    const t = startOfDay(ts);
    if (t >= todayStart) return 'Today';
    if (t >= todayStart - 86400000) return 'Yesterday';
    if (t >= todayStart - 6 * 86400000) return 'This week';
    return 'Earlier';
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
    ? 'No saved posts yet.'
    : state.youGridMode === 'tagged'
      ? 'No tagged posts yet.'
      : state.youGridMode === 'reels'
        ? 'No old reels yet.'
      : 'No posts yet. Create your first post from the Feed tab.';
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
  const closeBtn = el('button', 'btn ghost block', 'Close'); closeBtn.type = 'button';
  closeBtn.addEventListener('click', closeGenericSheet);
  sheet.append(title, body, closeBtn);
  back.appendChild(sheet);
  back.addEventListener('click', (e) => { if (e.target === back) closeGenericSheet(); });
  document.body.appendChild(back);
  return back;
}
function openGenericSheet(title, builder) {
  const back = genericSheet();
  back.classList.remove('room-sheet-backdrop');
  const sheet = back.querySelector('.generic-sheet');
  if (sheet) sheet.classList.remove('room-sheet');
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
    audRow.appendChild(el('span', 'audience-label', 'Who can see it?'));
    const audBtns = el('div', 'audience-btns');
    for (const [value, label] of [['public', 'Everyone'], ['close', 'Close friends']]) {
      const b = el('button', `audience-btn${value === 'public' ? ' active' : ''}`, label);
      b.type = 'button'; b.dataset.audience = value;
      b.addEventListener('click', () => {
        audBtns.querySelectorAll('.audience-btn').forEach((x) => x.classList.toggle('active', x === b));
      });
      audBtns.appendChild(b);
    }
    audRow.appendChild(audBtns);
    box.appendChild(audRow);

    const stickerLabel = el('label', '', 'Add a sticker (optional)');
    const select = document.createElement('select');
    select.className = 'sticker-type-select';
    select.setAttribute('aria-label', 'Choose a sticker');
    for (const [value, label] of [['', 'No stickers'], ['poll', 'Poll (two options)'], ['question', 'Ask a question'], ['slider', 'Emoji slider']]) {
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
    mk('sticker-question', 'Write a question…');
    mk('sticker-option-a', 'First option', 60);
    mk('sticker-option-b', 'Second option', 60);
    mk('sticker-emoji', 'Emoji (for example 🔥)', 8);
    box.appendChild(fields);
    const sync = () => {
      const t = select.value;
      fields.hidden = !t;
      fields.querySelector('.sticker-option-a').hidden = t !== 'poll';
      fields.querySelector('.sticker-option-b').hidden = t !== 'poll';
      fields.querySelector('.sticker-emoji').hidden = t !== 'slider';
      fields.querySelector('.sticker-question').placeholder =
        t === 'poll' ? 'Poll question…' : t === 'slider' ? 'Slider question…' : 'Write your question…';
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
  if (!question) return { error: 'Write the sticker question, or remove the sticker.' };
  if (type === 'poll') {
    const optionA = box.querySelector('.sticker-option-a').value.trim();
    const optionB = box.querySelector('.sticker-option-b').value.trim();
    if (!optionA || !optionB) return { error: 'Write both poll options.' };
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
    for (const [key, label] of [['a', st.optionA || 'Yes'], ['b', st.optionB || 'No']]) {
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
    card.appendChild(el('p', 'sticker-meta', item.mine ? `${total} votes` : (st.myVote ? `${total} votes · your vote is saved` : 'Choose an option')));
  } else if (st.type === 'question') {
    if (item.mine) {
      card.appendChild(el('p', 'sticker-meta', 'Answers from friends will come to you as messages.'));
    } else {
      const form = el('form', 'sticker-answer-form');
      const input = document.createElement('input');
      input.type = 'text'; input.maxLength = 500; input.placeholder = 'Write your answer…';
      input.setAttribute('aria-label', 'Answer to the question');
      const send = el('button', 'btn primary small-btn', 'Send'); send.type = 'submit';
      form.append(input, send);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = input.value.trim();
        if (!body) return;
        pauseStatusForSticker();
        try {
          await api(`/api/statuses/${item.id}/question-answer`, { method: 'POST', body: { body } });
          form.replaceWith(el('p', 'sticker-meta', 'Answer sent.'));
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
    if (st.total) meta.push(`${st.total} answers`);
    card.appendChild(el('p', 'sticker-meta', item.mine ? (meta.join(' · ') || 'No answers yet') : (st.mySlider != null ? meta.join(' · ') || 'Your answer is saved' : 'Move the slider to answer')));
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
    const remove = el('button', 'btn ghost small-btn', 'Remove'); remove.type = 'button';
    remove.addEventListener('click', async () => {
      try {
        await api(`/api/me/close-friends/${encodeURIComponent(u.username)}`, { method: 'DELETE' });
        state.closeFriends = state.closeFriends.filter((x) => x.username !== u.username);
        renderCloseFriends();
        $('close-friends-msg').textContent = `@${u.username} was removed from close friends.`;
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
  if (!username) { $('close-friends-msg').textContent = 'First write the @username of your friend.'; return; }
  try {
    const data = await api('/api/me/close-friends', { method: 'POST', body: { username } });
    input.value = '';
    $('close-friends-msg').textContent = data.message || `@${username} was added to close friends.`;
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
    add.append(circle, el('span', 'highlight-title', 'New'));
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
  openGenericSheet('Create highlight', (body, close) => {
    const label = el('label', '', 'Highlight name');
    const title = document.createElement('input');
    title.type = 'text'; title.maxLength = 30; title.placeholder = 'For example: Travel, Friends, Work';
    body.append(label, title);
    if (!mine.length) {
      body.appendChild(el('p', 'muted small', 'First add a status for a highlight. Active status items will show here to choose.'));
      return;
    }
    body.appendChild(el('p', 'muted small', 'Choose your active status items for this highlight:'));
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
    const save = el('button', 'btn primary block', 'Create highlight'); save.type = 'button';
    save.addEventListener('click', async () => {
      const statusIds = checks.filter((c) => c.cb.checked).map((c) => c.id);
      if (!title.value.trim()) { err.textContent = 'Write the highlight name.'; return; }
      if (!statusIds.length) { err.textContent = 'Choose at least one status.'; return; }
      save.disabled = true;
      try {
        await api('/api/me/highlights', { method: 'POST', body: { title: title.value.trim(), statusIds } });
        close();
        loadMySocial();
        alert('Highlight created. It will show on your profile.');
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
    overlay.setAttribute('aria-label', 'View highlight');
    document.body.appendChild(overlay);
  }
  overlay.hidden = false;
  overlay.textContent = '';
  overlay.appendChild(el('p', 'highlight-loading', 'Opening highlight…'));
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
        del.appendChild(iconNode('trash')); del.setAttribute('aria-label', 'Delete highlight');
        del.addEventListener('click', async () => {
          if (!confirm('Delete this highlight? The status will not be deleted, only the highlight.')) return;
          try {
            await api(`/api/me/highlights/${id}`, { method: 'DELETE' });
            overlay.hidden = true;
            loadMySocial();
          } catch (e) { alert(e.message); }
        });
        head.appendChild(del);
      }
      const closeBtn = el('button', 'icon-btn status-viewer-icon'); closeBtn.type = 'button';
      closeBtn.appendChild(iconNode('close')); closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.addEventListener('click', () => { overlay.hidden = true; });
      head.appendChild(closeBtn);
      overlay.appendChild(head);
      const stage = el('div', 'status-viewer-stage');
      const item = items[idx];
      if (!item) stage.appendChild(el('div', 'status-viewer-text', 'Nothing in this highlight yet.'));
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
      const prev = el('button', 'status-nav-zone prev'); prev.type = 'button'; prev.setAttribute('aria-label', 'Previous');
      prev.addEventListener('click', () => { if (idx > 0) { idx -= 1; render(); } });
      const next = el('button', 'status-nav-zone next'); next.type = 'button'; next.setAttribute('aria-label', 'Next');
      next.addEventListener('click', () => { if (idx < items.length - 1) { idx += 1; render(); } else overlay.hidden = true; });
      stage.append(prev, next);
      overlay.appendChild(stage);
      if (item && item.body && item.type !== 'text') overlay.appendChild(el('p', 'status-viewer-caption', item.body));
    };
    render();
  } catch (e) {
    overlay.textContent = '';
    const p = el('p', 'highlight-loading', e.message);
    const closeBtn = el('button', 'btn ghost', 'Close'); closeBtn.type = 'button';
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
  row.hidden = !mine && !others.length;
  if (row.hidden) return;
  const myBtn = el('button', 'note-item'); myBtn.type = 'button';
  myBtn.appendChild(el('span', `note-bubble${mine ? '' : ' note-bubble-empty'}`, mine ? mine.body : 'Add a note…'));
  const myAv = avatarNode(state.me.name, state.me.username, false, state.me.avatar, state.me);
  myAv.classList.add('note-avatar');
  myBtn.append(myAv, nameNode('You', state.me, 'note-name', { hideTitle: true }));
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
  openGenericSheet('My note', (body, close) => {
    body.appendChild(el('p', 'muted small', 'A short note (up to 60 characters) will show to friends above Chats for 24 hours.'));
    const input = document.createElement('input');
    input.type = 'text'; input.maxLength = 60; input.placeholder = 'Mood today…';
    input.value = existing ? existing.body : '';
    const count = el('p', 'muted small', `${input.value.length}/60`);
    input.addEventListener('input', () => { count.textContent = `${input.value.length}/60`; });
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Add note'); save.type = 'button';
    save.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) { err.textContent = 'First write a note.'; return; }
      try {
        await api('/api/me/note', { method: 'POST', body: { body: text } });
        close(); loadNotes();
      } catch (e) { err.textContent = e.message; }
    });
    body.append(input, count, err, save);
    if (existing) {
      const del = el('button', 'btn ghost block', 'Delete note'); del.type = 'button';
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
  if (m.clientMsgId && state.pendingSends.some((x) => x.clientMsgId === m.clientMsgId)) {
    confirmSentMessage(m.clientMsgId, m);
    return;
  }
  const idx = state.messages.findIndex((x) => x.id === m.id
    || (m.clientMsgId && x.clientMsgId === m.clientMsgId));
  if (idx >= 0) {
    const oldId = state.messages[idx].id;
    state.messages[idx] = m;
    replaceBubbleNode(oldId, m);
    return;
  }
  removeMessagesState();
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
  playBtn.setAttribute('aria-label', 'Listen to voice note');
  const bar = el('div', 'voice-bar');
  const fill = el('div', 'voice-bar-fill');
  bar.appendChild(fill);
  const time = el('span', 'voice-time', fmtDuration(m.durationSeconds || 0));
  playBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelectorAll('.voice-player audio').forEach((a) => { if (a !== audio) a.pause(); });
    if (audio.paused) audio.play().catch(() => alert('Voice note could not play.'));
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
  const speedBtn = el('button', 'voice-speed-btn', '1x');
  speedBtn.type = 'button';
  speedBtn.title = 'Voice note speed';
  speedBtn.setAttribute('aria-label', 'Voice note speed');
  speedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const next = audio.playbackRate >= 2 ? 1 : audio.playbackRate >= 1.5 ? 2 : 1.5;
    audio.playbackRate = next;
    speedBtn.textContent = `${next}x`;
  });
  wrap.append(playBtn, bar, time, speedBtn, audio);
  return wrap;
}
const REACTION_EMOJIS = ['❤️', '😂', '😮', '😢', '🙏', '👍'];
async function sendReaction(m, emoji) {
  const node = document.querySelector(`#messages .msg[data-message-id="${m.id}"]`);
  popEffect(node);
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
    body.appendChild(sheetActionBtn('Reply', 'reply', () => {
      close();
      state.editingMessage = null;
      state.replyTo = m;
      setComposerContext(`Reply: ${m.senderName || 'Message'}`, m.body || (m.mediaUrl ? 'Photo / voice note' : ''));
    }));
    if (m.type !== 'gift') body.appendChild(sheetActionBtn('Forward', 'forward', () => openForwardPicker(m)));
    body.appendChild(sheetActionBtn(m.starred ? 'Remove star' : 'Star message', 'star', async () => {
      close();
      try {
        const data = await api(`/api/messages/${m.id}/star`, { method: 'POST' });
        if (data.message) applyMessageUpdate(data.message);
      } catch (e) { alert(e.message); }
    }));
    body.appendChild(sheetActionBtn('Pin in chat', 'pin', async () => {
      close();
      try {
        const data = await api(`/api/chats/${m.chatId}/pin-message`, {
          method: 'POST', body: { messageId: m.id },
        });
        if (state.currentChat && state.currentChat.id === m.chatId && data.chat) {
          state.currentChat = { ...state.currentChat, ...data.chat };
          renderPinnedBar(state.currentChat);
        }
        alert('Message pinned at the top of this chat.');
      } catch (e) { alert(e.message); }
    }));
    body.appendChild(sheetActionBtn('Remind me', 'bell', () => openReminderSheet(m)));
    if (!mine && m.body && m.type !== 'call' && m.type !== 'gift') {
      body.appendChild(sheetActionBtn('Correct this message', 'pen-check', () => openCorrectionSheet(m)));
    }
    if (m.body && m.type !== 'call' && m.type !== 'gift') {
      body.appendChild(sheetActionBtn('Translate', 'translate', () => openTranslateSheet(m.body)));
      body.appendChild(sheetActionBtn('Read aloud', 'speaker', () => { close(); readAloud(m.body); }));
      body.appendChild(sheetActionBtn('Save word', 'book', () => { close(); saveWordSheet(m.body); }));
      body.appendChild(sheetActionBtn('Show in Roman letters', 'type', () => { close(); openTransliterationSheet(m.body); }));
    }
    if (m.mediaUrl && m.type !== 'audio' && m.type !== 'voice') {
      body.appendChild(sheetActionBtn('Media download', 'download', () => {
        close();
        downloadMedia(m.mediaUrl, `chat-${m.id}`);
      }));
    }
    if (mine && m.body && !m.mediaUrl && m.type === 'text') {
      body.appendChild(sheetActionBtn('Edit', 'edit', () => {
        close();
        state.replyTo = null;
        state.editingMessage = m;
        $('composer-input').value = m.body;
        setComposerContext('Edit message', m.body);
      }));
    }
    if (m.body) {
      body.appendChild(sheetActionBtn('Copy', 'copy', async () => {
        close();
        try { await navigator.clipboard.writeText(m.body); alert('Copied.'); }
        catch { prompt('Copy this:', m.body); }
      }));
    }
    body.appendChild(sheetActionBtn('Delete for me', 'trash', async () => {
      close();
      try {
        await api(`/api/messages/${m.id}?scope=me`, { method: 'DELETE' });
        state.messages = state.messages.filter((x) => x.id !== m.id);
        const node = document.querySelector(`#messages .msg[data-message-id="${m.id}"]`);
        if (node) node.remove();
      } catch (e) { alert(e.message); }
    }, true));
    if (mine && m.type !== 'gift') {
      body.appendChild(sheetActionBtn('Delete for everyone', 'trash', async () => {
        close();
        if (!confirm('This message will be deleted for everyone. Are you sure?')) return;
        try {
          const data = await api(`/api/messages/${m.id}?scope=everyone`, { method: 'DELETE' });
          applyMessageUpdate(data.message || { ...m, deletedEveryone: true, body: '', mediaUrl: null, reactions: [] });
        } catch (e) { alert(e.message); }
      }, true));
    }
  });
}
function openForwardPicker(m) {
  openGenericSheet('Forward to whom?', (body, close) => {
    const chats = state.chats.filter((c) => !c.archived);
    if (!chats.length) { body.appendChild(el('p', 'muted', 'First create a chat to forward to.')); return; }
    for (const chat of chats) {
      const row = el('button', 'user-row'); row.type = 'button';
      row.appendChild(avatarNode(chat.title, chat.other && chat.other.username, false, chat.other && chat.other.avatar, chat.type === 'dm' ? chat.other : null));
      const main = el('span', 'chat-row-main');
      main.appendChild(nameNode(chat.title, chat.type === 'dm' ? chat.other : null));
      main.appendChild(el('span', 'chat-sub', chat.type === 'group' ? `${chat.memberCount} people` : (chat.other ? `@${chat.other.username}` : '')));
      row.appendChild(main);
      row.addEventListener('click', async () => {
        if (row.disabled) return;
        row.disabled = true;
        try {
          await api(`/api/chats/${chat.id}/messages`, {
            method: 'POST',
            body: { body: m.body || '', forwardedFromMessageId: m.id, clientMsgId: newClientMsgId() },
          });
          close();
          alert(`Forwarded to "${chat.title}".`);
          loadChats();
        } catch (e) { row.disabled = false; alert(e.message); }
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
  $('chat-pin').textContent = chat.pinned ? 'Unpin' : 'Pin';
  $('chat-archive').textContent = chat.archived ? 'Remove from archive' : 'Archive';
  $('chat-mute').textContent = chat.muted ? 'Unmute' : 'Mute';
}
function openChatPrefsMenu(chat) {
  openGenericSheet(chat.title || 'Chat', (body, close) => {
    body.appendChild(sheetActionBtn(chat.pinned ? 'Unpin' : 'Pin', 'pin', () => { close(); updateChatPref(chat, { pinned: !chat.pinned }); }));
    body.appendChild(sheetActionBtn(chat.archived ? 'Remove from archive' : 'Archive', 'archive', () => { close(); updateChatPref(chat, { archived: !chat.archived }); }));
    body.appendChild(sheetActionBtn(chat.muted ? 'Unmute' : 'Mute', 'bell-off', () => { close(); updateChatPref(chat, { muted: !chat.muted }); }));
    body.appendChild(sheetActionBtn('Open chat', 'chat', () => { close(); openChat(chat.id); }));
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
if ($('btn-chat-search')) $('btn-chat-search').addEventListener('click', openChatSearch);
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
      if (!msgs.length) { box.appendChild(el('p', 'muted small chat-search-empty', `"${q}" was not found in this chat.`)); return; }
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
          } else alert('This old message is not loaded on screen yet.');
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
  if (input) input.placeholder = 'Type a message…';
  const bar = $('chat-photo-preview');
  if (bar) bar.hidden = true;
  const img = $('chat-photo-preview-img');
  if (img) img.removeAttribute('src');
  updateComposerButtons();
}
if ($('btn-attach-menu')) $('btn-attach-menu').addEventListener('click', openAttachMenu);
if ($('btn-composer-emoji')) $('btn-composer-emoji').addEventListener('click', () => { if (state.currentChat) openStickerSheet(null); });
if ($('btn-composer-gift')) $('btn-composer-gift').addEventListener('click', () => { if (state.currentChat) openChatGiftSheet(); });
function translateComposerText() {
  const text = $('composer-input').value.trim()
    || (state.messages.filter((m) => m.body).slice(-1)[0] || {}).body || '';
  if (!text) { showToast('Write a message first, then tap translate.'); return; }
  openTranslateSheet(text);
}
function correctLastMessage() {
  const last = state.messages.filter((m) => m.body && (!state.me || m.senderId !== state.me.id)).slice(-1)[0];
  if (!last) { showToast('No message from the other person to correct yet.'); return; }
  openCorrectionSheet(last);
}
$('chat-photo-file').addEventListener('change', async () => {
  const file = $('chat-photo-file').files && $('chat-photo-file').files[0];
  $('chat-photo-file').value = '';
  if (!file) return;
  try {
    const dataUrl = await fileToStatusImageDataUrl(file);
    state.pendingChatPhoto = dataUrl;
    $('chat-photo-preview-img').src = dataUrl;
    $('chat-photo-preview').hidden = false;
    $('composer-input').placeholder = 'Write a caption (optional)';
    $('composer-input').focus();
  } catch (e) { alert(e.message); }
});
$('btn-cancel-chat-photo').addEventListener('click', () => {
  clearChatPhoto();
  $('composer-input').placeholder = 'Type a message…';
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
  if (input && !state.pendingChatPhoto) input.placeholder = 'Type a message…';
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
    const hideProgress = () => { if (prog) prog.hidden = true; };
    xhr.timeout = 180000;
    xhr.addEventListener('load', () => {
      hideProgress();
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* ignore */ }
      if (xhr.status === 401) reject(new Error('Your login has ended. Please log in again.'));
      else if (xhr.status >= 200 && xhr.status < 300 && data.ok) resolve(data);
      else reject(new Error(data.error || 'File was not sent. Try again.'));
    });
    xhr.addEventListener('error', () => {
      hideProgress();
      reject(new Error('Network was lost. The file was not sent.'));
    });
    xhr.addEventListener('timeout', () => {
      hideProgress();
      reject(new Error('Sending the file took too long. The file was not sent.'));
    });
    xhr.addEventListener('abort', () => {
      hideProgress();
      reject(new Error('File sending was stopped. The file was not sent.'));
    });
    xhr.send(JSON.stringify({
      fileName: pending.file.name,
      media: pending.dataUrl.startsWith('data:;')
        ? pending.dataUrl.replace('data:;', 'data:application/octet-stream;') : pending.dataUrl,
      caption,
      replyToId: state.replyTo ? state.replyTo.id : undefined,
    }));
  });
}

$('chat-attach-file').addEventListener('change', async () => {
  const file = $('chat-attach-file').files && $('chat-attach-file').files[0];
  $('chat-attach-file').value = '';
  if (!file) return;
  const maxMb = state.fileMaxMb || 25;
  if (file.size > maxMb * 1024 * 1024) {
    alert(`File is too large. Send a file smaller than ${maxMb} MB.`);
    return;
  }
  try {
    const dataUrl = await readFileAsDataUrl(file);
    state.pendingChatFile = { file, dataUrl };
    clearChatPhoto();
    $('chat-file-preview-text').textContent =
      `${file.name} · ${fmtFileSize(file.size)} — write a caption and tap Send.`;
    $('chat-file-preview').hidden = false;
    $('composer-input').placeholder = 'Write a caption (optional)';
    $('composer-input').focus();
  } catch { alert('File could not be read. Choose it again.'); }
});
$('btn-cancel-chat-file').addEventListener('click', clearChatFile);

// ---- voice note
async function startVoiceNote() {
  if (state.voiceRec) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
    alert('Voice notes cannot be recorded in this browser. Open in Chrome.');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    alert('Mic permission was not given. Allow it in browser settings, then try again.');
    return;
  }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
    .find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const rec = {
    recorder, stream, chunks: [], startedAt: Date.now(), cancelled: false, timer: null,
    chatId: state.currentChat ? state.currentChat.id : null,
    replyToId: state.replyTo ? state.replyTo.id : undefined,
  };
  state.voiceRec = rec;
  recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) rec.chunks.push(e.data); });
  recorder.addEventListener('stop', async () => {
    clearInterval(rec.timer);
    stream.getTracks().forEach((t) => t.stop());
    $('voice-record-bar').hidden = true;
    const durationSeconds = Math.max(1, Math.round((Date.now() - rec.startedAt) / 1000));
    state.voiceRec = null;
    if (rec.cancelled || !rec.chunks.length || !rec.chatId) return;
    const type = (recorder.mimeType || mime || 'audio/webm').split(';')[0];
    const blob = new Blob(rec.chunks, { type });
    if (blob.size > 8 * 1024 * 1024) { alert('Voice note is too long. Record a shorter one.'); return; }
    let media;
    try {
      media = await readFileAsDataUrl(blob);
    } catch {
      alert('Voice note could not be read. Record it again.');
      return;
    }
    await sendVoiceNote({
      chatId: rec.chatId, media, durationSeconds, replyToId: rec.replyToId,
    });
  });
  recorder.start();
  const voiceLabel = $('voice-record-label');
  if (voiceLabel) voiceLabel.textContent = 'Recording voice note';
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
function showVoiceRetryBar(pending) {
  $('voice-record-time').textContent = fmtDuration(pending.durationSeconds || 0);
  const voiceLabel = $('voice-record-label');
  if (voiceLabel) voiceLabel.textContent = 'Voice note not sent';
  $('voice-record-bar').hidden = false;
}
async function sendVoiceNote(pending) {
  try {
    const data = await api(`/api/chats/${pending.chatId}/media`, {
      method: 'POST',
      body: {
        media: pending.media, caption: '',
        durationSeconds: pending.durationSeconds, replyToId: pending.replyToId,
      },
    });
    state.pendingVoiceNote = null;
    $('voice-record-bar').hidden = true;
    clearComposerContext();
    if (data.message) upsertMessage(data.message);
    loadChats();
  } catch (e) {
    // Recording yahin rakho: Send dabane se wahi voice note dobara jayega.
    state.pendingVoiceNote = pending;
    showVoiceRetryBar(pending);
    alert(`${e.message}\nYour voice note is still here — tap Send to try again, or Cancel to discard it.`);
  }
}
$('btn-voice-note').addEventListener('click', () => {
  if (state.pendingVoiceNote) { showVoiceRetryBar(state.pendingVoiceNote); return; }
  startVoiceNote();
});
$('btn-cancel-voice').addEventListener('click', () => {
  if (state.voiceRec) { stopVoiceNote(true); return; }
  state.pendingVoiceNote = null;
  $('voice-record-bar').hidden = true;
});
$('btn-send-voice').addEventListener('click', () => {
  if (state.voiceRec) { stopVoiceNote(false); return; }
  if (state.pendingVoiceNote) sendVoiceNote(state.pendingVoiceNote);
});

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
  else if (empty) { empty.hidden = false; empty.textContent = 'No channels yet.'; }
}
$('btn-create-channel').addEventListener('click', () => {
  openGenericSheet('Create channel', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Broadcast channel: you post, followers read.'));
    const nameLabel = el('label', '', 'Channel name');
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 60; name.placeholder = 'For example: OpenTalk Updates';
    const descLabel = el('label', '', 'Description (optional)');
    const desc = document.createElement('input');
    desc.type = 'text'; desc.maxLength = 200; desc.placeholder = 'What is the channel about';
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Create channel'); save.type = 'button';
    save.addEventListener('click', async () => {
      if (!name.value.trim()) { err.textContent = 'Write the channel name.'; return; }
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
  body.appendChild(el('p', 'empty muted', 'Opening channel…'));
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
    const follow = el('button', `btn small-btn ${ch.following ? 'ghost' : 'primary'}`, ch.following ? 'Following' : 'Follow');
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
    const del = el('button', 'btn ghost small-btn', 'Delete channel'); del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm('This channel and all its posts will be deleted. Are you sure?')) return;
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
    input.maxLength = 2000; input.rows = 3; input.placeholder = 'Write a channel update…';
    input.className = 'channel-post-input';
    const file = document.createElement('input');
    file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    let pendingPhoto = null;
    const photoBtn = el('button', 'btn ghost small-btn icon-label'); photoBtn.type = 'button';
    photoBtn.append(iconNode('image'), el('span', '', 'Add photo'));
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
    const postBtn = el('button', 'btn primary small-btn', 'Post'); postBtn.type = 'button';
    postBtn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text && !pendingPhoto) { alert('Write something or add a photo.'); return; }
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
  if (!posts.length) list.appendChild(el('p', 'empty muted', 'No posts on this channel yet.'));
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
      dl.append(iconNode('download'), el('span', '', 'Photo download'));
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
  if (min < 1) return 'now';
  if (min < 60) return `${min} minutes ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} days ago`;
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
    badge.setAttribute('aria-label', video.muted ? 'Turn sound on' : 'Mute');
    badge.title = video.muted ? 'Muted — tap to turn sound on' : 'Sound is on — tap to mute';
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
      indicator.textContent = pulling ? 'Release to refresh' : 'Pull down to refresh…';
      indicator.style.transform = `translateY(${Math.min(44, dy / 2.4)}px)`;
    }
  }, { passive: true });
  const end = async () => {
    if (startY == null) return;
    const should = pulling;
    startY = null; pulling = false;
    if (!should) { indicator.hidden = true; indicator.style.transform = ''; return; }
    indicator.textContent = 'Refreshing…';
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
  openGenericSheet('Find friends and follow them', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Posts and status from people you follow will come in your feed. You can also find them later — you can skip for now.'));
    const search = document.createElement('input');
    search.type = 'search'; search.placeholder = 'Search @username or name';
    search.setAttribute('aria-label', 'Find friends');
    const results = el('div', 'onboarding-list');
    const suggestTitle = el('h3', 'section-title', 'Suggestions');
    const suggestions = el('div', 'onboarding-list');
    suggestions.appendChild(skeletonRows(3));
    let timer = null;
    const renderUsers = (box, users) => {
      box.textContent = '';
      const list = (users || []).filter((u) => !u.mine && u.username !== (state.me && state.me.username));
      if (!list.length) { box.appendChild(el('p', 'muted small', 'No suggestions yet. Search for a friend by @username.')); return; }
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
    const skip = el('button', 'btn ghost small-btn', 'Skip'); skip.type = 'button';
    skip.addEventListener('click', () => finishOnboarding(close));
    const done = el('button', 'btn primary small-btn', 'Get started'); done.type = 'button';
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
  if (q.length < 2) { showToast('Write at least 2 characters.'); return; }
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
    $('yt-shorts-empty-text').textContent = 'Try again after a short time.';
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
      $('yt-shorts-empty-title').textContent = `No Shorts found for “${state.ytSearchQuery}”`;
      $('yt-shorts-empty-text').textContent = 'Type another word, or choose a suggestion below:';
      renderShortsSearchSuggestions($('yt-shorts-empty-suggestions'), state.ytSearchSuggestions);
    } else {
      $('yt-shorts-empty-title').textContent = 'No YouTube Shorts yet';
      $('yt-shorts-empty-text').textContent = 'New Shorts will keep coming here and play in the official YouTube player.';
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
            showToast('Link copied.');
          }
        } catch { /* user ne share band kiya */ }
        return;
      }
      showToast('This plays in the official player — like/comment there.');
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
    avatar.setAttribute('aria-label', `View the channel of ${displayHandle || name} on OpenTalk`);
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
    idBtn.setAttribute('aria-label', `View the channel of ${displayHandle || name} on OpenTalk`);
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
    idLink.setAttribute('aria-label', `Open the channel of ${displayHandle}`);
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
      showToast(at >= 0 ? 'Unsubscribed.' : 'Subscribed — it will stay in OpenTalk.');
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
  soundBtn.setAttribute('aria-label', 'Turn sound on or off');
  const soundLabel = el('span', 'yt-short-action-label', state.ytShortsMuted ? 'Sound on' : 'Mute');
  soundBtn.addEventListener('click', () => {
    state.ytShortsMuted = !state.ytShortsMuted;
    document.querySelectorAll('#yt-shorts-feed .yt-short-action-btn[data-role="yt-sound"]')
      .forEach((b) => setIcon(b, state.ytShortsMuted ? 'bell-off' : 'speaker'));
    document.querySelectorAll('#yt-shorts-feed .yt-short-action-label[data-role="yt-sound-label"]')
      .forEach((b) => { b.textContent = state.ytShortsMuted ? 'Sound on' : 'Mute'; });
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
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hours ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} days ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months} months ago`;
  return `${Math.round(months / 12)} years ago`;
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
    showToast(at >= 0 ? 'Unsubscribed.' : 'Subscribed — it will stay in OpenTalk.');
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
  thumbBtn.setAttribute('aria-label', `Watch ${video.title} on OpenTalk`);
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
  avatar.setAttribute('aria-label', `View the channel of ${video.channelName} on OpenTalk`);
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
function ytShortsShelf(videos, heading = 'Shorts') {
  const wrap = el('section', 'yt-shorts-shelf');
  const head = el('div', 'yt-shelf-head');
  const shelfTitle = el('h3', 'icon-heading');
  shelfTitle.append(iconNode('video'), el('span', '', heading));
  head.appendChild(shelfTitle);
  const all = el('button', 'yt-shelf-all', 'All Shorts ›');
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
    box.append(el('p', '', e.message), el('p', 'muted', 'Try again after a short time.'));
    home.appendChild(box);
  }
  return undefined;
}
function renderYtHome(data) {
  const home = $('yt-home');
  home.textContent = '';
  home.scrollTop = 0;
  const head = el('div', 'yt-home-head');
  const ytTitle = el('h2', 'yt-home-title icon-heading');
  ytTitle.append(iconNode('play'), el('span', '', 'YouTube — inside OpenTalk'));
  head.appendChild(ytTitle);
  head.appendChild(el('p', 'yt-home-note',
    'Shorts and long videos will all play here. Videos come from YouTube and '
    + 'play in the official player — it will not send you to Chrome or the YouTube app.'));
  home.appendChild(head);
  const chips = el('div', 'yt-chips');
  for (const c of data.categories || []) {
    const chip = el('button', 'yt-chip' + (c.id === data.category ? ' active' : ''),
      c.id === 'mix' ? 'All' : c.label.replace(/^\S+\s/, ''));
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
    box.append(el('p', '', 'No videos in this category yet.'),
      el('p', 'muted', 'New videos will keep coming on their own.'));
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
  for (const [action, icon, label] of [['like', 'thumbs-up', 'Like'], ['comment', 'comment', 'Comment'],
    ['save', 'bookmark', 'Save'], ['share', 'share', 'Share']]) {
    const btn = el('button', 'yt-action-chip icon-label');
    btn.append(iconNode(icon), el('span', '', label));
    btn.type = 'button';
    btn.addEventListener('click', async () => {
      if (requireLoginFor(action, { mode: 'youtube', view: 'watch', videoId: video.videoId })) return;
      if (action === 'share') {
        const url = `${location.origin}/?watch=${encodeURIComponent(video.videoId)}`;
        try {
          if (navigator.share) await navigator.share({ title: video.title, url });
          else { await navigator.clipboard.writeText(url); showToast('OpenTalk link copied.'); }
        } catch { /* share band kiya */ }
        return;
      }
      showToast('This plays in the official player — like/comment there.');
    });
    actions.appendChild(btn);
  }
  home.appendChild(actions);
  if (related.shorts && related.shorts.length) {
    home.appendChild(ytShortsShelf(related.shorts));
  }
  if (related.longs && related.longs.length) {
    home.appendChild(el('h3', 'yt-related-head', 'More videos'));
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
      el('p', 'muted', 'You can also search by writing the channel name.'));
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
    home.appendChild(ytShortsShelf(data.shorts, 'Shorts from this channel'));
  }
  if (data.longs && data.longs.length) {
    const longHead = el('h3', 'yt-related-head icon-heading');
    longHead.append(iconNode('video'), el('span', '', 'Long videos'));
    home.appendChild(longHead);
    for (const v of data.longs) home.appendChild(ytLongCard(v));
  }
  if (!(data.shorts || []).length && !(data.longs || []).length) {
    home.appendChild(el('p', 'muted', 'Videos from this channel are not in the pool yet.'));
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
  home.appendChild(el('h2', 'yt-search-title', `Results for “${data.query}”`));
  if (data.scopeNote) home.appendChild(el('p', 'yt-home-note', data.scopeNote));
  if (!data.videos || !data.videos.length) {
    const box = el('div', 'yt-home-empty');
    box.append(el('p', '', 'No video found.'),
      el('p', 'muted', 'Type another word, or choose a suggestion:'));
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
  const quoteText = el('span', '', 'Instagram reel is loading in this app…');
  quote.appendChild(quoteText);
  wrap.appendChild(quote);

  const fallback = el('div', 'ig-fallback');
  fallback.appendChild(el('p', 'muted small',
    'The reel will play in this app. If it does not load, scroll to the next reel.'));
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
  btn.appendChild(icon === 'heart' ? lineIconNode('heart') : iconNode(icon));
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
    muteBadge.title = state.reelsMuted ? 'Muted — tap to turn sound on' : 'Sound is on';
  };
  syncMute();
  item.appendChild(muteBadge);

  let lastTap = 0;
  video.addEventListener('click', () => {
    const t = Date.now();
    if (t - lastTap < 350) {
      const heart = burstHeart();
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
  const like = reelActionBtn('heart', 'Like', reel.liked ? 'liked' : '');
  like.btn.dataset.role = 'reel-like-btn';
  like.count.dataset.role = 'reel-likes';
  like.count.textContent = fmtCount(reel.likeCount || 0);
  like.btn.addEventListener('click', () => { if (!reel.liked) popEffect(like.btn); toggleReelLike(reel); });
  const comment = reelActionBtn('comment', 'View comments');
  comment.count.dataset.role = 'reel-comments';
  comment.count.textContent = fmtCount(reel.commentCount || 0);
  comment.btn.addEventListener('click', () => openComments(reel, false, 'reel'));
  const share = reelActionBtn('send', 'Share');
  share.count.textContent = 'Share';
  share.btn.addEventListener('click', () => shareReel(reel));
  const save = reelActionBtn('bookmark', 'Save', reel.saved ? 'saved' : '');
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
    title: 'Share reel',
    text: `OpenTalk reel by @${reel.author.username}`,
    url: `${location.origin}/?reel=${reel.id}`,
    mediaUrl: reel.mediaUrl || null,
    mediaName: `reel-${reel.id}`,
    onSendFriend: (username) => api(`/api/reels/${reel.id}/share`, { method: 'POST', body: { username } }),
  });
}
function reelMenu(reel, item) {
  openGenericSheet('Reel', (body, close) => {
    if (reel.mediaUrl) {
      body.appendChild(sheetActionBtn('Reel download', 'download', () => {
        close();
        downloadMedia(reel.mediaUrl, `reel-${reel.id}`);
      }));
    }
    body.appendChild(sheetActionBtn('Share', 'share', () => { close(); shareReel(reel); }));
    body.appendChild(sheetActionBtn('Copy link', 'copy', async () => {
      close();
      try { await navigator.clipboard.writeText(`${location.origin}/?reel=${reel.id}`); showToast('Link copied.'); }
      catch { prompt('Copy this link:', `${location.origin}/?reel=${reel.id}`); }
    }));
    if (reel.mine) {
      body.appendChild(sheetActionBtn('Delete reel', 'trash', async () => {
        close();
        if (!confirm('This reel will be deleted forever. Are you sure?')) return;
        try {
          await api(`/api/reels/${reel.id}`, { method: 'DELETE' });
          state.reels = state.reels.filter((r) => r.id !== reel.id);
          item.remove();
          observeReels();
        } catch (e) { alert(e.message); }
      }, true));
    } else {
      body.appendChild(sheetActionBtn('Report', 'flag', async () => {
        close();
        const reason = prompt('Write the reason for the report:');
        if (!reason) return;
        try {
          const data = await api(`/api/reels/${reel.id}/report`, { method: 'POST', body: { reason } });
          alert(data.message || 'Report sent. Thank you.');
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
  if (!reels || !reels.length) return el('p', 'empty muted', 'No reels yet.');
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
    $('you-posts-empty').textContent = 'No old reels yet.';
    $('you-posts-empty').hidden = false;
  }
}
async function openReelById(id) {
  // Purani OpenTalk reel sirf profile/link se khulti hai; Reels tab ke
  // YouTube/Instagram hisse waise hi rehte hain, upload wapas nahi aata.
  $('profile-screen').hidden = true;
  $('post-screen').hidden = true;
  showReelsPane(false);
  try {
    const data = await api(`/api/reels/${id}`);
    state.reels = data.reel ? [data.reel] : [];
  } catch {
    state.reels = [];
  }
  if (!state.reels.length) {
    alert('This old reel was not found.');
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
  $('menu-dropdown').hidden = true;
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
      banner.textContent = data.message || 'OpenTalk is under maintenance. Try again in a short time.';
      banner.hidden = false;
      document.body.classList.add('has-maintenance');
    } else {
      banner.hidden = true;
      document.body.classList.remove('has-maintenance');
    }
    const note = $('site-status-note');
    if (maintenance) {
      note.textContent = 'The site is under maintenance — login or some features may stay off for a short time.';
      note.hidden = false;
    } else if (!registrationOpen) {
      note.textContent = 'New accounts are closed for now. If you already have an account, log in with that email.';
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
      else reject(new Error(data.error || 'Upload failed. Try again.'));
    });
    xhr.addEventListener('error', () => reject(new Error('Network lost. Check your internet and retry.')));
    xhr.addEventListener('abort', () => reject(new Error('Upload stopped. Retry.')));
    xhr.send(JSON.stringify(body));
  });
}
function startUploadJob(job) {
  const box = $('upload-progress');
  const row = el('div', 'upload-job');
  const label = el('span', 'upload-job-label', job.label || 'Uploading…');
  const barWrap = el('span', 'upload-bar');
  const fill = el('span', 'upload-bar-fill');
  barWrap.appendChild(fill);
  const pct = el('span', 'upload-job-pct', '0%');
  const retry = el('button', 'btn primary small-btn upload-retry', 'Retry');
  retry.type = 'button'; retry.hidden = true;
  const dismiss = el('button', 'icon-btn upload-dismiss');
  dismiss.type = 'button'; dismiss.setAttribute('aria-label', 'Close');
  dismiss.appendChild(iconNode('close'));
  dismiss.addEventListener('click', () => { row.remove(); if (!box.childNodes.length) box.hidden = true; });
  row.append(label, barWrap, pct, retry, dismiss);
  box.appendChild(row);
  box.hidden = false;
  const run = async () => {
    retry.hidden = true;
    row.classList.remove('failed', 'done');
    label.textContent = job.label || 'Uploading…';
    fill.style.width = '2%'; pct.textContent = '0%';
    try {
      const data = await xhrUpload(job.path, job.body, (p) => {
        fill.style.width = `${Math.max(2, p)}%`;
        pct.textContent = `${p}%`;
        if (p >= 100) label.textContent = 'Uploaded. Your post is getting ready…';
      });
      fill.style.width = '100%'; pct.textContent = '100%';
      row.classList.add('done');
      label.textContent = job.successMsg || 'Done!';
      showToast(job.successMsg || 'Uploaded.');
      if (job.draftId) deleteDraft(job.draftId);
      if (job.onSuccess) { try { await job.onSuccess(data); } catch { /* refresh fail chup */ } }
      setTimeout(() => { row.remove(); if (!box.childNodes.length) box.hidden = true; }, 4000);
    } catch (e) {
      row.classList.add('failed');
      label.textContent = `${job.failLabel || 'Upload failed'} — ${e.message}`;
      pct.textContent = '';
      retry.hidden = false;
      showToast('Upload failed. There is a retry button above.', 4500);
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
  if (!url) { showToast('No media found to download.'); return; }
  showToast('Downloading…');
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
    showToast('Downloaded.');
  } catch {
    window.open(url, '_blank', 'noopener');
    showToast('Direct download did not work, so the media was opened in a new tab — save it from there.', 4500);
  }
}
function postMediaItems(post) {
  if (post.mediaItems && post.mediaItems.length) return post.mediaItems;
  if (post.mediaUrl) return [{ url: post.mediaUrl, type: post.type }];
  return [];
}

// ---- share sheet: dost ko bhejo / link copy / WhatsApp / system share / download
function openShareSheet(opts) {
  openGenericSheet(opts.title || 'Share', (body, close) => {
    if (opts.onSendFriend) {
      body.appendChild(el('p', 'muted small', 'Send to a friend in OpenTalk chat:'));
      const row = el('div', 'share-friend-row');
      const input = document.createElement('input');
      input.type = 'text'; input.maxLength = 20; input.placeholder = 'friend_username';
      input.setAttribute('aria-label', 'Friend username');
      const send = el('button', 'btn primary small-btn', 'Send'); send.type = 'button';
      const err = el('p', 'error');
      send.addEventListener('click', async () => {
        const username = input.value.trim().replace(/^@/, '');
        if (!/^[a-z0-9_]{3,20}$/i.test(username)) { err.textContent = 'Write a correct @username.'; return; }
        send.disabled = true;
        try {
          const data = await opts.onSendFriend(username);
          close();
          showToast((data && data.message) || `Sent to @${username}.`);
        } catch (e) { err.textContent = e.message; send.disabled = false; }
      });
      row.append(input, send);
      body.append(row, err);
    }
    if (opts.url) {
      body.appendChild(sheetActionBtn('Send on WhatsApp', 'send', () => {
        const text = encodeURIComponent(`${opts.text || 'View on OpenTalk'} ${opts.url}`);
        window.open(`https://wa.me/?text=${text}`, '_blank', 'noopener');
        close();
      }));
      body.appendChild(sheetActionBtn('Copy link', 'copy', async () => {
        close();
        try { await navigator.clipboard.writeText(opts.url); showToast('Link copied.'); }
        catch { prompt('Copy this link:', opts.url); }
      }));
      if (navigator.share) {
        body.appendChild(sheetActionBtn('Share to other apps', 'share', async () => {
          close();
          try { await navigator.share({ title: 'OpenTalk', text: opts.text || '', url: opts.url }); }
          catch { /* user ne band kiya */ }
        }));
      }
    }
    if (opts.mediaUrl) {
      body.appendChild(sheetActionBtn('Media download', 'download', () => {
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
        reject(new Error('The cropped photo is too large.'));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('Photo could not be cropped.'));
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
        ? `${state.pendingPostPhotos.length} photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio. Write a caption and tap Share.`
        : `${state.pendingPostPhotos.length} photo post (carousel) is ready. Write a caption and tap Share.`;
    } else if (state.pendingPostMedia && state.pendingPostMedia.kind === 'image') {
      const original = state.pendingPostMedia.originalMedia || state.pendingPostMedia.media;
      state.pendingPostMedia.originalMedia = original;
      state.pendingPostMedia.media = ratio ? await cropDataUrl(original, ratio) : original;
      const preview = $('post-preview-img');
      preview.src = state.pendingPostMedia.media;
      preview.style.aspectRatio = ratio ? String(ratio) : '';
      preview.classList.toggle('preview-cropped', !!ratio);
      $('post-compose-note').textContent = ratio
        ? `Photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio. Write a caption and tap Share.`
        : 'Photo is ready. Write a caption and tap Share.';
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
      ? `Photo ${value === '1' ? '1:1' : value === '0.8' ? '4:5' : '9:16'} ratio and will be added to your 24-hour status.`
      : 'Photo will be added to your 24-hour status.';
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
    showToast('Draft could not be saved — browser storage is full. Delete old drafts.', 4500);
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
  main.appendChild(el('span', 'draft-caption', d.caption || '(no caption)'));
  const when = new Date(d.updatedAt).toLocaleString('hi-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  main.appendChild(el('span', 'draft-meta',
    `${when} · ${fmtBytes(draftSize(d))}${d.mediaOmitted ? ' · media was large, so it was not kept in the draft — choose it again' : ''}`));
  row.appendChild(main);
  const cont = el('button', 'btn primary small-btn', 'Complete'); cont.type = 'button';
  cont.addEventListener('click', () => onContinue(d));
  const del = el('button', 'icon-btn draft-del'); del.type = 'button';
  del.setAttribute('aria-label', 'Delete draft'); del.title = 'Delete draft';
  del.appendChild(iconNode('trash'));
  del.addEventListener('click', () => { deleteDraft(d.id); showToast('Draft deleted.'); });
  row.append(cont, del);
  return row;
}
function renderDraftsInto(box, kind, onContinue) {
  if (!box) return;
  const drafts = loadDrafts().filter((d) => d.kind === kind);
  box.textContent = '';
  if (!drafts.length) { box.hidden = true; return; }
  box.hidden = false;
  box.appendChild(el('p', 'drafts-title', `Drafts (${drafts.length}) — saved in this browser`));
  for (const d of drafts) box.appendChild(draftRow(d, onContinue));
  box.appendChild(el('p', 'muted small drafts-note',
    'Drafts stay only on this phone/browser. A large video/photo is not kept in a draft, only the caption is kept.'));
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
    if (announce) $('create-post-error').textContent = 'First choose a photo/video or write a caption for the draft.';
    return null;
  }
  const draft = saveDraft('post', data);
  if (draft) {
    state.currentPostDraftId = draft.id;
    if (announce) {
      showToast(draft.mediaOmitted
        ? 'Draft saved (media was large, only the caption was kept — you will need to choose the media again).'
        : `Draft saved (${fmtBytes(draftSize(draft))}).`);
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
    $('post-compose-note').textContent = 'Draft opened. Check the caption and tap Share.';
  } else if (d.media && d.mediaKind === 'image') {
    state.pendingPostMedia = { media: d.media, originalMedia: d.media, kind: 'image' };
    $('post-preview-img').src = d.media;
    $('post-preview-img').hidden = false;
    $('post-ratio-row').hidden = false;
    $('post-compose-note').textContent = 'Draft opened. Check the caption and tap Share.';
  } else if (d.media && d.mediaKind === 'video') {
    state.pendingPostMedia = { media: d.media, kind: 'video', durationSeconds: d.durationSeconds || undefined };
    $('post-preview-video').src = d.media;
    $('post-preview-video').hidden = false;
    $('post-compose-note').textContent = 'Draft opened. Check the caption and tap Share.';
  } else {
    $('post-compose-note').textContent = d.mediaOmitted
      ? 'Draft caption loaded. The media was large, so it was not in the draft — choose the photo/video again.'
      : 'Draft opened. Choose a photo/video or share a text post.';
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
    if (announce) $('status-compose-note').textContent = 'A draft needs a photo/video or a caption first.';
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
        ? 'Status draft saved (media was large, only the caption was kept).'
        : `Status draft saved (${fmtBytes(draftSize(draft))}).`);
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
    $('status-compose-note').textContent = 'Draft opened. Check the caption and tap Share.';
  } else if (d.media && d.mediaKind === 'video') {
    state.pendingStatusMedia = { kind: 'video', media: d.media, previewUrl: null, durationSeconds: d.durationSeconds || null };
    const video = $('status-media-preview-video');
    video.src = d.media;
    video.hidden = false;
    $('status-compose-note').textContent = 'Draft opened. Check the caption and tap Share.';
  } else {
    $('status-compose-note').textContent = 'Draft caption loaded. Choose the photo/video again, then tap Share.';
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
    title: 'Share status',
    text: `@${item.username || ''} OpenTalk status${item.caption || item.body ? `: ${item.caption || item.body}` : ''}`,
    url: item.username ? profileLink(item.username) : location.origin,
    mediaUrl: item.mediaUrl || null,
    mediaName: `status-${item.username || 'user'}-${item.id}`,
  });
});


// ---- My effects (You tab): owner ke diye hue (granted) me se chuno
state.effectTemplates = null;
state.effectTemplatesPromise = null;
state.myEffectsSignature = '';
const EFFECT_CATEGORIES = [
  ['frame', 'frames', 'Avatar frame'],
  ['name', 'nameEffects', 'Name colour'],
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
      'The effects list has not loaded yet. Check your internet and open the You tab again.'));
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
      ? 'You do not have any effect yet. Give yourself an effect from the Special Effects tab in the Admin Panel, then choose it here.'
      : 'The owner has not given you any special effect yet. When the owner gives you an effect, you can choose an avatar frame, name colour, profile background and badge animation here.'));
    return;
  }
  box.appendChild(el('p', 'muted small', 'Choose from effects given by the owner. Choosing "None" will remove that effect.'));
  const grid = el('div', 'my-effects-grid');
  const selects = {};
  for (const [key, , label] of EFFECT_CATEGORIES) {
    const wrap = el('label', '', label);
    const select = document.createElement('select');
    select.setAttribute('aria-label', label);
    const noneOpt = document.createElement('option');
    noneOpt.value = 'none'; noneOpt.textContent = 'None';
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
  const save = el('button', 'btn primary block', 'Save effects');
  save.type = 'button'; save.id = 'btn-save-my-effects';
  save.addEventListener('click', async () => {
    const fx = {};
    for (const [k] of EFFECT_CATEGORIES) fx[k] = selects[k].value;
    save.disabled = true;
    save.textContent = 'Saving…';
    try {
      const data = await api('/api/me/effects', { method: 'PATCH', body: fx });
      if (data.user) state.me = { ...state.me, ...data.user };
      else if (data.effects) state.me.effects = data.effects;
      else state.me.effects = fx;
      state.myEffectsSignature = '';
      renderYou();
      showToast(data.message || 'Effects applied.');
    } catch (e) {
      msg.textContent = e.message;
    } finally {
      save.disabled = false;
      save.textContent = 'Save effects';
    }
  });
  box.append(save, msg);
}


// ------------------------------------------------- language exchange
// HelloTalk jaisa: language partners, moments, correction. Apna design,
// asal user hi dikhte hain, koi fake nahi.
const LANGUAGES = ['Hindi','English','Spanish','French','German','Japanese','Korean',
  'Chinese','Arabic','Portuguese','Russian','Italian','Bengali','Tamil','Telugu',
  'Marathi','Urdu','Punjabi','Gujarati','Kannada','Malayalam','Turkish',
  'Indonesian','Vietnamese','Thai'];
const COUNTRIES = ['India','Pakistan','Bangladesh','Nepal','Sri Lanka','United States',
  'United Kingdom','Canada','Australia','UAE','Saudi Arabia','Japan','South Korea',
  'China','Spain','France','Germany','Italy','Brazil','Mexico','Russia','Turkey',
  'Indonesia','Egypt','Nigeria','Philippines','Vietnam','Thailand','Other'];
const LANG_CODES = { Hindi:'hi', English:'en', Spanish:'es', French:'fr', German:'de',
  Japanese:'ja', Korean:'ko', Chinese:'zh', Arabic:'ar', Portuguese:'pt', Russian:'ru',
  Italian:'it', Bengali:'bn', Tamil:'ta', Telugu:'te', Marathi:'mr', Urdu:'ur',
  Punjabi:'pa', Gujarati:'gu', Kannada:'kn', Malayalam:'ml', Turkish:'tr',
  Indonesian:'id', Vietnamese:'vi', Thai:'th' };
function fillSelect(select, options, anyLabel) {
  if (!select || select.dataset.filled) return;
  select.dataset.filled = '1';
  const first = document.createElement('option');
  first.value = ''; first.textContent = anyLabel;
  select.appendChild(first);
  for (const name of options) {
    const opt = document.createElement('option');
    opt.value = name; opt.textContent = name;
    select.appendChild(opt);
  }
}
function fillLanguageSelects() {
  for (const id of ['profile-native','profile-learning','you-native','you-learning','moment-language','room-language']) {
    fillSelect($(id), LANGUAGES, 'Choose language');
  }
  for (const id of ['profile-country','you-country']) fillSelect($(id), COUNTRIES, 'Choose country');
  fillSelect($('discover-native'), LANGUAGES, 'Any language');
  fillSelect($('discover-learning'), LANGUAGES, 'Any language');
  fillSelect($('discover-country'), COUNTRIES, 'Any country');
  fillSelect($('moments-filter'), LANGUAGES, 'All languages');
}
fillLanguageSelects();

function languageLine(u) {
  const bits = [];
  if (u.nativeLanguage) bits.push(`Speaks ${u.nativeLanguage}`);
  if (u.learningLanguage) bits.push(`Learning ${u.learningLanguage}`);
  if (u.country) bits.push(u.country);
  if (u.ageGroup) bits.push(u.ageGroup === 'teen' ? '13-17' : '18+');
  if (u.proficiency) bits.push(u.proficiency);
  if (u.interests) bits.push(u.interests);
  return bits.join(' · ');
}
function discoverCard(u) {
  const card = el('div', 'discover-card partner-card');
  const head = el('div', 'discover-head');
  const avWrap = el('span', 'avatar-wrap partner-avatar-wrap');
  const avBtn = el('button', 'discover-avatar-btn'); avBtn.type = 'button';
  avBtn.appendChild(avatarNode(u.name, u.username, u.online, u.avatar, u));
  avBtn.addEventListener('click', () => openProfile(u.username));
  avWrap.appendChild(avBtn);
  if (u.country) { const cc = el('span', 'country-badge', countryCode(u.country)); cc.title = u.country; avWrap.appendChild(cc); }
  head.appendChild(avWrap);
  const main = el('div', 'chat-row-main');
  main.appendChild(nameNode(u.name || `@${u.username}`, u));
  const langBits = [];
  if (u.nativeLanguage) langBits.push(countryCode(u.nativeLanguage) === u.nativeLanguage ? u.nativeLanguage : (LANG_CODES[u.nativeLanguage] || u.nativeLanguage).toUpperCase());
  if (u.learningLanguage) langBits.push((LANG_CODES[u.learningLanguage] || u.learningLanguage).toUpperCase());
  if (langBits.length) main.appendChild(el('div', 'partner-lang', langBits.join('  ⇄  ')));
  main.appendChild(el('div', 'partner-active' + (u.online ? ' online' : ''),
    u.online ? 'Active now' : (u.lastSeenAt ? `Active ${fmtTime(u.lastSeenAt)}` : `@${u.username}`)));
  head.appendChild(main);
  const waveBtn = el('button', 'wave-btn'); waveBtn.type = 'button';
  waveBtn.setAttribute('aria-label', `Wave at ${u.name || u.username}`);
  waveBtn.title = 'Wave — sends a hello message';
  waveBtn.appendChild(iconNode('hand'));
  waveBtn.addEventListener('click', async () => {
    waveEffect(waveBtn);
    waveBtn.disabled = true;
    try {
      const data = await api('/api/chats/dm', { method: 'POST', body: { username: u.username } });
      const hello = state.me && state.me.learningLanguage
        ? `Hello! I waved at you. I am learning ${state.me.learningLanguage} — let us practise together.`
        : 'Hello! I waved at you. Let us practise together.';
      await api(`/api/chats/${data.chat.id}/messages`, { method: 'POST', body: { body: hello } });
      showToast(`Wave sent to @${u.username}.`);
      document.querySelector('[data-tab="chats"]').click();
      await loadChats();
      openChat(data.chat.id);
    } catch (e) { alert(e.message); waveBtn.disabled = false; }
  });
  head.appendChild(waveBtn);
  card.appendChild(head);
  if (u.about) card.appendChild(el('p', 'discover-about', u.about));
  const tags = [];
  if (u.matchScore > 0) tags.push('Good match');
  if (u.proficiency) tags.push(u.proficiency);
  if (u.country) tags.push(u.country);
  for (const t of String(u.interests || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 4)) tags.push(t);
  if (tags.length) {
    const tagRow = el('div', 'partner-tags');
    for (const t of tags) tagRow.appendChild(el('span', 'partner-tag', t));
    card.appendChild(tagRow);
  }
  const actions = el('div', 'discover-actions');
  const msgBtn = el('button', 'btn primary small-btn icon-label'); msgBtn.type = 'button';
  msgBtn.append(iconNode('chat'), el('span', '', 'Message'));
  msgBtn.addEventListener('click', async () => {
    document.querySelector('[data-tab="chats"]').click();
    await startDm(u.username);
  });
  actions.appendChild(msgBtn);
  actions.appendChild(followButton(u));
  const moreBtn = el('button', 'btn ghost small-btn icon-label'); moreBtn.type = 'button';
  moreBtn.append(iconNode('shield'), el('span', '', 'Safety'));
  moreBtn.addEventListener('click', () => openUserSafetySheet(u));
  actions.appendChild(moreBtn);
  card.appendChild(actions);
  return card;
}
function openUserSafetySheet(u) {
  openGenericSheet(`Safety — @${u.username}`, (body, close) => {
    body.appendChild(el('p', 'muted',
      'This is for language learning only. Never send money, login codes or private photos to a stranger.'));
    body.appendChild(sheetActionBtn('View profile', 'user', () => { close(); openProfile(u.username); }));
    body.appendChild(sheetActionBtn('Block', 'block', async () => {
      close();
      if (!confirm(`Block @${u.username}?`)) return;
      try {
        const data = await api(`/api/users/${u.username}/block`, { method: 'POST' });
        showToast(data.message || 'Blocked.');
        loadDiscover();
      } catch (e) { alert(e.message); }
    }, true));
    body.appendChild(sheetActionBtn('Report', 'flag', async () => {
      close();
      const reason = prompt('Write the reason for the report:');
      if (!reason) return;
      try {
        const data = await api(`/api/users/${u.username}/report`, { method: 'POST', body: { reason } });
        showToast(data.message || 'Report sent.');
      } catch (e) { alert(e.message); }
    }, true));
  });
}
async function loadDiscover() {
  const list = $('discover-list');
  if (!list) return;
  fillLanguageSelects();
  const params = new URLSearchParams();
  if ($('discover-native').value) params.set('native', $('discover-native').value);
  if ($('discover-learning').value) params.set('learning', $('discover-learning').value);
  if ($('discover-country').value) params.set('country', $('discover-country').value);
  const q = $('discover-q').value.trim();
  if (q) params.set('q', q);
  if ($('discover-proficiency') && $('discover-proficiency').value) params.set('proficiency', $('discover-proficiency').value);
  if ($('discover-interest') && $('discover-interest').value.trim()) params.set('interest', $('discover-interest').value.trim());
  if ($('discover-new') && $('discover-new').checked) params.set('new', '1');
  list.textContent = '';
  list.appendChild(el('p', 'empty muted', 'Finding language partners…'));
  try {
    const data = await api(`/api/discover?${params.toString()}`);
    list.textContent = '';
    for (const u of data.users) list.appendChild(discoverCard(u));
    $('discover-empty').hidden = data.users.length > 0;
    const note = $('discover-note');
    if (state.me && !state.me.nativeLanguage && !state.me.learningLanguage) {
      note.hidden = false;
      note.textContent = 'Tip: set your language in the You tab, then good matches will come first.';
    } else note.hidden = true;
  } catch (e) {
    list.textContent = '';
    list.appendChild(el('p', 'empty muted', e.message));
    $('discover-empty').hidden = true;
  }
}
if ($('btn-discover-search')) $('btn-discover-search').addEventListener('click', loadDiscover);
for (const id of ['discover-native','discover-learning','discover-country','discover-proficiency','discover-new']) {
  if ($(id)) $(id).addEventListener('change', loadDiscover);
}
let discoverTimer = null;
if ($('discover-q')) $('discover-q').addEventListener('input', () => {
  clearTimeout(discoverTimer);
  discoverTimer = setTimeout(loadDiscover, 350);
});

// Moments
async function loadMoments(reset = false) {
  const list = $('moments-list');
  if (!list) return;
  fillLanguageSelects();
  if (reset) { state.momentsOffset = 0; state.moments = []; list.textContent = ''; }
  const lang = $('moments-filter') ? $('moments-filter').value : '';
  try {
    const data = await api(`/api/moments?limit=20&offset=${state.momentsOffset || 0}`
      + (lang ? `&language=${encodeURIComponent(lang)}` : ''));
    for (const post of data.posts) {
      state.moments.push(post);
      list.appendChild(postCard(post));
    }
    state.momentsOffset = (state.momentsOffset || 0) + data.posts.length;
    $('moments-empty').hidden = state.moments.length > 0;
    $('btn-moments-more').hidden = !data.hasMore;
  } catch (e) {
    if (reset) list.appendChild(el('p', 'empty muted', e.message));
  }
}
if ($('btn-moments-more')) $('btn-moments-more').addEventListener('click', () => loadMoments(false));
if ($('moments-filter')) $('moments-filter').addEventListener('change', () => loadMoments(true));
if ($('btn-post-moment')) $('btn-post-moment').addEventListener('click', async () => {
  const body = $('moment-body').value.trim();
  const language = $('moment-language').value
    || (state.me && (state.me.learningLanguage || state.me.nativeLanguage)) || '';
  if (!body) { $('moment-msg').textContent = 'Write your moment first.'; return; }
  try {
    const data = await api('/api/moments', { method: 'POST', body: { body, language, topic: $('moment-topic') ? $('moment-topic').value.trim() : '' } });
    $('moment-body').value = '';
    $('moment-msg').textContent = data.message || 'Moment posted.';
    loadMoments(true);
  } catch (e) { $('moment-msg').textContent = e.message; }
});

function openMomentCorrections(post) {
  openGenericSheet('Corrections', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Original moment:'));
    body.appendChild(el('p', 'correction-original', post.caption || ''));
    const listBox = el('div', 'corrections-list');
    listBox.appendChild(el('p', 'muted small', 'Loading corrections…'));
    body.appendChild(listBox);
    const load = async () => {
      try {
        const data = await api(`/api/moments/${post.id}/corrections`);
        listBox.textContent = '';
        if (!data.corrections.length) {
          listBox.appendChild(el('p', 'muted small', 'No corrections yet. Be the first to help.'));
        }
        for (const c of data.corrections) {
          const item = el('div', 'correction-item');
          const head = el('div', 'msg-correction-head');
          head.appendChild(iconNode('pen-check'));
          head.appendChild(el('strong', '', `@${c.author.username}`));
          if (c.author.nativeLanguage) head.appendChild(el('span', 'muted small', `speaks ${c.author.nativeLanguage}`));
          if (c.mine || post.mine) {
            const del = el('button', 'msg-correction-del'); del.type = 'button';
            del.appendChild(iconNode('trash'));
            del.setAttribute('aria-label', 'Delete correction');
            del.addEventListener('click', async () => {
              try {
                await api(`/api/corrections/${c.id}`, { method: 'DELETE' });
                post.correctionCount = Math.max(0, (post.correctionCount || 1) - 1);
                load();
              } catch (e) { alert(e.message); }
            });
            head.appendChild(del);
          }
          item.appendChild(head);
          item.appendChild(el('div', 'msg-correction-text', c.correctedText));
          if (c.note) item.appendChild(el('div', 'msg-correction-note', c.note));
          listBox.appendChild(item);
        }
      } catch (e) {
        listBox.textContent = '';
        listBox.appendChild(el('p', 'muted small', e.message));
      }
    };
    load();
    if (!post.mine) {
      const input = document.createElement('textarea');
      input.maxLength = 1000; input.rows = 3;
      input.placeholder = 'Write the correct version…';
      input.value = post.caption || '';
      const note = document.createElement('input');
      note.type = 'text'; note.maxLength = 300;
      note.placeholder = 'Why? (optional, in simple words)';
      const err = el('p', 'error');
      const save = el('button', 'btn primary block', 'Send correction'); save.type = 'button';
      save.addEventListener('click', async () => {
        try {
          const data = await api(`/api/moments/${post.id}/corrections`, {
            method: 'POST',
            body: { correctedText: input.value.trim(), note: note.value.trim() },
          });
          post.correctionCount = data.correctionCount;
          note.value = '';
          load();
          showToast('Correction sent. Thank you for helping.');
        } catch (e) { err.textContent = e.message; }
      });
      body.append(input, note, err, save);
    } else {
      body.appendChild(el('p', 'muted small', 'Others can correct your moment here.'));
    }
  });
}

// Chat correction sheet
function openCorrectionSheet(m) {
  openGenericSheet('Correct this message', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Original message:'));
    body.appendChild(el('p', 'correction-original', m.body || ''));
    const input = document.createElement('textarea');
    input.maxLength = 1000; input.rows = 3;
    input.value = m.body || '';
    input.placeholder = 'Write the correct version…';
    const note = document.createElement('input');
    note.type = 'text'; note.maxLength = 300;
    note.placeholder = 'Why? (optional, in simple words)';
    const err = el('p', 'error');
    const save = el('button', 'btn primary block', 'Send correction'); save.type = 'button';
    save.addEventListener('click', async () => {
      try {
        const data = await api(`/api/messages/${m.id}/correct`, {
          method: 'POST',
          body: { correctedText: input.value.trim(), note: note.value.trim() },
        });
        if (data.message) applyMessageUpdate(data.message);
        close();
        showToast('Correction sent.');
      } catch (e) { err.textContent = e.message; }
    });
    body.append(input, note, err, save);
    setTimeout(() => input.focus(), 50);
  });
}

// Translate: phone/browser ke andar wala free translator mile to wahi
// use karo (text bahar nahi jata). Na mile to saaf batao, nakli nahi.
function openTranslateSheet(text) {
  openGenericSheet('Translate', (body) => {
    body.appendChild(el('p', 'muted small', 'Original:'));
    body.appendChild(el('p', 'correction-original', text || ''));
    const label = el('label', '', 'Translate to');
    const select = document.createElement('select');
    select.className = 'select-input';
    fillSelect(select, LANGUAGES, 'Choose language');
    if (state.me && state.me.nativeLanguage) select.value = state.me.nativeLanguage;
    const out = el('p', 'translate-out');
    const err = el('p', 'muted small');
    const btn = el('button', 'btn primary block', 'Translate'); btn.type = 'button';
    btn.addEventListener('click', async () => {
      const targetName = select.value;
      if (!targetName) { err.textContent = 'Choose a language first.'; return; }
      const target = LANG_CODES[targetName] || 'en';
      out.textContent = '';
      err.textContent = '';
      if (typeof Translator !== 'undefined' && Translator.create) {
        try {
          err.textContent = 'Translating on your phone…';
          const detector = typeof LanguageDetector !== 'undefined'
            ? await LanguageDetector.create() : null;
          let source = 'en';
          if (detector) {
            const found = await detector.detect(text);
            if (found && found[0] && found[0].detectedLanguage) source = found[0].detectedLanguage;
          }
          if (source === target) { out.textContent = text; err.textContent = 'It is already in that language.'; return; }
          const translator = await Translator.create({ sourceLanguage: source, targetLanguage: target });
          out.textContent = await translator.translate(text);
          err.textContent = 'Translated on your phone. Your text was not sent anywhere.';
          return;
        } catch { /* neeche saaf message */ }
      }
      err.textContent = 'Free translation is not available on this phone/browser yet. '
        + 'A translation service costs money, so it is not added. '
        + 'You can copy the text and ask your language partner what it means.';
    });
    const copyBtn = el('button', 'btn ghost block', 'Copy text'); copyBtn.type = 'button';
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(text || ''); showToast('Copied.'); }
      catch { prompt('Copy this:', text || ''); }
    });
    body.append(label, select, btn, out, err, copyBtn);
  });
}

// Stranger warning in 1-1 chat
function renderStrangerBanner(chat) {
  const banner = $('stranger-banner');
  if (!banner) return;
  const show = chat && chat.type === 'dm' && chat.other
    && !chat.other.isFollowing
    && !(state.me && chat.other.id === state.me.id);
  banner.hidden = !show;
  if (show) {
    $('stranger-banner-text').textContent =
      `You do not follow @${chat.other.username} yet. Stay safe: never send money, login codes or private photos.`;
  }
}
if ($('btn-stranger-close')) $('btn-stranger-close').addEventListener('click', () => { $('stranger-banner').hidden = true; });
if ($('btn-stranger-block')) $('btn-stranger-block').addEventListener('click', () => $('chat-block').click());
if ($('btn-stranger-report')) $('btn-stranger-report').addEventListener('click', () => $('chat-report').click());

// Language profile save
if ($('btn-save-language')) $('btn-save-language').addEventListener('click', async () => {
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: {
        nativeLanguage: $('you-native').value,
        learningLanguage: $('you-learning').value,
        country: $('you-country').value,
        ageGroup: $('you-age-group').value,
        discoverVisible: $('set-discover-visible').checked,
        strangerMessages: $('set-stranger-messages').value,
      },
    });
    state.me = data.user;
    renderYou();
    $('language-msg').textContent = 'Language profile saved.';
  } catch (e) { $('language-msg').textContent = e.message; }
});


// ---------------------------------------------------------------- A-to-Z round UI
function readAloud(text) {
  if (!('speechSynthesis' in window)) { alert('Read aloud is not available on this phone/browser.'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(String(text || ''));
  const code = state.me && LANG_CODES[state.me.learningLanguage];
  if (code) u.lang = code;
  speechSynthesis.speak(u);
}
function transliterate(text) {
  const map = {'अ':'a','आ':'aa','इ':'i','ई':'ee','उ':'u','ऊ':'oo','ए':'e','ऐ':'ai','ओ':'o','औ':'au','क':'k','ख':'kh','ग':'g','घ':'gh','ङ':'ng','च':'ch','छ':'chh','ज':'j','झ':'jh','ञ':'ny','ट':'t','ठ':'th','ड':'d','ढ':'dh','ण':'n','त':'t','थ':'th','द':'d','ध':'dh','न':'n','प':'p','फ':'ph','ब':'b','भ':'bh','म':'m','य':'y','र':'r','ल':'l','व':'v','श':'sh','ष':'sh','स':'s','ह':'h','ा':'aa','ि':'i','ी':'ee','ु':'u','ू':'oo','े':'e','ै':'ai','ो':'o','ौ':'au','ं':'n','ः':'h','्':'','़':'','ँ':'n'};
  return String(text || '').split('').map((c) => map[c] !== undefined ? map[c] : c).join('');
}
function openTransliterationSheet(text) {
  openGenericSheet('Roman letters', (body) => {
    body.appendChild(el('p', 'muted small', 'Original:'));
    body.appendChild(el('p', 'correction-original', text || ''));
    body.appendChild(el('p', 'muted small', 'In Roman letters (Hindi script):'));
    body.appendChild(el('p', 'translate-out', transliterate(text)));
  });
}
function saveWordSheet(text) {
  const first = String(text || '').trim().split(/\s+/)[0] || '';
  openGenericSheet('Save word', (body, close) => {
    const word = document.createElement('input'); word.value = first; word.maxLength = 80; word.placeholder = 'Word';
    const meaning = document.createElement('input'); meaning.maxLength = 300; meaning.placeholder = 'Meaning';
    const err = el('p', 'error');
    const btn = el('button', 'btn primary block', 'Save word'); btn.type = 'button';
    btn.addEventListener('click', async () => {
      try {
        await api('/api/me/vocabulary', { method: 'POST', body: { word: word.value.trim(), meaning: meaning.value.trim(), example: text, language: (state.me && state.me.learningLanguage) || '' } });
        close(); showToast('Word saved.'); loadLearningTools();
      } catch (e) { err.textContent = e.message; }
    });
    body.append(word, meaning, err, btn);
  });
}
function pollNode(m) {
  const box = el('div', 'chat-poll');
  const poll = m.poll || {};
  (poll.options || []).forEach((opt, i) => {
    const votes = (poll.votes || [])[i] || 0;
    const total = poll.totalVotes || 0;
    const pct = total ? Math.round((votes / total) * 100) : 0;
    const btn = el('button', 'poll-option' + (poll.myVote === i ? ' voted' : ''));
    btn.type = 'button';
    const fill = el('span', 'poll-fill'); fill.style.width = `${pct}%`;
    btn.append(fill, el('span', 'poll-label', opt), el('span', 'poll-pct', `${pct}%`));
    btn.addEventListener('click', async () => {
      try {
        const data = await api(`/api/messages/${m.id}/poll-vote`, { method: 'POST', body: { optionIndex: i } });
        if (data.message) applyMessageUpdate(data.message);
      } catch (e) { alert(e.message); }
    });
    box.appendChild(btn);
  });
  box.appendChild(el('p', 'muted small', `${poll.totalVotes || 0} votes`));
  return box;
}
function locationNode(m) {
  const a = document.createElement('a');
  a.className = 'location-card';
  a.href = `https://www.google.com/maps?q=${m.location.lat},${m.location.lng}`;
  a.target = '_blank'; a.rel = 'noopener';
  a.append(iconNode('map-pin'), el('span', '', 'Open location in Maps'));
  return a;
}
function openAttachMenu() {
  if (!state.currentChat) return;
  openGenericSheet('Attach', (body, close) => {
    body.appendChild(sheetActionBtn('Photo', 'image', () => { close(); $('chat-photo-file').click(); }));
    body.appendChild(sheetActionBtn('File', 'file', () => { close(); $('chat-attach-file').click(); }));
    body.appendChild(sheetActionBtn('Sticker', 'heart', () => openStickerSheet(close)));
    body.appendChild(sheetActionBtn('Poll', 'poll', () => openPollSheet(close)));
    body.appendChild(sheetActionBtn('Location', 'map-pin', () => { close(); sendLocation(); }));
    body.appendChild(sheetActionBtn('Gift', 'gift', () => { close(); openChatGiftSheet(); }));
    body.appendChild(sheetActionBtn('Schedule message', 'clock', () => openScheduleSheet(close)));
    body.appendChild(sheetActionBtn('Translate', 'translate', () => { close(); translateComposerText(); }));
    body.appendChild(sheetActionBtn('Correction help', 'pen-check', () => { close(); correctLastMessage(); }));
  });
}
const EMOJI_GROUPS = [
  ['Smileys', '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 🙃 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😝 😜 🤪 🤨 🧐 🤓 😎 🥸 🤩 🥳 😏 😒 😞 😔 😟 😕 🙁 ☹️ 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤬 🤯 😳 🥵 🥶 😱 😨 😰 😥 😓 🤗 🤔 🤭 🤫 🤥 😶 😐 😑 😬 🙄 😯 😦 😧 😮 😲 🥱 😴 🤤 😪 😵 🤐 🥴 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👿 👹 👺 🤡 💩 👻 💀 ☠️ 👽 👾 🤖 🎃'],
  ['Love & hands', '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ☮️ ✝️ ☪️ 🕉️ ☸️ ✡️ 🔯 🕎 ☯️ ☦️ 🛐 ⛎ ♈ ♉ ♊ ♋ ♌ ♍ ♎ ♏ ♐ ♑ ♒ ♓ 🆔 ⚛️ 🉑 ☢️ ☣️ 📴 📳 🈶 🈚 🈸 🈺 🈷️ ✴️ 🆚 💮 🉐 ㊙️ ㊗️ 🈴 🈵 🈹 🈲 🅰️ 🅱️ 🆎 🆑 🅾️ 🆘 ❌ ⭕ 🛑 ⛔ 📛 🚫 💯 💢 ♨️ 🚷 🚯 🚳 🚱 🔞 📵 🚭 ❗ ❕ ❓ ❔ ‼️ ⁉️ 🔅 🔆 〽️ ⚠️ 🚸 🔱 ⚜️ 🔰 ♻️ ✅ 🈯 💹 ❇️ ✳️ ❎ 🌐 💠 Ⓜ️ 🌀 💤 🏧 🚾 ♿ 🅿️ 🈳 🈂️ 🛂 🛃 🛄 🛅 🚹 🚺 🚼 ⚧️ 🚻 🚮 🎦 📶 🈁 🔣 ℹ️ 🔤 🔡 🔠 🆖 🆗 🆙 🆒 🆕 🆓 0️⃣ 1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣ 8️⃣ 9️⃣ 🔟 🔢 #️⃣ *️⃣ ⏏️ ▶️ ⏸️ ⏯️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ ⏫ ⏬ ◀️ 🔼 🔽 ➡️ ⬅️ ⬆️ ⬇️ ↗️ ↘️ ↙️ ↖️ ↕️ ↔️ ↪️ ↩️ ⤴️ ⤵️ 🔀 🔁 🔂 🔄 🔃 🎵 🎶 ➕ ➖ ➗ ✖️ ♾️ 💲 💱 ™️ ©️ ®️ 👁️‍🗨️ 🔚 🔙 🔛 🔝 🔜 〰️ ➰ ➿ ✔️ ☑️ 🔘 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 🔺 🔻 🔸 🔹 🔶 🔷 🔳 🔲 ▪️ ▫️ ◾ ◽ ◼️ ◻️ 🟥 🟧 🟨 🟩 🟦 🟪 ⬛ ⬜ 🟫 🔈 🔇 🔉 🔊 🔔 🔕 📣 📢 💬 💭 🗯️ ♠️ ♣️ ♥️ ♦️ 🃏 🀄 🕐 🕑 🕒 🕓 🕔 🕕 🕖 🕗 🕘 🕙 🕚 🕛 🕜 🕝 🕞 🕟 🕠 🕡 🕢 🕣 🕤 🕥 🕦 🕧'],
  ['People', '👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 🖕 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💅 🤳 💪 🦾 🦿 🦵 🦶 👂 🦻 👃 🧠 🫀 🫁 🦷 🦴 👀 👁️ 👅 👄 💋 🩸 👶 🧒 👦 👧 🧑 👱 👨 🧔 👩 🧓 👴 👵 🙍 🙎 🙅 🙆 💁 🙋 🧏 🙇 🤦 🤷 👮 🕵️ 💂 🥷 👷 🤴 👸 👳 👲 🧕 🤵 👰 🤰 🤱 👼 🎅 🤶 🦸 🦹 🧙 🧚 🧛 🧜 🧝 🧞 🧟 🧌 💆 💇 🚶 🧍 🧎 🏃 💃 🕺 🕴️ 👯 🧖 🧗 🤺 🏇 ⛷️ 🏂 🏌️ 🏄 🚣 🏊 ⛹️ 🏋️ 🚴 🚵 🤸 🤼 🤽 🤾 🤹 🧘 🛀 🛌 👭 👫 👬 💏 💑 👪 🗣️ 👤 👥 🫂 👣'],
  ['Animals & nature', '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐻‍❄️ 🐨 🐯 🦁 🐮 🐷 🐽 🐸 🐵 🙈 🙉 🙊 🐒 🐔 🐧 🐦 🐤 🐣 🐥 🦆 🦅 🦉 🦇 🐺 🐗 🐴 🦄 🐝 🪱 🐛 🦋 🐌 🐞 🐜 🪰 🪲 🪳 🦟 🦗 🕷️ 🕸️ 🦂 🐢 🐍 🦎 🦖 🦕 🐙 🦑 🦐 🦞 🦀 🐡 🐠 🐟 🐬 🐳 🐋 🦈 🐊 🐅 🐆 🦓 🦍 🦧 🐘 🦛 🦏 🐪 🐫 🦒 🦘 🦬 🐃 🐂 🐄 🐎 🐖 🐏 🐑 🦙 🐐 🦌 🐕 🐩 🦮 🐕‍🦺 🐈 🐈‍⬛ 🪶 🐓 🦃 🦤 🦚 🦜 🦢 🦩 🕊️ 🐇 🦝 🦨 🦡 🦫 🦦 🦥 🐁 🐀 🐿️ 🦔 🌵 🎄 🌲 🌳 🌴 🪵 🌱 🌿 ☘️ 🍀 🎍 🪴 🎋 🍃 🍂 🍁 🍄 🐚 🪨 🌾 💐 🌷 🌹 🥀 🌺 🌸 🌼 🌻 🌞 🌝 🌛 🌜 🌚 🌕 🌖 🌗 🌘 🌑 🌒 🌓 🌔 🌙 🌎 🌍 🌏 🪐 💫 ⭐ 🌟 ✨ ⚡ ☄️ 💥 🔥 🌪️ 🌈 ☀️ 🌤️ ⛅ 🌥️ ☁️ 🌦️ 🌧️ ⛈️ 🌩️ 🌨️ ❄️ ☃️ ⛄ 🌬️ 💨 💧 💦 ☔ ☂️ 🌊 🌫️'],
  ['Food', '🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍈 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🍆 🥑 🥦 🥬 🥒 🌶️ 🫑 🌽 🥕 🫒 🧄 🧅 🥔 🍠 🥐 🥯 🍞 🥖 🥨 🧀 🥚 🍳 🧈 🥞 🧇 🥓 🥩 🍗 🍖 🦴 🌭 🍔 🍟 🍕 🫓 🥪 🥙 🧆 🌮 🌯 🫔 🥗 🥘 🫕 🥫 🍝 🍜 🍲 🍛 🍣 🍱 🥟 🦪 🍤 🍙 🍚 🍘 🍥 🥠 🥮 🍢 🍡 🍧 🍨 🍦 🥧 🧁 🍰 🎂 🍮 🍭 🍬 🍫 🍿 🍩 🍪 🌰 🥜 🍯 🥛 🍼 🫖 ☕ 🍵 🧃 🥤 🧋 🍶 🍺 🍻 🥂 🍷 🥃 🍸 🍹 🧉 🍾 🧊 🥄 🍴 🍽️ 🥣 🥡 🥢 🧂'],
  ['Activities', '⚽ 🏀 🏈 ⚾ 🥎 🎾 🏐 🏉 🥏 🎱 🪀 🏓 🏸 🏒 🏑 🥍 🏏 🪃 🥅 ⛳ 🪁 🏹 🎣 🤿 🥊 🥋 🎽 🛹 🛼 🛷 ⛸️ 🥌 🎿 ⛷️ 🏂 🪂 🏋️ 🤼 🤸 ⛹️ 🤺 🤾 🏌️ 🏇 🧘 🏄 🏊 🤽 🚣 🧗 🚵 🚴 🏆 🥇 🥈 🥉 🏅 🎖️ 🏵️ 🎗️ 🎫 🎟️ 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🪘 🎷 🎺 🪗 🎸 🪕 🎻 🎲 ♟️ 🎯 🎳 🎮 🎰 🧩'],
  ['Travel', '🚗 🚕 🚙 🚌 🚎 🏎️ 🚓 🚑 🚒 🚐 🛻 🚚 🚛 🚜 🦽 🦼 🛴 🚲 🛵 🏍️ 🛺 🚨 🚔 🚍 🚘 🚖 🚡 🚠 🚟 🚃 🚋 🚞 🚝 🚄 🚅 🚈 🚂 🚆 🚇 🚊 🚉 ✈️ 🛫 🛬 🛩️ 💺 🛰️ 🚀 🛸 🚁 🛶 ⛵ 🚤 🛥️ 🛳️ ⛴️ 🚢 ⚓ 🪝 ⛽ 🚧 🚦 🚥 🗺️ 🗿 🗽 🗼 🏰 🏯 🏟️ 🎡 🎢 🎠 ⛲ ⛱️ 🏖️ 🏝️ 🏜️ 🌋 ⛰️ 🏔️ 🗻 🏕️ ⛺ 🛖 🏠 🏡 🏘️ 🏚️ 🏗️ 🏭 🏢 🏬 🏣 🏤 🏥 🏦 🏨 🏪 🏫 🏩 💒 🏛️ ⛪ 🕌 🕍 🛕 🕋 ⛩️ 🛤️ 🛣️ 🗾 🎑 🏞️ 🌅 🌄 🌠 🎇 🎆 🌇 🌆 🏙️ 🌃 🌌 🌉 🌁'],
  ['Objects', '⌚ 📱 📲 💻 ⌨️ 🖥️ 🖨️ 🖱️ 🖲️ 🕹️ 🗜️ 💽 💾 💿 📀 📼 📷 📸 📹 🎥 📽️ 🎞️ 📞 ☎️ 📟 📠 📺 📻 🎙️ 🎚️ 🎛️ 🧭 ⏱️ ⏲️ ⏰ 🕰️ ⌛ ⏳ 📡 🔋 🔌 💡 🔦 🕯️ 🪔 🧯 🛢️ 💸 💵 💴 💶 💷 🪙 💰 💳 💎 ⚖️ 🪜 🧰 🔧 🔨 ⚒️ 🛠️ ⛏️ 🪚 🔩 ⚙️ 🪤 🧱 ⛓️ 🧲 🔫 💣 🧨 🪓 🔪 🗡️ ⚔️ 🛡️ 🚬 ⚰️ 🪦 ⚱️ 🏺 🔮 📿 🧿 💈 ⚗️ 🔭 🔬 🕳️ 🩹 🩺 💊 💉 🩸 🧬 🦠 🧫 🧪 🌡️ 🧹 🪠 🧺 🧻 🚽 🚰 🚿 🛁 🛀 🧼 🪥 🪒 🧽 🪣 🧴 🛎️ 🔑 🗝️ 🚪 🪑 🛋️ 🛏️ 🛌 🧸 🪆 🖼️ 🪞 🪟 🛍️ 🛒 🎁 🎈 🎏 🎀 🪄 🪅 🎊 🎉 🎎 🏮 🎐 🧧 ✉️ 📩 📨 📧 💌 📥 📤 📦 🏷️ 🪧 📪 📫 📬 📭 📮 📯 📜 📃 📄 📑 🧾 📊 📈 📉 🗒️ 🗓️ 📆 📅 🗑️ 📇 🗃️ 🗳️ 🗄️ 📋 📁 📂 🗂️ 🗞️ 📰 📓 📔 📒 📕 📗 📘 📙 📚 📖 🔖 🧷 🔗 📎 🖇️ 📐 📏 🧮 📌 📍 ✂️ 🖊️ 🖋️ ✒️ 🖌️ 🖍️ 📝 ✏️ 🔍 🔎 🔏 🔐 🔒 🔓'],
];
async function openStickerSheet(closePrev) {
  if (closePrev) closePrev();
  openGenericSheet('Emoji, GIF & Stickers', async (body, close) => {
    const tabs = el('div', 'picker-tabs');
    const content = el('div', 'picker-content');
    body.append(tabs, content);
    let stickers = [];
    let gifs = [];
    try {
      const data = await api('/api/stickers');
      stickers = data.stickers || [];
      gifs = data.gifs || [];
    } catch (e) { /* emoji phir bhi chalega */ }
    function setTab(name) {
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
      content.textContent = '';
      if (name === 'emoji') {
        for (const [group, list] of EMOJI_GROUPS) {
          content.appendChild(el('p', 'picker-group-title', group));
          const grid = el('div', 'emoji-grid');
          for (const emoji of list.split(' ')) {
            const b = el('button', 'emoji-btn', emoji); b.type = 'button';
            b.setAttribute('aria-label', `Emoji ${emoji}`);
            b.addEventListener('click', () => {
              const input = $('composer-input');
              if (input) { input.value += emoji; input.focus(); input.dispatchEvent(new Event('input', { bubbles: true })); }
            });
            grid.appendChild(b);
          }
          content.appendChild(grid);
        }
      } else if (name === 'gif') {
        if (!gifs.length) { content.appendChild(el('p', 'muted small', 'GIF could not load. Try again.')); return; }
        const grid = el('div', 'gif-grid');
        for (const g of gifs) {
          const b = el('button', 'gif-btn'); b.type = 'button';
          const img = document.createElement('img');
          img.src = g.url; img.alt = g.label; img.loading = 'lazy';
          b.append(img, el('span', 'small', g.label));
          b.addEventListener('click', async () => {
            if (!state.currentChat || b.disabled) return;
            grid.querySelectorAll('button').forEach((x) => { x.disabled = true; });
            try {
              const data = await api(`/api/chats/${state.currentChat.id}/gif`, { method: 'POST', body: { gifId: g.id } });
              if (data.message) upsertMessage(data.message);
              loadChats();
              close();
            } catch (e) {
              grid.querySelectorAll('button').forEach((x) => { x.disabled = false; });
              alert(e.message);
            }
          });
          grid.appendChild(b);
        }
        content.appendChild(grid);
      } else {
        if (!stickers.length) { content.appendChild(el('p', 'muted small', 'Stickers could not load. Try again.')); return; }
        const grid = el('div', 'sticker-grid');
        for (const s of stickers) {
          const b = el('button', 'sticker-btn'); b.type = 'button';
          b.append(el('span', 'sticker-emoji', s.emoji), el('span', 'small', s.label));
          b.addEventListener('click', async () => {
            if (!state.currentChat || b.disabled) return;
            grid.querySelectorAll('button').forEach((x) => { x.disabled = true; });
            try {
              const data = await api(`/api/chats/${state.currentChat.id}/sticker`, { method: 'POST', body: { stickerId: s.id } });
              if (data.message) upsertMessage(data.message);
              loadChats();
              close();
            } catch (e) {
              grid.querySelectorAll('button').forEach((x) => { x.disabled = false; });
              alert(e.message);
            }
          });
          grid.appendChild(b);
        }
        content.appendChild(grid);
      }
    }
    for (const [name, label] of [['emoji', 'Emoji'], ['gif', 'GIF'], ['sticker', 'Stickers']]) {
      const b = el('button', 'picker-tab', label); b.type = 'button'; b.dataset.tab = name;
      b.addEventListener('click', () => setTab(name));
      tabs.appendChild(b);
    }
    setTab('emoji');
  });
}
function openPollSheet(closePrev) {
  if (closePrev) closePrev();
  openGenericSheet('Create poll', (body, close) => {
    const q = document.createElement('input'); q.placeholder = 'Poll question'; q.maxLength = 200;
    const opts = [0,1,2,3].map((i) => { const inp = document.createElement('input'); inp.placeholder = `Option ${i + 1}${i > 1 ? ' (optional)' : ''}`; inp.maxLength = 80; return inp; });
    const err = el('p', 'error');
    const btn = el('button', 'btn primary block', 'Send poll'); btn.type = 'button';
    btn.addEventListener('click', async () => {
      if (!state.currentChat || btn.disabled) return;
      btn.disabled = true;
      btn.textContent = 'Sending…';
      err.textContent = '';
      try {
        const data = await api(`/api/chats/${state.currentChat.id}/poll`, { method: 'POST', body: { question: q.value.trim(), options: opts.map((o) => o.value.trim()).filter(Boolean) } });
        if (data.message) upsertMessage(data.message);
        loadChats();
        close();
      } catch (e) {
        err.textContent = e.message;
        btn.disabled = false;
        btn.textContent = 'Send poll';
      }
    });
    body.append(q, ...opts, err, btn);
  });
}
function sendLocation() {
  if (!navigator.geolocation) { alert('Location is not available on this phone/browser.'); return; }
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try {
      const data = await api(`/api/chats/${state.currentChat.id}/location`, { method: 'POST', body: { lat: pos.coords.latitude, lng: pos.coords.longitude } });
      if (data.message) upsertMessage(data.message);
      loadChats();
    } catch (e) { alert(e.message); }
  }, () => alert('Location permission was not given. Allow location to share it.'));
}
function openScheduleSheet(closePrev) {
  if (closePrev) closePrev();
  openGenericSheet('Schedule message', (body, close) => {
    const text = document.createElement('textarea'); text.placeholder = 'Write the message'; text.maxLength = 4000; text.rows = 3;
    text.value = $('composer-input') ? $('composer-input').value : '';
    const when = document.createElement('input'); when.type = 'datetime-local';
    const err = el('p', 'error');
    const btn = el('button', 'btn primary block', 'Schedule'); btn.type = 'button';
    btn.addEventListener('click', async () => {
      try {
        const data = await api(`/api/chats/${state.currentChat.id}/schedule`, { method: 'POST', body: { body: text.value.trim(), sendAt: new Date(when.value).getTime() } });
        close(); showToast(data.message || 'Message scheduled.');
      } catch (e) { err.textContent = e.message; }
    });
    body.append(text, when, err, btn);
  });
}
// Learning tools
async function loadLearningTools() {
  if (!state.me || !$('learning-dashboard')) return;
  try {
    const d = await api('/api/me/learning');
    const box = $('learning-dashboard'); box.textContent = '';
    const streakLine = el('p', 'icon-heading');
    streakLine.append(iconNode('flame'), el('span', '', `${d.streak} day streak · Today ${d.todayMinutes}/${d.dailyGoalMinutes} minutes · ${d.vocabCount} words saved`));
    box.appendChild(streakLine);
    if (d.badges.length) box.appendChild(el('p', 'muted small', `Badges: ${d.badges.map((b) => b.label).join(' · ')}`));
    else box.appendChild(el('p', 'muted small', 'Save words and practise daily to earn badges.'));
    const points = (d.lastDays || []).reduce((n, x) => n + (x.actions || 0) * 10 + (x.minutes || 0), 0);
    const lp = $('learning-points-card');
    if (lp) {
      lp.textContent = '';
      lp.appendChild(el('h3', 'section-title', 'Learning Points'));
      const row = el('div', 'learning-points-row');
      for (const [icon, value, label] of [['flame', d.streak, 'Day streak'], ['star', points, 'Points'],
        ['book', d.vocabCount, 'Words saved'], ['pen-check', d.correctionsReceived, 'Corrections']]) {
        const cell = el('div', 'learning-point-cell');
        cell.append(iconNode(icon), el('strong', '', String(value)), el('span', 'muted small', label));
        row.appendChild(cell);
      }
      lp.appendChild(row);
    }
    const stats = $('you-stats-cards');
    if (stats) {
      stats.textContent = '';
      const streakCard = el('button', 'you-stat-card'); streakCard.type = 'button';
      streakCard.append(iconNode('flame'), el('strong', '', String(d.streak)), el('span', 'muted small', 'Day Streak'));
      streakCard.addEventListener('click', () => { const c = $('learning-points-card'); if (c) c.scrollIntoView({ behavior: 'smooth' }); });
      const intCard = el('button', 'you-stat-card'); intCard.type = 'button';
      const interests = String((state.me && state.me.interests) || '').split(',').map((x) => x.trim()).filter(Boolean);
      intCard.append(iconNode('heart'), el('strong', '', String(interests.length)), el('span', 'muted small', 'Interested'));
      intCard.addEventListener('click', () => openSection('you-more-section'));
      stats.append(streakCard, intCard);
    }
  } catch { /* chup */ }
  try {
    const data = await api('/api/me/vocabulary');
    const list = $('vocab-list'); if (!list) return;
    list.textContent = '';
    for (const w of data.words.slice(0, 30)) {
      const row = el('div', 'vocab-row');
      row.append(el('strong', '', w.word), el('span', 'muted small', w.meaning ? ` — ${w.meaning}` : ''));
      const speak = el('button', 'icon-btn'); speak.type = 'button'; speak.appendChild(iconNode('speaker'));
      speak.setAttribute('aria-label', 'Hear pronunciation');
      speak.addEventListener('click', () => readAloud(w.word));
      const del = el('button', 'icon-btn'); del.type = 'button'; del.appendChild(iconNode('trash'));
      del.setAttribute('aria-label', 'Delete word');
      del.addEventListener('click', async () => { try { await api(`/api/me/vocabulary/${w.id}`, { method: 'DELETE' }); loadLearningTools(); } catch (e) { alert(e.message); } });
      row.append(speak, del);
      list.appendChild(row);
    }
    if (!data.words.length) list.appendChild(el('p', 'muted small', 'No saved words yet.'));
  } catch { /* chup */ }
}
if ($('btn-dict')) $('btn-dict').addEventListener('click', async () => {
  const word = $('dict-word').value.trim();
  const box = $('dict-result'); box.hidden = false; box.textContent = 'Searching…';
  try {
    const d = await api(`/api/dictionary?word=${encodeURIComponent(word)}`);
    box.textContent = '';
    box.appendChild(el('p', '', `${d.word}${d.phonetic ? ` · ${d.phonetic}` : ''}`));
    for (const m of d.meanings) for (const def of m.definitions) {
      box.appendChild(el('p', 'small', `${m.partOfSpeech}: ${def.definition}${def.example ? ` — “${def.example}”` : ''}`));
    }
    const row = el('div', 'moment-compose-row');
    const speak = el('button', 'btn ghost small-btn', 'Hear it'); speak.type = 'button';
    speak.addEventListener('click', () => { if (d.audio) new Audio(d.audio).play().catch(() => readAloud(d.word)); else readAloud(d.word); });
    const save = el('button', 'btn ghost small-btn', 'Save word'); save.type = 'button';
    save.addEventListener('click', async () => {
      const first = d.meanings[0] && d.meanings[0].definitions[0];
      try { await api('/api/me/vocabulary', { method: 'POST', body: { word: d.word, meaning: first ? first.definition : '', language: 'English' } }); showToast('Word saved.'); loadLearningTools(); }
      catch (e) { alert(e.message); }
    });
    row.append(speak, save); box.appendChild(row);
  } catch (e) { box.textContent = e.message; }
});
if ($('btn-vocab-add')) $('btn-vocab-add').addEventListener('click', async () => {
  try {
    await api('/api/me/vocabulary', { method: 'POST', body: { word: $('vocab-word').value.trim(), meaning: $('vocab-meaning').value.trim(), language: (state.me && state.me.learningLanguage) || '' } });
    $('vocab-word').value = ''; $('vocab-meaning').value = '';
    showToast('Word saved.'); loadLearningTools();
  } catch (e) { alert(e.message); }
});
if ($('btn-my-corrections')) $('btn-my-corrections').addEventListener('click', async () => {
  openGenericSheet('My saved corrections', async (body) => {
    body.appendChild(el('p', 'muted small', 'Loading…'));
    try {
      const data = await api('/api/me/corrections');
      body.textContent = '';
      if (!data.corrections.length) body.appendChild(el('p', 'muted', 'No corrections yet. Post a moment and others will help you.'));
      for (const c of data.corrections) {
        const item = el('div', 'correction-item');
        item.append(el('p', 'muted small', `You wrote: ${c.original}`),
          el('p', 'msg-correction-text', c.correctedText),
          el('p', 'muted small', `by @${c.by.username}${c.note ? ` · ${c.note}` : ''}`));
        body.appendChild(item);
      }
    } catch (e) { body.textContent = e.message; }
  });
});
// Voice rooms / live (WebRTC mesh)
let roomState = null;
async function loadRooms() {
  if (!state.me || !$('rooms-list')) return;
  try {
    const data = await api('/api/rooms');
    const list = $('rooms-list'); list.textContent = '';
    $('rooms-empty').hidden = data.rooms.length > 0;
    for (const room of data.rooms) {
      const card = el('div', 'discover-card room-card' + (room.kind === 'live' ? ' room-live' : ''));
      const chips = el('div', 'partner-tags');
      if (room.language) chips.appendChild(el('span', 'partner-tag', (LANG_CODES[room.language] || room.language).toUpperCase()));
      chips.appendChild(el('span', 'partner-tag', room.category || 'Language practice'));
      chips.appendChild(el('span', 'partner-tag', room.kind === 'live' ? 'Live talk' : 'Voice room'));
      card.appendChild(chips);
      card.appendChild(el('strong', 'room-card-title', room.title));
      const host = room.members.find((m) => m.role === 'host') || room.members[0];
      const foot = el('div', 'room-card-foot');
      if (host) {
        const hostBtn = el('button', 'room-host'); hostBtn.type = 'button';
        hostBtn.appendChild(avatarNode(host.name, host.username, host.online, host.avatar, host));
        hostBtn.appendChild(el('span', '', host.name || `@${host.username}`));
        hostBtn.addEventListener('click', () => openProfile(host.username));
        foot.appendChild(hostBtn);
      }
      const listeners = el('span', 'room-card-people');
      for (const m of room.members.slice(0, 4)) listeners.appendChild(avatarNode(m.name, m.username, m.online, m.avatar, m));
      listeners.appendChild(el('span', 'muted small', `${room.memberCount} in room`));
      foot.appendChild(listeners);
      const join = el('button', 'btn primary small-btn', room.myRole ? 'Open room' : 'Join'); join.type = 'button';
      join.addEventListener('click', () => joinRoom(room.id));
      foot.appendChild(join);
      card.appendChild(foot);
      list.appendChild(card);
    }
  } catch (e) { $('rooms-empty').hidden = false; $('rooms-empty').textContent = e.message; }
}
if ($('btn-open-create-room')) $('btn-open-create-room').addEventListener('click', () => {
  const sec = $('create-room-section'); if (sec) { sec.open = true; sec.scrollIntoView({ behavior: 'smooth' }); }
  if ($('room-title')) $('room-title').focus();
});
if ($('btn-create-room')) $('btn-create-room').addEventListener('click', async () => {
  try {
    const data = await api('/api/rooms', { method: 'POST', body: { title: $('room-title').value.trim(), kind: $('room-kind').value,
      language: ($('room-language') && $('room-language').value) || (state.me && state.me.learningLanguage) || '',
      category: $('room-category') ? $('room-category').value : 'Language practice',
      isPrivate: !!($('room-private') && $('room-private').checked) } });
    $('room-title').value = '';
    await joinRoom(data.room.id, true);
  } catch (e) { $('room-msg').textContent = e.message; }
});
async function joinRoom(roomId, isHost = false) {
  try {
    const data = await api(`/api/rooms/${roomId}/join`, { method: 'POST' });
    openRoomSheet(data.room);
  } catch (e) { alert(e.message); }
}
function openRoomSheet(room) {
  roomState = { room, peers: new Map(), stream: null, muted: room.myRole === 'listener' };
  openGenericSheet(room.title, (body, close) => {
    roomState.close = close; roomState.body = body;
    renderRoomSheet();
    startRoomMedia();
  });
}
function showRoomSheet() {
  if (!roomState) return;
  const back = genericSheet();
  $('generic-sheet-title').textContent = roomState.room.title;
  roomState.body = $('generic-sheet-body');
  back.hidden = false;
  renderRoomSheet();
}
async function moderateRoom(userId, action) {
  const room = roomState.room;
  const d = await api(`/api/rooms/${room.id}/moderate`, { method: 'POST', body: { userId, action } });
  roomState.room = d.room;
  showRoomSheet();
}
function openRoomMemberActions(m) {
  const room = roomState.room;
  openGenericSheet(m.name || `@${m.username}`, (body, close) => {
    body.appendChild(el('p', 'muted small',
      `@${m.username} · ${m.role}${m.muted ? ' · muted' : ''}${m.handRaised ? ' · hand raised' : ''}`));
    if (m.id !== state.me.id) {
      body.appendChild(sheetActionBtn('Send gift', 'gift', () => {
        close();
        openGiftSheet({ recipient: m, contextType: 'room', contextId: room.id });
      }));
      body.appendChild(sheetActionBtn('View profile', 'user', () => { close(); openProfile(m.username); }));
    }
    if (room.hostId === state.me.id && m.id !== state.me.id) {
      body.appendChild(el('p', 'muted small', 'Host controls — only you can do this.'));
      const actions = [];
      if (m.handRaised) actions.push(['Allow on stage', 'speaker'], ['Decline stage request', 'decline-hand']);
      if (m.role === 'listener' && !m.handRaised) actions.push(['Bring to stage', 'speaker']);
      if (m.role !== 'listener') actions.push(['Remove from stage', 'listener']);
      if (!m.muted) actions.push(['Mute', 'mute']);
      actions.push(['Remove from room', 'remove']);
      for (const [label, action] of actions) {
        body.appendChild(sheetActionBtn(label, action === 'remove' ? 'block' : 'mic', async () => {
          try { await moderateRoom(m.id, action); } catch (e) { alert(e.message); }
        }, action === 'remove'));
      }
    }
    body.appendChild(sheetActionBtn('Back to room', 'back', () => showRoomSheet()));
  });
}
function renderRoomSheet() {
  if (!roomState || !roomState.body) return;
  const { room, body } = roomState;
  const sheet = body.closest('.generic-sheet');
  if (sheet) sheet.classList.add('room-sheet');
  const back = $('generic-sheet-backdrop');
  if (back) back.classList.add('room-sheet-backdrop');
  const draft = roomState.commentDraft || '';
  body.textContent = '';
  // Upar: room naam + Follow (host ko)
  const head = el('div', 'room-head');
  const headText = el('div', 'room-head-text');
  headText.appendChild(el('strong', 'room-head-title', room.title));
  headText.appendChild(el('span', 'muted small',
    `${room.kind === 'live' ? 'Live talk' : 'Voice room'} · ${room.memberCount} people`));
  head.appendChild(headText);
  if (room.host && room.host.id !== state.me.id) {
    const followBtn = el('button', 'btn primary small-btn room-follow-btn',
      room.host.isFollowing ? 'Following' : 'Follow');
    followBtn.type = 'button';
    followBtn.addEventListener('click', async () => {
      followBtn.disabled = true;
      try {
        if (room.host.isFollowing) {
          await api(`/api/users/${room.host.username}/follow`, { method: 'DELETE' });
          room.host.isFollowing = false;
        } else {
          await api(`/api/users/${room.host.username}/follow`, { method: 'POST' });
          room.host.isFollowing = true;
          popEffect(followBtn);
        }
        followBtn.textContent = room.host.isFollowing ? 'Following' : 'Follow';
      } catch (e) { alert(e.message); }
      followBtn.disabled = false;
    });
    head.appendChild(followBtn);
  }
  body.appendChild(head);
  const stage = el('div', `room-stage${room.kind === 'live' ? ' room-stage-live' : ''}`); stage.id = 'room-stage';
  const localVideo = document.createElement('video');
  localVideo.id = 'room-local-video'; localVideo.autoplay = true; localVideo.muted = true; localVideo.playsInline = true;
  localVideo.hidden = room.kind !== 'live';
  stage.appendChild(localVideo);
  body.appendChild(stage);
  // Speaker seat: gol ghare me photo, khaali seat par sirf seat nishan
  const speakers = room.members.filter((m) => ['host', 'cohost', 'speaker', 'moderator'].includes(m.role));
  const listeners = room.members.filter((m) => !speakers.includes(m));
  const seats = el('div', 'room-seats');
  for (let i = 0; i < 8; i += 1) {
    const m = speakers[i];
    if (!m) {
      const empty = el('div', 'room-seat room-seat-empty');
      empty.appendChild(iconNode('seat', 'room-seat-empty-icon'));
      seats.appendChild(empty);
      continue;
    }
    const seat = el('button', 'room-seat speaking-seat');
    seat.type = 'button';
    seat.setAttribute('aria-label', `${m.name || m.username}, ${m.role}`);
    const avWrap = el('span', 'room-seat-avatar');
    avWrap.appendChild(avatarNode(m.name, m.username, m.online, m.avatar, m));
    if (m.muted) {
      const mic = iconNode('mic-off', 'room-seat-mic');
      avWrap.appendChild(mic);
    }
    seat.appendChild(avWrap);
    seat.appendChild(el('span', 'room-seat-name', m.id === state.me.id ? 'You' : (m.name || `@${m.username}`)));
    if (m.handRaised) seat.appendChild(iconNode('hand', 'room-seat-hand'));
    seat.addEventListener('click', () => openRoomMemberActions(m));
    seats.appendChild(seat);
  }
  body.appendChild(seats);
  // Neeche sunne wale (asal log hi)
  body.appendChild(el('h4', 'room-listeners-title', `Listeners (${listeners.length})`));
  if (!listeners.length) {
    body.appendChild(el('p', 'muted small', 'No listeners yet.'));
  } else {
    const grid = el('div', 'room-listeners');
    for (const m of listeners) {
      const item = el('button', 'room-listener');
      item.type = 'button';
      item.appendChild(avatarNode(m.name, m.username, m.online, m.avatar, m));
      item.appendChild(el('span', 'room-listener-name', m.id === state.me.id ? 'You' : (m.name || `@${m.username}`)));
      if (m.handRaised) item.appendChild(iconNode('hand', 'room-seat-hand'));
      item.addEventListener('click', () => openRoomMemberActions(m));
      grid.appendChild(item);
    }
    body.appendChild(grid);
  }
  // Host ke liye stage maangne walo ki list: haan / na yahin se
  const raised = listeners.filter((m) => m.handRaised);
  if (room.hostId === state.me.id && raised.length) {
    body.appendChild(el('h4', 'room-listeners-title', 'Stage requests: ' + raised.length));
    for (const m of raised) {
      const row = el('div', 'room-request-row');
      row.appendChild(avatarNode(m.name, m.username, m.online, m.avatar, m));
      row.appendChild(el('span', 'room-request-name', `${m.name || `@${m.username}`} wants to speak`));
      const allow = el('button', 'btn primary small-btn', 'Allow'); allow.type = 'button';
      allow.addEventListener('click', async () => { try { await moderateRoom(m.id, 'speaker'); } catch (e) { alert(e.message); } });
      const decline = el('button', 'btn ghost small-btn', 'Decline'); decline.type = 'button';
      decline.addEventListener('click', async () => { try { await moderateRoom(m.id, 'decline-hand'); } catch (e) { alert(e.message); } });
      row.append(allow, decline);
      body.appendChild(row);
    }
  }
  // Controls: sirf kaam ke icon
  const controls = el('div', 'room-controls');
  const mkCtl = (icon, label, fn, danger) => {
    const b = el('button', `room-ctl${danger ? ' danger' : ''}`);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.appendChild(iconNode(icon));
    b.appendChild(el('span', '', label));
    b.addEventListener('click', fn);
    return b;
  };
  controls.appendChild(mkCtl(roomState.muted ? 'mic-off' : 'mic', roomState.muted ? 'Unmute' : 'Mute', () => {
    roomState.muted = !roomState.muted;
    if (roomState.stream) roomState.stream.getAudioTracks().forEach((t) => { t.enabled = !roomState.muted; });
    renderRoomSheet();
  }));
  const meMember = room.members.find((m) => m.id === state.me.id);
  if (room.myRole === 'listener') {
    const raised = !!(meMember && meMember.handRaised);
    controls.appendChild(mkCtl('hand', raised ? 'Lower hand' : 'Raise hand', async () => {
      try {
        const d = await api(`/api/rooms/${room.id}/hand`, { method: 'POST', body: { raised: !raised } });
        roomState.room = d.room; renderRoomSheet();
        if (!raised) showToast('Hand raised. The host can allow you on stage.');
      } catch (e) { alert(e.message); }
    }));
  }
  controls.appendChild(mkCtl('gift', 'Gift', () => openGiftSheet({
    recipients: room.members.filter((m) => m.id !== state.me.id),
    contextType: 'room', contextId: room.id,
  })));
  controls.appendChild(mkCtl('user-plus', 'Invite', async () => {
    const username = prompt('Invite @username:'); if (!username) return;
    try { const d = await api(`/api/rooms/${room.id}/invite`, { method: 'POST', body: { username: username.replace(/^@/, '') } }); showToast(d.message); }
    catch (e) { alert(e.message); }
  }));
  controls.appendChild(mkCtl('flag', 'Report', async () => {
    const reason = prompt('Write the reason for the report:'); if (!reason) return;
    try { const d = await api(`/api/rooms/${room.id}/report`, { method: 'POST', body: { reason } }); showToast(d.message); }
    catch (e) { alert(e.message); }
  }));
  controls.appendChild(mkCtl('logout', room.myRole === 'host' ? 'End room' : 'Leave', leaveRoom, true));
  body.appendChild(controls);
  // Room chat bubble + Comment box
  const chatBox = el('div', 'room-chat'); chatBox.id = 'room-chat';
  body.appendChild(chatBox);
  const cached = roomState.messages || [];
  if (!cached.length) chatBox.appendChild(el('p', 'muted small room-chat-empty', 'No comments yet. Say hello!'));
  for (const m of cached) appendRoomMessage(chatBox, m, true);
  const row = el('div', 'room-comment-row');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'room-comment-input';
  input.placeholder = 'Comment…';
  input.setAttribute('aria-label', 'Write a comment');
  input.maxLength = 500;
  input.value = draft;
  input.addEventListener('input', () => { roomState.commentDraft = input.value; });
  const send = el('button', 'btn primary room-comment-send');
  send.type = 'button';
  send.setAttribute('aria-label', 'Send comment');
  send.appendChild(iconNode('send'));
  send.appendChild(el('span', '', 'Send'));
  const sendComment = async () => {
    const text = input.value.trim();
    if (!text) return;
    try {
      await api(`/api/rooms/${room.id}/messages`, { method: 'POST', body: { body: text } });
      input.value = '';
      roomState.commentDraft = '';
    } catch (e) { alert(e.message); }
  };
  send.addEventListener('click', sendComment);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendComment(); });
  row.append(input, send);
  body.appendChild(row);
  if (!roomState.messagesLoaded) {
    roomState.messagesLoaded = true;
    api(`/api/rooms/${room.id}`).then((d) => {
      if (!roomState || roomState.room.id !== room.id) return;
      roomState.messages = d.messages || [];
      const box = $('room-chat');
      if (!box) return;
      box.textContent = '';
      if (!roomState.messages.length) box.appendChild(el('p', 'muted small room-chat-empty', 'No comments yet. Say hello!'));
      for (const m of roomState.messages) appendRoomMessage(box, m, true);
    }).catch(() => { roomState.messagesLoaded = false; });
  }
  if (roomState.stream) {
    const v = $('room-local-video');
    if (v) v.srcObject = roomState.stream;
  }
}
async function startRoomMedia() {
  if (!roomState) return;
  const canSpeak = ['host','cohost','speaker'].includes(roomState.room.myRole);
  try {
    roomState.stream = await navigator.mediaDevices.getUserMedia({
      audio: true, video: roomState.room.kind === 'live' && canSpeak,
    });
    roomState.stream.getAudioTracks().forEach((t) => { t.enabled = canSpeak && !roomState.muted; });
    const v = $('room-local-video');
    if (v) v.srcObject = roomState.stream;
  } catch {
    showToast('Microphone permission was not given. You can listen and write in the room.');
    roomState.stream = null;
  }
  connectRoomPeers();
}
function roomPeer(userId, initiator) {
  if (!roomState) return null;
  if (roomState.peers.has(userId)) return roomState.peers.get(userId);
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  roomState.peers.set(userId, pc);
  if (roomState.stream) roomState.stream.getTracks().forEach((t) => pc.addTrack(t, roomState.stream));
  pc.onicecandidate = (e) => {
    if (e.candidate && state.socket) state.socket.emit('room:signal', { roomId: roomState.room.id, toUserId: userId, data: { candidate: e.candidate } });
  };
  pc.ontrack = (e) => {
    const stage = $('room-stage'); if (!stage) return;
    let media = stage.querySelector(`[data-room-user="${userId}"]`);
    if (!media) {
      media = document.createElement(roomState.room.kind === 'live' ? 'video' : 'audio');
      media.dataset.roomUser = String(userId);
      media.autoplay = true; media.playsInline = true;
      stage.appendChild(media);
    }
    media.srcObject = e.streams[0];
  };
  if (initiator) {
    pc.createOffer().then((offer) => pc.setLocalDescription(offer)).then(() => {
      if (state.socket) state.socket.emit('room:signal', { roomId: roomState.room.id, toUserId: userId, data: { sdp: pc.localDescription } });
    }).catch(() => {});
  }
  return pc;
}
function connectRoomPeers() {
  if (!roomState) return;
  for (const m of roomState.room.members) {
    if (m.id !== state.me.id && m.online) roomPeer(m.id, state.me.id < m.id);
  }
}
async function leaveRoom() {
  if (!roomState) return;
  const room = roomState.room;
  const isHost = room.hostId === state.me.id;
  let others = [];
  try {
    const d = await api('/api/rooms');
    others = (d.rooms || []).filter((r) => r.id !== room.id);
  } catch { others = []; }
  openGenericSheet('Leave this room?', (body) => {
    body.appendChild(el('p', 'muted',
      isHost
        ? 'You made this room. If you leave, host control will go to the next person. You can also end the room for everyone.'
        : 'You will leave this room. You can stay, go back to the room list, or join another room.'));
    body.appendChild(sheetActionBtn('Stay in room', 'back', () => showRoomSheet()));
    if (others.length) {
      body.appendChild(el('h4', 'room-listeners-title', 'Join another room'));
      for (const r of others.slice(0, 8)) {
        body.appendChild(sheetActionBtn(
          `${r.title} · ${r.memberCount} people`, r.kind === 'live' ? 'video' : 'mic',
          () => doLeaveRoom(r.id)));
      }
    } else {
      body.appendChild(el('p', 'muted small', 'No other room is open right now.'));
    }
    body.appendChild(sheetActionBtn('Leave room', 'logout', () => doLeaveRoom(null), true));
    if (isHost) {
      body.appendChild(sheetActionBtn('End room for everyone', 'block',
        () => doLeaveRoom(null, true), true));
    }
  });
}
async function doLeaveRoom(nextRoomId, endRoom = false) {
  if (!roomState) return;
  const roomId = roomState.room.id;
  try { await api(`/api/rooms/${roomId}/leave`, { method: 'POST', body: { end: endRoom } }); } catch { /* ignore */ }
  cleanupRoom();
  await loadRooms();
  if (nextRoomId) await joinRoom(nextRoomId);
}
function cleanupRoom() {
  if (!roomState) return;
  for (const pc of roomState.peers.values()) { try { pc.close(); } catch { /* ignore */ } }
  if (roomState.stream) roomState.stream.getTracks().forEach((t) => t.stop());
  if (roomState.close) roomState.close();
  roomState = null;
}
function bindRoomSocket() {
  if (!state.socket || state.socket.__roomBound) return;
  state.socket.__roomBound = true;
  state.socket.on('room:signal', async ({ roomId, fromUserId, data }) => {
    if (!roomState || roomState.room.id !== roomId) return;
    const pc = roomPeer(fromUserId, false);
    if (!pc || !data) return;
    try {
      if (data.sdp && data.sdp.type === 'offer') {
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        state.socket.emit('room:signal', { roomId, toUserId: fromUserId, data: { sdp: pc.localDescription } });
      } else if (data.sdp && data.sdp.type === 'answer') {
        await pc.setRemoteDescription(data.sdp);
      } else if (data.candidate) {
        await pc.addIceCandidate(data.candidate);
      }
    } catch { /* peer fail chup */ }
  });
  state.socket.on('room:update', ({ room }) => {
    if (roomState && roomState.room.id === room.id) {
      roomState.room = room;
      const me = room.members.find((m) => m.id === state.me.id);
      if (me) {
        roomState.muted = !!me.muted;
        if (roomState.stream) roomState.stream.getAudioTracks().forEach((t) => { t.enabled = !roomState.muted; });
      }
      if ($('generic-sheet-backdrop') && !$('generic-sheet-backdrop').hidden
        && $('generic-sheet-title').textContent === room.title) renderRoomSheet();
      connectRoomPeers();
    }
    loadRooms();
  });
  state.socket.on('room:host', () => { showToast('You are now the host of this room.'); });
  state.socket.on('room:stage', () => { showToast('A stage seat opened. You are now on stage.'); });
  state.socket.on('room:hand-declined', () => {
    showToast('The host did not allow you on stage this time.');
  });
  state.socket.on('room:message', ({ roomId, message }) => {
    if (roomState && roomState.room.id === roomId) {
      const box = $('room-chat');
      if (box) appendRoomMessage(box, message);
    }
  });
  state.socket.on('room:gift', ({ gift }) => {
    if (gift && gift.receiverId === state.me.id) showToast(`You received a ${gift.name} gift in the room.`);
  });
  state.socket.on('room:ended', () => { showToast('Room ended.'); cleanupRoom(); loadRooms(); });
  state.socket.on('room:removed', () => { showToast('You were removed from the room.'); cleanupRoom(); loadRooms(); });
}
// Settings extra
function fillExtraSettings() {
  if (!state.me) return;
  if ($('you-proficiency')) $('you-proficiency').value = state.me.proficiency || '';
  if ($('you-interests')) $('you-interests').value = state.me.interests || '';
  if ($('you-goals')) $('you-goals').value = state.me.learningGoals || '';
  if ($('you-dob')) $('you-dob').value = state.me.dateOfBirth || '';
  if ($('you-visibility')) $('you-visibility').value = state.me.profileVisibility || 'public';
  if ($('you-daily-goal')) $('you-daily-goal').value = state.me.dailyGoalMinutes || 10;
  const prefsBox = $('notif-prefs');
  if (prefsBox && !prefsBox.childNodes.length) {
    const prefs = state.me.notifPrefs || {};
    for (const [key, label] of [['messages','Messages'],['followers','New followers'],['likes','Likes'],['comments','Comments and corrections'],['mentions','Mentions'],['rooms','Voice room invites'],['live','Live invites'],['gifts','Gifts'],['system','System news']]) {
      const row = el('label', 'switch-row');
      row.appendChild(el('span', '', label));
      const input = document.createElement('input');
      input.type = 'checkbox'; input.id = `notif-pref-${key}`; input.checked = prefs[key] !== false;
      row.appendChild(input);
      prefsBox.appendChild(row);
    }
  }
}
if ($('btn-save-extra')) $('btn-save-extra').addEventListener('click', async () => {
  try {
    const data = await api('/api/me', { method: 'PATCH', body: {
      proficiency: $('you-proficiency').value, interests: $('you-interests').value.trim(),
      learningGoals: $('you-goals').value.trim(), dateOfBirth: $('you-dob').value,
      profileVisibility: $('you-visibility').value, dailyGoalMinutes: Number($('you-daily-goal').value),
    } });
    state.me = data.user; $('extra-msg').textContent = 'Settings saved.';
  } catch (e) { $('extra-msg').textContent = e.message; }
});
if ($('btn-save-notif-prefs')) $('btn-save-notif-prefs').addEventListener('click', async () => {
  const prefs = {};
  for (const key of ['messages','followers','likes','comments','mentions','rooms','live','system']) {
    const input = $(`notif-pref-${key}`); prefs[key] = !input || input.checked;
  }
  try {
    const data = await api('/api/me', { method: 'PATCH', body: { notifPrefs: prefs } });
    state.me = data.user; showToast('Notification choices saved.');
  } catch (e) { alert(e.message); }
});
if ($('btn-change-cover')) $('btn-change-cover').addEventListener('click', () => {
  openGenericSheet('Cover photo', (body, close) => {
    body.appendChild(el('p', 'muted small', 'Choose a ready banner, or upload your own photo.'));
    const grid = el('div', 'banner-choices');
    for (const name of AI_BANNERS) {
      const btn = el('button', 'banner-choice'); btn.type = 'button';
      const img = document.createElement('img');
      img.src = `/banners/${name}.webp`; img.alt = `${name} banner`; img.loading = 'lazy';
      btn.appendChild(img);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const blob = await (await fetch(`/banners/${name}.webp`)).blob();
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          const data = await api('/api/me/cover', { method: 'POST', body: { cover: dataUrl } });
          showToast(data.message || 'Banner saved.');
          close();
        } catch (e) { alert(e.message); btn.disabled = false; }
      });
      grid.appendChild(btn);
    }
    body.appendChild(grid);
    const upload = el('button', 'btn primary block', 'Upload my photo'); upload.type = 'button';
    upload.addEventListener('click', () => { close(); $('cover-file').click(); });
    body.appendChild(upload);
  });
});
if ($('cover-file')) $('cover-file').addEventListener('change', async () => {
  const file = $('cover-file').files && $('cover-file').files[0];
  $('cover-file').value = '';
  if (!file) return;
  try {
    const dataUrl = await fileToStatusImageDataUrl(file);
    const data = await api('/api/me/cover', { method: 'POST', body: { cover: dataUrl } });
    showToast(data.message || 'Cover saved.');
  } catch (e) { alert(e.message); }
});
if ($('btn-blocked-list')) $('btn-blocked-list').addEventListener('click', async () => {
  openGenericSheet('Blocked accounts', async (body) => {
    try {
      const data = await api('/api/me/blocked');
      if (!data.users.length) body.appendChild(el('p', 'muted', 'You have not blocked anyone.'));
      for (const u of data.users) {
        const row = el('div', 'vocab-row');
        row.appendChild(el('span', '', `${u.name || ''} (@${u.username})`));
        const btn = el('button', 'btn ghost small-btn', 'Unblock'); btn.type = 'button';
        btn.addEventListener('click', async () => {
          try { await api(`/api/users/${u.username}/block`, { method: 'DELETE' }); row.remove(); showToast('Unblocked.'); }
          catch (e) { alert(e.message); }
        });
        row.appendChild(btn); body.appendChild(row);
      }
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});
if ($('btn-sessions')) $('btn-sessions').addEventListener('click', async () => {
  openGenericSheet('Devices / sessions', async (body) => {
    try {
      const data = await api('/api/me/sessions');
      for (const s of data.sessions) {
        body.appendChild(el('p', 'small', `${s.current ? 'This device' : 'Other device'} · since ${fmtTime(s.createdAt)} · ${s.device}`));
      }
      const btn = el('button', 'btn danger block', 'Log out from all other devices'); btn.type = 'button';
      btn.addEventListener('click', async () => {
        try { const d = await api('/api/me/sessions/others', { method: 'DELETE' }); showToast(d.message); }
        catch (e) { alert(e.message); }
      });
      body.appendChild(btn);
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});
if ($('btn-export-data')) $('btn-export-data').addEventListener('click', () => { location.href = '/api/me/export'; });
if ($('btn-storage')) $('btn-storage').addEventListener('click', async () => {
  try {
    const d = await api('/api/me/storage');
    alert(`Your OpenTalk data:\nPosts: ${d.posts}\nMessages sent: ${d.messagesSent}\nSaved words: ${d.vocabulary}\nSaved posts: ${d.savedPosts}`);
  } catch (e) { alert(e.message); }
});
if ($('btn-clear-cache')) $('btn-clear-cache').addEventListener('click', async () => {
  try {
    if ('caches' in window) { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); }
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('ot-draft') || key.startsWith('ot-cache')) localStorage.removeItem(key);
    }
    showToast('Cache cleared. Your account and chats are safe.');
  } catch { showToast('Cache could not be cleared on this browser.'); }
});
if ($('btn-recent-searches')) $('btn-recent-searches').addEventListener('click', async () => {
  openGenericSheet('Recent searches', async (body) => {
    try {
      const data = await api('/api/me/search-history');
      if (!data.searches.length) body.appendChild(el('p', 'muted', 'No recent searches.'));
      for (const q of data.searches) body.appendChild(el('p', 'small', q));
      const btn = el('button', 'btn danger block', 'Clear search history'); btn.type = 'button';
      btn.addEventListener('click', async () => {
        try { await api('/api/me/search-history', { method: 'DELETE' }); body.textContent = 'Search history cleared.'; }
        catch (e) { alert(e.message); }
      });
      body.appendChild(btn);
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});
// Learn tab khulne par tools/rooms bhi load karo
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    if (tab.dataset.tab === 'communities') { loadRooms(); loadLearningTools(); }
    if (tab.dataset.tab === 'you') fillExtraSettings();
    bindRoomSocket();
  });
});
setInterval(() => { bindRoomSocket(); }, 3000);


// My messages: Saved / Starred / Scheduled / Reminders (You tab)
function myMsgRow(body, title, sub, onOpen, onCancel) {
  const row = el('div', 'vocab-row');
  const text = el('div', 'my-msg-text');
  text.appendChild(el('p', 'small', title));
  if (sub) text.appendChild(el('p', 'muted small', sub));
  row.appendChild(text);
  if (onOpen) {
    const b = el('button', 'btn ghost small-btn', 'Open'); b.type = 'button';
    b.addEventListener('click', onOpen); row.appendChild(b);
  }
  if (onCancel) {
    const b = el('button', 'btn ghost small-btn', 'Cancel'); b.type = 'button';
    b.addEventListener('click', async () => {
      try { await onCancel(); row.remove(); showToast('Cancelled.'); }
      catch (e) { alert(e.message); }
    });
    row.appendChild(b);
  }
  body.appendChild(row);
}
async function openChatById(chatId) {
  document.querySelector('[data-tab="chats"]').click();
  await loadChats();
  openChat(chatId);
}
if ($('btn-you-saved')) $('btn-you-saved').addEventListener('click', async () => {
  try {
    const data = await api('/api/chats/saved', { method: 'POST', body: {} });
    openChatById(data.chat.id);
  } catch (e) { alert(e.message); }
});
if ($('btn-you-starred')) $('btn-you-starred').addEventListener('click', () => {
  openGenericSheet('Starred messages', async (body) => {
    try {
      const data = await api('/api/me/starred');
      if (!data.messages.length) body.appendChild(el('p', 'muted', 'No starred messages yet. Long-press a message and tap Star.'));
      for (const m of data.messages) {
        myMsgRow(body, m.body || 'Media message', m.chatTitle || '', () => openChatById(m.chatId));
      }
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});
if ($('btn-you-scheduled')) $('btn-you-scheduled').addEventListener('click', () => {
  openGenericSheet('Scheduled messages', async (body) => {
    try {
      const data = await api('/api/me/scheduled');
      if (!data.scheduled.length) body.appendChild(el('p', 'muted', 'No scheduled messages.'));
      for (const m of data.scheduled) {
        myMsgRow(body, m.body, `${m.chatTitle || 'Chat'} · ${new Date(m.sendAt).toLocaleString('en-IN')}`,
          () => openChatById(m.chatId),
          () => api(`/api/scheduled/${m.id}`, { method: 'DELETE' }));
      }
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});
if ($('btn-you-reminders')) $('btn-you-reminders').addEventListener('click', () => {
  openGenericSheet('Reminders', async (body) => {
    try {
      const data = await api('/api/me/reminders');
      if (!data.reminders.length) body.appendChild(el('p', 'muted', 'No reminders. Long-press a message and tap Remind me.'));
      for (const r of data.reminders) {
        myMsgRow(body, r.note || 'Reminder', new Date(r.remindAt).toLocaleString('en-IN'),
          () => openChatById(r.chatId),
          () => api(`/api/reminders/${r.id}`, { method: 'DELETE' }));
      }
    } catch (e) { body.appendChild(el('p', 'muted', e.message)); }
  });
});

function openSection(id) {
  const sec = $(id);
  if (sec) { sec.open = true; sec.scrollIntoView({ behavior: 'smooth' }); }
}
document.querySelectorAll('[data-tool]').forEach((tile) => {
  tile.addEventListener('click', () => {
    const tool = tile.dataset.tool;
    if (tool === 'grammar') {
      document.querySelector('[data-tab="communities"]').click();
      setTimeout(() => { openSection('learning-tools-section'); if ($('dict-word')) $('dict-word').focus(); }, 60);
    } else if (tool === 'favorites') {
      $('chip-saved-posts').click();
      $('you-posts-grid').scrollIntoView({ behavior: 'smooth' });
    } else if (tool === 'notepad') {
      if ($('btn-you-saved')) $('btn-you-saved').click();
    } else if (tool === 'records') {
      if ($('btn-calls-history')) $('btn-calls-history').click();
    } else if (tool === 'coins') {
      openCoinsSheet();
    }
  });
});
document.querySelectorAll('[data-settings]').forEach((row) => {
  row.addEventListener('click', () => {
    const key = row.dataset.settings;
    if (key === 'account') openSection('you-profile-section');
    else if (key === 'notifications') openSection('you-notif-section');
    else if (key === 'privacy') openSection('you-privacy-section');
    else if (key === 'chat') openSection('you-messages-section');
    else if (key === 'learning') openSection('you-language-section');
    else if (key === 'coins') openCoinsSheet();
    else if (key === 'effects') {
      setEffects(!effectsOn());
      showToast(effectsOn() ? 'Special effects on.' : 'Special effects off.');
      if (effectsOn()) playGiftEffect({ icon: 'star', name: 'Star', cost: 25, color: '#f79009' });
    }
    else if (key === 'dark') {
      setAppearance(document.documentElement.dataset.theme !== 'dark' ? 'dark' : 'light');
      showToast(document.documentElement.dataset.theme === 'dark' ? 'Dark mode on.' : 'Light mode on.');
    } else if (key === 'about') { location.href = '/privacy'; }
    else if (key === 'help') openSection('you-notif-section');
  });
});


// Owner bot icon: Auto/On par bot hamesha sambhalega (online ho ya offline,
// owner chup-chaap dekh sakta hai), sirf Off par bot band.
// Sirf owner ko dikhta hai; bot hamesha "AI Assistant" label ke saath reply karta hai.
function ownerAssistantModeLabel(mode) {
  return mode === 'off' ? 'Off' : 'Auto';
}
function syncOwnerAssistantUi() {
  const me = state.me;
  const isOwner = !!(me && me.isAdmin);
  const mode = (me && me.ownerAssistantMode) || 'auto';
  const btn = $('btn-owner-assistant');
  if (btn) {
    btn.hidden = !isOwner;
    btn.classList.toggle('assistant-on', isOwner && mode !== 'off');
    btn.title = `AI Assistant: ${ownerAssistantModeLabel(mode)}`;
    btn.setAttribute('aria-label', `AI Assistant settings, currently ${ownerAssistantModeLabel(mode)}`);
  }
  const dot = $('owner-assistant-dot');
  if (dot) dot.hidden = !(isOwner && mode !== 'off');
  const row = $('btn-owner-assistant-row');
  if (row) row.hidden = !isOwner;
  const stateEl = $('owner-assistant-state');
  if (stateEl) stateEl.textContent = isOwner ? ownerAssistantModeLabel(mode) : '';
}
function openOwnerAssistantSheet() {
  if (!state.me || !state.me.isAdmin) return;
  const current = state.me.ownerAssistantMode || 'auto';
  openGenericSheet('AI Assistant', (body, close) => {
    body.appendChild(el('p', 'muted small',
      'The bot always replies with a clear "AI Assistant" label. It never pretends to be you.'));
    const options = [
      ['auto', 'Auto — bot handles replies', 'Online ho ya offline, bot hi reply karega. Aap chup-chaap dekh sakte hain.'],
      ['off', 'Off — bot is off', 'No bot replies. You reply yourself.'],
    ];
    for (const [mode, label, note] of options) {
      const shownCurrent = current === 'off' ? 'off' : 'auto';
      const btn = el('button', `sheet-action-btn owner-assistant-option${mode === shownCurrent ? ' active' : ''}`);
      btn.type = 'button';
      btn.appendChild(iconNode('bot'));
      const text = el('span', 'owner-assistant-option-text');
      text.appendChild(el('strong', '', label));
      text.appendChild(el('span', 'muted small', note));
      btn.appendChild(text);
      if (mode === shownCurrent) btn.appendChild(iconNode('check'));
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const data = await api('/api/owner/assistant', { method: 'POST', body: { mode } });
          if (data.user) state.me = { ...state.me, ...data.user };
          else if (state.me) state.me.ownerAssistantMode = data.mode;
          syncOwnerAssistantUi();
          showToast(data.message || 'AI Assistant setting saved.');
          close();
        } catch (e) { alert(e.message); btn.disabled = false; }
      });
      body.appendChild(btn);
    }
  });
}
if ($('btn-owner-assistant')) $('btn-owner-assistant').addEventListener('click', openOwnerAssistantSheet);
if ($('btn-owner-assistant-row')) $('btn-owner-assistant-row').addEventListener('click', openOwnerAssistantSheet);

// Owner kisi ko bhi coin de sakta hai (profile se). Sirf owner ko dikhta hai.
function openGiveCoinsSheet(profile) {
  openGenericSheet(`Give coins to @${profile.username}`, async (body, close) => {
    body.appendChild(el('p', 'muted small',
      'Owner account has unlimited coins. Coins you give are added to this user and shown in their coin history.'));
    const amountLabel = el('label', '', 'How many coins?');
    const amount = document.createElement('input');
    amount.type = 'number'; amount.min = '1'; amount.max = '100000'; amount.placeholder = 'e.g. 500';
    amount.className = 'sheet-input';
    const noteLabel = el('label', '', 'Note (optional)');
    const note = document.createElement('input');
    note.type = 'text'; note.maxLength = 120; note.placeholder = 'e.g. Prize for good work';
    note.className = 'sheet-input';
    const quick = el('div', 'gift-count-row');
    for (const n of [100, 500, 1000, 5000]) {
      const chip = el('button', 'btn ghost small-btn', String(n));
      chip.type = 'button';
      chip.addEventListener('click', () => { amount.value = String(n); });
      quick.appendChild(chip);
    }
    const give = el('button', 'btn primary block', 'Give coins');
    give.type = 'button';
    give.addEventListener('click', async () => {
      const value = Math.floor(Number(amount.value));
      if (!value || value < 1 || value > 100000) { alert('Write an amount between 1 and 100000 coins.'); return; }
      if (!confirm(`Give ${value} coins to @${profile.username}?`)) return;
      give.disabled = true;
      try {
        const data = await api('/api/owner/give-coins', {
          method: 'POST', body: { username: profile.username, amount: value, note: note.value.trim() },
        });
        showToast(data.message || 'Coins given.');
        close();
      } catch (e) { alert(e.message); give.disabled = false; }
    });
    body.append(amountLabel, amount, quick, noteLabel, note, give);
  });
}
// ---- Gifts & Coins (coins kamaye jate hain, khareede nahi jate) ----
const GIFT_IMAGE_IDS = new Set(['flower','heart','tea','candy','balloon','chocolate','teddy','star','book','coffee','cake','medal','trophy','guitar','camera','bicycle','gem','ring','crown','car','yacht','plane','rocket','island','castle','palace','coin']);
const GIFT_PNG_IDS = new Set(['icecream','donut','pizza','burger','juice','popcorn','cupcake','lollipop','butterfly','rainbow','panda','cat','dog','unicorn','perfume','watch','sunglasses','shoes','handbag','headphones','microphone','piano','violin','skateboard','basketball','football','helicopter','train','hotair','ferris','dragon','phoenix','treasure','throne','station','galaxy']);
function giftIconNode(gift, className = 'gift-icon') {
  const wrap = el('span', className);
  wrap.style.background = (gift && gift.color) || '#7a5af8';
  wrap.appendChild(iconNode((gift && gift.icon) || 'gift'));
  // gift.id event ki id ho sakti hai; asal gift pehchan giftId/icon hai (Palace -> palace.webp).
  const rawImageId = gift && (gift.giftId || (gift.icon === 'bike' ? 'bicycle' : gift.icon) || gift.id);
  const imageId = (GIFT_IMAGE_IDS.has(rawImageId) || GIFT_PNG_IDS.has(rawImageId)) ? rawImageId : null;
  if (imageId) {
    const img = document.createElement('img');
    img.className = 'gift-icon-img';
    img.src = `/gifts/${imageId}.${GIFT_PNG_IDS.has(imageId) ? 'png' : 'webp'}?v=2`;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove());
    wrap.appendChild(img);
    wrap.classList.add('has-gift-img');
  }
  return wrap;
}
function giftMessageNode(m) {
  const gift = m.gift || {};
  const box = el('div', 'gift-message-card');
  box.appendChild(giftIconNode(gift, 'gift-icon gift-icon-large'));
  const main = el('div', 'gift-message-main');
  main.appendChild(el('strong', '', gift.status === 'removed'
    ? 'Gift removed by admin' : `${gift.name || 'Gift'} gift`));
  main.appendChild(el('span', 'muted small', gift.status === 'removed'
    ? 'This gift is no longer shown.'
    : `${gift.cost || ''} coins${gift.note ? ` · ${gift.note}` : ''}`));
  box.appendChild(main);
  return box;
}
function giftGalleryNode(gifts, title = 'Gifts received') {
  const wrap = el('section', 'gift-gallery');
  const head = el('div', 'gift-gallery-head');
  head.append(iconNode('gift'), el('strong', '', title),
    el('span', 'muted small', `${(gifts && gifts.total) || 0} gifts`));
  wrap.appendChild(head);
  if (!gifts || !gifts.total) {
    wrap.appendChild(el('p', 'muted small', 'No gifts yet.'));
    return wrap;
  }
  const counts = el('div', 'gift-count-row');
  for (const g of gifts.byGift || []) {
    const chip = el('span', 'gift-count-chip');
    chip.append(giftIconNode(g, 'gift-icon gift-icon-small'),
      el('span', '', `${g.name} × ${g.count}`));
    counts.appendChild(chip);
  }
  wrap.appendChild(counts);
  const recent = el('div', 'gift-recent-list');
  for (const g of (gifts.recent || []).slice(0, 8)) {
    const row = el('div', 'gift-recent-row');
    row.appendChild(giftIconNode(g, 'gift-icon gift-icon-small'));
    const text = el('span', 'gift-recent-text',
      `${g.name} from @${g.sender && g.sender.username ? g.sender.username : 'user'}${g.note ? ` · ${g.note}` : ''}`);
    row.append(text, el('span', 'muted small', fmtRelative(g.createdAt)));
    recent.appendChild(row);
  }
  wrap.appendChild(recent);
  return wrap;
}
function newGiftRequestKey() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return `gift-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
async function openGiftSheet(options = {}) {
  const recipients = (options.recipients || (options.recipient ? [options.recipient] : []))
    .filter((u) => u && u.username && (!state.me || u.username !== state.me.username));
  if (!recipients.length) { alert('Choose a person to send a gift to.'); return; }
  openGenericSheet('Send a gift', async (body, close) => {
    body.appendChild(el('p', 'muted small', 'Loading your coins…'));
    let wallet;
    try {
      wallet = await api('/api/me/coins');
    } catch (e) {
      body.textContent = '';
      body.appendChild(el('p', 'error', e.message));
      return;
    }
    body.textContent = '';
    const balanceLine = el('div', 'coin-balance-line');
    balanceLine.append(iconNode('coin'),
      el('strong', '', wallet.unlimited ? 'Unlimited coins' : `${wallet.balance} coins`),
      el('span', 'muted small', wallet.unlimited
        ? 'Owner account: gifts do not take coins from you.'
        : wallet.frozen ? 'Coins paused by admin' : 'Coins are earned, not bought.'));
    body.appendChild(balanceLine);
    let recipient = recipients[0];
    if (recipients.length > 1) {
      const label = el('label', '', 'Send gift to');
      const select = document.createElement('select');
      select.className = 'select-input';
      for (const u of recipients) {
        const opt = document.createElement('option');
        opt.value = u.username;
        opt.textContent = `${u.name || '@' + u.username} (@${u.username})`;
        select.appendChild(opt);
      }
      select.addEventListener('change', () => {
        recipient = recipients.find((u) => u.username === select.value) || recipients[0];
      });
      label.appendChild(select);
      body.appendChild(label);
    } else {
      body.appendChild(el('p', 'muted small',
        `To ${recipient.name || '@' + recipient.username} (@${recipient.username})`));
    }
    const note = document.createElement('input');
    note.type = 'text'; note.maxLength = 80;
    note.placeholder = 'Short note (optional)';
    note.className = 'sheet-input';
    body.appendChild(note);
    const err = el('p', 'error');
    const grid = el('div', 'gift-grid-wrap');
    let sending = false;
    let requestKey = newGiftRequestKey();
    let lastTier = '';
    let tierGrid = null;
    for (const gift of wallet.catalog || []) {
      if (gift.tier && gift.tier !== lastTier) {
        lastTier = gift.tier;
        const tierHead = el('div', 'gift-tier-head');
        tierHead.append(el('strong', '', lastTier === 'Everyday' ? 'Everyday gifts' : lastTier === 'Special' ? 'Special gifts' : 'Luxury gifts'),
          el('span', 'muted small', lastTier === 'Everyday' ? '5-23 coins · send daily' : lastTier === 'Special' ? '25-275 coins' : '300-5000 coins · save up'));
        grid.appendChild(tierHead);
        tierGrid = el('div', 'gift-grid');
        grid.appendChild(tierGrid);
      }
      if (!tierGrid) { tierGrid = el('div', 'gift-grid'); grid.appendChild(tierGrid); }
      const btn = el('button', 'gift-choice');
      btn.type = 'button';
      btn.dataset.giftCost = gift.cost;
      btn.disabled = !wallet.unlimited && (wallet.frozen || wallet.balance < gift.cost);
      btn.append(giftIconNode(gift, 'gift-icon gift-icon-large'),
        el('strong', '', gift.name),
        el('span', 'gift-cost', `${gift.cost} coins · they get ${Math.floor(gift.cost * 40 / 100)}`));
      if (!wallet.unlimited && wallet.balance < gift.cost) btn.appendChild(el('span', 'muted small', 'Not enough coins'));
      btn.addEventListener('click', async () => {
        if (sending) return;
        if (!confirm(wallet.unlimited
          ? `Send ${gift.name} gift to @${recipient.username}? Owner unlimited: no coins will be taken. They will receive ${Math.floor(gift.cost * 40 / 100)} coins, 40%.`
          : `Send ${gift.name} gift to @${recipient.username} for ${gift.cost} coins? They will receive ${Math.floor(gift.cost * 40 / 100)} coins, 40%.`)) return;
        sending = true;
        err.textContent = '';
        grid.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          const data = await api('/api/gifts/send', {
            method: 'POST',
            body: {
              giftId: gift.id,
              recipientUsername: recipient.username,
              contextType: options.contextType || 'profile',
              contextId: options.contextId || undefined,
              note: note.value.trim(),
              idempotencyKey: requestKey,
            },
          });
          if (state.me) state.me.coinBalance = data.balance;
          close();
          showToast(data.text || data.message || 'Gift sent.');
        playGiftEffect(gift);
          loadCoinCard();
          if (options.onSent) options.onSent(data);
          if (data.message && state.currentChat && data.message.chatId === state.currentChat.id) {
            upsertMessage(data.message);
            loadChats();
          }
        } catch (e) {
          err.textContent = e.message;
          sending = false;
          grid.querySelectorAll('button').forEach((b) => {
            b.disabled = !wallet.unlimited && (wallet.frozen || wallet.balance < Number(b.dataset.giftCost || 0));
          });
          // Network par jawab na mile to wahi key dobara chalegi, coin do baar nahi katega.
          if (/not valid|already used/i.test(e.message)) requestKey = newGiftRequestKey();
        }
      });
      tierGrid.appendChild(btn);
    }
    body.append(grid, err);
    if (wallet.checkInAvailable) {
      const checkin = el('button', 'btn ghost block', 'Collect daily check-in · 25 coins');
      checkin.type = 'button';
      checkin.addEventListener('click', async () => {
        try {
          const data = await api('/api/me/coins/check-in', { method: 'POST', body: {} });
          showToast(data.message);
          loadCoinCard();
          close();
          openGiftSheet(options);
        } catch (e) { err.textContent = e.message; }
      });
      body.appendChild(checkin);
    }
    body.appendChild(el('p', 'muted small coin-note',
      'Coins cannot be bought with money. Earn them by daily check-in, moments, corrections and voice rooms. When someone receives a gift, 40% of its coins are added to their balance.'));
  });
}
function openChatGiftSheet() {
  if (!state.currentChat) return;
  if (state.currentChat.type === 'saved') {
    alert('Gifts cannot be sent in Saved Messages.');
    return;
  }
  const recipients = state.currentChat.type === 'dm' && state.currentChat.other
    ? [state.currentChat.other]
    : (state.currentChatMembers || []).filter((u) => u.id !== state.me.id);
  openGiftSheet({
    recipients, contextType: 'chat', contextId: state.currentChat.id,
  });
}
async function loadCoinCard() {
  const card = $('coin-card');
  if (!card || !state.me || !state.me.username) return;
  try {
    const wallet = await api('/api/me/coins');
    state.coinWallet = wallet;
    if (state.me) {
      state.me.coinBalance = wallet.balance;
      state.me.coinUnlimited = !!wallet.unlimited;
      state.me.coinsFrozen = wallet.frozen;
    }
    card.textContent = '';
    const left = el('div', 'coin-card-main');
    left.append(giftIconNode({ icon: 'coin', color: '#f79009' }, 'gift-icon gift-icon-large'),
      el('div', 'coin-card-text'));
    const text = left.querySelector('.coin-card-text');
    text.append(el('strong', '', wallet.unlimited ? 'Unlimited coins' : `${wallet.balance} coins`),
      el('span', 'muted small', wallet.unlimited
        ? `${wallet.giftsReceived.total} gifts received · Owner unlimited`
        : wallet.frozen
          ? 'Coins paused by admin'
          : `${wallet.giftsReceived.total} gifts received · Coins are earned, not bought`));
    card.appendChild(left);
    const actions = el('div', 'coin-card-actions');
    if (wallet.checkInAvailable) {
      const checkin = el('button', 'btn primary small-btn', 'Check in +25');
      checkin.type = 'button';
      checkin.addEventListener('click', async () => {
        checkin.disabled = true;
        try {
          const data = await api('/api/me/coins/check-in', { method: 'POST', body: {} });
          showToast(data.message);
          loadCoinCard();
        } catch (e) { alert(e.message); checkin.disabled = false; }
      });
      actions.appendChild(checkin);
    }
    const open = el('button', 'btn ghost small-btn', 'Coins & gifts');
    open.type = 'button';
    open.addEventListener('click', openCoinsSheet);
    actions.appendChild(open);
    card.appendChild(actions);
  } catch {
    card.textContent = '';
    card.appendChild(el('p', 'muted small', 'Coins did not load. Try again later.'));
  }
}
async function openCoinsSheet() {
  openGenericSheet('Coins & gifts', async (body, close) => {
    body.appendChild(el('p', 'muted small', 'Loading coins…'));
    let wallet;
    try {
      wallet = await api('/api/me/coins');
    } catch (e) {
      body.textContent = '';
      body.appendChild(el('p', 'error', e.message));
      return;
    }
    state.coinWallet = wallet;
    body.textContent = '';
    const hero = el('div', 'coin-hero');
    hero.append(giftIconNode({ icon: 'coin', color: '#f79009' }, 'gift-icon gift-icon-xl'),
      el('strong', 'coin-hero-balance', wallet.unlimited ? 'Unlimited coins' : `${wallet.balance} coins`),
      el('span', 'muted small', wallet.unlimited
        ? 'Owner account: unlimited coins. Gifts do not take coins from you, and you can give coins from any user profile.'
        : wallet.frozen ? 'Coins paused by admin' : 'Coins are earned in OpenTalk. They cannot be bought with money.'));
    body.appendChild(hero);
    if (wallet.checkInAvailable) {
      const checkin = el('button', 'btn primary block', 'Daily check-in · Earn 25 coins');
      checkin.type = 'button';
      checkin.addEventListener('click', async () => {
        checkin.disabled = true;
        try {
          const data = await api('/api/me/coins/check-in', { method: 'POST', body: {} });
          showToast(data.message);
          loadCoinCard();
          close();
          openCoinsSheet();
        } catch (e) { alert(e.message); checkin.disabled = false; }
      });
      body.appendChild(checkin);
    } else if (!wallet.frozen && !wallet.unlimited) {
      body.appendChild(el('p', 'muted small', 'Today’s check-in is done. Come back tomorrow.'));
    }
    body.appendChild(el('h3', 'section-title', 'How to earn'));
    const rules = el('div', 'coin-rules');
    for (const rule of wallet.earnRules || []) {
      const row = el('div', 'coin-rule-row');
      row.append(el('span', '', rule.label),
        el('strong', '', `+${rule.coins}`),
        el('span', 'muted small', `${rule.doneToday}/${rule.dailyLimit} today`));
      rules.appendChild(row);
    }
    body.appendChild(rules);
    body.appendChild(el('p', 'muted small',
      `Earned today: ${wallet.earnedToday}/${wallet.dailyEarnCap} coins. Limits stop fake farming.`));
    body.appendChild(giftGalleryNode(wallet.giftsReceived, 'Gifts you received'));
    body.appendChild(el('p', 'muted small',
      `Gifts sent: ${wallet.giftsSent.total} · ${wallet.giftsSent.coinsValue} coins`));
    body.appendChild(el('h3', 'section-title', 'Coin history'));
    const history = el('div', 'coin-history');
    if (!wallet.history.length) history.appendChild(el('p', 'muted small', 'No coin history yet.'));
    for (const tx of wallet.history) {
      const row = el('div', 'coin-history-row');
      const main = el('div', 'coin-history-main');
      main.append(el('strong', '', tx.reason || tx.kind),
        el('span', 'muted small', fmtRelative(tx.createdAt)));
      row.append(main,
        el('strong', tx.amount >= 0 ? 'coin-plus' : 'coin-minus',
          `${tx.amount >= 0 ? '+' : ''}${tx.amount}`),
        el('span', 'muted small', wallet.unlimited ? 'Unlimited' : `Balance ${tx.balanceAfter}`));
      history.appendChild(row);
    }
    body.appendChild(history);
  });
}
function appendRoomMessage(box, message, skipCache) {
  if (!box || !message) return;
  if (roomState && !skipCache) {
    roomState.messages = roomState.messages || [];
    if (message.id && roomState.messages.some((m) => m.id === message.id)) return;
    roomState.messages.push(message);
  }
  const empty = box.querySelector('.room-chat-empty');
  if (empty) empty.remove();
  const mine = state.me && (message.userId === state.me.id || message.username === state.me.username);
  // Har room message par bhejne wale ki pehchan: photo/akshar + naam + @username.
  // Apna message alag rang me 'You' ke saath, taaki pata chale kaun bhej raha hai.
  const senderName = mine ? 'You' : (message.name || (message.username ? `@${message.username}` : 'OpenTalk user'));
  const senderHandle = message.username ? `@${message.username}` : '';
  if (message.gift) {
    const row = el('div', `room-gift-line${mine ? ' me' : ''}`);
    row.appendChild(avatarNode(message.name, message.username, false, message.avatar, message));
    row.appendChild(giftIconNode(message.gift, 'gift-icon gift-icon-small'));
    const giftText = el('span', 'room-gift-text');
    giftText.appendChild(el('strong', 'room-msg-name', senderName));
    if (senderHandle) giftText.appendChild(el('span', 'room-msg-handle', senderHandle));
    giftText.appendChild(el('span', '', message.body));
    row.appendChild(giftText);
    box.appendChild(row);
  } else {
    const row = el('div', `room-msg-row${mine ? ' me' : ''}`);
    row.appendChild(avatarNode(message.name, message.username, false, message.avatar, message));
    const bubble = el('div', 'room-msg-bubble');
    const head = el('span', 'room-msg-head');
    head.appendChild(el('strong', 'room-msg-name', senderName));
    if (senderHandle) head.appendChild(el('span', 'room-msg-handle', senderHandle));
    bubble.appendChild(head);
    bubble.appendChild(el('span', 'room-msg-body', message.body));
    row.appendChild(bubble);
    box.appendChild(row);
  }
  box.scrollTop = box.scrollHeight;
}



// ---- Special effects (halke, band kar sakte ho Settings se) ----
function effectsOn() {
  try {
    const saved = localStorage.getItem('ot-effects');
    if (saved === 'off') return false;
    if (saved === 'on') return true;
  } catch { /* ignore */ }
  return !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function setEffects(on) {
  try { localStorage.setItem('ot-effects', on ? 'on' : 'off'); } catch { /* ignore */ }
  updateEffectsSettingRow();
}
function updateEffectsSettingRow() {
  const row = document.querySelector('[data-settings="effects"]');
  if (!row) return;
  const stateEl = row.querySelector('.settings-state');
  if (stateEl) stateEl.textContent = effectsOn() ? 'On' : 'Off';
}
function fxLayer() {
  let layer = $('fx-layer');
  if (!layer) {
    layer = el('div', 'fx-layer');
    layer.id = 'fx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}
// Har gift ka apna effect: phool girna, dil udna, rocket udna, heera/taaj chamakna
const GIFT_FX_MODE = {
  flower: 'fall', candy: 'fall', chocolate: 'fall', cake: 'fall', book: 'fall', tea: 'fall', coffee: 'fall',
  heart: 'float', teddy: 'float', balloon: 'float', ring: 'float',
  rocket: 'rise', plane: 'rise', yacht: 'rise', car: 'rise', bicycle: 'rise', guitar: 'rise', camera: 'rise',
  star: 'twinkle', gem: 'twinkle', crown: 'twinkle', medal: 'twinkle', trophy: 'twinkle',
  island: 'twinkle', castle: 'twinkle', palace: 'twinkle', coin: 'twinkle',
  icecream: 'bounce', donut: 'spin', pizza: 'bounce', burger: 'bounce', juice: 'sway',
  popcorn: 'fall', cupcake: 'bounce', lollipop: 'spin', butterfly: 'float', rainbow: 'zoom',
  panda: 'bounce', cat: 'bounce', dog: 'bounce', unicorn: 'float', perfume: 'twinkle',
  watch: 'twinkle', sunglasses: 'zoom', shoes: 'bounce', handbag: 'sway', headphones: 'zoom',
  microphone: 'bounce', piano: 'fall', violin: 'sway', skateboard: 'spin', basketball: 'bounce',
  football: 'spin', helicopter: 'rise', train: 'rise', hotair: 'float', ferris: 'spin',
  dragon: 'float', phoenix: 'rise', treasure: 'twinkle', throne: 'zoom', station: 'twinkle',
  galaxy: 'spin',
};
function playGiftEffect(gift) {
  if (!effectsOn() || !gift) return;
  const layer = fxLayer();
  const cost = Number(gift.cost) || 0;
  const big = cost >= 300;
  const count = big ? 26 : cost >= 50 ? 16 : 10;
  const mode = gift.effect || GIFT_FX_MODE[gift.giftId || gift.id || (gift.icon === 'bike' ? 'bicycle' : gift.icon)] || 'twinkle';
  for (let i = 0; i < count; i += 1) {
    const p = el('span', `fx-particle fx-${mode}`);
    p.style.left = `${4 + Math.random() * 92}%`;
    p.style.animationDelay = `${(Math.random() * 0.7).toFixed(2)}s`;
    p.style.animationDuration = `${(2 + Math.random() * 1.4).toFixed(2)}s`;
    p.style.setProperty('--fx-drift', `${Math.round((Math.random() - 0.5) * 90)}px`);
    const icon = giftIconNode(gift, 'gift-icon fx-particle-icon');
    icon.style.width = icon.style.height = `${big ? 30 + Math.random() * 22 : 22 + Math.random() * 14}px`;
    p.appendChild(icon);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 4200);
  }
  if (big) {
    const hero = el('div', 'fx-hero');
    hero.appendChild(giftIconNode(gift, 'gift-icon fx-hero-icon'));
    hero.appendChild(el('strong', '', `${gift.name || 'Gift'} gift`));
    layer.appendChild(hero);
    setTimeout(() => hero.remove(), 2600);
  }
}
// Effect burst: patli line wale taara/dil/aag/coin chamak ke saath udte hain.
function playEffect(kind) {
  if (!effectsOn()) return;
  const layer = fxLayer();
  const name = ['heart', 'flame', 'coin', 'hand', 'gift'].includes(kind) ? kind : 'sparkle';
  for (let i = 0; i < 14; i += 1) {
    const p = el('span', 'fx-particle fx-twinkle');
    p.style.left = `${8 + Math.random() * 84}%`;
    p.style.top = `${20 + Math.random() * 50}%`;
    p.style.animationDelay = `${(Math.random() * 0.5).toFixed(2)}s`;
    p.style.animationDuration = `${(1.6 + Math.random()).toFixed(2)}s`;
    const icon = iconNode(name === 'sparkle' ? 'sparkles' : name, 'icon fx-line-icon');
    const size = `${24 + Math.random() * 22}px`;
    icon.style.width = icon.style.height = size;
    p.appendChild(icon);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 3200);
  }
}
window.playEffect = playEffect;
function popEffect(node) {
  if (!effectsOn() || !node) return;
  node.classList.remove('fx-pop');
  void node.offsetWidth;
  node.classList.add('fx-pop');
  setTimeout(() => node.classList.remove('fx-pop'), 650);
}
function waveEffect(btn) {
  if (!effectsOn() || !btn) return;
  btn.classList.remove('fx-wave');
  void btn.offsetWidth;
  btn.classList.add('fx-wave');
  const layer = fxLayer();
  const rect = btn.getBoundingClientRect();
  for (let i = 0; i < 5; i += 1) {
    const p = el('span', 'fx-particle fx-float fx-wave-particle');
    p.style.left = `${rect.left + rect.width / 2 + (Math.random() - 0.5) * 50}px`;
    p.style.top = `${rect.top}px`;
    p.style.animationDelay = `${(i * 0.09).toFixed(2)}s`;
    p.style.setProperty('--fx-drift', `${Math.round((Math.random() - 0.5) * 60)}px`);
    const icon = el('span', 'gift-icon fx-particle-icon');
    icon.style.background = '#f79009';
    icon.appendChild(iconNode('hand'));
    p.appendChild(icon);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 3000);
  }
  setTimeout(() => btn.classList.remove('fx-wave'), 1200);
}

updateEffectsSettingRow();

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
