import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-owner-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-owner';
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

test('Contact with Owner: Find me owner ID, Auto par online/offline AI Assistant reply', async () => {
  const owner = await loginUser('kishan-owner@example.com', 'Kishan', 'kishan_owner');
  const user = await loginUser('visitor@example.com', 'Visitor', 'visitor_one');

  // Find/new chat ke liye owner ID API se milti hai, offline haal ke saath.
  const people = await user.call('/api/people');
  assert.equal(people.data.owner.username, 'kishan_owner');
  assert.equal(people.data.owner.isOwner, true);
  assert.equal(people.data.owner.online, false);

  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'kishan_owner' } });
  const chatId = dm.data.chat.id;

  // Owner offline: samajh kar jawab, saaf AI Assistant label.
  await user.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Hello, gift me coin kaise milta hai?' },
  });
  await sleep(900); // typing ke baad fast reply
  let msgs = (await user.call(`/api/chats/${chatId}/messages`)).data.messages;
  let ai = msgs.filter((m) => m.aiAssistant);
  assert.equal(ai.length, 1, 'offline par AI Assistant reply');
  assert.match(ai[0].body, /^🤖 AI Assistant: /);
  assert.match(ai[0].body, /40%/);

  // Jawab na de paaye to saaf kahe Kishan nahi hai, online aate hi bata dunga.
  await user.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Meri personal baat par tumhara kya khayal hai xyz123?' },
  });
  await sleep(900);
  msgs = (await user.call(`/api/chats/${chatId}/messages`)).data.messages;
  ai = msgs.filter((m) => m.aiAssistant);
  assert.equal(ai.length, 2);
  assert.match(ai[1].body, /Abhi Kishan nahi hai — online aate hi bata dunga/);
  assert.match(ai[1].body, /^🤖 AI Assistant: /, 'Rao ban kar jhooth nahi');

  // Owner online ho jaye to bhi Auto par bot hi sambhalega.
  const socket = io(base, { extraHeaders: { Cookie: owner.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('socket timeout')), 5000);
  });
  await sleep(200);
  const peopleOnline = await user.call('/api/people');
  assert.equal(peopleOnline.data.owner.online, true);
  await user.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Hello Kishan, ab online ho?' },
  });
  await sleep(900);
  msgs = (await user.call(`/api/chats/${chatId}/messages`)).data.messages;
  assert.equal(msgs.filter((m) => m.aiAssistant).length, 3, 'Auto me owner online par bhi bot reply');
  assert.doesNotMatch(msgs.filter((m) => m.aiAssistant)[2].body, /online nahi hai/, 'wording sach wali');
  socket.close();
});

test('UI: Contact with Owner card/row, AI label, privacy saaf, cache-bust', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const find = fs.readFileSync(new URL('../public/find.js', import.meta.url), 'utf8');
  const privacy = fs.readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z23/);
  assert.match(html, /id="sheet-owner-contact"/);
  assert.match(find, /Contact with Owner/);
  assert.match(find, /AI Assistant will reply/);
  assert.match(app, /Contact with Owner/);
  assert.match(app, /ai-assistant-label/);
  assert.match(privacy, /clearly labelled AI Assistant on the Owner account/);
});
