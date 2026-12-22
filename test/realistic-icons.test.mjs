import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const pub = new URL('../public/', import.meta.url);
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');
const readme = fs.readFileSync(new URL('../../opentalk-ui-src/README.md', pub), 'utf8');

test('realistic 3D icons: 72 alag, bade saaf, design style', () => {
  const icons = fs.readdirSync(new URL('ui-icons/', pub)).filter((f) => f.endsWith('.webp'));
  assert.equal(icons.length, 72);
  const hashes = new Set(icons.map((f) => crypto.createHash('md5')
    .update(fs.readFileSync(new URL(`ui-icons/${f}`, pub))).digest('hex')));
  assert.equal(hashes.size, 72, 'har icon alag asal cheez');
  for (const name of ['camera', 'mic', 'phone', 'gift', 'coin', 'heart', 'bell', 'video']) {
    assert.ok(icons.includes(`${name}.webp`), name);
    assert.ok(fs.statSync(new URL(`ui-icons/${name}.webp`, pub)).size > 1500, `${name} halka dhundla nahi`);
  }
  const total = icons.reduce((n, f) => n + fs.statSync(new URL(`ui-icons/${f}`, pub)).size, 0);
  assert.ok(total < 400 * 1024, 'kul size seema me');
  assert.ok(css.includes('Realistic 3D icons'), 'glass ring style');
  assert.ok(css.includes('border-radius:50%!important'), 'gola, kaala dabba nahi');
  assert.match(html, /app\.js\?v=20261222z16/);
  assert.ok(readme.includes('3317e2a8'), 'nayi sheet template me save');
  assert.ok(readme.includes('2324a3f3'), 'dusri sheet template me save');
});
