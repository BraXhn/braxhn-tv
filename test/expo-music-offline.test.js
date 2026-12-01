// Expo-appens nedladdade musik: album i Nedladdat (apps/expo/src/offlinecore.ts, offline.ts) som spelas från filerna i
// den vanliga musikkön (music.ts), lyssningar utan nät som lämnas in senare (POST /api/music/plays) och skärmtiden för
// ljud som räknas i telefonen. Telefonens filsystem, spelare och servern är låtsade (test/helpers/expo-loader.mjs,
// expo-fakes.mjs). Node 22.18+ läser TypeScript utan byggsteg; äldre Node hoppar över testerna.
process.env.TZ = 'Europe/Stockholm';
import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let c = null, off = null, M = null, F = null;
if (!skip) {
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  (await import('../apps/expo/src/i18n.ts')).setLangChoice('sv');
  F = await import('./helpers/expo-fakes.mjs');
  c = await import('../apps/expo/src/offlinecore.ts');
  off = await import('../apps/expo/src/offline.ts');
  M = await import('../apps/expo/src/music.ts');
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

/** Albumet på låtsasservern: låtarna 31 och 32 (låt 33 finns i kön men är inte nedladdad) */
const ALBUM = {
  id: 3, title: 'Isola', artist: 'Kent', artistId: 9, year: 1997, cover: true, duration: 400,
  tracks: [{ id: 31, title: 'Saker man ser', track: 1, disc: 1, duration: 200, artist: 'Kent', codec: 'mp3' }, { id: 32, title: '747', track: 2, disc: 1, duration: 200, artist: 'Kent', codec: 'alac' }],
};
const srv = { offline: false, plays: [], screen: { limited: false }, forbid: false, albumN: 0 };
const netDown = () => new F.ApiError('Kunde inte ansluta', 0);
async function routes(path, o) {
  let m;
  if (path.startsWith('/api/music/albums/3/offline')) {
    if (srv.offline) throw netDown();
    if (srv.forbid) throw new F.ApiError('Ditt konto får inte ladda ner', 403);
    srv.albumN++;
    return { ...ALBUM, tracks: ALBUM.tracks.map((t) => ({ ...t, url: `/api/music/tracks/${t.id}/stream?a=mp3&t=tok${srv.albumN}` })) };
  }
  if (srv.offline) throw netDown();
  if (path === '/api/screentime') return srv.screen;
  if (path === '/api/screentime/offline') return { added: 0, done: o.body.entries.map((e) => e.id), stop: false };
  if (path === '/api/me/queue') return !o.method || o.method === 'GET' ? { tracks: [], idx: -1 } : { ok: true };
  if ((m = /^\/api\/music\/tracks\/(\d+)\/play$/.exec(path))) return { url: `/api/music/stream/${m[1]}?t=x` };
  if (/^\/api\/music\/tracks\/\d+\/played$/.test(path)) return {};
  if (path === '/api/music/plays') { srv.plays.push(...o.body.plays); return { ok: true, added: o.body.plays.length }; }
  if (path === '/api/music/cover/3') return {};
  throw new Error('okänd sökväg ' + path);
}

// ---------- rena regler (offlinecore.ts) ----------
test('album: egen nyckel, en fil per låt med låtens uppgifter, kontrollen mot servern och ingen position', { skip }, () => {
  assert.equal(c.keyOf('album', 3), 'a3');
  assert.notEqual(c.keyOf('album', 3), c.keyOf('book', 3));
  const e = c.albumEntry(ALBUM, 1000);
  assert.equal(e.key, 'a3'); assert.equal(e.kind, 'album'); assert.equal(e.sub, 'Kent · 1997'); assert.equal(e.duration, 400);
  assert.deepEqual(e.files.map((f) => [f.name, f.id, f.title, f.track]), [['a3.0.audio', 31, 'Saker man ser', 1], ['a3.1.audio', 32, '747', 2]]);
  assert.equal(c.isVideo(e), false);
  assert.equal(c.accessPath(e), '/api/music/albums/3');
  assert.equal(c.progressRequest({ ...e, pending: { pos: 1, at: 2 } }), null, 'musik skickar ingen position');
  assert.equal(c.albumEntry({ ...ALBUM, duration: null }).duration, 400, 'längden ur låtarna när albumet saknar den');
  // Låtarna för kön: filen spelas direkt (codec null), omslaget när det sparats
  const tr = c.albumTracks({ ...e, art: true });
  assert.deepEqual(tr[1], { id: 32, title: '747', artist: 'Kent', artistId: 9, album: 'Isola', albumId: 3, duration: 200, cover: true, codec: null, track: 2, disc: 1 });
  assert.deepEqual(c.albumTracks(c.bookEntry({ id: 1, title: 'B', files: [] })), []);
});

test('låtens fil: bara klara filer, även medan resten av albumet laddas ner', { skip }, () => {
  const e = c.albumEntry(ALBUM);
  assert.equal(c.trackFile([e], 31), null, 'inte nedladdad än');
  const half = { ...e, state: 'downloading', files: e.files.map((f, i) => (i === 0 ? { ...f, done: true, name: 'a3.0.mp3' } : f)) };
  assert.equal(c.trackFile([half], 31).file.name, 'a3.0.mp3');
  assert.equal(c.trackFile([half], 32), null);
  assert.equal(c.trackFile([c.podEpisodeEntry({ id: 31, title: 'P' })], 31), null, 'ett poddavsnitt med samma id är ingen låt');
});

test('kön utan nät: nästa nedladdade låt, med och utan upprepning', { skip }, () => {
  const have = new Set([2, 5]), ok = (id) => have.has(id);
  assert.equal(c.nextLocalIndex([1, 2, 3], 0, ok), 1);
  assert.equal(c.nextLocalIndex([1, 2, 3], 1, ok), 1, 'låten själv först');
  assert.equal(c.nextLocalIndex([1, 2, 3], 2, ok), -1, 'inget efter');
  assert.equal(c.nextLocalIndex([1, 2, 3], 2, ok, true), 1, 'upprepning börjar om');
  assert.equal(c.nextLocalIndex([1, 3], 0, ok, true), -1, 'inget nedladdat alls');
  assert.equal(c.nextLocalIndex([], 0, ok), -1);
  assert.equal(c.nextLocalIndex([5], 4, ok), -1, 'utanför kön');
});

test('lyssningar utan nät: en per start, inte samma låt två gånger inom 30 s, skickas och tas bort efter svaret', { skip }, () => {
  let l = c.addListen([], 31, 1000);
  assert.deepEqual(l, [{ id: 31, at: 1000 }]);
  assert.equal(c.addListen(l, 31, 1020), l, 'samma låt igen strax efter räknas en gång');
  l = c.addListen(l, 31, 1200); l = c.addListen(l, 32, 1201);
  assert.equal(l.length, 3);
  assert.equal(c.addListen(l, 0, 5), l); assert.equal(c.addListen(l, 7, NaN), l);
  const many = Array.from({ length: c.LISTEN_KEEP + 5 }, (_, i) => ({ id: 1, at: 1000 + i * 100 }));
  assert.equal(c.addListen(many, 2, 1).length, c.LISTEN_KEEP, 'de äldsta tas bort');
  assert.deepEqual(c.readListens([{ id: 3, at: 5.7 }, { id: -1, at: 5 }, null, 'x', { id: 2 }]), [{ id: 3, at: 5 }]);
  assert.deepEqual(c.readListens(undefined), []);
  const req = c.listenRequest(l);
  assert.equal(req.path, '/api/music/plays'); assert.deepEqual(req.body.plays, l);
  assert.equal(c.listenRequest(many).body.plays.length, c.LISTEN_SEND_MAX, 'högst 200 åt gången');
  assert.equal(c.listenRequest([]), null);
  const later = c.addListen(l, 33, 1300); // kom till medan anropet var på väg
  assert.deepEqual(c.ackListens(later, req.body.plays, 200), [{ id: 33, at: 1300 }]);
  assert.equal(c.ackListens(later, req.body.plays, 0), later, 'inget nät: ligger kvar');
  assert.equal(c.ackListens(later, req.body.plays, 404), later, 'äldre server utan vägen: ligger kvar');
});

// ---------- offline.ts och music.ts ----------
test('offline.ts: albumet laddas ner låt för låt, filerna får ändelse efter innehållet, omslaget sparas', { skip }, async () => {
  F.fsState.reset(); globalThis.__os = 'android';
  F.fsState.api = routes; F.fsState.net = async () => 'jpg';
  F.session.server = SRV; F.session.saved = SRV; F.session.userId = 1;
  off.openScope('srvM', { id: 1, name: 'Anna' });
  srv.forbid = true;
  await assert.rejects(off.downloadAlbum(3), /får inte ladda ner/);
  assert.equal(entry('a3'), undefined, 'ett nej från servern lägger inget i Nedladdat');
  srv.forbid = false;
  assert.equal(await off.downloadAlbum(3), true);
  assert.equal(await off.downloadAlbum(3), false, 'finns redan');
  const t1 = await until(() => lastTask('a3.0.audio'), 'första låten');
  assert.equal(t1.url, SRV + '/api/music/tracks/31/stream?a=mp3&t=tok2', 'nya länkar när nedladdningen börjar');
  assert.ok(F.fsState.apiCalls.some((x) => x.path === '/api/music/albums/3/offline?a=mp3%2Caac%2Cflac'), 'telefonens ljudformat');
  t1.finish(300, ID3);
  // Första låten är klar medan nästa laddas ner: den spelas redan från filen
  await until(() => off.localTrack(31), 'första låten på telefonen');
  assert.ok(off.localTrack(31).endsWith('/srvM-1/a3.0.mp3'), off.localTrack(31));
  assert.equal(off.localTrack(32), null);
  (await until(() => lastTask('a3.1.audio'), 'andra låten')).finish(500, M4A);
  await until(() => entry('a3').state === 'done', 'klart');
  assert.equal(entry('a3').size, 800);
  assert.ok(off.localTrack(32).endsWith('/a3.1.m4a'));
  assert.ok(off.localArt('album', 3), 'omslaget finns som fil');
  assert.ok(M.coverUrl(3).startsWith('mem:/'), 'och används i stället för serverns bild');
  // Sparas: finns kvar efter omstart av appen
  off.closeScope(); off.openScope('srvM', { id: 1, name: 'Anna' });
  assert.equal(entry('a3').state, 'done');
  assert.ok(off.localTrack(31));
});

test('delvis nedladdat album: regler (offlinecore.ts trackFault, trackFailed, trackGone, albumTodo, retryAlbum)', { skip }, () => {
  assert.equal(c.ALBUM_TRIES, 3);
  assert.equal(c.trackFault(0), 'net', 'inget svar: vänta på nätet');
  assert.equal(c.trackFault(403), 'stop', 'servern nekar: hela albumet stannar');
  assert.equal(c.trackFault(0, 'ENOSPC: no space left'), 'stop', 'telefonen full');
  assert.equal(c.trackFault(507), 'stop');
  for (const s of [401, 404, 410, 500, 502]) assert.equal(c.trackFault(s), 'track', `HTTP ${s} gäller bara låten`);
  let e = { ...c.albumEntry(ALBUM), state: 'downloading' };
  assert.deepEqual(c.albumTodo(e), [0, 1]);
  e = c.trackFailed(e, 0);
  assert.deepEqual([e.files[0].tries, e.files[0].missing], [1, false], 'ett försök till');
  assert.deepEqual(c.albumTodo(e), [0, 1]);
  e = c.trackFailed(c.trackFailed(e, 0), 0);
  assert.deepEqual([e.files[0].tries, e.files[0].missing], [3, true], 'efter tre försök saknas låten');
  assert.deepEqual(c.albumTodo(e), [1]);
  e = { ...e, files: e.files.map((f, i) => (i === 1 ? { ...f, done: true, size: 9 } : f)) };
  assert.deepEqual(c.trackFailed(e, 1).files[1], e.files[1], 'en klar låt ändras inte');
  assert.deepEqual(c.albumTodo(e), []);
  assert.equal(c.isPartial(e), false, 'inte klart än');
  const done = { ...e, state: 'done' };
  assert.equal(c.isPartial(done), true);
  assert.equal(c.doneTracks(done), 1);
  assert.equal(c.progressOf({ ...done, size: 9 }).text, 'Delvis nedladdat: 1 av 2 låtar · 1 MB', 'visas så i Nedladdat och på albumsidan');
  assert.deepEqual(c.keptFiles(done).map((f) => f.id), [32], 'den saknade låten har ingen fil');
  assert.deepEqual(c.keptFiles(c.bookEntry({ id: 1, title: 'B', files: [{ id: 5, url: 'x' }] })).length, 1, 'böckerna oförändrade');
  // Försök igen: de saknade hämtas igen från början, de klara ligger kvar
  const again = c.retryAlbum(done);
  assert.equal(again.state, 'queued');
  assert.deepEqual(again.files.map((f) => [!!f.done, !!f.missing, f.tries || 0]), [[false, false, 0], [true, false, 0]]);
  assert.deepEqual(c.albumTodo(again), [0]);
  assert.equal(c.retryAlbum({ ...done, files: done.files.map((f) => ({ ...f, missing: false, done: true })) }).state, 'done', 'ett helt album ändras inte');
  assert.equal(c.resumeEntry({ ...e, state: 'error', error: 'x' }).files[0].missing, false, 'Försök igen efter fel nollställer de saknade');
  assert.equal(c.trackGone({ ...c.albumEntry(ALBUM), state: 'downloading' }, 1).files[1].missing, true, 'borta från servern: saknas direkt');
});

test('offline.ts: en låt som inte går att hämta tar inte bort de andra – nya länkar, tre försök, sedan delvis nedladdat', { skip }, async () => {
  let n = 0;
  const TR = [{ id: 51, title: 'Ett', track: 1, duration: 100 }, { id: 52, title: 'Två', track: 2, duration: 100 }, { id: 53, title: 'Tre', track: 3, duration: 100 }];
  F.fsState.api = async (p, o) => {
    if (p.startsWith('/api/music/albums/5/offline')) { n++; return { id: 5, title: 'Fem', artist: 'K', tracks: TR.map((t) => ({ ...t, url: `/api/music/tracks/${t.id}/stream?t=tok${n}` })) }; }
    return routes(p, o);
  };
  await off.downloadAlbum(5);
  (await until(() => lastTask('a5.0.audio'), 'första låten')).finish(100, ID3);
  const t2 = await until(() => lastTask('a5.1.audio'), 'andra låten');
  t2.fail('response has status 404'); // låten går inte att hämta
  (await until(() => lastTask('a5.2.audio'), 'tredje låten trots att andra misslyckades')).finish(100, ID3);
  // Försök två och tre, varje gång med en ny länk
  const urls = [t2.url];
  for (let k = 0; k < 2; k++) {
    const t = await until(() => lastTask('a5.1.audio'), 'nytt försök');
    urls.push(t.url);
    t.fail('response has status 500');
  }
  assert.equal(new Set(urls).size, 3, 'nya länkar för varje försök: ' + urls.join(', '));
  await until(() => entry('a5').state === 'done', 'klart med de låtar som finns');
  const e = entry('a5');
  assert.equal(c.isPartial(e), true, 'delvis nedladdat');
  assert.deepEqual(e.files.map((f) => [!!f.done, !!f.missing]), [[true, false], [false, true], [true, false]]);
  assert.ok(off.localTrack(51) && off.localTrack(53), 'de klara låtarna finns kvar och spelas från filen');
  assert.equal(off.localTrack(52), null);
  assert.equal(e.size, 200);
  // Finns kvar efter omstart av appen (den saknade låten har ingen fil)
  off.closeScope(); off.openScope('srvM', { id: 1, name: 'Anna' });
  assert.equal(c.isPartial(entry('a5')), true, 'delvis nedladdat även efter omstart');
  // Försök igen: bara den saknade låten hämtas
  const before = F.fsState.tasks.length;
  off.retryAlbum('a5');
  (await until(() => lastTask('a5.1.audio'), 'den saknade låten igen')).finish(100, ID3);
  await until(() => entry('a5').state === 'done' && !c.isPartial(entry('a5')), 'helt nedladdat');
  assert.deepEqual(F.fsState.tasks.slice(before).map((t) => t.file.name), ['a5.1.audio'], 'de klara hämtas inte igen');
  await off.remove('a5');
  F.fsState.api = routes;
});

test('offline.ts: en låt som tagits bort på servern saknas, resten laddas ner; ingen låt alls ger ett fel med Försök igen', { skip }, async () => {
  let tracks = ALBUM.tracks.map((t) => ({ ...t, id: t.id + 100 }));
  F.fsState.api = async (p, o) => (p.startsWith('/api/music/albums/4/offline') ? { id: 4, title: 'B', tracks: tracks.map((t) => ({ ...t, url: '/x?t=' + t.id })) } : routes(p, o));
  await off.downloadAlbum(4);
  tracks = tracks.slice(1); // låt 131 togs bort på servern
  (await until(() => lastTask('a4.0.audio'))).fail('response has status 404');
  (await until(() => lastTask('a4.1.audio'), 'andra låten')).finish(300, ID3);
  await until(() => entry('a4').state === 'done', 'klart');
  assert.deepEqual(entry('a4').files.map((f) => [!!f.done, !!f.missing]), [[false, true], [true, false]]);
  await off.remove('a4');
  // Inget gick att hämta: albumet stannar med ett fel (Försök igen), inget tas bort i onödan
  tracks = ALBUM.tracks.map((t) => ({ ...t, id: t.id + 100 }));
  await off.downloadAlbum(4);
  for (let k = 0; k < 6; k++) (await until(() => lastTask(`a4.${k % 2}.audio`), 'försök')).fail('response has status 404');
  await until(() => entry('a4').state === 'error', 'fel');
  assert.match(entry('a4').error, /Ingen låt/);
  off.resume('a4');
  (await until(() => lastTask('a4.0.audio'), 'Försök igen')).finish(10, ID3);
  (await until(() => lastTask('a4.1.audio'))).finish(10, ID3);
  await until(() => entry('a4').state === 'done', 'klart efter Försök igen');
  await off.remove('a4');
  F.fsState.api = routes;
});

test('offline.ts: appen avslutas mitt i ett album – klara låtar finns kvar och resten fortsätter', { skip }, async () => {
  F.fsState.api = routes;
  await off.remove('a3'); // nedladdat i testet ovan: börja om
  await off.downloadAlbum(3);
  (await until(() => lastTask('a3.0.audio'), 'första låten')).finish(300, ID3);
  await until(() => lastTask('a3.1.audio'), 'andra låten börjar');
  // Appen dör: listan läses på nytt från filen
  off.closeScope(); await tick(20); off.openScope('srvM', { id: 1, name: 'Anna' });
  assert.ok(off.localTrack(31), 'den klara låten finns kvar');
  assert.equal(entry('a3').state, 'queued', 'resten köas igen');
  off.pump(); // som online() när servern svarar
  (await until(() => lastTask('a3.1.audio'), 'resten fortsätter')).finish(500, M4A);
  await until(() => entry('a3').state === 'done', 'klart');
  assert.equal(c.isPartial(entry('a3')), false);
  assert.equal(entry('a3').size, 800); // albumet finns kvar för testerna av musikspelaren nedan
});

async function fresh() {
  M.reset(false); await tick();
  F.fsState.apiCalls.length = 0; F.audioState.reset();
  F.fsState.api = routes; srv.offline = false; srv.plays.length = 0; srv.screen = { limited: false };
}
const list = () => F.audioState.playlists.at(-1);
const ALB = () => c.albumTracks(entry('a3'));
const stream = (id) => ({ id, title: 'Låt ' + id, artist: 'A', album: 'C', albumId: 7, duration: 200, codec: 'mp3' });

test('music.ts: nedladdade låtar spelas från filen i samma kö som strömmade', { skip }, async () => {
  await fresh();
  const [a, b] = ALB();
  await M.playTracks([a, stream(40), b], 0);
  const l = list();
  assert.ok(l.sources[0].uri.endsWith('a3.0.mp3'), 'filen, inte strömmen: ' + l.sources[0].uri);
  assert.match(l.sources[1].uri, /^https:\/\/tv\.example\.com\/api\/music\/stream\/40\?t=x&a=/, 'nästa låt strömmas som förut');
  assert.equal(F.fsState.apiCalls.some((x) => x.path === '/api/music/tracks/31/play'), false, 'ingen länk behövs för filen');
  assert.ok(F.fsState.apiCalls.some((x) => x.path === '/api/music/tracks/31/played'), 'lyssningen räknas när servern svarar');
  // Spolning i en fil sker i spelaren – ingen ny ström från servern (som för omkodade låtar)
  M.jumpTo(2);
  await tick();
  assert.ok(list().sources[list().currentIndex].uri.endsWith('a3.1.m4a'));
  const before = F.audioState.playlists.length;
  M.seek(120);
  assert.equal(F.audioState.playlists.length, before, 'ingen ny lista');
  assert.equal(list().at, 120);
});

test('music.ts: utan nät hoppar kön till nästa nedladdade låt, och lyssningen lämnas in när nätet kommer tillbaka', { skip }, async () => {
  await fresh();
  srv.offline = true;
  const [a, b] = ALB();
  const t0 = Math.floor(Date.now() / 1000);
  await M.playTracks([stream(41), a, stream(42), b], 0);
  await tick();
  assert.equal(M.nowPlaying.get().idx, 1, 'låt 41 finns inte på telefonen: nästa nedladdade');
  assert.equal(M.nowPlaying.get().error, '');
  assert.ok(list().sources[list().currentIndex].uri.endsWith('a3.0.mp3'));
  await until(() => off.listenCount() === 1, 'lyssningen sparad');
  // Nästa: låt 42 finns inte – låt 32 spelas
  M.next(); await tick(20);
  assert.equal(M.nowPlaying.get().idx, 3);
  await until(() => off.listenCount() === 2, 'två lyssningar');
  // Slutet av kön utan fler nedladdade låtar: ett besked i stället för tystnad
  await M.playTracks([stream(43), stream(44)], 0); await tick(20);
  assert.match(M.nowPlaying.get().error, /bara nedladdade låtar/);
  assert.equal(M.nowPlaying.get().playing, false);
  // Nätet tillbaka: lyssningarna skickas med sina starttider och tas bort
  srv.offline = false;
  await off.syncPending();
  assert.deepEqual(srv.plays.map((p) => p.id), [31, 32]);
  assert.ok(srv.plays.every((p) => p.at >= t0 - 1 && p.at <= t0 + 60), 'starttiden i Unix-sekunder');
  assert.equal(off.listenCount(), 0);
  // Sparas mellan starter av appen
  srv.offline = true;
  await M.playTracks([a], 0); await tick(20);
  await until(() => off.listenCount() === 1);
  await tick(10);
  off.closeScope(); off.openScope('srvM', { id: 1, name: 'Anna' });
  assert.equal(off.listenCount(), 1, 'finns kvar efter omstart');
  srv.offline = false; srv.plays.length = 0;
  await off.syncPending();
  assert.deepEqual(srv.plays.map((p) => p.id), [31]);
});

test('music.ts: skärmtid för nedladdad musik räknas i telefonen och stoppar när tiden är slut', { skip }, async () => {
  await fresh();
  srv.offline = true;
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    off.noteScreen({ limited: true, day: c.localDay(new Date()), daily: 60, extra: 0, used: 3570, remaining: 30, from: null, until: null, audio: true });
    const [a, b] = ALB();
    await M.playTracks([a, b], 0);
    const l = list();
    l.play(); l.status({ playing: true });
    assert.equal(M.nowPlaying.get().playing, true);
    assert.equal(off.screenGate(true).left, 30);
    now += 20000; l.at = 20; l.status({ playing: true });
    assert.equal(off.screenGate(true).left, 10, '20 s räknade i telefonen');
    assert.equal(M.nowPlaying.get().playing, true);
    now += 16000; l.at = 36; l.status({ playing: true });
    assert.equal(M.nowPlaying.get().playing, false, 'tiden är slut: spelaren pausas');
    assert.match(M.nowPlaying.get().stopped, /Tiden är slut för i dag/);
    assert.equal(l.playing, false);
    // En ny nedladdad låt startar inte heller
    const lists = F.audioState.playlists.length;
    await M.playTracks([b], 0);
    assert.equal(F.audioState.playlists.length, lists, 'ingen spelarlista skapas');
    assert.equal(M.nowPlaying.get().playing, false);
    assert.match(M.nowPlaying.get().stopped, /Tiden är slut/);
    // Ingen skärmtid för ljud: inget räknas och inget stoppas
    off.noteScreen({ limited: true, day: c.localDay(new Date()), daily: 60, extra: 0, used: 3570, remaining: 30, from: null, until: null, audio: false });
    await M.playTracks([a], 0);
    const l2 = list(); l2.play(); l2.status({ playing: true });
    now += 60000; l2.status({ playing: true });
    assert.equal(M.nowPlaying.get().playing, true);
  } finally { Date.now = realNow; }
  // Paus räknar det som spelats fram till pausen, och tiden lämnas in när nätet är tillbaka
  await fresh();
  srv.offline = true;
  off.noteScreen({ limited: true, day: c.localDay(new Date()), daily: 60, extra: 0, used: 0, remaining: 3600, from: null, until: null, audio: true });
  const sent = [];
  const before = off.screenGate(true).left;
  Date.now = () => now;
  try {
    await M.playTracks([ALB()[0]], 0);
    const l = list(); l.play(); l.status({ playing: true });
    now += 10000; l.status({ playing: true }); // under 15 s: inte räknat än
    assert.equal(off.screenGate(true).left, before);
    M.pause();
    assert.equal(off.screenGate(true).left, before - 10, 'pausen räknar de 10 sekunderna');
  } finally { Date.now = realNow; }
  srv.offline = false;
  F.fsState.api = async (p, o) => { if (p === '/api/screentime/offline') sent.push(...o.body.entries); return routes(p, o); };
  await off.syncPending();
  assert.ok(sent.some((e) => e.audio === true && e.seconds >= 10), 'lämnas in som ljud');
  F.fsState.api = routes;
  M.reset(false);
});
