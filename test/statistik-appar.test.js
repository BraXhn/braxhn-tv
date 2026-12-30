// Uppspelningar från apparna i "spelas nu" (GET /api/v1/now-playing, HemHub-widgeten) och i statistiken (plays,
// /api/playstats): appens anropsföljd i HTTP – förvärmning på titelsidan (warm=1), /playback med samma fråga, AVPlayers
// ström (egen User-Agent och kortlivad token), framsteg var 10:e sekund, paus och stopp utan pid – för iPhone/iPad,
// Apple TV, en nedladdad film (iPhone och Android anropar aldrig /playback för den), en session som servern tappat
// (omstart, lång paus, trailers först), och musik, ljudbok och podd. Kräver ffmpeg (två korta filer).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-statapp-');
const MEDIA = path.join(ROOT, 'media');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  PLAY_STOP_GRACE: '0', WEBHOOK_INTERVAL: '0', NEW_EPISODE_NOTIFY_DELAY: '0', DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
const film = (rel, mp4) => {
  const f = path.join(MEDIA, 'Film', rel); fs.mkdirSync(path.dirname(f), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=24:d=40', '-f', 'lavfi', '-i', 'sine=d=40',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-c:a', 'aac', ...(mp4 ? ['-movflags', '+faststart'] : []), f]);
};
film('Alfa (2020)/Alfa (2020).mkv');
film('Beta (2021)/Beta (2021).mp4', true);
film('Gamma (2022)/Gamma (2022).mp4', true);

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const sc = await import('../server/scanner.js');
const act = await import('../server/activity.js');
const keys = await import('../server/apikeys.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => srv.close());

const ANTON = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('Anton','x',1,0)").lastInsertRowid);
D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'Film'));
await sc.scan();
const item = (t) => D.get("SELECT * FROM items WHERE kind='movie' AND title=?", t);
const ALFA = item('Alfa'), BETA = item('Beta'), GAMMA = item('Gamma');
const KEY = keys.create({ name: 'HemHub', scopes: ['nowplaying'] }, ANTON).key;

// Appens inloggning (apptoken i Authorization) och User-Agent: URLSession skriver samma på iPhone, iPad och Apple TV
const APP_UA = 'BraXhn%20TV/179 CFNetwork/1494.0.7 Darwin/23.4.0';
const ANDROID_UA = 'BraXhnTV-Android/1.7.9 (Android 14)';
const tok = auth.createSession(ANTON, 'app');
async function req(p, { method = 'GET', body, ua = APP_UA } = {}) {
  const h = { Authorization: `Bearer ${tok}`, 'User-Agent': ua };
  if (body) h['Content-Type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const nowPlaying = async () => (await (await fetch(B + '/api/v1/now-playing', { headers: { 'x-api-key': KEY } })).json()).sessions;
const totals = async () => (await req('/api/playstats')).data.totals;
const rows = (id) => D.all('SELECT * FROM plays WHERE item_id=? ORDER BY id', id);
// Det AVPlayer skickar när den hämtar strömmen (egen User-Agent, token i adressen, ingen Authorization)
const avp = (dev) => ({ 'User-Agent': `AppleCoreMedia/1.0.0.21E236 (${dev}; U; CPU OS 17_4 like Mac OS X; sv_se)` });
async function avplayer(url, dev) {
  const u = new URL(B + url);
  if (u.pathname.endsWith('/direct')) { const r = await fetch(u, { headers: { ...avp(dev), Range: 'bytes=0-65535' } }); await r.arrayBuffer(); return r.status; }
  const master = await (await fetch(u, { headers: avp(dev) })).text();
  const index = new URL(master.split('\n').find(l => l && !l.startsWith('#')), u);
  const list = await (await fetch(index, { headers: avp(dev) })).text();
  const seg = new URL(list.split('\n').find(l => l && !l.startsWith('#')), index);
  const r = await fetch(seg, { headers: avp(dev) }); await r.arrayBuffer();
  return r.status;
}
// AppModel.capabilities + StartCore.playExtras (iPhone skickar nhls=1, Apple TV inte)
const IOS = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3,mp3,flac,alac&hdr=0&sdralt=1&dv=0&avp=1&fmp4=1&nhls=1&cinema=1';
const ATV = 'c=mp4&v=h264,hevc&a=aac,ac3,eac3,mp3,flac,alac&hdr=1&sdralt=0&dv=0&avp=1&fmp4=1&cinema=1';
const progress = (id, position, o = {}) => req(`/api/items/${id}/progress`, { method: 'POST', body: { position, duration: 40 }, ...o });

test('iPhone-appen: förvärmning räknas inte, uppspelningen syns i spelas nu och i statistiken', async () => {
  // Titelsidan öppnas: /playback?warm=1 (Start.warm) – ingen uppspelning
  const w = await req(`/api/items/${ALFA.id}/playback?${IOS}&warm=1`);
  assert.equal(w.status, 200, JSON.stringify(w.data));
  assert.deepEqual(await nowPlaying(), [], 'förvärmningen är ingen uppspelning');
  assert.equal(rows(ALFA.id).length, 0);
  // Spela: samma fråga utan warm (Player.start → StartCore.together)
  const pb = await req(`/api/items/${ALFA.id}/playback?${IOS}`);
  assert.equal(pb.status, 200, JSON.stringify(pb.data));
  assert.equal(await avplayer(pb.data.url, 'iPhone'), 200);
  let np = await nowPlaying();
  assert.equal(np.length, 1);
  assert.deepEqual([np[0].kind, np[0].title, np[0].user, np[0].device], ['movie', 'Alfa', 'Anton', 'iPhone/iPad-app']);
  // Framsteg var 10:e sekund (PlayerController.tick), paus (savePosition: samma position) och stopp utan pid (stopReporting)
  for (const p of [11, 21, 31]) assert.equal((await progress(ALFA.id, p)).status, 200);
  await progress(ALFA.id, 31);
  np = await nowPlaying();
  assert.equal(np[0].position, 31);
  assert.equal((await req(`/api/stream/${ALFA.id}/stop`, { method: 'POST' })).status, 200);
  assert.deepEqual(await nowPlaying(), [], 'stoppad');
  const r = rows(ALFA.id);
  assert.equal(r.length, 1);
  assert.equal(r[0].device, 'iPhone/iPad-app');
  assert.ok(r[0].played >= 25 && r[0].pos_end === 31, JSON.stringify(r[0]));
  const t = await totals();
  assert.equal(t.plays, 1); assert.ok(t.played >= 25);
  // Det sista framsteget kommer ofta efter stoppet (de skickas samtidigt): ingen ny uppspelning
  await progress(ALFA.id, 32);
  assert.deepEqual(await nowPlaying(), [], 'framsteg strax efter stoppet tar inte upp uppspelningen igen');
  assert.equal(rows(ALFA.id).length, 1);
});

test('Apple TV: enheten ur AVPlayers förfrågan (appens egna anrop säger inte att det är en Apple TV)', async () => {
  const pb = await req(`/api/items/${BETA.id}/playback?${ATV}`);
  assert.equal(pb.status, 200);
  assert.equal(pb.data.mode, 'direct');
  assert.equal(await avplayer(pb.data.url, 'Apple TV'), 206);
  await progress(BETA.id, 11);
  const np = (await nowPlaying()).find(s => s.title === 'Beta');
  assert.equal(np.device, 'Apple TV');
  await req(`/api/stream/${BETA.id}/stop`, { method: 'POST' });
  assert.equal(rows(BETA.id)[0].device, 'Apple TV');
  // Nästa start från Apple TV-appen börjar som iPhone/iPad-app igen tills AVPlayer hämtat strömmen
  D.run('DELETE FROM plays WHERE item_id=?', BETA.id);
});

test('servern tappade sessionen medan filmen spelade (omstart, lång paus, trailers först): framstegen tar upp den igen', async () => {
  const pb = await req(`/api/items/${BETA.id}/playback?${IOS}`);
  assert.equal(pb.status, 200);
  await progress(BETA.id, 11);
  await progress(BETA.id, 21);
  // Som efter en omstart eller 90 s utan livstecken: sessionen finns inte längre
  act.sweep(Math.floor(Date.now() / 1000) + act.IDLE_PLAYING + 30);
  assert.ok(!(await nowPlaying()).some(s => s.title === 'Beta'));
  await progress(BETA.id, 31);
  const np = (await nowPlaying()).find(s => s.title === 'Beta');
  assert.ok(np, 'syns igen i spelas nu');
  assert.deepEqual([np.position, np.device, np.mode], [31, 'iPhone/iPad-app', pb.data.mode]);
  await progress(BETA.id, 39);
  await req(`/api/stream/${BETA.id}/stop`, { method: 'POST' });
  const r = rows(BETA.id);
  assert.equal(r.length, 1, 'samma rad i historiken');
  assert.equal(r[0].pos_end, 39);
  assert.ok(r[0].played >= 25, JSON.stringify(r[0]));
});

test('nedladdad film (iPhone och Android spelar filen utan /playback): räknas när framstegen kommer', async () => {
  for (const [ua, device] of [[APP_UA, 'iPhone/iPad-app'], [ANDROID_UA, 'Android-app']]) {
    D.run('DELETE FROM plays WHERE item_id=?', GAMMA.id);
    // Android hämtar bara uppgifterna (info=1) – ingen uppspelning
    assert.equal((await req(`/api/items/${GAMMA.id}/playback?c=mp4&v=h264&a=aac&info=1`, { ua })).status, 200);
    assert.ok(!(await nowPlaying()).some(s => s.title === 'Gamma'));
    for (const p of [11, 21]) await progress(GAMMA.id, p, { ua });
    const np = (await nowPlaying()).find(s => s.title === 'Gamma');
    assert.ok(np, `${device}: syns i spelas nu`);
    assert.deepEqual([np.device, np.mode, np.position], [device, 'download', 21]);
    const r = rows(GAMMA.id);
    assert.equal(r.length, 1);
    assert.deepEqual([r[0].device, r[0].mode], [device, 'download']);
    const h = await req('/api/playstats/history?mode=download');
    assert.ok(h.data.rows.some(x => x.itemId === GAMMA.id), 'filtret Nedladdad i statistiken');
    // Inga fler framsteg (appen stängd utan stopp): sessionen slutar efter 90 s
    act.sweep(Math.floor(Date.now() / 1000) + act.IDLE_PLAYING + 30);
  }
  D.run('DELETE FROM plays WHERE item_id=?', GAMMA.id);
});

test('administratörens stopp och sparade framsteg utan nät tar inte upp uppspelningen', async () => {
  const pb = await req(`/api/items/${GAMMA.id}/playback?${IOS}`);
  assert.equal(pb.status, 200);
  await progress(GAMMA.id, 11);
  act.stopPlay(`${ANTON}-${GAMMA.id}`);
  const r = await progress(GAMMA.id, 21);
  assert.equal(r.data.stop, true, 'appen stoppar');
  assert.ok(!(await nowPlaying()).some(s => s.title === 'Gamma'));
  // Ett sparat framsteg (at) från en annan titel: inget spelas nu
  const at = Math.floor(Date.now() / 1000) - 60;
  assert.equal((await req(`/api/items/${ALFA.id}/progress`, { method: 'POST', body: { position: 5, duration: 40, at } })).status, 200);
  assert.ok(!(await nowPlaying()).some(s => s.title === 'Alfa'));
});

test('musik, ljudbok och podd från appen syns i spelas nu', async () => {
  const MLIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", path.join(ROOT, 'musik')).lastInsertRowid);
  const BLIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Böcker','audiobook',?)", path.join(ROOT, 'bocker')).lastInsertRowid);
  const AR = Number(D.run("INSERT INTO artists(library_id,name) VALUES(?, 'Kent')", MLIB).lastInsertRowid);
  const AL = Number(D.run("INSERT INTO albums(library_id,artist_id,title,added) VALUES(?,?,'Isola',0)", MLIB, AR).lastInsertRowid);
  const TR = Number(D.run("INSERT INTO tracks(library_id,album_id,artist_id,title,duration,path,added) VALUES(?,?,?,'Om du var här',240,'/m/t.flac',0)", MLIB, AL, AR).lastInsertRowid);
  const BK = Number(D.run("INSERT INTO books(library_id,key,title,author,duration,added) VALUES(?,'b1','Bröderna Lejonhjärta','Astrid Lindgren',22800,0)", BLIB).lastInsertRowid);
  D.run("INSERT INTO podcasts(id,url,title,added) VALUES(950,'https://example.com/p.xml','Podden',0)");
  D.run("INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(951,950,'e1','Avsnitt 1',3600,'https://example.com/e1.mp3',0)");
  // Music.swift played(), Listen.swift save() var 15:e sekund (PendingPositions.post)
  assert.equal((await req(`/api/music/tracks/${TR}/played`, { method: 'POST' })).status, 200);
  assert.equal((await req(`/api/audiobooks/book/${BK}/progress`, { method: 'POST', body: { position: 120, speed: 1 } })).status, 200);
  assert.equal((await req('/api/podcasts/episodes/951/progress', { method: 'POST', body: { position: 60 } })).status, 200);
  const np = await nowPlaying();
  const kind = (k) => np.find(s => s.kind === k);
  assert.deepEqual([kind('music')?.title, kind('music')?.user], ['Om du var här', 'Anton']);
  assert.deepEqual([kind('audiobook')?.title, kind('audiobook')?.position], ['Bröderna Lejonhjärta', 120]);
  assert.deepEqual([kind('podcast')?.title, kind('podcast')?.subtitle], ['Avsnitt 1', 'Podden']);
});
