// Chromecast och Markera som färdig/ej påbörjad (web/js/player/cast.js stopCastFor, followable): castas boken eller
// poddavsnittet som markeras stoppas mottagaren utan att spara, och dess sena händelser börjar inte följa (och spara)
// boken igen – annars sparar nästa rapport (var 10:e s och vid paus) den gamla positionen och valet ångras. Samma sak
// som stopSpoken i web/js/audio.js gör med ljudspelaren här. Webbläsarmodul: minimal attrapp av document/window som i
// test/ui-components.test.js. Inte provat mot en riktig Chromecast (ingen mottagare i testmiljön).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const fake = new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? [][Symbol.iterator] : k === 'then' ? undefined : fake,
  set: () => true, apply: () => fake, construct: () => fake
});
globalThis.document ??= { querySelector: () => fake, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, createElement: () => fake, documentElement: fake, head: fake, body: fake };
globalThis.window ??= { addEventListener() {}, isSecureContext: false };
globalThis.location ??= { hash: '', origin: 'http://test', href: 'http://test/' };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.MutationObserver ??= class { observe() {} disconnect() {} };
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
globalThis.addEventListener ??= () => {};
globalThis.HTMLMediaElement ??= class {};
globalThis.navigator ??= {};
const cast = await import('../web/js/player/cast.js');

const state = (cur) => {
  const calls = [];
  return { calls, cur, queued: new Set(['x']), drop: '', ctrl: { stop: () => calls.push('stop') }, ctx: { endCurrentSession: (b) => calls.push('end:' + b) } };
};
const book = { kind: 'book', id: 12, key: 'book:12:3600', offset: 3600 };

test('stopCastFor: stoppar mottagaren för boken som castas, utan att spara', () => {
  const sent = [], f0 = globalThis.fetch;
  globalThis.fetch = (...a) => { sent.push(a); return Promise.resolve({ json: () => ({}) }); };
  try {
    const s = state(book);
    assert.equal(cast.stopCastFor(s, 'book', '12'), true, 'id som text från dataset räknas som samma');
    assert.equal(s.cur, null, 'följs inte längre – report() och finish() har inget att spara');
    assert.equal(s.queued.size, 0);
    assert.deepEqual(s.calls, ['stop', 'end:true']);
    assert.equal(s.drop, 'book:12');
    assert.equal(sent.length, 0, 'ingen position skickas');
  } finally { globalThis.fetch = f0; }
});

test('stopCastFor: annan bok, ett poddavsnitt med samma id eller ingen cast – inget stoppas', () => {
  for (const [cur, kind, id] of [[book, 'book', 13], [book, 'podcast', 12], [null, 'book', 12], [{ kind: 'video', id: 12 }, 'book', 12]]) {
    const s = state(cur);
    assert.equal(cast.stopCastFor(s, kind, id), false, JSON.stringify([cur, kind, id]));
    assert.equal(s.cur, cur); assert.deepEqual(s.calls, []); assert.equal(s.drop, '');
  }
  const s = state({ kind: 'podcast', id: 4 });
  assert.equal(cast.stopCastFor(s, 'podcast', 4), true);
});

test('followable: mottagarens sena händelser för den stoppade boken följs inte, annat följs', () => {
  const s = state(book);
  cast.stopCastFor(s, 'book', 12);
  assert.equal(cast.followable(s, { kind: 'book', id: 12, offset: 7200 }), null, 'nästa fil i samma bok');
  const other = { kind: 'book', id: 13 };
  assert.equal(cast.followable(s, other), other);
  assert.equal(cast.followable(s, null), null);
  assert.equal(cast.followable({ drop: '' }, book), book, 'inget stoppat: följs');
});
