// Videospelarens sovtimer (web/js/player/sleep.js) och kortet i slutet som räknar ner till nästa avsnitt
// (web/js/player/video.js onEnded): går en minuttimer ut medan kortet räknar ner (avsnittet är slut, videon står
// stilla) ska nedräkningen stoppas så att nästa avsnitt inte startar – förut stängdes bara timern av tyst och nästa
// avsnitt startade utan timer. Som Expo-appens endAction/sleepStopsNext (apps/expo/src/sleepcore.ts).
// Webbläsarmodul: minimal attrapp av document/window som i test/ui-components.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const toasts = [];
const toastEl = { contains: () => false, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, append() {}, replaceChildren() {}, set textContent(x) { toasts.push(x); }, set innerHTML(x) { toasts.push(x); }, style: {} };
const fake = new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : k === 'then' ? undefined : fake,
  set: () => true, apply: () => fake, construct: () => fake
});
globalThis.document ??= { querySelector: (s) => s === '#toast' ? toastEl : null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, createElement: () => ({ set textContent(x) { toasts.push(x); } }), documentElement: fake, head: fake, body: fake, activeElement: null };
globalThis.window ??= { addEventListener() {}, isSecureContext: false };
globalThis.location ??= { hash: '', origin: 'http://test', href: 'http://test/' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const SL = await import('../web/js/player/sleep.js');

const cur = { el: { querySelector: () => null, querySelectorAll: () => [] }, it: { kind: 'episode', duration: 2640 } };
// Timern ser efter var 250:e ms
const tick = () => new Promise(r => setTimeout(r, 400));
const video = (paused) => ({ paused, isConnected: true, currentTime: 2640, duration: 2640, playbackRate: 1, volume: 1, style: {}, pause() { this.paused = true; } });

test('minuttimern går ut medan kortet räknar ner till nästa avsnitt: nedräkningen stoppas', async () => {
  const stops = [];
  const v = video(true); // avsnittet är slut: videon står stilla, kortet räknar ner
  SL.attachSleep(cur, v, null, (c) => { stops.push(c); return true; });
  SL.setSleep(15);
  SL.SL.until = Date.now() - 1; // tiden har gått ut
  toasts.length = 0;
  await tick();
  assert.equal(stops.length, 1, 'spelaren ombeds stoppa nedräkningen till nästa avsnitt');
  assert.equal(stops[0], cur);
  assert.equal(SL.sleepOn(), false, 'timern är av');
  assert.ok(toasts.some(x => /Sovtimern pausade/.test(x)), 'meddelandet visas: ' + toasts.join(' | '));
  SL.sleepClosed();
});

test('minuttimern går ut medan avsnittet spelar: pausar, och ingen nedräkning att stoppa', async () => {
  const v = video(false);
  let asked = 0;
  SL.attachSleep(cur, v, null, () => { asked++; return false; });
  SL.setSleep(15);
  SL.SL.until = Date.now() - 1;
  toasts.length = 0;
  await tick();
  assert.equal(v.paused, true);
  assert.equal(asked, 1);
  assert.ok(toasts.some(x => /Sovtimern pausade/.test(x)));
  // Pausad av användaren och inget kort: timern stängs av utan meddelande, som förut
  const v2 = video(true);
  SL.attachSleep(cur, v2, null, () => false);
  SL.setSleep(15); SL.SL.until = Date.now() - 1; toasts.length = 0;
  await tick();
  assert.equal(toasts.length, 0);
  SL.sleepClosed();
  assert.equal(SL.SL.onExpire, null);
});
