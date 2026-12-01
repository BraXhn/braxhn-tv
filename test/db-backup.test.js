// Säkerhetskopian kl. 03 (backupNow i activity.js) och kontrollpunkten för en stor WAL-fil (checkWal i db.js) körs i
// en egen tråd med en egen anslutning. Förut körde de synkront i serverns anslutning och händelseslingan stod still
// hela tiden: 216 MB gav 390 ms, 412 MB 0,76 s (kopian) och 0,92 s (WAL 413 MB) – ingen fick segment under tiden.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dbbackup-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.HEALTH = '0';
process.env.TRANSCODE_PROBE = '0';

const D = await import('../server/db.js');
const act = await import('../server/activity.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
const kids = new Set();
after(() => { srv.close(); for (const k of kids) { try { process.kill(k.pid, 'SIGKILL'); } catch {} } fs.rmSync(ROOT, { recursive: true, force: true }); });

const DBFILE = path.join(process.env.CONFIG_DIR, 'braxhn-tv.db');
const MB = 200, ROW = 4000, ROWS = Math.ceil(MB * 2 ** 20 / ROW);

/** Hälsokontroll från en egen process (som Dockers HEALTHCHECK) var 20:e ms tills stdin stängs; ger svarstiderna */
function pollHealth() {
  const code = `const out = []; let stop = false; process.stdin.on('end', () => { stop = true; }); process.stdin.resume();
    (async () => { while (!stop) { const t = performance.now(); const r = await fetch(process.argv[1]); await r.text();
      out.push([r.status, Math.round(performance.now() - t)]); await new Promise(x => setTimeout(x, 20)); }
      process.stdout.write(JSON.stringify(out)); })();`;
  const p = spawn(process.execPath, ['-e', code, B + '/api/health'], { stdio: ['pipe', 'pipe', 'inherit'] });
  kids.add(p);
  let buf = '';
  p.stdout.on('data', d => { buf += d; });
  const res = new Promise(r => p.on('exit', () => { kids.delete(p); r(JSON.parse(buf || '[]')); }));
  return { started: new Promise(r => setTimeout(r, 300)), stop: () => { p.stdin.end(); return res; } };
}
/** Kör fn medan händelseslingan och hälsokontrollen mäts */
async function measured(fn) {
  const poll = pollHealth();
  await poll.started;
  const loop = monitorEventLoopDelay({ resolution: 5 }); loop.enable();
  // Och en egen klocka: ett synkront stopp direkt i fn() syns inte alltid i histogrammet
  let last = performance.now(), gap = 0;
  const clock = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last - 5); last = n; }, 5);
  const t0 = performance.now();
  // Som spelare: framsteg och statistik (later, som i servern) fortsätter medan jobbet pågår
  let writes = 0, writeErr = null;
  const writer = setInterval(() => { try { D.later("INSERT INTO settings(k,v) VALUES('backuptest', ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", [String(++writes)]); } catch (e) { writeErr = e; } }, 10);
  const value = await fn();
  const ms = performance.now() - t0;
  clearInterval(writer);
  assert.equal(D.flushWrites(), 0, 'alla skrivningar sparades');
  if (writes) assert.equal(D.get("SELECT v FROM settings WHERE k='backuptest'")?.v, String(writes));
  await new Promise(r => setTimeout(r, 100));
  clearInterval(clock);
  loop.disable();
  const health = await poll.stop();
  return { value, ms, loopMax: Math.max(loop.max / 1e6, gap), health, healthMax: Math.max(0, ...health.map(h => h[1])), writes, writeErr };
}

test(`förberedelse: en databas på ${MB} MB`, () => {
  D.db.exec('CREATE TABLE IF NOT EXISTS fyllnad(id INTEGER PRIMARY KEY, b BLOB)');
  const ins = D.db.prepare('INSERT INTO fyllnad(b) VALUES (?)'), blob = Buffer.alloc(ROW, 7);
  for (let i = 0; i < ROWS; i += 5000) { D.db.exec('BEGIN'); for (let j = i; j < Math.min(ROWS, i + 5000); j++) ins.run(blob); D.db.exec('COMMIT'); }
  D.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  assert.ok(fs.statSync(DBFILE).size > MB * 2 ** 20);
});

test('säkerhetskopian stoppar inte händelseslingan, och kopian är hel', async () => {
  const r = await measured(() => act.backupNow());
  console.log(`kopia ${MB} MB på ${Math.round(r.ms)} ms: händelseslingan max ${Math.round(r.loopMax)} ms, hälsokontroll (${r.health.length} st) max ${r.healthMax} ms, ${r.writes} skrivningar under tiden`);
  // Kopian ska ta så lång tid att en synkron kopia inte kan klara gränsen nedan (annars bevisar testet inget)
  assert.ok(r.ms > 200, `kopian tog bara ${Math.round(r.ms)} ms – för liten databas för att mäta`);
  assert.ok(r.loopMax < 100, `händelseslingan stod still ${Math.round(r.loopMax)} ms`);
  assert.ok(r.health.length >= 3, 'hälsokontrollen fick svar under kopian');
  for (const [status] of r.health) assert.equal(status, 200);
  assert.ok(r.healthMax < 150, `hälsokontrollen tog ${r.healthMax} ms`);
  assert.equal(r.writeErr, null, 'skrivningar fungerar medan kopian görs');
  assert.ok(r.writes >= 5);
  const file = path.join(act.BACKUP_DIR, r.value);
  assert.ok(fs.existsSync(file) && !fs.existsSync(file + '.part'));
  const c = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(c.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(c.prepare('SELECT COUNT(*) AS n FROM fyllnad').get().n, ROWS);
    assert.ok(c.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name IN ('users','items','progress','settings')").get().n === 4);
  } finally { c.close(); }
});

test('två kopior samtidigt (kl. 03 och knappen i Administration) blir en', async () => {
  const [a, b] = await Promise.all([act.backupNow(), act.backupNow()]);
  assert.equal(a, b);
  assert.deepEqual(fs.readdirSync(act.BACKUP_DIR).filter(f => f.endsWith('.part')), []);
});

test('en stor WAL-fil efter en lång läsning förs över utan att händelseslingan står still', async () => {
  // En läsare (som en export eller säkerhetskopian) håller kvar kontrollpunkterna medan hela tabellen skrivs om, så
  // WAL-filen växer. Bevakningen (checkWal var 2:a s) ser det medan läsaren håller på. Förut gjorde första skrivningen
  // efter läsningen hela kontrollpunkten i serverns anslutning (204 MB: 458 ms stillastående).
  const reader = new DatabaseSync(DBFILE);
  reader.exec('BEGIN'); reader.prepare('SELECT COUNT(*) FROM users').get();
  D.db.exec('UPDATE fyllnad SET b = zeroblob(4000)');
  const wal = fs.statSync(DBFILE + '-wal').size;
  assert.ok(wal > MB * 2 ** 20, `WAL ${Math.round(wal / 2 ** 20)} MB`);
  await D.checkWal(); // som bevakningen var 2:a s: läsaren håller fortfarande, så inget förs över än
  reader.exec('COMMIT'); reader.close();
  // Skrivningar direkt efter läsningen – förut gjorde den första hela kontrollpunkten i serverns anslutning
  const r = await measured(async () => { await new Promise(x => setTimeout(x, 50)); return D.checkWal(); });
  console.log(`kontrollpunkt WAL ${Math.round(wal / 2 ** 20)} MB på ${Math.round(r.ms)} ms: händelseslingan max ${Math.round(r.loopMax)} ms, hälsokontroll max ${r.healthMax} ms, ${r.writes} skrivningar, WAL nu ${Math.round(r.value / 2 ** 20)} MB`);
  assert.ok(r.loopMax < 100, `händelseslingan stod still ${Math.round(r.loopMax)} ms`);
  assert.ok(r.healthMax < 150, `hälsokontrollen tog ${r.healthMax} ms`);
  assert.equal(r.writeErr, null);
  assert.ok(r.writes >= 3);
  assert.ok(r.value < wal / 4, `WAL-filen kortades inte (${r.value} byte)`);
  assert.equal(D.db.prepare('PRAGMA wal_autocheckpoint').get().wal_autocheckpoint, 1000, 'de automatiska kontrollpunkterna är på igen');
  assert.equal(D.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM fyllnad WHERE b = zeroblob(4000)').n, ROWS);
});
