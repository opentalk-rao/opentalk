import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-complete-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-complete';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server } = await import('../server.js');
await new Promise((resolve) => server.listen(0, resolve));
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

function client() {
  let cookie = '';
  async function call(pathName, options = {}) {
    const resp = await fetch(base + pathName, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const setCookie = resp.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    let data = {};
    try { data = await resp.json(); } catch { /* ignore */ }
    return { status: resp.status, data, headers: resp.headers };
  }
  return { call };
}
async function loginUser(email, name, username, extra = {}) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  const profile = await c.call('/api/me', { method: 'PATCH', body: { name, username, ...extra } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  return c;
}

test('splash hamesha hate: inline failsafe + app.js failsafe + attach menu defined', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(html, /Splash failsafe/);
  assert.match(html, /getElementById\('splash'\)/);
  assert.ok(js.indexOf('Splash failsafe sabse pehle') < 400, 'failsafe app.js ke shuru me');
  assert.match(js, /function openAttachMenu\(\)/);
  assert.match(js, /function pollNode\(/);
  assert.match(js, /function locationNode\(/);
});

test('A-to-Z: profile, discover, moments, learning, search, settings, rooms', async () => {
  const dobAdult = new Date(Date.now() - 25 * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const a = await loginUser('comp-a@example.com', 'Comp A', 'comp_a', {
    nativeLanguage: 'Hindi', learningLanguage: 'English', country: 'India',
    proficiency: 'Beginner', interests: 'Music, cricket', learningGoals: 'Job',
    dateOfBirth: dobAdult,
  });
  const b = await loginUser('comp-b@example.com', 'Comp B', 'comp_b', {
    nativeLanguage: 'English', learningLanguage: 'Hindi', country: 'India',
    proficiency: 'Fluent', interests: 'Music', dateOfBirth: dobAdult,
  });
  const me = await a.call('/api/me');
  assert.equal(me.data.user.proficiency, 'Beginner');
  assert.equal(me.data.user.ageGroup, 'adult');
  assert.equal(me.data.user.dateOfBirth, dobAdult);
  // Under-13 DOB rejected
  const kidDob = new Date(Date.now() - 10 * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  assert.equal((await a.call('/api/me', { method: 'PATCH', body: { dateOfBirth: kidDob } })).status, 400);
  assert.equal((await a.call('/api/me', { method: 'PATCH', body: { proficiency: 'Super' } })).status, 400);

  // Discover filters
  const disc = await a.call('/api/discover?interest=music&proficiency=Fluent&new=1');
  assert.ok(disc.data.users.some((u) => u.username === 'comp_b'));
  const discNone = await a.call('/api/discover?interest=chess');
  assert.ok(!discNone.data.users.some((u) => u.username === 'comp_b'));

  // Moment topic/hashtag, edit, comment reply
  const moment = await a.call('/api/moments', { method: 'POST', body: { body: 'I learn English #daily', language: 'English', topic: 'Daily life' } });
  assert.equal(moment.status, 200, JSON.stringify(moment.data));
  const pid = moment.data.post.id;
  assert.equal(moment.data.post.topic, 'Daily life');
  assert.deepEqual(moment.data.post.hashtags, ['daily']);
  const byTopic = await b.call('/api/moments?topic=Daily%20life');
  assert.ok(byTopic.data.posts.some((p) => p.id === pid));
  const byTag = await b.call('/api/moments?hashtag=daily');
  assert.ok(byTag.data.posts.some((p) => p.id === pid));
  assert.equal((await b.call(`/api/posts/${pid}`, { method: 'PATCH', body: { caption: 'hacked' } })).status, 404);
  const edited = await a.call(`/api/posts/${pid}`, { method: 'PATCH', body: { caption: 'I learn English every day #daily', topic: 'Daily life' } });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.ok(edited.data.post.editedAt);
  const c1 = await b.call(`/api/posts/${pid}/comments`, { method: 'POST', body: { body: 'Good!' } });
  assert.equal(c1.status, 200, JSON.stringify(c1.data));
  const c2 = await a.call(`/api/posts/${pid}/comments`, { method: 'POST', body: { body: 'Thank you', parentId: c1.data.comment.id } });
  assert.equal(c2.data.comment.parentId, c1.data.comment.id);

  // Vocabulary + learning + corrections
  const vocab = await a.call('/api/me/vocabulary', { method: 'POST', body: { word: 'brave', meaning: 'bahadur', language: 'English' } });
  assert.equal(vocab.status, 200, JSON.stringify(vocab.data));
  const learn = await a.call('/api/me/learning');
  assert.equal(learn.data.vocabCount, 1);
  assert.ok(learn.data.streak >= 1);
  assert.equal((await a.call(`/api/me/vocabulary/${vocab.data.word.id}`, { method: 'DELETE' })).status, 200);
  const corr = await b.call(`/api/moments/${pid}/corrections`, { method: 'POST', body: { correctedText: 'I learn English every day.', note: 'Good sentence' } });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  const myCorr = await a.call('/api/me/corrections');
  assert.ok(myCorr.data.corrections.length >= 1);

  // Search + history
  const search = await a.call('/api/search/all?q=daily');
  assert.equal(search.status, 200, JSON.stringify(search.data));
  assert.ok(search.data.posts.some((p) => p.id === pid));
  const hist = await a.call('/api/me/search-history');
  assert.ok(hist.data.searches.includes('daily'));
  assert.equal((await a.call('/api/me/search-history', { method: 'DELETE' })).status, 200);

  // Settings: sessions, storage, export, blocked, notif prefs
  const sessions = await a.call('/api/me/sessions');
  assert.ok(sessions.data.sessions.length >= 1 && sessions.data.sessions[0].current);
  const storage = await a.call('/api/me/storage');
  assert.ok(storage.data.posts >= 1);
  const exp = await a.call('/api/me/export');
  assert.equal(exp.data.profile.username, 'comp_a');
  assert.ok(Array.isArray(exp.data.posts));
  const prefs = await a.call('/api/me', { method: 'PATCH', body: { notifPrefs: { likes: false } } });
  assert.equal(prefs.data.user.notifPrefs.likes, false);
  assert.equal(prefs.data.user.notifPrefs.messages, true);

  // Sticker in DM
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'comp_b' } });
  assert.equal(dm.status, 200, JSON.stringify(dm.data));
  const chatId = dm.data.chat.id;
  const stickers = await a.call('/api/stickers');
  assert.ok(stickers.data.stickers.length >= 8);
  const sent = await a.call(`/api/chats/${chatId}/sticker`, { method: 'POST', body: { stickerId: stickers.data.stickers[0].id } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(sent.data.message.type, 'sticker');
  assert.equal((await a.call(`/api/chats/${chatId}/sticker`, { method: 'POST', body: { stickerId: 'nope' } })).status, 400);

  // Dictionary validation (no external call for bad word)
  assert.equal((await a.call('/api/dictionary?word=123')).status, 400);

  // Voice room lifecycle
  const room = await a.call('/api/rooms', { method: 'POST', body: { title: 'Hindi English practice', kind: 'voice', language: 'English' } });
  assert.equal(room.status, 200, JSON.stringify(room.data));
  const roomId = room.data.room.id;
  const joined = await b.call(`/api/rooms/${roomId}/join`, { method: 'POST' });
  assert.equal(joined.data.room.myRole, 'listener');
  const hand = await b.call(`/api/rooms/${roomId}/hand`, { method: 'POST', body: { raised: true } });
  assert.ok(hand.data.room.members.some((m) => m.username === 'comp_b' && m.handRaised));
  const bId = hand.data.room.members.find((m) => m.username === 'comp_b').id;
  const promoted = await a.call(`/api/rooms/${roomId}/moderate`, { method: 'POST', body: { userId: bId, action: 'speaker' } });
  assert.ok(promoted.data.room.members.some((m) => m.id === bId && m.role === 'speaker'));
  assert.equal((await b.call(`/api/rooms/${roomId}/moderate`, { method: 'POST', body: { userId: bId, action: 'mute' } })).status, 403);
  const msg = await b.call(`/api/rooms/${roomId}/messages`, { method: 'POST', body: { body: 'Hello everyone' } });
  assert.equal(msg.status, 200, JSON.stringify(msg.data));
  const list = await a.call('/api/rooms');
  assert.ok(list.data.rooms.some((r) => r.id === roomId && r.memberCount === 2));
  assert.equal((await b.call(`/api/rooms/${roomId}/report`, { method: 'POST', body: { reason: 'test report' } })).status, 200);
  await b.call(`/api/rooms/${roomId}/leave`, { method: 'POST' });
  await a.call(`/api/rooms/${roomId}/leave`, { method: 'POST' });
  const after = await a.call('/api/rooms');
  assert.ok(!after.data.rooms.some((r) => r.id === roomId));
});
