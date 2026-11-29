// Medietoken för musik får inte knuffa ut en films token. Taket (auth.js MEDIA_MAX) tar bort de äldsta medietoken per
// användare, och Expo- och Android-appen tar en ny token för varje låt (/api/music/tracks/:tid/play, scope −spårets id)
// – ett album offline en per spår vid varje anrop. Förut räknades alla medietoken mot samma tak: 300 låtar (ungefär
// 17 timmars lyssnande, eller några album offline) efter filmens start tog bort filmens token och strömmen svarade 401
// mitt i filmen. Nu har ljudet (låtar, ljudböcker, poddar) ett eget tak, så att en app i en slinga fortfarande inte kan
// fylla tabellen (högst två tak per användare). Mot servern i testprocessen, utan ffmpeg.
process.env.TZ = 'Europe/Stockholm';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-mtak-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
process.env.TMDB_API_KEY = '';
fs.mkdirSync(path.join(MEDIA, 'filer'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');

const home = http.createServer(app.handle);
await new Promise(r => home.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${home.address().port}`;
const PW = 'Testlösen-2026!';
let admin = '', film = 0, uid = 0;
// H.264 och AAC i MP4: spelas direkt (ingen omkodning, ffmpeg behövs inte)
const STREAMS = JSON.stringify([{ type: 'video', index: 0, codec: 'h264', pix: 'yuv420p', width: 640, height: 360 }, { type: 'audio', index: 1, codec: 'aac', channels: 2, default: true }]);

async function req(p, { method = 'GET', body, tok = admin, headers = {} } = {}) {
  const h = { ...headers };
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data };
}
const login = async (name) => (await req('/api/login', { method: 'POST', body: { name, password: PW, app: true }, tok: '' })).data.token;
/** Inloggningen (c.user) för en apptoken – som createSession får den från routerna */
const userOf = (tok) => auth.userFromReq({ headers: { authorization: 'Bearer ' + tok } }, null);
const direct = (t) => req(`/api/stream/${film}/direct?t=${t}`, { tok: '', headers: { range: 'bytes=0-9' } });
const mediaCount = (where = '1') => D.get(`SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND kind='media' AND ${where}`, uid).n;

before(async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin');
  uid = D.get("SELECT id FROM users WHERE name='admin'").id;
  const file = path.join(MEDIA, 'filer', 'Familjefilm (2020).mp4');
  fs.writeFileSync(file, crypto.randomBytes(100000));
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'filer')).lastInsertRowid);
  film = Number(D.run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,streams,age,added) VALUES(?,'movie','Familjefilm','familjefilm',2020,?,?,600,'mp4','h264','aac',?,0,?)`,
    lib, file, 100000, STREAMS, Math.floor(Date.now() / 1000)).lastInsertRowid);
});
after(async () => {
  home.closeAllConnections?.(); home.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

/** TV:n startar filmen: medietoken i strömlänken (som appen får från /playback) */
async function filmOnTv(tv) {
  const r = await req(`/api/items/${film}/playback`, { tok: tv });
  assert.equal(r.status, 200);
  const t = /[?&]t=([0-9a-f]{64})/.exec(r.data.url)?.[1];
  assert.ok(t, 'appen får en medietoken i strömlänken');
  assert.equal((await direct(t)).status, 206, 'förutsättning: filmens token fungerar');
  return t;
}

test('300 låttoken på telefonen efter filmens start på TV:n – filmens token gäller fortfarande', async () => {
  const tv = await login('admin'), phone = await login('admin');
  const t = await filmOnTv(tv);
  const from = userOf(phone);
  // Som /api/music/tracks/:tid/play: en token per låt, scope −spårets id
  for (let i = 1; i <= auth.MEDIA_MAX; i++) auth.createSession(uid, 'media', { from, item: -i });
  assert.equal((await direct(t)).status, 206, 'musiken på telefonen tog bort filmens token (strömmen svarar 401)');
  // Samma inloggning: TV:n spelar musik efter filmen (eller ett album offline på samma enhet)
  for (let i = 1; i <= auth.MEDIA_MAX; i++) auth.createSession(uid, 'media', { from: userOf(tv), item: -i });
  assert.equal((await direct(t)).status, 206, 'musik på samma enhet tog bort filmens token');
  // Ljudböcker och poddar (2e9+ och 3e9+) räknas som ljud
  for (let i = 1; i <= auth.MEDIA_MAX; i++) auth.createSession(uid, 'media', { from, item: (i % 2 ? 2e9 : 3e9) + i });
  assert.equal((await direct(t)).status, 206, 'poddar och ljudböcker tog bort filmens token');
});

test('taket gäller fortfarande: en app i en slinga fyller inte tabellen, varken med låtar eller filmer', async () => {
  const from = userOf(await login('admin'));
  for (let i = 0; i < 400; i++) auth.createSession(uid, 'media', { from, item: -(i % 30 + 1) });
  assert.ok(mediaCount('scope_item < 0') <= auth.MEDIA_MAX, `${mediaCount('scope_item < 0')} låttoken (tak ${auth.MEDIA_MAX})`);
  let last = '';
  const first = auth.createSession(uid, 'media', { from, item: film });
  for (let i = 0; i < 400; i++) last = auth.createSession(uid, 'media', { from, item: film });
  assert.ok(mediaCount() <= 2 * auth.MEDIA_MAX, `${mediaCount()} medietoken för samma användare (högst två tak)`);
  assert.ok(mediaCount('scope_item >= 0 AND NOT (scope_item >= 2e9 AND scope_item < 4e9)') <= auth.MEDIA_MAX, 'filmernas tak');
  assert.equal((await direct(last)).status, 206, 'den nyaste fungerar');
  assert.equal((await direct(first)).status, 401, 'den äldsta filmtoken är borttagen');
});

test('återkallelse: inloggningen tas bort – dess låt- och filmtoken försvinner, en annan enhets film fortsätter', async () => {
  const tv = await login('admin'), phone = await login('admin');
  const t = await filmOnTv(tv), p = await filmOnTv(phone);
  const from = userOf(phone);
  for (let i = 1; i <= 5; i++) auth.createSession(uid, 'media', { from, item: -i });
  const n = mediaCount(`parent=${from.sid}`);
  assert.ok(n >= 6, 'telefonens token hör till dess inloggning');
  auth.endSessions('rowid=?', [from.sid]);
  assert.equal(mediaCount(`parent=${from.sid}`), 0, 'telefonens medietoken är borta');
  assert.equal((await direct(p)).status, 401, 'telefonens film slutar gälla');
  assert.equal((await direct(t)).status, 206, 'TV:ns film påverkas inte');
});
