// Omkodning efter en spelare som försvann: försprångsgränsen (15 segment, stream.js throttle) prövades bara när ett
// segment begärdes. Försvann spelaren direkt efter starten kodade ffmpeg i full fart tills städningen tog den efter
// 60 s (uppmätt: 70 s, 84 segment, 107 MB för en 1080p-film). Nu prövas gränsen också när ffmpeg rapporterar framsteg
// (varje sekund), så ffmpeg pausas inom några sekunder och stoppas som vanligt av städningen. Vanlig uppspelning
// (segment efter segment) pausas och fortsätter som förut.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-idle-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.HEALTH = '0';
process.env.HWACCEL = 'none';
process.env.TRANSCODE_PROBE = '0';
fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
const FILM = path.join(MEDIA, 'Filmer', 'Borta Film (2020).mkv');
if (hasFfmpeg) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24,noise=alls=10:allf=t', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '300',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', FILM]);

const D = await import('../server/db.js');
const sc = await import('../server/scanner.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const st = await import('../server/stream.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { st.purgeIdle(-1); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 120000 }, fn);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const sessions = () => [...st._slots.sessions.values()];
const hi = (s) => st._segs.highestFile(s);

let it, tok;
const A = () => ({ authorization: 'Bearer ' + tok });
async function playlist(q) {
  const pb = await (await fetch(`${B}/api/items/${it.id}/playback?${q}`, { headers: A() })).json();
  const idx = new URL(pb.url.replace('master.m3u8', 'index.m3u8'), B);
  const pl = await (await fetch(idx, { headers: A() })).text();
  return { pb, segs: [...pl.matchAll(/#EXTINF:([\d.]+),\n(\S+)/g)].map(m => new URL(m[2], idx)) };
}
const seg = async (u) => { const r = await fetch(u, { headers: A() }); await r.arrayBuffer(); return r.status; };
const dirMb = (s) => fs.readdirSync(s.dir).reduce((n, f) => n + fs.statSync(path.join(s.dir, f)).size, 0) / 2 ** 20;

t('förberedelse', async () => {
  const U = Number(D.run('INSERT INTO users(name,pass,is_admin,created) VALUES(?,?,1,0)', 'anna', await auth.hashPw('Borta-spelare-2026!')).lastInsertRowid);
  tok = auth.createSession(U, 'app');
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'Filmer')).lastInsertRowid);
  await sc.scan(LIB);
  it = D.get('SELECT * FROM items WHERE path=?', FILM);
  assert.ok(it?.duration > 290);
  await st.computeKeyframes(it);
});

t('spelaren försvinner efter två segment: ffmpeg pausas inom några sekunder och stoppas av städningen', async () => {
  const P = await playlist('force=transcode&q=360');
  assert.equal(P.pb.mode, 'transcode');
  assert.equal(await seg(P.segs[0]), 200);
  assert.equal(await seg(P.segs[1]), 200);
  const s = sessions().find(x => x.proc && x.d.mode === 'transcode');
  assert.ok(s, 'omkodningen pågår');
  const t0 = Date.now();
  while (!s.paused && s.proc && Date.now() - t0 < 15000) await sleep(100);
  const pausedAfter = Date.now() - t0, ahead = hi(s) - s.reqN;
  console.log(`efter sista segmentet: ${s.paused ? `pausad efter ${(pausedAfter / 1000).toFixed(1)} s` : `inte pausad efter ${(pausedAfter / 1000).toFixed(1)} s`}, ${ahead} segment före, ${dirMb(s).toFixed(1)} MB, ffmpeg ${s.proc ? 'igång' : 'klar'}`);
  assert.ok(s.proc, 'ffmpeg hann inte koda hela filmen');
  assert.ok(s.paused, 'ffmpeg pausas när spelaren inte hämtar något');
  // Pausas så snart gränsen passeras (ffmpeg rapporterar varje sekund): några segment över 15 på en snabb maskin. Hur lång tid
  // det tar beror på hur fort maskinen kodar (här ~3–6 s; förut gick den vidare till slutet av filmen eller städningen)
  assert.ok(ahead <= 15 + 8, `${ahead} segment före den senast hämtade`);
  // Står still: inga nya segment medan den är pausad
  const h0 = hi(s);
  await sleep(2000);
  assert.equal(hi(s), h0, 'inga nya segment medan ffmpeg är pausad');
  // Städningen (var 15:e s) stoppar en ffmpeg som ingen hämtat från på 60 s – även en pausad
  const proc = s.proc;
  s.last = Date.now() - 61000;
  const exited = new Promise(r => proc.once('exit', () => r(true)));
  assert.ok(await Promise.race([exited, sleep(17000).then(() => false)]), 'städningen stoppade ffmpeg');
  assert.equal(s.proc, null);
});

t('vanlig uppspelning: segment efter segment i jämn takt – ffmpeg pausas och fortsätter, inget segment uteblir', async () => {
  for (const x of sessions()) st.stopUserSessions(it.id, x.user);
  const P = await playlist('force=transcode&q=360');
  let paused = 0, resumed = 0, prev = false, s = null;
  const t0 = Date.now();
  // Spelaren fyller först bufferten (som hls.js, ~60 s), sedan ett segment i taget i ungefär uppspelningens takt
  // (förkortad: 1,2 s per 6-sekunderssegment, så att ffmpeg både hinner pausas och måste fortsätta)
  for (let i = 0; i < 32; i++) {
    assert.equal(await seg(P.segs[i]), 200, `segment ${i}`);
    s ||= sessions().find(x => x.proc && x.d.mode === 'transcode');
    if (i >= 8) {
      for (let k = 0; k < 12; k++) { await sleep(100); if (s.paused !== prev) { prev = s.paused; prev ? paused++ : resumed++; } }
    }
  }
  console.log(`32 segment på ${((Date.now() - t0) / 1000).toFixed(1)} s, pausad ${paused} gånger, fortsatte ${resumed} gånger`);
  assert.ok(paused >= 1 && resumed >= 1, 'ffmpeg pausades och fortsatte under uppspelningen');
});
