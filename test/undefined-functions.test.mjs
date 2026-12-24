import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Chat khulne par "applyChatWallpaper is not defined" wala bug dobara na aaye:
// app.js + find.js me bulaya gaya har bare function kahin declare hona chahiye.
const files = ['../public/app.js', '../public/find.js'];
const sources = files.map((f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8'));

function strip(src) {
  return src
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}

test('koi undefined function call nahi (wallpaper/draft samet)', () => {
  const declared = new Set();
  for (const src of sources) {
    const s = strip(src);
    for (const m of s.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)) declared.add(m[1]);
    for (const m of s.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) declared.add(m[1]);
    for (const m of s.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)) declared.add(m[1]);
    // destructuring: const { a, b } = ...
    for (const m of s.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=/g)) {
      for (const name of m[1].matchAll(/[A-Za-z_$][\w$]*/g)) declared.add(name[0]);
    }
  }
  const builtins = new Set((
    'if for while switch catch return typeof new delete void in of instanceof await yield async function '
    + 'parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent encodeURI decodeURI '
    + 'setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame '
    + 'alert confirm prompt fetch btoa atob structuredClone queueMicrotask getComputedStyle matchMedia '
    + 'Array Object String Number Boolean BigInt Symbol Date Math JSON Promise Map Set WeakMap WeakSet '
    + 'Error TypeError RangeError RegExp Intl URL URLSearchParams FormData Blob File FileReader Image Audio '
    + 'Notification Event CustomEvent MutationObserver IntersectionObserver ResizeObserver AbortController '
    + 'RTCPeerConnection RTCSessionDescription RTCIceCandidate MediaStream MediaRecorder AudioContext '
    + 'webkitAudioContext SpeechSynthesisUtterance SpeechRecognition webkitSpeechRecognition '
    + 'io createImageBitmap TextEncoder TextDecoder BarcodeDetector XMLHttpRequest '
    // CSS/template text ke shabd, asal function call nahi:
    + 'gradient rgba translateX translateY rotate Archived Drafts Listeners photo'
  ).split(' '));

  const missing = [];
  files.forEach((file, i) => {
    const s = strip(sources[i]);
    const params = new Set();
    for (const m of s.matchAll(/\(([^()]*)\)\s*=>/g)) {
      for (const name of m[1].matchAll(/[A-Za-z_$][\w$]*/g)) params.add(name[0]);
    }
    for (const m of s.matchAll(/function\s*[A-Za-z_$]*\s*\(([^()]*)\)/g)) {
      for (const name of m[1].matchAll(/[A-Za-z_$][\w$]*/g)) params.add(name[0]);
    }
    for (const m of s.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) {
      const name = m[1];
      if (!declared.has(name) && !builtins.has(name) && !params.has(name)) {
        missing.push(`${file}: ${name}()`);
      }
    }
  });
  assert.deepEqual([...new Set(missing)], [], 'ye function bulaye gaye par declare nahi hain');
});

test('wallpaper aur chat draft asal me jude hain', () => {
  const appJs = sources[0];
  assert.ok(appJs.includes('function applyChatWallpaper('), 'applyChatWallpaper maujood');
  assert.ok(appJs.includes("applyChatWallpaper(data.chat.wallpaper)"), 'chat khulne par wallpaper lagta hai');
  assert.ok(appJs.includes("$('chat-wallpaper').addEventListener('click', openWallpaperSheet)"),
    'Wallpaper button chooser kholta hai');
  assert.ok(appJs.includes('/prefs`, {\n            method: \'PATCH\', body: { wallpaper: id }')
    || appJs.includes('body: { wallpaper: id }'), 'wallpaper server par save hota hai');
  for (const fn of ['chatDraft', 'saveChatDraft', 'restoreDraft', 'clearDraft']) {
    assert.ok(appJs.includes(`function ${fn}(`), `${fn} maujood`);
  }
});
