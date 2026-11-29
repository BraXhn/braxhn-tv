// Skärmtid mot en egen klient: en barnprofil ska inte kunna få obegränsad tid genom att hämta i förväg eller skicka
// falska rapporter. Mäter mot servern i testprocessen med riktiga HLS-segment (remux, kräver ffmpeg) och en musikvideo:
// - hämtar alla segment så fort det går (fyra parallella)
// - rapporterar "står still" strax före varje segment (pausregeln i screentime.js heartbeat börjar då om klockan)
// - hämtar musikvideon så fort det går
// Regeln: allt som skickas utöver hinken (SCREEN_PACE_BURST sekunder video, här kortad) kostar minst en fjärdedel
// av sin speltid i räknad skärmtid (server/pace.js). En spelare i vanlig takt märker inget och räknas som förut.
process.env.TZ = 'Europe/Stockholm';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-takt-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
process.env.HWACCEL = 'none';
process.env.SCREEN_PACE_BURST = '24'; // hinken: 24 s video i stället för 120 s, så att testet går fort
const BURST = 24, FACTOR = 4;
fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
const FILM = path.join(MEDIA, 'Filmer', 'Takt Film (2020).mkv');
// 100 s, nyckelbild varje sekund: remux ger segment på ungefär 6 s
if (hasFfmpeg) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '100',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-x264-params', 'keyint=24:min-keyint=24:scenecut=0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', FILM]);

const D = await import('../server/db.js');
const sc = await import('../server/scanner.js');
const auth = await import('../server/auth.js');
const screen = await import('../server/screentime.js');
const st = await import('../server/stream.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.closeAllConnections?.(); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 120000 }, fn);

let it = null, n = 0;
/** Ett nytt barn med skärmtid (gott om tid) och en app-inloggning */
function kid() {
  const uid = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES(?,'x',0,0)", 'barn' + (++n)).lastInsertRowid);
  screen.setRules(uid, { daily: 600 });
  return { uid, tok: auth.createSession(uid, 'app') };
}
const used = (uid) => screen.status(uid).used;
/** Spellistan för en uppspelning: segmentens adresser och längder */
async function playlist(k) {
  const H = { authorization: 'Bearer ' + k.tok };
  const pb = await (await fetch(`${B}/api/items/${it.id}/playback`, { headers: H })).json();
  assert.match(pb.url || '', /master\.m3u8/, 'filmen spelas som HLS: ' + JSON.stringify(pb).slice(0, 200));
  const master = new URL(pb.url, B);
  const mtxt = await (await fetch(master, { headers: H })).text();
  const idx = new URL(mtxt.split('\n').find(l => l && !l.startsWith('#')), master);
  const lines = (await (await fetch(idx, { headers: H })).text()).split('\n');
  const segs = [];
  for (let i = 0; i < lines.length; i++) if (lines[i].startsWith('#EXTINF:')) segs.push({ dur: parseFloat(lines[i].slice(8)), url: new URL(lines[i + 1], idx) });
  assert.ok(segs.length >= 10, `${segs.length} segment`);
  return { H, segs };
}
async function getSeg(H, s) {
  const t0 = Date.now();
  const r = await fetch(s.url, { headers: H });
  const buf = Buffer.from(await r.arrayBuffer());
  assert.equal(r.status, 200, `segment: ${r.status} ${buf.toString().slice(0, 100)}`);
  return Date.now() - t0;
}
/** Regeln: det som hämtats utöver hinken kostar minst en fjärdedel av sin speltid (lite marginal för avrundning) */
function assertCost(tt, what, media, counted, wall) {
  tt.diagnostic(`${what}: ${media.toFixed(0)} s video på ${(wall / 1000).toFixed(1)} s, räknat ${counted} s`);
  const min = (media - BURST) / FACTOR - 2;
  assert.ok(counted >= min, `${what}: ${media.toFixed(0)} s video kostade ${counted} s skärmtid – minst ${min.toFixed(0)} s väntat`);
}

before(async () => {
  if (!hasFfmpeg) return;
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'Filmer')).lastInsertRowid);
  await sc.scan(LIB);
  it = D.get('SELECT * FROM items WHERE path=?', FILM);
  assert.ok(it?.duration > 90);
  D.run('UPDATE items SET age=0 WHERE id=?', it.id);
  await st.computeKeyframes(it);
});

t('HLS: en egen klient som hämtar alla segment i förväg betalar med skärmtid', async (tt) => {
  const k = kid();
  const { H, segs } = await playlist(k);
  const t0 = Date.now();
  let i = 0;
  await Promise.all([0, 1, 2, 3].map(async () => { while (i < segs.length) await getSeg(H, segs[i++]); }));
  const media = segs.reduce((a, s) => a + s.dur, 0);
  assertCost(tt, 'fyra parallella', media, used(k.uid), Date.now() - t0);
});

t('HLS: rapporter om att positionen står still strax före varje segment får inte klockan att börja om', async (tt) => {
  const k = kid();
  const { H, segs } = await playlist(k);
  const t0 = Date.now();
  const report = (position) => fetch(`${B}/api/items/${it.id}/progress`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ position, duration: it.duration }) }).then(r => r.json());
  for (const s of segs) { await report(5); await getSeg(H, s); }
  const media = segs.reduce((a, s) => a + s.dur, 0);
  assertCost(tt, 'falska rapporter', media, used(k.uid), Date.now() - t0);
});

t('HLS: en spelare i vanlig takt väntar inte på segmenten och räknas som förut', async (tt) => {
  const k = kid();
  const { H, segs } = await playlist(k);
  const t0 = Date.now();
  // Buffert framåt (18 s, som en spelare vid start), sedan ett segment när det förra spelats – var tionde sekund en rapport
  let ahead = 0, i = 0, worst = 0, pos = 0, lastReport = 0;
  while (ahead < 18) { worst = Math.max(worst, await getSeg(H, segs[i])); ahead += segs[i++].dur; }
  const report = (position) => fetch(`${B}/api/items/${it.id}/progress`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ position, duration: it.duration }) });
  await report(0);
  while (Date.now() - t0 < 24000 && i < segs.length) {
    await sleep(500);
    pos = (Date.now() - t0) / 1000;
    if (pos - lastReport >= 10) { lastReport = pos; await report(pos); }
    if (ahead - pos < 12) { worst = Math.max(worst, await getSeg(H, segs[i])); ahead += segs[i++].dur; }
  }
  await report((Date.now() - t0) / 1000);
  const wall = (Date.now() - t0) / 1000, counted = used(k.uid);
  tt.diagnostic(`vanlig takt: ${wall.toFixed(1)} s, räknat ${counted} s, längsta väntan på ett segment ${worst} ms`);
  assert.ok(worst < 1000, `väntade ${worst} ms på ett segment`);
  assert.ok(Math.abs(counted - wall) <= 3, `räknat ${counted} s av ${wall.toFixed(1)} s`);
});

test('musikvideo: en egen klient kan inte hämta hela videon på några sekunder utan att skärmtiden går', { timeout: 30000 }, async (tt) => {
  const dir = path.join(MEDIA, 'Musik');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Artist - Låt (Official Video).mp4');
  const MB = 1048576;
  fs.writeFileSync(file, 'x'); fs.truncateSync(file, 200 * MB); // gles fil: 200 MB, 10 min
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", dir).lastInsertRowid);
  const vid = Number(D.run(`INSERT INTO music_videos(library_id,title,kind,path,size,mtime,duration,width,height,vcodec,added) VALUES(?,?,'video',?,?,0,600,1280,720,'h264',0)`,
    LIB, 'Låt', file, 200 * MB).lastInsertRowid);
  const k = kid();
  const t0 = Date.now();
  const got = await new Promise((ok, no) => {
    const r = http.get(`${B}/api/music/videos/${vid}/stream`, { headers: { authorization: 'Bearer ' + k.tok } }, (res) => {
      let bytes = 0, done = false;
      res.on('data', (d) => { bytes += d.length; });
      res.on('end', () => { done = true; ok({ status: res.statusCode, bytes, done }); });
      setTimeout(() => { if (!done) { r.destroy(); ok({ status: res.statusCode, bytes, done }); } }, 3000);
    });
    r.on('error', (e) => { if (!/aborted|socket hang up/.test(e.message)) no(e); });
  });
  assert.equal(got.status, 200);
  const media = got.bytes / (200 * MB) * 600, wall = Date.now() - t0;
  await sleep(100);
  assert.equal(got.done, false, `hela videon (200 MB, 10 min) kom på ${wall} ms`);
  assertCost(tt, 'musikvideo', media, used(k.uid), wall);
});

test('takten: hinken fylls på av räknad skärmtid, inte av klockan (hämta i omgångar med pauser hjälper inte)', async () => {
  const pace = await import('../server/pace.js');
  const k = kid();
  assert.equal(await pace.take(k.uid, 'i:77', BURST), true, 'hinken räcker till starten');
  await sleep(400); // klockan går, men inget räknas (som en paus längre än CAP mellan två omgångar)
  const t0 = Date.now();
  assert.equal(await pace.take(k.uid, 'i:77', 1, () => Date.now() - t0 < 150), false, 'hinken är tom trots pausen');
  // En sekund räknad skärmtid fyller på fyra sekunder video (väntan ovan räknades också, men för kort för en sekund video)
  const now = Date.now(), c0 = screen.countedMs(k.uid);
  assert.ok(c0 < 1000 * (1 / FACTOR + 0.5), `väntan räknad: ${c0} ms`);
  screen.heartbeat(k.uid, 'i:77', null, { at: now + 1000 });
  screen.heartbeat(k.uid, 'i:77', null, { at: now + 2000 });
  assert.ok(screen.countedMs(k.uid) - c0 >= 1000);
  const t1 = Date.now();
  assert.equal(await pace.take(k.uid, 'i:77', FACTOR), true);
  assert.ok(Date.now() - t1 < 50, 'ingen väntan');
  // Profiler utan skärmtid väntar aldrig
  const free = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('fri','x',0,0)").lastInsertRowid);
  assert.equal(await pace.take(free, 'i:77', 10000), true);
});
