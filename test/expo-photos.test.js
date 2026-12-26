// Fotobiblioteket i apparna: Expo-appens regler (apps/expo/src/photocore.ts) mot fallen i test/fixtures/photos.json,
// som iPhone-appen (apps/apple/Tests/PhotoCoreTests.swift) och Android-appen (PhotoCoreTest.kt) också kör. Swift och
// Kotlin kompileras inte här, så här görs dessutom statiska kontroller: kärnorna har samma bredder som servern, vyerna
// använder kärnan och fotobibliotekens API (inte /api/libraries, där appar inte ser fotobibliotek), bilderna hämtas
// med bildtoken och texterna finns på engelska. Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const fx = JSON.parse(read('test', 'fixtures', 'photos.json'));
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/photocore.ts');
// Serverns bredder ur server/imgsize.js (modulen läser databasens mappar när den importeras – därför som text)
const IMG = read('server', 'imgsize.js');
const SIZES = JSON.parse(/export const SIZES = (\[[\d, ]+\])/.exec(IMG)[1]);
const PHOTO_SIZES = [...SIZES, ...JSON.parse('[' + /export const PHOTO_SIZES = \[\.\.\.SIZES, ([\d, ]+)\]/.exec(IMG)[1] + ']')];
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];

test('fixturen: bredderna är serverns', () => {
  assert.deepEqual(fx.widths, PHOTO_SIZES);
});

test('Expo: fallen i fixturen', { skip }, () => {
  assert.deepEqual(c.PHOTO_WIDTHS, fx.widths);
  for (const [px, w] of fx.width) assert.equal(c.photoWidth(px), w, `bredd ${px}`);
  assert.equal(c.photoWidth(NaN), 160);
  for (const m of fx.months) assert.deepEqual(c.photoMonths(m.days).map((x) => [x.ym, x.count]), m.months, JSON.stringify(m.days));
  assert.deepEqual(c.photoMonths(null), []);
  for (const x of fx.crumbs) assert.deepEqual(c.albumCrumbs(x.folder).map((k) => [k.name, k.path]), x.crumbs, x.folder);
  for (const [i, n, d, want] of fx.step) assert.equal(c.stepIndex(i, n, d), want, `${i} ${n} ${d}`);
  for (const [w, min, gap, want] of fx.columns) assert.equal(c.gridColumns(w, min, gap), want, `${w} ${min} ${gap}`);
});

test('Expo: tidslinjens månader stämmer med serverns tidslinje (summan av dagarna)', { skip }, () => {
  const days = [['2026-12-31', 2], ['2026-12-30', 1], ['2026-02-28', 7], ['2025-12-31', 1]];
  const m = c.photoMonths(days);
  assert.equal(m.reduce((a, x) => a + x.count, 0), 11);
  assert.deepEqual(m.map((x) => x.ym), ['2026-12', '2026-02', '2025-12'], 'årsskiftet delar månaderna');
});

test('iPhone-appen: PhotoCore.swift har samma bredder, testas på macOS och vyerna använder kärnan', () => {
  const core = read('apps', 'apple', 'Shared', 'PhotoCore.swift');
  assert.match(core, new RegExp(`static let widths = \\[${fx.widths.join(', ')}\\]`));
  for (const f of ['func width(', 'func months(', 'func crumbs(', 'func step(', 'func columns(']) assert.ok(core.includes(f), f);
  assert.ok(!/import (SwiftUI|UIKit)/.test(core), 'kärnan är bara Foundation (CoreTests körs på macOS)');
  const yml = read('apps', 'apple', 'project.yml');
  assert.match(yml, /CoreTests:[\s\S]*- path: Shared\/PhotoCore\.swift/, 'PhotoCore.swift i målet CoreTests');
  const t = read('apps', 'apple', 'Tests', 'PhotoCoreTests.swift');
  assert.ok(t.includes('test/fixtures/photos.json'));
  const v = read('apps', 'apple', 'Shared', 'Photos.swift');
  for (const p of ['/api/photos/libraries', '/timeline', '/month/', '/albums', '/img']) assert.ok(v.includes(p), p);
  assert.ok(!/api\/libraries"/.test(v), 'fotobiblioteken hämtas från /api/photos/libraries');
  assert.match(v, /PhotoCore\.width\(/); assert.match(v, /PhotoCore\.months\(/); assert.match(v, /PhotoCore\.step\(/);
  assert.match(v, /model\.imageFailed\(/, 'en bild som inte laddas förnyar bildtoken');
  assert.match(read('apps', 'apple', 'Shared', 'Views.swift'), /PhotosEntry\(\)/, 'fotona nås från startsidan');
});

test('Android-appen: PhotoCore.kt har samma bredder, testas på JVM och vyerna använder kärnan', () => {
  const core = read(...KT, 'PhotoCore.kt');
  assert.match(core, new RegExp(`val widths = listOf\\(${fx.widths.join(', ')}\\)`));
  for (const f of ['fun width(', 'fun months(', 'fun crumbs(', 'fun step(', 'fun columns(']) assert.ok(core.includes(f), f);
  assert.ok(!/import android|import androidx/.test(core), 'kärnan har inga Android-beroenden (testas på JVM)');
  const t = read('apps', 'automotive', 'app', 'src', 'test', 'java', 'net', 'braxhn', 'tv', 'PhotoCoreTest.kt');
  assert.ok(t.includes('test/fixtures/photos.json'));
  const v = read(...KT, 'Photos.kt');
  for (const p of ['/api/photos/libraries', '/timeline', '/month/', '/albums', '/img']) assert.ok(v.includes(p), p);
  assert.match(v, /PhotoCore\.width\(/); assert.match(v, /PhotoCore\.months\(/); assert.match(v, /PhotoCore\.step\(/);
  assert.match(read(...KT, 'Hemma.kt'), /if \(res is ErrorResult\) Api\.imageFailed\(url\)/, 'Coils gemensamma interceptor förnyar bildtoken när en bild inte laddas');
  const main = read(...KT, 'MainActivity.kt');
  assert.match(main, /is Screen\.Photos -> PhotosScreen\(/);
  assert.match(main, /is Screen\.PhotoView -> /);
});

test('Expo-appen: fotobiblioteken nås från startsidan och använder kärnan', () => {
  const s = read('apps', 'expo', 'src', 'screens', 'Photos.tsx');
  for (const p of ['/timeline', '/month/', '/albums', '/img']) assert.ok(s.includes(p), p);
  for (const f of ['photoWidth(', 'photoMonths(', 'stepIndex(', 'albumCrumbs(']) assert.ok(s.includes(f), f);
  assert.match(s, /imageFailed\(/);
  assert.match(read('apps', 'expo', 'App.tsx'), /name="Photos"/);
  assert.match(read('apps', 'expo', 'src', 'screens', 'Main.tsx'), /\/api\/photos\/libraries/);
});

test('kontraktet (test/contracts/apps.json): båda apparnas fotoanrop, och källan pekar på raden med anropet', () => {
  const C = JSON.parse(read('test', 'contracts', 'apps.json'));
  const want = { 'GET /api/photos/libraries': '/api/photos/libraries', 'GET /api/photos/lib/:lib/timeline': '/timeline', 'GET /api/photos/lib/:lib/month/:ym': '/month/',
    'GET /api/photos/lib/:lib/albums': '/albums', 'GET /api/photos/:id/img': '/img' };
  for (const [k, frag] of Object.entries(want)) {
    for (const app of ['ios', 'android']) {
      const e = C.endpoints[k]?.[app];
      assert.ok(e, `${k} (${app}) saknas`);
      const [, file, line] = /^(\S+):(\d+)/.exec(e.källa);
      assert.ok(read(file).split('\n')[+line - 1].includes(frag), `${k} (${app}): rad ${line} i ${file} har inte ${frag}`);
    }
  }
});
