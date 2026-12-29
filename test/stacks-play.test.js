// Film delad i två filer (cd1/cd2) mot en riktig server med ffmpeg: blir en film med rätt längd, strömmen spelar över
// skarven, spolning in i del 2 visar del 2, undertexterna slås ihop, nedladdning per del, versionsval per profil och
// att delar som redan låg som egna titlar slås ihop vid nästa skanning med framsteget kvar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-delar-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv, cookie = '';

const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
async function req(p, { method = 'GET', body, headers = {} } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const sc = r.headers.get('set-cookie'); if (sc && /kt=/.test(sc) && !/Max-Age=0/.test(sc)) cookie = sc.split(';')[0];
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitScan(since = 0) {
  for (let i = 0; i < 120; i++) { await sleep(1000); const r = await req('/api/scan'); if (!r.data.running && !r.data.analysis?.running && r.data.last && r.data.last >= Math.floor(since / 1000)) return; }
  throw new Error('skanning tog för lång tid');
}
const FILMER = path.join(MEDIA, 'Filmer');
const DIR = path.join(FILMER, 'Ensam.2016.SWEDISH.DVDRip-GRP');
const CD1 = path.join(DIR, 'Ensam.2016.SWEDISH.DVDRip-GRP.CD01.avi'), CD2 = path.join(DIR, 'Ensam.2016.SWEDISH.DVDRip-GRP.CD02.avi');
// Del 1 röd, del 2 blå: spolningen kan kontrolleras på bildens färg. XviD + MP3 i AVI som gamla DVD-rippar.
const part = (color, t, file, tone) => ff('-f', 'lavfi', '-i', `color=c=${color}:size=320x240:rate=25`, '-f', 'lavfi', '-i', `sine=frequency=${tone}`, '-t', String(t),
  '-c:v', 'mpeg4', '-vtag', 'XVID', '-q:v', '5', '-g', '25', '-c:a', 'libmp3lame', '-b:a', '64k', '-ar', '44100', file);
const h264 = (size, t, file) => ff('-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=24`, '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', String(t),
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48', '-c:a', 'aac', file);
const dur = (f) => parseFloat(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
// Medelfärgen i första bilden: [r, g, b]
const colorOf = (f) => [...execFileSync('ffmpeg', ['-loglevel', 'error', '-i', f, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'])];

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(DIR, { recursive: true });
  part('red', 8, CD1, 300); part('blue', 6, CD2, 600);
  fs.writeFileSync(CD1.replace(/\.avi$/, '.sv.srt'), '1\n00:00:01,000 --> 00:00:02,000\nDel ett\n');
  fs.writeFileSync(CD2.replace(/\.avi$/, '.sv.srt'), '1\n00:00:01,000 --> 00:00:02,000\nDel två\n');
  // Samma film i två versioner: hel fil och delad i två
  fs.mkdirSync(path.join(FILMER, 'Hel'), { recursive: true }); fs.mkdirSync(path.join(FILMER, 'Delad'), { recursive: true });
  h264('640x360', 14, path.join(FILMER, 'Hel', 'Tvilling (2019).mkv'));
  h264('320x240', 7, path.join(FILMER, 'Delad', 'Tvilling (2019) cd1.mkv'));
  h264('320x240', 7, path.join(FILMER, 'Delad', 'Tvilling (2019) cd2.mkv'));
  // En kort, trasig fil och hela filmen (som "Shrek 2" som visade 46 min)
  h264('320x240', 4, path.join(FILMER, 'Kort (2018).mkv'));
  h264('320x240', 14, path.join(FILMER, 'Kort (2018) - Hela.mkv'));
  // Falsk träff: två hela filmer som bara skiljer sig på en siffra i titeln
  h264('320x240', 3, path.join(FILMER, 'Rocky 2 (1979).mkv'));
  h264('320x240', 3, path.join(FILMER, 'Rocky 3 (1982).mkv'));
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TRICKPLAY: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

let lib, ensam, tvilling;
t('delarna blir en film med hela längden', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  assert.equal((await req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: FILMER } })).status, 200);
  await waitScan();
  lib = (await req('/api/libraries')).data.find(l => l.type === 'movie');
  const items = (await req(`/api/libraries/${lib.id}/items`)).data.items;
  assert.deepEqual(items.map(i => i.title).sort(), ['Ensam', 'Kort', 'Rocky 2', 'Rocky 3', 'Tvilling'], 'del 2 syns inte som en egen titel');
  ensam = (await req(`/api/items/${items.find(i => i.title === 'Ensam').id}`)).data;
  const total = dur(CD1) + dur(CD2);
  assert.ok(Math.abs(ensam.duration - total) < 0.6, `längd ${ensam.duration} ≈ ${total}`);
  assert.equal(ensam.parts, 2);
  assert.equal(ensam.versions, undefined, 'delarna är inga versioner');
  assert.equal(ensam.size, fs.statSync(CD1).size + fs.statSync(CD2).size);
  tvilling = (await req(`/api/items/${items.find(i => i.title === 'Tvilling').id}`)).data;
});

let pb;
t('strömmen spelar över skarven och spolning in i del 2 visar del 2', async () => {
  pb = (await req(`/api/items/${ensam.id}/playback`)).data;
  assert.equal(pb.mode, 'transcode');
  assert.ok(pb.reasons.some(r => /delad i flera filer/.test(r)), pb.reasons.join(', '));
  assert.equal(pb.parts, 2);
  const master = (await req(pb.url)).data.toString();
  const base = B + pb.url.split('master.m3u8')[0];
  const sub = master.split('\n').find(l => l && !l.startsWith('#'));
  const list = (await req(new URL(sub, base).pathname + '?' + sub.split('?')[1])).data.toString();
  const segs = [...list.matchAll(/#EXTINF:([\d.]+),\n(\S+)/g)];
  const sum = segs.reduce((a, m) => a + +m[1], 0);
  assert.ok(Math.abs(sum - ensam.duration) < 0.6, `spellistan ${sum} s`);
  // Alla segment i följd: hela filmen, röd först och blå sist
  const files = [];
  for (const [i, m] of segs.entries()) {
    const r = await req(new URL(m[2].split('?')[0], base).pathname + '?' + m[2].split('?')[1]);
    assert.equal(r.status, 200, `segment ${i}`);
    const f = path.join(ROOT, `s${i}.ts`); fs.writeFileSync(f, r.data); files.push(f);
  }
  const all = path.join(ROOT, 'alla.ts');
  fs.writeFileSync(all, Buffer.concat(files.map(f => fs.readFileSync(f))));
  assert.ok(Math.abs(dur(all) - ensam.duration) < 1, `strömmen är ${dur(all)} s`);
  const [r0, , b0] = colorOf(files[0]), [r1, , b1] = colorOf(files.at(-1));
  assert.ok(r0 > 150 && b0 < 80, `början röd ${[r0, b0]}`);
  assert.ok(b1 > 150 && r1 < 80, `slutet blått ${[r1, b1]}`);
  // Spolning: en ny uppspelning från 10 s (del 2 börjar vid 8 s) – segmentet där är blått och börjar rätt
  const seek = (await req(`/api/items/${ensam.id}/playback?start=10`)).data;
  const m2 = (await req(seek.url)).data.toString().split('\n').find(l => l && !l.startsWith('#'));
  const l2 = (await req(new URL(m2, base).pathname + '?' + m2.split('?')[1])).data.toString();
  const s2 = [...l2.matchAll(/#EXTINF:([\d.]+),\n(\S+)/g)];
  let at = 0, n = 0;
  for (; n < s2.length; n++) { if (at + +s2[n][1] > 10) break; at += +s2[n][1]; }
  const r = await req(new URL(s2[n][2].split('?')[0], base).pathname + '?' + s2[n][2].split('?')[1]);
  assert.equal(r.status, 200);
  const f = path.join(ROOT, 'spolad.ts'); fs.writeFileSync(f, r.data);
  const [sr, , sb] = colorOf(f);
  assert.ok(sb > 150 && sr < 80, `del 2 efter spolning ${[sr, sb]}`);
  const start = parseFloat(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', f]).toString());
  assert.ok(Math.abs(start - at) < 0.2, `segmentet börjar vid ${start} (väntat ${at})`);
});

t('undertexterna för delarna slås ihop med del 2 förskjuten', async () => {
  const sv = pb.subtitles.find(s => s.lang === 'sv');
  assert.ok(sv, JSON.stringify(pb.subtitles));
  assert.equal(pb.subtitles.filter(s => s.source === 'embedded').length, 0);
  const vtt = (await req(sv.url)).data.toString();
  assert.match(vtt, /(?:00:)?00:01\.000 --> (?:00:)?00:02\.000\nDel ett/);
  const off = dur(CD1);
  const m = vtt.match(/(\d\d):(\d\d):(\d\d\.\d{3}) --> [^\n]+\nDel två/);
  assert.ok(m, vtt);
  assert.ok(Math.abs(+m[1] * 3600 + +m[2] * 60 + +m[3] - (off + 1)) < 0.1, vtt);
});

t('nedladdning: en del i taget', async () => {
  assert.equal((await req(`/api/stream/${ensam.id}/download`)).data.length, fs.statSync(CD1).size);
  assert.equal((await req(`/api/stream/${ensam.id}/download?part=2`)).data.length, fs.statSync(CD2).size);
  assert.equal((await req(`/api/stream/${ensam.id}/download?part=3`)).status, 404);
});

t('Fortsätt titta: positionen gäller hela filmen', async () => {
  assert.equal((await req(`/api/items/${ensam.id}/progress`, { method: 'POST', body: { position: 11, duration: ensam.duration } })).status, 200);
  const it = (await req(`/api/items/${ensam.id}`)).data;
  assert.equal(it.watched, false);
});

t('hel fil och delad film är två versioner; profilens val sparas', async () => {
  assert.equal(tvilling.versions.length, 2);
  const parts = tvilling.versions.find(v => v.parts === 2), whole = tvilling.versions.find(v => !v.parts);
  assert.ok(parts && whole);
  assert.ok(parts.complete && whole.complete);
  assert.equal(whole.file, 'Tvilling (2019).mkv'); assert.equal(parts.folder, 'Delad');
  assert.ok(Math.abs(parts.duration - 14) <= 1 && Math.abs(whole.duration - 14) <= 1);
  // Lika långa: högst upplösning visas och spelas
  assert.equal(tvilling.version, whole.id);
  assert.equal((await req(`/api/items/${tvilling.id}/playback?info=1`)).data.version, whole.id);
  // Profilen väljer den delade
  assert.equal((await req(`/api/items/${tvilling.id}/version`, { method: 'PUT', body: { version: parts.id } })).status, 200);
  const it = (await req(`/api/items/${tvilling.id}`)).data;
  assert.equal(it.version, parts.id); assert.equal(it.versionPick, parts.id);
  const p = (await req(`/api/items/${tvilling.id}/playback`)).data;
  assert.equal(p.version, parts.id); assert.equal(p.mode, 'transcode'); assert.equal(p.parts, 2);
  // Okänd version nekas, null = automatiskt igen
  assert.equal((await req(`/api/items/${tvilling.id}/version`, { method: 'PUT', body: { version: ensam.id } })).status, 400);
  assert.equal((await req(`/api/items/${tvilling.id}/version`, { method: 'PUT', body: { version: null } })).status, 200);
  assert.equal((await req(`/api/items/${tvilling.id}`)).data.version, whole.id);
});

t('befintligt bibliotek: delar som var egna titlar slås ihop vid nästa skanning, framsteget följer med', async () => {
  // Som före den här versionen: del 2 en egen titel med eget framsteg, del 1 med sin egen längd
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const p2 = db.prepare('SELECT id FROM items WHERE path=?').get(CD2).id;
  const uid = db.prepare('SELECT id FROM users LIMIT 1').get().id;
  db.prepare('UPDATE items SET part=NULL, stack_of=NULL, version_of=NULL, title=? WHERE id=?').run('Ensam (del 2)', p2);
  db.prepare('UPDATE items SET part=NULL, duration=part_dur WHERE id=?').run(ensam.id);
  db.prepare('DELETE FROM progress WHERE item_id IN (?,?)').run(ensam.id, p2);
  db.prepare('INSERT INTO progress(user_id,item_id,position,duration,watched,updated) VALUES(?,?,?,?,?,?)').run(uid, p2, 3, 6, 0, Math.floor(Date.now() / 1000));
  db.close();
  const before = (await req(`/api/libraries/${lib.id}/items`)).data.items.map(i => i.title).sort();
  assert.ok(before.includes('Ensam (del 2)'));
  const t0 = Date.now();
  await req(`/api/libraries/${lib.id}/scan`, { method: 'POST' });
  await waitScan(t0);
  const items = (await req(`/api/libraries/${lib.id}/items`)).data.items;
  assert.deepEqual(items.map(i => i.title).sort(), ['Ensam', 'Kort', 'Rocky 2', 'Rocky 3', 'Tvilling']);
  const it = (await req(`/api/items/${ensam.id}`)).data;
  assert.ok(Math.abs(it.duration - ensam.duration) < 0.6);
  assert.ok(Math.abs(it.position - (dur(CD1) + 3)) < 0.6, `positionen i del 2 räknas om till hela filmen: ${it.position}`);
});

t('den hela versionen visas och spelas; framsteget räknas mot den, och den korta filens längd ändras inte', async () => {
  const items = (await req(`/api/libraries/${lib.id}/items`)).data.items;
  const kort = (await req(`/api/items/${items.find(i => i.title === 'Kort').id}`)).data;
  const hela = kort.versions.find(v => v.duration >= 13), trasig = kort.versions.find(v => v.duration < 5);
  assert.ok(hela && trasig);
  assert.equal(trasig.complete, false);
  assert.equal(kort.version, hela.id);
  assert.ok(kort.duration >= 13, `titelsidans längd ${kort.duration}`);
  const p = (await req(`/api/items/${kort.id}/playback`)).data;
  assert.equal(p.version, hela.id);
  // Klienten skickar filmens id (som webben och apparna gör) med spelarens längd
  const r = (await req(`/api/items/${kort.id}/progress`, { method: 'POST', body: { position: 6, duration: 14 } })).data;
  assert.equal(r.watched, false, '6 s av 14 är inte sedd (mot den korta filen hade det varit det)');
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  await sleep(300);
  const d = db.prepare('SELECT duration FROM items WHERE id=?').get(trasig.id).duration;
  db.close();
  assert.ok(d < 5, `den korta filens längd rättas inte med den andra versionens (${d})`);
});
