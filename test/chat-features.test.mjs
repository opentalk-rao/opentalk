import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-feat-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-chat-features';
process.env.ADMIN_EMAIL = 'admin@example.com';
delete process.env.RESEND_API_KEY;

const { server, db, processDueChatJobs } = await import('../server.js');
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
  const verify = await c.call('/api/auth/verify-otp', { method: 'POST', body: { email, code } });
  assert.equal(verify.status, 200);
  const profile = await c.call('/api/me', { method: 'PATCH', body: { name, username } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  return c;
}

test('naye chat feature: poll, star, pin, wallpaper, location, saved, search', async () => {
  const a = await loginUser('feat-a@example.com', 'Feat A', 'feat_a');
  const b = await loginUser('feat-b@example.com', 'Feat B', 'feat_b');
  const outsider = await loginUser('feat-c@example.com', 'Feat C', 'feat_c');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'feat_b' } });
  const chatId = dm.data.chat.id;

  // Poll banao, vote karo, vote badlo, wahi option dobara = vote hatao
  const poll = await a.call(`/api/chats/${chatId}/poll`, {
    method: 'POST', body: { question: 'Chai ya coffee?', options: ['Chai', 'Coffee', 'Juice'] },
  });
  assert.equal(poll.status, 200, JSON.stringify(poll.data));
  assert.equal(poll.data.message.type, 'poll');
  assert.equal(poll.data.message.poll.options.length, 3);
  const pollId = poll.data.message.id;
  let vote = await b.call(`/api/messages/${pollId}/poll-vote`, { method: 'POST', body: { optionIndex: 0 } });
  assert.equal(vote.data.message.poll.totalVotes, 1);
  assert.equal(vote.data.message.poll.myVote, 0);
  vote = await b.call(`/api/messages/${pollId}/poll-vote`, { method: 'POST', body: { optionIndex: 1 } });
  assert.equal(vote.data.message.poll.totalVotes, 1);
  assert.equal(vote.data.message.poll.options[1].votes, 1);
  vote = await b.call(`/api/messages/${pollId}/poll-vote`, { method: 'POST', body: { optionIndex: 1 } });
  assert.equal(vote.data.message.poll.totalVotes, 0);
  const badPoll = await a.call(`/api/chats/${chatId}/poll`, {
    method: 'POST', body: { question: 'Ek option?', options: ['Sirf ek'] },
  });
  assert.equal(badPoll.status, 400);
  const outsiderVote = await outsider.call(`/api/messages/${pollId}/poll-vote`, {
    method: 'POST', body: { optionIndex: 0 },
  });
  assert.equal(outsiderVote.status, 404);

  // Star + starred list (dusre ko nahi dikhta)
  const star = await b.call(`/api/messages/${pollId}/star`, { method: 'POST' });
  assert.equal(star.data.starred, true);
  const starred = await b.call('/api/me/starred');
  assert.equal(starred.data.messages.length, 1);
  assert.equal(starred.data.messages[0].id, pollId);
  const aStarred = await a.call('/api/me/starred');
  assert.equal(aStarred.data.messages.length, 0);

  // Pin message
  const pin = await a.call(`/api/chats/${chatId}/pin-message`, {
    method: 'POST', body: { messageId: pollId },
  });
  assert.equal(pin.data.chat.pinnedMessage.id, pollId);
  const bChats = await b.call('/api/chats');
  assert.equal(bChats.data.chats.find((c) => c.id === chatId).pinnedMessage.id, pollId);
  const unpin = await a.call(`/api/chats/${chatId}/pin-message`, {
    method: 'POST', body: { messageId: null },
  });
  assert.equal(unpin.data.chat.pinnedMessage, null);

  // Wallpaper sirf apna badalta hai
  const wp = await a.call(`/api/chats/${chatId}/prefs`, { method: 'PATCH', body: { wallpaper: 'green' } });
  assert.equal(wp.data.prefs.wallpaper, 'green');
  const bChats2 = await b.call('/api/chats');
  assert.equal(bChats2.data.chats.find((c) => c.id === chatId).wallpaper, 'default');
  const badWp = await a.call(`/api/chats/${chatId}/prefs`, { method: 'PATCH', body: { wallpaper: 'rainbow' } });
  assert.equal(badWp.status, 400);

  // Location sahi/galat
  const loc = await a.call(`/api/chats/${chatId}/location`, {
    method: 'POST', body: { lat: 25.6, lng: 85.1, label: 'My location' },
  });
  assert.equal(loc.status, 200);
  assert.deepEqual(loc.data.message.location, { lat: 25.6, lng: 85.1 });
  const badLoc = await a.call(`/api/chats/${chatId}/location`, {
    method: 'POST', body: { lat: 999, lng: 0 },
  });
  assert.equal(badLoc.status, 400);

  // Saved Messages: khud ko bhejo, dusra nahi padh sakta
  const saved = await a.call('/api/chats/saved', { method: 'POST' });
  assert.equal(saved.data.chat.type, 'saved');
  assert.equal(saved.data.chat.title, 'Saved Messages');
  const savedAgain = await a.call('/api/chats/saved', { method: 'POST' });
  assert.equal(savedAgain.data.chat.id, saved.data.chat.id);
  const note = await a.call(`/api/chats/${saved.data.chat.id}/messages`, {
    method: 'POST', body: { body: 'Mera khaas note xyz' },
  });
  assert.equal(note.status, 200);
  const stolen = await outsider.call(`/api/chats/${saved.data.chat.id}/messages`);
  assert.equal(stolen.status, 404);

  // Global search: apni chat mile, dusre ki nahi
  const found = await a.call('/api/search/messages?q=khaas%20note');
  assert.equal(found.data.messages.length, 1);
  const notFound = await outsider.call('/api/search/messages?q=khaas%20note');
  assert.equal(notFound.data.messages.length, 0);
});

test('scheduled message, reminder, disappearing asal me chalte hain', async () => {
  const a = await loginUser('sched-a@example.com', 'Sched A', 'sched_a');
  const b = await loginUser('sched-b@example.com', 'Sched B', 'sched_b');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'sched_b' } });
  const chatId = dm.data.chat.id;

  // Schedule banao, list dekho, cancel karo
  const sched = await a.call(`/api/chats/${chatId}/schedule`, {
    method: 'POST', body: { body: 'Kal subah wala message', sendAt: Date.now() + 3600 * 1000 },
  });
  assert.equal(sched.status, 200, JSON.stringify(sched.data));
  let list = await a.call('/api/me/scheduled');
  assert.equal(list.data.scheduled.length, 1);
  const cancel = await a.call(`/api/scheduled/${sched.data.scheduled.id}`, { method: 'DELETE' });
  assert.equal(cancel.status, 200);
  list = await a.call('/api/me/scheduled');
  assert.equal(list.data.scheduled.length, 0);
  const past = await a.call(`/api/chats/${chatId}/schedule`, {
    method: 'POST', body: { body: 'Purana samay', sendAt: Date.now() - 1000 },
  });
  assert.equal(past.status, 400);

  // Due scheduled asal me bhejta hai (DB me due karke processor chalao)
  const sched2 = await a.call(`/api/chats/${chatId}/schedule`, {
    method: 'POST', body: { body: 'Due wala scheduled message', sendAt: Date.now() + 3600 * 1000 },
  });
  db.prepare('UPDATE scheduled_messages SET send_at = ? WHERE id = ?')
    .run(Date.now() - 1000, sched2.data.scheduled.id);
  processDueChatJobs();
  const history = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(history.data.messages.some((m) => m.body === 'Due wala scheduled message'));

  // Reminder banao, due par notification banta hai
  const msg = history.data.messages.find((m) => m.body === 'Due wala scheduled message');
  const rem = await b.call(`/api/messages/${msg.id}/remind`, {
    method: 'POST', body: { remindAt: Date.now() + 3600 * 1000 },
  });
  assert.equal(rem.status, 200, JSON.stringify(rem.data));
  db.prepare('UPDATE message_reminders SET remind_at = ? WHERE id = ?')
    .run(Date.now() - 1000, rem.data.reminder.id);
  processDueChatJobs();
  const notifs = await b.call('/api/notifications');
  const rows = notifs.data.notifications || [];
  assert.ok(rows.some((n) => String(n.body || '').includes('Reminder')),
    `reminder notification nahi mila: ${JSON.stringify(rows).slice(0, 300)}`);

  // Disappearing on: naya message expires_at ke saath, samay par gayab
  const dis = await a.call(`/api/chats/${chatId}/disappearing`, {
    method: 'POST', body: { seconds: 86400 },
  });
  assert.equal(dis.data.chat.disappearingSeconds, 86400);
  const gone = await a.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Ye gayab hoga' },
  });
  assert.ok(gone.data.message.expiresAt > Date.now());
  db.prepare('UPDATE messages SET expires_at = ? WHERE id = ?')
    .run(Date.now() - 1000, gone.data.message.id);
  processDueChatJobs();
  const after2 = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(!after2.data.messages.some((m) => m.id === gone.data.message.id));
  const badDis = await a.call(`/api/chats/${chatId}/disappearing`, {
    method: 'POST', body: { seconds: 123 },
  });
  assert.equal(badDis.status, 400);
  await a.call(`/api/chats/${chatId}/disappearing`, { method: 'POST', body: { seconds: 0 } });
});
