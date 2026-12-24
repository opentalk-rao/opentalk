import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const appJs = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const apkPath = new URL('../public/downloads/OpenTalk.apk', import.meta.url);

test('Settings me Check for update button native bridge bulata hai', () => {
  assert.ok(html.includes('data-settings="update"'), 'update settings row');
  assert.ok(html.includes('Check for update'), 'button label');
  assert.ok(appJs.includes('window.OpenTalkNative.checkForUpdate'),
    'APK ke andar native updater chalta hai');
  assert.ok(appJs.includes("key === 'update'"), 'settings branch');
  assert.match(html, /app\.js\?v=20261224b1/);
});

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'opentalk-update-')), 'test.db');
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

test('GET /api/app-version public hai, asal APK ka size/sha256 deta hai', async () => {
  const resp = await fetch(`${base}/api/app-version`);
  assert.equal(resp.status, 200, 'login bina khulta hai');
  assert.match(resp.headers.get('cache-control') || '', /no-cache/);
  const data = await resp.json();
  assert.equal(data.ok, true);
  assert.equal(data.versionCode, 12);
  assert.equal(data.versionName, '1.11');
  assert.ok(data.downloadUrl.endsWith('/downloads/OpenTalk.apk'));
  assert.ok(typeof data.notes === 'string' && data.notes.length > 0);

  const apk = fs.readFileSync(apkPath);
  assert.equal(data.size, apk.length, 'size asal file jitna');
  const sha = crypto.createHash('sha256').update(apk).digest('hex');
  assert.equal(data.sha256, sha, 'sha256 asal file ka');
});

test('GET /downloads/OpenTalk.apk wahi file sahi type me deta hai', async () => {
  const resp = await fetch(`${base}/downloads/OpenTalk.apk`);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get('content-type') || '',
    /application\/vnd\.android\.package-archive/);
  const body = Buffer.from(await resp.arrayBuffer());
  const apk = fs.readFileSync(apkPath);
  assert.equal(body.length, apk.length);
  assert.ok(body.equals(apk), 'download wahi file hai jo endpoint batata hai');
});
