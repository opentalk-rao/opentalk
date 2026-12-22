import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-gifts-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-gifts';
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
async function loginUser(email, name, username, extra = {}) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  const profile = await c.call('/api/me', { method: 'PATCH', body: { name, username, ...extra } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  return c;
}
const key = (n) => `gift-test-key-${n}`;

test('coins: welcome, check-in once, activity earning with daily limits', async () => {
  const a = await loginUser('gift-a@example.com', 'Gift A', 'gift_a');
  const b = await loginUser('gift-b@example.com', 'Gift B', 'gift_b');
  let wallet = await a.call('/api/me/coins');
  assert.equal(wallet.data.balance, 100, 'welcome coins');
  assert.equal(wallet.data.history[0].kind, 'welcome');
  assert.equal(wallet.data.dailyEarnCap, 80);
  assert.ok(wallet.data.catalog.length >= 24, 'kam se kam 24 gift');
  const costs = wallet.data.catalog.map((g) => g.cost);
  assert.equal(new Set(costs).size, costs.length, 'har gift ki alag keemat');
  assert.ok(costs.some((c) => c >= 5 && c <= 20), 'saste gift');
  assert.ok(costs.some((c) => c >= 50 && c <= 200), 'beech wale gift');
  assert.ok(costs.some((c) => c >= 500 && c <= 5000), 'mehange gift');
  assert.ok(wallet.data.catalog.every((g) => g.name && g.icon && g.color && g.tier));

  const checkin = await a.call('/api/me/coins/check-in', { method: 'POST' });
  assert.equal(checkin.data.awarded, 25);
  assert.equal(checkin.data.balance, 125);
  const again = await a.call('/api/me/coins/check-in', { method: 'POST' });
  assert.equal(again.data.awarded, 0, 'check-in roz ek baar');
  assert.equal(again.data.balance, 125);

  // Moment post: +5, roz max 3 rewarded
  for (let i = 0; i < 4; i += 1) {
    const m = await a.call('/api/moments', { method: 'POST', body: { body: `Learning day ${i}`, language: 'English' } });
    assert.equal(m.status, 200, JSON.stringify(m.data));
  }
  wallet = await a.call('/api/me/coins');
  assert.equal(wallet.data.balance, 140, 'moment se max 15');
  assert.equal(wallet.data.earnRules.find((r) => r.kind === 'moment').doneToday, 3);

  // Correction: +5
  const moments = await b.call('/api/moments');
  const mid = moments.data.posts.find((p) => p.author.username === 'gift_a').id;
  const corr = await b.call(`/api/moments/${mid}/corrections`, {
    method: 'POST', body: { correctedText: 'Learning every day.', note: 'Good try' },
  });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  assert.equal((await b.call('/api/me/coins')).data.balance, 105);

  // Voice room join: +5 ek baar naye join par
  const room = await a.call('/api/rooms', { method: 'POST', body: { title: 'Gift room', kind: 'voice', language: 'English' } });
  assert.equal(room.status, 200, JSON.stringify(room.data));
  const roomId = room.data.room.id;
  assert.equal((await b.call(`/api/rooms/${roomId}/join`, { method: 'POST' })).status, 200);
  assert.equal((await b.call('/api/me/coins')).data.balance, 110);
  await b.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  assert.equal((await b.call('/api/me/coins')).data.balance, 110, 'dobara join par farming nahi');

  // Room gift: dono member hon tabhi
  const roomGift = await b.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'tea', receiverUsername: 'gift_a', contextType: 'room', contextId: roomId, idempotencyKey: key('room') },
  });
  assert.equal(roomGift.status, 200, JSON.stringify(roomGift.data));
  assert.equal(roomGift.data.balance, 100);
  const roomMsgs = await a.call(`/api/rooms/${roomId}`);
  assert.ok(roomMsgs.data.messages.some((m) => m.gift && m.gift.giftId === 'tea'));
  await b.call(`/api/rooms/${roomId}/leave`, { method: 'POST' });
});

test('gift: chat me katna, receiver gallery, dohra katna rok, balance minus nahi', async () => {
  const a = await loginUser('gift-c@example.com', 'Gift C', 'gift_c');
  const b = await loginUser('gift-d@example.com', 'Gift D', 'gift_d');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'gift_d' } });
  const chatId = dm.data.chat.id;

  const sent = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'cake', receiverUsername: 'gift_d', contextType: 'chat', contextId: chatId, note: 'Good work', idempotencyKey: key('chat1') },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.balance, 50, 'cake 50 kata');
  assert.equal(sent.data.message.type, 'gift');
  assert.equal(sent.data.message.gift.name, 'Cake');

  // Wahi key dobara: dohra katna nahi
  const dup = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'cake', receiverUsername: 'gift_d', contextType: 'chat', contextId: chatId, note: 'Good work', idempotencyKey: key('chat1') },
  });
  assert.equal(dup.status, 200);
  assert.equal(dup.data.duplicate, true);
  assert.equal((await a.call('/api/me/coins')).data.balance, 50);

  // Wahi key, alag gift: conflict
  const conflict = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'star', receiverUsername: 'gift_d', contextType: 'chat', contextId: chatId, idempotencyKey: key('chat1') },
  });
  assert.equal(conflict.status, 409);

  // Receiver: gallery + notification, gift ke coin ka 40% balance me judta hai
  const gallery = await b.call('/api/users/gift_d/gifts');
  assert.equal(gallery.data.gifts.total, 1);
  assert.equal(gallery.data.gifts.byGift[0].giftId, 'cake');
  assert.equal((await b.call('/api/me/coins')).data.balance, 120, 'cake 50 ka 40% = 20 coin mile');
  const notifs = await b.call('/api/notifications');
  assert.ok(notifs.data.notifications.some((n) => n.type === 'gift'));
  const profile = await a.call('/api/users/gift_d/profile');
  assert.equal(profile.data.profile.gifts.total, 1);

  // Mehenga gift balance se zyada: katna nahi, minus nahi
  const poor = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'palace', receiverUsername: 'gift_d', contextType: 'profile', idempotencyKey: key('palace') },
  });
  assert.equal(poor.status, 400);
  assert.equal(poor.data.code, 'insufficient_coins');
  assert.equal((await a.call('/api/me/coins')).data.balance, 50);

  // Khud ko gift nahi, galat gift nahi, key bina nahi
  assert.equal((await a.call('/api/gifts/send', {
    method: 'POST', body: { giftId: 'flower', receiverUsername: 'gift_c', contextType: 'profile', idempotencyKey: key('self') },
  })).status, 400);
  assert.equal((await a.call('/api/gifts/send', {
    method: 'POST', body: { giftId: 'nope', receiverUsername: 'gift_d', contextType: 'profile', idempotencyKey: key('bad') },
  })).status, 400);
  assert.equal((await a.call('/api/gifts/send', {
    method: 'POST', body: { giftId: 'flower', receiverUsername: 'gift_d', contextType: 'profile' },
  })).status, 400);

  // Profile gift
  const prof = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'flower', receiverUsername: 'gift_d', contextType: 'profile', idempotencyKey: key('profile') },
  });
  assert.equal(prof.status, 200, JSON.stringify(prof.data));
  assert.equal(prof.data.balance, 45);
  assert.equal(prof.data.receiverCoins, 2, 'flower 5 ka 40% = 2');
  assert.equal((await b.call('/api/me/coins')).data.balance, 122);
  const history = await a.call('/api/me/coins');
  assert.ok(history.data.history.some((t) => t.kind === 'gift_sent' && t.amount === -50));
  assert.equal(history.data.giftsSent.total, 2);
});

test('admin: hisaab, freeze, adjustment, gift remove + refund ek baar', async () => {
  const admin = await loginUser('admin@example.com', 'Admin', 'gift_admin');
  const a = await loginUser('gift-e@example.com', 'Gift E', 'gift_e');
  const b = await loginUser('gift-f@example.com', 'Gift F', 'gift_f');
  assert.equal((await a.call('/api/admin/coins')).status, 403);

  const overview = await admin.call('/api/admin/coins?q=gift_e');
  assert.equal(overview.status, 200);
  assert.ok(overview.data.catalog.length >= 24);
  const userE = overview.data.users.find((u) => u.username === 'gift_e');
  assert.equal(userE.coinBalance, 100);

  // Adjustment: reason zaroori, minus balance nahi
  assert.equal((await admin.call(`/api/admin/coins/users/${userE.id}`, {
    method: 'PATCH', body: { adjustment: 100001, reason: 'test' },
  })).status, 400);
  assert.equal((await admin.call(`/api/admin/coins/users/${userE.id}`, {
    method: 'PATCH', body: { adjustment: -500, reason: 'test' },
  })).status, 400);
  const funded = await admin.call(`/api/admin/coins/users/${userE.id}`, {
    method: 'PATCH', body: { adjustment: 1000, reason: 'Test funding' },
  });
  assert.equal(funded.data.user.coinBalance, 1100);

  // Mehenga gift bachat ke baad
  const crown = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'crown', receiverUsername: 'gift_f', contextType: 'profile', idempotencyKey: key('crown') },
  });
  assert.equal(crown.status, 200, JSON.stringify(crown.data));
  assert.equal(crown.data.balance, 600);
  const giftId = crown.data.gift.id;

  // Freeze: gift + check-in band
  await admin.call(`/api/admin/coins/users/${userE.id}`, { method: 'PATCH', body: { frozen: true } });
  assert.equal((await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'flower', receiverUsername: 'gift_f', contextType: 'profile', idempotencyKey: key('frozen') },
  })).status, 403);
  assert.equal((await a.call('/api/me/coins/check-in', { method: 'POST' })).status, 403);
  await admin.call(`/api/admin/coins/users/${userE.id}`, { method: 'PATCH', body: { frozen: false } });

  // Remove + refund sirf ek baar
  assert.equal((await b.call('/api/me/coins')).data.balance, 300, 'crown 500 ka 40% = 200 mile');
  const removed = await admin.call(`/api/admin/gifts/${giftId}`, { method: 'DELETE', body: { refund: true } });
  assert.equal(removed.data.refunded, true);
  assert.equal((await a.call('/api/me/coins')).data.balance, 1100);
  assert.equal((await b.call('/api/me/coins')).data.balance, 100, 'refund par 40% wapas liye gaye');
  assert.equal((await b.call('/api/users/gift_f/gifts')).data.gifts.total, 0);
  const again = await admin.call(`/api/admin/gifts/${giftId}`, { method: 'DELETE', body: { refund: true } });
  assert.equal(again.data.refunded, false);
  assert.equal((await a.call('/api/me/coins')).data.balance, 1100, 'refund do baar nahi');
});

test('UI: coin card, gift sheet, icons, khareedna nahi likha, cache-bust', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const adminHtml = fs.readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z24/);
  assert.match(html, /id="coin-card"/);
  assert.match(html, /id="btn-composer-gift"/);
  assert.match(js, /function openGiftSheet/);
  assert.match(js, /function openCoinsSheet/);
  assert.match(js, /Coins are earned, not bought/);
  assert.match(js, /Everyday gifts/);
  assert.match(js, /Luxury gifts/);
  for (const icon of ['coin', 'gift', 'flower', 'tea', 'candy', 'teddy', 'medal', 'gem', 'ring', 'crown', 'car', 'yacht', 'plane', 'rocket', 'island', 'castle', 'palace']) {
    assert.match(js, new RegExp(`\\b${icon}: '<`), `${icon} icon`);
  }
  assert.match(adminHtml, /Coins &amp; Gifts/);
});
