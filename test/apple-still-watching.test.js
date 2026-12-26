// "Tittar du fortfarande?" i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/NextCore.swift stillWatchingDue,
// Streak och pauseIsActivity, spelaren i Player.swift): har nästa avsnitt startat av sig självt så många gånger i rad som
// kontot valt (autoNext.stillWatching i /playback), eller har ingen rört något på stillWatchingMinutes minuter, visar
// kortet frågan i stället för nästa avsnitt. Förut startade appen nästa avsnitt utan slut. Swift kompileras inte här
// (bara i GitHub Actions på macOS, där Tests/NextCoreTests.swift prövar kärnan), så det här är statiska kontroller –
// utom tabellen webCases i XCTest-filen, som räknas om här mot webbens modul fall för fall.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'NextCore.swift');
const player = read('apps', 'apple', 'Shared', 'Player.swift');
const tests = read('apps', 'apple', 'Tests', 'NextCoreTests.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const web = await import('../web/js/player/autoskip.js');

/** Funktionens kropp (från namnet till nästa func/struct/enum på samma eller lägre indrag) */
function body(src, name) {
  const i = src.indexOf(name);
  assert.ok(i >= 0, `${name} finns`);
  const indent = src.slice(src.lastIndexOf('\n', i) + 1, i).match(/^\s*/)[0];
  const rest = src.slice(i + name.length);
  const re = new RegExp(`\\n${indent}(?:(?:private |fileprivate |static |mutating |@\\w+ )*(?:func|struct|enum|var|let|init)\\b|\\})`);
  const m = re.exec(rest);
  return src.slice(i, m ? i + name.length + m.index : undefined);
}

test('ren kärna: NextCore.swift (bara Foundation) provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/NextCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.match(tests, /final class NextCoreTests: XCTestCase/);
  for (const f of ['testStillWatchingSameAsWeb', 'testStillWatchingDue', 'testStreak', 'testPauseIsActivity', 'testEnd', 'testAutoSkips'])
    assert.match(tests, new RegExp(`func ${f}\\(\\)`), f);
});

test('XCTest-tabellen webCases är webbens svar, fall för fall', () => {
  const counts = JSON.parse(`[${/static let counts = \[([^\]]*)\]/.exec(tests)[1]}]`);
  const agos = JSON.parse(`[${/static let agos: \[Double\?\] = \[([^\]]*)\]/.exec(tests)[1].replace(/\bnil\b/g, 'null')}]`);
  assert.deepEqual(counts, [0, 1, 2, 3, 4]);
  assert.deepEqual(agos, [null, 0, 29, 30, 149, 150, 151, 600]);
  const rows = [...tests.matchAll(/^\s*\(#"(.*)"#, "([01]+)"\),$/gm)].map((m) => [m[1], m[2]]);
  assert.ok(rows.length >= 12, `hittar fallen (${rows.length})`);
  const now = Date.UTC(2026, 10, 30, 22), min = 60e3;
  assert.match(tests, /Date\(timeIntervalSince1970: 1_796_076_000\)/, 'samma klocka');
  assert.equal(now / 1000, 1796076000);
  for (const [json, bits] of rows) {
    let want = '';
    for (const count of counts) for (const ago of agos)
      want += web.stillWatchingDue({ autoNext: JSON.parse(json) }, { count, since: ago == null ? 0 : now - ago * min }, now) ? '1' : '0';
    assert.equal(bits, want, json);
  }
  // Fallen täcker: aldrig, antalet, minuterna, utan minuter (150), minuter 0, text, decimaler, null, fel typ, äldre server
  for (const k of ['"stillWatching":0', '"stillWatching":3}', '"stillWatchingMinutes":0', '"stillWatching":"2"', '2.7', '"stillWatchingMinutes":null', '"stillWatching":true', '"countdown":8,"stillWatching"'])
    assert.ok(rows.some(([j]) => j.includes(k)), `fallet ${k}`);
  assert.ok(rows.some(([j]) => j === 'null') && rows.some(([j]) => j === '{}'), 'utan autoNext och utan fälten');
});

test('regeln som webbens stillWatchingDue: kapas som parseInt, 150 min utan fältet, 0 = av, okänd tid frågar inte', () => {
  const f = body(core, 'static func stillWatchingDue(_ n: AutoNext?, count: Int');
  assert.match(f, /guard let s = n\?\.stillWatching, s\.isFinite else \{ return false \}/);
  assert.match(f, /let k = s\.rounded\(\.towardZero\)\s*guard k > 0 else \{ return false \}/);
  assert.match(f, /if Double\(count\) >= k \{ return true \}/);
  assert.match(f, /var m = Double\(stillMinutes\)\s*if let x = n\?\.stillWatchingMinutes, x\.isFinite \{ m = x\.rounded\(\.towardZero\) \}/);
  assert.match(f, /guard m > 0, let since else \{ return false \}\s*return now\.timeIntervalSince\(since\) >= m \* 60/);
  assert.match(core, /static let stillMinutes = 150\b/);
  assert.equal(web.STILL_MINUTES, 150);
  // Fälten läses som countdown: heltal, decimaltal eller text, fel typ = nil
  const dec = body(core, 'init(from decoder: Decoder) throws');
  assert.match(dec, /stillWatching = Self\.numeric\(c, \.stillWatching\)/);
  assert.match(dec, /stillWatchingMinutes = Self\.numeric\(c, \.stillWatchingMinutes\)/);
  // Slutet: frågan bara när nästa avsnitt annars skulle ha startat av sig självt
  assert.match(body(core, 'static func end('), /guard known, p\.auto else \{ return \.card\(seconds: 0, auto: false\) \}\s*if still \{ return \.still \}/);
  assert.match(body(core, 'static func autoSkips('), /auto && !\(toNext && still\)/);
  // Pausen som Expo-appens pauseIsActivity
  const pause = body(core, 'static func pauseIsActivity(');
  assert.match(pause, /if !ready \|\| ended \{ return false \}/);
  assert.match(pause, /return !\(pos >= duration - 1\.5\)/);
  assert.match(core, /static let selfQuiet = 3\.0/, 'som Expo-appens SELF_SEEK_MS');
});

test('spelaren räknar automatiska starter: nedräkningen, 0 s och eftertexternas hopp', () => {
  assert.match(player, /private var streak = NextCore\.Streak\(\)/, 'en ny spelare (öppnad med ett tryck) börjar om');
  assert.match(body(player, 'func playNext('), /func playNext\(auto: Bool = false\) \{\s*if auto \{ streak\.auto\(\) \} else \{ noteActivity\(\) \}/);
  assert.match(body(player, 'fileprivate func showNext('), /if go \{ self\.playNext\(auto: true\); return \}/, 'nedräkningen');
  assert.match(body(player, 'private func ended()'), /case \.next: playNext\(auto: true\)/, '0 s');
  assert.match(body(player, 'fileprivate func doSkip('), /else if let next = item\?\.nextId \{ streak\.auto\(\); load\(itemId: next/, 'eftertexternas hopp');
  // Knappen Nästa avsnitt under eftertexterna och Spela nu är tryck
  assert.match(body(player, 'func skip()'), /noteActivity\(\)/);
  assert.match(player, /play: \{ ctrl\.playNext\(\) \}/);
});

test('spelaren frågar i stället för nästa avsnitt, och eftertexterna hoppar inte då', () => {
  const ended = body(player, 'private func ended()');
  assert.match(ended, /known: pb != nil, still: stillDue, sleep: SleepCore\.stopsNext\(sleep\)\)/);
  assert.match(ended, /case \.still: showStill\(\)/);
  assert.match(player, /fileprivate var stillDue: Bool \{ NextCore\.stillWatchingDue\(pb\?\.autoNext, streak\) \}/);
  assert.match(body(player, 'private func tick('), /if let p = plan, NextCore\.autoSkips\(auto: p\.auto, toNext: p\.to == nil, still: stillDue \|\| SleepCore\.stopsNext\(sleep\)\) \{ startSkipCountdown\(p\) \}/);
  const still = body(player, 'fileprivate func showStill()');
  assert.match(still, /nextAuto = false\s*stillAsk = true\s*nextIn = 0/, 'kortet utan nedräkning');
  assert.ok(!/warmNext|playNext|load\(/.test(still), 'inget startar eller förvärms av sig självt');
  for (const f of ['func playNext(', 'func cancelNext()']) assert.match(body(player, f), /stillAsk = false/, `${f} tar bort frågan`);
  assert.match(body(player, 'private func resetState()'), /stillAsk = false/);
});

test('räkningen börjar om vid tryck, reglage, fjärrkontroll, paus och spolning – inte vid appens egna', () => {
  // Tryck på skärmen och spelarens reglage, fjärrkontrollens knappar och yta: utan att ta trycken från spelaren
  const make = body(player, 'func makeUIViewController(');
  assert.match(make, /vc\.view\.addGestureRecognizer\(ActivityWatcher\.make \{ \[weak c\] in c\?\.noteActivity\(\) \}\)/);
  const w = player.slice(player.indexOf('final class ActivityWatcher'), player.indexOf('enum SkipKind'));
  assert.match(w, /cancelsTouchesInView = false/);
  assert.match(w, /delaysTouchesBegan = false/);
  assert.match(w, /override func touchesBegan\(_ touches: Set<UITouch>, with event: UIEvent\) \{\s*onTouch\?\(\)\s*state = \.failed/);
  assert.match(w, /override func pressesBegan\(_ presses: Set<UIPress>, with event: UIPressesEvent\) \{\s*onTouch\?\(\)\s*state = \.failed/);
  assert.match(w, /shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer\) -> Bool \{ true \}/);
  assert.match(player, /^import UIKit\.UIGestureRecognizerSubclass$/m);
  // Appens egna knappar
  for (const f of ['func skip()', 'func cancelSkip()', 'func cancelNext()', 'func selectAudio(', 'func selectSubtitle(', 'func seek(to chapter', 'func toggleNight()', 'func toggleDialog()', 'func skipAllPreroll()', 'func retry()'])
    assert.match(body(player, f), /noteActivity\(\)/, `${f} räknas som aktivitet`);
  assert.match(body(player, 'func noteActivity()'), /streak\.activity\(\)/);
  // Paus: avgörs efter en sekund, inte spelarens paus i slutet, vid start, omstart, fel eller stopp
  assert.match(player, /if paused \{ self\?\.pausedNow\(\) \}/);
  const pause = body(player, 'fileprivate func pausedNow()');
  assert.match(pause, /Task\.sleep\(nanoseconds: 1_000_000_000\)/);
  assert.match(pause, /let ready = self\.playbackBegan && self\.prerollTitle == nil && !self\.seekRestarting && self\.error == nil && self\.stopNotice == nil/);
  assert.match(pause, /NextCore\.pauseIsActivity\(ready: ready, ended: self\.atEnd \|\| self\.nextIn != nil, pos: pos, duration: length\)/);
  assert.match(pause, /NextCore\.userAction\(at: at, selfAt: self\.selfAt\)/);
  assert.match(body(player, 'private func ended()'), /atEnd = true/);
  // Spolning: ett hopp i positionen som inte är appens eget
  assert.match(body(player, 'private func tick('), /noteSeek\(t\)/);
  const seek = body(player, 'fileprivate func noteSeek(');
  assert.match(seek, /SeekCore\.seekJump\(prev, now\), NextCore\.userAction\(at: now\.at, selfAt: selfAt\) \{ noteActivity\(\)(; trickJumped\(to: t\))? \}/);
  assert.match(seek, /let ok = playbackBegan && !seekRestarting && !atEnd/);
  // Appens egna spolningar och pauser markeras
  for (const f of ['private func startMain(', 'fileprivate func doSkip(', 'fileprivate func seekRestart(', 'fileprivate func switchStream(', 'fileprivate func stoppedByServer(', 'fileprivate func playedOffline('])
    assert.match(body(player, f), /markSelf\(\)/, `${f} markerar appens egen spolning/paus`);
});

test('kortet: Tittar du fortfarande? med Fortsätt titta (fokus på Apple TV) och Stäng, på engelska som webben', () => {
  const card = body(player, 'struct NextCard: View');
  assert.match(card, /let still: Bool/);
  assert.match(card, /if still \{\s*Text\("Nästa avsnitt startar inte förrän du svarar\."\)/);
  assert.match(card, /Label\(still \? L\("Fortsätt titta"\) : L\("Spela nu"\), systemImage: "play\.fill"\) \}[\s\S]*?\.focused\(\$focusPlay\)/, 'fokus på Fortsätt titta');
  assert.match(card, /Button\(auto \? L\("Avbryt"\) : L\("Stäng"\), action: cancel\)/, 'Stäng (auto = false)');
  assert.match(card, /if still \{ UIAccessibility\.post\(notification: \.announcement, argument: L\("Tittar du fortfarande\?"\)\) \}/, 'VoiceOver');
  // Samma engelska som webben
  const en = (k) => { const m = new RegExp(`^"${k.replace(/[?.]/g, '\\$&')}" = "(.*)";$`, 'm').exec(strings); return m?.[1]; };
  const webEn = fs.readFileSync(path.join(ROOT, 'web', 'i18n', 'en.js'), 'utf8');
  const wen = (k) => new RegExp(`^\\s*"${k.replace(/[?.]/g, '\\$&')}": "(.*)",?$`, 'm').exec(webEn)?.[1];
  for (const k of ['Tittar du fortfarande?', 'Nästa avsnitt startar inte förrän du svarar.', 'Fortsätt titta', 'Stäng']) {
    assert.ok(en(k), `${k} i en.lproj`);
    assert.equal(en(k), wen(k), `${k}: samma engelska som webben`);
  }
});

test('kontraktet: autoNext.stillWatching och stillWatchingMinutes för iOS, och servern skickar dem', () => {
  const a = contract.typer['Playback.ios'].optional.autoNext.optional;
  assert.equal(a.stillWatching, 'number');
  assert.equal(a.stillWatchingMinutes, 'number');
  assert.match(read('server', 'routes', 'playback.js'), /stillWatching: prefs\.stillWatching,\s*stillWatchingMinutes:/);
});
