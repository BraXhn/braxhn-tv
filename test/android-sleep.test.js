// Sovtimern i Android-appens videospelare (apps/automotive: SleepCore.kt, PlayerScreen.kt). Kotlin kompileras inte här
// (bara i GitHub Actions, där SleepCoreTest.kt kör samma fall på JVM). Här: fallen i test/fixtures/sleep-android.json ger samma
// svar som webbspelaren (web/js/player/sleep.js) och Expo-appen (apps/expo/src/sleepcore.ts), statiska kontroller av
// hur spelaren använder timern, och texterna som webben.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleepLeft, sleepFade, SLEEP_FADE, SLEEP_MINUTES } from '../web/js/player/sleep.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const fixture = JSON.parse(read('test', 'fixtures', 'sleep-android.json'));
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/sleepcore.ts');
/** null i fixturen = Infinity (sekunder kvar) eller NaN (position, längd) */
const inf = (x) => (x === null ? Infinity : x);
const nan = (x) => (x === null ? NaN : x);

test('fallen som Android-appen testas mot ger samma svar som webbspelaren', () => {
  assert.equal(fixture.fadeSeconds, SLEEP_FADE);
  assert.deepEqual(fixture.minutes, SLEEP_MINUTES);
  assert.ok(fixture.left.length > 100 && fixture.tick.length > 50);
  for (const k of fixture.left) assert.equal(sleepLeft(k.s, fixture.now, nan(k.pos), nan(k.dur), k.rate), inf(k.left), JSON.stringify(k));
  for (const k of fixture.fade) assert.equal(sleepFade(inf(k.left)), k.fade, JSON.stringify(k));
  // Både minuterna och slutet, pausad och inte, och okänd längd
  const has = (pred) => assert.ok(fixture.tick.some(pred));
  has(k => k.stop && k.s.end); has(k => k.stop && k.s.until); has(k => k.fade > 0 && k.fade < 1); has(k => k.countdown === 60);
  has(k => k.paused && k.fade === 1 && k.left !== null && k.left < SLEEP_FADE); has(k => k.s.end && k.left === null);
});

test('fallen ger samma svar som Expo-appen (sleepTick, sleepSet, sleepCarry, endAction)', { skip }, () => {
  assert.equal(fixture.stopAt, c.SLEEP_STOP_AT);
  for (const k of fixture.tick) {
    const r = c.sleepTick(k.s, { now: k.now, pos: nan(k.pos), dur: k.dur, rate: k.rate, paused: k.paused });
    assert.deepEqual({ ...r, left: Number.isFinite(r.left) ? r.left : null }, { left: k.left, fade: k.fade, stop: k.stop, countdown: k.countdown, label: k.label }, JSON.stringify(k));
  }
  for (const k of fixture.set) assert.deepEqual(c.sleepSet(k.v, fixture.now), k.out);
  for (const k of fixture.carry) assert.deepEqual(c.sleepCarry(k.s, fixture.now), k.out);
  for (const k of fixture.end) assert.equal(c.endAction(k.s, k.np, k.still), k.action, JSON.stringify(k));
  assert.ok(fixture.end.some(k => k.action === 'sleep') && fixture.end.some(k => k.action === 'still'));
});

test('Android-appen: regeln i SleepCore, spelaren använder den', () => {
  const core = read(...KT, 'SleepCore.kt');
  const skipCore = read(...KT, 'SkipCore.kt');
  const player = read(...KT, 'PlayerScreen.kt');
  const music = read(...KT, 'MusicService.kt');
  assert.match(core, /const val FADE = 10\.0/);
  assert.match(core, /val MINUTES = listOf\(15, 30, 45, 60\)/);
  assert.match(core, /const val STOP_AT = 0\.3/);
  assert.match(skipCore, /enum class EndAction \{ CLOSE, PLAY_NEXT, CARD, STILL, SLEEP \}/);
  // Timern följer med till nästa avsnitt: inte nyckel req, och carry när nästa avsnitt laddas
  assert.match(player, /var sleep by remember \{ mutableStateOf\(SleepCore\.OFF\) \}/);
  assert.match(player, /sleep = SleepCore\.carry\(sleep, System\.currentTimeMillis\(\)\)/);
  // Slutet: sovtimern före "Tittar du fortfarande?" och nästa avsnitt
  assert.match(player, /val end = SleepCore\.atEnd\(sleep, SkipCore\.next\(/);
  assert.match(player, /SkipCore\.EndAction\.SLEEP -> \{ sleep = SleepCore\.OFF;/);
  // Eftertexterna räknar inte ner (och förvärmer inte) när timern väntar på slutet
  assert.match(player, /np\.kind == SkipCore\.Kind\.CREDITS && SleepCore\.stopsNext\(sleep\)/);
  assert.match(player, /!SleepCore\.stopsNext\(sleep\)\) warmNext\(\)/);
  // Mätningen: SleepCore.tick, pausen direkt i ExoPlayer (inte SeekingPlayer: räknas inte som aktivitet), kortets
  // nedräkning stannar
  const tick = player.slice(player.indexOf('LaunchedEffect(sleep)'), player.indexOf('fun chooseSleep'));
  assert.match(tick, /SleepCore\.tick\(s, System\.currentTimeMillis\(\)/);
  assert.match(tick, /if \(was\) player\.pause\(\)/);
  assert.match(tick, /if \(counting\) endAuto = false/);
  assert.match(tick, /skipCd = null/);
  assert.doesNotMatch(tick, /StillWatch\.activity\(\)|viewPlayer/);
  assert.match(player, /items\(SleepCore\.MINUTES\)/);
  assert.match(player, /chooseSleep\(SleepCore\.END\)/);
  // Musikens sovtimer använder samma nedtoning
  assert.match(music, /setFade\(SleepCore\.fade\(left\)\.toFloat\(\)\)/);
  assert.match(music, /left <= SleepCore\.STOP_AT/);
});

test('Android-appen: sovtimerns texter som webben (web/i18n/en.js)', () => {
  const self = {};
  new Function('self', read('web', 'i18n', 'en.js'))(self);
  const en = self.BX_I18N;
  const str = (f, name) => {
    const m = new RegExp(`<string name="${name}">([^<]*)</string>`).exec(read('apps', 'automotive', 'app', 'src', 'main', 'res', f, 'strings.xml'));
    assert.ok(m, `${f}: ${name}`);
    return m[1].replace(/\\'/g, "'");
  };
  // Androids %1$d/%1$s i stället för webbens {v}/{m}/{what}
  const rows = [
    ['sleep_timer', 'Sovtimer'],
    ['player_sleep_minutes_left', 'Sovtimer, {v} minuter kvar', 'v'],
    ['player_sleep_at_end', 'Sovtimer, pausar vid slutet'],
    ['player_sleep_label_min', '{v} min', 'v'],
    ['player_sleep_label_end', 'slut'],
    ['player_sleep_info', 'Ljudet tonas ner och {what} pausas – Fortsätt titta börjar där.', 'what'],
    ['player_sleep_minutes', '{m} minuter', 'm'],
    ['player_sleep_when_end', 'När {what} tar slut', 'what'],
    ['player_sleep_turn_off', 'Stäng av sovtimern'],
    ['player_sleep_episode', 'avsnittet'],
    ['player_sleep_movie', 'filmen'],
    ['player_sleep_pauses_in', 'Pausar om {v} minuter', 'v'],
    ['player_sleep_pauses_at_end', 'Pausar när {what} tar slut', 'what'],
    ['player_sleep_off', 'Sovtimern är avstängd'],
    ['player_sleep_countdown', 'Sovtimern pausar om {v} s', 'v'],
    ['player_sleep_paused', 'Sovtimern pausade uppspelningen'],
  ];
  for (const [name, sv, ph] of rows) {
    const to = (s) => (ph ? s.replace(`{${ph}}`, ph === 'what' ? '%1$s' : '%1$d') : s);
    assert.ok(en[sv], `en.js: ${sv}`);
    assert.equal(str('values-sv', name), to(sv), name);
    assert.equal(str('values', name), to(en[sv]), name);
  }
});
