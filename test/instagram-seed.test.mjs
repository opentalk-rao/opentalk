import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-seed-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server, db, seedInstagramReels } = await import('../server.js');
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

test('Instagram seed: pehla batch turant, duplicate/rejected wapas nahi', async () => {
  const first = seedInstagramReels();
  assert.ok(first.seeded >= 50, `seed link queue me (${first.seeded})`);
  assert.equal(first.activated, 10, 'pehla batch ~10 reel turant feed me');

  const guest = await (await fetch(`${base}/api/instagram-embeds`)).json();
  assert.equal(guest.embeds.length, 10, 'guest ko seed reel dikhe');
  assert.ok(guest.embeds.every((x) => !('source' in x) && !('botId' in x)),
    'aam user ko seed/bot hisaab nahi dikhta');
  const codes = guest.embeds.map((x) => x.shortcode);
  assert.equal(new Set(codes).size, codes.length, 'duplicate reel nahi');

  const queued = db.prepare(
    "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE status='queued'").get().c;
  assert.equal(queued, first.seeded - 10, 'baaki seed queue me bot ki raftaar ke liye');
  const seedRows = db.prepare(
    "SELECT COUNT(*) AS c FROM instagram_embeds WHERE added_by='seed' AND bot_id=0").get().c;
  assert.equal(seedRows, 10, 'seed reel bot ki ginati me nahi judti');
  const comedy = db.prepare(
    "SELECT COUNT(*) AS c FROM instagram_link_queue WHERE category='comedy'").get().c;
  assert.ok(comedy >= 15, 'comedy seed sabse zyada');

  // Dobara chalao (redeploy jaisa): kuch naya nahi, duplicate nahi
  const again = seedInstagramReels();
  assert.equal(again.seeded, 0, 'seed idempotent');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM instagram_embeds').get().c, 10);

  // Admin ek seed reel hataye aur ek queue wali reject kare, phir seed
  // zabardasti dobara chale to bhi wo wapas na aayein.
  const removed = db.prepare('SELECT shortcode FROM instagram_embeds LIMIT 1').get().shortcode;
  db.prepare('DELETE FROM instagram_embeds WHERE shortcode=?').run(removed);
  const rejectedRow = db.prepare(
    "SELECT shortcode FROM instagram_link_queue WHERE status='queued' LIMIT 1").get();
  db.prepare("UPDATE instagram_link_queue SET status='rejected' WHERE shortcode=?")
    .run(rejectedRow.shortcode);
  db.prepare("DELETE FROM app_settings WHERE key='ig_seed_reels_v1'").run();
  const forced = seedInstagramReels();
  assert.equal(forced.seeded, 0, 'hatayi/rejected seed wapas nahi aayi');
  assert.ok(!db.prepare('SELECT id FROM instagram_embeds WHERE shortcode=?').get(removed),
    'hatayi reel feed me wapas nahi');
  assert.equal(db.prepare(
    'SELECT status FROM instagram_link_queue WHERE shortcode=?').get(rejectedRow.shortcode).status,
  'rejected', 'rejected reel rejected hi rahi');
  const allCodes = db.prepare(
    'SELECT shortcode FROM instagram_link_queue').all().map((r) => r.shortcode);
  assert.equal(new Set(allCodes).size, allCodes.length, 'queue me duplicate shortcode nahi');
});
