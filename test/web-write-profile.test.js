// Ändringar från en flik från före ett profilbyte hamnar inte på fel profil: betyg, "sedd", Min lista, ljudbokens och
// e-bokens bokmärken, spelade låtar och musikkön.
// Byter någon profil i en annan flik får hela webbläsaren en ny kaka. Webben skickar sin profil i rubriken X-Profile på
// alla ändrande anrop (api() i web/js/core.js, musikspelarens egna anrop i web/js/audio.js); servern svarar
// 409 { code: 'other_profile' } och ändrar inget när rubriken inte är den inloggade profilen (server/http/router.js), och
// fliken laddas om som den nya profilen. Musikkön har dessutom uid i kroppen (server/musicqueue.js). Utan rubrik
// (apparna) som förut. Samma regel för framstegen: test/web-progress-profile.test.js.
// API-delen kräver ffmpeg, webbläsardelen även Google Chrome och Playwright.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome } from './helpers/chrome.js';
import { epub } from './helpers/ebook-fixtures.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !hasFfmpeg ? 'ffmpeg saknas' : false;
const skipWeb = skip || (!CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : false);
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-writeprof-'));
const MEDIA = path.join(ROOT, 'media');
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, browser, db, B = '';
const S = {}; // film, book, ebook, album, tracks, adminId, pelleId, adminTok, pelleTok

async function req(p, { method = 'GET', body, token, profile } = {}) {
  const h = { authorization: 'Bearer ' + token };
  if (body !== undefined) h['content-type'] = 'application/json';
  if (profile != null) h['x-profile'] = String(profile);
  const r = await fetch(B + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
const login = async (app) => fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW, app }) });
const appToken = async () => (await (await login(true)).json()).token;
const webCookie = async () => /kt=([0-9a-f]+)/.exec((await login(false)).headers.get('set-cookie'))[1];
const count = (sql, ...a) => db.prepare(sql).get(...a).n;
// Vad varje profil har sparat
const saved = {
  betyg: (uid) => count('SELECT COUNT(*) AS n FROM item_ratings WHERE user_id=? AND item_id=?', uid, S.film),
  sedd: (uid) => count('SELECT COUNT(*) AS n FROM progress WHERE user_id=? AND item_id=? AND watched=1', uid, S.film),
  'Min lista': (uid) => count('SELECT COUNT(*) AS n FROM watchlist WHERE user_id=? AND item_id=?', uid, S.film),
  'ljudbokens bokmärke': (uid) => count('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id=? AND book_id=?', uid, S.book),
  'e-bokens bokmärke': (uid) => count('SELECT COUNT(*) AS n FROM ebook_marks WHERE user_id=? AND ebook_id=?', uid, S.ebook),
  'spelad låt': (uid) => count('SELECT COUNT(*) AS n FROM track_plays WHERE user_id=?', uid),
  musikkön: (uid) => count('SELECT COUNT(*) AS n FROM music_queue WHERE user_id=?', uid),
};
const clearAll = () => { for (const t of ['item_ratings', 'progress', 'watchlist', 'bookmarks', 'ebook_marks', 'track_plays', 'music_queue']) db.exec(`DELETE FROM ${t}`); };

before(async () => {
  if (skip) return;
  const films = path.join(MEDIA, 'Filmer'); fs.mkdirSync(films, { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '20',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(films, 'Kort Film (2024).mp4'));
  const bdir = path.join(MEDIA, 'Böcker', 'Testförfattaren', 'Testboken'); fs.mkdirSync(bdir, { recursive: true });
  ff('-f', 'lavfi', '-i', 'sine=f=400:r=44100:d=30', '-ac', '1', '-b:a', '64k', '-metadata', 'title=Del 1', '-metadata', 'album=Testboken',
    '-metadata', 'artist=Testförfattaren', path.join(bdir, '01.mp3'));
  const edir = path.join(MEDIA, 'Läsning', 'Anna Andersson'); fs.mkdirSync(edir, { recursive: true });
  fs.writeFileSync(path.join(edir, 'Äventyret.epub'), epub({ title: 'Äventyret', author: 'Anna Andersson',
    chapters: [1, 2].map(n => ({ title: 'Kapitel ' + n, body: `<p>Stycke i kapitel ${n}. ${'Ord och mer ord. '.repeat(20)}</p>` })) }));
  const mdir = path.join(MEDIA, 'Musik', 'Testaren', 'Lugna'); fs.mkdirSync(mdir, { recursive: true });
  for (let i = 0; i < 2; i++) ff('-f', 'lavfi', '-i', `sine=f=${330 + i * 50}:r=44100:d=30`, '-ac', '1', '-c:a', 'flac', '-metadata', `title=Lugna ${i + 1}`,
    '-metadata', 'artist=Testaren', '-metadata', 'album=Lugna', '-metadata', `track=${i + 1}`, path.join(mdir, `0${i + 1} Lugna ${i + 1}.flac`));
  srv = await startServer({ root: ROOT, media: MEDIA, port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none', MUSIC_SONIC: '0', MUSIC_LOUDNESS: '0' } });
  B = srv.base;
  await srv.setup();
  if (!skipWeb) browser = await launchChrome();
});
after(async () => { db?.close(); await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip }, fn);
const tw = (name, fn) => test(name, { skip: skipWeb }, fn);

t('förberedelse: film, ljudbok, e-bok, musik och en profil till (Pelle)', async () => {
  S.adminTok = await appToken();
  for (const [name, type, dir] of [['Böcker', 'audiobook', 'Böcker'], ['Läsning', 'ebook', 'Läsning'], ['Musik', 'music', 'Musik']])
    assert.equal((await req('/api/libraries', { method: 'POST', body: { name, type, path: path.join(MEDIA, dir) }, token: S.adminTok })).status, 200);
  db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const row = (sql) => db.prepare(sql).get() || null;
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const s = (await req('/api/scan', { token: S.adminTok })).data;
    if (!s.running && row("SELECT id FROM books WHERE title='Testboken'") && row("SELECT id FROM ebooks WHERE title='Äventyret'") && count('SELECT COUNT(*) AS n FROM tracks') === 2) break;
  }
  S.film = row("SELECT id FROM items WHERE title LIKE 'Kort Film%'").id;
  S.book = row("SELECT id FROM books WHERE title='Testboken'").id;
  S.ebook = row("SELECT id FROM ebooks WHERE title='Äventyret'").id;
  S.album = row("SELECT id FROM albums WHERE title='Lugna'").id;
  S.tracks = db.prepare('SELECT id FROM tracks ORDER BY track_no').all().map(r => r.id);
  S.adminId = row("SELECT id FROM users WHERE name='admin'").id;
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Pelle' }, token: S.adminTok })).status, 200);
  S.pelleId = (await req('/api/profiles', { token: S.adminTok })).data.profiles.find(p => p.name === 'Pelle').id;
  S.pelleTok = (await req('/api/profiles/switch', { method: 'POST', body: { id: S.pelleId }, token: await appToken() })).data.token;
  assert.ok(S.pelleTok);
  await req('/api/me/listening', { method: 'PUT', body: { normMode: 'off', gapless: true, crossfade: 0 }, token: S.adminTok });
});

const WRITES = () => [
  ['betyg', 'PUT', `/api/items/${S.film}/rating`, { rating: 4 }],
  ['sedd', 'POST', `/api/items/${S.film}/watched`, { watched: true }],
  ['Min lista', 'POST', `/api/items/${S.film}/watchlist`, { add: true }],
  ['ljudbokens bokmärke', 'POST', `/api/audiobooks/book/${S.book}/bookmarks`, { position: 12, note: 'Här' }],
  ['e-bokens bokmärke', 'POST', `/api/ebooks/${S.ebook}/marks`, { kind: 'bookmark', locator: { ch: 0, start: 0, end: 5 }, text: 'Styck' }],
  ['spelad låt', 'POST', `/api/music/tracks/${S.tracks?.[0]}/played`, {}],
  ['musikkön', 'PUT', '/api/me/queue', { ids: S.tracks, idx: 0, pos: 1 }],
];

t('API: ändringar med en annan profil i X-Profile nekas med 409 other_profile och sparas inte på någon profil', async () => {
  clearAll();
  for (const [name, method, url, body] of WRITES()) {
    // Fliken visar administratören, inloggningen (här Pelles token) hör nu till Pelle
    const r = await req(url, { method, body, token: S.pelleTok, profile: S.adminId });
    assert.equal(r.status, 409, `${name}: ${JSON.stringify(r)}`);
    assert.equal(r.data?.code, 'other_profile', name);
    assert.equal(saved[name](S.pelleId), 0, `${name} sparades på den nya profilen`);
    assert.equal(saved[name](S.adminId), 0, `${name} sparades på den gamla profilen`);
  }
  // Borttagning går inte heller igenom: Pelles kö finns kvar
  assert.equal((await req('/api/me/queue', { method: 'PUT', body: { ids: S.tracks, idx: 0 }, token: S.pelleTok })).status, 200);
  assert.equal((await req('/api/me/queue', { method: 'DELETE', token: S.pelleTok, profile: S.adminId })).status, 409);
  assert.equal(saved.musikkön(S.pelleId), 1, 'Pelles kö togs bort från en flik som visar administratören');
  clearAll();
});

t('API: musikkön med en annan profils uid i kroppen svarar 409 med code other_profile (inte bara 409)', async () => {
  clearAll();
  const r = await req('/api/me/queue', { method: 'PUT', body: { uid: S.adminId, ids: S.tracks, idx: 0 }, token: S.pelleTok });
  assert.equal(r.status, 409);
  assert.equal(r.data?.code, 'other_profile', JSON.stringify(r.data));
  assert.equal(saved.musikkön(S.pelleId), 0);
});

t('API: med rätt profil och utan rubrik (apparna) sparas som förut, och utloggning släpps igenom', async () => {
  clearAll();
  for (const [name, method, url, body] of WRITES()) {
    assert.equal((await req(url, { method, body, token: S.pelleTok, profile: S.pelleId })).status, 200, name + ' med rätt profil');
    assert.equal(saved[name](S.pelleId), 1, name + ' sparades inte med rätt profil');
    assert.equal((await req(url, { method, body, token: S.adminTok })).status, 200, name + ' utan rubrik');
    assert.equal(saved[name](S.adminId), 1, name + ' sparades inte utan rubrik');
  }
  // Läsningar bryr sig inte om rubriken
  assert.equal((await req('/api/watchlist', { token: S.pelleTok, profile: S.adminId })).status, 200);
  // Utloggning gäller hela webbläsaren: den gamla fliken får logga ut
  const tok = await appToken();
  assert.equal((await req('/api/logout', { method: 'POST', token: tok, profile: S.pelleId })).status, 200);
  assert.equal((await req('/api/me/queue', { token: tok })).status, 401, 'utloggningen gick inte igenom');
  clearAll();
});

// ---------- webbläsaren: två flikar i samma webbläsare ----------
async function browserCtx() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addCookies([{ name: 'kt', value: await webCookie(), url: B }]);
  return ctx;
}
/** Byter profil i en annan flik (samma kaka) – som profilväljaren gör */
async function switchInOtherTab(ctx) {
  const p2 = await ctx.newPage();
  await p2.goto(B + '/#/');
  await p2.waitForFunction(() => !!document.querySelector('#main'), null, { timeout: 15000 });
  const st = await p2.evaluate(async (id) => (await fetch('/api/profiles/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).status, S.pelleId);
  assert.equal(st, 200, 'förutsättning: profilbytet i den andra fliken');
  return p2;
}
const meName = (p) => p.evaluate(async () => { try { return (await import('/m/js/core.js')).me?.name || ''; } catch { return ''; } });
/** Väntar tills fliken laddats om som Pelle och ger beskedet */
async function reloadedAsPelle(p) {
  await p.waitForFunction(async () => { try { const c = await import('/m/js/core.js'); return c.me?.name === 'Pelle'; } catch { return false; } }, null, { timeout: 15000, polling: 300 })
    .catch(() => {});
  await sleep(800);
  return { who: await meName(p), toast: await p.evaluate(() => document.querySelector('#toast')?.textContent || '') };
}
function writeLog(p) {
  const sent = [];
  p.on('request', r => { if (!['GET', 'HEAD'].includes(r.method()) && r.url().includes('/api/')) sent.push({ url: r.url().replace(B, ''), profile: r.headers()['x-profile'] }); });
  return sent;
}

const ITEM_ACTIONS = [
  ['Min lista', (p) => p.click('#wl')],
  ['sedd', (p) => p.click('#seen')],
  ['betyg', async (p) => { await p.focus('#myrate'); await p.keyboard.press('4'); }],
];
for (const [name, doIt] of ITEM_ACTIONS) {
  tw(`${name}: profilen byts i en annan flik – klicket i den gamla fliken sparas inte på den nya profilen, fliken laddas om`, async () => {
    clearAll();
    const ctx = await browserCtx(), p = await ctx.newPage(), sent = writeLog(p);
    await p.goto(B + '/#/item/' + S.film);
    await p.waitForSelector('#wl', { timeout: 15000 });
    const p2 = await switchInOtherTab(ctx);
    await p.bringToFront();
    await doIt(p);
    const r = await reloadedAsPelle(p);
    assert.ok(sent.some(x => x.profile === String(S.adminId)), 'ändringen skickades utan fliken profil (X-Profile): ' + JSON.stringify(sent));
    assert.equal(saved[name](S.pelleId), 0, `${name} från den gamla fliken sparades på den nya profilen (Pelle)`);
    assert.equal(saved[name](S.adminId), 0);
    assert.equal(r.who, 'Pelle', 'fliken laddades inte om som den nya profilen');
    assert.match(r.toast, /annan flik|another tab/i, `inget besked om profilbytet (toast: "${r.toast}")`);
    await p2.close(); await ctx.close();
  });
}

tw('ljudbokens bokmärke via api(): rubriken skickas och inget sparas på den nya profilen', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage();
  await p.goto(B + '/#/book/' + S.book);
  await p.waitForSelector('#bp', { timeout: 15000 });
  const p2 = await switchInOtherTab(ctx);
  await p.bringToFront();
  await p.evaluate((id) => import('/m/js/core.js').then(c => c.api(`/audiobooks/book/${id}/bookmarks`, { method: 'POST', body: { position: 5, note: 'x' } })).catch(() => {}), S.book);
  const r = await reloadedAsPelle(p);
  assert.equal(saved['ljudbokens bokmärke'](S.pelleId), 0, 'bokmärket sparades på den nya profilen');
  assert.equal(r.who, 'Pelle');
  await p2.close(); await ctx.close();
});

const playing = (p) => p.waitForFunction(() => { const M = window.__au?.M; return !!M?.cur?.id && M.audio && !M.audio.paused && M.audio.currentTime > 1; }, null, { timeout: 30000 });

tw('musikkön: profilen byts i en annan flik – kön sparas inte på den nya profilen, musiken stannar och fliken laddas om', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage(), sent = writeLog(p);
  await p.goto(B + '/#/album/' + S.album);
  await p.waitForSelector('tr[data-ti="0"]', { timeout: 15000 });
  await p.evaluate(async () => { window.__au = await import('/m/js/audio.js'); });
  await p.click('tr[data-ti="0"]');
  await playing(p);
  await sleep(1300); // låtbytet sparas efter en sekund
  assert.equal(saved.musikkön(S.adminId), 1, 'förutsättning: kön sparas för administratören');
  db.exec('DELETE FROM music_queue'); db.exec('DELETE FROM track_plays');
  const p2 = await switchInOtherTab(ctx);
  await p.bringToFront();
  await p.click('#mnext'); // nästa låt: spelad låt + kön sparas
  const r = await reloadedAsPelle(p);
  assert.ok(sent.some(x => x.url === '/api/me/queue' && x.profile === String(S.adminId)), 'kön skickades utan profil: ' + JSON.stringify(sent));
  assert.equal(saved.musikkön(S.pelleId), 0, 'kön från den gamla fliken sparades på den nya profilen (Pelle)');
  assert.equal(saved['spelad låt'](S.pelleId), 0, 'låten räknades som spelad av den nya profilen (Pelle)');
  assert.equal(r.who, 'Pelle', 'fliken laddades inte om som den nya profilen');
  const still = await p.evaluate(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused; });
  assert.equal(still, false, 'musiken spelar vidare efter profilbytet');
  assert.match(r.toast, /annan flik|another tab/i, `inget besked om profilbytet (toast: "${r.toast}")`);
  await p2.close(); await ctx.close();
});

tw('profilbyte i samma flik medan musiken spelar: ingen omladdning och inget besked om en annan flik', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage();
  await p.goto(B + '/#/album/' + S.album);
  await p.waitForSelector('tr[data-ti="0"]', { timeout: 15000 });
  await p.evaluate(async () => { window.__au = await import('/m/js/audio.js'); });
  await p.click('tr[data-ti="0"]');
  await playing(p);
  await p.evaluate(() => { window.__same = 1; location.hash = '#/profiles'; });
  await p.waitForSelector(`[data-pid="${S.pelleId}"]`, { timeout: 15000 });
  await p.click(`[data-pid="${S.pelleId}"]`);
  await p.waitForFunction(async () => (await import('/m/js/core.js')).me?.name === 'Pelle', null, { timeout: 15000, polling: 200 });
  await sleep(2500);
  const r = await p.evaluate(() => ({ same: window.__same === 1, toast: document.querySelector('#toast')?.textContent || '' }));
  assert.equal(r.same, true, 'fliken laddades om efter ett profilbyte i samma flik');
  assert.doesNotMatch(r.toast, /annan flik|another tab/i, 'fel besked: ' + r.toast);
  assert.equal(saved.musikkön(S.pelleId), 0, 'administratörens kö sparades på Pelle');
  await ctx.close();
});
