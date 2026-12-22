import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-lang-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-lang';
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
async function loginUser(email, name, username, extra = {}) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  const profile = await c.call('/api/me', { method: 'PATCH', body: { name, username, ...extra } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  return c;
}

test('language profile, discover filters, safety, moments, corrections', async () => {
  const a = await loginUser('lang-a@example.com', 'Lang A', 'lang_a',
    { nativeLanguage: 'Hindi', learningLanguage: 'English', country: 'India', ageGroup: 'adult' });
  const b = await loginUser('lang-b@example.com', 'Lang B', 'lang_b',
    { nativeLanguage: 'English', learningLanguage: 'Hindi', country: 'United States', ageGroup: 'adult' });
  const teen = await loginUser('lang-t@example.com', 'Lang T', 'lang_t',
    { nativeLanguage: 'English', learningLanguage: 'Hindi', country: 'India', ageGroup: 'teen' });
  const hidden = await loginUser('lang-h@example.com', 'Lang H', 'lang_h',
    { nativeLanguage: 'English', learningLanguage: 'Hindi', country: 'India', ageGroup: 'adult', discoverVisible: false });

  // Invalid language rejected
  assert.equal((await a.call('/api/me', { method: 'PATCH', body: { nativeLanguage: 'Klingon' } })).status, 400);

  // Discover: good match first, hidden + teen (age mismatch) absent
  const disc = await a.call('/api/discover');
  assert.equal(disc.status, 200, JSON.stringify(disc.data));
  const names = disc.data.users.map((u) => u.username);
  assert.equal(names[0], 'lang_b');
  assert.ok(!names.includes('lang_h') && !names.includes('lang_t') && !names.includes('lang_a'));
  const filtered = await a.call('/api/discover?native=English&country=India');
  assert.ok(!filtered.data.users.some((u) => u.username === 'lang_b'));
  assert.equal((await a.call('/api/discover?native=Klingon')).status, 400);

  // Age mismatch blocks new DM; stranger setting blocks new DM
  assert.equal((await a.call('/api/chats/dm', { method: 'POST', body: { username: 'lang_t' } })).status, 403);
  await hidden.call('/api/me', { method: 'PATCH', body: { strangerMessages: 'nobody' } });
  assert.equal((await a.call('/api/chats/dm', { method: 'POST', body: { username: 'lang_h' } })).status, 403);

  // Moment + correction by other, own correction rejected, delete works
  const moment = await a.call('/api/moments', { method: 'POST', body: { body: 'I goes to school daily.', language: 'English' } });
  assert.equal(moment.status, 200, JSON.stringify(moment.data));
  assert.equal(moment.data.post.isMoment, true);
  const mid = moment.data.post.id;
  assert.equal((await a.call(`/api/moments/${mid}/corrections`, { method: 'POST', body: { correctedText: 'x' } })).status, 400);
  const corr = await b.call(`/api/moments/${mid}/corrections`,
    { method: 'POST', body: { correctedText: 'I go to school daily.', note: 'Use go with I.' } });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  const list = await a.call('/api/moments?language=English');
  assert.ok(list.data.posts.some((m) => m.id === mid && m.correctionCount === 1));
  const corrs = await a.call(`/api/moments/${mid}/corrections`);
  assert.equal(corrs.data.corrections.length, 1);
  assert.equal((await b.call(`/api/corrections/${corrs.data.corrections[0].id}`, { method: 'DELETE' })).status, 200);

  // Chat correction: b corrects a's message, outsider cannot, own cannot
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'lang_b' } });
  assert.equal(dm.status, 200, JSON.stringify(dm.data));
  assert.equal(dm.data.chat.other.isFollowing, false);
  const chatId = dm.data.chat.id;
  const msg = await a.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'She dont like tea.' } });
  assert.equal(msg.status, 200, JSON.stringify(msg.data));
  const msgId = msg.data.message.id;
  assert.equal((await a.call(`/api/messages/${msgId}/correct`, { method: 'POST', body: { correctedText: 'x' } })).status, 400);
  assert.equal((await teen.call(`/api/messages/${msgId}/correct`, { method: 'POST', body: { correctedText: 'x' } })).status, 404);
  const fixed = await b.call(`/api/messages/${msgId}/correct`,
    { method: 'POST', body: { correctedText: "She doesn't like tea." } });
  assert.equal(fixed.status, 200, JSON.stringify(fixed.data));
  assert.equal(fixed.data.message.corrections.length, 1);
  const corrId = fixed.data.message.corrections[0].id;
  assert.equal((await b.call(`/api/message-corrections/${corrId}`, { method: 'DELETE' })).status, 200);
});
