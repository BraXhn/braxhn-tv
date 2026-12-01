// Blanda en serie i iPhone-, iPad- och Apple TV-appen (apps/apple: ShuffleCore.swift, DetailView.swift, Player.swift).
// Swift kompileras inte här (bara i GitHub Actions på macOS, där Tests/ShuffleCoreTests.swift kör kärnan), så det här är
// statiska kontroller: seriesidan startar /api/items/:id/shuffle, spelaren hämtar varje avsnitt med ?shuffle=<nyckel>
// (nextId följer då den blandade ordningen) och framsteget får shuffle: true. Förut skickade appen inget av det: nästa
// avsnitt blev det som står näst i serien och ett slumpat avsnitt hamnade i Fortsätt titta. Samma regler som Expo-appen
// (test/expo-shuffle.test.js) och webben.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => fs.existsSync(path.join(ROOT, 'apps', 'apple', 'Shared', f)) ? read('apps', 'apple', 'Shared', f) : '';
const core = shared('ShuffleCore.swift');
const player = shared('Player.swift');
const detail = shared('DetailView.swift');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: ShuffleCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/ShuffleCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  assert.match(read('apps', 'apple', 'project.yml'), /CoreTests:[\s\S]*- path: Shared\/ShuffleCore\.swift/);
  const tests = read('apps', 'apple', 'Tests', 'ShuffleCoreTests.swift');
  for (const n of ['testKnapparnaSomWebben', 'testAdresserna', 'testStarten', 'testBaraNarServernFoljdeNyckeln', 'testFramsteget', 'testSpelarenUtanSvar', 'testKoadPositionBarBlanda']) assert.match(tests, new RegExp(`func ${n}\\(`));
  // Samma regler som Expo-appen: knapparna som webben, nyckeln bara när servern följde den, längsta nyckel 64
  assert.match(core, /Buttons\(show: all\.count > 1, season: inSeason > 1 && Set\(all\)\.count > 1\)/);
  assert.match(core, /kind == "episode" && isKey\(shuffle\)/);
  assert.match(core, /static let maxKey = 64\b/);
  assert.match(core, /if shuffled \{ body\["shuffle"\] = true \}/);
});

test('seriesidan: Blanda och Blanda säsongen startar spelaren med nyckeln', () => {
  assert.match(detail, /var shuffle: String\? = nil\n\}/, 'PlayRequest.shuffle med förval (minnesinit utan ändring av andra anrop)');
  assert.match(detail, /let mix = ShuffleCore\.buttons\(seasons: eps\.map \{ \$0\.season \}, season: season\)/);
  assert.match(detail, /if mix\.show \{\s*Button \{ Task \{ await shuffle\(it, season: nil\) \} \} label: \{ Label\("Blanda", systemImage: "shuffle"\) \}/);
  assert.match(detail, /if mix\.season \{\s*Button \{ Task \{ await shuffle\(it, season: season\) \} \} label: \{ Label\("Blanda säsongen", systemImage: "shuffle"\) \}/);
  assert.match(detail, /let r: ShuffleStart = try await model\.get\(ShuffleCore\.startPath\(show: it\.id\), ShuffleCore\.startQuery\(season: season\)\)/);
  assert.match(detail, /play = PlayRequest\(itemId: s\.id, start: 0, audio: nil, subtitle: nil, shuffle: s\.key\)/);
});

test('spelaren: titeln med ?shuffle=, nästa avsnitt i samma spelare, shuffle: true i varje framsteg', () => {
  assert.match(player, /c\.shuffle = request\.shuffle\n\s*c\.load\(itemId: request\.itemId/);
  assert.match(player, /model\.get\("\/api\/items\/\\\(itemId\)", ShuffleCore\.itemQuery\(shuffle\)\)/, 'nedladdad titel');
  assert.match(player, /let iq = ShuffleCore\.itemQuery\(shuffle\)[^\n]*\n\s*let itemTask = Task \{ \[model\] \(\) async throws -> MediaItem in try await model\.get\("\/api\/items\/\\\(itemId\)", iq\) \}/);
  assert.ok(!/model\.get\("\/api\/items\/\\\(itemId\)"\)/.test(player), 'ingen hämtning av titeln utan nyckeln');
  // Utan svar från servern (nedladdat utan nät) gäller nyckeln spelaren startades med (ShuffleCore.playing)
  assert.match(player, /private var shuffled: Bool \{ ShuffleCore\.playing\(kind: item\?\.kind, shuffle: item\?\.shuffle, key: shuffle\) \}/);
  assert.match(core, /kind != nil \? active\(kind: kind, shuffle: shuffle\) : isKey\(key\)/);
  const calls = [...player.matchAll(/model\.reportProgress\(([^)]*)/g)].map((m) => m[1]);
  assert.equal(calls.length, 4);
  for (const c of calls) assert.match(c, /shuffle: shuffled/, c);
  // Nästa avsnitt: serverns nextId (i den blandade ordningen) i samma spelare, där nyckeln står kvar
  assert.match(player, /else if let next = item\?\.nextId \{ streak\.auto\(\); load\(itemId: next, at: 0, audio: nil, subtitle: nil\) \}/);
  const model = shared('AppModel.swift'), offline = shared('Offline.swift');
  assert.match(model, /func reportProgress\(id: Int, position: Double, duration: Double, shuffle: Bool = false,/);
  assert.match(model, /duration: duration, shuffle: shuffle, noAnswer: noAnswer\)/);
  assert.match(offline, /ShuffleCore\.mark\(&body, shuffled: shuffle && kind == ProgressQueue\.item\)/);
  // Kom framsteget inte fram sparas flaggan i kön och skickas med senare (förut föll den bort)
  assert.match(offline, /speed: kind == ProgressQueue\.book \? speed : nil, shuffle: shuffle, now: started\)\)/);
  const oc = shared('OfflineCore.swift');
  assert.match(oc, /var shuffle: Bool\? = nil\n\}/, 'PendingProgress.shuffle: valfritt, äldre köer läses');
  assert.match(oc, /shuffle: shuffle && kind == item \? true : nil\)/);
  assert.match(oc, /if p\.kind == item, p\.shuffle == true \{ b\["shuffle"\] = true \}/);
  assert.match(shared('Models.swift'), /let prevId: Int\?\n(?:\s*\/\/\/[^\n]*\n)*\s*let shuffle: String\?/);
});

test('texterna på engelska och anropen i kontraktet', () => {
  assert.match(strings, /^"Blanda" = "Shuffle";$/m);
  assert.match(strings, /^"Blanda säsongen" = "Shuffle season";$/m);
  assert.match(strings, /^"Det gick inte att blanda avsnitten\. Försök igen\." = "The episodes could not be shuffled\. Try again\.";$/m);
  const e = contract.endpoints;
  assert.ok(e['GET /api/items/:id/shuffle']?.ios, 'GET /api/items/:id/shuffle (ios)');
  assert.deepEqual(e['GET /api/items/:id/shuffle'].ios.query, [{}, { season: '1' }]);
  assert.deepEqual(e['GET /api/items/:id'].ios.query, [{}, { shuffle: '$blanda' }]);
  assert.ok(e['POST /api/items/:id/progress'].ios.body.some((b) => b.shuffle === true));
  assert.equal(contract.typer['MediaItem.ios'].optional.shuffle, 'string');
  assert.deepEqual(contract.typer['ShuffleStart.ios'].required, { play: '@ShufflePlay.ios', shuffle: 'string' });
});
