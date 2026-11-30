// Expo-appens meny i Fortsätt lyssna (apps/expo/src/listencore.ts, används av screens/Books.tsx): vilka anrop valen
// gör, att Ångra lägger tillbaka läget, och samma anrop mot en riktig server (/api/audiobooks/:lib ändras rätt).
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
