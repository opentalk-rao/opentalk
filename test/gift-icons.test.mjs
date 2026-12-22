import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const GIFT_IDS = ['flower','heart','tea','candy','balloon','chocolate','teddy','star','book','coffee','cake','medal','trophy','guitar','camera','bicycle','gem','ring','crown','car','yacht','plane','rocket','island','castle','palace'];

test('har gift ka alag realistic neon icon hai, halka size', () => {
  const hashes = new Set();
  let total = 0;
  for (const id of [...GIFT_IDS, 'coin']) {
    const file = path.join(root, 'public', 'gifts', `${id}.webp`);
    assert.ok(fs.existsSync(file), `${id} icon maujood`);
    const buf = fs.readFileSync(file);
    assert.ok(buf.length > 2000 && buf.length < 30000, `${id} size sahi`);
    hashes.add(crypto.createHash('md5').update(buf).digest('hex'));
    total += buf.length;
  }
  assert.equal(hashes.size, 27, 'koi do icon ek jaise nahi');
  assert.ok(total < 400 * 1024, 'kul size halka');
});

test('gift icon har jagah image se, SVG fallback ke saath, har gift ka apna effect', () => {
  const app = fs.readFileSync(path.join(root, 'public', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  assert.match(app, /GIFT_PNG_IDS/);
  assert.match(app, /\/gifts\/\$\{imageId\}\./);
  assert.match(app, /addEventListener\('error', \(\) => img\.remove\(\)\)/, 'image fail par SVG fallback');
  for (const id of GIFT_IDS) assert.match(app, new RegExp(`${id}: '(fall|float|rise|twinkle)'`), `${id} ka apna effect`);
  assert.match(app, /rocket: 'rise'/);
  assert.match(app, /flower: 'fall'/);
  assert.match(app, /heart: 'float'/);
  assert.match(app, /gem: 'twinkle'/);
  assert.match(css, /@keyframes gift-icon-float/);
  assert.match(css, /@keyframes fx-rise/);
  assert.match(html, /app\.js\?v=20261222z24/);
});
