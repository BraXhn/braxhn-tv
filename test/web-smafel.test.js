// Småfel från granskningen 2026-11-30, i riktig Chrome mot testservern (svenska och engelska):
// - Poddavsnittets kort i Fortsätt lyssna: "40 min kvar" på en egen rad som inte klipps (1280×800 och 390×844), och
//   skärmläsarens namn har tiden kvar (web/js/ui/cards.js listenCard).
// - Titelsidan 23:30: sluttiden efter midnatt säger "i morgon" (web/js/core.js endClock, views/item.js whenText).
// - "Spela på…": en enhet med en pausad bok får en undermeny som säger vad som spelas där och vad det byts mot
//   (web/js/player/remote.js insteadLabel) – enhetslistan från servern är låtsad (page.route), resten är på riktigt.
// - Boksidan i TV-läge (?tv=1): fokus på ▶ Lyssna, inte författarlänken (web/js/views/books.js).
// - TV-läge: Enter på länken i minispelaren (författaren) öppnar boken med fokus på ▶ Lyssna, inte kvar i
//   minispelaren (web/js/router.js announcePage).
// Hoppas över utan Google Chrome, Playwright eller ffmpeg. SHOTS=<mapp> sparar skärmbilder (1280×800 och 390×844).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : !hasFfmpeg ? 'ffmpeg saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-smafel-'));
const SHOTS = process.env.SHOTS || '';
let srv, browser;
const S = {};
const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name) }); } };

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(ROOT, 'media', 'Filmer'), { recursive: true });
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=5', '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(ROOT, 'media', 'Filmer', 'Alfa (2001).mp4')]);
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  await srv.setup();
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
  const now = Math.floor(Date.now() / 1000);
  // Filmen: 1 h 2 min, inte påbörjad
  db.exec('UPDATE items SET duration=3720');
  S.alfa = db.prepare("SELECT id FROM items WHERE title='Alfa'").get().id;
  const lib = Number(db.prepare(`INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook',?)`).run(path.join(ROOT, 'media', 'saknas')).lastInsertRowid);
  S.book = Number(db.prepare('INSERT INTO books(library_id,key,title,sort_title,author,duration,added) VALUES(?,?,?,?,?,36000,?)')
    .run(lib, '/b/Mio', 'Mio min Mio', 'mio min mio', 'Astrid Lindgren', now).lastInsertRowid);
  db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,0,?)').run(uid, S.book, 9000, now - 10);
  // Poddavsnittet: 60 min, 20 min lyssnat → 40 min kvar
  db.exec(`INSERT INTO podcasts(id,url,title,added) VALUES(1,'https://example.invalid/feed','Testpodden',${now})`);
  db.exec(`INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(1,1,'g1','Avsnitt ett',3600,'https://example.invalid/1.mp3',${now})`);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,1200,0,?)').run(uid, now - 5);
  db.close();
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

/** Profilens språk (sparas på servern, sidan laddas om vid byte) – den inloggade profilen följer inte Accept-Language */
async function useLang(p, lang) {
  await p.waitForFunction(() => document.querySelector('#main'), null, { timeout: 30000 });
  await p.evaluate(async (l) => { await (await import('/m/js/core.js')).setLang(l); }, lang).catch(() => {}); // omladdningen avbryter
  await p.waitForFunction((l) => document.documentElement.lang === l && document.querySelector('#main'), lang, { timeout: 30000 });
}
const LANGS = [{ lang: 'sv', locale: 'sv-SE' }, { lang: 'en', locale: 'en-GB' }];
const SIZES = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];

test('poddkortet i Fortsätt lyssna: tiden kvar på en egen rad som inte klipps, och i skärmläsarens namn', { skip }, async () => {
  for (const { lang, locale } of LANGS) for (const viewport of SIZES) {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport, locale });
    try {
      await useLang(p, lang);
      await p.goto(srv.base + '/#/');
      const card = '[data-row="listening"] .card[data-listen="podcast:1"]';
      await p.waitForSelector(card, { timeout: 20000 });
      await p.locator(card).scrollIntoViewIfNeeded();
      const r = await p.$eval(card, (c) => ({
        lines: [...c.querySelectorAll('.t, .s')].map(e => ({ text: e.textContent, clipped: e.scrollWidth > e.clientWidth + 1, w: e.clientWidth })),
        label: c.querySelector('.clink').getAttribute('aria-label'),
      }));
      const left = lang === 'sv' ? '40 min kvar' : '40 min left';
      const tag = `${lang} ${viewport.width}: ${JSON.stringify(r)}`;
      const row = r.lines.find(l => l.text === left);
      assert.ok(row, `egen rad med ${left} – ${tag}`);
      assert.equal(row.clipped, false, `raden klipps inte – ${tag}`);
      assert.ok(r.lines.some(l => l.text === 'Testpodden' && !l.clipped), `poddens namn – ${tag}`);
      assert.ok(r.label.includes(left) && r.label.includes('Testpodden') && r.label.includes('Avsnitt ett'), `aria-label – ${tag}`);
      if (lang === 'sv') await shot(p, `poddkort-${viewport.width}x${viewport.height}.png`);
    } finally { await close(); }
  }
});

test('titelsidan 23:30: sluttiden efter midnatt säger "i morgon"', { skip }, async () => {
  for (const { lang, locale } of LANGS) for (const viewport of SIZES) {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport, locale, timezoneId: 'Europe/Stockholm' });
    try {
      await useLang(p, lang);
      await p.clock.install({ time: new Date('2026-11-30T23:30:00+01:00') });
      await p.goto(srv.base + `/#/item/${S.alfa}`);
      await p.reload();
      await p.waitForSelector('#when', { timeout: 20000 });
      const when = await p.$eval('#when', e => e.textContent.trim());
      assert.equal(when, lang === 'sv' ? 'Slutar i morgon 00:32 om du börjar nu' : 'Ends tomorrow at 00:32 if you start now', `${lang} ${viewport.width}`);
      assert.equal(await p.$eval('#when', e => e.scrollWidth <= e.clientWidth + 1), true, 'raden ryms');
      if (lang === 'sv') await shot(p, `sluttid-${viewport.width}x${viewport.height}.png`);
    } finally { await close(); }
  }
});

test('"Spela på…": enheten med en pausad bok säger vad som spelas där och vad det byts mot', { skip }, async () => {
  for (const { lang, locale } of LANGS) {
    const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 390, height: 844 }, locale });
    try {
      await useLang(p, lang);
      await p.route('**/api/remote/devices?*', (r) => r.fulfill({ json: { devices: [
        { id: 'tv1', name: 'Vardagsrummet', mine: true, user: 'admin', playing: { paused: true, title: 'Mio min Mio' } }] } }));
      await p.goto(srv.base + `/#/item/${S.alfa}`);
      await p.waitForSelector('#playon', { timeout: 20000 });
      await p.click('#playon');
      await p.waitForSelector('[role=menu] .mi[aria-haspopup="menu"]', { timeout: 10000 });
      await p.click('[role=menu] .mi[aria-haspopup="menu"]');
      await p.waitForFunction(() => [...document.querySelectorAll('[role=menu] .mi-label')].some(x => /Mio/.test(x.textContent)), null, { timeout: 5000 });
      const labels = await p.$$eval('[role=menu] .mi-label', els => els.map(e => e.textContent.trim()));
      const want = lang === 'sv' ? 'Spela Alfa på Vardagsrummet i stället för Mio min Mio' : 'Play Alfa on Vardagsrummet instead of Mio min Mio';
      assert.ok(labels.includes(want), `${lang}: ${labels.join(' | ')}`);
      assert.ok(!labels.some(l => /här i stället|here instead/.test(l)), labels.join(' | '));
      if (lang === 'sv') await shot(p, 'spela-pa-undermeny-390x844.png');
    } finally { await close(); }
  }
});

test('boksidan i TV-läge: fokus på ▶ Fortsätt/Lyssna, inte författarlänken', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1280, height: 800 }, locale: 'sv-SE' });
  try {
    await useLang(p, 'sv');
    // Fokus flyttas vid sidbyte (inte vid första laddningen): startsidan först, sedan boken
    await p.goto(srv.base + '/?tv=1#/');
    await p.waitForSelector('[data-row="listening"] .card', { timeout: 20000 });
    await p.evaluate((id) => { location.hash = `#/book/${id}`; }, S.book);
    await p.waitForSelector('#bp', { timeout: 20000 });
    await p.waitForFunction(() => document.activeElement && document.activeElement !== document.body, null, { timeout: 10000 });
    await new Promise(r => setTimeout(r, 800));
    const f = await p.evaluate(() => ({ id: document.activeElement.id, text: document.activeElement.textContent.trim(), tag: document.activeElement.tagName }));
    assert.equal(f.id, 'bp', JSON.stringify(f));
  } finally { await close(); }
});

test('TV-läge: länken i minispelaren öppnar boken med fokus på ▶ Fortsätt/Lyssna, inte kvar i minispelaren', { skip }, async () => {
  const { p, close } = await loginPage(browser, srv.base, null, { viewport: { width: 1920, height: 1080 }, locale: 'sv-SE' });
  try {
    await useLang(p, 'sv');
    await p.goto(srv.base + '/?tv=1#/');
    await p.waitForSelector('[data-row="listening"] .card', { timeout: 20000 });
    // Boken i minispelaren (filen finns inte i testet – bara fältet och länken behövs), pausad
    await p.evaluate(async (id) => {
      const a = await (await import('/m/js/lazy.js')).need('audio.js');
      a.playSpoken({ kind: 'book', id, title: 'Mio min Mio', sub: 'Astrid Lindgren', link: `#/book/${id}`, duration: 36000, position: 0,
        files: [{ id: 1, offset: 0, duration: 36000, url: '/api/audiobooks/files/999999/stream' }] });
      a.M.audio.pause();
    }, S.book);
    await p.waitForSelector('#mbar:not([hidden]) #martist');
    // Bara pilar: ner till minispelaren, sedan åt sidan till länken
    const at = () => p.evaluate(() => ({ id: document.activeElement?.id || '', bar: !!document.activeElement?.closest('#mbar') }));
    for (let i = 0; i < 30 && !(await at()).bar; i++) { await p.keyboard.press('ArrowDown'); await new Promise(r => setTimeout(r, 80)); }
    for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      for (let i = 0; i < 8 && (await at()).id !== 'martist'; i++) { await p.keyboard.press(k); await new Promise(r => setTimeout(r, 80)); if (!(await at()).bar) break; }
      if ((await at()).id === 'martist') break;
    }
    assert.equal((await at()).id, 'martist', 'fokus på länken i minispelaren: ' + JSON.stringify(await at()));
    await p.keyboard.press('Enter');
    await p.waitForFunction((id) => location.hash === `#/book/${id}` && document.querySelector('#bp'), S.book, { timeout: 20000 });
    await new Promise(r => setTimeout(r, 800));
    const f = await p.evaluate(() => ({ id: document.activeElement.id, text: document.activeElement.textContent.trim(), inBar: !!document.activeElement.closest('#mbar') }));
    assert.equal(f.id, 'bp', JSON.stringify(f));
    // Nästa Enter går till knappen (boken har inga filer i testet: klicket fångas innan det startar något)
    await p.evaluate(() => document.querySelector('#bp').addEventListener('click', (e) => { window.__bp = true; e.stopImmediatePropagation(); }, { capture: true }));
    await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(() => window.__bp === true), true, 'Enter trycker på ▶ Lyssna');
  } finally { await close(); }
});
