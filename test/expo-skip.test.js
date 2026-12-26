// Expo-appens knappar för sammanfattning, intro och eftertexter och kortet när avsnittet är slut
// (apps/expo/src/skipcore.ts): samma regler som webbspelaren (web/js/player/autoskip.js, test/playprefs.test.js) –
// här jämförs de två fall för fall. Telefonens spelare (expo-video) provas inte här. Node 22.18+ läser TypeScript.
// Android-appens kärna (apps/automotive, SkipCore.kt) har samma fall i SkipCoreTest.kt (JVM).
import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/skipcore.ts');
// Webbens modul (importerar core.js för t, som skipPlan och nextPlan inte använder)
const web = skip ? null : await import('../web/js/player/autoskip.js');

const pb = {
  recap: { start: 0, end: 40 }, intro: { start: 30, end: 90 }, credits: 1300,
  autoSkip: { recap: true, intro: true, credits: false }, autoNext: { enabled: true, countdown: 10 },
};

test('skipPlan: rätt del vid rätt tid, sammanfattningen före introt, eftertexterna bara med nästa avsnitt', { skip }, () => {
  assert.deepEqual(c.skipPlan(pb, 5), { kind: 'recap', to: 40, auto: true });
  assert.deepEqual(c.skipPlan(pb, 35), { kind: 'recap', to: 40, auto: true }, 'överlapp: sammanfattningen först');
  assert.deepEqual(c.skipPlan(pb, 39.5), { kind: 'intro', to: 90, auto: true }, 'sista sekunden av sammanfattningen');
  assert.equal(c.skipPlan(pb, 89.2), null, 'sista sekunden av introt: ingen knapp');
  assert.equal(c.skipPlan(pb, 500), null);
  assert.equal(c.skipPlan(pb, 1310), null, 'eftertexter utan nästa avsnitt');
  assert.deepEqual(c.skipPlan(pb, 1310, { hasNext: true }), { kind: 'credits', to: 'next', auto: false });
  assert.equal(c.skipPlan(pb, 1360, { hasNext: true }), null, 'efter en minut försvinner knappen');
  assert.equal(c.skipPlan(null, 5), null);
  assert.equal(c.skipPlan(pb, NaN), null);
  assert.equal(c.skipPlan({ ...pb, autoSkip: null }, 5).auto, false, 'äldre server: bara knappen');
  assert.equal(c.skipPlan({ credits: 0 }, 0, { hasNext: true }), null, 'eftertexter vid 0 = okänt');
});

test('skipPlan: avbruten eller redan överhoppad del hoppas inte över igen', { skip }, () => {
  const done = new Set(['recap']);
  assert.deepEqual(c.skipPlan(pb, 5, { done }), { kind: 'recap', to: 40, auto: false }, 'knappen finns kvar');
  assert.equal(c.skipPlan(pb, 50, { done }).auto, true, 'introt gäller fortfarande');
});

test('nextPlan: kontots val, gränser och äldre server', { skip }, () => {
  assert.equal(c.nextPlan(pb, false), null);
  assert.deepEqual(c.nextPlan(pb, true), { auto: true, seconds: 10 });
  assert.deepEqual(c.nextPlan({ autoNext: { enabled: false, countdown: 10 } }, true), { auto: false, seconds: 10 });
  assert.deepEqual(c.nextPlan({ autoNext: { enabled: true, countdown: 0 } }, true), { auto: true, seconds: 0 });
  assert.deepEqual(c.nextPlan({ autoNext: { enabled: true, countdown: 600 } }, true), { auto: true, seconds: 60 });
  assert.deepEqual(c.nextPlan({ autoNext: { enabled: true, countdown: 'x' } }, true), { auto: true, seconds: 8 });
  assert.deepEqual(c.nextPlan({}, true), { auto: true, seconds: 8 }, 'utan autoNext: 8 s som förut');
  assert.deepEqual(c.nextPlan(null, true), { auto: true, seconds: 8 });
  assert.equal(c.SKIP_DELAY, 3);
});

test('samma svar som webbspelaren', { skip }, () => {
  const cases = [null, pb, { ...pb, autoSkip: { intro: false } }, { intro: { start: 10, end: 20 } }, { credits: 100, autoSkip: { credits: true } }];
  for (const p of cases) for (const tt of [0, 5, 15, 19.5, 35, 39, 60, 99, 100, 130, 159, 160, 1300, 1330, 1361]) {
    for (const hasNext of [false, true]) for (const done of [null, new Set(['intro', 'credits'])]) {
      assert.deepEqual(c.skipPlan(p, tt, { hasNext, done }), web.skipPlan(p, tt, { hasNext, done }), JSON.stringify({ p, tt, hasNext }));
    }
  }
  for (const p of [null, {}, pb, { autoNext: { enabled: false, countdown: 3 } }, { autoNext: { enabled: true, countdown: -4 } }, { autoNext: { enabled: true, countdown: '12' } }])
    for (const hasNext of [false, true]) assert.deepEqual(c.nextPlan(p, hasNext), web.nextPlan(p, hasNext));
  assert.equal(c.SKIP_DELAY, web.SKIP_DELAY);
});

// Kortet "Nästa avsnitt" (nextCard ur nextEpisode i /api/items/:id): samma fall som Android-appens NextCardCoreTest.kt
test('nextCard: bild, nummer och namn när nextEpisode gäller nästa avsnitt, annars bara rubriken', { skip }, () => {
  assert.deepEqual(c.nextCard({ id: 12, title: 'Andra', season: 1, episode: 2, image: '/api/image/12/thumb' }, 12),
    { image: '/api/image/12/thumb', num: { season: 1, episode: 2, special: false }, title: 'Andra' });
  assert.equal(c.nextCard(null, 12), null, 'äldre server eller nedladdad titel utan nät');
  assert.equal(c.nextCard(undefined, 12), null);
  assert.equal(c.nextCard({ id: 12, title: 'Andra' }, null), null, 'inget nästa avsnitt');
  assert.equal(c.nextCard({ id: 13, title: 'Tredje' }, 12), null, 'ett annat avsnitt än det Spela nu startar');
  assert.equal(c.nextCard({ id: 12, title: '  ', season: null, episode: 2, image: null }, 12), null, 'inget att visa');
  assert.equal(c.nextCard({ title: 'A', season: 1, episode: 2 }, 12), null, 'utan id');
});

test('nextCard: delvisa uppgifter, specialavsnitt och bara relativa bildadresser', { skip }, () => {
  assert.deepEqual(c.nextCard({ id: 5, title: 'Ny säsong', season: 2, episode: 1, image: null }, 5),
    { image: null, num: { season: 2, episode: 1, special: false }, title: 'Ny säsong' }, 'utan bild');
  assert.deepEqual(c.nextCard({ id: 5, title: 'Bonus', image: '/api/image/1/backdrop' }, 5),
    { image: '/api/image/1/backdrop', num: null, title: 'Bonus' }, 'utan nummer');
  assert.equal(c.nextCard({ id: 5, title: 'Jul', season: 0, episode: 3 }, 5).num.special, true, 'specialavsnitt');
  assert.equal(c.nextCard({ id: 5, title: ' Jul ' }, 5).title, 'Jul');
  assert.equal(c.nextCard({ id: 5, title: 'A', image: 'https://x.example/a.jpg' }, 5).image, null, 'en annan värd används inte');
  assert.equal(c.nextCard({ id: 5, title: 'A', image: '//x.example/a.jpg' }, 5).image, null);
});

test('nästa avsnitt: nextId i titeln, utan att hämta hela serien (ärende: onödiga anrop)', { skip }, async () => {
  const num = (s, e) => `S${s} · A${e}`;
  const ep = { kind: 'episode', showTitle: 'Serien', nextId: 12, nextEpisode: { id: 12, season: 1, episode: 3, title: 'Tre' } };
  assert.deepEqual(c.nextToPlay(ep, num), { id: 12, start: 0, title: 'Serien · S1 · A3' }, 'från början, som webben och Android');
  assert.deepEqual(c.nextToPlay({ ...ep, nextEpisode: { id: 99, season: 1, episode: 4 } }, num), { id: 12, start: 0, title: 'Serien' }, 'kortet gäller ett annat avsnitt');
  assert.deepEqual(c.nextToPlay({ ...ep, nextEpisode: null }, num), { id: 12, start: 0, title: 'Serien' }, 'äldre server utan nextEpisode');
  assert.deepEqual(c.nextToPlay({ ...ep, nextEpisode: { id: 12, season: 0, episode: 1 } }, num).title, 'Serien · S0 · A1', 'specialavsnitt');
  assert.equal(c.nextToPlay({ ...ep, nextId: null }, num), null, 'sista avsnittet');
  assert.equal(c.nextToPlay({ ...ep, nextId: undefined }, num), null, 'äldre server utan nextId');
  assert.equal(c.nextToPlay({ ...ep, kind: 'movie' }, num), null, 'film');
  assert.equal(c.nextToPlay(null, num), null);
  // Spelaren hämtar inte längre serien (/api/items/<show>) för att hitta nästa avsnitt
  const fs = await import('node:fs');
  const player = fs.readFileSync(new URL('../apps/expo/src/screens/Player.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(player, /'\/api\/items\/' \+ it\.show/);
  assert.equal((player.match(/nextToPlay\(it, num\)/g) || []).length, 2, 'nedladdad och strömmad titel');
});
