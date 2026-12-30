// Rensningen i webben (web/js/views/admin-cleanup.js) i riktig Chrome mot en låtsad Radarr: inställningen i
// Administration, listan Raderas snart med orsak (senast sedd, tillagd, utgåvor) och Behåll alltid i listan och på
// titelsidan. Dator (1280×800) och stående skärm (1080×1920). Sätt SHOTS=<mapp> för att spara skärmbilder.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';
import { PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';

const skip = !CHROME || !chromium ? 'Chrome eller Playwright saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-webrens-'));
const MEDIA = path.join(ROOT, 'media');
const SHOTS = process.env.SHOTS || null;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, browser, B, tok;

// Låtsad Radarr: tre filmer, två med många utgåvor och en som är svår att hitta
const MOVIES = [['Arrival', 2016, 329865, 6], ['Blade Runner', 1982, 78, 4], ['Sällsynt film', 1971, 555, 1]];
const radarr = http.createServer((q, r) => {
  const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (q.headers['x-api-key'] !== 'nyckel') return J({ message: 'Unauthorized' }, 401);
  const u = new URL(q.url, 'http://x');
  const list = MOVIES.map(([title, year, tmdbId], i) => ({ id: i + 1, title, year, tmdbId, hasFile: true, monitored: true, path: `/movies/${title} (${year})`,
    movieFile: { id: 50 + i, relativePath: `${title} (${year}).mkv`, path: `/movies/${title} (${year})/${title} (${year}).mkv` } }));
  if (u.pathname === '/api/v3/movie') return J(list.filter(m => !u.searchParams.get('tmdbId') || m.tmdbId === +u.searchParams.get('tmdbId')));
  if (u.pathname === '/api/v3/release') {
    const n = MOVIES[+u.searchParams.get('movieId') - 1]?.[3] || 0;
    return J(Array.from({ length: n }, (_, k) => ({ title: `Release.${k}`, protocol: 'torrent', seeders: 20 + k, rejected: false, rejections: [] })));
  }
  J({ message: 'NotFound' }, 404);
}).listen(0);
await new Promise(r => radarr.once('listening', r));

async function api(p, { method = 'GET', body } = {}) {
  const r = await fetch(B + p, { method, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
}

before(async () => {
  if (skip) return;
  fs.mkdirSync(path.join(MEDIA, 'Filmer'), { recursive: true });
  const port = await freePort();
  B = `http://127.0.0.1:${port}`;
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(port), HTTPS_PORT: String(port + 1), CONFIG_DIR: path.join(ROOT, 'config'), MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'),
      TMDB_API_KEY: '', WATCH_FILES: '0', SCAN_INTERVAL: '0', BOOK_METADATA: '0', DLNA: '0', NODE_ENV: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  await fetch(B + '/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW }) });
  tok = (await (await fetch(B + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'admin', password: PW, app: true }) })).json()).token;
  const lib = (await api('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: path.join(MEDIA, 'Filmer') } })).data.id;
  // Skanningen av det tomma biblioteket ska vara klar innan filmerna läggs in (annars skannas låtsasfilerna in en gång till)
  for (let i = 0; i < 100; i++) { const st = (await api('/api/scan')).data; if (!st.running && !st.analysis?.running && st.last) break; await sleep(200); }
  await api('/api/integrations', { method: 'PUT', body: { radarrUrl: `http://127.0.0.1:${radarr.address().port}`, radarrKey: 'nyckel', pathMap: `/movies=${path.join(MEDIA, 'Filmer')}` } });
  // Filmerna läggs direkt i databasen (ingen skanning behövs för listan): gamla, aldrig eller länge sedan sedda
  const db = new DatabaseSync(path.join(ROOT, 'config', 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const now = Math.floor(Date.now() / 1000), Y = 365 * 86400;
  MOVIES.forEach(([title, year, tmdb], i) => {
    const file = path.join(MEDIA, 'Filmer', `${title} (${year})`, `${title} (${year}).mkv`);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'x');
    const id = Number(db.prepare("INSERT INTO items(library_id,kind,title,sort_title,year,path,size,tmdb_id,added,meta_done) VALUES(?,'movie',?,?,?,?,?,?,?,1)")
      .run(lib, title, title.toLowerCase(), year, file, (8 + i * 3) * 1e9, tmdb, now - (2 + i) * Y).lastInsertRowid);
    if (i === 1) db.prepare('INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(1,?,0,1,?)').run(id, now - 1.5 * Y);
  });
  db.prepare("INSERT INTO custom_collections(owner_id,name,shared,created,updated) VALUES(1,'Favoriter',1,?,?)").run(now, now);
  db.close();
  browser = await launchChrome();
});
after(async () => { await browser?.close(); srv?.kill(); radarr.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const shot = async (p, sel, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await p.locator(sel).screenshot({ path: path.join(SHOTS, name) }); };

test('administration: rensningen slås på i läget Bara visa och listan Raderas snart visar orsakerna', { skip }, async () => {
  const { p, close } = await loginPage(browser, B, null, { locale: 'sv-SE' });
  try {
    const errors = []; p.on('pageerror', e => errors.push(e.message));
    await p.goto(B + '/#/admin');
    await p.waitForSelector('#clon');
    await p.locator('#adm-cleanup').scrollIntoViewIfNeeded();
    await shot(p, '#adm-cleanup', 'rensning-av-1280.png');
    assert.match(await p.textContent('#adm-cleanup'), /Slå på rensningen för att se listan/);
    await p.check('#clon');
    await p.selectOption('#clmode', 'delete'); // första gången blir det ändå Bara visa
    await p.click('#clform button.primary');
    await p.waitForSelector('dialog[open] .danger');
    await p.click('dialog[open] .danger');
    await p.waitForFunction(() => document.querySelectorAll('#cllist tr').length === 4, null, { timeout: 8000 });
    assert.equal(await p.inputValue('#clmode'), 'preview', 'första gången: Bara visa');
    await p.click('#clrun');
    await p.waitForFunction(() => /utgåvor hittades/.test(document.querySelector('#cllist')?.textContent || '') && !/Kontrollerar…/.test(document.querySelector('#clrun')?.textContent || ''), null, { timeout: 15000 });
    const text = await p.textContent('#cllist');
    assert.match(text, /Arrival \(2016\)/); assert.match(text, /Aldrig sedd/); assert.match(text, /Senast sedd/);
    assert.match(text, /6 utgåvor hittades/); assert.match(text, /Raderas inte: För få utgåvor \(1 av 3\)/);
    assert.match(await p.textContent('#adm-cleanup'), /Läget är Bara visa/);
    await p.locator('#adm-cleanup').scrollIntoViewIfNeeded();
    await shot(p, '#adm-cleanup', 'rensning-lista-1280.png');
    // Behåll alltid i listan
    await p.locator('#cllist tr', { hasText: 'Blade Runner' }).locator('[data-clkeep]').click();
    await p.waitForFunction(() => !/Blade Runner/.test(document.querySelector('#cllist')?.textContent || ''));
    assert.match(await p.textContent('#adm-cleanup details'), /Behålls alltid \(1\)/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test('stående skärm 1080×1920 och titelsidan: Behåll alltid för administratören', { skip }, async () => {
  const { p, close } = await loginPage(browser, B, null, { viewport: { width: 1080, height: 1920 }, locale: 'sv-SE' });
  try {
    await p.goto(B + '/#/admin');
    await p.waitForSelector('#cllist');
    await p.locator('#adm-cleanup').scrollIntoViewIfNeeded();
    await shot(p, '#adm-cleanup', 'rensning-lista-1080x1920.png');
    const id = (await api('/api/admin/cleanup')).data.list.find(x => x.title === 'Arrival').itemId;
    await p.goto(`${B}/#/item/${id}`);
    await p.waitForSelector('#clitem');
    assert.match(await p.textContent('#clkeep'), /Raderas tidigast/);
    await shot(p, 'main', 'rensning-titelsida-1080x1920.png');
    await p.click('#clitem');
    await p.waitForFunction(() => /Behålls alltid/.test(document.querySelector('#clitem')?.textContent || ''));
    assert.equal((await api(`/api/admin/cleanup/items/${id}`)).data.keep, true);
  } finally { await close(); }
});
