// "Tittar du fortfarande?" i Windows-appens inbyggda spelare (mpv), sett från webben i riktig Chrome med appens user
// agent och en låtsad värdapp (window.chrome.webview): nästa avsnitt som startar av sig självt i mpv (native-ended,
// native-next med auto från appens nedräkning) räknas, aktivitet i mpv:s fönster (native-activity) nollställer
// räkningen, och när frågan ska komma stängs mpv och frågan visas på sidan i stället för att nästa avsnitt startar.
// Kontots val: stillWatching = 2, nästa avsnitt direkt. Kräver Chrome, Playwright och ffmpeg (korta testavsnitt).
// SHOTS=<mapp> sparar en skärmbild av frågan.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : !hasFfmpeg ? 'ffmpeg saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-winstill-'));
const WIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0 BraXhnTV-Windows/1.6.0';
const N_EPS = 4;
const SHOTS = process.env.SHOTS || '';
let srv, browser, eps = [];

before(async () => {
  if (skip) return;
  const dir = path.join(ROOT, 'media', 'Serier', 'Natserien', 'Season 1'); fs.mkdirSync(dir, { recursive: true });
  // MKV med AC-3: webbläsaren kan inte ta den direkt, mpv kan (servern skickar originalfilen)
  for (let e = 1; e <= N_EPS; e++) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-ac', '2', path.join(dir, `Natserien S01E0${e}.mkv`)]);
  fs.mkdirSync(path.join(ROOT, 'media', 'Filmer'), { recursive: true });
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  await srv.setup();
  const lib = await srv.req('/api/libraries', { method: 'POST', body: { name: 'Serier', type: 'show', path: path.join(ROOT, 'media', 'Serier') } });
  assert.equal(lib.status, 200, JSON.stringify(lib.data));
  for (let i = 0; i < 300; i++) {
    await new Promise(r => setTimeout(r, 500));
    const s = (await srv.req('/api/scan')).data;
    if (!s.running && !s.analysis?.running && (await srv.req(`/api/libraries/${lib.data.id}/items`)).data.items?.length === 1) break;
  }
  const show = (await srv.req(`/api/libraries/${lib.data.id}/items`)).data.items[0];
  eps = (await srv.req(`/api/items/${show.id}`)).data.children.map(x => x.id);
  assert.equal(eps.length, N_EPS);
  const prefs = await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 0, stillWatching: 2 } });
  assert.equal(prefs.status, 200);
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

/** Inloggad sida med en låtsad Windows-app som spelar allt i mpv. window.__sent = det webben skickat till appen. */
async function appPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: WIN_UA, locale: 'sv-SE' });
  await ctx.addInitScript(() => {
    window.__sent = [];
    const listeners = [];
    const toWeb = (data) => setTimeout(() => listeners.forEach(f => f({ data })), 0);
    window.__toWeb = toWeb;
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(m) {
        window.__sent.push(m);
        if (m.t === 'native-check') toWeb({ t: 'native-ready', ok: true });
        if (m.t === 'native-play') toWeb({ t: 'native-started', id: m.id });
      },
      addEventListener(type, f) { if (type === 'message') listeners.push(f); },
    };
  });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(srv.base + '/#/login');
  await p.fill('input[autocomplete="username"], #u, input[name=name]', 'admin'); await p.fill('input[type=password]', PW); await p.keyboard.press('Enter');
  await p.waitForFunction(() => !location.hash.includes('login'), null, { timeout: 30000 });
  await p.evaluate(async () => { const lazy = await import('/m/js/lazy.js'); window.__V = await lazy.loadPlayer(); window.__L = lazy; });
  // Inloggningen trycker Enter: räkningen börjar om här, som när sidan just öppnats
  await p.evaluate(() => window.__V.noteActivity());
  return { p, errors, close: () => ctx.close() };
}
const plays = (p) => p.evaluate(() => window.__sent.filter(m => m.t === 'native-play').map(m => m.id));
const waitPlay = (p, id) => p.waitForFunction((id) => window.__sent.some(m => m.t === 'native-play' && m.id === id), id, { timeout: 30000 });
const count = (p) => p.evaluate(() => window.__V.AUTO.count);
const toWeb = (p, m) => p.evaluate((m) => window.__toWeb(m), m);
const question = (p) => p.evaluate(() => {
  const d = [...document.querySelectorAll('dialog[open]')].find(x => /Tittar du fortfarande\?/.test(x.innerText));
  return d ? { text: d.innerText, focus: document.activeElement?.textContent || '' } : null;
});

test('två automatiska avsnitt i mpv: det tredje startar inte, frågan visas på sidan och mpv stängs', { skip }, async () => {
  const { p, errors, close } = await appPage();
  try {
    await p.evaluate((id) => window.__L.play(id, 0), eps[0]);
    await waitPlay(p, eps[0]);
    await toWeb(p, { t: 'native-ended', id: eps[0], pos: 4 });
    await waitPlay(p, eps[1]);
    assert.equal(await count(p), 1, 'slutet i mpv räknas som en automatisk start');
    // Appens nedräkning på kortet (eftertexterna) räknas också
    await toWeb(p, { t: 'native-next', id: eps[1], pos: 3, auto: true });
    await waitPlay(p, eps[2]);
    assert.equal(await count(p), 2);
    await toWeb(p, { t: 'native-ended', id: eps[2], pos: 4 });
    await p.waitForFunction(() => [...document.querySelectorAll('dialog[open]')].some(x => /Tittar du fortfarande\?/.test(x.innerText)), null, { timeout: 15000 });
    const q = await question(p);
    assert.match(q.text, /Fortsätt titta/); assert.match(q.text, /Stäng/);
    assert.match(q.text, /S1 · A4/, 'vilket avsnitt som kommer: ' + q.text);
    assert.equal(q.focus, 'Fortsätt titta', 'Fortsätt titta har fokus (fjärrkontroll/tangentbord)');
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.waitForTimeout(600); await p.screenshot({ path: path.join(SHOTS, 'windows-tittar-du-fortfarande.png') }); }
    await p.waitForTimeout(1500);
    assert.deepEqual(await plays(p), [eps[0], eps[1], eps[2]], 'fjärde avsnittet startade inte');
    assert.ok((await p.evaluate(() => window.__sent.filter(m => m.t === 'native-stop').map(m => m.id))).includes(eps[2]), 'mpv stängs');
    // Fortsätt titta: nästa avsnitt startar och räkningen börjar om
    await p.keyboard.press('Enter');
    await waitPlay(p, eps[3]);
    assert.equal(await count(p), 0, 'svaret nollställer räkningen');
    assert.equal(await question(p), null, 'frågan borta');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('aktivitet i mpv:s fönster (native-activity) nollställer räkningen – då ingen fråga', { skip }, async () => {
  const { p, errors, close } = await appPage();
  try {
    await p.evaluate((id) => window.__L.play(id, 0), eps[0]);
    await waitPlay(p, eps[0]);
    await toWeb(p, { t: 'native-ended', id: eps[0], pos: 4 });
    await waitPlay(p, eps[1]);
    await toWeb(p, { t: 'native-ended', id: eps[1], pos: 4 });
    await waitPlay(p, eps[2]);
    assert.equal(await count(p), 2);
    // En annan titel än den mpv spelar räknas inte (ett sent meddelande från förra avsnittet)
    await toWeb(p, { t: 'native-activity', id: eps[0] });
    await p.waitForTimeout(200);
    assert.equal(await count(p), 2);
    const before = await p.evaluate(() => window.__V.AUTO.since);
    await toWeb(p, { t: 'native-activity', id: eps[2] });
    await p.waitForFunction(() => window.__V.AUTO.count === 0, null, { timeout: 5000 });
    assert.ok(await p.evaluate(() => window.__V.AUTO.since) >= before, 'tiden för senaste aktivitet flyttas fram');
    await toWeb(p, { t: 'native-ended', id: eps[2], pos: 4 });
    await waitPlay(p, eps[3]);
    assert.equal(await question(p), null, 'ingen fråga');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('tangenten N i mpv (native-next utan auto) räknas inte; 150 minuter utan aktivitet ger frågan; Stäng stänger', { skip }, async () => {
  const { p, errors, close } = await appPage();
  try {
    await p.evaluate((id) => window.__L.play(id, 0), eps[0]);
    await waitPlay(p, eps[0]);
    await toWeb(p, { t: 'native-next', id: eps[0], pos: 2 });
    await waitPlay(p, eps[1]);
    assert.equal(await count(p), 0, 'ett tryck är ingen automatisk start');
    // Ingen har rört något på 151 minuter: frågan kommer redan vid första automatiska starten
    await p.evaluate(() => { window.__V.AUTO.since = Date.now() - 151 * 60e3; });
    await toWeb(p, { t: 'native-ended', id: eps[1], pos: 4 });
    await p.waitForFunction(() => [...document.querySelectorAll('dialog[open]')].some(x => /Tittar du fortfarande\?/.test(x.innerText)), null, { timeout: 15000 });
    await p.click('dialog[open] button.ghost');
    await p.waitForTimeout(800);
    assert.equal(await question(p), null, 'frågan borta');
    assert.deepEqual(await plays(p), [eps[0], eps[1]], 'inget nytt avsnitt');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
