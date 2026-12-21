import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';

// Test env server import se PEHLE set karo
const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-test-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';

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
  const req = await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  assert.equal(req.status, 200, `otp request ${email}`);
  const codeResp = await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`);
  const { code } = await codeResp.json();
  assert.match(code, /^\d{6}$/);
  const verify = await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } });
  assert.equal(verify.status, 200, `verify ${email}`);
  const profile = await c.call('/api/me', { method: 'PATCH', body: { name, username } });
  assert.equal(profile.status, 200, `profile ${username}: ${JSON.stringify(profile.data)}`);
  return c;
}

test('healthz chalta hai', async () => {
  const resp = await fetch(`${base}/healthz`);
  assert.equal(resp.status, 200);
});

test('galat OTP reject, sahi OTP se login', async () => {
  const c = client();
  const email = 'galat@example.com';
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const wrong = await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code: '000000' } });
  // 000000 kabhi-kabhi asal code ho sakta hai; tab test skip jaisa vyavhaar
  if (wrong.status === 200) return;
  assert.equal(wrong.status, 400);
  assert.match(wrong.data.error, /galat/);
  const codeResp = await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`);
  const { code } = await codeResp.json();
  const right = await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } });
  assert.equal(right.status, 200);
  assert.equal(right.data.user.email, email);
});

test('username unique hai', async () => {
  await loginUser('pehla@example.com', 'Pehla', 'pehla_user');
  const c2 = client();
  const email = 'dusra@example.com';
  await c2.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  await c2.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } });
  const clash = await c2.call('/api/me', { method: 'PATCH', body: { name: 'Dusra', username: 'pehla_user' } });
  assert.equal(clash.status, 409);
});

test('do user realtime chat, teesra user nahi padh sakta, group, block', async () => {
  const a = await loginUser('amit@example.com', 'Amit', 'amit');
  const b = await loginUser('priya@example.com', 'Priya', 'priya_k');
  const c = await loginUser('chor@example.com', 'Chor', 'chor_user');

  // DM banao
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'priya_k' } });
  assert.equal(dm.status, 200);
  const chatId = dm.data.chat.id;

  // Priya socket se sunegi
  const socketB = ioClient(base, { extraHeaders: { Cookie: b.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socketB.on('connect', resolve);
    socketB.on('connect_error', reject);
  });
  const received = new Promise((resolve) => socketB.on('message:new', ({ message }) => resolve(message)));

  // Amit socket se bhejega
  const socketA = ioClient(base, { extraHeaders: { Cookie: a.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socketA.on('connect', resolve);
    socketA.on('connect_error', reject);
  });
  const ack = await new Promise((resolve) =>
    socketA.emit('message:send', { chatId, body: 'Namaste Priya!' }, resolve));
  assert.equal(ack.ok, true);
  const got = await received;
  assert.equal(got.body, 'Namaste Priya!');
  assert.equal(got.senderUsername, 'amit');

  // Teesra user history nahi padh sakta, message nahi bhej sakta
  const stolen = await c.call(`/api/chats/${chatId}/messages`);
  assert.equal(stolen.status, 404);
  const injected = await c.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'hack' } });
  assert.equal(injected.status, 403);

  // REST fallback se Priya jawab de
  const reply = await b.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Namaste Amit!' } });
  assert.equal(reply.status, 200);
  const history = await a.call(`/api/chats/${chatId}/messages`);
  assert.equal(history.data.messages.length, 2);

  // Group
  const group = await a.call('/api/chats/group', {
    method: 'POST',
    body: { name: 'Dost log', usernames: ['priya_k', 'chor_user'] },
  });
  assert.equal(group.status, 200);
  const gMsg = await b.call(`/api/chats/${group.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'Group me namaste sabko' },
  });
  assert.equal(gMsg.status, 200);
  const gHistory = await c.call(`/api/chats/${group.data.chat.id}/messages`);
  assert.equal(gHistory.data.messages[0].body, 'Group me namaste sabko');

  // Block: Priya Amit ko block kare, phir Amit ka DM message reject ho
  const blocked = await b.call('/api/users/amit/block', { method: 'POST' });
  assert.equal(blocked.status, 200);
  const afterBlock = await a.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'hello?' } });
  assert.equal(afterBlock.status, 403);

  socketA.close();
  socketB.close();
});

test('status lagta hai aur dost ko dikhta hai', async () => {
  const a = await loginUser('statusa@example.com', 'Status A', 'status_a');
  const b = await loginUser('statusb@example.com', 'Status B', 'status_b');
  await a.call('/api/chats/dm', { method: 'POST', body: { username: 'status_b' } });
  const posted = await a.call('/api/status', { method: 'POST', body: { body: 'Aaj ka din badhiya hai' } });
  assert.equal(posted.status, 200);
  const list = await b.call('/api/status');
  assert.ok(list.data.statuses.some(s => s.body === 'Aaj ka din badhiya hai'));
});

test('bina login data nahi milta', async () => {
  const anon = client();
  const resp = await anon.call('/api/chats');
  assert.equal(resp.status, 401);
});
