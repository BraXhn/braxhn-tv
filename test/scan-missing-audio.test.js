// Musik, ljudböcker och e-böcker vars filer är borta en stund: samma regel som för filmer och avsnitt
// (test/scan-missing.test.js). Förut tog skanningen bort låtar, böcker och e-böcker direkt när färre än hälften av
// filerna saknades, och spellistor, favoriter, lyssningar, betyg, bokposition, bokmärken och läsposition följde med
// (ON DELETE CASCADE). Nu står raden kvar dold (missing_since), syns igen med samma id när filen kommer tillbaka – på
// samma plats eller flyttad (samma storlek och filnamn) – och tas bort först efter missing_keep_days eller i Hälsokontrollen.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { epub } from './helpers/ebook-fixtures.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-saknade-ljud-'));
const MEDIA = path.join(ROOT, 'media'), AWAY = path.join(ROOT, 'bortflyttat');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  MUSIC_LOUDNESS: '0', MUSIC_SONIC: '0', MUSIC_GAPLESS: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', TMDB_API_KEY: '', HEALTH: '0',
  DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
const MUSIK = path.join(MEDIA, 'Musik'), BOCKER = path.join(MEDIA, 'Ljudböcker'), EBOK = path.join(MEDIA, 'E-böcker');
fs.mkdirSync(MEDIA, { recursive: true });

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const music = await import('../server/music.js');
const books = await import('../server/audiobooks.js');
const ebooks = await import('../server/ebooks.js');
const { parseQuery } = await import('../server/search.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const quiet = async (fn) => { const ol = console.log, ow = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = ol; console.warn = ow; } };
const LAN = { 'x-forwarded-for': '192.168.1.20' };
const PW = 'Långt-lösen-123!';
const UID = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna',?,1,0)", await auth.hashPw(PW)).lastInsertRowid);
const tok = auth.createSession(UID, 'app');
async function req(p, { method = 'GET', body } = {}) {
  const h = { ...LAN, authorization: `Bearer ${tok}` };
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
let subPw = '';
async function rest(method, params = {}) {
  const s = crypto.randomBytes(6).toString('hex');
  const q = new URLSearchParams({ u: 'anna', t: crypto.createHash('md5').update(subPw + s).digest('hex'), s, v: '1.16.1', c: 'test', f: 'json' });
  for (const [k, v] of Object.entries(params)) for (const x of [].concat(v)) q.append(k, String(x));
  const j = (await (await fetch(`${B}/rest/${method}?${q}`, { headers: LAN })).json())['subsonic-response'];
  assert.equal(j.status, 'ok', `${method}: ${JSON.stringify(j.error)}`);
  return j;
}
const moveFile = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(from, to); };
const away = (f) => moveFile(f, path.join(AWAY, path.relative(MEDIA, f)));
const back = (f) => moveFile(path.join(AWAY, path.relative(MEDIA, f)), f);
const lib = (id) => D.get('SELECT * FROM libraries WHERE id=?', id);
const scanAll = async () => {
  const st = { warnings: [] };
  await quiet(async () => { await music.scanMusic(lib(S.music), st); await books.scanBooks(lib(S.books), st); await ebooks.scanEbooks(lib(S.ebooks), st); });
  return st;
};
const S = {};

// ---------- biblioteken: 5 artister med 2 låtar var, 5 ljudböcker, 5 e-böcker ----------
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const meta = (o) => Object.entries(o).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
const song = (a, n) => path.join(MUSIK, `Artist ${a}`, `Album ${a}`, `0${n} - Låt ${a}${n}.mp3`);
const book = (n) => path.join(BOCKER, `Bok ${n}`, `Bok ${n}.mp3`);
const ebook = (n) => path.join(EBOK, `E-bok ${n}.epub`);
if (hasFfmpeg) {
  let d = 1;
  for (let a = 1; a <= 5; a++) for (let n = 1; n <= 2; n++) {
    fs.mkdirSync(path.dirname(song(a, n)), { recursive: true });
    ff('-f', 'lavfi', '-i', `sine=frequency=${300 + a * 40 + n * 7}:duration=${d++}`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
      ...meta({ title: `Låt ${a}${n}`, artist: `Artist ${a}`, album: `Album ${a}`, track: String(n), genre: 'Pop' }), song(a, n));
  }
  for (let n = 1; n <= 5; n++) {
    fs.mkdirSync(path.dirname(book(n)), { recursive: true });
    ff('-f', 'lavfi', '-i', `sine=frequency=${200 + n * 30}:duration=${40 + n}`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
      ...meta({ title: `Bok ${n}`, album: `Bok ${n}`, artist: `Författare ${n}` }), book(n));
  }
  fs.mkdirSync(EBOK, { recursive: true });
  for (let n = 1; n <= 5; n++) fs.writeFileSync(ebook(n), epub({ title: `E-bok ${n}`, author: `Skribent ${n}` }));
  S.music = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", MUSIK).lastInsertRowid);
  S.books = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook',?)", BOCKER).lastInsertRowid);
  S.ebooks = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('E-böcker','ebook',?)", EBOK).lastInsertRowid);
}
const trackId = (f) => D.get('SELECT id FROM tracks WHERE path=?', f)?.id;
const albumId = (a) => D.get('SELECT id FROM albums WHERE title=?', `Album ${a}`)?.id;
const artistId = (a) => D.get('SELECT id FROM artists WHERE name=?', `Artist ${a}`)?.id;
const bookId = (n) => D.get('SELECT id FROM books WHERE key=?', path.dirname(book(n)))?.id;
const ebookId = (n) => D.get('SELECT id FROM ebooks WHERE path=?', ebook(n))?.id;
// Familjens historik per sort
const musicHistory = () => ({
  playlist: D.all('SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos', S.pl).map(r => r.track_id),
  favorites: D.all('SELECT track_id FROM favorites WHERE user_id=? ORDER BY track_id', UID).map(r => r.track_id),
  plays: D.all('SELECT track_id, ts FROM track_plays WHERE user_id=? ORDER BY ts', UID).map(r => ({ ...r })),
  ratings: D.all('SELECT track_id, value FROM track_ratings WHERE user_id=? ORDER BY track_id', UID).map(r => ({ ...r })),
  albumStars: D.all('SELECT album_id FROM album_stars WHERE user_id=?', UID).map(r => r.album_id),
  bookmarks: D.all('SELECT track_id, position FROM subsonic_bookmarks WHERE user_id=?', UID).map(r => ({ ...r }))
});
const bookHistory = () => ({
  progress: D.all('SELECT book_id, position, finished FROM book_progress WHERE user_id=? ORDER BY book_id', UID).map(r => ({ ...r })),
  bookmarks: D.all('SELECT book_id, position, note FROM bookmarks WHERE user_id=? ORDER BY id', UID).map(r => ({ ...r }))
});
const ebookHistory = () => ({
  progress: D.all('SELECT ebook_id, percent, locator FROM ebook_progress WHERE user_id=? ORDER BY ebook_id', UID).map(r => ({ ...r })),
  marks: D.all('SELECT ebook_id, kind, locator FROM ebook_marks WHERE user_id=? ORDER BY id', UID).map(r => ({ ...r }))
});

t('förberedelse: skanning och familjens historik (spellista, favorit, lyssningar, betyg, bokposition, läsposition)', async () => {
  await scanAll();
  assert.equal(D.get('SELECT COUNT(*) AS n FROM tracks').n, 10);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM books').n, 5);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM ebooks').n, 5);
  S.t = {};
  for (let a = 1; a <= 5; a++) for (let n = 1; n <= 2; n++) S.t[`${a}${n}`] = trackId(song(a, n));
  S.al = Object.fromEntries([1, 2, 3, 4, 5].map(a => [a, albumId(a)]));
  S.ar = Object.fromEntries([1, 2, 3, 4, 5].map(a => [a, artistId(a)]));
  S.b = Object.fromEntries([1, 2, 3, 4, 5].map(n => [n, bookId(n)]));
  S.e = Object.fromEntries([1, 2, 3, 4, 5].map(n => [n, ebookId(n)]));
  const now = D.now();
  // Spellistan blandar låtar som kommer att saknas (21, 32) med låtar som finns (11, 12)
  S.pl = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Blandat', trackIds: [S.t[11], S.t[21], S.t[32], S.t[12]] } })).data.id;
  assert.ok(S.pl);
  for (const id of [S.t[21], S.t[11]]) assert.equal((await req(`/api/music/tracks/${id}/favorite`, { method: 'POST', body: { on: true } })).status, 200);
  D.run('INSERT INTO track_plays(user_id,track_id,ts) VALUES(?,?,?)', UID, S.t[32], now - 100);
  D.run('INSERT INTO track_plays(user_id,track_id,ts) VALUES(?,?,?)', UID, S.t[22], now - 50);
  D.run('INSERT INTO track_ratings(user_id,track_id,value,updated) VALUES(?,?,?,?)', UID, S.t[22], 8, now);
  D.run('INSERT INTO album_stars(user_id,album_id,created) VALUES(?,?,?)', UID, S.al[2], now);
  D.run('INSERT INTO subsonic_bookmarks(user_id,track_id,position,created,changed) VALUES(?,?,?,?,?)', UID, S.t[32], 5000, now, now);
  // Ljudböcker 2 och 4 påbörjade (med bokmärke), e-böcker 2 och 4 halvlästa
  for (const n of [2, 4]) {
    D.run('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,?,?)', UID, S.b[n], 20 + n, 0, now - n);
    D.run('INSERT INTO bookmarks(user_id,book_id,position,note,created) VALUES(?,?,?,?,?)', UID, S.b[n], 10 + n, `Märke ${n}`, now);
    ebooks.saveProgress(UID, S.e[n], { locator: { href: 'kap1.xhtml', p: n }, percent: 40 + n });
    ebooks.addMark(UID, S.e[n], { kind: 'bookmark', locator: { href: 'kap1.xhtml' } });
  }
  S.music0 = musicHistory(); S.books0 = bookHistory(); S.ebooks0 = ebookHistory();
  assert.equal(S.music0.playlist.length, 4);
  assert.equal(books.continueBooks(UID).length, 0, 'under 30 s räknas inte – sätt en längre position');
  for (const n of [2, 4]) D.run('UPDATE book_progress SET position=? WHERE user_id=? AND book_id=?', 35, UID, S.b[n]);
  S.books0 = bookHistory();
  assert.equal(books.continueBooks(UID).length, 2);
  subPw = (await req('/api/me/subsonic', { method: 'POST', body: { password: PW } })).data.password;
  assert.ok(subPw, 'app-lösenord för Subsonic');
});

// 40 %: hela Artist 2 (album och artist blir tomma), låt 32 och 51; ljudböcker 2 och 4; e-böcker 2 och 4
const goneSongs = () => [song(2, 1), song(2, 2), song(3, 2), song(5, 1)];
const goneIds = () => [S.t[21], S.t[22], S.t[32], S.t[51]];

t('40 % av låtarna och böckerna borta: raderna och familjens historik finns kvar, men döljs överallt', async () => {
  for (const f of goneSongs()) away(f);
  for (const n of [2, 4]) { away(book(n)); away(ebook(n)); }
  const st = await scanAll();
  for (const id of goneIds()) assert.ok(D.get('SELECT missing_since FROM tracks WHERE id=?', id)?.missing_since > 0, `låt ${id} finns kvar som saknad`);
  for (const n of [2, 4]) {
    assert.ok(D.get('SELECT missing_since FROM books WHERE id=?', S.b[n])?.missing_since > 0, `ljudbok ${n} finns kvar`);
    assert.ok(D.get('SELECT missing_since FROM ebooks WHERE id=?', S.e[n])?.missing_since > 0, `e-bok ${n} finns kvar`);
  }
  assert.deepEqual(musicHistory(), S.music0, 'spellista, favoriter, lyssningar, betyg, stjärnor och bokmärken finns kvar');
  assert.deepEqual(bookHistory(), S.books0, 'bokposition och bokmärken finns kvar');
  assert.deepEqual(ebookHistory(), S.ebooks0, 'läsposition och bokmärken finns kvar');
  assert.ok(st.warnings.some(w => /Musik: 4 låtar hittades inte/.test(w)), JSON.stringify(st.warnings));
  assert.ok(st.warnings.some(w => /Ljudböcker: 2 ljudböcker hittades inte/.test(w)), JSON.stringify(st.warnings));
  assert.ok(D.get('SELECT missing_since FROM albums WHERE id=?', S.al[2]).missing_since > 0, 'albumet utan låtar märks som saknat');
  assert.equal(D.get('SELECT missing_since FROM albums WHERE id=?', S.al[3]).missing_since, null, 'albumet med en låt kvar syns');

  // Musik i webben: album, artister, sökning, startsidan och spellistan
  const albums = (await req(`/api/music/${S.music}/albums`)).data;
  assert.deepEqual(albums.map(a => a.id).sort(), [S.al[1], S.al[3], S.al[4], S.al[5]].sort(), 'Album 2 visas inte');
  assert.equal(albums.find(a => a.id === S.al[3]).tracks, 1, 'Album 3 räknar bara låten som finns');
  assert.deepEqual((await req(`/api/music/albums/${S.al[3]}`)).data.trackList.map(x => x.id), [S.t[31]]);
  assert.ok(!(await req(`/api/music/${S.music}/artists`)).data.some(a => a.id === S.ar[2]), 'Artist 2 visas inte');
  const hits = (await req(`/api/music/${S.music}/search?q=${encodeURIComponent('Låt 32')}`)).data;
  assert.ok(!hits.tracks.some(x => x.id === S.t[32]), 'låten hittas inte i sökningen');
  assert.ok(!(await req(`/api/music/${S.music}/search?q=${encodeURIComponent('Artist 2')}`)).data.artists.length, 'artisten hittas inte');
  const home = (await req(`/api/music/${S.music}/home`)).data;
  assert.deepEqual(home.favorites.map(x => x.id), [S.t[11]], 'favoriten som saknas visas inte');
  assert.ok(!home.recentAlbums.some(a => a.id === S.al[2]));
  assert.ok(!home.recentlyPlayed.some(a => a.id === S.al[2]), 'Senast spelade visar inte albumet');
  assert.equal(home.stats.tracks, 6);
  assert.equal(home.playlists.find(p => p.id === S.pl).tracks, 2, 'spellistan räknar bara låtarna som finns');
  assert.deepEqual((await req(`/api/music/playlists/${S.pl}`)).data.trackList.map(x => x.id), [S.t[11], S.t[12]]);
  const libs = (await req('/api/libraries')).data;
  assert.equal(libs.find(l => l.id === S.music).count, 4, 'antalet album');
  assert.equal(libs.find(l => l.id === S.books).count, 3, 'antalet ljudböcker');

  // Spellistan sorteras om i webben (bara de synliga skickas): de saknade låtarna står kvar framför samma låt som förut
  assert.equal((await req(`/api/music/playlists/${S.pl}`, { method: 'PUT', body: { trackIds: [S.t[12], S.t[11]] } })).status, 200);
  assert.deepEqual(D.all('SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos', S.pl).map(r => r.track_id), [S.t[21], S.t[32], S.t[12], S.t[11]]);

  // Musikappar (Subsonic): album, artister, sökning, spellistor, stjärnor och bokmärken
  const al2 = (await rest('getAlbumList2', { type: 'alphabeticalByName', size: 50 })).albumList2.album.map(a => a.id);
  assert.ok(!al2.includes('al-' + S.al[2]) && al2.includes('al-' + S.al[3]));
  const arts = (await rest('getArtists')).artists.index.flatMap(i => i.artist).map(a => a.id);
  assert.ok(!arts.includes('ar-' + S.ar[2]) && arts.includes('ar-' + S.ar[1]));
  assert.equal((await rest('getAlbum', { id: 'al-' + S.al[3] })).album.song.length, 1);
  const s3 = (await rest('search3', { query: 'Låt' })).searchResult3;
  assert.ok(!(s3.song || []).some(x => goneIds().map(i => 'tr-' + i).includes(x.id)), 'search3 ger inga saknade låtar');
  const pl = (await rest('getPlaylist', { id: 'pl-' + S.pl })).playlist;
  assert.deepEqual(pl.entry.map(x => x.id), ['tr-' + S.t[12], 'tr-' + S.t[11]]);
  assert.equal(pl.songCount, 2);
  assert.equal((await rest('getPlaylists')).playlists.playlist.find(p => p.id === 'pl-' + S.pl).songCount, 2);
  const starred = (await rest('getStarred2')).starred2;
  assert.deepEqual((starred.song || []).map(x => x.id), ['tr-' + S.t[11]]);
  assert.ok(!(starred.album || []).length, 'stjärnmärkt album som saknas visas inte');
  assert.ok(!((await rest('getBookmarks')).bookmarks.bookmark || []).length, 'bokmärket på en saknad låt visas inte');
  // Appen tar bort första låten i spellistan (index i listan den ser): de saknade står kvar
  await rest('updatePlaylist', { playlistId: 'pl-' + S.pl, songIndexToRemove: 0 });
  assert.deepEqual(D.all('SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos', S.pl).map(r => r.track_id), [S.t[21], S.t[32], S.t[11]]);
  // Appen skriver om hela listan (createPlaylist med playlistId): de saknade står kvar
  await rest('createPlaylist', { playlistId: 'pl-' + S.pl, songId: ['tr-' + S.t[11], 'tr-' + S.t[12]] });
  assert.deepEqual(D.all('SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos', S.pl).map(r => r.track_id), [S.t[21], S.t[32], S.t[11], S.t[12]]);
  S.music0.playlist = [S.t[21], S.t[32], S.t[11], S.t[12]];

  // Ljudböcker: listan, Fortsätt lyssna, sökningen och startsidans hylla
  const bl = (await req(`/api/audiobooks/${S.books}`)).data;
  assert.deepEqual(bl.books.map(b => b.id).sort(), [S.b[1], S.b[3], S.b[5]].sort());
  assert.deepEqual(bl.continue, [], 'Fortsätt lyssna visar inte saknade böcker');
  assert.deepEqual(books.searchBooks(parseQuery('Bok 2'), UID).map(b => b.id).filter(id => id === S.b[2]), []);
  // E-böcker: listan, Fortsätt läsa, nyast, sökningen (OPDS använder samma)
  const L = lib(S.ebooks);
  assert.deepEqual(ebooks.listBooks(L, UID).map(b => b.id).sort(), [S.e[1], S.e[3], S.e[5]].sort());
  assert.equal(ebooks.countBooks(L, UID), 3);
  assert.deepEqual(ebooks.continueReading(UID), []);
  assert.ok(!ebooks.recentBooks(UID).some(b => b.id === S.e[2]));
  assert.deepEqual(ebooks.searchEbooks(parseQuery('E-bok 4'), UID).filter(b => b.id === S.e[4]), []);

  // Hälsokontrollen listar dem per sort
  const h = (await req('/api/admin/health')).data;
  assert.equal(h.gone.count, 8, JSON.stringify(h.gone));
  assert.ok(h.gone.items.some(g => g.kind === 'track' && g.id === S.t[32] && g.title === 'Låt 32'));
  assert.ok(h.gone.items.some(g => g.kind === 'book' && g.id === S.b[2]));
  assert.ok(h.gone.items.some(g => g.kind === 'ebook' && g.id === S.e[4]));
  // En andra skanning ändrar inget
  const since = D.get('SELECT missing_since FROM tracks WHERE id=?', S.t[32]).missing_since;
  await scanAll();
  assert.equal(D.get('SELECT missing_since FROM tracks WHERE id=?', S.t[32]).missing_since, since);
});

t('filerna tillbaka: samma id och allt syns igen', async () => {
  for (const f of goneSongs()) back(f);
  for (const n of [2, 4]) { back(book(n)); back(ebook(n)); }
  await scanAll();
  for (const [k, id] of Object.entries(S.t)) assert.equal(trackId(song(+k[0], +k[1])), id, `låt ${k}: samma id`);
  for (const n of [1, 2, 3, 4, 5]) { assert.equal(bookId(n), S.b[n]); assert.equal(ebookId(n), S.e[n]); }
  assert.equal(albumId(2), S.al[2]); assert.equal(artistId(2), S.ar[2]);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM tracks WHERE missing_since IS NOT NULL').n, 0);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM albums WHERE missing_since IS NOT NULL').n, 0);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM books WHERE missing_since IS NOT NULL').n, 0);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM ebooks WHERE missing_since IS NOT NULL').n, 0);
  assert.deepEqual(musicHistory(), S.music0);
  assert.deepEqual(bookHistory(), S.books0);
  assert.deepEqual(ebookHistory(), S.ebooks0);
  assert.equal((await req(`/api/music/${S.music}/albums`)).data.length, 5);
  assert.deepEqual((await req(`/api/music/playlists/${S.pl}`)).data.trackList.map(x => x.id), S.music0.playlist);
  assert.deepEqual((await req(`/api/music/${S.music}/home`)).data.favorites.map(x => x.id).sort(), [S.t[11], S.t[21]].sort());
  assert.equal((await rest('getPlaylist', { id: 'pl-' + S.pl })).playlist.entry.length, 4);
  assert.equal((await req(`/api/audiobooks/${S.books}`)).data.continue.length, 2);
  assert.equal(ebooks.continueReading(UID).length, 2);
  assert.equal((await req('/api/admin/health')).data.gone.count, 0);
});

t('flyttad låt, ljudbok och e-bok (samma storlek och namn): samma rad och id följer med', async () => {
  const s51 = path.join(MUSIK, 'Flyttat', 'Album 5', path.basename(song(5, 1)));
  moveFile(song(5, 1), s51);
  const b4 = path.join(BOCKER, 'Författare 4', 'Bok 4');
  moveFile(path.dirname(book(4)), b4);
  const e2 = path.join(EBOK, 'Serie', 'E-bok 2.epub');
  moveFile(ebook(2), e2);
  await scanAll();
  assert.equal(trackId(s51), S.t[51], 'låten behåller sitt id');
  assert.equal(D.get('SELECT id FROM books WHERE key=?', b4)?.id, S.b[4], 'ljudboken behåller sitt id');
  assert.equal(D.get('SELECT id FROM ebooks WHERE path=?', e2)?.id, S.e[2], 'e-boken behåller sitt id');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM tracks').n, 10, 'ingen dubblett');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM books').n, 5);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM ebooks').n, 5);
  assert.equal(D.get('SELECT path FROM book_files WHERE book_id=?', S.b[4]).path, path.join(b4, 'Bok 4.mp3'));
  assert.deepEqual(bookHistory(), S.books0);
  assert.deepEqual(ebookHistory(), S.ebooks0);
  assert.deepEqual(musicHistory(), S.music0);
  moveFile(s51, song(5, 1)); moveFile(b4, path.dirname(book(4))); moveFile(e2, ebook(2));
  await scanAll();
  assert.equal(trackId(song(5, 1)), S.t[51]);
});

t('saknade längre än gränsen tas bort, och Ta bort dem nu i Hälsokontrollen tar musik, ljudböcker och e-böcker', async () => {
  away(song(4, 1)); away(song(4, 2)); away(book(3)); away(ebook(3));
  await scanAll();
  assert.equal((await req('/api/admin/health')).data.gone.count, 4);
  // Låt 41 har saknats i 31 dagar: nästa skanning tar bort den
  D.run('UPDATE tracks SET missing_since=? WHERE id=?', D.now() - 31 * 86400, S.t[41]);
  await scanAll();
  assert.equal(D.get('SELECT id FROM tracks WHERE id=?', S.t[41]), undefined, 'låt 41 togs bort efter 30 dagar');
  assert.ok(D.get('SELECT id FROM tracks WHERE id=?', S.t[42]), 'låt 42 står kvar');
  assert.ok(D.get('SELECT id FROM albums WHERE id=?', S.al[4]), 'albumet står kvar (dolt) så länge en låt saknas');
  const r = (await req('/api/admin/health/gone/purge', { method: 'POST', body: {} })).data;
  assert.equal(r.removed, 3);
  assert.equal(D.get('SELECT id FROM tracks WHERE id=?', S.t[42]), undefined);
  assert.equal(D.get('SELECT id FROM albums WHERE id=?', S.al[4]), undefined, 'det tomma albumet tas bort med låtarna');
  assert.equal(D.get('SELECT id FROM artists WHERE id=?', S.ar[4]), undefined, 'och artisten');
  assert.equal(D.get('SELECT id FROM books WHERE id=?', S.b[3]), undefined);
  assert.equal(D.get('SELECT id FROM ebooks WHERE id=?', S.e[3]), undefined);
  assert.equal((await req('/api/admin/health')).data.gone.count, 0);
  // Spellistan och favoriterna i övrigt är orörda
  assert.deepEqual(D.all('SELECT track_id FROM playlist_items WHERE playlist_id=? ORDER BY pos', S.pl).map(r => r.track_id), S.music0.playlist);
});
