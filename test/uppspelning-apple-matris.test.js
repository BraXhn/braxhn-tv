// Vad servern väljer för Apple TV- och iPhone/iPad-appen (AVPlayer) för de vanligaste filerna, jämfört med Plex:
// direktuppspelning när AVPlayer spelar filen som den är, annars remux (bilden kopieras, bara behållaren och vid behov
// ljudet ändras – Plex "direct stream") och omkodning av bilden bara när den verkligen behövs (bildundertext, Dolby
// Vision profil 5 utan Dolby Vision-skärm, för stor bild för enheten). Textundertexter bränns aldrig in.
// Rena funktioner (stream.js decide och serveMaster), utan ffmpeg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-apple-matris-');
process.env.TRANSCODE_DIR = path.join(process.env.CONFIG_DIR, 'tc');
const st = await import('../server/stream.js');

// Det appen skickar (AppModel.capabilities): Apple TV utan nhls, iPhone/iPad med nhls=1
const ATV = { c: 'mp4', v: 'h264,hevc', a: 'aac,ac3,eac3,mp3,flac,alac', hdr: '1', dv: '0', avp: '1' };
const IOS = { ...ATV, nhls: '1' };
const caps = (q) => ({ ...st.parseCaps(new URLSearchParams(q)), assumeKf: true });

let nextId = 995001;
const file = (name, video, audio, { subs = [], hdr = null, extra = {} } = {}) => ({
  id: nextId++, path: '/m/' + name, size: 8e9, duration: 7200, mtime: 1, hdr,
  streams: JSON.stringify([
    { index: 0, type: 'video', width: 1920, height: 1080, pix: 'yuv420p', fps: 23.976, ...video },
    { index: 1, type: 'audio', default: true, lang: 'eng', ...audio },
    ...subs.map((s, i) => ({ index: 2 + i, type: 'subtitle', lang: 'swe', ...s }))
  ]), ...extra });

const HDR10 = { codec: 'hevc', width: 3840, height: 2160, pix: 'yuv420p10le', transfer: 'smpte2084' };
// [namn, fil, väntat på Apple TV, väntat på iPhone, Plex på Apple TV/iPhone]
const CASES = [
  ['MP4 H.264 + AAC', file('A (2020).mp4', { codec: 'h264' }, { codec: 'aac', channels: 2 }),
    { mode: 'direct' }, { mode: 'direct' }, 'direktuppspelning'],
  ['MP4 HEVC HDR10 + AAC', file('B (2021).mp4', HDR10, { codec: 'aac', channels: 2 }, { hdr: 'hdr10' }),
    { mode: 'direct' }, { mode: 'direct' }, 'direktuppspelning'],
  ['MP4 HEVC + E-AC-3 Atmos', file('C (2021).mp4', { codec: 'hevc' }, { codec: 'eac3', channels: 6, profile: 'Dolby Digital Plus + Dolby Atmos' }),
    { mode: 'direct' }, { mode: 'direct' }, 'direktuppspelning'],
  ['MKV HEVC HDR10 + E-AC-3 Atmos', file('D (2022).mkv', HDR10, { codec: 'eac3', channels: 6 }, { hdr: 'hdr10' }),
    { mode: 'remux', fmt: 'fmp4', audioMode: 'copy' }, { mode: 'remux', fmt: 'fmp4', audioMode: 'copy' }, 'direct stream (bild och Atmos orört)'],
  ['MKV H.264 + AC-3 5.1', file('E (2015).mkv', { codec: 'h264' }, { codec: 'ac3', channels: 6 }),
    { mode: 'remux', fmt: 'ts', audioMode: 'copy' }, { mode: 'remux', fmt: 'ts', audioMode: 'aac' }, 'direct stream'],
  ['MKV H.264 + DTS 5.1', file('F (2012).mkv', { codec: 'h264' }, { codec: 'dts', channels: 6 }),
    { mode: 'remux', fmt: 'ts', audioMode: 'eac3' }, { mode: 'remux', fmt: 'ts', audioMode: 'aac' }, 'direct stream, ljudet kodas om'],
  ['MKV HEVC + TrueHD Atmos 7.1', file('G (2019).mkv', HDR10, { codec: 'truehd', channels: 8 }, { hdr: 'hdr10' }),
    { mode: 'remux', fmt: 'fmp4', audioMode: 'eac3' }, { mode: 'remux', fmt: 'fmp4', audioMode: 'eac3' }, 'direct stream, ljudet kodas om (Atmos förloras)'],
  ['MKV H.264 + AAC + SRT (vald)', file('H (2018).mkv', { codec: 'h264' }, { codec: 'aac', channels: 2 }, { subs: [{ codec: 'subrip' }] }),
    { mode: 'remux', burn: '' }, { mode: 'remux', burn: '' }, 'direct stream, texten visas av spelaren', 'e2'],
  ['MKV H.264 + AAC + PGS (vald)', file('I (2018).mkv', { codec: 'h264' }, { codec: 'aac', channels: 2 }, { subs: [{ codec: 'hdmv_pgs_subtitle' }] }),
    { mode: 'transcode', burn: 'e2' }, { mode: 'transcode', burn: 'e2' }, 'omkodning, bilden bränns in', 'e2'],
  ['MKV Dolby Vision profil 8 (HDR10-bas)', file('J (2023).mkv', { ...HDR10, dovi: true, dvProfile: 8 }, { codec: 'eac3', channels: 6 }, { hdr: 'dovi' }),
    { mode: 'remux', fmt: 'fmp4', tag: 'hvc1' }, { mode: 'remux', fmt: 'fmp4', tag: 'hvc1' }, 'direct stream (HDR10)'],
  ['MP4 HEVC märkt hev1', file('K (2020).mp4', { codec: 'hevc', tag: 'hev1' }, { codec: 'aac', channels: 2 }),
    { mode: 'remux', fmt: 'fmp4', tag: 'hvc1' }, { mode: 'remux', fmt: 'fmp4', tag: 'hvc1' }, 'direct stream'],
  ['MKV H.264 10 bitar', file('L (2016).mkv', { codec: 'h264', pix: 'yuv420p10le' }, { codec: 'aac', channels: 2 }),
    { mode: 'transcode' }, { mode: 'transcode' }, 'omkodning'],
];

test('Apple-appen: vanliga filer – direkt, remux (bilden kopieras) eller omkodning, som Plex', () => {
  const rows = [];
  for (const [name, it, atv, ios, plex, sub] of CASES) {
    for (const [dev, q, want] of [['Apple TV', ATV, atv], ['iPhone', IOS, ios]]) {
      const d = st.decide(it, caps({ ...q, ...(sub ? { sub } : {}) }));
      for (const [k, v] of Object.entries(want)) assert.equal(d[k], v, `${name} på ${dev}: ${k} (${d.reasons.join(', ')})`);
      // Bilden kodas aldrig om när bara ljudet eller behållaren behöver ändras
      if (d.mode === 'transcode') assert.ok(d.burn || d.tonemap || /10 bitar/.test(d.reasons.join()), `${name} på ${dev}: omkodning utan skäl i bilden`);
      rows.push(`${name} · ${dev}: ${d.mode}${d.mode !== 'direct' ? ` (ljud ${d.audioMode})` : ''} · Plex: ${plex}`);
    }
  }
  assert.equal(rows.length, CASES.length * 2);
});

test('HEVC märkt hev1 spelas direkt av andra än Apple (mpv, webben med HEVC)', () => {
  const it = file('M (2020).mp4', { codec: 'hevc', tag: 'hev1' }, { codec: 'aac', channels: 2 });
  assert.equal(st.decide(it, caps({ c: 'mp4,mkv', v: 'h264,hevc', a: 'aac' })).mode, 'direct');
  const hvc1 = file('N (2020).mp4', { codec: 'hevc', tag: 'hvc1' }, { codec: 'aac', channels: 2 });
  assert.equal(st.decide(hvc1, caps(ATV)).mode, 'direct', 'hvc1 spelar AVPlayer direkt');
});

test('Dolby Vision profil 5: direkt med Dolby Vision-skärm, annars omkodning med tonmappning', () => {
  const it = file('O (2022).mp4', { ...HDR10, dovi: true, dvProfile: 5 }, { codec: 'eac3', channels: 6 }, { hdr: 'dovi' });
  assert.equal(st.decide(it, caps({ ...ATV, dv: '1' })).mode, 'direct');
  const d = st.decide(it, caps(ATV));
  assert.equal(d.mode, 'transcode');
  assert.equal(d.tonemap, true);
});

test('AV1: direkt när enheten avkodar AV1 (v=…,av1), annars omkodning', () => {
  const it = file('P (2024).mp4', { codec: 'av1' }, { codec: 'aac', channels: 2 });
  assert.equal(st.decide(it, caps({ ...IOS, v: 'h264,hevc,av1' })).mode, 'direct');
  assert.equal(st.decide(it, caps(IOS)).mode, 'transcode');
});

test('Apple TV HD (vmax=…:1080): 4K kodas om till 1080p, 1080p spelas som förut', () => {
  const uhd = file('Q (2021).mkv', { codec: 'hevc', width: 3840, height: 2160 }, { codec: 'eac3', channels: 6 });
  const d = st.decide(uhd, caps({ ...ATV, vmax: 'h264:1080,hevc:1080' }));
  assert.equal(d.mode, 'transcode');
  assert.equal(d.q, '1080', 'omkodningen sänker till enhetens gräns även utan vald kvalitet');
  assert.equal(st.decide(uhd, caps({ ...ATV, vmax: 'h264:1080,hevc:1080', q: '720' })).q, '720', 'lägre vald kvalitet gäller');
  assert.equal(st.decide(uhd, caps(ATV)).mode, 'remux', 'Apple TV 4K: bilden kopieras');
  const fhd = file('R (2021).mkv', { codec: 'hevc' }, { codec: 'eac3', channels: 6 });
  assert.equal(st.decide(fhd, caps({ ...ATV, vmax: 'h264:1080,hevc:1080' })).mode, 'remux');
});

const masterOf = (it, hp) => {
  let body = '';
  const res = { headersSent: false, req: { headers: {} }, setHeader() {}, writeHead() { return res; }, end(b) { body = String(b ?? ''); } };
  st.serveMaster(res, it, hp);
  return [...body.matchAll(/#EXT-X-STREAM-INF:([^\n]*)/g)].map(m => m[1]);
};

test('Mastern har FRAME-RATE på varje variant: Apple TV byter bildfrekvens (24p hackar inte på 60 Hz)', () => {
  const it = file('S (2015).mkv', { codec: 'h264', fps: 23.976 }, { codec: 'ac3', channels: 6 });
  const o = caps(ATV);
  const d = st.decide(it, o);
  assert.equal(d.mode, 'remux');
  const v = masterOf(it, st.hlsParams(d, o, null));
  assert.equal(v.length, 1);
  assert.match(v[0], /FRAME-RATE=23\.976/);
  // Omkodning med automatisk kvalitet (flera steg): samma bildfrekvens på alla
  const t = st.decide(it, caps({ ...ATV, force: 'transcode' }));
  t.abr = true;
  const abr = masterOf(it, st.hlsParams(t, o, null));
  assert.ok(abr.length > 1, 'flera steg');
  for (const a of abr) assert.match(a, /FRAME-RATE=23\.976/);
  // Okänd bildfrekvens: inget attribut (hellre inget än fel)
  const nofps = file('T (2015).mkv', { codec: 'h264', fps: undefined }, { codec: 'aac', channels: 2 });
  const dn = st.decide(nofps, o);
  assert.doesNotMatch(masterOf(nofps, st.hlsParams(dn, o, null))[0], /FRAME-RATE/);
});
