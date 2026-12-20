// Skanningen av musik, ljudböcker, e-böcker, poddar, avsnitt, NFO och foton: omdöpta filer och mappar tar över raden
// (position, betyg och bokmärken följer med), samlingsskivor och "feat."-låtar blir ett album, redan dolda böcker
// stoppar inte att nya försvunna döljs, poddavsnitt utan <guid> blir inga dubbletter, en borttagen NFO lämnar inte
// kvar sina värden och en fil som inte är en bild blir inget foto. Kräver ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { epub } from './helpers/ebook-fixtures.js';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-omdopt-'));
const MEDIA = path.join(ROOT, 'media');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  MUSIC_LOUDNESS: '0', MUSIC_SONIC: '0', MUSIC_GAPLESS: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', TMDB_API_KEY: '', HEALTH: '0',
  CREDITS_PER_SCAN: '0', DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
const MUSIK = path.join(MEDIA, 'Musik'), BOCKER = path.join(MEDIA, 'Ljudböcker'), EBOK = path.join(MEDIA, 'E-böcker');
const SERIER = path.join(MEDIA, 'Serier'), FILMER = path.join(MEDIA, 'Filmer'), FOTON = path.join(MEDIA, 'Foton');
for (const d of [MUSIK, BOCKER, EBOK, SERIER, FILMER, FOTON]) fs.mkdirSync(d, { recursive: true });

const D = await import('../server/db.js');
const music = await import('../server/music.js');
const books = await import('../server/audiobooks.js');
const ebooks = await import('../server/ebooks.js');
const pods = await import('../server/podcasts.js');
const scanner = await import('../server/scanner.js');
const photos = await import('../server/photos.js');
await import('../server/app.js'); // skanningens krokar (musik, böcker, foton) och tabellerna
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const quiet = async (fn) => { const ol = console.log, ow = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = ol; console.warn = ow; } };
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const meta = (o) => Object.entries(o).flatMap(([k, v]) => ['-metadata', `${k}=${v}`]);
let freq = 300;
const mp3 = (f, tags, secs = 2) => { fs.mkdirSync(path.dirname(f), { recursive: true }); ff('-f', 'lavfi', '-i', `sine=frequency=${freq += 13}:duration=${secs}`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k', ...meta(tags), f); };
const lib = (name, type, p) => D.get('SELECT * FROM libraries WHERE id=?', Number(D.run('INSERT INTO libraries(name,type,path) VALUES(?,?,?)', name, type, p).lastInsertRowid));
const UID = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna','x',1,0)").lastInsertRowid);
const L = {};
if (hasFfmpeg) {
  L.music = lib('Musik', 'music', MUSIK); L.books = lib('Ljudböcker', 'audiobook', BOCKER); L.ebooks = lib('E-böcker', 'ebook', EBOK);
  L.shows = lib('Serier', 'show', SERIER); L.films = lib('Filmer', 'movie', FILMER); L.photos = lib('Foton', 'photo', FOTON);
}
const albumsOf = (title) => D.all('SELECT al.id, ar.name AS artist, (SELECT COUNT(*) FROM tracks t WHERE t.album_id=al.id) AS n FROM albums al LEFT JOIN artists ar ON ar.id=al.artist_id WHERE al.title=? ORDER BY al.id', title);

t('musik: samlingsskiva utan albumartist (compilation=1) blir ett album, Various Artists', async () => {
  const dir = path.join(MUSIK, 'Samlingar', 'Sommarhits 2021');
  [['Håkan Hellström', 'Låt ett'], ['Laleh', 'Låt två'], ['Veronica Maggio', 'Låt tre']].forEach(([artist, title], i) =>
    mp3(path.join(dir, `0${i + 1}.mp3`), { title, artist, album: 'Sommarhits 2021', track: String(i + 1), compilation: '1' }));
  await quiet(() => music.scanMusic(L.music, { warnings: [] }));
  assert.deepEqual(albumsOf('Sommarhits 2021').map(a => [a.artist, a.n]), [['Various Artists', 3]]);
  // Spårartisten finns kvar på låten
  assert.deepEqual(D.all("SELECT ar.name FROM tracks t JOIN artists ar ON ar.id=t.artist_id WHERE t.path LIKE '%Sommarhits%' ORDER BY t.track_no").map(r => r.name),
    ['Håkan Hellström', 'Laleh', 'Veronica Maggio']);
  assert.equal(music.isCompilation({ tcmp: '1' }), true); assert.equal(music.isCompilation({ compilation: '0' }), false);
});

t('musik: en "feat."-låt utan albumartist hamnar i samma album som de andra i mappen', async () => {
  const dir = path.join(MUSIK, 'ABBA', 'Arrival');
  // Låten med feat. först i mappen (läses först), sedan de vanliga
  mp3(path.join(dir, '01 Why.mp3'), { title: 'Why', artist: 'ABBA feat. Björn', album: 'Arrival', track: '1' });
  mp3(path.join(dir, '02 Dancing Queen.mp3'), { title: 'Dancing Queen', artist: 'ABBA', album: 'Arrival', track: '2' });
  mp3(path.join(dir, '03 Money.mp3'), { title: 'Money, Money, Money', artist: 'ABBA', album: 'Arrival', track: '3' });
  // Samlingsskiva utan compilation-flagga och utan albumartist: samma mapp och titel → ett album
  const mix = path.join(MUSIK, 'Blandat', 'Fest');
  mp3(path.join(mix, '01.mp3'), { title: 'A', artist: 'Robyn', album: 'Fest', track: '1' });
  mp3(path.join(mix, '02.mp3'), { title: 'B', artist: 'Kent', album: 'Fest', track: '2' });
  await quiet(() => music.scanMusic(L.music, { warnings: [] }));
  assert.deepEqual(albumsOf('Arrival').map(a => [a.artist, a.n]), [['ABBA', 3]]);
  assert.equal(albumsOf('Fest').length, 1, 'samma mapp och albumtitel blir ett album');
  assert.equal(albumsOf('Fest')[0].n, 2);
  assert.equal(music.mainArtist('Daft Punk; Pharrell Williams'), 'Daft Punk');
  assert.equal(music.mainArtist('Avicii (feat. Aloe Blacc)'), 'Avicii');
  assert.equal(music.mainArtist('Simon & Garfunkel'), 'Simon & Garfunkel', '& delas inte');
});

t('musik: omdöpt låtfil behåller betyg, Subsonic-bokmärke, låttext, favorit och spellista', async () => {
  const old = path.join(MUSIK, 'ABBA', 'Arrival', '03 Money.mp3');
  const id = D.get('SELECT id FROM tracks WHERE path=?', old).id, now = D.now();
  D.run('INSERT INTO track_ratings(user_id,track_id,value,updated) VALUES(?,?,?,?)', UID, id, 8, now);
  D.run('INSERT INTO subsonic_bookmarks(user_id,track_id,position,created,changed) VALUES(?,?,?,?,?)', UID, id, 4000, now, now);
  D.run('INSERT INTO track_lyrics(track_id,state,fetched,lyrics) VALUES(?,?,?,?)', id, 1, now, 'Money, money, money');
  D.run('INSERT INTO favorites(user_id,track_id) VALUES(?,?)', UID, id);
  const pl = Number(D.run('INSERT INTO playlists(user_id,name,created) VALUES(?,?,?)', UID, 'Lista', now).lastInsertRowid);
  D.run('INSERT INTO playlist_items(playlist_id,track_id,pos) VALUES(?,?,0)', pl, id);
  fs.renameSync(old, path.join(path.dirname(old), '03 - Money, Money, Money.mp3'));
  await quiet(() => music.scanMusic(L.music, { warnings: [] }));
  const nu = D.get('SELECT id FROM tracks WHERE path=?', path.join(path.dirname(old), '03 - Money, Money, Money.mp3')).id;
  assert.notEqual(nu, id);
  assert.equal(D.get('SELECT id FROM tracks WHERE id=?', id), undefined, 'den gamla raden är borta');
  assert.equal(D.get('SELECT value FROM track_ratings WHERE user_id=? AND track_id=?', UID, nu)?.value, 8, 'betyget följer med');
  assert.equal(D.get('SELECT position FROM subsonic_bookmarks WHERE user_id=? AND track_id=?', UID, nu)?.position, 4000, 'bokmärket följer med');
  assert.equal(D.get('SELECT lyrics FROM track_lyrics WHERE track_id=?', nu)?.lyrics, 'Money, money, money');
  assert.ok(D.get('SELECT 1 FROM favorites WHERE user_id=? AND track_id=?', UID, nu));
  assert.equal(D.get('SELECT track_id FROM playlist_items WHERE playlist_id=?', pl).track_id, nu);
});

const bookDir = (n) => path.join(BOCKER, `Författare ${n}`, `Bok ${n}`);
const bookKey = (n) => D.get('SELECT id, missing_since FROM books WHERE title=?', `Bok ${n}`);
t('ljudböcker: omdöpt mapp (nytt namn, samma filer) tar över raden med position och bokmärke', async () => {
  for (let n = 1; n <= 6; n++) mp3(path.join(bookDir(n), `Bok ${n}.mp3`), { title: `Bok ${n}`, album: `Bok ${n}`, artist: `Författare ${n}` }, 2 + n);
  await quiet(() => books.scanBooks(L.books, { warnings: [] }));
  const id = bookKey(1).id;
  D.run('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,?,?)', UID, id, 4, 0, D.now());
  D.run('INSERT INTO bookmarks(user_id,book_id,position,note,created) VALUES(?,?,?,?,?)', UID, id, 2, 'Märke', D.now());
  const nyDir = path.join(BOCKER, 'Forfattare 1', 'Bok 1 (oforkortad)');
  fs.mkdirSync(path.dirname(nyDir), { recursive: true });
  fs.renameSync(bookDir(1), nyDir);
  await quiet(() => books.scanBooks(L.books, { warnings: [] }));
  assert.equal(D.get('SELECT COUNT(*) AS n FROM books').n, 6, 'ingen dubblett');
  assert.equal(D.get('SELECT id FROM books WHERE key=?', nyDir)?.id, id, 'samma id');
  assert.equal(bookKey(1).missing_since, null);
  assert.equal(D.get('SELECT position FROM book_progress WHERE book_id=?', id).position, 4);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM bookmarks WHERE book_id=?', id).n, 1);
});

t('ljudböcker: böcker som redan är dolda räknas inte i raderingsskyddet – en ny försvunnen bok döljs', async () => {
  const away = path.join(ROOT, 'bortflyttat');
  fs.mkdirSync(away, { recursive: true });
  // Två böcker försvinner (döljs), sedan en tredje: 3 av 6 saknas, men bara 1 av de 4 synliga är ny
  for (const n of [2, 3]) fs.renameSync(path.dirname(bookDir(n)), path.join(away, `Författare ${n}`));
  await quiet(() => books.scanBooks(L.books, { warnings: [] }));
  for (const n of [2, 3]) assert.ok(bookKey(n).missing_since > 0, `bok ${n} döljs`);
  fs.renameSync(path.dirname(bookDir(4)), path.join(away, 'Författare 4'));
  const st = { warnings: [] };
  await quiet(() => books.scanBooks(L.books, st));
  assert.ok(bookKey(4).missing_since > 0, 'bok 4 döljs också');
  assert.ok(!st.warnings.some(w => /Inga ljudböcker/.test(w)), JSON.stringify(st.warnings));
  // Mer än hälften av de synliga på en gång stoppas fortfarande
  for (const n of [5, 6]) fs.renameSync(path.dirname(bookDir(n)), path.join(away, `Författare ${n}`));
  mp3(path.join(BOCKER, 'Ny', 'Bok 7', 'Bok 7.mp3'), { title: 'Bok 7', album: 'Bok 7' }); // så att mappen inte är tom
  D.run('UPDATE books SET missing_since=NULL WHERE title=?', 'Bok 4');
  fs.renameSync(path.join(away, 'Författare 4'), path.dirname(bookDir(4)));
  fs.rmSync(path.dirname(bookDir(4)), { recursive: true });
  const st2 = { warnings: [] };
  await quiet(() => books.scanBooks(L.books, st2));
  assert.ok(st2.warnings.some(w => /Inga ljudböcker doldes eller togs bort: 3 av 4 böcker saknas/.test(w)), JSON.stringify(st2.warnings));
  assert.equal(bookKey(5).missing_since, null, 'skyddet stoppade');
});

t('e-böcker: omdöpt fil (nytt namn, samma storlek) behåller id och läsposition', async () => {
  fs.writeFileSync(path.join(EBOK, 'Manual.epub'), epub({ title: 'Bruksanvisning' }));
  fs.writeFileSync(path.join(EBOK, 'Annan.epub'), epub({ title: 'Annan bok', chapters: [{ title: 'Ett', body: 'Kort.' }] }));
  await quiet(() => ebooks.scanEbooks(L.ebooks));
  const id = D.get("SELECT id FROM ebooks WHERE path LIKE '%Manual.epub'").id;
  ebooks.saveProgress(UID, id, { locator: { href: 'kap1.xhtml' }, percent: 0.5 });
  fs.renameSync(path.join(EBOK, 'Manual.epub'), path.join(EBOK, 'Bruksanvisning Ikea.epub'));
  await quiet(() => ebooks.scanEbooks(L.ebooks));
  assert.equal(D.get("SELECT id FROM ebooks WHERE path LIKE '%Bruksanvisning Ikea.epub'")?.id, id);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM ebooks').n, 2, 'ingen dubblett');
  assert.equal(D.get('SELECT percent FROM ebook_progress WHERE ebook_id=?', id).percent, 0.5);
});

t('poddar: avsnitt utan <guid> vars adress ändras, och flöden som tappar <guid>, blir inga dubbletter', async () => {
  let feed = '';
  const port = await freePort(1);
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'application/rss+xml' }); r.end(feed); });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${port}`;
  const make = (sig, guids = true) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Podden</title>
<item><title>Utan guid</title><pubDate>Fri, 09 Oct 2026 06:00:00 GMT</pubDate><enclosure url="${base}/utan.mp3?sig=${sig}" type="audio/mpeg"/></item>
<item><title>Avsnitt 2</title>${guids ? '<guid>ep2</guid>' : ''}<pubDate>Thu, 08 Oct 2026 06:00:00 GMT</pubDate><enclosure url="${base}/2.mp3" type="audio/mpeg"/></item>
<item><title>Avsnitt 1</title>${guids ? '<guid>ep1</guid>' : ''}<pubDate>Wed, 07 Oct 2026 06:00:00 GMT</pubDate><enclosure url="${base}/1.mp3?sig=${sig}" type="audio/mpeg"/></item>
</channel></rss>`;
  process.env.PODCAST_ALLOW_PRIVATE = '1';
  D.setSetting('podcast_keep', '0');
  try {
    feed = make('A');
    const id = await pods.subscribe(`${base}/feed`, { id: UID });
    const eps = () => D.all('SELECT id, title, url FROM podcast_episodes WHERE podcast_id=? ORDER BY published DESC', id);
    const first = eps();
    assert.equal(first.length, 3);
    for (const sig of ['B', 'C']) { feed = make(sig); await pods.refresh(id); }
    assert.deepEqual(eps().map(e => e.id), first.map(e => e.id), 'samma avsnitt (samma id)');
    assert.match(eps()[0].url, /sig=C$/, 'adressen uppdateras');
    // guid-taggarna tas bort ur flödet (och titeln rättas): fortfarande tre avsnitt
    feed = make('D', false).replace('<title>Avsnitt 2</title>', '<title>Avsnitt 2 (rättad titel)</title>');
    await pods.refresh(id);
    assert.deepEqual(eps().map(e => e.title), ['Utan guid', 'Avsnitt 2 (rättad titel)', 'Avsnitt 1']);
    assert.deepEqual(eps().map(e => e.id), first.map(e => e.id));
    pods.unsubscribe(id);
  } finally { delete process.env.PODCAST_ALLOW_PRIVATE; srv.close(); }
});

t('avsnitt: omdöpt fil med avsnittstitel i namnet ersätter platshållaren "Avsnitt N"', async () => {
  const put = (rel, size) => { const f = path.join(SERIER, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size, 1)); return f; };
  put('Breaking Bad (2008)/Season 01/Breaking.Bad.S01E01.mkv', 1500);
  const f2 = put('Breaking Bad (2008)/Season 01/Breaking.Bad.S01E02.mkv', 1600);
  await quiet(() => scanner.scan(L.shows.id));
  const id = D.get('SELECT id, title FROM items WHERE path=?', f2);
  assert.equal(id.title, 'Avsnitt 2');
  // Administratörens titel på avsnitt 1 skrivs inte över
  const e1 = D.get("SELECT id FROM items WHERE path LIKE '%S01E01.mkv'").id;
  D.run("UPDATE items SET title='Egen titel', match_locked=1 WHERE id=?", e1);
  const nu = path.join(path.dirname(f2), 'Breaking Bad - 1x02 - Cats in the Bag.mkv');
  fs.renameSync(f2, nu);
  fs.renameSync(path.join(path.dirname(f2), 'Breaking.Bad.S01E01.mkv'), path.join(path.dirname(f2), 'Breaking Bad - 1x01 - Pilot.mkv'));
  await quiet(() => scanner.scan(L.shows.id));
  assert.deepEqual({ ...D.get('SELECT id, title FROM items WHERE path=?', nu) }, { id: id.id, title: 'Cats in the Bag' });
  assert.equal(D.get('SELECT title FROM items WHERE id=?', e1).title, 'Egen titel');
});

t('NFO borttagen utan TMDB: NFO:ns år, handling och genre tas bort (inte en blandning)', async () => {
  const dir = path.join(FILMER, 'Med NFO');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'movie.mkv'), Buffer.alloc(2000, 1));
  fs.writeFileSync(path.join(dir, 'movie.nfo'), '<movie><title>Jakten på NFO</title><year>1999</year><plot>Filmplot från NFO.</plot><genre>Äventyr</genre><studio>Studio X</studio><mpaa>Sweden:15</mpaa></movie>');
  await quiet(() => scanner.scan(L.films.id));
  const row = () => D.get("SELECT id, title, year, overview, genres, studio, age FROM items WHERE path LIKE '%Med NFO%movie.mkv'");
  assert.equal(row().title, 'Jakten på NFO'); assert.equal(row().year, 1999); assert.equal(row().age, 15);
  fs.rmSync(path.join(dir, 'movie.nfo'));
  await quiet(() => scanner.scan(L.films.id));
  const r = row();
  assert.notEqual(r.title, 'Jakten på NFO');
  assert.equal(r.year, null); assert.equal(r.overview, null); assert.equal(r.genres, null); assert.equal(r.studio, null);
  assert.equal(r.age, 15, 'åldersgränsen behålls (barnspärren släpper inte titeln)');
});

t('foton: en fil som inte är en bild blir inget foto, och en sådan rad från en äldre version tas bort', async () => {
  const dir = path.join(FOTON, '2024');
  fs.mkdirSync(dir, { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240', '-frames:v', '1', path.join(dir, 'IMG_0001.jpg'));
  ff('-f', 'lavfi', '-i', 'color=c=green:s=200x100', '-frames:v', '1', path.join(dir, 'IMG_0002.png'));
  fs.writeFileSync(path.join(dir, 'trasig.jpg'), 'not an image');
  const res = await quiet(() => photos.scanPhotos(L.photos));
  assert.equal(res.notImages, 1);
  assert.deepEqual(D.all('SELECT name FROM photos ORDER BY name').map(r => r.name), ['IMG_0001.jpg', 'IMG_0002.png']);
  // En äldre version sparade den med storlek saknas: nästa skanning tar bort raden
  const st = fs.statSync(path.join(dir, 'trasig.jpg'));
  D.run(`INSERT INTO photos(kind,format,taken,orientation,folder,name,size,mtime,day,md,library_id,path,added) VALUES('image','jpg',0,1,'2024','trasig.jpg',?,?,'1970-01-01','01-01',?,?,0)`,
    st.size, Math.floor(st.mtimeMs / 1000), L.photos.id, path.join(dir, 'trasig.jpg'));
  await quiet(() => photos.scanPhotos(L.photos));
  assert.deepEqual(D.all('SELECT name FROM photos ORDER BY name').map(r => r.name), ['IMG_0001.jpg', 'IMG_0002.png']);
  // En riktig JPEG vars storlek inte går att läsa ur början sparas en gång – sedan inte om vid varje skanning
  fs.writeFileSync(path.join(dir, 'utan-storlek.jpg'), Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0]), Buffer.alloc(40, 7)]));
  assert.equal((await quiet(() => photos.scanPhotos(L.photos))).changed, 1);
  assert.equal(D.get("SELECT width FROM photos WHERE name='utan-storlek.jpg'")?.width, null);
  assert.equal((await quiet(() => photos.scanPhotos(L.photos))).changed, 0, 'oförändrad fil läses men sparas inte om');
});
