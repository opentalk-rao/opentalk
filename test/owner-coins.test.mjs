import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-owner-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-owner-coins';
process.env.ADMIN_EMAIL = 'owner@example.com';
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

test('owner unlimited: gift par coin nahi katte, screen par Unlimited', async () => {
  const owner = await loginUser('owner@example.com', 'Owner', 'the_owner');
  const user = await loginUser('plain@example.com', 'Plain', 'plain_user');

  const me = await owner.call('/api/me');
  assert.equal(me.data.user.coinUnlimited, true, 'owner unlimited flag');
  const userMe = await user.call('/api/me');
  assert.equal(userMe.data.user.coinUnlimited, false, 'aam user unlimited nahi');

  const wallet = await owner.call('/api/me/coins');
  assert.equal(wallet.data.unlimited, true);
  assert.equal(wallet.data.checkInAvailable, false, 'owner ko check-in nahi chahiye');
  const before = wallet.data.balance;

  // Sabse mehenga gift (5000) bhi bina balance kate jaye, do baar.
  for (const n of [1, 2]) {
    const sent = await owner.call('/api/gifts/send', {
      method: 'POST',
      body: { giftId: 'palace', receiverUsername: 'plain_user', contextType: 'profile', idempotencyKey: `owner-gift-${n}` },
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    assert.equal(sent.data.unlimited, true);
    assert.equal(sent.data.balance, before, 'owner ka balance nahi kata');
  }
  const afterWallet = await owner.call('/api/me/coins');
  assert.equal(afterWallet.data.balance, before);
  const giftTx = afterWallet.data.history.filter((t) => t.kind === 'gift_sent');
  assert.equal(giftTx.length, 2);
  assert.ok(giftTx.every((t) => t.amount === 0 && /unlimited/i.test(t.reason)), 'history me saaf: coin nahi kate');

  const checkin = await owner.call('/api/me/coins/check-in', { method: 'POST' });
  assert.equal(checkin.data.awarded, 0);
  assert.match(checkin.data.message, /unlimited/i);
});

test('owner kisi ko bhi coin de sakta hai, aam user nahi de sakta', async () => {
  const owner = await loginUser('owner@example.com', 'Owner', 'the_owner');
  const user = await loginUser('plain2@example.com', 'Plain Two', 'plain_two');
  const other = await loginUser('plain3@example.com', 'Plain Three', 'plain_three');

  const beforeBal = (await user.call('/api/me/coins')).data.balance;
  const give = await owner.call('/api/owner/give-coins', {
    method: 'POST', body: { username: 'plain_two', amount: 777, note: 'Prize' },
  });
  assert.equal(give.status, 200, JSON.stringify(give.data));
  assert.equal(give.data.balance, beforeBal + 777);

  const wallet = await user.call('/api/me/coins');
  assert.equal(wallet.data.balance, beforeBal + 777, 'dusre ke balance me jud gaya');
  const tx = wallet.data.history.find((t) => t.kind === 'owner_gift');
  assert.ok(tx, 'history me owner_gift dikha');
  assert.equal(tx.amount, 777);
  assert.match(tx.reason, /given by owner @the_owner/);
  assert.match(tx.reason, /Prize/);

  // Aam user coin nahi de sakta.
  const denied = await other.call('/api/owner/give-coins', {
    method: 'POST', body: { username: 'plain_two', amount: 100 },
  });
  assert.equal(denied.status, 403, 'aam user ko rok');
  assert.equal((await user.call('/api/me/coins')).data.balance, beforeBal + 777, 'balance nahi badla');

  // Galat rakam / khud ko dena roka jaye.
  assert.equal((await owner.call('/api/owner/give-coins', {
    method: 'POST', body: { username: 'plain_two', amount: 0 },
  })).status, 400);
  assert.equal((await owner.call('/api/owner/give-coins', {
    method: 'POST', body: { username: 'the_owner', amount: 100 },
  })).status, 400);

  // Admin panel se bhi Give coins (badi rakam, bina reason ke bhi).
  const adminList = await owner.call('/api/admin/coins?q=plain_three');
  const target = adminList.data.users.find((u) => u.username === 'plain_three');
  assert.ok(target);
  assert.equal(target.coinUnlimited, false);
  const ownerRow = (await owner.call('/api/admin/coins?q=the_owner')).data.users
    .find((u) => u.username === 'the_owner');
  assert.equal(ownerRow.coinUnlimited, true, 'admin me owner Unlimited');
  const adj = await owner.call(`/api/admin/coins/users/${target.id}`, {
    method: 'PATCH', body: { adjustment: 5000 },
  });
  assert.equal(adj.status, 200, JSON.stringify(adj.data));
  assert.equal((await other.call('/api/me/coins')).data.balance, 100 + 5000);

  // Owner ko freeze/adjust nahi kar sakte.
  assert.equal((await owner.call(`/api/admin/coins/users/${ownerRow.id}`, {
    method: 'PATCH', body: { frozen: true },
  })).status, 400);
});

test('aam user ke niyam pehle jaise: balance se zyada gift nahi, minus nahi', async () => {
  const a = await loginUser('plain4@example.com', 'Plain Four', 'plain_four');
  await loginUser('plain5@example.com', 'Plain Five', 'plain_five');
  const wallet = await a.call('/api/me/coins');
  assert.equal(wallet.data.unlimited, false);
  assert.equal(wallet.data.balance, 100);
  const sent = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'palace', receiverUsername: 'plain_five', contextType: 'profile', idempotencyKey: 'plain-palace-1' },
  });
  assert.equal(sent.status, 400);
  assert.equal(sent.data.code, 'insufficient_coins');
  assert.equal((await a.call('/api/me/coins')).data.balance, 100, 'balance waisa ka waisa');
});

test('screen par Unlimited aur Give coins sirf owner ko', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const admin = fs.readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(app, /Unlimited coins/);
  assert.match(app, /state\.me\.isAdmin[\s\S]{0,300}Give coins/, 'profile Give coins sirf owner ko');
  assert.match(app, /\/api\/owner\/give-coins/);
  assert.match(admin, /Give coins/);
  assert.match(admin, /Unlimited coins \(owner\)/);
  assert.match(html, /app\.js\?v=20261222z14/, 'cache-bust badha');
});
