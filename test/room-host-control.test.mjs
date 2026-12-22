import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-roomhost-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-room-host';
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
  const me = await c.call('/api/me');
  return { c, id: me.data.user.id };
}

test('host control: stage haan/na, utaarna, mute, hataana — sirf host', async () => {
  const host = await loginUser('rh-host@example.com', 'RH Host', 'rh_host');
  const guest = await loginUser('rh-guest@example.com', 'RH Guest', 'rh_guest');
  const other = await loginUser('rh-other@example.com', 'RH Other', 'rh_other');
  const created = await host.c.call('/api/rooms', { method: 'POST', body: { title: 'Host control room', kind: 'voice' } });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const roomId = created.data.room.id;
  await guest.c.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  await other.c.call(`/api/rooms/${roomId}/join`, { method: 'POST' });

  // Listener haath uthaye
  const hand = await guest.c.call(`/api/rooms/${roomId}/hand`, { method: 'POST', body: { raised: true } });
  assert.equal(hand.status, 200);
  assert.equal(hand.data.room.members.find((m) => m.id === guest.id).handRaised, true);

  // Aam user host control nahi kar sakta
  assert.equal((await other.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'speaker' } })).status, 403);
  assert.equal((await guest.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: other.id, action: 'remove' } })).status, 403);

  // Host na kare: haath neeche
  const declined = await host.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'decline-hand' } });
  assert.equal(declined.status, 200);
  assert.equal(declined.data.room.members.find((m) => m.id === guest.id).handRaised, false);

  // Dobara haath, host haan kare: stage par
  await guest.c.call(`/api/rooms/${roomId}/hand`, { method: 'POST', body: { raised: true } });
  const allowed = await host.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'speaker' } });
  const gm = allowed.data.room.members.find((m) => m.id === guest.id);
  assert.equal(gm.role, 'speaker');
  assert.equal(gm.muted, false);
  assert.equal(gm.handRaised, false);

  // Stage par hote hue haath nahi
  assert.equal((await guest.c.call(`/api/rooms/${roomId}/hand`,
    { method: 'POST', body: { raised: true } })).status, 400);

  // Host mute kare, phir stage se utaare
  const muted = await host.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'mute' } });
  assert.equal(muted.data.room.members.find((m) => m.id === guest.id).muted, true);
  const down = await host.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'listener' } });
  assert.equal(down.data.room.members.find((m) => m.id === guest.id).role, 'listener');

  // Host hataaye: dobara join bhi nahi
  const removed = await host.c.call(`/api/rooms/${roomId}/moderate`,
    { method: 'POST', body: { userId: guest.id, action: 'remove' } });
  assert.ok(!removed.data.room.members.some((m) => m.id === guest.id));
  assert.equal((await guest.c.call(`/api/rooms/${roomId}/join`, { method: 'POST' })).status, 403);
});

test('ek samay par ek hi room: dusra join karte hi pehla chhoot jaye, leave par dusre room milein', async () => {
  const h1 = await loginUser('rh-h1@example.com', 'RH H1', 'rh_h1');
  const h2 = await loginUser('rh-h2@example.com', 'RH H2', 'rh_h2');
  const user = await loginUser('rh-user@example.com', 'RH User', 'rh_user');
  const r1 = (await h1.c.call('/api/rooms', { method: 'POST', body: { title: 'Pehla room', kind: 'voice' } })).data.room.id;
  const r2 = (await h2.c.call('/api/rooms', { method: 'POST', body: { title: 'Dusra room', kind: 'live' } })).data.room.id;

  await user.c.call(`/api/rooms/${r1}/join`, { method: 'POST' });
  await user.c.call(`/api/rooms/${r2}/join`, { method: 'POST' });
  const list = await h1.c.call('/api/rooms');
  const room1 = list.data.rooms.find((r) => r.id === r1);
  const room2 = list.data.rooms.find((r) => r.id === r2);
  assert.ok(!room1.members.some((m) => m.id === user.id), 'pehle room se apne aap hata');
  assert.ok(room2.members.some((m) => m.id === user.id), 'dusre room me hai');

  // Leave karne par dusre chalte room ki list mile
  const left = await user.c.call(`/api/rooms/${r2}/leave`, { method: 'POST' });
  assert.equal(left.status, 200);
  assert.ok(Array.isArray(left.data.nextRooms));
  assert.ok(left.data.nextRooms.some((r) => r.id === r1), 'leave par pehla room chunav me mile');
  assert.ok(!left.data.nextRooms.some((r) => r.id === r2), 'chhoda hua room list me nahi');

  // Host dusra room join kare to purane room me naya host ban jaye
  await user.c.call(`/api/rooms/${r1}/join`, { method: 'POST' });
  await h1.c.call(`/api/rooms/${r2}/join`, { method: 'POST' });
  const afterList = await h2.c.call('/api/rooms');
  const roomAfter = afterList.data.rooms.find((r) => r.id === r1);
  assert.ok(roomAfter, 'purana room chalta rahe');
  assert.equal(roomAfter.hostId, user.id, 'sabse purana member naya host');
});

test('UI: leave par pehle poochho, dusra room chunav, host controls, stage request haan/na', () => {
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(js, /Leave this room\?/, 'leave se pehle poochho');
  assert.match(js, /Stay in room/, 'rukne ka chunav');
  assert.match(js, /Join another room/, 'dusra room chunav');
  assert.match(js, /doLeaveRoom\(r\.id\)/, 'dusra room chunte hi pehla chhoote');
  assert.match(js, /End room for everyone/, 'host ko saaf chetaavni');
  assert.match(js, /Stage requests/, 'host ko stage request list');
  assert.match(js, /Allow on stage/, 'host haan kare');
  assert.match(js, /Decline stage request/, 'host na kare');
  assert.match(js, /Bring to stage/, 'host stage par le');
  assert.match(js, /Remove from stage/, 'host stage se utaare');
  assert.match(js, /Remove from room/, 'host hataaye');
  assert.match(js, /room\.hostId === state\.me\.id/, 'control sirf host ko dikhe');
  assert.match(js, /Lower hand/, 'haath neeche bhi ho');
  assert.match(html, /20261222z21/, 'cache-bust badha');
});

test('kinari haalat: host jaye to naya host, khaali room band, stage khaali ho to haath wala upar', async () => {
  const host = await loginUser('rh2-host@example.com', 'RH2 Host', 'rh2_host');
  const spk = await loginUser('rh2-spk@example.com', 'RH2 Speaker', 'rh2_spk');
  const wait = await loginUser('rh2-wait@example.com', 'RH2 Wait', 'rh2_wait');
  const roomId = (await host.c.call('/api/rooms', { method: 'POST', body: { title: 'Kinari room', kind: 'voice' } })).data.room.id;
  await spk.c.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  await wait.c.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  await host.c.call(`/api/rooms/${roomId}/moderate`, { method: 'POST', body: { userId: spk.id, action: 'speaker' } });
  await wait.c.call(`/api/rooms/${roomId}/hand`, { method: 'POST', body: { raised: true } });
  // Speaker stage se utre to haath wala apne aap upar
  const down = await host.c.call(`/api/rooms/${roomId}/moderate`, { method: 'POST', body: { userId: spk.id, action: 'listener' } });
  assert.equal(down.data.room.members.find((m) => m.id === wait.id).role, 'speaker', 'haath wala stage par');
  // Host chala jaye to sabse purana speaker naya host
  const left = await host.c.call(`/api/rooms/${roomId}/leave`, { method: 'POST', body: {} });
  assert.equal(left.data.ended, false);
  assert.equal(left.data.newHostId, wait.id);
  const list = await wait.c.call('/api/rooms');
  assert.equal(list.data.rooms.find((r) => r.id === roomId).hostId, wait.id);
  // Naya host end kare to room band
  const ended = await wait.c.call(`/api/rooms/${roomId}/leave`, { method: 'POST', body: { end: true } });
  assert.equal(ended.data.ended, true);
  // Akele wala room chhode to band
  const solo = await loginUser('rh2-solo@example.com', 'RH2 Solo', 'rh2_solo');
  const soloRoom = (await solo.c.call('/api/rooms', { method: 'POST', body: { title: 'Solo room', kind: 'voice' } })).data.room.id;
  const soloLeft = await solo.c.call(`/api/rooms/${soloRoom}/leave`, { method: 'POST', body: {} });
  assert.equal(soloLeft.data.ended, true, 'khaali room band');
});
