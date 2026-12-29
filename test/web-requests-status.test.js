// Önskningarnas nedladdningsstatus i riktig Chrome mot en riktig server och en låtsad Radarr/Sonarr: den som önskat ser
// "Laddas ner – 64 %, klar om 12 min" och "3 av 10 avsnitt klara, 2 laddas ner", bara sina egna önskningar; administratören
// ser alla; barnprofilen inga. Seriens titelsida visar statusen medan avsnitt laddas ner. SHOTS=mapp sparar skärmbilder
// (1280×800 och 390×844). Hoppas över utan ffmpeg, Playwright eller Chrome.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';
import { chromium, CHROME } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : !CHROME ? 'Chrome saknas' : false;
const SHOTS = process.env.SHOTS || '';
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-rqst-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Låtsad Radarr och Sonarr: filmen laddas ner (64 %, klar om 12 min), serien har 3 av 10 avsnitt och 2 i kön
const movieQueue = () => [{ movieId: 7, status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 4e9, sizeleft: 1.44e9,
  estimatedCompletionTime: new Date(Date.now() + 12 * 60e3 + 20e3).toISOString() }];
const SERIES = { id: 42, tmdbId: 1399, title: 'Bron', path: '/tv/Bron', statistics: { episodeFileCount: 3, episodeCount: 10 },
  seasons: [{ seasonNumber: 1, statistics: { episodeFileCount: 3, episodeCount: 3 } }, { seasonNumber: 2, statistics: { episodeFileCount: 0, episodeCount: 7 } }] };
const fake = (name) => http.createServer((q, r) => {
  let b = ''; q.on('data', d => b += d);
  q.on('end', () => {
    const p = new URL(q.url, 'http://x').pathname;
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.headers['x-api-key'] !== 'nyckel') return J({ message: 'Unauthorized' }, 401);
    if (p === '/api/v3/command') return J([]);
    if (p === '/api/v3/qualityprofile') return J([{ id: 4, name: 'HD-1080p' }]);
    if (p === '/api/v3/rootfolder') return J([{ path: '/media', freeSpace: 1e12 }]);
    if (name === 'radarr') {
      if (p === '/api/v3/queue') return J({ records: movieQueue() });
      if (p === '/api/v3/movie/lookup/tmdb') return J({ title: 'Arrival', year: 2016, tmdbId: 329865, images: [] });
      if (p === '/api/v3/movie' && q.method === 'POST') return J({ ...JSON.parse(b), id: 7 }, 201);
      if (p === '/api/v3/movie/7') return J({ id: 7, tmdbId: 329865, title: 'Arrival', hasFile: false, isAvailable: true, path: '/movies/Arrival (2016)' });
      if (p === '/api/v3/movie/8') return J({ id: 8, tmdbId: 1, title: 'Okänd', hasFile: false, isAvailable: true });
    } else {
      if (p === '/api/v3/queue') return J({ records: [
        { seriesId: 42, seasonNumber: 2, status: 'downloading', size: 1e9, sizeleft: 4e8, timeleft: '00:08:00' },
        { seriesId: 42, seasonNumber: 2, status: 'downloading', size: 1e9, sizeleft: 9e8, timeleft: '00:31:00' }] });
      if (p === '/api/v3/series/42') return J(SERIES);
      if (p === '/api/v3/series') return J([SERIES]);
    }
    J({ message: 'NotFound' }, 404);
  });
}).listen(0, '127.0.0.1');
const radarr = fake('radarr'), sonarr = fake('sonarr');
const urlOf = (s) => `http://127.0.0.1:${s.address().port}`;

let srv, browser;
const tok = {}, S = {};
async function req(p, { method = 'GET', body, as = 'admin' } = {}) {
  const h = { ...(tok[as] ? { authorization: 'Bearer ' + tok[as] } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text() };
}
const login = async (name) => (await req('/api/login', { method: 'POST', body: { name, password: PW, app: true }, as: '' })).data.token;

before(async () => {
  if (skip) return;
  await Promise.all([radarr, sonarr].map(s => new Promise(r => s.listening ? r() : s.once('listening', r))));
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); srv?.kill(); radarr.close(); sonarr.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip, timeout: 120000 }, fn);

t('förberedelse: konton, Radarr/Sonarr, önskningar', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, as: '' })).status, 200);
  tok.admin = await login('admin');
  for (const n of ['bo', 'cia']) { assert.equal((await req('/api/users', { method: 'POST', body: { name: n, password: PW } })).status, 200); tok[n] = await login(n); }
  assert.equal((await req('/api/integrations', { method: 'PUT', body: { radarrUrl: urlOf(radarr), radarrKey: 'nyckel', sonarrUrl: urlOf(sonarr), sonarrKey: 'nyckel' } })).status, 200);
  // Bo önskar en film, administratören godkänner → skickas till Radarr och Radarrs id sparas
  const r = await req('/api/requests', { method: 'POST', as: 'bo', body: { kind: 'movie', tmdbId: 329865, title: 'Arrival', year: 2016 } });
  assert.equal(r.data.status, 'pending'); S.movie = r.data.id;
  const ok = await req(`/api/requests/${S.movie}/approve`, { method: 'POST' });
  assert.equal(ok.data.status, 'sent');
  // Serien (Sonarr kräver TVDB-id från TMDB, som saknas här) och Cias film läggs direkt i databasen
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  assert.equal(db.prepare('SELECT arr_id FROM requests WHERE id=?').get(S.movie).arr_id, 7);
  const ids = Object.fromEntries(db.prepare('SELECT id, name FROM users').all().map(u => [u.name, u.id]));
  const ins = db.prepare("INSERT INTO requests(user_id,user_name,kind,tmdb_id,title,year,status,created,updated,arr_id) VALUES(?,?,?,?,?,?,'sent',?,?,?)");
  const old = Math.floor(Date.now() / 1000) - 3600;
  S.show = Number(ins.run(ids.bo, 'bo', 'show', 1399, 'Bron', 2011, old, old, null).lastInsertRowid);
  S.cia = Number(ins.run(ids.cia, 'cia', 'movie', 1, 'Cias film', 2020, old, old, 8).lastInsertRowid);
  // Seriens första avsnitt finns redan i biblioteket (titelsidan)
  const lib = Number(db.prepare("INSERT INTO libraries(name,type,path) VALUES('Serier','show',?)").run(path.join(MEDIA, 'saknas')).lastInsertRowid);
  S.showItem = Number(db.prepare("INSERT INTO items(library_id,kind,title,sort_title,year,tmdb_id,added) VALUES(?,'show','Bron','bron',2011,1399,1000)").run(lib).lastInsertRowid);
  db.prepare("INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,duration,added) VALUES(?,'episode',?,'Bron S1E1','bron s1e1',1,1,3600,1000)").run(lib, S.showItem);
  db.close();
});

t('API: var och en ser sina egna önskningar och deras status, administratören alla, barnprofilen inga', async () => {
  const mine = await req('/api/requests', { as: 'bo' });
  assert.deepEqual(mine.data.items.map(r => r.title).sort(), ['Arrival', 'Bron']); assert.equal(mine.data.all, false);
  assert.deepEqual((await req('/api/requests')).data.items.map(r => r.title).sort(), ['Arrival', 'Bron', 'Cias film']);
  const p = (await req(`/api/requests/progress?ids=${S.movie},${S.show},${S.cia}`, { as: 'bo' })).data.items;
  assert.deepEqual(Object.keys(p).map(Number).sort(), [S.movie, S.show].sort(), 'Cias önskan syns inte för Bo');
  assert.equal(p[S.movie].state, 'downloading'); assert.equal(p[S.movie].percent, 64); assert.ok(p[S.movie].eta > 700 && p[S.movie].eta < 760);
  assert.equal(p[S.movie].path, undefined, 'sökvägen i Radarr lämnas inte ut');
  assert.deepEqual([p[S.show].have, p[S.show].total, p[S.show].downloading, p[S.show].libraryId], [3, 10, 2, S.showItem]);
  assert.ok((await req('/api/requests/progress', { as: 'cia' })).data.items[S.cia]);
  assert.equal((await req('/api/requests/progress', { as: 'cia' })).data.items[S.movie], undefined);
  // Titelsidan: bara den som önskade (och administratören) får önskans id
  assert.equal((await req(`/api/items/${S.showItem}`, { as: 'bo' })).data.request, S.show);
  assert.equal((await req(`/api/items/${S.showItem}`, { as: 'cia' })).data.request, undefined);
  // Barnprofil
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Lisa', maxAge: 7 } })).status, 200);
  const k = (await req('/api/profiles')).data.profiles.find(x => x.name === 'Lisa').id;
  tok.kid = (await req('/api/profiles/switch', { method: 'POST', body: { id: k } })).data.token;
  tok.admin = await login('admin');
  assert.deepEqual((await req('/api/requests', { as: 'kid' })).data.items, []);
  assert.deepEqual((await req('/api/requests/progress', { as: 'kid' })).data.items, {});
});

async function pageAs(name, viewport) {
  const ctx = await browser.newContext({ viewport, locale: 'sv-SE', ...(viewport.width < 500 ? { isMobile: true, hasTouch: true } : {}) });
  const r = await fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, password: PW }) });
  await ctx.addCookies([{ name: 'kt', value: /kt=([0-9a-f]+)/.exec(r.headers.get('set-cookie'))[1], url: B }]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/^Failed to load resource|gstatic\.com\/(cast|eureka)/.test(m.text())) errors.push(m.text()); }); // Cast-skripten spärras av CSP utan nät
  return { ctx, page, errors };
}

for (const [w, h] of [[1280, 800], [390, 844]]) {
  t(`önskningssidan i Chrome ${w}×${h}: status för film och serie`, async () => {
    const { ctx, page, errors } = await pageAs('bo', { width: w, height: h });
    await page.goto(B + '/#/requests');
    await page.waitForSelector(`[data-dl="${S.movie}"] .dlstat`, { timeout: 15000 });
    const movie = await page.textContent(`[data-dl="${S.movie}"]`);
    assert.match(movie, /Laddas ner – 64 %, klar om 12 min/);
    assert.equal(await page.getAttribute(`[data-dl="${S.movie}"] [role=progressbar]`, 'aria-valuenow'), '64');
    await page.waitForSelector(`[data-dl="${S.show}"] .dlstat`);
    const show = await page.textContent(`[data-dl="${S.show}"]`);
    assert.match(show, /3 av 10 avsnitt klara, 2 laddas ner/);
    assert.match(show, /Säsong 2: 0 av 7 \(2 laddas ner\)/);
    assert.match(show, /Titta på det som finns/);
    assert.equal(await page.textContent('.rq-mine h2'), 'Mina önskemål');
    assert.equal(await page.locator('[data-dl]').count(), 2, 'bara Bos önskningar');
    // Ingen vågrät skrollning på telefonen
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sidan skrollar i sidled');
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `onskningar-${w}x${h}.png`), fullPage: true });
    // Seriens titelsida: "Din önskan" med avsnitten
    await page.goto(B + `/#/item/${S.showItem}`);
    await page.waitForSelector('#reqdl:not([hidden]) .dlstat', { timeout: 15000 });
    assert.match(await page.textContent('#reqdl'), /Din önskan.*Laddas ner – \d+ %.*3 av 10 avsnitt klara, 2 laddas ner/s);
    if (SHOTS) await page.locator('#reqdl').scrollIntoViewIfNeeded();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `titelsida-${w}x${h}.png`) });
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

t('administratören ser alla önskningar med status', async () => {
  const { ctx, page, errors } = await pageAs('admin', { width: 1280, height: 800 });
  await page.goto(B + '/#/requests');
  await page.waitForSelector(`[data-dl="${S.cia}"] .dlstat`, { timeout: 15000 });
  assert.equal(await page.locator('[data-dl]').count(), 3);
  assert.equal(await page.textContent('.rq-mine h2'), 'Alla önskemål');
  assert.match(await page.textContent(`[data-dl="${S.cia}"]`), /Hittades inte än – Radarr letar vidare/);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'onskningar-admin-1280x800.png'), fullPage: true });
  assert.deepEqual(errors, []);
  await ctx.close();
});
