import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-dating-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-dating';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server } = await import('../server.js');
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

function client() {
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
  return { call };
}
async function loginUser(email, name, username) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  assert.equal((await c.call('/api/me', { method: 'PATCH', body: { name, username } })).status, 200);
  return c;
}
const adultDob = '2000-01-15';
const teenDob = new Date(Date.now() - 16 * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10);

test('dating 18+, swipe, match, open message, super/rewind/boost, block', async () => {
  const a = await loginUser('date-a@example.com', 'Date A', 'date_a');
  const b = await loginUser('date-b@example.com', 'Date B', 'date_b');
  const c = await loginUser('date-c@example.com', 'Date C', 'date_c');
  const teen = await loginUser('date-t@example.com', 'Date T', 'date_t');

  // Under-18: cannot enable, cannot see dating
  const teenProfile = await teen.call('/api/dating/profile', {
    method: 'PUT', body: { enabled: true, dateOfBirth: teenDob, lookingFor: 'friendship' },
  });
  assert.equal(teenProfile.status, 403, JSON.stringify(teenProfile.data));
  assert.equal((await teen.call('/api/dating/discover')).status, 403);
  const teenMe = await teen.call('/api/dating/me');
  assert.equal(teenMe.data.eligible, false);

  // Adults set up dating profiles
  for (const [user, city] of [[a, 'Patna'], [b, 'Patna'], [c, 'Delhi']]) {
    const r = await user.call('/api/dating/profile', {
      method: 'PUT',
      body: {
        enabled: true, dateOfBirth: adultDob, city, country: 'India',
        bio: 'Hello, I like music.', interests: 'music, travel',
        lookingFor: 'relationship',
      },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.profile.enabled, true);
  }

  // Discover shows adults only, filters work, teen absent
  const disc = await a.call('/api/dating/discover');
  assert.equal(disc.status, 200, JSON.stringify(disc.data));
  const names = disc.data.cards.map((x) => x.username);
  assert.ok(names.includes('date_b') && names.includes('date_c'));
  assert.ok(!names.includes('date_t') && !names.includes('date_a'));
  assert.ok(disc.data.cards.every((x) => x.age >= 18));
  const filtered = await a.call('/api/dating/discover?city=Delhi');
  assert.deepEqual(filtered.data.cards.map((x) => x.username), ['date_c']);
  assert.equal((await a.call('/api/dating/discover?minAge=30')).data.cards.length, 0);

  // Message without match works by default (Rao order)
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'date_c' } });
  assert.equal(dm.status, 200, JSON.stringify(dm.data));

  // One-sided like is not a match; both like = match + chat
  const like1 = await a.call('/api/dating/swipe', {
    method: 'POST', body: { username: 'date_b', action: 'like' },
  });
  assert.equal(like1.status, 200, JSON.stringify(like1.data));
  assert.equal(like1.data.matched, false);
  const like2 = await b.call('/api/dating/swipe', {
    method: 'POST', body: { username: 'date_a', action: 'like' },
  });
  assert.equal(like2.data.matched, true);
  assert.ok(like2.data.chatId);
  const matches = await a.call('/api/dating/matches');
  assert.equal(matches.data.matches.length, 1);
  assert.equal(matches.data.matches[0].other.username, 'date_b');

  // Only-matches setting blocks a new DM from a non-match
  await c.call('/api/dating/profile', {
    method: 'PUT', body: { onlyMatchesCanMessage: true },
  });
  const d = await loginUser('date-d@example.com', 'Date D', 'date_d');
  await d.call('/api/dating/profile', {
    method: 'PUT',
    body: { enabled: true, dateOfBirth: adultDob, city: 'Patna', country: 'India', lookingFor: 'friendship' },
  });
  const blockedDm = await d.call('/api/chats/dm', { method: 'POST', body: { username: 'date_c' } });
  assert.equal(blockedDm.status, 403);
  assert.equal(blockedDm.data.code, 'only_matches');

  // Super Like: first free today, second costs coins; pass + rewind
  const sup1 = await d.call('/api/dating/swipe', {
    method: 'POST', body: { username: 'date_a', action: 'super' },
  });
  assert.equal(sup1.status, 200, JSON.stringify(sup1.data));
  const coinsBefore = (await d.call('/api/me/coins')).data.balance;
  const sup2 = await d.call('/api/dating/swipe', {
    method: 'POST', body: { username: 'date_b', action: 'super' },
  });
  assert.equal(sup2.status, 200, JSON.stringify(sup2.data));
  assert.equal((await d.call('/api/me/coins')).data.balance, coinsBefore - 50);
  await d.call('/api/dating/swipe', { method: 'POST', body: { username: 'date_c', action: 'pass' } });
  const rewind = await d.call('/api/dating/rewind', { method: 'POST' });
  assert.equal(rewind.status, 200, JSON.stringify(rewind.data));
  assert.equal(rewind.data.username, 'date_c');

  // Boost costs 100 coins and shows first
  const boost = await c.call('/api/dating/boost', { method: 'POST' });
  assert.equal(boost.status, 200, JSON.stringify(boost.data));
  assert.equal(boost.data.boosted, true);
  const disc2 = await d.call('/api/dating/discover');
  assert.equal(disc2.data.cards[0].username, 'date_c');
  assert.equal(disc2.data.cards[0].boosted, true);

  // Report hides the profile; block removes match
  const report = await d.call('/api/dating/report', {
    method: 'POST', body: { username: 'date_c', reason: 'Bad photo', kind: 'photo' },
  });
  assert.equal(report.status, 200, JSON.stringify(report.data));
  const disc3 = await d.call('/api/dating/discover');
  assert.ok(!disc3.data.cards.some((x) => x.username === 'date_c'));
  await a.call('/api/users/date_b/block', { method: 'POST' });
  assert.equal((await a.call('/api/dating/matches')).data.matches.length, 0);
  const disc4 = await a.call('/api/dating/discover');
  assert.ok(!disc4.data.cards.some((x) => x.username === 'date_b'));

  // Static UI checks
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const datingJs = fs.readFileSync(new URL('../public/dating.js', import.meta.url), 'utf8');
  assert.match(html, /dating-root/);
  assert.match(html, /dating\.js\?v=20261222z2/);
  assert.match(datingJs, /It's a Match/);
  assert.match(datingJs, /Super Like/);
  assert.match(datingJs, /self-declared/);
});
