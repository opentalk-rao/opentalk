import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const findJs = fs.readFileSync(new URL('find.js', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

test('koi fake profile photo nahi: asal photo ya naam ka akshar', () => {
  assert.ok(!appJs.includes('/avatars/'), 'app.js me fake avatar photo nahi');
  assert.ok(!findJs.includes('/avatars/'), 'find.js me fake avatar photo nahi');
  assert.ok(!html.includes('/avatars/'), 'index me fake avatar photo nahi');
  assert.ok(!fs.existsSync(new URL('avatars/', pub)), 'avatars folder gaya');
  assert.ok(appJs.includes('node.textContent = initials(name, username)'), 'photo na ho to akshar');
  assert.ok(appJs.includes('img.src = avatar;'), 'photo sirf asal user ki');
  assert.match(html, /app\.js\?v=20261222z24/);
});
