// Rensning av filmer och serier som ingen tittat på (server/cleanup.js) mot en låtsad Radarr och Sonarr (lokala
// http-servrar som svarar som /api/v3/movie, /release, /moviefile, /series, /episodefile …). Filerna ligger i en
// testmapp och tas bort av låtsas-Radarr/Sonarr när de får DELETE, som de riktiga. Provas: inget raderas när funktionen
// är av, i läget Bara visa, när utgåvor saknas eller kontrollen misslyckas, när någon tittat, för undantagen, före
// varseltiden och över dygnsgränsen; rätt titlar raderas annars, serier per säsong, och en ny önskan av en raderad titel
// godkänns direkt (mot en riktig server) även för en användare som annars behöver godkännande.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { tmpDir } from './helpers/tmp.js';
import { freePort } from './helpers/port.js';
import { startServer, PW } from './media/server.mjs';

process.env.TZ = 'Europe/Stockholm';
process.env.CONFIG_DIR = tmpDir('bxtv-rens-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
process.env.NODE_ENV = 'test';
const MEDIA = tmpDir('bxtv-rens-media-');

// ---------- låtsas-Radarr och låtsas-Sonarr ----------
const R = { movies: {}, releases: {}, fail: false }, S = { series: {}, episodes: [], files: [], releases: {}, fail: false };
const calls = [];
const J = (r, o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
function radarrApp(q, r, u, b) {
  const p = u.pathname;
  if (R.fail) return J(r, { message: 'Indexerarna svarar inte' }, 500);
  if (p === '/api/v3/movie' && q.method === 'GET') return J(r, Object.values(R.movies).filter(m => !u.searchParams.get('tmdbId') || m.tmdbId === +u.searchParams.get('tmdbId')));
  if (p === '/api/v3/movie/lookup/tmdb') { const m = Object.values(R.movies).find(x => x.tmdbId === +u.searchParams.get('tmdbId')); return J(r, m || { title: 'Ny', tmdbId: +u.searchParams.get('tmdbId'), images: [] }); }
  if (p === '/api/v3/movie/editor' && q.method === 'PUT') { for (const id of b.movieIds) R.movies[id].monitored = b.monitored; return J(r, {}); }
  if (p === '/api/v3/release') return J(r, R.releases[u.searchParams.get('movieId')] || []);
  if (p === '/api/v3/command') return J(r, q.method === 'POST' ? { id: 1, ...b } : []);
  if (p === '/api/v3/qualityprofile') return J(r, [{ id: 4, name: 'HD' }]);
  if (p === '/api/v3/rootfolder') return J(r, [{ path: '/movies' }]);
  if (p === '/api/v3/movie' && q.method === 'POST') return J(r, { ...b, id: 99 }, 201);
  let m = /^\/api\/v3\/movie\/(\d+)$/.exec(p);
  if (m) return R.movies[m[1]] ? J(r, R.movies[m[1]]) : J(r, { message: 'NotFound' }, 404);
  m = /^\/api\/v3\/moviefile\/(\d+)$/.exec(p);
  if (m && q.method === 'DELETE') {
    const mv = Object.values(R.movies).find(x => x.movieFile?.id === +m[1]);
    if (!mv) return J(r, { message: 'NotFound' }, 404);
    fs.rmSync(mv.local, { force: true }); mv.hasFile = false; delete mv.movieFile;
    return J(r, {});
  }
  J(r, { message: 'okänd ' + p }, 404);
}
function sonarrApp(q, r, u, b) {
  const p = u.pathname;
  if (S.fail) return J(r, { message: 'Sonarr svarar inte' }, 500);
  if (p === '/api/v3/series' && q.method === 'GET') return J(r, Object.values(S.series));
  if (p === '/api/v3/series/lookup') return J(r, Object.values(S.series).filter(s => 'tvdb:' + s.tvdbId === u.searchParams.get('term')));
  let m = /^\/api\/v3\/series\/(\d+)$/.exec(p);
  if (m && q.method === 'GET') return S.series[m[1]] ? J(r, S.series[m[1]]) : J(r, { message: 'NotFound' }, 404);
  if (m && q.method === 'PUT') { S.series[m[1]] = { ...S.series[m[1]], ...b }; return J(r, S.series[m[1]]); }
  if (p === '/api/v3/episode') return J(r, S.episodes.filter(e => e.seriesId === +u.searchParams.get('seriesId')));
  if (p === '/api/v3/episode/monitor') { for (const e of S.episodes) if (b.episodeIds.includes(e.id)) e.monitored = b.monitored; return J(r, {}); }
  if (p === '/api/v3/episodefile') return J(r, S.files.filter(f => f.seriesId === +u.searchParams.get('seriesId')));
  if (p === '/api/v3/release') return J(r, S.releases[`${u.searchParams.get('seriesId')}:${u.searchParams.get('seasonNumber')}`] || []);
  if (p === '/api/v3/command') return J(r, q.method === 'POST' ? { id: 1, ...b } : []);
  m = /^\/api\/v3\/episodefile\/(\d+)$/.exec(p);
  if (m && q.method === 'DELETE') {
    const i = S.files.findIndex(f => f.id === +m[1]);
    if (i < 0) return J(r, { message: 'NotFound' }, 404);
    fs.rmSync(S.files[i].local, { force: true }); S.files.splice(i, 1);
    return J(r, {});
  }
  J(r, { message: 'okänd ' + p }, 404);
}
const fake = (name, app) => http.createServer((q, r) => {
  let b = ''; q.on('data', d => b += d);
  q.on('end', () => {
    const u = new URL(q.url, 'http://x');
    calls.push(`${name} ${q.method} ${u.pathname}${u.search}`);
    if (q.headers['x-api-key'] !== 'nyckel') return J(r, { message: 'Unauthorized' }, 401);
    app(q, r, u, b ? JSON.parse(b) : null);
  });
}).listen(0, '127.0.0.1');
const radarr = fake('radarr', radarrApp), sonarr = fake('sonarr', sonarrApp);
await Promise.all([radarr, sonarr].map(s => new Promise(r => s.listening ? r() : s.once('listening', r))));
after(() => { radarr.close(); sonarr.close(); });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

const { run, get, all, setSetting } = await import('../server/db.js');
const cleanup = await import('../server/cleanup.js');
setSetting('radarr_url', urlOf(radarr)); setSetting('radarr_key', 'nyckel');
setSetting('sonarr_url', urlOf(sonarr)); setSetting('sonarr_key', 'nyckel');
setSetting('arr_path_map', `/movies=${MEDIA}/Filmer,/tv=${MEDIA}/Serier`);
run("INSERT INTO users(id,name,pass,is_admin,created) VALUES(1,'anna','x',1,0),(2,'bo','x',0,0)");
run('INSERT INTO libraries(id,name,type,path) VALUES(1,?,?,?),(2,?,?,?)', 'Filmer', 'movie', `${MEDIA}/Filmer`, 'Serier', 'show', `${MEDIA}/Serier`);

// ---------- tid ----------
const T = (iso) => Math.floor(Date.parse(iso) / 1000);
const NOW = T('2026-12-30T12:00:00+01:00');
const DAY = 86400;
const OLD = T('2024-01-10T12:00:00+01:00'); // tillagd för nästan tre år sedan

// ---------- titlar ----------
let nextId = 100, fileId = 500;
const goodReleases = () => [
  { title: 'A.1080p', protocol: 'torrent', seeders: 40, rejected: false, rejections: [] },
  { title: 'B.720p', protocol: 'torrent', seeders: 12, rejected: true, rejections: ['Existing file on disk is of equal or higher preference: Bluray-1080p'] },
  { title: 'C.2160p', protocol: 'usenet', rejected: false, rejections: [] },
  { title: 'D.dålig', protocol: 'torrent', seeders: 2, rejected: false, rejections: [] },
  { title: 'E.fel', protocol: 'torrent', seeders: 90, rejected: true, rejections: [{ reason: 'Not wanted in profile' }] },
];
function movie(title, { added = OLD, tmdb = nextId + 1000, inRadarr = true, releases = goodReleases() } = {}) {
  const id = nextId++;
  const dir = path.join(MEDIA, 'Filmer', `${title} (2001)`); fs.mkdirSync(dir, { recursive: true });
  const local = path.join(dir, `${title}.mkv`); fs.writeFileSync(local, 'x');
  run("INSERT INTO items(id,library_id,kind,title,year,path,size,tmdb_id,added) VALUES(?,1,'movie',?,2001,?,?,?,?)", id, title, local, 4e9, tmdb, added);
  if (inRadarr) {
    R.movies[id] = { id, tmdbId: tmdb, title, path: `/movies/${title} (2001)`, hasFile: true, monitored: true, local,
      movieFile: { id: fileId++, relativePath: `${title}.mkv`, path: `/movies/${title} (2001)/${title}.mkv` } };
    R.releases[id] = releases;
  }
  return id;
}
const S1 = { tmdb: 1399, tvdb: 81189 };
function show(title, seasons, { status = 'ended', added = OLD, calendar = 'Ended' } = {}) {
  const id = nextId++;
  run("INSERT INTO items(id,library_id,kind,title,year,tmdb_id,added) VALUES(?,2,'show',?,2010,?,?)", id, title, S1.tmdb + id, added);
  if (calendar) run('INSERT INTO calendar_shows(show_id,tmdb_id,status,fetched) VALUES(?,?,?,?)', id, S1.tmdb + id, calendar, NOW);
  const sid = id + 5000;
  S.series[sid] = { id: sid, tmdbId: S1.tmdb + id, tvdbId: S1.tvdb + id, title, status, path: `/tv/${title}`, monitored: true,
    seasons: seasons.map(n => ({ seasonNumber: n, monitored: true, statistics: { episodeCount: 2, totalEpisodeCount: 2 } })) };
  const eps = {};
  for (const n of seasons) {
    eps[n] = [];
    for (const e of [1, 2]) {
      const eid = nextId++;
      const dir = path.join(MEDIA, 'Serier', title, `Season ${n}`); fs.mkdirSync(dir, { recursive: true });
      const local = path.join(dir, `S0${n}E0${e}.mkv`); fs.writeFileSync(local, 'x');
      run("INSERT INTO items(id,library_id,kind,parent_id,title,season,episode,path,size,added) VALUES(?,2,'episode',?,?,?,?,?,?,?)", eid, id, `Avsnitt ${e}`, n, e, local, 1e9, added);
      const fid = fileId++;
      S.files.push({ id: fid, seriesId: sid, seasonNumber: n, relativePath: `Season ${n}/S0${n}E0${e}.mkv`, path: `/tv/${title}/Season ${n}/S0${n}E0${e}.mkv`, local });
      S.episodes.push({ id: eid + 9000, seriesId: sid, seasonNumber: n, episodeNumber: e, monitored: true, hasFile: true });
      eps[n].push(eid);
    }
    S.releases[`${sid}:${n}`] = goodReleases().map(x => ({ ...x, fullSeason: true })).concat([{ title: 'ett avsnitt', protocol: 'usenet', rejected: false, fullSeason: false }]);
  }
  return { id, sid, eps };
}
const opts = (o = {}) => cleanup.save({ enabled: true, months: 12, minAddedMonths: 6, noticeDays: 14, maxPerDay: 5, minReleases: 3, minSeeders: 5, libraries: null, movies: true, shows: true, ...o });
const scanned = [];
const runAt = (nowSec, o = {}) => cleanup.runOnce({ nowSec, scan: (id) => scanned.push(id), ...o });
const listed = () => cleanup.list().map(x => x.title + (x.season != null ? ` S${x.season}` : ''));
const exists = (id) => fs.existsSync(get('SELECT path FROM items WHERE id=?', id).path);
const reset = () => { run('DELETE FROM cleanup_list'); };

// ---------- rena funktioner ----------
test('monthsBefore: kalendermånader, månadsslut, årsskifte och sommartid', () => {
  const L = (s) => new Date(cleanup.monthsBefore(Date.parse(s), 0)).getTime();
  const iso = (ms) => new Date(ms).toLocaleString('sv-SE', { timeZone: 'Europe/Stockholm' });
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2026-03-31T10:00:00+02:00'), 1)), '2026-02-28 10:00:00', '31 mars − 1 månad = 28 februari');
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2028-03-31T10:00:00+02:00'), 1)), '2028-02-29 10:00:00', 'skottår');
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2027-01-31T08:00:00+01:00'), 2)), '2026-11-30 08:00:00', 'över årsskiftet');
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2026-12-30T12:00:00+01:00'), 12)), '2025-12-30 12:00:00');
  // Sommartid börjar 29 mars 2026 och slutar 25 oktober 2026: klockslaget är detsamma i lokal tid
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2026-04-15T12:00:00+02:00'), 1)), '2026-03-15 12:00:00');
  assert.equal(iso(cleanup.monthsBefore(Date.parse('2026-11-25T02:30:00+01:00'), 1)), '2026-10-25 02:30:00');
  assert.equal(L('2026-06-01T00:00:00+02:00'), Date.parse('2026-06-01T00:00:00+02:00'));
});
test('usableRelease: bara utgåvor som Radarr/Sonarr godkänner, med tillräckligt många delare', () => {
  const u = (r, o) => cleanup.usableRelease(r, o);
  assert.equal(u({ rejected: false, protocol: 'torrent', seeders: 5 }), true);
  assert.equal(u({ rejected: false, protocol: 'torrent', seeders: 4 }), false, 'för få delare');
  assert.equal(u({ rejected: false, protocol: 'torrent' }), false, 'okänt antal delare räknas inte');
  assert.equal(u({ rejected: false, protocol: 'usenet' }), true, 'usenet har inga delare');
  assert.equal(u({ rejected: true, protocol: 'usenet', rejections: ['Existing file meets cutoff: Bluray-1080p'] }), true, 'avvisad bara för att filen finns');
  assert.equal(u({ rejected: true, protocol: 'usenet', rejections: [{ reason: 'Not an upgrade for existing movie file(s)' }] }), true);
  assert.equal(u({ rejected: true, protocol: 'usenet', rejections: ['Existing file on disk is of equal or higher preference', 'Release is blocklisted'] }), false);
  assert.equal(u({ rejected: true, protocol: 'usenet', rejections: [] }), false, 'avvisad utan skäl');
  assert.equal(u({ rejected: true, protocol: 'usenet' }), false);
  assert.equal(u({ rejected: false, protocol: 'usenet' }, { season: true }), false, 'säsong: bara hela säsongspaket');
  assert.equal(u({ rejected: false, protocol: 'usenet', fullSeason: true }, { season: true }), true);
  assert.equal(u(null), false);
});
test('inställningar: avstängt från början, gränser, och första gången blir läget Bara visa', () => {
  const s = cleanup.settings();
  assert.deepEqual([s.enabled, s.mode, s.months, s.noticeDays, s.minReleases, s.minSeeders, s.maxPerDay], [false, 'preview', 12, 14, 3, 5, 5]);
  assert.equal(cleanup.save({ enabled: true, mode: 'delete', months: 99, noticeDays: 0 }).mode, 'preview', 'första gången: Bara visa');
  const s2 = cleanup.settings();
  assert.deepEqual([s2.months, s2.noticeDays], [36, 3], 'gränserna 6–36 månader och minst 3 dagar');
  assert.equal(cleanup.save({ mode: 'delete' }).mode, 'delete', 'sedan kan administratören välja Radera');
  cleanup.save({ enabled: false, mode: 'preview' });
});

// ---------- urval och radering ----------
const A = movie('Alfa'), B = movie('Beta'), C = movie('Ceta', { releases: goodReleases().slice(0, 2) }), D = movie('Delta', { inRadarr: false });
const Ny = movie('Nyinlagd', { added: T('2026-09-01T12:00:00+02:00') });
test('avstängt: ingen lista och inget raderas', async () => {
  const r = await runAt(NOW + 60 * DAY);
  assert.deepEqual([r.listed, r.deleted.length, listed().length], [0, 0, 0]);
  assert.ok(exists(A) && exists(B));
  assert.ok(!calls.some(c => /DELETE/.test(c)));
});
test('Bara visa: listan med orsaker och utgåvor, men inget raderas ens efter varseltiden', async () => {
  opts({ mode: 'preview' });
  const r = await runAt(NOW);
  assert.deepEqual(listed().sort(), ['Alfa', 'Beta', 'Ceta', 'Delta'], 'nyinlagd är för ny (minsta tid sedan tillagd)');
  assert.ok(r.checked >= 4);
  const row = (t) => cleanup.shape(cleanup.list().find(x => x.title === t));
  assert.deepEqual([row('Alfa').canRedownload, row('Alfa').releases], [true, 3], 'A (40 delare), B (avvisad bara för filen) och C (usenet) räknas – inte D (2 delare) eller E (fel profil)');
  assert.equal(row('Alfa').lastSeen, null);
  assert.equal(row('Alfa').deleteFrom, NOW + 14 * DAY);
  assert.deepEqual([row('Ceta').canRedownload, row('Ceta').note], [false, 'För få utgåvor (2 av 3)']);
  assert.deepEqual([row('Delta').canRedownload, row('Delta').note], [false, 'Filmen finns inte i Radarr']);
  assert.ok(calls.some(c => c.startsWith(`radarr GET /api/v3/release?movieId=${A}`)), 'interaktiv sökning');
  const r2 = await runAt(NOW + 30 * DAY);
  assert.equal(r2.deleted.length, 0);
  assert.ok(exists(A) && exists(B) && !calls.some(c => /DELETE/.test(c)));
});
test('Radera: före varseltiden raderas inget, efter den bara det som kan laddas ner igen (högst X per dygn)', async () => {
  opts({ mode: 'delete', maxPerDay: 1 });
  assert.equal((await runAt(NOW + 13 * DAY)).deleted.length, 0, 'dag 13 av 14');
  assert.ok(exists(A) && exists(B));
  const r = await runAt(NOW + 14 * DAY);
  assert.equal(r.deleted.length, 1, 'dygnsgränsen');
  const first = r.deleted[0].item_id;
  assert.ok([A, B].includes(first));
  assert.ok(!exists(first), 'filen borttagen via Radarr');
  assert.equal(R.movies[first].monitored, false, 'filmen blir kvar i Radarr men obevakad');
  assert.ok(get('SELECT missing_since FROM items WHERE id=?', first).missing_since < NOW, 'skanningen tar bort raden direkt');
  assert.deepEqual(scanned, [1]);
  const del = get('SELECT * FROM deleted_titles WHERE tmdb_id=?', R.movies[first].tmdbId);
  assert.deepEqual([del.kind, del.title, del.year, del.size, del.deleted_at, del.releases], ['movie', R.movies[first].title, 2001, 4e9, NOW + 14 * DAY, 3]);
  assert.equal(del.reason, 'Aldrig sedd, tillagd 2024-01-10');
  assert.ok(get("SELECT 1 AS x FROM audit WHERE event='cleanup_deleted' AND detail LIKE ?", R.movies[first].title + '%'), 'rad i säkerhetsloggen');
  // Samma dygn: inget mer. Nästa dygn: nästa titel. Ceta och Delta raderas aldrig.
  assert.equal((await runAt(NOW + 14 * DAY + 3600)).deleted.length, 0);
  const r3 = await runAt(NOW + 15 * DAY + 60);
  assert.equal(r3.deleted.length, 1);
  assert.ok(!exists(A) && !exists(B) && exists(C) && exists(D));
  assert.equal((await runAt(NOW + 40 * DAY)).deleted.length, 0);
  assert.ok(exists(C) && exists(D));
});
test('kontrollen misslyckas (Radarr svarar inte): inget raderas, orsaken sparas', async () => {
  reset();
  const E = movie('Epsilon');
  opts({ mode: 'delete', maxPerDay: 5 });
  await runAt(NOW);
  R.fail = true;
  try {
    // Varseltiden har gått men kontrollen är äldre än ett dygn: den görs om och misslyckas
    assert.equal((await runAt(NOW + 20 * DAY)).deleted.length, 0);
    const row = cleanup.list().find(x => x.item_id === E);
    assert.equal(row.check_ok, 0);
    assert.match(row.check_note, /^Kunde inte fråga Radarr: Radarr 500/);
  } finally { R.fail = false; }
  assert.ok(exists(E));
  // Filen hanteras inte av Radarr (annan sökväg): raderas inte
  R.movies[E].movieFile.path = '/movies/Annan/fil.mkv';
  assert.equal((await runAt(NOW + 22 * DAY)).deleted.length, 0);
  assert.equal(cleanup.list().find(x => x.item_id === E).check_note, 'Filen hanteras inte av Radarr');
  assert.ok(exists(E));
  run('DELETE FROM items WHERE id=?', E);
});
test('någon har tittat: uppspelning, framsteg, sedd-markering, Trakt-import och offline håller titeln kvar', async () => {
  reset();
  opts({ mode: 'preview' });
  const ids = ['Spelad', 'Framsteg', 'Sedd', 'Trakt', 'Offline', 'Gammal'].map(t => movie(t));
  const [p, f, s, tr, off, old] = ids;
  run("INSERT INTO plays(user_id,item_id,ts,kind) VALUES(2,?,?,'movie')", p, NOW - 30 * DAY);
  run('INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(2,?,0,0,?)', f, NOW - 100 * DAY);
  run('INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(1,?,0,1,?)', s, NOW - 200 * DAY);
  run('INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(2,?,0,1,?)', tr, T('2026-01-02T00:00:00+01:00')); // så som trakt.js sparar
  const { CACHE } = await import('../server/db.js');
  fs.mkdirSync(path.join(CACHE, 'offline'), { recursive: true });
  fs.writeFileSync(path.join(CACHE, 'offline', `${off}-123-720.mp4`), 'x');
  // Sedd för länge sedan (13 månader): kommer med, och senast sedd visas
  run('INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(2,?,0,1,?)', old, T('2025-11-29T12:00:00+01:00'));
  await runAt(NOW);
  const L = listed();
  for (const t of ['Spelad', 'Framsteg', 'Sedd', 'Trakt', 'Offline']) assert.ok(!L.includes(t), t);
  assert.ok(L.includes('Gammal'));
  assert.equal(cleanup.shape(cleanup.list().find(x => x.item_id === old)).lastSeen, T('2025-11-29T12:00:00+01:00'));
  // Gränsen är exakt 12 kalendermånader: sedd 30 december 2025 kl 11 är för länge sedan, kl 13 inte
  run('UPDATE progress SET updated=? WHERE item_id=?', T('2025-12-30T13:00:00+01:00'), old);
  await runAt(NOW);
  assert.ok(!listed().includes('Gammal'));
  run('UPDATE progress SET updated=? WHERE item_id=?', T('2025-12-30T11:00:00+01:00'), old);
  await runAt(NOW);
  assert.ok(listed().includes('Gammal'));
  fs.rmSync(path.join(CACHE, 'offline', `${off}-123-720.mp4`));
  for (const id of ids) { run('DELETE FROM plays WHERE item_id=?', id); run('DELETE FROM progress WHERE item_id=?', id); run('DELETE FROM items WHERE id=?', id); }
});
test('undantag: Min lista, Fortsätt titta, egna betyg, skyddad samling, Behåll alltid och nyligen önskad', async () => {
  reset();
  opts({ mode: 'delete', maxPerDay: 50 });
  const [wl, cont, rate, col, keep, req, free] = ['Lista', 'Påbörjad', 'Betygsatt', 'Samlad', 'Behållen', 'Önskad', 'Fri'].map(t => movie(t));
  run('INSERT INTO watchlist(user_id,item_id,added) VALUES(2,?,?)', wl, OLD);
  run('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(2,?,1200,6000,0,?)', cont, OLD); // påbörjad för länge sedan
  run('INSERT INTO item_ratings(user_id,item_id,value,updated) VALUES(2,?,8,?)', rate, OLD);
  const cid = Number(run('INSERT INTO custom_collections(owner_id,name,shared,created,updated,cleanup_protect) VALUES(1,?,1,?,?,1)', 'Klassiker', OLD, OLD).lastInsertRowid);
  run('INSERT INTO custom_collection_items(collection_id,item_id,pos,added) VALUES(?,?,0,?)', cid, col, OLD);
  cleanup.keep(keep, true, { id: 1 });
  run("INSERT INTO requests(user_id,user_name,kind,tmdb_id,title,status,created) VALUES(2,'bo','movie',?,'Önskad','available',?)", get('SELECT tmdb_id FROM items WHERE id=?', req).tmdb_id, NOW - 90 * DAY);
  await runAt(NOW);
  assert.deepEqual(listed().filter(t => ['Lista', 'Påbörjad', 'Betygsatt', 'Samlad', 'Behållen', 'Önskad', 'Fri'].includes(t)), ['Fri']);
  const r = await runAt(NOW + 14 * DAY);
  assert.deepEqual(r.deleted.map(x => x.title).filter(t => t !== 'Gammal'), ['Fri']);
  for (const id of [wl, cont, rate, col, keep, req]) assert.ok(exists(id));
  assert.ok(!exists(free));
  // Behåll alltid tar titeln ur listan direkt, och kan tas bort igen
  assert.deepEqual(cleanup.itemState(keep).keep, true);
  cleanup.keep(keep, false);
  assert.equal(cleanup.itemState(keep).keep, false);
  // En oskyddad samling skyddar inte
  run('UPDATE custom_collections SET cleanup_protect=0 WHERE id=?', cid);
  await runAt(NOW + 15 * DAY);
  assert.ok(listed().includes('Samlad') && listed().includes('Behållen'));
});
test('serier: bara hela säsonger, aldrig den senaste av en pågående serie och aldrig en säsong någon sett', async () => {
  reset();
  run('DELETE FROM items WHERE kind=\'movie\'');
  opts({ mode: 'delete', maxPerDay: 10, movies: false });
  const pagaende = show('Bron', [1, 2, 3], { status: 'continuing', calendar: 'Returning Series' });
  const slut = show('Slutet', [1, 2], { status: 'ended', calendar: 'Ended' });
  // Säsong 2 av Bron sedd för en månad sedan (historiken har seriens id och säsong)
  run("INSERT INTO plays(user_id,item_id,ts,kind,show_id,season) VALUES(2,?,?,'episode',?,2)", pagaende.eps[2][0], NOW - 30 * DAY, pagaende.id);
  await runAt(NOW);
  assert.deepEqual(listed().sort(), ['Bron S1', 'Slutet S1', 'Slutet S2'], 'Bron S2 sedd, Bron S3 är senaste säsongen av en pågående serie');
  // Sonarr säger att Slutet pågår igen (nytt besked): senaste säsongen raderas inte
  S.series[slut.sid].status = 'continuing';
  scanned.length = 0;
  const r = await runAt(NOW + 14 * DAY);
  assert.deepEqual(r.deleted.map(x => `${x.title} S${x.season}`).sort(), ['Bron S1', 'Slutet S1']);
  assert.equal(cleanup.list().find(x => x.key === `s:${slut.id}:2`).check_note, 'Senaste säsongen av en serie som fortfarande får nya avsnitt');
  for (const e of pagaende.eps[1]) assert.ok(!fs.existsSync(get('SELECT path FROM items WHERE id=?', e).path));
  for (const e of [...pagaende.eps[2], ...pagaende.eps[3], ...slut.eps[2]]) assert.ok(fs.existsSync(get('SELECT path FROM items WHERE id=?', e).path));
  assert.equal(S.series[pagaende.sid].seasons.find(x => x.seasonNumber === 1).monitored, false, 'säsongen obevakad i Sonarr');
  assert.equal(S.series[pagaende.sid].seasons.find(x => x.seasonNumber === 2).monitored, true);
  assert.ok(S.episodes.filter(e => e.seriesId === pagaende.sid && e.seasonNumber === 1).every(e => !e.monitored));
  assert.ok(calls.some(c => c === `sonarr GET /api/v3/release?seriesId=${pagaende.sid}&seasonNumber=1`));
  const del = get('SELECT * FROM deleted_titles WHERE kind=\'show\' AND tmdb_id=?', S1.tmdb + pagaende.id);
  assert.deepEqual([del.seasons, del.tvdb_id, del.size], ['1', S1.tvdb + pagaende.id, 2e9]);
  assert.deepEqual(cleanup.returningFor('show', S1.tmdb + pagaende.id).seasons, [1]);
  // Sonarr svarar inte: inget raderas
  S.fail = true;
  try { assert.equal((await runAt(NOW + 40 * DAY)).deleted.length, 0); } finally { S.fail = false; }
  assert.ok(slut.eps[2].every(e => fs.existsSync(get('SELECT path FROM items WHERE id=?', e).path)));
  cleanup.save({ enabled: false });
});

// ---------- en ny önskan av en raderad titel (riktig server) ----------
test('ny önskan av en raderad film eller säsong godkänns direkt, även för en användare som annars behöver godkännande', async () => {
  const root = tmpDir('bxtv-rens-srv-');
  fs.mkdirSync(path.join(root, 'media', 'Filmer'), { recursive: true });
  const port = await freePort();
  const srv = await startServer({ root, media: path.join(root, 'media'), port, env: { TMDB_API_KEY: '', WATCH_FILES: '0', DLNA_IP: '127.0.0.1', NODE_ENV: 'test' } });
  try {
    assert.equal((await srv.req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
    const lib = (await srv.req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: path.join(root, 'media', 'Filmer') } })).data.id;
    assert.equal((await srv.req('/api/integrations', { method: 'PUT', body: { radarrUrl: urlOf(radarr), radarrKey: 'nyckel', sonarrUrl: urlOf(sonarr), sonarrKey: 'nyckel', requestsAuto: false } })).status, 200);
    assert.equal((await srv.req('/api/users', { method: 'POST', body: { name: 'bo', password: PW } })).status, 200);
    const bo = (await srv.req('/api/login', { method: 'POST', body: { name: 'bo', password: PW, app: true }, auth: false })).data.token;
    const asBo = (p, o = {}) => srv.req(p, { ...o, headers: { authorization: 'Bearer ' + bo }, auth: false });
    // Raderad film (Radarr har den kvar, obevakad, utan fil) och en raderad säsong av en serie som finns kvar
    R.movies[777] = { id: 777, tmdbId: 4242, title: 'Gammal film', path: '/movies/Gammal film (1999)', hasFile: false, monitored: false };
    const sid = Object.values(S.series).find(s => s.title === 'Bron').id;
    const db = new DatabaseSync(path.join(root, 'config', 'braxhn-tv.db'));
    db.exec('PRAGMA busy_timeout=5000');
    const t0 = Math.floor(Date.now() / 1000);
    db.prepare("INSERT INTO deleted_titles(kind,tmdb_id,title,year,size,library_id,deleted_at,reason) VALUES('movie',4242,'Gammal film',1999,1,?,?,'Aldrig sedd')").run(lib, t0 - DAY);
    db.prepare("INSERT INTO deleted_titles(kind,tmdb_id,tvdb_id,title,year,seasons,size,library_id,deleted_at,reason) VALUES('show',?,?,'Bron',2010,'1',1,NULL,?,'Aldrig sedd')").run(S.series[sid].tmdbId, S.series[sid].tvdbId, t0 - DAY);
    // Den gamla önskan av serien (finns) används igen
    db.prepare("INSERT INTO requests(user_id,user_name,kind,tmdb_id,title,status,created) VALUES(NULL,'någon','show',?,'Bron','available',?)").run(S.series[sid].tmdbId, t0 - 400 * DAY);
    db.close();
    // Vanlig önskan: väntar på godkännande
    let r = await asBo('/api/requests', { method: 'POST', body: { kind: 'movie', tmdbId: 1234, title: 'Helt ny', year: 2024 } });
    assert.equal(r.status, 200); assert.equal(r.data.status, 'pending'); assert.equal(r.data.returning, false);
    // Den raderade filmen: godkänns och skickas till Radarr direkt (bevakas och söks)
    calls.length = 0;
    r = await asBo('/api/requests', { method: 'POST', body: { kind: 'movie', tmdbId: 4242, title: 'Gammal film', year: 1999 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.status, r.data.returning, r.data.note], ['sent', true, 'Godkänd direkt – den fanns här förut']);
    assert.equal(R.movies[777].monitored, true);
    assert.ok(calls.some(c => c === 'radarr POST /api/v3/command'), 'sökning i Radarr');
    // Säsongen: den gamla önskan används igen, säsong 1 bevakas och söks
    calls.length = 0;
    r = await asBo('/api/requests', { method: 'POST', body: { kind: 'show', tmdbId: S.series[sid].tmdbId, title: 'Bron', year: 2010 } });
    assert.deepEqual([r.status, r.data.status, r.data.returning, r.data.user], [200, 'sent', true, 'bo']);
    assert.equal(S.series[sid].seasons.find(x => x.seasonNumber === 1).monitored, true);
    assert.ok(calls.some(c => c === 'sonarr POST /api/v3/command'));
    // En gång: titeln är tillbaka och nästa önskan av samma titel följer de vanliga reglerna
    const db2 = new DatabaseSync(path.join(root, 'config', 'braxhn-tv.db'));
    assert.ok(db2.prepare("SELECT restored FROM deleted_titles WHERE tmdb_id=4242").get().restored > 0);
    db2.close();
    // Administrationens lista finns och är tom när funktionen är av
    const ov = await srv.req('/api/admin/cleanup');
    assert.equal(ov.status, 200);
    assert.deepEqual([ov.data.settings.enabled, ov.data.list.length, ov.data.deleted.length], [false, 0, 2]);
    assert.equal((await asBo('/api/admin/cleanup')).status, 403, 'bara administratören');
    assert.equal((await srv.req('/api/admin/cleanup/run', { method: 'POST' })).status, 400, 'avstängd: Slå på rensningen först');
  } finally { await srv.stop(); }
});
