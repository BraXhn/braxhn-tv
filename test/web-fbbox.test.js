// Feedback-knappen (#fbbox, web/js/feedback.js) på en telefon (390×844) får aldrig ligga bakom flikraden, musikfältet,
// filmens lilla fönster, fjärrkontrollen eller varandra: knappen ritas ovanför alla fält som syns samtidigt, och
// punkten mitt på knappen träffar knappen. Riktiga fält: musikkön återställs, en film spelas i litet fönster och en
// andra webbläsare styrs med "Spela på…". Hoppas över om ffmpeg eller Playwright saknas.
// SHOTS=<mapp> sparar skärmbilder.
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
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-fbbox-'));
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

async function page(viewport = { width: 390, height: 844 }) {
  const ctx = await browser.newContext({ viewport, bypassCSP: true, hasTouch: true, isMobile: true });
  await ctx.addCookies([{ name: 'kt', value: await webCookie(), url: B }]);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  return { ctx, p, errors };
}
/** Var knappen ligger och vilka synliga fält den överlappar eller ligger bakom */
const where = (p) => p.evaluate(() => {
  const fab = document.querySelector('#fbfab');
  if (!fab || !fab.offsetParent) return { shown: false };
  const f = fab.getBoundingClientRect();
  const bars = ['#tabbar', '#mbar', '#player.mini', '#rbar', '#castbar'].map(s => document.querySelector(s))
    .filter(e => e && !e.hidden && getComputedStyle(e).display !== 'none' && e.offsetHeight);
  const over = bars.filter(e => { const r = e.getBoundingClientRect(); return r.top < f.bottom && r.bottom > f.top && r.left < f.right && r.right > f.left; })
    .map(e => '#' + e.id + (e.classList.contains('mini') ? '.mini' : ''));
  const hit = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2);
  const tops = Object.fromEntries(bars.map(e => ['#' + e.id, Math.round(e.getBoundingClientRect().top)]));
  return { shown: true, top: Math.round(f.top), bottom: Math.round(f.bottom), over, hit: !!hit && fab.contains(hit), tops, H: innerHeight };
});

test('feedback-knappen ligger ovanför flikraden, musikfältet, filmens lilla fönster och fjärrkontrollen (390×844)', { skip, timeout: 120000 }, async () => {
  assert.ok(film, 'filmen skannades'); assert.equal(L.length, 2);
  assert.equal((await req('/api/me/queue', { method: 'PUT', body: { ids: L, idx: 0, pos: 2 } })).status, 200);
  // En andra webbläsare (TV:n) som går att styra
  const tv = await page({ width: 1280, height: 800 });
  await tv.p.goto(B + '/'); await tv.p.waitForSelector('#userbtn');
  await tv.p.evaluate(async () => { (await import('/m/js/lazy.js')).startRemote(); });
  const A = await page();
  await A.p.goto(B + '/');
  await A.p.waitForFunction(() => document.querySelector('#mbar') && !document.querySelector('#mbar').hidden && document.querySelector('#fbfab'), null, { timeout: 20000 });
  await sleep(500);
  const res = {};
  const look = async (name) => {
    res[name] = await where(A.p);
    if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, `fbbox-${name}-390x844.png`) });
  };
  await look('musik');
  // Filmen i litet fönster samtidigt som musikfältet
  await A.p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
  await A.p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
  await A.p.evaluate(async () => { (await import('/m/js/player/overlay.js')).setMini(true); });
  await A.p.waitForFunction(() => document.body.classList.contains('hasmini'));
  await sleep(500);
  await look('musik-film');
  // Fjärrkontrollen för TV:n dessutom
  await A.p.evaluate(async () => { (await import('/m/js/lazy.js')).openRemotePicker(document.querySelector('#fbfab')); });
  const dev = A.p.locator('[role=menu] [role=menuitem]').first();
  await dev.waitFor({ timeout: 15000 });
  await dev.click();
  await A.p.waitForSelector('#rbar', { timeout: 15000 });
  await sleep(800);
  await look('musik-film-fjarr');
  // Bara fjärrkontrollen och musiken (filmen stängd)
  await A.p.evaluate(async () => { (await import('/m/js/lazy.js')).closeAllPlayers(); });
  await A.p.waitForFunction(() => !document.body.classList.contains('hasmini'));
  await sleep(300);
  await look('musik-fjarr');
  for (const [name, r] of Object.entries(res)) {
    assert.ok(r.shown, `${name}: knappen syns`);
    assert.deepEqual(r.over, [], `${name}: knappen ligger över ${r.over.join(', ')} (${JSON.stringify(r)})`);
    assert.ok(r.hit, `${name}: mitten av knappen träffar inte knappen (${JSON.stringify(r)})`);
    assert.ok(r.top >= 60, `${name}: knappen är för högt upp (${r.top})`);
  }
  assert.deepEqual(A.errors, []);
  // Stängd fjärrkontroll och musik: tillbaka till platsen ovanför flikraden
  await A.p.click('#rx'); await A.p.click('#mx');
  await A.p.waitForFunction(() => document.querySelector('#mbar').hidden && !document.querySelector('#rbar'));
  await sleep(300);
  const tab = await A.p.evaluate(() => [Math.round(document.querySelector('#fbfab').getBoundingClientRect().bottom), Math.round(document.querySelector('#tabbar').getBoundingClientRect().top)]);
  assert.ok(tab[0] < tab[1] && tab[1] - tab[0] <= 30, `ovanför flikraden, nära den: ${tab}`);
  await A.ctx.close(); await tv.ctx.close();
});

test('feedback-knappen på datorn (1280×800): ovanför musikfältet, och 18 px från kanten utan fält', { skip, timeout: 60000 }, async () => {
  assert.equal((await req('/api/me/queue', { method: 'PUT', body: { ids: L, idx: 0, pos: 2 } })).status, 200);
  const A = await page({ width: 1280, height: 800 });
  await A.p.goto(B + '/');
  await A.p.waitForFunction(() => document.querySelector('#mbar') && !document.querySelector('#mbar').hidden && document.querySelector('#fbfab'), null, { timeout: 20000 });
  await sleep(500);
  const r = await where(A.p);
  if (SHOTS) await A.p.screenshot({ path: path.join(SHOTS, 'fbbox-musik-1280x800.png') });
  assert.deepEqual(r.over, [], JSON.stringify(r)); assert.ok(r.hit, JSON.stringify(r));
  await A.p.click('#mx');
  await A.p.waitForFunction(() => document.querySelector('#mbar').hidden);
  await sleep(300);
  assert.equal(await A.p.evaluate(() => Math.round(innerHeight - document.querySelector('#fbfab').getBoundingClientRect().bottom)), 18);
  assert.deepEqual(A.errors, []);
  await A.ctx.close();
});

// Alla fält längst ner (flikraden, musikfältet, filmens lilla fönster, Chromecast-fältet, fjärrkontrollen, meddelandet och
// Feedback-knappen) staplas utan att täcka varandra (web/js/ui/bars.js). I varje kombination ska mitten av varje synlig
// knapp träffa den knappen, och sidans sista rad gå att rulla fram ovanför fälten. Chromecast-fältet går inte att få
// fram utan en mottagare: testet lägger in ett med samma uppbyggnad som web/js/player/cast.js.
/** Fel i den nuvarande kombinationen (tom lista = allt går att träffa) */
const stackProblems = (p) => p.evaluate(async () => {
  const vis = (e) => e && !e.hidden && e.offsetHeight > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const name = (e) => '#' + e.id + (e.classList.contains('mini') ? '.mini' : '');
  const bars = ['#tabbar', '#mbar', '#player.mini', '#castbar', '#rbar', '#toast.on', '#fbbox'].map(s => document.querySelector(s)).filter(vis);
  const bad = [];
  const R = (e) => e.getBoundingClientRect();
  for (let i = 0; i < bars.length; i++) {
    for (let j = i + 1; j < bars.length; j++) {
      const a = R(bars[i]), b = R(bars[j]);
      const dx = Math.min(a.right, b.right) - Math.max(a.left, b.left), dy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (dx > 1 && dy > 1) bad.push(`${name(bars[i])} och ${name(bars[j])} överlappar ${Math.round(dy)} px`);
    }
  }
  for (const bar of bars) {
    const r = R(bar);
    if (r.top < 0 || r.bottom > innerHeight + 1) bad.push(`${name(bar)} utanför skärmen (${Math.round(r.top)}–${Math.round(r.bottom)})`);
    for (const c of bar.querySelectorAll('button, a[href], select, input, [role=slider], video')) {
      if (!vis(c) || c.closest('[hidden]') || c.offsetWidth < 2) continue; // filmens volymreglage är 0 px brett tills pekaren är över
      const q = R(c), x = q.left + q.width / 2, y = q.top + q.height / 2;
      // Knappar som är bortrullade i en rad med egen rullning (musikfältets knapprad på en smal telefon) räknas inte
      let clipped = false;
      for (let a = c.parentElement; a && a !== bar.parentElement; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (st.overflowX !== 'visible' || st.overflowY !== 'visible') { const ar = R(a); if (x < ar.left || x > ar.right || y < ar.top || y > ar.bottom) clipped = true; }
      }
      if (clipped) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !c.contains(hit)) bad.push(`${name(bar)} ${c.id || c.getAttribute('aria-label') || c.tagName}: träffar ${hit ? (hit.closest('[id]') ? '#' + hit.closest('[id]').id : hit.tagName) : 'inget'}`);
    }
  }
  // Sidans sista rad ska gå att rulla fram ovanför fälten
  const main = document.querySelector('main'), last = main.lastElementChild;
  scrollTo(0, document.documentElement.scrollHeight);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const lows = bars.filter(e => e.id !== 'toast' && e.id !== 'fbbox').map(e => R(e).top);
  if (last && lows.length && R(last).bottom > Math.min(...lows) + 1) bad.push(`sidans sista rad (${Math.round(R(last).bottom)}) ligger bakom fälten (${Math.round(Math.min(...lows))})`);
  scrollTo(0, 0);
  return bad;
});
const fakeCast = (p, on) => p.evaluate((on) => {
  document.querySelector('#castbar')?.remove();
  document.body.classList.toggle('hascast', on);
  if (!on) return;
  const bar = document.createElement('div'); bar.id = 'castbar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Chromecast');
  bar.innerHTML = `<div class="mleft"><div class="castico" aria-hidden="true">📺</div><div class="mtxt"><b id="cxtitle">Provfilm</b><span id="cxdev" class="muted small">Vardagsrummet</span></div></div>
    <div class="mmid"><div class="row mctl"><button class="ghost small" id="cxback" aria-label="10 s bakåt">↺10</button><button class="primary" id="cxplay" aria-label="Pausa">⏸</button>
      <button class="ghost small" id="cxfwd" aria-label="10 s framåt">10↻</button><button class="ghost small" id="cxstop" aria-label="Sluta casta">⏹</button></div>
      <div class="mseek"><span class="small muted">0:00</span><div class="track" id="cxtrack" role="slider" tabindex="0" aria-label="Spola"><i></i></div><span class="small muted">0:30</span></div></div>
    <div class="mright"><button class="ghost small" id="cxmute" aria-label="Ljud av">🔊</button><input type="range" id="cxvol" min="0" max="1" step="0.05" aria-label="Volym"></div>`;
  document.body.append(bar);
}, on);

for (const [w, h, mobile] of [[390, 844, true], [1280, 800, false]]) {
  test(`alla fält längst ner går att träffa i alla kombinationer (${w}×${h})`, { skip, timeout: 240000 }, async () => {
    assert.ok(film, 'filmen skannades');
    assert.equal((await req('/api/me/queue', { method: 'PUT', body: { ids: L, idx: 0, pos: 2 } })).status, 200);
    const tv = await page({ width: 1280, height: 800 });
    await tv.p.goto(B + '/'); await tv.p.waitForSelector('#userbtn');
    await tv.p.evaluate(async () => { (await import('/m/js/lazy.js')).startRemote(); });
    // TV:n måste ha anmält sig innan "Spela på…" kan visa den (under last tar det en stund)
    for (let i = 0; i < 100; i++) { const r = await req('/api/remote/devices'); if ((r.data?.devices || []).length) break; await sleep(200); }
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, bypassCSP: true, hasTouch: mobile, isMobile: mobile });
    await ctx.addCookies([{ name: 'kt', value: await webCookie(), url: B }]);
    const p = await ctx.newPage();
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.goto(B + '/');
    await p.waitForFunction(() => document.querySelector('#mbar') && !document.querySelector('#mbar').hidden && document.querySelector('#fbfab'), null, { timeout: 20000 });
    await sleep(500);
    const found = {};
    const look = async (name) => {
      for (const cast of [false, true]) {
        await fakeCast(p, cast);
        await p.evaluate(async () => (await import('/m/js/core.js')).toast('Sparat i Min lista'));
        await sleep(450);
        const key = name + (cast ? '+chromecast' : '');
        found[key] = await stackProblems(p);
        if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `falt-${key}-${w}x${h}.png`) });
      }
      await fakeCast(p, false);
    };
    const playMini = async () => {
      await p.evaluate(async (id) => { const l = await import('/m/js/lazy.js'); await l.play(id); }, film);
      await p.waitForSelector('#player:not([hidden]) #vid', { timeout: 20000 });
      await p.evaluate(async () => { (await import('/m/js/player/overlay.js')).setMini(true); });
      await p.waitForFunction(() => document.body.classList.contains('hasmini'));
      await sleep(500);
    };
    const closeFilm = async () => {
      await p.evaluate(async () => { (await import('/m/js/lazy.js')).closeAllPlayers(); });
      await p.waitForFunction(() => !document.body.classList.contains('hasmini'));
      await sleep(300);
    };
    await look('musik');
    await playMini();
    await look('musik+film');
    const dev = p.locator('[role=menu] [role=menuitem]').first();
    for (let i = 0; ; i++) { // listan kan vara tom om TV:n ännu inte syns: stäng och öppna igen
      await p.evaluate(async () => { (await import('/m/js/lazy.js')).openRemotePicker(document.querySelector('#fbfab')); });
      try { await dev.waitFor({ timeout: 5000 }); break; } catch (e) { if (i === 3) throw e; await p.keyboard.press('Escape'); await sleep(500); }
    }
    await dev.click();
    await p.waitForSelector('#rbar', { timeout: 15000 });
    await sleep(800);
    await look('musik+film+fjarr');
    await closeFilm();
    await look('musik+fjarr');
    await p.click('#mx');
    await p.waitForFunction(() => document.querySelector('#mbar').hidden);
    await sleep(300);
    await look('fjarr');
    await playMini();
    await look('fjarr+film');
    await p.click('#rx');
    await p.waitForFunction(() => !document.querySelector('#rbar'));
    await sleep(300);
    await look('film');
    await closeFilm();
    await look('inget');
    const fails = Object.entries(found).filter(([, v]) => v.length);
    assert.deepEqual(fails, [], fails.map(([k, v]) => `${k}: ${v.join('; ')}`).join('\n'));
    assert.deepEqual(errors, []);
    await ctx.close(); await tv.ctx.close();
  });
}
