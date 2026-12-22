import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('tab icon design jaise patli line wale, realistic icon tab me nahi', () => {
  const nav = index.match(/<nav class="tab-bar">[\s\S]*?<\/nav>/)[0];
  assert.equal((nav.match(/tab-line-icon/g) || []).length, 5);
  assert.doesNotMatch(nav, /data-icon=/);
  assert.match(nav, /Talks/); assert.match(nav, /Chat/);
  assert.match(nav, /Moments/); assert.match(nav, /Voice\/Live/); assert.match(nav, /Me/);
  // laal ginti badge Chat tab par, asal unread count se
  assert.match(nav, /data-tab="communities"[\s\S]*?id="talks-badge"/);
  assert.match(app, /unreadTotal/);
});

test('active tab par violet gola glow aur neeche batti', () => {
  assert.match(css, /\.tab-bar \.tab\.active \.tab-icon-wrap\{background:radial-gradient/);
  assert.match(css, /#7c3aed/);
  assert.match(css, /\.tab-bar \.tab\.active::after/);
  assert.match(css, /\.tab-badge\{[^}]*background:#ff2e4d/);
  assert.match(index, /20261222z17/);
});

test('Instagram jaisa like: khaali dil, bhara laal, double-tap safed dil', () => {
  assert.match(app, /lineIconNode\('heart'\)/);
  assert.match(app, /burstHeart\(\)/);
  assert.match(css, /\.post-action\.liked \.line-icon svg[^}]*fill:#ff3040/);
  assert.match(css, /\.reel-action-btn\.liked \.line-icon svg\{fill:#ff3040/);
  assert.match(css, /@keyframes ig-heart-burst/);
  assert.match(css, /\.double-tap-heart svg\{[^}]*fill:#fff/);
  // count asal server se, fake nahi
  assert.match(app, /post\.likeCount = data\.likeCount/);
  assert.match(app, /reel\.likeCount = data\.likeCount/);
});
