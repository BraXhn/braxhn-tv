// Sovtimern i iPhone-, iPad- och Apple TV-appens videospelare (apps/apple/Shared/SleepCore.swift, spelaren i
// Player.swift). Swift kompileras inte här (bara i GitHub Actions på macOS, där Tests/SleepCoreTests.swift kör alla fall i
// test/fixtures/sleep.json). Här: fixturen ger samma svar som webbspelaren (web/js/player/sleep.js: sleepLeft,
// sleepFade) och Expo-appen (apps/expo/src/sleepcore.ts: sleepSet, sleepCarry, sleepTick, endAction), och statiska
// kontroller av hur spelaren använder timern. Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'SleepCore.swift');
const next = read('apps', 'apple', 'Shared', 'NextCore.swift');
const player = read('apps', 'apple', 'Shared', 'Player.swift');
const tests = read('apps', 'apple', 'Tests', 'SleepCoreTests.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const fx = JSON.parse(read('test', 'fixtures', 'sleep.json'));
const web = await import('../web/js/player/sleep.js');
const noTs = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const expo = noTs ? null : await import('../apps/expo/src/sleepcore.ts');

/** null i fixturen: Infinity för left, NaN för pos och dur */
const inf = (x) => (x == null ? Infinity : x);
const nan = (x) => (x == null ? NaN : x);
const num = (x) => (Number.isFinite(x) ? x : null);

/** Funktionens kropp (från namnet till nästa func/struct/enum/var på samma eller lägre indrag) */
function body(src, name) {
  const i = src.indexOf(name);
  assert.ok(i >= 0, `${name} finns`);
  const indent = src.slice(src.lastIndexOf('\n', i) + 1, i).match(/^\s*/)[0];
  const rest = src.slice(i + name.length);
  const re = new RegExp(`\\n${indent}(?:(?:private |fileprivate |static |mutating |@\\w+ )*(?:func|struct|enum|var|let|init)\\b|\\})`);
  const m = re.exec(rest);
  return src.slice(i, m ? i + name.length + m.index : undefined);
}

test('fixturen: left och fade är webbspelarens svar, fall för fall', () => {
  assert.equal(fx.now, Date.UTC(2026, 11, 1, 21, 0));
  assert.equal(fx.fadeSeconds, web.SLEEP_FADE);
  assert.deepEqual(fx.minutes, web.SLEEP_MINUTES);
  assert.ok(fx.left.length >= 400, `${fx.left.length} fall`);
  for (const c of fx.left) assert.equal(c.left, num(web.sleepLeft(c.s, fx.now, nan(c.pos), nan(c.dur), c.rate)), JSON.stringify(c));
  for (const c of fx.fade) assert.equal(c.fade, web.sleepFade(inf(c.left)), JSON.stringify(c));
  // Fallen täcker: okänd längd, NaN, hastighet 0 och negativ, utgången minuttimer, end med until
  for (const pred of [(c) => c.dur === 0 && c.s.end, (c) => c.pos === null, (c) => c.rate === 0, (c) => c.rate < 0, (c) => c.s.until && c.s.until < fx.now, (c) => c.s.end && c.s.until])
    assert.ok(fx.left.some(pred), String(pred));
});

test('fixturen: set, carry, tick och slutet är Expo-appens svar', { skip: noTs }, () => {
  assert.equal(fx.stopAt, expo.SLEEP_STOP_AT);
  for (const c of fx.set) assert.deepEqual(c.s, expo.sleepSet(c.v, fx.now), JSON.stringify(c));
  for (const c of fx.carry) assert.deepEqual(c.out, expo.sleepCarry(c.s, fx.now), JSON.stringify(c));
  assert.ok(fx.tick.length > 150);
  for (const c of fx.tick) {
    const k = expo.sleepTick(c.s, { now: c.now, pos: nan(c.pos), dur: nan(c.dur), rate: c.rate, paused: c.paused });
    assert.deepEqual(c.out, { left: num(k.left), fade: k.fade, stop: k.stop, countdown: k.countdown, label: k.label }, JSON.stringify(c));
  }
  for (const c of fx.end) assert.equal(c.action, expo.endAction(c.s, c.np, c.still), JSON.stringify(c));
  // Gränserna finns med: 0,3 s, sista minuten, tio sekunder, pausad, okänd längd, utgången timer
  const has = (pred, what) => assert.ok(fx.tick.some(pred), what);
  has((c) => c.out.stop && c.out.left === 0.3, 'pausen vid 0,3 s');
  has((c) => !c.out.stop && c.out.left === 0.31, 'inte vid 0,31 s');
  has((c) => c.out.countdown === 60, 'nedräkningen från 60 s');
  has((c) => c.out.left === 61 && c.out.countdown === null, 'inte vid 61 s');
  has((c) => c.paused && c.out.left < 10 && c.out.fade === 1, 'pausad: nedtoningen väntar');
  has((c) => c.out.label === 'end' && c.out.left === null, 'längden okänd');
  has((c) => c.out.label === null, 'av');
  for (const a of ['sleep', 'back', 'still', 'next', 'card']) assert.ok(fx.end.some((c) => c.action === a), a);
});

test('ren kärna: SleepCore.swift (bara Foundation) provas i CoreTests mot fixturen', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/SleepCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.match(coreTests, /- path: Shared\/NextCore\.swift/, 'NextCore.end med sovtimern');
  assert.match(tests, /final class SleepCoreTests: XCTestCase/);
  for (const f of ['testFixturenSammaKonstanterSomWebben', 'testLeftOchFadeSomWebben', 'testSetOchCarrySomExpo', 'testTickSomExpo', 'testSlutetSomExpo', 'testTick', 'testCarryOchSlutet'])
    assert.match(tests, new RegExp(`func ${f}\\(\\) (?:throws )?\\{`), f);
  assert.match(tests, /appendingPathComponent\("test\/fixtures\/sleep\.json"\)/);
  for (const k of ['left', 'fade', 'set', 'carry', 'tick', 'end']) assert.match(tests, new RegExp(`cases\\(f, "${k}"\\)`), k);
  assert.match(tests, /private let now = 1_796_158_800_000\.0/);
  assert.equal(fx.now, 1_796_158_800_000);
});

test('kärnan: samma formler som webben och Expo-appen', () => {
  assert.match(core, /static let fade = 10\.0/);
  assert.match(core, /static let minutes = \[15, 30, 45, 60\]/);
  assert.match(core, /static let stopAt = 0\.3/);
  assert.match(body(core, 'static func left('), /if s\.end \{ return dur > 0 && pos\.isFinite \? max\(0, \(dur - pos\) \/ \(rate > 0 \? rate : 1\)\) : \.infinity \}\s*return s\.until != 0 \? \(s\.until - now\) \/ 1000 : \.infinity/);
  assert.match(body(core, 'static func fadeLevel('), /left < fade \? max\(0, left \/ fade\) : 1/);
  const tick = body(core, 'static func tick(');
  assert.match(tick, /fade: paused \? 1 : fadeLevel\(l\)/);
  assert.match(tick, /stop: l <= stopAt/);
  assert.match(tick, /countdown: known && l <= countdownFrom \? Int\(max\(0, l\.rounded\(\.up\)\)\) : nil/);
  assert.match(tick, /label: s\.end \? \.end : \.minutes\(max\(1, Int\(\(\(known \? l : 0\) \/ 60\)\.rounded\(\.up\)\)\)\)/);
  assert.match(body(core, 'static func carry('), /if s\.end \{ return State\(until: 0, end: true\) \}\s*return s\.until > now \? State\(until: s\.until, end: false\) : off/);
  // Slutet: sovtimern före allt annat (som Expo-appens endAction)
  assert.match(body(next, 'static func end('), /sleep: Bool = false\) -> End \{\s*if sleep \{ return \.sleep \}/);
});

test('spelaren: mätningen, nedtoningen, pausen och timern som följer med', () => {
  const step = body(player, 'private func sleepStep()');
  assert.match(step, /SleepCore\.tick\(sleep, now: SleepCore\.now\(\), pos: t, dur: dur, rate: Double\(player\.rate\), paused: player\.rate == 0\)/);
  assert.match(step, /let dur = prerollTitle != nil \? 0 :/, 'trailers i bio-läget räknas inte som filmen');
  assert.match(step, /if sleepBase == nil \{ sleepBase = player\.volume \}\s*player\.volume = max\(0, min\(1, \(sleepBase \?\? 1\) \* Float\(k\.fade\)\)\)/);
  assert.match(step, /if k\.stop \{ sleepExpired\(\); return \}/);
  assert.match(body(player, 'private func applySleep('), /Task\.sleep\(nanoseconds: 250_000_000\)/, 'var 0,25 s, också när filmen är pausad');
  // Pausen: appens egen (räknas inte som aktivitet), positionen sparas, nedräkningen till nästa avsnitt stoppas
  const exp = body(player, 'private func sleepExpired()');
  assert.match(exp, /if was \{\s*markSelf\(\)\s*player\.pause\(\)\s*saveSleepPosition\(\)\s*\}/);
  assert.match(exp, /stopSkipCountdown\(\)/);
  assert.match(exp, /if counting \{\s*nextTask\?\.cancel\(\)\s*nextTask = nil\s*nextAuto = false\s*\}/);
  assert.match(exp, /sleepStopped\(note: was \|\| counting\)/);
  assert.ok(!/noteActivity/.test(exp), 'timerns paus nollställer inte räkningen till "Tittar du fortfarande?"');
  assert.match(body(player, 'private func saveSleepPosition()'), /model\.reportProgress\(id: id, position: t, duration: duration\)/);
  assert.match(body(player, 'fileprivate func sleepStopped('), /restoreSleepVolume\(\)\s*applySleep\(SleepCore\.off\)/);
  // Följer med till nästa avsnitt: varje ny titel i samma spelare
  assert.match(body(player, 'private func start(itemId:'), /AudioFocus\.willPlay\(\.video\)\s*\/\/.*\s*carrySleep\(\)/);
  assert.match(body(player, 'fileprivate func carrySleep()'), /SleepCore\.carry\(sleep, now: SleepCore\.now\(\)\)/);
  // Valet är ett tryck; "när … tar slut" stoppar eftertexternas nedräkning till nästa avsnitt
  const set = body(player, 'func setSleep(');
  assert.match(set, /noteActivity\(\)/);
  assert.match(set, /if SleepCore\.stopsNext\(sleep\), skipTitle == SkipKind\.next, skipNotice != nil \{ stopSkipCountdown\(\) \}/);
  const close = body(player, 'func close()');
  assert.match(close, /sleepTask\?\.cancel\(\)/);
});

test('spelaren: "när avsnittet tar slut" stoppar före nästa avsnitt och "Tittar du fortfarande?"', () => {
  const ended = body(player, 'private func ended()');
  assert.match(ended, /still: stillDue, sleep: SleepCore\.stopsNext\(sleep\)\) \{\s*case \.sleep: sleepStopped\(note: true\)/);
  const tick = body(player, 'private func tick(');
  assert.match(tick, /still: stillDue \|\| SleepCore\.stopsNext\(sleep\)\) \{ startSkipCountdown\(p\) \}/, 'eftertexterna hoppar inte till nästa');
  assert.match(tick, /warmsNext\(skip: skip, nextKind: SkipKind\.next\), !SleepCore\.stopsNext\(sleep\) \{ warmNext\(\) \}/, 'nästa avsnitt förvärms inte');
});

test('vyerna: månen på iPhone/iPad, menyraden på Apple TV, mörkare bild och nedräkningen', () => {
  const content = body(player, 'struct PlayerContent: View');
  // iPhone/iPad: månen i reglagen (PlayerControls.swift)
  const controls = read('apps', 'apple', 'Shared', 'PlayerControls.swift');
  assert.match(controls, /Menu \{ SleepChoices\(ctrl: ctrl\) \} label:/);
  assert.match(controls, /\.accessibilityLabel\(ctrl\.sleepTitle\)/);
  assert.match(content, /if ctrl\.sleepDim > 0 \{\s*Color\.black\.opacity\(ctrl\.sleepDim\)\.ignoresSafeArea\(\)\.allowsHitTesting\(false\)/);
  assert.match(content, /if let text = sleepText, ctrl\.error == nil, ctrl\.stopNotice == nil/);
  assert.match(player, /if let n = ctrl\.sleepCountdown \{ return String\(format: L\("Sovtimern pausar om %d s"\), n\) \}/);
  const choices = body(player, 'struct SleepChoices: View');
  assert.match(choices, /ForEach\(SleepCore\.minutes, id: \\\.self\)/);
  assert.match(choices, /ctrl\.setSleep\(\.end\)/);
  assert.match(choices, /if SleepCore\.on\(ctrl\.sleep\) \{\s*Button\(L\("Stäng av sovtimern"\), role: \.destructive\)/);
  const vc = body(player, 'func updateUIViewController(');
  assert.match(vc, /menus\.append\(UIMenu\(title: ctrl\.sleepTitle/);
  assert.match(vc, /ctrl\.setSleep\(\.minutes\(m\)\)/);
  assert.match(vc, /state: SleepCore\.stopsNext\(ctrl\.sleep\) \? \.on : \.off\) \{ _ in ctrl\.setSleep\(\.end\) \}/);
});

test('texterna: samma engelska som webben', () => {
  const en = (k) => { const m = new RegExp(`^"${k.replace(/[?.%]/g, '\\$&')}" = "(.*)";$`, 'm').exec(strings); return m?.[1]; };
  const webEn = read('web', 'i18n', 'en.js');
  const wen = (k) => new RegExp(`^\\s*"${k.replace(/[?.{}]/g, '\\$&')}": "(.*)",?$`, 'm').exec(webEn)?.[1];
  /** Webbens mall med {x} ifyllt, som t() */
  const fill = (k, v) => wen(k)?.replace(/\{(\w+)\}/g, (_, n) => v[n]);
  const ep = wen('avsnittet'), film = wen('filmen');
  const want = {
    'Sovtimer': wen('Sovtimer'),
    'slut': wen('slut'),
    'Stäng av sovtimern': wen('Stäng av sovtimern'),
    'Sovtimern är avstängd': wen('Sovtimern är avstängd'),
    'Sovtimern pausade uppspelningen': wen('Sovtimern pausade uppspelningen'),
    'Sovtimer, pausar vid slutet': wen('Sovtimer, pausar vid slutet'),
    '%d minuter': fill('{m} minuter', { m: '%d' }),
    '%d min': fill('{v} min', { v: '%d' }),
    'Pausar om %d minuter': fill('Pausar om {v} minuter', { v: '%d' }),
    'Sovtimer, %d minuter kvar': fill('Sovtimer, {v} minuter kvar', { v: '%d' }),
    'Sovtimern pausar om %d s': fill('Sovtimern pausar om {v} s', { v: '%d' }),
    'När avsnittet tar slut': fill('När {what} tar slut', { what: ep }),
    'När filmen tar slut': fill('När {what} tar slut', { what: film }),
    'Pausar när avsnittet tar slut': fill('Pausar när {what} tar slut', { what: ep }),
    'Pausar när filmen tar slut': fill('Pausar när {what} tar slut', { what: film }),
  };
  for (const [k, v] of Object.entries(want)) {
    assert.ok(v, `${k}: finns i webben`);
    assert.equal(en(k), v, `${k}: samma engelska som webben`);
    assert.ok(player.includes(`L("${k}")`), `${k} används i Player.swift`);
  }
});
