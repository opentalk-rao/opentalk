import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-pause-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server, db, applyReelAutoPauseMigration } = await import('../server.js');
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
async function loginAdmin() {
  await call('/api/auth/request-otp', { method: 'POST', body: { email: 'admin@example.com' } });
  const { code } = await (await fetch(
    `${base}/api/test/last-code?email=${encodeURIComponent('admin@example.com')}`)).json();
  const verify = await call('/api/auth/verify-otp',
    { method: 'POST', body: { email: 'admin@example.com', code } });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
}
const setting = (key) => {
  const row = db.prepare('SELECT value FROM app_settings WHERE key=?').get(key);
  return row ? row.value : null;
};
const setSetting = (key, value) => db.prepare(
  `INSERT INTO app_settings (key, value) VALUES (?, ?)
   ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(key, value);

test('Rao order: Instagram bot delete + YouTube RSS pause, purana data dikhta hai', async () => {
  await loginAdmin();

  // Purana data: feed me 1 reel, queue me 1 reel, pool me 1 auto video.
  db.prepare(`INSERT INTO instagram_embeds
    (shortcode, permalink, kind, title, account_name, account_handle, sort_order, created_at)
    VALUES ('PauseOld001', 'https://www.instagram.com/reel/PauseOld001/', 'reel',
      'Purani reel', 'Purana', '@purana', 1, ?)`).run(Date.now());
  db.prepare(`INSERT INTO instagram_link_queue
    (shortcode, permalink, kind, title, category, source, status, created_at, bot_id, seen_count)
    VALUES ('PauseQueue1', 'https://www.instagram.com/reel/PauseQueue1/', 'reel',
      'Queue reel', 'comedy', 'seed (public search se verified)', 'queued', ?, 0, 1)`)
    .run(Date.now());
  const channel = db.prepare('SELECT * FROM youtube_auto_channels ORDER BY id ASC LIMIT 1').get();
  assert.ok(channel, 'auto channel seed hai');
  db.prepare(`INSERT INTO youtube_shorts
    (video_id, title, channel_name, channel_handle, sort_order, source, channel_id,
     published_at, category, creator_size, video_kind, created_at)
    VALUES ('pauseOldVid', 'Purani auto video', ?, ?, 999, 'auto', ?, ?, 'comedy',
      'medium', 'short', ?)`)
    .run(channel.name, channel.handle, channel.channel_id, Date.now(), Date.now());

  // Deploy se pehle dono chalu the, pause flag abhi nahi laga.
  setSetting('ig_link_bot_enabled', '1');
  setSetting('youtube_auto_enabled', '1');
  db.prepare(`DELETE FROM app_settings WHERE key IN
    ('ig_link_bot_paused_by_rao_20261222', 'youtube_auto_paused_by_rao_20261222')`).run();

  // Bahari fetch gino — pause me ek bhi nahi hona chahiye.
  let fetchCalls = 0;
  globalThis.__opentalkTrendFetch = async (url) => {
    fetchCalls += 1;
    if (String(url).includes('youtube.com/feeds')) {
      return { ok: true, status: 200, text: async () => `<?xml version="1.0"?>
        <feed><entry><yt:videoId>pauseNewVid</yt:videoId>
        <title>Nayi RSS video #shorts</title>
        <published>${new Date().toISOString()}</published>
        <author><name>${channel.name}</name></author>
        <link href="https://www.youtube.com/shorts/pauseNewVid"/>
        <media:description>#shorts</media:description></entry></feed>` };
    }
    return { ok: true, status: 200,
      text: async () => 'result https://www.instagram.com/reel/PauseFound1/ hindi comedy' };
  };

  // Ek-baar wala pause migration (deploy jaisa).
  const applied = applyReelAutoPauseMigration();
  assert.deepEqual(applied, { instagramPaused: true, youtubePaused: true });
  assert.equal(setting('ig_link_bot_enabled'), '0');
  assert.equal(setting('youtube_auto_enabled'), '0');

  // Admin me haal saaf: Paused.
  const igAdmin = await call('/api/admin/instagram-embeds');
  assert.equal(igAdmin.data.bot.enabled, false);
  assert.equal(igAdmin.data.bot.paused, true);
  assert.equal(igAdmin.data.bot.deleted, true);
  assert.equal(igAdmin.data.bot.status, 'deleted');
  assert.equal(igAdmin.data.bot.totalBots, 0, 'link bot ginati 0');
  assert.match(igAdmin.data.bot.lastMessage, /delete/);
  const ytAdmin = await call('/api/admin/youtube-shorts');
  assert.equal(ytAdmin.data.autoEnabled, false);
  assert.equal(ytAdmin.data.autoPaused, true);
  assert.equal(ytAdmin.data.autoStatus, 'paused');

  // Purana data ab bhi dikhta hai.
  const guestIg = await (await fetch(`${base}/api/instagram-embeds`)).json();
  assert.ok(guestIg.embeds.some((x) => x.shortcode === 'PauseOld001'), 'purani reel feed me hai');
  const guestYt = await (await fetch(`${base}/api/youtube-shorts`)).json();
  assert.ok(guestYt.shorts.some((x) => x.videoId === 'pauseOldVid'), 'purani auto video pool me hai');
  assert.equal(fetchCalls, 0, 'guest feed khulne par RSS fetch nahi hua');

  // Pause me discovery / queue publish / RSS refresh — kuch nahi chalta.
  const discover = await call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { discoverNow: true } });
  assert.equal(discover.data.discovery.paused, true);
  const post = await call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { runNow: true } });
  assert.equal(post.data.run.deleted, true);
  assert.equal(post.data.run.activated, 0, 'auto se queue nahi badhti');
  const refresh = await call('/api/admin/youtube-auto',
    { method: 'POST', body: { refresh: true } });
  assert.equal(refresh.data.refresh.paused, true);
  assert.match(refresh.data.message, /paused/i);
  assert.equal(fetchCalls, 0, 'pause me koi bahari fetch nahi');
  assert.equal(db.prepare(
    "SELECT status FROM instagram_link_queue WHERE shortcode='PauseQueue1'").get().status,
  'queued', 'seed/queue reel aage nahi badhi');
  assert.ok(!db.prepare(
    "SELECT id FROM instagram_embeds WHERE shortcode='PauseQueue1'").get());
  assert.ok(!db.prepare(
    "SELECT id FROM youtube_shorts WHERE video_id='pauseNewVid'").get(),
  'RSS se nayi video nahi judi');

  // Instagram bot resume nahi hota — delete ho gaye hain.
  const igResume = await call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { enabled: true } });
  assert.equal(igResume.data.bot.enabled, false, 'resume se bot wapas nahi');
  assert.equal(igResume.data.bot.totalBots, 0);
  const ytResume = await call('/api/admin/youtube-auto',
    { method: 'POST', body: { enabled: true } });
  assert.equal(ytResume.data.autoEnabled, true);
  assert.equal(ytResume.data.autoPaused, false);

  // Dobara deploy/migration: resume ke baad auto-pause nahi lagna chahiye.
  const again = applyReelAutoPauseMigration();
  assert.deepEqual(again, { instagramPaused: false, youtubePaused: false });
  assert.equal(setting('ig_link_bot_enabled'), '0', 'bot delete hi raha');
  assert.equal(setting('youtube_auto_enabled'), '1', 'resume ke baad auto feed chalu raha');

  // Resume ke baad kaam phir chalta hai: queue publish + RSS refresh.
  const postAfter = await call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { postNow: true } });
  assert.equal(postAfter.data.run.activated, 1, 'admin ne haath se queue reel lagayi');
  const refreshAfter = await call('/api/admin/youtube-auto',
    { method: 'POST', body: { refresh: true } });
  assert.ok(fetchCalls > 0, 'resume par RSS fetch hua');
  assert.ok(db.prepare(
    "SELECT id FROM youtube_shorts WHERE video_id='pauseNewVid'").get(),
  'resume par RSS video judi');
  assert.ok(refreshAfter.data.refresh.added >= 1);
  delete globalThis.__opentalkTrendFetch;
});
