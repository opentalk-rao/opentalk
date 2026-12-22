import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const pub = new URL('../public/', import.meta.url);
const html = fs.readFileSync(new URL('index.html', pub), 'utf8');
const appJs = fs.readFileSync(new URL('app.js', pub), 'utf8');
const findJs = fs.readFileSync(new URL('find.js', pub), 'utf8');
const allJs = appJs + findJs;

test('har button asal kaam kare: koi dummy button nahi', () => {
  // id wale har button ka handler ya data-wiring code me ho
  const ids = [...html.matchAll(/<button[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  const dead = ids.filter((id) => !allJs.includes(`'${id}'`) && !allJs.includes(`"${id}"`));
  assert.deepEqual(dead, [], `bina handler button: ${dead.join(', ')}`);
  // Tools aur Settings ke har tile/row ki branch ho
  for (const m of html.matchAll(/data-tool="([^"]+)"/g)) {
    assert.ok(appJs.includes(`tool === '${m[1]}'`), `tool ${m[1]} ki branch`);
  }
  for (const m of html.matchAll(/data-settings="([^"]+)"/g)) {
    assert.ok(appJs.includes(`key === '${m[1]}'`), `settings ${m[1]} ki branch`);
  }
  // Tab har ek switchTab se juda ho
  for (const m of html.matchAll(/data-tab="([^"]+)"/g)) {
    assert.ok(allJs.includes(m[1]), `tab ${m[1]} juda hai`);
  }
  assert.match(html, /app\.js\?v=20261222z11/);
});
