import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-ythome-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;
delete process.env.YOUTUBE_API_KEY;

// RSS/API stub: network kabhi nahi, jawab test ke haath me.
globalThis.__opentalkTrendFetch = async (url) => {
  const u = String(url);
  if (u.includes('googleapis.com/youtube/v3/search')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({
      items: [
        { id: { videoId: 'apiLongVid1' }, snippet: {
          title: 'API Wali Lambi Video', channelTitle: 'API Channel',
          channelId: 'UCapiChannel00000000001',
          publishedAt: new Date().toISOString() } },
        { id: { videoId: 'apiShortVi1' }, snippet: {
          title: 'API Wali Short', channelTitle: 'API Channel',
          channelId: 'UCapiChannel00000000001',
          publishedAt: new Date().toISOString() } },
      ],
    }) };
  }
  if (u.includes('googleapis.com/youtube/v3/videos')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({
      items: [
        { id: 'apiLongVid1', contentDetails: { duration: 'PT12M30S' } },
        { id: 'apiShortVi1', contentDetails: { duration: 'PT45S' } },
      ],
    }) };
  }
  return { ok: true, status: 200,
    text: async () => '<?xml version="1.0"?><feed></feed>' };
};

const { server, db } = await import('../server.js');
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

const DAY = 24 * 60 * 60 * 1000;
function insertVideo({ videoId, title, channel, handle, channelId, category,
  kind, publishedAt, source = 'auto' }) {
  db.prepare(
    `INSERT OR IGNORE INTO youtube_shorts
       (video_id, title, channel_name, channel_handle, sort_order, source,
        channel_id, published_at, category, creator_size, video_kind, created_at)
     VALUES (?, ?, ?, ?, 999, ?, ?, ?, ?, 'medium', ?, ?)`
  ).run(videoId, title, channel, handle, source, channelId, publishedAt,
    category, kind, Date.now());
}

test('YouTube home: lambi video + Shorts kataar, category, purani lambi prune nahi', async () => {
  // Pehle ek call se table/column taiyaar ho jayein.
  await fetch(`${base}/api/youtube-home`);
  const now = Date.now();
  insertVideo({ videoId: 'longComedy1', title: 'Hansi Wali Lambi Video',
    channel: 'Comedy Channel', handle: '@ComedyChannel',
    channelId: 'UCcomedyChannel00000001', category: 'comedy',
    kind: 'long', publishedAt: now - DAY });
  insertVideo({ videoId: 'longNews001', title: 'Aaj Ki Badi Khabar',
    channel: 'News Channel', handle: '@NewsChannel',
    channelId: 'UCnewsChannel0000000001', category: 'news',
    kind: 'long', publishedAt: now - 2 * DAY });
  insertVideo({ videoId: 'shortComedy', title: 'Chhoti Hansi #shorts',
    channel: 'Comedy Channel', handle: '@ComedyChannel',
    channelId: 'UCcomedyChannel00000001', category: 'comedy',
    kind: 'short', publishedAt: now - DAY });
  // 400 din purani lambi video: home pool me rahe, prune na ho.
  insertVideo({ videoId: 'longPurani1', title: 'Purani Lambi Video',
    channel: 'Comedy Channel', handle: '@ComedyChannel',
    channelId: 'UCcomedyChannel00000001', category: 'comedy',
    kind: 'long', publishedAt: now - 400 * DAY });
  // 200 din purani auto Short: refresh par prune ho jaye.
  insertVideo({ videoId: 'shortPurani', title: 'Purani Short #shorts',
    channel: 'Comedy Channel', handle: '@ComedyChannel',
    channelId: 'UCcomedyChannel00000001', category: 'comedy',
    kind: 'short', publishedAt: now - 200 * DAY });

  const home = await (await fetch(`${base}/api/youtube-home`)).json();
  assert.equal(home.ok, true);
  assert.equal(home.guest, true, 'guest bina login home dekhe');
  const longs = home.items.filter((i) => i.type === 'long').map((i) => i.video);
  const shelves = home.items.filter((i) => i.type === 'shorts');
  assert.ok(longs.some((v) => v.videoId === 'longComedy1'), 'home me lambi video card');
  assert.ok(longs.some((v) => v.videoId === 'longPurani1'),
    'purani lambi video prune nahi hui');
  assert.ok(shelves.length >= 1
    && shelves[0].videos.some((v) => v.videoId === 'shortComedy'),
    'home me Shorts kataar');
  assert.ok(home.counts.long >= 3 && home.counts.short >= 1, 'pool ginati asal');
  assert.equal(home.searchScope, 'pool', 'key na ho to khoj pool tak seemit');
  assert.ok(!db.prepare('SELECT id FROM youtube_shorts WHERE video_id=?')
    .get('shortPurani'), 'purani auto Short prune hui');
  assert.ok(db.prepare('SELECT id FROM youtube_shorts WHERE video_id=?')
    .get('longPurani1'), 'purani lambi DB me salamat');

  const comedy = await (await fetch(`${base}/api/youtube-home?category=comedy`)).json();
  const comedyLongs = comedy.items.filter((i) => i.type === 'long').map((i) => i.video);
  assert.ok(comedyLongs.length >= 1
    && comedyLongs.every((v) => v.category === 'comedy'), 'category chip kaam kare');
  const news = await (await fetch(`${base}/api/youtube-home?category=news`)).json();
  assert.ok(news.items.filter((i) => i.type === 'long')
    .every((i) => i.video.category === 'news'), 'news category alag');
});

test('Watch/channel/search andar hi, bahari link UI me nahi', async () => {
  const watch = await (await fetch(`${base}/api/youtube-watch/longComedy1`)).json();
  assert.equal(watch.video.videoId, 'longComedy1');
  assert.match(watch.video.embedUrl, /youtube-nocookie\.com\/embed\/longComedy1/,
    'official embed player andar');
  assert.ok(watch.related.longs.length >= 1, 'watch ke neeche aur video');
  assert.ok(watch.related.shorts.length >= 1, 'watch ke neeche Shorts kataar');
  assert.ok(!watch.related.longs.some((v) => v.videoId === 'longComedy1'),
    'wahi video related me dobara nahi');

  const channel = await (await fetch(
    `${base}/api/youtube-channel?handle=@ComedyChannel`)).json();
  assert.equal(channel.channel.name, 'Comedy Channel');
  assert.ok(channel.shorts.some((v) => v.videoId === 'shortComedy'),
    'channel page par Shorts alag');
  assert.ok(channel.longs.some((v) => v.videoId === 'longComedy1'),
    'channel page par lambi video alag');
  const missing = await fetch(`${base}/api/youtube-channel?handle=@NahiHai`);
  assert.equal(missing.status, 404, 'na mila channel imaandaar 404');

  const search = await (await fetch(
    `${base}/api/youtube-search?q=${encodeURIComponent('hansi')}`)).json();
  assert.ok(search.videos.some((v) => v.videoId === 'longComedy1'),
    'search me lambi video');
  assert.ok(search.shorts.some((v) => v.videoId === 'shortComedy'),
    'search me Short bhi');
  assert.match(search.scopeNote, /pool/, 'key bina seema saaf dikhe');

  const html = await (await fetch(`${base}/`)).text();
  for (const marker of ['yt-home', 'yt-subnav', 'yt-view-home', 'yt-view-shorts']) {
    assert.ok(html.includes(marker), `page me ${marker}`);
  }
  assert.match(html, /app\.js\?v=20261222z17/, 'cache-bust badha');
  const appJs = await (await fetch(`${base}/app.js`)).text();
  for (const marker of ['loadYtHome', 'openYtWatch', 'openYtChannel',
    'openYtSearch', 'ytLongCard', 'ytShortsShelf', '?watch=']) {
    assert.ok(appJs.includes(marker), `app.js me ${marker}`);
  }
  assert.ok(!appJs.includes('.watchUrl'), 'UI me YouTube watch link nahi');
  assert.ok(!appJs.includes('.channelUrl'), 'UI me YouTube channel link nahi');
  assert.ok(!appJs.includes('sub_confirmation'), 'Subscribe bahar nahi bhejta');
  const styleCss = await (await fetch(`${base}/style.css`)).text();
  assert.ok(styleCss.includes('.yt-watch-iframe'), 'watch player style');
  assert.ok(styleCss.includes('.yt-shelf-row'), 'Shorts kataar style');
});

test('YOUTUBE_API_KEY ho to official API search, key jawab me nahi', async () => {
  process.env.YOUTUBE_API_KEY = 'test-key-kabhi-asli-nahi';
  try {
    const resp = await fetch(`${base}/api/youtube-search?q=api%20wali`);
    const text = await resp.text();
    assert.ok(!text.includes('test-key-kabhi-asli-nahi'), 'key jawab me nahi dikhti');
    const data = JSON.parse(text);
    assert.equal(data.searchScope, 'youtube', 'key ho to poori YouTube khoj');
    const long = data.videos.find((v) => v.videoId === 'apiLongVid1');
    const short = data.videos.find((v) => v.videoId === 'apiShortVi1');
    assert.ok(long && long.videoKind === 'long', 'API lambi video duration se pehchani');
    assert.ok(short && short.videoKind === 'short', 'API Short duration se pehchani');
    assert.match(long.embedUrl, /youtube-nocookie\.com\/embed\//,
      'API video bhi official embed se andar chale');
  } finally {
    delete process.env.YOUTUBE_API_KEY;
  }
});
