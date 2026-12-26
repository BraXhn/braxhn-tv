// Stor borttagning i skanningen: när många titlar ska bort på en gång (t.ex. ~1000 filmer vars filer saknats längre än
// missing_keep_days) togs alla bort i en enda transaktion – händelseslingan stod still (300 ms och mer) och ingen fick
// segment under tiden. Nu tas de bort i små omgångar med en paus emellan (scanner.js dropInChunks), och bilderna tas
// bort 50 titlar åt gången (removeImagesMany). Uppmätt här med 1500 titlar: före 360 ms, efter 35–45 ms.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-storbort-');
const MEDIA = path.join(ROOT, 'media'), FILM = path.join(MEDIA, 'Filmer');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.CREDITS_PER_SCAN = '0';
process.env.TMDB_API_KEY = '';
process.env.HEALTH = '0';
process.env.TRANSCODE_PROBE = '0';

for (let n = 1; n <= 3; n++) {
  const f = path.join(FILM, `Kvar ${n} (200${n})`, `Kvar ${n} (200${n}).mkv`);
  fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(1000 + n, 1));
}

const D = await import('../server/db.js');
const scanner = await import('../server/scanner.js');
after(() => D.db.close());
const quiet = async (fn) => { const ol = console.log, ow = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = ol; console.warn = ow; } };

/** Kör fn och ger det längsta stoppet i händelseslingan under tiden (ms) */
async function longestStop(fn) {
  const h = monitorEventLoopDelay({ resolution: 5 }); h.enable();
  let last = performance.now(), gap = 0;
  const clock = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last - 5); last = n; }, 5);
  await fn();
  await new Promise(r => setTimeout(r, 30));
  clearInterval(clock); h.disable();
  return Math.max(gap, h.max / 1e6);
}

const N = 1500;
let lib, uid;
test('förberedelse: ett bibliotek med 3 filer och 1500 titlar vars filer saknats länge', async () => {
  D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('admin','x',1,?)", D.now());
  uid = D.get("SELECT id FROM users WHERE name='admin'").id;
  lib = D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", FILM).lastInsertRowid;
  await quiet(() => scanner.scan(lib));
  assert.equal(D.get('SELECT COUNT(*) AS n FROM items WHERE library_id=?', lib).n, 3);
  const old = D.now() - 400 * 86400;
  const ins = D.db.prepare("INSERT INTO items(library_id,kind,title,sort_title,year,path,size,mtime,added,missing_since,overview) VALUES(?, 'movie', ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const prog = D.db.prepare('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,?,?,?,?)');
  D.tx(() => {
    for (let i = 0; i < N; i++) {
      const p = path.join(FILM, `Borta ${i} (1999)`, `Borta ${i} (1999).mkv`);
      const id = ins.run(lib, `Borta ${i}`, `borta ${i}`, 1999, p, 5000 + i, 1, old, old, 'Handling '.repeat(40)).lastInsertRowid;
      prog.run(uid, id, 100, 3600, i % 2, old);
    }
  });
  // Rader som saknats längre än missing_keep_days tas bort direkt; skyddet mot massborttagning släpps i testet
  D.setSetting('scan_allow_mass_delete', '1');
});

test('1500 titlar tas bort utan att händelseslingan står still, och resten finns kvar', async () => {
  const ms = await longestStop(() => quiet(() => scanner.scan(lib)));
  console.log(`[test] längsta stopp under skanningen: ${Math.round(ms)} ms`);
  assert.equal(D.get("SELECT COUNT(*) AS n FROM items WHERE library_id=? AND title LIKE 'Borta %'", lib).n, 0, 'alla saknade togs bort');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM items WHERE library_id=?', lib).n, 3, 'filerna som finns står kvar');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM progress WHERE user_id=?', uid).n, 0, 'framstegen för de borttagna följde med');
  assert.ok(ms < 120, `händelseslingan stod still ${Math.round(ms)} ms`);
});

test('titlar som saknats en kort tid döljs bara (oförändrat)', async () => {
  const p = path.join(FILM, 'Kvar 1 (2001)', 'Kvar 1 (2001).mkv'), away = path.join(ROOT, 'Kvar 1.mkv');
  fs.renameSync(p, away);
  await quiet(() => scanner.scan(lib));
  const r = D.get('SELECT id, missing_since FROM items WHERE path=?', p);
  assert.ok(r && r.missing_since, 'raden finns kvar, dold');
  fs.renameSync(away, p);
  await quiet(() => scanner.scan(lib));
  assert.equal(D.get('SELECT missing_since FROM items WHERE id=?', r.id).missing_since, null);
});

test('dropInChunks: delar upp i omgångar och pausar emellan', async () => {
  const seen = [];
  let pauses = 0;
  const ids = [...Array(250).keys()];
  await scanner.dropInChunks(ids, (part) => seen.push(part.length), { size: 100, pause: () => { pauses++; return Promise.resolve(); } });
  assert.deepEqual(seen, [100, 100, 50]);
  assert.equal(pauses, 2, 'paus bara mellan omgångarna');
  seen.length = 0;
  await scanner.dropInChunks([], (part) => seen.push(part.length));
  assert.deepEqual(seen, [], 'inget att ta bort: ingen transaktion');
});
