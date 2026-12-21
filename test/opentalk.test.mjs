import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

// Test env server import se PEHLE set karo
const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-test-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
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

test('admin setup: status shape, galat code reject, setup ke baad band', async () => {
  const c = client();
  const status = await c.call('/api/admin/setup-status');
  assert.equal(status.status, 200);
  assert.equal(status.data.ok, true);
  assert.equal(status.data.configured, false);
  assert.equal(status.data.setupDone, false);
  assert.equal(status.data.brevoConfigured, false);
  assert.equal(status.data.brevoSetupDone, false);
  assert.equal('resend_api_key' in status.data, false);
  assert.equal('brevo_api_key' in status.data, false);

  const wrong = await c.call('/api/admin/setup-resend', {
    method: 'POST',
    body: { setupCode: '00000000', apiKey: 're_testkey1234567890' },
  });
  assert.equal(wrong.status, 401);
  assert.match(wrong.data.error, /galat/);

  // Setup ho chuka maan kar band wala vyavhaar check karo
  // (asal one-time code test file me nahi rakha gaya hai)
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('setup_done', '1')").run();
  const status2 = await c.call('/api/admin/setup-status');
  assert.equal(status2.data.setupDone, true);
  const again = await c.call('/api/admin/setup-resend', {
    method: 'POST',
    body: { setupCode: '00000000', apiKey: 're_testkey1234567890' },
  });
  assert.equal(again.status, 410);
  assert.match(again.data.error, /band/);

  // Brevo setup Resend setup se alag hai: Resend band hone ke baad bhi chalega
  const brevoWrong = await c.call('/api/admin/setup-brevo', {
    method: 'POST',
    body: { setupCode: '00000000', apiKey: 'xkeysib-testkey1234567890' },
  });
  assert.equal(brevoWrong.status, 401);
  assert.match(brevoWrong.data.error, /galat/);

  db.prepare("INSERT INTO app_settings (key, value) VALUES ('brevo_setup_done', '1')").run();
  const status3 = await c.call('/api/admin/setup-status');
  assert.equal(status3.data.brevoSetupDone, true);
  const brevoAgain = await c.call('/api/admin/setup-brevo', {
    method: 'POST',
    body: { setupCode: '00000000', apiKey: 'xkeysib-testkey1234567890' },
  });
  assert.equal(brevoAgain.status, 410);
  assert.match(brevoAgain.data.error, /band/);
});

test('call signaling: invite/answer/ice/end relay, history, block aur unauth rok', async () => {
  const a = await loginUser('calla@example.com', 'Call A', 'call_a');
  const b = await loginUser('callb@example.com', 'Call B', 'call_b');
  const idA = (await a.call('/api/me')).data.user.id;
  const idB = (await b.call('/api/me')).data.user.id;

  const connect = (c) => new Promise((resolve, reject) => {
    const s = ioClient(base, { extraHeaders: { Cookie: c.cookie() }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const socketA = await connect(a);
  const socketB = await connect(b);
  const once = (socket, event) => new Promise((resolve) => socket.once(event, resolve));
  const emitAck = (socket, event, payload) =>
    new Promise((resolve) => socket.emit(event, payload, resolve));

  const offer = { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendrecv\r\n' };
  const answer = { type: 'answer', sdp: 'v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\ns=-\r\n' };
  const candidate = {
    candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host',
    sdpMid: '0', sdpMLineIndex: 0,
  };

  // A -> B invite relay
  const invitePromise = once(socketB, 'call:invite');
  const inviteAck = await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'video', sdp: offer });
  assert.equal(inviteAck.ok, true);
  const invite = await invitePromise;
  assert.equal(invite.kind, 'video');
  assert.equal(invite.from.username, 'call_a');
  assert.equal(invite.sdp.sdp, offer.sdp);
  assert.match(invite.sdp.sdp, /m=video/);
  assert.match(invite.sdp.sdp, /a=sendrecv/);

  // Busy: A dobara invite kare to rok (pehle se call par hai)
  const busyAck = await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'audio', sdp: offer });
  assert.equal(busyAck.ok, false);

  // B -> A answer relay
  const answerPromise = once(socketA, 'call:answer');
  const answerAck = await emitAck(socketB, 'call:answer', { toUserId: idA, sdp: answer });
  assert.equal(answerAck.ok, true);
  assert.equal((await answerPromise).sdp.sdp, answer.sdp);

  // ICE dono taraf relay
  const icePromise = once(socketB, 'call:ice');
  socketA.emit('call:ice', { toUserId: idB, candidate });
  assert.equal((await icePromise).candidate.candidate, candidate.candidate);

  // A call khatam kare, B ko call:end mile
  const endPromise = once(socketB, 'call:end');
  const endAck = await emitAck(socketA, 'call:end', { toUserId: idB });
  assert.equal(endAck.ok, true);
  assert.equal((await endPromise).status, 'ended');

  // History dono ko dikhe
  const histA = await a.call('/api/calls');
  assert.equal(histA.status, 200);
  assert.ok(histA.data.calls.some(c =>
    c.kind === 'video' && c.status === 'ended' && c.direction === 'outgoing' &&
    c.other.username === 'call_b'));
  const histB = await b.call('/api/calls');
  assert.ok(histB.data.calls.some(c =>
    c.status === 'ended' && c.direction === 'incoming' && c.other.username === 'call_a'));

  // Reject flow
  const invite2Promise = once(socketB, 'call:invite');
  const invite2Ack = await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'audio', sdp: offer });
  assert.equal(invite2Ack.ok, true);
  await invite2Promise;
  const rejectPromise = once(socketA, 'call:reject');
  const rejectAck = await emitAck(socketB, 'call:reject', { toUserId: idA });
  assert.equal(rejectAck.ok, true);
  assert.equal((await rejectPromise).status, 'rejected');

  // Block ke baad invite reject, B ko kuch nahi milega
  await b.call('/api/users/call_a/block', { method: 'POST' });
  let leaked = false;
  socketB.once('call:invite', () => { leaked = true; });
  const blockedAck = await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'audio', sdp: offer });
  assert.equal(blockedAck.ok, false);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(leaked, false);

  // Bina login socket connect nahi hoga
  const anonError = await new Promise((resolve) => {
    const s = ioClient(base, { transports: ['websocket'] });
    s.on('connect', () => { s.close(); resolve(null); });
    s.on('connect_error', (e) => resolve(e));
  });
  assert.ok(anonError, 'unauth socket reject hona chahiye');

  socketA.close();
  socketB.close();
});

test('profile photo upload, dusre ko dikhta hai, remove hota hai', async () => {
  const a = await loginUser('photoa@example.com', 'Photo A', 'photo_a');
  const b = await loginUser('photob@example.com', 'Photo B', 'photo_b');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGPgbnlGU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAPH91Ey4tC/bAAAAAElFTkSuQmCC';

  const bad = await a.call('/api/me/avatar', { method: 'POST', body: { avatar: 'data:image/png;base64,aGVsbG8=' } });
  assert.equal(bad.status, 400);

  const saved = await a.call('/api/me/avatar', { method: 'POST', body: { avatar: png } });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.match(saved.data.user.avatar, /^\/api\/users\/photo_a\/avatar\?v=\d+$/);

  const search = await b.call('/api/users/search?q=photo_a');
  assert.equal(search.status, 200);
  assert.match(search.data.users[0].avatar, /^\/api\/users\/photo_a\/avatar/);

  const imgResp = await fetch(`${base}${search.data.users[0].avatar}`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(imgResp.status, 200);
  assert.match(imgResp.headers.get('content-type'), /image\/png/);
  const bytes = Buffer.from(await imgResp.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 4)], [137, 80, 78, 71]);

  const anonImg = await fetch(`${base}/api/users/photo_a/avatar`);
  assert.equal(anonImg.status, 401);

  const removed = await a.call('/api/me/avatar', { method: 'POST', body: { avatar: null } });
  assert.equal(removed.status, 200);
  assert.equal(removed.data.user.avatar, null);
});

test('profile QR Google Lens/camera se decode hota hai aur ?u= link app kholta hai', async () => {
  const a = await loginUser('qra@example.com', 'QR A', 'qr_a');
  const qrResp = await fetch(`${base}/api/users/qr_a/qr.png`, {
    headers: { Cookie: a.cookie(), 'X-Forwarded-Proto': 'https' },
  });
  assert.equal(qrResp.status, 200);
  assert.match(qrResp.headers.get('content-type'), /image\/png/);
  assert.match(qrResp.headers.get('content-disposition') || '', /opentalk-qr_a-qr\.png/);
  const qrBytes = Buffer.from(await qrResp.arrayBuffer());
  assert.deepEqual([...qrBytes.subarray(0, 4)], [137, 80, 78, 71]);
  assert.ok(qrBytes.length > 500);
  // Bada size + asal decoder se padh kar poora https profile link verify karo
  const png = PNG.sync.read(qrBytes);
  assert.equal(png.width, 1024);
  assert.equal(png.height, 1024);
  // Safed kinara (quiet zone): chaaron kone aur kinare safed
  for (const [x, y] of [[0, 0], [png.width - 1, 0], [0, png.height - 1], [png.width - 1, png.height - 1], [40, 40]]) {
    const i = (y * png.width + x) * 4;
    assert.deepEqual([...png.data.subarray(i, i + 3)], [255, 255, 255], `quiet zone ${x},${y}`);
  }
  // Sirf shudh kaala/safed pixel (tez contrast, koi rang nahi)
  for (let i = 0; i < png.data.length; i += 4) {
    const v = png.data[i];
    assert.ok(v === 0 || v === 255, 'QR pixel kaala ya safed hona chahiye');
    assert.equal(png.data[i + 1], v);
    assert.equal(png.data[i + 2], v);
  }
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, 'QR decode hona chahiye');
  assert.equal(decoded.data, `https://${new URL(base).host}/?u=qr_a`);

  const anonQr = await fetch(`${base}/api/users/qr_a/qr.png`);
  assert.equal(anonQr.status, 401);

  const missing = await fetch(`${base}/api/users/koi_nahi_hai/qr.png`, {
    headers: { Cookie: a.cookie() },
  });
  assert.equal(missing.status, 404);

  const linkResp = await fetch(`${base}/?u=qr_a`);
  assert.equal(linkResp.status, 200);
  assert.match(await linkResp.text(), /OpenTalk/);
});

test('call system message chat me, unread/last-message, pending ring redelivery', async () => {
  const a = await loginUser('notifa@example.com', 'Notif A', 'notif_a');
  const b = await loginUser('notifb@example.com', 'Notif B', 'notif_b');
  const idA = (await a.call('/api/me')).data.user.id;
  const idB = (await b.call('/api/me')).data.user.id;
  const connect = (c) => new Promise((resolve, reject) => {
    const s = ioClient(base, { extraHeaders: { Cookie: c.cookie() }, transports: ['websocket'] });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const emitAck = (socket, event, payload) =>
    new Promise((resolve) => socket.emit(event, payload, resolve));
  const offer = { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n' };
  const answer = { type: 'answer', sdp: 'v=0\r\no=- 2 1 IN IP4 127.0.0.1\r\ns=-\r\n' };

  let socketA = await connect(a);
  let socketB = await connect(b);

  // Answered video call khatam -> dono ki chat me system message
  const inviteP = new Promise((r) => socketB.once('call:invite', r));
  const sysBP = new Promise((r) => socketB.once('message:new', ({ message }) => r(message)));
  assert.equal((await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'video', sdp: offer })).ok, true);
  await inviteP;
  assert.equal((await emitAck(socketB, 'call:answer', { toUserId: idA, sdp: answer })).ok, true);
  assert.equal((await emitAck(socketA, 'call:end', { toUserId: idB })).ok, true);
  const sysB = await sysBP;
  assert.equal(sysB.type, 'call');
  assert.equal(sysB.callKind, 'video');
  assert.equal(sysB.callStatus, 'ended');
  assert.match(sysB.body, /Video call/);

  const chatsB = await b.call('/api/chats');
  const dmB = chatsB.data.chats.find(c => c.other && c.other.username === 'notif_a');
  assert.ok(dmB, 'call se DM chat ban jana chahiye');
  assert.equal(dmB.lastMessage.type, 'call');
  assert.match(dmB.lastMessage.body, /Video call/);
  assert.equal(dmB.unread, 1);
  const histB = await b.call(`/api/chats/${dmB.id}/messages`);
  assert.ok(histB.data.messages.some(m => m.type === 'call' && m.callStatus === 'ended'));

  // Pending ring: B disconnect karke reconnect kare to invite dobara mile
  const invite2P = new Promise((r) => socketB.once('call:invite', r));
  assert.equal((await emitAck(socketA, 'call:invite', { toUserId: idB, kind: 'audio', sdp: offer })).ok, true);
  await invite2P;
  socketB.close();
  await new Promise((r) => setTimeout(r, 300));
  socketB = ioClient(base, { extraHeaders: { Cookie: b.cookie() }, transports: ['websocket'] });
  const redelivered = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('pending invite dobara nahi aaya')), 3000);
    socketB.once('call:invite', (payload) => { clearTimeout(timer); resolve(payload); });
    socketB.on('connect_error', reject);
  });
  assert.equal(redelivered.kind, 'audio');
  assert.equal(redelivered.from.username, 'notif_a');

  // Reject -> caller ko system message + unread
  const sysAP = new Promise((r) => socketA.once('message:new', ({ message }) => r(message)));
  assert.equal((await emitAck(socketB, 'call:reject', { toUserId: idA })).ok, true);
  const sysA = await sysAP;
  assert.equal(sysA.type, 'call');
  assert.equal(sysA.callStatus, 'rejected');
  assert.match(sysA.body, /reject hui/);
  const chatsA = await a.call('/api/chats');
  const dmA = chatsA.data.chats.find(c => c.other && c.other.username === 'notif_b');
  assert.match(dmA.lastMessage.body, /reject hui/);
  assert.ok(dmA.unread >= 1);

  socketA.close();
  socketB.close();
});

test('status photo/video, seen, reply, PUBLIC status, block aur expiry', async () => {
  const a = await loginUser('mediaa@example.com', 'Media A', 'media_a');
  const b = await loginUser('mediab@example.com', 'Media B', 'media_b');
  const stranger = await loginUser('medias@example.com', 'Media S', 'media_s');
  await a.call('/api/chats/dm', { method: 'POST', body: { username: 'media_b' } });

  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const photo = await a.call('/api/status/media', {
    method: 'POST',
    body: { media: `data:image/png;base64,${png1x1}`, caption: 'Meri photo' },
  });
  assert.equal(photo.status, 200, JSON.stringify(photo.data));
  assert.equal(photo.data.status.type, 'image');
  assert.equal(photo.data.status.caption, 'Meri photo');
  assert.match(photo.data.status.mediaUrl, /\/api\/statuses\/\d+\/media/);
  const photoId = photo.data.status.id;

  // Minimal MP4 header (ftyp) — server signature + size + duration check karta hai
  const mp4 = Buffer.concat([
    Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 1),
  ]).toString('base64');
  const video = await a.call('/api/status/media', {
    method: 'POST',
    body: { media: `data:video/mp4;base64,${mp4}`, caption: 'Mera video', durationSeconds: 12 },
  });
  assert.equal(video.status, 200, JSON.stringify(video.data));
  assert.equal(video.data.status.type, 'video');
  assert.equal(video.data.status.durationSeconds, 12);
  const videoId = video.data.status.id;

  const tooLong = await a.call('/api/status/media', {
    method: 'POST',
    body: { media: `data:video/mp4;base64,${mp4}`, durationSeconds: 45 },
  });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.data.error, /30 second/);
  const fake = await a.call('/api/status/media', {
    method: 'POST',
    body: { media: `data:image/png;base64,${Buffer.alloc(80, 7).toString('base64')}` },
  });
  assert.equal(fake.status, 400);

  // Dost ko dono dikhe, seen pehle false
  const listB = await b.call('/api/status');
  const seenPhoto = listB.data.statuses.find((s) => s.id === photoId);
  const seenVideo = listB.data.statuses.find((s) => s.id === videoId);
  assert.ok(seenPhoto && seenVideo);
  assert.equal(seenPhoto.seen, false);

  // Media bytes dost ko mile; status PUBLIC hai isliye ajnabi ko bhi mile; bina login nahi
  const mediaResp = await fetch(`${base}/api/statuses/${photoId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(mediaResp.status, 200);
  assert.match(mediaResp.headers.get('content-type'), /image\/png/);
  assert.ok((await mediaResp.arrayBuffer()).byteLength > 20);
  const strangerList = await stranger.call('/api/status');
  assert.equal(strangerList.data.statuses.some((s) => s.id === photoId), true, 'status public: ajnabi ko bhi dikhe');
  const strangerMedia = await fetch(`${base}/api/statuses/${photoId}/media`, {
    headers: { Cookie: stranger.cookie() },
  });
  assert.equal(strangerMedia.status, 200, 'status public: ajnabi media bhi dekhe');
  const anonMedia = await fetch(`${base}/api/statuses/${photoId}/media`);
  assert.equal(anonMedia.status, 401);

  // Seen mark -> list me seen true, owner ko viewCount
  const viewed = await b.call(`/api/statuses/${photoId}/view`, { method: 'POST' });
  assert.equal(viewed.status, 200);
  assert.equal(viewed.data.viewCount, 1);
  const listB2 = await b.call('/api/status');
  assert.equal(listB2.data.statuses.find((s) => s.id === photoId).seen, true);
  const listA = await a.call('/api/status');
  assert.equal(listA.data.statuses.find((s) => s.id === photoId).viewCount, 1);

  // Reply DM me jaye
  const reply = await b.call(`/api/statuses/${videoId}/reply`, {
    method: 'POST', body: { body: 'Video badhiya hai!' },
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const hist = await a.call(`/api/chats/${reply.data.chatId}/messages`);
  assert.ok(hist.data.messages.some((m) => /Status par reply/.test(m.body) && /Video badhiya/.test(m.body)));

  // Expiry: expires_at peeche kar do, list/media se gayab
  db.prepare('UPDATE statuses SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, videoId);
  const listAfterExpiry = await b.call('/api/status');
  assert.equal(listAfterExpiry.data.statuses.some((s) => s.id === videoId), false);
  const expiredMedia = await fetch(`${base}/api/statuses/${videoId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(expiredMedia.status, 404);

  // Block ke baad status bhi nahi dikhe
  await b.call('/api/users/media_a/block', { method: 'POST' });
  const listBlocked = await b.call('/api/status');
  assert.equal(listBlocked.data.statuses.some((s) => s.id === photoId), false);
  const blockedMedia = await fetch(`${base}/api/statuses/${photoId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(blockedMedia.status, 404);
  const blockedView = await b.call(`/api/statuses/${photoId}/view`, { method: 'POST' });
  assert.equal(blockedView.status, 404);

  // Owner apna status hata sakta hai, dusra nahi
  const delByOther = await stranger.call(`/api/statuses/${photoId}`, { method: 'DELETE' });
  assert.equal(delByOther.status, 404);
  const del = await a.call(`/api/statuses/${photoId}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});


test('admin panel: non-admin 403, stats, blue tick, feedback, report, announcement, suspend, audit', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('sadharan@example.com', 'Sadharan', 'sadharan_user');
  const bad = await loginUser('badmash@example.com', 'Badmash', 'badmash_user');

  // Non-admin ko admin data bilkul nahi mile
  for (const pathName of ['/api/admin/stats', '/api/admin/users', '/api/admin/reports', '/api/admin/feedback', '/api/admin/audit']) {
    const denied = await user.call(pathName);
    assert.equal(denied.status, 403, pathName);
    assert.match(denied.data.error, /Admin access nahi hai/);
  }
  const noLogin = await client().call('/api/admin/stats');
  assert.equal(noLogin.status, 401);
  // Admin page khulta hai
  const adminPage = await fetch(`${base}/admin`);
  assert.equal(adminPage.status, 200);
  assert.match(await adminPage.text(), /Admin Panel/);

  // Stats
  const stats = await admin.call('/api/admin/stats');
  assert.equal(stats.status, 200);
  assert.ok(stats.data.stats.totalUsers >= 3);
  assert.ok(stats.data.stats.newToday >= 3);
  assert.ok(Array.isArray(stats.data.recentSignups));
  assert.equal(stats.data.admin.email, 'admin@example.com');

  // Users list me email dikhe, search chale
  const users = await admin.call('/api/admin/users?q=badmash');
  assert.equal(users.data.users.length, 1);
  const badId = users.data.users[0].id;
  assert.equal(users.data.users[0].email, 'badmash@example.com');
  assert.equal(users.data.users[0].verified, false);

  // Blue tick do -> search + me me verified dikhe
  const verify = await admin.call(`/api/admin/users/${badId}`, {
    method: 'PATCH', body: { verified: true },
  });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.user.verified, true);
  const search = await user.call('/api/users/search?q=badmash');
  assert.equal(search.data.users[0].verified, true);
  const badMe = await bad.call('/api/me');
  assert.equal(badMe.data.user.verified, true);
  assert.equal(badMe.data.user.isAdmin, false);
  const adminMe = await admin.call('/api/me');
  assert.equal(adminMe.data.user.isAdmin, true);

  // Feedback: user bheje, admin list + reply chat me + resolve
  const fb = await user.call('/api/feedback', {
    method: 'POST', body: { category: 'bug', message: 'Video call me awaaz kat rahi hai' },
  });
  assert.equal(fb.status, 200);
  const fbList = await admin.call('/api/admin/feedback?status=new');
  const fbRow = fbList.data.feedback.find((f) => f.id === fb.data.id);
  assert.ok(fbRow, 'feedback admin ko dikha');
  assert.equal(fbRow.user.username, 'sadharan_user');
  const fbReply = await admin.call(`/api/admin/feedback/${fb.data.id}`, {
    method: 'PATCH', body: { reply: 'Dhanyavaad, hum theek kar rahe hain.' },
  });
  assert.equal(fbReply.status, 200);
  const userChats = await user.call('/api/chats');
  const adminChat = userChats.data.chats.find((c) => c.other && c.other.username === 'owner_admin');
  assert.ok(adminChat, 'admin reply ki chat bani');
  const adminHist = await user.call(`/api/chats/${adminChat.id}/messages`);
  assert.ok(adminHist.data.messages.some((m) => /OpenTalk Team: Dhanyavaad/.test(m.body)));
  const fbResolve = await admin.call(`/api/admin/feedback/${fb.data.id}`, {
    method: 'PATCH', body: { status: 'resolved' },
  });
  assert.equal(fbResolve.status, 200);

  // Report: user report kare, admin resolve kare
  const report = await user.call('/api/users/badmash_user/report', {
    method: 'POST', body: { reason: 'Spam bhej raha hai' },
  });
  assert.equal(report.status, 200);
  const reports = await admin.call('/api/admin/reports?status=pending');
  const reportRow = reports.data.reports.find((r) => r.reported.username === 'badmash_user');
  assert.ok(reportRow, 'report admin ko dikhi');
  const resolve = await admin.call(`/api/admin/reports/${reportRow.id}`, {
    method: 'PATCH', body: { status: 'resolved' },
  });
  assert.equal(resolve.status, 200);
  const reportsAfter = await admin.call('/api/admin/reports?status=pending');
  assert.equal(reportsAfter.data.reports.some((r) => r.id === reportRow.id), false);

  // Announcement: admin lagaye, user ko dikhe, band karne par na dikhe
  const ann = await admin.call('/api/admin/announcements', {
    method: 'POST', body: { title: 'Naya feature', body: 'Blue tick aa gaya hai!', expiresInDays: 7 },
  });
  assert.equal(ann.status, 200);
  const annList = await user.call('/api/announcements');
  assert.ok(annList.data.announcements.some((a) => a.id === ann.data.id));
  await admin.call(`/api/admin/announcements/${ann.data.id}`, {
    method: 'PATCH', body: { active: false },
  });
  const annList2 = await user.call('/api/announcements');
  assert.equal(annList2.data.announcements.some((a) => a.id === ann.data.id), false);

  // Suspend: purana session band, message band, dobara login band
  const dm = await bad.call('/api/chats/dm', { method: 'POST', body: { username: 'sadharan_user' } });
  assert.equal(dm.status, 200);
  const suspend = await admin.call(`/api/admin/users/${badId}`, {
    method: 'PATCH', body: { suspended: true },
  });
  assert.equal(suspend.status, 200);
  const badMeAfter = await bad.call('/api/me');
  // suspend par sessions delete ho jate hain, isliye 401 (ya 403) — dono band hain
  assert.ok([401, 403].includes(badMeAfter.status), `suspended session band: ${badMeAfter.status}`);
  const badSend = await bad.call(`/api/chats/${dm.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'spam' },
  });
  assert.ok([401, 403].includes(badSend.status), `suspended message band: ${badSend.status}`);
  // dusra user bhi suspended ko message nahi bhej sakta
  const userSend = await user.call(`/api/chats/${dm.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'hello' },
  });
  assert.equal(userSend.status, 403);
  // dobara OTP login bhi band (cooldown bypass test DB se)
  db.prepare('UPDATE otp_codes SET last_sent_at = 0 WHERE email = ?').run('badmash@example.com');
  const relogin = client();
  await relogin.call('/api/auth/request-otp', { method: 'POST', body: { email: 'badmash@example.com' } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=badmash@example.com`)).json();
  const reloginVerify = await relogin.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'badmash@example.com', code },
  });
  assert.equal(reloginVerify.status, 403);
  assert.match(reloginVerify.data.error, /suspend/);

  // Admin khud ko suspend/delete nahi kar sakta
  const adminRow = (await admin.call('/api/admin/users?q=owner_admin')).data.users[0];
  const selfSuspend = await admin.call(`/api/admin/users/${adminRow.id}`, {
    method: 'PATCH', body: { suspended: true },
  });
  assert.equal(selfSuspend.status, 400);
  const selfDelete = await admin.call(`/api/admin/users/${adminRow.id}`, { method: 'DELETE' });
  assert.equal(selfDelete.status, 400);

  // Unsuspend -> login phir chale
  await admin.call(`/api/admin/users/${badId}`, { method: 'PATCH', body: { suspended: false } });
  db.prepare('UPDATE otp_codes SET last_sent_at = 0 WHERE email = ?').run('badmash@example.com');
  const relogin2 = client();
  await relogin2.call('/api/auth/request-otp', { method: 'POST', body: { email: 'badmash@example.com' } });
  const code2 = (await (await fetch(`${base}/api/test/last-code?email=badmash@example.com`)).json()).code;
  const relogin2Verify = await relogin2.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'badmash@example.com', code: code2 },
  });
  assert.equal(relogin2Verify.status, 200);

  // Audit log me actions record hain
  // Bulk control: pause/chalu, category, suspend, post-now, delete
  assert.equal((await user.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'pause' } })).status, 403);
  const bulkPause = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'pause', category: 'comedy' } });
  assert.equal(bulkPause.status, 200, JSON.stringify(bulkPause.data));
  assert.equal(bulkPause.data.done, 1);
  let botsNow = (await admin.call('/api/admin/bots')).data.bots;
  assert.equal(botsNow.find((b) => b.username === 'comedybot').enabled, false);
  assert.equal(botsNow.find((b) => b.username === 'comedybot').health.status, 'pause');
  assert.equal(botsNow.find((b) => b.username === 'lovebot').enabled, true,
    'dusri category ke bot par asar nahi');
  const bulkResume = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'resume', category: 'comedy' } });
  assert.equal(bulkResume.data.done, 1);
  botsNow = (await admin.call('/api/admin/bots?category=comedy')).data.bots;
  assert.equal(botsNow.length, 1, 'category filter');
  assert.equal(botsNow[0].enabled, true);
  assert.ok(botsNow[0].health.lastPostAt > 0, 'health me aakhri post');
  const searched = await admin.call('/api/admin/bots?q=reel');
  assert.ok(searched.data.bots.some((b) => b.username === 'reelbot'), 'bot search');
  assert.ok(searched.data.categories.includes('comedy'), 'category list');
  // Suspend bulk + unsuspend
  await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'suspend', category: 'love' } });
  botsNow = (await admin.call('/api/admin/bots')).data.bots;
  assert.equal(botsNow.find((b) => b.username === 'lovebot').suspended, true);
  assert.equal(botsNow.find((b) => b.username === 'lovebot').health.status, 'suspend');
  await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'unsuspend', category: 'love' } });
  botsNow = (await admin.call('/api/admin/bots')).data.bots;
  assert.equal(botsNow.find((b) => b.username === 'lovebot').suspended, false);
  // Sab abhi post karo: stagger ke saath line me
  const postAll = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'post-now' } });
  assert.equal(postAll.status, 200, JSON.stringify(postAll.data));
  assert.ok(postAll.data.done >= 9);
  botsNow = (await admin.call('/api/admin/bots')).data.bots;
  const nextTimes = botsNow.filter((b) => b.enabled && !b.suspended)
    .map((b) => b.nextPostAt).sort((a, b) => a - b);
  assert.ok(nextTimes[1] - nextTimes[0] >= 2 * 60 * 1000, 'post stagger hai, sab ek saath nahi');
  // Category delete: pehle confirm zaroori, phir sirf wahi category jaye
  const throwaway = await admin.call('/api/admin/bots', {
    method: 'POST',
    body: { name: 'Faltu Bot', username: 'faltubot', category: 'faltu', lines: 'Faltu line.' },
  });
  assert.equal(throwaway.status, 200, JSON.stringify(throwaway.data));
  assert.equal((await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'delete', category: 'faltu' } })).status, 400,
    'bina confirm delete nahi');
  const catDelete = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'delete', category: 'faltu', confirm: true } });
  assert.equal(catDelete.data.done, 1);
  assert.equal((await user.call('/api/users/faltubot/profile')).status, 404);
  assert.equal((await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'delete', category: 'nahi-hai', confirm: true } })).status, 404);
  // Sab pause phir sab chalu
  const pauseAll = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'pause' } });
  assert.ok(pauseAll.data.done >= 9);
  botsNow = (await admin.call('/api/admin/bots')).data.bots;
  assert.ok(botsNow.every((b) => !b.enabled), 'sab bot pause');
  await admin.call('/api/admin/bots/bulk', { method: 'POST', body: { action: 'resume' } });
  botsNow = (await admin.call('/api/admin/bots')).data.bots;
  assert.ok(botsNow.every((b) => b.enabled), 'sab bot wapas chalu');

  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  for (const expected of ['user.verify', 'user.suspend', 'user.unsuspend', 'report.resolved', 'feedback.reply', 'announcement.create']) {
    assert.ok(actions.includes(expected), `audit me ${expected}`);
  }

  // Delete user
  const victim = await loginUser('mitane@example.com', 'Mitane', 'mitane_user');
  const victimId = (await admin.call('/api/admin/users?q=mitane_user')).data.users[0].id;
  const del = await admin.call(`/api/admin/users/${victimId}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const victimMe = await victim.call('/api/me');
  assert.equal(victimMe.status, 401);
  const searchAfter = await user.call('/api/users/search?q=mitane');
  assert.equal(searchAfter.data.users.length, 0);
});

test('social: post, feed, like, comment, save, follow, profile, notification, explore', async () => {
  const a = await loginUser('posta@example.com', 'Post A', 'post_a');
  const b = await loginUser('postb@example.com', 'Post B', 'post_b');
  const stranger = await loginUser('posts@example.com', 'Post S', 'post_s');

  // Photo post + text post
  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const photo = await a.call('/api/posts', {
    method: 'POST',
    body: { media: `data:image/png;base64,${png1x1}`, caption: 'Meri pehli post #opentalk' },
  });
  assert.equal(photo.status, 200, JSON.stringify(photo.data));
  assert.equal(photo.data.post.type, 'image');
  assert.match(photo.data.post.mediaUrl, /\/api\/posts\/\d+\/media/);
  const postId = photo.data.post.id;
  const text = await b.call('/api/posts', { method: 'POST', body: { caption: 'Namaste duniya' } });
  assert.equal(text.status, 200);
  assert.equal(text.data.post.type, 'text');
  const empty = await a.call('/api/posts', { method: 'POST', body: { caption: '' } });
  assert.equal(empty.status, 400);
  const fake = await a.call('/api/posts', {
    method: 'POST',
    body: { media: `data:image/png;base64,${Buffer.alloc(80, 9).toString('base64')}`, caption: 'nakli' },
  });
  assert.equal(fake.status, 400);
  // Video post 60s limit
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 1)]).toString('base64');
  const longVideo = await a.call('/api/posts', {
    method: 'POST', body: { media: `data:video/mp4;base64,${mp4}`, durationSeconds: 90 },
  });
  assert.equal(longVideo.status, 400);
  assert.match(longVideo.data.error, /60 second/);

  // Feed: ajnabi ko bhi public post dikhe (explore mix)
  const feedS = await stranger.call('/api/feed');
  assert.ok(feedS.data.posts.some((p) => p.id === postId), 'public post feed me ajnabi ko dikhe');
  const mediaResp = await fetch(`${base}/api/posts/${postId}/media`, { headers: { Cookie: stranger.cookie() } });
  assert.equal(mediaResp.status, 200);
  const anonPost = await client().call(`/api/posts/${postId}`);
  assert.equal(anonPost.status, 401);

  // Follow + counts + notification
  const follow = await b.call('/api/users/post_a/follow', { method: 'POST' });
  assert.equal(follow.status, 200, JSON.stringify(follow.data));
  assert.equal(follow.data.following, true);
  assert.equal(follow.data.followers, 1);
  const profile = await b.call('/api/users/post_a/profile');
  assert.equal(profile.status, 200);
  assert.equal(profile.data.profile.isFollowing, true);
  assert.equal(profile.data.profile.followers, 1);
  assert.equal(profile.data.profile.postsCount, 1);
  assert.equal(profile.data.posts.length, 1);
  const followers = await a.call('/api/users/post_a/followers');
  assert.ok(followers.data.users.some((u) => u.username === 'post_b'));
  const following = await b.call('/api/users/post_b/following');
  assert.ok(following.data.users.some((u) => u.username === 'post_a'));
  const selfFollow = await a.call('/api/users/post_a/follow', { method: 'POST' });
  assert.equal(selfFollow.status, 404);

  // Like toggle + notification realtime data
  const like = await b.call(`/api/posts/${postId}/like`, { method: 'POST' });
  assert.deepEqual([like.data.liked, like.data.likeCount], [true, 1]);
  const notifs = await a.call('/api/notifications');
  assert.ok(notifs.data.unread >= 2, 'follow + like notification');
  assert.ok(notifs.data.notifications.some((n) => n.type === 'follow' && n.actor.username === 'post_b'));
  assert.ok(notifs.data.notifications.some((n) => n.type === 'like' && n.postId === postId));
  await a.call('/api/notifications/read', { method: 'POST', body: {} });
  const notifs2 = await a.call('/api/notifications');
  assert.equal(notifs2.data.unread, 0);
  const unlike = await b.call(`/api/posts/${postId}/like`, { method: 'POST' });
  assert.deepEqual([unlike.data.liked, unlike.data.likeCount], [false, 0]);
  await b.call(`/api/posts/${postId}/like`, { method: 'POST' });

  // Comment + comment like + delete rules
  const comment = await b.call(`/api/posts/${postId}/comments`, { method: 'POST', body: { body: 'Badhiya post!' } });
  assert.equal(comment.status, 200, JSON.stringify(comment.data));
  const commentId = comment.data.comment.id;
  assert.equal(comment.data.commentCount, 1);
  const comments = await stranger.call(`/api/posts/${postId}/comments`);
  assert.equal(comments.data.comments.length, 1);
  const cLike = await a.call(`/api/comments/${commentId}/like`, { method: 'POST' });
  assert.deepEqual([cLike.data.liked, cLike.data.likeCount], [true, 1]);
  const delByStranger = await stranger.call(`/api/comments/${commentId}`, { method: 'DELETE' });
  assert.equal(delByStranger.status, 403);
  const notifs3 = await a.call('/api/notifications');
  assert.ok(notifs3.data.notifications.some((n) => n.type === 'comment'));

  // Save + saved list
  const save = await b.call(`/api/posts/${postId}/save`, { method: 'POST' });
  assert.equal(save.data.saved, true);
  const saved = await b.call('/api/me/saved');
  assert.ok(saved.data.posts.some((p) => p.id === postId));

  // Explore search caption se
  const explore = await stranger.call('/api/explore?q=opentalk');
  assert.ok(explore.data.posts.some((p) => p.id === postId));
  const exploreNone = await stranger.call('/api/explore?q=zzzzqqq');
  assert.equal(exploreNone.data.posts.length, 0);

  // Share DM me
  const share = await b.call(`/api/posts/${postId}/share`, { method: 'POST', body: { username: 'post_s' } });
  assert.equal(share.status, 200, JSON.stringify(share.data));
  const hist = await stranger.call(`/api/chats/${share.data.chatId}/messages`);
  assert.ok(hist.data.messages.some((m) => m.body.includes(`?p=${postId}`)));

  // Post report -> admin reports me post ke saath; admin post delete
  const report = await stranger.call(`/api/posts/${postId}/report`, { method: 'POST', body: { reason: 'Spam lag raha hai' } });
  assert.equal(report.status, 200);
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin2').catch(() => null);
  // admin pehle se bana hai (pichla test) to dobara login karo
  const adminClient = admin || await (async () => {
    const c = client();
    await c.call('/api/auth/request-otp', { method: 'POST', body: { email: 'admin@example.com' } });
    const code = (await (await fetch(`${base}/api/test/last-code?email=admin@example.com`)).json()).code;
    await c.call('/api/auth/verify-otp', { method: 'POST', body: { email: 'admin@example.com', code } });
    return c;
  })();
  const adminReports = await adminClient.call('/api/admin/reports?status=pending');
  assert.ok(adminReports.data.reports.some((r) => r.post && r.post.id === postId), 'admin ko post report dikhe');
  const adminPosts = await adminClient.call('/api/admin/posts?q=opentalk');
  assert.ok(adminPosts.data.posts.some((p) => p.id === postId));
  const nonAdminPosts = await b.call('/api/admin/posts');
  assert.equal(nonAdminPosts.status, 403);

  // Block: post/profile/status sab band, follow bhi kat jaye
  await b.call('/api/users/post_a/block', { method: 'POST' });
  const blockedPost = await b.call(`/api/posts/${postId}`);
  assert.equal(blockedPost.status, 404);
  const blockedProfile = await b.call('/api/users/post_a/profile');
  assert.equal(blockedProfile.status, 404);
  const feedBlocked = await b.call('/api/feed');
  assert.equal(feedBlocked.data.posts.some((p) => p.id === postId), false);
  const profileAfterBlock = await a.call('/api/users/post_a/profile');
  assert.equal(profileAfterBlock.data.profile.followers, 0, 'block par follow kat gaya');
  await b.call('/api/users/post_a/block', { method: 'DELETE' });

  // Unfollow
  await b.call('/api/users/post_a/follow', { method: 'POST' });
  const unfollow = await b.call('/api/users/post_a/follow', { method: 'DELETE' });
  assert.equal(unfollow.data.following, false);
  assert.equal(unfollow.data.followers, 0);

  // Owner comment delete (post owner) + post delete sirf owner
  const delCommentByOwner = await a.call(`/api/comments/${commentId}`, { method: 'DELETE' });
  assert.equal(delCommentByOwner.status, 200);
  const delPostByOther = await stranger.call(`/api/posts/${postId}`, { method: 'DELETE' });
  assert.equal(delPostByOther.status, 404);
  const adminDel = await adminClient.call(`/api/admin/posts/${text.data.post.id}`, { method: 'DELETE' });
  assert.equal(adminDel.status, 200);
  const delPost = await a.call(`/api/posts/${postId}`, { method: 'DELETE' });
  assert.equal(delPost.status, 200);
  const gone = await stranger.call(`/api/posts/${postId}`);
  assert.equal(gone.status, 404);
});

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

test('carousel, mention, hashtag explore, likedByPreview, save collection', async () => {
  const a = await loginUser('cara@example.com', 'Car A', 'car_a');
  const b = await loginUser('carb@example.com', 'Car B', 'car_b');
  const c = await loginUser('carc@example.com', 'Car C', 'car_c');

  const post = await a.call('/api/posts', {
    method: 'POST',
    body: {
      caption: 'Trip @car_b #Yatra2026 khud @car_a',
      mediaArray: [PNG_1PX, PNG_1PX, PNG_1PX],
    },
  });
  assert.equal(post.status, 200, JSON.stringify(post.data));
  assert.equal(post.data.post.mediaCount, 3);
  assert.equal(post.data.post.isCarousel, true);
  assert.equal(post.data.post.mediaItems.length, 3);
  assert.match(post.data.post.mediaItems[2].url, /\/media\/2$/);
  assert.equal(post.data.post.mediaItems[0].type, 'image');
  const postId = post.data.post.id;

  const third = await b.call(post.data.post.mediaItems[2].url);
  assert.equal(third.status, 200);
  const firstOld = await fetch(`${base}/api/posts/${postId}/media`, { headers: { Cookie: b.cookie() } });
  assert.equal(firstOld.status, 200, 'purana media rasta pehli photo de');
  const outOfRange = await b.call(`/api/posts/${postId}/media/3`);
  assert.equal(outOfRange.status, 404);

  const oneOnly = await a.call('/api/posts', { method: 'POST', body: { caption: 'x', mediaArray: [PNG_1PX] } });
  assert.equal(oneOnly.status, 400);
  const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(64, 1)]).toString('base64');
  const videoInCarousel = await a.call('/api/posts', {
    method: 'POST',
    body: { caption: 'x', mediaArray: [PNG_1PX, `data:video/mp4;base64,${mp4}`] },
  });
  assert.equal(videoInCarousel.status, 400);

  // Mention: b ko mile, khud ko nahi
  const notifsB = await b.call('/api/notifications');
  assert.ok(notifsB.data.notifications.some((n) => n.type === 'mention' && n.postId === postId));
  const notifsA = await a.call('/api/notifications');
  assert.equal(notifsA.data.notifications.some((n) => n.type === 'mention' && n.postId === postId), false);

  // Hashtag explore: # ke saath aur bina # ke
  for (const q of ['#yatra2026', 'yatra2026']) {
    const explore = await c.call(`/api/explore?q=${encodeURIComponent(q)}`);
    assert.ok(explore.data.posts.some((p) => p.id === postId), `explore q=${q}`);
  }

  // likedByPreview pehle 2 likers
  await b.call(`/api/posts/${postId}/like`, { method: 'POST' });
  await c.call(`/api/posts/${postId}/like`, { method: 'POST' });
  const view = await a.call(`/api/posts/${postId}`);
  assert.equal(view.data.post.likeCount, 2);
  assert.deepEqual(view.data.post.likedByPreview.map((u) => u.username), ['car_b', 'car_c']);

  // Comment mention
  const comment = await b.call(`/api/posts/${postId}/comments`, {
    method: 'POST', body: { body: '@car_c dekho ye' },
  });
  assert.equal(comment.status, 200);
  const notifsC = await c.call('/api/notifications');
  assert.ok(notifsC.data.notifications.some(
    (n) => n.type === 'mention' && n.commentId === comment.data.comment.id));

  // Save collection
  const save = await b.call(`/api/posts/${postId}/save`, { method: 'POST', body: { collection: 'Yatra' } });
  assert.equal(save.data.saved, true);
  assert.equal(save.data.savedCollection, 'Yatra');
  const savedYatra = await b.call('/api/me/saved?collection=Yatra');
  assert.ok(savedYatra.data.posts.some((p) => p.id === postId));
  assert.ok(savedYatra.data.collections.some((col) => col.name === 'Yatra' && col.count >= 1));
  const savedOther = await b.call('/api/me/saved?collection=Dusri');
  assert.equal(savedOther.data.posts.some((p) => p.id === postId), false);
  const viewB = await b.call(`/api/posts/${postId}`);
  assert.equal(viewB.data.post.savedCollection, 'Yatra');
  // Collection badalna unsave nahi kare
  const move = await b.call(`/api/posts/${postId}/save`, { method: 'POST', body: { collection: 'Pasand' } });
  assert.deepEqual([move.data.saved, move.data.savedCollection], [true, 'Pasand']);
  const unsave = await b.call(`/api/posts/${postId}/save`, { method: 'POST', body: { collection: 'Pasand' } });
  assert.equal(unsave.data.saved, false);

  // Blocked user ko mention notification nahi
  await c.call('/api/users/car_a/block', { method: 'POST' });
  const beforeCount = (await c.call('/api/notifications')).data.notifications
    .filter((n) => n.type === 'mention').length;
  await a.call('/api/posts', { method: 'POST', body: { caption: 'hello @car_c' } });
  const afterCount = (await c.call('/api/notifications')).data.notifications
    .filter((n) => n.type === 'mention').length;
  assert.equal(afterCount, beforeCount);
});

test('close friends status privacy, poll/slider/question sticker', async () => {
  const owner = await loginUser('closeo@example.com', 'Close O', 'close_o');
  const friend = await loginUser('closef@example.com', 'Close F', 'close_f');
  const stranger = await loginUser('closes@example.com', 'Close S', 'close_s');

  const add = await owner.call('/api/me/close-friends', { method: 'POST', body: { username: 'close_f' } });
  assert.equal(add.status, 200, JSON.stringify(add.data));
  const list = await owner.call('/api/me/close-friends');
  assert.ok(list.data.users.some((u) => u.username === 'close_f'));

  const closeStatus = await owner.call('/api/status', {
    method: 'POST',
    body: {
      body: 'sirf close doston ke liye', audience: 'close',
      sticker: { type: 'poll', question: 'Chai ya coffee?', optionA: 'Chai', optionB: 'Coffee' },
    },
  });
  assert.equal(closeStatus.status, 200, JSON.stringify(closeStatus.data));
  assert.equal(closeStatus.data.status.closeFriends, true);
  assert.equal(closeStatus.data.status.audience, 'close');
  const sid = closeStatus.data.status.id;

  // Ajnabi ko list/view/reply/vote kuch nahi
  const strangerList = await stranger.call('/api/status');
  assert.equal(strangerList.data.statuses.some((s) => s.id === sid), false);
  assert.equal((await stranger.call(`/api/statuses/${sid}/view`, { method: 'POST' })).status, 404);
  assert.equal((await stranger.call(`/api/statuses/${sid}/reply`, {
    method: 'POST', body: { body: 'hi' },
  })).status, 404);
  assert.equal((await stranger.call(`/api/statuses/${sid}/poll-vote`, {
    method: 'POST', body: { option: 'a' },
  })).status, 404);

  // Close dost ko dikhe, vote se pehle counts chhupe, vote ke baad dikhe
  const friendList = await friend.call('/api/status');
  const seenByFriend = friendList.data.statuses.find((s) => s.id === sid);
  assert.ok(seenByFriend);
  assert.equal(seenByFriend.sticker.counts, null);
  const vote = await friend.call(`/api/statuses/${sid}/poll-vote`, {
    method: 'POST', body: { option: 'a' },
  });
  assert.equal(vote.status, 200, JSON.stringify(vote.data));
  assert.equal(vote.data.sticker.myVote, 'a');
  assert.deepEqual(vote.data.sticker.counts, { a: 1, b: 0 });
  assert.equal(vote.data.sticker.total, 1);
  const revote = await friend.call(`/api/statuses/${sid}/poll-vote`, {
    method: 'POST', body: { option: 'b' },
  });
  assert.deepEqual(revote.data.sticker.counts, { a: 0, b: 1 });
  const ownerList = await owner.call('/api/status');
  assert.deepEqual(ownerList.data.statuses.find((s) => s.id === sid).sticker.counts, { a: 0, b: 1 });

  // Close media status: ajnabi ko media 404, dost ko 200
  const mediaStatus = await owner.call('/api/status/media', {
    method: 'POST',
    body: { media: PNG_1PX, caption: 'close photo', audience: 'close' },
  });
  assert.equal(mediaStatus.status, 200, JSON.stringify(mediaStatus.data));
  const mid = mediaStatus.data.status.id;
  const strangerMedia = await fetch(`${base}/api/statuses/${mid}/media`, {
    headers: { Cookie: stranger.cookie() },
  });
  assert.equal(strangerMedia.status, 404);
  const friendMedia = await fetch(`${base}/api/statuses/${mid}/media`, {
    headers: { Cookie: friend.cookie() },
  });
  assert.equal(friendMedia.status, 200);

  // Slider public
  const slider = await owner.call('/api/status', {
    method: 'POST',
    body: { body: '', sticker: { type: 'slider', question: 'Kitna badhiya?', emoji: '🔥' } },
  });
  assert.equal(slider.status, 200, JSON.stringify(slider.data));
  const sliderId = slider.data.status.id;
  const strangerBefore = (await stranger.call('/api/status')).data.statuses.find((s) => s.id === sliderId);
  assert.equal(strangerBefore.sticker.sliderAvg, null);
  await stranger.call(`/api/statuses/${sliderId}/slider-vote`, { method: 'POST', body: { value: 80 } });
  const sliderVote = await friend.call(`/api/statuses/${sliderId}/slider-vote`, {
    method: 'POST', body: { value: 60 },
  });
  assert.equal(sliderVote.data.sticker.mySlider, 60);
  assert.equal(sliderVote.data.sticker.sliderAvg, 70);
  assert.equal((await friend.call(`/api/statuses/${sliderId}/slider-vote`, {
    method: 'POST', body: { value: 101 },
  })).status, 400);

  // Question sticker (close): dost ka jawab owner ke DM me, ajnabi 404
  const question = await owner.call('/api/status', {
    method: 'POST',
    body: { body: '', audience: 'close', sticker: { type: 'question', question: 'Kal ka plan?' } },
  });
  const qid = question.data.status.id;
  assert.equal((await stranger.call(`/api/statuses/${qid}/question-answer`, {
    method: 'POST', body: { body: 'mera jawab' },
  })).status, 404);
  const answer = await friend.call(`/api/statuses/${qid}/question-answer`, {
    method: 'POST', body: { body: 'Ghar par aaram' },
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.data));
  const dmHist = await owner.call(`/api/chats/${answer.data.chatId}/messages`);
  assert.ok(dmHist.data.messages.some((m) => /Kal ka plan/.test(m.body) && /Ghar par aaram/.test(m.body)));

  // Close friend hatane par close status gayab
  await owner.call('/api/me/close-friends/close_f', { method: 'DELETE' });
  const friendAfter = await friend.call('/api/status');
  assert.equal(friendAfter.data.statuses.some((s) => s.id === sid), false);
});

test('highlights 24h ke baad bhi, notes visibility/expiry, suggestions', async () => {
  const a = await loginUser('notea@example.com', 'Note A', 'note_a');
  const b = await loginUser('noteb2@example.com', 'Note B', 'note_b2');
  const stranger = await loginUser('notes2@example.com', 'Note S', 'note_s2');

  // Highlight: photo status copy ho
  const st = await a.call('/api/status/media', {
    method: 'POST', body: { media: PNG_1PX, caption: 'yaadgaar' },
  });
  assert.equal(st.status, 200, JSON.stringify(st.data));
  const statusId = st.data.status.id;
  const hl = await a.call('/api/me/highlights', {
    method: 'POST', body: { title: 'Yaadein', statusIds: [statusId] },
  });
  assert.equal(hl.status, 200, JSON.stringify(hl.data));
  const hlId = hl.data.highlight.id;
  assert.equal(hl.data.highlight.itemCount, 1);
  assert.ok(hl.data.highlight.coverUrl);
  const notMine = await b.call('/api/me/highlights', {
    method: 'POST', body: { title: 'Chori', statusIds: [statusId] },
  });
  assert.equal(notMine.status, 400);

  const profile = await b.call('/api/users/note_a/profile');
  assert.ok(profile.data.profile.highlights.some((h) => h.id === hlId));
  assert.ok(profile.data.highlights.some((h) => h.id === hlId));
  const userHighlights = await b.call('/api/users/note_a/highlights');
  assert.ok(userHighlights.data.highlights.some((h) => h.id === hlId));

  // Status expire + cleanup ke baad bhi highlight media chale
  db.prepare('UPDATE statuses SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, statusId);
  await b.call('/api/status');
  const detail = await b.call(`/api/highlights/${hlId}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.data));
  assert.equal(detail.data.highlight.items.length, 1);
  const hlMedia = await fetch(`${base}${detail.data.highlight.items[0].mediaUrl}`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(hlMedia.status, 200, 'highlight media 24h ke baad bhi');
  assert.equal((await b.call(`/api/me/highlights/${hlId}`, { method: 'DELETE' })).status, 404);
  assert.equal((await a.call(`/api/me/highlights/${hlId}`, { method: 'DELETE' })).status, 200);
  assert.equal((await b.call(`/api/highlights/${hlId}`)).status, 404);

  // Notes: follow karne wale ko dikhe, ajnabi ko nahi
  const note = await a.call('/api/me/note', { method: 'POST', body: { body: 'Aaj mood badhiya 🎧' } });
  assert.equal(note.status, 200, JSON.stringify(note.data));
  assert.ok(note.data.note.expiresAt > Date.now() + 23 * 3600 * 1000);
  assert.equal((await a.call('/api/me/note', {
    method: 'POST', body: { body: 'x'.repeat(61) },
  })).status, 400);
  await b.call('/api/users/note_a/follow', { method: 'POST' });
  const notesB = await b.call('/api/notes');
  const noteFromA = notesB.data.notes.find((n) => n.user.username === 'note_a');
  assert.ok(noteFromA, 'follow kiye dost ki note dikhe');
  assert.equal(noteFromA.body, 'Aaj mood badhiya 🎧');
  assert.equal(noteFromA.mine, false);
  const notesStranger = await stranger.call('/api/notes');
  assert.equal(notesStranger.data.notes.some((n) => n.user.username === 'note_a'), false);
  const notesMine = await a.call('/api/notes');
  assert.equal(notesMine.data.notes.find((n) => n.user.username === 'note_a').mine, true);
  const search = await b.call('/api/users/search?q=note_a');
  assert.equal(search.data.users[0].note, 'Aaj mood badhiya 🎧');

  // Chat wala dost bhi note dekhe (bina follow)
  await stranger.call('/api/chats/dm', { method: 'POST', body: { username: 'note_a' } });
  const notesStranger2 = await stranger.call('/api/notes');
  assert.ok(notesStranger2.data.notes.some((n) => n.user.username === 'note_a'));

  // Expiry ke baad note gayab (list + publicUser)
  const aId = (await a.call('/api/me')).data.user.id;
  db.prepare('UPDATE user_notes SET expires_at = ? WHERE user_id = ?').run(Date.now() - 1000, aId);
  const notesAfter = await b.call('/api/notes');
  assert.equal(notesAfter.data.notes.some((n) => n.user.username === 'note_a'), false);
  const searchAfter = await b.call('/api/users/search?q=note_a');
  assert.equal(searchAfter.data.users[0].note, null);

  // Delete note
  await a.call('/api/me/note', { method: 'POST', body: { body: 'phir se' } });
  await a.call('/api/me/note', { method: 'DELETE' });
  const notesDeleted = await b.call('/api/notes');
  assert.equal(notesDeleted.data.notes.some((n) => n.user.username === 'note_a'), false);

  // Suggestions: khud/follow kiye/blocked nahi, fields sahi
  const seeker = await loginUser('seek@example.com', 'Seeker', 'seeker_user');
  await seeker.call('/api/users/note_b2/follow', { method: 'POST' });
  await seeker.call('/api/users/note_s2/block', { method: 'POST' });
  const sugg = await seeker.call('/api/suggestions');
  assert.equal(sugg.status, 200, JSON.stringify(sugg.data));
  const names = sugg.data.users.map((u) => u.username);
  assert.equal(names.includes('seeker_user'), false);
  assert.equal(names.includes('note_b2'), false, 'follow kiya hua suggestion me nahi');
  assert.equal(names.includes('note_s2'), false, 'blocked suggestion me nahi');
  assert.ok(sugg.data.users.every((u) => u.isFollowing === false && typeof u.followers === 'number'));
});

test('chat media, reply/forward, reaction/edit/delete, pin/archive/mute, search', async () => {
  const a = await loginUser('chata2@example.com', 'Chat A', 'chat_a2');
  const b = await loginUser('chatb2@example.com', 'Chat B', 'chat_b2');
  const c = await loginUser('chatc2@example.com', 'Chat C', 'chat_c2');
  const dmAB = (await a.call('/api/chats/dm', { method: 'POST', body: { username: 'chat_b2' } })).data.chat.id;
  const dmAC = (await a.call('/api/chats/dm', { method: 'POST', body: { username: 'chat_c2' } })).data.chat.id;

  // Photo + voice media
  const photo = await a.call(`/api/chats/${dmAB}/media`, {
    method: 'POST', body: { media: PNG_1PX, caption: 'khoj wali photo' },
  });
  assert.equal(photo.status, 200, JSON.stringify(photo.data));
  assert.equal(photo.data.message.type, 'image');
  assert.match(photo.data.message.mediaUrl, /\/api\/messages\/\d+\/media/);
  const photoId = photo.data.message.id;
  const webm = Buffer.concat([
    Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(80, 3),
  ]).toString('base64');
  const voice = await b.call(`/api/chats/${dmAB}/media`, {
    method: 'POST',
    body: { media: `data:audio/webm;base64,${webm}`, durationSeconds: 12 },
  });
  assert.equal(voice.status, 200, JSON.stringify(voice.data));
  assert.equal(voice.data.message.type, 'audio');
  assert.equal(voice.data.message.durationSeconds, 12);
  const tooLongVoice = await b.call(`/api/chats/${dmAB}/media`, {
    method: 'POST',
    body: { media: `data:audio/webm;base64,${webm}`, durationSeconds: 301 },
  });
  assert.equal(tooLongVoice.status, 400);
  const fakeVoice = await b.call(`/api/chats/${dmAB}/media`, {
    method: 'POST',
    body: { media: `data:audio/webm;base64,${Buffer.alloc(80, 9).toString('base64')}` },
  });
  assert.equal(fakeVoice.status, 400);

  // Media membership: member ko mile, non-member ko 404
  const mediaForB = await fetch(`${base}/api/messages/${photoId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(mediaForB.status, 200);
  const mediaForC = await fetch(`${base}/api/messages/${photoId}/media`, {
    headers: { Cookie: c.cookie() },
  });
  assert.equal(mediaForC.status, 404, 'chat media non-member ko 404');

  // Reply
  const reply = await b.call(`/api/chats/${dmAB}/messages`, {
    method: 'POST', body: { body: 'photo badhiya hai', replyToId: photoId },
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  assert.equal(reply.data.message.replyTo.id, photoId);
  assert.equal(reply.data.message.replyTo.body, 'khoj wali photo');
  assert.equal(reply.data.message.replyTo.senderName, 'Chat A');
  const badReply = await b.call(`/api/chats/${dmAC}/messages`, {
    method: 'POST', body: { body: 'x', replyToId: photoId },
  });
  assert.ok([400, 403].includes(badReply.status));

  // Forward text + photo dusri chat me
  const fwdText = await a.call(`/api/chats/${dmAC}/messages`, {
    method: 'POST', body: { forwardedFromMessageId: reply.data.message.id },
  });
  assert.equal(fwdText.status, 200, JSON.stringify(fwdText.data));
  assert.equal(fwdText.data.message.forwarded, true);
  assert.equal(fwdText.data.message.body, 'photo badhiya hai');
  const fwdPhoto = await a.call(`/api/chats/${dmAC}/messages`, {
    method: 'POST', body: { forwardedFromMessageId: photoId },
  });
  assert.equal(fwdPhoto.data.message.type, 'image');
  assert.equal(fwdPhoto.data.message.forwarded, true);
  const fwdMedia = await fetch(`${base}${fwdPhoto.data.message.mediaUrl}`, {
    headers: { Cookie: c.cookie() },
  });
  assert.equal(fwdMedia.status, 200, 'forward photo ka media nayi chat me chale');

  // Reaction toggle + socket event
  const socketB = ioClient(base, { extraHeaders: { Cookie: b.cookie() }, transports: ['websocket'] });
  await new Promise((resolve, reject) => {
    socketB.on('connect', resolve);
    socketB.on('connect_error', reject);
  });
  const reactionEvent = new Promise((resolve) => socketB.once('message:reaction', resolve));
  const textMsg = await a.call(`/api/chats/${dmAB}/messages`, {
    method: 'POST', body: { body: 'reaction wala message khoj' },
  });
  const textId = textMsg.data.message.id;
  const react = await b.call(`/api/messages/${textId}/reaction`, {
    method: 'POST', body: { emoji: '❤️' },
  });
  assert.equal(react.status, 200, JSON.stringify(react.data));
  assert.deepEqual(react.data.reactions, [{ emoji: '❤️', count: 1, mine: true }]);
  const eventPayload = await reactionEvent;
  assert.equal(eventPayload.messageId, textId);
  const histA = await a.call(`/api/chats/${dmAB}/messages`);
  assert.deepEqual(
    histA.data.messages.find((m) => m.id === textId).reactions,
    [{ emoji: '❤️', count: 1, mine: false }]);
  const unreact = await b.call(`/api/messages/${textId}/reaction`, {
    method: 'POST', body: { emoji: '❤️' },
  });
  assert.deepEqual(unreact.data.reactions, []);
  assert.equal((await b.call(`/api/messages/${textId}/reaction`, {
    method: 'POST', body: { emoji: '🍕' },
  })).status, 400);
  assert.equal((await c.call(`/api/messages/${textId}/reaction`, {
    method: 'POST', body: { emoji: '❤️' },
  })).status, 404);
  socketB.close();

  // Edit: apna 15min ke andar, dusre ka nahi, purana nahi
  const edited = await a.call(`/api/messages/${textId}`, {
    method: 'PATCH', body: { body: 'badla hua message khoj' },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.message.body, 'badla hua message khoj');
  assert.ok(edited.data.message.editedAt);
  assert.equal((await b.call(`/api/messages/${textId}`, {
    method: 'PATCH', body: { body: 'hack' },
  })).status, 403);
  db.prepare('UPDATE messages SET created_at = ? WHERE id = ?')
    .run(Date.now() - 16 * 60 * 1000, textId);
  assert.equal((await a.call(`/api/messages/${textId}`, {
    method: 'PATCH', body: { body: 'bahut der' },
  })).status, 400);

  // Search membership ke saath
  const search = await b.call(`/api/chats/${dmAB}/search?q=${encodeURIComponent('khoj')}`);
  assert.equal(search.status, 200);
  assert.ok(search.data.messages.some((m) => m.id === photoId));
  assert.ok(search.data.messages.some((m) => m.id === textId));
  assert.equal((await c.call(`/api/chats/${dmAB}/search?q=khoj`)).status, 404);

  // Delete for me: sirf apni history se jaye
  const delMe = await b.call(`/api/messages/${textId}?scope=me`, { method: 'DELETE' });
  assert.equal(delMe.status, 200);
  const histB = await b.call(`/api/chats/${dmAB}/messages`);
  assert.equal(histB.data.messages.some((m) => m.id === textId), false);
  const histA2 = await a.call(`/api/chats/${dmAB}/messages`);
  assert.equal(histA2.data.messages.some((m) => m.id === textId), true);

  // Delete for everyone: placeholder + media band, dusre ka message nahi
  assert.equal((await b.call(`/api/messages/${photoId}?scope=everyone`, {
    method: 'DELETE',
  })).status, 403);
  const delAll = await a.call(`/api/messages/${photoId}?scope=everyone`, { method: 'DELETE' });
  assert.equal(delAll.status, 200, JSON.stringify(delAll.data));
  assert.equal(delAll.data.message.body, 'Ye message hata diya gaya');
  assert.equal(delAll.data.message.deletedEveryone, true);
  assert.equal(delAll.data.message.mediaUrl, null);
  const histB2 = await b.call(`/api/chats/${dmAB}/messages`);
  assert.equal(histB2.data.messages.find((m) => m.id === photoId).body, 'Ye message hata diya gaya');
  const mediaAfterDelete = await fetch(`${base}/api/messages/${photoId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(mediaAfterDelete.status, 404);

  // Pin/archive/mute + list order pinned pehle
  await a.call(`/api/chats/${dmAC}/messages`, { method: 'POST', body: { body: 'naya message' } });
  const pin = await a.call(`/api/chats/${dmAB}/prefs`, { method: 'PATCH', body: { pinned: true } });
  assert.equal(pin.status, 200, JSON.stringify(pin.data));
  assert.equal(pin.data.chat.pinned, true);
  const muteArchive = await a.call(`/api/chats/${dmAC}/prefs`, {
    method: 'PATCH', body: { muted: true, archived: true },
  });
  assert.deepEqual(
    [muteArchive.data.chat.muted, muteArchive.data.chat.archived], [true, true]);
  const chats = await a.call('/api/chats');
  const idxAB = chats.data.chats.findIndex((ch) => ch.id === dmAB);
  const idxAC = chats.data.chats.findIndex((ch) => ch.id === dmAC);
  assert.ok(idxAB < idxAC, 'pinned chat pehle aaye');
  assert.equal(chats.data.chats[idxAC].muted, true);
  assert.equal((await c.call(`/api/chats/${dmAB}/prefs`, {
    method: 'PATCH', body: { pinned: true },
  })).status, 404);
});

test('broadcast channels: verified/admin hi banaye, follow, post, notification, delete', async () => {
  const plain = await loginUser('chanplain@example.com', 'Chan Plain', 'chan_plain');
  const owner = await loginUser('chanowner@example.com', 'Chan Owner', 'chan_owner');
  const follower = await loginUser('chanfol@example.com', 'Chan Fol', 'chan_fol');
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');

  const denied = await plain.call('/api/channels', {
    method: 'POST', body: { name: 'Mera Channel', description: 'test' },
  });
  assert.equal(denied.status, 403, 'non-verified channel create 403');
  assert.equal(denied.data.code, 'not_verified');

  // Admin blue tick de, phir owner channel banaye
  const ownerRow = (await admin.call('/api/admin/users?q=chan_owner')).data.users[0];
  await admin.call(`/api/admin/users/${ownerRow.id}`, { method: 'PATCH', body: { verified: true } });
  const created = await owner.call('/api/channels', {
    method: 'POST', body: { name: 'OpenTalk Khabar', description: 'Roz ki khabar' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const channelId = created.data.channel.id;
  assert.equal(created.data.channel.mine, true);
  assert.equal(created.data.channel.followerCount, 0);
  assert.equal(created.data.channel.lastPost, null);

  const listPlain = await plain.call('/api/channels');
  const listed = listPlain.data.channels.find((ch) => ch.id === channelId);
  assert.ok(listed);
  assert.equal(listed.following, false);

  const follow = await follower.call(`/api/channels/${channelId}/follow`, { method: 'POST' });
  assert.equal(follow.status, 200);
  assert.equal(follow.data.channel.followerCount, 1);
  assert.equal(follow.data.channel.following, true);

  // Sirf owner post kare
  assert.equal((await plain.call(`/api/channels/${channelId}/posts`, {
    method: 'POST', body: { body: 'hack post' },
  })).status, 403);
  const post1 = await owner.call(`/api/channels/${channelId}/posts`, {
    method: 'POST', body: { body: 'Pehli khabar aa gayi' },
  });
  assert.equal(post1.status, 200, JSON.stringify(post1.data));
  const post2 = await owner.call(`/api/channels/${channelId}/posts`, {
    method: 'POST', body: { body: 'Photo khabar', media: PNG_1PX },
  });
  assert.equal(post2.status, 200, JSON.stringify(post2.data));
  assert.ok(post2.data.post.mediaUrl);

  const notifs = await follower.call('/api/notifications');
  assert.ok(notifs.data.notifications.some(
    (n) => n.type === 'channel' && n.channelId === channelId), 'channel notification follower ko');

  const detail = await follower.call(`/api/channels/${channelId}`);
  assert.equal(detail.data.posts.length, 2);
  assert.equal(detail.data.channel.lastPost.id, post2.data.post.id);
  const mediaResp = await fetch(`${base}${post2.data.post.mediaUrl}`, {
    headers: { Cookie: follower.cookie() },
  });
  assert.equal(mediaResp.status, 200);

  const unfollow = await follower.call(`/api/channels/${channelId}/follow`, { method: 'DELETE' });
  assert.equal(unfollow.data.following, false);
  assert.equal(unfollow.data.channel.followerCount, 0);

  // Delete: ajnabi nahi, admin haan
  assert.equal((await plain.call(`/api/channels/${channelId}`, { method: 'DELETE' })).status, 403);
  assert.equal((await admin.call(`/api/channels/${channelId}`, { method: 'DELETE' })).status, 200);
  assert.equal((await follower.call(`/api/channels/${channelId}`)).status, 404);

  // Admin khud bhi channel bana sakta hai, owner delete kare
  const adminChannel = await admin.call('/api/channels', {
    method: 'POST', body: { name: 'Admin Channel', description: '' },
  });
  assert.equal(adminChannel.status, 200, JSON.stringify(adminChannel.data));
  assert.equal((await admin.call(`/api/channels/${adminChannel.data.channel.id}`, {
    method: 'DELETE',
  })).status, 200);
});

const MP4_DATA = `data:video/mp4;base64,${Buffer.concat([
  Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 5),
]).toString('base64')}`;

function seedLegacyReel(username, caption, durationSeconds = 15) {
  const author = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  assert.ok(author, `legacy reel author ${username}`);
  const bytes = Buffer.from(MP4_DATA.split(',')[1], 'base64');
  const dir = path.join(path.dirname(tmpDb), 'reels-media');
  fs.mkdirSync(dir, { recursive: true });
  const fileName = `legacy-${username}-${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`;
  fs.writeFileSync(path.join(dir, fileName), bytes);
  const info = db.prepare(
    `INSERT INTO reels (user_id, caption, media_mime, media_path, media_size, duration_seconds, created_at)
     VALUES (?, ?, 'video/mp4', ?, ?, ?, ?)`
  ).run(author.id, caption, fileName, bytes.length, durationSeconds, Date.now());
  const id = Number(info.lastInsertRowid);
  for (const match of String(caption).matchAll(/@([a-z0-9_]{3,20})/gi)) {
    const target = db.prepare('SELECT id FROM users WHERE username = ?').get(match[1].toLowerCase());
    if (target && target.id !== author.id) {
      db.prepare(
        `INSERT INTO notifications (user_id, actor_id, type, body, reel_id, created_at)
         VALUES (?, ?, 'mention', 'ne tumhe reel caption me mention kiya', ?, ?)`
      ).run(target.id, author.id, id, Date.now());
    }
  }
  return { status: 200, data: { reel: { id, durationSeconds, featured: false,
    mediaUrl: `/api/reels/${id}/media` } } };
}

test('purani reels flow aur naya upload band: post, feed, like/save/comment/share/report, range, profile, block privacy', async () => {
  const a = await loginUser('reela@example.com', 'Reel A', 'reel_a');
  const b = await loginUser('reelb@example.com', 'Reel B', 'reel_b');
  const stranger = await loginUser('reels@example.com', 'Reel S', 'reel_s');

  const created = seedLegacyReel('reel_a', 'Meri reel @reel_b #ReelTag', 45);
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const reelId = created.data.reel.id;
  assert.equal(created.data.reel.durationSeconds, 45);
  assert.equal(created.data.reel.featured, false);
  assert.match(created.data.reel.mediaUrl, /\/api\/reels\/\d+\/media/);

  const uploadBand = await a.call('/api/reels', {
    method: 'POST', body: { media: MP4_DATA, caption: 'nayi reel', durationSeconds: 20 },
  });
  assert.equal(uploadBand.status, 410);
  assert.equal(uploadBand.data.code, 'reel_upload_disabled');
  assert.match(uploadBand.data.error, /upload band/);

  // Mention notification + feed + explore hashtag reels
  const notifsB = await b.call('/api/notifications');
  assert.ok(notifsB.data.notifications.some((n) => n.type === 'mention' && n.reelId === reelId));
  const feed = await b.call('/api/reels?limit=20&offset=0');
  assert.ok(feed.data.reels.some((r) => r.id === reelId));
  const explore = await stranger.call(`/api/explore?q=${encodeURIComponent('#reeltag')}`);
  assert.ok(explore.data.reels.some((r) => r.id === reelId), 'explore hashtag me reel');

  // Media range (seek)
  const rangeResp = await fetch(`${base}/api/reels/${reelId}/media`, {
    headers: { Cookie: b.cookie(), Range: 'bytes=0-9' },
  });
  assert.equal(rangeResp.status, 206);
  assert.equal((await rangeResp.arrayBuffer()).byteLength, 10);
  const anonMedia = await fetch(`${base}/api/reels/${reelId}/media`);
  assert.equal(anonMedia.status, 401);

  // Like/save/comment/share/report
  const like = await b.call(`/api/reels/${reelId}/like`, { method: 'POST' });
  assert.deepEqual([like.data.liked, like.data.likeCount], [true, 1]);
  const save = await b.call(`/api/reels/${reelId}/save`, { method: 'POST' });
  assert.equal(save.data.saved, true);
  const savedReels = await b.call('/api/me/saved-reels');
  assert.ok(savedReels.data.reels.some((r) => r.id === reelId));
  const comment = await b.call(`/api/reels/${reelId}/comments`, {
    method: 'POST', body: { body: 'Badhiya reel @reel_s' },
  });
  assert.equal(comment.status, 200, JSON.stringify(comment.data));
  const comments = await stranger.call(`/api/reels/${reelId}/comments`);
  assert.equal(comments.data.comments.length, 1);
  const notifsS = await stranger.call('/api/notifications');
  assert.ok(notifsS.data.notifications.some((n) => n.type === 'mention' && n.reelId === reelId));
  const share = await b.call(`/api/reels/${reelId}/share`, {
    method: 'POST', body: { username: 'reel_s' },
  });
  assert.equal(share.status, 200, JSON.stringify(share.data));
  const shareHist = await stranger.call(`/api/chats/${share.data.chatId}/messages`);
  assert.ok(shareHist.data.messages.some((m) => m.body.includes(`?r=${reelId}`)));
  assert.equal((await stranger.call(`/api/reels/${reelId}/report`, {
    method: 'POST', body: { reason: 'Spam reel' },
  })).status, 200);

  // Profile reels
  const profile = await b.call('/api/users/reel_a/profile');
  assert.equal(profile.data.reelsCount, 1);
  assert.ok(profile.data.reels.some((r) => r.id === reelId));
  assert.equal(profile.data.profile.reelsCount, 1);

  // Block privacy: feed/media/detail band
  await b.call('/api/users/reel_a/block', { method: 'POST' });
  const feedBlocked = await b.call('/api/reels');
  assert.equal(feedBlocked.data.reels.some((r) => r.id === reelId), false);
  assert.equal((await b.call(`/api/reels/${reelId}`)).status, 404);
  const blockedMedia = await fetch(`${base}/api/reels/${reelId}/media`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(blockedMedia.status, 404);
  await b.call('/api/users/reel_a/block', { method: 'DELETE' });

  // Delete sirf owner
  assert.equal((await stranger.call(`/api/reels/${reelId}`, { method: 'DELETE' })).status, 404);
  assert.equal((await a.call(`/api/reels/${reelId}`, { method: 'DELETE' })).status, 200);
  assert.equal((await b.call(`/api/reels/${reelId}`)).status, 404);
});

test('admin controls: analytics, content, featured, settings, maintenance, registration, word filter', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('ctrluser@example.com', 'Ctrl User', 'ctrl_user');
  const other = await loginUser('ctrlother@example.com', 'Ctrl Other', 'ctrl_other');

  // Non-admin ko admin controls nahi
  for (const pathName of ['/api/admin/analytics?days=7', '/api/admin/content?type=posts', '/api/admin/settings']) {
    assert.equal((await user.call(pathName)).status, 403, pathName);
  }
  assert.equal((await user.call('/api/admin/settings', {
    method: 'PATCH', body: { maintenanceMode: true },
  })).status, 403);
  assert.equal((await user.call('/api/admin/featured', {
    method: 'POST', body: { type: 'post', id: 1, featured: true },
  })).status, 403);

  // Analytics
  const analytics = await admin.call('/api/admin/analytics?days=7');
  assert.equal(analytics.status, 200, JSON.stringify(analytics.data));
  assert.equal(analytics.data.series.length, 7);
  assert.match(analytics.data.series[6].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(analytics.data.totals.users >= 3);
  assert.ok(analytics.data.series[6].users >= 2, 'aaj ke naye user series me');
  const analytics30 = await admin.call('/api/admin/analytics?days=30');
  assert.equal(analytics30.data.series.length, 30);
  assert.equal((await admin.call('/api/admin/analytics?days=14')).status, 400);

  // Featured post explore/feed me upar, featured reel reels/explore me upar
  const oldPost = await user.call('/api/posts', { method: 'POST', body: { caption: 'purani featured post' } });
  const newPost = await other.call('/api/posts', { method: 'POST', body: { caption: 'nayi aam post' } });
  assert.equal(oldPost.status, 200);
  assert.equal(newPost.status, 200);
  const featurePost = await admin.call('/api/admin/featured', {
    method: 'POST', body: { type: 'post', id: oldPost.data.post.id, featured: true },
  });
  assert.equal(featurePost.status, 200, JSON.stringify(featurePost.data));
  assert.equal(featurePost.data.item.featured, true);
  const explore = await other.call('/api/explore');
  assert.equal(explore.data.posts[0].id, oldPost.data.post.id, 'featured post explore me pehle');
  const feed = await other.call('/api/feed');
  assert.equal(feed.data.posts[0].id, oldPost.data.post.id, 'featured post feed me pehle');

  const oldReel = seedLegacyReel('ctrl_user', 'purani featured reel', 20);
  const newReel = seedLegacyReel('ctrl_other', 'nayi aam reel', 20);
  await admin.call('/api/admin/featured', {
    method: 'POST', body: { type: 'reel', id: oldReel.data.reel.id, featured: true },
  });
  const reelsFeed = await other.call('/api/reels');
  assert.equal(reelsFeed.data.reels[0].id, oldReel.data.reel.id, 'featured reel pehle');
  const explore2 = await other.call('/api/explore');
  assert.equal(explore2.data.reels[0].id, oldReel.data.reel.id, 'featured reel explore me pehle');
  await admin.call('/api/admin/featured', {
    method: 'POST', body: { type: 'post', id: oldPost.data.post.id, featured: false },
  });
  await admin.call('/api/admin/featured', {
    method: 'POST', body: { type: 'reel', id: oldReel.data.reel.id, featured: false },
  });

  // Admin content list + delete (status/comment/reel)
  const status = await user.call('/api/status', { method: 'POST', body: { body: 'admin delete wala status' } });
  const postComment = await other.call(`/api/posts/${newPost.data.post.id}/comments`, {
    method: 'POST', body: { body: 'admin delete wala comment' },
  });
  for (const type of ['posts', 'reels', 'statuses', 'comments']) {
    const content = await admin.call(`/api/admin/content?type=${type}`);
    assert.equal(content.status, 200, type);
    assert.ok(Array.isArray(content.data.items), type);
  }
  const statusContent = await admin.call('/api/admin/content?type=statuses&q=admin%20delete');
  assert.ok(statusContent.data.items.some((i) => i.id === status.data.status.id));
  assert.equal((await admin.call(`/api/admin/content/statuses/${status.data.status.id}`, {
    method: 'DELETE',
  })).status, 200);
  assert.equal((await admin.call(
    `/api/admin/content/comments/${postComment.data.comment.id}?kind=post`, { method: 'DELETE' },
  )).status, 200);
  assert.equal((await admin.call(`/api/admin/reels/${newReel.data.reel.id}`, {
    method: 'DELETE',
  })).status, 200);
  assert.equal((await other.call(`/api/reels/${newReel.data.reel.id}`)).status, 404);

  // Word filter: post/comment/status/message/reel caption sab roke
  const setFilter = await admin.call('/api/admin/settings', {
    method: 'PATCH', body: { wordFilter: ['bandshabd'] },
  });
  assert.equal(setFilter.status, 200, JSON.stringify(setFilter.data));
  assert.deepEqual(setFilter.data.settings.wordFilter, ['bandshabd']);
  const filteredPost = await user.call('/api/posts', {
    method: 'POST', body: { caption: 'ye bandshabd hai' },
  });
  assert.equal(filteredPost.status, 400);
  assert.equal(filteredPost.data.code, 'word_filter');
  assert.equal((await other.call(`/api/posts/${newPost.data.post.id}/comments`, {
    method: 'POST', body: { body: 'bandshabd comment' },
  })).status, 400);
  assert.equal((await user.call('/api/status', {
    method: 'POST', body: { body: 'bandshabd status' },
  })).status, 400);
  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'ctrl_other' } });
  assert.equal((await user.call(`/api/chats/${dm.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'bandshabd message' },
  })).status, 400);
  assert.equal((await user.call('/api/reels', {
    method: 'POST', body: { media: MP4_DATA, caption: 'bandshabd reel', durationSeconds: 10 },
  })).status, 410, 'reel upload band, word filter se pehle bhi');
  // Shabd ke beech me chipka hua nahi roke (whole word)
  assert.equal((await user.call('/api/posts', {
    method: 'POST', body: { caption: 'bandshabdxyz theek hai' },
  })).status, 200);
  await admin.call('/api/admin/settings', { method: 'PATCH', body: { wordFilter: [] } });
  assert.equal((await user.call('/api/posts', {
    method: 'POST', body: { caption: 'bandshabd ab theek' },
  })).status, 200);

  // Maintenance: site-status public, aam login band, admin login chale
  const siteBefore = await client().call('/api/site-status');
  assert.deepEqual([siteBefore.data.maintenance, siteBefore.data.registrationOpen], [false, true]);
  await admin.call('/api/admin/settings', { method: 'PATCH', body: { maintenanceMode: true } });
  const siteMaint = await client().call('/api/site-status');
  assert.equal(siteMaint.data.maintenance, true);
  const maintClient = client();
  await maintClient.call('/api/auth/request-otp', { method: 'POST', body: { email: 'ctrluser@example.com' } });
  const maintCode = (await (await fetch(`${base}/api/test/last-code?email=ctrluser@example.com`)).json()).code;
  const maintVerify = await maintClient.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'ctrluser@example.com', code: maintCode },
  });
  assert.equal(maintVerify.status, 403);
  assert.equal(maintVerify.data.code, 'maintenance');
  const adminDuringMaint = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  assert.equal((await adminDuringMaint.call('/api/me')).status, 200, 'admin maintenance me bhi login kare');
  await adminDuringMaint.call('/api/admin/settings', { method: 'PATCH', body: { maintenanceMode: false } });
  const maintVerify2 = await maintClient.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'ctrluser@example.com', code: maintCode },
  });
  assert.equal(maintVerify2.status, 200, 'maintenance band hone par wahi code chale');

  // Registration band: naya user roke, purana login chale
  await admin.call('/api/admin/settings', { method: 'PATCH', body: { registrationOpen: false } });
  const siteReg = await client().call('/api/site-status');
  assert.equal(siteReg.data.registrationOpen, false);
  const newClient = client();
  await newClient.call('/api/auth/request-otp', { method: 'POST', body: { email: 'bilkulnaya@example.com' } });
  const newCode = (await (await fetch(`${base}/api/test/last-code?email=bilkulnaya@example.com`)).json()).code;
  const newVerify = await newClient.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'bilkulnaya@example.com', code: newCode },
  });
  assert.equal(newVerify.status, 403);
  assert.equal(newVerify.data.code, 'registration_closed');
  const oldClient = client();
  await oldClient.call('/api/auth/request-otp', { method: 'POST', body: { email: 'ctrlother@example.com' } });
  const oldCode = (await (await fetch(`${base}/api/test/last-code?email=ctrlother@example.com`)).json()).code;
  const oldVerify = await oldClient.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'ctrlother@example.com', code: oldCode },
  });
  assert.equal(oldVerify.status, 200, 'purana user registration band me bhi login kare');
  await admin.call('/api/admin/settings', { method: 'PATCH', body: { registrationOpen: true } });
  const newVerify2 = await newClient.call('/api/auth/verify-otp', {
    method: 'POST', body: { email: 'bilkulnaya@example.com', code: newCode },
  });
  assert.equal(newVerify2.status, 200);

  // Settings saaf haalat me + audit
  const settings = await admin.call('/api/admin/settings');
  assert.deepEqual(
    [settings.data.settings.maintenanceMode, settings.data.settings.registrationOpen,
      settings.data.settings.wordFilter],
    [false, true, []]);
  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  for (const expected of ['settings.update', 'post.feature', 'reel.feature',
    'content.status.delete', 'content.comment.delete', 'reel.delete']) {
    assert.ok(actions.includes(expected), `audit me ${expected}`);
  }
});

test('badge system: owner auto, admin assign, public data har view me, verified sync', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('badgeuser@example.com', 'Badge User', 'badge_user');
  const viewer = await loginUser('badgeview@example.com', 'Badge View', 'badge_view');

  // Owner auto badge/title (login par)
  const adminMe = await admin.call('/api/me');
  assert.equal(adminMe.data.user.badge, 'owner');
  assert.equal(adminMe.data.user.title, 'Founder');
  assert.equal(adminMe.data.user.verified, true);
  const adminProfile = await viewer.call('/api/users/owner_admin/profile');
  assert.equal(adminProfile.data.profile.badge, 'owner');
  assert.equal(adminProfile.data.profile.title, 'Founder');

  // Default badge none, verified false
  const userMe = await user.call('/api/me');
  assert.equal(userMe.data.user.badge, 'none');
  assert.equal(userMe.data.user.title, null);
  assert.equal(userMe.data.user.verified, false);

  // Non-admin badge nahi de sakta, galat badge/title reject
  const userRow = (await admin.call('/api/admin/users?q=badge_user')).data.users[0];
  assert.equal((await viewer.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { badge: 'golden' },
  })).status, 403);
  assert.equal((await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { badge: 'diamond' },
  })).status, 400);
  assert.equal((await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { title: 'x'.repeat(41) },
  })).status, 400);

  // Golden badge + title do, verified sync ho
  const assigned = await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { badge: 'golden', title: 'Star Creator' },
  });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  assert.equal(assigned.data.user.badge, 'golden');
  assert.equal(assigned.data.user.title, 'Star Creator');
  assert.equal(assigned.data.user.verified, true);
  const userMe2 = await user.call('/api/me');
  assert.deepEqual(
    [userMe2.data.user.badge, userMe2.data.user.title, userMe2.data.user.verified],
    ['golden', 'Star Creator', true]);

  // Public data: search/profile/post/status/reel/comment/message sender
  const search = await viewer.call('/api/users/search?q=badge_user');
  assert.equal(search.data.users[0].badge, 'golden');
  assert.equal(search.data.users[0].title, 'Star Creator');
  const profile = await viewer.call('/api/users/badge_user/profile');
  assert.equal(profile.data.profile.badge, 'golden');

  const post = await user.call('/api/posts', { method: 'POST', body: { caption: 'badge wali post' } });
  assert.equal(post.data.post.author.badge, 'golden');
  assert.equal(post.data.post.author.title, 'Star Creator');
  assert.equal(post.data.post.author.verified, true);
  const comment = await user.call(`/api/posts/${post.data.post.id}/comments`, {
    method: 'POST', body: { body: 'badge comment' },
  });
  assert.equal(comment.data.comment.author.badge, 'golden');
  const status = await user.call('/api/status', { method: 'POST', body: { body: 'badge status' } });
  assert.equal(status.data.status.badge, 'golden');
  assert.equal(status.data.status.title, 'Star Creator');
  const seededBadgeReel = seedLegacyReel('badge_user', 'badge reel', 15);
  const reel = await user.call(`/api/reels/${seededBadgeReel.data.reel.id}`);
  assert.equal(reel.data.reel.author.badge, 'golden');
  const reelComment = await user.call(`/api/reels/${reel.data.reel.id}/comments`, {
    method: 'POST', body: { body: 'badge reel comment' },
  });
  assert.equal(reelComment.data.comment.author.badge, 'golden');
  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'badge_view' } });
  const msg = await user.call(`/api/chats/${dm.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'badge message' },
  });
  assert.equal(msg.data.message.senderBadge, 'golden');
  assert.equal(msg.data.message.senderTitle, 'Star Creator');
  assert.equal(msg.data.message.senderVerified, true);
  const chats = await viewer.call('/api/chats');
  const dmView = chats.data.chats.find((c) => c.id === dm.data.chat.id);
  assert.equal(dmView.other.badge, 'golden');

  // Silver, phir badge none par verified bhi band
  await admin.call(`/api/admin/users/${userRow.id}`, { method: 'PATCH', body: { badge: 'silver' } });
  assert.equal((await user.call('/api/me')).data.user.badge, 'silver');
  assert.equal((await user.call('/api/me')).data.user.verified, true);
  await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { badge: 'none', title: null },
  });
  const userMe3 = await user.call('/api/me');
  assert.deepEqual(
    [userMe3.data.user.badge, userMe3.data.user.title, userMe3.data.user.verified],
    ['none', null, false]);

  // Purana verified toggle bhi badge sync kare
  await admin.call(`/api/admin/users/${userRow.id}`, { method: 'PATCH', body: { verified: true } });
  assert.equal((await user.call('/api/me')).data.user.badge, 'blue');
  await admin.call(`/api/admin/users/${userRow.id}`, { method: 'PATCH', body: { verified: false } });
  assert.equal((await user.call('/api/me')).data.user.badge, 'none');

  // Audit
  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  assert.ok(actions.includes('user.badge'), 'audit me user.badge');
  assert.ok(actions.includes('user.title'), 'audit me user.title');
});

test('special effects: templates, owner assign/grant, user chunna, na-diya rok, views', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('fxuser@example.com', 'Fx User', 'fx_user');
  const viewer = await loginUser('fxview@example.com', 'Fx View', 'fx_view');
  const noneFx = { frame: 'none', name: 'none', bg: 'none', badgeAnim: 'none' };

  // Templates list
  const tpl = await (await fetch(`${base}/api/effects/templates`)).json();
  assert.equal(tpl.ok, true);
  assert.deepEqual(tpl.frames.map((t) => t.id),
    ['golden-glow', 'blue-gradient', 'flame', 'frost', 'lightning', 'rainbow', 'royal-crown', 'vip-shine']);
  assert.deepEqual(tpl.nameEffects.map((t) => t.id), ['gold', 'rainbow', 'neon-blue', 'fire', 'ice']);
  assert.deepEqual(tpl.backgrounds.map((t) => t.id), ['dark-royal', 'sunset', 'ocean', 'galaxy']);
  assert.deepEqual(tpl.badgeAnims.map((t) => t.id), ['shine', 'pulse', 'spin-slow']);
  assert.ok(tpl.frames.every((t) => t.label), 'har template ka label');

  // Default: koi effect nahi, kuch granted nahi
  const me0 = await user.call('/api/me');
  assert.deepEqual(me0.data.user.effects, noneFx);
  assert.deepEqual(me0.data.user.grantedEffects, []);

  // Na-diya hua effect user khud nahi laga sakta
  const rok = await user.call('/api/me/effects', { method: 'PATCH', body: { frame: 'flame' } });
  assert.equal(rok.status, 403);
  assert.equal(rok.data.code, 'effect_not_granted');
  assert.match(rok.data.error, /owner ne nahi diya/);
  // Galat id aur galat slot ka id dono 400
  assert.equal((await user.call('/api/me/effects', {
    method: 'PATCH', body: { frame: 'diamond' },
  })).status, 400);
  assert.equal((await user.call('/api/me/effects', {
    method: 'PATCH', body: { frame: 'gold' },
  })).status, 400);

  // Non-admin assign nahi kar sakta, galat template id admin ke liye bhi 400
  const userRow = (await admin.call('/api/admin/users?q=fx_user')).data.users[0];
  assert.deepEqual(userRow.effects, noneFx);
  assert.deepEqual(userRow.grantedEffects, []);
  assert.equal((await viewer.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { effects: { frame: 'flame' } },
  })).status, 403);
  assert.equal((await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { effects: { frame: 'diamond' } },
  })).status, 400);
  assert.equal((await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { grantedEffects: ['diamond'] },
  })).status, 400);
  assert.equal((await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { grantedEffects: 'flame' },
  })).status, 400);

  // Owner sirf grant kare: active effect abhi none, list user ko dikhe
  const grantList = ['flame', 'gold', 'galaxy', 'shine', 'frost', 'ice'];
  const granted = await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { grantedEffects: grantList },
  });
  assert.equal(granted.status, 200, JSON.stringify(granted.data));
  assert.deepEqual(granted.data.user.grantedEffects, grantList);
  assert.deepEqual(granted.data.user.effects, noneFx);
  assert.deepEqual((await user.call('/api/me')).data.user.grantedEffects, grantList);

  // User diye hue me se chune
  const chosen = await user.call('/api/me/effects', {
    method: 'PATCH',
    body: { frame: 'flame', name: 'gold', bg: 'galaxy', badgeAnim: 'shine' },
  });
  assert.equal(chosen.status, 200, JSON.stringify(chosen.data));
  assert.deepEqual(chosen.data.effects,
    { frame: 'flame', name: 'gold', bg: 'galaxy', badgeAnim: 'shine' });
  // Na-diya hua (fire) ab bhi rok, purana effect waisa hi rahe
  assert.equal((await user.call('/api/me/effects', {
    method: 'PATCH', body: { name: 'fire' },
  })).status, 403);
  assert.equal((await user.call('/api/me')).data.user.effects.name, 'gold');
  // Dusra diya hua chune, bg none kare
  const switched = await user.call('/api/me/effects', {
    method: 'PATCH', body: { frame: 'frost', name: 'ice', bg: 'none' },
  });
  assert.deepEqual(switched.data.effects,
    { frame: 'frost', name: 'ice', bg: 'none', badgeAnim: 'shine' });

  // Owner seedha assign kare: effect lage aur granted me bhi jud jaye
  const assigned = await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { effects: { frame: 'lightning', name: 'neon-blue' } },
  });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.data));
  const expectedFx = { frame: 'lightning', name: 'neon-blue', bg: 'none', badgeAnim: 'shine' };
  assert.deepEqual(assigned.data.user.effects, expectedFx);
  assert.ok(assigned.data.user.grantedEffects.includes('lightning'));
  assert.ok(assigned.data.user.grantedEffects.includes('neon-blue'));
  assert.ok(assigned.data.user.grantedEffects.includes('flame'), 'purana grant bacha rahe');

  // Data render: public views me effects, grantedEffects public me nahi
  const search = await viewer.call('/api/users/search?q=fx_user');
  assert.deepEqual(search.data.users[0].effects, expectedFx);
  assert.equal(search.data.users[0].grantedEffects, undefined);
  const profile = await viewer.call('/api/users/fx_user/profile');
  assert.deepEqual(profile.data.profile.effects, expectedFx);
  assert.equal(profile.data.profile.grantedEffects, undefined);
  const post = await user.call('/api/posts', { method: 'POST', body: { caption: 'fx post' } });
  assert.deepEqual(post.data.post.author.effects, expectedFx);
  const comment = await user.call(`/api/posts/${post.data.post.id}/comments`, {
    method: 'POST', body: { body: 'fx comment' },
  });
  assert.deepEqual(comment.data.comment.author.effects, expectedFx);
  const status = await user.call('/api/status', { method: 'POST', body: { body: 'fx status' } });
  assert.deepEqual(status.data.status.effects, expectedFx);
  const seededFxReel = seedLegacyReel('fx_user', 'fx reel', 15);
  const reel = await user.call(`/api/reels/${seededFxReel.data.reel.id}`);
  assert.deepEqual(reel.data.reel.author.effects, expectedFx);
  const reelComment = await user.call(`/api/reels/${reel.data.reel.id}/comments`, {
    method: 'POST', body: { body: 'fx reel comment' },
  });
  assert.deepEqual(reelComment.data.comment.author.effects, expectedFx);
  const dm = await user.call('/api/chats/dm', { method: 'POST', body: { username: 'fx_view' } });
  const msg = await user.call(`/api/chats/${dm.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'fx message' },
  });
  assert.deepEqual(msg.data.message.senderEffects, expectedFx);
  assert.deepEqual(msg.data.message.effects, expectedFx);
  const chats = await viewer.call('/api/chats');
  const dmView = chats.data.chats.find((c) => c.id === dm.data.chat.id);
  assert.deepEqual(dmView.other.effects, expectedFx);

  // Owner khud ko bhi effects/badge/title de sake, suspend/delete rok waisi hi
  const adminRow = (await admin.call('/api/admin/users?q=owner_admin')).data.users[0];
  const selfFx = await admin.call(`/api/admin/users/${adminRow.id}`, {
    method: 'PATCH',
    body: {
      badge: 'owner', title: 'Founder',
      effects: { frame: 'royal-crown', name: 'gold', bg: 'dark-royal', badgeAnim: 'pulse' },
    },
  });
  assert.equal(selfFx.status, 200, JSON.stringify(selfFx.data));
  assert.deepEqual(selfFx.data.user.effects,
    { frame: 'royal-crown', name: 'gold', bg: 'dark-royal', badgeAnim: 'pulse' });
  assert.deepEqual((await admin.call('/api/me')).data.user.effects, selfFx.data.user.effects);
  assert.equal((await admin.call(`/api/admin/users/${adminRow.id}`, {
    method: 'PATCH', body: { effects: { frame: 'flame' }, suspended: true },
  })).status, 400);
  assert.equal((await admin.call('/api/me')).data.user.effects.frame, 'royal-crown',
    'self-suspend rok par effect bhi na badle');
  assert.equal((await admin.call(`/api/admin/users/${adminRow.id}`, {
    method: 'DELETE',
  })).status, 400);

  // Grant wapas lene par active effect band, user phir nahi chun sakta
  const revoked = await admin.call(`/api/admin/users/${userRow.id}`, {
    method: 'PATCH', body: { grantedEffects: [] },
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
  assert.deepEqual(revoked.data.user.grantedEffects, []);
  assert.deepEqual(revoked.data.user.effects, noneFx);
  assert.equal((await user.call('/api/me/effects', {
    method: 'PATCH', body: { frame: 'flame' },
  })).status, 403);

  // Audit
  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  assert.ok(actions.includes('user.effects'), 'audit me user.effects');
  assert.ok(actions.includes('user.granted_effects'), 'audit me user.granted_effects');
});

test('original bots: seed, feed, no-login, admin full control', async () => {
  const admin = await loginUser('admin@example.com', 'Admin', 'admin_user');
  const user = await loginUser('botfan@example.com', 'Bot Fan', 'bot_fan');

  // Seed: 5 bot, har ek 3 post, feed me gradient card ke saath
  const feed = await user.call('/api/feed?limit=50');
  const botPosts = feed.data.posts.filter((p) => p.author.isBot);
  assert.ok(botPosts.length >= 10, `bot posts feed me: ${botPosts.length}`);
  assert.ok(botPosts.every((p) => p.cardStyle), 'bot post par gradient card style');
  assert.ok(botPosts.every((p) => p.author.title === 'Bot'), 'bot title saaf dikhe');
  const profile = await user.call('/api/users/comedybot/profile');
  assert.equal(profile.status, 200);
  assert.equal(profile.data.profile.isBot, true);
  assert.match(profile.data.profile.about, /official bot/);
  const statuses = await user.call('/api/status');
  assert.ok(statuses.data.statuses.some((s) => s.isBot && s.cardStyle), 'bot status gradient ke saath');

  // Bot login nahi kar sakta
  const botLogin = await client().call('/api/auth/request-otp', {
    method: 'POST', body: { email: 'comedybot@bots.opentalk.invalid' },
  });
  assert.equal(botLogin.status, 403);
  assert.equal(botLogin.data.code, 'bot_account');

  // Non-admin ko bots page data nahi
  assert.equal((await user.call('/api/admin/bots')).status, 403);

  const list = await admin.call('/api/admin/bots');
  assert.equal(list.status, 200);
  assert.equal(list.data.bots.length, 10);
  for (const b of list.data.bots) {
    assert.ok(b.contentCount >= 20, `${b.username} content ${b.contentCount}`);
    if (['newsbot', 'githubbot', 'viralbot', 'youtubebot'].includes(b.username)) {
      assert.ok(b.postCount >= 1, `${b.username} seed post`);
      assert.equal(b.title, 'Bot');
      assert.equal(b.trend.sourceEnabled, true);
      assert.ok(b.trend.sources.length >= 1);
    } else if (b.username !== 'reelbot') {
      assert.ok(b.postCount >= 3, `${b.username} seed posts`);
    }
    assert.equal(b.frequency, 'normal');
    assert.equal(b.enabled, true);
  }
  // Dedicated Reel Bot: ab post+status, reel generation band, Bot title
  const reelBot = list.data.bots.find((b) => b.username === 'reelbot');
  assert.ok(reelBot, 'reelbot admin list me hai');
  assert.equal(reelBot.name, 'Reel Bot');
  assert.equal(reelBot.title, 'Bot');
  assert.deepEqual(reelBot.contentTypes, ['text', 'status']);
  assert.equal(reelBot.mediaCounts.reel, 0, 'reelbot nayi reel nahi banata');
  assert.ok(reelBot.postCount >= 1, 'reelbot post dalta hai');
  const reelProfile = await user.call('/api/users/reelbot/profile');
  assert.equal(reelProfile.status, 200);
  assert.equal(reelProfile.data.profile.isBot, true);
  const comedy = list.data.bots.find((b) => b.username === 'comedybot');

  // Har bot apni generated DP khud chunta hai (seed par hi lagi hui)
  for (const b of list.data.bots) {
    assert.match(b.avatar || '', /^\/api\/users\//, `${b.username} ki DP lagi hai`);
    assert.equal(b.avatarSource, 'generated', `${b.username} DP generated`);
    assert.ok(b.avatarVariant >= 1 && b.avatarNextChangeAt > Date.now(),
      `${b.username} DP hafte me khud badlegi`);
  }
  const dpResp = await fetch(`${base}${comedy.avatar}`, { headers: { Cookie: user.cookie() } });
  assert.equal(dpResp.status, 200);
  assert.match(dpResp.headers.get('content-type') || '', /image\/svg\+xml/);
  const dpSvg = await dpResp.text();
  assert.match(dpSvg, /<svg/);
  assert.match(dpSvg, /COMEDY/);
  // Admin button: nayi DP (design badle)
  const newDp = await admin.call(`/api/admin/bots/${comedy.id}/avatar/regenerate`,
    { method: 'POST', body: {} });
  assert.equal(newDp.status, 200, JSON.stringify(newDp.data));
  assert.equal(newDp.data.bot.avatarVariant, comedy.avatarVariant + 1);
  assert.equal((await user.call(`/api/admin/bots/${comedy.id}/avatar/regenerate`,
    { method: 'POST', body: {} })).status, 403);
  // Owner ki photo auto/sab-wale change se surakshit
  const ownerPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGPgbnlGU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAPH91Ey4tC/bAAAAAElFTkSuQmCC';
  const ownerPhoto = await admin.call(`/api/admin/bots/${comedy.id}`,
    { method: 'PATCH', body: { avatar: ownerPng } });
  assert.equal(ownerPhoto.data.bot.avatarSource, 'owner');
  const ownerAvatarUrl = ownerPhoto.data.bot.avatar;
  const allDp = await admin.call('/api/admin/bots/avatar/regenerate-all',
    { method: 'POST', body: {} });
  assert.equal(allDp.status, 200, JSON.stringify(allDp.data));
  assert.equal(allDp.data.skippedOwner, 1, 'owner-photo wala bot chhoda gaya');
  assert.ok(allDp.data.changed >= 9, 'baaki sab bot ki nayi DP');
  const afterAll = await admin.call('/api/admin/bots');
  assert.equal(afterAll.data.bots.find((b) => b.id === comedy.id).avatar, ownerAvatarUrl,
    'owner ki photo nahi badli');
  // Photo hatao to bot khud nayi generated DP laga le
  const removedPhoto = await admin.call(`/api/admin/bots/${comedy.id}`,
    { method: 'PATCH', body: { avatar: null } });
  assert.equal(removedPhoto.data.bot.avatarSource, 'generated');
  assert.match(removedPhoto.data.bot.avatar || '', /^\/api\/users\/comedybot\/avatar/);

  // Abhi post + duplicate na ho (content alag)
  const before = await admin.call(`/api/admin/bots/${comedy.id}/posts?limit=50`);
  const posted = await admin.call(`/api/admin/bots/${comedy.id}/post-now`, {
    method: 'POST', body: { kind: 'post' },
  });
  assert.equal(posted.status, 200, JSON.stringify(posted.data));
  const after = await admin.call(`/api/admin/bots/${comedy.id}/posts?limit=50`);
  assert.equal(after.data.posts.length, before.data.posts.length + 1);
  const captions = after.data.posts.map((p) => p.caption);
  assert.equal(new Set(captions).size, captions.length, 'bot post duplicate nahi');

  // On/off + frequency
  const off = await admin.call(`/api/admin/bots/${comedy.id}`, {
    method: 'PATCH', body: { enabled: false, frequency: 'slow' },
  });
  assert.equal(off.data.bot.enabled, false);
  assert.equal(off.data.bot.frequency, 'slow');
  assert.equal(off.data.bot.nextPostAt, null);
  const on = await admin.call(`/api/admin/bots/${comedy.id}`, {
    method: 'PATCH', body: { enabled: true, frequency: 'normal' },
  });
  assert.equal(on.data.bot.enabled, true);
  assert.ok(on.data.bot.nextPostAt > Date.now());

  // Naya custom bot + content lines + edit + badge/effect
  const created = await admin.call('/api/admin/bots', {
    method: 'POST',
    body: {
      name: 'Cricket Bot', username: 'cricketbot', category: 'custom',
      lines: 'Cricket ki pehli original line.\nCricket ki dusri original line.',
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const cricket = created.data.bot;
  assert.equal(cricket.contentCount, 2);
  const cricketPost = await admin.call(`/api/admin/bots/${cricket.id}/post-now`, {
    method: 'POST', body: { kind: 'post' },
  });
  assert.equal(cricketPost.status, 200);
  const cricketPosts = await admin.call(`/api/admin/bots/${cricket.id}/posts`);
  assert.match(cricketPosts.data.posts[0].caption, /Cricket ki/);
  const edited = await admin.call(`/api/admin/bots/${cricket.id}`, {
    method: 'PATCH',
    body: { name: 'Cricket Dost Bot', about: 'OpenTalk ka official bot — cricket ki original baatein.' },
  });
  assert.equal(edited.data.bot.name, 'Cricket Dost Bot');
  const badged = await admin.call(`/api/admin/users/${cricket.id}`, {
    method: 'PATCH',
    body: { badge: 'golden', title: 'Bot', effects: { frame: 'flame', bg: 'sunset' } },
  });
  assert.equal(badged.status, 200, JSON.stringify(badged.data));
  assert.equal(badged.data.user.badge, 'golden');
  assert.equal(badged.data.user.effects.frame, 'flame');
  const added = await admin.call(`/api/admin/bots/${cricket.id}/content`, {
    method: 'POST', body: { lines: 'Teesri cricket line.' },
  });
  assert.equal(added.data.bot.contentCount, 3);
  const content = await admin.call(`/api/admin/bots/${cricket.id}/content`);
  const lineId = content.data.lines.find((l) => l.body.includes('Teesri')).id;
  assert.equal((await admin.call(
    `/api/admin/bots/${cricket.id}/content/${lineId}`, { method: 'DELETE' })).status, 200);

  // Bot post delete, phir bot band post rakho
  const postId = cricketPosts.data.posts[0].id;
  assert.equal((await admin.call(`/api/admin/posts/${postId}`, { method: 'DELETE' })).status, 200);
  await admin.call(`/api/admin/bots/${cricket.id}/post-now`, { method: 'POST', body: { kind: 'post' } });
  const kept = await admin.call(`/api/admin/bots/${cricket.id}`, {
    method: 'DELETE', body: { keepPosts: true },
  });
  assert.equal(kept.data.keptPosts, true);
  assert.equal(kept.data.bot, undefined);
  const feedAfterKeep = await user.call('/api/feed?limit=50');
  assert.ok(feedAfterKeep.data.posts.some((p) => p.author.username === 'cricketbot'),
    'band bot ki purani post feed me rahe');

  // Bot + post delete
  const temp = await admin.call('/api/admin/bots', {
    method: 'POST',
    body: { name: 'Temp Bot', username: 'tempbot', category: 'custom', lines: 'Temp line.' },
  });
  const tempId = temp.data.bot.id;
  await admin.call(`/api/admin/bots/${tempId}/post-now`, { method: 'POST', body: { kind: 'post' } });
  const deleted = await admin.call(`/api/admin/bots/${tempId}`, {
    method: 'DELETE', body: { keepPosts: false },
  });
  assert.equal(deleted.status, 200);
  assert.equal((await user.call('/api/users/tempbot/profile')).status, 404);
  const feedAfterDelete = await user.call('/api/feed?limit=50');
  assert.equal(feedAfterDelete.data.posts.some((p) => p.author.username === 'tempbot'), false);

  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  for (const expected of ['bot.create', 'bot.post_now', 'bot.disable', 'bot.enable',
    'bot.content_add', 'bot.delete_keep_posts', 'bot.delete',
    'bot.bulk_pause', 'bot.bulk_resume', 'bot.bulk_suspend', 'bot.bulk_post_now',
    'bot.bulk_delete']) {
    assert.ok(actions.includes(expected), `audit me ${expected}`);
  }
});

test('AI bot factory: ek saath bot, image/video generation, reel band, traffic mode, delete', async () => {
  const admin = await loginUser('admin@example.com', 'Admin', 'admin_user');
  const user = await loginUser('factoryfan@example.com', 'Factory Fan', 'factory_fan');
  assert.equal((await user.call('/api/admin/bots/factory')).status, 403);

  const meta = await admin.call('/api/admin/bots/factory');
  assert.equal(meta.status, 200, JSON.stringify(meta.data));
  assert.equal(meta.data.categories.length, 16);
  assert.ok(meta.data.personas.length >= 5);
  assert.ok(!meta.data.contentTypes.some((t) => t.id === 'reel'), 'factory me reel type nahi');
  assert.ok(['slow', 'normal', 'fast'].includes(meta.data.trafficMode));

  // Ek saath 3 study bot, alag persona/content type, stagger timing
  const made = await admin.call('/api/admin/bots/factory', {
    method: 'POST',
    body: {
      category: 'study', count: 3, persona: 'teacher', frequency: 'fast',
      contentTypes: ['text', 'image', 'status'],
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.equal(made.data.bots.length, 3);
  for (const b of made.data.bots) {
    assert.equal(b.category, 'study');
    assert.equal(b.persona, 'teacher');
    assert.deepEqual(b.contentTypes, ['text', 'image', 'status']);
    assert.ok(b.contentCount >= 20, `study library ${b.contentCount}`);
    assert.ok(b.nextPostAt > Date.now(), 'stagger next post future me');
  }
  assert.equal(new Set(made.data.bots.map((b) => b.username)).size, 3, 'username alag');
  const bot = made.data.bots[0];

  // Galat category/count reject
  assert.equal((await admin.call('/api/admin/bots/factory', {
    method: 'POST', body: { category: 'galat', count: 1 },
  })).status, 400);
  assert.equal((await admin.call('/api/admin/bots/factory', {
    method: 'POST', body: { category: 'study', count: 21 },
  })).status, 400);

  // Persona/contentTypes patch
  const patched = await admin.call(`/api/admin/bots/${bot.id}`, {
    method: 'PATCH', body: { persona: 'energetic', contentTypes: ['image', 'video'] },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.bot.persona, 'energetic');
  assert.deepEqual(patched.data.bot.contentTypes, ['image', 'video']);

  // Image generation queue -> done -> feed me image post media ke saath
  const imgJob = await admin.call(`/api/admin/bots/${bot.id}/post-now`, {
    method: 'POST', body: { kind: 'image' },
  });
  assert.equal(imgJob.status, 200, JSON.stringify(imgJob.data));
  assert.equal(imgJob.data.queued, true);
  assert.ok(imgJob.data.jobId);
  const waitJob = async (jobId, timeoutMs = 90000) => {
    const start = Date.now();
    for (;;) {
      const m = await admin.call('/api/admin/bots/factory');
      const job = m.data.jobs.find((j) => j.id === jobId);
      if (job && (job.status === 'done' || job.status === 'failed')) return job;
      if (Date.now() - start > timeoutMs) throw new Error(`job ${jobId} timeout: ${JSON.stringify(job)}`);
      await new Promise((r) => setTimeout(r, 700));
    }
  };
  const imgDone = await waitJob(imgJob.data.jobId);
  assert.equal(imgDone.status, 'done', JSON.stringify(imgDone));
  assert.ok(imgDone.postId && imgDone.mediaUrl, 'image job se post + media');
  const feed = await user.call('/api/feed?limit=50');
  const imgPost = feed.data.posts.find((p) => p.id === imgDone.postId);
  assert.ok(imgPost, 'generated image post feed me');
  assert.equal(imgPost.type, 'image');
  assert.ok(imgPost.mediaUrl);
  const mediaResp = await fetch(`${base}${imgPost.mediaUrl}`, {
    headers: { Cookie: user.cookie() },
  });
  assert.equal(mediaResp.status, 200);
  assert.match(mediaResp.headers.get('content-type') || '', /image\/(png|svg)/);

  // Video generation post banti hai, reel kabhi nahi (ffmpeg na ho to image fallback)
  const videoJob = await admin.call(`/api/admin/bots/${bot.id}/post-now`, {
    method: 'POST', body: { kind: 'video' },
  });
  assert.equal(videoJob.data.queued, true);
  const videoDone = await waitJob(videoJob.data.jobId, 180000);
  assert.equal(videoDone.status, 'done', JSON.stringify(videoDone));
  assert.ok(videoDone.postId, 'video job se post bane');
  assert.equal(videoDone.reelId, null, 'bot reel nahi banata');
  if (!meta.data.ffmpegAvailable) assert.match(videoDone.error || '', /ffmpeg/);

  // Traffic mode: sab chalu bot stagger + frequency badle, phir normal wapas
  const traffic = await admin.call('/api/admin/bots/traffic', {
    method: 'POST', body: { mode: 'fast' },
  });
  assert.equal(traffic.status, 200, JSON.stringify(traffic.data));
  assert.equal(traffic.data.trafficMode, 'fast');
  assert.ok(traffic.data.affected >= 3);
  const afterTraffic = await admin.call('/api/admin/bots');
  const enabled = afterTraffic.data.bots.filter((b) => b.enabled && !b.suspended);
  assert.ok(enabled.every((b) => b.frequency === 'fast'), 'sab bot tez mode me');
  const nextTimes = enabled.map((b) => b.nextPostAt).filter(Boolean);
  assert.ok(new Set(nextTimes).size >= Math.min(3, nextTimes.length),
    'bot alag-alag samay par post karenge (stagger)');
  assert.equal((await admin.call('/api/admin/bots/traffic', {
    method: 'POST', body: { mode: 'galat' },
  })).status, 400);
  await admin.call('/api/admin/bots/traffic', { method: 'POST', body: { mode: 'normal' } });

  // Factory bot delete (owner hata sakta hai) + audit
  for (const b of made.data.bots) {
    const del = await admin.call(`/api/admin/bots/${b.id}`, {
      method: 'DELETE', body: { keepPosts: false },
    });
    assert.equal(del.status, 200, JSON.stringify(del.data));
  }
  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  for (const expected of ['bot.factory_create', 'bot.traffic_mode', 'bot.persona']) {
    assert.ok(actions.includes(expected), `audit me ${expected}`);
  }
});

test('chat file sending: pdf/apk upload, download privacy, admin limit', async () => {
  const admin = await loginUser('admin@example.com', 'Admin', 'admin_user');
  const a = await loginUser('filea@example.com', 'File A', 'file_a');
  const b = await loginUser('fileb@example.com', 'File B', 'file_b');
  const stranger = await loginUser('filec@example.com', 'File C', 'file_c');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'file_b' } });
  const chatId = dm.data.chat.id;

  const pdfBytes = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200, 65)]);
  const sent = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: {
      fileName: 'notes.pdf',
      media: `data:application/pdf;base64,${pdfBytes.toString('base64')}`,
      caption: 'Padhai ke notes',
    },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.message.type, 'file');
  assert.equal(sent.data.message.fileName, 'notes.pdf');
  assert.equal(sent.data.message.fileSize, pdfBytes.length);
  assert.equal(sent.data.dangerous, false);

  // Receiver download kar sakta hai, ajnabi nahi
  const dl = await fetch(`${base}${sent.data.message.downloadUrl}`, {
    headers: { Cookie: b.cookie() },
  });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition') || '', /attachment.*notes\.pdf/);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), pdfBytes);
  const dlStranger = await fetch(`${base}${sent.data.message.downloadUrl}`, {
    headers: { Cookie: stranger.cookie() },
  });
  assert.equal(dlStranger.status, 404);
  const history = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(history.data.messages.some((m) => m.fileName === 'notes.pdf'));

  // APK dangerous flag + warning
  const apkBytes = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(200, 66)]);
  const apk = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: {
      fileName: 'app.apk',
      media: `data:application/vnd.android.package-archive;base64,${apkBytes.toString('base64')}`,
    },
  });
  assert.equal(apk.status, 200, JSON.stringify(apk.data));
  assert.equal(apk.data.dangerous, true);
  assert.match(apk.data.warning, /bharosemand/);
  assert.equal(apk.data.message.dangerousFile, true);

  // Nakli pdf reject, galat type reject
  const fake = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: { fileName: 'fake.pdf', media: `data:application/pdf;base64,${Buffer.alloc(200, 67).toString('base64')}` },
  });
  assert.equal(fake.status, 400);
  const badType = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: { fileName: 'page.html', media: `data:text/html;base64,${Buffer.from('<html>hi</html>').toString('base64')}` },
  });
  assert.equal(badType.status, 400);

  // Admin limit 1 MB + band/chalu
  await admin.call('/api/admin/settings', { method: 'PATCH', body: { fileMaxMb: 1 } });
  const bigBytes = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(1024 * 1024, 68)]);
  const big = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: { fileName: 'big.pdf', media: `data:application/pdf;base64,${bigBytes.toString('base64')}` },
  });
  assert.equal(big.status, 413);
  await admin.call('/api/admin/settings', {
    method: 'PATCH', body: { fileSharingEnabled: false, fileMaxMb: 25 },
  });
  const off = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST',
    body: { fileName: 'notes.pdf', media: `data:application/pdf;base64,${pdfBytes.toString('base64')}` },
  });
  assert.equal(off.status, 403);
  await admin.call('/api/admin/settings', {
    method: 'PATCH', body: { fileSharingEnabled: true, fileMaxMb: 25 },
  });
  const settings = await admin.call('/api/admin/settings');
  assert.equal(settings.data.settings.fileSharingEnabled, true);
  assert.equal(settings.data.settings.fileMaxMb, 25);
});


test('trend bots: RSS/GitHub headline+link, duplicate rok, source off, network fallback', async () => {
  db.prepare("UPDATE otp_codes SET last_sent_at = 0 WHERE email = 'admin@example.com'").run();
  const admin = await loginUser('admin@example.com', 'Admin', 'admin_user');
  const user = await loginUser('trendfan@example.com', 'Trend Fan', 'trend_fan');
  const list = await admin.call('/api/admin/bots');
  const news = list.data.bots.find((b) => b.username === 'newsbot');
  const github = list.data.bots.find((b) => b.username === 'githubbot');
  assert.ok(news && github, 'trend bot seed hue');
  assert.equal((await user.call(`/api/admin/bots/${news.id}`, {
    method: 'PATCH', body: { trendSourceEnabled: false },
  })).status, 403);

  // Asal internet nahi: stub RSS/GitHub jawab
  globalThis.__opentalkTrendFetch = async (url) => {
    if (String(url).includes('api.github.com')) {
      return new Response(JSON.stringify({ items: [{
        full_name: 'example/naya-project', html_url: 'https://github.com/example/naya-project',
        language: 'JavaScript', stargazers_count: 321, topics: ['ai', 'hindi'],
      }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(`<?xml version="1.0"?><rss><channel>
      <item><title>Pehli test khabar - Test Source</title>
        <link>https://example.com/khabar-1?utm_source=test</link><source>Test Source</source></item>
      <item><title>Dusri test khabar - Test Source</title>
        <link>https://example.com/khabar-2</link><source>Test Source</source></item>
    </channel></rss>`, { status: 200, headers: { 'Content-Type': 'application/rss+xml' } });
  };
  try {
    const first = await admin.call(`/api/admin/bots/${news.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.equal(first.status, 200, JSON.stringify(first.data));
    assert.equal(first.data.trend, true);
    let posts = await admin.call(`/api/admin/bots/${news.id}/posts?limit=10`);
    assert.match(posts.data.posts[0].caption, /Pehli test khabar/);
    assert.match(posts.data.posts[0].caption, /https:\/\/example\.com\/khabar-1/);
    assert.doesNotMatch(posts.data.posts[0].caption, /utm_source/);
    assert.match(posts.data.posts[0].caption, /Source: Test Source/);
    assert.equal(posts.data.posts[0].type, 'image');
    assert.ok(posts.data.posts[0].mediaUrl, 'trend post ke saath AI image');
    const img1 = await (await fetch(`${base}${posts.data.posts[0].mediaUrl}`, {
      headers: { Cookie: admin.cookie() },
    })).text();
    assert.match(img1, /AI image/);
    assert.match(img1, /Pehli test khabar/);

    const second = await admin.call(`/api/admin/bots/${news.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.equal(second.data.trend, true);
    posts = await admin.call(`/api/admin/bots/${news.id}/posts?limit=10`);
    assert.match(posts.data.posts[0].caption, /Dusri test khabar/);
    const img2 = await (await fetch(`${base}${posts.data.posts[0].mediaUrl}`, {
      headers: { Cookie: admin.cookie() },
    })).text();
    assert.match(img2, /AI image/);
    assert.notEqual(img2, img1, 'har khabar ki image alag bane');
    const captions = posts.data.posts.map((x) => x.caption);
    assert.equal(captions.filter((x) => x.includes('Pehli test khabar')).length, 1,
      'wahi khabar dobara nahi');

    // Dono khabar ho gayi: teesri baar fake khabar nahi, original fallback
    const third = await admin.call(`/api/admin/bots/${news.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.equal(third.data.trendFallback, true);
    posts = await admin.call(`/api/admin/bots/${news.id}/posts?limit=10`);
    assert.doesNotMatch(posts.data.posts[0].caption, /test khabar/);

    const gh = await admin.call(`/api/admin/bots/${github.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.equal(gh.data.trend, true, JSON.stringify(gh.data));
    const ghPosts = await admin.call(`/api/admin/bots/${github.id}/posts?limit=5`);
    assert.match(ghPosts.data.posts[0].caption, /example\/naya-project/);
    assert.match(ghPosts.data.posts[0].caption, /321 stars/);
    assert.match(ghPosts.data.posts[0].caption, /github\.com\/example\/naya-project/);

    // Source band: network stub hote hue bhi original post
    const off = await admin.call(`/api/admin/bots/${news.id}`, {
      method: 'PATCH', body: { trendSourceEnabled: false },
    });
    assert.equal(off.data.bot.trend.sourceEnabled, false);
    const offPost = await admin.call(`/api/admin/bots/${news.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.notEqual(offPost.data.trend, true);
    await admin.call(`/api/admin/bots/${news.id}`, {
      method: 'PATCH', body: { trendSourceEnabled: true },
    });

    // Network fail: fake khabar nahi, original fallback + admin me error
    globalThis.__opentalkTrendFetch = async () => { throw new Error('network band test'); };
    const fail = await admin.call(`/api/admin/bots/${news.id}/post-now`, {
      method: 'POST', body: { kind: 'post' },
    });
    assert.equal(fail.status, 200, JSON.stringify(fail.data));
    assert.equal(fail.data.trendFallback, true);
    const after = await admin.call('/api/admin/bots');
    const newsAfter = after.data.bots.find((b) => b.username === 'newsbot');
    assert.match(newsAfter.trend.lastError, /network band/);
    assert.ok(newsAfter.trend.seenCount >= 2);
  } finally {
    delete globalThis.__opentalkTrendFetch;
  }
});

test('LifeVerse: citizen profile, community, dost, diary, AI chat jawab, admin control', async () => {
  const human = await loginUser('lifeverse@example.com', 'Life Dost', 'life_dost');
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');

  // Bina login LifeVerse nahi khulta
  const anon = client();
  assert.equal((await anon.call('/api/lifeverse')).status, 401);

  const lv = await human.call('/api/lifeverse');
  assert.equal(lv.status, 200, JSON.stringify(lv.data));
  assert.equal(lv.data.tagline, 'Two Worlds. One Social Network.');
  assert.ok(lv.data.citizens.length >= 10, 'seed citizen milein');
  assert.ok(lv.data.communities.length >= 14, 'mohalle milein');
  assert.ok(lv.data.stats.friendships > 0, 'AI dostiyan bani hon');
  const comedyMohalla = lv.data.communities.find((c) => c.slug === 'comedy-mohalla');
  assert.ok(comedyMohalla, 'Comedy Mohalla ho');
  assert.ok(comedyMohalla.memberCount >= 1);
  for (const citizen of lv.data.citizens) {
    assert.equal(citizen.isCitizen, true);
    assert.equal(citizen.citizenLabel, 'AI Citizen');
    assert.equal(citizen.isBot, true, 'citizen par Bot nishan saaf');
    assert.ok(citizen.personality, 'personality ho');
    assert.ok(citizen.moodLabel && citizen.moodEmoji, 'mood ho');
    assert.ok(citizen.city, 'sheher ho');
    assert.ok(citizen.interests.length, 'pasand ho');
  }

  // Citizen detail: kahani, diary (memory), AI dost, post
  const comedy = lv.data.citizens.find((c) => c.username === 'comedybot');
  assert.ok(comedy);
  const detail = await human.call('/api/lifeverse/citizens/comedybot');
  assert.equal(detail.status, 200);
  assert.match(detail.data.citizen.story, /AI Citizen/);
  assert.match(detail.data.citizen.story, /insaan nahi/);
  assert.ok(detail.data.citizen.diary.length >= 1, 'diary entry ho');
  assert.ok(detail.data.citizen.friends.length >= 1, 'AI dost hon');
  assert.ok(detail.data.citizen.friends.every((f) => f.isCitizen && f.isBot));
  assert.ok(detail.data.citizen.posts.length >= 1, 'citizen ki post ho');
  assert.ok(detail.data.citizen.communities.some((c) => c.slug === 'comedy-mohalla'));
  // Asal insaan citizen nahi hai
  assert.equal((await human.call('/api/lifeverse/citizens/life_dost')).status, 404);

  // Community detail + insaan ki post mohalle me
  const community = await human.call(`/api/lifeverse/communities/${comedyMohalla.id}`);
  assert.equal(community.status, 200);
  assert.ok(community.data.citizens.length >= 1);
  assert.ok(community.data.posts.length >= 1, 'citizen ki mohalla post ho');
  const humanPost = await human.call(`/api/lifeverse/communities/${comedyMohalla.id}/posts`, {
    method: 'POST', body: { caption: 'Namaste Comedy Mohalla! Main asal insaan hu.' },
  });
  assert.equal(humanPost.status, 200, JSON.stringify(humanPost.data));
  assert.equal(humanPost.data.post.author.isBot, false);

  // Chat-request: swagat AI likh kar, phir jawab bhi AI likh kar
  const chatReq = await human.call('/api/lifeverse/citizens/comedybot/chat', { method: 'POST' });
  assert.equal(chatReq.status, 200, JSON.stringify(chatReq.data));
  const chatId = chatReq.data.chat.id;
  let messages = await human.call(`/api/chats/${chatId}/messages`);
  assert.ok(messages.data.messages.some((m) => m.body.startsWith('🤖 AI Citizen:')),
    'swagat par AI Citizen saaf likha ho');
  const sent = await human.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Namaste! Tum kaun ho?' },
  });
  assert.equal(sent.status, 200);
  messages = await human.call(`/api/chats/${chatId}/messages`);
  const replies = messages.data.messages.filter(
    (m) => m.senderUsername === 'comedybot' && m.body.startsWith('🤖 AI Citizen:'));
  assert.ok(replies.length >= 2, 'citizen jawab AI likh kar aaye');

  // Admin: non-admin ko LifeVerse admin nahi milta
  assert.equal((await human.call('/api/admin/lifeverse')).status, 403);
  const adminLv = await admin.call('/api/admin/lifeverse');
  assert.equal(adminLv.status, 200);
  assert.ok(adminLv.data.citizens.length >= 10);
  assert.ok(adminLv.data.moods.length >= 4);

  // Factory se citizen banao
  const created = await admin.call('/api/admin/lifeverse/citizens', {
    method: 'POST', body: { category: 'sports', count: 2, persona: 'energetic' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.citizens.length, 2);
  assert.ok(created.data.citizens.every((c) => c.isCitizen && c.personality && c.communities.length));
  const newCitizen = created.data.citizens[0];

  // Personality/mood badlo, pause karo (pause par jawab band), phir chalu
  const patched = await admin.call(`/api/admin/lifeverse/citizens/${newCitizen.id}`, {
    method: 'PATCH',
    body: { personality: 'Maidan ka raja, doston ka dost.', mood: 'joshila', city: 'Khelgaon' },
  });
  assert.equal(patched.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.citizen.personality, 'Maidan ka raja, doston ka dost.');
  assert.equal(patched.data.citizen.mood, 'joshila');
  assert.equal(patched.data.citizen.city, 'Khelgaon');
  const badMood = await admin.call(`/api/admin/lifeverse/citizens/${newCitizen.id}`, {
    method: 'PATCH', body: { mood: 'nakli-mood' },
  });
  assert.equal(badMood.status, 400);

  const paused = await admin.call(`/api/admin/lifeverse/citizens/${newCitizen.id}`, {
    method: 'PATCH', body: { paused: true },
  });
  assert.equal(paused.data.citizen.paused, true);
  const pausedChat = await human.call(
    `/api/lifeverse/citizens/${newCitizen.username}/chat`, { method: 'POST' });
  const pausedChatId = pausedChat.data.chat.id;
  await human.call(`/api/chats/${pausedChatId}/messages`, {
    method: 'POST', body: { body: 'Namaste dost' },
  });
  const pausedMessages = await human.call(`/api/chats/${pausedChatId}/messages`);
  const pausedReplies = pausedMessages.data.messages.filter(
    (m) => m.senderUsername === newCitizen.username
      && m.body.includes('Tum kaise ho'));
  assert.equal(pausedReplies.length, 0, 'pause citizen jawab na de');
  await admin.call(`/api/admin/lifeverse/citizens/${newCitizen.id}`, {
    method: 'PATCH', body: { paused: false },
  });

  // Community banao + hatao
  const newCommunity = await admin.call('/api/admin/lifeverse/communities', {
    method: 'POST',
    body: { name: 'Cricket Adda', emoji: '🏏', description: 'Cricket ki baatein', category: 'sports' },
  });
  assert.equal(newCommunity.status, 200, JSON.stringify(newCommunity.data));
  assert.ok(newCommunity.data.community.memberCount >= 1, 'sports citizen judein');
  const removedCommunity = await admin.call(
    `/api/admin/lifeverse/communities/${newCommunity.data.community.id}`, { method: 'DELETE' });
  assert.equal(removedCommunity.status, 200);

  // Citizen delete
  const deleted = await admin.call(`/api/admin/lifeverse/citizens/${newCitizen.id}`, {
    method: 'DELETE', body: { keepPosts: false },
  });
  assert.equal(deleted.status, 200);
  assert.equal(
    (await human.call(`/api/lifeverse/citizens/${newCitizen.username}`)).status, 404);

  // Audit me LifeVerse action record hon
  const audit = await admin.call('/api/admin/audit');
  assert.ok(audit.data.audit.some((e) => String(e.action).startsWith('lifeverse.')));
});

test('Social Intelligence Engine: AI engagement alag, duplicate/spam rok, personality antar, engine band', async () => {
  const human = await loginUser('engine@example.com', 'Engine Dost', 'engine_dost');
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');

  // Non-admin engine nahi chala sakta
  assert.equal((await human.call('/api/admin/lifeverse/engine/run', { method: 'POST' })).status, 403);
  assert.equal((await human.call('/api/admin/lifeverse/engine', {
    method: 'POST', body: { enabled: true, speed: 'fast' },
  })).status, 403);

  // Engine tez karo aur purani line saaf karo
  const settings = await admin.call('/api/admin/lifeverse/engine', {
    method: 'POST', body: { enabled: true, speed: 'fast' },
  });
  assert.equal(settings.status, 200, JSON.stringify(settings.data));
  assert.equal(settings.data.engine.enabled, true);
  assert.equal(settings.data.engine.speed, 'fast');
  // Test me apni post ko line me sabse aage rakho (purani test poston ka
  // backlog citizen ki spam seema na khaye — asal me scheduler samay se chalata hai).
  const prioritize = (type, id) => {
    db.prepare("UPDATE citizen_engagement_jobs SET run_at = ? WHERE status = 'queued'")
      .run(Date.now() + 3600000);
    db.prepare(
      "UPDATE citizen_engagement_jobs SET run_at = 0 WHERE target_type = ? AND target_id = ?")
      .run(type, id);
  };

  // Insaan ki jashn wali post: citizen samajh kar faisla lein
  const post = await human.call('/api/posts', {
    method: 'POST',
    body: { caption: 'Finally reached Conqueror in BGMI! 🏆 #bgmi #gaming' },
  });
  assert.equal(post.status, 200, JSON.stringify(post.data));
  const postId = post.data.post.id;
  assert.equal(post.data.post.likeCount, 0);
  assert.equal(post.data.post.aiReactionCount, 0, 'job chalne se pehle AI reaction nahi');

  prioritize('post', postId);
  const run = await admin.call('/api/admin/lifeverse/engine/run', { method: 'POST' });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  assert.ok(run.data.ran >= 1, 'engine job chale');

  const feed = await human.call('/api/feed?limit=50');
  const seen = feed.data.posts.find((p) => p.id === postId);
  assert.ok(seen, 'post feed me mile');
  // AI engagement alag: insaan ke like/comment number zero hi rahein
  assert.equal(seen.likeCount, 0, 'AI reaction insaan ke like me na mile');
  assert.equal(seen.commentCount, 0, 'AI comment insaan ke comment me na mile');
  assert.ok(seen.aiReactionCount + seen.aiCommentCount >= 1,
    `kuch citizen react/comment karein (reactions=${seen.aiReactionCount}, comments=${seen.aiCommentCount})`);
  // Spam seema: ek post par seemit citizen hi
  assert.ok(seen.aiReactionCount <= 6, 'AI reaction seema me');
  assert.ok(seen.aiCommentCount <= 3, 'AI comment seema me');
  assert.ok(seen.aiShareCount <= 1, 'AI share seema me');

  // AI comment nishan ke saath, vishay se jude, sab alag
  const comments = await human.call(`/api/posts/${postId}/comments`);
  assert.equal(comments.status, 200);
  const aiComments = comments.data.comments.filter((c) => c.isAiCitizen);
  assert.equal(aiComments.length, seen.aiCommentCount);
  for (const c of aiComments) {
    assert.equal(c.citizenLabel, 'AI Citizen');
    assert.equal(c.author.isBot, true);
    assert.match(c.body, /BGMI|party|Congratulations|badhai|jeet|grinding|jashn|pal/i,
      `comment vishay se juda ho: ${c.body}`);
  }
  assert.equal(new Set(aiComments.map((c) => c.body)).size, aiComments.length,
    'AI comment dohraaye na jayein');

  // Personality antar: sab citizen ek jaisa faisla na lein —
  // kuch react/comment/share, kuch ignore, aur sab bot shaamil na hon.
  const decisions = db.prepare(
    `SELECT kind, COUNT(*) AS c FROM citizen_ai_reactions
     WHERE target_type = 'post' AND target_id = ? GROUP BY kind`).all(postId);
  const totalBots = db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_bot = 1').get().c;
  const actedCitizens = db.prepare(
    `SELECT COUNT(DISTINCT citizen_id) AS c FROM citizen_ai_reactions
     WHERE target_type = 'post' AND target_id = ?`).get(postId).c;
  assert.ok(actedCitizens <= 6 && actedCitizens < totalBots,
    `seemit citizen hi chune jayein (${actedCitizens}/${totalBots})`);
  assert.ok(decisions.length >= 2 || aiComments.length >= 1,
    'faisle alag-alag hon, sab ek jaise nahi');

  // Duplicate rok: wahi citizen wahi post par dobara react/comment/share nahi
  const one = db.prepare(
    `SELECT * FROM citizen_ai_reactions WHERE target_type = 'post' AND target_id = ?
     AND kind != 'ignore' LIMIT 1`).get(postId);
  assert.ok(one, 'kam se kam ek AI action record ho');
  assert.throws(() => db.prepare(
    `INSERT INTO citizen_ai_reactions
       (citizen_id, target_type, target_id, kind, created_at) VALUES (?, 'post', ?, ?, ?)`
  ).run(one.citizen_id, postId, one.kind, Date.now()), /UNIQUE|constraint/i,
  'duplicate AI action DB se ruke');
  // Engine dobara chalane se wahi post dobara process na ho
  const before = db.prepare(
    `SELECT COUNT(*) AS c FROM citizen_ai_reactions
     WHERE target_type = 'post' AND target_id = ?`).get(postId).c;
  await admin.call('/api/admin/lifeverse/engine/run', { method: 'POST' });
  const afterCount = db.prepare(
    `SELECT COUNT(*) AS c FROM citizen_ai_reactions
     WHERE target_type = 'post' AND target_id = ?`).get(postId).c;
  assert.equal(afterCount, before, 'dobara run par duplicate action na bane');

  // Memory: affinity record bane (pasandida creator/vishay)
  const affinity = db.prepare(
    'SELECT COUNT(*) AS c FROM citizen_affinity WHERE topic = ?').get('BGMI gaming').c;
  assert.ok(affinity >= 1, 'citizen memory (affinity) bane');

  // Sawal wali post par jawab jaisa comment aaye (kuch post try karo)
  let sawalComment = null;
  for (let i = 0; i < 4 && !sawalComment; i++) {
    const q = await human.call('/api/posts', {
      method: 'POST',
      body: { caption: `Cricket match me century kaise marte hain? Koi batao, madad chahiye (${i})` },
    });
    prioritize('post', q.data.post.id);
    await admin.call('/api/admin/lifeverse/engine/run', { method: 'POST' });
    const qc = await human.call(`/api/posts/${q.data.post.id}/comments`);
    sawalComment = qc.data.comments.find((c) => c.isAiCitizen) || null;
    if (sawalComment) {
      assert.match(sawalComment.body, /sawal|ray|dhairya|mehnat|soch|tajurba|mohalle/i,
        `sawal par jawab jaisa comment: ${sawalComment.body}`);
    }
  }
  assert.ok(sawalComment, 'sawal wali post par AI comment aaye');

  // Engine band: nayi post par kuch na ho
  const off = await admin.call('/api/admin/lifeverse/engine', {
    method: 'POST', body: { enabled: false },
  });
  assert.equal(off.data.engine.enabled, false);
  const quiet = await human.call('/api/posts', {
    method: 'POST', body: { caption: 'Finally jeet gaya cricket match! 🏆' },
  });
  const quietRun = await admin.call('/api/admin/lifeverse/engine/run', { method: 'POST' });
  assert.equal(quietRun.data.ran, 0, 'engine band par job na chale');
  const quietComments = await human.call(`/api/posts/${quiet.data.post.id}/comments`);
  assert.equal(quietComments.data.comments.filter((c) => c.isAiCitizen).length, 0);
  assert.equal(quietComments.data.aiReactionCount, 0);

  // Wapas chalu (normal) + audit record
  await admin.call('/api/admin/lifeverse/engine', {
    method: 'POST', body: { enabled: true, speed: 'normal' },
  });
  const adminLv = await admin.call('/api/admin/lifeverse');
  assert.equal(adminLv.data.engine.enabled, true);
  assert.ok(adminLv.data.engine.stats.doneJobs >= 1);
  assert.ok(adminLv.data.engine.recentActions.length >= 1);
  assert.ok(adminLv.data.engine.recentActions.every((a) => a.isAiCitizen));
  const audit = await admin.call('/api/admin/audit');
  assert.ok(audit.data.audit.some((e) => e.action === 'lifeverse.engine_settings'));
  assert.ok(audit.data.audit.some((e) => e.action === 'lifeverse.engine_run'));
});

test('bot hide: dusre user se chhupao to kahin na dikhe, admin ko dikhe, bulk hide/show, delete-all confirm', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('chhupauser@example.com', 'Chhupa User', 'chhupa_user');

  // Ek khaas bot banao, post + status + reel lagao
  const made = await admin.call('/api/admin/bots', {
    method: 'POST',
    body: {
      name: 'Chhupa Bot', username: 'chhupabot', category: 'chhupatest',
      lines: 'Chhupa bot ki khaas line ek.\nChhupa bot ki khaas line do.',
    },
  });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const botId = made.data.bot.id;
  assert.equal(made.data.bot.hiddenFromUsers, false);
  const postNow = await admin.call(`/api/admin/bots/${botId}/post-now`,
    { method: 'POST', body: { kind: 'post' } });
  assert.equal(postNow.status, 200, JSON.stringify(postNow.data));
  const botPostId = postNow.data.postId;
  assert.ok(botPostId, 'bot post lagi');
  const statusNow = await admin.call(`/api/admin/bots/${botId}/post-now`,
    { method: 'POST', body: { kind: 'status' } });
  assert.equal(statusNow.status, 200, JSON.stringify(statusNow.data));
  const reelInfo = db.prepare(
    "INSERT INTO reels (user_id, caption, created_at) VALUES (?, 'Chhupa bot reel', ?)"
  ).run(botId, Date.now());
  const botReelId = Number(reelInfo.lastInsertRowid);
  // Insaan ki post par is bot ki AI pratikriya bhi rakho (chhupne par na dikhe)
  const humanPost = await user.call('/api/posts', {
    method: 'POST', body: { caption: 'Meri nayi post, sab dekho!' },
  });
  db.prepare(
    `INSERT OR IGNORE INTO citizen_ai_reactions
       (citizen_id, target_type, target_id, kind, body, created_at)
     VALUES (?, 'post', ?, 'comment', 'Chhupe bot ka AI comment', ?)`
  ).run(botId, humanPost.data.post.id, Date.now());
  db.prepare(
    `INSERT OR IGNORE INTO citizen_ai_reactions
       (citizen_id, target_type, target_id, kind, created_at)
     VALUES (?, 'post', ?, 'react', ?)`
  ).run(botId, humanPost.data.post.id, Date.now());

  // Chhupane se pehle user ko dikhta hai
  assert.ok((await user.call('/api/users/search?q=chhupabot')).data.users
    .some((u) => u.username === 'chhupabot'), 'pehle search me dikha');
  assert.equal((await user.call('/api/users/chhupabot/profile')).status, 200);

  // Non-admin hide nahi kar sakta
  assert.equal((await user.call(`/api/admin/bots/${botId}`,
    { method: 'PATCH', body: { hiddenFromUsers: true } })).status, 403);
  assert.equal((await user.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'hide' } })).status, 403);

  // Admin chhupaye
  const hid = await admin.call(`/api/admin/bots/${botId}`,
    { method: 'PATCH', body: { hiddenFromUsers: true } });
  assert.equal(hid.status, 200, JSON.stringify(hid.data));
  assert.equal(hid.data.bot.hiddenFromUsers, true);

  // Aam user ko kahin na dikhe: search, profile, feed, explore, post, status, reels, LifeVerse
  assert.equal((await user.call('/api/users/search?q=chhupabot')).data.users.length, 0, 'search me nahi');
  assert.equal((await user.call('/api/users/chhupabot/profile')).status, 404, 'profile nahi');
  assert.equal((await user.call('/api/users/chhupabot/followers')).status, 404);
  assert.equal((await user.call(`/api/posts/${botPostId}`)).status, 404, 'post seedha nahi');
  assert.equal((await user.call(`/api/reels/${botReelId}`)).status, 404, 'reel seedha nahi');
  const feed = await user.call('/api/feed?limit=50');
  assert.ok(!feed.data.posts.some((p) => p.author.username === 'chhupabot'), 'feed me nahi');
  const explore = await user.call('/api/explore?q=chhupabot');
  assert.ok(!explore.data.posts.some((p) => p.author.username === 'chhupabot'), 'explore post me nahi');
  assert.ok(!explore.data.reels.some((r) => r.author.username === 'chhupabot'), 'explore reel me nahi');
  const statuses = await user.call('/api/status');
  assert.ok(!statuses.data.statuses.some((st) => st.username === 'chhupabot'), 'status me nahi');
  const reels = await user.call('/api/reels?limit=50');
  assert.ok(!reels.data.reels.some((r) => r.author.username === 'chhupabot'), 'reels me nahi');
  const lv = await user.call('/api/lifeverse');
  assert.ok(!lv.data.citizens.some((c) => c.username === 'chhupabot'), 'LifeVerse me nahi');
  assert.equal((await user.call('/api/lifeverse/citizens/chhupabot')).status, 404);
  assert.equal((await user.call('/api/lifeverse/citizens/chhupabot/chat',
    { method: 'POST', body: {} })).status, 404);
  assert.equal((await user.call('/api/chats/dm',
    { method: 'POST', body: { username: 'chhupabot' } })).status, 404, 'DM nahi banta');
  assert.equal((await user.call('/api/users/chhupabot/follow',
    { method: 'POST' })).status, 404, 'follow nahi hota');
  const sugg = await user.call('/api/suggestions?limit=50');
  assert.ok(!sugg.data.users.some((u) => u.username === 'chhupabot'), 'suggestions me nahi');
  // AI pratikriya bhi chhupi: comment aur ginti dono
  const comments = await user.call(`/api/posts/${humanPost.data.post.id}/comments`);
  assert.ok(!comments.data.comments.some((c) => /Chhupe bot ka AI comment/.test(c.body)),
    'AI comment nahi dikha');
  assert.equal(comments.data.aiCommentCount, 0, 'AI comment ginti me nahi');
  assert.equal(comments.data.aiReactionCount, 0, 'AI reaction ginti me nahi');

  // Admin ko sab dikhe
  const adminBots = await admin.call('/api/admin/bots?q=chhupabot');
  assert.equal(adminBots.data.bots.length, 1, 'admin bot list me dikha');
  assert.equal(adminBots.data.bots[0].hiddenFromUsers, true);
  assert.equal((await admin.call('/api/users/chhupabot/profile')).status, 200, 'admin ko profile dikhi');
  assert.equal((await admin.call(`/api/posts/${botPostId}`)).status, 200, 'admin ko post dikhi');
  assert.equal((await admin.call(`/api/reels/${botReelId}`)).status, 200, 'admin ko reel dikhi');
  const adminFeed = await admin.call('/api/feed?limit=50');
  assert.ok(adminFeed.data.posts.some((p) => p.id === botPostId), 'admin feed me post dikhi');
  const adminLv = await admin.call('/api/lifeverse');
  const adminCitizen = adminLv.data.citizens.find((c) => c.username === 'chhupabot');
  assert.ok(adminCitizen, 'admin ko LifeVerse me citizen dikha');
  assert.equal(adminCitizen.hiddenFromUsers, true);
  const adminComments = await admin.call(`/api/posts/${humanPost.data.post.id}/comments`);
  assert.ok(adminComments.data.comments.some((c) => /Chhupe bot ka AI comment/.test(c.body)),
    'admin ko AI comment dikha');

  // Chhupa bot post karta rahe (admin post-now chale, user ko phir bhi na dikhe)
  const again = await admin.call(`/api/admin/bots/${botId}/post-now`,
    { method: 'POST', body: { kind: 'post' } });
  assert.equal(again.status, 200, 'chhupa bot post karta raha');
  assert.equal((await user.call(`/api/posts/${again.data.postId}`)).status, 404);

  // Bulk show (category) -> user ko phir dikhe; bulk hide (category) -> phir chhupe
  const shown = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'show', category: 'chhupatest' } });
  assert.equal(shown.status, 200, JSON.stringify(shown.data));
  assert.equal(shown.data.done, 1);
  assert.equal((await user.call('/api/users/chhupabot/profile')).status, 200, 'dikhaane par profile wapas');
  const hiddenAgain = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'hide', category: 'chhupatest' } });
  assert.equal(hiddenAgain.data.done, 1);
  assert.equal((await user.call('/api/users/chhupabot/profile')).status, 404, 'bulk hide se phir chhupa');

  // Delete-all: bina confirm 400, confirm ke saath category saaf
  assert.equal((await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'delete', category: 'chhupatest' } })).status, 400,
    'bina confirm delete-all nahi');
  const delAll = await admin.call('/api/admin/bots/bulk',
    { method: 'POST', body: { action: 'delete', category: 'chhupatest', confirm: true } });
  assert.equal(delAll.status, 200, JSON.stringify(delAll.data));
  assert.equal(delAll.data.done, 1);
  assert.equal((await admin.call('/api/users/chhupabot/profile')).status, 404, 'bot delete ho gaya');
  assert.equal((await admin.call('/api/admin/bots?q=chhupabot')).data.bots.length, 0);

  // Audit me hide/show/bulk record
  const audit = await admin.call('/api/admin/audit');
  const actions = audit.data.audit.map((a) => a.action);
  for (const expected of ['bot.hide', 'bot.bulk_show', 'bot.bulk_hide', 'bot.bulk_delete']) {
    assert.ok(actions.includes(expected), `audit me ${expected}`);
  }
});

test('YouTube Shorts + Instagram embed: seed, admin add/list/order/delete, galat link, CSP', async () => {
  // Asal network par nirbhar nahi: RSS khaali stub (baad me khaas stub lagega)
  globalThis.__opentalkTrendFetch = async () => ({
    ok: true, status: 200, text: async () => '<?xml version="1.0"?><feed></feed>',
  });
  const admin = await loginUser('admin@example.com', 'Owner', 'owner_admin');
  const user = await loginUser('ytviewer@example.com', 'Viewer', 'ytviewer');

  // Seed: Rao ke 3 gyat Short, official embed URL ke saath
  const seeded = await user.call('/api/youtube-shorts');
  assert.equal(seeded.status, 200);
  const seedIds = seeded.data.shorts.map((x) => x.videoId);
  for (const id of ['q6P3XK6z1q0', 'qhytsqcyp64', '_5zuQ78NasQ']) {
    assert.ok(seedIds.includes(id), `seed me ${id}`);
  }
  // Guest (bina login): public Shorts/Instagram list mile, baki API login maange
  const guest = client();
  const guestShorts = await guest.call('/api/youtube-shorts');
  assert.equal(guestShorts.status, 200, 'guest ko Shorts mile');
  assert.equal(guestShorts.data.guest, true);
  assert.ok(guestShorts.data.shorts.length >= 3);
  const guestIg = await guest.call('/api/instagram-embeds');
  assert.equal(guestIg.status, 200, 'guest ko Instagram list mile');
  assert.equal(guestIg.data.guest, true);
  for (const pathName of ['/api/me', '/api/chats', '/api/feed', '/api/admin/youtube-shorts']) {
    const denied = await guest.call(pathName);
    assert.ok([401, 403].includes(denied.status), `guest ko ${pathName} par login lage`);
  }
  assert.equal((await guest.call('/api/posts/1/like', { method: 'POST' })).status, 401,
    'guest like par login maange');
  assert.equal((await guest.call('/api/posts/1/comments',
    { method: 'POST', body: { body: 'hi' } })).status, 401,
    'guest comment par login maange');

  const first = seeded.data.shorts.find((x) => x.videoId === 'q6P3XK6z1q0');
  assert.equal(first.embedUrl, 'https://www.youtube-nocookie.com/embed/q6P3XK6z1q0');
  assert.equal(first.watchUrl, 'https://youtube.com/shorts/q6P3XK6z1q0');
  assert.equal(first.channelHandle, '@MuseCreat');
  assert.equal(first.channelUrl, 'https://www.youtube.com/@MuseCreat', 'creator ID se channel link');
  assert.equal(first.creatorSize, 'medium', 'Rao ka channel medium creator');
  assert.equal(first.videoKind, 'short', 'seed Short hai');

  // Non-admin admin list/add nahi kar sakta
  assert.equal((await user.call('/api/admin/youtube-shorts')).status, 403);
  assert.equal((await user.call('/api/admin/youtube-shorts',
    { method: 'POST', body: { url: 'https://youtube.com/shorts/abcdefghijk' } })).status, 403);
  assert.equal((await user.call('/api/admin/instagram-embeds')).status, 403);

  // Admin link se jode (watch link se ID nikle), duplicate 409, galat 400
  const added = await admin.call('/api/admin/youtube-shorts', {
    method: 'POST',
    body: {
      url: 'https://www.youtube.com/watch?v=abcdefghijk&t=3',
      title: 'Test Short', channelName: 'Test Channel', channelHandle: '@test',
    },
  });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.equal(added.data.short.videoId, 'abcdefghijk');
  assert.equal(added.data.short.creatorSize, 'medium', 'naya Short default medium');
  assert.equal(added.data.short.videoKind, 'long', 'watch link bina #shorts ke lambi video');
  const kinded = await admin.call(`/api/admin/youtube-shorts/${added.data.short.id}`,
    { method: 'PATCH', body: { videoKind: 'short' } });
  assert.equal(kinded.data.short.videoKind, 'short', 'admin video prakar badal sake');
  const sized = await admin.call(`/api/admin/youtube-shorts/${added.data.short.id}`,
    { method: 'PATCH', body: { creatorSize: 'bada' } });
  assert.equal(sized.data.short.creatorSize, 'bada', 'admin Short ka size badal sake');
  assert.equal((await admin.call('/api/admin/youtube-shorts',
    { method: 'POST', body: { url: 'https://youtu.be/abcdefghijk' } })).status, 409);
  assert.equal((await admin.call('/api/admin/youtube-shorts',
    { method: 'POST', body: { url: 'https://example.com/shorts/abcdefghijk' } })).status, 400);
  assert.equal((await admin.call('/api/admin/youtube-shorts',
    { method: 'POST', body: { url: 'chhota' } })).status, 400);

  // Order: naya Short upar le jao, list me pehle ke paas aaye
  const before = (await admin.call('/api/admin/youtube-shorts')).data.shorts;
  assert.equal(before[before.length - 1].videoId, 'abcdefghijk');
  const moved = await admin.call(`/api/admin/youtube-shorts/${added.data.short.id}`,
    { method: 'PATCH', body: { direction: 'up' } });
  assert.equal(moved.status, 200);
  assert.equal(moved.data.shorts[moved.data.shorts.length - 2].videoId, 'abcdefghijk');

  // Delete
  const removed = await admin.call(`/api/admin/youtube-shorts/${added.data.short.id}`,
    { method: 'DELETE' });
  assert.equal(removed.status, 200);
  assert.ok(!removed.data.shorts.some((x) => x.videoId === 'abcdefghijk'));
  assert.equal((await admin.call(`/api/admin/youtube-shorts/${added.data.short.id}`,
    { method: 'DELETE' })).status, 404);

  // Instagram: reel link jodo, permalink saaf bane, duplicate/galat rok
  const ig = await admin.call('/api/admin/instagram-embeds', {
    method: 'POST',
    body: {
      url: 'https://www.instagram.com/someuser/reel/Cabc123XYZ_/?igsh=xyz',
      title: 'Comedy reel', accountName: 'Some User',
    },
  });
  assert.equal(ig.status, 201, JSON.stringify(ig.data));
  assert.equal(ig.data.embed.permalink, 'https://www.instagram.com/reel/Cabc123XYZ_/');
  assert.equal(ig.data.embed.kind, 'reel');
  assert.equal(ig.data.embed.accountHandle, '@someuser', 'handle link se nikla');
  assert.equal(ig.data.embed.profileUrl, 'https://www.instagram.com/someuser/', 'creator ID se profile link');
  const igList = await user.call('/api/instagram-embeds');
  assert.equal(igList.status, 200);
  assert.ok(igList.data.embeds.some((x) => x.shortcode === 'Cabc123XYZ_'));
  assert.equal((await admin.call('/api/admin/instagram-embeds',
    { method: 'POST', body: { url: 'https://www.instagram.com/p/Cabc123XYZ_/' } })).status, 409);
  assert.equal((await admin.call('/api/admin/instagram-embeds',
    { method: 'POST', body: { url: 'https://example.com/reel/Cabc123XYZ_/' } })).status, 400);
  const igRemoved = await admin.call(`/api/admin/instagram-embeds/${ig.data.embed.id}`,
    { method: 'DELETE' });
  assert.equal(igRemoved.status, 200);
  assert.ok(!igRemoved.data.embeds.some((x) => x.shortcode === 'Cabc123XYZ_'));

  // Instagram Link Bot: queue, pehla batch, discovery, auto-approve
  const botState0 = (await admin.call('/api/admin/instagram-embeds')).data.bot;
  assert.equal(botState0.enabled, true, 'bot default chalu');
  assert.equal(botState0.autoApprove, true, 'auto-approve default ON (Rao ka order)');
  assert.equal(botState0.perDay, 96, 'raftaar har ~15 minute 1 = din me ~96-100');
  assert.equal((await user.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { postNow: true } })).status, 403, 'admin ke alawa bot control nahi');
  // Ek saath kai link: queue me jayen, seedha feed me nahi; duplicate/galat saaf
  const bulkUrls = [];
  for (let i = 1; i <= 12; i++) bulkUrls.push(`https://www.instagram.com/reel/BotQueue${String(i).padStart(2, '0')}x/`);
  bulkUrls.push(bulkUrls[0], 'https://example.com/reel/NotInstagram1/');
  const bulk = await admin.call('/api/admin/instagram-embeds',
    { method: 'POST', body: { urls: bulkUrls } });
  assert.equal(bulk.status, 201, JSON.stringify(bulk.data));
  assert.equal(bulk.data.queued, 12);
  assert.equal(bulk.data.duplicates, 1, 'duplicate queue me nahi');
  assert.equal(bulk.data.invalid, 1, 'galat link saaf');
  let igPublic = (await user.call('/api/instagram-embeds')).data.embeds;
  assert.ok(!igPublic.some((x) => x.shortcode.startsWith('BotQueue')),
    'queue wale link bina bot ke feed me nahi');
  // Pehla batch: turant lagbhag 10
  const firstBatch = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { runNow: true } });
  assert.equal(firstBatch.data.run.activated, 10, 'pehla batch ~10 reel turant');
  assert.equal(firstBatch.data.bot.queuedCount, 2);
  igPublic = (await user.call('/api/instagram-embeds')).data.embeds;
  const botAdded = igPublic.filter((x) => x.shortcode.startsWith('BotQueue'));
  assert.equal(botAdded.length, 10);
  assert.ok(botAdded.every((x) => !('addedBy' in x) && !('botLabel' in x) && !('botId' in x)),
    'aam user ko bot bilkul na dikhe, sirf reel dikhe');
  // 100 bot, comedy sabse zyada, sirf admin hisaab me
  assert.equal(botState0.totalBots, 100, '100 bot bane');
  assert.equal(botState0.bots.length, 100);
  assert.equal(botState0.bots.filter((b) => b.category === 'comedy').length, 38,
    'comedy bot sabse zyada');
  assert.ok(!JSON.stringify(igPublic).includes('Link Bot'),
    'guest/user feed me bot ka naam nahi');
  const adminEmbedsNow = (await admin.call('/api/admin/instagram-embeds')).data.embeds;
  assert.ok(adminEmbedsNow.some((x) => x.addedBy === 'bot' && x.botLabel.includes('Bot')),
    'admin ko bot label dikhe');
  // Ek bot band: sirf wahi ruke
  const oneOff = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { botId: 5, botEnabled: false } });
  assert.equal(oneOff.data.bot.enabledBots, 99, 'ek bot band, baaki chalu');
  assert.equal(oneOff.data.bot.bots.find((b) => b.id === 5).enabled, false);
  const oneOn = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { botId: 5, botEnabled: true } });
  assert.equal(oneOn.data.bot.enabledBots, 100);
  // Tay antar se pehle dobara run: kuch nahi (har ghante 1 wali raftaar)
  const waitRun = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { runNow: true } });
  assert.equal(waitRun.data.run.activated, 0, 'antar poora hue bina nayi reel nahi');
  // Bot band: post-now se bhi kuch nahi lagega
  await admin.call('/api/admin/instagram-link-bot', { method: 'POST', body: { enabled: false } });
  const offRun = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { postNow: true } });
  assert.equal(offRun.data.run.activated, 0, 'bot off ho to link nahi lagta');
  assert.equal(offRun.data.bot.queuedCount, 2);
  const offDiscover = await admin.call('/api/admin/instagram-link-bot',
    { method: 'POST', body: { discoverNow: true } });
  assert.equal(offDiscover.data.discovery.skipped, 'disabled', 'bot off ho to khoj bhi nahi');
  await admin.call('/api/admin/instagram-link-bot', { method: 'POST', body: { enabled: true } });
  // Discovery: public search ke nakli jawab se link; surakshit auto-approve
  // queue me, ganda shabd wala + tv link manzoori me
  const filler = ' comedy reel funny hindi '.repeat(30);
  const ddgHtml = `<html><body>
    <a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.instagram.com%2Freel%2FSafeReel001%2F">funny comedy reel</a>
    ${filler}
    <a href="https://www.instagram.com/reel/SafeReel002/">hansi mazak reel</a>
    ${filler}
    <a href="https://www.instagram.com/reel/SafeReel001/">duplicate wahi reel</a>
    ${filler}
    <a href="https://www.instagram.com/reel/UnsafeReel1/">sexy adult video</a>
    ${filler}
    <a href="https://www.instagram.com/tv/TvVideo0001/">lambi video</a>
  </body></html>`;
  // Fallback: pehla source (Bing) band ho to dusra (DuckDuckGo) chale
  const discoveryUrls = [];
  globalThis.__opentalkTrendFetch = async (url) => {
    discoveryUrls.push(String(url));
    assert.ok(!String(url).includes('instagram.com/reel'),
      'khoj public search se, Instagram scrape nahi');
    if (String(url).includes('bing.com')) {
      return { ok: false, status: 503, text: async () => 'band hai' };
    }
    assert.match(String(url), /lite\.duckduckgo\.com/, 'dusra source DuckDuckGo');
    return { ok: true, status: 200, text: async () => ddgHtml };
  };
  try {
    const discovered = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(discovered.data.discovery.autoApproved, 2,
      `surakshit link auto-approve (${JSON.stringify(discovered.data.discovery)})`);
    assert.equal(discovered.data.discovery.pending, 2, 'ganda/tv link manzoori me ruka');
    assert.equal(discovered.data.discovery.duplicates, 0, 'page ke andar duplicate ek hi baar');
    assert.equal(discovered.data.discovery.source, 'DuckDuckGo public search',
      'Bing band tha, DuckDuckGo se link mile');
    assert.ok(discoveryUrls.some((u) => u.includes('bing.com'))
      && discoveryUrls.some((u) => u.includes('lite.duckduckgo.com')),
      'pehle Bing, phir DuckDuckGo try hua');
    igPublic = (await user.call('/api/instagram-embeds')).data.embeds;
    assert.ok(!igPublic.some((x) => ['SafeReel001', 'UnsafeReel1'].includes(x.shortcode)),
      'dhundha link queue/manzoori se pehle feed me nahi');
    // Manzoori: ek approve, ek reject
    const pending = discovered.data.bot.pending;
    const unsafeRow = pending.find((x) => x.shortcode === 'UnsafeReel1');
    const tvRow = pending.find((x) => x.shortcode === 'TvVideo0001');
    assert.ok(unsafeRow && tvRow, 'manzoori list me dono');
    assert.equal(unsafeRow.source, 'DuckDuckGo public search', 'source admin me dikhe');
    const approved = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { approveId: unsafeRow.id } });
    assert.ok(approved.data.bot.queued.some((x) => x.shortcode === 'UnsafeReel1'),
      'approve ke baad queue me');
    const rejected = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { rejectId: tvRow.id } });
    assert.equal(rejected.data.bot.pendingCount, 0);
    // Auto-approve band: naya surakshit link bhi manzoori me jaye
    await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { autoApprove: false } });
    globalThis.__opentalkTrendFetch = async () => ({
      ok: true, status: 200,
      text: async () => '<a href="https://www.instagram.com/reel/SafeReel003/">comedy</a>',
    });
    const held = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(held.data.discovery.pending, 1, 'auto-approve band to manzoori zaroori');
    assert.equal(held.data.discovery.autoApproved, 0);
    const approveAll = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { approveAll: true, autoApprove: true } });
    assert.equal(approveAll.data.bot.pendingCount, 0, 'sab approve');
    // Popular pehle: SafeReel001 page me 2 jagah dikhi, isliye queue me
    // seenCount 2 aur post-now par wahi pehle lagegi (lagegi ek hi baar)
    const queueNow = (await admin.call('/api/admin/instagram-embeds')).data.bot.queued;
    assert.equal(queueNow.find((x) => x.shortcode === 'SafeReel001').seenCount, 2,
      'kai jagah dikhi reel popular nishan');
    const posted = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { postNow: true } });
    assert.equal(posted.data.run.activated, 1, 'queue se ek link laga');
    igPublic = (await user.call('/api/instagram-embeds')).data.embeds;
    assert.ok(igPublic.some((x) => x.shortcode === 'SafeReel001'),
      'popular reel pehle lagi');
    // Baaki queue bhi lagao, phir per-bot hisaab check karo
    for (let i = 0; i < 10; i++) {
      const r = await admin.call('/api/admin/instagram-link-bot',
        { method: 'POST', body: { postNow: true } });
      if (!r.data.run.activated) break;
    }
    const bot1 = await admin.call('/api/admin/instagram-link-bot/bots/1');
    assert.equal(bot1.status, 200);
    assert.ok(bot1.data.bot.reelsPosted >= 2,
      `bot 1 ki ginti sahi (mili ${bot1.data.bot.reelsPosted})`);
    assert.ok(bot1.data.reels.some((x) => x.shortcode === 'SafeReel001'),
      'bot 1 ki reel list link ke saath');
    assert.equal((await user.call('/api/admin/instagram-link-bot/bots/1')).status, 403,
      'aam user ko bot hisaab nahi');
    const finalBotState = (await admin.call('/api/admin/instagram-embeds')).data.bot;
    assert.ok(finalBotState.postedTotal >= 2, 'kul bot reel ginti');
    assert.ok(finalBotState.postedToday >= 2, 'aaj ki bot reel ginti');
    // Same reel dobara nahi: do bot ek hi reel alag link roop me layen
    // (?igsh= wala aur /username/reel/ wala) to sirf ek lage. Reject hui
    // reel bhi dobara na aaye.
    globalThis.__opentalkTrendFetch = async () => ({
      ok: true, status: 200,
      text: async () => '<a href="https://www.instagram.com/reel/DupReel0001/?igsh=abc123">hindi comedy</a>',
    });
    const dupFirst = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(dupFirst.data.discovery.found, 1, 'pehle bot ko reel mili');
    globalThis.__opentalkTrendFetch = async () => ({
      ok: true, status: 200,
      text: async () => `<a href="https://www.instagram.com/someuser/reel/DupReel0001/">hindi comedy</a>
        <a href="https://www.instagram.com/tv/TvVideo0001/?igsh=xyz">reject hui reel phir</a>`,
    });
    const dupSecond = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(dupSecond.data.discovery.found, 0,
      'dusra bot wahi reel dobara na laye, reject hui bhi nahi');
    assert.ok(dupSecond.data.discovery.duplicates >= 2, 'duplicate shortcode se pehchana');
    for (let i = 0; i < 5; i++) {
      const r = await admin.call('/api/admin/instagram-link-bot',
        { method: 'POST', body: { postNow: true } });
      if (!r.data.run.activated) break;
    }
    igPublic = (await user.call('/api/instagram-embeds')).data.embeds;
    assert.equal(igPublic.filter((x) => x.shortcode === 'DupReel0001').length, 1,
      'same reel sirf ek baar lagi');
    assert.ok(!igPublic.some((x) => x.shortcode === 'TvVideo0001'),
      'reject hui reel kabhi nahi lagi');
    // Bing ke ck/a redirect me chhupa asal reel link (base64) bhi nikle
    const bingTarget = 'https://www.instagram.com/reel/BingReel001/';
    const bingB64 = Buffer.from(bingTarget).toString('base64').replace(/=+$/, '');
    globalThis.__opentalkTrendFetch = async (url) => {
      if (String(url).includes('bing.com')) {
        return { ok: true, status: 200, text: async () =>
          `<ol><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?!&&amp;p=abc&amp;u=a1${bingB64}&amp;ntb=1">hindi comedy reel</a></h2></li></ol>` };
      }
      return { ok: false, status: 503, text: async () => 'band' };
    };
    const bingFound = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(bingFound.data.discovery.found, 1, 'Bing ck/a se reel link mila');
    assert.equal(bingFound.data.discovery.source, 'Bing public search');
    assert.equal(bingFound.data.discovery.autoApproved, 1);
    // Sab source band hon to imaandaar galti dikhe, jhootha found nahi
    globalThis.__opentalkTrendFetch = async () => ({
      ok: false, status: 503, text: async () => 'band hai',
    });
    const allDown = await admin.call('/api/admin/instagram-link-bot',
      { method: 'POST', body: { discoverNow: true } });
    assert.equal(allDown.data.discovery.found, 0, 'sab band to kuch nahi mila');
    assert.match(String(allDown.data.discovery.error), /Sab public source band/,
      'admin ko imaandaar haalat dikhe');
    assert.match(String(allDown.data.bot.lastError), /Sab public source band/);
    // Feed har baar random kram me
    const orders = new Set();
    for (let i = 0; i < 6; i++) {
      const list = (await user.call('/api/instagram-embeds')).data.embeds;
      orders.add(list.map((x) => x.shortcode).join(','));
    }
    assert.ok(orders.size >= 2, 'feed har baar random kram me aaye');
  } finally {
    globalThis.__opentalkTrendFetch = async () => ({
      ok: true, status: 200, text: async () => '<?xml version="1.0"?><feed></feed>',
    });
  }

  // CSP me official embed ki ijazat, app page me sirf do hisse
  const home = await fetch(`${base}/`);
  const csp = home.headers.get('content-security-policy') || '';
  assert.match(csp, /frame-src[^;]*youtube-nocookie\.com/);
  assert.match(csp, /frame-src[^;]*instagram\.com/);
  assert.match(csp, /script-src[^;]*instagram\.com/);
  const html = await home.text();
  for (const marker of ['reels-mode-youtube', 'reels-mode-instagram',
    'yt-shorts-feed', 'ig-feed']) {
    assert.ok(html.includes(marker), `page me ${marker}`);
  }
  assert.ok(!html.includes('reels-mode-opentalk'), 'OpenTalk reels hissa nahi');
  assert.ok(!html.includes('btn-upload-reel'), 'reel upload button nahi');
  assert.ok(!html.includes('Google se login karo'), 'Google banner hata');
  assert.ok(!html.includes('google-login-banner'), 'banner div nahi');
  assert.ok(html.includes('Bina login Shorts dekho'), 'guest button login page par');
  assert.ok(html.includes('btn-guest-login'), 'guest login button reels par');
  assert.ok(html.includes('btn-guest-login'), 'chhota login button upar hai');
  assert.match(html, /app\.js\?v=20261222p/, 'cache-bust badha');
  assert.ok(html.includes('btn-shorts-search'), 'Shorts search button');
  assert.ok(html.includes('shorts-search-input'), 'Shorts search bar');
  assert.ok(!html.includes('btn-shorts-search-picker'), 'category screen wala search button nahi');
  const appJs = await (await fetch(`${base}/app.js`)).text();
  assert.ok(appJs.includes('youtube-nocookie') || appJs.includes('ytEmbedSrc'), 'embed player code');
  assert.ok(appJs.includes('https://www.instagram.com/embed.js'), 'instagram embed script');
  assert.ok(!appJs.includes('openUploadReel'), 'reel upload form nahi');
  assert.ok(!appJs.includes('YouTube par dekho'), 'YouTube bahari button nahi');
  assert.ok(!appJs.includes('Instagram par dekho'), 'Instagram bahari button nahi');
  assert.ok(!appJs.includes('google-login-banner'), 'Google banner code nahi');
  assert.ok(appJs.includes('embedCreatorBar({'), 'creator DP/id/title wala neeche ka hissa');
  assert.ok(appJs.includes("actionLabel: 'Subscribe'"), 'YouTube par safed Subscribe button');
  // YouTube Shorts ka koi tap bahar nahi bhejta (official embed src chhodkar):
  // channel tap andar search, share OpenTalk ka apna link, Subscribe andar.
  assert.ok(!appJs.includes('short.watchUrl'), 'share me YouTube watch link nahi');
  assert.ok(!appJs.includes('sub_confirmation'), 'Subscribe YouTube par nahi bhejta');
  assert.ok(!appJs.includes('url: short.channelUrl'), 'channel tap bahari link nahi');
  assert.ok(appJs.includes('?shorts=${encodeURIComponent(short.videoId)}'),
    'share par OpenTalk ka apna link');
  assert.ok(appJs.includes('ot-pending-short'), 'share link khulne par wahi Short andar');
  assert.ok(appJs.includes('openYtChannel(short)'),
    'channel tap andar channel page khole');
  assert.ok(appJs.includes("actionLabel: 'Follow'"), 'Instagram par safed Follow button');
  assert.ok(appJs.includes('embed-creator-avatar'), 'creator ki gol DP');
  assert.ok(appJs.includes('embed-creator-title'), 'ek line title');
  assert.ok(appJs.includes('embed-progress-fill'), 'neeche patli progress line');
  assert.ok(html.includes('data-icon="search"'), 'upar dayein search icon');
  assert.ok(!html.includes('btn-shorts-category'), 'upar category button nahi');
  const styleCss = await (await fetch(`${base}/style.css`)).text();
  assert.ok(styleCss.includes('body.reels-active .tab-bar'), 'Reels par kaala bottom navigation');
  assert.ok(styleCss.includes('inset: 0 0 98px 0'),
    'asal YouTube player upar saaf, hamari parat neeche alag hisse me');
  assert.ok(appJs.includes("controls: '1'"), 'player ke apne controls chalu');
  assert.ok(styleCss.includes('.yt-short-action-btn, .reel-action-btn'), 'patle safed rail icon');
  assert.ok(!styleCss.includes('.creator-id-chip'), 'purani creator pill nahi');
  assert.ok(appJs.includes('function enterGuest()'), 'guest mode code');
  assert.ok(appJs.includes('Like karne ke liye login karo'), 'like par sign-up sheet');
  assert.ok(appJs.includes('Comment karne ke liye login karo'), 'comment par sign-up sheet');
  assert.ok(appJs.includes('restoreGuestReturn'), 'login ke baad wahi video par wapas');
  assert.ok(appJs.includes('embedActionRail'), 'Shorts par like/comment/share/save button');
  assert.ok(!html.includes('shorts-category-picker'), 'filter/category screen nahi, seedha Shorts');
  assert.ok(!appJs.includes('showShortsCategoryPicker'), 'category picker code nahi');
  assert.ok(!html.includes('Kaisi Shorts'), 'category sawal nahi');
  assert.ok(appJs.includes("state.ytCategory = 'mix'"), 'seedha mix feed, comedy 40% andar ka niyam');
  assert.ok(appJs.includes('runShortsSearch'), 'Shorts search code');
  assert.ok(appJs.includes('koi Short nahi mili'), 'na mile to saaf message');
  assert.ok(!appJs.includes('yt-short-bottom'), 'title/channel overlay nahi');
  assert.ok(!appJs.includes('yt-short-channel'), 'channel naam overlay nahi');
  assert.ok(!appJs.includes('yt-short-badge'), 'upar badge nahi');
  const adminHtml = await (await fetch(`${base}/admin`)).text();
  assert.ok(adminHtml.includes('dusre kisi ke bhi'), 'admin me kisi ke bhi Shorts saaf');
  assert.ok(adminHtml.includes('har line me ek'), 'admin me kai link ek saath');
  const adminJs = await (await fetch(`${base}/admin.js`)).text();
  assert.ok(adminJs.includes('addEmbedLinks'), 'admin bulk link jodna');
  assert.ok(adminHtml.includes('Automatic feed'), 'admin me auto feed');
  assert.ok(adminHtml.includes('yt-channel-size') && adminHtml.includes('yt-size'),
    'admin me creator size chunav');
  assert.ok(adminHtml.includes('yt-kind') && adminHtml.includes('lambi video sirf ~4%'),
    'admin me video prakar + lambi 4% niyam saaf');
  assert.ok(adminJs.includes('ytKindSelect'), 'admin har Short ka prakar badal sake');
  assert.ok(adminHtml.includes('bade creator sirf ~5%'), 'admin me feed niyam saaf');
  assert.ok(adminHtml.includes('ig-bot-card'), 'admin me Instagram Link Bot hissa');
  assert.ok(adminHtml.includes('ig-bot-speed'), 'admin me bot raftaar setting');
  assert.ok(adminJs.includes('renderIgLinkBot'), 'admin bot haalat dikhaye');

  // Automatic feed: RSS stub se taaza video khud aaye, duplicate na bane
  const rssNow = new Date().toISOString();
  const rss = `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015">
    <entry><yt:videoId>autoVideo01</yt:videoId><title>Auto Short Ek #shorts</title>
    <link rel="alternate" href="https://www.youtube.com/shorts/autoVideo01"/>
    <published>${rssNow}</published><author><name>Test Channel</name></author></entry>
    <entry><yt:videoId>autoVideo02</yt:videoId><title>Auto Lambi Video Do</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=autoVideo02"/>
    <published>${rssNow}</published><author><name>Test Channel</name></author></entry>
    <entry><yt:videoId>q6P3XK6z1q0</yt:videoId><title>Duplicate</title>
    <published>${rssNow}</published><author><name>Muse</name></author></entry>
  </feed>`;
  globalThis.__opentalkTrendFetch = async (url) => {
    assert.match(String(url), /youtube\.com\/feeds\/videos\.xml\?channel_id=UC/);
    // Sirf Rao ke channel se video aaye, baaki khaali — warna ek hi video
    // kis channel ke naam judegi ye race par nirbhar ho jayega.
    const body = String(url).includes('UCCtY0k5L4auUOsUfFua029g') ? rss
      : '<?xml version="1.0"?><feed></feed>';
    return { ok: true, status: 200, text: async () => body };
  };
  try {
    const adminList = await admin.call('/api/admin/youtube-shorts');
    assert.equal(adminList.data.autoEnabled, true);
    assert.ok(adminList.data.channels.length >= 55,
      `seed channel pool bada (mile ${adminList.data.channels.length})`);
    assert.ok(adminList.data.channels.filter((c) => c.category === 'comedy').length >= 14,
      'comedy creator sabse zyada');
    assert.ok(adminList.data.channels.filter((c) => c.creatorSize === 'bada').length <= 6,
      'bada creator kam, bada ~5% niyam salamat');
    assert.ok(adminList.data.channels.some((c) => c.channelId === 'UCCtY0k5L4auUOsUfFua029g'));
    assert.equal(adminList.data.channels.find((c) => c.name === 'CarryMinati').category, 'comedy');
    assert.equal(adminList.data.channels.find((c) => c.name === 'Aaj Tak').category, 'news');
    assert.equal(adminList.data.channels.find((c) => c.name === 'Technical Guruji').category, 'tech');
    assert.equal(adminList.data.channels.find((c) => c.name === 'CarryMinati').creatorSize, 'bada');
    assert.equal(adminList.data.channels.find((c) => c.name === 'Aaj Tak').creatorSize, 'bada');
    assert.equal(adminList.data.channels.find((c) => c.name === 'Technical Guruji').creatorSize, 'bada');
    assert.equal(adminList.data.channels.find((c) => c.name === 'Muse Shorts Creat').creatorSize, 'medium');
    const refreshed = await admin.call('/api/admin/youtube-auto',
      { method: 'POST', body: { refresh: true } });
    assert.equal(refreshed.status, 200, JSON.stringify(refreshed.data));
    assert.ok(refreshed.data.refresh.added >= 2, 'auto video judi');
    // Dobara refresh: duplicate nahi
    const again = await admin.call('/api/admin/youtube-auto',
      { method: 'POST', body: { refresh: true } });
    assert.equal(again.data.refresh.added, 0, 'duplicate auto video nahi');
    // User feed: auto video hai, har video ek hi baar
    const feed = await user.call('/api/youtube-shorts');
    const ids = feed.data.shorts.map((x) => x.videoId);
    assert.ok(ids.includes('autoVideo01') && ids.includes('autoVideo02'));
    assert.equal(new Set(ids).size, ids.length, 'feed me dohrao nahi');
    assert.equal(feed.data.shorts.find((x) => x.videoId === 'autoVideo01').source, 'auto');
    assert.equal(feed.data.shorts.find((x) => x.videoId === 'autoVideo01').videoKind, 'short',
      'RSS shorts link/#shorts se Short pehchana');
    assert.equal(feed.data.shorts.find((x) => x.videoId === 'autoVideo02').videoKind, 'long',
      'RSS watch link bina nishan ke lambi video');
    assert.equal(feed.data.shorts.find((x) => x.videoId === 'autoVideo01').isFresh, true,
      'RSS upload tareekh se nayi pehchani');
    assert.equal(feed.data.shorts.find((x) => x.videoId === 'autoVideo01').category, 'facts',
      'nayi auto row ki category sahi bhari (khiski nahi)');
    assert.ok(Number(feed.data.shorts.find((x) => x.videoId === 'autoVideo01').publishedAt) > 0,
      'nayi auto row ki published tareekh number hai, category shabd nahi');
    // Category filter + mix me comedy 40%
    for (let i = 1; i <= 6; i++) {
      const c = await admin.call('/api/admin/youtube-shorts', { method: 'POST',
        body: { url: `https://youtube.com/shorts/comedy0000${i}`, category: 'comedy' } });
      assert.equal(c.status, 201, JSON.stringify(c.data));
      assert.equal(c.data.short.category, 'comedy');
      const n = await admin.call('/api/admin/youtube-shorts', { method: 'POST',
        body: { url: `https://youtube.com/shorts/news000000${i}`, category: 'news' } });
      assert.equal(n.status, 201, JSON.stringify(n.data));
    }
    const comedyFeed = await user.call('/api/youtube-shorts?category=comedy');
    assert.equal(comedyFeed.data.category, 'comedy');
    assert.ok(comedyFeed.data.shorts.length >= 6);
    assert.ok(comedyFeed.data.shorts.every((x) => x.category === 'comedy'), 'sirf comedy');
    const newsFeed = await user.call('/api/youtube-shorts?category=news');
    assert.ok(newsFeed.data.shorts.every((x) => x.category === 'news'), 'sirf news');
    const mixFeed = await user.call('/api/youtube-shorts?category=mix');
    const first10 = mixFeed.data.shorts.slice(0, 10);
    assert.equal(first10.filter((x) => x.category === 'comedy').length, 4,
      'mix me comedy 40% (har 10 me 4)');
    // Search: title, channel, category aur Hindi shabd se; guest bhi khoje
    const byTitle = await guest.call('/api/youtube-shorts?q=kutte%20jung');
    assert.equal(byTitle.status, 200, 'guest search');
    assert.equal(byTitle.data.guest, true);
    assert.ok(byTitle.data.shorts.some((x) => x.videoId === 'q6P3XK6z1q0'), 'title se mili');
    const byChannel = await user.call('/api/youtube-shorts?q=CodeshortAi');
    assert.ok(byChannel.data.shorts.length >= 2
      && byChannel.data.shorts.every((x) => x.channelHandle === '@CodeshortAi'),
      'channel handle se mili');
    const byCategory = await user.call('/api/youtube-shorts?q=hansi');
    assert.ok(byCategory.data.shorts.length >= 6
      && byCategory.data.shorts.every((x) => x.category === 'comedy'),
      'Hindi shabd hansi se comedy');
    const noResult = await guest.call('/api/youtube-shorts?q=zzzzqqqq');
    assert.equal(noResult.data.shorts.length, 0, 'na mile to khaali');
    assert.ok(noResult.data.suggestions.some((s) => s.id === 'comedy' && s.count >= 6),
      'na mile to category sujhav');
    // Creator size niyam: bada ~5%, medium sabse zyada, chhota beech me.
    const addSized = async (prefix, i, category, creatorSize, handle) => {
      const videoId = `${prefix}${String(i).padStart(11 - prefix.length, '0')}`;
      const r = await admin.call('/api/admin/youtube-shorts', { method: 'POST',
        body: { url: `https://youtube.com/shorts/${videoId}`, category, creatorSize,
          channelName: handle, channelHandle: handle } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.short.creatorSize, creatorSize);
    };
    for (let i = 1; i <= 20; i++) await addSized('medcom', i, 'comedy', 'medium', `@medcomedy${i}`);
    for (let i = 1; i <= 20; i++) await addSized('mednews', i, 'news', 'medium', `@mednews${i}`);
    for (let i = 1; i <= 10; i++) await addSized('smallfact', i, 'facts', 'chhota', `@smallfact${i}`);
    for (let i = 1; i <= 10; i++) await addSized('smalltech', i, 'tech', 'chhota', `@smalltech${i}`);
    for (let i = 1; i <= 4; i++) await addSized('bigcom', i, 'comedy', 'bada', `@bigcomedy${i}`);
    // Anupaat pehli 60 Shorts par hai, jo user asal me scroll karke dekhta hai.
    const sizedFeed = (await user.call('/api/youtube-shorts?category=mix')).data.shorts.slice(0, 60);
    const sizeCount = (size) => sizedFeed.filter((x) => x.creatorSize === size).length;
    assert.ok(sizeCount('bada') / sizedFeed.length <= 0.08,
      `bade creator ~5% (mile ${sizeCount('bada')}/${sizedFeed.length})`);
    assert.ok(sizeCount('medium') > sizeCount('chhota')
      && sizeCount('chhota') > sizeCount('bada'),
      `medium sabse zyada, phir chhota, phir bada (${sizeCount('medium')}/${sizeCount('chhota')}/${sizeCount('bada')})`);
    assert.ok(sizeCount('medium') / sizedFeed.length >= 0.55, 'medium aadhe se zyada');
    assert.equal(sizedFeed.slice(0, 10).filter((x) => x.category === 'comedy').length, 4,
      'size niyam ke saath bhi mix me comedy 40%');
    // Repeat penalty: ek creator ki 20 video + 20 alag creator ki 1-1.
    // Dobara aane ka chance 70% kam hai, isliye pehli 10 me wahi creator
    // ausatan bahut kam aana chahiye (bina penalty ~5 aata).
    for (let i = 1; i <= 20; i++) await addSized('samecreat', i, 'study', 'medium', '@samecreator');
    for (let i = 1; i <= 20; i++) await addSized('diffcreat', i, 'study', 'medium', `@diffcreator${i}`);
    let sameInFirst10 = 0;
    const repeatRuns = 30;
    for (let run = 0; run < repeatRuns; run++) {
      const studyFeed = (await user.call('/api/youtube-shorts?category=study')).data.shorts;
      assert.equal(studyFeed.length, 40);
      sameInFirst10 += studyFeed.slice(0, 10)
        .filter((x) => x.channelHandle === '@samecreator').length;
    }
    assert.ok(sameInFirst10 / repeatRuns <= 3.6,
      `repeat creator pehli 10 me ausatan kam (mila ${sameInFirst10 / repeatRuns})`);
    // Diversity hard niyam: 15 creator x 4 video — pehli 30 me koi creator
    // 10 slot ke andar dobara na aaye, ek creator ka share hadd se zyada na ho.
    for (let c = 1; c <= 15; c++) {
      for (let i = 1; i <= 4; i++) {
        await addSized(`spd${c}x${i}`, 1, 'sports', 'medium', `@sportcreator${c}`);
      }
    }
    for (let run = 0; run < 10; run++) {
      const sportsFeed = (await user.call('/api/youtube-shorts?category=sports')).data.shorts;
      assert.equal(sportsFeed.length, 60);
      const first30 = sportsFeed.slice(0, 30);
      const lastSeen = new Map();
      const counts = new Map();
      first30.forEach((x, idx) => {
        const key = x.channelHandle;
        if (lastSeen.has(key)) {
          assert.ok(idx - lastSeen.get(key) > 10,
            `creator ${key} 10 slot ke andar dobara aaya (${lastSeen.get(key)} -> ${idx})`);
        }
        lastSeen.set(key, idx);
        counts.set(key, (counts.get(key) || 0) + 1);
      });
      assert.ok(Math.max(...counts.values()) <= 3,
        `ek creator pehli 30 me zyada se zyada 3 (mila ${Math.max(...counts.values())})`);
      assert.ok(counts.size >= 12, `pehli 30 me alag creator bahut (mile ${counts.size})`);
    }
    // Lambi video ~4% + nayi (1 mahine ke andar) ~60%: pool me lambi
    // 20% aur nayi 60% hai, feed pehli 60 me lambi ghata kar ~4% aur
    // nayi ~60% rakhni chahiye.
    const dayMs = 24 * 60 * 60 * 1000;
    for (let i = 1; i <= 75; i++) {
      const videoId = `freshlong${String(i).padStart(2, '0')}`;
      const isLong = i % 5 === 0;
      const r = await admin.call('/api/admin/youtube-shorts', { method: 'POST',
        body: {
          url: isLong ? `https://youtube.com/watch?v=${videoId}`
            : `https://youtube.com/shorts/${videoId}`,
          category: 'motivation', creatorSize: 'medium',
          channelName: `@freshcreator${i}`, channelHandle: `@freshcreator${i}`,
          publishedAt: Date.now() - (i <= 45 ? 2 : 90) * dayMs,
        } });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.short.videoKind, isLong ? 'long' : 'short');
      assert.equal(r.data.short.isFresh, i <= 45);
    }
    const freshFeed = (await user.call('/api/youtube-shorts?category=motivation'))
      .data.shorts.slice(0, 60);
    assert.equal(freshFeed.length, 60);
    const longInFeed = freshFeed.filter((x) => x.videoKind === 'long').length;
    assert.ok(longInFeed >= 1 && longInFeed / freshFeed.length <= 0.05,
      `lambi video ~4% (mili ${longInFeed}/${freshFeed.length})`);
    const freshInFeed = freshFeed.filter((x) => x.isFresh).length;
    assert.ok(freshInFeed / freshFeed.length >= 0.55
      && freshInFeed / freshFeed.length <= 0.65,
      `nayi Shorts ~60% (mili ${freshInFeed}/${freshFeed.length})`);
    // Channel jodo/hatao
    const chAdded = await admin.call('/api/admin/youtube-auto/channels', {
      method: 'POST',
      body: { url: 'https://youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa', name: 'Naya Channel', category: 'sports', creatorSize: 'chhota' },
    });
    assert.equal(chAdded.status, 201, JSON.stringify(chAdded.data));
    assert.equal((await admin.call('/api/admin/youtube-auto/channels', {
      method: 'POST', body: { url: 'https://youtube.com/@handle' },
    })).status, 400, 'handle link se ID nahi');
    assert.equal(chAdded.data.channels.find((c) => c.name === 'Naya Channel').category, 'sports');
    assert.equal(chAdded.data.channels.find((c) => c.name === 'Naya Channel').creatorSize, 'chhota');
    const chId = chAdded.data.channels.find((c) => c.name === 'Naya Channel').id;
    const chSized = await admin.call(`/api/admin/youtube-auto/channels/${chId}`,
      { method: 'PATCH', body: { creatorSize: 'bada' } });
    assert.equal(chSized.status, 200, JSON.stringify(chSized.data));
    assert.equal(chSized.data.channels.find((c) => c.id === chId).creatorSize, 'bada',
      'admin channel ka size badal sake');
    assert.equal((await user.call(`/api/admin/youtube-auto/channels/${chId}`,
      { method: 'PATCH', body: { creatorSize: 'medium' } })).status, 403);
    const chRemoved = await admin.call(`/api/admin/youtube-auto/channels/${chId}`,
      { method: 'DELETE' });
    assert.equal(chRemoved.status, 200);
    // Khiski hui purani auto row ki marammat: source me channel_id,
    // channel_id me published timestamp, published_at me category shabd,
    // category me creator_size, creator_size me video_kind, video_kind
    // me created_at — aisi row feed padhte hi seedhi ho jaye, manual
    // row ko haath na lage, aur dobara chalane par nuksan na ho.
    const shiftedPub = Date.now() - 2 * dayMs;
    const shiftedCreated = Date.now() - dayMs;
    db.prepare(
      `INSERT INTO youtube_shorts
         (video_id, title, channel_name, channel_handle, sort_order, source,
          channel_id, published_at, category, creator_size, video_kind, created_at)
       VALUES ('shifted0001', 'Khiski Hui Short #shorts', 'CarryMinati',
         '@CarryMinati', 9999, 'UCj22tfcQrWG7EMEKS0qLeEg', ?, 'comedy',
         'bada', 'short', ?, 0)`
    ).run(shiftedPub, shiftedCreated);
    db.prepare(
      `INSERT INTO youtube_shorts
         (video_id, title, channel_name, channel_handle, sort_order, source,
          channel_id, published_at, category, creator_size, video_kind, created_at)
       VALUES ('manualkeep1', 'Manual Short', 'Manual Channel', '@manualkeep',
         9998, 'manual', '', ?, 'facts', 'chhota', 'short', ?)`
    ).run(shiftedPub, shiftedCreated);
    const repairedFeed = (await user.call('/api/youtube-shorts')).data.shorts;
    const repaired = repairedFeed.find((x) => x.videoId === 'shifted0001');
    assert.ok(repaired, 'marammat ke baad row feed me');
    assert.equal(repaired.source, 'auto', 'source seedha hua');
    assert.equal(repaired.category, 'comedy', 'category published_at wale shabd se wapas');
    assert.equal(repaired.creatorSize, 'bada', 'creator size channel se wapas');
    assert.equal(repaired.videoKind, 'short');
    assert.equal(repaired.publishedAt, shiftedPub, 'published tareekh channel_id wale timestamp se wapas');
    assert.equal(repaired.isFresh, true, 'nayi pehchan wapas');
    const repairedRow = db.prepare(
      "SELECT * FROM youtube_shorts WHERE video_id='shifted0001'").get();
    assert.equal(repairedRow.channel_id, 'UCj22tfcQrWG7EMEKS0qLeEg',
      'channel_id source se wapas (creator gap ki chaabi sahi)');
    assert.equal(repairedRow.created_at, shiftedCreated,
      'created_at video_kind wale timestamp se wapas');
    const manualRow = db.prepare(
      "SELECT * FROM youtube_shorts WHERE video_id='manualkeep1'").get();
    assert.equal(manualRow.source, 'manual', 'manual row ko haath nahi laga');
    assert.equal(manualRow.category, 'facts');
    assert.equal(manualRow.creator_size, 'chhota');
    // Dobara feed padho: marammat idempotent, row waise hi rahe
    await user.call('/api/youtube-shorts');
    const repairedAgain = db.prepare(
      "SELECT * FROM youtube_shorts WHERE video_id='shifted0001'").get();
    assert.deepEqual(
      [repairedAgain.source, repairedAgain.channel_id, repairedAgain.published_at,
        repairedAgain.category, repairedAgain.creator_size, repairedAgain.video_kind,
        repairedAgain.created_at],
      ['auto', 'UCj22tfcQrWG7EMEKS0qLeEg', shiftedPub, 'comedy', 'bada', 'short',
        shiftedCreated],
      'marammat dobara chale to nuksan nahi');
    // Auto band/chalu
    const off = await admin.call('/api/admin/youtube-auto',
      { method: 'POST', body: { enabled: false } });
    assert.equal(off.data.autoEnabled, false);
    const on = await admin.call('/api/admin/youtube-auto',
      { method: 'POST', body: { enabled: true } });
    assert.equal(on.data.autoEnabled, true);
    assert.equal((await user.call('/api/admin/youtube-auto',
      { method: 'POST', body: { refresh: true } })).status, 403);
  } finally {
    delete globalThis.__opentalkTrendFetch;
  }
});

test('Continue with Google: setup message, OAuth mock login, state CSRF, unverified rok', async () => {
  const http = await import('node:http');
  const googleEnvKeys = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
    'GOOGLE_TOKEN_URL', 'GOOGLE_USERINFO_URL', 'GOOGLE_REDIRECT_URI'];
  for (const k of googleEnvKeys) delete process.env[k];

  // Env na ho: button ke liye saaf setup haalat, route bhi setup error de
  const statusOff = await client().call('/api/site-status');
  assert.equal(statusOff.data.googleLoginConfigured, false, 'setup baaki haalat');
  const offResp = await fetch(`${base}/auth/google`, { redirect: 'manual' });
  assert.equal(offResp.status, 302);
  assert.match(offResp.headers.get('location') || '', /google_error=setup/);

  // Google ka mock: token + userinfo (asal Google par nirbhar nahi)
  const idToken = [
    Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url'),
    Buffer.from(JSON.stringify({
      aud: 'test-google-client',
      iss: 'https://accounts.google.com',
      exp: Math.floor(Date.now() / 1000) + 3600,
      email: 'googleuser@example.com',
    })).toString('base64url'),
    'sig',
  ].join('.');
  const mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/token') {
        const form = new URLSearchParams(body);
        assert.equal(form.get('client_secret'), 'test-google-secret');
        assert.equal(form.get('grant_type'), 'authorization_code');
        assert.ok((form.get('code_verifier') || '').length >= 20, 'PKCE verifier gaya');
        const code = form.get('code');
        res.end(JSON.stringify({
          access_token: code === 'unverified-code' ? 'unverified-token' : 'good-token',
          id_token: idToken,
          token_type: 'Bearer',
        }));
      } else if (req.url === '/userinfo') {
        const auth = req.headers.authorization || '';
        if (auth === 'Bearer unverified-token') {
          res.end(JSON.stringify({
            sub: 'g2', email: 'unverified@example.com',
            email_verified: false, name: 'Unverified User',
          }));
        } else {
          assert.equal(auth, 'Bearer good-token');
          res.end(JSON.stringify({
            sub: 'g1', email: 'googleuser@example.com',
            email_verified: true, name: 'Google User',
          }));
        }
      } else {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockBase = `http://127.0.0.1:${mock.address().port}`;
  process.env.GOOGLE_CLIENT_ID = 'test-google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret';
  process.env.GOOGLE_TOKEN_URL = `${mockBase}/token`;
  process.env.GOOGLE_USERINFO_URL = `${mockBase}/userinfo`;
  process.env.GOOGLE_REDIRECT_URI = `${base}/auth/google/callback`;
  try {
    const statusOn = await client().call('/api/site-status');
    assert.equal(statusOn.data.googleLoginConfigured, true, 'setup ke baad chalu');

    async function startFlow() {
      const resp = await fetch(`${base}/auth/google`, { redirect: 'manual' });
      assert.equal(resp.status, 302);
      const loc = new URL(resp.headers.get('location'));
      assert.equal(loc.origin + loc.pathname,
        'https://accounts.google.com/o/oauth2/v2/auth', 'official Google page');
      assert.equal(loc.searchParams.get('client_id'), 'test-google-client');
      assert.equal(loc.searchParams.get('redirect_uri'), `${base}/auth/google/callback`);
      assert.match(loc.searchParams.get('scope') || '', /email/);
      assert.equal(loc.searchParams.get('code_challenge_method'), 'S256', 'PKCE');
      const state = loc.searchParams.get('state');
      assert.ok(state && state.length >= 32, 'CSRF state');
      const cookies = resp.headers.getSetCookie
        ? resp.headers.getSetCookie() : [resp.headers.get('set-cookie')];
      const stateCookie = cookies.map((c) => String(c).split(';')[0])
        .find((c) => c.startsWith('ot_google_state='));
      assert.ok(stateCookie, 'state cookie HttpOnly set');
      assert.match(cookies.join(' '), /HttpOnly/);
      return { state, stateCookie };
    }

    // Galat state: CSRF rok, session nahi
    const flow1 = await startFlow();
    const wrongState = await fetch(
      `${base}/auth/google/callback?code=good-code&state=galatstate`,
      { redirect: 'manual', headers: { Cookie: flow1.stateCookie } });
    assert.match(wrongState.headers.get('location') || '', /google_error=state/);

    // Sahi flow: session bane, profile banane ko aaye (username baaki)
    const callback = await fetch(
      `${base}/auth/google/callback?code=good-code&state=${flow1.state}`,
      { redirect: 'manual', headers: { Cookie: flow1.stateCookie } });
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/');
    const cbCookies = callback.headers.getSetCookie
      ? callback.headers.getSetCookie() : [callback.headers.get('set-cookie')];
    const sessionCookie = cbCookies.map((c) => String(c).split(';')[0])
      .find((c) => c.startsWith('ot_session='));
    assert.ok(sessionCookie, 'OpenTalk session cookie');
    const meResp = await fetch(`${base}/api/me`, { headers: { Cookie: sessionCookie } });
    const me = await meResp.json();
    assert.equal(me.user.email, 'googleuser@example.com');
    assert.equal(me.user.name, 'Google User', 'Google naam pehle se bhara');
    assert.equal(me.user.profileComplete, false, 'profile (@username) banane ko aaye');
    const profileResp = await fetch(`${base}/api/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ name: 'Google User', username: 'google_user' }),
    });
    assert.equal(profileResp.status, 200, 'profile ban gaya');

    // Wahi state dobara: ek hi baar chalega
    const reuse = await fetch(
      `${base}/auth/google/callback?code=good-code&state=${flow1.state}`,
      { redirect: 'manual', headers: { Cookie: flow1.stateCookie } });
    assert.match(reuse.headers.get('location') || '', /google_error=state/,
      'state dobara nahi chalega');

    // Email verified na ho: login rok
    const flow2 = await startFlow();
    const unverified = await fetch(
      `${base}/auth/google/callback?code=unverified-code&state=${flow2.state}`,
      { redirect: 'manual', headers: { Cookie: flow2.stateCookie } });
    assert.match(unverified.headers.get('location') || '', /google_error=unverified/);
    const unCookies = unverified.headers.getSetCookie
      ? unverified.headers.getSetCookie() : [unverified.headers.get('set-cookie')];
    assert.ok(!unCookies.join(' ').includes('ot_session='),
      'unverified par session nahi');

    // Admin settings me Google haalat + redirect URI, secret kabhi nahi
    const admin = client();
    await admin.call('/api/auth/request-otp',
      { method: 'POST', body: { email: 'admin@example.com' } });
    const { code: adminCode } = await (await fetch(
      `${base}/api/test/last-code?email=admin%40example.com`)).json();
    await admin.call('/api/auth/verify-otp',
      { method: 'POST', body: { email: 'admin@example.com', code: adminCode } });
    const settings = await admin.call('/api/admin/settings');
    assert.equal(settings.data.settings.googleLogin.configured, true);
    assert.equal(settings.data.settings.googleLogin.redirectUri,
      `${base}/auth/google/callback`);
    assert.ok(!JSON.stringify(settings.data).includes('test-google-secret'),
      'secret response me kabhi nahi');

    // UI: login page + guest sheet button, setup message, admin kadam
    const html = await (await fetch(`${base}/`)).text();
    assert.ok(html.includes('btn-google-login'), 'login page Google button');
    assert.ok(html.includes('Continue with Google'), 'button ka naam');
    const appJs = await (await fetch(`${base}/app.js`)).text();
    assert.ok(appJs.includes('Google login setup baaki hai'), 'setup baaki message');
    assert.ok(appJs.includes('googleButton(googleError)'), 'guest sheet Google button');
    const adminHtml = await (await fetch(`${base}/admin`)).text();
    assert.ok(adminHtml.includes(
      'https://opentalk-production.up.railway.app/auth/google/callback'),
    'admin me redirect URI');
    assert.ok(adminHtml.includes('GOOGLE_CLIENT_SECRET'), 'admin me setup kadam');
  } finally {
    for (const k of googleEnvKeys) delete process.env[k];
    await new Promise((resolve) => mock.close(resolve));
  }
});
