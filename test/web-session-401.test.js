// Ett 401 mitt i en film (web/js/core.js api()) och spelarens historikpost (web/js/player/overlay.js), i riktig Chrome.
// - Ett enstaka 401 på ett bakgrundsanrop medan sessionen fortfarande gäller (t.ex. ett anrop som var på väg när en
//   annan flik bytte profil) ska inte stänga filmen och skicka sidan till inloggningen.
// - Är sessionen borta på riktigt (utloggad på en annan enhet, återkallad) stoppas filmen och inloggningen visas,
//   med ett besked om varför.
// - En spelare som stängs med en navigering direkt efter (skärmtiden slut → #/timeup) ska inte lämna kvar en död
//   historikpost, och historiken ska inte hoppa tillbaka till sidan man lämnade.
// Hoppas över utan Google Chrome, Playwright eller ffmpeg.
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
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-401-'));
let srv, browser, film;

before(async () => {
  if (skip) return;
  const dir = path.join(ROOT, 'media', 'Filmer'); fs.mkdirSync(dir, { recursive: true });
  // Vanlig H.264/AAC: spelas direkt eller med remux, ingen omkodning behövs
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '60',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', path.join(dir, 'Kort Film (2024).mp4')]);
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  await srv.setup();
  film = (await srv.req('/api/libraries/1/items')).data.items.find(x => /Kort Film/.test(x.title));
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

/** Ny inloggad sida som spelar filmen från titelsidan och visar bild */
async function playing() {
  const pg = await loginPage(browser, srv.base);
  await pg.p.evaluate((id) => { location.hash = '#/item/' + id; }, film.id);
  await pg.p.waitForSelector('#main h1', { timeout: 15000 });
  await installProbes(pg.p);
  const f = await pg.p.evaluate(async (id) => { window.__L.play(id, 0); return window.__frame(t => t > 0.5, 30000); }, film.id);
  assert.ok(f.ms != null, `filmen startade inte: ${f.state}`);
  return pg;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** Ett bakgrundsanrop via api() som spelaren och menyraden gör (skärmtiden, Spela på…) */
const bgCall = (p) => p.evaluate(async () => { const core = await import('/m/js/core.js');
  try { await core.api('/screentime', { bg: true }); return 'ok'; } catch (e) { return 'fel: ' + e.message; } });

test('ett enstaka 401 i bakgrunden medan sessionen gäller: filmen spelar vidare och sidan ligger kvar', { skip }, async () => {
  const pg = await playing();
  const hash = await pg.p.evaluate(() => location.hash);
  let hits = 0;
  await pg.p.route('**/api/screentime', (r) => { hits++; return r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Inte inloggad' }) }); });
  const res = await bgCall(pg.p);
  await pg.p.unroute('**/api/screentime');
  assert.equal(hits, 1, 'förutsättning: anropet fick 401');
  assert.match(res, /^fel/, 'anropet som fick 401 misslyckas (det ger inget svar)');
  await sleep(1000);
  const r = await pg.p.evaluate(() => ({ hash: location.hash, gone: window.__gone(), mini: !!window.__V.P?.mini }));
  assert.equal(r.gone, '', 'filmen stängdes av ett 401 fast sessionen gäller');
  assert.equal(r.hash, hash, 'sidan bytte till inloggningen');
  const m = await pg.p.evaluate(() => window.__moves(1500));
  assert.ok(m.same && m.played > 0.5 && !m.paused, `filmen står still efter 401: ${JSON.stringify(m)}`);
  // Sessionen gäller fortfarande: nästa anrop går igenom
  assert.equal(await bgCall(pg.p), 'ok');
  await pg.close();
});

test('utloggad på riktigt mitt i filmen (sessionen återkallad): filmen stoppas och inloggningen visas med ett besked', { skip }, async () => {
  const pg = await playing();
  // Som "Logga ut alla andra enheter" i Mitt konto på en annan enhet (srv.req har en egen session)
  const rv = await srv.req('/api/me/sessions/revoke-others', { method: 'POST', headers: { origin: srv.base } });
  assert.equal(rv.status, 200, 'förutsättning: de andra enheterna loggades ut');
  await bgCall(pg.p);
  await pg.p.waitForFunction(() => location.hash.startsWith('#/login'), null, { timeout: 10000 });
  const r = await pg.p.evaluate(() => ({ vid: !!document.querySelector('#vid'), player: !!window.__V.P, toast: document.querySelector('#toast')?.textContent || '' }));
  assert.equal(r.vid || r.player, false, 'filmen spelar vidare fast användaren är utloggad');
  assert.match(r.toast, /utloggad|signed out/i, `inget besked om varför inloggningen visas (toast: "${r.toast}")`);
  await pg.close();
});

test('spelaren stängs och sidan byts i samma stund (skärmtiden slut): ingen död historikpost, Bakåt går till sidan före', { skip }, async () => {
  const pg = await playing();
  const item = await pg.p.evaluate(() => location.hash);
  // Som closePlayer(false); timeUp() i sendProgress (video.js): stäng och byt sida direkt
  await pg.p.evaluate(() => { window.__V.closePlayer(false); location.hash = '#/search'; });
  await sleep(500);
  assert.equal(await pg.p.evaluate(() => location.hash), '#/search', 'sidan hoppade tillbaka efter navigeringen');
  await pg.p.evaluate(() => history.back());
  await sleep(500);
  const a = await pg.p.evaluate(() => ({ hash: location.hash, ov: !!history.state?.overlay }));
  assert.equal(a.hash, item, 'Bakåt från nya sidan går till titelsidan');
  assert.equal(a.ov, false, 'Bakåt hamnade på spelarens gamla historikpost (ett extra tryck på Bakåt behövs)');
  await pg.close();
});

test('spelaren stängs och en navigering startar strax efter (innan Bakåt hunnit): man hamnar på den nya sidan', { skip }, async () => {
  const pg = await playing();
  const item = await pg.p.evaluate(() => location.hash);
  // Spelarens history.back() körs i en timer; navigeringen här kommer efter den, men innan bakåtsteget gått igenom
  await pg.p.evaluate(() => { window.__V.closePlayer(false); setTimeout(() => { location.hash = '#/search'; }, 0); });
  await sleep(800);
  assert.equal(await pg.p.evaluate(() => location.hash), '#/search', 'spelarens history.back() tog användaren tillbaka från sidan den just öppnat');
  // Ett tryck på Bakåt räcker till titelsidan (spelarens gamla post hoppas över)
  await pg.p.evaluate(() => history.back());
  await sleep(500);
  const r = await pg.p.evaluate(() => ({ hash: location.hash, ov: !!history.state?.overlay }));
  assert.deepEqual(r, { hash: item, ov: false });
  await pg.close();
});

test('Bakåt gör filmen till ett litet fönster och Framåt ger helskärm igen', { skip }, async () => {
  const pg = await playing();
  const item = await pg.p.evaluate(() => location.hash);
  await pg.p.evaluate(() => history.back());
  await sleep(500);
  assert.deepEqual(await pg.p.evaluate(() => ({ mini: !!window.__V.P?.mini, hash: location.hash })), { mini: true, hash: item });
  await pg.p.evaluate(() => history.forward());
  await sleep(500);
  const r = await pg.p.evaluate(() => ({ mini: !!window.__V.P?.mini, hash: location.hash, gone: window.__gone() }));
  assert.deepEqual(r, { mini: false, hash: item, gone: '' }, 'Framåt till spelarens historikpost');
  // Och Bakåt igen ger litet fönster (spelarens post gäller på nytt)
  await pg.p.evaluate(() => history.back());
  await sleep(500);
  assert.equal(await pg.p.evaluate(() => !!window.__V.P?.mini), true);
  await pg.close();
});
