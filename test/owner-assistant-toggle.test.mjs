import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-owner-toggle-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-owner-toggle';
process.env.ADMIN_EMAIL = 'kishan-owner@example.com';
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
  return { call, cookie: () => cookie };
}
async function loginUser(email, name, username) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  assert.equal((await c.call('/api/me', { method: 'PATCH', body: { name, username } })).status, 200);
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('Owner bot mode: Auto par online/offline bot hi sambhale, owner dekhe to bhi na ruke, sirf Off band', async () => {
  const owner = await loginUser('kishan-owner@example.com', 'Kishan', 'kishan_owner');
  const user = await loginUser('visitor2@example.com', 'Visitor', 'visitor_two');

  // Default Auto hai, me me owner ko mode dikhta hai, aam user badal nahi sakta.
  const me = await owner.call('/api/me');
  assert.equal(me.data.user.ownerAssistantMode, 'auto');
  assert.equal((await user.call('/api/owner/assistant', { method: 'POST', body: { mode: 'on' } })).status, 403);
  assert.equal((await owner.call('/api/owner/assistant', { method: 'POST', body: { mode: 'galat' } })).status, 400);

  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'kishan_owner' } });
  const chatId = dm.data.chat.id;
  const aiCount = async () => (await user.call(`/api/chats/${chatId}/messages`)).data.messages
    .filter((m) => m.aiAssistant).length;

  // Owner online ho jaye.
  const socket = io(base, { extraHeaders: { Cookie: owner.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('socket timeout')), 5000);
  });
  await sleep(200);

  // Auto + owner online: bot hi sambhalega, owner chup-chaap live dekhega.
  const ownerSawReply = new Promise((resolve) => {
    socket.on('message:new', ({ message }) => {
      if (message.chatId === chatId && message.aiAssistant) resolve(message);
    });
  });
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello' } });
  const seen = await Promise.race([ownerSawReply,
    new Promise((_, rej) => setTimeout(() => rej(new Error('owner ko bot reply live nahi dikha')), 3000))]);
  assert.match(seen.body, /customer care/, 'customer care andaz');
  assert.equal(await aiCount(), 1, 'Auto me owner online par bhi bot reply');

  // Owner chat khole/dekhe, profile/user par click kare — bot nahi rukega.
  await owner.call(`/api/chats/${chatId}/messages`);
  await owner.call(`/api/chats/${chatId}/read`, { method: 'POST', body: {} });
  await owner.call('/api/users/visitor_two/profile');
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Login kaise karu?' } });
  await sleep(900);
  assert.equal(await aiCount(), 2, 'owner ke dekhne/click se bot nahi ruka');

  // Owner bot icon se On kare: online par bhi AI Assistant reply sambhalega.
  const on = await owner.call('/api/owner/assistant', { method: 'POST', body: { mode: 'on' } });
  assert.equal(on.status, 200);
  assert.equal(on.data.mode, 'on');
  assert.equal(on.data.user.ownerAssistantMode, 'on');
  const people = await user.call('/api/people');
  assert.equal(people.data.owner.online, true);
  assert.equal(people.data.owner.assistantMode, 'on');
  assert.equal(people.data.owner.assistantWillReply, true);
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello, gift coin kaise milta hai?' } });
  await sleep(900);
  let msgs = (await user.call(`/api/chats/${chatId}/messages`)).data.messages;
  let ai = msgs.filter((m) => m.aiAssistant);
  assert.equal(ai.length, 3, 'On me owner online par bhi reply');
  assert.match(ai[2].body, /^🤖 AI Assistant: /, 'label saaf, Rao ban kar jhooth nahi');
  assert.match(ai[2].body, /40%/);

  // On me greeting jhooth nahi bolegi ki owner online nahi hai.
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello' } });
  await sleep(900);
  msgs = (await user.call(`/api/chats/${chatId}/messages`)).data.messages;
  ai = msgs.filter((m) => m.aiAssistant);
  assert.equal(ai.length, 4);
  assert.match(ai[3].body, /reply sambhalne ko kaha hai/);
  assert.doesNotMatch(ai[3].body, /online nahi hai/);

  // Off: bot bilkul band, owner khud reply karega.
  assert.equal((await owner.call('/api/owner/assistant', { method: 'POST', body: { mode: 'off' } })).status, 200);
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello phir se' } });
  await sleep(200);
  assert.equal(await aiCount(), 4, 'Off me bot band');

  // Off owner offline par bhi band rahega.
  socket.close();
  await sleep(300);
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello offline' } });
  await sleep(200);
  assert.equal(await aiCount(), 4, 'Off me offline par bhi bot band');

  // Auto wapas: offline par reply phir chalega.
  assert.equal((await owner.call('/api/owner/assistant', { method: 'POST', body: { mode: 'auto' } })).status, 200);
  await user.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello auto' } });
  await sleep(900);
  assert.equal(await aiCount(), 5, 'Auto me offline par reply');
});

test('UI: owner bot icon button header + Me me, sheet options, cache-bust', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const find = fs.readFileSync(new URL('../public/find.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z23/);
  assert.match(html, /id="btn-owner-assistant"[^>]*hidden/);
  assert.match(html, /id="btn-owner-assistant-row"[^>]*hidden/);
  assert.match(html, /data-icon="bot"/);
  assert.match(app, /bot: '<rect/);
  assert.match(app, /openOwnerAssistantSheet/);
  assert.match(app, /Auto — bot handles replies/);
  assert.match(app, /Online ho ya offline, bot hi reply karega/);
  assert.match(app, /Off — bot is off/);
  assert.match(app, /\/api\/owner\/assistant/);
  assert.match(app, /syncOwnerAssistantUi/);
  assert.match(find, /AI Assistant will reply/);
  assert.match(css, /\.owner-assistant-dot/);
});
