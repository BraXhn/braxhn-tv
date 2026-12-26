// Live-TV i Expo-appen: reglerna i apps/expo/src/livecore.ts (nu/sedan när listan blivit gammal, programmets
// framsteg, kanalens program framåt och när Live-TV visas), och statiska kontroller av vyerna: samma API som webben och
// de andra apparna (/api/live/channels, /api/live/guide, POST /api/live/:cid/play), logotyper med bildtoken och
// serverns förklaring när en barnprofil inte får se live-TV. Spelaren (expo-video) provas inte här.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/livecore.ts');
const P = (id, start, stop, title = 'P' + id) => ({ id, start, stop, title });

test('progressOf: hur långt programmet har kommit (0–1), trasiga tider ger 0', { skip }, () => {
  assert.equal(c.progressOf(P(1, 100, 200), 150), 0.5);
  assert.equal(c.progressOf(P(1, 100, 200), 50), 0);
  assert.equal(c.progressOf(P(1, 100, 200), 300), 1);
  assert.equal(c.progressOf(P(1, 200, 200), 200), 0, 'längd 0');
  assert.equal(c.progressOf(null, 1), 0);
  assert.equal(c.progressOf({ id: 1, start: NaN, stop: 5, title: '' }, 1), 0);
});

test('nowNext: som servern sa, och rätt när listan stått öppen förbi programbytet', { skip }, () => {
  const now = P(1, 100, 200), next = P(2, 200, 300);
  assert.deepEqual(c.nowNext({ now, next }, 150), { now, next });
  assert.deepEqual(c.nowNext({ now, next }, 250), { now: next, next: null }, 'nästa har börjat');
  assert.deepEqual(c.nowNext({ now, next }, 400), { now: null, next: null }, 'båda är slut');
  assert.deepEqual(c.nowNext({ now: P(1, 100, 200), next: P(2, 220, 300) }, 210), { now: null, next: P(2, 220, 300) }, 'paus mellan programmen');
  assert.deepEqual(c.nowNext({ now: null, next }, 250), { now: next, next: null }, 'ingen "nu" men nästa går');
  assert.deepEqual(c.nowNext({ now: P(1, 500, 600), next: null }, 150), { now: null, next: P(1, 500, 600) }, 'ett program som inte börjat är aldrig nu');
  assert.deepEqual(c.nowNext({}, 150), { now: null, next: null }, 'kanal utan guide');
  assert.deepEqual(c.nowNext({ now: { id: 1, start: 5, stop: 1, title: 'x' }, next }, 150), { now: null, next }, 'trasigt program hoppas över');
});

test('upcoming: kanalens program från det som går nu, i tidsordning och högst max', { skip }, () => {
  const ps = [P(3, 300, 400), P(1, 100, 200), P(2, 200, 300), P(4, 400, 500)];
  assert.deepEqual(c.upcoming(ps, 250).map((p) => p.id), [2, 3, 4]);
  assert.deepEqual(c.upcoming(ps, 250, 2).map((p) => p.id), [2, 3]);
  assert.deepEqual(c.upcoming(ps, 200).map((p) => p.id), [2, 3, 4], 'ett program som slutar precis nu är inte med');
  assert.deepEqual(c.upcoming(null, 1), []);
  assert.equal(c.onAir(P(1, 100, 200), 100), true);
  assert.equal(c.onAir(P(1, 100, 200), 200), false);
});

test('showLive: serverns liveTv (räknar med barnprofilens gräns), annars om kanallistan har något', { skip }, () => {
  assert.equal(c.showLive(true, null), true);
  assert.equal(c.showLive(false, 12), false, 'servern säger nej (t.ex. barnprofil utan kanaler) även om listan hämtats');
  assert.equal(c.showLive(undefined, 2), true, 'äldre server');
  assert.equal(c.showLive(undefined, 0), false);
  assert.equal(c.showLive(null, null), false);
});

test('vyerna: samma API som webben, bildtoken för logotyperna och Live-TV bara när servern säger ja', () => {
  const s = read('apps', 'expo', 'src', 'screens', 'Live.tsx');
  for (const p of ["'/api/live/channels'", '/api/live/guide?hours=', '/api/live/${', '/play', '/api/live/logo/']) assert.ok(s.includes(p), p);
  assert.match(s, /method: 'POST'/);
  assert.match(s, /imageFailed\(/, 'en logotyp som inte laddas förnyar bildtoken');
  assert.match(s, /nowNext\(/); assert.match(s, /upcoming\(/);
  // Barnprofil utan live-TV: servern svarar 403 med en förklaring, som visas (ErrorState med serverns text)
  assert.match(s, /e\?\.message/);
  const app = read('apps', 'expo', 'App.tsx');
  assert.match(app, /name="Live"/); assert.match(app, /name="LiveChannel"/); assert.match(app, /name="LivePlayer"/);
  const main = read('apps', 'expo', 'src', 'screens', 'Main.tsx');
  assert.match(main, /showLive\(/);
  assert.match(read('apps', 'expo', 'src', 'api.ts'), /liveTv\?: boolean/);
});
