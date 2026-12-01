// Blanda en serie i Android-appen (apps/automotive: ShuffleCore.kt, MainActivity.kt DetailScreen, PlayerScreen.kt).
// Kotlin kompileras inte här (bara i GitHub Actions, där ShuffleCoreTest.kt kör kärnan på JVM), så det här är statiska
// kontroller: titelsidan (telefon och Google TV) startar /api/items/:id/shuffle, spelaren hämtar varje avsnitt med
// ?shuffle=<nyckel> och ger nyckeln vidare till nästa avsnitt, och framsteget får shuffle: true. Förut skickade appen inget
// av det. Samma regler som Expo-appen (test/expo-shuffle.test.js) och iPhone-appen (test/apple-shuffle.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const kt = (f) => fs.existsSync(path.join(ROOT, ...KT, f)) ? read(...KT, f) : '';
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: ShuffleCore.kt utan Android, med JVM-test', () => {
  const core = kt('ShuffleCore.kt');
  assert.ok(core, 'ShuffleCore.kt finns');
  assert.deepEqual([...core.matchAll(/^import ([\w.]+)/gm)].map((m) => m[1]), ['kotlinx.serialization.Serializable']);
  assert.match(core, /Buttons\(show = all\.size > 1, season = inSeason > 1 && all\.toSet\(\)\.size > 1\)/);
  assert.match(core, /fun active\(kind: String\?, shuffle: String\?\) = kind == "episode" && isKey\(shuffle\)/);
  assert.match(core, /const val MAX_KEY = 64\b/);
  const t = read('apps', 'automotive', 'app', 'src', 'test', 'java', 'net', 'braxhn', 'tv', 'ShuffleCoreTest.kt');
  for (const n of ['knapparnaSomWebben', 'adresserna', 'starten', 'baraNarServernFoljdeNyckeln', 'spelarenUtanSvar', 'koadPositionBarBlanda']) assert.match(t, new RegExp(`@Test fun ${n}\\(`));
});

test('titelsidan: Blanda och Blanda säsongen startar spelaren med nyckeln', () => {
  const main = kt('MainActivity.kt');
  assert.match(main, /data class Play\([^)]*val shuffle: String\? = null\) : Screen\(\)/);
  assert.match(main, /ShuffleCore\.buttons\(it\.children\.orEmpty\(\)\.map \{ e -> e\.season \}, season\)/);
  assert.match(main, /ShuffleCore\.start\(Api\.get<ShuffleStart>\(ShuffleCore\.startPath\(it\.id\), ShuffleCore\.startQuery\(s\)\)\)/);
  assert.match(main, /push\(Screen\.Play\(st\.first, 0\.0, null, null, shuffle = st\.second\)\)/);
  assert.match(main, /if \(mix\.show\) OutlinedButton\(onClick = \{ shuffle\(null\) \}/);
  assert.match(main, /if \(mix\.season\) item\(key = "shuffle"\) \{ OutlinedButton\(onClick = \{ shuffle\(season\) \}/);
});

test('spelaren: titeln med ?shuffle=, nyckeln till nästa avsnitt och omstarten, shuffle: true i framsteget', () => {
  const player = kt('PlayerScreen.kt'), api = kt('Api.kt');
  assert.equal((player.match(/Api\.get<MediaItem>\("\/api\/items\/\$\{req\.id\}", ShuffleCore\.itemQuery\(req\.shuffle\)\)/g) || []).length, 2);
  assert.ok(!/Api\.get<MediaItem>\("\/api\/items\/\$\{req\.id\}"\)/.test(player), 'ingen hämtning av titeln utan nyckeln');
  assert.match(player, /onPlay\(Screen\.Play\(next, 0\.0, null, null, shuffle = ShuffleCore\.carry\(item\?\.kind, item\?\.shuffle\)\)\)/);
  assert.match(player, /skipPreroll = true, shuffle = req\.shuffle\)\)/, 'omstart (ljud, nattläge, spolning) behåller nyckeln');
  // Utan svar från servern (nedladdat utan nät) gäller nyckeln spelaren startades med, och flaggan följer med i kön
  assert.match(player, /val shuffled = ShuffleCore\.playing\(item\?\.kind, item\?\.shuffle, req\.shuffle\)\n\s*val send: suspend \(\) -> Unit = \{\n\s*val r: ProgressResult\? = Api\.reportProgress\(id, pos, dur, shuffled\)/);
  assert.match(player, /OfflineSync\.savePosition\(id, pos, dur, atMs = started, shuffle = shuffled\)/);
  assert.match(kt('ShuffleCore.kt'), /fun playing\(kind: String\?, shuffle: String\?, key: String\?\) = if \(kind != null\) active\(kind, shuffle\) else isKey\(key\)/);
  const sync = kt('OfflineSync.kt'), oc = kt('OfflineCore.kt');
  assert.match(sync, /val s: Boolean = false\)/, 'köer från äldre versioner läses (s saknas = nej)');
  assert.match(sync, /PendingProgress\(it\.id, it\.pos, it\.dur, it\.at, it\.k, it\.s\)/);
  assert.match(sync, /PendingJson\(it\.id, it\.position, it\.duration, it\.at, it\.kind, it\.shuffle\)/);
  assert.match(sync, /ProgressQueue\.record\(load\(sc\), id, position, duration, atMs, kind, shuffle\)/);
  assert.match(sync, /is Boolean -> put\(k, v\)/);
  assert.match(oc, /return if \(p\.kind == ITEM && p\.shuffle\) b \+ \("shuffle" to true\) else b/);
  assert.match(api, /suspend fun reportProgress\(id: Int, position: Double, duration: Double, shuffle: Boolean = false\)/);
  assert.match(api, /if \(shuffle\) put\("shuffle", true\)/);
  assert.match(api, /val shuffle: String\? = null,/);
});

test('texterna på svenska och engelska och anropen i kontraktet', () => {
  const res = (d) => read('apps', 'automotive', 'app', 'src', 'main', 'res', d, 'strings.xml');
  assert.match(res('values'), /<string name="shuffle">Shuffle<\/string>/);
  assert.match(res('values'), /<string name="shuffle_season">Shuffle season<\/string>/);
  assert.match(res('values-sv'), /<string name="shuffle">Blanda<\/string>/);
  assert.match(res('values-sv'), /<string name="shuffle_season">Blanda säsongen<\/string>/);
  const e = contract.endpoints;
  assert.deepEqual(e['GET /api/items/:id/shuffle']?.android?.query, [{}, { season: '1' }]);
  assert.deepEqual(e['GET /api/items/:id'].android.query, [{}, { shuffle: '$blanda' }]);
  assert.ok(e['POST /api/items/:id/progress'].android.body.some((b) => b.shuffle === true));
  assert.equal(contract.typer['MediaItem.android'].optional.shuffle, 'string');
});
