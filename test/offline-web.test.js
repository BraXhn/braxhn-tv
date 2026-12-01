// Offline i webbappen: serverns delar (q=src med Range, undertexter, album- och ljudboksplaner med kortlivade token,
// tittarposition med "at") mot en riktig server, och webbklienten i Chromium (Playwright): Spara offline från titelsidan,
// albumet och ljudboken, Nedladdat, återupptagen nedladdning, start utan kontakt med servern (service workern) och
// uppspelning offline, och att positionen som sparats offline når servern när den svarar igen. Nedladdad musik i riktig
// Chrome: låsskärmens knappar (mediesessionen), mediaknapparna, sovtimern och lyssningar som når servern efteråt.
// Kräver ffmpeg; webbdelen hoppas över utan Playwright (PLAYWRIGHT=/sökväg/till/playwright/index.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';
import { clearMusicQueue } from './helpers/musicqueue.js';
import { CHROME, launchChrome } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-offline-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
const SHOTS = process.env.SHOTS || '';
let srv, browser, tok = '', cookie = '';
const S = {};

async function req(p, { method = 'GET', body, auth = tok, headers = {}, raw = false } = {}) {
  const h = { ...headers };
  if (auth) h.authorization = 'Bearer ' + auth;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  if (raw) return r;
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error('Väntade förgäves på: ' + what); await sleep(100); }
}
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
// Chromium (Playwright) saknar H.264/AAC – WebM (VP8/Opus) spelas direkt, och då kan originalet sparas
const clip = (file, secs, freq = 440) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  ff('-f', 'lavfi', '-i', `testsrc=size=160x90:rate=10:duration=${secs}`, '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=${secs}`,
    '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '200k', '-c:a', 'libopus', '-b:a', '32k', file);
};

before(async () => {
  if (!hasFfmpeg) return;
  clip(path.join(MEDIA, 'Filmer', 'Filmen (2022)', 'Filmen (2022).webm'), 30);
  const se = path.join(MEDIA, 'Serier', 'Serien', 'Season 1');
  clip(path.join(se, 'Serien S01E01.webm'), 6, 300);
  clip(path.join(se, 'Serien S01E02.webm'), 6, 500);
  fs.writeFileSync(path.join(se, 'Serien S01E01.sv.srt'), '1\n00:00:01,000 --> 00:00:04,000\nHej offline\n');
  const alb = path.join(MEDIA, 'Musik', 'Artisten', 'Albumet'); fs.mkdirSync(alb, { recursive: true });
  for (const n of [1, 2]) ff('-f', 'lavfi', '-i', `sine=frequency=${300 * n}:duration=20`, '-metadata', `title=Låt ${n}`, '-metadata', 'artist=Artisten', '-metadata', 'album=Albumet',
    '-metadata', `track=${n}`, path.join(alb, `0${n} Låt ${n}.mp3`));
  const bok = path.join(MEDIA, 'Ljudböcker', 'Författaren', 'Boken'); fs.mkdirSync(bok, { recursive: true });
  for (const n of [1, 2]) ff('-f', 'lavfi', '-i', `sine=frequency=${250 * n}:duration=30`, '-metadata', `title=Del ${n}`, '-metadata', 'album=Boken', '-metadata', 'artist=Författaren', path.join(bok, `0${n}.mp3`));
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(async () => { await browser?.close(); srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const w = (name, fn) => test(name, { skip: !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : false }, fn);

t('förberedelse: konto, bibliotek och titlar', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, auth: '' })).status, 200);
  tok = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, auth: '' })).data.token;
  const lr = await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW }, auth: '', raw: true });
  cookie = /kt=([0-9a-f]+)/.exec(lr.headers.get('set-cookie'))[1];
  for (const [name, type, p] of [['Filmer', 'movie', 'Filmer'], ['Serier', 'show', 'Serier'], ['Musik', 'music', 'Musik'], ['Ljudböcker', 'audiobook', 'Ljudböcker']])
    assert.equal((await req('/api/libraries', { method: 'POST', body: { name, type, path: path.join(MEDIA, p) } })).status, 200);
  for (let i = 0; i < 240; i++) { await sleep(500); const r = (await req('/api/scan')).data; if (!r.running && !r.analysis?.running && r.last) break; }
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const id = (sql, ...a) => db.prepare(sql).get(...a)?.id;
  S.movie = id("SELECT id FROM items WHERE kind='movie'");
  S.show = id("SELECT id FROM items WHERE kind='show'");
  S.e1 = id("SELECT id FROM items WHERE kind='episode' AND episode=1"); S.e2 = id("SELECT id FROM items WHERE kind='episode' AND episode=2");
  S.album = id('SELECT id FROM albums'); S.book = id('SELECT id FROM books'); S.mlib = id("SELECT id FROM libraries WHERE type='music'");
  S.tracks = db.prepare('SELECT id FROM tracks ORDER BY track_no').all().map(r => r.id);
  S.moviePath = db.prepare('SELECT path FROM items WHERE id=?').get(S.movie).path;
  db.close();
  assert.ok(S.movie && S.e1 && S.e2 && S.album && S.book && S.tracks.length === 2, JSON.stringify(S));
});

t('q=src: källfilen med Range, textundertexter och token som bara gäller titeln', async () => {
  const st = (await req(`/api/items/${S.movie}/offline?q=src&subs=1`)).data;
  assert.equal(st.status, 'ready'); assert.equal(st.original, true);
  const size = fs.statSync(S.moviePath).size;
  assert.equal(st.size, size);
  assert.match(st.url, /^\/api\/stream\/\d+\/offline-file\?q=src&t=[0-9a-f]+$/);
  // Range utan inloggning (bara token i adressen): rätt bytes och total storlek
  const r = await fetch(B + st.url, { headers: { Range: 'bytes=100-' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), `bytes 100-${size - 1}/${size}`);
  assert.equal(r.headers.get('content-type'), 'video/webm');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), fs.readFileSync(S.moviePath).subarray(100));
  // POST med src startar ingen omkodning
  assert.equal((await req(`/api/items/${S.movie}/offline`, { method: 'POST', body: { q: 'src' } })).data.status, 'ready');
  // Tokenen gäller inte en annan titel
  const other = st.url.replace(`/stream/${S.movie}/`, `/stream/${S.e1}/`);
  assert.ok([401, 403].includes((await fetch(B + other)).status));
  // Avsnittet: den externa undertexten följer med som WebVTT
  const ep = (await req(`/api/items/${S.e1}/offline?q=src&subs=1`)).data;
  assert.equal(ep.subs.length, 1);
  const vtt = await (await fetch(B + ep.subs[0].url)).text();
  assert.match(vtt, /^WEBVTT/); assert.match(vtt, /Hej offline/);
  // Utan subs=1 (apparna): inga nya fält
  assert.equal('subs' in (await req(`/api/items/${S.e1}/offline?q=src`)).data, false);
});

t('omkodad MP4 för offline (q=480) blir klar och serveras med Range', async () => {
  let st = (await req(`/api/items/${S.e2}/offline`, { method: 'POST', body: { q: '480' } })).data;
  await until(async () => { st = (await req(`/api/items/${S.e2}/offline?q=480`)).data; return st.status === 'ready'; }, 'omkodningen', 90000);
  const r = await fetch(B + st.url, { headers: { Range: 'bytes=0-99' } });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-type'), 'video/mp4');
  assert.equal((await r.arrayBuffer()).byteLength, 100);
});

t('album och ljudbok: planer med kortlivade länkar per spår/bok', async () => {
  const a = (await req(`/api/music/albums/${S.album}/offline?a=mp3`)).data;
  assert.equal(a.tracks.length, 2); assert.equal(a.title, 'Albumet');
  const r = await fetch(B + a.tracks[0].url, { headers: { Range: 'bytes=10-' } });
  assert.equal(r.status, 206); await r.body.cancel();
  // Spårets token gäller bara det spåret
  const swapped = a.tracks[1].url.replace(/t=[0-9a-f]+/, /t=[0-9a-f]+/.exec(a.tracks[0].url)[0]);
  assert.ok([401, 403].includes((await fetch(B + swapped)).status));
  // Konstiga tecken i a= filtreras bort
  assert.match((await req(`/api/music/albums/${S.album}/offline?a=mp3%26x%3D1`)).data.tracks[0].url, /\?a=mp3x1&t=/);
  const b = (await req(`/api/audiobooks/book/${S.book}/offline?a=mp3`)).data;
  assert.equal(b.files.length, 2); assert.ok(b.chapters.length >= 1);
  const rb = await fetch(B + b.files[1].url);
  assert.equal(rb.status, 200); await rb.body.cancel();
});

t('tittarposition med at: ett senare framsteg från en annan enhet skrivs inte över', async () => {
  const now = Math.floor(Date.now() / 1000);
  const pos = async () => (await req(`/api/items/${S.e2}`)).data.position;
  assert.equal((await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 2, at: now - 7200 } })).status, 200);
  assert.equal(await pos(), 2);
  // Nyare offline-position vinner över den äldre
  await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 3, at: now - 3600 } });
  assert.equal(await pos(), 3);
  // Samma post igen (svaret tappades och appen skickar om den): stale, inget räknas två gånger
  assert.equal((await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 3, at: now - 3600 } })).data.stale, true);
  // Äldre än det som finns: stale, ingen ändring
  const r = (await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 1, at: now - 5000 } })).data;
  assert.equal(r.stale, true); assert.equal(await pos(), 3);
  // at i framtiden räknas som nu; vanliga anrop utan at fungerar som förut
  await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 4 } });
  assert.equal(await pos(), 4);
  // Ljudböcker på samma sätt
  await req(`/api/audiobooks/book/${S.book}/progress`, { method: 'POST', body: { position: 20, at: now - 100 } });
  const rb = (await req(`/api/audiobooks/book/${S.book}/progress`, { method: 'POST', body: { position: 5, at: now - 200 } })).data;
  assert.equal(rb.stale, true);
  assert.equal((await req(`/api/audiobooks/book/${S.book}`)).data.position, 20);
  // Poddavsnitt på samma sätt (Android-appen skickar positioner i efterhand)
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  db.exec("INSERT INTO podcasts(id,url,title,added) VALUES(77,'https://example.com/p.xml','Podden',0); INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(78,77,'g','Avsnittet',3600,'https://example.com/a.mp3',0)");
  const epPos = () => db.prepare('SELECT position FROM podcast_progress WHERE episode_id=78').get()?.position;
  assert.equal((await req('/api/podcasts/episodes/78/progress', { method: 'POST', body: { position: 300, at: now - 100 } })).status, 200);
  assert.equal(epPos(), 300);
  const rp = (await req('/api/podcasts/episodes/78/progress', { method: 'POST', body: { position: 50, at: now - 200 } })).data;
  assert.equal(rp.stale, true); assert.equal(rp.stop, undefined); assert.equal(epPos(), 300);
  await req('/api/podcasts/episodes/78/progress', { method: 'POST', body: { position: 400 } });
  assert.equal(epPos(), 400);
  db.exec('DELETE FROM podcasts WHERE id=77');
  db.close();
  await req(`/api/items/${S.e2}/progress`, { method: 'POST', body: { position: 0 } });
  await req(`/api/audiobooks/book/${S.book}/progress`, { method: 'POST', body: { position: 0 } });
});

t('barnprofil: titlar över åldersgränsen kan inte sparas offline', async () => {
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  db.prepare("UPDATE items SET age=15 WHERE id=?").run(S.movie);
  db.close();
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Lisa', maxAge: 7 } })).status, 200);
  const kid = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Lisa').id;
  // Profilbytet ersätter appens token – byt med en egen inloggning så att testernas token gäller kvar
  const own = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, auth: '' })).data.token;
  const kt = (await req('/api/profiles/switch', { method: 'POST', body: { id: kid }, auth: own })).data.token;
  assert.ok([403, 404].includes((await req(`/api/items/${S.movie}/offline?q=src`, { auth: kt })).status));
  assert.ok([403, 404].includes((await req(`/api/stream/${S.movie}/offline-file?q=src`, { auth: kt })).status));
  const db2 = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db2.prepare('UPDATE items SET age=NULL WHERE id=?').run(S.movie);
  db2.close();
});

// ---------- webbklienten ----------
async function newContext(width = 1280) {
  await clearMusicQueue(req); // ingen minispelare från förra testets kö
  if (!browser) browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 740 : 800 } });
  await ctx.addCookies([{ name: 'kt', value: cookie, url: B }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400 && !/\/api\/(image|items\/\d+\/trickplay|music\/cover|audiobooks\/cover)/.test(r.url())) errors.push(`${r.status()} ${r.url()}`); });
  return { ctx, page, errors };
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false }); };
const dlList = (page) => page.evaluate(() => { const k = Object.keys(localStorage).find(x => /^braxhn-tv\.dl\.\d+$/.test(x)); return k ? JSON.parse(localStorage.getItem(k)) : []; });
let W = null;

w('webben: Spara offline från titelsidan, albumet och ljudboken – Nedladdat visar dem', async () => {
  W = await newContext(1280);
  const { page, errors } = W;
  await page.goto(B + '/');
  await page.waitForSelector('#libnav a');
  // Service workern måste ha installerat skalet innan vi går offline
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.goto(B + `/#/item/${S.movie}`);
  await page.click('#dloff');
  await page.waitForSelector('dialog .dlq');
  // Webbläsaren spelar WebM direkt: originalet erbjuds
  assert.ok(await page.$('dialog input[value=src]'), 'Original erbjuds');
  await page.check('dialog input[value=src]');
  await shot(page, 'offline-kvalitet-1280');
  await page.click('dialog .dlg-actions .primary');
  await until(async () => (await dlList(page)).find(e => e.key === 'v' + S.movie)?.state === 'done', 'filmen sparad');
  const e = (await dlList(page)).find(x => x.key === 'v' + S.movie);
  assert.equal(e.size, fs.statSync(S.moviePath).size); assert.equal(e.parts[0].mime, 'video/webm');
  // Avsnittet med undertext via kortmenyn (seriens sida → säsongen)
  await page.goto(B + `/#/item/${S.show}`);
  await page.click('#seasonOff');
  await page.waitForSelector('dialog .dlq');
  await page.check('dialog input[value="src?"]');
  await page.click('dialog .dlg-actions .primary');
  await until(async () => (await dlList(page)).filter(e => e.kind === 'episode' && e.state === 'done').length === 2, 'avsnitten sparade');
  assert.equal((await dlList(page)).find(x => x.key === 'v' + S.e1).subs.length, 1);
  // Albumet och ljudboken
  await page.goto(B + `/#/album/${S.album}`); await page.click('#aoff');
  await page.goto(B + `/#/book/${S.book}`); await page.click('#boff');
  await until(async () => { const l = await dlList(page); return ['a' + S.album, 'b' + S.book].every(k => l.find(e => e.key === k)?.state === 'done'); }, 'album och bok sparade');
  await page.goto(B + '/#/downloads');
  await page.waitForSelector(`[data-dl="v${S.movie}"] [data-a=play]`);
  assert.equal(await page.locator('[data-dl]').count(), 5);
  assert.match(await page.textContent('#dlspace'), /Använder/);
  await shot(page, 'nedladdat-1280');
  await page.setViewportSize({ width: 375, height: 740 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  assert.equal(overflow, false, 'ingen sidledes rullning på telefon');
  await shot(page, 'nedladdat-375');
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual(errors, []);
});

w('webben: avbruten nedladdning fortsätter med Range där den slutade', async () => {
  const { page } = W;
  // Låtsas att nedladdningen avbröts: albumets andra spår halvvägs (första biten borttagen ur listan, inte ur cachen)
  const res = await page.evaluate(async (key) => {
    const k = Object.keys(localStorage).find(x => /^braxhn-tv\.dl\.\d+$/.test(x));
    const l = JSON.parse(localStorage.getItem(k)), e = l.find(x => x.key === key);
    const uid = k.split('.').pop();
    const c = await caches.open('braxhn-dl-v1');
    const full = await (await c.match(`/__dl/${uid}/${key}/1/0`)).arrayBuffer();
    // Byt den sparade biten mot de första 1000 byten och markera delen som ofärdig
    await c.put(`/__dl/${uid}/${key}/1/0`, new Response(full.slice(0, 1000)));
    Object.assign(e.parts[1], { got: 1000, chunks: 1, done: false }); e.state = 'queued';
    localStorage.setItem(k, JSON.stringify(l)); localStorage.setItem('braxhn-tv.dlwork', 'true');
    return { size: full.byteLength };
  }, 'a' + S.album);
  const ranges = [];
  page.on('request', r => { if (/\/api\/music\/tracks\/\d+\/stream/.test(r.url())) ranges.push(r.headers().range || ''); });
  await page.reload(); await page.waitForSelector('#libnav a');
  await until(async () => (await dlList(page)).find(e => e.key === 'a' + S.album)?.state === 'done', 'albumet klart igen');
  assert.ok(ranges.includes('bytes=1000-'), 'fortsatte med Range: ' + JSON.stringify(ranges));
  const e = (await dlList(page)).find(x => x.key === 'a' + S.album);
  assert.equal(e.parts[1].size, res.size); assert.equal(e.parts[1].chunks, 2);
  // Samma modul som appen (import map pekar /m/js/offline.js på adressen med hash)
  const len = await page.evaluate(async (key) => { const m = await import('/m/js/offline.js'); return (await m.partBlob(m.find(key), 1)).size; }, 'a' + S.album);
  assert.equal(len, res.size, 'bitarna sätts ihop till hela filen');
});

w('webben: Spara offline på en spellista och en smart lista – låtarna som redan finns i albumet hämtas inte igen', async () => {
  const { page, errors } = W;
  errors.length = 0;
  // Listans ordning: låt 2, låt 1, låt 2 igen
  S.pl = (await req('/api/music/playlists', { method: 'POST', body: { name: 'Resan', trackIds: [S.tracks[1], S.tracks[0], S.tracks[1]] } })).data.id;
  const streams = [];
  const onReq = (r) => { if (/\/api\/music\/tracks\/\d+\/stream/.test(r.url())) streams.push(r.url()); };
  page.on('request', onReq);
  await page.goto(B + `/#/playlist/${S.pl}`);
  await page.click('#loff');
  await until(async () => (await dlList(page)).find(e => e.key === 'l' + S.pl)?.state === 'done', 'spellistan sparad');
  const a = (await dlList(page)).find(x => x.key === 'a' + S.album), l = (await dlList(page)).find(x => x.key === 'l' + S.pl);
  assert.deepEqual(l.parts.map(p => p.id), [S.tracks[1], S.tracks[0], S.tracks[1]], 'listans ordning');
  assert.deepEqual(l.parts.map(p => p.size), [a.parts[1].size, a.parts[0].size, a.parts[1].size]);
  assert.equal(l.kind, 'playlist'); assert.equal(l.title, 'Resan'); assert.equal(l.size, a.parts[1].size * 2 + a.parts[0].size);
  // Den smarta listan Nyligen tillagt (samma två låtar)
  await page.goto(B + `/#/smart/${S.mlib}/recent`);
  await page.click('#loff');
  await until(async () => (await dlList(page)).find(e => e.key === `s${S.mlib}-recent`)?.state === 'done', 'smarta listan sparad');
  assert.deepEqual((await dlList(page)).find(e => e.key === `s${S.mlib}-recent`).parts.map(p => p.id).sort(), [...S.tracks].sort());
  page.off('request', onReq);
  assert.deepEqual(streams, [], 'inga låtar hämtades från servern – de kopierades från albumet');
  await page.goto(B + `/#/playlist/${S.pl}`);
  await until(async () => /Sparat offline|Saved offline/.test(await page.textContent('#loff').catch(() => '')), 'knappen visar Sparat offline');
  // Bitarna sätts ihop till samma fil som albumets
  const same = await page.evaluate(async ([ak, lk]) => { const m = await import('/m/js/offline.js'); return (await m.partBlob(m.find(lk), 1)).size === (await m.partBlob(m.find(ak), 0)).size; }, ['a' + S.album, 'l' + S.pl]);
  assert.ok(same);
  await page.goto(B + '/#/downloads');
  await page.waitForSelector(`[data-dl="l${S.pl}"] [data-a=play]`);
  assert.match(await page.textContent(`[data-dl="l${S.pl}"]`), /3 låtar|3 songs/);
  await shot(page, 'nedladdat-spellista-1280');
  // Tar man bort albumet finns spellistans låtar kvar (varje post har sina egna bitar)
  await page.evaluate(async (k) => { const m = await import('/m/js/offline.js'); await m.removeEntry(k); }, 'a' + S.album);
  const still = await page.evaluate(async (k) => { const m = await import('/m/js/offline.js'); return (await m.partBlob(m.find(k), 0)).size; }, 'l' + S.pl);
  assert.equal(still, a.parts[1].size);
  // Albumet tillbaka (testerna nedan spelar det): kopieras nu från spellistan
  await page.goto(B + `/#/album/${S.album}`); await page.click('#aoff');
  await until(async () => (await dlList(page)).find(e => e.key === 'a' + S.album)?.state === 'done', 'albumet sparat igen');
  assert.deepEqual(errors, []);
});

w('webben utan kontakt med servern: appen startar i Nedladdat och spelar det sparade', async () => {
  const { ctx, page, errors } = W;
  errors.length = 0;
  await ctx.setOffline(true);
  await page.goto(B + '/');
  await page.waitForSelector('.dlbanner', { timeout: 20000 });
  assert.equal(new URL(page.url()).hash, '#/downloads');
  await page.waitForSelector(`[data-dl="v${S.movie}"] [data-a=play]`);
  await shot(page, 'offline-start-1280');
  // Filmen: spelas från blob:, positionen sparas lokalt (pending)
  await page.click(`[data-dl="v${S.movie}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer video');
  await page.evaluate(() => { const v = document.querySelector('#dlmedia'); v.muted = true; return v.play().catch(() => {}); });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 1), 'filmen spelas offline', 20000);
  assert.match(await page.evaluate(() => document.querySelector('#dlmedia').src), /^blob:/);
  await page.evaluate(() => { const v = document.querySelector('#dlmedia'); v.currentTime = 12; });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia').currentTime >= 12), 'spolning');
  await shot(page, 'offline-spelare-1280');
  await page.click('#dlclose');
  let e = (await dlList(page)).find(x => x.key === 'v' + S.movie);
  assert.ok(e.pending && e.pending.pos >= 12, 'position sparad offline: ' + JSON.stringify(e.pending));
  // Avsnittet: undertexten finns som spår
  await page.click(`[data-dl="v${S.e1}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer video track', { state: 'attached' });
  assert.equal(await page.evaluate(() => document.querySelector('#dlmedia').textTracks.length), 1);
  await page.keyboard.press('Escape');
  // Albumet
  await page.click(`[data-dl="a${S.album}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer audio');
  await page.evaluate(() => { const a = document.querySelector('#dlmedia'); a.muted = true; return a.play().catch(() => {}); });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 0.5), 'albumet spelas offline', 20000);
  await page.click('#dltracks [data-t="1"]');
  await until(() => page.evaluate(() => document.querySelector('#dltracks [data-t="1"]').getAttribute('aria-current') === 'true'), 'spår 2');
  await page.keyboard.press('Escape');
  // Spellistan: låtarna i listans ordning, med artisten
  await page.click(`[data-dl="l${S.pl}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer #dltracks [data-t]');
  assert.equal(await page.locator('#dltracks [data-t]').count(), 3);
  assert.match(await page.textContent('#dltracks [data-t="0"]'), /Låt 2.*Artisten/);
  await page.evaluate(() => { const a = document.querySelector('#dlmedia'); a.muted = true; return a.play().catch(() => {}); });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 0.5), 'spellistan spelas offline', 20000);
  await page.keyboard.press('Escape');
  // Ljudboken: andra delen via kapitel, positionen räknas över filerna
  await page.click(`[data-dl="b${S.book}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer #dltracks [data-ch]');
  const chs = await page.locator('#dltracks [data-ch]').count();
  await page.locator('#dltracks [data-ch]').nth(chs - 1).click();
  await page.evaluate(() => { const a = document.querySelector('#dlmedia'); a.muted = true; return a.play().catch(() => {}); });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 0.5), 'boken spelas offline', 20000);
  await page.click('#dlclose');
  e = (await dlList(page)).find(x => x.key === 'b' + S.book);
  assert.ok(e.pending && e.pending.pos > 25, 'bokens position över filgränsen: ' + JSON.stringify(e.pending));
  await page.setViewportSize({ width: 375, height: 740 }); await shot(page, 'offline-start-375'); await page.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual(errors.filter(x => !/ERR_INTERNET_DISCONNECTED|net::/.test(x)), []);
});

w('webben: positionerna från offline-läget når servern när den svarar igen', async () => {
  const { ctx, page } = W;
  await ctx.setOffline(false);
  await page.goto(B + '/');
  await page.waitForSelector('#libnav a');
  await until(async () => (await req(`/api/items/${S.movie}`)).data.position >= 12, 'filmens position på servern', 20000);
  await until(async () => (await req(`/api/audiobooks/book/${S.book}`)).data.position > 25, 'bokens position på servern', 20000);
  await until(async () => !(await dlList(page)).some(e => e.pending), 'kön tom');
  // Ta bort: filerna försvinner ur cachen
  await page.goto(B + '/#/downloads');
  await page.click(`[data-dl="v${S.movie}"] [data-a=del]`);
  await page.click('dialog .dlg-actions .danger');
  await until(async () => !(await dlList(page)).some(e => e.key === 'v' + S.movie), 'borttagen ur listan');
  const left = await page.evaluate(async (id) => (await (await caches.open('braxhn-dl-v1')).keys()).filter(r => r.url.includes(`/v${id}/`)).length, S.movie);
  assert.equal(left, 0);
  // Utloggning: Nedladdat visas inte längre utan server (nästa person på datorn)
  await page.evaluate(() => document.querySelector('#logout').click());
  await page.waitForFunction(() => location.hash === '#/login');
  assert.equal(await page.evaluate(() => localStorage.getItem('braxhn-tv.dl.last')), 'null');
  await ctx.close();
});

// Skärmtid: det som spelas från Nedladdat räknas när servern svarar igen (web/js/offlinescreen.js, POST
// /api/screentime/offline), och originalfilen (Ladda ner) visas inte för en profil med skärmtid (canDownloadFile).
w('webben: profil med skärmtid – tiden från Nedladdat räknas när servern svarar igen, Ladda ner visas inte', async () => {
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Nora' } })).status, 200);
  const nora = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Nora').id;
  assert.equal((await req(`/api/screentime/${nora}`, { method: 'PUT', body: { daily: 600 } })).status, 200);
  // En egen webbinloggning som byter till profilen (bytet avslutar sessionen det görs från)
  const lr = await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW }, auth: '', raw: true });
  const own = /kt=([0-9a-f]+)/.exec(lr.headers.get('set-cookie'))[1];
  const sw = await req('/api/profiles/switch', { method: 'POST', body: { id: nora }, auth: '', raw: true, headers: { cookie: 'kt=' + own, origin: B } });
  assert.equal(sw.status, 200, await sw.clone().text());
  const kc = /kt=([0-9a-f]+)/.exec(sw.headers.get('set-cookie'))[1];
  const used = async () => (await req(`/api/screentime/${nora}`)).data.status.used;
  const before = await used();
  await clearMusicQueue(req);
  if (!browser) browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: 'kt', value: kc, url: B }]);
  const page = await ctx.newPage();
  const posts = [];
  ctx.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/screentime/offline')) posts.push(JSON.parse(r.postData() || '{}')); });
  await page.goto(B + '/');
  await page.waitForSelector('#libnav a');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.goto(B + `/#/item/${S.movie}`);
  await page.waitForSelector('#dloff');
  assert.equal(await page.locator('a[href$="/download"]').count(), 0, 'Ladda ner visas inte');
  await page.click('#dloff');
  await page.waitForSelector('dialog .dlq');
  await page.check('dialog input[value=src]');
  await page.click('dialog .dlg-actions .primary');
  await until(async () => (await dlList(page)).find(e => e.key === 'v' + S.movie)?.state === 'done', 'filmen sparad');
  // Utan kontakt: spela i några sekunder
  await ctx.setOffline(true);
  await page.goto(B + '/');
  await page.waitForSelector(`[data-dl="v${S.movie}"] [data-a=play]`, { timeout: 20000 });
  await page.click(`[data-dl="v${S.movie}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer video');
  await page.evaluate(() => { const v = document.querySelector('#dlmedia'); v.muted = true; return v.play().catch(() => {}); });
  await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 6), 'filmen spelas offline', 30000);
  await page.click('#dlclose');
  const waiting = await page.evaluate(() => { const k = Object.keys(localStorage).find(x => /^braxhn-tv\.dlst\.\d+$/.test(x)); return k ? JSON.parse(localStorage.getItem(k)) : []; });
  assert.ok(waiting.reduce((a, p) => a + p.seconds, 0) >= 5, 'tiden sparad lokalt: ' + JSON.stringify(waiting));
  assert.equal(await used() - before < 1, true, 'servern har inte fått tiden än');
  // Nätet tillbaka: tiden lämnas in och räknas
  await ctx.setOffline(false);
  await page.goto(B + '/');
  await page.waitForSelector('#libnav a');
  await until(async () => (await used()) - before >= 5, 'tiden räknad på servern', 20000);
  const counted = (await used()) - before;
  assert.ok(counted <= waiting.reduce((a, p) => a + p.seconds, 0) + 1, `inte mer än det som spelades: ${counted} s`);
  assert.ok(posts.length >= 1 && posts.some(b => b.entries?.length && b.device), 'POST /api/screentime/offline: ' + JSON.stringify(posts));
  await until(() => page.evaluate(() => { const k = Object.keys(localStorage).find(x => /^braxhn-tv\.dlst\.\d+$/.test(x)); return !k || JSON.parse(localStorage.getItem(k)).length === 0; }), 'kön tom');
  await ctx.close();
});

// Skärmtid utan kontakt med servern: Nedladdat följer den senaste statusen (dl.last) minus det som spelats här och inte
// lämnats in (dlst.<profil>) – spelaren stannar när tiden är slut och går inte att starta igen (som apparna, screenGate).
w('webben: profil med skärmtid – Nedladdat stannar utan kontakt när tiden är slut och går inte att starta igen', async (tc) => {
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Ella' } })).status, 200);
  const ella = (await req('/api/profiles')).data.profiles.find(p => p.name === 'Ella').id;
  assert.equal((await req(`/api/screentime/${ella}`, { method: 'PUT', body: { daily: 1 } })).status, 200); // 1 minut per dag
  const lr = await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW }, auth: '', raw: true });
  const own = /kt=([0-9a-f]+)/.exec(lr.headers.get('set-cookie'))[1];
  const sw = await req('/api/profiles/switch', { method: 'POST', body: { id: ella }, auth: '', raw: true, headers: { cookie: 'kt=' + own, origin: B } });
  assert.equal(sw.status, 200, await sw.clone().text());
  const kc = /kt=([0-9a-f]+)/.exec(sw.headers.get('set-cookie'))[1];
  await clearMusicQueue(req);
  if (!browser) browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: 'kt', value: kc, url: B }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(B + '/');
  await page.waitForSelector('#libnav a');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.goto(B + `/#/item/${S.movie}`);
  await page.click('#dloff');
  await page.waitForSelector('dialog .dlq');
  await page.check('dialog input[value=src]');
  await page.click('dialog .dlg-actions .primary');
  await until(async () => (await dlList(page)).find(e => e.key === 'v' + S.movie)?.state === 'done', 'filmen sparad');
  // Ett par steg till i appen (statusen hämtas när vyn byts), sedan 50 s som redan spelats offline i dag: 10 s kvar
  await page.goto(B + '/#/downloads');
  await page.waitForSelector(`[data-dl="v${S.movie}"] [data-a=play]`);
  await page.evaluate((uid) => {
    const now = Math.round(Date.now() / 1000);
    localStorage.setItem('braxhn-tv.dlst.' + uid, JSON.stringify([{ id: 'wtest-1', at: now - 55, seconds: 50, audio: false }]));
  }, ella);
  await ctx.setOffline(true);
  await page.goto(B + '/');
  await page.waitForSelector(`[data-dl="v${S.movie}"] [data-a=play]`, { timeout: 20000 });
  await page.click(`[data-dl="v${S.movie}"] [data-a=play]`);
  await page.waitForSelector('.dlplayer video');
  await page.evaluate(() => { const v = document.querySelector('#dlmedia'); v.muted = true; return v.play().catch(() => {}); });
  const st = () => page.evaluate(() => { const v = document.querySelector('#dlmedia'); return { t: v?.currentTime || 0, paused: !v || v.paused, msg: document.querySelector('#dlmsg')?.textContent || '' }; });
  await until(async () => /Tiden är slut/.test((await st()).msg), 'spelaren stannar när tiden är slut', 40000);
  let s = await st();
  assert.equal(s.paused, true, 'pausad');
  tc.diagnostic(`stannade vid ${s.t.toFixed(1)} s (10 s kvar när den startade)`);
  assert.ok(s.t < 20, `stannade efter ungefär 10 s, inte vid filmens slut (${s.t} s)`);
  // Spela igen: går inte
  await page.evaluate(() => document.querySelector('#dlmedia').play().catch(() => {}));
  await sleep(1500);
  const t0 = (await st()).t;
  await sleep(1500);
  s = await st();
  assert.equal(s.paused, true, 'går inte att starta igen');
  assert.ok(s.t - t0 < 0.5, 'tiden står still');
  // Stäng och öppna igen: spelaren startar inte
  await page.click('#dlclose');
  await page.click(`[data-dl="v${S.movie}"] [data-a=play]`);
  await until(async () => /Tiden är slut/.test((await st()).msg), 'meddelandet direkt', 10000);
  await sleep(1500);
  s = await st();
  assert.equal(s.paused, true); assert.ok(s.t < 0.5, 'spelar inte: ' + s.t);
  await shot(page, 'offline-skarmtid-slut-1280');
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Nedladdad musik (views/downloads.js): mediesessionen (nästa/föregående, tidslinjen), mediaknapparna, sovtimern "när
// låten tar slut", och lyssningarna som sparas utan nät och lämnas in med POST /api/music/plays när servern svarar
// (offline.js noteListen/syncListens) – med låtens egen starttid. I riktig Chrome (som telefonens webbapp).
test('webben: nedladdad musik utan nät – låsskärmens knappar, sovtimer och lyssningar som når servern', { skip: !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : !CHROME ? 'Google Chrome saknas' : false }, async (tc) => {
  await clearMusicQueue(req);
  // En egen inloggning (ett tidigare test loggar ut sin)
  const lr = await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW }, auth: '', raw: true });
  const kc = /kt=([0-9a-f]+)/.exec(lr.headers.get('set-cookie'))[1];
  const chrome = await launchChrome();
  try {
    const ctx = await chrome.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: 'kt', value: kc, url: B }]);
    // Mediesessionen kan inte tryckas på från Playwright: knapparna och tidslinjen fångas när sidan sätter dem
    await ctx.addInitScript(() => {
      const ms = navigator.mediaSession; if (!ms) return;
      window.__ms = {}; window.__pos = [];
      const set = ms.setActionHandler.bind(ms), pos = ms.setPositionState?.bind(ms);
      ms.setActionHandler = (k, fn) => { window.__ms[k] = fn; return set(k, fn); };
      if (pos) ms.setPositionState = (s) => { window.__pos.push(s || null); return pos(s); };
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const posts = [];
    ctx.on('request', r => { if (r.method() === 'POST' && r.url().endsWith('/api/music/plays')) posts.push(JSON.parse(r.postData() || '{}')); });
    await page.goto(B + '/');
    await page.waitForSelector('#tabbar a');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.goto(B + `/#/album/${S.album}`); await page.click('#aoff');
    await until(async () => (await dlList(page)).find(e => e.key === 'a' + S.album)?.state === 'done', 'albumet sparat');
    const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
    db.exec('PRAGMA busy_timeout=5000');
    const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
    const plays = () => db.prepare(`SELECT track_id AS id, ts FROM track_plays WHERE user_id=? AND track_id IN (${S.tracks.join(',')}) ORDER BY ts`).all(uid);
    const before = plays().length;
    const waiting = () => page.evaluate((u) => JSON.parse(localStorage.getItem('braxhn-tv.dlpl.' + u) || '[]'), uid);

    // Utan nät: albumet spelar, låsskärmen visar låten och knapparna finns
    await ctx.setOffline(true);
    await page.goto(B + '/');
    await page.waitForSelector(`[data-dl="a${S.album}"] [data-a=play]`, { timeout: 20000 });
    const t0 = Math.floor(Date.now() / 1000);
    await page.click(`[data-dl="a${S.album}"] [data-a=play]`);
    await page.waitForSelector('.dlplayer audio');
    await page.evaluate(() => { const a = document.querySelector('#dlmedia'); a.muted = true; return a.play().catch(() => {}); });
    await until(() => page.evaluate(() => document.querySelector('#dlmedia')?.currentTime > 0.5), 'albumet spelas offline', 20000);
    const st = () => page.evaluate(() => ({ title: navigator.mediaSession.metadata?.title, album: navigator.mediaSession.metadata?.album, state: navigator.mediaSession.playbackState,
      handlers: Object.keys(window.__ms).filter(k => window.__ms[k]).sort(), cur: document.querySelector('#dltracks [aria-current=true]')?.dataset.t,
      t: document.querySelector('#dlmedia').currentTime, paused: document.querySelector('#dlmedia').paused, pos: window.__pos.at(-1) }));
    let s = await st();
    assert.equal(s.title, 'Låt 1'); assert.equal(s.album, 'Albumet'); assert.equal(s.state, 'playing');
    for (const k of ['nexttrack', 'previoustrack', 'play', 'pause', 'seekto']) assert.ok(s.handlers.includes(k), `${k}: ${s.handlers}`);
    assert.ok(s.pos && Math.abs(s.pos.duration - 20) < 1.5 && s.pos.position >= 0, 'tidslinjen: ' + JSON.stringify(s.pos));
    assert.deepEqual((await waiting()).map(x => x.id), [S.tracks[0]], 'lyssningen sparad lokalt');
    // Nästa (låsskärmen): låt 2, ny lyssning
    await page.evaluate(() => window.__ms.nexttrack());
    await until(async () => (await st()).title === 'Låt 2' && (await st()).cur === '1' && (await st()).t > 0.3, 'nästa låt');
    await until(async () => (await waiting()).length === 2, 'två lyssningar');
    // Föregående efter mer än 3 s: början av låten; inom 3 s: låten före
    await page.evaluate(() => { document.querySelector('#dlmedia').currentTime = 8; });
    await until(async () => (await st()).t >= 8, 'spolat');
    await page.evaluate(() => window.__ms.previoustrack());
    await until(async () => { const x = await st(); return x.cur === '1' && x.t < 3; }, 'början av låten');
    await page.evaluate(() => window.__ms.previoustrack());
    await until(async () => (await st()).title === 'Låt 1' && (await st()).cur === '0', 'låten före');
    // Spolning från låsskärmen och tidslinjen efter den
    await page.evaluate(() => window.__ms.seekto({ seekTime: 12 }));
    await until(async () => { const x = await st(); return x.t >= 12 && x.pos?.position >= 11.5; }, 'spolning och tidslinje');
    // Mediaknapparna (tangentbord, TV-fjärr) styr den här spelaren
    await page.keyboard.press('MediaPlayPause');
    await until(async () => (await st()).paused && (await st()).state === 'paused', 'paus med mediaknappen');
    await page.keyboard.press('MediaPlayPause');
    await until(async () => !(await st()).paused, 'spelar igen');
    await page.keyboard.press('MediaTrackNext');
    await until(async () => (await st()).cur === '1', 'nästa med mediaknappen');

    // Sovtimern "när låten tar slut": låten pausas nära slutet och nästa startar inte
    await page.click('#psleep');
    await page.waitForSelector('dialog [data-sl="end"]');
    assert.match(await page.textContent('dialog'), /musiken pausas/);
    assert.match(await page.textContent('dialog [data-sl="end"]'), /låten/);
    await page.click('dialog [data-sl="end"]');
    await until(async () => /slut/.test(await page.getAttribute('#psleep', 'aria-label') || ''), 'timern på');
    await page.evaluate(() => { const a = document.querySelector('#dlmedia'); a.currentTime = a.duration - 3; return a.play().catch(() => {}); });
    await until(async () => (await st()).paused, 'sovtimern pausade', 15000);
    await sleep(1500);
    s = await st();
    assert.equal(s.paused, true); assert.equal(s.cur, '1', 'ingen ny låt startade');
    tc.diagnostic(`sovtimern pausade vid ${s.t.toFixed(2)} s av 20`);
    assert.ok(s.t > 16, 'pausade vid slutet av låten: ' + s.t);
    assert.equal(await page.getAttribute('#psleep', 'aria-label'), 'Sovtimer', 'timern avstängd efter pausen');
    // 15 minuter: knappen visar tiden kvar
    await page.click('#psleep'); await page.click('dialog [data-sl="15"]');
    await until(async () => /15 min/.test(await page.textContent('#psleep')), 'knappen visar 15 min');
    await page.click('#psleep'); await page.click('dialog [data-sl="0"]');
    await page.screenshot({ path: path.join(SHOTS || ROOT, 'nedladdat-musik-390.png') });
    await page.click('#dlclose');
    // Stängd spelare: låsskärmens knappar släpps
    assert.equal(await page.evaluate(() => !window.__ms.nexttrack && navigator.mediaSession.playbackState === 'none'), true, 'mediesessionen släppt');
    const local = await waiting();
    // Låtarna startade flera gånger, men samma låt igen inom 30 s räknas en gång (som servern och apparna)
    assert.deepEqual(local.map(x => x.id).sort(), [...S.tracks].sort(), 'lyssningar sparade utan nät: ' + JSON.stringify(local));
    assert.ok(local.every(x => x.at >= t0 - 1 && S.tracks.includes(x.id)));
    await until(async () => /2 lyssningar skickas till servern när den svarar/.test(await page.textContent('#dlspace')), 'Nedladdat säger att lyssningarna väntar');
    assert.equal(plays().length, before, 'servern har inte fått dem än');

    // Nätet tillbaka: lyssningarna lämnas in med sin egen tid och kön töms
    await ctx.setOffline(false);
    await page.goto(B + '/');
    await page.waitForSelector('#tabbar a');
    await until(async () => plays().length - before >= local.length, 'lyssningarna på servern', 20000);
    await until(async () => (await waiting()).length === 0, 'kön tom');
    const got = plays().slice(before);
    assert.deepEqual(got.map(x => `${x.id}:${x.ts}`).sort(), local.map(x => `${x.id}:${x.at}`).sort(), 'samma låtar och tider');
    assert.ok(posts.length >= 1 && posts.every(b => Array.isArray(b.plays)), JSON.stringify(posts));
    db.close();
    assert.deepEqual(errors, []);
    await ctx.close();
  } finally { await chrome.close(); }
});
