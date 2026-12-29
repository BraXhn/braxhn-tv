// Lidarr: önskningar av album och artister mot ett låtsas-Lidarr (lokal http-server som svarar som Lidarrs API v1),
// webhooken som skannar musikbiblioteket och markerar önskan som tillgänglig, nedladdningsstatus ur Lidarrs kö, och
// tabellen music_requests på en databas från en äldre version. Servern körs i samma process. Kräver ffmpeg (riktiga
// ljudfiler skannas in).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadSql } from './fixtures/db/make.mjs';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-lidarr-'));
const MEDIA = path.join(ROOT, 'media');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  MUSIC_LOUDNESS: '0', MUSIC_SONIC: '0', MUSIC_META: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod'),
  MUSICBRAINZ_URL: 'http://127.0.0.1:9/mb' });
fs.mkdirSync(MEDIA, { recursive: true });

// ---------- låtsas-Lidarr ----------
const KEY = 'lidarr-hemlig-nyckel-123';
const KENT = '11111111-1111-4111-8111-111111111111', ISOLA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', VAPEN = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ABBA = '44444444-4444-4444-8444-444444444444', ROBYN = '55555555-5555-4555-8555-555555555555';
const kentArtist = { artistName: 'Kent', foreignArtistId: KENT, artistType: 'Group', overview: 'Svenskt rockband', images: [{ coverType: 'poster', url: '/MediaCoverProxy/k1/poster.jpg', remoteUrl: 'https://assets.fanart.tv/kent.jpg' }] };
const ALBUMS = {
  [ISOLA]: { title: 'Isola', foreignAlbumId: ISOLA, releaseDate: '1997-11-03T00:00:00Z', albumType: 'Album', artist: kentArtist,
    images: [{ coverType: 'cover', url: '/MediaCoverProxy/i1/cover.jpg', remoteUrl: 'https://coverartarchive.org/release/x/front.jpg' }] },
  // Finns redan i Lidarr men bevakas inte
  [VAPEN]: { id: 50, artistId: 7, monitored: false, title: 'Vapen & ammunition', foreignAlbumId: VAPEN, releaseDate: '2002-04-03', albumType: 'Album',
    artist: { ...kentArtist, id: 7 }, statistics: { trackCount: 11, trackFileCount: 0 }, images: [] },
};
const ARTISTS = {
  [ABBA]: { artistName: 'ABBA', foreignArtistId: ABBA, images: [{ coverType: 'poster', remoteUrl: 'https://evil.example.com/x.jpg' }] },
  // Finns redan i Lidarr, bevakas inte
  [ROBYN]: { id: 9, artistName: 'Robyn', foreignArtistId: ROBYN, monitored: false, monitorNewItems: 'none', qualityProfileId: 1, images: [] },
};
const calls = [];
let queue = [];
const jpg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');
const fake = http.createServer((q, r) => {
  let b = ''; q.on('data', d => b += d);
  q.on('end', () => {
    const u = new URL(q.url, 'http://x');
    calls.push({ m: q.method, p: u.pathname, q: u.searchParams, b: b ? JSON.parse(b) : null });
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.headers['x-api-key'] !== KEY) return J({ message: 'Unauthorized' }, 401);
    if (u.pathname.startsWith('/MediaCoverProxy/')) { r.writeHead(200, { 'Content-Type': 'image/jpeg' }); return r.end(jpg); }
    const p = u.pathname.replace(/^\/api\/v1/, ''), term = u.searchParams.get('term') || '';
    if (p === '/system/status') return J({ version: '2.9.6.4552', appName: 'Lidarr' });
    if (p === '/qualityprofile') return J([{ id: 1, name: 'Any' }, { id: 3, name: 'Lossless' }]);
    if (p === '/metadataprofile') return J([{ id: 1, name: 'Standard' }, { id: 2, name: 'Bara album' }]);
    if (p === '/rootfolder') return J([{ path: '/music', freeSpace: 2e12, defaultQualityProfileId: 1, defaultMetadataProfileId: 1 }]);
    if (p === '/album/lookup') {
      if (term.startsWith('lidarr:')) return J(ALBUMS[term.slice(7)] ? [ALBUMS[term.slice(7)]] : []);
      return J(/kent|isola/i.test(term) ? Object.values(ALBUMS) : []);
    }
    if (p === '/artist/lookup') {
      if (term.startsWith('lidarr:')) return J(ARTISTS[term.slice(7)] ? [ARTISTS[term.slice(7)]] : term.slice(7) === KENT ? [kentArtist] : []);
      return J(/abba/i.test(term) ? [ARTISTS[ABBA]] : /kent/i.test(term) ? [kentArtist] : []);
    }
    if (p === '/album' && q.method === 'POST') return J({ id: 77 }, 201);
    if (p === '/album' && q.method === 'GET') return J([{ id: 90, monitored: false }, { id: 91, monitored: true }]);
    if (p === '/artist' && q.method === 'POST') return J({ id: 78 }, 201);
    if (/^\/artist\/\d+$/.test(p) && q.method === 'PUT') return J({ id: 9 }, 202);
    if (p === '/album/monitor' && q.method === 'PUT') return J([], 202);
    if (p === '/command' && q.method === 'POST') return J({ id: 1 }, 201);
    if (p === '/queue') return J({ page: 1, totalRecords: queue.length, records: queue });
    J({ message: 'NotFound' }, 404);
  });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const LIDARR = `http://127.0.0.1:${fake.address().port}`;

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const lidarr = await import('../server/lidarr.js');
const arr = await import('../server/arr.js');
const app = await import('../server/app.js');
const web = http.createServer(app.handle);
await new Promise(r => web.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${web.address().port}`;
after(() => { fake.close(); web.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const ANNA = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna','x',1,0)").lastInsertRowid);
const BO = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('bo','x',0,0)").lastInsertRowid);
const KID = Number(D.run("INSERT INTO users(name,pass,is_admin,created,parent_id,max_age) VALUES('lisa','x',0,0,?,7)", BO).lastInsertRowid);
const tok = { [ANNA]: auth.createSession(ANNA, 'app'), [BO]: auth.createSession(BO, 'app'), [KID]: auth.createSession(KID, 'app') };
async function api(uid, p, { method = 'GET', body } = {}) {
  const r = await fetch(B + p, { method, headers: { ...(uid ? { Authorization: `Bearer ${tok[uid]}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, ct, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const lidarrCalls = (m, p) => calls.filter(c => c.m === m && c.p === '/api/v1' + p);
const MUSIC = path.join(MEDIA, 'Musik');
fs.mkdirSync(MUSIC, { recursive: true });
const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", MUSIC).lastInsertRowid);

t('inställningar: profiler och rotmapp hämtas från Lidarr, API-nyckeln lämnas aldrig ut', async () => {
  assert.equal((await api(BO, '/api/integrations/lidarr')).status, 403);
  assert.equal((await api(ANNA, '/api/integrations/lidarr', { method: 'PUT', body: { url: 'ftp://fel' } })).status, 400);
  assert.equal((await api(ANNA, '/api/integrations/lidarr', { method: 'PUT', body: { url: LIDARR + '/', key: KEY } })).status, 200);
  const o = await api(ANNA, '/api/integrations/lidarr/options');
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.equal(o.data.version, '2.9.6.4552');
  assert.deepEqual(o.data.profiles.map(p => p.name), ['Any', 'Lossless']);
  assert.deepEqual(o.data.metaProfiles.map(p => p.name), ['Standard', 'Bara album']);
  assert.equal(o.data.roots[0].path, '/music');
  assert.equal((await api(ANNA, '/api/integrations/lidarr', { method: 'PUT', body: { profile: 3, metaProfile: 2, root: '/music' } })).status, 200);
  const g = await api(ANNA, '/api/integrations/lidarr');
  assert.equal(g.data.url, LIDARR);
  assert.equal(g.data.keySet, true);
  assert.equal(g.data.profile, 3);
  assert.equal(g.data.metaProfile, 2);
  assert.match(g.data.webhookPath, /^\/api\/webhook\/lidarr\?key=/);
  assert.ok(!JSON.stringify(g.data).includes(KEY), 'nyckeln syns inte');
  // Tom nyckel skriver inte över den sparade
  await api(ANNA, '/api/integrations/lidarr', { method: 'PUT', body: { key: '' } });
  assert.equal(D.getSetting('lidarr_key'), KEY);
  // Fel nyckel: begripligt fel från Lidarr
  D.setSetting('lidarr_key', 'fel');
  const bad = await api(ANNA, '/api/integrations/lidarr/options');
  assert.equal(bad.status, 502);
  assert.match(bad.data.error, /Lidarr 401/);
  D.setSetting('lidarr_key', KEY);
});

t('sökning: album från Lidarr med omslag via servern, barnprofiler kan inte önska', async () => {
  assert.equal((await api(KID, '/api/music-requests/search?kind=album&q=kent')).status, 403);
  const kidList = await api(KID, '/api/music-requests');
  assert.equal(kidList.data.canRequest, false);
  assert.deepEqual(kidList.data.items, []);
  const r = await api(BO, '/api/music-requests/search?kind=album&q=kent');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const isola = r.data.find(x => x.mbid === ISOLA);
  assert.equal(isola.title, 'Isola');
  assert.equal(isola.artist, 'Kent');
  assert.equal(isola.year, 1997);
  assert.equal(isola.inLibrary, null);
  assert.equal(isola.request, null);
  assert.match(isola.poster, /^\/api\/lidarr\/cover\?u=/);
  const img = await api(BO, isola.poster);
  assert.equal(img.status, 200);
  assert.equal(img.ct, 'image/jpeg');
  assert.deepEqual(img.data, jpg);
  // Bara Lidarr och kända bildtjänster – aldrig en godtycklig adress
  assert.equal((await api(BO, '/api/lidarr/cover?u=' + encodeURIComponent('https://evil.example.com/x.jpg'))).status, 400);
  assert.equal((await api(BO, '/api/lidarr/cover?u=' + encodeURIComponent('/api/v1/system/status'))).status, 400);
  assert.equal((await api(BO, '/api/lidarr/cover?u=' + encodeURIComponent('/MediaCoverProxy/../api/v1/queue'))).status, 400);
  assert.equal((await api(null, isola.poster)).status, 401);
  // Artister: bild från en okänd värd skickas inte vidare
  const a = await api(BO, '/api/music-requests/search?kind=artist&q=abba');
  assert.equal(a.data[0].title, 'ABBA');
  assert.equal(a.data[0].poster, null);
  // Sökning på MusicBrainz-id
  const byId = await api(BO, `/api/music-requests/search?kind=album&q=${ISOLA}`);
  assert.deepEqual(byId.data.map(x => x.mbid), [ISOLA]);
});

t('önskan om ett album: väntar på godkännande, sedan läggs albumet och artisten till med rätt profil och söks', async () => {
  calls.length = 0;
  assert.equal((await api(BO, '/api/music-requests', { method: 'POST', body: { kind: 'album', mbid: 'inte-ett-id' } })).status, 400);
  const r = await api(BO, '/api/music-requests', { method: 'POST', body: { kind: 'album', mbid: ISOLA, title: 'Påhittad titel' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'pending');
  assert.equal(r.data.title, 'Isola', 'titeln kommer från Lidarr');
  assert.equal(r.data.artist, 'Kent');
  assert.equal(lidarrCalls('POST', '/album').length, 0, 'inget skickas före godkännandet');
  // Samma önskan igen: samma rad
  assert.equal((await api(BO, '/api/music-requests', { method: 'POST', body: { kind: 'album', mbid: ISOLA } })).data.id, r.data.id);
  assert.equal((await api(BO, `/api/music-requests/${r.data.id}/approve`, { method: 'POST' })).status, 403);
  const ok = await api(ANNA, `/api/music-requests/${r.data.id}/approve`, { method: 'POST' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.status, 'sent');
  const [post] = lidarrCalls('POST', '/album');
  assert.ok(post, 'albumet skickades till Lidarr');
  assert.equal(post.b.foreignAlbumId, ISOLA);
  assert.equal(post.b.monitored, true);
  assert.deepEqual(post.b.addOptions, { searchForNewAlbum: true });
  // Artisten saknades: läggs till med vald profil, metadataprofil och rotmapp, utan att andra album bevakas
  assert.equal(post.b.artist.foreignArtistId, KENT);
  assert.equal(post.b.artist.qualityProfileId, 3);
  assert.equal(post.b.artist.metadataProfileId, 2);
  assert.equal(post.b.artist.rootFolderPath, '/music');
  assert.equal(post.b.artist.monitored, true);
  assert.equal(post.b.artist.monitorNewItems, 'none');
  assert.deepEqual(post.b.artist.addOptions, { monitor: 'none', searchForMissingAlbums: false });
  // Listan: önskan med omslag
  const l = await api(BO, '/api/music-requests');
  assert.equal(l.data.canRequest, true);
  assert.equal(l.data.items[0].kind, 'album');
  assert.match(l.data.items[0].poster, /^\/api\/lidarr\/cover\?u=/);
});

t('album som redan finns i Lidarr: börjar bevakas och Lidarr söker', async () => {
  calls.length = 0;
  const r = await api(ANNA, '/api/music-requests', { method: 'POST', body: { kind: 'album', mbid: VAPEN } });
  assert.equal(r.data.status, 'sent', JSON.stringify(r.data));
  assert.deepEqual(lidarrCalls('PUT', '/album/monitor')[0].b, { albumIds: [50], monitored: true });
  assert.deepEqual(lidarrCalls('POST', '/command')[0].b, { name: 'AlbumSearch', albumIds: [50] });
  assert.equal(lidarrCalls('POST', '/album').length, 0);
});

t('önskan om en artist: administratörens skickas direkt med alla album bevakade och sökning', async () => {
  calls.length = 0;
  const r = await api(ANNA, '/api/music-requests', { method: 'POST', body: { kind: 'artist', mbid: ABBA } });
  assert.equal(r.data.status, 'sent', JSON.stringify(r.data));
  const [post] = lidarrCalls('POST', '/artist');
  assert.equal(post.b.foreignArtistId, ABBA);
  assert.equal(post.b.qualityProfileId, 3);
  assert.equal(post.b.metadataProfileId, 2);
  assert.equal(post.b.rootFolderPath, '/music');
  assert.equal(post.b.monitored, true);
  assert.equal(post.b.monitorNewItems, 'all');
  assert.deepEqual(post.b.addOptions, { monitor: 'all', searchForMissingAlbums: true });
  // Artist som redan finns: bevakas, alla album bevakas och Lidarr söker
  calls.length = 0;
  const e = await api(ANNA, '/api/music-requests', { method: 'POST', body: { kind: 'artist', mbid: ROBYN } });
  assert.equal(e.data.status, 'sent');
  const put = lidarrCalls('PUT', '/artist/9')[0];
  assert.equal(put.b.monitored, true);
  assert.equal(put.b.monitorNewItems, 'all');
  assert.deepEqual(lidarrCalls('PUT', '/album/monitor')[0].b, { albumIds: [90], monitored: true });
  assert.deepEqual(lidarrCalls('POST', '/command')[0].b, { name: 'ArtistSearch', artistId: 9 });
});

t('automatiskt godkännande: en vanlig användares önskan skickas direkt', async () => {
  D.setSetting('requests_auto', '1');
  try {
    calls.length = 0;
    const r = await api(BO, '/api/music-requests', { method: 'POST', body: { kind: 'artist', mbid: KENT } });
    assert.equal(r.data.status, 'sent', JSON.stringify(r.data));
    assert.equal(lidarrCalls('POST', '/artist').length, 1);
  } finally { D.setSetting('requests_auto', '0'); }
});

t('var och en ser sina egna musikönskningar, administratören alla', async () => {
  const mine = (await api(BO, '/api/music-requests')).data.items;
  assert.deepEqual(mine.map(x => x.mbid).sort(), [ISOLA, KENT].sort());
  const allRows = (await api(ANNA, '/api/music-requests')).data.items;
  assert.equal(allRows.length, 5);
});

t('nedladdningsstatus ur Lidarrs kö (server/arrqueue.js): söker, laddas ner med procent och tid kvar, importeras, fel, hittades inte', async () => {
  const items = (await api(ANNA, '/api/music-requests')).data.items;
  const id = (kind, mbid) => items.find(x => x.kind === kind && x.mbid === mbid).id;
  queue = [
    { album: { foreignAlbumId: ISOLA }, artist: { foreignArtistId: KENT }, status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 1000, sizeleft: 400, timeleft: '00:05:30' },
    { album: { foreignAlbumId: VAPEN }, artist: { foreignArtistId: KENT }, status: 'completed', trackedDownloadStatus: 'ok', trackedDownloadState: 'importPending', size: 500, sizeleft: 0 },
    { album: { foreignAlbumId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }, artist: { foreignArtistId: ABBA }, status: 'warning', trackedDownloadStatus: 'error', trackedDownloadState: 'downloading',
      size: 100, sizeleft: 100, statusMessages: [{ title: 'x', messages: ['Ingen ljudfil hittades'] }] },
  ];
  lidarr.resetQueueCache();
  const s = await api(ANNA, '/api/music-requests/status');
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.deepEqual(s.data[id('album', ISOLA)], { state: 'downloading', percent: 60, eta: 330, message: null, reason: null });
  assert.equal(s.data[id('album', VAPEN)].state, 'importing');
  assert.equal(s.data[id('artist', ABBA)].state, 'error');
  assert.equal(s.data[id('artist', ABBA)].message, 'Ingen ljudfil hittades');
  assert.equal(s.data[id('artist', ROBYN)].state, 'searching');
  // Artisten Kent: alla hans album i kön räknas ihop
  assert.equal(s.data[id('artist', KENT)].state, 'downloading');
  assert.equal(s.data[id('artist', KENT)].percent, 73);
  assert.deepEqual((await api(KID, '/api/music-requests/status')).data, {});
  // Bo ser bara status för sina egna
  assert.deepEqual(Object.keys((await api(BO, '/api/music-requests/status')).data).map(Number).sort(), [id('album', ISOLA), id('artist', KENT)].sort((a, b) => a - b));
  // Skickad för länge sedan och inget i kön: Lidarr hittade inget än
  D.run("UPDATE music_requests SET updated=updated-3600 WHERE mbid=?", ROBYN);
  assert.equal((await api(ANNA, '/api/music-requests/status')).data[id('artist', ROBYN)].state, 'notFound');
});

t('webhook från Lidarr: fel nyckel nekas, import → skanning av musikbiblioteket → önskan blir tillgänglig', async () => {
  const w = (body, key = arr.webhookKey()) => api(null, `/api/webhook/lidarr?key=${encodeURIComponent(key)}`, { method: 'POST', body });
  assert.equal((await w({ eventType: 'Test' }, 'fel')).status, 403);
  const test0 = await w({ eventType: 'Test' });
  assert.equal(test0.status, 200);
  assert.equal(test0.data.scanned, 0);
  // Lidarr ser musiken under /music, här ligger den i media/Musik. Taggarna säger "Isola (Remastered)" – önskan känns
  // igen på mappen som Lidarr importerade till, inte bara på titeln.
  D.setSetting('arr_path_map', `/tv=/media/Serier,/music=${MUSIC}`);
  const dir = path.join(MUSIC, 'Kent', 'Isola (1997)');
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, title] of ['Om du var här', 'Saker man ser'].entries()) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
      '-metadata', `title=${title}`, '-metadata', 'artist=Kent', '-metadata', 'album=Isola (Remastered)', '-metadata', `track=${i + 1}`, path.join(dir, `0${i + 1} - ${title}.mp3`)]);
  }
  const parsed = lidarr.parseWebhook({ eventType: 'Download', artist: { name: 'Kent', path: '/music/Kent', mbId: KENT },
    albums: [{ id: 3, title: 'Isola', mbId: ISOLA }], trackFiles: [{ path: '/music/Kent/Isola (1997)/01 - Om du var här.mp3' }] });
  assert.deepEqual(parsed.libIds, [LIB]);
  assert.equal(parsed.path, path.join(MUSIC, 'Kent'));
  assert.deepEqual(parsed.dirs, [dir]);
  assert.deepEqual(parsed.albumMbids, [ISOLA]);
  // Okänd sökväg: alla musikbibliotek
  assert.deepEqual(lidarr.parseWebhook({ eventType: 'Download', artist: { path: '/annat/Kent' } }).libIds, [LIB]);

  const r = await w({ eventType: 'Download', isUpgrade: false, artist: { id: 1, name: 'Kent', path: '/music/Kent', mbId: KENT },
    albums: [{ id: 3, title: 'Isola', mbId: ISOLA, releaseDate: '1997-11-03' }],
    trackFiles: ['01 - Om du var här.mp3', '02 - Saker man ser.mp3'].map((f, i) => ({ id: i + 1, path: `/music/Kent/Isola (1997)/${f}`, quality: 'MP3-320' })) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.scanned, 1);
  const isola = () => D.get("SELECT * FROM music_requests WHERE kind='album' AND mbid=?", ISOLA);
  assert.equal(isola().path, dir, 'mappen kom ihåg');
  for (let i = 0; i < 100 && isola().status !== 'available'; i++) await sleep(100);
  assert.equal(isola().status, 'available');
  assert.equal(D.get("SELECT COUNT(*) AS n FROM tracks WHERE library_id=?", LIB).n, 2, 'låtarna skannades in');
  // Artisten Kent finns nu också i biblioteket
  assert.equal(D.get("SELECT status FROM music_requests WHERE kind='artist' AND mbid=?", KENT).status, 'available');
  assert.equal(D.get("SELECT status FROM music_requests WHERE kind='artist' AND mbid=?", ABBA).status, 'sent');
  // Sökningen visar nu att albumet finns och länkar till det
  const s = await api(BO, '/api/music-requests/search?kind=album&q=kent');
  const hit = s.data.find(x => x.mbid === ISOLA);
  assert.equal(hit.request, 'available');
  assert.equal(hit.inLibrary.album, D.get("SELECT id FROM albums WHERE title='Isola (Remastered)'").id);
});

t('ett album som redan finns i biblioteket blir tillgängligt direkt (namnet matchar)', async () => {
  const d = path.join(MUSIC, 'Kent', 'Vapen');
  fs.mkdirSync(d, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
    '-metadata', 'title=Dom andra', '-metadata', 'artist=Kent', '-metadata', 'album=Vapen & Ammunition', path.join(d, '01.mp3')]);
  const { scan } = await import('../server/scanner.js');
  await scan(LIB);
  for (let i = 0; i < 50 && D.get("SELECT status FROM music_requests WHERE mbid=?", VAPEN).status !== 'available'; i++) await sleep(100);
  assert.equal(D.get("SELECT status FROM music_requests WHERE mbid=?", VAPEN).status, 'available');
  // Bo:s egen väntande önskan kan tas bort av honom, inte en skickad
  const own = (await api(ANNA, '/api/music-requests')).data.items.find(x => x.mbid === ABBA);
  assert.equal((await api(BO, `/api/music-requests/${own.id}`, { method: 'DELETE' })).status, 403);
  assert.equal((await api(ANNA, `/api/music-requests/${own.id}`, { method: 'DELETE' })).status, 200);
});

// ---------- en databas från en äldre version ----------
test('uppgradering: music_requests skapas bredvid requests, gamla önskningar rörs inte och en andra start ändrar inget', () => {
  const cfg = path.join(ROOT, 'old', 'config');
  fs.mkdirSync(cfg, { recursive: true });
  const file = path.join(cfg, 'braxhn-tv.db');
  loadSql(file, fs.readFileSync(path.join(REPO, 'test', 'fixtures', 'db', '0.9.3.sql'), 'utf8'));
  const old = new DatabaseSync(file);
  const reqSql = old.prepare("SELECT sql FROM sqlite_master WHERE name='requests'").get()?.sql;
  assert.ok(reqSql, 'fixturen har requests');
  const uid = old.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
  old.prepare("INSERT INTO requests(user_id,user_name,kind,tmdb_id,title,year,status,created) VALUES(?,?,?,?,?,?,?,?)").run(uid, 'anna', 'movie', 329865, 'Arrival', 2016, 'sent', 1700000000);
  assert.equal(old.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='music_requests'").get().n, 0);
  old.close();
  const env = { ...process.env, CONFIG_DIR: cfg, TRANSCODE_DIR: path.join(ROOT, 'old', 'tc'), MEDIA_ROOT: path.join(ROOT, 'old', 'media'), DVR_DIR: path.join(ROOT, 'old', 'rec'), PODCAST_DIR: path.join(ROOT, 'old', 'pod') };
  const code = `await import(${JSON.stringify(pathToFileURL(path.join(REPO, 'server', 'lidarr.js')).href)});`;
  const start = () => { const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 30000 }); assert.equal(r.status, 0, r.stderr); };
  start();
  const db = new DatabaseSync(file);
  // arr.js lägger till kolumnerna arr_id (nedladdningsstatus) , pushed och delivered (push till den som önskade) med ALTER TABLE – det är
  // tillåtet, men tabellen får inte byggas om
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='requests'").get().sql.replace(/, arr_id INTEGER(, pushed TEXT, delivered TEXT)?\)$/, ')'), reqSql, 'requests byggs inte om');
  assert.deepEqual({ ...db.prepare('SELECT kind, tmdb_id, title, status FROM requests').get() }, { kind: 'movie', tmdb_id: 329865, title: 'Arrival', status: 'sent' });
  const cols = db.prepare('PRAGMA table_info(music_requests)').all().map(c => c.name);
  for (const c of ['kind', 'mbid', 'artist_mbid', 'title', 'artist', 'status', 'path', 'user_id']) assert.ok(cols.includes(c), c);
  db.prepare("INSERT INTO music_requests(user_id,user_name,kind,mbid,title,created) VALUES(?,?,?,?,?,?)").run(uid, 'anna', 'album', ISOLA, 'Isola', 1);
  assert.throws(() => db.prepare("INSERT INTO music_requests(user_id,user_name,kind,mbid,title,created) VALUES(?,?,?,?,?,?)").run(uid, 'anna', 'album', ISOLA, 'Isola', 1), /UNIQUE/);
  assert.throws(() => db.prepare("INSERT INTO music_requests(kind,mbid,title,created) VALUES('movie','x','y',1)").run(), /CHECK/);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  db.close();
  start();
  const again = new DatabaseSync(file, { readOnly: true });
  assert.equal(again.prepare('SELECT COUNT(*) AS n FROM music_requests').get().n, 1, 'andra starten behåller raden');
  assert.equal(again.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 1);
  again.close();
});
