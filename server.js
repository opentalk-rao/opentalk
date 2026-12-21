'use strict';
/*
 * OpenTalk website server.
 * Node 24 + Express + Socket.IO + built-in node:sqlite.
 * Koi fake/demo user nahi hai. Saara data asal users ka hai.
 */
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'opentalk.db');
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const BREVO_API_KEY = process.env.BREVO_API_KEY || '';
const BREVO_SENDER_EMAIL = process.env.BREVO_SENDER_EMAIL || '';
const OTP_FROM = process.env.OTP_FROM || 'OpenTalk <onboarding@resend.dev>';
const SUPPORT_EMAIL = process.env.SUPPORT_EMAIL || 'support@example.com';
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'museai.indian@gmail.com').trim().toLowerCase();
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-change-me';
const MAILER = process.env.MAILER || 'resend'; // 'stub' sirf tests ke liye
const SESSION_DAYS = 30;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
// One-time admin setup code ka sirf SHA-256 hash hai, asal code yahan nahi hai.
// Setup ek baar ho jane ke baad ye code kabhi dobara kaam nahi karega.
const SETUP_CODE_HASH = '475235de7732b1f08753bf289cfc91082617d8f5b24cb0096460d98da62e6106';
// Brevo setup ka alag one-time code (sirf hash). Resend setup ho chuka ho tab bhi ye chalega.
const BREVO_SETUP_CODE_HASH = '1000e50dae3d81aa78252211cffbd53019dc7523262c2f41cd4a604f115ee8bd';

// ---------------------------------------------------------------- DB layer
// DB layer alag rakha hai taaki baad me Postgres par jaana aasan ho.
// Render free disk ephemeral hai: restart par SQLite file ud sakti hai.
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const STATUS_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'status-media');
fs.mkdirSync(STATUS_MEDIA_DIR, { recursive: true });
const POSTS_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'posts-media');
fs.mkdirSync(POSTS_MEDIA_DIR, { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  username TEXT UNIQUE,
  about TEXT DEFAULT '',
  avatar TEXT,
  avatar_updated_at INTEGER,
  show_last_seen INTEGER NOT NULL DEFAULT 1,
  read_receipts INTEGER NOT NULL DEFAULT 1,
  last_seen_at INTEGER,
  verified INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  suspended_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS otp_codes (
  email TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  prev_salt TEXT,
  prev_hash TEXT,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('dm','group')),
  name TEXT,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chat_members (
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_message_id INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL DEFAULT 'text',
  call_kind TEXT,
  call_status TEXT,
  call_duration INTEGER NOT NULL DEFAULT 0,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  delivered_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);
CREATE TABLE IF NOT EXISTS statuses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text','image','video')),
  media_mime TEXT,
  media_path TEXT,
  media_size INTEGER,
  duration_seconds REAL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS status_views (
  status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewed_at INTEGER NOT NULL,
  PRIMARY KEY (status_id, viewer_id)
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','resolved','dismissed')),
  resolved_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'other',
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','resolved')),
  admin_reply TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  admin_email TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id INTEGER,
  detail TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  callee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('audio','video')),
  status TEXT NOT NULL DEFAULT 'missed' CHECK (status IN ('missed','answered','rejected','ended')),
  started_at INTEGER NOT NULL,
  answered_at INTEGER,
  ended_at INTEGER,
  duration_seconds INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_calls_caller ON calls(caller_id, id);
CREATE INDEX IF NOT EXISTS idx_calls_callee ON calls(callee_id, id);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text','image','video')),
  caption TEXT NOT NULL DEFAULT '',
  media_mime TEXT, media_path TEXT, media_size INTEGER, duration_seconds REAL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, id);
CREATE TABLE IF NOT EXISTS post_likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS post_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON post_comments(post_id, id);
CREATE TABLE IF NOT EXISTS comment_likes (
  comment_id INTEGER NOT NULL REFERENCES post_comments(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (comment_id, user_id)
);
CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  following_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (follower_id, following_id)
);
CREATE TABLE IF NOT EXISTS saved_posts (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (post_id, user_id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, post_id INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  comment_id INTEGER REFERENCES post_comments(id) ON DELETE CASCADE,
  body TEXT NOT NULL DEFAULT '', is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id);
`);

// Migration: purane DB me prev_salt/prev_hash column jodo (resend ke baad
// pichla code bhi chale, taaki purana email wala code galat na bole).
{
  const otpCols = db.prepare('PRAGMA table_info(otp_codes)').all().map((c) => c.name);
  if (!otpCols.includes('prev_salt')) db.exec('ALTER TABLE otp_codes ADD COLUMN prev_salt TEXT');
  if (!otpCols.includes('prev_hash')) db.exec('ALTER TABLE otp_codes ADD COLUMN prev_hash TEXT');
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
  if (!userCols.includes('avatar_updated_at')) db.exec('ALTER TABLE users ADD COLUMN avatar_updated_at INTEGER');
  const msgCols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  if (!msgCols.includes('type')) db.exec("ALTER TABLE messages ADD COLUMN type TEXT NOT NULL DEFAULT 'text'");
  if (!msgCols.includes('call_kind')) db.exec('ALTER TABLE messages ADD COLUMN call_kind TEXT');
  if (!msgCols.includes('call_status')) db.exec('ALTER TABLE messages ADD COLUMN call_status TEXT');
  if (!msgCols.includes('call_duration')) db.exec('ALTER TABLE messages ADD COLUMN call_duration INTEGER NOT NULL DEFAULT 0');
  if (!msgCols.includes('actor_id')) db.exec('ALTER TABLE messages ADD COLUMN actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL');
  if (!userCols.includes('verified')) db.exec('ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0');
  if (!userCols.includes('suspended')) db.exec('ALTER TABLE users ADD COLUMN suspended INTEGER NOT NULL DEFAULT 0');
  if (!userCols.includes('suspended_at')) db.exec('ALTER TABLE users ADD COLUMN suspended_at INTEGER');
  const reportCols = db.prepare('PRAGMA table_info(reports)').all().map((c) => c.name);
  if (!reportCols.includes('status')) db.exec("ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'");
  if (!reportCols.includes('resolved_at')) db.exec('ALTER TABLE reports ADD COLUMN resolved_at INTEGER');
  if (!reportCols.includes('post_id')) db.exec('ALTER TABLE reports ADD COLUMN post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL');
  db.exec(`CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'other', message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', admin_reply TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  db.exec(`CREATE TABLE IF NOT EXISTS announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL, expires_at INTEGER)`);
  db.exec(`CREATE TABLE IF NOT EXISTS admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL, admin_email TEXT,
    action TEXT NOT NULL, target_type TEXT, target_id INTEGER, detail TEXT,
    created_at INTEGER NOT NULL)`);
  const statusCols = db.prepare('PRAGMA table_info(statuses)').all().map((c) => c.name);
  if (!statusCols.includes('type')) db.exec("ALTER TABLE statuses ADD COLUMN type TEXT NOT NULL DEFAULT 'text'");
  if (!statusCols.includes('media_mime')) db.exec('ALTER TABLE statuses ADD COLUMN media_mime TEXT');
  if (!statusCols.includes('media_path')) db.exec('ALTER TABLE statuses ADD COLUMN media_path TEXT');
  if (!statusCols.includes('media_size')) db.exec('ALTER TABLE statuses ADD COLUMN media_size INTEGER');
  if (!statusCols.includes('duration_seconds')) db.exec('ALTER TABLE statuses ADD COLUMN duration_seconds REAL');
  db.exec(`CREATE TABLE IF NOT EXISTS status_views (
    status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
    viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (status_id, viewer_id)
  )`);
}

// ---------------------------------------------------------------- helpers
const now = () => Date.now();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

function getSetting(key) {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
function setSetting(key, value) {
  db.prepare(
    `INSERT INTO app_settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, value);
}
// Resend key: pehle server env, phir one-time setup se save hui key.
// Key kabhi log ya response me nahi jati.
function getResendKey() {
  return RESEND_API_KEY || getSetting('resend_api_key') || '';
}
// Brevo key: pehle server env, phir one-time setup se save hui key.
function getBrevoKey() {
  return BREVO_API_KEY || getSetting('brevo_api_key') || '';
}

function cleanEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return EMAIL_RE.test(e) && e.length <= 254 ? e : null;
}
function avatarUrl(u) {
  if (!u || !u.avatar || !u.username) return null;
  return `/api/users/${encodeURIComponent(u.username)}/avatar?v=${u.avatar_updated_at || 1}`;
}
function isAdminUser(u) { return !!u && String(u.email || '').toLowerCase() === ADMIN_EMAIL; }
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, username: u.username, about: u.about || '',
    avatar: avatarUrl(u), verified: !!u.verified,
    showLastSeen: !!u.show_last_seen, readReceipts: !!u.read_receipts,
    lastSeenAt: u.show_last_seen ? u.last_seen_at : null,
  };
}
function meUser(u) {
  return { ...publicUser(u), email: u.email, isAdmin: isAdminUser(u), profileComplete: !!(u.name && u.username) };
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function userFromRequest(req) {
  const token = parseCookies(req).ot_session;
  if (!token) return null;
  const row = db.prepare(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).get(sha256(token), now());
  return row || null;
}
function setSessionCookie(res, token) {
  const parts = [
    `ot_session=${encodeURIComponent(token)}`,
    'Path=/', 'HttpOnly', 'SameSite=Lax',
    `Max-Age=${SESSION_DAYS * 24 * 3600}`,
  ];
  if (IS_PROD) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function isBlockedEither(a, b) {
  return !!db.prepare(
    'SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)'
  ).get(a, b, b, a);
}
function chatMembers(chatId) {
  return db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId).map(r => r.user_id);
}
function isMember(chatId, userId) {
  return !!db.prepare('SELECT 1 FROM chat_members WHERE chat_id=? AND user_id=?').get(chatId, userId);
}

// ---------------------------------------------------------------- mailer
const testMail = new Map(); // sirf MAILER=stub + NODE_ENV=test me bharta hai
// Brevo transactional API se email bhejo. Bina domain ke bhi sabko jaata hai
// (sender email Brevo me verified hona chahiye). Key kabhi log nahi hoti.
async function sendViaBrevo(apiKey, { to, subject, text, html }) {
  return fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'OpenTalk/1.0',
    },
    body: JSON.stringify({
      sender: { name: 'OpenTalk', email: BREVO_SENDER_EMAIL || SUPPORT_EMAIL },
      to: [{ email: to }],
      subject,
      textContent: text,
      ...(html ? { htmlContent: html } : {}),
    }),
  });
}
async function sendOtpEmail(email, code) {
  if (MAILER === 'stub') {
    if (NODE_ENV === 'test') testMail.set(email, code);
    return { ok: true };
  }
  const subject = 'OpenTalk login code';
  const text = `OpenTalk login code: ${code}\n\nYe code 5 minute me expire ho jayega. Kisi ke saath share mat karo.\nAgar tumne ye code nahi manga, to is email ko ignore karo.`;
  const html = `<div style="font-family:sans-serif;max-width:420px;margin:auto"><h2 style="color:#0b84e6">OpenTalk</h2><p>Tumhara login code hai:</p><p style="font-size:34px;font-weight:bold;letter-spacing:6px">${code}</p><p>Ye code 5 minute me expire ho jayega. Kisi ke saath share mat karo.</p></div>`;
  // Brevo key lagi ho to wahi pehle — bina domain sabke email par OTP jayega.
  const brevoKey = getBrevoKey();
  if (brevoKey) {
    let resp;
    try {
      resp = await sendViaBrevo(brevoKey, { to: email, subject, text, html });
    } catch {
      return { ok: false, status: 502, error: 'Email service se connect nahi ho paya. Thodi der baad try karo.' };
    }
    if (resp.ok) return { ok: true };
    return { ok: false, status: 502, error: 'Code email nahi ja paya. Thodi der baad dobara try karo.' };
  }
  const resendKey = getResendKey();
  if (!resendKey) {
    return { ok: false, status: 503, error: 'OTP setup baaki hai. Server par email key set nahi hai.' };
  }
  let resp;
  try {
    resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'OpenTalk/1.0',
      },
      body: JSON.stringify({
        from: OTP_FROM,
        to: [email],
        subject,
        text,
        html,
      }),
    });
  } catch {
    return { ok: false, status: 502, error: 'Email service se connect nahi ho paya. Thodi der baad try karo.' };
  }
  if (resp.ok) return { ok: true };
  let detail = '';
  try { detail = (await resp.text()).slice(0, 300); } catch { /* ignore */ }
  const domainIssue = resp.status === 403 || /domain|testing|only send/i.test(detail);
  return {
    ok: false,
    status: 502,
    error: domainIssue
      ? 'Abhi OTP sirf app owner ke email par ja sakta hai. Domain setup ke baad sabke email par jayega.'
      : 'Code email nahi ja paya. Thodi der baad dobara try karo.',
  };
}

// ---------------------------------------------------------------- app
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
}));
const jsonSmall = express.json({ limit: '64kb' });
const jsonAvatar = express.json({ limit: '450kb' });
const jsonStatusMedia = express.json({ limit: '15mb' });
const jsonPostMedia = express.json({ limit: '28mb' });
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/me/avatar') return jsonAvatar(req, res, next);
  if (req.method === 'POST' && req.path === '/api/status/media') return jsonStatusMedia(req, res, next);
  if (req.method === 'POST' && req.path === '/api/posts') return jsonPostMedia(req, res, next);
  return jsonSmall(req, res, next);
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: false }, maxHttpBufferSize: 256 * 1024 });

// presence: userId -> Set<socketId>
const presence = new Map();
// active calls: userId -> { peerId, callId, callerId, kind, state, startedAt, answeredAt }
const activeCalls = new Map();
const callGraceTimers = new Map();
function emitToUser(userId, event, payload) {
  const set = presence.get(userId);
  if (!set) return;
  for (const sid of set) io.to(sid).emit(event, payload);
}
function emitPresence(userId) {
  const online = presence.has(userId) && presence.get(userId).size > 0;
  const contacts = db.prepare(
    `SELECT DISTINCT cm2.user_id AS uid FROM chat_members cm1
     JOIN chat_members cm2 ON cm2.chat_id = cm1.chat_id
     WHERE cm1.user_id = ? AND cm2.user_id != ?`
  ).all(userId, userId);
  for (const c of contacts) emitToUser(c.uid, 'presence', { userId, online });
}

function requireAuth(req, res, next) {
  const user = userFromRequest(req);
  if (!user) return res.status(401).json({ ok: false, error: 'Pehle login karo.' });
  if (user.suspended && !isAdminUser(user)) {
    return res.status(403).json({ ok: false, code: 'suspended', error: 'Tumhara account admin ne band (suspend) kar diya hai. Galti lagti hai to support se sampark karo.' });
  }
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) {
    return res.status(403).json({ ok: false, code: 'not_admin', error: 'Admin access nahi hai. Ye panel sirf app owner ke liye hai.' });
  }
  next();
}
function auditAdmin(req, action, targetType, targetId, detail) {
  try {
    db.prepare(
      'INSERT INTO admin_audit (admin_id, admin_email, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(req.user.id, req.user.email, action, targetType || null, targetId || null,
      detail ? String(detail).slice(0, 500) : null, now());
  } catch (e) { console.error('audit fail', e); }
}
function requireProfile(req, res, next) {
  if (!req.user.name || !req.user.username) {
    return res.status(403).json({ ok: false, error: 'Pehle naam aur @username banao.', code: 'profile_incomplete' });
  }
  next();
}

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Bahut zyada try ho gaya. Thodi der ruk kar try karo.' },
});
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${cleanEmail(req.body && req.body.email) || '?'}`,
  message: { ok: false, error: 'Bahut zyada code mange gaye. Thodi der ruk kar try karo.' },
});

app.get('/healthz', (req, res) => res.json({ ok: true, service: 'opentalk' }));

// ------------------------------------------------- one-time admin setup
// Rao website ke /setup page par ek baar setup code + Resend key daalta hai.
// Setup ho jane ke baad ye rasta hamesha ke liye band ho jata hai.
const setupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Bahut zyada try ho gaya. Thodi der ruk kar try karo.' },
});
let setupFails = 0;
let setupLockedUntil = 0;

app.get('/api/admin/setup-status', (req, res) => {
  res.json({
    ok: true,
    configured: !!getResendKey(),
    setupDone: getSetting('setup_done') === '1',
    brevoConfigured: !!getBrevoKey(),
    brevoSetupDone: getSetting('brevo_setup_done') === '1',
  });
});

app.post('/api/admin/setup-resend', setupLimiter, async (req, res) => {
  if (getSetting('setup_done') === '1') {
    return res.status(410).json({ ok: false, error: 'Setup pehle hi ho chuka hai, ye rasta band hai.' });
  }
  const t = now();
  if (t < setupLockedUntil) {
    const waitMin = Math.ceil((setupLockedUntil - t) / 60000);
    return res.status(429).json({ ok: false, error: `Galat code ki wajah se setup band hai. ${waitMin} minute baad try karo.` });
  }
  const setupCode = String((req.body && req.body.setupCode) || '').trim();
  const apiKey = String((req.body && req.body.apiKey) || '').trim();
  const given = Buffer.from(sha256(setupCode), 'hex');
  const expected = Buffer.from(SETUP_CODE_HASH, 'hex');
  const codeOk = given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!codeOk) {
    setupFails += 1;
    if (setupFails >= 5) {
      setupLockedUntil = t + 15 * 60 * 1000;
      setupFails = 0;
      return res.status(429).json({ ok: false, error: '5 baar galat code daala. Setup 15 minute ke liye band hai.' });
    }
    return res.status(401).json({ ok: false, error: 'Setup code galat hai. Dhyaan se dobara daalo.' });
  }
  if (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
    return res.status(400).json({ ok: false, error: 'Ye Resend key jaisi nahi lag rahi. Key "re_" se shuru hoti hai, poori key copy karke daalo.' });
  }
  // Key save karne se pehle Resend se test karo ki key asal me chalti hai.
  if (!(MAILER === 'stub' && NODE_ENV === 'test')) {
    let resp;
    try {
      // Asli test: owner email par ek test mail bhejo (sending-only key bhi chalegi).
      resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'User-Agent': 'OpenTalk/1.0' },
        body: JSON.stringify({
          from: OTP_FROM,
          to: [SUPPORT_EMAIL],
          subject: 'OpenTalk setup test',
          text: 'Badhaai ho! OpenTalk website me email key lag gayi hai. Ab login par OTP aayega.',
        }),
      });
    } catch {
      return res.status(502).json({ ok: false, error: 'Resend se connect nahi ho paya. Internet check karke dobara try karo, key save nahi hui hai.' });
    }
    if (resp.status === 401) {
      return res.status(400).json({ ok: false, error: 'Resend ne ye key nahi maani (401). Resend site se nayi key bana kar daalo, key save nahi hui hai.' });
    }
    // 403 = sending-only (restricted) key: domains nahi dekh sakti, lekin email bhej sakti hai — ye sahi key hai.
    if (!resp.ok && resp.status !== 403) {
      return res.status(502).json({ ok: false, error: 'Resend se jawab theek nahi aaya. Thodi der baad dobara try karo, key save nahi hui hai.' });
    }
  }
  setSetting('resend_api_key', apiKey);
  setSetting('setup_done', '1');
  setupFails = 0;
  res.json({ ok: true, message: 'Ho gaya! Email key lag gayi hai. Ab login page par apna email daalkar OTP test karo.' });
});

// Brevo setup: Resend setup ho chuka ho tab bhi ye alag one-time code se chalega.
let brevoSetupFails = 0;
let brevoSetupLockedUntil = 0;
app.post('/api/admin/setup-brevo', setupLimiter, async (req, res) => {
  if (getSetting('brevo_setup_done') === '1') {
    return res.status(410).json({ ok: false, error: 'Brevo setup pehle hi ho chuka hai, ye rasta band hai.' });
  }
  const t = now();
  if (t < brevoSetupLockedUntil) {
    const waitMin = Math.ceil((brevoSetupLockedUntil - t) / 60000);
    return res.status(429).json({ ok: false, error: `Galat code ki wajah se setup band hai. ${waitMin} minute baad try karo.` });
  }
  const setupCode = String((req.body && req.body.setupCode) || '').trim();
  const apiKey = String((req.body && req.body.apiKey) || '').trim();
  const given = Buffer.from(sha256(setupCode), 'hex');
  const expected = Buffer.from(BREVO_SETUP_CODE_HASH, 'hex');
  const codeOk = given.length === expected.length && crypto.timingSafeEqual(given, expected);
  if (!codeOk) {
    brevoSetupFails += 1;
    if (brevoSetupFails >= 5) {
      brevoSetupLockedUntil = t + 15 * 60 * 1000;
      brevoSetupFails = 0;
      return res.status(429).json({ ok: false, error: '5 baar galat code daala. Setup 15 minute ke liye band hai.' });
    }
    return res.status(401).json({ ok: false, error: 'Setup code galat hai. Dhyaan se dobara daalo.' });
  }
  if (!/^xkeysib-[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
    return res.status(400).json({ ok: false, error: 'Ye Brevo key jaisi nahi lag rahi. Key "xkeysib-" se shuru hoti hai, poori key copy karke daalo.' });
  }
  // Key save karne se pehle asli test email bhejo.
  if (!(MAILER === 'stub' && NODE_ENV === 'test')) {
    let resp;
    try {
      resp = await sendViaBrevo(apiKey, {
        to: SUPPORT_EMAIL,
        subject: 'OpenTalk setup test',
        text: 'Badhaai ho! OpenTalk website me Brevo key lag gayi hai. Ab sabke email par OTP jayega.',
      });
    } catch {
      return res.status(502).json({ ok: false, error: 'Brevo se connect nahi ho paya. Internet check karke dobara try karo, key save nahi hui hai.' });
    }
    if (resp.status === 401 || resp.status === 403) {
      return res.status(400).json({ ok: false, error: `Brevo ne ye key nahi maani (${resp.status}). Brevo site se sahi API key bana kar daalo, key save nahi hui hai.` });
    }
    if (!resp.ok) {
      return res.status(502).json({ ok: false, error: `Brevo se test email nahi gaya (${resp.status}). Sender email Brevo me verified hai ya nahi check karo, key save nahi hui hai.` });
    }
  }
  setSetting('brevo_api_key', apiKey);
  setSetting('brevo_setup_done', '1');
  brevoSetupFails = 0;
  res.json({ ok: true, message: 'Ho gaya! Brevo key lag gayi hai. Ab sabke email par OTP jayega. Login page par test karo.' });
});

// ---------------------------------------------------------------- auth
app.post('/api/auth/request-otp', otpLimiter, async (req, res) => {
  const email = cleanEmail(req.body && req.body.email);
  if (!email) return res.status(400).json({ ok: false, error: 'Sahi email daalo.' });
  const existing = db.prepare('SELECT * FROM otp_codes WHERE email = ?').get(email);
  const t = now();
  if (existing && t - existing.last_sent_at < OTP_COOLDOWN_MS) {
    const wait = Math.ceil((OTP_COOLDOWN_MS - (t - existing.last_sent_at)) / 1000);
    return res.status(429).json({ ok: false, error: `Code abhi bheja hai. ${wait} second ruk kar dobara mango.`, retryAfterSeconds: wait });
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = sha256(`${salt}:${code}:${SESSION_SECRET}`);
  const sent = await sendOtpEmail(email, code);
  if (!sent.ok) return res.status(sent.status || 502).json({ ok: false, error: sent.error });
  db.prepare(
    `INSERT INTO otp_codes (email, salt, hash, expires_at, attempts, last_sent_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(email) DO UPDATE SET prev_salt=otp_codes.salt, prev_hash=otp_codes.hash,
       salt=excluded.salt, hash=excluded.hash,
       expires_at=excluded.expires_at, attempts=0, last_sent_at=excluded.last_sent_at`
  ).run(email, salt, hash, t + OTP_TTL_MS, t);
  res.json({ ok: true, message: 'Code tumhare email par bhej diya hai. Inbox dekho, Spam/Promotions bhi.', expiresInSeconds: 300, resendAfterSeconds: 30 });
});

app.post('/api/auth/verify-otp', authLimiter, (req, res) => {
  const email = cleanEmail(req.body && req.body.email);
  const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
  if (!email || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'Email aur 6-digit code sahi daalo.' });
  }
  const row = db.prepare('SELECT * FROM otp_codes WHERE email = ?').get(email);
  const t = now();
  if (!row) return res.status(400).json({ ok: false, error: 'Pehle code mango, phir daalo.' });
  if (row.expires_at <= t) {
    db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email);
    return res.status(400).json({ ok: false, error: 'Code expire ho gaya. Naya code mango.' });
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    return res.status(429).json({ ok: false, error: 'Bahut galat try ho gaye. Naya code mango.' });
  }
  const hash = sha256(`${row.salt}:${code}:${SESSION_SECRET}`);
  let codeOk = crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(row.hash));
  if (!codeOk && row.prev_salt && row.prev_hash) {
    // Resend ke baad pichla code bhi accept karo (row expire nahi hua hai,
    // upar check ho chuka hai) — user aksar purana email wala code daalta hai.
    const prevHash = sha256(`${row.prev_salt}:${code}:${SESSION_SECRET}`);
    codeOk = crypto.timingSafeEqual(Buffer.from(prevHash), Buffer.from(row.prev_hash));
  }
  if (!codeOk) {
    const attempts = row.attempts + 1;
    db.prepare('UPDATE otp_codes SET attempts = ? WHERE email = ?').run(attempts, email);
    const left = OTP_MAX_ATTEMPTS - attempts;
    return res.status(400).json({
      ok: false,
      error: left > 0 ? `Code galat hai. ${left} try aur bache hain.` : 'Code galat hai. Ab naya code mango.',
      attemptsLeft: left,
    });
  }
  db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email);
  let user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (user && user.suspended && email !== ADMIN_EMAIL) {
    return res.status(403).json({ ok: false, code: 'suspended', error: 'Tumhara account admin ne band (suspend) kar diya hai. Galti lagti hai to support se sampark karo.' });
  }
  if (!user) {
    const info = db.prepare('INSERT INTO users (email, created_at) VALUES (?, ?)').run(email, t);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), user.id, t + SESSION_DAYS * 24 * 3600 * 1000, t);
  setSessionCookie(res, token);
  res.json({ ok: true, user: meUser(user) });
});

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req).ot_session;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', 'ot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (IS_PROD ? '; Secure' : ''));
  res.json({ ok: true });
});

// sirf tests ke liye: asal code kabhi API se nahi milta
if (NODE_ENV === 'test' && MAILER === 'stub') {
  app.get('/api/test/last-code', (req, res) => {
    const email = cleanEmail(req.query.email);
    res.json({ ok: true, code: email ? (testMail.get(email) || null) : null });
  });
}

// ---------------------------------------------------------------- profile
app.get('/api/me', requireAuth, (req, res) => res.json({ ok: true, user: meUser(req.user) }));

app.patch('/api/me', requireAuth, (req, res) => {
  const body = req.body || {};
  const updates = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (name.length < 1 || name.length > 50) return res.status(400).json({ ok: false, error: 'Naam 1 se 50 akshar ka rakho.' });
    updates.name = name;
  }
  if (body.username !== undefined) {
    const username = String(body.username).trim().toLowerCase().replace(/^@/, '');
    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({ ok: false, error: 'Username 3-20 akshar ka ho, sirf chhote akshar, number aur _ chalega.' });
    }
    const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, req.user.id);
    if (taken) return res.status(409).json({ ok: false, error: 'Ye @username kisi aur ne le liya hai. Dusra try karo.' });
    updates.username = username;
  }
  if (body.about !== undefined) {
    const about = String(body.about).trim();
    if (about.length > 140) return res.status(400).json({ ok: false, error: 'About 140 akshar se chhota rakho.' });
    updates.about = about;
  }
  if (body.showLastSeen !== undefined) updates.show_last_seen = body.showLastSeen ? 1 : 0;
  if (body.readReceipts !== undefined) updates.read_receipts = body.readReceipts ? 1 : 0;
  const keys = Object.keys(updates);
  if (keys.length) {
    const sql = `UPDATE users SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`;
    db.prepare(sql).run(...keys.map(k => updates[k]), req.user.id);
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ ok: true, user: meUser(user) });
});

app.delete('/api/me', requireAuth, (req, res) => {
  // asal deletion: profile, messages, status, sessions sab jata hai
  for (const row of db.prepare('SELECT media_path FROM statuses WHERE user_id = ? AND media_path IS NOT NULL').all(req.user.id)) {
    try { fs.unlinkSync(path.join(STATUS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* file pehle se gayab */ }
  }
  for (const row of db.prepare('SELECT media_path FROM posts WHERE user_id = ? AND media_path IS NOT NULL').all(req.user.id)) {
    try { fs.unlinkSync(path.join(POSTS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* gayab */ }
  }
  db.prepare('DELETE FROM messages WHERE sender_id = ?').run(req.user.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  res.setHeader('Set-Cookie', 'ot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (IS_PROD ? '; Secure' : ''));
  res.json({ ok: true, message: 'Tumhara account aur data delete ho gaya.' });
});


// Profile photo: client square resize karke chhoti JPEG bhejta hai.
// DB me data URL rehta hai; API payload me sirf chhota avatar URL jata hai.
const AVATAR_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
app.post('/api/me/avatar', requireAuth, requireProfile, (req, res) => {
  const avatar = req.body ? req.body.avatar : undefined;
  if (avatar === null || avatar === '') {
    db.prepare('UPDATE users SET avatar = NULL, avatar_updated_at = ? WHERE id = ?').run(now(), req.user.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({ ok: true, user: meUser(user), message: 'Profile photo hat gayi.' });
  }
  if (typeof avatar !== 'string') {
    return res.status(400).json({ ok: false, error: 'Sahi photo bhejo.' });
  }
  const match = AVATAR_RE.exec(avatar.trim());
  if (!match) {
    return res.status(400).json({ ok: false, error: 'Photo JPEG, PNG ya WebP honi chahiye.' });
  }
  let bytes;
  try { bytes = Buffer.from(match[2], 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50 || bytes.length > 300 * 1024) {
    return res.status(400).json({ ok: false, error: 'Photo bahut badi hai. Chhoti photo chuno.' });
  }
  const signatures = {
    jpeg: bytes[0] === 0xff && bytes[1] === 0xd8,
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    webp: bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
  };
  if (!signatures[match[1]]) {
    return res.status(400).json({ ok: false, error: 'Ye asal photo nahi lag rahi. Dusri photo chuno.' });
  }
  db.prepare('UPDATE users SET avatar = ?, avatar_updated_at = ? WHERE id = ?')
    .run(`data:image/${match[1]};base64,${match[2]}`, now(), req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ ok: true, user: meUser(user), message: 'Profile photo lag gayi.' });
});

app.get('/api/users/:username/avatar', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || !target.avatar) return res.status(404).json({ ok: false, error: 'Photo nahi mili.' });
  const match = AVATAR_RE.exec(target.avatar);
  if (!match) return res.status(404).json({ ok: false, error: 'Photo nahi mili.' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type(`image/${match[1]}`).send(Buffer.from(match[2], 'base64'));
});

// Profile QR server par banta hai, kisi bahari QR service ko username nahi jata.
app.get('/api/users/:username/qr.png', requireAuth, requireProfile, async (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.get('host');
  const profileUrl = `${proto}://${host}/?u=${encodeURIComponent(target.username)}`;
  try {
    const png = await QRCode.toBuffer(profileUrl, {
      type: 'png', width: 640, margin: 2, errorCorrectionLevel: 'M',
      color: { dark: '#0b2f4d', light: '#ffffff' },
    });
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.type('image/png').send(png);
  } catch {
    res.status(500).json({ ok: false, error: 'QR code nahi ban paya. Dobara try karo.' });
  }
});

// ---------------------------------------------------------------- users
app.get('/api/users/search', requireAuth, requireProfile, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  if (q.length < 1) return res.json({ ok: true, users: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `SELECT u.* FROM users u
     WHERE (u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\')
       AND u.id != ? AND u.username IS NOT NULL AND u.suspended = 0
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
     ORDER BY (u.username LIKE ? ESCAPE '\\') DESC, u.verified DESC, u.username LIMIT 20`
  ).all(like, like, req.user.id, req.user.id, req.user.id, `${q.replace(/[\\%_]/g, '\\$&')}%`);
  res.json({
    ok: true,
    users: rows.map(u => ({
      ...publicUser(u),
      online: presence.has(u.id) && presence.get(u.id).size > 0,
      isFollowing: !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?').get(req.user.id, u.id),
      followersCount: db.prepare('SELECT COUNT(*) AS c FROM follows WHERE following_id=?').get(u.id).c,
    })),
  });
});

function findUserByUsername(username) {
  const u = String(username || '').trim().toLowerCase().replace(/^@/, '');
  if (!USERNAME_RE.test(u)) return null;
  return db.prepare('SELECT * FROM users WHERE username = ?').get(u) || null;
}

app.post('/api/users/:username/block', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
    .run(req.user.id, target.id, now());
  db.prepare('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)')
    .run(req.user.id, target.id, target.id, req.user.id);
  res.json({ ok: true, message: `@${target.username} block ho gaya.` });
});
app.delete('/api/users/:username/block', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, target.id);
  res.json({ ok: true, message: `@${target.username} unblock ho gaya.` });
});
app.post('/api/users/:username/report', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Report ki wajah likho.' });
  db.prepare('INSERT INTO reports (reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?)')
    .run(req.user.id, target.id, reason, now());
  res.json({ ok: true, message: 'Report mil gayi. Dhanyavaad.' });
});

// ---------------------------------------------------------------- chats
function fmtCallDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}
function callMessageBody(m, userId) {
  const video = m.call_kind === 'video';
  const label = video ? 'Video call' : 'Voice call';
  const icon = video ? '🎥' : '📞';
  const isCaller = m.sender_id === userId;
  if (m.call_status === 'ended' || m.call_status === 'answered') {
    return `${icon} ${label} • ${fmtCallDuration(m.call_duration)}`;
  }
  if (m.call_status === 'rejected') {
    return isCaller ? `${icon} ${label} reject hui` : `${icon} ${label} reject ki`;
  }
  return isCaller ? `${icon} ${label} • Jawab nahi mila` : `${icon} Missed ${video ? 'video' : 'voice'} call`;
}
function chatSummary(chat, userId) {
  const last = db.prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1').get(chat.id);
  const member = db.prepare('SELECT last_read_message_id FROM chat_members WHERE chat_id=? AND user_id=?')
    .get(chat.id, userId);
  const unread = db.prepare(
    'SELECT COUNT(*) AS c FROM messages WHERE chat_id=? AND id > ? AND (COALESCE(actor_id, sender_id) IS NULL OR COALESCE(actor_id, sender_id) != ?)'
  ).get(chat.id, member ? member.last_read_message_id : 0, userId).c;
  let title = chat.name;
  let other = null;
  if (chat.type === 'dm') {
    const otherRow = db.prepare(
      `SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.chat_id = ? AND cm.user_id != ? LIMIT 1`
    ).get(chat.id, userId);
    other = otherRow ? {
      ...publicUser(otherRow),
      online: presence.has(otherRow.id) && presence.get(otherRow.id).size > 0,
    } : null;
    title = other ? (other.name || `@${other.username}`) : 'Deleted user';
  }
  const memberCount = db.prepare('SELECT COUNT(*) AS c FROM chat_members WHERE chat_id=?').get(chat.id).c;
  return {
    id: chat.id, type: chat.type, title, other, memberCount,
    lastMessage: last ? { id: last.id, body: last.type === 'call' ? callMessageBody(last, userId) : last.body, senderId: last.sender_id, type: last.type || 'text', createdAt: last.created_at } : null,
    unread, createdAt: chat.created_at,
  };
}

app.get('/api/chats', requireAuth, requireProfile, (req, res) => {
  const chats = db.prepare(
    `SELECT c.* FROM chats c JOIN chat_members cm ON cm.chat_id = c.id
     WHERE cm.user_id = ? ORDER BY c.id DESC`
  ).all(req.user.id);
  const list = chats.map(c => chatSummary(c, req.user.id));
  list.sort((a, b) => {
    const ta = a.lastMessage ? a.lastMessage.createdAt : a.createdAt;
    const tb = b.lastMessage ? b.lastMessage.createdAt : b.createdAt;
    return tb - ta;
  });
  res.json({ ok: true, chats: list });
});

app.post('/api/chats/dm', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.body && req.body.username);
  if (!target) return res.status(404).json({ ok: false, error: 'Is @username wala user nahi mila.' });
  if (target.id === req.user.id) return res.status(400).json({ ok: false, error: 'Khud se chat nahi ho sakti.' });
  if (target.suspended) return res.status(403).json({ ok: false, error: 'Ye user abhi band (suspend) hai.' });
  if (isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'Is user se chat nahi ho sakti.' });
  }
  const existing = db.prepare(
    `SELECT c.* FROM chats c
     JOIN chat_members a ON a.chat_id = c.id AND a.user_id = ?
     JOIN chat_members b ON b.chat_id = c.id AND b.user_id = ?
     WHERE c.type = 'dm' LIMIT 1`
  ).get(req.user.id, target.id);
  if (existing) return res.json({ ok: true, chat: chatSummary(existing, req.user.id) });
  const t = now();
  const info = db.prepare("INSERT INTO chats (type, created_by, created_at) VALUES ('dm', ?, ?)")
    .run(req.user.id, t);
  const chatId = info.lastInsertRowid;
  const ins = db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
  ins.run(chatId, req.user.id, t);
  ins.run(chatId, target.id, t);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});

app.post('/api/chats/group', requireAuth, requireProfile, (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  if (name.length < 1 || name.length > 60) return res.status(400).json({ ok: false, error: 'Group ka naam 1-60 akshar ka rakho.' });
  const usernames = Array.isArray(req.body && req.body.usernames) ? req.body.usernames : [];
  const members = [];
  for (const un of usernames.slice(0, 100)) {
    const u = findUserByUsername(un);
    if (!u) return res.status(404).json({ ok: false, error: `@${String(un).replace(/^@/, '')} wala user nahi mila.` });
    if (u.id !== req.user.id && !members.find(m => m.id === u.id)) members.push(u);
  }
  const t = now();
  const info = db.prepare("INSERT INTO chats (type, name, created_by, created_at) VALUES ('group', ?, ?, ?)")
    .run(name, req.user.id, t);
  const chatId = info.lastInsertRowid;
  const ins = db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
  ins.run(chatId, req.user.id, t);
  for (const m of members) ins.run(chatId, m.id, t);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  for (const m of members) emitToUser(m.id, 'chat:new', { chat: chatSummary(chat, m.id) });
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});

function messageView(m, userId) {
  let status = 'sent';
  if (m.sender_id === userId) {
    const others = db.prepare(
      'SELECT last_read_message_id FROM chat_members WHERE chat_id=? AND user_id != ?'
    ).all(m.chat_id, userId);
    if (others.length && others.every(o => o.last_read_message_id >= m.id)) status = 'read';
    else if (m.delivered_at) status = 'delivered';
  }
  const sender = m.sender_id
    ? db.prepare('SELECT name, username, avatar, avatar_updated_at, verified FROM users WHERE id = ?').get(m.sender_id)
    : null;
  return {
    id: m.id, chatId: m.chat_id, senderId: m.sender_id, actorId: m.actor_id || m.sender_id,
    senderName: sender ? sender.name : 'Deleted user',
    senderUsername: sender ? sender.username : null,
    senderAvatar: sender ? avatarUrl(sender) : null,
    senderVerified: !!(sender && sender.verified),
    type: m.type || 'text',
    callKind: m.call_kind || null,
    callStatus: m.call_status || null,
    callDuration: m.call_duration || 0,
    body: m.type === 'call' ? callMessageBody(m, userId) : m.body,
    createdAt: m.created_at, status,
  };
}

app.get('/api/chats/:id/messages', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isInteger(chatId) || !isMember(chatId, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Chat nahi mili.' });
  }
  const before = Number(req.query.before) || null;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const rows = before
    ? db.prepare('SELECT * FROM messages WHERE chat_id=? AND id < ? ORDER BY id DESC LIMIT ?').all(chatId, before, limit)
    : db.prepare('SELECT * FROM messages WHERE chat_id=? ORDER BY id DESC LIMIT ?').all(chatId, limit);
  rows.reverse();
  // history khulna = delivered
  db.prepare('UPDATE messages SET delivered_at = ? WHERE chat_id=? AND delivered_at IS NULL AND (sender_id IS NULL OR sender_id != ?)')
    .run(now(), chatId, req.user.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  const members = db.prepare(
    `SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ?`
  ).all(chatId).map(u => ({
    ...publicUser(u),
    online: presence.has(u.id) && presence.get(u.id).size > 0,
  }));
  res.json({
    ok: true,
    chat: chatSummary(chat, req.user.id),
    members,
    messages: rows.map(m => messageView(m, req.user.id)),
    hasMore: rows.length === limit,
  });
});

function insertMessage(chatId, senderId, body) {
  const t = now();
  const othersOnline = chatMembers(chatId).some(
    uid => uid !== senderId && presence.has(uid) && presence.get(uid).size > 0
  );
  const info = db.prepare(
    'INSERT INTO messages (chat_id, sender_id, actor_id, body, delivered_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(chatId, senderId, senderId, body, othersOnline ? t : null, t);
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
}
function broadcastMessage(m) {
  for (const uid of chatMembers(m.chat_id)) {
    emitToUser(uid, 'message:new', { message: messageView(m, uid) });
  }
}
function findOrCreateDm(a, b) {
  const existing = db.prepare(
    `SELECT c.* FROM chats c
     JOIN chat_members x ON x.chat_id = c.id AND x.user_id = ?
     JOIN chat_members y ON y.chat_id = c.id AND y.user_id = ?
     WHERE c.type = 'dm' LIMIT 1`
  ).get(a, b);
  if (existing) return existing;
  const t = now();
  const info = db.prepare("INSERT INTO chats (type, created_by, created_at) VALUES ('dm', ?, ?)").run(a, t);
  const chatId = Number(info.lastInsertRowid);
  const ins = db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)');
  ins.run(chatId, a, t);
  ins.run(chatId, b, t);
  return db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
}
function insertCallSystemMessage({ callerId, calleeId, kind, status, durationSeconds, actorId }) {
  try {
    const chat = findOrCreateDm(callerId, calleeId);
    const t = now();
    const delivered = [callerId, calleeId].some(
      (uid) => uid !== actorId && presence.has(uid) && presence.get(uid).size > 0
    ) ? t : null;
    const info = db.prepare(
      `INSERT INTO messages
         (chat_id, sender_id, actor_id, type, call_kind, call_status, call_duration, body, delivered_at, created_at)
       VALUES (?, ?, ?, 'call', ?, ?, ?, '', ?, ?)`
    ).run(chat.id, callerId, actorId || callerId, kind, status, durationSeconds || 0, delivered, t);
    const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    // body har viewer ke hisaab se banta hai; DB me asal text ke liye caller wala roop rakho
    db.prepare('UPDATE messages SET body = ? WHERE id = ?').run(callMessageBody(m, callerId), m.id);
    const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
    broadcastMessage(fresh);
    for (const uid of [callerId, calleeId]) {
      emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
    }
    return fresh;
  } catch (e) {
    console.error('call system message fail', e);
    return null;
  }
}
function validateBody(body) {
  const b = String(body || '').trim();
  if (!b) return null;
  if (b.length > 4000) return null;
  return b;
}
function canSend(chatId, userId) {
  const sender = db.prepare('SELECT suspended, email FROM users WHERE id = ?').get(userId);
  if (sender && sender.suspended && sender.email !== ADMIN_EMAIL) {
    return { ok: false, error: 'Tumhara account band (suspend) hai, message nahi ja sakta.' };
  }
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || !isMember(chatId, userId)) return { ok: false, error: 'Chat nahi mili.' };
  if (chat.type === 'dm') {
    const other = chatMembers(chatId).find(uid => uid !== userId);
    if (other && isBlockedEither(userId, other)) return { ok: false, error: 'Is user ko message nahi ja sakta.' };
    if (other) {
      const o = db.prepare('SELECT suspended FROM users WHERE id = ?').get(other);
      if (o && o.suspended) return { ok: false, error: 'Ye user abhi band (suspend) hai, message nahi ja sakta.' };
    }
  }
  return { ok: true, chat };
}

app.post('/api/chats/:id/messages', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  const body = validateBody(req.body && req.body.body);
  if (!body) return res.status(400).json({ ok: false, error: 'Message khaali ya bahut lamba hai.' });
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const m = insertMessage(chatId, req.user.id, body);
  broadcastMessage(m);
  res.json({ ok: true, message: messageView(m, req.user.id) });
});

app.post('/api/chats/:id/read', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(404).json({ ok: false, error: 'Chat nahi mili.' });
  const last = db.prepare('SELECT MAX(id) AS id FROM messages WHERE chat_id=?').get(chatId);
  const upTo = Math.min(Number(req.body && req.body.messageId) || (last.id || 0), last.id || 0);
  db.prepare('UPDATE chat_members SET last_read_message_id = MAX(last_read_message_id, ?) WHERE chat_id=? AND user_id=?')
    .run(upTo, chatId, req.user.id);
  if (req.user.read_receipts) {
    for (const uid of chatMembers(chatId)) {
      if (uid !== req.user.id) emitToUser(uid, 'message:read', { chatId, readerId: req.user.id, upToMessageId: upTo });
    }
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------- status
// Status PUBLIC hai: koi bhi logged-in user dekh sakta hai (Rao ka faisla).
// Sirf block either-way ya suspended author ka status nahi dikhta.
const STATUS_TTL_MS = 24 * 3600 * 1000;
const STATUS_IMAGE_MAX = 2 * 1024 * 1024;
const STATUS_VIDEO_MAX = 10 * 1024 * 1024;
const STATUS_VIDEO_MAX_SECONDS = 30;
const STATUS_MEDIA_TYPES = {
  'image/jpeg': { type: 'image', ext: 'jpg' },
  'image/png': { type: 'image', ext: 'png' },
  'image/webp': { type: 'image', ext: 'webp' },
  'video/mp4': { type: 'video', ext: 'mp4' },
  'video/webm': { type: 'video', ext: 'webm' },
  'video/quicktime': { type: 'video', ext: 'mov' },
};
function deleteStatusFile(row) {
  if (!row || !row.media_path) return;
  try { fs.unlinkSync(path.join(STATUS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* gayab hai */ }
}
function cleanupExpiredStatuses() {
  const rows = db.prepare('SELECT id, media_path FROM statuses WHERE expires_at <= ?').all(now());
  for (const row of rows) {
    deleteStatusFile(row);
    db.prepare('DELETE FROM statuses WHERE id = ?').run(row.id);
  }
}
function statusVisibleTo(status, userId) {
  if (!status || status.expires_at <= now()) return false;
  if (status.user_id === userId) return true;
  if (status.suspended) return false;
  if (isBlockedEither(userId, status.user_id)) return false;
  return true;
}
function statusView(s, userId) {
  return {
    id: s.id, userId: s.user_id, name: s.name, username: s.username, avatar: avatarUrl(s), verified: !!s.verified,
    type: s.type || 'text', body: s.body || '', caption: s.body || '',
    mediaUrl: s.media_path ? `/api/statuses/${s.id}/media` : null,
    mediaMime: s.media_mime || null,
    durationSeconds: s.duration_seconds || null,
    createdAt: s.created_at, expiresAt: s.expires_at,
    mine: s.user_id === userId,
    seen: s.user_id === userId ? true : !!s.seen_at,
    viewCount: s.view_count || 0,
  };
}
function getStatusRow(id) {
  return db.prepare(
    `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.suspended
     FROM statuses s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).get(id);
}
app.post('/api/status', requireAuth, requireProfile, (req, res) => {
  cleanupExpiredStatuses();
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 280) return res.status(400).json({ ok: false, error: 'Status 1-280 akshar ka rakho.' });
  const t = now();
  const info = db.prepare(
    "INSERT INTO statuses (user_id, body, type, created_at, expires_at) VALUES (?, ?, 'text', ?, ?)"
  ).run(req.user.id, body, t, t + STATUS_TTL_MS);
  const row = getStatusRow(Number(info.lastInsertRowid));
  res.json({ ok: true, status: statusView(row, req.user.id) });
});
app.post('/api/status/media', requireAuth, requireProfile, (req, res) => {
  cleanupExpiredStatuses();
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 280) return res.status(400).json({ ok: false, error: 'Caption 280 akshar se chhota rakho.' });
  const dataUrl = String((req.body && req.body.media) || '');
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match || !STATUS_MEDIA_TYPES[match[1]]) {
    return res.status(400).json({ ok: false, error: 'Status me sirf photo (JPEG/PNG/WebP) ya video (MP4/WebM/MOV) chalega.' });
  }
  const mime = match[1];
  const meta = STATUS_MEDIA_TYPES[mime];
  let bytes;
  try { bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50) {
    return res.status(400).json({ ok: false, error: 'Ye file sahi nahi lag rahi. Dusri photo/video chuno.' });
  }
  const maxBytes = meta.type === 'video' ? STATUS_VIDEO_MAX : STATUS_IMAGE_MAX;
  if (bytes.length > maxBytes) {
    return res.status(413).json({
      ok: false,
      error: meta.type === 'video'
        ? 'Video bahut bada hai. 10 MB se chhota, 30 second tak ka video chuno.'
        : 'Photo bahut badi hai. 2 MB se chhoti photo chuno.',
    });
  }
  const signatures = {
    'image/jpeg': bytes[0] === 0xff && bytes[1] === 0xd8,
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
    'video/mp4': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/quicktime': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/webm': bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
  };
  if (!signatures[mime]) {
    return res.status(400).json({ ok: false, error: 'Ye asal photo/video nahi lag raha. Dusri file chuno.' });
  }
  let duration = null;
  if (meta.type === 'video') {
    duration = Number(req.body && req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
    if (duration !== null && duration > STATUS_VIDEO_MAX_SECONDS + 0.5) {
      return res.status(400).json({ ok: false, error: 'Video 30 second se lamba hai. Chhota video chuno.' });
    }
  }
  const fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
  const filePath = path.join(STATUS_MEDIA_DIR, fileName);
  try {
    fs.writeFileSync(filePath, bytes);
  } catch {
    return res.status(500).json({ ok: false, error: 'Status save nahi ho paya. Dobara try karo.' });
  }
  const t = now();
  try {
    const info = db.prepare(
      `INSERT INTO statuses
         (user_id, body, type, media_mime, media_path, media_size, duration_seconds, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.user.id, caption, meta.type, mime, fileName, bytes.length, duration, t, t + STATUS_TTL_MS);
    const row = getStatusRow(Number(info.lastInsertRowid));
    res.json({ ok: true, status: statusView(row, req.user.id), message: 'Status lag gaya.' });
  } catch (e) {
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }
    throw e;
  }
});
app.get('/api/status', requireAuth, requireProfile, (req, res) => {
  cleanupExpiredStatuses();
  const t = now();
  const rows = db.prepare(
    `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified,
       sv.viewed_at AS seen_at,
       (SELECT COUNT(*) FROM status_views v WHERE v.status_id = s.id) AS view_count
     FROM statuses s JOIN users u ON u.id = s.user_id
     LEFT JOIN status_views sv ON sv.status_id = s.id AND sv.viewer_id = ?
     WHERE s.expires_at > ? AND (s.user_id = ? OR (
       u.suspended = 0
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = s.user_id)
         OR (b.blocker_id = s.user_id AND b.blocked_id = ?))))
     ORDER BY s.created_at ASC LIMIT 500`
  ).all(req.user.id, t, req.user.id, req.user.id, req.user.id);
  res.json({ ok: true, statuses: rows.map((s) => statusView(s, req.user.id)) });
});
app.get('/api/statuses/:id/media', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !row.media_path || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status nahi mila.' });
  }
  const filePath = path.join(STATUS_MEDIA_DIR, path.basename(row.media_path));
  if (!fs.existsSync(filePath)) return res.status(404).json({ ok: false, error: 'Status media nahi mila.' });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Disposition', 'inline');
  res.type(row.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.post('/api/statuses/:id/view', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status nahi mila.' });
  }
  if (row.user_id !== req.user.id) {
    db.prepare(
      'INSERT OR IGNORE INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)'
    ).run(row.id, req.user.id, now());
  }
  const viewCount = db.prepare('SELECT COUNT(*) AS c FROM status_views WHERE status_id = ?').get(row.id).c;
  res.json({ ok: true, seen: true, viewCount });
});
app.post('/api/statuses/:id/reply', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || row.user_id === req.user.id || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status nahi mila.' });
  }
  const text = validateBody(req.body && req.body.body);
  if (!text) return res.status(400).json({ ok: false, error: 'Reply khaali ya bahut lamba hai.' });
  const label = row.type === 'image' ? 'photo status' : row.type === 'video' ? 'video status' : 'status';
  const quoted = row.body ? ` "${row.body.slice(0, 120)}"` : '';
  const body = validateBody(`Status par reply (${label}${quoted}): ${text}`);
  const chat = findOrCreateDm(req.user.id, row.user_id);
  const m = insertMessage(chat.id, req.user.id, body);
  broadcastMessage(m);
  for (const uid of [req.user.id, row.user_id]) {
    emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
  }
  db.prepare(
    'INSERT OR IGNORE INTO status_views (status_id, viewer_id, viewed_at) VALUES (?, ?, ?)'
  ).run(row.id, req.user.id, now());
  res.json({ ok: true, chatId: chat.id, message: messageView(m, req.user.id) });
});
app.delete('/api/statuses/:id', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || row.user_id !== req.user.id) {
    return res.status(404).json({ ok: false, error: 'Status nahi mila.' });
  }
  deleteStatusFile(row);
  db.prepare('DELETE FROM statuses WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Status hat gaya.' });
});

// ---------------------------------------------------------------- calls
app.get('/api/calls', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT c.*,
       CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END AS other_id
     FROM calls c
     WHERE c.caller_id = ? OR c.callee_id = ?
     ORDER BY c.id DESC LIMIT 100`
  ).all(req.user.id, req.user.id, req.user.id);
  res.json({
    ok: true,
    calls: rows.map((c) => {
      const other = db.prepare('SELECT * FROM users WHERE id = ?').get(c.other_id);
      return {
        id: c.id,
        kind: c.kind,
        status: c.status,
        direction: c.caller_id === req.user.id ? 'outgoing' : 'incoming',
        startedAt: c.started_at,
        answeredAt: c.answered_at,
        endedAt: c.ended_at,
        durationSeconds: c.duration_seconds,
        other: other ? {
          ...publicUser(other),
          online: presence.has(other.id) && presence.get(other.id).size > 0,
        } : null,
      };
    }),
  });
});



// ---------------------------------------------------------------- social (posts/feed/follow)
// Instagram-jaisa social layer, reels nahi. Post/status public hain logged-in
// users ke liye; block either-way aur suspended author har jagah band hai.
const POST_IMAGE_MAX = 5 * 1024 * 1024;
const POST_VIDEO_MAX = 20 * 1024 * 1024;
const POST_VIDEO_MAX_SECONDS = 60;
const postLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Bahut zyada post ho gaya. Ek ghante baad try karo.' },
});
const socialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 300, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Bahut tez ho raha hai. Thodi der ruk kar try karo.' },
});
function notify(userId, actorId, type, postId, commentId, body) {
  if (!userId || userId === actorId) return;
  try {
    const info = db.prepare(
      'INSERT INTO notifications (user_id, actor_id, type, post_id, comment_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(userId, actorId, type, postId || null, commentId || null, String(body || '').slice(0, 300), now());
    const row = getNotificationRow(Number(info.lastInsertRowid));
    if (row) emitToUser(userId, 'notification:new', { notification: notificationView(row) });
  } catch (e) { console.error('notify fail', e); }
}
function getNotificationRow(id) {
  return db.prepare(
    `SELECT n.*, u.name AS actor_name, u.username AS actor_username,
       u.avatar, u.avatar_updated_at, u.verified AS actor_verified
     FROM notifications n LEFT JOIN users u ON u.id = n.actor_id WHERE n.id = ?`
  ).get(id);
}
function notificationView(n) {
  return {
    id: n.id, type: n.type, postId: n.post_id, commentId: n.comment_id,
    body: n.body, read: !!n.is_read, createdAt: n.created_at,
    actor: n.actor_id ? {
      id: n.actor_id, name: n.actor_name, username: n.actor_username,
      avatar: avatarUrl(n), verified: !!n.actor_verified,
    } : null,
  };
}
function isFollowing(a, b) {
  return !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?').get(a, b);
}
function followCounts(userId) {
  return {
    followers: db.prepare('SELECT COUNT(*) AS c FROM follows WHERE following_id=?').get(userId).c,
    following: db.prepare('SELECT COUNT(*) AS c FROM follows WHERE follower_id=?').get(userId).c,
    posts: db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id=?').get(userId).c,
  };
}
function getPostRow(id) {
  return db.prepare(
    `SELECT p.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.suspended
     FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`
  ).get(id);
}
function postVisibleTo(post, userId) {
  if (!post) return false;
  if (post.user_id === userId) return true;
  if (post.suspended) return false;
  if (isBlockedEither(userId, post.user_id)) return false;
  return true;
}
function postView(p, userId) {
  const likes = db.prepare('SELECT COUNT(*) AS c FROM post_likes WHERE post_id=?').get(p.id).c;
  const comments = db.prepare('SELECT COUNT(*) AS c FROM post_comments WHERE post_id=?').get(p.id).c;
  return {
    id: p.id, type: p.type, caption: p.caption || '',
    mediaUrl: p.media_path ? `/api/posts/${p.id}/media` : null,
    mediaMime: p.media_mime || null,
    durationSeconds: p.duration_seconds || null,
    createdAt: p.created_at,
    author: {
      id: p.user_id, name: p.name, username: p.username,
      avatar: avatarUrl(p), verified: !!p.verified,
    },
    mine: p.user_id === userId,
    likeCount: likes, commentCount: comments,
    liked: !!db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(p.id, userId),
    saved: !!db.prepare('SELECT 1 FROM saved_posts WHERE post_id=? AND user_id=?').get(p.id, userId),
    authorFollowing: p.user_id !== userId && isFollowing(userId, p.user_id),
  };
}
function deletePostFile(row) {
  if (!row || !row.media_path) return;
  try { fs.unlinkSync(path.join(POSTS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* gayab */ }
}
const POST_SELECT = `SELECT p.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.suspended
  FROM posts p JOIN users u ON u.id = p.user_id`;
const POST_VISIBLE_SQL = `(p.user_id = ? OR (u.suspended = 0 AND NOT EXISTS (
  SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.user_id)
  OR (b.blocker_id = p.user_id AND b.blocked_id = ?))))`;

app.post('/api/posts', requireAuth, requireProfile, postLimiter, (req, res) => {
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 2200) return res.status(400).json({ ok: false, error: 'Caption 2200 akshar se chhota rakho.' });
  const media = req.body && req.body.media;
  if (!media) {
    if (!caption) return res.status(400).json({ ok: false, error: 'Post me kuch likho ya photo/video lagao.' });
    const info = db.prepare(
      "INSERT INTO posts (user_id, type, caption, created_at) VALUES (?, 'text', ?, ?)"
    ).run(req.user.id, caption, now());
    return res.json({ ok: true, post: postView(getPostRow(Number(info.lastInsertRowid)), req.user.id), message: 'Post lag gaya.' });
  }
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(media));
  if (!match || !STATUS_MEDIA_TYPES[match[1]]) {
    return res.status(400).json({ ok: false, error: 'Post me sirf photo (JPEG/PNG/WebP) ya video (MP4/WebM/MOV) chalega.' });
  }
  const mime = match[1];
  const meta = STATUS_MEDIA_TYPES[mime];
  let bytes;
  try { bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50) {
    return res.status(400).json({ ok: false, error: 'Ye file sahi nahi lag rahi. Dusri photo/video chuno.' });
  }
  const maxBytes = meta.type === 'video' ? POST_VIDEO_MAX : POST_IMAGE_MAX;
  if (bytes.length > maxBytes) {
    return res.status(413).json({
      ok: false,
      error: meta.type === 'video'
        ? 'Video bahut bada hai. 20 MB se chhota, 60 second tak ka video chuno.'
        : 'Photo bahut badi hai. 5 MB se chhoti photo chuno.',
    });
  }
  const signatures = {
    'image/jpeg': bytes[0] === 0xff && bytes[1] === 0xd8,
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
    'video/mp4': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/quicktime': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/webm': bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
  };
  if (!signatures[mime]) {
    return res.status(400).json({ ok: false, error: 'Ye asal photo/video nahi lag raha. Dusri file chuno.' });
  }
  let duration = null;
  if (meta.type === 'video') {
    duration = Number(req.body && req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
    if (duration !== null && duration > POST_VIDEO_MAX_SECONDS + 0.5) {
      return res.status(400).json({ ok: false, error: 'Video 60 second se lamba hai. Chhota video chuno.' });
    }
  }
  const fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
  const filePath = path.join(POSTS_MEDIA_DIR, fileName);
  try { fs.writeFileSync(filePath, bytes); } catch {
    return res.status(500).json({ ok: false, error: 'Post save nahi ho paya. Dobara try karo.' });
  }
  try {
    const info = db.prepare(
      `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, duration_seconds, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.user.id, meta.type, caption, mime, fileName, bytes.length, duration, now());
    const post = postView(getPostRow(Number(info.lastInsertRowid)), req.user.id);
    // Followers ko live batao (feed refresh ke liye), notification nahi bhejhte har post par
    for (const f of db.prepare('SELECT follower_id FROM follows WHERE following_id = ?').all(req.user.id)) {
      emitToUser(f.follower_id, 'post:new', { postId: post.id, username: req.user.username });
    }
    res.json({ ok: true, post, message: 'Post lag gaya.' });
  } catch (e) {
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }
    throw e;
  }
});

app.get('/api/feed', requireAuth, requireProfile, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  // Pehle apne + follow kiye hue logon ke post, phir explore mix (baaki sab).
  const rows = db.prepare(
    `${POST_SELECT} WHERE ${POST_VISIBLE_SQL}
     ORDER BY (p.user_id = ? OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)) DESC,
       p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`
  ).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, limit, offset);
  res.json({ ok: true, posts: rows.map((p) => postView(p, req.user.id)), hasMore: rows.length === limit });
});
app.get('/api/explore', requireAuth, requireProfile, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 60);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `${POST_SELECT} WHERE ${POST_VISIBLE_SQL}
       ${q ? "AND (lower(p.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\')" : ''}
     ORDER BY ((SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) * 2
       + (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id)) DESC,
       p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`
  ).all(req.user.id, req.user.id, req.user.id, ...(q ? [like, like, like] : []), limit, offset);
  res.json({ ok: true, posts: rows.map((p) => postView(p, req.user.id)), hasMore: rows.length === limit });
});
app.get('/api/me/saved', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `${POST_SELECT} JOIN saved_posts sp ON sp.post_id = p.id AND sp.user_id = ?
     WHERE ${POST_VISIBLE_SQL} ORDER BY sp.created_at DESC LIMIT 100`
  ).all(req.user.id, req.user.id, req.user.id, req.user.id);
  res.json({ ok: true, posts: rows.map((p) => postView(p, req.user.id)) });
});
app.get('/api/posts/:id', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  res.json({ ok: true, post: postView(row, req.user.id) });
});
app.get('/api/posts/:id/media', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row || !row.media_path || !postVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  }
  const filePath = path.join(POSTS_MEDIA_DIR, path.basename(row.media_path));
  if (!fs.existsSync(filePath)) return res.status(404).json({ ok: false, error: 'Post media nahi mila.' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(row.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.delete('/api/posts/:id', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  deletePostFile(row);
  db.prepare('DELETE FROM posts WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Post hat gaya.' });
});
app.post('/api/posts/:id/like', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  const existing = db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(row.id, req.user.id);
  let liked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, req.user.id, now());
    liked = true;
    notify(row.user_id, req.user.id, 'like', row.id, null, 'ne tumhari post like ki');
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM post_likes WHERE post_id=?').get(row.id).c;
  res.json({ ok: true, liked, likeCount });
});
app.post('/api/posts/:id/save', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  const existing = db.prepare('SELECT 1 FROM saved_posts WHERE post_id=? AND user_id=?').get(row.id, req.user.id);
  if (existing) db.prepare('DELETE FROM saved_posts WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
  else db.prepare('INSERT INTO saved_posts (post_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, req.user.id, now());
  res.json({ ok: true, saved: !existing, message: existing ? 'Save hat gaya.' : 'Post save ho gaya.' });
});
function commentView(c, userId) {
  return {
    id: c.id, postId: c.post_id, body: c.body, createdAt: c.created_at,
    author: {
      id: c.user_id, name: c.name, username: c.username,
      avatar: avatarUrl(c), verified: !!c.verified,
    },
    mine: c.user_id === userId,
    likeCount: db.prepare('SELECT COUNT(*) AS c FROM comment_likes WHERE comment_id=?').get(c.id).c,
    liked: !!db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(c.id, userId),
  };
}
const COMMENT_SELECT = `SELECT c.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified
  FROM post_comments c JOIN users u ON u.id = c.user_id`;
app.get('/api/posts/:id/comments', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  const rows = db.prepare(
    `${COMMENT_SELECT} WHERE c.post_id = ?
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = c.user_id)
         OR (b.blocker_id = c.user_id AND b.blocked_id = ?))
     ORDER BY c.id ASC LIMIT 200`
  ).all(row.id, req.user.id, req.user.id);
  res.json({ ok: true, comments: rows.map((c) => commentView(c, req.user.id)) });
});
app.post('/api/posts/:id/comments', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 1000) return res.status(400).json({ ok: false, error: 'Comment 1-1000 akshar ka rakho.' });
  const info = db.prepare(
    'INSERT INTO post_comments (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'
  ).run(row.id, req.user.id, body, now());
  const comment = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(Number(info.lastInsertRowid));
  notify(row.user_id, req.user.id, 'comment', row.id, comment.id, `ne comment kiya: ${body.slice(0, 120)}`);
  const commentCount = db.prepare('SELECT COUNT(*) AS c FROM post_comments WHERE post_id=?').get(row.id).c;
  res.json({ ok: true, comment: commentView(comment, req.user.id), commentCount });
});
app.delete('/api/comments/:id', requireAuth, requireProfile, (req, res) => {
  const comment = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(Number(req.params.id));
  if (!comment) return res.status(404).json({ ok: false, error: 'Comment nahi mila.' });
  const post = getPostRow(comment.post_id);
  if (comment.user_id !== req.user.id && (!post || post.user_id !== req.user.id)) {
    return res.status(403).json({ ok: false, error: 'Ye comment tum nahi hata sakte.' });
  }
  db.prepare('DELETE FROM post_comments WHERE id = ?').run(comment.id);
  res.json({ ok: true, message: 'Comment hat gaya.' });
});
app.post('/api/comments/:id/like', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const comment = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(Number(req.params.id));
  if (!comment) return res.status(404).json({ ok: false, error: 'Comment nahi mila.' });
  const post = getPostRow(comment.post_id);
  if (!postVisibleTo(post, req.user.id) || isBlockedEither(req.user.id, comment.user_id)) {
    return res.status(404).json({ ok: false, error: 'Comment nahi mila.' });
  }
  const existing = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(comment.id, req.user.id);
  if (existing) db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?').run(comment.id, req.user.id);
  else {
    db.prepare('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)').run(comment.id, req.user.id, now());
    notify(comment.user_id, req.user.id, 'comment_like', comment.post_id, comment.id, 'ne tumhara comment like kiya');
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM comment_likes WHERE comment_id=?').get(comment.id).c;
  res.json({ ok: true, liked: !existing, likeCount });
});
app.post('/api/posts/:id/report', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id) || row.user_id === req.user.id) {
    return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  }
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Report ki wajah likho.' });
  db.prepare('INSERT INTO reports (reporter_id, reported_id, reason, post_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, row.user_id, reason, row.id, now());
  res.json({ ok: true, message: 'Report mil gayi. Dhanyavaad.' });
});
app.post('/api/posts/:id/share', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'Is @username wala user nahi mila.' });
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'Is user ko post nahi bhej sakte.' });
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const link = `${proto}://${req.get('host')}/?p=${row.id}`;
  const captionBit = row.caption ? ` "${row.caption.slice(0, 100)}"` : '';
  const chat = findOrCreateDm(req.user.id, target.id);
  const m = insertMessage(chat.id, req.user.id, `Post bheja (@${row.username} ka${captionBit}): ${link}`);
  broadcastMessage(m);
  for (const uid of [req.user.id, target.id]) emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
  res.json({ ok: true, chatId: chat.id, message: `@${target.username} ko post bhej diya.` });
});

// follow / profile
app.post('/api/users/:username/follow', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'Is user ko follow nahi kar sakte.' });
  }
  const info = db.prepare(
    'INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)'
  ).run(req.user.id, target.id, now());
  if (info.changes > 0) notify(target.id, req.user.id, 'follow', null, null, 'ne tumhe follow kiya');
  const fc = followCounts(target.id);
  res.json({ ok: true, following: true, followers: fc.followers, followingCount: fc.following, posts: fc.posts });
});
app.delete('/api/users/:username/follow', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  db.prepare('DELETE FROM follows WHERE follower_id=? AND following_id=?').run(req.user.id, target.id);
  const fc = followCounts(target.id);
  res.json({ ok: true, following: false, followers: fc.followers, followingCount: fc.following, posts: fc.posts });
});
app.get('/api/users/:username/profile', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || !target.name) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  const mine = target.id === req.user.id;
  if (!mine && (target.suspended || isBlockedEither(req.user.id, target.id))) {
    return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  }
  const posts = db.prepare(
    `${POST_SELECT} WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT 100`
  ).all(target.id);
  res.json({
    ok: true,
    profile: {
      ...publicUser(target),
      online: presence.has(target.id) && presence.get(target.id).size > 0,
      mine,
      isFollowing: !mine && isFollowing(req.user.id, target.id),
      followsMe: !mine && isFollowing(target.id, req.user.id),
      ...followCounts(target.id),
      postsCount: followCounts(target.id).posts,
    },
    posts: posts.map((p) => postView(p, req.user.id)),
  });
});
function followList(kind) {
  return (req, res) => {
    const target = findUserByUsername(req.params.username);
    if (!target || !target.name) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
    if (target.id !== req.user.id && (target.suspended || isBlockedEither(req.user.id, target.id))) {
      return res.status(404).json({ ok: false, error: 'User nahi mila.' });
    }
    const joinCol = kind === 'followers' ? 'f.follower_id' : 'f.following_id';
    const whereCol = kind === 'followers' ? 'f.following_id' : 'f.follower_id';
    const rows = db.prepare(
      `SELECT u.* FROM follows f JOIN users u ON u.id = ${joinCol}
       WHERE ${whereCol} = ? AND u.suspended = 0 AND u.username IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
           (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?))
       ORDER BY f.created_at DESC LIMIT 200`
    ).all(target.id, req.user.id, req.user.id);
    res.json({
      ok: true,
      users: rows.map((u) => ({
        ...publicUser(u),
        online: presence.has(u.id) && presence.get(u.id).size > 0,
        mine: u.id === req.user.id,
        isFollowing: u.id !== req.user.id && isFollowing(req.user.id, u.id),
      })),
    });
  };
}
app.get('/api/users/:username/followers', requireAuth, requireProfile, followList('followers'));
app.get('/api/users/:username/following', requireAuth, requireProfile, followList('following'));

// notifications
app.get('/api/notifications', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT n.*, u.name AS actor_name, u.username AS actor_username,
       u.avatar, u.avatar_updated_at, u.verified AS actor_verified
     FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 100`
  ).all(req.user.id);
  const unread = db.prepare(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND is_read=0'
  ).get(req.user.id).c;
  res.json({ ok: true, notifications: rows.map(notificationView), unread });
});
app.post('/api/notifications/read', requireAuth, requireProfile, (req, res) => {
  const ids = Array.isArray(req.body && req.body.ids)
    ? req.body.ids.map(Number).filter(Number.isInteger).slice(0, 100) : [];
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    db.prepare(`UPDATE notifications SET is_read=1 WHERE user_id=? AND id IN (${marks})`)
      .run(req.user.id, ...ids);
  } else {
    db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(req.user.id);
  }
  res.json({ ok: true });
});


// ---------------------------------------------------------------- feedback + announcements (user)
const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Bahut zyada feedback bhej diya. Ek ghante baad try karo.' },
});
const FEEDBACK_CATEGORIES = ['bug', 'feature', 'account', 'other'];
app.post('/api/feedback', requireAuth, requireProfile, feedbackLimiter, (req, res) => {
  const category = FEEDBACK_CATEGORIES.includes(req.body && req.body.category) ? req.body.category : 'other';
  const message = String((req.body && req.body.message) || '').trim();
  if (message.length < 3 || message.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Feedback 3 se 1000 akshar me likho.' });
  }
  const t = now();
  const info = db.prepare(
    "INSERT INTO feedback (user_id, category, message, status, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?)"
  ).run(req.user.id, category, message, t, t);
  res.json({ ok: true, id: Number(info.lastInsertRowid), message: 'Feedback mil gaya, dhanyavaad! Admin jald dekhega.' });
});
app.get('/api/announcements', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT id, title, body, created_at, expires_at FROM announcements
     WHERE active = 1 AND (expires_at IS NULL OR expires_at > ?)
     ORDER BY id DESC LIMIT 5`
  ).all(now());
  res.json({
    ok: true,
    announcements: rows.map((a) => ({
      id: a.id, title: a.title, body: a.body, createdAt: a.created_at, expiresAt: a.expires_at,
    })),
  });
});

// ---------------------------------------------------------------- admin panel
// Sirf ADMIN_EMAIL wala account. Har endpoint server par check hota hai;
// non-admin ko koi data nahi milta. Upar wale /api/admin/setup* routes
// one-time key setup ke hain, unse koi takraav nahi hai.
function adminUserView(u) {
  return {
    id: u.id, name: u.name, username: u.username, email: u.email,
    avatar: avatarUrl(u), verified: !!u.verified, suspended: !!u.suspended,
    suspendedAt: u.suspended_at, isAdmin: isAdminUser(u),
    profileComplete: !!(u.name && u.username),
    createdAt: u.created_at, lastSeenAt: u.last_seen_at,
    online: presence.has(u.id) && presence.get(u.id).size > 0,
  };
}
function istDayStart(t) {
  const IST = 5.5 * 3600 * 1000;
  return Math.floor((t + IST) / 86400000) * 86400000 - IST;
}
app.get('/api/admin/stats', requireAuth, requireAdmin, (req, res) => {
  const t = now();
  const dayStart = istDayStart(t);
  const count = (sql, ...args) => db.prepare(sql).get(...args).c;
  const recent = db.prepare('SELECT * FROM users ORDER BY created_at DESC, id DESC LIMIT 10').all();
  res.json({
    ok: true,
    admin: { name: req.user.name, username: req.user.username, email: req.user.email },
    stats: {
      totalUsers: count('SELECT COUNT(*) AS c FROM users'),
      newToday: count('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?', dayStart),
      new7d: count('SELECT COUNT(*) AS c FROM users WHERE created_at >= ?', t - 7 * 86400000),
      totalChats: count('SELECT COUNT(*) AS c FROM chats'),
      groups: count("SELECT COUNT(*) AS c FROM chats WHERE type = 'group'"),
      messagesToday: count("SELECT COUNT(*) AS c FROM messages WHERE created_at >= ? AND type = 'text'", dayStart),
      statusesActive: count('SELECT COUNT(*) AS c FROM statuses WHERE expires_at > ?', t),
      totalPosts: count('SELECT COUNT(*) AS c FROM posts'),
      postsToday: count('SELECT COUNT(*) AS c FROM posts WHERE created_at >= ?', dayStart),
      totalFollows: count('SELECT COUNT(*) AS c FROM follows'),
      callsToday: count('SELECT COUNT(*) AS c FROM calls WHERE started_at >= ?', dayStart),
      reportsPending: count("SELECT COUNT(*) AS c FROM reports WHERE status = 'pending'"),
      feedbackNew: count("SELECT COUNT(*) AS c FROM feedback WHERE status = 'new'"),
      suspendedUsers: count('SELECT COUNT(*) AS c FROM users WHERE suspended = 1'),
      verifiedUsers: count('SELECT COUNT(*) AS c FROM users WHERE verified = 1'),
      onlineNow: [...presence.values()].filter((set) => set.size > 0).length,
    },
    recentSignups: recent.map(adminUserView),
  });
});
app.get('/api/admin/users', requireAuth, requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = q
    ? db.prepare(
      `SELECT * FROM users WHERE lower(COALESCE(name,'')) LIKE ? ESCAPE '\\'
         OR lower(COALESCE(username,'')) LIKE ? ESCAPE '\\'
         OR lower(email) LIKE ? ESCAPE '\\'
       ORDER BY created_at DESC LIMIT ?`).all(like, like, like, limit)
    : db.prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT ?').all(limit);
  res.json({ ok: true, users: rows.map(adminUserView) });
});
app.patch('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  const body = req.body || {};
  const changes = [];
  if (body.verified !== undefined) {
    db.prepare('UPDATE users SET verified = ? WHERE id = ?').run(body.verified ? 1 : 0, target.id);
    changes.push(body.verified ? 'Blue tick diya' : 'Blue tick hataya');
    auditAdmin(req, body.verified ? 'user.verify' : 'user.unverify', 'user', target.id,
      `@${target.username || target.email}`);
  }
  if (body.suspended !== undefined) {
    if (isAdminUser(target)) {
      return res.status(400).json({ ok: false, error: 'Admin account suspend nahi ho sakta.' });
    }
    if (body.suspended) {
      db.prepare('UPDATE users SET suspended = 1, suspended_at = ? WHERE id = ?').run(now(), target.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
      const set = presence.get(target.id);
      if (set) {
        for (const sid of [...set]) {
          const sock = io.sockets.sockets.get(sid);
          if (sock) sock.disconnect(true);
        }
      }
      changes.push('Account suspend kiya');
      auditAdmin(req, 'user.suspend', 'user', target.id, `@${target.username || target.email}`);
    } else {
      db.prepare('UPDATE users SET suspended = 0, suspended_at = NULL WHERE id = ?').run(target.id);
      changes.push('Suspend hataya');
      auditAdmin(req, 'user.unsuspend', 'user', target.id, `@${target.username || target.email}`);
    }
  }
  if (!changes.length) return res.status(400).json({ ok: false, error: 'Koi badlav nahi bheja gaya.' });
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
  res.json({ ok: true, user: adminUserView(fresh), message: changes.join(', ') + '.' });
});
app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target) return res.status(404).json({ ok: false, error: 'User nahi mila.' });
  if (isAdminUser(target)) {
    return res.status(400).json({ ok: false, error: 'Admin account delete nahi ho sakta.' });
  }
  for (const row of db.prepare('SELECT media_path FROM statuses WHERE user_id = ? AND media_path IS NOT NULL').all(target.id)) {
    try { fs.unlinkSync(path.join(STATUS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* gayab */ }
  }
  for (const row of db.prepare('SELECT media_path FROM posts WHERE user_id = ? AND media_path IS NOT NULL').all(target.id)) {
    try { fs.unlinkSync(path.join(POSTS_MEDIA_DIR, path.basename(row.media_path))); } catch { /* gayab */ }
  }
  const set = presence.get(target.id);
  if (set) {
    for (const sid of [...set]) {
      const sock = io.sockets.sockets.get(sid);
      if (sock) sock.disconnect(true);
    }
  }
  db.prepare('DELETE FROM messages WHERE sender_id = ?').run(target.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
  auditAdmin(req, 'user.delete', 'user', target.id, `@${target.username || target.email} (${target.email})`);
  res.json({ ok: true, message: 'User aur uska data delete ho gaya.' });
});
app.get('/api/admin/reports', requireAuth, requireAdmin, (req, res) => {
  const status = ['pending', 'resolved', 'dismissed'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(
    `SELECT r.*,
       ru.name AS reporter_name, ru.username AS reporter_username,
       tu.name AS reported_name, tu.username AS reported_username,
       tu.email AS reported_email, tu.verified AS reported_verified,
       tu.suspended AS reported_suspended,
       po.caption AS post_caption, po.type AS post_type
     FROM reports r
     LEFT JOIN posts po ON po.id = r.post_id
     JOIN users ru ON ru.id = r.reporter_id
     JOIN users tu ON tu.id = r.reported_id
     ${status ? 'WHERE r.status = ?' : ''}
     ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT 100`
  ).all(...(status ? [status] : []));
  res.json({
    ok: true,
    reports: rows.map((r) => ({
      id: r.id, reason: r.reason, status: r.status, createdAt: r.created_at,
      resolvedAt: r.resolved_at,
      post: r.post_id ? { id: r.post_id, type: r.post_type, caption: r.post_caption || '' } : null,
      reporter: { id: r.reporter_id, name: r.reporter_name, username: r.reporter_username },
      reported: {
        id: r.reported_id, name: r.reported_name, username: r.reported_username,
        email: r.reported_email, verified: !!r.reported_verified, suspended: !!r.reported_suspended,
      },
    })),
  });
});
app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, (req, res) => {
  const status = req.body && req.body.status;
  if (!['pending', 'resolved', 'dismissed'].includes(status)) {
    return res.status(400).json({ ok: false, error: 'Sahi status bhejo.' });
  }
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Report nahi mili.' });
  db.prepare('UPDATE reports SET status = ?, resolved_at = ? WHERE id = ?')
    .run(status, status === 'pending' ? null : now(), row.id);
  auditAdmin(req, `report.${status}`, 'report', row.id, `reported user #${row.reported_id}`);
  res.json({ ok: true, message: status === 'resolved' ? 'Report resolve ho gayi.' : status === 'dismissed' ? 'Report dismiss ho gayi.' : 'Report pending me aa gayi.' });
});
app.get('/api/admin/feedback', requireAuth, requireAdmin, (req, res) => {
  const status = ['new', 'read', 'resolved'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(
    `SELECT f.*, u.name, u.username, u.email, u.verified
     FROM feedback f JOIN users u ON u.id = f.user_id
     ${status ? 'WHERE f.status = ?' : ''}
     ORDER BY (f.status = 'new') DESC, f.id DESC LIMIT 100`
  ).all(...(status ? [status] : []));
  res.json({
    ok: true,
    feedback: rows.map((f) => ({
      id: f.id, category: f.category, message: f.message, status: f.status,
      adminReply: f.admin_reply, createdAt: f.created_at, updatedAt: f.updated_at,
      user: { id: f.user_id, name: f.name, username: f.username, email: f.email, verified: !!f.verified },
    })),
  });
});
app.patch('/api/admin/feedback/:id', requireAuth, requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Feedback nahi mila.' });
  const body = req.body || {};
  let status = row.status;
  if (body.status !== undefined) {
    if (!['new', 'read', 'resolved'].includes(body.status)) {
      return res.status(400).json({ ok: false, error: 'Sahi status bhejo.' });
    }
    status = body.status;
  }
  const reply = body.reply !== undefined ? String(body.reply).trim() : '';
  if (reply.length > 1000) return res.status(400).json({ ok: false, error: 'Reply 1000 akshar se chhota rakho.' });
  if (reply) {
    if (!req.user.name || !req.user.username) {
      return res.status(403).json({ ok: false, error: 'Reply bhejne ke liye pehle app me apna naam aur @username banao.' });
    }
    if (row.user_id === req.user.id) {
      return res.status(400).json({ ok: false, error: 'Apne hi feedback par reply ki zaroorat nahi.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    if (!target || target.suspended) {
      return res.status(400).json({ ok: false, error: 'Ye user ab reply nahi le sakta (band/delete).' });
    }
    const chat = findOrCreateDm(req.user.id, row.user_id);
    const m = insertMessage(chat.id, req.user.id, `OpenTalk Team: ${reply}`);
    broadcastMessage(m);
    for (const uid of [req.user.id, row.user_id]) {
      emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
    }
    if (status === 'new') status = 'read';
  }
  db.prepare('UPDATE feedback SET status = ?, admin_reply = COALESCE(?, admin_reply), updated_at = ? WHERE id = ?')
    .run(status, reply || null, now(), row.id);
  auditAdmin(req, reply ? 'feedback.reply' : `feedback.${status}`, 'feedback', row.id,
    reply ? reply.slice(0, 120) : '');
  res.json({ ok: true, message: reply ? 'Reply user ki chat me bhej diya.' : 'Feedback update ho gaya.' });
});
app.get('/api/admin/announcements', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM announcements ORDER BY id DESC LIMIT 50').all();
  res.json({
    ok: true,
    announcements: rows.map((a) => ({
      id: a.id, title: a.title, body: a.body, active: !!a.active,
      createdAt: a.created_at, expiresAt: a.expires_at,
    })),
  });
});
app.post('/api/admin/announcements', requireAuth, requireAdmin, (req, res) => {
  const title = String((req.body && req.body.title) || '').trim();
  const body = String((req.body && req.body.body) || '').trim();
  if (title.length < 1 || title.length > 80) return res.status(400).json({ ok: false, error: 'Title 1-80 akshar ka rakho.' });
  if (body.length < 1 || body.length > 500) return res.status(400).json({ ok: false, error: 'Announcement 1-500 akshar ka rakho.' });
  let expiresAt = null;
  const days = Number(req.body && req.body.expiresInDays);
  if (Number.isFinite(days) && days > 0) expiresAt = now() + Math.min(days, 365) * 86400000;
  const info = db.prepare(
    'INSERT INTO announcements (title, body, active, created_by, created_at, expires_at) VALUES (?, ?, 1, ?, ?, ?)'
  ).run(title, body, req.user.id, now(), expiresAt);
  auditAdmin(req, 'announcement.create', 'announcement', Number(info.lastInsertRowid), title);
  io.emit('announcement:new', { id: Number(info.lastInsertRowid) });
  res.json({ ok: true, id: Number(info.lastInsertRowid), message: 'Announcement sabko dikhne lagega.' });
});
app.patch('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM announcements WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Announcement nahi mila.' });
  const active = req.body && req.body.active ? 1 : 0;
  db.prepare('UPDATE announcements SET active = ? WHERE id = ?').run(active, row.id);
  auditAdmin(req, active ? 'announcement.on' : 'announcement.off', 'announcement', row.id, row.title);
  io.emit('announcement:new', { id: row.id });
  res.json({ ok: true, message: active ? 'Announcement chalu ho gaya.' : 'Announcement band ho gaya.' });
});
app.delete('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM announcements WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Announcement nahi mila.' });
  db.prepare('DELETE FROM announcements WHERE id = ?').run(row.id);
  auditAdmin(req, 'announcement.delete', 'announcement', row.id, row.title);
  io.emit('announcement:new', { id: row.id });
  res.json({ ok: true, message: 'Announcement delete ho gaya.' });
});
app.get('/api/admin/posts', requireAuth, requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `${POST_SELECT}
     ${q ? "WHERE lower(p.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
     ORDER BY p.id DESC LIMIT 100`
  ).all(...(q ? [like, like] : []));
  res.json({
    ok: true,
    posts: rows.map((row) => ({
      ...postView(row, req.user.id),
      authorEmail: db.prepare('SELECT email FROM users WHERE id=?').get(row.user_id)?.email || null,
    })),
  });
});
app.delete('/api/admin/posts/:id', requireAuth, requireAdmin, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Post nahi mila.' });
  deletePostFile(row);
  db.prepare('DELETE FROM posts WHERE id = ?').run(row.id);
  auditAdmin(req, 'post.delete', 'post', row.id, `@${row.username}: ${(row.caption || '').slice(0, 120)}`);
  res.json({ ok: true, message: 'Post delete ho gaya.' });
});
app.get('/api/admin/audit', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM admin_audit ORDER BY id DESC LIMIT 100').all();
  res.json({
    ok: true,
    audit: rows.map((a) => ({
      id: a.id, adminEmail: a.admin_email, action: a.action,
      targetType: a.target_type, targetId: a.target_id, detail: a.detail,
      createdAt: a.created_at,
    })),
  });
});

// ---------------------------------------------------------------- pages
function servePage(file) {
  return (req, res) => {
    let html = fs.readFileSync(path.join(__dirname, 'public', file), 'utf8');
    html = html.replaceAll('{{SUPPORT_EMAIL}}', SUPPORT_EMAIL);
    res.type('html').send(html);
  };
}
app.get('/setup', servePage('setup.html'));
app.get('/admin', servePage('admin.html'));
app.get('/privacy', servePage('privacy.html'));
app.get('/terms', servePage('terms.html'));
app.use(express.static(path.join(__dirname, 'public'), {
  index: 'index.html',
  maxAge: IS_PROD ? '1h' : 0,
  setHeaders(res, filePath) {
    if (/\.(html|css|js)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  },
}));
app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'Ye rasta nahi mila.' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'File bahut badi hai. Status video 10 MB, post video 20 MB se chhota rakho.' });
  }
  console.error(err);
  res.status(500).json({ ok: false, error: 'Server me kuch gadbad ho gayi. Dobara try karo.' });
});

// ---------------------------------------------------------------- sockets
io.use((socket, next) => {
  const user = userFromRequest(socket.request);
  if (!user || !user.name || !user.username) return next(new Error('unauthorized'));
  if (user.suspended && !isAdminUser(user)) return next(new Error('suspended'));
  socket.data.user = user;
  next();
});
io.on('connection', (socket) => {
  const user = socket.data.user;
  if (!presence.has(user.id)) presence.set(user.id, new Set());
  presence.get(user.id).add(socket.id);
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now(), user.id);
  emitPresence(user.id);
  // Reconnect/login par pending ringing call dobara bhejo (45s window ke andar).
  {
    const pending = activeCalls.get(user.id);
    if (pending && pending.state === 'ringing' && pending.callerId !== user.id &&
        pending.offerSdp && now() - pending.startedAt < 45000) {
      clearTimeout(callGraceTimers.get(pending.callId));
      callGraceTimers.delete(pending.callId);
      socket.emit('call:invite', {
        callId: pending.callId, kind: pending.kind, sdp: pending.offerSdp, redelivered: true,
        from: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(pending.callerId)),
      });
    }
  }

  socket.on('message:send', (payload, ack) => {
    const chatId = Number(payload && payload.chatId);
    const body = validateBody(payload && payload.body);
    const reply = (obj) => { if (typeof ack === 'function') ack(obj); };
    if (!body) return reply({ ok: false, error: 'Message khaali ya bahut lamba hai.' });
    const check = canSend(chatId, user.id);
    if (!check.ok) return reply({ ok: false, error: check.error });
    const m = insertMessage(chatId, user.id, body);
    broadcastMessage(m);
    reply({ ok: true, message: messageView(m, user.id) });
  });

  socket.on('typing', (payload) => {
    const chatId = Number(payload && payload.chatId);
    if (!isMember(chatId, user.id)) return;
    for (const uid of chatMembers(chatId)) {
      if (uid !== user.id) {
        emitToUser(uid, 'typing', {
          chatId, userId: user.id, username: user.username,
          isTyping: !!(payload && payload.isTyping),
        });
      }
    }
  });

  socket.on('chat:read', (payload) => {
    const chatId = Number(payload && payload.chatId);
    if (!isMember(chatId, user.id)) return;
    const last = db.prepare('SELECT MAX(id) AS id FROM messages WHERE chat_id=?').get(chatId);
    const upTo = Math.min(Number(payload && payload.messageId) || (last.id || 0), last.id || 0);
    db.prepare('UPDATE chat_members SET last_read_message_id = MAX(last_read_message_id, ?) WHERE chat_id=? AND user_id=?')
      .run(upTo, chatId, user.id);
    const fresh = db.prepare('SELECT read_receipts FROM users WHERE id=?').get(user.id);
    if (fresh && fresh.read_receipts) {
      for (const uid of chatMembers(chatId)) {
        if (uid !== user.id) emitToUser(uid, 'message:read', { chatId, readerId: user.id, upToMessageId: upTo });
      }
    }
  });

  // ---------------------------------------------------------- calling
  // WebRTC signaling sirf relay hota hai; awaaz/video seedha dono phone ke
  // beech jaati hai (STUN). Server koi media nahi dekhta, fake "connected"
  // kabhi nahi bolta — connected sirf browser ka RTCPeerConnection batata hai.
  const ackReply = (ack, obj) => { if (typeof ack === 'function') ack(obj); };
  const validSdp = (sdp, type) => !!(
    sdp && typeof sdp === 'object' && sdp.type === type &&
    typeof sdp.sdp === 'string' && sdp.sdp.length > 0 && sdp.sdp.length <= 65536
  );
  const validCandidate = (c) => {
    if (!c || typeof c !== 'object') return false;
    try {
      if (JSON.stringify(c).length > 4096) return false;
    } catch { return false; }
    return typeof c.candidate === 'string' && c.candidate.length <= 2048;
  };
  const callPeer = () => {
    const call = activeCalls.get(user.id);
    return call && activeCalls.get(call.peerId) &&
      activeCalls.get(call.peerId).callId === call.callId ? call : null;
  };
  function finishCall(call, finalStatus) {
    const t = now();
    const duration = call.answeredAt ? Math.max(0, Math.round((t - call.answeredAt) / 1000)) : 0;
    const status = finalStatus || (call.answeredAt ? 'ended' : 'missed');
    db.prepare(
      'UPDATE calls SET status = ?, ended_at = ?, duration_seconds = ? WHERE id = ?'
    ).run(status, t, duration, call.callId);
    clearTimeout(callGraceTimers.get(call.callId));
    callGraceTimers.delete(call.callId);
    const calleeId = call.callerId === user.id ? call.peerId : user.id;
    insertCallSystemMessage({
      callerId: call.callerId, calleeId, kind: call.kind,
      status, durationSeconds: duration, actorId: user.id,
    });
    activeCalls.delete(call.callerId);
    activeCalls.delete(call.peerId === call.callerId ? user.id : call.peerId);
    // dono taraf se saaf karo, chahe koi bhi khatam kare
    for (const [uid, c] of activeCalls) {
      if (c.callId === call.callId) activeCalls.delete(uid);
    }
    return { status, durationSeconds: duration };
  }

  socket.on('call:invite', (payload, ack) => {
    const toUserId = Number(payload && payload.toUserId);
    const kind = payload && payload.kind;
    if (!Number.isInteger(toUserId) || (kind !== 'audio' && kind !== 'video') ||
        !validSdp(payload && payload.sdp, 'offer')) {
      return ackReply(ack, { ok: false, error: 'Call ki jaankari sahi nahi hai.' });
    }
    if (toUserId === user.id) {
      return ackReply(ack, { ok: false, error: 'Khud ko call nahi kar sakte.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(toUserId);
    if (!target || !target.username) {
      return ackReply(ack, { ok: false, error: 'Ye user nahi mila.' });
    }
    const freshCaller = db.prepare('SELECT suspended FROM users WHERE id = ?').get(user.id);
    if ((freshCaller && freshCaller.suspended && !isAdminUser(user)) || target.suspended) {
      return ackReply(ack, { ok: false, error: 'Ye account band (suspend) hai, call nahi ja sakti.' });
    }
    if (isBlockedEither(user.id, toUserId)) {
      return ackReply(ack, { ok: false, error: 'Is user ko call nahi ja sakti.' });
    }
    if (activeCalls.has(user.id)) {
      return ackReply(ack, { ok: false, error: 'Tum pehle se ek call par ho.' });
    }
    const t = now();
    const info = db.prepare(
      "INSERT INTO calls (caller_id, callee_id, kind, status, started_at) VALUES (?, ?, ?, 'missed', ?)"
    ).run(user.id, toUserId, kind, t);
    const callId = Number(info.lastInsertRowid);
    if (activeCalls.has(toUserId)) {
      db.prepare("UPDATE calls SET status = 'missed', ended_at = ? WHERE id = ?").run(t, callId);
      insertCallSystemMessage({ callerId: user.id, calleeId: toUserId, kind, status: 'missed', durationSeconds: 0, actorId: user.id });
      socket.emit('call:busy', { fromUserId: toUserId, callId, reason: 'busy' });
      return ackReply(ack, { ok: false, busy: true, callId, error: 'Dost abhi dusri call par hai.' });
    }
    if (!presence.has(toUserId) || presence.get(toUserId).size === 0) {
      db.prepare("UPDATE calls SET status = 'missed', ended_at = ? WHERE id = ?").run(t, callId);
      insertCallSystemMessage({ callerId: user.id, calleeId: toUserId, kind, status: 'missed', durationSeconds: 0, actorId: user.id });
      socket.emit('call:unavailable', { fromUserId: toUserId, callId, reason: 'offline' });
      return ackReply(ack, { ok: false, offline: true, callId, error: 'Dost abhi online nahi hai. Baad me try karo.' });
    }
    const call = {
      peerId: toUserId, callId, callerId: user.id, kind,
      state: 'ringing', startedAt: t, answeredAt: null, offerSdp: payload.sdp,
    };
    activeCalls.set(user.id, call);
    activeCalls.set(toUserId, { ...call, peerId: user.id });
    emitToUser(toUserId, 'call:invite', {
      callId, kind, sdp: payload.sdp,
      from: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)),
    });
    return ackReply(ack, { ok: true, callId });
  });

  socket.on('call:answer', (payload, ack) => {
    const call = callPeer();
    if (!call || call.callerId === user.id || call.state !== 'ringing' ||
        Number(payload && payload.toUserId) !== call.peerId ||
        !validSdp(payload && payload.sdp, 'answer')) {
      return ackReply(ack, { ok: false, error: 'Ye call ab nahi hai.' });
    }
    const t = now();
    for (const uid of [user.id, call.peerId]) {
      const c = activeCalls.get(uid);
      if (c && c.callId === call.callId) { c.state = 'active'; c.answeredAt = t; }
    }
    db.prepare("UPDATE calls SET status = 'answered', answered_at = ? WHERE id = ?").run(t, call.callId);
    emitToUser(call.peerId, 'call:answer', { callId: call.callId, fromUserId: user.id, sdp: payload.sdp });
    return ackReply(ack, { ok: true, callId: call.callId });
  });

  socket.on('call:ice', (payload) => {
    const call = callPeer();
    if (!call || Number(payload && payload.toUserId) !== call.peerId ||
        !validCandidate(payload && payload.candidate)) return;
    emitToUser(call.peerId, 'call:ice', {
      callId: call.callId, fromUserId: user.id, candidate: payload.candidate,
    });
  });

  socket.on('call:reject', (payload, ack) => {
    const call = callPeer();
    if (!call || call.callerId === user.id) {
      return ackReply(ack, { ok: false, error: 'Ye call ab nahi hai.' });
    }
    const peerId = call.peerId;
    const done = finishCall(call, 'rejected');
    emitToUser(peerId, 'call:reject', { callId: call.callId, fromUserId: user.id, ...done });
    return ackReply(ack, { ok: true, callId: call.callId });
  });

  socket.on('call:busy', (payload, ack) => {
    // Client pehle se call par ho to caller ko busy batao.
    const call = callPeer();
    if (!call || call.callerId === user.id) {
      return ackReply(ack, { ok: false, error: 'Ye call ab nahi hai.' });
    }
    const peerId = call.peerId;
    const done = finishCall(call, 'missed');
    emitToUser(peerId, 'call:busy', { callId: call.callId, fromUserId: user.id, reason: 'busy', ...done });
    return ackReply(ack, { ok: true, callId: call.callId });
  });

  socket.on('call:end', (payload, ack) => {
    const call = callPeer();
    if (!call) return ackReply(ack, { ok: false, error: 'Ye call ab nahi hai.' });
    const peerId = call.peerId;
    const done = finishCall(call);
    emitToUser(peerId, 'call:end', { callId: call.callId, fromUserId: user.id, ...done });
    return ackReply(ack, { ok: true, callId: call.callId, ...done });
  });

  socket.on('disconnect', () => {
    const set = presence.get(user.id);
    if (set) {
      set.delete(socket.id);
      if (set.size === 0) presence.delete(user.id);
    }
    // Dusra tab/device abhi bhi online ho to call mat todo.
    if (!presence.has(user.id)) {
      const call = callPeer();
      if (call && call.state === 'ringing' && call.callerId !== user.id) {
        // Callee ka net/tab gaya: 45s window tak ringing rakho, reconnect par
        // invite dobara jayega. Window khatam ho to missed system message.
        const remaining = Math.max(0, 45000 - (now() - call.startedAt));
        clearTimeout(callGraceTimers.get(call.callId));
        callGraceTimers.set(call.callId, setTimeout(() => {
          callGraceTimers.delete(call.callId);
          const still = activeCalls.get(user.id);
          if (still && still.callId === call.callId && still.state === 'ringing') {
            const peerId = still.peerId;
            const done = finishCall(still, 'missed');
            emitToUser(peerId, 'call:end', {
              callId: still.callId, fromUserId: user.id, reason: 'disconnect', ...done,
            });
          }
        }, remaining).unref?.());
      } else if (call) {
        const peerId = call.peerId;
        const done = finishCall(call);
        emitToUser(peerId, 'call:end', {
          callId: call.callId, fromUserId: user.id, reason: 'disconnect', ...done,
        });
      }
    }
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now(), user.id);
    emitPresence(user.id);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`OpenTalk chal raha hai: http://localhost:${PORT}`);
    if (!getBrevoKey() && !getResendKey() && MAILER !== 'stub') {
      console.log('Dhyaan do: email key set nahi hai, OTP email nahi jayega.');
    }
  });
}

module.exports = { app, server, db, testMail };
