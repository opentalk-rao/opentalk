import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-roomname-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-room-name';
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

test('room message: naya aur purana, dono par naam + @username + userId server se aaye', async () => {
  const host = await loginUser('name-host@example.com', 'Name Host', 'name_host');
  const guest = await loginUser('name-guest@example.com', 'Name Guest', 'name_guest');
  const created = await host.call('/api/rooms', {
    method: 'POST', body: { title: 'Naam room', kind: 'voice', category: 'Language practice' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const roomId = created.data.room.id;
  assert.equal((await guest.call(`/api/rooms/${roomId}/join`, { method: 'POST' })).status, 200);

  const sent = await guest.call(`/api/rooms/${roomId}/messages`, {
    method: 'POST', body: { body: 'Main guest hu' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.message.name, 'Name Guest', 'naye message par naam');
  assert.equal(sent.data.message.username, 'name_guest', 'naye message par @username');
  assert.ok(sent.data.message.userId, 'naye message par userId (You pehchan ke liye)');
  assert.ok('avatar' in sent.data.message, 'naye message par avatar field');

  // Purana message: room dobara kholne par bhi naam ke saath mile
  const detail = await host.call(`/api/rooms/${roomId}`);
  const old = (detail.data.messages || []).find((m) => m.body === 'Main guest hu');
  assert.ok(old, 'purana message mile');
  assert.equal(old.name, 'Name Guest', 'purane message par naam');
  assert.equal(old.username, 'name_guest', 'purane message par @username');
  assert.ok(old.userId, 'purane message par userId');
  assert.ok('avatar' in old, 'purane message par avatar field');
});

test('room chat UI: har message par photo/akshar + naam + @username, apna You alag rang me', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

  assert.match(js, /const senderName = mine \? 'You'/, 'apna message You ke saath');
  assert.match(js, /senderHandle = message\.username \? `@\$\{message\.username\}`/, '@username dikhe');
  assert.match(js, /room-msg-head/, 'naam wali patti');
  assert.match(js, /room-msg-handle/, '@username wali jagah');
  assert.doesNotMatch(js, /if \(!mine\) row\.appendChild\(avatarNode\(message\.name/,
    'photo/akshar nishan apne message par bhi aaye, sirf dusre par nahi');
  assert.doesNotMatch(js, /if \(!mine\) bubble\.appendChild\(el\('strong', 'room-msg-name'/,
    'naam apne message par bhi aaye');
  assert.match(css, /\.room-msg-head \{/, 'naam patti style');
  assert.match(css, /\.room-msg-row\.me \.room-msg-bubble \{/, 'apna bubble alag rang');
  assert.match(server, /userId: req\.user\.id, avatar: avatarUrl\(req\.user\) \};/,
    'gift room message par bhi userId + avatar');
  assert.match(html, /app\.js\?v=20261222z11/, 'cache-bust badha');
});
