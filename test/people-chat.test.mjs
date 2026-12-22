import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-people-')), 'test.db');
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
const adultDob = '2000-01-15';
const teenDob = new Date(Date.now() - 16 * 365.25 * 24 * 3600 * 1000).toISOString().slice(0, 10);

test('Chat tab: sabki ID dikhti hai, bina match message, search, suraksha', async () => {
  const a = await loginUser('people-a@example.com', 'People A', 'people_a');
  const b = await loginUser('people-b@example.com', 'People B', 'people_b');
  const c = await loginUser('people-c@example.com', 'People C', 'people_c');
  const teen = await loginUser('people-t@example.com', 'People T', 'people_t');
  await a.call('/api/me', { method: 'PATCH', body: { dateOfBirth: adultDob } });
  await teen.call('/api/me', { method: 'PATCH', body: { dateOfBirth: teenDob } });
  await b.call('/api/me', { method: 'PATCH', body: { city: 'Patna', country: 'India', interests: 'music, cricket', nativeLanguage: 'Hindi' } });

  // Sabki ID list: khud nahi, baaki sab; teen age-group ki wajah se adult ko nahi
  const list = await a.call('/api/people');
  assert.equal(list.status, 200, JSON.stringify(list.data));
  const names = list.data.people.map((p) => p.username);
  assert.ok(names.includes('people_b') && names.includes('people_c'), names.join(','));
  assert.ok(!names.includes('people_a') && !names.includes('people_t'));
  const pb = list.data.people.find((p) => p.username === 'people_b');
  assert.equal(pb.city, 'Patna');
  assert.equal(pb.country, 'India');
  assert.equal(typeof pb.online, 'boolean');
  assert.equal(list.data.onlineCount, 0, 'socket bina asal online ginti zero, fake nahi');
  assert.equal((await a.call('/api/people?q=people_c')).data.onlineCount, 0,
    'search se online ginti nahi badalti');

  // Search naam/@username/sheher se
  assert.deepEqual(
    (await a.call('/api/people?q=people_c')).data.people.map((p) => p.username),
    ['people_c'],
  );
  assert.deepEqual(
    (await a.call('/api/people?q=patna')).data.people.map((p) => p.username),
    ['people_b'],
  );
  assert.equal((await a.call('/api/people?q=zzz-no-one')).data.people.length, 0);

  // Bina match message ho sakta hai
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'people_b' } });
  assert.equal(dm.status, 200, JSON.stringify(dm.data));

  // Find filters: city / country / interest / language / online
  assert.deepEqual((await a.call('/api/people?city=patna')).data.people.map((x) => x.username), ['people_b']);
  assert.deepEqual((await a.call('/api/people?country=india')).data.people.map((x) => x.username), ['people_b']);
  assert.deepEqual((await a.call('/api/people?interest=cricket')).data.people.map((x) => x.username), ['people_b']);
  assert.deepEqual((await a.call('/api/people?language=hindi')).data.people.map((x) => x.username), ['people_b']);
  const online = await a.call('/api/people?online=1');
  assert.ok(online.data.people.every((x) => x.online), 'online filter sirf online');
  const pb2 = (await a.call('/api/people')).data.people.find((x) => x.username === 'people_b');
  assert.deepEqual(pb2.interests, ['music', 'cricket']);
  assert.equal(pb2.isFollowing, false);
  await a.call('/api/users/people_b/follow', { method: 'POST' });
  const pb3 = (await a.call('/api/people')).data.people.find((x) => x.username === 'people_b');
  assert.equal(pb3.isFollowing, true);

  // Block karne par ID list se gayab
  await a.call('/api/users/people_b/block', { method: 'POST' });
  const afterBlock = await a.call('/api/people');
  assert.ok(!afterBlock.data.people.some((p) => p.username === 'people_b'));
});

test('Chat tab UI: Find People, premium theme, koi dating/fake nahi', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const findJs = fs.readFileSync(new URL('../public/find.js', import.meta.url), 'utf8');
  const findCss = fs.readFileSync(new URL('../public/find.css', import.meta.url), 'utf8');
  const style = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.ok(html.includes('>Chat</button>'), 'tab ka naam Chat');
  assert.ok(html.includes('id="find-root"'), 'Find root');
  assert.ok(findJs.includes('Find People'), 'Find People title');
  for (const f of ['All', 'Online', 'City', 'Country', 'Interest', 'Language']) {
    assert.ok(findJs.includes(`'${f}'`), `filter ${f}`);
  }
  assert.ok(findJs.includes("'Message'") && findJs.includes("'Follow'"), 'Message/Follow button');
  assert.ok(findJs.includes('No people found'), 'khaali haal saaf English');
  assert.ok(!/Dating|Super Like|swipe|Boost|match/i.test(findJs), 'dating UI gaya');
  assert.ok(!/Dating|Super Like/i.test(html), 'page par dating copy nahi');
  assert.ok(findCss.includes('linear-gradient(90deg,#7c3aed,#2563eb,#22d3ee)'), 'premium gradient');
  assert.ok(style.includes('--premium-gradient') && style.includes('#05060f'), 'premium theme tokens');
  assert.match(html, /find\.js\?v=20261222z16/);
});
