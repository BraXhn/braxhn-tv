// Cache-Control för nedskalade bilder (imgsize.js) i alla bildvägar utanför filmbiblioteket: ljudboks- och
// e-boksomslag, OPDS, poddbilder, Subsonic getCoverArt och API-nycklarnas bilder. Originalet som skickas bara för att
// varianten inte är klar (här: en trasig källbild, skalningen misslyckas) får inte sparas i ett dygn – annars ligger
// den stora bilden kvar i appens cache i stället för den lilla. En färdig variant och originalet utan ?w= cachas som förut.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-imgcache-'));
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: path.join(ROOT, 'media'),
  WATCH_FILES: '0', MUSIC_LOUDNESS: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const PW = 'Bildcache-test-2026!';
const ADMIN = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna',?,1,0)", await auth.hashPw(PW)).lastInsertRowid);
const TOK = auth.createSession(ADMIN, 'app');
const T = Math.floor(Date.now() / 1000);
const lib = (name, type) => Number(D.run('INSERT INTO libraries(name,type,path) VALUES(?,?,?)', name, type, path.join(ROOT, 'media')).lastInsertRowid);
const BLIB = lib('Ljudböcker', 'audiobook'), ELIB = lib('E-böcker', 'ebook'), MLIB = lib('Musik', 'music');
const book = (title) => Number(D.run("INSERT INTO books(library_id,key,title,cover,added) VALUES(?,?,?,1,?)", BLIB, title, title, T).lastInsertRowid);
const ebook = (title) => Number(D.run("INSERT INTO ebooks(library_id,path,format,title,cover,added) VALUES(?,?,'epub',?,1,?)", ELIB, title + '.epub', title, T).lastInsertRowid);
const pod = (id, title) => { D.run('INSERT INTO podcasts(id,url,title,added) VALUES(?,?,?,0)', id, `https://example.com/${id}.xml`, title); return id; };
const AR = Number(D.run("INSERT INTO artists(library_id,name) VALUES(?,'Kent')", MLIB).lastInsertRowid);
const AR2 = Number(D.run("INSERT INTO artists(library_id,name) VALUES(?,'Robyn')", MLIB).lastInsertRowid);
const album = (title, artist) => Number(D.run('INSERT INTO albums(library_id,artist_id,title,cover,added) VALUES(?,?,?,1,?)', MLIB, artist, title, T).lastInsertRowid);
D.run('INSERT INTO artist_meta(artist_id,image) VALUES(?,1)', AR);

// Varje bild finns två gånger: trasig (skalningen misslyckas → originalet tills vidare) och hel (500×750, varianten blir klar)
const S = { bok: [book('Trasig'), book('Hel')], ebok: [ebook('Trasig'), ebook('Hel')], pod: [pod(901, 'Trasig'), pod(902, 'Hel')],
  album: [album('Trasig', AR2), album('Hel', AR2)] };
const files = {
  bok: (id) => `b${id}-cover.jpg`, ebok: (id) => `e${id}-cover.jpg`, pod: (id) => `pod${id}.jpg`, album: (id) => `a${id}-cover.jpg`,
};
const BROKEN = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0]), Buffer.alloc(3000, 7)]);
let GOOD = null;
if (hasFfmpeg) {
  const f = path.join(ROOT, 'hel.jpg');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=500x750', '-frames:v', '1', '-q:v', '2', f]);
  GOOD = fs.readFileSync(f);
  for (const [k, [bad, good]] of Object.entries(S)) {
    fs.writeFileSync(path.join(D.IMAGES, files[k](bad)), BROKEN);
    fs.writeFileSync(path.join(D.IMAGES, files[k](good)), GOOD);
  }
  fs.writeFileSync(path.join(D.IMAGES, `ar${AR}-photo.jpg`), BROKEN); // artistbilden (Subsonic ar-<id>)
}

const get = async (p, headers = { authorization: 'Bearer ' + TOK }) => {
  const r = await fetch(B + p, { headers });
  return { status: r.status, cc: r.headers.get('cache-control'), data: Buffer.from(await r.arrayBuffer()) };
};
/** Som get, men frågar igen så länge originalet skickas tillfälligt (varianten hann inte bli klar på 300 ms) */
async function getSized(p, headers) {
  for (let i = 0; ; i++) {
    const r = await get(p, headers);
    if (r.cc !== 'no-store' || i >= 40) return r;
    await sleep(250);
  }
}

// Läsapparnas och musikappens lösenord, och en API-nyckel med behörigheten Nyligen tillagt
const post = async (p, body) => (await fetch(B + p, { method: 'POST', headers: { authorization: 'Bearer ' + TOK, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
let OPDS = null, SUB = null, KEY = null;
const basic = (pw) => ({ authorization: 'Basic ' + Buffer.from(`anna:${pw}`).toString('base64') });
const rest = (method, q) => `/rest/${method}?${new URLSearchParams({ u: 'anna', p: SUB, v: '1.16.1', c: 'test', ...q })}`;

// [namn, väg för en bild-id, förväntad lång cache, headers]
const ROUTES = () => [
  ['ljudboksomslag', (i) => `/api/audiobooks/cover/${S.bok[i]}?w=160`, 'private, max-age=86400'],
  ['e-boksomslag', (i) => `/api/ebooks/${S.ebok[i]}/cover?w=160`, 'private, max-age=86400'],
  ['OPDS-omslag', (i) => `/api/opds/book/${S.ebok[i]}/cover?w=160`, 'private, max-age=86400', basic(OPDS)],
  ['poddbild', (i) => `/api/podcasts/${S.pod[i]}/image?w=160`, 'private, max-age=86400'],
  ['Subsonic getCoverArt (album)', (i) => rest('getCoverArt', { id: `al-${S.album[i]}`, size: '160' }), 'private, max-age=604800', {}],
  ['API-nyckelns bild (ljudbok)', (i) => `/api/v1/image/b${S.bok[i]}?w=160`, 'private, max-age=86400', { authorization: 'Bearer ' + KEY }],
];

t('förberedelse: lösenord för läsappar och musikappar, API-nyckel', async () => {
  OPDS = (await post('/api/me/opds', { password: PW })).secret;
  SUB = (await post('/api/me/subsonic', { password: PW })).password;
  KEY = (await post('/api/apikeys', { name: 'Skärmen', scopes: ['library'] })).key;
  assert.ok(OPDS && SUB && KEY);
});

t('originalet i stället för en variant som inte är klar sparas inte (no-store)', async () => {
  const wrong = [];
  for (const [name, url, , headers] of ROUTES()) {
    const r = await get(url(0), headers);
    assert.equal(r.status, 200, name);
    assert.equal(r.data.length, BROKEN.length, `${name}: originalet skickas`);
    if (r.cc !== 'no-store') wrong.push(`${name}: ${r.cc}`);
  }
  // Subsonic: artistbilden går före albumomslaget
  const r = await get(rest('getCoverArt', { id: `ar-${AR}`, size: '160' }), {});
  assert.equal(r.status, 200); assert.equal(r.data.length, BROKEN.length);
  if (r.cc !== 'no-store') wrong.push(`Subsonic getCoverArt (artist): ${r.cc}`);
  assert.deepEqual(wrong, [], 'sparas i appens cache fast det inte är den bild som efterfrågades');
});

t('färdiga varianter och originalet utan storlek cachas som förut', async () => {
  for (const [name, url, long, headers] of ROUTES()) {
    const r = await getSized(url(1), headers);
    assert.equal(r.status, 200, name);
    assert.equal(r.cc, long, `${name}: färdig variant`);
    assert.ok(r.data.length < GOOD.length, `${name}: den lilla bilden (${r.data.length} mot ${GOOD.length})`);
  }
  // Utan storlek är originalet rätt bild – även när det är trasigt
  const r = await get(`/api/audiobooks/cover/${S.bok[0]}`);
  assert.equal(r.cc, 'private, max-age=86400');
  const s = await get(rest('getCoverArt', { id: `al-${S.album[0]}` }), {});
  assert.equal(s.cc, 'private, max-age=604800');
});

test('bildvägarna skalar bara genom sendSized (då kan ingen glömma no-store för ett tillfälligt original)', () => {
  const dir = path.join(import.meta.dirname, '..', 'server', 'routes');
  const direct = fs.readdirSync(dir).filter(f => f.endsWith('.js'))
    .filter(f => /\bsized(File)?\s*\(/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(direct, [], 'använd sendSized från imgsize.js');
});
