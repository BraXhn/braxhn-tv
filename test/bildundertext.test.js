// Bildundertexter (PGS) utan omkodning: Apple-appen ritar dem själv (bsub=1, apps/apple/Shared/BitmapSubCore.swift),
// så att en 4K HDR-film med vald Blu-ray-undertext remuxas som utan undertext. Behövs inbränning ändå (äldre appar,
// DVD-undertexter) bränns den in i högst 1080p, och undertexten läggs på den färdiga (skalade, tonmappade) bilden.
// stream.js decide, burnCap och burnGraph, pgs.js-tolken med en bild i flera delar, och ffmpeg med den riktiga grafen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-bildtext-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
const st = await import('../server/stream.js');
const pgs = await import('../server/pgs.js');
const { REASONS } = await import('../server/reasons.js');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// Det Apple-appen skickar (AppModel.capabilities), iPhone med HDR-skärm
const IOS = { c: 'mp4', v: 'h264,hevc', a: 'aac,ac3,eac3,mp3,flac,alac', hdr: '1', dv: '0', avp: '1', fmp4: '1', nhls: '1' };
const caps = (q) => ({ ...st.parseCaps(new URLSearchParams(q)), assumeKf: true });
let nextId = 996001;
const film = (video, subs, extra = {}) => ({
  id: nextId++, path: '/m/The Dark Knight (2008).mkv', size: 60e9, duration: 9120, mtime: 1, hdr: 'hdr10',
  streams: JSON.stringify([
    { index: 0, type: 'video', codec: 'hevc', width: 3840, height: 2160, pix: 'yuv420p10le', transfer: 'smpte2084', fps: 23.976, ...video },
    { index: 1, type: 'audio', default: true, lang: 'eng', codec: 'dts', channels: 6, profile: 'DTS-HD MA' },
    ...subs.map((codec, i) => ({ index: 2 + i, type: 'subtitle', lang: 'swe', codec }))
  ]), ...extra });

test('appen ritar PGS själv (bsub=1): 4K HDR10 remuxas med HDR orört, som utan undertext', () => {
  const it = film({}, ['hdmv_pgs_subtitle']);
  const none = st.decide(it, caps(IOS));
  const d = st.decide(it, caps({ ...IOS, sub: 'e2', bsub: '1' }));
  assert.equal(d.mode, 'remux'); assert.equal(d.fmt, 'fmp4'); assert.equal(d.burn, '');
  assert.equal(d.tonemap, false); assert.equal(d.hdr, 'hdr10'); assert.equal(d.q, 'orig');
  assert.deepEqual(d.reasons, none.reasons, 'samma val som utan undertext');
  assert.equal(st.parseCaps(new URLSearchParams('bsub=1')).bsub, true);
  assert.equal(st.parseCaps(new URLSearchParams('')).bsub, false);
});

test('utan bsub (äldre appar, webben) bränns PGS in som förut – i högst 1080p, med skälet', () => {
  const it = film({}, ['hdmv_pgs_subtitle']);
  const d = st.decide(it, caps({ ...IOS, sub: 'e2' }));
  assert.equal(d.mode, 'transcode'); assert.equal(d.burn, 'e2'); assert.equal(d.tonemap, true);
  assert.equal(d.q, '1080', 'Original med 4K blir 1080p vid inbränning');
  assert.deepEqual(d.reasons.slice(0, 3), ['bildundertext bränns in', 'HDR10 tonmappas till SDR', '4K skalas till 1080p för snabbare start']);
  assert.ok(REASONS.burnScale.includes('{src}'));
  // Strömmens adress har 1080p (ffmpeg skalar efter q)
  assert.equal(st.hlsParams(d, caps(IOS)).get('q'), '1080');
});

test('DVD-undertext bränns in även med bsub=1 (appen ritar bara PGS)', () => {
  const it = film({}, ['dvd_subtitle']);
  const d = st.decide(it, caps({ ...IOS, sub: 'e2', bsub: '1' }));
  assert.equal(d.mode, 'transcode'); assert.equal(d.burn, 'e2'); assert.equal(d.q, '1080');
});

test('1080p-gränsen vid inbränning: bara större bild, aldrig högre än vald kvalitet, går att stänga av', () => {
  const big = { height: 2160, width: 3840 }, Q = st.QUALITIES;
  assert.equal(st.burnCap('transcode', 'e2', big, Q.orig), true);
  assert.equal(st.burnCap('transcode', 'e2', { width: 3840, height: 1608 }, Q.orig), true, '2,39:1 i 4K räknas på bredden');
  assert.equal(st.burnCap('transcode', 'e2', { width: 1920, height: 1080 }, Q.orig), false, '1080p är redan 1080p');
  assert.equal(st.burnCap('transcode', 'e2', { width: 1920, height: 800 }, Q.orig), false);
  assert.equal(st.burnCap('transcode', 'e2', big, Q['720']), false, 'vald 720p är redan lägre');
  assert.equal(st.burnCap('transcode', 'e2', big, Q['2160']), true);
  assert.equal(st.burnCap('transcode', '', big, Q.orig), false, 'ingen inbränning');
  assert.equal(st.burnCap('remux', 'e2', big, Q.orig), false);
  assert.equal(st.burnCap('transcode', 'e2', big, Q.orig, { BURN_1080: '0' }), false);
  // Vald 720p med inbränning: 720p, inget nytt skäl
  const d = st.decide(film({}, ['hdmv_pgs_subtitle']), caps({ ...IOS, sub: 'e2', q: '720' }));
  assert.equal(d.q, '720'); assert.ok(!d.reasons.some(r => r.includes('1080p')));
  // 1440p-källa: skälet säger 1440p, inte 4K
  const qhd = st.decide(film({ width: 2560, height: 1440 }, ['hdmv_pgs_subtitle']), caps({ ...IOS, sub: 'e2' }));
  assert.ok(qhd.reasons.includes('1440p skalas till 1080p för snabbare start'), qhd.reasons.join(' | '));
});

test('filtergrafen: bilden skalas och tonmappas först, undertexten skalas till bilden och centreras', () => {
  const geo = { subW: 1920, subH: 1080, outW: 1920, outH: 1080 };
  assert.equal(st.burnGraph('2', ['scale=-2:1080', 'tonemap'], ['format=yuv420p'], geo),
    '[0:v:0]scale=-2:1080,tonemap[bv];[0:2]scale=1920:1080[bs];[bv][bs]overlay=x=(W-w)/2:y=(H-h)/2:eof_action=pass:repeatlast=0,format=yuv420p[vout]');
  // 1080p-undertext på 4K-bild (när 4K behålls), på en beskuren film och DVD-undertext (720×576) på 16:9
  assert.match(st.burnGraph('2', [], [], { ...geo, outW: 3840, outH: 2160 }), /\[0:2\]scale=3840:2160\[bs\]/);
  assert.match(st.burnGraph('2', [], [], { ...geo, outW: 2578, outH: 1080 }), /\[0:2\]scale=1920:1080\[bs\]/);
  assert.match(st.burnGraph('3', [], [], { subW: 720, subH: 576, outW: 1920, outH: 1080 }), /\[0:3\]scale=1350:1080\[bs\].*,null\[vout\]$/);
  // Okänd storlek: som förut (undertexten först)
  assert.equal(st.burnGraph('2', ['scale=-2:1080'], ['format=yuv420p']), '[0:v:0][0:2]overlay=eof_action=pass:repeatlast=0,scale=-2:1080,format=yuv420p[vout]');
});

// ---- PGS-ström byggd för hand (ffmpeg kan inte skapa PGS): 1920×1080-yta, en bild 900×70 i två ODS-delar ----
function seg(type, pts, body) {
  const h = Buffer.alloc(13);
  h.write('PG', 0, 'latin1'); h.writeUInt32BE(Math.round(pts * 90000), 2); h[10] = type; h.writeUInt16BE(body.length, 11);
  return Buffer.concat([h, body]);
}
const W = 900, H = 70, X = 510, Y = 950;
/** Vit text-lik bild: vänstra halvan vit (färg 1), högra halvan genomskinlig, rad för rad */
function rleImage() {
  const out = [];
  for (let y = 0; y < H; y++) out.push(0x00, 0xC0 | ((W / 2) >> 8), (W / 2) & 0xff, 1, 0x00, 0x40 | ((W / 2) >> 8), (W / 2) & 0xff, 0x00, 0x00);
  return Buffer.from(out);
}
function sup(cues) {
  const out = [];
  let comp = 0;
  for (const [s, e] of cues) {
    const pcs = (pts, objs, state) => {
      const b = Buffer.alloc(11 + objs * 8);
      b.writeUInt16BE(1920, 0); b.writeUInt16BE(1080, 2); b[4] = 0x10; b.writeUInt16BE(comp++, 5); b[7] = state; b[10] = objs;
      if (objs) { b.writeUInt16BE(0, 11); b.writeUInt16BE(X, 15); b.writeUInt16BE(Y, 17); }
      return seg(0x16, pts, b);
    };
    const wds = (pts) => { const b = Buffer.alloc(10); b[0] = 1; b.writeUInt16BE(X, 2); b.writeUInt16BE(Y, 4); b.writeUInt16BE(W, 6); b.writeUInt16BE(H, 8); return seg(0x17, pts, b); };
    // Palett: färg 1 = vit (BT.709: Y=235, Cb=Cr=128), helt synlig
    const pds = seg(0x14, s, Buffer.from([0, 0, 1, 235, 128, 128, 255]));
    const rle = rleImage(), half = rle.length >> 1;
    const first = Buffer.alloc(11); first.writeUInt16BE(0, 0); first[3] = 0x80; first.writeUIntBE(rle.length + 4, 4, 3); first.writeUInt16BE(W, 7); first.writeUInt16BE(H, 9);
    const last = Buffer.alloc(4); last.writeUInt16BE(0, 0); last[3] = 0x40;
    out.push(pcs(s, 1, 0x80), wds(s), pds, seg(0x15, s, Buffer.concat([first, rle.subarray(0, half)])), seg(0x15, s, Buffer.concat([last, rle.subarray(half)])),
      seg(0x80, s, Buffer.alloc(0)), pcs(e, 0, 0), wds(e), seg(0x80, e, Buffer.alloc(0)));
  }
  return Buffer.concat(out);
}
/** Bildpunkterna (RGBA) ur en PNG från pgs.png (färgtyp 6, filter 0 på varje rad) */
function unpng(buf) {
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  let o = 8; const idat = [];
  while (o < buf.length) { const len = buf.readUInt32BE(o), type = buf.toString('latin1', o + 4, o + 8); if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len)); o += 12 + len; }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  return { w, h, px: (x, y) => [...raw.subarray(y * (w * 4 + 1) + 1 + x * 4, y * (w * 4 + 1) + 1 + x * 4 + 4)] };
}

test('PGS-tolken: bild i två delar, palett, läge, start och slut (det appen får i tidslistan)', () => {
  const cues = [], clears = [];
  const p = new pgs.PgsParser({ onCue: (c) => cues.push(c), onClear: (t) => clears.push(t) });
  const data = sup([[1, 3], [12.5, 14]]);
  for (let i = 0; i < data.length; i += 1000) p.push(data.subarray(i, i + 1000));
  assert.deepEqual(cues.map(c => c.s), [1, 12.5]);
  assert.deepEqual(clears, [1, 3, 12.5, 14]);
  assert.equal(p.w, 1920); assert.equal(p.h, 1080);
  const it = cues[0].items[0];
  assert.deepEqual([it.x, it.y, it.w, it.h], [X, Y, W, H]);
  const img = unpng(it.png);
  assert.deepEqual([img.w, img.h], [W, H]);
  assert.deepEqual(img.px(10, 10), [255, 255, 255, 255], 'vit och synlig');
  assert.equal(img.px(W - 10, 10)[3], 0, 'genomskinlig');
});

test('tidslistan för en riktig MKV: läses i bakgrunden och har det appen läser (w, h, done, cues med s, e, i)', { skip: !hasFfmpeg && 'ffmpeg saknas' }, async () => {
  const dir = tmpDir('bxtv-bildtext-mkv-');
  const supF = path.join(dir, 'a.sup'), mkv = path.join(dir, 'film.mkv');
  fs.writeFileSync(supF, sup([[1, 3], [6, 8]]));
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-copyts', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=10', '-i', supF, '-map', '0', '-map', '1',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:s', 'copy', mkv]);
  const it = { id: 996900, mtime: 1, path: mkv, duration: 10 };
  const j = pgs.job(it, { id: 'e1' }); j.reader.want(0);
  for (let k = 0; k < 200 && !j.done; k++) await new Promise(r => setTimeout(r, 50));
  assert.equal(j.done, true); assert.equal(j.error, null);
  let body;
  const res = { writeHead() {}, setHeader() {}, end(b) { body = b; }, statusCode: 0 };
  await pgs.serveIndex(res, it, { id: 'e1' }, 0);
  const list = JSON.parse(String(body));
  assert.equal(list.w, 1920); assert.equal(list.h, 1080); assert.equal(list.done, true);
  assert.deepEqual(list.cues.map(c => [c.s, c.e]), [[1, 3], [6, 8]]);
  assert.deepEqual(list.cues[0].i[0].slice(0, 4), [X, Y, W, H]);
});

test('inbränning med ffmpeg: grafen fungerar med tonmappning, och undertexten hamnar nere i mitten av den skalade bilden', { skip: !hasFfmpeg && 'ffmpeg saknas' }, () => {
  const dir = tmpDir('bxtv-bildtext-burn-');
  const supF = path.join(dir, 'a.sup'), mkv = path.join(dir, 'hdr.mkv');
  fs.writeFileSync(supF, sup([[0.2, 1.8]]));
  // HEVC 10 bitar märkt HDR10 (PQ/BT.2020) i 640×360 med PGS-spåret
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-copyts', '-f', 'lavfi', '-i', 'color=c=0x202020:s=640x360:r=24:d=2', '-i', supF, '-map', '0', '-map', '1',
    '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc:range=tv',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc',
    '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-c:s', 'copy', mkv]);
  const graph = st.burnGraph('1', ['scale=-2:180', st.tonemapCpu('hdr10')], ['format=gray'], { subW: 1920, subH: 1080, outW: 320, outH: 180 });
  // Bild 24 (1 s in): undertexten syns 0,2–1,8 s
  const all = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', mkv, '-filter_complex', graph, '-map', '[vout]', '-frames:v', '25', '-f', 'rawvideo', '-'], { maxBuffer: 16 << 20 });
  assert.equal(all.length, 25 * 320 * 180, 'bilden skalades till 320×180');
  const gray = all.subarray(24 * 320 * 180);
  const at = (x, y) => gray[y * 320 + x];
  // Undertextens yta 1920×1080 → 320×180 (faktor 1/6): vita vänstra halvan x 85–160, y 158–170
  assert.ok(at(120, 164) > 200, `vit text nere i mitten (${at(120, 164)})`);
  assert.ok(at(200, 164) < 80, `genomskinliga halvan visar bilden (${at(200, 164)})`);
  assert.ok(at(30, 30) < 80, `övre vänstra hörnet orört (${at(30, 30)})`);
});
