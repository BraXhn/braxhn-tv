// Startposition i macOS-jobbet (apple-check.mjs): en mellanhand framför servern loggar varje begäran som AVPlayer
// gör (tid, fil, pid) och sparar medialistan per ström, och judgeStart avgör ur loggen om spelaren började på
// segmentet där positionen ligger – inte på segment 0 först. Servern själv loggar inte segmentbegäranden.
// Testas i Node med en låtsad server och påhittade loggar (test/apple-startlog.test.js).
import http from 'node:http';
import zlib from 'node:zlib';
import { parseMedia } from './hlscheck.mjs';

/** Segmentnumret ur filnamnet (seg-12.ts, seg-3.m4s), annars null */
export const segNo = (file) => { const m = /^seg-(\d+)\.(ts|m4s)$/.exec(file || ''); return m ? +m[1] : null; };

/**
 * Startar en mellanhand på en ledig port som skickar allt vidare till target (http://127.0.0.1:port).
 * Ger { base, log, playlists, lists, stop }: log = [{ at, file, pid, status, ms }], playlists = Map(pid → index.m3u8).
 * lists = Map(sökväg → spellista): egna spellistor som mellanhanden svarar med själv (macOS-jobbets prov med en
 * ändrad master, t.ex. med CODECS). pid i adressen loggas som vanligt.
 * Svaren strömmas vidare (segment som servern väntar på kommer när de är klara), och avbryter spelaren en
 * begäran avbryts den mot servern också.
 */
export async function segmentProxy(target) {
  const up = new URL(target);
  const log = [], playlists = new Map(), lists = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://mellanhand');
    const row = { at: Date.now(), file: u.pathname.split('/').pop(), path: u.pathname, pid: u.searchParams.get('pid') || '', status: 0 };
    log.push(row);
    if (lists.has(u.pathname)) {
      const body = Buffer.from(lists.get(u.pathname));
      row.status = 200; row.ms = 0;
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': body.length, 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    const p = http.request({ host: up.hostname, port: up.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
      row.status = r.statusCode;
      res.writeHead(r.statusCode, r.headers);
      if (row.file === 'index.m3u8' && r.statusCode === 200 && row.pid && !playlists.has(row.pid)) {
        const chunks = [];
        r.on('data', c => chunks.push(c));
        r.on('end', () => { if (!playlists.has(row.pid)) playlists.set(row.pid, unpack(Buffer.concat(chunks), r.headers['content-encoding'])); });
      }
      r.on('end', () => { row.ms = Date.now() - row.at; });
      r.pipe(res);
    });
    p.on('error', (e) => { row.status = row.status || 502; row.error = e.message; if (!res.headersSent) res.writeHead(502); res.end(); });
    res.on('close', () => { if (!res.writableFinished) p.destroy(); });
    req.pipe(p);
  });
  await new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  const stop = () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()); });
  return { base: `http://127.0.0.1:${server.address().port}`, log, playlists, lists, stop };
}

/** Svarskroppen som text – servern komprimerar spellistor när spelaren tillåter det */
function unpack(buf, enc) {
  try {
    if (enc === 'gzip') return zlib.gunzipSync(buf).toString();
    if (enc === 'br') return zlib.brotliDecompressSync(buf).toString();
    if (enc === 'deflate') return zlib.inflateSync(buf).toString();
  } catch { return ''; }
  return buf.toString();
}

/** pid i en strömadress, eller '' */
export const pidOf = (url) => { try { return new URL(url).searchParams.get('pid') || ''; } catch { return ''; } };

const s1 = (n) => n.toFixed(1).replace('.', ',');

/**
 * Började spelaren på positionen start i strömmen pid? Segmenten som hämtades (i ordning, från tiden from) jämförs
 * med medialistan som spelaren fick. ok: det första segmentet innehåller positionen eller slutar högst 2 s före
 * den, och det är inte segment 0. expectZero (kontrollen utan xs): det första segmentet ska vara segment 0.
 */
export function judgeStart({ log, playlists, pid, start, from = 0, expectZero = false }) {
  const order = log.filter(r => r.pid === pid && r.at >= from && segNo(r.file) != null).map(r => segNo(r.file));
  const text = playlists.get(pid);
  if (!pid) return { ok: false, order, detail: 'ingen pid i strömadressen' };
  if (!text) return { ok: false, order, detail: 'spelaren hämtade ingen medialista' };
  if (!order.length) return { ok: false, order, detail: 'inga segment hämtades' };
  let segs;
  try { segs = parseMedia(text).segments; } catch (e) { return { ok: false, order, detail: 'medialistan gick inte att läsa: ' + e.message }; }
  const first = order[0], s = segs[first];
  const zeroAt = order.indexOf(0);
  const span = s ? `${s1(s.start)}–${s1(s.start + s.dur)} s` : 'finns inte i listan';
  const next = order.slice(1, 4).join(', ');
  const zero = zeroAt < 0 ? 'segment 0 hämtades inte' : zeroAt === 0 ? 'segment 0 hämtades först' : `segment 0 hämtades som nummer ${zeroAt + 1}`;
  const ok = expectZero ? first === 0
    : first !== 0 && !!s && s.start <= start + 0.25 && s.start + s.dur > start - 2;
  return { ok, order, first, firstStart: s?.start ?? null, zeroAt, detail: `första segment ${first} (${span})${next ? ', sedan ' + next : ''}; ${zero}` };
}
