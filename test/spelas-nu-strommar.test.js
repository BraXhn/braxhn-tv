// Spelas nu för alla strömmar (server/streams.js, apikeys.js nowPlaying, admin /api/activity/streams): live-TV (flera
// profiler på samma kanal, med programmet som sänds), inspelningar (pågående och färdiga), IPTV (film, avsnitt, catch-up),
// musik från Subsonic-appar och webben/apparna (det spelaren säger går före det som hämtas i förväg), barnprofiler och
// DLNA utan profil. Mot en riktig server; live-TV och musiken görs med ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-spelasnu-'));
const MEDIA = path.join(ROOT, 'media');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  MUSIC_LOUDNESS: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
fs.mkdirSync(path.join(MEDIA, 'Musik'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const keys = await import('../server/apikeys.js');
const streams = await import('../server/streams.js');
const act = await import('../server/activity.js');
const music = await import('../server/music.js');
const live = await import('../server/livetv.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
let src, SRC;
after(() => { live.shutdown(); srv.close(); src?.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const PW = 'Spelas-nu-test-2026!';
const hash = await auth.hashPw(PW);
const ANNA = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('Anna',?,1,0)", hash).lastInsertRowid);
const BO = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('Bo',?,0,0)", hash).lastInsertRowid);
const KID = Number(D.run("INSERT INTO users(name,pass,is_admin,created,parent_id,max_age) VALUES('Lisa','x',0,0,?,7)", ANNA).lastInsertRowid);
const tok = Object.fromEntries([ANNA, BO, KID].map(id => [id, auth.createSession(id, 'app')]));
const KEY = keys.create({ name: 'Väggskärmen', scopes: ['nowplaying'] }, ANNA).key;
const UA = { chrome: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36', android: 'BraXhnTV-Android', atv: 'AppleCoreMedia/1.0.0.21J (Apple TV; U; CPU OS 17_0 like Mac OS X)' };
const get = (uid, p, ua = UA.chrome, headers = {}) => fetch(B + p, { headers: { Authorization: `Bearer ${tok[uid]}`, 'User-Agent': ua, ...headers } });
const nowPlaying = async () => {
  const r = await fetch(B + '/api/v1/now-playing', { headers: { 'x-api-key': KEY } });
  assert.equal(r.status, 200);
  const text = await r.text();
  return { text, ...JSON.parse(text) };
};
const T0 = Math.floor(Date.now() / 1000);
const xt = (t) => new Date(t * 1000).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
let CH = 0, TRACKS = {};

before(async () => {
  if (!hasFfmpeg) return;
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=600', '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25',
    '-c:a', 'aac', '-f', 'mpegts', path.join(ROOT, 'ch.ts'));
  src = http.createServer((q, r) => {
    if (q.url === '/list.m3u') r.end(`#EXTM3U\n#EXTINF:-1 tvg-id="svt1.se" tvg-chno="1",SVT1 HD\n${SRC}/ch.ts\n`);
    else if (q.url === '/guide.xml') r.end(`<?xml version="1.0"?><tv><channel id="svt1.se"><display-name>SVT1</display-name></channel>
      <programme start="${xt(T0 - 600)}" stop="${xt(T0 + 1200)}" channel="svt1.se"><title>Rapport</title><sub-title>Kväll</sub-title></programme></tv>`);
    else if (q.url === '/ch.ts') { r.writeHead(200, { 'Content-Type': 'video/mp2t' }); fs.createReadStream(path.join(ROOT, 'ch.ts')).pipe(r); }
    else { r.writeHead(404); r.end(); }
  }).listen(0, '127.0.0.1');
  await new Promise(r => src.once('listening', r));
  SRC = `http://127.0.0.1:${src.address().port}`;
  await live.addTuner({ kind: 'm3u', url: SRC + '/list.m3u', epgUrl: SRC + '/guide.xml', tuners: 2 });
  CH = live.channelList().find(c => c.name === 'SVT1 HD').id;
  // Musik: två låter à 31 s
  const dir = path.join(MEDIA, 'Musik', 'Kent', 'Isola');
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, title] of ['Om du var här', 'Saker man ser'].entries())
    ff('-f', 'lavfi', '-i', `sine=frequency=${440 + i * 100}:duration=31`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
      '-metadata', `title=${title}`, '-metadata', 'artist=Kent', '-metadata', 'album=Isola', '-metadata', `track=${i + 1}`, path.join(dir, `0${i + 1}.mp3`));
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", path.join(MEDIA, 'Musik')).lastInsertRowid);
  await music.scanMusic(D.get('SELECT * FROM libraries WHERE id=?', lib), {});
  TRACKS = { a: D.get("SELECT id FROM tracks WHERE title='Om du var här'").id, b: D.get("SELECT id FROM tracks WHERE title='Saker man ser'").id };
});

/** Spellistan för kanalen tills den har segment, sedan segmenten för profilen */
async function watchLive(uid, ua) {
  for (let i = 0; i < 60; i++) {
    const r = await get(uid, `/api/live/${CH}/live.m3u8`, ua);
    const body = await r.text();
    const segs = body.split('\n').filter(l => /^seg-\d+\.ts/.test(l));
    if (r.status === 200 && segs.length) {
      const s = await get(uid, `/api/live/${CH}/${segs[0]}`, ua);
      await s.arrayBuffer();
      assert.equal(s.status, 200);
      return;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  assert.fail('live-TV kom aldrig igång');
}

test('live-TV: två profiler på samma kanal syns var för sig, med kanal, programmet som sänds och enhet', { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 60000 }, async () => {
  await watchLive(ANNA, UA.chrome);
  await watchLive(BO, UA.atv);
  const np = await nowPlaying();
  const L = np.sessions.filter(s => s.kind === 'live');
  assert.equal(L.length, 2, JSON.stringify(np.sessions));
  const anna = L.find(s => s.user === 'Anna'), bo = L.find(s => s.user === 'Bo');
  assert.deepEqual([anna.title, anna.channel.name, anna.channel.number, anna.program.title, anna.program.subtitle, anna.live, anna.device],
    ['Rapport', 'SVT1 HD', '1', 'Rapport', 'Kväll', true, 'Chrome']);
  assert.equal(anna.subtitle, 'Kväll · SVT1 HD');
  assert.equal(anna.duration, 1800);
  assert.ok(anna.position >= 600 && anna.position < 700, `hur långt programmet kommit: ${anna.position}`);
  assert.equal(bo.device, 'Apple TV', 'AirPlay/AVPlayer på Apple TV');
  assert.equal(anna.paused, false);
  assert.ok(!np.text.includes('127.0.0.1'), 'ingen adress via nyckeln');
  // Inga segment på en halv minut: pausad; efter en minut: borta
  const at = Math.floor(Date.now() / 1000);
  assert.ok(streams.list({ kinds: ['live'] }, at + 30).every(r => r.paused));
  assert.equal(streams.list({ kinds: ['live'] }, at + 120).length, 0);
});

test('inspelningar: titta medan den spelas in och en färdig inspelning – två profiler', { skip: !hasFfmpeg && 'ffmpeg saknas' }, async () => {
  const at = Math.floor(Date.now() / 1000);
  const rec = (o) => Number(D.run(`INSERT INTO recordings(channel_id,channel_name,title,subtitle,season,episode,start,stop,status,file,duration,created_by,created)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, CH, 'SVT1 HD', o.title, o.subtitle ?? null, o.season ?? null, o.episode ?? null, o.start, o.stop, o.status, o.file ?? null, o.duration ?? null, ANNA, at).lastInsertRowid);
  const done = path.join(ROOT, 'rec-done.ts');
  fs.copyFileSync(path.join(ROOT, 'ch.ts'), done);
  const LIVE = rec({ title: 'Bron', subtitle: 'Del 1', season: 1, episode: 1, start: at - 300, stop: at + 3300, status: 'recording' });
  const DONE = rec({ title: 'Sportnytt', start: at - 7200, stop: at - 6600, status: 'done', file: done, duration: 40 });
  await (await get(BO, `/api/dvr/recordings/${LIVE}/seg-00001.ts`, UA.android)).arrayBuffer();
  const r = await get(ANNA, `/api/dvr/recordings/${DONE}/stream`, UA.chrome, { Range: 'bytes=0-1000' });
  assert.equal(r.status, 206); await r.arrayBuffer();
  // Webben skickar positionen (skärmtidens ping) – den syns i Spelas nu
  assert.equal((await fetch(B + '/api/screentime/ping', { method: 'POST', headers: { Authorization: `Bearer ${tok[ANNA]}`, 'User-Agent': UA.chrome, 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: 'r:' + DONE, position: 12 }) })).status, 200);
  const S = (await nowPlaying()).sessions.filter(s => s.kind === 'recording');
  const bron = S.find(s => s.title === 'Bron'), sport = S.find(s => s.title === 'Sportnytt');
  assert.deepEqual([bron.user, bron.live, bron.subtitle, bron.channel.name, bron.duration, bron.device, bron.season, bron.episode], ['Bo', true, 'S01E01 · Del 1 · SVT1 HD', 'SVT1 HD', 3600, 'Android-app', 1, 1]);
  assert.deepEqual([sport.user, sport.live, sport.duration, sport.position], ['Anna', false, 40, 12]);
});

test('IPTV: film, avsnitt och catch-up för tre profiler samtidigt (även en barnprofil), position och paus från framstegen', () => {
  const tuner = Number(D.run("INSERT INTO tuners(kind,name,url) VALUES('m3u','Xtream','http://iptv.example/x')").lastInsertRowid);
  const MOV = Number(D.run("INSERT INTO iptv_vod(tuner_id,kind,ext_id,name,year,duration) VALUES(?,'movie','1','Matrix',1999,8160)", tuner).lastInsertRowid);
  const SER = Number(D.run("INSERT INTO iptv_vod(tuner_id,kind,ext_id,name,year) VALUES(?,'series','2','Bonusfamiljen',2017)", tuner).lastInsertRowid);
  const EP = Number(D.run("INSERT INTO iptv_episodes(vod_id,ext_id,season,episode,title,duration) VALUES(?,'9',2,3,'Julafton',2700)", SER).lastInsertRowid);
  const ch = Number(D.run("INSERT INTO channels(tuner_id,number,name,stream_url) VALUES(?,'5','Kanal 5','http://iptv.example/5')", tuner).lastInsertRowid);
  const at = Math.floor(Date.now() / 1000);
  const PROG = Number(D.run("INSERT INTO programs(channel_id,start,stop,title) VALUES(?,?,?,'Bolibompa')", ch, at - 7200, at - 5400).lastInsertRowid);
  const req = (ua, ip = '192.168.1.30') => ({ method: 'GET', headers: { 'user-agent': ua }, socket: { remoteAddress: ip } });
  const user = (id) => ({ id, name: D.get('SELECT name FROM users WHERE id=?', id).name });
  // Som routes/iptv.js: segment (catch-up, HLS), filen (film) och framstegen (POST /api/iptv/progress)
  streams.note({ user: user(KID), kind: 'iptv', ref: `catchup:${PROG}`, req: req(UA.android, '192.168.1.31') }, at);
  streams.report({ user: user(ANNA), kind: 'iptv', ref: `movie:${MOV}`, req: req(UA.chrome) }, 100, at - 10);
  streams.report({ user: user(ANNA), kind: 'iptv', ref: `movie:${MOV}`, req: req(UA.chrome) }, 100, at); // står still: pausad
  streams.report({ user: user(BO), kind: 'iptv', ref: `episode:${EP}`, req: req(UA.atv, '192.168.1.32') }, 600, at);
  const S = keys.nowPlaying(at).filter(s => s.kind === 'iptv');
  const by = (u) => S.find(s => s.user === u);
  assert.deepEqual([by('Anna').iptvKind, by('Anna').title, by('Anna').year, by('Anna').position, by('Anna').duration, by('Anna').paused], ['movie', 'Matrix', 1999, 100, 8160, true]);
  assert.deepEqual([by('Bo').iptvKind, by('Bo').title, by('Bo').subtitle, by('Bo').season, by('Bo').episode, by('Bo').position, by('Bo').paused, by('Bo').device],
    ['episode', 'Bonusfamiljen', 'S02E03 · Julafton', 2, 3, 600, false, 'Apple TV']);
  assert.deepEqual([by('Lisa').iptvKind, by('Lisa').title, by('Lisa').channel.name, by('Lisa').program.title, by('Lisa').duration], ['catchup', 'Bolibompa', 'Kanal 5', 'Bolibompa', 1800]);
  // Spelaren stängs (POST /api/iptv/play/:sid/stop): borta direkt
  streams.stop(KID, 'iptv', `catchup:${PROG}`);
  assert.ok(!keys.nowPlaying(at).some(s => s.user === 'Lisa' && s.kind === 'iptv'));
});

test('musik: Subsonic-appar, barnprofilen och webben samtidigt – det spelaren säger går före det som hämtas i förväg', { skip: !hasFfmpeg && 'ffmpeg saknas' }, async () => {
  // Bo i en Subsonic-app som inte säger något förrän låten spelats: hämtningen räcker
  const pw = await (await fetch(B + '/api/me/subsonic', { method: 'POST', headers: { Authorization: `Bearer ${tok[BO]}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) })).json();
  assert.ok(pw.password, JSON.stringify(pw));
  const sub = (m, q) => fetch(`${B}/rest/${m}?${new URLSearchParams({ u: 'Bo', p: pw.password, c: 'Symfonium', f: 'json', ...q })}`);
  const st = await sub('stream', { id: `tr-${TRACKS.a}`, format: 'raw' });
  assert.equal(st.status, 200); await st.arrayBuffer();
  // Lisa (barnprofil) i webbspelaren via strömmen
  const k = await get(KID, `/api/music/tracks/${TRACKS.b}/stream`, UA.chrome);
  assert.equal(k.status, 200); await k.arrayBuffer();
  // Anna: webben säger att låt A startar, och hämtar låt B i förväg
  assert.equal((await fetch(`${B}/api/music/tracks/${TRACKS.a}/played`, { method: 'POST', headers: { Authorization: `Bearer ${tok[ANNA]}` } })).status, 200);
  await new Promise(r => setTimeout(r, 300)); // track_plays skrivs med later()
  await (await get(ANNA, `/api/music/tracks/${TRACKS.b}/stream`, UA.chrome)).arrayBuffer();
  let M = (await nowPlaying()).sessions.filter(s => s.kind === 'music');
  const by = (u) => M.filter(s => s.user === u);
  assert.equal(by('Bo').length, 1); assert.equal(by('Bo')[0].title, 'Om du var här'); assert.equal(by('Bo')[0].device, 'Symfonium (Subsonic)');
  assert.equal(by('Bo')[0].subtitle, 'Kent · Isola'); assert.equal(by('Bo')[0].duration, 31);
  assert.equal(by('Lisa').length, 1); assert.equal(by('Lisa')[0].title, 'Saker man ser');
  assert.equal(by('Anna').length, 1); assert.equal(by('Anna')[0].title, 'Om du var här', 'låten webben sa att den spelar, inte den som hämtades i förväg');
  // Subsonic "spelas nu" (scrobble submission=false) byter låt för Bo direkt
  assert.equal((await sub('scrobble', { id: `tr-${TRACKS.b}`, submission: 'false' })).status, 200);
  M = (await nowPlaying()).sessions.filter(s => s.kind === 'music');
  assert.deepEqual(M.filter(s => s.user === 'Bo').map(s => [s.title, s.device]), [['Saker man ser', 'Symfonium (Subsonic)']]);
  // Låten tar slut: borta
  assert.ok(!keys.nowPlaying(Math.floor(Date.now() / 1000) + 120).some(s => s.kind === 'music'));
});

test('DLNA utan profil och admin "Spelas nu": guest, adressen bara för administratören, filmerna har kvar stoppknappen', { skip: !hasFfmpeg && 'ffmpeg saknas' }, async () => {
  D.setSetting('dlna_enabled', '1');
  const r = await fetch(`${B}/dlna/track/${TRACKS.a}.mp3`, { headers: { 'User-Agent': 'SEC_HHP_[TV] Samsung/1.0 DLNADOC/1.50' } });
  assert.equal(r.status, 200, await r.clone().text()); await r.arrayBuffer();
  const np = await nowPlaying();
  const g = np.sessions.find(s => s.guest === 'dlna');
  assert.deepEqual([g?.kind, g?.user, g?.title, g?.device], ['music', null, 'Om du var här', 'DLNA-spelare']);
  // Film i en vanlig uppspelningssession: i /api/activity (stoppknappen), inte i /api/activity/streams
  const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", MEDIA).lastInsertRowid);
  const FILM = Number(D.run("INSERT INTO items(library_id,kind,title,path,added,duration) VALUES(?,'movie','Testfilmen','/m/a.mkv',0,6000)", LIB).lastInsertRowid);
  act.startPlay({ user: { id: BO, name: 'Bo' }, item: { id: FILM }, mode: 'direct', ua: UA.android, ip: '192.168.1.40' });
  const A = await (await get(ANNA, '/api/activity')).json();
  const O = await (await get(ANNA, '/api/activity/streams')).json();
  assert.ok(A.some(a => a.title === 'Testfilmen'));
  assert.ok(!O.some(a => a.title === 'Testfilmen'), 'filmen visas bara en gång');
  assert.ok(O.some(a => a.guest === 'dlna' && a.ip === '127.0.0.1'), 'administratören ser adressen');
  assert.equal((await get(BO, '/api/activity/streams')).status, 403, 'bara administratörer');
  assert.ok((await nowPlaying()).sessions.some(s => s.kind === 'movie' && s.user === 'Bo' && s.channel === null && s.guest === null), 'samma fält på alla rader');
});
