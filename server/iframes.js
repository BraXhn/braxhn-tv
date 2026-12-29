// Förhandsbilder i Apple TV:s egen tidslinje (AVPlayerViewController) och vid snabbspolning: en I-frame-spellista
// (#EXT-X-I-FRAME-STREAM-INF i mastern, #EXT-X-I-FRAMES-ONLY med BYTERANGE i en liten fMP4-fil).
//
// Bilderna kommer ur förhandsbilderna för spolning som redan finns (trickplay.js: en bild var 10:e sekund i ark om
// 10×10). ffmpeg delar arken i bilder och kodar dem som små H.264-nyckelbilder, en bild per fragment (moof+mdat). Inga
// nya läsningar av filmen – det tar under en sekund för en film på två timmar. Görs i bakgrunden första gången en
// Apple-spelare spelar filen, en i taget och med lägsta prioritet, och sparas bredvid förhandsbilderna.
//
// Mastern får I-frame-varianten först när filen är färdig och kontrollerad: varje fragment är en nyckelbild på rätt tid
// (vår egen genomgång av fMP4-filen och ffprobe), och BANDWIDTH/CODECS räknas ur filen. AVPlayer kan annars vägra spela.
// IFRAME_PLAYLIST=0 stänger av. Standard (1): bara när huvudströmmen är MPEG-TS (H.264-remux och omkodning). Med en
// fMP4-ström (H.264 till Apple-appen, HEVC, HDR) snabbspolade AVPlayer i provet på macOS bara till första bilden och
// stannade (testsamlingen, december 2026), och HDR är oprövat på en HDR-skärm – alla (eller hdr) = även där.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { CACHE } from './db.js';
import { writeAtomic, lowPriority } from './util.js';

export const VERSION = 1;
const dirOf = (it) => path.join(CACHE, 'trickplay', `${it.id}-${it.mtime}`);
const fileOf = (it) => path.join(dirOf(it), 'iframes.mp4');
const indexOf = (it) => path.join(dirOf(it), 'iframes.json');
const failOf = (it) => path.join(dirOf(it), 'iframes.fail');

/** '1' (standard: bara TS-strömmar), '0' (av) eller 'alla' (även fMP4 och HDR; 'hdr' betyder detsamma) */
export function setting(env = process.env) {
  const v = String(env.IFRAME_PLAYLIST ?? '1').trim().toLowerCase();
  return v === '0' ? '0' : v === 'alla' || v === 'hdr' ? 'alla' : '1';
}
/** Ska mastern ha I-frame-varianten? special = huvudströmmen är fMP4 eller HDR (VIDEO-RANGE PQ/HLG) */
export const wanted = (special, env = process.env) => setting(env) !== '0' && (!special || setting(env) === 'alla');

// ---------------- fMP4 ----------------
function* boxes(b, start = 0, end = b.length) {
  let i = start;
  while (i + 8 <= end) {
    let size = b.readUInt32BE(i), hdr = 8;
    const type = b.toString('latin1', i + 4, i + 8);
    if (size === 1) { if (i + 16 > end) return; size = Number(b.readBigUInt64BE(i + 8)); hdr = 16; }
    else if (size === 0) size = end - i;
    if (size < hdr || i + size > end) return;
    yield { type, off: i, end: i + size, body: i + hdr };
    i += size;
  }
}
const child = (b, box, type) => { for (const x of boxes(b, box.body, box.end)) if (x.type === type) return x; return null; };
const path_ = (b, box, ...types) => { let cur = box; for (const t of types) { cur = cur && child(b, cur, t); } return cur; };

/** "avc1.4d401e" ur avcC (profil, kompatibilitet, nivå) */
export function avcCodecs(b) {
  const i = b.indexOf('avcC');
  if (i < 4 || i + 8 > b.length || b[i + 4] !== 1) return null;
  const hex = (x) => x.toString(16).padStart(2, '0');
  return `avc1.${hex(b[i + 5])}${hex(b[i + 6])}${hex(b[i + 7])}`;
}

/**
 * Genomgång av I-frame-filen: ftyp+moov (initsegmentet) och sedan moof+mdat, en bild per fragment.
 * → { initLen, timescale, codecs, frags: [{ off, len, t, sync }] } eller null (inte en sådan fil).
 * sync: true/false enligt provets flaggor, null = flaggorna står bara i moov (trex) – ffprobe avgör då.
 */
export function parseFmp4(b) {
  if (!Buffer.isBuffer(b) || b.length < 16) return null;
  const top = [...boxes(b)];
  if (top[0]?.type !== 'ftyp' || top[1]?.type !== 'moov') return null;
  const moov = top[1];
  let timescale = 0, track = 0;
  for (const trak of boxes(b, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const hdlr = path_(b, trak, 'mdia', 'hdlr'), mdhd = path_(b, trak, 'mdia', 'mdhd'), tkhd = child(b, trak, 'tkhd');
    if (!hdlr || !mdhd || !tkhd || b.toString('latin1', hdlr.body + 8, hdlr.body + 12) !== 'vide') return null;
    timescale = b[mdhd.body] === 1 ? b.readUInt32BE(mdhd.body + 20) : b.readUInt32BE(mdhd.body + 12);
    track = b[tkhd.body] === 1 ? b.readUInt32BE(tkhd.body + 20) : b.readUInt32BE(tkhd.body + 12);
    if (track) break;
  }
  if (!timescale || !track) return null;
  const codecs = avcCodecs(b.subarray(moov.off, moov.end));
  if (!codecs) return null;
  const frags = [];
  for (let k = 2; k < top.length; k++) {
    const moof = top[k];
    if (moof.type !== 'moof') { if (['free', 'skip', 'sidx', 'styp', 'mfra'].includes(moof.type)) continue; return null; }
    const mdat = top[k + 1];
    if (mdat?.type !== 'mdat' || mdat.off !== moof.end) return null;
    const traf = child(b, moof, 'traf'), tfdt = traf && child(b, traf, 'tfdt'), trun = traf && child(b, traf, 'trun'), tfhd = traf && child(b, traf, 'tfhd');
    if (!traf || !tfdt || !trun || !tfhd || b.readUInt32BE(tfhd.body + 4) !== track) return null;
    const dt = b[tfdt.body] === 1 ? Number(b.readBigUInt64BE(tfdt.body + 4)) : b.readUInt32BE(tfdt.body + 4);
    const tf = b.readUInt32BE(trun.body) & 0xffffff, n = b.readUInt32BE(trun.body + 4);
    if (n !== 1) return null; // en bild per fragment
    let o = trun.body + 8, flags = null;
    if (tf & 0x1) o += 4;
    if (tf & 0x4) { flags = b.readUInt32BE(o); o += 4; }
    if (flags == null && tf & 0x400) { if (tf & 0x100) o += 4; if (tf & 0x200) o += 4; flags = b.readUInt32BE(o); }
    if (flags == null) {
      // Standardflaggor i tfhd (0x20, efter base_data_offset, sample_description_index, duration och size)
      const hf = b.readUInt32BE(tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      if (hf & 0x1) p += 8; if (hf & 0x2) p += 4; if (hf & 0x8) p += 4; if (hf & 0x10) p += 4;
      if (hf & 0x20) flags = b.readUInt32BE(p);
    }
    frags.push({ off: moof.off, len: mdat.end - moof.off, t: dt / timescale, sync: flags == null ? null : !((flags >> 16) & 1) });
    k++;
  }
  if (!frags.length) return null;
  return { initLen: moov.end, timescale, codecs, frags };
}

/**
 * Spellistans poster ur genomgången: tiderna ur tfdt, längden till nästa bild (den sista till filmens slut).
 * Bilder efter filmens slut tas bort. → { entries: [{ off, len, t, dur }], bw, avg } eller null (något stämmer inte).
 */
export function entriesOf(p, duration) {
  if (!p?.frags?.length || !(duration > 0)) return null;
  const fr = p.frags.filter(f => f.t < duration - 0.5);
  if (!fr.length || fr[0].t > 0.5) return null;
  const entries = [];
  for (let i = 0; i < fr.length; i++) {
    const dur = (fr[i + 1]?.t ?? duration) - fr[i].t;
    if (!(dur > 0.001)) return null; // tiderna måste öka
    entries.push({ off: fr[i].off, len: fr[i].len, t: fr[i].t, dur });
  }
  // BANDWIDTH: högsta värdet för en bild (byte under sin tid), AVERAGE-BANDWIDTH: snittet – med 10 % marginal
  const peak = Math.max(...entries.map(e => e.len * 8 / e.dur));
  const avg = entries.reduce((s, e) => s + e.len, 0) * 8 / entries.reduce((s, e) => s + e.dur, 0);
  return { entries, bw: Math.ceil(peak * 1.1), avg: Math.ceil(avg * 1.1) };
}

/** I-frame-spellistan. uri = filens adress med token (?t=…), samma i varje rad */
export function playlist(idx, uri) {
  const target = Math.max(1, Math.ceil(Math.max(...idx.entries.map(e => e.dur))));
  let m = `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${target}\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-I-FRAMES-ONLY\n#EXT-X-INDEPENDENT-SEGMENTS\n`;
  m += `#EXT-X-MAP:URI="${uri}",BYTERANGE="${idx.initLen}@0"\n`;
  for (const e of idx.entries) m += `#EXTINF:${e.dur.toFixed(3)},\n#EXT-X-BYTERANGE:${e.len}@${e.off}\n${uri}\n`;
  return m + '#EXT-X-ENDLIST\n';
}
/** Raden i mastern */
export const masterLine = (idx, uri) => `#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=${idx.bw},AVERAGE-BANDWIDTH=${idx.avg},RESOLUTION=${idx.w}x${idx.h},CODECS="${idx.codecs}",URI="${uri}"\n`;

// ---------------- färdig fil ----------------
/** Den kontrollerade indexfilen för filmens nuvarande version, eller null (inte gjord, gammal eller trasig) */
export function ready(it) {
  let idx;
  try { idx = JSON.parse(fs.readFileSync(indexOf(it), 'utf8')); } catch { return null; }
  if (idx?.v !== VERSION || !Array.isArray(idx.entries) || !idx.entries.length || !/^avc1\.[0-9a-f]{6}$/.test(idx.codecs || '')) return null;
  try { if (fs.statSync(fileOf(it)).size !== idx.size) return null; } catch { return null; }
  return idx;
}
export const file = (it) => fileOf(it);

const run = (cmd, args, timeout) => new Promise((ok, no) => {
  const p = execFile(cmd, args, { timeout, maxBuffer: 16 << 20 }, (e, out, err) => e ? no(new Error(`${cmd} misslyckades: ${String(err || e.message).trim().split('\n').slice(-2).join(' ')}`)) : ok(String(out)));
  lowPriority(p, { io: false });
});

/**
 * Gör I-frame-filen ur förhandsbilderna och kontrollerar den. → indexet, eller null (inga förhandsbilder).
 * Kastar vid fel (ffmpeg, eller filen klarade inte kontrollen) – då listas ingen variant.
 */
export async function generate(it) {
  const dir = dirOf(it);
  let info;
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'info.json'), 'utf8')); } catch { return null; }
  const { interval, w, h, cols, rows, count, sheets } = info;
  if (!(interval > 0 && w > 0 && h > 0 && cols > 0 && rows > 0 && count > 0 && sheets > 0) || w % 2 || h % 2) throw new Error('förhandsbildernas beskrivning stämmer inte');
  const n = Math.min(count, sheets * cols * rows, Math.ceil((it.duration || count * interval) / interval));
  const out = fileOf(it), tmp = `${out}.${process.pid}.tmp`;
  try {
    // Arken (1 per sekund in) delas i bilder (untile), varje bild får sin tid (bild i = i × intervallet) och kodas som
    // en H.264-nyckelbild. frag_keyframe: ett fragment per bild. Main-profil, 8 bitar – spelas av alla Apple-enheter.
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', '-framerate', '1', '-start_number', String(info.first ?? 1),
      '-i', path.join(dir, 'sprite_%03d.jpg'), '-vf', `untile=${cols}x${rows},setpts=N*${interval}/TB,fps=1/${interval}`, '-frames:v', String(n),
      '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'main', '-pix_fmt', 'yuv420p', '-x264-params', 'keyint=1:min-keyint=1:scenecut=0', '-bf', '0', '-crf', '28',
      '-video_track_timescale', '1000', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', tmp], 120000);
    const buf = fs.readFileSync(tmp);
    const p = parseFmp4(buf);
    if (!p) throw new Error('filen gick inte att läsa som fMP4');
    if (p.frags.length !== n) throw new Error(`${p.frags.length} bilder, väntat ${n}`);
    if (p.frags.some(f => f.sync === false)) throw new Error('en bild är inte en nyckelbild');
    for (let i = 0; i < p.frags.length; i++) if (Math.abs(p.frags[i].t - i * interval) > 0.002) throw new Error(`bild ${i} på ${p.frags[i].t} s, väntat ${i * interval} s`);
    // ffprobe läser samma fil: lika många bilder, alla nyckelbilder, på samma tider
    const pk = (await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', tmp], 30000))
      .trim().split('\n').filter(Boolean).map(l => l.split(','));
    if (pk.length !== n || pk.some(([t, f], i) => !String(f).startsWith('K') || Math.abs(+t - i * interval) > 0.002)) throw new Error('ffprobe ser inte samma bilder');
    const e = entriesOf(p, it.duration || n * interval);
    if (!e) throw new Error('tiderna stämmer inte med filmens längd');
    fs.renameSync(tmp, out);
    const idx = { v: VERSION, size: buf.length, initLen: p.initLen, codecs: p.codecs, w, h, interval, ...e };
    writeAtomic(indexOf(it), JSON.stringify(idx));
    fs.rmSync(failOf(it), { force: true });
    return idx;
  } finally { fs.rmSync(tmp, { force: true }); }
}

// En i taget i bakgrunden; samma fil köas bara en gång. Misslyckas den görs inget nytt försök på ett dygn.
const queue = [], queued = new Set();
let busy = false;
const RETRY_MS = 24 * 3600e3;
/** Har filmen förhandsbilder men ingen I-frame-fil: gör den i bakgrunden (nästa uppspelning får varianten) */
export function ensure(it) {
  if (setting() === '0' || !it?.id || queued.has(it.id) || ready(it)) return false;
  if (!fs.existsSync(path.join(dirOf(it), 'info.json'))) return false;
  try { if (Date.now() - fs.statSync(failOf(it)).mtimeMs < RETRY_MS) return false; } catch {}
  if (queue.length >= 50) return false;
  queued.add(it.id);
  queue.push({ id: it.id, mtime: it.mtime, duration: it.duration, path: it.path, title: it.title });
  next();
  return true;
}
/** Förhandsbildernas läge: beskrivningens tid och antalet ark (ändras när trickplay.js gör om dem) */
const infoStamp = (it) => { try { return `${fs.statSync(path.join(dirOf(it), 'info.json')).mtimeMs}:${fs.readdirSync(dirOf(it)).filter(f => /^sprite_\d+\.jpg$/.test(f)).length}`; } catch { return null; } };
async function next() {
  if (busy || !queue.length) return;
  busy = true;
  const it = queue.shift();
  const before = infoStamp(it);
  try { await generate(it); }
  catch (e) {
    // Förhandsbilderna gjordes om under tiden (arken togs bort): inget fel – nästa uppspelning gör filen
    if (before == null || infoStamp(it) !== before) return;
    console.warn(`[förhandsbilder] I-frame-spellistan för ${it.title || path.basename(it.path || '')} gick inte att göra: ${e.message}`);
    try { fs.writeFileSync(failOf(it), String(e.message).slice(0, 300)); } catch {}
  } finally { queued.delete(it.id); busy = false; next(); }
}
/** Väntar tills kön är tom (tester) */
export async function idle() { while (busy || queue.length) await new Promise(r => setTimeout(r, 20)); }
