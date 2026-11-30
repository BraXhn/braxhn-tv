// Musikfältet i riktig Chrome (web/js/audio.js ↔ audioengine.js):
// 1. Spolning medan musiken är pausad i ljudmotorn (Föregående, mediatangenterna, mediesessionens seekto) visar den nya
//    tiden direkt – tiden, linjen och skärmläsarens värde – inte förra tiden tills man trycker Spela.
// 2. Första låten efter att sidan laddats följer inställningen: glapplöst och övertoning av = ljudelementet spelar,
//    både första gången (inget sparat i webbläsaren) och när inställningen finns sparad sedan förra besöket.
// Hoppas över om ffmpeg eller Playwright saknas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';
import { clearMusicQueue } from './helpers/musicqueue.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
const skip = !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-mpause-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv, browser, tok = '', cookie = '', albumId = 0;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function req(p, { method = 'GET', body } = {}) {
  const h = { authorization: 'Bearer ' + tok };
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
const login = async (app) => fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW, app }) });

before(async () => {
  if (skip) return;
  const dir = path.join(MEDIA, 'Musik', 'Testaren', 'Paus');
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < 3; i++) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=f=${330 + i * 50}:r=44100:d=30`, '-ac', '1', '-c:a', 'flac',
    '-metadata', `title=Paus ${i + 1}`, '-metadata', 'artist=Testaren', '-metadata', 'album=Paus', '-metadata', `track=${i + 1}`, path.join(dir, `0${i + 1} Paus ${i + 1}.flac`)]);
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '',
      WATCH_FILES: '0', MUSIC_SONIC: '0', MUSIC_LOUDNESS: '0' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome' } : {});
});
after(async () => { await browser?.close(); srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });
const tw = (name, fn) => test(name, { skip }, fn);

tw('förberedelse: konto och ett musikbibliotek med tre låtar', async () => {
  assert.equal((await fetch(B + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW }) })).status, 200);
  tok = (await (await login(true)).json()).token;
  cookie = /kt=([0-9a-f]+)/.exec((await login(false)).headers.get('set-cookie'))[1];
  assert.equal((await req('/api/libraries', { method: 'POST', body: { name: 'Musik', type: 'music', path: path.join(MEDIA, 'Musik') } })).status, 200);
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const r = (await req('/api/scan')).data;
    if (!r.running && r.last && db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n === 3) break;
  }
  albumId = db.prepare('SELECT id FROM albums').get()?.id;
  db.close();
  assert.ok(albumId, 'albumet skannat');
});

async function open(ctx) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(B + '/#/album/' + albumId);
  await page.waitForSelector('tr[data-ti="0"]');
  await page.evaluate(async () => { window.__ae = await import('/m/js/audioengine.js'); window.__au = await import('/m/js/audio.js'); });
  return { page, errors };
}
async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, bypassCSP: true });
  await ctx.addCookies([{ name: 'kt', value: cookie, url: B }]);
  return ctx;
}
const bar = (page) => page.evaluate(() => ({ curt: document.querySelector('#mcurt').textContent, now: document.querySelector('#mtrack').getAttribute('aria-valuenow'),
  fill: parseFloat(document.querySelector('#mfill').style.width), pos: window.__au.M.audio.currentTime, engine: window.__ae.debugState().on, paused: window.__au.M.audio.paused }));

tw('pausad i ljudmotorn: Föregående, mediatangenten och mediesessionens seekto visar den nya tiden direkt', async () => {
  await req('/api/me/listening', { method: 'PUT', body: { normMode: 'off', gapless: true, crossfade: 0 } });
  await clearMusicQueue(req);
  const ctx = await newContext(), { page, errors } = await open(ctx);
  await page.click('tr[data-ti="0"]');
  await page.waitForFunction(() => window.__ae.debugState().on && !window.__ae.E.paused && window.__au.M.audio.currentTime > 5, null, { timeout: 30000 });
  await page.click('#mplay'); // paus vid drygt 5 s
  await page.waitForFunction(() => window.__au.M.audio.paused);
  await sleep(400);
  let b = await bar(page);
  assert.ok(b.engine && b.paused && b.pos > 5, 'motorn spelade och är pausad: ' + JSON.stringify(b));

  // Föregående (mer än 3 s in): till början av låten
  await page.click('#mprev');
  await sleep(400);
  b = await bar(page);
  assert.ok(b.pos < 0.1, 'positionen flyttad: ' + b.pos);
  assert.deepEqual([b.curt, b.now, b.fill], ['0:00', '0', 0], 'fältet visar början: ' + JSON.stringify(b));

  // Mediesessionens seekto (samma väg som handlaren: seekTo) och mediatangenten Spola framåt (30 s → slutet av låten)
  await page.evaluate(() => window.__au.seekTo(12));
  await sleep(400);
  b = await bar(page);
  assert.deepEqual([b.curt, b.now], ['0:12', '12'], 'seekto: ' + JSON.stringify(b));
  assert.ok(Math.abs(b.fill - 40) < 1, 'linjen vid 12 av 30 s: ' + b.fill);
  await page.keyboard.press('MediaTrackPrevious'); // samma som Föregående
  await sleep(400);
  b = await bar(page);
  assert.deepEqual([b.curt, b.now, b.engine, b.paused], ['0:00', '0', true, true], 'mediatangenten Föregående: ' + JSON.stringify(b));
  assert.deepEqual(errors, []);
  await ctx.close();
});

async function firstTrack(ctx) {
  const { page, errors } = await open(ctx);
  const t0 = Date.now();
  await page.click('tr[data-ti="0"]');
  await page.waitForFunction(() => { const el = document.querySelector('#maudio'); return window.__ae.debugState().on ? !window.__ae.E.paused : !!el && !el.paused && el.currentTime > 0.05; }, null, { timeout: 30000 });
  const ms = Date.now() - t0;
  await sleep(500);
  const st = await page.evaluate(() => ({ engine: window.__ae.debugState().on, el: !document.querySelector('#maudio').paused, gapless: window.__ae.E.prefs.gapless, crossfade: window.__ae.E.prefs.crossfade }));
  await page.click('#mx').catch(() => {});
  return { st, ms, errors, page };
}

tw('glapplöst och övertoning av: första låten efter laddning spelas av ljudelementet (utan och med sparad inställning)', async (tc) => {
  await req('/api/me/listening', { method: 'PUT', body: { normMode: 'off', gapless: false, crossfade: 0 } });
  await clearMusicQueue(req);
  const ctx = await newContext();
  // Första besöket: inget sparat i webbläsaren
  let r = await firstTrack(ctx);
  assert.deepEqual(r.st, { engine: false, el: true, gapless: false, crossfade: 0 }, 'första besöket: ' + JSON.stringify(r.st));
  tc.diagnostic(`start första besöket: ${r.ms} ms`);
  assert.ok(r.ms < 3000, 'starten fördröjs inte märkbart: ' + r.ms + ' ms');
  assert.deepEqual(r.errors, []);
  await r.page.close();
  await clearMusicQueue(req);
  // Nästa besök (ny sida, samma webbläsare): inställningen finns sparad sedan förra gången
  r = await firstTrack(ctx);
  assert.deepEqual(r.st, { engine: false, el: true, gapless: false, crossfade: 0 }, 'andra besöket: ' + JSON.stringify(r.st));
  tc.diagnostic(`start andra besöket: ${r.ms} ms`);
  assert.ok(r.ms < 3000, 'starten fördröjs inte: ' + r.ms + ' ms');
  assert.deepEqual(r.errors, []);
  await ctx.close();
});
