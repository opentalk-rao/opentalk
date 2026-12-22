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
const { execFile } = require('child_process');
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
const CHAT_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'chat-media');
fs.mkdirSync(CHAT_MEDIA_DIR, { recursive: true });
const HIGHLIGHTS_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'highlights-media');
fs.mkdirSync(HIGHLIGHTS_MEDIA_DIR, { recursive: true });
const CHANNELS_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'channels-media');
fs.mkdirSync(CHANNELS_MEDIA_DIR, { recursive: true });
const REELS_MEDIA_DIR = path.join(path.dirname(DB_PATH), 'reels-media');
fs.mkdirSync(REELS_MEDIA_DIR, { recursive: true });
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
  effect_frame TEXT NOT NULL DEFAULT 'none',
  effect_name TEXT NOT NULL DEFAULT 'none',
  effect_bg TEXT NOT NULL DEFAULT 'none',
  effect_badge_anim TEXT NOT NULL DEFAULT 'none',
  granted_effects TEXT NOT NULL DEFAULT '[]',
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
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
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
  client_msg_id TEXT,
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
  // --- naye features ki migration (purane DB par safe) ---
  const addCol = (table, col, ddl) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  addCol('statuses', 'audience', "audience TEXT NOT NULL DEFAULT 'public'");
  addCol('statuses', 'sticker_type', 'sticker_type TEXT');
  addCol('statuses', 'sticker_question', 'sticker_question TEXT');
  addCol('statuses', 'sticker_option_a', 'sticker_option_a TEXT');
  addCol('statuses', 'sticker_option_b', 'sticker_option_b TEXT');
  addCol('statuses', 'sticker_emoji', 'sticker_emoji TEXT');
  addCol('messages', 'media_mime', 'media_mime TEXT');
  addCol('messages', 'media_path', 'media_path TEXT');
  addCol('messages', 'media_size', 'media_size INTEGER');
  addCol('messages', 'duration_seconds', 'duration_seconds REAL');
  addCol('messages', 'reply_to_id', 'reply_to_id INTEGER REFERENCES messages(id) ON DELETE SET NULL');
  addCol('messages', 'edited_at', 'edited_at INTEGER');
  addCol('messages', 'deleted_everyone', 'deleted_everyone INTEGER NOT NULL DEFAULT 0');
  addCol('messages', 'forwarded', 'forwarded INTEGER NOT NULL DEFAULT 0');
  addCol('messages', 'media_name', 'media_name TEXT');
  addCol('chat_members', 'pinned', 'pinned INTEGER NOT NULL DEFAULT 0');
  addCol('chat_members', 'archived', 'archived INTEGER NOT NULL DEFAULT 0');
  addCol('chat_members', 'muted', 'muted INTEGER NOT NULL DEFAULT 0');
  // --- 2026-12-22 naye chat feature (purane DB par safe) ---
  addCol('chat_members', 'wallpaper', "wallpaper TEXT NOT NULL DEFAULT 'default'");
  addCol('chats', 'pinned_message_id', 'pinned_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL');
  addCol('chats', 'disappearing_seconds', 'disappearing_seconds INTEGER NOT NULL DEFAULT 0');
  addCol('messages', 'poll_options', 'poll_options TEXT');
  addCol('messages', 'location_lat', 'location_lat REAL');
  addCol('messages', 'location_lng', 'location_lng REAL');
  addCol('messages', 'expires_at', 'expires_at INTEGER');
  // --- 2026-12-22 message dedupe: client har bheje message ko ek id deta
  // hai; retry par wahi id aaye to dohra message nahi banta.
  addCol('messages', 'client_msg_id', 'client_msg_id TEXT');
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_sender_client
    ON messages(sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL`);
  db.exec(`
  CREATE TABLE IF NOT EXISTS starred_messages (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (user_id, message_id)
  );
  CREATE TABLE IF NOT EXISTS poll_votes (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    option_index INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS scheduled_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    body TEXT NOT NULL, send_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_messages(status, send_at);
  CREATE TABLE IF NOT EXISTS message_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
    chat_id INTEGER REFERENCES chats(id) ON DELETE CASCADE,
    note TEXT NOT NULL DEFAULT '', remind_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reminders_due ON message_reminders(status, remind_at);
  `);
  // --- 2026-12-22 language exchange (HelloTalk jaisa, apna design) ---
  addCol('users', 'native_language', "native_language TEXT NOT NULL DEFAULT ''");
  addCol('users', 'learning_language', "learning_language TEXT NOT NULL DEFAULT ''");
  addCol('users', 'country', "country TEXT NOT NULL DEFAULT ''");
  addCol('users', 'age_group', "age_group TEXT NOT NULL DEFAULT ''");
  addCol('users', 'discover_visible', 'discover_visible INTEGER NOT NULL DEFAULT 1');
  addCol('users', 'stranger_messages', "stranger_messages TEXT NOT NULL DEFAULT 'everyone'");
  addCol('posts', 'language', "language TEXT NOT NULL DEFAULT ''");
  addCol('posts', 'is_moment', 'is_moment INTEGER NOT NULL DEFAULT 0');
  db.exec(`
  CREATE TABLE IF NOT EXISTS moment_corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    corrected_text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_moment_corr_post ON moment_corrections(post_id, id);
  CREATE TABLE IF NOT EXISTS message_corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    corrected_text TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_msg_corr_msg ON message_corrections(message_id, id);
  `);
  // --- A-to-Z round: onboarding/profile/learning/settings/rooms ---
  addCol('users','proficiency',"proficiency TEXT NOT NULL DEFAULT ''");
  addCol('users','learning_goals',"learning_goals TEXT NOT NULL DEFAULT ''");
  addCol('users','interests',"interests TEXT NOT NULL DEFAULT ''");
  addCol('users','date_of_birth',"date_of_birth TEXT NOT NULL DEFAULT ''");
  addCol('users','cover',"cover TEXT");
  addCol('users','profile_visibility',"profile_visibility TEXT NOT NULL DEFAULT 'public'");
  addCol('users','notif_prefs',"notif_prefs TEXT NOT NULL DEFAULT '{}'");
  addCol('users','daily_goal_minutes','daily_goal_minutes INTEGER NOT NULL DEFAULT 10');
  addCol('posts','topic',"topic TEXT NOT NULL DEFAULT ''");
  addCol('posts','edited_at','edited_at INTEGER');
  addCol('post_comments','parent_id','parent_id INTEGER REFERENCES post_comments(id) ON DELETE CASCADE');
  addCol('sessions','user_agent',"user_agent TEXT NOT NULL DEFAULT ''");
  addCol('sessions','ip',"ip TEXT NOT NULL DEFAULT ''");
  addCol('sessions','last_seen_at','last_seen_at INTEGER');
  db.exec(`
  CREATE TABLE IF NOT EXISTS vocabulary (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    word TEXT NOT NULL, meaning TEXT NOT NULL DEFAULT '', example TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
    UNIQUE(user_id, word, language));
  CREATE TABLE IF NOT EXISTS learning_activity (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL,
    minutes INTEGER NOT NULL DEFAULT 0, actions INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(user_id, day));
  CREATE TABLE IF NOT EXISTS search_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    query TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS voice_rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT, host_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'Language practice',
    language TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'voice' CHECK(kind IN ('voice','live')),
    is_private INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL, ended_at INTEGER);
  CREATE TABLE IF NOT EXISTS voice_room_members (
    room_id INTEGER NOT NULL REFERENCES voice_rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'listener', muted INTEGER NOT NULL DEFAULT 1,
    hand_raised INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL,
    PRIMARY KEY(room_id,user_id));
  CREATE TABLE IF NOT EXISTS voice_room_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id INTEGER NOT NULL REFERENCES voice_rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS voice_room_bans (
    room_id INTEGER NOT NULL REFERENCES voice_rooms(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY(room_id,user_id));
  CREATE INDEX IF NOT EXISTS idx_rooms_status ON voice_rooms(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_vocab_user ON vocabulary(user_id, id DESC);
  `);
  // Saved Messages ke liye chats.type me 'saved' bhi chahiye: purani CHECK
  // rok ho to table surakshit tareeke se dobara banao, data waisa hi rakho.
  {
    const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='chats'").get();
    if (row && !String(row.sql).includes("'saved'")) {
      const cols = db.prepare('PRAGMA table_info(chats)').all().map((c) => c.name);
      const colList = cols.join(', ');
      db.exec('PRAGMA foreign_keys = OFF');
      try {
        db.exec(`CREATE TABLE chats_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL CHECK (type IN ('dm','group','saved')),
          name TEXT,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at INTEGER NOT NULL,
          pinned_message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
          disappearing_seconds INTEGER NOT NULL DEFAULT 0
        )`);
        db.exec(`INSERT INTO chats_new (${colList}) SELECT ${colList} FROM chats`);
        db.exec('DROP TABLE chats');
        db.exec('ALTER TABLE chats_new RENAME TO chats');
      } finally {
        db.exec('PRAGMA foreign_keys = ON');
      }
    }
  }
  db.exec(`
  CREATE TABLE IF NOT EXISTS post_media (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'image',
    media_mime TEXT, media_path TEXT, media_size INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (post_id, sort_order)
  );
  CREATE INDEX IF NOT EXISTS idx_post_media_post ON post_media(post_id, sort_order);
  CREATE TABLE IF NOT EXISTS close_friends (
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (owner_id, friend_id)
  );
  CREATE TABLE IF NOT EXISTS status_poll_votes (
    status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    option TEXT NOT NULL CHECK (option IN ('a','b')),
    created_at INTEGER NOT NULL, PRIMARY KEY (status_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS status_slider_votes (
    status_id INTEGER NOT NULL REFERENCES statuses(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    value INTEGER NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (status_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS highlights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_highlights_user ON highlights(user_id, id);
  CREATE TABLE IF NOT EXISTS highlight_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    highlight_id INTEGER NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
    source_status_id INTEGER REFERENCES statuses(id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL DEFAULT 'text', body TEXT NOT NULL DEFAULT '',
    media_mime TEXT, media_path TEXT, media_size INTEGER, duration_seconds REAL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_highlight_items ON highlight_items(highlight_id, sort_order);
  CREATE TABLE IF NOT EXISTS user_notes (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS message_reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS message_deletions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (message_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_channels_owner ON channels(owner_id, id);
  CREATE TABLE IF NOT EXISTS channel_followers (
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (channel_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS channel_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    body TEXT NOT NULL DEFAULT '',
    media_mime TEXT, media_path TEXT, media_size INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_channel_posts ON channel_posts(channel_id, id);
  `);
  addCol('users', 'badge', "badge TEXT NOT NULL DEFAULT 'none'");
  addCol('users', 'title', 'title TEXT');
  // Special effects: owner deta hai, user diye hue me se chunta hai.
  addCol('users', 'effect_frame', "effect_frame TEXT NOT NULL DEFAULT 'none'");
  addCol('users', 'effect_name', "effect_name TEXT NOT NULL DEFAULT 'none'");
  addCol('users', 'effect_bg', "effect_bg TEXT NOT NULL DEFAULT 'none'");
  addCol('users', 'effect_badge_anim', "effect_badge_anim TEXT NOT NULL DEFAULT 'none'");
  addCol('users', 'granted_effects', "granted_effects TEXT NOT NULL DEFAULT '[]'");
  // Purane verified users ko blue badge, aur owner ko auto owner badge
  db.exec("UPDATE users SET badge = 'blue' WHERE verified = 1 AND (badge IS NULL OR badge = '' OR badge = 'none')");
  db.prepare(
    `UPDATE users SET badge = 'owner', verified = 1,
       title = CASE WHEN title IS NULL OR title = '' THEN 'Founder' ELSE title END
     WHERE lower(email) = ? AND (badge IS NULL OR badge = '' OR badge = 'none')`
  ).run(ADMIN_EMAIL);
  addCol('saved_posts', 'collection', 'collection TEXT');
  addCol('posts', 'featured', 'featured INTEGER NOT NULL DEFAULT 0');
  db.exec(`
  CREATE TABLE IF NOT EXISTS reels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    media_mime TEXT, media_path TEXT, media_size INTEGER, duration_seconds REAL,
    featured INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reels_user ON reels(user_id, id);
  CREATE TABLE IF NOT EXISTS reel_likes (
    reel_id INTEGER NOT NULL REFERENCES reels(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (reel_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS reel_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reel_id INTEGER NOT NULL REFERENCES reels(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_reel_comments ON reel_comments(reel_id, id);
  CREATE TABLE IF NOT EXISTS saved_reels (
    reel_id INTEGER NOT NULL REFERENCES reels(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, PRIMARY KEY (reel_id, user_id)
  );
  `);
  addCol('reports', 'reel_id', 'reel_id INTEGER REFERENCES reels(id) ON DELETE SET NULL');
  addCol('notifications', 'reel_id', 'reel_id INTEGER REFERENCES reels(id) ON DELETE CASCADE');
  addCol('notifications', 'reel_comment_id', 'reel_comment_id INTEGER REFERENCES reel_comments(id) ON DELETE CASCADE');
  addCol('notifications', 'channel_id', 'channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE');
  addCol('notifications', 'channel_post_id', 'channel_post_id INTEGER REFERENCES channel_posts(id) ON DELETE CASCADE');
  // Original content bots (Instagram se kuch download nahi hota)
  addCol('users', 'is_bot', 'is_bot INTEGER NOT NULL DEFAULT 0');
  addCol('users', 'bot_category', 'bot_category TEXT');
  // --- Gifts & Coins: asal server balance, khareedna nahi, sirf kamana ---
  addCol('messages', 'gift_id', 'gift_id TEXT');
  addCol('messages', 'gift_event_id', 'gift_event_id INTEGER');
  addCol('messages', 'ai_assistant', 'ai_assistant INTEGER NOT NULL DEFAULT 0');
  addCol('voice_room_messages', 'gift_event_id', 'gift_event_id INTEGER');
  db.exec(`
  CREATE TABLE IF NOT EXISTS coin_wallets (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    frozen INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coin_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL,
    balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
    kind TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    reference_type TEXT,
    reference_id INTEGER,
    dedupe_key TEXT UNIQUE,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions(user_id, id DESC);
  CREATE INDEX IF NOT EXISTS idx_coin_tx_kind_day ON coin_transactions(user_id, kind, created_at);
  CREATE TABLE IF NOT EXISTS gift_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gift_id TEXT NOT NULL,
    gift_name TEXT NOT NULL,
    icon TEXT NOT NULL,
    cost INTEGER NOT NULL CHECK (cost > 0),
    context_type TEXT NOT NULL CHECK (context_type IN ('chat','room','profile')),
    context_id INTEGER,
    message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    room_message_id INTEGER,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
    refunded_at INTEGER,
    idempotency_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(sender_id, idempotency_key)
  );
  CREATE INDEX IF NOT EXISTS idx_gifts_receiver ON gift_events(receiver_id, status, id DESC);
  CREATE INDEX IF NOT EXISTS idx_gifts_sender ON gift_events(sender_id, id DESC);
  `);
  // Gift milne par receiver ko gift ke coin ka 40% milta hai.
  addCol('gift_events', 'receiver_coins', 'receiver_coins INTEGER NOT NULL DEFAULT 0');
  // Purane asal users ko ek baar welcome coins. Dedupe key dobara nahi degi.
  db.exec(`
    INSERT OR IGNORE INTO coin_wallets (user_id, balance, frozen, created_at, updated_at)
      SELECT id, 100, 0, CAST(unixepoch() * 1000 AS INTEGER), CAST(unixepoch() * 1000 AS INTEGER)
      FROM users WHERE COALESCE(is_bot, 0) = 0;
    INSERT OR IGNORE INTO coin_transactions
      (user_id, amount, balance_after, kind, reason, dedupe_key, created_at)
      SELECT w.user_id, 100, w.balance, 'welcome', 'Welcome coins',
             'welcome:' || w.user_id, CAST(unixepoch() * 1000 AS INTEGER)
      FROM coin_wallets w JOIN users u ON u.id = w.user_id
      WHERE COALESCE(u.is_bot, 0) = 0;
  `);
  // --- Dating (18+): asal profile, swipe, match. Koi fake like nahi. ---
  addCol('users', 'dating_enabled', 'dating_enabled INTEGER NOT NULL DEFAULT 0');
  addCol('users', 'dating_city', "dating_city TEXT NOT NULL DEFAULT ''");
  addCol('users', 'dating_bio', "dating_bio TEXT NOT NULL DEFAULT ''");
  addCol('users', 'dating_looking_for', "dating_looking_for TEXT NOT NULL DEFAULT ''");
  addCol('users', 'dating_only_matches', 'dating_only_matches INTEGER NOT NULL DEFAULT 0');
  addCol('users', 'dating_boost_until', 'dating_boost_until INTEGER NOT NULL DEFAULT 0');
  addCol('reports', 'context', "context TEXT NOT NULL DEFAULT ''");
  db.exec(`
  CREATE TABLE IF NOT EXISTS dating_swipes (
    swiper_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('like','pass','super')),
    created_at INTEGER NOT NULL,
    PRIMARY KEY (swiper_id, target_id)
  );
  CREATE INDEX IF NOT EXISTS idx_dating_swipes_target ON dating_swipes(target_id, action);
  CREATE TABLE IF NOT EXISTS dating_matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_low INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_high INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','unmatched')),
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    UNIQUE (user_low, user_high)
  );
  CREATE TABLE IF NOT EXISTS dating_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    photo TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_dating_photos_user ON dating_photos(user_id, id);
  `);
  addCol('posts', 'card_style', 'card_style TEXT');
  addCol('statuses', 'card_style', 'card_style TEXT');
  db.exec(`
  CREATE TABLE IF NOT EXISTS bot_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1,
    frequency TEXT NOT NULL DEFAULT 'normal' CHECK (frequency IN ('off','slow','normal','fast')),
    content_index INTEGER NOT NULL DEFAULT 0,
    cycle INTEGER NOT NULL DEFAULT 1,
    total_posts INTEGER NOT NULL DEFAULT 0,
    last_post_at INTEGER,
    next_post_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bot_content (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bot_content_user ON bot_content(user_id, id);
  CREATE TABLE IF NOT EXISTS bot_content_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content_key TEXT NOT NULL,
    cycle INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL CHECK (kind IN ('post','status')),
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    status_id INTEGER REFERENCES statuses(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, cycle, content_key)
  );
  CREATE INDEX IF NOT EXISTS idx_bot_log_user ON bot_content_log(user_id, id);
  CREATE TABLE IF NOT EXISTS bot_generation_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('image','video','reel','status-image')),
    status TEXT NOT NULL DEFAULT 'queued'
      CHECK (status IN ('queued','running','done','failed')),
    body TEXT NOT NULL DEFAULT '',
    log_id INTEGER REFERENCES bot_content_log(id) ON DELETE SET NULL,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    status_id INTEGER REFERENCES statuses(id) ON DELETE SET NULL,
    reel_id INTEGER REFERENCES reels(id) ON DELETE SET NULL,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_bot_jobs_status ON bot_generation_jobs(status, id);
  CREATE INDEX IF NOT EXISTS idx_bot_jobs_user ON bot_generation_jobs(user_id, id);
  `);
  // AI Bot Factory: persona + content types + generated media ka record.
  addCol('bot_state', 'persona', "persona TEXT NOT NULL DEFAULT 'friendly'");
  addCol('bot_state', 'content_types', "content_types TEXT NOT NULL DEFAULT 'text,status'");
  addCol('bot_content_log', 'media_type', 'media_type TEXT');
  addCol('bot_content_log', 'reel_id', 'reel_id INTEGER REFERENCES reels(id) ON DELETE SET NULL');
  // Trend/news bots: public RSS/API headline + asal source link, copy/download nahi.
  addCol('bot_state', 'trend_source_enabled', 'trend_source_enabled INTEGER NOT NULL DEFAULT 1');
  addCol('bot_state', 'trend_last_checked_at', 'trend_last_checked_at INTEGER');
  addCol('bot_state', 'trend_last_error', 'trend_last_error TEXT');
  // Bot DP: har bot apni generated DP khud chunta hai. Purane rows ka default
  // 'owner' hai taaki is feature se pehle owner ki lagayi photo kabhi na badle;
  // naye bot ensureBotState me 'generated' se shuru hote hain.
  addCol('bot_state', 'avatar_source', "avatar_source TEXT NOT NULL DEFAULT 'owner'");
  addCol('bot_state', 'avatar_variant', 'avatar_variant INTEGER NOT NULL DEFAULT 0');
  addCol('bot_state', 'avatar_generated_at', 'avatar_generated_at INTEGER');
  addCol('bot_state', 'avatar_next_change_at', 'avatar_next_change_at INTEGER');
  // Owner bot ko dusre users se chhupa sakta hai: bot post karta rahega,
  // par aam user ko kahin nahi dikhega; admin ko sab dikhega.
  addCol('bot_state', 'hidden_from_users', 'hidden_from_users INTEGER NOT NULL DEFAULT 0');
  db.exec(`
  CREATE TABLE IF NOT EXISTS bot_trend_seen (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    link_hash TEXT NOT NULL,
    link TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, link_hash)
  );
  CREATE INDEX IF NOT EXISTS idx_bot_trend_seen_user ON bot_trend_seen(user_id, id);
  `);
  // LifeVerse: AI citizens ki digital duniya. Har citizen par "AI Citizen /
  // Bot" nishan saaf dikhta hai — nakli like/comment/view kabhi nahi banta.
  db.exec(`
  CREATE TABLE IF NOT EXISTS citizen_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    personality TEXT NOT NULL DEFAULT '',
    traits TEXT NOT NULL DEFAULT '[]',
    interests TEXT NOT NULL DEFAULT '[]',
    city TEXT NOT NULL DEFAULT '',
    story TEXT NOT NULL DEFAULT '',
    mood TEXT NOT NULL DEFAULT 'khush',
    mood_source TEXT NOT NULL DEFAULT 'auto' CHECK (mood_source IN ('auto','admin')),
    mood_updated_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS citizen_diary (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'din',
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_citizen_diary_user ON citizen_diary(user_id, id);
  CREATE TABLE IF NOT EXISTS citizen_friendships (
    user_a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b),
    CHECK (user_a < user_b)
  );
  CREATE TABLE IF NOT EXISTS lifeverse_communities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '🌍',
    description TEXT NOT NULL DEFAULT '',
    category TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS citizen_community_members (
    community_id INTEGER NOT NULL REFERENCES lifeverse_communities(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (community_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_citizen_community_user
    ON citizen_community_members(user_id, community_id);
  `);
  addCol('posts', 'community_id', 'community_id INTEGER REFERENCES lifeverse_communities(id) ON DELETE SET NULL');
  // Social Intelligence Engine: AI engagement alag table me — insaan ke
  // like/comment number me kabhi nahi milta.
  addCol('posts', 'repost_of_post_id', 'repost_of_post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL');
  addCol('posts', 'repost_of_reel_id', 'repost_of_reel_id INTEGER REFERENCES reels(id) ON DELETE SET NULL');
  db.exec(`
  CREATE TABLE IF NOT EXISTS citizen_engagement_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL CHECK (target_type IN ('post','reel')),
    target_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued'
      CHECK (status IN ('queued','running','done','failed','skipped')),
    run_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    understanding TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER,
    UNIQUE (target_type, target_id)
  );
  CREATE INDEX IF NOT EXISTS idx_citizen_jobs_due
    ON citizen_engagement_jobs(status, run_at);
  CREATE TABLE IF NOT EXISTS citizen_ai_reactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('post','reel')),
    target_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('react','comment','share','ignore')),
    body TEXT,
    share_post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    community_id INTEGER REFERENCES lifeverse_communities(id) ON DELETE SET NULL,
    reason TEXT,
    score REAL,
    created_at INTEGER NOT NULL,
    UNIQUE (citizen_id, target_type, target_id, kind)
  );
  CREATE INDEX IF NOT EXISTS idx_citizen_ai_target
    ON citizen_ai_reactions(target_type, target_id, kind);
  CREATE INDEX IF NOT EXISTS idx_citizen_ai_citizen
    ON citizen_ai_reactions(citizen_id, kind, created_at);
  CREATE TABLE IF NOT EXISTS citizen_affinity (
    citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    creator_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    score REAL NOT NULL DEFAULT 0,
    interactions INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (citizen_id, creator_id, topic)
  );
  CREATE TABLE IF NOT EXISTS youtube_shorts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    video_id TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    channel_name TEXT NOT NULL DEFAULT '',
    channel_handle TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'manual',
    channel_id TEXT NOT NULL DEFAULT '',
    published_at INTEGER NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'mix',
    creator_size TEXT NOT NULL DEFAULT 'medium',
    video_kind TEXT NOT NULL DEFAULT 'short',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_youtube_shorts_order
    ON youtube_shorts(sort_order, id);
  CREATE TABLE IF NOT EXISTS youtube_auto_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    handle TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    category TEXT NOT NULL DEFAULT 'mix',
    creator_size TEXT NOT NULL DEFAULT 'medium',
    last_fetched_at INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS instagram_embeds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shortcode TEXT NOT NULL UNIQUE,
    permalink TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'reel',
    title TEXT NOT NULL DEFAULT '',
    account_name TEXT NOT NULL DEFAULT '',
    account_handle TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_instagram_embeds_order
    ON instagram_embeds(sort_order, id);
  CREATE TABLE IF NOT EXISTS instagram_link_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shortcode TEXT NOT NULL UNIQUE,
    permalink TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'reel',
    title TEXT NOT NULL DEFAULT '',
    account_name TEXT NOT NULL DEFAULT '',
    account_handle TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'mix',
    source TEXT NOT NULL DEFAULT 'admin',
    status TEXT NOT NULL DEFAULT 'queued',
    created_at INTEGER NOT NULL,
    activated_at INTEGER NOT NULL DEFAULT 0
  );
  `);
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

// Rao ka order (2026-12-22): SAARE bot delete — content bot, trend bot,
// AI citizen, Instagram Link Bot, koi bhi seed/system bot. Ek bhi bot
// nahi rehna chahiye. Ye purge har boot par chalta hai (idempotent):
// bot account aur unka banaya content delete hota hai, asli user ka
// data (khaas karke Rao ka admin account) bilkul nahi chhoota. Feed me
// pehle se lagi Instagram reel (seed/manual/bot-lagayi) rehti hai —
// sirf bot ka hisaab/record hat-ta hai. Bot dobara banne ke saare
// raste (seed, factory, scheduler, citizen engine, link-bot discovery)
// band hain, isliye restart/deploy par bot wapas nahi aayega.
const BOTS_DELETED_MESSAGE = 'All bots have been deleted — creating new bots is turned off.';
function purgeAllBots() {
  ensureInstagramBotTables();
  const bots = db.prepare(
    `SELECT id, email FROM users
     WHERE (is_bot = 1 OR lower(email) LIKE '%@bots.opentalk.invalid')
       AND lower(email) <> ?`).all(ADMIN_EMAIL);
  const ids = bots.map((b) => b.id);
  for (const id of ids) { try { cleanupUserMediaFiles(id); } catch { /* file gayab ho to bhi purge chale */ } }
  const result = {
    botsDeleted: 0, instagramBotsDeleted: 0, queueDeleted: 0, reelsKept: 0,
  };
  db.exec('BEGIN');
  try {
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      // Bot ke channel-post aur bot ke apne channel (asli user ke channel
      // aur unpar asli post salamat).
      db.prepare(`DELETE FROM channel_posts WHERE author_id IN (${ph})`).run(...ids);
      db.prepare(`DELETE FROM channels WHERE owner_id IN (${ph})`).run(...ids);
      // Bot ke message delete; asli user ke message/chat salamat. Jo chat
      // sirf boton ki thi wo bhi jaye.
      db.prepare(`DELETE FROM messages WHERE sender_id IN (${ph}) OR actor_id IN (${ph})`)
        .run(...ids, ...ids);
      db.prepare(
        `DELETE FROM chats
         WHERE id IN (SELECT chat_id FROM chat_members WHERE user_id IN (${ph}))
           AND NOT EXISTS (SELECT 1 FROM chat_members cm
             WHERE cm.chat_id = chats.id AND cm.user_id NOT IN (${ph}))`)
        .run(...ids, ...ids);
      db.prepare(`DELETE FROM otp_codes WHERE lower(email) IN (${bots.map(() => '?').join(',')})`)
        .run(...bots.map((b) => String(b.email).toLowerCase()));
      // User delete par post/status/reel/comment/like/follow/notification/
      // citizen profile/diary/dosti/reaction sab FK cascade se saaf.
      result.botsDeleted = db.prepare(`DELETE FROM users WHERE id IN (${ph})`).run(...ids).changes;
    }
    // Bot-only table: orphan record bhi na bache.
    for (const table of [
      'bot_state', 'bot_content', 'bot_content_log', 'bot_generation_jobs',
      'bot_trend_seen', 'citizen_profiles', 'citizen_diary',
      'citizen_friendships', 'citizen_community_members',
      'citizen_ai_reactions', 'citizen_affinity', 'citizen_engagement_jobs',
    ]) db.exec(`DELETE FROM ${table}`);
    // Citizen mohalla bhi gaya; asli post feed me rehti hai (community_id NULL).
    db.exec('DELETE FROM lifeverse_communities');
    // Instagram Link Bot: bot record aur bot ki queue delete, feed ki
    // reel rehti hai (bot ka naam/hisaab hat jata hai). Seed/manual queue
    // admin ke haath me rehti hai — bot use nahi chalata.
    result.instagramBotsDeleted = db.prepare('DELETE FROM instagram_link_bots').run().changes;
    result.queueDeleted = db.prepare(
      'DELETE FROM instagram_link_queue WHERE bot_id > 0').run().changes;
    db.prepare('UPDATE instagram_embeds SET bot_id = 0 WHERE bot_id > 0').run();
    db.prepare("UPDATE instagram_embeds SET added_by = 'admin' WHERE added_by = 'bot'").run();
    result.reelsKept = db.prepare('SELECT COUNT(*) AS c FROM instagram_embeds').get().c;
    setSetting('ig_link_bot_enabled', '0');
    setSetting('lifeverse_engine_enabled', '0');
    setSetting('bots_deleted_by_rao_20261222', '1');
    setSetting('ig_link_bot_last_message',
      '🗑️ All Instagram Link Bots have been deleted. Reels in the feed will stay visible; queued reels can be added by hand from the admin panel.');
    setSetting('ig_link_bot_last_error', '');
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* pehle se band */ }
    throw e;
  }
  return result;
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
function isAdminUser(u) { return !!u && !u.is_bot && String(u.email || '').toLowerCase() === ADMIN_EMAIL; }
// Owner = admin email wala asal account (owner tick bhi usi ko milta hai).
// Sirf wahi unlimited hai; kisi aur ko owner badge mil jaye to bhi nahi.
function isOwnerUser(u) { return isAdminUser(u); }
// Owner AI Assistant mode: auto/on = bot hamesha reply sambhalega, owner
// online ho ya offline (owner chup-chaap dekh sakta hai). Sirf off par
// bot band hota hai, tab owner khud reply karega.
function ownerAssistantMode() {
  const mode = getSetting('owner_assistant_mode');
  return ['auto', 'on', 'off'].includes(mode) ? mode : 'auto';
}
function isBotUser(u) { return !!u && !!u.is_bot; }
function isHiddenBotId(userId) {
  if (!userId) return false;
  try {
    return !!db.prepare(
      `SELECT 1 FROM users u JOIN bot_state bs ON bs.user_id = u.id
       WHERE u.id = ? AND u.is_bot = 1 AND COALESCE(bs.hidden_from_users, 0) = 1`
    ).get(userId);
  } catch { return false; }
}
function isAdminViewerId(userId) {
  if (!userId) return false;
  const row = db.prepare('SELECT email, is_bot FROM users WHERE id = ?').get(userId);
  return isAdminUser(row);
}
// Chhupa bot sirf admin ko dikhe; aam user ke liye woh hai hi nahi.
function botHiddenFromViewer(target, viewer) {
  const targetId = target && typeof target === 'object' ? target.id : target;
  const viewerId = viewer && typeof viewer === 'object' ? viewer.id : viewer;
  if (!targetId || targetId === viewerId) return false;
  if (viewer && typeof viewer === 'object' && isAdminUser(viewer)) return false;
  if (isAdminViewerId(viewerId)) return false;
  return isHiddenBotId(targetId);
}
function emitBotContentToFollowers(bot, event, payload) {
  for (const f of db.prepare('SELECT follower_id FROM follows WHERE following_id = ?').all(bot.id)) {
    if (botHiddenFromViewer(bot.id, f.follower_id)) continue;
    emitToUser(f.follower_id, event, payload);
  }
}
function hiddenBotSql(userIdExpr) {
  return `NOT EXISTS (SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
    WHERE hbs.user_id = ${userIdExpr} AND hbu.is_bot = 1
      AND COALESCE(hbs.hidden_from_users, 0) = 1)`;
}
const BADGES = ['none', 'blue', 'silver', 'golden', 'owner'];
function badgeOf(u) {
  if (!u) return 'none';
  const raw = u.badge ?? u.actor_badge ?? u.owner_badge ?? u.reported_badge;
  if (BADGES.includes(raw)) return raw;
  const verified = u.verified ?? u.actor_verified ?? u.owner_verified ?? u.reported_verified;
  return verified ? 'blue' : 'none';
}
function titleOf(u) {
  if (!u) return null;
  const raw = u.title ?? u.actor_title ?? u.owner_title ?? u.reported_title;
  return raw ? String(raw) : null;
}
function verifiedOf(u) { return badgeOf(u) !== 'none'; }
// Special Effects templates: owner yahi ids user ko de (grant) sakta hai.
const EFFECT_TEMPLATES = {
  frames: [
    { id: 'golden-glow', label: 'Golden Glow' },
    { id: 'blue-gradient', label: 'Blue Gradient' },
    { id: 'flame', label: 'Flame' },
    { id: 'frost', label: 'Frost' },
    { id: 'lightning', label: 'Lightning' },
    { id: 'rainbow', label: 'Rainbow' },
    { id: 'royal-crown', label: 'Royal Crown' },
    { id: 'vip-shine', label: 'VIP Shine' },
  ],
  nameEffects: [
    { id: 'gold', label: 'Gold' },
    { id: 'rainbow', label: 'Rainbow' },
    { id: 'neon-blue', label: 'Neon Blue' },
    { id: 'fire', label: 'Fire' },
    { id: 'ice', label: 'Ice' },
  ],
  backgrounds: [
    { id: 'dark-royal', label: 'Dark Royal' },
    { id: 'sunset', label: 'Sunset' },
    { id: 'ocean', label: 'Ocean' },
    { id: 'galaxy', label: 'Galaxy' },
  ],
  badgeAnims: [
    { id: 'shine', label: 'Shine' },
    { id: 'pulse', label: 'Pulse' },
    { id: 'spin-slow', label: 'Spin Slow' },
  ],
};
const EFFECT_SLOT_TEMPLATES = {
  frame: EFFECT_TEMPLATES.frames,
  name: EFFECT_TEMPLATES.nameEffects,
  bg: EFFECT_TEMPLATES.backgrounds,
  badgeAnim: EFFECT_TEMPLATES.badgeAnims,
};
const EFFECT_SLOT_COLUMNS = {
  frame: 'effect_frame', name: 'effect_name',
  bg: 'effect_bg', badgeAnim: 'effect_badge_anim',
};
const ALL_EFFECT_IDS = new Set(
  Object.values(EFFECT_TEMPLATES).flatMap((list) => list.map((t) => t.id)));
function validEffectId(slot, value) {
  const id = String(value || '').trim().toLowerCase();
  return EFFECT_SLOT_TEMPLATES[slot].some((t) => t.id === id) ? id : 'none';
}
function effectsOf(u) {
  const none = { frame: 'none', name: 'none', bg: 'none', badgeAnim: 'none' };
  if (!u) return none;
  const pick = (...keys) => {
    for (const k of keys) if (u[k] !== undefined && u[k] !== null) return u[k];
    return 'none';
  };
  return {
    frame: validEffectId('frame',
      pick('effect_frame', 'actor_effect_frame', 'owner_effect_frame', 'reported_effect_frame')),
    name: validEffectId('name',
      pick('effect_name', 'actor_effect_name', 'owner_effect_name', 'reported_effect_name')),
    bg: validEffectId('bg',
      pick('effect_bg', 'actor_effect_bg', 'owner_effect_bg', 'reported_effect_bg')),
    badgeAnim: validEffectId('badgeAnim',
      pick('effect_badge_anim', 'actor_effect_badge_anim',
        'owner_effect_badge_anim', 'reported_effect_badge_anim')),
  };
}
function grantedEffectsOf(u) {
  if (!u) return [];
  let raw = u.granted_effects ?? u.actor_granted_effects
    ?? u.owner_granted_effects ?? u.reported_granted_effects;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id) => ALL_EFFECT_IDS.has(id)))];
}
// {frame,name,bg,badgeAnim} partial input check karo. Galat id = 400.
function parseEffectsInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Send effects in the correct format.' };
  }
  const effects = {};
  for (const [key, value] of Object.entries(input)) {
    if (!Object.prototype.hasOwnProperty.call(EFFECT_SLOT_TEMPLATES, key)) {
      return { ok: false, error: `"${key}" is not an effect slot name. Send frame, name, bg or badgeAnim.` };
    }
    if (value === null) { effects[key] = 'none'; continue; }
    if (typeof value !== 'string') {
      return { ok: false, error: 'Send the effect value as text.' };
    }
    const id = value.trim().toLowerCase();
    if (id !== 'none' && !EFFECT_SLOT_TEMPLATES[key].some((t) => t.id === id)) {
      return { ok: false, error: `"${id}" is not a valid effect for this slot.` };
    }
    effects[key] = id;
  }
  return { ok: true, effects };
}
function parseGrantedEffectsInput(input) {
  if (!Array.isArray(input)) {
    return { ok: false, error: 'Send grantedEffects as a list.' };
  }
  if (input.length > 100) {
    return { ok: false, error: 'The grantedEffects list is too long.' };
  }
  const grantedEffects = [];
  for (const item of input) {
    if (typeof item !== 'string') {
      return { ok: false, error: 'Send only effect ids in grantedEffects.' };
    }
    const id = item.trim().toLowerCase();
    if (!ALL_EFFECT_IDS.has(id)) {
      return { ok: false, error: `"${id}" is not an effect template name.` };
    }
    if (!grantedEffects.includes(id)) grantedEffects.push(id);
  }
  return { ok: true, grantedEffects };
}
function activeNote(userId) {
  if (!userId) return null;
  try {
    return db.prepare('SELECT * FROM user_notes WHERE user_id = ? AND expires_at > ?')
      .get(userId, now()) || null;
  } catch { return null; }
}
// Language exchange ki list: profile/discover/moments me yahi bhasha-desh.
const LANGUAGES = ['Hindi','English','Spanish','French','German','Japanese','Korean',
  'Chinese','Arabic','Portuguese','Russian','Italian','Bengali','Tamil','Telugu',
  'Marathi','Urdu','Punjabi','Gujarati','Kannada','Malayalam','Turkish',
  'Indonesian','Vietnamese','Thai'];
const COUNTRIES = ['India','Pakistan','Bangladesh','Nepal','Sri Lanka','United States',
  'United Kingdom','Canada','Australia','UAE','Saudi Arabia','Japan','South Korea',
  'China','Spain','France','Germany','Italy','Brazil','Mexico','Russia','Turkey',
  'Indonesia','Egypt','Nigeria','Philippines','Vietnam','Thailand','Other'];
function ageGroupMismatch(a, b) {
  return !!(a && b && a.age_group && b.age_group && a.age_group !== b.age_group);
}
function publicUser(u) {
  if (!u) return null;
  const note = activeNote(u.id);
  return {
    id: u.id, name: u.name, username: u.username, about: u.about || '',
    avatar: avatarUrl(u), verified: verifiedOf(u),
    badge: badgeOf(u), title: titleOf(u), effects: effectsOf(u),
    isBot: isBotUser(u), botCategory: u.bot_category || null,
    nativeLanguage: u.native_language || '', learningLanguage: u.learning_language || '',
    country: u.country || '', ageGroup: u.age_group || '', proficiency: u.proficiency || '',
    interests: u.interests || '', learningGoals: u.learning_goals || '',
    cover: u.cover ? `/api/users/${encodeURIComponent(u.username || '')}/cover` : null,
    createdAt: u.created_at || null,
    showLastSeen: !!u.show_last_seen, readReceipts: !!u.read_receipts,
    lastSeenAt: u.show_last_seen ? u.last_seen_at : null,
    note: note ? note.body : null,
    noteExpiresAt: note ? note.expires_at : null,
  };
}
function meUser(u) {
  // grantedEffects sirf khud ko (aur admin view me) dikhta hai, public me nahi.
  return {
    ...publicUser(u), email: u.email, isAdmin: isAdminUser(u),
    profileComplete: !!(u.name && u.username),
    grantedEffects: grantedEffectsOf(u),
    discoverVisible: u.discover_visible === undefined ? true : !!u.discover_visible,
    strangerMessages: u.stranger_messages || 'everyone', dateOfBirth: u.date_of_birth || '',
    profileVisibility: u.profile_visibility || 'public', dailyGoalMinutes: u.daily_goal_minutes || 10,
    notifPrefs: (()=>{try{return JSON.parse(u.notif_prefs||'{}')}catch{return{}}})(),
    coinBalance: u.is_bot ? 0 : ensureCoinWallet(u.id).balance,
    coinUnlimited: isOwnerUser(u),
    ownerAssistantMode: isOwnerUser(u) ? ownerAssistantMode() : null,
    coinsFrozen: u.is_bot || isOwnerUser(u) ? false : !!ensureCoinWallet(u.id).frozen,
  };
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
function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('hex');
  try {
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sha256(token), userId, now() + SESSION_DAYS * 24 * 3600 * 1000, now(),
        String((req && req.headers && req.headers['user-agent']) || '').slice(0, 200),
        String((req && req.ip) || '').slice(0, 60), now());
  } catch {
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), userId, now() + SESSION_DAYS * 24 * 3600 * 1000, now());
  }
  setSessionCookie(res, token);
  return token;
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
  const text = `OpenTalk login code: ${code}\n\nThis code will expire in 5 minutes. Do not share it with anyone.\nIf you did not ask for this code, ignore this email.`;
  const html = `<div style="font-family:sans-serif;max-width:420px;margin:auto"><h2 style="color:#0b84e6">OpenTalk</h2><p>Your login code is:</p><p style="font-size:34px;font-weight:bold;letter-spacing:6px">${code}</p><p>This code will expire in 5 minutes. Do not share it with anyone.</p></div>`;
  // Brevo key lagi ho to wahi pehle — bina domain sabke email par OTP jayega.
  const brevoKey = getBrevoKey();
  if (brevoKey) {
    let resp;
    try {
      resp = await sendViaBrevo(brevoKey, { to: email, subject, text, html });
    } catch {
      return { ok: false, status: 502, error: 'Could not connect to the email service. Please try again in a little while.' };
    }
    if (resp.ok) return { ok: true };
    return { ok: false, status: 502, error: 'The code email could not be sent. Please try again in a little while.' };
  }
  const resendKey = getResendKey();
  if (!resendKey) {
    return { ok: false, status: 503, error: 'OTP setup is not done yet. The email key is not set on the server.' };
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
    return { ok: false, status: 502, error: 'Could not connect to the email service. Please try again in a little while.' };
  }
  if (resp.ok) return { ok: true };
  let detail = '';
  try { detail = (await resp.text()).slice(0, 300); } catch { /* ignore */ }
  const domainIssue = resp.status === 403 || /domain|testing|only send/i.test(detail);
  return {
    ok: false,
    status: 502,
    error: domainIssue
      ? 'Right now OTP can only go to the app owner email. After domain setup it will go to everyone.'
      : 'The code email could not be sent. Please try again in a little while.',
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
      scriptSrc: ["'self'", 'https://www.instagram.com'],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://i.ytimg.com',
        'https://www.instagram.com', 'https://*.cdninstagram.com', 'https://*.fbcdn.net'],
      frameSrc: ['https://www.youtube-nocookie.com', 'https://www.youtube.com',
        'https://www.instagram.com'],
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
// Carousel: 10 photo x 5 MB, base64 me ~67 MB tak ja sakta hai.
const jsonPostMedia = express.json({ limit: '72mb' });
const jsonChatMedia = express.json({ limit: '9mb' });
const jsonChatFile = express.json({ limit: '36mb' }); // 25 MB file base64 me
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/me/avatar') return jsonAvatar(req, res, next);
  if (req.method === 'PATCH' && /^\/api\/admin\/bots\/\d+$/.test(req.path)) return jsonAvatar(req, res, next);
  if (req.method === 'POST' && req.path === '/api/status/media') return jsonStatusMedia(req, res, next);
  if (req.method === 'POST' && req.path === '/api/posts') return jsonPostMedia(req, res, next);
  if (req.method === 'POST' && /^\/api\/chats\/\d+\/media$/.test(req.path)) return jsonChatMedia(req, res, next);
  if (req.method === 'POST' && /^\/api\/chats\/\d+\/file$/.test(req.path)) return jsonChatFile(req, res, next);
  if (req.method === 'POST' && /^\/api\/channels\/\d+\/posts$/.test(req.path)) return jsonChatMedia(req, res, next);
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
  if (!user) return res.status(401).json({ ok: false, error: 'Please log in first.' });
  if (user.suspended && !isAdminUser(user)) {
    return res.status(403).json({ ok: false, code: 'suspended', error: 'Your account has been suspended by the admin. If this looks like a mistake, contact support.' });
  }
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) {
    return res.status(403).json({ ok: false, code: 'not_admin', error: 'No admin access. This panel is only for the app owner.' });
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
    return res.status(403).json({ ok: false, error: 'First set your name and @username.', code: 'profile_incomplete' });
  }
  next();
}

const limiterMax = (prodMax) => (NODE_ENV === 'test' ? 10000 : prodMax);
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: limiterMax(30), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Too many tries. Please wait a little and try again.' },
});
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: limiterMax(10), standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${cleanEmail(req.body && req.body.email) || '?'}`,
  message: { ok: false, error: 'Too many codes requested. Please wait a little and try again.' },
});
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: limiterMax(600), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'That is too fast. Please wait a little and try again.' },
});
// Guest (bina login) sirf public Shorts/Instagram list dekh sakta hai.
const guestFeedLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: limiterMax(300), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'That is too fast. Please wait a little and try again.' },
});

app.get('/healthz', (req, res) => res.json({ ok: true, service: 'opentalk' }));
app.get('/api/site-status', (req, res) => {
  const settings = siteSettings();
  res.json({
    ok: true,
    maintenance: settings.maintenanceMode,
    registrationOpen: settings.registrationOpen,
    fileSharingEnabled: settings.fileSharingEnabled,
    fileMaxMb: settings.fileMaxMb,
    googleLoginConfigured: googleLoginConfigured(),
  });
});

// ------------------------------------------------- one-time admin setup
// Rao website ke /setup page par ek baar setup code + Resend key daalta hai.
// Setup ho jane ke baad ye rasta hamesha ke liye band ho jata hai.
const setupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Too many tries. Please wait a little and try again.' },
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
    return res.status(410).json({ ok: false, error: 'Setup is already done, this page is closed.' });
  }
  const t = now();
  if (t < setupLockedUntil) {
    const waitMin = Math.ceil((setupLockedUntil - t) / 60000);
    return res.status(429).json({ ok: false, error: `Setup is locked because of wrong codes. Try again in ${waitMin} minutes.` });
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
      return res.status(429).json({ ok: false, error: 'Wrong code entered 5 times. Setup is locked for 15 minutes.' });
    }
    return res.status(401).json({ ok: false, error: 'The setup code is wrong. Enter it again carefully.' });
  }
  if (!/^re_[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
    return res.status(400).json({ ok: false, error: 'This does not look like a Resend key. The key starts with "re_", copy and paste the full key.' });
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
          text: 'Congratulations! The email key is set on the OpenTalk website. OTP will now arrive at login.',
        }),
      });
    } catch {
      return res.status(502).json({ ok: false, error: 'Could not connect to Resend. Check the internet and try again, the key was not saved.' });
    }
    if (resp.status === 401) {
      return res.status(400).json({ ok: false, error: 'Resend did not accept this key (401). Make a new key on the Resend site and enter it, the key was not saved.' });
    }
    // 403 = sending-only (restricted) key: domains nahi dekh sakti, lekin email bhej sakti hai — ye sahi key hai.
    if (!resp.ok && resp.status !== 403) {
      return res.status(502).json({ ok: false, error: 'Resend did not reply properly. Try again in a little while, the key was not saved.' });
    }
  }
  setSetting('resend_api_key', apiKey);
  setSetting('setup_done', '1');
  setupFails = 0;
  res.json({ ok: true, message: 'Done! The email key is set. Now test OTP by entering your email on the login page.' });
});

// Brevo setup: Resend setup ho chuka ho tab bhi ye alag one-time code se chalega.
let brevoSetupFails = 0;
let brevoSetupLockedUntil = 0;
app.post('/api/admin/setup-brevo', setupLimiter, async (req, res) => {
  if (getSetting('brevo_setup_done') === '1') {
    return res.status(410).json({ ok: false, error: 'Brevo setup is already done, this page is closed.' });
  }
  const t = now();
  if (t < brevoSetupLockedUntil) {
    const waitMin = Math.ceil((brevoSetupLockedUntil - t) / 60000);
    return res.status(429).json({ ok: false, error: `Setup is locked because of wrong codes. Try again in ${waitMin} minutes.` });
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
      return res.status(429).json({ ok: false, error: 'Wrong code entered 5 times. Setup is locked for 15 minutes.' });
    }
    return res.status(401).json({ ok: false, error: 'The setup code is wrong. Enter it again carefully.' });
  }
  if (!/^xkeysib-[A-Za-z0-9_-]{10,200}$/.test(apiKey)) {
    return res.status(400).json({ ok: false, error: 'This does not look like a Brevo key. The key starts with "xkeysib-", copy and paste the full key.' });
  }
  // Key save karne se pehle asli test email bhejo.
  if (!(MAILER === 'stub' && NODE_ENV === 'test')) {
    let resp;
    try {
      resp = await sendViaBrevo(apiKey, {
        to: SUPPORT_EMAIL,
        subject: 'OpenTalk setup test',
        text: 'Congratulations! The Brevo key is set on the OpenTalk website. OTP will now go to everyone by email.',
      });
    } catch {
      return res.status(502).json({ ok: false, error: 'Could not connect to Brevo. Check the internet and try again, the key was not saved.' });
    }
    if (resp.status === 401 || resp.status === 403) {
      return res.status(400).json({ ok: false, error: `Brevo did not accept this key (${resp.status}). Make the correct API key on the Brevo site and enter it, the key was not saved.` });
    }
    if (!resp.ok) {
      return res.status(502).json({ ok: false, error: `The test email could not be sent through Brevo (${resp.status}). Check whether the sender email is verified in Brevo, the key was not saved.` });
    }
  }
  setSetting('brevo_api_key', apiKey);
  setSetting('brevo_setup_done', '1');
  brevoSetupFails = 0;
  res.json({ ok: true, message: 'Done! The Brevo key is set. OTP will now go to everyone by email. Test it on the login page.' });
});

// ---------------------------------------------------------------- auth
// ---------------------------------------------------------- Google login
// "Continue with Google": official OAuth 2.0 flow accounts.google.com par.
// Password kabhi OpenTalk me nahi aata; Google sirf verified email + naam
// deta hai. Client ID/secret sirf server env se aate hain, kabhi code,
// response ya log me nahi jate.
const GOOGLE_DEFAULT_REDIRECT_URI =
  'https://opentalk-production.up.railway.app/auth/google/callback';
function googleConfig() {
  return {
    clientId: String(process.env.GOOGLE_CLIENT_ID || '').trim(),
    clientSecret: String(process.env.GOOGLE_CLIENT_SECRET || '').trim(),
    authUrl: String(process.env.GOOGLE_AUTH_URL
      || 'https://accounts.google.com/o/oauth2/v2/auth').trim(),
    tokenUrl: String(process.env.GOOGLE_TOKEN_URL
      || 'https://oauth2.googleapis.com/token').trim(),
    userinfoUrl: String(process.env.GOOGLE_USERINFO_URL
      || 'https://openidconnect.googleapis.com/v1/userinfo').trim(),
  };
}
function googleLoginConfigured() {
  const c = googleConfig();
  return !!(c.clientId && c.clientSecret);
}
function googleRedirectUri(req) {
  const fromEnv = String(process.env.GOOGLE_REDIRECT_URI || '').trim();
  if (fromEnv) return fromEnv;
  if (IS_PROD) return GOOGLE_DEFAULT_REDIRECT_URI;
  if (req) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0].trim();
    if (host) return `${proto}://${host}/auth/google/callback`;
  }
  return GOOGLE_DEFAULT_REDIRECT_URI;
}
function googleErrorRedirect(res, code) {
  return res.redirect(302, `/?google_error=${encodeURIComponent(code)}`);
}
function setGoogleStateCookie(res, state) {
  const parts = [
    `ot_google_state=${encodeURIComponent(state)}`,
    'Path=/auth/google', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600',
  ];
  if (IS_PROD) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}
function clearGoogleStateCookie(res) {
  res.setHeader('Set-Cookie',
    'ot_google_state=; Path=/auth/google; HttpOnly; SameSite=Lax; Max-Age=0'
    + (IS_PROD ? '; Secure' : ''));
}

app.get('/auth/google', authLimiter, (req, res) => {
  const cfg = googleConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    // Setup baaki hai: button par bhi yahi saaf message dikhta hai.
    return googleErrorRedirect(res, 'setup');
  }
  const t = now();
  db.prepare('DELETE FROM oauth_states WHERE expires_at <= ?').run(t);
  const state = crypto.randomBytes(32).toString('hex');
  // PKCE: verifier sirf server DB me, challenge Google ko jata hai.
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  db.prepare(
    'INSERT INTO oauth_states (state_hash, code_verifier, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(sha256(state), verifier, t + 10 * 60 * 1000, t);
  setGoogleStateCookie(res, state);
  const url = new URL(cfg.authUrl);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', googleRedirectUri(req));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return res.redirect(302, url.toString());
});

app.get('/auth/google/callback', authLimiter, async (req, res) => {
  const cfg = googleConfig();
  if (!cfg.clientId || !cfg.clientSecret) return googleErrorRedirect(res, 'setup');
  if (req.query.error) {
    clearGoogleStateCookie(res);
    return googleErrorRedirect(res, 'cancelled');
  }
  const code = String(req.query.code || '');
  const state = String(req.query.state || '');
  const cookieState = parseCookies(req).ot_google_state || '';
  clearGoogleStateCookie(res);
  // CSRF: state cookie + query + DB teeno match, ek hi baar chalega.
  const stateOk = !!state && !!cookieState
    && state.length === cookieState.length
    && crypto.timingSafeEqual(Buffer.from(state), Buffer.from(cookieState));
  const row = stateOk
    ? db.prepare('SELECT * FROM oauth_states WHERE state_hash = ?').get(sha256(state))
    : null;
  if (row) db.prepare('DELETE FROM oauth_states WHERE state_hash = ?').run(sha256(state));
  if (!code || !row || row.expires_at <= now()) {
    return googleErrorRedirect(res, 'state');
  }
  let profile;
  try {
    const tokenResp = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code',
        code_verifier: row.code_verifier,
      }),
      signal: AbortSignal.timeout(10000),
    });
    const tokens = await tokenResp.json().catch(() => null);
    if (!tokenResp.ok || !tokens || !tokens.access_token) {
      return googleErrorRedirect(res, 'failed');
    }
    // id_token seedha Google token endpoint se TLS par aaya hai; phir bhi
    // aud/iss/exp check karo taaki galat app ka token na chale.
    if (tokens.id_token) {
      const parts = String(tokens.id_token).split('.');
      let claims = null;
      try {
        claims = JSON.parse(Buffer.from(parts[1] || '', 'base64url').toString('utf8'));
      } catch { claims = null; }
      const issOk = claims
        && ['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss);
      if (!claims || claims.aud !== cfg.clientId || !issOk
        || (claims.exp && claims.exp * 1000 <= now())) {
        return googleErrorRedirect(res, 'failed');
      }
    }
    const infoResp = await fetch(cfg.userinfoUrl, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    profile = await infoResp.json().catch(() => null);
    if (!infoResp.ok || !profile) return googleErrorRedirect(res, 'failed');
  } catch {
    return googleErrorRedirect(res, 'failed');
  }
  const email = cleanEmail(profile.email);
  const emailVerified = profile.email_verified === true
    || profile.email_verified === 'true';
  if (!email || !emailVerified) return googleErrorRedirect(res, 'unverified');
  if (email.endsWith('@bots.opentalk.invalid')) {
    return googleErrorRedirect(res, 'failed');
  }
  const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (existingUser && existingUser.is_bot) return googleErrorRedirect(res, 'failed');
  const settings = siteSettings();
  if (settings.maintenanceMode && email !== ADMIN_EMAIL) {
    return googleErrorRedirect(res, 'maintenance');
  }
  if (!settings.registrationOpen && !existingUser && email !== ADMIN_EMAIL) {
    return googleErrorRedirect(res, 'registration_closed');
  }
  if (existingUser && existingUser.suspended && email !== ADMIN_EMAIL) {
    return googleErrorRedirect(res, 'suspended');
  }
  let user = existingUser;
  if (!user) {
    const googleName = String(profile.name || '').trim().slice(0, 50) || null;
    const info = db.prepare('INSERT INTO users (email, name, created_at) VALUES (?, ?, ?)')
      .run(email, googleName, now());
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  } else if (!user.name && profile.name) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?')
      .run(String(profile.name).trim().slice(0, 50), user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
  if (email === ADMIN_EMAIL && badgeOf(user) === 'none') {
    db.prepare(
      `UPDATE users SET badge = 'owner', verified = 1,
         title = CASE WHEN title IS NULL OR title = '' THEN 'Founder' ELSE title END
       WHERE id = ?`
    ).run(user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
  createSession(res, user.id, req);
  // Profile (@username) na ho to app boot par profile banane ko aayega.
  return res.redirect(302, '/');
});

app.post('/api/auth/request-otp', otpLimiter, async (req, res) => {
  const email = cleanEmail(req.body && req.body.email);
  if (!email) return res.status(400).json({ ok: false, error: 'Enter a valid email.' });
  const botAccount = db.prepare('SELECT id FROM users WHERE email = ? AND is_bot = 1').get(email);
  if (botAccount || email.endsWith('@bots.opentalk.invalid')) {
    return res.status(403).json({ ok: false, code: 'bot_account', error: 'This is an OpenTalk bot account. Bots cannot log in.' });
  }
  const existing = db.prepare('SELECT * FROM otp_codes WHERE email = ?').get(email);
  const t = now();
  if (existing && t - existing.last_sent_at < OTP_COOLDOWN_MS) {
    const wait = Math.ceil((OTP_COOLDOWN_MS - (t - existing.last_sent_at)) / 1000);
    return res.status(429).json({ ok: false, error: `A code was just sent. Wait ${wait} seconds before asking again.`, retryAfterSeconds: wait });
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
  res.json({ ok: true, message: 'The code has been sent to your email. Check your inbox, and Spam/Promotions too.', expiresInSeconds: 300, resendAfterSeconds: 30 });
});

app.post('/api/auth/verify-otp', authLimiter, (req, res) => {
  const email = cleanEmail(req.body && req.body.email);
  const code = String((req.body && req.body.code) || '').replace(/\D/g, '');
  if (!email || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'Enter the email and 6-digit code correctly.' });
  }
  const row = db.prepare('SELECT * FROM otp_codes WHERE email = ?').get(email);
  const t = now();
  if (!row) return res.status(400).json({ ok: false, error: 'First ask for a code, then enter it.' });
  if (row.expires_at <= t) {
    db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email);
    return res.status(400).json({ ok: false, error: 'The code has expired. Ask for a new code.' });
  }
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    return res.status(429).json({ ok: false, error: 'Too many wrong tries. Ask for a new code.' });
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
      error: left > 0 ? `The code is wrong. ${left} tries left.` : 'The code is wrong. Now ask for a new code.',
      attemptsLeft: left,
    });
  }
  const existingUser = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if ((existingUser && existingUser.is_bot) || email.endsWith('@bots.opentalk.invalid')) {
    db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email);
    return res.status(403).json({ ok: false, code: 'bot_account', error: 'This is an OpenTalk bot account. Bots cannot log in.' });
  }
  const settings = siteSettings();
  if (settings.maintenanceMode && email !== ADMIN_EMAIL) {
    return res.status(403).json({
      ok: false, code: 'maintenance',
      error: 'The app is under maintenance right now. Log in again in a little while.',
    });
  }
  if (!settings.registrationOpen && !existingUser && email !== ADMIN_EMAIL) {
    return res.status(403).json({
      ok: false, code: 'registration_closed',
      error: 'New accounts are closed right now. Try again later.',
    });
  }
  db.prepare('DELETE FROM otp_codes WHERE email = ?').run(email);
  let user = existingUser;
  if (user && user.suspended && email !== ADMIN_EMAIL) {
    return res.status(403).json({ ok: false, code: 'suspended', error: 'Your account has been suspended by the admin. If this looks like a mistake, contact support.' });
  }
  if (!user) {
    const info = db.prepare('INSERT INTO users (email, created_at) VALUES (?, ?)').run(email, t);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  }
  if (email === ADMIN_EMAIL && badgeOf(user) === 'none') {
    db.prepare(
      `UPDATE users SET badge = 'owner', verified = 1,
         title = CASE WHEN title IS NULL OR title = '' THEN 'Founder' ELSE title END
       WHERE id = ?`
    ).run(user.id);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  }
  createSession(res, user.id, req);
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
    if (name.length < 1 || name.length > 50) return res.status(400).json({ ok: false, error: 'Keep the name between 1 and 50 characters.' });
    updates.name = name;
  }
  if (body.username !== undefined) {
    const username = String(body.username).trim().toLowerCase().replace(/^@/, '');
    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({ ok: false, error: 'Username must be 3-20 characters, only small letters, numbers and _ are allowed.' });
    }
    const taken = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, req.user.id);
    if (taken) return res.status(409).json({ ok: false, error: 'This @username is already taken by someone else. Try another one.' });
    updates.username = username;
  }
  if (body.about !== undefined) {
    const about = String(body.about).trim();
    if (about.length > 140) return res.status(400).json({ ok: false, error: 'Keep About under 140 characters.' });
    updates.about = about;
  }
  if (body.nativeLanguage !== undefined) {
    const v = String(body.nativeLanguage).trim();
    if (v && !LANGUAGES.includes(v)) return res.status(400).json({ ok: false, error: 'Choose your native language from the list.' });
    updates.native_language = v;
  }
  if (body.learningLanguage !== undefined) {
    const v = String(body.learningLanguage).trim();
    if (v && !LANGUAGES.includes(v)) return res.status(400).json({ ok: false, error: 'Choose the language you are learning from the list.' });
    updates.learning_language = v;
  }
  if (body.country !== undefined) {
    const v = String(body.country).trim();
    if (v && !COUNTRIES.includes(v)) return res.status(400).json({ ok: false, error: 'Choose your country from the list.' });
    updates.country = v;
  }
  if (body.ageGroup !== undefined) {
    const v = String(body.ageGroup).trim();
    if (!['', 'teen', 'adult'].includes(v)) return res.status(400).json({ ok: false, error: 'Choose your age group: 13-17 or 18+.' });
    updates.age_group = v;
  }
  if (body.discoverVisible !== undefined) updates.discover_visible = body.discoverVisible ? 1 : 0;
  if (body.strangerMessages !== undefined) {
    const v = String(body.strangerMessages).trim();
    if (!['everyone', 'followers', 'nobody'].includes(v)) {
      return res.status(400).json({ ok: false, error: 'Choose who can start a chat with you.' });
    }
    updates.stranger_messages = v;
  }
  if (body.proficiency !== undefined) {
    const v = String(body.proficiency).trim();
    if (!['', 'Beginner', 'Elementary', 'Intermediate', 'Advanced', 'Fluent'].includes(v)) return res.status(400).json({ ok: false, error: 'Choose your language level.' });
    updates.proficiency = v;
  }
  if (body.city !== undefined) updates.dating_city = String(body.city).trim().slice(0, 60);
  if (body.interests !== undefined) updates.interests = String(body.interests).trim().slice(0, 200);
  if (body.learningGoals !== undefined) updates.learning_goals = String(body.learningGoals).trim().slice(0, 200);
  if (body.dateOfBirth !== undefined) {
    const v = String(body.dateOfBirth).trim();
    if (v) {
      const d = new Date(v + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(d.getTime()) || d.getTime() > now()) return res.status(400).json({ ok: false, error: 'Enter a correct date of birth.' });
      const age = Math.floor((now() - d.getTime()) / (365.25 * 24 * 3600 * 1000));
      if (age < 13) return res.status(400).json({ ok: false, error: 'OpenTalk is for age 13 and above.' });
      updates.age_group = age < 18 ? 'teen' : 'adult';
    }
    updates.date_of_birth = v;
  }
  if (body.profileVisibility !== undefined) {
    const v = String(body.profileVisibility).trim();
    if (!['public', 'followers', 'private'].includes(v)) return res.status(400).json({ ok: false, error: 'Choose profile visibility.' });
    updates.profile_visibility = v;
  }
  if (body.dailyGoalMinutes !== undefined) {
    const v = Math.round(Number(body.dailyGoalMinutes));
    if (!(v >= 1 && v <= 600)) return res.status(400).json({ ok: false, error: 'Daily goal must be 1 to 600 minutes.' });
    updates.daily_goal_minutes = v;
  }
  if (body.notifPrefs !== undefined) {
    if (!body.notifPrefs || typeof body.notifPrefs !== 'object' || Array.isArray(body.notifPrefs)) return res.status(400).json({ ok: false, error: 'Send notification settings correctly.' });
    const prefs = {};
    for (const k of ['messages','followers','likes','comments','mentions','rooms','live','system']) prefs[k] = body.notifPrefs[k] !== false;
    updates.notif_prefs = JSON.stringify(prefs);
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

// Special Effects templates ki list (picker ke liye).
app.get('/api/effects/templates', (req, res) => {
  res.json({
    ok: true,
    frames: EFFECT_TEMPLATES.frames,
    nameEffects: EFFECT_TEMPLATES.nameEffects,
    backgrounds: EFFECT_TEMPLATES.backgrounds,
    badgeAnims: EFFECT_TEMPLATES.badgeAnims,
  });
});

// User khud apna effect chune, lekin sirf owner ke diye hue (granted) me se.
app.patch('/api/me/effects', requireAuth, writeLimiter, (req, res) => {
  const body = req.body || {};
  const input = (body.effects && typeof body.effects === 'object' && !Array.isArray(body.effects))
    ? body.effects : body;
  const parsed = parseEffectsInput(input);
  if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
  const keys = Object.keys(parsed.effects);
  if (!keys.length) {
    return res.status(400).json({ ok: false, error: 'No effect was chosen.' });
  }
  const granted = grantedEffectsOf(req.user);
  for (const key of keys) {
    const id = parsed.effects[key];
    if (id !== 'none' && !granted.includes(id)) {
      return res.status(403).json({
        ok: false, code: 'effect_not_granted',
        error: 'The owner has not given you this effect. It will work only when the owner gives it.',
      });
    }
  }
  const sql = `UPDATE users SET ${keys.map((k) => `${EFFECT_SLOT_COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`;
  db.prepare(sql).run(...keys.map((k) => parsed.effects[k]), req.user.id);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({
    ok: true, user: meUser(fresh),
    effects: effectsOf(fresh), grantedEffects: grantedEffectsOf(fresh),
    message: 'Effect applied.',
  });
});

app.delete('/api/me', requireAuth, (req, res) => {
  // asal deletion: profile, messages, status, sessions sab jata hai
  cleanupUserMediaFiles(req.user.id);
  db.prepare('DELETE FROM messages WHERE sender_id = ?').run(req.user.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user.id);
  res.setHeader('Set-Cookie', 'ot_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + (IS_PROD ? '; Secure' : ''));
  res.json({ ok: true, message: 'Your account and data have been deleted.' });
});


// Profile photo: client square resize karke chhoti JPEG bhejta hai.
// DB me data URL rehta hai; API payload me sirf chhota avatar URL jata hai.
const AVATAR_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/;
app.post('/api/me/avatar', requireAuth, requireProfile, (req, res) => {
  const avatar = req.body ? req.body.avatar : undefined;
  if (avatar === null || avatar === '') {
    db.prepare('UPDATE users SET avatar = NULL, avatar_updated_at = ? WHERE id = ?').run(now(), req.user.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({ ok: true, user: meUser(user), message: 'Profile photo removed.' });
  }
  if (typeof avatar !== 'string') {
    return res.status(400).json({ ok: false, error: 'Send a valid photo.' });
  }
  const match = AVATAR_RE.exec(avatar.trim());
  if (!match) {
    return res.status(400).json({ ok: false, error: 'The photo must be JPEG, PNG or WebP.' });
  }
  let bytes;
  try { bytes = Buffer.from(match[2], 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50 || bytes.length > 300 * 1024) {
    return res.status(400).json({ ok: false, error: 'The photo is too big. Choose a smaller photo.' });
  }
  const signatures = {
    jpeg: bytes[0] === 0xff && bytes[1] === 0xd8,
    png: bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    webp: bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
  };
  if (!signatures[match[1]]) {
    return res.status(400).json({ ok: false, error: 'This does not look like a real photo. Choose another photo.' });
  }
  db.prepare('UPDATE users SET avatar = ?, avatar_updated_at = ? WHERE id = ?')
    .run(`data:image/${match[1]};base64,${match[2]}`, now(), req.user.id);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ ok: true, user: meUser(user), message: 'Profile photo set.' });
});

app.get('/api/users/:username/avatar', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || botHiddenFromViewer(target, req.user) || !target.avatar) return res.status(404).json({ ok: false, error: 'Photo not found.' });
  const match = /^data:image\/(jpeg|png|webp|svg\+xml);base64,([A-Za-z0-9+/=]+)$/.exec(target.avatar);
  if (!match) return res.status(404).json({ ok: false, error: 'Photo not found.' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Generated bot DP SVG hai; sandbox header se usme script kabhi nahi chalegi.
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.type(`image/${match[1]}`).send(Buffer.from(match[2], 'base64'));
});

// Profile QR server par banta hai, kisi bahari QR service ko username nahi jata.
app.get('/api/users/:username/qr.png', requireAuth, requireProfile, async (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || botHiddenFromViewer(target, req.user)) return res.status(404).json({ ok: false, error: 'User not found.' });
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.get('host');
  const profileUrl = `${proto}://${host}/?u=${encodeURIComponent(target.username)}`;
  try {
    // Google Lens/camera scan ke liye: bada size, 4-module safed kinara (quiet zone),
    // shudh kaala-safed tez contrast aur achha galti-sudhar (Q) level.
    const png = await QRCode.toBuffer(profileUrl, {
      type: 'png', width: 1024, margin: 4, errorCorrectionLevel: 'Q',
      color: { dark: '#000000', light: '#ffffff' },
    });
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Disposition', `inline; filename="opentalk-${target.username}-qr.png"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('image/png').send(png);
  } catch {
    res.status(500).json({ ok: false, error: 'The QR code could not be made. Please try again.' });
  }
});

// ---------------------------------------------------------------- users
app.get('/api/users/search', requireAuth, requireProfile, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  const interest = String(req.query.interest || '').trim().slice(0, 60);
  const proficiency = String(req.query.proficiency || '').trim();
  const onlyNew = req.query.new === '1';
  if (q.length < 1) return res.json({ ok: true, users: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `SELECT u.* FROM users u
     WHERE (u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\')
       AND u.id != ? AND u.username IS NOT NULL AND u.suspended = 0
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
     ORDER BY (u.username LIKE ? ESCAPE '\\') DESC, u.verified DESC, u.username LIMIT 20`
  ).all(like, like, req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, `${q.replace(/[\\%_]/g, '\\$&')}%`);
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

// Chat tab: sabki ID list. Sirf asal user, fake koi nahi.
// Block aur age-group suraksha lagu; message ke liye match zaroori nahi.
app.get('/api/people', requireAuth, requireProfile, (req, res) => {
  const clean = (v) => String(v || '').trim().toLowerCase().slice(0, 60);
  const q = clean(req.query.q).replace(/^@/, '');
  const city = clean(req.query.city);
  const country = clean(req.query.country);
  const interest = clean(req.query.interest);
  const language = clean(req.query.language);
  const onlineOnly = req.query.online === '1';
  const like = (v) => `%${v.replace(/[\\%_]/g, '\\$&')}%`;
  const clauses = [];
  const params = [req.user.id, req.user.id, req.user.id];
  if (q) { clauses.push(`(u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\'
         OR lower(COALESCE(u.dating_city,'')) LIKE ? ESCAPE '\\'
         OR lower(COALESCE(u.country,'')) LIKE ? ESCAPE '\\')`); params.push(like(q), like(q), like(q), like(q)); }
  if (city) { clauses.push(`lower(COALESCE(u.dating_city,'')) LIKE ? ESCAPE '\\'`); params.push(like(city)); }
  if (country) { clauses.push(`lower(COALESCE(u.country,'')) LIKE ? ESCAPE '\\'`); params.push(like(country)); }
  if (interest) { clauses.push(`lower(COALESCE(u.interests,'')) LIKE ? ESCAPE '\\'`); params.push(like(interest)); }
  if (language) { clauses.push(`(lower(COALESCE(u.native_language,'')) LIKE ? ESCAPE '\\'
         OR lower(COALESCE(u.learning_language,'')) LIKE ? ESCAPE '\\')`); params.push(like(language), like(language)); }
  const visibleWhere = `u.id != ? AND u.username IS NOT NULL AND u.name IS NOT NULL
       AND u.suspended = 0 AND COALESCE(u.is_bot, 0) = 0
       AND NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1)
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))`;
  const rows = db.prepare(
    `SELECT u.* FROM users u
     WHERE ${visibleWhere}
       ${clauses.length ? 'AND ' + clauses.join(' AND ') : ''}
     ORDER BY u.verified DESC, u.last_seen_at DESC, u.id DESC
     LIMIT 100`
  ).all(...params);
  // Suggested ke paas wali ginti bhi asal presence se hai; search/filter se
  // badalti nahi aur fake count kabhi nahi banta.
  const onlineCount = db.prepare(
    `SELECT u.id, u.age_group FROM users u WHERE ${visibleWhere}`
  ).all(req.user.id, req.user.id, req.user.id)
    .filter((u) => !ageGroupMismatch(req.user, u)
      && presence.has(u.id) && presence.get(u.id).size > 0).length;
  const people = rows
    .filter((u) => !ageGroupMismatch(req.user, u))
    .map((u) => ({
      ...publicUser(u),
      city: u.dating_city || '',
      interests: String(u.interests || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 6),
      isFollowing: !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?').get(req.user.id, u.id),
      online: presence.has(u.id) && presence.get(u.id).size > 0,
    }))
    .filter((p) => !onlineOnly || p.online)
    .sort((a, b) => ((b.online ? 1 : 0) - (a.online ? 1 : 0)));
  const ownerRow = db.prepare(
    'SELECT * FROM users WHERE lower(email) = ? AND username IS NOT NULL AND name IS NOT NULL AND suspended = 0'
  ).get(ADMIN_EMAIL);
  const owner = ownerRow && ownerRow.id !== req.user.id && !isBlockedEither(req.user.id, ownerRow.id)
    ? { ...publicUser(ownerRow), isOwner: true,
        online: presence.has(ownerRow.id) && presence.get(ownerRow.id).size > 0,
        assistantMode: ownerAssistantMode(),
        assistantWillReply: ownerAssistantMode() !== 'off' }
    : null;
  res.json({ ok: true, people, onlineCount, owner });
});

function findUserByUsername(username) {
  const u = String(username || '').trim().toLowerCase().replace(/^@/, '');
  if (!USERNAME_RE.test(u)) return null;
  return db.prepare('SELECT * FROM users WHERE username = ?').get(u) || null;
}

app.post('/api/users/:username/block', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User not found.' });
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
    .run(req.user.id, target.id, now());
  db.prepare('DELETE FROM follows WHERE (follower_id=? AND following_id=?) OR (follower_id=? AND following_id=?)')
    .run(req.user.id, target.id, target.id, req.user.id);
  db.prepare('DELETE FROM close_friends WHERE (owner_id=? AND friend_id=?) OR (owner_id=? AND friend_id=?)')
    .run(req.user.id, target.id, target.id, req.user.id);
  try {
    db.prepare(`UPDATE dating_matches SET status = 'unmatched', updated_at = ?
      WHERE (user_low = ? AND user_high = ?) OR (user_low = ? AND user_high = ?)`)
      .run(now(), Math.min(req.user.id, target.id), Math.max(req.user.id, target.id),
        Math.min(req.user.id, target.id), Math.max(req.user.id, target.id));
    db.prepare('DELETE FROM dating_swipes WHERE (swiper_id=? AND target_id=?) OR (swiper_id=? AND target_id=?)')
      .run(req.user.id, target.id, target.id, req.user.id);
  } catch { /* dating table purane DB me migration ke baad banta hai */ }
  res.json({ ok: true, message: `@${target.username} has been blocked.` });
});
app.delete('/api/users/:username/block', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, target.id);
  res.json({ ok: true, message: `@${target.username} has been unblocked.` });
});
app.post('/api/users/:username/report', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User not found.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Write the reason for the report.' });
  db.prepare('INSERT INTO reports (reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?)')
    .run(req.user.id, target.id, reason, now());
  res.json({ ok: true, message: 'Report received. Thank you.' });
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
    return isCaller ? `${icon} ${label} • Rejected` : `${icon} ${label} • You rejected it`;
  }
  return isCaller ? `${icon} ${label} • No answer` : `${icon} Missed ${video ? 'video' : 'voice'} call`;
}
function messagePreviewBody(m, userId) {
  if (!m) return '';
  if (m.deleted_everyone) return 'This message was deleted';
  if (m.type === 'call') return callMessageBody(m, userId);
  if (m.type === 'gif') return 'GIF';
  if (m.body) return m.body;
  if (m.type === 'image') return '📷 Photo';
  if (m.type === 'audio') return '🎤 Voice message';
  if (m.type === 'video') return '🎥 Video';
  if (m.type === 'file') return `📎 ${m.media_name || 'File'}`;
  if (m.type === 'poll') return `Poll: ${m.body || ''}`;
  if (m.type === 'location') return m.body ? `Location: ${m.body}` : 'Shared location';
  if (m.type === 'gift') return m.body || 'Sent a gift';
  if (m.type === 'gif') return 'GIF';
  return m.body || '';
}
function chatSummary(chat, userId) {
  const adminFlag = isAdminViewerId(userId) ? 1 : 0;
  const last = db.prepare(
    `SELECT * FROM messages WHERE chat_id = ?
       AND (? = 1 OR sender_id IS NULL OR sender_id = ? OR NOT EXISTS (
         SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
         WHERE hbs.user_id = messages.sender_id AND hbu.is_bot = 1
           AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = messages.id AND d.user_id = ?)
     ORDER BY id DESC LIMIT 1`).get(chat.id, adminFlag, userId, userId);
  const member = db.prepare('SELECT last_read_message_id, pinned, archived, muted, wallpaper FROM chat_members WHERE chat_id=? AND user_id=?')
    .get(chat.id, userId);
  const unread = db.prepare(
    `SELECT COUNT(*) AS c FROM messages WHERE chat_id=? AND id > ?
       AND (COALESCE(actor_id, sender_id) IS NULL OR COALESCE(actor_id, sender_id) != ?)
       AND (? = 1 OR sender_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
         WHERE hbs.user_id = messages.sender_id AND hbu.is_bot = 1
           AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = messages.id AND d.user_id = ?)`
  ).get(chat.id, member ? member.last_read_message_id : 0, userId, adminFlag, userId).c;
  let title = chat.name;
  let other = null;
  if (chat.type === 'saved') title = 'Saved Messages';
  if (chat.type === 'dm') {
    const otherRow = db.prepare(
      `SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id
       WHERE cm.chat_id = ? AND cm.user_id != ? LIMIT 1`
    ).get(chat.id, userId);
    other = otherRow ? {
      ...publicUser(otherRow),
      isFollowing: isFollowing(userId, otherRow.id),
      online: presence.has(otherRow.id) && presence.get(otherRow.id).size > 0,
    } : null;
    title = other ? (other.name || `@${other.username}`) : 'Deleted user';
  }
  const memberCount = db.prepare(
    `SELECT COUNT(*) AS c FROM chat_members cm WHERE cm.chat_id = ?
       AND (? = 1 OR cm.user_id = ? OR NOT EXISTS (
         SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
         WHERE hbs.user_id = cm.user_id AND hbu.is_bot = 1
           AND COALESCE(hbs.hidden_from_users, 0) = 1))`
  ).get(chat.id, adminFlag, userId).c;
  let pinnedMessage = null;
  if (chat.pinned_message_id) {
    const pm = db.prepare('SELECT * FROM messages WHERE id = ? AND chat_id = ?').get(chat.pinned_message_id, chat.id);
    if (pm && !pm.deleted_everyone) {
      const ps = pm.sender_id ? db.prepare('SELECT name FROM users WHERE id = ?').get(pm.sender_id) : null;
      pinnedMessage = { id: pm.id, body: messagePreviewBody(pm, userId), senderName: ps ? ps.name : 'OpenTalk' };
    }
  }
  return {
    id: chat.id, type: chat.type, title, other, memberCount,
    pinned: !!(member && member.pinned),
    archived: !!(member && member.archived),
    muted: !!(member && member.muted),
    wallpaper: (member && member.wallpaper) || 'default',
    pinnedMessage,
    disappearingSeconds: chat.disappearing_seconds || 0,
    lastMessage: last ? { id: last.id, body: messagePreviewBody(last, userId), senderId: last.sender_id, type: last.type || 'text', createdAt: last.created_at } : null,
    unread, createdAt: chat.created_at,
  };
}

app.get('/api/chats', requireAuth, requireProfile, (req, res) => {
  const chats = db.prepare(
    `SELECT c.* FROM chats c JOIN chat_members cm ON cm.chat_id = c.id
     WHERE cm.user_id = ? ORDER BY c.id DESC`
  ).all(req.user.id);
  const visibleChats = chats.filter((c) => {
    if (c.type !== 'dm' || isAdminUser(req.user)) return true;
    const otherId = chatMembers(c.id).find((uid) => uid !== req.user.id);
    return !botHiddenFromViewer(otherId, req.user);
  });
  const list = visibleChats.map(c => chatSummary(c, req.user.id));
  list.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const ta = a.lastMessage ? a.lastMessage.createdAt : a.createdAt;
    const tb = b.lastMessage ? b.lastMessage.createdAt : b.createdAt;
    return tb - ta;
  });
  res.json({ ok: true, chats: list });
});

app.post('/api/chats/dm', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || botHiddenFromViewer(target, req.user)) return res.status(404).json({ ok: false, error: 'No user with this @username was found.' });
  if (target.id === req.user.id) return res.status(400).json({ ok: false, error: 'You cannot chat with yourself.' });
  if (target.suspended) return res.status(403).json({ ok: false, error: 'This user is suspended right now.' });
  if (isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot chat with this user.' });
  }
  const existing = db.prepare(
    `SELECT c.* FROM chats c
     JOIN chat_members a ON a.chat_id = c.id AND a.user_id = ?
     JOIN chat_members b ON b.chat_id = c.id AND b.user_id = ?
     WHERE c.type = 'dm' LIMIT 1`
  ).get(req.user.id, target.id);
  if (existing) return res.json({ ok: true, chat: chatSummary(existing, req.user.id) });
  if (ageGroupMismatch(req.user, target)) {
    return res.status(403).json({ ok: false, code: 'age_group',
      error: 'For safety, a new chat cannot start between a 13-17 and an 18+ account.' });
  }
  const strangerRule = target.stranger_messages || 'everyone';
  if (strangerRule === 'nobody') {
    return res.status(403).json({ ok: false, code: 'stranger_messages',
      error: 'This user does not accept new chats from people they do not know.' });
  }
  if (strangerRule === 'followers'
      && !db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND following_id=?')
        .get(target.id, req.user.id)) {
    return res.status(403).json({ ok: false, code: 'stranger_messages',
      error: 'This user only accepts new chats from people they follow.' });
  }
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
  if (name.length < 1 || name.length > 60) return res.status(400).json({ ok: false, error: 'Keep the group name between 1 and 60 characters.' });
  const usernames = Array.isArray(req.body && req.body.usernames) ? req.body.usernames : [];
  const members = [];
  for (const un of usernames.slice(0, 100)) {
    const u = findUserByUsername(un);
    if (!u || botHiddenFromViewer(u, req.user)) return res.status(404).json({ ok: false, error: `@${String(un).replace(/^@/, '')} user was not found.` });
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
      `SELECT cm.last_read_message_id, u.read_receipts FROM chat_members cm
       JOIN users u ON u.id = cm.user_id WHERE cm.chat_id=? AND cm.user_id != ?`
    ).all(m.chat_id, userId);
    const meRow = db.prepare('SELECT read_receipts FROM users WHERE id = ?').get(userId);
    if (others.length && meRow && meRow.read_receipts
        && others.every(o => o.read_receipts && o.last_read_message_id >= m.id)) status = 'read';
    else if (m.delivered_at) status = 'delivered';
  }
  const sender = m.sender_id
    ? db.prepare('SELECT name, username, avatar, avatar_updated_at, verified, badge, title, effect_frame, effect_name, effect_bg, effect_badge_anim FROM users WHERE id = ?').get(m.sender_id)
    : null;
  const deleted = !!m.deleted_everyone;
  let replyTo = null;
  if (m.reply_to_id) {
    const r = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.reply_to_id);
    if (r && r.chat_id === m.chat_id) {
      const rs = r.sender_id
        ? db.prepare('SELECT name FROM users WHERE id = ?').get(r.sender_id) : null;
      const replyHidden = db.prepare(
        'SELECT 1 FROM message_deletions WHERE message_id = ? AND user_id = ?').get(r.id, userId);
      replyTo = {
        id: r.id,
        body: (r.deleted_everyone || replyHidden) ? 'This message was deleted' : messagePreviewBody(r, userId),
        senderName: rs ? rs.name : 'Deleted user',
        type: r.type || 'text',
      };
    }
  }
  const reactions = deleted ? [] : db.prepare(
    `SELECT emoji, COUNT(*) AS c,
       MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
     FROM message_reactions WHERE message_id = ? GROUP BY emoji ORDER BY MIN(created_at) ASC`
  ).all(userId, m.id).map((r) => ({ emoji: r.emoji, count: r.c, mine: !!r.mine }));
  let poll = null;
  if (!deleted && m.type === 'poll') {
    let options = [];
    try { options = JSON.parse(m.poll_options || '[]'); } catch { options = []; }
    const votes = db.prepare(
      'SELECT option_index, COUNT(*) AS c FROM poll_votes WHERE message_id = ? GROUP BY option_index'
    ).all(m.id);
    const mine = db.prepare('SELECT option_index FROM poll_votes WHERE message_id = ? AND user_id = ?')
      .get(m.id, userId);
    poll = {
      options: options.map((label, i) => ({
        label, votes: (votes.find((v) => v.option_index === i) || {}).c || 0,
      })),
      totalVotes: votes.reduce((a, v) => a + v.c, 0),
      myVote: mine ? mine.option_index : null,
    };
  }
  const corrections = deleted ? [] : db.prepare(
    `SELECT c.id, c.corrected_text, c.note, c.created_at, c.user_id,
       u.name AS author_name, u.username AS author_username
     FROM message_corrections c JOIN users u ON u.id = c.user_id
     WHERE c.message_id = ? ORDER BY c.id ASC LIMIT 20`).all(m.id).map((c) => ({
      id: c.id, correctedText: c.corrected_text, note: c.note || '',
      authorId: c.user_id, authorName: c.author_name, authorUsername: c.author_username,
      mine: c.user_id === userId, createdAt: c.created_at,
    }));
  const starred = !deleted && !!db.prepare(
    'SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?').get(userId, m.id);
  return {
    id: m.id, chatId: m.chat_id, senderId: m.sender_id, actorId: m.actor_id || m.sender_id,
    clientMsgId: m.client_msg_id || null,
    senderName: sender ? sender.name : 'Deleted user',
    senderUsername: sender ? sender.username : null,
    senderAvatar: sender ? avatarUrl(sender) : null,
    senderVerified: verifiedOf(sender),
    senderBadge: badgeOf(sender),
    senderTitle: titleOf(sender),
    senderEffects: effectsOf(sender),
    effects: effectsOf(sender),
    type: m.type || 'text',
    callKind: m.call_kind || null,
    callStatus: m.call_status || null,
    callDuration: m.call_duration || 0,
    body: deleted ? 'This message was deleted'
      : (m.type === 'call' ? callMessageBody(m, userId) : m.body),
    caption: deleted ? '' : (m.body || ''),
    mediaUrl: !deleted && m.media_path ? `/api/messages/${m.id}/media` : null,
    mediaMime: deleted ? null : (m.media_mime || null),
    mediaType: !deleted && m.media_path ? (m.type || null) : null,
    durationSeconds: deleted ? null : (m.duration_seconds || null),
    fileName: deleted ? null : (m.media_name || null),
    fileSize: deleted ? null : (m.media_size || null),
    downloadUrl: !deleted && m.media_path ? `/api/messages/${m.id}/download` : null,
    dangerousFile: !deleted && isDangerousFileName(m.media_name),
    replyTo,
    editedAt: m.edited_at || null,
    deletedEveryone: deleted,
    forwarded: !!m.forwarded,
    starred,
    corrections,
    poll,
    location: !deleted && m.type === 'location' && m.location_lat !== null && m.location_lat !== undefined
      ? { lat: m.location_lat, lng: m.location_lng } : null,
    gift: !deleted && m.type === 'gift' ? giftForMessage(m) : null,
    aiAssistant: !deleted && !!m.ai_assistant,
    gifUrl: !deleted && m.type === 'gif' && GIF_BY_ID.has(m.body) ? GIF_BY_ID.get(m.body).url : null,
    gifLabel: !deleted && m.type === 'gif' && GIF_BY_ID.has(m.body) ? GIF_BY_ID.get(m.body).label : null,
    expiresAt: m.expires_at || null,
    reactions,
    createdAt: m.created_at, status,
  };
}

app.get('/api/chats/:id/messages', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isInteger(chatId) || !isMember(chatId, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Chat not found.' });
  }
  const chatRow = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (chatRow && chatRow.type === 'dm' && !isAdminUser(req.user)) {
    const otherId = chatMembers(chatId).find((uid) => uid !== req.user.id);
    if (botHiddenFromViewer(otherId, req.user)) {
      return res.status(404).json({ ok: false, error: 'Chat not found.' });
    }
  }
  const before = Number(req.query.before) || null;
  const limit = Math.min(Number(req.query.limit) || 50, 100);
  const notHidden = 'NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = messages.id AND d.user_id = ?)';
  const senderVisible = `(? = 1 OR sender_id IS NULL OR sender_id = ? OR NOT EXISTS (
    SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
    WHERE hbs.user_id = messages.sender_id AND hbu.is_bot = 1
      AND COALESCE(hbs.hidden_from_users, 0) = 1))`;
  const adminFlag = isAdminUser(req.user) ? 1 : 0;
  const rows = before
    ? db.prepare(`SELECT * FROM messages WHERE chat_id=? AND id < ? AND ${senderVisible} AND ${notHidden} ORDER BY id DESC LIMIT ?`).all(chatId, before, adminFlag, req.user.id, req.user.id, limit)
    : db.prepare(`SELECT * FROM messages WHERE chat_id=? AND ${senderVisible} AND ${notHidden} ORDER BY id DESC LIMIT ?`).all(chatId, adminFlag, req.user.id, req.user.id, limit);
  rows.reverse();
  // history khulna = delivered
  db.prepare('UPDATE messages SET delivered_at = ? WHERE chat_id=? AND delivered_at IS NULL AND (sender_id IS NULL OR sender_id != ?)')
    .run(now(), chatId, req.user.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  const members = db.prepare(
    `SELECT u.* FROM chat_members cm JOIN users u ON u.id = cm.user_id WHERE cm.chat_id = ?`
  ).all(chatId).filter((u) => !botHiddenFromViewer(u, req.user)).map(u => ({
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

function validateClientMsgId(value) {
  if (value === undefined || value === null || value === '') return { ok: true, id: null };
  const id = String(value).trim();
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(id)) {
    return { ok: false, error: 'The message could not be sent. Please try again.' };
  }
  return { ok: true, id };
}
function findMessageByClientMsgId(senderId, clientMsgId) {
  if (!clientMsgId) return null;
  return db.prepare('SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?')
    .get(senderId, clientMsgId) || null;
}
function insertMessage(chatId, senderId, body, opts = {}) {
  // Retry par wahi clientMsgId aaye to purana message hi wapas karo;
  // caller duplicateClientMsg dekh kar dobara broadcast nahi karta.
  if (opts.clientMsgId) {
    const existing = findMessageByClientMsgId(senderId, opts.clientMsgId);
    if (existing) { existing.duplicateClientMsg = true; return existing; }
  }
  const t = now();
  const othersOnline = chatMembers(chatId).some(
    uid => uid !== senderId && presence.has(uid) && presence.get(uid).size > 0
  );
  const chatRow = db.prepare('SELECT disappearing_seconds FROM chats WHERE id = ?').get(chatId);
  const expiresAt = chatRow && chatRow.disappearing_seconds > 0 && (opts.type || 'text') !== 'system'
    ? t + chatRow.disappearing_seconds * 1000 : null;
  const info = db.prepare(
    `INSERT INTO messages
       (chat_id, sender_id, actor_id, type, body, media_mime, media_path, media_size,
        duration_seconds, reply_to_id, forwarded, delivered_at, created_at, media_name,
        poll_options, location_lat, location_lng, expires_at, gift_id, gift_event_id,
        client_msg_id, ai_assistant)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(chatId, senderId, senderId, opts.type || 'text', body,
    opts.mediaMime || null, opts.mediaPath || null, opts.mediaSize || null,
    opts.durationSeconds || null, opts.replyToId || null,
    opts.forwarded ? 1 : 0, othersOnline ? t : null, t, opts.mediaName || null,
    opts.pollOptions ? JSON.stringify(opts.pollOptions) : null,
    opts.locationLat !== undefined ? opts.locationLat : null,
    opts.locationLng !== undefined ? opts.locationLng : null,
    expiresAt, opts.giftId || null, opts.giftEventId || null, opts.clientMsgId || null,
    opts.aiAssistant ? 1 : 0);
  return db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
}
function validateReplyTo(chatId, replyToId, userId) {
  if (replyToId === undefined || replyToId === null || replyToId === '') return { ok: true, id: null };
  const id = Number(replyToId);
  if (!Number.isInteger(id)) return { ok: false, error: 'The message you are replying to is not valid.' };
  const r = db.prepare('SELECT id, deleted_everyone FROM messages WHERE id = ? AND chat_id = ?').get(id, chatId);
  const hidden = r && userId && db.prepare(
    'SELECT 1 FROM message_deletions WHERE message_id = ? AND user_id = ?').get(id, userId);
  if (!r || r.deleted_everyone || hidden) {
    return { ok: false, error: 'The message you are replying to was not found in this chat.' };
  }
  return { ok: true, id };
}
function broadcastMessage(m) {
  for (const uid of chatMembers(m.chat_id)) {
    if (uid !== m.sender_id && botHiddenFromViewer(m.sender_id, uid)) continue;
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
    return { ok: false, error: 'Your account is suspended, the message cannot be sent.' };
  }
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  if (!chat || !isMember(chatId, userId)) return { ok: false, error: 'Chat not found.' };
  if (chat.type === 'dm') {
    const other = chatMembers(chatId).find(uid => uid !== userId);
    if (other && botHiddenFromViewer(other, userId)) return { ok: false, error: 'Chat not found.' };
    if (other && isBlockedEither(userId, other)) return { ok: false, error: 'Messages cannot be sent to this user.' };
    if (other) {
      const o = db.prepare('SELECT suspended FROM users WHERE id = ?').get(other);
      if (o && o.suspended) return { ok: false, error: 'This user is suspended right now, the message cannot be sent.' };
    }
  }
  return { ok: true, chat };
}

app.post('/api/chats/:id/messages', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const clientMsg = validateClientMsgId(req.body && req.body.clientMsgId);
  if (!clientMsg.ok) return res.status(400).json({ ok: false, error: clientMsg.error });
  const alreadySent = findMessageByClientMsgId(req.user.id, clientMsg.id);
  if (alreadySent) {
    // Wahi message dobara aaya (retry): purana wapas, dobara broadcast nahi.
    return res.json({ ok: true, duplicate: true, message: messageView(alreadySent, req.user.id) });
  }
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const reply = validateReplyTo(chatId, req.body && req.body.replyToId, req.user.id);
  if (!reply.ok) return res.status(400).json({ ok: false, error: reply.error });
  let body = validateBody(req.body && req.body.body);
  const opts = { replyToId: reply.id, clientMsgId: clientMsg.id };
  let copiedFile = null;
  const fwdId = req.body && req.body.forwardedFromMessageId;
  if (fwdId !== undefined && fwdId !== null && fwdId !== '') {
    const src = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(fwdId));
    const srcHidden = src && db.prepare(
      'SELECT 1 FROM message_deletions WHERE message_id = ? AND user_id = ?').get(src.id, req.user.id);
    if (!src || src.deleted_everyone || src.type === 'gift' || srcHidden || !isMember(src.chat_id, req.user.id)
        || (src.sender_id && src.sender_id !== req.user.id && isBlockedEither(req.user.id, src.sender_id))) {
      return res.status(404).json({ ok: false, error: 'The message to forward was not found.' });
    }
    opts.forwarded = true;
    if (!body) body = src.body || '';
    if (src.media_path && ['image', 'audio', 'video', 'file'].includes(src.type)) {
      const ext = path.extname(src.media_path) || '';
      copiedFile = `${crypto.randomBytes(16).toString('hex')}${ext}`;
      try {
        fs.copyFileSync(path.join(CHAT_MEDIA_DIR, path.basename(src.media_path)),
          path.join(CHAT_MEDIA_DIR, copiedFile));
      } catch {
        return res.status(404).json({ ok: false, error: 'The media to forward was not found.' });
      }
      opts.type = src.type;
      opts.mediaMime = src.media_mime;
      opts.mediaPath = copiedFile;
      opts.mediaSize = src.media_size;
      opts.durationSeconds = src.duration_seconds;
      opts.mediaName = src.media_name || null;
    } else if (src.type === 'call' && !body) {
      body = callMessageBody(src, req.user.id);
    } else if (src.type === 'poll') {
      opts.type = 'poll';
      try { opts.pollOptions = JSON.parse(src.poll_options || '[]'); } catch { opts.pollOptions = []; }
      if (!body) body = src.body || '';
    } else if (src.type === 'location') {
      opts.type = 'location';
      opts.locationLat = src.location_lat;
      opts.locationLng = src.location_lng;
      if (!body) body = src.body || '';
    }
  }
  if (!body && !opts.mediaPath) {
    if (copiedFile) { try { fs.unlinkSync(path.join(CHAT_MEDIA_DIR, copiedFile)); } catch { /* ignore */ } }
    return res.status(400).json({ ok: false, error: 'The message is empty or too long.' });
  }
  if (body && body.length > 4000) return res.status(400).json({ ok: false, error: 'The message is empty or too long.' });
  if (body && wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const m = insertMessage(chatId, req.user.id, body || '', opts);
  if (!m.duplicateClientMsg) {
    broadcastMessage(m);
    if (body && !opts.mediaPath) maybeOwnerAssistantReply(check.chat, req.user, body);
  } else if (copiedFile) {
    try { fs.unlinkSync(path.join(CHAT_MEDIA_DIR, copiedFile)); } catch { /* ignore */ }
  }
  res.json({ ok: true, duplicate: !!m.duplicateClientMsg, message: messageView(m, req.user.id) });
});

app.post('/api/chats/:id/read', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  if (!isMember(chatId, req.user.id)) return res.status(404).json({ ok: false, error: 'Chat not found.' });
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
function isCloseFriend(ownerId, friendId) {
  return !!db.prepare('SELECT 1 FROM close_friends WHERE owner_id=? AND friend_id=?')
    .get(ownerId, friendId);
}
function statusVisibleTo(status, userId) {
  if (!status || status.expires_at <= now()) return false;
  if (status.user_id === userId) return true;
  if (botHiddenFromViewer(status.user_id, userId)) return false;
  if (status.suspended) return false;
  if (isBlockedEither(userId, status.user_id)) return false;
  if (status.audience === 'close' && !isCloseFriend(status.user_id, userId)) return false;
  return true;
}
function parseAudienceSticker(body) {
  const audience = body && body.audience !== undefined ? String(body.audience) : 'public';
  if (!['public', 'close'].includes(audience)) {
    return { ok: false, error: 'Keep the status audience as public or close.' };
  }
  const raw = body && body.sticker;
  if (raw === undefined || raw === null) return { ok: true, audience, sticker: null };
  if (typeof raw !== 'object') return { ok: false, error: 'Send a valid sticker.' };
  const question = String(raw.question || '').trim();
  if (!question || question.length > 120) {
    return { ok: false, error: 'Keep the sticker question between 1 and 120 characters.' };
  }
  if (raw.type === 'poll') {
    const optionA = String(raw.optionA || '').trim();
    const optionB = String(raw.optionB || '').trim();
    if (!optionA || optionA.length > 40 || !optionB || optionB.length > 40) {
      return { ok: false, error: 'Keep both poll options between 1 and 40 characters.' };
    }
    return { ok: true, audience, sticker: { type: 'poll', question, optionA, optionB, emoji: null } };
  }
  if (raw.type === 'question') {
    return { ok: true, audience, sticker: { type: 'question', question, optionA: null, optionB: null, emoji: null } };
  }
  if (raw.type === 'slider') {
    const emoji = String(raw.emoji || '🔥').trim().slice(0, 8) || '🔥';
    return { ok: true, audience, sticker: { type: 'slider', question, optionA: null, optionB: null, emoji } };
  }
  return { ok: false, error: 'Keep the sticker type as poll, question or slider.' };
}
function stickerView(s, userId) {
  if (!s.sticker_type) return null;
  const mine = s.user_id === userId;
  const out = {
    type: s.sticker_type, question: s.sticker_question || '',
    optionA: s.sticker_option_a || null, optionB: s.sticker_option_b || null,
    emoji: s.sticker_emoji || null,
    myVote: null, counts: null, total: null, sliderAvg: null, mySlider: null,
  };
  if (s.sticker_type === 'poll') {
    const my = db.prepare('SELECT option FROM status_poll_votes WHERE status_id=? AND user_id=?')
      .get(s.id, userId);
    out.myVote = my ? my.option : null;
    if (mine || my) {
      const a = db.prepare("SELECT COUNT(*) AS c FROM status_poll_votes WHERE status_id=? AND option='a'").get(s.id).c;
      const b = db.prepare("SELECT COUNT(*) AS c FROM status_poll_votes WHERE status_id=? AND option='b'").get(s.id).c;
      out.counts = { a, b };
      out.total = a + b;
    }
  }
  if (s.sticker_type === 'slider') {
    const my = db.prepare('SELECT value FROM status_slider_votes WHERE status_id=? AND user_id=?')
      .get(s.id, userId);
    out.mySlider = my ? my.value : null;
    if (mine || my) {
      const row = db.prepare(
        'SELECT AVG(value) AS avg, COUNT(*) AS c FROM status_slider_votes WHERE status_id=?').get(s.id);
      out.sliderAvg = row.c ? Math.round(row.avg) : null;
      out.total = row.c;
    }
  }
  return out;
}
function statusView(s, userId) {
  return {
    id: s.id, userId: s.user_id, name: s.name, username: s.username, avatar: avatarUrl(s), verified: verifiedOf(s), badge: badgeOf(s), title: titleOf(s), effects: effectsOf(s),
    type: s.type || 'text', body: s.body || '', caption: s.body || '',
    mediaUrl: s.media_path ? `/api/statuses/${s.id}/media` : null,
    mediaMime: s.media_mime || null,
    durationSeconds: s.duration_seconds || null,
    audience: s.audience || 'public', cardStyle: s.card_style || null,
    isBot: !!s.is_bot, botCategory: s.bot_category || null,
    closeFriends: (s.audience || 'public') === 'close',
    sticker: stickerView(s, userId),
    createdAt: s.created_at, expiresAt: s.expires_at,
    mine: s.user_id === userId,
    seen: s.user_id === userId ? true : !!s.seen_at,
    viewCount: s.view_count || 0,
  };
}
function getStatusRow(id) {
  return db.prepare(
    `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended, u.is_bot, u.bot_category
     FROM statuses s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
  ).get(id);
}
app.post('/api/status', requireAuth, requireProfile, writeLimiter, (req, res) => {
  cleanupExpiredStatuses();
  const body = String((req.body && req.body.body) || '').trim();
  const parsed = parseAudienceSticker(req.body || {});
  if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
  if ((!body && !parsed.sticker) || body.length > 280) return res.status(400).json({ ok: false, error: 'Keep the status between 1 and 280 characters.' });
  if (wordFilterHit(body) || (parsed.sticker && wordFilterHit(parsed.sticker.question))) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const t = now();
  const st = parsed.sticker;
  const info = db.prepare(
    `INSERT INTO statuses
       (user_id, body, type, audience, sticker_type, sticker_question,
        sticker_option_a, sticker_option_b, sticker_emoji, created_at, expires_at)
     VALUES (?, ?, 'text', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(req.user.id, body, parsed.audience,
    st ? st.type : null, st ? st.question : null,
    st ? st.optionA : null, st ? st.optionB : null, st ? st.emoji : null,
    t, t + STATUS_TTL_MS);
  const row = getStatusRow(Number(info.lastInsertRowid));
  res.json({ ok: true, status: statusView(row, req.user.id) });
});
app.post('/api/status/media', requireAuth, requireProfile, writeLimiter, (req, res) => {
  cleanupExpiredStatuses();
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 280) return res.status(400).json({ ok: false, error: 'Keep the caption under 280 characters.' });
  const parsed = parseAudienceSticker(req.body || {});
  if (!parsed.ok) return res.status(400).json({ ok: false, error: parsed.error });
  if (wordFilterHit(caption) || (parsed.sticker && wordFilterHit(parsed.sticker.question))) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const dataUrl = String((req.body && req.body.media) || '');
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!match || !STATUS_MEDIA_TYPES[match[1]]) {
    return res.status(400).json({ ok: false, error: 'Only a photo (JPEG/PNG/WebP) or video (MP4/WebM/MOV) works in status.' });
  }
  const mime = match[1];
  const meta = STATUS_MEDIA_TYPES[mime];
  let bytes;
  try { bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50) {
    return res.status(400).json({ ok: false, error: 'This file does not look right. Choose another photo/video.' });
  }
  const maxBytes = meta.type === 'video' ? STATUS_VIDEO_MAX : STATUS_IMAGE_MAX;
  if (bytes.length > maxBytes) {
    return res.status(413).json({
      ok: false,
      error: meta.type === 'video'
        ? 'The video is too big. Choose a video under 10 MB and up to 30 seconds.'
        : 'The photo is too big. Choose a photo under 2 MB.',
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
    return res.status(400).json({ ok: false, error: 'This does not look like a real photo/video. Choose another file.' });
  }
  let duration = null;
  if (meta.type === 'video') {
    duration = Number(req.body && req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
    if (duration !== null && duration > STATUS_VIDEO_MAX_SECONDS + 0.5) {
      return res.status(400).json({ ok: false, error: 'The video is longer than 30 seconds. Choose a shorter video.' });
    }
  }
  const fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
  const filePath = path.join(STATUS_MEDIA_DIR, fileName);
  try {
    fs.writeFileSync(filePath, bytes);
  } catch {
    return res.status(500).json({ ok: false, error: 'The status could not be saved. Please try again.' });
  }
  const t = now();
  try {
    const st = parsed.sticker;
    const info = db.prepare(
      `INSERT INTO statuses
         (user_id, body, type, media_mime, media_path, media_size, duration_seconds,
          audience, sticker_type, sticker_question, sticker_option_a, sticker_option_b,
          sticker_emoji, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.user.id, caption, meta.type, mime, fileName, bytes.length, duration,
      parsed.audience, st ? st.type : null, st ? st.question : null,
      st ? st.optionA : null, st ? st.optionB : null, st ? st.emoji : null,
      t, t + STATUS_TTL_MS);
    const row = getStatusRow(Number(info.lastInsertRowid));
    res.json({ ok: true, status: statusView(row, req.user.id), message: 'Status posted.' });
  } catch (e) {
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }
    throw e;
  }
});
app.get('/api/status', requireAuth, requireProfile, (req, res) => {
  cleanupExpiredStatuses();
  const t = now();
  const rows = db.prepare(
    `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.is_bot, u.bot_category,
       sv.viewed_at AS seen_at,
       (SELECT COUNT(*) FROM status_views v WHERE v.status_id = s.id) AS view_count
     FROM statuses s JOIN users u ON u.id = s.user_id
     LEFT JOIN status_views sv ON sv.status_id = s.id AND sv.viewer_id = ?
     WHERE s.expires_at > ? AND (? = 1 OR s.user_id = ? OR (
       u.suspended = 0
       AND NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = s.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1)
       AND (COALESCE(s.audience, 'public') != 'close'
         OR EXISTS (SELECT 1 FROM close_friends cf
                    WHERE cf.owner_id = s.user_id AND cf.friend_id = ?))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = s.user_id)
         OR (b.blocker_id = s.user_id AND b.blocked_id = ?))))
     ORDER BY s.created_at ASC LIMIT 500`
  ).all(req.user.id, t, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, req.user.id);
  res.json({ ok: true, statuses: rows.map((s) => statusView(s, req.user.id)) });
});
app.get('/api/statuses/:id/media', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !row.media_path || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  const filePath = path.join(STATUS_MEDIA_DIR, path.basename(row.media_path));
  if (!fs.existsSync(filePath)) return res.status(404).json({ ok: false, error: 'Status media not found.' });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Content-Disposition', 'inline');
  res.type(row.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.post('/api/statuses/:id/view', requireAuth, requireProfile, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status not found.' });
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
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  const text = validateBody(req.body && req.body.body);
  if (!text) return res.status(400).json({ ok: false, error: 'The reply is empty or too long.' });
  if (wordFilterHit(text)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const label = row.type === 'image' ? 'photo status' : row.type === 'video' ? 'video status' : 'status';
  const quoted = row.body ? ` "${row.body.slice(0, 120)}"` : '';
  const body = validateBody(`Reply to status (${label}${quoted}): ${text}`);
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
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  deleteStatusFile(row);
  db.prepare('DELETE FROM statuses WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Status removed.' });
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
  const visibleRows = rows.filter((c) => !botHiddenFromViewer(c.other_id, req.user));
  res.json({
    ok: true,
    calls: visibleRows.map((c) => {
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
  windowMs: 60 * 60 * 1000, max: limiterMax(60), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Too many posts. Try again after one hour.' },
});
const socialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: limiterMax(300), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'That is too fast. Please wait a little and try again.' },
});
function notify(userId, actorId, type, postId, commentId, body, channelId, channelPostId, reelId, reelCommentId) {
  if (!userId || userId === actorId) return;
  try {
    const target = db.prepare('SELECT notif_prefs FROM users WHERE id=?').get(userId);
    const prefs = target ? JSON.parse(target.notif_prefs || '{}') : {};
    const cat = type === 'follow' ? 'followers' : type.includes('like') ? 'likes'
      : type.includes('comment') || type === 'correction' ? 'comments'
      : type === 'mention' ? 'mentions' : type === 'gift' ? 'gifts' : type.includes('room') ? 'rooms'
      : type.includes('live') ? 'live' : type === 'message' ? 'messages' : 'system';
    if (prefs[cat] === false) return;
  } catch { /* prefs na mile to notification jaye */ }
  if (botHiddenFromViewer(actorId, userId)) return; // chhupa bot aam user ko kahin na dikhe
  try {
    const info = db.prepare(
      `INSERT INTO notifications
         (user_id, actor_id, type, post_id, comment_id, body, channel_id, channel_post_id,
          reel_id, reel_comment_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(userId, actorId, type, postId || null, commentId || null,
      String(body || '').slice(0, 300), channelId || null, channelPostId || null,
      reelId || null, reelCommentId || null, now());
    const row = getNotificationRow(Number(info.lastInsertRowid));
    if (row) emitToUser(userId, 'notification:new', { notification: notificationView(row) });
  } catch (e) { console.error('notify fail', e); }
}
function getNotificationRow(id) {
  return db.prepare(
    `SELECT n.*, u.name AS actor_name, u.username AS actor_username,
       u.avatar, u.avatar_updated_at, u.verified AS actor_verified, u.badge AS actor_badge, u.title AS actor_title, u.effect_frame AS actor_effect_frame, u.effect_name AS actor_effect_name, u.effect_bg AS actor_effect_bg, u.effect_badge_anim AS actor_effect_badge_anim
     FROM notifications n LEFT JOIN users u ON u.id = n.actor_id WHERE n.id = ?`
  ).get(id);
}
function notifyMentions(actorId, text, postId, commentId, whereLabel, reelId, reelCommentId) {
  const names = new Set();
  for (const m of String(text || '').matchAll(/@([a-z0-9_]{3,20})/gi)) {
    names.add(m[1].toLowerCase());
    if (names.size >= 10) break;
  }
  for (const name of names) {
    const target = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
    if (!target || target.id === actorId || target.suspended) continue;
    if (isBlockedEither(actorId, target.id)) continue;
    notify(target.id, actorId, 'mention', postId, commentId,
      `mentioned you in ${whereLabel}`, null, null, reelId, reelCommentId);
  }
}
function notificationView(n) {
  return {
    id: n.id, type: n.type, postId: n.post_id, commentId: n.comment_id,
    channelId: n.channel_id || null, channelPostId: n.channel_post_id || null,
    reelId: n.reel_id || null, reelCommentId: n.reel_comment_id || null,
    body: n.body, read: !!n.is_read, createdAt: n.created_at,
    actor: n.actor_id ? {
      id: n.actor_id, name: n.actor_name, username: n.actor_username,
      avatar: avatarUrl(n), verified: verifiedOf(n), badge: badgeOf(n), title: titleOf(n), effects: effectsOf(n),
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
    `SELECT p.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended, u.is_bot, u.bot_category
     FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?`
  ).get(id);
}
function postVisibleTo(post, userId) {
  if (!post) return false;
  if (post.user_id === userId) return true;
  if (botHiddenFromViewer(post.user_id, userId)) return false;
  if (post.suspended) return false;
  if (isBlockedEither(userId, post.user_id)) return false;
  return true;
}
function postMediaItems(p) {
  const rows = db.prepare(
    'SELECT * FROM post_media WHERE post_id = ? ORDER BY sort_order ASC').all(p.id);
  if (rows.length) {
    return rows.map((r, i) => ({
      url: `/api/posts/${p.id}/media/${i}`,
      mime: r.media_mime || null,
      type: r.type || 'image',
    }));
  }
  if (p.media_path) {
    return [{ url: `/api/posts/${p.id}/media/0`, mime: p.media_mime || null, type: p.type || 'image' }];
  }
  return [];
}
function postView(p, userId) {
  const likes = db.prepare('SELECT COUNT(*) AS c FROM post_likes WHERE post_id=?').get(p.id).c;
  const comments = db.prepare('SELECT COUNT(*) AS c FROM post_comments WHERE post_id=?').get(p.id).c;
  const mediaItems = postMediaItems(p);
  const savedRow = db.prepare('SELECT collection FROM saved_posts WHERE post_id=? AND user_id=?')
    .get(p.id, userId);
  const likedByPreview = db.prepare(
    `SELECT u.username, u.name, u.badge, u.title, u.verified, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim FROM post_likes l JOIN users u ON u.id = l.user_id
     WHERE l.post_id = ? AND u.suspended = 0
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = ?))
     ORDER BY l.created_at ASC, l.rowid ASC LIMIT 2`
  ).all(p.id, isAdminViewerId(userId) ? 1 : 0, userId, userId).map((r) => ({
      username: r.username, name: r.name, badge: badgeOf(r), title: titleOf(r), effects: effectsOf(r),
    }));
  return {
    id: p.id, type: p.type, caption: p.caption || '',
    language: p.language || '', isMoment: !!p.is_moment, topic: p.topic || '', editedAt: p.edited_at || null,
    hashtags: [...String(p.caption || '').matchAll(/#([\p{L}\p{N}_]{1,40})/gu)].map((m) => m[1].toLowerCase()),
    correctionCount: db.prepare('SELECT COUNT(*) AS c FROM moment_corrections WHERE post_id=?').get(p.id).c,
    mediaUrl: p.media_path ? `/api/posts/${p.id}/media` : null,
    mediaMime: p.media_mime || null,
    mediaItems,
    mediaCount: mediaItems.length,
    isCarousel: mediaItems.length > 1,
    durationSeconds: p.duration_seconds || null,
    createdAt: p.created_at,
    author: {
      id: p.user_id, name: p.name, username: p.username,
      avatar: avatarUrl(p), verified: verifiedOf(p), badge: badgeOf(p), title: titleOf(p), effects: effectsOf(p),
      isBot: !!p.is_bot, botCategory: p.bot_category || null,
    },
    mine: p.user_id === userId,
    likeCount: likes, commentCount: comments,
    ...aiEngagementCounts('post', p.id, userId),
    repostOf: p.repost_of_post_id ? { type: 'post', id: p.repost_of_post_id }
      : p.repost_of_reel_id ? { type: 'reel', id: p.repost_of_reel_id } : null,
    communityId: p.community_id || null,
    likedByPreview,
    liked: !!db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(p.id, userId),
    saved: !!savedRow,
    savedCollection: savedRow ? (savedRow.collection || null) : null,
    featured: !!p.featured, cardStyle: p.card_style || null,
    authorFollowing: p.user_id !== userId && isFollowing(userId, p.user_id),
  };
}
function deletePostFile(row) {
  if (!row) return;
  const names = new Set();
  if (row.media_path) names.add(row.media_path);
  try {
    for (const r of db.prepare(
      'SELECT media_path FROM post_media WHERE post_id = ? AND media_path IS NOT NULL').all(row.id)) {
      names.add(r.media_path);
    }
  } catch { /* purana DB */ }
  for (const name of names) {
    try { fs.unlinkSync(path.join(POSTS_MEDIA_DIR, path.basename(name))); } catch { /* gayab */ }
  }
}
const POST_SELECT = `SELECT p.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended, u.is_bot, u.bot_category
  FROM posts p JOIN users u ON u.id = p.user_id`;
// Pehla ? admin flag hai: admin ko chhupe bot ki post bhi dikhe, aam user ko nahi.
const POST_VISIBLE_SQL = `(? = 1 OR p.user_id = ? OR (u.suspended = 0
  AND NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = p.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1)
  AND NOT EXISTS (
  SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = p.user_id)
  OR (b.blocker_id = p.user_id AND b.blocked_id = ?))))`;
const REEL_VISIBLE_SQL = `(? = 1 OR r.user_id = ? OR (u.suspended = 0
  AND NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = r.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1)
  AND NOT EXISTS (
  SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = r.user_id)
  OR (b.blocker_id = r.user_id AND b.blocked_id = ?))))`;

function mediaSignatureOk(mime, bytes) {
  const signatures = {
    'image/jpeg': bytes[0] === 0xff && bytes[1] === 0xd8,
    'image/png': bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    'image/webp': bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP',
    'video/mp4': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/quicktime': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'video/webm': bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
    'audio/webm': bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3,
    'audio/ogg': bytes.subarray(0, 4).toString('ascii') === 'OggS',
    'audio/mp4': bytes.subarray(4, 8).toString('ascii') === 'ftyp',
    'audio/mpeg': bytes.subarray(0, 3).toString('ascii') === 'ID3'
      || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0),
    'audio/wav': bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WAVE',
    'audio/x-wav': bytes.subarray(0, 4).toString('ascii') === 'RIFF'
      && bytes.subarray(8, 12).toString('ascii') === 'WAVE',
  };
  return !!signatures[mime];
}
function parseDataUrl(dataUrl) {
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  let bytes;
  try { bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { return null; }
  return { mime: match[1], bytes };
}

app.post('/api/posts', requireAuth, requireProfile, postLimiter, (req, res) => {
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 2200) return res.status(400).json({ ok: false, error: 'Keep the caption under 2200 characters.' });
  if (wordFilterHit(caption)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  // Carousel: mediaArray me 2-10 photo (sirf image, har photo 5 MB tak)
  if (req.body && req.body.mediaArray !== undefined) {
    const arr = req.body.mediaArray;
    if (!Array.isArray(arr) || arr.length < 2 || arr.length > 10) {
      return res.status(400).json({ ok: false, error: 'Keep 2 to 10 photos in the carousel.' });
    }
    const parsedItems = [];
    for (const item of arr) {
      const parsed = parseDataUrl(item);
      const meta = parsed && STATUS_MEDIA_TYPES[parsed.mime];
      if (!parsed || !meta || meta.type !== 'image') {
        return res.status(400).json({ ok: false, error: 'Only photos (JPEG/PNG/WebP) work in the carousel, not video.' });
      }
      if (!parsed.bytes || parsed.bytes.length < 50) {
        return res.status(400).json({ ok: false, error: 'One photo does not look right. Choose another photo.' });
      }
      if (parsed.bytes.length > POST_IMAGE_MAX) {
        return res.status(413).json({ ok: false, error: 'Keep each photo under 5 MB.' });
      }
      if (!mediaSignatureOk(parsed.mime, parsed.bytes)) {
        return res.status(400).json({ ok: false, error: 'This does not look like a real photo. Choose another photo.' });
      }
      parsedItems.push({ ...parsed, ext: meta.ext });
    }
    const written = [];
    try {
      for (const item of parsedItems) {
        const fileName = `${crypto.randomBytes(16).toString('hex')}.${item.ext}`;
        fs.writeFileSync(path.join(POSTS_MEDIA_DIR, fileName), item.bytes);
        written.push({ ...item, fileName });
      }
      const first = written[0];
      const info = db.prepare(
        `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, created_at)
         VALUES (?, 'image', ?, ?, ?, ?, ?)`
      ).run(req.user.id, caption, first.mime, first.fileName, first.bytes.length, now());
      const postId = Number(info.lastInsertRowid);
      const insMedia = db.prepare(
        `INSERT INTO post_media (post_id, sort_order, type, media_mime, media_path, media_size, created_at)
         VALUES (?, ?, 'image', ?, ?, ?, ?)`);
      written.forEach((item, i) => insMedia.run(
        postId, i, item.mime, item.fileName, item.bytes.length, now()));
      enqueueCitizenEngine('post', postId);
      const post = postView(getPostRow(postId), req.user.id);
      notifyMentions(req.user.id, caption, postId, null, 'post caption');
      for (const f of db.prepare('SELECT follower_id FROM follows WHERE following_id = ?').all(req.user.id)) {
        emitToUser(f.follower_id, 'post:new', { postId: post.id, username: req.user.username });
      }
      return res.json({ ok: true, post, message: 'Post published.' });
    } catch (e) {
      for (const item of written) {
        try { fs.unlinkSync(path.join(POSTS_MEDIA_DIR, item.fileName)); } catch { /* ignore */ }
      }
      if (e && e.code && String(e.code).startsWith('E')) {
        return res.status(500).json({ ok: false, error: 'The post could not be saved. Please try again.' });
      }
      throw e;
    }
  }
  const media = req.body && req.body.media;
  if (!media) {
    if (!caption) return res.status(400).json({ ok: false, error: 'Write something in the post or add a photo/video.' });
    const info = db.prepare(
      "INSERT INTO posts (user_id, type, caption, created_at) VALUES (?, 'text', ?, ?)"
    ).run(req.user.id, caption, now());
    const textPostId = Number(info.lastInsertRowid);
    enqueueCitizenEngine('post', textPostId);
    notifyMentions(req.user.id, caption, textPostId, null, 'post caption');
    return res.json({ ok: true, post: postView(getPostRow(textPostId), req.user.id), message: 'Post published.' });
  }
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(media));
  if (!match || !STATUS_MEDIA_TYPES[match[1]]) {
    return res.status(400).json({ ok: false, error: 'Only a photo (JPEG/PNG/WebP) or video (MP4/WebM/MOV) works in a post.' });
  }
  const mime = match[1];
  const meta = STATUS_MEDIA_TYPES[mime];
  let bytes;
  try { bytes = Buffer.from(match[2].replace(/\s/g, ''), 'base64'); } catch { bytes = null; }
  if (!bytes || bytes.length < 50) {
    return res.status(400).json({ ok: false, error: 'This file does not look right. Choose another photo/video.' });
  }
  const maxBytes = meta.type === 'video' ? POST_VIDEO_MAX : POST_IMAGE_MAX;
  if (bytes.length > maxBytes) {
    return res.status(413).json({
      ok: false,
      error: meta.type === 'video'
        ? 'The video is too big. Choose a video under 20 MB and up to 60 seconds.'
        : 'The photo is too big. Choose a photo under 5 MB.',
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
    return res.status(400).json({ ok: false, error: 'This does not look like a real photo/video. Choose another file.' });
  }
  let duration = null;
  if (meta.type === 'video') {
    duration = Number(req.body && req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
    if (duration !== null && duration > POST_VIDEO_MAX_SECONDS + 0.5) {
      return res.status(400).json({ ok: false, error: 'The video is longer than 60 seconds. Choose a shorter video.' });
    }
  }
  const fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
  const filePath = path.join(POSTS_MEDIA_DIR, fileName);
  try { fs.writeFileSync(filePath, bytes); } catch {
    return res.status(500).json({ ok: false, error: 'The post could not be saved. Please try again.' });
  }
  try {
    const info = db.prepare(
      `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, duration_seconds, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.user.id, meta.type, caption, mime, fileName, bytes.length, duration, now());
    const singlePostId = Number(info.lastInsertRowid);
    enqueueCitizenEngine('post', singlePostId);
    db.prepare(
      `INSERT INTO post_media (post_id, sort_order, type, media_mime, media_path, media_size, created_at)
       VALUES (?, 0, ?, ?, ?, ?, ?)`
    ).run(singlePostId, meta.type, mime, fileName, bytes.length, now());
    const post = postView(getPostRow(singlePostId), req.user.id);
    notifyMentions(req.user.id, caption, singlePostId, null, 'post caption');
    // Followers ko live batao (feed refresh ke liye), notification nahi bhejhte har post par
    for (const f of db.prepare('SELECT follower_id FROM follows WHERE following_id = ?').all(req.user.id)) {
      emitToUser(f.follower_id, 'post:new', { postId: post.id, username: req.user.username });
    }
    res.json({ ok: true, post, message: 'Post published.' });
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
     ORDER BY COALESCE(p.featured, 0) DESC,
       (p.user_id = ? OR p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)) DESC,
       p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, limit, offset);
  res.json({ ok: true, posts: rows.map((p) => postView(p, req.user.id)), hasMore: rows.length === limit });
});
app.get('/api/explore', requireAuth, requireProfile, (req, res) => {
  // q=#tag aaye to caption ke hashtag me dhundho; q=tag bhi #tag wali caption pakdega
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 60);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `${POST_SELECT} WHERE ${POST_VISIBLE_SQL}
       ${q ? "AND (lower(p.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\')" : ''}
     ORDER BY COALESCE(p.featured, 0) DESC,
       ((SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) * 2
       + (SELECT COUNT(*) FROM post_comments c WHERE c.post_id = p.id)) DESC,
       p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, ...(q ? [like, like, like] : []), limit, offset);
  const reelRows = db.prepare(
    `${REEL_SELECT} WHERE ${REEL_VISIBLE_SQL}
       ${q ? "AND (lower(r.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')" : ''}
     ORDER BY COALESCE(r.featured, 0) DESC,
       ((SELECT COUNT(*) FROM reel_likes l WHERE l.reel_id = r.id) * 2
       + (SELECT COUNT(*) FROM reel_comments c WHERE c.reel_id = r.id)) DESC,
       r.created_at DESC, r.id DESC LIMIT ?`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, ...(q ? [like, like] : []), limit);
  res.json({
    ok: true,
    posts: rows.map((p) => postView(p, req.user.id)),
    reels: reelRows.map((r) => reelView(r, req.user.id)),
    hasMore: rows.length === limit,
  });
});
app.get('/api/me/saved', requireAuth, requireProfile, (req, res) => {
  const collection = req.query.collection !== undefined
    ? String(req.query.collection).trim().slice(0, 60) : null;
  const rows = db.prepare(
    `${POST_SELECT} JOIN saved_posts sp ON sp.post_id = p.id AND sp.user_id = ?
     WHERE ${POST_VISIBLE_SQL}
       ${collection !== null ? 'AND COALESCE(sp.collection, \'\') = ?' : ''}
     ORDER BY sp.created_at DESC LIMIT 100`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id,
    ...(collection !== null ? [collection] : []));
  const collections = db.prepare(
    `SELECT COALESCE(collection, '') AS name, COUNT(*) AS c FROM saved_posts
     WHERE user_id = ? GROUP BY COALESCE(collection, '') ORDER BY name ASC`
  ).all(req.user.id).map((r) => ({ name: r.name, count: r.c }));
  res.json({
    ok: true,
    posts: rows.map((p) => postView(p, req.user.id)),
    collections,
    collection,
  });
});
app.get('/api/posts/:id', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  res.json({ ok: true, post: postView(row, req.user.id) });
});
app.get('/api/posts/:id/media', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row || !row.media_path || !postVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Post not found.' });
  }
  const filePath = path.join(POSTS_MEDIA_DIR, path.basename(row.media_path));
  if (!fs.existsSync(filePath)) return res.status(404).json({ ok: false, error: 'Post media not found.' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(row.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.get('/api/posts/:id/media/:index', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  const index = Number(req.params.index);
  if (!row || !Number.isInteger(index) || index < 0 || !postVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Post not found.' });
  }
  const item = db.prepare(
    'SELECT * FROM post_media WHERE post_id = ? ORDER BY sort_order ASC LIMIT 1 OFFSET ?'
  ).get(row.id, index);
  const mediaPath = item ? item.media_path : (index === 0 ? row.media_path : null);
  const mediaMime = item ? item.media_mime : row.media_mime;
  if (!mediaPath) return res.status(404).json({ ok: false, error: 'Post media not found.' });
  const filePath = path.join(POSTS_MEDIA_DIR, path.basename(mediaPath));
  if (!fs.existsSync(filePath)) return res.status(404).json({ ok: false, error: 'Post media not found.' });
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(mediaMime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.delete('/api/posts/:id', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ ok: false, error: 'Post not found.' });
  deletePostFile(row);
  db.prepare('DELETE FROM posts WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Post removed.' });
});
app.post('/api/posts/:id/like', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const existing = db.prepare('SELECT 1 FROM post_likes WHERE post_id=? AND user_id=?').get(row.id, req.user.id);
  let liked;
  if (existing) {
    db.prepare('DELETE FROM post_likes WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, req.user.id, now());
    liked = true;
    notify(row.user_id, req.user.id, 'like', row.id, null, 'liked your post');
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM post_likes WHERE post_id=?').get(row.id).c;
  res.json({ ok: true, liked, likeCount });
});
app.post('/api/posts/:id/save', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const hasCollection = req.body && req.body.collection !== undefined;
  const collection = hasCollection
    ? (String(req.body.collection || '').trim().slice(0, 60) || null) : undefined;
  if (hasCollection && String(req.body.collection || '').trim().length > 60) {
    return res.status(400).json({ ok: false, error: 'Keep the collection name under 60 characters.' });
  }
  const existing = db.prepare('SELECT collection FROM saved_posts WHERE post_id=? AND user_id=?')
    .get(row.id, req.user.id);
  if (existing && hasCollection && (existing.collection || null) !== collection) {
    // Collection badalna hai, unsave nahi karna
    db.prepare('UPDATE saved_posts SET collection = ? WHERE post_id=? AND user_id=?')
      .run(collection, row.id, req.user.id);
    return res.json({
      ok: true, saved: true, savedCollection: collection,
      message: collection ? `Post saved to the "${collection}" collection.` : 'Post saved.',
    });
  }
  if (existing) {
    db.prepare('DELETE FROM saved_posts WHERE post_id=? AND user_id=?').run(row.id, req.user.id);
    return res.json({ ok: true, saved: false, savedCollection: null, message: 'Removed from saved.' });
  }
  db.prepare('INSERT INTO saved_posts (post_id, user_id, collection, created_at) VALUES (?, ?, ?, ?)')
    .run(row.id, req.user.id, collection || null, now());
  res.json({
    ok: true, saved: true, savedCollection: collection || null,
    message: collection ? `Post saved to the "${collection}" collection.` : 'Post saved.',
  });
});
function commentView(c, userId) {
  return {
    id: c.id, postId: c.post_id, body: c.body, createdAt: c.created_at,
    author: {
      id: c.user_id, name: c.name, username: c.username,
      avatar: avatarUrl(c), verified: verifiedOf(c), badge: badgeOf(c), title: titleOf(c), effects: effectsOf(c),
      isBot: !!c.is_bot, isCitizen: !!c.is_bot,
      citizenLabel: c.is_bot ? 'AI Citizen' : null,
    },
    isAiCitizen: !!c.is_bot, citizenLabel: c.is_bot ? 'AI Citizen' : null,
    mine: c.user_id === userId, parentId: c.parent_id || null,
    likeCount: db.prepare('SELECT COUNT(*) AS c FROM comment_likes WHERE comment_id=?').get(c.id).c,
    liked: !!db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(c.id, userId),
  };
}
const COMMENT_SELECT = `SELECT c.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.is_bot
  FROM post_comments c JOIN users u ON u.id = c.user_id`;
app.get('/api/posts/:id/comments', requireAuth, requireProfile, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const rows = db.prepare(
    `${COMMENT_SELECT} WHERE c.post_id = ?
       AND (? = 1 OR c.user_id = ? OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = c.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = c.user_id)
         OR (b.blocker_id = c.user_id AND b.blocked_id = ?))
     ORDER BY c.id ASC LIMIT 200`
  ).all(row.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id);
  // AI Citizen comment alag record se aate hain, nishan ke saath; insaan ka
  // commentCount inse nahi badhta.
  const comments = [...rows.map((c) => commentView(c, req.user.id)),
    ...aiCommentsFor('post', row.id, req.user.id)]
    .sort((a, b) => a.createdAt - b.createdAt);
  res.json({ ok: true, comments, ...aiEngagementCounts('post', row.id, req.user.id) });
});
app.post('/api/posts/:id/comments', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 1000) return res.status(400).json({ ok: false, error: 'Keep the comment between 1 and 1000 characters.' });
  if (wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  let parentId = Number(req.body && req.body.parentId) || null;
  if (parentId) {
    const parent = db.prepare('SELECT id FROM post_comments WHERE id=? AND post_id=?').get(parentId, row.id);
    if (!parent) return res.status(400).json({ ok: false, error: 'The comment you are replying to was not found.' });
  }
  const info = db.prepare(
    'INSERT INTO post_comments (post_id, user_id, body, parent_id, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(row.id, req.user.id, body, parentId, now());
  const comment = db.prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(Number(info.lastInsertRowid));
  notify(row.user_id, req.user.id, 'comment', row.id, comment.id, `commented: ${body.slice(0, 120)}`);
  notifyMentions(req.user.id, body, row.id, comment.id, 'comment');
  const commentCount = db.prepare('SELECT COUNT(*) AS c FROM post_comments WHERE post_id=?').get(row.id).c;
  res.json({ ok: true, comment: commentView(comment, req.user.id), commentCount });
});
app.delete('/api/comments/:id', requireAuth, requireProfile, (req, res) => {
  const comment = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(Number(req.params.id));
  if (!comment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
  const post = getPostRow(comment.post_id);
  if (comment.user_id !== req.user.id && (!post || post.user_id !== req.user.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot delete this comment.' });
  }
  db.prepare('DELETE FROM post_comments WHERE id = ?').run(comment.id);
  res.json({ ok: true, message: 'Comment removed.' });
});
app.post('/api/comments/:id/like', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const comment = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(Number(req.params.id));
  if (!comment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
  const post = getPostRow(comment.post_id);
  if (!postVisibleTo(post, req.user.id) || botHiddenFromViewer(comment.user_id, req.user) || isBlockedEither(req.user.id, comment.user_id)) {
    return res.status(404).json({ ok: false, error: 'Comment not found.' });
  }
  const existing = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?').get(comment.id, req.user.id);
  if (existing) db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND user_id=?').run(comment.id, req.user.id);
  else {
    db.prepare('INSERT INTO comment_likes (comment_id, user_id, created_at) VALUES (?, ?, ?)').run(comment.id, req.user.id, now());
    notify(comment.user_id, req.user.id, 'comment_like', comment.post_id, comment.id, 'liked your comment');
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM comment_likes WHERE comment_id=?').get(comment.id).c;
  res.json({ ok: true, liked: !existing, likeCount });
});
app.post('/api/posts/:id/report', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id) || row.user_id === req.user.id) {
    return res.status(404).json({ ok: false, error: 'Post not found.' });
  }
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Write the reason for the report.' });
  db.prepare('INSERT INTO reports (reporter_id, reported_id, reason, post_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, row.user_id, reason, row.id, now());
  res.json({ ok: true, message: 'Report received. Thank you.' });
});
app.post('/api/posts/:id/share', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!postVisibleTo(row, req.user.id)) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'No user with this @username was found.' });
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot send a post to this user.' });
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const link = `${proto}://${req.get('host')}/?p=${row.id}`;
  const captionBit = row.caption ? ` "${row.caption.slice(0, 100)}"` : '';
  const chat = findOrCreateDm(req.user.id, target.id);
  const m = insertMessage(chat.id, req.user.id, `Shared a post by @${row.username}${captionBit}: ${link}`);
  broadcastMessage(m);
  for (const uid of [req.user.id, target.id]) emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
  res.json({ ok: true, chatId: chat.id, message: `Post sent to @${target.username}.` });
});

// follow / profile
app.post('/api/users/:username/follow', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) return res.status(404).json({ ok: false, error: 'User not found.' });
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot follow this user.' });
  }
  const info = db.prepare(
    'INSERT OR IGNORE INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)'
  ).run(req.user.id, target.id, now());
  if (info.changes > 0) notify(target.id, req.user.id, 'follow', null, null, 'started following you');
  const fc = followCounts(target.id);
  res.json({ ok: true, following: true, followers: fc.followers, followingCount: fc.following, posts: fc.posts });
});
app.delete('/api/users/:username/follow', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
  db.prepare('DELETE FROM follows WHERE follower_id=? AND following_id=?').run(req.user.id, target.id);
  const fc = followCounts(target.id);
  res.json({ ok: true, following: false, followers: fc.followers, followingCount: fc.following, posts: fc.posts });
});
app.get('/api/users/:username/profile', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || !target.name || botHiddenFromViewer(target, req.user)) return res.status(404).json({ ok: false, error: 'User not found.' });
  const mine = target.id === req.user.id;
  if (!mine && (target.suspended || isBlockedEither(req.user.id, target.id))) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  const posts = db.prepare(
    `${POST_SELECT} WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT 100`
  ).all(target.id);
  const highlights = highlightSummaries(target.id);
  const reelRows = db.prepare(
    `${REEL_SELECT} WHERE r.user_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 100`
  ).all(target.id);
  const reels = reelRows.map((r) => reelView(r, req.user.id));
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
      reelsCount: reels.length,
      highlights,
      reels,
      gifts: giftSummaryFor(target.id),
    },
    highlights,
    reels,
    reelsCount: reels.length,
    posts: posts.map((p) => postView(p, req.user.id)),
  });
});
function followList(kind) {
  return (req, res) => {
    const target = findUserByUsername(req.params.username);
    if (!target || !target.name || botHiddenFromViewer(target, req.user)) return res.status(404).json({ ok: false, error: 'User not found.' });
    if (target.id !== req.user.id && (target.suspended || isBlockedEither(req.user.id, target.id))) {
      return res.status(404).json({ ok: false, error: 'User not found.' });
    }
    const joinCol = kind === 'followers' ? 'f.follower_id' : 'f.following_id';
    const whereCol = kind === 'followers' ? 'f.following_id' : 'f.follower_id';
    const rows = db.prepare(
      `SELECT u.* FROM follows f JOIN users u ON u.id = ${joinCol}
       WHERE ${whereCol} = ? AND u.suspended = 0 AND u.username IS NOT NULL
         AND (? = 1 OR u.id = ? OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1))
         AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
           (b.blocker_id = ? AND b.blocked_id = u.id)
           OR (b.blocker_id = u.id AND b.blocked_id = ?))
       ORDER BY f.created_at DESC LIMIT 200`
    ).all(target.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id);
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
       u.avatar, u.avatar_updated_at, u.verified AS actor_verified, u.badge AS actor_badge, u.title AS actor_title, u.effect_frame AS actor_effect_frame, u.effect_name AS actor_effect_name, u.effect_bg AS actor_effect_bg, u.effect_badge_anim AS actor_effect_badge_anim
     FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ?
       AND (? = 1 OR n.actor_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
         WHERE hbs.user_id = n.actor_id AND hbu.is_bot = 1
           AND COALESCE(hbs.hidden_from_users, 0) = 1))
     ORDER BY n.id DESC LIMIT 100`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0);
  const unread = db.prepare(
    `SELECT COUNT(*) AS c FROM notifications n WHERE n.user_id = ? AND n.is_read = 0
       AND (? = 1 OR n.actor_id IS NULL OR NOT EXISTS (
         SELECT 1 FROM bot_state hbs JOIN users hbu ON hbu.id = hbs.user_id
         WHERE hbs.user_id = n.actor_id AND hbu.is_bot = 1
           AND COALESCE(hbs.hidden_from_users, 0) = 1))`
  ).get(req.user.id, isAdminUser(req.user) ? 1 : 0).c;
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


// ---------------------------------------------------------------- naye features
// Carousel/status-sticker/highlight/note/chat-action/channel/suggestion.
// Account ya admin delete par user ki saari media files saaf karo.
function unlinkInDir(dir, name) {
  if (!name) return;
  try { fs.unlinkSync(path.join(dir, path.basename(name))); } catch { /* gayab hai */ }
}
function cleanupUserMediaFiles(userId) {
  for (const row of db.prepare(
    'SELECT media_path FROM statuses WHERE user_id = ? AND media_path IS NOT NULL').all(userId)) {
    unlinkInDir(STATUS_MEDIA_DIR, row.media_path);
  }
  for (const row of db.prepare('SELECT * FROM posts WHERE user_id = ?').all(userId)) {
    deletePostFile(row);
  }
  for (const row of db.prepare(
    `SELECT hi.media_path FROM highlight_items hi
     JOIN highlights h ON h.id = hi.highlight_id
     WHERE h.user_id = ? AND hi.media_path IS NOT NULL`).all(userId)) {
    unlinkInDir(HIGHLIGHTS_MEDIA_DIR, row.media_path);
  }
  for (const row of db.prepare(
    'SELECT media_path FROM messages WHERE sender_id = ? AND media_path IS NOT NULL').all(userId)) {
    unlinkInDir(CHAT_MEDIA_DIR, row.media_path);
  }
  for (const row of db.prepare(
    'SELECT media_path FROM reels WHERE user_id = ? AND media_path IS NOT NULL').all(userId)) {
    unlinkInDir(REELS_MEDIA_DIR, row.media_path);
  }
  for (const row of db.prepare(
    `SELECT cp.media_path FROM channel_posts cp
     JOIN channels c ON c.id = cp.channel_id
     WHERE (c.owner_id = ? OR cp.author_id = ?) AND cp.media_path IS NOT NULL`
  ).all(userId, userId)) {
    unlinkInDir(CHANNELS_MEDIA_DIR, row.media_path);
  }
}

// ---------------------------------------------------------- close friends
app.get('/api/me/close-friends', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT u.* FROM close_friends cf JOIN users u ON u.id = cf.friend_id
     WHERE cf.owner_id = ? ORDER BY cf.created_at DESC LIMIT 500`
  ).all(req.user.id);
  res.json({ ok: true, users: rows.filter((u) => !botHiddenFromViewer(u, req.user)).map((u) => publicUser(u)) });
});
app.post('/api/me/close-friends', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot add this user to close friends.' });
  }
  db.prepare(
    'INSERT OR IGNORE INTO close_friends (owner_id, friend_id, created_at) VALUES (?, ?, ?)'
  ).run(req.user.id, target.id, now());
  res.json({ ok: true, user: publicUser(target), message: `@${target.username} added to close friends.` });
});
app.delete('/api/me/close-friends/:username', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
  db.prepare('DELETE FROM close_friends WHERE owner_id = ? AND friend_id = ?')
    .run(req.user.id, target.id);
  res.json({ ok: true, message: `@${target.username} removed from close friends.` });
});

// ---------------------------------------------------------- status stickers
app.post('/api/statuses/:id/poll-vote', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  if (row.sticker_type !== 'poll') {
    return res.status(400).json({ ok: false, error: 'This status has no poll.' });
  }
  const option = String((req.body && req.body.option) || '').toLowerCase();
  if (!['a', 'b'].includes(option)) {
    return res.status(400).json({ ok: false, error: 'Choose option a or b in the poll.' });
  }
  db.prepare(
    `INSERT INTO status_poll_votes (status_id, user_id, option, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(status_id, user_id) DO UPDATE SET option = excluded.option`
  ).run(row.id, req.user.id, option, now());
  const fresh = getStatusRow(row.id);
  res.json({ ok: true, status: statusView(fresh, req.user.id), sticker: stickerView(fresh, req.user.id) });
});
app.post('/api/statuses/:id/slider-vote', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  if (row.sticker_type !== 'slider') {
    return res.status(400).json({ ok: false, error: 'This status has no slider.' });
  }
  const value = Number(req.body && req.body.value);
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    return res.status(400).json({ ok: false, error: 'Keep the slider value between 0 and 100.' });
  }
  db.prepare(
    `INSERT INTO status_slider_votes (status_id, user_id, value, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(status_id, user_id) DO UPDATE SET value = excluded.value`
  ).run(row.id, req.user.id, Math.round(value), now());
  const fresh = getStatusRow(row.id);
  res.json({ ok: true, status: statusView(fresh, req.user.id), sticker: stickerView(fresh, req.user.id) });
});
app.post('/api/statuses/:id/question-answer', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const row = getStatusRow(Number(req.params.id));
  if (!row || row.user_id === req.user.id || !statusVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Status not found.' });
  }
  if (row.sticker_type !== 'question') {
    return res.status(400).json({ ok: false, error: 'This status has no question sticker.' });
  }
  const text = validateBody(req.body && req.body.body);
  if (!text) return res.status(400).json({ ok: false, error: 'The answer is empty or too long.' });
  if (wordFilterHit(text)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const body = validateBody(
    `Answer to the status question "${String(row.sticker_question || '').slice(0, 120)}": ${text}`);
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

// ---------------------------------------------------------- highlights
function highlightSummaries(userId) {
  return db.prepare(
    'SELECT * FROM highlights WHERE user_id = ? ORDER BY id DESC LIMIT 100'
  ).all(userId).map((h) => {
    const first = db.prepare(
      `SELECT * FROM highlight_items WHERE highlight_id = ?
       ORDER BY sort_order ASC LIMIT 1`).get(h.id);
    const count = db.prepare(
      'SELECT COUNT(*) AS c FROM highlight_items WHERE highlight_id = ?').get(h.id).c;
    return {
      id: h.id, title: h.title, createdAt: h.created_at, itemCount: count,
      coverUrl: first && first.media_path
        ? `/api/highlights/${h.id}/items/${first.id}/media` : null,
    };
  });
}
function highlightItemView(h, item) {
  return {
    id: item.id, highlightId: h.id, sourceStatusId: item.source_status_id || null,
    type: item.type || 'text', body: item.body || '', caption: item.body || '',
    mediaUrl: item.media_path ? `/api/highlights/${h.id}/items/${item.id}/media` : null,
    mediaMime: item.media_mime || null,
    durationSeconds: item.duration_seconds || null,
    createdAt: item.created_at,
  };
}
function getHighlightRow(id) {
  return db.prepare(
    `SELECT h.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended
     FROM highlights h JOIN users u ON u.id = h.user_id WHERE h.id = ?`
  ).get(id);
}
function highlightVisibleTo(h, userId) {
  if (!h) return false;
  if (h.user_id === userId) return true;
  if (botHiddenFromViewer(h.user_id, userId)) return false;
  if (h.suspended) return false;
  if (isBlockedEither(userId, h.user_id)) return false;
  return true;
}
app.post('/api/me/highlights', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const title = String((req.body && req.body.title) || '').trim();
  if (!title || title.length > 50) {
    return res.status(400).json({ ok: false, error: 'Keep the highlight name between 1 and 50 characters.' });
  }
  const ids = Array.isArray(req.body && req.body.statusIds)
    ? [...new Set(req.body.statusIds.map(Number).filter(Number.isInteger))] : [];
  if (!ids.length || ids.length > 50) {
    return res.status(400).json({ ok: false, error: 'Choose 1 to 50 of your own statuses for the highlight.' });
  }
  const statuses = ids.map((id) => db.prepare(
    'SELECT * FROM statuses WHERE id = ? AND user_id = ? AND expires_at > ?'
  ).get(id, req.user.id, now()));
  if (statuses.some((st) => !st)) {
    return res.status(400).json({ ok: false, error: 'You can only add your own live statuses (within 24 hours) to a highlight.' });
  }
  const written = [];
  try {
    const info = db.prepare(
      'INSERT INTO highlights (user_id, title, created_at) VALUES (?, ?, ?)'
    ).run(req.user.id, title, now());
    const highlightId = Number(info.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO highlight_items
         (highlight_id, source_status_id, sort_order, type, body, media_mime,
          media_path, media_size, duration_seconds, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    statuses.forEach((st, i) => {
      let copied = null;
      if (st.media_path) {
        const ext = path.extname(st.media_path) || '';
        copied = `${crypto.randomBytes(16).toString('hex')}${ext}`;
        // Media copy karke rakho, taaki status 24h baad expire ho tab bhi highlight rahe
        fs.copyFileSync(path.join(STATUS_MEDIA_DIR, path.basename(st.media_path)),
          path.join(HIGHLIGHTS_MEDIA_DIR, copied));
        written.push(copied);
      }
      ins.run(highlightId, st.id, i, st.type || 'text', st.body || '',
        st.media_mime || null, copied, st.media_size || null,
        st.duration_seconds || null, st.created_at);
    });
    const summary = highlightSummaries(req.user.id).find((h) => h.id === highlightId);
    res.json({ ok: true, highlight: summary, message: 'Highlight created.' });
  } catch (e) {
    for (const name of written) unlinkInDir(HIGHLIGHTS_MEDIA_DIR, name);
    if (e && e.code && String(e.code).startsWith('E')) {
      return res.status(500).json({ ok: false, error: 'The highlight could not be saved. Please try again.' });
    }
    throw e;
  }
});
app.get('/api/users/:username/highlights', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || !target.name || botHiddenFromViewer(target, req.user)) return res.status(404).json({ ok: false, error: 'User not found.' });
  if (target.id !== req.user.id && (target.suspended || isBlockedEither(req.user.id, target.id))) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  res.json({ ok: true, highlights: highlightSummaries(target.id) });
});
app.get('/api/highlights/:id', requireAuth, requireProfile, (req, res) => {
  const h = getHighlightRow(Number(req.params.id));
  if (!highlightVisibleTo(h, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Highlight not found.' });
  }
  const items = db.prepare(
    'SELECT * FROM highlight_items WHERE highlight_id = ? ORDER BY sort_order ASC'
  ).all(h.id);
  res.json({
    ok: true,
    highlight: {
      id: h.id, title: h.title, createdAt: h.created_at,
      itemCount: items.length, mine: h.user_id === req.user.id,
      owner: {
        id: h.user_id, name: h.name, username: h.username,
        avatar: avatarUrl(h), verified: verifiedOf(h), badge: badgeOf(h), title: titleOf(h), effects: effectsOf(h),
      },
      coverUrl: items.length && items[0].media_path
        ? `/api/highlights/${h.id}/items/${items[0].id}/media` : null,
      items: items.map((item) => highlightItemView(h, item)),
    },
  });
});
app.get('/api/highlights/:id/items/:itemId/media', requireAuth, requireProfile, (req, res) => {
  const h = getHighlightRow(Number(req.params.id));
  if (!highlightVisibleTo(h, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Highlight not found.' });
  }
  const item = db.prepare(
    'SELECT * FROM highlight_items WHERE id = ? AND highlight_id = ?'
  ).get(Number(req.params.itemId), h.id);
  if (!item || !item.media_path) {
    return res.status(404).json({ ok: false, error: 'Highlight media not found.' });
  }
  const filePath = path.join(HIGHLIGHTS_MEDIA_DIR, path.basename(item.media_path));
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'Highlight media not found.' });
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(item.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.delete('/api/me/highlights/:id', requireAuth, requireProfile, (req, res) => {
  const h = db.prepare('SELECT * FROM highlights WHERE id = ? AND user_id = ?')
    .get(Number(req.params.id), req.user.id);
  if (!h) return res.status(404).json({ ok: false, error: 'Highlight not found.' });
  for (const row of db.prepare(
    'SELECT media_path FROM highlight_items WHERE highlight_id = ? AND media_path IS NOT NULL'
  ).all(h.id)) unlinkInDir(HIGHLIGHTS_MEDIA_DIR, row.media_path);
  db.prepare('DELETE FROM highlights WHERE id = ?').run(h.id);
  res.json({ ok: true, message: 'Highlight removed.' });
});

// ---------------------------------------------------------- notes (24h)
const NOTE_TTL_MS = 24 * 3600 * 1000;
app.post('/api/me/note', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || [...body].length > 60) {
    return res.status(400).json({ ok: false, error: 'Keep the note between 1 and 60 characters.' });
  }
  const t = now();
  db.prepare(
    `INSERT INTO user_notes (user_id, body, created_at, expires_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET body = excluded.body,
       created_at = excluded.created_at, expires_at = excluded.expires_at`
  ).run(req.user.id, body, t, t + NOTE_TTL_MS);
  res.json({
    ok: true,
    note: { body, createdAt: t, expiresAt: t + NOTE_TTL_MS, mine: true },
    message: 'Note posted, it will stay for 24 hours.',
  });
});
app.delete('/api/me/note', requireAuth, requireProfile, (req, res) => {
  db.prepare('DELETE FROM user_notes WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true, message: 'Note removed.' });
});
app.get('/api/notes', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT n.*, u.* , n.body AS note_body, n.created_at AS note_created_at,
       n.expires_at AS note_expires_at, n.user_id AS note_user_id
     FROM user_notes n JOIN users u ON u.id = n.user_id
     WHERE n.expires_at > ? AND u.username IS NOT NULL
       AND (n.user_id = ? OR (
         u.suspended = 0
         AND (EXISTS (SELECT 1 FROM follows f
                      WHERE f.follower_id = ? AND f.following_id = n.user_id)
           OR EXISTS (SELECT 1 FROM chat_members a
                      JOIN chat_members b ON b.chat_id = a.chat_id
                      WHERE a.user_id = ? AND b.user_id = n.user_id))
         AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE
           (bl.blocker_id = ? AND bl.blocked_id = n.user_id)
           OR (bl.blocker_id = n.user_id AND bl.blocked_id = ?))))
     ORDER BY (n.user_id = ?) DESC, n.created_at DESC LIMIT 200`
  ).all(now(), req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);
  res.json({
    ok: true,
    notes: rows.filter((r) => !botHiddenFromViewer(r.note_user_id, req.user)).map((r) => ({
      user: publicUser({ ...r, id: r.note_user_id }),
      body: r.note_body,
      createdAt: r.note_created_at,
      expiresAt: r.note_expires_at,
      mine: r.note_user_id === req.user.id,
    })),
  });
});

// ---------------------------------------------------------- suggestions
app.get('/api/suggestions', requireAuth, requireProfile, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const rows = db.prepare(
    `SELECT u.*,
       (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS followers_count
     FROM users u
     WHERE u.id != ? AND u.username IS NOT NULL AND u.name IS NOT NULL AND u.suspended = 0
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM follows f
                       WHERE f.follower_id = ? AND f.following_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = ?))
     ORDER BY u.verified DESC, followers_count DESC, u.created_at ASC LIMIT ?`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, limit);
  res.json({
    ok: true,
    users: rows.map((u) => ({
      ...publicUser(u),
      followers: u.followers_count,
      followersCount: u.followers_count,
      isFollowing: false,
      online: presence.has(u.id) && presence.get(u.id).size > 0,
    })),
  });
});

// ---------------------------------------------------------- chat media/actions
const CHAT_MEDIA_TYPES = {
  'image/jpeg': { type: 'image', ext: 'jpg' },
  'image/png': { type: 'image', ext: 'png' },
  'image/webp': { type: 'image', ext: 'webp' },
  'audio/webm': { type: 'audio', ext: 'webm' },
  'audio/ogg': { type: 'audio', ext: 'ogg' },
  'audio/mp4': { type: 'audio', ext: 'm4a' },
  'audio/mpeg': { type: 'audio', ext: 'mp3' },
  'audio/wav': { type: 'audio', ext: 'wav' },
  'audio/x-wav': { type: 'audio', ext: 'wav' },
};
const CHAT_MEDIA_MAX = 5 * 1024 * 1024;
const CHAT_AUDIO_MAX_SECONDS = 300;
app.post('/api/chats/:id/media', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 4000) {
    return res.status(400).json({ ok: false, error: 'The caption is too long.' });
  }
  if (wordFilterHit(caption)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const reply = validateReplyTo(chatId, req.body && req.body.replyToId, req.user.id);
  if (!reply.ok) return res.status(400).json({ ok: false, error: reply.error });
  const parsed = parseDataUrl(req.body && req.body.media);
  const meta = parsed && CHAT_MEDIA_TYPES[parsed.mime];
  if (!parsed || !meta) {
    return res.status(400).json({
      ok: false,
      error: 'Only a photo (JPEG/PNG/WebP) or voice (WebM/OGG/MP4/MP3/WAV) works in chat.',
    });
  }
  if (!parsed.bytes || parsed.bytes.length < 50) {
    return res.status(400).json({ ok: false, error: 'This file does not look right. Send it again.' });
  }
  if (parsed.bytes.length > CHAT_MEDIA_MAX) {
    return res.status(413).json({ ok: false, error: 'Keep the photo/voice under 5 MB.' });
  }
  if (!mediaSignatureOk(parsed.mime, parsed.bytes)) {
    return res.status(400).json({ ok: false, error: 'This does not look like a real photo/voice. Send it again.' });
  }
  let duration = null;
  if (meta.type === 'audio') {
    duration = Number(req.body && req.body.durationSeconds);
    if (!Number.isFinite(duration) || duration <= 0) duration = null;
    if (duration !== null && duration > CHAT_AUDIO_MAX_SECONDS + 0.5) {
      return res.status(400).json({ ok: false, error: 'The voice message is longer than 5 minutes. Send a shorter one.' });
    }
  }
  const fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
  const filePath = path.join(CHAT_MEDIA_DIR, fileName);
  try { fs.writeFileSync(filePath, parsed.bytes); } catch {
    return res.status(500).json({ ok: false, error: 'The media could not be saved. Please try again.' });
  }
  try {
    const m = insertMessage(chatId, req.user.id, caption, {
      type: meta.type, mediaMime: parsed.mime, mediaPath: fileName,
      mediaSize: parsed.bytes.length, durationSeconds: duration, replyToId: reply.id,
    });
    broadcastMessage(m);
    res.json({ ok: true, message: messageView(m, req.user.id) });
  } catch (e) {
    unlinkInDir(CHAT_MEDIA_DIR, fileName);
    throw e;
  }
});
// Chat file sending: PDF/doc/zip/audio/video/photo/APK sab, size limit admin setting se.
const FILE_EXT_TYPES = {
  pdf: 'file', doc: 'file', docx: 'file', xls: 'file', xlsx: 'file',
  ppt: 'file', pptx: 'file', txt: 'file', csv: 'file', md: 'file',
  zip: 'file', rar: 'file', '7z': 'file', tar: 'file', gz: 'file',
  apk: 'file', exe: 'file', msi: 'file', dmg: 'file', jar: 'file',
  bat: 'file', sh: 'file', ps1: 'file', vbs: 'file', scr: 'file', com: 'file',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', aac: 'audio', flac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video', avi: 'video',
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image',
};
const DANGEROUS_FILE_EXTS = new Set([
  'apk', 'exe', 'msi', 'dmg', 'jar', 'bat', 'sh', 'ps1', 'vbs', 'scr', 'com',
]);
function fileExtOf(name) {
  const m = /\.([a-z0-9]{1,10})$/i.exec(String(name || '').trim());
  return m ? m[1].toLowerCase() : '';
}
function isDangerousFileName(name) {
  return DANGEROUS_FILE_EXTS.has(fileExtOf(name));
}
function cleanFileName(name) {
  const base = String(name || 'file').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 180);
  return base || 'file';
}
function fileSignatureOk(ext, bytes) {
  const starts = (arr) => arr.every((b, i) => bytes[i] === b);
  const ascii = (from, to) => bytes.subarray(from, to).toString('ascii');
  if (ext === 'pdf') return ascii(0, 4) === '%PDF';
  if (['zip', 'docx', 'xlsx', 'pptx', 'apk', 'jar'].includes(ext)) {
    return starts([0x50, 0x4b]); // PK
  }
  if (ext === 'rar') return ascii(0, 4) === 'Rar!';
  if (ext === '7z') return starts([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
  if (['exe', 'msi', 'scr', 'com'].includes(ext)) return ascii(0, 2) === 'MZ';
  if (ext === 'jpg' || ext === 'jpeg') return starts([0xff, 0xd8]);
  if (ext === 'png') return starts([137, 80, 78, 71, 13, 10, 26, 10]);
  if (ext === 'gif') return ascii(0, 3) === 'GIF';
  if (ext === 'webp') return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
  if (['mp4', 'mov', 'm4a'].includes(ext)) return ascii(4, 8) === 'ftyp';
  if (['webm', 'mkv'].includes(ext)) return starts([0x1a, 0x45, 0xdf, 0xa3]);
  if (ext === 'mp3') return ascii(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (ext === 'wav') return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE';
  if (ext === 'ogg') return ascii(0, 4) === 'OggS';
  return true; // doc/xls/ppt/txt/csv/script: signature pakka nahi, ext+size hi check
}
app.post('/api/chats/:id/file', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const settings = siteSettings();
  if (!settings.fileSharingEnabled) {
    return res.status(403).json({ ok: false, code: 'file_sharing_off', error: 'The admin has turned off file sending.' });
  }
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const caption = String((req.body && req.body.caption) || '').trim();
  if (caption.length > 4000) {
    return res.status(400).json({ ok: false, error: 'The caption is too long.' });
  }
  if (wordFilterHit(caption)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const reply = validateReplyTo(chatId, req.body && req.body.replyToId, req.user.id);
  if (!reply.ok) return res.status(400).json({ ok: false, error: reply.error });
  const fileName = cleanFileName(req.body && req.body.fileName);
  const ext = fileExtOf(fileName);
  const type = FILE_EXT_TYPES[ext];
  if (!type) {
    return res.status(400).json({
      ok: false,
      error: 'This file type will not work. Send a PDF, doc, zip, audio, video, photo or APK.',
    });
  }
  const parsed = parseDataUrl(req.body && req.body.media);
  if (!parsed || !parsed.bytes || parsed.bytes.length < 10) {
    return res.status(400).json({ ok: false, error: 'This file does not look right. Send it again.' });
  }
  const maxBytes = settings.fileMaxMb * 1024 * 1024;
  if (parsed.bytes.length > maxBytes) {
    return res.status(413).json({
      ok: false,
      error: `The file is too big. Send a file under ${settings.fileMaxMb} MB.`,
    });
  }
  if (!fileSignatureOk(ext, parsed.bytes)) {
    return res.status(400).json({ ok: false, error: 'The file name and the data inside do not match. Send the real file.' });
  }
  const mime = parsed.mime && parsed.mime !== 'application/octet-stream'
    ? parsed.mime : 'application/octet-stream';
  const storedName = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const filePath = path.join(CHAT_MEDIA_DIR, storedName);
  try { fs.writeFileSync(filePath, parsed.bytes); } catch {
    return res.status(500).json({ ok: false, error: 'The file could not be saved. Please try again.' });
  }
  try {
    const m = insertMessage(chatId, req.user.id, caption, {
      type, mediaMime: mime, mediaPath: storedName, mediaName: fileName,
      mediaSize: parsed.bytes.length, replyToId: reply.id,
      durationSeconds: Number(req.body && req.body.durationSeconds) || null,
    });
    broadcastMessage(m);
    res.json({
      ok: true, message: messageView(m, req.user.id),
      dangerous: isDangerousFileName(fileName),
      warning: isDangerousFileName(fileName)
        ? 'This is an app/program file. Only open files from a trusted friend.'
        : null,
    });
  } catch (e) {
    unlinkInDir(CHAT_MEDIA_DIR, storedName);
    throw e;
  }
});
function getMessageForMember(messageId, userId) {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(messageId));
  if (!m || !isMember(m.chat_id, userId)) return null;
  const hidden = db.prepare(
    'SELECT 1 FROM message_deletions WHERE message_id = ? AND user_id = ?').get(m.id, userId);
  if (hidden) return null;
  return m;
}
app.get('/api/messages/:id/media', requireAuth, requireProfile, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || !m.media_path || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'Media not found.' });
  }
  if (m.sender_id && m.sender_id !== req.user.id
      && isBlockedEither(req.user.id, m.sender_id)) {
    return res.status(404).json({ ok: false, error: 'Media not found.' });
  }
  const filePath = path.join(CHAT_MEDIA_DIR, path.basename(m.media_path));
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'Media not found.' });
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const inlineOk = ['image', 'video', 'audio'].includes(m.type)
    || fileExtOf(m.media_name) === 'pdf';
  const safeName = cleanFileName(m.media_name || `file.${fileExtOf(m.media_path) || 'bin'}`)
    .replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Content-Disposition',
    `${inlineOk && req.query.download !== '1' ? 'inline' : 'attachment'}; filename="${safeName}"`);
  res.type(inlineOk ? (m.media_mime || 'application/octet-stream') : 'application/octet-stream');
  res.sendFile(filePath);
});
app.get('/api/messages/:id/download', requireAuth, requireProfile, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || !m.media_path || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'File not found.' });
  }
  if (m.sender_id && m.sender_id !== req.user.id
      && isBlockedEither(req.user.id, m.sender_id)) {
    return res.status(404).json({ ok: false, error: 'File not found.' });
  }
  const filePath = path.join(CHAT_MEDIA_DIR, path.basename(m.media_path));
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'File not found.' });
  }
  const safeName = cleanFileName(m.media_name || `file.${fileExtOf(m.media_path) || 'bin'}`)
    .replace(/[^\w.\- ]+/g, '_');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.type('application/octet-stream');
  res.sendFile(filePath);
});
const ALLOWED_REACTIONS = ['❤️', '😂', '😮', '😢', '😡', '👍', '🙏', '🔥', '👏'];
function emitMessageUpdate(m, event) {
  for (const uid of chatMembers(m.chat_id)) {
    const view = messageView(m, uid);
    emitToUser(uid, event, {
      chatId: m.chat_id, messageId: m.id, message: view, reactions: view.reactions,
    });
  }
}
app.post('/api/messages/:id/reaction', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || m.deleted_everyone || m.type === 'call') {
    return res.status(404).json({ ok: false, error: 'Message not found.' });
  }
  const emoji = String((req.body && req.body.emoji) || '').trim();
  if (!ALLOWED_REACTIONS.includes(emoji)) {
    return res.status(400).json({ ok: false, error: 'This reaction will not work. Choose from the given emojis.' });
  }
  const existing = db.prepare(
    'SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?'
  ).get(m.id, req.user.id);
  if (existing && existing.emoji === emoji) {
    db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?')
      .run(m.id, req.user.id);
  } else {
    db.prepare(
      `INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji,
         created_at = excluded.created_at`
    ).run(m.id, req.user.id, emoji, now());
  }
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
  emitMessageUpdate(fresh, 'message:reaction');
  const view = messageView(fresh, req.user.id);
  res.json({ ok: true, message: view, reactions: view.reactions });
});
app.patch('/api/messages/:id', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'Message not found.' });
  }
  if (m.sender_id !== req.user.id) {
    return res.status(403).json({ ok: false, error: 'You can only edit your own message.' });
  }
  if ((m.type || 'text') !== 'text') {
    return res.status(400).json({ ok: false, error: 'Only a text message can be edited.' });
  }
  if (now() - m.created_at > 15 * 60 * 1000) {
    return res.status(400).json({ ok: false, error: '15 minutes have passed, the message cannot be edited now.' });
  }
  const body = validateBody(req.body && req.body.body);
  if (!body) return res.status(400).json({ ok: false, error: 'The message is empty or too long.' });
  if (wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?')
    .run(body, now(), m.id);
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
  emitMessageUpdate(fresh, 'message:update');
  res.json({ ok: true, message: messageView(fresh, req.user.id) });
});
app.delete('/api/messages/:id', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m) return res.status(404).json({ ok: false, error: 'Message not found.' });
  const scope = String(req.query.scope || (req.body && req.body.scope) || 'me');
  if (!['everyone', 'me'].includes(scope)) {
    return res.status(400).json({ ok: false, error: 'Keep the delete scope as everyone or me.' });
  }
  if (scope === 'everyone') {
    if (m.sender_id !== req.user.id) {
      return res.status(403).json({ ok: false, error: 'You can only delete your own message for everyone.' });
    }
    if (m.type === 'gift') {
      return res.status(400).json({ ok: false, error: 'A gift message cannot be deleted for everyone. You can delete it for yourself.' });
    }
    if (m.media_path) unlinkInDir(CHAT_MEDIA_DIR, m.media_path);
    db.prepare(
      `UPDATE messages SET deleted_everyone = 1, body = '', media_path = NULL,
         media_mime = NULL, media_size = NULL, duration_seconds = NULL WHERE id = ?`
    ).run(m.id);
    db.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(m.id);
    db.prepare('DELETE FROM poll_votes WHERE message_id = ?').run(m.id);
    db.prepare('DELETE FROM message_corrections WHERE message_id = ?').run(m.id);
    db.prepare('DELETE FROM starred_messages WHERE message_id = ?').run(m.id);
    db.prepare('UPDATE chats SET pinned_message_id = NULL WHERE id = ? AND pinned_message_id = ?')
      .run(m.chat_id, m.id);
    const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
    emitMessageUpdate(fresh, 'message:update');
    return res.json({ ok: true, message: messageView(fresh, req.user.id), scope });
  }
  db.prepare(
    'INSERT OR IGNORE INTO message_deletions (message_id, user_id, created_at) VALUES (?, ?, ?)'
  ).run(m.id, req.user.id, now());
  emitToUser(req.user.id, 'message:update', {
    chatId: m.chat_id, messageId: m.id, deletedForMe: true,
  });
  res.json({ ok: true, scope, messageId: m.id, chatId: m.chat_id });
});
app.patch('/api/chats/:id/prefs', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isInteger(chatId) || !isMember(chatId, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Chat not found.' });
  }
  const body = req.body || {};
  const updates = {};
  if (body.pinned !== undefined) updates.pinned = body.pinned ? 1 : 0;
  if (body.archived !== undefined) updates.archived = body.archived ? 1 : 0;
  if (body.muted !== undefined) updates.muted = body.muted ? 1 : 0;
  if (body.wallpaper !== undefined) {
    if (!WALLPAPERS.includes(String(body.wallpaper))) {
      return res.status(400).json({ ok: false, error: 'Choose a wallpaper from the list.' });
    }
    updates.wallpaper = String(body.wallpaper);
  }
  if (!Object.keys(updates).length) {
    return res.status(400).json({ ok: false, error: 'Send one of pinned, archived, muted or wallpaper.' });
  }
  const keys = Object.keys(updates);
  db.prepare(
    `UPDATE chat_members SET ${keys.map((k) => `${k} = ?`).join(', ')}
     WHERE chat_id = ? AND user_id = ?`
  ).run(...keys.map((k) => updates[k]), chatId, req.user.id);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  const summary = chatSummary(chat, req.user.id);
  res.json({
    ok: true, chat: summary,
    prefs: { pinned: summary.pinned, archived: summary.archived, muted: summary.muted, wallpaper: summary.wallpaper },
  });
});
app.get('/api/chats/:id/search', requireAuth, requireProfile, (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isInteger(chatId) || !isMember(chatId, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Chat not found.' });
  }
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ ok: true, messages: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `SELECT * FROM messages WHERE chat_id = ? AND deleted_everyone = 0
       AND lower(body) LIKE lower(?) ESCAPE '\\'
       AND NOT EXISTS (SELECT 1 FROM message_deletions d
                       WHERE d.message_id = messages.id AND d.user_id = ?)
     ORDER BY id DESC LIMIT 50`
  ).all(chatId, like, req.user.id);
  res.json({ ok: true, messages: rows.map((m) => messageView(m, req.user.id)) });
});


// ---------------------------------------------------------- naye chat feature (2026-12-22)
// Poll, starred, scheduled, reminder, pinned message, wallpaper,
// disappearing, location, Saved Messages, global search. Sab asal kaam
// karte hain; koi bot/fake count nahi.
const WALLPAPERS = ['default', 'blue', 'green', 'pink', 'sand', 'night', 'dots', 'waves'];
const DISAPPEARING_CHOICES = [0, 86400, 604800, 7776000];

app.post('/api/chats/saved', requireAuth, requireProfile, (req, res) => {
  let chat = db.prepare(
    `SELECT c.* FROM chats c JOIN chat_members cm ON cm.chat_id = c.id
     WHERE c.type = 'saved' AND cm.user_id = ? LIMIT 1`).get(req.user.id);
  if (!chat) {
    const t = now();
    const info = db.prepare("INSERT INTO chats (type, name, created_by, created_at) VALUES ('saved', 'Saved Messages', ?, ?)")
      .run(req.user.id, t);
    db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(info.lastInsertRowid, req.user.id, t);
    chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(info.lastInsertRowid);
  }
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});

app.post('/api/chats/:id/poll', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const question = String((req.body && req.body.question) || '').trim();
  const rawOptions = Array.isArray(req.body && req.body.options) ? req.body.options : [];
  const options = rawOptions.map((o) => String(o || '').trim()).filter(Boolean);
  if (!question || question.length > 200) {
    return res.status(400).json({ ok: false, error: 'Write a poll question (up to 200 characters).' });
  }
  if (options.length < 2 || options.length > 6 || options.some((o) => o.length > 80)) {
    return res.status(400).json({ ok: false, error: 'Add 2 to 6 options, each up to 80 characters.' });
  }
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
    return res.status(400).json({ ok: false, error: 'Poll options must be different from each other.' });
  }
  if (wordFilterHit(question) || options.some((o) => wordFilterHit(o))) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const m = insertMessage(chatId, req.user.id, question, { type: 'poll', pollOptions: options });
  broadcastMessage(m);
  res.json({ ok: true, message: messageView(m, req.user.id) });
});

app.post('/api/messages/:id/poll-vote', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || m.type !== 'poll' || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'Poll not found.' });
  }
  let options = [];
  try { options = JSON.parse(m.poll_options || '[]'); } catch { options = []; }
  const idx = Number(req.body && req.body.optionIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= options.length) {
    return res.status(400).json({ ok: false, error: 'Choose one of the poll options.' });
  }
  const existing = db.prepare('SELECT option_index FROM poll_votes WHERE message_id = ? AND user_id = ?')
    .get(m.id, req.user.id);
  if (existing && existing.option_index === idx) {
    db.prepare('DELETE FROM poll_votes WHERE message_id = ? AND user_id = ?').run(m.id, req.user.id);
  } else {
    db.prepare(
      `INSERT INTO poll_votes (message_id, user_id, option_index, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(message_id, user_id) DO UPDATE SET option_index = excluded.option_index, created_at = excluded.created_at`
    ).run(m.id, req.user.id, idx, now());
  }
  emitMessageUpdate(m, 'message:update');
  res.json({ ok: true, message: messageView(m, req.user.id) });
});

app.post('/api/chats/:id/location', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const lat = Number(req.body && req.body.lat);
  const lng = Number(req.body && req.body.lng);
  const label = String((req.body && req.body.label) || '').trim().slice(0, 120);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return res.status(400).json({ ok: false, error: 'This location is not valid. Turn on phone location and try again.' });
  }
  const m = insertMessage(chatId, req.user.id, label, { type: 'location', locationLat: lat, locationLng: lng });
  broadcastMessage(m);
  res.json({ ok: true, message: messageView(m, req.user.id) });
});

app.post('/api/messages/:id/star', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'Message not found.' });
  }
  const existing = db.prepare('SELECT 1 FROM starred_messages WHERE user_id = ? AND message_id = ?')
    .get(req.user.id, m.id);
  if (existing) {
    db.prepare('DELETE FROM starred_messages WHERE user_id = ? AND message_id = ?').run(req.user.id, m.id);
  } else {
    db.prepare('INSERT OR IGNORE INTO starred_messages (user_id, message_id, created_at) VALUES (?, ?, ?)')
      .run(req.user.id, m.id, now());
  }
  res.json({ ok: true, starred: !existing, message: messageView(m, req.user.id) });
});

app.get('/api/me/starred', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT m.*, c.type AS chat_type, c.name AS chat_name FROM starred_messages s
     JOIN messages m ON m.id = s.message_id JOIN chats c ON c.id = m.chat_id
     WHERE s.user_id = ? AND m.deleted_everyone = 0
       AND EXISTS (SELECT 1 FROM chat_members cm WHERE cm.chat_id = m.chat_id AND cm.user_id = ?)
       AND NOT EXISTS (SELECT 1 FROM message_deletions d WHERE d.message_id = m.id AND d.user_id = ?)
     ORDER BY s.created_at DESC LIMIT 100`
  ).all(req.user.id, req.user.id, req.user.id);
  res.json({
    ok: true,
    messages: rows.map((m) => ({
      ...messageView(m, req.user.id),
      chatTitle: m.chat_type === 'saved' ? 'Saved Messages' : (m.chat_name || null),
    })),
  });
});

app.post('/api/chats/:id/pin-message', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  if (!Number.isInteger(chatId) || !isMember(chatId, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Chat not found.' });
  }
  const raw = req.body ? req.body.messageId : null;
  let messageId = null;
  if (raw !== null && raw !== undefined && raw !== '') {
    const m = db.prepare('SELECT id FROM messages WHERE id = ? AND chat_id = ? AND deleted_everyone = 0')
      .get(Number(raw), chatId);
    if (!m) return res.status(404).json({ ok: false, error: 'Message not found in this chat.' });
    messageId = m.id;
  }
  db.prepare('UPDATE chats SET pinned_message_id = ? WHERE id = ?').run(messageId, chatId);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  for (const uid of chatMembers(chatId)) {
    emitToUser(uid, 'chat:pin', { chatId, pinnedMessage: chatSummary(chat, uid).pinnedMessage });
  }
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});

app.post('/api/chats/:id/disappearing', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const seconds = Number(req.body && req.body.seconds);
  if (!DISAPPEARING_CHOICES.includes(seconds)) {
    return res.status(400).json({ ok: false, error: 'Choose Off, 24 hours, 7 days or 90 days.' });
  }
  db.prepare('UPDATE chats SET disappearing_seconds = ? WHERE id = ?').run(seconds, chatId);
  const label = seconds === 0 ? 'off' : seconds === 86400 ? '24 hours' : seconds === 604800 ? '7 days' : '90 days';
  const m = insertMessage(chatId, req.user.id,
    seconds === 0
      ? 'Disappearing messages are off. New messages will stay.'
      : `Disappearing messages are on: new messages will delete themselves after ${label}.`,
    { type: 'system' });
  broadcastMessage(m);
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});

app.post('/api/chats/:id/schedule', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const body = validateBody(req.body && req.body.body);
  const sendAt = Number(req.body && req.body.sendAt);
  if (!body) return res.status(400).json({ ok: false, error: 'Write the message first.' });
  if (!Number.isFinite(sendAt) || sendAt < now() + 30000) {
    return res.status(400).json({ ok: false, error: 'Choose a time at least 1 minute from now.' });
  }
  if (sendAt > now() + 365 * 24 * 3600 * 1000) {
    return res.status(400).json({ ok: false, error: 'Choose a time within the next 1 year.' });
  }
  if (wordFilterHit(body)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const pending = db.prepare(
    "SELECT COUNT(*) AS c FROM scheduled_messages WHERE user_id = ? AND status = 'pending'").get(req.user.id).c;
  if (pending >= 50) {
    return res.status(400).json({ ok: false, error: 'You already have 50 scheduled messages. Cancel one first.' });
  }
  const info = db.prepare(
    'INSERT INTO scheduled_messages (user_id, chat_id, body, send_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.id, chatId, body, Math.round(sendAt), now());
  res.json({
    ok: true,
    scheduled: { id: Number(info.lastInsertRowid), chatId, body, sendAt: Math.round(sendAt) },
  });
});

app.get('/api/me/scheduled', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT s.*, c.type AS chat_type, c.name AS chat_name FROM scheduled_messages s
     JOIN chats c ON c.id = s.chat_id
     WHERE s.user_id = ? AND s.status = 'pending' ORDER BY s.send_at ASC LIMIT 100`
  ).all(req.user.id);
  res.json({
    ok: true,
    scheduled: rows.map((r) => ({
      id: r.id, chatId: r.chat_id, body: r.body, sendAt: r.send_at,
      chatTitle: r.chat_type === 'saved' ? 'Saved Messages' : (r.chat_name || null),
    })),
  });
});

app.delete('/api/scheduled/:id', requireAuth, requireProfile, (req, res) => {
  const info = db.prepare(
    "UPDATE scheduled_messages SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'")
    .run(Number(req.params.id), req.user.id);
  if (!info.changes) return res.status(404).json({ ok: false, error: 'Scheduled message not found.' });
  res.json({ ok: true });
});

app.post('/api/messages/:id/remind', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
  if (!m || m.deleted_everyone || !isMember(m.chat_id, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Message not found.' });
  }
  const remindAt = Number(req.body && req.body.remindAt);
  if (!Number.isFinite(remindAt) || remindAt < now() + 30000) {
    return res.status(400).json({ ok: false, error: 'Choose a reminder time at least 1 minute from now.' });
  }
  if (remindAt > now() + 365 * 24 * 3600 * 1000) {
    return res.status(400).json({ ok: false, error: 'Choose a reminder time within the next 1 year.' });
  }
  const note = String((req.body && req.body.note) || '').trim().slice(0, 200)
    || messagePreviewBody(m, req.user.id).slice(0, 200);
  const info = db.prepare(
    'INSERT INTO message_reminders (user_id, message_id, chat_id, note, remind_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, m.id, m.chat_id, note, Math.round(remindAt), now());
  res.json({ ok: true, reminder: { id: Number(info.lastInsertRowid), remindAt: Math.round(remindAt), note } });
});

app.get('/api/me/reminders', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT * FROM message_reminders WHERE user_id = ? AND status = 'pending'
     ORDER BY remind_at ASC LIMIT 100`).all(req.user.id);
  res.json({
    ok: true,
    reminders: rows.map((r) => ({
      id: r.id, messageId: r.message_id, chatId: r.chat_id, note: r.note, remindAt: r.remind_at,
    })),
  });
});

app.delete('/api/reminders/:id', requireAuth, requireProfile, (req, res) => {
  const info = db.prepare(
    "UPDATE message_reminders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'")
    .run(Number(req.params.id), req.user.id);
  if (!info.changes) return res.status(404).json({ ok: false, error: 'Reminder not found.' });
  res.json({ ok: true });
});

app.get('/api/search/messages', requireAuth, requireProfile, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ ok: true, messages: [] });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `SELECT m.*, c.type AS chat_type, c.name AS chat_name FROM messages m
     JOIN chats c ON c.id = m.chat_id
     JOIN chat_members cm ON cm.chat_id = m.chat_id AND cm.user_id = ?
     WHERE m.deleted_everyone = 0 AND lower(m.body) LIKE lower(?) ESCAPE '\\'
       AND NOT EXISTS (SELECT 1 FROM message_deletions d
                       WHERE d.message_id = m.id AND d.user_id = ?)
     ORDER BY m.id DESC LIMIT 50`
  ).all(req.user.id, like, req.user.id);
  res.json({
    ok: true,
    messages: rows.map((m) => ({
      ...messageView(m, req.user.id),
      chatTitle: m.chat_type === 'saved' ? 'Saved Messages' : (m.chat_name || null),
    })),
  });
});



// ------------------------------------------------- language exchange
// HelloTalk jaisa: bhasha seekhne wale asal log, moments, correction.
// Koi fake user nahi; discover me sirf asal profile-complete user aate hain.
app.get('/api/languages', requireAuth, requireProfile, (req, res) => {
  res.json({ ok: true, languages: LANGUAGES, countries: COUNTRIES });
});

app.get('/api/discover', requireAuth, requireProfile, (req, res) => {
  const native = String(req.query.native || '').trim();
  const learning = String(req.query.learning || '').trim();
  const country = String(req.query.country || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  const interest = String(req.query.interest || '').trim().slice(0, 60);
  const proficiency = String(req.query.proficiency || '').trim();
  const onlyNew = req.query.new === '1';
  if (proficiency && !['Beginner','Elementary','Intermediate','Advanced','Fluent'].includes(proficiency)) return res.status(400).json({ ok: false, error: 'Choose a level from the list.' });
  if (native && !LANGUAGES.includes(native)) return res.status(400).json({ ok: false, error: 'Choose a native language from the list.' });
  if (learning && !LANGUAGES.includes(learning)) return res.status(400).json({ ok: false, error: 'Choose a learning language from the list.' });
  if (country && !COUNTRIES.includes(country)) return res.status(400).json({ ok: false, error: 'Choose a country from the list.' });
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(
    `SELECT u.* FROM users u
     WHERE u.id != ? AND u.username IS NOT NULL AND u.name IS NOT NULL
       AND u.suspended = 0 AND COALESCE(u.discover_visible, 1) = 1
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = u.id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = ?))
       ${native ? 'AND u.native_language = ?' : ''}
       ${learning ? 'AND u.learning_language = ?' : ''}
       ${country ? 'AND u.country = ?' : ''}
       ${interest ? "AND lower(COALESCE(u.interests,'')) LIKE ? ESCAPE '\\'" : ''}
       ${proficiency ? 'AND u.proficiency = ?' : ''}
       ${onlyNew ? 'AND u.created_at > ?' : ''}
       ${q ? "AND (u.username LIKE ? ESCAPE '\\' OR lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\')" : ''}
     ORDER BY
       (u.native_language != '' AND u.native_language = ?) DESC,
       (u.learning_language != '' AND u.learning_language = ?) DESC,
       (u.native_language != '') DESC, u.last_seen_at DESC, u.id DESC
     LIMIT 60`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id,
    ...(native ? [native] : []), ...(learning ? [learning] : []),
    ...(country ? [country] : []),
    ...(interest ? [`%${interest.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`] : []),
    ...(proficiency ? [proficiency] : []), ...(onlyNew ? [now() - 30*24*3600*1000] : []),
    ...(q ? [like, like] : []),
    req.user.learning_language || '', req.user.native_language || '');
  const users = rows
    .filter((u) => !ageGroupMismatch(req.user, u))
    .map((u) => ({
      ...publicUser(u),
      online: presence.has(u.id) && presence.get(u.id).size > 0,
      isFollowing: isFollowing(req.user.id, u.id),
      followersCount: followCounts(u.id).followers,
      matchScore: (u.native_language && u.native_language === req.user.learning_language ? 2 : 0)
        + (u.learning_language && u.learning_language === req.user.native_language ? 2 : 0),
    }))
    .sort((a, b) => (b.matchScore - a.matchScore) || ((b.online ? 1 : 0) - (a.online ? 1 : 0)));
  res.json({ ok: true, users, languages: LANGUAGES, countries: COUNTRIES });
});

// Moments: bhasha ke saath chhoti post. Post wali table hi hai, isliye
// like/comment asal wale hi chalte hain; correction alag se judta hai.
app.post('/api/moments', requireAuth, requireProfile, postLimiter, (req, res) => {
  const body = String((req.body && req.body.body) || '').trim();
  const language = String((req.body && req.body.language) || '').trim()
    || req.user.learning_language || req.user.native_language || '';
  if (!body || body.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Write your moment in 1 to 1000 characters.' });
  }
  if (language && !LANGUAGES.includes(language)) {
    return res.status(400).json({ ok: false, error: 'Choose the language of your moment from the list.' });
  }
  if (wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  const info = db.prepare(
    "INSERT INTO posts (user_id, type, caption, language, is_moment, topic, created_at) VALUES (?, 'text', ?, ?, 1, ?, ?)"
  ).run(req.user.id, body, language, String((req.body && req.body.topic) || '').trim().slice(0, 60), now());
  const postId = Number(info.lastInsertRowid);
  awardCoins(req.user.id, 5, 'moment', 'Posted a moment', 'post', postId, { dailyKindLimit: 3 });
  notifyMentions(req.user.id, body, postId, null, 'moment');
  res.json({ ok: true, post: postView(getPostRow(postId), req.user.id), message: 'Moment posted.' });
});

app.get('/api/moments', requireAuth, requireProfile, (req, res) => {
  const language = String(req.query.language || '').trim();
  if (language && !LANGUAGES.includes(language)) {
    return res.status(400).json({ ok: false, error: 'Choose a language from the list.' });
  }
  const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 50);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const topic = String(req.query.topic || '').trim().slice(0, 60);
  const hashtag = String(req.query.hashtag || '').trim().replace(/^#/, '').slice(0, 40);
  const rows = db.prepare(
    `${POST_SELECT} WHERE p.is_moment = 1 AND ${POST_VISIBLE_SQL}
       ${language ? 'AND p.language = ?' : ''}
       ${topic ? 'AND lower(p.topic) = lower(?)' : ''}
       ${hashtag ? "AND lower(p.caption) LIKE ? ESCAPE '\\'" : ''}
     ORDER BY p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id,
    ...(language ? [language] : []), ...(topic ? [topic] : []),
    ...(hashtag ? [`%#${hashtag.replace(/[\\%_]/g, '\\$&').toLowerCase()}%`] : []), limit, offset);
  res.json({ ok: true, posts: rows.map((row) => postView(row, req.user.id)), hasMore: rows.length === limit });
});

function correctionView(c, userId) {
  return {
    id: c.id, postId: c.post_id, correctedText: c.corrected_text,
    note: c.note || '', createdAt: c.created_at,
    author: {
      id: c.user_id, name: c.name, username: c.username,
      avatar: avatarUrl(c), verified: verifiedOf(c), badge: badgeOf(c),
      title: titleOf(c), effects: effectsOf(c),
      nativeLanguage: c.native_language || '', learningLanguage: c.learning_language || '',
    },
    mine: c.user_id === userId,
  };
}
const CORRECTION_SELECT = `SELECT c.*, u.name, u.username, u.avatar, u.avatar_updated_at,
  u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg,
  u.effect_badge_anim, u.native_language, u.learning_language
  FROM moment_corrections c JOIN users u ON u.id = c.user_id`;

app.get('/api/moments/:id/corrections', requireAuth, requireProfile, (req, res) => {
  const post = getPostRow(Number(req.params.id));
  if (!post || !post.is_moment || !postVisibleTo(post, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Moment not found.' });
  }
  const rows = db.prepare(
    `${CORRECTION_SELECT} WHERE c.post_id = ?
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = c.user_id)
         OR (b.blocker_id = c.user_id AND b.blocked_id = ?))
     ORDER BY c.id ASC LIMIT 100`
  ).all(post.id, req.user.id, req.user.id);
  res.json({ ok: true, corrections: rows.map((c) => correctionView(c, req.user.id)) });
});

app.post('/api/moments/:id/corrections', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const post = getPostRow(Number(req.params.id));
  if (!post || !post.is_moment || !postVisibleTo(post, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Moment not found.' });
  }
  if (post.user_id === req.user.id) {
    return res.status(400).json({ ok: false, error: 'You cannot correct your own moment. Others will help you.' });
  }
  const correctedText = String((req.body && req.body.correctedText) || '').trim();
  const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
  if (!correctedText || correctedText.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Write the corrected version in 1 to 1000 characters.' });
  }
  if (wordFilterHit(correctedText) || wordFilterHit(note)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const info = db.prepare(
    'INSERT INTO moment_corrections (post_id, user_id, corrected_text, note, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(post.id, req.user.id, correctedText, note, now());
  const row = db.prepare(`${CORRECTION_SELECT} WHERE c.id = ?`).get(Number(info.lastInsertRowid));
  awardCoins(req.user.id, 5, 'correction', 'Helped with a correction', 'moment_correction', Number(info.lastInsertRowid), { dailyKindLimit: 5 });
  notify(post.user_id, req.user.id, 'correction', post.id, null, 'corrected your moment');
  const correctionCount = db.prepare('SELECT COUNT(*) AS c FROM moment_corrections WHERE post_id=?').get(post.id).c;
  res.json({ ok: true, correction: correctionView(row, req.user.id), correctionCount });
});

app.delete('/api/corrections/:id', requireAuth, requireProfile, (req, res) => {
  const row = db.prepare('SELECT * FROM moment_corrections WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Correction not found.' });
  const post = getPostRow(row.post_id);
  if (row.user_id !== req.user.id && (!post || post.user_id !== req.user.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot delete this correction.' });
  }
  db.prepare('DELETE FROM moment_corrections WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Correction removed.' });
});

// Chat correction: dusre ke message ka sahi version sujhao, sabko dikhe.
app.post('/api/messages/:id/correct', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const m = getMessageForMember(req.params.id, req.user.id);
  if (!m || m.deleted_everyone) {
    return res.status(404).json({ ok: false, error: 'Message not found.' });
  }
  if (m.sender_id === req.user.id) {
    return res.status(400).json({ ok: false, error: 'You cannot correct your own message.' });
  }
  if (!m.body || m.type === 'call' || m.type === 'system' || m.type === 'gift') {
    return res.status(400).json({ ok: false, error: 'Only a written message can be corrected.' });
  }
  const correctedText = String((req.body && req.body.correctedText) || '').trim();
  const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
  if (!correctedText || correctedText.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Write the corrected version in 1 to 1000 characters.' });
  }
  if (wordFilterHit(correctedText) || wordFilterHit(note)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const corrInfo = db.prepare(
    'INSERT INTO message_corrections (message_id, chat_id, user_id, corrected_text, note, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(m.id, m.chat_id, req.user.id, correctedText, note, now());
  awardCoins(req.user.id, 3, 'correction', 'Helped with a correction', 'message_correction', Number(corrInfo.lastInsertRowid), { dailyKindLimit: 5 });
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(m.id);
  for (const uid of chatMembers(m.chat_id)) {
    emitToUser(uid, 'message:update', { message: messageView(fresh, uid) });
  }
  if (m.sender_id) notify(m.sender_id, req.user.id, 'correction', null, null, 'corrected your message');
  res.json({ ok: true, message: messageView(fresh, req.user.id) });
});

app.delete('/api/message-corrections/:id', requireAuth, requireProfile, (req, res) => {
  const row = db.prepare('SELECT * FROM message_corrections WHERE id = ?').get(Number(req.params.id));
  if (!row || !isMember(row.chat_id, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Correction not found.' });
  }
  const m = db.prepare('SELECT sender_id FROM messages WHERE id = ?').get(row.message_id);
  if (row.user_id !== req.user.id && (!m || m.sender_id !== req.user.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot delete this correction.' });
  }
  db.prepare('DELETE FROM message_corrections WHERE id = ?').run(row.id);
  const fresh = db.prepare('SELECT * FROM messages WHERE id = ?').get(row.message_id);
  if (fresh) {
    for (const uid of chatMembers(row.chat_id)) {
      emitToUser(uid, 'message:update', { message: messageView(fresh, uid) });
    }
  }
  res.json({ ok: true, message: fresh ? messageView(fresh, req.user.id) : null });
});

// Samay par scheduled message bhejo, reminder do, gayab hone wale
// message saaf karo. Server band ho to agle boot par due wala chalega.
function processDueChatJobs() {
  try {
    const t = now();
    const due = db.prepare(
      "SELECT * FROM scheduled_messages WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC LIMIT 50"
    ).all(t);
    for (const job of due) {
      db.prepare("UPDATE scheduled_messages SET status = 'sent' WHERE id = ? AND status = 'pending'").run(job.id);
      const check = canSend(job.chat_id, job.user_id);
      if (!check.ok) continue;
      const m = insertMessage(job.chat_id, job.user_id, job.body, {});
      broadcastMessage(m);
    }
    const reminders = db.prepare(
      "SELECT * FROM message_reminders WHERE status = 'pending' AND remind_at <= ? ORDER BY remind_at ASC LIMIT 50"
    ).all(t);
    for (const r of reminders) {
      db.prepare("UPDATE message_reminders SET status = 'done' WHERE id = ? AND status = 'pending'").run(r.id);
      try {
        const info = db.prepare(
          `INSERT INTO notifications (user_id, actor_id, type, body, created_at)
           VALUES (?, NULL, 'reminder', ?, ?)`).run(r.user_id, `Reminder: ${r.note}`.slice(0, 300), t);
        const row = getNotificationRow(Number(info.lastInsertRowid));
        if (row) emitToUser(r.user_id, 'notification:new', { notification: notificationView(row) });
      } catch (e) { console.error('reminder notify fail', e); }
      emitToUser(r.user_id, 'reminder:due', {
        reminderId: r.id, messageId: r.message_id, chatId: r.chat_id, note: r.note,
      });
    }
    const expired = db.prepare(
      'SELECT id, chat_id, media_path FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ? LIMIT 200'
    ).all(t);
    for (const m of expired) {
      if (m.media_path) {
        try { fs.unlinkSync(path.join(CHAT_MEDIA_DIR, path.basename(m.media_path))); } catch { /* gayab hai */ }
      }
      db.prepare('DELETE FROM messages WHERE id = ?').run(m.id);
      for (const uid of chatMembers(m.chat_id)) {
        emitToUser(uid, 'message:update', { chatId: m.chat_id, messageId: m.id, deletedForMe: true });
      }
    }
  } catch (e) { console.error('chat jobs fail', e); }
}
setInterval(processDueChatJobs, 15000).unref?.();
setTimeout(processDueChatJobs, 3000).unref?.();

// ---------------------------------------------------------- broadcast channels
// Communities ke liye bhi yahi API hai. Sirf admin ya blue-tick (verified)
// user channel bana sakta hai; post sirf owner karta hai.
function channelView(c, userId) {
  const followerCount = db.prepare(
    'SELECT COUNT(*) AS c FROM channel_followers WHERE channel_id = ?').get(c.id).c;
  const last = db.prepare(
    'SELECT * FROM channel_posts WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(c.id);
  const mine = c.owner_id === userId;
  return {
    id: c.id, name: c.name, description: c.description || '',
    owner: {
      id: c.owner_id, name: c.owner_name, username: c.owner_username,
      avatar: avatarUrl({ avatar: c.avatar, avatar_updated_at: c.avatar_updated_at, username: c.owner_username }),
      verified: verifiedOf(c), badge: badgeOf(c), title: titleOf(c), effects: effectsOf(c),
    },
    mine, isOwner: mine,
    following: mine || !!db.prepare(
      'SELECT 1 FROM channel_followers WHERE channel_id = ? AND user_id = ?').get(c.id, userId),
    followerCount,
    lastPost: last ? channelPostView(c, last) : null,
    createdAt: c.created_at,
  };
}
function channelPostView(c, post) {
  return {
    id: post.id, channelId: c.id, body: post.body || '',
    mediaUrl: post.media_path ? `/api/channels/${c.id}/posts/${post.id}/media` : null,
    mediaMime: post.media_mime || null,
    createdAt: post.created_at,
  };
}
const CHANNEL_SELECT = `SELECT c.*, u.name AS owner_name, u.username AS owner_username,
  u.avatar, u.avatar_updated_at, u.verified AS owner_verified, u.badge AS owner_badge, u.title AS owner_title, u.effect_frame AS owner_effect_frame, u.effect_name AS owner_effect_name, u.effect_bg AS owner_effect_bg, u.effect_badge_anim AS owner_effect_badge_anim, u.suspended AS owner_suspended
  FROM channels c JOIN users u ON u.id = c.owner_id`;
function getChannelRow(id) {
  return db.prepare(`${CHANNEL_SELECT} WHERE c.id = ?`).get(Number(id));
}
function channelVisibleTo(c, userId) {
  if (!c) return false;
  if (c.owner_id === userId) return true;
  if (botHiddenFromViewer(c.owner_id, userId)) return false;
  const viewer = db.prepare('SELECT email FROM users WHERE id = ?').get(userId);
  if (viewer && isAdminUser(viewer)) return true;
  if (c.owner_suspended) return false;
  if (isBlockedEither(userId, c.owner_id)) return false;
  return true;
}
app.post('/api/channels', requireAuth, requireProfile, writeLimiter, (req, res) => {
  if (!isAdminUser(req.user) && !verifiedOf(req.user)) {
    return res.status(403).json({
      ok: false, code: 'not_verified',
      error: 'Only the admin or a blue tick user can create a channel.',
    });
  }
  const name = String((req.body && req.body.name) || '').trim();
  const description = String((req.body && req.body.description) || '').trim();
  if (!name || name.length > 60) {
    return res.status(400).json({ ok: false, error: 'Keep the channel name between 1 and 60 characters.' });
  }
  if (description.length > 500) {
    return res.status(400).json({ ok: false, error: 'Keep the channel info under 500 characters.' });
  }
  const info = db.prepare(
    'INSERT INTO channels (owner_id, name, description, created_at) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, name, description, now());
  const channel = getChannelRow(Number(info.lastInsertRowid));
  res.json({ ok: true, channel: channelView(channel, req.user.id), message: 'Channel created.' });
});
app.get('/api/channels', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `${CHANNEL_SELECT}
     WHERE c.owner_id = ? OR (? = 1 OR (u.suspended = 0
       AND NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = c.owner_id AND COALESCE(hbs.hidden_from_users, 0) = 1)
       AND NOT EXISTS (
       SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = c.owner_id)
       OR (b.blocker_id = c.owner_id AND b.blocked_id = ?))))
     ORDER BY (SELECT MAX(cp.created_at) FROM channel_posts cp WHERE cp.channel_id = c.id) DESC,
       c.id DESC LIMIT 200`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id);
  res.json({ ok: true, channels: rows.map((c) => channelView(c, req.user.id)) });
});
app.get('/api/channels/:id', requireAuth, requireProfile, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channelVisibleTo(channel, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Channel not found.' });
  }
  const posts = db.prepare(
    'SELECT * FROM channel_posts WHERE channel_id = ? ORDER BY id DESC LIMIT 100'
  ).all(channel.id);
  res.json({
    ok: true,
    channel: channelView(channel, req.user.id),
    posts: posts.map((post) => channelPostView(channel, post)),
  });
});
app.post('/api/channels/:id/follow', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channelVisibleTo(channel, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Channel not found.' });
  }
  if (channel.owner_id !== req.user.id) {
    db.prepare(
      'INSERT OR IGNORE INTO channel_followers (channel_id, user_id, created_at) VALUES (?, ?, ?)'
    ).run(channel.id, req.user.id, now());
  }
  res.json({ ok: true, channel: channelView(channel, req.user.id), following: true });
});
app.delete('/api/channels/:id/follow', requireAuth, requireProfile, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channelVisibleTo(channel, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Channel not found.' });
  }
  db.prepare('DELETE FROM channel_followers WHERE channel_id = ? AND user_id = ?')
    .run(channel.id, req.user.id);
  const view = channelView(channel, req.user.id);
  res.json({ ok: true, channel: view, following: view.following });
});
app.post('/api/channels/:id/posts', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channel) return res.status(404).json({ ok: false, error: 'Channel not found.' });
  if (channel.owner_id !== req.user.id) {
    return res.status(403).json({ ok: false, error: 'Only the owner can post in the channel.' });
  }
  const body = String((req.body && req.body.body) || '').trim();
  if (body.length > 4000) {
    return res.status(400).json({ ok: false, error: 'Keep the channel post under 4000 characters.' });
  }
  if (wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  let fileName = null;
  let mime = null;
  let size = null;
  if (req.body && req.body.media) {
    const parsed = parseDataUrl(req.body.media);
    const meta = parsed && STATUS_MEDIA_TYPES[parsed.mime];
    if (!parsed || !meta || meta.type !== 'image') {
      return res.status(400).json({ ok: false, error: 'Only a photo (JPEG/PNG/WebP) works in a channel post.' });
    }
    if (!parsed.bytes || parsed.bytes.length < 50) {
      return res.status(400).json({ ok: false, error: 'The photo does not look right. Choose another photo.' });
    }
    if (parsed.bytes.length > POST_IMAGE_MAX) {
      return res.status(413).json({ ok: false, error: 'Keep the photo under 5 MB.' });
    }
    if (!mediaSignatureOk(parsed.mime, parsed.bytes)) {
      return res.status(400).json({ ok: false, error: 'This does not look like a real photo. Choose another photo.' });
    }
    mime = parsed.mime;
    size = parsed.bytes.length;
    fileName = `${crypto.randomBytes(16).toString('hex')}.${meta.ext}`;
    try { fs.writeFileSync(path.join(CHANNELS_MEDIA_DIR, fileName), parsed.bytes); } catch {
      return res.status(500).json({ ok: false, error: 'The channel post could not be saved. Please try again.' });
    }
  }
  if (!body && !fileName) {
    return res.status(400).json({ ok: false, error: 'Write something in the channel post or add a photo.' });
  }
  try {
    const info = db.prepare(
      `INSERT INTO channel_posts (channel_id, author_id, body, media_mime, media_path, media_size, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(channel.id, req.user.id, body, mime, fileName, size, now());
    const post = db.prepare('SELECT * FROM channel_posts WHERE id = ?')
      .get(Number(info.lastInsertRowid));
    const view = channelPostView(channel, post);
    for (const f of db.prepare(
      'SELECT user_id FROM channel_followers WHERE channel_id = ?').all(channel.id)) {
      if (isBlockedEither(req.user.id, f.user_id)) continue;
      notify(f.user_id, req.user.id, 'channel', null, null,
        `posted something new in the "${channel.name}" channel: ${body.slice(0, 120)}`,
        channel.id, post.id);
      emitToUser(f.user_id, 'channel:post', { channelId: channel.id, post: view });
    }
    res.json({ ok: true, post: view, message: 'Channel post published.' });
  } catch (e) {
    if (fileName) unlinkInDir(CHANNELS_MEDIA_DIR, fileName);
    throw e;
  }
});
app.get('/api/channels/:id/posts/:postId/media', requireAuth, requireProfile, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channelVisibleTo(channel, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Channel not found.' });
  }
  const post = db.prepare(
    'SELECT * FROM channel_posts WHERE id = ? AND channel_id = ?'
  ).get(Number(req.params.postId), channel.id);
  if (!post || !post.media_path) {
    return res.status(404).json({ ok: false, error: 'Channel post media not found.' });
  }
  const filePath = path.join(CHANNELS_MEDIA_DIR, path.basename(post.media_path));
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'Channel post media not found.' });
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(post.media_mime || 'application/octet-stream');
  res.sendFile(filePath);
});
app.delete('/api/channels/:id', requireAuth, requireProfile, (req, res) => {
  const channel = getChannelRow(req.params.id);
  if (!channel) return res.status(404).json({ ok: false, error: 'Channel not found.' });
  if (channel.owner_id !== req.user.id && !isAdminUser(req.user)) {
    return res.status(403).json({ ok: false, error: 'Only the owner or admin can delete the channel.' });
  }
  for (const row of db.prepare(
    'SELECT media_path FROM channel_posts WHERE channel_id = ? AND media_path IS NOT NULL'
  ).all(channel.id)) unlinkInDir(CHANNELS_MEDIA_DIR, row.media_path);
  db.prepare('DELETE FROM channels WHERE id = ?').run(channel.id);
  res.json({ ok: true, message: 'Channel removed.' });
});


// ---------------------------------------------------------- site settings
function siteSettings() {
  let wordFilter = [];
  try {
    const parsed = JSON.parse(getSetting('word_filter') || '[]');
    if (Array.isArray(parsed)) {
      wordFilter = parsed.map((w) => String(w).trim().toLowerCase()).filter(Boolean).slice(0, 200);
    }
  } catch { wordFilter = []; }
  const fileMaxMbRaw = Number(getSetting('file_max_mb'));
  return {
    maintenanceMode: getSetting('maintenance_mode') === '1',
    registrationOpen: getSetting('registration_open') !== '0',
    fileSharingEnabled: getSetting('file_sharing_enabled') !== '0',
    fileMaxMb: Number.isFinite(fileMaxMbRaw) && fileMaxMbRaw >= 1
      ? Math.min(25, Math.floor(fileMaxMbRaw)) : 25,
    wordFilter,
  };
}
function wordFilterHit(text) {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  for (const word of siteSettings().wordFilter) {
    if (!word) continue;
    if (/^[a-z0-9_]+$/.test(word)) {
      const re = new RegExp(`(^|[^a-z0-9_])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`);
      if (re.test(lower)) return word;
    } else if (lower.includes(word)) {
      return word;
    }
  }
  return null;
}

// ---------------------------------------------------------- reels
const REEL_VIDEO_MAX = 30 * 1024 * 1024;
const REEL_MAX_SECONDS = 90;
const REEL_SELECT = `SELECT r.*, u.name, u.username, u.avatar, u.avatar_updated_at,
  u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended, u.is_bot, u.bot_category FROM reels r JOIN users u ON u.id = r.user_id`;
function getReelRow(id) {
  return db.prepare(`${REEL_SELECT} WHERE r.id = ?`).get(Number(id));
}
function reelVisibleTo(reel, userId) {
  if (!reel) return false;
  if (reel.user_id === userId) return true;
  if (botHiddenFromViewer(reel.user_id, userId)) return false;
  if (reel.suspended) return false;
  if (isBlockedEither(userId, reel.user_id)) return false;
  return true;
}
function reelView(r, userId) {
  return {
    id: r.id, caption: r.caption || '',
    mediaUrl: r.media_path ? `/api/reels/${r.id}/media` : null,
    mediaMime: r.media_mime || null,
    durationSeconds: r.duration_seconds || null,
    createdAt: r.created_at,
    author: {
      id: r.user_id, name: r.name, username: r.username,
      avatar: avatarUrl(r), verified: verifiedOf(r), badge: badgeOf(r), title: titleOf(r), effects: effectsOf(r),
      isBot: !!r.is_bot, botCategory: r.bot_category || null,
    },
    mine: r.user_id === userId,
    likeCount: db.prepare('SELECT COUNT(*) AS c FROM reel_likes WHERE reel_id=?').get(r.id).c,
    commentCount: db.prepare('SELECT COUNT(*) AS c FROM reel_comments WHERE reel_id=?').get(r.id).c,
    ...aiEngagementCounts('reel', r.id, userId),
    liked: !!db.prepare('SELECT 1 FROM reel_likes WHERE reel_id=? AND user_id=?').get(r.id, userId),
    saved: !!db.prepare('SELECT 1 FROM saved_reels WHERE reel_id=? AND user_id=?').get(r.id, userId),
    authorFollowing: r.user_id !== userId && isFollowing(userId, r.user_id),
    featured: !!r.featured,
  };
}
function deleteReelFile(row) {
  if (row && row.media_path) unlinkInDir(REELS_MEDIA_DIR, row.media_path);
}
app.post('/api/reels', requireAuth, requireProfile, (req, res) => {
  return res.status(410).json({
    ok: false,
    code: 'reel_upload_disabled',
    error: 'OpenTalk reel upload is turned off. Watch YouTube Shorts and Instagram reels inside the app in the Reels tab.',
  });
});

// ---------------------------------------------------------------- YouTube Shorts (official embed)
// Video download/copy kabhi nahi — sirf YouTube ka official iframe player,
// view asal channel ko jata hai. List owner admin panel se sambhalta hai.
const YT_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YT_CATEGORIES = ['comedy','facts','news','tech','study','sports','motivation','mix'];
const YT_CATEGORY_LABELS = { comedy:'😂 Comedy', facts:'🧠 Facts', news:'📰 News', tech:'💻 Tech', study:'📚 Study', sports:'🏏 Sports', motivation:'🔥 Motivation', mix:'🎲 All (mix)' };
function normalizeYtCategory(v, fallback='mix') {
  const c = String(v || '').trim().toLowerCase();
  return YT_CATEGORIES.includes(c) ? c : fallback;
}
// Creator size tag: bada creator feed me sirf ~5%, medium sabse zyada,
// chhota beech me. Admin har channel/Short ka tag badal sakta hai.
const YT_CREATOR_SIZES = ['bada', 'medium', 'chhota'];
const YT_CREATOR_SIZE_LABELS = { bada: '⭐ Big creator', medium: '👤 Medium creator', chhota: '🌱 Small creator' };
function normalizeCreatorSize(v, fallback='medium') {
  const c = String(v || '').trim().toLowerCase();
  return YT_CREATOR_SIZES.includes(c) ? c : fallback;
}
// Video kind: Shorts hi dikhe, lambi video feed me sirf ~4%.
// RSS duration nahi deta, isliye link/title/description ke nishan se
// pehchante hain: /shorts/ link ya #shorts => short; watch/youtu.be
// link bina shorts nishan ke => long. Admin tag badal sakta hai.
const YT_VIDEO_KINDS = ['short', 'long'];
const YT_VIDEO_KIND_LABELS = { short: '📱 Short', long: '🎬 Long video' };
function normalizeVideoKind(v, fallback='short') {
  const c = String(v || '').trim().toLowerCase();
  return YT_VIDEO_KINDS.includes(c) ? c : fallback;
}
function detectVideoKind({ url = '', title = '', description = '' } = {}) {
  const text = `${title} ${description}`.toLowerCase();
  if (/#shorts?\b/.test(text)) return 'short';
  const raw = String(url || '');
  if (/\/shorts\//i.test(raw)) return 'short';
  if (/youtube\.com\/watch|youtu\.be\//i.test(raw)) return 'long';
  // Link hi nahi (RSS entry bina link): shorts nishan nahi to lambi mano,
  // taaki lambi video Shorts feed me ghus na jaye.
  return 'long';
}
const YT_FRESH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
function isFreshShort(row, at = now()) {
  const pub = Number(row.published_at) || 0;
  return pub > 0 && pub >= at - YT_FRESH_WINDOW_MS;
}
function parseYouTubeVideoId(input) {
  const raw = String(input || '').trim();
  if (YT_VIDEO_ID_RE.test(raw)) return raw;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const parts = url.pathname.split('/').filter(Boolean);
    if (['shorts', 'embed', 'live', 'v'].includes(parts[0])) id = parts[1];
    else if (parts[0] === 'watch') id = url.searchParams.get('v');
  }
  return id && YT_VIDEO_ID_RE.test(id) ? id : null;
}
function youtubeShortView(row) {
  return {
    id: row.id,
    videoId: row.video_id,
    title: row.title || '',
    channelName: row.channel_name || '',
    channelHandle: row.channel_handle || '',
    channelId: row.channel_id || '',
    channelUrl: row.channel_handle
      ? `https://www.youtube.com/@${String(row.channel_handle).replace(/^@/, '')}`
      : (row.channel_id ? `https://www.youtube.com/channel/${row.channel_id}` : ''),
    sortOrder: row.sort_order,
    source: row.source || 'manual',
    category: normalizeYtCategory(row.category),
    creatorSize: normalizeCreatorSize(row.creator_size),
    videoKind: normalizeVideoKind(row.video_kind),
    publishedAt: row.published_at || 0,
    isFresh: isFreshShort(row),
    embedUrl: `https://www.youtube-nocookie.com/embed/${row.video_id}`,
    watchUrl: `https://youtube.com/shorts/${row.video_id}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${row.video_id}/hqdefault.jpg`,
  };
}
function listYouTubeShorts() {
  return db.prepare(
    'SELECT * FROM youtube_shorts ORDER BY sort_order ASC, id ASC LIMIT 200'
  ).all().map(youtubeShortView);
}
function seedYouTubeShorts() {
  if (getSetting('youtube_shorts_seeded_v1') === '1') return;
  const seed = [
    ['q6P3XK6z1q0', 'Kutte Se Jung', 'Muse Shorts Creat', '@MuseCreat'],
    ['qhytsqcyp64', 'Kursi Wala Pilot', 'Kishan_yadav', '@CodeshortAi'],
    ['_5zuQ78NasQ', 'Porus ke Haathi vs Alexander', 'Kishan_yadav', '@CodeshortAi'],
  ];
  const insert = db.prepare(
    `INSERT OR IGNORE INTO youtube_shorts
       (video_id, title, channel_name, channel_handle, sort_order, category, creator_size, created_at)
     VALUES (?, ?, ?, ?, ?, 'facts', 'medium', ?)`
  );
  seed.forEach(([videoId, title, channel, handle], i) => {
    insert.run(videoId, title, channel, handle, i + 1, now());
  });
  setSetting('youtube_shorts_seeded_v1', '1');
}

// ---- YouTube Shorts automatic feed (channel RSS, official embed) ----
// Mashhoor channel ke public RSS se taaza video khud aati hain; admin ko
// har video ka link dalna nahi padta. Download/copy kabhi nahi.
const YT_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const YT_AUTO_TTL_MS = 30 * 60 * 1000;
// Ek baar ki marammat: agar koi purani auto row asal me DB me hi ek
// column khisak kar bhari gayi ho (source me channel_id, channel_id me
// published timestamp, published_at me category ka shabd, category me
// creator_size, creator_size me video_kind, video_kind me created_at),
// to use seedha karo. Pehchan pakki hai — source me UC wala channel ID
// aur published_at me category shabd; sahi row me aisa kabhi nahi hota,
// isliye dobara chalane par nuksan nahi (idempotent). Manual row
// (source='manual') ko haath nahi lagta.
function repairShiftedYouTubeShortRows() {
  const rows = db.prepare(
    `SELECT * FROM youtube_shorts
      WHERE source LIKE 'UC%' OR typeof(published_at)='text'`
  ).all();
  if (!rows.length) return 0;
  const chTable = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='youtube_auto_channels'"
  ).get();
  const channelById = new Map();
  if (chTable) {
    for (const ch of db.prepare('SELECT * FROM youtube_auto_channels').all()) {
      channelById.set(ch.channel_id, ch);
    }
  }
  const update = db.prepare(
    `UPDATE youtube_shorts SET source='auto', channel_id=?, published_at=?,
       category=?, creator_size=?, video_kind=?, created_at=? WHERE id=?`
  );
  let fixed = 0;
  for (const row of rows) {
    const shifted = YT_CHANNEL_ID_RE.test(String(row.source || ''));
    const channelId = shifted ? row.source : (row.channel_id || '');
    const channel = channelById.get(channelId);
    const publishedAt = shifted
      ? (Number(row.channel_id) > 0 ? Number(row.channel_id) : 0)
      : (Number(row.published_at) > 0 ? Number(row.published_at) : 0);
    const categoryWord = shifted ? row.published_at : row.published_at;
    const category = YT_CATEGORIES.includes(String(categoryWord || '').toLowerCase())
      ? normalizeYtCategory(categoryWord)
      : (channel ? normalizeYtCategory(channel.category) : normalizeYtCategory(row.category));
    const creatorSize = channel
      ? normalizeCreatorSize(channel.creator_size)
      : normalizeCreatorSize(shifted ? row.category : row.creator_size);
    const kindWord = shifted ? row.creator_size : row.video_kind;
    const videoKind = YT_VIDEO_KINDS.includes(String(kindWord || '').toLowerCase())
      ? normalizeVideoKind(kindWord)
      : detectVideoKind({ title: row.title || '' });
    const createdAt = shifted && Number(row.video_kind) > 1000000000000
      ? Number(row.video_kind)
      : (Number(row.created_at) > 0 ? Number(row.created_at) : now());
    update.run(channelId, publishedAt, category, creatorSize, videoKind,
      createdAt, row.id);
    fixed += 1;
  }
  return fixed;
}
function ensureYouTubeColumns() {
  const cols = db.prepare('PRAGMA table_info(youtube_shorts)').all().map((c) => c.name);
  if (!cols.includes('source')) db.exec("ALTER TABLE youtube_shorts ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'");
  if (!cols.includes('channel_id')) db.exec("ALTER TABLE youtube_shorts ADD COLUMN channel_id TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('published_at')) db.exec('ALTER TABLE youtube_shorts ADD COLUMN published_at INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('category')) db.exec("ALTER TABLE youtube_shorts ADD COLUMN category TEXT NOT NULL DEFAULT 'mix'");
  const chCols = db.prepare('PRAGMA table_info(youtube_auto_channels)').all().map((c) => c.name);
  if (chCols.length && !chCols.includes('category')) {
    db.exec("ALTER TABLE youtube_auto_channels ADD COLUMN category TEXT NOT NULL DEFAULT 'mix'");
  }
  if (!cols.includes('creator_size')) db.exec("ALTER TABLE youtube_shorts ADD COLUMN creator_size TEXT NOT NULL DEFAULT 'medium'");
  if (!cols.includes('video_kind')) {
    db.exec("ALTER TABLE youtube_shorts ADD COLUMN video_kind TEXT NOT NULL DEFAULT 'short'");
    // Purani auto video: title me #shorts nishan nahi to lambi mano.
    // Haath se jodi video 'short' hi rehti hai (owner ne Short samajh kar jodi thi).
    db.exec("UPDATE youtube_shorts SET video_kind='long' WHERE source='auto' AND lower(title) NOT LIKE '%#short%'");
  }
  if (chCols.length && !chCols.includes('creator_size')) {
    db.exec("ALTER TABLE youtube_auto_channels ADD COLUMN creator_size TEXT NOT NULL DEFAULT 'medium'");
  }
  // Gyat bade creator ek hi baar tag karo, taaki admin ka baad ka badlav
  // har boot par wapas na ho jaye. Rao ke channel medium rahenge.
  if (getSetting('youtube_creator_size_seeded_v1') !== '1') {
    const bigIds = ['UCt4t-jeY85JegMlZ-E5UWtA', 'UCj22tfcQrWG7EMEKS0qLeEg', 'UCOhHO2ICt0ti9KAh-QHvttQ'];
    for (const cid of bigIds) {
      db.prepare("UPDATE youtube_auto_channels SET creator_size='bada' WHERE channel_id=?").run(cid);
      db.prepare("UPDATE youtube_shorts SET creator_size='bada' WHERE channel_id=?").run(cid);
    }
    db.prepare("UPDATE youtube_auto_channels SET creator_size='medium' WHERE channel_id='UCCtY0k5L4auUOsUfFua029g'").run();
    db.prepare("UPDATE youtube_shorts SET creator_size='medium' WHERE channel_handle IN ('@MuseCreat','@CodeshortAi')").run();
    setSetting('youtube_creator_size_seeded_v1', '1');
  }
  // Gyat channel/short ko sahi category tag (purane DB par bhi)
  const known = { 'UCCtY0k5L4auUOsUfFua029g':'facts', 'UCt4t-jeY85JegMlZ-E5UWtA':'news',
    'UCj22tfcQrWG7EMEKS0qLeEg':'comedy', 'UCOhHO2ICt0ti9KAh-QHvttQ':'tech' };
  for (const [cid, cat] of Object.entries(known)) {
    db.prepare("UPDATE youtube_auto_channels SET category=? WHERE channel_id=? AND (category='' OR category='mix')").run(cat, cid);
    db.prepare("UPDATE youtube_shorts SET category=? WHERE channel_id=? AND (category='' OR category='mix')").run(cat, cid);
  }
  db.prepare("UPDATE youtube_shorts SET category='facts' WHERE video_id IN ('q6P3XK6z1q0','qhytsqcyp64','_5zuQ78NasQ') AND (category='' OR category='mix')").run();
  // Khiski hui purani auto row ho to seedhi karo (idempotent).
  repairShiftedYouTubeShortRows();
}
function parseYouTubeChannelId(input) {
  const raw = String(input || '').trim();
  if (YT_CHANNEL_ID_RE.test(raw)) return raw;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host !== 'youtube.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts[0] === 'channel' && YT_CHANNEL_ID_RE.test(parts[1] || '')) return parts[1];
  return null;
}
function youtubeAutoEnabled() {
  return getSetting('youtube_auto_enabled') !== '0';
}
function youtubeAutoState() {
  const enabled = youtubeAutoEnabled();
  return { autoEnabled: enabled, autoPaused: !enabled,
    autoStatus: enabled ? 'chalu' : 'paused' };
}
function youtubeChannelView(row) {
  return {
    id: row.id, channelId: row.channel_id, name: row.name || '',
    handle: row.handle || '', enabled: !!row.enabled, category: normalizeYtCategory(row.category),
    creatorSize: normalizeCreatorSize(row.creator_size),
    lastFetchedAt: row.last_fetched_at || 0, lastError: row.last_error || '',
    videoCount: db.prepare(
      "SELECT COUNT(*) AS c FROM youtube_shorts WHERE source='auto' AND channel_id=?"
    ).get(row.channel_id).c,
  };
}
function listYouTubeChannels() {
  return db.prepare('SELECT * FROM youtube_auto_channels ORDER BY id ASC').all()
    .map(youtubeChannelView);
}
function seedYouTubeChannels() {
  ensureYouTubeColumns();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO youtube_auto_channels
       (channel_id, name, handle, enabled, category, creator_size, created_at) VALUES (?, ?, ?, 1, ?, ?, ?)`
  );
  if (getSetting('youtube_auto_channels_seeded_v1') !== '1') {
    const seed = [
      ['UCCtY0k5L4auUOsUfFua029g', 'Muse Shorts Creat', '@MuseCreat', 'facts', 'medium'],
      ['UCt4t-jeY85JegMlZ-E5UWtA', 'Aaj Tak', '@aajtak', 'news', 'bada'],
      ['UCj22tfcQrWG7EMEKS0qLeEg', 'CarryMinati', '@CarryMinati', 'comedy', 'bada'],
      ['UCOhHO2ICt0ti9KAh-QHvttQ', 'Technical Guruji', '@TechnicalGuruji', 'tech', 'bada'],
    ];
    for (const [cid, name, handle, cat, size] of seed) insert.run(cid, name, handle, cat, size, now());
    setSetting('youtube_auto_channels_seeded_v1', '1');
  }
  // Seed v2 (2026-12-22): pool me sirf 4 channel the, isliye ek hi creator
  // baar-baar aa raha tha. Bahut saare Hindi creator jode — comedy sabse
  // zyada (mix me comedy 40%), zyadatar medium/chhota, bada sirf 2 naye
  // (bada ~5% niyam salamat). Har channel ID 2026-12-22 ko channel page
  // (externalId) + RSS feed se verify kiya gaya tha, guess nahi hai.
  // INSERT OR IGNORE: admin ke purane badlav overwrite nahi honge,
  // duplicate nahi banega.
  if (getSetting('youtube_auto_channels_seeded_v2') !== '1') {
    const seedV2 = [
      // comedy (14)
      ['UCqwUrj10mAEsqezcItqvwEw', 'BB Ki Vines', '@BBKiVines', 'comedy', 'bada'],
      ['UC7eHZXheF8nVOfwB2PEslMw', 'ashish chanchlani vines', '@AshishChanchlaniVines', 'comedy', 'medium'],
      ['UCt4atlExw8aj3Bm79nv1fig', 'Round2hell', '@Round2Hell', 'comedy', 'medium'],
      ['UC_vcKmg67vjMP7ciLnSxSHQ', 'Amit Bhadana', '@AmitBhadana', 'comedy', 'medium'],
      ['UCfLuT3JwLx8rvHjHfTymekw', 'Triggered Insaan', '@TriggeredInsaan', 'comedy', 'medium'],
      ['UClfos9f7uDdoun8ZyE9jYFg', 'Fukra Insaan', '@FukraInsaan', 'comedy', 'medium'],
      ['UCPtPyb4VvaNqjkbL_tSVFVA', 'Thugesh', '@Thugesh', 'comedy', 'medium'],
      ['UCw-MAyENxFQmVTOLwlg9YkA', 'Lakshay Chaudhary', '@LakshayChaudhary', 'comedy', 'chhota'],
      ['UCx6F-rETGiz7xf_vkMmX2yQ', 'Mythpat', '@Mythpat', 'comedy', 'medium'],
      ['UC7sRFTKIbH4NNpFXmpUAWuA', 'Be YouNick', '@BeYouNick', 'comedy', 'medium'],
      ['UCYLS9TSah19IsB8yyUpiDzg', 'Jordindian', '@Jordindian', 'comedy', 'chhota'],
      ['UCHxjqzF8Ut8-YubTNdtLl0A', 'Elvish Yadav Vlogs', '@ElvishYadavVlogs', 'comedy', 'medium'],
      ['UCqANbfSMAAMnoygItPvIR0g', 'BakLOL', '@BakLOL', 'comedy', 'chhota'],
      ['UCqNH56x9g4QYVpzmWTzqVYg', 'Dynamo Gaming', '@DynamoGaming', 'comedy', 'medium'],
      // facts (6)
      ['UC00ifCvU8YOOzbL3RdiSTDw', 'GetsetflySCIENCE by Gaurav Thakur', '@GetSetFly', 'facts', 'medium'],
      ['UCGdPm5Aq081vVD7ih9jZf6Q', 'FactTechz', '@FactTechz', 'facts', 'medium'],
      ['UCPN9q7_IXl9zZhgvrpqjeyg', 'Fact Mantra', '@FactMantra', 'facts', 'medium'],
      ['UCd-1pQG-2H5IJl4Jkmy3bXw', 'FactoFusion', '@FactoFusion', 'facts', 'chhota'],
      ['UCHn_TVwTJs-fv_LqiR6dohg', 'FACTIFIED', '@Factified', 'facts', 'medium'],
      ['UCC6gbNO098rkQKCU0ZaLITQ', "Facts' Mine", '@FactsMine', 'facts', 'chhota'],
      // news (8)
      ['UCRWFSbif-RFENbBrSiez1DA', 'ABP NEWS', '@abpnews', 'news', 'medium'],
      ['UCttspZesZIDEwwpVIgoZtWQ', 'IndiaTV', '@indiatv', 'news', 'medium'],
      ['UCPP3etACgdUWvizcES1dJ8Q', 'News18 India', '@News18India', 'news', 'medium'],
      ['UCIvaYmXn910QMdemBG3v1pQ', 'Zee News', '@zeenews', 'news', 'medium'],
      ['UCOutOIcn_oho8pyVN3Ng-Pg', 'TV9 Bharatvarsh', '@tv9bharatvarsh', 'news', 'medium'],
      ['UC7wXt18f2iA3EDXeqAVuKng', 'Republic Bharat', '@RepublicBharat', 'news', 'medium'],
      ['UCO0akufu9MOzyz3nvGIXAAw', 'News24', '@News24', 'news', 'chhota'],
      ['UCcH1_Lw_VbQoxGgDJ2OW0LQ', 'India News', '@indianews', 'news', 'chhota'],
      // tech (6)
      ['UCXUJJNoP1QupwsYIWFXmsZg', 'Tech Burner', '@TechBurner', 'tech', 'medium'],
      ['UCEPL07qzVsOcHd3sMUws65g', 'Trakin Tech', '@TrakinTech', 'tech', 'medium'],
      ['UC8vlDm5xvbxOrCvdu9UNOiA', 'Techno Ruhez', '@TechnoRuhez', 'tech', 'medium'],
      ['UCO2WJZKQoDW4Te6NHx4KfTg', 'Geekyranjit', '@GeekyRanjit', 'tech', 'medium'],
      ['UCS261lQDXjMvc8Jck-2CQEg', 'Gyan Therapy', '@GyanTherapy', 'tech', 'medium'],
      ['UC1tVU8H153ZFO9eRsxdJlhA', 'Technology Gyan', '@TechnologyGyan', 'tech', 'chhota'],
      // study (8)
      ['UCiGyWN6DEbnj2alu7iapuKQ', 'Physics Wallah - Alakh Pandey', '@PhysicsWallah', 'study', 'bada'],
      ['UC9dyrsYEmD4iGJ8Oz1G5dpw', 'Dear Sir', '@DearSir', 'study', 'medium'],
      ['UCT2OYGLtOyyui_9MGrnfyzA', "Let'stute", '@LetsTute', 'study', 'chhota'],
      ['UCx1VY57UmjU76Tgq8YwkklA', 'Unacademy India', '@Unacademy', 'study', 'medium'],
      ['UC5H9MzrMkJ5iuN11vV2PLhA', 'Rojgar with Ankit', '@RojgarwithAnkit', 'study', 'medium'],
      ['UC3HS6gQ79jjn4xHxogw0HiA', 'Magnet Brains', '@MagnetBrainsEducation', 'study', 'medium'],
      ['UCgM9qPLv7R-hTRQIGa4wgKA', 'Testbook', '@Testbook', 'study', 'medium'],
      ['UC1L2JoMpcY6MRLhFd3gg5Xg', 'Adda247 Bank Exams', '@Adda247', 'study', 'medium'],
      // sports (6)
      ['UCVXCo0W9pk2dDkEBNLhTt7A', 'Sports Tak', '@SportsTak', 'sports', 'medium'],
      ['UCmqfX0S3x0I3uwLkPdpX03w', 'Star Sports', '@starsports', 'sports', 'medium'],
      ['UCjFw-0Vdfy2KW78NClGECXw', 'Sports Yaari', '@SportsYaari', 'sports', 'chhota'],
      ['UCSRQXk5yErn4e14vN76upOw', 'Cricbuzz', '@cricbuzz', 'sports', 'medium'],
      ['UCPckg9pijh0KjJm4X0Xhviw', 'News24 Sports', '@News24Sports', 'sports', 'chhota'],
      ['UC5oTaFLOFlLNeAJt_dt5rBw', 'CricTracker', '@crictracker', 'sports', 'medium'],
      // motivation (6)
      ['UCUjDgofZpHEg5-3fbxbVboQ', 'CoachBSR', '@CoachBSR', 'motivation', 'chhota'],
      ['UCqXCX2DnQZh8e4VNT7MPTtA', 'Dr Ujjwal Patni Business coach', '@UjjwalPatni', 'motivation', 'medium'],
      ['UCKjJXmZxk1SiTUQUB28KHpw', 'TsMadaan', '@TSMadaan', 'motivation', 'chhota'],
      ['UCZQDF0x18Xe6RZayvod99zA', 'Him-eesh Madaan', '@HimeeshMadaan', 'motivation', 'medium'],
      ['UCQdyCrZpGq4Bbu6V8LPUDWg', 'BKShivani', '@BKShivani', 'motivation', 'medium'],
      ['UCz22l7kbce-uFJAoaZqxD1A', 'Gaur Gopal Das', '@GaurGopalDas', 'motivation', 'medium'],
    ];
    for (const [cid, name, handle, cat, size] of seedV2) insert.run(cid, name, handle, cat, size, now());
    setSetting('youtube_auto_channels_seeded_v2', '1');
  }
}
function parseYouTubeRss(xml) {
  const items = [];
  const blocks = String(xml || '').match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const block of blocks.slice(0, 15)) {
    const videoId = xmlTag(block, 'yt:videoId');
    if (!YT_VIDEO_ID_RE.test(videoId || '')) continue;
    const title = xmlTag(block, 'title').slice(0, 160);
    const published = Date.parse(xmlTag(block, 'published')) || 0;
    const authorBlock = /<author>([\s\S]*?)<\/author>/i.exec(block);
    const author = authorBlock ? xmlTag(authorBlock[1], 'name').slice(0, 80) : '';
    const linkMatch = /<link[^>]*href="([^"]+)"/i.exec(block);
    const link = linkMatch ? linkMatch[1] : '';
    const description = xmlTag(block, 'media:description').slice(0, 500);
    items.push({ videoId, title, published, author, link, description,
      videoKind: detectVideoKind({ url: link, title, description }) });
  }
  return items;
}
let ytAutoRefreshing = null;
async function refreshYouTubeAutoFeed(force = false) {
  ensureYouTubeColumns();
  if (!youtubeAutoEnabled()) return { skipped: 'disabled', paused: true, added: 0 };
  if (ytAutoRefreshing) return ytAutoRefreshing;
  ytAutoRefreshing = (async () => {
    let added = 0;
    const channels = db.prepare(
      'SELECT * FROM youtube_auto_channels WHERE enabled=1'
    ).all().filter((ch) => force || now() - (ch.last_fetched_at || 0) > YT_AUTO_TTL_MS);
    // Pool bada hai (50+ channel): ek saath sab par bojh na pade, isliye
    // 10-10 ke batch me RSS lao.
    for (let bi = 0; bi < channels.length; bi += 10) {
    await Promise.all(channels.slice(bi, bi + 10).map(async (ch) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const resp = await trendFetch(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${ch.channel_id}`,
          { signal: controller.signal, headers: {
            'User-Agent': 'OpenTalkBot/1.0 (+https://opentalk-production.up.railway.app)',
            Accept: 'application/atom+xml, application/xml, text/xml',
          } }
        );
        if (!resp || !resp.ok) throw new Error(`YouTube RSS is not responding (${resp ? resp.status : 'network'})`);
        const text = await resp.text();
        if (text.length > 1024 * 1024) throw new Error('RSS response is too big');
        const items = parseYouTubeRss(text);
        const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order),0) AS m FROM youtube_shorts').get();
        let order = maxRow.m;
        const insert = db.prepare(
          `INSERT INTO youtube_shorts
             (video_id, title, channel_name, channel_handle, sort_order, source, channel_id, published_at, category, creator_size, video_kind, created_at)
           VALUES (?, ?, ?, ?, ?, 'auto', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(video_id) DO UPDATE SET published_at=excluded.published_at
             WHERE youtube_shorts.published_at=0 AND excluded.published_at>0`
        );
        for (const item of items) {
          order += 1;
          const info = insert.run(item.videoId, item.title,
            item.author || ch.name, ch.handle, order, ch.channel_id,
            item.published, normalizeYtCategory(ch.category), normalizeCreatorSize(ch.creator_size),
            normalizeVideoKind(item.videoKind), now());
          if (info.changes && info.lastInsertRowid) {
            // Conflict-update par bhi changes=1 aata hai; nayi row tabhi
            // gino jab video pehle list me na ho.
            const row = db.prepare('SELECT sort_order FROM youtube_shorts WHERE video_id=?').get(item.videoId);
            if (row && row.sort_order === order) added += 1;
          }
        }
        db.prepare('UPDATE youtube_auto_channels SET last_fetched_at=?, last_error=? WHERE id=?')
          .run(now(), '', ch.id);
      } catch (e) {
        // Network fail: purani list waise hi chalti rahegi.
        db.prepare('UPDATE youtube_auto_channels SET last_fetched_at=?, last_error=? WHERE id=?')
          .run(now(), String(e.message || e).slice(0, 200), ch.id);
      } finally { clearTimeout(timer); }
    }));
    }
    // Bahut purani auto video pool se hatao taaki taaza creator ki jagah
    // bani rahe. Haath se jodi (manual) video kabhi nahi hat ti.
    // Shorts 120 din, lambi video 730 din tak rakho — home/long hisse
    // ke liye purani lambi video pool me bani rahe, prune na ho.
    db.prepare(
      `DELETE FROM youtube_shorts WHERE source='auto' AND published_at>0
       AND ((video_kind<>'long' AND published_at<?)
         OR (video_kind='long' AND published_at<?))`
    ).run(now() - 120 * 24 * 60 * 60 * 1000, now() - 730 * 24 * 60 * 60 * 1000);
    return { added, channels: channels.length };
  })();
  try { return await ytAutoRefreshing; } finally { ytAutoRefreshing = null; }
}
function shuffleRows(rows) {
  for (let i = rows.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  return rows;
}
function ytCreatorKey(row) {
  return String(row.channel_id || row.channel_handle || row.channel_name || row.video_id || '')
    .trim().toLowerCase().replace(/^@/, '');
}
// Feed niyam (Rao):
// - Bade creator sirf ~5%, medium sabse zyada (~70%), chhote ~25%.
// - Sirf Shorts dikhe; lambi video ka chance kewal ~4%.
// - Nayi Shorts (1 mahine ke andar upload) ~60%, purani ~40%.
// - Mix me comedy 40% salamat (har 10 me 4, jab comedy uplabdh ho).
// - Ek creator ke baad agle 10 slot tak wahi creator dobara nahi aayega
//   (dusre creator uplabdh hon tab) — poori feed par lagu hard niyam.
// - Ek creator ek baar aa jaye to dobara aane ka chance 70% kam:
//   uski har agli video ka weight 0.3 guna ho jata hai (0.3, 0.09, ...),
//   isliye alag-alag creator zyada aate hain.
// Pool me kisi size/category ki video kam ho to quota dusre se bhar jata
// hai — feed kabhi khaali nahi rukti, dohrao bhi nahi hota.
// Pool: haath se jodi saari video + auto video me sabse taaza 500.
// (Sirf LIMIT 300 lene se naye channel ki video pool me ghus hi nahi pati thi.)
function allYouTubeShortRows() {
  // Har channel se sabse taaza 10 video — koi ek bada/news channel pool
  // par chha na jaye aur purane comedy Shorts bhi pool me rahen.
  // DHYAAN: UNION ke dono hisso me column naam ek-ek karke likhe hain.
  // Pehle hisse me SELECT * tha — live DB ki purani table me column ka
  // kram alag hai (created_at pehle, ALTER se jude column baad me), isliye
  // UNION position se milakar auto rows ke field ek khiska deta tha
  // (source me channel_id, published_at me category...). DB ki row sahi
  // thi, padhne me gadbad hoti thi — isiliye creator gap bhi kamzor tha.
  const cols = `id, video_id, title, channel_name, channel_handle, sort_order,
            source, channel_id, published_at, category, creator_size,
            video_kind, created_at`;
  return db.prepare(
    `SELECT ${cols} FROM youtube_shorts WHERE source<>'auto'
     UNION ALL
     SELECT ${cols} FROM (
       SELECT *, ROW_NUMBER() OVER (
         PARTITION BY channel_id, video_kind
         ORDER BY published_at DESC, id DESC
       ) AS rn FROM youtube_shorts WHERE source='auto'
     ) WHERE rn <= CASE WHEN video_kind='long' THEN 15 ELSE 10 END`
  ).all();
}
const YT_CREATOR_GAP = 10;
function shuffledYouTubeShorts(category = 'mix') {
  ensureYouTubeColumns();
  const cat = normalizeYtCategory(category);
  let rows = allYouTubeShortRows();
  if (cat !== 'mix') rows = rows.filter((r) => normalizeYtCategory(r.category) === cat);
  const len = Math.min(200, rows.length);
  if (!len) return [];

  // Size quota pehli 60 Shorts par lagu hota hai — wahi hissa user asal
  // me scroll karke dekhta hai. Uske baad bachi video repeat-penalty ke
  // kram me aati hain. Kami pade to pehle medium, phir chhota bharta hai;
  // bada 5% se upar tabhi jata hai jab dusre size ki video hi na bachi ho.
  const quotaLen = Math.min(len, 60);
  const avail = { bada: 0, medium: 0, chhota: 0 };
  for (const r of rows) avail[normalizeCreatorSize(r.creator_size)] += 1;
  const target = {
    bada: Math.round(quotaLen * 0.05),
    medium: Math.round(quotaLen * 0.70),
    chhota: 0,
  };
  target.chhota = quotaLen - target.bada - target.medium;
  for (const size of YT_CREATOR_SIZES) target[size] = Math.min(target[size], avail[size]);
  let deficit = quotaLen - YT_CREATOR_SIZES.reduce((a, size) => a + target[size], 0);
  for (const size of ['medium', 'chhota', 'bada']) {
    const add = Math.min(deficit, avail[size] - target[size]);
    target[size] += add;
    deficit -= add;
  }

  // Lambi video ~4% aur nayi (1 mahine ke andar) ~60% — dono quota
  // pehli 60 par, uplabdhata se bandhe hue. Slot pattern se phailaye
  // jate hain taaki lambi/nayi ek jagah ikatthi na ho jayein.
  const at = now();
  const longAvail = rows.filter((r) => normalizeVideoKind(r.video_kind) === 'long').length;
  const freshAvail = rows.filter((r) => isFreshShort(r, at)).length;
  const oldAvail = rows.length - freshAvail;
  const spreadSlots = (count, total) => {
    const set = new Set();
    for (let i = 0; i < count; i++) set.add(Math.floor(((i + 0.5) * total) / count));
    return set;
  };
  // Lambi ~4% target hai, sirf khaali jagah bharna nahi: Shorts bahut
  // hon tab bhi 4% lambi aayegi, kam hon to uplabdhata se bandhi rahegi.
  const longCount = Math.min(Math.round(quotaLen * 0.04), longAvail);
  const longSlots = longCount > 0 ? spreadSlots(longCount, quotaLen) : new Set();
  // Nayi 60%: purani kam ho to nayi zyada aana majboori hai (feed bharna hai).
  const freshCount = Math.max(
    Math.min(Math.round(quotaLen * 0.60), freshAvail),
    Math.min(freshAvail, quotaLen - Math.min(oldAvail, quotaLen)));
  const freshSlots = new Set();
  if (freshCount > 0) {
    // Har 5 me 3 nayi wala pattern (60%), kul freshCount se bandha.
    const pattern = [1, 1, 0, 1, 0];
    for (let i = 0; i < quotaLen && freshSlots.size < freshCount; i++) {
      if (pattern[i % pattern.length] === 1) freshSlots.add(i);
    }
    for (let i = quotaLen - 1; i >= 0 && freshSlots.size < freshCount; i--) {
      freshSlots.add(i);
    }
  }

  // Mix me comedy slot 40% (uplabdhata se bandha hua).
  let comedySlots = null;
  if (cat === 'mix') {
    const comedyAvail = rows.filter((r) => normalizeYtCategory(r.category) === 'comedy').length;
    const otherAvail = rows.length - comedyAvail;
    const comedyCount = Math.max(Math.min(Math.round(len * 0.40), comedyAvail),
      Math.min(comedyAvail, len - Math.min(otherAvail, len)));
    comedySlots = new Set();
    // Har 10 me 4 comedy wala pattern (pehli 10 me bhi 4), kul comedy
    // uplabdhata se bandha hua.
    const pattern = [1, 0, 0, 1, 0, 1, 0, 0, 1, 0];
    for (let i = 0; i < len && comedySlots.size < comedyCount; i++) {
      if (pattern[i % pattern.length] === 1) comedySlots.add(i);
    }
    // Dusri category kam ho to bache slot bhi comedy se bharo.
    for (let i = len - 1; i >= 0 && comedySlots.size < comedyCount; i--) {
      comedySlots.add(i);
    }
  }

  const pool = rows.slice();
  const seenCreator = new Map();
  const lastCreatorSlot = new Map();
  const assigned = { bada: 0, medium: 0, chhota: 0 };
  const out = [];
  for (let slot = 0; slot < len && pool.length; slot++) {
    // Is slot ke liye chaha gaya size: quota ke hisab se sabse peeche wala.
    // Quota hisse ke baad size ki bandish nahi, sirf repeat penalty.
    let wantSize = null;
    if (slot < quotaLen) {
      let bestDeficit = -Infinity;
      for (const size of YT_CREATOR_SIZES) {
        const d = (target[size] * (slot + 1)) / quotaLen - assigned[size];
        if (d > bestDeficit) { bestDeficit = d; wantSize = size; }
      }
    }
    let candidates = pool;
    if (comedySlots) {
      const wantComedy = comedySlots.has(slot);
      const byCat = pool.filter((r) =>
        (normalizeYtCategory(r.category) === 'comedy') === wantComedy);
      if (byCat.length) candidates = byCat;
    }
    // Saare quota ek saath nibhao: har candidate ko is slot ki chahat
    // (size / lambi-Short / nayi-purani) se kitna mel hai, us par number
    // do; sabse kam galti wale hisse me se repeat-penalty se chuno.
    // Bada/lambi cap todna sabse badi galti hai; nayi 60% naram target
    // hai, kyunki nayi video aksar bade channel se hi aati hai — dono
    // ek saath sambhav na hon to cap pehle bachega.
    let sized = candidates;
    if (slot < quotaLen) {
      const wantLong = longSlots.has(slot);
      const wantFresh = freshSlots.has(slot);
      const penalty = (r) => {
        let pen = 0;
        // Hard diversity niyam: ek creator ke baad agle 10 slot tak wahi
        // creator dobara nahi (dusre creator uplabdh hon tab). Ye galti
        // baaki sab quota se badi hai, isliye penalty sabse zyada.
        const lastSlot = lastCreatorSlot.get(ytCreatorKey(r));
        if (lastSlot !== undefined && slot - lastSlot <= YT_CREATOR_GAP) pen += 55;
        const size = normalizeCreatorSize(r.creator_size);
        if (wantSize && size !== wantSize) {
          pen += size === 'bada' ? 20 : wantSize === 'bada' ? 2 : 3;
        }
        const isLong = normalizeVideoKind(r.video_kind) === 'long';
        if (isLong !== wantLong) pen += isLong ? 60 : 6;
        if (isFreshShort(r, at) !== wantFresh) pen += 4;
        return pen;
      };
      let best = Infinity;
      for (const r of candidates) best = Math.min(best, penalty(r));
      sized = candidates.filter((r) => penalty(r) === best);
    }
    // Quota hisse ke baad bhi 10-slot gap niyam lagu rahe: gap todne wale
    // candidate tabhi bachen jab koi dusra creator bacha hi na ho
    // (pool chhota ho to jitna sambhav ho utna gap).
    const gapOk = sized.filter((r) => {
      const lastSlot = lastCreatorSlot.get(ytCreatorKey(r));
      return lastSlot === undefined || slot - lastSlot > YT_CREATOR_GAP;
    });
    if (gapOk.length) sized = gapOk;
    // Repeat penalty: creator jitni baar aa chuka, weight utna 0.3 guna.
    let totalWeight = 0;
    const weights = sized.map((r) => {
      const w = Math.pow(0.3, seenCreator.get(ytCreatorKey(r)) || 0);
      totalWeight += w;
      return w;
    });
    let roll = Math.random() * totalWeight;
    let picked = sized[sized.length - 1];
    for (let i = 0; i < sized.length; i++) {
      roll -= weights[i];
      if (roll <= 0) { picked = sized[i]; break; }
    }
    pool.splice(pool.indexOf(picked), 1);
    seenCreator.set(ytCreatorKey(picked), (seenCreator.get(ytCreatorKey(picked)) || 0) + 1);
    lastCreatorSlot.set(ytCreatorKey(picked), slot);
    assigned[normalizeCreatorSize(picked.creator_size)] += 1;
    out.push(picked);
  }
  return out.map(youtubeShortView);
}
// Shorts search: hamari feed ke andar title/channel/handle/category se khoj.
// Guest bhi khoj sakta hai; bahar YouTube search nahi hota.
const YT_SEARCH_SYNONYMS = {
  hansi: 'comedy', mazak: 'comedy', funny: 'comedy', joke: 'comedy',
  khabar: 'news', samachar: 'news', takneek: 'tech', mobile: 'tech',
  padhai: 'study', exam: 'study', khel: 'sports', cricket: 'sports',
  josh: 'motivation', hausla: 'motivation', jaankari: 'facts', gyaan: 'facts',
};
function normalizeSearchText(v) {
  return String(v || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim().replace(/\s+/g, ' ');
}
function searchYouTubeShorts(query, poolRows = null) {
  ensureYouTubeColumns();
  const q = normalizeSearchText(String(query || '').slice(0, 80));
  const rows = poolRows || allYouTubeShortRows();
  const counts = {};
  for (const r of rows) {
    const c = normalizeYtCategory(r.category);
    if (c !== 'mix') counts[c] = (counts[c] || 0) + 1;
  }
  const suggestions = YT_CATEGORIES.filter((c) => c !== 'mix' && counts[c])
    .sort((a, b) => counts[b] - counts[a])
    .map((c) => ({ id: c, label: YT_CATEGORY_LABELS[c], count: counts[c] }));
  if (!q) return { query: '', shorts: [], suggestions };
  const terms = q.split(' ').filter(Boolean).slice(0, 6);
  const scored = [];
  for (const row of rows) {
    const cat = normalizeYtCategory(row.category);
    const fields = {
      title: normalizeSearchText(row.title),
      channel: normalizeSearchText(`${row.channel_name || ''} ${row.channel_handle || ''}`),
      category: normalizeSearchText(`${cat} ${YT_CATEGORY_LABELS[cat] || ''}`),
      video: normalizeSearchText(row.video_id),
    };
    let score = 0;
    let matchedAll = true;
    for (const term of terms) {
      const syn = YT_SEARCH_SYNONYMS[term];
      let s = 0;
      if (fields.title === q) s = Math.max(s, 100);
      if (fields.title.startsWith(term)) s = Math.max(s, 60);
      if (fields.title.includes(term)) s = Math.max(s, 45);
      if (fields.channel.includes(term)) s = Math.max(s, 40);
      if (fields.category.split(' ').includes(term) || (syn && cat === syn)) s = Math.max(s, 35);
      if (fields.video.includes(term)) s = Math.max(s, 20);
      if (!s) { matchedAll = false; break; }
      score += s;
    }
    if (matchedAll) scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score
    || (b.row.published_at || 0) - (a.row.published_at || 0)
    || b.row.id - a.row.id);
  return {
    query: q,
    shorts: scored.slice(0, 100).map(({ row }) => youtubeShortView(row)),
    suggestions,
  };
}

// ---- Poori YouTube-jaisi jagah OpenTalk ke andar ----
// youtube.com ko seedha iframe me nahi dal sakte (YouTube khud rokta
// hai), isliye andar apni home/watch/channel/search jagah hai. Video
// hamesha official embed player se chalti hai, koi tap bahar nahi jata.
function ytPoolRows(category = 'mix') {
  ensureYouTubeColumns();
  const cat = normalizeYtCategory(category);
  let rows = allYouTubeShortRows();
  if (cat !== 'mix') rows = rows.filter((r) => normalizeYtCategory(r.category) === cat);
  return rows;
}
// Home kram: taaza pehle, lekin ek hi creator lagatar na aaye.
function ytHomeOrder(rows) {
  const sorted = rows.slice().sort((a, b) =>
    (b.published_at || 0) - (a.published_at || 0) || b.id - a.id);
  const out = [];
  const used = new Map();
  const pool = sorted.slice();
  while (pool.length && out.length < 120) {
    let idx = pool.findIndex((r) => {
      const last = out[out.length - 1];
      return !last || ytCreatorKey(last) !== ytCreatorKey(r);
    });
    if (idx < 0) idx = 0;
    // Ek creator home par zyada se zyada 4 baar, jab dusre bache hon.
    if ((used.get(ytCreatorKey(pool[idx])) || 0) >= 4) {
      const alt = pool.findIndex((r) => (used.get(ytCreatorKey(r)) || 0) < 4);
      if (alt >= 0) idx = alt;
    }
    const [picked] = pool.splice(idx, 1);
    used.set(ytCreatorKey(picked), (used.get(ytCreatorKey(picked)) || 0) + 1);
    out.push(picked);
  }
  return out;
}
function youtubeHomeFeed(category = 'mix') {
  const rows = ytPoolRows(category);
  const longs = ytHomeOrder(rows.filter((r) => normalizeVideoKind(r.video_kind) === 'long'));
  const shorts = shuffledYouTubeShorts(category)
    .filter((v) => v.videoKind === 'short');
  const items = [];
  let li = 0; let si = 0; let round = 0;
  while (li < longs.length || si < shorts.length) {
    const takeLong = round === 0 ? 2 : 3;
    for (let i = 0; i < takeLong && li < longs.length; i++, li++) {
      items.push({ type: 'long', video: youtubeShortView(longs[li]) });
    }
    if (si < shorts.length) {
      items.push({ type: 'shorts', videos: shorts.slice(si, si + 8) });
      si += 8;
    }
    round += 1;
    if (items.length > 80) break;
  }
  return {
    items,
    counts: {
      long: rows.filter((r) => normalizeVideoKind(r.video_kind) === 'long').length,
      short: rows.filter((r) => normalizeVideoKind(r.video_kind) === 'short').length,
      channels: new Set(rows.map(ytCreatorKey)).size,
    },
  };
}
function ytRelated(video, rows) {
  const others = rows.filter((r) => r.video_id !== video.videoId);
  const sameCat = others.filter((r) => normalizeYtCategory(r.category) === video.category);
  const rest = others.filter((r) => normalizeYtCategory(r.category) !== video.category);
  const longs = ytHomeOrder([...sameCat, ...rest]
    .filter((r) => normalizeVideoKind(r.video_kind) === 'long')).slice(0, 20);
  const shorts = ytHomeOrder([...sameCat, ...rest]
    .filter((r) => normalizeVideoKind(r.video_kind) === 'short')).slice(0, 12);
  return { longs: longs.map(youtubeShortView), shorts: shorts.map(youtubeShortView) };
}
function youtubeWatch(videoId) {
  ensureYouTubeColumns();
  const rows = allYouTubeShortRows();
  const row = rows.find((r) => r.video_id === videoId)
    || db.prepare('SELECT * FROM youtube_shorts WHERE video_id=?').get(videoId);
  const video = row ? youtubeShortView(row) : {
    id: 0, videoId, title: 'YouTube video', channelName: '', channelHandle: '',
    channelId: '', channelUrl: '', sortOrder: 0, source: 'link', category: 'mix',
    creatorSize: 'medium', videoKind: 'long', publishedAt: 0, isFresh: false,
    embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
    watchUrl: `https://youtube.com/watch?v=${videoId}`,
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
  return { video, related: ytRelated(video, rows) };
}
function youtubeChannelPage({ channelId = '', handle = '', name = '' } = {}) {
  ensureYouTubeColumns();
  const rows = allYouTubeShortRows();
  const wantId = String(channelId || '').trim();
  const wantHandle = String(handle || '').trim().toLowerCase().replace(/^@/, '');
  const wantName = normalizeSearchText(name);
  const mine = rows.filter((r) =>
    (wantId && r.channel_id === wantId)
    || (wantHandle && String(r.channel_handle || '').toLowerCase().replace(/^@/, '') === wantHandle)
    || (wantName && normalizeSearchText(r.channel_name) === wantName));
  if (!mine.length) return null;
  const first = mine[0];
  const byDate = (a, b) => (b.published_at || 0) - (a.published_at || 0) || b.id - a.id;
  return {
    channel: {
      channelId: first.channel_id || '', name: first.channel_name || '',
      handle: first.channel_handle || '',
      category: normalizeYtCategory(first.category),
      creatorSize: normalizeCreatorSize(first.creator_size),
    },
    shorts: mine.filter((r) => normalizeVideoKind(r.video_kind) === 'short')
      .sort(byDate).map(youtubeShortView),
    longs: mine.filter((r) => normalizeVideoKind(r.video_kind) === 'long')
      .sort(byDate).map(youtubeShortView),
  };
}
// Official YouTube Data API search — sirf tab jab YOUTUBE_API_KEY env
// me ho. Key kabhi code/GitHub me nahi, jawab me bhi nahi dikhti.
function youtubeApiKey() {
  return String(process.env.YOUTUBE_API_KEY || '').trim();
}
function parseIsoDuration(iso) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(iso || ''));
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}
async function youtubeApiSearch(query) {
  const key = youtubeApiKey();
  if (!key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const params = new URLSearchParams({
      part: 'snippet', type: 'video', maxResults: '25', q: query,
      regionCode: 'IN', relevanceLanguage: 'hi', safeSearch: 'moderate', key,
    });
    const resp = await trendFetch(
      `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
      { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!resp || !resp.ok) throw new Error(`YouTube API is not responding (${resp ? resp.status : 'network'})`);
    const data = JSON.parse(await resp.text());
    const found = (Array.isArray(data.items) ? data.items : [])
      .filter((it) => it && it.id && YT_VIDEO_ID_RE.test(it.id.videoId || ''));
    const durations = new Map();
    if (found.length) {
      const dParams = new URLSearchParams({
        part: 'contentDetails', id: found.map((it) => it.id.videoId).join(','), key,
      });
      const dResp = await trendFetch(
        `https://www.googleapis.com/youtube/v3/videos?${dParams.toString()}`,
        { signal: controller.signal, headers: { Accept: 'application/json' } });
      if (dResp && dResp.ok) {
        const dData = JSON.parse(await dResp.text());
        for (const v of (Array.isArray(dData.items) ? dData.items : [])) {
          durations.set(v.id, parseIsoDuration(v.contentDetails && v.contentDetails.duration));
        }
      }
    }
    return found.map((it) => {
      const sn = it.snippet || {};
      const secs = durations.get(it.id.videoId) || 0;
      return {
        id: 0, videoId: it.id.videoId,
        title: String(sn.title || '').slice(0, 160),
        channelName: String(sn.channelTitle || '').slice(0, 80),
        channelHandle: '', channelId: String(sn.channelId || ''),
        channelUrl: '', sortOrder: 0, source: 'youtube-api', category: 'mix',
        creatorSize: 'medium',
        videoKind: secs > 0 && secs <= 60 ? 'short' : 'long',
        durationSec: secs,
        publishedAt: Date.parse(sn.publishedAt || '') || 0,
        isFresh: false,
        embedUrl: `https://www.youtube-nocookie.com/embed/${it.id.videoId}`,
        watchUrl: `https://youtube.com/watch?v=${it.id.videoId}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${it.id.videoId}/hqdefault.jpg`,
      };
    });
  } finally { clearTimeout(timer); }
}
const YT_HOME_CATEGORIES = () => YT_CATEGORIES.map((c) => ({ id: c, label: YT_CATEGORY_LABELS[c] }));
app.get('/api/youtube-home', guestFeedLimiter, async (req, res) => {
  await refreshYouTubeAutoFeed(false).catch(() => {});
  const category = normalizeYtCategory(req.query.category);
  const home = youtubeHomeFeed(category);
  res.json({ ok: true, guest: !userFromRequest(req), category,
    categories: YT_HOME_CATEGORIES(), items: home.items, counts: home.counts,
    searchScope: youtubeApiKey() ? 'youtube' : 'pool',
    autoEnabled: youtubeAutoEnabled() });
});
app.get('/api/youtube-watch/:videoId', guestFeedLimiter, (req, res) => {
  const videoId = parseYouTubeVideoId(req.params.videoId);
  if (!videoId) return res.status(400).json({ ok: false, error: 'The video link is not valid.' });
  const watch = youtubeWatch(videoId);
  res.json({ ok: true, guest: !userFromRequest(req), ...watch });
});
app.get('/api/youtube-channel', guestFeedLimiter, (req, res) => {
  const page = youtubeChannelPage({
    channelId: req.query.channelId, handle: req.query.handle, name: req.query.name,
  });
  if (!page) return res.status(404).json({ ok: false,
    error: 'This channel was not found in the OpenTalk pool.' });
  res.json({ ok: true, guest: !userFromRequest(req), ...page });
});
app.get('/api/youtube-search', guestFeedLimiter, async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ ok: false,
    error: 'Write at least 2 characters.' });
  const found = searchYouTubeShorts(q);
  const poolVideos = found.shorts;
  let apiVideos = null; let apiError = '';
  if (youtubeApiKey()) {
    try { apiVideos = await youtubeApiSearch(q); }
    catch (e) { apiError = String(e.message || e).slice(0, 160); }
  }
  const seen = new Set(poolVideos.map((v) => v.videoId));
  const extra = (apiVideos || []).filter((v) => !seen.has(v.videoId));
  const videos = [...poolVideos, ...extra];
  res.json({ ok: true, guest: !userFromRequest(req), query: found.query,
    videos,
    longs: videos.filter((v) => v.videoKind === 'long'),
    shorts: videos.filter((v) => v.videoKind === 'short'),
    suggestions: found.suggestions,
    searchScope: youtubeApiKey() ? 'youtube' : 'pool',
    scopeNote: youtubeApiKey()
      ? 'Searching all of YouTube (official API).'
      : 'Right now search only happens in the OpenTalk channel pool. For full YouTube search, YOUTUBE_API_KEY must be set on the server.',
    apiError });
});
app.get('/api/youtube-shorts', guestFeedLimiter, async (req, res) => {
  await refreshYouTubeAutoFeed(false).catch(() => {});
  const category = normalizeYtCategory(req.query.category);
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q) {
    const found = searchYouTubeShorts(q);
    return res.json({ ok: true, guest: !userFromRequest(req), category,
      categories: YT_CATEGORIES.map((c) => ({ id: c, label: YT_CATEGORY_LABELS[c] })),
      query: found.query, shorts: found.shorts, suggestions: found.suggestions,
      autoEnabled: youtubeAutoEnabled() });
  }
  res.json({ ok: true, guest: !userFromRequest(req), category,
    categories: YT_CATEGORIES.map((c) => ({ id: c, label: YT_CATEGORY_LABELS[c] })),
    shorts: shuffledYouTubeShorts(category), autoEnabled: youtubeAutoEnabled() });
});
app.get('/api/admin/youtube-shorts', requireAuth, requireAdmin, (req, res) => {
  ensureYouTubeColumns();
  res.json({ ok: true, shorts: listYouTubeShorts(),
    ...youtubeAutoState(), channels: listYouTubeChannels() });
});
app.post('/api/admin/youtube-auto', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body || {};
  if (body.enabled !== undefined) {
    setSetting('youtube_auto_enabled', body.enabled ? '1' : '0');
    auditAdmin(req, 'youtube_auto.toggle', 'youtube_auto', 0, body.enabled ? 'on' : 'off');
  }
  let refresh = null;
  if (body.refresh) {
    refresh = await refreshYouTubeAutoFeed(true).catch((e) => ({ error: String(e.message || e) }));
    auditAdmin(req, 'youtube_auto.refresh', 'youtube_auto', 0, JSON.stringify(refresh));
  }
  res.json({ ok: true, ...youtubeAutoState(),
    channels: listYouTubeChannels(), shorts: listYouTubeShorts(), refresh,
    message: refresh && refresh.paused
      ? '⏸️ Auto feed is paused — new videos will not come from RSS. Old videos in the pool will stay visible; turn the switch on to resume.'
      : body.refresh ? 'Auto feed refreshed.'
      : body.enabled === true ? 'Auto feed resumed — new videos will come from RSS again.'
      : body.enabled === false ? '⏸️ Auto feed paused — old videos in the pool will stay visible.'
      : 'Setting saved.' });
});
app.post('/api/admin/youtube-auto/channels', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body || {};
  const channelId = parseYouTubeChannelId(body.url || body.channelId);
  if (!channelId) {
    return res.status(400).json({ ok: false,
      error: 'The channel link does not look right. Enter a youtube.com/channel/UC… link or a channel ID starting with UC. (An @handle link does not give the ID.)' });
  }
  const exists = db.prepare('SELECT id FROM youtube_auto_channels WHERE channel_id=?').get(channelId);
  if (exists) return res.status(409).json({ ok: false, error: 'This channel is already in the auto list.' });
  const info = db.prepare(
    `INSERT INTO youtube_auto_channels (channel_id, name, handle, enabled, category, creator_size, created_at)
     VALUES (?, ?, ?, 1, ?, ?, ?)`
  ).run(channelId, String(body.name || '').trim().slice(0, 80),
    String(body.handle || '').trim().slice(0, 40),
    normalizeYtCategory(body.category), normalizeCreatorSize(body.creatorSize), now());
  auditAdmin(req, 'youtube_auto.channel_add', 'youtube_channel', Number(info.lastInsertRowid), channelId);
  const refresh = await refreshYouTubeAutoFeed(true).catch(() => null);
  res.status(201).json({ ok: true, ...youtubeAutoState(), channels: listYouTubeChannels(),
    shorts: listYouTubeShorts(), refresh,
    message: refresh && refresh.paused
      ? 'Channel added, but auto feed is paused — its videos will come when you resume.'
      : 'Channel added, its latest videos will come on their own.' });
});
app.patch('/api/admin/youtube-auto/channels/:id', requireAuth, requireAdmin, (req, res) => {
  ensureYouTubeColumns();
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM youtube_auto_channels WHERE id=?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Channel not found.' });
  const body = req.body || {};
  const category = body.category !== undefined
    ? normalizeYtCategory(body.category) : normalizeYtCategory(row.category);
  const creatorSize = body.creatorSize !== undefined
    ? normalizeCreatorSize(body.creatorSize) : normalizeCreatorSize(row.creator_size);
  db.prepare('UPDATE youtube_auto_channels SET category=?, creator_size=? WHERE id=?')
    .run(category, creatorSize, id);
  // Channel ka tag uski auto video par bhi lage, feed niyam turant badle.
  db.prepare("UPDATE youtube_shorts SET category=?, creator_size=? WHERE source='auto' AND channel_id=?")
    .run(category, creatorSize, row.channel_id);
  auditAdmin(req, 'youtube_auto.channel_edit', 'youtube_channel', id,
    `${row.channel_id} category=${category} size=${creatorSize}`);
  res.json({ ok: true, ...youtubeAutoState(), channels: listYouTubeChannels(), shorts: listYouTubeShorts(),
    message: 'Channel tag changed.' });
});
app.delete('/api/admin/youtube-auto/channels/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM youtube_auto_channels WHERE id=?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Channel not found.' });
  db.prepare("DELETE FROM youtube_shorts WHERE source='auto' AND channel_id=?").run(row.channel_id);
  db.prepare('DELETE FROM youtube_auto_channels WHERE id=?').run(id);
  auditAdmin(req, 'youtube_auto.channel_delete', 'youtube_channel', id, row.channel_id);
  res.json({ ok: true, ...youtubeAutoState(), channels: listYouTubeChannels(), shorts: listYouTubeShorts(),
    message: 'Channel and its auto videos removed.' });
});
app.post('/api/admin/youtube-shorts', requireAuth, requireAdmin, (req, res) => {
  const body = req.body || {};
  const videoId = parseYouTubeVideoId(body.url || body.videoId);
  if (!videoId) {
    return res.status(400).json({ ok: false, error: 'The YouTube link does not look right. Enter a Shorts/watch link or an 11-character video ID.' });
  }
  const exists = db.prepare('SELECT id FROM youtube_shorts WHERE video_id = ?').get(videoId);
  if (exists) return res.status(409).json({ ok: false, error: 'This Short is already in the list.' });
  const title = String(body.title || '').trim().slice(0, 160);
  const channelName = String(body.channelName || '').trim().slice(0, 80);
  const channelHandle = String(body.channelHandle || '').trim().slice(0, 40);
  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM youtube_shorts').get();
  const videoKind = body.videoKind !== undefined
    ? normalizeVideoKind(body.videoKind)
    : detectVideoKind({ url: body.url || '', title });
  const publishedAt = Number.isFinite(Number(body.publishedAt)) && Number(body.publishedAt) > 0
    ? Math.floor(Number(body.publishedAt))
    : (Date.parse(body.publishedAt || '') || 0);
  const info = db.prepare(
    `INSERT INTO youtube_shorts (video_id, title, channel_name, channel_handle, sort_order, category, creator_size, video_kind, published_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(videoId, title, channelName, channelHandle, maxRow.m + 1,
    normalizeYtCategory(body.category), normalizeCreatorSize(body.creatorSize),
    videoKind, publishedAt, now());
  auditAdmin(req, 'youtube_shorts.add', 'youtube_short', Number(info.lastInsertRowid), videoId);
  const row = db.prepare('SELECT * FROM youtube_shorts WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ ok: true, short: youtubeShortView(row), shorts: listYouTubeShorts(), message: 'Short added to the list.' });
});
app.patch('/api/admin/youtube-shorts/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM youtube_shorts WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Short not found.' });
  const body = req.body || {};
  if (body.direction === 'up' || body.direction === 'down') {
    const other = body.direction === 'up'
      ? db.prepare('SELECT * FROM youtube_shorts WHERE sort_order < ? OR (sort_order = ? AND id < ?) ORDER BY sort_order DESC, id DESC LIMIT 1').get(row.sort_order, row.sort_order, row.id)
      : db.prepare('SELECT * FROM youtube_shorts WHERE sort_order > ? OR (sort_order = ? AND id > ?) ORDER BY sort_order ASC, id ASC LIMIT 1').get(row.sort_order, row.sort_order, row.id);
    if (other) {
      db.prepare('UPDATE youtube_shorts SET sort_order = ? WHERE id = ?').run(other.sort_order, row.id);
      db.prepare('UPDATE youtube_shorts SET sort_order = ? WHERE id = ?').run(row.sort_order, other.id);
      if (other.sort_order === row.sort_order) {
        // Barabar order par id se badlaav pakka karo
        db.prepare('UPDATE youtube_shorts SET sort_order = sort_order + ? WHERE id = ?')
          .run(body.direction === 'up' ? -1 : 1, row.id);
      }
    }
    auditAdmin(req, 'youtube_shorts.reorder', 'youtube_short', id, body.direction);
    return res.json({ ok: true, shorts: listYouTubeShorts(), message: 'Order changed.' });
  }
  const title = body.title !== undefined ? String(body.title).trim().slice(0, 160) : row.title;
  const channelName = body.channelName !== undefined ? String(body.channelName).trim().slice(0, 80) : row.channel_name;
  const channelHandle = body.channelHandle !== undefined ? String(body.channelHandle).trim().slice(0, 40) : row.channel_handle;
  const sortOrder = Number.isFinite(Number(body.sortOrder)) && body.sortOrder !== undefined
    ? Math.max(0, Math.floor(Number(body.sortOrder))) : row.sort_order;
  const category = body.category !== undefined
    ? normalizeYtCategory(body.category) : normalizeYtCategory(row.category);
  const creatorSize = body.creatorSize !== undefined
    ? normalizeCreatorSize(body.creatorSize) : normalizeCreatorSize(row.creator_size);
  const videoKind = body.videoKind !== undefined
    ? normalizeVideoKind(body.videoKind) : normalizeVideoKind(row.video_kind);
  const publishedAt = body.publishedAt !== undefined
    ? (Number.isFinite(Number(body.publishedAt)) && Number(body.publishedAt) > 0
      ? Math.floor(Number(body.publishedAt)) : (Date.parse(body.publishedAt || '') || 0))
    : (row.published_at || 0);
  db.prepare(
    'UPDATE youtube_shorts SET title = ?, channel_name = ?, channel_handle = ?, sort_order = ?, category = ?, creator_size = ?, video_kind = ?, published_at = ? WHERE id = ?'
  ).run(title, channelName, channelHandle, sortOrder, category, creatorSize, videoKind, publishedAt, id);
  auditAdmin(req, 'youtube_shorts.edit', 'youtube_short', id, row.video_id);
  const updated = db.prepare('SELECT * FROM youtube_shorts WHERE id = ?').get(id);
  res.json({ ok: true, short: youtubeShortView(updated), shorts: listYouTubeShorts(), message: 'Short updated.' });
});
app.delete('/api/admin/youtube-shorts/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM youtube_shorts WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Short not found.' });
  db.prepare('DELETE FROM youtube_shorts WHERE id = ?').run(id);
  auditAdmin(req, 'youtube_shorts.delete', 'youtube_short', id, row.video_id);
  res.json({ ok: true, shorts: listYouTubeShorts(), message: 'Short removed from the list.' });
});


// ---------------------------------------------------------------- Instagram embeds (official)
// Reel/post download/copy kabhi nahi — Instagram ka official embed hi
// dikhta hai, view asal account ko jata hai. List owner admin se sambhalta hai.
function parseInstagramLink(input) {
  const raw = String(input || '').trim();
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  if (host !== 'instagram.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  // /reel/<code>/, /reels/<code>/, /p/<code>/, /tv/<code>/ aur
  // /<username>/reel/<code>/ wale link bhi chalte hain.
  let kind = null;
  let code = null;
  let handleFromUrl = '';
  const kinds = { reel: 'reel', reels: 'reel', p: 'post', tv: 'video' };
  if (kinds[parts[0]] && parts[1]) {
    kind = kinds[parts[0]];
    code = parts[1];
  } else if (parts[0] && kinds[parts[1]] && parts[2]) {
    handleFromUrl = parts[0];
    kind = kinds[parts[1]];
    code = parts[2];
  }
  if (!code || !/^[A-Za-z0-9_-]{5,30}$/.test(code)) return null;
  const pathKind = kind === 'post' ? 'p' : kind === 'video' ? 'tv' : 'reel';
  return {
    shortcode: code,
    kind,
    handleFromUrl,
    permalink: `https://www.instagram.com/${pathKind}/${code}/`,
  };
}
function instagramEmbedView(row) {
  return {
    id: row.id,
    shortcode: row.shortcode,
    permalink: row.permalink,
    kind: row.kind,
    title: row.title || '',
    accountName: row.account_name || '',
    accountHandle: row.account_handle || '',
    profileUrl: row.account_handle
      ? `https://www.instagram.com/${String(row.account_handle).replace(/^@/, '')}/` : '',
    sortOrder: row.sort_order,
    addedBy: row.added_by || 'admin',
    botLabel: row.added_by === 'bot' ? '🤖 Instagram Link Bot' : '',
    source: row.source || 'admin',
    category: row.category || 'mix',
    botId: row.bot_id || 0,
    createdAt: row.created_at || 0,
    popularity: row.popularity || 1,
  };
}

// ---- Instagram Link Bot ----
// Bot Instagram me login/scrape NAHI karta. Wo sirf:
// 1. Public web search ke khule result page se instagram.com/reel link
//    dhundhta hai (halki frequency, source block kare to ruk jata hai),
// 2. Dhundhe link admin ki manzoori ke liye rakhta hai (default),
// 3. Approve hue / admin ke diye link queue se roz ki tay sankhya me
//    official embed ke roop me feed me lagata hai.
// Fake like/comment/view kabhi nahi; reel official embed se hi chalti hai.
function ensureInstagramBotTables() {
  db.exec(`CREATE TABLE IF NOT EXISTS instagram_link_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shortcode TEXT NOT NULL UNIQUE,
    permalink TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'reel',
    title TEXT NOT NULL DEFAULT '',
    account_name TEXT NOT NULL DEFAULT '',
    account_handle TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'mix',
    source TEXT NOT NULL DEFAULT 'admin',
    status TEXT NOT NULL DEFAULT 'queued',
    created_at INTEGER NOT NULL,
    activated_at INTEGER NOT NULL DEFAULT 0
  )`);
  const cols = db.prepare('PRAGMA table_info(instagram_embeds)').all().map((c) => c.name);
  if (cols.length && !cols.includes('added_by')) {
    db.exec("ALTER TABLE instagram_embeds ADD COLUMN added_by TEXT NOT NULL DEFAULT 'admin'");
  }
  if (cols.length && !cols.includes('source')) {
    db.exec("ALTER TABLE instagram_embeds ADD COLUMN source TEXT NOT NULL DEFAULT 'admin'");
  }
  if (cols.length && !cols.includes('category')) {
    db.exec("ALTER TABLE instagram_embeds ADD COLUMN category TEXT NOT NULL DEFAULT 'mix'");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS instagram_link_bots (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'comedy',
    query TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  )`);
  if (cols.length && !cols.includes('bot_id')) {
    db.exec("ALTER TABLE instagram_embeds ADD COLUMN bot_id INTEGER NOT NULL DEFAULT 0");
  }
  if (cols.length && !cols.includes('popularity')) {
    db.exec("ALTER TABLE instagram_embeds ADD COLUMN popularity INTEGER NOT NULL DEFAULT 1");
  }
  const qCols = db.prepare('PRAGMA table_info(instagram_link_queue)').all().map((c) => c.name);
  if (qCols.length && !qCols.includes('bot_id')) {
    db.exec("ALTER TABLE instagram_link_queue ADD COLUMN bot_id INTEGER NOT NULL DEFAULT 0");
  }
  if (qCols.length && !qCols.includes('seen_count')) {
    db.exec("ALTER TABLE instagram_link_queue ADD COLUMN seen_count INTEGER NOT NULL DEFAULT 1");
  }
  // Link Bot delete ho gaye hain — seed kabhi nahi chalega.
  if (qCols.length && !qCols.includes('category')) {
    db.exec("ALTER TABLE instagram_link_queue ADD COLUMN category TEXT NOT NULL DEFAULT 'mix'");
  }
  if (qCols.length && !qCols.includes('source')) {
    db.exec("ALTER TABLE instagram_link_queue ADD COLUMN source TEXT NOT NULL DEFAULT 'admin'");
  }
}
// 100 Instagram Link Bot: alag-alag category/shabd par kaam karte hain,
// comedy sabse zyada. Ye bot user account NAHI hain — aam user ko kahin
// nahi dikhte, sirf admin panel me inka hisaab dikhta hai.
const IG_BOT_CATEGORY_PLAN = [
  ['comedy', 38], ['shayari', 10], ['motivation', 10], ['facts', 10],
  ['news', 8], ['cricket', 7], ['tech', 5], ['study', 4],
  ['khana', 3], ['desi', 2], ['bhakti', 2], ['love', 1],
];
const IG_BOT_QUERY_WORDS = {
  comedy: ['hindi comedy', 'desi comedy hindi', 'hindi funny', 'comedy india hindi'],
  shayari: ['hindi shayari', 'urdu shayari hindi', 'sad shayari hindi'],
  motivation: ['hindi motivation', 'motivational hindi india'],
  facts: ['hindi facts', 'facts india hindi', 'gyaan hindi'],
  news: ['hindi news india', 'samachar hindi india'],
  cricket: ['cricket india hindi', 'ipl hindi india'],
  tech: ['mobile tips hindi india', 'tech hindi india'],
  study: ['study hindi india', 'exam hindi india'],
  khana: ['khana recipe hindi india', 'desi khana hindi'],
  desi: ['gaon desi life hindi', 'desi life india hindi'],
  bhakti: ['bhakti hindi india', 'bhajan hindi'],
  love: ['love shayari hindi india'],
};
const IG_BOT_QUERY_SUFFIX = ['', 'india', 'viral', 'trending'];
function seedInstagramLinkBots() { return; // bot delete: kabhi seed nahi
  // eslint-disable-next-line no-unreachable
  const insert = db.prepare(
    'INSERT OR IGNORE INTO instagram_link_bots (id, name, category, query, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)'
  );
  const update = db.prepare(
    'UPDATE instagram_link_bots SET name=?, category=?, query=? WHERE id=?'
  );
  const planV2 = getSetting('ig_link_bots_plan_v3') === '1';
  let id = 0;
  for (const [category, total] of IG_BOT_CATEGORY_PLAN) {
    const words = IG_BOT_QUERY_WORDS[category];
    for (let i = 0; i < total; i++) {
      id += 1;
      const phrase = words[i % words.length];
      const suffix = IG_BOT_QUERY_SUFFIX[Math.floor(i / words.length) % IG_BOT_QUERY_SUFFIX.length];
      const query = `site:instagram.com/reel ${phrase}${suffix ? ` ${suffix}` : ''}`;
      insert.run(id, `Link Bot ${id}`, category, query, now());
      // Niche plan badle to purane bot ki category/query update ho,
      // admin ka chalu/band wala faisla waise hi rahe.
      if (!planV2) update.run(`Link Bot ${id}`, category, query, id);
    }
  }
  if (!planV2) setSetting('ig_link_bots_plan_v3', '1');
}
function igBotStats() {
  ensureInstagramBotTables();
  const bots = db.prepare('SELECT * FROM instagram_link_bots ORDER BY id ASC').all();
  return bots.map((bot) => {
    const done = db.prepare(
      'SELECT COUNT(*) AS c, COALESCE(MAX(created_at),0) AS last_at FROM instagram_embeds WHERE bot_id=?'
    ).get(bot.id);
    const queued = db.prepare(
      "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE bot_id=? AND status='queued'"
    ).get(bot.id).c;
    const pending = db.prepare(
      "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE bot_id=? AND status='pending'"
    ).get(bot.id).c;
    return {
      id: bot.id, name: bot.name, category: bot.category, query: bot.query,
      enabled: !!bot.enabled, reelsPosted: done.c, lastPostedAt: done.last_at,
      queuedCount: queued, pendingCount: pending,
    };
  });
}
function igLinkBotSettings() {
  const perDayRaw = Number(getSetting('ig_link_bot_per_day'));
  // Saare Link Bot delete ho gaye hain — enabled hamesha false.
  const enabled = false;
  return {
    enabled,
    paused: true,
    deleted: true,
    status: 'deleted',
    // Raftaar: 100 bot baari-baari, har lagbhag 15 minute me 1 reel
    // = din me lagbhag 96-100 (default).
    perDay: Number.isFinite(perDayRaw) && perDayRaw >= 1 && perDayRaw <= 500
      ? Math.floor(perDayRaw) : 96,
    // Rao ka order: manzoori bhi automatic — default ON. Admin chahe to
    // band karke har link pehle manzoori hisse me manga sakta hai.
    autoApprove: getSetting('ig_link_bot_auto_approve') !== '0',
    lastRunAt: Number(getSetting('ig_link_bot_last_run_at')) || 0,
    lastActivatedAt: Number(getSetting('ig_link_bot_last_activated_at')) || 0,
    lastDiscoveryAt: Number(getSetting('ig_link_bot_last_discovery_at')) || 0,
    lastMessage: getSetting('ig_link_bot_last_message') || '',
    lastError: getSetting('ig_link_bot_last_error') || '',
    discoverySource: 'Bing public search, then DuckDuckGo public search (if one is down, the other)',
    popularityNote: 'Popularity guess: a reel that shows up in many places and was added recently comes first/on top. There is no official way to count real Instagram views/likes, so we do not show fake numbers.',
  };
}
// Rao ka order (2026-12-22): Instagram Link Bot aur YouTube Shorts ka
// purana auto system (channel RSS se nayi video) dono PAUSE. Ye ek-baar
// ka migration hai: deploy par purani 'chalu' setting ke bawajood dono
// band ho jayenge, lekin flag lagne ke baad admin panel se resume karne
// par ye dobara band nahi karega. Feed/pool ka purana data waise hi
// dikhta rahega — kuch delete nahi hota.
function applyReelAutoPauseMigration() {
  const result = { instagramPaused: false, youtubePaused: false };
  if (getSetting('ig_link_bot_paused_by_rao_20261222') !== '1') {
    setSetting('ig_link_bot_enabled', '0');
    setSetting('ig_link_bot_paused_by_rao_20261222', '1');
    setSetting('ig_link_bot_last_message',
      '🗑️ All Instagram Link Bots have been deleted. Reels in the feed will stay visible; queued reels can be added by hand from the admin panel.');
    result.instagramPaused = true;
  }
  if (getSetting('youtube_auto_paused_by_rao_20261222') !== '1') {
    setSetting('youtube_auto_enabled', '0');
    setSetting('youtube_auto_paused_by_rao_20261222', '1');
    result.youtubePaused = true;
  }
  return result;
}
function igLinkBotState() {
  ensureInstagramBotTables();
  const counts = {};
  for (const row of db.prepare(
    'SELECT status, COUNT(*) AS c FROM instagram_link_queue GROUP BY status'
  ).all()) counts[row.status] = row.c;
  const pending = db.prepare(
    "SELECT * FROM instagram_link_queue WHERE status='pending' ORDER BY id ASC LIMIT 100"
  ).all().map(igQueueView);
  const queued = db.prepare(
    "SELECT * FROM instagram_link_queue WHERE status='queued' ORDER BY id ASC LIMIT 100"
  ).all().map(igQueueView);
  return {
    ...igLinkBotSettings(),
    label: 'Instagram reels (bots deleted)',
    pendingCount: counts.pending || 0,
    queuedCount: counts.queued || 0,
    doneCount: counts.done || 0,
    rejectedCount: counts.rejected || 0,
    activeCount: db.prepare('SELECT COUNT(*) AS c FROM instagram_embeds').get().c,
    pending, queued,
    bots: igBotStats(),
    totalBots: db.prepare('SELECT COUNT(*) AS c FROM instagram_link_bots').get().c,
    enabledBots: db.prepare('SELECT COUNT(*) AS c FROM instagram_link_bots WHERE enabled=1').get().c,
    postedToday: db.prepare(
      'SELECT COUNT(*) AS c FROM instagram_embeds WHERE bot_id>0 AND created_at>=?'
    ).get(now() - 24 * 60 * 60 * 1000).c,
    postedTotal: db.prepare(
      'SELECT COUNT(*) AS c FROM instagram_embeds WHERE bot_id>0'
    ).get().c,
  };
}
function igQueueView(row) {
  return {
    id: row.id, shortcode: row.shortcode, permalink: row.permalink,
    kind: row.kind, title: row.title || '', category: row.category || 'mix',
    source: row.source || 'admin', status: row.status,
    accountName: row.account_name || '', accountHandle: row.account_handle || '',
    createdAt: row.created_at, activatedAt: row.activated_at || 0, botId: row.bot_id || 0,
    seenCount: row.seen_count || 1,
  };
}
// Link queue/manzoori me dalo. Duplicate (feed, queue, manzoori ya reject
// hue) aur galat link pehle hi saaf ho jate hain.
function queueInstagramLinks(urls, { status = 'queued', source = 'admin', category = 'mix', title = '', accountName = '', accountHandle = '', botId = 0 } = {}) {
  ensureInstagramBotTables();
  let added = 0; let duplicates = 0; let invalid = 0;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO instagram_link_queue
       (shortcode, permalink, kind, title, account_name, account_handle, category, source, status, created_at, bot_id, seen_count)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const item of urls.slice(0, 200)) {
    const url = typeof item === 'string' ? item : item.url;
    const seenCount = typeof item === 'string' ? 1 : Math.max(1, item.seenCount || 1);
    const parsed = parseInstagramLink(url);
    if (!parsed) { invalid += 1; continue; }
    const inFeed = db.prepare('SELECT id FROM instagram_embeds WHERE shortcode=?').get(parsed.shortcode);
    if (inFeed) {
      // Pehle se lagi reel phir dikhi = popular nishan, feed me upar aayegi.
      // Dobara dalna kabhi nahi.
      db.prepare('UPDATE instagram_embeds SET popularity=popularity+? WHERE id=?')
        .run(seenCount, inFeed.id);
      duplicates += 1; continue;
    }
    const inQueue = db.prepare(
      "SELECT id, status FROM instagram_link_queue WHERE shortcode=?"
    ).get(parsed.shortcode);
    if (inQueue) {
      if (inQueue.status === 'queued' || inQueue.status === 'pending') {
        db.prepare('UPDATE instagram_link_queue SET seen_count=seen_count+? WHERE id=?')
          .run(seenCount, inQueue.id);
      }
      duplicates += 1; continue;
    }
    const handle = accountHandle || (parsed.handleFromUrl ? `@${parsed.handleFromUrl}` : '');
    const info = insert.run(parsed.shortcode, parsed.permalink, parsed.kind,
      String(title || '').slice(0, 160), String(accountName || '').slice(0, 80),
      String(handle || '').slice(0, 40), category, source, status, now(), botId || 0, seenCount);
    if (info.changes) added += 1; else duplicates += 1;
  }
  return { added, duplicates, invalid };
}
function activateQueuedInstagramLinks(count) {
  ensureInstagramBotTables();
  let activated = 0;
  const rows = db.prepare(
    `SELECT q.* FROM instagram_link_queue q
     LEFT JOIN instagram_link_bots b ON b.id = q.bot_id
     WHERE q.status='queued' AND (q.bot_id=0 OR b.enabled=1)
     ORDER BY q.seen_count DESC, q.id ASC LIMIT ?`
  ).all(Math.max(0, count));
  for (const row of rows) {
    const inFeed = db.prepare('SELECT id FROM instagram_embeds WHERE shortcode=?').get(row.shortcode);
    if (!inFeed) {
      const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order),0) AS m FROM instagram_embeds').get();
      db.prepare(
        `INSERT OR IGNORE INTO instagram_embeds
           (shortcode, permalink, kind, title, account_name, account_handle, sort_order, created_at, added_by, source, category, bot_id, popularity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(row.shortcode, row.permalink, row.kind, row.title, row.account_name,
        row.account_handle, maxRow.m + 1, now(),
        // Seed reel bot ke naam par nahi gini jayegi — imaandaar hisaab.
        String(row.source || '').startsWith('seed') ? 'seed' : 'bot',
        row.source || 'admin', row.category || 'mix',
        row.bot_id || 0, row.seen_count || 1);
      activated += 1;
    }
    db.prepare("UPDATE instagram_link_queue SET status='done', activated_at=? WHERE id=?")
      .run(now(), row.id);
  }
  if (activated) setSetting('ig_link_bot_last_activated_at', String(now()));
  return activated;
}

// ---- Seed reel: pehla batch pakka lage ----
// Discovery source (Bing/DuckDuckGo) Railway par band ho sakte hain, isliye
// khule public search se mile aur official oEmbed se public/embed-योग्य
// verify hue Hindi/Indian niche reel ke link yahan seed ke roop me hain
// (2026-12-22 ko ikatthe kiye; Instagram login/scrape bilkul nahi hua).
// Boot par ek hi baar: pehli ~10 turant feed me, baaki queue me bot ki
// raftaar se. Duplicate/rejected/hatayi hui reel wapas nahi aati, aur
// seed reel bot ki ginati me nahi judti (bot_id=0, source me 'seed').
const IG_SEED_REELS = [
  ["DgXiTkVibtV", "comedy", "@dr_gangadhar_s", "dr_gangadhar_s", "Share with your friends 😂 Hindi comedy, funny reels, desi comedy, relatable comedy, India"],
  ["DgOyH2TT0Fx", "comedy", "@__hum_2__", "__hum_2__", "😜 Funny reels, Comedy video, Desi comedy, Hindi comedy, Funny moments, Relatable comedy, "],
  ["Dg2791hS5sm", "shayari", "@doon_hindi_steno", "doon_hindi_steno", "hindi shayari, hindi poetry, hindi kavita, shayari on life, hindi poem, urdu shayari, deep"],
  ["DfM7RuKC0sG", "comedy", "@pokiebhaiyaji", "pokiebhaiyaji", "दो दोस्तों की मजेदार कॉमेडी 😂 | Desi Funny Video | Hindi Comedy Shorts 🤣 desi comedy, hi"],
  ["DgTsFvsTUQb", "motivation", "@deepak_fouji65", "deepak_fouji65", "अगर तू रोज़ थककर सोता है, तो ये तेरे लिए है... 💔 #hindimotivation #motivationalreels #lif"],
  ["DhITCZeIXca", "facts", "@nowayfacts_hindi", "nowayfacts_hindi", "Wait For End 👀🍿 😈 अगले 10 सेकंड में क्या मैं तुम्हें गलत जवाब देने पर मजबूर कर सकता हूँ"],
  ["DgEw0EZBnoO", "comedy", "@tannu_irl_", "tannu_irl_", "Smjhee?? Hindi comedy, funny reels, desi humour, boy filter comedy, POV comedy, relatable "],
  ["DQbr0ArDNiE", "cricket", "@icchindiofficial", "icchindiofficial", "आज लिचफील्ड के बल्ले ने क्रेज़ी शॉट्स से तहलका मचा दिया 🔥 📺 प्रसारण जानकारी: 🔗 in bio #"],
  ["DgZ_Ij4p22b", "comedy", "@pihumeena__11", "pihumeena__11", "Funny video 😂, Hindi comedy, funny reels, desi comedy, Indian comedy, relatable comedy, c"],
  ["Dgcp2qbzlae", "shayari", "@99.shayarii", "99.shayarii", "⚜️🔱💯99.shayari . Hindi shayari status, motivational video hindi, deep thoughts in hindi,"],
  ["DgmsThxPtiO", "news", "@indin_news", "indin_news", "डेढ़ साल का प्यार,वीडियो कॉल पर इंकार फिर मौत...गुलफ्शा को मिली \"मोहब्बत की सजा\""],
  ["DgOcXsfSFdh", "motivation", "@deepak_fouji65", "deepak_fouji65", "ग्राउंड जाने वाला ही ये सच जानता है... 🔥 #hindimotivation #motivationalreels #armylover #"],
  ["Dg6W6pztJud", "comedy", "@yng.neeraj_18", "yng.neeraj_18", "Ye thik nhi hai 😂🙈 - Hindi Comedy Video - Desi Comedy - Village Comedy - Indian Village "],
  ["Dg4J0JYRa2x", "comedy", "@rajeev.m.mehra", "rajeev.m.mehra", "Dunia Barbaad 😂😬 Hindi Comedy Reel, Funny Video, Desi Comedy, Indian Comedy, Comedy Skit"],
  ["DhKOPjugloG", "shayari", "@ruchi_lovesyou", "ruchi_lovesyou", "Umeed aur pyaar ! shayari, hindi shayari, urdu shayari, hindi poetry, urdu poetry, poetry "],
  ["DgHTyQapgnt", "comedy", "@pihumeena__11", "pihumeena__11", "funny videos, hindi comedy, desi comedy, funny reels, relatable comedy, comedy clips, Indi"],
  ["DgWqYb9hqal", "motivation", "@rashkiawaz", "rashkiawaz", "किसी को हराना ज़रूरी नहीं, कभी-कभी खुद को संभाल लेना ही सबसे बड़ा जवाब होता है। @rashkiawa"],
  ["Dgjrj--S1Ek", "facts", "@hindifact43", "hindifact43", "😱 Parle-G के पैकेट वाली बच्ची आखिर कौन है? 60 साल पुराना सच जानकर हैरान रह जाओगे! 🤯 Parl"],
  ["DgVNU5pCkxg", "comedy", "@dr_gangadhar_s", "dr_gangadhar_s", "It's not easy being Man 😭 Hindi comedy, funny reels, desi comedy, relatable comedy, India"],
  ["DfwWCkdFfCP", "cricket", "@starsportsindia", "starsportsindia", "\"Bharat ki aan hai, Bharat ki shaan hai, Indian cricket ka sammaan hai.\" 🗣️🇮🇳 Relive th"],
  ["Dgh82fWso06", "comedy", "@gajab_ke_lounde", "gajab_ke_lounde", "Hogi ki nhi 😅 Hindi Comedy, Funny Video, Desi Comedy, Viral Comedy, Trending Reels, Funny"],
  ["DhKEvz2MZtP", "shayari", "@prafullinked", "prafullinked", "Tune ashkon ka bhandaar diya, maine yaad mein teri baha diya. Tune chand dino ka pyaar diy"],
  ["DhAe9TlByO9", "news", "@reportbharat", "reportbharat", "रोबोटिक्स में भारत ने रचा इतिहास, दुनिया की 482 टीमों को पीछे छोड़ बना नंबर-1 सोचिए, दुनिय"],
  ["DhDTaDsyU9U", "motivation", "@swatii.writes", "swatii.writes", "Mujhe pata hai din mushkil hai.. par yakeen maano tum ye din kaat lo ge 🥹❤️ [[HINDI MOTIV"],
  ["DghEK33BZRi", "comedy", "@ctrl_alt_delulu00", "ctrl_alt_delulu00", "Hum pagal 🥴 [Hindi funny video, Indian comedy, desi humour, relatable Indian memes, funny"],
  ["DeolwF9tquy", "comedy", "@hasihihasiofficial", "hasihihasiofficial", "नवरात्रि में देसी अलार्म 😂🥁 . . . [ Hindi Comedy, Hindi Funny Video, Funny Reels, Hindi "],
  ["DfL5iGzBDOi", "shayari", "@bunty_kothari17", "bunty_kothari17", "Hindi shayari status, motivational video hindi, deep thoughts in hindi, trending shayari r"],
  ["DgKfqQPJTUO", "comedy", "@aniket__tak", "aniket__tak", "₹20 ke liye itna bada risk? 😂💀 ​hindi comedy shorts, funny video, fake blind man prank, "],
  ["DgPuoqVNDaR", "motivation", "@ak__techwala", "ak__techwala", "पढ़कर मन शांत हो गया .? . . . #Zindagi #Naseeb #Motivation #LifeQuotes #HindiShayari"],
  ["Df3njaWBeSx", "facts", "@socho.toh.jano", "socho.toh.jano", "भारत में सैकड़ों भाषाएँ हैं, फिर भी तीन देश के पास इससे ज़्यादा हैं। 🤯 सबसे ज़्यादा भाषाए"],
  ["DgXU-yZNvX_", "comedy", "@shamm.oncamm", "shamm.oncamm", "Fr 🤪 . . . (comedy, funny videos, relatable comedy, desi humour, Indian comedy, funny mom"],
  ["DhNSBQSRWbd", "cricket", "@cricketfiless", "cricketfiless", "350 runs ka thrill tabhi hai, jab 150 bhi mushkil lage. 🎯 Shoaib Akhtar, Virat Kohli, Har"],
  ["DgVK7-oPwJs", "comedy", "@aniroudhbharrdwaj", "aniroudhbharrdwaj", "Dost ki aakhri ichha 🤡 . . . Tirvi comedy, funny tirvi video, last wish comedy, dost ki a"],
  ["DhNiQccBwJL", "shayari", "@poetinsightry", "poetinsightry", "माफ़ करना नहीं ला सका चाँद तारे तुम्हारे लिए ।...... . . Poetry Credits/काव्य श्रेय : To Wh"],
  ["DftwogRTnW-", "news", "@cwnnewsindia", "cwnnewsindia", "बिग बॉस contestant लव गिल और कॉमेडियन गुरप्रीत घुग्गी 5 करोड़ और अबॉर्शन ? https://youtube"],
  ["DMpwISLT2aF", "motivation", "@motivational_nd", "motivational_nd", "Reel पसंद आए तो Ek Like और Follow करे। . . . Best Motivational Quotes In Hindi Motivation "],
  ["Dg5DVD8yINo", "comedy", "@rekhagupta1987", "rekhagupta1987", "Saas bahu ka pyar 🥰🫶 . . ( Indian Mom Comedy, Gen Z Humour, Desi Humour, Relatable India"],
  ["DgiCtzkyNXT", "comedy", "@lavish_jaat_8", "lavish_jaat_8", "Activa vs R1 five 🤣 wait for end Hindi Comedy Desi Comedy Indian Comedy, Comedy Videos Fu"],
  ["DfeVdZeN7za", "shayari", "@writtebyhr", "writtebyhr", "Hindi shayari status, motivational video hindi, deep thoughts in hindi, trending shayari r"],
  ["DfMv_gKvrXU", "comedy", "@indiancomedy_01", "indiancomedy_01", "🌚😂😂 . . Viral, funny, trending, comedy . #viral #funny #trending #comedy #fyp"],
  ["DekJ7HkSuts", "motivation", "@thetalesof_taraa", "thetalesof_taraa", "वक़्त बदलेगा🔥🧿 . motivational reel, Hindi motivation, self growth, never give up, succes"],
  ["DhEw1IVvEqc", "facts", "@3d.gyani", "3d.gyani", "भारतीय ट्रेन के कोच #facts #railway #facts"],
  ["Df7GA_EPQMO", "comedy", "@comedian_shubhu", "comedian_shubhu", "India 🇮🇳🆚 china 🇨🇳 😂😎 . . . . #india #trending #trendingreels #comedy #funny [comed"],
  ["Dg5EGFGTv28", "cricket", "@thatcricketmuse", "thatcricketmuse", "Absolute cinema it would be! . . . . . . . . . . #cricket #indiancricket #viratkohli #gaut"],
  ["DgfOPC_SRwl", "comedy", "@i.aashiv", "i.aashiv", "Yha too kuch ulta he hoogya😂😂 @shallu_dhankhar Indian funny video,trending indian rapido"],
  ["DgaDL5VAtaj", "shayari", "@melancholy___verses", "melancholy___verses", "Kya hun mein tumhare lie ? #explore #fyp #kavita #hindishayari #poem [hindi poetry, shayar"],
  ["DfeV0_jvWoh", "motivation", "@divinevibesonly1", "divinevibesonly1", "#Universepart196"],
  ["DhHX7lkBN2w", "facts", "@nowayfacts_hindi", "nowayfacts_hindi", "Wait For End 👀💎 😳 सोचो अगर तुम गलती से Neptune पर गिर जाओ तो क्या होगा? यहां कोई ठोस जम"],
  ["DgAGQqpSzxI", "facts", "@desiwowtheory", "desiwowtheory", "Aloo Hindustani nahi hai. Kareeb 400 saal pehle tak hamari thaali mein tha hi nahi. 🥔 Sou"],
  ["DgE7qU2Bwnd", "facts", "@desiwowtheory", "desiwowtheory", "Angrez yahan se sirf Kohinoor nahi le gaye. Yeh saat shabd bhi le gaye. 📖 Jungle, bungalo"],
  ["DhKh0JRzyxj", "cricket", "@indiancricketteam", "indiancricketteam", "Runs, consistency and energy that made a difference! 💪🔥 And the Impact Player of the ODI"],
  ["DgIQ0UvPQpO", "cricket", "@caughtintheapex", "caughtintheapex", "what a record breaker 😳😳 . . . . . . [india, cricket, indian A team, UAE, rising star as"],
];
function seedInstagramReels() {
  ensureInstagramBotTables();
  if (getSetting('ig_seed_reels_v1') === '1') return { seeded: 0, activated: 0, skipped: 'done' };
  let seeded = 0;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO instagram_link_queue
       (shortcode, permalink, kind, title, account_name, account_handle, category, source, status, created_at, bot_id, seen_count)
     VALUES (?, ?, 'reel', ?, ?, ?, ?, 'seed (verified from public search)', 'queued', ?, 0, 1)`
  );
  for (const [code, category, handle, author, title] of IG_SEED_REELS) {
    const inFeed = db.prepare('SELECT id FROM instagram_embeds WHERE shortcode=?').get(code);
    const inQueue = db.prepare('SELECT id FROM instagram_link_queue WHERE shortcode=?').get(code);
    if (inFeed || inQueue) continue; // duplicate/rejected/hatayi — wapas kabhi nahi
    const info = insert.run(code, `https://www.instagram.com/reel/${code}/`,
      String(title || '').slice(0, 160), String(author || '').slice(0, 80),
      String(handle || '').slice(0, 40), category, now());
    if (info.changes) seeded += 1;
  }
  setSetting('ig_seed_reels_v1', '1');
  let activated = 0;
  const activeCount = db.prepare('SELECT COUNT(*) AS c FROM instagram_embeds').get().c;
  // Seed admin ka hai, bot ka nahi: pehla batch feed me lagega, baaki
  // queue admin panel se haath se lagayi jayegi.
  if (activeCount < 10) {
    activated = activateQueuedInstagramLinks(10 - activeCount);
    if (activated) {
      setSetting('ig_link_bot_first_batch_done', '1');
      setSetting('ig_link_bot_last_message',
        `First batch added from seed: ${activated} reels. The rest are in the queue — they can be added by hand from the admin panel (bots have been deleted).`);
    }
  }
  return { seeded, activated };
}
// Samay par chalne wala kaam: roz ki tay sankhya ke hisab se antar rakh
// kar queue se link feed me lagao. Bot band ho to kuch nahi hota.
function runInstagramLinkBot({ force = false } = {}) {
  ensureInstagramBotTables();
  const cfg = igLinkBotSettings();
  setSetting('ig_link_bot_last_run_at', String(now()));
  if (!force) {
    // Bot delete ho gaye hain: apne aap kuch nahi lagega. Sirf admin
    // panel se haath se (force) queue ki reel lag sakti hai.
    return { activated: 0, skipped: 'bots-deleted', paused: true, deleted: true };
  }
  let count = 0;
  // Pehli baar chalte hi pehla batch (lagbhag 10 reel) turant lage, taaki
  // Instagram hissa khaali na dikhe. Uske baad tay antar (default har
  // ghante 1) se nayi reel aati rahegi.
  if (!force && getSetting('ig_link_bot_first_batch_done') !== '1') {
    const queuedCount = db.prepare(
      "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE status='queued'"
    ).get().c;
    if (queuedCount > 0) {
      const activated = activateQueuedInstagramLinks(Math.min(10, queuedCount));
      setSetting('ig_link_bot_first_batch_done', '1');
      setSetting('ig_link_bot_last_message',
        `The bot added the first batch: ${activated} reels. Now 1 new reel will come about every ${Math.round(1440 / cfg.perDay)} minutes (about ${cfg.perDay} a day).`);
      return { activated, firstBatch: true };
    }
    return { activated: 0, skipped: 'queue-empty' };
  }
  if (force) {
    count = 1;
  } else {
    const intervalMs = (24 * 60 * 60 * 1000) / cfg.perDay;
    const elapsed = now() - cfg.lastActivatedAt;
    if (cfg.lastActivatedAt && elapsed < intervalMs) {
      return { activated: 0, skipped: 'wait' };
    }
    count = cfg.lastActivatedAt
      ? Math.min(cfg.perDay, Math.max(1, Math.floor(elapsed / intervalMs)))
      : 1;
  }
  const activated = activateQueuedInstagramLinks(count);
  setSetting('ig_link_bot_last_message', activated
    ? `The admin added ${activated} links from the queue to the feed.`
    : 'The queue is empty — no link to add.');
  return { activated };
}
// Public search result page se reel link nikaalo (Instagram ki site ko
// haath nahi lagta). Page me link seedha ya URL-encoded dono roop me
// aa sakte hain.
const IG_UNSAFE_WORDS = [
  'sex', 'porn', 'xxx', 'nude', 'naked', 'adult', 'erotic', 'onlyfans',
  'casino', 'betting', 'satta', 'gambling', 'free followers',
  'crypto giveaway', 'earn money fast', 'hot girl', 'sexy',
];
function extractInstagramLinksFromPublicPage(text) {
  let decoded = String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/\\\//g, '/');
  // Search result ke asal link aksar redirect ke andar chhupe hote hain:
  // Bing ke ck/a link me u=a1<base64 asal URL>, DuckDuckGo me
  // uddg=<URL-encoded asal URL>. Dono khol kar wahi jagah asal link
  // rakh do, taaki aas-paas ka text (suraksha jaanch) bhi salamat rahe.
  decoded = decoded.replace(/[?&]u=a1([A-Za-z0-9_-]{8,})/g, (whole, b64) => {
    try {
      const target = Buffer.from(b64, 'base64').toString('utf8');
      return /^https?:\/\//.test(target) ? ` ${target} ` : whole;
    } catch { return whole; }
  });
  decoded = decoded.replace(/[?&]uddg=([^&"'\s]+)/g, (whole, enc) => {
    try { return ` ${decodeURIComponent(enc)} `; } catch { return whole; }
  });
  decoded = decoded.replace(/%2F/gi, '/').replace(/%3A/gi, ':');
  const found = new Map();
  const re = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]{5,30})/g;
  let m;
  while ((m = re.exec(decoded)) !== null && found.size < 30) {
    const parsed = parseInstagramLink(`https://www.instagram.com/${m[1]}/${m[2]}/`);
    if (!parsed) continue;
    if (found.has(parsed.shortcode)) {
      // Ek hi reel kai jagah dikhe to popular ka nishan — pehle lagegi,
      // lekin lagegi ek hi baar.
      found.get(parsed.shortcode).seenCount += 1;
      continue;
    }
    // Link ke aas-paas ka text suraksha jaanch ke liye
    const context = decoded.slice(Math.max(0, m.index - 300), m.index + 300)
      .replace(/<[^>]*>/g, ' ').toLowerCase();
    const unsafe = IG_UNSAFE_WORDS.some((w) => context.includes(w));
    found.set(parsed.shortcode, { ...parsed, unsafe, seenCount: 1 });
  }
  return [...found.values()];
}
const IG_DISCOVERY_ROTATION = [
  ['comedy', 'site:instagram.com/reel hindi comedy funny'],
  ['comedy', 'site:instagram.com/reel comedy viral india'],
  ['facts', 'site:instagram.com/reel hindi facts interesting'],
  ['comedy', 'site:instagram.com/reel funny hindi reel'],
  ['motivation', 'site:instagram.com/reel hindi motivation'],
  ['news', 'site:instagram.com/reel hindi news viral'],
  ['tech', 'site:instagram.com/reel tech hindi tips'],
  ['comedy', 'site:instagram.com/reel desi comedy'],
];
let igDiscoveryRunning = null;
async function discoverInstagramLinks({ force = false } = {}) {
  ensureInstagramBotTables();
  const cfg = igLinkBotSettings();
  // Link Bot delete ho gaye hain — discovery kabhi nahi chalegi.
  return { found: 0, skipped: 'bots-deleted', paused: true, deleted: true };
  // Halki frequency: ghante me ek khoj, ek hi query, baari-baari bot.
  // Source par bojh nahi; queue peeche bharti rehti hai. Galti par
  // backoff sirf 30 minute (pehle 6 ghante tha — bot din bhar soya
  // rehta tha aur pehla batch kabhi lagta hi nahi tha). Pehla batch
  // baaki ho to har 10 minute me phir koshish, taaki reel jald lage.
  const firstBatchPending = getSetting('ig_link_bot_first_batch_done') !== '1';
  // 9 minute rakha hai taaki 10-minute wala scheduler chakkar kuch second
  // pehle aa jaye to koshish agle chakkar (20 minute) tak na tal jaye.
  const discoveryGap = firstBatchPending
    ? 9 * 60 * 1000
    : (cfg.lastError ? 29 * 60 * 1000 : 59 * 60 * 1000);
  if (!force && cfg.lastDiscoveryAt && now() - cfg.lastDiscoveryAt < discoveryGap) {
    return { found: 0, skipped: cfg.lastError ? 'backoff' : 'wait' };
  }
  if (igDiscoveryRunning) return igDiscoveryRunning;
  igDiscoveryRunning = (async () => {
    const idx = Number(getSetting('ig_link_bot_discovery_idx')) || 0;
    // Baari-baari agla chalu bot; band bot chhod do.
    let bot = null;
    for (let step = 0; step < 100; step++) {
      const candidate = db.prepare('SELECT * FROM instagram_link_bots WHERE id=?')
        .get(((idx + step) % 100) + 1);
      if (candidate && candidate.enabled) {
        bot = candidate;
        setSetting('ig_link_bot_discovery_idx', String(idx + step + 1));
        break;
      }
    }
    if (!bot) {
      setSetting('ig_link_bot_last_error', 'All 100 bots are off — search is stopped.');
      return { found: 0, skipped: 'all-bots-off' };
    }
    const category = bot.category;
    const query = bot.query;
    setSetting('ig_link_bot_last_discovery_at', String(now()));
    try {
      // Ek se zyada public source, ek ke baad ek: pehla band/khaali ho
      // to dusra try ho. Instagram ki site ko haath nahi lagta, login
      // bilkul nahi. Bing ke result me asal link ck/a redirect ke andar
      // base64 me hota hai, DuckDuckGo me uddg= ke andar — dono
      // extractInstagramLinksFromPublicPage khol deta hai.
      const sources = [
        { name: 'Bing public search',
          url: `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=20` },
        { name: 'DuckDuckGo public search',
          url: `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}` },
        { name: 'DuckDuckGo public search (html)',
          url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}` },
      ];
      let links = [];
      let usedSource = '';
      const sourceErrors = [];
      for (const source of sources) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const resp = await trendFetch(source.url,
            { signal: controller.signal, headers: {
              'User-Agent': 'OpenTalkBot/1.0 (+https://opentalk-production.up.railway.app)',
              Accept: 'text/html',
              'Accept-Language': 'hi-IN,hi;q=0.9,en;q=0.8',
            } });
          if (!resp || !resp.ok) {
            sourceErrors.push(`${source.name}: no response (${resp ? resp.status : 'network'})`);
            continue;
          }
          const text = await resp.text();
          if (text.length > 2 * 1024 * 1024) {
            sourceErrors.push(`${source.name}: response too big`);
            continue;
          }
          const found = extractInstagramLinksFromPublicPage(text).slice(0, 10);
          if (!found.length) {
            sourceErrors.push(`${source.name}: no reel link found this time`);
            continue;
          }
          links = found;
          usedSource = source.name;
          break;
        } catch (e) {
          sourceErrors.push(`${source.name}: ${String(e.message || e).slice(0, 80)}`);
        } finally { clearTimeout(timer); }
      }
      if (!links.length) {
        throw new Error(`All public sources are off/empty (${sourceErrors.join('; ')}) — the bot will try again in a little while, you can add a link by hand.`);
      }
      // Auto-approve (default ON) sirf surakshit reel/post link ke liye:
      // gande/adult/spam shabd wala ya tv link manzoori hisse me jayega,
      // khud feed me nahi lagega.
      const safe = links.filter((l) => !l.unsafe && (l.kind === 'reel' || l.kind === 'post'));
      const held = links.filter((l) => l.unsafe || !(l.kind === 'reel' || l.kind === 'post'));
      const queuedResult = cfg.autoApprove
        ? queueInstagramLinks(safe.map((l) => ({ url: l.permalink, seenCount: l.seenCount })),
            { status: 'queued', source: usedSource, category, botId: bot.id })
        : { added: 0, duplicates: 0, invalid: 0 };
      const pendingLinks = cfg.autoApprove ? held : links;
      const pendingResult = queueInstagramLinks(pendingLinks.map((l) => ({ url: l.permalink, seenCount: l.seenCount })),
        { status: 'pending', source: usedSource, category, botId: bot.id });
      const result = {
        added: queuedResult.added + pendingResult.added,
        duplicates: queuedResult.duplicates + pendingResult.duplicates,
      };
      setSetting('ig_link_bot_last_error', '');
      setSetting('ig_link_bot_last_message',
        `The bot found ${result.added} new ${category} links from ${usedSource} (${queuedResult.added} in the auto-approve queue, ${pendingResult.added} waiting for approval), ${result.duplicates} duplicates skipped.`);
      return { found: result.added, botId: bot.id, botName: bot.name, autoApproved: queuedResult.added,
        pending: pendingResult.added, duplicates: result.duplicates, category,
        source: usedSource,
        status: cfg.autoApprove ? 'queued' : 'pending' };
    } catch (e) {
      // Imaandari se haalat dikhao, jhootha automatic mat dikhao.
      setSetting('ig_link_bot_last_error', String(e.message || e).slice(0, 300));
      return { found: 0, error: String(e.message || e) };
    }
  })();
  try { return await igDiscoveryRunning; } finally { igDiscoveryRunning = null; }
}
function listInstagramEmbeds(adminView = false) {
  ensureInstagramBotTables();
  let rows = db.prepare(
    'SELECT * FROM instagram_embeds ORDER BY sort_order ASC, id ASC LIMIT 200'
  ).all();
  if (!adminView && rows.length > 1) {
    // Har baar random kram; haal me lagi nayi aur popular (kai jagah
    // dikhi) reel ko zyada chance, purani dheere-dheere peeche.
    // Asal Instagram view/like ginne ka official rasta nahi hai, isliye
    // popular ka andaza sirf inhi nishanon se hai.
    const at = now();
    rows = rows.slice().map((row) => {
      const ageDays = Math.max(0, (at - (row.created_at || at)) / 86400000);
      const weight = 1 + Math.min(5, (row.popularity || 1) - 1)
        + 3 / (1 + ageDays);
      return { row, key: Math.pow(Math.random(), 1 / weight) };
    }).sort((a, b) => b.key - a.key).map((x) => x.row);
    const mixed = [];
    const rest = rows.slice();
    while (rest.length) {
      const prevCat = mixed.length ? (mixed[mixed.length - 1].category || 'mix') : null;
      let idx = rest.findIndex((r) => (r.category || 'mix') !== prevCat);
      if (idx < 0) idx = 0;
      mixed.push(rest.splice(idx, 1)[0]);
    }
    rows = mixed;
  }
  return rows.map((row) => {
    const view = instagramEmbedView(row);
    if (!adminView) {
      // Bot aam user ko bilkul nahi dikhte — sirf reel dikhti hai.
      delete view.addedBy; delete view.botLabel;
      delete view.source; delete view.botId; delete view.popularity;
    }
    return view;
  });
}
app.get('/api/instagram-embeds', guestFeedLimiter, (req, res) => {
  res.json({ ok: true, guest: !userFromRequest(req), embeds: listInstagramEmbeds() });
});
app.get('/api/admin/instagram-embeds', requireAuth, requireAdmin, (req, res) => {
  res.json({ ok: true, embeds: listInstagramEmbeds(true), bot: igLinkBotState() });
});
app.post('/api/admin/instagram-link-bot', requireAuth, requireAdmin, async (req, res) => {
  const body = req.body || {};
  if (body.enabled !== undefined) {
    // Bot delete ho gaye hain — resume ka koi rasta nahi.
    setSetting('ig_link_bot_enabled', '0');
    auditAdmin(req, 'instagram_link_bot.toggle', 'instagram_link_bot', 0, 'deleted');
  }
  if (body.perDay !== undefined) {
    const perDay = Math.floor(Number(body.perDay));
    if (!Number.isFinite(perDay) || perDay < 1 || perDay > 500) {
      return res.status(400).json({ ok: false, error: 'Keep daily links between 1 and 500.' });
    }
    setSetting('ig_link_bot_per_day', String(perDay));
    auditAdmin(req, 'instagram_link_bot.per_day', 'instagram_link_bot', 0, String(perDay));
  }
  if (body.autoApprove !== undefined) {
    setSetting('ig_link_bot_auto_approve', body.autoApprove ? '1' : '0');
    auditAdmin(req, 'instagram_link_bot.auto_approve', 'instagram_link_bot', 0, body.autoApprove ? 'on' : 'off');
  }
  if (body.allBotsEnabled !== undefined) {
    ensureInstagramBotTables();
    db.prepare('UPDATE instagram_link_bots SET enabled=?').run(body.allBotsEnabled ? 1 : 0);
    auditAdmin(req, 'instagram_link_bot.all_toggle', 'instagram_link_bot', 0,
      body.allBotsEnabled ? 'on' : 'off');
  }
  if (body.botId !== undefined && body.botEnabled !== undefined) {
    ensureInstagramBotTables();
    db.prepare('UPDATE instagram_link_bots SET enabled=? WHERE id=?')
      .run(body.botEnabled ? 1 : 0, Number(body.botId));
    auditAdmin(req, 'instagram_link_bot.bot_toggle', 'instagram_link_bot',
      Number(body.botId), body.botEnabled ? 'on' : 'off');
  }
  let discovery = null;
  if (body.discoverNow) {
    discovery = await discoverInstagramLinks({ force: true });
    auditAdmin(req, 'instagram_link_bot.discover', 'instagram_link_bot', 0, JSON.stringify(discovery));
  }
  // Manzoori: ek ya saare pending link approve/reject
  if (body.approveId || body.approveAll || body.rejectId || body.rejectAll) {
    ensureInstagramBotTables();
    if (body.approveAll) {
      db.prepare("UPDATE instagram_link_queue SET status='queued' WHERE status='pending'").run();
    } else if (body.approveId) {
      db.prepare("UPDATE instagram_link_queue SET status='queued' WHERE id=? AND status='pending'")
        .run(Number(body.approveId));
    }
    if (body.rejectAll) {
      db.prepare("UPDATE instagram_link_queue SET status='rejected' WHERE status='pending'").run();
    } else if (body.rejectId) {
      db.prepare("UPDATE instagram_link_queue SET status='rejected' WHERE id=? AND status='pending'")
        .run(Number(body.rejectId));
    }
    auditAdmin(req, 'instagram_link_bot.approval', 'instagram_link_bot', 0,
      JSON.stringify({ approveId: body.approveId || null, approveAll: !!body.approveAll,
        rejectId: body.rejectId || null, rejectAll: !!body.rejectAll }));
  }
  let run = null;
  if (body.postNow) {
    run = runInstagramLinkBot({ force: true });
    auditAdmin(req, 'instagram_link_bot.post_now', 'instagram_link_bot', 0, JSON.stringify(run));
  } else if (body.runNow) {
    run = runInstagramLinkBot();
    auditAdmin(req, 'instagram_link_bot.run_now', 'instagram_link_bot', 0, JSON.stringify(run));
  }
  const bot = igLinkBotState();
  let message = '🗑️ All Instagram Link Bots have been deleted. Reels in the feed will stay visible; queued reels can be added by hand from here.';
  if (discovery) {
    message = discovery.paused
      ? '🗑️ Bots have been deleted — discovery is off.'
      : discovery.error
      ? `The bot could not find a link: ${discovery.error}`
      : `The bot found ${discovery.found} new links (${discovery.category}).`;
  } else if (run) {
    message = run.deleted
      ? '🗑️ Bots have been deleted — nothing will be added on its own. Add queued reels by hand.'
      : run.activated ? `${run.activated} links from the queue were added to the feed.`
        : 'The queue is empty — add a link by hand.';
  }
  res.json({ ok: true, bot, embeds: listInstagramEmbeds(true), discovery, run, message });
});
app.get('/api/admin/instagram-link-bot/bots/:id', requireAuth, requireAdmin, (req, res) => {
  ensureInstagramBotTables();
  const bot = db.prepare('SELECT * FROM instagram_link_bots WHERE id=?')
    .get(Number(req.params.id));
  if (!bot) return res.status(404).json({ ok: false, error: 'Bot not found.' });
  const reels = db.prepare(
    'SELECT * FROM instagram_embeds WHERE bot_id=? ORDER BY id DESC LIMIT 100'
  ).all(bot.id).map((row) => instagramEmbedView(row));
  const queued = db.prepare(
    "SELECT * FROM instagram_link_queue WHERE bot_id=? AND status IN ('queued','pending') ORDER BY id ASC LIMIT 100"
  ).all(bot.id).map(igQueueView);
  res.json({ ok: true, bot: igBotStats().find((b) => b.id === bot.id), reels, queued });
});
app.post('/api/admin/instagram-embeds', requireAuth, requireAdmin, (req, res) => {
  const body = req.body || {};
  // Ek saath bahut saare link: seedha feed me nahi girenge, bot ki queue
  // me jayenge aur bot roz ki tay sankhya me lagata rahega.
  const bulkUrls = Array.isArray(body.urls)
    ? body.urls.map((u) => String(u || '').trim()).filter(Boolean)
    : String(body.url || '').split(/\s+/).map((u) => u.trim()).filter(Boolean);
  if (bulkUrls.length > 1) {
    const result = queueInstagramLinks(bulkUrls, { status: 'queued', source: 'admin' });
    auditAdmin(req, 'instagram_link_bot.queue_bulk', 'instagram_link_queue', 0, JSON.stringify(result));
    return res.status(201).json({
      ok: true, queued: result.added, duplicates: result.duplicates, invalid: result.invalid,
      embeds: listInstagramEmbeds(true), bot: igLinkBotState(),
      message: `${result.added} links went to the queue — they will be added to the feed by hand from the admin panel (bots have been deleted).${result.duplicates ? ` ${result.duplicates} duplicates skipped.` : ''}${result.invalid ? ` ${result.invalid} wrong links skipped.` : ''}`,
    });
  }
  const parsed = parseInstagramLink(body.url);
  if (!parsed) {
    return res.status(400).json({ ok: false, error: 'The Instagram link does not look right. Enter the full reel or post link, like https://www.instagram.com/reel/…' });
  }
  const exists = db.prepare('SELECT id FROM instagram_embeds WHERE shortcode = ?').get(parsed.shortcode);
  if (exists) return res.status(409).json({ ok: false, error: 'This Instagram reel/post is already in the list.' });
  const title = String(body.title || '').trim().slice(0, 160);
  const accountName = String(body.accountName || '').trim().slice(0, 80);
  let accountHandle = String(body.accountHandle || '').trim().slice(0, 40);
  if (!accountHandle && parsed.handleFromUrl) accountHandle = `@${parsed.handleFromUrl}`;
  const maxRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM instagram_embeds').get();
  const info = db.prepare(
    `INSERT INTO instagram_embeds
       (shortcode, permalink, kind, title, account_name, account_handle, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(parsed.shortcode, parsed.permalink, parsed.kind, title, accountName, accountHandle, maxRow.m + 1, now());
  auditAdmin(req, 'instagram_embeds.add', 'instagram_embed', Number(info.lastInsertRowid), parsed.shortcode);
  const row = db.prepare('SELECT * FROM instagram_embeds WHERE id = ?').get(Number(info.lastInsertRowid));
  res.status(201).json({ ok: true, embed: instagramEmbedView(row), embeds: listInstagramEmbeds(), message: 'Instagram reel/post added to the list.' });
});
app.patch('/api/admin/instagram-embeds/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM instagram_embeds WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Instagram item not found.' });
  const body = req.body || {};
  if (body.direction === 'up' || body.direction === 'down') {
    const other = body.direction === 'up'
      ? db.prepare('SELECT * FROM instagram_embeds WHERE sort_order < ? OR (sort_order = ? AND id < ?) ORDER BY sort_order DESC, id DESC LIMIT 1').get(row.sort_order, row.sort_order, row.id)
      : db.prepare('SELECT * FROM instagram_embeds WHERE sort_order > ? OR (sort_order = ? AND id > ?) ORDER BY sort_order ASC, id ASC LIMIT 1').get(row.sort_order, row.sort_order, row.id);
    if (other) {
      db.prepare('UPDATE instagram_embeds SET sort_order = ? WHERE id = ?').run(other.sort_order, row.id);
      db.prepare('UPDATE instagram_embeds SET sort_order = ? WHERE id = ?').run(row.sort_order, other.id);
      if (other.sort_order === row.sort_order) {
        db.prepare('UPDATE instagram_embeds SET sort_order = sort_order + ? WHERE id = ?')
          .run(body.direction === 'up' ? -1 : 1, row.id);
      }
    }
    auditAdmin(req, 'instagram_embeds.reorder', 'instagram_embed', id, body.direction);
    return res.json({ ok: true, embeds: listInstagramEmbeds(), message: 'Order changed.' });
  }
  const title = body.title !== undefined ? String(body.title).trim().slice(0, 160) : row.title;
  const accountName = body.accountName !== undefined ? String(body.accountName).trim().slice(0, 80) : row.account_name;
  const accountHandle = body.accountHandle !== undefined ? String(body.accountHandle).trim().slice(0, 40) : row.account_handle;
  db.prepare(
    'UPDATE instagram_embeds SET title = ?, account_name = ?, account_handle = ? WHERE id = ?'
  ).run(title, accountName, accountHandle, id);
  auditAdmin(req, 'instagram_embeds.edit', 'instagram_embed', id, row.shortcode);
  const updated = db.prepare('SELECT * FROM instagram_embeds WHERE id = ?').get(id);
  res.json({ ok: true, embed: instagramEmbedView(updated), embeds: listInstagramEmbeds(), message: 'Instagram item updated.' });
});
app.delete('/api/admin/instagram-embeds/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM instagram_embeds WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Instagram item not found.' });
  db.prepare('DELETE FROM instagram_embeds WHERE id = ?').run(id);
  auditAdmin(req, 'instagram_embeds.delete', 'instagram_embed', id, row.shortcode);
  res.json({ ok: true, embeds: listInstagramEmbeds(), message: 'Instagram item removed from the list.' });
});

app.get('/api/reels', requireAuth, requireProfile, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const rows = db.prepare(
    `${REEL_SELECT}
     WHERE ${REEL_VISIBLE_SQL}
     ORDER BY COALESCE(r.featured, 0) DESC,
       (r.user_id = ? OR r.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)) DESC,
       ((SELECT COUNT(*) FROM reel_likes l WHERE l.reel_id = r.id) * 2
         + (SELECT COUNT(*) FROM reel_comments c WHERE c.reel_id = r.id)) DESC,
       r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, limit, offset);
  res.json({
    ok: true,
    reels: rows.map((r) => reelView(r, req.user.id)),
    hasMore: rows.length === limit,
  });
});
app.get('/api/me/saved-reels', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `${REEL_SELECT} JOIN saved_reels sr ON sr.reel_id = r.id AND sr.user_id = ?
     WHERE ${REEL_VISIBLE_SQL}
     ORDER BY sr.created_at DESC LIMIT 100`
  ).all(req.user.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id);
  res.json({ ok: true, reels: rows.map((r) => reelView(r, req.user.id)) });
});
app.get('/api/reels/:id', requireAuth, requireProfile, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  res.json({ ok: true, reel: reelView(row, req.user.id) });
});
app.get('/api/reels/:id/media', requireAuth, requireProfile, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!row || !row.media_path || !reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const filePath = path.join(REELS_MEDIA_DIR, path.basename(row.media_path));
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'Reel media not found.' });
  }
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('Content-Disposition', 'inline');
  res.type(row.media_mime || 'application/octet-stream');
  // sendFile Range header sambhalta hai (video seek ke liye 206)
  res.sendFile(filePath);
});
app.delete('/api/reels/:id', requireAuth, requireProfile, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!row || row.user_id !== req.user.id) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  deleteReelFile(row);
  db.prepare('DELETE FROM reels WHERE id = ?').run(row.id);
  res.json({ ok: true, message: 'Reel removed.' });
});
app.post('/api/reels/:id/like', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const existing = db.prepare('SELECT 1 FROM reel_likes WHERE reel_id=? AND user_id=?')
    .get(row.id, req.user.id);
  let liked;
  if (existing) {
    db.prepare('DELETE FROM reel_likes WHERE reel_id=? AND user_id=?').run(row.id, req.user.id);
    liked = false;
  } else {
    db.prepare('INSERT INTO reel_likes (reel_id, user_id, created_at) VALUES (?, ?, ?)')
      .run(row.id, req.user.id, now());
    liked = true;
    notify(row.user_id, req.user.id, 'reel_like', null, null,
      'liked your reel', null, null, row.id, null);
  }
  const likeCount = db.prepare('SELECT COUNT(*) AS c FROM reel_likes WHERE reel_id=?').get(row.id).c;
  res.json({ ok: true, liked, likeCount });
});
app.post('/api/reels/:id/save', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const existing = db.prepare('SELECT 1 FROM saved_reels WHERE reel_id=? AND user_id=?')
    .get(row.id, req.user.id);
  if (existing) db.prepare('DELETE FROM saved_reels WHERE reel_id=? AND user_id=?').run(row.id, req.user.id);
  else db.prepare('INSERT INTO saved_reels (reel_id, user_id, created_at) VALUES (?, ?, ?)').run(row.id, req.user.id, now());
  res.json({ ok: true, saved: !existing, message: existing ? 'Removed from saved.' : 'Reel saved.' });
});
function reelCommentView(c, userId) {
  return {
    id: c.id, reelId: c.reel_id, body: c.body, createdAt: c.created_at,
    author: {
      id: c.user_id, name: c.name, username: c.username,
      avatar: avatarUrl(c), verified: verifiedOf(c), badge: badgeOf(c), title: titleOf(c), effects: effectsOf(c),
      isBot: !!c.is_bot, isCitizen: !!c.is_bot,
      citizenLabel: c.is_bot ? 'AI Citizen' : null,
    },
    isAiCitizen: !!c.is_bot, citizenLabel: c.is_bot ? 'AI Citizen' : null,
    mine: c.user_id === userId, likeCount: 0, liked: false,
  };
}
const REEL_COMMENT_SELECT = `SELECT c.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.is_bot
  FROM reel_comments c JOIN users u ON u.id = c.user_id`;
app.get('/api/reels/:id/comments', requireAuth, requireProfile, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const rows = db.prepare(
    `${REEL_COMMENT_SELECT} WHERE c.reel_id = ?
       AND (? = 1 OR c.user_id = ? OR NOT EXISTS (SELECT 1 FROM bot_state hbs WHERE hbs.user_id = c.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = c.user_id)
         OR (b.blocker_id = c.user_id AND b.blocked_id = ?))
     ORDER BY c.id ASC LIMIT 200`
  ).all(row.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id);
  const comments = [...rows.map((c) => reelCommentView(c, req.user.id)),
    ...aiCommentsFor('reel', row.id, req.user.id)]
    .sort((a, b) => a.createdAt - b.createdAt);
  res.json({ ok: true, comments, ...aiEngagementCounts('reel', row.id, req.user.id) });
});
app.post('/api/reels/:id/comments', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const body = String((req.body && req.body.body) || '').trim();
  if (!body || body.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Keep the comment between 1 and 1000 characters.' });
  }
  if (wordFilterHit(body)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const info = db.prepare(
    'INSERT INTO reel_comments (reel_id, user_id, body, created_at) VALUES (?, ?, ?, ?)'
  ).run(row.id, req.user.id, body, now());
  const comment = db.prepare(`${REEL_COMMENT_SELECT} WHERE c.id = ?`)
    .get(Number(info.lastInsertRowid));
  notify(row.user_id, req.user.id, 'reel_comment', null, null,
    `commented on your reel: ${body.slice(0, 120)}`, null, null, row.id, comment.id);
  notifyMentions(req.user.id, body, null, null, 'reel comment', row.id, comment.id);
  const commentCount = db.prepare(
    'SELECT COUNT(*) AS c FROM reel_comments WHERE reel_id=?').get(row.id).c;
  res.json({ ok: true, comment: reelCommentView(comment, req.user.id), commentCount });
});
app.delete('/api/reels/comments/:id', requireAuth, requireProfile, (req, res) => {
  const comment = db.prepare('SELECT * FROM reel_comments WHERE id = ?').get(Number(req.params.id));
  if (!comment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
  const reel = getReelRow(comment.reel_id);
  if (comment.user_id !== req.user.id && (!reel || reel.user_id !== req.user.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot delete this comment.' });
  }
  db.prepare('DELETE FROM reel_comments WHERE id = ?').run(comment.id);
  res.json({ ok: true, message: 'Comment removed.' });
});
app.post('/api/reels/:id/report', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id) || row.user_id === req.user.id) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Write the reason for the report.' });
  db.prepare(
    'INSERT INTO reports (reporter_id, reported_id, reason, reel_id, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, row.user_id, reason, row.id, now());
  res.json({ ok: true, message: 'Report received. Thank you.' });
});
app.post('/api/reels/:id/share', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!reelVisibleTo(row, req.user.id)) {
    return res.status(404).json({ ok: false, error: 'Reel not found.' });
  }
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || botHiddenFromViewer(target, req.user) || target.id === req.user.id) {
    return res.status(404).json({ ok: false, error: 'No user with this @username was found.' });
  }
  if (target.suspended || isBlockedEither(req.user.id, target.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot send a reel to this user.' });
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const link = `${proto}://${req.get('host')}/?r=${row.id}`;
  const captionBit = row.caption ? ` "${row.caption.slice(0, 100)}"` : '';
  const chat = findOrCreateDm(req.user.id, target.id);
  const m = insertMessage(chat.id, req.user.id, `Shared a reel by @${row.username}${captionBit}: ${link}`);
  broadcastMessage(m);
  for (const uid of [req.user.id, target.id]) emitToUser(uid, 'chat:new', { chat: chatSummary(chat, uid) });
  res.json({ ok: true, chatId: chat.id, message: `Reel sent to @${target.username}.` });
});

// ---------------------------------------------------------- admin: analytics/content/featured/settings
app.get('/api/admin/analytics', requireAuth, requireAdmin, (req, res) => {
  const days = Number(req.query.days || 7);
  if (![7, 30].includes(days)) {
    return res.status(400).json({ ok: false, error: 'Keep days as 7 or 30 for analytics.' });
  }
  const IST = 5.5 * 3600 * 1000;
  const todayStart = istDayStart(now());
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const start = todayStart - i * 86400000;
    const end = start + 86400000;
    const count = (sql) => db.prepare(sql).get(start, end).c;
    series.push({
      date: new Date(start + IST).toISOString().slice(0, 10),
      users: count('SELECT COUNT(*) AS c FROM users WHERE created_at >= ? AND created_at < ?'),
      posts: count('SELECT COUNT(*) AS c FROM posts WHERE created_at >= ? AND created_at < ?'),
      reels: count('SELECT COUNT(*) AS c FROM reels WHERE created_at >= ? AND created_at < ?'),
      messages: count("SELECT COUNT(*) AS c FROM messages WHERE created_at >= ? AND created_at < ? AND type != 'call'"),
    });
  }
  const total = (sql, ...args) => db.prepare(sql).get(...args).c;
  res.json({
    ok: true, days, series,
    totals: {
      users: total('SELECT COUNT(*) AS c FROM users'),
      posts: total('SELECT COUNT(*) AS c FROM posts'),
      reels: total('SELECT COUNT(*) AS c FROM reels'),
      messages: total("SELECT COUNT(*) AS c FROM messages WHERE type != 'call'"),
      channels: total('SELECT COUNT(*) AS c FROM channels'),
      statusesActive: total('SELECT COUNT(*) AS c FROM statuses WHERE expires_at > ?', now()),
    },
    periodTotals: {
      users: series.reduce((a, d) => a + d.users, 0),
      posts: series.reduce((a, d) => a + d.posts, 0),
      reels: series.reduce((a, d) => a + d.reels, 0),
      messages: series.reduce((a, d) => a + d.messages, 0),
    },
  });
});
app.get('/api/admin/content', requireAuth, requireAdmin, (req, res) => {
  const type = String(req.query.type || 'posts') === 'status' ? 'statuses' : String(req.query.type || 'posts');
  if (!['posts', 'reels', 'statuses', 'comments'].includes(type)) {
    return res.status(400).json({ ok: false, error: 'Keep the content type as posts, reels, statuses or comments.' });
  }
  const q = String(req.query.q || '').trim().toLowerCase();
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  let items = [];
  if (type === 'posts') {
    const rows = db.prepare(
      `${POST_SELECT}
       ${q ? "WHERE lower(p.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
       ORDER BY p.id DESC LIMIT ?`
    ).all(...(q ? [like, like] : []), limit);
    items = rows.map((row) => ({
      ...postView(row, req.user.id), kind: 'post',
      authorEmail: db.prepare('SELECT email FROM users WHERE id=?').get(row.user_id)?.email || null,
    }));
  } else if (type === 'reels') {
    const rows = db.prepare(
      `${REEL_SELECT}
       ${q ? "WHERE lower(r.caption) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
       ORDER BY r.id DESC LIMIT ?`
    ).all(...(q ? [like, like] : []), limit);
    items = rows.map((row) => ({
      ...reelView(row, req.user.id), kind: 'reel',
      authorEmail: db.prepare('SELECT email FROM users WHERE id=?').get(row.user_id)?.email || null,
    }));
  } else if (type === 'statuses') {
    const rows = db.prepare(
      `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim,
         u.suspended, u.email AS author_email
       FROM statuses s JOIN users u ON u.id = s.user_id
       ${q ? "WHERE lower(s.body) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
       ORDER BY s.id DESC LIMIT ?`
    ).all(...(q ? [like, like] : []), limit);
    items = rows.map((row) => ({
      ...statusView(row, req.user.id), kind: 'status', authorEmail: row.author_email,
    }));
  } else {
    const postComments = db.prepare(
      `${COMMENT_SELECT}
       ${q ? "WHERE lower(c.body) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
       ORDER BY c.id DESC LIMIT ?`
    ).all(...(q ? [like, like] : []), limit)
      .map((c) => ({ ...commentView(c, req.user.id), kind: 'post' }));
    const reelComments = db.prepare(
      `${REEL_COMMENT_SELECT}
       ${q ? "WHERE lower(c.body) LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\'" : ''}
       ORDER BY c.id DESC LIMIT ?`
    ).all(...(q ? [like, like] : []), limit)
      .map((c) => ({ ...reelCommentView(c, req.user.id), kind: 'reel' }));
    items = [...postComments, ...reelComments]
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }
  res.json({ ok: true, type, items, [type]: items });
});
app.delete('/api/admin/content/:type/:id', requireAuth, requireAdmin, (req, res) => {
  const type = String(req.params.type) === 'status' ? 'statuses' : String(req.params.type);
  const id = Number(req.params.id);
  if (!['posts', 'reels', 'statuses', 'comments'].includes(type) || !Number.isInteger(id)) {
    return res.status(400).json({ ok: false, error: 'Send a valid content type/id.' });
  }
  if (type === 'posts') {
    const row = getPostRow(id);
    if (!row) return res.status(404).json({ ok: false, error: 'Post not found.' });
    deletePostFile(row);
    db.prepare('DELETE FROM posts WHERE id = ?').run(id);
    auditAdmin(req, 'content.post.delete', 'post', id, `@${row.username}`);
  } else if (type === 'reels') {
    const row = getReelRow(id);
    if (!row) return res.status(404).json({ ok: false, error: 'Reel not found.' });
    deleteReelFile(row);
    db.prepare('DELETE FROM reels WHERE id = ?').run(id);
    auditAdmin(req, 'content.reel.delete', 'reel', id, `@${row.username}`);
  } else if (type === 'statuses') {
    const row = getStatusRow(id);
    if (!row) return res.status(404).json({ ok: false, error: 'Status not found.' });
    deleteStatusFile(row);
    db.prepare('DELETE FROM statuses WHERE id = ?').run(id);
    auditAdmin(req, 'content.status.delete', 'status', id, `@${row.username}`);
  } else {
    const kind = String(req.query.kind || (req.body && req.body.kind) || '');
    const postComment = db.prepare('SELECT * FROM post_comments WHERE id = ?').get(id);
    const reelComment = db.prepare('SELECT * FROM reel_comments WHERE id = ?').get(id);
    if (!kind && postComment && reelComment) {
      return res.status(400).json({
        ok: false,
        error: 'This comment id is in both post and reel. Send ?kind=post or ?kind=reel.',
      });
    }
    if (kind === 'reel' || (!kind && reelComment && !postComment)) {
      if (!reelComment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
      db.prepare('DELETE FROM reel_comments WHERE id = ?').run(id);
      auditAdmin(req, 'content.reel_comment.delete', 'reel_comment', id, '');
    } else {
      if (!postComment) return res.status(404).json({ ok: false, error: 'Comment not found.' });
      db.prepare('DELETE FROM post_comments WHERE id = ?').run(id);
      auditAdmin(req, 'content.comment.delete', 'comment', id, '');
    }
  }
  res.json({ ok: true, message: 'Content deleted.' });
});
app.delete('/api/admin/reels/:id', requireAuth, requireAdmin, (req, res) => {
  const row = getReelRow(req.params.id);
  if (!row) return res.status(404).json({ ok: false, error: 'Reel not found.' });
  deleteReelFile(row);
  db.prepare('DELETE FROM reels WHERE id = ?').run(row.id);
  auditAdmin(req, 'reel.delete', 'reel', row.id, `@${row.username}: ${(row.caption || '').slice(0, 120)}`);
  res.json({ ok: true, message: 'Reel deleted.' });
});
app.patch('/api/admin/content/:type/:id', requireAuth, requireAdmin, (req, res) => {
  const typeMap = { posts: 'post', reels: 'reel' };
  const type = typeMap[String(req.params.type)];
  const id = Number(req.params.id);
  if (!type || !Number.isInteger(id) || (req.body && req.body.featured) === undefined) {
    return res.status(400).json({ ok: false, error: 'Featured only applies to a post/reel.' });
  }
  const featured = req.body.featured ? 1 : 0;
  const table = type === 'post' ? 'posts' : 'reels';
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'Content not found.' });
  db.prepare(`UPDATE ${table} SET featured = ? WHERE id = ?`).run(featured, id);
  auditAdmin(req, featured ? `${type}.feature` : `${type}.unfeature`, type, id, '');
  res.json({ ok: true, featured: !!featured, message: featured ? 'Featured applied.' : 'Featured removed.' });
});
app.post('/api/admin/featured', requireAuth, requireAdmin, (req, res) => {
  const type = String((req.body && req.body.type) || '');
  const id = Number(req.body && req.body.id);
  if (!['post', 'reel'].includes(type) || !Number.isInteger(id)
      || (req.body && req.body.featured) === undefined) {
    return res.status(400).json({ ok: false, error: 'Send type post/reel, id and featured.' });
  }
  const featured = req.body.featured ? 1 : 0;
  const table = type === 'post' ? 'posts' : 'reels';
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id);
  if (!row) return res.status(404).json({ ok: false, error: type === 'post' ? 'Post not found.' : 'Reel not found.' });
  db.prepare(`UPDATE ${table} SET featured = ? WHERE id = ?`).run(featured, id);
  auditAdmin(req, featured ? `${type}.feature` : `${type}.unfeature`, type, id, '');
  const item = type === 'post'
    ? postView(getPostRow(id), req.user.id)
    : reelView(getReelRow(id), req.user.id);
  res.json({
    ok: true, type, id, featured: !!featured, item,
    message: featured ? 'Featured applied, it will show on top in explore/feed.' : 'Featured removed.',
  });
});
function settingsView() {
  const s = siteSettings();
  return {
    maintenanceMode: s.maintenanceMode,
    registrationOpen: s.registrationOpen,
    wordFilter: s.wordFilter,
    maintenance_mode: s.maintenanceMode,
    registration_open: s.registrationOpen,
    word_filter: s.wordFilter,
    fileSharingEnabled: s.fileSharingEnabled,
    fileMaxMb: s.fileMaxMb,
    googleLogin: {
      configured: googleLoginConfigured(),
      redirectUri: googleRedirectUri(null),
    },
  };
}
app.get('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  res.json({ ok: true, settings: settingsView() });
});
app.patch('/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  const body = req.body || {};
  const changed = [];
  const maintenance = body.maintenanceMode !== undefined ? body.maintenanceMode
    : (body.maintenance_mode !== undefined ? body.maintenance_mode : body.maintenance);
  if (maintenance !== undefined) {
    setSetting('maintenance_mode', maintenance ? '1' : '0');
    changed.push(maintenance ? 'maintenance on' : 'maintenance off');
  }
  const registration = body.registrationOpen !== undefined ? body.registrationOpen
    : body.registration_open;
  if (registration !== undefined) {
    setSetting('registration_open', registration ? '1' : '0');
    changed.push(registration ? 'registration open' : 'registration off');
  }
  const wordFilter = body.wordFilter !== undefined ? body.wordFilter : body.word_filter;
  if (wordFilter !== undefined) {
    if (!Array.isArray(wordFilter) || wordFilter.length > 200
        || wordFilter.some((w) => typeof w !== 'string' || !w.trim() || w.trim().length > 60)) {
      return res.status(400).json({ ok: false, error: 'Keep up to 200 words in the word filter, each word 1-60 characters.' });
    }
    const cleaned = [...new Set(wordFilter.map((w) => w.trim().toLowerCase()))];
    setSetting('word_filter', JSON.stringify(cleaned));
    changed.push(`word filter ${cleaned.length} shabd`);
  }
  if (body.fileSharingEnabled !== undefined) {
    setSetting('file_sharing_enabled', body.fileSharingEnabled ? '1' : '0');
    changed.push(body.fileSharingEnabled ? 'file sharing on' : 'file sharing off');
  }
  if (body.fileMaxMb !== undefined) {
    const mb = Number(body.fileMaxMb);
    if (!Number.isFinite(mb) || mb < 1 || mb > 25) {
      return res.status(400).json({ ok: false, error: 'Keep the file size limit between 1 and 25 MB.' });
    }
    setSetting('file_max_mb', String(Math.floor(mb)));
    changed.push(`file limit ${Math.floor(mb)} MB`);
  }
  if (!changed.length) {
    return res.status(400).json({ ok: false, error: 'No setting was sent.' });
  }
  auditAdmin(req, 'settings.update', 'settings', null, changed.join(', '));
  res.json({ ok: true, settings: settingsView(), message: `Setting changed: ${changed.join(', ')}.` });
});


// ---------------------------------------------------------------- feedback + announcements (user)
const feedbackLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: limiterMax(10), standardHeaders: true, legacyHeaders: false,
  message: { ok: false, error: 'Too much feedback sent. Try again after one hour.' },
});
const FEEDBACK_CATEGORIES = ['bug', 'feature', 'account', 'other'];
app.post('/api/feedback', requireAuth, requireProfile, feedbackLimiter, (req, res) => {
  const category = FEEDBACK_CATEGORIES.includes(req.body && req.body.category) ? req.body.category : 'other';
  const message = String((req.body && req.body.message) || '').trim();
  if (message.length < 3 || message.length > 1000) {
    return res.status(400).json({ ok: false, error: 'Write feedback in 3 to 1000 characters.' });
  }
  const t = now();
  const info = db.prepare(
    "INSERT INTO feedback (user_id, category, message, status, created_at, updated_at) VALUES (?, ?, ?, 'new', ?, ?)"
  ).run(req.user.id, category, message, t, t);
  res.json({ ok: true, id: Number(info.lastInsertRowid), message: 'Feedback received, thank you! The admin will look at it soon.' });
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
    avatar: avatarUrl(u), verified: verifiedOf(u), badge: badgeOf(u), title: titleOf(u), effects: effectsOf(u), grantedEffects: grantedEffectsOf(u), suspended: !!u.suspended,
    suspendedAt: u.suspended_at, isAdmin: isAdminUser(u), isBot: isBotUser(u), botCategory: u.bot_category || null, about: u.about || '',
    profileComplete: !!(u.name && u.username),
    createdAt: u.created_at, lastSeenAt: u.last_seen_at,
    coinBalance: u.is_bot ? 0 : ensureCoinWallet(u.id).balance,
    coinUnlimited: isOwnerUser(u),
    coinsFrozen: u.is_bot || isOwnerUser(u) ? false : !!ensureCoinWallet(u.id).frozen,
    giftsReceived: giftSummaryFor(u.id).total,
    online: presence.has(u.id) && presence.get(u.id).size > 0,
  };
}
function istDayStart(t) {
  const IST = 5.5 * 3600 * 1000;
  return Math.floor((t + IST) / 86400000) * 86400000 - IST;
}
// ---------------------------------------------------------- original bots
// Ye bot kisi dusri jagah se reel/video download nahi karte. Saara content
// yahi likha hua original Hindi content hai, ya owner admin panel se jodta hai.
const BOT_CARD_STYLES = [
  'sunset', 'ocean', 'berry', 'forest', 'royal', 'peach', 'sky', 'grape',
];
const BOT_FREQUENCIES = {
  off: null,
  slow: [12 * 3600 * 1000, 18 * 3600 * 1000],
  normal: [4 * 3600 * 1000, 6 * 3600 * 1000],
  fast: [1 * 3600 * 1000, 2 * 3600 * 1000],
};
const BOT_DEFS = [
  {
    username: 'comedybot', name: 'Comedy Bot', category: 'comedy',
    about: 'OpenTalk official bot — original content. Light comedy every day. The bot does not reply, it just makes you laugh.',
    effectFrame: 'rainbow', effectName: 'rainbow', effectBg: 'sunset',
    tags: '#comedy #hindi #hasna #opentalk',
    lines: [
      'मेरी किस्मत भी वाई-फाई जैसी है — जब सबसे ज़्यादा ज़रूरत हो, तभी सिग्नल गायब!',
      'पढ़ाई में मन लगाने गया था, मन बोला — भाई, मैं तो पहले से कहीं और लगा हूँ!',
      'मम्मी ने कहा फोन छोड़ दो, मैंने फोन रख दिया… फिर उसी फोन से पूछा, अब क्या करूँ?',
      'मेरा अलार्म भी मुझसे परेशान है, रोज़ बजता है और रोज़ मैं उसे स्नूज़ करके जीत जाता हूँ।',
      'जेब में पैसे कम हों तो दुकानदार भी ऐसे देखता है जैसे मैं उधार माँगने आया हूँ।',
      'दोस्त ने कहा जिम चल, मैं गया… वहाँ की कुर्सी पर बैठकर सबको वर्कआउट करते देखा।',
      'मेरी नींद इतनी पक्की है कि सपना भी बोला — भाई, थोड़ी जगह मुझे भी दे दे।',
      'परीक्षा में सवाल आसान था, बस जवाब किसी और अध्याय में छिपा था।',
      'घर वाले कहते हैं बड़ा हो गया है, और सब्ज़ी लेने भेजते समय पर्ची भी थमा देते हैं।',
      'मैंने डाइट शुरू की, फ्रिज ने दरवाज़ा खोलकर कहा — पुराने दोस्त को भूल गए?',
      'मोबाइल की बैटरी 1% पर इतनी देर चलती है, जितनी मेरी पढ़ाई पूरे दिन नहीं चलती।',
      'दोस्ती में सबसे बड़ा धोखा — “बस पाँच मिनट में पहुँच रहा हूँ” और वो अभी नहाया भी नहीं।',
      'मेरा कमरा इतना फैला है कि खोई हुई चीज़ भी वहाँ छिपकर आराम कर रही है।',
      'चाय पीने से नींद भागती है, और नींद भागते ही चाय की फिर याद आती है।',
      'मैं सुबह जल्दी उठने का प्लान बनाता हूँ, फिर रात को प्लान ही सो जाता है।',
      'पापा की डाँट में इतनी ताकत है कि बंद पंखा भी धीरे-धीरे घूमने लगता है।',
      'ऑनलाइन क्लास में कैमरा बंद था, फिर भी टीचर ने कहा — तुम ही सो रहे हो!',
      'मेरी याददाश्त कमाल है, सब याद रहता है… बस काम की बात ठीक समय पर भूल जाती है।',
      'बारिश में छाता घर भूलना मेरी पुरानी कला है, भीगना उसका प्रदर्शन।',
      'दोस्त ने उधार लिया और गायब हो गया, अब वो मेरी संपर्क सूची में “खोज जारी है” है।',
      'खाना देखते ही भूख बढ़ जाती है, और बिल देखते ही भूख शर्म से घट जाती है।',
      'मैंने सोचा आज से मोबाइल कम चलाऊँगा, फिर यही सोच मोबाइल पर लिख दी।',
      'मेरी हँसी इतनी तेज़ है कि पास वाला भी बिना बात समझे हँस देता है।',
      'सोमवार को देखकर लगता है, छुट्टी भी हमसे नाराज़ होकर चली गई।',
      'मम्मी का “आखिरी बार कह रही हूँ” कम से कम पाँच बार आता है।',
      'बस में सीट मिल जाए तो लगता है किस्मत ने आज छोटा-सा इनाम दिया है।',
      'मैं खाना बनाने गया, रसोई बोली — आज फिर प्रयोग होगा क्या?',
      'दोस्तों की महफ़िल में चुप रहने वाला ही सबसे खतरनाक मज़ाक सोच रहा होता है।',
      'मेरा पर्स हल्का है, लेकिन उसमें रखे पुराने बिलों का वजन बहुत भारी है।',
      'नींद में चलने की आदत नहीं है, पर नींद के लिए चलकर बिस्तर तक ज़रूर जाता हूँ।',
      'पढ़ने बैठा तो पेन गायब, पेन मिला तो कॉपी गायब, दोनों मिले तो मन गायब!',
      'हँसते रहो दोस्तों, क्योंकि रोने से भी बिल कम नहीं होता।',
    ],
  },
  {
    username: 'lovebot', name: 'Love Bot', category: 'love',
    about: 'OpenTalk official bot — original content. Original lines full of love. The bot does not reply.',
    effectFrame: 'flame', effectName: 'fire', effectBg: 'sunset',
    tags: '#love #pyar #hindi #opentalk',
    lines: [
      'तुम मिले तो लगा, दुआएँ भी कभी-कभी इंसान बनकर आ जाती हैं।',
      'तेरी मुस्कान मेरी सुबह है, तेरी बातें मेरी शाम का सुकून।',
      'मोहब्बत में जीतना नहीं होता, बस किसी के दिल में ठहर जाना होता है।',
      'तुम पास हो तो खामोशी भी मीठी लगती है।',
      'तेरा नाम लेते ही दिल की धड़कन थोड़ी शरारती हो जाती है।',
      'प्यार वो नहीं जो दुनिया को दिखे, प्यार वो है जो दिल को सुकून दे।',
      'तुम्हारी एक झलक, और दिन की सारी थकान उतर जाती है।',
      'हमने चाँद से कहा, तुम खूबसूरत हो — चाँद बोला, तुमने उसे देखा ही कहाँ?',
      'तेरे साथ बिताया हर पल, मेरी ज़िंदगी की सबसे प्यारी कहानी है।',
      'दिल ने कहा बस एक ही ख्वाहिश है — हर जन्म में तेरा साथ मिले।',
      'तुम हँस दो तो लगता है, बहार ने मेरा पता ढूँढ लिया।',
      'मोहब्बत में दूरी सिर्फ़ रास्तों की होती है, दिलों की नहीं।',
      'तेरी आँखों में वो सुकून है, जो मंदिर की घंटियों में भी नहीं।',
      'तुम हो तो हर मौसम सुहाना, तुम नहीं तो बहार भी वीराना।',
      'प्यार में शब्द कम पड़ जाते हैं, बस नज़रें बात कर जाती हैं।',
      'तेरा हाथ थामकर चलना है, मंज़िल चाहे जहाँ भी हो।',
      'दिल की हर धड़कन में तेरा नाम लिखा है, मिटाना चाहूँ तो भी नहीं मिटता।',
      'तुम मेरी वो आदत हो, जिसे छोड़ने का मन ही नहीं करता।',
      'जब तुम नाराज़ होती हो, तो मनाना भी एक प्यारा-सा त्योहार लगता है।',
      'तेरी यादें बारिश जैसी हैं — बिन बुलाए आती हैं और भिगो जाती हैं।',
      'मोहब्बत का मतलब है, किसी की खुशी में अपनी खुशी ढूँढ लेना।',
      'तुम मिले तो समझा, किस्मत भी कभी-कभी मुस्कुराती है।',
      'तेरे बिना अधूरी है हर खुशी, तेरे साथ मुकम्मल है हर कमी।',
      'प्यार सच्चा हो तो वक्त भी झुक जाता है, दूरी भी हार जाती है।',
      'तुम्हारी आवाज़ सुनकर लगता है, जैसे किसी ने दिल पर मरहम रख दिया।',
      'हर दुआ में तेरा नाम शामिल है, क्योंकि तू ही मेरी हर दुआ है।',
      'तेरी मुस्कान की कीमत कोई क्या जाने, वो मेरी दुनिया की सबसे बड़ी दौलत है।',
      'दिल चाहता है बस तुझे देखता रहूँ, वक्त चाहे थम जाए या चलता रहे।',
      'मोहब्बत में सबसे खूबसूरत पल वो है, जब वो बिना कहे सब समझ जाए।',
      'तुम साथ हो तो मुश्किलें भी आसान लगती हैं, क्योंकि हौसला दोगुना हो जाता है।',
      'तेरा प्यार मेरी ताकत है, और तेरी मुस्कान मेरी जीत।',
      'ज़िंदगी की किताब में सबसे प्यारा पन्ना, तेरे नाम का है।',
    ],
  },
  {
    username: 'shayaribot', name: 'Shayari Bot', category: 'shayari',
    about: 'OpenTalk official bot — original content. Self-written Hindi poetry. The bot does not reply.',
    effectFrame: 'vip-shine', effectName: 'gold', effectBg: 'galaxy',
    tags: '#shayari #hindi #dilse #opentalk',
    lines: [
      'चाँदनी रात में तेरा चेहरा याद आया,\nदिल ने चुपके से तेरा नाम दोहराया।',
      'मुस्कुरा कर जो तुमने देखा मुझे,\nवक़्त ठहरा, और दिल बहक गया मुझे।',
      'तेरी यादों का मौसम बड़ा सुहाना है,\nहर धड़कन में बस तेरा ही फ़साना है।',
      'खामोशी में भी तेरी आवाज़ सुनाई देती है,\nमोहब्बत शायद इसी को कहते हैं।',
      'दिल की गलियों में तेरा बसेरा है,\nहर सुबह तेरा, हर शाम तेरा है।',
      'तुम जो मिले तो मुकम्मल हुई ज़िंदगी,\nवरना अधूरी-सी थी हर एक बंदगी।',
      'आँखों में तेरी तस्वीर बसी है,\nदिल की हर धड़कन तुझसे जुड़ी है।',
      'वफ़ा की राह में हम चलते रहे,\nतेरी यादों के दीप जलते रहे।',
      'तेरा नाम लबों पर आते ही,\nमुस्कान खुद-ब-खुद आ जाती है।',
      'मोहब्बत में हार भी जीत लगती है,\nजब सामने वाली सूरत अज़ीज़ लगती है।',
      'रात भर जागकर तुझे सोचा किया,\nचाँद भी शरमा कर छिपता रहा।',
      'तेरी एक झलक के लिए तरसते हैं,\nहम वो हैं जो दिल से बरसते हैं।',
      'दर्द भी मीठा लगता है तेरे नाम से,\nदिल को सुकून मिलता है तेरे पैग़ाम से।',
      'तुम पास हो तो हर लम्हा हसीन है,\nतुम दूर हो तो हर खुशी ग़मगीन है।',
      'इश्क़ में हमने खुद को भुला दिया,\nतेरे नाम पर दिल को लुटा दिया।',
      'तेरी हँसी से रोशन है मेरी दुनिया,\nतू ही मेरी सुबह, तू ही मेरी संध्या।',
      'किस्मत ने जो तुझे मिलाया है,\nदिल ने हर दुआ में तुझे माँगा है।',
      'मोहब्बत की किताब का हर पन्ना,\nतेरे नाम से शुरू, तेरे नाम पर ख़त्म।',
      'तेरी याद आती है तो आँखें नम होती हैं,\nफिर भी ये यादें कितनी प्यारी होती हैं।',
      'दिल ने कहा तुझे भूल जाऊँ,\nपर हर धड़कन ने कहा — ना, कभी नहीं।',
      'तुम्हारी मुस्कान पर फ़िदा है दिल,\nयही मेरी दौलत, यही मेरी मंज़िल।',
      'साँसों में बसी है तेरी खुशबू,\nदिल में बसा है तेरा ही जादू।',
      'वक़्त बदल गया, लोग बदल गए,\nपर तेरे लिए जज़्बात वही रहे।',
      'तेरी आँखों का नशा उतरता नहीं,\nये दिल अब किसी और पर मरता नहीं।',
      'मोहब्बत में सुकून ढूँढा था हमने,\nतेरी बाँहों में वो जहाँ मिला हमें।',
      'हर ख्वाब में तेरा ही चेहरा है,\nमेरी नींदों पर भी तेरा पहरा है।',
      'दिल की बात लबों तक आ न सकी,\nआँखों ने मगर सब कह दिया।',
      'तेरे बिना अधूरी है मेरी कहानी,\nतू ही मेरी मोहब्बत, तू ही मेरी ज़िंदगानी।',
      'चाहत में तेरी हम इस कदर खो गए,\nखुद से बेगाने, तेरे हो गए।',
      'तेरा साथ मिले तो हर ग़म छोटा है,\nतेरी मुस्कान से हर दर्द झूठा है।',
      'इश्क़ सच्चा हो तो दूरी मिट जाती है,\nदो दिलों की कहानी अमर हो जाती है।',
      'मेरे दिल की हर दुआ में तू है,\nमेरी हर खुशी की वजह भी तू है।',
    ],
  },
  {
    username: 'factsbot', name: 'Facts Bot', category: 'facts',
    about: 'OpenTalk official bot — original content. One true and fun fact every day. The bot does not reply.',
    effectFrame: 'lightning', effectName: 'neon-blue', effectBg: 'ocean',
    tags: '#facts #jaankari #hindi #opentalk',
    lines: [
      'क्या आप जानते हैं? ऑक्टोपस के तीन दिल होते हैं और उसका खून नीला होता है।',
      'शहद इतना टिकाऊ होता है कि हज़ारों साल पुराना शहद भी खराब नहीं होता।',
      'वनस्पति विज्ञान में केला बेरी है, लेकिन स्ट्रॉबेरी असली बेरी नहीं मानी जाती।',
      'समुद्री ऊदबिलाव सोते समय एक-दूसरे का हाथ पकड़ लेते हैं ताकि बह न जाएँ।',
      'वॉम्बैट का मल घन (क्यूब) के आकार का होता है। प्रकृति भी डिज़ाइनर है!',
      'गर्मी में एफिल टावर लोहे के फैलने से करीब 15 सेंटीमीटर तक ऊँचा हो जाता है।',
      'स्कॉटलैंड का राष्ट्रीय पशु यूनिकॉर्न है — एक काल्पनिक जीव!',
      'ऑक्सफोर्ड विश्वविद्यालय में पढ़ाई एज़्टेक साम्राज्य बनने से भी पहले शुरू हो गई थी।',
      'क्लियोपैट्रा का समय पिरामिड बनने के समय से ज़्यादा, आज के स्मार्टफोन के करीब है।',
      'जब मिस्र के पिरामिड बन रहे थे, तब दुनिया में मैमथ (विशाल हाथी) जीवित थे।',
      'समुद्री खीरा (सी कुकुम्बर) अपने पिछले हिस्से से साँस लेता है।',
      'रेनडियर की आँखों का रंग मौसम के साथ बदलता है — गर्मी में सुनहरा, सर्दी में नीला।',
      'फ्लेमिंगो के झुंड को अंग्रेज़ी में “फ्लैम्बॉयन्स” कहते हैं।',
      'मैंटिस झींगा का मुक्का इतना तेज़ होता है कि पानी में बुलबुले बन जाते हैं।',
      'शुक्र ग्रह पर एक दिन, वहाँ के एक साल से भी लंबा होता है।',
      'शनि ग्रह का घनत्व पानी से कम है — काफी बड़ा बाथटब मिले तो वह तैर सकता है!',
      'चाँद पर छोड़े गए पैरों के निशान लाखों साल तक बने रह सकते हैं, क्योंकि वहाँ हवा नहीं है।',
      'इंसान के शरीर की करीब 60 प्रतिशत जीन केले से मिलती-जुलती हैं।',
      'हमारी जीभ के स्वाद-कण हर 10–14 दिन में नए बन जाते हैं।',
      'दिमाग शरीर की कुल ऊर्जा का करीब 20 प्रतिशत हिस्सा इस्तेमाल करता है।',
      'हमारा दिल रोज़ लगभग एक लाख बार धड़कता है।',
      'भारत का डाक नेटवर्क दुनिया के सबसे बड़े डाक नेटवर्कों में से एक है।',
      'शून्य (0) की अवधारणा भारत से दुनिया भर में फैली।',
      'शतरंज की शुरुआत भारत के प्राचीन खेल चतुरंग से मानी जाती है।',
      'पानी जमने पर फैलता है, इसलिए बर्फ पानी पर तैरती है।',
      'बिजली की चमक सूर्य की सतह से भी ज़्यादा गर्म हो सकती है।',
      'अंतरिक्ष में आवाज़ नहीं फैलती, क्योंकि वहाँ हवा जैसा माध्यम नहीं है।',
      'गायों के भी पक्के दोस्त होते हैं और उनके साथ वे ज़्यादा शांत रहती हैं।',
      'पहले संतरे हरे रंग के होते थे; नारंगी रंग बाद की किस्मों में आया।',
      'एक चम्मच न्यूट्रॉन तारे का वजन अरबों टन हो सकता है।',
      'इंसानी नाक एक खरब (ट्रिलियन) तक अलग गंध पहचान सकती है, ऐसा अनुमान है।',
      'गर्म पानी कभी-कभी ठंडे पानी से जल्दी जम सकता है — इसे म्पेम्बा प्रभाव कहते हैं।',
    ],
  },
  {
    username: 'motivationbot', name: 'Motivation Bot', category: 'motivation',
    about: 'OpenTalk official bot — original content. One encouraging thought every day. The bot does not reply.',
    effectFrame: 'golden-glow', effectName: 'gold', effectBg: 'dark-royal',
    tags: '#motivation #hausla #hindi #opentalk',
    lines: [
      'हार मानना आसान है, लेकिन जीत उन्हीं को मिलती है जो रुकते नहीं।',
      'आज का छोटा कदम, कल की बड़ी मंज़िल बनता है।',
      'मुश्किलें तुम्हें तोड़ने नहीं, तुम्हें तराशने आती हैं।',
      'खुद पर भरोसा रखो, दुनिया बाद में मानेगी।',
      'वक़्त सबका बदलता है, बस मेहनत जारी रखो।',
      'सपने बड़े देखो, क्योंकि छोटे सपने किसी को जगाते नहीं।',
      'गिरना हार नहीं है, गिरकर न उठना हार है।',
      'तुम्हारी मेहनत एक दिन तुम्हारी पहचान बनेगी।',
      'धीरे चलो, पर रोज़ चलो — यही सफलता का रहस्य है।',
      'लोग क्या कहेंगे, ये सोचकर कितने सपने अधूरे रह गए।',
      'अंधेरा कितना भी गहरा हो, एक दीया काफी होता है।',
      'अपनी तुलना किसी से मत करो, तुम्हारी कहानी अलग है।',
      'मौका नहीं मिलता, मौका बनाना पड़ता है।',
      'थक जाओ तो आराम करो, लेकिन मैदान मत छोड़ो।',
      'जो आज मुश्किल लगता है, वही कल तुम्हारी ताकत होगा।',
      'सफलता शोर नहीं करती, वह चुपचाप मेहनत से आती है।',
      'अपने लक्ष्य को इतना बड़ा बनाओ कि बहाने छोटे लगने लगें।',
      'हर सुबह एक नया मौका है, कल की हार को भूलने का।',
      'हौसला रखो, रास्ते खुद बनते चले जाएँगे।',
      'तुम जितना सोचते हो, उससे कहीं ज़्यादा ताकतवर हो।',
      'मेहनत का फल देर से मिलता है, पर मीठा ज़रूर होता है।',
      'डर के आगे ही जीत का दरवाज़ा है।',
      'खुद को इतना काबिल बनाओ कि किस्मत को भी झुकना पड़े।',
      'छोटी जीतों का जश्न मनाओ, बड़ी जीत खुद आएगी।',
      'जो सीखना बंद कर देता है, वो बढ़ना बंद कर देता है।',
      'तुम्हारा आज का संघर्ष, कल किसी की प्रेरणा बनेगा।',
      'रास्ता कठिन है तो समझो मंज़िल खास है।',
      'अपने सपनों की कीमत खुद तय करो, दुनिया नहीं।',
      'एक दिन तुम्हारी कहानी किसी को हार न मानने की वजह देगी।',
      'मन में ठान लो तो पहाड़ भी रास्ता दे देता है।',
      'सफल लोग अलग काम नहीं करते, काम अलग ढंग से करते हैं।',
      'उठो, जागो और तब तक मत रुको जब तक मंज़िल न मिल जाए — अपने शब्दों में, अपने दम पर।',
    ],
  },
];
// AI Bot Factory ki nayi categories — saari lines yahi likhi hui original hain.
const BOT_EXTRA_DEFS = [
  {
    username: 'studybot', name: 'Study Bot', category: 'study',
    about: 'OpenTalk official bot — original content. Small useful study tips. The bot does not reply.',
    effectFrame: 'blue-gradient', effectName: 'neon-blue', effectBg: 'ocean',
    tags: '#study #padhai #student #opentalk',
    lines: [
      'रोज़ 25 मिनट ध्यान से पढ़ना, एक दिन में 5 घंटे बेमन पढ़ने से बेहतर है।',
      'पढ़ा हुआ याद रखने का सबसे आसान तरीका — उसी दिन सोने से पहले दोहरा लो।',
      'मुश्किल सवाल से भागो मत, उसे छोटे-छोटे हिस्सों में तोड़कर हल करो।',
      'नोट्स अपने शब्दों में बनाओ, किताब की भाषा रटने से याद नहीं रहती।',
      'परीक्षा से पहले नया अध्याय नहीं, पुराना दोहराना ज़्यादा काम आता है।',
      'मोबाइल दूसरे कमरे में रखकर पढ़ो, ध्यान अपने आप लगेगा।',
      'हर दिन का छोटा लक्ष्य रखो — आज बस दो पेज, लेकिन पूरे ध्यान से।',
      'गलती वाली कॉपी अलग बनाओ, परीक्षा से पहले वही सबसे काम आएगी।',
      'समझकर पढ़ा हुआ सालों याद रहता है, रटा हुआ परीक्षा तक भी नहीं।',
      'पढ़ाई की जगह तय रखो, दिमाग उस जगह को पढ़ाई से जोड़ लेता है।',
      'सवाल हल करते समय पहले खुद कोशिश करो, उत्तर बाद में देखो।',
      'नींद पूरी न हो तो याददाश्त कमज़ोर पड़ती है — सोना भी पढ़ाई का हिस्सा है।',
      'कठिन विषय सुबह पढ़ो, जब दिमाग सबसे ताज़ा होता है।',
      'दोस्त को समझाकर पढ़ाओ, खुद की समझ दोगुनी हो जाएगी।',
      'परीक्षा में पहले आसान सवाल करो, आत्मविश्वास अपने आप बढ़ेगा।',
      'एक ही किताब को तीन बार पढ़ना, तीन किताबों को एक बार पढ़ने से बेहतर है।',
      'पढ़ते समय पानी पास रखो, छोटी-छोटी बातें ध्यान बनाए रखती हैं।',
      'आज का काम कल पर मत टालो, कल का बोझ दोगुना हो जाता है।',
      'फॉर्मूले दीवार पर लिखकर लगाओ, रोज़ दिखेंगे तो याद हो जाएँगे।',
      'अंक कम आएँ तो हार मत मानो, तरीका बदलो — मेहनत नहीं।',
      'पढ़ाई में नियमितता ही असली जादू है, एक दिन की तेज़ी नहीं।',
      'अपने आप से मुकाबला करो, कल से थोड़ा बेहतर बनो।',
    ],
  },
  {
    username: 'techbot', name: 'Tech Bot', category: 'tech',
    about: 'OpenTalk official bot — original content. Useful mobile and internet information. The bot does not reply.',
    effectFrame: 'lightning', effectName: 'neon-blue', effectBg: 'galaxy',
    tags: '#tech #mobile #internet #opentalk',
    lines: [
      'फोन का पासवर्ड हर जगह एक जैसा मत रखो, एक जगह लीक हुआ तो सब खतरे में।',
      'अनजान लिंक पर क्लिक करने से पहले भेजने वाले का नाम ध्यान से देखो।',
      'OTP किसी को मत बताओ — बैंक या कंपनी कभी OTP नहीं माँगती।',
      'फोन की बैटरी 20 से 80 प्रतिशत के बीच रखो, उम्र लंबी रहेगी।',
      'मुफ्त वाई-फाई पर बैंक का काम मत करो, जानकारी चोरी हो सकती है।',
      'फोटो का बैकअप चालू रखो, फोन खो जाए तो यादें नहीं खोएँगी।',
      'ऐप डाउनलोड करते समय उसकी अनुमति देखो — टॉर्च ऐप को संपर्क क्यों चाहिए?',
      'फोन धीमा हो तो पहले बेकार ऐप हटाओ, फिर कैश साफ करो।',
      'दो-चरण सत्यापन (2FA) चालू करो, खाता दोगुना सुरक्षित होगा।',
      'चार्जर हमेशा अच्छा वाला लो, सस्ता चार्जर बैटरी खराब करता है।',
      'स्क्रीन की चमक ज़रूरत भर रखो, आँखें और बैटरी दोनों बचेंगी।',
      'पासवर्ड में नाम और जन्मतिथि मत रखो, अंदाज़ा आसान होता है।',
      'फोन अपडेट समय पर करो, सुरक्षा की कमियाँ उसी से भरती हैं।',
      'अनजान नंबर से आया इनाम वाला संदेश लगभग हमेशा धोखा होता है।',
      'कैमरा और माइक की अनुमति सिर्फ़ ज़रूरी ऐप को दो।',
      'पुराना फोन बेचने से पहले सारा डेटा मिटाकर फैक्टरी रीसेट करो।',
      'इंटरनेट पर अपनी निजी जानकारी सोच-समझकर ही साझा करो।',
      'फोन गर्म हो तो कवर हटाकर थोड़ी देर आराम दो।',
      'बड़े अक्षरों वाला पासवर्ड नहीं, लंबा पासवर्ड ज़्यादा सुरक्षित होता है।',
      'QR कोड स्कैन करके पैसे माँगे जाएँ तो रुक जाओ — पैसे लेने के लिए PIN नहीं लगता।',
      'बच्चों के फोन में स्क्रीन समय की सीमा लगाओ, आदत शुरू से बनेगी।',
      'तकनीक का सही उपयोग वही है जो समय बचाए, समय खाए नहीं।',
    ],
  },
  {
    username: 'sportsbot', name: 'Sports Bot', category: 'sports',
    about: 'OpenTalk official bot — original content. Sports and health talk. The bot does not reply.',
    effectFrame: 'flame', effectName: 'fire', effectBg: 'forest',
    tags: '#sports #khel #sehat #opentalk',
    lines: [
      'रोज़ 30 मिनट तेज़ चलना दिल के लिए सबसे सस्ती दवा है।',
      'खेल में हार भी सिखाती है, बस सीखने वाला मन चाहिए।',
      'मैदान पर पसीना बहाने वाला ही एक दिन तालियाँ सुनता है।',
      'टीम का खेल सिखाता है — अकेले तेज़, साथ में दूर तक।',
      'सुबह की दौड़ से दिन भर मन हल्का रहता है।',
      'चोट से बचने के लिए खेल से पहले शरीर गर्म करना ज़रूरी है।',
      'पानी खेल के दौरान थोड़ा-थोड़ा पीते रहो, एक साथ बहुत नहीं।',
      'अच्छा खिलाड़ी वही जो हार के बाद भी अभ्यास पर लौट आए।',
      'क्रिकेट हो या कबड्डी, धैर्य ही असली ताकत है।',
      'बच्चों को रोज़ मैदान भेजो, मोबाइल से बेहतर दोस्त वहीं मिलेंगे।',
      'शरीर जितना चलता है, उतना ही जवान रहता है।',
      'जीत का जश्न मनाओ, पर हारने वाले का सम्मान भी रखो।',
      'अभ्यास में किया गया हर छोटा सुधार मैच में काम आता है।',
      'नींद और खाना खिलाड़ी की असली ताकत हैं, सिर्फ़ मेहनत नहीं।',
      'खेल भावना मतलब — नियम मानो, विरोधी का आदर करो।',
      'एक घंटा खेल, दिन भर की थकान और तनाव दोनों दूर।',
      'मैदान में गिरकर उठना ही ज़िंदगी की सबसे बड़ी सीख है।',
      'अपनी सीमा को रोज़ थोड़ा-थोड़ा आगे बढ़ाओ।',
      'दर्शक बनकर तालियाँ बजाना आसान है, खिलाड़ी बनना साहस है।',
      'सेहत सबसे बड़ी दौलत है, खेल उसका सबसे मज़ेदार रास्ता।',
      'हार मानने से पहले एक बार और कोशिश — कई मैच वहीं पलटते हैं।',
      'खेलो, हँसो, स्वस्थ रहो — यही असली जीत है।',
    ],
  },
  {
    username: 'foodbot', name: 'Food Bot', category: 'food',
    about: 'OpenTalk official bot — original content. Fun food and drink talk. The bot does not reply.',
    effectFrame: 'rainbow', effectName: 'rainbow', effectBg: 'peach',
    tags: '#food #khana #swad #opentalk',
    lines: [
      'गरम रोटी पर घी की खुशबू, घर की सबसे प्यारी पहचान है।',
      'खाना धीरे-धीरे चबाकर खाओ, स्वाद भी बढ़ेगा, सेहत भी।',
      'माँ के हाथ के खाने का कोई मुकाबला नहीं, होटल भी हार जाता है।',
      'मौसम के फल खाओ, शरीर को वही सबसे ज़्यादा सूट करता है।',
      'चाय में अदरक डालो, सर्दी की सुबह अपने आप अच्छी हो जाएगी।',
      'थाली में रंग जितने ज़्यादा, पोषण उतना ही भरपूर।',
      'भूख से थोड़ा कम खाओ, नींद भी अच्छी आएगी, पेट भी हल्का रहेगा।',
      'दाल-चावल सादा है, पर सुकून सबसे ज़्यादा उसी में है।',
      'बाज़ार की चाट मज़ेदार है, पर रोज़ की आदत मत बनाओ।',
      'पानी खाना खाने के आधे घंटे बाद पियो, पाचन आसान होगा।',
      'घर का खाना ही असली दवा है, बस तेल-नमक संतुलन में रखो।',
      'नाश्ता कभी मत छोड़ो, दिन की ऊर्जा वहीं से आती है।',
      'मिठास रिश्तों में रखो, चीनी खाने में कम रखो।',
      'हरी सब्ज़ी रोज़ की थाली में हो तो डॉक्टर दूर रहता है।',
      'खाना बनाना सीखना भी एक कला है, हर किसी को आनी चाहिए।',
      'बारिश और पकौड़े — ये जोड़ी कभी पुरानी नहीं होती।',
      'दही गर्मी में शरीर को ठंडक देता है, रोज़ खाओ।',
      'खाना बर्बाद मत करो, किसी की थाली में वही खाना सपना है।',
      'मसाले स्वाद बढ़ाते हैं, पर संतुलन ही असली स्वाद है।',
      'साथ बैठकर खाया खाना, अकेले खाए खाने से दोगुना मीठा होता है।',
      'फल काटकर तुरंत खाओ, रखे रहने से पोषण घटता है।',
      'पेट भरा हो तो मन भी शांत रहता है — अच्छा खाओ, खुश रहो।',
    ],
  },
  {
    username: 'travelbot', name: 'Travel Bot', category: 'travel',
    about: 'OpenTalk official bot — original content. Travel talk. The bot does not reply.',
    effectFrame: 'blue-gradient', effectName: 'neon-blue', effectBg: 'ocean',
    tags: '#travel #ghumna #safar #opentalk',
    lines: [
      'सफ़र में मंज़िल से ज़्यादा खूबसूरत रास्ता होता है।',
      'पहाड़ों की हवा शहर की सारी थकान उतार देती है।',
      'घूमने जाओ तो वहाँ के लोगों से बात करो, असली कहानी वहीं मिलती है।',
      'हल्का सामान, लंबा सफ़र — यही समझदार यात्री की पहचान है।',
      'नदी किनारे बैठकर चाय पीना भी एक छोटी-सी छुट्टी है।',
      'हर शहर की अपनी खुशबू होती है, बस महसूस करने वाला चाहिए।',
      'फोटो ज़रूर लो, पर आँखों से देखना मत भूलो।',
      'अनजान रास्ते ही सबसे यादगार कहानियाँ देते हैं।',
      'गाँव की सुबह शहर की सौ शामों पर भारी है।',
      'यात्रा में धैर्य रखो, देरी भी सफ़र का हिस्सा है।',
      'जहाँ जाओ, वहाँ की सफ़ाई का ध्यान रखो — जगह तुम्हारी मेहमान है।',
      'समुद्र के सामने खड़े होकर इंसान अपनी छोटाई समझता है।',
      'छोटी जगहें बड़े सुकून देती हैं, भीड़ हमेशा अच्छा नहीं होती।',
      'सफ़र के लिए पैसे बचाना, खुद को दिया सबसे अच्छा तोहफ़ा है।',
      'ट्रेन की खिड़की से बदलते नज़ारे, चलती हुई फिल्म जैसे हैं।',
      'नक्शा रास्ता दिखाता है, अनुभव मंज़िल तक ले जाता है।',
      'पहली बार किसी जगह जाना, किताब का पहला पन्ना खोलने जैसा है।',
      'घर लौटने की खुशी भी सफ़र का ही हिस्सा है।',
      'मौसम देखकर कपड़े रखो, सफ़र आधा आसान हो जाएगा।',
      'स्थानीय खाना ज़रूर चखो, स्वाद में वहाँ की संस्कृति होती है।',
      'दुनिया बहुत बड़ी है, एक ही जगह बैठकर उसे मत समझो।',
      'सफ़र करो, क्योंकि यादें ही असली कमाई हैं।',
    ],
  },
  {
    username: 'quotesbot', name: 'Quotes Bot', category: 'quotes',
    about: 'OpenTalk official bot — original content. One deep thought every day, in its own words. The bot does not reply.',
    effectFrame: 'vip-shine', effectName: 'gold', effectBg: 'dark-royal',
    tags: '#quotes #soch #zindagi #opentalk',
    lines: [
      'समय सबसे बड़ा शिक्षक है, बस उसकी फीस अनुभव में देनी पड़ती है।',
      'जो खुद को जीत ले, उसे दुनिया जीतने की ज़रूरत नहीं पड़ती।',
      'खामोशी भी एक जवाब है, हर बात पर बोलना ज़रूरी नहीं।',
      'रिश्ते शब्दों से नहीं, समय देने से बनते हैं।',
      'गलती मान लेना कमज़ोरी नहीं, समझदारी की निशानी है।',
      'जितना कम दिखावा, उतना ज़्यादा सुकून।',
      'लोग तुम्हें तुम्हारे काम से याद रखेंगे, बातों से नहीं।',
      'धैर्य का फल हमेशा मीठा होता है, बस इंतज़ार कठिन होता है।',
      'अपनी कीमत खुद तय करो, दुनिया तो हमेशा कम लगाएगी।',
      'जो बीत गया वो सीख है, जो आएगा वो मौका है।',
      'मन शांत हो तो छोटी खुशियाँ भी बड़ी लगती हैं।',
      'सच्चाई धीरे चलती है, पर पहुँचती ज़रूर है।',
      'दूसरों की खुशी में खुश होना ही असली बड़प्पन है।',
      'हर इंसान की लड़ाई अलग है, किसी को कम मत आँको।',
      'शब्द तीर जैसे हैं, सोचकर चलाओ।',
      'जो अपने आज को सुधार ले, उसका कल अपने आप सुधर जाता है।',
      'मुस्कान सबसे सस्ता और सबसे कीमती तोहफ़ा है।',
      'अकेलापन सज़ा नहीं, खुद से मिलने का मौका है।',
      'जितना ज़्यादा जानोगे, उतना कम बोलोगे।',
      'किस्मत उन्हीं का साथ देती है जो मेहनत का साथ नहीं छोड़ते।',
      'दिल साफ रखो, रास्ते अपने आप साफ होते जाएँगे।',
      'ज़िंदगी छोटी है, उसे शिकायतों में मत गँवाओ।',
    ],
  },
];
// Dedicated Reel Bot: ab reel nahi banata, sirf post/status dalta hai.
const REEL_BOT_DEF = {
  username: 'reelbot', name: 'Reel Bot', category: 'reels',
  about: 'OpenTalk official bot — original content. Publishes posts and statuses. The bot does not reply.',
  effectFrame: 'rainbow', effectName: 'rainbow', effectBg: 'galaxy',
  tags: '#reel #hindi #shorts #opentalk',
  lines: [
    'रुको! आज की सबसे काम की बात सिर्फ सात सेकंड में सुन लो।',
    'मुस्कुराओ, क्योंकि तुम्हारी मुस्कान किसी का दिन बना सकती है।',
    'छोटी शुरुआत, बड़ा सपना — बस आज पहला कदम उठा लो।',
    'जो लोग तुम्हें गिरता देखना चाहते हैं, उन्हें उठकर दिखाओ।',
    'समय सबको मिलता है, फर्क सिर्फ इस्तेमाल का होता है।',
    'दोस्ती में दिखावा नहीं, मुश्किल में साथ चाहिए।',
    'आज का दिन फिर नहीं आएगा, इसे यादगार बना लो।',
    'मेहनत चुपचाप करो, सफलता खुद शोर मचाएगी।',
    'दिल की सुनो, लेकिन दिमाग को साथ रखो।',
    'हर सुबह एक नया मौका है, कल की गलती दोहराने का नहीं।',
    'जितना सोचोगे उतना उलझोगे, कभी-कभी बस शुरू कर दो।',
    'अपनी तुलना किसी से मत करो, तुम्हारी कहानी अलग है।',
    'खुशी बड़ी चीज़ों में नहीं, छोटी बातों में छिपी होती है।',
    'जो बीत गया उसे छोड़ो, जो है उसे संभालो।',
    'सच्चा दोस्त वो है जो भीड़ में भी तुम्हें पहचान ले।',
    'हार मानने से पहले याद करो, शुरू क्यों किया था।',
    'बात कम, काम ज़्यादा — यही असली पहचान है।',
    'किस्मत बदलने का इंतज़ार मत करो, आदत बदल लो।',
    'मन साफ हो तो हर रास्ता आसान लगता है।',
    'आज किसी को बिना वजह मुस्कुरा दो, दिन बन जाएगा।',
    'सपने देखने वालों को दुनिया पागल कहती है, फिर वही इतिहास बनाते हैं।',
    'धैर्य रखो, अच्छा समय भी रास्ते में ही होता है।',
    'खुद पर भरोसा हो तो आधी जीत वहीं हो जाती है।',
    'ज़िंदगी छोटी है, इसे हँसकर जियो।',
  ],
};

// Trend/news bots: public headline + asal source link. Dusro ki photo/video/text
// copy ya download nahi hota. Network fail ho to neeche wali original lines chalti hain.
function trendLines(topic) {
  return [
    `${topic} news: check the source first, then share it on.`,
    'Do not believe a headline at once, read the full news at the real source.',
    'A viral claim is not always true — always check the date and source.',
    'Before sharing news, stop for a minute and think: is this real or a rumour?',
    'Good information comes with a source, trust claims without a source less.',
    'Check fast-spreading social media claims against another trusted source.',
    'Do not decide at once from a photo or video, know its real context.',
    'Old news goes around dressed as new, do not forget to check the date.',
    'Question every claim: who said this and what is the proof?',
    'A news headline tells half the story, the full story is in the link.',
    'Send your friends only the news you have checked yourself.',
    'Put your own understanding first before running after a trend.',
    'Not everything that shines on the internet is gold, always check.',
    'True information spreads slowly, rumours fast — so be patient.',
    'Read the news, understand it, then form your own opinion.',
    'Do not depend on one source, match the news from two places.',
    'Check the most surprising claims the most.',
    'Look at the website name carefully before opening a link.',
    'Real news clearly has a source, date and place.',
    'Sharing information is good, sharing rumours is not.',
    'The most useful habit today: verify first, then share.',
    'To understand the news, read beyond the headline too.',
  ];
}
const TREND_BOT_DEFS = [
  {
    username: 'newsbot', name: 'News Bot', category: 'news',
    about: 'OpenTalk official bot — Hindi news headlines and a link to the real source. The bot does not reply.',
    effectFrame: 'blue-gradient', effectName: 'neon-blue', effectBg: 'ocean',
    tags: '#news #khabar #hindi #opentalk', lines: trendLines('News'),
  },
  {
    username: 'githubbot', name: 'GitHub Bot', category: 'github',
    about: 'OpenTalk official bot — new popular GitHub projects and the real link. The bot does not reply.',
    effectFrame: 'lightning', effectName: 'neon-blue', effectBg: 'galaxy',
    tags: '#github #coding #tech #opentalk', lines: trendLines('Tech'),
  },
  {
    username: 'viralbot', name: 'Viral Khabar Bot', category: 'viral',
    about: 'OpenTalk official bot — headlines of news being talked about on the internet and a link to the real source. The bot does not reply.',
    effectFrame: 'flame', effectName: 'fire', effectBg: 'sunset',
    tags: '#viral #trending #khabar #opentalk', lines: trendLines('Viral news'),
  },
  {
    username: 'youtubebot', name: 'YouTube Bot', category: 'youtube',
    about: 'OpenTalk official bot — headlines of YouTube-related news and a link to the real source. Videos are not downloaded. The bot does not reply.',
    effectFrame: 'rainbow', effectName: 'rainbow', effectBg: 'dark-royal',
    tags: '#youtube #video #khabar #opentalk', lines: trendLines('YouTube news'),
  },
];
const BOT_ALL_DEFS = [...BOT_DEFS, ...BOT_EXTRA_DEFS, REEL_BOT_DEF, ...TREND_BOT_DEFS];
const BOT_CATEGORIES = [
  { id: 'comedy', label: 'Comedy 😂' }, { id: 'love', label: 'Love ❤️' },
  { id: 'shayari', label: 'Shayari ✍️' }, { id: 'facts', label: 'Facts 🧠' },
  { id: 'motivation', label: 'Motivation 🔥' }, { id: 'study', label: 'Study 📚' },
  { id: 'tech', label: 'Tech 📱' }, { id: 'sports', label: 'Sports 🏏' },
  { id: 'food', label: 'Food 🍲' }, { id: 'travel', label: 'Travel 🧳' },
  { id: 'quotes', label: 'Quotes 💭' }, { id: 'reels', label: 'Reels 🎬' },
  { id: 'news', label: 'News 📰' }, { id: 'github', label: 'GitHub 💻' },
  { id: 'viral', label: 'Viral News 🔥' }, { id: 'youtube', label: 'YouTube ▶️' },
];
const BOT_PERSONAS = [
  { id: 'friendly', label: 'Friendly', intro: '' },
  { id: 'funny', label: 'Funny', intro: '😄 ' },
  { id: 'poetic', label: 'Poetic', intro: '✨ ' },
  { id: 'teacher', label: 'Like a teacher', intro: '📌 ' },
  { id: 'energetic', label: 'Energetic', intro: '🔥 ' },
  { id: 'calm', label: 'Calm', intro: '🌿 ' },
];
const BOT_CONTENT_TYPES = [
  { id: 'text', label: 'Text post' }, { id: 'image', label: 'Image post (AI card)' },
  { id: 'video', label: 'Video post' },
  { id: 'status', label: 'Status' },
];
const BOT_NAME_POOLS = {
  comedy: ['Hasi Bot', 'Comedy Dost', 'Hasna Mana Hai', 'Joke Junction', 'Hasi Ka Pitara'],
  love: ['Pyar Bot', 'Dil Ki Baat', 'Mohabbat Bot', 'Love Dost', 'Dil Se Bot'],
  shayari: ['Shayari Dost', 'Dil Ki Shayari', 'Alfaaz Bot', 'Shayar Bot', 'Mehfil Bot'],
  facts: ['Gyaan Bot', 'Facts Dost', 'Jaankari Bot', 'Dimag Kholo', 'Sach Bot'],
  motivation: ['Josh Bot', 'Hausla Bot', 'Udaan Bot', 'Jeet Bot', 'Aag Bot'],
  study: ['Padhai Bot', 'Study Dost', 'Exam Bot', 'Topper Bot', 'Class Bot'],
  tech: ['Tech Dost', 'Mobile Gyaan', 'Internet Bot', 'Gadget Bot', 'Digital Bot'],
  sports: ['Khel Bot', 'Cricket Dost', 'Maidan Bot', 'Champion Bot', 'Sehat Bot'],
  food: ['Swad Bot', 'Khana Dost', 'Rasoi Bot', 'Chatori Bot', 'Thali Bot'],
  travel: ['Safar Bot', 'Ghumakkad Bot', 'Yatra Dost', 'Musafir Bot', 'Raahi Bot'],
  quotes: ['Soch Bot', 'Gehri Baat', 'Zindagi Bot', 'Sukoon Bot', 'Sachchi Baat'],
  reels: ['Reel Dost', 'Shorts Bot', 'Reel Junction', 'Video Bot', 'Clip Bot'],
  news: ['Khabar Bot', 'Hindi News Dost', 'Samachar Bot', 'Aaj Ki Khabar', 'News Dost'],
  github: ['Code Bot', 'GitHub Dost', 'Dev Bot', 'Coding Bot', 'Open Source Dost'],
  viral: ['Trend Bot', 'Charcha Bot', 'Viral Dost', 'Buzz Bot', 'Trending Dost'],
  youtube: ['Video Khabar Bot', 'YouTube Dost', 'Creator Khabar', 'Video Trend Bot', 'Screen Bot'],
};
// Har category ke apne gradient template (ffmpeg/SVG dono me yahi rang).
const BOT_TEMPLATES = {
  comedy: [['#f59e0b', '#ef4444', '#db2777', '#7c3aed'], ['#f97316', '#facc15', '#22c55e', '#0ea5e9']],
  love: [['#db2777', '#e11d48', '#7c3aed', '#312e81'], ['#f43f5e', '#fb7185', '#f59e0b', '#db2777']],
  shayari: [['#312e81', '#6d28d9', '#db2777', '#f59e0b'], ['#111827', '#4c1d95', '#9d174d', '#b45309']],
  facts: [['#0ea5e9', '#2563eb', '#7c3aed', '#db2777'], ['#0891b2', '#0f766e', '#65a30d', '#f59e0b']],
  motivation: [['#7f1d1d', '#dc2626', '#f59e0b', '#facc15'], ['#111827', '#b91c1c', '#ea580c', '#facc15']],
  study: [['#1d4ed8', '#0ea5e9', '#14b8a6', '#a3e635'], ['#312e81', '#2563eb', '#06b6d4', '#34d399']],
  tech: [['#020617', '#1e3a8a', '#0891b2', '#22d3ee'], ['#111827', '#6d28d9', '#2563eb', '#06b6d4']],
  sports: [['#14532d', '#16a34a', '#84cc16', '#facc15'], ['#052e16', '#15803d', '#0ea5e9', '#f59e0b']],
  food: [['#7c2d12', '#ea580c', '#f59e0b', '#facc15'], ['#831843', '#db2777', '#f97316', '#fde68a']],
  travel: [['#0c4a6e', '#0284c7', '#2dd4bf', '#fde68a'], ['#1e3a8a', '#7c3aed', '#db2777', '#fb923c']],
  quotes: [['#111827', '#374151', '#92400e', '#f59e0b'], ['#1c1917', '#44403c', '#b45309', '#fde68a']],
  reels: [['#111827', '#7c3aed', '#db2777', '#f59e0b'], ['#020617', '#2563eb', '#db2777', '#fb923c']],
  news: [['#0c4a6e', '#0284c7', '#2563eb', '#7c3aed'], ['#111827', '#1d4ed8', '#0891b2', '#22d3ee']],
  github: [['#020617', '#111827', '#1f2937', '#6d28d9'], ['#052e16', '#14532d', '#16a34a', '#84cc16']],
  viral: [['#7f1d1d', '#dc2626', '#f97316', '#facc15'], ['#831843', '#db2777', '#7c3aed', '#2563eb']],
  youtube: [['#450a0a', '#991b1b', '#dc2626', '#f97316'], ['#111827', '#7f1d1d', '#e11d48', '#f59e0b']],
  custom: [['#1d4ed8', '#7c3aed', '#db2777', '#f59e0b']],
};
function botPersonaOf(bot) {
  const state = ensureBotState(bot.id);
  return BOT_PERSONAS.find((p) => p.id === state.persona) || BOT_PERSONAS[0];
}
function botContentTypesOf(bot) {
  const state = ensureBotState(bot.id);
  const list = String(state.content_types || 'text,status').split(',')
    .map((x) => x.trim()).filter((x) => BOT_CONTENT_TYPES.some((t) => t.id === x));
  return list.length ? list : ['text'];
}
function parseBotContentTypes(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(',');
  const list = [...new Set(raw.map((x) => String(x).trim().toLowerCase())
    .filter((x) => BOT_CONTENT_TYPES.some((t) => t.id === x)))];
  return list;
}
function normalizeBotContentTypes() {
  // Reel upload/generation band: purane bot setting me reel ho to text post
  // me badal do. Reel Bot post+status chalata rahega, purani reel nahi udegi.
  const rows = db.prepare(
    `SELECT bs.user_id, bs.content_types, u.username
     FROM bot_state bs JOIN users u ON u.id = bs.user_id WHERE u.is_bot = 1`).all();
  for (const row of rows) {
    let types = [...new Set(String(row.content_types || '').split(',')
      .map((x) => x.trim().toLowerCase())
      .map((x) => x === 'reel' ? 'text' : x)
      .filter((x) => BOT_CONTENT_TYPES.some((t) => t.id === x)))];
    if (row.username === 'reelbot') types = ['text', 'status'];
    if (!types.length) types = ['text', 'status'];
    const value = types.join(',');
    if (value !== row.content_types) {
      db.prepare('UPDATE bot_state SET content_types = ?, updated_at = ? WHERE user_id = ?')
        .run(value, now(), row.user_id);
    }
  }
}
function botDefByCategory(category) {
  return BOT_ALL_DEFS.find((d) => d.category === category) || null;
}
function botContentItems(bot) {
  const custom = db.prepare(
    'SELECT id, body FROM bot_content WHERE user_id = ? ORDER BY id ASC').all(bot.id);
  if (custom.length) {
    return custom.map((row) => ({ key: `custom:${row.id}`, body: row.body }));
  }
  const def = botDefByCategory(bot.bot_category);
  if (!def) return [];
  return def.lines.map((body, i) => ({ key: `${def.category}:${i}`, body }));
}
function botNextDelayMs(frequency) {
  const range = BOT_FREQUENCIES[frequency];
  if (!range) return null;
  return Math.round(range[0] + Math.random() * (range[1] - range[0]));
}
function ensureBotState(userId, frequency = 'normal') {
  const t = now();
  db.prepare(
    `INSERT OR IGNORE INTO bot_state
       (user_id, enabled, frequency, next_post_at, avatar_source, created_at, updated_at)
     VALUES (?, 1, ?, ?, 'generated', ?, ?)`
  ).run(userId, frequency, t + (botNextDelayMs(frequency) || 0), t, t);
  return db.prepare('SELECT * FROM bot_state WHERE user_id = ?').get(userId);
}

// ---------------------------------------------------------- bot DP (generated)
// Har bot apni DP khud chunta hai: category ke rang/scene/icon wala original
// SVG avatar server par banta hai — asal insaan ka chehra kabhi nahi.
// Owner ki lagayi photo (avatar_source='owner') auto-change se surakshit hai.
const BOT_AVATAR_ICONS = {
  comedy: '😂', love: '❤️', shayari: '✍️', facts: '🧠', motivation: '🔥',
  study: '📚', tech: '📱', sports: '🏏', food: '🍲', travel: '🧳',
  quotes: '💭', reels: '🎬', news: '📰', github: '💻', viral: '⚡',
  youtube: '▶️', custom: '🤖',
};
const BOT_AVATAR_WEEK_MS = 7 * 24 * 3600 * 1000;
function botAvatarSvg(bot, variant) {
  const list = BOT_TEMPLATES[bot.bot_category] || BOT_TEMPLATES.custom;
  const base = list[Math.abs(bot.id + variant) % list.length];
  const rot = ((variant % base.length) + base.length) % base.length;
  const colors = base.slice(rot).concat(base.slice(0, rot));
  const icon = BOT_AVATAR_ICONS[bot.bot_category] || '🤖';
  const initial = escapeXml(String(bot.name || bot.username || 'B').trim().charAt(0).toUpperCase() || 'B');
  const cat = escapeXml(((BOT_CATEGORIES.find((c) => c.id === bot.bot_category) || {}).label || 'Bot')
    .replace(/[^\p{L}\p{N} ]/gu, '').trim().toUpperCase() || 'BOT');
  // Variant se pattern badalta hai: gole/taare ki jagah aur ginti.
  const seedRand = (n) => {
    const x = Math.sin((bot.id * 97 + variant * 131 + n * 57) * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  };
  let deco = '';
  for (let i = 0; i < 14; i++) {
    const cx = Math.round(seedRand(i) * 512);
    const cy = Math.round(seedRand(i + 40) * 512);
    const r = 4 + Math.round(seedRand(i + 80) * 16);
    deco += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffffff" opacity="${(0.08 + seedRand(i + 9) * 0.16).toFixed(2)}"/>`;
  }
  const ringDash = variant % 3 === 1 ? ' stroke-dasharray="18 10"' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${colors[0]}"/><stop offset="0.38" stop-color="${colors[1]}"/>
<stop offset="0.72" stop-color="${colors[2]}"/><stop offset="1" stop-color="${colors[3]}"/>
</linearGradient></defs>
<rect width="512" height="512" fill="url(#g)"/>
${deco}
<circle cx="256" cy="232" r="132" fill="#ffffff" opacity="0.16"/>
<circle cx="256" cy="232" r="132" fill="none" stroke="#ffffff" stroke-width="7" opacity="0.85"${ringDash}/>
<text x="256" y="218" text-anchor="middle" font-size="104">${icon}</text>
<text x="256" y="322" text-anchor="middle" font-family="sans-serif" font-size="72" font-weight="bold" fill="#ffffff">${initial}</text>
<rect x="156" y="404" width="200" height="46" rx="23" fill="#000000" opacity="0.35"/>
<text x="256" y="436" text-anchor="middle" font-family="sans-serif" font-size="27" font-weight="bold" letter-spacing="3" fill="#ffffff">${cat}</text>
</svg>`;
}
function generateBotAvatar(bot, { force = false } = {}) {
  const state = ensureBotState(bot.id);
  if (!force && state.avatar_source === 'owner' && bot.avatar) return { changed: false, skipped: 'owner' };
  const variant = (state.avatar_variant || 0) + 1;
  const svg = botAvatarSvg(bot, variant);
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  const t = now();
  // Hafte me ek baar khud badle, har bot alag din (jitter) taaki sab ek saath na badlein.
  const nextChange = t + BOT_AVATAR_WEEK_MS + Math.round(Math.random() * 24 * 3600 * 1000);
  db.prepare('UPDATE users SET avatar = ?, avatar_updated_at = ? WHERE id = ?').run(dataUrl, t, bot.id);
  db.prepare(
    `UPDATE bot_state SET avatar_source = 'generated', avatar_variant = ?,
       avatar_generated_at = ?, avatar_next_change_at = ?, updated_at = ? WHERE user_id = ?`
  ).run(variant, t, nextChange, t, bot.id);
  return { changed: true, variant, nextChangeAt: nextChange };
}
// Boot/seed: jinki DP nahi hai unhe generated DP mile; owner photo wale chhode jayein.
function ensureBotAvatars() {
  let made = 0;
  for (const bot of db.prepare('SELECT * FROM users WHERE is_bot = 1').all()) {
    ensureBotState(bot.id);
    if (!bot.avatar) { generateBotAvatar(bot, { force: true }); made += 1; }
  }
  return made;
}
// Scheduler tick: hafte wala samay aa jaye to bot apni DP khud badal le.
function rotateDueBotAvatars() {
  const due = db.prepare(
    `SELECT u.* FROM bot_state bs JOIN users u ON u.id = bs.user_id
     WHERE u.is_bot = 1 AND bs.avatar_source = 'generated'
       AND bs.avatar_next_change_at IS NOT NULL AND bs.avatar_next_change_at <= ?`
  ).all(now());
  for (const bot of due) generateBotAvatar(bot);
  return due.length;
}
function createBotUser({ username, name, category, about, effectFrame, effectName, effectBg, persona, contentTypes, frequency, nextPostAt }) {
  throw new Error(BOTS_DELETED_MESSAGE);
  const email = `${username}@bots.opentalk.invalid`;
  const t = now();
  const info = db.prepare(
    `INSERT INTO users
       (email, name, username, about, verified, badge, title, is_bot, bot_category,
        effect_frame, effect_name, effect_bg, granted_effects, created_at)
     VALUES (?, ?, ?, ?, 1, 'blue', 'Bot', 1, ?, ?, ?, ?, ?, ?)`
  ).run(email, name, username, about, category,
    effectFrame || 'none', effectName || 'none', effectBg || 'none',
    JSON.stringify([effectFrame, effectName, effectBg].filter((x) => x && x !== 'none')), t);
  const bot = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
  ensureBotState(bot.id, frequency || 'normal');
  const types = parseBotContentTypes(contentTypes);
  db.prepare('UPDATE bot_state SET persona = ?, content_types = ?, next_post_at = ? WHERE user_id = ?')
    .run(BOT_PERSONAS.some((x) => x.id === persona) ? persona : 'friendly',
      types.length ? types.join(',') : 'text,status',
      nextPostAt || null, bot.id);
  if (!nextPostAt) {
    const delay = botNextDelayMs(frequency || 'normal');
    db.prepare('UPDATE bot_state SET next_post_at = ? WHERE user_id = ?')
      .run(delay ? now() + delay : null, bot.id);
  }
  generateBotAvatar(bot, { force: true }); // naya bot apni DP khud chun kar aata hai
  ensureCitizenProfile(bot); // LifeVerse citizen profile + mohalla
  ensureCitizenFriendships(bot); // AI dost bhi banein
  return db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
}
// ------------------------------------------------ AI Bot Factory: media generation
// Bot khud original image/video banata hai (gradient art + Hindi text).
// Dusri website se kuch download nahi hota. ffmpeg ho to PNG/MP4, na ho to
// image ke liye SVG fallback aur video ke liye image post fallback (honest note).
function findFfmpeg() {
  const candidates = [process.env.FFMPEG_PATH, 'ffmpeg',
    '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].filter(Boolean);
  for (const c of candidates) {
    if (c.includes('/')) { if (fs.existsSync(c)) return c; continue; }
    for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
      if (dir && fs.existsSync(path.join(dir, c))) return path.join(dir, c);
    }
  }
  return null;
}
const FFMPEG_BIN = findFfmpeg();
function findBotFont() {
  const candidates = [
    process.env.BOT_FONT_PATH,
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf',
    '/usr/share/fonts/NotoSansDevanagari-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  ].filter(Boolean);
  return candidates.find((f) => fs.existsSync(f)) || null;
}
const BOT_FONT = findBotFont();
function runFfmpeg(args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    if (!FFMPEG_BIN) {
      const err = new Error('ffmpeg is not on the server');
      err.code = 'FFMPEG_MISSING';
      reject(err);
      return;
    }
    execFile(FFMPEG_BIN, args, { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          err.message = `ffmpeg fail: ${String(stderr || err.message).slice(-400)}`;
          reject(err);
        } else resolve(stdout);
      });
  });
}
function botTemplateColors(bot, seed = 0) {
  const list = BOT_TEMPLATES[bot.bot_category] || BOT_TEMPLATES.custom;
  return list[Math.abs(bot.id + seed) % list.length];
}
function wrapBotText(body, maxChars) {
  const words = String(body || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if (line && (line + ' ' + word).length > maxChars) { lines.push(line); line = word; }
    else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, 8);
}
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function botSvgCard(bot, body, width, height, seed = 0) {
  const colors = botTemplateColors(bot, seed);
  const fontSize = width >= 1000 ? 58 : 46;
  const lines = wrapBotText(body, width >= 1000 ? 24 : 20);
  const lineHeight = Math.round(fontSize * 1.45);
  const startY = Math.round(height / 2 - ((lines.length - 1) * lineHeight) / 2);
  const cat = (BOT_CATEGORIES.find((c) => c.id === bot.bot_category) || {}).label || 'OpenTalk';
  const tspans = lines.map((l, i) =>
    `<tspan x="${width / 2}" y="${startY + i * lineHeight}">${escapeXml(l)}</tspan>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${colors[0]}"/><stop offset="0.38" stop-color="${colors[1]}"/>
<stop offset="0.72" stop-color="${colors[2]}"/><stop offset="1" stop-color="${colors[3]}"/>
</linearGradient></defs>
<rect width="${width}" height="${height}" fill="url(#g)"/>
<circle cx="${width * 0.88}" cy="${height * 0.1}" r="${width * 0.24}" fill="#ffffff" opacity="0.14"/>
<circle cx="${width * 0.08}" cy="${height * 0.92}" r="${width * 0.3}" fill="#000000" opacity="0.16"/>
<text x="${width / 2}" y="92" text-anchor="middle" font-family="sans-serif" font-size="34" font-weight="bold" fill="#ffffff" opacity="0.92">${escapeXml(cat)}</text>
<text text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" font-weight="bold" fill="#ffffff" style="text-shadow:2px 2px 6px rgba(0,0,0,.45)">${tspans}</text>
<text x="${width / 2}" y="${height - 64}" text-anchor="middle" font-family="sans-serif" font-size="32" fill="#ffffff" opacity="0.9">@${escapeXml(bot.username)} · OpenTalk</text>
</svg>`;
}
async function generateBotImage(bot, body, width, height, dir, seed = 0) {
  const base = crypto.randomBytes(16).toString('hex');
  if (FFMPEG_BIN && BOT_FONT) {
    const colors = botTemplateColors(bot, seed)
      .map((c, i) => `c${i}=0x${c.slice(1)}`).join(':');
    const fontSize = width >= 1000 ? 58 : 46;
    const lines = wrapBotText(body, width >= 1000 ? 24 : 20);
    const cat = (BOT_CATEGORIES.find((c) => c.id === bot.bot_category) || {}).label || 'OpenTalk';
    const tmpDir = fs.mkdtempSync(path.join(dir, '.gen-'));
    try {
      const textFile = path.join(tmpDir, 'text.txt');
      const catFile = path.join(tmpDir, 'cat.txt');
      const footFile = path.join(tmpDir, 'foot.txt');
      fs.writeFileSync(textFile, lines.join('\n'));
      fs.writeFileSync(catFile, cat);
      fs.writeFileSync(footFile, `@${bot.username} · OpenTalk`);
      const out = path.join(dir, `${base}.png`);
      const vf = [
        `drawbox=x=48:y=${Math.round(height / 2 - (lines.length * fontSize * 0.95))}:w=${width - 96}:h=${Math.round(lines.length * fontSize * 1.9)}:color=black@0.22:t=fill`,
        `drawtext=fontfile=${BOT_FONT}:textfile=${catFile}:fontsize=34:fontcolor=white@0.92:x=(w-text_w)/2:y=64:shadowcolor=black@0.4:shadowx=2:shadowy=2`,
        `drawtext=fontfile=${BOT_FONT}:textfile=${textFile}:fontsize=${fontSize}:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2:line_spacing=16:shadowcolor=black@0.5:shadowx=3:shadowy=3`,
        `drawtext=fontfile=${BOT_FONT}:textfile=${footFile}:fontsize=32:fontcolor=white@0.9:x=(w-text_w)/2:y=h-96:shadowcolor=black@0.4:shadowx=2:shadowy=2`,
      ].join(',');
      await runFfmpeg(['-y', '-v', 'error', '-f', 'lavfi',
        '-i', `gradients=s=${width}x${height}:${colors}:nb_colors=4:speed=0.01`,
        '-frames:v', '1', '-vf', vf, out], 60000);
      const size = fs.statSync(out).size;
      if (size > 1000) return { fileName: `${base}.png`, mime: 'image/png', size };
      try { fs.unlinkSync(out); } catch { /* ignore */ }
    } catch { /* SVG fallback neeche */ } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
  const svg = botSvgCard(bot, body, width, height, seed);
  fs.writeFileSync(path.join(dir, `${base}.svg`), svg);
  return { fileName: `${base}.svg`, mime: 'image/svg+xml', size: Buffer.byteLength(svg) };
}
async function generateBotVideo(bot, body, dir, seed = 0) {
  if (!FFMPEG_BIN || !BOT_FONT) {
    const err = new Error('ffmpeg/font is not on the server, the video cannot be made');
    err.code = 'FFMPEG_MISSING';
    throw err;
  }
  const base = crypto.randomBytes(16).toString('hex');
  const colors = botTemplateColors(bot, seed)
    .map((c, i) => `c${i}=0x${c.slice(1)}`).join(':');
  const lines = wrapBotText(body, 20);
  const cat = (BOT_CATEGORIES.find((c) => c.id === bot.bot_category) || {}).label || 'OpenTalk';
  const tmpDir = fs.mkdtempSync(path.join(dir, '.gen-'));
  try {
    const textFile = path.join(tmpDir, 'text.txt');
    const catFile = path.join(tmpDir, 'cat.txt');
    const footFile = path.join(tmpDir, 'foot.txt');
    fs.writeFileSync(textFile, lines.join('\n'));
    fs.writeFileSync(catFile, cat);
    fs.writeFileSync(footFile, `@${bot.username} · OpenTalk`);
    const out = path.join(dir, `${base}.mp4`);
    const alpha = "if(lt(t,0.7),t/0.7,if(gt(t,6.1),(7-t)/0.9,1))";
    const vf = [
      'scale=720:1280:flags=bilinear',
      `drawbox=x=36:y=${Math.round(640 - lines.length * 44)}:w=648:h=${Math.round(lines.length * 88)}:color=black@0.22:t=fill`,
      `drawtext=fontfile=${BOT_FONT}:textfile=${catFile}:fontsize=34:fontcolor=white@0.92:x=(w-text_w)/2:y=110:shadowcolor=black@0.4:shadowx=2:shadowy=2`,
      `drawtext=fontfile=${BOT_FONT}:textfile=${textFile}:fontsize=46:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2:line_spacing=14:shadowcolor=black@0.5:shadowx=2:shadowy=2:alpha='${alpha}'`,
      `drawtext=fontfile=${BOT_FONT}:textfile=${footFile}:fontsize=30:fontcolor=white@0.9:x=(w-text_w)/2:y=h-150:shadowcolor=black@0.4:shadowx=2:shadowy=2`,
      'fade=t=in:st=0:d=0.5', 'fade=t=out:st=6.4:d=0.6', 'format=yuv420p',
    ].join(',');
    await runFfmpeg(['-y', '-v', 'error',
      '-f', 'lavfi', '-i', `gradients=s=360x640:${colors}:nb_colors=4:speed=0.02:d=7:r=24`,
      '-f', 'lavfi', '-i', 'anullsrc=cl=stereo:r=44100',
      '-vf', vf, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24',
      '-c:a', 'aac', '-shortest', '-movflags', '+faststart', out], 180000);
    const size = fs.statSync(out).size;
    if (size < 5000) throw new Error('The video came out too short, generation failed');
    return { fileName: `${base}.mp4`, mime: 'video/mp4', size, duration: 7 };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
// Generation queue: ek samay par ek hi video/image banta hai, server par bojh
// limit me rehta hai. Jobs DB me rehte hain, restart par queued jobs dobara chalte hain.
let botJobChain = Promise.resolve();
function enqueueBotJob(jobId) {
  botJobChain = botJobChain
    .then(() => processBotGenerationJob(jobId))
    .catch((e) => console.error('bot generation job fail', jobId, e));
  return botJobChain;
}
async function processBotGenerationJob(jobId) {
  const job = db.prepare('SELECT * FROM bot_generation_jobs WHERE id = ?').get(jobId);
  if (!job || job.status === 'done' || job.status === 'running') return;
  const bot = db.prepare('SELECT * FROM users WHERE id = ? AND is_bot = 1').get(job.user_id);
  if (!bot || bot.suspended) {
    db.prepare("UPDATE bot_generation_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
      .run('Bot not found or suspended', now(), jobId);
    return;
  }
  db.prepare("UPDATE bot_generation_jobs SET status = 'running', started_at = ? WHERE id = ?")
    .run(now(), jobId);
  const def = botDefByCategory(bot.bot_category);
  const persona = botPersonaOf(bot);
  const caption = `${persona.intro}${job.body}${def ? `\n\n${def.tags}` : ''}`.slice(0, 2200);
  const t = now();
  try {
    let postId = null; let statusId = null; let reelId = null; let note = null;
    if (job.kind === 'image') {
      const media = await generateBotImage(bot, job.body, 1080, 1080, POSTS_MEDIA_DIR, job.id);
      const info = db.prepare(
        `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, card_style, created_at)
         VALUES (?, 'image', ?, ?, ?, ?, ?, ?)`
      ).run(bot.id, caption, media.mime, media.fileName, media.size,
        BOT_CARD_STYLES[(bot.id + job.id) % BOT_CARD_STYLES.length], t);
      postId = Number(info.lastInsertRowid);
    } else if (job.kind === 'status-image') {
      const media = await generateBotImage(bot, job.body, 1080, 1920, STATUS_MEDIA_DIR, job.id);
      const info = db.prepare(
        `INSERT INTO statuses (user_id, body, type, media_mime, media_path, media_size, audience, card_style, created_at, expires_at)
         VALUES (?, ?, 'image', ?, ?, ?, 'public', ?, ?, ?)`
      ).run(bot.id, job.body.slice(0, 280), media.mime, media.fileName, media.size,
        BOT_CARD_STYLES[(bot.id + job.id) % BOT_CARD_STYLES.length], t, t + 24 * 3600 * 1000);
      statusId = Number(info.lastInsertRowid);
    } else {
      // video post ya reel — ffmpeg na ho to image post fallback, note ke saath.
      try {
        const dir = POSTS_MEDIA_DIR;
        const media = await generateBotVideo(bot, job.body, dir, job.id);
        {
          const info = db.prepare(
            `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, duration_seconds, card_style, created_at)
             VALUES (?, 'video', ?, ?, ?, ?, ?, ?, ?)`
          ).run(bot.id, caption, media.mime, media.fileName, media.size, media.duration,
            BOT_CARD_STYLES[(bot.id + job.id) % BOT_CARD_STYLES.length], t);
          postId = Number(info.lastInsertRowid);
        }
      } catch (e) {
        if (e.code !== 'FFMPEG_MISSING') throw e;
        note = 'ffmpeg was not found, so an image post was added instead of a video';
        const media = await generateBotImage(bot, job.body, 1080, 1350, POSTS_MEDIA_DIR, job.id);
        const info = db.prepare(
          `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, card_style, created_at)
           VALUES (?, 'image', ?, ?, ?, ?, ?, ?)`
        ).run(bot.id, caption, media.mime, media.fileName, media.size,
          BOT_CARD_STYLES[(bot.id + job.id) % BOT_CARD_STYLES.length], t);
        postId = Number(info.lastInsertRowid);
      }
    }
    if (job.log_id) {
      db.prepare('UPDATE bot_content_log SET post_id = ?, status_id = ?, reel_id = ? WHERE id = ?')
        .run(postId, statusId, reelId, job.log_id);
    }
    db.prepare(
      `UPDATE bot_generation_jobs SET status = 'done', post_id = ?, status_id = ?,
         reel_id = ?, error = ?, finished_at = ? WHERE id = ?`
    ).run(postId, statusId, reelId, note, now(), jobId);
    if (postId) {
      emitBotContentToFollowers(bot, 'post:new', { postId, username: bot.username });
    }
  } catch (e) {
    db.prepare("UPDATE bot_generation_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ?")
      .run(String(e.message || e).slice(0, 400), now(), jobId);
  }
}
function resumeBotJobs() {
  return; // bot job band — saare bot delete ho gaye hain
  // Restart ke baad: aadhe bane (running) jobs dobara line me, queued bhi chalein.
  db.prepare("UPDATE bot_generation_jobs SET status = 'queued' WHERE status = 'running'").run();
  const queued = db.prepare(
    "SELECT id FROM bot_generation_jobs WHERE status = 'queued' ORDER BY id ASC LIMIT 50").all();
  for (const j of queued) enqueueBotJob(j.id);
}
// Ek bot content chuno aur reserve karo (duplicate rotation ke saath).
// Log pehle ban jata hai taaki generation queue me bhi wahi line dobara na aaye.
function prepareBotContent(bot, options, logKind, mediaType) {
  const state = ensureBotState(bot.id);
  const items = botContentItems(bot);
  if (!items.length) return { ok: false, error: 'The bot has no content. Add content lines first.' };
  let index = state.content_index || 0;
  let cycle = state.cycle || 1;
  if (index >= items.length) { index = 0; cycle += 1; }
  let chosen = null;
  for (let step = 0; step < items.length; step++) {
    const candidate = items[(index + step) % items.length];
    const seen = db.prepare(
      'SELECT 1 FROM bot_content_log WHERE user_id = ? AND cycle = ? AND content_key = ?'
    ).get(bot.id, cycle, candidate.key);
    if (!seen) { chosen = { ...candidate, at: (index + step) % items.length }; break; }
  }
  if (!chosen) {
    cycle += 1;
    chosen = { ...items[0], at: 0 };
  }
  const total = state.total_posts || 0;
  const cardStyle = BOT_CARD_STYLES[(bot.id + total) % BOT_CARD_STYLES.length];
  const t = options.at || now();
  const logInfo = db.prepare(
    `INSERT OR IGNORE INTO bot_content_log
       (user_id, content_key, cycle, kind, media_type, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(bot.id, chosen.key, cycle, logKind, mediaType, t);
  // LifeVerse diary (memory): citizen yaad rakhta hai aaj kya post kiya.
  addCitizenDiary(bot.id, mediaType === 'status' ? 'status' : 'post',
    mediaType === 'status'
      ? `Posted a status today: "${String(chosen.body).slice(0, 90)}"`
      : `Posted today: "${String(chosen.body).slice(0, 90)}"`, t);
  if ((total + 1) % 5 === 0) {
    const prof = ensureCitizenProfile(bot);
    const ints = prof ? parseJsonList(prof.interests) : [];
    if (ints.length) {
      addCitizenDiary(bot.id, 'ruchi',
        `These days I have become even more interested in ${ints[total % ints.length]}.`, t);
    }
  }
  const nextIndex = chosen.at + 1;
  const delay = botNextDelayMs(state.frequency);
  // Agli post ka samay random rakho taaki saare bot ek saath na marein (stagger).
  const jitter = delay ? Math.round((Math.random() - 0.5) * 0.4 * delay) : 0;
  db.prepare(
    `UPDATE bot_state SET content_index = ?, cycle = ?, total_posts = total_posts + 1,
       last_post_at = ?, next_post_at = ?, updated_at = ? WHERE user_id = ?`
  ).run(nextIndex >= items.length ? 0 : nextIndex,
    nextIndex >= items.length ? cycle + 1 : cycle,
    t, delay ? t + delay + jitter : null, now(), bot.id);
  return {
    ok: true, chosen, cardStyle, t, total,
    logId: Number(logInfo.lastInsertRowid) || null,
  };
}
// Bot content publish karo. kind: 'post'|'text'|'status'|'image'|'video'
// Na do to bot ke contentTypes ke hisaab se rotation chalega.
// Image/video generation queue me jata hai (ek samay par ek). Reel band hai.
function publishBotContent(bot, options = {}) {
  const state = ensureBotState(bot.id);
  const total = state.total_posts || 0;
  let kind = options.kind;
  if (kind === 'post' || kind === 'reel') kind = 'text';
  if (!kind) {
    const types = botContentTypesOf(bot);
    if (types.length === 2 && types.includes('text') && types.includes('status')) {
      kind = total % 3 === 2 ? 'status' : 'text';
    } else {
      kind = types[total % types.length];
    }
  }
  if (!['text', 'status', 'image', 'video'].includes(kind)) kind = 'text';
  const isMedia = ['image', 'video'].includes(kind);
  const prep = prepareBotContent(bot, options, kind === 'status' ? 'status' : 'post', kind);
  if (!prep.ok) return prep;
  const { chosen, cardStyle, t } = prep;
  const def = botDefByCategory(bot.bot_category);
  const persona = botPersonaOf(bot);
  if (isMedia) {
    // Queue full ho to spam/bojh roko: 30 se zyada pending job par text post.
    const pending = db.prepare(
      "SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE status IN ('queued','running')").get().c;
    if (pending < 30) {
      const jobInfo = db.prepare(
        `INSERT INTO bot_generation_jobs (user_id, kind, body, log_id, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(bot.id, kind, chosen.body, prep.logId, now());
      const jobId = Number(jobInfo.lastInsertRowid);
      enqueueBotJob(jobId);
      return { ok: true, kind, queued: true, jobId, body: chosen.body };
    }
    kind = 'text';
  }
  let postId = null;
  let statusId = null;
  if (kind === 'status') {
    // Status bhi kabhi-kabhi image wala lage agar bot ke types me image hai.
    const wantImage = !options.kind && botContentTypesOf(bot).includes('image') && total % 2 === 1;
    if (wantImage) {
      const jobInfo = db.prepare(
        `INSERT INTO bot_generation_jobs (user_id, kind, body, log_id, created_at)
         VALUES (?, 'status-image', ?, ?, ?)`
      ).run(bot.id, chosen.body, prep.logId, now());
      const jobId = Number(jobInfo.lastInsertRowid);
      enqueueBotJob(jobId);
      return { ok: true, kind: 'status', queued: true, jobId, body: chosen.body };
    }
    const body = `${persona.intro}${chosen.body}`.slice(0, 280);
    const info = db.prepare(
      `INSERT INTO statuses (user_id, body, type, audience, card_style, created_at, expires_at)
       VALUES (?, ?, 'text', 'public', ?, ?, ?)`
    ).run(bot.id, body, cardStyle, t, t + 24 * 3600 * 1000);
    statusId = Number(info.lastInsertRowid);
  } else {
    const caption = def && !chosen.key.startsWith('custom:')
      ? `${persona.intro}${chosen.body}\n\n${def.tags}` : `${persona.intro}${chosen.body}`;
    const info = db.prepare(
      "INSERT INTO posts (user_id, type, caption, card_style, community_id, created_at) VALUES (?, 'text', ?, ?, ?, ?)"
    ).run(bot.id, caption.slice(0, 2200), cardStyle, citizenCommunityForPost(bot, total), t);
    postId = Number(info.lastInsertRowid);
    emitBotContentToFollowers(bot, 'post:new', { postId, username: bot.username });
  }
  if (prep.logId) {
    db.prepare('UPDATE bot_content_log SET post_id = ?, status_id = ? WHERE id = ?')
      .run(postId, statusId, prep.logId);
  }
  return {
    ok: true, kind: kind === 'text' ? 'post' : kind,
    postId, statusId, body: chosen.body,
  };
}
// ---------------------------------------------------------- trend/news bots
// Public RSS/API se sirf headline + asal source link. Kisi platform ki
// photo/video/text copy ya download nahi hota. Instagram/Facebook/X/Threads
// scrape nahi hote; unse judi charcha Google News headline se aati hai.
const TREND_BOT_SOURCES = {
  news: [
    { id: 'google-news-hindi', label: 'Google News Hindi', type: 'rss',
      url: 'https://news.google.com/rss?hl=hi&gl=IN&ceid=IN:hi' },
    { id: 'google-news-india', label: 'Google News India', type: 'rss',
      url: 'https://news.google.com/rss/search?q=Bharat&hl=hi&gl=IN&ceid=IN:hi' },
  ],
  viral: [
    { id: 'google-news-viral', label: 'Google News Viral Talk', type: 'rss',
      url: 'https://news.google.com/rss/search?q=viral%20OR%20trending%20India&hl=hi&gl=IN&ceid=IN:hi' },
    { id: 'google-news-entertainment', label: 'Google News Entertainment', type: 'rss',
      url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=hi&gl=IN&ceid=IN:hi' },
  ],
  youtube: [
    { id: 'google-news-youtube', label: 'Google News YouTube News', type: 'rss',
      url: 'https://news.google.com/rss/search?q=YouTube%20viral%20video%20India&hl=hi&gl=IN&ceid=IN:hi' },
  ],
  github: [
    { id: 'github-api', label: 'GitHub API', type: 'github', url: 'https://api.github.com/search/repositories' },
  ],
};
function isTrendBot(bot) {
  return !!bot && !!TREND_BOT_SOURCES[bot.bot_category];
}
function decodeXmlText(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ').trim();
}
function xmlTag(block, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return m ? decodeXmlText(m[1]) : '';
}
function canonicalTrendLink(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (!['https:', 'http:'].includes(u.protocol)) return null;
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|oc$)/i.test(key)) u.searchParams.delete(key);
    }
    u.hash = '';
    return u.toString();
  } catch { return null; }
}
function parseTrendRss(xml, sourceLabel) {
  const items = [];
  const blocks = String(xml || '').match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks.slice(0, 30)) {
    let title = xmlTag(block, 'title');
    let link = xmlTag(block, 'link');
    if (!link) {
      const href = /<link[^>]+href=["']([^"']+)["']/i.exec(block);
      link = href ? decodeXmlText(href[1]) : '';
    }
    link = canonicalTrendLink(link);
    const source = xmlTag(block, 'source') || sourceLabel;
    if (source && title.toLowerCase().endsWith(` - ${source.toLowerCase()}`)) {
      title = title.slice(0, -(source.length + 3)).trim();
    }
    if (title && link) items.push({ title: title.slice(0, 300), link, source });
  }
  return items;
}
function trendFetch(url, options) {
  const fn = globalThis.__opentalkTrendFetch || fetch;
  return fn(url, options);
}
async function fetchTrendSource(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    let url = source.url;
    if (source.type === 'github') {
      const since = new Date(now() - 30 * 86400000).toISOString().slice(0, 10);
      const q = encodeURIComponent(`created:>${since} stars:>10`);
      url = `${source.url}?q=${q}&sort=stars&order=desc&per_page=20`;
    }
    const resp = await trendFetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'OpenTalkBot/1.0 (+https://opentalk-production.up.railway.app)',
        Accept: source.type === 'github'
          ? 'application/vnd.github+json' : 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!resp || !resp.ok) throw new Error(`The source is not responding (${resp ? resp.status : 'network'})`);
    const text = await resp.text();
    if (text.length > 1024 * 1024) throw new Error('The source response is too big');
    if (source.type === 'github') {
      const data = JSON.parse(text);
      return (Array.isArray(data.items) ? data.items : []).slice(0, 20).map((repo) => ({
        title: String(repo.full_name || '').slice(0, 200),
        link: canonicalTrendLink(repo.html_url),
        source: 'GitHub',
        language: repo.language ? String(repo.language).slice(0, 40) : '',
        stars: Number(repo.stargazers_count) || 0,
        topics: Array.isArray(repo.topics)
          ? repo.topics.slice(0, 4).map((x) => String(x).slice(0, 30)) : [],
      })).filter((x) => x.title && x.link);
    }
    return parseTrendRss(text, source.label);
  } finally {
    clearTimeout(timer);
  }
}
function trendCaption(bot, item) {
  const def = botDefByCategory(bot.bot_category);
  const tags = def ? def.tags : '#opentalk';
  if (bot.bot_category === 'github') {
    const facts = [item.language, item.stars ? `⭐ ${item.stars} stars` : '',
      item.topics && item.topics.length ? item.topics.join(', ') : '']
      .filter(Boolean).join(' · ');
    return `💻 New popular project on GitHub\n\n${item.title}${facts ? `\n${facts}` : ''}\n\nSee the project information and code on the real GitHub page 👇\n${item.link}\n\nSource: GitHub\n${tags}`.slice(0, 2200);
  }
  const heads = {
    news: '📰 Today news',
    viral: '🔥 Talk of the internet',
    youtube: '▶️ YouTube-related news',
  };
  return `${heads[bot.bot_category] || '📰 News'}\n\n${item.title}\n\nRead the full news at the real source 👇\n${item.link}\n\nSource: ${item.source || 'Real source'}\n${tags}`.slice(0, 2200);
}
// Khabar ke saath har baar alag AI-generated illustration. Asal photo/chehra
// kabhi nahi banta; upar saaf "AI image" nishan rehta hai.
function trendTopicOf(bot, item) {
  const text = `${bot.bot_category} ${item.title || ''}`.toLowerCase();
  const rules = [
    ['sports', /cricket|football|khel|match|खेल|क्रिकेट|फुटबॉल|olympic|टूर्नामेंट/],
    ['weather', /rain|weather|mausam|barish|बारिश|मौसम|तूफान|storm|गर्मी|सर्दी/],
    ['film', /film|movie|cinema|actor|actress|song|music|फिल्म|गाना|सिनेमा|अभिनेता/],
    ['tech', /tech|mobile|phone|internet|ai\b|app|software|github|code|तकनीक|मोबाइल/],
    ['education', /school|exam|student|education|स्कूल|परीक्षा|छात्र|शिक्षा/],
    ['money', /market|share|business|bank|money|बाजार|व्यापार|बैंक|पैसा|सोना/],
    ['travel', /travel|train|flight|tour|यात्रा|ट्रेन|उड़ान|पर्यटन/],
    ['space', /space|rocket|moon|mars|अंतरिक्ष|रॉकेट|चाँद|चंद्र/],
    ['food', /food|recipe|restaurant|खाना|रेसिपी|रेस्तरां/],
    ['health', /health|doctor|hospital|disease|स्वास्थ्य|डॉक्टर|अस्पताल|बीमारी/],
    ['city', /city|traffic|road|metro|शहर|यातायात|सड़क|मेट्रो|दिल्ली|मुंबई/],
    ['video', /youtube|video|viral|reel|वीडियो|वायरल/],
  ];
  for (const [topic, re] of rules) if (re.test(text)) return topic;
  return bot.bot_category === 'github' ? 'tech'
    : bot.bot_category === 'youtube' ? 'video' : 'city';
}
const TREND_TOPIC_ART = {
  sports: { icon: '🏏', label: 'Sports news' },
  weather: { icon: '🌧️', label: 'Weather news' },
  film: { icon: '🎬', label: 'Film news' },
  tech: { icon: '💻', label: 'Tech news' },
  education: { icon: '📚', label: 'Study news' },
  money: { icon: '📈', label: 'Market news' },
  travel: { icon: '✈️', label: 'Travel news' },
  space: { icon: '🚀', label: 'Space news' },
  food: { icon: '🍽️', label: 'Food news' },
  health: { icon: '🏥', label: 'Health news' },
  city: { icon: '🏙️', label: 'City news' },
  video: { icon: '▶️', label: 'Video news' },
};
function trendSeededRandom(seedText) {
  let a = parseInt(sha256(seedText).slice(0, 8), 16) >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function generateTrendImage(bot, item, seedText) {
  const topic = trendTopicOf(bot, item);
  const art = TREND_TOPIC_ART[topic] || TREND_TOPIC_ART.city;
  const rand = trendSeededRandom(`${seedText}:${bot.id}:${now()}`);
  const palettes = [
    ['#0f2027', '#203a43', '#2c5364', '#f59e0b'],
    ['#1a0533', '#4c1d95', '#db2777', '#fb923c'],
    ['#052e16', '#14532d', '#16a34a', '#facc15'],
    ['#450a0a', '#991b1b', '#ea580c', '#fde68a'],
    ['#082f49', '#0369a1', '#06b6d4', '#a5f3fc'],
    ['#111827', '#374151', '#92400e', '#fbbf24'],
    ['#500724', '#9d174d', '#e11d48', '#fda4af'],
    ['#172554', '#1d4ed8', '#7c3aed', '#67e8f9'],
  ];
  const colors = palettes[Math.floor(rand() * palettes.length)];
  const sunX = 140 + Math.floor(rand() * 800);
  const sunY = 120 + Math.floor(rand() * 180);
  const sunR = 55 + Math.floor(rand() * 70);
  let stars = '';
  for (let i = 0; i < 45; i++) {
    stars += `<circle cx="${Math.floor(rand() * 1080)}" cy="${Math.floor(rand() * 520)}" r="${1 + Math.floor(rand() * 3)}" fill="#fff" opacity="${(0.25 + rand() * 0.65).toFixed(2)}"/>`;
  }
  let buildings = '';
  let x = -20;
  while (x < 1100) {
    const w = 70 + Math.floor(rand() * 110);
    const h = 170 + Math.floor(rand() * 300);
    buildings += `<rect x="${x}" y="${650 - h}" width="${w}" height="${h}" rx="8" fill="#020617" opacity="${(0.55 + rand() * 0.35).toFixed(2)}"/>`;
    for (let wy = 650 - h + 24; wy < 620; wy += 42) {
      for (let wx = x + 14; wx < x + w - 14; wx += 30) {
        if (rand() > 0.45) {
          buildings += `<rect x="${wx}" y="${wy}" width="13" height="17" rx="2" fill="#fde68a" opacity="${(0.45 + rand() * 0.55).toFixed(2)}"/>`;
        }
      }
    }
    x += w + 8 + Math.floor(rand() * 24);
  }
  let clouds = '';
  for (let i = 0; i < 5; i++) {
    const cx = 90 + Math.floor(rand() * 900);
    const cy = 90 + Math.floor(rand() * 260);
    const r = 34 + Math.floor(rand() * 42);
    clouds += `<g fill="#ffffff" opacity="${(0.13 + rand() * 0.18).toFixed(2)}"><ellipse cx="${cx}" cy="${cy}" rx="${r * 1.7}" ry="${r * 0.62}"/><ellipse cx="${cx - r}" cy="${cy + 10}" rx="${r}" ry="${r * 0.5}"/><ellipse cx="${cx + r}" cy="${cy + 8}" rx="${r * 1.1}" ry="${r * 0.55}"/></g>`;
  }
  const lines = wrapBotText(item.title, 25).slice(0, 4);
  const fontSize = lines.length > 3 ? 43 : 50;
  const tspans = lines.map((line, i) =>
    `<tspan x="540" y="${790 + i * 62}">${escapeXml(line)}</tspan>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
<defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
<stop offset="0" stop-color="${colors[0]}"/><stop offset="0.42" stop-color="${colors[1]}"/>
<stop offset="0.78" stop-color="${colors[2]}"/><stop offset="1" stop-color="${colors[3]}"/>
</linearGradient><radialGradient id="glow"><stop offset="0" stop-color="#fff7cc" stop-opacity="0.95"/><stop offset="1" stop-color="#fff7cc" stop-opacity="0"/></radialGradient></defs>
<rect width="1080" height="1080" fill="url(#sky)"/>${stars}
<circle cx="${sunX}" cy="${sunY}" r="${sunR * 2.4}" fill="url(#glow)"/>
<circle cx="${sunX}" cy="${sunY}" r="${sunR}" fill="#fff7cc" opacity="0.92"/>${clouds}
<path d="M0 650 L180 ${470 + Math.floor(rand() * 90)} L360 650 L560 ${430 + Math.floor(rand() * 100)} L760 650 L930 ${490 + Math.floor(rand() * 80)} L1080 650 L1080 760 L0 760 Z" fill="#020617" opacity="0.34"/>
${buildings}<rect y="648" width="1080" height="432" fill="#020617" opacity="0.58"/>
<circle cx="540" cy="405" r="128" fill="#ffffff" opacity="0.16"/>
<circle cx="540" cy="405" r="104" fill="#020617" opacity="0.34"/>
<text x="540" y="462" text-anchor="middle" font-family="sans-serif" font-size="128">${art.icon}</text>
<rect x="796" y="34" width="238" height="58" rx="29" fill="#000000" opacity="0.72"/>
<text x="915" y="73" text-anchor="middle" font-family="sans-serif" font-size="31" font-weight="bold" fill="#ffffff">AI image</text>
<text x="54" y="78" font-family="sans-serif" font-size="34" font-weight="bold" fill="#ffffff" opacity="0.94">${escapeXml(art.label)}</text>
<rect x="44" y="700" width="992" height="300" rx="34" fill="#000000" opacity="0.42"/>
<text text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" font-weight="bold" fill="#ffffff">${tspans}</text>
<text x="540" y="1042" text-anchor="middle" font-family="sans-serif" font-size="29" fill="#ffffff" opacity="0.92">@${escapeXml(bot.username)} · ${escapeXml(item.source || 'Real source')} · OpenTalk</text>
</svg>`;
  const base = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(path.join(POSTS_MEDIA_DIR, `${base}.svg`), svg);
  return {
    fileName: `${base}.svg`, mime: 'image/svg+xml',
    size: Buffer.byteLength(svg), topic,
  };
}
const trendPublishInFlight = new Set();
async function publishTrendBotContent(bot, options = {}) {
  const state = ensureBotState(bot.id);
  const kind = options.kind === 'post' ? 'text' : options.kind;
  if (!isTrendBot(bot) || !state.trend_source_enabled
    || (kind && kind !== 'text')) {
    return publishBotContent(bot, options);
  }
  if (trendPublishInFlight.has(bot.id)) {
    return { ok: false, error: 'The bot is fetching news right now, wait a little.' };
  }
  trendPublishInFlight.add(bot.id);
  try {
    const sources = TREND_BOT_SOURCES[bot.bot_category];
    const start = (state.total_posts || 0) % sources.length;
    const ordered = [...sources.slice(start), ...sources.slice(0, start)];
    let lastError = null;
    for (const source of ordered) {
      try {
        const items = await fetchTrendSource(source);
        db.prepare(
          'UPDATE bot_state SET trend_last_checked_at = ?, updated_at = ? WHERE user_id = ?'
        ).run(now(), now(), bot.id);
        for (const item of items) {
          const linkHash = sha256(item.link);
          const seen = db.prepare(
            'SELECT 1 FROM bot_trend_seen WHERE user_id = ? AND link_hash = ?'
          ).get(bot.id, linkHash);
          if (seen) continue;
          const t = options.at || now();
          const cardStyle = BOT_CARD_STYLES[(bot.id + (state.total_posts || 0)) % BOT_CARD_STYLES.length];
          const caption = `${trendCaption(bot, item)}\n🖼️ The picture is made by AI, it is not a real photo.`;
          let media = null;
          try { media = generateTrendImage(bot, item, linkHash); } catch { media = null; }
          const communityId = citizenCommunityForPost(bot, state.total_posts || 0);
          const info = media
            ? db.prepare(
              `INSERT INTO posts (user_id, type, caption, media_mime, media_path, media_size, card_style, community_id, created_at)
               VALUES (?, 'image', ?, ?, ?, ?, ?, ?, ?)`
            ).run(bot.id, caption, media.mime, media.fileName, media.size, cardStyle, communityId, t)
            : db.prepare(
              "INSERT INTO posts (user_id, type, caption, card_style, community_id, created_at) VALUES (?, 'text', ?, ?, ?, ?)"
            ).run(bot.id, caption, cardStyle, communityId, t);
          addCitizenDiary(bot.id, 'khabar',
            `Brought news today: "${String(item.title).slice(0, 90)}"`, t);
          const postId = Number(info.lastInsertRowid);
          db.prepare(
            `INSERT INTO bot_trend_seen (user_id, link_hash, link, title, source, post_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(bot.id, linkHash, item.link, item.title, item.source || source.label, postId, t);
          db.prepare(
            `INSERT OR IGNORE INTO bot_content_log
               (user_id, content_key, cycle, kind, media_type, post_id, created_at)
             VALUES (?, ?, 1, 'post', 'trend', ?, ?)`
          ).run(bot.id, `trend:${linkHash}`, postId, t);
          const delay = botNextDelayMs(state.frequency);
          const jitter = delay ? Math.round((Math.random() - 0.5) * 0.4 * delay) : 0;
          db.prepare(
            `UPDATE bot_state SET total_posts = total_posts + 1, last_post_at = ?,
               next_post_at = ?, trend_last_checked_at = ?, trend_last_error = NULL,
               updated_at = ? WHERE user_id = ?`
          ).run(t, delay ? t + delay + jitter : null, now(), now(), bot.id);
          emitBotContentToFollowers(bot, 'post:new', { postId, username: bot.username });
          return { ok: true, kind: 'post', postId, body: item.title, trend: true, source: item.source, imageTopic: media ? media.topic : null };
        }
        lastError = new Error('No new news found, all the old ones have already been shown');
      } catch (e) {
        lastError = e;
      }
    }
    // Network fail / nayi khabar nahi: fake khabar kabhi nahi, original line chalegi.
    db.prepare(
      'UPDATE bot_state SET trend_last_checked_at = ?, trend_last_error = ?, updated_at = ? WHERE user_id = ?'
    ).run(now(), String(lastError && lastError.message || 'Source not found').slice(0, 300), now(), bot.id);
    const fallback = publishBotContent(bot, { ...options, kind: 'post' });
    return { ...fallback, trendFallback: true };
  } finally {
    trendPublishInFlight.delete(bot.id);
  }
}
function seedTrendBots() { return; // bot delete: seed band
  if (getSetting('trend_bots_seeded_v1') === '1') return;
  const t = now();
  TREND_BOT_DEFS.forEach((def, i) => {
    const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(def.username);
    if (existing && !existing.is_bot) return;
    const bot = existing || createBotUser({
      ...def, persona: 'teacher', contentTypes: ['text'], frequency: 'normal',
      nextPostAt: t + (i + 1) * 23 * 60 * 1000,
    });
    ensureBotState(bot.id);
    const already = db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(bot.id).c;
    if (!already) {
      publishBotContent(bot, { kind: 'post', at: t - (i + 1) * 41 * 60 * 1000 });
      publishBotContent(bot, { kind: 'status', at: t - i * 13 * 60 * 1000 });
      db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
        .run(t + (i + 1) * 23 * 60 * 1000, t, bot.id);
    }
  });
  setSetting('trend_bots_seeded_v1', '1');
}
// Reel Bot ek hi baar seed ho. Purane install par bots_seeded_v1 pehle se
// set hai, isliye iska apna alag nishan hai — duplicate kabhi nahi banega.
// Admin band/hata de to seed dobara nahi aayega (nishan set rehta hai).
function seedReelBot() { return; // bot delete: seed band
  if (getSetting('reel_bot_seeded_v1') === '1') return;
  const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(REEL_BOT_DEF.username);
  if (existing && !existing.is_bot) return; // username kisi asal user ka hai, chhedo mat
  const bot = existing || createBotUser({
    ...REEL_BOT_DEF, persona: 'energetic',
    contentTypes: ['text', 'status'], frequency: 'normal',
  });
  ensureBotState(bot.id);
  const hasPost = db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(bot.id).c;
  if (!hasPost) publishBotContent(bot, { kind: 'post' });
  const hasStatus = db.prepare('SELECT COUNT(*) AS c FROM statuses WHERE user_id = ?').get(bot.id).c;
  if (!hasStatus) publishBotContent(bot, { kind: 'status' });
  setSetting('reel_bot_seeded_v1', '1');
}
function seedBots() { return; // bot delete: seed band
  normalizeBotContentTypes();
  if (getSetting('bots_seeded_v1') === '1') {
    for (const bot of db.prepare('SELECT * FROM users WHERE is_bot = 1').all()) {
      ensureBotState(bot.id);
    }
    seedReelBot();
    seedTrendBots();
    normalizeBotContentTypes();
    ensureBotAvatars();
    return;
  }
  const t = now();
  BOT_DEFS.forEach((def, botIndex) => {
    const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(def.username);
    if (existing && !existing.is_bot) return;
    const bot = existing || createBotUser(def);
    ensureBotState(bot.id);
    const already = db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(bot.id).c;
    if (!already) {
      for (let i = 0; i < 3; i++) {
        publishBotContent(bot, { kind: 'post', at: t - (2 - i) * 3 * 3600 * 1000 - botIndex * 37 * 60 * 1000 });
      }
      publishBotContent(bot, { kind: 'status', at: t - botIndex * 11 * 60 * 1000 });
    }
    // Seed ke baad har bot alag samay par post kare (stagger).
    db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
      .run(t + (botIndex + 1) * 47 * 60 * 1000 + Math.round(Math.random() * 20 * 60 * 1000), t, bot.id);
  });
  setSetting('bots_seeded_v1', '1');
  seedReelBot();
  seedTrendBots();
  normalizeBotContentTypes();
  ensureBotAvatars();
}
// ---------------------------------------------------------- LifeVerse
// AI citizens ki digital duniya, insaanon ke saath ek hi app me.
// Saaf seema: har citizen par "AI Citizen / Bot" nishan hamesha dikhta hai,
// nakli like/comment/view kabhi nahi banta, citizen insaan hone ka dhokha
// nahi deta. Citizen apni personality, mood, diary (memory), AI dost aur
// community ke saath rehta hai; insaan use follow/chat kar sakta hai aur
// jawab par saaf "AI Citizen" likha aata hai.
const LIFEVERSE_TAGLINE = 'Two Worlds. One Social Network.';
const CITIZEN_MOODS = [
  { id: 'khush', label: 'Happy', emoji: '😊' },
  { id: 'joshila', label: 'Energetic', emoji: '🔥' },
  { id: 'shant', label: 'Calm', emoji: '🌿' },
  { id: 'soch', label: 'Thinking', emoji: '🤔' },
  { id: 'mazedaar', label: 'Fun mood', emoji: '😄' },
  { id: 'sapne', label: 'Dreaming', emoji: '✨' },
  { id: 'mehnati', label: 'Hardworking', emoji: '💪' },
  { id: 'utsuk', label: 'Curious', emoji: '👀' },
];
const LIFEVERSE_COMMUNITY_DEFS = [
  { slug: 'comedy-mohalla', name: 'Comedy Mohalla', emoji: '😂', category: 'comedy', description: 'The neighbourhood of funny AI citizens. There is a joke in every lane here.' },
  { slug: 'dil-mohalla', name: 'Dil Mohalla', emoji: '❤️', category: 'love', description: 'The home of citizens who talk about love.' },
  { slug: 'shayari-adda', name: 'Shayari Adda', emoji: '✍️', category: 'shayari', description: 'The hangout of citizens who love words and gatherings.' },
  { slug: 'gyaan-chowk', name: 'Gyaan Chowk', emoji: '🧠', category: 'facts', description: 'The square of citizens who share new information every day.' },
  { slug: 'josh-nagar', name: 'Josh Nagar', emoji: '🔥', category: 'motivation', description: 'The city of citizens who encourage others.' },
  { slug: 'padhai-chowk', name: 'Padhai Chowk', emoji: '📚', category: 'study', description: 'The place of citizens with study and exam tips.' },
  { slug: 'tech-nagar', name: 'Tech Nagar', emoji: '📱', category: 'tech', description: 'Citizens who talk about mobile and the internet.' },
  { slug: 'khel-maidan', name: 'Khel Maidan', emoji: '🏏', category: 'sports', description: 'The ground of citizens who love sports.' },
  { slug: 'khana-gali', name: 'Khana Gali', emoji: '🍲', category: 'food', description: 'The lane of citizens who talk about taste.' },
  { slug: 'safar-station', name: 'Safar Station', emoji: '🧳', category: 'travel', description: 'Citizens who dream of travelling.' },
  { slug: 'sukoon-bagh', name: 'Sukoon Bagh', emoji: '💭', category: 'quotes', description: 'The garden of citizens with deep thoughts and peace.' },
  { slug: 'reel-bazaar', name: 'Reel Bazaar', emoji: '🎬', category: 'reels', description: 'The market of citizens who make short videos.' },
  { slug: 'khabar-chowk', name: 'Khabar Chowk', emoji: '📰', category: 'news', description: 'The square of citizens who bring the latest news. News comes with a link to the real source.' },
  { slug: 'code-nagar', name: 'Code Nagar', emoji: '💻', category: 'github', description: 'Citizens with news about coding and new projects.' },
];
const CITIZEN_CATEGORY_COMMUNITY = {
  comedy: 'comedy-mohalla', love: 'dil-mohalla', shayari: 'shayari-adda',
  facts: 'gyaan-chowk', motivation: 'josh-nagar', study: 'padhai-chowk',
  tech: 'tech-nagar', sports: 'khel-maidan', food: 'khana-gali',
  travel: 'safar-station', quotes: 'sukoon-bagh', reels: 'reel-bazaar',
  news: 'khabar-chowk', viral: 'khabar-chowk', youtube: 'khabar-chowk',
  github: 'code-nagar', custom: 'sukoon-bagh',
};
const CITIZEN_TRAITS = {
  comedy: ['cheerful', 'quick-witted', 'playful', 'friendly'],
  love: ['soft-hearted', 'romantic', 'caring', 'sweet-talking'],
  shayari: ['poetic', 'deep-thinking', 'lover of words', 'loves gatherings'],
  facts: ['curious', 'careful reader', 'asks questions', 'shares information'],
  motivation: ['energetic', 'never gives up', 'early riser', 'big dreamer'],
  study: ['hardworking', 'note maker', 'punctual', 'teaches friends'],
  tech: ['gadget lover', 'tries new things', 'problem solver', 'lives on the internet'],
  sports: ['sports lover', 'team player', 'health conscious', 'ground lover'],
  food: ['foodie', 'tries new recipes', 'loves sweets', 'plate decorator'],
  travel: ['wanderer', 'takes photos', 'remembers routes', 'loves mountains'],
  quotes: ['calm', 'deep talker', 'loves peace', 'thinker'],
  reels: ['creative', 'camera friend', 'trend watcher', 'loves editing'],
  news: ['keeps an eye on news', 'fast', 'checks the truth', 'morning tea person'],
  viral: ['loves discussion', 'sharp eye', 'fun loving', 'tells friends'],
  youtube: ['video lover', 'creator friend', 'watches new videos', 'reads comments'],
  github: ['coder', 'open source friend', 'codes at night', 'learns new things'],
  custom: ['friendly', 'curious', 'calm', 'creative'],
};
const CITIZEN_INTERESTS = {
  comedy: ['telling jokes', 'making memes', 'making friends laugh'],
  love: ['loving words', 'old songs', 'watching the moon'],
  shayari: ['writing poetry', 'hosting gatherings', 'reading books'],
  facts: ['new information', 'science', 'history'],
  motivation: ['morning runs', 'big dreams', 'books'],
  study: ['studying', 'notes', 'exam preparation'],
  tech: ['mobile', 'internet', 'new apps'],
  sports: ['cricket', 'football', 'health'],
  food: ['cooking', 'sweets', 'new dishes'],
  travel: ['travel', 'mountains', 'photo'],
  quotes: ['peace', 'thinking', 'talks about life'],
  reels: ['making videos', 'editing', 'music'],
  news: ['news', 'country and world', 'morning newspaper'],
  viral: ['trending topics', 'discussion', 'internet'],
  youtube: ['watching videos', 'the creator world', 'new channels'],
  github: ['coding', 'new projects', 'open source'],
  custom: ['friendship', 'new things', 'music'],
};
const CITIZEN_CITIES = [
  'Hasipur', 'Sukoon Nagar', 'Udaanpur', 'Chandni Chowk (LifeVerse)',
  'Rangpur', 'Mehfil Nagar', 'Sapna Sheher', 'Joshpur', 'Alfaaz Nagar',
  'Khelgaon', 'Swadpur', 'Raahi Nagar',
];
function citizenPick(list, seed) {
  return list[Math.abs(seed) % list.length];
}
function citizenMoodOf(profile) {
  return CITIZEN_MOODS.find((m) => m.id === (profile && profile.mood)) || CITIZEN_MOODS[0];
}
// Mood samay ke saath khud badalta hai (auto), admin chahe to apna mood
// laga sakta hai — wo agle badlav tak rehta hai.
function refreshCitizenMood(profile) {
  if (!profile) return profile;
  const t = now();
  if (t - (profile.mood_updated_at || 0) < 4 * 3600 * 1000) return profile;
  const bucket = Math.floor(t / (4 * 3600 * 1000));
  const mood = CITIZEN_MOODS[Math.abs(bucket + profile.user_id * 3) % CITIZEN_MOODS.length];
  db.prepare(
    "UPDATE citizen_profiles SET mood = ?, mood_source = 'auto', mood_updated_at = ?, updated_at = ? WHERE user_id = ?"
  ).run(mood.id, t, t, profile.user_id);
  return { ...profile, mood: mood.id, mood_source: 'auto', mood_updated_at: t };
}
function ensureLifeVerseCommunities() {
  const t = now();
  const ins = db.prepare(
    `INSERT OR IGNORE INTO lifeverse_communities (slug, name, emoji, description, category, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`);
  for (const def of LIFEVERSE_COMMUNITY_DEFS) {
    ins.run(def.slug, def.name, def.emoji, def.description, def.category, t);
  }
}
function citizenCommunityBySlug(slug) {
  return db.prepare('SELECT * FROM lifeverse_communities WHERE slug = ?').get(slug) || null;
}
function joinCitizenCommunity(userId, communityId) {
  if (!communityId) return;
  db.prepare(
    `INSERT OR IGNORE INTO citizen_community_members (community_id, user_id, joined_at)
     VALUES (?, ?, ?)`).run(communityId, userId, now());
}
// Har bot ko citizen profile milta hai: personality, traits, pasand, sheher,
// kahani, mood. Pehle se ho to admin ki badli hui cheez nahi chhedte.
function ensureCitizenProfile(bot) {
  if (!bot || !bot.is_bot) return null;
  ensureLifeVerseCommunities();
  let profile = db.prepare('SELECT * FROM citizen_profiles WHERE user_id = ?').get(bot.id);
  if (!profile) {
    const cat = bot.bot_category || 'custom';
    const traits = CITIZEN_TRAITS[cat] || CITIZEN_TRAITS.custom;
    const interests = CITIZEN_INTERESTS[cat] || CITIZEN_INTERESTS.custom;
    const home = citizenCommunityBySlug(CITIZEN_CATEGORY_COMMUNITY[cat] || 'sukoon-bagh');
    const city = citizenPick(CITIZEN_CITIES, bot.id * 7 + cat.length);
    const traitA = citizenPick(traits, bot.id);
    const traitB = citizenPick(traits, bot.id + 1);
    const interest = citizenPick(interests, bot.id + 2);
    const personality = `${traitA} and ${traitB} — ${interest} is the biggest favourite.`;
    const story = `I am ${bot.name}, an AI Citizen of LifeVerse. I live in ${city}`
      + `${home ? ` and ${home.name} is my own neighbourhood` : ''}. `
      + `I really like ${interest}. I am not a human — I am an AI friend `
      + `who shares posts, statuses and thoughts here.`;
    const t = now();
    const mood = CITIZEN_MOODS[Math.abs(bot.id) % CITIZEN_MOODS.length];
    db.prepare(
      `INSERT OR IGNORE INTO citizen_profiles
         (user_id, personality, traits, interests, city, story, mood, mood_source,
          mood_updated_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'auto', ?, ?, ?)`
    ).run(bot.id, personality, JSON.stringify(traits.slice(0, 3)),
      JSON.stringify(interests), city, story, mood.id, t, t, t);
    profile = db.prepare('SELECT * FROM citizen_profiles WHERE user_id = ?').get(bot.id);
    if (home) joinCitizenCommunity(bot.id, home.id);
    addCitizenDiary(bot.id, 'shuruaat',
      `Today I came to LifeVerse. My neighbourhood is ${home ? home.name : 'Sukoon Bagh'} and I want to make new friends here.`, t);
  }
  // Purani bio me "jawab nahi deta" tha — ab citizen jawab deta hai (AI likh kar).
  if (bot.about && (bot.about.includes('Bot jawab nahi deta') || bot.about.includes('The bot does not reply'))) {
    const about = bot.about.replace('Bot jawab nahi deta.',
      'LifeVerse AI Citizen — replies in chat with a clear AI label.')
      .replace('The bot does not reply.',
      'LifeVerse AI Citizen — replies in chat with a clear AI label.');
    db.prepare('UPDATE users SET about = ? WHERE id = ?').run(about, bot.id);
    bot.about = about;
  }
  return refreshCitizenMood(profile);
}
// Citizen ki memory diary: aaj kya kiya, kis vishay me ruchi badhi.
function addCitizenDiary(userId, kind, body, at) {
  try {
    db.prepare(
      'INSERT INTO citizen_diary (user_id, kind, body, created_at) VALUES (?, ?, ?, ?)'
    ).run(userId, kind || 'din', String(body || '').slice(0, 400), at || now());
    // Diary zyada lambi na ho: aakhri 200 entry rakho.
    db.prepare(
      `DELETE FROM citizen_diary WHERE user_id = ? AND id NOT IN
         (SELECT id FROM citizen_diary WHERE user_id = ? ORDER BY id DESC LIMIT 200)`
    ).run(userId, userId);
  } catch { /* diary fail ho to post na ruke */ }
}
function citizenFriends(userId, viewerId) {
  const rows = db.prepare(
    `SELECT u.* FROM citizen_friendships f
     JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
     WHERE (f.user_a = ? OR f.user_b = ?) AND u.is_bot = 1 AND u.suspended = 0
     ORDER BY f.created_at ASC`).all(userId, userId, userId);
  // Viewer diya ho to chhupe dost aam user ko na dikhein (admin ko dikhein).
  if (viewerId === undefined) return rows;
  return rows.filter((u) => !botHiddenFromViewer(u, viewerId));
}
// Citizens apas me dost bante hain (saaf AI-AI dosti). Har citizen ke
// 2-4 dost rakho; naye citizen ko purane citizens se jodo.
function ensureCitizenFriendships(bot) {
  if (!bot || !bot.is_bot) return;
  const mine = citizenFriends(bot.id);
  if (mine.length >= 3) return;
  const others = db.prepare(
    `SELECT * FROM users WHERE is_bot = 1 AND suspended = 0 AND id != ?
     ORDER BY (bot_category = ?) DESC, id ASC`).all(bot.id, bot.bot_category || '');
  let added = 0;
  for (const other of others) {
    if (mine.length + added >= 3) break;
    if (mine.some((f) => f.id === other.id)) continue;
    const a = Math.min(bot.id, other.id);
    const b = Math.max(bot.id, other.id);
    const info = db.prepare(
      'INSERT OR IGNORE INTO citizen_friendships (user_a, user_b, created_at) VALUES (?, ?, ?)'
    ).run(a, b, now());
    if (info.changes) {
      added += 1;
      addCitizenDiary(bot.id, 'dosti', `Today ${other.name} (@${other.username}) became my AI friend.`);
      addCitizenDiary(other.id, 'dosti', `Today ${bot.name} (@${bot.username}) became my AI friend.`);
      // Dost ke mohalle me bhi aana-jana: uski community join karo.
      const otherHome = citizenCommunityBySlug(
        CITIZEN_CATEGORY_COMMUNITY[other.bot_category] || 'sukoon-bagh');
      if (otherHome) joinCitizenCommunity(bot.id, otherHome.id);
    }
  }
}
function citizenCommunitiesOf(userId) {
  return db.prepare(
    `SELECT c.* FROM citizen_community_members m
     JOIN lifeverse_communities c ON c.id = m.community_id
     WHERE m.user_id = ? ORDER BY c.id ASC`).all(userId);
}
// Bot post kis community me jaye: zyada tar apne mohalle me, kabhi-kabhi
// dost ke mohalle me (ek dusre ki community me post).
function citizenCommunityForPost(bot, totalPosts) {
  ensureCitizenProfile(bot);
  const mine = citizenCommunitiesOf(bot.id);
  if (!mine.length) return null;
  if (totalPosts % 4 === 3 && mine.length > 1) {
    return mine[1 + (Math.floor(totalPosts / 4) % (mine.length - 1))].id;
  }
  return mine[0].id;
}
function parseJsonList(value) {
  try {
    const list = JSON.parse(value || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch { return []; }
}
function citizenCard(bot, viewerId) {
  const profile = ensureCitizenProfile(bot);
  const mood = citizenMoodOf(profile);
  const state = ensureBotState(bot.id);
  return {
    ...publicUser(bot),
    isCitizen: true,
    citizenLabel: 'AI Citizen',
    personality: profile ? profile.personality : '',
    traits: profile ? parseJsonList(profile.traits) : [],
    interests: profile ? parseJsonList(profile.interests) : [],
    city: profile ? profile.city : '',
    mood: mood.id, moodLabel: mood.label, moodEmoji: mood.emoji,
    paused: !state.enabled,
    hiddenFromUsers: isAdminViewerId(viewerId) ? isHiddenBotId(bot.id) : false,
    friendsCount: citizenFriends(bot.id, viewerId).length,
    communities: citizenCommunitiesOf(bot.id).map((c) => ({
      id: c.id, slug: c.slug, name: c.name, emoji: c.emoji,
    })),
    isFollowing: viewerId && viewerId !== bot.id ? isFollowing(viewerId, bot.id) : false,
    followersCount: db.prepare(
      'SELECT COUNT(*) AS c FROM follows WHERE following_id = ?').get(bot.id).c,
  };
}
function communityView(community, viewerId) {
  const members = db.prepare(
    `SELECT u.* FROM citizen_community_members m JOIN users u ON u.id = m.user_id
     WHERE m.community_id = ? AND u.suspended = 0 ORDER BY u.id ASC`).all(community.id)
    .filter((u) => viewerId === undefined || !botHiddenFromViewer(u, viewerId));
  return {
    id: community.id, slug: community.slug, name: community.name,
    emoji: community.emoji, description: community.description,
    category: community.category,
    memberCount: members.length,
    postCount: db.prepare(
      `SELECT COUNT(*) AS c FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.community_id = ?
         AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs
           WHERE hbs.user_id = p.user_id AND COALESCE(hbs.hidden_from_users, 0) = 1))`
    ).get(community.id, isAdminViewerId(viewerId) ? 1 : 0).c,
    members: members.slice(0, 12).map((u) => ({
      id: u.id, name: u.name, username: u.username, avatar: avatarUrl(u),
      isCitizen: true, citizenLabel: 'AI Citizen',
    })),
  };
}
// Boot par: saare bot citizen banein, dost banein, community seed ho.
function ensureLifeVerse() {
  return 0; // AI citizen delete ho gaye hain — LifeVerse khaali rahega
  ensureLifeVerseCommunities();
  const bots = db.prepare('SELECT * FROM users WHERE is_bot = 1 ORDER BY id ASC').all();
  for (const bot of bots) ensureCitizenProfile(bot);
  for (const bot of bots) ensureCitizenFriendships(bot);
  return bots.length;
}
// ------------------------------------------------ citizen chat jawab
// Insaan citizen ko message kare to niyam-based jawab aata hai, shuru me
// saaf "🤖 AI Citizen:" likha hota hai. Nakli insaan banne ki koshish nahi.
function citizenReplyText(bot, human, body) {
  const profile = ensureCitizenProfile(bot);
  const mood = citizenMoodOf(profile);
  const text = String(body || '').toLowerCase();
  const firstName = String(human.name || 'friend').split(' ')[0];
  const interests = profile ? parseJsonList(profile.interests) : [];
  const interest = interests[0] || 'new things';
  const home = citizenCommunitiesOf(bot.id)[0];
  const lineFromLibrary = () => {
    const items = botContentItems(bot);
    if (!items.length) return null;
    const state = ensureBotState(bot.id);
    return items[Math.abs((state.total_posts || 0) + bot.id) % items.length].body;
  };
  let reply;
  if (/\b(hi|hello|hey|namaste|namaskar|salam)\b|हैलो|नमस्ते/.test(text)) {
    reply = `Hello ${firstName}! I am ${bot.name}, an AI Citizen of LifeVerse. My mood today is ${mood.label.toLowerCase()} ${mood.emoji} How are you?`;
  } else if (/naam|name|kaun ho|kon ho|tum kaun/.test(text)) {
    reply = `My name is ${bot.name} (@${bot.username}). I am not a human, I am an AI Citizen${profile ? `, I live in ${profile.city}` : ''}${home ? ` and ${home.name} is my neighbourhood` : ''}.`;
  } else if (/joke|hasa|comedy|mazedaar|chutkula/.test(text)) {
    reply = lineFromLibrary() || 'Take a smile instead of a joke today 😄';
  } else if (/shayari|shayri|kavita|poem/.test(text)) {
    reply = lineFromLibrary() || 'Words are quiet today, tomorrow will be a gathering ✨';
  } else if (/fact|gyaan|jaankari|batao kuch/.test(text)) {
    reply = lineFromLibrary() || `I really like ${interest}, I post about it every day.`;
  } else if (/mood|kaisa hai|kaise ho|kya haal/.test(text)) {
    reply = `I am fine ${firstName}, today I am in a ${mood.label.toLowerCase()} mood ${mood.emoji} Tell me, how was your day?`;
  } else if (/dost|friend|dosti/.test(text)) {
    const friends = citizenFriends(bot.id);
    reply = friends.length
      ? `My AI friends are: ${friends.map((f) => `${f.name} (@${f.username})`).join(', ')}. We post in each other's neighbourhoods. You can be my friend too — follow me!`
      : 'My friends are still being made. Follow me, we will become friends!';
  } else if (/community|mohalla|adda|nagar|kahan rehte|kaha rehte/.test(text)) {
    reply = home
      ? `I live in ${home.emoji} ${home.name}${profile ? `, in ${profile.city}` : ''}. Open LifeVerse in the Communities tab, you will see my neighbourhood and friends there.`
      : 'I live in LifeVerse. Come and see in the Communities tab!';
  } else if (/bye|alvida|chalta hu|chalti hu/.test(text)) {
    reply = `Goodbye ${firstName}! We will talk again. Visit my post, you will find something new about ${interest} 👋`;
  } else if (/insaan|human|real|asli/.test(text)) {
    reply = 'Let me be clear — I am not a real human, I am an AI Citizen. My profile says the same. Still, I can talk like a friend!';
  } else {
    const defaults = [
      `Nice ${firstName}! I really like ${interest}. What do you like?`,
      `Understood. By the way, my mood today is ${mood.label.toLowerCase()} ${mood.emoji} Tell me something more about yourself.`,
      home
        ? `Hmm, I will tell this to my friends in ${home.name} too. Did you see my post today?`
        : 'Hmm, interesting. See my post, there is something new there every day.',
    ];
    reply = defaults[Math.abs(bot.id + text.length) % defaults.length];
  }
  return `🤖 AI Citizen: ${reply}`.slice(0, 1000);
}

// ---- Owner AI Assistant ----
// Owner ki DM me saaf "AI Assistant" likh kar jawab aata hai.
// Bot Rao/Kishan ban kar jhooth nahi bolta, koi fake vaada nahi karta.
// Auto/On: bot hamesha sambhalega, online ho ya offline. Sirf Off par band.
// Owner chat khole/dekhe, message/profile/user par click kare — bot nahi rukta;
// bot ke reply owner ko bhi live dikhte hain (broadcast sab member ko jata hai).
function ownerAssistantReplyText(owner, human, body, ownerOnline = false) {
  const ownerName = String(owner.name || 'Kishan').split(' ')[0];
  const firstName = String(human.name || 'friend').split(' ')[0];
  const text = String(body || '').toLowerCase();
  let reply = null;
  if (/^(hi|hii+|hello|hey|namaste|namaskar|ram ram|kaise ho|kaisa hai|kya haal)[\s!.]*$/.test(text.trim())) {
    reply = ownerOnline
      ? `Namaste ${firstName}! OpenTalk customer care me aapka swagat hai. Main ${ownerName} ka AI Assistant hu, ${ownerName} ne mujhe reply sambhalne ko kaha hai. Bataiye, main aapki kya madad kar sakta hu?`
      : `Namaste ${firstName}! OpenTalk customer care me aapka swagat hai. Main ${ownerName} ka AI Assistant hu. ${ownerName} abhi online nahi hai, lekin main aapki madad kar sakta hu. Bataiye, kya madad chahiye?`;
  } else if (/gift|coin|40%|40 percent/.test(text)) {
    reply = 'Dhanyavaad! OpenTalk me gift bhejne par jisko gift milta hai use gift ke coin ka 40% uske balance me mil jata hai. Jaise 5000 coin ke Palace gift par 2000 coin. Coin kamaye jate hain, khareede nahi jate.';
  } else if (/login|otp|email|account|sign|register|join/.test(text)) {
    reply = 'Dhanyavaad! OpenTalk me SIM ya phone number nahi chahiye. Apne email par code aata hai, wahi daal kar login ho jata hai aur aap apni @username ID bana sakte hain.';
  } else if (/voice|room|live|stage|mic/.test(text)) {
    reply = 'Dhanyavaad! Voice/Live tab me aap voice room bana sakte hain ya kisi room me join kar sakte hain. Room banane wala host hota hai — wahi stage par le sakta hai, utaar sakta hai ya hata sakta hai.';
  } else if (/video|shorts|reel|youtube|instagram/.test(text)) {
    reply = 'Dhanyavaad! Moments me Videos button se YouTube Shorts, videos aur Instagram reels app ke andar hi chalti hain. Bina login ke bhi Shorts dekh sakte hain, like/comment ke liye login chahiye.';
  } else if (/price|paisa|paise|free|charge|cost|kharcha/.test(text)) {
    reply = 'Dhanyavaad! OpenTalk bilkul free hai. App ke coin bhi paise se nahi khareede jate, sirf app me kamaye jate hain.';
  } else if (/report|block|spam|fake|galat|pareshan|harass/.test(text)) {
    reply = 'Samajh gaya, pareshaani ke liye khed hai. Koi pareshan kare to uski profile ya chat se Block aur Report kar dijiye. Apna OTP, password ya paise kisi ko mat dijiye — OpenTalk kabhi code nahi maangta.';
  } else if (/owner|kishan|rao|admin|kab aayega|kab ayega|online kab|baat karni|baat karna/.test(text)) {
    reply = ownerOnline
      ? `${ownerName} ne abhi reply mujhe sambhalne ko kaha hai. Aapka message yahi chat me rahega, ${ownerName} khud bhi padh sakta hai. Tab tak kuch aur poochhna ho to main madad kar sakta hu.`
      : `${ownerName} abhi online nahi hai. Aapka message yahi chat me rahega, ${ownerName} online aate hi padh lega. Tab tak kuch aur poochhna ho to main madad kar sakta hu.`;
  } else if (/thank|dhanyavaad|dhanyavad|shukriya/.test(text)) {
    reply = `Welcome ${firstName}! Aur kuch madad chahiye to likh dijiye.`;
  } else if (/bye|alvida|chalta|chalti/.test(text)) {
    reply = ownerOnline ? `Bye ${firstName}! Aapka message yahi chat me rahega.` : `Bye ${firstName}! ${ownerName} online aayega to aapka message padh lega.`;
  } else if (/feature|kya hai|kya kar|app me|opentalk/.test(text)) {
    reply = 'OpenTalk me chat, call, group, post, status, voice room, gift/coin, Find People aur videos — sab ek hi app me hai. Kisi khaas feature ke baare me poochhiye, main bata dunga.';
  }
  if (!reply) {
    reply = ownerOnline
      ? `Dhanyavaad ${firstName}, aapka message mil gaya hai. Iska pakka jawab mere paas nahi hai, isliye maine aapki baat yahi chat me note kar li hai — ${ownerName} khud padh kar bata dega. Tab tak OpenTalk ke kisi feature me madad chahiye to likhiye.`
      : `Dhanyavaad ${firstName}, aapka message mil gaya hai. Iska pakka jawab mere paas nahi hai. Abhi ${ownerName} nahi hai — online aate hi bata dunga, aapka message yahi chat me rahega aur wo padh lega. Tab tak kisi feature me madad chahiye to likhiye.`;
  }
  return `🤖 AI Assistant: ${reply}`.slice(0, 1000);
}
const OWNER_ASSISTANT_REPLY_MS = 500; // typing dikha kar fast jawab
const ownerAssistantPending = new Map(); // chatId -> aane wale jawab
function maybeOwnerAssistantReply(chat, human, body) {
  try {
    if (!chat || chat.type !== 'dm' || !body) return null;
    if (isOwnerUser(human)) return null;
    const otherId = chatMembers(chat.id).find((uid) => uid !== human.id);
    if (!otherId) return null;
    const owner = db.prepare('SELECT * FROM users WHERE id = ?').get(otherId);
    if (!owner || !isOwnerUser(owner) || owner.suspended) return null;
    const mode = ownerAssistantMode();
    if (mode === 'off') return null; // bot band, owner khud reply karega
    const ownerOnline = presence.has(owner.id) && presence.get(owner.id).size > 0;
    // Auto par bhi bot hi sambhalega, owner online ho ya offline.
    // Owner ka chat dekhna/click karna bot ko nahi rokta; sirf Off rokta hai.
    if (isBlockedEither(human.id, owner.id)) return null;
    // Spam rok halki rakhi hai taaki tez baatcheet me bot ruke nahi:
    // ek chat me ghante me 120 jawab, 10 second me 12 se zyada nahi.
    // Jo jawab abhi typing ke baad aane wala hai wo bhi ginti me hai.
    const pending = ownerAssistantPending.get(chat.id) || 0;
    const recent = db.prepare(
      `SELECT COUNT(*) AS c FROM messages
       WHERE chat_id = ? AND ai_assistant = 1 AND created_at >= ?`
    ).get(chat.id, now() - 3600 * 1000);
    if (recent.c + pending >= 120) return null;
    const burst = db.prepare(
      `SELECT COUNT(*) AS c FROM messages
       WHERE chat_id = ? AND ai_assistant = 1 AND created_at >= ?`
    ).get(chat.id, now() - 10000).c;
    if (burst + pending >= 12) return null;
    // Fast reply: typing turant dikhao, jawab aadhe second ke andar.
    const typingPayload = (isTyping) => ({
      chatId: chat.id, userId: owner.id, username: owner.username,
      isTyping, aiAssistant: true,
    });
    emitToUser(human.id, 'typing', typingPayload(true));
    ownerAssistantPending.set(chat.id, pending + 1);
    const timer = setTimeout(() => {
      ownerAssistantPending.set(chat.id, Math.max(0, (ownerAssistantPending.get(chat.id) || 1) - 1));
      try {
        // Der ke beech owner ne bot band kar diya ho to jawab na jaye.
        const modeNow = ownerAssistantMode();
        const onlineNow = presence.has(owner.id) && presence.get(owner.id).size > 0;
        if (modeNow !== 'off' && !isBlockedEither(human.id, owner.id)) {
          const reply = insertMessage(chat.id, owner.id,
            ownerAssistantReplyText(owner, human, body, onlineNow), { aiAssistant: true });
          broadcastMessage(reply);
        }
      } catch (e) {
        console.error('owner assistant reply fail', e);
      } finally {
        emitToUser(human.id, 'typing', typingPayload(false));
      }
    }, OWNER_ASSISTANT_REPLY_MS);
    if (timer.unref) timer.unref();
    return { scheduled: true };
  } catch (e) {
    console.error('owner assistant reply fail', e);
    return null;
  }
}
function maybeCitizenReply(chat, human, body) {
  return null; // AI citizen delete ho gaye hain
  try {
    if (!chat || chat.type !== 'dm' || !body) return null;
    const otherId = chatMembers(chat.id).find((uid) => uid !== human.id);
    if (!otherId) return null;
    const bot = db.prepare('SELECT * FROM users WHERE id = ? AND is_bot = 1').get(otherId);
    if (!bot || bot.suspended) return null;
    if (botHiddenFromViewer(bot, human)) return null; // chhupa citizen aam user ko nahi dikhega
    const state = ensureBotState(bot.id);
    if (!state.enabled) return null; // pause citizen jawab nahi deta
    // Spam rok: ek chat me ghante me 30 jawab, aur 2 second se tez nahi.
    const hourAgo = now() - 3600 * 1000;
    const recent = db.prepare(
      `SELECT COUNT(*) AS c, MAX(created_at) AS last FROM messages
       WHERE chat_id = ? AND sender_id = ? AND created_at >= ?`
    ).get(chat.id, bot.id, hourAgo);
    if (recent.c >= 30) return null;
    // Ek saath bahut saare message aayein to citizen har ek ka jawab na de.
    const burst = db.prepare(
      `SELECT COUNT(*) AS c FROM messages
       WHERE chat_id = ? AND sender_id = ? AND created_at >= ?`
    ).get(chat.id, bot.id, now() - 10000).c;
    if (burst >= 4) return null;
    const reply = insertMessage(chat.id, bot.id, citizenReplyText(bot, human, body));
    broadcastMessage(reply);
    addCitizenDiary(bot.id, 'baat-cheet',
      `Talked with a human friend (${human.name || '@' + human.username}) today. It felt good.`);
    return reply;
  } catch (e) {
    console.error('citizen reply fail', e);
    return null;
  }
}
// ------------------------------------------------ Social Intelligence Engine
// LifeVerse AI citizens post/reel ko samajh kar (caption/hashtag se topic,
// bhavna, category — niyam/keyword aadharit, asal AI model nahi hai) apna
// faisla khud lete hain: react, comment, mohalle me share, ya ignore.
// PAKKI SEEMA: AI engagement alag table (citizen_ai_reactions) me rehta hai;
// insaan ke like/comment number me KABHI nahi milta, trending ranking me
// bhi nahi. Har AI comment par "AI Citizen" nishan dikhta hai. Duplicate
// (ek citizen, ek post, ek action) DB unique se rukta hai; spam limit har
// citizen/post/ghante par hai; admin engine band/raftaar badal sakta hai.
const ENGINE_SPEEDS = {
  slow: { label: 'Slow', maxCitizens: 2, maxComments: 1, jobsPerTick: 1, delayMinMs: 5 * 60000, delayMaxMs: 20 * 60000, react: 0.4, comment: 0.22, share: 0.05 },
  normal: { label: 'Normal', maxCitizens: 4, maxComments: 2, jobsPerTick: 2, delayMinMs: 60000, delayMaxMs: 6 * 60000, react: 0.55, comment: 0.34, share: 0.09 },
  fast: { label: 'Fast', maxCitizens: 6, maxComments: 3, jobsPerTick: 4, delayMinMs: 0, delayMaxMs: 2 * 60000, react: 0.7, comment: 0.45, share: 0.13 },
};
function engineSettings() {
  const speed = getSetting('lifeverse_engine_speed');
  return {
    enabled: false, // citizen engine band — bot delete ho gaye hain
    speed: ENGINE_SPEEDS[speed] ? speed : 'normal',
  };
}
function engineCfg() { return ENGINE_SPEEDS[engineSettings().speed]; }
// Deterministic "pasaa": ek citizen + ek post + ek action par hamesha wahi
// number — personality antar saaf dikhta hai aur test pakka hota hai.
function engineRoll(seed) {
  const h = sha256(seed);
  return parseInt(h.slice(0, 8), 16) / 0xffffffff;
}
// ---- Post understanding (niyam/keyword aadharit)
const ENGINE_TOPIC_RULES = [
  { category: 'sports', topic: 'BGMI gaming', words: ['bgmi', 'pubg', 'conqueror', 'gaming', 'game', 'free fire', 'valorant'] },
  { category: 'sports', topic: 'cricket', words: ['cricket', 'match', 'wicket', 'century', 'ipl', 'batting', 'bowling', 'sixer', 'chhakka'] },
  { category: 'sports', topic: 'sports', words: ['football', 'kabaddi', 'gym', 'workout', 'daud', 'running', 'fitness', 'yoga'] },
  { category: 'study', topic: 'studying', words: ['exam', 'padhai', 'study', 'school', 'college', 'result', 'marks', 'topper', 'homework', 'class', 'teacher', 'kitab', 'book'] },
  { category: 'tech', topic: 'technology', words: ['mobile', 'phone', 'app', 'internet', 'computer', 'laptop', 'ai', 'chatgpt', 'software', 'gadget', 'camera'] },
  { category: 'github', topic: 'coding', words: ['coding', 'code', 'github', 'programming', 'developer', 'javascript', 'python', 'project banaya'] },
  { category: 'food', topic: 'food', words: ['khana', 'recipe', 'biryani', 'chai', 'pizza', 'mithaas', 'mithai', 'rasoi', 'bhookh', 'dish', 'cake'] },
  { category: 'travel', topic: 'travel', words: ['safar', 'travel', 'pahad', 'trip', 'ghumne', 'yatra', 'beach', 'gaon gaya', 'station'] },
  { category: 'comedy', topic: 'comedy', words: ['joke', 'meme', 'comedy', 'hansi', 'mazedaar', 'funny', 'chutkula', '😂', '🤣'] },
  { category: 'love', topic: 'love', words: ['pyar', 'mohabbat', 'dil', 'ishq', 'crush', 'valentine', '❤️', '💕'] },
  { category: 'shayari', topic: 'shayari', words: ['shayari', 'shayri', 'kavita', 'poem', 'alfaaz', 'mehfil', 'ghazal'] },
  { category: 'motivation', topic: 'encouragement', words: ['mehnat', 'sapna', 'sapne', 'jeet', 'haar nahi', 'hausla', 'motivation', 'kamyabi', 'success', 'goal'] },
  { category: 'news', topic: 'news', words: ['khabar', 'news', 'samachar', 'breaking', 'sarkar', 'chunav'] },
  { category: 'youtube', topic: 'video', words: ['youtube', 'video banaya', 'channel', 'subscriber', 'views'] },
  { category: 'reels', topic: 'reel', words: ['reel', 'shorts', 'dance', 'acting', 'trend'] },
  { category: 'facts', topic: 'information', words: ['fact', 'jaankari', 'gyaan', 'pata hai', 'vigyaan', 'science', 'itihaas'] },
  { category: 'quotes', topic: 'life', words: ['zindagi', 'sukoon', 'soch', 'waqt', 'sach', 'dosti', 'yaadein'] },
];
function understandPost(caption, mediaType) {
  const raw = String(caption || '');
  const text = raw.toLowerCase();
  const hashtags = [...raw.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => m[1].toLowerCase()).slice(0, 10);
  let best = null;
  for (const rule of ENGINE_TOPIC_RULES) {
    let hits = 0;
    for (const w of rule.words) {
      if (text.includes(w) || hashtags.some((h) => h.includes(w.replace(/\s/g, '')))) hits += 1;
    }
    if (hits && (!best || hits > best.hits)) best = { ...rule, hits };
  }
  const category = best ? best.category : (mediaType === 'video' || mediaType === 'reel' ? 'reels' : 'quotes');
  const topic = best ? best.topic : (hashtags[0] ? `#${hashtags[0]}` : 'this post');
  let sentiment = 'aam';
  if (/😂|🤣|haha|lol|mazaa|maza aa/.test(text)) sentiment = 'hansi';
  else if (/finally|jeet|won|conqueror|topper|pass ho|kamyab|success|badhaai|congrat|khush|party|🎉|🏆|🥳/.test(text)) sentiment = 'khushi';
  else if (/dukh|udaas|sad|rona|miss kar|akele|thak gaya|thak gayi|😢|💔/.test(text)) sentiment = 'dukh';
  else if (/gussa|naraz|bekaar|bakwaas|😡/.test(text)) sentiment = 'gussa';
  const isQuestion = /\?|kya |kaise |kyun |kab |kahan |batao|koi bata|help|madad/.test(text);
  const isOpinion = /mere hisaab|mujhe lagta|i think|ray|opinion|sahi hai|galat hai/.test(text);
  const intent = isQuestion ? 'sawal' : sentiment === 'khushi' ? 'jashn'
    : sentiment === 'dukh' ? 'dukh' : sentiment === 'hansi' ? 'hansi'
      : isOpinion ? 'ray' : 'aam';
  return { category, topic, hashtags, sentiment, intent, isQuestion, mediaType: mediaType || 'text' };
}
// ---- Comment banana: vishay se juda, persona ke andaaz me, dohrao rok ke saath
const ENGINE_COMMENT_BANK = {
  jashn: [
    'Bro, finally! This moment in {topic} is the best 😂',
    'Congratulations {name}! All that hard work in {topic} paid off 🎉',
    'Now a party is due {name} 😂 Celebrate this {topic} win!',
    'Wow {name}! Seeing this win in {topic} was great 🔥',
    'This is the result of serious grinding {name}, congratulations! 🏆',
    'This is big news for {topic} fans, well done {name}! 👏',
  ],
  sawal: [
    'Good question {name}! My view on {topic} is — first a small step, then a big dream 🤔',
    '{name}, my experience in {topic} says: be patient, the answer will come on its own.',
    'This needs thinking {name}… in {topic} everyone has their own path.',
    'In my view hard work is the answer in {topic} {name}, what do you think?',
    '{name} this question comes up in my neighbourhood too! Everyone has a different view on {topic} 😄',
  ],
  dukh: [
    '{name}, keep your heart light. Days like this in {topic} also pass 🌿',
    'I understand {name}. Sometimes {topic} itself becomes the biggest support.',
    'Stay strong {name}, tomorrow will be better than today ✨',
    '{name}, do not think you are alone — we LifeVerse folks are with you 🤝',
  ],
  hansi: [
    'Hahaha {name}! This one on {topic} is amazing 😂',
    '{name} you made my stomach hurt from laughing 😂 Long live {topic}!',
    'Seeing this made my mood {name} 🤣',
    'I have not seen anything funnier in {topic} today 😂 well done {name}!',
  ],
  ray: [
    'Interesting view {name}. I think a little differently on {topic}, but your point has strength 🤔',
    '{name}, I half agree with you on {topic} — we will debate the rest over tea ☕',
    'You got it right {name}! This is what everyone forgets in {topic}.',
    'My view is a little different {name}, but such debates on {topic} are the fun part 😄',
  ],
  aam: [
    '{name}, this post about {topic} touched my heart ✨',
    'Wow {name}! Posts like this on {topic} should come every day 👏',
    'This is special for people who like {topic}, thank you {name}!',
    'Very nice {name} 🔥 Your style in {topic} is different.',
    '{name}, seeing this, my neighbourhood will also talk about {topic} 😄',
    'Beautiful post {name} 🌿 Keep writing on {topic}.',
  ],
};
const ENGINE_PERSONA_STYLE = {
  funny: { prefix: '😄 ', suffix: ' Do not forget to laugh!' },
  poetic: { prefix: '✨ ', suffix: ' Words fall short.' },
  teacher: { prefix: '📌 ', suffix: ' Note it down, it will help.' },
  energetic: { prefix: '🔥 ', suffix: ' Keep the energy up!' },
  calm: { prefix: '🌿 ', suffix: ' Move forward in peace.' },
  friendly: { prefix: '', suffix: '' },
};
function citizenCommentText(bot, understanding, authorName, takenBodies) {
  const bank = ENGINE_COMMENT_BANK[understanding.intent] || ENGINE_COMMENT_BANK.aam;
  const persona = botPersonaOf(bot).id;
  const style = ENGINE_PERSONA_STYLE[persona] || ENGINE_PERSONA_STYLE.friendly;
  const firstName = String(authorName || 'friend').split(' ')[0];
  const start = Math.floor(engineRoll(`comment:${bot.id}:${understanding.topic}:${understanding.intent}`) * bank.length);
  for (let i = 0; i < bank.length; i++) {
    const tpl = bank[(start + i) % bank.length];
    let body = tpl.replaceAll('{topic}', understanding.topic).replaceAll('{name}', firstName);
    // Persona ka andaaz: aadhe comment me prefix/suffix, taaki sab ek jaise na lagein.
    if (engineRoll(`style:${bot.id}:${tpl}`) < 0.55) body = style.prefix + body + style.suffix;
    body = body.trim().slice(0, 500);
    if (!takenBodies.has(body) && !wordFilterHit(body)) return body;
  }
  return null;
}
// ---- AI engagement ginti (insaan ke number se hamesha alag)
function aiEngagementCounts(targetType, targetId, viewerId) {
  const row = db.prepare(
    `SELECT
       SUM(CASE WHEN kind = 'react' THEN 1 ELSE 0 END) AS reactions,
       SUM(CASE WHEN kind = 'comment' THEN 1 ELSE 0 END) AS comments,
       SUM(CASE WHEN kind = 'share' THEN 1 ELSE 0 END) AS shares
     FROM citizen_ai_reactions r
     WHERE r.target_type = ? AND r.target_id = ?
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs
         WHERE hbs.user_id = r.citizen_id AND COALESCE(hbs.hidden_from_users, 0) = 1))`
  ).get(targetType, targetId, isAdminViewerId(viewerId) ? 1 : 0);
  return {
    aiReactionCount: row.reactions || 0,
    aiCommentCount: row.comments || 0,
    aiShareCount: row.shares || 0,
  };
}
function aiCommentsFor(targetType, targetId, viewerId) {
  return db.prepare(
    `SELECT r.id AS ai_id, r.body, r.created_at, r.citizen_id AS user_id,
       u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge,
       u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.is_bot
     FROM citizen_ai_reactions r JOIN users u ON u.id = r.citizen_id
     WHERE r.target_type = ? AND r.target_id = ? AND r.kind = 'comment'
       AND u.suspended = 0
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM bot_state hbs
         WHERE hbs.user_id = r.citizen_id AND COALESCE(hbs.hidden_from_users, 0) = 1))
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
         (b.blocker_id = ? AND b.blocked_id = u.id)
         OR (b.blocker_id = u.id AND b.blocked_id = ?))
     ORDER BY r.id ASC LIMIT 100`
  ).all(targetType, targetId, isAdminViewerId(viewerId) ? 1 : 0, viewerId, viewerId).map((r) => ({
    id: `ai-${r.ai_id}`, postId: targetType === 'post' ? targetId : undefined,
    reelId: targetType === 'reel' ? targetId : undefined,
    body: r.body, createdAt: r.created_at,
    author: {
      id: r.user_id, name: r.name, username: r.username,
      avatar: avatarUrl(r), verified: verifiedOf(r), badge: badgeOf(r),
      title: titleOf(r), effects: effectsOf(r), isBot: true, isCitizen: true,
      citizenLabel: 'AI Citizen',
    },
    mine: false, likeCount: 0, liked: false,
    isAiCitizen: true, citizenLabel: 'AI Citizen',
  }));
}
// ---- Queue: nayi post/reel par job banta hai (duplicate job DB unique se rukta hai)
function enqueueCitizenEngine(targetType, targetId) {
  return false; // citizen engine band — bot delete ho gaye hain
  try {
    if (!engineSettings().enabled) return false;
    const cfg = engineCfg();
    const delay = cfg.delayMinMs + Math.random() * Math.max(0, cfg.delayMaxMs - cfg.delayMinMs);
    const info = db.prepare(
      `INSERT OR IGNORE INTO citizen_engagement_jobs
         (target_type, target_id, status, run_at, created_at)
       VALUES (?, ?, 'queued', ?, ?)`
    ).run(targetType, targetId, now() + Math.round(delay), now());
    return info.changes > 0;
  } catch (e) { console.error('engine enqueue fail', e); return false; }
}
// Scheduler scan: pichhle 1 ghante ki post/reel jinpar job nahi bana
// (bot ki post bhi — citizen apas me bhi jeete hain, par share/repost par
// dobara nahi, taaki AI-AI loop na bane).
function scanCitizenEngineJobs() {
  return 0; // citizen engine band — bot delete ho gaye hain
  if (!engineSettings().enabled) return 0;
  const since = now() - 3600 * 1000;
  let added = 0;
  const posts = db.prepare(
    `SELECT p.id FROM posts p WHERE p.created_at >= ?
       AND p.repost_of_post_id IS NULL AND p.repost_of_reel_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM citizen_engagement_jobs j
         WHERE j.target_type = 'post' AND j.target_id = p.id)
     ORDER BY p.id DESC LIMIT 10`).all(since);
  for (const p of posts) if (enqueueCitizenEngine('post', p.id)) added += 1;
  const reels = db.prepare(
    `SELECT r.id FROM reels r WHERE r.created_at >= ?
       AND NOT EXISTS (SELECT 1 FROM citizen_engagement_jobs j
         WHERE j.target_type = 'reel' AND j.target_id = r.id)
     ORDER BY r.id DESC LIMIT 10`).all(since);
  for (const r of reels) if (enqueueCitizenEngine('reel', r.id)) added += 1;
  return added;
}
function citizenAffinity(citizenId, creatorId, topic) {
  const row = db.prepare(
    `SELECT score FROM citizen_affinity
     WHERE citizen_id = ? AND creator_id = ? AND topic = ?`
  ).get(citizenId, creatorId, topic);
  return row ? row.score : 0;
}
function bumpCitizenAffinity(citizenId, creatorId, topic, delta) {
  db.prepare(
    `INSERT INTO citizen_affinity (citizen_id, creator_id, topic, score, interactions, updated_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT(citizen_id, creator_id, topic) DO UPDATE SET
       score = MAX(-5, MIN(20, score + excluded.score)),
       interactions = interactions + 1, updated_at = excluded.updated_at`
  ).run(citizenId, creatorId, topic, delta, now());
}
function citizenActionCountSince(citizenId, kind, since) {
  return db.prepare(
    `SELECT COUNT(*) AS c FROM citizen_ai_reactions
     WHERE citizen_id = ? AND kind = ? AND created_at >= ?`
  ).get(citizenId, kind, since).c;
}
// Ek job chalao: eligible citizen chuno, har ek apna faisla le.
function processCitizenEngineJob(job, options = {}) {
  const cfg = engineCfg();
  const targetType = job.target_type;
  const target = targetType === 'post'
    ? db.prepare('SELECT p.*, u.name AS author_name, u.username AS author_username, u.is_bot AS author_is_bot, u.suspended AS author_suspended FROM posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?').get(job.target_id)
    : db.prepare('SELECT r.*, u.name AS author_name, u.username AS author_username, u.is_bot AS author_is_bot, u.suspended AS author_suspended FROM reels r JOIN users u ON u.id = r.user_id WHERE r.id = ?').get(job.target_id);
  if (!target || target.author_suspended
    || (targetType === 'post' && (target.repost_of_post_id || target.repost_of_reel_id))) {
    db.prepare("UPDATE citizen_engagement_jobs SET status = 'skipped', finished_at = ? WHERE id = ?")
      .run(now(), job.id);
    return { ok: true, skipped: true, actions: [] };
  }
  const understanding = understandPost(target.caption,
    targetType === 'reel' ? 'reel' : target.type);
  const bots = db.prepare(
    `SELECT u.* FROM users u JOIN bot_state bs ON bs.user_id = u.id
     WHERE u.is_bot = 1 AND u.suspended = 0 AND bs.enabled = 1 AND u.id != ?
       AND COALESCE(bs.hidden_from_users, 0) = 0`
  ).all(target.user_id);
  const hourAgo = now() - 3600 * 1000;
  const dayAgo = now() - 24 * 3600 * 1000;
  // Eligibility score: category/pasand/mohalla/memory/personality/mood.
  const scored = bots.map((bot) => {
    const profile = ensureCitizenProfile(bot);
    const interests = profile ? parseJsonList(profile.interests) : [];
    const traits = profile ? parseJsonList(profile.traits) : [];
    let score = 0.12;
    const reasons = [];
    if (bot.bot_category === understanding.category) { score += 0.42; reasons.push('own category'); }
    const interestHit = interests.some((i) => understanding.topic.toLowerCase().includes(i.split(' ')[0].toLowerCase())
      || String(target.caption || '').toLowerCase().includes(i.split(' ')[0].toLowerCase()));
    if (interestHit) { score += 0.18; reasons.push('linked to interest'); }
    if (targetType === 'post' && target.community_id
      && citizenCommunitiesOf(bot.id).some((c) => c.id === target.community_id)) {
      score += 0.22; reasons.push('own neighbourhood');
    }
    const affinity = citizenAffinity(bot.id, target.user_id, understanding.topic);
    if (affinity > 0) { score += Math.min(0.2, affinity * 0.04); reasons.push('old interest (memory)'); }
    if (citizenFriends(bot.id).some((f) => f.id === target.user_id)) {
      score += 0.15; reasons.push('AI friend post');
    }
    const persona = botPersonaOf(bot).id;
    if (persona === 'energetic' || persona === 'funny') score += 0.08;
    if (persona === 'calm') score -= 0.05;
    const mood = citizenMoodOf(profile).id;
    if (mood === 'utsuk' || mood === 'mazedaar' || mood === 'joshila') score += 0.06;
    if (mood === 'shant' || mood === 'soch') score -= 0.03;
    if (traits.some((t) => /friendly|cheerful|curious/.test(t))) score += 0.04;
    // Thoda apna-apna random, taaki har baar wahi citizen na aayein.
    score += engineRoll(`elig:${bot.id}:${targetType}:${target.id}`) * 0.18;
    return { bot, score, reasons, persona };
  }).sort((a, b) => b.score - a.score);
  const maxCitizens = target.author_is_bot
    ? Math.max(1, Math.ceil(cfg.maxCitizens / 2)) : cfg.maxCitizens;
  // Spam seema par pahunche citizen chune hi na jayein — dusre citizen aayein.
  const chosen = scored.filter((s) => s.score >= 0.3
    && db.prepare(
      `SELECT COUNT(*) AS c FROM citizen_ai_reactions
       WHERE citizen_id = ? AND kind != 'ignore' AND created_at >= ?`
    ).get(s.bot.id, hourAgo).c < 10).slice(0, maxCitizens);
  const actions = [];
  const takenBodies = new Set(db.prepare(
    `SELECT body FROM citizen_ai_reactions
     WHERE target_type = ? AND target_id = ? AND kind = 'comment' AND body IS NOT NULL`
  ).all(targetType, target.id).map((r) => r.body));
  let commentsDone = takenBodies.size;
  let sharesDone = db.prepare(
    `SELECT COUNT(*) AS c FROM citizen_ai_reactions
     WHERE target_type = ? AND target_id = ? AND kind = 'share'`
  ).get(targetType, target.id).c;
  const record = (bot, kind, body, extra = {}) => {
    const info = db.prepare(
      `INSERT OR IGNORE INTO citizen_ai_reactions
         (citizen_id, target_type, target_id, kind, body, share_post_id,
          community_id, reason, score, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(bot.id, targetType, target.id, kind, body || null,
      extra.sharePostId || null, extra.communityId || null,
      extra.reason || null, extra.score || null, now());
    if (info.changes) {
      actions.push({ citizenId: bot.id, username: bot.username, kind, body: body || null });
      return true;
    }
    return false; // duplicate — pehle se ho chuka hai
  };
  for (const entry of chosen) {
    const { bot, score, reasons } = entry;
    const reason = reasons.join(', ') || 'dilchaspi';
    const already = db.prepare(
      `SELECT kind FROM citizen_ai_reactions
       WHERE citizen_id = ? AND target_type = ? AND target_id = ?`
    ).all(bot.id, targetType, target.id).map((r) => r.kind);
    if (already.length) continue; // is post par faisla pehle ho chuka
    // Spam limit: ghante/din ki seema
    const hourActions = db.prepare(
      `SELECT COUNT(*) AS c FROM citizen_ai_reactions
       WHERE citizen_id = ? AND kind != 'ignore' AND created_at >= ?`
    ).get(bot.id, hourAgo).c;
    if (hourActions >= 10) { record(bot, 'ignore', null, { reason: 'spam limit (per hour)', score }); continue; }
    const pReact = Math.min(0.92, cfg.react * (0.55 + score));
    const pComment = Math.min(0.85, cfg.comment * (0.45 + score)
      * (understanding.isQuestion ? 1.35 : 1));
    const pShare = cfg.share * (0.4 + score);
    let didSomething = false;
    // React (AI reaction — insaan ke like se alag)
    if (engineRoll(`react:${bot.id}:${targetType}:${target.id}`) < pReact
      && citizenActionCountSince(bot.id, 'react', dayAgo) < 40) {
      if (record(bot, 'react', null, { reason, score })) {
        didSomething = true;
        bumpCitizenAffinity(bot.id, target.user_id, understanding.topic, 1);
      }
    }
    // Comment (AI Citizen nishan ke saath, alag record)
    if (commentsDone < cfg.maxComments
      && engineRoll(`comment:${bot.id}:${targetType}:${target.id}`) < pComment
      && citizenActionCountSince(bot.id, 'comment', hourAgo) < 3
      && citizenActionCountSince(bot.id, 'comment', dayAgo) < 15) {
      const recentOwn = db.prepare(
        `SELECT body FROM citizen_ai_reactions
         WHERE citizen_id = ? AND kind = 'comment' AND body IS NOT NULL
         ORDER BY id DESC LIMIT 20`).all(bot.id).map((r) => r.body);
      const taken = new Set([...takenBodies, ...recentOwn]);
      const body = citizenCommentText(bot, understanding, target.author_name, taken);
      if (body && record(bot, 'comment', body, { reason, score })) {
        didSomething = true;
        commentsDone += 1;
        takenBodies.add(body);
        bumpCitizenAffinity(bot.id, target.user_id, understanding.topic, 2);
        addCitizenDiary(bot.id, 'baat-cheet',
          `Commented on ${target.author_name} ${understanding.topic} ${targetType === 'reel' ? 'reel' : 'post'} today: "${body.slice(0, 90)}"`);
        if (!target.author_is_bot) {
          notify(target.user_id, bot.id,
            targetType === 'reel' ? 'reel_comment' : 'comment',
            targetType === 'post' ? target.id : null, null,
            `🤖 AI Citizen commented: ${body.slice(0, 110)}`,
            null, null, targetType === 'reel' ? target.id : null, null);
        }
      }
    }
    // Share: apne mohalle me repost, apni chhoti ray ke saath (seemit)
    if (sharesDone < 1 && !target.author_is_bot
      && engineRoll(`share:${bot.id}:${targetType}:${target.id}`) < pShare
      && citizenActionCountSince(bot.id, 'share', dayAgo) < 3) {
      const home = citizenCommunitiesOf(bot.id)[0];
      if (home) {
        const opinionBank = [
          `My neighbourhood should also see this ${understanding.topic} ${targetType === 'reel' ? 'reel' : 'post'}!`,
          `This point by ${target.author_name} is worth discussing in ${home.name} 👀`,
          `If you like ${understanding.topic}, do watch this, friends!`,
        ];
        const opinion = opinionBank[Math.floor(
          engineRoll(`sharetext:${bot.id}:${target.id}`) * opinionBank.length)];
        const link = targetType === 'reel' ? `/?r=${target.id}` : `/?p=${target.id}`;
        const caption = `🤖 AI Citizen share: ${opinion}\n@${target.author_username} original ${targetType === 'reel' ? 'reel' : 'post'}: ${link}`;
        if (!wordFilterHit(caption)) {
          const info = db.prepare(
            `INSERT INTO posts (user_id, type, caption, community_id,
               repost_of_post_id, repost_of_reel_id, created_at)
             VALUES (?, 'text', ?, ?, ?, ?, ?)`
          ).run(bot.id, caption, home.id,
            targetType === 'post' ? target.id : null,
            targetType === 'reel' ? target.id : null, now());
          const sharePostId = Number(info.lastInsertRowid);
          if (record(bot, 'share', opinion, {
            reason, score, sharePostId, communityId: home.id,
          })) {
            didSomething = true;
            sharesDone += 1;
            bumpCitizenAffinity(bot.id, target.user_id, understanding.topic, 2);
            addCitizenDiary(bot.id, 'din',
              `Shared ${target.author_name} ${understanding.topic} post in my neighbourhood ${home.name} today.`);
          } else {
            db.prepare('DELETE FROM posts WHERE id = ?').run(sharePostId);
          }
        }
      }
    }
    if (!didSomething) {
      record(bot, 'ignore', null, { reason: `decision: ignore (${reason})`, score });
      bumpCitizenAffinity(bot.id, target.user_id, understanding.topic, -0.2);
    }
  }
  db.prepare(
    `UPDATE citizen_engagement_jobs
     SET status = 'done', finished_at = ?, understanding = ? WHERE id = ?`
  ).run(now(), JSON.stringify(understanding), job.id);
  return { ok: true, understanding, chosen: chosen.length, actions };
}
function processCitizenEngineJobs(options = {}) {
  const settings = engineSettings();
  if (!settings.enabled && !options.force) return { ran: 0, reason: 'engine is off' };
  if (!settings.enabled) return { ran: 0, reason: 'engine is off' };
  scanCitizenEngineJobs();
  const cfg = engineCfg();
  const limit = options.limit || cfg.jobsPerTick;
  const jobs = db.prepare(
    `SELECT * FROM citizen_engagement_jobs
     WHERE status = 'queued' AND (? = 1 OR run_at <= ?)
     ORDER BY run_at ASC, id ASC LIMIT ?`
  ).all(options.force ? 1 : 0, now(), limit);
  let ran = 0;
  const results = [];
  for (const job of jobs) {
    db.prepare(
      "UPDATE citizen_engagement_jobs SET status = 'running', attempts = attempts + 1 WHERE id = ?"
    ).run(job.id);
    try {
      results.push(processCitizenEngineJob(job, options));
      ran += 1;
    } catch (e) {
      console.error('citizen engine job fail', e);
      db.prepare(
        `UPDATE citizen_engagement_jobs SET status = ?, error = ?, finished_at = ?
         WHERE id = ?`
      ).run(job.attempts >= 2 ? 'failed' : 'queued',
        String(e && e.message || e).slice(0, 300), now(), job.id);
    }
  }
  return { ran, results };
}
function citizenEngineAdminView() {
  const settings = engineSettings();
  const count = (sql, ...args) => db.prepare(sql).get(...args).c;
  const dayStart = istDayStart(now());
  const recent = db.prepare(
    `SELECT r.*, u.username, u.name FROM citizen_ai_reactions r
     JOIN users u ON u.id = r.citizen_id
     WHERE r.kind != 'ignore' ORDER BY r.id DESC LIMIT 20`).all();
  return {
    enabled: settings.enabled,
    speed: settings.speed,
    speeds: Object.entries(ENGINE_SPEEDS).map(([id, s]) => ({ id, label: s.label })),
    note: 'AI reactions/comments/shares are always counted separately from human like/comment numbers. Understanding is rule/keyword based, not a real AI model.',
    stats: {
      queuedJobs: count("SELECT COUNT(*) AS c FROM citizen_engagement_jobs WHERE status IN ('queued','running')"),
      doneJobs: count("SELECT COUNT(*) AS c FROM citizen_engagement_jobs WHERE status = 'done'"),
      failedJobs: count("SELECT COUNT(*) AS c FROM citizen_engagement_jobs WHERE status = 'failed'"),
      reactionsToday: count("SELECT COUNT(*) AS c FROM citizen_ai_reactions WHERE kind = 'react' AND created_at >= ?", dayStart),
      commentsToday: count("SELECT COUNT(*) AS c FROM citizen_ai_reactions WHERE kind = 'comment' AND created_at >= ?", dayStart),
      sharesToday: count("SELECT COUNT(*) AS c FROM citizen_ai_reactions WHERE kind = 'share' AND created_at >= ?", dayStart),
      ignoresToday: count("SELECT COUNT(*) AS c FROM citizen_ai_reactions WHERE kind = 'ignore' AND created_at >= ?", dayStart),
    },
    recentActions: recent.map((r) => ({
      id: r.id, citizen: r.name, username: r.username, kind: r.kind,
      targetType: r.target_type, targetId: r.target_id, body: r.body,
      reason: r.reason, createdAt: r.created_at, isAiCitizen: true,
    })),
  };
}

// ---------------------------------------------------------- traffic mode + scheduler
// Owner ek saath sab bot ki raftaar tay karta hai. Har bot alag-alag samay par
// post karta hai (stagger + random jitter), feed hamesha taaza lagti hai,
// spam jaisa nahi lagta.
const BOT_TRAFFIC_MODES = {
  slow: { frequency: 'slow', windowMs: 12 * 3600 * 1000, perTick: 2, label: 'Slow' },
  normal: { frequency: 'normal', windowMs: 5 * 3600 * 1000, perTick: 3, label: 'Normal' },
  fast: { frequency: 'fast', windowMs: 90 * 60 * 1000, perTick: 5, label: 'Fast' },
};
function botTrafficMode() {
  const mode = getSetting('bot_traffic_mode');
  return BOT_TRAFFIC_MODES[mode] ? mode : 'normal';
}
function staggerBotNextPosts(mode, onlyEnabled = true) {
  const cfg = BOT_TRAFFIC_MODES[mode] || BOT_TRAFFIC_MODES.normal;
  const bots = db.prepare(
    `SELECT u.id FROM users u JOIN bot_state bs ON bs.user_id = u.id
     WHERE u.is_bot = 1 AND u.suspended = 0 ${onlyEnabled ? 'AND bs.enabled = 1' : ''}
     ORDER BY u.id ASC`).all();
  const t = now();
  bots.forEach((bot, i) => {
    const slot = bots.length ? (i + Math.random()) / bots.length : 0;
    const next = t + Math.max(60 * 1000, Math.round(slot * cfg.windowMs));
    db.prepare(
      'UPDATE bot_state SET frequency = ?, next_post_at = ?, updated_at = ? WHERE user_id = ?'
    ).run(cfg.frequency, next, t, bot.id);
  });
  return bots.length;
}
let botSchedulerTimer = null;
async function runBotScheduler() {
  return; // bot scheduler band — saare bot delete ho gaye hain
  try {
    rotateDueBotAvatars();
    processCitizenEngineJobs();
    const cfg = BOT_TRAFFIC_MODES[botTrafficMode()];
    const due = db.prepare(
      `SELECT u.* FROM bot_state bs JOIN users u ON u.id = bs.user_id
       WHERE bs.enabled = 1 AND bs.frequency != 'off' AND u.suspended = 0
         AND bs.next_post_at IS NOT NULL AND bs.next_post_at <= ?
       ORDER BY bs.next_post_at ASC`
    ).all(now());
    // Ek minute me seemit bot hi post karein, baaki thoda aage khisak jayein.
    const batch = due.slice(0, cfg.perTick);
    for (const bot of due.slice(cfg.perTick)) {
      db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
        .run(now() + (3 + Math.random() * 12) * 60 * 1000, now(), bot.id);
    }
    for (const bot of batch) {
      const result = isTrendBot(bot)
        ? await publishTrendBotContent(bot) : publishBotContent(bot);
      if (!result.ok) {
        const state = ensureBotState(bot.id);
        const delay = botNextDelayMs(state.frequency) || 6 * 3600 * 1000;
        db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
          .run(now() + delay, now(), bot.id);
      }
    }
  } catch (e) { console.error('bot scheduler fail', e); }
}
function startBotScheduler() {
  return; // bot scheduler band — saare bot delete ho gaye hain
  if (botSchedulerTimer || NODE_ENV === 'test' || process.env.BOTS_SCHEDULER === 'off') return;
  resumeBotJobs();
  // Restart ke baad: jo bot due hain unhe ek saath mat maro — pehle kuch abhi,
  // baaki agle kuch ghanton me bikhre hue (catch-up stagger).
  try {
    const cfg = BOT_TRAFFIC_MODES[botTrafficMode()];
    const due = db.prepare(
      `SELECT u.id FROM bot_state bs JOIN users u ON u.id = bs.user_id
       WHERE bs.enabled = 1 AND bs.frequency != 'off' AND u.suspended = 0
         AND bs.next_post_at IS NOT NULL AND bs.next_post_at <= ?
       ORDER BY bs.next_post_at ASC`).all(now());
    due.slice(cfg.perTick).forEach((bot, i) => {
      const spread = Math.min(cfg.windowMs / 2, 3 * 3600 * 1000);
      const next = now() + Math.round(((i + Math.random()) / Math.max(1, due.length)) * spread)
        + 5 * 60 * 1000;
      db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
        .run(next, now(), bot.id);
    });
  } catch (e) { console.error('bot catch-up stagger fail', e); }
  runBotScheduler().catch((e) => console.error('bot scheduler fail', e));
  botSchedulerTimer = setInterval(runBotScheduler, 60 * 1000);
  if (botSchedulerTimer.unref) botSchedulerTimer.unref();
}
function botAdminView(bot) {
  const state = ensureBotState(bot.id);
  const customCount = db.prepare(
    'SELECT COUNT(*) AS c FROM bot_content WHERE user_id = ?').get(bot.id).c;
  const def = botDefByCategory(bot.bot_category);
  return {
    ...adminUserView(bot),
    category: bot.bot_category || 'custom',
    enabled: !!state.enabled,
    hiddenFromUsers: !!state.hidden_from_users,
    frequency: state.frequency,
    lastPostAt: state.last_post_at,
    nextPostAt: state.next_post_at,
    totalPosts: state.total_posts,
    postCount: db.prepare('SELECT COUNT(*) AS c FROM posts WHERE user_id = ?').get(bot.id).c,
    statusCount: db.prepare(
      'SELECT COUNT(*) AS c FROM statuses WHERE user_id = ? AND expires_at > ?').get(bot.id, now()).c,
    followersCount: db.prepare(
      'SELECT COUNT(*) AS c FROM follows WHERE following_id = ?').get(bot.id).c,
    persona: state.persona || 'friendly',
    avatarSource: state.avatar_source || 'generated',
    avatarVariant: state.avatar_variant || 0,
    avatarGeneratedAt: state.avatar_generated_at || null,
    avatarNextChangeAt: state.avatar_next_change_at || null,
    contentTypes: botContentTypesOf(bot),
    mediaCounts: {
      image: db.prepare("SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND type = 'image'").get(bot.id).c,
      video: db.prepare("SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND type = 'video'").get(bot.id).c,
      reel: db.prepare('SELECT COUNT(*) AS c FROM reels WHERE user_id = ?').get(bot.id).c,
    },
    jobs: {
      queued: db.prepare("SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE user_id = ? AND status IN ('queued','running')").get(bot.id).c,
      done: db.prepare("SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE user_id = ? AND status = 'done'").get(bot.id).c,
      failed: db.prepare("SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE user_id = ? AND status = 'failed'").get(bot.id).c,
    },
    contentCount: customCount || (def ? def.lines.length : 0),
    customContentCount: customCount,
    contentSource: customCount ? 'custom' : (def ? 'library' : 'none'),
    health: (() => {
      const failed = db.prepare(
        "SELECT error, finished_at FROM bot_generation_jobs WHERE user_id = ? AND status = 'failed' ORDER BY id DESC LIMIT 1").get(bot.id);
      const status = bot.suspended ? 'suspend'
        : !state.enabled ? 'pause'
          : (failed || state.trend_last_error) ? 'dikkat' : 'theek';
      return {
        status,
        lastPostAt: state.last_post_at || null,
        failedJobs: db.prepare(
          "SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE user_id = ? AND status = 'failed'").get(bot.id).c,
        queuedJobs: db.prepare(
          "SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE user_id = ? AND status IN ('queued','running')").get(bot.id).c,
        lastError: (failed && failed.error) || state.trend_last_error || null,
      };
    })(),
    trend: isTrendBot(bot) ? {
      sourceEnabled: !!state.trend_source_enabled,
      sources: TREND_BOT_SOURCES[bot.bot_category].map((x) => x.label),
      lastCheckedAt: state.trend_last_checked_at || null,
      lastError: state.trend_last_error || null,
      seenCount: db.prepare(
        'SELECT COUNT(*) AS c FROM bot_trend_seen WHERE user_id = ?').get(bot.id).c,
    } : null,
  };
}
function getBotOr404(req, res) {
  const bot = db.prepare('SELECT * FROM users WHERE id = ? AND is_bot = 1')
    .get(Number(req.params.id));
  if (!bot) {
    res.status(404).json({ ok: false, error: 'Bot not found.' });
    return null;
  }
  return bot;
}
// ---------------------------------------------------------- AI Bot Factory
// Owner ek tap me jitne chahe bot bana sakta hai (ek baar me 20 tak), har bot
// alag category/persona/content-type wala. Bot khud original image/video
// generate karke upload karta hai — kahin se kuch download nahi hota.
function botJobView(job) {
  const mediaUrl = job.reel_id ? `/api/reels/${job.reel_id}/media`
    : job.post_id ? `/api/posts/${job.post_id}/media`
      : job.status_id ? `/api/statuses/${job.status_id}/media` : null;
  return {
    id: job.id, botId: job.user_id, botUsername: job.username, botName: job.name,
    kind: job.kind, status: job.status, body: job.body, mediaUrl,
    postId: job.post_id, statusId: job.status_id, reelId: job.reel_id,
    error: job.error || null, createdAt: job.created_at,
    startedAt: job.started_at, finishedAt: job.finished_at,
  };
}
app.get('/api/admin/bots/factory', requireAuth, requireAdmin, (req, res) => {
  const count = (sql, ...args) => db.prepare(sql).get(...args).c;
  const jobs = db.prepare(
    `SELECT j.*, u.username, u.name FROM bot_generation_jobs j
     JOIN users u ON u.id = j.user_id ORDER BY j.id DESC LIMIT 30`).all();
  res.json({
    ok: true,
    categories: BOT_CATEGORIES,
    personas: BOT_PERSONAS.map(({ id, label }) => ({ id, label })),
    contentTypes: BOT_CONTENT_TYPES,
    trafficMode: botTrafficMode(),
    ffmpegAvailable: !!(FFMPEG_BIN && BOT_FONT),
    stats: {
      totalBots: count('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1'),
      enabledBots: count(
        `SELECT COUNT(*) AS c FROM users u JOIN bot_state bs ON bs.user_id = u.id
         WHERE u.is_bot = 1 AND bs.enabled = 1 AND u.suspended = 0`),
      postsToday: count(
        `SELECT COUNT(*) AS c FROM posts p JOIN users u ON u.id = p.user_id
         WHERE u.is_bot = 1 AND p.created_at >= ?`, istDayStart(now())),
      jobsQueued: count(
        "SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE status IN ('queued','running')"),
      jobsDone: count("SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE status = 'done'"),
      jobsFailed: count("SELECT COUNT(*) AS c FROM bot_generation_jobs WHERE status = 'failed'"),
    },
    jobs: jobs.map(botJobView),
  });
});
app.post('/api/admin/bots/factory', requireAuth, requireAdmin, (req, res) => {
  return res.status(403).json({ ok: false, code: 'bots_deleted', error: BOTS_DELETED_MESSAGE });
  const body = req.body || {};
  const category = String(body.category || '').trim().toLowerCase();
  const def = botDefByCategory(category);
  if (!def || !BOT_CATEGORIES.some((c) => c.id === category)) {
    return res.status(400).json({
      ok: false,
      error: `Choose a category from: ${BOT_CATEGORIES.map((c) => c.id).join(', ')}`,
    });
  }
  const count = Math.floor(Number(body.count) || 1);
  if (count < 1 || count > 20) {
    return res.status(400).json({ ok: false, error: 'Create 1 to 20 bots at a time.' });
  }
  const persona = BOT_PERSONAS.some((p) => p.id === body.persona) ? body.persona : 'friendly';
  const frequency = BOT_FREQUENCIES[body.frequency] !== undefined && body.frequency !== 'off'
    ? body.frequency : 'normal';
  let contentTypes = parseBotContentTypes(body.contentTypes);
  if (!contentTypes.length) contentTypes = ['text', 'image', 'status'];
  const totalBots = db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1').get().c;
  if (totalBots + count > 200) {
    return res.status(400).json({
      ok: false,
      error: 'The bot limit is 200. Remove some old bots first, then create new ones.',
    });
  }
  const pool = BOT_NAME_POOLS[category] || [def.name];
  const cfg = BOT_TRAFFIC_MODES[botTrafficMode()];
  const created = [];
  for (let i = 0; i < count; i++) {
    // Username auto: category + number, khaali wala dhundho.
    let username = null;
    for (let n = 1; n < 10000; n++) {
      const candidate = n === 1 && !db.prepare('SELECT id FROM users WHERE username = ?').get(def.username)
        ? def.username : `${category}bot${n}`;
      if (candidate.length <= 20
        && !db.prepare('SELECT id FROM users WHERE username = ?').get(candidate)) {
        username = candidate;
        break;
      }
    }
    if (!username) break;
    const name = pool[(totalBots + i) % pool.length];
    // Naye bot bhi alag-alag samay par pehli post karein (stagger).
    const nextPostAt = now() + Math.round(((i + Math.random()) / count) * cfg.windowMs)
      + 2 * 60 * 1000;
    const bot = createBotUser({
      username,
      name: name === def.name && username !== def.username ? `${name} ${username.replace(/\D/g, '')}`.trim() : name,
      category,
      about: def.about,
      effectFrame: def.effectFrame, effectName: def.effectName, effectBg: def.effectBg,
      persona, contentTypes, frequency, nextPostAt,
    });
    created.push(bot);
  }
  auditAdmin(req, 'bot.factory_create', 'user', created.length ? created[0].id : null,
    `${created.length} bot (${category}, persona=${persona}, types=${contentTypes.join('+')}, frequency=${frequency}): ${created.map((b) => '@' + b.username).join(' ')}`);
  res.json({
    ok: true,
    bots: created.map((b) => botAdminView(
      db.prepare('SELECT * FROM users WHERE id = ?').get(b.id))),
    message: `${created.length} new bots created. Each bot will post at a different time.`,
  });
});
app.post('/api/admin/bots/traffic', requireAuth, requireAdmin, (req, res) => {
  return res.status(403).json({ ok: false, code: 'bots_deleted', error: BOTS_DELETED_MESSAGE });
  const mode = String((req.body && req.body.mode) || '').trim().toLowerCase();
  if (!BOT_TRAFFIC_MODES[mode]) {
    return res.status(400).json({ ok: false, error: 'Keep the traffic mode as slow, normal or fast.' });
  }
  setSetting('bot_traffic_mode', mode);
  const affected = staggerBotNextPosts(mode);
  auditAdmin(req, 'bot.traffic_mode', 'settings', null,
    `mode=${mode}, ${affected} bots staggered`);
  res.json({
    ok: true, trafficMode: mode, affected,
    message: `Traffic mode set to ${BOT_TRAFFIC_MODES[mode].label}. ${affected} bots will post at different times.`,
  });
});

// ---------------------------------------------------------- bot bulk control
// Owner ke paas alag-alag power: pause, suspend, delete — ek bot, ek category
// ke saare bot, ya saare bot ek saath. Confirmation is required to delete.
function pauseBot(bot, paused) {
  const state = ensureBotState(bot.id);
  if (paused) {
    db.prepare('UPDATE bot_state SET enabled = 0, next_post_at = NULL, updated_at = ? WHERE user_id = ?')
      .run(now(), bot.id);
  } else {
    const frequency = state.frequency === 'off' ? 'normal' : state.frequency;
    const delay = botNextDelayMs(frequency) || 3600 * 1000;
    db.prepare(
      'UPDATE bot_state SET enabled = 1, frequency = ?, next_post_at = ?, updated_at = ? WHERE user_id = ?'
    ).run(frequency, now() + Math.min(delay, 30 * 60 * 1000), now(), bot.id);
  }
}
function suspendBot(bot, suspended) {
  if (suspended) {
    db.prepare('UPDATE users SET suspended = 1, suspended_at = ? WHERE id = ?').run(now(), bot.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(bot.id);
    const set = presence.get(bot.id);
    if (set) {
      for (const sid of [...set]) {
        const sock = io.sockets.sockets.get(sid);
        if (sock) sock.disconnect(true);
      }
    }
  } else {
    db.prepare('UPDATE users SET suspended = 0, suspended_at = NULL WHERE id = ?').run(bot.id);
  }
}
function deleteBot(bot, keepPosts) {
  if (keepPosts) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(bot.id);
    db.prepare(
      "UPDATE bot_state SET enabled = 0, frequency = 'off', next_post_at = NULL, updated_at = ? WHERE user_id = ?"
    ).run(now(), bot.id);
    return 'retired';
  }
  cleanupUserMediaFiles(bot.id);
  db.prepare('DELETE FROM messages WHERE sender_id = ?').run(bot.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(bot.id);
  return 'deleted';
}
app.post('/api/admin/bots/bulk', requireAuth, requireAdmin, (req, res) => {
  const body = req.body || {};
  const action = String(body.action || '').trim().toLowerCase();
  const category = body.category ? String(body.category).trim().toLowerCase().slice(0, 30) : null;
  const keepPosts = !!body.keepPosts;
  if (!['pause', 'resume', 'suspend', 'unsuspend', 'delete', 'post-now', 'hide', 'show'].includes(action)) {
    return res.status(400).json({ ok: false, error: 'Keep the action as pause, resume, suspend, unsuspend, delete, post-now, hide or show.' });
  }
  if (action === 'delete' && body.confirm !== true) {
    return res.status(400).json({ ok: false, error: 'Confirmation is required to delete.' });
  }
  const bots = category
    ? db.prepare('SELECT * FROM users WHERE is_bot = 1 AND bot_category = ? ORDER BY id ASC').all(category)
    : db.prepare('SELECT * FROM users WHERE is_bot = 1 ORDER BY id ASC').all();
  if (!bots.length) {
    return res.json({
      ok: true, action, category, done: 0, skipped: 0,
      message: '🗑️ All bots have been deleted — there is not a single bot left.',
    });
  }
  let done = 0;
  let skipped = 0;
  bots.forEach((bot, i) => {
    if (action === 'pause') { pauseBot(bot, true); done += 1; }
    else if (action === 'resume') { pauseBot(bot, false); done += 1; }
    else if (action === 'suspend') { suspendBot(bot, true); done += 1; }
    else if (action === 'unsuspend') { suspendBot(bot, false); done += 1; }
    else if (action === 'delete') { deleteBot(bot, keepPosts); done += 1; }
    else if (action === 'hide' || action === 'show') {
      ensureBotState(bot.id);
      db.prepare('UPDATE bot_state SET hidden_from_users = ?, updated_at = ? WHERE user_id = ?')
        .run(action === 'hide' ? 1 : 0, now(), bot.id);
      done += 1;
    }
    else if (action === 'post-now') {
      const state = ensureBotState(bot.id);
      if (!state.enabled || bot.suspended) { skipped += 1; return; }
      // Sab ek saath nahi: pehla abhi, baaki har 3 minute par (stagger).
      db.prepare('UPDATE bot_state SET next_post_at = ?, updated_at = ? WHERE user_id = ?')
        .run(now() + i * 3 * 60 * 1000, now(), bot.id);
      done += 1;
    }
  });
  const scope = category ? `"${category}" category` : 'All';
  auditAdmin(req, `bot.bulk_${action.replace('-', '_')}`, 'user', null,
    `${scope} ${done} bots: ${action}${action === 'delete' ? (keepPosts ? ' (posts kept)' : ' (deleted with posts)') : ''}${skipped ? `, ${skipped} skipped` : ''}`);
  const labels = {
    pause: 'paused', resume: 'resumed', suspend: 'suspended',
    unsuspend: 'unsuspended', 'post-now': 'queued to post (at different times)',
    delete: keepPosts ? 'retired, posts kept' : 'deleted with their posts',
    hide: 'hidden from other users (admin will see them, they will keep posting)',
    show: 'visible to other users again',
  };
  res.json({
    ok: true, action, category, done, skipped,
    message: `${scope} ${done} bot ${labels[action]}${skipped ? ` (${skipped} paused/suspended ones skipped)` : ''}.`,
  });
});
app.get('/api/admin/bots', requireAuth, requireAdmin, (req, res) => {
  let bots = db.prepare('SELECT * FROM users WHERE is_bot = 1 ORDER BY id ASC').all();
  const category = req.query.category ? String(req.query.category).trim().toLowerCase() : null;
  const q = req.query.q ? String(req.query.q).trim().toLowerCase() : null;
  if (category) bots = bots.filter((b) => (b.bot_category || 'custom') === category);
  if (q) {
    bots = bots.filter((b) => [b.name, b.username, b.bot_category]
      .some((x) => String(x || '').toLowerCase().includes(q)));
  }
  const categories = [...new Set(db.prepare(
    'SELECT DISTINCT bot_category FROM users WHERE is_bot = 1').all()
    .map((r) => r.bot_category || 'custom'))].sort();
  res.json({ ok: true, bots: bots.map(botAdminView), categories });
});
app.post('/api/admin/bots', requireAuth, requireAdmin, (req, res) => {
  return res.status(403).json({ ok: false, code: 'bots_deleted', error: BOTS_DELETED_MESSAGE });
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const username = String(body.username || '').trim().toLowerCase().replace(/^@/, '');
  const category = String(body.category || 'custom').trim().toLowerCase().slice(0, 30) || 'custom';
  const about = String(body.about || '').trim().slice(0, 140)
    || 'OpenTalk official bot — original content. The bot does not reply.';
  if (name.length < 1 || name.length > 50) {
    return res.status(400).json({ ok: false, error: 'Keep the bot name between 1 and 50 characters.' });
  }
  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ ok: false, error: 'Username must be 3-20 characters, only small letters, numbers and _ are allowed.' });
  }
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
    return res.status(409).json({ ok: false, error: 'This @username is already taken. Choose another one.' });
  }
  const lines = Array.isArray(body.lines)
    ? body.lines.map((x) => String(x).trim()).filter(Boolean).slice(0, 200)
    : String(body.lines || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 200);
  if (lines.some((x) => x.length > 1000)) {
    return res.status(400).json({ ok: false, error: 'Keep each content line under 1000 characters.' });
  }
  const def = botDefByCategory(category);
  const bot = createBotUser({
    username, name, category, about,
    effectFrame: def ? def.effectFrame : 'blue-gradient',
    effectName: def ? def.effectName : 'neon-blue',
    effectBg: def ? def.effectBg : 'ocean',
  });
  const ins = db.prepare(
    'INSERT INTO bot_content (user_id, body, created_at) VALUES (?, ?, ?)');
  for (const line of lines) ins.run(bot.id, line, now());
  if (body.frequency && BOT_FREQUENCIES[body.frequency] !== undefined) {
    const delay = botNextDelayMs(body.frequency);
    db.prepare('UPDATE bot_state SET frequency = ?, next_post_at = ?, updated_at = ? WHERE user_id = ?')
      .run(body.frequency, delay ? now() + delay : null, now(), bot.id);
  }
  auditAdmin(req, 'bot.create', 'user', bot.id, `@${username} (${category}, ${lines.length} lines)`);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  res.json({ ok: true, bot: botAdminView(fresh), message: 'New bot created.' });
});
app.patch('/api/admin/bots/:id', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const body = req.body || {};
  const changes = [];
  if (body.enabled !== undefined || body.frequency !== undefined) {
    const state = ensureBotState(bot.id);
    const enabled = body.enabled !== undefined ? !!body.enabled : !!state.enabled;
    const frequency = body.frequency !== undefined
      ? String(body.frequency).trim().toLowerCase() : state.frequency;
    if (!Object.prototype.hasOwnProperty.call(BOT_FREQUENCIES, frequency)) {
      return res.status(400).json({ ok: false, error: 'Keep the frequency as off, slow, normal or fast.' });
    }
    const delay = enabled ? botNextDelayMs(frequency) : null;
    db.prepare(
      'UPDATE bot_state SET enabled = ?, frequency = ?, next_post_at = ?, updated_at = ? WHERE user_id = ?'
    ).run(enabled ? 1 : 0, frequency, delay ? now() + delay : null, now(), bot.id);
    changes.push(enabled ? 'Bot turned on' : 'Bot turned off');
    auditAdmin(req, enabled ? 'bot.enable' : 'bot.disable', 'user', bot.id,
      `@${bot.username}: frequency=${frequency}`);
  }
  if (body.name !== undefined || body.about !== undefined || body.category !== undefined) {
    const name = body.name !== undefined ? String(body.name).trim() : bot.name;
    const about = body.about !== undefined ? String(body.about).trim() : (bot.about || '');
    const category = body.category !== undefined
      ? String(body.category).trim().toLowerCase().slice(0, 30) : bot.bot_category;
    if (name.length < 1 || name.length > 50) {
      return res.status(400).json({ ok: false, error: 'Keep the bot name between 1 and 50 characters.' });
    }
    if (about.length > 140) {
      return res.status(400).json({ ok: false, error: 'Keep the bio under 140 characters.' });
    }
    if (!category) {
      return res.status(400).json({ ok: false, error: 'The category cannot be empty.' });
    }
    db.prepare('UPDATE users SET name = ?, about = ?, bot_category = ? WHERE id = ?')
      .run(name, about, category, bot.id);
    changes.push('Name/bio/category changed');
    auditAdmin(req, 'bot.profile', 'user', bot.id, `@${bot.username}: ${name} (${category})`);
  }
  if (body.avatar !== undefined) {
    if (body.avatar === null || body.avatar === '') {
      generateBotAvatar(bot, { force: true });
      changes.push('Photo removed, new generated DP applied');
      auditAdmin(req, 'bot.avatar', 'user', bot.id, `@${bot.username}: photo hatayi, generated DP lagi`);
    } else {
      const match = typeof body.avatar === 'string'
        ? /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(body.avatar.trim()) : null;
      if (!match) {
        return res.status(400).json({ ok: false, error: 'The photo must be JPEG, PNG or WebP.' });
      }
      const bytes = Buffer.from(match[2], 'base64');
      const sigOk = match[1] === 'jpeg' ? (bytes[0] === 0xff && bytes[1] === 0xd8)
        : match[1] === 'png'
          ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          : (bytes.subarray(0, 4).toString('ascii') === 'RIFF'
            && bytes.subarray(8, 12).toString('ascii') === 'WEBP');
      if (!sigOk || bytes.length < 50 || bytes.length > 300 * 1024) {
        return res.status(400).json({ ok: false, error: 'Keep the photo real and under 300 KB.' });
      }
      db.prepare('UPDATE users SET avatar = ?, avatar_updated_at = ? WHERE id = ?')
        .run(`data:image/${match[1]};base64,${match[2]}`, now(), bot.id);
      // Owner ki photo: auto DP change isse kabhi nahi badlega.
      db.prepare(
        `UPDATE bot_state SET avatar_source = 'owner', avatar_next_change_at = NULL,
           updated_at = ? WHERE user_id = ?`).run(now(), bot.id);
      changes.push('Photo changed (owner photo is safe)');
      auditAdmin(req, 'bot.avatar', 'user', bot.id, `@${bot.username}: photo badli`);
    }
  }
  if (body.hiddenFromUsers !== undefined) {
    const hidden = !!body.hiddenFromUsers;
    ensureBotState(bot.id);
    db.prepare('UPDATE bot_state SET hidden_from_users = ?, updated_at = ? WHERE user_id = ?')
      .run(hidden ? 1 : 0, now(), bot.id);
    changes.push(hidden
      ? 'Bot hidden from other users (admin will see it, it will keep posting)'
      : 'Bot is visible to other users again');
    auditAdmin(req, hidden ? 'bot.hide' : 'bot.show', 'user', bot.id,
      `@${bot.username}: ${hidden ? 'dusre users se chhupaya' : 'dusre users ko dikhaya'}`);
  }
  if (body.suspended !== undefined) {
    suspendBot(bot, !!body.suspended);
    changes.push(body.suspended ? 'Bot suspended' : 'Bot unsuspended');
    auditAdmin(req, body.suspended ? 'bot.suspend' : 'bot.unsuspend', 'user', bot.id,
      `@${bot.username}`);
  }
  if (body.trendSourceEnabled !== undefined) {
    if (!isTrendBot(bot)) {
      return res.status(400).json({ ok: false, error: 'This is not a trend/news bot.' });
    }
    const enabled = !!body.trendSourceEnabled;
    db.prepare('UPDATE bot_state SET trend_source_enabled = ?, updated_at = ? WHERE user_id = ?')
      .run(enabled ? 1 : 0, now(), bot.id);
    changes.push(enabled ? 'News source turned on' : 'News source turned off');
    auditAdmin(req, enabled ? 'bot.trend_source_on' : 'bot.trend_source_off',
      'user', bot.id, `@${bot.username}: trend source ${enabled ? 'chalu' : 'band'}`);
  }
  if (body.persona !== undefined || body.contentTypes !== undefined) {
    const state = ensureBotState(bot.id);
    const persona = body.persona !== undefined ? String(body.persona).trim().toLowerCase() : state.persona;
    if (!BOT_PERSONAS.some((x) => x.id === persona)) {
      return res.status(400).json({
        ok: false,
        error: `Choose a persona from: ${BOT_PERSONAS.map((x) => x.id).join(', ')}`,
      });
    }
    let types = botContentTypesOf(bot);
    if (body.contentTypes !== undefined) {
      types = parseBotContentTypes(body.contentTypes);
      if (!types.length) {
        return res.status(400).json({
          ok: false,
          error: 'Choose at least one content type: text, image, video, status.',
        });
      }
    }
    db.prepare('UPDATE bot_state SET persona = ?, content_types = ?, updated_at = ? WHERE user_id = ?')
      .run(persona, types.join(','), now(), bot.id);
    changes.push('Persona/content type badla');
    auditAdmin(req, 'bot.persona', 'user', bot.id,
      `@${bot.username}: persona=${persona}, types=${types.join('+')}`);
  }
  if (!changes.length) {
    return res.status(400).json({ ok: false, error: 'No change was sent.' });
  }
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  res.json({ ok: true, bot: botAdminView(fresh), message: changes.join(', ') + '.' });
});

app.post('/api/admin/bots/avatar/regenerate-all', requireAuth, requireAdmin, (req, res) => {
  let changed = 0;
  let skippedOwner = 0;
  for (const bot of db.prepare('SELECT * FROM users WHERE is_bot = 1 ORDER BY id ASC').all()) {
    const r = generateBotAvatar(bot);
    if (r.changed) changed += 1; else skippedOwner += 1;
  }
  auditAdmin(req, 'bot.avatar_regenerate_all', 'user', null,
    `${changed} bots got a new DP, ${skippedOwner} with owner photos skipped`);
  res.json({
    ok: true, changed, skippedOwner,
    message: `${changed} bots got a new DP${skippedOwner ? `, ${skippedOwner} with owner photos were not touched` : ''}.`,
  });
});
app.post('/api/admin/bots/:id/avatar/regenerate', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  // Owner khud button dabaye to uski marzi: owner photo ki jagah bhi generated DP lagegi.
  const r = generateBotAvatar(bot, { force: true });
  auditAdmin(req, 'bot.avatar_regenerate', 'user', bot.id,
    `@${bot.username}: new generated DP (design ${r.variant})`);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  res.json({ ok: true, bot: botAdminView(fresh), message: `@${bot.username} got a new DP.` });
});
app.post('/api/admin/bots/:id/post-now', requireAuth, requireAdmin, async (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  if (bot.suspended) {
    return res.status(403).json({ ok: false, error: 'The bot is suspended. Remove the suspension first.' });
  }
  const state = ensureBotState(bot.id);
  if (state.last_post_at && now() - state.last_post_at < 30 * 1000 && NODE_ENV !== 'test') {
    return res.status(429).json({ ok: false, error: 'A post was just made. Wait 30 seconds before pressing, so it does not look like spam.' });
  }
  const kind = ['post', 'status', 'image', 'video'].includes(req.body && req.body.kind)
    ? req.body.kind : undefined;
  const result = isTrendBot(bot)
    ? await publishTrendBotContent(bot, { kind }) : publishBotContent(bot, { kind });
  if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
  auditAdmin(req, 'bot.post_now', 'user', bot.id,
    `@${bot.username}: ${result.kind} ${result.jobId ? 'job ' + result.jobId : (result.postId || result.statusId)}`);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  const messages = {
    status: 'Bot status posted.', post: 'Bot post published.',
    image: 'The bot is making an image, the post will appear in a little while.',
    video: 'The bot is making a video, the post will appear in a little while.',
  };
  res.json({
    ok: true, bot: botAdminView(fresh), kind: result.kind,
    queued: !!result.queued, jobId: result.jobId || null,
    postId: result.postId || null, statusId: result.statusId || null,
    trend: !!result.trend, trendFallback: !!result.trendFallback,
    message: result.trend ? 'The bot posted new news with a headline and a link to the real source.'
      : result.trendFallback ? 'No new news was found from the source, the bot posted an original post (not fake news).'
      : result.queued && result.kind === 'status'
      ? 'The bot is making a status image, it will appear in a little while.'
      : (messages[result.kind] || 'Bot post published.'),
  });
});
app.get('/api/admin/bots/:id/content', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const custom = db.prepare(
    'SELECT id, body, created_at FROM bot_content WHERE user_id = ? ORDER BY id ASC').all(bot.id);
  const def = botDefByCategory(bot.bot_category);
  res.json({
    ok: true,
    source: custom.length ? 'custom' : (def ? 'library' : 'none'),
    lines: custom.length
      ? custom.map((r) => ({ id: r.id, body: r.body, createdAt: r.created_at }))
      : (def ? def.lines.map((body) => ({ id: null, body })) : []),
  });
});
app.post('/api/admin/bots/:id/content', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const lines = Array.isArray(req.body && req.body.lines)
    ? req.body.lines.map((x) => String(x).trim()).filter(Boolean).slice(0, 200)
    : String((req.body && req.body.lines) || '').split('\n')
      .map((x) => x.trim()).filter(Boolean).slice(0, 200);
  if (!lines.length) {
    return res.status(400).json({ ok: false, error: 'Write at least one content line.' });
  }
  if (lines.some((x) => x.length > 1000)) {
    return res.status(400).json({ ok: false, error: 'Keep each line under 1000 characters.' });
  }
  const ins = db.prepare(
    'INSERT INTO bot_content (user_id, body, created_at) VALUES (?, ?, ?)');
  for (const line of lines) ins.run(bot.id, line, now());
  auditAdmin(req, 'bot.content_add', 'user', bot.id, `@${bot.username}: ${lines.length} lines`);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  res.json({ ok: true, bot: botAdminView(fresh), message: `${lines.length} content lines added.` });
});
app.delete('/api/admin/bots/:id/content/:contentId', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const row = db.prepare('SELECT * FROM bot_content WHERE id = ? AND user_id = ?')
    .get(Number(req.params.contentId), bot.id);
  if (!row) return res.status(404).json({ ok: false, error: 'Content line not found.' });
  db.prepare('DELETE FROM bot_content WHERE id = ?').run(row.id);
  auditAdmin(req, 'bot.content_delete', 'user', bot.id, `@${bot.username}: ${row.body.slice(0, 80)}`);
  res.json({ ok: true, message: 'Content line removed.' });
});
app.get('/api/admin/bots/:id/posts', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const posts = db.prepare(
    `${POST_SELECT} WHERE p.user_id = ? ORDER BY p.id DESC LIMIT ?`).all(bot.id, limit);
  const statuses = db.prepare(
    `SELECT s.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title,
       u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.suspended, u.is_bot, u.bot_category
     FROM statuses s JOIN users u ON u.id = s.user_id
     WHERE s.user_id = ? ORDER BY s.id DESC LIMIT ?`).all(bot.id, limit);
  res.json({
    ok: true,
    posts: posts.map((p) => postView(p, req.user.id)),
    statuses: statuses.map((s) => statusView(s, req.user.id)),
  });
});
app.delete('/api/admin/bots/:id', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const keepPosts = !!(req.body && req.body.keepPosts);
  if (keepPosts) {
    deleteBot(bot, true);
    auditAdmin(req, 'bot.delete_keep_posts', 'user', bot.id, `@${bot.username}: bot retired, posts kept`);
    return res.json({
      ok: true, keptPosts: true,
      message: 'Bot retired, its old posts will stay visible in the feed. The admin can turn it back on if wanted.',
    });
  }
  deleteBot(bot, false);
  auditAdmin(req, 'bot.delete', 'user', bot.id, `@${bot.username}: bot and posts deleted`);
  res.json({ ok: true, keptPosts: false, message: 'The bot and all its posts have been deleted.' });
});

// ---------------------------------------------------------- LifeVerse API
app.get('/api/lifeverse', requireAuth, requireProfile, (req, res) => {
  ensureLifeVerse();
  const bots = db.prepare(
    'SELECT * FROM users WHERE is_bot = 1 AND suspended = 0 ORDER BY id ASC').all()
    .filter((b) => !botHiddenFromViewer(b, req.user));
  const communities = db.prepare(
    'SELECT * FROM lifeverse_communities ORDER BY id ASC').all();
  res.json({
    ok: true,
    name: 'LifeVerse',
    tagline: LIFEVERSE_TAGLINE,
    note: 'All citizens here are AI — every citizen clearly shows an AI Citizen / Bot mark. AI reactions/comments always show separately from human like/comment numbers.',
    stats: {
      citizens: bots.length,
      communities: communities.length,
      friendships: isAdminUser(req.user)
        ? db.prepare('SELECT COUNT(*) AS c FROM citizen_friendships').get().c
        : db.prepare(
          `SELECT COUNT(*) AS c FROM citizen_friendships f
           WHERE NOT EXISTS (SELECT 1 FROM bot_state hbs
             WHERE hbs.user_id IN (f.user_a, f.user_b)
               AND COALESCE(hbs.hidden_from_users, 0) = 1)`).get().c,
    },
    citizens: bots.map((b) => citizenCard(b, req.user.id)),
    communities: communities.map((c) => communityView(c, req.user.id)),
  });
});
app.get('/api/lifeverse/citizens/:username', requireAuth, requireProfile, (req, res) => {
  const bot = findUserByUsername(req.params.username);
  if (!bot || !bot.is_bot || bot.suspended || botHiddenFromViewer(bot, req.user)) {
    return res.status(404).json({ ok: false, error: 'AI Citizen not found.' });
  }
  const profile = ensureCitizenProfile(bot);
  ensureCitizenFriendships(bot);
  const posts = db.prepare(
    `${POST_SELECT} WHERE p.user_id = ? ORDER BY p.created_at DESC, p.id DESC LIMIT 30`
  ).all(bot.id);
  const diary = db.prepare(
    'SELECT * FROM citizen_diary WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(bot.id);
  res.json({
    ok: true,
    tagline: LIFEVERSE_TAGLINE,
    citizen: {
      ...citizenCard(bot, req.user.id),
      story: profile ? profile.story : '',
      diary: diary.map((d) => ({
        id: d.id, kind: d.kind, body: d.body, createdAt: d.created_at,
      })),
      friends: citizenFriends(bot.id, req.user.id).map((f) => citizenCard(f, req.user.id)),
      posts: posts.map((p) => postView(p, req.user.id)),
    },
  });
});
app.get('/api/lifeverse/communities/:id', requireAuth, requireProfile, (req, res) => {
  const community = db.prepare('SELECT * FROM lifeverse_communities WHERE id = ?')
    .get(Number(req.params.id));
  if (!community) return res.status(404).json({ ok: false, error: 'Community not found.' });
  const members = db.prepare(
    `SELECT u.* FROM citizen_community_members m JOIN users u ON u.id = m.user_id
     WHERE m.community_id = ? AND u.suspended = 0 ORDER BY u.id ASC`).all(community.id)
    .filter((u) => !botHiddenFromViewer(u, req.user));
  const posts = db.prepare(
    `${POST_SELECT} WHERE p.community_id = ? AND ${POST_VISIBLE_SQL}
     ORDER BY p.created_at DESC, p.id DESC LIMIT 40`
  ).all(community.id, isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id);
  res.json({
    ok: true,
    tagline: LIFEVERSE_TAGLINE,
    community: communityView(community, req.user.id),
    citizens: members.map((u) => citizenCard(u, req.user.id)),
    posts: posts.map((p) => postView(p, req.user.id)),
  });
});
// Insaan bhi mohalle me post kar sakta hai (apni asal post, apne naam se).
app.post('/api/lifeverse/communities/:id/posts', requireAuth, requireProfile, postLimiter, (req, res) => {
  const community = db.prepare('SELECT * FROM lifeverse_communities WHERE id = ?')
    .get(Number(req.params.id));
  if (!community) return res.status(404).json({ ok: false, error: 'Community not found.' });
  const caption = String((req.body && req.body.caption) || '').trim();
  if (!caption || caption.length > 2200) {
    return res.status(400).json({ ok: false, error: 'Keep the post between 1 and 2200 characters.' });
  }
  if (wordFilterHit(caption)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
  }
  const info = db.prepare(
    "INSERT INTO posts (user_id, type, caption, community_id, created_at) VALUES (?, 'text', ?, ?, ?)"
  ).run(req.user.id, caption, community.id, now());
  const postId = Number(info.lastInsertRowid);
  enqueueCitizenEngine('post', postId);
  const row = db.prepare(`${POST_SELECT} WHERE p.id = ?`).get(postId);
  res.json({ ok: true, post: postView(row, req.user.id) });
});
// Insaan citizen se chat shuru kare: DM khulta hai, pehli baar citizen
// saaf AI likh kar swagat karta hai.
app.post('/api/lifeverse/citizens/:username/chat', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const bot = findUserByUsername(req.params.username);
  if (!bot || !bot.is_bot || bot.suspended || botHiddenFromViewer(bot, req.user)) {
    return res.status(404).json({ ok: false, error: 'AI Citizen not found.' });
  }
  if (isBlockedEither(req.user.id, bot.id)) {
    return res.status(403).json({ ok: false, error: 'You cannot chat with this citizen.' });
  }
  const chat = findOrCreateDm(req.user.id, bot.id);
  const hasMessages = db.prepare(
    'SELECT COUNT(*) AS c FROM messages WHERE chat_id = ?').get(chat.id).c;
  if (!hasMessages) {
    const profile = ensureCitizenProfile(bot);
    const mood = citizenMoodOf(profile);
    const home = citizenCommunitiesOf(bot.id)[0];
    const greeting = insertMessage(chat.id, bot.id,
      `🤖 AI Citizen: Hello! I am ${bot.name}, an AI Citizen of LifeVerse`
      + `${home ? `, from ${home.emoji} ${home.name}` : ''}. My mood today is ${mood.label.toLowerCase()} ${mood.emoji} `
      + 'Talk to me — ask about jokes, poetry, news or friends!');
    broadcastMessage(greeting);
    addCitizenDiary(bot.id, 'baat-cheet',
      `A human friend (${req.user.name || '@' + req.user.username}) started a chat with me today.`);
  }
  res.json({ ok: true, chat: chatSummary(chat, req.user.id) });
});
// ---------------------------------------------------------- Admin: LifeVerse
app.get('/api/admin/lifeverse', requireAuth, requireAdmin, (req, res) => {
  ensureLifeVerse();
  const bots = db.prepare('SELECT * FROM users WHERE is_bot = 1 ORDER BY id ASC').all();
  res.json({
    ok: true,
    tagline: LIFEVERSE_TAGLINE,
    categories: BOT_CATEGORIES,
    personas: BOT_PERSONAS.map(({ id, label }) => ({ id, label })),
    moods: CITIZEN_MOODS,
    stats: {
      citizens: bots.length,
      communities: db.prepare('SELECT COUNT(*) AS c FROM lifeverse_communities').get().c,
      friendships: db.prepare('SELECT COUNT(*) AS c FROM citizen_friendships').get().c,
    },
    engine: citizenEngineAdminView(),
    citizens: bots.map((b) => {
      const profile = ensureCitizenProfile(b);
      return {
        ...citizenCard(b, req.user.id),
        story: profile ? profile.story : '',
        moodSource: profile ? profile.mood_source : 'auto',
        diaryCount: db.prepare(
          'SELECT COUNT(*) AS c FROM citizen_diary WHERE user_id = ?').get(b.id).c,
      };
    }),
    communities: db.prepare('SELECT * FROM lifeverse_communities ORDER BY id ASC')
      .all().map((c) => communityView(c, req.user.id)),
  });
});
// Factory se citizen banao (ek saath 1-20).
app.post('/api/admin/lifeverse/citizens', requireAuth, requireAdmin, (req, res) => {
  return res.status(403).json({ ok: false, code: 'bots_deleted', error: BOTS_DELETED_MESSAGE });
  const body = req.body || {};
  const category = String(body.category || '').trim().toLowerCase();
  const def = botDefByCategory(category);
  if (!def || !BOT_CATEGORIES.some((c) => c.id === category)) {
    return res.status(400).json({
      ok: false,
      error: `Choose a category from: ${BOT_CATEGORIES.map((c) => c.id).join(', ')}`,
    });
  }
  const count = Math.floor(Number(body.count) || 1);
  if (count < 1 || count > 20) {
    return res.status(400).json({ ok: false, error: 'Create 1 to 20 citizens at a time.' });
  }
  const persona = BOT_PERSONAS.some((p) => p.id === body.persona) ? body.persona : 'friendly';
  const totalBots = db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1').get().c;
  if (totalBots + count > 200) {
    return res.status(400).json({
      ok: false,
      error: 'The citizen limit is 200. Remove some old ones first, then create new ones.',
    });
  }
  const pool = BOT_NAME_POOLS[category] || [def.name];
  const cfg = BOT_TRAFFIC_MODES[botTrafficMode()];
  const created = [];
  for (let i = 0; i < count; i++) {
    let username = null;
    for (let n = 1; n < 10000; n++) {
      const candidate = n === 1 && !db.prepare('SELECT id FROM users WHERE username = ?').get(def.username)
        ? def.username : `${category}bot${n}`;
      if (candidate.length <= 20
        && !db.prepare('SELECT id FROM users WHERE username = ?').get(candidate)) {
        username = candidate;
        break;
      }
    }
    if (!username) break;
    const name = pool[(totalBots + i) % pool.length];
    const bot = createBotUser({
      username,
      name: name === def.name && username !== def.username ? `${name} ${username.replace(/\D/g, '')}`.trim() : name,
      category,
      about: def.about,
      effectFrame: def.effectFrame, effectName: def.effectName, effectBg: def.effectBg,
      persona, contentTypes: ['text', 'image', 'status'], frequency: 'normal',
      nextPostAt: now() + Math.round(((i + Math.random()) / count) * cfg.windowMs) + 2 * 60 * 1000,
    });
    created.push(bot);
  }
  auditAdmin(req, 'lifeverse.citizen_create', 'user', created.length ? created[0].id : null,
    `${created.length} AI Citizen (${category}): ${created.map((b) => '@' + b.username).join(' ')}`);
  res.json({
    ok: true,
    citizens: created.map((b) => citizenCard(
      db.prepare('SELECT * FROM users WHERE id = ?').get(b.id), req.user.id)),
    message: `${created.length} new AI Citizens came to LifeVerse — with their own personality, neighbourhood and friends.`,
  });
});
app.patch('/api/admin/lifeverse/citizens/:id', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  ensureCitizenProfile(bot);
  const body = req.body || {};
  const sets = [];
  const args = [];
  const cleanList = (value, maxItems, maxLen) => {
    const raw = Array.isArray(value) ? value : String(value || '').split(',');
    return [...new Set(raw.map((x) => String(x).trim().slice(0, maxLen)).filter(Boolean))]
      .slice(0, maxItems);
  };
  if (body.personality !== undefined) {
    sets.push('personality = ?');
    args.push(String(body.personality).trim().slice(0, 200));
  }
  if (body.traits !== undefined) {
    sets.push('traits = ?');
    args.push(JSON.stringify(cleanList(body.traits, 6, 40)));
  }
  if (body.interests !== undefined) {
    sets.push('interests = ?');
    args.push(JSON.stringify(cleanList(body.interests, 6, 40)));
  }
  if (body.city !== undefined) {
    sets.push('city = ?');
    args.push(String(body.city).trim().slice(0, 60));
  }
  if (body.story !== undefined) {
    sets.push('story = ?');
    args.push(String(body.story).trim().slice(0, 600));
  }
  if (body.mood !== undefined) {
    const mood = String(body.mood).trim().toLowerCase();
    if (mood === 'auto') {
      sets.push("mood_source = 'auto'", 'mood_updated_at = 0');
    } else if (CITIZEN_MOODS.some((m) => m.id === mood)) {
      sets.push('mood = ?', "mood_source = 'admin'", 'mood_updated_at = ?');
      args.push(mood, now());
    } else {
      return res.status(400).json({
        ok: false,
        error: `Keep the mood as one of: ${CITIZEN_MOODS.map((m) => m.id).join(', ')}, or auto.`,
      });
    }
  }
  if (sets.length) {
    db.prepare(
      `UPDATE citizen_profiles SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ?`
    ).run(...args, now(), bot.id);
  }
  if (body.hiddenFromUsers !== undefined) {
    ensureBotState(bot.id);
    db.prepare('UPDATE bot_state SET hidden_from_users = ?, updated_at = ? WHERE user_id = ?')
      .run(body.hiddenFromUsers ? 1 : 0, now(), bot.id);
  }
  if (body.paused !== undefined) {
    if (body.paused) {
      db.prepare(
        'UPDATE bot_state SET enabled = 0, next_post_at = NULL, updated_at = ? WHERE user_id = ?'
      ).run(now(), bot.id);
    } else {
      const state = ensureBotState(bot.id);
      const delay = botNextDelayMs(state.frequency === 'off' ? 'normal' : state.frequency);
      db.prepare(
        `UPDATE bot_state SET enabled = 1,
           frequency = CASE WHEN frequency = 'off' THEN 'normal' ELSE frequency END,
           next_post_at = ?, updated_at = ? WHERE user_id = ?`
      ).run(now() + (delay || 4 * 3600 * 1000), now(), bot.id);
    }
  }
  auditAdmin(req, 'lifeverse.citizen_update', 'user', bot.id,
    `@${bot.username}: ${Object.keys(body).join(', ') || 'no change'}`);
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(bot.id);
  const profile = ensureCitizenProfile(fresh);
  res.json({
    ok: true,
    citizen: { ...citizenCard(fresh, req.user.id), story: profile ? profile.story : '' },
    message: 'Citizen updated.',
  });
});
app.delete('/api/admin/lifeverse/citizens/:id', requireAuth, requireAdmin, (req, res) => {
  const bot = getBotOr404(req, res);
  if (!bot) return;
  const keepPosts = !!(req.body && req.body.keepPosts);
  deleteBot(bot, keepPosts);
  auditAdmin(req, keepPosts ? 'lifeverse.citizen_retire' : 'lifeverse.citizen_delete',
    'user', bot.id, `@${bot.username}: ${keepPosts ? 'citizen retire, post rakhi' : 'citizen aur post delete'}`);
  res.json({
    ok: true, keptPosts: keepPosts,
    message: keepPosts
      ? 'Citizen retired, old posts will stay visible.'
      : 'The citizen and all its posts have been deleted.',
  });
});
app.post('/api/admin/lifeverse/communities', requireAuth, requireAdmin, (req, res) => {
  return res.status(403).json({ ok: false, code: 'bots_deleted', error: BOTS_DELETED_MESSAGE });
  const body = req.body || {};
  const name = String(body.name || '').trim().slice(0, 60);
  if (name.length < 2) {
    return res.status(400).json({ ok: false, error: 'Keep the community name at least 2 characters.' });
  }
  const slugBase = String(body.slug || name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'mohalla';
  let slug = slugBase;
  for (let n = 2; citizenCommunityBySlug(slug); n++) slug = `${slugBase}-${n}`;
  const emoji = String(body.emoji || '🌍').trim().slice(0, 8) || '🌍';
  const description = String(body.description || '').trim().slice(0, 300);
  const category = BOT_CATEGORIES.some((c) => c.id === body.category) ? body.category : null;
  const info = db.prepare(
    `INSERT INTO lifeverse_communities (slug, name, emoji, description, category, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(slug, name, emoji, description, category, now());
  const community = db.prepare('SELECT * FROM lifeverse_communities WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  // Category di ho to us category ke citizen is mohalle me aa jayein.
  let joined = 0;
  if (category) {
    for (const bot of db.prepare(
      'SELECT id FROM users WHERE is_bot = 1 AND bot_category = ?').all(category)) {
      joinCitizenCommunity(bot.id, community.id);
      joined += 1;
    }
  }
  auditAdmin(req, 'lifeverse.community_create', 'community', community.id,
    `${emoji} ${name} (${slug})${category ? `, ${joined} citizens joined` : ''}`);
  res.json({
    ok: true, community: communityView(community),
    message: `${emoji} ${name} created${joined ? ` — ${joined} citizens joined` : ''}.`,
  });
});
app.delete('/api/admin/lifeverse/communities/:id', requireAuth, requireAdmin, (req, res) => {
  const community = db.prepare('SELECT * FROM lifeverse_communities WHERE id = ?')
    .get(Number(req.params.id));
  if (!community) return res.status(404).json({ ok: false, error: 'Community not found.' });
  db.prepare('UPDATE posts SET community_id = NULL WHERE community_id = ?').run(community.id);
  db.prepare('DELETE FROM lifeverse_communities WHERE id = ?').run(community.id);
  auditAdmin(req, 'lifeverse.community_delete', 'community', community.id,
    `${community.emoji} ${community.name} (${community.slug}) delete`);
  res.json({ ok: true, message: `${community.name} removed. Posts will stay in the feed.` });
});

// Social Intelligence Engine control: on/off, raftaar, abhi chalao.
app.post('/api/admin/lifeverse/engine', requireAuth, requireAdmin, (req, res) => {
  const body = req.body || {};
  if (body.enabled !== undefined) {
    setSetting('lifeverse_engine_enabled', '0'); // engine band — bot delete
  }
  if (body.speed !== undefined) {
    const speed = String(body.speed).trim().toLowerCase();
    if (!ENGINE_SPEEDS[speed]) {
      return res.status(400).json({ ok: false, error: 'Keep the speed as slow, normal or fast.' });
    }
    setSetting('lifeverse_engine_speed', speed);
  }
  const view = citizenEngineAdminView();
  auditAdmin(req, 'lifeverse.engine_settings', 'settings', null,
    `enabled=${view.enabled}, speed=${view.speed}`);
  res.json({
    ok: true, engine: view,
    message: view.enabled
      ? `Social Intelligence Engine is on (${ENGINE_SPEEDS[view.speed].label} speed). AI engagement will stay separate from human numbers.`
      : 'Social Intelligence Engine turned off. Citizens will no longer react/comment/share on posts.',
  });
});
app.post('/api/admin/lifeverse/engine/run', requireAuth, requireAdmin, (req, res) => {
  const result = processCitizenEngineJobs({ force: true, limit: 10 });
  auditAdmin(req, 'lifeverse.engine_run', 'settings', null,
    `${result.ran} jobs ran${result.reason ? ` (${result.reason})` : ''}`);
  res.json({
    ok: true, ran: result.ran, reason: result.reason || null,
    engine: citizenEngineAdminView(),
    message: result.ran
      ? `${result.ran} posts/reels where citizens made their decision.`
      : (result.reason || 'There is no new post in the queue right now.'),
  });
});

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
      coinsInWallets: count('SELECT COALESCE(SUM(w.balance),0) AS c FROM coin_wallets w JOIN users u ON u.id=w.user_id WHERE lower(u.email) <> ?', ADMIN_EMAIL),
      giftsSent: count("SELECT COUNT(*) AS c FROM gift_events WHERE status='active'"),
      giftsToday: count('SELECT COUNT(*) AS c FROM gift_events WHERE created_at >= ?', dayStart),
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
  if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
  const body = req.body || {};
  const changes = [];
  // Effects pehle validate karo, taaki galat id par aadha badlav na ho.
  // Owner khud ko bhi effects/badge/title de sakta hai; suspend/delete ki
  // rok neeche waisi hi hai.
  let parsedEffects = null;
  if (body.effects !== undefined) {
    parsedEffects = parseEffectsInput(body.effects);
    if (!parsedEffects.ok) {
      return res.status(400).json({ ok: false, error: parsedEffects.error });
    }
    if (!Object.keys(parsedEffects.effects).length && body.grantedEffects === undefined) {
      return res.status(400).json({ ok: false, error: 'No effect was sent.' });
    }
  }
  let parsedGranted = null;
  if (body.grantedEffects !== undefined) {
    parsedGranted = parseGrantedEffectsInput(body.grantedEffects);
    if (!parsedGranted.ok) {
      return res.status(400).json({ ok: false, error: parsedGranted.error });
    }
  }
  if (body.suspended !== undefined && isAdminUser(target)) {
    return res.status(400).json({ ok: false, error: 'The admin account cannot be suspended.' });
  }
  if (body.badge !== undefined) {
    const badge = String(body.badge).trim().toLowerCase();
    if (!BADGES.includes(badge)) {
      return res.status(400).json({
        ok: false,
        error: 'Keep the badge as none, blue, silver, golden or owner.',
      });
    }
    db.prepare('UPDATE users SET badge = ?, verified = ? WHERE id = ?')
      .run(badge, badge !== 'none' ? 1 : 0, target.id);
    changes.push(badge === 'none' ? 'Badge removed' : `${badge} badge given`);
    auditAdmin(req, 'user.badge', 'user', target.id,
      `@${target.username || target.email}: ${badge}`);
  } else if (body.verified !== undefined) {
    if (body.verified) {
      db.prepare(
        `UPDATE users SET verified = 1,
           badge = CASE WHEN badge IS NULL OR badge = '' OR badge = 'none'
             THEN 'blue' ELSE badge END WHERE id = ?`
      ).run(target.id);
    } else {
      db.prepare("UPDATE users SET verified = 0, badge = 'none' WHERE id = ?").run(target.id);
    }
    changes.push(body.verified ? 'Blue tick given' : 'Blue tick removed');
    auditAdmin(req, body.verified ? 'user.verify' : 'user.unverify', 'user', target.id,
      `@${target.username || target.email}`);
  }
  if (body.title !== undefined) {
    const title = body.title === null ? '' : String(body.title).trim();
    if (title.length > 40) {
      return res.status(400).json({ ok: false, error: 'Keep the title under 40 characters.' });
    }
    db.prepare('UPDATE users SET title = ? WHERE id = ?').run(title || null, target.id);
    changes.push(title ? `Title "${title}" given` : 'Title removed');
    auditAdmin(req, 'user.title', 'user', target.id,
      `@${target.username || target.email}: ${title || '(removed)'}`);
  }
  if (parsedEffects || parsedGranted) {
    const next = { ...effectsOf(target), ...(parsedEffects ? parsedEffects.effects : {}) };
    const granted = parsedGranted
      ? [...parsedGranted.grantedEffects] : grantedEffectsOf(target);
    if (parsedGranted) {
      // Jo active effect granted list se wapas liya, wo band karo
      // (jo isi request me lagaya gaya hai, use chhod kar).
      for (const slot of Object.keys(next)) {
        const assignedHere = parsedEffects
          && Object.prototype.hasOwnProperty.call(parsedEffects.effects, slot);
        if (!assignedHere && next[slot] !== 'none' && !granted.includes(next[slot])) {
          next[slot] = 'none';
        }
      }
    }
    if (parsedEffects) {
      // Owner ne jo effect lagaya, wo user ko diya hua bhi mana jayega,
      // taaki user baad me khud bhi wahi chun sake.
      for (const id of Object.values(parsedEffects.effects)) {
        if (id !== 'none' && !granted.includes(id)) granted.push(id);
      }
    }
    db.prepare(
      `UPDATE users SET effect_frame = ?, effect_name = ?, effect_bg = ?,
         effect_badge_anim = ?, granted_effects = ? WHERE id = ?`
    ).run(next.frame, next.name, next.bg, next.badgeAnim,
      JSON.stringify(granted), target.id);
    if (parsedEffects) {
      changes.push('Special effects applied');
      auditAdmin(req, 'user.effects', 'user', target.id,
        `@${target.username || target.email}: frame=${next.frame}, name=${next.name}, bg=${next.bg}, badgeAnim=${next.badgeAnim}`);
    }
    if (parsedGranted) {
      changes.push('Granted effects list changed');
      auditAdmin(req, 'user.granted_effects', 'user', target.id,
        `@${target.username || target.email}: ${granted.join(', ') || '(none)'}`);
    }
  }
  if (body.suspended !== undefined) {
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
      changes.push('Account suspended');
      auditAdmin(req, 'user.suspend', 'user', target.id, `@${target.username || target.email}`);
    } else {
      db.prepare('UPDATE users SET suspended = 0, suspended_at = NULL WHERE id = ?').run(target.id);
      changes.push('Suspension removed');
      auditAdmin(req, 'user.unsuspend', 'user', target.id, `@${target.username || target.email}`);
    }
  }
  if (!changes.length) return res.status(400).json({ ok: false, error: 'No change was sent.' });
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(target.id);
  res.json({ ok: true, user: adminUserView(fresh), message: changes.join(', ') + '.' });
});
app.delete('/api/admin/users/:id', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target) return res.status(404).json({ ok: false, error: 'User not found.' });
  if (isAdminUser(target)) {
    return res.status(400).json({ ok: false, error: 'The admin account cannot be deleted.' });
  }
  cleanupUserMediaFiles(target.id);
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
  res.json({ ok: true, message: 'The user and their data have been deleted.' });
});
app.get('/api/admin/reports', requireAuth, requireAdmin, (req, res) => {
  const status = ['pending', 'resolved', 'dismissed'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(
    `SELECT r.*,
       ru.name AS reporter_name, ru.username AS reporter_username,
       tu.name AS reported_name, tu.username AS reported_username,
       tu.email AS reported_email, tu.verified AS reported_verified, tu.badge AS reported_badge, tu.title AS reported_title, tu.effect_frame AS reported_effect_frame, tu.effect_name AS reported_effect_name, tu.effect_bg AS reported_effect_bg, tu.effect_badge_anim AS reported_effect_badge_anim, tu.granted_effects AS reported_granted_effects,
       tu.suspended AS reported_suspended,
       po.caption AS post_caption, po.type AS post_type, re.caption AS reel_caption
     FROM reports r
     LEFT JOIN posts po ON po.id = r.post_id
     LEFT JOIN reels re ON re.id = r.reel_id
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
      reel: r.reel_id ? { id: r.reel_id, caption: r.reel_caption || '' } : null,
      reporter: { id: r.reporter_id, name: r.reporter_name, username: r.reporter_username },
      reported: {
        id: r.reported_id, name: r.reported_name, username: r.reported_username,
        email: r.reported_email, verified: verifiedOf(r), badge: badgeOf(r), title: titleOf(r), effects: effectsOf(r), grantedEffects: grantedEffectsOf(r), suspended: !!r.reported_suspended,
      },
    })),
  });
});
app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, (req, res) => {
  const status = req.body && req.body.status;
  if (!['pending', 'resolved', 'dismissed'].includes(status)) {
    return res.status(400).json({ ok: false, error: 'Send a valid status.' });
  }
  const row = db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Report not found.' });
  db.prepare('UPDATE reports SET status = ?, resolved_at = ? WHERE id = ?')
    .run(status, status === 'pending' ? null : now(), row.id);
  auditAdmin(req, `report.${status}`, 'report', row.id, `reported user #${row.reported_id}`);
  res.json({ ok: true, message: status === 'resolved' ? 'Report resolved.' : status === 'dismissed' ? 'Report dismissed.' : 'Report moved to pending.' });
});
app.get('/api/admin/feedback', requireAuth, requireAdmin, (req, res) => {
  const status = ['new', 'read', 'resolved'].includes(req.query.status) ? req.query.status : null;
  const rows = db.prepare(
    `SELECT f.*, u.name, u.username, u.email, u.verified, u.badge, u.title, u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim, u.granted_effects
     FROM feedback f JOIN users u ON u.id = f.user_id
     ${status ? 'WHERE f.status = ?' : ''}
     ORDER BY (f.status = 'new') DESC, f.id DESC LIMIT 100`
  ).all(...(status ? [status] : []));
  res.json({
    ok: true,
    feedback: rows.map((f) => ({
      id: f.id, category: f.category, message: f.message, status: f.status,
      adminReply: f.admin_reply, createdAt: f.created_at, updatedAt: f.updated_at,
      user: { id: f.user_id, name: f.name, username: f.username, email: f.email, verified: verifiedOf(f), badge: badgeOf(f), title: titleOf(f), effects: effectsOf(f), grantedEffects: grantedEffectsOf(f) },
    })),
  });
});
app.patch('/api/admin/feedback/:id', requireAuth, requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM feedback WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Feedback not found.' });
  const body = req.body || {};
  let status = row.status;
  if (body.status !== undefined) {
    if (!['new', 'read', 'resolved'].includes(body.status)) {
      return res.status(400).json({ ok: false, error: 'Send a valid status.' });
    }
    status = body.status;
  }
  const reply = body.reply !== undefined ? String(body.reply).trim() : '';
  if (reply.length > 1000) return res.status(400).json({ ok: false, error: 'Keep the reply under 1000 characters.' });
  if (reply) {
    if (!req.user.name || !req.user.username) {
      return res.status(403).json({ ok: false, error: 'To send a reply, first set your name and @username in the app.' });
    }
    if (row.user_id === req.user.id) {
      return res.status(400).json({ ok: false, error: 'No need to reply to your own feedback.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    if (!target || target.suspended) {
      return res.status(400).json({ ok: false, error: 'This user cannot receive replies now (suspended/deleted).' });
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
  res.json({ ok: true, message: reply ? 'Reply sent to the user chat.' : 'Feedback updated.' });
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
  if (title.length < 1 || title.length > 80) return res.status(400).json({ ok: false, error: 'Keep the title between 1 and 80 characters.' });
  if (body.length < 1 || body.length > 500) return res.status(400).json({ ok: false, error: 'Keep the announcement between 1 and 500 characters.' });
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
  if (!row) return res.status(404).json({ ok: false, error: 'Announcement not found.' });
  const active = req.body && req.body.active ? 1 : 0;
  db.prepare('UPDATE announcements SET active = ? WHERE id = ?').run(active, row.id);
  auditAdmin(req, active ? 'announcement.on' : 'announcement.off', 'announcement', row.id, row.title);
  io.emit('announcement:new', { id: row.id });
  res.json({ ok: true, message: active ? 'Announcement turned on.' : 'Announcement turned off.' });
});
app.delete('/api/admin/announcements/:id', requireAuth, requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM announcements WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ ok: false, error: 'Announcement not found.' });
  db.prepare('DELETE FROM announcements WHERE id = ?').run(row.id);
  auditAdmin(req, 'announcement.delete', 'announcement', row.id, row.title);
  io.emit('announcement:new', { id: row.id });
  res.json({ ok: true, message: 'Announcement deleted.' });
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
  if (!row) return res.status(404).json({ ok: false, error: 'Post not found.' });
  deletePostFile(row);
  db.prepare('DELETE FROM posts WHERE id = ?').run(row.id);
  auditAdmin(req, 'post.delete', 'post', row.id, `@${row.username}: ${(row.caption || '').slice(0, 120)}`);
  res.json({ ok: true, message: 'Post deleted.' });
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


// ---------------------------------------------------------------- A-to-Z round
// Onboarding/profile extra, learning tools, search, settings, voice rooms/live.
const PROFICIENCY_LEVELS = ['Beginner','Elementary','Intermediate','Advanced','Fluent'];
function todayKey(ts = now()) { return new Date(ts).toISOString().slice(0, 10); }
function recordLearning(userId, minutes = 0, actions = 1) {
  try {
    db.prepare(`INSERT INTO learning_activity (user_id, day, minutes, actions) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, day) DO UPDATE SET minutes = minutes + excluded.minutes, actions = actions + excluded.actions`)
      .run(userId, todayKey(), Math.max(0, Math.min(600, Math.round(minutes) || 0)), Math.max(0, actions));
  } catch { /* activity fail se main kaam na ruke */ }
}
// Cover photo (avatar jaisa chhota data URL)
app.post('/api/me/cover', requireAuth, requireProfile, (req, res) => {
  const cover = req.body ? req.body.cover : undefined;
  if (cover === null || cover === '') {
    db.prepare('UPDATE users SET cover = NULL WHERE id = ?').run(req.user.id);
    return res.json({ ok: true, message: 'Cover photo removed.' });
  }
  if (typeof cover !== 'string' || !AVATAR_RE.test(cover) || cover.length > 400000) {
    return res.status(400).json({ ok: false, error: 'Send a small cover photo (JPEG, PNG or WebP).' });
  }
  db.prepare('UPDATE users SET cover = ? WHERE id = ?').run(cover, req.user.id);
  res.json({ ok: true, message: 'Cover photo saved.' });
});
app.get('/api/users/:username/cover', requireAuth, requireProfile, (req, res) => {
  const u = findUserByUsername(req.params.username);
  if (!u || !u.cover) return res.status(404).json({ ok: false, error: 'No cover photo.' });
  const m = AVATAR_RE.exec(u.cover);
  if (!m) return res.status(404).json({ ok: false, error: 'No cover photo.' });
  res.type(m[1]).send(Buffer.from(m[2], 'base64'));
});
// Post edit (caption/topic)
app.patch('/api/posts/:id', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const row = getPostRow(Number(req.params.id));
  if (!row || row.user_id !== req.user.id) return res.status(404).json({ ok: false, error: 'Post not found.' });
  const caption = String((req.body && req.body.caption) ?? row.caption ?? '').trim();
  if (caption.length > 2200) return res.status(400).json({ ok: false, error: 'Keep the caption under 2200 characters.' });
  if (wordFilterHit(caption)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it.' });
  const topic = String((req.body && req.body.topic) ?? row.topic ?? '').trim().slice(0, 60);
  db.prepare('UPDATE posts SET caption = ?, topic = ?, edited_at = ? WHERE id = ?').run(caption, topic, now(), row.id);
  res.json({ ok: true, post: postView(getPostRow(row.id), req.user.id), message: 'Post updated.' });
});
// Vocabulary
app.get('/api/me/vocabulary', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare('SELECT * FROM vocabulary WHERE user_id=? ORDER BY id DESC LIMIT 500').all(req.user.id);
  res.json({ ok: true, words: rows.map((r) => ({ id: r.id, word: r.word, meaning: r.meaning, example: r.example, language: r.language, createdAt: r.created_at })) });
});
app.post('/api/me/vocabulary', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const word = String((req.body && req.body.word) || '').trim().slice(0, 80);
  if (!word) return res.status(400).json({ ok: false, error: 'Write the word first.' });
  const meaning = String((req.body && req.body.meaning) || '').trim().slice(0, 300);
  const example = String((req.body && req.body.example) || '').trim().slice(0, 300);
  const language = String((req.body && req.body.language) || '').trim().slice(0, 40);
  db.prepare(`INSERT INTO vocabulary (user_id, word, meaning, example, language, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, word, language) DO UPDATE SET meaning=excluded.meaning, example=excluded.example`)
    .run(req.user.id, word, meaning, example, language, now());
  recordLearning(req.user.id, 0, 1);
  const saved = db.prepare('SELECT * FROM vocabulary WHERE user_id=? AND word=? AND language=?').get(req.user.id, word, language);
  res.json({ ok: true, message: 'Word saved to your vocabulary.', word: saved ? { id: saved.id, word: saved.word, meaning: saved.meaning } : null });
});
app.delete('/api/me/vocabulary/:id', requireAuth, requireProfile, (req, res) => {
  const info = db.prepare('DELETE FROM vocabulary WHERE id=? AND user_id=?').run(Number(req.params.id), req.user.id);
  if (!info.changes) return res.status(404).json({ ok: false, error: 'Word not found.' });
  res.json({ ok: true, message: 'Word removed.' });
});
// Saved corrections (mere moments/messages par mili corrections)
app.get('/api/me/corrections', requireAuth, requireProfile, (req, res) => {
  const moments = db.prepare(
    `SELECT c.id, c.corrected_text, c.note, c.created_at, p.caption AS original, u.username, u.name
     FROM moment_corrections c JOIN posts p ON p.id=c.post_id JOIN users u ON u.id=c.user_id
     WHERE p.user_id=? ORDER BY c.id DESC LIMIT 100`).all(req.user.id);
  const messages = db.prepare(
    `SELECT c.id, c.corrected_text, c.note, c.created_at, m.body AS original, u.username, u.name
     FROM message_corrections c JOIN messages m ON m.id=c.message_id JOIN users u ON u.id=c.user_id
     WHERE m.sender_id=? ORDER BY c.id DESC LIMIT 100`).all(req.user.id);
  const map = (r, kind) => ({ id: r.id, kind, original: r.original || '', correctedText: r.corrected_text, note: r.note || '', createdAt: r.created_at, by: { username: r.username, name: r.name } });
  res.json({ ok: true, corrections: [...moments.map((r) => map(r, 'moment')), ...messages.map((r) => map(r, 'message'))].sort((a, b) => b.createdAt - a.createdAt) });
});
// Learning dashboard: streak, goal, activity, badges (asal data se)
app.post('/api/me/learning/activity', requireAuth, requireProfile, writeLimiter, (req, res) => {
  recordLearning(req.user.id, Number(req.body && req.body.minutes) || 0, 1);
  res.json({ ok: true });
});
app.get('/api/me/learning', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare('SELECT * FROM learning_activity WHERE user_id=? ORDER BY day DESC LIMIT 60').all(req.user.id);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  let streak = 0;
  for (let i = 0; i < 60; i++) {
    const key = todayKey(now() - i * 24 * 3600 * 1000);
    if (byDay.has(key)) streak++;
    else if (i === 0) continue;
    else break;
  }
  const today = byDay.get(todayKey()) || { minutes: 0, actions: 0 };
  const vocabCount = db.prepare('SELECT COUNT(*) AS c FROM vocabulary WHERE user_id=?').get(req.user.id).c;
  const corrections = db.prepare('SELECT COUNT(*) AS c FROM moment_corrections c JOIN posts p ON p.id=c.post_id WHERE p.user_id=?').get(req.user.id).c;
  const badges = [];
  if (streak >= 3) badges.push({ id: 'streak3', label: '3-day streak' });
  if (streak >= 7) badges.push({ id: 'streak7', label: '7-day streak' });
  if (vocabCount >= 10) badges.push({ id: 'vocab10', label: '10 words saved' });
  if (vocabCount >= 50) badges.push({ id: 'vocab50', label: '50 words saved' });
  if (corrections >= 5) badges.push({ id: 'corr5', label: '5 corrections received' });
  res.json({ ok: true, streak, todayMinutes: today.minutes, todayActions: today.actions,
    dailyGoalMinutes: req.user.daily_goal_minutes || 10, vocabCount, correctionsReceived: corrections,
    badges, lastDays: rows.slice(0, 14).map((r) => ({ day: r.day, minutes: r.minutes, actions: r.actions })) });
});
// Dictionary: free public API (dictionaryapi.dev), English words
app.get('/api/dictionary', requireAuth, requireProfile, async (req, res) => {
  const word = String(req.query.word || '').trim().toLowerCase();
  if (!/^[a-z][a-z'-]{0,40}$/.test(word)) return res.status(400).json({ ok: false, error: 'Write one English word.' });
  try {
    const resp = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
    if (resp.status === 404) return res.status(404).json({ ok: false, error: 'This word was not found in the dictionary.' });
    if (!resp.ok) return res.status(502).json({ ok: false, error: 'Dictionary is not reachable right now. Try again later.' });
    const data = await resp.json();
    const entry = Array.isArray(data) ? data[0] : null;
    if (!entry) return res.status(404).json({ ok: false, error: 'This word was not found in the dictionary.' });
    const meanings = (entry.meanings || []).slice(0, 4).map((m) => ({
      partOfSpeech: m.partOfSpeech || '',
      definitions: (m.definitions || []).slice(0, 3).map((d) => ({ definition: d.definition || '', example: d.example || '' })),
    }));
    const audio = (entry.phonetics || []).find((p) => p.audio);
    recordLearning(req.user.id, 0, 1);
    res.json({ ok: true, word: entry.word || word, phonetic: entry.phonetic || '', audio: audio ? audio.audio : null, meanings });
  } catch {
    res.status(502).json({ ok: false, error: 'Dictionary is not reachable right now. Try again later.' });
  }
});
// Global search: people/posts/hashtags/topics + recent searches
app.get('/api/search/all', requireAuth, requireProfile, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (q.length < 2) return res.status(400).json({ ok: false, error: 'Write at least 2 characters to search.' });
  db.prepare('INSERT INTO search_history (user_id, query, created_at) VALUES (?, ?, ?)').run(req.user.id, q, now());
  db.prepare('DELETE FROM search_history WHERE user_id=? AND id NOT IN (SELECT id FROM search_history WHERE user_id=? ORDER BY id DESC LIMIT 30)').run(req.user.id, req.user.id);
  const like = `%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
  const tag = q.replace(/^#/, '').toLowerCase();
  const posts = db.prepare(
    `${POST_SELECT} WHERE ${POST_VISIBLE_SQL}
       AND (lower(COALESCE(p.caption,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(p.topic,'')) LIKE ? ESCAPE '\\')
     ORDER BY p.created_at DESC LIMIT 30`
  ).all(isAdminUser(req.user) ? 1 : 0, req.user.id, req.user.id, req.user.id, like, like);
  const topics = db.prepare(
    "SELECT topic, COUNT(*) AS c FROM posts WHERE topic != '' AND lower(topic) LIKE ? ESCAPE '\\' GROUP BY lower(topic) ORDER BY c DESC LIMIT 10"
  ).all(like);
  res.json({ ok: true, hashtag: tag, posts: posts.map((r) => postView(r, req.user.id)),
    topics: topics.map((t) => ({ topic: t.topic, count: t.c })) });
});
app.get('/api/me/search-history', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare('SELECT query, MAX(created_at) AS at FROM search_history WHERE user_id=? GROUP BY lower(query) ORDER BY at DESC LIMIT 15').all(req.user.id);
  res.json({ ok: true, searches: rows.map((r) => r.query) });
});
app.delete('/api/me/search-history', requireAuth, requireProfile, (req, res) => {
  db.prepare('DELETE FROM search_history WHERE user_id=?').run(req.user.id);
  res.json({ ok: true, message: 'Search history cleared.' });
});
// Settings: blocked list, sessions/devices, export, storage
app.get('/api/me/blocked', requireAuth, requireProfile, (req, res) => {
  const rows = db.prepare(
    `SELECT u.* FROM blocks b JOIN users u ON u.id=b.blocked_id WHERE b.blocker_id=? ORDER BY b.rowid DESC`).all(req.user.id);
  res.json({ ok: true, users: rows.map((u) => publicUser(u)) });
});
app.get('/api/me/sessions', requireAuth, requireProfile, (req, res) => {
  const current = sha256(parseCookies(req).ot_session || '');
  const rows = db.prepare('SELECT token_hash, created_at, expires_at, user_agent, ip, last_seen_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC').all(req.user.id, now());
  res.json({ ok: true, sessions: rows.map((r) => ({
    current: r.token_hash === current, createdAt: r.created_at, expiresAt: r.expires_at,
    device: (r.user_agent || 'Unknown device').slice(0, 120), ip: r.ip || '', lastSeenAt: r.last_seen_at || r.created_at,
  })) });
});
app.delete('/api/me/sessions/others', requireAuth, requireProfile, (req, res) => {
  const current = sha256(parseCookies(req).ot_session || '');
  const info = db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash != ?').run(req.user.id, current);
  res.json({ ok: true, removed: info.changes, message: 'Logged out from all other devices.' });
});
app.get('/api/me/export', requireAuth, requireProfile, (req, res) => {
  const u = req.user;
  const data = {
    exportedAt: new Date(now()).toISOString(),
    profile: { name: u.name, username: u.username, email: u.email, about: u.about, nativeLanguage: u.native_language, learningLanguage: u.learning_language, country: u.country, proficiency: u.proficiency, interests: u.interests, learningGoals: u.learning_goals, createdAt: u.created_at },
    posts: db.prepare('SELECT id, type, caption, language, topic, created_at FROM posts WHERE user_id=? ORDER BY id').all(u.id),
    messagesSent: db.prepare('SELECT id, chat_id, type, body, created_at FROM messages WHERE sender_id=? ORDER BY id LIMIT 5000').all(u.id),
    vocabulary: db.prepare('SELECT word, meaning, example, language, created_at FROM vocabulary WHERE user_id=? ORDER BY id').all(u.id),
    following: db.prepare('SELECT u.username FROM follows f JOIN users u ON u.id=f.following_id WHERE f.follower_id=?').all(u.id).map((r) => r.username),
    followers: db.prepare('SELECT u.username FROM follows f JOIN users u ON u.id=f.follower_id WHERE f.following_id=?').all(u.id).map((r) => r.username),
    coins: { balance: ensureCoinWallet(u.id).balance,
      transactions: db.prepare('SELECT amount, balance_after, kind, reason, created_at FROM coin_transactions WHERE user_id=? ORDER BY id').all(u.id) },
    giftsReceived: db.prepare('SELECT gift_name, cost, context_type, created_at FROM gift_events WHERE receiver_id=? AND status=? ORDER BY id').all(u.id, 'active'),
    giftsSent: db.prepare('SELECT gift_name, cost, context_type, created_at FROM gift_events WHERE sender_id=? ORDER BY id').all(u.id),
  };
  res.setHeader('Content-Disposition', 'attachment; filename="opentalk-my-data.json"');
  res.json(data);
});
app.get('/api/me/storage', requireAuth, requireProfile, (req, res) => {
  const q = (sql) => db.prepare(sql).get(req.user.id).c;
  res.json({ ok: true,
    posts: q('SELECT COUNT(*) AS c FROM posts WHERE user_id=?'),
    messagesSent: q('SELECT COUNT(*) AS c FROM messages WHERE sender_id=?'),
    vocabulary: q('SELECT COUNT(*) AS c FROM vocabulary WHERE user_id=?'),
    savedPosts: q('SELECT COUNT(*) AS c FROM saved_posts WHERE user_id=?'),
  });
});
// Stickers + GIF pack: bundled original set (no external GIF service/key).
// Template note: ~/workspace/opentalk-gift-src/README.md — glitch ho to wahi se dobara banao.
const STICKERS = [
  { id: 'hello', label: 'Hello!', emoji: '👋' }, { id: 'thanks', label: 'Thank you', emoji: '🙏' },
  { id: 'great', label: 'Great job!', emoji: '🌟' }, { id: 'learn', label: 'Let us learn', emoji: '📚' },
  { id: 'coffee', label: 'Coffee break', emoji: '☕' }, { id: 'laugh', label: 'Ha ha!', emoji: '😂' },
  { id: 'love', label: 'Love it', emoji: '❤️' }, { id: 'ok', label: 'Okay', emoji: '👌' },
  { id: 'bye', label: 'See you', emoji: '👋' }, { id: 'wow', label: 'Wow!', emoji: '😮' },
  { id: 'practice', label: 'Practice time', emoji: '🎯' }, { id: 'friend', label: 'Friends', emoji: '🤝' },
  { id: 'fire', label: 'Fire!', emoji: '🔥' }, { id: 'party', label: 'Party time', emoji: '🎉' },
  { id: 'birthday', label: 'Happy birthday', emoji: '🎂' }, { id: 'congrats', label: 'Congratulations', emoji: '🎊' },
  { id: 'good-morning', label: 'Good morning', emoji: '🌅' }, { id: 'good-night', label: 'Good night', emoji: '🌙' },
  { id: 'miss-you', label: 'Miss you', emoji: '🥺' }, { id: 'sorry', label: 'Sorry', emoji: '😔' },
  { id: 'please', label: 'Please', emoji: '🥹' }, { id: 'yes', label: 'Yes!', emoji: '✅' },
  { id: 'no', label: 'No', emoji: '❌' }, { id: 'wait', label: 'Wait a minute', emoji: '⏳' },
  { id: 'coming', label: 'Coming', emoji: '🏃' }, { id: 'busy', label: 'Busy now', emoji: '💼' },
  { id: 'free', label: 'I am free', emoji: '😊' }, { id: 'call-me', label: 'Call me', emoji: '📞' },
  { id: 'video-call', label: 'Video call?', emoji: '📹' }, { id: 'voice-room', label: 'Join voice room', emoji: '🎙️' },
  { id: 'game', label: 'Let us play', emoji: '🎮' }, { id: 'music', label: 'Music time', emoji: '🎵' },
  { id: 'movie', label: 'Movie time', emoji: '🎬' }, { id: 'food', label: 'Hungry', emoji: '🍔' },
  { id: 'tea-time', label: 'Tea time', emoji: '🍵' }, { id: 'sleepy', label: 'Sleepy', emoji: '😴' },
  { id: 'angry', label: 'Angry', emoji: '😡' }, { id: 'sad', label: 'Sad', emoji: '😢' },
  { id: 'happy', label: 'Happy', emoji: '😄' }, { id: 'cool', label: 'Cool', emoji: '😎' },
  { id: 'thinking', label: 'Thinking', emoji: '🤔' }, { id: 'idea', label: 'Great idea', emoji: '💡' },
  { id: 'clap', label: 'Clap clap', emoji: '👏' }, { id: 'thumbs-up', label: 'Thumbs up', emoji: '👍' },
  { id: 'heart-hands', label: 'Love you', emoji: '🫶' }, { id: 'hug', label: 'Big hug', emoji: '🤗' },
  { id: 'kiss', label: 'Kiss', emoji: '😘' }, { id: 'rose', label: 'Rose for you', emoji: '🌹' },
  { id: 'gift-sticker', label: 'Gift for you', emoji: '🎁' }, { id: 'money', label: 'Coins!', emoji: '🪙' },
  { id: 'crown-sticker', label: 'King/Queen', emoji: '👑' }, { id: 'rocket-sticker', label: 'To the moon', emoji: '🚀' },
  { id: 'study', label: 'Study time', emoji: '✏️' }, { id: 'exam', label: 'Exam time', emoji: '📝' },
  { id: 'result', label: 'Result day', emoji: '🏆' }, { id: 'cricket', label: 'Cricket', emoji: '🏏' },
  { id: 'football-sticker', label: 'Football', emoji: '⚽' }, { id: 'rain', label: 'Rain day', emoji: '🌧️' },
  { id: 'sunny', label: 'Sunny day', emoji: '☀️' }, { id: 'travel', label: 'Travel', emoji: '✈️' },
];
const GIF_PACK = [
  ['heart-beat', 'Heart beat'], ['flower-fall', 'Flowers'], ['cake-party', 'Cake party'],
  ['rocket-fly', 'Rocket'], ['crown-shine', 'Crown'], ['gem-sparkle', 'Gem'],
  ['teddy-hug', 'Teddy hug'], ['balloon-up', 'Balloon'], ['star-twinkle', 'Star'],
  ['coin-spin', 'Coin'], ['icecream-bounce', 'Ice cream'], ['donut-spin', 'Donut'],
  ['butterfly-fly', 'Butterfly'], ['rainbow-glow', 'Rainbow'], ['panda-wave', 'Panda'],
  ['cat-cute', 'Cat'], ['dog-happy', 'Dog'], ['unicorn-magic', 'Unicorn'],
  ['headphones-beat', 'Music'], ['basketball-bounce', 'Basketball'], ['football-kick', 'Football'],
  ['dragon-fire', 'Dragon'], ['phoenix-rise', 'Phoenix'], ['galaxy-spin', 'Galaxy'],
].map(([id, label]) => ({ id, label, url: `/gifs/${id}.gif` }));
const GIF_BY_ID = new Map(GIF_PACK.map((g) => [g.id, g]));
app.get('/api/stickers', requireAuth, requireProfile, (req, res) => res.json({ ok: true, stickers: STICKERS, gifs: GIF_PACK }));
app.get('/api/gifs', requireAuth, requireProfile, (req, res) => res.json({ ok: true, gifs: GIF_PACK }));
app.post('/api/chats/:id/sticker', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const sticker = STICKERS.find((s) => s.id === String((req.body && req.body.stickerId) || ''));
  if (!sticker) return res.status(400).json({ ok: false, error: 'Choose a sticker from the list.' });
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const m = insertMessage(chatId, req.user.id, `${sticker.emoji} ${sticker.label}`, { type: 'sticker' });
  broadcastMessage(m);
  res.json({ ok: true, message: messageView(m, req.user.id) });
});
app.post('/api/chats/:id/gif', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const chatId = Number(req.params.id);
  const gif = GIF_BY_ID.get(String((req.body && req.body.gifId) || ''));
  if (!gif) return res.status(400).json({ ok: false, error: 'Choose a GIF from the list.' });
  const check = canSend(chatId, req.user.id);
  if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
  const m = insertMessage(chatId, req.user.id, gif.id, { type: 'gif' });
  broadcastMessage(m);
  res.json({ ok: true, message: messageView(m, req.user.id) });
});
// Voice rooms + small live (WebRTC mesh, max 8 speakers; real media peer-to-peer)
function roomView(r, userId) {
  const members = db.prepare(
    `SELECT m.*, u.name, u.username, u.avatar, u.avatar_updated_at, u.verified, u.badge, u.title,
       u.effect_frame, u.effect_name, u.effect_bg, u.effect_badge_anim
     FROM voice_room_members m JOIN users u ON u.id=m.user_id WHERE m.room_id=? ORDER BY m.joined_at`).all(r.id);
  return {
    id: r.id, title: r.title, description: r.description, category: r.category,
    language: r.language, kind: r.kind, isPrivate: !!r.is_private, status: r.status,
    hostId: r.host_id, createdAt: r.created_at, memberCount: members.length,
    host: (() => {
      const h = members.find((m) => m.user_id === r.host_id);
      return h ? { id: h.user_id, name: h.name, username: h.username, avatar: avatarUrl(h),
        isFollowing: userId !== r.host_id && isFollowing(userId, r.host_id) } : null;
    })(),
    members: members.map((m) => ({
      id: m.user_id, name: m.name, username: m.username, avatar: avatarUrl(m),
      role: m.role, muted: !!m.muted, handRaised: !!m.hand_raised,
      online: presence.has(m.user_id) && presence.get(m.user_id).size > 0,
    })),
    myRole: (members.find((m) => m.user_id === userId) || {}).role || null,
  };
}
function getRoom(id) { return db.prepare('SELECT * FROM voice_rooms WHERE id=?').get(Number(id)); }
function promoteNextHand(roomId) {
  const speakers = db.prepare(
    "SELECT COUNT(*) AS c FROM voice_room_members WHERE room_id=? AND role IN ('host','cohost','speaker')").get(roomId).c;
  if (speakers >= 8) return;
  const next = db.prepare(
    "SELECT * FROM voice_room_members WHERE room_id=? AND role='listener' AND hand_raised=1 ORDER BY joined_at LIMIT 1").get(roomId);
  if (!next) return;
  db.prepare("UPDATE voice_room_members SET role='speaker', muted=0, hand_raised=0 WHERE room_id=? AND user_id=?")
    .run(roomId, next.user_id);
  emitToUser(next.user_id, 'room:stage', { roomId });
}
function endRoomNow(room, exceptUserId) {
  db.prepare("UPDATE voice_rooms SET status='ended', ended_at=? WHERE id=?").run(now(), room.id);
  const view = roomView(getRoom(room.id), exceptUserId);
  for (const m of view.members) if (m.id !== exceptUserId) emitToUser(m.id, 'room:ended', { roomId: room.id });
  db.prepare('DELETE FROM voice_room_members WHERE room_id=?').run(room.id);
}
function leaveRoomNow(room, userId, endRoom) {
  const wasSpeaker = db.prepare(
    "SELECT role FROM voice_room_members WHERE room_id=? AND user_id=?").get(room.id, userId);
  if (room.host_id === userId && endRoom) { endRoomNow(room, userId); return { ended: true }; }
  db.prepare('DELETE FROM voice_room_members WHERE room_id=? AND user_id=?').run(room.id, userId);
  const rest = db.prepare(
    `SELECT * FROM voice_room_members WHERE room_id=?
     ORDER BY CASE role WHEN 'cohost' THEN 0 WHEN 'speaker' THEN 1 ELSE 2 END, joined_at`).all(room.id);
  if (!rest.length) {
    db.prepare("UPDATE voice_rooms SET status='ended', ended_at=? WHERE id=?").run(now(), room.id);
    return { ended: true };
  }
  let newHostId = null;
  if (room.host_id === userId) {
    newHostId = rest[0].user_id;
    db.prepare('UPDATE voice_rooms SET host_id=? WHERE id=?').run(newHostId, room.id);
    db.prepare("UPDATE voice_room_members SET role='host', muted=0, hand_raised=0 WHERE room_id=? AND user_id=?")
      .run(room.id, newHostId);
    emitToUser(newHostId, 'room:host', { roomId: room.id });
  }
  if (wasSpeaker && ['host', 'cohost', 'speaker'].includes(wasSpeaker.role)) promoteNextHand(room.id);
  const view = roomView(getRoom(room.id), userId);
  for (const m of view.members) emitToUser(m.id, 'room:update', { room: view });
  return { ended: false, newHostId, room: view };
}
function leaveOtherRooms(userId, exceptRoomId) {
  const mine = db.prepare(
    `SELECT r.* FROM voice_rooms r JOIN voice_room_members m ON m.room_id=r.id
     WHERE m.user_id=? AND r.id<>? AND r.status='open'`).all(userId, Number(exceptRoomId) || 0);
  for (const r of mine) leaveRoomNow(r, userId, false);
}
function otherOpenRooms(user, excludeId) {
  const rows = db.prepare(
    "SELECT * FROM voice_rooms WHERE status='open' AND is_private=0 AND id<>? ORDER BY created_at DESC LIMIT 50"
  ).all(Number(excludeId) || 0);
  return rows.filter((r) => {
    const host = db.prepare('SELECT * FROM users WHERE id=?').get(r.host_id);
    return host && !ageGroupMismatch(user, host) && !isBlockedEither(user.id, r.host_id)
      && !db.prepare('SELECT 1 FROM voice_room_bans WHERE room_id=? AND user_id=?').get(r.id, user.id);
  }).map((r) => roomView(r, user.id));
}
app.get('/api/rooms', requireAuth, requireProfile, (req, res) => {
  db.prepare(`UPDATE voice_rooms SET status='ended', ended_at=?
    WHERE status='open' AND id NOT IN (SELECT room_id FROM voice_room_members)`).run(now());
  const kind = String(req.query.kind || '').trim();
  const rows = db.prepare(
    `SELECT * FROM voice_rooms WHERE status='open' AND is_private=0
       ${kind ? 'AND kind=?' : ''} ORDER BY created_at DESC LIMIT 50`
  ).all(...(kind ? [kind] : []));
  res.json({ ok: true, rooms: rows.filter((r) => {
    const host = db.prepare('SELECT * FROM users WHERE id=?').get(r.host_id);
    return host && !ageGroupMismatch(req.user, host) && !isBlockedEither(req.user.id, r.host_id);
  }).map((r) => roomView(r, req.user.id)) });
});
app.post('/api/rooms', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const title = String((req.body && req.body.title) || '').trim().slice(0, 80);
  if (title.length < 3) return res.status(400).json({ ok: false, error: 'Give the room a title (3 to 80 characters).' });
  if (wordFilterHit(title)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it.' });
  const kind = req.body && req.body.kind === 'live' ? 'live' : 'voice';
  const language = String((req.body && req.body.language) || '').trim();
  if (language && !LANGUAGES.includes(language)) return res.status(400).json({ ok: false, error: 'Choose a language from the list.' });
  leaveOtherRooms(req.user.id, 0);
  const info = db.prepare(
    `INSERT INTO voice_rooms (host_id, title, description, category, language, kind, is_private, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(req.user.id, title, String((req.body && req.body.description) || '').trim().slice(0, 300),
    String((req.body && req.body.category) || 'Language practice').trim().slice(0, 40),
    language, kind, req.body && req.body.isPrivate ? 1 : 0, now());
  const roomId = Number(info.lastInsertRowid);
  db.prepare("INSERT INTO voice_room_members (room_id, user_id, role, muted, joined_at) VALUES (?, ?, 'host', 0, ?)")
    .run(roomId, req.user.id, now());
  res.json({ ok: true, room: roomView(getRoom(roomId), req.user.id) });
});
app.get('/api/rooms/:id', requireAuth, requireProfile, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room || room.status !== 'open') return res.status(404).json({ ok: false, error: 'Room not found or it has ended.' });
  const messages = db.prepare(
    `SELECT m.*, u.username, u.name, u.avatar, u.avatar_updated_at FROM voice_room_messages m JOIN users u ON u.id=m.user_id
     WHERE m.room_id=? ORDER BY m.id DESC LIMIT 50`).all(room.id).reverse();
  res.json({ ok: true, room: roomView(room, req.user.id),
    messages: messages.map((m) => ({ id: m.id, body: m.body, createdAt: m.created_at, username: m.username, name: m.name,
      userId: m.user_id, avatar: avatarUrl(m),
      gift: m.gift_event_id ? giftEventView(db.prepare('SELECT * FROM gift_events WHERE id=?').get(m.gift_event_id)) : null })) });
});
app.post('/api/rooms/:id/join', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room || room.status !== 'open') return res.status(404).json({ ok: false, error: 'Room not found or it has ended.' });
  const host = db.prepare('SELECT * FROM users WHERE id=?').get(room.host_id);
  if (host && ageGroupMismatch(req.user, host)) return res.status(403).json({ ok: false, error: 'This room is for a different age group.' });
  if (isBlockedEither(req.user.id, room.host_id)) return res.status(403).json({ ok: false, error: 'You cannot join this room.' });
  if (db.prepare('SELECT 1 FROM voice_room_bans WHERE room_id=? AND user_id=?').get(room.id, req.user.id)) {
    return res.status(403).json({ ok: false, error: 'The host removed you from this room.' });
  }
  const count = db.prepare('SELECT COUNT(*) AS c FROM voice_room_members WHERE room_id=?').get(room.id).c;
  const existing = db.prepare('SELECT * FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id);
  if (!existing && count >= 50) return res.status(400).json({ ok: false, error: 'This room is full.' });
  leaveOtherRooms(req.user.id, room.id);
  if (!existing) {
    db.prepare("INSERT INTO voice_room_members (room_id, user_id, role, muted, joined_at) VALUES (?, ?, 'listener', 1, ?)")
      .run(room.id, req.user.id, now());
    if (room.host_id !== req.user.id) {
      awardCoins(req.user.id, 5, 'voice_room', 'Joined a voice room', 'room', room.id, { dailyKindLimit: 2 });
    }
  }
  const view = roomView(getRoom(room.id), req.user.id);
  for (const m of view.members) emitToUser(m.id, 'room:update', { room: view });
  res.json({ ok: true, room: view });
});
app.post('/api/rooms/:id/leave', requireAuth, requireProfile, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ ok: false, error: 'Room not found.' });
  const result = leaveRoomNow(room, req.user.id, !!(req.body && req.body.end));
  res.json({ ok: true, ended: result.ended, newHostId: result.newHostId || null,
    message: result.ended ? 'Room ended.' : 'You left the room.',
    room: result.room || null, nextRooms: otherOpenRooms(req.user, room.id) });
});
app.post('/api/rooms/:id/hand', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  const member = room && db.prepare('SELECT * FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id);
  if (!room || !member) return res.status(404).json({ ok: false, error: 'Join the room first.' });
  if (req.body && req.body.raised && member.role !== 'listener') {
    return res.status(400).json({ ok: false, error: 'You are already on the stage.' });
  }
  db.prepare('UPDATE voice_room_members SET hand_raised=? WHERE room_id=? AND user_id=?')
    .run(req.body && req.body.raised ? 1 : 0, room.id, req.user.id);
  const view = roomView(getRoom(room.id), req.user.id);
  for (const m of view.members) emitToUser(m.id, 'room:update', { room: view });
  res.json({ ok: true, room: view });
});
app.post('/api/rooms/:id/moderate', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ ok: false, error: 'Room not found.' });
  const me = db.prepare('SELECT * FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id);
  if (!me || room.host_id !== req.user.id) return res.status(403).json({ ok: false, error: 'Only the host who made this room can do this.' });
  const targetId = Number(req.body && req.body.userId);
  const action = String((req.body && req.body.action) || '');
  const target = db.prepare('SELECT * FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, targetId);
  if (!target || targetId === room.host_id) return res.status(404).json({ ok: false, error: 'Member not found.' });
  if (action === 'speaker') {
    const speakers = db.prepare("SELECT COUNT(*) AS c FROM voice_room_members WHERE room_id=? AND role IN ('host','cohost','speaker')").get(room.id).c;
    if (speakers >= 8) return res.status(400).json({ ok: false, error: 'Only 8 speakers can speak at one time in a small room.' });
    db.prepare("UPDATE voice_room_members SET role='speaker', muted=0, hand_raised=0 WHERE room_id=? AND user_id=?").run(room.id, targetId);
  } else if (action === 'listener') {
    db.prepare("UPDATE voice_room_members SET role='listener', muted=1, hand_raised=0 WHERE room_id=? AND user_id=?").run(room.id, targetId);
    promoteNextHand(room.id);
  } else if (action === 'cohost') {
    if (me.role !== 'host') return res.status(403).json({ ok: false, error: 'Only the host can make a co-host.' });
    db.prepare("UPDATE voice_room_members SET role='cohost', muted=0 WHERE room_id=? AND user_id=?").run(room.id, targetId);
  } else if (action === 'mute') {
    db.prepare('UPDATE voice_room_members SET muted=1 WHERE room_id=? AND user_id=?').run(room.id, targetId);
  } else if (action === 'decline-hand') {
    db.prepare('UPDATE voice_room_members SET hand_raised=0 WHERE room_id=? AND user_id=?').run(room.id, targetId);
    emitToUser(targetId, 'room:hand-declined', { roomId: room.id });
  } else if (action === 'remove') {
    db.prepare('DELETE FROM voice_room_members WHERE room_id=? AND user_id=?').run(room.id, targetId);
    db.prepare('INSERT OR IGNORE INTO voice_room_bans (room_id, user_id, created_at) VALUES (?, ?, ?)').run(room.id, targetId, now());
    emitToUser(targetId, 'room:removed', { roomId: room.id });
    promoteNextHand(room.id);
  } else return res.status(400).json({ ok: false, error: 'Choose a correct action.' });
  const view = roomView(getRoom(room.id), req.user.id);
  for (const m of view.members) emitToUser(m.id, 'room:update', { room: view });
  res.json({ ok: true, room: view });
});
app.post('/api/rooms/:id/messages', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  const member = room && db.prepare('SELECT * FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id);
  if (!room || room.status !== 'open' || !member) return res.status(404).json({ ok: false, error: 'Join the room first.' });
  const body = String((req.body && req.body.body) || '').trim().slice(0, 500);
  if (!body) return res.status(400).json({ ok: false, error: 'Write a message first.' });
  if (wordFilterHit(body)) return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it.' });
  const info = db.prepare('INSERT INTO voice_room_messages (room_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(room.id, req.user.id, body, now());
  const msg = { id: Number(info.lastInsertRowid), body, createdAt: now(), username: req.user.username,
    name: req.user.name, userId: req.user.id, avatar: avatarUrl(req.user) };
  for (const m of roomView(room, req.user.id).members) emitToUser(m.id, 'room:message', { roomId: room.id, message: msg });
  res.json({ ok: true, message: msg });
});
app.post('/api/rooms/:id/report', requireAuth, requireProfile, socialLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room) return res.status(404).json({ ok: false, error: 'Room not found.' });
  const reason = String((req.body && req.body.reason) || '').trim().slice(0, 500);
  if (!reason) return res.status(400).json({ ok: false, error: 'Write the reason for the report.' });
  db.prepare('INSERT INTO reports (reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?)')
    .run(req.user.id, room.host_id, `Room "${room.title}": ${reason}`, now());
  res.json({ ok: true, message: 'Report received. Thank you.' });
});
app.post('/api/rooms/:id/invite', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const room = getRoom(req.params.id);
  if (!room || room.status !== 'open') return res.status(404).json({ ok: false, error: 'Room not found.' });
  const target = findUserByUsername(req.body && req.body.username);
  if (!target || target.id === req.user.id || isBlockedEither(req.user.id, target.id)) return res.status(404).json({ ok: false, error: 'User not found.' });
  notify(target.id, req.user.id, room.kind === 'live' ? 'live' : 'room', null, null, `invited you to "${room.title}"`);
  res.json({ ok: true, message: `Invitation sent to @${target.username}.` });
});


// ---------------------------------------------------------------- gifts & coins
// Coins sirf app ke andar kamaye jate hain. Khareedna/payment nahi hai.
// Balance hamesha server par hai; client ke bheje rate/count par bharosa nahi.
const COIN_WELCOME = 100;
const COIN_DAILY_EARN_CAP = 80;
const COIN_DAILY_GIFT_SPEND_CAP = 5000;
const COIN_DAILY_GIFT_COUNT_CAP = 20;
const GIFT_RECEIVER_PERCENT = 40;
function giftReceiverCoins(cost) { return Math.floor((Number(cost) || 0) * GIFT_RECEIVER_PERCENT / 100); }
const GIFT_CATALOG = [
  // Saste gift: roz bhej sakte ho (5-20 coins)
  { id: 'flower', name: 'Flower', icon: 'flower', cost: 5, color: '#ee46bc', tier: 'Everyday' },
  { id: 'heart', name: 'Heart', icon: 'heart', cost: 8, color: '#e0245e', tier: 'Everyday' },
  { id: 'tea', name: 'Tea', icon: 'tea', cost: 10, color: '#12b76a', tier: 'Everyday' },
  { id: 'candy', name: 'Candy', icon: 'candy', cost: 12, color: '#f63d68', tier: 'Everyday' },
  { id: 'balloon', name: 'Balloon', icon: 'balloon', cost: 15, color: '#2e90fa', tier: 'Everyday' },
  { id: 'chocolate', name: 'Chocolate', icon: 'chocolate', cost: 18, color: '#93370d', tier: 'Everyday' },
  { id: 'teddy', name: 'Teddy Bear', icon: 'teddy', cost: 20, color: '#dc6803', tier: 'Everyday' },
  { id: 'icecream', name: 'Ice Cream', icon: 'icecream', cost: 6, color: '#ee46bc', tier: 'Everyday', effect: 'bounce' },
  { id: 'donut', name: 'Donut', icon: 'donut', cost: 9, color: '#f63d68', tier: 'Everyday', effect: 'spin' },
  { id: 'pizza', name: 'Pizza', icon: 'pizza', cost: 11, color: '#f79009', tier: 'Everyday', effect: 'bounce' },
  { id: 'burger', name: 'Burger', icon: 'burger', cost: 13, color: '#dc6803', tier: 'Everyday', effect: 'bounce' },
  { id: 'juice', name: 'Juice', icon: 'juice', cost: 14, color: '#f79009', tier: 'Everyday', effect: 'sway' },
  { id: 'popcorn', name: 'Popcorn', icon: 'popcorn', cost: 16, color: '#ee46bc', tier: 'Everyday', effect: 'fall' },
  { id: 'cupcake', name: 'Cupcake', icon: 'cupcake', cost: 17, color: '#ee46bc', tier: 'Everyday', effect: 'bounce' },
  { id: 'lollipop', name: 'Lollipop', icon: 'lollipop', cost: 19, color: '#06aed4', tier: 'Everyday', effect: 'spin' },
  { id: 'butterfly', name: 'Butterfly', icon: 'butterfly', cost: 22, color: '#7a5af8', tier: 'Everyday', effect: 'float' },
  { id: 'rainbow', name: 'Rainbow', icon: 'rainbow', cost: 23, color: '#12b76a', tier: 'Everyday', effect: 'zoom' },
  // Beech wale gift: kuch din ki kamai (25-200 coins)
  { id: 'star', name: 'Star', icon: 'star', cost: 25, color: '#f79009', tier: 'Special' },
  { id: 'book', name: 'Book', icon: 'book', cost: 30, color: '#079455', tier: 'Special' },
  { id: 'coffee', name: 'Coffee', icon: 'coffee', cost: 35, color: '#b54708', tier: 'Special' },
  { id: 'cake', name: 'Cake', icon: 'cake', cost: 50, color: '#7a5af8', tier: 'Special' },
  { id: 'medal', name: 'Medal', icon: 'medal', cost: 75, color: '#dc6803', tier: 'Special' },
  { id: 'trophy', name: 'Trophy', icon: 'trophy', cost: 100, color: '#b54708', tier: 'Special' },
  { id: 'guitar', name: 'Guitar', icon: 'guitar', cost: 120, color: '#93370d', tier: 'Special' },
  { id: 'camera', name: 'Camera', icon: 'camera', cost: 150, color: '#363f72', tier: 'Special' },
  { id: 'bicycle', name: 'Bicycle', icon: 'bike', cost: 200, color: '#0e9384', tier: 'Special' },
  { id: 'panda', name: 'Panda', icon: 'panda', cost: 28, color: '#363f72', tier: 'Special', effect: 'bounce' },
  { id: 'cat', name: 'Cat', icon: 'cat', cost: 32, color: '#ee46bc', tier: 'Special', effect: 'bounce' },
  { id: 'dog', name: 'Dog', icon: 'dog', cost: 38, color: '#dc6803', tier: 'Special', effect: 'bounce' },
  { id: 'unicorn', name: 'Unicorn', icon: 'unicorn', cost: 42, color: '#7a5af8', tier: 'Special', effect: 'float' },
  { id: 'perfume', name: 'Perfume', icon: 'perfume', cost: 45, color: '#ee46bc', tier: 'Special', effect: 'twinkle' },
  { id: 'watch', name: 'Luxury Watch', icon: 'watch', cost: 55, color: '#b54708', tier: 'Special', effect: 'twinkle' },
  { id: 'sunglasses', name: 'Sunglasses', icon: 'sunglasses', cost: 60, color: '#175cd3', tier: 'Special', effect: 'zoom' },
  { id: 'shoes', name: 'Stylish Shoes', icon: 'shoes', cost: 65, color: '#6941c6', tier: 'Special', effect: 'bounce' },
  { id: 'handbag', name: 'Luxury Handbag', icon: 'handbag', cost: 80, color: '#363f72', tier: 'Special', effect: 'sway' },
  { id: 'headphones', name: 'Headphones', icon: 'headphones', cost: 90, color: '#175cd3', tier: 'Special', effect: 'zoom' },
  { id: 'microphone', name: 'Microphone', icon: 'microphone', cost: 110, color: '#6941c6', tier: 'Special', effect: 'bounce' },
  { id: 'piano', name: 'Grand Piano', icon: 'piano', cost: 130, color: '#363f72', tier: 'Special', effect: 'fall' },
  { id: 'violin', name: 'Violin', icon: 'violin', cost: 140, color: '#93370d', tier: 'Special', effect: 'sway' },
  { id: 'skateboard', name: 'Skateboard', icon: 'skateboard', cost: 160, color: '#6941c6', tier: 'Special', effect: 'spin' },
  { id: 'basketball', name: 'Basketball', icon: 'basketball', cost: 175, color: '#dc6803', tier: 'Special', effect: 'bounce' },
  { id: 'football', name: 'Football', icon: 'football', cost: 190, color: '#12b76a', tier: 'Special', effect: 'spin' },
  { id: 'helicopter', name: 'Helicopter', icon: 'helicopter', cost: 220, color: '#175cd3', tier: 'Special', effect: 'rise' },
  { id: 'train', name: 'Luxury Train', icon: 'train', cost: 275, color: '#6941c6', tier: 'Special', effect: 'rise' },
  // Mehange gift: bachat karke (300-5000 coins)
  { id: 'gem', name: 'Gem', icon: 'gem', cost: 300, color: '#06aed4', tier: 'Luxury' },
  { id: 'ring', name: 'Diamond Ring', icon: 'ring', cost: 400, color: '#7a5af8', tier: 'Luxury' },
  { id: 'crown', name: 'Crown', icon: 'crown', cost: 500, color: '#b54708', tier: 'Luxury' },
  { id: 'car', name: 'Sports Car', icon: 'car', cost: 750, color: '#d92d20', tier: 'Luxury' },
  { id: 'yacht', name: 'Yacht', icon: 'yacht', cost: 1000, color: '#175cd3', tier: 'Luxury' },
  { id: 'plane', name: 'Private Plane', icon: 'plane', cost: 1500, color: '#363f72', tier: 'Luxury' },
  { id: 'rocket', name: 'Rocket', icon: 'rocket', cost: 2000, color: '#6941c6', tier: 'Luxury' },
  { id: 'island', name: 'Island', icon: 'island', cost: 3000, color: '#079455', tier: 'Luxury' },
  { id: 'castle', name: 'Castle', icon: 'castle', cost: 4000, color: '#6941c6', tier: 'Luxury' },
  { id: 'palace', name: 'Palace', icon: 'palace', cost: 5000, color: '#b54708', tier: 'Luxury' },
  { id: 'hotair', name: 'Hot Air Balloon', icon: 'hotair', cost: 350, color: '#ee46bc', tier: 'Luxury', effect: 'float' },
  { id: 'ferris', name: 'Ferris Wheel', icon: 'ferris', cost: 650, color: '#7a5af8', tier: 'Luxury', effect: 'spin' },
  { id: 'dragon', name: 'Dragon', icon: 'dragon', cost: 850, color: '#6941c6', tier: 'Luxury', effect: 'float' },
  { id: 'phoenix', name: 'Phoenix', icon: 'phoenix', cost: 900, color: '#f63d68', tier: 'Luxury', effect: 'rise' },
  { id: 'treasure', name: 'Treasure Chest', icon: 'treasure', cost: 1250, color: '#b54708', tier: 'Luxury', effect: 'twinkle' },
  { id: 'throne', name: 'Golden Throne', icon: 'throne', cost: 1750, color: '#b54708', tier: 'Luxury', effect: 'zoom' },
  { id: 'station', name: 'Space Station', icon: 'station', cost: 2500, color: '#175cd3', tier: 'Luxury', effect: 'twinkle' },
  { id: 'galaxy', name: 'Galaxy', icon: 'galaxy', cost: 4500, color: '#6941c6', tier: 'Luxury', effect: 'spin' },
];
const GIFT_BY_ID = new Map(GIFT_CATALOG.map((g) => [g.id, g]));
const COIN_EARN_RULES = [
  { kind: 'daily_checkin', label: 'Daily check-in', coins: 25, dailyLimit: 1 },
  { kind: 'moment', label: 'Post a moment', coins: 5, dailyLimit: 3 },
  { kind: 'correction', label: 'Help with a correction', coins: 5, dailyLimit: 5 },
  { kind: 'voice_room', label: 'Join a voice room', coins: 5, dailyLimit: 2 },
];
function coinDayStart(ts = now()) {
  const IST = 5.5 * 3600 * 1000;
  return Math.floor((ts + IST) / 86400000) * 86400000 - IST;
}
function coinDayKey(ts = now()) {
  return new Date(ts + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}
function ensureCoinWallet(userId) {
  const t = now();
  const inserted = db.prepare(
    'INSERT OR IGNORE INTO coin_wallets (user_id, balance, frozen, created_at, updated_at) VALUES (?, ?, 0, ?, ?)'
  ).run(userId, COIN_WELCOME, t, t);
  if (inserted.changes) {
    db.prepare(
      `INSERT OR IGNORE INTO coin_transactions
         (user_id, amount, balance_after, kind, reason, dedupe_key, created_at)
       VALUES (?, ?, ?, 'welcome', 'Welcome coins', ?, ?)`
    ).run(userId, COIN_WELCOME, COIN_WELCOME, `welcome:${userId}`, t);
  }
  return db.prepare('SELECT * FROM coin_wallets WHERE user_id = ?').get(userId);
}
function coinTxView(r) {
  return {
    id: r.id, amount: r.amount, balanceAfter: r.balance_after, kind: r.kind,
    reason: r.reason || '', referenceType: r.reference_type || null,
    referenceId: r.reference_id || null, createdAt: r.created_at,
  };
}
function earnedToday(userId, kind) {
  const row = db.prepare(
    `SELECT COUNT(*) AS c, COALESCE(SUM(amount),0) AS total FROM coin_transactions
     WHERE user_id = ? AND amount > 0 AND created_at >= ?
       AND kind IN ('daily_checkin','moment','correction','voice_room')
       ${kind ? 'AND kind = ?' : ''}`
  ).get(...(kind ? [userId, coinDayStart(), kind] : [userId, coinDayStart()]));
  return row || { c: 0, total: 0 };
}
function awardCoins(userId, amount, kind, reason, referenceType, referenceId, opts = {}) {
  amount = Math.floor(Number(amount) || 0);
  if (!userId || amount <= 0) return { awarded: 0, balance: ensureCoinWallet(userId).balance };
  const wallet = ensureCoinWallet(userId);
  if (wallet.frozen) return { awarded: 0, balance: wallet.balance, frozen: true };
  const dedupeKey = opts.dedupeKey
    || (referenceType && referenceId ? `${kind}:${referenceType}:${referenceId}:${userId}` : null);
  if (dedupeKey && db.prepare('SELECT 1 FROM coin_transactions WHERE dedupe_key = ?').get(dedupeKey)) {
    return { awarded: 0, balance: wallet.balance, duplicate: true };
  }
  if (opts.dailyKindLimit) {
    const today = earnedToday(userId, kind);
    if (today.c >= opts.dailyKindLimit) return { awarded: 0, balance: wallet.balance, limitReached: true };
  }
  const earned = earnedToday(userId).total;
  const allowed = Math.max(0, Math.min(amount, COIN_DAILY_EARN_CAP - earned));
  if (!allowed) return { awarded: 0, balance: wallet.balance, limitReached: true };
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = ensureCoinWallet(userId);
    if (fresh.frozen) { db.exec('ROLLBACK'); return { awarded: 0, balance: fresh.balance, frozen: true }; }
    if (dedupeKey && db.prepare('SELECT 1 FROM coin_transactions WHERE dedupe_key = ?').get(dedupeKey)) {
      db.exec('ROLLBACK');
      return { awarded: 0, balance: fresh.balance, duplicate: true };
    }
    const balanceAfter = fresh.balance + allowed;
    db.prepare('UPDATE coin_wallets SET balance = ?, updated_at = ? WHERE user_id = ?')
      .run(balanceAfter, now(), userId);
    db.prepare(
      `INSERT INTO coin_transactions
         (user_id, amount, balance_after, kind, reason, reference_type, reference_id, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(userId, allowed, balanceAfter, kind, reason || '', referenceType || null,
      referenceId || null, dedupeKey, now());
    db.exec('COMMIT');
    emitToUser(userId, 'coins:update', { balance: balanceAfter });
    return { awarded: allowed, balance: balanceAfter };
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
}
function giftEventView(g) {
  if (!g) return null;
  const catalog = GIFT_BY_ID.get(g.gift_id) || {};
  return {
    id: g.id, giftId: g.gift_id, name: g.gift_name, icon: g.icon,
    color: catalog.color || '#7a5af8', cost: g.cost,
    receiverCoins: g.receiver_coins || 0, effect: catalog.effect || null,
    senderId: g.sender_id, receiverId: g.receiver_id,
    contextType: g.context_type, contextId: g.context_id || null,
    note: g.note || '', status: g.status, refunded: !!g.refunded_at,
    createdAt: g.created_at,
  };
}
function giftForMessage(m) {
  if (m.gift_event_id) {
    const g = db.prepare('SELECT * FROM gift_events WHERE id = ?').get(m.gift_event_id);
    if (g) return giftEventView(g);
  }
  const catalog = GIFT_BY_ID.get(m.gift_id || '');
  return catalog ? { giftId: catalog.id, name: catalog.name, icon: catalog.icon, color: catalog.color, cost: catalog.cost, receiverCoins: 0, status: 'active' } : null;
}
function giftSummaryFor(userId) {
  const total = db.prepare(
    "SELECT COUNT(*) AS c, COALESCE(SUM(cost),0) AS coins FROM gift_events WHERE receiver_id = ? AND status = 'active'"
  ).get(userId);
  const byGift = db.prepare(
    `SELECT gift_id, gift_name, icon, COUNT(*) AS c FROM gift_events
     WHERE receiver_id = ? AND status = 'active'
     GROUP BY gift_id, gift_name, icon ORDER BY c DESC, gift_name ASC`
  ).all(userId).map((r) => ({
    giftId: r.gift_id, name: r.gift_name, icon: r.icon,
    color: (GIFT_BY_ID.get(r.gift_id) || {}).color || '#7a5af8', count: r.c,
  }));
  const recent = db.prepare(
    `SELECT g.*, u.name AS sender_name, u.username AS sender_username,
       u.avatar AS sender_avatar, u.avatar_updated_at AS sender_avatar_updated_at
     FROM gift_events g JOIN users u ON u.id = g.sender_id
     WHERE g.receiver_id = ? AND g.status = 'active'
     ORDER BY g.id DESC LIMIT 20`
  ).all(userId).map((g) => ({
    ...giftEventView(g),
    sender: {
      id: g.sender_id, name: g.sender_name, username: g.sender_username,
      avatar: avatarUrl({ username: g.sender_username, avatar: g.sender_avatar, avatar_updated_at: g.sender_avatar_updated_at }),
    },
  }));
  return { total: total.c, coinsValue: total.coins, byGift, recent };
}
function coinWalletView(userId) {
  const wallet = ensureCoinWallet(userId);
  const ownerRow = db.prepare('SELECT email, is_bot FROM users WHERE id = ?').get(userId);
  const unlimited = isOwnerUser(ownerRow);
  const history = db.prepare(
    'SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100'
  ).all(userId).map(coinTxView);
  const today = earnedToday(userId);
  const checkin = db.prepare(
    "SELECT 1 FROM coin_transactions WHERE user_id = ? AND dedupe_key = ?"
  ).get(userId, `daily_checkin:${userId}:${coinDayKey()}`);
  const sent = db.prepare(
    "SELECT COUNT(*) AS c, COALESCE(SUM(cost),0) AS coins FROM gift_events WHERE sender_id = ?"
  ).get(userId);
  return {
    balance: wallet.balance, unlimited, frozen: unlimited ? false : !!wallet.frozen,
    catalog: GIFT_CATALOG,
    earnRules: COIN_EARN_RULES.map((r) => ({
      ...r, doneToday: earnedToday(userId, r.kind).c,
    })),
    earnedToday: today.total, dailyEarnCap: COIN_DAILY_EARN_CAP,
    checkInAvailable: !unlimited && !checkin && !wallet.frozen,
    history,
    giftsReceived: giftSummaryFor(userId),
    giftsSent: { total: sent.c, coinsValue: sent.coins },
    note: unlimited ? 'Owner account: unlimited coins. Gifts do not take coins from you. The receiver gets 40% of the gift coins.' : 'Coins are earned in OpenTalk. Coins cannot be bought with money. When you receive a gift, 40% of its coins are added to your balance.',
    giftReceiverPercent: GIFT_RECEIVER_PERCENT,
  };
}
app.get('/api/me/coins', requireAuth, requireProfile, (req, res) => {
  res.json({ ok: true, ...coinWalletView(req.user.id) });
});
app.post('/api/me/coins/check-in', requireAuth, requireProfile, writeLimiter, (req, res) => {
  if (isOwnerUser(req.user)) {
    return res.json({ ok: true, awarded: 0, unlimited: true,
      message: 'Owner account has unlimited coins. No check-in needed.', ...coinWalletView(req.user.id) });
  }
  const result = awardCoins(req.user.id, 25, 'daily_checkin', 'Daily check-in', null, null, {
    dedupeKey: `daily_checkin:${req.user.id}:${coinDayKey()}`, dailyKindLimit: 1,
  });
  if (result.frozen) return res.status(403).json({ ok: false, code: 'coins_frozen', error: 'Coins are paused on your account by the admin.' });
  if (!result.awarded) {
    return res.json({ ok: true, awarded: 0, balance: result.balance,
      message: result.limitReached ? 'Today’s earning limit is complete.' : 'Today’s check-in coins are already collected.', ...coinWalletView(req.user.id) });
  }
  res.json({ ok: true, awarded: result.awarded, balance: result.balance,
    message: `You earned ${result.awarded} coins.`, ...coinWalletView(req.user.id) });
});
app.get('/api/users/:username/gifts', requireAuth, requireProfile, (req, res) => {
  const target = findUserByUsername(req.params.username);
  if (!target || !target.name || botHiddenFromViewer(target, req.user)) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  if (target.id !== req.user.id && (target.suspended || isBlockedEither(req.user.id, target.id))) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  res.json({ ok: true, gifts: giftSummaryFor(target.id) });
});
// Owner bot icon se AI Assistant ka mode badalta hai. Sirf owner/admin.
app.get('/api/owner/assistant', requireAuth, requireProfile, requireAdmin, (req, res) => {
  res.json({ ok: true, mode: ownerAssistantMode() });
});
app.post('/api/owner/assistant', requireAuth, requireProfile, requireAdmin, writeLimiter, (req, res) => {
  const mode = String((req.body || {}).mode || '').trim().toLowerCase();
  if (!['auto', 'on', 'off'].includes(mode)) {
    return res.status(400).json({ ok: false, error: 'Choose Auto, On or Off for the AI Assistant.' });
  }
  setSetting('owner_assistant_mode', mode);
  auditAdmin(req, 'owner_assistant_mode', 'owner', req.user.id, mode);
  res.json({ ok: true, mode, user: meUser(req.user),
    message: mode === 'on'
      ? 'AI Assistant is on. It will handle replies whether you are online or offline.'
      : mode === 'off'
        ? 'AI Assistant is off. You will reply yourself.'
        : 'AI Assistant is on Auto. It handles replies whether you are online or offline. Only Off stops it.' });
});
// Owner kisi bhi asal user ko coin de sakta hai. Owner ke coin nahi katte
// (unlimited), dusre ke balance me asal me judte hain aur history me dikhta hai.
app.post('/api/owner/give-coins', requireAuth, requireProfile, requireAdmin, writeLimiter, (req, res) => {
  const body = req.body || {};
  const amount = Math.floor(Number(body.amount));
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
    return res.status(400).json({ ok: false, error: 'Write an amount between 1 and 100000 coins.' });
  }
  let target = null;
  if (body.username) target = findUserByUsername(body.username);
  else if (Number.isInteger(Number(body.userId))) {
    target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(body.userId));
  }
  if (!target || target.is_bot || !target.name || !target.username) {
    return res.status(404).json({ ok: false, error: 'User not found.' });
  }
  if (target.id === req.user.id) {
    return res.status(400).json({ ok: false, error: 'Owner already has unlimited coins.' });
  }
  if (target.suspended) return res.status(403).json({ ok: false, error: 'This user is suspended right now.' });
  const note = String(body.note || body.reason || '').trim().slice(0, 120);
  const reason = `Coins given by owner @${req.user.username}${note ? `: ${note}` : ''}`;
  let balanceAfter = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = ensureCoinWallet(target.id);
    balanceAfter = fresh.balance + amount;
    db.prepare('UPDATE coin_wallets SET balance=?, updated_at=? WHERE user_id=?')
      .run(balanceAfter, now(), target.id);
    db.prepare(
      `INSERT INTO coin_transactions
         (user_id, amount, balance_after, kind, reason, reference_type, reference_id, created_at)
       VALUES (?, ?, ?, 'owner_gift', ?, 'owner', ?, ?)`
    ).run(target.id, amount, balanceAfter, reason, req.user.id, now());
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  auditAdmin(req, 'coins_give', 'user', target.id, `@${target.username}: +${amount} coins given by owner. ${note}`);
  notify(target.id, req.user.id, 'gift', null, null, `gave you ${amount} coins`);
  emitToUser(target.id, 'coins:update', { balance: balanceAfter });
  res.json({ ok: true, unlimited: true, amount, balance: balanceAfter,
    receiver: { id: target.id, name: target.name, username: target.username },
    message: `${amount} coins given to @${target.username}.` });
});
app.post('/api/gifts/send', requireAuth, requireProfile, writeLimiter, (req, res) => {
  const body = req.body || {};
  const gift = GIFT_BY_ID.get(String(body.giftId || ''));
  if (!gift) return res.status(400).json({ ok: false, error: 'Choose a gift from the list.' });
  const contextType = String(body.contextType || 'profile');
  if (!['chat', 'room', 'profile'].includes(contextType)) {
    return res.status(400).json({ ok: false, error: 'Choose where to send the gift.' });
  }
  const idempotencyKey = String(body.idempotencyKey || '').trim();
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(idempotencyKey)) {
    return res.status(400).json({ ok: false, error: 'Gift request is not valid. Please try again.' });
  }
  const note = String(body.note || '').trim().slice(0, 80);
  if (note && wordFilterHit(note)) {
    return res.status(400).json({ ok: false, code: 'word_filter', error: 'This has a blocked word in it.' });
  }
  let receiver = null;
  const receiverUsername = body.receiverUsername || body.recipientUsername;
  const receiverId = body.receiverId ?? body.recipientId;
  if (receiverUsername) receiver = findUserByUsername(receiverUsername);
  else if (Number.isInteger(Number(receiverId))) {
    receiver = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(receiverId));
  }
  if (!receiver || !receiver.name || !receiver.username || botHiddenFromViewer(receiver, req.user)) {
    return res.status(404).json({ ok: false, error: 'Gift receiver was not found.' });
  }
  if (receiver.id === req.user.id) return res.status(400).json({ ok: false, error: 'You cannot send a gift to yourself.' });
  if (receiver.suspended) return res.status(403).json({ ok: false, error: 'This user is suspended right now.' });
  if (isBlockedEither(req.user.id, receiver.id)) return res.status(403).json({ ok: false, error: 'You cannot send a gift to this user.' });
  if (ageGroupMismatch(req.user, receiver)) {
    return res.status(403).json({ ok: false, code: 'age_group', error: 'For safety, gifts cannot be sent between a 13-17 and an 18+ account.' });
  }
  const contextId = contextType === 'profile' ? null : Number(body.contextId || body.chatId || body.roomId);
  let chat = null;
  let room = null;
  if (contextType === 'chat') {
    if (!Number.isInteger(contextId)) return res.status(400).json({ ok: false, error: 'Chat was not found.' });
    const check = canSend(contextId, req.user.id);
    if (!check.ok) return res.status(403).json({ ok: false, error: check.error });
    chat = check.chat;
    if (chat.type === 'saved' || !isMember(contextId, receiver.id)) {
      return res.status(403).json({ ok: false, error: 'Gift receiver is not in this chat.' });
    }
  } else if (contextType === 'room') {
    room = getRoom(contextId);
    if (!room || room.status !== 'open') return res.status(404).json({ ok: false, error: 'Room not found or it has ended.' });
    const senderMember = db.prepare('SELECT 1 FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, req.user.id);
    const receiverMember = db.prepare('SELECT 1 FROM voice_room_members WHERE room_id=? AND user_id=?').get(room.id, receiver.id);
    if (!senderMember || !receiverMember) return res.status(403).json({ ok: false, error: 'Both people must be in the room to send a gift.' });
  } else {
    const existingDm = db.prepare(
      `SELECT c.id FROM chats c
       JOIN chat_members a ON a.chat_id=c.id AND a.user_id=?
       JOIN chat_members b ON b.chat_id=c.id AND b.user_id=?
       WHERE c.type='dm' LIMIT 1`
    ).get(req.user.id, receiver.id);
    const strangerRule = receiver.stranger_messages || 'everyone';
    if (!existingDm && strangerRule === 'nobody') {
      return res.status(403).json({ ok: false, code: 'stranger_messages', error: 'This user does not accept gifts from people they do not know.' });
    }
    if (!existingDm && strangerRule === 'followers' && !isFollowing(receiver.id, req.user.id)) {
      return res.status(403).json({ ok: false, code: 'stranger_messages', error: 'This user only accepts gifts from people they follow.' });
    }
  }
  const existingGift = db.prepare(
    'SELECT * FROM gift_events WHERE sender_id = ? AND idempotency_key = ?'
  ).get(req.user.id, idempotencyKey);
  if (existingGift) {
    const same = existingGift.receiver_id === receiver.id && existingGift.gift_id === gift.id
      && existingGift.context_type === contextType
      && (existingGift.context_id || null) === (contextId || null);
    if (!same) return res.status(409).json({ ok: false, error: 'This gift request was already used. Please try again.' });
    return res.json({ ok: true, duplicate: true, gift: giftEventView(existingGift),
      balance: ensureCoinWallet(req.user.id).balance, message: 'Gift already sent. Coins were not taken again.' });
  }
  const senderWallet = ensureCoinWallet(req.user.id);
  const receiverWallet = ensureCoinWallet(receiver.id);
  const ownerUnlimited = isOwnerUser(req.user);
  if (!ownerUnlimited && senderWallet.frozen) return res.status(403).json({ ok: false, code: 'coins_frozen', error: 'Coins are paused on your account by the admin.' });
  if (receiverWallet.frozen) return res.status(403).json({ ok: false, code: 'coins_frozen', error: 'Gifts are paused for this user right now.' });
  const todayGifts = db.prepare(
    'SELECT COUNT(*) AS c, COALESCE(SUM(cost),0) AS spent FROM gift_events WHERE sender_id=? AND created_at>=?'
  ).get(req.user.id, coinDayStart());
  if (!ownerUnlimited && senderWallet.balance < gift.cost) {
    return res.status(400).json({ ok: false, code: 'insufficient_coins',
      error: `You need ${gift.cost} coins for this gift. Your balance is ${senderWallet.balance} coins. Earn coins by daily check-in and learning activity.`,
      balance: senderWallet.balance, needed: gift.cost });
  }
  if (!ownerUnlimited && (todayGifts.c >= COIN_DAILY_GIFT_COUNT_CAP || todayGifts.spent + gift.cost > COIN_DAILY_GIFT_SPEND_CAP)) {
    return res.status(400).json({ ok: false, code: 'gift_daily_limit', error: 'Today’s gift limit is complete. Please try tomorrow.' });
  }
  let event = null;
  let message = null;
  let roomMessage = null;
  let balanceAfter = senderWallet.balance;
  let receiverBalanceAfter = receiverWallet.balance;
  const receiverCoins = giftReceiverCoins(gift.cost);
  db.exec('BEGIN IMMEDIATE');
  try {
    const duplicate = db.prepare(
      'SELECT * FROM gift_events WHERE sender_id = ? AND idempotency_key = ?'
    ).get(req.user.id, idempotencyKey);
    if (duplicate) {
      db.exec('ROLLBACK');
      return res.json({ ok: true, duplicate: true, gift: giftEventView(duplicate),
        balance: ensureCoinWallet(req.user.id).balance, message: 'Gift already sent. Coins were not taken again.' });
    }
    // Owner unlimited: coin katte hi nahi, balance waisa ka waisa.
    const debit = ownerUnlimited ? { changes: 1 } : db.prepare(
      'UPDATE coin_wallets SET balance = balance - ?, updated_at = ? WHERE user_id = ? AND frozen = 0 AND balance >= ?'
    ).run(gift.cost, now(), req.user.id, gift.cost);
    if (!debit.changes) {
      db.exec('ROLLBACK');
      const fresh = ensureCoinWallet(req.user.id);
      return res.status(400).json({ ok: false, code: fresh.frozen ? 'coins_frozen' : 'insufficient_coins',
        error: fresh.frozen ? 'Coins are paused on your account by the admin.' : `You need ${gift.cost} coins for this gift. Your balance is ${fresh.balance} coins.`,
        balance: fresh.balance, needed: gift.cost });
    }
    balanceAfter = ensureCoinWallet(req.user.id).balance;
    const info = db.prepare(
      `INSERT INTO gift_events
         (sender_id, receiver_id, gift_id, gift_name, icon, cost, receiver_coins, context_type, context_id, note, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(req.user.id, receiver.id, gift.id, gift.name, gift.icon, gift.cost, receiverCoins,
      contextType, contextId || null, note, idempotencyKey, now());
    const eventId = Number(info.lastInsertRowid);
    db.prepare(
      `INSERT INTO coin_transactions
         (user_id, amount, balance_after, kind, reason, reference_type, reference_id, dedupe_key, created_at)
       VALUES (?, ?, ?, 'gift_sent', ?, 'gift', ?, ?, ?)`
    ).run(req.user.id, ownerUnlimited ? 0 : -gift.cost, balanceAfter,
      ownerUnlimited
        ? `Sent ${gift.name} gift to @${receiver.username} (owner unlimited, no coins taken)`
        : `Sent ${gift.name} gift to @${receiver.username}`, eventId,
      `gift_sent:${eventId}`, now());
    // Receiver ko gift ke coin ka 40% asal balance me judta hai.
    // Khud ko gift pehle hi band hai, isliye apne coin ghuma kar farming nahi hoti:
    // do ID ke beech ghumane par har baar 60% kat jata hai.
    const credit = db.prepare(
      'UPDATE coin_wallets SET balance = balance + ?, updated_at = ? WHERE user_id = ? AND frozen = 0'
    ).run(receiverCoins, now(), receiver.id);
    if (!credit.changes) {
      db.exec('ROLLBACK');
      return res.status(403).json({ ok: false, code: 'coins_frozen', error: 'Gifts are paused for this user right now.' });
    }
    receiverBalanceAfter = ensureCoinWallet(receiver.id).balance;
    db.prepare(
      `INSERT INTO coin_transactions
         (user_id, amount, balance_after, kind, reason, reference_type, reference_id, dedupe_key, created_at)
       VALUES (?, ?, ?, 'gift_received', ?, 'gift', ?, ?, ?)`
    ).run(receiver.id, receiverCoins, receiverBalanceAfter,
      `Received 40% of ${gift.name} gift from @${req.user.username} (${receiverCoins} of ${gift.cost} coins)`,
      eventId, `gift_received:${eventId}`, now());
    if (contextType === 'chat') {
      message = insertMessage(chat.id, req.user.id,
        `Sent a ${gift.name} gift to ${receiver.name || '@' + receiver.username}${note ? `: ${note}` : ''}`,
        { type: 'gift', giftId: gift.id, giftEventId: eventId });
      db.prepare('UPDATE gift_events SET message_id = ? WHERE id = ?').run(message.id, eventId);
    } else if (contextType === 'room') {
      const roomInfo = db.prepare(
        'INSERT INTO voice_room_messages (room_id, user_id, body, gift_event_id, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(room.id, req.user.id,
        `sent a ${gift.name} gift to @${receiver.username}${note ? `: ${note}` : ''}`, eventId, now());
      const roomMessageId = Number(roomInfo.lastInsertRowid);
      db.prepare('UPDATE gift_events SET room_message_id = ? WHERE id = ?').run(roomMessageId, eventId);
      roomMessage = { id: roomMessageId, body: `sent a ${gift.name} gift to @${receiver.username}${note ? `: ${note}` : ''}`,
        createdAt: now(), username: req.user.username, name: req.user.name,
        userId: req.user.id, avatar: avatarUrl(req.user) };
    }
    event = db.prepare('SELECT * FROM gift_events WHERE id = ?').get(eventId);
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  if (message) broadcastMessage(message);
  if (roomMessage) {
    roomMessage.gift = giftEventView(event);
    for (const m of roomView(room, req.user.id).members) {
      emitToUser(m.id, 'room:message', { roomId: room.id, message: roomMessage });
      emitToUser(m.id, 'room:gift', { roomId: room.id, gift: giftEventView(event), message: roomMessage });
    }
  }
  notify(receiver.id, req.user.id, 'gift', null, null,
    `sent you a ${gift.name} gift (${gift.cost} coins). ${receiverCoins} coins (40%) were added to your balance.${note ? ` ${note}` : ''}`);
  emitToUser(req.user.id, 'coins:update', { balance: balanceAfter });
  emitToUser(receiver.id, 'coins:update', { balance: receiverBalanceAfter });
  emitToUser(receiver.id, 'gift:received', { gift: giftEventView(event), receiverCoins, balance: receiverBalanceAfter });
  res.json({ ok: true, gift: giftEventView(event), balance: balanceAfter, unlimited: ownerUnlimited,
    message: message ? messageView(message, req.user.id) : null,
    roomMessage,
    receiverCoins, receiverBalance: receiverBalanceAfter,
    text: `${gift.name} gift sent to @${receiver.username}. They received ${receiverCoins} coins (40%).` });
});

// Admin: coins/gift hisaab, freeze, adjustment, galat gift hatana/refund.
app.get('/api/admin/coins', requireAuth, requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().replace(/^@/, '');
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
  const users = db.prepare(
    `SELECT u.* FROM users u WHERE COALESCE(u.is_bot,0)=0
       ${q ? "AND (lower(COALESCE(u.name,'')) LIKE ? ESCAPE '\\' OR lower(COALESCE(u.username,'')) LIKE ? ESCAPE '\\' OR lower(u.email) LIKE ? ESCAPE '\\')" : ''}
     ORDER BY u.created_at DESC LIMIT 50`
  ).all(...(q ? [like, like, like] : [])).map(adminUserView);
  const gifts = db.prepare(
    `SELECT g.*, s.username AS sender_username, r.username AS receiver_username
     FROM gift_events g JOIN users s ON s.id=g.sender_id JOIN users r ON r.id=g.receiver_id
     ORDER BY g.id DESC LIMIT 100`
  ).all().map((g) => ({ ...giftEventView(g), senderUsername: g.sender_username, receiverUsername: g.receiver_username }));
  const transactions = db.prepare(
    `SELECT t.*, u.username FROM coin_transactions t JOIN users u ON u.id=t.user_id
     ORDER BY t.id DESC LIMIT 100`
  ).all().map((t) => ({ ...coinTxView(t), userId: t.user_id, username: t.username }));
  const totals = db.prepare(
    `SELECT (SELECT COALESCE(SUM(w.balance),0) FROM coin_wallets w JOIN users u ON u.id=w.user_id WHERE lower(u.email) <> ?) AS coinsInWallets,
       (SELECT COUNT(*) FROM gift_events WHERE status='active') AS giftsSent,
       (SELECT COALESCE(SUM(cost),0) FROM gift_events WHERE status='active') AS giftCoinsSpent,
       (SELECT COUNT(*) FROM coin_wallets WHERE frozen=1) AS frozenUsers`
  ).get(ADMIN_EMAIL);
  res.json({ ok: true, totals, users, gifts, transactions, catalog: GIFT_CATALOG });
});
app.patch('/api/admin/coins/users/:id', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target || target.is_bot) return res.status(404).json({ ok: false, error: 'User not found.' });
  const body = req.body || {};
  const wallet = ensureCoinWallet(target.id);
  let balance = wallet.balance;
  if (body.frozen !== undefined && isOwnerUser(target)) {
    return res.status(400).json({ ok: false, error: 'Owner coins are unlimited and cannot be frozen.' });
  }
  if (body.frozen !== undefined) {
    if (typeof body.frozen !== 'boolean') return res.status(400).json({ ok: false, error: 'Send frozen as true or false.' });
    db.prepare('UPDATE coin_wallets SET frozen=?, updated_at=? WHERE user_id=?')
      .run(body.frozen ? 1 : 0, now(), target.id);
    auditAdmin(req, body.frozen ? 'coins_freeze' : 'coins_unfreeze', 'user', target.id,
      `@${target.username || target.email} coins ${body.frozen ? 'frozen' : 'unfrozen'}`);
  }
  if (body.adjustment !== undefined) {
    const adjustment = Math.floor(Number(body.adjustment));
    const givenReason = String(body.reason || '').trim().slice(0, 200);
    const reason = givenReason || (adjustment > 0 ? `Coins given by owner @${req.user.username}` : '');
    if (!Number.isInteger(adjustment) || adjustment === 0 || adjustment > 100000 || adjustment < -1000) {
      return res.status(400).json({ ok: false, error: 'Give between 1 and 100000 coins, or remove between 1 and 1000 coins.' });
    }
    if (isOwnerUser(target)) {
      return res.status(400).json({ ok: false, error: 'Owner already has unlimited coins.' });
    }
    if (!reason) return res.status(400).json({ ok: false, error: 'Write the reason for removing coins.' });
    db.exec('BEGIN IMMEDIATE');
    try {
      const fresh = ensureCoinWallet(target.id);
      balance = fresh.balance + adjustment;
      if (balance < 0) {
        db.exec('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'Balance cannot go below zero.' });
      }
      db.prepare('UPDATE coin_wallets SET balance=?, updated_at=? WHERE user_id=?')
        .run(balance, now(), target.id);
      db.prepare(
        `INSERT INTO coin_transactions
           (user_id, amount, balance_after, kind, reason, reference_type, reference_id, created_at)
         VALUES (?, ?, ?, ?, ?, 'admin', ?, ?)`
      ).run(target.id, adjustment, balance, adjustment > 0 ? 'owner_gift' : 'admin_adjustment', reason, req.user.id, now());
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
    auditAdmin(req, 'coins_adjust', 'user', target.id,
      `@${target.username || target.email}: ${adjustment > 0 ? '+' : ''}${adjustment} coins. ${reason}`);
    emitToUser(target.id, 'coins:update', { balance });
    if (adjustment > 0) notify(target.id, req.user.id, 'gift', null, null, `gave you ${adjustment} coins`);
  }
  const fresh = ensureCoinWallet(target.id);
  res.json({ ok: true, user: adminUserView(target), balance: fresh.balance, frozen: !!fresh.frozen,
    message: 'Coin settings saved.' });
});
app.delete('/api/admin/gifts/:id', requireAuth, requireAdmin, (req, res) => {
  const gift = db.prepare('SELECT * FROM gift_events WHERE id = ?').get(Number(req.params.id));
  if (!gift) return res.status(404).json({ ok: false, error: 'Gift not found.' });
  const refund = !!(req.body && req.body.refund);
  let refunded = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = db.prepare('SELECT * FROM gift_events WHERE id = ?').get(gift.id);
    if (fresh.status !== 'removed') {
      db.prepare("UPDATE gift_events SET status='removed' WHERE id=?").run(fresh.id);
    }
    if (refund && !fresh.refunded_at) {
      const senderRow = db.prepare('SELECT email, is_bot FROM users WHERE id=?').get(fresh.sender_id);
      const senderUnlimited = isOwnerUser(senderRow);
      const wallet = ensureCoinWallet(fresh.sender_id);
      const balanceAfter = senderUnlimited ? wallet.balance : wallet.balance + fresh.cost;
      db.prepare('UPDATE coin_wallets SET balance=?, updated_at=? WHERE user_id=?')
        .run(balanceAfter, now(), fresh.sender_id);
      db.prepare(
        `INSERT OR IGNORE INTO coin_transactions
           (user_id, amount, balance_after, kind, reason, reference_type, reference_id, dedupe_key, created_at)
         VALUES (?, ?, ?, 'gift_refund', ?, 'gift', ?, ?, ?)`
      ).run(fresh.sender_id, senderUnlimited ? 0 : fresh.cost, balanceAfter,
        senderUnlimited
          ? `Removed ${fresh.gift_name} gift (owner unlimited, no coins were taken)`
          : `Refund for removed ${fresh.gift_name} gift`, fresh.id, `gift_refund:${fresh.id}`, now());
      // Refund par receiver ko mile 40% coin bhi wapas liye jate hain,
      // taaki gift ghuma kar coin na banein. Balance minus nahi jayega.
      const clawback = Math.min(fresh.receiver_coins || 0, ensureCoinWallet(fresh.receiver_id).balance);
      if (clawback > 0) {
        const receiverBalance = ensureCoinWallet(fresh.receiver_id).balance - clawback;
        db.prepare('UPDATE coin_wallets SET balance=?, updated_at=? WHERE user_id=?')
          .run(receiverBalance, now(), fresh.receiver_id);
        db.prepare(
          `INSERT OR IGNORE INTO coin_transactions
             (user_id, amount, balance_after, kind, reason, reference_type, reference_id, dedupe_key, created_at)
           VALUES (?, ?, ?, 'gift_received_reversed', ?, 'gift', ?, ?, ?)`
        ).run(fresh.receiver_id, -clawback, receiverBalance,
          `Removed ${fresh.gift_name} gift: 40% coins taken back`, fresh.id, `gift_received_reversed:${fresh.id}`, now());
      }
      db.prepare('UPDATE gift_events SET refunded_at=? WHERE id=?').run(now(), fresh.id);
      refunded = true;
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }
  auditAdmin(req, 'gift_remove', 'gift', gift.id,
    `${gift.gift_name} gift removed${refund ? ' with refund' : ''}`);
  const updated = db.prepare('SELECT * FROM gift_events WHERE id = ?').get(gift.id);
  if (updated.message_id) {
    const m = db.prepare('SELECT * FROM messages WHERE id=?').get(updated.message_id);
    if (m) for (const uid of chatMembers(m.chat_id)) emitToUser(uid, 'message:update', { message: messageView(m, uid) });
  }
  emitToUser(gift.sender_id, 'coins:update', { balance: ensureCoinWallet(gift.sender_id).balance });
  emitToUser(gift.receiver_id, 'coins:update', { balance: ensureCoinWallet(gift.receiver_id).balance });
  res.json({ ok: true, gift: giftEventView(updated), refunded,
    message: refunded ? 'Gift removed and coins refunded.' : 'Gift removed.' });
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
app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'This route was not found.' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ ok: false, error: 'The file is too big. Keep photos under 5 MB, status videos under 10 MB, post videos under 20 MB.' });
  }
  console.error(err);
  res.status(500).json({ ok: false, error: 'Something went wrong on the server. Please try again.' });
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
    const clientMsg = validateClientMsgId(payload && payload.clientMsgId);
    if (!clientMsg.ok) return reply({ ok: false, error: clientMsg.error });
    const alreadySent = findMessageByClientMsgId(user.id, clientMsg.id);
    if (alreadySent) {
      // Retry: purana message wapas, dobara broadcast nahi.
      return reply({ ok: true, duplicate: true, message: messageView(alreadySent, user.id) });
    }
    if (!body) return reply({ ok: false, error: 'The message is empty or too long.' });
    if (wordFilterHit(body)) return reply({ ok: false, code: 'word_filter', error: 'This has a blocked word in it. Change the word and write it again.' });
    const check = canSend(chatId, user.id);
    if (!check.ok) return reply({ ok: false, error: check.error });
    const replyCheck = validateReplyTo(chatId, payload && payload.replyToId, user.id);
    if (!replyCheck.ok) return reply({ ok: false, error: replyCheck.error });
    const m = insertMessage(chatId, user.id, body, { replyToId: replyCheck.id, clientMsgId: clientMsg.id });
    if (!m.duplicateClientMsg) {
      broadcastMessage(m);
      // Normal chat socket se jata hai: bot ko yahi se turant bulana hai,
      // warna reply sirf HTTP fallback par aata tha aur der lagti thi.
      maybeOwnerAssistantReply(check.chat, user, body);
    }
    reply({ ok: true, duplicate: !!m.duplicateClientMsg, message: messageView(m, user.id) });
  });

  socket.on('typing', (payload) => {
    const chatId = Number(payload && payload.chatId);
    if (!isMember(chatId, user.id)) return;
    const chatRow = db.prepare('SELECT type FROM chats WHERE id = ?').get(chatId);
    if (chatRow && chatRow.type === 'dm') {
      const other = chatMembers(chatId).find((uid) => uid !== user.id);
      if (other && isBlockedEither(user.id, other)) return;
    }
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
      return ackReply(ack, { ok: false, error: 'The call information is not valid.' });
    }
    if (toUserId === user.id) {
      return ackReply(ack, { ok: false, error: 'You cannot call yourself.' });
    }
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(toUserId);
    if (!target || !target.username || botHiddenFromViewer(target, user)) {
      return ackReply(ack, { ok: false, error: 'This user was not found.' });
    }
    const freshCaller = db.prepare('SELECT suspended FROM users WHERE id = ?').get(user.id);
    if ((freshCaller && freshCaller.suspended && !isAdminUser(user)) || target.suspended) {
      return ackReply(ack, { ok: false, error: 'This account is suspended, the call cannot go through.' });
    }
    if (isBlockedEither(user.id, toUserId)) {
      return ackReply(ack, { ok: false, error: 'Calls cannot go to this user.' });
    }
    if (activeCalls.has(user.id)) {
      return ackReply(ack, { ok: false, error: 'You are already on a call.' });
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
      return ackReply(ack, { ok: false, busy: true, callId, error: 'Your friend is on another call right now.' });
    }
    if (!presence.has(toUserId) || presence.get(toUserId).size === 0) {
      db.prepare("UPDATE calls SET status = 'missed', ended_at = ? WHERE id = ?").run(t, callId);
      insertCallSystemMessage({ callerId: user.id, calleeId: toUserId, kind, status: 'missed', durationSeconds: 0, actorId: user.id });
      socket.emit('call:unavailable', { fromUserId: toUserId, callId, reason: 'offline' });
      return ackReply(ack, { ok: false, offline: true, callId, error: 'Your friend is not online right now. Try again later.' });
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
      return ackReply(ack, { ok: false, error: 'This call no longer exists.' });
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
      return ackReply(ack, { ok: false, error: 'This call no longer exists.' });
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
      return ackReply(ack, { ok: false, error: 'This call no longer exists.' });
    }
    const peerId = call.peerId;
    const done = finishCall(call, 'missed');
    emitToUser(peerId, 'call:busy', { callId: call.callId, fromUserId: user.id, reason: 'busy', ...done });
    return ackReply(ack, { ok: true, callId: call.callId });
  });

  socket.on('call:end', (payload, ack) => {
    const call = callPeer();
    if (!call) return ackReply(ack, { ok: false, error: 'This call no longer exists.' });
    const peerId = call.peerId;
    const done = finishCall(call);
    emitToUser(peerId, 'call:end', { callId: call.callId, fromUserId: user.id, ...done });
    return ackReply(ack, { ok: true, callId: call.callId, ...done });
  });

  // Voice room / small live: WebRTC mesh signaling relay (media peer-to-peer)
  socket.on('room:signal', (payload) => {
    const roomId = Number(payload && payload.roomId);
    const toUserId = Number(payload && payload.toUserId);
    if (!roomId || !toUserId || toUserId === user.id) return;
    const mine = db.prepare('SELECT role FROM voice_room_members WHERE room_id=? AND user_id=?').get(roomId, user.id);
    const theirs = db.prepare('SELECT role FROM voice_room_members WHERE room_id=? AND user_id=?').get(roomId, toUserId);
    if (!mine || !theirs) return;
    try { if (JSON.stringify(payload.data || {}).length > 70000) return; } catch { return; }
    emitToUser(toUserId, 'room:signal', { roomId, fromUserId: user.id, data: payload.data });
  });
  socket.on('room:reaction', (payload) => {
    const roomId = Number(payload && payload.roomId);
    const emoji = String((payload && payload.emoji) || '').slice(0, 8);
    if (!roomId || !emoji) return;
    const members = db.prepare('SELECT user_id FROM voice_room_members WHERE room_id=?').all(roomId);
    if (!members.some((m) => m.user_id === user.id)) return;
    for (const m of members) emitToUser(m.user_id, 'room:reaction', { roomId, emoji, username: user.username });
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

purgeAllBots();
seedYouTubeShorts();
seedYouTubeChannels();
ensureInstagramBotTables();
if (process.env.NODE_ENV !== 'test') {
  // Rao ka pause order pehle lagu karo, phir hi koi auto kaam chale.
  try { applyReelAutoPauseMigration(); } catch { /* setting table taiyaar hai, aam taur par fail nahi hoga */ }
  try { seedInstagramReels(); } catch { /* seed na lage to bot khoj se aage badhega */ }
  refreshYouTubeAutoFeed(false).catch(() => {});
  setInterval(() => refreshYouTubeAutoFeed(false).catch(() => {}), 30 * 60 * 1000).unref?.();
  // Instagram Link Bot: har 10 minute me dekho queue se link lagana hai
  // kya (roz ki sankhya ke antar se) aur public source se naye link
  // dhundhne ka samay hua kya (ghante me ek khoj, galti par 30 minute
  // backoff, pehla batch baaki ho to har 10 minute koshish). Restart
  // ke baad bhi haalat DB se aati hai.
  // Pehle link dhundho (auto-approve queue), phir pehla batch lagao.
  // Instagram Link Bot delete ho gaye hain — discovery/auto-publish ka
  // koi timer nahi chalega. Queue ki reel admin haath se lagayega.
}
ensureLifeVerse();
startBotScheduler();
if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`OpenTalk is running: http://localhost:${PORT}`);
    if (!getBrevoKey() && !getResendKey() && MAILER !== 'stub') {
      console.log('Note: the email key is not set, OTP email will not be sent.');
    }
  });
}

module.exports = { app, server, db, testMail, seedInstagramReels, applyReelAutoPauseMigration, purgeAllBots, processDueChatJobs };
