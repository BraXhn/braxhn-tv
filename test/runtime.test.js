// Speltid före start: /api/items/:id och listorna skickar runtime (sekunder) för filmer och avsnitt – filens längd
// (ffprobe) i första hand, annars TMDB:s – och episodeRuntime (medianen av seriens vanliga avsnitt, annars TMDB:s
// avsnittslängd för serien). Okänd längd = inget fält. TMDB:s längder sparas i items.tmdb_runtime (minuter).
// Låtsas-TMDB som i itemmeta.test.js. Kräver ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-runtime-'));
const MEDIA = path.join(ROOT, 'media');
// Liten bild, 1 bild/s: en lång fil tar ingen tid att koda
const vid = (f, sec) => { fs.mkdirSync(path.dirname(f), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=64x36:r=1', '-t', String(sec), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f]); };

const fake = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const base = { genres: [], poster_path: null, backdrop_path: null, credits: { cast: [], crew: [] }, aggregate_credits: { cast: [] }, videos: { results: [] }, images: { logos: [] } };
  if (u.pathname === '/3/search/movie') return json({ results: [{ id: 11, title: 'Filmen', release_date: '2001-01-01' }] });
  if (u.pathname === '/3/movie/11') return json({ ...base, id: 11, title: 'Filmen', release_date: '2001-01-01', runtime: 112, release_dates: { results: [] } });
  if (u.pathname === '/3/search/tv') return json({ results: [{ id: 22, name: 'Bron', first_air_date: '2011-09-21' }] });
  if (u.pathname === '/3/tv/22') return json({ ...base, id: 22, name: 'Bron', first_air_date: '2011-09-21', episode_run_time: [58, 44, 44], content_ratings: { results: [] },
    seasons: [{ season_number: 0, episode_count: 1 }, { season_number: 1, episode_count: 2 }, { season_number: 2, episode_count: 1 }] });
  if (u.pathname === '/3/tv/22/season/0') return json({ episodes: [{ episode_number: 1, name: 'Special', runtime: 90 }] });
  if (u.pathname === '/3/tv/22/season/1') return json({ episodes: [{ episode_number: 1, name: 'Ett', runtime: 45 }, { episode_number: 2, name: 'Två', runtime: 47 }] });
  if (u.pathname === '/3/tv/22/season/2') return json({ episodes: [{ episode_number: 1, name: 'Tre', runtime: 50 }] });
  if (/^\/3\/(movie|tv)\/\d+\/(alternative_titles|external_ids)$/.test(u.pathname)) return json({ titles: [], results: [] });
  res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}');
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const FAKE = `http://127.0.0.1:${fake.address().port}`;

process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.CREDITS_PER_SCAN = '0';
process.env.TMDB_API_URL = FAKE + '/3';
process.env.TMDB_IMAGE_URL = FAKE + '/t/p';
process.env.TMDB_API_KEY = 'testnyckel';

let D, C, B, tok, srv;
const LAN = { 'x-forwarded-for': '192.168.1.20' };
const req = async (p) => { const r = await fetch(B + p, { headers: { ...LAN, authorization: `Bearer ${tok}` } }); return r.json(); };
const ids = {};
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
after(() => { srv?.close(); fake.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

t('förbered: film och serie med filer, skannade mot låtsas-TMDB', async () => {
  vid(path.join(MEDIA, 'Filmer', 'Filmen (2001).mp4'), 400);
  const S = path.join(MEDIA, 'Serier', 'Bron');
  vid(path.join(S, 'Season 1', 'Bron S01E01.mp4'), 120);
  vid(path.join(S, 'Season 1', 'Bron S01E02.mp4'), 180);
  vid(path.join(S, 'Season 2', 'Bron S02E01.mp4'), 60);
  vid(path.join(S, 'Specials', 'Bron S00E01.mp4'), 900); // specialavsnittet räknas inte i medianen
  D = await import('../server/db.js');
  C = await import('../server/http/context.js');
  const scanner = await import('../server/scanner.js'), auth = await import('../server/auth.js'), app = await import('../server/app.js');
  srv = http.createServer(app.handle);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  B = `http://127.0.0.1:${srv.address().port}`;
  const r = await fetch(B + '/api/setup', { method: 'POST', headers: { ...LAN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: 'Långt-lösen-123!' }) });
  assert.equal(r.status, 200);
  tok = auth.createSession(D.get("SELECT id FROM users WHERE name='admin'").id, 'app');
  const mk = async (name, type, p) => (await (await fetch(B + '/api/libraries', { method: 'POST', headers: { ...LAN, authorization: `Bearer ${tok}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name, type, path: p }) })).json()).id;
  ids.movies = await mk('Filmer', 'movie', path.join(MEDIA, 'Filmer'));
  ids.shows = await mk('Serier', 'show', path.join(MEDIA, 'Serier'));
  await scanner.scan(ids.movies);
  await scanner.scan(ids.shows);
  ids.movie = D.get("SELECT id FROM items WHERE kind='movie'").id;
  ids.show = D.get("SELECT id FROM items WHERE kind='show'").id;
  assert.equal(D.get('SELECT tmdb_id FROM items WHERE id=?', ids.movie).tmdb_id, 11);
  assert.equal(D.get('SELECT tmdb_id FROM items WHERE id=?', ids.show).tmdb_id, 22);
});

t('TMDB:s längder sparas: filmens runtime, seriens median av episode_run_time och varje avsnitts runtime', () => {
  assert.equal(D.get('SELECT tmdb_runtime FROM items WHERE id=?', ids.movie).tmdb_runtime, 112);
  assert.equal(D.get('SELECT tmdb_runtime FROM items WHERE id=?', ids.show).tmdb_runtime, 44);
  const eps = D.all('SELECT season, episode, tmdb_runtime FROM items WHERE parent_id=? ORDER BY season, episode', ids.show);
  assert.deepEqual(eps.map(e => e.tmdb_runtime), [90, 45, 47, 50]);
});

t('filens längd går före TMDB:s – i titelsidan, avsnittslistan och listorna', async () => {
  const m = await req(`/api/items/${ids.movie}`);
  assert.equal(m.runtime, 400);
  assert.equal((await req(`/api/libraries/${ids.movies}/items`)).items[0].runtime, 400);
  const s = await req(`/api/items/${ids.show}`);
  assert.equal(s.runtime, undefined, 'en serie har ingen egen speltid');
  assert.equal(s.episodeRuntime, 120, 'medianen av 120, 180 och 60 s – specialavsnittet (900 s) räknas inte');
  assert.deepEqual(s.children.map(e => e.runtime), [900, 120, 180, 60]);
  // Specialavsnitten (säsong 0) räknas inte som en säsong när serien har vanliga – som seriesidan i webben
  assert.equal(s.seasons, 2); assert.equal(s.episodes, 4);
  const list = (await req(`/api/libraries/${ids.shows}/items`)).items;
  assert.equal(list[0].episodeRuntime, 120);
  assert.equal(list[0].seasons, 2, 'titellistan räknar säsonger som titelsidan');
  const ep = await req(`/api/items/${s.children[1].id}`);
  assert.equal(ep.runtime, 120);
});

// Bibliotekets filter och sortering på längd (server/libfilter.js) ska följa den visade episodeRuntime (medianen av de
// vanliga avsnitten), inte snittet av alla avsnitt: med specialavsnittet (900 s) blir snittet 315 s = 5 min 15 s.
const lenFilter = async (q) => (await req(`/api/libraries/${ids.shows}/items?${q}`)).items.map(x => x.title);
t('filtret på avsnittslängd följer den visade längden per avsnitt', async () => {
  assert.deepEqual(await lenFilter('durMax=3'), ['Bron'], 'ca 2 min per avsnitt ska träffas av högst 3 min');
  assert.deepEqual(await lenFilter('durMin=3'), [], 'ca 2 min per avsnitt ska inte träffas av minst 3 min');
});

t('seriens avsnittslängd sparas en stund i minnet och räknas om efter skanningen', () => {
  D.run('UPDATE items SET duration=duration*2 WHERE parent_id=?', ids.show);
  const one = () => C.oneItem(D.get("SELECT id FROM users WHERE name='admin'").id, ids.show).episodeRuntime;
  assert.equal(one(), 120, 'samma värde ur minnet');
  C.clearRecommendations();
  assert.equal(one(), 240);
  D.run('UPDATE items SET duration=duration/2 WHERE parent_id=?', ids.show); C.clearRecommendations();
});

t('utan läsbar fil: TMDB:s längd; utan båda: inget fält', async () => {
  // Ändras direkt i databasen: töm minnet som skanningen gör (seriernas avsnittslängd sparas en stund)
  const set = (sql) => { D.run(sql); C.clearRecommendations(); };
  set('UPDATE items SET duration=NULL WHERE kind IN (\'movie\',\'episode\')');
  assert.equal((await req(`/api/items/${ids.movie}`)).runtime, 112 * 60);
  const s = await req(`/api/items/${ids.show}`);
  assert.equal(s.episodeRuntime, 47 * 60, 'medianen av TMDB:s 45, 47 och 50 min');
  assert.deepEqual(s.children.map(e => e.runtime), [90 * 60, 45 * 60, 47 * 60, 50 * 60]);
  assert.deepEqual(await lenFilter('durMin=46&durMax=48'), ['Bron'], 'filtret använder TMDB:s längd som episodeRuntime');
  set('UPDATE items SET tmdb_runtime=NULL WHERE kind IN (\'movie\',\'episode\')');
  assert.deepEqual(await lenFilter('durMin=43&durMax=45'), ['Bron'], 'och seriens TMDB-längd när inget avsnitt har en');
  const m = await req(`/api/items/${ids.movie}`);
  assert.ok(!('runtime' in m), 'okänd längd skickas inte');
  const s2 = await req(`/api/items/${ids.show}`);
  assert.equal(s2.episodeRuntime, 44 * 60, 'seriens avsnittslängd från TMDB när inget avsnitt har en längd');
  assert.ok(s2.children.every(e => !('runtime' in e)));
  set('UPDATE items SET tmdb_runtime=NULL');
  assert.ok(!('episodeRuntime' in await req(`/api/items/${ids.show}`)));
  assert.ok(!('episodeRuntime' in (await req(`/api/libraries/${ids.shows}/items`)).items[0]));
});

t('en serie med bara specialavsnitt har en säsong – i titellistan, titelsidan och säsongsfiltret', async () => {
  const lib = ids.shows, sh = D.run("INSERT INTO items(library_id,kind,title,sort_title,added) VALUES(?,'show','Österlen special','österlen special',1)", lib).lastInsertRowid;
  for (const e of [1, 2]) D.run("INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,path,added) VALUES(?,'episode',?,?,?,0,?,?,1)", lib, sh, 'Sp ' + e, 'sp ' + e, e, path.join(MEDIA, 'saknas', `sp${e}.mp4`));
  try {
    const one = (await req(`/api/libraries/${lib}/items`)).items.find(x => x.title === 'Österlen special');
    assert.equal(one.seasons, 1);
    assert.equal((await req(`/api/items/${sh}`)).seasons, 1);
    assert.deepEqual(await lenFilter('seasonsMin=1&seasonsMax=1'), ['Österlen special'], 'Bron har två säsonger, Österlen en');
    assert.deepEqual(await lenFilter('seasonsMin=2'), ['Bron']);
  } finally { D.run('DELETE FROM items WHERE parent_id=? OR id=?', sh, sh); }
});
