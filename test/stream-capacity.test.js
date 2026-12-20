// Profilens tak för samtidiga omkodningar (stream.js ensureCapacity). Förut stoppade en ström över taket profilens äldsta
// – även en som någon spelade just då. Den stoppade spelaren startade om sin ffmpeg och stoppade nästa, och efter tre
// omstarter fick alla spelare 500 "ffmpeg misslyckades" (bot-fel 55). Nu stoppas bara lediga strömmar (ingen väntar,
// inget segment hämtat på BUSY_MS), och den nya får 503 med profilens tak. Förstarter vid /playback är begränsade per
// profil, och en förstart som ingen hämtat från tas bort med sin mapp direkt när den stoppas (bot-fel 58).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-cap-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.HEALTH = '0';
process.env.HWACCEL = 'none';
process.env.TRANSCODE_PROBE = '0';
process.env.MAX_TRANSCODES = '8';
process.env.MAX_TRANSCODES_USER = '2';
fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
const FILM = path.join(MEDIA, 'Filmer', 'Tak Film (2020).mkv');
if (hasFfmpeg) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '120',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', FILM]);

const D = await import('../server/db.js');
const sc = await import('../server/scanner.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const st = await import('../server/stream.js');
const PORT = await freePort(1);
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(PORT, '127.0.0.1', r));
const B = `http://127.0.0.1:${PORT}`;
after(() => { st.purgeIdle(-1); srv.closeAllConnections?.(); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const sessions = () => [...st._slots.sessions.values()];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- utan ffmpeg: falska sessioner ----------
const fakeProc = () => ({ killed: 0, kill() { this.killed++; }, on() {}, once() {} });
function fake(key, user, extra = {}) {
  const dir = path.join(process.env.TRANSCODE_DIR, key);
  fs.mkdirSync(dir, { recursive: true });
  const s = { key, dir, d: { mode: 'transcode', fmt: 'ts', pid: key.slice(-8) }, proc: fakeProc(), user, item: 1, waiting: 0, last: Date.now(), created: Date.now(), start: 0, ...extra };
  st._slots.sessions.set(key, s);
  return s;
}
const clear = () => { for (const k of [...st._slots.sessions.keys()]) if (k.startsWith('77')) st._slots.sessions.delete(k); };

test('taket: strömmar som används stoppas aldrig – den nya får 503 med profilens tak', () => {
  clear();
  const now = Date.now();
  const a = fake('77-1-transcode-aaaaaaaa', 77, { reqAt: now - 2000, last: now - 5000 });
  const b = fake('77-1-transcode-bbbbbbbb', 77, { waiting: 1, last: now - 4000 });
  const c = fake('77-1-transcode-cccccccc', 77, {});
  assert.equal(st._capacity.ensureCapacity(c, 77), false, 'båda andra spelas just nu');
  assert.equal(c.capFull, 'user');
  assert.ok(a.proc && b.proc, 'ingen av dem stoppades');
  // Felet säger vad det gäller
  let sent = null;
  const res = { headersSent: false, writeHead(code, h) { sent = { code, h }; }, setHeader() {}, end(b) { sent.body = String(b || ''); }, getHeader() {} };
  st._capacity.capacityFail(res, c);
  assert.equal(sent.code, 503);
  assert.match(sent.body, /Ditt konto spelar redan/);
  // En ledig ström (inget hämtat på länge, ingen väntar) får ge plats: den äldsta lediga
  a.reqAt = now - st.BUSY_MS - 1000;
  assert.equal(st._capacity.ensureCapacity(c, 77), true);
  assert.equal(a.proc, null, 'den lediga stoppades');
  assert.ok(b.proc, 'den som väntar på ett segment är kvar');
  assert.ok(a.capStopped > 0);
  assert.ok(st._slots.sessions.has(a.key), 'har levererat segment: sessionen och mappen finns kvar');
  clear();
});

test('en förstart som ingen hämtat från tas bort direkt med sin mapp när den stoppas för att ge plats', () => {
  clear();
  const a = fake('77-2-transcode-dddddddd', 77, { last: Date.now() - 9000 }); // förstartad vid /playback, aldrig hämtad
  const b = fake('77-2-transcode-eeeeeeee', 77, { reqAt: Date.now() });
  const c = fake('77-2-transcode-ffffffff', 77, {});
  assert.equal(st._capacity.ensureCapacity(c, 77), true);
  assert.equal(a.proc, null);
  assert.ok(!st._slots.sessions.has(a.key), 'sessionen är borta');
  assert.ok(!fs.existsSync(a.dir), 'mappen är borta (döps om och raderas i bakgrunden)');
  assert.ok(b.proc);
  clear();
});

test('förstarter: högst PREWARM_MAX per profil inom PREWARM_WINDOW', () => {
  st._capacity.reset();
  let ok = 0;
  for (let i = 0; i < 20; i++) if (st._capacity.prewarmAllowed(5)) ok++;
  assert.equal(ok, st.PREWARM_MAX);
  assert.equal(st._capacity.prewarmAllowed(6), true, 'en annan profil har sin egen gräns');
  assert.equal(st._capacity.prewarmAllowed(5, Date.now() + st.PREWARM_WINDOW + 1), true, 'efter fönstret går det igen');
  st._capacity.reset();
});

test('en spelare som väntar på initsegmentet (fMP4) räknas som använd – en annan ström stoppar den inte', async () => {
  clear();
  // Omkodning till HEVC (fmp4) där spelaren frågat efter initsegmentet men inget segment hämtats än (ingen reqAt)
  const film = { id: 9, title: 'Init', path: '/finns/inte.mkv', duration: 100 };
  const q = new URLSearchParams('vc=hevc&pid=12345678');
  const a = fake('77-9-transcode-fmp4-hvc1-hevc-orig--aac--0-12345678', 77, { d: { mode: 'transcode', fmt: 'fmp4', tag: 'hvc1', vc: 'hevc', q: 'orig', pid: '12345678' }, item: 9 });
  const b = fake('77-1-transcode-abababab', 77, { reqAt: Date.now() });
  const c = fake('77-1-transcode-cdcdcdcd', 77, {});
  const req = { destroyed: false, method: 'GET', headers: {}, socket: {} };
  let sent = null;
  const res = { headersSent: false, writeHead(code) { sent = { code }; }, setHeader() {}, end() {}, getHeader() {} };
  const init = st.serveInit(req, res, film, q, 77);
  await sleep(150);
  assert.equal(st._slots.sessions.get(a.key), a, 'samma session (nyckeln stämmer)');
  assert.equal(a.waiting, 1, 'initsegmentet väntas på');
  assert.equal(st._capacity.ensureCapacity(c, 77), false, 'den startande spelaren och den som spelar används');
  assert.ok(a.proc && st._slots.sessions.has(a.key) && fs.existsSync(a.dir), 'den startande sessionen och mappen är kvar');
  req.destroyed = true;
  await init;
  assert.equal(sent?.code, 504);
  assert.equal(a.waiting, 0, 'väntan räknas ner när förfrågan är klar');
  assert.ok(b.proc);
  clear();
});

// ---------- med ffmpeg: tre spelare på samma profil, taket 2 ----------
let it, tok;
const A = () => ({ authorization: 'Bearer ' + tok });
async function player(i) {
  const pb = await (await fetch(`${B}/api/items/${it.id}/playback?force=transcode&q=360`, { headers: A() })).json();
  const idx = new URL(pb.url.replace('master.m3u8', 'index.m3u8'), B);
  const pl = await (await fetch(idx, { headers: A() })).text();
  const segs = [...pl.matchAll(/#EXTINF:([\d.]+),\n(\S+)/g)].map(m => new URL(m[2], idx));
  return { i, segs, codes: [] };
}
test('tre spelare samtidigt med taket 2: två spelar utan fel, den tredje får 503 – ingen får "ffmpeg misslyckades"', { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 180000 }, async () => {
  const U = Number(D.run('INSERT INTO users(name,pass,is_admin,created) VALUES(?,?,1,0)', 'tak', await auth.hashPw('Tak-spelare-2026!')).lastInsertRowid);
  tok = auth.createSession(U, 'app');
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'Filmer')).lastInsertRowid);
  await sc.scan(LIB);
  it = D.get('SELECT * FROM items WHERE path=?', FILM);
  await st.computeKeyframes(it);
  st._capacity.reset();
  const P = await Promise.all([0, 1, 2].map(player));
  // Spelarna hämtar segment i följd, omväxlande (som tre TV-apparater som startar samtidigt)
  const bodies = [];
  for (let k = 0; k < 6; k++) {
    await Promise.all(P.map(async (p) => {
      if (p.codes.at(-1) === 503) return; // en spelare som fått 503 ger upp
      const r = await fetch(p.segs[k], { headers: A() });
      p.codes.push(r.status);
      const b = await r.text();
      if (r.status !== 200) bodies.push(b);
    }));
    await sleep(50);
  }
  const all = P.flatMap(p => p.codes);
  console.log('svar:', P.map(p => p.codes.join(',')).join(' | '));
  assert.ok(!all.includes(500), 'inget "ffmpeg misslyckades"');
  assert.ok(!bodies.some(b => /ffmpeg misslyckades/.test(b)));
  const full = P.filter(p => p.codes.length === 6 && p.codes.every(c => c === 200));
  assert.equal(full.length, 2, 'två spelare fick alla segment');
  assert.ok(P.some(p => p.codes.includes(503)), 'den tredje fick 503');
  assert.ok(bodies.every(b => /Ditt konto spelar redan/.test(b)), bodies.join(' | '));
  for (const x of sessions()) st.stopUserSessions(it.id, x.user);
});

test('samma titel om och om igen utan att något hämtas: få ffmpeg och inga kvarlämnade sessionsmappar', { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 120000 }, async () => {
  for (const x of sessions()) st.stopUserSessions(it.id, x.user);
  await sleep(300);
  st._capacity.reset();
  const dirs = () => fs.readdirSync(process.env.TRANSCODE_DIR).filter(f => !/\.gone-|^segprobe|^encprobe/.test(f) && fs.statSync(path.join(process.env.TRANSCODE_DIR, f)).isDirectory());
  const before = dirs().length;
  for (let i = 0; i < 20; i++) {
    const r = await fetch(`${B}/api/items/${it.id}/playback?force=transcode&q=360`, { headers: A() });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
  }
  const mine = sessions().filter(x => x.item === it.id);
  const running = mine.filter(x => x.proc).length;
  console.log(`20 /playback: ${mine.length} sessioner, ${running} ffmpeg, ${dirs().length - before} nya mappar`);
  assert.ok(running <= 2, `högst profilens tak igång (${running})`);
  assert.ok(mine.length <= 2 + st.PREWARM_MAX, `${mine.length} sessioner`);
  assert.ok(dirs().length - before <= 2 + st.PREWARM_MAX, 'stoppade förstarter lämnar inga mappar efter sig');
  for (const x of sessions()) st.stopUserSessions(it.id, x.user);
});
