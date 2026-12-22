import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-gift40-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-gift40';
process.env.ADMIN_EMAIL = 'owner40@example.com';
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

test('gift ka 40% receiver ke coin me judta hai, history saaf, dohra nahi', async () => {
  const owner = await loginUser('owner40@example.com', 'Owner', 'owner40');
  const a = await loginUser('g40-a@example.com', 'A', 'g40_a');
  const b = await loginUser('g40-b@example.com', 'B', 'g40_b');

  // Owner unlimited: Palace 5000 bheja, owner ka balance nahi kata,
  // receiver ko 40% = 2000 coin mile.
  const ownerBefore = (await owner.call('/api/me/coins')).data.balance;
  const palace = await owner.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'palace', receiverUsername: 'g40_a', contextType: 'profile', idempotencyKey: 'g40-palace-1' },
  });
  assert.equal(palace.status, 200, JSON.stringify(palace.data));
  assert.equal(palace.data.receiverCoins, 2000);
  assert.equal(palace.data.gift.receiverCoins, 2000);
  assert.equal(palace.data.balance, ownerBefore, 'owner unlimited, coin nahi kata');
  let walletA = await a.call('/api/me/coins');
  assert.equal(walletA.data.balance, 2100, '100 welcome + 2000');
  const tx = walletA.data.history.find((t) => t.kind === 'gift_received');
  assert.ok(tx, 'history me gift_received');
  assert.equal(tx.amount, 2000);
  assert.match(tx.reason, /40% of Palace gift from @owner40 \(2000 of 5000 coins\)/);

  // Wahi key dobara: receiver ko dohra credit nahi.
  const dup = await owner.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'palace', receiverUsername: 'g40_a', contextType: 'profile', idempotencyKey: 'g40-palace-1' },
  });
  assert.equal(dup.data.duplicate, true);
  assert.equal((await a.call('/api/me/coins')).data.balance, 2100);

  // Aam user: cake 50 bheja, bhejne wale ke 50 kate, receiver ko 20 mile.
  const cake = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'cake', receiverUsername: 'g40_b', contextType: 'profile', idempotencyKey: 'g40-cake-1' },
  });
  assert.equal(cake.status, 200, JSON.stringify(cake.data));
  assert.equal(cake.data.balance, 2050);
  assert.equal(cake.data.receiverCoins, 20);
  assert.equal((await b.call('/api/me/coins')).data.balance, 120);

  // Chhota gift: heart 8 ka 40% = 3 coin (floor).
  const heart = await b.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'heart', receiverUsername: 'g40_a', contextType: 'profile', idempotencyKey: 'g40-heart-1' },
  });
  assert.equal(heart.data.receiverCoins, 3);
  assert.equal((await b.call('/api/me/coins')).data.balance, 112);
  assert.equal((await a.call('/api/me/coins')).data.balance, 2053);

  // Khud ko gift band — apne coin ghuma kar badhana nahi hoga.
  assert.equal((await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'flower', receiverUsername: 'g40_a', contextType: 'profile', idempotencyKey: 'g40-self-1' },
  })).status, 400);
  assert.equal((await a.call('/api/me/coins')).data.balance, 2053);
});

test('UI: gift sheet me 40% likha, cache-bust z21', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z24/);
  assert.match(js, /they get \$\{Math\.floor\(gift\.cost \* 40 \/ 100\)\}/);
  assert.match(js, /40% of its coins are added to their balance/);
});
