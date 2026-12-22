import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const findJs = readFileSync(new URL('../public/find.js', import.meta.url), 'utf8');
const findCss = readFileSync(new URL('../public/find.css', import.meta.url), 'utf8');
const style = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('Find design size: title, gole button, search mic, chips', () => {
  assert.match(findCss, /\.find-title\{margin:0;font-size:36px/);
  assert.match(findCss, /\.find-title::after\{[^}]*width:66px;height:4px/);
  assert.match(findCss, /\.find-round-btn\{width:48px;height:48px;border-radius:50%/);
  assert.match(findCss, /\.find-search\{height:56px;min-height:56px/);
  assert.match(findCss, /\.find-filter-chip\{[^}]*min-height:42px/);
  assert.match(findCss, /\.find-filter-chip\.active\{background:linear-gradient\(90deg,#7c3aed,#2563eb,#22d3ee\)/);
  assert.ok(findJs.includes("'Suggested for you'"), 'Suggested for you heading');
  assert.ok(findJs.includes("scan.setAttribute('aria-label', 'Scan QR code')"), 'QR button');
  assert.ok(findJs.includes("invite.setAttribute('aria-label', 'Invite people')"), 'invite button');
  assert.ok(findJs.includes("mic.setAttribute('aria-label', 'Voice search')"), 'mic button');
  assert.ok(findJs.includes('SpeechRecognition'), 'voice search asal browser API se');
});

test('Find design size: bada card, photo ring, chips bayein, button dayein', () => {
  assert.match(findCss, /\.find-card\{box-sizing:border-box;min-height:150px;padding:15px;border-radius:24px/);
  assert.match(findCss, /\.find-avatar\{flex:0 0 auto;width:66px;height:66px/);
  assert.match(findCss, /\.find-avatar \.dot\{[^}]*width:18px;height:18px/);
  assert.match(findCss, /\.find-name\{font-weight:800;font-size:20px/);
  assert.match(findCss, /\.find-card-bottom\{display:flex;align-items:center;gap:12px;margin-top:13px/);
  assert.match(findCss, /\.find-actions\{display:flex;flex-direction:row;gap:10px;flex:0 0 auto;margin-left:auto\}/);
  assert.match(findCss, /\.find-message\{[^}]*min-width:122px;min-height:44px/);
  assert.match(findCss, /@media \(max-width:380px\)/);
  assert.ok(findJs.includes("h('div', 'find-card-top')"), 'card upar photo/naam');
  assert.ok(findJs.includes("h('div', 'find-card-bottom')"), 'card neeche chips/button');
});

test('Find online ginti asal presence se, fake naam/count nahi', () => {
  assert.ok(server.includes('const onlineCount = db.prepare('), 'server onlineCount banata hai');
  assert.ok(server.includes('presence.has(u.id) && presence.get(u.id).size > 0'),
    'ginti asal socket presence se');
  assert.ok(server.includes('res.json({ ok: true, people, onlineCount, owner })'), 'API onlineCount + owner bhejta hai');
  assert.ok(findJs.includes('setOnlineCount(data.onlineCount)'), 'UI server count dikhata hai');
  assert.ok(!/Maya Rivera|Kenji Tanaka|Amara Okafor|Lucas Meyer|2,418/.test(findJs),
    'design image ka fake data app me nahi');
});

test('bottom nav patla professional, active gradient pill, cache-bust z16', () => {
  assert.match(style, /\.tab-bar\{min-height:62px/);
  assert.match(style, /\.tab-line-icon svg\{width:23px;height:23px\}/);
  assert.match(style, /\.tab-bar \.tab \.avatar\.mini,\.tab-bar \.tab\.active \.avatar\.mini\{width:28px;height:28px/);
  assert.match(style, /\.tab-bar \.tab\.active \.tab-icon-wrap\{width:54px;max-width:100%;background:linear-gradient\(90deg,#7c3aed,#2563eb,#22d3ee\)/);
  assert.match(index, /find\.css\?v=20261222z22/);
  assert.match(index, /find\.js\?v=20261222z22/);
});
