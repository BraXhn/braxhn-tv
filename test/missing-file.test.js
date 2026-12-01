// Filmer och avsnitt vars fil saknas: titelsidan ska visas och uppspelningen ge ett begripligt fel, aldrig 500.
// Två fall: raden har ingen sökväg alls (path NULL), eller filen är borttagen från disken men raden finns kvar (t.ex.
// när skanningen inte tar bort något för att disken ser ut att saknas, eller innan nästa skanning).
// Titlarna läggs direkt i databasen (biblioteksmapparna finns inte, så skanningen rör dem inte). Kräver ffmpeg som övriga servertester.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-saknas-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
const GONE = 'Filen finns inte längre – flytta tillbaka den, eller kör en ny skanning av biblioteket om den har flyttats eller bytt namn';
const FOLDER = 'Mappen med filen går inte att nå just nu – kontrollera att disken är ansluten och försök igen';
let srv, token = '';
const S = {};

async function req(p, { method = 'GET', body, tok = token } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', BOOK_METADATA: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

t('förberedelse: konto och titlar utan fil i databasen', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  token = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, tok: '' })).data.token;
  assert.ok(token);
  for (let i = 0; i < 60; i++) { if ((await req('/api/scan')).data.last) break; await sleep(250); }
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const lib = (name, type) => Number(db.prepare('INSERT INTO libraries(name,type,path) VALUES(?,?,?)').run(name, type, path.join(MEDIA, 'saknas-' + type)).lastInsertRowid);
  const movies = lib('Filmer', 'movie'), shows = lib('Serier', 'show');
  const ins = db.prepare(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,year,season,episode,path,size,duration,container,vcodec,acodec,width,height,streams,added)
    VALUES(?,?,?,?,?,2020,?,?,?,?,3600,?,?,?,?,?,?,1000)`);
  const streams = JSON.stringify([{ index: 0, type: 'video', codec: 'h264' }, { index: 1, type: 'audio', codec: 'aac', lang: 'swe', channels: 2 }]);
  const item = (l, kind, title, file, { parent = null, season = null, episode = null } = {}) => Number(ins.run(l, kind, parent, title, title.toLowerCase(),
    season, episode, file, file ? 1e9 : null, file ? 'mp4' : null, file ? 'h264' : null, file ? 'aac' : null, file ? 1920 : null, file ? 1080 : null, file ? streams : null).lastInsertRowid);
  // Filmbibliotekets mapp finns (filen är borttagen), seriebibliotekets mapp saknas (disken är inte ansluten)
  fs.mkdirSync(path.join(MEDIA, 'saknas-movie'), { recursive: true });
  S.noPath = item(movies, 'movie', 'Film utan sökväg', null);
  S.deleted = item(movies, 'movie', 'Borttagen film', path.join(MEDIA, 'saknas-movie', 'Borttagen film (2020).mp4'));
  S.show = item(shows, 'show', 'Serie', null);
  S.ep1 = item(shows, 'episode', 'Avsnitt 1', null, { parent: S.show, season: 1, episode: 1 });
  S.ep2 = item(shows, 'episode', 'Avsnitt 2', path.join(MEDIA, 'saknas-show', 'Serie', 'S01E02.mkv'), { parent: S.show, season: 1, episode: 2 });
  db.close();
});

t('titelsidan visas för film och avsnitt utan fil (inte 500)', async () => {
  for (const id of [S.noPath, S.deleted, S.ep1, S.ep2]) {
    const r = await req(`/api/items/${id}`);
    assert.equal(r.status, 200, `titel ${id}: ${JSON.stringify(r.data)}`);
    assert.ok(r.data.title);
  }
  assert.equal((await req(`/api/items/${S.noPath}`)).data.file, null);
  assert.equal((await req(`/api/items/${S.deleted}`)).data.file, 'Borttagen film (2020).mp4');
  const ep = (await req(`/api/items/${S.ep1}`)).data;
  assert.equal(ep.nextId, S.ep2);
  const show = await req(`/api/items/${S.show}`);
  assert.equal(show.status, 200);
  assert.equal(show.data.children.length, 2);
});

t('uppspelning av titel utan fil ger ett tydligt fel på svenska', async () => {
  for (const [id, msg] of [[S.noPath, GONE], [S.deleted, GONE], [S.ep1, GONE], [S.ep2, FOLDER]]) {
    for (const q of ['', '?info=1', '?warm=1']) {
      const r = await req(`/api/items/${id}/playback${q}`);
      assert.equal(r.status, 404, `playback${q} ${id}: ${r.status} ${JSON.stringify(r.data)}`);
      assert.equal(r.data.error, msg);
    }
  }
});

t('strömmar, nedladdning, offline och väckning ger 404 eller ok, inte 500', async () => {
  for (const id of [S.noPath, S.deleted, S.ep1, S.ep2]) {
    for (const p of [`/api/stream/${id}/direct`, `/api/stream/${id}/download`, `/api/stream/${id}/hls/master.m3u8`,
      `/api/stream/${id}/hls/index.m3u8`, `/api/stream/${id}/hls/seg-0.ts`, `/api/stream/${id}/subs/0`,
      `/api/stream/${id}/offline-file`, `/api/items/${id}/offline`]) {
      const r = await req(p);
      assert.ok(r.status < 500, `${p}: ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    }
    const off = await req(`/api/items/${id}/offline`, { method: 'POST', body: { q: '720' } });
    assert.ok(off.status < 500, `POST offline ${id}: ${off.status} ${JSON.stringify(off.data)}`);
    const w = await req(`/api/items/${id}/wake`, { method: 'POST' });
    assert.equal(w.status, 200, `wake ${id}: ${JSON.stringify(w.data)}`);
  }
  const w = await req(`/api/items/${S.show}/wake`, { method: 'POST' });
  assert.equal(w.status, 200);
});

t('servern lever kvar efteråt', async () => {
  assert.equal((await req('/api/health')).status, 200);
});
