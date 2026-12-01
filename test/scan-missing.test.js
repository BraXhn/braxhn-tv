// Familjens historik får inte försvinna för att filer är borta en stund. Förut tog skanningen bort titlar direkt när
// färre än hälften av filerna saknades (en disk som inte monterats, en flyttad mapp), och framsteg, sedd, Min lista och
// betyg följde med (ON DELETE CASCADE). När filerna kom tillbaka blev de nya titlar med nya id.
// Nu: saknade titlar står kvar dolda (items.missing_since) och tar tillbaka allt när filen finns igen – på samma sökväg
// eller flyttad (samma storlek och filnamn/titel). De tas bort först efter missing_keep_days eller när administratören väljer det.
// Tomma filer med olika storlek räcker: ffprobe misslyckas men filen blir ändå en titel.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-saknade-'));
const MEDIA = path.join(ROOT, 'media'), AWAY = path.join(ROOT, 'bortflyttat');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.CREDITS_PER_SCAN = '0';
process.env.TMDB_API_KEY = '';
process.env.HEALTH = '0';

let size = 1000;
const put = (rel) => { const f = path.join(MEDIA, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size += 7, 1)); return f; };
const FILM = path.join(MEDIA, 'Filmer'), SERIE = path.join(MEDIA, 'Serier');
const film = (n) => `Filmer/Film ${n} (${1990 + n})/Film ${n} (${1990 + n}).mkv`;
for (let n = 1; n <= 25; n++) put(film(n));
for (let e = 1; e <= 10; e++) put(`Serier/Alfa/Season 1/Alfa S01E${String(e).padStart(2, '0')}.mkv`);
for (let e = 1; e <= 5; e++) put(`Serier/Beta/Season 1/Beta S01E${String(e).padStart(2, '0')}.mkv`);

const D = await import('../server/db.js');
const scanner = await import('../server/scanner.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
const LAN = { 'x-forwarded-for': '192.168.1.20' };
let tok;
async function req(p, { method = 'GET', body } = {}) {
  const h = { ...LAN, authorization: `Bearer ${tok}` };
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const quiet = async (fn) => { const ol = console.log, ow = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = ol; console.warn = ow; } };
const S = {};
const idOf = (rel) => D.get('SELECT id FROM items WHERE path=?', path.join(MEDIA, rel))?.id;
const ep = (show, e) => `Serier/${show}/Season 1/${show} S01E${String(e).padStart(2, '0')}.mkv`;
const move = (rel, to = path.join(AWAY, rel)) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(path.join(MEDIA, rel), to); return to; };
const back = (rel) => { const to = path.join(MEDIA, rel); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(path.join(AWAY, rel), to); };
const listIds = async (lib) => (await req(`/api/libraries/${lib}/items`)).data.items.map(i => i.id);
// Det familjen har: sedd, position, Min lista, betyg – per titel
const history = (id) => ({
  progress: D.all('SELECT user_id, position, watched FROM progress WHERE item_id=? ORDER BY user_id', id).map(r => ({ ...r })),
  watchlist: D.all('SELECT user_id FROM watchlist WHERE item_id=?', id).map(r => r.user_id),
  rating: D.get('SELECT value FROM item_ratings WHERE item_id=?', id)?.value ?? null
});

test('förberedelse: bibliotek, skanning och familjens historik', async () => {
  const r = await fetch(B + '/api/setup', { method: 'POST', headers: { ...LAN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: 'Långt-lösen-123!' }) });
  assert.equal(r.status, 200);
  S.uid = D.get("SELECT id FROM users WHERE name='admin'").id;
  tok = auth.createSession(S.uid, 'app');
  S.films = (await req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: FILM } })).data.id;
  S.shows = (await req('/api/libraries', { method: 'POST', body: { name: 'Serier', type: 'show', path: SERIE } })).data.id;
  await quiet(() => scanner.scan(S.films)); await quiet(() => scanner.scan(S.shows));
  assert.equal((await listIds(S.films)).length, 25);
  S.ids = Object.fromEntries([...Array(25)].map((_, i) => [film(i + 1), idOf(film(i + 1))]));
  for (let e = 1; e <= 10; e++) S.ids[ep('Alfa', e)] = idOf(ep('Alfa', e));
  for (let e = 1; e <= 5; e++) S.ids[ep('Beta', e)] = idOf(ep('Beta', e));
  S.beta = D.get("SELECT parent_id FROM items WHERE id=?", S.ids[ep('Beta', 1)]).parent_id;
  S.alfa = D.get("SELECT parent_id FROM items WHERE id=?", S.ids[ep('Alfa', 1)]).parent_id;
  // Film 3 sedd, i Min lista och betygsatt; Film 4 halvvägs; Beta S01E02 sedd, Beta i Min lista; Alfa S01E10 påbörjad
  const t = D.now();
  const prog = (id, position, watched) => D.run('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,?,?,?,?)', S.uid, id, position, 3600, watched, t);
  prog(S.ids[film(3)], 0, 1); prog(S.ids[film(4)], 1500, 0); prog(S.ids[ep('Beta', 2)], 0, 1); prog(S.ids[ep('Alfa', 10)], 900, 0);
  D.run('INSERT INTO watchlist(user_id,item_id,added) VALUES(?,?,?)', S.uid, S.ids[film(3)], t);
  D.run('INSERT INTO watchlist(user_id,item_id,added) VALUES(?,?,?)', S.uid, S.beta, t);
  D.run('INSERT INTO item_ratings(user_id,item_id,value,updated) VALUES(?,?,?,?)', S.uid, S.ids[film(3)], 8, t);
  S.before = Object.fromEntries(Object.values(S.ids).map(id => [id, history(id)]));
  S.before[S.beta] = history(S.beta);
});

// 40 % av filerna försvinner: 10 av 25 filmmappar och hela Beta + ett Alfa-avsnitt (6 av 15)
const gone = [...[1, 3, 4, 7, 9, 12, 15, 18, 21, 24].map(film), ...[1, 2, 3, 4, 5].map(e => ep('Beta', e)), ep('Alfa', 10)];

test('40 % av filerna borta: titlarna döljs men sedd, position, Min lista och betyg finns kvar', async () => {
  for (const rel of gone) move(rel);
  await quiet(() => scanner.scan(S.films)); await quiet(() => scanner.scan(S.shows));
  for (const rel of gone) {
    const id = S.ids[rel];
    assert.ok(D.get('SELECT id FROM items WHERE id=?', id), `${rel}: raden finns kvar (id ${id})`);
    assert.deepEqual(history(id), S.before[id], `${rel}: historiken finns kvar`);
  }
  assert.ok(D.get('SELECT id FROM items WHERE id=?', S.beta), 'serien Beta finns kvar');
  assert.deepEqual(history(S.beta), S.before[S.beta], 'Beta står kvar i Min lista');
  // Inte i listorna, sökningen, Min lista, Fortsätt titta eller seriens avsnitt
  const films = await listIds(S.films);
  assert.equal(films.length, 15);
  for (const n of [1, 3, 4, 7]) assert.ok(!films.includes(S.ids[film(n)]), `Film ${n} visas inte i biblioteket`);
  const shows = await listIds(S.shows);
  assert.deepEqual(shows, [S.alfa], 'Beta (alla avsnitt saknas) visas inte');
  const hits = (await req('/api/search?q=' + encodeURIComponent('Film 3'))).data.map(i => i.id);
  assert.ok(!hits.includes(S.ids[film(3)]), 'Film 3 hittas inte i sökningen');
  assert.ok(!(await req('/api/search?q=Beta')).data.some(i => i.id === S.beta), 'Beta hittas inte i sökningen');
  assert.deepEqual((await req('/api/watchlist')).data.map(i => i.id), [], 'Min lista visar inte titlar som saknas');
  const cont = (await req('/api/home')).data.continue.map(i => i.id);
  assert.ok(!cont.includes(S.ids[film(4)]) && !cont.includes(S.ids[ep('Alfa', 10)]), 'inte i Fortsätt titta');
  const alfa = (await req(`/api/items/${S.alfa}`)).data;
  assert.equal(alfa.episodes, 9, 'Alfa räknar bara avsnitten som finns');
  const libs = (await req('/api/libraries')).data;
  assert.equal(libs.find(l => l.id === S.films).count, 15, 'bibliotekets antal');
  // Titelsidan går fortfarande att öppna (länk från Hälsokontrollen); uppspelningen säger att filen saknas
  assert.equal((await req(`/api/items/${S.ids[film(3)]}`)).status, 200);
  // Skanningen säger hur många som saknas, och Hälsokontrollen listar dem
  assert.ok(scanner.status.warnings.some(w => /Serier: 6 filer hittades inte/.test(w)), JSON.stringify(scanner.status.warnings));
  const h = (await req('/api/admin/health')).data;
  assert.equal(h.gone.count, 16);
  assert.equal(h.gone.keepDays, 30);
  assert.ok(h.gone.items.some(g => g.id === S.ids[film(3)] && g.title === 'Film 3' && g.link === S.ids[film(3)]));
  assert.ok(h.gone.items.some(g => g.id === S.ids[ep('Beta', 2)] && g.link === S.beta));
  // En andra skanning med filerna fortfarande borta ändrar ingenting (saknas sedan samma tid)
  const since = D.get('SELECT missing_since FROM items WHERE id=?', S.ids[film(3)]).missing_since;
  assert.ok(since > 0);
  await quiet(() => scanner.scan(S.films));
  assert.equal(D.get('SELECT missing_since FROM items WHERE id=?', S.ids[film(3)]).missing_since, since);
});

// En dold titel kan öppnas från en gammal länk, ett bokmärke eller en app som inte hämtat om hemsidan. Förut såg den
// spelbar ut, och uppspelningen sa "kör en ny skanning" – fast skanningen redan sett att filen saknas.
test('dold titel: titelsidan säger att filen saknas, och uppspelning och nedladdning ger rätt råd', async () => {
  const id = S.ids[film(3)], since = D.get('SELECT missing_since FROM items WHERE id=?', id).missing_since;
  const it = (await req(`/api/items/${id}`)).data;
  assert.deepEqual(it.missing, { since, until: since + 30 * 86400 }, 'missing: när filen saknades och när titeln tas bort');
  assert.equal((await req(`/api/items/${S.ids[film(2)]}`)).data.missing, undefined, 'en titel som finns har inget missing');
  assert.ok((await req(`/api/items/${S.ids[ep('Beta', 2)]}`)).data.missing?.since > 0, 'dolt avsnitt');
  assert.ok((await req(`/api/items/${S.beta}`)).data.missing?.since > 0, 'serie där alla avsnitt saknas');
  const day = new Date(since * 1000).toLocaleDateString('sv-SE');
  for (const [p, opt] of [[`/api/items/${id}/playback`], [`/api/stream/${id}/download`], [`/api/stream/${id}/direct`],
    [`/api/items/${id}/offline`, { method: 'POST', body: { q: '720' } }], [`/api/items/${id}/offline?q=src`]]) {
    const r = await req(p, opt);
    assert.equal(r.status, 404, p);
    assert.match(r.data.error, new RegExp(`hittades inte vid skanningen ${day}.*anslut disken eller flytta tillbaka filen`), p);
    assert.doesNotMatch(r.data.error, /ny skanning/, `${p}: en ny skanning hjälper inte`);
  }
  // Engelska (appar med engelskt språk): samma text översatt, datumet kvar
  const en = await fetch(B + `/api/items/${id}/playback`, { headers: { ...LAN, authorization: `Bearer ${tok}`, 'accept-language': 'en' } });
  assert.match((await en.json()).error, new RegExp(`not found in the scan on ${day}.*connect the disk`));
});

// Smart nedladdning: ett dolt avsnitt räknades som ett av de N nästa och föll sedan bort – appen fick ett för lite
test('smart nedladdning hoppar över ett dolt avsnitt och tar nästa i stället', async () => {
  const follows = await import('../server/follows.js');
  D.run('INSERT INTO follows(user_id,show_id,active,auto,added,sync) VALUES(?,?,1,0,?,3)', S.uid, S.alfa, D.now());
  D.run('UPDATE items SET missing_since=? WHERE id=?', D.now(), S.ids[ep('Alfa', 2)]);
  try {
    assert.deepEqual(follows.syncPlan(S.uid).ids, [1, 3, 4].map(e => S.ids[ep('Alfa', e)]));
  } finally {
    D.run('UPDATE items SET missing_since=NULL WHERE id=?', S.ids[ep('Alfa', 2)]);
    D.run('DELETE FROM follows WHERE user_id=? AND show_id=?', S.uid, S.alfa);
  }
});

test('filerna tillbaka: samma id, och allt syns igen som förut', async () => {
  for (const rel of gone) back(rel);
  await quiet(() => scanner.scan(S.films)); await quiet(() => scanner.scan(S.shows));
  for (const rel of gone) assert.equal(idOf(rel), S.ids[rel], `${rel}: samma id`);
  for (const [id, h] of Object.entries(S.before)) assert.deepEqual(history(+id), h, `id ${id}: samma historik`);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM items WHERE missing_since IS NOT NULL').n, 0);
  assert.equal((await listIds(S.films)).length, 25);
  assert.deepEqual((await listIds(S.shows)).sort(), [S.alfa, S.beta].sort());
  const f3 = (await req(`/api/items/${S.ids[film(3)]}`)).data;
  assert.equal(f3.watched, true, 'Film 3 är fortfarande sedd');
  assert.equal(f3.inWatchlist, true);
  assert.equal(f3.userRating, 4);
  assert.equal((await req(`/api/items/${S.ids[film(4)]}`)).data.position, 1500, 'Film 4 fortsätter där den var');
  const cont = (await req('/api/home')).data.continue.map(i => i.id);
  assert.ok(cont.includes(S.ids[film(4)]) && cont.includes(S.ids[ep('Alfa', 10)]), 'tillbaka i Fortsätt titta');
  assert.deepEqual((await req('/api/watchlist')).data.map(i => i.id).sort(), [S.ids[film(3)], S.beta].sort());
  assert.equal((await req('/api/admin/health')).data.gone.count, 0);
});

test('filen flyttad till en ny mapp: samma rad följer med (id, sedd, position)', async () => {
  const f3 = path.join(MEDIA, 'Filmer', 'Klassiker', 'Film 3 (1993)', 'Film 3 (1993).mkv');
  move(film(3), f3);
  // Avsnittet flyttas till en annan säsongsmapp (samma serie och nummer)
  const a10 = path.join(MEDIA, 'Serier', 'Alfa', 'S1', 'Alfa S01E10.mkv');
  move(ep('Alfa', 10), a10);
  await quiet(() => scanner.scan(S.films)); await quiet(() => scanner.scan(S.shows));
  assert.equal(D.get('SELECT id FROM items WHERE path=?', f3)?.id, S.ids[film(3)], 'Film 3 behåller sitt id på den nya platsen');
  assert.equal(D.get('SELECT id FROM items WHERE path=?', a10)?.id, S.ids[ep('Alfa', 10)], 'avsnittet behåller sitt id');
  assert.deepEqual(history(S.ids[film(3)]), S.before[S.ids[film(3)]]);
  assert.deepEqual(history(S.ids[ep('Alfa', 10)]), S.before[S.ids[ep('Alfa', 10)]]);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM items WHERE missing_since IS NOT NULL').n, 0);
  assert.equal((await listIds(S.films)).length, 25, 'ingen dubblett');
  assert.equal(D.get("SELECT COUNT(*) AS n FROM items WHERE kind='episode' AND parent_id=?", S.alfa).n, 10);
});

test('en fil som saknats längre än gränsen tas bort, och administratören kan ta bort saknade direkt', async () => {
  move(film(7)); move(film(9));
  await quiet(() => scanner.scan(S.films));
  assert.equal((await req('/api/admin/health')).data.gone.count, 2);
  // Film 7 har saknats i 31 dagar: nästa skanning tar bort den
  D.run('UPDATE items SET missing_since=? WHERE id=?', D.now() - 31 * 86400, S.ids[film(7)]);
  await quiet(() => scanner.scan(S.films));
  assert.equal(D.get('SELECT id FROM items WHERE id=?', S.ids[film(7)]), undefined, 'Film 7 togs bort efter 30 dagar');
  assert.ok(D.get('SELECT id FROM items WHERE id=?', S.ids[film(9)]), 'Film 9 står kvar');
  // Gränsen går att ändra (1–3650 dagar)
  assert.equal((await req('/api/admin/health/gone/settings', { method: 'PUT', body: { keepDays: 0 } })).status, 400);
  assert.equal((await req('/api/admin/health/gone/settings', { method: 'PUT', body: { keepDays: 7 } })).data.keepDays, 7);
  assert.equal((await req('/api/admin/health')).data.gone.keepDays, 7);
  // Ta bort nu
  assert.equal((await req('/api/admin/health/gone/purge', { method: 'POST', body: {} })).data.removed, 1);
  assert.equal(D.get('SELECT id FROM items WHERE id=?', S.ids[film(9)]), undefined);
  assert.equal((await req('/api/admin/health')).data.gone.count, 0);
  back(film(7)); back(film(9));
});

test('huvudfilen saknas men en annan version finns: versionen tar över med framsteg (som förut)', async () => {
  // Film 5 får en andra version i samma mapp; huvudfilen flyttas bort
  const v2 = put('Filmer/Film 5 (1995)/Film 5 (1995) - 4K.mkv');
  await quiet(() => scanner.scan(S.films));
  const main = S.ids[film(5)], ver = D.get('SELECT id, version_of FROM items WHERE path=?', v2);
  assert.equal(ver.version_of, main);
  D.run('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,?,?,?,?)', S.uid, main, 0, 3600, 1, D.now());
  move(film(5));
  await quiet(() => scanner.scan(S.films));
  assert.equal(D.get('SELECT id FROM items WHERE id=?', main), undefined, 'den saknade huvudraden ersätts');
  assert.equal(D.get('SELECT version_of FROM items WHERE id=?', ver.id).version_of, null);
  assert.equal(D.get('SELECT watched FROM progress WHERE item_id=? AND user_id=?', ver.id, S.uid)?.watched, 1, 'sedd följer med versionen');
  assert.ok((await listIds(S.films)).includes(ver.id));
});

test('ett filmbibliotek där exakt hälften saknas tar inte bort någon (döljs i stället)', async () => {
  put('Filmer/Film 26 (2016)/Film 26 (2016).mkv');
  await quiet(() => scanner.scan(S.films));
  const known = D.get("SELECT COUNT(*) AS n FROM items WHERE library_id=? AND kind='movie'", S.films).n;
  assert.equal(known, 26);
  const rows = D.all("SELECT id, path FROM items WHERE library_id=? AND kind='movie' ORDER BY id", S.films).slice(0, 13);
  for (const r of rows) move(path.relative(MEDIA, r.path));
  await quiet(() => scanner.scan(S.films));
  assert.equal(D.get("SELECT COUNT(*) AS n FROM items WHERE library_id=? AND kind='movie'", S.films).n, known, 'inga rader borttagna');
  for (const r of rows) assert.ok(D.get('SELECT missing_since FROM items WHERE id=?', r.id).missing_since > 0);
  for (const r of rows) back(path.relative(MEDIA, r.path));
  await quiet(() => scanner.scan(S.films));
  for (const r of rows) assert.equal(D.get('SELECT id FROM items WHERE path=?', r.path)?.id, r.id);
});
