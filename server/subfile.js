// Gemensamt för undertextkällorna (subdl.js, podnapisi.js): en minimal zip-läsare (bara node:zlib), teckenkodning,
// takt mellan anrop, testadresser och att spara den hämtade undertexten bland titelns nedladdade (subs/<id>/).
// Zip-läsaren litar inte på arkivet: bara metod 0 (lagrad) och 8 (deflate), inga krypterade poster eller zip64,
// högst MAX_ENTRIES poster, varje fil högst MAX_FILE uppackad (inflateRaw med maxOutputLength – en zip-bomb stoppas
// där), namn med .. eller absolut sökväg hoppas över, och CRC kontrolleras. Inget skrivs med namnet ur arkivet.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { SUBS_DIR } from './db.js';
import { writeAtomic } from './util.js';

export const MAX_ZIP = 10 << 20;   // nedladdat arkiv
export const MAX_FILE = 5 << 20;   // en uppackad undertext (samma gräns som för OpenSubtitles)
const MAX_ENTRIES = 300;
const SUB_EXT = /\.(srt|ass|ssa|vtt)$/i;

const bad = (msg) => Object.assign(new Error(msg), { badFile: true });

/** Posterna i ett zip-arkiv: [{ name, method, csize, size, crc, local, flags }] (kastar för ett trasigt arkiv) */
export function zipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw bad('Arkivet är trasigt');
  // Slutet av den centrala katalogen: sist i filen, före en kommentar på högst 65535 byte
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad('Arkivet är trasigt (inget zip)');
  const count = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12);
  let off = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || off === 0xffffffff) throw bad('Arkivet stöds inte (zip64)');
  if (count > MAX_ENTRIES) throw bad('Arkivet har för många filer');
  if (off + cdSize > eocd) throw bad('Arkivet är trasigt');
  const out = [];
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw bad('Arkivet är trasigt');
    const flags = buf.readUInt16LE(off + 8), method = buf.readUInt16LE(off + 10), crc = buf.readUInt32LE(off + 16);
    const csize = buf.readUInt32LE(off + 20), size = buf.readUInt32LE(off + 24);
    const nlen = buf.readUInt16LE(off + 28), xlen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    if (off + 46 + nlen > buf.length) throw bad('Arkivet är trasigt');
    // Bit 11 = UTF-8, annars CP437 – namnet används bara för att välja fil (latin1 räcker för det)
    const raw = buf.subarray(off + 46, off + 46 + nlen);
    const name = flags & 0x800 ? raw.toString('utf8') : raw.toString('latin1');
    out.push({ name, method, csize, size, crc, local, flags });
    off += 46 + nlen + xlen + clen;
  }
  return out;
}

/** Namnet är en vanlig fil i arkivet (inga .., ingen absolut sökväg, ingen mapp, inte macOS-skräp) */
export function safeName(name) {
  const n = String(name || '').replace(/\\/g, '/');
  if (!n || n.endsWith('/') || n.startsWith('/') || /^[a-z]:/i.test(n) || n.includes('\0')) return false;
  const parts = n.split('/');
  if (parts.some(p => p === '..' || p === '.')) return false;
  const base = parts[parts.length - 1];
  return !(base.startsWith('._') || parts[0] === '__MACOSX');
}

/** Packa upp en post (kontrollerar storlek och CRC) */
export function zipRead(buf, e, max = MAX_FILE) {
  if (e.flags & 1) throw bad('Arkivet är krypterat');
  if (e.size > max) throw bad('Undertextfilen är för stor');
  if (e.local + 30 > buf.length || buf.readUInt32LE(e.local) !== 0x04034b50) throw bad('Arkivet är trasigt');
  const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
  if (start + e.csize > buf.length) throw bad('Arkivet är trasigt');
  const data = buf.subarray(start, start + e.csize);
  let out;
  if (e.method === 0) out = Buffer.from(data);
  else if (e.method === 8) {
    try { out = zlib.inflateRawSync(data, { maxOutputLength: max }); }
    catch (er) { throw bad(er.code === 'ERR_BUFFER_TOO_LARGE' || er instanceof RangeError ? 'Undertextfilen är för stor' : 'Arkivet är trasigt'); }
  } else throw bad('Arkivet använder en komprimering som inte stöds');
  if (out.length !== e.size || zlib.crc32(out) !== e.crc) throw bad('Arkivet är trasigt (kontrollsumman stämmer inte)');
  return out;
}

const epRe = (season, episode) => new RegExp(`(?:^|[^0-9])(?:s0*${+season}[ ._-]*e0*${+episode}|0*${+season}x0*${+episode})(?![0-9])`, 'i');
const EXT_RANK = { srt: 0, ass: 1, ssa: 1, vtt: 2 };
/**
 * Välj undertexten ur ett zip-arkiv. Flera filer: avsnittet (S01E02/1x02) när season/episode anges, annars .srt före
 * .ass före .vtt och den största. Returnerar { name, ext, data } (data = Buffer) eller kastar.
 */
export function unzipSubtitle(buf, { season = null, episode = null } = {}) {
  const all = zipEntries(buf);
  const subs = all.filter(e => e.name.length <= 1000 && SUB_EXT.test(e.name) && safeName(e.name));
  if (!subs.length) throw bad(all.some(e => SUB_EXT.test(e.name)) ? 'Arkivet innehåller bara otillåtna sökvägar' : 'Ingen undertext (.srt, .ass eller .vtt) i arkivet');
  let pool = subs;
  if (season != null && episode != null && subs.length > 1) {
    const re = epRe(season, episode);
    const m = subs.filter(e => re.test(e.name.split('/').pop()));
    if (m.length) pool = m;
    // Ett säsongspaket utan avsnittet: hellre inget än fel avsnitt
    else if (subs.filter(e => /s\d+[ ._-]*e\d+|\d+x\d+/i.test(e.name)).length > 1) throw bad('Avsnittet finns inte i arkivet');
  }
  const ext = (e) => e.name.split('.').pop().toLowerCase();
  const best = pool.slice().sort((a, b) => (EXT_RANK[ext(a)] - EXT_RANK[ext(b)]) || (b.size - a.size))[0];
  return { name: best.name.split('/').pop(), ext: ext(best), data: zipRead(buf, best) };
}

const isUtf8 = (b) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } };
/**
 * Undertextens bytes → text. UTF-8 (med eller utan BOM) och UTF-16 med BOM; annars windows-1252 (latin1 med € och
 * typografiska tecken) – som äldre svenska och nordiska srt-filer brukar vara. Samma gissning som stream.js
 * guessCharenc gör för externa filer, men här sparas filen som UTF-8 direkt.
 */
export function decodeSubText(b) {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString('utf8');
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  return isUtf8(b) ? b.toString('utf8') : new TextDecoder('windows-1252').decode(b);
}

/** Ser texten ut som en undertext (SRT/VTT-tider eller ASS-repliker)? Skyddar mot html-sidor och binärfiler. */
export const looksLikeSub = (s) => /\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}[ \t]{0,20}-->/.test(s) || /^[ \t]{0,20}\[Script Info\]/im.test(s) && /^Dialogue:/m.test(s);

/** Spara en hämtad undertext som UTF-8 i subs/<id>/<språk>.<tag>.<ext> (.ssa sparas som .ass). Returnerar filnamnet. */
export function saveSub(it, lang, tag, ext, text) {
  if (!looksLikeSub(text)) throw bad('Filen är ingen undertext');
  const dir = path.join(SUBS_DIR, String(it.id));
  fs.mkdirSync(dir, { recursive: true });
  const safeLang = String(lang || 'und').replace(/[^a-z-]/gi, '').slice(0, 8).toLowerCase() || 'und';
  const safeTag = String(tag).replace(/[^a-z0-9_-]/gi, '').slice(0, 60) || 'x';
  const e = ext === 'ssa' ? 'ass' : ['srt', 'ass', 'vtt'].includes(ext) ? ext : 'srt';
  const file = path.join(dir, `${safeLang}.${safeTag}.${e}`);
  const out = Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8');
  if (out.length > MAX_FILE) throw bad('Undertextfilen är för stor');
  writeAtomic(file, out);
  return path.basename(file);
}

/** Läs ett svar med en övre gräns (content-length kontrolleras först, sedan det som faktiskt kom) */
export async function readLimited(r, max) {
  if (+(r.headers.get('content-length') || 0) > max) throw bad('Filen är för stor');
  const chunks = []; let n = 0;
  for await (const c of r.body) { n += c.length; if (n > max) { try { await r.body.cancel?.(); } catch {} throw bad('Filen är för stor'); } chunks.push(c); }
  return Buffer.concat(chunks);
}

/** Bas-URL: tjänstens riktiga adress, eller en låtsad tjänst i testerna (miljövariabeln) – men bara på den här datorn */
export function baseUrl(envName, def) {
  const v = process.env[envName];
  if (!v) return def;
  try { const h = new URL(v).hostname; if (['127.0.0.1', 'localhost', '[::1]', '::1'].includes(h)) return v.replace(/\/+$/, ''); } catch {}
  return def;
}

/** I testerna (node --test sätter NODE_TEST_CONTEXT) nås aldrig den riktiga tjänsten: utan låtsad adress är källan av */
export const testOffline = (envName) => !!process.env.NODE_TEST_CONTEXT && !process.env[envName];

// Takt: minst gap ms mellan två anrop till samma tjänst (sökdialogen, skanningen och uppspelningen delar på den)
const last = new Map();
export async function pace(svc, gap) {
  const prev = last.get(svc) || Promise.resolve(0);
  const p = prev.then(async (t) => { const w = t + gap - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); return Date.now(); });
  last.set(svc, p.catch(() => Date.now()));
  await p;
}

/** Normaliserad titel för jämförelse (gemener, utan accenter och skiljetecken) */
export const normTitle = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
