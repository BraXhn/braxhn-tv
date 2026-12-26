// Offline för spellistor (GET /api/music/playlists/:pid/offline) mot en riktig server: som albumets /offline men i
// delar (from/next), så att en lång lista inte knuffar ut sina egna medietoken (ljudets tak per användare, auth.js).
// Rätten att ladda ner krävs, listan måste vara användarens egen och låtar i bibliotek som användaren inte får se
// följer inte med. Musikfilerna är bara bytes – codec mp3 skickas som de är, så ffmpeg behövs inte.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer, PW } from './media/server.mjs';
import { tmpDir } from './helpers/tmp.js';
// Samma som PLAYLIST_OFFLINE_PAGE i server/routes/music.js
const PLAYLIST_OFFLINE_PAGE = 100;

const ROOT = tmpDir('bxtv-plofl-');
const MEDIA = path.join(ROOT, 'media'), AUDIO = path.join(ROOT, 'ljud');
for (const d of [MEDIA, AUDIO, path.join(ROOT, 'srv')]) fs.mkdirSync(d, { recursive: true });
let srv;
const S = {}, TOK = {};
const req = (p, o = {}, tok = TOK.admin) => srv.req(p, { ...o, headers: tok ? { authorization: 'Bearer ' + tok } : {}, auth: false });
const login = async (name) => (await srv.req('/api/login', { method: 'POST', body: { name, password: PW, app: true }, auth: false })).data.token;

before(async () => {
  srv = await startServer({ root: path.join(ROOT, 'srv'), media: MEDIA, env: { TMDB_API_KEY: '', MUSIC_LOUDNESS: '0', WATCH_FILES: '0' } });
  assert.equal((await srv.req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  TOK.admin = await login('admin');
  // Två musikbibliotek med mappar som inte finns (skannern rör dem inte) och spår som pekar på riktiga filer
  const db = new DatabaseSync(path.join(ROOT, 'srv', 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const now = Math.floor(Date.now() / 1000);
  const lib = (name) => Number(db.prepare("INSERT INTO libraries(name,type,path) VALUES(?,'music',?)").run(name, path.join(MEDIA, 'saknas-' + name)).lastInsertRowid);
  S.M = lib('Musik'); S.X = lib('Hemlig');
  const ar = (l, n) => Number(db.prepare('INSERT INTO artists(library_id,name,sort_name) VALUES(?,?,?)').run(l, n, n.toLowerCase()).lastInsertRowid);
  const al = (l, a, n) => Number(db.prepare('INSERT INTO albums(library_id,artist_id,title,sort_title,added) VALUES(?,?,?,?,?)').run(l, a, n, n.toLowerCase(), now).lastInsertRowid);
  const tr = (l, alb, a, n, i) => {
    const f = path.join(AUDIO, `${l}-${i}.mp3`); fs.writeFileSync(f, Buffer.alloc(2000, i % 250));
    return Number(db.prepare(`INSERT INTO tracks(library_id,album_id,artist_id,title,track_no,duration,path,size,codec,added) VALUES(?,?,?,?,?,10,?,2000,'mp3',?)`)
      .run(l, alb, a, n, i + 1, f, now).lastInsertRowid);
  };
  const a1 = ar(S.M, 'Bandet'), b1 = al(S.M, a1, 'Skivan');
  S.tracks = Array.from({ length: PLAYLIST_OFFLINE_PAGE + 5 }, (_, i) => tr(S.M, b1, a1, `Låt ${i + 1}`, i));
  const a2 = ar(S.X, 'Hemliga bandet'), b2 = al(S.X, a2, 'Hemliga skivan');
  S.secret = tr(S.X, b2, a2, 'Hemliga låten', 0);
  db.close();
  // bo: bara Musik; kalle: allt men ingen nedladdning
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'bo', password: PW, libraries: [S.M] } })).status, 200);
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'kalle', password: PW, canDownload: false } })).status, 200);
  TOK.bo = await login('bo'); TOK.kalle = await login('kalle');
  S.list = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Bilen', trackIds: S.tracks } })).data.id;
  assert.ok(S.list);
});
after(async () => { await srv?.stop(); });

test('en lång spellista kommer i delar med en token per låt', async () => {
  const p1 = (await req(`/api/music/playlists/${S.list}/offline?a=mp3,aac`)).data;
  assert.equal(p1.title, 'Bilen'); assert.equal(p1.name, 'Bilen');
  assert.equal(p1.total, S.tracks.length); assert.equal(p1.from, 0);
  assert.equal(p1.duration, S.tracks.length * 10);
  assert.equal(p1.tracks.length, PLAYLIST_OFFLINE_PAGE); assert.equal(p1.next, PLAYLIST_OFFLINE_PAGE);
  assert.deepEqual(p1.tracks.map(t => t.id), S.tracks.slice(0, PLAYLIST_OFFLINE_PAGE), 'listans ordning');
  const t0 = p1.tracks[0];
  assert.equal(t0.album, 'Skivan'); assert.ok(t0.albumId); assert.equal(t0.artist, 'Bandet'); assert.equal(t0.codec, 'mp3');
  assert.match(t0.url, new RegExp(`^/api/music/tracks/${t0.id}/stream\\?a=mp3%2Caac&t=[0-9a-f]+$`));
  const p2 = (await req(`/api/music/playlists/${S.list}/offline?a=mp3,aac&from=${p1.next}`)).data;
  assert.equal(p2.tracks.length, 5); assert.equal(p2.next, null); assert.equal(p2.from, PLAYLIST_OFFLINE_PAGE);
  assert.deepEqual(p2.tracks.map(t => t.id), S.tracks.slice(PLAYLIST_OFFLINE_PAGE));
  // Länkarna fungerar utan inloggning (token i adressen), och en låts token gäller bara den låten
  const r = await srv.req(p2.tracks[4].url, { auth: false, raw: true });
  assert.equal(r.status, 200); assert.equal(r.data.length, 2000);
  const swapped = p2.tracks[1].url.replace(/t=[0-9a-f]+/, /t=[0-9a-f]+/.exec(p2.tracks[0].url)[0]);
  assert.ok([401, 403].includes((await srv.req(swapped, { auth: false, raw: true })).status));
  // Även den första delens länkar gäller fortfarande (taket för ljudets token räcker för en del)
  assert.equal((await srv.req(p1.tracks[0].url, { auth: false, raw: true })).status, 200);
});

test('from utanför listan och konstiga tecken i a= ger ingen krasch', async () => {
  const end = (await req(`/api/music/playlists/${S.list}/offline?from=99999`)).data;
  assert.equal(end.tracks.length, 0); assert.equal(end.next, null); assert.equal(end.from, S.tracks.length);
  const neg = (await req(`/api/music/playlists/${S.list}/offline?from=-5`)).data;
  assert.equal(neg.from, 0); assert.equal(neg.tracks.length, PLAYLIST_OFFLINE_PAGE);
  assert.match((await req(`/api/music/playlists/${S.list}/offline?a=mp3%26x%3D1`)).data.tracks[0].url, /\?a=mp3x1&t=/);
  assert.match((await req(`/api/music/playlists/${S.list}/offline`)).data.tracks[0].url, /\?a=mp3%2Caac%2Cflac&t=/);
});

test('behörighet: inloggning, egen lista, rätten att ladda ner och bibliotek', async () => {
  assert.equal((await req(`/api/music/playlists/${S.list}/offline`, {}, '')).status, 401);
  // Någon annans lista finns inte
  assert.equal((await req(`/api/music/playlists/${S.list}/offline`, {}, TOK.bo)).status, 404);
  assert.equal((await req('/api/music/playlists/999999/offline')).status, 404);
  // Utan rätten att ladda ner: 403, även för en egen lista
  const k = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Kalles', trackIds: [S.tracks[0]] } }, TOK.kalle)).data.id;
  assert.ok(k);
  const r = await req(`/api/music/playlists/${k}/offline`, {}, TOK.kalle);
  assert.equal(r.status, 403); assert.equal(r.data.error, 'Ditt konto får inte ladda ner');
  // bo får inte se det hemliga biblioteket: en låt därifrån (lagd i listan innan rättigheten ändrades) följer inte med
  const b = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Bos', trackIds: [S.tracks[0], S.tracks[1]] } }, TOK.bo)).data.id;
  const db = new DatabaseSync(path.join(ROOT, 'srv', 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  db.prepare('INSERT INTO playlist_items(playlist_id,track_id,pos) VALUES(?,?,5)').run(b, S.secret);
  db.close();
  const bo = (await req(`/api/music/playlists/${b}/offline`, {}, TOK.bo)).data;
  assert.deepEqual(bo.tracks.map(t => t.id), [S.tracks[0], S.tracks[1]]);
  assert.equal(bo.total, 2);
});
