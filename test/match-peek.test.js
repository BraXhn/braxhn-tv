// Supportärende #10: förlåtande titelsökning i dialogen "Matcha" / "Fel titel?" (server/matchsearch.js) och "Visa filen"
// (server/peek.js, /api/items/:id/peek.mp4 och peek.jpg). Varianterna av sökordet ("Lejon Kungen" → "Lejonkungen", åäö,
// skiljetecken, år), sammanslagningen och sorteringen av träffarna, antalet TMDB-anrop och cachen prövas mot låtsas-TMDB:n
// (test/fixtures/match/tmdb.js, svarar som TMDB: ett särskrivet ord ger noll träffar). Förhandsvisningen ska bara gå för
// administratörer och får aldrig räknas som uppspelning (Spelas nu, historiken, Fortsätt titta). Kräver ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { startFakeTmdb, respond } from './fixtures/match/tmdb.js';
import { searchVariants, splitYear, mergeHits, rankOf, createMatchSearch, MAX_CALLS } from '../server/matchsearch.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
// Servermodulerna (peek.js → db.js) läser CONFIG_DIR när de laddas: allt sätts före första import
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-peek-'));
const MEDIA = path.join(ROOT, 'media'), FILM = path.join(MEDIA, 'Film');
fs.mkdirSync(FILM, { recursive: true });
const fake = await startFakeTmdb();
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA,
  WATCH_FILES: '0', CREDITS_PER_SCAN: '0', TMDB_API_URL: fake.url, TMDB_API_KEY: 'testnyckel' });
after(() => { fake.srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const { peekAt, peekArgs } = await import('../server/peek.js');

// Låtsas-TMDB direkt (utan nät): samma svar som /search/movie och /search/tv, och en lista över anropen
function fakeRaw() {
  const calls = [];
  const raw = async (kind, query, year, lang) => {
    calls.push({ kind, query, year, lang });
    const p = new URLSearchParams({ query, language: lang === 'en' ? 'en-US' : 'sv-SE', ...(year ? (kind === 'show' ? { first_air_date_year: year } : { year }) : {}) });
    return respond(kind === 'show' ? '/search/tv' : '/search/movie', p).body.results;
  };
  return { raw, calls };
}

test('varianter: särskrivet blir ihopskrivet, år och skiljetecken tas bort, åäö och engelsk stavning', () => {
  assert.deepEqual(searchVariants('Lejon Kungen'), ['Lejonkungen']);
  assert.ok(searchVariants('Lejon kungen 1994').includes('Lejonkungen'));
  assert.deepEqual(splitYear('Lejonkungen (1994)'), { q: 'Lejonkungen', year: 1994 });
  assert.deepEqual(splitYear('1917'), { q: '1917', year: null }, 'en titel som bara är ett årtal behålls');
  assert.ok(searchVariants('Spider-Man').includes('Spider Man'));
  assert.ok(searchVariants('Spider-Man').includes('Spiderman'));
  assert.ok(searchVariants('DieHard').includes('Die Hard'));
  const lion = searchVariants('The Lion King!');
  assert.ok(lion.includes('The Lion King') && lion.includes('Lion King'), lion.join(' | '));
  const br = searchVariants('Bröderna Lejonhjärta');
  assert.ok(br.includes('Broderna Lejonhjarta') && br.includes('Broederna Lejonhjaerta'), br.join(' | '));
  assert.ok(searchVariants('Hjaelp jag aer en fisk').includes('Hjälp jag är en fisk'));
  assert.ok(searchVariants('Colour of Money').includes('Color of Money'));
  // Småord skrivs aldrig ihop med grannen ("Sjuan i" → "Sjuani")
  assert.ok(!searchVariants('Sjuan i Hjartat').some(v => /sjuani/i.test(v)));
  // Aldrig det inskrivna självt, aldrig dubbletter, högst tio
  for (const q of ['Lejon Kungen', 'The Lord of the Rings: The Two Towers', 'Harry Potter och de vises sten']) {
    const v = searchVariants(q);
    assert.ok(!v.some(x => x.toLowerCase() === q.toLowerCase()), q);
    assert.equal(new Set(v.map(x => x.toLowerCase())).size, v.length, q);
    assert.ok(v.length <= 10);
  }
});

test('sammanslagning: exakt titel och år först, sedan popularitet, utan dubbletter', () => {
  const a = [{ id: 1, title: 'Lejonkungen 2 – Simbas skatt', release_date: '1998-01-01', popularity: 30 },
    { id: 2, title: 'Lejonkungen', release_date: '2019-07-12', popularity: 120 }];
  const b = [{ id: 3, title: 'Lejonkungen', original_title: 'The Lion King', release_date: '1994-06-15', popularity: 85 },
    { id: 2, title: 'The Lion King', release_date: '2019-07-12', popularity: 120 }, { id: 4, title: 'Kungen', popularity: 500 }];
  // Exakt titel med rätt år, exakt titel, sedan resten efter popularitet ("Kungen" och uppföljaren är inte lika nog)
  assert.deepEqual(mergeHits([a, b], 'Lejon Kungen', 1994).map(r => r.id), [3, 2, 4, 1]);
  assert.deepEqual(mergeHits([a, b], 'Lejon Kungen', null).map(r => r.id), [2, 3, 4, 1], 'utan år: den populäraste av de exakta först');
  // En lik titel går före en populärare som inte liknar
  assert.deepEqual(mergeHits([[{ id: 8, title: 'Helt annat', popularity: 900 }, { id: 9, title: 'Lejonkungen och vännerna', popularity: 1 }]], 'Lejonkungen vännerna', null).map(r => r.id), [9, 8]);
  assert.equal(mergeHits([a, b], 'x', null).find(r => r.id === 2).title, 'Lejonkungen', 'första förekomsten (svenska) behålls');
  assert.equal(rankOf({ id: 5, title: 'Lejonkungen' }, 'Lejon Kungen', null).tier, 2, 'särskrivning räknas som exakt titel');
  assert.equal(rankOf({ id: 6, title: 'Lejonkungen' }, 'LEJONKUNGEN!', null).tier, 2);
  assert.deepEqual(mergeHits([[{ id: 0, title: 'Noll' }, { id: 7 }, null]], 'x', null), [], 'trasiga träffar hoppas över');
});

test('sökningen: "Lejon Kungen" hittar Lejonkungen, slutar när det räcker och cachar', async () => {
  const { raw, calls } = fakeRaw();
  const search = createMatchSearch(raw);
  // Som skrivet ger låtsas-TMDB:n (och riktiga TMDB) inget – ihopskrivet hittar båda filmerna, 1994 först med året
  const r = await search('movie', 'Lejon Kungen', 1994);
  assert.equal(r.results[0].id, 8587, JSON.stringify(r.results.map(x => [x.id, x.title])));
  assert.ok(r.results.some(x => x.id === 420818));
  assert.ok(calls.some(c => c.lang === 'en'), 'söker även på engelska');
  assert.ok(calls.length <= MAX_CALLS);
  assert.equal(calls.at(-1).query, 'Lejonkungen', 'slutar direkt efter den variant som gav en exakt träff');
  const n = calls.length;
  const again = await search('movie', 'Lejon Kungen', 1994);
  assert.deepEqual(again.results.map(x => x.id), r.results.map(x => x.id));
  assert.equal(calls.length, n, 'samma sökning igen gör inga nya anrop');
  assert.equal(again.calls, 0);
  // Rätt stavat: ett enda anrop räcker
  calls.length = 0;
  const ok = await search('movie', 'Frost', 2013);
  assert.equal(ok.results[0].id, 109445);
  assert.equal(calls.length, 1);
  // Årtalet i sökrutan i stället för i årsfältet
  calls.length = 0;
  assert.equal((await search('movie', 'Lejonkungen (1994)', null)).results[0].id, 8587);
  assert.equal(calls[0].query, 'Lejonkungen');
  assert.equal(calls[0].year, 1994);
  // Fel år i årsfältet: utan år hittas filmen ändå
  assert.ok((await search('movie', 'Frost', 2001)).results.some(x => x.id === 109445));
  // Inget alls: högst MAX_CALLS anrop
  calls.length = 0;
  const none = await search('movie', 'Qwxz Plorp Snarf Gnu', 2010);
  assert.deepEqual(none.results, []);
  assert.ok(calls.length <= MAX_CALLS, String(calls.length));
});

test('sökningen: fel från TMDB i första anropet syns, senare fel ger det som redan hittats', async () => {
  const boom = createMatchSearch(async () => { throw new Error('TMDB 401'); });
  await assert.rejects(boom('movie', 'Frost', null), /401/);
  let n = 0;
  const later = createMatchSearch(async () => { if (n++) throw new Error('TMDB går inte att nå'); return [{ id: 1, title: 'Lejon kung', popularity: 1 }]; });
  const r = await later('movie', 'Lejon Kungen', null);
  assert.deepEqual(r.results.map(x => x.id), [1]);
});

test('förhandsvisningen: var i filen och ffmpeg-argumenten', () => {
  assert.equal(peekAt(6000, null), 600, 'standard 10 % in');
  assert.equal(peekAt(6000, '25'), 1500);
  assert.equal(peekAt(6000, '200'), 5700, 'högst 95 %');
  assert.equal(peekAt(6000, '-5'), 0);
  assert.equal(peekAt(0, '10'), 60, 'okänd längd: en minut in');
  assert.equal(peekAt(6000, 'x'), 600);
  const clip = peekArgs('/m/a.mkv', 600);
  assert.ok(clip.includes('-ss') && clip.indexOf('-ss') < clip.indexOf('-i'), 'snabb sökning före -i');
  assert.ok(clip.includes('-sn') && clip.includes('frag_keyframe+empty_moov+default_base_moof'));
  assert.ok(peekArgs('/m/a.mkv', 600, 'frame').includes('-an'));
});

test('HTTP: matchningens sökning och "Visa filen" – bara administratörer, ingen uppspelning', { skip: !hasFfmpeg && 'ffmpeg saknas' }, async () => {
  const file = path.join(FILM, 'Lejon Kungen (1994).mkv');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=d=60:s=320x240:r=25', '-f', 'lavfi', '-i', 'sine=d=60',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', file]);
  const D = await import('../server/db.js');
  const scanner = await import('../server/scanner.js');
  const auth = await import('../server/auth.js');
  const act = await import('../server/activity.js');
  const app = await import('../server/app.js');
  const srv = http.createServer(app.handle);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  after(() => srv.close());
  const B = `http://127.0.0.1:${srv.address().port}`, LAN = { 'x-forwarded-for': '192.168.1.20' };
  let tok;
  const req = async (p, { method = 'GET', body, token = tok } = {}) => {
    const h = { ...LAN, authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) };
    const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, type: r.headers.get('content-type') || '', buf: Buffer.from(await r.arrayBuffer()) };
  };
  const json = (r) => JSON.parse(r.buf.toString());
  const PW = 'Långt-lösen-123!';
  assert.equal((await fetch(B + '/api/setup', { method: 'POST', headers: { ...LAN, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW }) })).status, 200);
  tok = auth.createSession(D.get("SELECT id FROM users WHERE name='admin'").id, 'app');
  const lib = json(await req('/api/libraries', { method: 'POST', body: { name: 'Film', type: 'movie', path: FILM } })).id;
  await scanner.scan(lib);
  const it = D.get("SELECT * FROM items WHERE kind='movie'");
  assert.ok(it, 'filmen skannades in');

  // Sökningen i dialogen: särskrivet hittar ändå filmen, 1994 först
  const m = json(await req(`/api/items/${it.id}/match?q=${encodeURIComponent('Lejon Kungen')}&year=1994`));
  assert.equal(m.results[0].id, 8587, JSON.stringify(m.results.map(x => x.title)));
  assert.equal(m.results[0].title, 'Lejonkungen');

  // Förhandsvisningen: klipp och bild för administratören
  const clip = await req(`/api/items/${it.id}/peek.mp4?p=10`);
  assert.equal(clip.status, 200);
  assert.match(clip.type, /video\/mp4/);
  assert.ok(clip.buf.length > 1000 && clip.buf.includes(Buffer.from('ftyp')), 'en MP4-fil');
  const jpg = await req(`/api/items/${it.id}/peek.jpg?p=40`);
  assert.equal(jpg.status, 200);
  assert.match(jpg.type, /image\/jpeg/);
  assert.equal(jpg.buf[0], 0xff); assert.equal(jpg.buf[1], 0xd8);
  assert.equal((await req('/api/items/999999/peek.mp4')).status, 404);

  // Ingen uppspelning: inget i Spelas nu, historiken eller Fortsätt titta
  assert.equal(act.listActive().length, 0);
  assert.equal(D.get('SELECT COUNT(*) n FROM plays').n, 0);
  assert.equal(D.get('SELECT COUNT(*) n FROM progress').n, 0);

  // Inte för andra konton (och inte utan inloggning)
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'bo', password: PW } })).status, 200);
  const bo = auth.createSession(D.get("SELECT id FROM users WHERE name='bo'").id, 'app');
  for (const p of [`/api/items/${it.id}/peek.mp4`, `/api/items/${it.id}/peek.jpg`]) {
    assert.equal((await req(p, { token: bo })).status, 403, p);
    assert.equal((await req(p, { token: 'fel' })).status, 401, p);
  }
});
