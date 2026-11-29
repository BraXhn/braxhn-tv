// Två enheter med samma profil spelar samma titel (två barn på samma barnprofil, TV:n och telefonen). Stängs den ena
// spelaren (POST /api/stream/:id/stop) ska den andras "Pågår nu" (activity.js) och skärmtid (screentime.js) inte
// påverkas. Förut gällde stoppet profil och titel: aktiviteten avslutades och TV:ns nästa livstecken efter en stund
// utan data (full buffert) räknades inte som tittande. Nu jämförs uppspelningens pid (webbspelaren) eller enhetens
// adress (apparna, som stoppar utan pid) med de andra uppspelningar som hämtat strömmen den senaste minuten.
// Enheterna skiljs åt med X-Forwarded-For (loopback räknas som proxy). Mot servern i testprocessen, utan ffmpeg.
process.env.TZ = 'Europe/Stockholm';
process.env.PLAY_STOP_GRACE = '0'; // stoppet avslutar direkt (annars efter 5 s)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-stenhet-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
process.env.TMDB_API_KEY = '';
fs.mkdirSync(path.join(MEDIA, 'filer'), { recursive: true });
const D = await import('../server/db.js');
const app = await import('../server/app.js');
const act = await import('../server/activity.js');
const screen = await import('../server/screentime.js');

const home = http.createServer(app.handle);
await new Promise(r => home.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${home.address().port}`;
const PW = 'Testlösen-2026!';
const TV = '192.168.1.20', PHONE = '192.168.1.10';
let admin = '', kid = '', kidId = 0;
const films = [];
// H.264 och AAC i MP4: spelas direkt (ingen omkodning, ffmpeg behövs inte)
const STREAMS = JSON.stringify([{ type: 'video', index: 0, codec: 'h264', pix: 'yuv420p', width: 640, height: 360 }, { type: 'audio', index: 1, codec: 'aac', channels: 2, default: true }]);

async function req(p, { method = 'GET', body, tok = admin, ip = '', headers = {} } = {}) {
  const h = { ...headers };
  if (tok) h.authorization = 'Bearer ' + tok;
  if (ip) h['x-forwarded-for'] = ip;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data };
}
const login = async (name) => (await req('/api/login', { method: 'POST', body: { name, password: PW, app: true }, tok: '' })).data.token;

before(async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin');
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Lisa', maxAge: 7 } })).status, 200);
  kidId = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Lisa').id;
  const T = Math.floor(Date.now() / 1000);
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'filer')).lastInsertRowid);
  for (const title of ['Barnfilm', 'Andra barnfilmen', 'Tredje barnfilmen', 'Fjärde barnfilmen']) {
    const file = path.join(MEDIA, 'filer', `${title} (2020).mp4`);
    fs.writeFileSync(file, crypto.randomBytes(200000));
    films.push(Number(D.run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,width,height,streams,age,added) VALUES(?,'movie',?,?,2020,?,?,600,'mp4','h264','aac',640,360,?,0,?)`,
      lib, title, title.toLowerCase(), file, 200000, STREAMS, T).lastInsertRowid));
  }
  kid = (await req('/api/profiles/switch', { method: 'POST', body: { id: kidId } })).data.token;
  admin = await login('admin'); // profilbytet tog bort administratörens token
  assert.ok(kid);
  assert.equal((await req(`/api/screentime/${kidId}`, { method: 'PUT', body: { daily: 600 } })).status, 200);
});
after(async () => {
  home.closeAllConnections?.(); home.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

/** Enheten (adress ip) startar filmen och hämtar början av originalfilen – som en spelare. Returnerar uppspelningens pid. */
async function play(film, ip) {
  const pb = await req(`/api/items/${film}/playback`, { tok: kid, ip });
  assert.equal(pb.status, 200);
  assert.equal(pb.data.mode, 'direct', 'förutsättning: filmen spelas direkt');
  const pid = new URL(pb.data.url, B).searchParams.get('pid');
  assert.match(pid, /^[0-9a-f]{8}$/, 'direktuppspelningen har ett pid');
  assert.equal((await req(pb.data.url, { tok: pb.data.url.includes('t=') ? '' : kid, ip, headers: { range: 'bytes=0-9' } })).status, 206);
  return pid;
}
const stop = (film, ip, pid = '') => req(`/api/stream/${film}/stop${pid ? '?pid=' + pid : ''}`, { method: 'POST', tok: kid, ip });
const playing = (film) => act.listActive().some(s => s.userId === kidId && s.itemId === film);

test('webben: telefonen stänger filmen (stopp med pid) – TV:ns uppspelning finns kvar i Pågår nu', async () => {
  const f = films[0];
  const tv = await play(f, TV);
  const phone = await play(f, PHONE);
  assert.ok(playing(f), 'förutsättning: uppspelningen syns i Pågår nu');
  assert.equal((await stop(f, PHONE, phone)).status, 200);
  assert.ok(playing(f), 'TV:n spelar fortfarande – aktiviteten ska inte avslutas av telefonens stopp');
  // Sedan stänger TV:n också: nu spelar ingen, och uppspelningen avslutas
  assert.equal((await stop(f, TV, tv)).status, 200);
  assert.ok(!playing(f), 'sista enhetens stopp avslutar uppspelningen');
});

test('apparna: stopp utan pid från telefonens adress – TV:ns uppspelning (annan adress) finns kvar', async () => {
  const f = films[1];
  await play(f, TV);
  await play(f, PHONE);
  assert.equal((await stop(f, PHONE)).status, 200);
  assert.ok(playing(f), 'TV:n hämtade strömmen nyss från en annan adress');
});

test('skärmtiden: TV:ns nästa livstecken efter telefonens stopp räknas, även efter en stund utan data', async () => {
  const f = films[2], key = 'i:' + f;
  await play(f, TV);
  const phone = await play(f, PHONE);
  assert.equal((await stop(f, PHONE, phone)).status, 200);
  // TV:n har full buffert (ingen data på 16 s, längre än STOP_GAP) och rapporterar framsteg var 10:e s
  const N = Date.now();
  screen.heartbeat(kidId, key, 100, { at: N + 6000 });
  const before = screen.countedMs(kidId);
  screen.heartbeat(kidId, key, 110, { at: N + 16000 });
  const counted = (screen.countedMs(kidId) - before) / 1000;
  assert.ok(Math.abs(counted - 10) < 0.5, `TV:ns 10 s mellan rapporterna ska räknas (räknat: ${counted.toFixed(1)} s)`);
});

test('en enhet: stoppet avslutar uppspelningen och nästa start räknas som ny (som förut)', async () => {
  const f = films[3], key = 'i:' + f;
  const tv = await play(f, TV);
  assert.ok(playing(f));
  assert.equal((await stop(f, TV, tv)).status, 200);
  assert.ok(!playing(f), 'ingen annan enhet spelar – aktiviteten avslutas');
  // Ingen data sedan stoppet: livstecknet 16 s senare är en ny start och tiden däremellan räknas inte
  const N = Date.now();
  const before = screen.countedMs(kidId);
  screen.heartbeat(kidId, key, 120, { at: N + 16000 });
  assert.equal(screen.countedMs(kidId) - before, 0, 'spelaren var stängd – inget räknas');
  // Samma sak för apparna (stopp utan pid från samma adress som spelade)
  await play(f, PHONE);
  assert.equal((await stop(f, PHONE)).status, 200);
  assert.ok(!playing(f), 'apparnas stopp avslutar den egna uppspelningen');
});
