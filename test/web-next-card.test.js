// Kortet i slutet av ett avsnitt i webbspelaren (onEnded i web/js/player/video.js) säger vilket avsnitt som kommer:
// namn, S1 · A2 och bild (nextEpisode i /api/items/:id, server/routes/library.js). Provas i datorbredd (1280×800) och
// telefonbredd (390×844), och med tangentbord/fjärrkontroll: Spela nu har fokus, pilarna flyttar fokus på kortet och
// Enter startar nästa avsnitt. Ett avsnitt sist i serien har inget kort.
// Hoppas över utan Google Chrome, Playwright eller ffmpeg. SHOTS=<mapp> sparar skärmbilder.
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
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-nextcard-'));
const LEN = 10;
const SHOTS = process.env.SHOTS || '';
let srv, browser, eps = [];

before(async () => {
  if (skip) return;
  const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
  const dir = path.join(ROOT, 'media', 'Serier', 'Kortserien', 'Season 1'); fs.mkdirSync(dir, { recursive: true });
  for (const e of [1, 2]) ff('-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24`, '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', String(LEN),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(dir, `Kortserien S01E0${e}.mkv`));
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
  assert.equal(eps.length, 2);
  // Egna namn på avsnitten (som från TMDB), och lång nedräkning så att kortet hinner provas
  assert.equal((await srv.req(`/api/items/${eps[0]}`, { method: 'PUT', body: { title: 'Början' } })).status, 200);
  assert.equal((await srv.req(`/api/items/${eps[1]}`, { method: 'PUT', body: { title: 'Fortsättningen' } })).status, 200);
  assert.equal((await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 60 } })).status, 200);
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('API: avsnittet säger namn, säsong, avsnitt och bild för nästa avsnitt', { skip }, async () => {
  const it = (await srv.req(`/api/items/${eps[0]}`)).data;
  assert.equal(it.nextId, eps[1]);
  assert.equal(it.nextEpisode?.id, eps[1], JSON.stringify(it.nextEpisode));
  assert.equal(it.nextEpisode.title, 'Fortsättningen');
  assert.equal(it.nextEpisode.season, 1); assert.equal(it.nextEpisode.episode, 2);
  assert.match(it.nextEpisode.image || '', /^\/api\/image\/\d+\/(thumb|backdrop|poster)$/);
  assert.equal((await srv.req(it.nextEpisode.image)).status, 200, 'bilden finns');
  const last = (await srv.req(`/api/items/${eps[1]}`)).data;
  assert.equal(last.nextId, null); assert.equal(last.nextEpisode ?? null, null, 'sista avsnittet har inget nästa');
});

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`kortet i slutet visar nästa avsnitt (${vp.width}×${vp.height}), med fokus och pilar`, { skip }, async () => {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport: vp, locale: 'sv-SE' });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await installProbes(p);
    await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 3]);
    await p.waitForSelector('#player .next [data-go]', { timeout: 30000 });
    await p.waitForFunction(() => { const i = document.querySelector('#player .next img'); return !i || i.complete; }, null, { timeout: 10000 });
    const card = await p.evaluate(() => {
      const box = document.querySelector('#player .next'), r = box.getBoundingClientRect(), img = box.querySelector('img');
      const W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
      const kids = [...box.querySelectorAll('*')].filter(x => x.offsetParent).map(x => x.getBoundingClientRect());
      return { text: box.innerText, img: img ? { src: img.getAttribute('src'), w: img.naturalWidth, shown: img.getBoundingClientRect().width } : null,
        inside: r.left >= 0 && r.top >= 0 && r.right <= W && r.bottom <= H, clipped: kids.some(k => k.right > r.right + 0.5 || k.left < r.left - 0.5),
        focus: document.activeElement?.hasAttribute('data-go'), opacity: getComputedStyle(box).opacity, rect: [r.left, r.top, r.width, r.height].map(Math.round) };
    });
    assert.match(card.text, /Fortsättningen/, 'nästa avsnitts namn: ' + card.text);
    assert.match(card.text, /S1 · A2/, 'säsong och avsnitt: ' + card.text);
    assert.match(card.text, /Nästa avsnitt om \d+ s/, 'nedräkningen finns kvar');
    assert.ok(card.img && card.img.w > 0 && card.img.shown > 40, 'bilden visas: ' + JSON.stringify(card.img));
    assert.ok(card.inside, `kortet ryms på skärmen: ${card.rect}`);
    assert.equal(card.clipped, false, 'inget i kortet sticker ut');
    assert.equal(card.opacity, '1');
    assert.equal(card.focus, true, 'Spela nu har fokus (fjärrkontroll/tangentbord)');
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `nasta-avsnitt-${vp.width}x${vp.height}.png`) }); }
    // Fjärrkontrollen: → till Avbryt, ← tillbaka, Enter startar nästa avsnitt
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.evaluate(() => document.activeElement?.hasAttribute('data-stay')), true, '→ flyttar fokus till Avbryt');
    await p.keyboard.press('ArrowLeft');
    assert.equal(await p.evaluate(() => document.activeElement?.hasAttribute('data-go')), true, '← tillbaka till Spela nu');
    await p.keyboard.press('Enter');
    await p.waitForFunction((id) => window.__V.P?.it?.id === id, eps[1], { timeout: 30000 });
    // Sista avsnittet: inget kort
    await p.evaluate((len) => { const v = document.querySelector('#vid'); v.currentTime = len - 1.5; }, LEN);
    await p.waitForFunction(() => document.querySelector('#vid')?.ended || !window.__V.P, null, { timeout: 20000 });
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await p.evaluate(() => !!document.querySelector('#player .next')), false, 'inget kort efter sista avsnittet');
    assert.deepEqual(errors, []);
    await close();
  });
}

// Automatiskt nästa avsnitt avstängt: samma kort, men utan nedräkning – och inget startar av sig självt
test('kortet utan automatiskt nästa: namn och nummer, ingen nedräkning', { skip }, async () => {
  assert.equal((await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: false } })).status, 200);
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await installProbes(p);
    await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 3]);
    await p.waitForSelector('#player .next [data-go]', { timeout: 30000 });
    const text = await p.evaluate(() => document.querySelector('#player .next').innerText);
    assert.match(text, /Fortsättningen/, text);
    assert.match(text, /S1 · A2/, text);
    assert.doesNotMatch(text, /Nästa avsnitt om/, 'ingen nedräkning: ' + text);
    assert.match(text, /Stäng/, text);
    await new Promise(r => setTimeout(r, 2500));
    assert.equal(await p.evaluate(() => window.__V.P?.it?.id), eps[0], 'nästa avsnitt startar inte av sig självt');
    assert.deepEqual(errors, []);
  } finally {
    await close();
    await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 60 } });
  }
});

// Sovtimern (minuter) går ut medan kortet räknar ner: nedräkningen stoppas och nästa avsnitt startar inte
// (web/js/player/sleep.js onExpire → sleepStopsCountdown i video.js). Förut startade nästa avsnitt ändå, utan timer.
test('sovtimern går ut medan kortet räknar ner: nästa avsnitt startar inte', { skip }, async () => {
  assert.equal((await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 4 } })).status, 200);
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  try {
    await installProbes(p);
    await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 3]);
    await p.waitForSelector('#player .next [data-go]', { timeout: 30000 });
    assert.match(await p.evaluate(() => document.querySelector('#player .next').innerText), /Nästa avsnitt om \d+ s/);
    // En minuttimer som går ut om en sekund (medan kortet räknar ner)
    await p.evaluate(async () => { const m = await import('/m/js/player/sleep.js'); m.setSleep(15); m.SL.until = Date.now() + 1000; });
    await p.waitForFunction(() => /Sovtimern pausade/.test(document.querySelector('#toast')?.innerText || ''), null, { timeout: 5000 });
    await new Promise(r => setTimeout(r, 5000)); // längre än nedräkningens 4 s
    assert.equal(await p.evaluate(() => window.__V.P?.it?.id), eps[0], 'nästa avsnitt startade inte');
    const text = await p.evaluate(() => document.querySelector('#player .next')?.innerText || '');
    assert.doesNotMatch(text, /Nästa avsnitt om/, 'ingen nedräkning kvar: ' + text);
    assert.match(text, /Spela nu/, 'Spela nu finns kvar: ' + text);
    // Sovtimerns ruta säger "avsnittet" för ett avsnitt (förut alltid "filmen")
    await p.evaluate(async () => (await import('/m/js/player/sleep.js')).sleepDialog());
    await p.waitForSelector('[data-sl]', { timeout: 10000 });
    const dlg = await p.evaluate(() => document.querySelector('[data-sl]').closest('[role=dialog], dialog, .dialog')?.innerText || '');
    assert.match(dlg, /Ljudet tonas ner och avsnittet pausas/, dlg);
    assert.doesNotMatch(dlg, /filmen/, dlg);
    assert.deepEqual(errors, []);
  } finally {
    await close();
    await srv.req('/api/me/playback-prefs', { method: 'PUT', body: { autoNext: true, nextCountdown: 60 } });
  }
});

// Knappen Nästa avsnitt när eftertexterna börjar säger också vilket avsnitt som kommer
for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`knappen vid eftertexterna visar nästa avsnitt (${vp.width}×${vp.height})`, { skip }, async () => {
    assert.equal((await srv.req(`/api/items/${eps[0]}/markers`, { method: 'PUT', body: { creditsStart: LEN - 6 } })).status, 200);
    const { p, close } = await loginPage(browser, srv.base, null, { viewport: vp, locale: 'sv-SE' });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    try {
      await installProbes(p);
      await p.evaluate(([id, start]) => window.__L.play(id, start), [eps[0], LEN - 5.5]);
      await p.waitForFunction(() => { const s = document.querySelector('#pskip'); return s && !s.hidden && s.dataset.k === 'credits'; }, null, { timeout: 30000 });
      await p.evaluate(() => document.querySelector('#vid').pause());
      const b = await p.evaluate(() => {
        const s = document.querySelector('#pskip'), r = s.getBoundingClientRect(), W = document.documentElement.clientWidth;
        return { text: s.innerText, label: s.getAttribute('aria-label') || '', inside: r.left >= 0 && r.right <= W, rect: [r.left, r.top, r.width, r.height].map(Math.round) };
      });
      assert.match(b.text, /Nästa avsnitt/, b.text);
      assert.match(b.text, /S1 · A2/, 'nummer på knappen: ' + b.text);
      assert.match(b.text, /Fortsättningen/, 'namn på knappen: ' + b.text);
      assert.match(b.label, /Fortsättningen/, 'skärmläsaren hör namnet: ' + b.label);
      assert.ok(b.inside, `knappen ryms på skärmen: ${b.rect}`);
      if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, `eftertexter-${vp.width}x${vp.height}.png`) }); }
      assert.deepEqual(errors, []);
    } finally {
      await close();
      await srv.req(`/api/items/${eps[0]}/markers`, { method: 'PUT', body: { creditsStart: null } });
    }
  });
}
