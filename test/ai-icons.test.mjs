import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';

const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const datingJs = fs.readFileSync(new URL('find.js', pub), 'utf8');
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

function list(dir) {
  return fs.readdirSync(new URL(`${dir}/`, pub)).filter((f) => f.endsWith('.webp'));
}
function totalBytes(dir) {
  return list(dir).reduce((n, f) => n + fs.statSync(new URL(`${dir}/${f}`, pub)).size, 0);
}

test('AI neon icons: 72 alag icon, halki file, SVG fallback', () => {
  const icons = list('ui-icons');
  assert.equal(icons.length, 72);
  const hashes = new Set(icons.map((f) => crypto.createHash('md5')
    .update(fs.readFileSync(new URL(`ui-icons/${f}`, pub))).digest('hex')));
  assert.equal(hashes.size, 72, 'har icon alag hai');
  assert.ok(totalBytes('ui-icons') < 400 * 1024, 'kul size seema me');
  for (const name of ['chat', 'users', 'layers', 'mic', 'heart', 'gift', 'settings', 'phone', 'video', 'smile']) {
    assert.ok(icons.includes(`${name}.webp`), name);
    assert.ok(appJs.includes(`'${name}'`) || appJs.includes(`${name} `), `${name} AI_ICONS me`);
  }
  assert.ok(appJs.includes('function fillIcon('), 'fillIcon hai');
  assert.ok(appJs.includes("img.src = `/ui-icons/${ai}.webp`"), 'AI icon lagta hai');
  assert.ok(appJs.includes("img.loading = 'lazy'"), 'lazy load');
  assert.ok(appJs.includes("node.innerHTML = iconSvg(name)"), 'SVG fallback hai');
  assert.ok(datingJs.includes('function lineIcon('), 'find icons design jaise patli line wale');
  assert.ok(css.includes('.icon .ai-icon'), 'icon size CSS');
  assert.match(html, /app\.js\?v=20261222z16/);
});

test('AI banner aur fx template, fake avatar nahi', () => {
  assert.ok(!fs.existsSync(new URL('avatars/', pub)), 'fake avatar folder gaya');
  assert.deepEqual(list('banners').sort(),
    ['aurora.webp', 'city.webp', 'hearts.webp', 'nebula.webp', 'ocean.webp', 'rocket.webp']);
  assert.deepEqual(list('fx').sort(),
    ['coin.webp', 'flame.webp', 'gift.webp', 'hand.webp', 'heart.webp', 'sparkle.webp']);
  assert.ok(totalBytes('banners') + totalBytes('fx') < 400 * 1024);
  assert.ok(!appJs.includes('defaultAvatarUrl'), 'fake avatar function gaya');
  assert.ok(!appJs.includes('/avatars/'), 'fake avatar photo kahin nahi');
  assert.ok(appJs.includes('defaultBannerUrl'), 'profile par AI banner');
  assert.ok(appJs.includes('banner-choices'), 'banner chunav sheet');
  assert.ok(appJs.includes('function playEffect('), 'AI fx burst');
  assert.ok(appJs.includes("img.src = `/fx/${name}.webp`"), 'fx icon animation me');
  assert.ok(fs.existsSync(new URL('../../opentalk-ui-src/README.md', pub)),
    'template note save hai');
});
