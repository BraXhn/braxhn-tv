// Framsteg sparas på rätt profil (filmer, avsnitt, ljudböcker, poddar, e-böcker, IPTV).
// Byter någon profil i en annan flik får hela webbläsaren en ny kaka (POST /api/profiles/switch). En flik som spelar
// från före bytet skickar uid (profilen den spelar för) med framstegen; servern svarar 409 { code: 'other_profile' }
// när uid inte är den inloggade, och sparar inget. Spelaren laddar då om som den nya profilen i stället för att spela
// vidare. Utloggad (401): spelaren stoppas och inloggningen visas med ett besked. Anrop utan uid (äldre appar) som förut.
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
import { CHROME, chromium, launchChrome, installProbes } from './helpers/chrome.js';
import { epub } from './helpers/ebook-fixtures.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !hasFfmpeg ? 'ffmpeg saknas' : false;
const skipWeb = skip || (!CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : false);
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-progprof-'));
const MEDIA = path.join(ROOT, 'media');
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, browser, db, B = '';
const S = {}; // film, book, ep, ebook, adminId, pelleId, adminTok, pelleTok

async function req(p, { method = 'GET', body, token } = {}) {
  const h = { authorization: 'Bearer ' + token };
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
const login = async (app) => fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW, app }) });
const appToken = async () => (await (await login(true)).json()).token;
const webCookie = async () => /kt=([0-9a-f]+)/.exec((await login(false)).headers.get('set-cookie'))[1];
const row = (sql, ...a) => db.prepare(sql).get(...a) || null;
const filmRow = (uid) => row('SELECT position FROM progress WHERE user_id=? AND item_id=?', uid, S.film);
const bookRow = (uid) => row('SELECT position FROM book_progress WHERE user_id=? AND book_id=?', uid, S.book);
const epRow = (uid) => row('SELECT position FROM podcast_progress WHERE user_id=? AND episode_id=?', uid, S.ep);
const ebookRow = (uid) => row('SELECT percent FROM ebook_progress WHERE user_id=? AND ebook_id=?', uid, S.ebook);
const clearAll = () => { for (const t of ['progress', 'book_progress', 'podcast_progress', 'ebook_progress']) db.exec(`DELETE FROM ${t}`); };

before(async () => {
  if (skip) return;
  const films = path.join(MEDIA, 'Filmer'); fs.mkdirSync(films, { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '60',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(films, 'Kort Film (2024).mp4'));
  const bdir = path.join(MEDIA, 'Böcker', 'Testförfattaren', 'Testboken'); fs.mkdirSync(bdir, { recursive: true });
  ff('-f', 'lavfi', '-i', 'sine=f=400:r=44100:d=60', '-ac', '1', '-b:a', '64k', '-metadata', 'title=Del 1', '-metadata', 'album=Testboken',
    '-metadata', 'artist=Testförfattaren', path.join(bdir, '01.mp3'));
  const edir = path.join(MEDIA, 'Läsning', 'Anna Andersson'); fs.mkdirSync(edir, { recursive: true });
  fs.writeFileSync(path.join(edir, 'Äventyret.epub'), epub({ title: 'Äventyret', author: 'Anna Andersson',
    chapters: [1, 2, 3].map(n => ({ title: 'Kapitel ' + n, body: Array.from({ length: 40 }, (_, i) => `<p>Stycke ${i + 1} i kapitel ${n}. ${'Ord och mer ord. '.repeat(12)}</p>`).join('') })) }));
  srv = await startServer({ root: ROOT, media: MEDIA, port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  B = srv.base;
  await srv.setup();
  if (!skipWeb) browser = await launchChrome();
});
after(async () => { db?.close(); await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip }, fn);
const tw = (name, fn) => test(name, { skip: skipWeb }, fn);

t('förberedelse: film, ljudbok, poddavsnitt, e-bok och en profil till (Pelle)', async () => {
  S.adminTok = await appToken();
  for (const [name, type, dir] of [['Böcker', 'audiobook', 'Böcker'], ['Läsning', 'ebook', 'Läsning']])
    assert.equal((await req('/api/libraries', { method: 'POST', body: { name, type, path: path.join(MEDIA, dir) }, token: S.adminTok })).status, 200);
  db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const s = (await req('/api/scan', { token: S.adminTok })).data;
    if (!s.running && row("SELECT id FROM books WHERE title='Testboken'") && row("SELECT id FROM ebooks WHERE title='Äventyret'")) break;
  }
  S.film = row("SELECT id FROM items WHERE title LIKE 'Kort Film%'").id;
  S.book = row("SELECT id FROM books WHERE title='Testboken'").id;
  S.ebook = row("SELECT id FROM ebooks WHERE title='Äventyret'").id;
  const pid = db.prepare("INSERT INTO podcasts(url, title, added) VALUES('http://127.0.0.1:9/feed.xml', 'Testpodden', 0)").run().lastInsertRowid;
  S.ep = Number(db.prepare("INSERT INTO podcast_episodes(podcast_id, guid, title, duration, url, added) VALUES(?, 'g1', 'Avsnitt 1', 1200, 'http://127.0.0.1:9/a.mp3', 0)").run(pid).lastInsertRowid);
  S.adminId = row("SELECT id FROM users WHERE name='admin'").id;
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Pelle' }, token: S.adminTok })).status, 200);
  S.pelleId = (await req('/api/profiles', { token: S.adminTok })).data.profiles.find(p => p.name === 'Pelle').id;
  S.pelleTok = (await req('/api/profiles/switch', { method: 'POST', body: { id: S.pelleId }, token: await appToken() })).data.token;
  assert.ok(S.pelleTok);
});

const ENDPOINTS = () => [
  ['film', `/api/items/${S.film}/progress`, { position: 20, duration: 60 }, filmRow],
  ['ljudbok', `/api/audiobooks/book/${S.book}/progress`, { position: 20, speed: 1 }, bookRow],
  ['poddavsnitt', `/api/podcasts/episodes/${S.ep}/progress`, { position: 20 }, epRow],
  ['e-bok', `/api/ebooks/${S.ebook}/progress`, { percent: 20, locator: { ch: 0, p: 0 } }, ebookRow],
];

t('API: framsteg med en annan profils uid nekas med 409 och sparas inte på någon profil', async () => {
  clearAll();
  for (const [name, url, body, rowOf] of ENDPOINTS()) {
    // Fliken spelar för administratören, kakan (här Pelles token) hör nu till Pelle
    const r = await req(url, { method: 'POST', body: { ...body, uid: S.adminId }, token: S.pelleTok });
    assert.equal(r.status, 409, `${name}: ${JSON.stringify(r)}`);
    assert.equal(r.data?.code, 'other_profile', name);
    assert.equal(rowOf(S.pelleId), null, `${name} sparades på den nya profilen`);
    assert.equal(rowOf(S.adminId), null, `${name} sparades på den gamla profilen`);
  }
  // IPTV-filmer och -avsnitt: samma regel
  const iv = await req('/api/iptv/progress', { method: 'POST', body: { kind: 'movie', id: 1, position: 20, uid: S.adminId }, token: S.pelleTok });
  assert.equal(iv.status, 409, 'IPTV: ' + JSON.stringify(iv));
});

t('API: framsteg med rätt uid och utan uid (äldre appar) sparas som förut', async () => {
  clearAll();
  for (const [name, url, body, rowOf] of ENDPOINTS()) {
    assert.equal((await req(url, { method: 'POST', body: { ...body, uid: S.pelleId }, token: S.pelleTok })).status, 200, name + ' med rätt uid');
    assert.ok(rowOf(S.pelleId), name + ' sparades inte med rätt uid');
    assert.equal(rowOf(S.adminId), null, name);
    assert.equal((await req(url, { method: 'POST', body, token: S.adminTok })).status, 200, name + ' utan uid');
    assert.ok(rowOf(S.adminId), name + ' sparades inte utan uid');
    // uid som text (som från ett formulär) räknas som samma profil
    assert.equal((await req(url, { method: 'POST', body: { ...body, uid: String(S.adminId) }, token: S.adminTok })).status, 200, name + ' uid som text');
  }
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
/** Väntar tills fliken laddats om som Pelle och ger { who, toast } */
async function reloadedAsPelle(p) {
  await p.waitForFunction(async () => { try { const c = await import('/m/js/core.js'); return c.me?.name === 'Pelle'; } catch { return false; } }, null, { timeout: 20000, polling: 300 });
  await sleep(800);
  return p.evaluate(() => ({ toast: document.querySelector('#toast')?.textContent || '', vid: !!document.querySelector('#vid'), hash: location.hash }));
}
function progressLog(p) {
  const sent = [];
  p.on('request', r => { if (/\/progress$/.test(r.url()) && r.method() === 'POST') sent.push(JSON.parse(r.postData() || '{}')); });
  return sent;
}

tw('film: profilen byts i en annan flik – nästa framsteg sparas inte på den nya profilen, fliken laddas om som den', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage(), sent = progressLog(p);
  await p.goto(B + '/#/item/' + S.film);
  await p.waitForSelector('#main h1', { timeout: 15000 });
  await installProbes(p);
  const f = await p.evaluate(async (id) => { window.__L.play(id, 0); return window.__frame(t => t > 2, 30000); }, S.film);
  assert.ok(f.ms != null, `filmen startade inte: ${f.state}`);
  await p.evaluate(() => document.querySelector('#vid').pause()); // paus: framsteget skickas
  await sleep(800);
  assert.ok(sent.length && sent.at(-1).uid === S.adminId, 'framsteget har spelarens profil (uid): ' + JSON.stringify(sent));
  assert.ok(filmRow(S.adminId), 'förutsättning: framsteget sparas för administratören');
  db.exec('DELETE FROM progress');
  const p2 = await switchInOtherTab(ctx);
  await p.evaluate(() => document.querySelector('#vid').play());
  await sleep(500);
  await p.evaluate(() => document.querySelector('#vid')?.pause());
  await sleep(1500);
  assert.equal(filmRow(S.pelleId), null, 'filmen från den första fliken sparades på den nya profilen (Pelle)');
  assert.equal(filmRow(S.adminId), null);
  const r = await reloadedAsPelle(p);
  assert.equal(r.vid, false, 'filmen spelar vidare i fliken som hör till den gamla profilen');
  assert.match(r.toast, /annan flik|another tab/i, `inget besked om profilbytet (toast: "${r.toast}")`);
  await p2.close(); await ctx.close();
});

tw('ljudbok: profilen byts i en annan flik – positionen sparas inte på den nya profilen, fliken laddas om', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage(), sent = progressLog(p);
  await p.goto(B + '/#/book/' + S.book);
  await p.waitForSelector('#bp', { timeout: 15000 });
  await p.click('#bp');
  await p.waitForFunction(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused && el.currentTime > 6; }, null, { timeout: 30000 });
  await p.click('#mplay'); // paus: positionen sparas
  await sleep(800);
  assert.ok(sent.length && sent.at(-1).uid === S.adminId, 'positionen har spelarens profil (uid): ' + JSON.stringify(sent));
  db.exec('DELETE FROM book_progress');
  const p2 = await switchInOtherTab(ctx);
  await p.bringToFront();
  await p.click('#mplay');
  await p.waitForFunction(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused; }, null, { timeout: 15000 });
  await sleep(1500);
  await p.click('#mplay').catch(() => {});
  await sleep(1500);
  assert.equal(bookRow(S.pelleId), null, 'boken från den första fliken sparades på den nya profilen (Pelle)');
  const r = await reloadedAsPelle(p);
  const playing = await p.evaluate(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused; });
  assert.equal(playing, false, 'boken spelar vidare efter profilbytet');
  assert.match(r.toast, /annan flik|another tab/i, `inget besked om profilbytet (toast: "${r.toast}")`);
  await p2.close(); await ctx.close();
});

tw('e-bok: läsaren sparar med uid, och efter ett profilbyte i en annan flik sparas inget på den nya profilen', async () => {
  clearAll();
  const ctx = await browserCtx(), p = await ctx.newPage(), sent = progressLog(p);
  await p.goto(B + '/#/read/' + S.ebook);
  await p.waitForSelector('#rdpos', { timeout: 20000 });
  await sleep(1500);
  const next = () => p.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
  await next(); await sleep(2500);
  assert.ok(sent.length && sent.at(-1).uid === S.adminId, 'läsaren skickar profilen (uid): ' + JSON.stringify(sent));
  db.exec('DELETE FROM ebook_progress');
  const p2 = await switchInOtherTab(ctx);
  await p.bringToFront();
  await next(); await sleep(2500);
  assert.equal(ebookRow(S.pelleId), null, 'läspositionen från den första fliken sparades på den nya profilen (Pelle)');
  const r = await reloadedAsPelle(p);
  assert.match(r.toast, /annan flik|another tab/i, `inget besked om profilbytet (toast: "${r.toast}")`);
  await p2.close(); await ctx.close();
});

tw('utloggad mitt i filmen: framsteget får 401, filmen stoppas och inloggningen visas med ett besked', async () => {
  const ctx = await browserCtx(), p = await ctx.newPage();
  await p.goto(B + '/#/item/' + S.film);
  await p.waitForSelector('#main h1', { timeout: 15000 });
  await installProbes(p);
  const f = await p.evaluate(async (id) => { window.__L.play(id, 0); return window.__frame(t => t > 1.5, 30000); }, S.film);
  assert.ok(f.ms != null, `filmen startade inte: ${f.state}`);
  // Alla andra inloggningar tas bort (som "Logga ut alla andra enheter" på en annan enhet)
  const rv = await srv.req('/api/me/sessions/revoke-others', { method: 'POST', headers: { origin: B } });
  assert.equal(rv.status, 200, 'förutsättning: de andra enheterna loggades ut');
  // Bara framsteget (och kontrollen /api/status) når servern: det är framstegets 401 som ska märkas,
  // inte ett annat anrop i bakgrunden som råkar komma först
  await p.route('**/api/**', (rt) => /\/progress$|\/api\/status$/.test(rt.request().url()) ? rt.continue() : rt.abort());
  await p.evaluate(() => document.querySelector('#vid').pause()); // framsteget skickas och får 401
  await p.waitForFunction(() => location.hash.startsWith('#/login'), null, { timeout: 10000 }).catch(() => {});
  const r = await p.evaluate(() => ({ hash: location.hash, vid: !!document.querySelector('#vid'), toast: document.querySelector('#toast')?.textContent || '' }));
  assert.equal(r.vid, false, 'filmen finns kvar fast användaren är utloggad');
  assert.match(r.hash, /^#\/login/, 'inloggningen visas inte');
  assert.match(r.toast, /loggats ut|signed out/i, `inget besked om varför (toast: "${r.toast}")`);
  await ctx.close();
});

// ---------- profilbyte i samma flik (profilväljaren, #/profiles) ----------
// Spelarna stoppas och deras sista sparning väntas in innan bytet skickas – annars går den med den nya profilens kaka
// och nekas med 409 (uid/X-Profile), och det man sett sedan förra sparningen försvinner. Två vägar: som vanligt via
// #/profiles (route() stänger spelarna redan där) och med profilväljaren ritad medan spelaren är kvar – då är det
// stoppet i login.js som måste spara före bytet (filmens sista sparning gick förut med sendBeacon efter bytet).
function conflicts(p) {
  const bad = [];
  p.on('response', r => { if (r.status() === 409) bad.push(r.request().method() + ' ' + new URL(r.url()).pathname); });
  return bad;
}
/** Byter till Pelle i profilväljaren och ger spelarens position precis innan */
async function switchHere(p, posOf, direct) {
  const pos = await p.evaluate(posOf);
  if (direct) await p.evaluate(async () => { const lz = await import('/m/js/lazy.js'); await lz.need('views/login.js'); await (await import('/m/js/core.js')).views.profiles(); });
  else await p.evaluate(() => { location.hash = '#/profiles'; });
  await p.waitForSelector(`[data-pid="${S.pelleId}"]`, { state: 'attached', timeout: 15000 });
  await p.evaluate((id) => document.querySelector(`[data-pid="${id}"]`).click(), S.pelleId); // spelaren kan ligga över
  await p.waitForFunction(async () => { try { const c = await import('/m/js/core.js'); return c.me?.name === 'Pelle'; } catch { return false; } }, null, { timeout: 20000, polling: 200 });
  await sleep(1500);
  return pos;
}

for (const [way, direct] of [['via profilväljaren', false], ['profilväljaren ritad medan den spelar', true]]) {
  tw(`profilbyte i samma flik mitt i en film (${way}): positionen sparas på den gamla profilen, inget 409`, async () => {
    clearAll();
    const ctx = await browserCtx(), p = await ctx.newPage(), bad = conflicts(p);
    await p.goto(B + '/#/item/' + S.film);
    await p.waitForSelector('#main h1', { timeout: 15000 });
    await installProbes(p);
    const f = await p.evaluate(async (id) => { window.__L.play(id, 0); return window.__frame(t => t > 6, 30000); }, S.film);
    assert.ok(f.ms != null, `filmen startade inte: ${f.state}`);
    db.exec('DELETE FROM progress'); // bara det som sparas vid bytet räknas
    const pos = await switchHere(p, () => document.querySelector('#vid')?.currentTime || 0, direct);
    assert.ok(pos > 5, 'förutsättning: filmen spelade: ' + pos);
    const r = filmRow(S.adminId);
    assert.ok(r, 'filmens position sparades inte på den gamla profilen');
    assert.ok(Math.abs(r.position - pos) < 3, `fel position sparad: ${r.position} (spelaren stod på ${pos.toFixed(1)})`);
    assert.equal(filmRow(S.pelleId), null, 'filmen sparades på den nya profilen');
    assert.deepEqual(bad, [], 'servern svarade 409');
    assert.equal(await p.evaluate(() => !!document.querySelector('#vid')), false, 'filmen spelar vidare efter bytet');
    await ctx.close();
  });

  tw(`profilbyte i samma flik mitt i en ljudbok (${way}): platsen sparas på den gamla profilen, inget 409`, async () => {
    clearAll();
    const ctx = await browserCtx(), p = await ctx.newPage(), bad = conflicts(p);
    await p.goto(B + '/#/book/' + S.book);
    await p.waitForSelector('#bp', { timeout: 15000 });
    await p.click('#bp');
    await p.waitForFunction(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused && el.currentTime > 8; }, null, { timeout: 30000 });
    db.exec('DELETE FROM book_progress');
    const pos = await switchHere(p, () => document.querySelector('#maudio')?.currentTime || 0, direct);
    const r = bookRow(S.adminId);
    assert.ok(r, 'ljudbokens plats sparades inte på den gamla profilen');
    assert.ok(Math.abs(r.position - pos) < 3, `fel plats sparad: ${r.position} (spelaren stod på ${pos.toFixed(1)})`);
    assert.equal(bookRow(S.pelleId), null, 'boken sparades på den nya profilen');
    assert.deepEqual(bad, [], 'servern svarade 409');
    assert.equal(await p.evaluate(() => { const el = document.querySelector('#maudio'); return !!el && !el.paused; }), false, 'boken spelar vidare efter bytet');
    await ctx.close();
  });
}
