import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const findCss = readFileSync(new URL('../public/find.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('design match: AI icon gol glass ring me, kaala dabba nahi', () => {
  assert.match(css, /\.ai-icon\{border-radius:50%!important/);
  assert.match(css, /\.tab-icon\.icon \.ai-icon\{width:28px;height:28px\}/);
  assert.match(css, /\.icon-btn\{width:46px;height:46px;border-radius:50%/);
  assert.match(css, /\.tools-grid \.tool-tile \.ai-icon[^{]*\{width:52px;height:52px/);
});

test('design match: floating glass tab bar, glow background, glass card', () => {
  assert.match(css, /\.tab-bar\{margin:0 10px/);
  assert.match(css, /radial-gradient\(700px 460px at 115% -8%,rgba\(124,58,237,\.42\)/);
  assert.match(css, /\.people-row[^{]*\{background:rgba\(18,20,38,\.72\)/);
  assert.match(css, /conic-gradient\(from 210deg,#7c3aed,#ec4899,#22d3ee/);
});

test('design match: Find card Message/Follow neeche, bada title', () => {
  assert.match(findCss, /\.find-actions\{flex-direction:row;flex-basis:100%/);
  assert.match(findCss, /\.find-title\{font-size:2rem\}/);
});

test('design match: pehli baar dark premium theme, cache-bust z13', () => {
  assert.match(app, /ot-theme'\) === 'light' \? 'light' : 'dark'/);
  assert.match(index, /20261222z13/);
});
