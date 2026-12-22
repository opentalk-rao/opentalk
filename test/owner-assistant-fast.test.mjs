import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-fast-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-fast';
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

test('Bot fast reply: socket message par turant typing, 1.5s ke andar jawab', async () => {
  await loginUser('kishan-owner@example.com', 'Kishan', 'kishan_owner');
  const user = await loginUser('fast-visitor@example.com', 'Fast Visitor', 'fast_visitor');
  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'kishan_owner' } });
  const chatId = dm.data.chat.id;

  const socket = io(base, { extraHeaders: { Cookie: user.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socket.on('connect', resolve);
    socket.on('connect_error', reject);
    setTimeout(() => reject(new Error('socket timeout')), 5000);
  });

  const started = Date.now();
  const typingAt = new Promise((resolve) => {
    socket.on('typing', (p) => { if (p.chatId === chatId && p.isTyping && p.aiAssistant) resolve(Date.now() - started); });
  });
  const replyAt = new Promise((resolve) => {
    socket.on('message:new', ({ message }) => {
      if (message.chatId === chatId && message.aiAssistant) resolve({ ms: Date.now() - started, message });
    });
  });
  // Normal chat socket se jata hai — pehle yahi rasta bot ko bulata hi nahi tha.
  socket.emit('message:send', { chatId, body: 'Hello, gift coin kaise milta hai?', clientMsgId: 'fast-msg-0001' });

  const typingMs = await Promise.race([typingAt, new Promise((_, rej) => setTimeout(() => rej(new Error('typing nahi aaya')), 3000))]);
  assert.ok(typingMs < 1000, `typing turant aaye, ${typingMs}ms laga`);
  const { ms, message } = await Promise.race([replyAt, new Promise((_, rej) => setTimeout(() => rej(new Error('bot reply nahi aaya')), 3000))]);
  assert.ok(ms < 1500, `bot fast reply kare, ${ms}ms laga`);
  assert.match(message.body, /^🤖 AI Assistant: /);
  assert.match(message.body, /40%/);
  socket.close();
});

test('UI: AI Assistant typing label, cache-bust', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z24/);
  assert.match(app, /aiAssistant \? 'AI Assistant'/);
});
