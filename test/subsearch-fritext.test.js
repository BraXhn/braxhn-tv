// Sökdialogens nya parametrar (GET /api/items/:id/subsearch): fritext-titel (q) och fler språk (högst 8, lang=all =
// alla språk) mot låtsade källor på 127.0.0.1 (OPENSUBTITLES_API_URL, SUBDL_API_URL, PODNAPISI_API_URL – inga riktiga
// nätanrop). Utan de nya parametrarna söker källorna som förut. Felkoderna (no_source, quota) som apparna förklarar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-subsearch-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.OPENSUBTITLES_API_KEY = '';
process.env.SUBDL_API_KEY = '';

const calls = [];
let osStatus = 200;
const fake = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  calls.push({ path: u.pathname, params: u.searchParams });
  const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/os/subtitles') {
    if (osStatus === 429) return json(429, { message: 'You have downloaded your allowed 20 subtitles for 24h' });
    const langs = u.searchParams.get('languages')?.split(',') || ['sv', 'pl'];
    return json(200, { data: langs.map((l, i) => ({ attributes: { language: l, release: 'Fritt.' + l, download_count: 10 - i, files: [{ file_id: 100 + i, file_name: 'x.srt' }] } })) });
  }
  if (u.pathname === '/subdl/subtitles') return json(200, { status: false, error: "Can't find subtitle" });
  if (u.pathname === '/pn/search/advanced') return json(200, { page: 1, all_pages: 1, data: [] });
  json(404, {});
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
fake.unref();
const B = `http://127.0.0.1:${fake.address().port}`;
process.env.OPENSUBTITLES_API_URL = B + '/os';
process.env.SUBDL_API_URL = B + '/subdl';
process.env.PODNAPISI_API_URL = B + '/pn';

const D = await import('../server/db.js');
const chain = await import('../server/subsources.js');
const backoff = await import('../server/backoff.js');
const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie','/m')").lastInsertRowid);
const row = (o) => {
  const id = Number(D.run('INSERT INTO items(library_id,kind,title,year,path,added,parent_id,season,episode,tmdb_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
    LIB, o.kind || 'movie', o.title, o.year ?? null, o.path || '/finns/inte.mkv', 1, o.parent_id ?? null, o.season ?? null, o.episode ?? null, o.tmdb_id ?? null).lastInsertRowid);
  return D.get('SELECT * FROM items WHERE id=?', id);
};
const reset = () => { calls.length = 0; osStatus = 200; for (const s of ['opensubtitles', 'subdl', 'podnapisi']) backoff.reset(s); backoff.netReset(); };
const P = (o) => new URLSearchParams(o);
const last = (p) => calls.filter(c => c.path === p).at(-1)?.params;

test('parseSearch: som förut utan nya parametrar, högst 8 språk, all = alla språk, fritext städas', () => {
  assert.deepEqual(chain.parseSearch(P({})), { langs: ['sv', 'en'], query: null }, 'standard som förut');
  assert.deepEqual(chain.parseSearch(P({ lang: 'sv' })), { langs: ['sv'], query: null });
  assert.deepEqual(chain.parseSearch(P({ lang: 'SV, en ,pt-br' })), { langs: ['sv', 'en', 'pt-br'], query: null });
  assert.deepEqual(chain.parseSearch(P({ lang: 'xx1,;drop' })), { langs: ['sv'], query: null }, 'bara ogiltiga språk: svenska');
  assert.equal(chain.MAX_LANGS, 8);
  assert.deepEqual(chain.parseSearch(P({ lang: 'sv,en,no,da,fi,de,fr,es,it,nl' })).langs, ['sv', 'en', 'no', 'da', 'fi', 'de', 'fr', 'es'], 'fler än 8 kortas');
  assert.deepEqual(chain.parseSearch(P({ lang: 'sv,sv,en' })).langs, ['sv', 'en'], 'dubbletter räknas en gång');
  assert.deepEqual(chain.parseSearch(P({ lang: 'all' })), { langs: [], query: null });
  assert.deepEqual(chain.parseSearch(P({ lang: 'ALL', q: '  Den  stora\nflykten ' })), { langs: [], query: 'Den stora flykten' });
  assert.equal(chain.parseSearch(P({ q: '   ' })).query, null, 'tom fritext = vanlig sökning');
  assert.equal(chain.parseSearch(P({ q: 'x'.repeat(500) })).query.length, 120);
});

test('OpenSubtitles: fritext ersätter tmdb-id/titel och år; avsnitt behåller säsong och avsnitt; all = inga languages', async () => {
  reset();
  D.setSetting('os_key', 'osnyckel'); D.setSetting('podnapisi_on', '0');
  const os = await import('../server/opensubtitles.js');
  const film = row({ title: 'Flykten', year: 1963, tmdb_id: 5925 });
  await os.search(film, ['sv']);
  assert.equal(last('/os/subtitles').get('tmdb_id'), '5925', 'utan fritext: som förut');
  assert.equal(last('/os/subtitles').get('query'), null);
  await os.search(film, ['sv', 'en'], { query: 'The Great Escape' });
  let q = last('/os/subtitles');
  assert.equal(q.get('query'), 'The Great Escape'); assert.equal(q.get('tmdb_id'), null); assert.equal(q.get('year'), null);
  assert.equal(q.get('languages'), 'sv,en');
  const hits = await os.search(film, [], { query: 'The Great Escape' });
  assert.equal(last('/os/subtitles').get('languages'), null, 'alla språk: ingen languages-parameter');
  assert.deepEqual(hits.map(h => h.lang), ['sv', 'pl']);
  const show = row({ kind: 'show', title: 'Serien', tmdb_id: 77 });
  const ep = row({ kind: 'episode', title: 'Avsnittet', parent_id: show.id, season: 2, episode: 5 });
  await os.search(ep, ['sv']);
  q = last('/os/subtitles');
  assert.equal(q.get('parent_tmdb_id'), '77'); assert.equal(q.get('season_number'), '2'); assert.equal(q.get('episode_number'), '5');
  await os.search(ep, ['sv'], { query: 'Annan serie' });
  q = last('/os/subtitles');
  assert.equal(q.get('query'), 'Annan serie'); assert.equal(q.get('parent_tmdb_id'), null);
  assert.equal(q.get('season_number'), '2'); assert.equal(q.get('episode_number'), '5');
  D.setSetting('os_key', ''); D.delSetting('podnapisi_on');
});

test('Subdl och Podnapisi: fritext som film_name/keywords, säsong och avsnitt behålls, all = inget språk', async () => {
  reset();
  D.setSetting('subdl_key', 'k');
  const sd = await import('../server/subdl.js');
  const pn = await import('../server/podnapisi.js');
  const film = row({ title: 'Flykten', year: 1963, tmdb_id: 5925 });
  await sd.search(film, ['sv'], { query: "Grey's Anatomy" });
  let q = last('/subdl/subtitles');
  assert.equal(q.get('film_name'), 'Grey s Anatomy'); assert.equal(q.get('tmdb_id'), null); assert.equal(q.get('languages'), 'SV');
  await sd.search(film, []);
  q = last('/subdl/subtitles');
  assert.equal(q.get('languages'), null); assert.equal(q.get('tmdb_id'), '5925', 'utan fritext: tmdb-id som förut');
  const show = row({ kind: 'show', title: 'Serien', tmdb_id: 77 });
  const ep = row({ kind: 'episode', title: 'Avsnittet', parent_id: show.id, season: 1, episode: 3 });
  await sd.search(ep, ['en'], { query: 'Annan' });
  q = last('/subdl/subtitles');
  assert.equal(q.get('film_name'), 'Annan'); assert.equal(q.get('season_number'), '1'); assert.equal(q.get('episode_number'), '3');
  await pn.search(film, ['sv', 'en'], { query: 'The Great Escape' });
  q = last('/pn/search/advanced');
  assert.equal(q.get('keywords'), 'The Great Escape'); assert.equal(q.get('year'), null); assert.deepEqual(q.getAll('language'), ['sv', 'en']);
  await pn.search(film, []);
  q = last('/pn/search/advanced');
  assert.equal(q.get('keywords'), 'Flykten'); assert.equal(q.get('year'), '1963'); assert.deepEqual(q.getAll('language'), []);
  await pn.search(ep, ['sv'], { query: 'Annan' });
  q = last('/pn/search/advanced');
  assert.equal(q.get('keywords'), 'Annan'); assert.equal(q.get('seasons'), '1'); assert.equal(q.get('episodes'), '3');
  D.setSetting('subdl_key', '');
});

test('searchAll: fritext och alla språk går till varje källa; kvot hos alla = rateLimited (quota), ingen källa = 400', async () => {
  reset();
  D.setSetting('os_key', 'osnyckel'); D.setSetting('podnapisi_on', '0');
  const film = row({ title: 'Flykten', year: 1963, tmdb_id: 5925 });
  const r = await chain.searchAll(film, [], { query: 'The Great Escape' });
  assert.deepEqual(r.map(h => [h.lang, h.source]), [['sv', 'opensubtitles'], ['pl', 'opensubtitles']]);
  assert.equal(last('/os/subtitles').get('query'), 'The Great Escape');
  osStatus = 429;
  await assert.rejects(chain.searchAll(film, ['sv']), (e) => e.status === 502 && chain.isQuota(e));
  D.setSetting('os_key', '');
  await assert.rejects(chain.searchAll(film, ['sv']), (e) => e.status === 400);
  D.delSetting('podnapisi_on');
});
