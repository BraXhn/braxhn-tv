import { randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual, createHash, createHmac } from 'node:crypto';
import { get, all, run, softRun, now, getSetting } from './db.js';
import { cookies, clean } from './util.js';

// ---------------- lösenord ----------------
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
// Lösenordshashning körs utanför händelseloopen och högst 2 samtidigt – så att en
// inloggningsstorm inte upptar libuv-trådarna som även all fil-I/O (strömmar, bilder) använder.
// Kön är begränsad: en flod av inloggningar får 429 i stället för att köas i minuter.
const MAX_SCRYPT = 2, MAX_WAITING = 50;
let active = 0; const waiting = [];
// När en hashning blir klar lämnas platsen direkt över till nästa i kön (active ändras inte),
// så att ingen ny förfrågan hinner emellan och fler körs samtidigt.
async function slot(fn) {
  if (active >= MAX_SCRYPT) {
    if (waiting.length >= MAX_WAITING) throw Object.assign(new Error('Servern är upptagen – försök igen om en stund'), { status: 429 });
    await new Promise(r => waiting.push(r));
  } else active++;
  try { return await fn(); }
  finally { const next = waiting.shift(); if (next) next(); else active--; }
}
export const scryptActive = () => active;
const scryptAsync = (pw, salt, opts) => slot(() => new Promise((ok, no) => scrypt(pw, salt, 64, opts, (e, k) => e ? no(e) : ok(k))));

export async function hashPw(pw) {
  const salt = randomBytes(16);
  return 's2:' + salt.toString('hex') + ':' + (await scryptAsync(String(pw), salt, SCRYPT)).toString('hex');
}
export async function checkPw(pw, stored) {
  let opts = {}, parts = String(stored || '').split(':');
  if (parts[0] === 's2') { opts = SCRYPT; parts = parts.slice(1); }
  const [s, h] = parts;
  if (!s || !h) return false;
  const a = await scryptAsync(String(pw).slice(0, 1024), Buffer.from(s, 'hex'), opts), b = Buffer.from(h, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
// Körs när användaren inte finns, så att svarstiden inte avslöjar vilka konton som finns
const DUMMY = 's2:' + randomBytes(16).toString('hex') + ':' + scryptSync('x', randomBytes(16), 64, SCRYPT).toString('hex');
export const dummyCheck = async (pw) => { await checkPw(pw, DUMMY); return false; };

const COMMON = new Set(['password', 'password1', 'lösenord', 'losenord', '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyui',
  'sommar2024', 'sommar2025', 'sommar2026', 'vinter2025', 'hejsan123', 'abcd1234', 'admin123', 'administrator', 'welcome1', 'iloveyou',
  'letmein1', 'passw0rd', 'braxhntv', 'braxhn123', 'plex1234', 'jellyfin', '11111111', '00000000', 'asdfghjk', 'zxcvbnm1']);
/** Returnerar ett felmeddelande om lösenordet är för svagt, annars null. */
export function weakPassword(pw, name = '') {
  pw = String(pw || '');
  if (pw.length < 10) return 'Lösenordet måste ha minst 10 tecken';
  if (pw.length > 256) return 'Lösenordet är för långt';
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw)) return 'Lösenordet är för vanligt';
  if (name && low.includes(String(name).toLowerCase())) return 'Lösenordet får inte innehålla användarnamnet';
  const classes = [/[a-zåäö]/, /[A-ZÅÄÖ]/, /\d/, /[^\wåäöÅÄÖ]/].filter(r => r.test(pw)).length;
  if (pw.length < 14 && classes < 3) return 'Använd minst 3 av: små bokstäver, stora bokstäver, siffror, specialtecken – eller minst 14 tecken';
  return null;
}

// ---------------- sessioner och token ----------------
// Token lagras som SHA-256 i databasen – ett läckt databasutdrag går inte att logga in med.
// kind: web (cookie), app (Bearer, TV/mobil/bil), media (kortlivad, en titel, för strömmar/cast), img (bilder i appar)
const TTL = { web: 30 * 86400, app: 365 * 86400, media: 24 * 3600, img: 7 * 86400 };
/** Högsta antal bildtoken per användare */
export const IMG_MAX = 50;
/** Högsta antal medietoken per användare och slag (ljud och bild för sig, AUDIO_SQL), en per uppspelningsanrop, gäller
 *  24 h. Rymmer ett stort album offline (en token per spår) och flera flikar, appar och Chromecast samtidigt – bara de
 *  äldsta försvinner. */
export const MEDIA_MAX = 300;
const CAP = { img: IMG_MAX, media: MEDIA_MAX };
// Ljudets medietoken (musikspår −id, ljudböcker 2e9+, poddar 3e9+ – scope-intervallen i docs/arkitektur.md) har ett eget
// tak: apparna tar en ny token för varje låt, och 300 låtar samma dygn knuffade annars ut en films token på en annan enhet
// (strömmen svarade 401 mitt i filmen). Token kan inte återanvändas (bara hashen sparas), och ett tak per inloggning
// skulle låta varje inloggning fylla sitt eget – så taket gäller per användare som förut, men för ljud och bild för sig.
const AUDIO_SQL = '(COALESCE(scope_item, 0) < 0 OR (scope_item >= 2000000000 AND scope_item < 4000000000))';
const isAudio = (item) => item != null && (item < 0 || (item >= 2e9 && item < 4e9));
const SHORT = 12 * 3600; // webbinloggning utan "Håll mig inloggad": utgår efter 12 h utan aktivitet
const ttlOf = (kind, remember) => kind === 'web' && !remember ? SHORT : TTL[kind];
export const sha = (t) => createHash('sha256').update(String(t)).digest('hex');

/** Inloggningen (rowid för web-/appsessionen) som förfrågan hör till: den egna för web/app, för media- och bildtoken
 *  den som begärde dem (äldre token utan koppling: sin egen). null utan inloggning. */
export const rootOf = (u) => !u || u.sid == null ? null : u.kind === 'web' || u.kind === 'app' ? u.sid : (u.parent ?? u.sid);

let lastCleanup = 0;
/** from: inloggningen som begär en media- eller bildtoken (c.user) – token försvinner när den gör det (endSessions) */
export function createSession(userId, kind = 'web', { item = null, ua = null, ip = null, remember = true, from = null } = {}) {
  const token = randomBytes(32).toString('hex');
  const parent = CAP[kind] && from?.id === userId ? rootOf(from) : null;
  run(`INSERT INTO sessions(token,user_id,created,kind,expires,scope_item,ua,ip,last_seen,remember,parent) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    sha(token), userId, now(), kind, now() + ttlOf(kind, remember), item, ua ? String(ua).slice(0, 200) : null, ip, now(), remember ? 1 : 0, parent);
  // Bild- och medietoken kan inte återanvändas (bara hashen sparas): de äldsta utöver taket tas bort.
  // Bild: apparna förnyar en gång per dygn och token gäller 7 dygn, så taket räcker gott för hushållets alla enheter.
  // Media: en ny token per uppspelningsanrop – utan tak kunde en app i en slinga fylla tabellen under ett dygn. Ljud och
  // bild räknas för sig (AUDIO_SQL), så att musiken inte tar bort filmens token – högst två tak per användare.
  const same = kind === 'media' ? ` AND ${isAudio(item) ? '' : 'NOT '}${AUDIO_SQL}` : '';
  if (CAP[kind]) run(`DELETE FROM sessions WHERE user_id=?1 AND kind=?2${same} AND rowid NOT IN
    (SELECT rowid FROM sessions WHERE user_id=?1 AND kind=?2${same} ORDER BY created DESC, rowid DESC LIMIT ?3)`, userId, kind, CAP[kind]);
  // Rensa utgångna sessioner högst en gång per minut (inte vid varje ny session)
  if (now() - lastCleanup >= 60) { lastCleanup = now(); run('DELETE FROM sessions WHERE expires < ?', now()); }
  return token;
}
// Över HTTPS används __Host--prefixet (kan inte sättas av andra underdomäner)
export const COOKIE = (secure) => secure ? '__Host-kt' : 'kt';
// remember = false: kaka utan Max-Age – webbläsaren glömmer den när den stängs
export const cookieHeader = (token, secure = false, remember = true) =>
  `${COOKIE(secure)}=${token}; Path=/; HttpOnly; SameSite=Lax${remember ? `; Max-Age=${TTL.web}` : ''}${secure ? '; Secure' : ''}`;
export const clearCookies = () => ['kt=; Path=/; Max-Age=0', '__Host-kt=; Path=/; Max-Age=0; Secure'];

/** Hämta token. Token i URL (?t=) accepteras bara för media/bild-rutter och bara för kortlivade token. */
export function tokenFromReq(req, query, allowQuery) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return { token: h.slice(7).trim(), via: 'header' };
  const jar = cookies(req), c = jar['__Host-kt'] || jar.kt;
  if (c) return { token: c, via: 'cookie' };
  if (allowQuery && query?.get('t')) return { token: query.get('t'), via: 'query' };
  return null;
}

export function userFromReq(req, query, allowQuery = false) {
  const t = tokenFromReq(req, query, allowQuery);
  if (!t || !/^[a-f0-9]{64}$/.test(t.token)) return null;
  const h = sha(t.token);
  const u = get(`SELECT u.id,u.name,u.is_admin,u.remote_allowed,u.totp_enabled,u.parent_id,u.max_age,u.lang,s.kind,s.scope_item,s.last_seen,s.remember,s.rowid AS sid,s.parent
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires > ?`, h, now());
  if (!u) return null;
  if (t.via === 'query' && !['media', 'img'].includes(u.kind)) return null;
  if (t.via !== 'query' && ['media', 'img'].includes(u.kind) && t.via === 'cookie') return null;
  // Glidande giltighetstid för web/app (uppdateras högst var 10:e minut)
  if (now() - (u.last_seen || 0) > 600) {
    if (u.kind === 'web' || u.kind === 'app') {
      // softRun: full disk får inte logga ut någon eller stoppa läsningar (förnyelsen görs vid nästa anrop)
      const renewed = softRun('UPDATE sessions SET last_seen=?, expires=? WHERE token=?', now(), now() + ttlOf(u.kind, u.remember), h);
      // "Håll mig inloggad": förnya även kakan, så att 30 dagar räknas från senaste besöket (inte från inloggningen)
      if (renewed && t.via === 'cookie' && u.kind === 'web' && u.remember) u.renewCookie = true;
    }
    else softRun('UPDATE sessions SET last_seen=? WHERE token=?', now(), h);
  }
  u.token = t.token; u.tokenHash = h; u.via = t.via;
  return u;
}

// ---------------- återkallade inloggningar ----------------
// Allt som avslutar en inloggning (borttagen enhet, utloggning, profilbyte, nytt lösenord, tvåstegsverifiering på,
// administratörens "logga ut överallt", borttaget konto) går genom endSessions: inloggningen och de media- och
// bildtoken den begärt tas bort, och förfrågningar som fortfarande pågår med dem (strömmar, SSE) stängs direkt.
// Utan det kunde en återkallad enhet strömma vidare i upp till 24 timmar med sina mediatoken, och en ström som redan
// var igång fortsatte tills filen var slut. Andra enheter för samma konto påverkas inte.
const live = new Set(); // pågående förfrågningar med inloggning: { res, req, uid, root, item }
/** Förfrågans inloggning (rootOf) på req – omkodningen (stream.js) minns vilka inloggningar som hämtar från den */
export const AUTH_ROOT = Symbol('inloggning');
const endHooks = [];
/** Förfrågan pågår med inloggningen root (router.js). item = titeln en ström under /api/stream/:id gäller. */
export function trackLive(e) {
  live.add(e);
  e.res.once('close', () => live.delete(e));
}
/** Stänger pågående förfrågningar som pred(e) väljer. Returnerar antalet. */
export function dropLive(pred) {
  let n = 0;
  for (const e of [...live]) {
    if (!pred(e)) continue;
    live.delete(e); n++;
    try { e.res.destroy(); } catch {}
  }
  return n;
}
export const liveCount = () => live.size;
/** fn(gone): körs när inloggningar tagits bort – gone = Set med deras rowid (även media- och bildtoken) */
export const onSessionsEnded = (fn) => { endHooks.push(fn); };
// Det som kör i bakgrunden för en ström (omkodningen i stream.js, live-TV:ns och IPTV:ns ffmpeg) minns vilka
// inloggningar som hämtat från den, så att den kan stoppas direkt när ingen av dem finns kvar (onSessionsEnded)
const ROOTS_MAX = 16;
/** Förfrågans inloggning (req[AUTH_ROOT]) hämtar från holder (lagras i holder.roots, högst ROOTS_MAX) */
export function noteRoot(holder, req) {
  const r = req?.[AUTH_ROOT];
  if (r == null || !holder) return;
  if (!holder.roots) holder.roots = new Set();
  if (holder.roots.has(r)) return;
  if (holder.roots.size < ROOTS_MAX) holder.roots.add(r); else holder.rootsFull = true; // fler än så: stoppas aldrig av regeln
}
/** Har alla inloggningar som hämtat från holder tagits bort? (false om ingen inloggning hämtat, eller fler än taket) */
export const rootsGone = (holder, gone) => !!holder?.roots?.size && !holder.rootsFull && [...holder.roots].every(r => gone.has(r));
/**
 * Tar bort inloggningarna som where väljer (SQL mot sessions, med args) och de media- och bildtoken de begärt, stänger
 * deras pågående förfrågningar och meddelar onSessionsEnded (omkodningar, engångskoder). except = svaret på förfrågan
 * som gör det (utloggningen och profilbytet ska få sitt svar). Returnerar antalet borttagna rader.
 */
export function endSessions(where, args = [], { except = null } = {}) {
  const ids = all(`SELECT rowid AS id FROM sessions WHERE ${where}`, ...args).map(r => r.id);
  if (!ids.length) return 0;
  const J = JSON.stringify(ids);
  const kids = all('SELECT rowid AS id FROM sessions WHERE parent IN (SELECT value FROM json_each(?))', J).map(r => r.id);
  run('DELETE FROM sessions WHERE rowid IN (SELECT value FROM json_each(?1)) OR parent IN (SELECT value FROM json_each(?1))', J);
  const gone = new Set([...ids, ...kids]);
  dropLive(e => gone.has(e.root) && e.res !== except);
  for (const h of endHooks) { try { h(gone); } catch (e) { console.error(e); } }
  return gone.size;
}

// ---------------- kalenderprenumeration (iCal) ----------------
// En personlig token per användare som bara gäller /api/calendar.ics (routealternativet calendar i http/router.js).
// Den lagras hashad i en egen tabell – inte i sessions – så userFromReq hittar den aldrig: den kan inte användas
// som inloggning mot något annat API, varken i adressen, som kaka eller som Bearer-token.
export function createCalendarToken(uid) {
  const token = randomBytes(32).toString('hex');
  run(`INSERT INTO calendar_tokens(user_id,token,created,last_used) VALUES(?,?,?,NULL)
    ON CONFLICT(user_id) DO UPDATE SET token=excluded.token, created=excluded.created, last_used=NULL`, uid, sha(token), now());
  return token;
}
export const revokeCalendarToken = (uid) => run('DELETE FROM calendar_tokens WHERE user_id=?', uid).changes > 0;
export const calendarTokenInfo = (uid) => get('SELECT created, last_used FROM calendar_tokens WHERE user_id=?', uid) || null;
/** Användaren bakom kalendertoken i ?t= (null om den saknas, är fel eller har återkallats). Aldrig administratör. */
export function calendarUser(query) {
  const t = query?.get('t');
  if (!t || !/^[a-f0-9]{64}$/.test(t)) return null;
  const h = sha(t);
  const u = get(`SELECT u.id,u.name,u.remote_allowed,u.totp_enabled,u.parent_id,u.max_age,k.last_used
    FROM calendar_tokens k JOIN users u ON u.id=k.user_id WHERE k.token=?`, h);
  if (!u) return null;
  if (now() - (u.last_used || 0) > 3600) run('UPDATE calendar_tokens SET last_used=? WHERE token=?', now(), h);
  return { ...u, is_admin: 0, kind: 'calendar', via: 'query', tokenHash: h };
}

export function listSessions(userId, currentHash) {
  return all(`SELECT rowid AS id, kind, ua, ip, created, last_seen, expires, token FROM sessions
    WHERE user_id=? AND kind IN ('web','app') AND expires > ? ORDER BY last_seen DESC`, userId, now())
    .map(({ token, ...s }) => ({ ...s, current: token === currentHash }));
}

// ---------------- skydd mot gissning ----------------
const ipFails = new Map();   // ip -> [tider]
const userFails = new Map(); // namn -> { n, until }
const WINDOW = 600e3;
// IPv6: räkna per /64 (en angripare har normalt ett helt /64-nät)
// Komprimerade adresser (2001:db8::1) expanderas först, annars får varje värd en egen nyckel
export function ipKey(ip) {
  ip = String(ip).toLowerCase();
  if (!ip.includes(':')) return ip;
  if (ip.startsWith('::ffff:') && ip.includes('.')) return ip.slice(7);
  const [a, b = ''] = ip.split('%')[0].split('::');
  const head = a ? a.split(':') : [], tail = ip.includes('::') && b ? b.split(':') : [];
  const groups = ip.includes('::') ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}
export function ipBlocked(ip) {
  ip = ipKey(ip);
  const f = (ipFails.get(ip) || []).filter(t => Date.now() - t < WINDOW);
  ipFails.set(ip, f);
  return f.length >= 10;
}
// Nyckeln är kortad: namn i inloggningar är högst 64 tecken, och ett längre namn ska inte ge en lång nyckel i minnet
const userKey = (name) => String(name).toLowerCase().slice(0, 64);
export function userLocked(name) {
  const u = userFails.get(userKey(name));
  return !!(u && u.until > Date.now());
}
export function noteFail(ip, name) {
  ip = ipKey(ip);
  ipFails.set(ip, [...(ipFails.get(ip) || []), Date.now()]);
  if (name) {
    const k = userKey(name);
    // Tak för antalet nycklar: det äldsta som inte är spärrat får ge plats (en spärr försvinner aldrig av att kartan fylls)
    if (!userFails.has(k) && userFails.size >= 50000) {
      for (const [x, v] of userFails) if (v.until < Date.now()) { userFails.delete(x); break; }
    }
    const u = userFails.get(k) || { n: 0, until: 0, last: 0 };
    // Räkningen börjar om efter en timme UTAN SPÄRR och utan fel (räknat från spärrens slut) – annars nollställdes den
    // när en spärr över en timme gick ut, och spärren växte aldrig över 80 minuter
    if (Date.now() - Math.max(u.last, u.until) > 3600e3) u.n = 0;
    u.n++; u.last = Date.now();
    // 5 fel → 5 min spärr, därefter dubbleras spärren (max 24 h)
    if (u.n >= 5) u.until = Date.now() + Math.min(24 * 3600e3, 5 * 60e3 * 2 ** (u.n - 5));
    userFails.set(k, u);
    return u.until > Date.now();
  }
  return false;
}
export function clearFails(name) { userFails.delete(userKey(name)); }
/** För tester: spärrens tillstånd för ett namn */
export const failState = (name) => ({ ...(userFails.get(userKey(name)) || { n: 0, until: 0, last: 0 }) });
setInterval(() => {
  for (const [k, v] of ipFails) if (!v.some(t => Date.now() - t < WINDOW)) ipFails.delete(k);
  for (const [k, v] of userFails) if (Date.now() - Math.max(v.last, v.until) > 3600e3) userFails.delete(k);
}, 600e3).unref();

// ---------------- tvåstegsverifiering (TOTP, RFC 6238) ----------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
export function unbase32(s) {
  let bits = 0, val = 0; const out = [];
  for (const c of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    val = (val << 5) | B32.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export function hotp(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
export const newTotpSecret = () => base32(randomBytes(20));
export function totpUri(secret, name) {
  const label = encodeURIComponent(`BraXhn TV:${name}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('BraXhn TV')}&algorithm=SHA1&digits=6&period=30`;
}
/** Kontrollerar kod (±30 s) och förhindrar återanvändning. Returnerar använd tidsstegning eller -1. */
export function verifyTotp(secret, code, lastStep = 0) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return -1;
  const step = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) {
    const s = step + d;
    if (s <= lastStep) continue;
    const exp = hotp(secret, s);
    if (timingSafeEqual(Buffer.from(exp), Buffer.from(code))) return s;
  }
  return -1;
}
export function newRecoveryCodes() {
  const codes = Array.from({ length: 10 }, () => randomBytes(5).toString('hex').replace(/(.{5})/, '$1-'));
  return { codes, hashes: codes.map(c => sha(c.replace(/-/g, ''))) };
}
/** Förbrukar en reservkod om den stämmer. */
export function useRecoveryCode(user, code) {
  if (!user?.recovery) return false;
  const c = String(code || '').toLowerCase().replace(/[^a-f0-9]/g, '');
  if (c.length !== 10) return false;
  let list; try { list = JSON.parse(user.recovery || '[]'); } catch { list = []; }
  const h = sha(c), i = list.indexOf(h);
  if (i < 0) return false;
  list.splice(i, 1);
  run('UPDATE users SET recovery=? WHERE id=?', JSON.stringify(list), user.id);
  return true;
}

// ---------------- revisionslogg ----------------
export const auditHooks = [];
export function audit(event, { user = null, ip = null, detail = null } = {}) {
  for (const h of auditHooks) { try { h(event, { user, ip, detail }); } catch {} }
  run('INSERT INTO audit(ts,user_id,user_name,ip,event,detail) VALUES(?,?,?,?,?,?)',
    now(), user?.id ?? null, user?.name != null ? clean(user.name, 64) : null, ip ? clean(ip, 64) : null, event, detail ? clean(detail, 300) : null);
  // Rad i loggen som t.ex. CrowdSec/fail2ban kan läsa (kontrolltecken borttagna, användarnamn inom citattecken)
  if (/fail|locked|denied/.test(event)) console.warn(`[auth] ${event} ip=${clean(ip || '-', 64).replace(/\s/g, '')} user="${clean(user?.name || '-', 64).replace(/"/g, "'")}"${detail ? ' ' + clean(detail, 120) : ''}`);
}
setInterval(() => run('DELETE FROM audit WHERE id <= (SELECT MAX(id) - 5000 FROM audit)'), 3600e3).unref();

export const require2faRemote = () => getSetting('require_2fa_remote', '0') === '1';

// ---------------- snabbinloggning med kod (TV-enheter) ----------------
// Flödet: enheten skapar en begäran (hemlig nyckel + sexsiffrig kod), en inloggad användare anger koden och
// godkänner, enheten pollar med nyckeln och får sin token/kaka exakt en gång. Begärandena ligger bara i minnet:
// de gäller 5 minuter och behöver inte överleva en omstart. Ingen token skapas förrän enheten hämtar den.
// Nyckeln lagras som SHA-256 (som sessionerna).
export const QC_TTL = 300;
const qcBySecret = new Map(); // sha(nyckel) → begäran
const qcByCode = new Map();   // kod → väntande begäran
export const quickConnectOn = () => getSetting('quick_connect', '1') === '1';
const qcDrop = (r) => { qcBySecret.delete(r.key); if (qcByCode.get(r.code) === r) qcByCode.delete(r.code); };
const qcLive = (r) => { if (r && r.expires <= now()) { qcDrop(r); return null; } return r || null; };
const qcSweep = () => { for (const r of [...qcBySecret.values()]) qcLive(r); };
/** Ny begäran. Returnerar { secret, code, expires } eller null om för många väntar. */
export function qcCreate({ ip, trusted, name, device, app, remember }) {
  qcSweep();
  if (qcBySecret.size >= 1000) return null;
  let code;
  do code = String(randomInt(0, 1e6)).padStart(6, '0'); while (qcByCode.has(code));
  const secret = randomBytes(32).toString('hex');
  const r = { key: sha(secret), code, ip, trusted: !!trusted, name: clean(name, 60).trim() || null, device: clean(device, 30).trim() || null,
    app: !!app, remember: remember !== false, created: now(), expires: now() + QC_TTL, userId: null, approvedBy: null };
  qcBySecret.set(r.key, r); qcByCode.set(code, r);
  return { secret, code, expires: r.expires };
}
/** Begäran för enhetens hemliga nyckel (null om okänd eller utgången). */
export const qcFind = (secret) => /^[a-f0-9]{64}$/.test(String(secret)) ? qcLive(qcBySecret.get(sha(secret))) : null;
/** Väntande begäran för en kod (null om okänd, utgången eller redan godkänd). */
export function qcFindCode(code) {
  const r = qcLive(qcByCode.get(String(code || '').replace(/\D/g, '')));
  return r && !r.userId ? r : null;
}
/** Godkänn för en användare (profil). Koden kan inte användas igen. */
export function qcApprove(r, userId, approvedBy, sid = null) { r.userId = userId; r.approvedBy = approvedBy; r.sid = sid; qcByCode.delete(r.code); }
// Ett godkännande som inte hämtats än följer inloggningen som gav det: loggas den ut (nytt lösenord, "logga ut
// överallt", spärrad) får enheten ingen inloggning
onSessionsEnded((gone) => { for (const r of [...qcBySecret.values()]) if (r.sid != null && gone.has(r.sid)) qcDrop(r); });
/** Tar bort begäran (token utlämnad eller enheten nekad) – synkront, så att två pollningar aldrig båda får en token. */
export const qcRemove = (r) => qcDrop(r);
setInterval(qcSweep, 60e3).unref();
