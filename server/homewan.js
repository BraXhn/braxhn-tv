// Hemmets publika adress (WAN) – BARA för uppspelningens kvalitet.
//
// Hemma men via den publika adressen (webben/PWA via domänen, Cloudflare-tunnel, BraXhn Relay) kommer förfrågan från
// hemmets publika adress. Den räknas som "utanför hemmet" av isTrusted/isLocalReq, så filmer omkodades i onödan.
// Servern lär sig därför hemmets publika adress från ett bevisat hemma-prov (server/localaddr.js, routes/local.js):
//   1. En inloggad klient hämtar GET /api/local via den publika adressen. Servern kommer ihåg klientens adress
//      (clientIp, även via reläet) tillsammans med provet n (gäller i localaddr.TTL sekunder).
//   2. Samma klient frågar hemadressen /api/local/ping?n=… . Svarar servern där (isLocalReq: förfrågan kommer från
//      hemnätet) är den publika adressen bevisat hemmets – en enhet på hemnätet hade just den publika adressen.
//   Webbens byte till hemadressen (handoff → redeem på hemnätet) bevisar samma sak.
// Adresserna sparas (inställningen home_wan, med tid), högst MAX st, och gäller DAYS dagar sedan senaste bevis.
// IPv6 sparas som /64-nät: enheterna i ett hem har var sin adress (och byter dem) men delar nätets första 64 bitar.
//
// SÄKERHET – atHomeForQuality() används BARA för kvalitetsvalet (routes/playback.js, strömmarnas kvalitetstak i
// http/context.js och status.remote som webben väljer musikens kvalitet och bandbreddsmätning efter). ALDRIG för
// behörigheter, inloggning, gissningsspärrar, administration eller fjärråtkomst – där gäller isTrusted/isLocalReq som
// förut. Delar någon hemmets publika adress (CGNAT, gästnät) får den bara högre kvalitet, aldrig någon åtkomst.
// Se docs/sakerhet.md.
import net from 'node:net';
import { getSetting, setSetting } from './db.js';
import { clientIp, isPrivate, inCidr, isLocalReq, UNKNOWN_IP } from './util.js';
import { isTrusted } from './http/router.js';

export const MAX = 4;                       // högst så många publika adresser (äldsta bevis faller bort)
export const DAYS = 14;                     // gäller så många dagar sedan senaste bevis
const PENDING_MAX = 2000;                   // prov som väntar på pingen (i minnet)
const nowS = () => Math.floor(Date.now() / 1000);

/** En publik adress som nyckel: IPv4 som den är, IPv6 som /64-nät ("2001:db8:1:2::/64"); annars null */
export function wanKey(ip) {
  ip = String(ip || '').trim().replace(/^::ffff:/i, '');
  const v = net.isIP(ip);
  if (!v || ip === UNKNOWN_IP || isPrivate(ip) || inCidr(ip, '100.64.0.0/10') || /^(0|127|169\.254|22[4-9]|2[3-5]\d)\./.test(ip)) return null;
  if (v === 4) return ip;
  const x = expand6(ip);
  if (!x || /^(0000|fe[89ab]|ff)/i.test(x[0])) return null; // ::, länklokal, multicast
  return x.slice(0, 4).map(h => h.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
/** IPv6 → åtta grupper om fyra hexsiffror, eller null */
function expand6(ip) {
  if (/\./.test(ip)) return null;
  const [a, b, ...rest] = ip.split('::');
  if (rest.length) return null;
  const head = a ? a.split(':') : [], tail = b !== undefined ? (b ? b.split(':') : []) : [];
  const fill = b !== undefined ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (b === undefined && head.length !== 8)) return null;
  const all = [...head, ...Array(fill).fill('0'), ...tail];
  return all.every(h => /^[0-9a-f]{1,4}$/i.test(h)) ? all.map(h => h.toLowerCase().padStart(4, '0')) : null;
}

// ---------- sparade adresser ----------
let cache = null; // [{ ip, at }] (at = sekunder)
function list() {
  if (cache) return cache;
  let v = [];
  try { v = JSON.parse(getSetting('home_wan', '[]')); } catch {}
  cache = (Array.isArray(v) ? v : []).filter(e => e && typeof e.ip === 'string' && wanKey(e.ip.replace(/\/64$/, '')) === e.ip && Number.isFinite(+e.at))
    .map(e => ({ ip: e.ip, at: +e.at })).slice(0, MAX);
  return cache;
}
const fresh = (e, t = nowS()) => t - e.at <= DAYS * 86400;
function save(v) { cache = v; try { setSetting('home_wan', JSON.stringify(v)); } catch {} }

/** Adresserna som räknas som hemma för kvaliteten just nu: [{ ip, at }] (nyast först) */
export const homeAddrs = () => list().filter(e => fresh(e)).sort((a, b) => b.at - a.at);
/** Är adressen (klientens publika) en bevisad hemadress? */
export function isHomeWan(ip) {
  const k = wanKey(ip);
  return !!k && list().some(e => e.ip === k && fresh(e));
}
/** Spara (eller förnya) en bevisad hemadress. Returnerar nyckeln, eller null för en adress som inte räknas. */
export function prove(ip) {
  const k = wanKey(ip);
  if (!k) return null;
  const t = nowS();
  const v = [{ ip: k, at: t }, ...list().filter(e => e.ip !== k && fresh(e, t))].sort((a, b) => b.at - a.at).slice(0, MAX);
  const old = list().find(e => e.ip === k);
  if (!old) console.log(`[hemma] ${k} är bevisat hemmets publika adress – full kvalitet därifrån`);
  save(v);
  return k;
}
/** Glöm alla (administratören) */
export function forget() { save([]); pending.clear(); }

// ---------- prov som väntar ----------
const pending = new Map(); // n → { ip, exp }
function sweep(t = nowS()) { for (const [k, v] of pending) if (v.exp < t) pending.delete(k); }
/** GET /api/local via den publika adressen: kom ihåg klientens adress för provet n (exp = provets utgång, sekunder) */
export function notePending(n, ip, exp) {
  if (!wanKey(ip) || typeof n !== 'string') return;
  sweep();
  if (pending.size >= PENDING_MAX) pending.delete(pending.keys().next().value);
  pending.set(n, { ip, exp });
}
/** Pingen på hemnätet svarade på provet n: den publika adressen som hämtade provet är hemmets */
export function confirm(n) {
  const p = pending.get(String(n || ''));
  if (!p) return null;
  pending.delete(String(n));
  return p.exp >= nowS() ? prove(p.ip) : null;
}

/**
 * Hemma när det gäller uppspelningens kvalitet: betrott nät (hemnätet, VPN-nätet om det är påslaget, egna betrodda nät –
 * samma regel som isTrusted) eller en bevisad publik hemadress (även via reläet). BARA för kvalitetsval – se överst.
 */
export function atHomeForQuality(req) {
  if (isLocalReq(req) || isTrusted(req)) return true;
  return isHomeWan(clientIp(req));
}
/** Bara för testerna */
export function _reset({ keep = false } = {}) { cache = null; pending.clear(); if (!keep) save([]); }
