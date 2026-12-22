import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-chatbugs-')), 'test.db');
process.env.NODE_ENV = 'test';
process.env.MAILER = 'stub';
process.env.DB_PATH = tmpDb;
process.env.SESSION_SECRET = 'test-secret-chatbugs';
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
const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;

test('message flow: bhejna, reply, edit, reaction, poll, correction, photo, voice, file', async () => {
  const a = await loginUser('bug-a@example.com', 'Bug A', 'bug_a');
  const b = await loginUser('bug-b@example.com', 'Bug B', 'bug_b');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'bug_b' } });
  const chatId = dm.data.chat.id;

  const sent = await a.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Hello dost' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  const msgId = sent.data.message.id;
  assert.equal(sent.data.message.status, 'sent');

  const reply = await b.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'Hello! Kaise ho?', replyToId: msgId },
  });
  assert.equal(reply.data.message.replyTo.body, 'Hello dost');

  const edited = await a.call(`/api/messages/${msgId}`, { method: 'PATCH', body: { body: 'Hello dost, namaste' } });
  assert.equal(edited.data.message.body, 'Hello dost, namaste');
  assert.ok(edited.data.message.editedAt);
  assert.equal((await b.call(`/api/messages/${msgId}`, { method: 'PATCH', body: { body: 'hack' } })).status, 403);

  const react = await b.call(`/api/messages/${msgId}/reaction`, { method: 'POST', body: { emoji: '❤️' } });
  assert.equal(react.data.reactions[0].count, 1);
  const unreact = await b.call(`/api/messages/${msgId}/reaction`, { method: 'POST', body: { emoji: '❤️' } });
  assert.equal(unreact.data.reactions.length, 0, 'wahi reaction dobara = hatao');

  const poll = await a.call(`/api/chats/${chatId}/poll`, {
    method: 'POST', body: { question: 'Chai ya coffee?', options: ['Chai', 'Coffee'] },
  });
  const vote = await b.call(`/api/messages/${poll.data.message.id}/poll-vote`, { method: 'POST', body: { optionIndex: 0 } });
  assert.equal(vote.data.message.poll.totalVotes, 1);

  const corr = await b.call(`/api/messages/${msgId}/correct`, {
    method: 'POST', body: { correctedText: 'Hello friend, namaste.', note: 'Good' },
  });
  assert.equal(corr.status, 200, JSON.stringify(corr.data));
  assert.equal(corr.data.message.corrections.length, 1);

  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(80, 1)]);
  const photo = await a.call(`/api/chats/${chatId}/media`, {
    method: 'POST', body: { media: dataUrl('image/png', png), caption: 'Photo' },
  });
  assert.equal(photo.status, 200, JSON.stringify(photo.data));
  assert.equal(photo.data.message.type, 'image');

  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(80, 2)]);
  const voice = await a.call(`/api/chats/${chatId}/media`, {
    method: 'POST', body: { media: dataUrl('audio/webm', webm), durationSeconds: 4 },
  });
  assert.equal(voice.status, 200, JSON.stringify(voice.data));
  assert.equal(voice.data.message.type, 'audio');

  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(80, 3)]);
  const file = await a.call(`/api/chats/${chatId}/file`, {
    method: 'POST', body: { media: dataUrl('application/pdf', pdf), fileName: 'notes.pdf', caption: 'Notes' },
  });
  assert.equal(file.status, 200, JSON.stringify(file.data));

  const list = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(list.data.messages.length >= 6);
  const chats = await b.call('/api/chats');
  assert.ok(chats.data.chats.find((c) => c.id === chatId).unread >= 1, 'asal unread');
});

test('bug fix: read receipt band to read tick leak nahi; delete-for-me par reply/vote/correction band', async () => {
  const a = await loginUser('bug-c@example.com', 'Bug C', 'bug_c');
  const b = await loginUser('bug-d@example.com', 'Bug D', 'bug_d');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'bug_d' } });
  const chatId = dm.data.chat.id;
  const sent = await a.call(`/api/chats/${chatId}/messages`, { method: 'POST', body: { body: 'Secret line' } });
  const msgId = sent.data.message.id;

  // B read receipts band karke padhe: A ko read nahi dikhna chahiye
  await b.call('/api/me', { method: 'PATCH', body: { readReceipts: false } });
  await b.call(`/api/chats/${chatId}/messages`);
  await b.call(`/api/chats/${chatId}/read`, { method: 'POST', body: { messageId: msgId } });
  let mine = await a.call(`/api/chats/${chatId}/messages`);
  assert.notEqual(mine.data.messages.find((m) => m.id === msgId).status, 'read');

  // Receipts on: read dikhe
  await b.call('/api/me', { method: 'PATCH', body: { readReceipts: true } });
  mine = await a.call(`/api/chats/${chatId}/messages`);
  assert.equal(mine.data.messages.find((m) => m.id === msgId).status, 'read');

  // B delete-for-me kare: reply quote, poll vote, correction, star band
  const poll = await a.call(`/api/chats/${chatId}/poll`, {
    method: 'POST', body: { question: 'Ok?', options: ['Yes', 'No'] },
  });
  const pollId = poll.data.message.id;
  await b.call(`/api/messages/${msgId}?scope=me`, { method: 'DELETE' });
  await b.call(`/api/messages/${pollId}?scope=me`, { method: 'DELETE' });
  assert.equal((await b.call(`/api/chats/${chatId}/messages`, {
    method: 'POST', body: { body: 'reply', replyToId: msgId },
  })).status, 400);
  assert.equal((await b.call(`/api/messages/${pollId}/poll-vote`, {
    method: 'POST', body: { optionIndex: 0 },
  })).status, 404);
  assert.equal((await b.call(`/api/messages/${msgId}/correct`, {
    method: 'POST', body: { correctedText: 'x' },
  })).status, 404);
  assert.equal((await b.call(`/api/messages/${msgId}/star`, { method: 'POST' })).status, 404);
  const bList = await b.call(`/api/chats/${chatId}/messages`);
  assert.ok(!bList.data.messages.some((m) => m.id === msgId), 'delete-for-me chhupa rahe');
});

test('bug fix: delete-for-everyone pin/vote saaf; gift message delete-for-everyone band', async () => {
  const a = await loginUser('bug-e@example.com', 'Bug E', 'bug_e');
  const b = await loginUser('bug-f@example.com', 'Bug F', 'bug_f');
  const dm = await a.call('/api/chats/dm', { method: 'POST', body: { username: 'bug_f' } });
  const chatId = dm.data.chat.id;
  const poll = await a.call(`/api/chats/${chatId}/poll`, {
    method: 'POST', body: { question: 'Pin poll?', options: ['A', 'B'] },
  });
  const pollId = poll.data.message.id;
  await b.call(`/api/messages/${pollId}/poll-vote`, { method: 'POST', body: { optionIndex: 1 } });
  await a.call(`/api/chats/${chatId}/pin-message`, { method: 'POST', body: { messageId: pollId } });
  const del = await a.call(`/api/messages/${pollId}?scope=everyone`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal(del.data.message.poll, null);
  const chats = await b.call('/api/chats');
  assert.equal(chats.data.chats.find((c) => c.id === chatId).pinnedMessage, null, 'pin saaf');

  const gift = await a.call('/api/gifts/send', {
    method: 'POST',
    body: { giftId: 'flower', receiverUsername: 'bug_f', contextType: 'chat', contextId: chatId, idempotencyKey: 'bug-gift-key-1' },
  });
  assert.equal(gift.status, 200, JSON.stringify(gift.data));
  assert.equal((await a.call(`/api/messages/${gift.data.message.id}?scope=everyone`, { method: 'DELETE' })).status, 400);
  assert.equal((await b.call('/api/users/bug_f/gifts')).data.gifts.total, 1, 'gift gallery salamat');
});

test('UI: fake nahi, chat saaf, room screenshot jaisa, effects + setting, cache-bust', async () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
  assert.match(html, /app\.js\?v=20261222z16/);
  assert.match(html, /style\.css\?v=20261222z16/);
  assert.match(html, /No chats yet/);
  assert.ok(!html.includes('id="btn-chat-search"'), 'header duplicate search nahi');
  assert.ok(!html.includes('id="btn-composer-photo"'), 'composer duplicate photo nahi');
  assert.ok(!html.includes('id="btn-composer-translate"'), 'composer bheed nahi');
  assert.match(html, /placeholder="Type a message…"/);
  assert.match(js, /translateComposerText/);
  assert.match(js, /correctLastMessage/);
  assert.match(js, /updateComposerButtons/);
  assert.match(js, /sendingComposer/, 'double send rok');
  assert.match(js, /hideTypingLine/, 'typing atki nahi');
  assert.ok(!js.includes('chat-flags'), 'chat list faltu icon nahi');
  assert.match(js, /room-seat-empty/, 'khaali seat nishan');
  assert.match(js, /room-follow-btn/, 'room Follow');
  assert.match(js, /Listeners \(/, 'listeners asal');
  assert.match(js, /placeholder = 'Comment…'/);
  assert.match(js, /room-msg-bubble/, 'room chat bubble');
  assert.match(js, /function playGiftEffect/);
  assert.match(js, /function waveEffect/);
  assert.match(js, /function popEffect/);
  assert.match(js, /ot-effects/, 'effects setting save');
  assert.match(html, /data-settings="effects"/);
  assert.match(css, /@keyframes fx-fall/);
  assert.match(css, /@keyframes fx-float/);
  assert.match(css, /@keyframes fx-twinkle/);
  assert.match(css, /gift-shine/, 'gift bubble chamak');
  assert.ok(!/demo chat|sample chat|lorem/i.test(html + js), 'fake chat nahi');
});
