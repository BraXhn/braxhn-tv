// Nästa avsnitt på /api/items/:id: nextId/nextEpisode/prevId hoppar över avsnitt som profilen inte får se (egen
// åldersgräns, annat bibliotek), och seriesidans Spela (next) väljer samma avsnitt som Fortsätt titta på startsidan –
// specialavsnitt (säsong 0) bara när serien saknar vanliga säsonger. Titlarna läggs direkt i databasen (filerna finns
// inte). Kräver ffmpeg som övriga servertester.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-next-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv, admin = '', kid = '';
const S = {};
const NOW = Math.floor(Date.now() / 1000);

async function req(p, { method = 'GET', body, tok = admin } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const login = async (name, password) => (await req('/api/login', { method: 'POST', body: { name, password, app: true }, tok: '' })).data.token;
const seen = (id) => req(`/api/items/${id}/progress`, { method: 'POST', body: { position: 600, duration: 600 } });

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', SCAN_INTERVAL: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

t('förberedelse: serie med avsnitt som har egen åldersgräns, specialavsnitt, barnprofil', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin', PW); assert.ok(admin);
  for (let i = 0; i < 60; i++) { if ((await req('/api/scan')).data.last) break; await sleep(250); }
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  S.lib = Number(db.prepare('INSERT INTO libraries(name,type,path) VALUES(?,?,?)').run('Serier', 'show', path.join(MEDIA, 'saknas')).lastInsertRowid);
  const ins = db.prepare(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,duration,age,added,path) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const item = (kind, title, o = {}) => Number(ins.run(S.lib, kind, o.parent ?? null, title, title.toLowerCase(), o.season ?? null, o.episode ?? null,
    o.dur ?? null, o.age ?? null, NOW - 100, kind === 'show' ? null : path.join(MEDIA, 'saknas', title + '.mkv')).lastInsertRowid);
  // Pippi (barntillåten): S1E1–E5, där E3 och E4 har egen åldersgräns 15. Ett specialavsnitt (säsong 0).
  S.show = item('show', 'Pippi', { age: 0 });
  S.eps = Array.from({ length: 5 }, (_, i) => item('episode', `Pippi S1E${i + 1}`, { parent: S.show, season: 1, episode: i + 1, dur: 600, age: i === 2 || i === 3 ? 15 : null }));
  S.special = item('episode', 'Pippi special', { parent: S.show, season: 0, episode: 1, dur: 600 });
  // Bara specialavsnitt: då föreslås de
  S.only = item('show', 'Julkalendern', { age: 0 });
  S.onlyEps = [1, 2].map(e => item('episode', `Julkalendern S0E${e}`, { parent: S.only, season: 0, episode: e, dur: 600 }));
  db.close();
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Lisa', maxAge: 7 } })).status, 200);
  const k = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Lisa').id;
  kid = (await req('/api/profiles/switch', { method: 'POST', body: { id: k } })).data.token;
  assert.ok(kid);
  admin = await login('admin', PW);
});

t('barnprofilen: nästa och förra avsnitt hoppar över avsnitt med högre åldersgräns', async () => {
  const [e1, e2, e3, e4, e5] = S.eps;
  const r = (await req(`/api/items/${e2}`, { tok: kid })).data;
  assert.equal(r.nextId, e5, 'nästa tillåtna efter E2 är E5 (E3 och E4 är 15 år)');
  assert.equal(r.nextEpisode?.id, e5, 'kortet i slutet visar samma avsnitt');
  assert.equal(r.prevId, e1);
  assert.equal((await req(`/api/items/${r.nextId}`, { tok: kid })).status, 200, 'nästa avsnitt går att spela');
  const last = (await req(`/api/items/${e5}`, { tok: kid })).data;
  assert.equal(last.prevId, e2, 'förra tillåtna före E5 är E2');
  assert.equal(last.nextId, null); assert.equal(last.nextEpisode, null);
  assert.equal((await req(`/api/items/${e3}`, { tok: kid })).status, 403);
  // Vuxna ser alla avsnitt i ordning
  const a = (await req(`/api/items/${e2}`)).data;
  assert.equal(a.nextId, e3); assert.equal(a.prevId, e1);
  assert.equal((await req(`/api/items/${e4}`)).data.nextId, e5);
});

t('seriesidans Spela: nästa vanliga avsnitt, inte ett osett specialavsnitt – samma som Fortsätt titta', async () => {
  const [e1, e2, e3, e4, e5] = S.eps;
  const page = async () => (await req(`/api/items/${S.show}`)).data.next?.id;
  const home = async () => (await req('/api/home')).data.continue.filter(x => S.eps.includes(x.id) || x.id === S.special).map(x => x.id);
  assert.equal(await page(), e1, 'inget sett: första avsnittet');
  for (const id of [e1, e2]) assert.equal((await seen(id)).status, 200);
  assert.deepEqual(await home(), [e3]);
  assert.equal(await page(), e3, 'S1E1–2 sedda: S1E3, inte specialavsnittet');
  // Hoppat över E3: Fortsätt titta fortsätter efter det senast sedda (E4 → E5), seriesidan likadant
  assert.equal((await seen(e4)).status, 200);
  assert.deepEqual(await home(), [e5]);
  assert.equal(await page(), e5);
  // Allt vanligt sett utom E3: startsidan har inget nästa, seriesidan föreslår det osedda vanliga avsnittet
  assert.equal((await seen(e5)).status, 200);
  assert.equal(await page(), e3);
  // Påbörjat avsnitt går före (Fortsätt)
  assert.equal((await req(`/api/items/${e3}/progress`, { method: 'POST', body: { position: 300, duration: 600 } })).status, 200);
  assert.equal(await page(), e3);
  // Barnprofilen: seriesidan föreslår bara avsnitt den får se
  assert.equal((await req(`/api/items/${S.show}`, { tok: kid })).data.next?.id, e1);
});

t('serie med bara specialavsnitt: de föreslås', async () => {
  assert.equal((await req(`/api/items/${S.only}`)).data.next?.id, S.onlyEps[0]);
  assert.equal((await seen(S.onlyEps[0])).status, 200);
  assert.equal((await req(`/api/items/${S.only}`)).data.next?.id, S.onlyEps[1]);
  const home = (await req('/api/home')).data.continue.map(x => x.id);
  assert.ok(home.includes(S.onlyEps[1]), 'startsidan föreslår samma');
});
