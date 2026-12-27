// Automatiska undertexter (server/autosubs.js) mot en låtsad OpenSubtitles (OPENSUBTITLES_API_URL, inga riktiga
// nätanrop): standardvärdet och migreringen av sub_auto, valet av träff, förvalet som saknar en undertext
// (playprefs.missingSubLang) och sedan en riktig server: skanningen hämtar en vanlig träff och synkar den mot ljudet,
// uppspelningen hämtar ett språk som förvalet vill visa (subsFetching, /subfetch), en undertext som inte går att synka
// märks, högst ett försök per titel och språk och dygn, och avstängt av administratören = inga anrop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { freePort } from './helpers/port.js';
import { tmpDir } from './helpers/tmp.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = tmpDir('bxtv-autosubs-');
process.env.CONFIG_DIR = path.join(ROOT, 'unitconfig');
process.env.TRANSCODE_DIR = path.join(ROOT, 'unit-tc');
process.env.OPENSUBTITLES_API_KEY = '';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- låtsad OpenSubtitles ----------
const calls = [];
let srtFor = {}; // fileId → SRT-text
let results = {}; // språk → träffar (attributes som OpenSubtitles skickar dem)
const fake = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  calls.push(`${q.method} ${u.pathname}${u.search}`);
  const json = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/os/subtitles') {
    const langs = (u.searchParams.get('languages') || '').split(',');
    return json(200, { data: langs.flatMap(l => (results[l] || []).map(a => ({ attributes: { language: l, ...a, files: [{ file_id: a.id, file_name: `fil${a.id}.srt` }] } }))) });
  }
  if (u.pathname === '/os/download' && q.method === 'POST') {
    let b = ''; q.on('data', d => b += d); q.on('end', () => {
      const { file_id } = JSON.parse(b);
      json(200, { link: `http://127.0.0.1:${fake.address().port}/os/file/${file_id}`, remaining: 99 });
    });
    return;
  }
  const m = /^\/os\/file\/(\d+)$/.exec(u.pathname);
  if (m && srtFor[m[1]]) { r.writeHead(200, { 'content-type': 'application/x-subrip' }); return r.end(srtFor[m[1]]); }
  json(404, { message: 'finns inte' });
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));
const OS_URL = `http://127.0.0.1:${fake.address().port}/os`;
fake.unref(); // stängs när testprocessen avslutas (after() på rotnivå körs för tidigt med --test-name-pattern)

// ---------- rena funktioner och migreringen (i processen) ----------
test('migrering: gammalt sparat "av" och "bara exakta" tas bort en gång; därefter gäller ett sparat av', async () => {
  const D = await import('../server/db.js');
  D.setSetting('sub_auto', '0'); D.setSetting('sub_auto_hash', '1');
  const A = await import('../server/autosubs.js');
  assert.equal(D.getSetting('sub_auto', 'saknas'), 'saknas', 'det gamla standardvärdet togs bort');
  assert.equal(D.getSetting('sub_auto_hash', 'saknas'), 'saknas');
  assert.equal(D.getSetting('sub_auto_v2'), '1');
  assert.equal(A.enabled(), false, 'utan nyckel: av');
  process.env.OPENSUBTITLES_API_KEY = 'nyckel';
  assert.equal(A.enabled(), true, 'nyckel och aldrig satt: på');
  assert.equal(A.exactOnly(), false, 'vanliga träffar tillåts (de synkas)');
  D.setSetting('sub_auto', '0');
  assert.equal(A.enabled(), false, 'administratören stängde av: förblir av');
  D.delSetting('sub_auto');
  process.env.OPENSUBTITLES_API_KEY = '';
});

test('pickBest: exakt träff först, annars inte hörselskadade/maskinöversatta, flest nedladdningar, bäst betyg', async () => {
  const A = await import('../server/autosubs.js');
  const r = [
    { fileId: 1, lang: 'sv', hi: true, downloads: 900 },
    { fileId: 2, lang: 'sv', downloads: 100, rating: 5 },
    { fileId: 3, lang: 'sv', downloads: 100, rating: 8 },
    { fileId: 4, lang: 'sv', downloads: 5000, ai: true },
    { fileId: 5, lang: 'sv', downloads: 9999, forced: true },
    { fileId: 6, lang: 'en', downloads: 10, hashMatch: true }
  ];
  assert.equal(A.pickBest(r, 'sv').fileId, 3);
  assert.equal(A.pickBest(r, 'sv', { exact: true }), null, 'bara exakta: ingen');
  assert.equal(A.pickBest(r, 'en', { exact: true }).fileId, 6);
  assert.equal(A.pickBest([...r, { fileId: 7, lang: 'sv', hi: true, downloads: 1, hashMatch: true }], 'sv').fileId, 7, 'exakt går före allt');
  assert.equal(A.pickBest([{ fileId: 8, lang: 'swe', hi: true }], 'sv').fileId, 8, 'hellre hörselskadade än ingen');
  assert.equal(A.pickBest(r, 'de'), null);
});

test('missingSubLang: förvalet vill visa en hel undertext som saknas', async () => {
  const pp = await import('../server/playprefs.js');
  const eng = { lang: 'eng' }, swe = { lang: 'swe' };
  const P = (o) => pp.normalize({ subLangs: ['sv', 'en'], audioLangs: ['sv'], ...o });
  const svFile = { id: 'd0', lang: 'sv', forced: false, bitmap: false };
  assert.equal(pp.missingSubLang([], eng, P({ subMode: 'always' })), 'sv');
  assert.equal(pp.missingSubLang([svFile], eng, P({ subMode: 'always' })), null);
  assert.equal(pp.missingSubLang([{ id: 'e3', lang: 'eng' }], eng, P({ subMode: 'always' })), null, 'engelska finns – det räcker (andra språket i listan)');
  assert.equal(pp.missingSubLang([{ id: 'e3', lang: 'swe', forced: true }], eng, P({ subMode: 'always' })), 'sv', 'tvingade räknas inte');
  assert.equal(pp.missingSubLang([{ id: 'e4', lang: 'swe', bitmap: true, pgs: true }], eng, P({ subMode: 'always' })), null, 'PGS på språket räcker');
  assert.equal(pp.missingSubLang([], eng, P({ subMode: 'foreign' })), null, 'engelska är ett av mina språk');
  assert.equal(pp.missingSubLang([], eng, P({ subMode: 'foreign', subLangs: ['sv'] })), 'sv', 'engelskt ljud är främmande');
  assert.equal(pp.missingSubLang([], swe, P({ subMode: 'foreign' })), null, 'svenskt ljud: ingen undertext önskas');
  assert.equal(pp.missingSubLang([], { lang: 'und' }, P({ subMode: 'foreign' })), null, 'okänt ljudspråk');
  assert.equal(pp.missingSubLang([], eng, P({ subMode: 'forced' })), null);
  assert.equal(pp.missingSubLang([], eng, P({ subMode: 'off' })), null);
  assert.equal(pp.missingSubLang([], eng, pp.normalize({ subMode: 'always' })), null, 'inga språk valda');
});

// ---------- riktig server ----------
const SR = 16000;
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const srtTime = (x) => { const ms = Math.round(Math.max(0, x) * 1000); const h = Math.floor(ms / 3600e3), m = Math.floor(ms / 60e3) % 60, s = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const srt = (cues) => cues.map((c, i) => `${i + 1}\n${srtTime(c.s)} --> ${srtTime(c.e)}\nReplik nummer ${i + 1}\n`).join('\n');
/** Tonskurar ("repliker" med kända tider) i en mkv */
function toneFile(file, dur = 180) {
  const bursts = [];
  for (let x = 3; x < dur - 5;) { const d = 0.8 + rnd() * 2.2; bursts.push({ s: x, e: x + d }); x += d + 0.4 + rnd() * 2.1; }
  const buf = Buffer.alloc(SR * dur * 2);
  for (let i = 0; i < SR * dur; i++) buf.writeInt16LE(Math.round((rnd() - 0.5) * 300), i * 2);
  bursts.forEach((b, k) => {
    const f = 300 + (k % 7) * 120;
    for (let i = 0; i < (b.e - b.s) * SR; i++) { const p = (Math.floor(b.s * SR) + i) * 2; if (p + 1 < buf.length) buf.writeInt16LE(Math.max(-32768, Math.min(32767, buf.readInt16LE(p) + Math.round(9000 * Math.sin(2 * Math.PI * f * i / SR)))), p); }
  });
  const pcm = file + '.pcm';
  fs.writeFileSync(pcm, buf);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 's16le', '-ar', String(SR), '-ac', '1', '-i', pcm, '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=5',
    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata:s:a:0', 'language=eng', file]);
  fs.rmSync(pcm);
  return bursts;
}

test('server: skanningen hämtar och synkar, uppspelningen hämtar det som förvalet saknar, osäker synk märks', { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 240000 }, async () => {
  const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
  const dir = path.join(MEDIA, 'Filmer', 'Toner (2020)');
  fs.mkdirSync(dir, { recursive: true });
  const tones = toneFile(path.join(dir, 'Toner (2020).mkv'));
  // Svenska: tre träffar utan filhash – den hörselskadade har flest nedladdningar men den vanliga ska väljas. Filen är
  // 2,5 s förskjuten (synken ska hitta det). Tyska: för få repliker för att synkas. Franska: inga träffar.
  results = {
    sv: [{ id: 101, hearing_impaired: true, download_count: 900 }, { id: 102, download_count: 300, ratings: 7 }, { id: 103, download_count: 10 }],
    de: [{ id: 201, download_count: 50 }]
  };
  srtFor = { 101: srt(tones), 102: srt(tones.map(b => ({ s: b.s + 2.5, e: b.e + 2.5 }))), 103: srt(tones), 201: srt(tones.slice(0, 3)) };
  const PORT = await freePort(), B = `http://127.0.0.1:${PORT}`, PW = 'Testlösen-2026!';
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1),
      TMDB_API_KEY: '', OPENSUBTITLES_API_KEY: 'nyckel', OPENSUBTITLES_API_URL: OS_URL, BOOK_METADATA: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  try {
    let cookie = '';
    const req = async (p, { method = 'GET', body } = {}) => {
      const h = cookie ? { cookie } : {};
      if (body) h['content-type'] = 'application/json';
      const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc && /kt=/.test(sc) && !/Max-Age=0/.test(sc)) cookie = sc.split(';')[0];
      const ct = r.headers.get('content-type') || '';
      return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
    };
    for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
    assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
    let S = (await req('/api/settings')).data;
    assert.equal(S.subAuto, true, 'på som standard när nyckeln finns');
    assert.equal(S.subAutoHash, false);
    assert.equal((await req('/api/settings', { method: 'PUT', body: { subAutoLangs: 'sv' } })).status, 200);
    assert.equal((await req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: path.join(MEDIA, 'Filmer') } })).status, 200);
    const lib = (await req('/api/libraries')).data.find(l => l.type === 'movie');
    let id;
    for (let i = 0; i < 60 && !id; i++) { await sleep(500); id = (await req(`/api/libraries/${lib.id}/items`)).data.items?.[0]?.id; }
    assert.ok(id, 'filmen skannades');

    // Skanningen: den vanliga träffen (102) hämtas och synkas mot ljudet
    let sv;
    for (let i = 0; i < 240; i++) {
      sv = (await req(`/api/items/${id}/playback?info=1`)).data.subtitles.find(s => s.key === 'downloaded:sv.102.srt');
      if (sv?.fetched?.sync === 'done') break;
      await sleep(250);
    }
    assert.ok(sv, 'den svenska undertexten hämtades: ' + calls.join(' | '));
    assert.deepEqual(sv.fetched, { exact: false, sync: 'done' });
    assert.ok(Math.abs(sv.sync.offset + 2.5) <= 0.15, `synkad ${JSON.stringify(sv.sync)}`);
    assert.ok(!calls.some(c => /\/os\/file\/10[13]/.test(c)), 'bara den valda träffen laddades ner');
    S = (await req('/api/settings')).data;
    assert.equal(S.subAutoCounts.total, 1); assert.equal(S.subAutoCounts.synced, 1); assert.equal(S.subAutoCounts.exact, 0);

    // Uppspelning: förvalet vill ha tyska, som saknas – hämtas i bakgrunden, för få repliker för synk → märkt
    await req('/api/me/playback-prefs', { method: 'PUT', body: { subMode: 'always', subLangs: ['de'] } });
    let pb = (await req(`/api/items/${id}/playback?mse=1`)).data;
    assert.deepEqual(pb.subsFetching, ['de']);
    await req(`/api/stream/${id}/stop`, { method: 'POST' });
    let f;
    for (let i = 0; i < 120; i++) {
      f = (await req(`/api/items/${id}/subfetch`)).data;
      const de = f.subtitles.find(s => s.lang === 'de');
      if (!f.fetching.length && de?.fetched && !['queued', 'running'].includes(de.fetched.sync)) break;
      await sleep(250);
    }
    const de = f.subtitles.find(s => s.lang === 'de');
    assert.ok(de, 'den tyska undertexten finns');
    assert.deepEqual(de.fetched, { exact: false, sync: 'error' }, 'kunde inte synkas – behålls men märks');
    assert.match(de.url, /^\/api\/stream\/\d+\/subs\/d\d\.vtt/);
    pb = (await req(`/api/items/${id}/playback?info=1`)).data;
    assert.equal(pb.subsFetching, undefined);
    assert.equal(pb.defaultSub, de.id, 'förvalet visar den hämtade');
    assert.equal((await req('/api/settings')).data.subAutoCounts.failed, 1);

    // Franska saknas också hos OpenSubtitles: ett försök, sedan inget mer samma dygn
    await req('/api/me/playback-prefs', { method: 'PUT', body: { subLangs: ['fr'] } });
    assert.deepEqual((await req(`/api/items/${id}/playback?mse=1`)).data.subsFetching, ['fr']);
    await req(`/api/stream/${id}/stop`, { method: 'POST' });
    for (let i = 0; i < 40 && (await req(`/api/items/${id}/subfetch`)).data.fetching.length; i++) await sleep(250);
    assert.equal((await req(`/api/items/${id}/playback?mse=1`)).data.subsFetching, undefined, 'inte igen inom ett dygn');
    await req(`/api/stream/${id}/stop`, { method: 'POST' });
    assert.equal(calls.filter(c => c.includes('languages=fr')).length, 1);

    // Avstängt av administratören: inga anrop
    assert.equal((await req('/api/settings', { method: 'PUT', body: { subAuto: false } })).status, 200);
    assert.equal((await req('/api/settings')).data.subAuto, false);
    await req('/api/me/playback-prefs', { method: 'PUT', body: { subLangs: ['it'] } });
    const n = calls.length;
    assert.equal((await req(`/api/items/${id}/playback?mse=1`)).data.subsFetching, undefined);
    await req(`/api/stream/${id}/stop`, { method: 'POST' });
    await sleep(300);
    assert.equal(calls.length, n);

    // En nedladdad undertext som tas bort försvinner ur räkningen
    assert.equal((await req(`/api/items/${id}/subs/${de.id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await req('/api/settings')).data.subAutoCounts.total, 1);
  } finally {
    await new Promise(r => { if (srv.exitCode != null) return r(); srv.once('exit', r); srv.kill('SIGTERM'); setTimeout(() => srv.kill('SIGKILL'), 3000).unref(); });
  }
});

// ---------- webbspelaren (Playwright) ----------
let chromium = null;
for (const p of [process.env.PLAYWRIGHT, '/opt/node22/lib/node_modules/playwright/index.mjs'].filter(Boolean)) {
  try { ({ chromium } = await import(p)); break; } catch {}
}
test('webbspelaren: undertexten som hämtas läggs till och slås på, "Sök undertext…" under ⚙ utan undertexter alls', {
  skip: !hasFfmpeg ? 'ffmpeg saknas' : !chromium ? 'Playwright saknas' : false, timeout: 240000 }, async () => {
  const R = tmpDir('bxtv-autosubs-web-');
  const MEDIA = path.join(R, 'media'), dir = path.join(MEDIA, 'Filmer', 'Tyst (2021)');
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=160x90:r=10:d=30', '-f', 'lavfi', '-i', 'sine=f=440:d=30',
    '-c:v', 'libvpx', '-deadline', 'realtime', '-b:v', '100k', '-c:a', 'libopus', '-b:a', '32k', '-metadata:s:a:0', 'language=eng', path.join(dir, 'Tyst (2021).webm')]);
  const cues = Array.from({ length: 8 }, (_, i) => ({ s: 1 + i * 3, e: 2.5 + i * 3 }));
  results = { sv: [{ id: 301, download_count: 40 }], en: [{ id: 302, download_count: 20 }] };
  srtFor = { 301: srt(cues), 302: srt(cues) };
  const PORT = await freePort(), B = `http://127.0.0.1:${PORT}`, PW = 'Testlösen-2026!';
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: path.join(R, 'config'), MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(R, 'tc'), HTTPS_PORT: String(PORT + 1),
      TMDB_API_KEY: '', OPENSUBTITLES_API_KEY: 'nyckel', OPENSUBTITLES_API_URL: OS_URL, BOOK_METADATA: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  let browser;
  try {
    let cookie = '';
    const req = async (p, { method = 'GET', body } = {}) => {
      const h = cookie ? { cookie } : {};
      if (body) h['content-type'] = 'application/json';
      const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
      const sc = r.headers.get('set-cookie'); if (sc && /kt=/.test(sc) && !/Max-Age=0/.test(sc)) cookie = sc.split(';')[0];
      return { status: r.status, data: (r.headers.get('content-type') || '').includes('json') ? await r.json() : await r.text() };
    };
    for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
    assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
    // Skanningen ska inte hinna före: den hämtar bara finska (som inte finns)
    await req('/api/settings', { method: 'PUT', body: { subAutoLangs: 'fi' } });
    await req('/api/libraries', { method: 'POST', body: { name: 'Filmer', type: 'movie', path: path.join(MEDIA, 'Filmer') } });
    const lib = (await req('/api/libraries')).data.find(l => l.type === 'movie');
    let id;
    for (let i = 0; i < 60 && !id; i++) { await sleep(500); id = (await req(`/api/libraries/${lib.id}/items`)).data.items?.[0]?.id; }
    assert.ok(id);
    for (let i = 0; i < 60 && (await req('/api/scan')).data?.running; i++) await sleep(500);
    assert.equal((await req(`/api/items/${id}/playback?info=1`)).data.subtitles.length, 0, 'inga undertexter från början');
    await req('/api/me/playback-prefs', { method: 'PUT', body: { subMode: 'always', subLangs: ['sv'] } });

    browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([{ name: 'kt', value: cookie.split('=')[1], url: B }]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(B + '/#/item/' + id);
    await page.click('[data-play="0"]');
    // Servern hämtar den svenska (förvalet "Alltid", svenska): raden visas, spåret läggs till och slås på
    await page.waitForSelector('#psubfetch', { timeout: 30000 });
    assert.match(await page.textContent('#psubfetch'), /Hämtar undertext \(Svenska\)/);
    await page.waitForFunction(() => { const s = document.querySelector('#ps'); return s && s.value && /Svenska/.test(s.selectedOptions[0]?.textContent || ''); }, null, { timeout: 30000 });
    await page.waitForFunction(() => document.querySelector('#vid')?.readyState >= 2, null, { timeout: 60000 });

    // "Sök undertext…" under ⚙: sökningen öppnas i spelaren, den hämtade engelska slås på direkt
    await page.click('#cset');
    await page.click('#pssearch');
    await page.waitForSelector('dialog[open] [data-i]', { timeout: 20000 });
    // Raden med engelska (källans namn står i en egen kolumn: OpenSubtitles.com)
    const row = page.locator('dialog[open] tr').filter({ has: page.locator('td:first-child b', { hasText: /^en$/ }) }).locator('[data-i]');
    assert.match(await page.textContent('dialog[open] #ssr'), /OpenSubtitles\.com/, 'träffarna är märkta med källan');
    await row.click();
    await page.waitForFunction(() => /Engelska/.test(document.querySelector('#ps')?.selectedOptions[0]?.textContent || ''), null, { timeout: 20000 });
    await page.keyboard.press('Escape');
    assert.ok(await page.$('#player #vid'), 'uppspelningen pågår fortfarande');
    const opts = await page.$$eval('#ps option', o => o.map(x => x.textContent));
    assert.ok(opts.some(x => /Svenska/.test(x)) && opts.some(x => /Engelska/.test(x)), opts.join(' | '));
    // Administration: läget och hur många som hämtats och synkats (den manuellt hämtade räknas inte)
    await page.goto(B + '/#/admin');
    await page.waitForSelector('#osastat', { timeout: 30000 });
    assert.equal(await page.isChecked('#osa'), true);
    assert.match(await page.textContent('#osastat'), /Hämtade hittills: 1 \(0 exakta, \d synkade.*1 från OpenSubtitles, 0 från Subdl, 0 från Podnapisi/);
    // Reservkällorna: Podnapisi på som standard, Subdl på men utan nyckel; nyckeln sparas och visas aldrig i klartext
    assert.equal(await page.isChecked('#pnon'), true);
    assert.equal(await page.isChecked('#sdlon'), true);
    assert.equal(await page.getAttribute('#sdlk', 'type'), 'password');
    assert.equal(await page.getAttribute('#sdlk', 'placeholder'), 'Ingen nyckel');
    await page.fill('#sdlk', 'hemlig-subdl-nyckel');
    await page.uncheck('#pnon');
    await page.click('#settings button.primary');
    await page.waitForFunction(() => document.querySelector('#sdlk')?.placeholder === '•••••••• (sparad)', null, { timeout: 20000 });
    assert.equal(await page.inputValue('#sdlk'), '', 'nyckeln visas inte efter sparandet');
    assert.equal(await page.isChecked('#pnon'), false);
    const S = (await req('/api/settings')).data;
    assert.equal(S.subdlKeySet, true); assert.equal(S.podnapisiOn, false);
    assert.ok(!JSON.stringify(S).includes('hemlig-subdl-nyckel'), 'nyckeln skickas aldrig tillbaka');
    assert.deepEqual(S.subAutoCounts.bySource, { opensubtitles: 1, subdl: 0, podnapisi: 0 });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(r => { if (srv.exitCode != null) return r(); srv.once('exit', r); srv.kill('SIGTERM'); setTimeout(() => srv.kill('SIGKILL'), 3000).unref(); });
  }
});
