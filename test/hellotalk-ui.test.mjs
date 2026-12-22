import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

test('tabs: Talks/Connect/Moments/Voice-Live/Me, reels menu se milta hai', () => {
  for (const label of ['>Talks</button>', '>Connect</button>', '>Moments</button>', '>Voice/Live</button>', '>Me</button>']) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(!html.includes('data-tab="reels"'), 'reels tab hata');
  assert.ok(html.includes('id="menu-reels"') && appJs.includes("$('menu-reels')"), 'menu se videos khulta hai');
  assert.ok(html.includes('id="btn-moments-videos"') && appJs.includes("$('btn-moments-videos')"), 'moments se videos');
  assert.ok(html.includes('id="pane-voice"') && html.includes('id="pane-reels"'), 'voice aur reels pane dono hain');
  assert.ok(appJs.includes("name === 'voice') loadRooms()"), 'voice tab rooms load karta hai');
  assert.ok(html.includes('id="talks-badge"') && appJs.includes('unreadTotal'), 'unread badge asal count se');
});

test('chat chips asal filter karte hain, desh ka nishan hai', () => {
  for (const f of ['all', 'online', 'unread', 'groups']) {
    assert.ok(html.includes(`data-chat-filter="${f}"`), f);
  }
  assert.ok(appJs.includes('state.chatFilter'), 'filter state hai');
  assert.ok(appJs.includes("filter === 'online'") && appJs.includes("filter === 'unread'"), 'online/unread filter asal');
  assert.ok(appJs.includes('country-badge') && appJs.includes('countryCode(chat.other.country)'), 'desh nishan');
});

test('partner card: Wave asal hello message bhejta hai', () => {
  assert.ok(appJs.includes('wave-btn'), 'wave button hai');
  assert.ok(appJs.includes("api('/api/chats/dm'"), 'wave DM kholta hai');
  assert.ok(appJs.includes('/messages`, { method: \'POST\', body: { body: hello }'), 'wave asal message bhejta hai');
  assert.ok(appJs.includes('partner-lang') && appJs.includes('partner-tag'), 'bhasha aur tag chip');
  assert.ok(appJs.includes('Active now'), 'active haal dikhta hai');
});

test('voice room: card, create sheet ke field, seat grid asal', () => {
  for (const id of ['room-title', 'room-language', 'room-category', 'room-private', 'room-kind', 'btn-create-room', 'btn-open-create-room']) {
    assert.ok(html.includes(`id="${id}"`), id);
    assert.ok(appJs.includes(`$('${id}')`) || id === 'room-title', `${id} handler/field juda hai`);
  }
  assert.ok(appJs.includes('isPrivate:'), 'private toggle server ko jaata hai');
  assert.ok(appJs.includes('category:'), 'topic server ko jaata hai');
  assert.ok(appJs.includes('room-seats') && appJs.includes('room-seat'), 'speaker seat grid');
  assert.ok(appJs.includes('room-listeners'), 'sunne walo ki photo');
});

test('chat screen: lavender bubble aur composer tool asal', () => {
  assert.ok(css.includes('--bubble-me: #e3e6fb'), 'lavender bubble');
  assert.ok(html.includes('placeholder="Type a message…"'));
  for (const id of ['btn-attach-menu', 'btn-composer-emoji', 'btn-composer-gift', 'btn-voice-note', 'btn-send-message']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
  assert.ok(appJs.includes('translateComposerText') && appJs.includes('correctLastMessage'), 'translate/correction attach menu me');
  assert.ok(appJs.includes('openStickerSheet(null)'), 'emoji button sticker kholta hai');
  assert.ok(appJs.includes('openTranslateSheet(text)'), 'translate asal sheet');
  assert.ok(appJs.includes('openCorrectionSheet(last)'), 'correction asal sheet');
});

test('Me screen: stats, tools grid, settings list sab asal', () => {
  for (const tool of ['grammar', 'favorites', 'notepad', 'records']) {
    assert.ok(html.includes(`data-tool="${tool}"`), tool);
  }
  assert.ok(appJs.includes("tool === 'grammar'") && appJs.includes("tool === 'favorites'")
    && appJs.includes("tool === 'notepad'") && appJs.includes("tool === 'records'"), 'har tool ka handler');
  for (const key of ['account', 'notifications', 'privacy', 'chat', 'learning', 'dark', 'about', 'help']) {
    assert.ok(html.includes(`data-settings="${key}"`), key);
  }
  assert.ok(appJs.includes("key === 'dark'") && appJs.includes('setAppearance'), 'dark mode asal badalta hai');
  assert.ok(html.includes('id="you-stats-cards"') && html.includes('id="learning-points-card"'), 'streak/points card');
  assert.ok(appJs.includes('/api/me/learning'), 'points asal data se');
  assert.ok(!html.includes('VIP'), 'koi nakli VIP nahi');
  assert.match(html, /app\.js\?v=20261222x/);
});
