// "Spela på…" med två Chrome-sidor (web/js/player/remote.js, server/remote.js): servern listar bara enheter med
// öppen anslutning, och webben ansluter först när sidan är ritad. Testet mäter hur länge en enhet saknas i listan
// i tre lägen – nyss öppnad flik, efter omstart av servern och flik som tagits över av en ny flik (replaced) – och
// kontrollerar att en öppen meny visar enheten när den ansluter, utan att menyn behöver stängas och öppnas igen.
// Hoppas över utan Google Chrome eller Playwright.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';

const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-playon-'));
const MEDIA = path.join(ROOT, 'media');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, browser, port;
// Svenska (texterna i menyn kontrolleras)
const page = () => loginPage(browser, srv.base, undefined, { locale: 'sv-SE' });
const start = () => startServer({ root: ROOT, media: MEDIA, port, env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
  port = await freePort();
  srv = await start();
  await srv.setup();
  browser = await launchChrome();
});
// Sidorna stängs även när ett prov fallerar, så att nästa prov börjar utan anslutna enheter
afterEach(async () => { for (const c of browser?.contexts() || []) await c.close(); await sleep(300); });
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

// Enheternas namn sätts före sidans skript (remote.name i store), så att de går att känna igen i listan
const named = async (pg, name) => {
  await pg.evaluate((n) => { localStorage.setItem('braxhn-tv.remote.name', JSON.stringify(n)); }, name);
  await pg.reload();
  await pg.waitForFunction(() => !location.hash.includes('login') && document.querySelector('#main, main'), null, { timeout: 30000 });
};
const listed = (pg) => pg.evaluate(async () => { try { const r = await fetch('/api/remote/devices'); return r.ok ? (await r.json()).devices.map(d => d.name) : []; } catch { return []; } });
/** Väntar tills namnet syns i listan (sett från sidan pg). Ger millisekunder, eller null efter max ms. */
async function until(pg, name, max = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < max) { if ((await listed(pg)).includes(name)) return Date.now() - t0; await sleep(50); }
  return null;
}
const menuItems = (pg) => pg.evaluate(() => [...document.querySelectorAll('[role=menu] .mi .mi-label')].map(x => x.textContent.trim()));
const openPicker = (pg) => pg.evaluate(async () => {
  const b = document.createElement('button'); b.id = 'tpick'; b.textContent = 'Spela på'; document.body.append(b);
  (await import('/m/js/lazy.js')).openRemotePicker(b);
});

test('hur länge en enhet saknas i "Spela på…" (nyss öppnad flik, omstart, replaced)', { skip }, async (tc) => {
  const A = await page();
  await named(A.p, 'Telefonen');
  assert.ok(await until(A.p, 'Telefonen') != null, 'telefonen ansluter');

  // 1. Nyss öppnad flik: TV:n öppnar sidan (inloggad sedan tidigare) – hur länge syns den inte för telefonen?
  const B = await page();
  await B.p.evaluate(() => { localStorage.setItem('braxhn-tv.remote.name', JSON.stringify('Vardagsrums-TV')); });
  await until(A.p, 'Vardagsrums-TV', 10000);
  const tv = await B.p.context().newPage();
  await B.p.close(); // den första fliken stängs, så att bara den nya ansluter
  await sleep(500);
  assert.ok(!(await listed(A.p)).includes('Vardagsrums-TV'), 'TV:n är borta när fliken är stängd');
  const t0 = Date.now();
  await tv.goto(srv.base + '/');
  const loaded = Date.now() - t0;
  const fresh = await until(A.p, 'Vardagsrums-TV');
  const fromOpen = fresh == null ? null : fresh + loaded;
  tc.diagnostic(`nyss öppnad flik: sidan laddad efter ${loaded} ms, syns i listan efter ${fromOpen} ms från att fliken öppnades`);
  assert.ok(fresh != null, 'TV:n syns till slut');

  // 2. Omstart av servern: båda sidorna ligger kvar och ansluter igen av sig själva
  await srv.stop();
  srv = await start();
  const t1 = Date.now();
  const [backA, backB] = await Promise.all([until(A.p, 'Telefonen', 40000), until(A.p, 'Vardagsrums-TV', 40000)]);
  tc.diagnostic(`omstart av servern: telefonen tillbaka i listan efter ${backA} ms, TV:n efter ${backB} ms (från att servern svarar igen)`);
  assert.ok(backA != null && backB != null, 'båda ansluter igen inom 40 s');

  // 3. Flik som tagits över: samma webbläsare öppnar en flik till (samma enhetsnyckel), den gamla får replaced.
  const conns = (pg) => pg.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.includes('/api/remote/events')).length);
  const c0 = await conns(tv);
  const tv2 = await tv.context().newPage();
  await tv2.goto(srv.base + '/');
  await sleep(4000); // den nya fliken ansluter och tar över
  const c1 = await conns(tv);
  const inList = (await listed(A.p)).filter(n => n === 'Vardagsrums-TV').length;
  await tv2.close();
  const t2 = Date.now();
  const back = await until(A.p, 'Vardagsrums-TV', 8000);
  const c2 = await conns(tv);
  tc.diagnostic(`replaced: gamla fliken ${c0} anslutningar före, ${c1} medan den nya var öppen, ${c2} efter (TV:n ${inList} gång i listan); `
    + `efter att den nya fliken stängts syns TV:n ${back == null ? 'inte alls på 8000 ms' : `efter ${back} ms`}`);
  if (back == null) {
    await tv.bringToFront();
    const focused = await until(A.p, 'Vardagsrums-TV', 10000);
    tc.diagnostic(`replaced: när den gamla fliken får fokus syns TV:n efter ${focused} ms (${Date.now() - t2} ms efter att den nya stängdes)`);
  }
  await tv.context().close(); await A.close();
});

test('en öppen "Spela på…"-meny visar en enhet som ansluter och den går att välja direkt', { skip }, async (tc) => {
  const A = await page();
  await named(A.p, 'Telefonen');
  assert.ok(await until(A.p, 'Telefonen') != null);
  // TV:n är stängd när menyn öppnas
  await openPicker(A.p);
  await A.p.waitForSelector('[role=menu] .mi');
  const before = await menuItems(A.p);
  tc.diagnostic(`menyn när TV:n inte är ansluten: ${before.join(' | ')}`);
  assert.ok(!before.includes('Vardagsrums-TV'));
  const t0 = Date.now();
  const B = await page();
  await B.p.evaluate(() => { localStorage.setItem('braxhn-tv.remote.name', JSON.stringify('Vardagsrums-TV')); });
  await B.p.reload();
  const server = await until(A.p, 'Vardagsrums-TV');
  // Menyn har varit öppen hela tiden: TV:n ska dyka upp i den
  let shown = null;
  for (let i = 0; i < 100 && shown == null; i++) { if ((await menuItems(A.p)).includes('Vardagsrums-TV')) shown = Date.now() - t0; else await sleep(100); }
  const items = await menuItems(A.p);
  tc.diagnostic(`TV:n i serverns lista efter ${server} ms, i den öppna menyn efter ${shown} ms; menyn: ${items.join(' | ')}`);
  assert.ok(shown != null, `den öppna menyn visar TV:n (menyn: ${items.join(' | ')})`);
  assert.ok(!items.some(x => /Inga andra enheter|Letar efter/.test(x)), 'texten om att inga enheter finns är borta');
  assert.ok(await A.p.evaluate(() => !!document.activeElement?.closest('[role=menu]')), 'fokus stannar i menyn (tangentbord och fjärrkontroll)');
  // Välj TV:n i samma meny: fjärrkontrollen öppnas för den
  await A.p.locator('[role=menu] .mi', { hasText: 'Vardagsrums-TV' }).click();
  await A.p.waitForSelector('#rbar', { timeout: 10000 });
  assert.equal(await A.p.evaluate(() => !!document.querySelector('[role=menu]')), false, 'menyn stängs när man valt');
  await B.close(); await A.close();
});

test('en tom meny säger "Letar efter enheter …" en kort stund innan "Inga andra enheter är anslutna"', { skip }, async () => {
  const A = await page();
  await openPicker(A.p);
  await A.p.waitForSelector('[role=menu] .mi');
  const first = await menuItems(A.p);
  assert.ok(first.some(x => /Letar efter enheter/.test(x)), first.join(' | '));
  await A.p.waitForFunction(() => [...document.querySelectorAll('[role=menu] .mi-label')].some(x => /Inga andra enheter/.test(x.textContent)), null, { timeout: 15000 });
  // Menyn stängs och slutar fråga servern
  await A.p.keyboard.press('Escape');
  assert.equal(await A.p.evaluate(() => !!document.querySelector('[role=menu]')), false);
  const asks = () => A.p.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.includes('/api/remote/devices')).length);
  const n = await asks(); await sleep(3500);
  assert.equal(await asks(), n, 'inga fler frågor till servern när menyn är stängd');
  await A.close();
});

// Felsvar på anslutningen (t.ex. 502 från en omvänd proxy medan servern startar om): webbläsaren ger då upp, och
// spelaren ansluter själv igen – förut efter fast 15 s, nu 1 s, 2 s, 4 s … (retryDelay i web/js/player/remote.js).
// Testet låter anslutningen få 503 i 2 s efter en omstart och mäter hur länge enheten sedan saknas i listan.
test('efter felsvar på anslutningen syns enheten igen inom några sekunder (backoff i stället för 15 s)', { skip }, async (tc) => {
  const A = await page();
  await named(A.p, 'Telefonen');
  assert.ok(await until(A.p, 'Telefonen') != null);
  let refused = 0;
  await A.p.route('**/api/remote/events*', (r) => { refused++; return r.fulfill({ status: 503, contentType: 'text/plain', body: 'servern startar' }); });
  await srv.stop();
  srv = await start();
  // Vänta tills webbläsaren fått sitt första felsvar och sedan 2 s till
  for (let i = 0; i < 100 && !refused; i++) await sleep(100);
  assert.ok(refused > 0, 'anslutningen fick felsvaret');
  await sleep(2000);
  await A.p.unroute('**/api/remote/events*');
  const t0 = Date.now();
  const back = await until(A.p, 'Telefonen', 20000);
  tc.diagnostic(`felsvar: ${refused} nekade försök på 2 s, enheten tillbaka i listan ${back} ms efter att servern svarar normalt igen`);
  assert.ok(back != null && back < 6000, `tillbaka inom 6 s (${back} ms)`);
  // Menyn märker en enhet som ansluter via händelsen devices, inte genom att fråga var 1,5:e sekund
  await openPicker(A.p);
  await A.p.waitForSelector('[role=menu] .mi');
  const asks = () => A.p.evaluate(() => performance.getEntriesByType('resource').filter(e => e.name.includes('/api/remote/devices')).length);
  const n = await asks(); await sleep(4000);
  const polls = await asks() - n;
  tc.diagnostic(`öppen meny med egen anslutning: ${polls} frågor till servern på 4 s (${Date.now() - t0} ms sedan felet)`);
  assert.ok(polls <= 1, `menyn frågar inte var 1,5:e sekund (${polls} frågor på 4 s)`);
  await A.close();
});
