import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-purge-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server, db, purgeAllBots } = await import('../server.js');
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

let cookie = '';
async function call(pathName, options = {}) {
  const resp = await fetch(base + pathName, {
    method: options.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const setCookie = resp.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let data = {};
  try { data = await resp.json(); } catch { /* ignore */ }
  return { status: resp.status, data };
}
async function login(email, name, username) {
  await call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(
    `${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  const verify = await call('/api/auth/verify-otp', { method: 'POST', body: { email, code } });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
  const profile = await call('/api/me', { method: 'PATCH', body: { name, username } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
}
const count = (sql, ...args) => db.prepare(sql).get(...args).c;

test('purge: saare bot + unka content delete, asli user/admin salamat, dobara bhi 0', async () => {
  const t = Date.now();
  // Asli admin + asli user + unka data.
  await login('admin@example.com', 'Owner', 'owner_admin');
  const adminId = db.prepare("SELECT id FROM users WHERE email='admin@example.com'").get().id;
  db.prepare(`INSERT INTO users (email, name, username, created_at)
    VALUES ('real@example.com', 'Real User', 'real_user', ?)`).run(t);
  const realId = db.prepare("SELECT id FROM users WHERE email='real@example.com'").get().id;
  const realPost = db.prepare(`INSERT INTO posts (user_id, type, caption, created_at)
    VALUES (?, 'text', 'Meri asli post', ?)`).run(realId, t).lastInsertRowid;
  const realChat = db.prepare(`INSERT INTO chats (type, created_by, created_at)
    VALUES ('dm', ?, ?)`).run(realId, t).lastInsertRowid;
  db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)')
    .run(realChat, realId, t);
  db.prepare(`INSERT INTO messages (chat_id, sender_id, body, created_at)
    VALUES (?, ?, 'asli message', ?)`).run(realChat, realId, t);
  const realChannel = db.prepare(`INSERT INTO channels (owner_id, name, created_at)
    VALUES (?, 'Asli Channel', ?)`).run(realId, t).lastInsertRowid;
  db.prepare(`INSERT INTO channel_posts (channel_id, author_id, body, created_at)
    VALUES (?, ?, 'asli channel post', ?)`).run(realChannel, realId, t);

  // Bot ecosystem: content bot + trend bot + citizen (sab is_bot account),
  // unki post/status/reel/comment/like/channel/chat/citizen record.
  const botIds = [];
  for (const [username, category] of [['comedybot', 'comedy'], ['newsbot', 'news'], ['citizenbot', 'facts']]) {
    const id = db.prepare(`INSERT INTO users
      (email, name, username, is_bot, bot_category, created_at)
      VALUES (?, ?, ?, 1, ?, ?)`).run(`${username}@bots.opentalk.invalid`, username, username, category, t)
      .lastInsertRowid;
    botIds.push(Number(id));
    db.prepare(`INSERT INTO bot_state (user_id, created_at, updated_at) VALUES (?, ?, ?)`)
      .run(id, t, t);
    db.prepare(`INSERT INTO posts (user_id, type, caption, created_at)
      VALUES (?, 'text', 'bot post', ?)`).run(id, t);
    db.prepare(`INSERT INTO statuses (user_id, body, created_at, expires_at)
      VALUES (?, 'bot status', ?, ?)`).run(id, t, t + 86400000);
    db.prepare(`INSERT INTO reels (user_id, caption, created_at)
      VALUES (?, 'bot reel', ?)`).run(id, t);
    db.prepare(`INSERT INTO post_comments (post_id, user_id, body, created_at)
      VALUES (?, ?, 'bot comment', ?)`).run(realPost, id, t);
    db.prepare('INSERT INTO post_likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
      .run(realPost, id, t);
    db.prepare(`INSERT INTO citizen_profiles (user_id, created_at, updated_at)
      VALUES (?, ?, ?)`).run(id, t, t);
    db.prepare(`INSERT INTO citizen_ai_reactions
      (citizen_id, target_type, target_id, kind, body, created_at)
      VALUES (?, 'post', ?, 'comment', 'AI comment', ?)`).run(id, realPost, t);
  }
  const botChannel = db.prepare(`INSERT INTO channels (owner_id, name, created_at)
    VALUES (?, 'Bot Channel', ?)`).run(botIds[0], t).lastInsertRowid;
  db.prepare(`INSERT INTO channel_posts (channel_id, author_id, body, created_at)
    VALUES (?, ?, 'bot channel post', ?)`).run(botChannel, botIds[0], t);
  db.prepare(`INSERT INTO channel_posts (channel_id, author_id, body, created_at)
    VALUES (?, ?, 'bot ki post asli channel par', ?)`).run(realChannel, botIds[0], t);
  db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)')
    .run(realChat, botIds[0], t);
  db.prepare(`INSERT INTO messages (chat_id, sender_id, body, created_at)
    VALUES (?, ?, 'bot jawab', ?)`).run(realChat, botIds[0], t);
  db.prepare(`INSERT INTO lifeverse_communities (slug, name, created_at)
    VALUES ('comedy-mohalla', 'Comedy Mohalla', ?)`).run(t);
  db.prepare(`INSERT INTO citizen_engagement_jobs
    (target_type, target_id, status, run_at, created_at)
    VALUES ('post', ?, 'queued', ?, ?)`).run(realPost, t, t);

  // Purani DB jaisi haalat: Instagram feature gaya, par purani table/data
  // dormant pad sakta hai — purge bot record saaf kare, crash na ho.
  db.exec(`CREATE TABLE IF NOT EXISTS instagram_link_bots (
    id INTEGER PRIMARY KEY, name TEXT, category TEXT, query TEXT,
    enabled INTEGER DEFAULT 1, created_at INTEGER)`);
  for (const [table, col] of [['instagram_link_queue', 'bot_id'], ['instagram_link_queue', 'seen_count'],
    ['instagram_embeds', 'added_by'], ['instagram_embeds', 'source'],
    ['instagram_embeds', 'category'], ['instagram_embeds', 'bot_id']]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${col === 'bot_id' || col === 'seen_count' ? 'INTEGER DEFAULT 0' : "TEXT DEFAULT ''"}`);
  }
  for (let i = 1; i <= 100; i++) {
    db.prepare(`INSERT INTO instagram_link_bots (id, name, category, query, enabled, created_at)
      VALUES (?, ?, 'comedy', 'q', 1, ?)`).run(i, `Link Bot ${i}`, t);
  }
  db.prepare(`INSERT INTO instagram_link_queue
    (shortcode, permalink, category, source, status, created_at, bot_id, seen_count)
    VALUES ('BotQueuePurge1', 'https://www.instagram.com/reel/BotQueuePurge1/',
      'comedy', 'Bing public search', 'queued', ?, 1, 1)`).run(t);
  db.prepare(`INSERT INTO instagram_link_queue
    (shortcode, permalink, category, source, status, created_at, bot_id, seen_count)
    VALUES ('SeedQueueKeep1', 'https://www.instagram.com/reel/SeedQueueKeep1/',
      'comedy', 'seed (public search se verified)', 'queued', ?, 0, 1)`).run(t);
  db.prepare(`INSERT INTO instagram_embeds
    (shortcode, permalink, kind, sort_order, created_at, added_by, source, category, bot_id)
    VALUES ('BotFeedKeep001', 'https://www.instagram.com/reel/BotFeedKeep001/',
      'reel', 1, ?, 'bot', 'Bing public search', 'comedy', 1)`).run(t);
  db.prepare(`INSERT INTO instagram_embeds
    (shortcode, permalink, kind, sort_order, created_at, added_by, source, category, bot_id)
    VALUES ('SeedFeedKeep01', 'https://www.instagram.com/reel/SeedFeedKeep01/',
      'reel', 2, ?, 'seed', 'seed (public search se verified)', 'comedy', 0)`).run(t);

  const result = purgeAllBots();
  assert.equal(result.botsDeleted, 3, 'teen bot account delete');
  assert.equal(result.instagramBotsDeleted, 100, '100 link bot delete');
  assert.equal(result.queueDeleted, 1, 'bot queue delete');
  assert.equal(result.reelsKept, 0, 'video feature gaya');

  // Bot kahin nahi bacha.
  assert.equal(count('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1'), 0);
  assert.equal(count("SELECT COUNT(*) AS c FROM users WHERE email LIKE '%@bots.opentalk.invalid'"), 0);
  for (const table of ['bot_state', 'bot_content', 'bot_generation_jobs', 'citizen_profiles',
    'citizen_ai_reactions', 'citizen_engagement_jobs', 'lifeverse_communities',
    'instagram_link_bots']) {
    assert.equal(count(`SELECT COUNT(*) AS c FROM ${table}`), 0, `${table} khaali`);
  }
  assert.equal(count("SELECT COUNT(*) AS c FROM posts WHERE caption='bot post'"), 0);
  assert.equal(count("SELECT COUNT(*) AS c FROM statuses WHERE body='bot status'"), 0);
  assert.equal(count("SELECT COUNT(*) AS c FROM reels WHERE caption='bot reel'"), 0);
  assert.equal(count("SELECT COUNT(*) AS c FROM post_comments WHERE body='bot comment'"), 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM post_likes WHERE post_id = ?', realPost), 0,
    'bot like gaya');
  assert.equal(count("SELECT COUNT(*) AS c FROM channels WHERE name='Bot Channel'"), 0);
  assert.equal(count("SELECT COUNT(*) AS c FROM messages WHERE body='bot jawab'"), 0);
  assert.equal(count(
    "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE shortcode='BotQueuePurge1'"), 0);

  // Asli data salamat: admin, user, post, chat, message, channel, reel, seed queue.
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(adminId), 'admin salamat');
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(realId), 'asli user salamat');
  assert.ok(db.prepare('SELECT id FROM posts WHERE id = ?').get(realPost), 'asli post salamat');
  assert.equal(count("SELECT COUNT(*) AS c FROM messages WHERE body='asli message'"), 1);
  assert.ok(db.prepare('SELECT id FROM channels WHERE id = ?').get(realChannel));
  assert.equal(count(
    "SELECT COUNT(*) AS c FROM channel_posts WHERE body='asli channel post'"), 1);
  assert.equal(count(
    "SELECT COUNT(*) AS c FROM channel_posts WHERE body LIKE 'bot ki post%'"), 0);
  const guest = await fetch(`${base}/api/instagram-embeds`);
  assert.equal(guest.status, 404, 'instagram feed band');
  assert.equal(count(
    "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE shortcode='SeedQueueKeep1'"), 1,
    'seed queue admin ke paas rahi');
  assert.equal(count('SELECT COUNT(*) AS c FROM instagram_embeds'), 2,
    'purana data dormant, dikhta nahi');

  // Admin me ginati 0, banana/resume band.
  const bots = await call('/api/admin/bots');
  assert.equal(bots.data.bots.length, 0, 'admin bot ginati 0');
  const ig = await call('/api/admin/instagram-embeds');
  assert.equal(ig.status, 404, 'admin instagram section gaya');
  const create = await call('/api/admin/bots', {
    method: 'POST', body: { name: 'Naya Bot', username: 'nayabot', category: 'comedy' },
  });
  assert.equal(create.status, 403, 'naya bot banana band');
  const factory = await call('/api/admin/bots/factory', {
    method: 'POST', body: { category: 'comedy', count: 5 },
  });
  assert.equal(factory.status, 403, 'factory band');
  const citizen = await call('/api/admin/lifeverse/citizens', {
    method: 'POST', body: { category: 'comedy', count: 2 },
  });
  assert.equal(citizen.status, 403, 'citizen banana band');
  const resume = await call('/api/admin/instagram-link-bot', {
    method: 'POST', body: { enabled: true, allBotsEnabled: true, discoverNow: true },
  });
  assert.equal(resume.status, 404, 'resume/discovery ka rasta gaya');

  // Dobara purge (restart jaisa): phir bhi 0, asli data phir salamat.
  const again = purgeAllBots();
  assert.equal(again.botsDeleted, 0);
  assert.equal(again.instagramBotsDeleted, 0);
  assert.equal(count('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1'), 0);
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(adminId));
  assert.equal(count('SELECT COUNT(*) AS c FROM instagram_embeds'), 2, 'purana data dormant raha');
});
