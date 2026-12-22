import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = new URL('../public/', import.meta.url);
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const css = fs.readFileSync(new URL('style.css', pub), 'utf8');
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');

test('realistic AI icon hate: saaf patli line wale icon', () => {
  assert.ok(!fs.existsSync(new URL('ui-icons/', pub)), 'realistic icon folder gaya');
  assert.ok(!appJs.includes('/ui-icons/'), 'realistic icon load nahi hota');
  assert.ok(!css.includes('Realistic 3D icons'), 'realistic CSS layer gayi');
  assert.ok(!css.includes('.ai-icon'), 'kaala dabba wala icon CSS gaya');
  assert.ok(css.includes('Patli line wale professional icon'), 'line icon layer hai');
  assert.match(html, /app\.js\?v=20261222z21/);
});
