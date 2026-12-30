// Låst databas: ett annat program (sqlite3 i terminalen, ett säkerhetskopieringsverktyg, en andra container mot samma
// /config) håller skrivlåset en stund. node:sqlite är synkront, så busy_timeout väntar med händelseslingan stilla –
// förut 3 s per skrivning (inga segment till någon under tiden). Nu: kort väntan, framsteg och statistik köas och
// skrivs när låset släpper, och hälsokontrollen och läsningar svarar direkt.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dblock-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.HEALTH = '0';
process.env.TRANSCODE_PROBE = '0';

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
const kids = new Set();
after(() => { srv.close(); for (const k of kids) { try { process.kill(k.pid, 'SIGKILL'); } catch {} } fs.rmSync(ROOT, { recursive: true, force: true }); });

const DBFILE = path.join(process.env.CONFIG_DIR, 'braxhn-tv.db');
/** Ett annat program (egen process) tar skrivlåset (BEGIN IMMEDIATE + en skrivning) och håller det ms millisekunder.
 *  Löftet löses när låset är taget; .done när processen släppt det och avslutats. */
function holdLock(ms) {
  const code = `const { DatabaseSync } = require('node:sqlite');
    const d = new DatabaseSync(process.argv[1]);
    d.exec('BEGIN IMMEDIATE'); d.exec("INSERT INTO settings(k,v) VALUES('låstest', '1') ON CONFLICT(k) DO UPDATE SET v=v+1");
    process.stdout.write('låst\\n');
    setTimeout(() => { d.exec('COMMIT'); d.close(); }, +process.argv[2]);`;
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', code, DBFILE, String(ms)], { stdio: ['ignore', 'pipe', 'inherit'] });
  kids.add(p);
  const done = new Promise(r => p.on('exit', () => { kids.delete(p); r(); }));
  const locked = new Promise((res, rej) => { p.stdout.on('data', d => { if (String(d).includes('låst')) res(); }); p.on('exit', c => rej(new Error('låsprocessen avslutades: ' + c))); });
  return Object.assign(locked, { done });
}
/** Hälsokontroll från en egen process (som Dockers HEALTHCHECK): servern och testet delar händelseslinga, så en
 *  mätning härifrån skulle själv stå still. Frågar var 100:e ms i ms millisekunder och ger svarstiderna. */
function pollHealth(ms) {
  const code = `const out = []; const end = Date.now() + +process.argv[2];
    (async () => { while (Date.now() < end) { const t = performance.now(); const r = await fetch(process.argv[1]); await r.text();
      out.push([r.status, Math.round(performance.now() - t)]); await new Promise(x => setTimeout(x, 100)); }
      process.stdout.write(JSON.stringify(out)); })();`;
  const p = spawn(process.execPath, ['-e', code, B + '/api/health', String(ms)], { stdio: ['ignore', 'pipe', 'inherit'] });
  kids.add(p);
  let buf = '';
  p.stdout.on('data', d => { buf += d; });
  return new Promise(r => p.on('exit', () => { kids.delete(p); r(JSON.parse(buf || '[]')); }));
}
async function timed(url, opts) {
  const t0 = performance.now();
  const r = await fetch(B + url, opts);
  const body = await r.text();
  return { status: r.status, ms: performance.now() - t0, body };
}

let tok, item, U;
test('förberedelse: profil, inloggning och en film', async () => {
  U = Number(D.run('INSERT INTO users(name,pass,is_admin,created) VALUES(?,?,1,0)', 'anna', await auth.hashPw('Låst-databas-2026!')).lastInsertRowid);
  tok = auth.createSession(U, 'app');
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(ROOT, 'media')).lastInsertRowid);
  item = Number(D.run("INSERT INTO items(library_id,kind,title,path,duration,added) VALUES(?,'movie','Låst film',?,3600,0)", lib, path.join(ROOT, 'media', 'f.mkv')).lastInsertRowid);
});

test('skrivlåset hålls 4 s av ett annat program: hälsokontroll och framsteg svarar direkt, framsteget sparas efteråt', async () => {
  const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
  const lock = holdLock(4000);
  await lock;
  const loop = monitorEventLoopDelay({ resolution: 10 }); loop.enable();
  const polled = pollHealth(2500);
  const prog = [];
  // Som en spelare som skickar framsteg medan låset hålls, och Dockers hälsokontroll från en annan process
  for (let i = 0; i < 4; i++) {
    prog.push(await timed(`/api/items/${item}/progress`, { method: 'POST', headers: H, body: JSON.stringify({ position: 100 + i * 10, duration: 3600 }) }));
    await new Promise(r => setTimeout(r, 300));
  }
  const read = await timed(`/api/items/${item}`, { headers: H });
  const health = await polled;
  loop.disable();
  const maxLoop = loop.max / 1e6;
  console.log(`hälsokontroll (${health.length} st) max ${Math.max(...health.map(h => h[1]))} ms, framsteg ${prog.map(p => `${p.status}:${Math.round(p.ms)}`).join('/')} ms, läsning ${Math.round(read.ms)} ms, händelseslingan max ${Math.round(maxLoop)} ms`);
  assert.ok(health.length >= 5, 'hälsokontrollen fick svar');
  for (const [status, ms] of health) { assert.equal(status, 200); assert.ok(ms < 200, `hälsokontrollen tog ${ms} ms`); }
  for (const p of prog) { assert.equal(p.status, 200, p.body); assert.ok(p.ms < 400, `framsteget tog ${Math.round(p.ms)} ms`); }
  assert.equal(read.status, 200, 'läsningar fungerar medan låset hålls (WAL)');
  assert.ok(read.ms < 400, `läsningen tog ${Math.round(read.ms)} ms`);
  assert.ok(maxLoop < 400, `händelseslingan stod still ${Math.round(maxLoop)} ms`);
  assert.equal(D.get('SELECT position FROM progress WHERE user_id=? AND item_id=?', U, item), undefined, 'låset hålls fortfarande – inget skrivet än');
  await lock.done;
  // Köade skrivningar görs strax efter att låset släppts – i ordning, så det senaste framsteget gäller
  let row;
  for (let i = 0; i < 40 && !row; i++) { await new Promise(r => setTimeout(r, 100)); row = D.get('SELECT position FROM progress WHERE user_id=? AND item_id=?', U, item); }
  assert.equal(row?.position, 130, 'framsteget sparades när låset släpptes');
  assert.equal(D.pendingWrites(), 0, 'kön är tom');
});

test('vanlig skrivning medan låset hålls: 503 med begripligt besked efter en kort stund, inte 3 s', async () => {
  const H = { authorization: 'Bearer ' + tok, 'content-type': 'application/json' };
  const lock = holdLock(1500);
  await lock;
  const r = await timed(`/api/items/${item}/watched`, { method: 'POST', headers: H, body: JSON.stringify({ watched: true }) });
  await lock.done;
  console.log(`markera som sedd under låset: ${r.status} efter ${Math.round(r.ms)} ms`);
  assert.equal(r.status, 503);
  assert.match(r.body, /låst av ett annat program/);
  assert.ok(r.ms < 600, `svaret tog ${Math.round(r.ms)} ms`);
  // Efteråt fungerar skrivningar igen
  const ok = await timed(`/api/items/${item}/watched`, { method: 'POST', headers: H, body: JSON.stringify({ watched: true }) });
  assert.equal(ok.status, 200, ok.body);
});

test('köade skrivningar: i ordning, en vanlig skrivning tömmer kön först', async () => {
  const lock = holdLock(800);
  await lock;
  D.later("INSERT INTO settings(k,v) VALUES('kö','a') ON CONFLICT(k) DO UPDATE SET v=v||excluded.v");
  D.later("INSERT INTO settings(k,v) VALUES('kö','b') ON CONFLICT(k) DO UPDATE SET v=v||excluded.v");
  let got = null;
  D.later("INSERT INTO settings(k,v) VALUES('kö-id','x') ON CONFLICT(k) DO UPDATE SET v=excluded.v", [], r => { got = r; });
  assert.equal(D.pendingWrites(), 3);
  await lock.done;
  // En vanlig skrivning (inte köad) gör kön först, så att ordningen håller
  D.run("INSERT INTO settings(k,v) VALUES('kö','c') ON CONFLICT(k) DO UPDATE SET v=v||excluded.v");
  assert.equal(D.get("SELECT v FROM settings WHERE k='kö'").v, 'abc');
  assert.equal(D.pendingWrites(), 0);
  assert.ok(got && 'changes' in got, 'done får skrivningens resultat');
  // Utan lås skrivs en köad skrivning direkt
  D.later("INSERT INTO settings(k,v) VALUES('kö','d') ON CONFLICT(k) DO UPDATE SET v=v||excluded.v");
  assert.equal(D.get("SELECT v FROM settings WHERE k='kö'").v, 'abcd');
});

test('uppspelningens historik under låset: raden skapas när låset släpps och får det som hänt sedan dess', async () => {
  const act = await import('../server/activity.js');
  // Framstegen i det första testet (utan /playback) blev en uppspelning (activity.js reported): den avslutas och raden tas
  // bort, så att startPlay här gör en ny rad i stället för att fortsätta på den
  act.sweep(Math.floor(Date.now() / 1000) + 3600);
  D.run('DELETE FROM plays WHERE user_id=? AND item_id=?', U, item);
  const n0 = D.get('SELECT COUNT(*) AS n FROM plays').n;
  const lock = holdLock(1000);
  await lock;
  const t0 = performance.now();
  const s = act.startPlay({ user: { id: U, name: 'anna' }, item: { id: item }, mode: 'direct', ip: '127.0.0.1', ua: 'test' });
  act.progress(U, item, 200, s.started + 20);
  const ms = performance.now() - t0;
  assert.ok(ms < 100, `startPlay och framsteg tog ${Math.round(ms)} ms`);
  assert.equal(s.playId, undefined, 'raden är köad');
  await lock.done;
  for (let i = 0; i < 30 && D.pendingWrites(); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(D.get('SELECT COUNT(*) AS n FROM plays').n, n0 + 1);
  const row = D.get('SELECT * FROM plays WHERE id=?', s.playId);
  assert.equal(row?.pos_end, 200, 'framsteget under låset kom med');
});
