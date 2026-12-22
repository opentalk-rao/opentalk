import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('normal message bubble normal size, tick chhota time ke paas', () => {
  assert.match(css, /\.ai-icon\{width:24px;height:24px;/, 'AI icon default size bandha hai');
  assert.match(css, /\.tick-icon \.ai-icon,\.tick-icon svg\{width:15px;height:15px;/, 'read tick 15px');
  assert.match(css, /\.msg\{width:fit-content;max-width:74%\}/, 'bubble text jitna');
  assert.match(css, /\.sticker-msg\{font-size:inherit;/, 'emoji/sticker message normal size');
  assert.doesNotMatch(css, /\.sticker-msg\{font-size:56px/, 'bada sticker font gaya');
});

test('gift bubble me usi gift ka AI neon icon (Palace -> palace.webp)', () => {
  assert.match(app, /gift\.giftId \|\| \(gift\.icon === 'bike' \? 'bicycle' : gift\.icon\) \|\| gift\.id/,
    'event id se pehle giftId/icon use hota hai');
  assert.match(app, /img\.src = `\/gifts\/\$\{imageId\}\.webp\?v=1`/);
  assert.ok(fs.existsSync(new URL('../public/gifts/palace.webp', import.meta.url)), 'palace icon maujood');
  assert.match(css, /\.gift-icon\.has-gift-img \.icon\{display:none\}/, 'purana nishan image ke peeche nahi');
  assert.match(css, /\.gift-message-card \.gift-icon-large\{width:54px;height:54px;/, 'gift icon saaf size');
  assert.match(html, /app\.js\?v=20261222z12/, 'cache-bust badha');
});
