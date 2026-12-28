import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const findJs = fs.readFileSync(new URL('../public/find.js', import.meta.url), 'utf8');
const adminJs = fs.readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8');
const privacy = fs.readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
const terms = fs.readFileSync(new URL('../public/terms.html', import.meta.url), 'utf8');

test('Learn with Ki rebrand: naam, tagline, Seekho/Class tab, purana feature salamat', () => {
  assert.ok(html.includes('<title>Learn with Ki — AI seekho, saath seekho, bilkul free</title>'));
  assert.ok(html.includes('AI seekho, saath seekho — bilkul free.'));
  assert.ok(html.includes('data-tab="seekho"') && html.includes('id="pane-seekho"'));
  assert.ok(html.includes('>Seekho</button>') && html.includes('>Class</button>'));
  assert.ok(html.includes('id="learn-root"') && appJs.includes('loadLearn()'));
  assert.ok(!html.includes('>OpenTalk<') && !html.includes('OpenTalk —'), 'purana naam UI me nahi');
  // Kuch delete nahi: chat, Moments, Find, voice room, gift sab hai
  for (const id of ['pane-chats', 'pane-updates', 'pane-communities', 'pane-voice', 'pane-you', 'find-root']) {
    assert.ok(html.includes(`id="${id}"`), `${id} bacha hai`);
  }
  assert.match(html, /app\.js\?v=20261228a1/);
  assert.ok(privacy.includes('Learning progress') && privacy.includes('Mentor badge'));
  assert.ok(terms.includes('Free learning') && terms.includes('does not guarantee income'));
  assert.ok(findJs.includes('isMentor') && findJs.includes("'Mentor'"), 'Find me Mentor chip');
  assert.ok(adminJs.includes('Make Mentor') && adminJs.includes('isMentor'), 'admin Mentor button');
  assert.ok(appJs.includes('Doubt board') && appJs.includes('Prompt library'));
  assert.ok(appJs.includes('Hafte ka challenge') && appJs.includes('Free AI tools'));
  assert.ok(appJs.includes('Aaj ka practice') && appJs.includes('interest-chip'));
});

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'learn-ki-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'learn-ki-test-secret';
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
    return { status: resp.status, data };
  }
  return { call };
}
async function loginUser(email, name, username) {
  const c = client();
  await c.call('/api/auth/request-otp', { method: 'POST', body: { email } });
  const { code } = await (await fetch(`${base}/api/test/last-code?email=${encodeURIComponent(email)}`)).json();
  assert.equal((await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } })).status, 200);
  assert.equal((await c.call('/api/me', { method: 'PATCH', body: { name, username } })).status, 200);
  return c;
}

test('Seekho: 5 course, lesson pura par coin ek baar, progress/badge/streak asal', async () => {
  const a = await loginUser('learn-a@example.com', 'Learn A', 'learn_a');
  const first = await a.call('/api/learn');
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.courses.length, 5);
  assert.deepEqual(first.data.courses.map((c) => c.id),
    ['ai-video', 'ai-photo', 'ai-voice', 'ai-app', 'prompt']);
  for (const course of first.data.courses) {
    assert.ok(course.lessons.length >= 3, course.id);
    for (const lesson of course.lessons) {
      assert.ok(lesson.body.length >= 3 && lesson.task.length > 10, lesson.id);
    }
  }
  assert.equal(first.data.progress.count, 0);
  assert.equal(first.data.progress.streak, 0);
  assert.ok(first.data.daily.lessonId && first.data.challenge.tag.startsWith('challenge-'));
  assert.deepEqual(first.data.challenge.entries, [], 'fake entry nahi');

  const coinsBefore = (await a.call('/api/me/coins')).data.balance;
  const done = await a.call('/api/learn/lessons/ai-video-1/complete', { method: 'POST' });
  assert.equal(done.status, 200);
  assert.equal(done.data.coinsAwarded, 20);
  assert.equal(done.data.progress.count, 1);
  assert.equal(done.data.progress.streak, 1);
  const again = await a.call('/api/learn/lessons/ai-video-1/complete', { method: 'POST' });
  assert.equal(again.data.alreadyDone, true);
  assert.equal(again.data.coinsAwarded, 0, 'dohra coin nahi');
  assert.equal((await a.call('/api/me/coins')).data.balance, coinsBefore + 20);
  assert.equal((await a.call('/api/learn/lessons/galat/complete', { method: 'POST' })).status, 404);

  for (const id of ['ai-video-2', 'ai-video-3']) {
    await a.call(`/api/learn/lessons/${id}/complete`, { method: 'POST' });
  }
  const after3 = await a.call('/api/learn');
  assert.ok(after3.data.progress.badges.includes('AI Video banana Starter'));
  assert.equal(after3.data.progress.level, 'Learner');
});

test('Practice post par course nishan, challenge entry asal like se', async () => {
  const a = await loginUser('learn-p@example.com', 'Learn P', 'learn_p');
  const b = await loginUser('learn-q@example.com', 'Learn Q', 'learn_q');
  const post = await a.call('/api/posts', { method: 'POST',
    body: { caption: 'Mera pehla hook', courseTag: 'ai-video-2' } });
  assert.equal(post.status, 200, JSON.stringify(post.data));
  assert.equal(post.data.post.courseTag, 'ai-video-2');
  const bad = await a.call('/api/posts', { method: 'POST',
    body: { caption: 'galat tag', courseTag: 'kuch-bhi' } });
  assert.equal(bad.data.post.courseTag, '', 'galat tag nahi lagta');

  const tag = (await a.call('/api/learn')).data.challenge.tag;
  const entry = await a.call('/api/posts', { method: 'POST',
    body: { caption: 'Challenge wala kaam', courseTag: tag } });
  assert.equal(entry.data.post.courseTag, tag);
  await b.call(`/api/posts/${entry.data.post.id}/like`, { method: 'POST' });
  const learn = await b.call('/api/learn');
  assert.equal(learn.data.challenge.entries.length, 1);
  assert.equal(learn.data.challenge.entries[0].likes, 1);
  assert.equal(learn.data.challenge.entries[0].username, 'learn_p');
});

test('Class: voice room par AI class khulti hai, Seekho list me aati hai', async () => {
  const host = await loginUser('learn-host@example.com', 'Host', 'learn_host');
  const room = await host.call('/api/rooms', { method: 'POST',
    body: { title: 'Hook kaise likhe class', kind: 'voice', category: 'AI Class', language: '' } });
  assert.equal(room.status, 200, JSON.stringify(room.data));
  assert.equal(room.data.room.category, 'AI Class');
  const list = await host.call('/api/rooms');
  assert.ok(list.data.rooms.some((r) => r.id === room.data.room.id));
});

test('Doubt board + prompt library: asal jawab, sahi chunav par coin, suraksha', async () => {
  const asker = await loginUser('learn-ask@example.com', 'Asker', 'learn_ask');
  const helper = await loginUser('learn-help@example.com', 'Helper', 'learn_help');
  const doubt = await asker.call('/api/doubts', { method: 'POST',
    body: { topic: 'AI Video', body: 'Hook likhne me kahan se shuru karu?' } });
  assert.equal(doubt.status, 200, JSON.stringify(doubt.data));
  const doubtId = doubt.data.doubt.id;
  const ans = await helper.call(`/api/doubts/${doubtId}/answers`, { method: 'POST',
    body: { body: 'Pehle 5 hook likho, sabse ajeeb wala chuno.' } });
  assert.equal(ans.status, 200);
  const answerId = ans.data.doubt.answers[0].id;
  // Helper khud sahi nahi chun sakta
  assert.equal((await helper.call(`/api/doubts/${doubtId}/solve`,
    { method: 'POST', body: { answerId } })).status, 403);
  const helperCoins = (await helper.call('/api/me/coins')).data.balance;
  const solved = await asker.call(`/api/doubts/${doubtId}/solve`,
    { method: 'POST', body: { answerId } });
  assert.equal(solved.data.doubt.solved, true);
  assert.equal((await helper.call('/api/me/coins')).data.balance, helperCoins + 15);
  // Dobara solve par dohra coin nahi
  await asker.call(`/api/doubts/${doubtId}/solve`, { method: 'POST', body: { answerId } });
  assert.equal((await helper.call('/api/me/coins')).data.balance, helperCoins + 15);

  const prompt = await helper.call('/api/prompts', { method: 'POST',
    body: { title: 'Thumbnail prompt', category: 'AI Photo',
      body: 'Ek bada chehra, hairaan bhaav, tez peela background, 3 bade shabd' } });
  assert.equal(prompt.status, 200);
  const list = await asker.call('/api/prompts');
  assert.ok(list.data.prompts.some((p) => p.title === 'Thumbnail prompt'));
  // Dusra kisi ka prompt nahi hata sakta
  assert.equal((await asker.call(`/api/prompts/${prompt.data.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await helper.call(`/api/prompts/${prompt.data.id}`, { method: 'DELETE' })).status, 200);
});

test('Mentor: sirf admin bana sake, profile/Find par dikhe, interest filter chale', async () => {
  const admin = await loginUser('admin@example.com', 'Owner', 'learn_owner');
  const user = await loginUser('learn-m@example.com', 'Mentor Ji', 'learn_m');
  const other = await loginUser('learn-n@example.com', 'Other', 'learn_n');
  await user.call('/api/me', { method: 'PATCH', body: { interests: 'AI Video, Prompt' } });

  const users = await admin.call('/api/admin/users?q=learn_m');
  const target = users.data.users.find((u) => u.username === 'learn_m');
  assert.ok(target && target.isMentor === false);
  // Aam user admin wala kaam nahi kar sakta
  assert.equal((await other.call(`/api/admin/users/${target.id}`,
    { method: 'PATCH', body: { isMentor: true } })).status, 403);
  const made = await admin.call(`/api/admin/users/${target.id}`,
    { method: 'PATCH', body: { isMentor: true } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.equal(made.data.user.isMentor, true);

  const people = await other.call('/api/people?interest=ai%20video');
  const found = people.data.people.find((p) => p.username === 'learn_m');
  assert.ok(found, 'interest se mila');
  assert.equal(found.isMentor, true);
  assert.deepEqual(found.interests, ['AI Video', 'Prompt']);
  const profile = await other.call('/api/users/learn_m/profile');
  assert.equal(profile.data.profile.isMentor, true);
  const me = await user.call('/api/me');
  assert.equal(me.data.user.isMentor, true);
  // Owner hamesha Mentor dikhta hai
  const ownerMe = await admin.call('/api/me');
  assert.equal(ownerMe.data.user.isMentor, true);
});
