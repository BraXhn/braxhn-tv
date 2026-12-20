// Vyer i webben från granskningen 2026-12-20, i Chromium (Playwright) mot en riktig testserver:
// - Första kontot: rubriken (h1 och flikens titel) säger "Skapa administratörskonto", inte "Logga in" (views/login.js).
// - TV-guiden (#/guide) utan TV-källa: samma tomma vy som Live-TV, inget tomt rutnät (views/live.js).
// - Årssammanfattningen: Mest sett visar bildrutan för en film utan affisch och ber aldrig om en affisch som saknas
//   (server/wrapped.js skickar poster/thumb, views/wrapped.js).
// - "Vem tittar?": ingen minispelare med förra profilens musikkö innan någon valt profil; kön visas när man går vidare
//   (router.js restoreQueue).
// Hoppas över om ffmpeg eller Playwright saknas. SHOTS=<mapp> sparar skärmbilder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
const skip = !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-vyer-'));
const MEDIA = path.join(ROOT, 'media');
const SHOTS = process.env.SHOTS || '';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
let srv, browser;
const S = {};
const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name) }); } };

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
  ff('-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=5', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(MEDIA, 'Filmer', 'Alfa (2001).mp4'));
  const alb = path.join(MEDIA, 'Musik', 'Artisten', 'Skivan'); fs.mkdirSync(alb, { recursive: true });
  ff('-f', 'lavfi', '-i', 'sine=f=330:r=44100:d=20', '-ac', '1', '-c:a', 'flac', '-metadata', 'title=Låt 1', '-metadata', 'artist=Artisten', '-metadata', 'album=Skivan',
    '-metadata', 'track=1', path.join(alb, '01 Låt 1.flac'));
  srv = await startServer({ root: ROOT, media: MEDIA, port: await freePort(), env: { TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none', MUSIC_SONIC: '0', MUSIC_LOUDNESS: '0' } });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

async function page(viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  return { p, errors, close: () => ctx.close() };
}
async function loggedIn(hash, viewport) {
  const x = await page(viewport);
  await x.p.goto(srv.base + '/#/login');
  await x.p.fill('#n', 'admin'); await x.p.fill('#p', PW); await x.p.keyboard.press('Enter');
  await x.p.waitForFunction(() => !location.hash.includes('login'), null, { timeout: 30000 });
  // Ny laddning på sidan (som när man kommer tillbaka till fliken), inte bara ett byte av #
  await x.p.goto(srv.base + '/#/' + hash);
  await x.p.reload();
  await x.p.waitForFunction(() => document.querySelector('#main') && !document.querySelector('#main[aria-busy]') && !document.querySelector('#main .sk'), null, { timeout: 20000 });
  return x;
}

test('första kontot: rubriken och flikens titel säger Skapa administratörskonto', { skip, timeout: 60000 }, async () => {
  const { p, errors, close } = await page();
  await p.goto(srv.base + '/');
  await p.waitForSelector('#main form #n');
  await p.waitForFunction(() => /BraXhn TV/.test(document.title) && document.title !== 'BraXhn TV');
  assert.equal(await p.textContent('#main h1'), 'Skapa administratörskonto');
  assert.equal(await p.title(), 'Skapa administratörskonto – BraXhn TV');
  assert.equal(await p.$$eval('#main h1', hs => hs.length), 1, 'en rubrik');
  await shot(p, 'forsta-kontot.png');
  assert.deepEqual(errors, []);
  await close();
  // Sedan: vanliga inloggningen heter Logga in
  await srv.setup();
  assert.equal((await srv.req('/api/libraries', { method: 'POST', body: { name: 'Musik', type: 'music', path: path.join(MEDIA, 'Musik') } })).status, 200);
  for (let i = 0; i < 120; i++) { await sleep(500); const s = (await srv.req('/api/scan')).data; if (!s.running && s.last && (await srv.req('/api/me/queue')).status === 200) break; }
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  for (let i = 0; i < 60 && !db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n; i++) await sleep(500);
  S.track = db.prepare('SELECT id FROM tracks').get()?.id;
  S.alfa = db.prepare("SELECT id FROM items WHERE title='Alfa'").get()?.id;
  S.uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
  // Alfa har ingen affisch (inget TMDB) men en bildruta; spelad i år
  db.prepare('UPDATE items SET poster=0, thumb=1 WHERE id=?').run(S.alfa);
  db.prepare('INSERT INTO plays(user_id,item_id,ts) VALUES(?,?,?)').run(S.uid, S.alfa, Math.floor(Date.now() / 1000) - 60);
  db.close();
  assert.ok(S.track && S.alfa, JSON.stringify(S));
  const l = await page();
  await l.p.goto(srv.base + '/#/login');
  await l.p.waitForSelector('#main form #n');
  assert.equal(await l.p.textContent('#main h1'), 'Logga in');
  await l.close();
});

test('TV-guiden utan TV-källa: samma tomma vy som Live-TV', { skip, timeout: 60000 }, async () => {
  assert.ok(S.uid, 'förra testet skapade kontot');
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const { p, errors, close } = await loggedIn('guide', viewport);
    await p.waitForSelector('#main .state.empty');
    assert.equal((await p.textContent('#main .state.empty h2')).trim(), 'Inga kanaler ännu');
    assert.equal(await p.$('#main .gtimes'), null, 'inget tomt rutnät');
    assert.equal(await p.getAttribute('#main .state.empty a.btn', 'href'), '#/admin');
    await shot(p, `guide-tom-${viewport.width}.png`);
    assert.deepEqual(errors, []);
    await close();
  }
});

test('årssammanfattningen: Mest sett visar bildrutan och ber inte om en affisch som saknas', { skip, timeout: 60000 }, async () => {
  assert.ok(S.alfa);
  const { p, errors, close } = await page();
  const missing = [];
  p.on('response', r => { if (/\/api\/image\/\d+\/poster/.test(r.url()) && r.status() === 404) missing.push(r.url()); });
  await p.goto(srv.base + '/#/login');
  await p.fill('#n', 'admin'); await p.fill('#p', PW); await p.keyboard.press('Enter');
  await p.waitForFunction(() => !location.hash.includes('login'), null, { timeout: 30000 });
  await p.goto(srv.base + '/#/wrapped');
  const card = `#main a.card[href="#/item/${S.alfa}"]`;
  await p.waitForSelector(card, { timeout: 20000 });
  await p.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 5000 }).catch(() => {});
  const src = await p.$eval(card, (a) => a.querySelector('img')?.getAttribute('src') || '');
  assert.match(src, new RegExp(`/api/image/${S.alfa}/thumb`), src);
  assert.deepEqual(missing, []);
  await shot(p, 'wrapped-mest-sett.png');
  assert.deepEqual(errors, []);
  await close();
});

test('Vem tittar?: ingen minispelare med förra kön innan profilen är vald', { skip, timeout: 90000 }, async () => {
  assert.ok(S.track);
  assert.equal((await srv.req('/api/profiles', { method: 'POST', body: { name: 'Barnet', maxAge: 7 } })).status, 200);
  assert.equal((await srv.req('/api/me/queue', { method: 'PUT', body: { ids: [S.track], idx: 0, pos: 2 } })).status, 200);
  const { p, errors, close } = await loggedIn('profiles');
  await p.waitForSelector('.plist .pcard');
  // restoreQueue körs när sidan är ledig (idle) – vänta så att kön hade hunnit visas
  await sleep(2500);
  const bar = () => p.evaluate(() => { const b = document.querySelector('#mbar'); return !!b && !b.hidden; });
  assert.equal(await bar(), false, 'minispelaren syns inte på profilvalet');
  await shot(p, 'profilval-utan-spelare.png');
  // Fortsätt som admin: kön visas pausad som vanligt
  await p.click('#pdone');
  await p.waitForFunction(() => { const b = document.querySelector('#mbar'); return b && !b.hidden; }, null, { timeout: 15000 });
  assert.match(await p.textContent('#mtitle'), /Låt 1/);
  assert.deepEqual(errors, []);
  await close();
});
