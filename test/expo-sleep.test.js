// Sovtimern i Expo-appens videospelare (apps/expo/src/sleepcore.ts, spelaren i screens/Player.tsx): samma regler som
// webbspelaren (web/js/player/sleep.js, test/playprefs.test.js) – sleepLeft och sleepFade jämförs fall för fall – och
// hur timern samspelar med nästa avsnitt och "Tittar du fortfarande?". Telefonens spelare (expo-video), volymen och
// trycken provas inte här. Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/sleepcore.ts');
const sk = skip ? null : await import('../apps/expo/src/skipcore.ts');
const web = skip ? null : await import('../web/js/player/sleep.js').catch(() => null);

const now = Date.UTC(2026, 11, 1, 21, 0), min = 60e3;

test('samma val och nedtoning som webben', { skip }, () => {
  assert.deepEqual(c.SLEEP_MINUTES, [15, 30, 45, 60]);
  assert.equal(c.SLEEP_FADE, 10);
  if (web) { assert.deepEqual(c.SLEEP_MINUTES, web.SLEEP_MINUTES); assert.equal(c.SLEEP_FADE, web.SLEEP_FADE); }
});

test('sleepLeft och sleepFade: samma svar som webbspelaren', { skip: skip || (!web && 'webbens sleep.js gick inte att läsa i Node') }, () => {
  const states = [{}, { until: 0 }, { until: now + 61e3 }, { until: now - 5e3 }, { end: true }, { end: true, until: now + 1e3 }];
  for (const s of states) for (const pos of [0, 10, 1300, 1319.8, 1330, NaN]) for (const dur of [0, 1320, NaN]) for (const rate of [1, 2, 0, -1]) {
    assert.equal(c.sleepLeft(s, now, pos, dur, rate), web.sleepLeft(s, now, pos, dur, rate), JSON.stringify({ s, pos, dur, rate }));
  }
  for (const l of [-1, 0, 0.3, 5, 9.99, 10, 60, Infinity]) assert.equal(c.sleepFade(l), web.sleepFade(l), String(l));
});

test('sleepLeft: minuter efter klockan, slutet efter filmens tid och hastighet', { skip }, () => {
  assert.equal(c.sleepLeft({ until: 61000 }, 1000, 50, 100), 60);
  assert.equal(c.sleepLeft({}, 1000, 50, 100), Infinity, 'ingen timer');
  assert.equal(c.sleepLeft({ end: true }, 0, 1300, 1320), 20);
  assert.equal(c.sleepLeft({ end: true }, 0, 1300, 1320, 2), 10, 'dubbel hastighet');
  assert.equal(c.sleepLeft({ end: true }, 0, 1330, 1320), 0);
  assert.equal(c.sleepLeft({ end: true }, 0, 10, 0), Infinity, 'längden okänd än');
});

test('sleepSet och sleepCarry: valen, av, och vad som följer med till nästa avsnitt', { skip }, () => {
  assert.deepEqual(c.sleepSet(30, now), { until: now + 30 * min, end: false });
  assert.deepEqual(c.sleepSet('end', now), { until: 0, end: true });
  assert.deepEqual(c.sleepSet(0, now), { until: 0, end: false });
  assert.equal(c.sleepOn(c.sleepSet(0, now)), false);
  assert.equal(c.sleepOn(c.sleepSet(15, now)), true);
  assert.equal(c.sleepOn(null), false);
  assert.deepEqual(c.sleepCarry({ until: now + 5 * min, end: false }, now), { until: now + 5 * min, end: false }, 'minuterna fortsätter räkna');
  assert.deepEqual(c.sleepCarry({ until: now - 1, end: false }, now), { until: 0, end: false }, 'redan ute: följer inte med');
  assert.deepEqual(c.sleepCarry({ until: 0, end: true }, now), { until: 0, end: true });
  assert.deepEqual(c.sleepCarry(null, now), { until: 0, end: false });
});

test('sleepTick: nedtoning de sista tio sekunderna, nedräkning sista minuten, paus vid slutet', { skip }, () => {
  const s = c.sleepSet(15, now);
  const at = (secsLeft, paused = false) => c.sleepTick(s, { now: s.until - secsLeft * 1000, pos: 100, dur: 1300, paused });
  assert.deepEqual(at(15 * 60), { left: 900, fade: 1, stop: false, countdown: null, label: 15 });
  assert.equal(at(14 * 60 + 1).label, 15, 'avrundas uppåt');
  assert.equal(at(61).countdown, null);
  assert.equal(at(60).countdown, 60, 'sista minuten');
  assert.equal(at(30).label, 1, 'minst 1 min på knappen');
  assert.equal(at(10).fade, 1);
  assert.equal(at(5).fade, 0.5);
  assert.equal(at(5, true).fade, 1, 'pausad: nedtoningen väntar');
  assert.equal(at(0.31).stop, false);
  assert.equal(at(0.3).stop, true);
  assert.equal(at(-20, true).stop, true, 'minuterna gick ut medan den var pausad: timern stängs av');
  assert.deepEqual(c.sleepTick(c.SLEEP_OFF, { now, pos: 1, dur: 2, paused: false }), { left: Infinity, fade: 1, stop: false, countdown: null, label: null });
  // När avsnittet tar slut: efter filmens tid
  const e = c.sleepSet('end', now);
  assert.equal(c.sleepTick(e, { now, pos: 1200, dur: 1320, paused: false }).label, 'end');
  assert.equal(c.sleepTick(e, { now, pos: 1200, dur: 1320, paused: false }).countdown, null);
  assert.equal(c.sleepTick(e, { now, pos: 1270, dur: 1320, paused: false }).countdown, 50);
  assert.equal(c.sleepTick(e, { now, pos: 1315, dur: 1320, paused: false }).fade, 0.5);
  assert.equal(c.sleepTick(e, { now, pos: 1319.7, dur: 1320, paused: false }).stop, true);
  assert.deepEqual(c.sleepTick(e, { now, pos: 50, dur: 0, paused: false }), { left: Infinity, fade: 1, stop: false, countdown: null, label: 'end' }, 'längden okänd: väntar');
});

test('endAction: sovtimern stoppar nästa avsnitt före "Tittar du fortfarande?"', { skip }, () => {
  const end = c.sleepSet('end', now), mins = c.sleepSet(30, now), off = c.SLEEP_OFF;
  const pb = (n) => ({ autoNext: { enabled: true, countdown: 8, stillWatching: n, stillWatchingMinutes: 150 } });
  const np = sk.nextPlan(pb(3), true), zero = { auto: true, seconds: 0 };
  // Sovtimern "när avsnittet tar slut": alltid stopp, även när frågan också skulle komma eller nästa avsnitt saknas
  assert.equal(c.endAction(end, np, false), 'sleep');
  assert.equal(c.endAction(end, np, sk.stillWatchingDue(pb(3), { count: 3, since: now }, now)), 'sleep', 'ingen fråga ovanpå');
  assert.equal(c.endAction(end, zero, false), 'sleep', 'inte direkt till nästa');
  assert.equal(c.endAction(end, null, false), 'sleep', 'filmen: spelaren stannar i stället för att stängas');
  // Minuttimer eller ingen timer: som förut
  for (const s of [mins, off, null]) {
    assert.equal(c.endAction(s, null, false), 'back');
    assert.equal(c.endAction(s, np, true), 'still');
    assert.equal(c.endAction(s, np, false), 'card');
    assert.equal(c.endAction(s, zero, false), 'next');
    assert.equal(c.endAction(s, { auto: false, seconds: 8 }, true), 'card', 'utan automatik: ingen fråga');
  }
  assert.equal(c.sleepStopsNext(end), true);
  assert.equal(c.sleepStopsNext(mins), false);
});

test('Player.tsx använder sovtimern', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'apps', 'expo', 'src', 'screens', 'Player.tsx'), 'utf8');
  for (const name of ['sleepTick', 'endAction', 'sleepCarry', 'sleepStopsNext', 'SLEEP_MINUTES']) assert.match(src, new RegExp(`\\b${name}\\b`), name);
});
