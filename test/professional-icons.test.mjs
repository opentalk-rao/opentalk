import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const findJs = fs.readFileSync(new URL('find.js', pub), 'utf8');
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const findCss = fs.readFileSync(new URL('find.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

test('professional icon: AI image icon kahin nahi, ek hi line style', () => {
  for (const src of [appJs, findJs, html]) {
    assert.ok(!src.includes('/ui-icons/'), 'AI ui-icon load nahi hota');
    assert.ok(!src.includes('/fx/'), 'AI fx icon load nahi hota');
  }
  assert.ok(!fs.existsSync(new URL('ui-icons/', pub)), 'ui-icons folder gaya');
  assert.ok(!fs.existsSync(new URL('fx/', pub)), 'fx folder gaya');
  assert.ok(!css.includes('.ai-icon'), 'AI icon CSS nahi');
  // Ek hi stroke har jagah: tab, app, find
  assert.ok(!html.includes('stroke-width="1.7"'), 'tab stroke bhi 1.8');
  assert.ok(html.includes('stroke-width="1.8"'), 'tab line icon 1.8');
  assert.ok(appJs.includes('stroke-width="1.8"'), 'app line icon 1.8');
  assert.ok(findJs.includes('stroke-width="1.8"'), 'find line icon 1.8');
  assert.ok(css.includes('Professional icon system'), 'professional size layer hai');
  assert.ok(findCss.includes('Professional icon size Find'), 'find size bhi waisa');
});

test('professional icon: emoji UI icon nahi, line icon lage', () => {
  for (const bad of ['👍 Like', '💬 Comment', '🔖 Save', '📱 Shorts', '🎬 Long videos', '▶ YouTube']) {
    assert.ok(!appJs.includes(bad), `emoji icon gaya: ${bad}`);
  }
  assert.ok(appJs.includes("'thumbs-up', 'Like'"), 'like par line icon');
  assert.ok(appJs.includes("iconNode('video')"), 'shorts/long par video icon');
  assert.ok(appJs.includes("iconNode('flame')"), 'streak par flame icon');
  assert.ok(html.includes('data-icon="close"'), 'clear search par close icon');
  assert.ok(!html.includes('>✕</button>'), '✕ glyph gaya');
  assert.match(html, /app\.js\?v=20261222z18/);
});

test('professional icon: har use hua icon naam maujood hai', () => {
  const defined = new Set([...appJs.matchAll(/^ {2}'?([\w-]+)'?: '/gm)].map((m) => m[1]));
  const used = new Set([
    ...[...appJs.matchAll(/iconNode\('([\w-]+)'/g)].map((m) => m[1]),
    ...[...html.matchAll(/data-icon="([\w-]+)"/g)].map((m) => m[1]),
  ]);
  for (const name of used) assert.ok(defined.has(name), `icon maujood: ${name}`);
});
