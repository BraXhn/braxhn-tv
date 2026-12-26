// Förhandsbilder vid spolning (trickplay) i apparna: Expo-appens trickcore.ts räknar fram fallen i
// test/fixtures/trickplay.json, som Android (TrickCoreTest.kt), iPhone/Apple TV (TrickCoreTests.swift) och Windows
// (SpelarradTest.cs) kör mot sina egna kärnor. Här: fixturen är Expo-appens svar, rutan är densamma som webbspelaren
// räknar fram (web/js/player/video.js), och statiska kontroller av hur spelarna använder kärnorna. Kotlin och Swift
// kompileras inte här (bara i GitHub Actions). Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const KT_TEST = ['apps', 'automotive', 'app', 'src', 'test', 'java', 'net', 'braxhn', 'tv'];
const fx = JSON.parse(read('test', 'fixtures', 'trickplay.json'));
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/trickcore.ts');

test('fixturen är Expo-appens svar, fall för fall', { skip }, () => {
  assert.equal(fx.showSeconds, c.TRICK_SHOW_SECONDS);
  assert.ok(fx.tile.length >= 50 && fx.parse.length >= 15 && fx.show.length >= 8);
  for (const k of fx.tile) {
    const r = c.trickTile(k.info, k.t ?? NaN);
    assert.deepEqual({ sheet: r.sheet, x: r.x, y: r.y }, { sheet: k.sheet, x: k.x, y: k.y }, JSON.stringify(k));
    assert.deepEqual([r.w, r.h], [k.info.w, k.info.h]);
  }
  for (const k of fx.parse) assert.deepEqual(c.trickInfo(k.json), k.out, JSON.stringify(k));
  for (const k of fx.show) assert.equal(c.trickShow(k.o, k.now), k.out, JSON.stringify(k));
  // Fallen täcker: nästa ark, efter slutet, före början, NaN, första arket 0, decimaltal och fel typ
  const has = (list, pred) => assert.ok(list.some(pred), String(pred));
  has(fx.tile, (k) => k.sheet > k.info.first); has(fx.tile, (k) => k.t > k.info.count * k.info.interval);
  has(fx.tile, (k) => k.t < 0); has(fx.tile, (k) => k.t === null); has(fx.tile, (k) => k.info.first === 0);
  has(fx.parse, (k) => typeof k.json?.w === 'string'); has(fx.parse, (k) => k.json?.interval === 10.7); has(fx.parse, (k) => k.json?.first === true);
});

test('rutan är densamma som webbspelaren visar vid musen över tidslinjen', () => {
  const src = read('web', 'js', 'player', 'video.js');
  // Webbens regel (drawPrev i video.js): ändras den där ska apparna och fixturen följa med
  const rule = 'const i = Math.min(tp.count - 1, Math.floor(t / tp.interval)), per = tp.cols * tp.rows, sheet = Math.floor(i / per) + tp.first, k = i % per;';
  assert.ok(src.includes(rule), 'webbens regel för förhandsbilden har ändrats');
  assert.ok(src.includes('backgroundPosition: `-${(k % tp.cols) * tp.w}px -${Math.floor(k / tp.cols) * tp.h}px`'));
  // Webben tar bara tider från tidslinjen (0 … längden): de fallen ska ge samma ruta
  let n = 0;
  for (const k of fx.tile.filter((x) => x.t !== null && x.t >= 0)) {
    const tp = k.info, t = k.t;
    const i = Math.min(tp.count - 1, Math.floor(t / tp.interval)), per = tp.cols * tp.rows, sheet = Math.floor(i / per) + tp.first, kk = i % per;
    assert.deepEqual([sheet, (kk % tp.cols) * tp.w, Math.floor(kk / tp.cols) * tp.h], [k.sheet, k.x, k.y], JSON.stringify(k));
    n++;
  }
  assert.ok(n >= 40);
  // Windows-appens befintliga fall (SpelarradTest.cs) finns i fixturen med samma svar
  const tp = { interval: 10, w: 240, h: 136, cols: 10, rows: 10, count: 253, first: 1 };
  const at = (t) => fx.tile.find((k) => JSON.stringify(k.info) === JSON.stringify(tp) && k.t === t);
  assert.deepEqual([at(195).sheet, at(195).x, at(195).y], [1, 2160, 136]);
  assert.deepEqual([at(1000).sheet, at(1000).x, at(1000).y], [2, 0, 0]);
  assert.deepEqual([at(99999).sheet, at(99999).x, at(99999).y], [3, 480, 680]);
});

test('Android, iPhone/Apple TV och Windows testar mot samma fixtur', () => {
  const kt = read(...KT, 'TrickCore.kt'), ktTest = read(...KT_TEST, 'TrickCoreTest.kt');
  assert.match(kt, /const val SHOW_SECONDS = 1\.5\b/);
  assert.equal(fx.showSeconds, 1.5);
  assert.match(ktTest, /test\/fixtures\/trickplay\.json/);
  for (const f of ['"tile"', '"parse"', '"show"']) assert.ok(ktTest.includes(`fx[${f}]`), f);
  const sw = read('apps', 'apple', 'Shared', 'TrickCore.swift'), swTest = read('apps', 'apple', 'Tests', 'TrickCoreTests.swift');
  assert.match(sw, /static let showSeconds = 1\.5\b/);
  assert.match(swTest, /test\/fixtures\/trickplay\.json/);
  for (const f of ['"tile"', '"parse"', '"show"']) assert.ok(swTest.includes(`f[${f}]`), f);
  // Kärnan ingår i målet CoreTests (macOS), så att testerna körs i GitHub Actions
  const yml = read('apps', 'apple', 'project.yml');
  const core = yml.slice(yml.indexOf('CoreTests:'));
  assert.match(core, /- path: Shared\/TrickCore\.swift/);
  // Sant/falskt är inget tal (JSONSerialization ger NSNumber även för dem)
  assert.match(sw, /CFBooleanGetTypeID/);
  assert.match(read('apps', 'windows', 'BraXhnTV.Tests', 'SpelarradTest.cs'), /"trickplay\.json"/);
});

test('spelarna hämtar beskrivningen bara när titeln har förhandsbilder, och arken med bildtoken', () => {
  const player = read('apps', 'expo', 'src', 'screens', 'Player.tsx');
  assert.match(player, /if \(!item\?\.trickplay\) return;/);
  assert.match(player, /api<unknown>\(`\/api\/items\/\$\{item\.id\}\/trickplay`/);
  assert.match(player, /tokenPathUrl\(trickPath\(item\.id, tile\.sheet\)\)/);
  assert.match(player, /trickShow\(\{ hold: restarting \? want\.current\?\.t : null, jump \}/);
  assert.match(player, /setJump\(\{ pos: t, at: now\.at \}\)/, 'bara användarens spolning (inte appens egen)');
  assert.match(player, /pointerEvents="none"[^\n]*\n\s*<View style=\{\[st\.trick/, 'bilden tar inga tryck från spelarens reglage');
  const api = read('apps', 'expo', 'src', 'api.ts');
  assert.match(api, /export function tokenPathUrl\(path: string\)[\s\S]{0,200}session\.imgToken/);
  assert.match(api, /trickplay\?: boolean;/);

  const kt = read(...KT, 'PlayerScreen.kt');
  assert.match(kt, /if \(item\?\.trickplay == true\) trick = runCatching \{ TrickCore\.parse\(Api\.get<JsonElement>\("\/api\/items\/\$id\/trickplay"\)\) \}\.getOrNull\(\)/);
  assert.match(kt, /TimeBar\.OnScrubListener/);
  assert.match(kt, /Api\.url\(TrickCore\.path\(id, sheet\), mapOf\("t" to tok\)\)/);
  assert.match(kt, /while \(trickOrder\.size > 3\)/, 'högst tre ark i minnet');
  assert.match(kt, /tt\.x \+ tt\.w <= tbmp\.width && tt\.y \+ tt\.h <= tbmp\.height/, 'BitmapPainter utanför arket kraschar');
  assert.match(read(...KT, 'Api.kt'), /val trickplay: Boolean\? = null/);

  const sw = read('apps', 'apple', 'Shared', 'Player.swift');
  assert.match(sw, /guard it\.trickplay == true else \{ return \}/);
  assert.match(sw, /model\.url\(TrickCore\.path\(item: id, sheet: tile\.sheet\), \[URLQueryItem\(name: "t", value: tok\)\]\)/);
  assert.match(sw, /r\.maxX <= CGFloat\(cg\.width\), r\.maxY <= CGFloat\(cg\.height\)/);
  assert.match(sw, /while self\.trickOrder\.count > 3/);
  assert.match(sw, /trickHold = t\n\s*updateTrick\(\)/, 'bilden för målet medan strömmen startas om');
  assert.match(read('apps', 'apple', 'Shared', 'Models.swift'), /let trickplay: Bool\?/);
});

test('kontraktet har förhandsbilderna för iOS/tvOS och Android', () => {
  const k = JSON.parse(read('test', 'contracts', 'apps.json'));
  for (const app of ['ios', 'android']) {
    assert.equal(k.endpoints['GET /api/items/:id/trickplay'][app].svar, `@TrickInfo.${app}`);
    assert.deepEqual(k.endpoints['GET /api/items/:id/trickplay/:n'][app].svar, { media: '^image/jpeg' });
    assert.equal(k.typer[`MediaItem.${app}`].optional.trickplay, 'boolean');
    assert.deepEqual(Object.keys(k.typer[`TrickInfo.${app}`].optional).sort(), ['cols', 'count', 'first', 'h', 'interval', 'rows', 'w']);
  }
});
