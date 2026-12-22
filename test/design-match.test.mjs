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
  assert.match(css, /\.icon-btn\{width:42px;height:42px\}/);
  assert.match(css, /\.tools-grid \.tool-tile \.ai-icon,\.tool-tile \.ai-icon\{width:44px;height:44px\}/);
});

test('design match: floating glass tab bar, glow background, glass card', () => {
  assert.match(css, /\.tab-bar\{margin:0 10px/);
  assert.match(css, /radial-gradient\(700px 460px at 115% -8%,rgba\(124,58,237,\.42\)/);
  assert.match(css, /\.people-row[^{]*\{background:rgba\(18,20,38,\.72\)/);
  assert.match(css, /conic-gradient\(from 210deg,#7c3aed,#ec4899,#22d3ee/);
});

test('design match: Find card Message/Follow neeche dayein, bada title', () => {
  assert.match(findCss, /\.find-actions\{display:flex;flex-direction:row;gap:10px;flex:0 0 auto;margin-left:auto\}/);
  assert.match(findCss, /\.find-title\{margin:0;font-size:36px/);
  assert.match(findCss, /\.find-card\{box-sizing:border-box;min-height:150px;padding:15px;border-radius:24px/);
  assert.match(findCss, /\.find-avatar\{flex:0 0 auto;width:66px;height:66px/);
});

test('design match: pehli baar dark premium theme, cache-bust z16', () => {
  assert.match(app, /ot-theme'\) === 'light' \? 'light' : 'dark'/);
  assert.match(index, /20261222z16/);
});
