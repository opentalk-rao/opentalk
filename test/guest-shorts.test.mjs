import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');

test('guest: "Watch Shorts without logging in" button guest view kholta hai', () => {
  assert.ok(html.includes('id="btn-guest-shorts"'), 'guest button login page par hai');
  assert.ok(html.includes('Watch Shorts without logging in'), 'button ka text hai');
  assert.match(appJs, /guestBtn\.addEventListener\('click', enterGuest\)/,
    'button enterGuest se juda hai');
  const enterGuest = appJs.slice(appJs.indexOf('function enterGuest()'));
  const body = enterGuest.slice(0, enterGuest.indexOf('\n}'));
  assert.ok(body.includes("showView('view-main')"), 'guest me main view khulta hai');
  assert.ok(body.includes('showReelsPane(true)'), 'guest me Shorts/video pane khulta hai');
  assert.ok(body.includes('state.guest = true'), 'guest mode on hota hai');
});

test('guest: script crash se guest button na atke', () => {
  // Regression: gayab #btn-chat-search par top-level addEventListener se
  // poori script crash ho gayi thi, splashHidden TDZ me atka aur guest
  // button dabane par kuch nahi khulta tha.
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const missing = [];
  for (const line of appJs.split('\n')) {
    const m = line.match(/^\$\('([^']+)'\)\.addEventListener/);
    if (m && !ids.has(m[1])) missing.push(m[1]);
  }
  assert.deepEqual(missing, [], `top-level handler wale id index.html me hain: ${missing}`);
  assert.ok(appJs.indexOf('let splashHidden') < appJs.indexOf('function enterGuest()'),
    'splashHidden enterGuest se pehle declare hai');
  assert.equal((appJs.match(/let splashHidden/g) || []).length, 1,
    'splashHidden ek hi baar declare hai');
});

test('guest: cache-bust badha', () => {
  assert.match(html, /app\.js\?v=20261222z17/);
  assert.match(html, /style\.css\?v=20261222z17/);
});
