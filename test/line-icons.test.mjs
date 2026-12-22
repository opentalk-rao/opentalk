import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

test('AI icon hate: har jagah patli line wale professional icon', () => {
  assert.ok(!appJs.includes('/ui-icons/'), 'AI ui-icon kahin load nahi hota');
  assert.ok(!appJs.includes('/fx/'), 'AI fx icon kahin load nahi hota');
  assert.ok(!appJs.includes('AI_ICONS'), 'AI icon set gaya');
  assert.ok(!fs.existsSync(new URL('ui-icons/', pub)), 'ui-icons folder gaya');
  assert.ok(!fs.existsSync(new URL('fx/', pub)), 'fx folder gaya');
  assert.ok(!css.includes('.ai-icon'), 'CSS me AI icon layer nahi');
  assert.ok(appJs.includes('function fillIcon('), 'fillIcon hai');
  assert.ok(appJs.includes('node.innerHTML = iconSvg(name)'), 'line SVG lagta hai');
  assert.ok(appJs.includes('stroke-width="1.8"'), 'patli line tab jaisi');
  assert.ok(css.includes('Patli line wale professional icon'), 'saaf size layer hai');
  assert.ok(css.includes('.icon svg{width:22px;height:22px'), 'ek saaf size');
  assert.match(html, /app\.js\?v=20261222z17/);
});

test('gift icon pehchan ke liye waise hi rahe', () => {
  const gifts = fs.readdirSync(new URL('gifts/', pub)).filter((f) => f.endsWith('.webp'));
  assert.ok(gifts.length >= 26, 'gift icon maujood');
  assert.ok(gifts.includes('palace.webp'), 'palace gift icon hai');
  assert.ok(appJs.includes('`/gifts/${imageId}.webp?v=1`'), 'gift icon lagta hai');
  assert.ok(appJs.includes('function playEffect('), 'effect burst hai');
  assert.ok(appJs.includes('fx-line-icon'), 'effect me line icon');
});
