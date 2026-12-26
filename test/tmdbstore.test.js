// TMDB-uppgifter sparas högst sex månader (server/tmdbstore.js): förnyelse efter ca fem månader mot en låtsas-TMDB,
// rensning efter sex månader utan nyckel, färska rader rörs inte, och användarnas uppgifter, lokala bilder och
// miniatyrer ur filerna står kvar. Inga riktiga nätanrop och ingen ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

const DAY = 86400;
const hits = [];
let version = 'ny';
const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  hits.push(u.pathname);
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (/^\/t\/p\/\w+\/[\w-]+\.jpg$/.test(u.pathname)) { res.writeHead(200, { 'content-type': 'image/jpeg' }); return res.end(`bild ${path.basename(u.pathname)} ${version}`); }
  if (u.pathname === '/3/movie/603') return json({ id: 603, title: 'The Matrix', original_title: 'The Matrix', overview: `Förnyad beskrivning (${version})`, release_date: '1999-03-31',
    vote_average: 8.7, genres: [{ name: 'Action' }], poster_path: '/matrix.jpg', backdrop_path: null, release_dates: { results: [] },
    credits: { cast: [{ id: 6384, name: 'Keanu Reeves', character: 'Neo', order: 0 }], crew: [] }, videos: { results: [] }, images: { logos: [] } });
  if (u.pathname === '/3/tv/1399') return json({ id: 1399, name: 'Bron', overview: `Serien (${version})`, first_air_date: '2011-09-21', genres: [], poster_path: '/bron.jpg',
    seasons: [{ season_number: 1, episode_count: 2 }], content_ratings: { results: [] }, aggregate_credits: { cast: [] }, videos: { results: [] }, images: { logos: [] } });
  if (u.pathname === '/3/tv/1399/season/1') return json({ episodes: [
    { episode_number: 1, name: 'Del ett', overview: `Avsnitt 1 (${version})`, still_path: '/still1.jpg' },
    { episode_number: 2, name: 'Del två', overview: `Avsnitt 2 (${version})`, still_path: '/still2.jpg' }] });
  if (/^\/3\/tv\/1399\/episode_groups$/.test(u.pathname)) return json({ results: [] });
  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}');
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const FAKE = `http://127.0.0.1:${fake.address().port}`;
after(() => fake.close());

const ROOT = tmpDir('bxtv-tmdbstore-');
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.TMDB_API_URL = FAKE + '/3';
process.env.TMDB_IMAGE_URL = FAKE + '/t/p';
delete process.env.TMDB_API_KEY;
fs.mkdirSync(MEDIA, { recursive: true });
const D = await import('../server/db.js');
const store = await import('../server/tmdbstore.js');
const localMeta = await import('../server/localmeta.js');
const people = await import('../server/people.js');
const { run, get, all, now, setSetting, IMAGES } = D;
fs.mkdirSync(IMAGES, { recursive: true });

const T = now();
const uid = Number(run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna','x',1,?)", T).lastInsertRowid);
const movLib = Number(run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'film')).lastInsertRowid);
const showLib = Number(run("INSERT INTO libraries(name,type,path) VALUES('Serier','show',?)", path.join(MEDIA, 'tv')).lastInsertRowid);
const img = (id, type) => localMeta.imageFile(id, type);
const put = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const age = (f, days) => { const t = new Date((T - days * DAY) * 1000); fs.utimesSync(f, t, t); };
function movie(file, { tmdb = 603, fetched, title = 'The Matrix' } = {}) {
  const id = Number(run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,tmdb_id,meta_done,overview,rating,genres,tagline,poster,cert,age,tmdb_fetched,credits_done,added)
    VALUES(?,?,?,?,1999,?,?,1,'Gammal beskrivning från TMDB',8.1,'["Action"]','Slogan',1,'SE:15',15,?,1,?)`,
    movLib, 'movie', title, title.toLowerCase(), path.join(MEDIA, 'film', file), tmdb, fetched, T).lastInsertRowid);
  put(img(id, 'poster'), 'gammal affisch från TMDB');
  return id;
}

test('migreringen: kolumnerna finns och befintliga personer räknas som hämtade nu', () => {
  const cols = new Set(all('PRAGMA table_info(items)').map(c => c.name));
  assert.ok(cols.has('tmdb_fetched') && cols.has('thumb_tmdb'));
  assert.ok(new Set(all('PRAGMA table_info(collections)').map(c => c.name)).has('fetched'));
  assert.ok(new Set(all('PRAGMA table_info(people)').map(c => c.name)).has('fetched'));
});

test('färska rader rörs inte, äldre än fem månader förnyas från TMDB (även avsnittsbilder), miniatyrer ur filen står kvar', async () => {
  setSetting('tmdb_key', 'testnyckel');
  const fresh = movie('Färsk (1999).mkv', { fetched: T - 10 * DAY });
  const old = movie('The.Matrix.1999.mkv', { fetched: T - 151 * DAY });
  run('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,100,200,1,?)', uid, old, T);
  // Serie med två avsnitt: TMDB:s bild (gammal) och en miniatyr ur filen
  const show = Number(run(`INSERT INTO items(library_id,kind,title,sort_title,src_name,tmdb_id,meta_done,overview,poster,tmdb_fetched,added)
    VALUES(?,'show','Bron','bron','Bron (2011)',1399,1,'Gammal serie',1,?,?)`, showLib, T - 160 * DAY, T).lastInsertRowid);
  put(img(show, 'poster'), 'gammal serieaffisch');
  const ep = (n, tmdbThumb) => {
    const id = Number(run(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,path,meta_done,overview,thumb,thumb_tmdb,added)
      VALUES(?,'episode',?,?,?,1,?,?,1,'Gammalt',1,?,?)`, showLib, show, `Del ${n}`, `del ${n}`, n, path.join(MEDIA, 'tv', 'Bron (2011)', `Bron.S01E0${n}.mkv`), tmdbThumb, T).lastInsertRowid);
    put(img(id, 'thumb'), tmdbThumb ? 'gammal TMDB-bild' : 'ruta ur filen'); age(img(id, 'thumb'), 160);
    return id;
  };
  const e1 = ep(1, 1), e2 = ep(2, 0);
  hits.length = 0;
  const res = await store.maintain({ t: T, gap: 0 });
  assert.equal(res.renewed, 2);
  assert.equal(res.purged, 0);
  // Den färska filmen frågades inte ens efter
  assert.equal(get('SELECT overview FROM items WHERE id=?', fresh).overview, 'Gammal beskrivning från TMDB');
  const m = get('SELECT * FROM items WHERE id=?', old);
  assert.equal(m.overview, 'Förnyad beskrivning (ny)');
  assert.ok(m.tmdb_fetched >= T, 'ny tidsstämpel');
  assert.equal(fs.readFileSync(img(old, 'poster'), 'utf8'), 'bild matrix.jpg ny');
  assert.deepEqual(people.castOf(old).map(p => p.name), ['Keanu Reeves']);
  assert.equal(get('SELECT watched FROM progress WHERE user_id=? AND item_id=?', uid, old).watched, 1);
  // Serien: TMDB:s avsnittsbild hämtades om, miniatyren ur filen rördes inte
  assert.equal(get('SELECT overview FROM items WHERE id=?', show).overview, 'Serien (ny)');
  assert.equal(fs.readFileSync(img(e1, 'thumb'), 'utf8'), 'bild still1.jpg ny');
  assert.equal(fs.readFileSync(img(e2, 'thumb'), 'utf8'), 'ruta ur filen');
  assert.ok(get('SELECT tmdb_fetched FROM items WHERE id=?', show).tmdb_fetched >= T - 60);
  assert.ok(!hits.includes('/3/movie/603') || hits.filter(h => h === '/3/movie/603').length === 1, 'bara den gamla filmen hämtades');
  assert.equal(store.lastRun().last.renewed, 2);
  run('DELETE FROM items WHERE id IN (?,?,?)', fresh, old, show);
});

test('utan nyckel: rensas efter sex månader – användardata, lokala bilder, åldersgräns och TMDB-id står kvar', async () => {
  setSetting('tmdb_key', '');
  const gone = movie('The.Matrix.1999.1080p.mkv', { fetched: T - 190 * DAY });
  const waiting = movie('Väntar (2001).mkv', { fetched: T - 160 * DAY, tmdb: 604, title: 'Väntar från TMDB' });
  // En lokal bakgrund (fanart.jpg bredvid filen) och en uppladdad logotyp ska stå kvar
  run(`UPDATE items SET backdrop=1, logo=1, local_img='{"backdrop":"fanart.jpg"}', img_locked='{"logo":"upload"}' WHERE id=?`, gone);
  put(img(gone, 'backdrop'), 'lokal bakgrund'); put(img(gone, 'logo'), 'egen logotyp');
  run('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,50,200,1,?)', uid, gone, T);
  run('INSERT INTO watchlist(user_id,item_id,added) VALUES(?,?,?)', uid, gone, T);
  people.saveCredits(gone, [{ id: 777, name: 'Carrie-Anne Moss', profile_path: '/cam.jpg', role: 'cast', character: 'Trinity', ord: 0 }]);
  put(people.imageFile(777), 'porträtt');
  // Samling och person som inte förnyats på sex månader
  run("INSERT INTO collections(id,name,overview,poster,backdrop,fetched) VALUES(2344,'Matrix-samlingen','Om samlingen',1,0,?)", T - 200 * DAY);
  put(path.join(IMAGES, 'c2344-poster.jpg'), 'samlingsaffisch');
  run('UPDATE items SET collection_id=2344 WHERE id=?', gone);
  run("INSERT INTO people(id,name,fetched) VALUES(888,'Gammal person',?)", T - 200 * DAY);
  hits.length = 0;
  const res = await store.maintain({ t: T, gap: 0 });
  assert.deepEqual(hits, [], 'inga anrop till TMDB utan nyckel');
  assert.equal(res.purged, 1);
  assert.equal(res.waiting, 1);
  const m = get('SELECT * FROM items WHERE id=?', gone);
  assert.equal(m.title, 'The Matrix', 'titeln från filnamnet');
  assert.equal(m.overview, null); assert.equal(m.rating, null); assert.equal(m.genres, null); assert.equal(m.tagline, null);
  assert.equal(m.collection_id, null); assert.equal(m.tmdb_fetched, null); assert.equal(m.meta_done, 0);
  assert.equal(m.tmdb_id, 603, 'id:t står kvar så att titeln kan hämtas igen');
  assert.equal(m.age, 15, 'åldersgränsen skyddar barnprofilerna');
  assert.equal(m.poster, 0); assert.ok(!fs.existsSync(img(gone, 'poster')), 'TMDB:s affisch borttagen');
  assert.equal(fs.readFileSync(img(gone, 'backdrop'), 'utf8'), 'lokal bakgrund');
  assert.equal(fs.readFileSync(img(gone, 'logo'), 'utf8'), 'egen logotyp');
  assert.equal(m.backdrop, 1); assert.equal(m.logo, 1);
  assert.equal(get('SELECT watched FROM progress WHERE user_id=? AND item_id=?', uid, gone).watched, 1);
  assert.ok(get('SELECT 1 AS x FROM watchlist WHERE user_id=? AND item_id=?', uid, gone));
  assert.deepEqual(people.castOf(gone), []);
  assert.equal(get('SELECT COUNT(*) AS n FROM people WHERE id IN (777, 888)').n, 0);
  assert.ok(!fs.existsSync(people.imageFile(777)));
  assert.equal(get('SELECT COUNT(*) AS n FROM collections WHERE id=2344').n, 0);
  assert.ok(!fs.existsSync(path.join(IMAGES, 'c2344-poster.jpg')));
  // Mellan fem och sex månader utan nyckel: står kvar tills sex månader gått
  const w = get('SELECT * FROM items WHERE id=?', waiting);
  assert.equal(w.overview, 'Gammal beskrivning från TMDB');
  assert.ok(fs.existsSync(img(waiting, 'poster')));
  // Senare omgång när sex månader gått: rensas
  const res2 = await store.maintain({ t: T + 30 * DAY, gap: 0 });
  assert.equal(res2.purged, 1);
  assert.equal(get('SELECT title, overview FROM items WHERE id=?', waiting).title, 'Väntar');
  assert.equal(store.lastRun().total.purged, 2);
});

test('NFO:ns värden kommer tillbaka efter rensningen', async () => {
  const id = movie('Sagan (2010).mkv', { fetched: T - 200 * DAY, tmdb: 605, title: 'TMDB-titel' });
  run(`UPDATE items SET nfo=? WHERE id=?`, JSON.stringify({ title: 'NFO-titel', plot: 'Handling ur NFO' }), id);
  await store.maintain({ t: T, gap: 0 });
  const m = get('SELECT title, overview FROM items WHERE id=?', id);
  assert.equal(m.title, 'NFO-titel');
  assert.equal(m.overview, 'Handling ur NFO');
});

test('rader med TMDB-uppgifter men utan tid (äldre version) räknas som hämtade nu och rensas inte', async () => {
  const id = movie('Utan tid (2005).mkv', { fetched: null, tmdb: 606, title: 'Utan tid från TMDB' });
  await store.maintain({ t: T, gap: 0 });
  const m = get('SELECT tmdb_fetched, overview FROM items WHERE id=?', id);
  assert.equal(m.tmdb_fetched, T);
  assert.equal(m.overview, 'Gammal beskrivning från TMDB');
});
