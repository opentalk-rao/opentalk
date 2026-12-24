import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-roomui-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-room-ui';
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

test('voice room API: host + Follow data, seat role, comment chale', async () => {
  const host = await loginUser('room-host@example.com', 'Room Host', 'room_host');
  const guest = await loginUser('room-guest@example.com', 'Room Guest', 'room_guest');
  const created = await host.call('/api/rooms', {
    method: 'POST', body: { title: 'Hii room', kind: 'voice', category: 'Language practice' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const roomId = created.data.room.id;
  assert.equal(created.data.room.host.username, 'room_host');
  assert.equal(created.data.room.myRole, 'host');

  const joined = await guest.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  assert.equal(joined.data.room.host.username, 'room_host');
  assert.equal(joined.data.room.host.isFollowing, false, 'Follow button ka data aaye');
  assert.ok(joined.data.room.members.length >= 2, 'seat/listener ke log aayein');

  const comment = await guest.call(`/api/rooms/${roomId}/messages`, {
    method: 'POST', body: { body: 'Hii sab ko' },
  });
  assert.equal(comment.status, 200, JSON.stringify(comment.data));
  const detail = await guest.call(`/api/rooms/${roomId}`);
  assert.ok((detail.data.messages || []).some((m) => m.body === 'Hii sab ko'),
    'room chat bubble ke liye comment wapas mile');
});

test('voice room UI: poori screen, 8 seat, listeners, comment + Send naam ke saath', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

  // Structure: naam + Follow upar, 8 seat, listeners kataar, chat, comment row
  assert.match(js, /room-head-title/);
  assert.match(js, /room\.host\.isFollowing \? 'Following' : 'Follow'/);
  assert.match(js, /for \(let i = 0; i < 8; i \+= 1\)/, '8 seat banein');
  assert.match(js, /`Listeners \(\$\{listeners\.length\}\)`/);
  assert.match(js, /room-chat-empty/);
  assert.match(js, /input\.type = 'text';\s*input\.className = 'room-comment-input';/,
    'comment input par type ho, warna safed chhota dikhta hai');
  assert.match(js, /send\.appendChild\(el\('span', '', 'Send'\)\)/, 'Send button par naam');
  assert.match(js, /classList\.add\('room-sheet'\)/, 'room sheet full-screen haal');
  assert.match(js, /room-card-people/, 'card avatar stack listeners grid se alag');

  // CSS: overlap/height ki wajahen band
  assert.match(css, /\.sheet\.room-sheet \{[^}]*height: 100dvh; max-height: 100dvh;/,
    'sheet poori screen, peeche ka card kata na dikhe');
  assert.match(css, /\.sheet-backdrop\.room-sheet-backdrop \{ background: var\(--bg\);/,
    'backdrop opaque, dark me bhi saaf');
  assert.match(css, /\.sheet\.room-sheet \.generic-sheet-title \{ display: none; \}/,
    'title do baar na aaye, seat par na chadhe');
  assert.match(css, /\.sheet\.room-sheet \.generic-sheet-body \{[^}]*min-height: 0; overflow-y: auto;/,
    'body scroll sahi, seat kata nahi');
  assert.match(css, /\.room-seats \{\s*display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/,
    '4 seat kataar me poori dikhein');
  assert.match(css, /\.room-seat \{ min-height: 92px;/);
  assert.match(css, /\.room-listeners \{\s*display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.room-chat \{[^}]*background: var\(--surface\);[^}]*color: var\(--ink\);/,
    'chat box dark me saaf');
  assert.match(css, /\.room-comment-row \.room-comment-input \{[^}]*background: var\(--surface\); color: var\(--ink\);/,
    'comment box dark me safed nahi');
  assert.match(css, /\.sheet\.room-sheet \.room-comment-send \{[^}]*width: auto;[^}]*height: 48px;/,
    'Send button bada neela dabba nahi');
  assert.doesNotMatch(css, /\.room-comment-send \{ border-radius: 50%; width: 44px/,
    'purana gol bina-naam button gaya ya override hua');

  assert.match(html, /app\.js\?v=20261224a1/);
  assert.match(html, /style\.css\?v=20261224a1/);
});
