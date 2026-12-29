// Önska en bok i riktig Chrome (js/bookrequest.js) mot en låtsad Readarr: knappen på ljudbokssidan öppnar dialogen,
// man söker, väljer ljudbok, önskar och ser statusen; önskan syns i samma lista som filmerna på Önskningar med
// nedladdningsstatus ur kön, och Readarr-panelen i Administration testar anslutningen och hämtar profilerna.
// Både dator (1280×800) och telefon (390×844). Sätt SHOTS=<mapp> för att spara skärmbilder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';
import { PW } from './media/server.mjs';
import { png } from './helpers/ebook-fixtures.js';
import { freePort } from './helpers/port.js';

const skip = !CHROME || !chromium ? 'Chrome eller Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-webbook-'));
const MEDIA = path.join(ROOT, 'media');
const SHOTS = process.env.SHOTS || null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, browser, B;

// Låtsad Readarr (bara det dialogen och panelen behöver)
const posted = [];
const BOOK = (id, title, year) => ({ foreignBookId: id, title, releaseDate: `${year}-01-01T00:00:00Z`, overview: 'En bok om en stark flicka som bor ensam i Villa Villekulla med en häst och en apa.',
  images: [{ coverType: 'cover', url: '/MediaCover/Books/1/cover.png' }], author: { foreignAuthorId: 'a1', authorName: 'Astrid Lindgren' }, editions: [{ foreignEditionId: 'e' + id, monitored: true }] });
const BOOKS = [BOOK('b1', 'Pippi Långstrump', 1945), BOOK('b2', 'Pippi Långstrump går ombord', 1946), BOOK('b3', 'Pippi Långstrump i Söderhavet', 1948)];
let queue = [];
const fake = http.createServer((q, r) => {
  let body = ''; q.on('data', d => body += d);
  q.on('end', () => {
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    if (q.headers['x-api-key'] !== 'nyckel') return J({ message: 'Unauthorized' }, 401);
    const u = new URL(q.url, 'http://x'), p = u.pathname.replace(/^\/api\/v1/, '');
    if (u.pathname.startsWith('/MediaCover/')) { r.writeHead(200, { 'Content-Type': 'image/png' }); return r.end(png(60, 90)); }
    if (p === '/system/status') return J({ appName: 'Readarr', version: '0.4.18.2805' });
    if (p === '/qualityprofile') return J([{ id: 1, name: 'eBook' }, { id: 2, name: 'Spoken' }]);
    if (p === '/metadataprofile') return J([{ id: 1, name: 'Standard' }]);
    if (p === '/rootfolder') return J([{ path: '/audiobooks/', freeSpace: 3e12 }, { path: '/books/', freeSpace: 3e12 }]);
    if (p === '/search' || p === '/book/lookup') { const term = (u.searchParams.get('term') || '').toLowerCase(); const hits = BOOKS.filter(b => term.split(' ').some(w => w && b.title.toLowerCase().includes(w)));
      return J(p === '/search' ? hits.map(b => ({ foreignId: b.foreignBookId, book: b })) : hits); }
    if (p === '/author') return J([]);
    if (p === '/book' && q.method === 'POST') { const b = JSON.parse(body); posted.push(b); return J({ ...b, id: 40 + posted.length }, 201); }
    if (p === '/queue') return J({ records: queue });
    J({ message: 'NotFound' }, 404);
  });
}).listen(0);
await new Promise(r => fake.once('listening', r));
const FAKE = `http://127.0.0.1:${fake.address().port}`;

async function api(p, { method = 'GET', body, tok } = {}) {
  const r = await fetch(B + p, { method, headers: { ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}

before(async () => {
  if (skip) return;
  for (const d of ['Ljudböcker', 'E-böcker']) fs.mkdirSync(path.join(MEDIA, d), { recursive: true });
  const port = await freePort();
  B = `http://127.0.0.1:${port}`;
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(port), HTTPS_PORT: String(port + 1), CONFIG_DIR: path.join(ROOT, 'config'), MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'),
      TMDB_API_KEY: '', WATCH_FILES: '0', SCAN_INTERVAL: '0', BOOK_METADATA: '0', DLNA: '0' }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  await api('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } });
  const tok = (await api('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true } })).token;
  await api('/api/libraries', { method: 'POST', tok, body: { name: 'Ljudböcker', type: 'audiobook', path: path.join(MEDIA, 'Ljudböcker') } });
  await api('/api/libraries', { method: 'POST', tok, body: { name: 'E-böcker', type: 'ebook', path: path.join(MEDIA, 'E-böcker') } });
  // E-boksinstansen inställd här; ljudboksinstansen ställs in i Administration av testet nedan
  await api('/api/integrations/readarr', { method: 'PUT', tok, body: { ebook: { url: FAKE, key: 'nyckel' } } });
  browser = await launchChrome();
});
after(async () => { await browser?.close(); srv?.kill(); fake.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name) }); } };

test('administration: Readarr för ljudböcker – anslutningstest hämtar profiler och rotmappar, nyckeln visas inte igen', { skip }, async () => {
  const { p, close } = await loginPage(browser, B, null, { locale: 'sv-SE' });
  try {
    await p.goto(B + '/#/admin');
    await p.waitForSelector('#rdaudiobooku');
    await p.fill('#rdaudiobooku', FAKE);
    await p.fill('#rdaudiobookk', 'nyckel');
    await p.click('[data-rdload="audiobook"]');
    await p.waitForFunction(() => /Ansluten till Readarr/.test(document.querySelector('#rdaudiobookst')?.textContent || ''), null, { timeout: 8000 })
      .catch(async (e) => { throw new Error(`${e.message}: ${await p.textContent('#rdaudiobookst')}`); });
    assert.deepEqual(await p.$$eval('#rdaudiobookp option', o => o.map(x => x.textContent)), ['eBook', 'Spoken']);
    await p.selectOption('#rdaudiobookp', '2'); await p.selectOption('#rdaudiobookr', '/audiobooks/');
    assert.equal(await p.inputValue('#rdaudiobookk'), '', 'nyckeln töms ur fältet');
    await p.click('#rdform button.primary');
    await p.waitForFunction(() => /Sparat/.test(document.body.textContent));
    await p.locator('#adm-readarr').scrollIntoViewIfNeeded();
    if (SHOTS) await p.locator('#adm-readarr').screenshot({ path: path.join(SHOTS, 'admin-readarr-1280.png') });
    const html = await p.content();
    assert.ok(!html.includes('"nyckel"') && !/value="nyckel"/.test(html), 'nyckeln finns inte i sidan');
  } finally { await close(); }
});

for (const [w, h, name] of [[1280, 800, 'dator'], [390, 844, 'telefon']]) {
  test(`önska en ljudbok från ljudbokssidan (${name} ${w}×${h}) och se den på Önskningar`, { skip }, async () => {
    const { p, close } = await loginPage(browser, B, null, { viewport: { width: w, height: h }, locale: 'sv-SE' });
    try {
      const errors = []; p.on('pageerror', e => errors.push(e.message));
      await p.goto(B + '/#/books');
      await p.waitForSelector('#breq');
      await p.click('#breq');
      await p.waitForSelector('dialog.bookreq[open] #brq');
      assert.equal(await p.inputValue('#brfmt'), 'audiobook', 'ljudbokssidan väljer ljudbok');
      await p.fill('#brq', 'pippi'); await p.press('#brq', 'Enter');
      await p.waitForSelector('[data-bradd]');
      await p.waitForFunction(() => [...document.querySelectorAll('dialog.bookreq img')].every(i => i.complete && i.naturalWidth > 0));
      assert.equal(await p.locator('dialog.bookreq .mcard').count(), 3);
      await shot(p, `bokdialog-${w}.png`);
      const n = posted.length;
      await p.locator('[data-bradd]').first().click();
      await p.waitForFunction(() => /Laddas ner/.test(document.querySelector('dialog.bookreq .mcard')?.textContent || ''), null, { timeout: 8000 })
        .catch(async (e) => { throw new Error(`${e.message}: ${await p.textContent('dialog.bookreq .mcard')} ${errors.join(' ')}`); });
      assert.equal(posted.length, n + 1, 'administratörens önskan skickas direkt till Readarr');
      assert.equal(posted.at(-1).author.qualityProfileId, 2); assert.equal(posted.at(-1).author.rootFolderPath, '/audiobooks/');
      await shot(p, `bokdialog-onskad-${w}.png`);
      // Formatbyte: e-bok är inte önskad än
      await p.selectOption('#brfmt', 'ebook');
      assert.equal(await p.locator('dialog.bookreq .mcard').first().locator('[data-bradd]').count(), 1);
      await p.keyboard.press('Escape');
      queue = [{ bookId: 41, size: 1000, sizeleft: 400, status: 'downloading', trackedDownloadState: 'downloading', estimatedCompletionTime: new Date(Date.now() + 1200e3).toISOString() }];
      await p.goto(B + '/#/requests');
      await p.waitForSelector('#rqbook');
      await p.waitForFunction(() => /Ljudbok · Astrid Lindgren/.test(document.querySelector('main')?.textContent || ''));
      const row = await p.locator('main .rq-card', { hasText: 'Ljudbok' }).first().textContent();
      assert.match(row, /Pippi Långstrump/);
      if (w === 1280) assert.match(row, /Laddas ner: 60 % · klar om 20 min/);
      await shot(p, `onskningar-${w}.png`);
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(wide <= 1, `sidan skrollar inte i sidled (${wide} px)`);
      assert.deepEqual(errors, []);
    } finally { await close(); }
  });
}
