// Kortmenyn i Fortsätt lyssna mot en riktig server: markera som färdig, markera som ej påbörjad och ta bort från
// Fortsätt lyssna – för ljudböcker (/api/audiobooks/book/:bid/watched och /continue) och poddavsnitt
// (/api/podcasts/episodes/:eid/watched och /continue), med samma kroppar som filmernas /api/items/:id/watched och /continue.
// Startsidan (/api/home, fältet listening) och ljudbokssidan (/api/audiobooks/:lib, fältet continue) ska följa valen,
// och bara den egna profilens framsteg ändras. Böcker och poddar läggs direkt i databasen. Kräver ffmpeg (som de andra
// servertesterna, för att servern ska starta likadant).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-listen-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv, token = '', perToken = '';
const S = {};

async function req(p, { method = 'GET', body, tok = token } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** Fortsätt lyssna på startsidan som [typ, id] */
const listening = async (tok = token) => (await req('/api/home', { tok })).data.listening.map(x => `${x.type}:${x.id}`);
/** Fortsätt lyssna på ljudbokssidan */
const shelf = async (tok = token) => (await req(`/api/audiobooks/${S.lib}`, { tok })).data.continue.map(b => b.id);
const book = async (id, tok = token) => (await req(`/api/audiobooks/book/${id}`, { tok })).data;
const post = (p, body, tok = token) => req(p, { method: 'POST', body, tok });
const bookWatched = (id, body, tok) => post(`/api/audiobooks/book/${id}/watched`, body, tok);
const bookContinue = (id, body, tok) => post(`/api/audiobooks/book/${id}/continue`, body, tok);
const epWatched = (id, body, tok) => post(`/api/podcasts/episodes/${id}/watched`, body, tok);
const epContinue = (id, body, tok) => post(`/api/podcasts/episodes/${id}/continue`, body, tok);
const episode = async (id) => (await req(`/api/podcasts/episodes/${id}`)).data;

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', BOOK_METADATA: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

t('förberedelse: två profiler, tre påbörjade böcker och ett påbörjat poddavsnitt', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  token = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, tok: '' })).data.token;
  for (let i = 0; i < 60; i++) { if ((await req('/api/scan')).data.last) break; await sleep(250); }
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Per' } })).status, 200);
  const per = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Per').id;
  perToken = (await req('/api/profiles/switch', { method: 'POST', body: { id: per } })).data.token;
  // Profilbytet avslutar förra sessionen på enheten: logga in som admin igen
  token = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, tok: '' })).data.token;
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
  const now = Math.floor(Date.now() / 1000);
  S.lib = Number(db.prepare(`INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook',?)`).run(path.join(MEDIA, 'saknas')).lastInsertRowid);
  const ins = db.prepare('INSERT INTO books(library_id,key,title,sort_title,author,duration,added) VALUES(?,?,?,?,?,36000,?)');
  [S.a, S.b, S.c] = ['Mio min Mio', 'Nils Holgersson', 'Bröderna Lejonhjärta'].map(n => Number(ins.run(S.lib, '/b/' + n, n, n.toLowerCase(), 'Författare', now).lastInsertRowid));
  const prog = db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,0,?)');
  prog.run(uid, S.a, 1000, now - 10); prog.run(uid, S.b, 2000, now - 20); prog.run(uid, S.c, 3000, now - 30);
  prog.run(per, S.a, 5000, now - 5); // Per har kommit längre i samma bok
  db.exec(`INSERT INTO podcasts(id,url,title,added) VALUES(1,'https://example.invalid/feed','Testpodden',${now})`);
  db.exec(`INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(1,1,'g1','Avsnitt ett',3600,'https://example.invalid/1.mp3',${now})`);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,1200,0,?)').run(uid, now - 40);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,900,0,?)').run(per, now - 40);
  db.close();
  S.ep = 1;
  assert.deepEqual(await listening(), [`book:${S.a}`, `book:${S.b}`, `book:${S.c}`, 'podcast:1']);
  assert.deepEqual(await shelf(), [S.a, S.b, S.c]);
});

t('ta bort från Fortsätt lyssna: boken döljs men positionen finns kvar, och den kommer tillbaka när man lyssnar vidare', async () => {
  const r = await bookContinue(S.a, { hide: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { ok: true, position: 1000, kept: true });
  assert.ok(!(await listening()).includes(`book:${S.a}`), 'borta från startsidan');
  assert.ok(!(await shelf()).includes(S.a), 'borta från ljudbokssidan');
  const b = await book(S.a);
  assert.equal(b.position, 1000, 'positionen finns kvar');
  assert.equal(b.finished, false);
  // Den andra profilen påverkas inte
  assert.ok((await listening(perToken)).includes(`book:${S.a}`));
  assert.equal((await book(S.a, perToken)).position, 5000);
  // Ångra
  assert.equal((await bookContinue(S.a, { hide: false })).status, 200);
  assert.equal((await listening())[0], `book:${S.a}`);
  // Dölj igen och lyssna vidare: tillbaka överst
  await bookContinue(S.a, { hide: true });
  assert.ok(!(await listening()).includes(`book:${S.a}`));
  assert.equal((await req(`/api/audiobooks/book/${S.a}/progress`, { method: 'POST', body: { position: 1015 } })).status, 200);
  assert.equal((await listening())[0], `book:${S.a}`);
  assert.equal((await book(S.a)).position, 1015);
});

t('ett gammalt framsteg från offlineläget tar inte tillbaka en dold bok', async () => {
  await bookContinue(S.a, { hide: true });
  const r = await req(`/api/audiobooks/book/${S.a}/progress`, { method: 'POST', body: { position: 1010, at: Math.floor(Date.now() / 1000) - 3600 } });
  assert.equal(r.status, 200);
  assert.ok(!(await listening()).includes(`book:${S.a}`));
  await bookContinue(S.a, { hide: false });
  assert.equal((await listening())[0], `book:${S.a}`);
});

t('markera som färdig: utläst som när boken lyssnats klart, borta ur hyllan och räknas i statistiken', async () => {
  const before = (await req('/api/audiobooks/stats')).data.finished;
  const r = await bookWatched(S.b, { watched: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { ok: true, prev: { position: 2000, finished: false, hidden: false } });
  assert.ok(!(await listening()).includes(`book:${S.b}`));
  assert.ok(!(await shelf()).includes(S.b));
  const b = await book(S.b);
  assert.equal(b.finished, true);
  assert.equal(b.position, 0, 'samma markering som när boken lyssnats klart (position 0, finished)');
  assert.equal((await req('/api/audiobooks/stats')).data.finished, before + 1);
  // Ingen lyssnad tid räknas för markeringen
  assert.equal(b.listened, 0);
  // Ångra som filmernas kortmeny: osedd och sedan positionen tillbaka
  assert.equal((await bookWatched(S.b, { watched: false })).status, 200);
  assert.ok(!(await listening()).includes(`book:${S.b}`));
  assert.equal((await bookContinue(S.b, { hide: false, position: 2000 })).status, 200);
  assert.ok((await listening()).includes(`book:${S.b}`));
  assert.equal((await book(S.b)).position, 2000);
});

t('markera som ej påbörjad: positionen nollställs och boken försvinner ur hyllan', async () => {
  const r = await bookWatched(S.c, { watched: false });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prev, { position: 3000, finished: false, hidden: false });
  assert.ok(!(await listening()).includes(`book:${S.c}`));
  const b = await book(S.c);
  assert.equal(b.position, 0); assert.equal(b.finished, false);
  // En utläst bok blir också ej påbörjad
  await bookWatched(S.c, { watched: true });
  await bookWatched(S.c, { watched: false });
  assert.equal((await book(S.c)).finished, false);
});

t('en sparning från före markeringen (offlinekön, at) tar inte tillbaka färdig eller ej påbörjad', async () => {
  // Spelaren hann spara offline innan boken markerades; kön skickar positionen efteråt med sin tid (at)
  const before = Math.floor(Date.now() / 1000) - 5;
  await bookWatched(S.b, { watched: true });
  let r = await req(`/api/audiobooks/book/${S.b}/progress`, { method: 'POST', body: { position: 2150, at: before } });
  assert.equal(r.status, 200); assert.equal(r.data.stale, true);
  assert.deepEqual([(await book(S.b)).finished, (await book(S.b)).position], [true, 0], 'fortfarande utläst');
  await bookWatched(S.c, { watched: false });
  r = await req(`/api/audiobooks/book/${S.c}/progress`, { method: 'POST', body: { position: 3150, at: before } });
  assert.equal(r.data.stale, true);
  assert.deepEqual([(await book(S.c)).finished, (await book(S.c)).position], [false, 0], 'fortfarande ej påbörjad');
  assert.ok(!(await listening()).includes(`book:${S.c}`));
  // Poddavsnitt: samma skydd
  await epWatched(S.ep, { watched: true });
  r = await req(`/api/podcasts/episodes/${S.ep}/progress`, { method: 'POST', body: { position: 1300, at: before } });
  assert.equal(r.data.stale, true);
  assert.deepEqual([(await episode(S.ep)).played, (await episode(S.ep)).position], [true, 0]);
  // En sparning utan at (spelaren som fortsätter spela) går inte att skilja från att lyssna vidare – den gäller.
  // Därför stänger klienterna spelaren utan att spara när det som spelas markeras.
  assert.equal((await req(`/api/audiobooks/book/${S.c}/progress`, { method: 'POST', body: { position: 3160 } })).data.stale, undefined);
  assert.equal((await book(S.c)).position, 3160);
  // Tillbaka som förut för testerna nedan
  await bookWatched(S.b, { watched: false }); await bookContinue(S.b, { hide: false, position: 2000 });
  await bookWatched(S.c, { watched: false });
  await epWatched(S.ep, { watched: false }); await epContinue(S.ep, { hide: false, position: 1200 });
});

t('poddavsnitt: ta bort, markera som lyssnat och som ej påbörjat – bara för den egna profilen', async () => {
  let r = await epContinue(S.ep, { hide: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { ok: true, position: 1200, kept: true });
  assert.ok(!(await listening()).includes('podcast:1'));
  assert.equal((await episode(S.ep)).position, 1200, 'positionen finns kvar');
  assert.ok((await listening(perToken)).includes('podcast:1'), 'Per ser fortfarande avsnittet');
  await epContinue(S.ep, { hide: false });
  assert.ok((await listening()).includes('podcast:1'));
  r = await epWatched(S.ep, { watched: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.prev, { position: 1200, played: false, hidden: false });
  assert.ok(!(await listening()).includes('podcast:1'));
  assert.equal((await episode(S.ep)).played, true);
  const pod = (await req('/api/podcasts/1')).data;
  assert.equal(pod.episodes[0].played, true);
  await epWatched(S.ep, { watched: false });
  await epContinue(S.ep, { hide: false, position: 1200 });
  assert.ok((await listening()).includes('podcast:1'));
  assert.equal((await episode(S.ep)).position, 1200);
  await epWatched(S.ep, { watched: false });
  assert.ok(!(await listening()).includes('podcast:1'));
  assert.deepEqual([(await episode(S.ep)).position, (await episode(S.ep)).played], [0, false]);
  assert.ok((await listening(perToken)).includes('podcast:1'));
});

t('fel: okänd bok, annan profils flik och tom begäran', async () => {
  assert.equal((await bookContinue(999999, { hide: true })).status, 404);
  assert.equal((await bookWatched(999999, { watched: true })).status, 404);
  assert.equal((await epContinue(999999, { hide: true })).status, 404);
  assert.equal((await epWatched(999999, { watched: true })).status, 404);
  assert.equal((await bookContinue(S.a, { hide: true, uid: 987654 })).status, 409);
  assert.equal((await bookWatched(S.a, { watched: true, uid: 987654 })).status, 409);
  assert.equal((await bookWatched(S.a, {})).status, 400);
  assert.ok((await listening()).includes(`book:${S.a}`), 'inget ändrades');
});
