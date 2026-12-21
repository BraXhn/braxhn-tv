// Pekskärm, tangentbord och telefon i fälten längst ner (Chrome via Playwright):
// - musikens tidslinje (#mtrack, web/js/audio.js) är ett reglage: roll och värden för skärmläsaren, Tab, pilarna,
//   Home/End och dragning med mus och finger;
// - filmens volymreglage (#cvol) går att nå på pekskärm: ett tryck på högtalaren öppnar reglaget, ett till eller ett
//   tryck utanför stänger det, och en webbläsare där volymen inte går att ändra (iPhone) visar bara ljud av/på;
// - på en telefon fälls musikfältet ihop till en rad när filmens lilla fönster eller fjärrkontrollen syns, och alla
//   staplade fält flyttas med --vv-shift (iPhone med tangentbordet uppe; Safari finns inte här, värdet sätts direkt).
// Hoppas över om ffmpeg eller Playwright saknas. SHOTS=<mapp> sparar skärmbilder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
const skip = !hasFfmpeg ? 'ffmpeg saknas' : (!chromium ? 'Playwright saknas' : false);
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-bars-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
const SHOTS = process.env.SHOTS || '';
let srv, browser, tok = '', film = 0;
const L = [];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
async function req(p, { method = 'GET', body } = {}) {
  const h = { authorization: 'Bearer ' + tok };
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : null };
}
const login = async (app) => fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW, app }) });
const webCookie = async () => /kt=([0-9a-f]+)/.exec((await login(false)).headers.get('set-cookie'))[1];

before(async () => {
  if (skip) return;
  const alb = path.join(MEDIA, 'Musik', 'Testaren', 'Lugna'), mov = path.join(MEDIA, 'Filmer');
  fs.mkdirSync(alb, { recursive: true }); fs.mkdirSync(mov, { recursive: true });
  for (let i = 0; i < 2; i++) ff('-f', 'lavfi', '-i', `sine=f=${330 + i * 50}:r=44100:d=20`, '-ac', '1', '-c:a', 'flac', '-metadata', `title=Lugna ${i + 1}`,
    '-metadata', 'artist=Testaren', '-metadata', 'album=Lugna', '-metadata', `track=${i + 1}`, path.join(alb, `0${i + 1} Lugna ${i + 1}.flac`));
  ff('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=f=440', '-t', '30', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-pix_fmt', 'yuv420p', '-g', '50', '-c:a', 'aac', '-shortest', path.join(mov, 'Provfilm (2020).mp4'));
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '',
      WATCH_FILES: '0', MUSIC_SONIC: '0', MUSIC_LOUDNESS: '0' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  browser = await chromium.launch(fs.existsSync('/usr/bin/google-chrome') ? { executablePath: '/usr/bin/google-chrome' } : {});
  assert.equal((await fetch(B + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW }) })).status, 200);
  tok = (await (await login(true)).json()).token;
  assert.equal((await req('/api/libraries', { method: 'POST', body: { name: 'Musik', type: 'music', path: path.join(MEDIA, 'Musik') } })).status, 200);
  assert.equal((await req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: mov } })).status, 200);
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  for (let i = 0; i < 240; i++) {
    await sleep(500);
    const r = (await req('/api/scan')).data;
    if (!r.running && r.last && db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n === 2 && db.prepare("SELECT COUNT(*) AS n FROM items WHERE kind='movie'").get().n === 1) break;
  }
  for (const r of db.prepare('SELECT id FROM tracks ORDER BY track_no').all()) L.push(r.id);
  film = db.prepare("SELECT id FROM items WHERE kind='movie'").get()?.id;
  db.close();
});
after(async () => { await browser?.close(); srv?.kill(); fs.rmSync(ROOT, { recursive: true, force: true }); });

async function page(viewport, touch, init) {
  const ctx = await browser.newContext({ viewport, bypassCSP: true, hasTouch: touch, isMobile: touch && viewport.width < 800 });
  await ctx.addCookies([{ name: 'kt', value: await webCookie(), url: B }]);
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  return { ctx, p, errors };
}
/** Musikkön återställd (pausad på 0:02 i en låt på 20 s) och musikfältet synligt */
async function withQueue(p) {
  assert.equal((await req('/api/me/queue', { method: 'PUT', body: { ids: L, idx: 0, pos: 2 } })).status, 200);
  await p.goto(B + '/');
  await p.waitForFunction(() => document.querySelector('#mbar') && !document.querySelector('#mbar').hidden, null, { timeout: 20000 });
  await sleep(300);
}
/** Fingret som drar från x0 till x1 på höjden y (CDP: Playwright har bara tryck, ingen dragning) */
async function swipe(p, x0, x1, y, steps = 6) {
  const cdp = await p.context().newCDPSession(p);
  const tp = (x) => [{ x: Math.round(x), y: Math.round(y), id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(x0) });
  for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(x0 + (x1 - x0) * i / steps) }); await sleep(30); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
const slider = (p) => p.evaluate(() => {
  const s = document.querySelector('#mtrack');
  return { role: s.getAttribute('role'), tab: s.tabIndex, label: s.getAttribute('aria-label'), min: s.getAttribute('aria-valuemin'), max: s.getAttribute('aria-valuemax'),
    now: s.getAttribute('aria-valuenow'), text: s.getAttribute('aria-valuetext') };
});
const nowOf = async (p) => +(await slider(p)).now;

test('musikens tidslinje är ett reglage: skärmläsare, Tab, pilar, Home/End och dragning med mus (1280×800)', { skip, timeout: 90000 }, async () => {
  assert.equal(L.length, 2);
  const A = await page({ width: 1280, height: 800 }, false);
  await withQueue(A.p);
  const s = await slider(A.p);
  assert.equal(s.role, 'slider', JSON.stringify(s));
  assert.equal(s.tab, 0);
  assert.ok(s.label, 'reglaget har ett namn');
  assert.equal(s.min, '0'); assert.equal(s.max, '20'); assert.equal(s.now, '2');
  assert.equal(s.text, '0:02 av 0:20');
  // Tab når reglaget (från sidans början)
  await A.p.evaluate(() => document.activeElement?.blur());
  let found = false;
  for (let i = 0; i < 200 && !found; i++) { await A.p.keyboard.press('Tab'); found = await A.p.evaluate(() => document.activeElement?.id === 'mtrack'); }
  assert.ok(found, 'tidslinjen nås med Tab');
  await A.p.keyboard.press('ArrowRight');
  assert.equal(await nowOf(A.p), 7, '→ spolar 5 s framåt');
  await A.p.keyboard.press('ArrowLeft'); await A.p.keyboard.press('ArrowLeft');
  assert.equal(await nowOf(A.p), 0, '← spolar 5 s bakåt (inte förbi början)');
  await A.p.keyboard.press('End');
  assert.ok(await nowOf(A.p) >= 19, 'End går till slutet');
  await A.p.keyboard.press('Home');
  assert.equal(await nowOf(A.p), 0, 'Home går till början');
  assert.equal(await A.p.evaluate(() => document.activeElement?.id), 'mtrack', 'fokus ligger kvar på tidslinjen');
  assert.equal((await slider(A.p)).text, '0:00 av 0:20');
  // Dra med musen från en fjärdedel till tre fjärdedelar
  const r = await A.p.locator('#mtrack').boundingBox();
  await A.p.mouse.move(r.x + r.width * 0.25, r.y + r.height / 2);
  await A.p.mouse.down();
  await A.p.mouse.move(r.x + r.width * 0.5, r.y + r.height / 2, { steps: 4 });
  await A.p.mouse.move(r.x + r.width * 0.75, r.y + r.height / 2, { steps: 4 });
  await A.p.mouse.up();
  await sleep(200);
  const n = await nowOf(A.p);
  assert.ok(n >= 14 && n <= 16, `dragningen slutar på 3/4 av låten (${n})`);
  // Ett klick på en punkt spolar dit som förut
  await A.p.mouse.click(r.x + r.width * 0.5, r.y + r.height / 2);
  await sleep(200);
  assert.ok(Math.abs(await nowOf(A.p) - 10) <= 1, 'klick mitt på spolar till mitten');
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});

test('musikens tidslinje går att dra med fingret (390×844)', { skip, timeout: 60000 }, async () => {
  const A = await page({ width: 390, height: 844 }, true);
  await withQueue(A.p);
  const r = await A.p.locator('#mtrack').boundingBox();
  assert.ok(r && r.width > 100, 'tidslinjen syns på telefonen');
  // Fingret når linjen även en bit ovanför den (den är bara 5 px hög)
  const hit = await A.p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#mtrack') != null, { x: r.x + r.width / 2, y: r.y - 8 });
  assert.ok(hit, 'tidslinjen tar emot fingret 8 px ovanför linjen');
  await swipe(A.p, r.x + r.width * 0.1, r.x + r.width * 0.8, r.y + r.height / 2);
  await sleep(300);
  const n = await nowOf(A.p);
  assert.ok(n >= 15 && n <= 17, `dragningen slutar på 80 % (${n})`);
  assert.equal(await A.p.evaluate(() => scrollY), 0, 'sidan rullar inte när man drar');
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});

async function openFilm(p) {
  await p.goto(B + '/'); await p.waitForSelector('#userbtn');
  await p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
  await p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelector('#vid').readyState >= 2, null, { timeout: 20000 });
  await p.evaluate(() => document.querySelector('#vid').pause());
}
const volState = (p) => p.evaluate(() => {
  const i = document.querySelector('#cvol'), v = document.querySelector('#vid');
  const r = i.getBoundingClientRect();
  return { w: Math.round(r.width), op: +getComputedStyle(i).opacity, shown: !i.hidden && getComputedStyle(i).display !== 'none' && r.width > 0,
    muted: v.muted, vol: v.volume, x: r.x, y: r.y + r.height / 2, right: r.right, H: r.height };
});

for (const [w, h] of [[390, 844], [1280, 800]]) {
  test(`filmens volymreglage går att nå och dra på pekskärm (${w}×${h})`, { skip, timeout: 90000 }, async () => {
    assert.ok(film, 'filmen skannades');
    const A = await page({ width: w, height: h }, true);
    await openFilm(A.p);
    assert.equal((await volState(A.p)).w, 0, 'reglaget är stängt från början');
    await A.p.tap('#cmute');
    await sleep(350);
    let s = await volState(A.p);
    if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, `volym-oppen-${w}x${h}.png`) });
    assert.ok(s.w >= 60 && s.op === 1, `ett tryck på högtalaren öppnar reglaget (${JSON.stringify(s)})`);
    assert.equal(s.muted, false, 'trycket stänger inte av ljudet');
    assert.ok(s.right <= w, 'reglaget ryms på skärmen');
    // Hela reglaget går att träffa (inget annat ligger över det)
    const hit = await A.p.evaluate(({ x, y, w }) => document.elementFromPoint(x + w / 2, y)?.id, { x: s.x, y: s.y, w: s.w });
    assert.equal(hit, 'cvol');
    // Dra reglaget till nästan ingenting
    await swipe(A.p, s.right - 3, s.x + 4, s.y);
    await sleep(200);
    s = await volState(A.p);
    assert.ok(s.vol <= 0.2, `fingret sänkte volymen (${s.vol})`);
    // Ett tryck till på högtalaren stänger reglaget (volymen ligger kvar)
    await A.p.tap('#cmute');
    await sleep(350);
    assert.equal((await volState(A.p)).w, 0, 'andra trycket stänger reglaget');
    assert.ok((await volState(A.p)).vol <= 0.2);
    // Öppet reglage stängs av ett tryck utanför (här tidstexten)
    await A.p.tap('#cmute'); await sleep(350);
    assert.ok((await volState(A.p)).w >= 60);
    await A.p.tap('#ctime'); await sleep(350);
    assert.equal((await volState(A.p)).w, 0, 'ett tryck utanför stänger reglaget');
    // Musen som förut: ett klick på högtalaren växlar ljudet av/på (reglaget visas med hovring)
    const before = (await volState(A.p)).muted;
    await A.p.mouse.click(...await A.p.evaluate(() => { const r = document.querySelector('#cmute').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }));
    await sleep(100);
    assert.equal((await volState(A.p)).muted, !before, 'musklick på högtalaren växlar ljudet');
    assert.deepEqual(A.errors, []);
    await A.ctx.close();
  });
}

test('volymen går inte att ändra (iPhone/iPad): bara ljud av/på, inget reglage', { skip, timeout: 60000 }, async () => {
  // Som iOS: volume går att läsa men inte ändra (står kvar på 1)
  const A = await page({ width: 390, height: 844 }, true, () => {
    const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume');
    Object.defineProperty(HTMLMediaElement.prototype, 'volume', { get() { return d.get.call(this); }, set() {}, configurable: true });
  });
  await openFilm(A.p);
  assert.equal((await volState(A.p)).shown, false, 'reglaget visas inte');
  await A.p.tap('#cmute'); await sleep(300);
  assert.equal((await volState(A.p)).shown, false, 'trycket öppnar inget reglage');
  assert.equal((await volState(A.p)).muted, true, 'trycket stänger av ljudet');
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});

// ---------- telefon: musikfältet på en rad och --vv-shift ----------
const barInfo = (p) => p.evaluate(() => {
  const vis = (e) => e && !e.hidden && e.offsetHeight > 0 && getComputedStyle(e).display !== 'none';
  const m = document.querySelector('#mbar');
  const btns = [...m.querySelectorAll('button, select, input, [role=slider]')].filter(e => vis(e) && e.offsetWidth > 1 && !e.closest('[hidden]')).map(e => e.id);
  return { h: m.offsetHeight, btns, exp: document.querySelector('#mexp')?.getAttribute('aria-expanded') ?? null };
});
const tops = (p) => p.evaluate(() => Object.fromEntries(['#tabbar', '#mbar', '#player.mini', '#castbar', '#rbar', '#fbbox', '#toast.on']
  .map(s => [s, document.querySelector(s)]).filter(([, e]) => e && !e.hidden && e.offsetHeight > 0 && getComputedStyle(e).display !== 'none')
  .map(([s, e]) => [s, Math.round(e.getBoundingClientRect().top)])));

test('telefon: musikfältet är en rad när filmens lilla fönster eller fjärrkontrollen syns, och fälls ut med ett tryck (390×844)', { skip, timeout: 120000 }, async () => {
  assert.ok(film);
  const tv = await page({ width: 1280, height: 800 }, false);
  await tv.p.goto(B + '/'); await tv.p.waitForSelector('#userbtn');
  await tv.p.evaluate(async () => { (await import('/m/js/lazy.js')).startRemote(); });
  for (let i = 0; i < 100; i++) { const r = await req('/api/remote/devices'); if ((r.data?.devices || []).length) break; await sleep(200); }
  const A = await page({ width: 390, height: 844 }, true);
  await withQueue(A.p);
  await A.p.waitForSelector('#fbfab');
  const alone = await barInfo(A.p);
  assert.ok(alone.h > 90, `musikfältet ensamt har två rader (${alone.h})`);
  assert.ok(alone.btns.includes('mtrack') && alone.btns.includes('mnext'), JSON.stringify(alone));
  assert.ok(!alone.btns.includes('mexp'), 'utfällningsknappen syns bara när fältet är ihopfällt');
  // Filmen i litet fönster: musikfältet på en rad med titel, spela/pausa, fäll ut och stäng
  await A.p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
  await A.p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
  await A.p.evaluate(async () => { (await import('/m/js/player/overlay.js')).setMini(true); });
  await A.p.waitForFunction(() => document.body.classList.contains('hasmini'));
  await sleep(400);
  const mini = await barInfo(A.p);
  if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, 'falt-ihopfallt-film-390x844.png') });
  assert.ok(mini.h <= 70, `ihopfällt musikfält är en rad (${mini.h} px)`);
  assert.deepEqual(mini.btns.sort(), ['mexp', 'mplay', 'mx'], JSON.stringify(mini));
  assert.equal(mini.exp, 'false');
  // Ett tryck fäller ut fältet (och ett till fäller ihop)
  await A.p.tap('#mexp'); await sleep(300);
  const open = await barInfo(A.p);
  assert.ok(open.h > 90 && open.btns.includes('mtrack') && open.btns.includes('mnext'), JSON.stringify(open));
  assert.equal(open.exp, 'true');
  await A.p.tap('#mexp'); await sleep(300);
  assert.ok((await barInfo(A.p)).h <= 70);
  // --vv-shift: alla fält i stapeln och Feedback-knappen flyttas lika mycket
  const t0 = await tops(A.p);
  await A.p.evaluate(() => document.documentElement.style.setProperty('--vv-shift', '-40px'));
  await sleep(100);
  const t1 = await tops(A.p);
  await A.p.evaluate(() => document.documentElement.style.setProperty('--vv-shift', '0px'));
  for (const k of ['#tabbar', '#mbar', '#player.mini', '#fbbox']) assert.equal(t1[k] - t0[k], -40, `${k} följer --vv-shift (${JSON.stringify({ t0, t1 })})`);
  // Bara fjärrkontrollen (filmen stängd): musikfältet är fortfarande ihopfällt
  await A.p.evaluate(async () => { (await import('/m/js/lazy.js')).closeAllPlayers(); });
  await A.p.waitForFunction(() => !document.body.classList.contains('hasmini'));
  const dev = A.p.locator('[role=menu] [role=menuitem]').first();
  for (let i = 0; ; i++) {
    await A.p.evaluate(async () => { (await import('/m/js/lazy.js')).openRemotePicker(document.querySelector('#fbfab')); });
    try { await dev.waitFor({ timeout: 5000 }); break; } catch (e) { if (i === 3) throw e; await A.p.keyboard.press('Escape'); await sleep(500); }
  }
  await dev.click();
  await A.p.waitForSelector('#rbar', { timeout: 15000 });
  await sleep(600);
  const rb = await barInfo(A.p);
  if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, 'falt-ihopfallt-fjarr-390x844.png') });
  assert.ok(rb.h <= 70, `ihopfällt med fjärrkontrollen (${rb.h} px)`);
  const t2 = await tops(A.p);
  await A.p.evaluate(() => document.documentElement.style.setProperty('--vv-shift', '-40px'));
  await sleep(100);
  const t3 = await tops(A.p);
  await A.p.evaluate(() => document.documentElement.style.setProperty('--vv-shift', '0px'));
  for (const k of ['#mbar', '#rbar', '#fbbox']) assert.equal(t3[k] - t2[k], -40, `${k} följer --vv-shift`);
  // Chromecast-fältet (samma uppbyggnad som web/js/player/cast.js) följer också med
  const cast = await A.p.evaluate(() => {
    const bar = document.createElement('div'); bar.id = 'castbar'; bar.innerHTML = '<div class="mleft">Chromecast</div>';
    document.body.classList.add('hascast'); document.body.append(bar);
    const a = bar.getBoundingClientRect().top;
    document.documentElement.style.setProperty('--vv-shift', '-40px');
    const b = bar.getBoundingClientRect().top;
    document.documentElement.style.setProperty('--vv-shift', '0px');
    bar.remove(); document.body.classList.remove('hascast');
    return Math.round(b - a);
  });
  assert.equal(cast, -40, '#castbar följer --vv-shift');
  await A.p.click('#rx');
  await A.p.waitForFunction(() => !document.querySelector('#rbar'));
  await sleep(300);
  assert.ok((await barInfo(A.p)).h > 90, 'utan film och fjärrkontroll: två rader igen');
  assert.deepEqual(A.errors, []);
  await A.ctx.close(); await tv.ctx.close();
});

test('telefon: filmens lilla fönster förstoras med knappen Helskärmsläge (tangentbord) eller ett tryck på titeln (390×844)', { skip, timeout: 90000 }, async () => {
  assert.ok(film);
  await req('/api/me/queue', { method: 'DELETE' });
  const A = await page({ width: 390, height: 844 }, true);
  await A.p.goto(B + '/'); await A.p.waitForSelector('#userbtn');
  await A.p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
  await A.p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
  const mini = () => A.p.evaluate(() => document.querySelector('#player').classList.contains('mini'));
  const toMini = async () => { await A.p.evaluate(async () => { (await import('/m/js/player/overlay.js')).setMini(true); }); await A.p.waitForFunction(() => document.body.classList.contains('hasmini')); await sleep(300); };
  await toMini();
  const info = await A.p.evaluate(() => {
    const b = document.querySelector('#cmini'), r = b.getBoundingClientRect(), pl = document.querySelector('#player');
    const shown = [...pl.querySelectorAll('.crow button')].filter(e => e.offsetWidth > 1 && getComputedStyle(e).display !== 'none').map(e => e.id);
    return { label: b.getAttribute('aria-label'), w: r.width, h: r.height, inside: r.bottom <= pl.getBoundingClientRect().bottom + 0.5 && r.right <= innerWidth, ph: pl.offsetHeight, shown };
  });
  if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, 'film-litet-fonster-390x844.png') });
  assert.equal(info.label, 'Helskärmsläge', JSON.stringify(info));
  assert.ok(info.w >= 24 && info.h >= 24 && info.inside, `knappen syns i fönstret (${JSON.stringify(info)})`);
  assert.ok(info.ph <= 70, `fortfarande en rad (${info.ph} px)`);
  assert.deepEqual(info.shown.sort(), ['cmini', 'cplay', 'cstop'], JSON.stringify(info));
  // Tangentbordet: fokus på knappen och Enter förstorar
  await A.p.focus('#cmini'); await A.p.keyboard.press('Enter');
  await A.p.waitForFunction(() => !document.querySelector('#player').classList.contains('mini'), null, { timeout: 5000 });
  // Ett tryck på titeln förstorar också
  await toMini();
  assert.equal(await mini(), true);
  await A.p.tap('#player .cinfo b');
  await A.p.waitForFunction(() => !document.querySelector('#player').classList.contains('mini'), null, { timeout: 5000 });
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});

test('datorn (1280×800): musikfältet fälls aldrig ihop', { skip, timeout: 60000 }, async () => {
  const A = await page({ width: 1280, height: 800 }, false);
  await withQueue(A.p);
  await A.p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
  await A.p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
  await A.p.evaluate(async () => { (await import('/m/js/player/overlay.js')).setMini(true); });
  await A.p.waitForFunction(() => document.body.classList.contains('hasmini'));
  await sleep(300);
  const b = await barInfo(A.p);
  if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, 'falt-film-1280x800.png') });
  assert.ok(b.btns.includes('mtrack') && b.btns.includes('mnext') && b.btns.includes('mvol') && !b.btns.includes('mexp'), JSON.stringify(b));
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});
