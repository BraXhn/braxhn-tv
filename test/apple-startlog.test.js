// Startpositionen i macOS-jobbet (test/media/apple-check.mjs + AVPlayerCheck.swift): mellanhanden som loggar vilka
// segment AVPlayer hämtar och bedömningen ur loggen (test/media/startlog.mjs). AVPlayer finns bara på macOS i GitHub
// Actions; här provas loggningen mot en låtsad server, bedömningen med påhittade loggar (en spelare som börjar på
// segment 0 ska ge fel), och att Swift-programmets kopior av appens regler (SeekCore.withStart, pidOf) är desamma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { segmentProxy, judgeStart, segNo, pidOf } from './media/startlog.mjs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { codecsOf } from './media/hlscheck.mjs';
import { injectDovi } from './media/sources.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

// Medialista som servern ger med hs=14: korta segment (2 s) från 14 s, annars 6 s
const MEDIA = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-START:TIME-OFFSET=14,PRECISE=YES\n'
  + [[0, 6], [6, 6], [12, 2], [14, 2], [16, 2], [18, 6], [24, 6]].map(([, d], i) => `#EXTINF:${d}.000000,\nseg-${i}.ts?pid=abcd1234\n`).join('') + '#EXT-X-ENDLIST\n';
const rows = (pid, ns) => ns.map((n, i) => ({ at: 1000 + i, file: `seg-${n}.ts`, pid, status: 200 }));
const lists = new Map([['abcd1234', MEDIA]]);

test('segNo och pidOf', () => {
  assert.equal(segNo('seg-12.ts'), 12); assert.equal(segNo('seg-0.m4s'), 0);
  assert.equal(segNo('init.mp4'), null); assert.equal(segNo('index.m3u8'), null);
  assert.equal(pidOf('http://x/api/stream/1/hls/master.m3u8?mode=remux&pid=abcd1234&xs=14'), 'abcd1234');
  assert.equal(pidOf('inte en adress'), '');
});

test('bedömningen: början på segmentet med positionen är rätt, segment 0 först är fel', () => {
  const good = judgeStart({ log: rows('abcd1234', [3, 4, 5]), playlists: lists, pid: 'abcd1234', start: 14 });
  assert.equal(good.ok, true, good.detail);
  assert.match(good.detail, /första segment 3 \(14,0–16,0 s\), sedan 4, 5; segment 0 hämtades inte/);
  // Segmentet före (12–14 s) räknas också: spelaren får börja högst 2 s före positionen
  assert.equal(judgeStart({ log: rows('abcd1234', [2, 3]), playlists: lists, pid: 'abcd1234', start: 14 }).ok, true);
  // Safari utan EXT-X-START: segment 0 först, sedan spolning
  const bad = judgeStart({ log: rows('abcd1234', [0, 3, 4]), playlists: lists, pid: 'abcd1234', start: 14 });
  assert.equal(bad.ok, false); assert.match(bad.detail, /segment 0 hämtades först/);
  // För tidigt (6–12 s) eller för sent (16 s) är också fel
  assert.equal(judgeStart({ log: rows('abcd1234', [1, 2, 3]), playlists: lists, pid: 'abcd1234', start: 14 }).ok, false);
  assert.equal(judgeStart({ log: rows('abcd1234', [4]), playlists: lists, pid: 'abcd1234', start: 14 }).ok, false);
  // Andra strömmar (annan pid) och begäranden före from räknas inte
  const mixed = [...rows('ffff0000', [0]), ...rows('abcd1234', [3])];
  assert.equal(judgeStart({ log: mixed, playlists: lists, pid: 'abcd1234', start: 14 }).ok, true);
  assert.equal(judgeStart({ log: rows('abcd1234', [0, 3]).map((r, i) => ({ ...r, at: i ? 5000 : 10 })), playlists: lists, pid: 'abcd1234', start: 14, from: 100 }).ok, true);
  // Kontrollen utan xs: segment 0 först är det väntade
  assert.equal(judgeStart({ log: rows('abcd1234', [0, 1]), playlists: lists, pid: 'abcd1234', start: 14, expectZero: true }).ok, true);
  assert.equal(judgeStart({ log: rows('abcd1234', [3]), playlists: lists, pid: 'abcd1234', start: 14, expectZero: true }).ok, false);
  // Saknas medialistan eller segmenten blir det fel med en förklaring
  assert.match(judgeStart({ log: [], playlists: lists, pid: 'abcd1234', start: 14 }).detail, /inga segment/);
  assert.match(judgeStart({ log: rows('abcd1234', [3]), playlists: new Map(), pid: 'abcd1234', start: 14 }).detail, /ingen medialista/);
});

test('mellanhanden: allt skickas vidare, segmenten loggas och medialistan sparas per ström', async () => {
  let aborted = 0;
  const upstream = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    // Servern komprimerar spellistor (gzip) när spelaren tillåter det
    if (u.pathname.endsWith('/index.m3u8')) { res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-encoding': 'gzip' }); return res.end(zlib.gzipSync(MEDIA)); }
    if (u.pathname.endsWith('/seg-6.ts')) { req.on('close', () => { if (!res.writableFinished) aborted++; }); return; } // väntar för evigt
    if (u.pathname.endsWith('/playback')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ auth: req.headers.authorization || '' })); }
    // Ett segment som kommer i två delar (servern väntar på ffmpeg)
    res.writeHead(200, { 'content-type': 'video/mp2t' }); res.write('a'); setTimeout(() => res.end('b'), 50);
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const px = await segmentProxy(`http://127.0.0.1:${upstream.address().port}`);
  try {
    const q = '?mode=remux&pid=abcd1234&xs=14';
    const pb = await (await fetch(px.base + '/api/items/1/playback?start=14', { headers: { authorization: 'Bearer abc' } })).json();
    assert.equal(pb.auth, 'Bearer abc', 'huvudena följer med');
    assert.equal(await (await fetch(px.base + '/api/stream/1/hls/index.m3u8' + q)).text(), MEDIA);
    assert.equal(await (await fetch(px.base + '/api/stream/1/hls/seg-3.ts' + q)).text(), 'ab');
    assert.equal((await fetch(px.base + '/api/stream/1/hls/seg-4.ts' + q)).status, 200);
    // Spelaren avbryter ett segment som dröjer: begäran mot servern avbryts också
    const ac = new AbortController();
    const slow = fetch(px.base + '/api/stream/1/hls/seg-6.ts' + q, { signal: ac.signal }).catch(e => e.name);
    setTimeout(() => ac.abort(), 100);
    assert.equal(await slow, 'AbortError');
    for (let i = 0; i < 50 && !aborted; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(aborted, 1, 'begäran mot servern avbröts');
    assert.equal(px.playlists.get('abcd1234'), MEDIA);
    assert.deepEqual(px.log.map(r => r.file), ['playback', 'index.m3u8', 'seg-3.ts', 'seg-4.ts', 'seg-6.ts']);
    const j = judgeStart({ log: px.log, playlists: px.playlists, pid: 'abcd1234', start: 14 });
    assert.equal(j.ok, true, j.detail);
  } finally { await px.stop(); upstream.closeAllConnections(); await new Promise(r => upstream.close(r)); }
});

test('mellanhanden: egna spellistor (macOS-jobbets master med CODECS) besvaras av mellanhanden och loggas', async () => {
  let hits = 0;
  const upstream = http.createServer((req, res) => { hits++; res.writeHead(404); res.end(); });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const px = await segmentProxy(`http://127.0.0.1:${upstream.address().port}`);
  try {
    const text = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="hvc1.2.4.L93.90,mp4a.40.2"\nhttp://x/index.m3u8?pid=abcd1234\n';
    px.lists.set('/lista/abcd1234/master.m3u8', text);
    const r = await fetch(px.base + '/lista/abcd1234/master.m3u8?pid=abcd1234');
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/vnd.apple.mpegurl');
    assert.equal(await r.text(), text);
    assert.equal(hits, 0, 'servern frågades inte');
    assert.deepEqual(px.log.map(x => [x.file, x.pid, x.status]), [['master.m3u8', 'abcd1234', 200]]);
    // Andra sökvägar går till servern som vanligt
    assert.equal((await fetch(px.base + '/lista/annan/master.m3u8')).status, 404);
    assert.equal(hits, 1);
  } finally { await px.stop(); upstream.closeAllConnections(); await new Promise(r => upstream.close(r)); }
});

test('codecsOf: CODECS och SUPPLEMENTAL-CODECS ur initsegmentet (HEVC Main 10, Dolby Vision 8.1, AAC)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-codecs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, 'dv.mp4');
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x72:r=24:d=0.5', '-f', 'lavfi', '-i', 'sine=d=0.5',
      '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-c:a', 'aac', '-shortest', f]);
  } catch { return t.skip('libx265 saknas'); }
  const plain = codecsOf(fs.readFileSync(f));
  assert.match(plain.codecs[0], /^hvc1\.2\.4\.L\d+\.[0-9A-F]+(\.[0-9A-F]+)*$/, 'Main 10: profil 2, kompatibilitet 4 (omvända bitar)');
  assert.deepEqual(plain.codecs.slice(1), ['mp4a.40.2']);
  assert.equal(plain.supplemental, null);
  injectDovi(f, { profile: 8, compat: 1 });
  const dv = codecsOf(fs.readFileSync(f));
  assert.equal(dv.codecs[0], plain.codecs[0], 'baslagret står kvar i CODECS');
  assert.equal(dv.supplemental, 'dvh1.08.04/db1p');
  // Profil 5 (inget baslager): dvh1 som huvudcodec
  const g = path.join(dir, 'p5.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x72:r=24:d=0.5',
    '-c:v', 'libx265', '-x265-params', 'log-level=error', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', g]);
  injectDovi(g, { profile: 5, compat: 0, fourcc: 'dvh1' });
  assert.deepEqual(codecsOf(fs.readFileSync(g)), { codecs: ['dvh1.05.04'], supplemental: null });
});

test('AVPlayerCheck.swift gör som appen: samma withStart och pidOf som SeekCore.swift', () => {
  const body = (src, sig) => {
    const i = src.indexOf(sig); assert.ok(i >= 0, sig);
    const open = src.indexOf('{', i); let depth = 0, k = open;
    for (; k < src.length; k++) { if (src[k] === '{') depth++; else if (src[k] === '}' && --depth === 0) break; }
    return src.slice(open, k + 1).replace(/\s+/g, ' ');
  };
  const check = read('test', 'media', 'AVPlayerCheck.swift'), seek = read('apps', 'apple', 'Shared', 'SeekCore.swift');
  assert.equal(body(check, 'func withStart(_ url: String, at start: Double) -> String'), body(seek, 'static func withStart(_ url: String, at start: Double) -> String'));
  // pidOf i appen tar emot String? – regeln (mönstret) ska vara densamma
  assert.ok(check.includes('"[?&]pid=[0-9a-f]{8}(&|$)"') && seek.includes('"[?&]pid=[0-9a-f]{8}(&|$)"'));
  assert.equal(body(check, 'func needsSeek(_ url: String, at start: Double, duration: Double) -> Bool'), body(seek, 'static func needsSeek(_ url: String, at start: Double, duration: Double) -> Bool'));
  // Appen: seek till positionen efter replaceCurrentItem (startMain) bara när spellistan inte själv börjar där
  // (needsSeek), withStart både vid start och vid omstart med prev
  const player = read('apps', 'apple', 'Shared', 'Player.swift');
  assert.match(player, /replaceCurrentItem\(with: playerItem\)[\s\S]{0,300}if SeekCore\.needsSeek\(url, at: start, duration: duration\) \{ _ = await player\.seek/);
  assert.match(check, /\(flow == "app" && needsSeek\(url, at: t, duration: 0\)\)/);
  assert.match(player, /name: "prev", value: pid/);
  assert.match(check, /if appSeek \{ player\.seek\(to: CMTime\(seconds: t/);
  assert.match(check, /q \+= "&prev=\\\(p\)"/);
});
