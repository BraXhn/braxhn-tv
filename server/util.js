import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import net from 'node:net';
import os from 'node:os';
import { spawn as spawnProc, execFile as execFileProc } from 'node:child_process';
import { reqLang, trMessage, localizeJson } from './i18n.js';
// Text som lönar sig att komprimera (bibliotekslistor i JSON är ~15 ggr mindre med gzip)
const COMPRESSIBLE = /^(application\/(json|javascript|manifest\+json|vnd\.apple\.mpegurl)|text\/|image\/svg)/;
// Svar över ASYNC_MIN komprimeras utanför händelseloopen (zlib i trådpoolen): ett bibliotek med tusentals titlar
// (100–500 kB JSON) låser annars servern några millisekunder per svar, och alla andra förfrågningar väntar.
// Brotli (kvalitet 4: snabbt, ~20 % mindre än gzip) när klienten stöder det, annars gzip. Små svar som förut.
const ASYNC_MIN = 64 << 10;
const PENDING = Symbol('komprimeras');
const BR_OPTS = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT } };
/** Skickar ett svar. headers.ETag === 'auto' räknar fram en ETag ur innehållet; If-None-Match ger då 304. */
export function send(res, code, body, headers = {}) {
  if (res.headersSent || res[PENDING]) return;
  const req = res.req;
  if (typeof body === 'object' && !Buffer.isBuffer(body) && body !== null) {
    // Språk (server/i18n.js): felets text och "Avsnitt N" på profilens språk – felkoder och övriga fält är som de är
    const lang = reqLang(req);
    if (lang !== 'sv' && code >= 400 && typeof body.error === 'string') body = { ...body, error: trMessage(lang, body.error) };
    body = localizeJson(lang, JSON.stringify(body));
    headers['Content-Type'] = 'application/json; charset=utf-8';
  }
  if (code === 200 && headers.ETag) {
    if (headers.ETag === 'auto') headers.ETag = `"${crypto.createHash('sha1').update(body ?? '').digest('base64url').slice(0, 22)}"`;
    if (req?.headers['if-none-match'] === headers.ETag) {
      const { 'Content-Type': _, ...rest } = headers;
      res.writeHead(304, { 'Cache-Control': 'no-store', ...rest });
      return res.end();
    }
  }
  const ae = req?.headers['accept-encoding'] || '';
  if (body != null && body.length > 1024 && COMPRESSIBLE.test(headers['Content-Type'] || '')) {
    const br = body.length > ASYNC_MIN && /\bbr\b/.test(ae), gz = /\bgzip\b/.test(ae);
    if (br || (gz && body.length > ASYNC_MIN)) {
      // ETag och 304 ovan gäller det okomprimerade innehållet – samma som för små svar
      res[PENDING] = true;
      const done = (e, out) => {
        res[PENDING] = false;
        if (res.headersSent || res.destroyed) return;
        if (!e) { body = out; headers['Content-Encoding'] = br ? 'br' : 'gzip'; headers['Vary'] = 'Accept-Encoding'; }
        res.writeHead(code, { 'Cache-Control': 'no-store', ...headers });
        res.end(body);
      };
      if (br) zlib.brotliCompress(body, { ...BR_OPTS, params: { ...BR_OPTS.params, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: Buffer.byteLength(body) } }, done);
      else zlib.gzip(body, { level: 5 }, done);
      return;
    }
    if (gz) {
      body = zlib.gzipSync(body, { level: 5 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
  }
  res.writeHead(code, { 'Cache-Control': 'no-store', ...headers });
  res.end(body ?? '');
}
export const fail = (res, code, msg) => send(res, code, { error: msg });

// Text ur en JSON-kropp. Klienten bestämmer typen: ett objekt där en text väntas gav förut 500 (name?.trim är ingen
// funktion, String({ toString: 1 }) kastar) eller namnet "[object Object]". str: bara strängar, allt annat blir ''.
export const str = (v) => typeof v === 'string' ? v : '';
/** Som str men tal godtas också (PIN och lösenord som en app skickar som tal) */
export const strNum = (v) => typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
// Svaret som hör till en förfrågan (sätts av router.handle): readJson stänger anslutningen efter svaret när kroppen är för stor
export const RESPONSE = Symbol.for('braxhn.response');
/**
 * Läser en JSON-kropp. För stor kropp (> limit): 413, och anslutningen stängs efter svaret (Connection: close).
 * Resten av kroppen läses aldrig: förut låg den kvar på en keep-alive-anslutning, så klientens nästa förfrågan
 * på samma anslutning blev aldrig besvarad. Förfrågan förstörs inte heller (req.socket finns kvar), så en route
 * som fångar felet och fortsätter kan fortfarande läsa klientens adress.
 */
export function readJson(req, limit = 1 << 20) {
  const tooBig = () => {
    const res = req[RESPONSE];
    if (res && !res.headersSent) res.setHeader('Connection', 'close');
    return Object.assign(new Error('För stor förfrågan'), { status: 413 });
  };
  if (Number(req.headers?.['content-length']) > limit) return Promise.reject(tooBig());
  // Kroppen är redan läst (eller förfrågan avbruten): inga fler händelser kommer
  if (req.readableEnded) return Promise.resolve({});
  if (req.destroyed) return Promise.reject(Object.assign(new Error('Förfrågan avbröts'), { status: 400 }));
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    const done = (fn, v) => { req.off('data', onData); req.off('end', onEnd); req.off('error', onErr); req.off('close', onClose); fn(v); };
    const onData = (c) => {
      size += c.length;
      if (size > limit) { req.pause(); return done(reject, tooBig()); }
      chunks.push(c);
    };
    const onEnd = () => {
      if (!size) return done(resolve, {});
      let v;
      try { v = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return done(reject, Object.assign(new Error('Ogiltig JSON'), { status: 400 })); }
      // Routerna destrukturerar svaret – null, tal och strängar ska ge 400, inte ett internt fel
      if (v === null || typeof v !== 'object') return done(reject, Object.assign(new Error('Ogiltig JSON'), { status: 400 }));
      done(resolve, v);
    };
    const onErr = (e) => done(reject, e);
    // Klienten avbröt innan kroppen kom fram
    const onClose = () => done(reject, Object.assign(new Error('Förfrågan avbröts'), { status: 400 }));
    req.on('data', onData); req.on('end', onEnd); req.on('error', onErr); req.on('close', onClose);
  });
}

/** Som readJson men en tom eller ogiltig kropp ger {} (valfria fält). För stor kropp ger ändå 413. */
export const readJsonLoose = (req, limit) => readJson(req, limit).catch((e) => { if (e.status === 413) throw e; return {}; });

export function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch {} }
  }
  return out;
}

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.json': 'application/json', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.webmanifest': 'application/manifest+json',
  // Filmer som bara den inbyggda spelaren (mpv) får direkt (stream.js CONTAINER)
  '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.mts': 'video/mp2t', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
  '.wmv': 'video/x-ms-wmv', '.flv': 'video/x-flv'
};

// ---- klientens IP och om den är på hemnätverket ----
// Kontrolltecken tas bort ur allt som skrivs till loggar (förhindrar falska loggrader)
export const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, max);
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^::1$/, /^f[cd][0-9a-f]{2}:/i, /^fe80:/i];
export const isPrivate = (ip) => PRIVATE.some(r => r.test(String(ip || '').replace(/^::ffff:/, '')));
// Vilka direkta motparter (TCP) räknas som omvänd proxy? TRUSTED_PROXIES (CIDR-lista) om satt,
// annars alla privata adresser (t.ex. Nginx Proxy Manager i Docker). TRUST_PROXY=0 stänger av helt.
const norm = (ip) => String(ip || '').trim().replace(/^::ffff:/, '').replace(/^\[|\]$/g, '');
function isProxy(ip) {
  if (process.env.TRUST_PROXY === '0') return false;
  if (process.env.TRUST_PROXY === '1') return true;
  const list = String(process.env.TRUSTED_PROXIES || '').split(',').map(s => s.trim()).filter(Boolean);
  return list.length ? list.some(c => inCidr(ip, c)) : isPrivate(ip);
}
// BraXhn Relay (server/relay.js): strömmar genom tunneln märks med RELAY = { ip, https } från reläet. Sådana
// förfrågningar kommer alltid UTIFRÅN – aldrig betrott nät eller hemnät, oavsett vilken adress som uppges.
export const RELAY = Symbol.for('braxhn.relay');
export const viaRelay = (req) => !!req?.socket?.[RELAY];
/**
 * Klientens riktiga IP. X-Forwarded-For läses från HÖGER: proxyn lägger till klientens adress sist,
 * allt till vänster kan klienten ha hittat på själv. Vi går bakåt så länge hoppet är en betrodd proxy.
 */
export function clientIp(req) {
  const relayed = req.socket?.[RELAY];
  if (relayed) return relayed.ip; // BraXhn Relay: adressen reläet uppgav, aldrig X-Forwarded-For
  let ip = norm(req.socket?.remoteAddress);
  const hops = String(req.headers['x-forwarded-for'] || '').split(',').map(hopIp).filter(Boolean);
  while (isProxy(ip) && hops.length) {
    const next = hops.pop();
    // Ett hopp som inte går att tolka (t.ex. "unknown") räknas aldrig som hemma: förut blev adressen kvar på proxyns
    // egen (privata) adress, och då räknades alla som kom via en sådan proxy som hemnätet
    if (!net.isIP(next)) return UNKNOWN_IP;
    ip = next;
  }
  if (ip === peerIp(req)) notePortForward(req);
  return ip;
}
// Adressen för en klient vars adress inte går att avgöra: inte privat, så den räknas aldrig som hemma
export const UNKNOWN_IP = '0.0.0.0';
/** Ett hopp i X-Forwarded-For: "1.2.3.4", "1.2.3.4:5678", "[2001:db8::1]:443" eller "2001:db8::1" → adressen */
function hopIp(h) {
  h = String(h || '').trim();
  const v6 = /^\[([0-9a-f:.]+)\](?::\d{1,5})?$/i.exec(h);
  if (v6) return norm(v6[1]);
  h = norm(h);
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(h);
  return v4 ? v4[1] : h;
}

// ---- Dockers vidarebefordran av portar (docker-proxy) ----
// Ansluter någon till en publicerad port via IPv6 (eller via värdens egen adress) kopplar docker-proxy vidare och
// containern ser värdens adress i bryggnätet (standardvägens gateway, t.ex. 172.17.0.1) – även för en klient på internet.
// En sådan förfrågan utan X-Forwarded-For kan alltså komma varifrån som helst. Den räknas fortfarande som hemma (annars
// slutar IPv6 i hemnätet fungera), men det första kontot kan inte skapas så, och säkerhetskontrollen varnar.
let gw;
export function dockerGateway(text) {
  if (text === undefined && gw !== undefined) return gw;
  let found = null;
  try {
    for (const line of String(text ?? fs.readFileSync('/proc/net/route', 'utf8')).split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f[1] !== '00000000' || !/^[0-9A-F]{8}$/i.test(f[2] || '') || f[2] === '00000000') continue;
      const n = parseInt(f[2], 16);
      found = [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24].join('.');
      break;
    }
  } catch {}
  if (text === undefined) gw = found;
  return found;
}
let portForwardAt = 0;
/** Förfrågan kom direkt från Dockers vidarebefordran (värdens adress i bryggnätet, ingen proxy-rubrik) */
export function viaPortForward(req) {
  if (viaRelay(req) || req.headers['x-forwarded-for']) return false;
  const g = dockerGateway();
  return !!g && peerIp(req) === g;
}
function notePortForward(req) { if (!portForwardAt || Date.now() - portForwardAt > 60e3) { if (viaPortForward(req)) portForwardAt = Date.now(); } }
/** När en förfrågan senast kom via Dockers vidarebefordran (ms, 0 = aldrig sedan start) */
export const lastPortForward = () => portForwardAt;
export const peerIp = (req) => norm(req.socket?.remoteAddress);
/**
 * Adressen som gissningsspärren (auth.js ipBlocked/noteFail) räknar på. Normalt klientens (clientIp), men en adress i
 * hemnätet eller VPN-nätet som bara står i X-Forwarded-For räknas på den direkta motparten: varje enhet i hemnätet
 * räknas som proxy, så den kunde annars skriva en ny påhittad hemadress i varje försök – och från hemnätet gäller
 * ingen kontospärr. En riktig proxy lägger till den verkliga (publika) adressen sist, så internet påverkas inte. Med
 * TRUSTED_PROXIES räknas hemadresser via proxyn för sig (t.ex. hemmet via domänen genom proxyn).
 */
export function rateIp(req) {
  const ip = clientIp(req), peer = peerIp(req);
  // Via reläet kommer adressen från reläets egen rubrik i tunneln (klienten når den aldrig)
  if (viaRelay(req)) return ip;
  // Med en uttrycklig proxylista (TRUSTED_PROXIES) kan bara proxyn ange adressen – då gäller den som vanligt
  if (String(process.env.TRUSTED_PROXIES || '').trim()) return ip;
  return ip !== peer && (isPrivate(ip) || inCidr(ip, '100.64.0.0/10')) ? peer : ip;
}
export const isLocalReq = (req) => !viaRelay(req) && isPrivate(clientIp(req));
export const isHttps = (req) => viaRelay(req) ? !!req.socket[RELAY].https : !!req.socket?.encrypted || (isProxy(norm(req.socket?.remoteAddress)) && String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim() === 'https');

/** IPv4-CIDR-matchning, t.ex. inCidr('100.70.1.2', '100.64.0.0/10'). IPv6 stöds för exakta adresser. */
export function inCidr(ip, cidr) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  const [net, bitsStr] = String(cidr).split('/');
  if (!net) return false;
  if (net.includes(':') || ip.includes(':')) return ip.toLowerCase() === net.toLowerCase();
  const toInt = (a) => { const p = a.split('.').map(Number); return p.length === 4 && p.every(x => x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null; };
  const a = toInt(ip), n = toInt(net);
  if (a === null || n === null) return false;
  const bits = bitsStr === undefined ? 32 : Math.max(0, Math.min(32, parseInt(bitsStr)));
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((n & mask) >>> 0);
}

// ---- filsökning för skannrar ----
/**
 * Går igenom en mapp utan att blockera händelseloopen. accept(namn) väljer filer, skip(namn) hoppar över mappar.
 * Returnerar { files, rootOk, failed } där failed är mappar som inte gick att läsa (t.ex. avmonterad NAS-delning).
 */
// Okända miljöer: symboliska länkar följs (rclone/debrid-upplägg, länkar mellan diskar) men en länkad mapp gås bara
// igenom om den inte redan ingår (en länk till en överliggande mapp ger annars en oändlig slinga), och djupet har ett tak.
// En trasig länk (målet borta, t.ex. en rclone-montering som släppt) räknas som "gick inte att läsa": raden behålls.
// Filnamn som inte är giltig UTF-8 (Node ersätter bytena med U+FFFD och kan sedan inte öppna filen) samlas i badNames.
export const MAX_SCAN_DEPTH = 40;
export async function listFiles(root, accept, skip = () => false, dirs = null) {
  const files = [], failed = [], badNames = [], errors = [];
  // Länkade mappar: följs bara om målet inte redan ingår (i biblioteket eller under ett mål som redan följts) – så
  // blir en länk till en överliggande mapp ingen slinga, och vanliga mappar behöver ingen extra stat
  const targets = [];
  let realRoot = null, rootOk = true, rootError = null, n = 0;
  const inside = (base, p) => p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep);
  const note = (p, e) => { failed.push(p); if (errors.length < 50) errors.push({ path: p, code: e?.code || 'fel', message: e?.message || String(e) }); };
  async function followDir(p) {
    const real = await fs.promises.realpath(p);
    realRoot ??= await fs.promises.realpath(root).catch(() => root);
    if (inside(realRoot, real) || targets.some(t => inside(t, real))) return false;
    targets.push(real);
    return true;
  }
  async function visit(dir, isRoot, depth) {
    if (depth > MAX_SCAN_DEPTH) { note(dir, { code: 'EDEPTH', message: `mer än ${MAX_SCAN_DEPTH} nivåer` }); return; }
    let d;
    try { d = await fs.promises.opendir(dir); }
    catch (e) { if (isRoot) { rootOk = false; rootError = e.code || e.message; } else note(dir, e); return; }
    const subdirs = [];
    try {
      for await (const e of d) {
        if (++n % 200 === 0) await new Promise(setImmediate);
        if (e.name.startsWith('.') || skip(e.name)) continue;
        const p = path.join(dir, e.name);
        if (e.name.includes('\uFFFD')) {
          // Ogiltig UTF-8 i namnet: sökvägen går inte att öppna (ett riktigt U+FFFD i namnet går det)
          try { await fs.promises.lstat(p); } catch { badNames.push(p); continue; }
        }
        let isDir = e.isDirectory(), isFile = e.isFile();
        if (e.isSymbolicLink()) {
          try {
            const st = await fs.promises.stat(p); isDir = st.isDirectory(); isFile = st.isFile();
            if (isDir && !await followDir(p)) continue; // redan med (eller en slinga)
          } catch (er) {
            // Trasig länk eller slinga av länkar (ELOOP): det som fanns där behålls (bara länkar som kan vara en mediafil eller mapp)
            if (accept(e.name) || !path.extname(e.name)) note(p, er);
            continue;
          }
        }
        if (isDir) subdirs.push(p);
        else if (isFile && accept(e.name)) files.push(p);
      }
    } catch (e) { if (isRoot) { rootOk = false; rootError = e.code || e.message; } else note(dir, e); return; }
    dirs?.add(dir); // mappar som lästes helt (lokal metadata rör bara titlar i sådana mappar)
    for (const s of subdirs) await visit(s, false, depth + 1);
  }
  await visit(root, true, 0);
  if (rootOk && !files.length) {
    // En tom rotmapp kan vara en avmonterad monteringspunkt – kontrollera att den går att läsa alls
    try { await fs.promises.access(root, fs.constants.R_OK); } catch (e) { rootOk = false; rootError = e.code || e.message; }
  }
  return { files, rootOk, rootError, failed, badNames, errors };
}
/** Begriplig orsak till att en mapp/fil inte gick att läsa (loggen och skanningens varningar) */
export function fsReason(code) {
  return ({ EACCES: 'behörighet saknas (kontrollera PUID/PGID och mappens ägare)', EPERM: 'behörighet saknas',
    ENOENT: 'finns inte längre (trasig länk eller borttagen under skanningen)', ELOOP: 'slinga av symboliska länkar',
    ENAMETOOLONG: 'sökvägen är för lång', EDEPTH: `fler än ${MAX_SCAN_DEPTH} mappnivåer`, EIO: 'läsfel på disken eller nätverksresursen', ESTALE: 'nätverksresursen (NFS) har tappats',
    EHOSTDOWN: 'nätverksresursen svarar inte', ETIMEDOUT: 'nätverksresursen svarar inte', ENOTCONN: 'nätverksresursen är inte ansluten' })[code] || code;
}

/** Skriv en fil atomiskt (temporär fil + rename): ett avbrott mitt i lämnar aldrig en halv fil som läses som giltig */
export function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}

/**
 * Får skannern ta bort försvunna filer ur databasen? Skydd mot att ett helt bibliotek töms när
 * t.ex. en NAS inte är monterad. missing = sökvägar som finns i databasen men inte hittades.
 * Returnerar null om det är OK, annars ett meddelande.
 */
export function deletionBlocked({ name, rootOk, files, known, missing, allowMass = false }) {
  if (!rootOk) return `${name}: biblioteksmappen går inte att läsa – inget tas bort (är disken/NAS:en monterad?)`;
  if (!missing) return null;
  if (files === 0 && known > 0) return `${name}: inga filer hittades men ${known} finns i biblioteket – inget tas bort (är disken/NAS:en monterad?)`;
  if (!allowMass && known >= 20 && missing > known * 0.5) return `${name}: ${missing} av ${known} filer saknas – inget tas bort för säkerhets skull (tillåt i inställningarna om det är avsiktligt)`;
  return null;
}
/** Ligger filen under någon av mapparna som inte gick att läsa? */
// (även filen själv: en trasig symbolisk länk till en fil)
export const underFailed = (file, failed) => failed.some(d => file === d || file.startsWith(d + path.sep));

/** Dagens datum (ÅÅÅÅ-MM-DD) i serverns lokala tid (TZ, som i Dockerfile) – inte UTC, som är gårdagen strax efter midnatt */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * at från en app eller webbens offline-läge: när en position sparades (Unix-sekunder). Gäller för framsteg i filmer,
 * ljudböcker, e-böcker och poddar: ett framsteg med at som inte är nyare än det som finns skrivs inte över (stale).
 * Ger hela sekunder, högst nu (en klocka som går före blir nu), eller null när at saknas eller är ogiltigt.
 */
export const syncAt = (at) => Number.isFinite(+at) && +at > 0 ? Math.min(Math.floor(+at), Math.floor(Date.now() / 1000)) : null;

// ---- filströmning med Range-stöd ----
/**
 * Range-rubriken för en fil med size byte: { start, end } (206), 'bad' (416 – början ligger efter filens slut) eller null
 * (hela filen, 200). En ogiltig range ("bytes=abc", "bytes=100-50" där slutet ligger före början, flera intervall)
 * ignoreras enligt RFC 9110 14.2 – den är inget fel. Används av streamFile, prestart.js och moovfirst.js.
 */
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '') || !(size > 0)) return null;
  let start, end = size - 1;
  if (m[1] === '') {
    if (+m[2] === 0) return 'bad'; // bytes=-0: inga byte alls
    start = Math.max(0, size - +m[2]);
  } else {
    start = +m[1];
    if (m[2] !== '') { if (+m[2] < start) return null; end = Math.min(+m[2], size - 1); }
  }
  return start >= size ? 'bad' : { start, end };
}
/**
 * Skickar en fil (ev. del av den enligt Range). pipeline stänger filen även om klienten avbryter,
 * och läsfel kraschar inte servern. Tomma filer ger 200 med tom kropp. through: funktion som ger en Transform som
 * datan går genom (takten för /direct) – anropas bara när data faktiskt skickas.
 */
export function streamFile(req, res, file, size, headers = {}, { ranges = true, through = null } = {}) {
  // Filer från biblioteket och inspelningar är privata: aldrig i en delad cache (proxy, CDN) om anroparen inte valt annat
  if (!Object.keys(headers).some(k => k.toLowerCase() === 'cache-control')) headers = { ...headers, 'Cache-Control': 'private' };
  let start = 0, end = size - 1, code = 200;
  const r = ranges ? parseRange(req.headers.range, size) : null;
  if (r === 'bad') return send(res, 416, '', { 'Content-Range': `bytes */${size}` });
  if (r) { ({ start, end } = r); code = 206; }
  const h = { ...headers, 'Content-Length': size > 0 ? end - start + 1 : 0 };
  if (ranges) h['Accept-Ranges'] = 'bytes';
  if (code === 206) h['Content-Range'] = `bytes ${start}-${end}/${size}`;
  res.writeHead(code, h);
  if (req.method === 'HEAD' || size <= 0) return res.end();
  if (through) pipeline(fs.createReadStream(file, { start, end }), through({ start, end }), res, () => {}); // through får byteintervallet (server/pace.js)
  else pipeline(fs.createReadStream(file, { start, end }), res, () => {});
}

// ---- underprocesser som dör med servern ----
// En omkodning (ffmpeg) fortsatte förut till filmens slut när servern dog hårt (SIGKILL, krasch i node): den fick
// förälder 1 och kodade vidare utan att någon hämtade segmenten (bot-fel 59). På Linux startas ffmpeg därför via
// setpriv --pdeathsig KILL (util-linux, finns i Docker-imagen): kärnan dödar processen när servern försvinner. setpriv
// byter ut sig själv mot programmet (samma pid), så stopp, paus och prioritet fungerar som förut. Provas en gång vid
// start (probeParentDeath); saknas setpriv, eller programmet, startas det som förut (ENOENT syns då som vanligt).
// PDEATHSIG=0 stänger av.
let pdeath = null; // null = inte provat än
export function probeParentDeath(cmd = 'ffmpeg', args = ['-version']) {
  if (pdeath !== null) return Promise.resolve(pdeath);
  if (process.platform !== 'linux' || process.env.PDEATHSIG === '0') { pdeath = false; return Promise.resolve(false); }
  return new Promise((ok) => execFileProc('setpriv', ['--pdeathsig', 'KILL', '--', cmd, ...args], { timeout: 15000 }, (e) => { pdeath = !e; ok(pdeath); }));
}
/** [kommando, argument] för spawn: via setpriv --pdeathsig KILL när det fungerar här, annars som det är */
export const boundToParent = (cmd, args) => pdeath ? ['setpriv', ['--pdeathsig', 'KILL', '--', cmd, ...args]] : [cmd, args];

// Bakgrundsjobb (förhandsbilder, intro-detektering, platshållarfärger …) körs med lägsta prioritet – processor (nice 19)
// och disk (ionice "idle", om verktyget finns) – så att strömning och omkodning alltid går före.
let ioniceOk = null;
// io: false för korta processer (ffprobe av huvudet) – ionice är en egen process, och varje spawn kostar
// händelseslingan några millisekunder
export function lowPriority(child, { io = true } = {}) {
  const pid = child?.pid;
  if (!pid) return child;
  try { os.setPriority(pid, 19); } catch {}
  if (!io) return child;
  if (ioniceOk == null) ioniceOk = String(process.env.PATH || '').split(path.delimiter).some(d => { try { return fs.statSync(path.join(d, 'ionice')).isFile(); } catch { return false; } });
  if (ioniceOk) { try { spawnProc('ionice', ['-c', '3', '-p', String(pid)], { stdio: 'ignore' }).on('error', () => {}); } catch {} }
  return child;
}
