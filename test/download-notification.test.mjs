import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('APK gallery save bridge + notification chat open website me juda hai', () => {
  assert.ok(appJs.includes('window.OpenTalkNative.downloadUrl'),
    'downloadMedia native bridge use karta hai (blob gallery bug fix)');
  assert.ok(appJs.includes('window.OpenTalkNative.saveBase64'),
    'chat export bhi bridge se save hota hai');
  assert.ok(appJs.includes('window.__opentalkOpenChat'),
    'notification tap se chat khulta hai');
  assert.match(html, /app\.js\?v=20261224a1/);
});

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-poll-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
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

test('notification poll: sirf apna unread, since se dedupe, read ke baad band', async () => {
  const a = await loginUser('poll-a@example.com', 'Poll A', 'poll_a');
  const b = await loginUser('poll-b@example.com', 'Poll B', 'poll_b');
  const outsider = await loginUser('poll-c@example.com', 'Poll C', 'poll_c');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'poll_b' } });
  const chatId = dm.data.chat.id;

  // Login bina poll band
  assert.equal((await client().call('/api/notifications/poll?since=0')).status, 401);

  const sent = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Notification test message' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const msgId = sent.data.message.id;

  // Receiver ko mile, sender ko apna message na mile, bahar wale ko kuch na mile
  const pollB = await b.call('/api/notifications/poll?since=0');
  assert.equal(pollB.status, 200);
  assert.equal(pollB.data.messages.length, 1);
  assert.equal(pollB.data.messages[0].id, msgId);
  assert.equal(pollB.data.messages[0].chatId, chatId);
  assert.equal(pollB.data.messages[0].title, 'Poll A');
  assert.match(pollB.data.messages[0].preview, /Notification test/);
  assert.ok(pollB.data.latestId >= msgId);
  assert.equal(pollB.data.unread, 1);

  const pollA = await a.call('/api/notifications/poll?since=0');
  assert.equal(pollA.data.messages.length, 0, 'apna bheja message notify nahi');
  const pollC = await outsider.call('/api/notifications/poll?since=0');
  assert.equal(pollC.data.messages.length, 0, 'dusre ka message nahi dikhta');

  // since aage badha do to wahi message dobara nahi (dedupe)
  const again = await b.call(`/api/notifications/poll?since=${pollB.data.latestId}`);
  assert.equal(again.data.messages.length, 0);

  // Chat read karne ke baad unread 0, purana since ho tab bhi notify nahi
  const read = await b.call(`/api/chats/${chatId}/read`, {
    method: 'POST', body: { messageId: msgId },
  });
  assert.equal(read.status, 200, JSON.stringify(read.data));
  const afterRead = await b.call('/api/notifications/poll?since=0');
  assert.equal(afterRead.data.messages.length, 0);
  assert.equal(afterRead.data.unread, 0);
});
