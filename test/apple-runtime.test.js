// iOS/tvOS-appens speltid före start (apps/apple/Shared/RuntimeCore.swift + DetailView.swift): titelsidan visar hur
// lång filmen är ("1 h 52 min", och "38 min kvar · slutar 21:47" när den är påbörjad), seriens omfång
// ("3 säsonger · 24 avsnitt · ca 45 min per avsnitt") och varje avsnitts längd och tid kvar. Serverns fält: runtime och
// episodeRuntime (docs/api.md "Speltid före start"). Swift kompileras inte här (bara i GitHub Actions på macOS, där
// Tests/RuntimeCoreTests.swift prövar formateringen), så det här är statiska kontroller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'RuntimeCore.swift');
const tests = read('apps', 'apple', 'Tests', 'RuntimeCoreTests.swift');
const models = read('apps', 'apple', 'Shared', 'Models.swift');
const detail = read('apps', 'apple', 'Shared', 'DetailView.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: RuntimeCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/RuntimeCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/RuntimeCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.ok(tests, 'apps/apple/Tests/RuntimeCoreTests.swift finns');
  assert.match(tests, /@testable import|final class RuntimeCoreTests: XCTestCase/);
  // Fallen som uppgiften kräver
  for (const s of ['"1 h 52 min"', '"38 min kvar"', '"21:47"', '"3 säsonger · 24 avsnitt · ca 45 min per avsnitt"']) assert.ok(tests.includes(s), `testet prövar ${s}`);
});

test('MediaItem läser runtime, episodeRuntime och seasons som valfria heltal, och kontraktet säger samma sak', () => {
  const m = models.slice(models.indexOf('struct MediaItem'), models.indexOf('static func == (a: MediaItem'));
  for (const f of ['runtime', 'episodeRuntime', 'seasons']) {
    assert.match(m, new RegExp(`\\blet ${f}: Int\\?`), `MediaItem.${f}: Int?`);
    assert.equal(contract.typer['MediaItem.ios'].optional[f], 'integer', `kontraktet: MediaItem.ios.${f}`);
  }
  assert.match(contract.typer['MediaItem.ios'].källa, /runtime/, 'källan nämner runtime');
});

test('titelsidan och avsnittslistan använder kärnan (inte duration direkt)', () => {
  assert.match(detail, /RuntimeCore\.movie\(/, 'filmens längd, tid kvar och sluttid');
  assert.match(detail, /RuntimeCore\.show\(/, 'seriens säsonger, avsnitt och avsnittslängd');
  assert.match(detail, /RuntimeCore\.episode\(/, 'avsnittets längd och tid kvar');
  assert.ok(!/formatDuration\(e\.duration\)/.test(detail), 'avsnittsraden går genom kärnan');
  assert.ok(!/formatDuration\(it\.duration\)/.test(detail), 'titelsidan går genom kärnan');
  // Sluttiden efter enhetens 12/24-timmarsval och tidszon, och den följer klockan medan sidan är öppen
  assert.match(detail, /TimelineView\(\.everyMinute\)/);
  assert.match(core, /locale: Locale = \.autoupdatingCurrent/);
  assert.match(core, /timeStyle = \.short/);
});

test('varje text i kärnan har en engelsk översättning', () => {
  const keys = new Set([...strings.matchAll(/^"((?:[^"\\]|\\.)*)"\s*=/gm)].map((m) => m[1]));
  const used = [...core.matchAll(/\btr\("((?:[^"\\]|\\.)*)"\)/g)].map((m) => m[1]);
  assert.ok(used.length >= 6, 'hittar texterna');
  assert.deepEqual(used.filter((k) => !keys.has(k)), [], 'saknas i en.lproj/Localizable.strings');
});
