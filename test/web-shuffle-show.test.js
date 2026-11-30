// Blanda på seriesidan (web/js/views/item.js, /api/items/:id/shuffle): knappen finns, startar ett avsnitt ur den
// blandade ordningen, och när avsnittet tar slut spelar webbspelaren nästa avsnitt i samma blandade ordning
// (nextId med ?shuffle=, goNext i web/js/player/video.js) tills alla spelats – sedan tar det slut. Framsteget skickas
// med shuffle, så Fortsätt titta rubbas inte. Säsongen har en egen Blanda-knapp.
// Hoppas över utan Google Chrome, Playwright eller ffmpeg. SHOTS=<mapp> sparar en skärmbild.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage, installProbes } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : !hasFfmpeg ? 'ffmpeg saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-mixweb-'));
const LEN = 6;
const SHOTS = process.env.SHOTS || '';
let srv, browser, show, eps = [];

before(async () => {
  if (skip) return;
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  // Säsong 1 med tre avsnitt, säsong 2 med två
  for (const [s, e] of [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2]]) {
    const dir = path.join(ROOT, 'media', 'Serier', 'Blandserien', `Season ${s}`); fs.mkdirSync(dir, { recursive: true });
    ff('-f', 'lavfi', '-i', `testsrc2=size=320x180:rate=24`, '-f', 'lavfi', '-i', `sine=frequency=${200 + 100 * e}`, '-t', String(LEN),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(dir, `Blandserien S0${s}E0${e}.mkv`));
  }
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
  show = (await srv.req(`/api/libraries/${lib.data.id}/items`)).data.items[0];
  eps = (await srv.req(`/api/items/${show.id}`)).data.children.map(x => x.id);
  assert.equal(eps.length, 5);
  // Nästa avsnitt startar direkt när ett avsnitt tar slut (utan "Tittar du fortfarande?", som annars frågar efter 3)
  assert.equal((await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 0, stillWatching: 0 } })).status, 200);
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

/** Den blandade ordningen för nyckeln, från servern (nextId med ?shuffle=) */
async function expected(first, key) {
  const out = [first];
  for (let i = 0; i < 10; i++) {
    const n = (await srv.req(`/api/items/${out.at(-1)}?shuffle=${key}`)).data.nextId;
    if (n == null) return out;
    out.push(n);
  }
  throw new Error('ingen slut på ordningen');
}

test('Blanda på seriesidan: nästa avsnitt följer den blandade ordningen tills alla spelats', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await installProbes(p);
    await p.evaluate((id) => { location.hash = '#/item/' + id + '/1'; }, show.id);
    await p.waitForSelector('#shuffle', { timeout: 20000 });
    assert.match(await p.textContent('#shuffle'), /Blanda/);
    assert.ok(await p.isVisible('#seasonShuffle'), 'säsongen har en egen Blanda-knapp');
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, 'blanda-serie-1280x800.png') }); }
    await p.click('#shuffle');
    await p.waitForFunction(() => window.__V.P?.shuffle && window.__V.P.it?.id, null, { timeout: 30000 });
    const { key, first } = await p.evaluate(() => ({ key: window.__V.P.shuffle, first: window.__V.P.it.id }));
    const want = await expected(first, key);
    assert.deepEqual([...want].sort((a, b) => a - b), [...eps].sort((a, b) => a - b), 'ordningen har alla fem avsnitt en gång');
    const played = [first];
    for (let i = 1; i < want.length; i++) {
      // Hoppa till slutet av avsnittet som spelas – spelaren går själv vidare till nästa
      await p.waitForFunction(() => { const v = document.querySelector('#vid'); return v && v.duration > 0; }, null, { timeout: 30000 });
      await p.evaluate((len) => { const v = document.querySelector('#vid'); v.currentTime = Math.max(0, (v.duration || len) - 1.2); v.play(); }, LEN);
      await p.waitForFunction((prev) => window.__V.P?.it?.id && window.__V.P.it.id !== prev, played.at(-1), { timeout: 30000 });
      played.push(await p.evaluate(() => window.__V.P.it.id));
      assert.equal(await p.evaluate(() => window.__V.P.shuffle), key, 'samma blandning fortsätter');
    }
    assert.deepEqual(played, want, 'spelaren följde den blandade ordningen');
    // Sista avsnittet: inget mer
    await p.evaluate((len) => { const v = document.querySelector('#vid'); v.currentTime = Math.max(0, (v.duration || len) - 1.2); v.play(); }, LEN);
    await p.waitForFunction(() => document.querySelector('#vid')?.ended || !window.__V.P, null, { timeout: 20000 });
    await new Promise(r => setTimeout(r, 800));
    assert.ok(await p.evaluate((last) => !window.__V.P || window.__V.P.it.id === last, want.at(-1)), 'inget avsnitt efter det sista');
    assert.deepEqual(errors, []);
  } finally { await close(); }
  // Avsnitten spelades i Blanda: Fortsätt titta föreslår inte ett slumpat avsnitt, och sedda räknas som sedda
  const home = (await srv.req('/api/home')).data.continue.map(x => x.id);
  const kids = (await srv.req(`/api/items/${show.id}`)).data.children;
  assert.ok(kids.every(e => e.watched), 'alla avsnitt räknas som sedda');
  assert.ok(!home.some(id => eps.includes(id)), 'inget avsnitt från blandningen i Fortsätt titta: ' + home);
});

test('ordningen skiljer sig från vanlig ordning för minst en av flera blandningar', { skip }, async () => {
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    const r = (await srv.req(`/api/items/${show.id}/shuffle`)).data;
    seen.add((await expected(r.play.id, r.shuffle)).join(','));
  }
  assert.ok([...seen].some(o => o !== eps.join(',')), 'blandad');
  assert.ok(seen.size > 1, 'olika blandningar');
});
