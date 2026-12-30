// Övriga strömmar i "Spelas nu": allt som spelas utan en uppspelningssession i activity.js – live-TV (en ffmpeg per kanal
// delas av alla som tittar, så kanalens session säger inte vem), inspelningar (färdiga och medan de spelas in), IPTV
// (catch-up, filmer och avsnitt), musik från alla klienter (webbspelaren, apparna, Subsonic-appar, CarPlay, Chromecast och
// AirPlay hämtar samma ström), musikvideor, ögonblick (även via delad länk) och DLNA (smart-TV utan inloggning).
// Strömmens förfrågningar anmäler sig med note(): en rad per profil, ström och enhet (adress + enhetens namn), så att två
// barn på samma barnprofil syns var för sig. Raden lever medan ett svar till den pågår (en fil som läses i takt) och IDLE
// sekunder efter senaste förfrågan, eller till until (en låt hämtas på några sekunder men spelar i flera minuter).
// Spelarnas framsteg (report) ger position och paus. Bara i minnet: efter en omstart syns strömmen igen vid nästa segment.
import { now } from './db.js';
import { clientIp } from './util.js';
import { deviceName } from './activity.js';
// homewan.js importerar routern (som importerar alla routes) – hämtas när modulerna laddats, inte vid import
let home = null;
import('./homewan.js').then(m => { home = m; }, () => {});
const remoteOf = (req) => { try { return home ? !home.atHomeForQuality(req) : false; } catch { return false; } };

export const IDLE = 60, PAUSE_AFTER = 25, IDLE_PAUSED = 15 * 60;
const MAX = 500;
const rows = new Map(); // nyckel -> rad

/** Gäster utan profil: DLNA-spelare och den som öppnat en delad länk */
export const GUESTS = { dlna: 'DLNA', share: 'Delad länk' };

const keyOf = (kind, ref, uid, guest, ip, device) => `${kind}|${ref}|${uid ?? 'g:' + guest}|${ip}|${device}`;

/**
 * En förfrågan till en ström. o: { user ({ id, name } eller null), guest ('dlna'|'share' när user saknas), kind, ref
 * (strömmens id, t.ex. kanalen), req, res (svaret – raden lever tills det stängs), until (Unix-sekunder: spelar minst
 * hit), device (enhetens namn, annars ur User-Agent), explicit (spelaren sa själv att den startat, t.ex. Subsonic
 * "spelas nu") }. HEAD (nåbarhetskoll) räknas inte. Ger raden.
 */
export function note(o, at = now()) {
  const req = o.req;
  if (req?.method === 'HEAD') return null;
  const uid = o.user?.id ?? null, guest = uid == null ? (o.guest || 'dlna') : null;
  const ip = req ? clientIp(req) : '', device = o.device || deviceName(req?.headers?.['user-agent']);
  const key = keyOf(o.kind, String(o.ref), uid, guest, ip, device);
  let r = rows.get(key);
  if (r && !alive(r, at)) { rows.delete(key); r = null; }
  if (!r) {
    r = { key, kind: o.kind, ref: String(o.ref), userId: uid, user: uid != null ? o.user.name || null : null, guest, ip, device,
      remote: req ? remoteOf(req) : false, started: at, last: at, open: 0, until: null, position: null, posAt: 0, paused: false, explicit: false };
    rows.set(key, r);
    if (rows.size > MAX) rows.delete(rows.keys().next().value);
  }
  r.last = Math.max(r.last, at);
  if (o.until != null) { r.until = Math.max(r.until || 0, o.until); if (o.restart) { r.started = at; r.until = o.until; } }
  if (o.explicit) r.explicit = true;
  if (o.paused === false) r.paused = false;
  const res = o.res;
  if (res && typeof res.once === 'function') {
    r.open++;
    res.once('close', () => { r.open = Math.max(0, r.open - 1); r.last = Math.max(r.last, now()); });
  }
  return r;
}

/** Spelarens framsteg (position i sekunder) för strömmen: position, paus och att den lever. Finns ingen rad skapas den. */
export function report(o, position, at = now()) {
  const r = note(o, at);
  if (!r) return null;
  const pos = Math.max(0, +position || 0);
  if (r.position != null && Math.abs(pos - r.position) < 1) { if (r.posAt && at - r.posAt >= 5) r.paused = true; }
  else r.paused = false;
  r.position = pos; r.posAt = at;
  return r;
}

/** Spelaren stängdes (IPTV-sessionens stopp): profilens rader för strömmen tas bort */
export function stop(uid, kind, ref) {
  for (const [k, r] of rows) if (r.userId === uid && r.kind === kind && r.ref === String(ref)) rows.delete(k);
}

const lastSign = (r) => Math.max(r.last, r.posAt || 0);
function alive(r, at) {
  if (r.open > 0) return true;
  if (r.until != null && at <= r.until + 30) return true;
  return at - lastSign(r) <= (r.paused ? IDLE_PAUSED : IDLE);
}
/** Pausad: spelaren sa det (positionen står still), eller inga segment och inga framsteg på en stund (live-TV, HLS) */
const pausedNow = (r, at) => r.paused || (!r.open && r.until == null && at - lastSign(r) > PAUSE_AFTER);

/** Raderna som spelas just nu, senast startad först. kinds: bara de slagen. */
export function list({ kinds = null } = {}, at = now()) {
  const out = [];
  for (const [k, r] of rows) {
    if (!alive(r, at)) { rows.delete(k); continue; }
    if (kinds && !kinds.includes(r.kind)) continue;
    out.push({ ...r, paused: pausedNow(r, at) });
  }
  return out.sort((a, b) => b.started - a.started);
}

/** Tester: töm listan */
export const _reset = () => rows.clear();
