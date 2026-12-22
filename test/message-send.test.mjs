import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-msgsend-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-message-send';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server, db } = await import('../server.js');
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function connectSocket(c) {
  return new Promise((resolve, reject) => {
    const s = ioClient(base, { extraHeaders: { Cookie: c.cookie() }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
}
const emitAck = (socket, payload) =>
  new Promise((resolve) => socket.emit('message:send', payload, resolve));

test('dedupe: HTTP dohra clientMsgId = ek message, ek broadcast', async () => {
  const a = await loginUser('send-a@example.com', 'Send A', 'send_a');
  const b = await loginUser('send-b@example.com', 'Send B', 'send_b');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'send_b' } });
  const chatId = dm.data.chat.id;

  const socketB = await connectSocket(b);
  const broadcasts = [];
  socketB.on('message:new', ({ message }) => broadcasts.push(message));

  const first = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Pehla message', clientMsgId: 'http-dedupe-0001' },
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.message.clientMsgId, 'http-dedupe-0001', 'messageView clientMsgId bheje');

  // Retry: wahi clientMsgId, chahe body wahi ho ya alag likh diya ho
  const retry = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Pehla message', clientMsgId: 'http-dedupe-0001' },
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.duplicate, true);
  assert.equal(retry.data.message.id, first.data.message.id, 'purana message wapas');

  await sleep(300);
  assert.equal(broadcasts.filter((m) => m.id === first.data.message.id).length, 1,
    'broadcast sirf ek baar');
  assert.equal(broadcasts[0].clientMsgId, 'http-dedupe-0001', 'broadcast me bhi clientMsgId');

  const history = await b.call(`/api/chats/${chatId}/messages`);
  assert.equal(history.data.messages.filter((m) => m.clientMsgId === 'http-dedupe-0001').length, 1,
    'history me ek hi message');
  socketB.disconnect();
});

test('dedupe: socket dohra + socket/HTTP cross retry = ek message', async () => {
  const a = await loginUser('send-c@example.com', 'Send C', 'send_c');
  const b = await loginUser('send-d@example.com', 'Send D', 'send_d');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'send_d' } });
  const chatId = dm.data.chat.id;

  const socketA = await connectSocket(a);
  const socketB = await connectSocket(b);
  const broadcasts = [];
  socketB.on('message:new', ({ message }) => broadcasts.push(message));

  const ack1 = await emitAck(socketA, { chatId, body: 'Socket wala', clientMsgId: 'sock-dedupe-0001' });
  assert.equal(ack1.ok, true, JSON.stringify(ack1));
  assert.equal(ack1.message.clientMsgId, 'sock-dedupe-0001');

  const ack2 = await emitAck(socketA, { chatId, body: 'Socket wala', clientMsgId: 'sock-dedupe-0001' });
  assert.equal(ack2.ok, true);
  assert.equal(ack2.duplicate, true);
  assert.equal(ack2.message.id, ack1.message.id);

  // Socket se gaya, HTTP se retry aaya: phir bhi wahi message
  const httpRetry = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Socket wala', clientMsgId: 'sock-dedupe-0001' },
  });
  assert.equal(httpRetry.data.duplicate, true);
  assert.equal(httpRetry.data.message.id, ack1.message.id);

  // HTTP se gaya, socket se retry aaya: phir bhi wahi message
  const httpFirst = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'HTTP wala', clientMsgId: 'cross-dedupe-001' },
  });
  const sockRetry = await emitAck(socketA, { chatId, body: 'HTTP wala', clientMsgId: 'cross-dedupe-001' });
  assert.equal(sockRetry.duplicate, true);
  assert.equal(sockRetry.message.id, httpFirst.data.message.id);

  await sleep(300);
  assert.equal(broadcasts.filter((m) => m.clientMsgId === 'sock-dedupe-0001').length, 1);
  assert.equal(broadcasts.filter((m) => m.clientMsgId === 'cross-dedupe-001').length, 1);

  // Dusra sender wahi clientMsgId use kare to uska apna message bane
  const otherSender = await b.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Mera apna', clientMsgId: 'sock-dedupe-0001' },
  });
  assert.equal(otherSender.status, 200);
  assert.notEqual(otherSender.data.message.id, ack1.message.id);
  assert.equal(otherSender.data.duplicate, false);

  // Reply bhi clientMsgId ke saath dedupe ho, quote salamat rahe
  const reply1 = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    body: { body: 'Jawab', replyToId: ack1.message.id, clientMsgId: 'reply-dedupe-001' },
  });
  const reply2 = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST',
    body: { body: 'Jawab', replyToId: ack1.message.id, clientMsgId: 'reply-dedupe-001' },
  });
  assert.equal(reply2.data.message.id, reply1.data.message.id);
  assert.equal(reply1.data.message.replyTo.body, 'Socket wala');

  socketA.disconnect();
  socketB.disconnect();
});

test('khaali ruke, 4000 chale, 4001 ruke, emoji chale', async () => {
  const a = await loginUser('send-e@example.com', 'Send E', 'send_e');
  const b = await loginUser('send-f@example.com', 'Send F', 'send_f');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'send_f' } });
  const chatId = dm.data.chat.id;
  const socketA = await connectSocket(a);

  assert.equal((await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: '   ', clientMsgId: 'empty-check-0001' },
  })).status, 400, 'khaali HTTP message ruke');
  const emptyAck = await emitAck(socketA, { chatId, body: '', clientMsgId: 'empty-check-0002' });
  assert.equal(emptyAck.ok, false, 'khaali socket message ruke');

  const long = 'a'.repeat(4000);
  const longSent = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: long, clientMsgId: 'long-check-00001' },
  });
  assert.equal(longSent.status, 200, '4000 akshar chale');
  assert.equal(longSent.data.message.body.length, 4000);
  assert.equal((await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'a'.repeat(4001), clientMsgId: 'long-check-00002' },
  })).status, 400, '4001 akshar ruke');

  const emoji = await emitAck(socketA, {
    chatId, body: 'Namaste 🙏😀🔥🇮🇳', clientMsgId: 'emoji-check-0001',
  });
  assert.equal(emoji.ok, true, JSON.stringify(emoji));
  assert.equal(emoji.message.body, 'Namaste 🙏😀🔥🇮🇳');
  socketA.disconnect();
});

test('401: bina login message bhejne par 401, client par saaf sandesh', async () => {
  const guest = client();
  const resp = await guest.call('/api/chats/1/messages', {
    method: 'POST', body: { body: 'hello', clientMsgId: 'guest-check-0001' },
  });
  assert.equal(resp.status, 401);

  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(js, /resp\.status === 401/);
  assert.match(js, /Your login has ended\. Please log in again\./);
});

test('schema: client_msg_id column + sender ke saath unique rok', () => {
  const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
  assert.ok(cols.includes('client_msg_id'), 'client_msg_id column hai');
  const indexes = db.prepare('PRAGMA index_list(messages)').all();
  const unique = indexes.find((i) => i.name === 'idx_messages_sender_client');
  assert.ok(unique && unique.unique === 1, 'unique index hai');
  const indexCols = db.prepare(`PRAGMA index_info(${unique.name})`).all().map((c) => c.name);
  assert.deepEqual(indexCols, ['sender_id', 'client_msg_id']);
});

test('client: optimistic bubble, timeout, retry, disconnect haal, Enter', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

  // Enter se bhejna: form + text input + submit button + submit handler
  assert.match(html, /<form id="composer" class="composer">/);
  assert.match(html, /<input id="composer-input" type="text"[^>]*maxlength="4000">/);
  assert.match(html, /<button type="submit" id="btn-send-message"/);
  assert.match(js, /\$\('composer'\)\.addEventListener\('submit'/);
  assert.match(js, /e\.preventDefault\(\)/);

  // Optimistic send + Sending… + ack par badlaav + dedupe
  assert.match(js, /function sendTextMessage\(chatId, body, replyTo\)/);
  assert.match(js, /localStatus: 'sending'/);
  assert.match(js, /Sending…/);
  assert.match(js, /function confirmSentMessage\(clientMsgId, serverMessage\)/);
  assert.match(js, /clientMsgId: msg\.clientMsgId/);
  assert.match(js, /newClientMsgId\(\)/);
  // Reply bhi isi raste se
  assert.match(js, /sendTextMessage\(chatId, body, replyTo\)/);
  // Khaali + lamba client par bhi ruke
  assert.match(js, /if \(!body\) return; \/\/ khaali message nahi jayega/);
  assert.match(js, /body\.length > 4000/);

  // Timeout ~10s + fail par retry button, wahi clientMsgId
  assert.match(js, /const SEND_TIMEOUT_MS = 10000;/);
  assert.match(js, /Not sent — Tap to retry/);
  assert.match(js, /function retrySendMessage\(clientMsgId\)/);
  assert.match(js, /attemptSendMessage\(msg\); \/\/ wahi clientMsgId/);
  assert.match(css, /\.msg-retry-btn/);
  assert.match(css, /\.msg\.sending/);

  // Disconnect/reconnect par atka sending retry haal me, gayab nahi
  assert.match(js, /function markStuckSendingAsFailed\(\)/);
  assert.match(js, /socket\.on\('disconnect', \(\) => \{\s*markStuckSendingAsFailed\(\)/);
  assert.match(js, /socket\.on\('connect', \(\) => \{[^}]*markStuckSendingAsFailed\(\)/);
  // Chat dobara khulne par pending bubble wapas mile
  assert.match(js, /reconcilePendingSends\(data\.messages\)/);

  // Photo/file/voice/sticker/poll fail par cheez gayab na ho
  assert.match(js, /Your photo and caption are still here/);
  assert.match(js, /Your file and caption are still here/);
  assert.match(js, /state\.pendingVoiceNote = pending/);
  assert.match(js, /Your voice note is still here/);
  assert.match(js, /xhr\.timeout = 180000/);

  // Cache-bust z, purana y kahin nahi
  assert.match(html, /app\.js\?v=20261222z11/);
  assert.match(html, /style\.css\?v=20261222z11/);
  assert.doesNotMatch(html, /20261222y/);
});

test('khaali chat: API khaali list de, screen par "No messages yet" (kaala khaali nahi)', async () => {
  const a = await loginUser('send-g@example.com', 'Send G', 'send_g');
  const b = await loginUser('send-h@example.com', 'Send H', 'send_h');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'send_h' } });
  const chatId = dm.data.chat.id;
  const history = await a.call(`/api/chats/${chatId}/messages`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.data.messages, [], 'nayi chat me message nahi');
  assert.ok(history.data.chat.title, 'header ke liye naam aata hai');

  // Load fail wala rasta: galat chat id par saaf error status
  assert.equal((await a.call('/api/chats/999999/messages')).status, 404);

  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  // Khaali / loading / error — teeno haal saaf dikhein
  assert.match(js, /'No messages yet'/);
  assert.match(js, /Say hello to start the conversation\./);
  assert.match(js, /'Loading messages…'/);
  assert.match(js, /'Messages could not be loaded\.'/);
  assert.match(js, /messagesStateNode\(\s*'error'/);
  assert.match(js, /\(\) => openChat\(chatId\)/, 'error par Retry wahi chat dobara khole');
  // Pehla message aate hi khaali haal hate
  assert.match(js, /function removeMessagesState\(\)/);
  assert.ok((js.match(/removeMessagesState\(\);/g) || []).length >= 2,
    'bhejne aur aane dono par empty state hate');
  // Ek kharab message poori chat blank na kare
  assert.match(js, /This message could not be shown\./);
  // Dark mode me kaale par kaala nahi: bubble/state rang saaf bandhe hain
  assert.match(css, /\.msg\.them \{ color: var\(--ink\); \}/);
  assert.match(css, /\.msg\.me \{ color: #fff; \}/);
  assert.match(css, /\.messages-state \{[^}]*background: var\(--surface\); color: var\(--ink\);/);
  assert.match(css, /\.messages \{[^}]*min-height: 0;/, 'container height sahi');
});
