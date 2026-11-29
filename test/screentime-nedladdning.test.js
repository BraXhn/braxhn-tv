// Skärmtid och nedladdning: originalfilen (/api/stream/:id/download) kan spelas i vilken spelare som helst och
// servern kan inte räkna tiden. Profiler med skärmtid får därför inte ladda ner den – Spara offline
// (/api/stream/:id/offline-file) fungerar som förut, eftersom apparna och webben lämnar in tiden i efterhand
// (POST /api/screentime/offline). Körs i samma process; kräver inte ffmpeg.
process.env.TZ = 'Europe/Stockholm';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-stdl-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
const FILE = path.join(ROOT, 'media', 'Filmen (2020).webm');
fs.writeFileSync(FILE, Buffer.alloc(64 * 1024, 7));
const D = await import('../server/db.js');
const screen = await import('../server/screentime.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const scr = await import('../web/js/offlinescreen.js'); // webbens räkning (Nedladdat)
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.closeAllConnections?.(); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(ROOT, 'media')).lastInsertRowid);
const FILM = Number(D.run("INSERT INTO items(library_id,kind,title,year,path,added,duration,age) VALUES(?,'movie','Filmen',2020,?,0,600,7)", LIB, FILE).lastInsertRowid);
const PARENT = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('pappa','x',0,0)").lastInsertRowid);
let n = 0;
function profile(rules) {
  const uid = Number(D.run(`INSERT INTO users(name,pass,is_admin,created,parent_id,max_age) VALUES('barn${++n}','x',0,0,?,15)`, PARENT).lastInsertRowid);
  if (rules) screen.setRules(uid, rules);
  return { uid, tok: auth.createSession(uid, 'app') };
}
const get = (p, k) => fetch(B + p, { headers: { authorization: 'Bearer ' + k.tok } });

test('profil med skärmtid: originalfilen går inte att ladda ner, och felet säger vad man ska göra', async () => {
  const k = profile({ daily: 600 });
  const r = await get(`/api/stream/${FILM}/download`, k);
  assert.equal(r.status, 403);
  const body = await r.json();
  assert.match(body.error, /skärmtid/i);
  assert.match(body.error, /Spara offline/);
  assert.equal(r.headers.get('content-disposition'), null, 'ingen fil skickas');
});

test('profil med skärmtid: Spara offline (offline-file) fungerar som förut – tiden lämnas in i efterhand', async () => {
  const k = profile({ daily: 600 });
  const st = await (await get(`/api/items/${FILM}/offline?q=src`, k)).json();
  assert.equal(st.status, 'ready');
  const r = await fetch(B + st.url);
  assert.equal(r.status, 200);
  assert.equal((await r.arrayBuffer()).byteLength, 64 * 1024);
  // Och tiden som spelats utan nät tas emot
  const at = Math.floor(Date.now() / 1000) - 400;
  const res = await fetch(B + '/api/screentime/offline', { method: 'POST', headers: { authorization: 'Bearer ' + k.tok, 'content-type': 'application/json' },
    body: JSON.stringify({ device: 'webb-test', entries: [{ id: 'p1', at, seconds: 300 }] }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).added, 300);
});

test('profil med skärmtid som är slut: offline-filen nekas inte (den räknas när den spelas)', async () => {
  const k = profile({ daily: 1 });
  screen.addOffline(k.uid, [{ id: 'x', at: Math.floor(Date.now() / 1000) - 200, seconds: 120 }], { device: 'd' });
  assert.equal(screen.status(k.uid).allowed, false);
  const st = await (await get(`/api/items/${FILM}/offline?q=src`, k)).json();
  assert.equal((await fetch(B + st.url)).status, 200);
  assert.equal((await get(`/api/stream/${FILM}/download`, k)).status, 403);
});

test('profil utan skärmtid: originalfilen laddas ner som förut', async () => {
  const k = profile(null);
  const r = await get(`/api/stream/${FILM}/download`, k);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') || '', /attachment/);
  assert.equal((await r.arrayBuffer()).byteLength, 64 * 1024);
});

test('/api/status: user.canDownloadFile säger om originalfilen får laddas ner (webben döljer knappen)', async () => {
  const a = profile({ daily: 600 }), b = profile(null);
  const ma = (await (await get('/api/status', a)).json()).user, mb = (await (await get('/api/status', b)).json()).user;
  assert.equal(ma.canDownload, true, 'offline i apparna är fortfarande tillåtet');
  assert.equal(ma.canDownloadFile, false);
  assert.equal(mb.canDownloadFile, true);
});

test('POST /api/screentime/offline med profile (webben): en annan profil i inloggningen ger 409 och räknas inte', async () => {
  const a = profile({ daily: 600 }), b = profile({ daily: 600 });
  const at = Math.floor(Date.now() / 1000) - 400;
  const post = (k, body) => fetch(B + '/api/screentime/offline', { method: 'POST', headers: { authorization: 'Bearer ' + k.tok, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await post(a, { profile: b.uid, device: 'web-x', entries: [{ id: 'q', at, seconds: 200 }] });
  assert.equal(r.status, 409);
  assert.equal(screen.status(a.uid).used, 0);
  assert.equal(screen.status(b.uid).used, 0);
  assert.equal((await post(a, { profile: a.uid, device: 'web-x', entries: [{ id: 'q', at, seconds: 200 }] })).status, 200);
  assert.equal(screen.status(a.uid).used, 200);
});

// webbens räkning (web/js/offlinescreen.js), samma regler som apparna
test('webben: spelad tid växer i samma post, ny post efter paus och efter en timme, högst 45 s per gång', () => {
  const t0 = Date.UTC(2026, 10, 29, 17, 0, 0);
  let l = scr.addTime([], t0 + 10e3, 10);
  l = scr.addTime(l, t0 + 20e3, 10);
  assert.equal(l.length, 1); assert.equal(l[0].seconds, 20); assert.equal(l[0].at, t0 / 1000);
  l = scr.addTime(l, t0 + 120e3, 300); // paus på 80 s, och mer än 45 s räknas inte på en gång
  assert.equal(l.length, 2); assert.equal(l[1].seconds, 45);
  l = scr.addTime(l, t0 + 125e3, 5, true); // ljud är en egen post
  assert.equal(l.length, 3); assert.equal(l[2].audio, true);
  // En timme i sträck: ny post
  let h = [];
  for (let s = 10; s <= 3700; s += 10) h = scr.addTime(h, t0 + s * 1000, 10);
  assert.equal(h.length, 2); assert.equal(h[0].seconds, 3600); assert.equal(h.reduce((a, p) => a + p.seconds, 0), 3700);
  // Skräp och noll
  assert.deepEqual(scr.addTime(null, t0, 0), null);
  assert.equal(scr.readPlays([null, { id: 1 }, { id: 'x', at: 1, seconds: -1 }]).length, 0);
});

test('webben: kroppen och svaret – det servern listar tas bort, en post som vuxit sedan dess finns kvar', () => {
  const t0 = Date.UTC(2026, 2, 29, 0, 30, 0); // sommartidsnatten
  let l = scr.addTime([], t0 + 30e3, 30);
  l = scr.addTime(l, t0 + 200e3, 20);
  const body = scr.requestBody(l, 'web-abc123');
  assert.equal(body.device, 'web-abc123'); assert.equal(body.entries.length, 2);
  assert.deepEqual(Object.keys(body.entries[0]).sort(), ['at', 'audio', 'id', 'seconds']);
  l = scr.addTime(l, t0 + 210e3, 10); // den andra posten spelar vidare medan svaret är på väg
  l = scr.ack(l, body.entries, [body.entries[0].id, body.entries[1].id]);
  assert.equal(l.length, 1); assert.equal(l[0].seconds, 30); assert.equal(l[0].sent, 20);
  assert.equal(scr.requestBody([], 'x'), null);
  // Högst 200 per anrop
  const many = Array.from({ length: 250 }, (_, i) => ({ id: 'p' + i, at: 1000 + i * 100, seconds: 10, audio: false }));
  assert.equal(scr.requestBody(many, 'x').entries.length, 200);
});
