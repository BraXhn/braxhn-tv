// Expo-appens knappar på låsskärmen och i hörlurarna (apps/expo/src/lockcore.ts och music.ts): musik får nästa och
// föregående låt (bara möjligt med expo-audios AudioPlaylist), böcker och poddar behåller spola 15/30 s.
// Telefonens spelare och servern är låtsade (test/helpers/expo-loader.mjs, expo-fakes.mjs). Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let M = null, F = null, L = null;
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
  F = await import('./helpers/expo-fakes.mjs');
  L = await import('../apps/expo/src/lockcore.ts');
  M = await import('../apps/expo/src/music.ts');
}
const SRV = 'https://tv.example.com';
const tick = () => new Promise((r) => setTimeout(r, 5));
const tr = (id, extra = {}) => ({ id, title: 'Låt ' + id, artist: 'A', album: 'B', albumId: 1, duration: 200, codec: 'mp3', ...extra });
const srv = { radio: [] };
async function routes(path, o) {
  let m;
  if (path === '/api/me/queue') return o.method === 'GET' || !o.method ? { tracks: [], idx: -1 } : { ok: true };
  if ((m = /^\/api\/music\/tracks\/(\d+)\/play$/.exec(path))) return { url: `/api/music/stream/${m[1]}?t=x` };
  if (/^\/api\/music\/tracks\/\d+\/played$/.test(path)) return {};
  if (path === '/api/music/radio') return { trackList: srv.radio };
  if ((m = /^\/api\/audiobooks\/book\/(\d+)\/play/.exec(path))) return { id: +m[1], title: 'Boken', duration: 3600, position: 0, chapters: [], files: [{ id: 1, offset: 0, duration: 3600, codec: 'mp3', url: '/api/audiobooks/files/1/stream?t=x' }] };
  if (/\/progress$/.test(path)) return { ok: true };
  if ((m = /^\/api\/podcasts\/episodes\/(\d+)\/play$/.exec(path))) return { url: `/api/podcasts/episodes/${m[1]}/stream?t=x` };
  if ((m = /^\/api\/podcasts\/episodes\/(\d+)$/.exec(path))) return { id: +m[1], podcast: 5, title: 'Avsnitt', duration: 3000, position: 0 };
  throw new Error('okänd sökväg ' + path);
}
async function fresh() {
  M.reset(false); await tick();
  F.fsState.apiCalls.length = 0; F.audioState.reset();
  F.session.server = SRV; F.session.userId = 1;
  F.fsState.api = routes; srv.radio = [];
}
const list = () => F.audioState.playlists.at(-1);
/** Låtarna i telefonens spelarlista, som id (ur adressen) */
const ids = (l = list()) => l.sources.map((s) => +/stream\/(\d+)/.exec(s.uri)[1]);
const played = () => F.fsState.apiCalls.filter((c) => /\/played$/.test(c.path)).map((c) => +/tracks\/(\d+)/.exec(c.path)[1]);

// ---------- rena regler (lockcore.ts) ----------
test('knapparna: musik får nästa/föregående, böcker och poddar spola 15 s bakåt och 30 s framåt', { skip }, () => {
  assert.deepEqual(L.lockOptions('music'), { showNextTrack: true, showPreviousTrack: true, showSeekForward: false, showSeekBackward: false });
  for (const m of ['book', 'podcast']) {
    const o = L.lockOptions(m);
    assert.equal(o.showNextTrack, false); assert.equal(o.showPreviousTrack, false);
    assert.equal(o.seekBackwardIntervalSeconds, 15); assert.equal(o.seekForwardIntervalSeconds, 30);
  }
});

test('spelarlistan: låten före, låten och låten efter – upprepa börjar om, en ensam låt får ingen granne', { skip }, () => {
  assert.deepEqual(L.windowFor([1, 2, 3], 1, false), { slots: [{ qi: 0, id: 1 }, { qi: 1, id: 2 }, { qi: 2, id: 3 }], start: 1 });
  assert.deepEqual(L.windowFor([1, 2, 3], 0, false), { slots: [{ qi: 0, id: 1 }, { qi: 1, id: 2 }], start: 0 });
  assert.deepEqual(L.windowFor([1, 2, 3], 2, false).slots.map((s) => s.id), [2, 3]);
  assert.deepEqual(L.windowFor([1, 2, 3], 2, true).slots.map((s) => s.id), [2, 3, 1]);
  assert.deepEqual(L.windowFor([7], 0, true), { slots: [{ qi: 0, id: 7 }], start: 0 });
});

test('platsen i kön följer låten när kön ändrats, och nästa låt jämförs med det som ligger i listan', { skip }, () => {
  assert.equal(L.resolveSlot({ qi: 2, id: 5 }, [1, 2, 5], 1), 2);
  assert.equal(L.resolveSlot({ qi: 2, id: 5 }, [5, 1, 2, 9, 5], 3), 4); // två platser: den närmaste
  assert.equal(L.resolveSlot({ qi: 2, id: 5 }, [1, 2, 3], 1), -1);
  assert.deepEqual(L.ahead([{ qi: 0, id: 1 }, { qi: 1, id: 2 }], 0, [1, 2, 3], 0, false), { keep: true, next: { qi: 1, id: 2 } });
  assert.equal(L.ahead([{ qi: 0, id: 1 }, { qi: 1, id: 2 }], 0, [1, 9, 2], 0, false).keep, false); // Spela härnäst
  assert.deepEqual(L.ahead([{ qi: 0, id: 1 }], 0, [1], 0, false), { keep: true, next: null });
  assert.equal(L.ahead([{ qi: 0, id: 1 }], 0, [1, 2], 0, false).keep, false); // låtradion fyllde på
});

test('slutet på listan: iPhone säger didJustFinish, Android syns som stoppad på sista låtens slut', { skip }, () => {
  const st = { currentIndex: 1, playing: false, isBuffering: false, isLoaded: true, currentTime: 200, duration: 200 };
  assert.equal(L.listEnded(st, 2), true);
  assert.equal(L.listEnded({ ...st, currentIndex: 0 }, 2), false); // inte sista låten
  assert.equal(L.listEnded({ ...st, currentTime: 120 }, 2), false); // pausad mitt i
  assert.equal(L.listEnded({ ...st, playing: true, currentTime: 0, didJustFinish: true }, 2), true);
});

// ---------- appens spelare (music.ts) ----------
test('musik: låsskärmen får nästa/föregående låt och listan håller låten före och efter', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2), tr(3), tr(4)], 1);
  const l = list();
  assert.ok(l, 'musiken spelas i en AudioPlaylist (krävs för knapparna nästa/föregående)');
  assert.equal(l.lock.options.showNextTrack, true); assert.equal(l.lock.options.showPreviousTrack, true);
  assert.equal(l.lock.options.showSeekForward, false);
  assert.deepEqual(ids(l), [1, 2, 3]); assert.equal(l.currentIndex, 1);
  assert.equal(l.lock.meta.title, 'Låt 2');
  assert.equal(F.audioState.players.length, 0);
});

test('nästa på låsskärmen: kön följer med, texten byts, låten räknas och nästa låt läggs till', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2), tr(3), tr(4)], 0);
  const l = list();
  l.next(); await tick(); // telefonen byter själv (låsskärmen eller hörlurarna)
  assert.equal(M.nowPlaying.get().idx, 1);
  assert.equal(l.meta.at(-1).title, 'Låt 2');
  assert.deepEqual(played(), [1, 2]);
  assert.deepEqual(ids(l), [1, 2, 3]);
  l.next(); await tick();
  assert.equal(M.nowPlaying.get().idx, 2); assert.deepEqual(ids(l), [1, 2, 3, 4]);
  l.previous(); await tick(); // föregående på låsskärmen
  assert.equal(M.nowPlaying.get().idx, 1); assert.equal(l.meta.at(-1).title, 'Låt 2');
  assert.equal(F.audioState.playlists.length, 1, 'ingen ny lista – bytet sker i telefonens lista');
});

test('appens Nästa och Föregående använder listan när låten redan ligger där', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2), tr(3), tr(4)], 1);
  const l = list();
  M.next(); await tick();
  assert.deepEqual(l.calls.filter((c) => c === 'next'), ['next']); assert.equal(M.nowPlaying.get().idx, 2);
  M.prev(); await tick(); // under 3 s spelat: låten före
  assert.ok(l.calls.includes('previous')); assert.equal(M.nowPlaying.get().idx, 1);
  assert.equal(F.audioState.playlists.length, 1);
  M.jumpTo(3); await tick(); // längre bort än grannen: ny lista
  assert.equal(F.audioState.playlists.length, 2); assert.ok(l.destroyed);
  assert.equal(M.nowPlaying.get().idx, 3); assert.deepEqual(ids(), [3, 4]); assert.equal(list().currentIndex, 1);
});

test('upprepa: efter sista låten ligger den första', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2)], 1);
  assert.deepEqual(ids(), [1, 2]);
  M.toggleRepeat(); await tick();
  assert.deepEqual(ids(), [1, 2, 1]);
  list().next(); await tick();
  assert.equal(M.nowPlaying.get().idx, 0);
});

test('Spela härnäst och ta bort ur kön byter låten som ligger efter', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2), tr(3)], 0);
  M.playNext([tr(9)]); await tick();
  assert.deepEqual(ids(), [1, 9]);
  M.removeAt(1); await tick();
  assert.deepEqual(ids(), [1, 2]);
  list().next(); await tick();
  assert.equal(M.nowPlaying.get().idx, 1); assert.equal(M.currentTrack().id, 2);
});

test('låtradio: när kön fylls på läggs nästa låt till, så att nästa fungerar på låsskärmen', { skip }, async () => {
  await fresh();
  srv.radio = [tr(1), tr(2)];
  await M.startRadio({ trackId: 1 }, 'Radio');
  const l = list();
  l.next(); await tick();
  assert.equal(M.nowPlaying.get().idx, 1); assert.deepEqual(ids(l), [1, 2]); // inget efter än
  srv.radio = [tr(5), tr(6)];
  l.play(); l.status(); await tick(); await tick(); // spelar: låtradion hämtar fler (moreRadio)
  assert.deepEqual(M.nowPlaying.get().queue.map((t) => t.id), [1, 2, 5, 6]);
  assert.deepEqual(ids(l), [1, 2, 5]);
  l.next(); await tick();
  assert.equal(M.currentTrack().id, 5);
});

test('kön slut på Android (ingen didJustFinish): spelaren stannar på första låten igen', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2)], 1);
  const l = list();
  l.status({ playing: false, currentTime: 200, duration: 200 }); await tick();
  const s = M.nowPlaying.get();
  assert.equal(s.playing, false); assert.equal(s.pos, 0); assert.equal(s.idx, 1);
  assert.equal(l.at, 0);
});

test('böcker och poddar: spola 15/30 s på låsskärmen, ingen spelarlista', { skip }, async () => {
  await fresh();
  await M.playBook(9);
  let p = F.audioState.players.at(-1);
  assert.equal(p.lock.options.showNextTrack, false); assert.equal(p.lock.options.seekForwardIntervalSeconds, 30); assert.equal(p.lock.options.seekBackwardIntervalSeconds, 15);
  await M.playEpisode(44);
  p = F.audioState.players.at(-1);
  assert.equal(p.lock.options.showPreviousTrack, false); assert.equal(p.lock.options.seekBackwardIntervalSeconds, 15);
  assert.equal(F.audioState.playlists.length, 0);
});

test('från musik till bok: listan stängs och låsskärmens knappar byts', { skip }, async () => {
  await fresh();
  await M.playTracks([tr(1), tr(2)], 0);
  const l = list();
  await M.playBook(9);
  assert.ok(l.destroyed); assert.equal(l.lock, null);
  l.next(); await tick(); // en sen händelse från den stängda listan rör inte boken
  assert.equal(M.nowPlaying.get().mode, 'book');
});
