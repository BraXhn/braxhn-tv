// Blanda en serie i Expo-appen (apps/expo/src/shufflecore.ts, screens/Item.tsx och Player.tsx): knapparna som webben,
// adresserna till /api/items/:id/shuffle och ?shuffle=, nästa avsnitt ur nextId i den blandade ordningen och
// shuffle: true i framsteget (docs/api.md "Blanda en serie"). Förut skickade appen aldrig nyckeln: nästa avsnitt blev det
// som står näst i serien och ett slumpat avsnitt hamnade i Fortsätt titta. Node 22.18+ läser TypeScript.
// Samma fall för iPhone/iPad/Apple TV (Tests/ShuffleCoreTests.swift) och Android (ShuffleCoreTest.kt).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/shufflecore.ts');

const eps = (...seasons) => seasons.map((s, i) => ({ id: i + 1, season: s }));

test('knapparna som webben: Blanda med mer än ett avsnitt, Blanda säsongen bara med flera säsonger', { skip }, () => {
  assert.deepEqual(c.shuffleButtons(eps(1, 1, 2), 1), { show: true, season: true });
  assert.deepEqual(c.shuffleButtons(eps(1, 1, 2), 2), { show: true, season: false }, 'säsongen har ett avsnitt');
  assert.deepEqual(c.shuffleButtons(eps(1, 1, 1), 1), { show: true, season: false }, 'en säsong: Blanda räcker');
  assert.deepEqual(c.shuffleButtons(eps(1), 1), { show: false, season: false }, 'ett avsnitt');
  assert.deepEqual(c.shuffleButtons([], null), { show: false, season: false });
  assert.deepEqual(c.shuffleButtons(null, null), { show: false, season: false });
  assert.deepEqual(c.shuffleButtons(eps(0, 0, 1, 1), 0), { show: true, season: true }, 'specialavsnitten blandas för sig');
  assert.deepEqual(c.shuffleButtons([{ id: 1 }, { id: 2 }, { id: 3, season: 1 }], 0), { show: true, season: true }, 'saknad säsong = 0');
});

test('adresserna: /shuffle med season, avsnittet med ?shuffle= (kodad)', { skip }, () => {
  assert.equal(c.shufflePath(7), '/api/items/7/shuffle');
  assert.equal(c.shufflePath(7, null), '/api/items/7/shuffle');
  assert.equal(c.shufflePath(7, 2), '/api/items/7/shuffle?season=2');
  assert.equal(c.shufflePath(7, 0), '/api/items/7/shuffle?season=0', 'specialavsnitten');
  assert.equal(c.shufflePath(7, -1), '/api/items/7/shuffle');
  assert.equal(c.shufflePath(7, 1.5), '/api/items/7/shuffle');
  assert.equal(c.itemPath(12), '/api/items/12');
  assert.equal(c.itemPath(12, null), '/api/items/12');
  assert.equal(c.itemPath(12, ''), '/api/items/12');
  assert.equal(c.itemPath(12, '123456789.2'), '/api/items/12?shuffle=123456789.2');
  assert.equal(c.itemPath(12, 'a b&c'), '/api/items/12?shuffle=a%20b%26c', 'nyckeln är ogenomskinlig: kodas');
  assert.equal(c.itemPath(12, 'x'.repeat(65)), '/api/items/12', 'orimligt lång nyckel skickas inte');
});

test('starten: första avsnittet och nyckeln, annars inget', { skip }, () => {
  assert.deepEqual(c.shuffleStart({ item: { id: 1 }, play: { id: 12, season: 1, episode: 2 }, shuffle: '42' }), { id: 12, shuffle: '42' });
  assert.equal(c.shuffleStart(null), null);
  assert.equal(c.shuffleStart({ play: { id: 12 } }), null, 'utan nyckel');
  assert.equal(c.shuffleStart({ play: { id: '12' }, shuffle: '42' }), null);
  assert.equal(c.shuffleStart({ play: null, shuffle: '42' }), null);
  assert.equal(c.shuffleStart({ play: { id: 12 }, shuffle: 42 }), null, 'nyckeln är en sträng');
});

test('nästa avsnitt: serverns nextId i den blandade ordningen, slut = inget nästa, utan nyckel som förut', { skip }, () => {
  const it = { kind: 'episode', shuffle: '42.1', nextId: 15, nextEpisode: { id: 15, title: 'Femte', season: 1, episode: 5, image: null } };
  assert.deepEqual(c.activeKey(it), '42.1');
  assert.deepEqual(c.shuffleNext(it), { next: { id: 15, start: 0, shuffle: '42.1', season: 1, episode: 5 }, done: false });
  assert.deepEqual(c.shuffleNext({ ...it, nextEpisode: null }), { next: { id: 15, start: 0, shuffle: '42.1', season: null, episode: null }, done: false }, 'äldre server utan nextEpisode');
  assert.deepEqual(c.shuffleNext({ ...it, nextEpisode: { id: 99, season: 3, episode: 1 } }).next.season, null, 'nextEpisode för ett annat avsnitt används inte');
  assert.deepEqual(c.shuffleNext({ ...it, nextId: null }), { next: null, done: true }, 'sista i blandningen: spelaren tar inte nästa i serien');
  assert.deepEqual(c.shuffleNext({ ...it, nextId: 0 }), { next: null, done: true });
  // Ingen blandning: servern skickade inte tillbaka nyckeln (äldre server, ogiltig nyckel) eller ingen nyckel alls
  assert.equal(c.shuffleNext({ ...it, shuffle: undefined }), null);
  assert.equal(c.shuffleNext({ ...it, shuffle: '' }), null);
  assert.equal(c.shuffleNext({ ...it, kind: 'movie' }), null, 'bara avsnitt');
  assert.equal(c.shuffleNext(null), null);
  assert.equal(c.activeKey({ kind: 'episode', shuffle: 7 }), null);
});

test('framsteget: shuffle: true bara i en blandning', { skip }, () => {
  assert.deepEqual(c.progressBody(4.5, 12, true), { position: 4.5, duration: 12, shuffle: true });
  assert.deepEqual(c.progressBody(4.5, 12, false), { position: 4.5, duration: 12 });
  assert.ok(!('shuffle' in c.progressBody(1, 2, false)), 'inget shuffle-fält alls utan blandning');
});

// Nedladdat avsnitt utan nät: positionen sparas i telefonen och skickas senare med at. Förut kom den fram utan
// shuffle: true, och ett slumpat avsnitt rubbade då Fortsätt titta ändå (köns del provas i test/expo-offline.test.js).
test('köad position utan nät bär med sig Blanda', { skip }, () => {
  assert.equal(c.queuedShuffle(null, '42.1'), true, 'inget svar från servern: nyckeln spelaren startades med');
  assert.equal(c.queuedShuffle(null, null), false);
  assert.equal(c.queuedShuffle(null, ''), false);
  assert.equal(c.queuedShuffle({ kind: 'episode', shuffle: '42.1' }, '42.1'), true);
  assert.equal(c.queuedShuffle({ kind: 'episode' }, '42.1'), false, 'servern svarade utan nyckel (ogiltig, äldre server): vanlig ordning');
  // Spelaren sparar flaggan i båda vägarna utan nät
  const player = read('apps', 'expo', 'src', 'screens', 'Player.tsx');
  assert.equal((player.match(/off\.savePosition\('movie', id, secs, \{ done[^}]*shuffle: queuedShuffle\(itemRef\.current, shuffleKey\)/g) || []).length, 2);
});

test('seriesidan och spelaren använder kärnan', () => {
  const item = read('apps', 'expo', 'src', 'screens', 'Item.tsx');
  const player = read('apps', 'expo', 'src', 'screens', 'Player.tsx');
  const nav = read('apps', 'expo', 'src', 'nav.ts');
  // Seriesidan: Blanda (hela serien) och Blanda säsongen startar spelaren med nyckeln från första avsnittet
  assert.match(item, /shuffleButtons\(it\.children, curSeason\)/);
  assert.match(item, /shuffleStart\(await api<ShuffleStartReply>\(shufflePath\(it\.id, n\)\)\)/);
  assert.match(item, /navigation\.push\('Player', \{ id: r\.id, start: 0, shuffle: r\.shuffle,/);
  assert.match(item, /onPress=\{\(\) => shuffle\(null\)\}/);
  assert.match(item, /onPress=\{\(\) => shuffle\(curSeason\)\}/);
  assert.match(nav, /Player: \{ id: number;.*; shuffle\?: string \};/);
  // Spelaren: titeln med nyckeln (nedladdad och strömmad), nästa avsnitt ur blandningen, nyckeln följer med
  assert.equal((player.match(/itemPath\(id, shuffleKey\)/g) || []).length, 2, 'båda hämtningarna av titeln');
  assert.ok(!/'\/api\/items\/' \+ id\b/.test(player), 'ingen hämtning av titeln utan nyckeln');
  assert.equal((player.match(/const mix = shuffleNext\(it\);/g) || []).length, 2);
  assert.match(player, /shuffle: n\.shuffle,/);
  assert.match(player, /navigation\.replace\('Player', sleepOn\(sl\) \? \{ \.\.\.next, sleep: sl \} : next\)/, 'next (med shuffle) blir nästa spelares parametrar');
  // Framsteget: alla tre (var tionde sekund, nedladdad titel, stängning) med progressBody
  assert.equal((player.match(/body: progressBody\(secs, d, !!activeKey\(/g) || []).length, 3);
  assert.ok(!/body: \{ position: secs, duration: d \}/.test(player), 'inget framsteg utan shuffle-flaggan');
});

test('texterna: svenska och engelska', () => {
  const en = read('apps', 'expo', 'src', 'i18n-en.ts');
  assert.match(en, /"Blanda": "Shuffle"/);
  assert.match(en, /"Blanda säsongen": "Shuffle season"/);
});
