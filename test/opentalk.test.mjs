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

test('profile QR PNG banta hai aur ?u= link app kholta hai', async () => {
  const a = await loginUser('qra@example.com', 'QR A', 'qr_a');
  const qrResp = await fetch(`${base}/api/users/qr_a/qr.png`, {
    headers: { Cookie: a.cookie() },
  });
  assert.equal(qrResp.status, 200);
  assert.match(qrResp.headers.get('content-type'), /image\/png/);
  const qrBytes = Buffer.from(await qrResp.arrayBuffer());
  assert.deepEqual([...qrBytes.subarray(0, 4)], [137, 80, 78, 71]);
  assert.ok(qrBytes.length > 500);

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
