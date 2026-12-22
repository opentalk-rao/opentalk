import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const findJs = fs.readFileSync(new URL('find.js', pub), 'utf8');
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

function list(dir) {
  return fs.readdirSync(new URL(`${dir}/`, pub)).filter((f) => f.endsWith('.webp'));
}
function totalBytes(dir) {
  return list(dir).reduce((n, f) => n + fs.statSync(new URL(`${dir}/${f}`, pub)).size, 0);
}

test('AI icon hate, patli line wale icon har jagah', () => {
  assert.ok(!fs.existsSync(new URL('ui-icons/', pub)), 'AI ui-icon folder gaya');
  assert.ok(!fs.existsSync(new URL('fx/', pub)), 'AI fx folder gaya');
  assert.ok(!appJs.includes('/ui-icons/'), 'AI icon load nahi hota');
  assert.ok(appJs.includes('function fillIcon('), 'fillIcon hai');
  assert.ok(appJs.includes('node.innerHTML = iconSvg(name)'), 'line SVG lagta hai');
  assert.ok(findJs.includes('function lineIcon('), 'find icons patli line wale');
  assert.ok(!css.includes('.ai-icon'), 'CSS me AI icon nahi');
  assert.match(html, /app\.js\?v=20261222z18/);
});

test('AI banner template, fake avatar nahi', () => {
  assert.ok(!fs.existsSync(new URL('avatars/', pub)), 'fake avatar folder gaya');
  assert.deepEqual(list('banners').sort(),
    ['aurora.webp', 'city.webp', 'hearts.webp', 'nebula.webp', 'ocean.webp', 'rocket.webp']);
  assert.ok(totalBytes('banners') < 400 * 1024);
  assert.ok(!appJs.includes('defaultAvatarUrl'), 'fake avatar function gaya');
  assert.ok(!appJs.includes('/avatars/'), 'fake avatar photo kahin nahi');
  assert.ok(appJs.includes('defaultBannerUrl'), 'profile par AI banner');
  assert.ok(appJs.includes('banner-choices'), 'banner chunav sheet');
  assert.ok(appJs.includes('function playEffect('), 'effect burst');
  assert.ok(appJs.includes('fx-line-icon'), 'effect me line icon');
  assert.ok(fs.existsSync(new URL('../../opentalk-ui-src/README.md', pub)),
    'template note save hai');
});
