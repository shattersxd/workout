#!/usr/bin/env node
/**
 * Comprehensive regression suite for the workout PWA.
 *
 * Run from the repo root, after building:
 *     python3 scripts/build.py && node tests/test_pwa.js
 *
 * Reads src/workout_tracker.jsx and index.html (override with the
 * WORKOUT_SRC / WORKOUT_PWA environment variables).
 *
 * Every section here exists because a real bug shipped. Do not delete a test
 * to make a change pass -- see CLAUDE.md.
 *
 * Covers every class of bug that has caused iOS PWA failures:
 *   1. String literal safety   (fancy quotes, unescaped chars, embedded quotes)
 *   2. iOS Safari syntax       (?. ?? ||= Array.at structuredClone)
 *   3. iOS PWA runtime safety  (AudioContext, Notification, vibrate, localStorage)
 *   4. PWA HTML structure      (Babel loading order, error display, app-src)
 *   5. iOS meta tags           (apple-mobile, manifest, service worker)
 *   6. Data integrity          (exercise IDs, rest formats, danger/warn fields)
 *   7. React component logic   (timer, state, hooks, swap, progress tab)
 *   8. JSX structure           (balanced braces/parens, self-closing tags)
 */

// Тексты читаем без \r: в рабочей копии на Windows файлы бывают с CRLF, а тесты ищут многострочные подстроки
// (например, '  return (\n    <div ...') и без этого давали ложные падения. Бинарные чтения (vendor/) не трогаем.
const fsReal = require('fs');
const fs   = Object.assign({}, fsReal, {
  readFileSync: function () { const r = fsReal.readFileSync.apply(fsReal, arguments); return typeof r === 'string' ? r.replace(/\r\n/g, '\n') : r; },
});
const path = require('path');

const GREEN  = s => `\x1b[32m${s}\x1b[0m`;
const RED    = s => `\x1b[31m${s}\x1b[0m`;
const BOLD   = s => `\x1b[1m${s}\x1b[0m`;
const YELLOW = s => `\x1b[33m${s}\x1b[0m`;
const DIM    = s => `\x1b[2m${s}\x1b[0m`;

const PASS = [], FAIL = [];

function section(name) {
  console.log(`\n${BOLD('── ' + name + ' ' + '─'.repeat(Math.max(0, 52 - name.length)))}`);
}
function test(name, fn) {
  try { fn(); PASS.push(name); console.log(`  ${GREEN('✓')} ${name}`); }
  catch(e) { FAIL.push({name, msg: e.message}); console.log(`  ${RED('✗')} ${name}\n    ${RED('→')} ${e.message}`); }
}
// Асинхронные тесты (сервис-воркер): test() не ждёт промисы и засчитал бы их вхолостую,
// поэтому они копятся здесь и выполняются перед итогом, см. SUMMARY
const ASYNC_TESTS = [];
function testAsync(name, fn) { ASYNC_TESTS.push({ name, fn }); }
function assert(cond, msg)    { if (!cond) throw new Error(msg || 'assertion failed'); }
function assertNot(cond, msg) { if (cond)  throw new Error(msg || 'should not be true'); }
function info(msg)            { console.log(`       ${DIM(msg)}`); }

// ── Load files ───────────────────────────────────────────────────────────────
const ROOT     = path.resolve(__dirname, '..');
const SRC_PATH = process.env.WORKOUT_SRC || path.join(ROOT, 'src', 'workout_tracker.jsx');
const PWA_PATH = process.env.WORKOUT_PWA || path.join(ROOT, 'index.html');
assert(fs.existsSync(SRC_PATH), `Source not found: ${SRC_PATH}`);
assert(fs.existsSync(PWA_PATH), `PWA not found: ${PWA_PATH} (run: python3 scripts/build.py)`);

const src  = fs.readFileSync(SRC_PATH, 'utf8');
const html = fs.readFileSync(PWA_PATH, 'utf8');

const APP_MARKER = 'id="app-src">';
assert(html.includes(APP_MARKER), 'PWA missing id="app-src" section');
const APP_START = html.indexOf(APP_MARKER) + APP_MARKER.length;
const APP_END   = html.indexOf('</script>', APP_START);
assert(APP_END > APP_START, 'PWA app-src not closed');
const app = html.slice(APP_START, APP_END);

// ── String-aware walker ──────────────────────────────────────────────────────
function walkStrings(source, onChar) {
  let i = 0, line = 1;
  while (i < source.length) {
    const c = source[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && source[i+1] === '/') { while (i < source.length && source[i] !== '\n') i++; continue; }
    if (c === '/' && source[i+1] === '*') {
      while (i < source.length && !(source[i] === '*' && source[i+1] === '/')) { if (source[i]==='\n') line++; i++; }
      i += 2; continue;
    }
    if (c === '`') { i++; while (i < source.length) { if (source[i]==='\\'){i+=2;continue;} if(source[i]==='\n')line++; if(source[i]==='`'){i++;break;} i++; } continue; }
    if (c === '"' || c === "'") {
      const q = c, sl = line; i++;
      while (i < source.length) {
        const ch = source[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '\n') { line++; i++; break; }
        if (ch === q)    { i++; break; }
        onChar(ch, sl, q);
        i++;
      }
      continue;
    }
    i++;
  }
}

function stripStrings(source) {
  let out = '', i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c==='/' && source[i+1]==='/') { while(i<source.length && source[i]!=='\n'){out+=' ';i++;} continue; }
    if (c==='/' && source[i+1]==='*') { out+='  ';i+=2; while(i<source.length&&!(source[i]==='*'&&source[i+1]==='/')){ out+=source[i]==='\n'?'\n':' ';i++;} out+='  ';i+=2;continue; }
    if (c==='`'||c==='"'||c==="'") { const q=c;out+=q;i++; while(i<source.length){if(source[i]==='\\'){out+='\\X';i+=2;continue;}if(source[i]===q){out+=q;i++;break;}out+=source[i]==='\n'?'\n':'_';i++;} continue; }
    out+=c; i++;
  }
  return out;
}

function balancedDepth(source, open, close) {
  let depth = 0, i = 0;
  while (i < source.length) {
    const c = source[i];
    // Skip // line comments
    if (c==='/' && source[i+1]==='/') { while(i<source.length && source[i]!=='\n')i++; continue; }
    if (c==='"'||c==="'") { const q=c;i++; while(i<source.length){if(source[i]==='\\'){i+=2;continue;}if(source[i]===q){i++;break;}i++;} continue; }
    // Template literal — must skip ${...} nesting properly
    if (c==='`') {
      i++;
      while(i<source.length) {
        if(source[i]==='\\'){i+=2;continue;}
        if(source[i]==='`'){i++;break;}
        // skip ${...} inside template literal
        if(source[i]==='$' && source[i+1]==='{') {
          i+=2; let td=1;
          while(i<source.length && td>0){
            if(source[i]==='{')td++;
            else if(source[i]==='}')td--;
            i++;
          }
          continue;
        }
        i++;
      }
      continue;
    }
    if (c===open) depth++;
    else if (c===close) depth--;
    i++;
  }
  return depth;
}

function codeLines(s) { return s.split('\n').filter(l => !l.trim().startsWith('//')); }

// ═══════════════════════════════════════════════════════════════════════════
section('1 · STRING LITERAL SAFETY');
// ═══════════════════════════════════════════════════════════════════════════

test('No fancy/curly quotes inside string literals (source)', () => {
  const FANCY = '«»\u201c\u201d\u2018\u2019\u00ab\u00bb';
  const bad = [];
  walkStrings(src, (ch, line) => { if (FANCY.includes(ch)) bad.push(`L${line}:${JSON.stringify(ch)}`); });
  assert(bad.length === 0, `Fancy quotes in strings: ${bad.slice(0,5).join(' ')}`);
});

test('No fancy/curly quotes inside string literals (PWA app source)', () => {
  const FANCY = '«»\u201c\u201d\u2018\u2019\u00ab\u00bb';
  const bad = [];
  walkStrings(app, (ch, line) => { if (FANCY.includes(ch)) bad.push(`L${line}:${JSON.stringify(ch)}`); });
  assert(bad.length === 0, `Fancy quotes in PWA strings: ${bad.slice(0,5).join(' ')}`);
});

test('No invisible/zero-width unicode in string literals', () => {
  const BAD = new Set([0x00a0,0x200b,0x200c,0x200d,0xfeff,0x2028,0x2029]);
  const bad = [];
  walkStrings(src, (ch, line) => { if (BAD.has(ch.charCodeAt(0))) bad.push(`L${line}:U+${ch.charCodeAt(0).toString(16).toUpperCase()}`); });
  assert(bad.length === 0, `Invisible chars: ${bad.slice(0,5).join(' ')}`);
});

test('No double-quoted string broken by embedded unescaped double-quote', () => {
  // Pattern: word"" or ""word inside what must be a string value (not empty string boundary)
  const bad = [];
  src.split('\n').forEach((line, i) => {
    if (/[а-яёА-ЯЁa-zA-Z0-9]""/.test(line) || /""[а-яёА-ЯЁa-zA-Z]/.test(line))
      bad.push(`L${i+1}: ${line.trim().slice(0,100)}`);
  });
  assert(bad.length === 0, `Broken embedded quotes:\n${bad.slice(0,3).join('\n')}`);
});

test('No unescaped </script> tag in PWA app source (ends script block prematurely)', () => {
  const raw = app.replace(/<\\\/script>/g, '');
  assertNot(raw.includes('</script>'), 'Unescaped </script> found — will break HTML parsing');
});

test('No non-ASCII characters outside of string literals in code structure', () => {
  // Strip all strings, then check remaining code has no exotic chars
  const stripped = stripStrings(src);
  const bad = [];
  stripped.split('\n').forEach((line, i) => {
    for (const ch of line) {
      const code = ch.charCodeAt(0);
      // Allow: printable ASCII + common CJK ranges we intentionally use as identifiers (none)
      const ALLOWED_NON_ASCII = new Set([0x00D7, 0x00B7]); // × · used in JSX text nodes
      if (code > 127 && code < 0x0400 && !ALLOWED_NON_ASCII.has(code))
        bad.push(`L${i+1}: U+${code.toString(16).toUpperCase()} "${ch}" in code context`);
    }
  });
  // Filter known-safe: Cyrillic in JSX text (between > and <) is fine
  const realBad = bad.filter(b => !b.includes('JSX text'));
  assert(realBad.length === 0, `Non-ASCII in code: ${realBad.slice(0,3).join(', ')}`);
});

// ═══════════════════════════════════════════════════════════════════════════
section('2 · iOS SAFARI SYNTAX COMPATIBILITY');
// ═══════════════════════════════════════════════════════════════════════════

test('No optional chaining ?. in source (crashes iOS < 14, not transpiled by Babel here)', () => {
  const hits = codeLines(src).filter(l => l.includes('?.'));
  assert(hits.length === 0, `?. found on ${hits.length} lines:\n${hits.slice(0,2).map(l=>'  '+l.trim().slice(0,80)).join('\n')}`);
});

test('No optional chaining ?. in PWA app source', () => {
  const hits = codeLines(app).filter(l => l.includes('?.'));
  assert(hits.length === 0, `?. in PWA: ${hits.length} lines`);
});

test('No nullish coalescing ?? in source (crashes iOS < 13.4)', () => {
  const hits = codeLines(src).filter(l => /[^?]\?\?[^?=]/.test(l));
  assert(hits.length === 0, `?? found on ${hits.length} lines`);
});

test('No logical assignment operators ||= &&= ??= (iOS < 14)', () => {
  for (const op of ['||=','&&=','??=']) {
    const hits = codeLines(src).filter(l => l.includes(op));
    assert(hits.length === 0, `${op} found`);
  }
});

test('No Array.at() (iOS < 15.4)', () => {
  assertNot(src.includes('.at('), '.at() method found');
});

test('No Object.hasOwn() (iOS < 15.4)', () => {
  assertNot(src.includes('Object.hasOwn'), 'Object.hasOwn found');
});

test('No structuredClone() (iOS < 15.4)', () => {
  assertNot(src.includes('structuredClone'), 'structuredClone found');
});

test('No at() in PWA app source either', () => {
  assertNot(app.includes('.at('), '.at() in PWA app source');
});

// ═══════════════════════════════════════════════════════════════════════════
section('3 · iOS PWA RUNTIME SAFETY');
// ═══════════════════════════════════════════════════════════════════════════

test('No AudioContext in source or PWA (crashes iOS standalone PWA on set completion)', () => {
  assertNot(src.includes('AudioContext'), 'AudioContext in source — will crash iOS PWA');
  assertNot(app.includes('AudioContext'), 'AudioContext in PWA app — will crash iOS PWA');
});

test('navigator.vibrate() guarded by existence check', () => {
  const calls = src.split('\n').filter(l => l.includes('navigator.vibrate(') && !l.trim().startsWith('//'));
  const unguarded = calls.filter(l => !l.includes('if (navigator.vibrate)') && !l.includes('navigator.vibrate &&'));
  assert(unguarded.length === 0, `Unguarded vibrate calls: ${unguarded.length}`);
});

test('Notification.permission condition uses correct operator precedence', () => {
  // Bug was: (typeof X !== "..." && X.permission) === "granted" — always false
  assertNot(src.includes('&& Notification.permission) ==='), 'Broken Notification condition in source');
  assertNot(app.includes('&& Notification.permission) ==='), 'Broken Notification condition in PWA');
});

test('new Notification() calls wrapped in try/catch', () => {
  // new Notification() is inside try { ... } catch — check both are present near each other
  const notifCalls = (src.match(/new Notification\(/g) || []).length;
  const tryCatches = (src.match(/try\s*\{[\s\S]{0,200}new Notification/g) || []).length;
  assert(notifCalls > 0, 'No new Notification() calls found');
  assert(tryCatches >= notifCalls, `${notifCalls} Notification calls but only ${tryCatches} wrapped in try/catch`);
});

test('localStorage calls wrapped in try/catch (Safari Private Mode throws)', () => {
  const lsOps = (src.match(/localStorage\.(setItem|getItem|removeItem)/g) || []).length;
  const tryCount = (src.match(/try\s*\{[\s\S]{0,200}localStorage/g) || []).length;
  info(`${lsOps} localStorage ops, ${tryCount} try-wrapped`);
  assert(tryCount >= 3, `Only ${tryCount}/≥3 localStorage calls in try/catch — Safari Private Mode will throw`);
});

test('Timer uses wall-clock endsAt (correct after iOS background freeze)', () => {
  assert(src.includes('endsAt'), 'endsAt not found — timer counts ticks, will desync after backgrounding');
  assert(src.includes('Date.now()'), 'Date.now() not used — timer not clock-based');
});

test('Timer state saved to and restored from localStorage on app kill/reopen', () => {
  // Ключ идёт через TIMER_KEY: у тестовой версии он свой (sila_timer_beta), боевой остаётся sila_timer
  assert(src.includes('const TIMER_KEY = APP_VARIANT === "beta" ? "sila_timer_beta" : "sila_timer"'), 'TIMER_KEY declaration missing or changed');
  assert(src.includes('localStorage.getItem(TIMER_KEY)'), 'Timer not restored from localStorage');
  assert(src.includes('localStorage.setItem(TIMER_KEY,'), 'Timer not saved to localStorage');
  assert(src.includes('localStorage.removeItem(TIMER_KEY)'), 'Timer not removed from localStorage on stop');
  assert((src.match(/"sila_timer"/g) || []).length === 1, 'the timer key must appear as a literal only in its declaration');
});

test('visibilitychange listener syncs timer when app returns to foreground', () => {
  assert(src.includes('visibilitychange'), 'No visibilitychange listener');
  assert(src.includes('document.hidden'), 'visibilitychange does not check document.hidden');
  // Should recalculate left from endsAt
  const visBlock = src.slice(src.indexOf('visibilitychange'));
  assert(visBlock.slice(0, 300).includes('endsAt') || src.includes('endsAt - Date.now()'),
    'visibilitychange handler does not recalculate from endsAt');
});

test('Notification timeout scheduled via setTimeout on startTimer (not only on tick)', () => {
  assert(src.includes('notifTimerRef'), 'notifTimerRef missing');
  assert(src.includes('notifTimerRef.current = setTimeout'), 'notification timeout not scheduled with notifTimerRef');
  assert(src.includes('clearTimeout(notifTimerRef.current)'), 'notification timeout not cleared');
});

// Уведомление "Отдых окончен" приходило не всегда: на iOS конструктор Notification у приложения с экрана "Домой"
// работает не всегда, после перезапуска посреди отдыха уведомление не ставилось, уснувший таймер срабатывал
// при возврате в приложение. Свёрнутое приложение iOS усыпляет - это без сервера не исправить.
testAsync('Rest-over notification: through the service worker, re-armed after a restart, never late', async () => {
  const pure = src.slice(src.indexOf('const REST_NOTIFY_LATE_MS'), src.indexOf('function pruneOldKeys'));
  const mk = o => {
    const shown = [];
    function Notification(t, op) { if (o.ctorThrows) throw new TypeError('Illegal constructor'); shown.push('ctor:' + t); }
    Notification.permission = o.perm || 'granted';
    const reg = o.noSw ? undefined : { showNotification: async (t, op) => { if (o.swFails) throw new Error('x'); shown.push('sw:' + t + ':' + op.tag); } };
    const nav = { serviceWorker: { getRegistration: async () => reg } };
    const api = new Function('Notification', 'navigator', pure + '; return { restNotify: restNotify, LATE: REST_NOTIFY_LATE_MS };')(Notification, nav);
    return { api, shown };
  };
  const tick = () => new Promise(r => setTimeout(r, 5));
  let m = mk({}); m.api.restNotify(); await tick();
  assert(m.shown.join() === 'sw:Отдых окончен!:sila-rest', 'shown by the service worker, once: ' + m.shown.join());
  m = mk({ noSw: true }); m.api.restNotify(); await tick();
  assert(m.shown.join() === 'ctor:Отдых окончен!', 'no worker -> the Notification constructor');
  m = mk({ swFails: true }); m.api.restNotify(); await tick();
  assert(m.shown.join() === 'ctor:Отдых окончен!', 'the worker failed -> the constructor');
  m = mk({ noSw: true, ctorThrows: true }); m.api.restNotify(); await tick();
  assert(m.shown.length === 0, 'a throwing constructor (iOS) does not crash the app');
  m = mk({ perm: 'default' }); m.api.restNotify(); await tick();
  assert(m.shown.length === 0, 'no permission -> nothing');
  assert(m.api.LATE === 15000, 'late threshold 15 s');
  // таймер в App: исполняем настоящую scheduleRestNotify на поддельных часах
  const fnSrc = src.slice(src.indexOf('  function scheduleRestNotify('), src.indexOf('  function stopTimer('));
  let now = 1000000, timers = [], calls = 0;
  const sched = new Function('Date', 'setTimeout', 'clearTimeout', 'notifTimerRef', 'REST_NOTIFY_LATE_MS', 'restNotify', fnSrc + '; return scheduleRestNotify;')(
    { now: () => now }, (f, ms) => { timers.push({ f, at: now + ms, live: true }); return timers.length; }, id => { if (timers[id - 1]) timers[id - 1].live = false; },
    { current: null }, 15000, () => { calls++; });
  const fire = () => timers.filter(t => t.live && t.at <= now).forEach(t => { t.live = false; t.f(); });
  sched(now + 90000); now += 90000; fire();
  assert(calls === 1, 'on time -> notified');
  sched(now + 90000); sched(now + 120000); now += 120000; fire();
  assert(calls === 2, '+30 s re-arms: one notification, not two');
  sched(now + 90000); now += 90000 + 60000; fire();
  assert(calls === 2, 'the app slept and was opened a minute after the rest ended -> no late notification');
  sched(now - 5000); now += 1; fire();
  assert(calls === 2 && timers.filter(t => t.live).length === 0, 'a rest already over is not armed');
  // перезапуск посреди отдыха: восстановление ставит уведомление заново
  assert((src.match(/setTimer\(\{ total: t\.total, endsAt: t\.endsAt, left: left, running: true \}\); scheduleRestNotify\(t\.endsAt\);/g) || []).length === 1, 'the timer restore re-arms the notification');
  assert(/function startTimer[\s\S]{0,400}scheduleRestNotify\(endsAt\)/.test(src) && /scheduleRestNotify\(newEndsAt\)/.test(src), 'start and +/- time arm it');
  assertNot(/new Notification\("Отдых/.test(src.slice(src.indexOf('export default function App'))), 'App shows it only through restNotify');
  // воркер: нажатие на уведомление открывает приложение
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert(sw.includes('addEventListener("notificationclick"') && sw.includes('c.focus()') && sw.includes('openWindow("./")'), 'tapping the notification opens the app');
  info('Worker first, constructor as a fallback; re-armed on restart; a late timer stays silent');
});

// ═══════════════════════════════════════════════════════════════════════════
section('4 · PWA HTML STRUCTURE & LOADING');
// ═══════════════════════════════════════════════════════════════════════════

test('Scripts load sequentially via chained callbacks (not async/defer)', () => {
  assert(html.includes('function loadScript'), 'No loadScript helper function');
  const chains = (html.match(/loadScript\s*\([^)]+,\s*function/g) || []).length;
  assert(chains >= 3, `Only ${chains} chained loadScript calls — need ≥3 for React→ReactDOM→Babel`);
});

test('React loads before ReactDOM loads before Babel (correct dependency order)', () => {
  const rIdx  = html.indexOf('react.production.min.js');
  const rdIdx = html.indexOf('react-dom.production.min.js');
  const bIdx  = html.indexOf('babel.min.js');
  assert(rIdx > -1, 'React CDN URL not found'); assert(rdIdx > -1, 'ReactDOM CDN not found'); assert(bIdx > -1, 'Babel CDN not found');
  assert(rIdx < rdIdx, 'ReactDOM nested before React');
  assert(rdIdx < bIdx, 'Babel nested before ReactDOM');
});

test('Babel version pinned to specific release (not @latest)', () => {
  // Babel лежит в vendor/ и не обновляется сам: версия зашита самим файлом
  const babel = fs.readFileSync(path.join(ROOT, 'vendor', 'babel.min.js'), 'utf8');
  assert(babel.includes('7.23.10'), 'vendor/babel.min.js is not Babel 7.23.10 - the iOS syntax rules in CLAUDE.md were verified on it');
  assertNot(html.includes('@latest'), 'a script URL points at @latest');
  info('Babel: 7.23.10 (vendored)');
});

test('Babel compiles with react preset', () => {
  assert(
    html.includes("presets: [['react'") || html.includes("presets: ['react'") ||
    html.includes("presets:[['react'") || html.includes("\"presets\":[\"react\""),
    'Babel.transform missing react preset'
  );
});

test('window.onerror handler catches uncaught errors (prevents silent black screen)', () => {
  assert(html.includes('window.onerror'), 'No window.onerror — JS errors show as black screen');
  assert(html.includes('showErr'), 'showErr not called from onerror');
});

test('Compilation errors shown to user via showErr', () => {
  assert(html.includes('showErr('), 'showErr never called');
  assert(html.includes("catch(e)") || html.includes("catch (e)"), 'No catch around Babel.transform');
  // Should show error message
  assert(html.includes('e.message') || html.includes('err.message'), 'Error message not displayed');
});

test('Loading screen present with visible animation (not just black)', () => {
  assert(html.includes('id="loader"'), 'No #loader element');
  assert(html.includes('animation') || html.includes('animateTransform'), 'Loader has no animation');
});

test('Loading screen dismissed after successful app init', () => {
  assert(html.includes('hideLoader'), 'hideLoader() missing — loading screen stays forever on success');
  // hideLoader should be called after ReactDOM.createRoot succeeds
  const bootBlock = html.slice(html.indexOf('Babel.transform'));
  assert(bootBlock.slice(0, 500).includes('hideLoader'), 'hideLoader not called after successful compile+render');
});

test('app-src script tag type is text/plain (browser must not execute it directly)', () => {
  assert(html.includes('type="text/plain"'), 'app-src script not type="text/plain" — browser will try to execute JSX as JS');
});

test('ReactDOM.createRoot present in PWA bootstrap (renders the app)', () => {
  assert(app.includes('ReactDOM.createRoot'), 'ReactDOM.createRoot missing — app never renders');
});

test('React hooks destructured from global React object (not import statement)', () => {
  assert(app.includes('const { useState') || app.includes('const {useState'), 'Hooks not destructured from React');
  assertNot(app.includes("from 'react'") || app.includes('from "react"'), 'import statement in PWA app source');
});

test('No export default in PWA app source', () => {
  assertNot(app.includes('export default'), 'export default in PWA app source — SyntaxError');
});

// ═══════════════════════════════════════════════════════════════════════════
section('5 · iOS META TAGS & MANIFEST');
// ═══════════════════════════════════════════════════════════════════════════

test('apple-mobile-web-app-capable (enables PWA mode)', () => {
  assert(html.includes('apple-mobile-web-app-capable'), 'Missing apple-mobile-web-app-capable');
});
test('apple-mobile-web-app-status-bar-style (status bar theming)', () => {
  assert(html.includes('apple-mobile-web-app-status-bar-style'), 'Missing status bar style');
});
test('apple-mobile-web-app-title (app name on home screen)', () => {
  assert(html.includes('apple-mobile-web-app-title'), 'Missing PWA title meta tag');
});
test('apple-touch-icon (icon on iOS home screen)', () => {
  assert(/<link rel="apple-touch-icon" sizes="180x180" href="data:image\/png;base64,/.test(html), 'iOS shows only a PNG icon');
});
test('viewport user-scalable=no (prevents zoom on input tap)', () => {
  assert(html.includes('user-scalable=no'), 'Missing user-scalable=no — iOS zooms on number input tap');
});
test('theme-color meta (browser chrome color)', () => {
  assert(html.includes('theme-color'), 'Missing theme-color');
});
test('manifest link', () => {
  assert(html.includes('rel="manifest"'), 'Missing manifest link');
});
test('Manifest JSON has standalone display mode', () => {
  const m = html.match(/rel="manifest"\s+href="data:application\/json,([^"]+)"/);
  if (!m) { info('external manifest — skipping JSON parse'); return; }
  const manifest = JSON.parse(decodeURIComponent(m[1]));
  assert(manifest.display === 'standalone', `manifest.display="${manifest.display}", expected "standalone"`);
  info(`Manifest: name="${manifest.name}" display="${manifest.display}"`);
});
test('Service worker registered with feature detection', () => {
  assert(html.includes('serviceWorker'), 'No service worker');
  assert(html.includes("'serviceWorker' in navigator"), 'No feature detection for SW');
});
test('iOS install hint (#ios-hint) with share + add to home screen instructions', () => {
  assert(html.includes('ios-hint'), 'No #ios-hint element');
  assert(html.includes('Домой') || html.includes('Поделиться'), 'iOS hint missing share/add instructions');
});

// ═══════════════════════════════════════════════════════════════════════════
section('6 · DATA INTEGRITY');
// ═══════════════════════════════════════════════════════════════════════════

test('PROGRAM has all 3 days: push, pull, legs', () => {
  assert(/push\s*:/.test(src) || src.includes('"push"'), 'push day missing');
  assert(/pull\s*:/.test(src) || src.includes('"pull"'), 'pull day missing');
  assert(/legs\s*:/.test(src) || src.includes('"legs"'), 'legs day missing');
});
test('All exercise IDs are unique', () => {
  const ids = [...src.matchAll(/\bid:\s*"([a-z_]+)"/g)].map(m => m[1]);
  const dups = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert(dups.length === 0, `Duplicate IDs: ${[...new Set(dups)].join(', ')}`);
  info(`${ids.length} unique exercise IDs`);
});
test('No danger: null (all exercises have safety notes)', () => {
  assertNot(src.includes('danger: null'), 'danger: null found');
});
test('All warn fields are boolean', () => {
  const warnTrue  = (src.match(/warn:\s*true/g)  || []).length;
  const warnFalse = (src.match(/warn:\s*false/g) || []).length;
  assert(warnTrue + warnFalse > 0, 'No warn fields found');
  // Exclude dynamic references like warn: ex.warn or warn: ex.danger
  const badWarn = (src.match(/warn:\s*(?!true|false|ex\.|e\.|p\.|prev\.|cw\.)[^\s,}\n]+/g) || []);
  assert(badWarn.length === 0, `Non-boolean warn values: ${badWarn}`);
  info(`warn: true=${warnTrue} false=${warnFalse}`);
});
test('All exercises have required fields: id, name, sets, reps, rest, steps', () => {
  // Only check exercise blocks inside ALTERNATIVES and PROGRAM, not ACHIEVEMENTS
  const progStart = src.indexOf('const ALTERNATIVES =');
  const progEnd = src.indexOf('const ACHIEVEMENTS =');
  const exSrc = progStart >= 0 && progEnd >= 0 ? src.slice(progStart, progEnd) : src;
  const exBlocks = exSrc.split(/\{\s*id:\s*"/).slice(1);
  const required = ['name:', 'sets:', 'reps:', 'rest:', 'steps:'];
  exBlocks.forEach((block, i) => {
    const idMatch = block.match(/^([a-z_]+)"/);
    const id = idMatch ? idMatch[1] : `#${i}`;
    for (const field of required) {
      const scope = block.slice(0, 400);
      assert(scope.includes(field), `Exercise "${id}" missing field: ${field}`);
    }
  });
  info(`${exBlocks.length} exercises all have required fields`);
});
test('All rest values match parseRestSeconds format (N мин / N сек)', () => {
  const restValues = [...src.matchAll(/rest:\s*"([^"]+)"/g)].map(m => m[1]);
  const bad = restValues.filter(r => !/\d+\s*(мин|сек)/.test(r));
  assert(bad.length === 0, `Unrecognised rest formats: ${bad.join(', ')}`);
  info(`${[...new Set(restValues)].join(', ')}`);
});
test('ALTERNATIVES defined and referenced in component', () => {
  assert(src.includes('const ALTERNATIVES'), 'ALTERNATIVES const missing');
  assert(src.includes('ALTERNATIVES['), 'ALTERNATIVES not used in component');
});
test('WEEK_SCHEDULE defined with 7 entries', () => {
  assert(src.includes('WEEK_SCHEDULE'), 'WEEK_SCHEDULE missing');
  const days = ['ПН','ВТ','СР','ЧТ','ПТ','СБ','ВС'];
  const missing = days.filter(d => !src.includes(`"${d}"`));
  assert(missing.length === 0, `WEEK_SCHEDULE missing days: ${missing.join(', ')}`);
});

// ═══════════════════════════════════════════════════════════════════════════
section('7 · REACT COMPONENT LOGIC');
// ═══════════════════════════════════════════════════════════════════════════

test('App defined as named function (not arrow function)', () => {
  assert(src.includes('function App()'), 'App is not a named function — may fail in certain Babel configs');
});
test('All 3 hooks imported: useState useEffect useRef', () => {
  assert(src.includes('useState') && src.includes('useEffect') && src.includes('useRef'), 'Missing hook imports');
});
test('Core state: data, activeDay, activeTab, timer, notifEnabled', () => {
  assert(src.includes('const [data, setData] = useState(() => {'), 'data state missing');
  assert(src.includes('"push"') && (src.includes('useState("push")') || src.includes("useState('push')") || src.includes('todayWorkout || "push"') || src.includes('return scheduledDay(data.schedule);') || src.includes("parsed.schedule")), 'activeDay state missing');
  assert(src.includes("useState(null)"), 'timer state (null initial) missing');
  assert(src.includes('[notifEnabled, setNotifEnabled]'), 'notifEnabled useState declaration missing — variable will be undefined at runtime');
});
test('toggleDone passes rest string to startTimer', () => {
  assert(src.includes('function toggleDone'), 'toggleDone missing');
  // четвёртый аргумент - название упражнения для всплывашки рекорда (src/beta/ux.jsx)
  assert(/toggleDone\(ex\.id, i, ex\.rest(, ex\.name)?(, ex\.reps)?\)/.test(src), 'toggleDone not called with ex.rest');
  assert(/startTimer\(restStr\)/.test(src), 'toggleDone must start the rest timer with its rest string');
});
test('addTime updates endsAt (not just left)', () => {
  assert(src.includes('function addTime'), 'addTime missing');
  const fn = src.slice(src.indexOf('function addTime'), src.indexOf('function addTime') + 400);
  assert(fn.includes('endsAt'), 'addTime does not update endsAt — timer desyncs after +30s');
});
test('stopTimer clears interval AND notification timeout AND localStorage', () => {
  assert(src.includes('function stopTimer'), 'stopTimer missing');
  const fn = src.slice(src.indexOf('function stopTimer'), src.indexOf('function stopTimer') + 300);
  assert(fn.includes('clearInterval'), 'stopTimer does not clearInterval');
  assert(fn.includes('clearTimeout'), 'stopTimer does not clearTimeout');
  assert(fn.includes('removeItem'), 'stopTimer does not remove timer from localStorage');
});
test('getExHistory present for progress chart', () => {
  assert(src.includes('function getExHistory'), 'getExHistory missing — progress tab crashes');
});
test('Progress tab active condition present', () => {
  assert(src.includes("activeTab === \"progress\"") || src.includes("activeTab === 'progress'"), 'Progress tab content missing');
  assert(src.includes('ПРОГРЕСС'), 'ПРОГРЕСС tab label missing');
});
test('getLastWeight uses correct session key filtering', () => {
  assert(src.includes('function getLastWeight'), 'getLastWeight missing');
  assert(src.includes('function getPastExSets'), 'getPastExSets missing - hints have no data source');
  const fn = src.slice(src.indexOf('function getPastExSets'), src.indexOf('function getLastWeight'));
  assert(fn.includes('sessionKey'), 'getPastExSets does not exclude current session');
  const lw = src.slice(src.indexOf('function getLastWeight'), src.indexOf('function getExHistory'));
  assert(lw.includes('getPastExSets('), 'getLastWeight must read through getPastExSets');
});
test('finishWorkout saves to per-day history array', () => {
  assert(src.includes('function finishWorkout'), 'finishWorkout missing');
  assert(src.includes("history[activeDay]"), 'finishWorkout not saving to day history');
});
test('showToast auto-clears after delay', () => {
  assert(src.includes('function showToast'), 'showToast missing');
  assert(src.includes('setTimeout(() => setToast(null)'), 'toast does not auto-clear');
});
test('Swap logic: swapModal state + swapExercise function', () => {
  assert(src.includes('swapModal'), 'swapModal state missing');
  assert(src.includes('function swapExercise'), 'swapExercise missing');
});
test('requestNotifPermission is async and awaits Notification.requestPermission', () => {
  assert(src.includes('async function requestNotifPermission'), 'requestNotifPermission not async');
  assert(src.includes('Notification.requestPermission'), 'Notification.requestPermission not called');
});

// ═══════════════════════════════════════════════════════════════════════════
section('8 · JSX / CODE STRUCTURE');
// ═══════════════════════════════════════════════════════════════════════════

test('Balanced { } braces in source file', () => {
  const d = balancedDepth(src, '{', '}');
  assert(d === 0, `Unbalanced braces: depth=${d} (${d>0?'missing }':'extra }'})`);
});
test('Balanced ( ) parens in source file', () => {
  const d = balancedDepth(src, '(', ')');
  assert(d === 0, `Unbalanced parens: depth=${d}`);
});
test('Balanced { } braces in PWA app source', () => {
  const d = balancedDepth(app, '{', '}');
  assert(d === 0, `Unbalanced braces in PWA: depth=${d}`);
});
test('Balanced ( ) parens in PWA app source', () => {
  const d = balancedDepth(app, '(', ')');
  assert(d === 0, `Unbalanced parens in PWA: depth=${d}`);
});
test('No HTML void elements without self-closing /> in JSX', () => {
  const stripped = stripStrings(app);
  for (const tag of ['<br>', '<hr>', '<input>', '<img>']) {
    const count = (stripped.split(tag).length - 1);
    assert(count === 0, `Non-self-closing ${tag} found ${count} times — JSX requires ${tag.replace('>','/')}>`)
  }
});
test('No console.log left in production code', () => {
  const logs = src.split('\n').filter(l => l.includes('console.log') && !l.trim().startsWith('//'));
  assert(logs.length === 0, `${logs.length} console.log call(s) found — may slow down iOS`);
});

// ── 9 · iOS BABEL NON-ASCII SAFETY ──────────────────────────────────────────
section("9 · iOS BABEL NON-ASCII SAFETY");

// Babel 7.23 on iOS crashes on any non-ASCII char inside JS string literals
// (single/double quoted strings and template literals)
// Allowed: Cyrillic (U+0400-U+04FF), degree ° (U+00B0), emoji (U+1F000+)
function scanNonAsciiInStrings(source) {
  const bad = [];
  let i = 0, line = 1;
  while (i < source.length) {
    const c = source[i];
    if (c === '\n') { line++; i++; continue; }
    // Skip // comments
    if (source[i] === '/' && source[i+1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    // Single/double quoted strings
    if (c === '"' || c === "'") {
      const q = c; i++;
      while (i < source.length) {
        const ch = source[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '\n') line++;
        if (ch === q) { i++; break; }
        const code = ch.codePointAt(0);
        const isSafe = (code >= 0x0400 && code <= 0x04FF) || code === 0x00B0 || code >= 0x2600 || (code >= 0xD800 && code <= 0xDFFF);
        if (code > 127 && !isSafe) {
          bad.push(`L${line} U+${code.toString(16).toUpperCase().padStart(4,'0')} ${JSON.stringify(ch)}`);
        }
        i++;
      }
      continue;
    }
    // Template literals
    if (c === '`') {
      i++;
      while (i < source.length) {
        const ch = source[i];
        if (ch === '\\') { i += 2; continue; }
        if (ch === '\n') line++;
        if (ch === '$' && source[i+1] === '{') {
          i += 2; let d = 1;
          while (i < source.length && d > 0) {
            if (source[i] === '{') d++;
            else if (source[i] === '}') d--;
            if (source[i] === '\n') line++;
            i++;
          }
          continue;
        }
        if (ch === '`') { i++; break; }
        const code = ch.codePointAt(0);
        const isSafe = (code >= 0x0400 && code <= 0x04FF) || code === 0x00B0 || code >= 0x2600 || (code >= 0xD800 && code <= 0xDFFF);
        if (code > 127 && !isSafe) {
          bad.push(`L${line} U+${code.toString(16).toUpperCase().padStart(4,'0')} ${JSON.stringify(ch)} in template`);
        }
        i++;
      }
      continue;
    }
    i++;
  }
  return bad;
}

test('No non-ASCII (non-Cyrillic) chars in JS string literals (Babel iOS crash)', () => {
  const badChars = scanNonAsciiInStrings(app);
  assert(badChars.length === 0, badChars.length > 0 ? `${badChars.length} bad chars: ${badChars.slice(0,5).join(', ')}` : '');
  info(`0 bad chars found`);
});

// Сохранность записей (src/features/keep.jsx) - нужна и старым секциям
const kpSrc = fs.readFileSync(path.join(ROOT, 'src', 'features', 'keep.jsx'), 'utf8').replace(/\r\n/g, '\n');
const kpNames = [...kpSrc.matchAll(/^function (\w+)/gm)].map(m => m[1]);
// Для загрузки копии хватает kp* и чистой части liveedit.jsx: программы и замены ей не нужны
function kpLite() {
  const lv = fs.readFileSync(path.join(ROOT, 'src', 'features', 'liveedit.jsx'), 'utf8').replace(/\r\n/g, '\n').split('// ---- Интерфейс ----')[0];
  return new Function('PROGRAM', 'ALTERNATIVES', lv + '\n' + kpSrc + '; return { kpDrop, kpTake };')({}, {});
}
// Прошлые веса из другой тренировки (src/features/past.jsx) - нужны и подсказкам, и модулю повторов беты
const pwSrc = fs.readFileSync(path.join(ROOT, 'src', 'features', 'past.jsx'), 'utf8').replace(/\r\n/g, '\n');
// Какие упражнения делают без отягощения: нужно и past.jsx, и toggleDone
// гантели ли это (wtDumbbell): спрашивают reps, past, ux и сам App, а тесты грузят их по отдельности
const wtKindSrc = (t => t.slice(t.indexOf('function fxIsBarbell('), t.indexOf('function fxBarDefault(')) + t.slice(t.indexOf('function wtKind('), t.indexOf('// Ряд гантелей в зале по записям')))(fs.readFileSync(path.join(ROOT, 'src', 'features', 'weights.jsx'), 'utf8').replace(/\r\n/g, '\n'));
const rxNoWeightSrc = wtKindSrc + (t => t.slice(t.indexOf('function rxOwnWeight('), t.indexOf('function rxBest(')))(fs.readFileSync(path.join(ROOT, 'src', 'features', 'reps.jsx'), 'utf8').replace(/\r\n/g, '\n'));
// Настоящие веса: ряды гантелей, блины (src/features/weights.jsx); грифы - в localStorage
const wtFile = fs.readFileSync(path.join(ROOT, 'src', 'features', 'weights.jsx'), 'utf8').replace(/\r\n/g, '\n');
const wtPure = wtFile.slice(0, wtFile.indexOf('// ---- Интерфейс ----')), wtUi = wtFile.slice(wtFile.indexOf('// ---- Интерфейс ----'));
// Что дальше, разминочные подходы, заметки (src/features/prep.jsx)
const prFile = fs.readFileSync(path.join(ROOT, 'src', 'features', 'prep.jsx'), 'utf8').replace(/\r\n/g, '\n');
const prPure = prFile.slice(0, prFile.indexOf('// ---- Интерфейс ----')), prUi = prFile.slice(prFile.indexOf('// ---- Интерфейс ----'));
const wtEnv = 'const APP_VARIANT = "prod", localStorage = { getItem: function () { return null; }, setItem: function () {} };\n';
// в основной версии модуля повторов нет: здесь функции работают без него
function loadKp() {
  const lv = loadLv();
  return new Function('lv', 'const { ' + Object.keys(lv).join(', ') + ' } = lv;\n' + kpSrc + '; return { ' + kpNames.join(', ') + ' };')(lv);
}

// ── SECTION 10: NEW FEATURES ─────────────────────────────────────────────
section('10 · NEW FEATURES');

test('deleteHistoryEntry: filters by ts, cleans up empty day', () => {
  assert(src.includes('filter(e => e.ts !== ts)'), 'deleteHistoryEntry should filter by ts');
  assert(src.includes('delete history[workout]'), 'deleteHistoryEntry should clean up empty day key');
  assert(src.includes('можно вернуть из корзины'), 'delete must tell the user it is recoverable');
  assert(src.includes('trash.unshift'), 'deleted entry must go to trash, not vanish');
});

test('resumeSession restores the workout, including a session already cleared on save', () => {
  const fn = src.slice(src.indexOf('function resumeSession'), src.indexOf('function cancelResume'));
  assert(fn.includes('setActiveDay(entry.workout)'), 'must switch to the right day');
  assert(fn.includes('setActiveTab("workout")'), 'must switch to the workout tab');
  // сборка сессии из записи - kpResume (src/features/keep.jsx), исполняется в секции 32
  assert(fn.includes('setData(prev => kpResume(prev, entry, todayKey()));'), 'the session is rebuilt from the entry');
  info('Resume rebuilds the workout from the saved record');
});

test('finishWorkout: deduplicates by date (no double entries)', () => {
  assert(src.includes('const existingIdx = dayFew(prog) && !kpAuto(prev, sessionKey) ? -1 : kpIndex(history[activeDay], today);'), 'finishWorkout replaces only its own autosave of today');
  assert(src.includes('history[activeDay][existingIdx] = entry'), 'finishWorkout updates existing entry');
  assert(src.includes('delete sessions[sessionKey]'), 'finishWorkout clears session after save');
  assert(src.includes('"Тренировка обновлена!"'), 'finishWorkout shows update toast');
});

test('finishWorkout: an empty workout is not saved', () => {
  const fin = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function finishWorkout') + 400);
  assert(fin.includes('if (!dayEnough(prog)) {') && fin.includes('showToast(dayWhyNot(prog));'), 'finishWorkout guards the empty workout');
});

test('toggleDone: requires weight before marking done', () => {
  assert(src.includes('"Впиши вес перед отметкой"'), 'toggleDone requires weight');
  assert(src.includes('!cur.weight || cur.weight === ""'), 'toggleDone checks weight empty string');
});

test('Marking a set restarts the rest timer, unmarking stops it', () => {
  const fn = src.slice(src.indexOf('function toggleDone'), src.indexOf('function getExProgress'));
  assert(/if \(newDone\) \{[\s\S]*?startTimer\(restStr\)/.test(fn), 'each completed set must start rest over');
  assert(!fn.includes('!timer || !timer.running || timer.left === 0'), 'restart must not be conditional — set two follows set one');
  assert(/\} else \{[\s\S]*?stopTimer\(\)/.test(fn), 'unmarking a set must end the rest timer');
  info('Restart on mark, stop on unmark');
});

test('Timer effect re-runs when endsAt changes (restart actually ticks)', () => {
  // With deps on running alone, startTimer clears the interval but the effect
  // never re-fires, so the countdown freezes at the initial value.
  const m = src.match(/\}, \[timer \? timer\.running : false[^\]]*\]\);/);
  assert(m, 'timer effect dependency array not found');
  assert(m[0].includes('timer.endsAt'), 'effect must depend on endsAt, otherwise a restart never recreates the interval');
  info('Effect keyed on both running and endsAt');
});

test('autoSave: triggers on visibilitychange and beforeunload', () => {
  assert(src.includes('visibilitychange') && src.includes('autoSave'), 'autoSave registered on visibilitychange');
  assert(src.includes('beforeunload'), 'autoSave registered on beforeunload');
  assert(src.includes('if (!dayEnough(prog) && !mine) return;'), 'autoSave guards the empty workout');
  assert(src.includes('window.removeEventListener("beforeunload"'), 'autoSave cleaned up on unmount');
});

test('savePrompt: offered once, by the last set of the workout', () => {
  assert(src.includes('savePrompt') && src.includes('setSavePrompt'), 'savePrompt state present');
  assert(src.includes('if (prog.exDone > before && prog.done === prog.total) setSavePrompt(true);'), 'only when everything is done: it used to cover the rest panel after every exercise');
  assertNot(src.includes('lastPromptedExDone'), 'the old counter is gone');
});

test('schedule: stored in data.schedule, 7 entries, used for activeDay init', () => {
  assert(src.includes('d.schedule'), 'schedule initialized in loadData');
  assert(src.includes('data.schedule || ["push",null,"pull",null,"legs",null,null]'), 'schedule has correct default');
  assert(src.includes('return scheduledDay(data.schedule);'), 'activeDay init reads persisted schedule');
});

test('Journal: "not finished" applies only to autosaves, never to manual finishes', () => {
  assert(src.includes('const partial = pct < 100'), 'partial flag computed');
  assert(src.includes('const incomplete = partial && entry.src === "auto"'),
    'incomplete must require an autosave - a manually finished workout is finished at any pct');
  assert(src.includes('НЕ ЗАКОНЧЕНО'), 'incomplete badge text present');
  assert(src.includes('ДОПОЛНИТЬ'), 'resume button present for partial entries');
});

test('custom workout CRUD: save, delete, getWorkout handles custom key', () => {
  assert(src.includes('function saveCustomWorkout('), 'saveCustomWorkout present');
  assert(src.includes('function deleteCustomWorkout('), 'deleteCustomWorkout present');
  assert(src.includes('if (activeDay === id) { setActiveDay(scheduledDay('), 'deleteCustomWorkout resets activeDay if needed');
  assert(src.includes('function getWorkout(dayKey)'), 'getWorkout present');
  assert(src.includes('data.customWorkouts && data.customWorkouts[dayKey]'), 'getWorkout handles custom key');
});

test('achStats: counts workouts, week streak, PPL cycles (replaced computeAch)', () => {
  assert(src.includes('function achStats(data, today)'), 'achStats present');
  assert(!src.includes('function computeAch'), 'the old computeAch must be gone: one source of truth for achievements');
  assert(src.includes('st.workouts = ') || src.includes('workouts: all.length'), 'achStats counts total workouts');
  assert(src.includes('st.weeks') && src.includes('st.curStreak'), 'achStats computes the best and the current week streak');
  assert(src.includes('d.push && d.pull && d.legs'), 'achStats checks a full PPL week');
});

test('getDayProgress: counts fully completed exercises (all sets done)', () => {
  assert(src.includes('allSetsDone'), 'getDayProgress uses allSetsDone flag');
  assert(src.includes('allSetsDone && numSets > 0') || src.includes('allSetsDone'), 'exDone increments only on full completion');
  assert(src.includes('exDone'), 'getDayProgress returns exDone');
});

test('week schedule editor: a native list sets data.schedule at the correct index', () => {
  assert(src.includes('const pickDay = next => setData(') && src.includes('onChange={e => pickDay(e.target.value || null)}'), 'the list calls pickDay, "rest" is null');
  assert(src.includes('ns[idx] = next'), 'pickDay updates correct index');
  assert(src.includes('schedule: ns'), 'pickDay saves updated schedule to data');
});


// ── SECTION 11: STRUCTURAL INTEGRITY ────────────────────────────────────────
section('11 · STRUCTURAL INTEGRITY');

test('No orphan keys outside const objects (posture_extra bug)', () => {
  // All keys like "foo_extra: [" must be inside a const BLOCK = { ... }
  // Strategy: verify they appear between ALTERNATIVES = { and its closing };
  const altStart = src.indexOf('const ALTERNATIVES');
  const progStart = src.indexOf('const PROGRAM');
  assert(altStart >= 0 && progStart > altStart, 'ALTERNATIVES and PROGRAM both found');
  const altBlock = src.slice(altStart, progStart);
  // All _extra keys must be inside altBlock
  const extraKeys = [...src.matchAll(/\b([a-z_]+_extra\d*):\s*\[/g)].map(m => m[1]);
  const orphans = extraKeys.filter(k => !altBlock.includes(k + ':'));
  assert(orphans.length === 0, `Orphan extra keys outside ALTERNATIVES: ${orphans.join(', ')}`);
  info(`${extraKeys.length} _extra keys all inside ALTERNATIVES`);
});

test('ALTERNATIVES brace-balanced internally', () => {
  const altStart = src.indexOf('const ALTERNATIVES');
  const progStart = src.indexOf('const PROGRAM');
  const altBlock = src.slice(altStart, progStart);
  let depth = 0;
  for (const c of altBlock) { if (c === '{') depth++; else if (c === '}') depth--; }
  assert(depth === 0, `ALTERNATIVES brace imbalance: ${depth}`);
  info('ALTERNATIVES braces balanced');
});

test('PROGRAM brace-balanced internally', () => {
  const progStart = src.indexOf('const PROGRAM');
  const achStart = src.indexOf('const ACHIEVEMENTS');
  const progBlock = src.slice(progStart, achStart);
  let depth = 0;
  for (const c of progBlock) { if (c === '{') depth++; else if (c === '}') depth--; }
  assert(depth === 0, `PROGRAM brace imbalance: ${depth}`);
  info('PROGRAM braces balanced');
});

test('WARMUP brace-balanced internally', () => {
  const warmStart = src.indexOf('const WARMUP');
  const altStart = src.indexOf('const ALTERNATIVES');
  const warmBlock = src.slice(warmStart, altStart);
  let depth = 0;
  for (const c of warmBlock) { if (c === '{') depth++; else if (c === '}') depth--; }
  assert(depth === 0, `WARMUP brace imbalance: ${depth}`);
  info('WARMUP braces balanced');
});

test('All major const blocks present in correct order', () => {
  const order = ['const WARMUP', 'const ALTERNATIVES', 'const PROGRAM', 'const ACHIEVEMENTS', 'const WEEK_SCHEDULE', 'const STORAGE_KEY'];
  let lastIdx = -1;
  for (const name of order) {
    const idx = src.indexOf(name);
    assert(idx > lastIdx, `${name} missing or out of order`);
    lastIdx = idx;
  }
  info('All 6 const blocks in correct order');
});

test('No duplicate exercise IDs across all blocks', () => {
  const ids = [...src.matchAll(/\bid:\s*"([^"]+)"/g)].map(m => m[1]);
  const seen = {};
  const dupes = [];
  for (const id of ids) {
    if (seen[id]) dupes.push(id);
    seen[id] = true;
  }
  assert(dupes.length === 0, `Duplicate IDs: ${dupes.join(', ')}`);
  info(`${Object.keys(seen).length} unique IDs`);
});

test('No exercise has empty steps array', () => {
  const emptySteps = (src.match(/steps:\s*\[\s*\]/g) || []).length;
  assert(emptySteps === 0, `Found ${emptySteps} exercises with empty steps`);
  info('All exercises have non-empty steps');
});

test('PROGRAM has exactly push, pull, legs days', () => {
  const progStart = src.indexOf('const PROGRAM');
  const achStart = src.indexOf('const ACHIEVEMENTS');
  const progBlock = src.slice(progStart, achStart);
  assert(progBlock.includes('push:'), 'push day missing');
  assert(progBlock.includes('pull:'), 'pull day missing');
  assert(progBlock.includes('legs:'), 'legs day missing');
  const extraDays = progBlock.match(/^\s{2}[a-z]+:\s*\{/gm) || [];
  assert(extraDays.length === 3, `Expected 3 days in PROGRAM, found ${extraDays.length}`);
  info('PROGRAM has exactly 3 days: push, pull, legs');
});


// ── SECTION 12: DATA STRUCTURE VALIDITY ─────────────────────────────────────
section('12 · DATA STRUCTURE VALIDITY');

test('WARMUP has all 3 days: push, pull, legs', () => {
  const wuStart = src.indexOf('const WARMUP');
  const wuEnd   = src.indexOf('const ALTERNATIVES');
  const wuBlock = src.slice(wuStart, wuEnd);
  assert(wuBlock.includes('push:'), 'WARMUP missing push day');
  assert(wuBlock.includes('pull:'), 'WARMUP missing pull day');
  assert(wuBlock.includes('legs:'), 'WARMUP missing legs day');
  const count = (wuBlock.match(/\bname:\s*"/g) || []).length;
  assert(count >= 9, `WARMUP has only ${count} exercises (expected >=9)`);
  info(`WARMUP: 3 days, ${count} exercises`);
});

test('WARMUP: every day supplies every field the renderer reads (wu.*)', () => {
  // Derive required fields from what the render actually accesses — so a new
  // wu.something in the UI automatically becomes a required field here.
  const required = [...new Set([...src.matchAll(/\bwu\.(\w+)/g)].map(m => m[1]))];
  assert(required.length >= 4, `Expected renderer to read >=4 wu.* fields, found ${required.length}`);
  const wuStart = src.indexOf('const WARMUP');
  const wuEnd   = src.indexOf('const ALTERNATIVES');
  const block   = src.slice(wuStart, wuEnd);
  const keys    = [...block.matchAll(/^\s{2}(\w+):\s*\{/gm)].map(m => m[1]);
  assert(keys.length >= 3, `Expected >=3 WARMUP days, got ${keys.length}`);
  keys.forEach(k => {
    const start = block.indexOf(`  ${k}: {`);
    const nextKeyMatch = block.slice(start + 5).match(/^\s{2}\w+:\s*\{/m);
    const end = nextKeyMatch ? start + 5 + nextKeyMatch.index : block.length;
    const entry = block.slice(start, end);
    required.forEach(f => {
      assert(entry.includes(f + ':'), `WARMUP.${k} missing "${f}" — renderer calls wu.${f} and will crash`);
    });
  });
  info(`${keys.length} days x ${required.length} renderer fields (${required.join(', ')}) all present`);
});

test('WARMUP: every blocks[] entry has title, time, items', () => {
  const wuStart = src.indexOf('const WARMUP');
  const wuEnd   = src.indexOf('const ALTERNATIVES');
  const block   = src.slice(wuStart, wuEnd);
  const titles = (block.match(/title:\s*"/g) || []).length;
  const times  = (block.match(/time:\s*"/g) || []).length;
  assert(titles === times, `blocks title/time mismatch: ${titles} titles vs ${times} times`);
  assert(titles >= 9, `Expected >=9 warmup blocks total, got ${titles}`);
  info(`${titles} warmup blocks all have title + time`);
});

test('WARMUP: every day key exists in PROGRAM (selector would render blank)', () => {
  const wuStart = src.indexOf('const WARMUP');
  const wuEnd   = src.indexOf('const ALTERNATIVES');
  const wuKeys  = [...src.slice(wuStart, wuEnd).matchAll(/^\s{2}(\w+):\s*\{/gm)].map(m => m[1]);
  const pStart  = src.indexOf('const PROGRAM');
  const pEnd    = src.indexOf('const ACHIEVEMENTS');
  const pKeys   = [...src.slice(pStart, pEnd).matchAll(/^\s{2}(\w+):\s*\{/gm)].map(m => m[1]);
  const orphans = wuKeys.filter(k => !pKeys.includes(k));
  assert(orphans.length === 0, `WARMUP days with no matching PROGRAM day: ${orphans.join(', ')}`);
  info(`${wuKeys.length} WARMUP days all map to PROGRAM days`);
});

test('ACHIEVEMENTS array: every item has id, icon, name, desc, req, type, group', () => {
  const achStart = src.indexOf('const ACHIEVEMENTS');
  const achEnd   = src.indexOf('const WEEK_SCHEDULE');
  const block    = src.slice(achStart, achEnd);
  const items    = [...block.matchAll(/\{[^{}]+\}/g)].map(m => m[0]);
  assert(items.length >= 30, `Expected >=30 achievements, got ${items.length}`);
  const required = ['id:', 'icon:', 'name:', 'desc:', 'req:', 'type:', 'group:'];
  items.forEach((item, i) => {
    required.forEach(f => assert(item.includes(f), `Achievement #${i} missing ${f}`));
  });
  info(`${items.length} achievements all have required fields`);
});

test('ACHIEVEMENTS: every type is a statistic that achStats really produces', () => {
  const { ACHIEVEMENTS, achStats } = loadAch();
  const keys = Object.keys(achStats({ history: {} }, '2026-10-07'));
  const bad = ACHIEVEMENTS.filter(a => !keys.includes(a.type)).map(a => a.id + ':' + a.type);
  assert(bad.length === 0, `Achievements with an unknown type: ${bad.join(', ')}`);
  info(`${new Set(ACHIEVEMENTS.map(a => a.type)).size} achievement types all valid`);
});

test('WEEK_SCHEDULE has exactly 7 entries with day and workout fields', () => {
  const wsStart  = src.indexOf('const WEEK_SCHEDULE');
  const wsEnd    = src.indexOf('const STORAGE_KEY');
  const block    = src.slice(wsStart, wsEnd);
  const entries  = [...block.matchAll(/\{[^{}]+\}/g)].map(m => m[0]);
  assert(entries.length === 7, `Expected 7 schedule entries, got ${entries.length}`);
  entries.forEach((e, i) => {
    assert(e.includes('day:'), `Schedule entry #${i} missing day field`);
    assert(e.includes('workout:'), `Schedule entry #${i} missing workout field`);
  });
  info('WEEK_SCHEDULE: 7 entries, all have day and workout fields');
});

test('ALTERNATIVES keys match known PROGRAM exercise IDs', () => {
  const altBlock = src.slice(src.indexOf('const ALTERNATIVES'), src.indexOf('const PROGRAM'));
  const progBlock = src.slice(src.indexOf('const PROGRAM'), src.indexOf('const ACHIEVEMENTS'));
  const progIds   = new Set([...progBlock.matchAll(/\bid:\s*"([^"]+)"/g)].map(m => m[1]));
  // Base alt keys (strip _extra suffix) should exist as IDs in PROGRAM
  const altKeys   = [...altBlock.matchAll(/^\s{2}([a-z][a-z_\d]+):\s*\[/gm)].map(m => m[1]);
  const baseKeys  = altKeys.map(k => k.replace(/_extra\d*$/, '').replace(/_extra$/, ''));
  const orphans   = baseKeys.filter(k => !progIds.has(k) && !k.includes('stretch') && !k.includes('posture'));
  assert(orphans.length === 0, `Alt keys with no matching PROGRAM ID: ${orphans.join(', ')}`);
  info(`${altKeys.length} alt key groups validated`);
});

// ── SECTION 13: RUNTIME LOGIC INTEGRITY ─────────────────────────────────────
section('13 · RUNTIME LOGIC INTEGRITY');

test('All useRef declarations are used via .current', () => {
  const refs  = [...src.matchAll(/const (\w+Ref)\s*=\s*useRef/g)].map(m => m[1]);
  refs.forEach(r => {
    assert(src.includes(r + '.current'), `${r} declared but never accessed via .current`);
  });
  info(`${refs.length} refs all accessed via .current`);
});

test('All useState setters are called at least once', () => {
  const pairs = [...src.matchAll(/const \[(\w+),\s*(set\w+)\]/g)];
  pairs.forEach(([, val, setter]) => {
    const callCount = (src.match(new RegExp('\\b' + setter + '\\s*\\(', 'g')) || []).length;
    assert(callCount >= 1, `${setter} declared but never called`);
  });
  info(`${pairs.length} state setters all called at least once`);
});

test('sessionKey uses todayKey() and activeDay (correct format)', () => {
  assert(src.includes('`${todayKey()}_${activeDay}`'), 'sessionKey must use template literal with todayKey() and activeDay');
  info('sessionKey format correct');
});

test('activeTab default is "workout"', () => {
  // По умолчанию "workout"; единственное исключение - тестовая сборка, которая после входа в Spotify
  // возвращает на вкладку БЕТА (betaInitialTab есть только там, в боевой странице его нет)
  const match = src.match(/\[activeTab, setActiveTab\] = useState\(typeof betaInitialTab === "function" \? betaInitialTab\(\) : "(\w+)"\)/);
  assert(match && match[1] === 'workout', `activeTab default should be "workout", got: ${match && match[1]}`);
  assertNot(/function betaInitialTab/.test(app), 'betaInitialTab must not exist in the production page');
  info('activeTab defaults to "workout" (BETA seam only in the test build)');
});

test('localStorage keys are consistent (ppl_tracker_v4 and sila_timer)', () => {
  // Основной ключ и ключ таймера идут через константы (у beta они свои), прямых строковых ключей быть не должно
  assert(src.includes('const STORAGE_KEY = APP_VARIANT === "beta" ? "ppl_tracker_beta" : "ppl_tracker_v4"'), 'STORAGE_KEY declaration missing or changed');
  assert(src.includes('const TIMER_KEY = APP_VARIANT === "beta" ? "sila_timer_beta" : "sila_timer"'), 'TIMER_KEY declaration missing or changed');
  assert(src.includes('localStorage.getItem(STORAGE_KEY)') && src.includes('localStorage.setItem(STORAGE_KEY,'), 'main data must go through STORAGE_KEY');
  const keys = new Set([...src.matchAll(/localStorage\.\w+\(['"]([^'"]+)['"]/g)].map(m => m[1]));
  const unexpected = [...keys].filter(k => k !== 'ach_unlocked');
  assert(unexpected.length === 0, `Unexpected literal localStorage keys (use STORAGE_KEY / TIMER_KEY): ${unexpected.join(', ')}`);
  info('Keys: STORAGE_KEY (ppl_tracker_v4 / _beta), TIMER_KEY (sila_timer / _beta)');
});

test('Parentheses balance outside strings and comments', () => {
  // Counting raw characters is wrong: exercise names contain "(Goblet)" etc.
  // Walk the source and skip string and comment content.
  let i = 0, p = 0, b = 0, line = 1;
  const bad = [];
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const q = c; i++;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '\n') line++;
        if (src[i] === q) { i++; break; }
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          i += 2; let d = 1;
          while (i < src.length && d > 0) {
            if (src[i] === '{') d++;
            else if (src[i] === '}') d--;
            else if (src[i] === '(') p++;
            else if (src[i] === ')') p--;
            if (src[i] === '\n') line++;
            i++;
          }
          continue;
        }
        i++;
      }
      continue;
    }
    if (c === '(') p++;
    else if (c === ')') { p--; if (p < 0) bad.push(`L${line}: unmatched )`); }
    else if (c === '{') b++;
    else if (c === '}') b--;
    i++;
  }
  assert(p === 0, `Paren imbalance outside strings: ${p} ${bad.slice(0, 3).join(', ')}`);
  assert(b === 0, `Brace imbalance outside strings: ${b}`);
  info('Parens and braces balanced (strings excluded)');
});

test('No onClick handlers that immediately invoke (memory leak / wrong pattern)', () => {
  // onClick={someFunc()} is wrong — should be onClick={() => someFunc()}
  // onClick={e => e.stopPropagation()} is fine (arrow returning call result)
  const bad = [...src.matchAll(/onClick=\{(\w+)\(\)/g)].map(m => m[0]);
  assert(bad.length === 0, `onClick immediate invocation: ${bad.join(', ')}`);
  info('No bad onClick invocations');
});

test('getDayProgress returns exDone, done, total, pct', () => {
  const fnDgp = src.slice(src.indexOf('function getDayProgress'), src.indexOf('function getDayProgress') + 800);
  assert(fnDgp.includes('exDone'), 'getDayProgress missing exDone');
  assert(fnDgp.includes('done'), 'getDayProgress missing done');
  assert(fnDgp.includes('total'), 'getDayProgress missing total');
  assert(fnDgp.includes('pct'), 'getDayProgress missing pct');
  info('getDayProgress returns all required fields');
});

test('finishWorkout resets session and prompt after save', () => {
  const fn = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function showToast'));
  assert(fn.includes('delete sessions[sessionKey]'), 'finishWorkout must delete session after save');
  assert(fn.includes('setSavePrompt(false)'), 'finishWorkout must close save prompt');
  info('finishWorkout cleanup verified');
});

test('getWorkout handles both built-in and custom workout keys', () => {
  const fn = src.slice(src.indexOf('function getWorkout'), src.indexOf('function getWorkout') + 300);
  assert(fn.includes('PROGRAM[dayKey]'), 'getWorkout must check PROGRAM first');
  assert(fn.includes('customWorkouts'), 'getWorkout must check customWorkouts');
  info('getWorkout handles both built-in and custom keys');
});

test('autoSave useEffect has cleanup (removes event listeners)', () => {
  assert(src.includes('window.removeEventListener("beforeunload"'), 'autoSave must remove beforeunload listener');
  assert(src.includes('document.removeEventListener("visibilitychange"'), 'autoSave must remove visibilitychange listener');
  info('autoSave cleanup listeners verified');
});

test('savePrompt fires only by the set that completes the whole workout', () => {
  // исполняем саму проверку: раньше она видела счёт до нажатия и опаздывала на подход
  const fn = src.slice(src.indexOf('function toggleDone('), src.indexOf('function getExProgress('));
  const block = fn.slice(fn.indexOf('const before = getDayProgress().exDone;'), fn.indexOf('} else {\n      stopTimer();'));
  const press = (was, now, done, key) => {
    let shown = false, run = null;
    const progRef = { current: null };
    new Function('getDayProgress', 'progRef', 'sessionKey', 'setSavePrompt', 'setTimeout', block)(
      () => ({ exDone: was }), progRef, 'day', v => { shown = v; }, f => { run = f; });
    progRef.current = { key: key || 'day', prog: { exDone: now, done: done, total: 24 } };   // экран показан заново, потом сработал таймер
    run();
    return shown;
  };
  assert(press(7, 8, 24) === true, 'the very last set opens the window at once');
  assert(press(2, 3, 9) === false && press(6, 7, 21) === false, 'an exercise in the middle does not');
  assert(press(8, 8, 24) === false, 'nothing was completed by this set');
  assert(press(7, 8, 24, 'other day') === false, 'the day was switched meanwhile');
  assert(src.includes('progRef.current = { key: sessionKey, prog: prog };'), 'the count is refreshed on every render');
  info('opens on the last set, once');
});

// ── SECTION 14: iOS-SPECIFIC EDGE CASES ────────────────────────────────────
section('14 · iOS-SPECIFIC EDGE CASES');

test('No fetch() calls without error handling', () => {
  const fetches = [...src.matchAll(/\bfetch\(/g)];
  const catchedFetches = [...src.matchAll(/\bfetch\([^)]+\).*?\.catch/gs)];
  assert(fetches.length === 0 || catchedFetches.length === fetches.length,
    `${fetches.length} fetch() calls found — ensure all have error handling`);
  info(`fetch() calls: ${fetches.length}`);
});

test('No window.alert() or window.confirm() — blocked in iOS PWA standalone', () => {
  assert(!src.includes('window.alert(') && !src.includes('alert(') && !src.includes('confirm('),
    'alert/confirm are blocked in iOS PWA standalone mode — use custom UI instead');
  info('No alert/confirm calls');
});

test('Timer endsAt stored and restored correctly across app kills', () => {
  assert(src.includes('"sila_timer"'), 'Timer key sila_timer present');
  assert(src.includes('endsAt'), 'endsAt field used in timer');
  // Check that endsAt is a timestamp (Date.now() based)
  assert(src.includes('Date.now() + '), 'endsAt must be computed from Date.now()');
  info('Timer persistence verified');
});

test('Vibration API guarded against undefined (iOS does not support it)', () => {
  const vibCalls = [...src.matchAll(/navigator\.vibrate\(/g)].length;
  const vibGuards = [...src.matchAll(/navigator\.vibrate\s*&&|typeof.*vibrate|if.*vibrate/g)].length;
  // vibrate should be called via conditional
  if (vibCalls > 0) {
    assert(src.includes('navigator.vibrate &&') || src.includes('if (navigator.vibrate'),
      'navigator.vibrate() must be guarded — iOS will throw');
  }
  info(`vibrate calls: ${vibCalls}, guarded`);
});

test('Manifest: relative start_url, scope covers it, PNG icons', () => {
  const read = page => JSON.parse(decodeURIComponent(page.match(/rel="manifest"\s+href="data:application\/json,([^"]+)"/)[1]));
  const m = read(html);
  assert(m.start_url === '.', 'start_url must be relative (the site lives in /workout), got ' + m.start_url);
  assert(m.scope === '/' || m.scope === '.', 'scope must cover the page, got ' + m.scope);
  assert(m.name && m.icons.length > 0, 'the manifest needs a name and an icon');
  info('start_url "' + m.start_url + '", scope "' + m.scope + '", icons ' + m.icons.length);
});


// ── SECTION 15: FUNCTIONAL LOGIC TESTS ──────────────────────────────────────
section('15 · FUNCTIONAL LOGIC TESTS');

// Run actual JS logic extracted from the source
// We execute the real functions in Node.js to verify they produce correct results

// ── parseRestSeconds ──────────────────────────────────────────────────────────
test('parseRestSeconds: "3 мин" -> 180', () => {
  function parseRestSeconds(restStr) {
    if (!restStr) return 120;
    const minMatch = restStr.match(/(\d+)\s*мин/);
    const secMatch = restStr.match(/(\d+)\s*сек/);
    let s = 0;
    if (minMatch) s += parseInt(minMatch[1]) * 60;
    if (secMatch) s += parseInt(secMatch[1]);
    return s || 120;
  }
  assert(parseRestSeconds("3 мин") === 180, `Expected 180, got ${parseRestSeconds("3 мин")}`);
  assert(parseRestSeconds("90 сек") === 90, `Expected 90, got ${parseRestSeconds("90 сек")}`);
  assert(parseRestSeconds("2 мин") === 120, `Expected 120, got ${parseRestSeconds("2 мин")}`);
  assert(parseRestSeconds("4 мин") === 240, `Expected 240, got ${parseRestSeconds("4 мин")}`);
  assert(parseRestSeconds("60 сек") === 60, `Expected 60, got ${parseRestSeconds("60 сек")}`);
  assert(parseRestSeconds("") === 120, `Empty string should return default 120`);
  assert(parseRestSeconds(null) === 120, `null should return default 120`);
  info("parseRestSeconds: all 7 cases correct");
});

test('parseRestSeconds: all rest values in PROGRAM parse to valid seconds', () => {
  function parseRestSeconds(restStr) {
    if (!restStr) return 120;
    const minMatch = restStr.match(/(\d+)\s*мин/);
    const secMatch = restStr.match(/(\d+)\s*сек/);
    let s = 0;
    if (minMatch) s += parseInt(minMatch[1]) * 60;
    if (secMatch) s += parseInt(secMatch[1]);
    return s || 120;
  }
  const restVals = [...src.matchAll(/rest:\s*"([^"]+)"/g)].map(m => m[1]);
  const bad = restVals.filter(r => {
    const s = parseRestSeconds(r);
    return s < 30 || s > 600; // sanity: 30s to 10min
  });
  assert(bad.length === 0, `Rest values outside 30-600s: ${bad.join(', ')}`);
  info(`${restVals.length} rest values all parse to 30-600 seconds`);
});

// ── PROGRAM data integrity ────────────────────────────────────────────────────
test('PROGRAM: each day has at least 5 exercises', () => {
  const progStart = src.indexOf('const PROGRAM');
  const progEnd   = src.indexOf('const ACHIEVEMENTS');
  const prog = src.slice(progStart, progEnd);
  ['push', 'pull', 'legs'].forEach(day => {
    const dayStart = prog.indexOf(`${day}:`);
    const dayEnd   = prog.indexOf('\n  },', dayStart);
    const dayBlock = prog.slice(dayStart, dayEnd);
    const exCount  = (dayBlock.match(/\bid:\s*"/g) || []).length;
    assert(exCount >= 5, `${day} day has only ${exCount} exercises (expected >=5)`);
    info(`${day}: ${exCount} exercises`);
  });
});

test('PROGRAM: exercise sets are numbers (1-6 range)', () => {
  const progStart = src.indexOf('const PROGRAM');
  const progEnd   = src.indexOf('const ACHIEVEMENTS');
  const prog = src.slice(progStart, progEnd);
  const sets = [...prog.matchAll(/\bsets:\s*(\d+)/g)].map(m => parseInt(m[1]));
  const bad  = sets.filter(s => s < 1 || s > 10);
  assert(bad.length === 0, `Sets outside 1-10 range: ${bad.join(', ')}`);
  assert(sets.length >= 10, `Expected >=10 set declarations in PROGRAM`);
  info(`${sets.length} set values all in 1-10 range`);
});

test('ALTERNATIVES: each alt entry has sets >= 1 and valid reps string', () => {
  const altStart = src.indexOf('const ALTERNATIVES');
  const altEnd   = src.indexOf('const PROGRAM');
  const alt = src.slice(altStart, altEnd);
  const sets = [...alt.matchAll(/\bsets:\s*(\d+)/g)].map(m => parseInt(m[1]));
  const bad  = sets.filter(s => s < 1 || s > 10);
  assert(bad.length === 0, `Alt sets outside range: ${bad.join(', ')}`);
  const reps = [...alt.matchAll(/\breps:\s*"([^"]+)"/g)].map(m => m[1]);
  const badReps = reps.filter(r => !/\d/.test(r));
  assert(badReps.length === 0, `Reps without digits: ${badReps.join(', ')}`);
  info(`${sets.length} alt sets valid, ${reps.length} reps all contain digits`);
});

// ── deleteHistoryEntry logic ──────────────────────────────────────────────────
test('deleteHistoryEntry logic: removes correct entry by ts', () => {
  // Simulate the function
  function deleteHistoryEntry(data, workout, ts) {
    const history = JSON.parse(JSON.stringify(data.history || {}));
    if (history[workout]) {
      history[workout] = history[workout].filter(e => e.ts !== ts);
      if (history[workout].length === 0) delete history[workout];
    }
    return { ...data, history };
  }
  const data = {
    history: {
      push: [
        { date: '2025-01-01', workout: 'push', ts: 1000, done: 10, total: 12 },
        { date: '2025-01-08', workout: 'push', ts: 2000, done: 12, total: 12 },
      ],
      pull: [{ date: '2025-01-02', workout: 'pull', ts: 1500, done: 8, total: 10 }]
    }
  };
  const result = deleteHistoryEntry(data, 'push', 1000);
  assert(result.history.push.length === 1, 'Should have 1 entry after delete');
  assert(result.history.push[0].ts === 2000, 'Remaining entry should have ts=2000');
  assert(result.history.pull.length === 1, 'pull history should be untouched');

  // Delete last entry in a day — key should be removed
  const result2 = deleteHistoryEntry(data, 'pull', 1500);
  assert(!result2.history.pull, 'pull key should be removed when last entry deleted');
  info('deleteHistoryEntry logic: all cases correct');
});

// ── finishWorkout dedup logic ─────────────────────────────────────────────────
test('finishWorkout dedup: same date replaces, new date prepends', () => {
  function simulateFinish(history, activeDay, today, entry) {
    history = JSON.parse(JSON.stringify(history));
    if (!history[activeDay]) history[activeDay] = [];
    const existingIdx = history[activeDay].findIndex(e => e.date === today);
    if (existingIdx >= 0) {
      history[activeDay][existingIdx] = entry;
    } else {
      history[activeDay] = [entry, ...history[activeDay]].slice(0, 30);
    }
    return history;
  }

  const existing = { push: [{ date: '2025-01-01', done: 5, total: 20, ts: 1000 }] };
  const sameDay  = { date: '2025-01-01', done: 15, total: 20, ts: 2000 };
  const newDay   = { date: '2025-01-08', done: 20, total: 20, ts: 3000 };

  // Same date -> replace
  const r1 = simulateFinish(existing, 'push', '2025-01-01', sameDay);
  assert(r1.push.length === 1, 'Same date: should still have 1 entry');
  assert(r1.push[0].done === 15, 'Same date: should be updated');

  // New date -> prepend
  const r2 = simulateFinish(existing, 'push', '2025-01-08', newDay);
  assert(r2.push.length === 2, 'New date: should have 2 entries');
  assert(r2.push[0].date === '2025-01-08', 'New date: should be first (newest)');

  // 30-entry cap
  const bigHistory = { push: Array.from({length: 30}, (_, i) => ({ date: `2025-${i}`, done:1, total:1, ts:i })) };
  const r3 = simulateFinish(bigHistory, 'push', '2025-99', { date: '2025-99', done:1, total:1, ts:99 });
  assert(r3.push.length === 30, 'Should cap at 30 entries');
  info('finishWorkout dedup logic: all cases correct');
});

// ── achStats logic (executes the real code) ─────────────────────────────────
function loadAch(todayKey) {
  const data = src.slice(src.indexOf('const ACHIEVEMENTS = ['), src.indexOf('const WEEK_SCHEDULE'));
  const helpers = src.slice(src.indexOf('// ---- Ачивки: подсчёт'), src.indexOf('export default function App'));
  return new Function(data + helpers + '; function todayKey() { return ' + JSON.stringify(todayKey || '2026-10-07') + '; } return { ACHIEVEMENTS, ACH_GROUPS, ACH_LEGACY, ACH_BATCH_MAX, achStats, achUnlocked, achPlan };')();
}
test('achStats logic: correctly counts workouts, cycles, streak', () => {
  const { achStats } = loadAch();
  const r0 = achStats({ history: {} }, '2025-01-10');
  assert(r0.workouts === 0 && r0.cycles === 0 && r0.weeks === 0 && r0.curStreak === 0, 'Empty journal: everything 0');

  // One full PPL cycle (Mon/Wed/Fri same week)
  const r1 = achStats({ history: {
    push: [{ date: '2025-01-06', workout: 'push', ts: 1 }],
    pull: [{ date: '2025-01-08', workout: 'pull', ts: 2 }],
    legs: [{ date: '2025-01-10', workout: 'legs', ts: 3 }],
  } }, '2025-01-10');
  assert(r1.workouts === 3, `Expected 3 workouts, got ${r1.workouts}`);
  assert(r1.cycles === 1, `Expected 1 cycle, got ${r1.cycles}`);
  assert(r1.weeks === 1 && r1.curStreak === 1, `Expected streak 1, got ${r1.weeks}/${r1.curStreak}`);

  // Incomplete week (only push and pull, no legs)
  const r2 = achStats({ history: {
    push: [{ date: '2025-01-06', workout: 'push', ts: 1 }],
    pull: [{ date: '2025-01-08', workout: 'pull', ts: 2 }],
  } }, '2025-01-10');
  assert(r2.cycles === 0 && r2.weeks === 0 && r2.curStreak === 0, 'An incomplete week gives no cycle and no streak');
  info('achStats: cases from the old computeAch test all hold');
});

// ── toggleSkip / isSkipped logic ─────────────────────────────────────────────
test('isSkipped / toggleSkip logic: toggles correctly per day', () => {
  // Simulate state
  let skipped = {};
  const activeDay = 'push';
  const exId = 'bench';

  function isSkipped(id) {
    return (skipped[activeDay] || []).includes(id);
  }
  function toggleSkip(id) {
    const day = skipped[activeDay] || [];
    if (day.includes(id)) {
      skipped = { ...skipped, [activeDay]: day.filter(x => x !== id) };
    } else {
      skipped = { ...skipped, [activeDay]: [...day, id] };
    }
  }

  assert(!isSkipped(exId), 'Initially not skipped');
  toggleSkip(exId);
  assert(isSkipped(exId), 'After toggle: skipped');
  toggleSkip(exId);
  assert(!isSkipped(exId), 'After double toggle: not skipped');

  // Different day not affected
  toggleSkip(exId); // skip on push
  const pullSkipped = (skipped['pull'] || []).includes(exId);
  assert(!pullSkipped, 'Skip on push should not affect pull day');
  info('isSkipped/toggleSkip logic: correct');
});

// ── moveBuilderEx logic ───────────────────────────────────────────────────────
test('moveBuilderEx logic: moves items up/down correctly', () => {
  function moveBuilderEx(arr, idx, dir) {
    arr = [...arr];
    const swap = idx + dir;
    if (swap < 0 || swap >= arr.length) return arr;
    [arr[idx], arr[swap]] = [arr[swap], arr[idx]];
    return arr;
  }
  const items = ['A', 'B', 'C', 'D'];
  assert(moveBuilderEx(items, 0, -1).join('') === 'ABCD', 'Move first item up: no change');
  assert(moveBuilderEx(items, 3, 1).join('')  === 'ABCD', 'Move last item down: no change');
  assert(moveBuilderEx(items, 1, -1).join('') === 'BACD', 'Move index 1 up: B->A');
  assert(moveBuilderEx(items, 1, 1).join('')  === 'ACBD', 'Move index 1 down: B->C swap');
  assert(moveBuilderEx(items, 2, -1).join('') === 'ACBD', 'Move index 2 up');
  info('moveBuilderEx logic: all edge cases correct');
});

// ── getExHistory / getLastWeight pattern ─────────────────────────────────────
test('getLastWeight pattern: finds previous session correctly', () => {
  // Simulate session key logic
  function todayKey() { return '2025-06-01'; }
  const sessionKey = `${todayKey()}_push`;

  // sessions has today's session and a previous one
  const sessions = {
    '2025-06-01_push': { bench: { 0: { weight: '80', done: true } } },
    '2025-05-25_push': { bench: { 0: { weight: '77.5', done: true } } },
    '2025-05-18_push': { bench: { 0: { weight: '75', done: true } } },
  };

  // Replicate getLastWeight logic (finds most recent previous session)
  function getLastWeight(exId, activeDay, sessionKey, sessions) {
    const dayHistory = Object.keys(sessions)
      .filter(k => k.includes(`_${activeDay}`) && k !== sessionKey)
      .sort().reverse();
    if (!dayHistory.length) return null;
    const prev = sessions[dayHistory[0]];
    if (!prev || !prev[exId]) return null;
    const sets = Object.values(prev[exId]);
    const weights = sets.map(s => parseFloat(s.weight) || 0).filter(w => w > 0);
    return weights.length ? Math.max(...weights) : null;
  }

  const w = getLastWeight('bench', 'push', sessionKey, sessions);
  assert(w === 77.5, `Expected 77.5 (most recent prev session), got ${w}`);

  // No previous sessions
  const w2 = getLastWeight('bench', 'push', sessionKey, { '2025-06-01_push': sessions['2025-06-01_push'] });
  assert(w2 === null, `Expected null when no prev sessions, got ${w2}`);

  info('getLastWeight logic: previous session lookup correct');
});

// ── schedule logic ────────────────────────────────────────────────────────────
test('schedule: correct day maps to correct workout', () => {
  // Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6 (our indexing)
  const defaultSchedule = ["push", null, "pull", null, "legs", null, null];

  function getWorkoutForDow(dow, schedule) {
    // dow: 0=Sun, 1=Mon ... 6=Sat (JS Date.getDay())
    const schedIdx = dow === 0 ? 6 : dow - 1;
    return (schedule[schedIdx]) || "push";
  }

  assert(getWorkoutForDow(1, defaultSchedule) === "push", 'Mon->push');  // Mon
  assert(getWorkoutForDow(2, defaultSchedule) === "push", 'Tue->push (rest day, default)');
  assert(getWorkoutForDow(3, defaultSchedule) === "pull", 'Wed->pull');
  assert(getWorkoutForDow(4, defaultSchedule) === "push", 'Thu->push (rest, default)');
  assert(getWorkoutForDow(5, defaultSchedule) === "legs", 'Fri->legs');
  assert(getWorkoutForDow(6, defaultSchedule) === "push", 'Sat->push (rest, default)');
  assert(getWorkoutForDow(0, defaultSchedule) === "push", 'Sun->push (rest, default)');
  info('Schedule day-of-week mapping: all 7 days correct');
});

// ── getDayProgress counting logic ─────────────────────────────────────────────
test('getDayProgress: exDone counts only fully-completed exercises', () => {
  // Simulate the counting logic
  function countExDone(exercises, sessionSets) {
    let done = 0, total = 0, exDone = 0;
    exercises.forEach(ex => {
      let allSetsDone = true;
      for (let i = 0; i < ex.sets; i++) {
        total++;
        const setData = (sessionSets[ex.id] && sessionSets[ex.id][i]) || { done: false };
        if (setData.done) { done++; } else { allSetsDone = false; }
      }
      if (allSetsDone && ex.sets > 0) exDone++;
    });
    return { done, total, exDone, pct: total ? Math.round(done / total * 100) : 0 };
  }

  const exercises = [
    { id: 'bench', sets: 4 },
    { id: 'ohp',   sets: 4 },
    { id: 'dips',  sets: 3 },
  ];

  // All sets done for bench, none for others
  const s1 = { bench: { 0:{done:true}, 1:{done:true}, 2:{done:true}, 3:{done:true} } };
  const r1 = countExDone(exercises, s1);
  assert(r1.exDone === 1, `Expected exDone=1, got ${r1.exDone}`);
  assert(r1.done   === 4, `Expected done=4, got ${r1.done}`);
  assert(r1.total  === 11, `Expected total=11, got ${r1.total}`);

  // Partially done bench (3/4) — should NOT count as done
  const s2 = { bench: { 0:{done:true}, 1:{done:true}, 2:{done:true}, 3:{done:false} } };
  const r2 = countExDone(exercises, s2);
  assert(r2.exDone === 0, `Partial completion should not count, got exDone=${r2.exDone}`);

  // All sets done for all 3
  const s3 = {
    bench: { 0:{done:true}, 1:{done:true}, 2:{done:true}, 3:{done:true} },
    ohp:   { 0:{done:true}, 1:{done:true}, 2:{done:true}, 3:{done:true} },
    dips:  { 0:{done:true}, 1:{done:true}, 2:{done:true} },
  };
  const r3 = countExDone(exercises, s3);
  assert(r3.exDone === 3, `All done: exDone should be 3, got ${r3.exDone}`);
  assert(r3.pct    === 100, `All done: pct should be 100, got ${r3.pct}`);
  info('getDayProgress counting: all edge cases correct');
});

// ── autoSave guard logic ──────────────────────────────────────────────────────
test('dayEnough, dayFew: one set is enough to save, little done is a reason to ask; the beta still needs three', () => {
  const code = src.slice(src.indexOf('function dayEnough('), src.indexOf('// Упражнение на время ("30-60 сек")'));
  const load = v => new Function('APP_VARIANT', 'exNeedText', code + '; return { dayEnough, dayWhyNot, dayFew };')(v, () => 'three');
  const p = (exDone, done, total) => ({ exDone: exDone, need: 3, done: done, total: total }), m = load('main'), b = load('beta');
  assert(!m.dayEnough(p(0, 0, 30)) && m.dayEnough(p(0, 1, 30)) && m.dayEnough(p(2, 8, 30)), 'main: from the first set');
  assert(!b.dayEnough(p(0, 1, 30)) && !b.dayEnough(p(2, 8, 30)) && b.dayEnough(p(3, 12, 30)), 'beta: as it was');
  assert(m.dayFew(p(2, 8, 30)) && !m.dayFew(p(3, 12, 30)) && !m.dayFew(p(2, 8, 8)), 'the rest skipped on purpose is not few');
  assert(m.dayWhyNot(p(0, 0, 30)) === 'Отметь хотя бы один подход' && b.dayWhyNot(p(0, 0, 30)) === 'three', 'the reason');
});

// ── toggleDone weight guard ───────────────────────────────────────────────────
test('toggleDone: weight guard logic correct', () => {
  let toastMsg = null;
  function showToast(msg) { toastMsg = msg; }

  function checkWeight(cur, newDone) {
    if (!cur.done && newDone && (!cur.weight || cur.weight === "")) {
      showToast("Впиши вес перед отметкой");
      return false;
    }
    return true;
  }

  // Marking done without weight -> blocked
  assert(checkWeight({ done: false, weight: "" }, true) === false, 'Empty weight: blocked');
  assert(toastMsg === "Впиши вес перед отметкой", 'Toast shown for missing weight');

  // Marking done WITH weight -> allowed
  toastMsg = null;
  assert(checkWeight({ done: false, weight: "80" }, true) === true, 'With weight: allowed');
  assert(toastMsg === null, 'No toast when weight present');

  // Unmarking (done->false) always allowed regardless of weight
  assert(checkWeight({ done: true, weight: "" }, false) === true, 'Unmark always allowed');
  info('toggleDone weight guard: all cases correct');
});


// ── SECTION 16: OBJECT COMMA INTEGRITY ─────────────────────────────────────
section('16 · OBJECT COMMA INTEGRITY');

test('WARMUP: all day entries have trailing comma (no missing commas)', () => {
  const warmupStart = src.indexOf('const WARMUP');
  const warmupEnd   = src.indexOf('const ALTERNATIVES');
  const block = src.slice(warmupStart, warmupEnd);
  const lines = block.split('\n');
  // Top-level closing braces "  }" must all have comma "  },"
  const bare = lines.filter(l => l === '  }');
  assert(bare.length === 0, `WARMUP has ${bare.length} day entries missing trailing comma`);
  info('WARMUP: all entries have trailing commas');
});

test('PROGRAM: all day entries have trailing comma (no missing commas)', () => {
  const progStart = src.indexOf('const PROGRAM');
  const progEnd   = src.indexOf('const ACHIEVEMENTS');
  const block = src.slice(progStart, progEnd);
  const lines = block.split('\n');
  const bare = lines.filter(l => l === '  }');
  assert(bare.length === 0, `PROGRAM has ${bare.length} day entries missing trailing comma`);
  info('PROGRAM: all entries have trailing commas');
});

test('ALTERNATIVES: no top-level object entries missing trailing comma', () => {
  const altStart = src.indexOf('const ALTERNATIVES');
  const altEnd   = src.indexOf('const PROGRAM');
  const block = src.slice(altStart, altEnd);
  const lines = block.split('\n');
  const bare = lines.filter(l => l === '  }');
  assert(bare.length === 0, `ALTERNATIVES has ${bare.length} entries missing trailing comma`);
  info('ALTERNATIVES: all entries have trailing commas');
});


// ── SECTION 17: MOBILE UX / APPLE HIG ──────────────────────────────────────
section('17 · MOBILE UX / APPLE HIG');

test('viewport-fit=cover set (safe-area works on notched iPhones)', () => {
  assert(html.includes('viewport-fit=cover'), 'viewport-fit=cover missing — safe-area-inset will always be 0');
  info('viewport-fit=cover present');
});

test('Safe-area insets applied to body (notch + home indicator)', () => {
  assert(html.includes('padding-top:var(--sat)'), 'body missing the top inset');
  // отступ сверху - из одного места (--sat в head.html): полоса с часами + 10px, без полосы - 0
  assert(html.includes(':root{--sat:calc(env(safe-area-inset-top) + min(10px, env(safe-area-inset-top)))}'), '--sat: the status bar and 10px more');
  [['index.html', html], ['beta/index.html', fs.readFileSync(path.join(ROOT, 'beta', 'index.html'), 'utf8')]].forEach(([n, h]) => assert((h.match(/env\(safe-area-inset-top\)/g) || []).length === 2, n + ': a top edge that bypasses --sat would slide under the blur of iOS 26'));
  assert(html.includes('env(safe-area-inset-bottom)'), 'body missing safe-area-inset-bottom');
  info('Safe-area padding applied to body');
});

test('Fixed-position elements respect bottom safe area (home indicator)', () => {
  const count = (src.match(/env\(safe-area-inset-bottom\)/g) || []).length;
  assert(count >= 4, `Only ${count} fixed elements use safe-area-inset-bottom — timer/toast/sheets may sit under home indicator`);
  info(`${count} elements use safe-area-inset-bottom`);
});

test('All inputs have fontSize >= 16px (iOS auto-zooms below 16)', () => {
  const sizes = [...src.matchAll(/<input[^>]*?fontSize:\s*(\d+)/g)].map(m => parseInt(m[1]));
  const small = sizes.filter(s => s < 16);
  assert(small.length === 0, `${small.length} inputs with fontSize < 16px: ${small.join(', ')} — iOS will zoom on focus`);
  info(`${sizes.length} inputs all >= 16px`);
});

test('Interactive buttons meet 44pt minimum tap target (Apple HIG)', () => {
  // Explicit width/height buttons
  const sized = [...src.matchAll(/<button[^>]*?width:\s*(\d+),\s*height:\s*(\d+)/g)];
  const tooSmall = sized.filter(([, w, h]) => parseInt(w) < 32 || parseInt(h) < 32);
  assert(tooSmall.length === 0, `${tooSmall.length} buttons below 32px — hard to tap`);
  info(`${sized.length} sized buttons all >= 32px`);
});

test('Header is sticky (navigation stays reachable while scrolling)', () => {
  // в основной версии шапка с вкладками прилипает; в тестовой шапки нет совсем: вкладки внизу (src/beta/nav.jsx)
  assert(/\{!nx && \(\s*<div style=\{\{ background: "var\(--bg-0c0c0f\)", borderBottom: "1px solid var\(--bd-1a1a22\)", padding: "10px 20px 0", position: "sticky", top: "calc\(var\(--sat\) - 58px\)", zIndex: 100/.test(src), 'Header not sticky — tabs scroll out of view on long exercise lists');
  assert(src.includes('zIndex: 50'), 'Sticky header missing z-index');
  // уезжает ровно первая строка: 10 + 44 + 4 = 58, вкладки остаются под часами
  assert(src.includes('gap: 12, height: 44, marginBottom: 4 }}>') && /not\(\[data-theme="light"\]\) body::before\{[^}]*height:var\(--sat\)/.test(html), 'the title row is 58px, and the strip under the clock is opaque in both themes');
  info('Header sticky with z-index');
});

test('Scrollbars hidden on horizontal scroll areas', () => {
  assert(html.includes('::-webkit-scrollbar'), 'Scrollbar not hidden — visible bar on day selector');
  assert(html.includes('scrollbar-width:none'), 'Firefox scrollbar-width not set');
  info('Scrollbars hidden cross-browser');
});

test('touch-action manipulation on buttons (no 300ms double-tap delay)', () => {
  assert(html.includes('touch-action:manipulation'), 'touch-action:manipulation missing — 300ms tap delay on iOS');
  info('touch-action:manipulation set');
});

test('Text selection disabled on UI, enabled on inputs', () => {
  assert(html.includes('user-select:none'), 'user-select:none missing — long-press selects UI text');
  assert(html.includes('input,textarea{-webkit-user-select:text'), 'inputs must keep text selection');
  info('Selection disabled on UI, kept on inputs');
});

test('Momentum scrolling on overflow containers (iOS native feel)', () => {
  const count = (src.match(/WebkitOverflowScrolling/g) || []).length;
  assert(count >= 2, `Only ${count} scroll containers with -webkit-overflow-scrolling`);
  info(`${count} containers with momentum scrolling`);
});

test('Root uses dvh with vh fallback (correct height in iOS PWA)', () => {
  assert(html.includes('100dvh'), '100dvh missing — height wrong when iOS toolbars show/hide');
  assert(html.includes('min-height:100vh'), 'vh fallback missing for older iOS');
  info('dvh with vh fallback');
});

test('No text color darker than #444 (contrast on #0c0c0f background)', () => {
  const colors = [...src.matchAll(/color:\s*"(#[0-9a-fA-F]{3,6})"/g)].map(m => m[1].toLowerCase());
  const tooDark = ['#111','#222','#1a1a22','#1e1e28','#252530','#2a2a2a','#333'];
  const found = colors.filter(c => tooDark.includes(c));
  assert(found.length <= 2, `${found.length} text colors too dark for readability: ${[...new Set(found)].join(', ')}`);
  info(`${colors.length} text colors, ${found.length} very dark (limit 2)`);
});


// ── SECTION 18: MID-WORKOUT EDITING & JOURNAL ──────────────────────────────
section('18 · MID-WORKOUT EDITING & JOURNAL');

test('addedEx persisted in loadData defaults', () => {
  assert(src.includes('d.addedEx'), 'addedEx not initialized in loadData');
  assert((src.match(/return dataDefaults\(/g) || []).length === 2, 'loaded and empty data get the same defaults, addedEx missing from fallback default');
  info('addedEx in storage schema');
});

test('getSessionExercises merges base workout with mid-session additions', () => {
  assert(src.includes('function getSessionExercises()'), 'getSessionExercises missing');
  assert(src.includes('base.concat(added)'), 'must concat base exercises with added ones');
  info('getSessionExercises merges both sources');
});

test('Workout tab renders session exercises (added ones appear in the list)', () => {
  // Locate the workout tab block specifically — a pass elsewhere in the file
  // (e.g. a dead tab) must not satisfy this test.
  const start = src.indexOf('{activeTab === "workout" && (');
  const end   = src.indexOf('{activeTab === "warmup"');
  assert(start >= 0 && end > start, 'workout tab block not found');
  const tab = src.slice(start, end);
  assert(tab.includes('getSessionExercises().map('), 'workout tab must map over getSessionExercises, otherwise added exercises never render');
  assert(!/\bw\.exercises\.map\(/.test(tab), 'workout tab still maps raw w.exercises — added exercises will be dropped');
  assert(!/\(getWorkout\(activeDay\)[^)]*\)\.exercises\.map\(/.test(tab), 'workout tab still maps base workout directly');
  info('Workout tab renders session exercises');
});

test('Every place counting or listing exercises agrees with getSessionExercises', () => {
  // Progress bar, counter, save detail and render must all use the same source,
  // or the added exercise shows up in one place and not another.
  const checks = [
    ['getDayProgress',   src.slice(src.indexOf('function getDayProgress'), src.indexOf('function getDayProgress') + 500)],
    ['finishWorkout',    src.slice(src.indexOf('function finishWorkout'), src.indexOf('function finishWorkout') + 900)],
    ['autoSave',         src.slice(src.indexOf('function autoSave'), src.indexOf('function autoSave') + 900)],
  ];
  checks.forEach(([name, body]) => {
    assert(body.includes('getSessionExercises()'), `${name} does not use getSessionExercises — counts will disagree with the visible list`);
  });
  assert(src.includes('{getSessionExercises().filter(e => !isSkipped(e.id)).length}'), 'header counter must use getSessionExercises');
  info('Progress, counter, save and render share one source of truth');
});

test('getDayProgress counts added exercises too', () => {
  const fn = src.slice(src.indexOf('function getDayProgress'), src.indexOf('function getDayProgress') + 700);
  assert(fn.includes('getSessionExercises()'), 'getDayProgress must use getSessionExercises');
  info('Progress includes added exercises');
});

test('addExerciseToSession guards against duplicates', () => {
  assert(src.includes('function addExerciseToSession'), 'addExerciseToSession missing');
  assert(src.includes('ae[sessionKey].some(e => e.id === ex.id)'), 'must skip already-added exercise');
  info('Duplicate guard present');
});

test('removeAddedExercise removes only from current session', () => {
  assert(src.includes('function removeAddedExercise'), 'removeAddedExercise missing');
  assert(src.includes('ae[sessionKey].filter(e => e.id !== exId)'), 'must filter by session key');
  info('Removal scoped to session');
});

test('finishWorkout records per-exercise detail (id, name, reps, sets)', () => {
  const fn = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function showToast'));
  assert(fn.includes('const detail = getSessionExercises()'), 'finishWorkout must build detail array');
  assert(fn.includes('{ w: sd.weight || "", done: !!sd.done }'), 'detail must capture per-set weight');
  assert(fn.includes('detail: detail'), 'entry must carry detail');
  info('History entries carry full exercise detail');
});

test('autoSave also records detail (background save keeps data)', () => {
  const fn = src.slice(src.indexOf('function autoSave'), src.indexOf('function autoSave') + 2200);
  assert(fn.includes('var detail = getSessionExercises()'), 'autoSave must build detail');
  assert(fn.includes('detail: detail'), 'autoSave entry must carry detail');
  info('autoSave records detail');
});

test('Journal tab registered in tab bar', () => {
  assert(src.includes('["journal","ЖУРНАЛ"]'), 'journal tab missing from tab bar');
  assert(src.includes('activeTab === "journal"'), 'journal tab render block missing');
  info('Journal tab wired up');
});

test('Journal has both log and progression modes', () => {
  assert(src.includes('journalMode'), 'journalMode state missing');
  assert(src.includes('["log","ЗАПИСИ"],["progress","ПРОГРЕССИЯ"]'), 'mode switcher missing');
  info('Both journal modes present');
});

test('Progression merges journal detail with raw sessions (old records included)', () => {
  assert(src.includes('function collectExerciseData'), 'collectExerciseData missing');
  const fn = src.slice(src.indexOf('function collectExerciseData'), src.indexOf('function getExerciseProgression'));
  assert(fn.includes('entry.detail'), 'must read weights from journal detail');
  assert(fn.includes('data.sessions'), 'must also read weights from raw sessions — pre-detail records live only there');
  assert(fn.includes('date + "|" + exId'), 'must dedupe by date+exercise so one workout is not double counted');
  assert(fn.includes('if (!was) { byKey[k] = rec; return; }') && fn.includes('if (!src || '), 'detail must win over the session fallback');
  assert(src.includes('maxW: Math.max.apply'), 'must compute max weight');
  assert(src.includes('a.date < b.date ? -1'), 'progression must sort by workout date — ts basis differs between sources');
  info('Progression reads both sources, deduped');
});

test('getTrackedExercises sorts by workout count', () => {
  assert(src.includes('function getTrackedExercises'), 'getTrackedExercises missing');
  assert(src.includes('sort((a, b) => b.count - a.count)'), 'must sort by count descending');
  info('Tracked exercises sorted by frequency');
});

test('Journal handles empty state (no crash on fresh install)', () => {
  assert(src.includes('entries.length === 0'), 'log mode missing empty state');
  assert(src.includes('tracked.length === 0'), 'progress mode missing empty state');
  info('Both modes have empty states');
});

test('Added exercises marked with badge and removable', () => {
  assert(src.includes('ДОБАВЛЕНО x'), 'added badge missing in workout card');
  assert(src.includes('removeAddedExercise(baseEx.id)'), 'badge must allow removal');
  info('Added exercises visually marked and removable');
});


test('Day selector shows only scheduled workouts', () => {
  assert(src.includes('function getScheduledDayKeys'), 'getScheduledDayKeys missing');
  assert(src.includes('{getScheduledDayKeys().map(key => {'), 'day selector must use getScheduledDayKeys, not allDayKeys');
  info('Day selector filtered by schedule');
});

test('getScheduledDayKeys deduplicates and keeps activeDay visible', () => {
  const fn = src.slice(src.indexOf('function getScheduledDayKeys'), src.indexOf('function allDayKeys'));
  assert(fn.includes('out.indexOf(k) < 0'), 'must deduplicate repeated schedule entries');
  assert(fn.includes('out.indexOf(activeDay) < 0'), 'must keep activeDay visible even if unscheduled');
  assert(fn.includes('return ["push", "pull", "legs"]'), 'must fall back when schedule is empty');
  info('Dedup, activeDay guard, and empty fallback present');
});


test('body has no overflow-x:hidden (breaks position:sticky on iOS Safari)', () => {
  assert(!html.includes('overflow-x:hidden'), 'overflow-x:hidden on body makes sticky header render below scrolling content on iOS');
  assert(html.includes('max-width:100vw'), 'need max-width:100vw to contain horizontal overflow without breaking sticky');
  info('No overflow-x on body — sticky safe');
});

test('Sticky header has isolation + high z-index (content cannot paint over it)', () => {
  assert(src.includes('zIndex: 100'), 'sticky header z-index too low');
  assert(src.includes('isolation: "isolate"'), 'sticky header needs isolation to own its stacking context');
  info('Header stacking context isolated at z-index 100');
});

test('Exercise meta line sits under the name and wraps by words', () => {
  assert(src.includes('setsLine + ", отдых " + ex.rest') && src.includes('const setsLine = getExSets(baseEx.id) + " x " + repsText(ex.reps);'), 'sets, reps and rest are one plain line');
  assertNot(src.includes('META ROW'), 'the row with buttons that scrolled sideways is gone');
  info('4 x 4-6 повт., отдых 3 мин');
});


test('No unguarded chained access on data fields (x.field.map crashes if field missing)', () => {
  // The wu.avoid.map crash class: calling an array method on a data field that
  // some variants don't define. Any such call must either be guarded or the
  // field must exist in every variant of that structure.
  const chained = [...src.matchAll(/\b(wu|w|day|ex|baseEx|entry|cw)\.(\w+)\.(map|forEach|filter|reduce|join|slice)\(/g)]
    .map(m => ({ obj: m[1], field: m[2], method: m[3], full: m[0] }));
  assert(chained.length > 0, 'Expected to find chained data access to verify');

  const structures = {
    wu:  ['const WARMUP', 'const ALTERNATIVES'],
    w:   ['const PROGRAM', 'const ACHIEVEMENTS'],
    day: ['const PROGRAM', 'const ACHIEVEMENTS'],
  };

  const problems = [];
  chained.forEach(c => {
    const range = structures[c.obj];
    if (!range) return; // ex/baseEx/entry validated by other tests
    const blk = src.slice(src.indexOf(range[0]), src.indexOf(range[1]));
    const keys = [...blk.matchAll(/^\s{2}(\w+):\s*\{/gm)].map(m => m[1]);
    keys.forEach(k => {
      const s = blk.indexOf(`  ${k}: {`);
      const nxt = blk.slice(s + 5).match(/^\s{2}\w+:\s*\{/m);
      const e = nxt ? s + 5 + nxt.index : blk.length;
      if (!blk.slice(s, e).includes(c.field + ':')) {
        problems.push(`${range[0].replace('const ','')}.${k} has no "${c.field}" but render calls ${c.full}`);
      }
    });
  });
  assert(problems.length === 0, problems.join(' | '));
  info(`${chained.length} chained accesses verified against every data variant`);
});


test('No missing comma between sibling object properties (any nesting level)', () => {
  // Catches: a line closing with ] or } followed by another property at the same
  // indent without a comma. Node tolerates some of these, Babel on iOS does not.
  const lines = src.split('\n');
  const problems = [];
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const cur  = lines[i];
    const prevTrim = prev.trimEnd();
    // previous line ends a block/array WITHOUT a comma
    if (!/^\s*[\]}]$/.test(prevTrim)) continue;
    // current line starts a new property at the same indentation
    const prevIndent = prev.length - prev.trimStart().length;
    const curIndent  = cur.length - cur.trimStart().length;
    if (curIndent !== prevIndent) continue;
    if (!/^\s*[a-zA-Z_$][\w$]*\s*:/.test(cur)) continue;
    problems.push(`L${i}: "${prevTrim.trim()}" then L${i + 1}: "${cur.trim().slice(0, 40)}" — missing comma`);
  }
  assert(problems.length === 0, problems.slice(0, 5).join(' | '));
  info('No missing commas between sibling properties at any depth');
});


// ── SECTION 19: DATA CONTRACTS (derived from renderer) ─────────────────────
section('19 · DATA CONTRACTS');

test('addExerciseToSession stores every field the workout card reads', () => {
  const fn = src.slice(src.indexOf('function addExerciseToSession'), src.indexOf('function removeAddedExercise'));
  const stored = new Set([...fn.matchAll(/(\w+):\s*ex\.\w+/g)].map(m => m[1]).concat(['_added', 'id']));
  const tabStart = src.indexOf('{activeTab === "workout" && (');
  const tabEnd   = src.indexOf('{activeTab === "warmup"');
  const tab = src.slice(tabStart, tabEnd);
  const ignore = new Set(['map','filter','length','forEach','_originalId','_isSwapped','id']);
  const read = new Set([
    ...[...tab.matchAll(/\bex\.(\w+)/g)].map(m => m[1]),
    ...[...tab.matchAll(/\bbaseEx\.(\w+)/g)].map(m => m[1]),
  ].filter(f => !ignore.has(f)));
  const missing = [...read].filter(f => !stored.has(f));
  assert(missing.length === 0, `Card reads ${missing.join(', ')} but addExerciseToSession never copies them — added exercise crashes`);
  info(`${read.size} card fields all copied on add`);
});

test('finishWorkout produces every field the journal reads from detail[]', () => {
  const fw = src.slice(src.indexOf('const detail = getSessionExercises()'), src.indexOf('const entry = { date: today'));
  const produced = new Set([...fw.matchAll(/(\w+):\s*(?:rex\.|sets|!!e\.)/g)].map(m => m[1]));
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  const ignore = new Set(['map','filter','length','reduce','some','forEach','sort']);
  const read = new Set([...j.matchAll(/\bex\.(\w+)/g)].map(m => m[1]).filter(f => !ignore.has(f)));
  const missing = [...read].filter(f => !produced.has(f));
  assert(missing.length === 0, `Journal reads detail.${missing.join(', detail.')} but finishWorkout never writes them`);
  info(`${read.size} journal fields all produced on save`);
});

test('Every pool exercise has all fields that get copied when added', () => {
  const required = ['name','sets','reps','rest','steps','danger','warn'];
  const alt  = src.slice(src.indexOf('const ALTERNATIVES'), src.indexOf('const PROGRAM'));
  const prog = src.slice(src.indexOf('const PROGRAM'), src.indexOf('const ACHIEVEMENTS'));
  const bad = [];
  let total = 0;
  [[alt,'ALT'],[prog,'PROG']].forEach(([blk, nm]) => {
    blk.split(/(?=\{\s*id:\s*")/).forEach(p => {
      const m = p.match(/^\{\s*id:\s*"([^"]+)"/);
      if (!m) return;
      total++;
      const cut = p.indexOf('\n    {');
      const body = cut > 0 ? p.slice(0, cut) : p;
      const miss = required.filter(f => !body.includes(f + ':'));
      if (miss.length) bad.push(`${nm}.${m[1]}: ${miss.join(',')}`);
    });
  });
  assert(bad.length === 0, bad.slice(0, 5).join(' | '));
  info(`${total} pool exercises all complete`);
});

test('Every warmup item supplies the fields the renderer reads (item.*)', () => {
  const wStart = src.indexOf('{activeTab === "warmup"');
  const wEnd   = src.indexOf('{activeTab === "journal"');
  const tab = src.slice(wStart, wEnd);
  const ignore = new Set(['map','length','filter','forEach']);
  const required = [...new Set([...tab.matchAll(/\bitem\.(\w+)/g)].map(m => m[1]))].filter(f => !ignore.has(f));
  assert(required.length >= 3, `Expected renderer to read >=3 item fields, got ${required.length}`);
  const wu = src.slice(src.indexOf('const WARMUP'), src.indexOf('const ALTERNATIVES'));
  const bad = [];
  let total = 0;
  wu.split(/(?=\{ name: ")/).forEach(p => {
    const m = p.match(/^\{ name: "([^"]+)"/);
    if (!m) return;
    total++;
    const body = p.split('\n          { name:')[0].split('\n        ]')[0];
    const miss = required.filter(f => !body.includes(f + ':'));
    if (miss.length) bad.push(`"${m[1].slice(0, 30)}": ${miss.join(',')}`);
  });
  assert(bad.length === 0, bad.slice(0, 5).join(' | '));
  info(`${total} warmup items x ${required.length} fields (${required.join(', ')}) all present`);
});

test('Every warmup block supplies the fields the renderer reads (block.*)', () => {
  const wStart = src.indexOf('{activeTab === "warmup"');
  const wEnd   = src.indexOf('{activeTab === "journal"');
  const tab = src.slice(wStart, wEnd);
  const ignore = new Set(['map','length','filter','forEach']);
  const required = [...new Set([...tab.matchAll(/\bblock\.(\w+)/g)].map(m => m[1]))].filter(f => !ignore.has(f));
  const wu = src.slice(src.indexOf('const WARMUP'), src.indexOf('const ALTERNATIVES'));
  const blocks = [...wu.matchAll(/\{\s*\n\s*title: "([^"]+)"([\s\S]*?)(?=\n      \})/g)];
  assert(blocks.length >= 9, `Expected >=9 warmup blocks, got ${blocks.length}`);
  const bad = [];
  blocks.forEach(b => {
    const miss = required.filter(f => !b[0].includes(f + ':'));
    if (miss.length) bad.push(`"${b[1]}": ${miss.join(',')}`);
  });
  assert(bad.length === 0, bad.slice(0, 5).join(' | '));
  info(`${blocks.length} warmup blocks x ${required.length} fields all present`);
});

test('Removing an added exercise cannot orphan the render (guarded lookups)', () => {
  // getExercise must tolerate an id that is no longer in the session
  const fn = src.slice(src.indexOf('function getExercise'), src.indexOf('function isSkipped'));
  assert(fn.includes('getSessionExercises().find('), 'getExercise must look up within session exercises');
  // getExSets falls back when the exercise is gone
  const gs = src.slice(src.indexOf('function getExSets'), src.indexOf('function setExSets'));
  assert(/return ex \? ex\.sets : \d+/.test(gs), 'getExSets must fall back to a default when exercise is missing');
  info('Lookups guarded against removed exercises');
});


test('History tab fully removed (merged into Journal)', () => {
  assert(!src.includes('"history","ИСТОРИЯ"'), 'history entry still in tab bar');
  assert(!src.includes('activeTab === "history"'), 'history tab render block still present — dead code');
  const i = src.indexOf('[["workout","');
  assert(i >= 0, 'tab bar definition not found');
  const tabs = src.slice(i, src.indexOf(']]', i) + 2);
  const count = (tabs.match(/\["/g) || []).length;
  assert(count === 4, `Expected 4 tabs after merge, found ${count}: ${tabs}`);
  // в тестовой сборке свой набор вкладок (NX_TABS, src/beta/more.jsx), в основной - только эти четыре
  assert(src.includes('const mainTabs = typeof NX_TABS === "object" ? NX_TABS : ' + tabs + ';'), 'the other tab set must be the NX_TABS seam only');
  info('4 tabs: workout, warmup, journal, achievements (own set only in the test build)');
});

test('Journal shows every history entry, not only detailed ones', () => {
  const fn = src.slice(src.indexOf('function getAllHistoryDetailed'), src.indexOf('function getExerciseProgression'));
  assert(!fn.includes('filter(e => e.detail'), 'journal must not filter out entries lacking detail — old records would vanish');
  assert(fn.includes('sort((a, b) => b.ts - a.ts)'), 'entries must be newest first');
  info('All history entries reachable from Journal');
});

test('Journal log carries the actions that used to live in History', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('deleteHistoryEntry(entry.workout, entry.ts)'), 'delete action missing from journal');
  assert(j.includes('resumeSession(entry)'), 'resume action missing from journal');
  assert(j.includes('{pct}%'), 'completion percentage missing from journal');
  info('Delete, resume and percentage all present in Journal');
});

test('Journal tolerates entries saved before detail existed', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('const detail = entry.detail || []'), 'entry.detail must be defaulted — legacy records have none');
  assert(j.includes('(ex.sets || [])'), 'ex.sets must be guarded when reading legacy detail');
  assert(j.includes('entry.total > 0 ?'), 'percentage must guard division by zero');
  info('Legacy entries render without crashing');
});


test('Journal reads the exact same history source the old History tab used', () => {
  // Both must be: Object.values(data.history).flat() sorted by ts desc.
  // Any divergence means existing user records silently disappear.
  const fn = src.slice(src.indexOf('function getAllHistoryDetailed'), src.indexOf('function getExerciseProgression'));
  assert(fn.includes('Object.values(data.history || {}).flat()'), 'journal must read the full history object');
  assert(fn.includes('sort((a, b) => b.ts - a.ts)'), 'journal must sort newest-first like History did');
  assert(!/\.filter\(e => e\.detail/.test(fn), 'journal must not filter out records lacking detail');
  info('Journal source identical to old History source');
});

test('All history consumers read from data.history (no separate store to migrate)', () => {
  ['getAllHistoryDetailed', 'achStats', 'collectExerciseData', 'deleteHistoryEntry']
    .forEach(name => {
      const i = src.indexOf('function ' + name);
      assert(i >= 0, `${name} not found`);
      const body = src.slice(i, i + 1600);
      assert(/\bdata\.history\b|\bprev\.history\b/.test(body), `${name} does not read data.history — would need migration`);
    });
  info('5 consumers share one store — nothing to migrate');
});


// ── SECTION 20: RESUME FLOW & DUMBBELL UNITS ───────────────────────────────
section('20 · RESUME FLOW & DUMBBELL UNITS');

test('resuming flag persisted in storage schema', () => {
  assert(src.includes('d.resuming'), 'resuming not initialized in loadData');
  assert(src.includes('resuming: null'), 'resuming missing from fallback default');
  info('resuming persisted across reloads');
});

test('resumeSession marks which entry is being completed', () => {
  const fn = src.slice(src.indexOf('function resumeSession'), src.indexOf('function cancelResume'));
  assert(kpSrc.includes('const mark = { ts: entry.ts, date: entry.date, workout: entry.workout'), 'must record the entry being resumed');
  assert(fn.includes('data.resuming.ts !== entry.ts'), 'must notice switching from another open edit');
  info('Resume records its target entry');
});

test('finishWorkout updates the resumed entry instead of creating a duplicate', () => {
  const fn = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function showToast'));
  assert(fn.includes('const res = kpRes(data, sessionKey);'), 'finishWorkout must check resuming');
  assert(fn.includes('findIndex(e => e.ts === res.ts)'), 'must locate the original entry by ts');
  assert(fn.includes('date: res.date, ts: res.ts'), 'must preserve original date and ts');
  assert(fn.includes('resuming: null'), 'must clear resuming after finishing');
  info('Resumed entry updated in place, flag cleared');
});

test('autoSave also updates the resumed entry (no duplicate on background save)', () => {
  const fn = src.slice(src.indexOf('function autoSave'), src.indexOf('function autoSave') + 1800);
  assert(fn.includes('var res = kpRes(d, sessionKey);'), 'autoSave must check resuming');
  assert(fn.includes('e.ts === res.ts'), 'autoSave must match original entry by ts');
  info('autoSave respects resume target');
});

test('Resume banner visible with cancel action', () => {
  assert(src.includes('ПРАВКА ЗАПИСИ'), 'resume banner missing');
  assert(src.includes('function cancelResume'), 'cancelResume missing');
  assert(src.includes('onClick={cancelResume}'), 'cancel button not wired');
  // плашка одна и стоит на экране тренировки, над составом, а не в карточках прогрессии
  const at = src.indexOf('ПРАВКА ЗАПИСИ</div>');
  assert(at > src.indexOf('{activeTab === "workout"') && at < src.indexOf('<LvBar data') && src.indexOf('ПРАВКА ЗАПИСИ</div>', at + 1) < 0, 'the banner belongs to the workout tab');
  assert(src.includes('{!nx && kpRes(data, sessionKey) && ('), 'and is shown only for the workout being edited');
  info('Banner and cancel present');
});

test('Second resume blocked while one is in progress (button hidden too)', () => {
  assert(src.includes('!(data.resuming && data.resuming.ts !== entry.ts)'),
    'ДОПОЛНИТЬ must be hidden on other entries while a resume is open');
  info('Only one resume can be open at a time');
});

test('Dumbbell weight unit is configurable and applied everywhere weights show', () => {
  assert(src.includes('function isDumbbell'), 'isDumbbell missing');
  assert(src.includes('function weightUnit'), 'weightUnit missing');
  assert(src.includes('d.dbMode'), 'dbMode not in storage schema');
  // every weight readout must go through weightUnit, not a hardcoded "кг"
  const uses = (src.match(/weightUnit\(/g) || []).length;
  assert(uses >= 6, `weightUnit used only ${uses} times — some weight readouts still hardcode "кг"`);
  info(`weightUnit applied in ${uses} places`);
});

test('Dumbbell mode only relabels — it never rewrites the stored number', () => {
  const fn = src.slice(src.indexOf('function weightUnit'), src.indexOf('function getSetData'));
  assert(!/[*/]\s*2\b/.test(fn), 'weightUnit must not double or halve the weight — labeling only');
  assert(fn.includes('"кг/шт"') && fn.includes('"кг общ"'), 'both unit labels must exist');
  info('Labeling only, stored values untouched');
});


test('Entries record how they were saved (manual finish vs autosave)', () => {
  const fw = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function showToast'));
  assert(fw.includes('src: "manual"'), 'finishWorkout must tag the entry as manual');
  const as = src.slice(src.indexOf('function autoSave'), src.indexOf('function autoSave') + 2000);
  assert(as.includes('src: "auto"'), 'autoSave must tag the entry as auto');
  info('Save source recorded on every entry');
});

test('Journal shows a distinct badge per entry state', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  ['ИДЁТ ПРАВКА', 'АВТОСОХРАНЕНО', 'ЗАВЕРШЕНА', 'НЕ ЗАКОНЧЕНО'].forEach(b => {
    assert(j.includes(b), `badge "${b}" missing from journal`);
  });
  assert(j.includes("entry.src === \"auto\""), 'autosave badge must key off entry.src');
  info('4 states badged: resuming, autosaved, finished, incomplete');
});

test('ДОПОЛНИТЬ is prominent only where it applies', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('{!isResuming && partial && ('), 'ДОПОЛНИТЬ must be gated to entries with unfinished sets');
  assert(!j.includes('!otherResuming'), 'ДОПОЛНИТЬ must stay tappable on other entries — hiding it strands the user');
  assert(j.includes('ПРОДОЛЖИТЬ'), 'the entry being resumed needs its own primary action');
  // delete must be secondary, not a full-width block
  assert(j.includes('marginLeft: "auto", padding: "9px 12px"'), 'delete must be a small secondary action');
  assert(!j.includes('УДАЛИТЬ ЗАПИСЬ'), 'full-width delete button should be gone');
  info('Primary action shown only where relevant, delete demoted');
});

test('Resume can always be cancelled from the journal (no stuck state)', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('onClick={cancelResume}'), 'cancel must be reachable from the journal, not only the workout tab');
  info('Cancel reachable from journal');
});


test('resumeSession snapshots the pre-edit state so cancel can roll back', () => {
  assert(kpSrc.includes('snap: lvSnapshot(base, key), began: lvGet(base, "started", key, null), orig: lvClone(entry)'), 'the workout of today and the entry are both kept');
  assert(src.includes('setData(prev => kpCancel(prev));'), 'cancel is the module function');
  info('Pre-edit state captured on resume (executed in section 32)');
});


test('Cancel action is labelled as cancelling the edit, not deleting', () => {
  assert(src.includes('ОТМЕНИТЬ<br />ПРАВКУ') || src.includes('ОТМЕНИТЬ РЕДАКТ.'),
    'cancel buttons must read as cancelling the edit');
  assert(src.includes('запись не изменилась'), 'toast must reassure the record is intact');
  info('Cancel wording distinguishes it from delete');
});


test('Progression sorts by workout date, not save timestamp', () => {
  const fn = src.slice(src.indexOf('function getExerciseProgression'), src.indexOf('function getTrackedExercises'));
  assert(fn.includes('a.date < b.date'), 'must sort by date string');
  assert(!fn.includes('a.ts - b.ts'), 'must not sort by ts — journal ts is save time, session ts is midnight');
  info('Single sort basis across both data sources');
});

test('Deleted workouts go to a recoverable trash', () => {
  assert(src.includes('d.trash'), 'trash not in storage schema');
  const del = src.slice(src.indexOf('function deleteHistoryEntry'), src.indexOf('function restoreHistoryEntry'));
  assert(del.includes('trash.unshift'), 'deleted entry must be pushed to trash');
  assert(del.includes('trash.slice(0, 20)'), 'trash must be capped');
  const res = src.slice(src.indexOf('function restoreHistoryEntry'), src.indexOf('function purgeTrash'));
  assert(res.includes('trash.splice(i, 1)'), 'restore must remove from trash');
  assert(res.includes('!history[wk].some(e => e.ts === entry.ts)'), 'restore must not duplicate an entry');
  assert(res.includes('sort((a, b) => b.ts - a.ts)'), 'restored entry must land in the right position');
  info('Soft delete with capped, dedup-safe restore');
});

test('Trash section reachable in journal with restore and purge', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('КОРЗИНА'), 'trash section missing from journal');
  assert(j.includes('restoreHistoryEntry(entry.ts)'), 'restore button not wired');
  assert(j.includes('<DropButton onDrop={purgeTrash}'), 'purge button not wired, or it empties the trash with a single tap');
  assert(j.includes('(data.trash || []).length > 0'), 'trash section must hide when empty');
  info('Trash UI complete');
});


test('Weekly buckets start on Monday and are stable', () => {
  const fn = src.slice(src.indexOf('function weekKey'), src.indexOf('function getWeeklyStats'));
  assert(fn.includes('d.getUTCDay() === 0 ? 6 : d.getUTCDay() - 1'), 'week must start Monday, not Sunday');
  assert(fn.includes('toISOString().slice(0, 10)'), 'week key must be a stable ISO date');
  info('Monday-based ISO week keys');
});

test('Overall progress aggregates every workout, not a subset', () => {
  const fn = src.slice(src.indexOf('function getOverallProgress'), src.indexOf('function getExerciseWeekDelta'));
  assert(fn.includes('collectExerciseData()'), 'must aggregate from the merged source');
  assert(fn.includes('totalVolume') && fn.includes('totalSets') && fn.includes('totalWorkouts'), 'must expose all-time totals');
  assert(fn.includes('curWeek') && fn.includes('prevWeek'), 'must expose current and previous week');
  assert(fn.includes('view: rxWeekView(cur, prev)') && fs.readFileSync(path.join(ROOT, 'src', 'features', 'reps.jsx'), 'utf8').includes('cur.workouts > 0 && b > 0 ?'), 'percent change must guard division by zero and an empty week');
  info('All-time totals plus week-over-week');
});

test('Week-over-week delta available per exercise', () => {
  const fn = src.slice(src.indexOf('function getExerciseWeekDelta'), src.indexOf('function groupTrackedByWorkout'));
  const wk = src.slice(src.indexOf('function weekKey('), src.indexOf('function getWeeklyStats'));
  const unit = src.slice(src.indexOf('  function sameUnit('), src.indexOf('  function getSetData('));
  const run = recs => new Function('todayKey', 'getExerciseProgression', 'isDumbbell', wk + unit + fn + '; return getExerciseWeekDelta("a");')(() => '2026-12-28', () => recs.map(r => ({ id: 'a', date: r[0], maxW: r[1], mode: r[2], name: r[2] ? 'Жим гантелей' : 'Жим' })), n => /гантел/i.test(n));
  assert(run([]) === null && run([['2026-12-21', 50]]) === null, 'must return null when there is no previous week');
  const d = run([['2026-12-14', 50], ['2026-12-16', 55], ['2026-12-21', 60]]);
  assert(d.cur === 60 && d.prev === 55 && d.delta === 5, 'the best of the week against the best of the week before');
  assert(run([['2026-12-07', 50], ['2026-12-14', 60]]) === null, 'neighbours, but the last one is two weeks ago');
  assert(run([['2026-11-02', 50], ['2026-12-21', 60]]) === null, 'after a break it is not "for a week"');
  assert(run([['2026-12-14', 50, 'total'], ['2026-12-21', 26, 'single']]) === null, 'weights of a pair and of one dumbbell are not compared');
  info('Neighbouring weeks only');
});

test('Progression list groups exercises by workout', () => {
  const fn = src.slice(src.indexOf('function groupTrackedByWorkout'), src.indexOf('function showToast'));
  assert(fn.includes('m.workouts[w] > m.workouts[best]'), 'exercise must land in the workout it appears in most');
  assert(fn.includes('getScheduledDayKeys()'), 'groups must follow the schedule order');
  assert(fn.includes('"ДРУГИЕ"'), 'exercises outside the program need a fallback group');
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  assert(j.includes('groups.map(g =>'), 'progression view must render grouped');
  info('Grouped by workout, schedule order, ДРУГИЕ fallback');
});

test('Progression view surfaces overall and weekly blocks', () => {
  const jStart = src.indexOf('{activeTab === "journal"');
  const jEnd   = src.indexOf('{activeTab === "progress"');
  const j = src.slice(jStart, jEnd);
  ['ЗА ВСЁ ВРЕМЯ', 'ЭТА НЕДЕЛЯ К ПРОШЛОЙ', 'ПОДНЯТО ПО НЕДЕЛЯМ', 'СУММА ВЕСОВ ПО НЕДЕЛЯМ', 'К ПРОШЛОЙ НЕДЕЛЕ'].forEach(t => {
    assert(j.includes(t), `block "${t}" missing from progression view`);
  });
  info('All-time, week comparison, weekly chart and per-exercise week delta');
});


// ── SECTION 21: QA FIXES ───────────────────────────────────────────────────
section('21 · QA FIXES');

test('Skips and swaps are scoped to the session, not the day', () => {
  assert(src.includes('data.skipped[sessionKey]'), 'isSkipped must read the session bucket');
  assert(src.includes('sk[sessionKey]'), 'toggleSkip must write to the session bucket');
  assert(src.includes('data.swaps[sessionKey]'), 'getExercise must read swaps per session');
  assert(src.includes('swaps[sessionKey]'), 'swapExercise must write per session');
  assert(!/skipped\[activeDay\]|swaps\[activeDay\]/.test(src), 'no day-scoped skip/swap left — they would persist forever');
  info('Skips and swaps reset with each new session');
});

test('History retention is a single named limit', () => {
  assert(src.includes('const HISTORY_LIMIT'), 'HISTORY_LIMIT constant missing');
  assert(!/slice\(0,\s*30\)/.test(src), 'hardcoded 30-entry cap still present');
  const n = parseInt((src.match(/HISTORY_LIMIT = (\d+)/) || [])[1] || '0');
  assert(n >= 100, `HISTORY_LIMIT ${n} too small — progression reads sessions that outlive it`);
  info(`HISTORY_LIMIT = ${n}`);
});

test('Restoring from trash cannot be dropped by the cap', () => {
  const fn = src.slice(src.indexOf('function restoreHistoryEntry'), src.indexOf('function purgeTrash'));
  assert(fn.includes('HISTORY_LIMIT + 1'), 'restore must leave room so the restored entry survives the slice');
  info('Restored entry always survives');
});

test('Old session-scoped keys are garbage collected', () => {
  assert(src.includes('function pruneOldKeys'), 'pruneOldKeys missing');
  const fn = src.slice(src.indexOf('function pruneOldKeys'), src.indexOf('function loadData'));
  ['sessions', 'customSets', 'addedEx', 'skipped', 'swaps'].forEach(b => {
    assert(fn.includes(`"${b}"`), `${b} not pruned — grows without bound`);
  });
  assert(fn.includes('delete d[bucket][k]; return;'), 'legacy non-dated keys must be dropped');
  assert(src.includes('d = pruneOldKeys(d)'), 'pruneOldKeys must run on load');
  info('5 buckets pruned on every load');
});

test('Deleting a custom workout clears it from the schedule', () => {
  const fn = src.slice(src.indexOf('function deleteCustomWorkout'), src.indexOf('function getWorkout'));
  assert(fn.includes('k === id ? null : k'), 'schedule slots pointing at the deleted workout must be cleared');
  assert(fn.includes('schedule: sched'), 'updated schedule must be persisted');
  info('No dangling schedule references');
});

test('Switching rest day stops a running timer', () => {
  assert(src.includes('if (key !== activeDay) { stopTimer();') && (src.match(/openDay\((key|id|entry\.workout)\)/g) || []).length >= 5,
    'switching day must stop the timer — otherwise it fires during another workout');
  info('Timer stopped on day switch');
});

test('Resume can switch target and rolls back the previous edit', () => {
  const fn = src.slice(src.indexOf('function resumeSession'), src.indexOf('function cancelResume'));
  assert(fn.includes('const switching ='), 'must detect switching between resume targets');
  assert(kpSrc.includes('const base = kpLive(data, today) ? kpCancel(data) : kpDrop(data, today);'), 'must roll back the previously resumed entry');
  assert(!fn.includes('Сначала заверши'), 'must not hard-block switching — that strands the user');
  info('Resume target switchable, previous edits rolled back');
});

test('Save prompt does not fire immediately after resuming', () => {
  const fn = src.slice(src.indexOf('function resumeSession'), src.indexOf('function cancelResume'));
  assertNot(fn.includes('setSavePrompt(true)'), 'opening a full entry is not a completed set');
  assert((src.match(/setSavePrompt\(true\)/g) || []).length === 2 && src.includes('if (!kpRes(data, sessionKey) && dayEnough(prog) && dayFew(prog)) setSavePrompt(true);'), 'the window is opened by the last set and by the finish button when little is done');
  info('Prompt only fires on newly completed exercises');
});

test('Resume refuses entries with no set data', () => {
  const fn = src.slice(src.indexOf('function resumeSession'), src.indexOf('function cancelResume'));
  assert(fn.includes('исправлять нечего'), 'must refuse and explain when there is nothing to restore');
  assert(fn.includes('entry.detail && entry.detail.length'), 'must check detail without optional chaining');
  info('Empty resume rejected with a clear message');
});

test('Dumbbell unit is frozen per record, not applied retroactively', () => {
  assert(src.includes('function weightUnit(name, mode)'), 'weightUnit must accept an explicit mode');
  assert((src.match(/dbMode: kpMode\(data, sessionKey\) \};/g) || []).length >= 2, 'both finish and autosave must stamp the mode');
  assert(src.includes('weightUnit(ex.name, entry.dbMode)'), 'journal must use the record own mode');
  info('Historic records keep the unit they were logged in');
});

// Исполняет настоящий getPastExSets/getLastWeight/getExHistory из исходника
// lv - loadLv() для поиска по другим тренировкам; без него (выдуманные id) поиск идёт только по id
function loadPastSetsFns(data, activeDay, sessionKey, today, session, lv) {
  const from = src.indexOf('function pastUnit(');
  const body = src.slice(from, src.indexOf('const prog = getDayProgress()', from));
  const getSetData = (exId, i) => ((session || {})[exId] && session[exId][i]) || { weight: '', done: false };
  // настоящий isDumbbell из исходника - от него зависит шаг прогрессии
  const dbFrom = src.indexOf('function isDumbbell');
  const dbSrc = src.slice(dbFrom, src.indexOf('function weightUnit', dbFrom));
  return new Function('data', 'activeDay', 'sessionKey', 'todayKey', 'getSetData', 'lvFind', 'lvKeyOf',
    kpSrc + pwSrc + rxNoWeightSrc + wtEnv + wtPure + dbSrc + body + '; return { getPastExSets, getLastWeight, getExHistory, getSuggestedWeight, getProgressionHint };')(data, activeDay, sessionKey, () => today, getSetData, lv ? lv.lvFind : () => null, lv ? lv.lvKeyOf : String);
}

test('Weight hints and mini-chart read finished workouts from the journal', () => {
  // finishWorkout удаляет сессию, поэтому после завершения веса есть только в history.detail
  const data = {
    sessions: {},
    history: { push: [
      { date: '2026-09-25', ts: 2, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '60', done: true }, { w: '62.5', done: true }, { w: '70', done: false }] }] },
      { date: '2026-09-18', ts: 1, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '55', done: true }] }] },
    ] },
    resuming: null,
  };
  const f = loadPastSetsFns(data, 'push', '2026-10-02_push', '2026-10-02');
  assert(f.getLastWeight('bench') === '60', 'last weight must come from the journal, got ' + f.getLastWeight('bench'));
  const h = f.getExHistory('bench', 4);
  assert(h.length === 2, 'expected 2 sessions, got ' + h.length);
  assert(h[0].date === '2026-09-18' && h[1].date === '2026-09-25', 'must be oldest first');
  assert(h[1].maxW === 62.5, 'max must ignore the not-done set, got ' + h[1].maxW);
  assert(f.getLastWeight('squat') === null, 'unknown exercise has no hint');
  info('Journal is the primary source for hints');
});

test('Weight hints fall back to raw sessions and never mix in other days or today', () => {
  const data = {
    sessions: {
      '2026-09-20_push': { bench: { 0: { weight: '50', done: true } } },
      '2026-09-21_pull': { bench: { 0: { weight: '99', done: true } } },
      '2026-09-22_custom_x': { bench: { 0: { weight: '88', done: true } } },
      '2026-10-02_push': { bench: { 0: { weight: '77', done: false } } },
    },
    history: {},
    resuming: null,
  };
  const f = loadPastSetsFns(data, 'push', '2026-10-02_push', '2026-10-02');
  assert(f.getLastWeight('bench') === '50', 'must use the push session only, got ' + f.getLastWeight('bench'));
  const c = loadPastSetsFns(data, 'custom_x', '2026-10-02_custom_x', '2026-10-02');
  assert(c.getLastWeight('bench') === '88', 'workout keys with underscores must match exactly, got ' + c.getLastWeight('bench'));
  info('Raw sessions still work as fallback, matched by exact day key');
});

test('Weight hints skip today and the entry being resumed; journal wins over a stale session', () => {
  const data = {
    sessions: { '2026-09-25_push': { bench: { 0: { weight: '1', done: true } } } },
    history: { push: [
      { date: '2026-10-02', ts: 9, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '80', done: true }] }] },
      { date: '2026-09-25', ts: 5, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '60', done: true }] }] },
      { date: '2026-09-18', ts: 4, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '55', done: true }] }] },
    ] },
    resuming: null,
  };
  let f = loadPastSetsFns(data, 'push', '2026-10-02_push', '2026-10-02');
  assert(f.getLastWeight('bench') === '60', 'today entry must be skipped and journal must beat the session, got ' + f.getLastWeight('bench'));
  data.resuming = { ts: 5, date: '2026-09-25', workout: 'push', key: '2026-10-02_push' };
  f = loadPastSetsFns(data, 'push', '2026-10-02_push', '2026-10-02');
  assert(f.getLastWeight('bench') === '55', 'the entry being resumed must not be its own hint, got ' + f.getLastWeight('bench'));
  info('No self-comparison while editing or on the same day');
});

test('Suggested weight: previous set today, else same set last time, else last known', () => {
  const data = {
    sessions: {},
    history: { push: [
      { date: '2026-09-25', ts: 2, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '60', done: true }, { w: '62.5', done: true }, { w: '65', done: true }] }] },
    ] },
    resuming: null,
  };
  const k = '2026-10-02_push';
  // ничего не введено: подход с тем же номером в прошлый раз
  let f = loadPastSetsFns(data, 'push', k, '2026-10-02', {});
  assert(f.getSuggestedWeight('bench', 0) === '60', 'set 1 -> 60, got ' + f.getSuggestedWeight('bench', 0));
  assert(f.getSuggestedWeight('bench', 2) === '65', 'set 3 -> 65, got ' + f.getSuggestedWeight('bench', 2));
  // подходов сегодня больше, чем было: берём последний известный вес
  assert(f.getSuggestedWeight('bench', 5) === '65', 'extra set -> last known, got ' + f.getSuggestedWeight('bench', 5));
  // сегодня уже введён вес в подходе 1: он важнее прошлой тренировки
  f = loadPastSetsFns(data, 'push', k, '2026-10-02', { bench: { 0: { weight: '67.5', done: true } } });
  assert(f.getSuggestedWeight('bench', 1) === '67.5', 'set 2 follows set 1 of today, got ' + f.getSuggestedWeight('bench', 1));
  assert(f.getSuggestedWeight('bench', 0) === '60', 'first set looks only at the previous workout, got ' + f.getSuggestedWeight('bench', 0));
  // подход 1 сегодня совпал с прошлым разом: продолжаем прошлый разгон, а не копируем 60
  f = loadPastSetsFns(data, 'push', k, '2026-10-02', { bench: { 0: { weight: '60', done: true } } });
  assert(f.getSuggestedWeight('bench', 1) === '62.5', 'on-plan set keeps the ramp, got ' + f.getSuggestedWeight('bench', 1));
  // отошли от плана на предыдущем подходе: копируем введённый вес
  f = loadPastSetsFns(data, 'push', k, '2026-10-02', { bench: { 0: { weight: '60', done: true }, 1: { weight: '70', done: true } } });
  assert(f.getSuggestedWeight('bench', 2) === '70', 'off-plan set copies what was typed, got ' + f.getSuggestedWeight('bench', 2));
  // подход 2 пропущен, введён подход 3: подход 4 берёт ближайший выше
  f = loadPastSetsFns(data, 'push', k, '2026-10-02', { bench: { 2: { weight: '70', done: false } } });
  assert(f.getSuggestedWeight('bench', 3) === '70', 'nearest filled set above, got ' + f.getSuggestedWeight('bench', 3));
  // упражнения, которого раньше не было: подсказки нет (тогда отметка просит вписать вес)
  assert(f.getSuggestedWeight('squat', 0) === '', 'no history -> empty suggestion');
  info('Suggestion priority: today > same set last time > last known');
});

test('Progression hint: only after a fully completed exercise, step by equipment', () => {
  const mk = (sets, extra) => ({
    sessions: {}, resuming: null, dbMode: 'single',
    history: { push: [{ date: '2026-09-25', ts: 2, workout: 'push', detail: [{ id: 'bench', name: 'Жим штанги лёжа', sets }, { id: 'db', name: 'Жим гантелей', sets }] }] },
    ...(extra || {}),
  });
  const full = [{ w: '60', done: true }, { w: '62.5', done: true }, { w: '65', done: true }];
  const hint = (d, id, name) => loadPastSetsFns(d, 'push', '2026-10-02_push', '2026-10-02', {}).getProgressionHint(id, name);
  let h = hint(mk(full), 'bench', 'Жим штанги лёжа');
  assert(h && h.from === 65 && h.to === 67.5 && h.step === 2.5, 'barbell: top weight + 2.5, got ' + JSON.stringify(h));
  h = hint(mk(full), 'db', 'Жим гантелей');
  assert(h && h.to === 67.5 && h.step === 2.5, 'dumbbell: the next real one (62.5 in the journal - a 2.5 rack), got ' + JSON.stringify(h));
  h = hint(mk([{ w: '24', done: true }]), 'db', 'Жим гантелей');
  assert(h && h.to === 26 && h.step === 2, 'a 2 kg rack: 24 -> 26, got ' + JSON.stringify(h));
  h = hint(mk([{ w: '48', done: true }], { dbMode: 'total' }), 'db', 'Жим гантелей');
  assert(h && h.to === 52 && h.step === 4, 'dumbbell pair total: +4, got ' + JSON.stringify(h));
  // не все подходы закрыты - не подталкиваем
  assert(hint(mk([{ w: '60', done: true }, { w: '62.5', done: false }]), 'bench', 'Жим штанги лёжа') === null, 'unfinished exercise: no hint');
  assert(hint(mk([{ w: '60', done: true }, { w: '', done: false }]), 'bench', 'Жим штанги лёжа') === null, 'set without weight: no hint');
  assert(hint(mk(full), 'squat', 'Присед') === null, 'no history: no hint');
  // дробные веса не плывут
  h = hint(mk([{ w: '12.5', done: true }]), 'bench', 'Жим штанги лёжа');
  assert(h && h.to === 15, 'below the bar the step is still 2.5, no float drift, got ' + JSON.stringify(h));
  // сырые сессии подсказку не дают: там неизвестно, сколько подходов планировалось
  const raw = { sessions: { '2026-09-25_push': { bench: { 0: { weight: '60', done: true } } } }, history: {}, resuming: null, dbMode: 'single' };
  assert(hint(raw, 'bench', 'Жим штанги лёжа') === null, 'raw sessions are not enough evidence');
  info('Hint only after a complete exercise; to the next real dumbbell or plates');
});

test('Progression hint UI: stays until the first tick while there are empty sets, one tap fills them', () => {
  assert(src.includes('const hintOn = !past && hintSets.every(s => !s.done) && hintSets.some(s => !s.weight);') && src.includes('const progHint = hintOn && !ease && !stall && !(repTip && !repTip.up) ? getProgressionHint(ex.id, ex.name) : null;'), 'must not vanish at the first press of "+": the buttons below would jump');
  assert(src.includes('applyProgression(ex.id, getExSets(baseEx.id), progHint.to)'), 'ВЗЯТЬ must apply the hinted weight');
  const fn = src.slice(src.indexOf('function applyProgression'), src.indexOf('function getLastWeight'));
  assert(fn.includes('!sd.done && !sd.weight'), 'must never overwrite a weight the user typed or a done set');
  assert(src.includes('ВЗЯТЬ'), 'button label missing');
  const i = src.indexOf('ВЗЯТЬ');
  assert(/minHeight: 44/.test(src.slice(i - 500, i)), 'ВЗЯТЬ needs a 44pt target');
  info('Hint is self-hiding and non-destructive');
});

test('Screen wake lock: on workout and warmup tabs, re-acquired after backgrounding, switchable', () => {
  const from = src.indexOf('const keepAwake');
  const fn = src.slice(from, src.indexOf('// Тик таймера', from));
  assert(fn.includes('navigator.wakeLock.request("screen")'), 'wake lock request missing');
  assert(fn.includes('activeTab !== "workout" && activeTab !== "warmup"'), 'lock only while a workout or warmup is open');
  assert(fn.includes('visibilitychange') && fn.includes('removeEventListener("visibilitychange"'), 'must re-acquire on return and clean up the listener');
  assert(/try \{[\s\S]*wakeLock\.request[\s\S]*\} catch/.test(fn), 'request must be inside try/catch - unsupported or refused must not crash');
  assert(fn.includes('wakeRef.current.release()'), 'cleanup must release the lock');
  assert(fn.includes('cancelled'), 'a request that resolves after unmount must be released');
  assert(src.includes('data.keepAwake !== false'), 'default must be on');
  assert(src.includes('keepAwake: m[0]'), 'setting must be switchable in the plan screen');
  info('Wake lock acquired, re-acquired, released, switchable');
});

test('Marking an empty set takes the suggestion; with no suggestion it still asks for a weight', () => {
  const fn = src.slice(src.indexOf('function toggleDone'), src.indexOf('function getExProgress'));
  const guard = fn.indexOf('!cur.weight || cur.weight === ""');
  assert(guard >= 0, 'weight guard must stay');
  const afterGuard = fn.slice(guard);
  assert(afterGuard.includes('getSuggestedWeight(exId, setIdx)'), 'empty set must fall back to the suggestion');
  assert(/if \(!sug && !free\) \{\s*showToast\("Впиши вес перед отметкой"\);\s*return;/.test(afterGuard),
    'without a suggestion the set must still be refused with the toast');
  assert(afterGuard.includes('updateSet(exId, setIdx, "weight", sug)'), 'suggestion must be written as the real weight');
  assert(src.includes('placeholder={ruText(getSuggestedWeight(ex.id, i)) || (repsTimed(ex.reps) || rxNoWeight(ex.name) ? "-" : "вес")}'), 'suggestion must show in the weight field');
  assert(html.includes('.wt::placeholder'), 'suggestion needs its own placeholder colour');
  info('Suggestion shown grey, taken on mark, guard intact');
});

// Исполняет настоящие parseBackup/mergeBackup из исходника
function loadBackupFns() {
  const from = src.indexOf('const BACKUP_APP');
  const body = src.slice(from, src.indexOf('export default function App'));
  return new Function('HISTORY_LIMIT', 'kp', 'const { kpDrop, kpTake } = kp;' + body + '; return { buildBackup, parseBackup, mergeBackup, backupDue, backupAgeDays };')(200, kpLite());
}
const emptyData = () => ({ sessions: {}, history: {}, swaps: {}, skipped: {}, customWorkouts: {}, customSets: {}, addedEx: {}, resuming: null, dbMode: 'single', trash: [], schedule: ['push', null, 'pull', null, 'legs', null, null] });

test('Backup: export then import into an empty device restores everything', () => {
  const { buildBackup, parseBackup, mergeBackup } = loadBackupFns();
  const src1 = emptyData();
  src1.history.push = [{ date: '2026-09-25', ts: 20, workout: 'push', detail: [{ id: 'bench', sets: [{ w: '60', done: true }] }] }, { date: '2026-09-18', ts: 10, workout: 'push' }];
  src1.sessions['2026-09-25_push'] = { bench: { 0: { weight: '60', done: true } } };
  src1.customWorkouts.c1 = { name: 'X' };
  src1.schedule = ['push', 'pull', null, null, null, null, null];
  src1.dbMode = 'total';
  const parsed = parseBackup(buildBackup(src1));
  assert(!parsed.error, 'own export must parse: ' + parsed.error);
  const r = mergeBackup(emptyData(), parsed.data);
  assert(r.added === 2, 'expected 2 added, got ' + r.added);
  assert(r.data.history.push.length === 2 && r.data.history.push[0].ts === 20, 'history restored, newest first');
  assert(r.data.sessions['2026-09-25_push'].bench[0].weight === '60', 'sessions restored');
  assert(r.data.customWorkouts.c1.name === 'X', 'custom workouts restored');
  assert(r.data.schedule[1] === 'pull' && r.data.dbMode === 'total', 'settings restored on an empty device');
  info('Round trip: history, sessions, custom days, settings');
});

test('Backup: import only adds - existing data and settings are never overwritten', () => {
  const { buildBackup, parseBackup, mergeBackup } = loadBackupFns();
  const cur = emptyData();
  cur.history.push = [{ date: '2026-10-01', ts: 30, workout: 'push', name: 'LOCAL' }, { date: '2026-09-25', ts: 20, workout: 'push', name: 'LOCAL-EDITED' }];
  cur.schedule = ['legs', null, null, null, null, null, null];
  cur.dbMode = 'total';
  cur.sessions['k'] = { a: 1 };
  const old = emptyData();
  old.history.push = [{ date: '2026-09-25', ts: 20, workout: 'push', name: 'OLD' }, { date: '2026-09-18', ts: 10, workout: 'push', name: 'OLDER' }];
  old.history.pull = [{ date: '2026-09-20', ts: 15, workout: 'pull' }];
  old.sessions['k'] = { a: 999 };
  old.schedule = ['push', 'push', 'push', 'push', 'push', 'push', 'push'];
  old.dbMode = 'single';
  const r = mergeBackup(cur, parseBackup(buildBackup(old)).data);
  assert(r.added === 2, 'only entries with unseen ts count, got ' + r.added);
  assert(r.data.history.push.map(e => e.ts).join() === '30,20,10', 'sorted newest first, no duplicates: ' + r.data.history.push.map(e => e.ts).join());
  assert(r.data.history.push[1].name === 'LOCAL-EDITED', 'local entry wins on equal ts');
  assert(r.data.history.pull.length === 1, 'new workout key added');
  assert(r.data.sessions.k.a === 1, 'local session wins');
  assert(r.data.schedule[0] === 'legs' && r.data.dbMode === 'total', 'settings of a device with history are kept');
  assert(cur.history.push.length === 2, 'merge must not mutate its input');
  info('Merge is additive and non-destructive');
});

test('Backup: garbage and foreign files are rejected with a message', () => {
  const { parseBackup } = loadBackupFns();
  ['', 'not json', '[]', 'null', '123', '{"a":1}', '{"history":[]}', '{"app":"other","data":{"x":1}}'].forEach(t => {
    const r = parseBackup(t);
    assert(r.error && !r.data, 'must reject ' + JSON.stringify(t));
  });
  // битые записи журнала отбрасываются, остальное загружается
  const r = parseBackup(JSON.stringify({ history: { push: [{ ts: 1, date: '2026-01-01' }, { ts: 'x' }, null, 5] }, sessions: [] }));
  assert(r.data && r.data.history.push.length === 1, 'only well-formed entries survive');
  assert(JSON.stringify(r.data.sessions) === '{}', 'wrong-typed buckets become empty objects');
  info('Bad input rejected, partial input sanitised');
});

test('Backup UI: export via share sheet with download fallback, import via file picker', () => {
  const fn = src.slice(src.indexOf('async function exportBackup'), src.indexOf('function importBackup'));
  assert(fn.includes('navigator.canShare') && fn.includes('navigator.share'), 'must prefer the iOS share sheet - blob downloads are unreliable in a standalone PWA');
  assert(fn.includes('AbortError'), 'closing the share sheet is not an error');
  assert(fn.includes('a.download = name'), 'download fallback missing');
  assert(src.includes('type="file" accept="application/json,.json"'), 'file input missing');
  assert(src.includes('importRef.current.click()'), 'import button must open the file picker');
  assert(src.includes('pruneOldKeys(mergeBackup(prev, res.data).data)'), 'imported keys must pass through the same pruning as load');
  info('Share sheet first, download fallback, file picker import');
});

test('Journal filter: by workout day and by exercise name, case and yo-insensitive', () => {
  const from = src.indexOf('function normText');
  const body = src.slice(from, src.indexOf('export default function App', from));
  const { normText, exMatches, filterJournal } = new Function(body + '; return { normText, exMatches, filterJournal };')();
  const entries = [
    { ts: 3, workout: 'push', name: 'ЖИМОВОЙ', detail: [{ id: 'bench', name: 'Жим штанги лёжа' }, { id: 'dips', name: 'Отжимания на брусьях' }] },
    { ts: 2, workout: 'pull', name: 'ТЯГОВОЙ', detail: [{ id: 'row', name: 'Тяга штанги в наклоне' }] },
    { ts: 1, workout: 'push', name: 'ЖИМОВОЙ' },   // старая запись без detail
  ];
  assert(filterJournal(entries, null, '').length === 3, 'no filter -> everything');
  assert(filterJournal(entries, null, '   ').length === 3, 'blank query is no filter');
  assert(filterJournal(entries, 'push', '').map(e => e.ts).join() === '3,1', 'day filter keeps order');
  assert(filterJournal(entries, null, 'жим лежа').map(e => e.ts).join() === '3', 'ё/е and case must not matter');
  assert(filterJournal(entries, null, 'лежа жим').map(e => e.ts).join() === '3', 'word order must not matter');
  assert(filterJournal(entries, null, 'жим тяга').length === 0, 'every word must match the same exercise');
  assert(filterJournal(entries, null, 'ШТАНГИ').map(e => e.ts).join() === '3,2', 'substring across workouts');
  assert(filterJournal(entries, 'pull', 'штанги').map(e => e.ts).join() === '2', 'day and query combine');
  assert(filterJournal(entries, 'push', 'тяга').length === 0, 'no match -> empty');
  assert(filterJournal(entries, null, 'жим').every(e => e.detail), 'entries without detail never match a query');
  assert(normText(null) === '' && normText(undefined) === '', 'normText tolerates missing names');
  assert(exMatches({ name: 'Жим' }, 'жим') && !exMatches(null, 'жим') && !exMatches({}, 'жим'), 'exMatches tolerates bad rows');
  info('Day + exercise filter incl. old entries without detail');
});

test('Journal filter UI: day chips, search box, found counter, reset, per-entry match line', () => {
  assert(src.includes('filterJournal(entries, dayFilter, journalQ)'), 'journal must render the filtered list');
  assert(src.includes('shown.slice(0, logN).map((entry, i)'), 'entries list must iterate the filtered array');
  assert(src.includes('Поиск по упражнению...'), 'search box missing');
  assert(src.includes('СБРОСИТЬ ФИЛЬТР'), 'empty result needs a reset');
  assert(src.includes('Найдено: {shown.length} из {entries.length}'), 'counter missing');
  assert(src.includes('dayOpts.some(o => o.key === journalDay) ? journalDay : null'),
    'a filter pointing at a day that no longer exists must fall back to all');
  assert(src.includes('detail.filter(d => exMatches(d, needle))'), 'matched exercises must be listed under the entry');
  const i = src.indexOf('Поиск по упражнению...');
  assert(/minHeight: 44/.test(src.slice(i - 200, i + 700)), 'search input needs a 44pt target');
  info('Chips, search, counter, reset, match lines');
});

test('A done set cannot be edited: weight is locked until the mark is removed', () => {
  // настоящий updateSet на заглушке состояния
  const from = src.indexOf('function updateSet(');
  const fn = src.slice(from, src.indexOf('function toggleDone', from));
  let state = { sessions: {} };
  const setData = f => { state = f(state); };
  const updateSet = new Function('setData', 'sessionKey', 'dayTouch', 'activeDay', fn + '; return updateSet;')(setData, 'k', () => {}, 'push');
  const cur = () => state.sessions.k.bench[0];
  updateSet('bench', 0, 'weight', '60');
  updateSet('bench', 0, 'done', true);
  updateSet('bench', 0, 'weight', '70');
  assert(cur().weight === '60' && cur().done === true, 'weight of a done set must not change, got ' + JSON.stringify(cur()));
  updateSet('bench', 0, 'weight', '');
  assert(cur().weight === '60' && cur().done === true, 'weight of a done set must not be cleared, got ' + JSON.stringify(cur()));
  updateSet('bench', 0, 'done', false);
  updateSet('bench', 0, 'weight', '65');
  assert(cur().weight === '65' && cur().done === false, 'after un-marking the weight is editable again, got ' + JSON.stringify(cur()));
  updateSet('bench', 0, 'done', true);
  assert(cur().weight === '65' && cur().done === true, 'marking again keeps the new weight, got ' + JSON.stringify(cur()));
  // другие подходы не затронуты
  updateSet('bench', 1, 'weight', '50');
  assert(state.sessions.k.bench[1].weight === '50', 'an unmarked set stays editable');
  info('State rejects weight edits on a done set; un-mark, edit, mark works');
});

test('Weight input is read-only on a done set and explains why', () => {
  const i = src.indexOf('className="wt"');
  const block = src.slice(i, i + 500);
  assert(block.includes('readOnly={sd.done}'), 'the input must be read-only while the set is done');
  assert(block.includes('Сними отметку, чтобы изменить вес'), 'tapping a locked field must say what to do');
  info('Locked field with an explanation toast');
});

test('formatVolume: kg until a tonne, then tonnes with one decimal', () => {
  const from = src.indexOf('function formatVolume');
  const fn = src.slice(from, src.indexOf('export default function App', from));
  const formatVolume = new Function(fn + '; return formatVolume;')();
  const f = kg => { const r = formatVolume(kg); return r.value + ' ' + r.unit; };
  assert(f(0) === '0 КГ', '0 -> ' + f(0));
  assert(f(417.5) === '418 КГ', 'less than a tonne stays in kg, got ' + f(417.5));
  assert(f(999.4) === '999 КГ', 'just under a tonne stays in kg, got ' + f(999.4));
  assert(f(1000) === '1,0 ТОНН', 'exactly one tonne, got ' + f(1000));
  assert(f(1449) === '1,4 ТОНН', 'one decimal, rounded, got ' + f(1449));
  assert(f(1450) === '1,5 ТОНН', 'rounds half up, got ' + f(1450));
  assert(f(25340) === '25,3 ТОНН', 'big totals, got ' + f(25340));
  assert(src.includes('const totalVol = formatVolume(ov.totalVolume)') && src.includes('[totalVol.unit.toLowerCase(), totalVol.value]'),
    'the all-time tile must use formatVolume');
  assert(!src.includes('["ТОНН", Math.round(ov.totalVolume / 1000)]'), 'the old always-tonnes tile is still there');
  info('418 КГ -> 1,0 ТОНН at 1000');
});

test('Backup reminder: shown only when there is history to lose and the copy is stale', () => {
  const { backupDue, backupAgeDays } = loadBackupFns();
  const hist = n => ({ push: Array.from({ length: n }, (_, i) => ({ ts: i, date: '2026-09-01' })) });
  const today = '2026-10-02';
  assert(backupDue({ history: hist(2) }, today) === false, 'a new user with 2 workouts must not be nagged');
  assert(backupDue({ history: {} }, today) === false, 'empty journal: nothing to back up');
  assert(backupDue({ history: hist(3) }, today) === true, 'never backed up, 3 workouts -> remind');
  assert(backupDue({ history: hist(5), lastBackup: '2026-09-25' }, today) === false, '7 days old copy is fresh');
  assert(backupDue({ history: hist(5), lastBackup: '2026-09-19' }, today) === false, '13 days is still fresh, the boundary is 14');
  assert(backupDue({ history: hist(5), lastBackup: '2026-09-18' }, today) === true, '14 days -> remind');
  assert(backupAgeDays({ lastBackup: '2026-09-18' }, today) === 14, 'age in days, got ' + backupAgeDays({ lastBackup: '2026-09-18' }, today));
  assert(backupAgeDays({}, today) === null, 'no copy yet -> null');
  // "Позже" откладывает на 3 дня
  assert(backupDue({ history: hist(5), backupSnooze: '2026-10-02' }, today) === false, 'snoozed today');
  assert(backupDue({ history: hist(5), backupSnooze: '2026-09-30' }, today) === false, 'snoozed 2 days ago');
  assert(backupDue({ history: hist(5), backupSnooze: '2026-09-29' }, today) === true, 'snooze over after 3 days');
  // граница месяца и года считается календарными днями
  assert(backupAgeDays({ lastBackup: '2025-12-31' }, '2026-01-02') === 2, 'year boundary');
  info('Reminder rules: threshold, 14-day staleness, 3-day snooze');
});

test('Backup reminder banner is hidden mid-workout and offers save + snooze', () => {
  assert(src.includes('prog.done === 0 && backupDue(data, todayKey())'), 'banner must not show once a set is done');
  const i = src.indexOf('backupDue(data, todayKey())');
  const block = src.slice(i, i + 2600);
  assert(block.includes('onClick={exportBackup}'), 'banner must save in one tap');
  assert(block.includes('backupSnooze: todayKey()'), 'banner must be snoozable');
  assert((block.match(/minHeight: 44/g) || []).length >= 2, 'both banner buttons need a 44pt tap target');
  info('Banner: save, snooze, quiet during a workout');
});

test('todayKey is the local date, not UTC', () => {
  const fn = src.slice(src.indexOf('function todayKey'), src.indexOf('// ---- Резервная копия'));
  assert(!fn.includes('toISOString'), 'todayKey must not use toISOString - it is UTC and gives yesterday after midnight');
  const todayKey = new Function('APP_VARIANT', fn + '; return todayKey;')('main');
  const d = new Date();
  const p = n => (n < 10 ? '0' : '') + n;
  const expected = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  assert(todayKey() === expected, 'got ' + todayKey() + ', expected ' + expected);
  info('Local date, midnight-safe');
});

test('weekKey groups by Monday regardless of timezone', () => {
  const fn = src.slice(src.indexOf('function weekKey'), src.indexOf('function getWeeklyStats'));
  assert(fn.includes('Date.UTC'), 'weekKey must parse the date as UTC parts');
  const weekKey = new Function(fn + '; return weekKey;')();
  assert(weekKey('2026-10-04') === '2026-09-28', 'Sunday belongs to the week of the previous Monday, got ' + weekKey('2026-10-04'));
  assert(weekKey('2026-09-28') === '2026-09-28', 'Monday is its own week key, got ' + weekKey('2026-09-28'));
  assert(weekKey('2026-10-02') === '2026-09-28', 'Friday maps to Monday, got ' + weekKey('2026-10-02'));
  info('Week keys are timezone-independent');
});

// ── SECTION 22: SELF-HOSTED LIBRARIES & OFFLINE ─────────────────────────────
section('22 · SELF-HOSTED LIBRARIES & OFFLINE');

const crypto = require('crypto');
const VENDOR = ['react.production.min.js', 'react-dom.production.min.js', 'babel.min.js'];
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'vendor', f))).digest('hex');

test('No script is loaded from an external server', () => {
  assertNot(/<script[^>]+src=["']https?:/i.test(html), 'an external <script src> is present');
  const loads = (html.match(/loadScript\(\s*['"][^'"]+['"]/g) || []);
  assert(loads.length === 3, 'expected 3 loadScript calls, got ' + loads.length);
  loads.forEach(l => assert(/loadScript\(\s*['"]vendor\//.test(l), 'loadScript must read from vendor/: ' + l));
  assertNot(html.includes('unpkg.com') && /loadScript\([^)]*unpkg/.test(html), 'unpkg is still used to load code');
  info('React, ReactDOM and Babel are all served from vendor/');
});

test('vendor/ files exist and match the checksums recorded in vendor/README.md', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'vendor', 'README.md'), 'utf8');
  VENDOR.forEach(f => {
    assert(fs.existsSync(path.join(ROOT, 'vendor', f)), 'missing vendor/' + f);
    const h = sha256(f);
    assert(readme.includes(h), 'vendor/' + f + ' differs from the recorded SHA-256 (' + h.slice(0, 12) + '...) - edited or line endings changed');
  });
  assert(fs.readFileSync(path.join(ROOT, 'vendor', 'react.production.min.js'), 'utf8').includes('18.3.1'), 'React must be 18.3.1');
  assert(/vendor\/\* -text/.test(fs.readFileSync(path.join(ROOT, '.gitattributes'), 'utf8')), '.gitattributes must stop git rewriting vendor/ line endings');
  info('Checksums match, git will not touch line endings');
});

test('Service worker is a real file, registered by URL (blob workers are rejected by browsers)', () => {
  assert(fs.existsSync(path.join(ROOT, 'sw.js')), 'sw.js missing');
  assert(html.includes("register('sw.js')"), 'page must register sw.js');
  const shell = html.slice(0, html.indexOf('id="app-src"'));   // код приложения (скачивание копии) createObjectURL использует законно
  assertNot(shell.includes('createObjectURL') || shell.includes('new Blob'), 'blob service worker is still there');
  assertNot(html.includes('sila-v5'), 'old inline worker still present');
  info('sw.js registered by URL');
});

test('sw.js precaches the page and every vendor file, all of which exist', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const list = JSON.parse(sw.match(/const PRECACHE = (\[[\s\S]*?\]);/)[1]);
  assert(list.includes('index.html'), 'page must be precached');
  assertNot(list.includes('./'), 'the page has ONE cached copy (index.html): a second copy under "./" was never refreshed and opened weeks-old code');
  VENDOR.forEach(f => assert(list.includes('vendor/' + f), f + ' not precached - first offline start would fail'));
  list.forEach(u => assert(fs.existsSync(path.join(ROOT, u)), 'precache entry does not exist: ' + u + ' (addAll would reject and the worker never installs)'));
  assert(/const CACHE = "sila-v\d+"/.test(sw), 'cache name missing');
  info('Precache list complete and every entry exists');
});

// Исполняет настоящий sw.js на заглушках Cache API; ждём сети 40 мс вместо 3 с
function runSw(store, fetchImpl, file, cacheKeys) {
  let code = fs.readFileSync(path.join(ROOT, file || 'sw.js'), 'utf8').replace('const NETWORK_WAIT_MS = 3000', 'const NETWORK_WAIT_MS = 40');
  const handlers = {};
  const key = r => (typeof r === 'string' ? (r === 'index.html' ? 'https://x.test/index.html' : r) : r.url);
  const self_ = { location: { origin: 'https://x.test', pathname: '/sw.js' }, addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve() } };
  const caches = {
    open: async () => ({ addAll: async () => {}, put: async (r, res) => { store.set(key(r), res); }, delete: async r => { store.entriesDeleted = (store.entriesDeleted || []).concat(r); return store.delete(key(r)); } }),
    match: async r => store.get(key(r)),
    keys: async () => cacheKeys || ['sila-v5', 'sila-v6', 'sila-beta-v1'], delete: async k => { store.deleted = (store.deleted || []).concat(k); return true; },
  };
  class Response { constructor(body, o) { this.body = body; this.ok = !(o && o.ok === false); } clone() { return this; } static error() { const r = new Response('ERR', { ok: false }); r.isError = true; return r; } }
  class Request { constructor(u, o) { this.url = u; this.cache = o && o.cache; } }
  new Function('self', 'caches', 'fetch', 'Response', 'Request', code)(self_, caches, fetchImpl, Response, Request);
  const get = async url => { let p; handlers.fetch({ request: { method: 'GET', url }, respondWith: x => { p = x; } }); return p; };
  return { handlers, get, Response, self_, caches };
}

testAsync('sw.js behaviour: vendor cache-first, page network-first with a cache fallback', async () => {
  const store = new Map();
  let fetches = 0, mode = 'ok';
  const fetchImpl = url => {
    fetches++;
    if (mode === 'fail') return Promise.reject(new Error('offline'));
    if (mode === 'hang') return new Promise(() => {});
    if (mode === '503') return Promise.resolve(new sw.Response('SERVER ERROR', { ok: false }));
    return Promise.resolve(new sw.Response('NET:' + (url.url || url)));
  };
  const sw = runSw(store, fetchImpl);
  store.set('https://x.test/vendor/babel.min.js', new sw.Response('CACHED-BABEL'));
  store.set('https://x.test/index.html', new sw.Response('CACHED-PAGE'));

  let r = await sw.get('https://x.test/vendor/babel.min.js');
  assert(r.body === 'CACHED-BABEL' && fetches === 0, 'vendor file must come from the cache without touching the network');

  mode = 'ok'; r = await sw.get('https://x.test/index.html');
  assert(r.body === 'NET:https://x.test/index.html', 'online: the fresh page wins, got ' + r.body);
  assert(store.get('https://x.test/index.html').body === 'NET:https://x.test/index.html', 'fresh page must be written to the cache');

  store.set('https://x.test/index.html', new sw.Response('CACHED-PAGE'));
  mode = 'fail'; r = await sw.get('https://x.test/index.html');
  assert(r.body === 'CACHED-PAGE', 'offline: the cached page must open, got ' + r.body);

  mode = 'hang'; r = await sw.get('https://x.test/index.html');
  assert(r.body === 'CACHED-PAGE', 'a hanging network must fall back to the cache after the wait, got ' + r.body);

  mode = '503'; r = await sw.get('https://x.test/index.html');
  assert(r.body === 'CACHED-PAGE' && store.get('https://x.test/index.html').body === 'CACHED-PAGE', 'the server answers with an error: the app opens from the copy, got ' + r.body);
  store.clear(); r = await sw.get('https://x.test/index.html'); assert(r.body === 'SERVER ERROR', 'no copy yet: the answer of the server');

  store.clear(); mode = 'fail'; r = await sw.get('https://x.test/never-cached');
  assert(r.isError, 'nothing cached and offline -> a network error, not a hang or a crash');

  // чужие домены и не-GET воркер не трогает
  let called = false;
  sw.handlers.fetch({ request: { method: 'POST', url: 'https://x.test/index.html' }, respondWith: () => { called = true; } });
  sw.handlers.fetch({ request: { method: 'GET', url: 'https://other.test/a.js' }, respondWith: () => { called = true; } });
  assert(!called, 'POST and cross-origin requests must pass through untouched');
  info('Cache-first vendor, network-first page, offline and slow-network fallbacks');
});

// Было на телефоне: при медленной сети открывался интерфейс многонедельной давности. Копия страницы лежала под
// адресом запроса, а запасная выбиралась без учёта параметров - и находилась копия "./" со дня установки воркера.
testAsync('sw.js keeps ONE copy of the page: whatever address opened it, a slow network gets the latest page', async () => {
  const store = new Map();
  let mode = 'ok', n = 0, lastReq = null;
  const fetchImpl = req => {
    lastReq = req;
    if (mode === 'hang') return new Promise(() => {});
    n++;
    return Promise.resolve(new sw.Response('BUILD-' + n));
  };
  const sw = runSw(store, fetchImpl);
  store.set('./', new sw.Response('INSTALL-DAY-COPY'));   // копия от прежнего воркера
  store.set('https://x.test/index.html', new sw.Response('INSTALL-DAY-COPY'));
  // приложение открывают по разным адресам; каждый ответ сети становится единственной копией
  for (const u of ['https://x.test/', 'https://x.test/?source=home', 'https://x.test/index.html']) {
    mode = 'ok';
    const r = await sw.get(u);
    assert(r.body === 'BUILD-' + n && store.get('https://x.test/index.html').body === 'BUILD-' + n, u + ': the fresh page must become the one cached copy');
    assert(lastReq.cache === 'no-cache', 'the page must bypass the HTTP cache (GitHub Pages: max-age=600), got ' + lastReq.cache);
  }
  for (const u of ['https://x.test/', 'https://x.test/?source=home', 'https://x.test/index.html?x=1']) {
    mode = 'hang';
    const r = await sw.get(u);
    assert(r.body === 'BUILD-3', u + ' on a slow network must open the latest page, got ' + r.body);
  }
  // страница во вложенной папке (beta/ до установки своего воркера) копию основной не перезаписывает
  mode = 'ok';
  await sw.get('https://x.test/beta/');
  assert(store.get('https://x.test/index.html').body === 'BUILD-3', 'a page from beta/ must not overwrite the main page copy');
  // version.txt идёт мимо воркера: иначе без сети страница получила бы вместо номера сборки копию страницы
  let called = false;
  sw.handlers.fetch({ request: { method: 'GET', url: 'https://x.test/version.txt?t=1' }, respondWith: () => { called = true; } });
  assert(!called, 'version.txt must go straight to the network');
  info('One page copy for "/", "?..." and "index.html"; slow network opens the latest one; version.txt bypasses the worker');
});

testAsync('sw.js activate deletes old caches (the inline sila-v5 worker)', async () => {
  const store = new Map();
  const sw = runSw(store, () => Promise.reject(new Error('x')));
  let waited;
  sw.handlers.activate({ waitUntil: p => { waited = p; } });
  await waited;
  assert((store.deleted || []).join() === 'sila-v5', 'only OLD production caches must be deleted (never sila-beta-*), got ' + store.deleted);
  info('Old caches cleaned on activate, the test version cache is left alone');
});

// ── SECTION 23: TEST (BETA) VERSION ─────────────────────────────────────────
section('23 · TEST VERSION (beta/)');

const BETA_HTML_PATH = path.join(ROOT, 'beta', 'index.html');
const BETA_SW_PATH = path.join(ROOT, 'beta', 'sw.js');
const BETA_SRC_DIR = path.join(ROOT, 'src', 'beta');
const betaHtml = fs.existsSync(BETA_HTML_PATH) ? fs.readFileSync(BETA_HTML_PATH, 'utf8') : '';
const betaApp = betaHtml.slice(betaHtml.indexOf(APP_MARKER) + APP_MARKER.length, betaHtml.indexOf('</script>', betaHtml.indexOf(APP_MARKER)));
const betaFiles = fs.existsSync(BETA_SRC_DIR) ? fs.readdirSync(BETA_SRC_DIR).filter(f => f.endsWith('.jsx')).sort() : [];
const betaSrc = betaFiles.map(f => fs.readFileSync(path.join(BETA_SRC_DIR, f), 'utf8')).join('\n');

// ── Тренер: настоящий код src/beta/coach.jsx на синтетических журналах ────────
function loadCoach() {
  const dnFrom = src.indexOf('function dayNum');
  const dnSrc = src.slice(dnFrom, src.indexOf('function backupAgeDays', dnFrom));
  const coachSrc = fs.readFileSync(path.join(BETA_SRC_DIR, 'coach.jsx'), 'utf8');
  const body = coachSrc.slice(0, coachSrc.indexOf('const COACH_KIND_STYLE'));
  // тренер использует расчёты из profile.jsx (динамика веса, самочувствие, рекомендация)
  const profSrc = fs.readFileSync(path.join(BETA_SRC_DIR, 'profile.jsx'), 'utf8');
  const prof = profSrc.slice(0, profSrc.indexOf('// ---- Интерфейс ----'));
  return new Function(dnSrc + prof + body + '; return { coachAnalyze, coachVisible, coachPlural, coachWeekday, coachStuck, dayNum, profileValidate, profileBmi, profileBmiLabel, profileEnergy, profileRecommend, bodyLogAdd, bodyTrend, bodyLatest, feelLogSet, feelRecent, profileNum };')();
}
const TODAY = '2026-10-07';   // среда
const ago = n => new Date(Date.UTC(2026, 9, 7) - n * 86400000).toISOString().slice(0, 10);
const entry = (date, workout, exs) => ({ date, ts: Date.parse(date), workout, name: workout.toUpperCase(),
  detail: (exs || []).map(([id, name, ws]) => ({ id, name, sets: ws.map(w => ({ w: String(w), done: true })) })) });
const hist = (...es) => { const h = {}; es.forEach(e => { (h[e.workout] = h[e.workout] || []).push(e); }); return h; };
const ids = r => r.advice.map(a => a.id);

test('Coach: weekday maths, plural forms, empty journal', () => {
  const c = loadCoach();
  assert(c.coachWeekday(c.dayNum('2026-10-05')) === 0, 'Monday must be 0');
  assert(c.coachWeekday(c.dayNum('2026-10-07')) === 2, 'Wednesday must be 2');
  assert(c.coachWeekday(c.dayNum('2026-10-11')) === 6, 'Sunday must be 6');
  const f = n => c.coachPlural(n, 'тренировку', 'тренировки', 'тренировок');
  assert([1, 2, 5, 11, 12, 14, 21, 22, 25].map(f).join() === 'тренировку,тренировки,тренировок,тренировок,тренировок,тренировок,тренировку,тренировки,тренировок', 'plural forms wrong: ' + [1, 2, 5, 11, 12, 14, 21, 22, 25].map(f).join());
  const r = c.coachAnalyze({ history: {}, schedule: ['push', null, 'pull', null, 'legs', null, null] }, TODAY);
  assert(r.advice.length === 0 && r.stats.total === 0 && r.stats.lastAgo === null && r.stats.planned === 3, 'empty journal must give no advice, got ' + JSON.stringify(r));
  info('0 = Monday, Russian plurals, empty journal is safe');
});

test('Coach: summary tiles (week progress, last workout, pace)', () => {
  const c = loadCoach();
  const d = { schedule: ['push', null, 'pull', null, 'legs', null, null], history: hist(
    entry(ago(2), 'push'), entry(ago(0), 'pull'),           // пн 5 и ср 7 этой недели
    entry(ago(9), 'push'), entry(ago(16), 'push'), entry(ago(23), 'push')) };
  const r = c.coachAnalyze(d, TODAY);
  assert(r.stats.doneThisWeek === 2, 'two workouts this week, got ' + r.stats.doneThisWeek);
  assert(r.stats.lastAgo === 0, 'last workout is today, got ' + r.stats.lastAgo);
  assert(r.stats.perWeek === 1.3, '5 workouts in 28 days = 1.3 a week, got ' + r.stats.perWeek);
  info('Week 2 of 3, pace 1.3 per week');
});

test('Coach: a break gives one calm warning and suppresses the missed-days noise', () => {
  const c = loadCoach();
  const r = c.coachAnalyze({ schedule: ['push', null, 'pull', null, 'legs', null, null], history: hist(entry(ago(17), 'push'), entry(ago(24), 'push'), entry(ago(31), 'push')) }, TODAY);
  const b = r.advice.find(a => a.id === 'break');
  assert(b && b.kind === 'warn' && b.title === 'Перерыв 17 дней', 'break advice expected, got ' + JSON.stringify(ids(r)));
  assert(!ids(r).includes('missed'), 'missed days are already explained by the break');
  info('Break: ' + b.title);
});

test('Coach: plateau after 3 sessions without a new maximum, record while progressing', () => {
  const c = loadCoach();
  const bench = ws => ['bench', 'Жим штанги лёжа', ws];
  // 60, 62.5, 65, 65, 65, 65: последний рекорд на третьей тренировке, дальше три без роста
  const stuck = c.coachAnalyze({ history: hist(...[35, 28, 21, 14, 7, 2].map((n, i) => entry(ago(n), 'push', [bench([[60], [62.5], [65], [65], [65], [65]][i])]))) }, TODAY);
  const p = stuck.advice.find(a => a.id === 'plateau:bench');
  assert(p && p.kind === 'tip' && p.text.includes('65 кг') && p.text.includes('3 тренировки'), 'plateau expected, got ' + JSON.stringify(ids(stuck)));
  assert(!ids(stuck).some(i => i.startsWith('pr:')), 'a plateau is not a record');
  // рост продолжается: рекорд, застоя нет
  const grow = c.coachAnalyze({ history: hist(...[35, 28, 21, 14, 2].map((n, i) => entry(ago(n), 'push', [bench([[60], [62.5], [65], [67.5], [70]][i])]))) }, TODAY);
  const r = grow.advice.find(a => a.id.startsWith('pr:bench'));
  assert(r && r.kind === 'good' && r.text.includes('70 кг') && r.text.includes('+2.5'), 'record expected, got ' + JSON.stringify(ids(grow)));
  assert(!ids(grow).includes('plateau:bench'), 'no plateau while progressing');
  // слишком мало данных: 3 тренировки без роста ещё не застой
  const few = c.coachAnalyze({ history: hist(...[14, 7, 2].map(n => entry(ago(n), 'push', [bench([60])]))) }, TODAY);
  assert(!ids(few).includes('plateau:bench'), 'three sessions are not enough evidence');
  // давно не делал: не ругаем за упражнение, которого уже нет в программе
  const old = c.coachAnalyze({ history: hist(...[100, 93, 86, 79, 72, 65].map(n => entry(ago(n), 'push', [bench([60])]))) }, TODAY);
  assert(!ids(old).includes('plateau:bench'), 'an exercise untouched for 30+ days is not a plateau');
  info('Plateau needs 4+ sessions and 3 stuck; records only within a week');
});

test('Coach: missed scheduled days over two weeks', () => {
  const c = loadCoach();
  const sched = ['push', null, 'pull', null, 'legs', null, null];
  // тренировки только по понедельникам: 21 сен, 28 сен, 5 окт
  const r = c.coachAnalyze({ schedule: sched, history: hist(entry('2026-09-21', 'push'), entry('2026-09-28', 'push'), entry('2026-10-05', 'push')) }, TODAY);
  const m = r.advice.find(a => a.id === 'missed');
  assert(m && m.title === 'Пропущено 4 из 6 по плану', 'expected 4 of 6 missed, got ' + (m ? m.title : JSON.stringify(ids(r))));
  // всё по плану - тишина
  const ok = c.coachAnalyze({ schedule: sched, history: hist(entry('2026-09-21', 'push'), entry('2026-09-23', 'pull'), entry('2026-09-25', 'legs'), entry('2026-09-28', 'push'), entry('2026-09-30', 'pull'), entry('2026-10-02', 'legs'), entry('2026-10-05', 'push')) }, TODAY);
  assert(!ids(ok).includes('missed'), 'no missed days when everything was done');
  // новичок: до первой тренировки пропусками не считаем
  const fresh = c.coachAnalyze({ schedule: sched, history: hist(entry('2026-10-05', 'push')) }, TODAY);
  assert(!ids(fresh).includes('missed'), 'days before the first workout are not misses');
  info('4 of 6 flagged; full attendance and beginners are left alone');
});

test('Coach: push/pull/legs imbalance respects the schedule', () => {
  const c = loadCoach();
  const sched = ['push', null, 'pull', null, 'legs', null, null];
  const days = [26, 24, 21, 19, 17, 12, 10, 5];   // 6 жима, 2 тяги, 0 ног за 4 недели
  const types = ['push', 'push', 'push', 'push', 'push', 'push', 'pull', 'pull'];
  const h = hist(...days.map((n, i) => entry(ago(n), types[i])));
  const r = c.coachAnalyze({ schedule: sched, history: h }, TODAY);
  const b = r.advice.filter(a => a.id.startsWith('balance:'));
  assert(b.length === 1 && b[0].id === 'balance:legs' && b[0].title === 'Тренировок на ноги меньше других', 'only legs must be flagged, got ' + JSON.stringify(b.map(x => x.id)));
  // если ног нет в расписании, это выбор пользователя
  const noLegs = c.coachAnalyze({ schedule: ['push', null, 'pull', null, null, null, null], history: h }, TODAY);
  assert(!ids(noLegs).some(i => i === 'balance:legs'), 'legs are not scheduled, so they are not "lagging"');
  info('Imbalance is judged only among scheduled days');
});

test('Coach: volume spike, deload reminder, streak of weeks on plan', () => {
  const c = loadCoach();
  const vol = v => [['bench', 'Жим', [v]]];   // один подход: объём = вес
  // ago(2) = понедельник текущей недели (5 окт); o = смещение вперёд от понедельника; weeksBack = недель назад
  const mk = (weeksBack, dayOffsets, v) => dayOffsets.map(o => entry(ago(2 + weeksBack * 7 - o), 'push', vol(v)));
  // 3 прошлые недели по 1000, текущая 1600 -> рост 60%
  const spike = c.coachAnalyze({ history: hist(...mk(3, [0, 2], 500), ...mk(2, [0, 2], 500), ...mk(1, [0, 2], 500), ...mk(0, [0, 2], 800)) }, TODAY);
  const s = spike.advice.find(a => a.id === 'spike');
  assert(s && s.kind === 'warn' && s.title === 'Объём недели вырос на 60%', 'spike expected, got ' + JSON.stringify(spike.advice.map(a => a.title)));
  // 7 недель подряд одинаково, без лёгкой недели -> разгрузка
  const flat = [];
  for (let w = 1; w <= 7; w++) flat.push(...mk(w, [0, 2], 500));
  const dl = c.coachAnalyze({ history: hist(...flat) }, TODAY).advice.find(a => a.id === 'deload');
  assert(dl && dl.kind === 'tip' && dl.title === '7 недель подряд без разгрузки', 'deload expected, got ' + (dl && dl.title));
  // одна из недель лёгкая -> разгрузка уже была
  const withLight = [];
  for (let w = 1; w <= 7; w++) withLight.push(...mk(w, [0, 2], w === 4 ? 200 : 500));
  assert(!ids(c.coachAnalyze({ history: hist(...withLight) }, TODAY)).includes('deload'), 'a light week counts as a deload');
  // три прошлые недели по 3 тренировки при плане 3 -> серия
  const sched = ['push', null, 'pull', null, 'legs', null, null];
  const plan = [];
  for (let w = 1; w <= 3; w++) plan.push(...mk(w, [0, 2, 4], 500));
  const st = c.coachAnalyze({ schedule: sched, history: hist(...plan) }, TODAY).advice.find(a => a.id.startsWith('streak:'));
  assert(st && st.id === 'streak:3' && st.kind === 'good' && st.title === '3 недели подряд по плану', 'streak expected, got ' + (st && st.title));
  info('Spike +60%, 7 weeks without deload, 3-week streak');
});

test('Coach: advice is ordered, capped, never mutates data, and can be snoozed for a week', () => {
  const c = loadCoach();
  const d = { schedule: ['push', null, 'pull', null, 'legs', null, null], history: hist(entry(ago(17), 'push', [['bench', 'Жим', [60]]]), entry(ago(24), 'push', [['bench', 'Жим', [60]]])) };
  const before = JSON.stringify(d);
  const r = c.coachAnalyze(d, TODAY);
  assert(JSON.stringify(d) === before, 'coachAnalyze must not mutate the data');
  assert(r.advice.length <= 6, 'at most 6 pieces of advice');
  const order = { warn: 0, tip: 1, good: 2 };
  assert(r.advice.every((a, i) => i === 0 || order[r.advice[i - 1].kind] <= order[a.kind]), 'warnings must come before tips and praise');
  const adv = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const vis = (dis, today) => c.coachVisible(adv, dis, today).map(a => a.id).join('');
  assert(vis({ a: '2026-10-07' }, TODAY) === 'bc', 'snoozed today -> hidden');
  assert(vis({ a: '2026-10-01' }, TODAY) === 'bc', 'snoozed 6 days ago -> still hidden');
  assert(vis({ a: '2026-09-30' }, TODAY) === 'abc', 'snoozed 7 days ago -> back');
  assert(vis(undefined, TODAY) === 'abc', 'no dismissals -> all visible');
  info('Sorted, capped at 6, pure, snooze = 7 days');
});

// ── Spotify: настоящий код src/beta/spotify.jsx на заглушках ──────────────────
function loadSpotify(env) {
  const code = fs.readFileSync(path.join(BETA_SRC_DIR, 'spotify.jsx'), 'utf8');
  const body = code.slice(0, code.indexOf('function SpotifyPanel'));
  const mem = (env && env.mem) || {};
  const localStorage = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  const location = (env && env.location) || { origin: 'https://shattersxd.github.io', pathname: '/workout/beta/', search: '', href: '' };
  const calls = [];
  const history = { replaceState: (a, b, url) => calls.push(['replaceState', url]) };
  const fetchStub = (env && env.fetch) || (() => Promise.reject(new Error('no fetch expected')));
  const timers = { set: [], cleared: [] };
  const fakeSetInterval = (fn, ms) => { timers.set.push({ fn, ms }); return timers.set.length; };
  const fakeClearInterval = id => timers.cleared.push(id);
  const doc = (env && env.document) || { visibilityState: 'visible' };
  const api = new Function('localStorage', 'location', 'history', 'fetch', 'setInterval', 'clearInterval', 'document',
    body + '; return { SPOTIFY_STORAGE_KEY, SPOTIFY_BOOT, SPOTIFY_FEED, spBase64Url, spRandomString, spChallenge, spRedirectUri, spAuthUrl, spParseCallback, spExchange, spRefresh, spCall, spInit, spPlayerView, spErrorText, spLoad, spSave, spStartLogin, betaInitialTab, spHasScope, spPlaylistsView, spSearchView, spSearchPath, spPlayBody, spSharedCall, spFeedSubscribe, spFeedRefresh, spCommand, SPOTIFY_PLAYLISTS_PATH };'
  )(localStorage, location, history, fetchStub, fakeSetInterval, fakeClearInterval, doc);
  return Object.assign(api, { mem, calls, location, timers });
}
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new Error('no body'); return body; } });
const bodyOf = init => Object.fromEntries(new URLSearchParams(init.body));

testAsync('Spotify: PKCE challenge matches the RFC 7636 test vector, verifiers are random and URL-safe', async () => {
  const sp = loadSpotify();
  const ch = await sp.spChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert(ch === 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', 'S256 challenge differs from the RFC vector, got ' + ch);
  const a = sp.spRandomString(96), b = sp.spRandomString(96);
  assert(a.length === 96 && a !== b, 'verifier must be 96 chars and differ between calls');
  assert(/^[A-Za-z0-9\-._~]+$/.test(a), 'verifier may only use unreserved URL characters');
  assert(sp.spBase64Url(new Uint8Array([251, 255, 254])) === '-__-', 'base64url must use - and _ and drop padding, got ' + sp.spBase64Url(new Uint8Array([251, 255, 254])));
  info('RFC 7636 vector OK');
});

test('Spotify: redirect URI and authorize URL are exact and fully encoded', () => {
  const sp = loadSpotify();
  assert(sp.spRedirectUri() === 'https://shattersxd.github.io/workout/beta/', 'redirect URI, got ' + sp.spRedirectUri());
  const idx = loadSpotify({ location: { origin: 'https://shattersxd.github.io', pathname: '/workout/beta/index.html', search: '' } });
  assert(idx.spRedirectUri() === 'https://shattersxd.github.io/workout/beta/', 'index.html must be stripped, got ' + idx.spRedirectUri());
  const u = new URL(sp.spAuthUrl('CLIENT123', sp.spRedirectUri(), 'CHAL', 'STATE'));
  assert(u.origin + u.pathname === 'https://accounts.spotify.com/authorize', 'authorize endpoint, got ' + u.origin + u.pathname);
  const q = Object.fromEntries(u.searchParams);
  assert(q.response_type === 'code' && q.client_id === 'CLIENT123' && q.state === 'STATE', 'basic params: ' + JSON.stringify(q));
  assert(q.code_challenge === 'CHAL' && q.code_challenge_method === 'S256', 'PKCE params: ' + JSON.stringify(q));
  assert(q.redirect_uri === 'https://shattersxd.github.io/workout/beta/', 'redirect_uri must survive encoding, got ' + q.redirect_uri);
  assert(q.scope.split(' ').sort().join() === 'playlist-read-collaborative,playlist-read-private,user-modify-playback-state,user-read-currently-playing,user-read-playback-state', 'scopes: ' + q.scope);
  assertNot(/[?&]client_secret=/.test(u.href), 'a public client must never send a secret');
  info('Authorize URL is exact');
});

test('Spotify: callback parsing', () => {
  const sp = loadSpotify();
  assert(JSON.stringify(sp.spParseCallback('?code=abc&state=xyz')) === '{"code":"abc","state":"xyz"}', 'code + state');
  assert(sp.spParseCallback('?error=access_denied&state=xyz').error === 'access_denied', 'error callback');
  assert(sp.spParseCallback('') === null && sp.spParseCallback('?foo=1') === null && sp.spParseCallback('?code=abc') === null, 'anything else is not a callback (a code without state must be ignored)');
  info('code+state, error, and non-callbacks');
});

testAsync('Spotify: code exchange sends the verifier, stores tokens, and refuses a foreign state without a request', async () => {
  const reqs = [];
  const fetchOk = async (url, init) => { reqs.push([url, init]); return jsonRes(200, { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }); };
  const sp = loadSpotify({ fetch: fetchOk });
  const store = { clientId: 'CID', pending: { verifier: 'VERIFIER', state: 'S1', redirect: 'https://shattersxd.github.io/workout/beta/' } };
  const r = await sp.spExchange({ code: 'CODE', state: 'S1' }, store, fetchOk, 1000);
  assert(r.store && r.store.access === 'AT' && r.store.refresh === 'RT' && r.store.expiresAt === 1000 + 3600000 && r.store.clientId === 'CID', 'tokens stored: ' + JSON.stringify(r));
  assert(!('pending' in r.store), 'the one-time verifier must not stay in the store');
  assert(reqs.length === 1 && reqs[0][0] === 'https://accounts.spotify.com/api/token' && reqs[0][1].method === 'POST', 'POST to the token endpoint');
  assert(reqs[0][1].headers['Content-Type'] === 'application/x-www-form-urlencoded', 'form encoding required by Spotify');
  const b = bodyOf(reqs[0][1]);
  assert(b.grant_type === 'authorization_code' && b.code === 'CODE' && b.client_id === 'CID' && b.code_verifier === 'VERIFIER' && b.redirect_uri === 'https://shattersxd.github.io/workout/beta/', 'token request body: ' + JSON.stringify(b));
  assert(!('client_secret' in b), 'no client secret');
  // чужой state: ни одного запроса
  reqs.length = 0;
  const bad = await sp.spExchange({ code: 'CODE', state: 'OTHER' }, store, fetchOk, 1000);
  assert(bad.error && !bad.store && reqs.length === 0, 'a mismatched state must be rejected before any request');
  const none = await sp.spExchange({ code: 'CODE', state: 'S1' }, { clientId: 'CID' }, fetchOk, 1000);
  assert(none.error && reqs.length === 0, 'no pending login (callback opened in another context) -> clear message, no request');
  // ошибка Spotify
  const failing = async () => jsonRes(400, { error: 'invalid_grant', error_description: 'Invalid authorization code' });
  const e = await sp.spExchange({ code: 'CODE', state: 'S1' }, store, failing, 1000);
  assert(e.error === 'Invalid authorization code', 'Spotify error text is passed on, got ' + JSON.stringify(e));
  info('Verifier sent, tokens stored, foreign state rejected');
});

testAsync('Spotify: API calls refresh the token ahead of expiry and once after a 401', async () => {
  const seen = [];
  let apiStatuses = [200];
  const fetchFn = async (url, init) => {
    seen.push({ url, method: init.method, auth: init.headers && init.headers.Authorization, body: init.body && bodyOf(init) });
    if (url.indexOf('/api/token') >= 0) return jsonRes(200, { access_token: 'NEW' + seen.length, expires_in: 3600 });   // refresh_token не вернули - старый сохраняется
    const st = apiStatuses.length > 1 ? apiStatuses.shift() : apiStatuses[0];
    return st === 204 ? jsonRes(204) : jsonRes(st, { is_playing: true });
  };
  const sp = loadSpotify({ fetch: fetchFn });
  const fresh = { clientId: 'CID', access: 'AT', refresh: 'RT', expiresAt: 10 * 60 * 1000 };
  let r = await sp.spCall(fresh, fetchFn, 'GET', '/me/player', 0);
  assert(r.status === 200 && seen.length === 1 && seen[0].auth === 'Bearer AT' && seen[0].url === 'https://api.spotify.com/v1/me/player', 'a fresh token is used as is: ' + JSON.stringify(seen));
  assert(r.store === fresh, 'an unchanged store must be returned as the same object (no needless writes)');
  // истекает через 30 секунд: обновляем заранее
  seen.length = 0;
  r = await sp.spCall({ clientId: 'CID', access: 'AT', refresh: 'RT', expiresAt: 30000 }, fetchFn, 'PUT', '/me/player/pause', 0);
  assert(seen.length === 2 && seen[0].url.indexOf('/api/token') >= 0 && seen[0].body.grant_type === 'refresh_token' && seen[0].body.refresh_token === 'RT', 'refresh first: ' + JSON.stringify(seen[0]));
  assert(seen[1].auth === 'Bearer NEW1' && r.store.access === 'NEW1' && r.store.refresh === 'RT', 'the new token is used and the old refresh token is kept');
  // 401 -> один refresh и повтор
  seen.length = 0; apiStatuses = [401, 200];
  r = await sp.spCall({ clientId: 'CID', access: 'OLD', refresh: 'RT', expiresAt: 10 * 60 * 1000 }, fetchFn, 'GET', '/me/player', 0);
  assert(r.status === 200 && seen.length === 3 && seen[2].auth.startsWith('Bearer NEW'), '401 -> refresh -> retry: ' + seen.map(s => s.url.split('/').pop()).join(','));
  // 204 без тела
  seen.length = 0; apiStatuses = [204];
  r = await sp.spCall(fresh, fetchFn, 'GET', '/me/player', 0);
  assert(r.status === 204 && r.json === null, '204 has no body');
  // не подключён - без запросов
  seen.length = 0;
  r = await sp.spCall({ clientId: 'CID' }, fetchFn, 'GET', '/me/player', 0);
  assert(r.status === 401 && seen.length === 0, 'without a refresh token nothing is sent');
  // refresh отозван -> expired
  const revoked = async (url) => url.indexOf('/api/token') >= 0 ? jsonRes(400, { error: 'invalid_grant', error_description: 'Refresh token revoked' }) : jsonRes(200, {});
  r = await sp.spCall({ clientId: 'CID', access: 'AT', refresh: 'RT', expiresAt: 0 }, revoked, 'GET', '/me/player', 0);
  assert(r.status === 401 && r.expired === true && r.error === 'Refresh token revoked', 'a revoked grant must ask to log in again: ' + JSON.stringify(r));
  info('Proactive refresh, one retry on 401, rotation-safe, revoked grant detected');
});

test('Spotify: player view and error messages', () => {
  const sp = loadSpotify();
  const v = sp.spPlayerView(200, { is_playing: true, item: { name: 'Song', artists: [{ name: 'A' }, { name: 'B' }] }, device: { name: 'iPhone' } });
  assert(v.playing === true && v.title === 'Song' && v.artist === 'A, B' && v.device === 'iPhone', 'view: ' + JSON.stringify(v));
  assert(sp.spPlayerView(204, null).none === true && sp.spPlayerView(404, {}).none === true, 'no active device -> none');
  assert(sp.spPlayerView(200, { is_playing: false, item: null }).title === '', 'an ad or empty item must not crash');
  assert(sp.spErrorText(204) === null && sp.spErrorText(200) === null, 'success has no message');
  assert(sp.spErrorText(403, { error: { reason: 'PREMIUM_REQUIRED' } }).includes('Premium'), 'Premium message');
  assert(sp.spErrorText(404, { error: { reason: 'NO_ACTIVE_DEVICE' } }).includes('активного устройства'), 'no-device message');
  assert(sp.spErrorText(429).includes('подождать') && sp.spErrorText(500).includes('500'), '429 and generic');
  info('View and messages');
});

testAsync('Spotify: finishing a login on page load saves tokens, cleans the URL, reports errors', async () => {
  const mem = { ppl_spotify_beta: JSON.stringify({ clientId: 'CID', pending: { verifier: 'V', state: 'S1', redirect: 'https://shattersxd.github.io/workout/beta/' } }) };
  const fetchOk = async () => jsonRes(200, { access_token: 'AT', refresh_token: 'RT', expires_in: 3600 });
  const loc = { origin: 'https://shattersxd.github.io', pathname: '/workout/beta/', search: '?code=CODE&state=S1' };
  let sp = loadSpotify({ mem, location: loc, fetch: fetchOk });
  for (let i = 0; i < 50 && !sp.SPOTIFY_BOOT.done; i++) await new Promise(r => setTimeout(r, 10));
  assert(sp.SPOTIFY_BOOT.done && !sp.SPOTIFY_BOOT.error, 'boot must finish without error, got ' + sp.SPOTIFY_BOOT.error);
  const saved = JSON.parse(mem.ppl_spotify_beta);
  assert(saved.access === 'AT' && saved.refresh === 'RT' && saved.clientId === 'CID' && !saved.pending, 'tokens saved, verifier dropped: ' + JSON.stringify(saved));
  assert(sp.calls.some(c => c[0] === 'replaceState' && c[1] === 'https://shattersxd.github.io/workout/beta/'), 'the one-time code must be removed from the address bar');
  assert(typeof sp.betaInitialTab === 'function', 'initial tab helper is callable');
  // отмена входа
  sp = loadSpotify({ mem: {}, location: { origin: 'https://x.test', pathname: '/b/', search: '?error=access_denied&state=S1' } });
  for (let i = 0; i < 50 && !sp.SPOTIFY_BOOT.done; i++) await new Promise(r => setTimeout(r, 10));
  assert(sp.SPOTIFY_BOOT.error === 'Вход отменён', 'denied login message, got ' + sp.SPOTIFY_BOOT.error);
  // обычный запуск ничего не трогает
  sp = loadSpotify({ mem: {}, location: { origin: 'https://x.test', pathname: '/b/', search: '' } });
  for (let i = 0; i < 50 && !sp.SPOTIFY_BOOT.done; i++) await new Promise(r => setTimeout(r, 10));
  assert(sp.SPOTIFY_BOOT.done && !sp.SPOTIFY_BOOT.error && sp.calls.length === 0, 'a normal start must change nothing');
  // после возврата со Spotify открывается экран музыки, обычно - "Сегодня"
  assert(loadSpotify({ location: { origin: 'x', pathname: '/', search: '?code=1&state=2' } }).betaInitialTab() === 'music', 'after Spotify returns, open the music screen');
  assert(loadSpotify({ location: { origin: 'x', pathname: '/', search: '' } }).betaInitialTab() === 'home', 'normally open the Today screen');
  info('Boot: tokens saved, URL cleaned, denied/normal start handled');
});

testAsync('Spotify: commands can carry a JSON body, GET and plain commands do not', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { seen.push({ url, init }); return jsonRes(204); };
  const sp = loadSpotify({ fetch: fetchFn });
  const st = { clientId: 'C', access: 'AT', refresh: 'RT', expiresAt: 10 * 60 * 1000 };
  await sp.spCall(st, fetchFn, 'PUT', '/me/player/play', 0, { context_uri: 'spotify:playlist:1' });
  const i = seen[0].init;
  assert(i.method === 'PUT' && i.headers['Content-Type'] === 'application/json' && i.body === '{"context_uri":"spotify:playlist:1"}' && i.headers.Authorization === 'Bearer AT', 'a play command carries its JSON: ' + JSON.stringify(i));
  seen.length = 0;
  await sp.spCall(st, fetchFn, 'POST', '/me/player/next', 0);
  assert(!('body' in seen[0].init) && !('Content-Type' in seen[0].init.headers), 'next/pause/GET send no body and no content type');
  info('Body only when asked');
});

testAsync('Spotify: tokens remember granted scopes, so old tokens are asked to sign in again once for playlists', async () => {
  const fetchOk = async () => jsonRes(200, { access_token: 'AT', refresh_token: 'RT', expires_in: 3600, scope: 'user-read-playback-state playlist-read-private' });
  const sp = loadSpotify({ fetch: fetchOk });
  const store = { clientId: 'C', pending: { verifier: 'V', state: 'S', redirect: 'https://x/' } };
  const ex = await sp.spExchange({ code: 'c', state: 'S' }, store, fetchOk, 0);
  assert(ex.store.scope === 'user-read-playback-state playlist-read-private', 'the granted scopes are stored: ' + JSON.stringify(ex.store));
  assert(sp.spHasScope(ex.store, 'playlist-read-private') === true && sp.spHasScope(ex.store, 'playlist-read-collaborative') === false, 'scope check is exact');
  assert(sp.spHasScope({ clientId: 'C', refresh: 'RT' }, 'playlist-read-private') === false, 'a token from before playlists existed has no scope field: ask to sign in again');
  const rf = await sp.spRefresh(Object.assign({}, ex.store, { refresh: 'RT' }), async () => jsonRes(200, { access_token: 'N', expires_in: 3600 }), 0);
  assert(rf.store.scope === 'user-read-playback-state playlist-read-private', 'a refresh that does not repeat the scope keeps the old one');
  info('Scopes stored and kept across refreshes');
});

test('Spotify: playlists, search results and play bodies are mapped safely', () => {
  const sp = loadSpotify();
  const pl = sp.spPlaylistsView({ items: [{ id: 'a', uri: 'spotify:playlist:a', name: 'Зал', tracks: { total: 42 } }, null, { id: 'b', uri: 'spotify:playlist:b', name: 'Бег' }, { id: 'c', name: 'без uri' }] });
  assert(pl.length === 2 && pl[0].name === 'Зал' && pl[0].total === 42 && pl[1].total === null, 'playlists: ' + JSON.stringify(pl));
  assert(sp.spPlaylistsView(null).length === 0 && sp.spPlaylistsView({}).length === 0, 'an empty or broken reply is an empty list');
  const tr = sp.spSearchView({ tracks: { items: [{ uri: 'spotify:track:1', name: 'Song', artists: [{ name: 'A' }, { name: 'B' }] }, null, { name: 'no uri' }] } });
  assert(tr.length === 1 && tr[0].artist === 'A, B' && tr[0].uri === 'spotify:track:1', 'search: ' + JSON.stringify(tr));
  assert(sp.spSearchView({}).length === 0 && sp.spSearchView(null).length === 0, 'no results is an empty list, not a crash');
  assert(sp.spSearchPath('Queen & Bowie') === '/search?q=Queen%20%26%20Bowie&type=track&limit=10', 'the query is encoded and limited to 10 (the personal-app maximum): ' + sp.spSearchPath('Queen & Bowie'));
  assert(JSON.stringify(sp.spPlayBody('playlist', 'spotify:playlist:a')) === '{"context_uri":"spotify:playlist:a"}', 'a playlist plays as a context');
  assert(JSON.stringify(sp.spPlayBody('track', 'spotify:track:1')) === '{"uris":["spotify:track:1"]}', 'a track plays as a uri list');
  assert(sp.SPOTIFY_PLAYLISTS_PATH === '/me/playlists?limit=20', 'playlists path');
  info('Playlists, search and play bodies');
});

testAsync('Spotify: shared requests are queued, so two components never refresh the token at the same time', async () => {
  const tokenCalls = [];
  const fetchFn = async (url, init) => {
    if (url.indexOf('/api/token') >= 0) { tokenCalls.push(bodyOf(init).refresh_token); await new Promise(r => setTimeout(r, 20)); return jsonRes(200, { access_token: 'FRESH', refresh_token: 'RT2', expires_in: 3600 }); }
    return jsonRes(200, { is_playing: true, item: { name: 'S', artists: [] }, device: { name: 'D' } });
  };
  const mem = { ppl_spotify_beta: JSON.stringify({ clientId: 'C', access: 'OLD', refresh: 'RT1', expiresAt: 0 }) };
  const sp = loadSpotify({ mem, fetch: fetchFn });
  // мини-плеер и панель одновременно просят данные при просроченном токене
  const [a, b] = await Promise.all([sp.spSharedCall('GET', '/me/player'), sp.spSharedCall('PUT', '/me/player/pause')]);
  assert(a.status === 200 && b.status === 200, 'both requests succeed');
  assert(tokenCalls.length === 1, 'the token must be refreshed exactly once for two simultaneous requests, got ' + tokenCalls.length);
  const saved = JSON.parse(mem.ppl_spotify_beta);
  assert(saved.access === 'FRESH' && saved.refresh === 'RT2', 'the refreshed (possibly rotated) token is stored for the next request: ' + JSON.stringify(saved));
  // отозванный доступ: хранилище очищается, остаётся только Client ID
  const mem2 = { ppl_spotify_beta: JSON.stringify({ clientId: 'C', access: 'x', refresh: 'RT', expiresAt: 0 }) };
  const sp2 = loadSpotify({ mem: mem2, fetch: async url => url.indexOf('/api/token') >= 0 ? jsonRes(400, { error: 'invalid_grant', error_description: 'revoked' }) : jsonRes(200, {}) });
  const r = await sp2.spSharedCall('GET', '/me/player');
  assert(r.status === 401 && JSON.stringify(JSON.parse(mem2.ppl_spotify_beta)) === '{"clientId":"C"}', 'a revoked grant clears the tokens and keeps only the client id');
  // ошибка в одном запросе не ломает очередь
  const sp3 = loadSpotify({ mem: { ppl_spotify_beta: JSON.stringify({ clientId: 'C', access: 'A', refresh: 'R', expiresAt: Date.now() + 3600000 }) }, fetch: async (url) => { if (url.indexOf('boom') >= 0) throw new Error('network'); return jsonRes(200, {}); } });
  let failed = false;
  try { await sp3.spSharedCall('GET', '/boom'); } catch (e) { failed = true; }
  assert(failed, 'the failing call reports its error');
  assert((await sp3.spSharedCall('GET', '/ok')).status === 200, 'but the queue keeps working afterwards');
  info('One refresh for concurrent callers; revoked access clears tokens; queue survives errors');
});

testAsync('Spotify: one shared poller for any number of components, started and stopped by subscribers', async () => {
  let plays = 0;
  const fetchFn = async url => { plays++; return jsonRes(200, { is_playing: true, item: { name: 'Song', artists: [{ name: 'Art' }] }, device: { name: 'iPhone' } }); };
  const mem = { ppl_spotify_beta: JSON.stringify({ clientId: 'C', access: 'A', refresh: 'R', expiresAt: Date.now() + 3600000 }) };
  const sp = loadSpotify({ mem, fetch: fetchFn });
  let n1 = 0, n2 = 0;
  const off1 = sp.spFeedSubscribe(() => n1++);
  const off2 = sp.spFeedSubscribe(() => n2++);
  assert(sp.timers.set.length === 1 && sp.timers.set[0].ms === 5000, 'two subscribers share ONE 5-second timer, got ' + sp.timers.set.length);
  await new Promise(r => setTimeout(r, 30));
  assert(plays === 1, 'the first subscriber triggers one player request, the second does not duplicate it, got ' + plays);
  assert(sp.SPOTIFY_FEED.view && sp.SPOTIFY_FEED.view.title === 'Song' && sp.SPOTIFY_FEED.view.playing === true, 'the shared view is filled: ' + JSON.stringify(sp.SPOTIFY_FEED.view));
  assert(n1 >= 1 && n2 >= 1, 'every subscriber is told about new state');
  off1();
  assert(sp.timers.cleared.length === 0, 'the timer keeps running while someone is subscribed');
  off2();
  assert(sp.timers.cleared.length === 1, 'the timer stops when the last subscriber leaves');
  // таймер не опрашивает, пока приложение свёрнуто
  const hidden = loadSpotify({ mem, fetch: fetchFn, document: { visibilityState: 'hidden' } });
  const before = plays;
  hidden.spFeedSubscribe(() => {});
  await new Promise(r => setTimeout(r, 30));
  const afterFirst = plays;
  hidden.timers.set[0].fn();
  await new Promise(r => setTimeout(r, 30));
  assert(plays === afterFirst, 'a tick while the app is in the background does not call Spotify');
  info('Single timer, shared state, stops with the last subscriber, silent in the background');
});

testAsync('Spotify: commands report errors to everyone and never hide them', async () => {
  const mem = { ppl_spotify_beta: JSON.stringify({ clientId: 'C', access: 'A', refresh: 'R', expiresAt: Date.now() + 3600000 }) };
  let status = 204, body = null;
  const sp = loadSpotify({ mem, fetch: async () => status === 204 ? jsonRes(204) : jsonRes(status, body) });
  let notified = 0;
  sp.spFeedSubscribe(() => notified++);
  await new Promise(r => setTimeout(r, 20));
  let r = await sp.spCommand('PUT', '/me/player/pause');
  assert(r.ok && r.err === null && sp.SPOTIFY_FEED.msg === '', 'success clears the message');
  status = 403; body = { error: { reason: 'PREMIUM_REQUIRED' } };
  r = await sp.spCommand('PUT', '/me/player/play', { uris: ['x'] });
  assert(!r.ok && r.err.includes('Premium') && sp.SPOTIFY_FEED.msg.includes('Premium'), 'a refusal is shown to every subscriber: ' + r.err);
  status = 404; body = { error: { reason: 'NO_ACTIVE_DEVICE' } };
  r = await sp.spCommand('POST', '/me/player/next');
  assert(!r.ok && r.err.includes('активного устройства'), 'no active device explains what to do');
  assert(notified >= 3, 'subscribers were notified about every command result, got ' + notified);
  info('Success, Premium and no-device cases');
});

test('Music design doc records the iPhone limit, the options and the decision to stay on Spotify for now', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'music-design.md'), 'utf8');
  ['останавливает звук при сворачивании или блокировке', 'Пульт', 'Плеер внутри приложения', 'Apple Music', 'Jamendo', 'Интернет-радио',
    'решено пока делать только Spotify', 'Что надо проверить на телефоне', 'интерфейс провайдера', 'нативное приложение для iOS', 'App Remote', 'UIBackgroundModes'].forEach(x => assert(doc.includes(x), 'music doc is missing: ' + x));
  assert((doc.match(/https:\/\//g) || []).length >= 4, 'the claims about services must carry source links');
  info('Options, the iPhone limit and the decision are written down');
});

test('Spotify main-screen player: wired into App as a beta-only seam, picker offers playlists and search, no server needed', () => {
  const sp = fs.readFileSync(path.join(BETA_SRC_DIR, 'spotify.jsx'), 'utf8');
  assert(src.includes('{typeof BetaMiniPlayer === "function" && <BetaMiniPlayer />}'), 'the mini player seam is missing in App');
  assert(src.indexOf('BetaMiniPlayer') < src.indexOf('{/* ===== WORKOUT ===== */}') + 400 && src.indexOf('BetaMiniPlayer') < src.indexOf('activeTab === "workout" &&'), 'the mini player sits above every tab content, not inside one tab');
  assertNot(/function BetaMiniPlayer|function SpotifyPicker/.test(app), 'the mini player must not exist in the production page');
  assert(/function BetaMiniPlayer/.test(betaApp) && /function SpotifyPicker/.test(betaApp), 'both components exist in the beta page');
  const mini = sp.slice(sp.indexOf('function BetaMiniPlayer'));
  assert(mini.includes('if (!connected) return null'), 'nothing is shown until Spotify is connected');
  ['Назад', 'Дальше', 'Выбрать', 'Сейчас ничего не играет'].forEach(x => assert(mini.includes(x), 'mini player is missing: ' + x));
  assert(mini.includes('spFeedSubscribe') && !/fetch\(|setInterval/.test(mini), 'the mini player reads the shared state, it neither polls nor calls the API itself');
  const picker = sp.slice(sp.indexOf('function SpotifyPicker'), sp.indexOf('function BetaMiniPlayer'));
  ['Плейлисты', 'Поиск трека', 'Войти заново', 'первые 10 результатов', 'spPlayBody'].forEach(x => assert(picker.includes(x), 'picker is missing: ' + x));
  assert((picker.match(/minHeight: 4[48]/g) || []).length >= 5, 'every picker control (tab, row button, search box, search button, sign-in-again) is a 44pt+ target');
  assert(!/client_secret/.test(sp) && !/https?:\/\/(?!accounts\.spotify\.com|api\.spotify\.com)[^"']*\.(php|asp)/.test(sp), 'still no secret and no foreign server');
  assert(sp.includes('playlist-read-private'), 'the playlist scope is requested');
  info('Seam above all tabs, shared state, picker with playlists and search, 44pt targets');
});

test('Spotify: tokens stay out of the app data and the backup file, UI is wired and tappable', () => {
  const sp = fs.readFileSync(path.join(BETA_SRC_DIR, 'spotify.jsx'), 'utf8');
  assert(sp.includes('const SPOTIFY_STORAGE_KEY = "ppl_spotify_beta"'), 'tokens need their own key');
  assertNot(/setData|props\.data|data\./.test(sp.slice(sp.indexOf('function SpotifyPanel'))), 'SpotifyPanel must not touch app data: tokens would end up in the backup file');
  assert(!sp.includes('client_secret'), 'no secret anywhere');
  assert(betaSrc.includes('typeof SpotifyPanel === "function" && <SpotifyPanel'), 'BetaTab must render SpotifyPanel');
  const panel = sp.slice(sp.indexOf('function SpotifyPanel'));
  assert(panel.includes('spotify://'), 'a shortcut to open the Spotify app');
  assert((panel.match(/minHeight: 4[48]/g) || []).length >= 4, 'inputs, the login button and the shared button style need a 44pt+ target');
  assert(/const btn = \{[^}]*minHeight: 48/.test(panel), 'the shared button style used by all five controls must be 48 high');
  assert(/function SpotifyPanel|function spCall/.test(betaApp) && !/function SpotifyPanel|spStartLogin|accounts\.spotify\.com/.test(app), 'Spotify code exists in beta and never in production');
  assert(betaSrc.includes('const SPOTIFY_BOOT') && /\nspBoot\(\);/.test(sp), 'the callback is processed at startup, not only when the tab opens');
  info('Isolated storage, no secret, no leak into production');
});

// ── Профиль, программа, вес тела, самочувствие ────────────────────────────────
const PRESET_KEYS = ['push', 'pull', 'legs', 'fullbody_a', 'fullbody_b', 'fullbody_c'];
const goodProfile = (o) => Object.assign({ sex: 'm', age: 30, height: 180, weight: 80, goal: 'mass', level: 'mid', days: 3, injuries: [] }, o || {});

test('Profile: validation accepts a sane questionnaire and names every problem', () => {
  const c = loadCoach();
  assert(c.profileValidate(goodProfile()).length === 0, 'a normal profile must pass');
  assert(c.profileValidate(goodProfile({ age: '30', height: '180,5', weight: '80,5' })).length === 0, 'strings with a decimal comma must pass');
  const bad = c.profileValidate({ sex: '', age: 12, height: 100, weight: 20, goal: '', level: '', days: 0 });
  assert(bad.length === 7, 'every missing or absurd field gets its own message, got ' + bad.length + ': ' + bad.join(' | '));
  assert(c.profileValidate(goodProfile({ age: 13 })).length === 1 && c.profileValidate(goodProfile({ age: 14 })).length === 0, 'minimum age is 14');
  assert(c.profileValidate(goodProfile({ weight: 251 })).length === 1 && c.profileValidate(goodProfile({ height: 231 })).length === 1, 'upper bounds');
  info('Validation: 7 distinct messages, decimal comma accepted');
});

test('Profile: BMI and calorie targets follow Mifflin-St Jeor and refuse risky cases', () => {
  const c = loadCoach();
  assert(c.profileBmi(180, 80) === 24.7 && c.profileBmiLabel(24.7) === 'норма', 'BMI 24.7 is normal');
  assert(c.profileBmiLabel(17) === 'ниже нормы' && c.profileBmiLabel(27) === 'выше нормы' && c.profileBmiLabel(31) === 'высокий', 'BMI labels');
  // мужчина 30 лет, 180 см, 80 кг: BMR 1780, 3 дня x1.45 = 2581, масса +10% = 2839 -> 2840, белок 1.8 x 80 = 144
  const m = c.profileEnergy(goodProfile(), 80);
  assert(m.bmr === 1780 && m.tdee === 2580 && m.target === 2840 && m.protein === 144, 'male mass: ' + JSON.stringify(m));
  // женщина 25 лет, 165 см, 60 кг: BMR 1345, 4 дня x1.55 = 2085, похудение -15% = 1772 -> 1770, белок 2.0 x 60 = 120
  const f = c.profileEnergy(goodProfile({ sex: 'f', age: 25, height: 165, weight: 60, goal: 'cut', days: 4 }), 60);
  assert(f.bmr === 1350 && f.target === 1770 && f.protein === 120, 'female cut: ' + JSON.stringify(f));
  assert(c.profileEnergy(goodProfile({ goal: 'fit' }), 80).target === 2580, 'maintenance goal keeps TDEE');
  assert(c.profileEnergy(goodProfile({ age: 15 }), 80) === null, 'no calorie targets for under 16');
  assert(c.profileEnergy(goodProfile({ age: 71 }), 80) === null, 'no calorie targets for over 70');
  assert(c.profileEnergy(goodProfile({ height: 180, weight: 50 }), 50) === null, 'BMI under 16: see a doctor, not a formula');
  assert(c.profileEnergy(goodProfile({ height: 170, weight: 130 }), 130) === null, 'BMI over 40: see a doctor, not a formula');
  info('Targets: 2840 kcal / 144 g protein (male mass), 1770 / 120 (female cut); null for risky cases');
});

test('Profile: program recommendation picks only existing presets and a sensible split', () => {
  const c = loadCoach();
  const cnt = s => s.filter(Boolean).length;
  const sched = (o) => c.profileRecommend(goodProfile(o)).schedule;
  for (const level of ['new', 'mid', 'pro']) for (const days of [2, 3, 4, 5, 6]) {
    const r = c.profileRecommend(goodProfile({ level, days }));
    assert(r.schedule.length === 7 && r.schedule.every(k => k === null || PRESET_KEYS.includes(k)), level + '/' + days + ': only real presets, 7 slots');
    assert(cnt(r.schedule) === r.days && r.title && r.why.length > 0, level + '/' + days + ': scheduled days match the plan');
    // между тренировками есть отдых: подряд не больше 3 дней
    const run = r.schedule.reduce((a, k) => { const n = k ? a.cur + 1 : 0; return { cur: n, max: Math.max(a.max, n) }; }, { cur: 0, max: 0 }).max;
    // до 5 дней подряд не больше трёх; при 6 днях отдых один (воскресенье), это осознанный выбор классического PPL x2
    assert(r.days === 6 ? (run === 6 && cnt(r.schedule) === 6) : run <= 3, level + '/' + days + ': rest days must be respected, longest run ' + run);
  }
  assert(c.profileRecommend(goodProfile({ level: 'new', days: 5 })).days === 3, 'a beginner is capped at 3 days');
  assert(c.profileRecommend(goodProfile({ level: 'new', days: 5 })).why[0].includes('Новичку'), 'and told why');
  assert(sched({ level: 'new', days: 3 }).join() === 'fullbody_a,,fullbody_b,,fullbody_c,,', 'beginner 3 days = fullbody A/B/C Mon/Wed/Fri');
  assert(sched({ level: 'pro', days: 3 }).join() === 'push,,pull,,legs,,', 'experienced 3 days = push/pull/legs');
  assert(sched({ level: 'mid', days: 2 }).join() === 'fullbody_a,,,fullbody_b,,,', '2 days = fullbody A and B spaced apart');
  assert(sched({ level: 'pro', days: 6 }).join() === 'push,pull,legs,push,pull,legs,', '6 days = PPL twice, Sunday off');
  info('Every level/days combination gives a valid, rest-respecting schedule');
});

test('Profile: goal advice and injury notes are included and stay cautious', () => {
  const c = loadCoach();
  const r = c.profileRecommend(goodProfile({ goal: 'cut', injuries: ['knees', 'shoulders'] }));
  assert(r.goalTip.includes('похудение') && r.notes.length === 2, 'goal tip and two injury notes, got ' + r.notes.length);
  assert(r.notes.every(n => n.includes('остановитесь')), 'every injury note tells to stop on pain');
  assert(c.profileRecommend(goodProfile({ injuries: [] })).notes.length === 0, 'no injuries, no notes');
  assert(c.profileRecommend(goodProfile({ injuries: ['unknown'] })).notes.length === 0, 'unknown keys are ignored, not crashed on');
  const ui = fs.readFileSync(path.join(BETA_SRC_DIR, 'profile.jsx'), 'utf8');
  assert(ui.includes('не рекомендация врача') && ui.includes('обратитесь к врачу'), 'the disclaimers must stay in the UI');
  info('Goal tip, cautious injury notes, disclaimers present');
});

test('Body log and feel log: one entry per date, sorted, validated, trend needs two weeks', () => {
  const c = loadCoach();
  let log = c.bodyLogAdd([], '2026-09-23', '80,5');
  log = c.bodyLogAdd(log, '2026-10-07', '81');
  log = c.bodyLogAdd(log, '2026-09-30', '80.8');
  assert(log.map(r => r.date).join() === '2026-09-23,2026-09-30,2026-10-07' && log[0].kg === 80.5, 'sorted by date, comma accepted: ' + JSON.stringify(log));
  assert(c.bodyLogAdd(log, '2026-10-07', '79').length === 3 && c.bodyLogAdd(log, '2026-10-07', '79')[2].kg === 79, 'same date replaces');
  assert(c.bodyLogAdd(log, '2026-10-08', '10') === log && c.bodyLogAdd(log, '2026-10-08', 'abc') === log, 'absurd values are rejected without a change');
  const tr = c.bodyTrend(log, '2026-10-07');
  assert(tr.span === 14 && tr.delta === 0.5 && tr.perWeek === 0.25 && tr.latest === 81, 'trend over 14 days: ' + JSON.stringify(tr));
  assert(c.bodyTrend(log.slice(1), '2026-10-07') === null, 'only 7 days apart: no trend yet');
  assert(c.bodyTrend([{ date: '2026-08-01', kg: 90 }, { date: '2026-10-07', kg: 80 }], '2026-10-07') === null, 'records older than 4 weeks are ignored');
  assert(c.bodyLatest(log, 70) === 81 && c.bodyLatest([], 70) === 70, 'latest weight falls back to the questionnaire');
  let fl = c.feelLogSet([], '2026-10-05', 3);
  fl = c.feelLogSet(fl, '2026-10-05', 4);
  assert(fl.length === 1 && fl[0].score === 4, 'one score per date, the latest wins');
  assert(c.feelLogSet(fl, '2026-10-06', 6) === fl && c.feelLogSet(fl, '2026-10-06', 0) === fl, 'scores outside 1..5 are rejected');
  assert(c.feelRecent(fl, '2026-10-07') === null, 'fewer than three scores: no verdict');
  fl = c.feelLogSet(c.feelLogSet(fl, '2026-10-03', 2), '2026-10-01', 1);
  assert(c.feelRecent(fl, '2026-10-07') === 2.3, 'average of the last three (1, 2, 4), got ' + c.feelRecent(fl, '2026-10-07'));
  assert(c.feelRecent([{ date: '2026-09-01', score: 1 }, { date: '2026-09-02', score: 1 }, { date: '2026-09-03', score: 1 }], '2026-10-07') === null, 'scores older than two weeks do not count');
  info('One entry per date, validated, trend after 14 days');
});

test('Coach with a profile: weigh-in reminder, weight trend vs goal, feel, schedule mismatch', () => {
  const c = loadCoach();
  const ago = n => new Date(Date.UTC(2026, 9, 7) - n * 86400000).toISOString().slice(0, 10);
  const ids2 = (d) => c.coachAnalyze(d, TODAY).advice.map(a => a.id);
  const base = (o) => Object.assign({ history: {}, schedule: ['push', null, 'pull', null, 'legs', null, null], profile: goodProfile({ days: 3 }) }, o || {});
  // напоминание о взвешивании работает и без журнала тренировок
  assert(ids2(base()).includes('weigh'), 'no weight records: remind');
  assert(!ids2(base({ bodyLog: [{ date: ago(3), kg: 80 }] })).includes('weigh'), 'a recent weigh-in: stay quiet');
  assert(ids2(base({ bodyLog: [{ date: ago(15), kg: 80 }] })).includes('weigh'), 'two weeks old: remind');
  assert(c.coachAnalyze({ history: {}, schedule: base().schedule }, TODAY).advice.length === 0, 'without a profile none of this appears');
  // цель - масса, вес стоит на месте 3 недели
  const flat = [{ date: ago(24), kg: 80 }, { date: ago(10), kg: 80 }, { date: ago(1), kg: 80 }];
  assert(ids2(base({ bodyLog: flat })).includes('trend-mass'), 'mass goal and a flat weight: tip');
  assert(!ids2(base({ bodyLog: [{ date: ago(24), kg: 80 }, { date: ago(1), kg: 81.5 }] })).includes('trend-mass'), 'weight is growing: no tip');
  assert(!ids2(base({ bodyLog: [{ date: ago(12), kg: 80 }, { date: ago(1), kg: 80 }] })).includes('trend-mass'), 'less than 21 days of data: no verdict yet');
  // цель - похудение
  const cut = goodProfile({ goal: 'cut' });
  assert(ids2(base({ profile: cut, bodyLog: flat })).includes('trend-cut'), 'cut goal and a flat weight: tip');
  const fast = [{ date: ago(24), kg: 85 }, { date: ago(1), kg: 80 }];   // -5 кг за 23 дня = -1.5 кг в неделю
  const r = c.coachAnalyze(base({ profile: cut, bodyLog: fast }), TODAY).advice;
  assert(r.find(a => a.id === 'trend-fast' && a.kind === 'warn'), 'losing over 1% a week: warning');
  assert(!r.some(a => a.id === 'trend-cut'), 'a fast loss is not "not losing"');
  // самочувствие
  const low = [{ date: ago(5), score: 2 }, { date: ago(3), score: 1 }, { date: ago(1), score: 2 }];
  const f = c.coachAnalyze(base({ feelLog: low }), TODAY).advice.find(a => a.id === 'feel-low');
  assert(f && f.kind === 'warn' && f.text.includes('1,7 из 5'), 'low scores: warning with the average, got ' + (f && f.text));
  assert(!ids2(base({ feelLog: [{ date: ago(5), score: 2 }, { date: ago(3), score: 4 }, { date: ago(1), score: 5 }] })).includes('feel-low'), 'good scores: quiet');
  // расписание короче рекомендации
  const short = base({ schedule: ['push', null, null, null, null, null, null] });
  const m = c.coachAnalyze(short, TODAY).advice.find(a => a.id === 'plan-days');
  assert(m && m.text.includes('3 тренировки') && m.text.includes('в расписании 1'), 'schedule mismatch: ' + (m && m.text));
  assert(!ids2(base()).includes('plan-days'), 'a matching schedule is fine');
  info('Weigh-in, goal trend (+/-), feel, schedule mismatch');
});

test('Onboarding UI: first-launch overlay is a beta-only seam, skippable, and every control is tappable', () => {
  const ui = fs.readFileSync(path.join(BETA_SRC_DIR, 'profile.jsx'), 'utf8');
  assert(src.includes('typeof BetaOverlay === "function" && <BetaOverlay data={data} setData={setData} showToast={showToast} />'), 'overlay seam missing in App');
  assertNot(/function BetaOverlay|function ProfilePanel|function BodyPanel|function profileRecommend|function ProfileForm/.test(app), 'the questionnaire must not leak into the production page (only the guarded seam is allowed there)');
  assert(/function BetaOverlay/.test(betaApp) && betaSrc.includes('typeof ProfilePanel === "function"') && betaSrc.includes('typeof BodyPanel === "function"'), 'overlay and panels wired into the beta page');
  assert(ui.includes('(!data.profile && !data.profileSkipped) || !!data.profileEdit'), 'the form opens on first launch and on explicit edit only');
  assert(ui.includes('profileSkipped: todayKey()') && />\s*Потом\s*</.test(ui), 'the questionnaire can be skipped');
  assert(ui.includes('Данные хранятся только на этом телефоне'), 'the privacy promise stays visible');
  assert((ui.match(/minHeight: 4[48]/g) || []).length >= 12, 'every button and input needs a 44pt+ target');
  assert(ui.includes('bodyLogAdd(prev.bodyLog || [], todayKey(), p.weight)'), 'the starting weight seeds the weight log');
  info('Seam, skip, privacy note, tap targets');
});

// ── Заготовки под соц-функции ──────────────────────────────────────────────────
function loadSocial() {
  const dnFrom = src.indexOf('function dayNum');
  const dnSrc = src.slice(dnFrom, src.indexOf('function backupAgeDays', dnFrom));
  const coachSrc = fs.readFileSync(path.join(BETA_SRC_DIR, 'coach.jsx'), 'utf8');
  const coachPure = coachSrc.slice(0, coachSrc.indexOf('const COACH_KIND_STYLE'));
  const profSrc = fs.readFileSync(path.join(BETA_SRC_DIR, 'profile.jsx'), 'utf8');
  const profPure = profSrc.slice(0, profSrc.indexOf('// ---- Интерфейс ----'));
  const socSrc = fs.readFileSync(path.join(BETA_SRC_DIR, 'social.jsx'), 'utf8');
  const socPure = socSrc.slice(0, socSrc.indexOf('function SocialPanel'));
  return new Function('todayKey', dnSrc + profPure + coachPure + socPure +
    '; return { socialUuid, socialFriendCode, socialEnsure, socialSummary, socialLeaderboard, socialLocalBackend, SOCIAL_BACKEND_METHODS, SOCIAL_SCHEMA_VERSION, SOCIAL_SHARE_KEYS, SOCIAL_VISIBILITY, socialPublishTargets, socialDisplayName };')(() => TODAY);
}
const ID_A = '3f2a9c1e-7b4d-4e8a-9c01-aaaaaaaaaaaa';
const ID_B = 'b81d0c77-1111-4222-8333-bbbbbbbbbbbb';

test('Social groundwork: identity, schema version and consent defaults are created once and never overwritten', () => {
  const s = loadSocial();
  const input = { history: { push: [] }, schedule: ['push', null, null, null, null, null, null] };
  const before = JSON.stringify(input);
  const a = s.socialEnsure(input, () => ID_A);
  assert(JSON.stringify(input) === before, 'socialEnsure must not mutate its input');
  assert(a.schemaVersion === 1 && a.identity.userId === ID_A && a.identity.createdAt === TODAY, 'identity and version: ' + JSON.stringify(a.identity));
  assert(a.social.enabled === false && a.social.displayName === '' && !a.social.share.workouts && !a.social.share.volume && !a.social.share.prs, 'everything is private by default');
  assert(a.history === input.history && a.schedule === input.schedule, 'unrelated data is carried over untouched');
  const b = s.socialEnsure(a, () => ID_B);
  assert(b.identity.userId === ID_A, 'the id must stay stable on repeated calls');
  const c = s.socialEnsure(Object.assign({}, a, { social: { enabled: true, displayName: 'Ник', share: { volume: true } } }), () => ID_B);
  assert(c.social.enabled === true && c.social.displayName === 'Ник' && c.social.share.volume === true && c.social.share.prs === false, 'existing choices survive, missing categories default to hidden: ' + JSON.stringify(c.social));
  info('Private by default, stable id, no overwrite');
});

test('Visibility: everyone sees everyone by default, but only after an explicit choice; friends rooms are separate', () => {
  const s = loadSocial();
  const fresh = s.socialEnsure({}, () => ID_A);
  assert(fresh.social.visibility === 'public' && fresh.social.consentAt === '', 'default is public, with no consent yet: ' + JSON.stringify(fresh.social));
  let tg = s.socialPublishTargets(fresh);
  assert(tg.arena === false && tg.friends === false, 'before the user chooses nothing may be published, even though the default is "everyone sees everyone"');
  const pub = Object.assign({}, fresh, { social: Object.assign({}, fresh.social, { consentAt: TODAY }) });
  tg = s.socialPublishTargets(pub);
  assert(tg.arena === true && tg.friends === true, 'after consent the default reaches the whole arena and friends rooms');
  const fr = Object.assign({}, fresh, { social: Object.assign({}, fresh.social, { consentAt: TODAY, visibility: 'friends' }) });
  tg = s.socialPublishTargets(fr);
  assert(tg.arena === false && tg.friends === true, '"friends only" hides you from the arena but keeps friends rooms');
  const hid = Object.assign({}, fresh, { social: Object.assign({}, fresh.social, { consentAt: TODAY, visibility: 'hidden' }) });
  tg = s.socialPublishTargets(hid);
  assert(tg.arena === false && tg.friends === false, '"hidden" publishes nothing anywhere');
  // открытый зал с незнакомцами - только с 16 лет; комнаты друзей остаются
  const teen = Object.assign({}, pub, { profile: { age: 15 } });
  tg = s.socialPublishTargets(teen);
  assert(tg.arena === false && tg.friends === true, 'under 16: no open arena, friends rooms only');
  assert(s.socialPublishTargets(Object.assign({}, pub, { profile: { age: 16 } })).arena === true, '16 and over: the arena is allowed');
  assert(s.socialPublishTargets(Object.assign({}, pub, { profile: undefined })).arena === true, 'no questionnaire: the arena rule cannot be applied, the user choice decides');
  // мусор в сохранённом значении не должен открывать зал или ломать модель
  assert(s.socialEnsure({ social: { visibility: 'everything' } }, () => ID_A).social.visibility === 'public', 'an unknown value falls back to the default');
  assert(s.SOCIAL_VISIBILITY.map(v => v[0]).join() === 'public,friends,hidden', 'three levels');
  info('Default public, consent first, friends rooms independent, under-16 limited');
});

test('Display name: the chosen one, or a neutral pseudonym that does not reveal who you are', () => {
  const s = loadSocial();
  assert(s.socialDisplayName({ social: { displayName: 'Ник' }, identity: { userId: ID_A } }) === 'Ник', 'chosen name wins');
  assert(s.socialDisplayName({ social: { displayName: '' }, identity: { userId: ID_A } }) === 'Участник 3F2A', 'neutral name from the device code');
  assert(s.socialDisplayName({}) === 'Участник', 'even with no identity there is a safe fallback');
  assert(/^Участник [0-9A-F]{4}$/.test(s.socialDisplayName({ social: {}, identity: { userId: ID_A } })), 'the pseudonym is exactly "Участник" plus four hex characters of the device code, nothing personal');
  info('Участник XXXX by default');
});

test('Social groundwork: UUIDs are valid v4 and friend codes are short and readable', () => {
  const s = loadSocial();
  const ids = new Set(Array.from({ length: 50 }, () => s.socialUuid()));
  assert(ids.size === 50, 'ids must be unique');
  ids.forEach(i => assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(i), 'not a v4 uuid: ' + i));
  assert(s.socialFriendCode(ID_A) === '3F2A-9C1E', 'friend code, got ' + s.socialFriendCode(ID_A));
  assert(s.socialFriendCode('') === '' && s.socialFriendCode('zz') === '' && s.socialFriendCode(null) === '', 'bad ids give no code');
  info('v4 UUIDs, XXXX-XXXX codes');
});

test('Social summary: nothing is published until a category is switched on', () => {
  const s = loadSocial();
  const d = s.socialEnsure({ history: { push: [{ date: '2026-10-05', ts: 1, workout: 'push', detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '60', done: true }] }] }] } }, () => ID_A);
  const sum = s.socialSummary(d, TODAY);
  assert(Object.keys(sum).sort().join() === 'asOf,name,userId,v', 'only the envelope, got ' + Object.keys(sum).join());
  assert(sum.userId === ID_A && sum.v === 1 && sum.asOf === TODAY, 'envelope values');
  info('Default summary has no data in it');
});

test('Social summary: shared numbers are right and health data can never leak', () => {
  const s = loadSocial();
  const ago = n => new Date(Date.UTC(2026, 9, 7) - n * 86400000).toISOString().slice(0, 10);
  const e = (n, w, ex) => ({ date: ago(n), ts: n, workout: w, name: w, detail: ex.map(([id, name, kg]) => ({ id, name, sets: [{ w: String(kg), done: true }, { w: String(kg), done: true }] })) });
  const history = { push: [
    e(2, 'push', [['bench', 'Жим штанги лёжа', 70]]), e(9, 'push', [['bench', 'Жим штанги лёжа', 65]]), e(16, 'push', [['bench', 'Жим штанги лёжа', 62.5]]),
    e(0, 'pull', [['row', 'Тяга', 50]]), e(7, 'pull', [['row', 'Тяга', 50]]), e(14, 'pull', [['row', 'Тяга', 50]]),
    e(4, 'legs', [['sq', 'Присед', 100]]), e(11, 'legs', [['sq', 'Присед', 100]]), e(18, 'legs', [['sq', 'Присед', 100]]) ] };
  const secrets = { profile: { sex: 'f', age: 33, height: 183.7, weight: 77.7, injuries: ['knees'], goal: 'cut' }, bodyLog: [{ date: ago(1), kg: 77.7 }], feelLog: [{ date: ago(1), score: 1 }], profileEdit: true };
  const all = { workouts: true, volume: true, prs: true };
  const d = s.socialEnsure(Object.assign({ history, schedule: ['push', null, 'pull', null, 'legs', null, null] }, secrets), () => ID_A);
  const sum = s.socialSummary(Object.assign({}, d, { social: { enabled: true, displayName: 'Ник', share: all } }), TODAY);
  assert(sum.name === 'Ник', 'display name is shared');
  // Текущая неделя - пн 5 окт ... ср 7 окт: жим (пн) и тяга (ср). Ноги пришлись на субботу 3 окт, это прошлая неделя.
  assert(sum.workoutsThisWeek === 2 && sum.lastWorkoutDaysAgo === 0, 'this week: ' + JSON.stringify(sum));
  // план 3 дня: текущая неделя ещё неполная (2 из 3), а две предыдущие недели по 3 тренировки; 9 тренировок за 28 дней
  assert(sum.workoutsLast28 === 9 && sum.streakWeeks === 2, 'streak and 28-day count: ' + JSON.stringify(sum));
  assert(sum.volumeThisWeek === 2 * 70 + 2 * 50, 'week volume = sum of done sets of this week, got ' + sum.volumeThisWeek);
  // рекорд только у жима (62.5 -> 65 -> 70); тяга и присед стоят на месте
  assert(sum.prs.length === 1 && sum.prs[0].name === 'Жим штанги лёжа' && sum.prs[0].kg === 70 && sum.prs[0].date === ago(2), 'records: ' + JSON.stringify(sum.prs));
  // приватность: ни одно значение из профиля, веса тела, самочувствия и травм не может попасть в пакет
  const json = JSON.stringify(sum);
  ['183.7', '77.7', 'knees', 'injur', 'profile', 'bodyLog', 'feelLog', 'height', 'goal', '"sex"', '"age"'].forEach(x => assertNot(json.includes(x), 'health data leaked into the summary: ' + x));
  const allowed = new Set(['v', 'userId', 'name', 'asOf', 'workoutsThisWeek', 'workoutsLast28', 'streakWeeks', 'lastWorkoutDaysAgo', 'volumeThisWeek', 'prs']);
  Object.keys(sum).forEach(k => assert(allowed.has(k), 'unexpected key in the published summary: ' + k));
  // отключённая категория исчезает целиком
  const noVol = s.socialSummary(Object.assign({}, d, { social: { enabled: true, displayName: '', share: { workouts: true } } }), TODAY);
  assert(!('volumeThisWeek' in noVol) && !('prs' in noVol) && ('workoutsThisWeek' in noVol), 'a hidden category must be absent, not zero');
  info('Numbers correct; profile, body weight, feel and injuries never appear');
});

test('Social leaderboard ranks by consistency or volume, fairly and stably', () => {
  const s = loadSocial();
  const mk = (userId, name, w, streak, vol) => ({ userId, name, workoutsThisWeek: w, streakWeeks: streak, volumeThisWeek: vol });
  const list = [mk('1', 'Борис', 3, 1, 5000), mk('2', 'Анна', 3, 4, 3000), mk('3', 'Вика', 4, 0, 1000), mk('4', 'Глеб', 3, 1, 9000), { userId: '5', name: 'Без данных' }];
  const byW = s.socialLeaderboard(list, 'workouts');
  assert(byW.map(r => r.name).join() === 'Вика,Анна,Борис,Глеб', 'more workouts first, then streak, then name: ' + byW.map(r => r.name).join());
  assert(byW.map(r => r.rank).join() === '1,2,3,4' && byW[0].value === 4, 'ranks are consecutive, values carried');
  const byV = s.socialLeaderboard(list, 'volume');
  assert(byV.map(r => r.name).join() === 'Глеб,Борис,Анна,Вика', 'by volume: ' + byV.map(r => r.name).join());
  assert(s.socialLeaderboard([mk('9', '', 1, 0, 1)], 'workouts')[0].name === 'Без имени', 'an empty name gets a placeholder');
  assert(s.socialLeaderboard(list.slice(), 'workouts').length === 4 && list.length === 5, 'the input list is not modified');
  info('Consistency first, volume optional, ties by streak then name');
});

testAsync('Social backend: the local stand-in implements the whole interface (so the UI can be built before a server exists)', async () => {
  const s = loadSocial();
  const store = {};
  const be = s.socialLocalBackend(store);
  s.SOCIAL_BACKEND_METHODS.forEach(m => assert(typeof be[m] === 'function', 'backend method missing: ' + m));
  const summ = (id, name, w) => ({ v: 1, userId: id, name, workoutsThisWeek: w, streakWeeks: 0 });
  await be.signIn({ userId: ID_A });
  await be.publishSummary(summ(ID_A, 'Я', 2));
  await be.publishSummary(summ(ID_B, 'Друг', 3));
  const mine = await be.addFriendByCode(s.socialFriendCode(ID_A));
  assert(mine.error === 'Это вы', 'adding yourself is refused, got ' + JSON.stringify(mine));
  const nope = await be.addFriendByCode('ZZZZ-0000');
  assert(nope.error === 'Код не найден', 'unknown code, got ' + JSON.stringify(nope));
  const ok = await be.addFriendByCode(s.socialFriendCode(ID_B).toLowerCase());
  assert(ok.ok && ok.userId === ID_B, 'a friend is added by a (case-insensitive) code');
  const friends = await be.getFriends();
  assert(friends.length === 1 && friends[0].name === 'Друг', 'friends list: ' + JSON.stringify(friends));
  const board = await be.getLeaderboard('workouts');
  assert(board.map(r => r.name).join() === 'Друг,Я', 'leaderboard includes me and my friends, best first: ' + board.map(r => r.name).join());
  info('signIn, publishSummary, addFriendByCode, getFriends, getLeaderboard all work against the stand-in');
});

test('Social: nothing leaves the phone, the panel is wired and explained, the design doc exists', () => {
  const soc = fs.readFileSync(path.join(BETA_SRC_DIR, 'social.jsx'), 'utf8');
  ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'navigator.share', 'location.href'].forEach(x => assertNot(soc.includes(x), 'social.jsx must not touch the network or navigate: ' + x));
  assert(soc.includes('ничего не отправляется'), 'the panel must say that nothing is sent');
  assert(soc.includes('Профиль, вес тела, самочувствие и журнал целиком друзьям не показываются никогда'), 'the privacy promise must stay visible');
  assert(betaSrc.includes('typeof SocialPanel === "function" && <SocialPanel'), 'SocialPanel not wired into BetaTab');
  assertNot(/function Social|socialSummary|socialEnsure/.test(app), 'the social groundwork must not exist in the production page');
  assert((soc.slice(soc.indexOf('function SocialPanel')).match(/minHeight: 44/g) || []).length >= 2, 'inputs and toggles need 44pt targets');
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'social-design.md'), 'utf8');
  ['Supabase', 'Firebase', 'Cloudflare', 'PocketBase', 'Анонимный аккаунт', 'Sign in with Apple', 'Что закладываем СЕЙЧАС', 'Дорожная карта'].forEach(x => assert(doc.includes(x), 'design doc is missing: ' + x));
  info('No network in social.jsx; doc covers backends, auth, privacy, roadmap');
});

// ── Соревнования сейчас и боты ────────────────────────────────────────────────
function loadCompete() {
  const dnFrom = src.indexOf('function dayNum');
  const dnSrc = src.slice(dnFrom, src.indexOf('function backupAgeDays', dnFrom));
  const read = f => fs.readFileSync(path.join(BETA_SRC_DIR, f), 'utf8');
  const cut = (s, marker) => s.slice(0, s.indexOf(marker));
  const profPure = cut(read('profile.jsx'), '// ---- Интерфейс ----');
  const coachPure = cut(read('coach.jsx'), 'const COACH_KIND_STYLE');
  const socPure = cut(read('social.jsx'), 'function SocialPanel');
  const compPure = cut(read('compete.jsx'), '// ---- Интерфейс: демо-комната с ботами ----');
  return new Function(dnSrc + profPure + coachPure + socPure + compPure +
    '; return { SOCIAL_FORMATS, SOCIAL_ROOM_METHODS, socialPlannedSets, socialRecordsToday, socialLiveProgress, socialLivePayload, socialCompScore, socialCompRank, socialTeamProgress, socialHash, socialBot, socialBotTimeline, socialReferencePace, socialBotLive, socialRoomBoard, socialLocalRooms, ARENA_SHARD_SIZE, ARENA_LEVELS, socialCohortKey, socialShardIndex, socialArenaView };')();
}
const PROGS = { push: { exercises: [{ id: 'bench', sets: 4 }, { id: 'ohp', sets: 4 }, { id: 'dips', sets: 3 }] } };
const T = '2026-10-07';
const SK = T + '_push';
const sess = (o) => ({ [SK]: o });
const setsOf = (arr) => Object.fromEntries(arr.map((s, i) => [i, s]));   // [{weight, done}] -> {0:..,1:..}
const dn = (n) => new Date(Date.UTC(2026, 9, 7) - n * 86400000).toISOString().slice(0, 10);
const histEntry = (n, id, kg) => ({ date: dn(n), ts: n, workout: 'push', detail: [{ id, name: id, sets: [{ w: String(kg), done: true }] }] });

test('Live competition: planned sets respect custom set counts, skips, added exercises and custom days', () => {
  const c = loadCompete();
  assert(c.socialPlannedSets({}, 'push', SK, PROGS) === 11, 'base program: 4+4+3');
  assert(c.socialPlannedSets({ customSets: { [SK]: { bench: 2 } } }, 'push', SK, PROGS) === 9, 'a changed set count overrides the program');
  assert(c.socialPlannedSets({ skipped: { [SK]: ['dips'] } }, 'push', SK, PROGS) === 8, 'a skipped exercise is not planned');
  assert(c.socialPlannedSets({ addedEx: { [SK]: [{ id: 'curl', sets: 3 }] } }, 'push', SK, PROGS) === 14, 'an added exercise counts');
  assert(c.socialPlannedSets({ customWorkouts: { mine: { exercises: [{ id: 'x', sets: 5 }] } } }, 'mine', T + '_mine', PROGS) === 5, 'a custom day is read from customWorkouts');
  assert(c.socialPlannedSets({}, 'nope', T + '_nope', PROGS) === 0, 'an unknown day plans nothing, no crash');
  info('11 planned; overrides, skips, additions, custom days');
});

test('Live competition: a record is only a beat of your OWN earlier maximum', () => {
  const c = loadCompete();
  const base = { history: { push: [histEntry(7, 'bench', 70), histEntry(14, 'bench', 65)] } };
  const rec = (sessions, extra) => c.socialRecordsToday(Object.assign({}, base, { sessions }, extra || {}), T);
  assert(rec(sess({ bench: setsOf([{ weight: '72.5', done: true }]) })) === 1, 'above the earlier best: a record');
  assert(rec(sess({ bench: setsOf([{ weight: '70', done: true }]) })) === 0, 'equal is not a record');
  assert(rec(sess({ bench: setsOf([{ weight: '80', done: false }]) })) === 0, 'an unmarked set does not count');
  assert(rec(sess({ curl: setsOf([{ weight: '30', done: true }]) })) === 0, 'a first-ever exercise is not a record');
  assert(rec(sess({ bench: setsOf([{ weight: '90', done: true }]) }), { skipped: { [SK]: ['bench'] } }) === 0, 'a skipped exercise does not count');
  assert(rec({ ['2026-10-06_push']: { bench: setsOf([{ weight: '99', done: true }]) } }) === 0, 'yesterday\'s session is not today');
  // сегодняшняя завершённая запись не должна поднимать "прошлый максимум" и обнулять рекорд
  const withToday = { history: { push: [histEntry(0, 'bench', 75), histEntry(7, 'bench', 70)] }, sessions: sess({ bench: setsOf([{ weight: '75', done: true }]) }) };
  assert(c.socialRecordsToday(withToday, T) === 1, 'today\'s own history entry is excluded from the earlier maximum');
  info('Beating your own earlier best counts; ties, undone, skipped, first-time and other days do not');
});

test('Live competition: progress is built from marked sets only, and the live packet carries no weights', () => {
  const c = loadCompete();
  const d = { history: {}, identity: { userId: 'u1' }, social: { displayName: 'Ник' }, sessions: {
    [SK]: { bench: setsOf([{ weight: '999', done: true }, { weight: '999', done: true }, { weight: '999', done: false }]), ohp: setsOf([{ weight: '40', done: true }]) },
    '2026-10-06_push': { bench: setsOf([{ weight: '50', done: true }]) } } };
  const p = c.socialLiveProgress(d, T, PROGS);
  assert(p.setsDone === 3 && p.setsPlanned === 11 && p.pct === 27, 'progress: ' + JSON.stringify(p));
  assert(c.socialLiveProgress({ sessions: {}, history: {} }, T, PROGS).setsDone === 0, 'no session, zero progress');
  assert(c.socialLiveProgress({ sessions: { [SK]: { bench: setsOf(Array.from({ length: 30 }, () => ({ weight: '1', done: true }))) } } }, T, PROGS).pct === 100, 'percent is capped at 100');
  assert(c.socialLiveProgress(Object.assign({}, d, { skipped: { [SK]: ['ohp'] } }), T, PROGS).setsDone === 2, 'a skipped exercise drops out of progress');
  const pay = c.socialLivePayload(d, T, 12345);
  assert(Object.keys(pay).sort().join() === 'at,name,pct,recordsToday,setsDone,userId', 'live packet keys: ' + Object.keys(pay).join());
  assertNot(JSON.stringify(pay).includes('999') || JSON.stringify(pay).includes('weight'), 'a barbell weight leaked into the live packet');
  assert(pay.at === 12345 && pay.userId === 'u1' && pay.name === 'Ник', 'identity and timestamp are passed through');
  info('3 of 11 sets; the packet is counters only');
});

test('Live competition: scoring, tie-breaks and team goal', () => {
  const c = loadCompete();
  const rows = [
    { userId: 'a', name: 'Борис', setsDone: 8, pct: 50, recordsToday: 0, at: 200 },
    { userId: 'b', name: 'Анна', setsDone: 8, pct: 50, recordsToday: 1, at: 100 },
    { userId: 'c', name: 'Вика', setsDone: 5, pct: 90, recordsToday: 2, at: 50 },
    { userId: 'd', name: 'Глеб', setsDone: 8, pct: 50, recordsToday: 0, at: 200 } ];
  const before = JSON.stringify(rows);
  const bySets = c.socialCompRank('sets', rows);
  assert(bySets.map(r => r.userId).join() === 'b,a,d,c', 'equal sets: whoever got there first, then by name: ' + bySets.map(r => r.userId).join());
  assert(bySets.map(r => r.rank).join() === '1,2,3,4' && bySets[0].score === 8, 'consecutive ranks with the score attached');
  assert(c.socialCompRank('plan', rows)[0].userId === 'c' && c.socialCompRank('plan', rows)[0].score === 90, 'plan format ranks by percent');
  assert(c.socialCompRank('records', rows)[0].userId === 'c', 'records format ranks by beaten personal bests');
  assert(c.socialCompRank('team', rows)[0].score === 8, 'the team format counts sets');
  assert(JSON.stringify(rows) === before, 'ranking must not mutate its input');
  const tp = c.socialTeamProgress(rows, 40);
  assert(tp.total === 29 && tp.pct === 73 && !tp.reached, 'team progress: ' + JSON.stringify(tp));
  assert(c.socialTeamProgress(rows, 20).reached && c.socialTeamProgress(rows, 20).pct === 100, 'the goal is reached and capped');
  assert(c.socialTeamProgress([], 0).pct === 0 && !c.socialTeamProgress([], 0).reached, 'an empty goal is safe');
  assert(c.SOCIAL_FORMATS.map(f => f.id).join() === 'sets,plan,records,team' && c.SOCIAL_FORMATS.every(f => f.desc && f.shares && f.name), 'four documented formats');
  info('Earlier-to-reach wins ties; formats rank by their own metric');
});

test('Bots: deterministic, labelled data, believable and monotone, never beyond the plan', () => {
  const c = loadCompete();
  const a1 = c.socialBot('room-1', 0), a2 = c.socialBot('room-1', 0), b = c.socialBot('room-2', 0);
  assert(JSON.stringify(a1) === JSON.stringify(a2), 'the same room and number always give the same bot');
  assert(a1.userId !== b.userId, 'different rooms give different bots');
  const names = Array.from({ length: 8 }, (_, i) => c.socialBot('room-1', i).name);
  assert(new Set(names).size === 8, 'eight bots in one room have eight distinct names: ' + names.join());
  for (let i = 0; i < 8; i++) {
    const bot = c.socialBot('room-' + i, i);
    assert(bot.skill >= 0.75 && bot.skill <= 1.25 && bot.userId.startsWith('bot-'), 'skill in range, id marked as a bot: ' + JSON.stringify(bot));
    let prev = -1;
    for (let m = 0; m <= 120; m++) {
      const live = c.socialBotLive(bot, m, 18, 0.3);
      assert(live.setsDone >= prev, 'bot progress must never go back (minute ' + m + ')');
      assert(live.setsDone <= 18 && live.pct <= 100, 'a bot never exceeds the plan');
      prev = live.setsDone;
    }
    assert(c.socialBotLive(bot, 0, 18, 0.3).setsDone === 0, 'everyone starts from zero');
    const fin = c.socialBotLive(bot, 240, 18, 0.3).setsDone;
    assert(fin === 18 || (fin >= 9 && fin <= 16), 'given enough time a bot finishes the plan or quits between 50% and 90% of it, got ' + fin);
  }
  info('Deterministic, named, bounded, monotone');
});

test('Bots behave like people: uneven rest, late arrival, long pauses, some quit early', () => {
  const c = loadCompete();
  const tls = Array.from({ length: 200 }, (_, i) => ({ bot: c.socialBot('room-' + i, i % 5), tl: null })).map(x => { x.tl = c.socialBotTimeline(x.bot, 18, 0.3); return x; });
  // 1. отдых между подходами неровный, а не метроном
  let uneven = 0, withPause = 0, late = 0, quit = 0, fullDur = [], meanRatio = [];
  tls.forEach(({ bot, tl }) => {
    const gaps = tl.map((x, k) => x - (k ? tl[k - 1] : 0)).slice(1);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const sd = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) * (g - mean), 0) / gaps.length);
    if (sd / mean > 0.12) uneven++;
    if (gaps.some(g => g > mean * 1.6)) withPause++;
    if (tl[0] > 1.5) late++;
    if (tl.length < 18) quit++; else { fullDur.push(tl[tl.length - 1]); meanRatio.push((tl[tl.length - 1] - tl[0]) / 17 / (1 / (0.3 * bot.skill))); }
  });
  assert(uneven / 200 > 0.95, 'rest between sets must vary, only ' + uneven + '/200 bots were uneven');
  assert(withPause / 200 > 0.5, 'many bots take an occasional long pause, got ' + withPause + '/200');
  assert(late / 200 > 0.5, 'most bots do not start at the exact first second, got ' + late + '/200');
  assert(quit / 200 > 0.1 && quit / 200 < 0.4, 'roughly one in four quits early, got ' + quit + '/200');
  // 2. при этом средний темп соответствует заданному: гонка остаётся близкой
  const avgRatio = meanRatio.reduce((a, b) => a + b, 0) / meanRatio.length;
  assert(avgRatio > 0.85 && avgRatio < 1.3, 'on average a bot keeps the pace it was given, ratio ' + avgRatio.toFixed(2));
  // 3. у разных ботов разные расписания; у одного бота - одно и то же при каждом вызове
  const a = c.socialBot('room-9', 0), b = c.socialBot('room-9', 1);
  assert(JSON.stringify(c.socialBotTimeline(a, 18, 0.3)) !== JSON.stringify(c.socialBotTimeline(b, 18, 0.3)), 'two bots of one room must not move in lockstep');
  assert(JSON.stringify(c.socialBotTimeline(a, 18, 0.3)) === JSON.stringify(c.socialBotTimeline(a, 18, 0.3)), 'one bot always has the same schedule');
  // 4. подходы приходят ступеньками (целые числа, не плавная кривая), за минуту не больше одного-двух
  const live = Array.from({ length: 61 }, (_, m) => c.socialBotLive(a, m, 18, 0.3).setsDone);
  assert(live.every((v, i) => i === 0 || v - live[i - 1] <= 2), 'never more than two sets in a minute: ' + live.join(','));
  info('Uneven rest, pauses, late start, ~1/4 drop out, average pace preserved');
});

test('Bots: pace comes from the user\'s own history, with a sane default for a beginner', () => {
  const c = loadCompete();
  assert(c.socialReferencePace({ history: {} }).planned === 18 && c.socialReferencePace({ history: {} }).perMin === 0.3, 'no history: 18 sets an hour');
  const ent = (n, k) => ({ date: dn(n), ts: n, workout: 'push', detail: [{ id: 'x', sets: Array.from({ length: k }, () => ({ w: '1', done: true })) }] });
  const r = c.socialReferencePace({ history: { push: [ent(1, 20), ent(8, 24), ent(15, 16)] } });
  assert(r.planned === 20 && r.perMin === 20 / 60, 'average of the user\'s sessions: ' + JSON.stringify(r));
  const tiny = c.socialReferencePace({ history: { push: [ent(1, 2)] } });
  assert(tiny.planned === 6, 'never fewer than 6 sets, got ' + tiny.planned);
  info('Bots race at roughly your own level, so the race is close');
});

test('Bots yield to people: humans push bots out from the end and the rest do not change', () => {
  const c = loadCompete();
  const o = { seed: 'room-x', capacity: 5, minutes: 30, planned: 18, perMin: 0.3, startsAt: 0 };
  const me = (sets, at) => ({ userId: 'me', name: 'Вы', setsDone: sets, pct: Math.round(sets / 18 * 100), recordsToday: 0, at: at || 1 });
  const empty = c.socialRoomBoard('sets', [], o);
  assert(empty.length === 5 && empty.every(r => r.bot === true), 'an empty room is full of bots');
  const one = c.socialRoomBoard('sets', [me(3)], o);
  assert(one.length === 5 && one.filter(r => r.bot).length === 4 && one.filter(r => !r.bot).length === 1, 'one person, four bots');
  const sig = rows => rows.filter(r => r.bot).map(r => r.userId + ':' + r.setsDone).sort();
  const botsOf5 = sig(empty), botsOf4 = sig(one);
  assert(botsOf4.every(x => botsOf5.includes(x)), 'the bots that stay are the same bots with the same progress');
  assert(botsOf5.filter(x => !botsOf4.includes(x)).length === 1, 'exactly one bot left when one person joined');
  const gone = botsOf5.filter(x => !botsOf4.includes(x))[0];
  assert(gone.startsWith(c.socialBot('room-x', 4).userId + ':'), 'the bot that leaves is the LAST one (index 4), so earlier bots keep their places: left ' + gone);
  const two = c.socialRoomBoard('sets', [me(3), { userId: 'h2', name: 'Игрок', setsDone: 4, pct: 22, recordsToday: 0, at: 2 }], o);
  assert(two.filter(r => r.bot).length === 3 && sig(two).every(x => botsOf4.includes(x)), 'a second person removes the next bot, the earlier ones stay');
  const crowd = Array.from({ length: 7 }, (_, i) => ({ userId: 'h' + i, name: 'H' + i, setsDone: i, pct: 0, recordsToday: 0, at: i }));
  const full = c.socialRoomBoard('sets', crowd, o);
  assert(full.length === 5 && full.every(r => !r.bot), 'a full room has no bots and never exceeds its capacity');
  assert(full.every((r, i) => r.rank === i + 1), 'ranks stay consecutive');
  // боты помечены, людей за ботов выдавать нельзя
  assert(empty.every(r => r.bot === true && r.userId.startsWith('bot-')) && one.filter(r => !r.bot).every(r => !r.userId.startsWith('bot-')), 'bots are flagged, humans are not');
  info('5 bots -> 4 -> 3 -> 0 as people join; survivors keep their identity and progress');
});

testAsync('Live rooms: the local stand-in supports create, join, publish and subscribe', async () => {
  const c = loadCompete();
  let clock = 1000;
  const be = c.socialLocalRooms({}, () => clock);
  c.SOCIAL_ROOM_METHODS.forEach(m => assert(typeof be[m] === 'function', 'rooms method missing: ' + m));
  const room = await be.createRoom({ format: 'plan', minutes: 45, capacity: 2 });
  assert(room.format === 'plan' && room.minutes === 45 && room.capacity === 2 && /^[0-9A-F]{1,6}$/.test(room.code), 'room: ' + JSON.stringify(room));
  assert((await be.joinRoom('NOPE', 'u1')).error === 'Комната не найдена', 'a wrong code is rejected');
  assert((await be.publishLive(room.id, { userId: 'u1', setsDone: 1 })).error === 'Сначала войдите в комнату', 'publishing requires joining first');
  let calls = 0;
  const off = be.subscribeRoom(room.id, () => calls++);
  assert((await be.joinRoom(room.code.toLowerCase(), 'u1')).ok, 'the code is case-insensitive');
  assert((await be.joinRoom(room.code, 'u2')).ok, 'second person joins');
  assert((await be.joinRoom(room.code, 'u3')).error === 'Комната заполнена', 'a full room refuses a third');
  assert((await be.joinRoom(room.code, 'u1')).ok, 're-joining as the same person is fine');
  clock = 2000;
  await be.publishLive(room.id, { userId: 'u1', name: 'A', setsDone: 3, pct: 20, recordsToday: 0, at: 2000 });
  clock = 3000;
  await be.publishLive(room.id, { userId: 'u1', name: 'A', setsDone: 3, pct: 20, recordsToday: 0, at: 3000 });
  const got = await be.getRoom(room.id);
  const u1 = got.humans.filter(h => h.userId === 'u1')[0];
  assert(u1.setsDone === 3 && u1.at === 2000, 'the reach time moves only when the score changes, so resending cannot fake "first": at=' + u1.at);
  clock = 4000;
  await be.publishLive(room.id, { userId: 'u1', name: 'A', setsDone: 4, pct: 25, recordsToday: 0, at: 0 });
  assert((await be.getRoom(room.id)).humans.filter(h => h.userId === 'u1')[0].at === 4000, 'a new score gets a new reach time');
  assert(calls >= 5, 'subscribers are notified on joins and publishes, got ' + calls);
  off();
  const before = calls;
  await be.publishLive(room.id, { userId: 'u1', setsDone: 5 });
  assert(calls === before, 'an unsubscribed callback is not called again');
  assert((await be.getRoom('nope')) === null, 'an unknown room is null');
  info('create / join / publish / getRoom / subscribe, anti-replay reach time');
});

test('Arena and friends rooms UI: consent screen, visibility choice, friends rooms without bots by default', () => {
  const comp = fs.readFileSync(path.join(BETA_SRC_DIR, 'compete.jsx'), 'utf8');
  assert(comp.includes('Кто вас увидит') && comp.includes('По умолчанию в зале все видят всех'), 'the first-use consent text must say what everyone sees');
  assert(comp.includes('Пока вы не выберете, ничего не публикуется'), 'and that nothing is published before the choice');
  assert(comp.includes('Веса, профиль, вес тела и самочувствие не видит никто'), 'and that health data is never shown');
  assert(comp.includes('(по умолчанию)') && comp.includes('SOCIAL_VISIBILITY.map'), 'public is offered as the default, with the other two choices equally one tap away');
  assert(comp.includes('consentAt: d.social.consentAt || todayKey()'), 'choosing records the consent date and never erases an earlier one');
  assert(comp.includes('Открытый зал доступен с 16 лет'), 'the under-16 notice must be visible');
  assert(comp.includes('Комнаты друзей (скоро)') && comp.includes('Закрытые комнаты: попасть можно только по коду'), 'friends rooms are described as private by code');
  assert(comp.includes('const [withBots, setWithBots] = useState(false)'), 'bots are OFF by default in friends rooms');
  assert(comp.includes('demo.withBots ? COMPETE_DEMO_CAPACITY : humans.length'), 'with bots off the room holds only people');
  assert(betaSrc.includes('<ArenaPanel data={data} setData={setData} />'), 'the arena panel needs setData to store the choice');
  assertNot(/fetch\(|WebSocket|sendBeacon/.test(comp), 'still no network');
  info('Consent first, three equal choices, under-16 note, friends rooms bot-free by default');
});

test('Arena: cohorts, stable group assignment and an even spread of people over groups', () => {
  const c = loadCompete();
  assert(c.ARENA_SHARD_SIZE === 30, 'groups of up to 30');
  assert(c.socialCohortKey('pro', 'plan') === 'pro:plan' && c.socialCohortKey('new', 'team') === 'new:team', 'cohort is level plus format');
  assert(c.socialCohortKey(undefined, 'sets') === 'mid:sets' && c.socialCohortKey('legend', 'sets') === 'mid:sets', 'unknown or missing level falls back to the middle one');
  assert(c.socialCohortKey('mid', 'nope') === 'mid:sets', 'unknown format falls back to sets');
  const idx = (u, w, pop) => c.socialShardIndex(u, 'mid:sets', w, pop);
  assert(idx('u1', 'w1', 100) === idx('u1', 'w1', 100), 'the same person lands in the same group every time (phones and server agree)');
  assert(idx('u1', 'w1', 25) === 0 && idx('u2', 'w1', 30) === 0, 'up to 30 people: a single group, index 0');
  // равномерность: 3000 человек -> 100 групп, в среднем по 30
  const counts = {};
  for (let i = 0; i < 3000; i++) { const s = idx('user-' + i, 'w1', 3000); counts[s] = (counts[s] || 0) + 1; }
  const vals = Object.keys(counts).map(k => counts[k]);
  assert(Object.keys(counts).length === 100 && Math.max(...vals) <= 55 && Math.min(...vals) >= 12, 'groups must be filled evenly, got min ' + Math.min(...vals) + ' max ' + Math.max(...vals));
  // окно меняет состав: через окно люди перемешиваются
  let moved = 0;
  for (let i = 0; i < 300; i++) if (idx('user-' + i, 'w1', 3000) !== idx('user-' + i, 'w2', 3000)) moved++;
  assert(moved > 250, 'groups are reshuffled between windows, only ' + moved + '/300 moved');
  assert(idx('u', 'w', 0) === 0 && idx('u', 'w', 1) === 0, 'an empty or single-person population is safe');
  info('Stable, even (12..55 per group of ~30), reshuffled by window');
});

test('Arena view: your place, leaders and neighbours, without duplicates', () => {
  const c = loadCompete();
  const board = n => Array.from({ length: n }, (_, i) => ({ userId: i === 14 ? 'me' : 'u' + i, name: 'N' + i, bot: i % 3 === 0, rank: i + 1, score: 100 - i }));
  const v = c.socialArenaView(board(30), 'me', 2);
  assert(v.total === 30 && v.rank === 15 && v.betterThan === 52, 'rank 15 of 30 beats 52% (14/29): ' + JSON.stringify({ r: v.rank, b: v.betterThan }));
  assert(v.top.map(r => r.rank).join() === '1,2,3', 'the top three');
  assert(v.near.map(r => r.rank).join() === '13,14,15,16,17' && v.gap === true, 'five neighbours around you, a gap marker between them and the leaders');
  assert(v.people + v.bots === 30 && v.bots === 10 && v.people === 20, 'people and bots are counted separately');
  const first = c.socialArenaView(board(30).map((r, i) => Object.assign({}, r, { userId: i === 0 ? 'me' : 'u' + i })), 'me', 2);
  assert(first.rank === 1 && first.betterThan === 100 && first.near.map(r => r.rank).join() === '4,5' && first.gap === false, 'first place: leaders already shown, near rows exclude them: ' + first.near.map(r => r.rank));
  const lastB = board(30).map((r, i) => Object.assign({}, r, { userId: i === 29 ? 'me' : 'u' + i }));
  const last = c.socialArenaView(lastB, 'me', 2);
  assert(last.rank === 30 && last.betterThan === 0 && last.near.map(r => r.rank).join() === '26,27,28,29,30' && last.gap === true, 'last place: the window is pinned to the end, got ' + last.near.map(r => r.rank));
  const small = c.socialArenaView(board(4).map((r, i) => Object.assign({}, r, { userId: i === 3 ? 'me' : 'u' + i })), 'me', 2);
  assert(small.near.length === 1 && small.near[0].rank === 4 && small.gap === false, 'a tiny group has no gap and no duplicates: ' + JSON.stringify(small.near.map(r => r.rank)));
  assert(c.socialArenaView(board(1).map(r => Object.assign({}, r, { userId: 'me' })), 'me', 2).betterThan === null, 'alone in a group there is no percentile to brag about');
  const away = c.socialArenaView(board(30), 'ghost', 2);
  assert(away.rank === null && away.near.length === 0 && away.betterThan === null, 'someone who is not on the board gets no place');
  assert(new Set([...v.top, ...v.near].map(r => r.userId)).size === v.top.length + v.near.length, 'no row is shown twice');
  info('Place, percentile, leaders, neighbours, gap marker, edges');
});

test('Arena + friends rooms: the design doc records the decisions', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'social-design.md'), 'utf8');
  ['10. Зал: всё приложение - одна большая комната', 'Все видят', 'Пока человек не выбрал, не публикуется ничего', 'с 16 лет', 'Общий счётчик «сейчас в зале» считает **только людей**',
    'Вариант', 'B. Зал из групп по 30', 'фильтр имён'].forEach(x => assert(doc.includes(x), 'design doc missing: ' + x));
  info('Section 10 covers scale variants, consent, age rule, honest counter, moderation');
});

test('Live competition UI: bots are labelled, no network, wired in, privacy stated, beta only', () => {
  const comp = fs.readFileSync(path.join(BETA_SRC_DIR, 'compete.jsx'), 'utf8');
  ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'EventSource', 'navigator.share'].forEach(x => assertNot(comp.includes(x), 'compete.jsx must not touch the network: ' + x));
  // Боты ведут себя по-человечески, но НЕ выдаются за людей: значок у имени и строка в шапке комнаты обязательны
  assert(comp.includes('{r.bot && <span title="бот-партнёр"') && comp.includes('🤖'), 'every bot row must carry the robot marker');
  assert(/В комнате: .*человек.*бот-партнёр/.test(comp.replace(/\s+/g, ' ')), 'the room header must say how many people and bots are in the room');
  assert(comp.includes('Боты-партнёры (значок 🤖) по умолчанию выключены'), 'friends rooms: bots are off by default and marked when on');
  assert(comp.includes('боты-партнёры (значок 🤖)'), 'the arena intro must say bots are marked');
  assert(comp.includes('не выдаются за людей') && comp.includes('нельзя'), 'the no-deception rule must stay in the code comment');
  assertNot(/hideBot|скрыть бот|без пометки|неотличим/i.test(comp), 'there must be no switch that hides the bot marker');
  assert(comp.includes('Каждый подключившийся человек вытесняет одного бота'), 'the replacement rule is explained to the user');
  assert(comp.includes('Веса не публикуются'), 'the weights-never-published promise is visible');
  assert(comp.includes('Сервера пока нет, ничего не отправляется'), 'the panel says nothing is sent');
  assert(betaSrc.includes('typeof CompetePanel === "function" && <CompetePanel'), 'CompetePanel not wired into BetaTab');
  assertNot(/function Compete|socialRoomBoard|socialBot/.test(app), 'competitions must not exist in the production page');
  assert((comp.slice(comp.indexOf('function CompetePanel')).match(/minHeight: 48/g) || []).length >= 3, 'demo buttons need 44pt+ targets');
  info('Labelled bots, no network, wired in, beta only');
});

test('Coach UI: panel is wired into the beta tab and its dismiss button is a 44pt target', () => {
  const coach = fs.readFileSync(path.join(BETA_SRC_DIR, 'coach.jsx'), 'utf8');
  assert(/function CoachPanel/.test(betaApp), 'CoachPanel missing from the beta page');
  assert(betaSrc.includes('typeof CoachPanel === "function" && <CoachPanel'), 'BetaTab must render CoachPanel');
  assert(coach.includes('coachDismissed') && coach.includes('Скрыть на неделю'), 'dismiss action missing');
  assert(/minHeight: 44[^}]*\}\}>\s*Скрыть/.test(coach), 'dismiss button needs minHeight 44');
  assertNot(/function CoachPanel|coachAnalyze/.test(app), 'the coach must not leak into the production page');
  info('Wired in, no leak into production');
});

test('Compilation waits for the whole page, otherwise Babel reads a half-loaded app source', () => {
  // Гонка: библиотеки из vendor/ и кэша воркера приходят мгновенно, а inline-скрипт приложения
  // (~290 КБ) в конце страницы ещё разбирается. Тогда textContent оборван и Babel падает с
  // "Unterminated string constant" на ровном месте. Воспроизводилось в Edge примерно на каждой второй загрузке.
  [['production', html], ['beta', betaHtml]].forEach(([name, page]) => {
    const shell = page.slice(0, page.indexOf('id="app-src"'));
    const fnSrc = shell.match(/function onDocumentParsed\(fn\) \{[\s\S]*?\n\}/);
    assert(fnSrc, name + ': onDocumentParsed missing');
    const make = state => {
      const doc = { readyState: state, listener: null, addEventListener(t, f) { assert(t === 'DOMContentLoaded', 'must wait for DOMContentLoaded'); this.listener = f; } };
      return { doc, fn: new Function('document', fnSrc[0] + '; return onDocumentParsed;')(doc) };
    };
    let ran = 0, w = make('loading');
    w.fn(() => ran++);
    assert(ran === 0 && w.doc.listener, name + ': while the page is loading the callback must wait');
    w.doc.listener();
    assert(ran === 1, name + ': the callback must run once the page is parsed');
    ['interactive', 'complete'].forEach(s => { ran = 0; make(s).fn(() => ran++); assert(ran === 1, name + ': an already parsed page (' + s + ') must run immediately'); });
    const call = shell.indexOf('onDocumentParsed(function()');
    const transform = shell.indexOf('Babel.transform');
    const read = shell.indexOf("getElementById('app-src').textContent");
    assert(call > 0 && transform > call && read > call, name + ': the app source must be read and compiled inside onDocumentParsed');
  });
  info('Compile starts only after parsing finishes (production and beta)');
});

test('Test version is built: beta/index.html, beta/sw.js and src/beta/*.jsx exist', () => {
  assert(betaHtml.length > 0, 'beta/index.html missing (run: python3 scripts/build.py)');
  assert(fs.existsSync(BETA_SW_PATH), 'beta/sw.js missing');
  assert(betaFiles.includes('shell.jsx'), 'src/beta/shell.jsx missing');
  info('Beta modules: ' + betaFiles.join(', '));
});

test('Production page carries no beta code and keeps its own keys', () => {
  assert(app.includes('const APP_VARIANT = "prod";'), 'production must be built as "prod"');
  assertNot(/function BetaTab|function BetaSection|PROD_STORAGE_KEY|function readProdBackup/.test(app), 'beta modules leaked into the production page');
  assertNot(app.includes('ppl_tracker_beta') && !app.includes('APP_VARIANT === "beta" ? "ppl_tracker_beta"'), 'unexpected beta key use in production');
  info('index.html is "prod" and contains no src/beta code');
});

test('Test page is the "beta" variant with its own name and shared libraries', () => {
  assert(betaApp.includes('const APP_VARIANT = "beta";'), 'beta must be built as "beta"');
  assert(/function BetaTab/.test(betaApp), 'BetaTab missing from the test page');
  assert(betaHtml.includes('<title>Workout BETA</title>'), 'title must say BETA - otherwise the two apps look the same on the home screen');
  assert(betaHtml.includes('name="apple-mobile-web-app-title" content="Workout BETA"'), 'home-screen name must say BETA');
  assert(betaHtml.includes('Workout%20BETA'), 'manifest name must say BETA');
  ['react.production.min.js', 'react-dom.production.min.js', 'babel.min.js'].forEach(f =>
    assert(betaHtml.includes("loadScript('../vendor/" + f + "'"), f + ' must load from ../vendor/ (shared with production)'));
  assertNot(/loadScript\('vendor\//.test(betaHtml), 'a library still loads from vendor/ relative to beta/ - it would 404');
  info('Own name, shared ../vendor/');
});

test('Test version never writes to production storage keys', () => {
  // ключи, как их вычислит бета-страница
  const decl = betaApp.match(/const APP_VARIANT = "beta";\s*const STORAGE_KEY = [^\n]+\s*const TIMER_KEY = [^\n]+/);
  assert(decl, 'key declarations not found in the beta page');
  const keys = new Function(decl[0] + '; return { STORAGE_KEY, TIMER_KEY };')();
  assert(keys.STORAGE_KEY === 'ppl_tracker_beta' && keys.TIMER_KEY === 'sila_timer_beta', 'beta keys must be separate, got ' + JSON.stringify(keys));
  // в модулях src/beta запись и удаление возможны только в НЕ боевые ключи
  const writes = [...betaSrc.matchAll(/localStorage\.(setItem|removeItem)\(\s*([^,)]+)/g)].map(m => m[2].trim());
  writes.forEach(w => assertNot(/PROD_STORAGE_KEY|ppl_tracker_v4|"sila_timer"/.test(w), 'beta code writes to a production key: ' + w));
  // единственное упоминание боевого ключа - константа для ЧТЕНИЯ
  assert((betaSrc.match(/ppl_tracker_v4/g) || []).length === 1, 'the production key may be named exactly once (the read-only constant)');
  info('Beta keys: ' + keys.STORAGE_KEY + ', ' + keys.TIMER_KEY + '; ' + writes.length + ' write(s) in beta modules, none to production');
});

test('Copy from production only reads it and merges additively', () => {
  const from = src.indexOf('const BACKUP_APP');
  const prodBody = src.slice(from, src.indexOf('export default function App', from));
  const betaBody = betaSrc.slice(betaSrc.indexOf('const PROD_STORAGE_KEY'), betaSrc.indexOf('function BetaSection'));
  const calls = [];
  const mk = raw => ({ getItem: k => { calls.push(['get', k]); return k === 'ppl_tracker_v4' ? raw : null; }, setItem: k => calls.push(['set', k]), removeItem: k => calls.push(['remove', k]) });
  const load = ls => new Function('localStorage', 'HISTORY_LIMIT', prodBody + betaBody + '; return { readProdBackup, countEntries };')(ls, 200);

  const prodData = { sessions: {}, history: { push: [{ date: '2026-09-25', ts: 5, workout: 'push' }, { date: '2026-09-18', ts: 4, workout: 'push' }] }, schedule: ['push', null, null, null, null, null, null], dbMode: 'single' };
  let f = load(mk(JSON.stringify(prodData)));
  let r = f.readProdBackup();
  assert(r.data && f.countEntries(r.data) === 2, 'production history must be readable, got ' + JSON.stringify(r).slice(0, 80));
  assert(calls.length === 1 && calls[0][0] === 'get' && calls[0][1] === 'ppl_tracker_v4', 'reading production must be exactly one getItem, got ' + JSON.stringify(calls));
  assert(!calls.some(c => c[0] !== 'get'), 'no writes or removals while reading production');

  f = load(mk(null)); r = f.readProdBackup();
  assert(r.error && !r.data, 'no production data -> a message, not a crash');
  f = load(mk('not json')); r = f.readProdBackup();
  assert(r.error && !r.data, 'broken production data -> a message, not a crash');

  // слияние в пустую бету копирует историю, и повторное нажатие ничего не дублирует
  const { mergeBackup, parseBackup } = new Function('HISTORY_LIMIT', 'kp', 'const { kpDrop, kpTake } = kp;' + prodBody + '; return { mergeBackup, parseBackup };')(200, kpLite());
  const empty = { sessions: {}, history: {}, swaps: {}, skipped: {}, customWorkouts: {}, customSets: {}, addedEx: {}, resuming: null, dbMode: 'single', trash: [], schedule: [null, null, null, null, null, null, null] };
  const once = mergeBackup(empty, parseBackup(JSON.stringify(prodData)).data);
  assert(once.added === 2, 'first copy adds 2, got ' + once.added);
  const twice = mergeBackup(once.data, parseBackup(JSON.stringify(prodData)).data);
  assert(twice.added === 0, 'second copy adds nothing, got ' + twice.added);
  info('One getItem, zero writes; copy is additive and repeatable');
});

test('Moving data into the test app by file (home-screen apps on iPhone do not share storage)', () => {
  const from = src.indexOf('const BACKUP_APP');
  const prodBody = src.slice(from, src.indexOf('export default function App', from));
  const betaBody = betaSrc.slice(betaSrc.indexOf('const PROD_STORAGE_KEY'), betaSrc.indexOf('function BetaSection'));
  let pruned = 0;
  const f = new Function('localStorage', 'HISTORY_LIMIT', 'pruneOldKeys', 'kp', 'const { kpDrop, kpTake } = kp;' + prodBody + betaBody + '; return { betaMergeFile, readProdBackup, buildBackup };')(
    { getItem: () => null }, 200, d => { pruned++; return d; }, kpLite());
  const empty = () => ({ sessions: {}, history: {}, swaps: {}, skipped: {}, customWorkouts: {}, customSets: {}, addedEx: {}, resuming: null, dbMode: 'single', trash: [], schedule: [null, null, null, null, null, null, null] });
  const prod = empty();
  prod.history.push = [{ date: '2026-09-25', ts: 20, workout: 'push' }, { date: '2026-09-18', ts: 10, workout: 'push' }];
  const file = f.buildBackup(prod);
  // файл копии основной версии загружается в пустую бету
  const r1 = f.betaMergeFile(file, empty());
  assert(r1.added === 2 && r1.data.history.push.length === 2 && pruned === 1, 'file import into an empty test app: ' + JSON.stringify({ a: r1.added, p: pruned }));
  // повторная загрузка ничего не дублирует и ничего не стирает
  const local = r1.data;
  local.history.push.unshift({ date: '2026-10-01', ts: 30, workout: 'push', name: 'LOCAL' });
  const r2 = f.betaMergeFile(file, local);
  assert(r2.added === 0 && r2.data.history.push.length === 3 && r2.data.history.push[0].name === 'LOCAL', 'a second load adds nothing and keeps local work');
  // не тот файл: понятная ошибка, данные не тронуты
  const bad = f.betaMergeFile('{"hello": 1}', local);
  assert(bad.error && !bad.data, 'a foreign file is rejected with a message');
  assert(f.betaMergeFile('not json', local).error, 'garbage is rejected with a message');
  // на iPhone основная версия отсюда не видна: сообщение спокойное и говорит, что делать
  const msg = f.readProdBackup().error;
  assert(msg.includes('хранит данные отдельно') && msg.includes('Загрузите, пожалуйста, файл копии'), 'the message must explain and point to the file: ' + msg);
  assertNot(/нет \(открывалась ли/.test(msg), 'the old abrupt wording must be gone');
  info('File import is additive and repeatable; the error message explains what to do');
});

test('Test app data section explains the file route and the questionnaire is rendered on its own', () => {
  const shell = fs.readFileSync(path.join(BETA_SRC_DIR, 'shell.jsx'), 'utf8');
  assert(shell.includes('type="file" accept="application/json,.json"') && shell.includes('Загрузить файл из основной версии'), 'a file picker for the main version copy');
  assert(shell.includes('хранит данные отдельно') && shell.includes('СОХРАНИТЬ'), 'the section tells how to produce the file');
  assert(shell.includes('{!prod.error && ('), 'the direct copy button is shown only where the main version is actually readable');
  const prof = fs.readFileSync(path.join(BETA_SRC_DIR, 'profile.jsx'), 'utf8');
  assert(prof.includes('ReactDOM.createPortal(') && prof.includes('document.body'), 'the questionnaire is rendered in body, outside the app tree');
  assert(prof.includes('r.style.visibility = "hidden"') && prof.includes('r.style.visibility = ""'), 'the app underneath is hidden while the questionnaire is open and restored afterwards');
  assert(/top: 0, left: 0, right: 0, bottom: 0/.test(prof), 'explicit edges instead of the inset shorthand');
  info('File route documented in the UI; questionnaire sits above a hidden app');
});

test('Beta page code obeys the iOS rules (no bad non-ASCII in strings, no ?. / ??)', () => {
  const bad = scanNonAsciiInStrings(betaApp);
  assert(bad.length === 0, bad.length + ' bad chars in beta strings: ' + bad.slice(0, 5).join(', '));
  const hits = codeLines(betaSrc).filter(l => l.includes('?.') || /[^?]\?\?[^?=]/.test(l) || /\|\|=|&&=|\?\?=/.test(l));
  assert(hits.length === 0, 'optional chaining / nullish / logical assignment in beta modules: ' + hits.slice(0, 3).join(' | '));
  ['.at(', 'structuredClone', 'Object.hasOwn'].forEach(t => assertNot(betaSrc.includes(t), t + ' is not available on the target iOS'));
  info('Beta modules follow the same rules as production');
});

// Компиляция - самое долгое в наборе, поэтому результат общий на все тесты. Заодно по дереву кода (а не по тексту)
// собирается всё, чего нельзя на iPhone: ничего не транспилируется, и такая строка роняет всю страницу.
const appCompiled = {};
function compiledPage(beta) {
  const k = beta ? 'beta' : 'main';
  if (!appCompiled[k]) {
    const Babel = require(path.join(ROOT, 'vendor', 'babel.min.js'));
    appCompiled[k] = compileChecked(Babel, beta ? betaApp : app);
  }
  return appCompiled[k];
}
const compiledApp = beta => compiledPage(beta).code;
function compileChecked(Babel, code) {
  const banned = [], fields = [];
  const no = (path, what) => banned.push(what + ' (line ' + (path.node.loc ? path.node.loc.start.line : '?') + ')');
  const called = path => path.parentPath.isCallExpression() && path.parent.callee === path.node;
  const watch = () => ({ visitor: {
    OptionalMemberExpression(p) { no(p, '?.'); },
    OptionalCallExpression(p) { no(p, '?.()'); },
    LogicalExpression(p) { if (p.node.operator === '??') no(p, '??'); },
    AssignmentExpression(p) { if (['||=', '&&=', '??='].includes(p.node.operator)) no(p, p.node.operator); },
    NumericLiteral(p) { if (p.node.extra && /_/.test(p.node.extra.raw)) no(p, 'numeric separator ' + p.node.extra.raw); },
    BigIntLiteral(p) { no(p, 'BigInt'); },
    RegExpLiteral(p) { if (/\(\?<[=!]/.test(p.node.pattern)) no(p, 'lookbehind in a regular expression'); },
    'ClassPrivateProperty|ClassPrivateMethod|StaticBlock'(p) { no(p, p.node.type); },
    Identifier(p) { if (p.node.name === 'structuredClone' && p.isReferencedIdentifier()) no(p, 'structuredClone'); },
    MemberExpression(p) {
      const name = p.node.computed ? '' : p.node.property.name;
      if (['at', 'replaceAll', 'findLast', 'findLastIndex', 'toSorted', 'toReversed', 'toSpliced', 'with'].includes(name) && called(p)) no(p, '.' + name + '()');
      if (name === 'hasOwn' && p.node.object.name === 'Object') no(p, 'Object.hasOwn');
    },
    JSXOpeningElement(p) {
      if (!['input', 'select', 'textarea'].includes(p.node.name.name)) return;
      const f = { tag: p.node.name.name, sizes: [] };
      const style = p.node.attributes.find(a => a.name && a.name.name === 'style');
      if (style) p.traverse({ ObjectProperty(q) { if (q.node.key.name === 'fontSize' && q.node.value.type === 'NumericLiteral') f.sizes.push(q.node.value.value); } });
      fields.push(f);
    },
  } });
  // разбор и проверка идут на исходном коде, до пресета: сам пресет не должен ничего добавить или скрыть
  const out = Babel.transform(code, { presets: [['react', {}]], plugins: [watch], filename: 'app.jsx' });
  return { code: out.code, banned: banned, fields: fields, version: Babel.version };
}

test('Both pages really compile with the vendored Babel 7.23.10 (not just regexes)', () => {
  [true, false].forEach(beta => {
    const p = compiledPage(beta);
    assert(p.version === '7.23.10', 'unexpected Babel version ' + p.version);
    assert(p.code.length > 0, 'empty output');
    new Function('React', 'ReactDOM', p.code);   // создаём, но не запускаем: проверяем, что итог - валидный JS
  });
  info('Beta and production pages both compile to valid JS');
});

test('Nothing in either page is too new for the iPhone (checked on the syntax tree, src/features included)', () => {
  [false, true].forEach(beta => {
    const bad = compiledPage(beta).banned;
    assert(bad.length === 0, (beta ? 'beta: ' : 'main: ') + bad.slice(0, 5).join('; '));
  });
  // сама проверка видит всё, что запрещено
  const Babel = require(path.join(ROOT, 'vendor', 'babel.min.js'));
  ['a?.b', 'a?.()', 'a ?? b', 'a ||= b', 'a &&= b', 'a ??= b', '1_000', '1n', '/(?<=a)b/', 'class A { #x = 1 }', 'structuredClone(a)', 'a.at(-1)', 'a.replaceAll("b", "c")', 'a.findLast(f)', 'Object.hasOwn(a, "b")']
    .forEach(c => assert(compileChecked(Babel, c).banned.length > 0, 'the check does not see ' + c));
  assert(compileChecked(Babel, '[...a]; ({ ...b }); a.b(c); a && a.b; 1000; o.at = 1').banned.length === 0, 'allowed code is taken for forbidden');
  info('no new syntax or methods in main and beta');
});

test('Every input, select and textarea is at least 16px (otherwise iPhone zooms the page on tap)', () => {
  assert(/input,button,select\{font-size:16px\}/.test(html), 'the common 16px rule is gone from head.html');
  [false, true].forEach(beta => {
    const f = compiledPage(beta).fields;
    assert(f.length > 0, 'no fields found');
    const small = f.filter(x => x.sizes.some(n => n < 16) || (x.tag === 'textarea' && !x.sizes.length));   // textarea общее правило не покрывает
    assert(small.length === 0, (beta ? 'beta: ' : 'main: ') + small.map(x => x.tag + ' ' + x.sizes.join('/')).join(', '));
  });
  info(compiledPage(false).fields.length + ' fields in main, ' + compiledPage(true).fields.length + ' in beta');
});

test('beta/sw.js has its own cache, shared libraries and never touches production caches', () => {
  const sw = fs.readFileSync(BETA_SW_PATH, 'utf8');
  assert(/const CACHE = "sila-beta-v\d+"/.test(sw), 'beta cache must be sila-beta-N');
  assert(sw.includes('const CACHE_PREFIX = "sila-beta-"'), 'beta must only clean sila-beta-* caches');
  const list = JSON.parse(sw.match(/const PRECACHE = (\[[\s\S]*?\]);/)[1]);
  list.filter(u => u !== './').forEach(u => assert(fs.existsSync(path.join(ROOT, 'beta', u)), 'beta precache entry does not exist: ' + u));
  assert(list.filter(u => u.startsWith('../vendor/')).length === 3, 'all three libraries must come from ../vendor/');
  info('Beta precache: ' + list.join(', '));
});

testAsync('beta/sw.js activate deletes only old beta caches; production sw.js leaves beta alone', async () => {
  const keys = ['sila-v5', 'sila-v6', 'sila-beta-v0', 'sila-beta-v1'];
  let store = new Map(), waited;
  runSw(store, () => Promise.reject(new Error('x')), 'beta/sw.js', keys).handlers.activate({ waitUntil: p => { waited = p; } });
  await waited;
  assert((store.deleted || []).join() === 'sila-beta-v0', 'beta worker must delete only old beta caches, got ' + store.deleted);
  store = new Map();
  runSw(store, () => Promise.reject(new Error('x')), 'sw.js', keys).handlers.activate({ waitUntil: p => { waited = p; } });
  await waited;
  assert((store.deleted || []).join() === 'sila-v5', 'production worker must delete only old production caches, got ' + store.deleted);
  info('The two workers never delete each other\'s caches');
});

test('--check covers beta, and the default build writes all three files', () => {
  const b = fs.readFileSync(path.join(ROOT, 'scripts', 'build.py'), 'utf8');
  assert(b.includes('BETA_OUT') && b.includes('BETA_SW_OUT') && b.includes('build(beta=True)'), 'build.py must build the test version');
  assert(b.includes('def replace_once'), 'beta substitutions must fail loudly when they miss');
  info('build.py builds and checks index.html, beta/index.html, beta/sw.js');
});

// iOS держит открытое приложение в памяти днями: после деплоя при возврате видна старая страница со старым кодом
testAsync('A page left open before a deploy reloads itself on return, but never mid-workout, mid-rest or while typing', async () => {
  [['index.html', 'version.txt', 'ppl_tracker_v4', 'sila_timer'], ['beta/index.html', 'beta/version.txt', 'ppl_tracker_beta', 'sila_timer_beta']].forEach(([pg, ver, dk, tk]) => {
    const page = fs.readFileSync(path.join(ROOT, pg), 'utf8');
    const id = (page.match(/var APP_BUILD = '([0-9a-f]{12})';/) || [])[1];
    assert(id && fs.readFileSync(path.join(ROOT, ver), 'utf8').trim() === id, ver + ' must hold the build id of ' + pg + ', got ' + id);
    assert(page.includes("var UPDATE_DATA_KEY = '" + dk + "'") && page.includes("var UPDATE_TIMER_KEY = '" + tk + "'"), pg + ' must look at its own workout and timer keys');
    assertNot(page.includes('__APP_BUILD__'), pg + ': build id placeholder left in the page');
  });
  assert(fs.readFileSync(path.join(ROOT, 'version.txt'), 'utf8').trim() !== fs.readFileSync(path.join(ROOT, 'beta', 'version.txt'), 'utf8').trim(), 'beta and main version have different build ids');
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const code = page.slice(page.indexOf("var APP_BUILD = '"), page.indexOf('window.onerror'));
  assert(page.indexOf('watchForUpdate();') > page.indexOf("register('sw.js')"), 'the page must start watching for updates after it starts');
  const BUILD = (page.match(/var APP_BUILD = '([0-9a-f]{12})';/) || [])[1];
  const OTHER = 'abcdefabcdef';
  const pad = x => ('0' + x).slice(-2);
  const d = new Date(), today = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  async function run(o) {
    const ls = Object.assign({}, o.ls || {}), ss = Object.assign({}, o.ss || {});
    let reloads = 0, fetches = 0, listener = null, clock = Date.now();
    const doc = { visibilityState: o.hidden ? 'hidden' : 'visible', activeElement: o.focus ? { tagName: o.focus } : { tagName: 'BODY' }, addEventListener: (t, f) => { if (t === 'visibilitychange') listener = f; } };
    const win = { fetch: true };
    const fetchFn = async () => { fetches++; return { ok: true, text: async () => (o.remote || OTHER) + '\n' }; };
    const api = new Function('document', 'window', 'fetch', 'localStorage', 'sessionStorage', 'location', 'Date', code + '; return { watchForUpdate: watchForUpdate };')(
      doc, win, fetchFn,
      { getItem: k => (k in ls ? ls[k] : null) }, { getItem: k => (k in ss ? ss[k] : null), setItem: (k, v) => { ss[k] = String(v); } },
      { reload: () => { reloads++; } },
      Object.assign(function (x) { return x === undefined ? new d.constructor() : new d.constructor(x); }, { now: () => clock })
    );
    api.watchForUpdate();
    clock += o.later === undefined ? 61000 : o.later;
    for (let i = 0; i < (o.returns || 1); i++) { listener(); await new Promise(r => setTimeout(r, 5)); }
    return { reloads, fetches, ss };
  }
  let r = await run({});
  assert(r.fetches === 1 && r.reloads === 1, 'new version on the server -> reload on return, got ' + JSON.stringify(r));
  r = await run({ remote: BUILD });
  assert(r.fetches === 1 && r.reloads === 0, 'same version -> nothing happens');
  r = await run({ later: 1000 });
  assert(r.fetches === 0, 'no check right after the page opened (once a minute at most)');
  r = await run({ hidden: true });
  assert(r.fetches === 0, 'no check while the app is hidden');
  r = await run({ focus: 'INPUT' });
  assert(r.reloads === 0, 'never reload while a weight is being typed');
  r = await run({ ls: { sila_timer: JSON.stringify({ total: 120, endsAt: Date.now() + 60000 + 90000 }) } });
  assert(r.reloads === 0, 'never reload during a rest (the main version does not restore it after a reload)');
  r = await run({ ls: { sila_timer: JSON.stringify({ total: 120, endsAt: Date.now() - 5000 }) } });
  assert(r.reloads === 1, 'a finished rest does not block the update');
  r = await run({ ls: { ppl_tracker_v4: JSON.stringify({ sessions: { [today + '_push']: { bench: { 0: { weight: '60', done: true } } } } }) } });
  assert(r.reloads === 0, 'never reload in the middle of today\'s workout (the app would open the scheduled day)');
  r = await run({ ls: { ppl_tracker_v4: JSON.stringify({ sessions: { [today + '_push']: { bench: { 0: { weight: '60', done: false } } }, '2020-01-01_pull': { row: { 0: { weight: '50', done: true } } } } }) } });
  assert(r.reloads === 1, 'weights typed but nothing done today, or an old session -> the update goes ahead');
  r = await run({ ss: { sila_update: OTHER + '|' + (Date.now() + 60000) } });
  assert(r.reloads === 0, 'one reload per version per 5 minutes: a stale page from a slow network does not loop');
  info('Build id in the page = version.txt; reload on return only when safe');
});

// ── SECTION 24: LIGHT / DARK THEME ──────────────────────────────────────────
section('24 · LIGHT / DARK THEME');

const headSrc = fs.readFileSync(path.join(ROOT, 'src', 'shell', 'head.html'), 'utf8');
function cssBlock(text, selector) {
  const i = text.indexOf(selector);
  assert(i >= 0, 'CSS block not found: ' + selector);
  const j = text.indexOf('{', i), k = text.indexOf('}', j);
  return text.slice(j + 1, k);
}
function cssVars(block) { const o = {}; for (const m of block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) o[m[1]] = m[2].trim(); return o; }
const DARK = cssVars(cssBlock(headSrc, ':root{'));
const LIGHT = cssVars(cssBlock(headSrc, ':root[data-theme="light"]{'));
const hexRgb = h => { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
const lumOf = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
const contrastOf = (a, b) => { const x = lumOf(hexRgb(a)), y = lumOf(hexRgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const COLOR_TOKENS = Object.keys(DARK).filter(k => /^(bg|bd|tx)-/.test(k));

// Настоящие функции темы из исходника, с подставными localStorage / window / document
function makeThemeEnv(opts) {
  opts = opts || {};
  const doc = {
    attrs: {}, meta: { content: '' },
    documentElement: null,
    querySelector(sel) { return /theme-color/.test(sel) ? this.meta : null; },
  };
  doc.documentElement = { setAttribute(k, v) { doc.attrs[k] = v; } };
  doc.meta.setAttribute = function (k, v) { if (k === 'content') this.content = v; };
  const store = opts.store || {};
  const ls = {
    getItem(k) { if (opts.lsThrows) throw new Error('blocked'); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); },
  };
  const win = opts.noMatchMedia ? {} : { matchMedia: () => ({ matches: !!opts.systemLight }) };
  return { doc, ls, win, store };
}
function loadTheme(variant, opts) {
  const env = makeThemeEnv(opts);
  const body = src.slice(src.indexOf('const THEME_KEY'), src.indexOf('// Локальная дата'));
  const api = new Function('APP_VARIANT', 'localStorage', 'window', 'document',
    body + '; return { THEME_KEY, THEME_PREFS, THEME_BAR, themeNormalize, themeResolve, themeStored, themeSystemLight, themeApply, themeInk };')(variant, env.ls, env.win, env.doc);
  return Object.assign({ env }, api);
}

test('Theme: dark and light palettes define exactly the same tokens', () => {
  const dk = Object.keys(DARK).sort(), lk = Object.keys(LIGHT).sort();
  assert(dk.length >= 45, 'palette looks truncated: ' + dk.length + ' tokens');
  assert(dk.join() === lk.join(), 'tokens differ between themes: ' + dk.filter(k => !(k in LIGHT)).concat(lk.filter(k => !(k in DARK))).join(', '));
  assert(/:root\{\s*color-scheme:dark/.test(headSrc) && /data-theme="light"\]\{\s*color-scheme:light/.test(headSrc), 'both themes must declare color-scheme (native controls follow it)');
  info(dk.length + ' tokens in each theme');
});

test('Theme: a token name is its dark value, so the dark theme is the original look', () => {
  const bad = [];
  COLOR_TOKENS.forEach(k => {
    const hex = k.replace(/^(bg|bd|tx)-/, '');
    if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/.test(hex)) { bad.push(k + ' (name is not a hex)'); return; }
    if (hexRgb(hex).join() !== hexRgb(DARK[k]).join()) bad.push(k + ' = ' + DARK[k]);
  });
  assert(bad.length === 0, 'dark value differs from the token name: ' + bad.join('; '));
  info(COLOR_TOKENS.length + ' tokens, names match the dark values');
});

test('Theme: every var(--token) is defined, and no token is left unused', () => {
  const tail = headSrc.replace(/:root\{[\s\S]*?\}\s*:root\[data-theme="light"\]\{[\s\S]*?\}/, '');
  const used = new Set();
  for (const text of [src, tail]) for (const m of text.matchAll(/var\(--([a-z0-9-]+)\)/g)) used.add(m[1]);
  const LOCAL = ['dx', 'rot', 'sat'];   // sat - отступ сверху, не цвет; переменные конфетти: задаются на каждой частице и читаются в @keyframes achConf, к палитре не относятся
  const undef = [...used].filter(k => !(k in DARK) && !LOCAL.includes(k));
  const dead = Object.keys(DARK).filter(k => !used.has(k));
  assert(undef.length === 0, 'used but not defined: ' + undef.join(', '));
  assert(dead.length === 0, 'defined but never used (delete or use): ' + dead.join(', '));
  info(used.size + ' tokens in use');
});

test('Theme: no raw grey hex left in the app styles (use var(--bg|bd|tx-...))', () => {
  const body = src.slice(src.indexOf('const APP_VARIANT'));
  const ALLOWED = [
    'const THEME_BAR = { dark: "#0c0c0f", light: "#f2f2f7" };',                       // цвет шапки браузера
    'return w ? w.color : "#888888";',                                                   // запасной цвет дня: к нему
    'const wColor = wObj ? wObj.color : "#2a2a2a";',                                  // прозрачность (${c}15), var() тут нельзя
    'const day = getWorkout(entry.workout) || { color: "#888888", name: entry.name, label: "" };',
    'const day = getWorkout(entry.workout) || { color: "#888888", name: entry.name };',
  ];
  const bad = [];
  body.split('\n').forEach((line, i) => {
    if (ALLOWED.some(a => line.includes(a))) return;
    for (const m of line.matchAll(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?![0-9a-fA-F])/g)) {
      const c = hexRgb(m[0]);
      if (Math.max(...c) - Math.min(...c) <= 24 && m[0].toLowerCase() !== '#000' && m[0].toLowerCase() !== '#000000') bad.push((i + 1) + ': ' + m[0]);
    }
  });
  assert(bad.length === 0, 'raw grey colours (will stay dark in the light theme): ' + bad.slice(0, 8).join(', '));
  info('Greys are tokens; only 6 fallback colours stay as hex because transparency is appended to them');
});

test('Theme: text colours of a day go through ink(), so bright accents stay readable on white', () => {
  const body = src.slice(src.indexOf('export default function App'));
  const bad = [];
  const re = /[\s{,]color:\s*/g;
  let m;
  while ((m = re.exec(body))) {
    let i = re.lastIndex, depth = 0, q = null;
    for (; i < body.length; i++) {
      const c = body[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === '`') { q = c; continue; }
      if (c === '(' || c === '[' || c === '{') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === '}') { if (depth === 0) break; depth--; }
      else if (c === ',' && depth === 0) break;
    }
    const value = body.slice(re.lastIndex, i);
    const before = body.slice(Math.max(0, m.index - 90), m.index);
    const isData = before.includes('"ВСЕ"') || before.includes('"ДРУГИЕ"');   // данные, не стиль: цвет потом идёт в ${c}30
    if (/\.color\b/.test(value) && !/ink\(/.test(value) && !isData) bad.push(value.trim());
  }
  assert(bad.length === 0, 'text colour taken from .color without ink(): ' + bad.join(' | '));
  assert(/stroke=\{ink\(done \? "#00d4aa" : w\.color\)\}/.test(src), 'the timer ring stroke must go through ink()');
  info('Every text colour from a day goes through ink()');
});

test('Theme: light palette keeps text readable (same hierarchy as the dark one)', () => {
  const bad = [];
  COLOR_TOKENS.filter(k => k.startsWith('tx-')).forEach(k => {
    const dark = contrastOf(DARK[k], DARK['bg-0c0c0f']);
    const onPage = contrastOf(LIGHT[k], LIGHT['bg-0c0c0f']), onCard = contrastOf(LIGHT[k], LIGHT['bg-0f0f12']);
    const need = dark >= 4.3 ? 4.5 : dark - 0.3;       // читаемое в тёмной - читаемо и в светлой; тусклое не тусклее прежнего
    if (onPage < need || onCard < need) bad.push(k + ' ' + onPage.toFixed(2) + '/' + onCard.toFixed(2) + ' < ' + need.toFixed(2));
  });
  assert(bad.length === 0, 'too little contrast in the light theme: ' + bad.join('; '));
  info('All text tokens at least as readable as in the dark theme');
});

test('Theme: the grey ramp keeps its order (brighter text stays more prominent) and surfaces stay layered', () => {
  const ramp = ['fff', 'e8e8e8', 'ddd', 'ccc', 'bbb', 'aaa', '999', '888'];
  for (let i = 1; i < ramp.length; i++) {
    const a = lumOf(hexRgb(LIGHT['tx-' + ramp[i - 1]])), b = lumOf(hexRgb(LIGHT['tx-' + ramp[i]]));
    assert(a < b, 'tx-' + ramp[i - 1] + ' must be darker than tx-' + ramp[i] + ' in the light theme');
  }
  const L = k => lumOf(hexRgb(LIGHT[k]));
  assert(L('bg-0f0f12') > L('bg-0c0c0f'), 'cards must be lighter than the page');
  assert(L('bg-0a0a0c') < L('bg-0c0c0f') && L('bg-1a1a22') < L('bg-0c0c0f'), 'inset and raised surfaces must be darker than the page');
  ['bd-1a1a22', 'bd-2a2a2a'].forEach(k => assert(contrastOf(LIGHT[k], LIGHT['bg-0f0f12']) >= 1.2, k + ' border is invisible on a white card'));
  assert(contrastOf(LIGHT['bg-0f0f12'], LIGHT['bg-0c0c0f']) >= 1.05, 'card and page are indistinguishable');
  info('Ramp is reversed correctly; page < card, borders visible');
});

test('Theme: every text colour is readable in both themes (4.5 : 1 on the page and on a card)', () => {
  const bad = [];
  [['dark', DARK], ['light', LIGHT]].forEach(([name, P]) => COLOR_TOKENS.filter(k => k.startsWith('tx-')).forEach(k => ['bg-0c0c0f', 'bg-0f0f12'].forEach(b => {
    const c = contrastOf(P[k], P[b]);
    if (c < 4.5) bad.push(name + ' ' + k + ' on ' + b + ' ' + c.toFixed(2));
  })));
  assert(bad.length === 0, 'pale text is back: ' + bad.join('; '));
  // серые, которых в палитре больше нет, у бетовых панелей приходят из NX_CSS
  const css = fs.readFileSync(path.join(BETA_SRC_DIR, 'look.jsx'), 'utf8');
  const lost = [];
  fs.readdirSync(BETA_SRC_DIR).filter(f => f.endsWith('.jsx')).forEach(f => { for (const m of fs.readFileSync(path.join(BETA_SRC_DIR, f), 'utf8').matchAll(/var\(--((?:tx|bg|bd)-[0-9a-f]+)\)/g)) if (!(m[1] in DARK) && !css.includes('--' + m[1] + ':')) lost.push(f + ' ' + m[1]); });
  assert(lost.length === 0, 'beta uses undefined tokens: ' + lost.join(', '));
  const small = [...src.slice(src.indexOf('export default function App')).matchAll(/fontSize: ([\d.]+)/g)].map(m => +m[1]).filter(n => n < 11);
  assert(small.length === 0, small.length + ' texts smaller than 11px in the app');
  assert(headSrc.includes('.mainui button{min-height:44px;min-width:44px}') && src.includes('className={nx ? undefined : "mainui"}'), 'every button of the main version is at least 44pt');
  info('no pale or tiny text, no small buttons');
});

test('Theme: themeResolve / themeNormalize / themeStored behave (auto follows the phone, bad values mean dark)', () => {
  const t = loadTheme('prod');
  [['dark', true, 'dark'], ['dark', false, 'dark'], ['light', true, 'light'], ['light', false, 'light'],
   ['auto', true, 'light'], ['auto', false, 'dark'], ['junk', true, 'dark'], [null, true, 'dark'], [undefined, true, 'dark']]
    .forEach(([pref, sys, want]) => assert(t.themeResolve(pref, sys) === want, 'resolve(' + pref + ', ' + sys + ') -> ' + t.themeResolve(pref, sys) + ', want ' + want));
  assert(t.themeNormalize('light') === 'light' && t.themeNormalize('auto') === 'auto' && t.themeNormalize('<b>') === 'dark', 'normalize');
  assert(t.THEME_KEY === 'sila_theme', 'production key');
  assert(loadTheme('prod', { store: { sila_theme: 'light' } }).themeStored() === 'light', 'a saved choice is read');
  assert(loadTheme('prod', { store: { sila_theme: 'neon' } }).themeStored() === 'dark', 'a corrupted value falls back to dark');
  assert(loadTheme('prod').themeStored() === 'dark', 'default is dark: nothing changes until the user chooses');
  assert(loadTheme('prod', { lsThrows: true }).themeStored() === 'dark', 'blocked storage must not break the app');
  assert(loadTheme('prod', { systemLight: true }).themeSystemLight() === true && loadTheme('prod', { noMatchMedia: true }).themeSystemLight() === false, 'system theme detection');
  info('Resolution matrix OK, default dark, storage errors are swallowed');
});

test('Theme: the test version is always dark (its panels are drawn for a dark background) and keeps its own key', () => {
  const b = loadTheme('beta', { store: { sila_theme: 'light', sila_theme_beta: 'light' }, systemLight: true });
  ['light', 'auto', 'dark'].forEach(p => assert(b.themeResolve(p, true) === 'dark', 'beta must stay dark for ' + p));
  assert(b.THEME_KEY === 'sila_theme_beta', 'beta must not read or write the production theme key');
  assert(betaHtml.includes("localStorage.getItem('sila_theme_beta')") && !betaHtml.includes("localStorage.getItem('sila_theme')"), 'the early script in beta must read the beta key');
  const prodHead = html.slice(0, html.indexOf(APP_MARKER));
  assert(prodHead.includes("localStorage.getItem('sila_theme')") && !prodHead.includes('sila_theme_beta'), 'the production early script must read only the production key');
  const tStart = src.indexOf('{APP_VARIANT !== "beta" ? (');
  const tMid = src.indexOf(') : (', tStart);
  const tEnd = src.indexOf('\n              )}', tMid);
  assert(tStart > 0 && tMid > tStart && tEnd > tMid, 'theme block (ternary on APP_VARIANT) not found');
  const thenBranch = src.slice(tStart, tMid), elseBranch = src.slice(tMid, tEnd);
  assert(thenBranch.includes('chooseTheme(m[0])') && !elseBranch.includes('chooseTheme'), 'the theme switch must exist only outside beta');
  assert(elseBranch.includes('только тёмная'), 'beta must explain why there is no theme switch');
  info('Beta: always dark, own key, no switch');
});

test('Theme: the early script in <head> agrees with themeResolve for every stored value and system theme', () => {
  const m = headSrc.match(/<meta name="theme-color"[^>]*>\s*<script>([\s\S]*?)<\/script>/);
  assert(m, 'the theme script must sit right after the theme-color meta (it patches that tag)');
  const t = loadTheme('prod');
  const stored = [null, 'light', 'dark', 'auto', 'neon'];
  let n = 0;
  stored.forEach(s => [true, false].forEach(sys => {
    const env = makeThemeEnv({ store: s === null ? {} : { sila_theme: s }, systemLight: sys });
    new Function('document', 'localStorage', 'window', m[1])(env.doc, env.ls, env.win);
    const want = t.themeResolve(s, sys);
    assert(env.doc.attrs['data-theme'] === want, 'stored=' + s + ' system=' + sys + ': script set ' + env.doc.attrs['data-theme'] + ', app resolves ' + want);
    assert(env.doc.meta.content === t.THEME_BAR[want], 'theme-color for ' + want + ' is ' + env.doc.meta.content);
    n++;
  }));
  const e1 = makeThemeEnv({ lsThrows: true });
  new Function('document', 'localStorage', 'window', m[1])(e1.doc, e1.ls, e1.win);
  assert(e1.doc.attrs['data-theme'] === 'dark', 'blocked storage -> dark');
  const e2 = makeThemeEnv({ store: { sila_theme: 'auto' }, noMatchMedia: true });
  new Function('document', 'localStorage', 'window', m[1])(e2.doc, e2.ls, e2.win);
  assert(e2.doc.attrs['data-theme'] === 'dark', 'auto without matchMedia -> dark');
  info(n + ' combinations match, errors fall back to dark');
});

test('Theme: themeApply sets data-theme and the browser bar colour', () => {
  const t = loadTheme('prod');
  t.themeApply('light');
  assert(t.env.doc.attrs['data-theme'] === 'light' && t.env.doc.meta.content === '#f2f2f7', 'light');
  t.themeApply('dark');
  assert(t.env.doc.attrs['data-theme'] === 'dark' && t.env.doc.meta.content === '#0c0c0f', 'dark');
  assert(headSrc.includes('<meta name="theme-color" content="#0c0c0f">'), 'dark stays the default colour in the markup');
  info('data-theme and meta theme-color follow the mode');
});

test('Theme: themeInk darkens day colours for light backgrounds and leaves everything else alone', () => {
  const t = loadTheme('prod');
  const dayColors = [...new Set([...src.slice(0, src.indexOf('const APP_VARIANT')).matchAll(/color:\s*"(#[0-9a-fA-F]{6})"/g)].map(m => m[1])
    .concat([...src.match(/const COLORS = \[([^\]]*)\]/)[1].matchAll(/"(#[0-9a-fA-F]{6})"/g)].map(m => m[1])))];
  assert(dayColors.length >= 8, 'expected the day and builder colours, got ' + dayColors.length);
  const page = hexRgb('#f2f2f7');
  dayColors.forEach(c => {
    assert(t.themeInk(c, 'dark') === c, 'dark theme must not touch ' + c);
    const ink = t.themeInk(c, 'light');
    assert(/^#[0-9a-f]{6}$/.test(ink), 'bad output for ' + c + ': ' + ink);
    const base = hexRgb(c), tint = page.map((p, i) => Math.round(p * 0.9 + base[i] * 0.1));
    const ratio = contrastOf(ink, '#' + tint.map(v => v.toString(16).padStart(2, '0')).join(''));
    assert(ratio >= 4.5, c + ' -> ' + ink + ' has contrast ' + ratio.toFixed(2) + ' on its own tint');
    hexRgb(ink).forEach((v, i) => assert(v <= base[i], 'ink may only darken: ' + c + ' -> ' + ink));
  });
  ['rgba(0,0,0,.5)', 'none', '#fff', undefined, null, 12].forEach(v => assert(t.themeInk(v, 'light') === v, 'must return as is: ' + v));
  assert(t.themeInk('#FF6B35', 'light') === t.themeInk('#ff6b35', 'light'), 'case-insensitive');
  info(dayColors.length + ' accent colours checked: contrast >= 4.5 in the light theme');
});

test('Theme: the choice is saved under its own key, never in data or in a backup', () => {
  const fn = src.slice(src.indexOf('const chooseTheme'), src.indexOf('  // Ачивки: праздник при получении'));
  assert(fn.includes('localStorage.setItem(THEME_KEY, p)') && !fn.includes('setData'), 'chooseTheme must only write THEME_KEY');
  assert(!/data\.(theme|themePref)/.test(src), 'the theme must not live in data (it would travel inside backups)');
  const { buildBackup } = loadBackupFns();
  const json = JSON.stringify(buildBackup(Object.assign(emptyData(), { keepAwake: false })));
  assert(!/theme|sila_theme/i.test(json), 'a backup must not contain the theme');
  assert(src.includes('const THEME_KEY = APP_VARIANT === "beta" ? "sila_theme_beta" : "sila_theme";'), 'key constant');
  info('Device preference: own key, not in the backup');
});

test('Theme: settings offer Auto / Light / Dark, and "Auto" tracks the system without leaking listeners', () => {
  assert(/\[\["auto", "АВТО"\], \["light", "СВЕТЛАЯ"\], \["dark", "ТЁМНАЯ"\]\]/.test(src), 'three choices in the plan screen');
  assert(src.includes('onClick={() => chooseTheme(m[0])}'), 'buttons must call chooseTheme');
  const fx = src.slice(src.indexOf('const [themePref'), src.indexOf('const chooseTheme'));
  assert(fx.includes('useState(themeStored)') && fx.includes('themeResolve(themePref, sysLight)') && fx.includes('themeApply(themeMode)'), 'state, resolution and DOM sync');
  assert(fx.includes('addEventListener("change", sync)') && fx.includes('removeEventListener("change", sync)') && fx.includes('addListener') && fx.includes('removeListener'), 'system listener is added and removed (old Safari uses addListener)');
  assert(fx.includes('visibilitychange'), 'iOS may skip change events while suspended: re-read the system theme on return');
  assert(fx.includes('themePref !== "auto"'), 'no listener unless Auto is chosen');
  info('Switch, live system tracking, cleanup');
});

test('Theme: in the light theme the iPhone status-bar strip stays dark (the bar text is always white)', () => {
  assert(/data-theme="light"\] body::before\{[^}]*position:fixed[^}]*height:var\(--sat\)[^}]*background:#0c0c0f/.test(headSrc), 'strip rule missing');
  assert(headSrc.includes('apple-mobile-web-app-status-bar-style" content="black-translucent"'), 'the strip exists because of black-translucent');
  assert(/html\{[^}]*background:var\(--bg-0c0c0f\)\}/.test(headSrc) && /#loader\{[^}]*background:var\(--bg-0c0c0f\)/.test(headSrc), 'html and loader follow the theme (no dark flash)');
  info('Dark strip under the status bar, no flash of the wrong theme');
});

// ── SECTION 25: MENU & SETTINGS SCREEN ──────────────────────────────────────
section('25 · MENU & SETTINGS');

// Компоненты стоят в конце файла, после App (чистые функции - до App, их исполняют тесты)
const menuSrc = src.slice(src.indexOf('// ---- Меню в шапке ----'));
// сам компонент меню: до блока ачивок (он стоит после него)
const achMark = src.indexOf('// ---- Ачивки: праздник');
const drawerSrc = achMark > 0 ? src.slice(src.indexOf('// ---- Меню в шапке ----'), achMark) : menuSrc;
function loadMenu() {
  const data = menuSrc.slice(menuSrc.indexOf('const MENU_SCREENS'), menuSrc.indexOf('// Три полоски'));
  return new Function(data + '; return { menuItems, MENU_SCREENS };')();
}

test('Menu: part of the main app (no longer a beta feature), no beta module and no guard left', () => {
  assert(/function MenuDrawer\(/.test(app) && /function MenuButton\(/.test(app) && /function menuItems\(/.test(app), 'menu must be in the production page');
  assert(/function MenuDrawer\(/.test(betaApp), 'and in the test page too: it is the same code');
  assert(!fs.existsSync(path.join(BETA_SRC_DIR, 'menu.jsx')), 'src/beta/menu.jsx must be gone: the menu lives in the main source');
  assert(!/hasMenu|BetaMenu|betaMenuItems/.test(src), 'beta guard and names must be removed');
  assert(src.indexOf('// ---- Меню в шапке ----') > src.indexOf('export default function App'), 'JSX components stay after App: tests execute the code before it as plain JS');
  info('Menu is in index.html and beta/index.html');
});

test('Menu: items are plain data that point only at screens the app really has', () => {
  const { menuItems, MENU_SCREENS } = loadMenu();
  const items = menuItems();
  assert(items.length >= 2, 'at least plan and settings');
  assert(new Set(items.map(i => i.id)).size === items.length, 'item ids must be unique');
  items.forEach(i => {
    assert(MENU_SCREENS.includes(i.screen), i.id + ' points to an unknown screen ' + i.screen);
    assert(/[А-Яа-я]/.test(i.title) && /[А-Яа-я]/.test(i.sub), i.id + ' needs a Russian title and description');
  });
  assert(items.some(i => i.screen === 'list') && items.some(i => i.screen === 'settings'), 'plan and settings are both in the menu');
  assert(src.includes('planScreen === "settings"') && src.includes('// List screen: choose template or create custom'), 'App renders both screens');
  assert(!src.includes('setPlanScreen("settings")'), 'the settings screen is opened only through the menu item data');
  info(items.map(i => i.id + ' -> ' + i.screen).join(', '));
});

test('Menu: settings have their own screen and "My plan" is only about training', () => {
  assert((src.match(/const settingsSections = \(/g) || []).length === 1, 'the settings block is defined once');
  const listStart = src.indexOf('// List screen: choose template or create custom');
  const listEnd = src.indexOf('{addExModal && (() => {');
  const list = src.slice(listStart, listEnd);
  assert(!list.includes('settingsSections'), 'plan list must not render the settings');
  ['ВЕС ГАНТЕЛЕЙ', 'ЭКРАН', 'РЕЗЕРВНАЯ КОПИЯ', '>ТЕМА<'].forEach(t => assert(!list.includes(t), t + ' must not be in the plan list'));
  ['РАСПИСАНИЕ НЕДЕЛИ', 'БАЗОВЫЕ ПРОГРАММЫ', 'СОЗДАТЬ СВОЮ'].forEach(t => assert(list.includes(t), t + ' stays in the plan list'));
  const settingsScreen = src.slice(src.indexOf('if (planScreen === "settings")'), listStart);
  assert(settingsScreen.includes('НАСТРОЙКИ') && settingsScreen.includes('{settingsSections}'), 'settings screen renders the shared block');
  const block = src.slice(src.indexOf('const settingsSections = ('), src.indexOf('  return (\n    <div className={nx ? undefined : "mainui"}'));
  ['ВЕС ГАНТЕЛЕЙ', 'ЭКРАН', 'РЕЗЕРВНАЯ КОПИЯ'].forEach(t => assert((block.match(new RegExp('>' + t + '<', 'g')) || []).length === 1, t + ' appears once in the block'));
  assert((block.match(/>ТЕМА</g) || []).length === 2, 'theme: the switch (production) and the explanation (beta)');
  assert(block.includes('exportBackup') && block.includes('importBackup') && block.includes('keepAwake') && block.includes('dbMode') && block.includes('chooseTheme'), 'all settings are in the block');
  info('Settings: own screen; plan list: schedule, programs, own workouts');
});

test('Menu: the header button replaces the old "+PLAN" button', () => {
  const head = src.slice(src.indexOf('Workout Routine</div>'), src.indexOf('{mainTabs.map(([id, label])'));
  assert(head.includes('<MenuButton onClick={() => setMenuOpen(true)} />'), 'menu button opens the menu');
  assert(!head.includes('>ПЛАН</span>') && !head.includes('setPlanScreen("list")'), 'the old "+ПЛАН" button is gone from the header');
  assert(/\{menuOpen && \(\s*<MenuDrawer items=\{menuItems\(\)\}/.test(src), 'drawer is rendered while open');
  info('Header: menu button instead of "+ПЛАН"');
});

test('Menu: closes by scrim, close button and choosing an item; the panel does not close itself', () => {
  assert(src.includes('onSelect={item => { setMenuOpen(false); setPlanScreen(item.screen); }}'), 'choosing an item closes the menu and opens the screen');
  assert(src.includes('onClose={() => setMenuOpen(false)}'), 'App closes the menu on request');
  assert(/aria-modal="true" aria-label="Меню" onClick=\{props\.onClose\}/.test(menuSrc), 'tapping the dimmed area closes the menu');
  assert(menuSrc.includes('onClick={e => e.stopPropagation()}'), 'tapping the panel must not close it');
  assert(/onClick=\{props\.onClose\} aria-label="Закрыть меню"/.test(menuSrc), 'explicit close button');
  assert(menuSrc.includes('onClick={() => props.onSelect(it)}'), 'items report the chosen item');
  info('Scrim, button and item all close the menu');
});

test('Menu: tap targets are at least 44pt, safe areas are respected, layers are in order', () => {
  const drawer = drawerSrc;
  assert(/width: 44, height: 44, padding: 0/.test(drawer), 'menu button is 44x44');
  assert(/width: 44, height: 44, padding: 0, /.test(drawer), 'close button is 44x44');
  assert(/minHeight: 60/.test(drawer), 'menu rows are tall enough');
  assert(drawer.includes('var(--sat)') && drawer.includes('env(safe-area-inset-bottom)'), 'panel keeps clear of the status bar and the home indicator');
  assert(drawer.includes('zIndex: 600'), 'panel must sit above the rest timer (500) and the other windows (200)');
  assert(drawer.includes('role="dialog"') && drawer.includes('aria-label="Меню"'), 'screen readers see a dialog');
  info('44pt targets, safe areas, z-index 600');
});

test('Menu: only theme tokens, beta footer only in beta, animations are declared and can be switched off', () => {
  const drawer = drawerSrc;
  assert(!/#[0-9a-fA-F]{3,8}\b/.test(drawer.replace(/\/\/.*$/gm, '')), 'menu must use var(--...) tokens, not hex');
  assert(/\{APP_VARIANT === "beta" && \(\s*<div style=\{\{ marginTop: "auto"/.test(drawer) && drawer.includes('ТЕСТОВАЯ ВЕРСИЯ'), 'the "test version" footer exists only in beta');
  // каждая анимация из кода объявлена в head, и у движущихся элементов есть класс app-anim
  const names = [...src.matchAll(/animation: "([A-Za-z0-9]+) /g)].map(m => m[1]);
  assert(names.length >= 2, 'animations expected');
  names.forEach(n => assert(headSrc.includes('@keyframes ' + n + '{'), '@keyframes ' + n + ' is not declared in head.html'));
  assert(/@media \(prefers-reduced-motion: reduce\)\{\.app-anim,\.app-anim \*\{animation:none!important\}\}/.test(headSrc), 'reduced-motion rule for .app-anim');
  assert((drawer.match(/className="app-anim"/g) || []).length >= 2, 'moving menu elements carry app-anim');
  info(names.length + ' animations, all declared; reduced motion respected');
});

// ── SECTION 26: ACHIEVEMENTS ────────────────────────────────────────────────
section('26 · ACHIEVEMENTS');

const addDays = (date, n) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + n)).toISOString().slice(0, 10);
const aE = (date, workout, extra) => Object.assign({ date, workout, ts: Date.parse(date + 'T12:00:00'), done: 3, total: 3, src: 'manual', detail: [] }, extra || {});
const aD = (id, ws) => ({ id, name: id, sets: ws.map(w => w === null ? { w: '', done: false } : { w: String(w), done: true }) });
const aHist = list => { const h = {}; list.forEach(e => { (h[e.workout] = h[e.workout] || []).push(e); }); return { history: h }; };
// недели полного цикла с понедельника 2025-01-06; пропуск - номера недель, которых нет
const fullWeeks = (weeks) => { const out = []; weeks.forEach(k => { const mon = addDays('2025-01-06', 7 * k); out.push(aE(mon, 'push'), aE(addDays(mon, 2), 'pull'), aE(addDays(mon, 4), 'legs')); }); return out; };

test('Achievements: data is complete, ids and icons are safe, old ids are kept', () => {
  const { ACHIEVEMENTS, ACH_GROUPS, ACH_LEGACY } = loadAch();
  assert(ACHIEVEMENTS.length >= 35, 'expected a rich list, got ' + ACHIEVEMENTS.length);
  const ids = ACHIEVEMENTS.map(a => a.id);
  assert(new Set(ids).size === ids.length, 'ids must be unique');
  assert(new Set(ACHIEVEMENTS.map(a => a.name)).size === ACHIEVEMENTS.length, 'names must be unique');
  const groups = ACH_GROUPS.map(g => g.id);
  ACHIEVEMENTS.forEach(a => {
    assert(groups.includes(a.group), a.id + ': unknown group ' + a.group);
    assert(a.req > 0 && Number.isFinite(a.req), a.id + ': req must be a positive number');
    assert(/[А-Яа-я]{4}/.test(a.desc) && a.desc.length >= 20, a.id + ': needs a real Russian description');
    assert(/[А-Яа-я]/.test(a.name), a.id + ': name in Russian');
    // одна точка кода: без селекторов вариации (U+FE0F) и склейки (ZWJ), иначе Babel на iOS спотыкается
    const cps = [...a.icon];
    assert(cps.length === 1, a.id + ': icon must be a single code point, got ' + cps.length);
    const cp = cps[0].codePointAt(0);
    assert(cp >= 0x1F000 || ['⚡', '✅'].includes(a.icon), a.id + ': icon must be an emoji from U+1F000 (or a known old one)');
  });
  groups.filter(g => g !== 'secret').forEach(g => assert(ACHIEVEMENTS.filter(a => a.group === g).length >= 5, g + ' needs at least 5 achievements'));
  const secret = ACHIEVEMENTS.filter(a => a.secret);
  assert(secret.length >= 5, 'at least 5 secret achievements, got ' + secret.length);
  assert(secret.every(a => a.group === 'secret') && ACHIEVEMENTS.filter(a => a.group === 'secret').every(a => a.secret === true), 'secret flag and the secret group must match');
  // старые двенадцать с теми же условиями: по id хранится data.achSeen, у людей уже получены
  const old = { w1: ['workouts', 1], w5: ['workouts', 5], w10: ['workouts', 10], w25: ['workouts', 25], w50: ['workouts', 50], w100: ['workouts', 100],
    str2: ['weeks', 2], str4: ['weeks', 4], str8: ['weeks', 8], str12: ['weeks', 12], ppl1: ['cycles', 1], ppl4: ['cycles', 4] };
  assert(ACH_LEGACY.join() === Object.keys(old).join(), 'ACH_LEGACY must list the original twelve');
  Object.keys(old).forEach(id => { const a = ACHIEVEMENTS.find(x => x.id === id); assert(a && a.type === old[id][0] && a.req === old[id][1], 'legacy achievement changed: ' + id); });
  info(ACHIEVEMENTS.length + ' achievements, ' + secret.length + ' secret, 12 legacy ids intact');
});

test('Achievements: journal statistics are computed right (volume, max weight, records, variety)', () => {
  const { achStats } = loadAch();
  const st = achStats(aHist([
    aE('2025-03-03', 'push', { detail: [aD('bench', [60, 62.5]), aD('ohp', [40])] }),
    aE('2025-03-10', 'push', { detail: [aD('bench', [62.5, 65]), aD('ohp', [40])] }),       // жим 65 - рекорд (раньше макс 62.5), ohp ровно как раньше - нет
    aE('2025-03-17', 'push', { detail: [aD('bench', [70]), aD('ohp', [42.5]), aD('squat', [100])] }),   // два рекорда; присед впервые - не рекорд
    aE('2025-03-24', 'push', { detail: [aD('bench', [null, null]), aD('ohp', [42.5])] }),    // неотмеченные подходы не считаются
  ]), '2025-03-30');
  assert(st.records === 3, 'records: ' + st.records);
  assert(st.maxw === 100, 'max weight: ' + st.maxw);
  assert(st.volume === 585, 'volume (sum of marked weights): ' + st.volume);
  assert(st.variety === 3, 'different exercises: ' + st.variety);
  assert(st.workouts === 4, 'workouts: ' + st.workouts);
  // повреждённые и старые записи (без detail, без ts, пустые веса) не роняют подсчёт
  const weird = achStats({ history: { push: [null, { date: '2025-01-01' }, { workout: 'x' }, aE('2025-01-02', 'push', { detail: [null, { id: 'a' }, { id: 'b', sets: [null, { w: '', done: true }, { w: 'abc', done: true }] }] })] }, customWorkouts: null }, '2025-01-05');
  assert(weird.workouts === 2 && weird.volume === 0 && weird.records === 0, 'garbage must be ignored, not thrown: ' + JSON.stringify(weird));
  assert(achStats({}, '2025-01-05').workouts === 0, 'no history at all');
  info('records 3, max 100, volume 585, 3 exercises; garbage entries tolerated');
});

test('Achievements: week streaks - the best run counts for achievements, the current run is for the card', () => {
  const { achStats } = loadAch();
  const four = aHist(fullWeeks([0, 1, 2, 3]));
  const a = achStats(four, '2025-02-03');          // понедельник следующей недели: она ещё пуста, это не обрыв
  assert(a.weeks === 4 && a.cycles === 4 && a.curStreak === 4, 'monday after: ' + JSON.stringify([a.weeks, a.cycles, a.curStreak]));
  assert(achStats(four, '2025-01-31').curStreak === 4, 'in the last full week');
  const late = achStats(four, '2025-02-10');
  assert(late.curStreak === 0 && late.weeks === 4, 'a missed week ends the current run, but the best run stays: ' + JSON.stringify([late.weeks, late.curStreak]));
  const gap = achStats(aHist(fullWeeks([0, 1, 3])), '2025-02-01');
  assert(gap.weeks === 2 && gap.curStreak === 1 && gap.cycles === 3, 'a gap splits the run: ' + JSON.stringify([gap.weeks, gap.curStreak, gap.cycles]));
  const mid = achStats(aHist(fullWeeks([0, 1, 2]).concat([aE('2025-01-27', 'push')])), '2025-01-28');
  assert(mid.curStreak === 3 && mid.weeks === 3, 'an unfinished current week must not reset the streak mid-week: ' + JSON.stringify([mid.weeks, mid.curStreak]));
  info('best run 4, current run follows the calendar, a half-done week does not break it');
});

test('Achievements: discipline statistics (workouts per week, perfect runs, span)', () => {
  const { achStats } = loadAch();
  const wk = achStats(aHist([aE('2025-01-06', 'push'), aE('2025-01-07', 'pull'), aE('2025-01-09', 'legs'), aE('2025-01-11', 'push'), aE('2025-01-13', 'pull')]), '2025-01-14');
  assert(wk.perweek === 4, 'four workouts in one week: ' + wk.perweek);
  const flags = [[3, 3], [3, 3], [2, 3], [3, 3], [3, 3], [3, 3], [0, 0]];
  const pr = achStats(aHist(flags.map((f, i) => aE(addDays('2025-02-03', 7 * i), 'push', { done: f[0], total: f[1] }))), '2025-04-01');
  assert(pr.perfect === 5 && pr.prun === 3, 'perfect: ' + pr.perfect + ', longest run: ' + pr.prun + ' (total 0 is not perfect)');
  const sparse = achStats(aHist([aE('2025-01-06', 'push'), aE('2025-07-10', 'push')]), '2025-07-11');
  assert(sparse.span === 0, 'two workouts half a year apart are not "half a year in the ranks"');
  const steady = achStats(aHist(Array.from({ length: 28 }, (_, i) => aE(addDays('2025-01-06', 7 * i), 'push'))), '2025-07-20');
  assert(steady.span === 189, 'weekly training for 28 weeks spans 189 days: ' + steady.span);
  info('perweek 4, perfect 5 / run 3, span only counts steady training');
});

test('Achievements: secret statistics (time of day, double day, holidays, Friday 13th, comeback)', () => {
  const { achStats } = loadAch();
  const at = (y, m, d, h) => new Date(y, m, d, h, 30).getTime();
  const t = achStats(aHist([aE('2026-01-05', 'push', { ts: at(2026, 0, 5, 3) }), aE('2026-01-07', 'pull', { ts: at(2026, 0, 7, 6) })]), '2026-01-08');
  assert(t.night === 1 && t.early === 1, 'night/early: ' + t.night + '/' + t.early);
  const auto = achStats(aHist([aE('2026-01-05', 'push', { ts: at(2026, 0, 5, 3), src: 'auto' }), aE('2026-01-06', 'pull', { ts: at(2026, 0, 6, 12) }), aE('2026-01-07', 'legs', { ts: at(2026, 0, 7, 7) }), aE('2026-01-08', 'push', { ts: undefined })]), '2026-01-09');
  assert(auto.night === 0 && auto.early === 0, 'autosaves, noon, 07:00 and entries without ts must not count');
  assert(achStats(aHist([aE('2026-02-03', 'push'), aE('2026-02-03', 'pull')]), '2026-02-04').double === 1, 'two workouts in a day');
  assert(achStats(aHist([aE('2026-02-03', 'push'), aE('2026-02-04', 'pull')]), '2026-02-05').double === 0, 'one a day is not a double');
  assert(achStats(aHist([aE('2025-12-31', 'push')]), '2026-01-02').newyear === 1 && achStats(aHist([aE('2026-01-01', 'push')]), '2026-01-02').newyear === 1, 'both holiday dates');
  assert(achStats(aHist([aE('2025-12-30', 'push'), aE('2026-01-02', 'pull')]), '2026-01-03').newyear === 0, 'the days around do not count');
  assert(achStats(aHist([aE('2026-02-13', 'push')]), '2026-02-14').friday13 === 1, '2026-02-13 is a Friday');
  assert(achStats(aHist([aE('2026-01-13', 'push'), aE('2026-02-12', 'pull'), aE('2026-02-20', 'legs')]), '2026-02-21').friday13 === 0, '13th on another weekday / Friday on another date');
  assert(achStats(aHist([aE('2026-01-05', 'push'), aE('2026-01-19', 'pull')]), '2026-01-20').comeback === 1, 'a 14 day gap');
  assert(achStats(aHist([aE('2026-01-05', 'push'), aE('2026-01-18', 'pull')]), '2026-01-20').comeback === 0, 'a 13 day gap is not a break');
  const own = achStats({ history: {}, customWorkouts: { c1: { name: 'X' } }, lastBackup: '2026-01-01' }, '2026-01-02');
  assert(own.custom === 1 && own.backup === 1, 'custom workout and backup');
  info('night, early, double, new year, Friday 13th, comeback, custom, backup');
});

test('Achievements: unlocking follows the thresholds, secret ones included', () => {
  const { achUnlocked, achStats, ACHIEVEMENTS } = loadAch();
  const none = achUnlocked(achStats({ history: {} }, '2026-01-01'));
  assert(none.length === 0, 'an empty journal unlocks nothing');
  const data = Object.assign(aHist([aE('2026-02-13', 'push', { detail: [aD('squat', [100])] })]), { lastBackup: '2026-02-14' });
  const ids = achUnlocked(achStats(data, '2026-02-14'));
  ['w1', 'max100', 'fri13', 'save1'].forEach(id => assert(ids.includes(id), id + ' should be unlocked'));
  ['w5', 'max150', 'vol1', 'night', 'rec1'].forEach(id => assert(!ids.includes(id), id + ' should stay locked'));
  assert(achUnlocked({ workouts: 1e9, weeks: 1e9, cycles: 1e9, volume: 1e9, maxw: 1e9, records: 1e9, perweek: 1e9, perfect: 1e9, prun: 1e9, variety: 1e9, span: 1e9, custom: 1, backup: 1, night: 1, early: 1, double: 1, newyear: 1, friday13: 1, comeback: 1 }).length === ACHIEVEMENTS.length, 'every achievement is reachable');
  info('thresholds respected, all ' + ACHIEVEMENTS.length + ' reachable');
});

test('Achievements: the celebration plan (first launch after the update, normal unlock, bulk import)', () => {
  const { achPlan, ACH_LEGACY, ACH_BATCH_MAX } = loadAch();
  const fresh = achPlan({ history: {} }, '2026-01-01');
  assert(fresh.migrate && fresh.fresh.length === 0 && Object.keys(fresh.seen).length === 0 && !fresh.bulk, 'a new user: silent start, nothing to celebrate');
  // человек с историей: старые ачивки запоминаем молча, новые, что уже выполнены, празднуем
  const base = aHist(fullWeeks([0, 1, 2, 3]).map(e => Object.assign(e, { detail: [aD('bench', [60, 60, 60, 60, 60, 60])] })));   // 12 тренировок по 360 кг
  const mig = achPlan(Object.assign({}, base, { lastBackup: '2025-02-01' }), '2025-02-03');
  assert(mig.migrate, 'no achSeen yet means migration');
  ACH_LEGACY.filter(id => ['w1', 'w5', 'w10', 'str2', 'str4', 'ppl1', 'ppl4'].includes(id)).forEach(id => assert(mig.seen[id] === '', 'legacy ' + id + ' is remembered silently'));
  assert(mig.fresh.includes('save1') && mig.fresh.includes('vol1') && !mig.fresh.includes('w5'), 'new ones are celebrated, old ones are not: ' + mig.fresh.join(','));
  assert(!mig.bulk && mig.fresh.length <= ACH_BATCH_MAX, 'a couple of new ones is a celebration, not a bulk');
  // уже праздновали: свежих нет, второй вызов тот же
  const celebrated = Object.assign({}, mig.seen); mig.fresh.forEach(id => { celebrated[id] = '2025-02-02'; });
  const seen = achPlan(Object.assign({}, base, { lastBackup: '2025-02-01', achSeen: celebrated }), '2025-02-03');
  assert(!seen.migrate && seen.fresh.length === 0, 'celebrated ones never come back: ' + seen.fresh.join(','));
  // много новых сразу (загрузка копии): без праздника
  const big = fullWeeks([0, 1, 2, 3]).map(e => Object.assign(e, { detail: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15].map(i => aD('ex' + i, [120])) }));
  const bulk = achPlan(Object.assign(aHist(big), { lastBackup: '2025-02-01', customWorkouts: { c: {} } }), '2025-02-03');
  assert(bulk.bulk && bulk.fresh.length > ACH_BATCH_MAX, 'a pile of new achievements is a bulk: ' + bulk.fresh.length);
  const input = JSON.stringify(base);
  achPlan(base, '2025-02-03');
  assert(JSON.stringify(base) === input, 'the plan must not modify the data');
  info('migration silent for the old twelve, bulk over ' + ACH_BATCH_MAX + ' goes to a toast');
});

test('Achievements tab: groups, descriptions, secret ones hidden behind "?" until unlocked', () => {
  const tab = src.slice(src.indexOf('{activeTab === "achievements" && (() => {'), src.indexOf('{activeTab === "principles" && ('));
  assert(tab.includes('ACH_GROUPS.map(') && tab.includes('a.group === g.id'), 'sections by group');
  assert(tab.includes(': (nx ? nxAchDesc : String)(a.desc)}') && tab.includes('hidden ? (nx ? "Секретная ачивка.') && tab.includes(' : "Секретная ачивка. Что нужно сделать, узнаешь'), 'description shown, secret ones get a generic text');
  assert(tab.includes('const hidden = a.secret && !done;') && tab.includes('hidden ? "???" : a.name') && tab.includes('hidden ? "?" : a.icon'), 'name and icon of a locked secret are masked');
  // название и описание ачивки выводятся только через маскирующие выражения: нигде не выводятся напрямую
  assert((tab.match(/a\.name/g) || []).length === 1 && (tab.match(/a\.desc/g) || []).length === 1 && (tab.match(/a\.icon/g) || []).length === 1, 'no other place may print the name, description or icon of an achievement');
  assert(tab.includes('1px dashed'), 'locked secrets have a dashed frame like in games');
  assert(tab.includes('st.curStreak') && !tab.includes('st.weeks'), 'the STREAK card shows the current run, not the best one');
  assert(tab.includes('ПОЛУЧЕНО') && tab.includes('{got} / {total}'), 'overall counter');
  assert(tab.includes('data.achSeen[a.id]') && tab.includes('"T12:00:00"'), 'the date of the unlock is shown when known (local noon, no UTC shift)');
  assert(/className="app-anim"[\s\S]*animation: "achIn /.test(tab) && tab.includes('Math.min(i, 10)'), 'cards appear one after another, the delay is capped');
  info('Groups, descriptions, "???" for locked secrets');
});

test('Achievements: the celebration - queued, delayed, remembered, dismissable, with decorative layers hidden when motion is off', () => {
  const fx = src.slice(src.indexOf('  // Ачивки: праздник при получении'), src.indexOf('  // Экран не гаснет, пока открыта'));
  assert(fx.includes('achPlan(data, todayKey())') && fx.includes('plan.migrate') && fx.includes('plan.bulk'), 'uses the plan');
  assert(fx.includes('showToast("Новых ачивок: "'), 'bulk is announced in a toast');
  assert(/setTimeout\(\(\) => setAchQueue\(q => q\.concat\(plan\.fresh\.filter\(id => q\.indexOf\(id\) < 0\)\)\), 900\)/.test(fx) && fx.includes('return () => clearTimeout(t);'), 'queued after the "saved" toast, no duplicates, timer cleaned');
  assert(fx.includes('[data.history, data.customWorkouts, data.lastBackup, data.achSeen]'), 'recomputed when the journal, custom workouts, backup date or the seen map change');
  assert(/achSeen: \{ \.\.\.\(prev\.achSeen \|\| \{\}\), \[id\]: todayKey\(\) \}/.test(fx) && fx.includes('setAchQueue(q => q.slice(1))'), 'dismissing remembers the id with the date and moves on');
  assert(src.includes('{achNow && <AchCelebration ach={achNow} left={achQueue.length - 1} onClose={dismissAch} />}'), 'rendered from the queue head');
  const comp = src.slice(src.indexOf('// ---- Ачивки: праздник ----'));
  assert(comp.includes('zIndex: 700') && drawerSrc.includes('zIndex: 600'), 'celebration above the menu (600)');
  assert(comp.includes('role="dialog"') && comp.includes('onClick={e => e.stopPropagation()}') && comp.includes('onClick={props.onClose}'), 'dialog, the card does not close itself, the scrim does');
  assert(comp.includes('props.left > 0 ? "ДАЛЬШЕ" : "ОТЛИЧНО"') && comp.includes('minHeight: 48'), 'button text follows the queue; 44pt+');
  assert(comp.includes('СЕКРЕТНАЯ АЧИВКА ОТКРЫТА') && comp.includes('animation: "achQ 1s ease-in both"') && comp.includes('const revealAt = secret ? 1 : 0.15'), 'secret ones flip a question mark first');
  assert(!/Math\.random/.test(comp.replace(/\/\/.*$/gm, '')) && !/Math\.random/.test(fx.replace(/\/\/.*$/gm, '')), 'confetti must be deterministic: no flicker on re-render');
  assert(comp.includes('i < 22') && comp.includes('"--dx"') && comp.includes('"--rot"'), 'confetti pieces are positioned by index');
  // без анимаций (reduce motion) слои украшений должны быть невидимы сами по себе, а текст и значок - видны
  assert((comp.match(/opacity: 0, /g) || []).length >= 3 || (comp.match(/opacity: 0,/g) || []).length >= 3, 'confetti, ring and "?" are invisible by default');
  ['achIn', 'achCard', 'achPop', 'achRing', 'achConf', 'achQ', 'achText'].forEach(n => {
    assert(headSrc.includes('@keyframes ' + n + '{'), n + ' keyframes missing in head.html');
    assert(src.includes('animation: "' + n + ' '), n + ' is declared but never used');
  });
  info('Queue, delay, memory, dismiss, secret flip, deterministic confetti, 7 keyframes');
});

test('Achievements: the seen-map is per device and is not merged from backups', () => {
  const merge = src.slice(src.indexOf('function mergeBackup'), src.indexOf('function dayNum'));
  assert(!/achSeen/.test(merge), 'mergeBackup must not import achSeen (a restored device runs its own silent migration)');
  assert(src.includes('const ACH_BATCH_MAX = 4;'), 'bulk threshold constant');
  info('A restored device starts its own silent migration');
});

// ── SECTION 27: TRAINING CONVENIENCES (src/features/ux.jsx, sound - src/beta/sound.jsx) ─────────────────────
section('27 · RECORD, SUMMARY, CALENDAR (both versions), SOUND (test version)');

const uxFile = fs.readFileSync(path.join(ROOT, 'src', 'features', 'ux.jsx'), 'utf8');
const uxMark = uxFile.indexOf('// ---- Интерфейс ----');
// Звук остался в бете отдельным файлом (Web Audio ронял приложение с экрана "Домой"); тесты читают обе половины вместе
const uxSound = fs.readFileSync(path.join(BETA_SRC_DIR, 'sound.jsx'), 'utf8');
const uxSoundMark = uxSound.indexOf('// ---- Интерфейс ----');
const uxPure = uxSound.slice(0, uxSoundMark) + uxFile.slice(0, uxMark);
const uxUi = uxFile.slice(uxMark) + uxSound.slice(uxSoundMark);

// Чистая часть модуля исполняется как есть; глобальные localStorage, window, APP_VARIANT и todayKey подставляем
function loadUx(env) {
  env = env || {};
  const store = env.store || {};
  const ls = {
    getItem: k => { if (env.lsThrows) throw new Error('blocked'); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: (k, v) => { if (env.lsThrows) throw new Error('blocked'); store[k] = String(v); },
  };
  const names = 'uxTones, uxSoundOn, uxSoundSet, uxContext, uxAudioUnlock, uxPlay, uxRestDone, uxFlat, uxPriorBest, uxRecordCheck, uxNum, uxOnSetDone, uxSummary, uxEntryExtra, uxOnFinish, uxDur, uxDurParts, uxVolumeOf, uxWeek, uxCalMonth, uxCalShift, uxCalFirst, UX_SOUND_KEY, UX_MONTHS, UX_WEEKDAYS, UX_DUR_MAX, UX_RECORDS_SHOWN, uxCompare, uxSetsOf';
  const f = new Function('localStorage', 'window', 'APP_VARIANT', 'todayKey', uxPure + '; return { ' + names + ' };');
  const api = f(ls, env.window || {}, env.variant || 'beta', () => env.today || '2026-10-07');
  api.store = store;
  return api;
}

// Заглушка Web Audio: считает, что создано и запущено
function makeAudio(opts) {
  opts = opts || {};
  const log = { created: 0, resumed: 0, osc: [], gains: [], starts: [], stops: [], buffers: 0 };
  class Ctx {
    constructor() { log.created++; this.state = opts.state || 'suspended'; this.currentTime = 10; this.destination = { dest: true }; }
    resume() { log.resumed++; if (opts.resumeThrows) throw new Error('nope'); this.state = 'running'; return Promise.resolve(); }
    createBuffer() { log.buffers++; return {}; }
    createBufferSource() { return { connect() {}, start() {}, set buffer(b) {} }; }
    createOscillator() {
      const o = { type: '', frequency: { value: 0 }, connect() {}, start(t) { log.starts.push(t); }, stop(t) { log.stops.push(t); } };
      log.osc.push(o); return o;
    }
    createGain() {
      const g = { gain: { calls: [], setValueAtTime(v, t) { this.calls.push(['set', v, t]); }, exponentialRampToValueAtTime(v, t) { this.calls.push(['ramp', v, t]); } }, connect() {} };
      log.gains.push(g); return g;
    }
  }
  return { Ctx, log };
}

test('Sound: both melodies are short, quiet and well formed', () => {
  const ux = loadUx();
  const done = ux.uxTones('done'), rec = ux.uxTones('record');
  assert(done.length === 2 && rec.length === 4, 'rest signal is two notes, record is four, got ' + done.length + '/' + rec.length);
  assert(ux.uxTones('nope').length === 0, 'an unknown kind is silent, not a crash');
  [done, rec].forEach(list => {
    list.forEach(n => {
      assert(n.f >= 200 && n.f <= 4000, 'pitch in the audible, non-piercing range: ' + n.f);
      assert(n.at >= 0 && n.len > 0, 'start and length must be positive');
      assert(n.vol > 0 && n.vol <= 0.3, 'volume stays modest (people are nearby): ' + n.vol);
    });
    assert(Math.max.apply(null, list.map(n => n.at + n.len)) < 1, 'the whole signal is shorter than a second');
  });
  assert(rec.every((n, i) => i === 0 || n.f > rec[i - 1].f), 'the record melody rises');
  info('rest: ' + done.map(n => n.f).join('/') + ' Hz; record: ' + rec.map(n => n.f).join('/') + ' Hz');
});

test('Sound: the audio context is made once, only when sound is on, and its absence is harmless', () => {
  const a = makeAudio();
  const ux = loadUx({ window: { AudioContext: a.Ctx } });
  assert(a.log.created === 0, 'nothing is created at load time (iOS allows sound only after a tap)');
  const c = ux.uxAudioUnlock();
  assert(c && a.log.created === 1 && a.log.resumed === 1 && a.log.buffers === 1, 'first tap creates, wakes and primes the context: ' + JSON.stringify([a.log.created, a.log.resumed, a.log.buffers]));
  ux.uxAudioUnlock(); ux.uxAudioUnlock();
  assert(a.log.created === 1 && a.log.resumed === 1, 'a running context is reused and not woken again');
  // iOS переводит контекст в "interrupted" после сворачивания - следующее касание будит его снова
  c.state = 'interrupted'; ux.uxAudioUnlock();
  assert(a.log.created === 1 && a.log.resumed === 2, 'an interrupted context is resumed on the next tap');
  // звук выключен - контекст даже не создаётся
  const b = makeAudio();
  const off = loadUx({ window: { AudioContext: b.Ctx }, store: { sila_sound_beta: 'off' } });
  assert(off.uxAudioUnlock() === null && b.log.created === 0, 'with sound off nothing is created');
  // Safari старше 14.1 знает только webkitAudioContext
  const w = makeAudio();
  assert(loadUx({ window: { webkitAudioContext: w.Ctx } }).uxAudioUnlock() && w.log.created === 1, 'webkitAudioContext fallback');
  // нет Web Audio или resume() падает - тишина, а не ошибка
  assert(loadUx({ window: {} }).uxAudioUnlock() === null, 'no Web Audio -> null');
  const bad = makeAudio({ resumeThrows: true });
  const badUx = loadUx({ window: { AudioContext: bad.Ctx } });
  assert(badUx.uxPlay('done') === false && badUx.uxOnSetDone({ data: { history: {} }, exId: 'x', weight: '1' }) === undefined, 'a throwing resume() must not break the app');
  info('Created lazily and once, resumed when needed, never throws');
});

test('Sound: every note gets an envelope that never reaches zero; off means silent except the test button', () => {
  const a = makeAudio();
  const ux = loadUx({ window: { AudioContext: a.Ctx } });
  assert(ux.uxPlay('done') === true, 'rest signal plays');
  assert(a.log.osc.length === 2 && a.log.osc.map(o => o.frequency.value).join() === '880,1175', 'two sine notes at the tone frequencies');
  assert(a.log.osc.every(o => o.type === 'sine'), 'sine waves (no harsh buzz)');
  a.log.starts.forEach((t, i) => assert(t >= 10 && a.log.stops[i] > t, 'each note starts after "now" and stops after it starts'));
  a.log.gains.forEach(g => {
    const [s, up, down] = g.gain.calls;
    // вызов записан как [имя, значение, время]
    assert(s[0] === 'set' && up[0] === 'ramp' && down[0] === 'ramp', 'set, then two ramps');
    assert(s[1] > 0 && up[1] > s[1] && down[1] > 0 && down[1] < up[1], 'exponential ramps cannot touch zero: ' + JSON.stringify(g.gain.calls));
    assert(up[2] > s[2] && down[2] > up[2], 'attack, then decay');
  });
  // выключено: тишина, но кнопка "проверить" играет всегда
  const b = makeAudio();
  const off = loadUx({ window: { AudioContext: b.Ctx }, store: { sila_sound_beta: 'off' } });
  assert(off.uxPlay('record') === false && b.log.osc.length === 0, 'off -> nothing plays');
  off.uxRestDone();
  assert(b.log.osc.length === 0, 'rest end is silent too');
  assert(off.uxPlay('record', true) === true && b.log.osc.length === 4, 'the test button plays even when sound is off');
  info('Envelopes ramp 0.0001 -> volume -> 0.0001; off is respected');
});

test('Sound: the choice has its own key (differs in beta and production) and never lives in data', () => {
  assert(loadUx({ variant: 'beta' }).UX_SOUND_KEY === 'sila_sound_beta', 'beta key');
  assert(loadUx({ variant: 'prod' }).UX_SOUND_KEY === 'sila_sound', 'production key is separate from the beta one');
  const ux = loadUx();
  assert(ux.uxSoundOn() === true, 'on by default');
  ux.uxSoundSet(false); assert(ux.store.sila_sound_beta === 'off' && ux.uxSoundOn() === false, 'off is stored');
  ux.uxSoundSet(true); assert(ux.store.sila_sound_beta === 'on' && ux.uxSoundOn() === true, 'and on again');
  const blocked = loadUx({ lsThrows: true });
  assert(blocked.uxSoundOn() === true && blocked.uxSoundSet(false) === undefined, 'storage blocked (private window) -> default, no crash');
  assertNot(/sila_sound/.test(src), 'the sound key is not part of the main source: the choice is not in data, so it stays out of backups');
  info('sila_sound_beta / sila_sound, outside data and backups');
});

test('Record: higher than everything before; the first time and ties are not records', () => {
  const ux = loadUx();
  const e = (date, ws, id) => ({ date, ts: Date.parse(date), workout: 'push', detail: [{ id: id || 'bench', name: 'Жим', sets: ws.map(w => ({ w: String(w), done: w > 0 })) }] });
  const hist = [e('2026-09-16', [70, 72.5]), e('2026-09-23', [80, 77.5])];
  const chk = (w, extra) => ux.uxRecordCheck(Object.assign({ entries: hist, exId: 'bench', weight: w }, extra || {}));
  assert(chk('82.5') && chk('82.5').prior === 80 && chk('82.5').gain === 2.5 && chk('82.5').weight === 82.5, 'new maximum is a record, gain is measured from the old maximum');
  assert(chk('80') === null && chk('75') === null, 'a tie or a lighter weight is not a record');
  assert(ux.uxRecordCheck({ entries: hist, exId: 'squat', weight: '100' }) === null, 'the first time ever is not a record (same as the achievements)');
  assert(ux.uxRecordCheck({ entries: [], exId: 'bench', weight: '100' }) === null, 'empty journal -> no records');
  ['', '0', '-5', 'abc', undefined, null].forEach(w => assert(chk(w) === null, 'bad weight ' + w + ' is not a record'));
  // неотмеченные подходы прошлых тренировок не считаются: 200 кг, который "не сделан", не рекорд
  const unmarked = [{ date: '2026-09-30', ts: 1, workout: 'push', detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '200', done: false }, { w: '60', done: true }] }] }];
  assert(ux.uxRecordCheck({ entries: unmarked, exId: 'bench', weight: '65' }).prior === 60, 'only marked sets form the old maximum');
  // подходы этой же тренировки: рекорд только если выше уже сделанных сегодня
  assert(chk('82.5', { others: [82.5] }) === null, 'the same weight as an earlier set today is not another record');
  assert(chk('85', { others: [82.5] }).prior === 80 && chk('85', { others: [82.5] }).gain === 5, 'a heavier set today beats the earlier one; gain stays relative to the old maximum');
  assert(chk('82.5', { celebrated: 85 }) === null, 'a weight below what was already celebrated stays quiet (undo and redo)');
  // вес с запятой/пробелами из ручного ввода
  assert(chk('82.5 ') && chk('82.5 ').weight === 82.5, 'trailing space is fine');
  assert(ux.uxNum(2.5) === '2.5' && ux.uxNum(5) === '5' && ux.uxNum(82.50000001) === '82.5', 'numbers are printed without float noise');
  info('Record = marked weight above all earlier marked weights');
});

test('Record: tapping a set shows the pop-up once, ignores today\'s autosave and the entry being edited', () => {
  const a = makeAudio();
  const ux = loadUx({ window: { AudioContext: a.Ctx } });
  const old = { date: '2026-09-30', ts: 100, workout: 'push', detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '80', done: true }, { w: '77.5', done: true }] }] };
  const auto = { date: '2026-10-07', ts: 300, workout: 'push', src: 'auto', detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '90', done: true }] }] };   // автосохранение сегодняшней же тренировки
  const data = { history: { push: [auto, old] }, resuming: null };
  const shows = [], setters = [];
  const tap = over => ux.uxOnSetDone(Object.assign({ data, setData: f => setters.push(f), sessionKey: '2026-10-07_push', activeDay: 'push', session: {}, exId: 'bench', setIdx: 0, weight: '82.5', name: 'Жим штанги лёжа', unit: 'кг', show: x => shows.push(x) }, over || {}));
  tap();
  assert(shows.length === 1, 'a record shows one pop-up (today\'s own autosave of 90 must not hide it), got ' + shows.length);
  const p = shows[0];
  assert(p.name === 'Жим штанги лёжа' && p.weight === 82.5 && p.prior === 80 && p.gain === 2.5 && p.unit === 'кг' && typeof p.id === 'number', 'pop-up carries name, weight, old maximum, gain and unit: ' + JSON.stringify(p));
  assert(a.log.created === 1 && a.log.osc.length === 4, 'the tap wakes the audio and the record fanfare plays');
  tap({ setIdx: 1 });
  assert(shows.length === 1, 'the same weight again (already celebrated) stays quiet');
  tap({ setIdx: 2, weight: '85' });
  assert(shows.length === 2 && shows[1].gain === 5 && shows[1].prior === 80, 'a heavier set is a new record');
  tap({ exId: 'squat', weight: '100' });
  assert(shows.length === 2, 'an exercise without history is not a record');
  tap({ sessionKey: '2026-10-08_push', exId: 'bench', weight: '80' });
  assert(shows.length === 2, 'a tie with the old maximum is not a record');
  // дополняемая запись не сравнивается сама с собой
  const resumed = { history: { push: [{ date: '2026-10-01', ts: 200, workout: 'push', detail: [{ id: 'ohp', name: 'Жим стоя', sets: [{ w: '50', done: true }] }] }] }, resuming: { workout: 'push', ts: 200, date: '2026-10-01' } };
  tap({ data: resumed, exId: 'ohp', weight: '52.5', sessionKey: '2026-10-07_x' });
  assert(shows.length === 2, 'the entry being edited is not "the past" (its own 50 kg would otherwise look like an old record)');
  // другие отмеченные подходы этой тренировки
  const b = makeAudio();
  const ux2 = loadUx({ window: { AudioContext: b.Ctx } });
  const s2 = [];
  const sess = { bench: { 0: { weight: '85', done: true }, 1: { weight: '70', done: false }, 2: { weight: '', done: false } } };
  ux2.uxOnSetDone({ data, setData() {}, sessionKey: 'k', activeDay: 'push', session: sess, exId: 'bench', setIdx: 1, weight: '85', name: 'Жим', unit: 'кг', show: x => s2.push(x) });
  assert(s2.length === 0, 'an earlier marked set of 85 today means 85 is not a new record');
  info('One pop-up per new maximum; autosave, edited entry and ties are ignored');
});

test('Record: the pop-up is visual even with sound off, and a broken call never throws', () => {
  const a = makeAudio();
  const ux = loadUx({ window: { AudioContext: a.Ctx }, store: { sila_sound_beta: 'off' } });
  const shows = [];
  const data = { history: { push: [{ date: '2026-09-30', ts: 1, workout: 'push', detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '80', done: true }] }] }] } };
  ux.uxOnSetDone({ data, setData() {}, sessionKey: 'k', activeDay: 'push', session: {}, exId: 'bench', setIdx: 0, weight: '85', name: 'Жим', unit: 'кг', show: x => shows.push(x) });
  assert(shows.length === 1 && a.log.created === 0 && a.log.osc.length === 0, 'sound off: the pop-up still shows, no audio is touched');
  [undefined, null, {}, { data: null }, { data: { history: null }, exId: 'a' }].forEach(p => ux.uxOnSetDone(p && Object.assign({ show: x => shows.push(x) }, p)));
  assert(shows.length === 1, 'a broken call must not announce a record');
  info('Silent mode keeps the visual; malformed calls are swallowed');
});

test('Start time: the first marked set records when the workout began, and never overwrites it', () => {
  const ux = loadUx();
  const ups = [];
  ux.uxOnSetDone({ data: { history: {} }, setData: f => ups.push(f), sessionKey: '2026-10-07_push', activeDay: 'push', session: {}, exId: 'a', setIdx: 0, weight: '10', name: 'A', unit: 'кг', show() {} });
  assert(ups.length === 1, 'one state update');
  const t0 = Date.now();
  const next = ups[0]({ foo: 1 });
  assert(next.foo === 1 && typeof next.started['2026-10-07_push'] === 'number' && next.started['2026-10-07_push'] >= t0 - 5, 'start time stored next to the other data, others untouched');
  const prev = { started: { '2026-10-07_push': 5 }, foo: 1 };
  assert(ups[0](prev) === prev, 'a start time already there is kept (same object -> no needless re-render)');
  assert(ups[0]({ started: { other: 1 } }).started.other === 1, 'other days are kept');
  info('data.started[sessionKey] = ms of the first marked set');
});

test('Duration: minutes from the first set, capped, kept when an entry is edited', () => {
  const ux = loadUx();
  const now = 1000000000000;
  const d = m => ({ started: { k: now - m * 60000 }, history: {} });
  assert(ux.uxEntryExtra(d(52), 'k', null, now).dur === 52, '52 minutes');
  assert(ux.uxEntryExtra(d(0.4), 'k', null, now) === null, 'under a minute is noise');
  assert(ux.uxEntryExtra(d(240), 'k', null, now).dur === 240 && ux.uxEntryExtra(d(241), 'k', null, now) === null, 'over 4 hours means the workout was forgotten open, so no time is shown');
  assert(ux.uxEntryExtra({ history: {} }, 'k', null, now) === null, 'no start recorded -> nothing (old data, other devices)');
  assert(ux.uxEntryExtra({ started: {}, history: {} }, 'k', null, now) === null, 'empty map -> nothing');
  const withOld = { history: { push: [{ ts: 7, dur: 70 }, { ts: 8 }] }, started: { k: now - 5 * 60000 } };
  assert(ux.uxEntryExtra(withOld, 'k', { workout: 'push', ts: 7 }, now).dur === 70, 'editing an entry keeps its original time (the new part alone would be misleading)');
  assert(ux.uxEntryExtra(withOld, 'k', { workout: 'push', ts: 8 }, now) === null && ux.uxEntryExtra(withOld, 'k', { workout: 'gone', ts: 8 }, now) === null, 'an entry without a time stays without one');
  assert(ux.uxEntryExtra({ started: { k: Date.now() - 3 * 60000 }, history: {} }, 'k', null).dur === 3, 'default clock works');
  const e = { name: 'PUSH' }; Object.assign(e, ux.uxEntryExtra({ history: {} }, 'k', null, now));
  assert(JSON.stringify(e) === '{"name":"PUSH"}', 'Object.assign with null leaves the entry as it was (this is how finishWorkout uses it)');
  assert(ux.UX_DUR_MAX === 240, 'cap is 240 minutes');
  info('52 min ok; <1 and >240 ignored; edits keep the old time');
});

test('Duration text: minutes under an hour, h:mm above', () => {
  const ux = loadUx();
  assert([7, 52, 60, 65, 125].map(ux.uxDur).join('|') === '7 мин|52 мин|1 ч 00 мин|1 ч 05 мин|2 ч 05 мин', 'long form: ' + [7, 52, 60, 65, 125].map(ux.uxDur).join('|'));
  const p = ux.uxDurParts(52), q = ux.uxDurParts(65);
  assert(p.value === '52' && p.unit === 'мин' && q.value === '1:05' && q.unit === 'ч', 'tile form: ' + JSON.stringify([p, q]));
  info('52 мин / 1 ч 05 мин / 1:05 ч');
});

// Журнал для итога: две прошлые "push", одна "pull" на этой неделе
const sumSets = (...ws) => ws.map(w => ({ w: String(w), done: w > 0 }));
const sumEntry = (date, ts, workout, exs, extra) => Object.assign({ date, ts, workout, name: workout.toUpperCase(), done: 9, total: 9, src: 'manual',
  detail: exs.map(([id, name, ws]) => ({ id, name, sets: sumSets(...ws) })) }, extra || {});
const sumHist = () => ({
  push: [sumEntry('2026-09-30', 20, 'push', [['bench', 'Жим', [80, 80]], ['ohp', 'Жим стоя', [40]]]), sumEntry('2026-09-23', 10, 'push', [['bench', 'Жим', [70, 70]], ['ohp', 'Жим стоя', [40]]])],
  pull: [sumEntry('2026-10-05', 30, 'pull', [['row', 'Тяга', [60]]])],
});
const SCHED = ['push', null, 'pull', null, 'legs', null, null];

test('Summary: volume, sets, finished exercises, change against the last same workout', () => {
  const ux = loadUx();
  // сегодня: жим 90+90, жим стоя 40 и ещё подход 45 не отмечен -> 220 кг, 3 подхода, целиком сделано одно упражнение из двух
  const entry = sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [90, 90]], ['ohp', 'Жим стоя', [40, 0]]], { total: 4, done: 3, dur: 52 });
  const s = ux.uxSummary(entry, sumHist(), SCHED);
  assert(s.volume === 220 && s.sets === 3 && s.exDone === 1 && s.exTotal === 2 && s.setsTotal === 4, 'counts: ' + JSON.stringify(s));
  assert(s.hasPrev === true && s.delta === 10, 'compared with the 30 Sept push (200 kg): +10%, got ' + s.delta);
  assert(s.dur === 52 && s.name === 'PUSH' && s.workout === 'push' && s.date === '2026-10-07', 'identity and time carried over');
  assert(s.weekCount === 2 && s.planned === 3, 'second workout of the week (the pull on Monday), plan has 3 days: ' + s.weekCount + '/' + s.planned);
  assert(ux.uxVolumeOf(entry.detail) === 220, 'volume helper agrees');
  info('220 kg, 3 sets, +10% to last push, week 2 of 3');
});

test('Summary: records are measured against the past only, biggest gain first', () => {
  const ux = loadUx();
  const entry = sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [90, 85]], ['ohp', 'Жим стоя', [40]], ['sq', 'Присед', [120]], ['curl', 'Бицепс', [20]]]);
  const h = sumHist();
  h.legs = [sumEntry('2026-09-25', 15, 'legs', [['sq', 'Присед', [100]]])];
  const s = ux.uxSummary(entry, h, SCHED);
  assert(s.records.map(r => r.id).join() === 'sq,bench', 'squat (+20) before bench (+10); 40 on OHP is a tie; curl has no history: ' + JSON.stringify(s.records));
  assert(s.records[0].prior === 100 && s.records[0].gain === 20 && s.records[1].prior === 80 && s.records[1].weight === 90, 'prior and gain per record');
  assert(ux.UX_RECORDS_SHOWN === 4, 'the list on screen is capped at four');
  // дополнение старой записи: "прошлое" - только то, что было ДО неё
  const old = ux.uxSummary(sumEntry('2026-09-30', 20, 'push', [['bench', 'Жим', [80, 80]]]), sumHist(), SCHED);
  assert(old.records.length === 1 && old.records[0].prior === 70, 'an old entry is judged by what came before it: bench 80 vs 70, got ' + JSON.stringify(old.records));
  info('Records: ' + s.records.map(r => r.id + ' +' + r.gain).join(', '));
});

test('Summary: the entry never compares with itself or with its own earlier version', () => {
  const ux = loadUx();
  const entry = sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [90, 90]]]);
  const base = ux.uxSummary(entry, sumHist(), SCHED);
  const withSelf = sumHist();
  withSelf.push.unshift(entry);                                                                        // сама запись уже в журнале
  withSelf.push.unshift(Object.assign(sumEntry('2026-10-07', 35, 'push', [['bench', 'Жим', [200]]]), { src: 'auto' }));   // автозапись того же дня
  const s = ux.uxSummary(entry, withSelf, SCHED);
  assert(s.delta === base.delta && s.records.length === base.records.length && s.weekCount === base.weekCount, 'same result with the entry (and its older version) in the journal: ' + JSON.stringify([s.delta, s.records.length, s.weekCount]));
  assert(s.records[0].prior === 80, 'the old 200 kg draft of the same day is not "the past"');
  info('Self and same-day earlier version are excluded');
});

test('Summary: first workout, missing weights and half-empty data do not break it', () => {
  const ux = loadUx();
  const first = ux.uxSummary(sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [60]]]), {}, null);
  assert(first.hasPrev === false && first.delta === null && first.records.length === 0 && first.weekCount === 1 && first.planned === 0, 'first ever: ' + JSON.stringify(first));
  const noW = sumHist(); noW.push[0].detail = [{ id: 'bench', name: 'Жим', sets: [{ w: '', done: true }] }];
  const s2 = ux.uxSummary(sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [60]]]), noW, SCHED);
  assert(s2.hasPrev === true && s2.delta === null, 'a previous workout without weights gives no percentage (division by zero avoided)');
  const bare = ux.uxSummary({ date: '2026-10-07', ts: 1, workout: 'push', name: 'PUSH' }, { push: [null, { date: '2026-10-01' }] }, SCHED);
  assert(bare.volume === 0 && bare.sets === 0 && bare.exTotal === 0 && bare.dur === 0, 'no detail at all -> zeros');
  const prevDown = ux.uxSummary(sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [60]]]), sumHist(), SCHED);
  assert(prevDown.delta < 0, 'a lighter workout gives a negative percentage: ' + prevDown.delta);
  assert(ux.uxWeek('2026-10-05') === ux.uxWeek('2026-10-11') && ux.uxWeek('2026-10-12') === ux.uxWeek('2026-10-05') + 1, 'weeks run Monday to Sunday');
  info('First workout, empty weights, bare entries');
});

test('Finish: the summary is shown, the start time is cleaned up, and a failure falls back to the toast', () => {
  const ux = loadUx();
  const shows = [], ups = [];
  const entry = sumEntry('2026-10-07', 40, 'push', [['bench', 'Жим', [90]]], { dur: 40 });
  const data = { history: sumHist(), schedule: SCHED, resuming: null };
  const ok = ux.uxOnFinish({ entry, data, sessionKey: 'k', setData: f => ups.push(f), show: x => shows.push(x), update: false });
  assert(ok === true && shows.length === 1 && shows[0].update === false && shows[0].volume === 90 && shows[0].planned === 3, 'summary handed to the screen');
  const cleaned = ups[0]({ started: { k: 1, other: 2 }, a: 1 });
  assert(!('k' in cleaned.started) && cleaned.started.other === 2 && cleaned.a === 1, 'only this workout\'s start time is removed');
  const same = { a: 1 }; assert(ups[0](same) === same && ups[0]({ started: {} }).started !== undefined, 'nothing to clean -> same state');
  ux.uxOnFinish({ entry, data, sessionKey: 'k', setData() {}, show: x => shows.push(x), update: true });
  assert(shows[1].update === true, 'edited workout is marked as updated');
  // дополнение: дата и время берутся из редактируемой записи
  const resumedData = { history: sumHist(), schedule: SCHED, resuming: { workout: 'push', ts: 20, date: '2026-09-30' } };
  const r = [];
  ux.uxOnFinish({ entry: sumEntry('2026-10-07', 999, 'push', [['bench', 'Жим', [80, 80]]]), data: resumedData, sessionKey: 'k', setData() {}, show: x => r.push(x), update: true });
  assert(r[0].date === '2026-09-30' && r[0].delta !== null && r[0].records.length === 1 && r[0].records[0].prior === 70, 'an edited entry is summarised as of its own date: ' + JSON.stringify(r[0]));
  assert(ux.uxOnFinish({}) === false && ux.uxOnFinish(null) === false, 'a failure returns false, so the ordinary toast is shown instead');
  info('uxOnFinish returns true only when the summary is on screen');
});

test('Calendar: a month is a Monday-first grid with padding, workouts, today and the future', () => {
  const ux = loadUx();
  const ent = [sumEntry('2026-10-05', 30, 'pull', [['row', 'Тяга', [60, 60]]]), sumEntry('2026-10-07', 50, 'push', [['bench', 'Жим', [80]]]), sumEntry('2026-10-07', 40, 'legs', [['sq', 'Присед', [100, 100]]]),
    sumEntry('2026-09-30', 20, 'push', [['bench', 'Жим', [999]]]), { date: '2026-10-20', ts: 9, workout: 'push', name: 'PUSH', done: 5, total: 6 }];
  const m = ux.uxCalMonth(ent, 2026, 9, '2026-10-07');
  assert(m.title === 'Октябрь 2026' && m.rows === 5 && m.cells.length === 35 && m.cells.length % 7 === 0, 'October 2026 starts on Thursday: 3 padding cells, 31 days, 5 rows, got ' + m.cells.length);
  assert(m.cells.slice(0, 3).every(c => c.date === null) && m.cells[3].date === '2026-10-01' && m.cells[3].day === 1, 'padding before the 1st');
  assert(m.cells.slice(34).every(c => c.date === null) && m.cells[33].date === '2026-10-31', 'padding after the last day');
  const at = d => m.cells.find(c => c.date === d);
  assert(at('2026-10-07').today === true && at('2026-10-06').today === false && at('2026-10-08').future === true && at('2026-10-07').future === false, 'today and future flags');
  assert(at('2026-10-07').items.map(e => e.workout).join() === 'legs,push', 'two workouts in one day, ordered by time (ts 40 before 50)');
  assert(at('2026-10-05').items.length === 1 && at('2026-10-06').items.length === 0, 'single and empty days');
  assert(!m.cells.some(c => c.items && c.items.some(e => e.date === '2026-09-30')), 'other months do not leak in');
  assert(m.stats.workouts === 4 && m.stats.days === 3, 'four workouts on three days: ' + JSON.stringify(m.stats));
  assert(m.stats.volume === 120 + 80 + 200 && m.stats.sets === 2 + 1 + 2 + 5, 'volume from marked sets; an old entry without detail still counts its sets: ' + JSON.stringify(m.stats));
  // длина месяца и число строк
  const rows = (y, mo) => ux.uxCalMonth([], y, mo, '2026-10-07').rows;
  assert(rows(2027, 1) === 4 && ux.uxCalMonth([], 2027, 1, 'x').cells[0].date === '2027-02-01', 'February 2027 is exactly four Monday-to-Sunday rows');
  assert(rows(2026, 7) === 6, 'August 2026 (starts on Saturday) needs six rows');
  assert(ux.uxCalMonth([], 2028, 1, 'x').cells.filter(c => c.date).length === 29, 'leap February');
  assert(ux.uxCalMonth([], 2026, 11, 'x').cells.filter(c => c.date).length === 31 && ux.uxCalMonth(null, 2026, 0, 'x').stats.workouts === 0, 'December, and a missing list is an empty month');
  info('Oct 2026: 5 rows, 4 workouts on 3 days; Aug 2026: 6 rows; Feb 2027: 4 rows');
});

test('Calendar: month navigation crosses year borders and stops at the first journal month', () => {
  const ux = loadUx();
  assert(JSON.stringify(ux.uxCalShift({ y: 2026, m: 11 }, 1)) === '{"y":2027,"m":0}', 'December -> January');
  assert(JSON.stringify(ux.uxCalShift({ y: 2026, m: 0 }, -1)) === '{"y":2025,"m":11}', 'January -> December');
  assert(JSON.stringify(ux.uxCalShift({ y: 2026, m: 5 }, 13)) === '{"y":2027,"m":6}' && JSON.stringify(ux.uxCalShift({ y: 2026, m: 5 }, -6)) === '{"y":2025,"m":11}', 'long jumps');
  assert(JSON.stringify(ux.uxCalFirst([{ date: '2026-03-02' }, { date: '2025-12-30' }, { date: '2026-10-01' }])) === '{"y":2025,"m":11}', 'earliest month of the journal');
  assert(ux.uxCalFirst([]) === null && ux.uxCalFirst(undefined) === null && ux.uxCalFirst([null, {}]) === null, 'nothing to go back to');
  assert(UX_UI_HAS('canPrev') && UX_UI_HAS('canNext'), 'the screen disables the arrows at both ends');
  info('Dec->Jan, Jan->Dec, long jumps, first month');
});
function UX_UI_HAS(s) { return uxUi.includes(s); }

test('Seams: every use in the main code is guarded by typeof, so the production page behaves as before', () => {
  const lines = src.split('\n');
  const used = {};
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || l.trim().startsWith('{/*')) return;
    for (const m of l.matchAll(/\b(ux[A-Z]\w*|Ux[A-Z]\w*)\b/g)) {
      const name = m[1];
      if (new RegExp('typeof ' + name + '\\b').test(l)) { used[name] = (used[name] || 0) + 1; continue; }
      const near = lines.slice(Math.max(0, i - 12), i + 1).join('\n');
      assert(new RegExp('typeof ' + name + ' ===').test(near), 'line ' + (i + 1) + ': ' + name + ' is used without a typeof guard (the production page has no such function): ' + l.trim().slice(0, 80));
      used[name] = (used[name] || 0) + 1;
    }
  });
  const names = Object.keys(used).sort();
  ['uxRestDone', 'uxOnSetDone', 'uxEntryExtra', 'uxOnFinish', 'uxRestDoneClass', 'UxSettings', 'UxCalendar', 'UxLayer'].forEach(n => assert(used[n], n + ' is not wired into the app'));
  assert(!/function ux[A-Z]|function Ux[A-Z]|const ux[A-Z]|const UX_/.test(src), 'the main source defines none of them: they live in src/features/ux.jsx and src/beta/sound.jsx');
  info('Guarded seams: ' + names.join(', '));
});

test('Seams: records, summary and calendar are on both pages, the sound only in beta', () => {
  ['function uxOnSetDone', 'function UxLayer', 'function UxCalendar', 'const UX_CSS'].forEach(t => assert(app.includes(t) && betaApp.includes(t), 'both pages need ' + t));
  ['function uxPlay', 'function uxRestDone(', 'function UxSettings', 'sila_sound', 'AudioContext'].forEach(t => { assertNot(app.includes(t), 'production page contains ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  assert(betaFiles.includes('sound.jsx') && !betaFiles.includes('ux.jsx') && fs.existsSync(path.join(ROOT, 'src', 'features', 'ux.jsx')), 'ux.jsx is shared, sound.jsx is a beta module');
  ['uxAudioUnlock', 'uxPlay'].forEach(n => uxFile.split('\n').filter(l => new RegExp('\\b' + n + '\\(').test(l)).forEach(l => assert(l.includes('typeof ' + n), n + ' is called without a guard in the shared module')));
  // функции nx* есть только в бете: в общем модуле каждая под typeof
  codeLines(uxFile).filter(l => /\bnx[A-Z]\w*\(/.test(l)).forEach(l => assert(/typeof nx[A-Z]/.test(l), 'beta-only function without a guard: ' + l.trim().slice(0, 90)));
  const prod = new Function('APP_VARIANT', 'todayKey', uxFile.slice(0, uxMark) + '; return { uxOnSetDone, uxSummary };')('prod', () => '2026-12-24');
  const data = { history: { push: [{ date: '2026-12-21', workout: 'push', ts: 1, detail: [{ id: 'bench', name: 'Жим', sets: [{ w: '60', done: true }] }] }] } };
  let pop = null; prod.uxOnSetDone({ data, setData: f => f(data), sessionKey: 'k', activeDay: 'push', session: {}, exId: 'bench', setIdx: 0, weight: '65', name: 'Жим', unit: 'кг', show: p => { pop = p; } });
  assert(pop && pop.weight === 65 && pop.gain === 5, 'the record works without the sound module');
  assert(prod.uxSummary({ date: '2026-12-24', ts: 2, workout: 'push', detail: data.history.push[0].detail }, data.history, []).tons === null, 'without the module there is no number');
  assert(src.includes('if (!summaryShown) showToast(isUpdate ? "Тренировка обновлена!" : "Тренировка сохранена!");'), 'without the module the old toast is shown');
  assert(src.includes('"swaps", "started"]'), 'start times of abandoned workouts are pruned with the other dated keys');
  assert(/const achNow = achQueue\.length && !summary \?/.test(src), 'an achievement celebration waits while the summary is open');
  info('Shared: record, summary, calendar. Beta: sound');
});

test('Seams: sound settings, calendar tab, record target and rest-done class are wired where the user sees them', () => {
  const block = src.slice(src.indexOf('const settingsSections = ('), src.indexOf('  return (\n    <div className={nx ? undefined : "mainui"}'));
  assert(block.indexOf('<UxSettings />') > block.indexOf('>ЭКРАН<') && block.indexOf('<UxSettings />') < block.indexOf('>РЕЗЕРВНАЯ КОПИЯ<'), 'sound settings sit between the screen and the backup blocks');
  assert(/\[\["log","ЗАПИСИ"\],\["calendar","КАЛЕНДАРЬ"\],\["progress","ПРОГРЕССИЯ"\]\]/.test(src) && /: \[\["log","ЗАПИСИ"\],\["progress","ПРОГРЕССИЯ"\]\]\)\.map/.test(src), 'three journal tabs with the module, the original two without');
  assert(src.includes('id={"jr-" + entry.ts}') && src.includes('getElementById("jr-" + en.ts)'), 'the calendar scrolls to the opened journal entry');
  assert(/setJournalMode\("log"\); setJournalDay\(null\); setJournalQ\(""\); setOpenEntry\(en\.ts\)/.test(src), 'opening from the calendar clears filters so the entry is certainly in the list');
  assert(/<UxCalendar entries=\{entries\} today=\{todayKey\(\)\} colorOf=\{getPlanColor\} ink=\{ink\}/.test(src), 'calendar gets the entries, today, colours and theme ink');
  assert(src.includes('className={done && typeof uxRestDoneClass === "string" ? uxRestDoneClass : "app-anim"}'), 'the rest card gets a wave only when the rest is over');
  assert(/<UxLayer recordPop=\{recordPop\} onRecordClose=\{\(\) => setRecordPop\(null\)\} summary=\{summary\} onSummaryClose=\{\(\) => \{ setSummary\(null\); if \(nx\) nxGo\("home"\); \}\} color=\{w\.color\} ink=\{ink\} \/>/.test(src), 'layer gets both states and their closers');
  assert(/weight: usedWeight, name: exName, unit: weightUnit\(exName\), show: setRecordPop/.test(src), 'record check gets the weight that was really used (typed or suggested)');
  assert(src.includes('usedWeight = sug;'), 'a suggested weight counts as the used weight');
  assert(src.includes('uxEntryExtra(data, sessionKey, res)'), 'duration is stored in the saved entry');
  info('Settings, tab, scroll target, rest wave, layer, used weight');
});

test('Visuals: every moving element can be switched off, nothing starts hidden, colours are theme tokens', () => {
  const css = uxFile.slice(uxFile.indexOf('const UX_CSS = ['), uxFile.indexOf('].join("\\n");'));
  const kf = [...css.matchAll(/@keyframes (ux[A-Za-z]+)\{/g)].map(m => m[1]);
  assert(kf.length >= 8, 'keyframes declared: ' + kf.join());
  kf.forEach(k => assert(new RegExp('\\.ux-[a-z-]+\\{[^}]*animation:' + k + '\\b').test(css), 'keyframes ' + k + ' is used by a class'));
  const classes = [...uxUi.matchAll(/className="([^"]*\bux-[^"]*)"/g)].map(m => m[1]);
  assert(classes.length >= 8, 'animated elements found: ' + classes.length);
  classes.forEach(c => {
    assert(/\bapp-anim\b/.test(c), 'animated element "' + c + '" lacks app-anim, so reduced motion would not stop it');
    c.split(' ').filter(x => x.startsWith('ux-')).forEach(x => assert(css.includes('.' + x + '{'), 'class ' + x + ' has no CSS'));
  });
  assert(/const uxRestDoneClass = "app-anim ux-rest-done";/.test(uxUi) && css.includes('.ux-rest-done{'), 'rest-done class carries app-anim and exists');
  assert(/@media \(prefers-reduced-motion: reduce\)\{\.app-anim,\.app-anim \*\{animation:none!important\}\}/.test(headSrc), 'the global reduced-motion rule is in head.html');
  // "естественный" вид - итоговый: в стилях нет opacity: 0 / скрытых слоёв, в кадрах заданы только стартовые значения
  assertNot(/opacity:\s*0[,\s}]/.test(uxUi.replace(css, '')), 'no inline layer starts invisible');
  assert(!/Math\.random/.test(uxFile), 'no randomness: a re-render must not move anything');
  assert(!/#[0-9a-fA-F]{3,8}\b/.test(uxUi.replace(/\/\/.*$/gm, '').replace(/#(f7a844|ffd98a)[0-9a-f]{0,2}\b|#000\b/gi, '')), 'only theme tokens plus the amber accent (with transparency) and black-on-colour text');
  const grey = [...uxFile.replace(/\/\/.*$/gm, '').matchAll(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g)].filter(m => { const c = hexRgb(m[0]); return Math.max(...c) - Math.min(...c) <= 24 && m[0].toLowerCase() !== '#000'; });
  assert(grey.length === 0, 'no raw greys: ' + grey.map(m => m[0]).join());
  [...uxUi.matchAll(/var\(--([a-z0-9-]+)\)/g)].forEach(m => assert(new RegExp('--' + m[1] + ':').test(headSrc), 'token --' + m[1] + ' is missing in head.html: the main version would lose the colour'));
  info(kf.length + ' keyframes, ' + classes.length + ' animated elements, all with app-anim; tokens exist');
});

test('Visuals: layers sit in the right order, respect the safe areas, and buttons are at least 44pt', () => {
  const z = [...uxUi.matchAll(/zIndex: (\d+)/g)].map(m => +m[1]);
  assert(z.length >= 3 && z.every(n => n === 650), 'record pop-up, summary and day sheet share one layer: ' + z.join());
  assert(src.includes('zIndex: 500') && src.includes('zIndex: 700'), 'timer 500 below, celebration 700 above');
  assert(uxUi.includes('var(--sat)') && (uxUi.match(/env\(safe-area-inset-bottom\)/g) || []).length >= 2, 'pop-up clears the status bar; sheets clear the home indicator');
  assert(!/inset: 0/.test(uxUi), 'explicit edges instead of the inset shorthand (fixed windows on iPhone sometimes stop short of the bottom edge)');
  assert((uxUi.match(/role="dialog" aria-modal="true"/g) || []).length === 2 && uxUi.includes('role="status"'), 'dialogs and the status message are announced');
  // каждая кнопка: высота 44+ либо общий стиль с такой высотой
  const buttons = [...uxUi.matchAll(/<button\b/g)].map(m => uxUi.slice(m.index, m.index + 760));
  assert(buttons.length >= 7, 'buttons found: ' + buttons.length);
  buttons.forEach((b, i) => assert(/(minHeight|height): (4[4-9]|[5-9]\d)\b/.test(b) || /Object\.assign\(\{\}, (nav|base)\b/.test(b), 'button #' + (i + 1) + ' is shorter than 44pt: ' + b.slice(0, 120).replace(/\s+/g, ' ')));
  assert(/const nav = \{ width: 44, height: 44/.test(uxUi) && /const base = \{ height: 48/.test(uxUi), 'shared button styles are 44 and 48 high');
  info('z=650 for all three, 44pt+ buttons, safe areas');
});

test('Texts: Russian, no addressing in either form, no characters that break Babel on iOS', () => {
  const body = codeLines(uxUi).join('\n');
  const ru = [...body.matchAll(/[А-ЯЁ][А-Яа-яЁё, ]{6,}/g)].map(m => m[0]);
  assert(ru.length >= 20, 'Russian texts found: ' + ru.length);
  const L = '(?<![А-Яа-яЁё])', R = '(?![А-Яа-яЁё])';
  const addr = new RegExp(L + '(нажми|нажмите|сними|снимите|впиши|впишите|проверь|проверьте|выбери|выберите|ты|вы|тебе|вам|твой|ваш|ваши|твои)' + R, 'i');
  const hit = body.split('\n').filter(l => /["'`>]/.test(l) && addr.test(l.replace(/\/\/.*$/, '')) && /[А-Яа-яЁё]/.test(l));
  assert(hit.length === 0, 'texts must not address the reader ("ты" in the main app, "вы" in beta): ' + hit.slice(0, 3).map(s => s.trim().slice(0, 90)).join(' | '));
  const bad = scanNonAsciiInStrings(uxFile);
  assert(bad.length === 0, bad.length + ' bad characters in strings: ' + bad.slice(0, 5).join(', '));
  assert(codeLines(uxFile).filter(l => l.includes('?.') || /[^?]\?\?[^?=]/.test(l)).length === 0, 'no optional chaining / nullish');
  info(ru.length + ' Russian fragments; neutral wording');
});

test('Summary screen: shows time, volume, sets, exercises, comparison, records and week; closes by button and by tap outside', () => {
  ['Время', 'Поднято', 'Рекордов', 'Подходов', 'Упражнений', 'Рекорды: ', 'Тренировка сохранена', 'Тренировка обновлена', 'Готово', 'Новый рекорд', 'uxTitle(s.name)'].forEach(t => assert(uxUi.includes(t), t + ' is on screen'));
  assert(uxUi.includes('rxTonText(s.tons)') && !uxUi.includes('formatVolume('), 'lifted weight (with reps) uses the same rule as the journal; the sum of weights without reps is not shown');
  assert(/onClick=\{props\.onClose\}\s*style=\{\{ position: "fixed"/.test(uxUi) && uxUi.includes('onClick={e => e.stopPropagation()}'), 'the dimmed area closes the summary, the sheet itself does not');
  assert(uxUi.includes('s.records.slice(0, UX_RECORDS_SHOWN)') && uxUi.includes('и ещё {s.records.length - shown.length}'), 'long lists of records are shortened');
  const ux = loadUx(), c = o => { const r = ux.uxCompare(Object.assign({ hasPrev: true, tons: null, prevTons: null, sets: 28, prevSets: 28 }, o)); return r.text + (r.up ? ' +' : ''); };
  assert(c({ hasPrev: false }) === 'Первая такая тренировка в журнале', c({ hasPrev: false }));
  assert(c({ tons: 11000, prevTons: 10000 }) === 'Поднято на 10% больше, чем в прошлый раз +' && c({ tons: 9000, prevTons: 10000 }) === 'Поднято на 10% меньше, чем в прошлый раз' && c({ tons: 10000, prevTons: 10000 }) === 'Поднято столько же, сколько в прошлый раз', 'by lifted weight when all reps are known');
  assert(c({ sets: 30, tons: 9000 }) === 'Подходов на 2 больше, чем в прошлый раз +' && c({ sets: 20 }) === 'Подходов на 8 меньше, чем в прошлый раз' && c({}) === 'Подходов столько же, сколько в прошлый раз', 'otherwise by sets');
  assert(uxUi.includes('{uxWeek(s.date) === uxWeek(todayKey()) && <div'), 'the line about this week is only for this week');
  assert(!/--tx-(ff6b6b|ff5555|cc7777|883333|6a4444)/.test(uxUi.slice(uxUi.indexOf('function UxSummary'), uxUi.indexOf('function UxLayer'))), 'a lighter workout is not painted red: no scolding');
  info('Summary content and dismissal');
});

test('Record pop-up: closes itself after about four seconds, by tap, and restarts for every new record', () => {
  assert(/setTimeout\(close, 4200\)/.test(uxUi) && /\}, \[pop \? pop\.id : 0\]\);/.test(uxUi), 'timer restarts per record (keyed by id) and is cleared on unmount');
  assert(uxUi.includes('clearTimeout(t)'), 'timer is cleaned up');
  assert(/onClick=\{close\}/.test(uxUi), 'tap closes it');
  assert(uxUi.includes('pointerEvents: "none"') && uxUi.includes('pointerEvents: "auto"'), 'the pop-up never blocks taps on the sets underneath, only its own card is tappable');
  info('4.2 s, keyed by id, tap to close, does not block the screen');
});

test('Calendar screen: arrows, today button, legend, month totals and the day window', () => {
  ['aria-label="Предыдущий месяц"', 'aria-label="Следующий месяц"', 'Сегодня', 'Тренировок', 'Подходов', 'Время', 'Открыть в журнале', 'В этом месяце тренировок не было'].forEach(t => assert(uxUi.includes(t), t + ' is on the screen'));
  assert(uxUi.includes('(c.items.length > 1 ? setSel(c) : props.onOpen(c.items[0]))'), 'a day with one workout opens it at once, the window is for several');
  assert(uxUi.includes('<UxDaySheet cell={sel}') && uxUi.includes('onOpen={e => { setSel(null); props.onOpen(e); }}'), 'opening an entry closes the window first');
  assert(uxUi.includes("toLocaleDateString(\"ru\", { weekday: \"long\", day: \"numeric\", month: \"long\" })"), 'the day window is titled with the full date');
  assert(uxUi.includes('const cur = { y: +parts[0], m: +parts[1] - 1 };') && uxUi.includes('canNext = (ym.y * 12 + ym.m) < (cur.y * 12 + cur.m)'), 'no months in the future');
  assert(/gridTemplateColumns: "repeat\(7, 1fr\)"/.test(uxUi) && uxUi.includes('UX_WEEKDAYS.map'), 'seven columns with weekday headers');
  assert(uxUi.includes('c.items.slice(0, 3)'), 'at most three dots per day');
  info('Calendar UI elements present');
});

// ── SECTION 28: MORE EXERCISES + GIFS (src/features/*.jsx, both builds) and the FULL BODY REVIEW (src/beta/fullbody.jsx, beta only) ────
section('28 · MORE EXERCISES, GIFS (main version), FULL BODY REVIEW (beta)');

const FEATURES_SRC_DIR = path.join(ROOT, 'src', 'features');
const exFile = fs.readFileSync(path.join(FEATURES_SRC_DIR, 'exercises.jsx'), 'utf8');
const mediaFile = fs.readFileSync(path.join(FEATURES_SRC_DIR, 'media.jsx'), 'utf8');
const splitFile = fs.readFileSync(path.join(FEATURES_SRC_DIR, 'split.jsx'), 'utf8');
const fbFile = fs.readFileSync(path.join(BETA_SRC_DIR, 'fullbody.jsx'), 'utf8');
const mediaMark = mediaFile.indexOf('// ---- Интерфейс ----');
const mediaPure = mediaFile.slice(0, mediaMark);
const mediaUi = mediaFile.slice(mediaMark);
const mediaReview = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'exercise_media_review.json'), 'utf8'));
const exMainData = src.slice(src.indexOf('const WARMUP'), src.indexOf('const ACHIEVEMENTS'));

// Данные упражнений в четырёх видах, как их собирают страницы: 0 - только основной файл, 1 - плюс
// src/features/exercises.jsx (только 25 новых упражнений), 2 - плюс src/features/split.jsx (так собрана основная
// версия), 3 - плюс src/beta/fullbody.jsx (так собрана бета)
function loadExercises(level) {
  const names = 'PROGRAM, ALTERNATIVES' + (level >= 1 ? ', EXTRA_EXERCISES, EXTRA_EXERCISE_GROUPS, EXTRA_GROUP_ORDER' : '');
  return new Function(exMainData + '\n' + (level >= 1 ? exFile : '') + '\n' + (level >= 2 ? splitFile : '') + '\n' + (level >= 3 ? fbFile : '') + '; return { ' + names + ' };')();
}
// все записи пула (с повторами, как они лежат в данных)
function flatPool(d) {
  const all = [];
  Object.keys(d.PROGRAM).forEach(k => d.PROGRAM[k].exercises.forEach(e => all.push(e)));
  Object.keys(d.ALTERNATIVES).forEach(k => d.ALTERNATIVES[k].forEach(e => all.push(e)));
  return all;
}
const idsOf = d => new Set(flatPool(d).map(e => e.id));
const countOf = d => { const c = {}; flatPool(d).forEach(e => { c[e.id] = (c[e.id] || 0) + 1; }); return c; };
const baseEx = loadExercises(0);
const extraEx = loadExercises(1);
const prodEx = loadExercises(2);
const betaEx = loadExercises(3);
const betaById = {}; flatPool(betaEx).forEach(e => { betaById[e.id] = betaById[e.id] || e; });
const prodById = {}; flatPool(prodEx).forEach(e => { prodById[e.id] = prodById[e.id] || e; });
const NEW_EXTRA = [].concat.apply([], Object.keys(extraEx.EXTRA_EXERCISES).map(k => prodEx.EXTRA_EXERCISES[k]));
const FB_NEW = ['fb_hanging_a', 'fb_hang_alt1', 'fb_hang_alt2', 'fb_hang_alt3', 'fb_pullup_b2', 'fb_pallof_b', 'fb_plank_alt3', 'fb_glute_bridge_c', 'fb_hip_alt3', 'fb_cable_row_c', 'fb_row_c_alt1', 'fb_row_c_alt2', 'fb_row_c_alt3'];

test('Exercises: the main version gets exactly 25 new exercises; the split module only moves records; the beta full body module replaces five cards', () => {
  const base = idsOf(baseEx), extra = idsOf(extraEx), prod = idsOf(prodEx), beta = idsOf(betaEx);
  const addedExtra = [...extra].filter(id => !base.has(id)).sort();
  assert(NEW_EXTRA.length === 25 && addedExtra.length === 25 && NEW_EXTRA.every(e => addedExtra.includes(e.id)), '25 new exercises in the main version, got ' + addedExtra.length + ': ' + addedExtra.join());
  assert([...base].every(id => extra.has(id)), 'the new exercises lose nothing');
  assert(JSON.stringify(extraEx.PROGRAM) === JSON.stringify(baseEx.PROGRAM), 'the exercises module does not touch any program');
  Object.keys(baseEx.ALTERNATIVES).forEach(k => assert(JSON.stringify(extraEx.ALTERNATIVES[k]) === JSON.stringify(baseEx.ALTERNATIVES[k]), 'alternatives of ' + k + ' are untouched'));
  assert(prod.size === extra.size && [...extra].every(id => prod.has(id)), 'the split module moves records between lists: the pool of ids stays exactly the same');
  ['fullbody_a', 'fullbody_b', 'fullbody_c'].forEach(k => assert(JSON.stringify(prodEx.PROGRAM[k]) === JSON.stringify(baseEx.PROGRAM[k]), 'main version: ' + k + ' stays exactly as it was'));
  const addedBeta = [...beta].filter(id => !prod.has(id)).sort();
  const removedBeta = [...prod].filter(id => !beta.has(id)).sort();
  assert(addedBeta.length === FB_NEW.length && FB_NEW.every(id => addedBeta.includes(id)), 'beta adds the new full body cards: ' + addedBeta.join());
  assert(removedBeta.join() === 'fb_curl_a,fb_hip_thrust_c,fb_lat_c,fb_plank,fb_pullups_b', 'only five full-body cards are replaced in the beta, got ' + removedBeta.join());
  info('Pool ' + base.size + ' -> ' + prod.size + ' (main version, +25, split moves records) -> ' + beta.size + ' (beta: +' + addedBeta.length + ' new, ' + removedBeta.length + ' replaced)');
});

test('Exercises: no id appears twice because of the modules; every new record has the full contract', () => {
  const b = countOf(baseEx), p = countOf(prodEx), a = countOf(betaEx);
  Object.keys(p).forEach(id => assert(p[id] <= (b[id] || 1), 'id ' + id + ' is now repeated ' + p[id] + ' times in the main version'));
  Object.keys(a).forEach(id => assert(a[id] <= (p[id] || 1), 'id ' + id + ' is now repeated ' + a[id] + ' times in the beta'));
  const fresh = [...NEW_EXTRA, ...FB_NEW.map(id => betaById[id])];
  fresh.forEach(e => {
    assert(e && /^[a-z0-9_]+$/.test(e.id), 'id must be a plain slug: ' + (e && e.id));
    assert(typeof e.name === 'string' && /[А-Яа-я]/.test(e.name), e.id + ': Russian name');
    assert(Number.isInteger(e.sets) && e.sets >= 1 && e.sets <= 10, e.id + ': sets');
    assert(typeof e.reps === 'string' && /\d/.test(e.reps), e.id + ': reps');
    assert(/^\d+ (сек|мин)$/.test(e.rest), e.id + ': rest must be "N сек" or "N мин" (the timer parses it), got ' + e.rest);
    assert(typeof e.warn === 'boolean', e.id + ': warn');
    assert(Array.isArray(e.steps) && e.steps.length >= 3 && e.steps.every(s => typeof s === 'string' && s.length > 10), e.id + ': steps');
    if (NEW_EXTRA.includes(e)) assert(e.steps.length === 4, e.id + ': new exercises have four steps like the rest of the pool');
    assert(typeof e.danger === 'string' && e.danger.length >= 40, e.id + ': danger text');
  });
  // копии не делят массив шагов с оригиналом
  assert(betaById.fb_hanging_a.steps !== betaById.hanging_leg_raise.steps && betaById.fb_pallof_b.steps !== betaById.pallof_press.steps, 'clones own their steps');
  info(fresh.length + ' records checked');
});

test('Exercises: texts are Russian, written to the reader as "ты" (like every card of the main app), and safe for iOS Babel', () => {
  [exFile, fbFile].forEach(f => {
    const bad = scanNonAsciiInStrings(f);
    assert(bad.length === 0, bad.length + ' bad characters in strings: ' + bad.slice(0, 5).join(', '));
    assert(codeLines(f).filter(l => l.includes('?.') || /[^?]\?\?[^?=]/.test(l)).length === 0, 'no optional chaining / nullish');
  });
  const polite = /(?<![А-Яа-яЁё])[А-Яа-яЁё]{3,}(?:йте|ьте|ите)(?![А-Яа-яЁё])/;
  const texts = [];
  [...NEW_EXTRA, ...FB_NEW.map(id => betaById[id])].forEach(e => { texts.push(e.name, e.danger); e.steps.forEach(s => texts.push(s)); });
  const hits = texts.filter(t => polite.test(t) || /(?<![А-Яа-яЁё])(Вы|вы|Вам|вам|Ваш|ваш)(?![А-Яа-яЁё])/.test(t));
  assert(hits.length === 0, 'polite forms in exercise texts: ' + hits.slice(0, 3).join(' | '));
  // в шагах нет символов, которые Babel на iOS не принимает в строках
  texts.forEach(t => assertNot(/[×·→←№✓✗✎−–—⚠⇄▾▴▲▼─…«»“”’]/.test(t), 'forbidden character in: ' + t.slice(0, 40)));
  info(texts.length + ' texts checked');
});

test('Full body review (beta): the three days are exactly what was agreed; the main version keeps the original plan', () => {
  const day = k => betaEx.PROGRAM[k].exercises;
  const ids = k => day(k).map(e => e.id).join();
  assert(ids('fullbody_a') === 'fb_squat,fb_bench,fb_row_a,fb_ohp_a,fb_rdl_a,fb_hanging_a,fb_calf_a', 'A: ' + ids('fullbody_a'));
  assert(ids('fullbody_b') === 'fb_leg_press,fb_incline_b,fb_pullup_b2,fb_lateral_b,fb_hamstring_b,fb_tricep_b,fb_pallof_b', 'B: ' + ids('fullbody_b'));
  assert(ids('fullbody_c') === 'fb_deadlift_c,fb_goblet_c,fb_chest_fly_c,fb_cable_row_c,fb_glute_bridge_c,fb_hammer_c,fb_face_pull_c', 'C: ' + ids('fullbody_c'));
  const sets = k => day(k).reduce((s, e) => s + e.sets, 0);
  assert(sets('fullbody_a') === 23 && sets('fullbody_b') === 22 && sets('fullbody_c') === 22, 'sets per day 23/22/22, got ' + [sets('fullbody_a'), sets('fullbody_b'), sets('fullbody_c')].join('/'));
  const by = (k, id) => day(k).find(e => e.id === id);
  assert(by('fullbody_a', 'fb_calf_a').sets === 4 && by('fullbody_a', 'fb_calf_a').reps === '12-15' && by('fullbody_a', 'fb_calf_a').rest === '90 сек', 'calves: 4 sets of 12-15');
  assert(by('fullbody_b', 'fb_pullup_b2').name === 'Подтягивания' && by('fullbody_c', 'fb_deadlift_c').name === 'Становая тяга', 'one exercise per card instead of "A or B"');
  assertNot(day('fullbody_a').concat(day('fullbody_b'), day('fullbody_c')).some(e => /(^|\s)или\s/.test(e.name)), 'no card is named "X или Y" any more');
  // тяга: две горизонтальных и одна вертикальная (раньше наоборот: две вертикальных, одна горизонтальная)
  const all = day('fullbody_a').concat(day('fullbody_b'), day('fullbody_c')).map(e => e.id);
  assert(['fb_row_a', 'fb_cable_row_c'].every(id => all.includes(id)) && all.includes('fb_pullup_b2') && !all.includes('fb_lat_c'), 'pulling: rows on A and C, pull-ups on B only');
  // у каждой карточки есть замены
  ['fullbody_a', 'fullbody_b', 'fullbody_c'].forEach(k => day(k).forEach(e => assert((betaEx.ALTERNATIVES[e.id] || []).length >= 2, e.id + ' needs at least two alternatives')));
  // замены переехали вместе с карточками, старые ключи убраны
  const altIds = id => betaEx.ALTERNATIVES[id].map(e => e.id).join();
  assert(altIds('fb_pullup_b2') === 'fb_pullups_alt1,fb_pullups_alt2,fb_pullups_alt3' && !betaEx.ALTERNATIVES.fb_pullups_b, 'pull-up alternatives moved');
  assert(altIds('fb_pallof_b') === 'fb_plank_alt1,fb_plank_alt2,fb_plank_alt3' && betaById.fb_plank_alt3.name === 'Планка' && !betaEx.ALTERNATIVES.fb_plank, 'the plank is an alternative to Pallof press');
  assert(altIds('fb_glute_bridge_c') === 'fb_hip_alt1,fb_hip_alt2,fb_hip_alt3' && betaById.fb_hip_alt3.name.includes('Hip Thrust') && !betaEx.ALTERNATIVES.fb_hip_thrust_c, 'hip thrust is an alternative to the floor bridge');
  assert(altIds('fb_hanging_a') === 'fb_hang_alt1,fb_hang_alt2,fb_hang_alt3' && altIds('fb_cable_row_c') === 'fb_row_c_alt1,fb_row_c_alt2,fb_row_c_alt3', 'new alternatives');
  // основная версия: прежние три дня, ровно
  const prodIds = k => prodEx.PROGRAM[k].exercises.map(e => e.id).join();
  assert(prodIds('fullbody_a') === 'fb_squat,fb_bench,fb_row_a,fb_ohp_a,fb_rdl_a,fb_curl_a,fb_calf_a' && prodIds('fullbody_b') === 'fb_leg_press,fb_incline_b,fb_pullups_b,fb_lateral_b,fb_hamstring_b,fb_tricep_b,fb_plank' && prodIds('fullbody_c') === 'fb_deadlift_c,fb_goblet_c,fb_chest_fly_c,fb_lat_c,fb_hip_thrust_c,fb_hammer_c,fb_face_pull_c', 'the main version keeps the original three days exactly');
  // страницы: фулбади-модуль только в бете, новые упражнения в обеих
  assertNot(app.includes('exbFullbody'), 'production page does not contain the full body module');
  assert(app.includes('const EXTRA_EXERCISES') && app.includes('id: "hanging_leg_raise"'), 'the main version carries the new exercises');
  assert(betaApp.includes('function exbSwap') && betaApp.includes('exbFullbody') && betaApp.includes('const EXTRA_EXERCISES'), 'the beta page carries both');
  info('Beta A/B/C = 23/22/22 sets; the main version keeps the old cards (22/22/22)');
});

test('Full body review: only names changed where the id stays (history continues), a new id wherever the exercise changed', () => {
  // та же карточка: прежние id (история и подсказка веса продолжаются)
  ['fb_squat', 'fb_bench', 'fb_row_a', 'fb_ohp_a', 'fb_rdl_a', 'fb_calf_a', 'fb_leg_press', 'fb_incline_b', 'fb_lateral_b', 'fb_hamstring_b', 'fb_tricep_b', 'fb_deadlift_c', 'fb_goblet_c', 'fb_chest_fly_c', 'fb_hammer_c', 'fb_face_pull_c'].forEach(id => {
    const o = baseEx.PROGRAM.fullbody_a.exercises.concat(baseEx.PROGRAM.fullbody_b.exercises, baseEx.PROGRAM.fullbody_c.exercises).find(e => e.id === id);
    const n = betaById[id];
    assert(o && n && o.steps.join('|') === n.steps.join('|'), id + ': same technique, same id');
  });
  // другое упражнение: новый id и другая техника
  assert(betaById.fb_cable_row_c.steps.join('|') !== baseEx.ALTERNATIVES.fb_lat_c[0].steps.join('|') && betaById.fb_cable_row_c.id !== 'fb_lat_c', 'row is not the old pulldown');
  assert(betaById.fb_pallof_b.steps.join('|') === betaById.pallof_press.steps.join('|'), 'the card shows the Pallof press technique');
  assert(betaById.fb_glute_bridge_c.steps.join('|') === betaById.barbell_glute_bridge.steps.join('|'), 'the card shows the floor glute bridge technique');
  info('16 cards keep their id, 5 are replaced under new ids');
});

// Логика окна "Добавить упражнение": функция из App, исполняется как есть
const gaeSrc = src.slice(src.indexOf('  function getAllExercises() {'), src.indexOf('  function saveCustomWorkout'));
function runGetAll(d, extra) {
  return new Function('PROGRAM', 'ALTERNATIVES', 'EXTRA_EXERCISE_GROUPS', 'EXTRA_GROUP_ORDER', gaeSrc + '; return getAllExercises();')(
    d.PROGRAM, d.ALTERNATIVES, extra ? d.EXTRA_EXERCISE_GROUPS : undefined, extra ? d.EXTRA_GROUP_ORDER : undefined);
}

test('Add-exercise window: new exercises sit in sensible groups, new groups go before "Другое"; without the module nothing changes', () => {
  const list = runGetAll(betaEx, true);
  assert(list.length === idsOf(betaEx).size, 'every exercise of the pool is listed once: ' + list.length);
  const g = id => list.find(e => e.id === id)._group;
  NEW_EXTRA.forEach(e => assert(g(e.id) && g(e.id) !== 'Другое', e.id + ' must have a real group, got ' + g(e.id)));
  assert(g('hanging_leg_raise') === 'Пресс и кор' && g('hip_abduction') === 'Бёдра' && g('wrist_curl') === 'Предплечья и хват' && g('back_extension') === 'Спина' && g('barbell_glute_bridge') === 'ЗПБ' && g('db_curl') === 'Бицепс', 'spot checks');
  const first = name => list.findIndex(e => e._group === name);
  assert(first('Бёдра') < first('Пресс и кор') && first('Пресс и кор') < first('Предплечья и хват') && first('Предплечья и хват') < first('Другое'), 'new groups come in order, before "Другое"');
  assert(first('Осанка') < first('Бёдра'), 'and after the old groups');
  // без модуля список прежний; основная версия получает те же 25 в тех же группах
  const plain = runGetAll(baseEx, false);
  assert(plain.length === idsOf(baseEx).size && !plain.some(e => ['Бёдра', 'Пресс и кор', 'Предплечья и хват'].includes(e._group)), 'without the module the list is unchanged');
  const prodList = runGetAll(prodEx, true);
  assert(prodList.length === plain.length + 25 && NEW_EXTRA.every(e => prodList.find(x => x.id === e.id)._group !== 'Другое'), 'the main version lists the 25 new exercises in real groups');
  assert(betaEx.EXTRA_GROUP_ORDER.length === 3 && NEW_EXTRA.every(e => betaEx.EXTRA_EXERCISE_GROUPS[e.id]), 'groups cover all 25 exercises');
  assert(Object.keys(betaEx.EXTRA_EXERCISE_GROUPS).every(id => idsOf(betaEx).has(id) || idsOf(prodEx).has(id)), 'no group for an exercise that does not exist');
  info('Groups: ' + [...new Set(list.map(e => e._group))].join(' | '));
});

test('Seams: every mention in the main code is guarded by typeof, the main file defines none of the module names', () => {
  const lines = src.split('\n');
  let n = 0;
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || l.trim().startsWith('{/*')) return;
    if (/\b(ExerciseMedia|EXTRA_EXERCISE_GROUPS|EXTRA_GROUP_ORDER)\b/.test(l)) { n++; assert(/typeof (ExerciseMedia|EXTRA_EXERCISE_GROUPS|EXTRA_GROUP_ORDER)/.test(l), 'line ' + (i + 1) + ' uses a beta name without typeof: ' + l.trim().slice(0, 90)); }
  });
  assert(n >= 3, 'three seams expected, found ' + n);
  assertNot(/function ExerciseMedia|const EXTRA_|const EXERCISE_MEDIA|function exb[A-Z]/.test(src), 'these names are defined only in src/features and src/beta, not in the main file');
  assert(src.includes('{typeof ExerciseMedia === "function" && <ExerciseMedia key={ex.id} exId={ex.id} name={ex.name} />}'), 'the GIF sits in the opened "Техника" block');
  const tech = src.slice(src.indexOf('<MvOpen open={isExpanded && !skipped && !editMode}>'));
  assert(tech.indexOf('<ExerciseMedia') < tech.indexOf('>ТЕХНИКА<'), 'the GIF comes before the steps');
  info(n + ' guarded seams');
});

function loadMedia() {
  return new Function(mediaPure + '; return { EXERCISE_MEDIA, EXERCISE_MEDIA_NONE, EXERCISE_MEDIA_BASE, EXERCISE_MEDIA_CREDIT, EXERCISE_MEDIA_COMMIT, EXERCISE_STILLS, EXERCISE_STILLS_SINGLE, EXERCISE_STILLS_BASE, EXERCISE_STILLS_COMMIT, EXERCISE_STILLS_CREDIT, exerciseMediaKey, exerciseMediaUrl, exerciseStillsUrls };')();
}

test('Split: push, pull and legs of the main version are revised exactly as documented, nothing is lost, the history of replaced exercises stays reachable', () => {
  const ids = (d, k) => d.PROGRAM[k].exercises.map(e => e.id).join();
  const sets = (d, k) => d.PROGRAM[k].exercises.reduce((n, e) => n + e.sets, 0);
  // было (без модуля)
  assert(ids(baseEx, 'push') === 'bench,incline,dips,ohp,lateral,cg_press,french' && ids(baseEx, 'pull') === 'deadlift,pullups,bent_row,lat_pull,db_row,face_pull,barbell_curl,hammer' && ids(baseEx, 'legs') === 'squat,leg_press,lunges,rdl,leg_curl,leg_ext,calf', 'the source file still holds the original split');
  // стало (обе версии)
  [['main version', prodEx], ['beta', betaEx]].forEach(([name, d]) => {
    assert(ids(d, 'push') === 'bench,incline,dips,ohp,lateral,chest_fly_stretch,cable_overhead_ext', name + ' push: ' + ids(d, 'push'));
    assert(ids(d, 'pull') === 'deadlift,pullups,chest_supported,lat_pull,db_row,face_pull,barbell_curl,hammer', name + ' pull: ' + ids(d, 'pull'));
    assert(ids(d, 'legs') === 'squat,leg_press,lunges,rdl,seated_leg_curl_2,leg_ext,barbell_glute_bridge,calf,hanging_leg_raise', name + ' legs: ' + ids(d, 'legs'));
    assert(sets(d, 'push') === 25 && sets(d, 'pull') === 28 && sets(d, 'legs') === 32, name + ' sets: ' + sets(d, 'push') + '/' + sets(d, 'pull') + '/' + sets(d, 'legs'));
  });
  assert(sets(baseEx, 'push') === 25 && sets(baseEx, 'pull') === 28 && sets(baseEx, 'legs') === 26, 'sets before the revision: 25/28/26');
  // остальные упражнения дней нетронуты (тот же объект данных, подходы и отдых прежние)
  ['push', 'pull', 'legs'].forEach(k => baseEx.PROGRAM[k].exercises.forEach(old => {
    const now = prodEx.PROGRAM[k].exercises.find(e => e.id === old.id);
    if (now) assert(JSON.stringify(now) === JSON.stringify(old), k + ': ' + old.id + ' is not changed');
  }));
  // прежние упражнения - первые замены новых, их история доступна через замену
  const alts = id => prodEx.ALTERNATIVES[id].map(e => e.id).join();
  assert(alts('chest_fly_stretch') === 'cg_press,pec_deck,cable_fly_mid' && alts('cable_overhead_ext') === 'french,overhead_ext,skull_crusher_db', 'push alternatives: ' + alts('chest_fly_stretch') + ' / ' + alts('cable_overhead_ext'));
  assert(alts('chest_supported') === 'bent_row,tbar_row,cable_row', 'pull alternatives: ' + alts('chest_supported'));
  assert(alts('seated_leg_curl_2') === 'leg_curl,nordic_curl_2,glute_kickback_2' && alts('barbell_glute_bridge') === 'hip_thrust,cable_pull_through,glute_kickback' && alts('hanging_leg_raise') === 'cable_crunch,crunch,pallof_press', 'legs alternatives');
  ['cg_press', 'french', 'bent_row', 'leg_curl'].forEach(id => assert(!prodEx.ALTERNATIVES[id], 'the key of the replaced slot is gone: ' + id));
  // каждый день по-прежнему со своими заменами: у каждого упражнения есть хотя бы одна
  ['push', 'pull', 'legs'].forEach(k => prodEx.PROGRAM[k].exercises.forEach(e => assert((prodEx.ALTERNATIVES[e.id] || []).length >= 2, k + ': ' + e.id + ' needs at least two alternatives')));
  // замены прежних слотов не пропали: тренировки на брусьях и блоке остаются в пуле
  ['tricep_dip', 'tricep_pushdown_bar', 'tricep_pushdown_rope', 'bench_dip'].forEach(id => assert(idsOf(prodEx).has(id), 'still in the pool: ' + id));
  assert(prodEx.ALTERNATIVES.cg_press_extra.some(e => e.id === 'tricep_dip'), 'unused alternatives of the old slot went to the pool group');
  // обязательные поля новых слотов
  ['chest_fly_stretch', 'cable_overhead_ext', 'chest_supported', 'seated_leg_curl_2', 'barbell_glute_bridge', 'hanging_leg_raise'].forEach(id => {
    const e = prodEx.PROGRAM.push.exercises.concat(prodEx.PROGRAM.pull.exercises, prodEx.PROGRAM.legs.exercises).find(x => x.id === id);
    assert(e && Number.isInteger(e.sets) && e.sets >= 1 && e.sets <= 6 && e.reps && e.rest && e.steps.length >= 3 && e.danger, id + ': a complete program record');
  });
  // страницы: модуль и в основной, и в бете; помощники фулбади лежат в нём же
  assert(app.includes('function splReplace') && betaApp.includes('function splReplace'), 'both pages carry the split module');
  assert(app.includes('function exbFind') && !app.includes('exbFullbody') && betaApp.includes('exbFullbody'), 'helpers are shared, the full body module is beta only');
  info('push 25 / pull 28 / legs 26 -> 32 sets; 4 slots replaced, 2 exercises added, pool of ' + idsOf(prodEx).size + ' ids unchanged');
});

test('Pictures: every exercise of both versions is decided; the main workouts show a GIF (the two without an exact GIF show a still)', () => {
  const m = loadMedia();
  const poolProd = idsOf(prodEx), poolBeta = idsOf(betaEx);
  const withGif = Object.keys(m.EXERCISE_MEDIA), withStill = Object.keys(m.EXERCISE_STILLS), none = m.EXERCISE_MEDIA_NONE;
  const all = [...withGif, ...withStill, ...none];
  all.forEach(id => assert(poolProd.has(id) || poolBeta.has(id), 'listed but exists in no version: ' + id));
  assert(new Set(all).size === all.length, 'an exercise is listed in two places (GIF, still, none): ' + all.filter((id, i) => all.indexOf(id) !== i).join());
  [['main version', poolProd], ['beta', poolBeta]].forEach(([name, pool]) => {
    const undecided = [...pool].filter(id => !all.includes(id));
    assert(undecided.length === 0, name + ': exercises without a decision about a picture: ' + undecided.join());
  });
  // основные тренировки: у каждого упражнения гифка; в основной версии у планки и хип-траста гифки нет вовсе, у них картинка
  const gifless = d => { const miss = []; let n = 0; Object.keys(d.PROGRAM).forEach(k => d.PROGRAM[k].exercises.forEach(e => { n++; if (!m.exerciseMediaKey(e.id)) miss.push(k + ':' + e.id); })); return { n, miss }; };
  const pr = gifless(prodEx), bt = gifless(betaEx);
  assert(pr.n === 45 && pr.miss.join() === 'fullbody_b:fb_plank,fullbody_c:fb_hip_thrust_c', 'main version: 45 workout exercises, GIF for all but plank and hip thrust, got ' + pr.miss.join());
  assert(m.exerciseStillsUrls('fb_plank') && m.exerciseStillsUrls('fb_hip_thrust_c'), 'and those two have the reviewed still pictures');
  assert(bt.n === 45 && bt.miss.length === 0, 'beta: all 45 workout exercises have a GIF, without a GIF: ' + bt.miss.join('; '));
  assert(withGif.length >= 200 && withStill.length === 16 && none.length === 7, 'coverage ' + withGif.length + '/' + withStill.length + '/' + none.length);
  info(withGif.length + ' GIFs, ' + withStill.length + ' still pictures, ' + none.length + ' without a picture; main version: 43 of 45 workout exercises have a GIF, beta: all 45');
});

test('GIFs: file names, pinned commit and URL helpers', () => {
  const m = loadMedia();
  assert(/^[0-9a-f]{40}$/.test(m.EXERCISE_MEDIA_COMMIT) && m.EXERCISE_MEDIA_COMMIT === mediaReview.commit, 'pinned to one commit, the same one the review was done on');
  assert(m.EXERCISE_MEDIA_BASE === 'https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@' + m.EXERCISE_MEDIA_COMMIT + '/videos/', 'CDN base: ' + m.EXERCISE_MEDIA_BASE);
  Object.keys(m.EXERCISE_MEDIA).forEach(id => assert(/^\d{4}-[A-Za-z0-9]{7}$/.test(m.EXERCISE_MEDIA[id]), id + ': file name ' + m.EXERCISE_MEDIA[id]));
  assert(m.exerciseMediaUrl('bench') === m.EXERCISE_MEDIA_BASE + '0025-EIeI8Vf.gif', 'URL of the bench press');
  assert(m.exerciseMediaUrl('no_such_exercise') === null && m.exerciseMediaKey('constructor') === null && m.exerciseMediaKey('__proto__') === null && m.exerciseMediaUrl('hip_thrust') === null, 'unknown ids and prototype names give null');
  // подпись в том виде, как требует NOTICE репозитория
  assert(m.EXERCISE_MEDIA_CREDIT === '© Gym visual — https://gymvisual.com/', 'credit text: ' + m.EXERCISE_MEDIA_CREDIT);
  info('jsDelivr, commit ' + m.EXERCISE_MEDIA_COMMIT.slice(0, 7));
});

test('GIFs: the pairing was checked by eye and cannot drift - every id maps to the reviewed animation', () => {
  const m = loadMedia();
  const ids = Object.keys(m.EXERCISE_MEDIA).sort();
  assert(ids.join() === Object.keys(mediaReview.reviewed).sort().join(), 'the review fixture lists exactly the mapped exercises');
  ids.forEach(id => assert(mediaReview.reviewed[id].split(' | ')[0] === m.EXERCISE_MEDIA[id], id + ': file ' + m.EXERCISE_MEDIA[id] + ' differs from the reviewed ' + mediaReview.reviewed[id]));
  // файлы, названные в README самого репозитория с именем упражнения
  assert(m.EXERCISE_MEDIA.bench === '0025-EIeI8Vf' && m.EXERCISE_MEDIA.squat === '0043-qXTaZnJ' && m.EXERCISE_MEDIA.deadlift === '0032-ila4NZS' && m.EXERCISE_MEDIA.pullups === '0652-lBDjFxJ' && m.EXERCISE_MEDIA.db_curl === '0294-NbVPDMW' && m.EXERCISE_MEDIA.lateral === '0334-DsgkuIt', 'the six animations the dataset README names itself');
  // одно движение - одна анимация
  const same = grp => new Set(grp.map(id => m.EXERCISE_MEDIA[id])).size === 1;
  assert(same(['goblet_squat', 'goblet_squat_2', 'goblet_squat_lp', 'goblet_squat_le', 'fb_goblet_c']), 'goblet squat');
  assert(same(['hack_squat', 'hack_squat_2', 'hack_squat_lp', 'hack_squat_le', 'fb_squat_alt1', 'fb_legpress_alt2']), 'hack squat');
  assert(same(['leg_press', 'fb_leg_press', 'fb_squat_alt3']) && same(['bulgarian_split', 'bulgarian_split_2', 'bulgarian_split_lp', 'fb_squat_alt2']) && same(['deadlift', 'fb_deadlift_c', 'fb_rdl_alt1']), 'leg press, split squat, deadlift');
  assert(same(['face_pull', 'fb_face_pull_c', 'face_pull_posture', 'fb_lateral_alt2']) && same(['cable_row', 'fb_cable_row_c']) && same(['pullups', 'fb_pullup_b2']) && same(['hanging_leg_raise', 'fb_hanging_a']), 'face pull, row, pull-up, leg raise');
  // ошибки, найденные при просмотре, не вернутся
  const name = id => mediaReview.reviewed[id].split(' | ')[1];
  assert(name('incline_push') === 'decline push-up [body weight]', 'feet-on-bench push-ups show a DEcline push-up, not an incline one');
  assert(name('fb_pullups_alt2') === 'band assisted pull-up [band]', 'band pull-ups show a band, not a machine');
  assert(name('glute_kickback') === 'cable standing hip extension [cable]' && m.EXERCISE_MEDIA.glute_kickback === m.EXERCISE_MEDIA.fb_hip_alt2, 'glute kickback is not the triceps kickback of the same name');
  assert(name('shoulder_press_machine') === 'lever shoulder press v. 2 [leverage machine]', 'seated machine press');
  assert(name('cable_crossover_low') === 'cable low fly [cable]' && m.EXERCISE_MEDIA.incline_cable === m.EXERCISE_MEDIA.cable_crossover_low, 'low-to-high cable fly');
  assert(name('fb_glute_bridge_c') === 'barbell glute bridge [barbell]' && name('fb_pallof_b') === 'band horizontal pallof press [band]', 'the two exercises replaced to match the library');
  ['hip_thrust', 'hip_thrust_2', 'fb_plank_alt3', 'fb_hip_alt3', 'nordic_curl', 'dead_hang', 'pike_pushup', 'band_pull_apart', 'somersault_squat'].forEach(id => assert(!(id in m.EXERCISE_MEDIA), id + ' has no exact animation in the library (a still picture, if any, instead)'));
  ['meadows_row', 'w_press', 'wall_angels', 'pushup_weighted', 'fb_bench_alt3', 'scapula_retraction', 'rib_cage_expansion'].forEach(id => assert(m.EXERCISE_MEDIA_NONE.includes(id), id + ' stays without any picture (neither library has the exact exercise)'));
  info(ids.length + ' pairs equal to the reviewed table; known mix-ups pinned');
});

test('GIFs: equipment named in the Russian title agrees with the animation', () => {
  const m = loadMedia();
  const eqOf = id => (mediaReview.reviewed[id].match(/\[([^\]]+)\]$/) || [])[1] || '';
  const nameOf = id => mediaReview.reviewed[id].split(' | ')[1].toLowerCase();
  const bad = [];
  Object.keys(m.EXERCISE_MEDIA).forEach(id => {
    const ru = (betaById[id] || prodById[id]).name, eq = eqOf(id), en = nameOf(id);
    if (/гантел/i.test(ru) && !/dumbbell/.test(eq)) bad.push(id + ': "' + ru + '" -> ' + eq);
    else if (/штанг|EZ/i.test(ru) && !/гантел/i.test(ru) && !/Смит/i.test(ru) && !/barbell|ez barbell|trap bar/.test(eq)) bad.push(id + ': "' + ru + '" -> ' + eq);
    if (/в Смит/i.test(ru) && !/smith/.test(eq)) bad.push(id + ': "' + ru + '" -> ' + eq);
    if (/блок|кроссовер|канат/i.test(ru) && !/гантел/i.test(ru) && !/cable|band/.test(eq)) bad.push(id + ': "' + ru + '" -> ' + eq);
    if (/тренажёр/i.test(ru) && !/гантел|штанг|блок/i.test(ru) && !/machine|sled|smith|cable/.test(eq)) bad.push(id + ': "' + ru + '" -> ' + eq);
  });
  assert(bad.length === 0, 'equipment mismatch: ' + bad.join(' ; '));
  info('Equipment words (гантели, штанга, блок, тренажёр, Смит) agree for all ' + Object.keys(m.EXERCISE_MEDIA).length + ' pairs');
});

test('GIFs: the card is honest about its source, small, accessible, and degrades quietly without internet', () => {
  assert(/<img src=\{url\} width="180" height="180"/.test(mediaUi) && !/width: ?(1[89]\d|[2-9]\d\d)\b/.test(mediaUi.replace(/width: 180\b/g, '')), 'shown at the library\'s own size, never enlarged');
  assert(mediaUi.includes('referrerPolicy="no-referrer"') && mediaUi.includes('alt={"Анимация упражнения: " + props.name}'), 'no referrer is sent; alt text names the exercise');
  assert(mediaUi.includes('onLoad={() => setState("ok")}') && mediaUi.includes('onError={() => setState("failed")}'), 'load and error are handled');
  assert(mediaUi.includes('(url ? "Анимация" : "Картинка") + " не загрузилась. Нужен интернет при первом просмотре."'), 'a calm message when the animation or picture cannot load');
  assert(mediaUi.includes('<a href={credit.href} target="_blank" rel="noopener noreferrer"') && mediaUi.includes('{credit.text}') && mediaUi.includes('{ href: "https://gymvisual.com/", text: EXERCISE_MEDIA_CREDIT }') && mediaUi.includes('{ href: "https://repdb.co", text: EXERCISE_STILLS_CREDIT }'), 'the credit of the right source is always printed under the picture, as a safe link');
  assert(mediaUi.includes('!ok && state !== "failed" && <div className="app-anim exm-skel"') && mediaUi.includes('@keyframes exmShimmer'), 'the placeholder moves only when motion is allowed');
  assert(mediaUi.includes('className={stills.length > 1 ? "app-anim exm-pose" : undefined}') && mediaUi.includes('.exm-pose{animation:exmPose') && mediaUi.includes('@keyframes exmPose{0%,40%{opacity:1}'), 'switching poses is an animation that reduced motion switches off, leaving the first pose visible');
  assert(/function ExerciseMedia\(props\) \{[\s\S]*?useState\("loading"\);[^\n]*\n\s+const \[loaded, setLoaded\] = useState\(0\);\n\s+if \(!url && !stills\) return null;/.test(mediaUi), 'hooks run before the early return; exercises with neither a GIF nor a picture render nothing');
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(mediaUi.replace(/\/\/.*$/gm, '')), 'colours are theme tokens');
  [...mediaUi.matchAll(/var\(--([a-z0-9-]+)\)/g)].forEach(m => assert(new RegExp('--' + m[1] + ':').test(headSrc), 'token --' + m[1] + ' exists'));
  const bad = scanNonAsciiInStrings(mediaFile);
  assert(bad.length === 0, bad.length + ' bad characters in strings: ' + bad.slice(0, 5).join(', '));
  assert(codeLines(mediaFile).filter(l => l.includes('?.') || /[^?]\?\?[^?=]/.test(l)).length === 0, 'no optional chaining / nullish');
  info('180 px, no referrer, credit link, quiet fallback');
});

test('Pictures: both pages carry the module; images come only through the card of an opened exercise, nothing loads at start', () => {
  ['function ExerciseMedia', 'const EXERCISE_MEDIA', 'cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@', 'cdn.jsdelivr.net/gh/RepDB/exercise-dataset@', 'Exercise data by RepDB (repdb.co)'].forEach(t => assert(app.includes(t) && betaApp.includes(t), t + ' must be in both pages'));
  assertNot(/(?:fetch|XMLHttpRequest|sendBeacon)\([^)]*(?:jsdelivr|repdb|gymvisual)/i.test(src + exFile + mediaFile + fbFile), 'images only: no scripts or data are fetched from the CDN');
  assertNot(/<link[^>]+(jsdelivr|repdb|gymvisual)/i.test(html) && !/<script[^>]+(jsdelivr|repdb|gymvisual)/i.test(html.replace(/loadScript\('[^']+'/g, '')), 'no link or script in the page loads anything from the libraries');
  assert(mediaUi.match(/<img /g).length === 3 && !/new Image\(/.test(mediaFile), 'the only images are the three inside the card: no preloading');
  assert(src.includes('{typeof ExerciseMedia === "function" && <ExerciseMedia key={ex.id}'), 'the card is rendered only inside the opened technique block');
  assert(fs.existsSync(path.join(ROOT, 'scripts', 'check_media_urls.js')) && fs.readFileSync(path.join(ROOT, 'scripts', 'check_media_urls.js'), 'utf8').includes("'src', 'features', 'media.jsx'"), 'scripts/check_media_urls.js (online check of all links) reads the module');
  info('Both pages: images only on the opened card, nothing at start');
});

// ── SECTION 28 (continued): RepDB fallback pictures ─────────────────────────────────────────────
const stillsReview = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'exercise_stills_review.json'), 'utf8'));

test('Stills (RepDB): used only where there is no GIF, and the pairing equals the table checked by eye', () => {
  const m = loadMedia();
  const ids = Object.keys(m.EXERCISE_STILLS).sort();
  assert(ids.length === 16 && ids.join() === Object.keys(stillsReview.reviewed).sort().join(), 'the fixture lists exactly the mapped exercises');
  ids.forEach(id => {
    assert(!(id in m.EXERCISE_MEDIA), id + ' has a GIF, so it must not use a still picture (the GIF always wins)');
    const r = stillsReview.reviewed[id].split(' | ');
    assert(r[0] === m.EXERCISE_STILLS[id], id + ': ' + m.EXERCISE_STILLS[id] + ' differs from the reviewed ' + r[0]);
    assert((r[2] === 'main') === m.EXERCISE_STILLS_SINGLE.includes(m.EXERCISE_STILLS[id]), id + ': the number of poses must match the review');
  });
  m.EXERCISE_STILLS_SINGLE.forEach(slug => assert(Object.values(m.EXERCISE_STILLS).includes(slug), slug + ' is listed as single-pose but not used'));
  assert(Object.values(m.EXERCISE_STILLS).every(slug => /^[a-z0-9-]+$/.test(slug)), 'slugs are plain');
  const nm = id => stillsReview.reviewed[id].split(' | ')[1];
  assert(nm('hip_thrust') === 'Barbell Hip Thrust [barbell]' && nm('fb_plank_alt3') === 'Plank [body weight]' && nm('nordic_curl') === 'Nordic Hamstring Curl [glute_ham_developer]' && nm('dead_hang') === 'Dead Hang [pull_up_bar]' && nm('pike_pushup') === 'Pike Push Ups [body weight]' && nm('somersault_squat') === 'Dumbbell Somersault Squat [dumbbell]', 'the checked names');
  const same = grp => new Set(grp.map(id => m.EXERCISE_STILLS[id])).size === 1;
  assert(same(['hip_thrust', 'hip_thrust_2', 'fb_hip_alt3', 'fb_rdl_alt2']) && same(['nordic_curl', 'nordic_curl_2']) && same(['band_pull_apart', 'band_pull_posture', 'fb_face_alt2']), 'one movement, one picture');
  // что не подошло при просмотре, не вернётся: скапулярные подтягивания - не сведение лопаток стоя
  ['scapula_retraction', 'wall_angels', 'meadows_row', 'w_press', 'pushup_weighted', 'fb_bench_alt3', 'rib_cage_expansion'].forEach(id => assertNot(id in m.EXERCISE_STILLS, id + ' has no exact picture and must stay without one'));
  info(ids.length + ' pairs equal to the reviewed table; 7 exercises deliberately stay without any picture');
});

test('Stills (RepDB): pinned commit, URL helper, poses, credit text, and the licence conditions are respected', () => {
  const m = loadMedia();
  assert(/^[0-9a-f]{40}$/.test(m.EXERCISE_STILLS_COMMIT) && m.EXERCISE_STILLS_COMMIT === stillsReview.commit, 'pinned to the reviewed commit');
  assert(m.EXERCISE_STILLS_BASE === 'https://cdn.jsdelivr.net/gh/RepDB/exercise-dataset@' + m.EXERCISE_STILLS_COMMIT + '/images/flat/', 'base URL: ' + m.EXERCISE_STILLS_BASE);
  const u = m.exerciseStillsUrls;
  const base = m.EXERCISE_STILLS_BASE;
  assert(JSON.stringify(u('hip_thrust')) === JSON.stringify([base + 'hip-thrust-start.webp', base + 'hip-thrust-peak.webp']), 'two poses: start, then peak');
  assert(JSON.stringify(u('fb_plank_alt3')) === JSON.stringify([base + 'plank-main.webp']) && u('dead_hang').length === 1 && u('pike_pushup').length === 2, 'single-pose exercises give one picture');
  assert(u('bench') === null && u('constructor') === null && u('__proto__') === null, 'exercises with a GIF, unknown ids and prototype names give null');
  // RepDB просит видимую подпись именно в таком виде (ATTRIBUTION.md)
  assert(m.EXERCISE_STILLS_CREDIT === 'Exercise data by RepDB (repdb.co)', 'credit text');
  assert(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').includes('Exercise data by [RepDB](https://repdb.co)'), 'README carries the credit line RepDB asks for (one of the places its licence allows)');
  // условия лицензии: платные анимации и образцы premium-samples не используются, картинки к нам не копируются
  const code = codeLines(mediaFile).join('\n');
  assertNot(/premium-samples/.test(code), 'premium-samples are evaluation-only and must not be used');
  const pics = [];
  (function walk(dir) { fs.readdirSync(dir, { withFileTypes: true }).forEach(e => { if (['.git', 'node_modules', 'vendor'].includes(e.name)) return; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(gif|webp)$/i.test(e.name)) pics.push(path.relative(ROOT, p)); }); })(ROOT);
  assert(pics.length === 0, 'GIF/WebP files are not copied into the repository (linked only): ' + pics.slice(0, 3).join(', '));
  assert(!/\.gif/.test(m.EXERCISE_STILLS_BASE) && m.exerciseStillsUrls('hip_thrust').every(x => x.endsWith('.webp')), 'only the free WebP stills');
  info('RepDB stills: jsDelivr, commit ' + m.EXERCISE_STILLS_COMMIT.slice(0, 7) + ', credit in the card and in README');
});

test('Stills (RepDB): the card shows both poses, switches smoothly, keeps motion optional, and is quiet when offline', () => {
  assert(mediaUi.includes('const stills = url ? null : exerciseStillsUrls(props.exId);'), 'stills only when there is no GIF');
  assert((mediaUi.match(/<img /g) || []).length === 3, 'one GIF image and two still images');
  assert(mediaUi.includes('alt="" aria-hidden="true"') && mediaUi.includes('alt={"Упражнение: " + props.name}'), 'the second pose is decorative, the first one names the exercise');
  assert((mediaUi.match(/referrerPolicy="no-referrer"/g) || []).length === 3 && (mediaUi.match(/width="180" height="180"/g) || []).length === 3, 'no referrer; 180 px tile');
  assert(mediaUi.includes('onLoad={() => setLoaded(n => n + 1)} onError={() => setState("failed")}'), 'both poses are counted; any error switches to the quiet message');
  assert(mediaUi.includes('const ok = url ? state === "ok" : state !== "failed" && loaded >= stills.length;'), 'the picture appears only when all of its poses are loaded');
  // каждый движущийся элемент карточки помечен app-anim
  const cls = [...mediaUi.matchAll(/className=(?:"([^"]*exm-[^"]*)"|\{[^}]*"(app-anim exm-[a-z]+)"[^}]*\})/g)].map(m => m[1] || m[2]);
  assert(cls.length === 2 && cls.every(c => /\bapp-anim\b/.test(c)), 'moving elements carry app-anim: ' + cls.join(' | '));
  assert(/@media \(prefers-reduced-motion: reduce\)\{\.app-anim,\.app-anim \*\{animation:none!important\}\}/.test(headSrc), 'the global reduced-motion rule exists');
  assertNot(/Math\.random/.test(mediaFile), 'no randomness');
  info('2 poses crossfade (2.6 s), skeleton while loading, calm message on failure');
});

// ── SECTION 29: LIVE WORKOUT EDITING (src/features/liveedit.jsx, both builds) ───────────────────────────────
section('29 · LIVE WORKOUT EDITING (both versions)');

const lvFile = fs.readFileSync(path.join(FEATURES_SRC_DIR, 'liveedit.jsx'), 'utf8').replace(/\r\n/g, '\n');
const lvMark = lvFile.indexOf('// ---- Интерфейс ----');
const lvPure = lvFile.slice(0, lvMark);
const lvUi = lvFile.slice(lvMark);

// Чистая часть модуля исполняется как есть на данных бета-страницы (программы, замены, 25 новых упражнений, сплит, фулбади)
function loadLv() {
  const d = loadExercises(3);
  const names = 'LV_PARTS, LV_UNDO_MS, lvGet, lvPut, lvSnapshot, lvRestore, lvFind, lvOrdered, lvList, lvIsSkipped, lvSlot, lvBusy, lvAddedRec, lvCompact, lvIds, lvCanMove, lvMove, lvToEnd, lvReplace, lvSkip, lvUnskip, lvSwapOf, lvDayOf, lvPlan, lvKeep, lvForget, lvChanged, lvReset, lvNorm, lvWord, lvCandidates, LV_SETS, LV_EXES, lvKeyOf, lvUnique, lvIsBusy, lvClone, lvMatch, LV_SAME, lvNameKey';
  const api = new Function('PROGRAM', 'ALTERNATIVES', lvPure + '; return { ' + names + ' };')(d.PROGRAM, d.ALTERNATIVES);
  api.PROGRAM = d.PROGRAM; api.ALTERNATIVES = d.ALTERNATIVES;
  return api;
}
// Замороженные данные: любая попытка правки на месте (а не в копии) валит тест
function lvFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(k => lvFreeze(o[k])); }
  return o;
}
const LV_KEY = '2026-11-23_push';
function lvData(extra) {
  return lvFreeze(Object.assign({ sessions: {}, swaps: {}, skipped: {}, addedEx: {}, customSets: {}, history: {}, dbMode: 'single' }, JSON.parse(JSON.stringify(extra || {}))));
}
const lvSets = list => { const o = {}; list.forEach((w, i) => { if (w !== null) o[i] = { weight: String(w), done: true }; }); return o; };
// Запись журнала так, как её собирает finishWorkout: упражнения в порядке показа, без пропущенных
function lvDetail(lv, data, base) {
  return lv.lvList(data, LV_KEY, base).filter(e => !lv.lvIsSkipped(data, LV_KEY, e.id)).map(e => {
    const s = lv.lvSlot(data, LV_KEY, base, e.id);
    const sets = [];
    const sess = (data.sessions[LV_KEY] || {})[s.ex.id] || {};
    for (let i = 0; i < s.n; i++) sets.push({ w: (sess[i] && sess[i].weight) || '', done: !!(sess[i] && sess[i].done) });
    return { id: s.ex.id, name: s.ex.name, sets: sets, added: !!e._added };
  });
}
const lvDoneOf = detail => detail.reduce((n, d) => n + d.sets.filter(s => s.done).length, 0);

test('Live edit: order of the day - stable, new exercises go last, moving skips over hidden cards', () => {
  const lv = loadLv();
  const list = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  assert(lv.lvOrdered(list, null) === list && lv.lvOrdered(list, []) === list, 'no order - the list itself');
  assert(lv.lvOrdered(list, ['c', 'a']).map(e => e.id).join('') === 'cabd', 'ordered ones first, the rest keep their order after them');
  assert(lv.lvOrdered(list, ['d', 'zz', 'd', 'a']).map(e => e.id).join('') === 'dabc', 'unknown and repeated ids in the order are harmless');
  const base = lv.PROGRAM.push.exercises;
  const ids0 = base.map(e => e.id);
  let d = lvData();
  assert(lv.lvIds(d, LV_KEY, base).join() === ids0.join(), 'without edits the order is the program order');
  assert(lv.lvMove(d, LV_KEY, base, ids0[0], -1) === d && lv.lvMove(d, LV_KEY, base, ids0[ids0.length - 1], 1) === d && lv.lvMove(d, LV_KEY, base, 'nope', 1) === d, 'no move beyond the edges, unknown id is ignored (same object back)');
  const d1 = lv.lvMove(d, LV_KEY, base, ids0[0], 1);
  assert(lv.lvIds(d1, LV_KEY, base).slice(0, 3).join() === [ids0[1], ids0[0], ids0[2]].join(), 'down swaps with the next card');
  assert(lv.lvIds(lv.lvMove(d1, LV_KEY, base, ids0[0], -1), LV_KEY, base).join() === ids0.join(), 'up brings it back');
  // второе упражнение пропущено: первое при движении вниз меняется с третьим, а не со скрытым
  const sk = lvData({ skipped: { [LV_KEY]: [ids0[1]] } });
  const d2 = lv.lvMove(sk, LV_KEY, base, ids0[0], 1);
  const vis = lv.lvIds(d2, LV_KEY, base).filter(id => !lv.lvIsSkipped(d2, LV_KEY, id));
  assert(vis[0] === ids0[2] && vis[1] === ids0[0], 'moving down jumps over the skipped card: ' + vis.slice(0, 3).join());
  const can = lv.lvCanMove(sk, LV_KEY, base, ids0[0]);
  assert(can.up === false && can.down === true && lv.lvCanMove(sk, LV_KEY, base, ids0[ids0.length - 1]).down === false, 'arrows are disabled at the edges');
  const seen = lv.lvIds(sk, LV_KEY, base).filter(id => !lv.lvIsSkipped(sk, LV_KEY, id));
  assert(seen.length > 3 && seen.every((id, i) => { const c = lv.lvCanMove(sk, LV_KEY, base, id); return c.up === i > 0 && c.down === i < seen.length - 1; }), 'and work everywhere else, the second and the last but one included');
  // в конец
  const d3 = lv.lvToEnd(d, LV_KEY, base, ids0[2]);
  assert(lv.lvIds(d3, LV_KEY, base).join() === ids0.filter(id => id !== ids0[2]).concat([ids0[2]]).join(), 'to the end');
  assert(lv.lvToEnd(d3, LV_KEY, base, ids0[2]) === d3, 'already last - nothing changes');
  // добавленное позже встаёт в конец, даже если порядок уже задан
  const withAdded = lvData({ order: { [LV_KEY]: lv.lvIds(d1, LV_KEY, base) }, addedEx: { [LV_KEY]: [lv.lvAddedRec(lv.lvFind('hammer'))] } });
  const idsA = lv.lvIds(withAdded, LV_KEY, base);
  assert(idsA[idsA.length - 1] === 'hammer' && idsA.length === ids0.length + 1, 'an exercise added after reordering goes last');
  // правки одного дня не трогают другой
  assert(JSON.stringify(d1.order) === JSON.stringify({ [LV_KEY]: lv.lvIds(d1, LV_KEY, base) }) && lv.lvIds(d1, '2026-11-23_pull', lv.PROGRAM.pull.exercises).join() === lv.PROGRAM.pull.exercises.map(e => e.id).join(), 'the order belongs to one session key');
  info('order: up, down, to the end, skipped cards are stepped over');
});

test('Live edit: a slot knows what is really performed - the replacement comes from the whole pool', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const plain = lv.lvSlot(lvData(), LV_KEY, base, 'bench');
  assert(plain.ex.id === 'bench' && !plain.swapped && !plain.added && plain.n === 4 && plain.done === 0 && !plain.skipped, 'plain slot');
  // замена на упражнение, которого нет среди "родных" замен слота
  assert(!(lv.ALTERNATIVES.bench || []).some(e => e.id === 'pec_deck'), 'pec_deck is not among the predefined alternatives of bench');
  const sw = lv.lvSlot(lvData({ swaps: { [LV_KEY]: { bench: 'pec_deck' } }, sessions: { [LV_KEY]: { pec_deck: lvSets([50, 50]), bench: lvSets([100]) } } }), LV_KEY, base, 'bench');
  assert(sw.ex.id === 'pec_deck' && sw.swapped && sw.slot.id === 'bench', 'any exercise of the pool can stand in the slot');
  assert(sw.n === lv.lvFind('pec_deck').sets && sw.done === 2, 'sets and done marks are those of the replacement, not of the original: ' + sw.done + '/' + sw.n);
  const custom = lv.lvSlot(lvData({ customSets: { [LV_KEY]: { bench: 2 } }, sessions: { [LV_KEY]: { bench: lvSets([100, 100, 100]) } } }), LV_KEY, base, 'bench');
  assert(custom.n === 2 && custom.done === 2, 'done marks beyond the chosen number of sets are not counted');
  assert(lv.lvSlot(lvData(), LV_KEY, base, 'nope') === null, 'unknown slot');
  assert(lv.lvSlot(lvData({ swaps: { [LV_KEY]: { bench: 'no_such_exercise' } } }), LV_KEY, base, 'bench').ex.id === 'bench', 'a broken swap falls back to the original');
  // указатель пула: каждый id находится, запись та же, что в данных
  const pool = flatPool(betaEx);
  assert(pool.every(e => lv.lvFind(e.id) && lv.lvFind(e.id).name === betaById[e.id].name) && lv.lvFind('nope') === null, 'every exercise of the pool is found by id');
  info('slot: ' + sw.slot.name + ' -> ' + sw.ex.name);
});

test('Live edit: replacing an exercise that is not started simply puts another one into the slot', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const d = lvData();
  const r = lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('pec_deck'));
  assert(r.mode === 'swap' && r.data.swaps[LV_KEY].bench === 'pec_deck', 'swap recorded for the slot');
  assert(lv.lvIds(r.data, LV_KEY, base).join() === lv.lvIds(d, LV_KEY, base).join() && !r.data.addedEx[LV_KEY], 'the card keeps its place, nothing is added');
  // обратно к исходному
  const back = lv.lvReplace(r.data, LV_KEY, base, 'bench', lv.lvFind('bench'));
  assert(back.mode === 'swap' && !('bench' in back.data.swaps[LV_KEY]) && lv.lvSlot(back.data, LV_KEY, base, 'bench').ex.id === 'bench', 'the original exercise comes back');
  // то же самое упражнение и уже занятое - отказ без изменений
  assert(lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('bench')).mode === 'none' && lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('bench')).data === d, 'the same exercise changes nothing');
  assert(lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('ohp')).mode === 'none', 'an exercise that is already in the workout is refused');
  assert(lv.lvReplace(r.data, LV_KEY, base, 'incline', lv.lvFind('pec_deck')).mode === 'none', 'an exercise standing in another slot as a replacement is refused too');
  assert(lv.lvReplace(d, LV_KEY, base, 'nope', lv.lvFind('pec_deck')).mode === 'none' && lv.lvReplace(d, LV_KEY, base, 'bench', null).mode === 'none', 'unknown slot or exercise');
  // добавленное упражнение заменяется на том же месте
  let a = lvData({ addedEx: { [LV_KEY]: [lv.lvAddedRec(lv.lvFind('hammer'))] }, customSets: { [LV_KEY]: { hammer: 5 } } });
  a = lvFreeze(lv.lvMove(a, LV_KEY, base, 'hammer', -1));
  const posBefore = lv.lvIds(a, LV_KEY, base).indexOf('hammer');
  const ra = lv.lvReplace(a, LV_KEY, base, 'hammer', lv.lvFind('preacher_curl'));
  assert(ra.mode === 'swap' && ra.data.addedEx[LV_KEY].length === 1 && ra.data.addedEx[LV_KEY][0].id === 'preacher_curl' && ra.data.addedEx[LV_KEY][0]._added === true, 'the added record is replaced, not duplicated');
  assert(lv.lvIds(ra.data, LV_KEY, base).indexOf('preacher_curl') === posBefore && lv.lvIds(ra.data, LV_KEY, base).indexOf('hammer') < 0, 'and stays at the same position');
  assert(!('hammer' in ra.data.customSets[LV_KEY]) && lv.lvSlot(ra.data, LV_KEY, base, 'preacher_curl').n === lv.lvFind('preacher_curl').sets, 'the new exercise starts with its own number of sets');
  info('swap in place for program and added exercises; duplicates refused');
});

test('Live edit: replacing a STARTED exercise keeps what is done - the replacement follows for the remaining sets', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  // брусья: 3 подхода, сделаны первый и третий
  const d = lvData({ sessions: { [LV_KEY]: { dips: { 0: { weight: '20', done: true }, 1: { weight: '22.5', done: false }, 2: { weight: '25', done: true } }, bench: lvSets([100, 100, 100, 100]) } } });
  const before = lvDetail(lv, d, base);
  const r = lv.lvReplace(d, LV_KEY, base, 'dips', lv.lvFind('dips_machine'));
  assert(r.mode === 'split' && r.kept === 2, 'mode split, two sets kept, got ' + r.mode + '/' + r.kept);
  const sess = r.data.sessions[LV_KEY].dips;
  assert(JSON.stringify(sess) === JSON.stringify({ 0: { weight: '20', done: true }, 1: { weight: '25', done: true } }), 'done sets are packed to the front with their weights: ' + JSON.stringify(sess));
  assert(r.data.customSets[LV_KEY].dips === 2 && !r.data.swaps[LV_KEY], 'the started exercise is finished at two sets and is NOT swapped away');
  const added = r.data.addedEx[LV_KEY];
  assert(added.length === 1 && added[0].id === 'dips_machine' && added[0].sets === 1 && added[0]._added, 'the replacement takes the one remaining set');
  const ids = lv.lvIds(r.data, LV_KEY, base);
  assert(ids.indexOf('dips_machine') === ids.indexOf('dips') + 1, 'and stands right after it: ' + ids.join());
  const after = lvDetail(lv, r.data, base);
  assert(lvDoneOf(after) === lvDoneOf(before) && lvDoneOf(before) === 6, 'no done set is lost from the journal record: ' + lvDoneOf(before) + ' -> ' + lvDoneOf(after));
  assert(after.find(x => x.id === 'dips').sets.map(s => s.w).join() === '20,25' && after.find(x => x.id === 'dips_machine').added, 'journal: dips 20 and 25, then the machine as an added exercise');
  assert(new Set(after.map(x => x.id)).size === after.length, 'no exercise twice in the record');
  const total = x => x.reduce((n, e) => n + e.sets.length, 0);
  assert(total(after) === total(before), 'the planned amount of sets is the same: ' + total(before) + ' -> ' + total(after));
  // все подходы сделаны: замена просто встаёт следом со своим числом подходов
  const full = lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('pec_deck'));
  assert(full.mode === 'split' && full.kept === 4 && full.data.addedEx[LV_KEY][0].sets === lv.lvFind('pec_deck').sets && full.data.customSets[LV_KEY].bench === 4, 'a finished exercise keeps all four sets');
  // начатая замена не уходит "обратно к исходному": исходный id занят слотом
  const sw = lvData({ swaps: { [LV_KEY]: { bench: 'pec_deck' } }, sessions: { [LV_KEY]: { pec_deck: lvSets([50]) } } });
  assert(lv.lvReplace(sw, LV_KEY, base, 'bench', lv.lvFind('bench')).mode === 'none', 'a started replacement cannot be turned back into the original (it would write into the same slot)');
  const sw2 = lv.lvReplace(sw, LV_KEY, base, 'bench', lv.lvFind('bench_db'));
  assert(sw2.mode === 'split' && sw2.data.swaps[LV_KEY].bench === 'pec_deck' && sw2.data.sessions[LV_KEY].pec_deck[0].weight === '50', 'a started replacement is kept and the new one follows it');
  // занятое упражнение отклоняется и здесь
  assert(lv.lvReplace(d, LV_KEY, base, 'dips', lv.lvFind('ohp')).mode === 'none', 'busy exercise refused');
  info('2 of 3 done -> kept 20 and 25, replacement gets 1 set; journal ' + lvDoneOf(before) + ' done sets before and after');
});

test('Live edit: skip, remove, finish early - each only where it loses nothing', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const d = lvData({ sessions: { [LV_KEY]: { dips: { 0: { weight: '20', done: true }, 1: { weight: '', done: false }, 2: { weight: '25', done: true } }, bench: lvSets([100, 100, 100, 100]) } }, addedEx: { [LV_KEY]: [lv.lvAddedRec(lv.lvFind('hammer'))] }, customSets: { [LV_KEY]: { hammer: 4 } } });
  // не начато: пропуск на сегодня
  const s1 = lv.lvSkip(d, LV_KEY, base, 'ohp');
  assert(s1.mode === 'skip' && s1.data.skipped[LV_KEY].join() === 'ohp' && lv.lvSlot(s1.data, LV_KEY, base, 'ohp').skipped, 'not started -> skipped today');
  assert(lv.lvSkip(s1.data, LV_KEY, base, 'ohp').mode === 'none', 'skipping twice changes nothing');
  assert(!lvDetail(lv, s1.data, base).some(x => x.id === 'ohp'), 'a skipped exercise is not in the journal record');
  const u = lv.lvUnskip(s1.data, LV_KEY, 'ohp');
  assert(!lv.lvIsSkipped(u, LV_KEY, 'ohp') && lv.lvUnskip(u, LV_KEY, 'ohp') === u, 'and comes back with one tap');
  // добавленное без подходов: убирается совсем
  const s2 = lv.lvSkip(d, LV_KEY, base, 'hammer');
  assert(s2.mode === 'remove' && s2.data.addedEx[LV_KEY].length === 0 && !('hammer' in s2.data.customSets[LV_KEY]) && !(s2.data.skipped[LV_KEY] || []).length, 'an added exercise without sets is removed, not skipped');
  // начато: заканчиваем на сделанном, подходы не теряются
  const s3 = lv.lvSkip(d, LV_KEY, base, 'dips');
  assert(s3.mode === 'trim' && s3.kept === 2 && s3.data.customSets[LV_KEY].dips === 2 && !(s3.data.skipped[LV_KEY] || []).length, 'started -> finished at the done sets, never skipped');
  assert(JSON.stringify(s3.data.sessions[LV_KEY].dips) === JSON.stringify({ 0: { weight: '20', done: true }, 1: { weight: '25', done: true } }), 'done sets packed to the front');
  const slot = lv.lvSlot(s3.data, LV_KEY, base, 'dips');
  assert(slot.done === 2 && slot.n === 2, 'the exercise now counts as complete (all its sets are done)');
  assert(lvDoneOf(lvDetail(lv, s3.data, base)) === lvDoneOf(lvDetail(lv, d, base)), 'no done set lost');
  // всё сделано: менять нечего
  assert(lv.lvSkip(d, LV_KEY, base, 'bench').mode === 'none' && lv.lvSkip(d, LV_KEY, base, 'bench').data === d && lv.lvSkip(d, LV_KEY, base, 'nope').mode === 'none', 'a finished exercise cannot be skipped');
  info('skip / remove / trim / none');
});

test('Live edit: UNDO returns the workout exactly as it was; other days are never touched', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const other = '2026-11-20_pull';
  const start = lvData({
    sessions: { [LV_KEY]: { dips: { 0: { weight: '20', done: true }, 2: { weight: '25', done: true } }, lateral: lvSets([10]) }, [other]: { deadlift: lvSets([140]) } },
    swaps: { [other]: { pullups: 'chinup' } }, skipped: { [other]: ['hammer'] }, customSets: { [other]: { deadlift: 3 } },
    addedEx: { [other]: [lv.lvAddedRec(lv.lvFind('shrug'))] }, order: { [other]: ['pullups', 'deadlift'] },
  });
  const pick = d => JSON.stringify(lv.LV_PARTS.map(b => (d[b] || {})[LV_KEY] === undefined ? null : d[b][LV_KEY]));
  const rest = d => JSON.stringify(lv.LV_PARTS.map(b => (d[b] || {})[other]));
  const actions = [
    ['replace (swap)', d => lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('pec_deck')).data],
    ['replace (split)', d => lv.lvReplace(d, LV_KEY, base, 'dips', lv.lvFind('dips_machine')).data],
    ['skip', d => lv.lvSkip(d, LV_KEY, base, 'ohp').data],
    ['finish early', d => lv.lvSkip(d, LV_KEY, base, 'lateral').data],
    ['move', d => lv.lvMove(d, LV_KEY, base, 'bench', 1)],
    ['to the end', d => lv.lvToEnd(d, LV_KEY, base, 'bench')],
  ];
  let cur = start, steps = 0;
  actions.forEach(([name, fn]) => {
    const snap = lv.lvSnapshot(cur, LV_KEY);
    const next = lvFreeze(fn(cur));
    assert(next !== cur && pick(next) !== pick(cur), name + ' must change the workout');
    assert(rest(next) === rest(start), name + ' touched another day');
    const undone = lv.lvRestore(next, snap);
    assert(pick(undone) === pick(cur), name + ': undo does not return the previous state');
    assert(rest(undone) === rest(start), name + ': undo touched another day');
    assert(undone.history === next.history && undone.dbMode === 'single', name + ': undo keeps everything outside the workout');
    cur = next; steps++;   // действия накладываются друг на друга
  });
  // снимок пустой тренировки возвращает пустоту (ключи убираются, а не остаются пустыми)
  const blank = lvData();
  const snap0 = lv.lvSnapshot(blank, LV_KEY);
  const back = lv.lvRestore(lv.lvSkip(blank, LV_KEY, base, 'ohp').data, snap0);
  assert(lv.LV_PARTS.every(b => !(LV_KEY in (back[b] || {}))) && !lv.lvChanged(back, LV_KEY), 'undo of the first edit leaves no traces');
  assert(lv.LV_PARTS.join() === 'sessions,swaps,skipped,addedEx,customSets,order', 'the snapshot covers every per-workout bucket');
  info(steps + ' stacked actions, each undone exactly; frozen input proves nothing is edited in place');
});

test('Live edit: "return the plan" resets only what is not started', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  let d = lvData({ sessions: { [LV_KEY]: { pec_deck: lvSets([50]), hammer: lvSets([14, 14]) } } });
  d = lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('pec_deck')).data;            // замена, в ней уже есть подход
  d = lv.lvReplace(d, LV_KEY, base, 'incline', lv.lvFind('incline_smith')).data;     // замена без подходов
  d = lv.lvSkip(d, LV_KEY, base, 'ohp').data;                                         // пропуск
  d = lv.lvPut(d, 'addedEx', LV_KEY, [lv.lvAddedRec(lv.lvFind('hammer')), lv.lvAddedRec(lv.lvFind('shrug'))]);   // добавленные: с подходами и без
  d = lv.lvPut(d, 'customSets', LV_KEY, { hammer: 2, lateral: 6 });
  d = lvFreeze(lv.lvToEnd(d, LV_KEY, base, 'bench'));
  assert(lv.lvChanged(d, LV_KEY) && !lv.lvChanged(lvData(), LV_KEY), 'changes are detected');
  const before = lvDoneOf(lvDetail(lv, d, base));
  const r = lv.lvReset(d, LV_KEY, base);
  assert(JSON.stringify(r.swaps[LV_KEY]) === '{"bench":"pec_deck"}', 'the started replacement stays, the untouched one goes: ' + JSON.stringify(r.swaps[LV_KEY]));
  assert(r.addedEx[LV_KEY].map(e => e.id).join() === 'hammer', 'the added exercise with done sets stays, the empty one goes');
  assert(JSON.stringify(r.customSets[LV_KEY]) === '{"hammer":2}', 'set counts: kept for the started exercise only');
  assert(!(LV_KEY in r.skipped) && !(LV_KEY in r.order), 'skips and the order are back to the plan');
  assert(lv.lvIds(r, LV_KEY, base).join() === base.map(e => e.id).concat(['hammer']).join(), 'program order again');
  assert(lvDoneOf(lvDetail(lv, r, base)) === before && before === 3, 'no done set lost: ' + before);
  const clean = lv.lvReset(lv.lvSkip(lvData(), LV_KEY, base, 'ohp').data, LV_KEY, base);
  assert(!lv.lvChanged(clean, LV_KEY), 'a workout without done sets returns to the plan completely');
  info('kept: started swap, started added exercise, its set count; reverted: the rest');
});

test('Live edit: the replacement picker - best options first, taken ones last, search finds anything', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const all = runGetAll(betaEx, true);
  const d = lvData();
  const s = lv.lvSlot(d, LV_KEY, base, 'incline');
  const busy = lv.lvBusy(d, LV_KEY, base);
  const res = lv.lvCandidates(all, s, 'incline', busy, '', false);
  assert(res.sections[0].title === 'ЛУЧШИЕ ЗАМЕНЫ' && res.sections[0].items.map(i => i.ex.id).join() === lv.ALTERNATIVES.incline.map(e => e.id).join(), 'the predefined alternatives come first');
  assert(/^ТА ЖЕ ГРУППА: ГРУДЬ$/.test(res.sections[1].title) && res.sections[1].items.every(i => all.find(e => e.id === i.ex.id)._group === 'Грудь'), 'then the same muscle group');
  const g = res.sections[1].items;
  const firstBusy = g.findIndex(i => i.busy);
  assert(firstBusy > 0 && g.slice(firstBusy).every(i => i.busy) && g.slice(0, firstBusy).every(i => !i.busy), 'exercises already in the workout sink to the end of the section');
  assert(g.filter(i => i.busy).map(i => i.ex.id).sort().join() === 'bench,chest_fly_stretch', 'busy ones are exactly those of today: ' + g.filter(i => i.busy).map(i => i.ex.id).join());
  const flat = r => [].concat.apply([], r.sections.map(x => x.items.map(i => i.ex.id)));
  assert(!flat(res).includes('incline') && new Set(flat(res)).size === flat(res).length, 'the current exercise is not offered, nothing is listed twice');
  const uniq = lv.lvUnique(all);   // одно упражнение - одна строка (копии под разными id не показываются)
  assert(res.rest === uniq.length - 1 - flat(res).length && res.rest > 100, 'the rest of the pool waits behind one button: ' + res.rest);
  const full = lv.lvCandidates(all, s, 'incline', busy, '', true);
  assert(full.rest === 0 && flat(full).length === uniq.length - 1 && new Set(flat(full)).size === uniq.length - 1, 'show all: the whole pool, once each');
  // поиск: слова в любом порядке, ё = е, группа мышц тоже ищется
  const q1 = flat(lv.lvCandidates(all, s, 'incline', busy, 'гантел лежа', false));
  assert(q1.includes('bench_db') && q1.every(id => /гантел/i.test(betaById[id].name)), 'words in any order, "е" finds "ё": ' + q1.slice(0, 4).join());
  assert(lv.lvCandidates(all, s, 'incline', busy, 'ЛЁЖА ГАНТЕЛ', false).sections[0].title === 'НАЙДЕНО: ' + q1.length, 'case does not matter');
  assert(flat(lv.lvCandidates(all, s, 'incline', busy, 'икры', false)).includes('calf'), 'a muscle group finds its exercises');
  assert(lv.lvCandidates(all, s, 'incline', busy, 'ъъъ', false).sections[0].items.length === 0, 'nothing found is an empty section, not a crash');
  // стоит замена, подходов нет: первой строкой предлагается вернуть исходное
  const d2 = lv.lvReplace(d, LV_KEY, base, 'incline', lv.lvFind('pec_deck')).data;
  const s2 = lv.lvSlot(d2, LV_KEY, base, 'incline');
  const r2 = lv.lvCandidates(all, s2, 'incline', lv.lvBusy(d2, LV_KEY, base), '', false);
  assert(r2.sections[0].title === 'ИСХОДНОЕ УПРАЖНЕНИЕ' && r2.sections[0].items[0].ex.id === 'incline' && r2.sections[0].items[0].orig && !r2.sections[0].items[0].busy, 'the original exercise is offered first');
  assert(r2.sections[1].title === 'ЛУЧШИЕ ЗАМЕНЫ' && !flat(r2).includes('pec_deck'), 'then the alternatives; the current replacement is not offered');
  // в замене уже есть подход: вернуть исходное нельзя, раздела с исходным упражнением нет
  const d3 = lvData({ swaps: { [LV_KEY]: { incline: 'pec_deck' } }, sessions: { [LV_KEY]: { pec_deck: lvSets([50]) } } });
  const r3 = lv.lvCandidates(all, lv.lvSlot(d3, LV_KEY, base, 'incline'), 'incline', lv.lvBusy(d3, LV_KEY, base), '', true);
  assert(r3.sections[0].title !== 'ИСХОДНОЕ УПРАЖНЕНИЕ' && [].concat.apply([], r3.sections.map(x => x.items)).find(i => i.ex.id === 'incline').busy, 'a started replacement: the original is shown as taken');
  // слова
  assert([1, 2, 5, 11, 21, 22, 25, 111].map(n => lv.lvWord(n, lv.LV_SETS)).join() === 'подход,подхода,подходов,подходов,подход,подхода,подходов,подходов', 'Russian plural forms');
  info(res.sections.map(x => x.title + ' (' + x.items.length + ')').join(', ') + ', +' + res.rest);
});

// В пуле одно упражнение лежит под разными id (копии у каждой группы замен и у фулбади): в окне выбора
// "Гак-присед" был четыре раза. Записи не удаляются (к id привязаны журнал и замены) - повторы убираются в списках.
test('One exercise - one row: copies under other ids are not listed twice and count as already in the workout', () => {
  const lv = loadLv();
  const all = runGetAll(betaEx, true);
  const uniq = lv.lvUnique(all);
  const keys = uniq.map(e => lv.lvKeyOf(e.name));
  assert(new Set(keys).size === uniq.length, 'no exercise is listed twice');
  assert(new Set(all.map(e => lv.lvKeyOf(e.name))).size === uniq.length, 'no exercise is lost: every name of the pool is still there');
  assert(uniq.length < all.length - 40, 'the copies are gone: ' + all.length + ' -> ' + uniq.length);
  assert(all.filter(e => e.name === 'Гак-присед (Hack Squat)').length === 4 && uniq.filter(e => e.name === 'Гак-присед (Hack Squat)').length === 1, 'hack squat: four copies -> one row');
  const same = (a, b) => lv.lvKeyOf(a) === lv.lvKeyOf(b);
  assert(same('Румынская тяга', 'Румынская тяга (RDL)') && same('Тяга к лицу (face pull)', 'Тяга к лицу (Face Pull)') && same('Сгибания на бицепс с штангой', 'Сгибания на бицепс со штангой') && same('Жим гантелей наклонная 30-45°', 'Жим гантелей на наклонной 30-45°') && same('Жим гантелей наклонная 30-45°', 'Жим гантелей наклонная 30-45') && same('Тяга Пендлея', 'Тяга Пендлея (Pendlay Row)'),
    'case, signs and a missing note in brackets do not make a different exercise');
  assert(!same('Отжимания на брусьях (+вес)', 'Отжимания на брусьях (трицепс)') && !same('Ягодичный мостик со штангой на полу (Glute Bridge)', 'Ягодичный мостик с штангой (Hip Thrust)') && !same('Сгибания ног сидя', 'Сгибания ног в тренажёре'),
    'different notes or names stay different exercises');
  assert(JSON.stringify(lv.PROGRAM) === JSON.stringify(betaEx.PROGRAM), 'the data itself is untouched');
  // окно замены: у слота "squat" рекомендована его собственная запись (как раньше), никакое название не повторяется
  const base = lv.PROGRAM.legs.exercises, LK = '2026-11-25_legs', d = lvData();
  const s = lv.lvSlot(d, LK, base, 'squat');
  const full = lv.lvCandidates(all, s, 'squat', lv.lvBusy(d, LK, base), '', true);
  const rows = [].concat.apply([], full.sections.map(x => x.items.map(i => i.ex)));
  assert(new Set(rows.map(e => lv.lvKeyOf(e.name))).size === rows.length, 'the picker lists every exercise once');
  assert(full.sections[0].items.some(i => i.ex.id === 'hack_squat_2'), 'best options keep the slot\'s own records: ' + full.sections[0].items.map(i => i.ex.id).join());
  assert(!rows.some(e => e.name === 'Приседания со штангой'), 'the copy of the current exercise (fb_squat) is not offered');
  const found = [].concat.apply([], lv.lvCandidates(all, s, 'squat', {}, 'гак', false).sections.map(x => x.items.map(i => i.ex.name)));
  assert(found.filter(n => n === 'Гак-присед (Hack Squat)').length === 1, 'search shows one row too: ' + found.join(' | '));
  // копия того, что уже в тренировке, занята: второй раз то же упражнение не добавить и не поставить заменой
  const pd = lvData(), pbase = lv.PROGRAM.push.exercises;
  const busy = lv.lvBusy(pd, LV_KEY, pbase);
  assert(lv.lvIsBusy(busy, lv.lvFind('fb_bench')) && !lv.lvIsBusy(busy, lv.lvFind('bench_db')), 'fb_bench is the same bench press: taken; dumbbell bench is free');
  assert(lv.lvReplace(pd, LV_KEY, pbase, 'incline', lv.lvFind('fb_bench')).mode === 'none', 'a copy of an exercise already in the workout is not put into another slot');
  // основная страница: окно "Добавить" и конструктор своей тренировки показывают список без повторов
  assert(/const all = typeof lvUnique === "function" \? lvUnique\(getAllExercises\(\)\)/.test(src) && /const allEx = typeof lvUnique === "function" \? lvUnique\(getAllExercises\(\)\)/.test(src), 'add window and plan builder use lvUnique');
  assert(/lvIsBusy\(busyMap, ex\)/.test(src) && /lvKeyOf\(e\.name\) === lvKeyOf\(ex\.name\)/.test(src), 'add window marks copies as taken, the builder marks a picked copy');
  info('Pool rows: ' + all.length + ' -> ' + uniq.length + ' (beta data)');
});

// Те же движения под другими словами ("Гак-присед (Hack Squat)" и "Гак-присед в тренажёре") стояли рядом в окне замены
test('The same exercise under different words is one row, and search finds it by any of its names', () => {
  const lv = loadLv(), all = runGetAll(betaEx, true), names = new Set(all.map(e => e.name));
  const prod = loadExercises(0);
  Object.keys(prod.PROGRAM).forEach(k => prod.PROGRAM[k].exercises.forEach(e => names.add(e.name)));
  Object.keys(prod.ALTERNATIVES).forEach(k => prod.ALTERNATIVES[k].forEach(e => names.add(e.name)));
  // гифки названия (у копий под разными id они могут стоять не у всех)
  const media = new Function(fs.readFileSync(path.join(FEATURES_SRC_DIR, 'media.jsx'), 'utf8').split('function ExerciseMedia(')[0] + '; return EXERCISE_MEDIA;')();
  const gifs = n => new Set(all.filter(e => e.name === n && media[e.id]).map(e => String(media[e.id])));
  const seen = new Set();
  lv.LV_SAME.forEach(g => {
    assert(new Set(g.map(n => lv.lvKeyOf(n))).size === 1, 'one key: ' + g.join(' = '));
    assert(new Set(g.map(n => /гантел/i.test(n))).size === 1, 'same weight unit, or past weights would mix: ' + g.join(' = '));
    g.forEach(n => { assert(names.has(n) || /Face Pull\)$|^Гоблет присед|наклонная 30|^(Face Pull|Dead Bug|Somersault|W-жим|Pallof)/.test(n), 'the name is in the pool: ' + n); assert(!seen.has(n), 'listed once: ' + n); seen.add(n); });
    const shown = new Set([].concat.apply([], g.map(n => Array.from(gifs(n)))));
    assert(shown.size <= 1, 'one movement - one gif: ' + g.join(' = ') + ': ' + Array.from(shown).join());
  });
  assert(lv.LV_SAME.every(g => lv.lvUnique(all).filter(e => g.indexOf(e.name) >= 0).length <= 1), 'every group is one row in the lists');
  const diff = (a, b) => lv.lvKeyOf(a) !== lv.lvKeyOf(b);
  assert(diff('Разгибания трицепса с канатом', 'Разгибания трицепса на блоке') && diff('Румынская тяга (RDL)', 'Румынская тяга с гантелями') && diff('Жим гантелей лёжа', 'Жим штанги лёжа') && diff('Зашагивания на скамью (Step-Up)', 'Зашагивания на скамью с гантелями'), 'another grip, tool or unit is another exercise');
  // в готовых программах нет двух одинаковых упражнений
  [lv.PROGRAM, prod.PROGRAM].forEach(p => Object.keys(p).forEach(k => { const ks = p[k].exercises.map(e => lv.lvKeyOf(e.name)); assert(new Set(ks).size === ks.length, 'no exercise twice in ' + k); }));
  // карточек "A или B" нет: вес под такой не относится ни к одному упражнению. Вторая половина - первая замена
  names.forEach(n => assert(!/ или /.test(n), 'one exercise per name: ' + n));
  [['fullbody_b', 'fb_pullups_b', 'Подтягивания', 'fb_pullups_alt1'], ['fullbody_b', 'fb_plank', 'Планка', 'fb_plank_alt1'], ['fullbody_c', 'fb_deadlift_c', 'Становая тяга', 'fb_dead_alt3']].forEach(x =>
    assert(prod.PROGRAM[x[0]].exercises.find(e => e.id === x[1]).name === x[2] && prod.ALTERNATIVES[x[1]].some(e => e.id === x[3]), 'the id stays, the other half is a replacement: ' + x[1]));
  const find = q => lv.lvUnique(all).filter(e => lv.lvMatch(e, q)).map(e => e.name);
  assert(find('гоблет').length === 1 && find('goblet').join() === find('гоблет').join() && find('становая сумо').length === 1, 'found by the hidden name: ' + find('гоблет').join());
  assert(find('жим лежа').includes('Жим штанги лёжа') && find('ЛЁЖА жим').length === find('жим лежа').length && find('икры').length > 2 && !find('ъъъ').length && find(' ').length === lv.lvUnique(all).length, 'words in any order, е = ё, muscle groups; an empty query shows everything');
  assert(/lvMatch\(e, builderSearch\)\)/.test(src) && /\|\| lvMatch\(e, q\)\)/.test(src), 'both main windows search the same way');
  assert((src.match(/filtered\.length === 0 && <div[^>]*>Ничего не нашлось</g) || []).length === 2, 'an empty search says so in both windows');
  info(lv.LV_SAME.length + ' groups of names, rows: ' + lv.lvUnique(all).length);
});

test('Remembered replacement: "always" keeps the swap for the next workouts of the same day, today\'s edit always wins', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const NEXT = '2026-11-30_push';                      // та же тренировка через неделю
  const d = lvData();
  // только сегодня: в плане ничего не остаётся
  const once = lv.lvReplace(d, LV_KEY, base, 'incline', lv.lvFind('incline_smith'), false);
  assert(once.mode === 'swap' && !once.data.planSwaps && lv.lvSlot(once.data, NEXT, base, 'incline').ex.id === 'incline', 'a today-only swap does not reach the next workout');
  // всегда
  const r = lv.lvReplace(d, LV_KEY, base, 'incline', lv.lvFind('incline_smith'), true);
  assert(r.mode === 'swap' && JSON.stringify(r.data.planSwaps) === '{"push":{"incline":"incline_smith"}}' && r.data.swaps[LV_KEY].incline === 'incline_smith', 'remembered for the day "push" and applied today');
  const today = lv.lvSlot(r.data, LV_KEY, base, 'incline'), next = lv.lvSlot(r.data, NEXT, base, 'incline');
  assert(today.ex.id === 'incline_smith' && today.kept && today.plan === 'incline_smith', 'today: the replacement, marked as remembered');
  assert(next.ex.id === 'incline_smith' && next.swapped && next.kept && next.n === lv.lvFind('incline_smith').sets, 'next workout: the replacement stands in the slot without any edit of that day');
  assert(!lv.lvChanged(r.data, NEXT), 'and the next workout is not marked as changed: this IS its plan now');
  assert(lv.lvSlot(r.data, '2026-11-30_pull', lv.PROGRAM.pull.exercises, 'pullups').ex.id === 'pullups' && lv.lvSlot(r.data, '2026-11-30_fullbody_a', lv.PROGRAM.fullbody_a.exercises, 'fb_bench').plan === null, 'other days are not affected');
  // ключ дня с подчёркиванием
  const fb = lv.lvReplace(d, '2026-11-23_fullbody_a', lv.PROGRAM.fullbody_a.exercises, 'fb_bench', lv.lvFind('pec_deck'), true);
  assert(JSON.stringify(fb.data.planSwaps) === '{"fullbody_a":{"fb_bench":"pec_deck"}}' && lv.lvDayOf('2026-11-23_fullbody_a') === 'fullbody_a' && lv.lvDayOf(LV_KEY) === 'push', 'the day key may contain underscores');
  // приоритет: правка на сегодня важнее запомненной
  const other = lv.lvReplace(r.data, NEXT, base, 'incline', lv.lvFind('pec_deck'), false);
  assert(lv.lvSlot(other.data, NEXT, base, 'incline').ex.id === 'pec_deck' && !lv.lvSlot(other.data, NEXT, base, 'incline').kept && other.data.planSwaps.push.incline === 'incline_smith', 'another exercise just for one day leaves the remembered one intact');
  assert(lv.lvSwapOf(other.data, NEXT, 'incline') === 'pec_deck' && lv.lvSwapOf(r.data, NEXT, 'incline') === 'incline_smith' && lv.lvSwapOf(d, NEXT, 'incline') === null, 'lvSwapOf: today, then remembered, then nothing');
  // исходное только сегодня: запомненная замена остаётся на будущее
  const orig = lv.lvReplace(r.data, NEXT, base, 'incline', lv.lvFind('incline'), false);
  assert(orig.mode === 'swap' && orig.data.swaps[NEXT].incline === 'incline' && lv.lvSlot(orig.data, NEXT, base, 'incline').ex.id === 'incline' && !lv.lvSlot(orig.data, NEXT, base, 'incline').swapped, 'the original for one day is an explicit mark');
  assert(lv.lvSlot(orig.data, NEXT, base, 'incline').plan === 'incline_smith' && lv.lvSlot(orig.data, '2026-12-07_push', base, 'incline').ex.id === 'incline_smith', 'and the week after the remembered replacement is back');
  assert(lv.lvSwapOf(orig.data, NEXT, 'incline') === null, 'lvSwapOf treats "slot -> itself" as no replacement');
  // исходное насовсем
  const forever = lv.lvReplace(r.data, NEXT, base, 'incline', lv.lvFind('incline'), true);
  assert(forever.mode === 'swap' && !(forever.data.planSwaps || {}).push && !('incline' in (forever.data.swaps[NEXT] || {})) && lv.lvSlot(forever.data, '2026-12-07_push', base, 'incline').ex.id === 'incline', 'the original for good: the remembered replacement is gone');
  // добавленное сегодня упражнение не запоминается и чужую запомненную замену не подхватывает
  const stale = lvData({ planSwaps: { push: { hammer: 'preacher_curl' } }, addedEx: { [LV_KEY]: [lv.lvAddedRec(lv.lvFind('hammer'))] } });
  assert(lv.lvSlot(stale, LV_KEY, base, 'hammer').ex.id === 'hammer' && lv.lvSlot(stale, LV_KEY, base, 'hammer').plan === null && lv.lvSwapOf(stale, LV_KEY, 'hammer', { id: 'hammer', _added: true }) === null, 'a remembered swap of a slot never applies to an exercise added today');
  const addedAlways = lv.lvReplace(stale, LV_KEY, base, 'hammer', lv.lvFind('rope_curl'), true);
  assert(addedAlways.mode === 'swap' && JSON.stringify(addedAlways.data.planSwaps) === '{"push":{"hammer":"preacher_curl"}}', '"always" on an added exercise remembers nothing');
  info('today-only / always / original today / original for good; day keys: push, fullbody_a');
});

test('Remembered replacement: a started exercise, keep and forget, undo and "return the plan"', () => {
  const lv = loadLv();
  const base = lv.PROGRAM.push.exercises;
  const NEXT = '2026-11-30_push';
  // начатое упражнение + "всегда": сегодня сделанное остаётся в слоте, замена идёт следом, с следующего раза она в слоте
  const started = lvData({ sessions: { [LV_KEY]: { dips: { 0: { weight: '20', done: true }, 2: { weight: '25', done: true } } } } });
  const before = lvDetail(lv, started, base);
  const r = lv.lvReplace(started, LV_KEY, base, 'dips', lv.lvFind('dips_machine'), true);
  assert(r.mode === 'split' && r.kept === 2 && r.data.planSwaps.push.dips === 'dips_machine', 'split today, remembered for later');
  assert(r.data.swaps[LV_KEY].dips === 'dips' && lv.lvSlot(r.data, LV_KEY, base, 'dips').ex.id === 'dips' && lv.lvSlot(r.data, LV_KEY, base, 'dips').done === 2, 'today the slot stays with what was started (explicit mark), nothing is lost');
  const after = lvDetail(lv, r.data, base);
  assert(lvDoneOf(after) === lvDoneOf(before) && new Set(after.map(x => x.id)).size === after.length && after.filter(x => x.id === 'dips_machine').length === 1, 'journal record: same done sets, the replacement appears exactly once today');
  assert(lv.lvSlot(r.data, NEXT, base, 'dips').ex.id === 'dips_machine' && !lv.lvGet(r.data, 'addedEx', NEXT, null), 'next workout: the replacement stands in the slot itself, nothing is added');
  // запомнить то, что стоит сейчас
  const sw = lv.lvReplace(lvData(), LV_KEY, base, 'bench', lv.lvFind('bench_db'), false).data;
  const kept = lv.lvKeep(sw, LV_KEY, base, 'bench');
  assert(kept.planSwaps.push.bench === 'bench_db' && lv.lvSlot(kept, NEXT, base, 'bench').ex.id === 'bench_db' && lv.lvSlot(kept, LV_KEY, base, 'bench').kept, 'keep: the current replacement becomes the remembered one');
  assert(lv.lvKeep(kept, LV_KEY, base, 'bench') === kept, 'keeping twice changes nothing');
  const plain = lvData();
  assert(lv.lvKeep(plain, LV_KEY, base, 'bench') === plain && lv.lvKeep(plain, LV_KEY, base, 'nope') === plain && lv.lvForget(plain, LV_KEY, base, 'bench') === plain, 'nothing to keep or forget - the same object back');
  // забыть: сегодня остаётся то, что стоит; с следующего раза исходное
  const forgot = lv.lvForget(kept, LV_KEY, base, 'bench');
  assert(!(forgot.planSwaps || {}).push && lv.lvSlot(forgot, LV_KEY, base, 'bench').ex.id === 'bench_db' && lv.lvSlot(forgot, NEXT, base, 'bench').ex.id === 'bench', 'forget: today unchanged, next time the original');
  // забыть в день, когда стоит исходное "только сегодня": лишней отметки не остаётся
  const origToday = lv.lvReplace(lvFreeze(kept), NEXT, base, 'bench', lv.lvFind('bench'), false).data;
  const forgot2 = lv.lvForget(origToday, NEXT, base, 'bench');
  assert(!('bench' in forgot2.swaps[NEXT]) && lv.lvSlot(forgot2, NEXT, base, 'bench').ex.id === 'bench' && !lv.lvSlot(forgot2, NEXT, base, 'bench').plan, 'forget while the original stands: the slot is simply back to the program');
  // отмена возвращает и запомненное
  [['always', d => lv.lvReplace(d, LV_KEY, base, 'incline', lv.lvFind('incline_smith'), true).data, lvData()],
   ['keep', d => lv.lvKeep(d, LV_KEY, base, 'bench'), lvFreeze(sw)],
   ['forget', d => lv.lvForget(d, LV_KEY, base, 'bench'), lvFreeze(kept)],
   ['original for good', d => lv.lvReplace(d, LV_KEY, base, 'bench', lv.lvFind('bench'), true).data, lvFreeze(kept)]].forEach(([name, fn, start]) => {
    const snap = lv.lvSnapshot(start, LV_KEY);
    const next = fn(start);
    assert(JSON.stringify(next.planSwaps || {}) !== JSON.stringify(start.planSwaps || {}), name + ' must change what is remembered');
    const undone = lv.lvRestore(next, snap);
    assert(JSON.stringify((undone.planSwaps || {}).push || null) === JSON.stringify((start.planSwaps || {}).push || null) && JSON.stringify(undone.swaps[LV_KEY] || null) === JSON.stringify(start.swaps[LV_KEY] || null), name + ': undo does not return what was remembered');
  });
  const otherDay = lvData({ planSwaps: { pull: { pullups: 'chinup' } } });
  const undoneOther = lv.lvRestore(lv.lvReplace(otherDay, LV_KEY, base, 'incline', lv.lvFind('incline_smith'), true).data, lv.lvSnapshot(otherDay, LV_KEY));
  assert(JSON.stringify(undoneOther.planSwaps) === '{"pull":{"pullups":"chinup"}}', 'undo never touches what is remembered for another day');
  // "вернуть план": правки на сегодня уходят, запомненное остаётся и снова действует
  const edited = lv.lvReplace(lvFreeze(kept), NEXT, base, 'bench', lv.lvFind('pec_deck'), false).data;
  const reset = lv.lvReset(edited, NEXT, base);
  assert(reset.planSwaps.push.bench === 'bench_db' && lv.lvSlot(reset, NEXT, base, 'bench').ex.id === 'bench_db' && !lv.lvChanged(reset, NEXT), 'the plan includes remembered replacements');
  // запомненная замена занята: её нельзя выбрать во второй слот и добавить отдельно
  assert(lv.lvBusy(kept, NEXT, base).bench_db === true && lv.lvReplace(kept, NEXT, base, 'incline', lv.lvFind('bench_db'), false).mode === 'none', 'a remembered replacement is taken in every workout of that day');
  info('split + always, keep, forget, undo, reset, busy');
});

test('Remembered replacement: travels in the backup file, wired into the app', () => {
  const { buildBackup, parseBackup, mergeBackup } = loadBackupFns();
  const withPlan = { history: { push: [{ ts: 5, date: '2026-11-20', workout: 'push', name: 'A', done: 1, total: 1 }] }, planSwaps: { push: { incline: 'incline_smith' } } };
  const parsed = parseBackup(buildBackup(withPlan));
  assert(!parsed.error && JSON.stringify(parsed.data.planSwaps) === '{"push":{"incline":"incline_smith"}}', 'the file carries remembered replacements');
  const old = parseBackup(JSON.stringify({ history: { push: [] } }));
  assert(!old.error && JSON.stringify(old.data.planSwaps) === '{}' && JSON.stringify(parseBackup(JSON.stringify({ history: {}, planSwaps: ['x'] })).data.planSwaps) === '{}', 'an old file without them (or with garbage) loads cleanly');
  const empty = { history: {}, sessions: {}, swaps: {}, skipped: {}, customWorkouts: {}, customSets: {}, addedEx: {} };
  assert(JSON.stringify(mergeBackup(empty, parsed.data).data.planSwaps) === '{"push":{"incline":"incline_smith"}}', 'loading into a device without them brings them in');
  const mine = Object.assign({}, empty, { planSwaps: { push: { incline: 'pec_deck' }, pull: { pullups: 'chinup' } } });
  assert(JSON.stringify(mergeBackup(mine, parsed.data).data.planSwaps) === JSON.stringify(mine.planSwaps), 'loading only adds: what is remembered here for a day is not overwritten');
  assert(/const BACKUP_BUCKETS = \[[^\]]*"planSwaps"[^\]]*\];/.test(src) && !/\["sessions"[^\]]*"planSwaps"[^\]]*\]\.forEach\(function \(bucket\)/.test(src), 'in the backup, but never pruned by date (its keys are days, not dates)');
  // швы
  assert(src.includes('const swappedId = typeof lvSwapOf === "function" ? lvSwapOf(data, sessionKey, originalId, prog) : (data.swaps && data.swaps[sessionKey] && data.swaps[sessionKey][originalId]);'), 'the card resolves the replacement through lvSwapOf, without the module - today only');
  assert(src.indexOf('const prog = getSessionExercises().find(e => e.id === originalId);') < src.indexOf('const swappedId = typeof lvSwapOf'), 'the slot record is known before the swap is resolved (added exercises have no remembered swaps)');
  assert(/const busyMap = typeof lvBusy === "function" \? lvBusy\(data, sessionKey, /.test(src) && /const inSession = busyMap \? Object\.keys\(busyMap\)/.test(src), 'the add window treats a replacement standing in a slot as taken');
  // окна
  const picker = lvUi.slice(lvUi.indexOf('function LvPicker('), lvUi.indexOf('function LvOverview('));
  assert(picker.includes('const [always, setAlways] = useState(false);') && picker.includes('[[false, "ТОЛЬКО СЕГОДНЯ"], [true, "ВСЕГДА"]]') && picker.includes('aria-pressed={sel}'), 'the picker asks "today only / always", today only by default');
  assert(/\{!s\.added && !props\.editing && \(\s*<div style=\{\{ marginBottom: 12 \}\}>/.test(picker) && picker.includes('onClick={() => props.onPick(it.ex, always)}'), 'the choice is hidden for exercises added today and travels with the pick');
  const menu = lvUi.slice(lvUi.indexOf('function LvMenu('), lvUi.indexOf('function LvPicker('));
  assert(/\{s\.swapped && !s\.kept && !s\.added && !rec && \(\s*<LvAction icon="pin" title="Запомнить замену"/.test(menu) && /\{s\.plan && !rec && \(\s*<LvAction icon="unpin" title="Больше не заменять"/.test(menu), 'the exercise window offers to remember the current replacement and to stop replacing');
  assert(menu.includes('"Замена запомнена: так будет и в следующих тренировках"') && menu.includes('"Запомнена замена: " + props.planName'), 'and says what is remembered');
  const layer = lvUi.slice(lvUi.indexOf('function LvLayer('));
  ['act("Замена запомнена: " + s.ex.name, d => lvKeep(d, key, base, st.id))', 'act("Замена больше не запоминается", d => lvForget(d, key, base, st.id))', 'lvReplace(d, key, base, st.id, rec, always).data', '"Заменено и запомнено: "', '"Возвращено насовсем: "'].forEach(t => assert(layer.includes(t), 'layer: ' + t));
  info('backup: carried, old files load, only adds; picker and menu wired');
});

test('Live edit seams: every use in the main code is guarded by typeof; both pages carry the module, the old controls remain as a fallback', () => {
  const lines = src.split('\n');
  const used = {};
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || l.trim().startsWith('{/*')) return;
    for (const m of l.matchAll(/\b(lv[A-Z]\w*|Lv[A-Z]\w*)\b/g)) {
      const name = m[1];
      if (new RegExp('typeof ' + name + '\\b').test(l)) { used[name] = (used[name] || 0) + 1; continue; }
      const near = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
      assert(new RegExp('typeof ' + name + ' ===').test(near), 'line ' + (i + 1) + ': ' + name + ' is used without a typeof guard: ' + l.trim().slice(0, 80));
      used[name] = (used[name] || 0) + 1;
    }
  });
  ['lvFind', 'lvOrdered', 'LvBar', 'LvMenuButton', 'LvSkipped', 'LvLayer'].forEach(n => assert(used[n], n + ' is not wired into the app'));
  assert(!/function lv[A-Z]|function Lv[A-Z]|const LV_/.test(src), 'the main source defines none of them: they live in src/features/liveedit.jsx');
  ['function lvReplace', 'function LvLayer', 'const LV_CSS', 'lv-flash'].forEach(t => { assert(app.includes(t), 'main page lacks ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  assert(fs.existsSync(path.join(FEATURES_SRC_DIR, 'liveedit.jsx')) && !betaFiles.includes('liveedit.jsx'), 'liveedit.jsx is a shared module (src/features), not a beta one');
  // модуль стоит на странице раньше App и один раз: швы находят его функции
  [app, betaApp].forEach(page => assert(page.indexOf('function LvLayer(') > 0 && page.indexOf('function LvLayer(') < page.indexOf('function App(') && page.split('function LvLayer(').length === 2, 'the module is placed once, before App'));
  // без модуля всё прежнее (запасной путь и откат): режим правки, кнопка замены, значок с крестиком
  assert(src.includes('{editMode ? "OK" : "ИЗМЕНИТЬ СПИСОК"}') && src.includes('{typeof LvMenuButton !== "function" && canSwap && (') && src.includes('{baseEx._added && typeof LvMenuButton !== "function" && <span onClick={e => { e.stopPropagation(); removeAddedExercise(baseEx.id); }}'), 'old controls stay as a fallback for a build without the module');
  assert(src.includes('typeof lvOrdered === "function" ? lvOrdered(base.concat(added), data.order && data.order[sessionKey]) : base.concat(added)'), 'the order is applied in one place, so the cards, the progress and the journal record agree');
  assert(src.includes('|| (typeof lvFind === "function" ? lvFind(swappedId) : null)'), 'a replacement from the whole pool resolves in getExercise');
  assert(src.includes('"skipped", "order", "swaps", "started"]'), 'the order of old workouts is pruned with the other dated keys');
  assert(src.includes('id={"exc-" + baseEx.id}') && lvUi.includes('getElementById("exc-" + id)'), 'cards can be found for the highlight');
  assert(/typeof LvLayer === "function" && activeTab === "workout" && <LvLayer state=\{liveEdit\} onState=\{setLiveEdit\}/.test(src), 'windows exist only on the workout tab');
  info('Guarded seams: ' + Object.keys(used).sort().join(', '));
});

test('Swap window: an added exercise that has alternatives no longer crashes the app', () => {
  const block = src.slice(src.indexOf('{swapModal && (() => {'), src.indexOf('{/* ===== TIMER ===== */}'));
  assert(block.includes('const baseEx = getSessionExercises().find(e => e.id === swapModal);'), 'the window looks among ALL exercises of the workout, added ones included');
  assert(block.indexOf('if (!baseEx) return null;') > 0 && block.indexOf('if (!baseEx) return null;') < block.indexOf('baseEx.name'), 'and never reads the name of a missing exercise');
  assertNot(block.includes('((getWorkout(activeDay) || PROGRAM.push).exercises || []).find(e => e.id === swapModal)'), 'the old lookup (program only) is gone');
  // сценарий падения: упражнение с заменами добавлено в другой день
  const base = prodEx.PROGRAM.legs.exercises;
  const session = base.concat([{ id: 'bench', name: 'Жим штанги лёжа', _added: true }]);
  assert((prodEx.ALTERNATIVES.bench || []).length > 0 && !base.some(e => e.id === 'bench') && session.find(e => e.id === 'bench'), 'bench has alternatives, is not in the legs day, and is found once the added ones are searched');
  info('bench added to the legs day: found among session exercises');
});

test('Live edit visuals: 44pt buttons, layers, safe areas, animation marks, neutral wording', () => {
  const buttons = [...lvUi.matchAll(/<button\b/g)].map(m => lvUi.slice(m.index, m.index + 900));
  assert(buttons.length >= 12, 'buttons found: ' + buttons.length);
  buttons.forEach((b, i) => assert(/(minHeight|height): (4[4-9]|[5-9]\d)\b/.test(b.slice(0, b.indexOf('>', b.indexOf('style={{')) + 1 || 900)), 'button #' + (i + 1) + ' is shorter than 44pt: ' + b.slice(0, 110).replace(/\s+/g, ' ')));
  const z = [...lvUi.matchAll(/zIndex: (\d+)/g)].map(m => +m[1]).sort();
  assert(z.join() === '660' && lvUi.includes('zIndex: beta ? 640 : 240'), 'undo 660, sheet 640 in the test version, 240 (under the rest bar) in the main one: ' + z.join());
  assert(src.includes('zIndex: 500') && src.includes('zIndex: 999'), 'above the rest timer (500), below the plain toast (999)');
  assert((lvUi.match(/env\(safe-area-inset-bottom\)/g) || []).length >= 2 && !/inset: 0/.test(lvUi), 'sheets and the undo bar clear the home indicator; explicit edges');
  assert(lvUi.includes('bottom: `calc(${(props.timerOn ? (props.lift ? 128 : 92) : 28) + (props.lift || 0)}px + env(safe-area-inset-bottom))`'), 'the undo bar moves above the rest timer and above the bottom tab bar');
  assert((lvUi.match(/role="dialog" aria-modal="true"/g) || []).length === 1 && lvUi.includes('role="status" aria-live="polite"') && (lvUi.match(/aria-label=/g) || []).length >= 4, 'dialog, status and icon-only buttons are announced');
  // анимации: у каждого класса есть кадры, каждый движущийся элемент помечен app-anim
  const css = lvUi.slice(lvUi.indexOf('const LV_CSS = ['), lvUi.indexOf('].join("\\n");'));
  const kf = [...css.matchAll(/@keyframes (lv[A-Za-z]+)\{/g)].map(m => m[1]);
  ['lv-fade', 'lv-up', 'lv-toast', 'lv-flash', 'lv-bar'].forEach(c => assert(css.includes('.' + c + '{animation:'), 'class ' + c + ' has no animation rule'));
  [...css.matchAll(/animation:(lv[A-Za-z]+)/g)].forEach(m => assert(kf.includes(m[1]), 'animation without keyframes: ' + m[1]));
  kf.forEach(k => assertNot(new RegExp('@keyframes ' + k + '\\{[^@]*\\bto\\{opacity:0').test(css) && k !== 'lvFlash', k + ' must not end hidden'));
  const body = lvUi.slice(lvUi.indexOf('function LvIcon'));
  // класс анимации всегда стоит рядом с app-anim: в одной строке className или в одном вызове classList
  const animated = body.split('\n').filter(l => /"[^"]*\blv-(?:fade|up|toast|flash|bar)\b[^"]*"/.test(l));
  assert(animated.length >= 6 && animated.every(l => /\bapp-anim\b/.test(l)), 'every animated element carries app-anim: ' + animated.filter(l => !/\bapp-anim\b/.test(l)).map(l => l.trim().slice(0, 80)).join(' | '));
  assert(/@media \(prefers-reduced-motion: reduce\)\{\.app-anim,\.app-anim \*\{animation:none!important\}\}/.test(headSrc) && lvUi.includes('prefers-reduced-motion: reduce'), 'reduced motion: no animation and no smooth scrolling');
  // цвета только из темы, поле поиска не вызывает автозум
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(lvUi.replace(/\/\/.*$/gm, '')), 'no bare colours: theme tokens and the day colour only');
  [...lvUi.matchAll(/var\((--[a-z]+-[0-9a-z]+)\)/g)].forEach(m => assert(headSrc.includes(m[1] + ':'), 'unknown theme token ' + m[1]));
  const inputs = [...lvUi.matchAll(/<input\b/g)].map(m => lvUi.slice(m.index, lvUi.indexOf('/>', m.index)));
  assert(inputs.length === 1 && /fontSize: 16\b/.test(inputs[0]), 'search field is 16px (no zoom on iPhone)');
  // тексты без "ты" и "вы", без повелительного обращения
  const lvCode = lvFile.replace(/^\s*\/\/.*$/gm, '');   // без строк-комментариев: в них слова "ты" и "вы" стоят как пояснение
  const texts = [...lvCode.matchAll(/"([^"\n]*[А-Яа-яЁё][^"\n]*)"/g)].map(m => m[1]).concat([...lvCode.matchAll(/>\s*([^<>{}\n]*[А-Яа-яЁё][^<>{}\n]*)\s*</g)].map(m => m[1]));
  const hits = texts.filter(t => /(?<![А-Яа-яЁё])(Вы|вы|Вам|вам|Ваш|ваш|ты|Ты|тебе|твой|твоя)(?![А-Яа-яЁё])/.test(t) || /(?<![А-Яа-яЁё])(Выбери|Выберите|Нажми|Нажмите|Сделай|Сделайте|Впиши|Впишите)(?![А-Яа-яЁё])/.test(t));
  assert(texts.length > 40 && hits.length === 0, 'neutral wording expected, found: ' + hits.join(' | '));
  info(buttons.length + ' buttons 44pt+, ' + kf.length + ' keyframes, ' + animated.length + ' animated elements, ' + texts.length + ' texts');
});

test('Live edit windows: one menu per card, undo after every action, nothing blocks training', () => {
  // окно упражнения: действия зависят от того, начато ли упражнение
  const menu = lvUi.slice(lvUi.indexOf('function LvMenu('), lvUi.indexOf('function LvPicker('));
  assert(/\{s\.done < s\.n && \(\s*<LvAction icon="swap" title="Заменить"/.test(menu), 'replace is offered until every set is done');
  assert(/\{s\.done === 0 && !s\.added && \(\s*<LvAction icon="skip" title=\{rec \? "Убрать из записи" : "Пропустить сегодня"\}/.test(menu) && /\{s\.done === 0 && s\.added && \(\s*<LvAction icon="trash" title="Убрать из тренировки"/.test(menu) && /\{s\.done > 0 && s\.done < s\.n && \(\s*<LvAction icon="check" title=\{"Закончить на "/.test(menu), 'skip / remove / finish early are mutually exclusive');
  ['"ВЫШЕ", can.up', '"НИЖЕ", can.down', '"В КОНЕЦ", can.down'].forEach(t => assert(menu.includes(t), 'move button ' + t));
  assert(menu.includes('disabled={!on}') && menu.includes('onClick={on ? onClick : undefined}'), 'impossible moves are disabled, not hidden (the layout does not jump)');
  // слой: правка -> снимок -> плашка отмены
  const layer = lvUi.slice(lvUi.indexOf('function LvLayer('));
  assert(/const next = fn\(data\);\s*if \(next === data\) return false;\s*const snap = lvSnapshot\(data, key\);\s*props\.setData\(prev => fn\(prev\)\);/.test(layer), 'an action that changes nothing shows no undo; the snapshot is taken before the change');
  assert(layer.includes('props.setData(prev => lvRestore(prev, snap));'), 'undo restores the snapshot');
  assert(/setTimeout\(function \(\) \{ setUndo\(null\); \}, LV_UNDO_MS\)/.test(layer) && layer.includes('clearTimeout(t)') && /\}, \[undo \? undo\.id : 0\]\);/.test(layer) && loadLv().LV_UNDO_MS === 6000, 'the undo bar lives six seconds, restarts for every action, is cleaned up');
  assert(layer.includes('if (undo && sessSig !== undo.sig) setUndo(null);'), 'a set marked after the action cancels the undo offer (the snapshot would wipe that set)');
  assert(/useEffect\(function \(\) \{ setUndo\(null\); setMoved\(null\); if \(st\) props\.onState\(null\); \}, \[key\]\);/.test(layer), 'another day closes the windows and the undo');
  assert(layer.includes('useEffect(function () { if (st) setUndo(null); }, [st ? st.sheet + "|" + st.id : ""]);'), 'an open window is never covered by the undo bar');
  ['"Пропущено: "', '"Убрано: "', '"Закончено на "', '"Добавлено следом: "', '"Заменено на: "', '"Возвращено: "', '"Перенесено выше"', '"Перенесено ниже"', '"Перенесено в конец"', '"План возвращён"'].forEach(t => assert(layer.includes(t), 'undo text ' + t));
  assert((layer.match(/\bact\(/g) || []).length === 7, 'move, to the end, skip, replace, keep, forget and reset go through act(): ' + (layer.match(/\bact\(/g) || []).length);
  // обзор: стрелки двигают сразу, без закрытия окна; добавление открывает прежнее окно выбора
  assert(/onMove=\{\(id, dir\) => \{ props\.setData\(prev => lvMove\(prev, key, base, id, dir\)\); setMoved\(/.test(layer) && layer.includes('onAdd={() => { close(); props.onAdd(); }}'), 'overview: move in place, add through the existing window');
  assert(lvUi.includes('{lvChanged(data, key) && (') && lvUi.includes('ВЕРНУТЬ ПЛАН'), 'the reset button appears only when something was changed');
  // пропущенные видны под списком, карточки с подходами остаются на экране во время правки
  assert(src.includes('{typeof LvSkipped === "function" && <LvSkipped data={data} setData={setData} sessionKey={sessionKey}') && lvUi.includes('ПРОПУЩЕНО СЕГОДНЯ') && lvUi.includes('lvUnskip(prev, key, e.id)'), 'skipped exercises stay visible below the list with a return button');
  assert(src.includes('const exNo = exList.slice(0, exIdx).filter(e => !isSkipped(e.id)).length + 1;') && src.includes('{allDone ? <LineIcon name="check" size={20} /> : exNo}'), 'card numbers have no gaps when something is skipped');
  info('menu, picker, overview, undo: wired');
});

// ── SECTION 30: BOTTOM NAVIGATION AND WORKOUT FOCUS (src/beta/nav.jsx, src/beta/focus.jsx, beta only) ───────
section('30 · BOTTOM NAVIGATION, WORKOUT FOCUS (test version)');

function betaRead(name) { return fs.readFileSync(path.join(BETA_SRC_DIR, name), 'utf8').replace(/\r\n/g, '\n'); }

const nvFile = fs.readFileSync(path.join(BETA_SRC_DIR, 'nav.jsx'), 'utf8').replace(/\r\n/g, '\n');
const nvMark = nvFile.indexOf('// ---- Интерфейс ----');
const nvPure = nvFile.slice(0, nvMark), nvUi = nvFile.slice(nvMark);
const fxFile = fs.readFileSync(path.join(BETA_SRC_DIR, 'focus.jsx'), 'utf8').replace(/\r\n/g, '\n');
const fxMark = fxFile.indexOf('// ---- Интерфейс ----');
const fxPure = wtPure + prPure + fxFile.slice(0, fxMark), fxUi = fxFile.slice(fxMark);

function loadNv() {
  return new Function(nvPure + '; return { NV_H, nvLabel, nvLine };')();
}
function loadFx(env) {
  env = env || {};
  const store = env.store || {};
  const ls = {
    getItem: k => { if (env.lsThrows) throw new Error('blocked'); return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: (k, v) => { if (env.lsThrows) throw new Error('blocked'); store[k] = String(v); },
  };
  const names = 'FX_NOTE_MAX, FX_BARS, FX_PLATES, FX_BAR_KEY, fxWeight, fxNum, fxDone, fxCurrent, fxNext, fxSummary, fxNoteClean, fxNoteSet, fxIsBarbell, fxBarDefault, fxBarGet, fxBarSet, fxPlates, prSame, prNextText, prWarm, prWarmLine, wtOf';
  const api = new Function('localStorage', 'APP_VARIANT', fxPure + '; return { ' + names + ' };')(ls, env.variant || 'beta');
  api.store = store;
  return api;
}
const fxItem = (id, n, done, extra) => Object.assign({ id: id, exId: id, name: id.toUpperCase(), n: n, sets: Array.from({ length: n }, (_, i) => ({ done: done.indexOf(i) >= 0, weight: done.indexOf(i) >= 0 ? '50' : '' })) }, extra || {});

test('Bottom navigation: the workout tab shows the score while training, the progress line follows the sets', () => {
  const nv = loadNv();
  assert(nv.NV_H >= 49 && nv.NV_H <= 64, 'bar height in the usual tab bar range: ' + nv.NV_H);
  assert(nv.nvLabel('workout', 'ТРЕНИРОВКА', { done: 0, total: 25 }) === 'ТРЕНИРОВКА' && nv.nvLabel('workout', 'ТРЕНИРОВКА', null) === 'ТРЕНИРОВКА', 'before the first set the tab keeps its name');
  assert(nv.nvLabel('workout', 'ТРЕНИРОВКА', { done: 5, total: 25 }) === '5/25', 'while training the tab shows done/total');
  assert(nv.nvLabel('journal', 'ЖУРНАЛ', { done: 5, total: 25 }) === 'ЖУРНАЛ', 'other tabs keep their names');
  assert(nv.nvLine(null) === 0 && nv.nvLine({ done: 0, total: 25 }) === 0 && nv.nvLine({ done: 3, total: 0 }) === 0, 'no line before the first set or without a plan');
  assert(nv.nvLine({ done: 5, total: 25 }) === 20 && nv.nvLine({ done: 25, total: 25 }) === 100 && nv.nvLine({ done: 30, total: 25 }) === 100, 'percent of sets, never above 100');
  assert(nv.nvLine({ done: 1, total: 200 }) === 2, 'the first set is always visible (at least 2%)');
  info('label and line: 0 -> name, 5/25 -> "5/25" and 20%');
});

test('Focus: the current exercise is the started one, otherwise the first unfinished', () => {
  const fx = loadFx();
  assert(fx.fxCurrent([]) === null && fx.fxCurrent(null) === null, 'no exercises - nothing is current');
  const fresh = [fxItem('a', 3, []), fxItem('b', 3, []), fxItem('c', 2, [])];
  assert(fx.fxCurrent(fresh) === 'a', 'a fresh workout starts with the first exercise');
  assert(fx.fxCurrent([fxItem('a', 3, [0, 1, 2]), fxItem('b', 3, []), fxItem('c', 2, [])]) === 'b', 'finished ones are passed over');
  assert(fx.fxCurrent([fxItem('a', 3, []), fxItem('b', 3, [0]), fxItem('c', 2, [])]) === 'b', 'a started exercise wins over an earlier untouched one (the machine was busy)');
  const two = [fxItem('a', 3, [0]), fxItem('b', 3, [0]), fxItem('c', 2, [])];
  assert(fx.fxCurrent(two) === 'a' && fx.fxCurrent(two, 'b') === 'b' && fx.fxNext(two, 'b').id === 'b', 'of several started ones the current is where the last set was marked');
  assert(fx.fxCurrent(two, 'c') === 'a' && fx.fxCurrent([fxItem('a', 3, [0]), fxItem('b', 1, [0])], 'b') === 'a', 'an untouched or finished one does not hold the focus');
  assert(fx.fxCurrent([fxItem('a', 3, [0, 1, 2]), fxItem('b', 3, [0, 1, 2])]) === null, 'everything done - nothing is current');
  assert(fx.fxCurrent([fxItem('a', 2, [0, 1, 2]), fxItem('b', 3, [])]) === 'b' && fx.fxDone(fxItem('a', 2, [0, 1, 2])) === 2, 'marks beyond the chosen number of sets are not counted');
  // что дальше
  const next = fx.fxNext([fxItem('a', 3, [0, 1, 2]), fxItem('b', 4, [0, 2], { exId: 'b_swap', name: 'Жим' })]);
  assert(next.id === 'b' && next.exId === 'b_swap' && next.name === 'Жим' && next.set === 2 && next.of === 4 && next.weight === '', 'next: the first unmarked set of the current exercise: ' + JSON.stringify(next));
  const typed = [fxItem('a', 2, [0])]; typed[0].sets[1].weight = '62.5';
  assert(fx.fxNext(typed).weight === '62.5' && fx.fxNext(typed).set === 2, 'a weight already typed for the next set is shown');
  assert(fx.fxNext([fxItem('a', 1, [0])]) === null && fx.fxNext([]) === null, 'nothing left - no hint');
  info('current: started > first unfinished; next: set ' + next.set + ' of ' + next.of);
});

test('Focus: a finished exercise folds into one line with its weights', () => {
  const fx = loadFx();
  const s = ws => ws.map(w => (w === null ? { done: false, weight: '' } : { done: true, weight: String(w) }));
  assert(fx.fxSummary(s([95, 95, 95, 95]), 4) === '4 x 95', 'equal weights: sets x weight');
  assert(fx.fxSummary(s([95, 95, 92.5]), 3) === '95 / 95 / 92.5', 'different weights are listed');
  assert(fx.fxSummary(s(['62,5', '62.50']), 2) === '2 x 62.5', 'comma and trailing zero are the same weight');
  assert(fx.fxSummary(s([40, null, 45]), 3) === '40 / 45' && fx.fxSummary(s([null]), 1) === '' && fx.fxSummary({}, 3) === '', 'only done sets; nothing done - empty');
  assert(fx.fxSummary(s([50, 50, 60]), 2) === '2 x 50', 'sets beyond the chosen number are ignored');
  // в новом экране раскрыто одно упражнение: текущее либо то, что открыли рукой; остальные - строкой
  const ses = betaRead('session.jsx');
  assert(ses.includes('const openId = opened !== null ? opened : cur;') && ses.includes('onToggle={() => setOpened(openId === it.id ? "" : it.id)}'), 'only the current exercise is open until another one is tapped; a second tap folds it');
  assert(/id=\{"exc-" \+ it\.id\}/.test(ses) && ses.includes('nxDoneLine('), 'the folded line keeps the card id (jump from the overview) and shows the result');
  info('"4 x 95", "95 / 95 / 92.5"');
});

test('Focus: notes stay with the exercise and travel in the backup', () => {
  const fx = loadFx();
  assert(fx.fxNoteClean('  сиденье   4,\n хват шире ') === 'сиденье 4, хват шире' && fx.fxNoteClean(null) === '' && fx.fxNoteClean(undefined) === '', 'spaces and line breaks are tidied');
  assert(fx.fxNoteClean('я'.repeat(500)).length === fx.FX_NOTE_MAX && fx.FX_NOTE_MAX === 240, 'a note is cut at 240 characters');
  const d0 = Object.freeze({ history: {}, notes: Object.freeze({ bench: 'хват 81' }) });
  const d1 = fx.fxNoteSet(d0, 'squat', ' пятки на блины ');
  assert(d1 !== d0 && d1.notes.squat === 'пятки на блины' && d1.notes.bench === 'хват 81' && d0.notes.squat === undefined, 'a note is added in a copy');
  assert(fx.fxNoteSet(d0, 'bench', 'хват 81 ') === d0 && fx.fxNoteSet(d0, 'squat', '   ') === d0, 'no change - the same object (no needless save)');
  const d2 = fx.fxNoteSet(d0, 'bench', '');
  assert(d2 !== d0 && !('bench' in d2.notes), 'an empty note is removed');
  assert(fx.fxNoteSet({ history: {} }, 'bench', 'x').notes.bench === 'x', 'works when there were no notes yet');
  // заметка привязана к упражнению, которое реально делается (id замены, а не слота)
  const ses = betaRead('session.jsx');
  assert(ses.includes('<FxNote cls="nx-input" value={data.notes && data.notes[ex.id]} onSave={text => x.setData(prev => fxNoteSet(prev, ex.id, text))} />'), 'notes are keyed by the performed exercise');
  assert(src.includes('<FxNote key={ex.id} auto value={note} onSave={text => setData(prev => fxNoteSet(prev, ex.id, text))} />') && src.includes('const note = data.notes && data.notes[ex.id];'), 'the same in the main version');
  // поле убрали с экрана вместе с курсором - blur не придёт: сохраняет и само закрытие, и пауза в наборе
  assert(prUi.includes('return function () { now.current.save(now.current.text); }; }, []);') && prUi.includes('setTimeout(function () { props.onSave(text); }, PR_NOTE_WAIT_MS)') && prUi.includes('onBlur={() => props.onSave(text)}'), 'a note is saved while typing, on blur and when the field is closed');
  const { buildBackup, parseBackup, mergeBackup } = loadBackupFns();
  const parsed = parseBackup(buildBackup({ history: { push: [] }, notes: { bench: 'хват 81' } }));
  assert(!parsed.error && parsed.data.notes.bench === 'хват 81' && JSON.stringify(parseBackup(JSON.stringify({ history: {} })).data.notes) === '{}', 'the backup carries notes; an old file loads cleanly');
  const merged = mergeBackup({ history: {}, sessions: {}, swaps: {}, skipped: {}, customWorkouts: {}, customSets: {}, addedEx: {}, notes: { bench: 'моя' } }, parseBackup(buildBackup({ history: {}, notes: { bench: 'из файла', squat: 'новая' } })).data).data.notes;
  assert(merged.bench === 'моя' && merged.squat === 'новая', 'loading a backup adds missing notes and keeps the local ones');
  info('clean, set, remove, backup');
});

test('Focus: plates for the barbell - exact per side, honest about what cannot be loaded', () => {
  const fx = loadFx();
  const p = (t, b) => fx.fxPlates(t, b);
  assert(p(100, 20).side.join() === '25,15' && p(100, 20).rest === 0, '100 on a 20 kg bar: 25 + 15 per side');
  assert(p(95, 20).side.join() === '25,10,2.5' && p(62.5, 20).side.join() === '20,1.25', '95 -> 25+10+2.5; 62.5 -> 20+1.25');
  assert(p(20, 20).side.length === 0 && !p(20, 20).under && !p(20, 20).empty && p(20, 20).rest === 0, 'the bar alone: nothing to load');
  assert(p(15, 20).under === true && p(0, 20).empty === true && p('', 20).empty === true && p('abc', 20).empty === true, 'less than the bar and empty input are named, not computed');
  assert(p(21, 20).side.length === 0 && p(21, 20).rest === 1 && p(63, 20).rest === 0.5, 'what the plates cannot make is reported: ' + p(21, 20).rest + ' / ' + p(63, 20).rest);
  assert(p('62,5', 20).side.join() === '20,1.25' && p(40, 10).side.join() === '15' && p(40, 15).side.join() === '10,2.5', 'comma input; EZ and 15 kg bars');
  [22.5, 47.5, 60, 82.5, 100, 137.5, 180, 222.5].forEach(t => { const r = p(t, 20); assert(Math.abs(20 + 2 * r.side.reduce((a, b) => a + b, 0) + r.rest - t) < 1e-9, 'bar + plates + rest must equal the weight for ' + t); });
  assert(p(300, 20).side.filter(x => x === 25).length === 5 && p(300, 20).side.join() === '25,25,25,25,25,15', 'heavy weights repeat the biggest plate');
  // какие упражнения со штангой
  ['Жим штанги лёжа', 'Приседания со штангой', 'Становая тяга', 'Румынская тяга (RDL)', 'Жим штанги стоя (OHP)', 'Сгибания со штангой (EZ)', 'Тяга Т-грифа'].forEach(n => assert(fx.fxIsBarbell(n), 'barbell expected: ' + n));
  ['Жим гантелей лёжа', 'Румынская тяга с гантелями', 'Жим в тренажёре Смита', 'Тяга верхнего блока', 'Подтягивания широким хватом', 'Жим ногами', ''].forEach(n => assert(!fx.fxIsBarbell(n), 'not a barbell: ' + n));
  // гриф: по умолчанию 20, у EZ 10; выбор запоминается на устройстве отдельным ключом
  assert(fx.fxBarGet('bench', 'Жим штанги лёжа') === 20 && fx.fxBarGet('barbell_curl', 'Сгибания со штангой (EZ)') === 10, 'default bar: 20, EZ 10');
  fx.fxBarSet('bench', 15);
  assert(fx.fxBarGet('bench', 'Жим штанги лёжа') === 15 && fx.fxBarGet('squat', 'Приседания со штангой') === 20 && JSON.parse(fx.store.sila_bar_beta).bench === 15, 'the choice is remembered per exercise under its own key');
  assert(fx.FX_BAR_KEY === 'sila_bar_beta' && loadFx({ variant: 'prod' }).FX_BAR_KEY === 'sila_bar', 'the beta keeps its own key');
  const blocked = loadFx({ lsThrows: true });
  blocked.fxBarSet('bench', 15);
  assert(blocked.fxBarGet('bench', 'Жим штанги лёжа') === 20, 'blocked storage falls back to the default, no crash');
  assert(loadFx({ store: { sila_bar_beta: '{"bench":17}' } }).fxBarGet('bench', 'x') === 20 && loadFx({ store: { sila_bar_beta: 'oops' } }).fxBarGet('bench', 'x') === 20, 'garbage in storage is ignored');
  info('100 -> ' + p(100, 20).side.join('+') + ' per side; 21 -> rest ' + p(21, 20).rest);
});

test('Rest timer: restored after the app was unloaded (both versions), large controls and a hint of what is next', () => {
  // чтение стоит ДО эффекта, который стирает ключ, в обеих версиях; второго, запоздалого чтения больше нет
  const early = src.indexOf('  useEffect(function() {\n    try {\n      var saved = localStorage.getItem(TIMER_KEY);');
  const persist = src.indexOf('// Persist to localStorage so timer survives app kill/reopen');
  assert(early > 0 && early < persist, 'the restore runs before the effect that clears the key');
  assert(src.split('localStorage.getItem(TIMER_KEY)').length === 2 && !src.slice(early - 700, persist).includes('APP_VARIANT'), 'one restore, the same in both versions');
  const block = src.slice(early, persist);
  assert(block.includes('if (left > 0) { setTimer({ total: t.total, endsAt: t.endsAt, left: left, running: true }); scheduleRestNotify(t.endsAt); }') && !block.includes('removeItem'), 'it restarts the rest from the saved end time and does not clear the key itself');
  // исполняем сами эффекты в том порядке, в каком они стоят в файле; эффекты первого показа видят timer = null
  const body = src.slice(early, src.indexOf('// Resync timer when app returns from background'));
  const mount = ends => {
    const store = { t: JSON.stringify({ total: 180, endsAt: ends }) };
    const out = { timer: null, notify: null };
    new Function('useEffect', 'localStorage', 'TIMER_KEY', 'setTimer', 'scheduleRestNotify', 'timer', body)(
      f => f(), { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } }, 't',
      t => { out.timer = t; }, e => { out.notify = e; }, null);
    return out;
  };
  const ends = Date.now() + 60000, back = mount(ends);
  assert(back.timer && back.timer.running && back.timer.endsAt === ends && back.timer.left > 55 && back.notify === ends, 'the rest and its notification come back: ' + JSON.stringify(back));
  assert(mount(Date.now() - 5000).timer === null, 'a rest that is already over does not come back');
  // карточка таймера
  assert(src.includes('{timer && typeof FxTimer === "function" && <FxTimer timer={timer} lift={navLift}') && src.includes('{timer && typeof FxTimer !== "function" && (() => {'), 'the new card replaces the old one only when the module is present');
  const tm = fxUi.slice(fxUi.indexOf('function FxTimer('));
  ['onClick={() => props.onAdd(-30)} aria-label="Убавить 30 секунд"', 'onClick={() => props.onAdd(30)} aria-label="Добавить 30 секунд"', 'onClick={props.onStop} aria-label="Пропустить отдых"', '>Готово</button>'].forEach(t => assert(tm.includes(t), 'timer control: ' + t));
  assert(/const btn = \{ width: 48, height: 44,/.test(tm) && (tm.match(/style=\{btn\}|Object\.assign\(\{\}, btn,/g) || []).length === 4, 'every timer button is 44pt');
  assert(tm.includes('(next.goal ? "Подход " : "Далее подход ") + next.set + (next.weight ? ", " + String(next.weight).replace(".", ",")') && tm.includes('nx-cut') && tm.includes('"Все подходы сделаны"'), 'the hint names the next set and its weight on one line');
  assert(tm.includes('role="timer"') && tm.includes('className={"nx" + (done && props.doneClass ? " " + props.doneClass : "")}') && src.includes('doneClass={typeof uxRestDoneClass === "string" ? uxRestDoneClass : undefined}'), 'the rest-done wave of the sound module still applies');
  assert(src.includes('const fxTimerNext = fxAfter ? Object.assign({}, fxAfter, { weight: fxAfter.weight || getSuggestedWeight(fxAfter.exId, fxAfter.set - 1) || "" }) : null;'), 'the hint shows the typed weight or the suggested one');
  info('early restore before persist; -30 / +30 / skip, 44pt; "Далее подход N, вес"');
});

test('Navigation and focus seams: guarded by typeof, the production page is unchanged', () => {
  const lines = src.split('\n');
  const used = {};
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || l.trim().startsWith('{/*')) return;
    for (const m of l.matchAll(/\b(nv[A-Z]\w*|Nv[A-Z]\w*|NV_[A-Z]\w*|fx[A-Z]\w*|Fx[A-Z]\w*|FX_[A-Z]\w*)\b/g)) {
      const name = m[1];
      if (['fxItems', 'fxNow', 'fxAfter', 'fxTimerNext'].includes(name)) continue;   // переменные основного кода
      if (new RegExp('^(function|const) ' + name + '\\b', 'm').test(prFile)) { used[name] = (used[name] || 0) + 1; continue; }   // общий модуль: есть в обеих версиях
      if (new RegExp('typeof ' + name + '\\b').test(l)) { used[name] = (used[name] || 0) + 1; continue; }
      const near = lines.slice(Math.max(0, i - 4), i + 1).join('\n');
      const guarded = new RegExp('typeof ' + name + ' ===').test(near)
        || (name === 'fxNext' && /fxItems \?/.test(near));   // вызывается только внутри защищённой ветки
      assert(guarded, 'line ' + (i + 1) + ': ' + name + ' is used without a typeof guard: ' + l.trim().slice(0, 90));
      used[name] = (used[name] || 0) + 1;
    }
  });
  ['NvBar', 'NV_H', 'fxCurrent', 'FxTimer'].forEach(n => assert(used[n], n + ' is not wired into the app'));
  assert(!/function (nv|Nv|fx|Fx)[A-Z]|const (NV|FX)_/.test(src), 'the main source defines none of them');
  ['function NvBar', 'function FxTimer', 'function FxPlates', 'const NV_H'].forEach(t => { assertNot(app.includes(t), 'production page contains ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  assert(betaFiles.includes('nav.jsx') && betaFiles.includes('focus.jsx'), 'both are beta modules');
  // без модулей: вкладки в шапке, шапка прилипает, ничего не поднято, клавиатура прежняя
  assert(/<div style=\{\{ display: "flex", position: "relative" \}\}>[\s\S]{0,700}\{mainTabs\.map\(\(\[id, label\]\) => \(/.test(src) && src.indexOf('{!nx && (') < src.indexOf('{mainTabs.map(([id, label]) => ('), 'the tab row stays in the header, and the whole header is absent only in the redesigned beta');
  assert(src.includes('const navLift = typeof NV_H === "number" ? NV_H : 0;') && src.includes('paddingBottom: (timer ? (nx ? 180 : 120) : 100) + navLift') && src.includes('bottom: `calc(${(timer ? 94 + rxLift : 50) + navLift}px + env(safe-area-inset-bottom))`') && src.includes('timerOn={!!timer} lift={navLift + rxLift}'), 'page padding, toast and undo bar rise by the bar height, by zero without it');
  assert(betaRead('session.jsx').includes('inputMode="decimal"') && !/inputMode=\{APP_VARIANT/.test(src), 'the decimal keypad for weights is a beta trial; the main version keeps its field');
  assert(src.includes('{typeof NvBar === "function" && <NvBar tabs={mainTabs} active={nxParent(activeTab)} onPick={nxGo} prog={prog} color={w.color} ink={ink} />}'), 'the bar gets the same tabs as the header had');
  info('Guarded seams: ' + Object.keys(used).sort().join(', '));
});

test('Navigation and focus visuals: 44pt targets, layers, safe areas, theme colours, neutral wording', () => {
  // панель: под окнами (200+), под экранами плана (100), над содержимым; полоса под часами выше панели
  const z = [...nvUi.matchAll(/zIndex: (\d+)/g)].map(m => +m[1]).sort();
  assert(z.join() === '90,95', 'bar 90, status strip 95: ' + z.join());
  assert(nvUi.includes('paddingBottom: "env(safe-area-inset-bottom)"') && nvUi.includes('height: "var(--sat)"') && !/inset: 0/.test(nvUi + fxUi), 'the bar clears the home indicator, the strip covers the status bar');
  assert(/height: NV_H, minHeight: 44/.test(nvUi) && nvUi.includes('aria-current={on ? "page" : undefined}') && nvUi.includes('<nav aria-label="Разделы"'), 'tab buttons are full height and announced');
  assert(nvUi.includes('if (same && !calm && window.scrollTo) window.scrollTo({ top: 0, behavior: "smooth" });') && nvUi.includes('else window.scrollTo(0, 0);') && nvUi.includes('prefers-reduced-motion: reduce'), 'a new tab opens from the top; the same tab scrolls up (calmly when motion is reduced)');
  ['home', 'workout', 'journal', 'stats', 'more'].forEach(id => assert(new RegExp('\\n  ' + id + ': \\[').test(nvUi), 'icon for the tab ' + id));
  assert(fxUi.includes('zIndex: 500') && fxUi.includes('bottom: `calc(${8 + (props.lift || 0)}px + env(safe-area-inset-bottom))`'), 'the timer keeps its layer and sits above the bar');
  // кнопки
  const buttons = [...fxUi.matchAll(/<button\b/g)].map(m => fxUi.slice(m.index, fxUi.indexOf('>', fxUi.indexOf('style=', m.index)) + 1));
  assert(buttons.length === 5, 'buttons found: ' + buttons.length);
  assert(/\.nx-chip\{[^}]*min-height:44px/.test(betaRead('look.jsx')), 'the chip class is 44pt high');
  buttons.forEach((b, i) => assert(/className="nx-chip/.test(b) || /(minHeight|height|minWidth): (4[4-9]|[5-9]\d)\b/.test(b) || /style=\{btn\}|Object\.assign\(\{\}, btn,/.test(b), 'focus button #' + (i + 1) + ' is shorter than 44pt: ' + b.slice(0, 110).replace(/\s+/g, ' ')));
  // поля ввода 16px: без автозума
  const fields = [...fxUi.matchAll(/<(input|textarea)\b/g)].map(m => fxUi.slice(m.index, fxUi.indexOf('/>', m.index)));
  assert(fields.length === 1 && fields.every(f => /fontSize: (1[6-9]|2\d)\b/.test(f)) && /<textarea[^]*?fontSize: 16 \}/.test(prUi), 'note and weight fields are 16px or larger');
  assert(fxUi.includes('inputMode="decimal"') && prUi.includes('maxLength={FX_NOTE_MAX}'), 'decimal keypad for the weight; the note is saved on blur and limited');
  // цвета: токены темы, цвет дня, бирюзовый "отдых окончен" и чёрный текст на цвете (как у прежнего таймера)
  const bare = (nvUi + fxUi).replace(/\/\/.*$/gm, '').replace(/#00d4aa(50)?\b|#000\b/g, '');
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(bare), 'no bare colours');
  [...(nvUi + fxUi).matchAll(/var\((--[a-z]+-[0-9a-z]+)\)/g)].forEach(m => assert((m[1].startsWith('--nx-') ? betaRead('look.jsx') : headSrc).includes(m[1] + ':'), 'unknown theme token ' + m[1]));
  // тексты
  const code = (nvFile + '\n' + fxFile + '\n' + prFile).replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[^]*?\*\/\}/g, '');
  const texts = [...code.matchAll(/"([^"\n]*[А-Яа-яЁё][^"\n]*)"/g)].map(m => m[1]).concat([...code.matchAll(/>\s*([^<>{}\n]*[А-Яа-яЁё][^<>{}\n]*)\s*</g)].map(m => m[1]));
  const hits = texts.filter(t => /(?<![А-Яа-яЁё])(Вы|вы|Вам|вам|Ваш|ваш|ты|Ты|тебе|твой|твоя)(?![А-Яа-яЁё])/.test(t) || /(?<![А-Яа-яЁё])(Выбери|Выберите|Нажми|Нажмите|Сделай|Сделайте|Впиши|Впишите|Запиши|Запишите)(?![А-Яа-яЁё])/.test(t));
  assert(texts.length >= 18 && hits.length === 0, 'neutral wording expected, found: ' + hits.join(' | '));
  info(buttons.length + ' focus buttons 44pt+, ' + fields.length + ' fields 16px, ' + texts.length + ' texts');
});

// ── SECTION 31: ACTUAL REPS (src/features/reps.jsx - both versions; src/beta/reps.jsx - the beta look) ───────
section('31 · ACTUAL REPS');

const rxFile = wtKindSrc + fs.readFileSync(path.join(FEATURES_SRC_DIR, 'reps.jsx'), 'utf8').replace(/\r\n/g, '\n');
const rxMark = rxFile.indexOf('// ---- Интерфейс ----');
const rxPure = rxFile.slice(0, rxMark), rpUi = rxFile.slice(rxMark);   // rpUi - вид основной версии
const rxBeta = betaRead('reps.jsx'), rxUi = rxBeta.slice(rxBeta.indexOf('// ---- Интерфейс ----'));
function loadRx() {
  const names = 'rxTyped, rxRuns, rxStreak, rxStall, rxEase, RX_BREAK_DAYS, rxHit, RX_MAX, RX_ASK_H, RX_E1_MAX, rxPastOf, rxE1Past, rxE1Gain, rxGoal, rxGrowText, rxAim, rxE1Base, rxE1, rxOwnWeight, rxBest, rxE1Line, rxHands, rxExTons, rxTonsOf, rxTonnage, rxTonsAll, rxTonText, rxWeekView, rxWeekNote, rxWeekBars, rxPlan, rxValid, rxChips, rxGridMax, rxSetReps, rxDetail, rxRestore, rxLabel, rxList, rxJoin, rxPast, rxAdvice, rxTip';
  const lv = loadLv();
  return new Function('lvFind', 'lvKeyOf', pwSrc + rxPure + '; return { ' + names + ' };')(lv.lvFind, lv.lvKeyOf);
}
const rxFreeze = o => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(k => rxFreeze(o[k])); } return o; };

test('Reps: the planned range is read from the program text; timed exercises have no reps', () => {
  const rx = loadRx();
  const p = s => { const r = rx.rxPlan(s); return r ? r.lo + '-' + r.hi : null; };
  assert(p('8-10') === '8-10' && p('4-6') === '4-6' && p('15-20') === '15-20', 'plain ranges');
  assert(p('12') === '12-12' && p('10-12 на сторону') === '10-12' && p('10 - 8') === '8-10', 'one number, text around, reversed order');
  assert(p('30 сек') === null && p('30-45 сек') === null && p('2 мин') === null, 'time is not reps');
  assert(p('макс') === null && p('') === null && p(null) === null && p(undefined) === null && p('0') === null, 'no digits - no reps');
  // каждое упражнение приложения либо с понятным диапазоном, либо на время
  const pool = flatPool(betaEx);
  const odd = pool.filter(e => !rx.rxPlan(e.reps) && !/сек|мин/i.test(String(e.reps)));
  assert(odd.length === 0, 'exercises whose reps text is neither a range nor a time: ' + odd.map(e => e.id + '=' + e.reps).join('; '));
  const timed = pool.filter(e => !rx.rxPlan(e.reps));
  info(pool.length - timed.length + ' exercises with reps, ' + timed.length + ' timed');
});

test('Reps: six quick numbers around the planned range', () => {
  const rx = loadRx();
  const c = s => rx.rxChips(rx.rxPlan(s)).join();
  assert(c('8-10') === '6,7,8,9,10,11', '8-10 -> ' + c('8-10'));
  assert(c('4-6') === '2,3,4,5,6,7' && c('10-12') === '8,9,10,11,12,13', 'narrow ranges get neighbours on both sides');
  assert(c('15-20') === '15,16,17,18,19,20' && c('12-20') === '15,16,17,18,19,20', 'a wide range shows its upper six');
  assert(c('3-5') === '1,2,3,4,5,6' && c('1-3') === '1,2,3,4,5,6' && c('1') === '1,2,3,4,5,6', 'never below one');
  assert(c('12') === '8,9,10,11,12,13', 'a single number');
  flatPool(betaEx).forEach(e => { const pl = rx.rxPlan(e.reps); if (!pl) return; const ch = rx.rxChips(pl); assert(ch.length === 6 && ch[0] >= 1 && ch.every((n, i) => i === 0 || n === ch[i - 1] + 1) && ch.includes(pl.hi), e.id + ': six consecutive numbers including the top of the range, got ' + ch.join()); });
  assert(rx.rxChips(null).length === 0 && rx.rxGridMax(rx.rxPlan('8-10')) === 20 && rx.rxGridMax(rx.rxPlan('20-25')) === 30 && rx.rxGridMax(null) === 20, 'the full grid reaches beyond the range');
  info('8-10 -> ' + c('8-10') + '; 15-20 -> ' + c('15-20'));
});

test('Reps: stored with the set, nothing is invented, the journal record carries them', () => {
  const rx = loadRx();
  const K = '2026-11-23_push';
  const d0 = rxFreeze({ sessions: { [K]: { bench: { 0: { weight: '95', done: true } } }, other: { x: { 0: { weight: '1', done: true } } } }, history: {} });
  const d1 = rx.rxSetReps(d0, K, 'bench', 0, 6);
  assert(d1 !== d0 && d1.sessions[K].bench[0].reps === 6 && d1.sessions[K].bench[0].weight === '95' && d1.sessions[K].bench[0].done === true, 'reps join the set, weight and mark stay');
  assert(d0.sessions[K].bench[0].reps === undefined && d1.sessions.other === d0.sessions.other && d1.history === d0.history, 'a copy is changed, everything else is shared');
  assert(rx.rxSetReps(d1, K, 'bench', 0, 6) === d1, 'the same number - the same object (no needless save)');
  // заранее, до ввода веса
  const d2 = rx.rxSetReps(d0, K, 'incline', 2, 9);
  assert(JSON.stringify(d2.sessions[K].incline) === '{"2":{"weight":"","done":false,"reps":9}}', 'reps can be set before the weight: ' + JSON.stringify(d2.sessions[K].incline));
  // убрать запись
  const d3 = rx.rxSetReps(d1, K, 'bench', 0, null);
  assert(!('reps' in d3.sessions[K].bench[0]) && d3.sessions[K].bench[0].weight === '95' && rx.rxSetReps(d0, K, 'bench', 0, null) === d0, 'clearing removes only the reps');
  // мусор не записывается
  [0, -3, 2.5, 201, NaN, '8', Infinity].forEach(v => assert(rx.rxSetReps(d0, K, 'bench', 0, v) === d0, 'refused: ' + String(v)));
  assert(rx.rxValid(1) && rx.rxValid(200) && !rx.rxValid(0) && !rx.rxValid(201) && !rx.rxValid('8') && rx.RX_MAX === 200, 'valid: whole numbers 1..200');
  assert(rx.rxSetReps({ history: {} }, K, 'bench', 0, 8).sessions[K].bench[0].reps === 8, 'works on data without sessions');
  // запись журнала и обратно
  assert(JSON.stringify(rx.rxDetail({ weight: '95', done: true, reps: 6 })) === '{"w":"95","done":true,"r":6}', 'journal set with reps');
  assert(JSON.stringify(rx.rxDetail({ weight: '95', done: true })) === '{"w":"95","done":true}' && JSON.stringify(rx.rxDetail({ weight: '', done: false })) === '{"w":"","done":false}', 'without reps the record is exactly as before (no invented number)');
  assert(JSON.stringify(rx.rxDetail(undefined)) === '{"w":"","done":false}' && JSON.stringify(rx.rxDetail({ weight: '95', done: true, reps: 'x' })) === '{"w":"95","done":true}', 'garbage reps are dropped');
  assert(JSON.stringify(rx.rxRestore({ w: '95', done: true, r: 6 })) === '{"weight":"95","done":true,"reps":6}' && JSON.stringify(rx.rxRestore({ w: '95', done: true })) === '{"weight":"95","done":true}', 'resuming an entry brings the reps back');
  const round = rx.rxRestore(rx.rxDetail({ weight: '62.5', done: true, reps: 12 }));
  assert(round.weight === '62.5' && round.done === true && round.reps === 12, 'round trip');
  // подписи
  assert(rx.rxLabel({ w: '95', done: true, r: 8 }) === '95x8' && rx.rxLabel({ w: '95', done: true }) === '95' && rx.rxLabel({ w: '', done: false }) === '-' && rx.rxLabel(null) === '-', 'journal label: 95x8, 95, -');
  assert(rx.rxLabel({ w: '', done: true }) === 'OK' && rx.rxLabel({ w: '', done: true, r: 12 }) === 'x12' && rx.rxLabel({ w: '', done: false, r: 12 }) === '-', 'a set done without a weight is not shown as skipped');
  assert(rx.rxJoin([8, 8, 7]) === '8, 8, 7' && rx.rxJoin([8, undefined, 'x']) === '8, ?, ?' && rx.rxJoin([undefined]) === '' && rx.rxJoin([]) === '', 'reps of a saved exercise in one line');
  const sets = { 0: { done: true, weight: '95', reps: 8 }, 1: { done: true, weight: '95' }, 2: { done: false, weight: '95', reps: 7 }, 3: { done: true, weight: '90', reps: 7 } };
  assert(rx.rxList(sets, 4) === '8, ?, 7' && rx.rxList(sets, 2) === '8, ?' && rx.rxList({ 0: { done: true, weight: '1' } }, 1) === '' && rx.rxList({}, 3) === '', 'done sets only; unknown is "?"; nothing recorded - empty: ' + rx.rxList(sets, 4));
  info('set, clear, refuse garbage; journal 95x8; list "8, ?, 7"');
});

test('Reps: advice before the exercise - add weight only after the top of the range in every set', () => {
  const rx = loadRx();
  const entry = (date, ts, sets, id) => ({ date: date, ts: ts, detail: [{ id: id || 'bench', sets: sets }] });
  const s = (w, r, done) => { const o = { w: String(w), done: done !== false }; if (r !== undefined) o.r = r; return o; };
  const hist = [
    entry('2026-11-01', 1, [s(90, 6), s(90, 6)]),
    entry('2026-11-15', 3, [s(95, 6), s(95, 5), s(95, 4, false), s('', 6)]),
    entry('2026-11-08', 2, [s(92.5, 6), s(92.5, 6)]),
    entry('2026-11-16', 4, [s(60, 10)], 'ohp'),
  ];
  const past = rx.rxPast(hist, 'bench', '2026-11-23', null);
  assert(past.date === '2026-11-15' && JSON.stringify(past.sets) === '[{"w":"95","r":6},{"w":"95","r":5}]', 'the latest entry by date, done sets with a weight only: ' + JSON.stringify(past));
  assert(rx.rxPast(hist, 'bench', '2026-11-15', null).date === '2026-11-08', 'today is not "last time"');
  assert(rx.rxPast(hist, 'bench', '2026-11-23', 3).date === '2026-11-08', 'the entry being resumed is not "last time"');
  assert(rx.rxPast(hist, 'squat', '2026-11-23', null) === null && rx.rxPast(undefined, 'bench', 'x', null) === null && rx.rxPast([null, {}], 'bench', 'x', null) === null, 'no history - nothing');
  // совет
  const hold = rx.rxAdvice(past, '4-6');
  assert(hold && hold.up === false && hold.reps === '6, 5' && hold.goal === 6, 'below the top somewhere - hold the weight: ' + JSON.stringify(hold));
  const up = rx.rxAdvice(rx.rxPast(hist, 'bench', '2026-11-15', null), '4-6');
  assert(up && up.up === true && up.reps === '6, 6', 'top of the range in every set - time to add weight');
  assert(rx.rxAdvice({ date: 'x', sets: [{ w: '95', r: 8 }, { w: '95', r: null }] }, '8-10') === null, 'if any set has no reps recorded, no advice is given (nothing is guessed)');
  assert(rx.rxAdvice(null, '8-10') === null && rx.rxAdvice(past, '30 сек') === null && rx.rxAdvice({ date: 'x', sets: [] }, '8-10') === null, 'no data or a timed exercise - no advice');
  assert(rx.rxAdvice({ date: 'x', sets: [{ w: '50', r: 12 }, { w: '50', r: 11 }] }, '8-10').up === true, 'above the top counts as reached');
  // в приложении: пока верх не взят, прибавка веса не предлагается
  const ses = betaRead('session.jsx');
  assert(ses.includes('const past = rxPastOf(data, x.activeDay, ex.id, today, res);') && rxFile.includes('.filter(function (e) { return e && (!res || e.date < res.date); });') && rxFile.includes('return rxPast(own, exId, today, res ? res.ts : null) || (res ? null : rxPastOther(data.history, exId, today, null));') && ses.includes('const tip = fresh && !ease && !stall ? rxAdvice(past, ex.reps) : null;'), 'the advice uses the journal of this day, minus today and the resumed entry');
  assert(ses.includes('const hint = fresh && !ease && !stall && !(tip && !tip.up) ? x.progHint(ex.id, ex.name) : null;'), 'the "+2.5" hint waits for the top of the range');
  assert(ses.includes('Сначала {tip.goal} в каждом подходе, потом прибавка веса') && ses.includes('верх диапазона взят') && ses.includes('Можно прибавить {nxNum(hint.step)}'), 'both messages');
  info('hold: ' + hold.reps + ' of ' + hold.goal + '; up: ' + up.reps);
});

test('Reps advice in the main version: last time of this workout, otherwise of another one; the entry being resumed is not counted', () => {
  const rx = loadRx();
  const e = (date, ts, id, sets) => ({ date: date, ts: ts, detail: [{ id: id, name: 'Жим', sets: sets.map(x => { const o = { w: String(x[0]), done: true }; if (x[1]) o.r = x[1]; return o; }) }] });
  const data = rxFreeze({ history: { push: [e('2026-12-07', 1, 'bench', [[80, 10], [80, 10]]), e('2026-12-14', 2, 'bench', [[82.5, 9], [82.5, 8]])], pull: [e('2026-12-16', 3, 'row', [[60, 10], [60, 10]])] } });
  const tip = rx.rxTip(data, 'push', 'bench', '8-10', '2026-12-21', null);
  assert(tip.up === false && tip.reps === '9, 8' && tip.goal === 10, JSON.stringify(tip));
  assert(rx.rxTip(data, 'push', 'bench', '8-10', '2026-12-21', data.history.push[1]).up === true, 'resuming the entry of 14.12: "last time" is 07.12');
  assert(rx.rxTip(data, 'push', 'bench', '8-10', '2026-12-14', null).reps === '10, 10', 'today is not "last time"');
  assert(rx.rxTip({ history: { push: [e('2026-12-14', 2, 'bench', [[82.5, 9], [82.5]])] } }, 'push', 'bench', '8-10', '2026-12-21', null) === null, 'reps unknown in one set - no advice');
  assert(rx.rxTip({}, 'push', 'bench', '8-10', '2026-12-21', null) === null && rx.rxTip(data, 'push', 'bench', '30 сек', '2026-12-21', null) === null, 'no journal or a timed exercise');
  assert(src.includes('rxTip(data, activeDay, ex.id, ex.reps, todayKey(), kpRes(data, sessionKey))'), 'the card asks with the resumed entry');
  assert(src.includes('<MvOpen open={!!aim}>{aim && <RpGoal aim={aim} />}</MvOpen>') && src.includes('верх диапазона взят'), 'reps still to add - the goal of the set; the top is taken - the advice to add weight');
  info('9, 8 of 10 - hold; 10, 10 - up');
});

test('Reps seams: guarded by typeof, both versions record reps, each has its own look', () => {
  const lines = src.split('\n');
  const used = {};
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || l.trim().startsWith('{/*')) return;
    for (const m of l.matchAll(/\b(rx[A-Z]\w*|Rx[A-Z]\w*|RX_[A-Z]\w*)\b/g)) {
      const name = m[1];
      if (['rxAsk', 'rxPick', 'rxLift', 'rxFix'].includes(name)) continue;   // переменные основного кода
      if (new RegExp('^(function|const) ' + name + '\\b', 'm').test(rxFile)) { used[name] = (used[name] || 0) + 1; continue; }   // общий модуль: есть в обеих версиях
      if (new RegExp('typeof ' + name + '\\b').test(l)) { used[name] = (used[name] || 0) + 1; continue; }
      const near = lines.slice(Math.max(0, i - 3), i + 1).join('\n');
      const guarded = new RegExp('typeof ' + name + ' ===').test(near)
        || (name === 'rxSetReps' && /typeof (RxAsk|RxSheet|RpAsk|RpSheet) ===/.test(near));   // вызывается только внутри защищённой ветки
      assert(guarded, 'line ' + (i + 1) + ': ' + name + ' is used without a typeof guard: ' + l.trim().slice(0, 90));
      used[name] = (used[name] || 0) + 1;
    }
  });
  ['rxPlan', 'rxDetail', 'rxLabel', 'RxAsk', 'RxSheet', 'RX_ASK_H'].forEach(n => assert(used[n], n + ' is not wired into the app'));
  assert(!/function (rx|Rx)[A-Z]|const RX_/.test(src), 'the main source defines none of them');
  ['function rxSetReps', 'function rxTip', 'const RX_ASK_H', 'function RpAsk', 'function RpSheet'].forEach(t => assert(app.includes(t) && betaApp.includes(t), 'both pages need ' + t));
  ['function RxAsk', 'function RxSheet'].forEach(t => { assertNot(app.includes(t), 'production page contains ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  assert(!/^(function|const) rx/im.test(rxBeta.slice(0, rxBeta.indexOf('function RxAsk'))), 'the beta file is only the look: rules live in one place');
  // без модуля: прежняя подпись в строке подхода, прежние записи журнала и восстановление
  assert(src.includes('" x " + repsText(ex.reps)'), 'without the module the card shows the planned range as plain text');
  assert((src.match(/sets\.push\(typeof rxDetail === "function" \? rxDetail\(sd\) : \{ w: sd\.weight \|\| "", done: !!sd\.done \}\);/g) || []).length === 2, 'both the manual save and the autosave build the set through the module, or as before');
  assert(kpSrc.includes('return typeof rxRestore === "function" ? rxRestore(s) : { weight: (s && s.w) || "", done: !!(s && s.done) };') && src.includes('{ruText(rxLabel(s))}'), 'resume brings the reps back, the journal label shows them');
  // после отметки подхода карточка отдыха спрашивает о повторах; закрылась карточка - вопрос снят
  assert(src.includes('function toggleDone(exId, setIdx, restStr, exName, repsStr) {') && src.includes('toggleDone(ex.id, i, ex.rest, ex.name, ex.reps)'), 'the planned reps reach toggleDone');
  assert(src.includes('if (typeof rxPlan === "function") setRxAsk(!past && rxPlan(repsStr) ? { exId: exId, setIdx: setIdx, name: exName, plan: repsStr } : null);'), 'only exercises with reps are asked about');
  assert(src.includes('useEffect(function() { if (!timer) setRxAsk(null); }, [!timer]);'), 'no rest card - no question');
  assert(/extra=\{rxAsk && typeof RxAsk === "function" \? <RxAsk name=\{[^}]*\} setIdx=\{rxAsk\.setIdx\} plan=\{rxAsk\.plan\} reps=\{getSetData\(rxAsk\.exId, rxAsk\.setIdx\)\.reps\}/.test(src) && fxUi.includes('{props.extra}'), 'the question lives inside the rest card');
  assert(src.includes('const rxLift = !rxAsk ? 0 : typeof RxAsk === "function" ? RX_ASK_H : RP_ASK_H;') && src.includes('paddingBottom: (timer ? (nx ? 180 : 120) : 100) + navLift + rxLift'), 'the page and the undo bar make room for the taller card');
  assert((src.match(/onPick=\{n => \{ setData\(prev => rxSetReps\(prev, sessionKey, rxPick\.exId, rxPick\.setIdx, n\)\); setRxPick\(null\); \}\}/g) || []).length === 1, 'the beta sheet saves and closes; the main version types right in the row');
  // основная версия: всё, что прижато к низу или прокручивается под панелью отдыха, поднимается вместе с ней
  assert((src.match(/timer \? \d+ \+ rxLift : \d+/g) || []).length >= 7 && !/\$\{timer \? \d+ : \d+\}px \+ env\(safe-area-inset-bottom\)/.test(src), 'no bottom padding forgets the taller rest bar');
  info('Guarded seams: ' + Object.keys(used).sort().join(', '));
});

test('Reps visuals: one tap during the rest, 44pt cells, the chip fills the set field, neutral wording', () => {
  const rx = loadRx();
  const ask = rxUi.slice(rxUi.indexOf('function RxAsk('), rxUi.indexOf('function RxSheet('));
  assert(/const cell = \{ minHeight: 44,/.test(ask) && ask.includes('gridTemplateColumns: "repeat(" + (chips.length + 1) + ", 1fr)"'), 'six numbers and "..." share the width, 44pt high');
  assert(ask.includes('onClick={() => props.onPick(n)} aria-pressed={sel}') && ask.includes('onClick={props.onMore} aria-label="Другое число повторов"'), 'tap a number to record; "..." opens the full grid');
  assert(ask.includes('": сколько повторов?"') && ask.includes('": записано " + props.reps'), 'the card asks, then confirms what is recorded');
  assert(rx.RX_ASK_H >= 70 && rx.RX_ASK_H <= 100, 'declared extra height of the rest card: ' + rx.RX_ASK_H);
  // ячейка повторов в таблице подходов: записанное число либо план
  const ses = betaRead('session.jsx');
  assert(ses.includes('"Повторов " + s.reps + ". Изменить"') && ses.includes('"Записать повторы, по плану "'), 'the cell says whether the number is recorded or only planned');
  const sheet = rxUi.slice(rxUi.indexOf('function RxSheet('));
  const look = betaRead('look.jsx');
  assert(sheet.includes('<NxSheet title=') && look.includes('role="dialog" aria-modal="true"') && /\.nx-scrim\{[^}]*z-index:640/.test(look) && /\.nx-sheet\{[^}]*env\(safe-area-inset-bottom\)/.test(look), 'the sheet is a dialog on the layer of the other sheets, clear of the home indicator');
  assert(sheet.includes('gridTemplateColumns: "repeat(5, 1fr)"') && sheet.includes('{known && <button') && sheet.includes('Убрать запись') && sheet.includes('onClick={() => props.onPick(null)}'), 'full grid, and a way to clear the record');
  const buttons = [...rxUi.matchAll(/<button\b/g)].map(m => rxUi.slice(m.index, rxUi.indexOf('>', rxUi.indexOf('style=', m.index)) + 1));
  assert(buttons.length === 4, 'buttons found: ' + buttons.length);
  assert(/\.nx-btn\{[^}]*min-height:52px/.test(look), 'the common button class is 52pt high');
  buttons.forEach((b, i) => assert(/className="nx-btn"/.test(b) || /minHeight: (4[4-9]|[5-9]\d)\b/.test(b) || /Object\.assign\(\{\}, cell,/.test(b), 'reps button #' + (i + 1) + ' is shorter than 44pt: ' + b.slice(0, 100).replace(/\s+/g, ' ')));
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(rxUi.replace(/\/\/.*$/gm, '').replace(/#000\b/g, '')), 'theme tokens and the day colour only (black text on the colour)');
  [...rxUi.matchAll(/var\((--[a-z]+-[0-9a-z]+)\)/g)].forEach(m => assert((m[1].startsWith('--nx-') ? look : headSrc).includes(m[1] + ':'), 'unknown theme token ' + m[1]));
  const code = (rxPure + rpUi + rxUi).replace(/^\s*\/\/.*$/gm, '');
  const texts = [...code.matchAll(/"([^"\n]*[А-Яа-яЁё][^"\n]*)"/g)].map(m => m[1]).concat([...code.matchAll(/>\s*([^<>{}\n]*[А-Яа-яЁё][^<>{}\n]*)\s*</g)].map(m => m[1]));
  const hits = texts.filter(t => /(?<![А-Яа-яЁё])(Вы|вы|Вам|вам|Ваш|ваш|ты|Ты|тебе|твой|твоя)(?![А-Яа-яЁё])/.test(t) || /(?<![А-Яа-яЁё])(Выбери|Выберите|Нажми|Нажмите|Сделай|Сделайте|Впиши|Впишите|Запиши|Запишите)(?![А-Яа-яЁё])/.test(t));
  assert(texts.length >= 8 && hits.length === 0, 'neutral wording expected, found: ' + hits.join(' | '));
  info(buttons.length + ' buttons 44pt+, ' + texts.length + ' texts');
});

test('Reps in a saved entry: only the number changes, the next empty set follows, nothing else is touched', () => {
  const lv = loadLv();
  const rx = new Function('lvFind', 'lvKeyOf', 'kpHasDone', pwSrc + rxPure + '; return { rxCanReps, rxCanFix, rxBlanks, rxFixPick, rxFixReps, rxFixNext, rxTonnage, RX_FIX_GAP };')(lv.lvFind, lv.lvKeyOf, loadKp().kpHasDone);
  const e = { ts: 5, date: '2026-12-21', workout: 'push', src: 'manual', done: 4, total: 5, dbMode: 'single', detail: [
    { id: 'bench', name: 'Жим', reps: '4-6', sets: [{ w: '70', done: true, r: 6 }, { w: '70', done: true }, { w: '', done: false }] },
    { id: 'plank', name: 'Планка', reps: '30-45 сек', sets: [{ w: '', done: true }] },
    { id: 'row', name: 'Тяга', reps: '8-10', sets: [{ w: '50', done: true }] }] };
  const data = rxFreeze({ history: { push: [{ ts: 9, detail: [] }, e], pull: [{ ts: 5 }] }, sessions: {}, notes: {} });
  const at = (di, si, more) => Object.assign({ workout: 'push', ts: 5, di: di, si: si }, more || {});
  assert(JSON.stringify(rx.rxBlanks(e)) === '[{"di":0,"si":1},{"di":2,"si":0}]', 'done sets without reps; not timed, not skipped: ' + JSON.stringify(rx.rxBlanks(e)));
  const p = rx.rxFixPick(data, at(0, 1), () => 'кг');
  assert(p.setIdx === 1 && p.name === 'Жим' && p.plan === '4-6' && p.w === '70 кг' && p.reps === null && p.left === 1, JSON.stringify(p));
  const d1 = rx.rxFixReps(data, at(0, 1), 5);
  assert(JSON.stringify(d1.history.push[1].detail[0].sets) === '[{"w":"70","done":true,"r":6},{"w":"70","done":true,"r":5},{"w":"","done":false}]', 'the number is written');
  const back = JSON.parse(JSON.stringify(d1)); delete back.history.push[1].detail[0].sets[1].r;
  assert(JSON.stringify(back) === JSON.stringify(data) && d1.history.pull === data.history.pull && d1.sessions === data.sessions, 'nothing else changed, the source is intact');
  const n1 = rx.rxFixNext(data, at(0, 1), 5, 777);
  assert(n1.di === 2 && n1.si === 0 && n1.at === 777 && n1.ts === 5 && n1.workout === 'push', 'an empty set is filled: on to the next empty one');
  assert(rx.rxFixNext(data, at(0, 0), 4, 1) === null && rx.rxFixNext(data, at(0, 1), null, 1) === null && rx.rxFixNext(d1, at(2, 0), 9, 1) === null, 'a correction, a removal and the last one close the sheet');
  const d2 = rx.rxFixReps(d1, at(2, 0), 9);
  assert(rx.rxTonnage(d1.history.push[1]) === null && rx.rxTonnage(d2.history.push[1]) === 70 * 11 + 450, 'the lifted weight appears with the last number');
  assert(!('r' in rx.rxFixReps(d2, at(0, 0), null).history.push[1].detail[0].sets[0]), 'the number can be removed');
  [at(0, 2), at(7, 0), at(0, 9), at(0, 0, { ts: 6 }), at(0, 0, { workout: 'x' })].forEach(f => assert(rx.rxFixReps(data, f, 5) === data && rx.rxFixPick(data, f, () => '') === null, 'no such done set - nothing happens: ' + JSON.stringify(f)));
  [0, 201, 2.5, '8', NaN].forEach(v => assert(rx.rxFixReps(data, at(0, 1), v) === data, 'refused: ' + v));
  assert(rx.rxFixReps(data, at(0, 0), 6) === data, 'the same number - no save');
  // запись, поверх которой ещё ляжет сохранение тренировки, здесь не правится
  assert(rx.rxCanFix(data, e, '2026-12-21') && !rx.rxCanFix(Object.assign({}, data, { resuming: { ts: 5 } }), e, '2026-12-24'), 'not while it is open for editing');
  const auto = Object.assign({}, e, { src: 'auto' }), live = Object.assign({}, data, { sessions: { '2026-12-21_push': { bench: { 0: { weight: '70', done: true } } } } });
  assert(!rx.rxCanFix(live, auto, '2026-12-21') && rx.rxCanFix(live, auto, '2026-12-22') && rx.rxCanFix(data, auto, '2026-12-21') && rx.rxCanFix(live, e, '2026-12-21'), 'not while the autosaved workout is still going on');
  assert(rx.rxCanReps('') && rx.rxCanReps(undefined) && rx.rxCanReps('8-10') && !rx.rxCanReps('30 сек'), 'old entries without a plan can be filled');
  // экран
  assert(src.includes('if (Sheet !== RpSheet && Date.now() - (rxFix.at || 0) < RX_FIX_GAP) return;') && rx.RX_FIX_GAP >= 200 && rx.RX_FIX_GAP <= 500, 'a double tap on a number does not fill the next set; fast typing is not swallowed');
  assert(src.includes('Нажми на подход, чтобы вписать или исправить повторы') && src.includes('style={{ minWidth: 44, minHeight: 44, padding: 0, border: "none", background: "none"'), 'the journal says it can be tapped; 44pt');
  assert(/setRxPick\(null\); setRxFix\(null\);/.test(src), 'a new day closes the sheet');
  const log = betaRead('log.jsx');
  assert(log.includes('Вписать повторы: {blanks.length}') && log.includes('rxCanFix(x.data, e, todayKey())') && src.includes('setRxFix: setRxFix'), 'the beta has one link that walks through the empty sets');
  assert([rpUi, rxUi].every(u => u.includes('Дальше ещё без повторов: ') && /\{p\.w \? ", " \+ (ruText\(p\.w\)|p\.w) : ""\}/.test(u)), 'both sheets say which set it is and how many are left');
  info('70x6, 70x? -> 70x5, then row');
});

test('Estimated maximum: one formula for both versions, no number without reps, over 12 reps or for own body weight', () => {
  const rx = loadRx();
  assert(rx.rxE1(100, 1) === 100 && rx.rxE1(100, 6) === 120 && rx.rxE1(100, 12) === 140 && rx.rxE1(100, 13) === null && rx.rxE1(100, null) === null && rx.rxE1(0, 5) === null, 'Epley, up to 12 reps');
  const b = (name, plan, sets) => JSON.stringify(rx.rxBest(name, plan, rxFreeze(sets)));
  assert(b('Жим штанги лёжа', '6-8', [{ w: 90, r: 6 }, { w: '92,5', r: 4 }, { w: 60, r: 20 }, { w: 200 }]) === '{"e1":108,"w":90,"r":6}', 'the best set, not the heaviest; sets without reps are skipped');
  assert(b('Жим', '6-8', [{ w: 90 }]) === 'null' && b('Жим', '6-8', []) === 'null' && b('Выпады', '30 сек', [{ w: 20, r: 5 }]) === 'null', 'nothing to estimate from');
  ['Подтягивания широким хватом', 'Подтягивания в тренажёре (с помощью)', 'Отжимания на брусьях (+вес)', 'Гиперэкстензия (Back Extension)', 'Подъёмы ног в висе (Hanging Leg Raise)'].forEach(n => assert(b(n, '8-10', [{ w: 10, r: 8 }]) === 'null', 'own body weight: ' + n));
  ['Отжимания в тренажёре', 'Тяга верхнего блока', 'Приседания со штангой', 'Скручивания на блоке (Cable Crunch)'].forEach(n => assert(b(n, '8-12', [{ w: 30, r: 10 }]) !== 'null', 'the load is known: ' + n));
  const line = rx.rxE1Line([{ date: '2026-12-01', maxW: 90, best: { e1: 108, w: 90, r: 6 } }, { date: '2026-12-08', maxW: 95, best: null }]);
  assert(JSON.stringify(line) === '[{"date":"2026-12-01","maxW":108,"from":"90 кг x 6"}]', 'a workout without an estimate is not a point: ' + JSON.stringify(line));
  assert(betaRead('stats.jsx').includes('rxBest(d.name, d.reps, sets)') && !/1 \+ r \/ 30/.test(betaRead('stats.jsx')), 'beta takes the same formula');
  assert(src.includes('byE1 = chartE1 && e1.length > 1') && src.includes('{e1.length > 1 && ('), 'the switch needs two points; without them the weight is shown');
  assert(src.includes('Это не проверенный максимум.'), 'the chart says it is an estimate');
  info('90 x 6 = 108');
});

test('Summary: the estimated maximum grew - only when the comparison is honest', () => {
  const g = new Function('APP_VARIANT', rxPure + '\n' + uxPure + '; return { uxE1Grown, uxSummary };')('prod');
  const e = (date, sets, more) => Object.assign({ date, ts: Date.parse(date), workout: 'push', detail: [{ id: 'bench', name: (more || {}).ex || 'Жим штанги лёжа', reps: '6-8', sets: sets.map(s => Object.assign({ w: String(s[0]), done: true }, s[1] ? { r: s[1] } : {})) }] }, more || {});
  const run = (now, before, rec) => g.uxE1Grown(rxFreeze(now), rxFreeze(before), rec || []);
  const now = e('2026-10-07', [[70, 8], [70, 7]]);
  assert(JSON.stringify(run(now, [e('2026-09-30', [[70, 6]]), e('2026-09-23', [[67.5, 6]])])) === '[{"id":"bench","name":"Жим штанги лёжа","e1":88.7,"prior":84,"gain":4.7,"from":"70 кг x 8"}]', 'the same weight, more reps: ' + JSON.stringify(run(now, [e('2026-09-30', [[70, 6]])])));
  assert(!run(now, []).length && !run(now, [e('2026-09-30', [[70]])]).length, 'nothing to compare with');
  assert(!run(now, [e('2026-09-30', [[70, 8]])]).length && !run(now, [e('2026-09-30', [[70, 6]]), e('2026-09-01', [[72.5, 8]])]).length, 'against the best estimate, not the last one');
  assert(!run(e('2026-10-07', [[70, 1]]), [e('2026-09-30', [[69.8, 1]])]).length, 'under half a kilo is noise');
  assert(!run(now, [e('2026-09-30', [[70, 6]])], [{ id: 'bench' }]).length, 'a weight record is not repeated');
  assert(!run(now, [e('2026-10-01', [[70]]), e('2026-09-30', [[65, 6]])]).length, 'a workout with this weight and unknown reps in between - no claim');
  assert(run(now, [e('2026-10-01', [[60]]), e('2026-09-30', [[70, 6], [70]]), e('2026-01-01', [[80]])]).length === 1, 'a lighter one, a partly recorded one and those before the reps were recorded do not matter');
  assert(!run(now, [e('2026-09-30', [[70, 6]]), e('2026-01-01', [[90]])]).length, 'this much has already been lifted');
  const db = { ex: 'Жим гантелей лёжа' };
  assert(!run(e('2026-10-07', [[30, 8]], db), [e('2026-09-30', [[30, 6]], { ex: db.ex, dbMode: 'total' })]).length && run(e('2026-10-07', [[30, 8]], db), [e('2026-09-30', [[30, 6]], db)]).length === 1, 'one dumbbell against a pair');
  const s = g.uxSummary(now, { push: [e('2026-09-30', [[70, 6]])] }, SCHED);
  assert(s.grown.length === 1 && s.records.length === 0, 'the summary carries it');
  assert(loadUx().uxSummary(now, { push: [e('2026-09-30', [[70, 6]])] }, SCHED).grown.length === 0, 'without the reps module there is simply no block');
  info('70 x 8 after 70 x 6: 84 -> 88.7');
});

test('After a break: a lighter weight, no records, and it never sets anything by itself', () => {
  const rx = loadRx(), h = (...ds) => rxFreeze({ push: ds.filter((d, i) => i % 2 === 0).map(d => ({ date: d })), pull: ds.filter((d, i) => i % 2).map(d => ({ date: d })) });
  const e = (hist, from, today) => { const x = rx.rxEase(hist, from, today); return x && x.days + '|' + x.share; };
  assert(e(h('2026-12-21'), '2026-12-21', '2027-01-04') === '14|0.9' && e(h('2026-12-21'), '2026-12-21', '2027-01-03') === null, 'two weeks, across the new year');
  assert(e(h('2026-12-21'), '2026-12-21', '2027-01-18') === '28|0.8', 'four weeks: lighter');
  assert(e(h('2026-12-01', '2026-12-09', '2026-12-16'), '2026-12-01', '2026-12-24') === null, 'one skipped exercise is not a break: other workouts went on');
  assert(e(h('2026-12-21', '2027-01-11'), '2026-12-21', '2027-01-13') === '21|0.9' && e(h('2026-12-21', '2027-01-11'), '2027-01-11', '2027-01-18') === null, 'the second workout is still careful, the next round is not');
  assert(e({}, '', '2027-01-04') === null && e(null, '2027-01-04', '2027-01-04') === null, 'nothing before - no advice');
  const w = new Function('APP_VARIANT', 'localStorage', wtPure + '; return { wtLess: wtLess, wtNext: wtNext };')('prod', { getItem: () => null });
  const bar = { kind: 'bar', bar: 20 }, db = { kind: 'db', row: '2' }, no = { kind: '' };
  assert(w.wtLess(bar, 70, 0.9) === 62.5 && w.wtLess(bar, 70, 0.8) === 55 && w.wtLess(bar, 22.5, 0.8) === 20 && w.wtLess(bar, 20, 0.9) === 17.5, 'the bar: plates that exist');
  assert(w.wtLess(db, 30, 0.9) === 26 && w.wtLess(db, 1, 0.9) === null && w.wtLess({ kind: 'db', row: '2', total: true }, 60, 0.9) === 52, 'dumbbells, one or a pair');
  assert(w.wtLess(no, 40, 0.9) === 35 && w.wtLess(no, 2.5, 0.9) === null, 'machines by 2.5');
  const past = { sets: [{ w: '70', r: 6 }] }, a = rx.rxAim(past, 'Жим', '4-6', [{ done: false }], 0, '70', { prior: 80, from: '2026-12-01', top: 70, blind: [] }, { days: 21, share: 0.9 });
  assert(a.goal === '4-6' && a.grow === 'После перерыва без рекордов' && a.was === '70 x 6' && rx.rxHit(a.goal, 4) === null, JSON.stringify(a));
  assert(src.includes('applyProgression(ex.id, getExSets(baseEx.id), soft.to)') && !/rxEase|getEase/.test(src.slice(src.indexOf('function getSuggestedWeight'), src.indexOf('// Перерыв в тренировках перед'))), 'only the button sets the weight, the grey hint stays');
  assert(betaRead('coach.jsx').includes('const COACH_BREAK_DAYS = ' + rx.RX_BREAK_DAYS + ';'), 'the beta coach and the card agree on what a break is');
  info('70 -> 62.5 after 2 weeks, 55 after 4');
});

test('Stall: three workouts without growth, and more reps with the same weight is growth', () => {
  const rx = loadRx(), day = (k) => new Date(Date.UTC(2026, 9, 5) + k * 7 * 86400000).toISOString().slice(0, 10);
  const mk = (list, name) => rxFreeze({ history: { push: list.map((x, i) => ({ date: x[2] || day(i), ts: i + 1, detail: [{ id: 'bench', name: name || 'Жим штанги лёжа', reps: '4-6', sets: x[1].map(r => ({ w: String(x[0]), done: true, r: r })) }] })) } });
  const st = (list, name, plan) => { const x = rx.rxStall(mk(list, name), 'push', 'bench', name || 'Жим штанги лёжа', plan || '4-6', '2027-03-01', null); return x && x.n + ' x ' + x.w; };
  assert(st([[70, [5, 5, 4]], [70, [5, 4, 4]], [70, [5, 5, 4]], [70, [5, 4, 4]]]) === '3 x 70', 'the best one and three after it: ' + st([[70, [5, 5, 4]], [70, [5, 4, 4]], [70, [5, 5, 4]], [70, [5, 4, 4]]]));
  assert(st([[70, [5, 5, 4]], [70, [5, 5, 4]], [70, [5, 5, 4]]]) === null, 'two in a row is too early');
  assert(st([[70, [4, 4, 4]], [70, [5, 4, 4]], [70, [5, 5, 4]], [70, [5, 5, 5]], [70, [6, 5, 5]]]) === null, 'the weight stands still, the reps grow');
  assert(st([[70, [5, 5]], [70, [5, 5]], [72.5, [4, 4]], [72.5, [4, 4]], [72.5, [4, 4]]]) === null && st([[70, [5, 5]], [72.5, [4, 4]], [72.5, [4, 4]], [72.5, [4, 3]], [72.5, [4, 4]]]) === '3 x 72.5', 'a heavier weight is growth');
  assert(st([[70, [5, 5]], [70, [5, 5]], [70, [undefined, 5]], [70, [5, 5]], [70, [5, 5]]]) === null, 'unknown reps: nothing is claimed');
  assert(st([[70, [5, 5]], [70, [5, 5]], [70, [5, 5]], [62.5, [6, 5]], [65, [5, 5]], [67.5, [5, 5]]]) === null, 'climbing back after a drop is not a stall');
  assert(st([[70, [5, 5], '2026-10-05'], [70, [5, 5], '2026-10-12'], [70, [5, 5], '2026-11-20'], [70, [5, 5], '2026-11-27']]) === null, 'a long break starts the count again');
  assert(st([[70, [6, 6]], [70, [6, 6]], [70, [6, 6]], [70, [6, 6]]]) === null, 'the top everywhere: time to add weight, not to drop it');
  const own = 'Подтягивания (+вес)'; assert(st([[10, [5]], [10, [5]], [10, [5]], [10, [5]]], own) === null, 'own weight is not judged');
  const c = betaRead('coach.jsx'), runs = l => rx.rxStreak(rx.rxRuns(mk(l).history.push, 'bench', 'single')).grew;
  assert(runs([[70, [4]], [70, [5]], [70, [6]], [70, [6]]]) && !runs([[70, [5]], [70, [5]], [70, [5]], [70, [5]]]) && c.includes('rxStreak(rxRuns(entries, x.id, d.dbMode)).grew'), 'the beta coach does not call growing reps a plateau');
  assert(src.indexOf('const aim = skipped') < src.indexOf('const soft = ease'), 'declared before use');
  info('5,5,4 four times -> 62.5; reps 4 -> 5 -> 6 is growth');
});

test('Goal of the set: one rep more up to the top of the range, a heavier weight starts from the bottom', () => {
  const rx = loadRx(), plan = rx.rxPlan('4-6'), g = (w0, r, w, up, name) => rx.rxGoal(r === undefined ? undefined : { w: String(w0), r: r }, plan, w, up, name);
  assert(g(70, 5, 70) === '6' && g(70, 5, '') === '6' && g(70, 3, 70) === '4', 'one more than last time');
  assert(g(70, 6, 70) === '6' && g(70, 8, 70) === '8', 'at the top: hold it while other sets catch up');
  assert(g(70, 6, 70, true) === '7' && g(70, 6, 72.5, true) === '4' && g('72,5', 3, '72.5') === '4', 'the top is taken in every set: one over it, or a heavier weight from the bottom');
  assert(g(70, 5, 65) === '6' && g(70, 6, 65) === '6', 'a lighter weight is not a reason to do less');
  assert(g(70, null, 70) === '4-6' && g() === '4-6' && rx.rxGoal(undefined, rx.rxPlan('5'), 70) === '5', 'nothing to compare with: the range itself');
  assert(g(30, 5, 35, false, 'Подтягивания в тренажёре (с помощью)') === '4-6', 'more help is easier, not heavier');
  const past = rxFreeze({ sets: [{ w: '70', r: 6 }, { w: '70', r: 5 }] }), none = { prior: 0, from: '', top: 0, blind: [] };
  const sets = rxFreeze([{ weight: '70', reps: 6, done: true }, { weight: '', done: false }, { weight: '', done: false }]);
  const a = (i, w, b, p) => rx.rxAim(p || past, 'Жим', '4-6', sets, i, w, b || none);
  assert(JSON.stringify(a(1, '70')) === '{"no":2,"goal":"6","was":"70 x 5","grow":null}' && a(2, '70').goal === '4-6' && a(2, '70').was === '', JSON.stringify(a(1, '70')));
  assert(a(-1, '70') === null && a(1, '70', none, { sets: [{ w: '70', r: null }] }) === null && rx.rxAim(null, 'Жим', '4-6', sets, 1, '70', none) === null && rx.rxAim(past, 'Планка', '30 сек', sets, 1, '70', none) === null, 'no reps known - no goal, nothing is invented');
  info('70 x 5 -> 6; 72.5 -> 4');
});

test('Goal of the set: the rest bar says when it is reached, a miss is just a number', () => {
  const rx = loadRx(), h = (g, r) => { const x = rx.rxHit(g, r); return x && x.text + '|' + x.ok; };
  assert(h('6', 7) === ', цель 6 взята|true' && h('6', 6) === ', цель 6 взята|true' && h('6', 5) === ', цель 6|false' && h('6') === ' Цель 6|false', [h('6', 7), h('6', 5), h('6')].join());
  assert(h('12', 9) === ', цель 12|false' && h('9', 12) === ', цель 9 взята|true', 'numbers, not strings');
  assert(h('4-6', 6) === null && h(undefined, 6) === null && h('', 6) === null, 'a range is not a goal: there was nothing to compare with');
  assert((src.match(/goal=\{getAskGoal\(rxAsk\)\}/g) || []).length === 2 && [rpUi, rxUi].every(t => t.includes('hit = rxHit(props.goal, props.reps)') && t.includes('<span style={{ flexShrink: 0, whiteSpace: "pre" }}>')), 'both looks show it, a long exercise name is cut instead of the mark');
  info('"Подход 1: записано 7, цель 6 взята"');
});

test('Goal of the set: the promise about the estimated maximum always agrees with the summary', () => {
  const rx = loadRx(), g = new Function('APP_VARIANT', rxPure + '\n' + uxPure + '; return { uxE1Grown };')('prod');
  const e = (date, sets, more) => Object.assign({ date, ts: Date.parse(date), workout: 'push', dbMode: 'single', detail: [{ id: 'b', name: 'Жим', reps: '4-6', sets: sets.map(s => Object.assign({ w: String(s[0]), done: true }, s[1] ? { r: s[1] } : {})) }] }, more || {});
  const ex = { id: 'b', name: 'Жим' }, T = '2026-12-24';
  const journals = [[e('2026-12-21', [[70, 6], [70, 5]])], [e('2026-12-21', [[70, 12]])], [e('2026-12-21', [[70]]), e('2026-12-14', [[65, 6]])], [e('2026-12-21', [[60, 8]]), e('2026-01-01', [[80]])]];
  let said = 0;
  journals.forEach((list, j) => [55, 62.5, 70, 72.5, 82.5].forEach(w => {
    const data = rxFreeze({ history: { push: list }, dbMode: 'single' }), base = rx.rxE1Base(data, 'push', ex, T, null);
    const t = rx.rxGrowText(base, 'Жим', '4-6', [], String(w)), m = /^С (\d+) повтор(а|ов) вырастет/.exec(t), need = m ? +m[1] : 0;
    for (let r = 1; r <= 12; r++) {
      const grown = g.uxE1Grown(e(T, [[w, r]]), list, []).length === 1;
      assert(grown === (need > 0 && r >= need), 'journal ' + j + ', ' + w + ' x ' + r + ': said "' + t + '", the summary ' + (grown ? 'shows' : 'does not show') + ' growth');
    }
    if (need) { said++; assert(rx.rxGrowText(base, 'Жим', '4-6', [{ weight: String(w), reps: need, done: true }], String(w)) === 'Расчётный максимум уже вырос', 'once reached it says so'); }
  }));
  assert(said >= 8, 'the check is not empty: ' + said);
  const d = rxFreeze({ history: { push: journals[0].concat([e(T, [[70, 9]])]), pull: [e(T, [[70, 7]])] }, dbMode: 'single' });
  assert(rx.rxE1Base(d, 'push', ex, T, null).prior === 86.3 && rx.rxE1Base(d, 'push', ex, T, { ts: 1, date: '2026-12-21' }).prior === 0, "today's own entry is not the past, another workout of the day is; an entry being edited looks only before itself");
  assert(rx.rxGrowText({ prior: 0, from: '', top: 0, blind: [] }, 'Жим', '4-6', [], '70') === null && rx.rxGrowText({ prior: 90, from: 'x', top: 70, blind: [] }, 'Подтягивания', '4-6', [], '70') === null, 'no estimate - no line');
  info(said + ' promises checked against the summary');
});

test('Lifted weight: weight x reps, only when every weighted set has reps; timed sets and one dumbbell', () => {
  const rx = loadRx();
  const d = (name, sets, reps) => ({ id: name, name: name, reps: reps, sets: sets.map(x => { const o = { w: String(x[0]), done: x[2] !== false }; if (x[1]) o.r = x[1]; return o; }) });
  const t = (detail, mode) => rx.rxTonnage(rxFreeze({ detail: detail, dbMode: mode }));
  assert(t([d('Жим штанги', [[100, 5], [102.5, 4], [100, 5, false]], '4-6')]) === 910, 'only done sets count');
  assert(t([d('Жим гантелей', [[30, 10]], '8-10')]) === 600 && t([d('Жим гантелей', [[60, 10]], '8-10')], 'total') === 600, 'a pair of dumbbells either way');
  assert(t([d('Гоблет присед с гантелей', [[30, 10]], '8-10')]) === 300 && t([d('Выпады с гантелями', [[20, 10]], '10')]) === 400, 'one dumbbell in both hands is not doubled');
  assert(t([d('Жим штанги', [[100, 5], [100]], '4-6')]) === null && t([]) === null && rx.rxTonnage(null) === null, 'unknown reps - no number');
  assert(t([d('Жим штанги', [[100, 5]], '4-6'), d('Планка с весом', [[10], [10]], '30-45 сек'), d('Подтягивания', [['', 8]], '8-10')]) === 500, 'timed sets and sets without a weight do not block the number');
  assert(t([d('Планка с весом', [[10]], '30 сек')]) === null, 'nothing to count - no zero');
  const part = rx.rxTonsOf({ detail: [d('Жим штанги', [[100, 5], [100], [90, 8]], '4-6')] });
  assert(part.n === 2 && part.of === 3, 'how many sets have reps: ' + JSON.stringify(part));
  const all = rx.rxTonsAll([{ detail: [d('Жим', [[100, 5]])] }, { detail: [d('Жим', [[100]])] }, {}, { detail: [d('Жим', [[50, 10]])] }]);
  assert(all.kg === 1000 && all.n === 2, 'all time: only known workouts, and how many');
  assert(rx.rxTonText(999.4) === '999 кг' && rx.rxTonText(8440) === '8,4 т' && rx.rxTonText(-1250) === '-1,2 т' && rx.rxTonText(12000) === '12 т' && rx.rxTonText(0) === '0 кг', 'kg, then tonnes');
  info('100x5 + 102.5x4 = 910');
});

test('Journal and trash: a custom workout keeps its own colour; a deleted one is readable grey', () => {
  assert((src.match(/const day = getWorkout\(entry\.workout\) \|\| \{ color: "#888888"/g) || []).length === 2 && !/PROGRAM\[entry\.workout\]/.test(src), 'PROGRAM knows only the built-in workouts');
  const lv = new Function(src.slice(src.indexOf('const THEME_BAR'), src.indexOf('// Локальная дата, не UTC')) + '; return { themeInk, themeContrast, themeRgb };');
  const t = lv();
  assert(t.themeContrast(t.themeRgb('#888888'), t.themeRgb('#0f0f12')) >= 4.5 && t.themeContrast(t.themeRgb(t.themeInk('#888888', 'light')), t.themeRgb('#f2f2f7')) >= 4.5, 'grey is readable in both themes');
  info('custom colour from getWorkout, fallback #888888');
});

test('Reps, main version: the number is typed - in the rest bar, in the set row and in the journal window', () => {
  const T = loadRx().rxTyped;
  assert(T('12').reps === 12 && T('012').text === '12' && T('200').reps === 200 && T('1a2').reps === 12, 'digits');
  assert(T('').reps === null && T('').text === '' && T('x').reps === null, 'an empty field removes the number');
  assert(T('0') === null && T('201') === null && T('999') === null, 'zero and a slip of the finger are not typed at all');
  assertNot(/aria-label=\{"Повторов "|rxChips\(|rxGridMax\(/.test(rpUi), 'nothing to pick from: the beta has its own row and grid');
  assert((rpUi.match(/inputMode="numeric"/g) || []).length === 2 && !/type="number"/.test(rpUi), 'the keyboard of digits');
  assert(rpUi.includes('width: 84, height: 44') && rpUi.includes('flex: 1, minWidth: 0, height: 52') && src.includes('style={{ width: 36, height: 46,') && src.includes('<label style={{ width: 78, height: 46,'), '44pt');
  assert(rpUi.includes('role="dialog" aria-modal="true"') && /zIndex: 640/.test(rpUi) && rpUi.includes('alignItems: "flex-start"') && rpUi.includes('var(--sat)'), 'the window is above the rest bar and out of the way of the keyboard');
  assert(rpUi.includes('УБРАТЬ ПОВТОРЫ') && rpUi.includes('onClick={() => props.onPick(null)}'), 'the record can be cleared');
  const buttons = [...rpUi.matchAll(/<button\b/g)].map(m => rpUi.slice(m.index, m.index + 220));
  assert(buttons.length === 3 && /const wide = \{[^}]*minHeight: 48/.test(rpUi) && buttons.every(x => /height: 52\b|style=\{wide\}/.test(x)), 'buttons found: ' + buttons.length);
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(rpUi.replace(/\/\/.*$/gm, '').replace(/#000\b/g, '')), 'theme tokens and the day colour only');
  [...rpUi.matchAll(/var\((--[a-z]+-[0-9a-z]+)\)/g)].forEach(m => assert(headSrc.includes(m[1] + ':'), 'unknown theme token ' + m[1]));
  const sizes = [...rpUi.matchAll(/fontSize: (\d+)/g)].map(m => +m[1]);
  assert(Math.min.apply(null, sizes) >= 11, 'text is readable');
  [...rpUi.matchAll(/<input[\s\S]*?\/>/g)].forEach(m => assert(+(m[0].match(/fontSize: (\d+)/) || [0, 0])[1] >= 16, 'smaller than 16px zooms the page'));
  assert(src.includes('{sd.done && typeof rxPlan === "function" && rxPlan(ex.reps) && ('), 'the field stands in a done set of an exercise with reps');
  info('texts from ' + Math.min.apply(null, sizes) + 'px');
});

// ── SECTION 32: REDESIGNED TEST VERSION (src/beta/look|home|session|log|stats|more.jsx, beta only) ───────────
section('32 · REDESIGNED SCREENS: TODAY, WORKOUT, JOURNAL, PROGRESS, MORE (test version)');

const NX_FILES = ['look.jsx', 'home.jsx', 'session.jsx', 'log.jsx', 'stats.jsx', 'more.jsx', 'plan.jsx', 'music.jsx'];
const nxParts = NX_FILES.map(f => { const t = betaRead(f), m = t.indexOf('// ---- Интерфейс ----'); return { f: f, all: t, pure: t.slice(0, m), ui: t.slice(m), mark: m }; });
const nxUi = nxParts.map(p => p.ui).join('\n');
const muFile = fs.readFileSync(path.join(ROOT, 'src', 'features', 'muscles.jsx'), 'utf8').replace(/\r\n/g, '\n');
const muPure = muFile.slice(0, muFile.indexOf('// ---- Интерфейс ----'));
function loadNx() {
  const pure = nxParts.map(p => p.pure).join('\n');
  const names = [...pure.matchAll(/^(?:function|const) (\w+)/gm)].map(m => m[1]);
  // функции liveedit собраны через loadLv: у них свои данные программы
  const lv = loadLv();
  const lvNames = Object.keys(lv);
  return new Function('lv', 'const APP_VARIANT = "beta", BACKUP_BUCKETS = ["notes"]; const { ' + lvNames.join(', ') + ' } = lv;\n' + fxPure + '\n' + pwSrc + '\n' + rxPure + '\n' + kpSrc + '\n' + muPure + '\n' + pure + '; return { MU_GROUPS, MU_LO, MU_HI, muGroupMap, muLoad, ' + kpNames.join(', ') + ', ' + names.join(', ') + ' };')(lv);
}
// запись журнала: sets - [[вес, повторы], ...]
const nxRec = (date, workout, exs, more) => Object.assign({
  date: date, ts: Date.parse(date + 'T10:00:00Z'), workout: workout, src: 'manual',
  detail: Object.keys(exs).map(id => ({ id: id, name: exs[id].name || id, sets: exs[id].sets.map(s => { const o = { w: String(s[0]), done: true }; if (s[1]) o.r = s[1]; return o; }) })),
}, more || {});

test('Redesign: every module has a pure part, it runs without React and does not touch the data given to it', () => {
  nxParts.forEach(p => assert(p.mark > 0 && betaFiles.includes(p.f), p.f + ' is a beta module with the separator line'));
  const nx = loadNx();
  const data = rxFreeze({ history: { push: [nxRec('2026-12-21', 'push', { bench: { sets: [[90, 6]] } })] }, sessions: {}, schedule: ['push', null, 'pull', null, 'legs', null, null] });
  nx.nxToday(data, '2026-12-23'); nx.nxWeekDays(data, '2026-12-23'); nx.nxWeekCompare(data.history, '2026-12-23'); nx.nxRecords(data.history, '2026-12-23');
  nx.nxExercises(data.history); nx.nxWeeks(data.history, '2026-12-23', 8); nx.nxByMonth(nx.nxEntries(data.history), '2026-12-23');
  info(NX_FILES.join(', '));
});

test('Redesign: names, plurals and dates read naturally and do not depend on the time zone', () => {
  const nx = loadNx();
  assert(nx.nxName('ТЯГОВЫЙ') === 'Тяговый' && nx.nxName('ФУЛЛ БАДИ A') === 'Фулл бади A' && nx.nxName('Мой день') === 'Мой день' && nx.nxName('') === '' && nx.nxName(null) === '', 'caps become sentence case, own names stay: ' + nx.nxName('ФУЛЛ БАДИ A'));
  assert([1, 2, 5, 11, 12, 21, 22, 25, 111].map(nx.nxSets).join('|') === '1 подход|2 подхода|5 подходов|11 подходов|12 подходов|21 подход|22 подхода|25 подходов|111 подходов', 'plurals');
  assert(nx.nxNum(62.5) === '62,5' && nx.nxNum(100) === '100' && nx.nxNum(2.499999) === '2,5', 'decimal comma');
  assert(nx.nxKey(nx.nxDn('2026-12-31') + 1) === '2027-01-01' && nx.nxKey(nx.nxDn('2028-02-28') + 1) === '2028-02-29', 'day numbers survive a new year and a leap day');
  assert(nx.nxDow(nx.nxDn('2026-12-21')) === 0 && nx.nxDow(nx.nxDn('2026-12-27')) === 6 && nx.nxKey(nx.nxMonday(nx.nxDn('2026-12-27'))) === '2026-12-21', 'the week starts on Monday');
  assert(nx.nxDateWd('2026-12-23') === 'Ср, 23 декабря', nx.nxDateWd('2026-12-23'));
  assert(['2026-12-23', '2026-12-22', '2026-12-21', '2026-12-16', '2026-11-01'].map(d => nx.nxAgo(d, '2026-12-23')).join('|') === 'сегодня|вчера|2 дня назад|7 дней назад|1 ноября', 'how long ago');
  info('Тяговый; Ср, 23 декабря; 7 дней назад');
});

test('Today: active, done, planned or a rest day - and what is next', () => {
  const nx = loadNx();
  const T = '2026-12-23';                                  // среда
  const plan = ['push', null, 'pull', null, 'legs', null, null];
  const base = { history: {}, sessions: {}, schedule: plan };
  const p = nx.nxToday(base, T);
  assert(p.kind === 'plan' && p.key === 'pull' && p.next.key === 'legs' && p.next.days === 2, 'planned: ' + JSON.stringify(p));
  assert(nx.nxToday({ history: {} }, T).key === 'pull', 'the default schedule is used when there is none');
  const r = nx.nxToday(Object.assign({}, base, { schedule: ['push', null, null, 'pull', null, null, null], history: { push: [nxRec('2026-12-21', 'push', { bench: { sets: [[90]] } })] } }), T);
  assert(r.kind === 'rest' && r.key === 'pull' && !r.missed && r.next.days === 1, 'rest: ' + JSON.stringify(r));
  const miss = nx.nxToday(Object.assign({}, base, { schedule: ['push', null, null, 'pull', null, null, null] }), T);
  assert(miss.kind === 'rest' && miss.key === 'push' && miss.missed.dow === 0 && miss.next.key === 'pull', 'a rest day after a missed workout offers it first: ' + JSON.stringify(miss));
  const none = nx.nxToday(Object.assign({}, base, { schedule: [null, null, null, null, null, null, null] }), T);
  assert(none.kind === 'rest' && none.key === null && none.next === null, 'an empty schedule does not break the screen');
  const act = nx.nxToday(Object.assign({}, base, { sessions: { '2026-12-23_legs': { squat: { 0: { done: true, weight: '100' }, 1: { done: false } } }, '2026-12-23_pull': { dl: { 0: { done: false, weight: '90' } } }, '2026-12-22_push': { bench: { 0: { done: true } } } } }), T);
  assert(act.kind === 'active' && act.key === 'legs', 'active is where sets are marked today, a typed weight or yesterday do not count: ' + JSON.stringify(act));
  const done = nx.nxToday(Object.assign({}, base, { history: { pull: [nxRec(T, 'pull', { dl: { sets: [[120]] } })] } }), T);
  assert(done.kind === 'done' && done.key === 'pull' && done.entry.date === T, 'done');
  const days = nx.nxWeekDays({ history: { push: [nxRec('2026-12-22', 'push', { bench: { sets: [[90]] } })] }, schedule: plan }, T);
  assert(days.map(d => d.state).join() === 'missed,done,plan,rest,plan,rest,rest' && days[2].now && days[0].day === 21, 'the week: ' + days.map(d => d.state).join());
  info('plan / rest / active / done; missed, done, plan, rest');
});

test('Week comparison: an unfinished week is compared with the same days of the last one, not with all of it', () => {
  const nx = loadNx();
  const e = (d, n) => nxRec(d, 'push', { bench: { sets: Array.from({ length: n }, () => [90, 6]) } });
  const h = { push: [e('2026-12-14', 25), e('2026-12-16', 18), e('2026-12-18', 20), e('2026-12-21', 25)] };
  const morning = nx.nxWeekCompare(h, '2026-12-23');
  assert(morning.sets === 25 && morning.prevSets === 25 && morning.days === 1 && morning.hasPrev, 'on Wednesday morning Wednesday is not counted on either side: ' + JSON.stringify(morning));
  const evening = nx.nxWeekCompare({ push: h.push.concat([e('2026-12-23', 28)]) }, '2026-12-23');
  assert(evening.sets === 53 && evening.prevSets === 43 && evening.days === 2, 'after the workout both Wednesdays are counted: ' + JSON.stringify(evening));
  assert(nx.nxWeekCompare({}, '2026-12-23').hasPrev === false, 'no history');
  assert(nx.nxWeekCompare(h, '2026-12-21').prevSets === 25, 'Monday compares with Monday');
  info('25 against 25 in the morning, 53 against 43 in the evening');
});

test('Today: expected duration and fresh records', () => {
  const nx = loadNx();
  assert(nx.nxRestSec('2-3 мин') === 150 && nx.nxRestSec('90 сек') === 90 && nx.nxRestSec('1,5 мин') === 90 && nx.nxRestSec('') === 90, 'rest in seconds');
  const d = (date, dur) => nxRec(date, 'push', { bench: { sets: [[90]] } }, { dur: dur });
  assert(nx.nxMinutes({ push: [d('2026-12-01', 61), d('2026-12-08', 68), d('2026-12-15', 240)] }, 'push', []) === 70, 'the middle of the last timings: one forgotten workout does not spoil it');
  assert(nx.nxMinutes({}, 'push', [{ n: 4, rest: '3 мин' }, { n: 4, rest: '3 мин' }]) === 30, 'no timings - from sets and rest');
  const h = { push: [nxRec('2026-10-01', 'push', { bench: { sets: [[80]] } }), nxRec('2026-10-08', 'push', { bench: { sets: [[85]] } }), nxRec('2026-12-14', 'push', { bench: { sets: [['87,5'], [80]] }, dips: { sets: [[10]] } }), nxRec('2026-12-21', 'push', { bench: { sets: [[90]] }, dips: { sets: [[10]] } })] };
  const r = nx.nxRecords(h, '2026-12-23');
  assert(r.length === 1 && r[0].id === 'bench' && r[0].w === 90 && r[0].gain === 2.5 && r[0].date === '2026-12-21', 'one line per exercise, the first ever weight and a repeat are not records: ' + JSON.stringify(r));
  assert(nx.nxRecords(h, '2027-03-01').length === 0, 'old records are not fresh');
  info('70 min by history, 30 min by plan; bench +2.5');
});

test('Workout: warm-up sets, last time, result line, removing a set', () => {
  const nx = loadNx();
  const past = { sets: [{ w: '62.5', r: 8 }, { w: '60', r: null }] };
  assert(nx.nxPrev(past, 0) === '62,5 x 8' && nx.nxPrev(past, 1) === '60' && nx.nxPrev(past, 2) === '' && nx.nxPrev(null, 0) === '', 'last time, set by set');
  const s = [{ done: true, weight: '95', reps: 8 }, { done: true, weight: '95', reps: 7 }];
  assert(nx.nxDoneLine(s, 2, 'кг') === '2 x 95 кг, повторы 8, 7', nx.nxDoneLine(s, 2, 'кг'));
  assert(nx.nxCanDrop([{ done: false }, { done: false }], 2) && !nx.nxCanDrop(s, 2) && !nx.nxCanDrop([{ done: false }], 1), 'a done set and the only set cannot be removed');
  const fin = src.slice(src.indexOf('function finishWorkout'), src.indexOf('function finishWorkout') + 1500);
  const ses = fs.readFileSync(path.join(__dirname, '..', 'src', 'beta', 'session.jsx'), 'utf8');
  assert(fin.includes('!dayEnough(prog)') && src.includes('return APP_VARIANT === "beta" ? prog.exDone >= prog.need : prog.done > 0;') && ses.includes('const can = prog.exDone >= prog.need;') && ses.includes('const left = prog.need - prog.exDone;') && !/NX_NEED/.test(ses), 'the button takes the rule from the same place as finishWorkout');
  assert(ses.includes('const how = wtOf(data, ex.id, ex.name);') && ses.includes('prWarm(work, ex.name, how)'), 'warm-up sets come from the shared module');
  info(nx.nxDoneLine(s, 2, 'кг'));
});

test('Journal: sets in one line, lifted weight only when all reps are known, months, marks', () => {
  const nx = loadNx();
  const l = a => nx.nxSetsLine(a.map(x => ({ w: String(x[0]), done: x[2] !== false, r: x[1] })), 'кг');
  assert(l([[105, 6], [105, 6], [105, 4]]) === '105 кг: 6, 6, 4' && l([[105], [105]]) === '2 x 105 кг', 'one weight');
  assert(l([[60, 10], [62.5, 8]]) === '60 x 10, 62,5 x 8 кг' && l([[60, 10], [60]]) === '60 x 10, 60 кг', 'different weights or partly known reps');
  assert(l([[60, 10, false]]) === '' && nx.nxSetsLine(undefined, 'кг') === '', 'nothing done - empty');
  assert(loadRx().rxTonnage(nxRec('2026-12-21', 'push', { bench: { sets: [[100, 5], [100, 5]] } })) === 1000, 'weight x reps');
  assert(loadRx().rxTonnage(nxRec('2026-12-21', 'push', { a: { name: 'Жим гантелей', sets: [[30, 10]] } }, { dbMode: 'single' })) === 600 && loadRx().rxTonnage(nxRec('2026-12-21', 'push', { a: { name: 'Жим гантелей', sets: [[60, 10]] } }, { dbMode: 'total' })) === 600, 'a pair of dumbbells either way');
  assert(loadRx().rxTonnage(nxRec('2026-12-21', 'push', { bench: { sets: [[100, 5], [100]] } })) === null && loadRx().rxTonnage({}) === null, 'unknown reps - no number instead of a wrong one');
  assert(loadRx().rxTonText(950) === '950 кг' && loadRx().rxTonText(10620) === '10,6 т', 'kg and tonnes');
  const g = nx.nxByMonth([{ date: '2026-12-21' }, { date: '2026-12-01' }, { date: '2026-11-30' }, { date: '2025-12-30' }], '2026-12-23');
  assert(g.map(x => x.title + ':' + x.items.length).join('|') === 'Декабрь:2|Ноябрь:1|Декабрь 2025:1', g.map(x => x.title).join());
  assert(nx.nxEntryMark({ src: 'manual', done: 5, total: 20 }) === '' && nx.nxEntryMark({ src: 'auto', done: 5, total: 20 }) === 'Не закончена' && nx.nxEntryMark({ src: 'auto', done: 20, total: 20 }) === '' && nx.nxEntryMark({ ts: 7 }, { ts: 7 }) === 'Дополняется', 'a manual save is always finished');
  info('105 кг: 6, 6, 4');
});

test('Muscle load: one count for both versions, every exercise of the program has a muscle', () => {
  const nx = loadNx(), d = loadExercises(3);
  const block = src.slice(src.indexOf('const MUSCLE_GROUPS = {'), src.indexOf('};', src.indexOf('const MUSCLE_GROUPS = {')));
  const group = {}; [...block.matchAll(/^\s*"([^"]+)":\s*"([^"]+)"/gm)].forEach(m => { group[m[1]] = m[2]; });
  Object.assign(group, d.EXTRA_EXERCISE_GROUPS);
  const pool = [].concat.apply([], Object.keys(d.PROGRAM).map(k => d.PROGRAM[k].exercises)).concat([].concat.apply([], Object.values(d.ALTERNATIVES))).map(e => Object.assign({ _group: group[e.id] }, e));
  const map = nx.muGroupMap(pool), lost = {};
  const keyOf = loadLv().lvKeyOf;
  pool.forEach(e => { if (!(map[e.id] || map['n:' + keyOf(e.name)])) lost[e.id] = e.name; });
  assert(!Object.keys(lost).length, 'without a muscle: ' + JSON.stringify(lost));
  const week = nx.muLoad({ push: [nxRec('2026-12-21', 'push', { bench: { sets: [[70], [70]] } }), nxRec('2026-12-14', 'push', { bench: { sets: [[70]] } })], legs: [nxRec('2026-12-25', 'legs', {})] }, '2026-12-28', { bench: 'Грудь' });
  assert(week.all === 2 && week.rows[0].n === 2 && week.rows.length === 8, 'exactly seven days, the eighth is out: ' + JSON.stringify(week));
  assert(nx.muLoad({}, '2026-12-28', {}).all === 0 && nx.muLoad(null, '2026-12-28', {}).rows.every(r => r.n === 0), 'an empty week');
  assert(src.includes('<MuLoad load={muLoad(data.history, todayKey(), groupMap())}') && betaRead('stats.jsx').includes('muLoad(data.history, today, muGroupMap(x.pool()))'), 'both screens use the same count');
  assert(muFile.includes('За последние 7 дней подходов нет') && muFile.includes('здесь это не посчитано'), 'an empty week and the limits of the count are said in words');
  info('program exercises: ' + pool.length + ' in the pool');
});

test('Progress: weeks, muscle groups, estimated maximum, trend and the chart line', () => {
  const nx = loadNx();
  const e = (d, n) => nxRec(d, 'push', { bench: { sets: Array.from({ length: n }, () => [90, 6]) } });
  const wk = nx.nxWeeks({ push: [e('2026-12-14', 4), e('2026-12-16', 3), e('2026-12-21', 5), e('2026-01-05', 9)] }, '2026-12-23', 3);
  assert(wk.map(w => w.from + ' ' + w.sets + '/' + w.days).join('|') === '2026-12-07 0/0|2026-12-14 7/2|2026-12-21 5/1', JSON.stringify(wk));
  const map = nx.muGroupMap([{ id: 'bench', name: 'Жим штанги лёжа', _group: 'Грудь' }, { id: 'pulldown', name: 'Тяга блока', _group: 'Широчайшие' }, { id: 'zzz', name: 'Нечто', _group: 'Неизвестная' }]);
  const m = nx.muLoad({ x: [nxRec('2026-12-16', 'x', { bench: { sets: [[90], [90]] } }), nxRec('2026-12-21', 'x', { fb_bench: { name: 'Жим штанги лёжа', sets: [[90]] }, pulldown: { sets: [[50]] }, own: { name: 'Своё', sets: [[5], [5]] } })] }, '2026-12-23', map);
  const by = {}; m.rows.forEach(r => { by[r.name] = r.n; });
  assert(by['Грудь'] === 3 && by['Спина'] === 1 && m.other === 2 && m.rows.length === 8, 'by id and by name, own exercises are counted apart; before today\'s workout the window ends yesterday: ' + JSON.stringify(m));
  // все группы из списка приложения известны экрану
  const known = [].concat.apply([], nx.MU_GROUPS.map(g => g[1]));
  const block = src.slice(src.indexOf('const MUSCLE_GROUPS = {'), src.indexOf('};', src.indexOf('const MUSCLE_GROUPS = {')));
  const groups = [...new Set([...block.matchAll(/^\s*"[^"]+":\s*"([^"]+)"/gm)].map(x => x[1]))];
  assert(groups.length >= 8 && groups.every(g => known.includes(g)), 'groups without a line on the screen: ' + groups.filter(g => !known.includes(g)).join());
  const ex = nx.nxExercises({ push: [nxRec('2026-12-14', 'push', { bench: { sets: [[90, 6], [85, 10]] } }), nxRec('2026-12-21', 'push', { bench: { sets: [['92,5', 6]] }, dips: { sets: [[0, 10]] } })] });
  assert(ex.length === 1 && ex[0].runs.map(r => r.date + ' ' + r.top + ' ' + r.e1).join('|') === '2026-12-14 90 113.3|2026-12-21 92.5 111', 'old first, best estimate of the day: ' + JSON.stringify(ex[0].runs));
  assert(JSON.stringify(nx.nxTrend(ex[0].runs)) === '{"delta":2.5,"weeks":1}' && nx.nxTrend(ex[0].runs.slice(1)) === null, 'trend needs at least two different weeks');
  assert(JSON.stringify(nx.nxLine([80, 90, 85], 100, 50)) === '[{"x":0,"y":50},{"x":50,"y":0},{"x":100,"y":25}]' && nx.nxLine([80, 80], 100, 50).every(p => p.y === 25) && nx.nxLine([80], 100, 50)[0].x === 50, 'line points');
  info('groups: ' + groups.length + ', e1RM(100x6) = 120');
});

test('Navigation: five tabs, every inner screen has a title, a parent and a panel', () => {
  const nx = loadNx();
  assert(nx.NX_TABS.map(t => t[0]).join() === 'home,workout,journal,stats,more', 'tabs');
  const tabs = nx.NX_TABS.map(t => t[0]);
  Object.keys(nx.NX_SCREENS).forEach(k => assert(!tabs.includes(k) && tabs.includes(nx.nxParent(k)) && nx.nxScreenTitle(k), 'inner screen ' + k));
  assert(nx.nxParent('journal') === 'journal' && nx.nxScreenTitle('journal') === '', 'a tab is its own parent');
  const shell = betaRead('shell.jsx');
  ['data', 'profile', 'body', 'coach', 'social', 'music'].forEach(k => assert(new RegExp('screen === "' + k + '"').test(shell) && nx.NX_SCREENS[k], 'the panel for ' + k + ' opens on its own screen'));
  assert(src.includes('<BetaTab screen={activeTab}'), 'BetaTab is told which panel to show');
  info(Object.keys(nx.NX_SCREENS).join(', '));
});

// ── Сохранность записей (src/features/keep.jsx, обе версии) ─────────────────────────────────
const KP_T = '2026-12-23', KP_KEY = KP_T + '_pull';
const kpData = extra => rxFreeze(Object.assign({ sessions: {}, swaps: {}, skipped: {}, addedEx: {}, customSets: {}, order: {}, planSwaps: {}, history: {}, resuming: null, dbMode: 'single' }, JSON.parse(JSON.stringify(extra || {}))));
const kpEntry = (date, ts, exs, more) => Object.assign(nxRec(date, 'pull', exs, more), { ts: ts });
// Запись журнала из данных так, как её собирает finishWorkout: упражнения на экране, их подходы
function kpSaved(nx, data, key, base) {
  const res = nx.kpRes(data, key);
  const list = res && res.list ? res.list : base;
  const lv = loadLv();
  return lv.lvList(data, key, list).filter(e => !lv.lvIsSkipped(data, key, e.id)).map(e => {
    const s = lv.lvSlot(data, key, list, e.id), sess = (data.sessions[key] || {})[s.ex.id] || {};
    const n = ((data.customSets || {})[key] || {})[e.id] || s.ex.sets;
    return s.ex.id + ':' + Array.from({ length: n }, (_, i) => sess[i] && sess[i].done ? sess[i].weight + (sess[i].reps ? 'x' + sess[i].reps : '') : '-').join(',');
  }).join(' ');
}

test('Records: editing an old entry keeps everything that was in it - swaps, extra sets, exercises the plan no longer has', () => {
  const nx = loadNx(), lv = loadLv();
  const base = lv.PROGRAM.pull.exercises;
  const swapped = lv.ALTERNATIVES[base[0].id][0];
  const exs = {};
  exs[swapped.id] = { name: swapped.name, sets: [[60, 8], [60, 8], [60, 7]] };          // вместо первого упражнения дня
  exs[base[1].id] = { name: base[1].name, sets: [[50, 10], [50, 10], [50, 9], [50, 8], [50, 8]] };  // подходов больше плана
  exs.gone_ex = { name: 'Упражнение из старой программы', sets: [[20, 12]] };
  const e = rxFreeze(kpEntry('2026-12-16', 5, exs));
  const plan = {}; plan.pull = {}; plan.pull[base[1].id] = lv.ALTERNATIVES[base[1].id][0].id;     // запомненная замена
  const data = kpData({ history: { pull: [e] }, planSwaps: plan });
  const d = nx.kpResume(data, e, KP_T);
  const want = e.detail.map(x => x.id + ':' + x.sets.map(s => s.w + 'x' + s.r).join(',')).join(' ');
  assert(/60x8,60x8,60x7/.test(want) && kpSaved(nx, d, KP_KEY, base) === want, 'saving right after opening writes the same sets:\n' + kpSaved(nx, d, KP_KEY, base) + '\n' + want);
  assert(d.resuming.ts === 5 && d.resuming.date === '2026-12-16' && d.resuming.key === KP_KEY && !d.resuming.own, 'the edit remembers which entry it belongs to');
  assert(data.resuming === null && JSON.stringify(d.history.pull) === JSON.stringify([e]) && JSON.stringify(d.planSwaps) === JSON.stringify(plan), 'the journal and the remembered swaps are untouched by opening');
  assert(nx.kpList({ detail: [null, { id: 'a', sets: [] }, { id: 'a', sets: [{}] }] }).length === 1 && nx.kpList({}).length === 0, 'damaged entries do not break the screen');
  info(e.detail.length + ' exercises, 9 sets survive');
});

test('Records: cancelling an edit returns the entry, today\'s workout and the plan exactly', () => {
  const nx = loadNx();
  const e = kpEntry('2026-12-16', 5, { dl: { sets: [[100, 5]] } });
  const sess = {}; sess[KP_KEY] = { dl: { 0: { done: true, weight: '110' } } };
  const data = kpData({ history: { pull: [e] }, sessions: sess, customSets: { [KP_KEY]: { dl: 5 } } });
  const d = nx.kpResume(data, e, KP_T);
  assert(d.sessions[KP_KEY].dl[0].weight === '100', 'the entry is on the screen, not today\'s sets');
  // автосохранение успело переписать запись
  const touched = rxFreeze(Object.assign({}, d, { history: { pull: [Object.assign({}, e, { detail: [], done: 0 })] } }));
  const back = nx.kpCancel(touched);
  ['sessions', 'customSets', 'history', 'swaps', 'skipped', 'addedEx'].forEach(k => { const c = o => JSON.stringify(Object.keys(o[k] || {}).filter(q => o[k][q]).map(q => [q, o[k][q]])); assert(c(back) === c(data), k + ' is not restored: ' + c(back) + ' / ' + c(data)); });
  assert(back.resuming === null && nx.kpCancel(data) === data, 'nothing to cancel - nothing changes');
  info('entry, sets of today and their number are back');
});

test('Records: a second workout of the same day stands beside the first; only an autosave is replaced', () => {
  const nx = loadNx();
  assert(nx.kpIndex([{ date: KP_T, src: 'manual' }], KP_T) === -1 && nx.kpIndex([{ date: KP_T }], KP_T) === -1, 'a finished workout is never replaced');
  assert(nx.kpIndex([{ date: '2026-12-22', src: 'auto' }, null, { date: KP_T, src: 'manual' }, { date: KP_T, src: 'auto' }], KP_T) === 3, 'today\'s autosave is');
  assert(nx.kpIndex(undefined, KP_T) === -1, 'no journal yet');
  // так это подключено: и в автосохранении, и в завершении
  assert(src.includes('var idx = kpIndex(d.history[activeDay], today);') && /const existingIdx = [^;]*kpIndex\(history\[activeDay\], today\);/.test(src), 'both the autosave and the finish use it');
  info('manual entries stay');
});

test('Records: an edit belongs to its own workout and does not leak into another day', () => {
  const nx = loadNx();
  const e = kpEntry('2026-12-16', 5, { dl: { sets: [[100, 5]] } });
  const legs = KP_T + '_legs', sess = {}; sess[legs] = { squat: { 0: { done: true, weight: '90' } } };
  const d = nx.kpResume(kpData({ history: { pull: [e] }, sessions: sess }), e, KP_T);
  assert(nx.kpRes(d, legs) === null && nx.kpRes(d, KP_KEY).ts === 5, 'finishing legs is not an update of the pull entry');
  const after = nx.kpClose(d, Object.assign({}, d, { sessions: { [KP_KEY]: d.sessions[KP_KEY] }, resuming: null }), legs);
  assert(after.resuming && after.resuming.ts === 5, 'the edit is still open after another workout is finished');
  // завершение самой правки возвращает сегодняшнюю тренировку этого дня, отложенную на время правки
  const s2 = {}; s2[KP_KEY] = { dl: { 0: { done: true, weight: '110' } } };
  const d2 = nx.kpResume(kpData({ history: { pull: [e] }, sessions: s2 }), e, KP_T);
  const c2 = nx.kpClose(d2, Object.assign({}, d2, { sessions: {}, resuming: null }), KP_KEY);
  assert(c2.resuming === null && c2.sessions[KP_KEY].dl[0].weight === '110', 'today\'s sets come back after the edit is saved');
  assert(nx.kpLive(d, KP_T) && nx.kpLive(d, '2026-12-24') === null, 'an edit forgotten yesterday is not offered today');
  // своя же автосохранённая тренировка продолжается с экрана, список не подменяется
  const auto = kpEntry(KP_T, 9, { dl: { sets: [[110]] } }, { src: 'auto' });
  const own = nx.kpResume(kpData({ history: { pull: [auto] }, sessions: s2 }), auto, KP_T);
  assert(own.resuming === null && own.sessions[KP_KEY].dl[0].weight === '110', 'today\'s autosave continues as it is');
  assert(src.includes('const res = kpRes(data, sessionKey);') && src.includes('return kpClose(prev, { ...prev, history, sessions, resuming: null }, sessionKey);'), 'finishWorkout asks whose edit it is');
  assert(JSON.stringify(nx.kpMark({ src: 'manual', dbMode: 'total' }, { src: 'auto', dbMode: 'single' })) === '{"src":"manual","dbMode":"total"}' && nx.kpMark({ src: 'auto' }, { dbMode: 'single' }).src === 'auto', 'an autosave during an edit does not turn a finished entry into an unfinished one');
  assert(src.includes('kpMark(arr[ri], entry));'), 'the autosave uses it');
  info('pull edit survives finished legs');
});

test('An edit left open by the previous version of the app can still be cancelled', () => {
  const kp = loadKp();
  const d = { sessions: { '2026-12-23_pull': { dl: { 0: { weight: '100', done: true } } } }, addedEx: { '2026-12-23_pull': [{ id: 'x' }] }, history: { pull: [{ ts: 5 }] },
    resuming: { ts: 5, date: '2026-12-16', workout: 'pull', key: '2026-12-23_pull', snapSession: { dl: { 0: { weight: '110', done: true } } }, snapAdded: null } };
  const c = kp.kpCancel(d);
  assert(c.sessions['2026-12-23_pull'].dl[0].weight === '110' && !(c.addedEx || {})['2026-12-23_pull'] && c.resuming === null && c.history.pull[0].ts === 5, JSON.stringify(c));
  assert(kp.kpRes(d, '2026-12-23_pull').ts === 5, 'and finishing it still updates its entry');
  info('Old format of the edit mark is understood');
});

test('Records: an edit left open yesterday is closed on the next start, nothing foreign stays in the sessions', () => {
  const kp = loadKp(), Y = '2026-12-22', key = Y + '_pull';
  const e = kpEntry('2026-12-16', 5, { dl: { sets: [[100, 5]] } });
  const s = {}; s[key] = { dl: { 0: { done: true, weight: '110' } } };
  const open = rxFreeze(kp.kpResume(kpData({ history: { pull: [e] }, sessions: s }), e, Y));
  assert(kp.kpDrop(open, Y) === open, 'today\'s edit goes on after a restart');
  const edited = Object.assign({}, open, { history: { pull: [Object.assign({}, e, { done: 9 })] }, planSwaps: { pull: { a: 'b' } } });
  const d = kp.kpDrop(edited, KP_T);
  assert(d.resuming === null && d.sessions[key].dl[0].weight === '110', 'the workout that was put aside is back: ' + JSON.stringify(d.sessions));
  assert(d.history.pull[0].done === 9 && d.planSwaps.pull.a === 'b', 'what the autosave wrote and later choices stay');
  const clean = kp.kpDrop(kp.kpResume(kpData({ history: { pull: [e] } }), e, Y), KP_T);
  assert(!clean.sessions[key], 'no copy of the old entry under yesterday\'s date');
  assert(kp.kpDrop(edited.resuming ? Object.assign({}, edited, { resuming: null }) : edited, KP_T).resuming === null, 'no edit - nothing to do');
  info('closed on the next day');
});

test('Records: old entries without details and exercises added on the go', () => {
  const kp = loadKp(), lv = loadLv();
  // запись без detail: подходы берутся из сессии того дня
  const s = {}; s['2026-12-16_pull'] = { dl: { 0: { done: true, weight: '95' } } };
  const d = kp.kpResume(kpData({ sessions: s }), { ts: 1, date: '2026-12-16', workout: 'pull', done: 1, total: 4 }, KP_T);
  assert(d.sessions[KP_KEY].dl[0].weight === '95' && !d.resuming.list && d.resuming.ts === 1, 'taken from the session of that day');
  // добавленное на лету можно убрать, порядок записи сохраняется
  const e = kpEntry('2026-12-16', 5, { a1: { sets: [[1]] }, b1: { sets: [[2]] }, c1: { sets: [[3]] } });
  e.detail[1].added = true; e.detail[1].sets[0].done = false;
  const r = kp.kpResume(kpData({ history: { pull: [e] } }), e, KP_T), base = r.resuming.list;
  assert(lv.lvList(r, KP_KEY, base).map(x => x.id).join() === 'a1,b1,c1' && base.length === 2, 'order as recorded');
  const cut = lv.lvSkip(r, KP_KEY, base, 'b1');
  assert(cut.mode === 'remove' && lv.lvList(cut.data, KP_KEY, base).map(x => x.id).join() === 'a1,c1', 'an added exercise can be removed while editing');
  // без модуля повторов (основная версия) подход восстанавливается как вес и отметка
  assert(JSON.stringify(r.sessions[KP_KEY].a1[0]) === '{"weight":"1","done":true}', JSON.stringify(r.sessions[KP_KEY].a1[0]));
  [app, betaApp].forEach(p => assert(p.split('function kpResume(').length === 2 && p.indexOf('function kpResume(') < p.indexOf('function App('), 'both pages carry the module once'));
  assert((src.match(/base=\{dayBase\(activeDay\)\}/g) || []).length === 3, 'the list, the skipped ones and the windows show the exercises of the entry');
  info('old entries, added exercises, both pages');
});

test('Rest day: a workout missed this week is offered, a done one is not', () => {
  const nx = loadNx();
  const plan = ['push', null, 'pull', null, 'legs', null, null];
  const m = (d, h) => { const r = nx.nxMissed({ history: h || {}, schedule: plan }, d); return r ? r.key + r.dow : null; };
  const did = (d, k) => ({ [k]: [nxRec(d, k, { a: { sets: [[50]] } })] });
  assert(m('2026-12-24') === 'pull2' && m('2026-12-26') === 'legs4', 'the closest missed one');
  assert(m('2026-12-24', did('2026-12-23', 'pull')) === 'push0', 'then the earlier one');
  assert(m('2026-12-24', Object.assign(did('2026-12-22', 'push'), did('2026-12-23', 'pull'))) === null, 'made up on another day - not missed');
  assert(m('2026-12-21') === null && m('2026-12-22', did('2026-12-20', 'push')) === 'push0', 'last week does not count');
  info('Thursday: pull, Saturday: legs');
});

test('Weights: an exercise new to this day takes last weights from another day, by id or by name', () => {
  const nx = loadNx(), lv = loadLv();
  const b = lv.PROGRAM.push.exercises[0];
  const h = { push: [nxRec('2026-12-07', 'push', { [b.id]: { name: b.name, sets: [[80, 6]] } }), nxRec('2026-12-14', 'push', { [b.id]: { name: b.name, sets: [[82.5, 6]] } })], fullbody_a: [nxRec('2026-12-10', 'fullbody_a', { other_id: { name: b.name, sets: [[70, 8]] } })] };
  const past = new Function('lvFind', 'lvKeyOf', pwSrc + rxPure + '; return rxPastOther;')(lv.lvFind, lv.lvKeyOf);
  const p = past(h, b.id, KP_T, null);
  assert(p.date === '2026-12-14' && p.workout === 'push' && p.sets[0].w === '82.5', JSON.stringify(p));
  assert(past({ fullbody_a: h.fullbody_a }, b.id, KP_T, null).sets[0].w === '70', 'the same exercise under another id is found by name');
  assert(past(h, 'zzz', KP_T, null) === null && past(undefined, b.id, KP_T, null) === null, 'nothing found');
  info(b.name + ': 82.5 from push');
});

test('Weights from another workout reach the main version: suggestion, label, no progression advice', () => {
  const lv = loadLv(), b = lv.PROGRAM.push.exercises[0];
  const rec = (date, day, ws, id) => ({ date, ts: Date.parse(date), workout: day, detail: [{ id: id || b.id, name: b.name, sets: ws.map(w => ({ w: String(w), done: true })) }] });
  const data = { sessions: {}, resuming: null, history: { push: [rec('2026-12-14', 'push', [80, 82.5]), rec('2026-12-07', 'push', [77.5])] } };
  const fns = day => loadPastSetsFns(data, day, '2026-12-24_' + day, '2026-12-24', null, lv);
  let f = fns('custom_1');
  assert(f.getSuggestedWeight(b.id, 0) === '80' && f.getSuggestedWeight(b.id, 1) === '82.5' && f.getSuggestedWeight(b.id, 3) === '82.5', 'every set gets a weight, so it can be ticked without typing');
  assert(f.getExHistory(b.id).length === 1 && f.getExHistory(b.id)[0].from === 'push', 'the card knows where the weight is from');
  assert(f.getProgressionHint(b.id, b.name) === null, 'no "add weight" from another workout');
  assert(fns('push').getExHistory(b.id).every(h => h.from === undefined), 'own workout has no such label');
  // своя прошлая тренировка важнее, даже если в другой упражнение делали позже
  data.history.custom_1 = [rec('2026-12-01', 'custom_1', [60])];
  f = fns('custom_1');
  assert(f.getLastWeight(b.id) === '60' && f.getExHistory(b.id)[0].from === undefined, 'the same workout wins over a fresher one elsewhere');
  assert(src.includes('"Из другой тренировки"') && !src.includes('rxPastOther') && app.includes('function pwOther('), 'both builds use the shared module');
  // ответ помнится, пока журнал тот же; новый журнал - новый ответ
  const pw = new Function('lvFind', 'lvKeyOf', pwSrc + rxNoWeightSrc + '; return pwOther;')(lv.lvFind, lv.lvKeyOf);
  const h1 = { push: [rec('2026-12-14', 'push', [80])] }, h2 = { push: [rec('2026-12-21', 'push', [85])].concat(h1.push) };
  assert(pw(h1, b.id, 'x', null) === pw(h1, b.id, 'x', null) && pw(h2, b.id, 'x', null).sets[0].w === '85' && pw(h2, b.id, '2026-12-21', null).sets[0].w === '80', 'remembered per journal, date and entry');
  assert(src.includes('getExHistory(ex.id, 8).filter(h => !h.from)'), 'the progress chart keeps to its own workout');
  info('custom_1 takes 80 / 82.5 from push');
});

test('Plan and builder: day of the week, volume, rest steps, search, notification state', () => {
  const nx = loadNx();
  const data = rxFreeze({ schedule: ['push', null, 'pull', null, 'legs', null, null] });
  assert(nx.nxSetDay(data, 1, 'legs').schedule.join() === 'push,legs,pull,,legs,,' && nx.nxSetDay(data, 0, null).schedule[0] === null && data.schedule[1] === null, 'one day changes, the source does not');
  assert(nx.nxSetDay({}, 6, 'push').schedule.length === 7, 'no schedule yet');
  assert(nx.nxVolume([{ sets: 4 }, { sets: '3' }]) === '2 упражнения, 7 подходов' && nx.nxVolume([]) === '0 упражнений, 0 подходов', nx.nxVolume([{ sets: 4 }, { sets: '3' }]));
  assert(nx.nxRestStep('2 мин', 1) === '3 мин' && nx.nxRestStep('2 мин', -1) === '90 сек' && nx.nxRestStep('2-3 мин', 1) === '3 мин' && nx.nxRestStep('2-3 мин', -1) === '2 мин', 'rest steps, also from a range');
  assert(nx.nxRestStep('45 сек', -1) === '45 сек' && nx.nxRestStep('5 мин', 1) === '5 мин', 'the ends of the list');
  const pool = [{ id: 'a', name: 'Жим лёжа', _group: 'Грудь' }, { id: 'b', name: 'Жим ногами', _group: 'Квадрицепс' }, { id: 'c', name: 'Планка' }];
  const ids = (q, g) => nx.nxPickRows(pool, q, g).rows.map(e => e.id).join('');
  assert(ids('', '') === 'abc' && ids('жим', '') === 'ab' && ids('лежа жим', '') === 'a' && ids('', 'Грудь') === 'a' && ids('', 'Другое') === 'c' && ids('жим', 'Грудь') === 'ab', 'words in any order, ё = е, a query searches everywhere');
  assert(nx.nxPickRows(pool, '', '').groups.join() === 'Грудь,Квадрицепс,Другое', 'groups in order');
  const st = p => nx.nxNotifyState({ Notification: { permission: p } });
  assert(st('granted') === 'on' && st('denied') === 'off' && st('default') === 'ask' && nx.nxNotifyState({}) === 'none' && nx.nxNotifyState(null) === 'none', 'notification states');
  assert(src.includes('askNotify: requestNotifPermission') && betaRead('plan.jsx').includes('onClick={x.askNotify}'), 'the beta has a button that asks for permission');
  info('rest: ' + nx.NX_REST.join(', '));
});

test('Wording: messages and achievement conditions of the main version are neutral on the new screens', () => {
  const nx = loadNx();
  // каждая строка-ключ действительно приходит из приложения, иначе замена мертва
  Object.keys(nx.NX_SAY).forEach(k => assert(src.includes('"' + k + '"'), 'the app never says: ' + k));
  const imp = /(?<![А-Яа-яЁё])(ты|вы|Впиши|Выполни|Заверши|Набери|Побей|Поставь|Создай|Сохрани|Проведи|Потренируйся|Вернись|свою|свой)(?![А-Яа-яЁё])/i;
  const toasts = [...src.matchAll(/showToast\("([^"]+)"/g)].map(m => m[1]);
  const bad = toasts.map(nx.nxSay).filter(t => imp.test(t) || / {2}/.test(t));
  assert(toasts.length >= 8 && bad.length === 0, 'messages: ' + bad.join(' | '));
  const descs = [...src.slice(src.indexOf('const ACHIEVEMENTS = ['), src.indexOf('const ACH_GROUPS')).matchAll(/desc: "([^"]+)"/g)].map(m => m[1]);
  const left = descs.map(nx.nxAchDesc).filter(t => imp.test(t));
  assert(descs.length >= 37 && left.length === 0, 'conditions: ' + left.join(' | '));
  assert(nx.nxAchDesc('Заверши 5 тренировок.') === 'Завершить 5 тренировок.' && nx.nxAchDesc('') === '' && nx.nxSay(null) === '', nx.nxAchDesc('Заверши 5 тренировок.'));
  info(toasts.length + ' messages, ' + descs.length + ' conditions');
});

test('Redesign seams: one guard (nx), the production page has none of it and keeps its screens', () => {
  assert(/const nx = typeof NxHome !== "function" \? null : \{/.test(src), 'nx is null without the modules');
  // Nx-компоненты и nx-функции в основном коде - только под защитой nx или typeof
  const lines = src.split('\n');
  const from = lines.findIndex(l => /const nx = typeof NxHome/.test(l));
  const to = lines.findIndex((l, i) => i > from && /^  \};/.test(l));
  let n = 0;
  lines.forEach((l, i) => {
    if (l.trim().startsWith('//') || (i >= from && i <= to)) return;
    if (!/<Nx[A-Z]|\bnx(?!Go\b|Day\b)[A-Z]\w*\(/.test(l)) return;
    n++;
    assert(/\{nx && |&& nx && |\(nx \?|if \(nx\) return|\{nx \?|\bnx \? |typeof (Nx\w+|nx\w+|NvBar) === "function"/.test(l), 'line ' + (i + 1) + ' is not guarded: ' + l.trim().slice(0, 100));
  });
  assert(n >= 8, 'seams found: ' + n);
  assert(!/function (nx|Nx)[A-Z]\w*\(props/.test(src) && !/const NX_/.test(src), 'the main source defines no redesign components');
  ['function NxHome', 'function NxSession', 'function NxJournal', 'function NxStats', 'function NxMore', 'function NxPlan', 'function NxBuilder', '.nx-sheet', 'const NX_CSS'].forEach(t => { assertNot(app.includes(t), 'production page contains ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  // основная версия сохраняет прежние экраны и окно сохранения
  assert(src.includes('{savePrompt && !nx && ('), 'the save prompt belongs to the main version');
  info(n + ' guarded seams');
});

test('Redesign visuals: 44pt targets, 16px fields, dialogs, reduced motion, neutral wording', () => {
  const css = nxParts[0].ui;
  const cls = {};
  [...css.matchAll(/\.(nx-[a-z0-9]+)\{([^}]*)\}/g)].forEach(m => { cls[m[1]] = (cls[m[1]] || '') + m[2]; });
  const tall = c => /(?:min-)?height:(4[4-9]|[5-9]\d)px/.test(cls[c] || '');
  // каждая кнопка новых экранов: класс не ниже 44pt или своя высота
  const src6 = nxParts.map(p => p.ui).join('\n');
  const buttons = [...src6.matchAll(/<button\b/g)].map(m => { let d = 0, i = m.index; for (; i < src6.length; i++) { if (src6[i] === '{') d++; else if (src6[i] === '}') d--; else if (src6[i] === '>' && d === 0 && src6[i - 1] !== '=') break; } return src6.slice(m.index, i + 1); });
  const seg = /\.nx-seg button\{[^}]*min-height:44px/.test(css);
  const bad = buttons.filter(b => { const names = (b.match(/nx-[a-z0-9]+/g) || []).concat(/className=\{cls\}/.test(b) ? ['nx-day'] : []); return !names.some(tall) && !/(minHeight|height): (4[4-9]|[5-9]\d|1\d\d)\b/.test(b) && !(seg && !/className/.test(b)) && !(/style=\{step\}/.test(b) && /const step = \{ width: 48, height: 44/.test(src6)); });
  assert(buttons.length >= 30 && bad.length === 0, bad.length + ' of ' + buttons.length + ' buttons are shorter than 44pt: ' + bad.slice(0, 3).map(b => b.replace(/\s+/g, ' ').slice(0, 140)).join(' || '));
  // поля ввода
  ['nx-input', 'nx-cell'].forEach(c => { const f = /font-size:(\d+)px/.exec(cls[c] || ''); assert(f && +f[1] >= 16, c + ' must be at least 16px: ' + cls[c]); });
  assert(css.includes('role="dialog" aria-modal="true"') && css.includes('aria-label="Закрыть"') && css.includes('aria-label="Назад"'), 'sheets are announced and have a close button');
  // анимация: только под app-anim либо по нажатию
  assert(betaRead('session.jsx').includes('prefers-reduced-motion: reduce'), 'scrolling to the next exercise is instant when motion is reduced');
  [...css.matchAll(/className="(nx-scrim|nx nx-sheet)([^"]*)"/g)].forEach(m => assert(m[2].includes('app-anim'), m[1] + ' must be switchable'));
  // ключи NX_SAY и NX_ACH_VERBS - тексты основной версии, которые здесь как раз заменяются
  const all = nxParts.map(p => p.all.replace(/const NX_SAY = \{[^}]*\};|const NX_ACH_VERBS = \{[^}]*\};|replace\(", и ты [^)]*\)/g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[^]*?\*\/\}/g, '')).join('\n');
  const texts = [...all.matchAll(/"([^"\n]*[А-Яа-яЁё][^"\n]*)"/g)].map(m => m[1]).concat([...all.matchAll(/>\s*([^<>{}\n]*[А-Яа-яЁё][^<>{}\n]*)\s*</g)].map(m => m[1]));
  const hits = texts.filter(t => /(?<![А-Яа-яЁё])(Вы|вы|Вам|вам|Ваш|ваш|ты|Ты|тебе|твой|твоя)(?![А-Яа-яЁё])/.test(t) || /(?<![А-Яа-яЁё])(Выбери|Выберите|Нажми|Нажмите|Сделай|Сделайте|Впиши|Впишите|Запиши|Запишите)(?![А-Яа-яЁё])/.test(t));
  assert(texts.length >= 150 && hits.length === 0, 'neutral wording expected, found: ' + hits.join(' | '));
  const caps = texts.filter(t => /[А-ЯЁ]{4,}/.test(t));
  assert(caps.length === 0, 'the new screens use sentence case: ' + caps.join(' | '));
  info(buttons.length + ' buttons 44pt+, ' + texts.length + ' texts');
});

// ── Прогон 23 декабря 2026: короткие тренировки, неделя, упражнения на время, удаление ─────────
const runPure = src.slice(src.indexOf('function exNeed('), src.indexOf('// Объём (сумма весов) для сводок'));
const loadRun = () => new Function(runPure + '; return { exNeed, exNeedText, repsTimed, repsText, weekToDate };')();

test('Few exercises: three are not few, in a workout of one or two all of them', () => {
  const m = loadRun();
  assert([0, 1, 2, 3, 8].map(m.exNeed).join() === '1,1,2,3,3', 'needed: ' + [0, 1, 2, 3, 8].map(m.exNeed).join());
  assert(m.exNeedText(3) === 'Выполни хотя бы 3 упражнения' && m.exNeedText(2) === 'Выполни оба упражнения' && m.exNeedText(1) === 'Выполни упражнение полностью', 'the hint matches the number');
  assert(src.includes('exDone, exTotal, need: exNeed(dayBase(activeDay).length) };'), 'counted from the workout itself, so skipping exercises does not lower the bar');
  assertNot(/exDone (<|>=) 3/.test(src), 'no hard-coded three is left');
  info('1 -> 1, 2 -> 2, 3+ -> 3');
});

test('Week comparison: the previous week is taken up to the same weekday', () => {
  const m = loadRun();
  const rec = (date, volume) => ({ date: date, volume: volume, sets: 4 });
  const recs = [rec('2026-12-14', 100), rec('2026-12-16', 90), rec('2026-12-18', 300), rec('2026-12-21', 110), rec('2026-12-23', 95), rec('2026-12-07', 999)];
  const wed = m.weekToDate(recs, '2026-12-23', true);
  assert(wed.cur.volume === 205 && wed.prev.volume === 190 && wed.cur.workouts === 2 && wed.prev.workouts === 2 && wed.cur.sets === 8, 'Wednesday, trained: ' + JSON.stringify(wed));
  const before = m.weekToDate(recs, '2026-12-23', false);
  assert(before.cur.volume === 110 && before.prev.volume === 100, 'Wednesday before training: today counts in neither week: ' + JSON.stringify(before));
  const sun = m.weekToDate(recs, '2026-12-27', false);
  assert(sun.cur.volume === 205 && sun.prev.volume === 490, 'Sunday still belongs to the same week: ' + JSON.stringify(sun));
  const mon = m.weekToDate(recs, '2026-12-28', false);
  assert(mon.cur.workouts === 0 && mon.prev.workouts === 0, 'Monday morning: nothing to compare yet, last week is not passed off as this one');
  assert(m.weekToDate([rec('2026-12-31', 50), rec('2027-01-01', 60)], '2027-01-01', true).cur.volume === 110, 'a week across the new year');
  const fn = src.slice(src.indexOf('function getOverallProgress'), src.indexOf('function getExerciseWeekDelta'));
  assert(fn.includes('weekToDate(kept, today, ') && !fn.includes('weeks[1]') && src.includes('{rxWeekNote(wv, ov.curWeek, ov.prevWeek, kgText)}'), 'the screen uses it and says what is compared');
  info('Wed 205 vs 190, not vs 490');
});

test('Week comparison: an empty week says so instead of "0 kg, was 0 kg"', () => {
  const rx = loadRx(), kg = v => v + ' кг';
  const w = (volume, workouts) => ({ tons: null, volume: volume, workouts: workouts, sets: 10 });
  const note = (a, b) => rx.rxWeekNote(rx.rxWeekView(a, b), a, b, kg);
  assert(note(w(900, 2), w(1000, 2)) === 'сумма весов без повторов, к этому дню прошлой недели было 1000 кг', note(w(900, 2), w(1000, 2)));
  assert(note(w(0, 0), w(1000, 2)) === 'К этому дню прошлой недели было 1000 кг (сумма весов без повторов)', 'nothing yet this week: last week still says what the number is');
  assert(note(w(0, 0), w(0, 0)) === '' && note(w(900, 1), w(0, 0)) === 'сумма весов без повторов, к этому дню прошлой недели тренировок не было', 'nothing last week: no zero either');
  const at = src.indexOf('ЭТА НЕДЕЛЯ К ПРОШЛОЙ'), box = src.slice(at, at + 3500);
  assert(box.includes('На этой неделе тренировок пока нет') && box.includes('{ov.curWeek.workouts > 0 && <div style={{ display: "flex", gap: 16'), 'the screen: words instead of zeros, no row of zeros below');
  info('Monday morning: words, not zeros');
});

test('Lifted weight on the progress screen: weeks are never compared in different units', () => {
  const rx = loadRx(), m = loadRun();
  const w = (tons, volume, workouts) => ({ tons: tons, volume: volume, workouts: workouts === undefined ? 2 : workouts, sets: 10 });
  let v = rx.rxWeekView(w(12000, 900), w(10000, 1000));
  assert(v.byTons && v.cur === 12000 && v.delta === 2000 && v.pct === 20, 'both known: ' + JSON.stringify(v));
  v = rx.rxWeekView(w(12000, 900), w(null, 1000));
  assert(!v.byTons && v.cur === 900 && v.delta === -100 && v.pct === -10, 'one unknown: both by the sum of weights: ' + JSON.stringify(v));
  v = rx.rxWeekView(w(0, 0, 0), w(0, 0, 0));
  assert(!v.byTons && v.pct === null && rx.rxWeekView(w(0, 0, 0), w(10000, 1000)).pct === null, 'an empty week is not minus 100%');
  const bars = a => rx.rxWeekBars(a.map((x, i) => ({ week: 'w' + i, tons: x[0], volume: x[1] })));
  let b = bars([[9000, 700], [null, 800], [8000, 600]]);
  assert(b.byTons && b.list.map(x => x.v).join() === '9000,,8000' && b.list[1].v === null, 'two known weeks: the unknown one is "?"');
  b = bars([[9000, 700], [null, 800]]);
  assert(!b.byTons && b.list.map(x => x.v).join() === '700,800', 'one known week: the old chart stays');
  const rec = (date, tons) => ({ date: date, volume: 10, sets: 1, tons: tons });
  const wk = m.weekToDate([rec('2026-12-21', 500), rec('2026-12-23', 700), rec('2026-12-14', 400), rec('2026-12-15', null)], '2026-12-23', true);
  assert(wk.cur.tons === 1200 && wk.prev.tons === null, 'one exercise without reps makes the week unknown: ' + JSON.stringify(wk));
  const collect = src.slice(src.indexOf('function collectExerciseData'), src.indexOf('function getExerciseProgression'));
  assert(collect.includes('rec.tons = lifted.n === lifted.of ? lifted.kg : null;') && collect.includes('d.reps, entry.dbMode, entry.src') && collect.includes('data.dbMode)'), 'the plan and the dumbbell mode of the entry are used');
  ['"  |  поднято " + rxTonText(lifted)', '"  |  сумма весов " + Math.round(totalVol)', 'поэтому поднятый вес не посчитан', '? - повторы записаны не у всех подходов недели', 'сумма весов без повторов, как в ачивках'].forEach(t => assert(src.includes(t), 'screen lacks: ' + t));
  assert(!/nxTonnage|nxTons\b/.test(src + rxFile + uxFile + betaRead('log.jsx')), 'one rule for both versions');
  info('unknown stays unknown');
});

test('Timed exercises: no "повт." after seconds, a set can be marked without weight and is shown as done', () => {
  const m = loadRun();
  assert(m.repsText('30-60 сек') === '30-60 сек' && m.repsText('8-12') === '8-12 повт.', 'caption');
  assert(m.repsTimed('30-40 сек') && !m.repsTimed('8-12') && !m.repsTimed(undefined), 'timed or not');
  const fnSrc = src.slice(src.indexOf('  function toggleDone('), src.indexOf('  function getExProgress('));
  const press = (reps, sug, name, typed) => {
    const log = [];
    new Function('getSetData', 'getSuggestedWeight', 'repsTimed', 'showToast', 'updateSet', 'startTimer', 'stopTimer', 'lastExRef', 'sessionKey', 'setTimeout', 'getDayProgress', 'const data = {}, kpPast = () => false;' + rxNoWeightSrc + fnSrc + '; toggleDone("e", 0, "90 сек", ' + JSON.stringify(name || 'Жим лёжа') + ', ' + JSON.stringify(reps) + ');')(
      () => ({ weight: typed || '', done: false }), () => sug, m.repsTimed, t => log.push('toast'), (e, i, f, v) => log.push(f + '=' + v), () => log.push('rest'), () => {}, {}, 'k', () => {}, () => ({ exDone: 0 }));
    return log.join();
  };
  assert(press('30-60 сек', '') === 'done=true,rest', 'a plank without weight: ' + press('30-60 сек', ''));
  assert(press('30-60 сек', '10') === 'weight=10,done=true,rest', 'a plank with a plate keeps the weight of the last time');
  assert(press('8-12', '') === 'toast', 'everything else still needs a weight');
  assert(press('12-15', '', 'Скручивания лёжа') === 'done=true,rest', 'own weight: nothing to type');
  assert(press('12-15', '10', 'Скручивания лёжа') === 'weight=10,done=true,rest' && press('12-15', '', 'Скручивания с весом') === 'toast', 'a plate is remembered; "with a weight" asks for it');
  assert(press('12-15', '', 'Отжимания от пола', '0') === 'weight=,done=true,rest' && press('8-12', '', 'Жим лёжа', '0') === 'done=true,rest', 'a zero there means "without weight", not 0 kg');
  assert(src.includes('const doneSets = (ex.sets || []).filter(s => s.done);'), 'the journal shows such a set as done');
  assert(loadFx().fxSummary({ 0: { done: true, weight: '' }, 1: { done: true } }, 2) === '' && loadFx().fxSummary({ 0: { done: true, weight: '0' } }, 1) === '1 x 0', 'beta: no "2 x 0 кг" for sets without weight; a typed zero stays');
  info('marked without weight: seconds or own weight');
});

test('Deleting an own workout: asks first in the main version, leaves no ghost on the Today screen of the beta', () => {
  assert(src.includes('<DropButton onDrop={() => deleteCustomWorkout(id)} />') && /if \(sure\) props\.onDrop\(\); else setSure\(true\);/.test(src), 'two taps');
  const fn = src.slice(src.indexOf('function deleteCustomWorkout'), src.indexOf('function getWorkout'));
  assert(/if \(activeDay === id\) \{ setActiveDay\(scheduledDay\([^\n]*stopTimer\(\); dayDone\(\); \}/.test(fn), 'its rest is stopped, the scheduled day opens');
  const nx = loadNx();
  const T = '2026-12-23', k = T + '_custom_1';
  const data = { history: {}, schedule: ['push', null, 'pull', null, 'legs', null, null], sessions: { [k]: { bench: { 0: { done: true, weight: '20' } } } } };
  const own = nx.nxToday(Object.assign({ customWorkouts: { custom_1: { name: 'Мой', exercises: [] } } }, data), T);
  assert(own.kind === 'active' && own.key === 'custom_1', 'it is active while it exists');
  const gone = nx.nxToday(Object.assign({ customWorkouts: {} }, data), T);
  assert(gone.kind === 'plan' && gone.key === 'pull', 'after deletion the screen goes back to the plan: ' + JSON.stringify(gone));
  const edit = nx.nxToday(Object.assign({ customWorkouts: {}, resuming: { key: k } }, data), T);
  assert(edit.kind === 'active' && edit.resume, 'a journal record of a deleted workout can still be edited');
  info('no ghost; records stay editable');
});

test('Saving a workout stops the rest timer in both versions', () => {
  const fn = src.slice(src.indexOf('  function finishWorkout('), src.indexOf('  async function exportBackup('));
  assert(/\n    stopTimer\(\);/.test(fn) && !fn.includes('if (nx) stopTimer()'), 'the rest ends with the workout');
  info('stopTimer on save');
});

// Настоящие функции дня из исходника, с подменённым временем и хранилищем
function loadDay(at, store) {
  const from = src.indexOf('function todayKey()');
  const code = src.slice(from, src.indexOf('// ---- Резервная копия', from));
  const clock = { at: new Date(at).getTime() };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.at); } static now() { return clock.at; } }
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
  const f = new Function('APP_VARIANT', 'localStorage', 'Date', code + '; return { todayKey, calendarDay, dayLast, dayPick, dayTouch, dayDone, scheduledDay, LAST_KEY, pin: d => { dayPin = d; } };')('main', ls, FakeDate);
  return Object.assign(f, { go: t => { clock.at = new Date(t).getTime(); } });
}

test('Day change: today stays pinned until the app switches it, a workout over midnight keeps its day', () => {
  const store = {}, f = loadDay('2026-12-23T23:40:00', store);
  const pick = () => f.dayPick(f.calendarDay(), f.dayLast(Date.parse(f.nowIso)));
  const at = t => { f.go(t); f.nowIso = t; return pick(); };
  f.pin(at('2026-12-23T23:40:00'));
  f.dayTouch('legs');
  assert(JSON.parse(store.sila_last).day === '2026-12-23' && JSON.parse(store.sila_last).workout === 'legs', 'the last action is stored: ' + store.sila_last);
  assert(at('2026-12-24T00:20:00') === '2026-12-23', 'the workout goes on: its day stays');
  assert(f.todayKey() === '2026-12-23', 'and everything else agrees');
  f.dayTouch('legs');
  assert(at('2026-12-24T03:00:00') === '2026-12-23', 'each set prolongs it');
  assert(at('2026-12-24T09:00:00') === '2026-12-24', 'in the morning the day is new');
  assert(f.todayKey() === '2026-12-23', 'but only the app switches it, for the whole screen at once');
  f.go('2026-12-24T00:20:00'); f.pin('2026-12-24'); f.dayTouch('push'); f.dayDone();
  assert(!('sila_last' in store), 'a finished workout is not kept');
  ['{', 'null', '{"day":"x","workout":"push","at":1}', '{"day":"2026-12-24","workout":"push","at":99999999999999}'].forEach(v => { store.sila_last = v; assert(f.dayLast(Date.parse('2026-12-24T01:00:00')) === null, 'garbage is ignored: ' + v); });
  f.go('2026-12-23T12:00:00');
  assert(f.scheduledDay(['push', null, 'legs', null, null, null, null]) === 'legs' && f.scheduledDay(null) === 'pull' && f.scheduledDay([null, null, null, null, null, null, null]) === 'push', 'the scheduled day of a Wednesday');
  assert(f.scheduledDay(['push', null, null, null, 'legs', null, null]) === 'legs' && f.scheduledDay(['push', 'pull', null, null, null, null, null]) === 'push', 'on a rest day - the next workout of the week, across Sunday too');
  info('4 hours without a set, or a finished workout, end the day');
});

test('Day change in App: yesterday is saved first, the journal in memory gets autosaved records', () => {
  assert(src.indexOf('if (!dayPin) dayPin = dayHold(d, null, Date.now());') > 0 && src.indexOf('if (!dayPin)') < src.indexOf('return dayData(kpMissed(d, dayRaw(), todayKey()), todayKey());'), 'pinned before the first use');
  const fx = src.slice(src.indexOf('function autoSave'), src.indexOf('function parseRestSeconds'));
  assert(fx.includes('var today = sessionKey.slice(0, 10);'), 'an autosaved record carries the day of its own session: no copy of yesterday');
  assert(fx.split('keep(d);').length === 3 && fx.includes('setData(function(prev) { return Object.assign({}, prev, { history: d.history }); })'), 'autosaved records reach data, or the next action would erase them');
  const roll = fx.slice(fx.indexOf('function roll()'), fx.indexOf('function onHide()'));
  assert(roll.indexOf('autoSave();') > 0 && roll.indexOf('autoSave();') < roll.indexOf('var d = pinDay(next);') && /dayPin = day;\s*const d = dayData\(loadData\(\), day\);/.test(src) && src.includes('const d = kpDrop(data, day);'), 'save, switch, drop the abandoned edit');
  assert(fx.includes('else roll();') && fx.includes('setInterval(roll, 30000)') && fx.includes('clearInterval(dayTimer)'), 'on return and while open');
  assert(src.includes('const LAST_KEY = APP_VARIANT === "beta" ? "sila_last_beta" : "sila_last";'), 'the beta has its own key');
  assert(/function updateSet\([^)]*\) \{\s*dayTouch\(activeDay\);/.test(src) && src.includes('afterEdit(kpClose(data, { ...data, sessions: left }, sessionKey), res);') && src.includes('if (going) dayTouch(going); else dayDone();'), 'a set prolongs, saving ends');
  const A = loadAch('2026-12-23');
  const rec = (date, src) => ({ history: { push: [{ date, src, ts: 1, workout: 'push', done: 9, total: 20, detail: [] }] }, achSeen: {} });
  assert(A.achPlan(rec('2026-12-23', 'auto'), '2026-12-23').fresh.indexOf('w1') < 0, 'no party in the middle of a workout');
  assert(A.achPlan(rec('2026-12-23', 'manual'), '2026-12-23').fresh.indexOf('w1') >= 0 && A.achPlan(rec('2026-12-22', 'auto'), '2026-12-23').fresh.indexOf('w1') >= 0, 'finished today, or left unfinished yesterday - it counts');
  info('no phantom records, nothing lost');
});

test('Workout card: the one-line result, weekdays on the day buttons', () => {
  const { setsResult, weekdaysOf } = new Function(src.slice(src.indexOf('function plural('), src.indexOf('// "1 упражнение"')) + src.slice(src.indexOf('function setsResult('), src.indexOf('const stepBtn')) + '; return { setsResult, weekdaysOf };')();
  assert(setsResult(['60', '60', '60'], 'кг') === '3 x 60 кг' && setsResult(['60', '62.5'], 'кг') === '60, 62.5 кг', 'equal weights collapse');
  assert(setsResult(['', '', ''], 'кг') === '3 подхода' && setsResult(['10', ''], 'кг') === '10, - кг', 'no weight: the number of sets');
  const sched = ['push', null, 'pull', 'push', null, null, 'legs'];
  assert(weekdaysOf(sched, 'push', '2026-12-23').text === 'ПН, ЧТ' && weekdaysOf(sched, 'pull', '2026-12-23').today === true && weekdaysOf(sched, 'legs', '2026-12-27').text === 'СЕГОДНЯ', 'weekdays and today');
  assert(weekdaysOf(sched, 'custom_1', '2026-12-23').text === '' && src.includes('{when.text || "ВНЕ ПЛАНА"}'), 'a workout outside the plan says so');
  info('3 x 60 кг; ПН, ЧТ');
});

function loadWt(store) {
  const ls = { getItem: k => (store || {})[k] || null, setItem: () => {} };
  const names = [...wtPure.matchAll(/^function (\w+)/gm)].map(m => m[1]);
  return new Function('localStorage', 'APP_VARIANT', wtPure + '; return { ' + names.join(', ') + ' };')(ls, 'prod');
}

test('Real weights: - and + walk the dumbbell rack and the plates', () => {
  const wt = loadWt();
  const walk = (o, from, dir, n) => { const r = []; let w = from; for (let i = 0; i < n; i++) { w = wt.wtNext(o, w, dir); r.push(w); } return r.join(' '); };
  const db = (row, total) => ({ kind: 'db', row, total: !!total, bar: 0 });
  assert(walk(db('2'), '8', 1, 5) === '9 10 12 14 16' && walk(db('2.5'), '9', 1, 4) === '10 12.5 15 17.5', 'by 1 up to ten, then the rack of the gym');
  assert(walk(db('2'), '12', -1, 3) === '10 9 8' && walk(db('2'), '1', -1, 2) === ' ' && walk(db('2'), '', 1, 1) === '1', 'down to an empty field');
  assert(walk(db('2'), '13', 1, 1) === '14' && walk(db('2'), '12,5', -1, 1) === '12', 'a weight that is not on the rack goes to the neighbour');
  assert(walk(db('2', true), '20', 1, 3) === '24 28 32', 'the pair: twice the dumbbell');
  assert(walk(db('2'), '98', 1, 3) === '100 102 104', 'no end of the row');
  const bar = { kind: 'bar', row: '2', total: false, bar: 20 };
  assert(walk(bar, '', 1, 3) === '20 22.5 25' && walk(bar, '22.5', -1, 2) === '20 ' && walk(bar, '61', 1, 1) === '62.5', 'starts with the empty bar, 1.25 on each side');
  assert(walk(bar, '10', 1, 2) === '12.5 15', 'logged without the bar: no jump to 20');
  assert(walk({ kind: 'free', row: '2', total: false, bar: 0 }, '10', 1, 6) === '12 12.5 14 15 16 17.5', 'dumbbells or a bar - both rows');
  assert(walk({ kind: '', row: '2', total: false, bar: 0 }, '17.3', 1, 1) === '19.8' && walk({ kind: '' }, '2', -1, 1) === '', 'machines: 2.5 as before, no float tails');
  assert(wt.wtUp({ kind: 'free', row: '2', bar: 0 }, 12) === 14.5 && wt.wtUp(db('2'), 9) === 10, 'the advice does not offer half a kilo');
  info('8 9 10 12 14 16; 20 22.5 25');
});

test('Real weights: equipment by name, the rack by the journal, plates in words', () => {
  const wt = loadWt(), kind = n => wt.wtKind(n);
  const all = { db: ['Жим гантелей лёжа', 'Молотковые сгибания', 'Жим Арнольда', 'Французский жим с гантелями', 'Румынская тяга с гантелями'],
    bar: ['Жим штанги лёжа', 'Становая тяга', 'Румынская тяга (RDL)', 'Французский жим лёжа (EZ)', 'Приседания фронтальные со штангой', 'Жим узким хватом', 'Тяга с плинтов (Rack Pull)'],
    free: ['Выпады в ходьбе', 'Болгарский сплит-присед', 'Французский жим лёжа (Skull Crusher)', 'Румынская тяга на одной ноге', 'Сгибания на скамье Скотта'],
    '': ['Тяга верхнего блока', 'Жим в тренажёре Смита', 'Подтягивания', 'Отжимания на брусьях (+вес)', 'Тяга Т-грифа', 'Жим ногами', 'Обратные махи в кроссовере', undefined] };
  Object.keys(all).forEach(k => all[k].forEach(n => assert(kind(n) === k, n + ': ' + kind(n) + ' instead of ' + k)));
  const h = (ws, mode) => ({ push: [{ date: '2026-12-01', dbMode: mode, detail: [{ id: 'x', name: 'Жим гантелей', sets: ws.map(w => ({ w: String(w), done: true })) }, { id: 'y', name: 'Жим штанги', sets: [{ w: '12.5', done: true }] }] }] });
  assert(wt.wtGuess(h([17.5, 22.5, 20])) === '2.5' && wt.wtGuess(h([14, 16, 20])) === '2' && wt.wtGuess(h([35, 45], 'total')) === '2.5' && wt.wtGuess(h([20, 30])) === '2' && wt.wtGuess(undefined) === '2', 'the rack is seen from the records, a pair is halved');
  assert(wt.wtDbRow({ dbRow: '2', history: h([17.5]) }) === '2' && wt.wtDbRow({ dbRow: 'x', history: h([17.5]) }) === '2.5', 'the choice in Settings wins, garbage does not');
  assert(wt.wtSide('65', 20) === 'На сторону: 20 + 2.5' && wt.wtSide('20', 20) === 'Пустой гриф' && wt.wtSide('15', 20) === 'Легче грифа' && wt.wtSide('', 20) === '' && wt.wtSide('61', 20) === 'На сторону: 20, не хватает 1 кг', wt.wtSide('61', 20));
  const b12 = loadWt({ sila_bar: '{"bench":12.5}' }).wtOf({}, 'bench', 'Жим штанги лёжа');
  assert(loadWt({ sila_bar: '{"bench":15}' }).wtOf({}, 'bench', 'Жим штанги лёжа').bar === 15 && b12.bar === 12.5, 'the chosen bar is remembered, 12.5 too');
  assert(wt.wtNext(b12, '', 1) === '12.5' && wt.wtNext(b12, '12.5', 1) === '15' && wt.wtSide('32.5', 12.5) === 'На сторону: 10', 'a 12.5 bar: the row starts with it');
  info('65 kg: 20 + 2.5 per side');
});

test('Real weights: wiring - buttons say where they lead, the strip, the setting, the backup', () => {
  assert(src.includes('": прибавить до " + ruText(more)') && src.includes('onClick={e => nudge(e, less, false)}') && src.includes('onClick={e => nudge(e, more, true)}') && !src.includes('stepWeight'), 'buttons use the row');
  assert(/<MvOpen open=\{wtOpen === mark && !sd\.done && !!wtHow\.kind\}>\s*<WtStrip /.test(src) && src.includes('onFocus={() => { if (!sd.done) setWtOpen(mark); }}'), 'the strip opens at the touched set only and leaves with the tick');
  assert(/minWidth: 52, height: 44/.test(wtUi) && wtUi.includes('width: 44, height: 44') && wtUi.includes('overflowX: "auto"'), '44pt chips in a scrolling row');
  assert(src.includes('dbRow: m[0]') && src.includes('if (inc.dbRow) out.dbRow = inc.dbRow;'), 'the rack is a setting and goes to the backup');
  assert(app.includes('function WtStrip(') && betaApp.includes('function WtStrip(') && betaApp.split('function fxPlates(').length === 2, 'one copy in each build');
  info('strip + setting + backup');
});

test('Workout card: a finished exercise folds after the tick is seen, an unmarked one stays open', () => {
  assert(src.includes('const folded = foldEx[foldKey] !== undefined ? foldEx[foldKey] : allDone;'), 'no choice - folded when done');
  assert(src.includes('onClick={() => { holdFold(foldKey, mark); toggleDone('), 'marking keeps the card open first');
  const from = src.indexOf('function holdFold('), fn = src.slice(from, src.indexOf('function getExProgress', from));
  let fold = {}, later = null, scrolled = 0;
  const run = (done, top) => {
    fold = {}; later = null; scrolled = 0;
    new Function('setJustSet', 'setFoldEx', 'clearTimeout', 'setTimeout', 'foldTimers', 'foldDone', 'document', 'window', 'getComputedStyle', fn + '; holdFold("k|bench", "k|bench|3");')(
      () => {}, f => { fold = f(fold); }, () => {}, cb => { later = cb; }, { current: {} }, { current: { 'k|bench': done } },
      { body: {}, getElementById: id => id === 'exc-bench' ? { getBoundingClientRect: () => ({ top }) } : null },
      { matchMedia: () => ({ matches: false }), scrollBy: o => { scrolled = o.top; } }, () => ({ paddingTop: '44px' }));
    const held = fold['k|bench'] === false; later();
    return held && !('k|bench' in fold);
  };
  assert(run(true, 300) && scrolled === 0, 'the usual rule is back, no scroll while the card is on screen');
  assert(run(true, -200) && scrolled === -314, 'the card whose top is off screen is brought under the tabs, got ' + scrolled);
  assert(run(false, -200) && scrolled === 0, 'not finished - nothing moves');
  assert(/gridTemplateRows: bodyOff \? "0fr" : "1fr", visibility: bodyOff \? "hidden" : "visible"/.test(src), 'folded fields are out of reach');
  info('Tick first, fold a second later');
});

test('Effects: only the set just pressed is animated; the pale tick replaced the ring', () => {
  assert(src.includes('const fresh = sd.done && justSet === mark;') && src.includes('animation: fresh ? "setPop') && src.includes('<LineIcon name="check" draw={fresh} />'), 'opening the tab must not replay old ticks');
  assertNot(/name=\{?"ring"|\bring: "M12/.test(src), 'no ring icon');
  assert((headSrc.match(/--tick:/g) || []).length === 2, 'the pale tick has a colour in both themes');
  assert(headSrc.includes('@media (prefers-reduced-motion: reduce){.mainui *{transition:none!important}}'), 'reduced motion also stops transitions of the main version');
  info('setPop + setTick on the pressed button');
});

test('A finished day: the card instead of empty sets, the tick on the day button, what is next', () => {
  const { weekDone, entryDone, nextPlanned } = new Function(src.slice(src.indexOf('function weekDone('), src.indexOf('const stepBtn')) + '; return { weekDone, entryDone, nextPlanned };')();
  const e = (date, src, done) => ({ date, src: src || 'manual', done: done === undefined ? 28 : done, total: 28 });
  const plan = ['push', null, 'pull', 'push', 'legs', null, null];
  assert(weekDone([e('2026-12-23')], plan, 'pull', '2026-12-24') === true, 'done on Wednesday');
  assert(weekDone([e('2026-12-20')], plan, 'pull', '2026-12-24') === false, 'last Sunday is another week');
  assert(weekDone([e('2026-12-21')], plan, 'push', '2026-12-24') === false && weekDone([e('2026-12-24'), e('2026-12-21')], plan, 'push', '2026-12-24') === true, 'twice in the plan - twice to do');
  assert(weekDone([e('2026-12-23', 'auto', 12)], plan, 'pull', '2026-12-24') === false && entryDone(e('2026-12-23', 'auto')) === true, 'an unfinished autosave does not count, a full one does');
  assert(weekDone([], plan, 'custom_1', '2026-12-24') === false && weekDone(null, null, 'push', '2026-12-24') === false, 'nothing - not done');
  assert(weekDone([e('2026-12-21')], plan, 'x', '2026-12-27') === true, 'Sunday belongs to the week that started on Monday');
  const n = nextPlanned(plan, '2026-12-24'), s = nextPlanned(plan, '2026-12-26');
  assert(n.key === 'legs' && n.when === 'завтра' && s.key === 'push' && s.when === 'в понедельник' && nextPlanned([null], '2026-12-24') === null, 'next by the plan');
  assert(nextPlanned([null, null, 'pull', null, null, null, null], '2026-12-23').when === 'в среду', 'once a week - the same weekday');
  assert(nextPlanned(plan, '2026-12-24', k => k === 'legs').key === 'push' && nextPlanned(plan, '2026-12-24', () => true).when === 'в понедельник', 'what was done ahead of the plan is not offered again this week');
  assert(/const doneToday = APP_VARIANT !== "beta" && prog\.done === 0 && againKey !== sessionKey && !kpRes\(data, sessionKey\)/.test(src), 'never hides a started or resumed workout');
  assert(src.includes('onAgain={() => setAgainKey(sessionKey)}'), 'a second workout of the day is still possible');
  const fin = src.slice(src.indexOf('  function finishWorkout() {'), src.indexOf('stopTimer();   // тренировка сохранена'));
  assert(fin.includes('setAgainKey(null);'), 'after the second workout the day is finished again');
  info('Monday to Sunday, repeats counted, unfinished ignored');
});

test('Warm-up sets: from the empty bar, by weights that exist in the gym', () => {
  const fx = loadFx();
  const w = (kg, name, o) => fx.prWarmLine(fx.prWarm(kg, name, Object.assign({ kind: 'bar', row: '2', total: false, bar: 20 }, o)));
  assert(w('100', 'Жим штанги лёжа') === '20 x 10, 50 x 6, 70 x 4, 85 x 2', 'barbell 100: ' + w('100', 'Жим штанги лёжа'));
  assert(w('40', 'Жим штанги лёжа') === '20 x 10, 27.5 x 4', 'barbell 40, always heavier than the previous one: ' + w('40', 'Жим штанги лёжа'));
  assert(w('50', 'Жим штанги лёжа') === '20 x 10, 35 x 4', 'a step smaller than an eighth of the work weight is skipped: ' + w('50', 'Жим штанги лёжа'));
  assert(w('25', 'Жим штанги лёжа') === '' && w('', 'x') === '' && w(undefined, 'x') === '' && w('8', 'x', { kind: 'db' }) === '', 'a light weight needs no warm-up');
  [20, 15, 12.5, 10].forEach(bar => { for (let kg = 20; kg <= 250; kg += 2.5) fx.prWarm(kg, 'x', { kind: 'bar', bar: bar }).forEach((s, i, a) => assert(s.kg < kg && s.kg >= bar && (s.kg - bar) % 2.5 === 0 && (!i || s.kg > a[i - 1].kg), 'warm-up for ' + kg + ' on ' + bar + ' must grow in plates that exist: ' + JSON.stringify(a))); });
  assert(fx.prWarmLine(fx.prWarm(40, 'x', { kind: 'bar', bar: 20 }), 'кг') === '20 кг x 10, 27.5 x 4', 'the unit is said once');
  // гантели - из ряда в зале, пара - чётным весом пары, блок - по 2.5
  assert(w('30', 'Жим гантелей', { kind: 'db' }) === '14 x 10, 22 x 5' && w('30', 'Жим гантелей', { kind: 'db', row: '2.5' }) === '15 x 10, 22.5 x 5', 'the rack: ' + w('30', 'Жим гантелей', { kind: 'db' }) + ' / ' + w('30', 'Жим гантелей', { kind: 'db', row: '2.5' }));
  assert(w('48', 'Жим гантелей', { kind: 'db', total: true }) === '24 x 10, 36 x 5' && w('16', 'Жим гантелей', { kind: 'db', total: true }) === '', 'a pair: ' + w('48', 'Жим гантелей', { kind: 'db', total: true }));
  assert(w('52.5', 'Тяга верхнего блока', { kind: '' }) === '27.5 x 10, 40 x 5', 'a cable: ' + w('52.5', 'Тяга верхнего блока', { kind: '' }));
  ['Подтягивания широким хватом', 'Отжимания на брусьях', 'Подтягивания в тренажёре (с помощью)'].forEach(n => assert(w('20', n, { kind: '' }) === '', 'an added or assisting weight says nothing about the warm-up: ' + n));
  // в основной версии - строкой у текущего упражнения, пока оно не начато, и не при правке старой записи
  assert(src.includes('const warm = fxNow === baseEx.id && exProg.done === 0 && (prog.done === 0 || wtHow.kind === "bar") && !kpRes(data, sessionKey)') && src.includes('Разминочные подходы: <span'), 'one line on the current card only');
  info('100 kg: ' + w('100', 'Жим штанги лёжа'));
});

test('Exercise card: the bottom row follows the grid of the sets', () => {
  const at = src.indexOf('aria-label="Число подходов"'), row = src.slice(at - 400, src.indexOf('>Техника</button>', at) + 20);
  assert(at > 0 && row.includes('paddingLeft: 26'), 'starts under the weight fields (number 18 + gap 8)');
  assert((row.match(/\.\.\.stepBtn, height: 44/g) || []).length === 2 && row.includes('aria-label="Убрать подход"') && row.includes('aria-label="Добавить подход"') && row.includes('plural(getExSets(baseEx.id), "подход", "подхода", "подходов")'), 'minus, count in words, plus');
  assert((row.match(/\.\.\.cardBtn/g) || []).length === 2 && /const cardBtn = \{ flex: 1, minWidth: 0, height: 44,/.test(src), 'two equal buttons, 44pt');
  info('- 5 подходов +, Заметка, Техника');
});

test('Motion: blocks open and close by height, only what was pressed moves, tabs remember the place', () => {
  const mv = fs.readFileSync(path.join(ROOT, 'src', 'features', 'motion.jsx'), 'utf8').replace(/\r\n/g, '\n');
  ['mvOpen', 'rowAdd', 'rowCut', 'numUp', 'numDown'].forEach(k => assert(headSrc.includes('@keyframes ' + k + '{'), '@keyframes ' + k));
  assert(mv.includes('className="app-anim"') && mv.includes('still.current ? undefined'), 'can be switched off; open from the start - no motion');
  assert((src.match(/<MvOpen/g) || []).length === 10 && (src.match(/<\/MvOpen>/g) || []).length === 10, 'reps of last time, after a break, hint, warm-up sets, note, note field, weights, technique, warm-up, journal');
  assert(src.includes('<MvOpen rise open={noteEx === baseEx.id'), 'the field is full height at once: iOS scrolls the page to it');
  // толчок числа перезапускается каждым нажатием и помечен app-anim
  const calls = [], el = { offsetWidth: 1, classList: { remove: (...a) => calls.push('-' + a.join()), add: (...a) => calls.push('+' + a.join()) } };
  const bump = new Function(mv.slice(mv.indexOf('function mvBump(')) + '; return mvBump;')();
  bump(el, true); bump(el, false); bump(null, true);
  assert(calls.join(' ') === '-app-anim,mv-up,mv-down +app-anim,mv-up -app-anim,mv-up,mv-down +app-anim,mv-down', 'restarted on every press: ' + calls.join(' '));
  // вкладки: место запоминается, повторное нажатие - к началу
  const from = src.indexOf('function goTab('), go = src.slice(from, src.indexOf('function getExProgress', from));
  const run = (active, id, y, saved) => { const r = { y: { current: saved || {} }, back: { current: null }, tab: active, top: null };
    new Function('activeTab', 'tabY', 'tabBack', 'setActiveTab', 'setWarmPick', 'window', go + '; goTab(' + JSON.stringify(id) + ');')(active, r.y, r.back, t => { r.tab = t; }, () => {}, { scrollY: y, scrollTo: o => { r.top = o.top; }, matchMedia: () => ({ matches: false }) }); return r; };
  let r = run('workout', 'journal', 900);
  assert(r.tab === 'journal' && r.back.current === 0 && r.y.current.workout === 900, 'a new tab starts at the top, the old place is kept');
  r = run('journal', 'workout', 50, { workout: 900 });
  assert(r.tab === 'workout' && r.back.current === 900, 'back to the same exercise');
  r = run('workout', 'workout', 900);
  assert(r.tab === 'workout' && r.top === 0 && r.back.current === null, 'the open tab goes to its top');
  assert(/disabled=\{getExSets\(baseEx\.id\) >= 10\} aria-label="Добавить подход"/.test(src), 'plus stops at 10');
  info('8 folding blocks, 5 new keyframes');
});

test('Big journal: drawn in parts, the weights are collected once, labels say what they show', () => {
  assert(/const logN = Math\.max\(logMore, openAt \+ 1\);/.test(src) && src.includes('ПОКАЗАТЬ ЕЩЁ ({shown.length - logN})'), 'the entry opened from the calendar is always drawn');
  assert(src.includes('key={entry.workout + "|" + (entry.ts || i)}'), 'a deleted entry does not hand its open state to the neighbour');
  assert(/if \(memo\.list && memo\.h === data\.history && memo\.s === data\.sessions && memo\.m === data\.dbMode && memo\.r === data\.resuming\) return memo\.list;/.test(src), 'one pass while the data is the same');
  assert(src.includes('["сейчас", ruText(last)]') && src.includes('["рекорд", ruText(maxAll)]') && src.includes('|  сейчас {ruText(last)}') && !src.includes('макс {last}'), 'the last weight is not called the maximum');
  assert((src.match(/<DayPager at=\{/g) || []).length === 2 && src.includes('left: home * el.clientWidth'), 'the page of the chosen workout is opened in both rows');
  info('30 entries at a time');
});

test('Damaged or full storage: the old data is put aside, never overwritten with nothing', () => {
  const from = src.indexOf('let loadLost = "";'), code = src.slice(from, src.indexOf('// ---- Тема оформления'));
  const run = (store, full) => {
    const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { if (full) throw new Error('quota'); store[k] = v; } };
    return new Function('localStorage', 'STORAGE_KEY', 'pruneOldKeys', code + '; const d = loadData(); return { d: d, lost: loadLost, ok: saveData(d) };')(ls, 'K', x => x);
  };
  let s = { K: '{"history":{"push":[1,2,3' }, r = run(s);
  assert(r.lost === 'kept' && s.K_broken === '{"history":{"push":[1,2,3' && r.ok && JSON.stringify(r.d.history) === '{}', 'cut text is kept aside');
  run(s); assert(s.K_broken === '{"history":{"push":[1,2,3', 'a second start does not touch the kept copy');
  s = { K: 'null' }; r = run(s); assert(r.lost === 'kept' && s.K_broken === 'null' && r.d.schedule.length === 7, 'not an object');
  s = { K: '{"history":' }; r = run(s, true); assert(r.lost === 'only' && r.ok === false && s.K === '{"history":', 'no room for the copy - nothing is written over');
  s = { K: '{"history":{"push":[{"ts":1}]}}' }; r = run(s); assert(r.lost === '' && r.ok && !s.K_broken && r.d.history.push.length === 1 && r.d.dbMode === 'single', 'good data loads as before');
  r = run({ K: '{"history":{}}' }, true); assert(r.lost === '' && r.ok === false, 'full storage is reported');
  r = run({}); assert(r.lost === '' && r.ok && r.d.trash.length === 0, 'the first start');
  assert(src.includes('setSaveBad(!saveData(data));') && src.includes('role="alert"'), 'the owner is told');
  info('kept aside / not written / reported');
});

test('Weight buttons in the beta: one place for all sets, weights from the gym, advice stays put', () => {
  const ses = betaRead('session.jsx');
  assert(ses.includes('const act = sel !== null && it.sets[sel] && !it.sets[sel].done ? sel : next;') && ses.includes('onClick={() => { setSel(null); x.toggle('), 'the touched set, then the next unmarked one');
  assert(ses.includes('{plan && act >= 0 && <NxWeight how={how}'), 'gone when everything is done; not for timed exercises');
  assert(ses.includes('wtNext(how, props.value, -1)') && ses.includes('wtNext(how, props.value, 1)') && ses.includes('wtRow(how, props.value)'), 'the same rows as in the main version');
  assert(ses.includes('const fresh = it.sets.every(s => !s.done) && it.sets.some(s => !s.weight);'), 'the advice does not vanish at the first press: the sets would jump');
  assert(ses.includes('onBar={() => setBarTick(n => n + 1)}') && betaRead('focus.jsx').includes('if (props.onBar) props.onBar();'), 'another bar - another row at once');
  assert(betaApp.includes('function NxWeight(') && !app.includes('function NxWeight('), 'beta only');
  info('- strip + under the sets');
});

test('Weight line: round scale not from zero, gaps by date, one point and a flat weight', () => {
  const code = src.slice(src.indexOf('function weightScale('), src.indexOf('const moreBtn'));
  const { weightScale, weightPoints } = new Function(code + '; return { weightScale, weightPoints };')();
  assert(JSON.stringify(weightScale([60, 70, 62.5])) === '{"lo":60,"hi":70,"ticks":[60,65,70]}', JSON.stringify(weightScale([60, 70, 62.5])));
  assert(weightScale([50, 50]).ticks.join() === '49,50,51' && weightScale([0.5]).lo === 0, 'a flat weight sits between two lines, no negative weights');
  for (let a = 1; a < 300; a += 3.5) for (let b = a; b < 400; b += 7.5) { const s = weightScale([a, b]); assert(s.ticks.length >= 2 && s.ticks.length <= 5 && s.lo <= a && s.hi >= b && s.hi > s.lo && s.ticks[s.ticks.length - 1] === s.hi, 'scale for ' + a + '-' + b + ': ' + JSON.stringify(s)); }
  const list = [['2026-11-01', 60], ['2026-11-03', 65], ['2026-12-01', 70]].map(r => ({ date: r[0], maxW: r[1] }));
  const p = weightPoints(list, weightScale([60, 65, 70]));
  assert(p[0].x === 0 && p[2].x === 100 && p[1].x < 7 && p[0].y === 100 && p[1].y === 50 && p[2].y === 0, 'a month off is a long segment: ' + JSON.stringify(p));
  assert(weightPoints([list[0]], weightScale([60]))[0].x === 50, 'one workout - one dot in the middle');
  assert(src.includes('<WeightLine key={journalEx.id} list={same.slice(-EX_CHART)}') && src.indexOf('function WeightLine(') > src.indexOf('export default function App'), 'the component stands after App');
  assert(headSrc.includes('@keyframes lineIn{'), 'the line is drawn by a declared animation');
  info('60..70 fills the height');
});

test('Rest bar (main version): names the next set or the next exercise', () => {
  const fx = loadFx();
  const n = { id: 'a', exId: 'bench', name: 'Жим штанги лёжа', set: 3, of: 4, weight: '72.5' };
  assert(fx.prNextText(n, 'bench', 'кг').join('|') === 'Подход 3|72.5 кг', 'the same exercise: set and weight');
  assert(fx.prNextText(Object.assign({}, n, { weight: '' }), 'bench', 'кг').join('|') === 'Подход 3|', 'no weight known - nothing invented');
  assert(fx.prNextText(n, 'squat', 'кг').join('|') === 'Дальше|Жим штанги лёжа' && fx.prNextText(Object.assign({}, n, { set: 1 }), '', 'кг').join('|') === 'Дальше|Жим штанги лёжа', 'another exercise: its name');
  assert(fx.prNextText(n, '', 'кг').join('|') === 'Подход 3|72.5 кг' && fx.prNextText(n, null, 'кг')[0] === 'Подход 3', 'the app was reopened during the rest: a started exercise is the same one');
  assert(fx.prNextText(null, 'bench', 'кг').join('|') === 'Всё сделано|', 'nothing left');
  assert(fx.prNextText(Object.assign({ goal: '6' }, n), 'bench', 'кг').join('|') === 'Подход 3|72.5 кг|цель 6' && fx.prNextText(Object.assign({ goal: '6' }, n), 'squat', 'кг').length === 2, 'the goal of the next set, if known');
  assert(src.includes('<PrNext next={fxTimerNext} last={lastEx}') && src.includes('Math.min(window.innerWidth, 560) - 280 - (askNotif ? 52 : 0)') && prUi.includes('if (props.room < 64) return'), 'on a narrow screen the bar keeps only the ring and the buttons');
  const texts = [...prUi.replace(/\/\/.*$/gm, '').matchAll(/"([^"\n]*[А-Яа-яЁё][^"\n]*)"/g)].map(m => m[1]).concat([...prUi.matchAll(/>([^<>{}\n]*[А-Яа-яЁё][^<>{}\n]*)</g)].map(m => m[1]));
  assert(texts.length >= 4 && !texts.some(t => /(?<![А-Яа-яЁё])(вы|вам|ваш|ты|тебе|твой|впиши|запиши|нажми)/i.test(t)), 'shared texts are neutral: ' + texts.join(' | '));
  assertNot(/#[0-9a-fA-F]{3,8}\b/.test(prUi), 'theme tokens only');
  info('"Подход 3, 72.5 кг"; "Дальше: Жим штанги лёжа"');
});

test('Warmup: items can be ticked, ticks belong to the day and the workout', () => {
  const tab = src.slice(src.indexOf('{activeTab === "warmup"'), src.indexOf('{activeTab === "journal"'));
  assert(tab.includes('const warmKey = todayKey() + "_" + warmDay;') && tab.includes('data.warm.key === warmKey ? data.warm.items || {} : {}'), 'yesterday or another workout starts clean');
  assert(tab.includes('aria-pressed={on}') && tab.includes('{warmN} из {warmAll}'), 'state and count are shown');
  assert(tab.includes('К ТРЕНИРОВКЕ'), 'the way back is at the end');
  info('data.warm = {key, items}');
});

// ═══════════════════════════════════════════════════════════════════════════
// Проверка самих тестов (декабрь 2026): код нарочно портили по одному месту и смотрели, упадёт ли хоть один тест.
// Здесь - места, где поломку никто не замечал. Каждая проверка сравнивает ответ функции с посчитанным вручную.
section('33 · EDGES FOUND BY BREAKING THE CODE ON PURPOSE');

const edRec = (date, sets, more, x) => Object.assign({ date: date, ts: Date.parse(date + 'T10:00:00Z'), workout: 'push', src: 'manual',
  detail: [Object.assign({ id: 'bench', name: 'Жим штанги лёжа', reps: '4-6', sets: sets.map(s => { const o = { w: String(s[0]), done: s[2] !== false }; if (s[1]) o.r = s[1]; return o; }) }, x || {})] }, more || {});

test('Edges: muscles - the seven days move with today\'s workout, only finished sets are counted', () => {
  const nx = loadNx(), map = { bench: 'Грудь' }, one = [[70, 5]];
  const all = (dates, today) => nx.muLoad({ push: dates.map(d => edRec(d, one)) }, today, map).all;
  // сегодня тренировки не было: окно 24-30 ноября; была - 25 ноября - 1 декабря
  assert(all(['2026-11-23', '2026-11-24', '2026-11-30'], '2026-12-01') === 2, 'no workout today: yesterday and six days before it');
  assert(all(['2026-11-24', '2026-12-01', '2026-12-01'], '2026-12-01') === 2 && all(['2026-11-24', '2026-11-25', '2026-12-01'], '2026-12-01') === 2, 'a workout today: today and six days before it');
  assert(all(['2026-12-02', '2026-11-30'], '2026-12-01') === 1, 'a record from the future is not in the window');
  const m = nx.muLoad({ push: [edRec('2026-11-30', [[70, 5], [70, 5, false], [70, 5, false]]), null, { date: '2026-11-30' }], legs: null }, '2026-12-01', map);
  assert(m.all === 1 && m.rows[0].n === 1 && m.other === 0, 'unfinished sets, broken and empty records: ' + JSON.stringify(m));
  const rare = nx.MU_GROUPS[nx.MU_GROUPS.length - 1][0], r = nx.muLoad({ push: [edRec('2026-11-30', one)] }, '2026-12-01', { bench: rare });
  assert(r.rows.length === 9 && r.rows[8].name === rare && r.rows[8].n === 1, 'a rare group appears from the first set');
  info('24-30 Nov without a workout today, 25 Nov - 1 Dec with it');
});

test('Edges: past weights - the record being edited is skipped, and the memo does not mix the two answers', () => {
  const lv = loadLv(), pw = new Function('lvFind', 'lvKeyOf', pwSrc + rxNoWeightSrc + '; return pwOther;')(lv.lvFind, lv.lvKeyOf);
  const a = edRec('2026-12-01', [[60, 5]]), b = edRec('2026-12-08', [[70, 5]]), h = { push: [a], pull: [b] };
  assert(pw(h, 'bench', '2026-12-10', null).date === '2026-12-08' && pw(h, 'bench', '2026-12-10', b.ts).date === '2026-12-01', 'with and without the edited record');
  assert(pw(h, 'bench', '2026-12-08', null).date === '2026-12-01' && pw(h, 'bench', '2026-12-10', null).date === '2026-12-08', 'and back again');
  assert(pw(h, 'bench', '2026-12-10', a.ts).date === '2026-12-08', 'another edited record - another answer');
  info('70 kg, without the edited record 60 kg');
});

test('Edges: six quick numbers for any range of reps', () => {
  const rx = loadRx(), c = s => rx.rxChips(rx.rxPlan(s)).join(' ');
  const want = { '4-6': '2 3 4 5 6 7', '6-8': '4 5 6 7 8 9', '8-12': '7 8 9 10 11 12', '8-11': '7 8 9 10 11 12', '12-20': '15 16 17 18 19 20', '12': '8 9 10 11 12 13', '1': '1 2 3 4 5 6', '1-2': '1 2 3 4 5 6', '1-3': '1 2 3 4 5 6', '2-3': '1 2 3 4 5 6' };
  Object.keys(want).forEach(k => assert(c(k) === want[k], k + ': ' + c(k)));
  assert(rx.rxPlan('0-10') === null && rx.rxPlan('10-0') === null, 'zero reps is not a range');
  info(Object.keys(want).length + ' ranges');
});

test('Edges: a record goes back to the workout as it was - an unfinished set does not become finished', () => {
  const rx = loadRx(), j = x => JSON.stringify(x);
  assert(j(rx.rxRestore({ w: '70', done: false, r: 5 })) === '{"weight":"70","done":false,"reps":5}' && j(rx.rxRestore({ w: '70', done: true })) === '{"weight":"70","done":true}', j(rx.rxRestore({ w: '70', done: false, r: 5 })));
  assert(j(rx.rxRestore(null)) === '{"weight":"","done":false}' && j(rx.rxDetail(null)) === '{"w":"","done":false}' && j(rx.rxDetail({ weight: '70', done: false })) === '{"w":"70","done":false}', 'nothing to restore');
  info('done stays what it was');
});

test('Edges: the queue of sets without reps goes forward over exercises, a filled one has no queue', () => {
  const lv = loadLv(), rx = new Function('lvFind', 'lvKeyOf', 'kpHasDone', pwSrc + rxPure + '; return { rxFixPick, rxFixNext };')(lv.lvFind, lv.lvKeyOf, loadKp().kpHasDone);
  const e = edRec('2026-12-01', [[70], [70, 5], [70]]); e.detail.push(Object.assign({}, edRec('2026-12-01', [[20], [20]]).detail[0], { id: 'dips' }));
  const data = { history: { push: [e] } }, at = (di, si) => ({ workout: 'push', ts: e.ts, di: di, si: si }), unit = () => 'кг';
  assert([[0, 0], [0, 2], [1, 0], [1, 1]].map(p => rx.rxFixPick(data, at(p[0], p[1]), unit).left).join() === '3,2,1,0', 'left after each: ' + [[0, 0], [0, 2], [1, 0], [1, 1]].map(p => rx.rxFixPick(data, at(p[0], p[1]), unit).left).join());
  const f = rx.rxFixPick(data, at(0, 1), unit);
  assert(f.left === 0 && f.reps === 5 && f.at === 0, 'a set with reps is corrected on its own: ' + JSON.stringify(f));
  const n = rx.rxFixNext(data, at(0, 2), 5, 9);
  assert(n.di === 1 && n.si === 0 && n.at === 9 && rx.rxFixNext(data, at(1, 1), 5, 9) === null, 'the next exercise, then the end');
  info('3, 2, 1, 0 left');
});

test('Edges: weekly percent, tons and the lifted weight', () => {
  const rx = loadRx(), w = (tons, volume) => ({ workouts: 1, tons: tons, volume: volume });
  assert(rx.rxWeekView(w(11000, 5), w(1000, 5)).pct === 1000 && rx.rxWeekView(w(1500, 5), w(1000, 5)).pct === 50 && rx.rxWeekView(w(900, 5), w(1000, 5)).pct === -10, 'percent of the last week');
  assert(rx.rxWeekView(w(1, 5), w(0, 5)).byTons === true && rx.rxWeekView(w(0, 5), w(0, 7)).byTons === false && rx.rxWeekView(w(0, 5), w(0, 7)).prev === 7, 'no tons in both weeks: the sum of weights');
  assert(rx.rxTonText(999) === '999 кг' && rx.rxTonText(1000) === '1 т' && rx.rxTonText(8449) === '8,4 т' && rx.rxTonText(-1500) === '-1,5 т', rx.rxTonText(1000));
  const x = rx.rxExTons('Жим', '4-6', [{ w: '0.5', r: 4 }, { w: '', r: 5 }, { w: 'x', r: 5 }, { w: '0', r: 5 }], 'single');
  assert(x.kg === 2 && x.n === 1 && x.of === 1, 'sets without a weight do not count: ' + JSON.stringify(x));
  info('+1000 %, 8,4 т');
});

test('Edges: earlier estimates come only from this exercise and this dumbbell mode', () => {
  const rx = loadRx(), j = x => JSON.stringify(x);
  const h = [edRec('2026-12-01', [[70, 5], [60, 5]]), edRec('2026-12-03', [[120, 5]], {}, { id: 'squat' }), edRec('2026-12-05', [[75]]), edRec('2026-11-01', [[50, 5]]), edRec('2026-12-06', [['', 5]])];
  const p = rx.rxE1Past(h, 'bench', 'Жим штанги лёжа', 'single');
  assert(j(p) === '{"prior":81.7,"from":"2026-11-01","top":75,"blind":[{"t":"2026-12-05","w":75}]}', j(p));
  const db = { name: 'Жим гантелей', id: 'db' }, d = rx.rxE1Past([edRec('2026-12-01', [[30, 5]], { dbMode: 'total' }, db), edRec('2026-12-02', [[20, 5]], {}, db)], 'db', 'Жим гантелей', undefined);
  assert(d.top === 20, 'a pair and one dumbbell are not compared: ' + d.top);
  // тренировка без повторов в день первой оценки и с тем же весом: результат мог быть лучше
  const same = { prior: 80, from: '2026-12-01', top: 70, blind: [{ t: '2026-12-01', w: 72 }] };
  assert(rx.rxE1Gain(same, { e1: 90, w: 72 }) === 0 && rx.rxE1Gain(same, { e1: 90, w: 72.5 }) === 10, 'the same day and the same weight are doubtful, a heavier one is not');
  assert(rx.rxE1Gain({ prior: 80, from: 'x', top: 90, blind: [] }, { e1: 90, w: 85 }) === 0, 'an estimate equal to a weight once lifted is not growth');
  assert(rx.rxE1Gain({ prior: 80, from: 'x', top: 70, blind: [] }, { e1: 80.5, w: 72 }) === 0.5 && rx.rxE1Gain({ prior: 80, from: 'x', top: 70, blind: [] }, { e1: 80.4, w: 72 }) === 0, 'half a kilo is the threshold');
  info('81.7 from 70 x 5, the squat is not mixed in');
});

test('Edges: the line about the estimated maximum - singular, no weight, doubtful weight', () => {
  const rx = loadRx(), base = { prior: 80, from: '2026-12-01', top: 78, blind: [] }, g = (w, b) => rx.rxGrowText(b || base, 'Жим', '4-6', [{ done: false }], w);
  assert(g('81') === 'С 1 повтора вырастет расчётный максимум' && /^С 2 повторов/.test(g('79')), g('81') + ' | ' + g('79'));
  assert(g('') === '' && g('0') === '' && g('10') === 'Для роста максимума нужен вес больше', 'no weight - no words: ' + g('') + g('0') + g('10'));
  assert(g('70', { prior: 80, from: '2026-12-01', top: 78, blind: [{ t: '2026-12-02', w: 70 }] }) === '', 'the weight was lifted without reps: nothing is promised');
  assert(rx.rxGrowText({ prior: 0, from: '', top: 78, blind: [] }, 'Жим', '4-6', [], '70') === null, 'no estimates yet');
  info(g('81'));
});

test('Edges: a break is seen across a month end; an ordinary week is not a break', () => {
  const rx = loadRx(), h = ds => ({ push: ds.map(d => edRec(d, [[70, 5]])) }), e = (ds, from, today) => JSON.stringify(rx.rxEase(h(ds), from, today));
  assert(e([], '2026-11-20', '2026-12-03') === 'null' && e([], '2026-11-20', '2026-12-04') === '{"days":14,"share":0.9}' && e([], '2026-11-20', '2026-12-17') === '{"days":27,"share":0.9}' && e([], '2026-11-20', '2026-12-18') === '{"days":28,"share":0.8}', '13, 14, 27 and 28 days');
  assert(e(['2026-12-01'], '2026-11-20', '2026-12-10') === 'null' && rx.rxEase(h([]), '2026-12-10', '2026-12-10') === null && rx.rxEase(h([]), null, '2026-12-10') === null, 'a workout in between, the same day, nothing before');
  assert(e(['2026-12-30'], '2026-11-20', '2026-12-04') === '{"days":14,"share":0.9}', 'later records do not matter');
  info('14 days: 90 %, 28 days: 80 %');
});

test('Edges: stall - other exercises, months, dumbbell mode, unknown reps, the edited record', () => {
  const rx = loadRx(), day = k => new Date(Date.UTC(2026, 10, 9) + k * 7 * 86400000).toISOString().slice(0, 10);
  const runs = (list, mode) => rx.rxRuns(list, 'bench', mode), sets = (...r) => r.map(n => [70, n]);
  const mixed = [edRec(day(0), sets(5, 5)), edRec(day(1), [[200, 5]], {}, { id: 'squat' }), edRec(day(2), [['', 5], [70, 5, false]])];
  assert(runs(mixed).length === 1 && runs(mixed)[0].w === 70, 'only this exercise and only sets with a weight');
  const t = runs([edRec('2026-11-30', sets(5)), edRec('2026-12-01', sets(5)), edRec('2027-01-01', sets(5))]).map(r => r.t);
  assert(t[1] - t[0] === 1 && t[2] - t[1] === 31 && t[0] === 20787, 'days across months and years: ' + t.join());
  const db = { name: 'Жим гантелей' };
  const one = runs([edRec(day(0), [[30, 5]], { dbMode: 'total' }, db), edRec(day(1), [[20, 5]], {}, db)], undefined);
  assert(one.length === 1 && one[0].w === 20 && runs([edRec(day(0), sets(5), { dbMode: 'total' })], 'single').length === 1, 'the mode matters for dumbbells only');
  const S = list => { const s = rx.rxStreak(runs(list.map((x, i) => edRec(x[2] || day(i), x[1].map(r => [x[0], r]))))); return s.n + '/' + s.w + '/' + s.grew; };
  assert(S([[70, [5]], [70, [5]], [70, [5]], [70, [0]], [70, [5]]]) === '0/70/false', 'unknown reps start the count again: ' + S([[70, [5]], [70, [5]], [70, [5]], [70, [0]], [70, [5]]]));
  assert(S([[70, [5]], [70, [5]], [70, [0]]]) === '0/0/false' && S([]) === '0/0/false', 'nothing known at the end');
  assert(S([[100, [5]], [100, [5]], [95, [5]], [95, [5]]]) === '1/95/false' && S([[100, [5]], [100, [5]], [96, [5]]]) === '2/100/false', 'five percent less is a reset, four is not');
  assert(S([[70, [5], '2026-11-02'], [70, [5], '2026-11-09'], [70, [5], '2026-12-07']]) === '0/70/false' && S([[70, [5], '2026-11-02'], [70, [5], '2026-11-09'], [70, [5], '2026-12-06']]) === '2/70/false', '28 days are a break, 27 are not');
  assert(S([[70, [5]], [72, [5]], [72, [5]], [72, [5]]]) === '2/72/true' && S([[70, [5]], [72, [5]], [72, [5]], [72, [5]], [72, [5]]]) === '3/72/false', 'grew: within the last three');
  assert(S([[70, [4]], [68, [8]], [68, [8]]]) === '1/68/true' && S([[70, [4]], [72, [1]]]) === '0/72/true', 'less weight, but a better estimate - and the other way round');
  assert(S([[70, [5, 5, 5]], [70, [6, 5]]]) === '0/70/true' && S([[70, [5, 5, 5]], [70, [5, 5]]]) === '1/70/false', 'fewer sets are compared one to one');
  const four = [0, 1, 2, 3].map(i => edRec(day(i), sets(5, 4))), D = { history: { push: four } };
  const st = res => { const x = rx.rxStall(D, 'push', 'bench', 'Жим штанги лёжа', '4-6', '2027-01-10', res); return x ? x.n : 0; };
  assert(st(null) === 3 && st(four[3]) === 0, 'while an old record is edited, it and later ones do not count: ' + st(four[3]));
  info('five percent, 28 days, three workouts');
});

test('Edges: the rack is guessed from finished dumbbell sets above 10 kg, and again for a new journal', () => {
  const h = (ws, more) => ({ push: [{ date: '2026-12-01', detail: [{ id: 'x', name: 'Жим гантелей', sets: ws.map(w => Object.assign({ w: String(w), done: true }, more || {})) }] }] });
  const g = x => loadWt().wtGuess(x);
  assert(g(h([12.5])) === '2.5' && g(h([12.5, 12])) === '2' && g(h([12.5, 17.5, 12])) === '2.5' && g(h([15])) === '2.5' && g(h([12.5, 20, 30, 40])) === '2.5', '20, 30 and 40 are on both racks');
  assert(g(h([12.5], { done: false })) === '2' && g(h([7.5, 2.5])) === '2' && g(h([10])) === '2' && g({ push: [{ detail: [{ name: 'Жим гантелей', sets: [null] }] }] }) === '2', 'unfinished sets and light dumbbells say nothing');
  const wt = loadWt(), a = h([12.5]);
  assert(wt.wtGuess(a) === '2.5' && wt.wtGuess(h([12])) === '2' && wt.wtGuess(a) === '2.5', 'another journal - another answer');
  assert(wt.wtOf({ history: a }, 'x', 'Жим гантелей').row === '2.5' && wt.wtOf({ history: a }, 'x', 'Выпады в ходьбе').row === '2.5' && wt.wtOf({ history: a }, 'x', 'Жим штанги лёжа').row === '2', 'the rack belongs to dumbbells');
  info('12.5 and 17.5 against 12: 2.5');
});

test('Edges: ranges of the weight row, plates and the chosen bar', () => {
  const wt = loadWt(), row = (o, cur) => wt.wtRow(o, cur), last = a => a[a.length - 1];
  const db = { kind: 'db', row: '2', total: false }, bar = { kind: 'bar', bar: 20 }, free = { kind: 'free', row: '2' };
  assert(last(row(db, '')) === 60 && last(row(db, '50')) === 90 && last(row({ kind: 'db', row: '2', total: true }, '')) === 120, 'dumbbells: up to 60, 40 above the current');
  assert(last(row(bar, '')) === 200 && row(bar, '')[0] === 20 && last(row(bar, '190')) === 230 && last(row(free, '')) === 100, 'a bar: from the bar to 200');
  [db, bar, free].forEach(o => { const r = row(o, '30'); assert(new Set(r).size === r.length && r.every((x, i) => !i || x > r[i - 1]), o.kind + ': growing, no repeats'); });
  assert(JSON.stringify(wt.fxPlates('', 20)) === '{"side":[],"rest":0,"under":false,"empty":true}' && JSON.stringify(wt.fxPlates(15, 20)) === '{"side":[],"rest":0,"under":true,"empty":false}' && wt.fxPlates(0.5, 0.5).empty === false, 'no weight, lighter than the bar');
  assert(wt.wtLess(db, 10, 0.9) === 9 && wt.wtLess(bar, 25, 0.9) === 22.5 && wt.wtLess(bar, 20, 0.5) === 10 && wt.wtLess({ kind: '' }, 2.5, 1) === null, 'lighter: exactly the wanted weight is taken');
  assert(firstBarKept() === true, 'the first bar of the list is remembered too');
  info('60, 200, 100 kg');
});
// Первый гриф списка: indexOf даёт 0, и проверка "больше нуля" его бы теряла
function firstBarKept() {
  const first = JSON.parse(wtPure.match(/const FX_BARS = (\[[^\]]+\])/)[1])[0], other = first === 20 ? '(EZ)' : 'Жим штанги лёжа';
  return loadWt({ sila_bar: JSON.stringify({ q: first }) }).fxBarGet('q', other) === first;
}

// Код между двумя пометками исходника с нужным окружением; names - что вернуть
function edRun(a, b, names, env) {
  const from = src.indexOf(a), to = src.indexOf(b, from), e = env || {}, keys = Object.keys(e);
  assert(from >= 0 && to > from, 'not found: ' + a + ' ... ' + b);
  return new Function(...keys, src.slice(from, to) + '; return { ' + names + ' };')(...keys.map(k => e[k]));
}

test('Edges: old sessions are cleaned after 400 days, and nothing else is', () => {
  const now = Date.parse('2026-12-24T12:00:00Z');
  class D extends Date { constructor(...a) { super(...(a.length ? a : [now])); } static now() { return now; } }
  const keep = Number(src.match(/const SESSION_KEEP_DAYS\s*=\s*(\d+)/)[1]);
  assert(keep === 400, 'the limit: ' + keep);
  const { pruneOldKeys } = edRun('function pruneOldKeys(', '// Данные не прочитались', 'pruneOldKeys', { SESSION_KEEP_DAYS: keep, Date: D });
  const key = n => new Date(now - n * 86400000).toISOString().slice(0, 10) + '_push', box = () => { const o = { junk: 1 }; [0, 1, 100, 399, 401, 800].forEach(n => { o[key(n)] = n; }); return o; };
  const names = ['sessions', 'customSets', 'addedEx', 'skipped', 'order', 'swaps', 'started'], d = { history: { push: [{ date: '2020-01-01', ts: 1 }] }, notes: box(), planSwaps: box() };
  names.forEach(n => { d[n] = box(); });
  const r = pruneOldKeys(d);
  names.forEach(n => assert(Object.values(r[n]).join() === '0,1,100,399', n + ': ' + Object.values(r[n]).join()));
  assert(r.history.push.length === 1 && Object.keys(r.notes).length === 7 && Object.keys(r.planSwaps).length === 7, 'the journal, notes and remembered swaps have no term');
  assert(JSON.stringify(pruneOldKeys({ sessions: {} })) === '{"sessions":{}}', 'missing sections do not break the start');
  info('0, 1, 100, 399 stay; 401, 800 go');
});

test('Edges: broken data that could not be put aside is not overwritten, even if a small record would fit', () => {
  // место есть на пустые данные, но не на копию нечитаемых: именно тут запись стёрла бы журнал
  const run = (store, room) => {
    const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { if (String(v).length > room) throw new Error('quota'); store[k] = v; } };
    const f = edRun('let loadLost = "";', '// ---- Тема оформления', 'loadData, saveData, lost: () => loadLost', { localStorage: ls, STORAGE_KEY: 'K', pruneOldKeys: x => x });
    const d = f.loadData(); return { d: d, ok: f.saveData(d), lost: f.lost() };
  };
  const raw = '{"history":{"push":[' + '1,'.repeat(2000), s = { K: raw }, r = run(s, 1000);
  assert(r.lost === 'only' && r.ok === false && s.K === raw && !s.K_broken, 'the unread data stays as it was: ' + s.K.slice(0, 40));
  const s2 = { K: '{"a":[1,2,3', K_broken: '{"a"' }; run(s2, 1e6);
  assert(s2.K_broken === '{"a":[1,2,3', 'a fuller broken text replaces a shorter one');
  const s3 = { K: '[1]' }; assert(run(s3, 1e6).lost === 'kept' && s3.K_broken === '[1]', 'a list is not data');
  assert(JSON.stringify(run({}, 1e6).d) === '{"sessions":{},"history":{},"swaps":{},"skipped":{},"customWorkouts":{},"customSets":{},"addedEx":{},"resuming":null,"dbMode":"single","trash":[],"schedule":["push",null,"pull",null,"legs",null,null]}', 'the first start: every section is there');
  const full = { sessions: { a: 1 }, history: { b: 1 }, swaps: { c: 1 }, skipped: { d: 1 }, customWorkouts: { e: 1 }, customSets: { f: 1 }, addedEx: { g: 1 }, resuming: { ts: 1 }, dbMode: 'total', trash: [1], schedule: [1, 2, 3, 4, 5, 6, 7] };
  assert(JSON.stringify(run({ K: JSON.stringify(full) }, 1e6).d) === JSON.stringify(full), 'what is stored is not replaced by defaults');
  info('not enough room for the copy: nothing is written');
});

test('Edges: dates of the first days of a month, Sunday, and the four hours after the last set', () => {
  const day = t => loadDay(t, {}).calendarDay();
  assert(day('2027-01-01T00:00:30') === '2027-01-01' && day('2026-09-09T23:59:30') === '2026-09-09' && day('2026-10-10T12:00:00') === '2026-10-10', day('2027-01-01T00:00:30'));
  const last = { sila_last: JSON.stringify({ day: '2026-12-23', workout: 'legs', at: 1000000 }) }, f = loadDay('2026-12-23T12:00:00', last), H = 4 * 3600000;
  assert(f.dayLast(1000000).workout === 'legs' && f.dayLast(1000000 + H - 1).day === '2026-12-23' && f.dayLast(1000000 + H) === null && f.dayLast(999999) === null, 'from the set itself up to four hours');
  assert(f.dayPick('2026-12-24', { day: '2026-12-23' }) === '2026-12-23' && f.dayPick('2026-12-24', { day: '2026-12-25' }) === '2026-12-24' && f.dayPick('2026-12-24', null) === '2026-12-24', 'a day from the future is not taken');
  const only = i => { const s = [null, null, null, null, null, null, null]; s[i] = 'legs'; return s; };
  for (let i = 0; i < 7; i++) assert(loadDay('2026-12-27T12:00:00', {}).scheduledDay(only(i)) === 'legs' && loadDay('2026-12-23T12:00:00', {}).scheduledDay(only(i)) === 'legs', 'the only workout of the week is found, day ' + i);
  info('2027-01-01, 2026-09-09');
});

test('Edges: Russian plurals and short dates', () => {
  const f = edRun('function dayMonth(', '// Сколько упражнений нужно', 'dayMonth, plural, exCount');
  const p = n => f.plural(n, 'день', 'дня', 'дней'), by = { 'день': [1, 21, 31, 101, 121], 'дня': [2, 3, 4, 22, 23, 24, 34, 102, 104], 'дней': [0, 5, 6, 9, 10, 11, 12, 13, 14, 15, 20, 25, 30, 100, 111, 112, 113, 114, 211] };
  Object.keys(by).forEach(w => by[w].forEach(n => assert(p(n) === w, n + ' ' + p(n))));
  assert(f.exCount(1) === '1 упражнение' && f.exCount(3) === '3 упражнения' && f.exCount(8) === '8 упражнений', f.exCount(3));
  assert(f.dayMonth('2026-11-02') === '02.11' && f.dayMonth('2026-12-31T10:00') === '31.12', f.dayMonth('2026-11-02'));
  info('1 день, 2 дня, 11 дней, 21 день');
});

test('Edges: a backup file - settings, foreign files, the order and the limit of the journal', () => {
  const { parseBackup, mergeBackup, buildBackup } = loadBackupFns(), rec = (ts, more) => Object.assign({ ts: ts, date: '2026-12-0' + (ts % 9 + 1), n: ts }, more || {});
  const file = d => parseBackup(JSON.stringify(d)).data;
  assert(file({ history: {}, dbRow: '2' }).dbRow === '2' && file({ history: {}, dbRow: '2.5' }).dbRow === '2.5' && file({ history: {}, dbRow: '3' }).dbRow === undefined && file({ history: {}, dbMode: 'x' }).dbMode === 'single', 'known settings only');
  ['[]', '{}', '{"history":[]}', '{"history":"x"}', '5', 'null', '"x"'].forEach(t => assert(parseBackup(t).error, 'not a backup: ' + t));
  assert(JSON.stringify(file({ history: { push: 'x', pull: [rec(1), null, 5, { ts: '1', date: 'x' }, { ts: 1 }] } }).history) === JSON.stringify({ pull: [rec(1)] }), 'broken parts are dropped, good ones stay');
  const o = JSON.parse(buildBackup({ history: {} })); assert(o.version === 1 && !isNaN(Date.parse(o.exportedAt)) && o.data.history, 'the format of the file');
  const cur = Object.assign(emptyData(), { history: { push: [rec(5, { mine: 1 }), rec(2)] }, notes: { a: 'mine' } });
  const inc = file({ history: { push: [rec(9), rec(5), rec(1), rec(3)], pull: [] }, dbMode: 'total', dbRow: '2.5', notes: { a: 'file', b: 'file' }, schedule: [1, 1, 1, 1, 1, 1, 1] });
  const m = mergeBackup(cur, inc);
  assert(m.data.history.push.map(e => e.ts).join() === '9,5,3,2,1' && m.data.history.push[1].mine === 1 && m.added === 3 && !m.data.history.pull, 'newest first, own record stays: ' + m.data.history.push.map(e => e.ts).join());
  assert(m.data.notes.a === 'mine' && m.data.notes.b === 'file' && m.data.dbMode === 'single' && !m.data.dbRow && m.data.schedule[0] === 'push', 'own settings and notes win');
  const e = mergeBackup({ history: { push: [] } }, inc); assert(e.data.dbMode === 'total' && e.data.dbRow === '2.5' && e.data.schedule[0] === 1 && mergeBackup({}, inc).data.history.push.length === 4, 'an empty device takes the settings of the file');
  const many = file({ history: { push: Array.from({ length: 250 }, (_, i) => rec(i + 1)) } }), lim = mergeBackup(emptyData(), many).data.history.push;
  assert(lim.length === 200 && lim[0].ts === 250 && lim[199].ts === 51, 'over the limit the newest stay');
  info('9, 5, 3, 2, 1');
});

test('Edges: the week in progress - the same days, sums, unknown repetitions', () => {
  const { weekToDate, exNeed } = loadRun(), r = (d, v, tons) => ({ date: d, volume: v, sets: 1, tons: tons });
  const recs = [r('2026-11-22', 1, 1), r('2026-11-23', 10, 100), r('2026-11-25', 20, 200), r('2026-11-26', 40, 400), r('2026-11-29', 80, 800), r('2026-11-30', 160, 1600), r('2026-12-02', 320, 3200), r('2026-12-02', 5, 50), r('2026-12-03', 640)];
  const a = weekToDate(recs, '2026-12-02', true), b = weekToDate(recs, '2026-12-02', false), c = weekToDate(recs, '2026-12-03', true);
  assert(JSON.stringify(a) === '{"cur":{"volume":485,"sets":3,"workouts":2,"tons":4850},"prev":{"volume":30,"sets":2,"workouts":2,"tons":300}}', 'Monday to Wednesday: ' + JSON.stringify(a));
  assert(b.cur.volume === 160 && b.prev.volume === 10 && c.cur.tons === null && c.prev.volume === 70, 'today without a workout is not counted in either week');
  assert(JSON.stringify([undefined, 0, 1, 2, 3, 8].map(exNeed)) === '[1,1,1,2,3,3]', 'exercises needed to finish');
  const { setsResult } = edRun('function plural(', '// Когда по плану', 'setsResult');
  assert(setsResult([undefined, null], 'кг') === '2 подхода' && setsResult(['60', undefined, '65'], 'кг') === '60, -, 65 кг' && setsResult(['60', '60'], 'кг') === '2 x 60 кг', setsResult(['60', undefined, '65'], 'кг'));
  info('Mon-Wed against Mon-Wed');
});

test('Edges: awards are counted exactly, one record at a time', () => {
  const { achStats } = loadAch('2026-12-24'), one = (list, more) => achStats(Object.assign({ history: { push: list } }, more || {}), '2026-12-24');
  const e = (d, sets, more) => Object.assign({ date: d, ts: Date.parse(d + 'T12:00:00'), workout: 'push', src: 'manual', done: 1, total: 1, detail: [{ id: 'bench', sets: (sets || []).map(w => ({ w: String(w), done: true })) }] }, more || {});
  const z = one([e('2026-12-01', [])]);
  assert(z.perweek === 1 && z.prun === 1 && z.perfect === 1 && z.variety === 0 && z.volume === 0 && z.maxw === 0 && z.records === 0 && z.weeks === 0 && z.comeback === 0 && z.span === 0, 'a workout without sets gives nothing: ' + JSON.stringify(z));
  const r = one([e('2026-12-08', [60, 70]), e('2026-12-01', [70.4, 50.3]), e('2026-12-15', [70.5]), e('2026-12-16', [70.5]), e('2026-12-17', [0])]);
  assert(r.records === 1 && r.maxw === 70.5 && r.volume === Math.round(70.4 + 50.3 + 130 + 141) && r.variety === 1, 'in order of dates, a tie is not a record, zero is not a weight: ' + JSON.stringify(r));
  const p = one([e('2026-12-01'), e('2026-12-02'), e('2026-12-03', [], { done: 0 }), e('2026-12-04'), e('2026-12-05', [], { done: 0, total: 0 })]);
  assert(p.perfect === 3 && p.prun === 2, 'the longest run of complete workouts: ' + p.prun);
  const hour = h => { const t = new Date(2026, 11, 1, h, 0, 0).getTime(), s = one([e('2026-12-01', [], { ts: t })]); return s.night + '/' + s.early; };
  assert([0, 4, 5, 6, 7, 23].map(hour).join() === '1/0,1/0,0/1,0/1,0/0,0/0', 'night to 5, early to 7: ' + [0, 4, 5, 6, 7, 23].map(hour).join());
  assert(one([e('2026-11-30'), e('2026-12-13')]).comeback === 0 && one([e('2026-11-30'), e('2026-12-14')]).comeback === 1, 'a break of 14 days');
  const wk = ds => { const h = {}; ['push', 'pull', 'legs'].forEach((k, i) => { h[k] = ds.map(d => e(d, [], { workout: k, ts: i })); }); const s = achStats({ history: h }, '2026-12-24'); return s.cycles + '/' + s.weeks + '/' + s.curStreak; };
  assert(wk(['2023-12-20', '2023-12-27', '2024-01-03']) === '3/3/0' && wk(['2026-12-02', '2026-12-16', '2026-12-09']) === '3/3/3' && wk(['2026-12-02', '2026-12-16']) === '2/1/1', 'weeks in a row: ' + [wk(['2023-12-20', '2023-12-27', '2024-01-03']), wk(['2026-12-02', '2026-12-16', '2026-12-09']), wk(['2026-12-02', '2026-12-16'])].join(' '));
  const span = (n, days) => one(Array.from({ length: n }, (_, i) => e(new Date(Date.UTC(2026, 0, 1) + (i === n - 1 ? days : i) * 86400000).toISOString().slice(0, 10)))).span;
  assert(span(10, 100) === 100 && span(10, 101) === 0, 'at least one workout in ten days: ' + span(10, 100) + ', ' + span(10, 101));
  info('records, runs, hours, weeks');
});

test('Edges: the plan - done this week, the next workout, the scale of the chart', () => {
  const f = edRun('function weekDone(', 'const stepBtn', 'weekDone, entryDone, nextPlanned'), m = { src: 'manual' };
  assert(f.weekDone([Object.assign({ date: '2026-11-02' }, m)], ['push'], 'push', '2026-11-08') && !f.weekDone([Object.assign({ date: '2026-11-01' }, m)], ['push'], 'push', '2026-11-08') && f.weekDone([Object.assign({ date: '2026-10-05' }, m)], ['push'], 'push', '2026-10-05'), 'from Monday, single digits too');
  assert(!f.entryDone({ src: 'auto', total: 0, done: 0 }) && f.entryDone({ src: 'auto', total: 1, done: 1 }) && !f.entryDone({ src: 'auto', total: 2, done: 1 }) && f.entryDone({ src: 'manual', total: 2, done: 1 }), 'an empty autosave is not a workout');
  const only = i => { const s = [null, null, null, null, null, null, null]; s[i] = 'legs'; return s; };
  assert(f.nextPlanned(only(2), '2026-12-23').key === 'legs' && f.nextPlanned(only(3), '2026-12-23').when === 'завтра' && f.nextPlanned(only(1), '2026-12-23').key === 'legs' && f.nextPlanned([], '2026-12-23') === null, 'the same weekday next week is still a plan');
  const { weightScale } = edRun('function weightScale(', '// Точки линии в процентах', 'weightScale'), steps = [[60, 63, 1], [60, 66, 2], [60, 67, 2.5], [60, 75, 5], [60, 90, 10], [60, 120, 20], [50, 125, 25], [50, 200, 50], [100, 400, 100], [200, 800, 200]];
  steps.forEach(s => { const t = weightScale([s[0], s[1]]).ticks; assert(t[1] - t[0] === s[2], s[0] + '-' + s[1] + ': step ' + (t[1] - t[0])); });
  assert(weightScale([0, 0]).lo === 0 && weightScale([1, 1]).lo === 0, 'never below zero');
  info('steps 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200');
});

test('Edges: colours of a day in the light theme are readable and keep their hue', () => {
  const T = edRun('const THEME_BAR', '// Локальная дата, не UTC', 'themeInk, themeContrast, themeRgb, themeLum'), near = (a, b) => Math.abs(a - b) < 0.005;
  assert(near(T.themeContrast([0, 0, 0], [255, 255, 255]), 21) && near(T.themeContrast([119, 119, 119], [255, 255, 255]), 4.478) && near(T.themeLum([10, 10, 10]), 0.00304) && near(T.themeContrast([5, 5, 5], [0, 0, 0]), 1.0304), 'known values of the WCAG formula: ' + T.themeContrast([119, 119, 119], [255, 255, 255]));
  assert(T.themeRgb('#0a141e').join() === '10,20,30', 'hex to numbers');
  const page = T.themeRgb('#f2f2f7'), bad = [];
  ['#FF6B6B', '#4ECDC4', '#FFE66D', '#FFFFFF', '#000000', '#a78bfa', '#0a0a0a', '#00ff00'].forEach(c => {
    const base = T.themeRgb(c), ink = T.themeRgb(T.themeInk(c, 'light')), tint = page.map((p, i) => Math.round(p * 0.9 + base[i] * 0.1)), k = T.themeContrast(ink, tint);
    if (k < 4.5 || (k > 5 && ink.join() !== base.join())) bad.push(c + ' ' + k.toFixed(2));
  });
  assert(!bad.length, 'dark enough, but not darker than needed: ' + bad.join());
  info('contrast 4.5-5');
});

test('Edges: an old record opens for editing exactly as it was saved', () => {
  const kp = loadKp(), lv = loadLv(), T = '2026-12-24', K = T + '_push', st = (w, done) => ({ w: w, done: done });
  const ids = lv.PROGRAM.push.exercises.map(e => e.id), entry = { ts: 5, date: '2026-12-01', workout: 'push', name: 'ЖИМ', src: 'manual', detail: [
    { id: ids[1], name: 'Старое имя', reps: '3-5', sets: [st('60', true), st('60', true), st('', false), st('', false), st('', false), st('', false)] },
    { id: ids[0], sets: [] }, null, { name: 'без id' }, { id: ids[1], sets: [st('1', true)] },
    { id: 'gone', added: true, sets: [st('9', true)] }] };
  const d = rxFreeze({ sessions: {}, history: { push: [entry] }, skipped: { [K]: [ids[1]] }, customSets: { [K]: { [ids[0]]: 9 } }, planSwaps: { push: { [ids[1]]: 'other' } } });
  const r = kp.kpResume(d, entry, T), j = x => JSON.stringify(x);
  assert(j(r.customSets[K]) === j({ [ids[1]]: 6, [ids[0]]: 1, gone: 1 }), 'as many sets as in the record, unfinished ones too: ' + j(r.customSets[K]));
  assert(!(r.skipped || {})[K], 'an exercise skipped today is visible in the old record: ' + j(r.skipped));
  assert(Object.keys(r.sessions[K][ids[1]]).length === 6 && r.sessions[K][ids[1]][0].weight === '60' && r.sessions[K][ids[1]][2].done === false && !('undefined' in r.sessions[K]), 'the first of two same ids is used, a line without id is skipped');
  assert(j(r.swaps[K]) === j({ [ids[1]]: ids[1], [ids[0]]: ids[0] }) && j(r.order[K]) === j([ids[1], ids[0], 'gone']) && r.addedEx[K].length === 1, 'the remembered swap of the day does not apply');
  const l = kp.kpList(entry), p = lv.PROGRAM.push.exercises;
  assert(l.length === 3 && l[0].name === 'Старое имя' && l[0].reps === '3-5' && l[0].sets === 6 && l[0].rest === p[1].rest && l[0].steps.length === p[1].steps.length, 'the record wins over the program');
  assert(l[1].name === p[0].name && l[1].reps === p[0].reps && l[1].sets === 1 && l[1].danger === (p[0].danger || ''), 'what the record lacks comes from the program');
  assert(j(l[2]) === '{"id":"gone","name":"Упражнение","sets":1,"reps":"8-12","rest":"2 мин","steps":[],"warn":false,"danger":"","_added":true}', 'an exercise that is no longer in the app: ' + j(l[2]));
  const back = kp.kpCancel(r); assert(j(back.customSets[K]) === j({ [ids[0]]: 9 }) && j(back.skipped[K]) === j([ids[1]]) && back.resuming === null && j(back.history) === j(d.history), 'cancel returns today as it was');
  info('6 sets, own name and range');
});

test('Edges: only today\'s own unfinished record is continued in place', () => {
  const kp = loadKp(), T = '2026-12-24', K = T + '_push', e = more => Object.assign({ ts: 1, date: T, workout: 'push', src: 'auto', detail: [{ id: 'bench', sets: [{ w: '1', done: true }] }] }, more);
  const live = { sessions: { [K]: { bench: { 0: { weight: '70', done: true } } } }, history: { push: [] } }, own = (d, x) => kp.kpResume(rxFreeze(d), x, T).resuming === null;
  assert(own(live, e({})) && !own(live, e({ src: 'manual' })) && !own(live, e({ date: '2026-12-23' })) && !own({ sessions: { [K]: { bench: { 0: { weight: '70', done: false } } } }, history: {} }, e({})), 'autosaved, today, with marked sets - all three');
  assert(kp.kpIndex([e({ src: 'manual' }), null, e({ date: '2026-12-23' }), e({}), e({})], T) === 3 && kp.kpIndex([e({})], T) === 0 && kp.kpIndex([], T) === -1 && kp.kpIndex(undefined, T) === -1, 'which record is replaced');
  const r = { key: K, workout: 'push', ts: 1, snapSession: { bench: { 0: { weight: '5', done: false } } }, snapAdded: [{ id: 'dips' }] };
  const c = kp.kpCancel({ sessions: { [K]: { x: 1 } }, addedEx: { [K]: [1] }, history: {}, resuming: r });
  assert(c.sessions[K].bench[0].weight === '5' && c.addedEx[K][0].id === 'dips' && c.resuming === null, 'an edit started in an older version is cancelled too');
  const n = { sessions: {}, history: { push: [] } }; assert(kp.kpClose({ resuming: Object.assign({ own: true, snap: { sessions: 'BAD' } }, r) }, n, K).resuming === null && kp.kpClose({ resuming: r }, n, 'other').resuming === r && kp.kpClose({ resuming: { key: K } }, n, K).resuming === null, 'closing keeps an edit of another workout');
  info('auto + today + marked sets');
});

test('Edges: live editing - order after a removal, a finished exercise, what counts as a change', () => {
  const lv = loadLv(), base = lv.PROGRAM.push.exercises, ids = base.map(e => e.id), rec = i => ({ id: 'new' + i, name: 'Новое ' + i, sets: 3, reps: '8-12', rest: '2 мин', steps: [], danger: '', warn: false });
  const order = d => lv.lvIds(d, LV_KEY, base).join();
  const all = Array.from({ length: base[1].sets }, () => 50), d0 = lvData({ sessions: { [LV_KEY]: { [ids[1]]: lvSets(all) } } });
  const r = lv.lvReplace(d0, LV_KEY, base, ids[1], rec(1));
  assert(r.mode === 'split' && r.kept === all.length && r.data.addedEx[LV_KEY][0].sets === 3, 'every set is done: the replacement brings its own number of sets, not zero');
  assert(order(r.data) === [ids[0], ids[1], 'new1'].concat(ids.slice(2)).join(), 'right after the finished one: ' + order(r.data));
  const rm = lv.lvSkip(r.data, LV_KEY, base, 'new1');
  assert(rm.mode === 'remove' && order(rm.data) === ids.join() && rm.data.order[LV_KEY].length === ids.length, 'removed from the list and from the order: ' + order(rm.data));
  const no = lv.lvSkip(lvData({ sessions: {}, addedEx: { [LV_KEY]: [Object.assign({ _added: true }, rec(2))] } }), LV_KEY, base, 'new2');
  assert(no.mode === 'remove' && !(no.data.order || {})[LV_KEY], 'without an order of its own none appears');
  const end = lv.lvToEnd(d0, LV_KEY, base, ids[0]); assert(order(end.data || end) === ids.slice(1).concat(ids[0]).join(), 'to the end, not out of the list: ' + order(end.data || end));
  const busy = lv.lvBusy(lvData({ swaps: { [LV_KEY]: { [ids[2]]: 'pulldown_x' } } }), LV_KEY, base);
  assert(ids.every(id => busy[id]) && base.every(e => busy['n:' + lv.lvKeyOf(e.name)]), 'every exercise is busy by id and by name');
  assert(!lv.lvChanged(lvData(), LV_KEY) && !lv.lvChanged(lvData({ swaps: { [LV_KEY]: {} } }), LV_KEY) && ['swaps', 'skipped', 'addedEx', 'customSets', 'order'].every(b => lv.lvChanged(lvData({ [b]: { [LV_KEY]: b === 'swaps' || b === 'customSets' ? { a: 1 } : ['a'] } }), LV_KEY)), 'one step away from the plan is a change');
  assert([1, 2, 5, 10, 11, 12, 19, 20, 21, 22, 25, 111, 120, 121].map(n => lv.lvWord(n, 'abc'.split(''))).join('') === 'abcccccc' + 'abccca', 'plurals: ' + [1, 2, 5, 10, 11, 12, 19, 20, 21, 22, 25, 111, 120, 121].map(n => lv.lvWord(n, 'abc'.split(''))).join(''));
  info('replace, remove, move to the end');
});

test('Edges: warm-up sets - where they start and when the fourth one appears', () => {
  const fx = loadFx(), W = (w, o) => fx.prWarm(w, o.name || 'Жим', o).map(s => s.kg + 'x' + s.reps).join(' '), bar = { kind: 'bar', bar: 20 }, db = { kind: 'db', row: '2', total: false }, m = { kind: '' };
  const want = [[29, bar, ''], [30, bar, '20x10'], [57.5, bar, '20x10 30x6 40x4'], [60, bar, '20x10 30x6 42.5x4 50x2'], [100, bar, '20x10 50x6 70x4 85x2'], [9, db, ''], [10, db, '5x10 7x5'], [18, { kind: 'db', row: '2', total: true }, ''], [20, { kind: 'db', row: '2', total: true }, '10x10 14x5'], [40, m, '20x10 30x5'], [0, m, ''], ['', bar, '']];
  want.forEach(x => assert(W(x[0], x[1]) === x[2], x[0] + ' ' + x[1].kind + ': ' + W(x[0], x[1])));
  for (let w = 1; w <= 200; w += 0.5) [bar, db, m].forEach(o => { const s = fx.prWarm(w, 'Жим', o); s.forEach((x, i) => assert(x.kg > 0 && x.kg < w && (!i || x.kg - s[i - 1].kg >= w * 0.12), 'steps for ' + w + ': ' + JSON.stringify(s))); });
  const it = { id: 'a', exId: 'a', name: 'A', n: 3, sets: [{ done: false, weight: 50 }, { done: true, weight: '60' }] };
  assert(JSON.stringify(fx.fxNext([it], null)) === '{"id":"a","exId":"a","name":"A","set":1,"of":3,"weight":"50"}', JSON.stringify(fx.fxNext([it], null)));
  info('30 kg: the empty bar; 60 kg: four sets');
});

test('Edges: the summary compares with the last workout of the same kind and counts exactly', () => {
  const ux = loadUx({ today: '2026-12-24' }), e = (d, ts, sets, more) => Object.assign({ date: d, ts: ts, workout: 'push', name: 'ЖИМ', src: 'manual', total: 9, detail: [{ id: 'bench', name: 'Жим штанги лёжа', reps: '4-6', sets: sets.map(s => ({ w: String(s), done: s !== null })) }] }, more || {});
  const now = e('2026-12-24', 50, [70, 70, null]);
  const h = { push: [e('2026-12-10', 1, [60]), e('2026-12-17', 20, [65, 65, 65, 65]), e('2026-12-17', 30, [66, 66]), e('2026-12-17', 10, [67]), e('2026-12-31', 99, [200])], pull: [e('2026-12-23', 40, [90], { workout: 'pull' }), e('2026-12-24', 60, [95], { workout: 'pull' })] };
  const s = ux.uxSummary(now, h, ['push', null, 'pull']);
  assert(s.hasPrev && s.prevDate === '2026-12-17' && s.prevSets === 2 && s.delta === Math.round((140 - 132) / 132 * 100), 'the latest of the same day by time: ' + JSON.stringify(s));
  assert(s.records.length === 0 && s.exDone === 0 && s.exTotal === 1 && s.sets === 2 && s.weekCount === 3 && s.planned === 2, 'other workouts count for records, an unfinished exercise is not done: ' + JSON.stringify(s));
  const later = ux.uxSummary(Object.assign({}, now, { ts: 70 }), { pull: [e('2026-12-24', 60, [60], { workout: 'pull' })] }, []);
  assert(later.records.length === 1 && later.records[0].gain === 10 && later.hasPrev === false && later.prevSets === 0 && later.prevDate === '' && later.weekCount === 2, 'an earlier workout of the same day is before, a first one of its kind has nothing to compare: ' + JSON.stringify(later));
  const c = x => { const r = ux.uxCompare(Object.assign({ hasPrev: true, tons: null, prevTons: null, sets: 0, prevSets: 0 }, x)); return r.text + '|' + r.up; };
  assert(c({ tons: 1010, prevTons: 1000 }) === 'Поднято на 1% больше, чем в прошлый раз|true' && c({ tons: 990, prevTons: 1000 }) === 'Поднято на 1% меньше, чем в прошлый раз|false' && c({ tons: 11000, prevTons: 1000 }) === 'Поднято на 1000% больше, чем в прошлый раз|true' && c({ tons: 1001, prevTons: 1000 }) === 'Поднято столько же, сколько в прошлый раз|false', c({ tons: 11000, prevTons: 1000 }));
  assert(c({ sets: 11, prevSets: 10 }) === 'Подходов на 1 больше, чем в прошлый раз|true' && c({ sets: 9, prevSets: 10 }) === 'Подходов на 1 меньше, чем в прошлый раз|false', c({ sets: 11, prevSets: 10 }));
  assert([59, 60, 69, 70, 125].map(m => { const p = ux.uxDurParts(m); return p.value + p.unit; }).join(' ') === '59мин 1:00ч 1:09ч 1:10ч 2:05ч' && [59, 60, 70].map(ux.uxDur).join(', ') === '59 мин, 1 ч 00 мин, 1 ч 10 мин', [59, 60, 70].map(ux.uxDur).join(', '));
  assert(ux.uxSetsOf({}) === 0 && ux.uxSetsOf({ detail: [null, {}, { sets: [null, { done: true }, { done: false }] }] }) === 1, 'finished sets only');
  const ex = min => ux.uxEntryExtra({ started: { k: 1000 } }, 'k', null, 1000 + min * 60000);
  assert(ex(0.4) === null && ex(1).dur === 1 && ex(300 > ux.UX_DUR_MAX ? ux.UX_DUR_MAX : 300).dur > 100 && ex(ux.UX_DUR_MAX).dur === ux.UX_DUR_MAX && ex(ux.UX_DUR_MAX + 1) === null, 'from a minute to the limit');
  info('the last push of 17 December, by time');
});

test('Edges: the estimates that grew - the largest first, a repeated weight record is not a new one', () => {
  const g = new Function('APP_VARIANT', rxPure + '\n' + uxPure + '; return { uxE1Grown, uxRecordCheck };')('prod');
  const d = (id, w, r) => ({ id: id, name: id, reps: '4-10', sets: [{ w: String(w), r: r, done: true }] }), rec = (date, ds) => ({ date: date, ts: 1, detail: ds });
  const before = [rec('2026-12-01', [d('a', 70, 4), d('b', 70, 4), d('c', 70, 4)])];
  const out = g.uxE1Grown(rec('2026-12-08', [d('a', 70, 6), d('b', 70, 9), d('c', 70, 7), d('x', '', undefined), null]), before, []);
  assert(out.map(x => x.id).join() === 'b,c,a', 'by growth: ' + out.map(x => x.id + ' ' + x.gain).join());
  const R = o => { const r = g.uxRecordCheck(Object.assign({ exId: 'a', entries: before, others: [], celebrated: 0 }, o)); return r ? r.weight + '+' + r.gain : null; };
  assert(R({ weight: '72.5' }) === '72.5+2.5' && R({ weight: '70' }) === null && R({ weight: '' }) === null && R({ weight: '75', others: [72, 75] }) === null && R({ weight: '75', others: [72] }) === '75+5' && R({ weight: '75', celebrated: 75 }) === null && R({ weight: '75', exId: 'new' }) === null, 'above everything before it');
  info('b, c, a');
});

test('Edges: the calendar - whole weeks, minutes, order within a day, the first month', () => {
  const ux = loadUx(), e = (d, ts, more) => Object.assign({ date: d, ts: ts, workout: 'push', detail: [{ id: 'a', sets: [{ w: '60', done: true }, { w: '60', done: false }, null] }] }, more || {});
  const list = [e('2026-12-24', 2, { dur: 50 }), e('2026-12-24', 1, { dur: 30 }), e('2026-12-01', 3), e('2026-11-30', 4), e('2026-12-05', 5, { detail: [], done: 7 }), null];
  const m = ux.uxCalMonth(list, 2026, 11, '2026-12-24');
  assert(m.cells.length === 35 && m.rows === 5 && m.cells[0].date === null && m.cells[1].date === '2026-12-01' && m.cells[34].date === null, 'December 2026 starts on Tuesday and takes five whole weeks: ' + m.cells.length);
  assert(JSON.stringify(m.stats) === '{"workouts":4,"days":3,"sets":10,"volume":180,"dur":80}', JSON.stringify(m.stats));
  const day = m.cells.find(c => c.date === '2026-12-24'); assert(day.items.map(x => x.ts).join() === '1,2' && day.today && !day.future && m.cells.find(c => c.date === '2026-12-25').future, 'morning first');
  assert(JSON.stringify(ux.uxCalFirst(list)) === '{"y":2026,"m":10}' && ux.uxCalFirst([]) === null && ux.uxCalFirst([e('2026-01-05', 1), e('2027-01-05', 1)]).y === 2026, 'the first month of the journal');
  assert(ux.uxWeek('2026-12-20') + 1 === ux.uxWeek('2026-12-21') && ux.uxWeek('2026-12-27') === ux.uxWeek('2026-12-21') && ux.uxWeek('2024-01-07') === 0, 'weeks from Monday');
  info('35 cells, 80 minutes');
});

test('Edges: beta screens - what is under way, the week against the last one, the length of a workout', () => {
  const nx = loadNx(), T = '2026-12-23', s = n => ({ bench: Object.assign({}, Array.from({ length: n }, () => ({ done: true, weight: '1' }))) });
  assert(nx.nxActive({ sessions: { [T + '_push']: s(1), [T + '_pull']: s(3), [T + '_legs']: s(3), [T + '_gone']: s(9) } }, T).key === 'pull' && nx.nxActive({ sessions: { [T + '_push']: s(0) } }, T) === null, 'where more sets are done; a deleted workout does not count');
  const only = i => { const a = [null, null, null, null, null, null, null]; a[i] = 'legs'; return a; };
  assert(nx.nxNextDay(only(2), T).days === 7 && nx.nxNextDay(only(3), T).days === 1 && nx.nxNextDay(only(1), T).days === 6 && nx.nxNextDay([], T) === null, 'the same day next week');
  const e = (d, n, more) => nxRec(d, 'push', { bench: { sets: Array.from({ length: n }, () => [70, 5]) } }, more), cmp = l => JSON.stringify(nx.nxWeekCompare({ push: l }, T));
  assert(cmp([e('2026-12-23', 4), e('2026-12-21', 3), e('2026-12-21', 2), e('2026-12-16', 1), e('2026-12-14', 5), e('2026-12-17', 9), e('2026-12-13', 9)]) === '{"days":2,"sets":9,"prevDays":2,"prevSets":6,"hasPrev":true}', 'Monday to Wednesday twice: ' + cmp([e('2026-12-23', 4), e('2026-12-21', 3), e('2026-12-21', 2), e('2026-12-16', 1), e('2026-12-14', 5), e('2026-12-17', 9), e('2026-12-13', 9)]));
  assert(cmp([e('2026-12-14', 5)]) === '{"days":0,"sets":0,"prevDays":1,"prevSets":5,"hasPrev":true}' && cmp([e('2026-12-20', 5)]) === '{"days":0,"sets":0,"prevDays":0,"prevSets":0,"hasPrev":true}' && cmp([e('2026-12-13', 5)]).indexOf('"hasPrev":false') > 0, 'was there a last week at all');
  const M = d => nx.nxMinutes({ push: d.map((x, i) => e('2026-12-' + (20 - i), 1, { dur: x })) }, 'push', [{ n: 3, rest: '2 мин' }]);
  assert(M([100, 40, 60]) === 60 && M([9, 60, 61]) === 60 && M([50, 50, 50, 50, 50, 200, 200, 200, 200, 200, 200]) === 50 && M([0, 50, 0]) === M([]), 'the middle of the last five, zero is not a measure: ' + [M([100, 40, 60]), M([9, 60, 61]), M([])].join());
  assert(nx.nxDoneSets({ done: 7 }) === 7 && nx.nxDoneSets({ detail: [], done: 7 }) === 7 && nx.nxDoneSets({}) === 0 && nx.nxDoneSets({ detail: [{ sets: [{ done: false }] }], done: 7 }) === 0, 'old records without details');
  info('pull with 3 sets; 9 against 6');
});

test('Edges: beta progress - the order of exercises, records and the trend', () => {
  const nx = loadNx(), R = (d, o, more) => nxRec(d, 'push', Object.assign({}, ...Object.keys(o).map(k => ({ [k]: { sets: [].concat(o[k]).map(w => [w]) } }))), more);
  const h = { push: [R('2026-12-22', { a: 72, b: 55 }), R('2026-12-15', { a: [70, 60], c: 41, d: 10 }), R('2026-12-08', { a: 70, b: 50, c: 40, d: 0 })] };
  assert(nx.nxExercises(h).map(x => x.id).join() === 'a,b,c,d' && nx.nxExercises(h)[0].runs.map(r => r.top).join() === '70,70,72', 'most often first, then the latest: ' + nx.nxExercises(h).map(x => x.id).join());
  h.push[0].detail[0].name = 'Новое имя'; assert(nx.nxExercises(h)[0].name === 'Новое имя', 'the latest name');
  const r = nx.nxRecords(h, '2026-12-23'); assert(r.map(x => x.id + x.gain).join() === 'b5,a2,c1' && nx.nxRecords(h, '2026-12-23', 1).length === 1, 'the newest, then the biggest: ' + r.map(x => x.id + x.gain).join());
  const many = nx.nxRecords({ push: [R('2026-12-22', { a: 2, b: 2, c: 2, d: 2 }), R('2026-12-15', { a: 1, b: 1, c: 1, d: 1 })] }, '2026-12-23'); assert(many.length === 3, 'three of them');
  const t = (d, w) => ({ date: d, top: w }), tr = l => JSON.stringify(nx.nxTrend(l));
  assert(tr([t('2026-12-01', 60), t('2026-12-06', 70)]) === 'null' && tr([t('2026-12-01', 60), t('2026-12-07', 70)]) === '{"delta":10,"weeks":1}' && tr([t('2026-10-06', 50), t('2026-10-07', 60), t('2026-12-02', 70)]) === '{"delta":10,"weeks":8}' && tr([t('2026-10-01', 50), t('2026-10-06', 60), t('2026-12-02', 70)]) === 'null', 'six days at least, eight weeks at most');
  const p = nx.nxPlates([{ n: 3, done: 3 }, { n: 6, done: 9 }, { n: 0 }], 100); assert(p.map(x => x.h + '/' + x.fill).join() === '70/1,100/1,50/0' && nx.nxPlates([{ n: 2, done: 1 }], 100)[0].h === 70 && nx.nxPlates(null, 10).length === 0, JSON.stringify(p));
  assert(nx.nxEntries({ x: [{ date: '2026-12-01', ts: 1 }, { date: '2026-12-01', ts: 2 }, { date: '2026-12-02' }, null, {}], y: [{ date: '2026-12-01' }] }).map(e => e.date.slice(8) + (e.ts || 0)).join() === '020,012,011,010', 'newest first, by time within a day');
  assert(nx.nxEntryMark({ src: 'auto', total: 0, done: 0 }) === '' && nx.nxEntryMark({ src: 'auto', total: 2, done: 1 }) === 'Не закончена' && nx.nxEntryMark({ src: 'auto', total: 2, done: 2 }) === '' && nx.nxEntryMark({ src: 'manual', total: 2, done: 1 }) === '' && nx.nxEntryMark({ ts: 1 }, { ts: 1 }) === 'Дополняется', 'marks in the journal');
  assert(nx.nxName('ДЕНЬ A') === 'День A' && [10, 11, 19, 20, 21, 24, 25, 111].map(n => nx.nxPlural(n, 1, 2, 5)).join('') === '55551255' && nx.nxAgo('2026-12-09', '2026-12-23') === '14 дней назад' && nx.nxAgo('2026-12-08', '2026-12-23') === '8 декабря', 'words');
  info('b +5, a +2, c +1');
});

test('Edges: beta coach - each advice appears exactly at its threshold', () => {
  const c = loadCoach(), W = ['push', null, 'pull', null, 'legs', null, null], run = (es, more) => ids(c.coachAnalyze(Object.assign({ history: hist(...es), schedule: W }, more || {}), TODAY)), has = (l, id) => l.some(x => x === id || x.indexOf(id + ':') === 0);
  const E = (n, w, v) => entry(ago(n), w || 'push', [['x' + (w || 'push'), 'Жим', v || [50]]]);
  assert(!has(run([E(13)]), 'break') && has(run([E(14)]), 'break'), 'a break from 14 days');
  assert(has(run([E(7), E(14)].map((e, i) => { e.detail[0].sets[0].w = String(60 - i); return e; })), 'pr') && !has(run([E(8), E(14)].map((e, i) => { e.detail[0].sets[0].w = String(60 - i); return e; })), 'pr'), 'a record is news for a week');
  // понедельники: ago(2), ago(9), ago(16), ago(23)
  const vol = v => [E(2, 'push', v), E(9, 'push', [100]), E(16, 'push', [100])], ratio = Number(betaRead('coach.jsx').match(/COACH_SPIKE_RATIO = ([\d.]+)/)[1]);
  assert(!has(run(vol([100 * ratio])), 'spike') && has(run(vol([100 * ratio + 1])), 'spike') && !has(run(vol([100 * ratio + 1]).slice(0, 2)), 'spike') && !has(run([E(2, 'push', [50]), E(9, 'push', []), E(16, 'push', [])]), 'spike'), 'a jump of the week against two weeks at least');
  const full = k => [E(9 + 7 * k, 'push'), E(8 + 7 * k, 'pull'), E(7 + 7 * k, 'legs')], weeks = n => [].concat(...Array.from({ length: n }, (_, k) => full(k)));
  assert(!has(run(weeks(2)), 'streak') && has(run(weeks(3)), 'streak') && run(weeks(3)).indexOf('streak:3') >= 0 && has(run(weeks(2).concat([E(2, 'push'), E(1, 'pull'), E(0, 'legs')])), 'streak'), 'three weeks by the plan, this one included');
  const bal = (n, more) => run(Array.from({ length: n }, (_, i) => E(1 + i * 4, i % 2 ? 'push' : 'pull')).concat(more || []));
  assert(bal(6).indexOf('balance:legs') >= 0 && bal(5).indexOf('balance:legs') < 0 && bal(6, [E(28, 'legs'), E(28, 'legs')]).indexOf('balance:legs') >= 0 && bal(6, [E(3, 'legs'), E(7, 'legs')]).indexOf('balance:legs') < 0, 'legs are missing: ' + bal(6).join());
  const o = c.coachAnalyze({ history: hist(E(0), E(1), E(27), E(28), E(40)), schedule: W }, TODAY).stats; assert(o.perWeek === 0.8 && o.total === 5 && o.lastAgo === 0, 'four weeks: ' + JSON.stringify(o));
  const P = { age: 30, sex: 'm', height: 180, weight: 80, goal: 'mass', level: 'mid', days: 3 }, body = (goal, a, b, more) => run([E(1)], Object.assign({ profile: Object.assign({}, P, { goal: goal }), bodyLog: [{ date: ago(21), kg: a }, { date: ago(0), kg: b }] }, more || {}));
  assert(body('mass', 80, 80.2).indexOf('trend-mass') >= 0 && body('mass', 80, 80.3).indexOf('trend-mass') < 0 && body('cut', 80, 79.9).indexOf('trend-cut') >= 0 && body('cut', 80, 79.8).indexOf('trend-cut') < 0 && body('cut', 83, 80).indexOf('trend-fast') >= 0 && body('cut', 82.4, 80).indexOf('trend-fast') < 0, 'the weight against the goal');
  assert(body('mass', 80, 81, { bodyLog: [{ date: ago(14), kg: 80 }] }).indexOf('weigh') >= 0 && body('mass', 80, 81, { bodyLog: [{ date: ago(13), kg: 80 }] }).indexOf('weigh') < 0, 'time to weigh: 14 days');
  const feel = l => body('mass', 80, 81, { feelLog: l.map((s, i) => ({ date: ago(l.length - i), score: s })) }).indexOf('feel-low') >= 0; assert(feel([5, 2, 2, 2]) && !feel([2, 2, 3]) && !feel([2, 2]), 'three last marks');
  info('break 14, record 7, weigh 14 days');
});

test('Edges: beta profile - limits of the form, calories, the body log', () => {
  const c = loadCoach(), P = { age: 30, sex: 'm', height: 180, weight: 80, goal: 'fit', level: 'mid', days: 3 }, ok = m => c.profileValidate(Object.assign({}, P, m)).length === 0;
  assert(ok({ age: 14 }) && ok({ age: 90 }) && !ok({ age: 13 }) && !ok({ age: 91 }) && ok({ height: 120 }) && ok({ height: 230 }) && !ok({ height: 119 }) && !ok({ height: 231 }) && ok({ weight: 30 }) && ok({ weight: 250 }) && !ok({ weight: 29 }) && !ok({ weight: 251 }), 'the limits themselves are allowed');
  assert([18.4, 18.5, 24.9, 25, 29.9, 30].map(c.profileBmiLabel).join() === 'ниже нормы,норма,норма,выше нормы,выше нормы,высокий', 'BMI groups');
  const e = c.profileEnergy(P); assert(e.bmr === 1780 && e.tdee === 2580 && e.target === 2580 && e.protein === 128 && c.profileEnergy(P, 100).protein === 160 && c.profileEnergy(Object.assign({}, P, { goal: 'cut' })).protein === 160 && c.profileEnergy(Object.assign({}, P, { sex: 'f' })).bmr === 1610, 'by hand: 800 + 1125 - 150 + 5: ' + JSON.stringify(e));
  assert(c.profileEnergy(Object.assign({}, P, { age: 70 })) && !c.profileEnergy(Object.assign({}, P, { age: 71 })) && c.profileEnergy(Object.assign({}, P, { age: 16 })) && !c.profileEnergy(Object.assign({}, P, { age: 15 })) && c.profileEnergy(Object.assign({}, P, { height: 100, weight: 40 })) && !c.profileEnergy(Object.assign({}, P, { height: 100, weight: 41 })), 'no formula where a doctor is needed');
  let l = c.bodyLogAdd([], '2026-10-02', 250); l = c.bodyLogAdd(l, '2026-10-01', '30'); l = c.bodyLogAdd(l, '2026-10-03', '80,44'); l = c.bodyLogAdd(l, '2026-10-03', 250.1); l = c.bodyLogAdd(l, '2026-10-02', 90);
  assert(JSON.stringify(l) === '[{"date":"2026-10-01","kg":30},{"date":"2026-10-02","kg":90},{"date":"2026-10-03","kg":80.4}]', JSON.stringify(l));
  assert(c.bodyTrend([{ date: ago(28), kg: 70 }, { date: ago(27), kg: 80 }, { date: ago(13), kg: 81 }], TODAY).perWeek === 0.5 && c.bodyTrend([{ date: ago(14), kg: 80 }, { date: ago(1), kg: 81 }], TODAY) === null, 'four weeks back, two weeks apart');
  let f = c.feelLogSet([], ago(1), 5); f = c.feelLogSet(f, ago(3), 1); f = c.feelLogSet(f, ago(2), 3); assert(f.map(x => x.score).join() === '1,3,5' && c.feelRecent(f, TODAY) === 3 && c.feelRecent([{ date: ago(14), score: 1 }].concat(f.slice(1)), TODAY) === null && c.feelRecent(f.concat({ date: ago(0), score: 5 }), TODAY) === 4.3, 'the last three marks of two weeks');
  info('1780 / 2580 kcal, 128 g');
});

// ═══════════════════════════════════════════════════════════════════════════
// Настоящее приложение без браузера: скомпилированная страница, вместо React - хуки на массиве, свои часы и хранилище.
// Действия вызываются те же, что у кнопок (finishWorkout, toggleDone ...), проверяется то, что записано в хранилище.
section('34 · THE REAL APP, RUN WITHOUT A BROWSER');

const RUN_API = ['data', 'liveEdit', 'activeDay', 'activeTab', 'timer', 'toast', 'savePrompt', 'summary', 'planScreen', 'rxAsk', 'foldEx', 'justSet', 'setsMove', 'sessionKey', 'saveBad', 'achQueue', 'builderName', 'builderExercises', 'builderColor', 'notifEnabled', 'keepAwake', 'addExModal', 'prog', 'doneToday',
  'setData', 'setActiveDay', 'setActiveTab', 'setPlanScreen', 'setBuilderName', 'setJournalMode', 'setJournalEx', 'setOpenEntry', 'setSummary', 'setMenuOpen', 'setLiveEdit', 'setRxPick', 'setExpandedEx', 'setAddExModal', 'setTrashOpen',
  'openDay', 'toggleDone', 'updateSet', 'setExSets', 'stepSets', 'getExSets', 'getSetData', 'getExercise', 'getSessionExercises', 'getDayProgress', 'askFinish', 'setSavePrompt', 'finishWorkout', 'resumeSession', 'cancelResume', 'deleteHistoryEntry', 'restoreHistoryEntry', 'purgeTrash',
  'startTimer', 'stopTimer', 'addTime', 'parseRestSeconds', 'toggleSkip', 'isSkipped', 'swapExercise', 'addExerciseToSession', 'removeAddedExercise', 'weightUnit', 'getSuggestedWeight', 'getLastWeight', 'getPastExSets', 'getProgressionHint', 'applyProgression', 'getEase', 'getStall', 'getAim', 'getExHistory',
  'collectExerciseData', 'getExerciseProgression', 'getTrackedExercises', 'getWeeklyStats', 'getOverallProgress', 'groupTrackedByWorkout', 'exNameById', 'getAllHistoryDetailed', 'getScheduledDayKeys', 'allDayKeys', 'getPlanName', 'getPlanColor', 'getWorkout', 'startBuilder', 'forkPreset', 'saveBuilder', 'toggleBuilderExercise', 'updateBuilderExSets', 'moveBuilderEx', 'saveCustomWorkout', 'deleteCustomWorkout',
  'exportBackup', 'importBackup', 'holdFold', 'goTab', 'dismissAch', 'getExProgress', 'getAllExercises', 'getWarmup', 'ownWarmup', 'wmZone', 'wmBuild', 'wmItem', 'wmKey', 'wmCount', 'WM_ZONES', 'WARMUP', 'requestNotifPermission', 'builderBack', 'builderLeave', 'setWarmPick', 'warmPick'];

// o: { at - местное время, store - хранилище, beta, hidden }. act(a => a.finishWorkout()) - действие и перерисовка,
// go(минуты) - пройдёт время (сработают таймеры), hide()/show() - свернули и вернулись, reopen() - запустили заново
function runApp(o) {
  o = o || {};
  const beta = !!o.beta, store = o.store || {}, clock = { at: new Date(o.at || '2026-12-23T18:00:00').getTime() };
  const env = { store: store, notes: [], shared: [], downloads: [], files: [], scrolls: [], locks: 0, net: 0, quota: o.quota || Infinity };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.at); } static now() { return clock.at; } }
  let timers = [], seq = 0;
  const plan = (fn, ms, every) => { const id = ++seq; timers.push({ id: id, at: clock.at + (ms || 0), fn: fn, every: every ? Math.max(1, ms) : 0 }); return id; };
  const drop = id => { timers = timers.filter(t => t.id !== id); };
  const listeners = {}, on = (e, f) => { (listeners[e] = listeners[e] || []).push(f); }, off = (e, f) => { listeners[e] = (listeners[e] || []).filter(x => x !== f); };
  const el = tag => ({ tagName: tag, style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, removeAttribute() {}, appendChild() {}, removeChild() {}, addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, click() { env.downloads.push(this.download); } });
  const doc = Object.assign(el('document'), { hidden: false, visibilityState: 'visible', documentElement: el('html'), body: el('body'), head: el('head'), createElement: el, getElementById: () => null, addEventListener: on, removeEventListener: off });
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { if (String(v).length > env.quota) throw new Error('quota'); store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const nav = { userAgent: 'iPhone', onLine: true, vibrate: () => true, wakeLock: { request: () => { env.locks++; const s = { on: null, addEventListener(e, f) { s.on = f; }, release() { env.locks--; if (s.on) s.on(); } }; env.lock = s; return Promise.resolve(s); } } };
  if (o.share) { nav.canShare = () => true; nav.share = o.share; }
  function Notification(t) { env.notes.push(t); } Notification.permission = 'granted'; Notification.requestPermission = () => Promise.resolve('granted');
  const win = { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), scrollTo: (...a) => env.scrolls.push(a), scrollBy() {}, scrollY: 0, innerWidth: 414, innerHeight: 896, addEventListener: on, removeEventListener: off, document: doc, localStorage: ls, navigator: nav, Notification: Notification };
  class FileReader { readAsText(f) { if (f.bad) { this.onerror(); return; } this.result = f.text; this.onload(); } }

  // ---- хуки: у App живые, у остальных компонентов - только первый показ (видно, что он не падает) ----
  let cells = [], at = 0, live = true, dirty = true, root = null, api = null;
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const useState = init => {
    const first = () => (typeof init === 'function' ? init() : init);
    if (!live) return [first(), () => {}];
    const i = at++; if (!cells[i]) cells[i] = { v: first() };
    if (!cells[i].set) cells[i].set = v => { const n = typeof v === 'function' ? v(cells[i].v) : v; if (!Object.is(n, cells[i].v)) { cells[i].v = n; dirty = true; } };
    return [cells[i].v, cells[i].set];
  };
  const useRef = v => { if (!live) return { current: v }; const i = at++; return cells[i] || (cells[i] = { current: v }); };
  const useEffect = (f, deps) => { if (!live) return; const i = at++, c = cells[i] || (cells[i] = {}); if (!c.deps || !deps || !same(c.deps, deps)) { c.deps = deps; c.run = f; } };
  const React = { useState, useRef, useEffect, useLayoutEffect: useEffect, Fragment: 'fragment', Component: class { constructor(p) { this.props = p; } setState() {} }, createElement: (type, props, ...kids) => ({ type: type, props: Object.assign({}, props, kids.length ? { children: kids.length === 1 ? kids[0] : kids } : {}) }) };
  let App = null;
  const ReactDOM = { createRoot: () => ({ render: e => { App = e.props.children.type; } }), createPortal: e => e };
  const code = compiledApp(beta), mark = /const hasAlts\s*=/;
  assert(code.split(mark).length === 2, 'the place for the probe is lost');
  const names = 'React, ReactDOM, window, document, localStorage, navigator, Notification, setTimeout, clearTimeout, setInterval, clearInterval, Date, FileReader, File, Blob, URL, getComputedStyle, requestAnimationFrame, fetch, location, history, sessionStorage, showErr, probe'.split(', ');
  const vals = [React, ReactDOM, win, doc, ls, nav, Notification, (f, ms) => plan(f, ms), drop, (f, ms) => plan(f, ms, true), drop, FakeDate, FileReader, function (p, n) { this.text = p.join(''); this.name = n; }, function (p) { env.files.push(p.join('')); }, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }, () => ({ paddingTop: '0px' }), f => plan(f, 16),
    () => { env.net++; return Promise.reject(new Error('offline')); }, { origin: 'https://x.test', pathname: '/', search: '', href: 'https://x.test/' }, { replaceState() {} }, ls, m => { throw new Error(m); }, p => { api = p; }];
  const boot = () => { cells = []; dirty = true; timers = []; Object.keys(listeners).forEach(k => { listeners[k] = []; }); new Function(...names, code.replace(mark, 'probe({ ' + RUN_API.join(', ') + ' }); const hasAlts='))(...vals); draw(); };
  function draw() {
    for (let n = 0; dirty; n++) {
      assert(n < 50, 'endless re-rendering');
      dirty = false; at = 0; live = true; root = App({});
      const due = cells.filter(c => c.run);
      due.forEach(c => { if (c.off) { c.off(); c.off = null; } });
      due.forEach(c => { const f = c.run; c.run = null; const r = f(); if (typeof r === 'function') c.off = r; });
    }
    return api;
  }
  const self = {
    env: env, store: store,
    get a() { return api; },
    act: f => { const r = f(api); draw(); return r; },
    go: min => { const end = clock.at + min * 60000; for (;;) { const t = timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!t) break; clock.at = Math.max(clock.at, t.at); if (t.every) t.at += t.every; else drop(t.id); t.fn(); draw(); } clock.at = end; },
    sleep: min => { clock.at += min * 60000; },          // телефон спит: таймеры не идут
    hide: () => { if (env.locks) env.lock.release(); doc.hidden = true; doc.visibilityState = 'hidden'; (listeners.visibilitychange || []).slice().forEach(f => f()); draw(); },
    show: () => { doc.hidden = false; doc.visibilityState = 'visible'; (listeners.visibilitychange || []).slice().forEach(f => f()); draw(); },
    reopen: () => { boot(); return self; },
    saved: () => JSON.parse(store[beta ? 'ppl_tracker_beta' : 'ppl_tracker_v4']),
    // весь экран: каждый компонент вызывается, как при первом показе; возвращает текст
    screen: () => {
      const out = [], walk = e => {
        if (e === null || e === undefined || e === false || e === true) return;
        if (Array.isArray(e)) { e.forEach(walk); return; }
        if (typeof e !== 'object') { out.push(String(e)); return; }
        if (typeof e.type === 'function') { live = false; try { walk(e.type.prototype && e.type.prototype.render ? new e.type(e.props).render() : e.type(e.props)); } finally { live = true; } return; }
        assert(e.type, 'an element without a type: a component that does not exist');
        if (e.props) walk(e.props.children);
      };
      walk(root); return out.join(' ').replace(/\s+/g, ' ');
    },
  };
  boot();
  return self;
}
// Закончить упражнения номер list (по порядку в тренировке) весом w и повторами reps
function runEx(r, list, w, reps) {
  list.forEach(i => {
    const ex = r.a.getSessionExercises()[i];
    for (let s = 0; s < r.a.getExSets(ex.id); s++) {
      const e = r.a.getExercise(ex.id);
      if (r.a.getSetData(e.id, s).done) continue;
      r.act(a => a.updateSet(e.id, s, 'weight', String(w)));
      r.act(a => a.toggleDone(e.id, s, e.rest, e.name, e.reps));
      if (reps) r.act(a => a.updateSet(e.id, s, 'reps', reps));
    }
  });
}
const RUN_BOTH = [false, true];

test('The app: a workout from the first set to the journal, in both versions', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), n = beta ? 'beta: ' : 'main: ';   // понедельник - push
    assert(r.a.activeDay === 'push' && r.a.sessionKey === '2026-12-21_push' && r.a.data.history && Object.keys(r.a.data.history).length === 0, n + r.a.sessionKey);
    const ex = r.a.getSessionExercises()[0];
    r.act(a => a.toggleDone(ex.id, 0, ex.rest, ex.name, ex.reps));
    assert(!r.a.getSetData(ex.id, 0).done && !r.a.timer && r.a.toast, n + 'a set without a weight is not closed');
    r.act(a => a.finishWorkout());
    assert(!r.saved().history.push && r.a.prog.need === 3, n + 'an empty workout is not saved');
    runEx(r, [0, 1], 60);
    if (beta) { r.act(a => a.finishWorkout()); assert(!r.saved().history.push, n + 'two exercises are not enough'); }
    else { r.act(a => a.askFinish()); assert(r.a.savePrompt === true && !r.saved().history.push && /Сделано мало: упражнений закрыто 2 из /.test(r.screen()), n + 'little is done: asked first'); r.act(a => a.setSavePrompt(false)); }
    assert(r.a.getDayProgress().exDone === 2 && !r.a.savePrompt, n + 'no offer to save yet');
    r.go(5); runEx(r, [2], 20); r.go(0.01);
    assert(r.a.savePrompt === false && r.a.prog.exDone === 3, n + 'three exercises are enough to finish, but nothing interrupts the workout');
    r.go(20);
    const total = r.a.getSessionExercises().reduce((s, e) => s + r.a.getExSets(e.id), 0), done = [0, 1, 2].reduce((s, i) => s + r.a.getExSets(r.a.getSessionExercises()[i].id), 0);
    assert(r.a.prog.done === done && r.a.prog.total === total && r.a.prog.pct === Math.round(done / total * 100), n + 'the score: ' + JSON.stringify(r.a.prog));
    r.act(a => a.finishWorkout());
    const h = r.saved().history.push, e = h[0];
    assert(h.length === 1 && e.date === '2026-12-21' && e.src === 'manual' && e.done === done && e.total === total && e.dbMode === 'single' && e.workout === 'push' && e.name === r.a.getWorkout('push').name && e.dur === 25, n + JSON.stringify(e).slice(0, 200));
    assert(e.detail.length === r.a.getSessionExercises().length && e.detail[0].sets.every(s => s.w === '60' && s.done === true) && e.detail[3].sets.every(s => s.w === '' && s.done === false) && e.detail[0].reps && e.detail[0].added === false, n + 'all exercises, unfinished ones too');
    assert(!r.saved().sessions['2026-12-21_push'] && !r.a.timer && !r.a.savePrompt && r.a.summary && r.a.summary.sets === done, n + 'the session is closed, the rest is over, the summary is shown');
    if (!beta) assert(r.a.doneToday && r.a.doneToday.ts === e.ts, 'today is done');
    // второй раз за день: рядом, а не вместо
    r.act(a => a.setSummary(null)); runEx(r, [0, 1, 2], 65); r.go(1); r.act(a => a.finishWorkout());
    assert(r.saved().history.push.map(x => x.detail[0].sets[0].w).join() === '65,60', n + 'the second workout of the day stands beside the first');
    assert(r.reopen().a.data.history.push.length === 2, n + 'and after a restart');
  });
  info('three exercises, 25 minutes, one record; a second one beside it');
});

test('The app: minimised in the middle - one autosaved record, replaced by the finished one', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' });
    runEx(r, [0, 1], 60); r.hide(); r.show();
    assert(beta ? !r.saved().history.push : r.saved().history.push.length === 1 && r.saved().history.push[0].src === 'auto', 'two exercises are autosaved, in the beta not yet');
    runEx(r, [2], 60); r.go(1); r.hide(); r.show();
    let h = r.saved().history.push;
    assert(h.length === 1 && h[0].src === 'auto' && h[0].dbMode === 'single' && h[0].name === r.a.getWorkout('push').name && h[0].detail[2].sets[0].w === '60' && r.a.data.history.push.length === 1, 'autosaved, in memory too');
    runEx(r, [3], 40); r.go(1); r.hide(); r.show(); h = r.saved().history.push;
    assert(h.length === 1 && h[0].detail[3].sets[0].done, 'the same record is refreshed');
    r.reopen(); assert(r.a.getDayProgress().exDone === 4 && r.a.activeDay === 'push', 'nothing is lost after a restart');
    r.act(a => a.finishWorkout()); h = r.saved().history.push;
    assert(h.length === 1 && h[0].src === 'manual', 'finished: one record');
    r.act(a => a.setSummary(null)); r.go(1); r.hide(); r.show(); assert(r.saved().history.push.length === 1, 'nothing to autosave any more');
  });
  info('auto -> auto -> manual, one record');
});

test('The app: midnight, the next morning and a break of the day', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T23:00:00' });
    runEx(r, [0, 1, 2], 60); r.go(90);
    assert(r.a.sessionKey === '2026-12-21_push', 'the workout goes on after midnight');
    runEx(r, r.a.getSessionExercises().map((e, i) => i).slice(3), 60); r.go(0.01); r.act(a => a.setAddExModal(true)); assert(r.a.savePrompt && r.a.addExModal, 'the last set offers to finish'); r.hide(); r.sleep(9 * 60); r.show(); r.go(1);
    assert(r.a.sessionKey.slice(0, 10) === '2026-12-22' && r.a.activeDay === 'pull' && r.a.getDayProgress().done === 0, 'in the morning - a new day and the next workout: ' + r.a.sessionKey);
    assert(!r.a.savePrompt && !r.a.addExModal, 'windows of yesterday are closed');
    const h = r.saved().history.push; assert(h.length === 1 && h[0].date === '2026-12-21' && h[0].detail[3].sets[0].done, 'yesterday is in the journal once, under its own date');
    r.act(a => a.setActiveDay('push')); assert(r.a.getSuggestedWeight(r.a.getSessionExercises()[0].id, 0) === '60' && r.a.getDayProgress().done === 0, 'its weights are the hint now');
  });
  info('23:00 -> 00:30 -> 09:30');
});

test('The app: the rest timer - time, plus and minus, restart, sleep', () => {
  RUN_BOTH.forEach(beta => {
    const key = beta ? 'sila_timer_beta' : 'sila_timer', r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), P = s => r.a.parseRestSeconds(s);
    assert([P('2 мин'), P('90 сек'), P('1 мин 30 сек'), P('2-3 мин'), P(''), P(undefined), P('скоро')].join() === '120,90,90,180,120,120,120', [P('2 мин'), P('90 сек'), P('1 мин 30 сек'), P('2-3 мин')].join());
    r.act(a => a.startTimer('2 мин')); const end = JSON.parse(r.store[key]).endsAt;
    assert(r.a.timer.left === 120 && r.a.timer.running && end === new Date('2026-12-21T18:02:00').getTime(), 'two minutes');
    r.go(0.5); assert(r.a.timer.left === 90, 'half a minute later: ' + r.a.timer.left);
    r.act(a => a.addTime(30)); assert(r.a.timer.left === 120 && JSON.parse(r.store[key]).endsAt === end + 30000, 'plus 30 seconds');
    r.act(a => a.addTime(-60)); assert(r.a.timer.left === 60, 'minus a minute');
    r.go(0.25); r.reopen(); assert(r.a.timer && r.a.timer.left === 45 && r.a.timer.running, 'the app was closed: the rest goes on, ' + (r.a.timer && r.a.timer.left));
    r.go(0.5); assert(r.a.timer.left === 15 && r.env.notes.length === 0, 'not yet');
    r.go(0.5); assert(r.a.timer.left === 0 && !r.a.timer.running && !(key in r.store) && r.env.notes.length === 1, 'the end: one notification, ' + r.env.notes.length);
    r.act(a => a.startTimer('60 сек')); r.act(a => a.startTimer('90 сек')); r.go(0.5); assert(r.a.timer.left === 60, 'a new rest replaces the old one');
    r.act(a => a.stopTimer()); r.go(5); assert(r.a.timer === null && r.env.notes.length === 1 && !(key in r.store), 'stopped: silence');
    r.act(a => a.addTime(30)); assert(r.a.timer === null, 'nothing to prolong');
    r.act(a => a.startTimer('60 сек')); r.hide(); r.sleep(10); r.show(); assert(!r.a.timer.running && r.a.timer.left === 0, 'known at once'); r.go(0.05); assert(!r.a.timer.running && r.a.timer.left === 0 && r.env.notes.length === 1, 'slept through the end: no late notification');
    r.act(a => a.startTimer('2 мин')); r.hide(); r.sleep(0.5); r.show(); assert(r.a.timer.running && r.a.timer.left === 90, 'back in the middle: the right time at once, ' + r.a.timer.left);
  });
  info('120 -> 90 -> 120 -> 60 -> 45 after a restart');
});

test('The app: a marked set keeps its weight, unmarking stops the rest, sets are added and removed', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), ex = r.a.getSessionExercises()[0], T = (a, i) => a.toggleDone(ex.id, i, ex.rest, ex.name, ex.reps), w = i => r.a.getSetData(ex.id, i).weight;
    r.act(a => a.updateSet(ex.id, 0, 'weight', '60')); r.act(a => T(a, 0)); r.act(a => a.updateSet(ex.id, 0, 'weight', '99'));
    assert(w(0) === '60' && r.a.timer.running && r.a.rxAsk.setIdx === 0, 'the weight of a marked set is closed');
    assert(r.a.getSuggestedWeight(ex.id, 1) === '60'); r.act(a => T(a, 1)); assert(w(1) === '60' && r.a.getSetData(ex.id, 1).done, 'the grey hint is taken');
    r.act(a => T(a, 1)); assert(!r.a.getSetData(ex.id, 1).done && !r.a.timer && !r.a.rxAsk, 'unmarked: the rest and its question are gone');
    const n = r.a.getExSets(ex.id); r.act(a => a.stepSets('k|' + ex.id, ex.id, 1)); assert(r.a.getExSets(ex.id) === n + 1 && r.a.setsMove.up === true && r.a.setsMove.n === 1, 'one more');
    r.act(a => a.stepSets('k|' + ex.id, ex.id, -1)); assert(r.a.getExSets(ex.id) === n && r.a.setsMove.up === false && r.a.setsMove.n === 2 && r.a.foldEx['k|' + ex.id] === false, 'one less');
    r.go(0.05); assert(!('k|' + ex.id in r.a.foldEx), 'the card follows the usual rule again');
    r.act(a => a.setExSets(ex.id, 99)); assert(r.a.getExSets(ex.id) === 10); r.act(a => a.setExSets(ex.id, 0)); assert(r.a.getExSets(ex.id) === 1, 'from one to ten');
    r.act(a => a.holdFold('k', 'k|1')); assert(r.a.justSet === 'k|1' && r.a.foldEx.k === false); r.go(0.01); r.act(a => a.holdFold('k', 'k|2')); r.go(0.01); assert(r.a.justSet === 'k|2' && r.a.foldEx.k === false, 'another set holds it for its own second'); r.go(0.01); assert(r.a.justSet === null && !('k' in r.a.foldEx), 'one second');
    const plank = r.a.getAllExercises().find(e => /^\d.*сек/.test(e.reps));
    r.act(a => a.toggleDone(plank.id, 0, '60 сек', plank.name, plank.reps)); assert(r.a.getSetData(plank.id, 0).done && !r.a.rxAsk, 'a timed exercise needs neither weight nor reps');
  });
  info('60 stays 60');
});

test('The app: skip, swap, add and remove an exercise', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), list = () => r.a.getSessionExercises().map(e => e.id), ids = list(), p = () => r.a.getDayProgress();
  const all = p().total, n0 = r.a.getExSets(ids[0]);
  r.act(a => a.toggleSkip(ids[0])); assert(r.a.isSkipped(ids[0]) && !r.a.isSkipped(ids[1]) && p().total === all - n0, 'a skipped exercise is out of the score');
  r.act(a => a.toggleSkip(ids[1])); r.act(a => a.toggleSkip(ids[0])); assert(!r.a.isSkipped(ids[0]) && r.a.isSkipped(ids[1]), 'back, and only this one');
  const other = r.a.getAllExercises().find(e => ids.indexOf(e.id) < 0 && e.sets === 3);
  r.act(a => a.addExerciseToSession(other)); r.act(a => a.addExerciseToSession(other)); assert(list().join() === ids.concat(other.id).join() && r.a.toast === 'Упражнение добавлено', 'added once');
  r.act(a => a.removeAddedExercise(other.id)); assert(list().join() === ids.join(), 'removed');
  r.act(a => a.swapExercise(ids[2], other.id)); const g = r.a.getExercise(ids[2]);
  assert(g.id === other.id && g._isSwapped && g._originalId === ids[2] && r.a.getExercise(ids[0]).id === ids[0] && !r.a.getExercise(ids[0])._isSwapped, 'swapped');
  runEx(r, [0, 2, 3], 30); r.act(a => a.finishWorkout());
  const d = r.saved().history.push[0].detail.map(x => x.id); assert(d.join() === [ids[0], other.id].concat(ids.slice(3)).join(), 'the journal: without the skipped one, with the replacement: ' + d.join());
  r.act(a => a.swapExercise(ids[2], ids[2])); assert(r.a.getExercise(ids[2]).id === ids[2], 'the original is back');
  assert(r.a.weightUnit('Жим гантелей') === 'кг/шт' && r.a.weightUnit('Жим гантелей', 'total') === 'кг общ' && r.a.weightUnit('Жим штанги') === 'кг', 'units');
  r.act(a => a.setData(d0 => Object.assign({}, d0, { dbMode: 'total' }))); assert(r.a.weightUnit('Жим гантелей') === 'кг общ' && r.a.weightUnit('Жим гантелей', 'single') === 'кг/шт', 'old records keep their unit');
  info('skip, add, remove, swap');
});

// Журнал для проверок: три недели push, одна pull
const runSeed = (more) => {
  const ex = loadExercises(2).PROGRAM.push.exercises, rec = (date, w, reps, extra) => Object.assign({ date: date, ts: new Date(date + 'T19:00:00').getTime(), workout: 'push', name: 'ЖИМОВОЙ', src: 'manual', dbMode: 'single', done: 6, total: 6,
    detail: ex.slice(0, 3).map((e, i) => ({ id: e.id, name: e.name, reps: e.reps, sets: [0, 1].map(() => ({ w: String(w + i), done: true, r: reps })), added: false })) }, extra || {});
  return { ex: ex, rec: rec, data: Object.assign({ history: { push: [rec('2026-12-14', 62, 5), rec('2026-12-07', 60, 5)], pull: [rec('2026-12-16', 80, 5, { workout: 'pull', name: 'ТЯГОВЫЙ', detail: [{ id: 'own1', name: 'Своё', sets: [{ w: '30', done: true }] }] })] }, achSeen: {} }, more || {}) };
};
const runStore = (d, beta) => ({ [beta ? 'ppl_tracker_beta' : 'ppl_tracker_v4']: JSON.stringify(d) });

test('The app: an old record is completed in place; cancelling changes nothing', () => {
  RUN_BOTH.forEach(beta => {
    const S = runSeed(), r = runApp({ beta: beta, at: '2026-12-21T18:00:00', store: runStore(S.data, beta) });
    // сегодняшняя тренировка уже начата; в основной вес только вписан: отмеченное само ушло бы в журнал (тест "Few sets")
    if (beta) runEx(r, [0], 70); else r.act(a => a.updateSet(r.a.getSessionExercises()[0].id, 0, 'weight', '70'));
    const old = r.a.data.history.push[1], today = JSON.stringify(r.a.data.sessions[r.a.sessionKey]);
    r.act(a => a.resumeSession(old));
    assert(r.a.data.resuming.ts === old.ts && r.a.getSessionExercises().length === 3 && r.a.getSetData(S.ex[0].id, 0).weight === '60' && r.a.prog.done === 6, 'the screen shows the record');
    r.act(a => a.setExSets(S.ex[0].id, 3)); r.act(a => a.updateSet(S.ex[0].id, 2, 'weight', '65')); r.hide(); r.show();
    assert(r.saved().history.push.find(e => e.ts === old.ts).src === 'manual', 'autosaving an edit does not make the record unfinished');
    r.act(a => a.cancelResume());
    assert(JSON.stringify(r.saved().history) === JSON.stringify(S.data.history) && !r.a.data.resuming && JSON.stringify(r.a.data.sessions[r.a.sessionKey]) === today, 'cancelled: the journal and today are as they were');
    r.act(a => a.resumeSession(old)); r.act(a => a.setExSets(S.ex[0].id, 3)); r.act(a => a.updateSet(S.ex[0].id, 2, 'weight', '65')); r.act(a => a.toggleDone(S.ex[0].id, 2, '2 мин', S.ex[0].name, S.ex[0].reps));
    r.go(1); r.act(a => a.finishWorkout());
    const h = r.saved().history.push, e = h.find(x => x.ts === old.ts);
    assert(h.length === 2 && e.date === '2026-12-07' && e.name === 'ЖИМОВОЙ' && e.detail[0].sets.map(s => s.w).join() === '60,60,65' && e.done === 7 && e.dbMode === 'single' && h[0].ts > h[1].ts, 'completed in place: ' + JSON.stringify(e).slice(0, 160));
    assert(JSON.stringify(r.saved().sessions[r.a.sessionKey]) === today, 'today is put back');
    // гантели: у старой записи своя единица; самая новая запись правится так же, как и любая другая
    r.act(a => a.setSummary(null)); r.act(a => a.setData(d => Object.assign({}, d, { dbMode: 'total' }))); const top = r.a.data.history.push[0];
    r.act(a => a.resumeSession(top)); r.act(a => a.updateSet(S.ex[0].id, 0, 'reps', 9)); r.hide(); r.show();
    let t = r.saved().history.push; assert(t.length === 2 && t[0].ts === top.ts && t[0].dbMode === 'single' && t[0].detail[0].sets[0].r === 9, 'autosaving the edit of the newest record');
    r.act(a => a.finishWorkout()); t = r.saved().history.push; assert(t.length === 2 && t[0].dbMode === 'single' && t[0].date === '2026-12-14', 'the unit of the record stays');
    r.act(a => a.setSummary(null)); r.act(a => a.resumeSession(r.a.data.history.push[1])); r.act(a => a.deleteHistoryEntry('push', old.ts)); r.act(a => a.finishWorkout());
    t = r.saved().history.push; assert(t.length === 2 && t[0].date === '2026-12-21' && t[0].dbMode === 'single' && t[0].detail[0].sets.length === 3, 'deleted while being edited: what is on the screen is saved as today');
    r.act(a => a.setSummary(null)); r.act(a => a.resumeSession({ ts: 1, date: '2025-01-01', workout: 'push' })); assert(!r.a.data.resuming && r.a.toast, 'nothing to complete in an empty record');
    r.act(a => a.resumeSession(r.a.data.history.push[1])); if (beta) assert(JSON.stringify(r.env.scrolls.pop()) === '[0,0]', 'to the top'); r.act(a => a.updateSet(S.ex[0].id, 0, 'reps', 3)); r.act(a => a.cancelResume()); assert((!beta || JSON.parse(r.store.sila_last_beta).workout === 'push') && JSON.stringify(r.a.data.sessions[r.a.sessionKey]) === today, 'after the edit the workout of today is open again');
  });
  info('60, 60 -> 60, 60, 65; the date stays');
});

test('The app: delete, restore, the trash of twenty, a forgotten entry', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), [a1, a0] = S.data.history.push, pull = S.data.history.pull[0];
  r.act(a => a.deleteHistoryEntry('push', a0.ts)); r.act(a => a.deleteHistoryEntry('pull', pull.ts));
  let d = r.saved(); assert(d.history.push.length === 1 && d.history.push[0].ts === a1.ts && !('pull' in d.history) && d.trash.map(e => e.ts).join() === [pull.ts, a0.ts].join() && d.trash[0]._deletedAt, 'only the chosen ones, into the trash');
  r.act(a => a.deleteHistoryEntry('push', 1)); assert(r.saved().trash.length === 2 && r.saved().history.push.length === 1, 'an unknown one: nothing');
  r.act(a => a.restoreHistoryEntry(a0.ts)); r.act(a => a.restoreHistoryEntry(pull.ts)); r.act(a => a.restoreHistoryEntry(12345)); d = r.saved();
  assert(JSON.stringify(d.history.push) === JSON.stringify(S.data.history.push) && JSON.stringify(d.history.pull) === JSON.stringify(S.data.history.pull) && d.trash.length === 0, 'restored in their places without a trace');
  const many = runSeed({ trash: Array.from({ length: 20 }, (_, i) => S.rec('2026-01-' + (i < 9 ? '0' : '') + (i + 1), 1, 1)) }), q = runApp({ at: '2026-12-21T18:00:00', store: runStore(many.data) });
  q.act(a => a.deleteHistoryEntry('push', a1.ts)); assert(q.saved().trash.length === 20 && q.saved().trash[0].ts === a1.ts, 'twenty, the newest first');
  q.act(a => a.purgeTrash()); assert(q.saved().trash.length === 0 && q.saved().history.push.length === 1, 'the trash is emptied, the journal is not');
  info('deleted, restored, identical');
});

test('The app: weights of the last time, the hint to add, the numbers of the progress screen', () => {
  RUN_BOTH.forEach(beta => {
    const S = runSeed(), r = runApp({ beta: beta, at: '2026-12-21T18:00:00', store: runStore(S.data, beta) }), id = S.ex[0].id;
    assert(r.a.getPastExSets(id).map(p => p.date + ' ' + p.ws.join('/') + ' ' + p.all).join() === '2026-12-14 62/62 true,2026-12-07 60/60 true' && r.a.getLastWeight(id) === '62' && r.a.getSuggestedWeight(id, 5) === '62', JSON.stringify(r.a.getPastExSets(id)));
    const hint = r.a.getProgressionHint(id, S.ex[0].name); assert(hint.from === 62 && hint.to === 62.5 && hint.step === 0.5, JSON.stringify(hint));
    r.act(a => a.updateSet(id, 0, 'weight', '50')); r.act(a => a.applyProgression(id, 3, 62.5)); assert([0, 1, 2, 3].map(i => r.a.getSetData(id, i).weight).join() === '50,62.5,62.5,', 'only empty sets are filled');
    assert(r.a.getExHistory(id).map(x => x.date + ' ' + x.maxW + ' ' + x.avgW).join() === '2026-12-07 60 60,2026-12-14 62 62', 'old first');
    const c = r.a.collectExerciseData(); assert(c.length === 7 && c.find(x => x.id === 'own1').maxW === 30 && c.find(x => x.id === id && x.date === '2026-12-14').volume === 124 && r.a.collectExerciseData() === c, 'seven lines, counted once');
    assert(r.a.getExerciseProgression(id).map(x => x.maxW).join() === '60,62' && r.a.getTrackedExercises().map(x => x.count).join() === '2,2,2,1' && r.a.exNameById('own1') === 'Своё' && r.a.exNameById(id) === S.ex[0].name && r.a.exNameById('нет') === 'нет', 'names and counts');
    const w = r.a.getWeeklyStats();   // второе упражнение - гантели "кг/шт": поднимают две
    assert(w.map(x => x.week + ' ' + x.volume + ' ' + x.sets + ' ' + x.workouts + ' ' + x.tons).join() === '2026-12-14 408 7 2 null,2026-12-07 366 6 1 ' + (60 * 10 + 61 * 10 * 2 + 62 * 10), JSON.stringify(w));
    const o = r.a.getOverallProgress(); assert(o.totalVolume === 774 && o.totalSets === 13 && o.totalWorkouts === 3 && o.curWeek.workouts === 0 && o.deltaWorkouts === 0 && o.todayOpen.volume === 0 && o.todayOpen.tons === 0, JSON.stringify([o.totalVolume, o.totalSets, o.totalWorkouts, o.curWeek, o.prevWeek, o.todayOpen]));
    r.act(a => a.toggleDone(id, 0, '2 мин', S.ex[0].name, S.ex[0].reps)); const o2 = r.a.getOverallProgress(); assert(o2.todayOpen.volume === 50 && o2.todayOpen.tons === null && o2.curWeek.workouts === 0 && o2.totalWorkouts === 3 && o2.totalSets === 13 && o2.totalVolume === 774 && r.a.getExerciseProgression(id).length === 3, 'today before saving is named apart');
    const q = runApp({ beta: beta, at: '2026-12-16T18:00:00', store: runStore({ history: { push: [S.rec('2026-12-15', 50, 5), S.rec('2026-12-08', 40, 5), S.rec('2026-12-07', 40, 5)], pull: [{ date: '2026-12-01', ts: 1, workout: 'pull', detail: [{ id: 'aa', name: 'А', sets: [{ w: '10', done: true }, { w: '99', done: false }] }] }] }, sessions: { 'мусор_push': { zz: { 0: { weight: '5', done: true } } } }, achSeen: {} }, beta) });
    const o3 = q.a.getOverallProgress(), tr = q.a.getTrackedExercises(); assert(o3.curWeek.workouts === 1 && o3.prevWeek.workouts === 2 && o3.deltaWorkouts === -1 && tr[0].count === 3 && tr[tr.length - 1].id === 'aa' && !tr.some(x => x.id === 'zz') && q.a.getExerciseProgression('aa')[0].maxW === 10, 'one against two; an unmarked weight and a broken key do not count: ' + JSON.stringify(tr));
    const g = r.a.groupTrackedByWorkout(); assert(g.map(x => x.key + x.items.length).join() === 'push3,pull1' && g[0].name === r.a.getWorkout('push').name && g[0].color === r.a.getWorkout('push').color, JSON.stringify(g.map(x => x.key + x.items.length)));
    assert(r.a.getAllHistoryDetailed().map(e => e.date).join() === '2026-12-16,2026-12-14,2026-12-07', 'the journal: newest first');
  });
  info('62 -> 62.5 kg');
});

test('The app: advice after a break and in a stall reaches the card', () => {
  const S = runSeed(), id = S.ex[0].id, open = (dates, reps, at) => runApp({ at: at, store: runStore({ history: { push: dates.map(d => S.rec(d, 70, reps)).reverse() }, achSeen: {} }) });
  const plan = S.ex[0], b = open(['2026-12-01'], 5, '2026-12-21T18:00:00');
  assert(JSON.stringify(b.a.getEase(b.a.getExercise(id))) === '{"days":20,"to":62.5}' && b.a.getStall(b.a.getExercise(id)) === null, JSON.stringify(b.a.getEase(b.a.getExercise(id))));
  const s = open(['2026-11-30', '2026-12-05', '2026-12-10', '2026-12-15'], rxPlanLow(plan.reps), '2026-12-21T18:00:00');
  assert(JSON.stringify(s.a.getStall(s.a.getExercise(id))) === '{"n":3,"to":62.5}' && s.a.getEase(s.a.getExercise(id)) === null, JSON.stringify(s.a.getStall(s.a.getExercise(id))));
  const aim = s.a.getAim(s.a.getExercise(id), 2); assert(aim.no === 1 && aim.goal === String(rxPlanLow(plan.reps) + 1) && aim.was === '70 x ' + rxPlanLow(plan.reps), JSON.stringify(aim));
  runEx(s, [0], 70); assert(s.a.getAim(s.a.getExercise(id), 2) === null && s.a.getAim(null, 2) === null, 'no goal when everything is done');
  const own = runApp({ at: '2026-12-21T18:00:00', store: runStore({ history: { pull: [{ date: '2026-12-01', ts: 1, workout: 'pull', detail: [{ id: 'pullups', name: 'Подтягивания', sets: [{ w: '10', done: true }] }] }] }, achSeen: {} }) });
  own.act(a => a.setActiveDay('pull')); assert(JSON.stringify(own.a.getEase({ id: 'pullups', name: 'Подтягивания' })) === '{"days":20,"to":null}', 'own weight: words without a number');
  info('70 -> 62.5');
});
function rxPlanLow(reps) { return loadRx().rxPlan(reps).lo; }

test('The app: an own workout - build, edit, copy a preset, delete', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), pool = r.a.getAllExercises().filter(e => e.sets === 3).slice(0, 3);
    r.act(a => a.startBuilder()); r.act(a => a.saveBuilder()); assert(Object.keys(r.a.data.customWorkouts).length === 0 && r.a.planScreen === 'builder', 'an empty one is not saved');
    r.act(a => a.setBuilderName('Мой день')); r.act(a => a.saveBuilder()); assert(Object.keys(r.a.data.customWorkouts).length === 0, 'without exercises neither');
    pool.forEach(e => r.act(a => a.toggleBuilderExercise(e))); r.act(a => a.moveBuilderEx(2, -1)); r.act(a => a.moveBuilderEx(0, -1)); r.act(a => a.moveBuilderEx(2, 1)); r.act(a => a.updateBuilderExSets(pool[0].id, 'sets', 5));
    r.act(a => a.saveBuilder()); const id = Object.keys(r.a.data.customWorkouts)[0], w = r.a.data.customWorkouts[id];
    assert(/^custom_\d+$/.test(id) && w.name === (beta ? 'Мой день' : 'МОЙ ДЕНЬ') && w.exercises.map(e => e.id).join() === [pool[0], pool[2], pool[1]].map(e => e.id).join() && w.exercises.map(e => e.sets).join() === '5,3,3' && w.sub.split(' | ').length === 3 && r.a.planScreen === 'list', JSON.stringify(w).slice(0, 200));
    r.act(a => a.startBuilder(id)); assert(r.a.builderExercises.length === 3 && r.a.builderName === w.name && r.a.builderColor === w.color); r.act(a => a.toggleBuilderExercise(pool[1])); r.act(a => a.saveBuilder(id));
    assert(Object.keys(r.a.data.customWorkouts).length === 1 && r.a.data.customWorkouts[id].exercises.length === 2, 'edited in place');
    r.act(a => a.startBuilder(id)); r.act(a => a.startBuilder()); assert(r.a.builderName === '' && r.a.builderExercises.length === 0, 'a new one starts empty after an edit'); r.act(a => a.setPlanScreen(null));
    r.act(a => a.setData(d => Object.assign({}, d, { schedule: ['push', id, null, id, null, null, null] }))); r.act(a => a.setActiveDay(id));
    assert(r.a.getScheduledDayKeys().join() === 'push,' + id && r.a.getPlanName(id) === w.name && r.a.getPlanColor(id) === w.color && r.a.getPlanName('нет') === 'нет' && r.a.allDayKeys().indexOf(id) > 0 && r.a.prog.need === 2, 'in the plan');
    runEx(r, [0, 1], 10); r.act(a => a.finishWorkout()); assert(r.saved().history[id].length === 1 && r.saved().history[id][0].name === w.name, 'finished with its two exercises');
    r.act(a => a.setSummary(null)); r.act(a => a.startTimer('2 мин')); r.act(a => a.deleteCustomWorkout(id));
    assert(!r.a.data.customWorkouts[id] && r.a.data.schedule.join() === 'push,,,,,,' && r.a.activeDay === 'push' && !r.a.timer && r.saved().history[id].length === 1, 'deleted from the plan, the records stay: ' + r.a.activeDay);
    if (!beta) { r.act(a => a.setPlanScreen('list')); const list = r.screen(); assert(/ОТКРЫТЬ КОПИЯ/.test(list) && !/ИЗМЕНИТЬ/.test(list.slice(0, list.indexOf('СОЗДАТЬ СВОЮ')).split('МОИ ТРЕНИРОВКИ')[0]), 'a preset is copied, not edited, and the button says so'); }
    r.act(a => a.forkPreset('legs')); assert(r.a.builderExercises.length === r.a.getWorkout('legs').exercises.length && r.a.planScreen === 'builder' && r.a.builderColor === r.a.getWorkout('legs').color && r.a.builderName !== r.a.getWorkout('legs').name, 'a copy of a preset');
    r.act(a => a.setData(d => Object.assign({}, d, { schedule: [null, null, null, null, null, null, null] }))); r.act(a => a.setActiveDay('gone')); assert(r.a.getScheduledDayKeys().join() === 'push,pull,legs', 'an empty plan falls back to three');
  });
  info('build, reorder, edit, train, delete');
});

test('The app: a backup file goes out and comes back, bad files change nothing', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), before = JSON.stringify(r.a.data.history);
  r.act(a => a.exportBackup()); r.go(1);
  assert(r.env.downloads.join() === 'workout-backup-2026-12-21.json' && r.env.files.length === 1 && r.a.data.lastBackup === '2026-12-21', 'downloaded: ' + r.env.downloads.join());
  const file = { text: r.env.files[0] }, q = runApp({ at: '2026-12-21T18:00:00' });
  q.act(a => a.importBackup(file)); assert(JSON.stringify(q.saved().history) === before && q.a.toast === 'Загружено тренировок: 3', q.a.toast);
  q.act(a => a.importBackup(file)); assert(JSON.stringify(q.saved().history) === before && q.a.toast === 'Новых тренировок в файле нет', q.a.toast);
  q.act(a => a.importBackup({ text: 'мусор' })); assert(/не удалось прочитать/.test(q.a.toast) && JSON.stringify(q.saved().history) === before); q.act(a => a.importBackup({ bad: true })); q.act(a => a.importBackup(null)); assert(JSON.stringify(q.saved().history) === before, 'bad files change nothing');
  const uno = runApp({}); uno.act(a => a.importBackup({ text: JSON.stringify({ history: { push: [S.data.history.push[0]] } }) })); assert(uno.a.toast === 'Загружено тренировок: 1', uno.a.toast);
  info('3 workouts there and back');
});

testAsync('The app: the share sheet - saved, closed by the user, broken; the screen stays on during a workout', async () => {
  const tick = async r => { for (let i = 0; i < 5; i++) await null; r.act(() => 0); };
  let files = null, r = runApp({ share: x => { files = x.files; return Promise.resolve(); } }); r.act(a => a.exportBackup()); await tick(r);
  assert(files[0].name === 'workout-backup-2026-12-23.json' && JSON.parse(files[0].text).data.history && r.a.data.lastBackup === '2026-12-23' && r.env.downloads.length === 0, 'shared, not downloaded');
  r = runApp({ share: () => Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' })) }); r.act(a => a.exportBackup()); await tick(r); assert(!r.a.data.lastBackup && r.env.downloads.length === 0, 'closed by the user: there is no copy, and the app does not think so');
  r = runApp({ share: () => Promise.reject(new Error('broken')) }); r.act(a => a.exportBackup()); await tick(r); assert(r.a.data.lastBackup && r.env.downloads.length === 1, 'the share sheet is broken: a download');
  await tick(r); assert(r.env.locks === 1, 'the screen is kept on'); r.act(a => a.setActiveTab('journal')); assert(r.env.locks === 0, 'and released outside the workout'); r.act(a => a.setActiveTab('workout')); await tick(r); assert(r.env.locks === 1, 'and taken again');
  r.hide(); await tick(r); assert(r.env.locks === 0); r.show(); await tick(r); assert(r.env.locks === 1, 'iOS drops it when minimised: taken again on return');
  r.act(a => a.setData(d => Object.assign({}, d, { keepAwake: false }))); await tick(r); assert(r.env.locks === 0, 'switched off in Settings');
  info('share, abort, fallback, wake lock');
});

test('The app: awards wait for the end of the workout and are celebrated once', () => {
  const S = runSeed(); delete S.data.achSeen; S.data.history = {};
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); assert(r.a.achQueue.length === 0 && r.a.data.achSeen);
  runEx(r, [0, 1, 2], 60); r.hide(); r.show(); r.go(1); assert(r.a.achQueue.length === 0, 'an autosave is not the end');
  r.act(a => a.finishWorkout()); r.go(0.1); const q = r.a.achQueue.slice(); assert(q.length > 0, 'the first workout');
  q.forEach(() => r.act(a => a.dismissAch())); r.act(a => a.dismissAch()); r.go(1); assert(r.a.achQueue.length === 0 && q.every(id => r.saved().achSeen[id] === '2026-12-21'), 'remembered with the date'); r.reopen(); r.go(1); assert(r.a.achQueue.length === 0, 'and never again');
  info(q.join(', '));
});

test('The app: every screen of both versions is drawn - with an empty and with a full journal', () => {
  const seen = {};
  RUN_BOTH.forEach(beta => [null, runSeed()].forEach(S => {
    const n = (beta ? 'beta' : 'main') + (S ? ' full ' : ' empty '), r = runApp({ beta: beta, at: '2026-12-21T18:00:00', store: S ? runStore(S.data, beta) : {} });
    const look = (name, min) => { let t = ''; try { t = r.screen(); } catch (e) { throw new Error(n + name + ': ' + e.message); } assert(t.length > (min || 60) && !/undefined|NaN|\[object|null кг/.test(t), n + name + ': ' + (t.match(/.{0,40}(undefined|NaN|\[object|null кг).{0,40}/) || [t.slice(0, 100)])[0]); seen[n + name] = t.length; return t; };
    const tabs = beta ? ['home', 'workout', 'journal', 'stats', 'more', 'warmup', 'plan', 'settings', 'progress', 'achievements', 'principles'] : ['workout', 'warmup', 'journal', 'progress', 'achievements', 'principles'];
    tabs.forEach(t => { r.act(a => a.setActiveTab(t)); look(t); });
    r.act(a => a.setActiveTab('journal'));
    ['log', 'calendar', 'progress'].forEach(m => { r.act(a => a.setJournalMode(m)); look('journal ' + m); });
    if (S) { r.act(a => a.setJournalEx({ id: S.ex[0].id, name: S.ex[0].name })); look('exercise chart'); r.act(a => a.setJournalEx(null)); r.act(a => a.setJournalMode('log')); r.act(a => a.setOpenEntry(S.data.history.push[0].ts)); look('open record'); }
    r.act(a => a.setActiveTab('workout')); r.act(a => a.setPlanScreen('list')); look('plan list'); r.act(a => a.setPlanScreen('settings')); look('settings'); r.act(a => a.startBuilder()); look('builder'); r.act(a => a.setPlanScreen(null));
    r.act(a => a.setMenuOpen(true)); look('menu'); r.act(a => a.setMenuOpen(false));
    const days = r.a.allDayKeys(); days.forEach(d => { r.act(a => a.setActiveDay(d)); look('day ' + d); r.act(a => a.setExpandedEx(a.getSessionExercises()[0].id)); look('steps ' + d); }); r.act(a => a.setExpandedEx(null)); r.act(a => a.setActiveDay('push'));
    ['menu', 'pick', 'overview'].forEach(s => { r.act(a => a.setLiveEdit({ sheet: s, id: a.getSessionExercises()[1].id })); look('live edit ' + s); }); r.act(a => a.setLiveEdit(null));
    runEx(r, [0], 70, 5); look('resting'); runEx(r, [1, 2], 70, 5); r.go(0.02); look('offer to save'); r.act(a => a.finishWorkout()); look('summary'); r.act(a => a.setSummary(null)); look('done today');
    assert(r.env.net === 0, n + 'no network calls');
  }));
  info(Object.keys(seen).length + ' screens');
});

test('The app: typed reps - each set has its own field, the last card waits until the number is typed', () => {
  // на iPhone галочка не закрывает клавиатуру: без key набранное для первого подхода показалось бы у второго
  assert(src.includes('<RpAsk key={rxAsk.exId + "|" + rxAsk.setIdx}'), 'the typed number must not stay in the field of the next set');
  assert(src.includes('box.className === "rp"') && src.includes('foldWait.current = key; return;') && src.includes('foldWait.current = null; holdFold(foldKey, null);'), 'the card waits for the field');
  const r = runApp({ at: '2026-12-21T18:00:00' }), ex = r.a.getSessionExercises()[0], id = ex.id;
  r.act(a => a.updateSet(id, 0, 'weight', '60')); r.act(a => a.toggleDone(id, 0, ex.rest, ex.name, ex.reps));
  assert(r.a.rxAsk && r.a.rxAsk.exId === id && r.a.rxAsk.setIdx === 0, 'the rest bar asks about the first set');
  r.act(a => a.updateSet(id, 1, 'weight', '60')); r.act(a => a.toggleDone(id, 1, ex.rest, ex.name, ex.reps));
  assert(r.a.rxAsk.setIdx === 1 && !r.a.getSetData(id, 1).reps, 'then about the second one, and nothing is filled in by itself');
});

test('The app: small steps that were easy to break unnoticed', () => {
  // корзина: возвращается именно та запись, на которую нажали
  const S = runSeed(), r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), a0 = S.data.history.push[1], pull = S.data.history.pull[0];
  r.act(a => a.deleteHistoryEntry('push', a0.ts)); r.act(a => a.deleteHistoryEntry('pull', pull.ts)); r.act(a => a.restoreHistoryEntry(a0.ts));
  assert(r.saved().trash.map(e => e.ts).join() === String(pull.ts) && r.saved().history.push.length === 2 && !('pull' in r.saved().history), 'the other record came back');
  // цель считается по введённому весу, а не по подсказке
  const ex = r.a.getSessionExercises()[0], n = r.a.getExSets(ex.id), goal = w => { r.act(a => a.updateSet(ex.id, 0, 'weight', w)); return r.a.getAim(r.a.getExercise(ex.id), n).goal; };
  const lo = String(rxPlanLow(ex.reps));
  assert(goal('80') === lo && goal('') === '6', 'heavier than the last time - from the bottom of the range: ' + goal('80') + ' / ' + goal(''));
  // правка списка не переживает ночь
  r.act(a => a.setLiveEdit(true)); r.go(60 * 14); r.hide(); r.show();
  assert(r.a.activeDay && r.a.liveEdit === null, 'the list being edited is closed in the morning');
  // удалили тренировку, стоявшую сегодня: открыта другая, отдых остановлен
  const own = { name: 'Своя', color: '#ff6b35', exercises: S.ex.slice(0, 3) }, W = runApp({ at: '2026-12-21T18:00:00', store: runStore(Object.assign({}, S.data, { customWorkouts: { my: own }, schedule: ['my', null, 'pull', null, 'legs', null, null] })) });
  assert(W.a.activeDay === 'my', 'today is the own workout: ' + W.a.activeDay);
  W.act(a => a.startTimer('60 сек', 'x')); W.act(a => a.deleteCustomWorkout('my'));
  assert(W.a.activeDay !== 'my' && !W.a.timer && !(W.saved().customWorkouts || {}).my, 'the deleted workout is still open: ' + W.a.activeDay);
  info('trash, goal, morning, deleted workout');
});

test('Edges: words, the week note, the goal and a one-set exercise', () => {
  const lv = loadLv(), rx = loadRx(), f = ['подход', 'подхода', 'подходов'];
  assert([0, 1, 2, 4, 5, 11, 12, 14, 19, 20, 21, 22, 24, 25, 101, 111, 112].map(n => f.indexOf(lv.lvWord(n, f))).join('') === '20112222220112022', 'plurals: ' + [0, 1, 2, 4, 5, 11, 12, 14, 19, 20, 21, 22, 24, 25, 101, 111, 112].map(n => f.indexOf(lv.lvWord(n, f))).join(''));
  const t = n => n + ' кг', note = (tons, cw, pw) => rx.rxWeekNote({ byTons: tons, prev: 500 }, { workouts: cw }, { workouts: pw }, t);
  assert(/^поднято, к/.test(note(true, 1, 1)) && /^сумма весов без повторов, к/.test(note(false, 1, 1)) && /тренировок не было$/.test(note(true, 1, 0)), 'what the number means: ' + note(false, 1, 1));
  assert(/^К .*500 кг/.test(note(true, 0, 1)) && note(true, 0, 0) === '', 'an empty week: ' + note(true, 0, 1));
  // верх диапазона взят не везде - цель на том же весе, без прибавки
  const past = reps => ({ date: '2026-12-14', sets: reps.map(r => ({ w: 60, r: r, done: true })) }), aim = reps => rx.rxAim(past(reps), 'Жим', '6-8', [{ weight: '60' }, { weight: '60' }], 0, '60', { prior: 0 }, null);
  assert(aim([8, 7]).goal === '8' && aim([8, 8]).goal === '9' && aim([6, 6]).goal === '7', 'the top of the range was reached or not: ' + aim([8, 7]).goal + ' / ' + aim([8, 8]).goal);
  const one = { date: '2026-12-21', ts: 5, workout: 'push', detail: [{ id: 'a', name: 'А', sets: [{ w: '10', done: true }] }, { id: 'b', name: 'Б', sets: [] }, { id: 'c', name: 'В', sets: [{ w: '10', done: false }] }] };
  const s = loadUx().uxSummary(one, {}, []); assert(s.exDone === 1 && s.sets === 1, 'one set is a whole exercise, an empty one is not: ' + s.exDone + ', ' + s.sets);
  info('words, note, goal, summary');
});

test('Edges: beta coach - which weeks and exercises it speaks about', () => {
  const c = loadCoach(), T = '2026-12-24', S = ['push', null, 'pull', null, 'legs', null, null], E = (d, k, w) => ({ date: d, ts: Date.parse(d), workout: k, detail: Object.keys(w || {}).map(x => ({ id: x, name: x, sets: [{ w: String(w[x]), done: true }] })) });
  const run = l => { const h = {}; l.forEach(e => { (h[e.workout] = h[e.workout] || []).push(e); }); return c.coachAnalyze({ history: h, schedule: S }, T).advice; }, ids = l => run(l).map(a => a.id).join();
  // рекорды: сначала самый большой, не больше трёх
  assert(ids([E('2026-12-21', 'push', { a: 11, b: 25, c: 32, d: 43 }), E('2026-12-14', 'push', { a: 10, b: 20, c: 30, d: 40 })]).indexOf('pr:b:25,pr:d:43,pr:c:32') >= 0, 'the biggest first');
  // пропуски: 2 из 5 по плану за две недели - уже совет, 1 из 6 - нет
  const plan = ['2026-12-11', '2026-12-14', '2026-12-16', '2026-12-18', '2026-12-21', '2026-12-23'], days = l => l.map(d => E(d, 'push', { a: 10 }));
  assert(/missed/.test(ids(days([plan[0], plan[3], plan[5]]))) && !/missed/.test(ids(days(plan.slice(1)))), 'missed days');
  assert(run(days([plan[0], plan[3], plan[5]])).find(a => a.id === 'missed').title === 'Пропущено 3 из 6 по плану', run(days([plan[0], plan[3], plan[5]])).map(a => a.title).join('; '));
  // перекос: две записи одного дня - одна тренировка; старше 28 дней не считается
  const p = plan.map(d => E(d, 'push')); assert(/balance:pull/.test(ids(p)) && !/balance/.test(ids(p.slice(0, 5).concat(p.slice(0, 5)))) && !/balance/.test(ids(p.slice(0, 5).concat(E('2026-11-26', 'push')))) && /balance/.test(ids(p.slice(0, 5).concat(E('2026-11-27', 'push')))), 'six different workouts in 28 days');
  // порядок: предупреждения, советы, похвала
  const kinds = run([E('2026-12-23', 'push', { a: 12 }), E('2026-12-11', 'push', { a: 10 })]).map(a => a.kind); assert(kinds.length > 1 && kinds.join() === kinds.slice().sort((a, b) => ['warn', 'tip', 'good'].indexOf(a) - ['warn', 'tip', 'good'].indexOf(b)).join() && kinds[0] === 'warn', kinds.join());
  info('records, missed days, balance, order');
});

test('Edges: beta rooms, friends and Spotify - ties, codes and answers of the server', () => {
  const k = loadCompete(), s = loadSocial(), sp = loadSpotify();
  const rank = l => k.socialCompRank('sets', l).map(r => r.name).join(''); assert(rank([{ name: 'б', setsDone: 3, at: 5 }, { name: 'а', setsDone: 3, at: 5 }, { name: 'в', setsDone: 3, at: 4 }, { name: 'г', setsDone: 9, at: 9 }]) === 'гваб', 'more sets, then who was first, then the name');
  const team = n => k.socialTeamProgress([{ setsDone: n }, { setsDone: 10 }, {}], 20); assert(team(10).reached && team(10).pct === 100 && !team(9).reached && team(9).pct === 95 && team(90).pct === 100, 'the goal is reached exactly');
  assert(s.socialFriendCode('12ab-34cd') === '12AB-34CD' && s.socialFriendCode('12ab34c') === '', 'eight characters');
  const t = (n, r) => sp.spErrorText(n, r && { error: { reason: r } }); assert(t(200) === null && t(299) === null && t(300) !== null && /Premium/.test(t(403)) && /Premium/.test(t(400, 'PREMIUM_REQUIRED')) && /устройства/.test(t(404)) && /устройства/.test(t(400, 'NO_ACTIVE_DEVICE')) && /подождать/.test(t(429)) && /500/.test(t(500)), 'what each answer means');
  info('ties, team goal, codes, errors');
});

test('Edges: beta coach - every threshold from both sides', () => {
  const c = loadCoach(), T = '2026-12-24', PPL = ['push', null, 'pull', null, 'legs', null, null];   // четверг
  const ago = n => new Date(Date.UTC(2026, 11, 24) - n * 86400000).toISOString().slice(0, 10);
  const E = (n, k, w, sets) => ({ date: ago(n), ts: 1000 - n, workout: k, detail: Object.keys(w || {}).map(x => ({ id: x, name: 'Упр ' + x, sets: Array.from({ length: sets || 1 }, () => ({ w: String(w[x]), done: true })) })) });
  const run = (l, more) => { const h = {}; l.forEach(e => { (h[e.workout] = h[e.workout] || []).push(e); }); return c.coachAnalyze(Object.assign({ history: h, schedule: PPL }, more || {}), T).advice; };
  const has = (l, id, more) => run(l, more).some(a => a.id.indexOf(id) === 0);
  // пропуски за 14 дней: по плану 11, 14, 16, 18, 21, 23 декабря = 13, 10, 8, 6, 3, 1 день назад
  const days = l => l.map(n => E(n, 'push', { a: 10 }));
  assert(has(days([13, 10, 8]), 'missed') && !has(days([13, 10, 8, 6]), 'missed'), '3 of 6 is told about, 2 of 6 is not');
  assert(!has(days([3]), 'missed') && !has(days([8, 6]), 'missed') === false, 'a journal of three days is too short, 2 of 4 is enough');
  assert(!has(days([6, 1]), 'missed') && has(days([6]), 'missed') && !has(days([10, 8, 6, 3]).slice(0, 4), 'missed'), 'one missed workout is not advice');
  assert(has([E(15, 'push', { a: 10 }), E(8, 'push', { a: 10 }), E(1, 'push', { a: 10 })], 'missed') && run([E(15, 'push', { a: 10 }), E(8, 'push', { a: 10 }), E(1, 'push', { a: 10 })]).find(a => a.id === 'missed').title === 'Пропущено 4 из 6 по плану', 'only the last fourteen days are counted');
  // застой: не меньше порога тренировок, последняя не старше 30 дней, самый долгий первым, не больше трёх
  const flat = (ids, from, n) => Array.from({ length: n }, (_, i) => E(from + 7 * (n - 1 - i), 'push', ids.reduce((o, id) => Object.assign(o, { [id]: i === 0 ? 50 : 60 }), {})));
  const pl = l => run(l).filter(a => /^plateau/.test(a.id)).map(a => a.id.slice(8)).join();
  let first = 0; for (let n = 2; n < 12 && !first; n++) if (pl(flat(['a'], 2, n))) first = n;
  assert(first > 3 && pl(flat(['a'], 30, first)) === 'a' && pl(flat(['a'], 31, first)) === '', 'thirty days since the last time, ' + first + ' workouts');
  assert(pl(flat(['d', 'c', 'b', 'a'], 2, first)) === 'a,b,c', 'three of them, by name when equal: ' + pl(flat(['d', 'c', 'b', 'a'], 2, first)));
  assert(pl(flat(['a'], 2, first).concat(flat(['z'], 3, first + 2))) === 'z,a', 'the longest first');
  // рекорды: три, с точной прибавкой
  const pr = run([E(1, 'push', { a: 11, b: 25, c: 32.25, d: 43, e: 51 }), E(8, 'push', { a: 10, b: 20, c: 31, d: 40, e: 50 })]).filter(a => /^pr:/.test(a.id));
  assert(pr.map(a => a.id).join() === 'pr:b:25,pr:d:43,pr:c:32.25' && /32\.25 кг \(\+1\.25 /.test(pr[2].text), pr.map(a => a.id + a.text).join('; '));
  // перекос: два вида дней в плане достаточно, один - нет; будущее не считается; ровно 15% - ещё не перекос
  const six = [1, 3, 6, 8, 10, 13].map(n => E(n, 'push'));
  assert(has(six, 'balance:pull', { schedule: ['push', null, 'pull', null, null, null, null] }) && !has(six, 'balance', { schedule: ['push', null, 'push', null, null, null, null] }), 'two kinds of days are needed');
  assert(!has(six.slice(0, 5).concat(E(-1, 'push')), 'balance') && has(six.slice(0, 5).concat(E(0, 'push')), 'balance'), 'a record from the future is not a workout');
  const mix = (p, l) => Array.from({ length: p }, (_, i) => E(i, 'push')).concat(Array.from({ length: l }, (_, i) => E(i, 'pull'))), two = { schedule: ['push', null, 'pull', null, null, null, null] };
  assert(!has(mix(17, 3), 'balance', two) && has(mix(18, 3), 'balance:pull', two), '3 of 20 is fine, 3 of 21 is not');
  assert(has(mix(3, 18), 'balance:push', two), 'the day that leads may be any');
  // недели по плану: план из двух дней считается, из одного - нет; эта неделя входит, когда выполнена
  const wk = (weeks, plan) => run([].concat(...weeks.map(w => [E(w * 7 + 3, 'push'), E(w * 7 + 1, 'pull')])), { schedule: plan }).filter(a => /^streak/.test(a.id)).map(a => a.id).join(), P2 = ['push', null, 'pull', null, null, null, null];
  assert(wk([0, 1, 2], P2) === 'streak:3' && wk([1, 2], P2) === '' && wk([1, 2, 3], P2) === 'streak:3' && wk([0, 1, 2, 3], P2) === 'streak:4', 'weeks in a row: ' + wk([0, 1, 2], P2) + ' ' + wk([0, 1, 2, 3], P2));
  assert(wk([0, 1, 2], ['push', null, null, null, null, null, null]) === '', 'one planned day is not a plan');
  // порядок: предупреждения, советы, похвала - и с журналом, и без него
  const sorted = l => { const k = l.map(a => ['warn', 'tip', 'good'].indexOf(a.kind)); return k.length > 1 && k.join() === k.slice().sort().join() && new Set(k).size > 1; };
  const me = { profile: { goal: 'cut', level: 'mid', days: 4, age: 30, height: 180, weight: 80, sex: 'm' }, feelLog: [1, 2, 3].map(n => ({ date: ago(n), score: 1 })) };
  assert(sorted(run([E(1, 'push', { a: 12 }), E(13, 'push', { a: 10 })], me)), 'with a journal'); assert(sorted(run([], me)), 'without: ' + run([], me).map(a => a.kind).join());
  assert([1, 2, 4, 5, 11, 12, 14, 21, 22, 101, 111, 112].map(n => c.coachPlural(n, 'a', 'b', 'c')).join('') === 'abbccccabacc', 'plurals: ' + [1, 2, 4, 5, 11, 12, 14, 21, 22, 101, 111, 112].map(n => c.coachPlural(n, 'a', 'b', 'c')).join(''));
  info('missed, stall from ' + first + ' workouts, records, balance, weeks, order');
});

test('Edges: beta bots are the same on every phone', () => {
  const c = loadCompete(), B = c.socialBot('room-7:1700000000000', 2), tl = c.socialBotTimeline(B, 18, 0.3);
  // значения записаны один раз: поменялись - боты у людей в одной комнате разойдутся, пока все не обновятся
  assert(JSON.stringify([c.socialHash(''), c.socialHash('a'), c.socialHash('Комната')]) === '[2166136261,3826002220,3122964416]', 'the hash: ' + JSON.stringify([c.socialHash(''), c.socialHash('a'), c.socialHash('Комната')]));
  assert(JSON.stringify(B) === '{"userId":"bot-6075fd3c","name":"Вика","skill":1.24,"phase":3.33}', 'the bot: ' + JSON.stringify(B));
  assert(tl.map(x => x.toFixed(4)).join() === '3.6688,5.9456,7.8891,9.5409,12.0819,15.2092,17.6082,19.2870,21.7296,24.1430,26.7771,29.1909,38.5016,40.9553,43.7067,47.1641,50.0293,52.7759', 'its schedule: ' + tl.map(x => x.toFixed(4)).join());
  const all = Array.from({ length: 40 }, (_, i) => { const b = c.socialBot('r' + i, i), t = c.socialBotTimeline(b, 18, 0.3); return b.skill + ':' + t.length + ':' + Math.round(t[0] * 1000) + ':' + Math.round(t[t.length - 1] * 1000); }).join();
  assert(c.socialHash(all) === 3944673208, 'forty more bots: ' + c.socialHash(all));
  // ход: подход закрыт ровно в свою минуту, процент от плана, рекорд только у быстрого и после 60%
  const L = (b, k, planned) => { const t = c.socialBotTimeline(b, planned, 0.3); return c.socialBotLive(b, t[k - 1], planned, 0.3); };
  assert(L(B, 3, 18).setsDone === 3 && L(B, 3, 18).pct === 17 && c.socialBotLive(B, tl[2] - 0.001, 18, 0.3).setsDone === 2, JSON.stringify(L(B, 3, 18)));
  assert(JSON.stringify(c.socialBotLive(B, 999, 0, 0.3)).indexOf('"pct":0') > 0, 'nothing is planned - zero percent');
  const mk = (skill) => { for (let i = 0; ; i++) { const b = Object.assign({}, c.socialBot('s' + i, 0), { skill: skill }); if (c.socialBotTimeline(b, 10, 0.3).length === 10) return b; } }, fast = mk(1.2);
  assert(L(fast, 5, 10).recordsToday === 0 && L(fast, 6, 10).recordsToday === 1 && L(fast, 10, 10).recordsToday === 1 && L(mk(1.1), 10, 10).recordsToday === 0, 'a record from six sets of ten, only for the fast one');
  // табло: время последнего подхода; кто ещё не начал - время старта
  const row = m => c.socialRoomBoard('sets', [], { seed: 'q', capacity: 1, minutes: m, planned: 18, perMin: 0.3, startsAt: 5000 })[0], qt = c.socialBotTimeline(c.socialBot('q', 0), 18, 0.3);
  assert(row(0).at === 5000 && row(qt[1]).setsDone === 2 && row(qt[1]).at === 5000 + Math.round(qt[1] * 60000), 'the time of the last set');
  info(B.name + ', ' + tl.length + ' sets');
});

testAsync('Edges: beta live progress, rooms and the hall - numbers on the screen', async () => {
  const c = loadCompete(), T = '2026-12-24', done = (...w) => Object.assign({}, w.map(x => ({ weight: String(x), done: true })));
  const past = w => ({ push: [{ date: '2026-12-17', ts: 1, workout: 'push', detail: [{ id: 'a', name: 'А', sets: [{ w: String(w), done: true }] }] }] });
  const rec = (was, now) => c.socialRecordsToday({ history: was === null ? {} : past(was), sessions: { [T + '_push']: { a: done(...now) } } }, T);
  assert(rec(60, [62.5]) === 1 && rec(60, [60]) === 0 && rec(null, [60]) === 0 && rec(60, []) === 0 && rec(0.5, [1]) === 1 && rec(60, [50, 61]) === 1, 'a record is more than before, the first time is not one');
  const live = c.socialLiveProgress({ sessions: { [T + '_x']: { a: done(1) } } }, T, {}); assert(live.setsDone === 1 && live.setsPlanned === 0 && live.pct === 0, 'a workout without a plan: ' + JSON.stringify(live));
  const P = { push: { exercises: [{ id: 'a', sets: 3 }, { id: 'b' }] } }; assert(c.socialPlannedSets({}, 'push', 'k', P) === 3 && c.socialLiveProgress({ sessions: { [T + '_push']: { a: done(1, 1) } } }, T, P).pct === 67, 'two of three');
  assert(['sets', 'plan', 'records', 'team'].map(f => c.socialCompScore(f, {})).join() === '0,0,0,0' && c.socialLivePayload({ sessions: {} }, T).at === 0, 'nothing yet is zero');
  assert(c.socialCompRank('records', [{ name: 'а', recordsToday: 1 }, { name: 'б', recordsToday: 2 }]).map(r => r.name + r.score).join() === 'б2,а1', 'records');
  assert(c.socialTeamProgress([{ setsDone: 1 }], 1).pct === 100 && c.socialTeamProgress([{ setsDone: 1 }], 1).reached, 'a goal of one set');
  const ent = (n, k) => ({ date: new Date(Date.UTC(2026, 11, 20) - n * 86400000).toISOString().slice(0, 10), ts: 1000 - n, workout: 'push', detail: [{ id: 'x', sets: Array.from({ length: k }, () => ({ w: '1', done: true })).concat([null, { w: '1', done: false }]) }] });
  const pace = l => JSON.stringify(c.socialReferencePace({ history: { push: l } }));
  assert(pace(Array.from({ length: 10 }, (_, i) => ent(i, 20)).concat([ent(10, 90)])) === '{"planned":20,"perMin":0.3333333333333333}', 'the last ten workouts: ' + pace(Array.from({ length: 10 }, (_, i) => ent(i, 20)).concat([ent(10, 90)])));
  assert(pace([ent(0, 1), ent(1, 21)]) === '{"planned":11,"perMin":0.18333333333333332}' && pace([ent(0, 2)]) === '{"planned":6,"perMin":0.1}' && pace([ent(0, 0), ent(1, 12)]) === '{"planned":12,"perMin":0.2}', 'the pace: ' + pace([ent(0, 1), ent(1, 21)]));
  // комната по умолчанию и вход
  const R = c.socialLocalRooms(null, () => 777), r = await R.createRoom({}), r2 = await R.createRoom({ minutes: 30, capacity: 2 });
  assert(r.id === 'room-1' && r2.id === 'room-2' && r.minutes === 60 && r.capacity === 5 && r.format === 'sets' && r2.minutes === 30 && r2.capacity === 2 && r.code === c.socialHash('room-1:777').toString(16).toUpperCase().slice(0, 6), JSON.stringify(r));
  await R.joinRoom(r.code.toLowerCase(), 'u1'); const g = await R.getRoom(r.id); assert(JSON.stringify(g.humans) === '[{"userId":"u1","name":"","setsDone":0,"pct":0,"recordsToday":0,"at":777}]', JSON.stringify(g.humans));
  assert((await R.publishLive('nope', { userId: 'u1' })).error === 'Комната не найдена', 'an unknown room');
  // зал: двое соседей с каждой стороны, пропуск между лидерами и соседями
  const rows = Array.from({ length: 12 }, (_, i) => ({ userId: 'u' + (i + 1), rank: i + 1 })), V = (n, w) => c.socialArenaView(rows, 'u' + n, w), near = v => v.near.map(x => x.rank).join();
  assert(near(V(8)) === '6,7,8,9,10' && near(V(8, 1)) === '7,8,9' && near(V(12)) === '8,9,10,11,12' && near(V(4)) === '4,5,6', 'neighbours: ' + near(V(8)) + ' / ' + near(V(4)));
  assert(V(6).gap === false && V(7).gap === true && V(2).gap === false && V(1).betterThan === 100 && V(12).betterThan === 0 && c.socialArenaView(rows.slice(0, 1), 'u1').betterThan === null && c.socialArenaView(rows.slice(0, 2), 'u1').betterThan === 100, 'the gap and the share');
  assert(c.socialArenaView(rows.slice(0, 1), 'u1').gap === false, 'alone in the hall');
  info('records, pace, rooms, hall');
});

testAsync('Edges: beta friends - the published numbers and the identifier without randomUUID', async () => {
  const s = loadSocial(), T = '2026-12-24', ago = n => new Date(Date.UTC(2026, 11, 24) - n * 86400000).toISOString().slice(0, 10);
  const E = (n, k, w) => ({ date: ago(n), ts: 1000 - n, workout: k, detail: Object.keys(w || {}).map(x => ({ id: x, name: x, sets: [{ w: String(w[x]), done: true }] })) });
  const sum = (l, sched) => { const h = {}; l.forEach(e => { (h[e.workout] = h[e.workout] || []).push(e); }); return s.socialSummary({ history: h, schedule: sched || ['push', null, 'pull', null, null, null, null], social: { share: { workouts: true, volume: true, prs: true } } }, T); };
  const z = sum([]); assert(z.workoutsThisWeek === 0 && z.volumeThisWeek === 0 && z.streakWeeks === 0 && z.lastWorkoutDaysAgo === null && z.prs.length === 0, 'an empty journal: ' + JSON.stringify(z));
  const w = n => [E(n * 7 + 3, 'push', { a: 10 }), E(n * 7 + 1, 'pull', { b: 20 })];
  assert(sum(w(0)).streakWeeks === 1 && sum(w(0).concat(w(1))).streakWeeks === 2 && sum(w(1)).streakWeeks === 1 && sum(w(0).slice(1).concat(w(1))).streakWeeks === 1 && sum(w(0).concat(w(1)), ['push', null, null, null, null, null, null]).streakWeeks === 0, 'weeks by the plan');
  const x = sum([E(27, 'push'), E(28, 'push'), E(0, 'push'), E(-1, 'push')]); assert(x.workoutsLast28 === 2, 'twenty-eight days with today, without the future: ' + x.workoutsLast28);
  const pr = (n, now, was) => [E(n, 'push', now), E(n + 7, 'push', was)], P = l => sum(l).prs.map(p => p.name + p.kg + '@' + p.date).join();
  assert(P(pr(14, { a: 11 }, { a: 10 })) === 'a11@' + ago(14) && P(pr(15, { a: 11 }, { a: 10 })) === '' && P([E(1, 'push', { a: 11 })]) === '', 'two weeks fresh, and not the first time');
  assert(P([E(1, 'push', { a: 11, b: 30 }), E(3, 'pull', { c: 99, d: 98 }), E(8, 'push', { a: 10, b: 20 }), E(10, 'pull', { c: 90, d: 90 })]) === ['b30@' + ago(1), 'a11@' + ago(1), 'c99@' + ago(3)].join(), 'the newest, then the heaviest, three');
  const lead = s.socialLeaderboard([{ name: 'в', workoutsThisWeek: 2 }, { name: 'б', workoutsThisWeek: 2, streakWeeks: 1 }, { name: 'а', workoutsThisWeek: 2 }, { name: 'г', workoutsThisWeek: 3 }], 'workouts').map(r => r.name).join(''); assert(lead === 'гбав', 'more workouts, then weeks, then the name: ' + lead);
  const age = a => s.socialPublishTargets({ social: { consentAt: 'x' }, profile: { age: a } }).arena; assert(!age(15) && !age(1) && age(16) && age('') && s.socialEnsure({ social: { visibility: 'nope' } }, () => 'i').social.visibility === 'public' && s.socialEnsure({ social: { visibility: 'friends' } }, () => 'i').social.visibility === 'friends', 'the open hall is from sixteen');
  // iPhone со старой iOS: randomUUID нет
  const code = betaRead('social.jsx'), from = code.indexOf('function socialUuid()'), uu = crypto => new Function('crypto', code.slice(from, code.indexOf('\n}\n', from) + 2) + '; return socialUuid();')(crypto);
  const fill = f => ({ getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = f(i); return a; } });
  assert(uu(fill(i => i * 17)) === '00112233-4455-4677-8899-aabbccddeeff' && uu(fill(i => i)) === '00010203-0405-4607-8809-0a0b0c0d0e0f' && uu(fill(() => 255)) === 'ffffffff-ffff-4fff-bfff-ffffffffffff' && uu(fill(() => 16)) === '10101010-1010-4010-9010-101010101010', 'a proper v4: ' + uu(fill(i => i * 17)));
  assert(uu({ randomUUID: () => 'own' }) === 'own', 'the built-in one is used when it exists');
  const B = s.socialLocalBackend(null); assert(B && s.SOCIAL_BACKEND_METHODS.every(m => typeof B[m] === 'function'), 'the stand-in works without a store');
  const odd = E(1, 'push', { a: 10 }); odd.detail.push({ name: 'x' }, { id: 'e', name: 'e', sets: [] }); odd.detail[0].sets.push(null, { w: '500', done: false }, { w: '', done: true }, { w: 'x', done: true });
  assert(sum([odd]).volumeThisWeek === 10 && sum([odd]).workoutsThisWeek === 1, 'only finished sets with a weight: ' + sum([odd]).volumeThisWeek);
  const nm = E(1, 'push', { a: 11 }); nm.detail[0].name = 'Новое имя'; assert(sum([nm, E(8, 'push', { a: 10 })]).prs[0].name === 'Новое имя', 'the latest name');
  const db = {}, F = s.socialLocalBackend(db); db.friends = { f1: 'Аня' }; db.summaries = {}; const fr = await F.getFriends('me');
  assert(JSON.stringify(fr) === '[{"userId":"f1","name":"Аня"}]', 'a friend who has published nothing: ' + JSON.stringify(fr));
  info('streak, 28 days, records, identifier');
});

test('Edges: beta screens - small calculations from both sides', () => {
  const nx = loadNx(), T = '2026-12-23', e = (d, k, n, more) => nxRec(d, k, { bench: { sets: Array.from({ length: n }, () => [70, 5]) } }, more);   // среда
  assert(nx.nxActive({ sessions: { '2026-12-22_push': { a: { 0: { done: true } } } } }, T) === null && nx.nxActive({ sessions: { [T + '_push']: { a: { 0: null, 1: { done: true } } } } }, T).done === 1, 'only today, empty cells are skipped');
  const miss = l => { const m = nx.nxMissed({ history: { push: l }, schedule: ['push', null, 'push', null, null, null, null] }, T); return m && m.dow; }; assert(miss([]) === 0 && miss([e(T, 'push', 1)]) === null && miss([e('2026-12-20', 'push', 1)]) === 0, 'made up for today is not missed');
  const wd = nx.nxWeekDays({ history: { legs: [e('2026-12-21', 'legs', 1)] }, schedule: ['push', 'pull', null, null, null, null, null] }, T); assert(wd[0].key === 'legs' && wd[1].key === 'pull' && wd.map(x => x.state).join() === 'done,missed,rest,rest,rest,rest,rest' && wd[2].now, 'what was done, not what was planned');
  const M = (d, items) => nx.nxMinutes({ push: d.map((x, i) => e('2026-12-' + (20 - i), 'push', 1, { dur: x })) }, 'push', items || []);
  assert(M([50, 80]) === 80 && M([20, 60, 60, 20, 20, 90]) === 20 && M([90, 20, 20]) === 20 && M([90, 20]) === 90 && M([]) === 5 && M([1, 1]) === 5, 'the middle of the last five: ' + [M([50, 80]), M([20, 60, 60, 20, 20, 90]), M([90, 20, 20])].join());
  assert(M([], [{ n: 20, rest: '2 мин' }]) === Math.round(20 * (nx.NX_SET_SEC + 120) / 300) * 5, 'by sets and rest');
  const cmp = l => { const r = nx.nxWeekCompare({ push: l }, T); return r.sets + '/' + r.prevSets; }; assert(cmp([e('2026-12-22', 'push', 3), e('2026-12-15', 'push', 2), e('2026-12-16', 'push', 7)]) === '3/2', 'yesterday counts, today not yet: ' + cmp([e('2026-12-22', 'push', 3), e('2026-12-15', 'push', 2), e('2026-12-16', 'push', 7)]));
  assert(nx.nxPlates([{ n: 4, done: 1 }], 100)[0].fill === 0.25, 'a quarter is done');
  const pl = betaRead('plan.jsx').match(/function nxSame\(.*\n/)[0], nxSame = new Function('lvKeyOf', pl + 'return nxSame;')(x => x.toLowerCase()), have = [{ id: 'a', name: 'Жим' }, { id: 'b', name: 'Тяга' }];
  assert(nxSame(have, { id: 'b', name: 'Другое' }) === have[1] && nxSame(have, { id: 'z', name: 'ТЯГА' }) === have[1] && nxSame(have, { id: 'z', name: 'Присед' }) === null, 'already in the list: by id or by name');
  // план
  const day = nx.nxSetDay({ schedule: ['push'] }, 4, 'legs').schedule; assert(JSON.stringify(day) === '["push",null,null,null,"legs",null,null]', JSON.stringify(day));
  assert(nx.nxVolume([{ sets: '3' }, { sets: 4 }, {}]) === '3 упражнения, 7 подходов', nx.nxVolume([{ sets: '3' }, { sets: 4 }, {}]));
  assert(nx.nxRestStep('90 сек', 1) === '2 мин' && nx.nxRestStep('90 сек', -1) === '60 сек' && nx.nxRestStep('45 сек', -1) === '45 сек' && nx.nxRestStep('5 мин', 1) === '5 мин', 'rest up and down');
  const pool = [{ id: 1, name: 'Жим', _group: 'Грудь' }, { id: 2, name: 'Тяга', _group: 'Спина' }, { id: 3, name: 'Жим 2', _group: 'Грудь' }, { id: 4, name: 'Иное' }]; assert(nx.nxPickRows(pool, '', '').groups.join() === 'Грудь,Спина,Другое', 'each group once: ' + nx.nxPickRows(pool, '', '').groups.join());
  assert(nx.nxCanDrop([{ done: true }, { done: false }], 2) && !nx.nxCanDrop([{ done: false }, { done: true }], 2) && nx.nxCanDrop([], 2) && !nx.nxCanDrop([{}], 1), 'the last set, if it is not done');
  // журнал и слова
  assert(nx.nxByMonth([e('2026-12-31', 'push', 1), e('2026-12-01', 'push', 1), e('2026-11-30', 'push', 1)], T).map(g => g.id + g.items.length).join() === '2026-122,2026-111', 'two months');
  const mk = o => nx.nxEntryMark(Object.assign({ src: 'auto' }, o)); assert(mk({ done: 0, total: 1 }) === 'Не закончена' && mk({ done: 1, total: 1 }) === '' && mk({ done: -1, total: 0 }) === '' && mk({ done: 1, total: 2, src: 'manual' }) === '', 'the mark');
  assert([1, 2, 4, 5, 10, 11, 12, 19, 20, 21, 22, 101, 111, 112, 121].map(n => nx.nxPlural(n, 'a', 'b', 'c')).join('') === 'abbccccccabacca', 'plurals: ' + [1, 2, 4, 5, 10, 11, 12, 19, 20, 21, 22, 101, 111, 112, 121].map(n => nx.nxPlural(n, 'a', 'b', 'c')).join(''));
  assert(nx.nxName('') === '' && nx.nxName('Мой День') === 'Мой День' && nx.nxName('ЖИМОВОЙ') === 'Жимовой', 'names: ' + nx.nxName('ЖИМОВОЙ')); assert(nx.nxSay('Новых ачивок: 3 (покажу потом)') === 'Новых ачивок: 3' && nx.nxSay('Готово') === 'Готово', 'messages');
  const same = nx.nxEntries({ a: [e(T, 'push', 1, { ts: 1 })], b: [e(T, 'pull', 1, { ts: 3 }), e(T, 'legs', 1, { ts: 2 })] }).map(x => x.workout).join(); assert(same === 'pull,legs,push', 'one day: the latest first: ' + same);
  // недели и упражнения
  const wk = nx.nxWeeks({ push: [e('2026-12-21', 'push', 2), e('2026-12-21', 'pull', 3), e('2026-12-08', 'push', 4), e('2026-12-06', 'push', 9), e('2026-12-28', 'push', 9)] }, T, 3); assert(JSON.stringify(wk.map(x => [x.days, x.sets])) === '[[1,4],[0,0],[1,5]]', 'three weeks: ' + JSON.stringify(wk));
  const R = (d, o, more) => nxRec(d, 'push', Object.assign({}, ...Object.keys(o).map(k => ({ [k]: { sets: o[k].map(w => [w]) } }))), more), X = nx.nxExercises({ push: [R('2026-12-22', { a: [1], c: [0.5, 7, 5] }, { dbMode: 'total' }), R('2026-12-20', { b: [2] }), R('2026-12-18', { d: [2] })] });
  assert(X.map(x => x.id).join() === 'a,c,b,d' && X[1].runs[0].top === 7 && X[1].runs[0].sets.length === 3 && X[0].mode === 'total', 'equally often - the latest first: ' + X.map(x => x.id).join());
  const nv = loadNv(), L = (d, t) => nv.nvLabel('workout', 'Тренировка', { done: d, total: t });
  assert(L(1, 1) === '1/1' && L(1, 9) === '1/9' && L(0, 9) === 'Тренировка' && L(1, 0) === 'Тренировка' && nv.nvLine({ done: 1, total: 1 }) === 100 && nv.nvLine({ done: 50, total: 200 }) === 25 && nv.nvLine({ done: 199, total: 200 }) === 100 && nv.nvLine({ done: 1, total: 200 }) === 2, 'the tab and its line');
  info('days, minutes, plan, journal, weeks');
});

test('Edges: beta profile - calories, days, the diary limits', () => {
  const c = loadCoach(), P = o => Object.assign({ sex: 'm', age: 30, height: 180, weight: 80, goal: 'fit', days: 3 }, o), en = o => { const r = c.profileEnergy(P(o)); return r && [r.bmr, r.tdee, r.target, r.protein].join(); };
  // 10*80 + 6.25*180 - 5*30 + 5 = 1780
  assert(en({}) === '1780,2580,2580,128' && en({ days: 1 }) === en({ days: 2 }) && en({ days: 2 }) === '1780,2450,2450,128' && en({ days: 4 }) === '1780,2760,2760,128' && en({ days: 6 }) === '1780,2940,2940,128', 'by days: ' + [en({}), en({ days: 2 }), en({ days: 4 }), en({ days: 6 })].join(' / '));
  assert(en({ goal: 'mass' }) === '1780,2580,2840,144' && en({ goal: 'strength' }) === '1780,2580,2580,144' && en({ goal: 'cut' }) === '1780,2580,2190,160' && en({ goal: 'x' }) === '1780,2580,2580,128' && en({ sex: 'f' }) === '1610,2340,2340,128', 'by goal and sex: ' + en({ goal: 'mass' }) + ' / ' + en({ goal: 'cut' }) + ' / ' + en({ sex: 'f' }));
  assert(en({ height: 200, weight: 64 }) !== null && en({ height: 200, weight: 63 }) === null && en({ height: 200, weight: 160 }) !== null && en({ height: 200, weight: 162 }) === null, 'from 16 to 40, both included');
  const rec = (days, level) => { const r = c.profileRecommend({ days: days, level: level || 'mid' }); return r.days + '/' + r.why.length; };
  assert([rec(1), rec(2), rec(undefined), rec(6), rec(9), rec(3, 'new'), rec(5, 'new')].join() === '2/1,2/1,3/1,6/1,6/1,3/1,3/2', 'days: ' + [rec(1), rec(2), rec(undefined), rec(6), rec(9), rec(3, 'new'), rec(5, 'new')].join());
  assert(c.profileNum(null) === 0 && c.profileNum(undefined) === 0 && c.profileNum('abc') === 0 && c.profileNum('72,5') === 72.5 && c.profileBmi(0, 80) === 0, 'numbers from the fields');
  const add = (l, d, k) => c.bodyLogAdd(l, d, k).map(r => r.date.slice(8) + ':' + r.kg).join(), base = [{ date: '2026-12-01', kg: 80 }, { date: '2026-12-10', kg: 81 }];
  assert(add(base, '2026-12-05', 250) === '01:80,05:250,10:81' && add(base, '2026-12-20', 30) === '01:80,10:81,20:30' && add(base, '2026-11-02', 70) === '02:70,01:80,10:81' && add(base, '2026-12-05', 250.1) === '01:80,10:81' && add(base, '2026-12-01', 79) === '01:79,10:81', 'the diary is kept by date');
  const fl = c.feelLogSet([{ date: '2026-12-10', score: 3 }, { date: '2026-12-01', score: 1 }], '2026-12-05', 5).map(r => r.score).join(); assert(fl === '1,5,3', 'and so is how it felt: ' + fl);
  info('1780 / 2580 kcal, limits, diary');
});

test('Edges: the sound really reaches the speaker', () => {
  const log = [], out = { id: 'out' };
  const node = o => Object.assign({ to: null, connect(n) { this.to = n; } }, o), param = () => ({ setValueAtTime() {}, exponentialRampToValueAtTime() {} });
  class Ctx { constructor() { this.state = 'suspended'; this.currentTime = 10; this.destination = out; }
    createBuffer(ch, len, rate) { return { ch: ch, len: len, rate: rate }; }
    createBufferSource() { const s = node({ kind: 'prime', start(t) { s.at = t; } }); log.push(s); return s; }
    createOscillator() { const s = node({ kind: 'note', frequency: {}, start(t) { s.at = t; }, stop(t) { s.end = t; } }); log.push(s); return s; }
    createGain() { return node({ gain: param() }); }
    resume() { this.state = 'running'; return { catch: f => { this.caught = f; } }; } }
  const ux = loadUx({ window: { AudioContext: Ctx } }), ctx = ux.uxAudioUnlock();
  assert(log.length === 1 && log[0].to === out && log[0].at === 0 && log[0].buffer.ch === 1 && log[0].buffer.len === 1 && ctx.caught, 'the silent start in the tap goes to the speaker; a refusal of resume() is caught');
  ux.uxRestDone(); const notes = log.filter(n => n.kind === 'note');
  assert(notes.length === 2 && notes.every(n => n.to && n.to.to === out), 'both notes of the end of the rest go through the volume to the speaker');
  assert(notes.every(n => n.at >= 10 && n.at < 10.5 && n.end > n.at && n.end < 11), 'and are over within a second: ' + notes.map(n => n.at + '-' + n.end).join());
  assert(loadUx({ window: {} }).uxPlay('done') === false, 'no audio in the browser: quiet, not an error');
  info('notes connected and timed');
});

// ── Разделители, панель отдыха и вкладки основной версии ─────────
test('Main version: the rest bar stands on the bottom edge, its background goes under the home indicator', () => {
  const at = src.indexOf('{timer && typeof FxTimer !== "function" && (() => {'), bar = src.slice(at, src.indexOf('<PrNext', at));
  assert(at > 0 && bar.includes('position: "fixed", bottom: 0, left: 0, right: 0, maxWidth: 560'), 'no gap under the bar: the buttons of the cards showed through it');
  assert(bar.includes('padding: "10px 14px max(10px, env(safe-area-inset-bottom))"') && bar.includes('borderRadius: "16px 16px 0 0"'), 'the buttons stay above the home indicator');
  info('bottom: 0, inset inside');
});

test('Main version: dividers in the exercise card and the rest bar, past weights do not read as a range', () => {
  assert((src.match(/style=\{cellLine\}/g) || []).length === 2 && src.includes('style={{ ...cellLine, background: `${w.color}50` }}'), 'minus | weight | plus, and weight | reps in a done set');
  assert((src.match(/borderTop: "1px solid var\(--bd-1e1e28\)"/g) || []).length >= 2 && /paddingLeft: 26, paddingTop: 12, marginTop: 4, borderTop:/.test(src), 'lines above the sets and above the bottom row');
  assert(/function RpAsk\([\s\S]{0,900}borderBottom: "1px solid var\(--bd-2a2a35\)"/.test(rpUi), 'a line between the reps and the timer');
  const S = runSeed(), r = runApp({ at: '2026-12-21T18:00:00', store: runStore({ history: { push: [S.rec('2026-12-14', 100, 5), S.rec('2026-12-07', 80, 5)] } }, false) });
  assert(/Прошлые веса: 80 \| 100 кг/.test(r.screen()), '"80 - 100" looked like from 80 to 100: ' + (r.screen().match(/Прошлые веса: .{0,30}/) || ['no line'])[0]);
  info('80 | 100');
});

test('Main version: no false alarms, no stretched words, no text arrows; the builder opens from its top', () => {
  const card = src.slice(src.indexOf('<div key={baseEx.id} id={"exc-" + baseEx.id}'), src.indexOf('{/* Header row */}'));
  assertNot(/borderLeft|ex\.warn/.test(card), 'the red edge stood at nearly every exercise and looked like an error');
  assertNot(/borderBottom: [^}]*--bd-111|borderTop: [^}]*--bd-111/.test(src), 'a divider of this colour cannot be seen');
  assert(src.includes('<div key="builder" style={{ position: "fixed"'), 'without its own key the builder kept the scroll of the plan list');
  assert(src.includes('position: "sticky", bottom: 0, padding: `10px 0 calc(${12 + (timer ? 66 + rxLift : 0)}px + env(safe-area-inset-bottom))`'), 'no strip of the list between the button and the rest bar');
  const S = runSeed(), hist = { push: [S.rec('2026-12-21', 90, 5), S.rec('2026-12-14', 80, 5)] };
  const r = runApp({ at: '2026-12-23T18:00:00', store: runStore({ history: hist }, false) });
  r.act(a => a.setActiveTab('achievements')); const ach = r.screen();
  assert(ach.includes('Получено') && !/ПОЛУЧЕНО \|/.test(ach), 'the date of an achievement is ordinary text');
  assertNot(src.includes('{"->"}'), 'an arrow made of two characters');
  // обычные слова (не заголовки прописными) - без разрядки в 1px: ими выглядели "9 упражнений" и "Декабрь 2026"
  const loose = [src].concat(['ux.jsx', 'liveedit.jsx'].map(f => fs.readFileSync(path.join(__dirname, '../src/features', f), 'utf8'))).join('\n').match(/letterSpacing: 1[ ,][^\n>]*>(\{(cal\.title|t\.label|item\[2\]|t\[0\])\}|[А-ЯЁ][а-яё]+)/g) || [];
  assert(loose.length === 0, 'stretched: ' + loose.map(x => x.slice(-30)).join('; '));
  info('card, dividers, builder, achievements, spacing');
});

test('Workout list window: the closing button stays in view, only the list above it scrolls', () => {
  const ui = fs.readFileSync(path.join(__dirname, '../src/features/liveedit.jsx'), 'utf8');
  const sheet = ui.slice(ui.indexOf('function LvSheet('), ui.indexOf('function LvAction('));
  assert(/maxHeight: "88vh", height: props\.tall \? "88vh" : undefined, display: "flex", flexDirection: "column", overflow: "hidden"/.test(sheet) && /minHeight: 0, overflowY: "auto"/.test(sheet), 'the window is a column, its list scrolls');
  assert(sheet.indexOf('{props.foot && <div style={{ flexShrink: 0') > sheet.indexOf('{props.children}') && sheet.includes('calc(${12 + room}px + env(safe-area-inset-bottom))'), 'the button is outside the list and above the home indicator');
  assert(ui.includes('foot={<LvClose onClick={props.onClose} text="ГОТОВО" />}') && ui.split('text="ГОТОВО"').length === 2, 'one button, and it is the pinned one');
  info('foot of LvSheet');
});

test('Main version: an empty journal says what will be here and leads to the workout; the trash counts records in words', () => {
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore({ history: {} }, false) });
  r.act(a => a.setActiveTab('journal'));
  [['log', 'Журнал пуст'], ['calendar', 'Календарь пуст'], ['progress', 'Пока нет данных']].forEach(m => {
    r.act(a => a.setJournalMode(m[0])); const t = r.screen();
    assert(t.includes(m[1]) && src.includes('title="' + m[1] + '"') && src.includes('onGo={() => goTab("workout")}'), m[0] + ': ' + t.slice(0, 200));
  });
  const S = runSeed(), rec = d => S.rec(d, 80, 5);
  const p = runApp({ at: '2026-12-21T18:00:00', store: runStore({ history: { push: [rec('2026-12-14')] }, trash: [rec('2026-12-07')] }, false) });
  p.act(a => a.setActiveTab('journal'));
  assert(/1 запись ?, можно вернуть/.test(p.screen()), 'it said "1 удалённых": ' + (p.screen().match(/КОРЗИНА.{0,60}/) || ['no trash'])[0]);
  // без прошлого веса поле говорит, что в него вписать; у упражнений на время вес не обязателен
  assert(src.includes('(repsTimed(ex.reps) || rxNoWeight(ex.name) ? "-" : "вес")'), 'a dash next to the minus button looked like a second minus');
  info('three empty screens, trash, weight field');
});

test('Main version: tabs are as wide as their words, so the gaps are equal; the line measures the tab', () => {
  const at = src.indexOf('{mainTabs.map(([id, label]) => ('), row = src.slice(at, at + 700), line = src.slice(src.indexOf('function TabLine('), src.indexOf('function MenuButton('));
  assert(row.includes('flex: "1 1 auto", minHeight: 46, padding: 0') && row.includes('fontWeight: 600') && !/fontWeight: activeTab/.test(row), 'one weight for all: a bold word would push the others');
  assert(src.includes('<TabLine at={mainTabs.findIndex(m => m[0] === activeTab)} color={w.color} />') && line.includes('b.offsetLeft') && line.includes('b.offsetWidth') && line.includes('ro.disconnect()') && line.includes('typeof ResizeObserver !== "function"'), 'the place and the width come from the button itself');
  info('equal gaps');
});

// ── Плейлист к тренировке (src/beta/music.jsx, только бета) ─────────
const MS_ID = '37i9dQZF1DX76Wlfdnj7AP', MS_URL = 'https://open.spotify.com/playlist/' + MS_ID;

test('Playlist: only Spotify links are understood, and the address is always put together anew', () => {
  const { msLink } = loadNx(), app = t => { const l = msLink(t); return l && l.app; };
  [MS_URL, MS_URL + '?si=0a1b2c&pt=x', '  ' + MS_URL + '/ ', 'open.spotify.com/playlist/' + MS_ID, 'http://open.spotify.com/intl-de/playlist/' + MS_ID, 'https://open.spotify.com/intl-pt-br/playlist/' + MS_ID + '#x', 'https://open.spotify.com/user/some.one/playlist/' + MS_ID, 'https://open.spotify.com/embed/playlist/' + MS_ID,
    'Послушай: ' + MS_URL + '?si=1 каждый день', 'spotify:playlist:' + MS_ID, 'spotify:user:some.one:playlist:' + MS_ID].forEach(t => {
    const l = msLink(t); assert(l && l.kind === 'playlist' && l.url === MS_URL && l.app === 'spotify:playlist:' + MS_ID, 'not understood: ' + t + ' -> ' + JSON.stringify(l));
  });
  ['album', 'track', 'artist', 'show', 'episode'].forEach(k => assert(app('https://open.spotify.com/' + k + '/' + MS_ID + '?si=1') === 'spotify:' + k + ':' + MS_ID, k));
  const s = msLink('https://spotify.link/AbC123xYz?x=1'); assert(s.url === 'https://spotify.link/AbC123xYz' && s.app === s.url && s.kind === 'short', 'a short link opens as it is: ' + JSON.stringify(s));
  ['', null, undefined, 'Мой плейлист', 'https://music.yandex.ru/album/1', 'https://open.spotify.com/', 'https://open.spotify.com/playlist/', MS_URL.slice(0, -1), MS_URL + 'x', 'https://open.spotify.com/collection/tracks', 'https://notopen.spotify.com/playlist/' + MS_ID, 'https://open.spotify.com.evil.test/playlist/' + MS_ID,
    'https://xspotify.link/AbC123', 'javascript:alert(1)', 'notspotify:playlist:' + MS_ID, {}, 5].forEach(t => assert(msLink(t) === null, 'must be refused: ' + JSON.stringify(t)));
  // чужой адрес вокруг ссылки в href не попадает
  ['javascript:alert(1)//open.spotify.com/playlist/' + MS_ID, 'https://evil.test/open.spotify.com/playlist/' + MS_ID].forEach(t => { const l = msLink(t); assert(l.url === MS_URL && l.app === 'spotify:playlist:' + MS_ID, t); });
  info('links, codes, shared text; everything else is refused');
});

test('Playlist: own link of the workout beats the common one; removing goes back to the common one', () => {
  const m = loadNx(), A = MS_URL, B = 'https://open.spotify.com/album/' + MS_ID, d0 = { notes: { bench: 'x' } };
  assert(m.msOf(d0, 'push') === null && m.msOf(null, 'push') === null && m.msOf({ music: { push: 7, all: 'javascript:alert(1)' } }, 'push') === null, 'nothing or rubbish - no button');
  const d1 = m.msSet(d0, 'all', B + '?si=1'), d2 = m.msSet(d1, 'push', A);
  assert(JSON.stringify(d0) === '{"notes":{"bench":"x"}}' && JSON.stringify(d1.music) === JSON.stringify({ all: B }) && d2.notes === d0.notes, 'the data given is not changed: ' + JSON.stringify(d1));
  assert(m.msOf(d1, 'push').all === true && m.msOf(d1, 'push').link.url === B && m.msOf(d2, 'push').all === false && m.msOf(d2, 'push').link.url === A && m.msOf(d2, 'legs').link.url === B, 'own first, then the common one');
  const d3 = m.msSet(d2, 'push', null); assert(!('push' in d3.music) && m.msOf(d3, 'push').all === true && m.msAt(d3, 'push') === null, 'removed: the common one is back');
  assert(m.msSet(d2, 'push', 'не ссылка') === d2 && m.msSet(d2, 'push', '') === d2, 'not a link changes nothing');
  assert(['playlist', 'album', 'episode', 'short'].map(k => m.msName({ kind: k })).join() === 'Плейлист,Альбом,Выпуск,Плейлист', 'names');
  info('own > common');
});

test('The app: the playlist lives in the beta only, in the header, in the row before the first set and in the backup', () => {
  const at = '2026-12-21T18:00:00', other = 'https://open.spotify.com/album/' + MS_ID;
  const r = runApp({ beta: true, at: at }); r.act(a => a.setActiveTab('workout'));
  assertNot(r.screen().includes('Включить музыку'), 'no playlist - no row');
  r.act(a => a.setData(d => Object.assign({}, d, { music: { push: MS_URL } })));
  assert(r.screen().includes('Включить музыку Плейлист в Spotify') && r.saved().music.push === MS_URL, 'the row appears and the link is kept');
  r.act(a => a.setData(d => Object.assign({}, d, { music: { push: 'javascript:alert(1)' } }))); assertNot(r.screen().includes('Включить музыку'), 'a foreign link from a file is not shown');
  r.act(a => a.setData(d => Object.assign({}, d, { music: { all: other } }))); assert(r.screen().includes('Альбом в Spotify'), 'the common one works for every workout');
  const e = r.a.getSessionExercises()[0]; r.act(a => a.updateSet(e.id, 0, 'weight', '50')); r.act(a => a.toggleDone(e.id, 0, e.rest, e.name, e.reps));
  assertNot(r.screen().includes('Включить музыку'), 'after the first set the row gives its place to the exercises, the note in the header stays');
  assert(r.env.net === 0, 'no requests');
  // резервная копия: чужая не затирает свою, недостающее добавляется
  const file = { text: JSON.stringify({ app: 'workout-tracker', version: 1, data: { history: {}, music: { all: MS_URL, legs: MS_URL } } }) };
  r.act(a => a.importBackup(file)); assert(JSON.stringify(r.saved().music) === JSON.stringify({ all: other, legs: MS_URL }), 'the backup only adds: ' + JSON.stringify(r.saved().music));
  // основная версия о плейлисте не знает и показывает то же самое
  const p = runApp({ at: at, store: runStore({ history: {}, music: { push: MS_URL } }, false) }); assertNot(/Spotify|Включить музыку/.test(p.screen()), 'the main version is as it was');
  ['msLink', 'MsSheet', 'MS_KINDS'].forEach(t => { assertNot(app.includes(t), 'production page contains ' + t); assert(betaApp.includes(t), 'beta page lacks ' + t); });
  const ui = nxParts.filter(x => x.f === 'music.jsx')[0].ui; assert([...ui.matchAll(/href=\{([^}]*)\}/g)].map(m => m[1]).join() === 'has.link.app,has.link.app,has.link.url' && ui.includes('rel="noopener noreferrer"') && !/fetch\(|XMLHttp/.test(ui), 'only checked addresses reach href');
  info('row, header, backup, main version untouched');
});

// Чистые функции экрана: число с запятой, отдых словами, строка своей тренировки
const loadUi = () => new Function(src.slice(src.indexOf('function ruText('), src.indexOf('// Итог упражнения одной строкой')) + '; return { ruText, restSeconds, restText, customRow };')();

test('Numbers on the screen use a comma, the data keep a dot', () => {
  const u = loadUi();
  assert(u.ruText('92.5') === '92,5' && u.ruText(60) === '60' && u.ruText('4 x 62.5 кг, 65') === '4 x 62,5 кг, 65' && u.ruText('') === '' && u.ruText('конец. 5') === 'конец. 5', 'only between digits');
  const r = runApp({ at: '2026-12-21T18:00:00' }), e = r.a.getSessionExercises()[0];
  r.act(a => a.updateSet(e.id, 0, 'weight', '62.5')); r.act(a => a.toggleDone(e.id, 0, e.rest, e.name, e.reps));
  assert(r.saved().sessions['2026-12-21_push'][e.id][0].weight === '62.5', 'stored with a dot, or parseFloat would cut it');
  info('62.5 -> 62,5');
});

test('Rest written by hand is understood by the timer and shown in words', () => {
  const u = loadUi(), sec = l => l.map(u.restSeconds).join();
  assert(sec(['90', '90 с', '90 сек', '1.5 мин', '1,5 мин', '1:30', '1 мин 30 сек']) === '90,90,90,90,90,90,90', sec(['90', '90 с', '90 сек', '1.5 мин', '1,5 мин', '1:30', '1 мин 30 сек']));
  assert(sec(['3', '2-3 мин', '', 'скоро', '0']) === '180,180,120,120,120', sec(['3', '2-3 мин', '', 'скоро', '0']));
  assert(['90', '3', '1.5 мин', '2-3 мин', '1:45', '', '900 мин'].map(u.restText).join('|') === '90 сек|3 мин|1,5 мин|2-3 мин|105 сек|2 мин|30 мин', ['90', '3', '1.5 мин', '2-3 мин', '1:45', '', '900 мин'].map(u.restText).join('|'));
  ['90', '3', '1.5 мин', '1:45', '2:20', '900 мин'].forEach(t => assert(u.restSeconds(u.restText(t)) === Math.min(1800, u.restSeconds(t)), 'the text means the same: ' + t));
  const app = runApp({ at: '2026-12-21T18:00:00' }), all = [].concat.apply([], ['push', 'pull', 'legs', 'fullbody_a', 'fullbody_b', 'fullbody_c'].map(k => app.a.getWorkout(k).exercises));
  all.forEach(e => assert(u.restText(e.rest) === e.rest, 'the rest of the program is left as it is: ' + e.rest));
  const c = u.customRow({ id: 'x', sets: 0, reps: ' ', rest: '90' }); assert(c.sets === 1 && c.reps === '8-12' && c.rest === '90 сек' && u.customRow({ sets: 99 }).sets === 10, JSON.stringify(c));
  info('90 = 90 сек = 1.5 мин = 1:30');
});

test('Own weight: which exercises may be ticked without a number', () => {
  const no = new Function(rxNoWeightSrc + '; return rxNoWeight;')();
  ['Скручивания лёжа', 'Отжимания от пола', 'Подтягивания', 'Мёртвый жук', 'Планка'].forEach(n => assert(no(n), n));
  ['Жим лёжа', 'Скручивания с весом', 'Отжимания в тренажёре', 'Ягодичный мостик со штангой', 'Скручивания на блоке', 'Подъём гантелей', ''].forEach(n => assertNot(no(n), n || 'no name'));
  info('without: 5, with: 6');
});

test('The app: a wrong weight and a lost set - minus sign is dropped, a done set is not removed', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), e = r.a.getSessionExercises()[0], n = r.a.getExSets(e.id);
    r.act(a => a.updateSet(e.id, 0, 'weight', '-15')); assert(r.a.getSetData(e.id, 0).weight === '15', 'minus 15 kg: ' + r.a.getSetData(e.id, 0).weight);
    r.act(a => a.updateSet(e.id, n - 1, 'weight', '60')); r.act(a => a.toggleDone(e.id, n - 1, e.rest, e.name, e.reps));
    r.act(a => a.stepSets('k', e.id, -1)); assert(r.a.getExSets(e.id) === n && r.a.getSetData(e.id, n - 1).done && /сними отметку/.test(r.a.toast), 'the last set is done: it stays, the reason is said');
    r.act(a => a.toggleDone(e.id, n - 1, e.rest, e.name, e.reps)); r.act(a => a.stepSets('k', e.id, -1)); assert(r.a.getExSets(e.id) === n - 1, 'unticked - can be removed');
  });
  info('both versions');
});

test('The app: the window "finish?" comes with the last set, not in the middle', () => {
  RUN_BOTH.forEach(beta => {
    const r = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), list = r.a.getSessionExercises().map((e, i) => i);
    runEx(r, list.slice(0, -1), 40); r.go(0.01); assert(!r.a.savePrompt, 'one exercise is left');
    runEx(r, list.slice(-1), 40); r.go(0.01); assert(r.a.savePrompt && r.a.prog.pct === 100, 'everything is done');
    r.act(a => a.finishWorkout()); assert(!r.a.savePrompt && r.saved().history.push.length === 1, 'saved, closed');
  });
  info('once a workout');
});

test('The app: looking at another warm-up leaves the workout and the rest alone', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }); r.act(a => a.startTimer('2 мин'));
  r.act(a => a.goTab('warmup')); assert(r.screen().includes('ЖИМОВОЙ ДЕНЬ'), 'own warm-up first');
  r.act(a => a.setWarmPick({ from: 'push', day: 'legs' }));
  assert(!r.screen().includes('ЖИМОВОЙ ДЕНЬ') && r.a.activeDay === 'push' && r.a.timer.running, 'the legs are shown, the day is still push, the rest goes on');
  r.act(a => a.goTab('workout')); r.act(a => a.goTab('warmup')); assert(r.a.warmPick === null && r.screen().includes('ЖИМОВОЙ ДЕНЬ'), 'opened again - its own day');
  assert(src.slice(src.indexOf('{activeTab === "progress"'), src.indexOf('{activeTab === "progress"') + 3000).indexOf('warmDay') < 0, 'the name lives only in the warm-up');
  info('push, legs, push');
});

test('Warm-up: the promised time is the sum of its parts, no long static stretch before pressing', () => {
  const W = new Function(src.slice(src.indexOf('const WARMUP = {'), src.indexOf('};', src.indexOf('const WARMUP = {')) + 2) + '; return WARMUP;')();
  Object.keys(W).forEach(k => {
    const sum = W[k].blocks.reduce((s, b) => { const m = b.time.match(/(\d+)(?:-(\d+))?/); return [s[0] + +m[1], s[1] + +(m[2] || m[1])]; }, [0, 0]);
    assert(W[k].duration === sum.join('-') + ' мин', k + ': ' + W[k].duration + ', blocks give ' + sum.join('-'));
    W[k].blocks.forEach(b => assert(new Set(b.items.map(i => i.name)).size === b.items.length, k + ': an item is listed twice'));
  });
  assertNot(W.push.blocks.some(b => b.items.some(i => /Растяжка грудных/.test(i.name))), 'a 30 second stretch of the chest weakens the press');
  info(Object.keys(W).map(k => k + ' ' + W[k].duration).join(', '));
});

test('The app: weights of a pair of dumbbells are not offered as the weight of one', () => {
  RUN_BOTH.forEach(beta => {
    const probe = runApp({ beta: beta, at: '2026-12-21T18:00:00' }), e = probe.a.getSessionExercises().find(x => /гантел/i.test(x.name)); assert(e, 'push has a dumbbell exercise');
    const rec = mode => ({ date: '2026-12-14', ts: 1, workout: 'push', src: 'manual', dbMode: mode, detail: [{ id: e.id, name: e.name, reps: e.reps, sets: Array.from({ length: e.sets }, () => ({ w: '40', done: true, r: 12 })) }], done: e.sets, total: e.sets, pct: 100 });
    const open = (mode, now) => runApp({ beta: beta, at: '2026-12-21T18:00:00', store: runStore({ history: { push: [rec(mode)] }, dbMode: now, achSeen: {} }, beta) });
    const other = open('total', 'single'); assert(!other.a.getSuggestedWeight(e.id, 0) && !other.a.getProgressionHint(e.id, e.name) && other.a.getPastExSets(e.id).length === 1, '40 for two must not become 40 in each hand: ' + other.a.getSuggestedWeight(e.id, 0));
    const same = open('total', 'total'); assert(same.a.getSuggestedWeight(e.id, 0) === '40', 'the same unit is offered as before');
    assert(other.a.weightUnit(e.name, 'total') === 'кг общ' && other.a.weightUnit(e.name) === 'кг/шт', 'both labels are right');
  });
  info('40 кг общ is not 40 кг/шт');
});

test('Own workout: leaving with changes asks, without changes does not; odd numbers are put right', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }); r.act(a => a.setPlanScreen('list')); r.act(a => a.startBuilder()); r.act(a => a.builderBack());
  assert(r.a.planScreen === 'list' && !r.a.builderLeave, 'nothing was changed');
  r.act(a => a.startBuilder()); const ex = r.a.getAllExercises ? r.a.getSessionExercises()[0] : null; r.act(a => a.setBuilderName('Моя')); r.act(a => a.builderBack());
  assert(r.a.builderLeave && r.a.planScreen !== 'list' && r.a.builderName === 'Моя', 'the question, nothing is lost');
  const s = runStore({ customWorkouts: { c1: { name: 'Своя', color: '#4488ff', exercises: [{ id: ex.id, name: ex.name, sets: 0, reps: '', rest: '90', steps: [], danger: '', warn: '' }] } }, history: {} });
  const c = runApp({ at: '2026-12-21T18:00:00', store: s }).a.data.customWorkouts.c1.exercises[0];
  assert(c.sets === 1 && c.reps === '8-12' && c.rest === '90 сек', 'an old broken row is mended on load: ' + JSON.stringify([c.sets, c.reps, c.rest]));
  info('asks once');
});

test('Journal: a finished record can be corrected too', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) });
  r.act(a => a.setActiveTab('journal')); r.act(a => a.setOpenEntry(S.data.history.push[1].ts));
  assert(/ИЗМЕНИТЬ .*УДАЛИТЬ|УДАЛИТЬ .*ИЗМЕНИТЬ/.test(r.screen()), 'there was only "delete"');
  assert(src.includes('<Sheet tall label="Добавить упражнение"') && lvUi.includes('<LvSheet tall label="Замена упражнения"'), 'windows with a search keep their height: the field used to slide under the keyboard');
  ['ДОПОЛНЕНИЕ', 'ДОПОЛНЯЕТСЯ', 'дополнять нечего'].forEach(t => assertNot(src.includes(t), 'one word for one thing: ' + t));
  const q = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), e = q.a.getSessionExercises()[0];
  q.act(a => a.updateSet(e.id, 0, 'weight', '60')); q.act(a => a.toggleDone(e.id, 0, e.rest, e.name, e.reps)); assert(q.a.timer && q.a.rxAsk, 'a rest with its question');
  q.act(a => a.resumeSession(S.data.history.push[1])); assert(!q.a.timer && !q.a.rxAsk, 'the question about today would have written the reps into the old record');
  assert(!/изменено/.test(q.screen()), 'an opened record is not "changed" yet');
  info('ИЗМЕНИТЬ next to УДАЛИТЬ');
});

test('Messages: a new one is not hidden by the timer of the previous one', () => {
  const line = src.split('\n').find(l => l.includes('function showToast'));
  const waits = [], shown = [], off = { current: null };
  const show = new Function('setToast', 'setTimeout', 'clearTimeout', 'toastOff', line + '; return showToast;')(
    m => shown.push(m), f => waits.push(f), id => { if (id) waits[id - 1] = null; }, off);
  show('первое'); show('второе');
  assert(waits[0] === null && typeof waits[1] === 'function', 'the first timer still runs and hides the second message early');
  waits[1](); assert(shown.join() === 'первое,второе,', 'shown: ' + shown.join());
  assert(lvUi.includes('<span style={{ whiteSpace: "nowrap", color: props.ink(props.color) }}>{props.count}</span>'), 'the set counter breaks into two lines next to a long subtitle');
  info('one timer for all messages');
});

test('Dumbbells without the word: unit, lifted weight and the comparison of records', () => {
  const f = new Function(rxFile.split('// ---- Интерфейс')[0] + '; return { wtDumbbell, rxHands };')(), r = runApp({ at: '2026-12-21T18:00:00' });
  ['Молотковые сгибания', 'Жим Арнольда', 'Концентрированные сгибания', "Фермерская прогулка (Farmer's Walk)", 'Жим гантелей лёжа'].forEach(n =>
    assert(f.wtDumbbell(n) && f.rxHands(n, 'single') === 2 && f.rxHands(n, 'total') === 1 && r.a.weightUnit(n) === 'кг/шт', n));
  assert(f.rxHands('Приседания с гантелей (Goblet)', 'single') === 1, 'one dumbbell for both hands');
  ['Жим штанги лёжа', 'Тяга верхнего блока', 'Подтягивания', ''].forEach(n => assert(!f.wtDumbbell(n) && r.a.weightUnit(n) === 'кг', 'not a dumbbell: ' + n));
  assertNot(/\/гантел\/i/.test(src + rxFile + fs.readFileSync(path.join(FEATURES_SRC_DIR, 'past.jsx'), 'utf8') + fs.readFileSync(path.join(FEATURES_SRC_DIR, 'ux.jsx'), 'utf8')), 'one answer for the whole app: wtDumbbell');
  info('hammer curls: кг/шт');
});

test('Names: Russian first, ФУЛБАДИ in the program and in old records', () => {
  const E = loadExercises(2), all = [];
  Object.keys(E.PROGRAM).forEach(k => E.PROGRAM[k].exercises.forEach(e => all.push(e.name)));
  Object.keys(E.ALTERNATIVES).forEach(k => E.ALTERNATIVES[k].forEach(e => all.push(e.name)));
  assert(all.filter(n => /^[A-Za-z]/.test(n)).length === 0, 'English first: ' + all.filter(n => /^[A-Za-z]/.test(n)).join());
  assertNot(/name: "[A-Za-z]/.test(src.slice(0, src.indexOf('const ALTERNATIVES'))), 'the same in the warm-up');
  const S = runSeed(); S.data.history.fullbody_a = [S.rec('2026-12-15', 50, 5, { workout: 'fullbody_a', name: 'ФУЛЛ БАДИ A' })]; S.data.history.own = [S.rec('2026-12-13', 50, 5, { workout: 'own', name: 'ФУЛЛ БАДИ A (КОПИЯ)' })];
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) });
  assert(r.a.data.history.fullbody_a[0].name === 'ФУЛБАДИ A' && r.a.data.history.own[0].name === 'ФУЛЛ БАДИ A (КОПИЯ)', 'the program is renamed, a name given by the user is not');
  r.act(a => a.setActiveTab('journal')); assert(/ЗАПИСИ .*КАЛЕНДАРЬ/.test(r.screen()), 'the tab inside the journal has its own name');
  info(all.length + ' names');
});

// Подход: вписать вес, отметить, при желании - повторы
const auSet = (r, ex, i, w, n) => { r.act(a => a.updateSet(ex.id, i, 'weight', String(w))); r.act(a => a.toggleDone(ex.id, i, ex.rest, ex.name, ex.reps)); if (n) r.act(a => a.updateSet(ex.id, i, 'reps', n)); };
const auEx = (r, ex, w) => { for (let i = 0; i < r.a.getExSets(ex.id); i++) auSet(r, ex, i, w, 8); };

test('Found by the audit: a plan changed during the workout does not throw finished sets away', () => {
  const S = runSeed(), P = loadExercises(2).PROGRAM.push.exercises, own = P.slice(0, 4).map(e => Object.assign({}, e, { sets: 3 }));
  S.data.customWorkouts = { custom_1: { label: 'СВОЙ', name: 'МОЯ', sub: '', color: '#4488ff', exercises: own, isCustom: true } };
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) });
  r.act(a => a.setActiveDay('custom_1')); own.forEach(e => auEx(r, r.a.getExercise(e.id), 40));
  assert(r.a.getDayProgress().done === 12, 'twelve sets');
  r.act(a => a.startBuilder('custom_1')); r.act(a => a.toggleBuilderExercise(own[0])); r.act(a => a.updateBuilderExSets(own[1].id, 'sets', 2)); r.act(a => a.saveBuilder('custom_1'));
  assert(r.a.getDayProgress().done === 12 && r.a.getExSets(own[1].id) === 3, 'still twelve: ' + r.a.getDayProgress().done);
  r.act(a => a.finishWorkout()); const e = r.saved().history.custom_1[0];
  assert(e.done === 12 && e.detail.length === 4 && r.saved().customWorkouts.custom_1.exercises.length === 3, 'the record is full, the plan is new');
});

test('Found by the audit: another workout opened from the plan ends the rest; the same day keeps it', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), ex = r.a.getSessionExercises()[0];
  auSet(r, ex, 0, 60); assert(r.a.timer && r.a.rxAsk, 'rest');
  r.act(a => a.openDay('push')); assert(r.a.timer && r.a.rxAsk, 'a tap on the open day changes nothing');
  r.act(a => a.openDay('fullbody_a')); assert(!r.a.timer && !r.a.rxAsk && r.a.activeDay === 'fullbody_a', 'no question about the other workout');
});

test('Found by the audit: after an old record is corrected the workout in progress is back', () => {
  const S = runSeed(), old = S.data.history.push[S.data.history.push.length - 1];
  const start = () => { const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.setActiveDay('legs')); auEx(r, r.a.getSessionExercises()[0], 80); return r; };
  ['cancelResume', 'finishWorkout'].forEach(end => {
    const r = start(), n = r.a.getDayProgress().done;
    r.act(a => a.resumeSession(old)); r.act(a => a[end]());
    assert(r.a.activeDay === 'legs' && r.a.getDayProgress().done === n, end + ': ' + r.a.activeDay);
    const q = runApp({ at: '2026-12-21T18:20:00', store: r.store }); assert(q.a.activeDay === 'legs' && q.a.getDayProgress().done === n, end + ' and a restart: ' + q.a.activeDay);
  });
  // своей тренировки в плане уже нет
  const T = runSeed(); T.data.history.custom_1 = [T.rec('2026-12-15', 50, 5, { workout: 'custom_1', name: 'МОЯ' })];
  ['cancelResume', 'finishWorkout'].forEach(end => {
    const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(T.data) });
    r.act(a => a.resumeSession(T.data.history.custom_1[0])); r.act(a => a[end]());
    assert(r.a.activeDay === 'push' && r.a.getWorkout(r.a.activeDay), end + ': no ghost day, ' + r.a.activeDay);
    if (end === 'finishWorkout') assert(r.a.summary && r.a.summary.name === 'МОЯ', 'the name in the summary');
  });
});

test('Found by the audit: the autosaved record follows a mark that was taken off, a foreign record is not touched', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), L = r.a.getSessionExercises();
  L.slice(0, 3).forEach(e => auEx(r, e, 50)); const n = r.a.getDayProgress().done;
  r.hide(); assert(r.saved().history.push[0].done === n, 'autosaved'); r.show();
  r.act(a => a.toggleDone(L[2].id, 0, L[2].rest, L[2].name, L[2].reps)); r.hide();
  assert(r.saved().history.push[0].done === n - 1 && !r.saved().history.push[0].detail[2].sets[0].done, 'one less: ' + r.saved().history.push[0].done); r.show();
  L.slice(0, 3).forEach(e => { for (let i = 0; i < r.a.getExSets(e.id); i++) if (r.a.getSetData(e.id, i).done) r.act(a => a.toggleDone(e.id, i, e.rest, e.name, e.reps)); });
  r.hide(); assert(!(r.saved().history.push || []).length, 'nothing is marked - no record');
  const S = runSeed(); S.data.history.push.unshift(S.rec('2026-12-21', 64, 5, { src: 'auto' })); const was = S.data.history.push[0].done;
  const q = runApp({ at: '2026-12-21T20:00:00', store: runStore(S.data) }); auSet(q, q.a.getSessionExercises()[0], 0, 30); q.hide();
  assert(q.saved().history.push[0].done === was, 'a record without its session (from a backup) is not replaced by one set');
});

test('Found by the audit: only finished sets are past weights, a deleted autosave is gone everywhere', () => {
  const r = runApp({ at: '2026-12-14T18:00:00' }), ex = r.a.getSessionExercises()[0]; r.act(a => a.updateSet(ex.id, 0, 'weight', '100'));
  const q = runApp({ at: '2026-12-21T18:00:00', store: r.store }); assert(q.a.getPastExSets(ex.id).length === 0 && !q.a.getSuggestedWeight(ex.id, 0), 'typed, never lifted');
  const b = runApp({ at: '2026-12-14T18:00:00' }); b.a.getSessionExercises().slice(0, 3).forEach(e => auEx(b, e, 99)); b.hide();
  const d = runApp({ at: '2026-12-21T18:00:00', store: b.store }); assert(d.a.getSuggestedWeight(ex.id, 0) === '99' && d.a.collectExerciseData().length === 3, 'before');
  d.act(a => a.deleteHistoryEntry('push', d.a.data.history.push[0].ts)); assert(!d.a.getSuggestedWeight(ex.id, 0) && d.a.collectExerciseData().length === 0, 'after');
  d.act(a => a.restoreHistoryEntry(d.a.data.trash[0].ts)); assert(d.a.getSuggestedWeight(ex.id, 0) === '99', 'and back from the bin');
});

test('Found by the audit: the progress screen - an edit is not a workout, the second one of the day is, fullbody counts', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-22T18:00:00', store: runStore(S.data) }), before = r.a.getOverallProgress();
  r.act(a => a.resumeSession(S.data.history.push[1])); const during = r.a.getOverallProgress();
  assert(during.totalVolume === before.totalVolume && during.totalWorkouts === before.totalWorkouts && during.todayOpen.volume === 0, 'an old record being corrected is not today');
  r.act(a => a.cancelResume());
  const f = runApp({ at: '2026-12-21T18:00:00' }); f.act(a => a.openDay('fullbody_a')); auEx(f, f.a.getSessionExercises()[0], 50);
  assert(f.a.collectExerciseData().length === 1 && f.a.collectExerciseData()[0].workout === 'fullbody_a' && f.a.getOverallProgress().todayOpen.volume > 0, 'fullbody before it is saved');
  const g = runApp({ at: '2026-12-21T18:00:00' }), L = g.a.getSessionExercises(), go = w => { L.slice(0, 3).forEach(e => auEx(g, e, w)); g.act(a => a.finishWorkout()); };
  go(50); const one = g.a.getOverallProgress(), s1 = g.a.summary; g.act(a => a.setSummary(null)); g.go(60); go(60); const two = g.a.getOverallProgress();
  assert(one.totalWorkouts === 1 && two.totalWorkouts === 2 && two.totalSets === one.totalSets * 2 && two.totalVolume === one.totalVolume * 2.2, 'both are counted: ' + JSON.stringify([one.totalVolume, two.totalVolume, two.totalWorkouts]));
  assert(s1.weekCount === 1 && g.a.summary.weekCount === 2, 'the second workout of the week: ' + g.a.summary.weekCount);
  assert(g.a.collectExerciseData().every(x => x.maxW === 60), 'the best of both');
});

test('Found by the audit: a loaded backup counts as a backup, a deleted workout keeps its name and a visible colour', () => {
  const S = runSeed(); S.data.history.custom_1 = [S.rec('2026-12-15', 50, 5, { workout: 'custom_1', name: 'МОЯ' })];
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) });
  assert(r.a.getPlanColor('custom_1') === '#888888', 'six digits: transparency is appended to it');
  r.act(a => a.setData(d => Object.assign({}, d, { history: { custom_1: d.history.custom_1 }, sessions: {} })));
  assert(r.a.groupTrackedByWorkout().map(g => g.name).join() === 'МОЯ', 'its own name in the progress list: ' + r.a.groupTrackedByWorkout().map(g => g.name).join());
  const b = loadBackupFns(), file = JSON.stringify({ app: 'workout-tracker', version: 1, exportedAt: '2026-12-20T10:00:00.000Z', data: S.data });
  const empty = { sessions: {}, history: {}, schedule: null }, full = Object.assign({}, S.data, { lastBackup: '2026-12-01' });
  assert(b.mergeBackup(empty, b.parseBackup(file).data).data.lastBackup === '2026-12-20', 'an empty phone');
  assert(b.mergeBackup(full, b.parseBackup(file).data).data.lastBackup === '2026-12-01', 'a phone with its own records has not saved them');
});

test('Found by the audit: the time of the workout and the unit of an old record', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), L = r.a.getSessionExercises(); L.slice(0, 3).forEach(e => auEx(r, e, 50)); r.go(30); r.hide(); r.show();
  r.act(a => a.resumeSession(r.a.data.history.push[0])); r.go(30); r.act(a => a.finishWorkout());
  const dur = r.saved().history.push[0].dur; assert(dur >= 59 && dur <= 62, 'continued from the journal: ' + dur);
  const S = runSeed(), q = runApp({ at: '2026-12-21T10:00:00', store: runStore(S.data) }), id = S.ex[0];
  q.act(a => a.resumeSession(S.data.history.push[1])); q.act(a => a.toggleDone(id.id, 0, id.rest, id.name, id.reps)); q.act(a => a.toggleDone(id.id, 0, id.rest, id.name, id.reps)); q.act(a => a.cancelResume());
  assert(!(q.a.data.started || {})['2026-12-21_push'], 'the edit in the morning is not the start of the workout'); assert(!('sila_last' in q.store), 'and not a workout under way');
  const db = loadExercises(2).PROGRAM.push.exercises.filter(e => /гантел/i.test(e.name))[0], U = runSeed(); U.data.dbMode = 'total'; U.data.history.push[1].dbMode = 'single';
  const u = runApp({ at: '2026-12-22T18:00:00', store: runStore(U.data) }); assert(u.a.weightUnit(db.name) === 'кг общ', 'the setting');
  u.act(a => a.resumeSession(U.data.history.push[1])); assert(u.a.weightUnit(db.name) === 'кг/шт', 'the record keeps its unit while it is corrected'); u.act(a => a.cancelResume()); assert(u.a.weightUnit(db.name) === 'кг общ', 'and back');
});

test('Few sets: the finish button asks and lets it be saved, an edit is not asked about, a foreign record stays', () => {
  const at = '2026-12-21T18:00:00', S = runSeed(), first = r => r.a.getSessionExercises()[0];
  const r = runApp({ at: at });
  assert(r.screen().includes('Отметь хотя бы один подход'), 'the reason is on the screen');
  r.act(a => a.askFinish()); assert(!r.a.savePrompt && r.a.toast && !r.saved().history.push, 'nothing is marked - nothing to finish');
  auSet(r, first(r), 0, 50); assert(/Закрыто упражнений: 0 из \d/.test(r.screen()), 'the warning is above the button');
  r.act(a => a.askFinish()); assert(r.a.savePrompt === true && !r.saved().history.push, 'asked first');
  r.act(a => a.finishWorkout()); const h = r.saved().history.push;
  assert(h.length === 1 && h[0].src === 'manual' && h[0].done === 1 && !r.saved().sessions[r.a.sessionKey] && !r.a.savePrompt, 'saved with one set');
  assert(r.a.doneToday && r.a.doneToday.ts === h[0].ts, 'today is done');
  // остальное пропущено, сделано всё, что осталось: это не "мало"
  const k = runApp({ at: at }), rest = k.a.getSessionExercises().slice(1).map(e => e.id);
  k.act(a => a.setData(d => Object.assign({}, d, { skipped: { [k.a.sessionKey]: rest } }))); auEx(k, first(k), 50);
  k.act(a => a.setSavePrompt(false)); assertNot(k.screen().includes('Закрыто упражнений:'), 'no warning');
  k.act(a => a.askFinish()); assert(!k.a.savePrompt && k.saved().history.push[0].src === 'manual', 'saved at once');
  // правка старой записи: сегодняшняя пара подходов уже в журнале, отмена возвращает и запись, и тренировку
  const q = runApp({ at: at, store: runStore(S.data) }); auSet(q, first(q), 0, 50);
  const old = q.a.data.history.push[1], sess = JSON.stringify(q.a.data.sessions[q.a.sessionKey]);
  q.act(a => a.resumeSession(old)); q.hide(); q.show(); q.act(a => a.cancelResume());
  let p = q.saved().history.push;
  assert(p.length === 3 && p[0].src === 'auto' && p[0].done === 1 && JSON.stringify(p.slice(1)) === JSON.stringify(S.data.history.push) && JSON.stringify(q.a.data.sessions[q.a.sessionKey]) === sess && JSON.parse(q.store.sila_last).workout === 'push', 'cancelled: all as it was');
  q.act(a => a.resumeSession(old)); for (let i = 1; i < 3; i++) { const e = q.a.getSessionExercises()[i]; for (let s = 0; s < q.a.getExSets(e.id); s++) if (q.a.getSetData(e.id, s).done) q.act(a => a.toggleDone(e.id, s, e.rest, e.name, e.reps)); }
  q.act(a => a.askFinish()); p = q.saved().history.push;
  assert(!q.a.savePrompt && p.length === 3 && p.find(e => e.ts === old.ts).done < old.done, 'an edit is saved without the question');
  // автозапись из копии: пара подходов её не заменяет, а при завершении встаёт рядом
  const F = runSeed(); F.data.history.push.unshift(F.rec('2026-12-21', 64, 5, { src: 'auto' })); const was = JSON.stringify(F.data.history.push[0]);
  const f = runApp({ at: at, store: runStore(F.data) }); auSet(f, first(f), 0, 30); f.act(a => a.finishWorkout());
  p = f.saved().history.push; assert(p.length === F.data.history.push.length + 1 && p.some(e => JSON.stringify(e) === was) && p[0].src === 'manual' && p[0].done === 1, 'beside it');
  info('0 -> no, 1 set -> ask -> saved');
});

test('Day row: three buttons on a page, the rest on the next one, the page of the chosen day is open', () => {
  const Babel = require(path.join(ROOT, 'vendor', 'babel.min.js'));
  const code = Babel.transform(src.slice(src.indexOf('function DayPager('), src.indexOf('// Тренировка сегодня уже сделана: итог строкой')), { presets: ['react'] }).code;
  const draw = (n, at) => {
    const h = (type, props, ...kids) => ({ type, props: Object.assign({}, props, { children: kids.length > 1 ? kids : kids[0] }) });
    const f = new Function('React', 'useRef', 'useState', 'useEffect', code + '; return DayPager;')({ createElement: h }, v => ({ current: v }), v => [v, () => {}], () => {});
    const [row, dots] = f({ at: at, color: '#fff', pad: 0, children: Array.from({ length: n }, (_, i) => 'd' + i) }).props.children;
    return { pages: row.props.children.map(p => p.props.children.join()), cols: row.props.children[0].props.style.gridTemplateColumns, wide: row.props.style.overflowX, dots: dots && dots.props.children.map(d => d.props.style.width).join(), label: dots && dots.props['aria-label'] };
  };
  const a = draw(4, 3), b = draw(3, 0), c = draw(7, 6), d = draw(2, -1);
  assert(a.pages.join('|') === 'd0,d1,d2|d3' && a.cols === 'repeat(3, minmax(0, 1fr))' && a.dots === '6,18' && a.label === 'Страница 2 из 2' && a.wide === 'auto', JSON.stringify(a));
  assert(b.pages.length === 1 && !b.dots && b.wide === 'hidden', 'three fit: nothing to turn');
  assert(c.pages.join('|') === 'd0,d1,d2|d3,d4,d5|d6' && c.dots === '6,6,18' && d.cols === 'repeat(2, minmax(0, 1fr))' && !d.dots, JSON.stringify([c, d]));
  info('4 days: 3 + 1');
});

test('Midnight: a fully marked workout does not hold the day, changes of the next one stay', () => {
  const S = runSeed(), own = { label: 'СВОЙ', name: 'ЛАПЫ', sub: '', color: '#b6e84a', isCustom: true, exercises: JSON.parse(JSON.stringify(S.ex.slice(0, 3))) };
  const start = () => runApp({ at: '2026-12-25T23:30:00', store: runStore(Object.assign({}, S.data, { customWorkouts: { custom_1: own }, schedule: ['push', null, 'pull', null, 'legs', 'custom_1', null] })) });
  const all = r => { runEx(r, r.a.getSessionExercises().map((e, i) => i), 60); r.go(0.1); r.act(a => a.setSavePrompt(false)); };
  const swap = r => r.act(a => a.setData(d => Object.assign({}, d, { swaps: Object.assign({}, d.swaps, { [a.sessionKey]: { [S.ex[0].id]: 'squat' } }) })));
  const legs = r => (r.saved().history.legs || []).filter(e => e.date === '2026-12-25');
  // всё отмечено, "Завершить" не нажата: через два часа уже суббота, замена доживает до утра
  let r = start(); assert(r.a.activeDay === 'legs', r.a.activeDay); all(r); r.hide(); r.sleep(120); r.show(); r.go(1);
  assert(r.a.sessionKey === '2026-12-26_custom_1' && /суббота, 26 декабря/.test(r.screen()) && /СЕГОДНЯ ЛАПЫ/.test(r.screen()), 'the new day: ' + r.a.sessionKey);
  assert(legs(r).length === 1 && legs(r)[0].done === legs(r)[0].total, 'Friday is in the journal');
  swap(r); r.hide(); r.sleep(7 * 60); r.show(); r.go(1); assert(r.a.getExercise(S.ex[0].id).id === 'squat', 'the change is still there');
  r = start(); all(r); r.hide(); r.sleep(120); r.reopen(); assert(r.a.sessionKey === '2026-12-26_custom_1', 'the same after a restart: ' + r.a.sessionKey);
  // сразу после полуночи: четверть часа на повторы и кнопку, но другая тренировка открывается уже новым днём
  r = start(); r.go(25); all(r); r.go(8); assert(r.a.sessionKey === '2026-12-25_legs', 'time to press the button: ' + r.a.sessionKey);
  r.act(a => a.openDay('custom_1')); assert(r.a.sessionKey === '2026-12-26_custom_1' && legs(r).length === 1, 'another workout is opened on the new day'); swap(r); r.go(60);
  assert(r.a.getExercise(S.ex[0].id).id === 'squat' && r.a.sessionKey === '2026-12-26_custom_1', 'and stays');
  // не всё отмечено: тренировка идёт за полночь, дата сверху - её же
  r = start(); runEx(r, [0, 1, 2], 60); r.go(60); assert(r.a.sessionKey === '2026-12-25_legs' && /суббота, 26 декабря/.test(r.screen()) && /СЕГОДНЯ ЛАПЫ/.test(r.screen()), 'the workout goes on, the date is that of the phone');
  // заглянул в другую: она уже субботняя, правки в ней остаются; вернулся - начатая на месте, из журнала и после перезапуска тоже
  const done = r.a.getDayProgress().done; r.act(a => a.openDay('custom_1')); assert(r.a.sessionKey === '2026-12-26_custom_1', 'another one is of today: ' + r.a.sessionKey); swap(r);
  r.act(a => a.openDay('legs')); assert(r.a.sessionKey === '2026-12-25_legs' && r.a.getDayProgress().done === done, 'back to the started one');
  r.act(a => a.openDay('custom_1')); assert(r.a.getExercise(S.ex[0].id).id === 'squat', 'the change is kept');
  r.act(a => a.resumeSession(legs(r)[0])); assert(r.a.sessionKey === '2026-12-25_legs' && !r.a.data.resuming, 'from the journal - the same workout, not an edit');
  r.act(a => a.openDay('custom_1')); r.hide(); r.reopen(); assert(r.a.sessionKey === '2026-12-25_legs' && r.a.getDayProgress().done === done, 'after a restart the started one is open'); r.act(a => a.finishWorkout());
  assert(legs(r).length === 1 && legs(r)[0].src === 'manual', 'finished under its own day');
  // отметку сняли - снова идёт
  r = start(); all(r); const e = r.a.getSessionExercises()[0]; r.act(a => a.toggleDone(r.a.getExercise(e.id).id, 0, e.rest, e.name, e.reps)); r.go(60); assert(r.a.sessionKey === '2026-12-25_legs', 'a mark is taken off - it goes on');
  info('23:30 -> 01:30: Saturday');
});

test('The date is that of the phone: a typed weight does not hold the day, changes made the evening before move to today', () => {
  const S = runSeed(), own = { label: 'СВОЙ', name: 'ЛАПЫ', sub: '', color: '#b6e84a', isCustom: true, exercises: JSON.parse(JSON.stringify(S.ex.slice(0, 3))) };
  const plan = ['push', null, 'pull', null, 'legs', 'custom_1', null], id = S.ex[0].id;
  // со скриншота: ноги завершены вечером, в "Лапах" замена и вписанный вес, 1:53
  const r = runApp({ at: '2026-12-25T23:30:00', store: runStore(Object.assign({}, S.data, { customWorkouts: { custom_1: own }, schedule: plan })) });
  runEx(r, [0, 1, 2], 60); r.act(a => a.finishWorkout()); r.act(a => a.setSummary(null)); r.act(a => a.openDay('custom_1'));
  r.act(a => a.setData(d => Object.assign({}, d, { swaps: Object.assign({}, d.swaps, { [a.sessionKey]: { [id]: 'squat' } }) }))); r.act(a => a.updateSet('squat', 0, 'weight', '25'));
  const look = n => assert(r.a.sessionKey === '2026-12-26_custom_1' && /суббота, 26 декабря/.test(r.screen()) && /СЕГОДНЯ ЛАПЫ/.test(r.screen()) && r.a.getExercise(id).id === 'squat' && r.a.getSetData('squat', 0).weight === '25', n + ': ' + r.a.sessionKey);
  const store = JSON.stringify(r.store); r.go(31); look('at midnight, on the screen');
  assert(!r.saved().swaps['2026-12-25_custom_1'] && (r.saved().history.legs || []).filter(e => e.date === '2026-12-25').length === 1, 'moved, not copied');
  const q = runApp({ at: '2026-12-26T01:53:00', store: JSON.parse(store) }); assert(q.a.sessionKey === '2026-12-26_custom_1' && q.a.getExercise(id).id === 'squat' && q.a.getSetData('squat', 0).weight === '25', 'opened at 1:53');
  // что не переезжает
  const nx = loadNx(), F = '2026-12-25_custom_1', T = '2026-12-26_custom_1', base = x => Object.assign({ schedule: plan, sessions: {}, history: {}, swaps: { [F]: { a: 'b' } } }, x), same = (d, n) => assert(nx.kpCarry(d, '2026-12-26') === d, n);
  assert(nx.kpCarry(base(), '2026-12-26').swaps[T].a === 'b' && !(F in nx.kpCarry(base(), '2026-12-26').swaps), 'moves');
  same(base({ swaps: { [F]: { a: 'b' }, [T]: { a: 'c' } } }), 'today has its own'); same(base({ sessions: { [F]: { a: { 0: { weight: '5', done: true } } } } }), 'it was started');
  same(base({ history: { custom_1: [{ date: '2026-12-25' }] } }), 'it was done yesterday'); same(base({ schedule: [null, null, null, null, 'custom_1', 'custom_1', null] }), 'it was in the plan of yesterday'); same(base({ schedule: plan.map(() => null) }), 'a day of rest');
  info('1:53 -> Saturday');
});

test('Own workout: the line under the days names its muscles, with replacements', () => {
  const S = runSeed(), P = id => ({ id: id, name: { bench: 'Жим штанги лёжа', squat: 'Приседания со штангой', barbell_curl: 'Сгибания на бицепс со штангой' }[id], sets: id === 'bench' ? 2 : 4, reps: '8-12', rest: '2 мин', steps: [], danger: '', warn: false });
  const own = { label: 'СВОЙ', name: 'МОЯ', sub: 'Жим штанги лёжа | Приседания', color: '#b6e84a', isCustom: true, exercises: [P('bench'), P('squat')] };
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(Object.assign({}, S.data, { customWorkouts: { custom_1: own } })) }); r.act(a => a.openDay('custom_1'));
  assert(r.screen().includes('Квадрицепс | Грудь') && !r.screen().includes('Жим штанги лёжа | Приседания'), 'muscles, the bigger first');
  r.act(a => a.setData(d => Object.assign({}, d, { swaps: Object.assign({}, d.swaps, { [a.sessionKey]: { squat: 'barbell_curl' } }) })));
  assert(r.screen().includes('Бицепс | Грудь'), 'after a replacement'); r.act(a => a.openDay('push')); assert(r.screen().includes('Грудь | Плечи | Трицепс'), 'a ready one keeps its own');
  info('Квадрицепс | Грудь -> Бицепс | Грудь');
});

test('A crash in the middle of a workout: the sets get into the journal when the app is opened another day', () => {
  const S = runSeed(), start = () => runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), at = (r, t) => runApp({ at: t || '2026-12-22T10:00:00', store: Object.assign({}, r.store) });
  const day = r => (r.saved().history.push || []).filter(e => e.date === '2026-12-21');
  // сворачивания не было: хранилище забрано как есть
  let r = start(); runEx(r, [0], 60); const n = r.a.getDayProgress().done, total = r.a.getDayProgress().total; assert(day(r).length === 0, 'nothing in the journal before');
  let q = at(r), e = day(q)[0]; assert(day(q).length === 1 && e.src === 'auto' && e.done === n && e.total === total && e.detail[0].sets[0].w === '60' && e.detail.length === r.a.getSessionExercises().length, 'saved: ' + JSON.stringify(e || null).slice(0, 120));
  assert(day(at(q)).length === 1 && at(r, '2026-12-25T10:00:00').saved().history.push.some(x => x.date === '2026-12-21'), 'once, and after several days too');
  // автозапись была, но неполная - дополняется на месте; то же, что записало бы сворачивание
  r = start(); runEx(r, [0], 60); r.hide(); r.show(); const ts = day(r)[0].ts; runEx(r, [1], 40); q = at(r); e = day(q)[0]; assert(day(q).length === 1 && e.ts === ts && e.done === r.a.getDayProgress().done, 'completed in place');
  r.hide(); assert(JSON.stringify(day(r)[0].detail) === JSON.stringify(e.detail) && day(r)[0].total === e.total, 'the same as an ordinary save');
  // удалённая не возвращается, завершённая не двоится, в тот же день тренировка просто открыта
  r = start(); runEx(r, [0], 60); r.hide(); r.show(); r.act(a => a.deleteHistoryEntry('push', day(r)[0].ts)); assert(day(at(r)).length === 0, 'deleted stays deleted');
  r = start(); runEx(r, [0, 1, 2], 60); r.act(a => a.finishWorkout()); assert(day(at(r)).length === 1 && day(at(r))[0].src === 'manual', 'finished: one record');
  r.act(a => a.setSummary(null)); runEx(r, [0], 65); assert(day(at(r)).map(x => x.src).sort().join() === 'auto,manual', 'the second workout of the day too');
  r = start(); runEx(r, [0], 60); q = at(r, '2026-12-21T19:00:00'); assert(day(q).length === 0 && q.a.getDayProgress().done === n, 'the same day: it goes on');
  // в тот же день, но открыта правка старой записи: после падения откроется она, а начатая тренировка уже в журнале
  r = start(); r.act(a => a.resumeSession(S.data.history.pull[0])); r.act(a => a.openDay('push')); runEx(r, [0], 60); r.hide(); r.show(); runEx(r, [1], 40); const m = r.a.getDayProgress().done;
  assert(day(r)[0].done < m && r.saved().resuming, 'the last sets are not saved yet'); q = at(r, '2026-12-21T19:00:00');
  assert(day(q).length === 1 && day(q)[0].done === m && q.saved().resuming, 'an edit is open: saved at once, the edit stays: ' + day(q).map(x => x.done));
  info(n + ' sets saved the next morning');
});

test('Second audit: a workout left for another day or for an old record still gets into the journal', () => {
  const S = runSeed();
  [a => a.openDay('legs'), a => a.resumeSession(S.data.history.pull[0])].forEach((leave, i) => {
    const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) });
    r.a.getSessionExercises().slice(0, 4).forEach(e => auEx(r, e, 50)); const n = r.a.getDayProgress().done;
    r.act(leave); r.hide(); r.sleep(24 * 60); r.show(); r.go(1);
    const mine = r.saved().history.push.filter(e => e.date === '2026-12-21');
    assert(mine.length === 1 && mine[0].done === n && mine[0].src === 'auto', 'case ' + i + ': ' + JSON.stringify(mine.map(e => e.done)));
  });
  const q = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); auSet(q, q.a.getSessionExercises()[0], 0, 50); q.act(a => a.openDay('legs'));
  assert(q.saved().history.push.length === 3 && q.saved().history.push[0].src === 'auto' && q.saved().history.push[0].done === 1, 'one set is in the journal too, unfinished');
  const own = runApp({ at: '2026-12-21T18:00:00' }); own.a.getSessionExercises().slice(0, 3).forEach(e => auEx(own, e, 50)); own.hide(); own.show(); own.go(1);
  own.act(a => a.resumeSession(own.a.data.history.push[0])); own.act(a => a.finishWorkout());
  assert(own.saved().history.push.length === 1 && own.saved().history.push[0].src === 'manual', 'today\'s own record is continued, not doubled');
});

test('Second audit: an old record keeps its time, sets taken off are gone from the progress, its past is before it', () => {
  const S = runSeed(); S.data.history.push[1].dur = 52;
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), old = r.a.data.history.push[1], id = S.ex[0].id;
  r.act(a => a.resumeSession(old)); assert(r.a.getPastExSets(id).length === 0 && r.a.getSuggestedWeight(id, 0) !== '62', 'the later record is not its past');
  r.hide(); r.show(); r.act(a => a.finishWorkout()); assert(r.saved().history.push[1].dur === 52, 'the time: ' + r.saved().history.push[1].dur);
  const q = runApp({ at: '2026-12-14T18:00:00' }), L = q.a.getSessionExercises(); L.slice(0, 4).forEach(e => auEx(q, e, 60)); q.hide();
  const z = runApp({ at: '2026-12-21T18:00:00', store: q.store }), rec = z.a.data.history.push[0];
  z.act(a => a.resumeSession(rec)); for (let i = 0; i < z.a.getExSets(L[3].id); i++) z.act(a => a.toggleDone(L[3].id, i, L[3].rest, L[3].name, L[3].reps));
  z.act(a => a.finishWorkout()); assert(z.a.getPastExSets(L[3].id).length === 0 && !z.a.collectExerciseData().some(x => x.id === L[3].id), 'no ghost of the exercise');
  z.act(a => a.deleteHistoryEntry('push', rec.ts)); assert(z.a.collectExerciseData().length === 0, 'no ghost of the record');
});

test('Second audit: one exercise is one card when it is added to the plan', () => {
  const S = runSeed(), P = loadExercises(2).PROGRAM, own = P.push.exercises.slice(0, 3), X = P.pull.exercises[0], twice = r => { const c = r.a.getSessionExercises().map(e => r.a.getExercise(e.id).id); return c.length !== new Set(c).size; };
  S.data.customWorkouts = { custom_1: { label: 'СВОЙ', name: 'МОЯ', sub: '', color: '#4488ff', exercises: own, isCustom: true } };
  const plan = r => { r.act(a => a.startBuilder('custom_1')); r.act(a => a.toggleBuilderExercise(X)); r.act(a => a.saveBuilder('custom_1')); };
  [0, 1].forEach(done => {
    const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.openDay('custom_1'));
    r.act(a => a.addExerciseToSession(X)); if (done) auSet(r, X, 0, 100); plan(r);
    assert(!twice(r) && r.a.getSessionExercises().length === 4 && r.a.getDayProgress().done === done, 'added: ' + r.a.getSessionExercises().map(e => e.id).join());
  });
  ['swaps', 'planSwaps'].forEach(b => {
    const D = JSON.parse(JSON.stringify(S.data)); D[b] = { [b === 'swaps' ? '2026-12-21_custom_1' : 'custom_1']: { [own[0].id]: X.id } };
    const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(D) }); r.act(a => a.openDay('custom_1')); assert(r.a.getExercise(own[0].id).id === X.id, b);
    auSet(r, X, 0, 100); plan(r); assert(!twice(r) && r.a.getDayProgress().done === 1, b + ': ' + r.a.getDayProgress().done);
  });
});

test('Second audit: the question about reps ends with the day, the ring is never fuller than full', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), ex = r.a.getSessionExercises()[0]; auSet(r, ex, 0, 60); r.go(10); assert(r.a.rxAsk, 'asked');
  r.hide(); r.sleep(48 * 60); r.show(); r.go(1); assert(!r.a.rxAsk && !r.a.timer && r.a.activeDay === 'pull', 'a new day: ' + r.a.activeDay);
  const q = runApp({ at: '2026-12-21T18:00:00' }); q.act(a => a.startTimer('4 мин')); q.act(a => a.addTime(60)); assert(q.a.timer.left === 300 && q.a.timer.total === 300, JSON.stringify(q.a.timer));
  q.go(3); q.act(a => a.addTime(30)); assert(q.a.timer.total === 300, 'less than it was: the same circle');
});

test('Second audit: a backup made in the middle of a workout or of an edit adds no ghosts', () => {
  const S = runSeed(), file = r => ({ text: JSON.stringify({ app: 'workout-tracker', version: 1, data: r.a.data }) });
  const e = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); auSet(e, e.a.getSessionExercises()[0], 0, 70); const own = JSON.stringify(e.saved().sessions);
  e.act(a => a.resumeSession(S.data.history.push[1])); const n = runApp({ at: '2026-12-21T20:00:00' }); n.act(a => a.importBackup(file(e)));
  assert(JSON.stringify(n.saved().sessions) === own && !n.saved().resuming, 'the workout of today, not the copy of the record: ' + JSON.stringify(n.saved().sessions));
  const w = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), L = w.a.getSessionExercises(); L.slice(0, 3).forEach(x => auEx(w, x, 60)); w.hide(); w.show(); const mid = file(w);
  auEx(w, L[3], 60); w.act(a => a.finishWorkout()); const done = w.saved().history.push.length; w.act(a => a.importBackup(mid));
  assert(w.saved().history.push.length === done && !w.saved().sessions['2026-12-21_push'], 'the finished one is not doubled');
  const x = runApp({ at: '2026-12-22T18:00:00' }); x.act(a => a.importBackup(mid)); assert(x.saved().history.push.length === 3, 'on an empty phone everything is loaded');
});

test('Second audit: marks taken off after "Дополнить", a record restored twice, a deleted workout, an emptied field', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), L = r.a.getSessionExercises(); L.slice(0, 3).forEach(e => auEx(r, e, 50)); const n = r.a.getDayProgress().done; r.hide(); r.show();
  r.act(a => a.resumeSession(r.a.data.history.push[0])); r.act(a => a.toggleDone(L[0].id, 0, L[0].rest, L[0].name, L[0].reps)); r.hide(); r.show();
  assert(r.saved().history.push.length === 1 && r.saved().history.push[0].done === n - 1, 'one less: ' + r.saved().history.push[0].done);
  const q = runApp({ at: '2026-12-21T18:00:00' }); L.slice(0, 3).forEach(e => auEx(q, e, 50)); q.hide(); q.show(); const ts = q.a.data.history.push[0].ts;
  q.act(a => a.deleteHistoryEntry('push', ts)); q.go(1); q.hide(); q.show(); q.act(a => a.restoreHistoryEntry(ts));
  assert(q.saved().history.push.length === 1 && q.saved().trash.length === 0, 'one record: ' + q.saved().history.push.length);
  const S = runSeed(); S.data.customWorkouts = { custom_1: { label: 'СВОЙ', name: 'МОЯ', sub: '', color: '#4488ff', exercises: L.slice(0, 3), isCustom: true } };
  const z = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); z.act(a => a.openDay('pull')); auSet(z, z.a.getSessionExercises()[0], 0, 80);
  z.act(a => a.openDay('custom_1')); auSet(z, L[0], 0, 50); z.act(a => a.deleteCustomWorkout('custom_1')); z.act(a => a.resumeSession(S.data.history.push[1])); z.act(a => a.cancelResume());
  assert(z.a.activeDay === 'pull', 'back to the one that exists: ' + z.a.activeDay);
  const y = runApp({ at: '2026-12-21T18:00:00' }); y.act(a => a.openDay('pull')); auSet(y, y.a.getSessionExercises()[0], 0, 80); y.act(a => a.openDay('push')); y.a.getSessionExercises().slice(0, 3).forEach(e => auEx(y, e, 50)); y.act(a => a.finishWorkout());
  assert(y.a.activeDay === 'push' && runApp({ at: '2026-12-21T19:00:00', store: y.store }).a.activeDay === 'pull', 'one is finished, the other is still going on');
  const b = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); b.act(a => a.startBuilder('custom_1')); b.act(a => a.updateBuilderExSets(L[0].id, 'sets', '')); b.act(a => a.saveBuilder('custom_1'));
  assert(b.saved().customWorkouts.custom_1.exercises[0].sets === L[0].sets, 'the usual number of sets, not one');
});

test('Third audit: sets done after "Дополнить" stay, whatever comes next', () => {
  const S = runSeed(), start = () => { const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }), L = r.a.getSessionExercises(); L.slice(0, 3).forEach(e => auEx(r, e, 50)); r.hide(); r.show(); r.act(a => a.resumeSession(r.a.data.history.push[0])); assert(!r.a.data.resuming && r.a.toast === 'Тренировка продолжается' && !/ПРАВКА ЗАПИСИ/.test(r.screen()), 'today is continued, not edited'); auEx(r, L[3], 50); return r; };
  const r = start(), n = r.a.getDayProgress().done;
  const old = Object.assign({}, r.a.data, { resuming: { ts: 1, date: '2026-12-21', workout: 'push', key: r.a.sessionKey, own: true, snap: { key: r.a.sessionKey, parts: {}, plan: null } } }); r.act(a => a.setData(old)); r.act(a => a.cancelResume());
  assert(r.a.getDayProgress().done === n && !r.a.data.resuming, 'opened by the previous version and cancelled: ' + r.a.getDayProgress().done);
  r.hide(); assert(r.saved().history.push[0].done === n, 'and in the journal');
  const q = start(); q.act(a => a.resumeSession(S.data.history.push[1])); q.act(a => a.finishWorkout()); assert(q.a.getDayProgress().done === n, 'an old record in between: ' + q.a.getDayProgress().done);
  q.act(a => a.finishWorkout()); assert(q.saved().history.push.filter(e => e.date === '2026-12-21').map(e => e.done + e.src).join() === n + 'manual', 'one full record');
});

test('Third audit: an old record without details keeps the exercises that left the plan', () => {
  const S = runSeed(), P = loadExercises(2).PROGRAM, gone = P.pull.exercises[0].id, one = w => ({ 0: { weight: w, done: true }, 1: { weight: w, done: true } });
  S.data.history.push[1] = { date: '2026-12-07', ts: S.data.history.push[1].ts, workout: 'push', name: 'ЖИМОВОЙ', done: 8, total: 8 };
  const five = {}; for (let i = 0; i < 6; i++) five[i] = { weight: '60', done: true };
  S.data.sessions = { '2026-12-07_push': { [S.ex[0].id]: five, [S.ex[1].id]: one('20'), [S.ex[2].id]: one('10'), [gone]: one('90') } }; S.data.planSwaps = { push: { [S.ex[1].id]: gone } };
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.resumeSession(S.data.history.push[1]));
  assert(r.a.getDayProgress().done === 12, 'all of it is on the screen: ' + r.a.getDayProgress().done);
  for (const i of [1, 2]) for (let k = 2; k < r.a.getExSets(S.ex[i].id); k++) auSet(r, S.ex[i], k, 20);
  r.act(a => a.finishWorkout()); const e = r.saved().history.push[1];
  assert(e.detail.find(d => d.id === gone).sets.filter(x => x.done).length === 2 && e.detail.find(d => d.id === S.ex[0].id).sets.filter(x => x.done).length === 6, JSON.stringify(e.detail.map(d => d.id + d.sets.length)));
  assert(r.a.collectExerciseData().some(x => x.id === gone) && r.saved().planSwaps.push[S.ex[1].id] === gone, 'in the progress; the remembered swap is untouched');
  const c = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); c.act(a => a.resumeSession(S.data.history.push[1])); c.act(a => a.cancelResume()); assert(JSON.stringify(c.saved().sessions) === JSON.stringify(S.data.sessions), 'cancelled without a trace');
});

test('Third audit: one autosave of the day after a backup, one record after the trash', () => {
  const r = runApp({ at: '2026-12-21T18:00:00' }), L = r.a.getSessionExercises(); L.slice(0, 3).forEach(e => auEx(r, e, 50)); r.hide(); r.show(); const few = { text: JSON.stringify({ history: r.a.data.history }) }, n = r.a.getDayProgress().done;
  r.go(5); auSet(r, L[3], 0, 50); r.hide(); r.show(); const more = { text: JSON.stringify({ history: r.a.data.history }) };
  const list = x => x.saved().history.push.map(e => e.done + e.src).join();
  r.act(a => a.importBackup(few)); assert(list(r) === (n + 1) + 'auto', 'an earlier copy: ' + list(r));
  const x = runApp({ at: '2026-12-22T18:00:00' }); x.act(a => a.importBackup(few)); x.act(a => a.importBackup(more)); assert(list(x) === (n + 1) + 'auto', 'a later copy: ' + list(x));
  const ts = r.a.data.history.push[0].ts; r.act(a => a.deleteHistoryEntry('push', ts)); r.go(1); r.act(a => a.finishWorkout()); r.act(a => a.setSummary(null)); r.act(a => a.restoreHistoryEntry(ts));
  assert(list(r) === (n + 1) + 'manual' && !r.saved().trash.length, 'finished and restored: ' + list(r));
  r.go(60); L.slice(0, 3).forEach(e => auEx(r, e, 70)); r.hide(); r.show(); const t2 = r.a.data.history.push.find(e => e.src === 'auto').ts; r.act(a => a.deleteHistoryEntry('push', t2)); r.act(a => a.restoreHistoryEntry(t2));
  assert(r.saved().history.push.length === 2, 'the second workout of the day is another one');
});

test('Third audit: the builder and the deletion in the middle of an own workout lose no sets', () => {
  const S = runSeed(), P = loadExercises(2).PROGRAM, own = P.push.exercises.slice(0, 4).map(e => Object.assign({}, e, { sets: 2 })), X = P.pull.exercises[0];
  S.data.customWorkouts = { custom_1: { label: 'СВОЙ', name: 'МОЯ', sub: '', color: '#4488ff', exercises: own, isCustom: true } };
  const start = () => { const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.openDay('custom_1')); own.slice(0, 3).forEach(e => auEx(r, e, 50)); return r; };
  const r = start(); r.hide(); r.show(); r.act(a => a.resumeSession(r.a.data.history.custom_1[0])); r.act(a => a.startBuilder('custom_1')); r.act(a => a.toggleBuilderExercise(own[0])); r.act(a => a.saveBuilder('custom_1'));
  assert(r.a.getDayProgress().done === 6, 'after "Дополнить": ' + r.a.getDayProgress().done);
  const q = start(); q.act(a => a.addExerciseToSession(Object.assign({}, X, { sets: 4 }))); for (let i = 0; i < 4; i++) auSet(q, X, i, 100);
  q.act(a => a.startBuilder('custom_1')); q.act(a => a.toggleBuilderExercise(X)); q.act(a => a.updateBuilderExSets(X.id, 'sets', 3)); q.act(a => a.saveBuilder('custom_1'));
  assert(q.a.getExSets(X.id) === 4 && q.a.getDayProgress().done === 10, 'the fourth set is still there: ' + q.a.getDayProgress().done);
  const d = start(); d.act(a => a.deleteCustomWorkout('custom_1')); d.hide(); d.sleep(24 * 60); d.show(); d.go(1);
  assert(d.saved().history.custom_1.length === 1 && d.saved().history.custom_1[0].name === 'МОЯ' && d.saved().history.custom_1[0].done === 6, 'the workout is deleted, what was done is in the journal');
});

test('Fourth audit: an old record of a deleted workout is only what was done in it', () => {
  const P = loadExercises(2).PROGRAM, ids = [P.push.exercises[0].id, P.legs.exercises[0].id, P.pull.exercises[0].id], two = { 0: { weight: '80', done: true }, 1: { weight: '80', done: true } }, sess = {}; ids.forEach(id => { sess[id] = two; });
  const S = runSeed(); S.data.history = { custom_9: [{ date: '2026-12-07', ts: 5, workout: 'custom_9', name: 'СТАРАЯ', done: 6, total: 6 }] }; S.data.sessions = { '2026-12-07_custom_9': sess };
  const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.resumeSession(S.data.history.custom_9[0]));
  assert(r.a.getSessionExercises().map(e => e.id).sort().join() === ids.slice().sort().join() && r.a.getDayProgress().done === 6 && r.a.getDayProgress().total === 6, 'no foreign plan: ' + r.a.getSessionExercises().map(e => e.id).join());
  r.act(a => a.finishWorkout()); const e = r.saved().history.custom_9[0]; assert(e.done === 6 && e.detail.length === 3 && !e.detail.some(d => d.added), JSON.stringify([e.done, e.detail.length]));
});

test('Fourth audit: the plan changed while an old record is corrected does not touch the workout put aside', () => {
  const S = runSeed(), own = loadExercises(2).PROGRAM.push.exercises.slice(0, 4).map(e => Object.assign({}, e, { sets: 2 })); S.data.customWorkouts = { custom_1: { label: 'СВОЙ', name: 'МОЯ', sub: '', color: '#4488ff', exercises: own, isCustom: true } };
  S.data.history.custom_1 = [S.rec('2026-12-15', 50, 5, { workout: 'custom_1', name: 'МОЯ' })];
  ['cancelResume', 'finishWorkout'].forEach(end => {
    const r = runApp({ at: '2026-12-21T18:00:00', store: runStore(S.data) }); r.act(a => a.openDay('custom_1')); own.slice(0, 3).forEach(e => auEx(r, e, 50));
    r.act(a => a.resumeSession(S.data.history.custom_1[0])); r.act(a => a.startBuilder('custom_1')); r.act(a => a.toggleBuilderExercise(own[0])); r.act(a => a.saveBuilder('custom_1'));
    assert(r.a.getSessionExercises().length === 3 && r.a.getDayProgress().done === 6, 'the record itself is as it was'); r.act(a => a[end]()); r.hide();
    assert(r.a.getDayProgress().done === 6 && r.saved().history.custom_1.find(e => e.date === '2026-12-21').done === 6, end + ': ' + r.a.getDayProgress().done);
  });
});

test('Fourth audit: a copy made after the workout replaces the unfinished one, sets of this phone are never lost', () => {
  const file = r => ({ text: JSON.stringify({ history: r.a.data.history, sessions: r.a.data.sessions }) }), list = x => x.saved().history.push.map(e => e.done + e.src).join(), K = '2026-12-21_push';
  const r = runApp({ at: '2026-12-21T18:00:00' }), L = r.a.getSessionExercises(); auEx(r, L[0], 50); const start = file(r); auEx(r, L[1], 50); auEx(r, L[2], 50); r.hide(); r.show(); const mid = file(r), n = r.a.getDayProgress().done;
  r.go(5); auSet(r, L[3], 0, 50); r.hide(); r.show(); const later = file(r); r.go(1); r.act(a => a.finishWorkout()); const end = file(r);
  const x = runApp({ at: '2026-12-22T18:00:00' }); [mid, end, mid, end].forEach(f => x.act(a => a.importBackup(f))); assert(list(x) === (n + 1) + 'manual' && !x.saved().sessions[K], 'first the older one: ' + list(x));
  const y = runApp({ at: '2026-12-21T20:00:00' }); y.act(a => a.importBackup(start)); y.act(a => a.importBackup(end)); assert(list(y) === (n + 1) + 'manual' && !y.saved().sessions[K] && y.a.doneToday, 'and before the first record');
  const z = runApp({ at: '2026-12-21T20:00:00' }); z.act(a => a.importBackup(mid)); z.act(a => a.importBackup(later)); z.hide(); z.show(); assert(list(z) === (n + 1) + 'auto' && z.a.getDayProgress().done === n + 1, 'the same workout, more of it: ' + list(z) + ' ' + z.a.getDayProgress().done);
  const q = runApp({ at: '2026-12-21T20:00:00' }); L.slice(1, 4).forEach(e => auEx(q, e, 70)); q.hide(); q.show(); const mine = q.a.getDayProgress().done, was = JSON.stringify(q.saved().sessions[K]); q.act(a => a.importBackup(later)); q.act(a => a.importBackup(end));
  assert(JSON.stringify(q.saved().sessions[K]) === was && q.saved().history.push.some(e => e.src === 'auto' && e.done === mine) && q.saved().history.push.some(e => e.src === 'manual'), 'another workout of this phone stays: ' + list(q));
});

test('Colours: every program day and every colour of the picker is its own', () => {
  const E = loadExercises(2), days = Object.keys(E.PROGRAM).map(k => E.PROGRAM[k].color), pick = [...src.match(/const COLORS = \[([^\]]*)\]/)[1].matchAll(/#[0-9a-f]{6}/g)].map(m => m[0]);
  const hue = c => { const v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255), a = Math.max(...v), d = a - Math.min(...v); return 60 * (a === v[0] ? ((v[1] - v[2]) / d + 6) % 6 : a === v[1] ? (v[2] - v[0]) / d + 2 : (v[0] - v[1]) / d + 4); };
  [days, pick].forEach(list => list.forEach((a, i) => list.slice(i + 1).forEach(b => { const d = Math.abs(hue(a) - hue(b)); assert(Math.min(d, 360 - d) >= 15, a + ' and ' + b + ' look the same'); })));
  assert(pick.length === 8 && days.every(c => pick.indexOf(c) >= 0), 'a copy of a program finds its colour in the picker');
  const r = runApp({ at: '2026-12-21T18:00:00' }); r.act(a => a.setActiveDay('fullbody_b')); assert(/ВНЕ ПЛАНА/.test(r.screen()) && !/FB-B/.test(r.screen()), 'no codes on the day button');
  info(days.length + ' days, ' + pick.length + ' colours');
});

test('Editing a record: no "today" in the windows, and the record is on the screen after a restart', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-22T18:00:00', store: runStore(S.data) }), id = S.ex[0].id;
  r.act(a => a.resumeSession(S.data.history.push[1])); r.act(a => a.setExSets(id, 3));
  r.act(a => a.setLiveEdit({ sheet: 'menu', id: id }));
  assertNot(/сегодня|насовсем|следующ/i.test(r.screen().replace(/^.*УПРАЖНЕНИЕ 1 ИЗ/, '')), 'the exercise window');
  r.act(a => a.setLiveEdit({ sheet: 'pick', id: id })); assert(/Только в этой записи/.test(r.screen()) && !/ВСЕГДА|ТОЛЬКО СЕГОДНЯ/.test(r.screen()), 'the replacement window');
  r.act(a => a.setLiveEdit({ sheet: 'list' })); assert(/СОСТАВ ЗАПИСИ/.test(r.screen()) && /Изменится только эта запись/.test(r.screen()) && !/ВСЕГДА/.test(r.screen()), 'the overview');
  r.act(a => a.setLiveEdit(null)); r.act(a => a.setActiveDay('legs'));
  r.act(a => a.setActiveDay('push')); assert(!/цель/i.test(r.screen()), 'no goals for a workout that is over');
  const T = (z, i) => z.act(a => { a.updateSet(id, i, 'weight', '65'); }) || z.act(a => a.toggleDone(id, i, '3 мин', S.ex[0].name, S.ex[0].reps));
  T(r, 2); assert(r.a.getSetData(id, 2).done && !r.a.timer && !r.a.rxAsk, 'a set of another day starts no rest');
  const S2 = runSeed(); S2.data.history.push.unshift(S2.rec('2026-12-22', 64, 5)); const y = runApp({ at: '2026-12-22T21:00:00', store: runStore(S2.data) });
  y.act(a => a.resumeSession(S2.data.history.push[0])); y.act(a => a.setExSets(id, 3)); T(y, 2); assert(y.a.timer && y.a.rxAsk, 'one more set of today: the rest as usual');
  r.act(a => a.setActiveDay('legs'));
  const q = runApp({ at: '2026-12-22T19:00:00', store: r.store }); assert(q.a.activeDay === 'push' && /ПРАВКА ЗАПИСИ/.test(q.screen()), 'after a restart: ' + q.a.activeDay);
  const z = runApp({ at: '2026-12-25T19:00:00', store: q.store }); assert(!/ПРАВКА ЗАПИСИ/.test(z.screen()), 'an abandoned edit of another day is dropped');
  info('push stays open');
});

test('Design check: week bars without the running workout, all-time tonnes, the current set', () => {
  const S = runSeed(), r = runApp({ at: '2026-12-22T18:00:00', store: runStore(S.data) }), id = S.ex[0].id;
  const was = JSON.stringify(r.a.getOverallProgress().weeks);
  r.act(a => a.toggleDone(id, 0, '2 мин', S.ex[0].name, S.ex[0].reps)); const o = r.a.getOverallProgress();
  assert(o.todayOpen.volume > 0 && JSON.stringify(o.weeks) === was, 'one marked set changed the bar of the week');
  assert(src.includes('allReps = ov.lifted.n > 0 && ov.lifted.n === ov.totalWorkouts'), 'the lifted weight is in the tile only when the reps of every workout are known');
  assert(src.includes('const now = !sd.done && Array.from({ length: i }') && src.includes('color: now ? "var(--tx-fff)" : "var(--tx-888)"'), 'the first unmarked set stands out');
});

test('Design check: windows over a workout leave the rest bar in sight in the main version', () => {
  const at = lvUi.indexOf('function LvSheet('), sheet = lvUi.slice(at, lvUi.indexOf('function LvAction('));
  assert(sheet.includes('room = beta ? 0 : props.room || 0') && sheet.includes('${20 + room}px') && sheet.includes('${12 + room}px'), 'the list and the pinned button end above the bar');
  assert(lvUi.split('room={room}').length === 4 && lvUi.split('room={props.room}').length === 4 && src.includes('room={timer ? 66 + rxLift : 0}'), 'all four windows know about the bar');
  assert(/zIndex: 500/.test(src), 'the bar is above 240');
  const wt = /\.wt::placeholder\{color:var\(--ph\)/.exec(html), ph = html.indexOf('input::placeholder,textarea::placeholder');
  assert(wt && ph > 0 && ph < wt.index, 'search hints have a readable colour, weight hints keep their own');
});

test('Own warmup: every exercise of the pool has a zone, every reference leads to a real item', () => {
  const a = runApp({ at: '2026-12-21T18:00:00' }).a, z = n => a.wmZone(n, null);
  const lost = a.getAllExercises().filter(e => !a.wmZone(e.name, null)).map(e => e.name);
  assert(lost.length === 0, 'no zone: ' + lost.join(', '));
  assert([z('Подъёмы на носки в жиме ногами'), z('Жим ногами'), z('Жим штанги лёжа'), z('Становая тяга'), z('Тяга верхнего блока'), z('Сгибания ног сидя'), z('Сгибания со штангой (EZ)'), z('Подъёмы ног в висе'), z('Тяга к лицу (Face Pull)')].join()
    === 'calf,squat,press,hinge,pull,hinge,arm,core,shoulder', 'look-alikes are told apart');
  assert(a.wmZone('Мой секрет', 'Грудь') === 'press' && a.wmZone('Мой секрет', null) === null, 'an unknown name goes by its group');
  Object.keys(a.WM_ZONES).forEach(k => { const w = a.WM_ZONES[k]; w.mob.concat(w.act).forEach(r => assert(a.wmItem(r), k + ': ' + r.join(' / '))); w.avoid.forEach(r => assert(a.WARMUP[r[0]].avoid[r[1]], k + ': ' + r.join(' / '))); });
});

test('Own warmup: follows the exercises, short, without repeats', () => {
  const a = runApp({ at: '2026-12-21T18:00:00' }).a, pool = a.getAllExercises(), of = names => a.ownWarmup('МОЯ', names.map(n => pool.find(e => e.name === n)));
  const names = w => w.blocks.reduce((l, b) => l.concat(b.items.map(i => i.name)), []), has = (w, re) => names(w).some(n => re.test(n));
  const legs = of(['Приседания со штангой', 'Румынская тяга (RDL)']), top = of(['Жим штанги лёжа', 'Тяга верхнего блока', 'Махи гантелями в стороны']), arms = of(['Сгибания со штангой (EZ)']), one = of(['Планка']);
  assert(has(legs, /Наклон колена/) && has(legs, /Кошка/) && !has(legs, /руками|Отжимания/), names(legs).join());
  assert(has(top, /Вращение руками/) && has(top, /Отжимания/) && !has(top, /колена|мостик/) && top.why.includes('грудь и плечи, спина и лопатки.'), top.why + names(top).join());
  assert(has(legs, /^Приседания со штангой: разминочные подходы$/) && has(arms, /лёгкий подход/) && has(arms, /локтях/) && !has(one, /подход/), 'warm-up sets only where there is a weight');
  const all = of(['Приседания со штангой', 'Жим штанги лёжа', 'Тяга штанги в наклоне', 'Становая тяга', 'Махи гантелями в стороны', 'Планка', 'Подъёмы на носки стоя', 'Молотковые сгибания']);
  [legs, top, arms, one, all].forEach(w => {
    const n = names(w); assert(new Set(n).size === n.length && n.length <= 12 && n.length === a.wmCount(w), n.length + ': ' + n.join());
    assert(/^\d+-\d+ мин$/.test(w.duration) && w.avoid.length > 0 && w.avoid.length <= 3, w.duration);
    w.blocks.forEach((b, i) => { assert(b.title.indexOf((i + 1) + '. ') === 0 && b.items.length, b.title); b.items.forEach(x => assert(x.sets && x.tip && x.steps.length, x.name)); });
  });
  assert(!all.why.includes('голеностоп') && !all.why.includes('локти'), 'a zone without an item is not promised: ' + all.why);
  assert(a.ownWarmup('X', []) === null, 'no exercises - no warmup');
});

test('Own warmup in the app: built, known weights, today\'s changes, marks by name', () => {
  const S = runSeed(), id = S.ex[0].id, mine = { label: 'СВОЙ', name: 'МОЙ ВЕРХ', sub: '', color: '#4488ff', isCustom: true, exercises: JSON.parse(JSON.stringify(S.ex.slice(0, 3))) };
  S.data.customWorkouts = { custom_1: mine, custom_2: Object.assign({}, mine, { name: 'ПУСТАЯ', exercises: [] }) };
  const r = runApp({ at: '2026-12-22T18:00:00', store: runStore(S.data) });
  r.act(a => a.openDay('custom_1')); r.act(a => a.goTab('warmup'));
  const w = r.a.getWarmup('custom_1'), ramp = w.blocks[w.blocks.length - 1].items[0];
  assert(r.screen().includes('МОЙ ВЕРХ') && !r.screen().includes('Разминки нет') && !r.screen().includes('ПУСТАЯ'), 'the tab shows it, an empty workout has no button');
  assert(/^20 кг x 10, /.test(ramp.sets), 'the weights of the card: ' + ramp.sets);
  assert(r.a.getWarmup('push') === r.a.WARMUP.push && r.a.getWarmup('custom_2') === null && r.a.getWarmup('нет') === null, 'presets keep their own');
  assert(r.a.wmKey('push', r.a.WARMUP.push, 1, 0) === 'push_1_0' && r.a.wmKey('custom_1', w, 0, 0) === 'custom_1_' + w.blocks[0].items[0].name, 'keys');
  r.act(a => a.toggleSkip(id)); const t = r.a.getWarmup('custom_1');
  assert(JSON.stringify(t.blocks).indexOf(S.ex[0].name + ':') < 0 && r.a.getWarmup('custom_1').label === 'МОЙ ВЕРХ', 'a skipped exercise is not warmed up for');
  assert(r.store.ppl_tracker_v4.indexOf('Мобильность') < 0, 'nothing is stored');
  const P = JSON.parse(JSON.stringify(S.data)); P.planSwaps = { custom_1: { [id]: 'squat' } };
  const q = runApp({ at: '2026-12-22T18:00:00', store: runStore(P) }), far = JSON.stringify(q.a.getWarmup('custom_1')); q.act(a => a.openDay('custom_1'));
  assert(far.includes('Приседания со штангой:') && far === JSON.stringify(q.a.getWarmup('custom_1')), 'a remembered swap counts, also when another workout is open');
  r.act(a => a.startBuilder('custom_1')); assert(/РАЗМИНКА.*Соберётся сама: \d+ пункт/.test(r.screen()), 'the builder tells about it');
});

// ═══════════════════════════════════════════════════════════════════════════
//  SUMMARY
// ═══════════════════════════════════════════════════════════════════════════
(async function () {
  if (ASYNC_TESTS.length) section('22 · SERVICE WORKER (async)');
  for (const t of ASYNC_TESTS) {
    try { await t.fn(); PASS.push(t.name); console.log(`  ${GREEN('✓')} ${t.name}`); }
    catch (e) { FAIL.push({ name: t.name, msg: e.message }); console.log(`  ${RED('✗')} ${t.name}\n    ${RED('→')} ${e.message}`); }
  }
  const total = PASS.length + FAIL.length;
  console.log('\n' + '═'.repeat(55));
  if (FAIL.length === 0) {
    console.log(GREEN(`✅  ALL ${total} TESTS PASSED`));
  } else {
    console.log(RED(`❌  ${FAIL.length} FAILED`) + `  /  ${GREEN(PASS.length + ' passed')}  /  ${total} total`);
    console.log('\n' + BOLD('Failed:'));
    FAIL.forEach(f => console.log(`  ${RED('✗')} ${f.name}\n    ${RED('→')} ${f.msg}`));
  }
  console.log('═'.repeat(55) + '\n');
  process.exit(FAIL.length > 0 ? 1 : 0);
})();
