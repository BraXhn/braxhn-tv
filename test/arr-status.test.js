// Nedladdningsstatus för önskningar: kön i Radarr/Sonarr tolkas (server/arrqueue.js, rena funktioner) och slås ihop
// med filmen/serien (server/arr.js progress) mot en låtsad Radarr och Sonarr (lokala http-servrar som svarar som
// /api/v3/queue, /movie/:id, /series/:id och /command). Notisen till den som önskade och bakgrundskontrollen provas också.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-arrst-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
process.env.NODE_ENV = 'test';

const Q = await import('../server/arrqueue.js');

// ---------- mot låtsad Radarr och Sonarr ----------
// R/S: tillståndet som låtsasservrarna svarar med (ändras av testerna)
const R = { queue: [], commands: [], movies: { 7: { id: 7, tmdbId: 329865, title: 'Arrival', hasFile: false, isAvailable: true, path: '/movies/Arrival (2016)' } } };
const S = { queue: [], commands: [], series: { 42: { id: 42, tmdbId: 1399, title: 'Bron', path: '/tv/Bron',
  statistics: { episodeFileCount: 3, episodeCount: 10, totalEpisodeCount: 12 },
  seasons: [{ seasonNumber: 0, statistics: { episodeFileCount: 0, episodeCount: 0 } }, { seasonNumber: 1, statistics: { episodeFileCount: 3, episodeCount: 3 } }, { seasonNumber: 2, statistics: { episodeFileCount: 0, episodeCount: 7 } }] } } };
const calls = [];
const fake = (st, name) => http.createServer((q, r) => {
  let b = ''; q.on('data', d => b += d);
  q.on('end', () => {
    const u = new URL(q.url, 'http://x');
    calls.push(`${name} ${q.method} ${u.pathname}${u.search}`);
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.headers['x-api-key'] !== 'nyckel') return J({ message: 'Unauthorized' }, 401);
    const p = u.pathname;
    if (p === '/api/v3/queue') return J({ page: 1, pageSize: 500, totalRecords: st.queue.length, records: st.queue });
    if (p === '/api/v3/command') return J(st.commands);
    if (p === '/api/v3/qualityprofile') return J([{ id: 4, name: 'HD-1080p' }]);
    if (p === '/api/v3/rootfolder') return J([{ path: name === 'radarr' ? '/movies' : '/tv', freeSpace: 1e12 }]);
    if (name === 'radarr') {
      if (p === '/api/v3/movie/lookup/tmdb') return J({ title: 'Arrival', year: 2016, tmdbId: 329865, images: [] });
      if (p === '/api/v3/movie' && q.method === 'POST') return J({ ...JSON.parse(b), id: 7 }, 201);
      if (p === '/api/v3/movie') return J(Object.values(st.movies).filter(m => !u.searchParams.get('tmdbId') || m.tmdbId === +u.searchParams.get('tmdbId')));
      const m = /^\/api\/v3\/movie\/(\d+)$/.exec(p);
      if (m) return st.movies[m[1]] ? J(st.movies[m[1]]) : J({ message: 'NotFound' }, 404);
    } else {
      if (p === '/api/v3/series') return J(Object.values(st.series));
      const m = /^\/api\/v3\/series\/(\d+)$/.exec(p);
      if (m) return st.series[m[1]] ? J(st.series[m[1]]) : J({ message: 'NotFound' }, 404);
    }
    J({ message: 'okänd' }, 404);
  });
}).listen(0);
const radarr = fake(R, 'radarr'), sonarr = fake(S, 'sonarr');
await Promise.all([radarr, sonarr].map(s => new Promise(r => s.listening ? r() : s.once('listening', r))));
after(() => { radarr.close(); sonarr.close(); });
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

const { run, get, setSetting } = await import('../server/db.js');
const arr = await import('../server/arr.js');
const follows = await import('../server/follows.js');
setSetting('radarr_url', urlOf(radarr)); setSetting('radarr_key', 'nyckel');
setSetting('sonarr_url', urlOf(sonarr)); setSetting('sonarr_key', 'nyckel');
setSetting('arr_path_map', '/tv=/media/Serier,/movies=/media/Filmer');
run("INSERT INTO users(id,name,pass,is_admin,created) VALUES(1,'anna','x',1,0),(2,'bo','x',0,0)");
run("INSERT INTO libraries(id,name,type,path) VALUES(1,'Serier','show','/media/Serier'),(2,'Filmer','movie','/media/Filmer')");

// ---------- rena funktioner ----------
const NOW = Date.parse('2026-12-04T12:00:00Z');
test('arrqueue: en köpost blir ett tillstånd', () => {
  const dl = Q.entryStatus({ status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 1000, sizeleft: 360,
    estimatedCompletionTime: new Date(NOW + 12 * 60e3).toISOString(), timeleft: '00:30:00' }, NOW);
  assert.deepEqual([dl.state, dl.percent, dl.eta], ['downloading', 64, 720], 'tiden räknas från estimatedCompletionTime');
  // Utan sluttid: timeleft (TimeSpan, även med dagar)
  assert.equal(Q.entryStatus({ status: 'downloading', size: 10, sizeleft: 5, timeleft: '1.02:03:04' }, NOW).eta, 93784);
  assert.equal(Q.parseTimeleft('00:12:00'), 720); assert.equal(Q.parseTimeleft(''), null); assert.equal(Q.parseTimeleft('x'), null);
  // 99,9 % är inte 100 %
  assert.equal(Q.entryStatus({ status: 'downloading', size: 1000, sizeleft: 1 }, NOW).percent, 99);
  assert.equal(Q.entryStatus({ status: 'queued', size: 1000, sizeleft: 1000 }).state, 'queued');
  assert.equal(Q.entryStatus({ status: 'delay' }).state, 'queued');
  assert.equal(Q.entryStatus({ status: 'paused', size: 100, sizeleft: 50 }).state, 'paused');
  assert.equal(Q.entryStatus({ status: 'completed', trackedDownloadState: 'importPending', size: 100, sizeleft: 0 }).state, 'importing');
  assert.equal(Q.entryStatus({ status: 'completed', trackedDownloadState: 'importing' }).percent, 100);
  const blocked = Q.entryStatus({ status: 'completed', trackedDownloadStatus: 'warning', trackedDownloadState: 'importBlocked',
    statusMessages: [{ title: 'Film.mkv', messages: ['No files found are eligible for import'] }] });
  assert.deepEqual([blocked.state, blocked.error], ['error', 'No files found are eligible for import']);
  assert.equal(Q.entryStatus({ status: 'failed', errorMessage: 'Download failed: not enough disk space' }).error, 'Download failed: not enough disk space');
  assert.deepEqual(Q.entryStatus({ status: 'downloadClientUnavailable' }).reason, 'client');
  // Varning (t.ex. inga delare) men laddar fortfarande: nedladdning med varningstext
  const w = Q.entryStatus({ status: 'warning', trackedDownloadStatus: 'warning', trackedDownloadState: 'downloading', size: 100, sizeleft: 90, statusMessages: [{ title: 'The download is stalled with no connections', messages: [] }] });
  assert.deepEqual([w.state, w.warning], ['downloading', 'The download is stalled with no connections']);
  assert.ok(Q.errorText({ errorMessage: 'x'.repeat(400) }).length <= 160);
});

test('arrqueue: flera poster och titelns status', () => {
  const c = Q.combine([Q.entryStatus({ status: 'downloading', size: 100, sizeleft: 50 }), Q.entryStatus({ status: 'queued', size: 300, sizeleft: 300 })]);
  assert.deepEqual([c.state, c.percent, c.counts.downloading, c.counts.queued], ['downloading', 12, 1, 1], 'procent räknas på byte');
  assert.equal(Q.combine([]), null);
  assert.equal(Q.combine([Q.entryStatus({ status: 'downloading' }), Q.entryStatus({ status: 'failed' })]).state, 'error', 'fel syns först');
  // Film
  assert.equal(Q.itemStatus({ searching: true }).state, 'searching');
  assert.equal(Q.itemStatus({}).state, 'notFound');
  assert.equal(Q.itemStatus({ released: false }).state, 'unreleased');
  assert.equal(Q.itemStatus({ have: 1 }).state, 'importing', 'Radarr har filen men den finns inte i biblioteket än');
  assert.equal(Q.itemStatus({ have: 1, inLibrary: true }).state, 'available');
  assert.equal(Q.itemStatus({ exists: false }).state, 'gone');
  assert.equal(Q.itemStatus({ queue: [{ status: 'downloading', size: 10, sizeleft: 5 }], searching: true }).state, 'downloading', 'kön går före sökningen');
  // Serie: 3 av 10 klara, 2 laddas ner, 1 väntar → 4 saknas
  const s = Q.itemStatus({ have: 3, total: 10, inLibrary: true, queue: [{ status: 'downloading', size: 10, sizeleft: 5 }, { status: 'downloading', size: 10, sizeleft: 5 }, { status: 'queued' }] });
  assert.deepEqual([s.state, s.have, s.total, s.downloading, s.queued, s.missing], ['downloading', 3, 10, 2, 1, 4]);
  assert.equal(Q.itemStatus({ have: 0, total: 0 }).state, 'unreleased', 'inga avsnitt sända');
  // Sökkommandon
  const cmds = [{ name: 'MoviesSearch', status: 'started', body: { movieIds: [7] } }, { name: 'RssSync', status: 'started', body: {} }, { name: 'MoviesSearch', status: 'completed', body: { movieIds: [8] } }];
  assert.equal(Q.isSearching(cmds, b => (b.movieIds || []).includes(7)), true);
  assert.equal(Q.isSearching(cmds, b => (b.movieIds || []).includes(8)), false, 'klart sökkommando');
  assert.equal(Q.isSearching(null, () => true), false);
});

// ---------- progress() mot låtsasservrarna ----------
const status = async (row) => { arr.clearStatusCache(); return (await arr.progress([get('SELECT * FROM requests WHERE id=?', row.id)])).get(row.id); };
let movie;
test('film: skickas, id sparas, söker → laddas ner → fel → hittades inte → finns', async () => {
  ({ row: movie } = arr.create({ id: 2, name: 'bo' }, { kind: 'movie', tmdbId: 329865, title: 'Arrival', year: 2016 }));
  const sent = await arr.send(movie, async () => null);
  assert.deepEqual(sent, { added: true, id: 7 }, 'Radarrs id kommer tillbaka');
  arr.setArrId(movie.id, sent.id); arr.setStatus(movie.id, 'sent');
  assert.equal(get('SELECT arr_id FROM requests WHERE id=?', movie.id).arr_id, 7);
  // Nyss skickad, inget i kön: söker
  let d = await status(movie);
  assert.equal(d.state, 'searching'); assert.equal(d.service, 'Radarr'); assert.equal(d.libraryId, null);
  // I kön: 64 %, klar om 12 min
  R.queue = [{ id: 1, movieId: 7, status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 4e9, sizeleft: 1.44e9,
    estimatedCompletionTime: new Date(Date.now() + 12 * 60e3).toISOString(), timeleft: '00:12:00' }, { id: 2, movieId: 99, status: 'downloading', size: 1, sizeleft: 1 }];
  d = await status(movie);
  assert.equal(d.state, 'downloading'); assert.equal(d.percent, 64); assert.ok(Math.abs(d.eta - 720) <= 2, `eta ${d.eta}`);
  // qBittorrent svarar inte / importen spärrad
  R.queue = [{ movieId: 7, status: 'downloadClientUnavailable', size: 100, sizeleft: 100 }];
  assert.deepEqual([(await status(movie)).state, (await status(movie)).reason], ['error', 'client']);
  R.queue = [{ movieId: 7, status: 'completed', trackedDownloadStatus: 'warning', trackedDownloadState: 'importBlocked', statusMessages: [{ title: 'x', messages: ['Not a Custom Format upgrade'] }] }];
  assert.deepEqual([(await status(movie)).state, (await status(movie)).error], ['error', 'Not a Custom Format upgrade']);
  // Tom kö, skickades för länge sedan: söker medan sökkommandot pågår, annars hittades inte
  R.queue = [];
  run('UPDATE requests SET updated=updated-3600 WHERE id=?', movie.id);
  R.commands = [{ name: 'MoviesSearch', status: 'started', body: { movieIds: [7] } }];
  assert.equal((await status(movie)).state, 'searching');
  R.commands = [{ name: 'MoviesSearch', status: 'completed', body: { movieIds: [7] } }];
  assert.equal((await status(movie)).state, 'notFound');
  R.movies[7].isAvailable = false;
  assert.equal((await status(movie)).state, 'unreleased');
  R.movies[7].isAvailable = true;
  // Radarr har filen men biblioteket inte: läggs in – bakgrundskontrollen skannar rätt bibliotek en gång (inte igen inom 10 min)
  R.movies[7].hasFile = true;
  assert.equal((await status(movie)).state, 'importing');
  const scans = [];
  arr.clearStatusCache();
  assert.equal(await arr.watchOnce((p) => scans.push([p, arr.libIdsFor(p)])), 1);
  assert.deepEqual(scans, [['/media/Filmer/Arrival (2016)', [2]]]);
  assert.equal(await arr.watchOnce((p) => scans.push(p)), 0, 'ingen ny skanning direkt');
  // Finns i biblioteket: markAvailable → notis till administratören och till den som önskade (egen ntfy-adress)
  run("UPDATE users SET notify_personal=? WHERE id=2", JSON.stringify({ kind: 'ntfy', url: 'https://ntfy.example/bos-amne' }));
  const posted = [];
  follows.setPoster(async (url, body) => { posted.push({ url, body: JSON.parse(body) }); });
  run("INSERT INTO items(library_id,kind,title,tmdb_id,added) VALUES(2,'movie','Arrival',329865,0)");
  arr.markAvailable();
  await new Promise(r => setTimeout(r, 50));
  assert.equal(get('SELECT status FROM requests WHERE id=?', movie.id).status, 'available');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].body.topic, 'bos-amne');
  assert.equal(posted[0].body.message, 'Arrival (2016) som du önskade finns nu i biblioteket.');
  // Tillgängliga filmer följs inte längre (inga fler anrop)
  arr.clearStatusCache(); calls.length = 0;
  assert.equal((await arr.progress([get('SELECT * FROM requests WHERE id=?', movie.id)])).size, 0);
  assert.deepEqual(calls, []);
});

test('serie: id slås upp på TMDB-id, avsnitt och säsonger räknas', async () => {
  // Äldre önskan utan arr_id
  const { row } = arr.create({ id: 2, name: 'bo' }, { kind: 'show', tmdbId: 1399, title: 'Bron', year: 2011 });
  arr.setStatus(row.id, 'sent'); run('UPDATE requests SET updated=updated-3600 WHERE id=?', row.id);
  S.queue = [{ seriesId: 42, seasonNumber: 2, episodeId: 1, status: 'downloading', size: 100, sizeleft: 40, timeleft: '00:05:00' },
    { seriesId: 42, seasonNumber: 2, episodeId: 2, status: 'downloading', size: 100, sizeleft: 80, timeleft: '00:20:00' },
    { seriesId: 42, seasonNumber: 2, episodeId: 3, status: 'queued', size: 100, sizeleft: 100 }];
  let d = await status(row);
  assert.equal(get('SELECT arr_id FROM requests WHERE id=?', row.id).arr_id, 42, 'id sparas');
  assert.deepEqual([d.state, d.have, d.total, d.downloading, d.queued, d.missing, d.percent, d.eta], ['downloading', 3, 10, 2, 1, 4, 26, 1200]);
  assert.deepEqual(d.seasons, [{ season: 1, have: 3, total: 3, downloading: 0 }, { season: 2, have: 0, total: 7, downloading: 3 }]);
  // Första avsnitten finns i biblioteket (önskan blir tillgänglig) – statusen följs ändå medan avsnitt saknas
  run("INSERT INTO items(library_id,kind,title,tmdb_id,added) VALUES(1,'show','Bron',1399,0)");
  arr.markAvailable();
  assert.equal(get('SELECT status FROM requests WHERE id=?', row.id).status, 'available');
  S.queue = [];
  d = await status(row);
  assert.equal(d.state, 'notFound'); assert.ok(d.libraryId > 0); assert.equal(d.missing, 7);
  // Alla avsnitt klara
  S.series[42].statistics.episodeFileCount = 10;
  assert.equal((await status(row)).state, 'available');
  // Borttagen ur Sonarr
  delete S.series[42];
  run('UPDATE requests SET arr_id=NULL WHERE id=?', row.id);
  assert.equal((await status(row)).state, 'available', 'finns hemma även om Sonarr inte har den kvar');
});

test('cache: samma kö hämtas en gång per 15 s, och en Radarr som inte svarar ger offline', async () => {
  const { row } = arr.create({ id: 1, name: 'anna' }, { kind: 'movie', tmdbId: 1, title: 'Annan', year: 2020 });
  arr.setStatus(row.id, 'sent'); arr.setArrId(row.id, 7);
  R.movies[7].hasFile = false;
  arr.clearStatusCache(); calls.length = 0;
  const rows = [get('SELECT * FROM requests WHERE id=?', row.id)];
  await arr.progress(rows); await arr.progress(rows); await arr.progress(rows);
  assert.equal(calls.filter(c => c.startsWith('radarr GET /api/v3/queue')).length, 1);
  assert.equal(calls.filter(c => c.startsWith('radarr GET /api/v3/movie/7')).length, 1);
  // Kön utan filmerna (includeMovie=false) och utan okända poster
  assert.match(calls.find(c => c.includes('/queue')), /includeMovie=false/);
  const port = radarr.address().port;
  await new Promise(r => radarr.close(r));
  arr.clearStatusCache();
  const d = (await arr.progress(rows)).get(row.id);
  assert.deepEqual([d.state, d.service], ['offline', 'Radarr']);
  radarr.listen(port);
});
