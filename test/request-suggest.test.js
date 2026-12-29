// Önska från sökningen (GET /api/requests/suggest): låt → albumet låten finns på → reserven singel/EP (server/songalbum.js,
// rena funktioner och musikförslagen med låtsade Lidarr- och MusicBrainz-svar), och att en önskad serie alltid ger hela
// säsonger i Sonarr (server/arr.js seasonPlan, needsSeasons och send mot ett låtsat Sonarr). Inga riktiga anrop.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-suggest-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
process.env.NODE_ENV = 'test';

const S = await import('../server/songalbum.js');
const A = await import('../server/arr.js');

// Låtsat Sonarr (lokal http-server som svarar som /api/v3): sonarr.series = serien som finns där (null = ny)
const sonarr = { series: null, calls: [] };
const fake = http.createServer((q, r) => {
  let b = ''; q.on('data', d => b += d);
  q.on('end', () => {
    const u = new URL(q.url, 'http://x');
    const p = u.pathname.replace(/^\/api\/v3/, '');
    sonarr.calls.push({ m: q.method, p, b: b ? JSON.parse(b) : null });
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    const seasons = [{ seasonNumber: 0, monitored: false }, { seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: false }];
    if (p === '/series/lookup') return J([sonarr.series || { title: 'Bron', tvdbId: 252, seasons }]);
    if (p === '/qualityprofile') return J([{ id: 4 }]);
    if (p === '/rootfolder') return J([{ path: '/tv' }]);
    if (p === '/series' && q.method === 'POST') return J({ id: 42 }, 201);
    if (/^\/series\/\d+$/.test(p)) return J(q.method === 'PUT' ? { id: 42 } : sonarr.series, q.method === 'PUT' ? 202 : 200);
    if (p === '/command') return J({ id: 1 }, 201);
    J({ message: 'NotFound' }, 404);
  });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
after(() => fake.close());
const D = await import('../server/db.js');
D.setSetting('sonarr_url', `http://127.0.0.1:${fake.address().port}`);
D.setSetting('sonarr_key', 'nyckel');
const row = { kind: 'show', tmdb_id: 1 };
const tvdbOf = async () => 252;

const ALBUM = '11111111-1111-4111-8111-111111111111', SINGLE = '22222222-2222-4222-8222-222222222222', BEST_OF = '33333333-3333-4333-8333-333333333333';
const LIVE = '44444444-4444-4444-8444-444444444444', EP = '55555555-5555-4555-8555-555555555555';
const rg = (id, primary, extra = [], title = 'Skivan') => ({ id, title, 'primary-type': primary, 'secondary-types': extra });
const rec = (title, artist, releases, score = 100) => ({ title, score, 'artist-credit': [{ name: artist, artist: { id: 'a-' + artist } }], releases });

test('groupRank: album först, sedan live/soundtrack, samlingar, EP och singel; annat går inte att önska', () => {
  assert.equal(S.groupRank(rg(ALBUM, 'Album')), 0);
  assert.equal(S.groupRank(rg(ALBUM, 'Album', ['Live'])), 1);
  assert.equal(S.groupRank(rg(ALBUM, 'Album', ['Compilation'])), 2);
  assert.equal(S.groupRank(rg(ALBUM, 'EP')), 3);
  assert.equal(S.groupRank(rg(ALBUM, 'Single')), 4);
  assert.equal(S.groupRank(rg(ALBUM, 'Broadcast')), null);
  assert.equal(S.groupRank({}), null);
  assert.equal(S.groupRank(null), null);
});

test('albumsForSong: låten → albumet den finns på (inte singeln eller samlingen)', () => {
  const out = S.albumsForSong([rec('Dancing Queen', 'ABBA', [
    { title: 'Dancing Queen', date: '1976-08-16', 'release-group': rg(SINGLE, 'Single', [], 'Dancing Queen') },
    { title: 'Gold', date: '1992-09-21', 'release-group': rg(BEST_OF, 'Album', ['Compilation'], 'Gold') },
    { title: 'Arrival', date: '1976-10-11', 'release-group': rg(ALBUM, 'Album', [], 'Arrival') },
  ])]);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { mbid: ALBUM, title: 'Arrival', artist: 'ABBA', artistMbid: 'a-ABBA', year: 1976, type: 'album', song: 'Dancing Queen', single: false });
});

test('albumsForSong: samma typ → den äldsta utgåvan; live före samling', () => {
  const out = S.albumsForSong([rec('Låten', 'Bandet', [
    { date: '2010', 'release-group': rg(BEST_OF, 'Album', ['Compilation'], 'Samlingen') },
    { date: '2005-03-01', 'release-group': rg(LIVE, 'Album', ['Live'], 'Live 2005') },
    { date: '2001', 'release-group': rg(EP, 'Album', ['Live'], 'Live 2001') },
  ])]);
  assert.equal(out[0].title, 'Live 2001');
  assert.equal(out[0].year, 2001);
});

test('albumsForSong: reserven är en EP eller singel när låten inte finns på något album', () => {
  const out = S.albumsForSong([rec('Bara singel', 'Artisten', [
    { date: '2024-05-01', 'release-group': rg(SINGLE, 'Single', [], 'Bara singel') },
    { date: '2024-06-01', 'release-group': rg(EP, 'EP', [], 'EP:n') },
  ])]);
  assert.equal(out.length, 1);
  assert.equal(out[0].mbid, EP);
  assert.equal(out[0].type, 'ep');
  assert.equal(out[0].single, true);
  const only = S.albumsForSong([rec('Bara singel', 'Artisten', [{ 'release-group': rg(SINGLE, 'Single', [], 'Bara singel') }])]);
  assert.equal(only[0].type, 'single');
  assert.equal(only[0].year, null);
});

test('albumsForSong: osäkra träffar bort, en post per låt och artist, ordning efter träffsäkerhet, inga dubbletter', () => {
  const out = S.albumsForSong([
    rec('Låten', 'Bandet', [{ date: '1999', 'release-group': rg(ALBUM, 'Album', [], 'Första') }], 90),
    rec('Låten', 'Bandet', [{ date: '2000', 'release-group': rg(LIVE, 'Album', [], 'Nyare') }], 85),
    rec('Låten', 'Någon annan', [{ date: '2003', 'release-group': rg(BEST_OF, 'Album', [], 'Cover') }], 95),
    rec('Annan låt', 'Bandet', [{ 'release-group': rg(ALBUM, 'Album', [], 'Första') }], 99),
    rec('Osäker', 'X', [{ 'release-group': rg(EP, 'Album') }], 40),
    rec('Utan skivor', 'Y', []),
    rec('Trasig', 'Z', [{ 'release-group': { id: 'inte-ett-id', 'primary-type': 'Album' } }, { 'release-group': null }]),
  ]);
  assert.deepEqual(out.map(x => [x.song, x.artist, x.title]), [['Annan låt', 'Bandet', 'Första'], ['Låten', 'Någon annan', 'Cover']]);
  assert.deepEqual(S.albumsForSong(null), []);
  assert.deepEqual(S.albumsForSong([{ score: 100 }]), []);
  assert.equal(S.albumsForSong(Array.from({ length: 9 }, (_, i) => rec('L' + i, 'A' + i, [{ 'release-group': rg(`${i}${ALBUM.slice(1)}`, 'Album') }]))).length, 4);
});

test('mbQuery: tecken som betyder något i MusicBrainz frågespråk skyddas', () => {
  assert.equal(S.mbQuery('AC/DC: "T.N.T"'), 'AC\\/DC\\: \\"T.N.T\\"');
  assert.equal(S.mbQuery('  Kent  '), 'Kent');
  assert.equal(S.mbQuery('a && b || c!'), 'a \\&& b \\|| c\\!');
  assert.equal(S.mbQuery('x'.repeat(300)).length, 100);
});

const lidarrAlbum = (mbid, title) => ({ kind: 'album', mbid, title, artist: 'ABBA', year: 1976, type: 'Album', poster: null, inLidarr: false, monitored: false });

test('musicSuggestions: låten → albumet i Lidarr först, sedan album och artister på namnet', async () => {
  const looked = [];
  const r = await S.musicSuggestions('dancing queen', {
    albums: async () => [lidarrAlbum(BEST_OF, 'Gold')],
    artists: async () => [{ kind: 'artist', mbid: SINGLE, title: 'ABBA' }],
    recordings: async () => [rec('Dancing Queen', 'ABBA', [{ date: '1976', 'release-group': rg(ALBUM, 'Album', [], 'Arrival') }])],
    lookupAlbum: async (m) => { looked.push(m); return m === ALBUM ? lidarrAlbum(ALBUM, 'Arrival') : null; },
  });
  assert.deepEqual(looked, [ALBUM]);
  assert.deepEqual(r.items.map(x => [x.title, x.song || null, x.single ?? null]), [['Arrival', 'Dancing Queen', false], ['Gold', null, null], ['ABBA', null, null]]);
  assert.equal(r.note, null);
});

test('musicSuggestions: albumet som Lidarr redan hittat på namnet slås inte upp igen och visas en gång, med låten', async () => {
  const r = await S.musicSuggestions('arrival', {
    albums: async () => [lidarrAlbum(ALBUM, 'Arrival')], artists: async () => [],
    recordings: async () => [rec('Arrival', 'ABBA', [{ 'release-group': rg(ALBUM, 'Album', [], 'Arrival') }])],
    lookupAlbum: async () => { throw new Error('ska inte anropas'); },
  });
  assert.deepEqual(r.items.map(x => [x.mbid, x.song]), [[ALBUM, 'Arrival']]);
});

test('musicSuggestions: förklaringen när låten inte går att önska, och fel i en källa stoppar inte de andra', async () => {
  const none = async () => [];
  let r = await S.musicSuggestions('ljudbok', { albums: none, artists: none, lookupAlbum: async () => null,
    recordings: async () => [rec('Ljudbok', 'Uppläsare', [{ 'release-group': rg(ALBUM, 'Other') }])] });
  assert.deepEqual(r, { items: [], note: 'noAlbum' });
  r = await S.musicSuggestions('singel', { albums: none, artists: none, lookupAlbum: async () => null,
    recordings: async () => [rec('Singel', 'A', [{ 'release-group': rg(SINGLE, 'Single') }])] });
  assert.deepEqual(r, { items: [], note: 'notInLidarr' });
  // Inga låtar alls (eller MusicBrainz avstängt): ingen förklaring, bara inga träffar
  r = await S.musicSuggestions('okänt', { albums: none, artists: none, lookupAlbum: async () => null, recordings: async () => null });
  assert.deepEqual(r, { items: [], note: null });
  r = await S.musicSuggestions('okänt', { albums: none, artists: none, lookupAlbum: async () => null });
  assert.deepEqual(r, { items: [], note: null });
  // Lidarr svarar inte men MusicBrainz gör det, och tvärtom
  const boom = async () => { throw new Error('nere'); };
  r = await S.musicSuggestions('låt', { albums: boom, artists: boom, lookupAlbum: async () => lidarrAlbum(ALBUM, 'Arrival'),
    recordings: async () => [rec('Låt', 'A', [{ 'release-group': rg(ALBUM, 'Album') }])] });
  assert.deepEqual(r.items.map(x => x.mbid), [ALBUM]);
  r = await S.musicSuggestions('kent', { albums: async () => [lidarrAlbum(EP, 'Isola')], artists: boom, lookupAlbum: boom, recordings: boom });
  assert.deepEqual(r.items.map(x => x.mbid), [EP]);
  assert.equal(r.note, null);
});

// ---------- serier: hela säsonger i Sonarr ----------

test('seasonPlan: alla vanliga säsonger bevakas, aldrig specialavsnitten; bara specialavsnitt → de', () => {
  assert.deepEqual(A.seasonPlan([{ seasonNumber: 0, monitored: true }, { seasonNumber: 1, monitored: false }, { seasonNumber: 2 }]).map(s => [s.seasonNumber, s.monitored]),
    [[0, false], [1, true], [2, true]]);
  assert.deepEqual(A.seasonPlan([{ seasonNumber: 0 }]).map(s => s.monitored), [true]);
  assert.deepEqual(A.seasonPlan(undefined), []);
});

test('needsSeasons: en serie i Sonarr utan bevakad säsong behöver bevakas', () => {
  assert.equal(A.needsSeasons({ monitored: true, seasons: [{ seasonNumber: 0, monitored: true }, { seasonNumber: 1, monitored: false }] }), true);
  assert.equal(A.needsSeasons({ monitored: false, seasons: [{ seasonNumber: 1, monitored: true }] }), true);
  assert.equal(A.needsSeasons({ monitored: true, seasons: [{ seasonNumber: 1, monitored: false }, { seasonNumber: 2, monitored: true }] }), false);
  assert.equal(A.needsSeasons({ monitored: true, seasons: [{ seasonNumber: 0, monitored: true }] }), false);
  assert.equal(A.needsSeasons({ monitored: true }), true);
  assert.equal(A.needsSeasons(null), true);
});


test('send: en ny serie läggs till med alla vanliga säsonger bevakade och sökning efter alla avsnitt', async () => {
  sonarr.series = null; sonarr.calls = [];
  assert.deepEqual(await A.send(row, tvdbOf), { added: true, id: 42 });
  const post = sonarr.calls.find(c => c.m === 'POST' && c.p === '/series');
  assert.deepEqual(post.b.seasons.map(s => [s.seasonNumber, s.monitored]), [[0, false], [1, true], [2, true]]);
  assert.deepEqual(post.b.addOptions, { monitor: 'all', searchForMissingEpisodes: true });
  assert.equal(post.b.monitored, true);
});

test('send: en serie som redan finns i Sonarr utan bevakning bevakas med alla säsonger och söks', async () => {
  sonarr.series = { id: 42, title: 'Bron', monitored: false, seasons: [{ seasonNumber: 0, monitored: false }, { seasonNumber: 1, monitored: false }] }; sonarr.calls = [];
  assert.deepEqual(await A.send(row, tvdbOf), { added: true, id: 42, searched: true });
  const put = sonarr.calls.find(c => c.m === 'PUT');
  assert.equal(put.p, '/series/42');
  assert.equal(put.b.monitored, true);
  assert.deepEqual(put.b.seasons.map(s => [s.seasonNumber, s.monitored]), [[0, false], [1, true]]);
  assert.deepEqual(sonarr.calls.find(c => c.p === '/command').b, { name: 'SeriesSearch', seriesId: 42 });
});

test('send: en serie som redan bevakas i Sonarr rörs inte', async () => {
  sonarr.series = { id: 42, title: 'Bron', monitored: true, seasons: [{ seasonNumber: 1, monitored: true }] }; sonarr.calls = [];
  assert.deepEqual(await A.send(row, tvdbOf), { already: true, id: 42 });
  assert.equal(sonarr.calls.filter(c => c.m !== 'GET').length, 0);
});
