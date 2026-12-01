// Låttexten i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/LyricsCore.swift, vyn LyricsView i Music.swift,
// knappen i minispelaren). Swift kompileras inte här (bara i GitHub Actions på macOS, där Tests/LyricsCoreTests.swift
// prövar kärnan mot test/fixtures/lyrics.json – samma fall som test/expo-lyrics.test.js kontrollerar mot servern och
// webben). Här: statiska kontroller av att kärnan, testet, vyn och kontraktet hänger ihop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'LyricsCore.swift');
const music = read('apps', 'apple', 'Shared', 'Music.swift');
const tests = read('apps', 'apple', 'Tests', 'LyricsCoreTests.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const fx = JSON.parse(read('test', 'fixtures', 'lyrics.json'));

test('ren kärna: LyricsCore.swift (bara Foundation) provas i CoreTests mot den delade fixturen', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/LyricsCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.match(tests, /final class LyricsCoreTests: XCTestCase/);
  for (const f of ['testSameConstantsAsWeb', 'testServerAnswersUnchanged', 'testActiveLineSameAsWeb', 'testBrokenAnswers', 'testSeekFollowAndShown'])
    assert.match(tests, new RegExp(`func ${f}\\(\\) throws`), f);
  // Fixturen hittas från testfilens plats: apps/apple/Tests → repots rot
  const rel = /appendingPathComponent\("([^"]+)"\)/.exec(tests)[1];
  assert.equal(path.resolve(ROOT, 'apps', 'apple', 'Tests', rel), path.join(ROOT, 'test', 'fixtures', 'lyrics.json'));
  assert.match(tests, /#filePath/);
});

test('samma konstanter som fixturen (webben): förhand och väntan efter egen rullning', () => {
  assert.equal(Number(/static let lead = ([\d.]+)/.exec(core)[1]), fx.lead);
  assert.equal(Number(/static let manualSeconds = ([\d.]+)/.exec(core)[1]) * 1000, fx.manualMs);
});

test('Music.swift: vyn hämtar texten, följer låten, spolar och har knappen i minispelaren', () => {
  assert.match(music, /model\.data\("\/api\/music\/tracks\/\\\(t\.id\)\/lyrics"\)/);
  for (const f of ['LyricsCore.from(data:', 'LyricsCore.active(', 'LyricsCore.follow(', 'LyricsCore.seekTarget(', 'LyricsCore.shown(', 'mp.seek(to:', 'proxy.scrollTo('])
    assert.ok(music.includes(f), f);
  assert.match(music, /\.sheet\(isPresented: \$lyrics\) \{ LyricsView\(\)/);
  assert.match(music, /func seek\(to s: Double\)/);
  assert.match(music, /var position: Double/);
  // Låttexten i sig översätts inte (Text(String), inte en nyckel)
  assert.match(music, /Text\(ly\.lines\[i\]\.text\.isEmpty \? " " : ly\.lines\[i\]\.text\)/);
});

test('engelska och kontraktet', () => {
  for (const k of ['Låttext', 'Hämtar låttext…', 'Ingen låttext', 'Instrumental – ingen text', 'Text från LRCLIB', 'Spola hit',
    'Kunde inte hämta låttexten. Kontrollera nätet och försök igen.']) {
    assert.ok(strings.includes(`"${k}" = "`), k);
    assert.ok(music.includes(`"${k}"`), `${k} används i Music.swift`);
  }
  const e = contract.endpoints['GET /api/music/tracks/:tid/lyrics']?.ios;
  assert.ok(e, 'iOS-anropet finns i test/contracts/apps.json');
  assert.equal(e.svar, '@MLyrics.ios');
  const line = Number(/Music\.swift:(\d+)/.exec(e.källa)[1]);
  assert.match(music.split('\n')[line - 1], /\/lyrics"/, 'källans radnummer pekar på anropet');
});
