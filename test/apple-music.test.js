// iPhone-, iPad- och Apple TV-appens musik (apps/apple/Shared/MusicQueueCore.swift + MusicPlayer i Music.swift): nästa
// låt laddas i förväg i en AVQueuePlayer, en låt som inte går att spela visar ett fel och nästa provas, och kön delas
// med webben och Expo-appen via /api/me/queue. Swift kompileras inte här: kärnan provas med XCTest i
// apps/apple/Tests/MusicQueueCoreTests.swift (målet CoreTests i apple.yml), och det här är statiska kontroller av att
// reglerna är Expo-appens (apps/expo/src/music.ts) och serverns (server/musicqueue.js) och att spelaren använder dem.
// Felet före: en låt i taget (ny AVPlayerItem först när förra låten slutat), tyst stopp vid fel och ingen delad kö.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
// Kommentarer bort, så att en regel som bara står i en kommentar inte räknas
const code = (s) => s.split('\n').map((l) => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const SH = ['apps', 'apple', 'Shared'];
const coreRaw = exists(...SH, 'MusicQueueCore.swift') ? read(...SH, 'MusicQueueCore.swift') : '';
const core = code(coreRaw);
const music = code(read(...SH, 'Music.swift'));
const views = code(read(...SH, 'Views.swift'));
const expo = read('apps', 'expo', 'src', 'music.ts');
const server = read('server', 'musicqueue.js');
const strings = read(...SH, 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const player = music.slice(music.indexOf('final class MusicPlayer'), music.indexOf('// MARK: - Vyer'));

/** Kroppen i en Swift-funktion (fram till nästa func på samma nivå) */
function fn(src, name) {
  const i = src.indexOf(`func ${name}(`);
  assert.ok(i >= 0, `func ${name} saknas`);
  const rest = src.slice(i + 5);
  const j = rest.search(/\n {4}(?:(?:private|fileprivate|static|mutating|@discardableResult) )*func |\n {4}\/\/ MARK|\n}\n/);
  return src.slice(i, j < 0 ? undefined : i + 5 + j);
}

test('MusicQueueCore.swift är en ren typ (bara Foundation) och har ett XCTest-mål som apple.yml kör', () => {
  assert.ok(coreRaw, 'apps/apple/Shared/MusicQueueCore.swift finns');
  assert.deepEqual([...coreRaw.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  for (const bad of ['AVPlayer', 'AppModel', 'URLSession', 'UserDefaults', 'SwiftUI']) assert.ok(!core.includes(bad), `kärnan använder ${bad}`);
  const tests = read('apps', 'apple', 'Tests', 'MusicQueueCoreTests.swift');
  assert.match(tests, /final class MusicQueueCoreTests: XCTestCase/);
  const yml = read('apps', 'apple', 'project.yml');
  assert.match(yml, /CoreTests:\n\s+type: bundle\.unit-test\n\s+platform: macOS/);
  // Bara rena kärnor (Shared/…Core.swift med bara Foundation, t.ex. ListenMenuCore.swift) och testerna – ingen app behövs
  assert.match(yml, /- path: Shared\/MusicQueueCore\.swift\n(\s+- path: Shared\/\w+Core\.swift\n)*\s+- path: Tests/, 'bara kärnorna och testerna (ingen app behövs)');
  for (const [, f] of yml.slice(yml.indexOf('CoreTests:')).matchAll(/- path: Shared\/(\w+\.swift)/g)) {
    assert.deepEqual([...read('apps', 'apple', 'Shared', f).matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation'], `${f} i CoreTests är en ren kärna`);
  }
  assert.match(read('.github', 'workflows', 'apple.yml'), /-scheme CoreTests -destination 'platform=macOS' test/);
});

test('nästa låt: laddas 30 s före slutet, okänd längd direkt, upprepning (Expo-appen lägger i stället nästa låt i spelarlistan direkt, lockcore.ts)', () => {
  assert.match(core, /static let preloadLead: Double = 30\b/);
  assert.match(core, /guard let r = remaining, r\.isFinite else \{ return true \}\s*return r <= preloadLead/);
  assert.match(core, /if i \+ 1 < count \{ return i \+ 1 \}\s*return repeating && count > 1 \? 0 : nil/);
});

test('spelaren: AVQueuePlayer med nästa låt inlagd före slutet (felet: ny AVPlayerItem först när låten slutat)', () => {
  assert.match(player, /private let player = AVQueuePlayer\(\)/);
  assert.ok(!/replaceCurrentItem/.test(player), 'ingen replaceCurrentItem (det var en låt i taget)');
  const pre = fn(player, 'preloadIfDue');
  assert.match(pre, /SleepTimer\.shared\.mode != \.endOfItem/, 'sovtimern "när låten tar slut": ingen nästa låt');
  assert.match(pre, /MusicNext\.after\(index, count: queue\.count, repeating: repeating\)/);
  assert.match(pre, /MusicNext\.shouldPreload\(remaining: remainingInTrack\(\)\)/);
  assert.match(pre, /self\.player\.insert\(item, after: cur\)/);
  assert.match(pre, /guard gen == self\.loadGen, .*self\.player\.currentItem === cur/, 'en låt som bytts under tiden får ingen gammal nästa låt');
  assert.match(fn(player, 'tick'), /preloadIfDue\(\)/);
  assert.match(player, /addPeriodicTimeObserver\(forInterval: CMTime\(seconds: 1/);
  // Slutet: den förladdade tar över utan att laddas om; annars som förut
  const end = fn(player, 'trackEnded');
  assert.match(end, /if let p = pre, player\.items\(\)\.contains\(where: \{ \$0 === p\.item \}\) \{ take\(p, play: !sleep\); return \}/);
  assert.match(end, /guard sleep else \{ advance\(\); return \}/);
  // Nästa-knappen tar den förladdade direkt
  assert.match(fn(player, 'advance'), /player\.advanceToNextItem\(\)[\s\S]*take\(p, play: true\)/);
  // Allt som byter låt tar bort den förladdade
  assert.match(fn(player, 'load'), /dropPreload\(\)[\s\S]*player\.removeAllItems\(\)\s*player\.insert\(item, after: nil\)/);
  assert.match(fn(player, 'take'), /attach\(p\.item, index: p\.index\)/, 'nästa låts ljudnivå, slut och fel följer med');
});

test('fel: syns i minispelaren och nästa låt provas, högst tre i rad (felet: tyst stopp)', () => {
  assert.match(core, /static let maxInRow = 3\b/);
  assert.match(core, /guard inRow < maxInRow, inRow < count, let n = MusicNext\.after\(i, count: count, repeating: repeating\) else \{ return \.stop \}/);
  const f = fn(player, 'failed');
  assert.match(f, /switch MusicFailure\.step\(failedAt: i, inRow: failures, count: queue\.count, repeating: repeating\)/);
  assert.match(f, /case \.tryNext\(let n\):\s*error = L\("Låten gick inte att spela – provar nästa\."\)\s*Task \{ await load\(n\) \}/);
  assert.match(f, /case \.stop:[\s\S]*error = L\("Musiken stannade: låtarna gick inte att spela\. Kontrollera nätet och tryck på Spela igen\."\)/);
  // Både adressen som inte kunde hämtas och AVPlayers fel (status failed, strömmen bröts)
  // (utan svar från servern hoppar kön i stället till nästa nedladdade låt: test/apple-music-offline.test.js)
  assert.match(fn(player, 'load'), /catch \{\s*guard gen == loadGen, !isCancellation\(error\) else \{ return \}[\s\S]*?\n {12}failed\(at: i\)\n {12}return\n {8}\}/);
  const at = fn(player, 'attach');
  assert.match(at, /\.AVPlayerItemFailedToPlayToEndTime/);
  assert.match(at, /if st == \.failed \{ self\?\.itemFailed\(id, index: i\) \} else if st == \.readyToPlay \{ self\?\.failures = 0 \}/);
  assert.match(fn(player, 'itemFailed'), /guard currentItem == id else \{ return \}/, 'ett fel från en låt som redan bytts ut räknas inte');
  // Minispelaren visar felet; texterna finns på engelska
  assert.match(music, /if let e = mp\.error \{ Text\(e\)/);
  for (const k of ['Låten gick inte att spela – provar nästa.', 'Musiken stannade: låtarna gick inte att spela. Kontrollera nätet och tryck på Spela igen.'])
    assert.ok(strings.includes(`"${k}" = "`), `engelsk text saknas: ${k}`);
});

test('kön på servern: samma kropp som Expo-appens saveQueue och samma fönster som servern', () => {
  assert.match(expo, /body: \{ uid: owner, ids, idx, pos: Math\.round\(S\.pos \* 10\) \/ 10, repeat: S\.repeat, radio: S\.radio \}/);
  assert.match(core, /\["uid": uid, "ids": w\.ids, "idx": w\.idx, "pos": position\(pos\), "repeat": repeating\]/);
  assert.match(core, /\(p \* 10\)\.rounded\(\) \/ 10/);
  // Fönstret: 1000 låtar, 200 före (server/musicqueue.js och Expo-appen)
  assert.match(server, /export const MAX_TRACKS = 1000;/); assert.match(server, /const BEFORE = 200;/);
  assert.match(core, /static let maxTracks = 1000\b/); assert.match(core, /static let before = 200\b/);
  assert.match(server, /const from = Math\.max\(0, Math\.min\(idx - BEFORE, ids\.length - MAX_TRACKS\)\);/);
  assert.match(core, /let from = max\(0, min\(idx - before, ids\.count - maxTracks\)\)/);
  // Var 20:e sekund medan musiken spelar (som Expo-appen)
  assert.match(core, /static let every: Double = 20\b/);
  assert.match(expo, /now - Q\.last > 20000/);
});

test('kön på servern: bara en kö som använts här skrivs, för rätt profil, och 409 stänger spelaren (som Expo-appen)', () => {
  const s = fn(player, 'saveQueue');
  assert.match(s, /guard let model, let o = owner, touched, model\.user\?\.id == o else \{ return \}/);
  assert.match(s, /MusicQueueSync\.body\(ids: queue\.map\(\\\.id\), idx: index, pos: pos, uid: o, repeating: repeating, radio: radio\)/);
  assert.match(s, /model\.put\("\/api\/me\/queue", body\)/);
  assert.match(s, /catch let e as APIError where e\.status == 409 \{[\s\S]*self\.stopLocal\(\)/);
  // När den sparas: låtbyte, paus, var 20:e sekund och när appen lämnas
  assert.match(fn(player, 'load'), /saveQueue\(\)/);
  assert.match(fn(player, 'pause'), /saveQueue\(\)/);
  assert.match(fn(player, 'tick'), /if touched, MusicQueueSync\.due\(last: lastSave, now: Date\(\)\.timeIntervalSince1970\) \{ saveQueue\(\) \}/);
  assert.match(player, /UIApplication\.willResignActiveNotification[\s\S]{0,120}self\?\.saveQueue\(\)/);
  // Krysset tar bort kön (efter en sparning som är på väg); profilbyte och utloggning rör den inte
  assert.match(fn(player, 'stop'), /stopLocal\(\)\s*if let o, let m, m\.user\?\.id == o \{ send \{ _ = try\? await m\.delete\("\/api\/me\/queue"\) \} \}/);
  assert.match(fn(player, 'send'), /await prev\?\.value; await op\(\)/);
  assert.ok(!/me\/queue/.test(fn(player, 'stopLocal')));
});

test('kön hämtas vid start och profilbyte och visas pausad – en bok eller ett avsnitt sist visar ingen musik', () => {
  assert.match(views, /\.task\(id: model\.user\?\.id\) \{ await MusicPlayer\.shared\.restore\(model: model\) \}/);
  const r = fn(player, 'restore');
  assert.match(r, /if let o = owner, o != uid \{ stopLocal\(\) \}/, 'musik från en annan profil eller efter utloggning slutar');
  assert.match(r, /model\.get\("\/api\/me\/queue"\)/);
  assert.match(r, /q\.spoken == nil/);
  assert.match(r, /touched = false/, 'en kö som bara visas skrivs inte');
  assert.match(r, /restoredPos = MusicQueueSync\.restorePos\(q\.pos, duration: tracks\[i\]\.duration\)/);
  assert.ok(!/player\.(play|insert)/.test(r), 'inget laddas förrän Spela');
  assert.match(fn(player, 'resume'), /if player\.currentItem == nil \|\| player\.currentItem\?\.status == \.failed \{\s*let at = restoredPos \?\? 0\s*Task \{ await load\(index, at: at\) \}/);
  // Expo-appen gör likadant (restoreQueue: pausad, Q.touched = false)
  assert.match(expo, /Q\.owner = uid; Q\.touched = false;/);
});

test('kontraktet: iOS sparar, hämtar och tar bort kön (test/api-contract.test.js provar mot en riktig server)', () => {
  const ep = contract.endpoints;
  assert.equal(ep['GET /api/me/queue'].ios.svar, '@MQueue.ios');
  assert.deepEqual(Object.keys(ep['PUT /api/me/queue'].ios.body).sort(), ['ids', 'idx', 'pos', 'repeat', 'uid']);
  assert.equal(ep['DELETE /api/me/queue'].ios.svar, null);
  const q = contract.typer['MQueue.ios'];
  assert.deepEqual(q.optional.tracks, ['@MTrack.ios']);
  // Swift: alla fält i MQueue är valfria, så en äldre server utan kö-fält avkodas ändå
  const m = /struct MQueue: Decodable \{([\s\S]*?)\n\}/.exec(music)?.[1] || '';
  for (const f of ['tracks', 'idx', 'pos', 'repeat', 'radio', 'spoken']) assert.match(m, new RegExp(`let \`?${f}\`?: [\\w\\[\\]]+\\?`), `MQueue.${f} är valfritt`);
});
