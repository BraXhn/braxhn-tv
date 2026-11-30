// "Tittar du fortfarande?" i webbspelaren (video.js askStillWatching, autoskip.js stillWatchingDue): när nästa avsnitt
// har startat av sig självt N gånger i rad utan att någon rört tangentbord, mus eller fjärrkontroll startar nästa inte –
// i stället kommer frågan med Fortsätt titta (fokus, startar nästa) och Stäng. Aktivitet nollställer räkningen.
// Korta testavsnitt (4 s) och kontots val stillWatching = 2 med nedräkningen 0 (nästa avsnitt direkt).
// Provas i datorbredd (1280×800) och telefonbredd (390×844). Hoppas över utan Google Chrome, Playwright eller ffmpeg.
// SHOTS=<mapp> sparar skärmbilder.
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
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-still-'));
const LEN = 4, N_EPS = 4;
const SHOTS = process.env.SHOTS || '';
let srv, browser, eps = [];

before(async () => {
  if (skip) return;
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  const dir = path.join(ROOT, 'media', 'Serier', 'Sovserien', 'Season 1'); fs.mkdirSync(dir, { recursive: true });
  for (let e = 1; e <= N_EPS; e++) ff('-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24`, '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', String(LEN),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(dir, `Sovserien S01E0${e}.mkv`));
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
  assert.equal(prefs.status, 200); assert.equal(prefs.data.stillWatching, 2);
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

// Avsnittet som spelas nu (index i eps), och väntan på att ett visst avsnitt spelar
const playing = (p) => p.evaluate((ids) => ids.indexOf(window.__V.P?.it?.id), eps);
const waitEp = (p, i, timeout = 40000) => p.waitForFunction((id) => window.__V.P?.it?.id === id && window.__V.P?.pb && !document.querySelector('#vid')?.paused, eps[i], { timeout });

test('API: stillWatching skickas i samma svar som autoNext', { skip }, async () => {
  const pb = (await srv.req(`/api/items/${eps[0]}/playback?info=1`)).data;
  assert.deepEqual(pb.autoNext, { enabled: true, countdown: 0, stillWatching: 2, stillWatchingMinutes: 150 });
});

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`efter två automatiska avsnitt frågar spelaren i stället för att starta det fjärde (${vp.width}×${vp.height})`, { skip }, async () => {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport: vp, locale: 'sv-SE' });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    try {
      await installProbes(p);
      // Ingen tangent, mus eller pekskärm efter starten: page.evaluate skickar inga sådana händelser
      await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 2]);
      await waitEp(p, 1); // automatisk start 1
      await waitEp(p, 2); // automatisk start 2
      await p.waitForSelector('#player .next.still [data-go]', { timeout: 30000 });
      assert.equal(await p.evaluate(() => window.__V.AUTO.count), 2);
      const card = await p.evaluate(() => {
        const box = document.querySelector('#player .next.still'), r = box.getBoundingClientRect();
        const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
        const kids = [...box.querySelectorAll('*')].filter(x => x.offsetParent).map(x => x.getBoundingClientRect());
        return { text: box.innerText, role: box.getAttribute('role'), focus: document.activeElement?.hasAttribute('data-go'),
          inside: r.left >= 0 && r.top >= 0 && r.right <= W && r.bottom <= H, clipped: kids.some(k => k.right > r.right + 0.5 || k.left < r.left - 0.5),
          opacity: getComputedStyle(box).opacity, rect: [r.left, r.top, r.width, r.height].map(Math.round) };
      });
      assert.match(card.text, /Tittar du fortfarande\?/, card.text);
      assert.match(card.text, /Fortsätt titta/, card.text); assert.match(card.text, /Stäng/, card.text);
      assert.match(card.text, /S1 · A4/, 'vilket avsnitt som kommer: ' + card.text);
      assert.doesNotMatch(card.text, /Nästa avsnitt om/, 'ingen nedräkning');
      assert.equal(card.role, 'alertdialog');
      assert.equal(card.focus, true, 'Fortsätt titta har fokus (fjärrkontroll/tangentbord)');
      assert.ok(card.inside, `kortet ryms på skärmen: ${card.rect}`);
      assert.equal(card.clipped, false, 'inget i kortet sticker ut');
      assert.equal(card.opacity, '1');
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `tittar-du-fortfarande-${vp.width}x${vp.height}.png`) }); }
      // Det fjärde avsnittet startar inte av sig självt
      await new Promise(r => setTimeout(r, 3000));
      assert.equal(await playing(p), 2, 'fjärde avsnittet startade inte');
      assert.equal(await p.evaluate(() => !!document.querySelector('#player .next.still')), true, 'frågan står kvar');
      // Pilarna flyttar fokus till Stäng och tillbaka, Enter på Fortsätt titta startar nästa avsnitt
      await p.keyboard.press('ArrowRight');
      assert.equal(await p.evaluate(() => document.activeElement?.hasAttribute('data-stay')), true, '→ flyttar fokus till Stäng');
      await p.keyboard.press('ArrowLeft');
      assert.equal(await p.evaluate(() => document.activeElement?.hasAttribute('data-go')), true, '← tillbaka till Fortsätt titta');
      await p.keyboard.press('Enter');
      await waitEp(p, 3);
      assert.equal(await p.evaluate(() => window.__V.AUTO.count), 0, 'svaret nollställer räkningen');
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}

test('aktivitet nollställer räkningen: tangent och mus under avsnitten ger ingen fråga', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await installProbes(p);
    await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 2]);
    await waitEp(p, 1);
    assert.equal(await p.evaluate(() => window.__V.AUTO.count), 1);
    await p.keyboard.press('Shift'); // en tangent (gör inget i spelaren)
    assert.equal(await p.evaluate(() => window.__V.AUTO.count), 0, 'tangenten nollställer');
    await waitEp(p, 2);
    assert.equal(await p.evaluate(() => window.__V.AUTO.count), 1);
    await p.mouse.move(200, 200); await p.mouse.move(260, 240); // musen flyttas
    assert.equal(await p.evaluate(() => window.__V.AUTO.count), 0, 'musen nollställer');
    await waitEp(p, 3); // utan aktiviteten hade frågan kommit här i stället
    assert.equal(await p.evaluate(() => !!document.querySelector('#player .next.still')), false, 'ingen fråga');
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('Stäng tar bort frågan och lämnar spelaren i slutet; valet Aldrig ger ingen fråga', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await installProbes(p);
    await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 2]);
    await waitEp(p, 1); await waitEp(p, 2);
    await p.waitForSelector('#player .next.still [data-stay]', { timeout: 30000 });
    await p.click('#player .next.still [data-stay]');
    assert.equal(await p.evaluate(() => !!document.querySelector('#player .next.still')), false, 'frågan borta');
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(await playing(p), 2, 'spelaren står kvar på tredje avsnittet');
    // Aldrig: tre automatiska starter i rad utan fråga
    assert.equal((await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { stillWatching: 0 } })).status, 200);
    await p.evaluate(([id, start]) => { window.__V.AUTO.count = 0; return window.__L.play(id, start); }, [eps[0], LEN - 2]);
    await waitEp(p, 1); await waitEp(p, 2); await waitEp(p, 3);
    assert.equal(await p.evaluate(() => window.__V.AUTO.count), 3);
    assert.equal(await p.evaluate(() => !!document.querySelector('#player .next.still')), false);
    assert.deepEqual(errors, []);
  } finally {
    await close();
    await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { stillWatching: 2 } });
  }
});

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`Mitt konto: valet "Tittar du fortfarande?" bland uppspelningsvalen sparas på kontot (${vp.width}×${vp.height})`, { skip }, async () => {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport: vp, locale: 'sv-SE' });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    try {
      await p.goto(srv.base + '/#/account');
      await p.waitForSelector('#ppstill', { timeout: 30000 });
      assert.equal(await p.inputValue('#ppstill'), '2', 'visar kontots val');
      const opts = await p.$$eval('#ppstill option', os => os.map(o => o.textContent));
      assert.ok(opts.includes('Efter 3 avsnitt i rad') && opts.includes('Aldrig'), opts.join(', '));
      await p.selectOption('#ppstill', '0');
      await p.waitForFunction(() => document.body.innerText.includes('Sparat'), null, { timeout: 10000 });
      assert.equal((await srv.req('/api/me/playback-prefs')).data.stillWatching, 0);
      const r = await p.evaluate(() => { const b = document.querySelector('#ppstill').getBoundingClientRect(); return [b.left, b.right, document.documentElement.clientWidth]; });
      assert.ok(r[0] >= 0 && r[1] <= r[2], 'valet ryms: ' + r);
      if (SHOTS) {
        await p.evaluate(() => document.querySelector('#ppstill').scrollIntoView({ block: 'center' }));
        await p.screenshot({ path: path.join(SHOTS, `konto-tittar-du-${vp.width}x${vp.height}.png`) });
      }
      assert.deepEqual(errors, []);
    } finally {
      await close();
      await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { stillWatching: 2 } });
    }
  });
}
