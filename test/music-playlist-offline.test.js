// Spellistor och smarta listor offline (GET /api/music/playlists/:pid/offline och /api/music/:lib/smart/:sid/offline):
// samma regler som albumets plan – rätten att ladda ner, profilens bibliotek, dolda låtar (missing_since) hoppas över,
// en kortlivad länk per låt som bara gäller den låten – och listans ordning. En smart lista fortsätter med ids= (samma
// låtar även om listan hunnit ändras). Kräver ffmpeg (riktiga ljudfiler för Range-svaret).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-spellista-offline-'));
const MEDIA = path.join(ROOT, 'media'), AWAY = path.join(ROOT, 'bortflyttat');
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: MEDIA, WATCH_FILES: '0',
  MUSIC_LOUDNESS: '0', MUSIC_SONIC: '0', MUSIC_GAPLESS: '0', SCROBBLE_INTERVAL: '0', CALENDAR_REFRESH: '0', TMDB_API_KEY: '', HEALTH: '0',
  DVR_DIR: path.join(ROOT, 'rec'), PODCAST_DIR: path.join(ROOT, 'pod') });
fs.mkdirSync(MEDIA, { recursive: true });

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const music = await import('../server/music.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const quiet = async (fn) => { const ol = console.log, ow = console.warn; console.log = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.log = ol; console.warn = ow; } };
const LAN = { 'x-forwarded-for': '192.168.1.20' };
const PW = 'Långt-lösen-123!';
const UID = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('anna',?,1,0)", await auth.hashPw(PW)).lastInsertRowid);
const S = { tok: auth.createSession(UID, 'app') };
async function req(p, { method = 'GET', body, tok = S.tok } = {}) {
  const h = { ...LAN, authorization: `Bearer ${tok}` };
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
// Två bibliotek: Musik (Artist 1 och 2, två låtar var) och Barnmusik (Artist 3, en låt)
const song = (root, a, n) => path.join(MEDIA, root, `Artist ${a}`, `Album ${a}`, `0${n} - Låt ${a}${n}.mp3`);
const SONGS = [['Musik', 1, 1], ['Musik', 1, 2], ['Musik', 2, 1], ['Musik', 2, 2], ['Barnmusik', 3, 1]];
const scan = () => quiet(async () => { for (const l of [S.lib, S.kids]) await music.scanMusic(D.get('SELECT * FROM libraries WHERE id=?', l), { warnings: [] }); });
const ids = (plan) => plan.tracks.map(x => x.id);
const tokOf = (url) => /[?&]t=([0-9a-f]+)/.exec(url)?.[1];

t('förberedelse: två bibliotek, en spellista, en profil med ett bibliotek och en utan nedladdning', async () => {
  let d = 2;
  for (const [root, a, n] of SONGS) {
    const f = song(root, a, n);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    ff('-f', 'lavfi', '-i', `sine=frequency=${300 + a * 40 + n * 7}:duration=${d++}`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '32k',
      '-metadata', `title=Låt ${a}${n}`, '-metadata', `artist=Artist ${a}`, '-metadata', `album=Album ${a}`, '-metadata', `track=${n}`, f);
  }
  S.lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Musik','music',?)", path.join(MEDIA, 'Musik')).lastInsertRowid);
  S.kids = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Barnmusik','music',?)", path.join(MEDIA, 'Barnmusik')).lastInsertRowid);
  await scan();
  S.t = {};
  for (const [root, a, n] of SONGS) S.t[`${a}${n}`] = D.get('SELECT id FROM tracks WHERE path=?', song(root, a, n)).id;
  // Listans ordning: 22, 31 (Barnmusik), 11, 21 (kommer att saknas), 22 igen
  S.pl = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Bilresan', trackIds: [S.t[22], S.t[31], S.t[11], S.t[21], S.t[22]] } })).data.id;
  assert.ok(S.pl);
  // bo: bara Musik, får ladda ner; kalle: allt, men får inte ladda ner
  const bo = await req('/api/users', { method: 'POST', body: { name: 'bo', password: PW, libraries: [S.lib], canDownload: true } });
  assert.equal(bo.status, 200, JSON.stringify(bo.data));
  S.bo = bo.data.id; S.boTok = auth.createSession(S.bo, 'app');
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'kalle', password: PW, canDownload: false } })).status, 200);
  S.kalleTok = auth.createSession(D.get("SELECT id FROM users WHERE name='kalle'").id, 'app');
  // bos egen lista med en låt från biblioteket bo inte får se (en äldre lista – POST hade hoppat över den)
  S.boPl = Number(D.run('INSERT INTO playlists(user_id,name,created) VALUES(?,?,0)', S.bo, 'Bos lista').lastInsertRowid);
  [S.t[31], S.t[12], S.t[11]].forEach((id, i) => D.run('INSERT INTO playlist_items(playlist_id,track_id,pos) VALUES(?,?,?)', S.boPl, id, i));
  // Låt 21 försvinner: raden står kvar dold (missing_since)
  fs.mkdirSync(path.join(AWAY), { recursive: true });
  fs.renameSync(song('Musik', 2, 1), path.join(AWAY, 'l21.mp3'));
  await scan();
  assert.ok(D.get('SELECT missing_since FROM tracks WHERE id=?', S.t[21]).missing_since > 0);
});

t('spellistan: listans ordning, dolda låtar borta, fälten som albumets plan och en länk per låt', async () => {
  const r = await req(`/api/music/playlists/${S.pl}/offline?a=mp3`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = r.data;
  assert.equal(p.id, S.pl); assert.equal(p.name, 'Bilresan'); assert.equal(p.title, 'Bilresan');
  assert.deepEqual(ids(p), [S.t[22], S.t[31], S.t[11], S.t[22]], 'ordningen i listan, utan den dolda låten');
  assert.equal(p.duration, p.tracks.reduce((s, x) => s + x.duration, 0));
  const x = p.tracks[0];
  for (const k of ['title', 'track', 'disc', 'duration', 'artist', 'codec', 'gain', 'peak', 'albumGain', 'albumPeak', 'gapless', 'album', 'albumId', 'cover', 'url']) assert.ok(k in x, k);
  assert.equal(x.album, 'Album 2'); assert.equal(x.title, 'Låt 22');
  assert.match(x.url, new RegExp(`^/api/music/tracks/${S.t[22]}/stream\\?a=mp3&t=[0-9a-f]+$`));
  // Länken fungerar utan inloggning, med Range
  const rr = await fetch(B + p.tracks[1].url, { headers: { ...LAN, Range: 'bytes=10-' } });
  assert.equal(rr.status, 206); await rr.body.cancel();
  // Låtens token gäller bara den låten
  const swapped = p.tracks[1].url.replace(/t=[0-9a-f]+/, 't=' + tokOf(p.tracks[2].url));
  assert.ok([401, 403].includes((await fetch(B + swapped, { headers: LAN })).status));
  // Albumets plan är oförändrad (inga nya fält)
  const al = (await req(`/api/music/albums/${p.tracks[0].albumId}/offline?a=mp3`)).data;
  assert.deepEqual(ids(al), [S.t[22]]); assert.equal('album' in al.tracks[0], false);
});

t('spellistan: profilens bibliotek, andras listor och rätten att ladda ner', async () => {
  // bo får inte se Barnmusik: låten hoppas över, resten står i listans ordning
  const b = await req(`/api/music/playlists/${S.boPl}/offline`, { tok: S.boTok });
  assert.equal(b.status, 200);
  assert.deepEqual(ids(b.data), [S.t[12], S.t[11]]);
  // Någon annans lista finns inte
  assert.equal((await req(`/api/music/playlists/${S.pl}/offline`, { tok: S.boTok })).status, 404);
  assert.equal((await req('/api/music/playlists/999999/offline')).status, 404);
  // Utan rätten att ladda ner: 403 (som albumet)
  assert.equal((await req(`/api/music/playlists/${S.pl}/offline`, { tok: S.kalleTok })).status, 403);
  assert.equal((await req(`/api/music/albums/${D.get('SELECT album_id FROM tracks WHERE id=?', S.t[11]).album_id}/offline`, { tok: S.kalleTok })).status, 403);
});

t('smart lista: listan som den ser ut nu, och ids= fortsätter med samma låtar', async () => {
  const r = await req(`/api/music/${S.lib}/smart/recent/offline?a=mp3`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.id, 'recent'); assert.ok(r.data.name);
  assert.deepEqual(ids(r.data).sort(), [S.t[11], S.t[12], S.t[22]].sort(), 'bara bibliotekets låtar som finns');
  assert.ok(r.data.tracks.every(x => /\/stream\?a=mp3&t=[0-9a-f]+$/.test(x.url)));
  // Fortsättning: de sparade låtarna i den ordningen; dolda, okända och upprepade id hoppas över
  const c = await req(`/api/music/${S.lib}/smart/recent/offline?a=mp3&ids=${[S.t[12], S.t[21], 999999, S.t[11], S.t[12]].join(',')}`);
  assert.equal(c.status, 200);
  assert.deepEqual(ids(c.data), [S.t[12], S.t[11]]);
  // bo: inte Barnmusik, varken som bibliotek eller med ids=
  assert.equal((await req(`/api/music/${S.kids}/smart/recent/offline`, { tok: S.boTok })).status, 404);
  assert.deepEqual(ids((await req(`/api/music/${S.lib}/smart/recent/offline?ids=${S.t[31]},${S.t[11]}`, { tok: S.boTok })).data), [S.t[11]]);
  // Okänd lista, och utan rätten att ladda ner
  assert.equal((await req(`/api/music/${S.lib}/smart/finnsinte/offline`)).status, 404);
  assert.equal((await req(`/api/music/${S.lib}/smart/finnsinte/offline?ids=${S.t[11]}`)).status, 404);
  assert.equal((await req(`/api/music/${S.lib}/smart/recent/offline`, { tok: S.kalleTok })).status, 403);
});
