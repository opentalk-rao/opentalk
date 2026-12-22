import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const adminHtml = fs.readFileSync(new URL('../public/admin.html', import.meta.url), 'utf8');
const adminJs = fs.readFileSync(new URL('../public/admin.js', import.meta.url), 'utf8');
const privacy = fs.readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8');
const terms = fs.readFileSync(new URL('../public/terms.html', import.meta.url), 'utf8');
const serverJs = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');

test('video/reels/shorts/youtube feature gaya, sirf Moments raha', () => {
  for (const [name, text] of [['index', html], ['app', appJs], ['admin', adminHtml], ['adminJs', adminJs]]) {
    assert.doesNotMatch(text, /youtube|instagram|shorts|pane-reels|btn-guest-shorts|menu-reels|btn-moments-videos/i, name);
    assert.doesNotMatch(text, /\breels?\b/i, name);
  }
  assert.doesNotMatch(serverJs, /app\.(get|post|put|patch|delete)\('[^']*(youtube|shorts|reel|instagram)/i);
  assert.ok(html.includes('id="pane-updates"'), 'Moments pane hai');
  assert.ok(html.includes('>Moments</button>'), 'Moments tab hai');
  assert.ok(html.includes('id="btn-post-moment"'), 'moment post button hai');
  assert.match(html, /app\.js\?v=20261222z24/);
  assert.match(html, /style\.css\?v=20261222z24/);
});

test('terms/privacy sahi hai: calls available, Google login chalta nahi dikhaya', () => {
  assert.ok(terms.includes('Voice and video calls are available in the app.'));
  assert.doesNotMatch(terms, /calls are not available yet/i);
  assert.doesNotMatch(privacy, /Google login \(Continue with Google\)/);
  assert.doesNotMatch(privacy, /youtube|instagram|shorts/i);
  assert.ok(privacy.includes('Email address'), 'email OTP wala hissa hai');
  assert.ok(privacy.includes('AI Assistant'), 'AI Assistant wala hissa hai');
});

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-moments-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret';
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

test('Moments asal chalta hai: upload/post, like, comment; video raste band', async () => {
  const a = await loginUser('moments-a@example.com', 'Moments A', 'moments_a');
  const b = await loginUser('moments-b@example.com', 'Moments B', 'moments_b');
  const png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const post = await a.call('/api/posts', {
    method: 'POST',
    body: { media: `data:image/png;base64,${png1x1}`, caption: 'Mera asal moment' },
  });
  assert.equal(post.status, 200, JSON.stringify(post.data));
  const postId = post.data.post.id;
  const moment = await a.call('/api/moments', {
    method: 'POST', body: { body: 'Aaj ka asal moment.', language: 'Hindi' },
  });
  assert.equal(moment.status, 200, JSON.stringify(moment.data));

  const feed = await b.call('/api/feed');
  assert.ok(feed.data.posts.some((p) => p.id === postId), 'dusre user ko asal post dikha');
  assert.equal(feed.data.reels, undefined, 'feed me reels nahi');
  const explore = await b.call('/api/explore');
  assert.equal(explore.data.reels, undefined, 'explore me reels nahi');
  const profile = await b.call('/api/users/moments_a/profile');
  assert.equal(profile.data.reels, undefined, 'profile me reels nahi');
  assert.ok(profile.data.posts.some((p) => p.id === postId));

  const like = await b.call(`/api/posts/${postId}/like`, { method: 'POST' });
  assert.equal(like.status, 200, JSON.stringify(like.data));
  const comment = await b.call(`/api/posts/${postId}/comments`, {
    method: 'POST', body: { body: 'Bahut badhiya!' },
  });
  assert.equal(comment.status, 200, JSON.stringify(comment.data));
  const comments = await a.call(`/api/posts/${postId}/comments`);
  assert.ok(comments.data.comments.some((c) => c.body === 'Bahut badhiya!'));

  for (const p of ['/api/youtube-shorts', '/api/youtube-home', '/api/instagram-embeds', '/api/reels']) {
    assert.equal((await b.call(p)).status, 404, `${p} band hai`);
  }
});
