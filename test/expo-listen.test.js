// Expo-appens meny i Fortsätt lyssna (apps/expo/src/listencore.ts, används av screens/Books.tsx): vilka anrop valen
// gör, att Ångra lägger tillbaka läget, och samma anrop mot en riktig server (/api/audiobooks/:lib ändras rätt).
// Startsidans hylla Fortsätt lyssna (listenCards, ListenShelf i screens/Books.tsx, visas i screens/Main.tsx) läser
// /api/home listening och har samma meny.
// Telefonens gränssnitt (Sheet, långtryck) provas inte här. Node 22.18+ läser TypeScript.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';

const skipTs = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skipTs ? null : await import('../apps/expo/src/listencore.ts');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

/** Låtsasserver: sparar anropen och svarar som servern */
const recorder = (reply = {}) => {
  const calls = [];
  const post = async (p, body) => { calls.push([p, body]); return reply[p.split('/').pop()] ?? { ok: true }; };
  return { calls, post };
};

test('valen: samma vägar och kroppar som filmernas /watched och /continue', { skip: skipTs }, () => {
  assert.deepEqual(c.LISTEN_ACTIONS, ['finished', 'notStarted', 'hide']);
  const bok = { type: 'book', id: 7 }, pod = { type: 'podcast', id: 3 };
  assert.deepEqual(c.listenRequest(bok, 'finished'), { path: '/api/audiobooks/book/7/watched', body: { watched: true } });
  assert.deepEqual(c.listenRequest(bok, 'notStarted'), { path: '/api/audiobooks/book/7/watched', body: { watched: false } });
  assert.deepEqual(c.listenRequest(bok, 'hide'), { path: '/api/audiobooks/book/7/continue', body: { hide: true } });
  assert.deepEqual(c.listenRequest(pod, 'finished'), { path: '/api/podcasts/episodes/3/watched', body: { watched: true } });
  assert.deepEqual(c.listenRequest(pod, 'hide'), { path: '/api/podcasts/episodes/3/continue', body: { hide: true } });
});

test('Ångra: tillbaka i hyllan, och efter färdig samma läge och position som före', { skip: skipTs }, async () => {
  let r = recorder();
  let undo = await c.runListenAction(r.post, { type: 'book', id: 7 }, 'hide');
  await undo();
  assert.deepEqual(r.calls, [['/api/audiobooks/book/7/continue', { hide: true }], ['/api/audiobooks/book/7/continue', { hide: false }]]);
  r = recorder({ watched: { ok: true, prev: { position: 1234, finished: false, hidden: false } } });
  undo = await c.runListenAction(r.post, { type: 'book', id: 7 }, 'finished');
  await undo();
  assert.deepEqual(r.calls.slice(1), [['/api/audiobooks/book/7/watched', { watched: false }], ['/api/audiobooks/book/7/continue', { hide: false, position: 1234 }]]);
  // En utläst bok som markerades ej påbörjad: utläst igen, ingen position att lägga tillbaka
  r = recorder({ watched: { ok: true, prev: { position: 0, finished: true, hidden: false } } });
  undo = await c.runListenAction(r.post, { type: 'book', id: 7 }, 'notStarted');
  await undo();
  assert.deepEqual(r.calls.slice(1), [['/api/audiobooks/book/7/watched', { watched: true }]]);
  // Poddavsnitt: played i stället för finished
  r = recorder({ watched: { ok: true, prev: { position: 0, played: true, hidden: false } } });
  undo = await c.runListenAction(r.post, { type: 'podcast', id: 3 }, 'notStarted');
  await undo();
  assert.deepEqual(r.calls.slice(1), [['/api/podcasts/episodes/3/watched', { watched: true }]]);
});

test('startsidans hylla: listenCards gör kort av /api/home listening (böcker och poddavsnitt)', { skip: skipTs }, () => {
  const cards = c.listenCards([
    { type: 'book', id: 7, title: 'Mio min Mio', author: 'Astrid Lindgren', cover: true, duration: 36000, position: 9000, updated: 9 },
    { type: 'podcast', id: 7, podcast: 2, podcastTitle: 'Testpodden', title: 'Avsnitt ett', image: true, duration: 3600, position: 1200, updated: 8 },
    { type: 'podcast', id: 8, podcast: 2, title: 'Utan längd', position: 50 },
    { type: 'musik', id: 1, title: 'Okänd typ' }, { type: 'book', title: 'Utan id' }, null,
  ]);
  assert.deepEqual(cards, [
    { key: 'book:7', target: { type: 'book', id: 7 }, title: 'Mio min Mio', sub: 'Astrid Lindgren', frac: 0.25, cover: true, podcast: null },
    { key: 'podcast:7', target: { type: 'podcast', id: 7 }, title: 'Avsnitt ett', sub: 'Testpodden', frac: 1 / 3, cover: true, podcast: 2 },
    { key: 'podcast:8', target: { type: 'podcast', id: 8 }, title: 'Utan längd', sub: '', frac: 0, cover: false, podcast: 2 },
  ], 'samma id för bok och podd ger olika nycklar; okända rader hoppas över');
  assert.deepEqual(c.listenCards(undefined), [], 'äldre server utan listening: ingen hylla');
});

test('startsidan visar hyllan med menyn, efter Fortsätt titta som i webben', { skip: skipTs }, () => {
  const main = fs.readFileSync(new URL('../apps/expo/src/screens/Main.tsx', import.meta.url), 'utf8');
  const books = fs.readFileSync(new URL('../apps/expo/src/screens/Books.tsx', import.meta.url), 'utf8');
  assert.match(main, /<ListenShelf entries=\{data\.listening\}/, 'Main.tsx ritar Fortsätt lyssna ur /api/home');
  assert.ok(main.indexOf('<ListenShelf') > main.indexOf("<Shelf title={t('Fortsätt titta')}") && main.indexOf('<ListenShelf') < main.indexOf("<Shelf title={t('Min lista')}"), 'mellan Fortsätt titta och Min lista');
  assert.match(books, /export function ListenShelf/);
  assert.equal((books.match(/useListenMenu\(/g) || []).length, 3, 'samma meny (useListenMenu) på ljudbokssidan och startsidan');
});

test('boken/avsnittet som spelas: spelaren stängs utan att spara före färdig och ej påbörjad, inte före Ta bort', { skip: skipTs }, async () => {
  const bok = { type: 'book', id: 7 }, pod = { type: 'podcast', id: 7 };
  // stopsPlayer: bara samma slag och id, och inte musik eller Ta bort
  assert.equal(c.stopsPlayer(bok, 'finished', { mode: 'book', id: 7 }), true);
  assert.equal(c.stopsPlayer(bok, 'notStarted', { mode: 'book', id: 7 }), true);
  assert.equal(c.stopsPlayer(bok, 'hide', { mode: 'book', id: 7 }), false);
  assert.equal(c.stopsPlayer(bok, 'finished', { mode: 'book', id: 8 }), false);
  assert.equal(c.stopsPlayer(bok, 'finished', { mode: 'podcast', id: 7 }), false, 'avsnitt 7 är inte bok 7');
  assert.equal(c.stopsPlayer(pod, 'notStarted', { mode: 'podcast', id: 7 }), true);
  assert.equal(c.stopsPlayer(bok, 'finished', { mode: 'music', id: null }), false);
  assert.equal(c.stopsPlayer(bok, 'finished', { mode: null, id: null }), false);
  assert.equal(c.stopsPlayer(bok, 'finished', null), false);
  // runListenAction: spelaren stängs före anropet (ingen sparning hinner emellan)
  const order = [];
  const post = async (p, body) => { order.push(p); return p.endsWith('/watched') ? { ok: true, prev: { position: 150, finished: false } } : { ok: true }; };
  const player = (mode, id) => ({ now: () => ({ mode, id }), stop: async () => { order.push('stopp'); } });
  await c.runListenAction(post, bok, 'finished', player('book', 7));
  assert.deepEqual(order, ['stopp', '/api/audiobooks/book/7/watched']);
  order.length = 0;
  await c.runListenAction(post, pod, 'notStarted', player('podcast', 7));
  assert.deepEqual(order, ['stopp', '/api/podcasts/episodes/7/watched']);
  order.length = 0;
  await c.runListenAction(post, bok, 'hide', player('book', 7));
  await c.runListenAction(post, bok, 'finished', player('book', 9));
  await c.runListenAction(post, bok, 'finished'); // utan spelare (som förut)
  assert.ok(!order.includes('stopp'), 'Ta bort och en annan bok stänger inte spelaren');
  // Ångra fungerar som förut efter att spelaren stängts
  order.length = 0;
  const undo = await c.runListenAction(post, bok, 'finished', player('book', 7));
  await undo();
  assert.deepEqual(order, ['stopp', '/api/audiobooks/book/7/watched', '/api/audiobooks/book/7/watched', '/api/audiobooks/book/7/continue']);
});

test('ett fel från servern kastas vidare (appen visar det) och ger ingen Ångra', { skip: skipTs }, async () => {
  await assert.rejects(c.runListenAction(async () => { throw new Error('Finns inte'); }, { type: 'book', id: 1 }, 'hide'), /Finns inte/);
});

// ---------- mot en riktig server ----------
const skipSrv = skipTs || (!hasFfmpeg && 'ffmpeg saknas');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-expolisten-'));
let srv, lib, ids;
before(async () => {
  if (skipSrv) return;
  fs.mkdirSync(path.join(ROOT, 'media', 'Filmer'), { recursive: true });
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { TMDB_API_KEY: '', WATCH_FILES: '0' } });
  await srv.setup();
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id, now = Math.floor(Date.now() / 1000);
  lib = Number(db.prepare(`INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook','/saknas')`).run().lastInsertRowid);
  const ins = db.prepare('INSERT INTO books(library_id,key,title,sort_title,duration,added) VALUES(?,?,?,?,36000,?)');
  ids = ['Ett', 'Två', 'Tre'].map((n) => Number(ins.run(lib, n, n, n, now).lastInsertRowid));
  ids.forEach((id, i) => db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,0,?)').run(uid, id, 1000 * (i + 1), now - i));
  db.exec(`INSERT INTO podcasts(id,url,title,added) VALUES(1,'https://example.invalid/feed','Testpodden',${now})`);
  db.exec(`INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(1,1,'g1','Avsnitt ett',3600,'https://example.invalid/1.mp3',${now})`);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,1200,0,?)').run(uid, now - 40);
  db.close();
});
after(async () => { await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('mot servern: ljudbokssidans Fortsätt lyssna följer valen och Ångra', { skip: skipSrv }, async () => {
  const post = async (p, body) => { const r = await srv.req(p, { method: 'POST', body }); if (r.status !== 200) throw new Error(r.data?.error || String(r.status)); return r.data; };
  const shelf = async () => (await srv.req(`/api/audiobooks/${lib}`)).data.continue.map((b) => b.id);
  assert.deepEqual(await shelf(), ids);
  const undoHide = await c.runListenAction(post, { type: 'book', id: ids[0] }, 'hide');
  assert.deepEqual(await shelf(), [ids[1], ids[2]]);
  await undoHide();
  assert.deepEqual(await shelf(), ids);
  const undoDone = await c.runListenAction(post, { type: 'book', id: ids[1] }, 'finished');
  assert.equal((await srv.req(`/api/audiobooks/book/${ids[1]}`)).data.finished, true);
  await undoDone();
  const b = (await srv.req(`/api/audiobooks/book/${ids[1]}`)).data;
  assert.deepEqual([b.finished, b.position], [false, 2000]);
  await c.runListenAction(post, { type: 'book', id: ids[2] }, 'notStarted');
  assert.deepEqual(await shelf(), [ids[0], ids[1]]);
  assert.equal((await srv.req(`/api/audiobooks/book/${ids[2]}`)).data.position, 0);
});

test('mot servern: startsidans Fortsätt lyssna (/api/home) – korten och menyn med Ångra', { skip: skipSrv }, async () => {
  const post = async (p, body) => { const r = await srv.req(p, { method: 'POST', body }); if (r.status !== 200) throw new Error(r.data?.error || String(r.status)); return r.data; };
  const home = async () => c.listenCards((await srv.req('/api/home')).data.listening);
  // Testet ovan har ändrat böckerna (den tredje är ej påbörjad): hyllan har två böcker och poddavsnittet
  const before = await home(), keys = (l) => l.map((x) => x.key).sort();
  assert.deepEqual(keys(before), [`book:${ids[0]}`, `book:${ids[1]}`, 'podcast:1'].sort());
  const pod = before.find((x) => x.key === 'podcast:1'), book = before.find((x) => x.target.type === 'book');
  assert.deepEqual(pod, { key: 'podcast:1', target: { type: 'podcast', id: 1 }, title: 'Avsnitt ett', sub: 'Testpodden', frac: 1 / 3, cover: false, podcast: 1 });
  const undo = await c.runListenAction(post, pod.target, 'hide');
  assert.ok(!(await home()).some((x) => x.key === 'podcast:1'), 'borttagen från hyllan');
  await undo();
  assert.ok((await home()).some((x) => x.key === 'podcast:1'), 'Ångra lägger tillbaka den');
  const undoDone = await c.runListenAction(post, book.target, 'finished');
  assert.ok(!(await home()).some((x) => x.key === book.key), 'färdig: borta från hyllan');
  await undoDone();
  assert.deepEqual(keys(await home()), keys(before));
});
