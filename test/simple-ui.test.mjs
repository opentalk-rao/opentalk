import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

test('simple UI: search sirf Chats aur Discover me, faltu dohra search nahi', () => {
  const chatsAt = html.indexOf('id="pane-chats"');
  const searchAt = html.indexOf('id="search-input"');
  const updatesAt = html.indexOf('id="pane-updates"');
  assert.ok(chatsAt > -1 && searchAt > chatsAt && searchAt < updatesAt,
    'global search Chats pane ke andar hai');
  assert.ok(!html.includes('explore-search'), 'feed ka dohra search hata');
  assert.ok(html.includes('id="discover-q"'), 'discover search bacha hai');
  assert.ok(html.includes('id="shorts-search-input"'), 'video search bacha hai');
});

test('simple UI: dohre button hate, feature menu/section me bache', () => {
  assert.ok(!html.includes('chat-quick-row'), 'chat quick row hata');
  assert.ok(!html.includes('btn-add-status'), 'status ke dohre button hate');
  assert.ok(!html.includes('id="btn-create-post"'), 'create post ka dohra bada button hata');
  assert.ok(html.includes('id="btn-header-create"'), 'header + se post banta hai');
  assert.ok(html.includes('id="my-status-row"'), 'status ring se status banta hai');
  // Messages/Calls header se menu me gaye, gayab nahi hue
  const menuAt = html.indexOf('id="menu-dropdown"');
  assert.ok(html.indexOf('id="btn-header-dm"') > menuAt, 'Messages menu me hai');
  assert.ok(html.indexOf('id="btn-calls-history"') > menuAt, 'Call history menu me hai');
});

test('simple UI: Learn/You ke hisse band-khulne wale section me', () => {
  const sections = html.match(/class="simple-section"/g) || [];
  assert.ok(sections.length >= 10, `simple section hain (${sections.length})`);
  for (const id of ['discover-native', 'moment-body', 'room-title', 'dict-word',
    'vocab-word', 'btn-new-group', 'you-native', 'set-appearance',
    'btn-you-starred', 'feedback-message', 'you-proficiency', 'btn-blocked-list']) {
    assert.ok(html.includes(`id="${id}"`), `${id} feature bacha hai`);
  }
  assert.ok(css.includes('.simple-section'), 'simple section style hai');
});

test('simple UI: My messages button asal me jude hain', () => {
  for (const id of ['btn-you-saved', 'btn-you-starred', 'btn-you-scheduled', 'btn-you-reminders']) {
    assert.ok(appJs.includes(`$('${id}')`), `${id} ka handler hai`);
  }
  assert.ok(appJs.includes('/api/chats/saved'), 'saved messages khulta hai');
  assert.ok(appJs.includes('/api/me/starred'), 'starred list aati hai');
});

test('simple UI: cache-bust badha', () => {
  assert.match(html, /app\.js\?v=20261222z14/);
  assert.match(html, /style\.css\?v=20261222z14/);
});
