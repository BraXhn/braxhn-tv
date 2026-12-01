// Expo-appens nedladdade spellistor (apps/expo/src/offlinecore.ts, offline.ts): en spellista laddas ner som ett album –
// en fil per låt i listans ordning från GET /api/music/playlists/:id/offline – och spelas i musikkön. En låt som redan
// finns på telefonen (i ett album eller tidigare i listan) kopieras i stället för att hämtas igen, och varje post har
// sina egna filer. Telefonens filsystem och servern är låtsade (test/helpers/expo-loader.mjs, expo-fakes.mjs).
process.env.TZ = 'Europe/Stockholm';
import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let c = null, off = null, F = null;
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
  F = await import('./helpers/expo-fakes.mjs');
  c = await import('../apps/expo/src/offlinecore.ts');
  off = await import('../apps/expo/src/offline.ts');
  off.timing.wait = 5; off.timing.retry = 40; off.timing.save = 1;
}
const SRV = 'https://tv.example.com';
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what = 'villkoret', ms = 3000) => {
  const t0 = Date.now();
  for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('väntade förgäves på ' + what); await tick(3); }
};
const lastTask = (name) => [...F.fsState.tasks].reverse().find((t) => t.file.name === name && t.state === 'active');
const entry = (key) => off.getList().find((e) => e.key === key);
const ID3 = [...Buffer.from('ID3'), 4, 0], M4A = [0, 0, 0, 0x20, ...Buffer.from('ftypM4A ')];

const ALBUM = { id: 3, title: 'Isola', artist: 'Kent', artistId: 9, year: 1997, cover: true, duration: 400,
  tracks: [{ id: 31, title: 'Saker man ser', track: 1, disc: 1, duration: 200, artist: 'Kent' }, { id: 32, title: '747', track: 2, disc: 1, duration: 200, artist: 'Kent' }] };
/** Spellistan: 747 (finns i albumet), en låt från ett annat album, och 747 igen */
const PL = { id: 7, name: 'Bilresan', duration: 600,
  tracks: [{ id: 32, title: '747', duration: 200, artist: 'Kent', artistId: 9, album: 'Isola', albumId: 3, cover: true },
    { id: 40, title: 'Dansa', duration: 200, artist: 'Robyn', artistId: 4, album: 'Body Talk', albumId: 12, cover: false },
    { id: 32, title: '747', duration: 200, artist: 'Kent', artistId: 9, album: 'Isola', albumId: 3, cover: true }] };
const srv = { forbid: false, n: 0 };
async function routes(path) {
  const plan = (o) => ({ ...o, tracks: o.tracks.map((t) => ({ ...t, url: `/api/music/tracks/${t.id}/stream?a=mp3&t=tok${++srv.n}` })) });
  if (path.startsWith('/api/music/albums/3/offline')) return plan(ALBUM);
  if (path.startsWith('/api/music/playlists/7/offline')) { if (srv.forbid) throw new F.ApiError('Ditt konto får inte ladda ner', 403); return plan(PL); }
  if (path.startsWith('/api/music/cover/')) return {};
  throw new Error('okänd sökväg ' + path);
}

test('spellista: egen nyckel, låtarna i listans ordning med sina album, kontrollen mot servern och ingen position', { skip }, () => {
  assert.equal(c.keyOf('playlist', 7), 'l7');
  assert.notEqual(c.keyOf('playlist', 3), c.keyOf('album', 3));
  const e = c.playlistEntry(PL, 1000);
  assert.equal(e.kind, 'playlist'); assert.equal(e.title, 'Bilresan'); assert.equal(e.sub, 'Spellista'); assert.equal(e.duration, 600);
  assert.deepEqual(e.files.map((f) => [f.name, f.id, f.album]), [['l7.0.audio', 32, 'Isola'], ['l7.1.audio', 40, 'Body Talk'], ['l7.2.audio', 32, 'Isola']]);
  assert.equal(c.isMusic(e), true); assert.equal(c.isVideo(e), false);
  assert.equal(c.accessPath(e), '/api/music/playlists/7');
  assert.equal(c.musicPlanPath(e), '/api/music/playlists/7/offline');
  assert.equal(c.musicPlanPath(c.albumEntry(ALBUM)), '/api/music/albums/3/offline');
  assert.equal(c.progressRequest({ ...e, pending: { pos: 1, at: 2 } }), null, 'musik skickar ingen position');
  // Kön: bara låtarna som finns på telefonen, var och en med sitt eget album
  const done = { ...e, state: 'done', files: e.files.map((f, i) => (i === 1 ? { ...f, missing: true } : { ...f, done: true })) };
  assert.deepEqual(c.albumTracks(done).map((x) => [x.id, x.album, x.albumId, x.artistId, x.cover]), [[32, 'Isola', 3, 9, true], [32, 'Isola', 3, 9, true]]);
  // Delvis nedladdad och Försök igen fungerar som för albumet
  assert.equal(c.isPartial(done), true);
  assert.equal(c.retryAlbum(done).state, 'queued');
  assert.deepEqual(c.keptFiles(done).map((f) => f.name), ['l7.0.audio', 'l7.2.audio']);
  assert.equal(c.trackFile([done], 32).entry.key, 'l7', 'musikspelaren hittar låten i spellistan');
});

test('samma låt i flera nedladdningar: källan att kopiera från, och kopians namn', { skip }, () => {
  const a = c.albumEntry(ALBUM), l = c.playlistEntry(PL);
  assert.equal(c.sharedFile([a, l], l, 0), null, 'inget klart än');
  const aDone = { ...a, files: a.files.map((f) => ({ ...f, done: true, name: f.name.replace('.audio', '.m4a') })) };
  const hit = c.sharedFile([aDone, l], l, 0);
  assert.equal(hit.entry.key, 'a3'); assert.equal(hit.file.name, 'a3.1.m4a');
  assert.equal(c.sharedFile([aDone, l], l, 1), null, 'låt 40 finns inte på telefonen');
  // Samma låt tidigare i samma lista
  const half = { ...l, files: l.files.map((f, i) => (i === 0 ? { ...f, done: true, name: 'l7.0.mp3' } : f)) };
  assert.equal(c.sharedFile([half], half, 2).file.name, 'l7.0.mp3');
  assert.equal(c.sharedFile([half], half, 0), null, 'inte sig själv');
  assert.equal(c.sharedFile([aDone], c.bookEntry({ id: 3, title: 'B', files: [{ id: 32, offset: 0, duration: 1 }] }), 0), null, 'bara musik');
  assert.equal(c.copyName('l7.2.audio', 'a3.1.m4a'), 'l7.2.m4a');
  assert.equal(c.copyName('l7.2.audio', 'a3.1.audio'), 'l7.2.audio');
});

test('offline.ts: spellistan laddas ner – låten som finns i albumet kopieras, de andra hämtas en gång', { skip }, async () => {
  F.fsState.reset(); globalThis.__os = 'android';
  F.fsState.api = routes; F.fsState.net = async () => 'jpg';
  F.session.server = SRV; F.session.saved = SRV; F.session.userId = 1;
  off.openScope('srvP', { id: 1, name: 'Anna' });
  // Albumet först
  assert.equal(await off.downloadAlbum(3), true);
  (await until(() => lastTask('a3.0.audio'), 'låt 31')).finish(300, ID3);
  (await until(() => lastTask('a3.1.audio'), 'låt 32')).finish(500, M4A);
  await until(() => entry('a3')?.state === 'done', 'albumet klart');
  // Ett nej från servern lägger inget i Nedladdat
  srv.forbid = true;
  await assert.rejects(off.downloadPlaylist(7), /får inte ladda ner/);
  assert.equal(entry('l7'), undefined);
  srv.forbid = false;
  assert.equal(await off.downloadPlaylist(7), true);
  assert.equal(await off.downloadPlaylist(7), false, 'finns redan');
  assert.ok(F.fsState.apiCalls.some((x) => x.path === '/api/music/playlists/7/offline?a=mp3%2Caac%2Cflac'), 'telefonens ljudformat');
  (await until(() => lastTask('l7.1.audio'), 'låt 40 hämtas')).finish(400, ID3);
  await until(() => entry('l7')?.state === 'done', 'spellistan klar');
  const names = F.fsState.tasks.map((t) => t.file.name);
  assert.deepEqual(names.filter((n) => n.startsWith('l7.')), ['l7.1.audio'], 'bara låten som inte fanns hämtades: ' + names.join(', '));
  const e = entry('l7');
  assert.deepEqual(e.files.map((f) => [f.name, f.done, f.size]), [['l7.0.m4a', true, 500], ['l7.1.mp3', true, 400], ['l7.2.m4a', true, 500]]);
  assert.equal(e.size, 1400);
  assert.ok(off.localArt('playlist', 7), 'omslaget (första låtens album) finns som fil');
  // Albumet tas bort: spellistans egna filer finns kvar och låten spelas därifrån
  await off.remove('a3');
  assert.equal(entry('a3'), undefined);
  assert.ok(off.localTrack(32)?.endsWith('/srvP-1/l7.0.m4a'), off.localTrack(32));
  assert.ok(off.localTrack(40)?.endsWith('/l7.1.mp3'));
  assert.equal(off.localTrack(31), null);
  // Finns kvar efter omstart av appen
  off.closeScope(); off.openScope('srvP', { id: 1, name: 'Anna' });
  assert.equal(entry('l7').state, 'done');
  assert.deepEqual(c.albumTracks(entry('l7')).map((x) => x.id), [32, 40, 32]);
});
