// Sovtimern i Windows-appens inbyggda spelare (mpv): regeln i apps/windows/BraXhnTV/Logik/SleepCore.cs, spelaren i
// MainForm.Spelare.cs. C# kompileras inte här (bara i GitHub Actions, windows.yml, där xUnit-testet SleepCoreTest.cs kör
// alla fall i test/fixtures/sleep.json). Här: konstanterna är webbens (web/js/player/sleep.js) och statiska kontroller av
// att spelaren använder regeln – nedräkning sista minuten, nedtoning sista 10 s, paus 0,3 s före slutet, timern följer
// med till nästa avsnitt och nästa avsnitt startar inte när timern gått ut. Före ändringen pausade appen tvärt.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SLEEP_FADE, SLEEP_MINUTES } from '../web/js/player/sleep.js';

const ROOT = path.join(import.meta.dirname, '..');
const W = path.join(ROOT, 'apps', 'windows');
const read = (...p) => (fs.existsSync(path.join(W, ...p)) ? fs.readFileSync(path.join(W, ...p), 'utf8') : '');
const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'sleep.json'), 'utf8'));

/** Metodens kropp i C#: från namnet till klamrarna är i balans igen */
function method(src, sig) {
  const i = src.indexOf(sig);
  assert.ok(i >= 0, `${sig} finns`);
  let d = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') d++;
    else if (src[k] === '}' && --d === 0) return src.slice(i, k + 1);
  }
  return src.slice(i);
}

test('Windows: regeln i Logik/SleepCore.cs med webbens konstanter', () => {
  const core = read('BraXhnTV', 'Logik', 'SleepCore.cs');
  assert.ok(core, 'Logik/SleepCore.cs finns');
  assert.match(core, new RegExp(`public const double Fade = ${SLEEP_FADE};`));
  assert.match(core, new RegExp(`public static readonly int\\[\\] Minutes = \\[${SLEEP_MINUTES.join(', ')}\\];`));
  assert.match(core, new RegExp(`public const double StopAt = ${fx.stopAt};`));
  assert.match(core, /public const double CountdownFrom = 60;/);
  assert.match(core, /public static Tick Step\(State s, double now, double pos, double dur, double rate, bool paused\)/);
  // Spelarens menyval: av, minuterna och "när avsnittet tar slut" – samma minuter som webben (inte 90 som förut)
  assert.match(read('BraXhnTV', 'Logik', 'PlayerUi.cs'), /SleepMinutes = \[0, \.\.SleepCore\.Minutes, SleepCore\.EndChoice\]/);
});

test('Windows: xUnit-testet läser test/fixtures/sleep.json', () => {
  const t = read('BraXhnTV.Tests', 'SleepCoreTest.cs');
  assert.ok(t, 'BraXhnTV.Tests/SleepCoreTest.cs finns');
  assert.match(t, /"test", "fixtures", "sleep\.json"/);
  for (const k of ['left', 'fade', 'set', 'carry', 'tick', 'end']) assert.match(t, new RegExp(`Cases\\(f, "${k}"\\)`), k);
});

test('Windows: spelaren tonar ner, räknar ner och pausar 0,3 s före slutet', () => {
  const sp = read('BraXhnTV', 'MainForm.Spelare.cs');
  const tick = method(sp, 'void SleepTick(MpvPlayer p)');
  assert.match(tick, /SleepCore\.Step\(sleep, SleepCore\.Now\(\)/);
  // Nedtoningen: mpv:s volym och ljusstyrka, värdena före den återställs
  assert.match(tick, /p\.Set\("volume", /);
  assert.match(tick, /p\.Set\("brightness", /);
  assert.match(method(sp, 'void SleepRestore(MpvPlayer p)'), /p\.SetVolume\(v\)/);
  // Nedräkningen sista minuten i spelarraden (och mpv:s text när raderna är dolda)
  assert.match(tick, /Sovtimern pausar om \{cd\} s/);
  assert.match(tick, /The sleep timer pauses in \{cd\} s/);
  assert.match(tick, /chrome\.SleepLabel = /);
  // Pausen, och kortets nedräkning stoppas
  assert.match(tick, /if \(k\.Stop\)/);
  assert.match(tick, /if \(was\) p\.TogglePause\(\)/);
  assert.match(tick, /if \(counting\) sleepHeld = true/);
  assert.match(tick, /Sovtimern pausade uppspelningen/);
  // Det gamla: tvär paus på klockslaget
  assert.doesNotMatch(sp, /DateTime\? sleepAt/);
  assert.match(method(sp, 'void BarTick()'), /SleepTick\(p\)/);
});

test('Windows: timern följer med till nästa avsnitt, och nästa avsnitt startar inte när den gått ut', () => {
  const sp = read('BraXhnTV', 'MainForm.Spelare.cs');
  const dispose = method(sp, 'void DisposePlayer(bool keepPanel)');
  assert.match(dispose, /sleep = keepPanel \? SleepCore\.Carry\(sleep, SleepCore\.Now\(\)\) : SleepCore\.Off/);
  // Volymen som sparas är den före nedtoningen
  assert.match(dispose, /cfg\.Volume = sleepVolume \?\? p\.Volume/);
  assert.doesNotMatch(method(sp, 'void EnsureBar(PlayRequest req)'), /sleep = /, 'en ny titel stänger inte av timern');
  const skip = method(sp, 'void SkipAndNext(MpvPlayer p)');
  assert.match(skip, /prefs\.AutoNext && !SleepCore\.StopsNext\(sleep\) && !sleepHeld/);
  assert.match(sp, /if \(SleepCore\.StopsNext\(sleep\)\) \{ sleep = SleepCore\.Off;/);
  assert.match(sp, /if \(sleepHeld && req\.NextId != null\)/);
});
