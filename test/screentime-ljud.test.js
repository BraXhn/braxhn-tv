// Skärmtid för musik, färdiga inspelningar och musikvideor – räknat på servern där data skickas, så att det gäller alla
// klienter utan att apparna rapporterar något (server/screentime.js listen/listenTick, http/context.js countListen och
// countStream, routes/music.js, routes/livetv.js, routes/social.js /api/screentime/ping).
// Körs i samma process (servern startas på en slumpad port); kräver inte ffmpeg.
process.env.TZ = 'Europe/Stockholm'; // som i Dockerfile – före all datumhantering
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-stl-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.SCREEN_LISTEN_TICK_MS = '100'; // låtarnas livstecken tätt, så att testet inte behöver vänta länge
fs.mkdirSync(process.env.MEDIA_ROOT, { recursive: true });
const D = await import('../server/db.js');
const screen = await import('../server/screentime.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const PARENT = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('mamma','x',0,0)").lastInsertRowid);
let n = 0;
/** Ny profil med skärmtid (barnprofil om kid) och en inloggning för appen */
function user(rules, { kid = true } = {}) {
  const uid = Number(kid ? D.run("INSERT INTO users(name,pass,is_admin,created,parent_id,max_age) VALUES(?,'x',0,0,?,7)", 'barn' + ++n, PARENT).lastInsertRowid
    : D.run("INSERT INTO users(name,pass,is_admin,created) VALUES(?,'x',0,0)", 'vuxen' + ++n).lastInsertRowid);
  screen.setRules(uid, rules);
  return { uid, tok: auth.createSession(uid, 'app') };
}
const get = (u, p, headers = {}) => fetch(B + p, { headers: { Authorization: `Bearer ${u.tok}`, ...headers } }).then(async r => { await r.arrayBuffer(); return r; });
const post = (u, p, body) => fetch(B + p, { method: 'POST', headers: { Authorization: `Bearer ${u.tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
/** Räknade sekunder idag (oavrundat) */
const secs = (uid, d = new Date()) => D.get('SELECT seconds FROM screen_usage WHERE user_id=? AND day=?', uid, screen.localDay(d))?.seconds || 0;
const usedAt = (uid, at) => secs(uid, new Date(at));

// Ett musikbibliotek med korta låtar (riktiga ljuddata behövs inte: MP3 skickas som den är)
const MUSIC = path.join(process.env.MEDIA_ROOT, 'Musik');
fs.mkdirSync(MUSIC, { recursive: true });
const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", MUSIC).lastInsertRowid);
function track(title, duration) {
  const f = path.join(MUSIC, title + '.mp3');
  fs.writeFileSync(f, Buffer.alloc(4000, 1));
  return Number(D.run(`INSERT INTO tracks(library_id,title,duration,path,size,codec,bitrate,added) VALUES(?,?,?,?,4000,'mp3',128000,0)`, LIB, title, duration, f).lastInsertRowid);
}

// ---------------- rena: låtarna räknas från servern (listen/listenTick) ----------------
test('tio minuters musik ger tio minuter skärmtid med ljudregel, och noll utan', () => {
  const t0 = new Date(2026, 9, 14, 10).getTime();
  for (const audio of [true, false]) {
    const { uid } = user({ daily: 60, audio });
    // Fyra låtar på 150 s efter varandra; appen hämtar nästa när förra är slut (ExoPlayer utan förhämtning)
    for (let i = 0; i < 4; i++) {
      assert.equal(screen.listen(uid, 'm:' + (i + 1), 150, { at: t0 + i * 150e3 + 500 }), audio);
      for (let s = 10; s < 150; s += 10) screen.listenTick(uid, t0 + i * 150e3 + s * 1000);
    }
    screen.listenTick(uid, t0 + 3600e3);
    const u = usedAt(uid, t0);
    if (audio) assert.ok(u >= 597 && u <= 600, `räknat ${u} s av 600`);
    else assert.equal(u, 0);
  }
  // Glapplös spelare: nästa låt hämtas 75 s före slutet – räknas från förra låtens slut, inte från hämtningen
  const { uid } = user({ daily: 60, audio: true });
  screen.listen(uid, 'm:1', 150, { at: t0 });
  for (let i = 1; i < 4; i++) screen.listen(uid, 'm:' + (i + 1), 150, { at: t0 + i * 150e3 - 75e3 });
  for (let s = 10; s <= 700; s += 10) screen.listenTick(uid, t0 + s * 1000);
  assert.equal(Math.round(usedAt(uid, t0)), 600);
  assert.equal(screen.listenTick(uid, t0 + 3600e3), 0, 'inga låtar kvar att räkna');
});

test('överhoppad låt: som mest LISTEN_LEAD för mycket, och det växer inte med fler hopp', () => {
  const { uid } = user({ daily: 600, audio: true });
  const t0 = new Date(2026, 9, 14, 12).getTime();
  screen.listen(uid, 'm:1', 300, { at: t0 });
  screen.listen(uid, 'm:2', 300, { at: t0 + 20e3 }); // hoppar efter 20 s
  for (let i = 3; i < 8; i++) screen.listen(uid, 'm:' + i, 300, { at: t0 + (i - 2) * 20e3 + 20e3 }); // fem hopp till
  screen.listen(uid, 'm:9', 200, { at: t0 + 140e3 }); // lyssnar på den sista till slutet (200 s), sedan tyst
  screen.listenTick(uid, t0 + 3 * 3600e3);
  const real = 140 + 200;
  const u = usedAt(uid, t0);
  assert.ok(u >= real && u <= real + screen.LISTEN_LEAD, `räknat ${u} s, lyssnat ${real} s`);
});

test('glappregeln: tiden mellan två låtar räknas inte, och samma låt igen efter ett stopp är en ny start', () => {
  const { uid } = user({ daily: 60, audio: true });
  const t0 = new Date(2026, 9, 14, 14).getTime();
  screen.listen(uid, 'm:1', 100, { at: t0 });
  screen.listenTick(uid, t0 + 110e3);
  // Nästa låt 30 s efter att förra tog slut (kortare än CAP): de 30 s räknas inte
  screen.listen(uid, 'm:2', 100, { at: t0 + 130e3 });
  screen.listenTick(uid, t0 + 260e3);
  assert.equal(Math.round(usedAt(uid, t0)), 200);
  // Samma låt igen 20 s efter slutet
  screen.listen(uid, 'm:2', 100, { at: t0 + 250e3 });
  screen.listenTick(uid, t0 + 400e3);
  assert.equal(Math.round(usedAt(uid, t0)), 300);
  // Hämtas samma låt flera gånger (Range, hopp) räknas den en gång
  screen.listen(uid, 'm:3', 100, { at: t0 + 500e3 });
  screen.listen(uid, 'm:3', 99, { at: t0 + 501e3 });
  screen.listen(uid, 'm:3', 60, { at: t0 + 540e3 }); // hopp framåt: förlänger inte
  screen.listenTick(uid, t0 + 700e3);
  assert.equal(Math.round(usedAt(uid, t0)), 400);
});

test('aldrig dubbelt: musik samtidigt med en film räknas som väggklockan', () => {
  const { uid } = user({ daily: 60, audio: true });
  const t0 = new Date(2026, 9, 14, 16).getTime();
  screen.listen(uid, 'm:1', 120, { at: t0 });
  for (let s = 0; s <= 120; s += 10) { screen.heartbeat(uid, 'i:5', s, { at: t0 + s * 1000 }); screen.listenTick(uid, t0 + s * 1000 + 1); }
  screen.listenTick(uid, t0 + 600e3);
  assert.equal(Math.round(usedAt(uid, t0)), 120);
});

test('när tiden tar slut under musiken slutar räkningen och nästa låt nekas', () => {
  const { uid } = user({ daily: 1, audio: true });
  const t0 = new Date(2026, 9, 14, 18).getTime();
  screen.listen(uid, 'm:1', 300, { at: t0 });
  assert.equal(screen.listenTick(uid, t0 + 70e3), 0, 'låten räknas inte vidare när tiden är slut');
  const s = screen.status(uid, new Date(t0 + 70e3));
  assert.equal(s.allowed, false); assert.equal(s.reason, 'limit');
  assert.ok(screen.check(uid, { audio: true, d: new Date(t0 + 70e3) }));
  screen.listenTick(uid, t0 + 600e3);
  assert.ok(usedAt(uid, t0) <= 70);
});

// ---------------- mot riktig server ----------------
test('server: en hämtad låt räknas som låtens längd för profil med ljudregel, inte utan', async () => {
  const A = track('Kort låt', 2), Bt = track('Kort låt 2', 2);
  const kid = user({ daily: 60, audio: true }), noAudio = user({ daily: 60 });
  for (const u of [kid, noAudio]) assert.equal((await get(u, `/api/music/tracks/${A}/stream`)).status, 200);
  // HEAD (webbens nåbarhetskoll) räknas inte
  assert.equal((await fetch(`${B}/api/music/tracks/${Bt}/stream`, { method: 'HEAD', headers: { Authorization: `Bearer ${kid.tok}` } })).status, 200);
  await sleep(2600);
  const u = secs(kid.uid);
  assert.ok(u >= 1.8 && u <= 2.3, `räknat ${u} s för en låt på 2 s`);
  assert.equal(secs(noAudio.uid), 0, 'utan ljudregel räknas musik inte');
  // Två låtar direkt efter varandra (förhämtning): båda räknas, efter varandra
  const kid2 = user({ daily: 60, audio: true });
  await get(kid2, `/api/music/tracks/${A}/stream`);
  await get(kid2, `/api/music/tracks/${Bt}/stream`, { range: 'bytes=0-' });
  await sleep(4600);
  const u2 = secs(kid2.uid);
  assert.ok(u2 >= 3.8 && u2 <= 4.3, `räknat ${u2} s för två låtar på 2 s`);
});

test('server: en färdig inspelning som hämtas med /stream räknas utan ping', async () => {
  const f = path.join(ROOT, 'inspelning.mp4');
  fs.writeFileSync(f, Buffer.alloc(10000, 2));
  const rid = Number(D.run(`INSERT INTO recordings(title,start,stop,status,file,size,duration,created) VALUES('Nyheterna',0,600,'done',?,10000,600,0)`, f).lastInsertRowid);
  const u = user({ daily: 60 }, { kid: false });
  assert.equal((await get(u, `/api/dvr/recordings/${rid}/stream`, { range: 'bytes=0-999' })).status, 206);
  await sleep(1200);
  assert.equal((await get(u, `/api/dvr/recordings/${rid}/stream`, { range: 'bytes=1000-1999' })).status, 206);
  const s = secs(u.uid);
  assert.ok(s >= 1 && s <= 1.6, `räknat ${s} s mellan två hämtningar 1,2 s isär`);
});

test('server: två musikvideor efter varandra är två strömmar – tiden mellan dem räknas inte', async () => {
  const u = user({ daily: 60 });
  await post(u, '/api/screentime/ping', { key: 'mv:1', position: 0 });
  await sleep(1100);
  await post(u, '/api/screentime/ping', { key: 'mv:1', position: 1.1 });
  await sleep(1100);
  await post(u, '/api/screentime/ping', { key: 'mv:2', position: 0 }); // nästa video börjar
  const s = secs(u.uid);
  assert.ok(s >= 1 && s <= 1.5, `räknat ${s} s, bara första videons 1,1 s`);
});
