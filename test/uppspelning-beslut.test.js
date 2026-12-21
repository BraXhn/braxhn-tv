// Uppspelningsbeslutet (stream.js decide) för den inbyggda spelaren och skälen som visas:
//  - AVI, MPEG-TS, MPEG-PS, WMV och FLV spelas direkt i mpv (Windows-appen, Pi-skärmen) – förut kunde de aldrig bli
//    direkt eftersom containern var okänd, och omkodades (bot-fel 11)
//  - H.264 i 10 bitar spelas direkt när klienten säger h10=1 (mpv i Windows-appen), inte på Pi-skärmen (bot-fel 12)
//  - skälen säger varför: för låg bandbredd, eller bara för hög bithastighet utan sänkt upplösning (bot-fel 14)
//  - Range med slutet före början ignoreras (200), början efter filens slut ger 416 (bot-fel 15)
// Rena funktioner, utan ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-beslut-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
const st = await import('../server/stream.js');
const { REASONS, reason } = await import('../server/reasons.js');
const { parseRange, MIME } = await import('../server/util.js');
const { NATIVE_CAPS, hostCaps, nativeQuery } = await import('../web/js/player/nativeplan.js');

let nextId = 990001;
const film = (file, video, audio = { codec: 'mp3', channels: 2 }, extra = {}) => ({ id: nextId++, path: '/m/' + file, size: 7e8, duration: 3600, mtime: 1,
  streams: JSON.stringify([{ index: 0, type: 'video', width: 1280, height: 720, pix: 'yuv420p', ...video }, { index: 1, type: 'audio', default: true, ...audio }]), ...extra });
const caps = (q) => ({ ...st.parseCaps(new URLSearchParams(q)), assumeKf: true });
const native = (extra = {}) => caps({ ...NATIVE_CAPS, ...extra });
const PI = { c: 'mp4,mkv,webm,avi,mpegts,mpeg,asf,flv', v: 'hevc,h264,av1,vp9,vp8,mpeg2video,mpeg4,vc1,wmv3,msmpeg4v3', a: NATIVE_CAPS.a, hdr: '0', dv: '0',
  vmax: 'h264:1080,av1:1080,vp9:1080,vp8:1080,mpeg2video:1080,mpeg4:1080,vc1:1080,wmv3:1080,msmpeg4v3:1080' };
const chrome = () => caps({ c: 'mp4,webm', v: 'h264,vp8,vp9', a: 'aac,mp3,opus,vorbis,flac', mse: '1' });

test('mpv: AVI, MPEG-TS, MPEG-PS, WMV och FLV spelas direkt hemma', () => {
  const cases = [
    ['Avi Xvid (2013).avi', { codec: 'mpeg4' }, { codec: 'mp3' }],
    ['Mpg Mpeg2 (2014).mpg', { codec: 'mpeg2video' }, { codec: 'mp2' }],
    ['Mpeg (2014).mpeg', { codec: 'mpeg2video' }, { codec: 'ac3', channels: 6 }],
    ['Ts Fil (2011).ts', { codec: 'h264' }, { codec: 'aac' }],
    ['Blu (2011).m2ts', { codec: 'h264' }, { codec: 'ac3', channels: 6 }],
    ['Wmv (2008).wmv', { codec: 'wmv3' }, { codec: 'wmav2' }],
    ['Flv (2009).flv', { codec: 'h264' }, { codec: 'aac' }],
  ];
  for (const [file, v, a] of cases) {
    const it = film(file, v, a);
    assert.equal(st.decide(it, native()).mode, 'direct', file);
    // Pi-skärmen (egna caps från agenten) likaså
    assert.equal(st.decide(it, caps(hostCaps(PI))).mode, 'direct', 'Pi: ' + file);
  }
  // Webbläsaren (mp4,webm) påverkas inte: TS med H.264 remuxas, AVI/MPEG-4 kodas om
  assert.equal(st.decide(film('Ts (2011).ts', { codec: 'h264' }, { codec: 'aac' }), chrome()).mode, 'remux');
  assert.equal(st.decide(film('Avi (2013).avi', { codec: 'mpeg4' }), chrome()).mode, 'transcode');
  // Strömmen får rätt typ
  assert.equal(MIME['.avi'], 'video/x-msvideo');
  assert.equal(MIME['.ts'], 'video/mp2t');
  assert.equal(MIME['.mpg'], 'video/mpeg');
  assert.equal(MIME['.wmv'], 'video/x-ms-wmv');
  assert.equal(MIME['.flv'], 'video/x-flv');
});

test('H.264 i 10 bitar: direkt för mpv med h10=1, omkodning för webbläsare och Pi-skärmen', () => {
  const hi10 = film('H264 10bit (2008).mkv', { codec: 'h264', pix: 'yuv420p10le' }, { codec: 'aac' });
  assert.equal(NATIVE_CAPS.h10, '1', 'Windows-appens mpv avkodar Hi10P');
  assert.equal(st.decide(hi10, native()).mode, 'direct');
  assert.ok(new URLSearchParams(nativeQuery({}, null)).get('h10') === '1', 'Windows-appen skickar h10=1');
  // Pi-skärmen anger egna caps utan h10 → omkodning (Pi:n klarar inte Hi10P i processorn)
  const pi = hostCaps(PI);
  assert.equal(pi.h10, undefined);
  assert.equal(new URLSearchParams(nativeQuery({}, PI)).get('h10'), null);
  const dp = st.decide(hi10, caps(pi));
  assert.equal(dp.mode, 'transcode');
  assert.deepEqual(dp.reasons, [reason('h264bit10')]);
  // En värd som själv säger h10=1 får det
  assert.equal(hostCaps({ ...PI, h10: '1' }).h10, '1');
  // Webbläsaren: omkodning som förut, ingen remux av 10 bitar
  const dc = st.decide(hi10, chrome());
  assert.equal(dc.mode, 'transcode');
  assert.ok(dc.reasons.includes(reason('h264bit10')));
  // mpv men MP4 utanför vad direkt kan (inbränd undertext saknas här) – remux tillåts med h10 när direkt inte går
  const tsHi10 = film('H264 10bit (2008).ts', { codec: 'h264', pix: 'yuv420p10le' }, { codec: 'aac' });
  assert.equal(st.decide(tsHi10, native({ c: 'mp4,mkv' })).mode, 'remux', 'h10: bilden kopieras');
  assert.equal(st.decide(tsHi10, native({ c: 'mp4,mkv', h10: '0' })).mode, 'transcode');
});

test('skälen: bithastighet utan sänkt upplösning, och för låg bandbredd', () => {
  assert.ok(REASONS.bitrate && REASONS.bandwidth);
  // 1080p i 12 Mbit/s med taket 1080p: bara bithastigheten sänks – inte "sänkt kvalitet till 1080p"
  const tung = film('Lang 1080 (2020).mp4', { codec: 'h264', width: 1920, height: 1080 }, { codec: 'aac' }, { size: 12000 * 1000 / 8 * 3600 });
  const d = st.decide(tung, { ...chrome(), q: '1080', remote: true });
  assert.equal(d.mode, 'transcode');
  assert.ok(d.reasons.includes(reason('bitrate', { q: '1080' })), JSON.stringify(d.reasons));
  assert.ok(!d.reasons.includes(reason('scale', { q: '1080' })));
  // 4K med taket 1080p: upplösningen sänks
  const uhd = film('Uhd (2020).mp4', { codec: 'h264', width: 3840, height: 2160 }, { codec: 'aac' });
  assert.ok(st.decide(uhd, { ...chrome(), q: '1080' }).reasons.includes(reason('scale', { q: '1080' })));
  // Omkodning för att bandbredden inte räcker (routes/playback.js): eget skäl, inte "formatet stöds inte direkt"
  const ok = film('Ok (2020).mp4', { codec: 'h264' }, { codec: 'aac' });
  const bw = st.decide(ok, { ...native(), force: 'transcode', forceWhy: 'bandwidth', remote: true });
  assert.equal(bw.mode, 'transcode');
  assert.ok(bw.reasons.includes(reason('bandwidth')), JSON.stringify(bw.reasons));
  assert.ok(!bw.reasons.includes(reason('format')));
});

test('Range: ogiltig ignoreras (null), början efter slutet ger 416 (bad)', () => {
  assert.deepEqual(parseRange('bytes=2-5', 10), { start: 2, end: 5 });
  assert.deepEqual(parseRange('bytes=2-', 10), { start: 2, end: 9 });
  assert.deepEqual(parseRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(parseRange('bytes=-30', 10), { start: 0, end: 9 });
  assert.deepEqual(parseRange('bytes=8-100', 10), { start: 8, end: 9 });
  assert.equal(parseRange('bytes=100-50', 6230482), null, 'slutet före början: hela filen');
  assert.equal(parseRange('bytes=abc', 10), null);
  assert.equal(parseRange('bytes=1-2,4-5', 10), null);
  assert.equal(parseRange('', 10), null);
  assert.equal(parseRange('bytes=-', 10), null);
  assert.equal(parseRange('bytes=10-', 10), 'bad');
  assert.equal(parseRange('bytes=20-30', 10), 'bad');
  assert.equal(parseRange('bytes=-0', 10), 'bad');
  assert.equal(parseRange('bytes=0-', 0), null, 'tom fil: hela (tomma) filen');
});
