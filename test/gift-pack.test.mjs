import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-giftpack-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-giftpack';
process.env.ADMIN_EMAIL = 'admin-pack@example.com';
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

test('gift list bahut badi: 62 gift, alag value, har icon file maujood', async () => {
  const a = await loginUser('pack-a@example.com', 'Pack A', 'pack_a');
  const wallet = await a.call('/api/me/coins');
  const catalog = wallet.data.catalog;
  assert.equal(catalog.length, 62, '26 purane + 36 naye gift');
  const costs = catalog.map((g) => g.cost);
  assert.equal(new Set(costs).size, costs.length, 'har gift ki alag coin value');
  assert.equal(new Set(catalog.map((g) => g.id)).size, 62, 'har gift ki alag id');
  const publicDir = new URL('../public/', import.meta.url);
  for (const g of catalog) {
    const png = new URL(`gifts/${g.id}.png`, publicDir);
    const webp = new URL(`gifts/${g.id}.webp`, publicDir);
    assert.ok(fs.existsSync(png) || fs.existsSync(webp), `${g.id} icon file maujood`);
  }
  const effects = new Set(catalog.map((g) => g.effect).filter(Boolean));
  assert.ok(effects.size >= 6, 'alag-alag effect');
  for (const e of ['spin', 'bounce', 'zoom', 'sway']) assert.ok(effects.has(e), `${e} effect`);
});

test('naya gift bhejna: galaxy 40% receiver ko, effect saath', async () => {
  const owner = await loginUser('admin-pack@example.com', 'Owner', 'pack_owner');
  const b = await loginUser('pack-b@example.com', 'Pack B', 'pack_b');
  const sent = await owner.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'galaxy', receiverUsername: 'pack_b', contextType: 'profile', idempotencyKey: 'pack-galaxy-1' },
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.receiverCoins, 1800, '4500 ka 40%');
  assert.equal(sent.data.gift.effect, 'spin');
  assert.equal((await b.call('/api/me/coins')).data.balance, 1900);
});

test('emoji/sticker/GIF: sticker 60, GIF pack 24, GIF bhejna asal', async () => {
  const a = await loginUser('pack-c@example.com', 'Pack C', 'pack_c');
  const b = await loginUser('pack-d@example.com', 'Pack D', 'pack_d');
  const data = await a.call('/api/stickers');
  assert.equal(data.data.stickers.length, 60);
  assert.equal(data.data.gifs.length, 24);
  const publicDir = new URL('../public/', import.meta.url);
  for (const g of data.data.gifs) {
    assert.ok(fs.existsSync(new URL(`gifs/${g.id}.gif`, publicDir)), `${g.id}.gif maujood`);
    assert.equal(g.url, `/gifs/${g.id}.gif`);
  }
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'pack_d' } });
  const chatId = dm.data.chat.id;
  const sent = await a.call(`/api/chats/${chatId}/gif`, { method: 'POST', body: { gifId: 'heart-beat' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.message.type, 'gif');
  assert.equal(sent.data.message.gifUrl, '/gifs/heart-beat.gif');
  const msgs = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(msgs.data.messages.some((m) => m.type === 'gif' && m.gifUrl === '/gifs/heart-beat.gif'));
  assert.equal((await a.call(`/api/chats/${chatId}/gif`, { method: 'POST', body: { gifId: 'nope' } })).status, 400);
  const sticker = await a.call(`/api/chats/${chatId}/sticker`, { method: 'POST', body: { stickerId: 'party' } });
  assert.equal(sticker.status, 200);
});

test('UI: emoji group, GIF tab, naye effect, template note, cache-bust', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z23/);
  assert.match(js, /EMOJI_GROUPS/);
  assert.match(js, /Emoji, GIF & Stickers/);
  assert.match(js, /GIFT_PNG_IDS/);
  for (const mode of ['fx-spin', 'fx-bounce', 'fx-zoom', 'fx-sway']) assert.match(css, new RegExp(mode));
  assert.match(css, /\.emoji-grid/);
  assert.match(css, /\.gif-grid/);
  assert.match(css, /\.msg-gif/);
  const note = fs.readFileSync(new URL('../../opentalk-gift-src/README.md', import.meta.url), 'utf8');
  assert.match(note, /gift_events\.receiver_coins/);
  assert.match(note, /GIF_PACK/);
});
