// Takt för video till profiler med skärmtid: originalfilen (/api/stream/:id/direct), HLS-segmenten, färdiga
// inspelningar och musikvideor.
// Utan takt kan hela filmen hämtas på några sekunder och ses ur en egen kopia, utan att skärmtiden går – skärmtiden
// räknas medan strömmen skickas (countStream) och för segment när de hämtas.
// Regeln: varje profil har en hink med BURST_SECONDS sekunder video, och hinken fylls på med fyra sekunder video för
// varje sekund som faktiskt räknats som skärmtid (screentime.js countedMs) – inte med klockan. Allt som skickas utöver
// hinken kostar alltså minst en fjärdedel av sin speltid i skärmtid, hur klienten än gör: hämtar i förväg och väntar
// (väntan räknas inte, så hinken fylls inte på), skickar falska rapporter om paus (då räknas inget och strömmen står
// still), många parallella förfrågningar eller flera filmer samtidigt (en hink per profil, inte per fil).
// Väntar ett svar på hinken räknas väntan som tittande (ett livstecken i sekunden för strömmen): klienten har bett om
// mer video och väntar på den.
// En spelare märker inget: den buffrar högst någon minut framåt och spelar i en gång uppspelningens takt, och den
// tiden räknas ändå – hinken fylls på fyra gånger fortare än spelaren tömmer den.
// Längst ner: en annan takt för talat ljud i webbläsaren utanför hemmet (audioPaceFor, headerOf – routes/books.js).
import fs from 'node:fs';
import { Transform } from 'node:stream';

// Skärmtiden (screentime.js kopplar in sig med useScreen när den laddas) – pace.js importerar den inte själv, så att
// talat ljud (routes/books.js) och tester av filhuvudet inte drar in databasen. Utan skärmtid väntar inget.
let screen = { countedMs: () => 0, rulesFor: () => null, heartbeat: () => null };
export const useScreen = (s) => { screen = s; };

export const PACE_FACTOR = 4;           // sekunder video per räknad sekund skärmtid
const MIN_RATE = 1 * 1048576;           // byte/s: låga bithastigheter får ändå snabb start och snabba hopp
const FALLBACK_RATE = 10 * 1048576;     // byte/s när längden är okänd (motsvarar 4 × 20 Mbit/s)
/** Hinken: två minuter video (SCREEN_PACE_BURST för test) */
export const BURST_SECONDS = Math.max(1, +process.env.SCREEN_PACE_BURST || 120);
const BEAT_MS = 1000;                   // livstecken medan ett svar väntar på hinken

/** Byte per sekund video för titeln ({ size, duration }), minst MIN_RATE / PACE_FACTOR */
const bytesPerSecond = (it) => {
  const bitrate = it?.size > 0 && it?.duration > 0 ? it.size / it.duration : 0;
  return bitrate ? Math.max(MIN_RATE / PACE_FACTOR, bitrate) : FALLBACK_RATE / PACE_FACTOR;
};
/** { rate (byte/s per räknad sekund), burst (byte) } för titeln – hinken och takten uttryckta i titelns byte */
export function paceFor(it) {
  const bps = bytesPerSecond(it);
  return { rate: PACE_FACTOR * bps, burst: BURST_SECONDS * bps };
}

const users = new Map(); // uid → { tokens (sekunder video), credit (countedMs vid senaste påfyllningen), day, beat (ms), refs }
const today = () => new Date().toDateString(); // lokal dag (TZ), som skärmtidens dagar
function account(uid) {
  let u = users.get(uid);
  if (!u) {
    if (users.size >= 2000) for (const [k, x] of users) { if (!x.refs) { users.delete(k); if (users.size < 1500) break; } }
    u = { tokens: BURST_SECONDS, credit: screen.countedMs(uid), day: today(), beat: 0, refs: 0 };
    users.set(uid, u);
  }
  return u;
}
function refill(u, uid) {
  // Ny dag (ny skärmtid): full hink, så att en tom hink från igår inte gör starten långsam
  const d = today();
  if (u.day !== d) { u.day = d; u.tokens = Math.max(u.tokens, BURST_SECONDS); }
  const c = screen.countedMs(uid);
  if (c > u.credit) u.tokens = Math.min(BURST_SECONDS, u.tokens + (c - u.credit) / 1000 * PACE_FACTOR);
  u.credit = c;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms).unref?.());

/**
 * Ta seconds sekunder video ur profilens hink (key: strömmen för skärmtiden, t.ex. 'i:12'). Räcker hinken inte
 * väntar svaret, med ett livstecken i sekunden, tills den räknade tiden fyllt på den. Resolvar true när datan får
 * skickas, false om svaret ska avbrytas (alive() blev falskt eller tiden tog slut) – då lämnas sekunderna tillbaka.
 * Profiler utan skärmtid väntar aldrig.
 */
export function take(uid, key, seconds, alive = () => true) {
  if (!(seconds > 0) || !screen.rulesFor(uid)) return Promise.resolve(true);
  const u = account(uid);
  refill(u, uid);
  u.tokens -= seconds; // skulden delas: nästa bit (i samma eller en parallell förfrågan) väntar längre
  if (u.tokens >= 0) return Promise.resolve(true);
  u.refs++;
  return (async () => {
    try {
      while (u.tokens < 0) {
        if (!alive()) { u.tokens += seconds; return false; }
        if (!screen.rulesFor(uid)) return true; // skärmtiden togs bort under tiden
        const wait = BEAT_MS - (Date.now() - u.beat);
        if (wait > 0) { await sleep(Math.min(wait, Math.max(20, Math.ceil(-u.tokens / PACE_FACTOR * 1000)))); continue; }
        u.beat = Date.now();
        const s = screen.heartbeat(uid, key, null); // väntan räknas som tittande
        if (s && !s.allowed) { u.tokens += seconds; return false; }
        refill(u, uid);
      }
      return true;
    } finally { u.refs--; }
  })();
}

/**
 * En Transform som släpper igenom datan i takt.
 * Skärmtid (opts.key = strömmen): datan kostar sina sekunder video (byte / titelns bithastighet) ur profilens hink.
 * Egen hink (ljudböcker och poddar, se audioPaceFor): opts = { rate, burst } (byte/s, byte) och en egen hink för
 * förfrågan (varje start och hopp börjar snabbt), free = [från, till) i filen som går fritt (filens huvud: MP4:s moov,
 * MP3:s ID3 med omslag) och start = byten som förfrågan börjar på.
 */
export function pacer(uid, it, opts = {}) {
  if (!opts.rate) {
    const bps = bytesPerSecond(it), key = opts.key || 'x:0';
    let dead = false;
    return new Transform({
      transform(chunk, _enc, cb) {
        take(uid, key, chunk.length / bps, () => !dead).then((ok) => ok ? cb(null, chunk) : cb(new Error('skärmtid')), cb);
      },
      destroy(err, cb) { dead = true; cb(err); }
    });
  }
  const { rate, burst } = opts;
  const free = opts.free || null;
  let pos = opts.start || 0;
  const b = { tokens: burst, t: Date.now(), rate, burst };
  const fill = () => { const now = Date.now(); b.tokens = Math.min(b.burst, b.tokens + (now - b.t) * b.rate / 1000); b.t = now; };
  let timer = null;
  return new Transform({
    transform(chunk, _enc, cb) {
      fill();
      const from = pos; pos += chunk.length;
      const freeBytes = free ? Math.max(0, Math.min(pos, free[1]) - Math.max(from, free[0])) : 0;
      b.tokens -= chunk.length - freeBytes;
      if (b.tokens >= 0) return cb(null, chunk);
      timer = setTimeout(() => { timer = null; cb(null, chunk); }, Math.ceil(-b.tokens / b.rate * 1000));
    },
    destroy(err, cb) { clearTimeout(timer); cb(err); }
  });
}
export const bucketCount = () => users.size;

// ---------- ljudböcker och poddar i webbläsaren utanför hemmet ----------
// Ett ljudelement hämtar så mycket det får: en lång M4B eller en stor MP3 laddas i full fart i många sekunder. Utanför
// hemmet delar ljudet hemmets uppladdning (och reläets tunnel, där allt går i en enda anslutning) med allt annat, och
// då väntade sidor, omslag och knappar på ljudet – en boksida kunde ta 2–8 s att visa (ärende #2). Talat ljud behöver
// bara sin egen hastighet gånger uppspelningstakten (högst 3×): efter en snabb start skickas åtta gånger filens
// bithastighet. Varje förfrågan får en egen start, så att start och hopp går fort. Filens huvud (MP4:s index, som för
// en 12-timmarsbok är ~8 MB, och ID3 med omslag) går alltid fritt – spelaren kan inte börja utan det.
export const AUDIO_FACTOR = 8;                  // gånger filens bithastighet (3× uppspelning med god marginal)
const AUDIO_MIN_RATE = 48 * 1024;               // byte/s (≈ 0,4 Mbit/s): låga bithastigheter startar och spolar ändå fort
const AUDIO_FALLBACK_RATE = 256 * 1024;         // byte/s när längden är okänd
const AUDIO_BURST_SECONDS = 60;                 // varje förfrågan (start, hopp) börjar med en minut ljud …
const AUDIO_MIN_BURST = 2 * 1048576;            // … men minst 2 MB: Chrome läser vidare i samma förfrågan vid korta hopp

/** { rate (byte/s), burst (byte) } för en ljudfil ({ size, duration }) */
export function audioPaceFor(f) {
  const bitrate = f?.size > 0 && f?.duration > 0 ? f.size / f.duration : 0;
  if (!bitrate) return { rate: AUDIO_FALLBACK_RATE, burst: AUDIO_MIN_BURST };
  return { rate: Math.max(AUDIO_MIN_RATE, AUDIO_FACTOR * bitrate), burst: Math.max(AUDIO_MIN_BURST, AUDIO_BURST_SECONDS * bitrate) };
}

/** Filens huvud som [från, till) eller null: MP4/M4A/M4B:s moov (först eller sist i filen), MP3:s ID3v2-tagg */
export async function headerRange(file) {
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const size = (await fh.stat()).size;
    const buf = Buffer.alloc(16);
    const read = async (pos, n) => (await fh.read(buf, 0, n, pos)).bytesRead;
    if (await read(0, 10) < 10) return null;
    if (buf.toString('latin1', 0, 3) === 'ID3') {
      const len = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
      return [0, Math.min(size, 10 + len + (buf[5] & 0x10 ? 10 : 0))];
    }
    // MP4: gå igenom lådorna på översta nivån (bara deras huvuden läses)
    if (buf.toString('latin1', 4, 8) !== 'ftyp') return null;
    for (let pos = 0, n = 0; pos + 8 <= size && n < 64; n++) {
      if (await read(pos, 16) < 8) return null;
      let len = buf.readUInt32BE(0);
      if (len === 1) len = Number(buf.readBigUInt64BE(8));
      else if (len === 0) len = size - pos;
      if (len < 8) return null;
      if (buf.toString('latin1', 4, 8) === 'moov') return [pos, Math.min(size, pos + len)];
      pos += len;
    }
    return null;
  } catch { return null; }
  finally { await fh?.close().catch(() => {}); }
}
const heads = new Map(); // `${sökväg}|${storlek}|${ändrad}` → [från, till) | null
/** headerRange med minne (en ljudbok spolas och byter fil ofta) */
export async function headerOf(file, size = 0, mtime = 0) {
  const k = `${file}|${size}|${mtime}`;
  if (heads.has(k)) return heads.get(k);
  const r = await headerRange(file);
  if (heads.size >= 500) heads.delete(heads.keys().next().value);
  heads.set(k, r);
  return r;
}
