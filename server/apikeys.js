// API-nycklar: administratören delar ut åtkomst till utvalda data åt andra system (en väggskärm, Home Assistant,
// Homepage …). Nyckeln visas en gång och sparas bara som SHA-256. Varje nyckel har behörigheter (SCOPES) och gäller
// som standard bara från hemnätet. Den ger aldrig åtkomst till något annat än /api/v1/* (router.js, routealternativet
// apikey) och kan inte strömma något. Nycklarna kan bara läsa – med ett undantag: behörigheten support låter
// utvecklarteamet läsa de felrapporter administratören godkänt och sätta status och svar på dem (routes/support.js).
import crypto from 'node:crypto';
import { db, all, get, run, now } from './db.js';
import { str } from './util.js';
import * as act from './activity.js';
import * as streams from './streams.js';

db.exec(`CREATE TABLE IF NOT EXISTS api_keys(id INTEGER PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL,
  scopes TEXT NOT NULL, home_only INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_used INTEGER, last_ip TEXT, uses INTEGER NOT NULL DEFAULT 0)`);

/** Behörigheter som en nyckel kan få (namnen visas i Administration) */
export const SCOPES = {
  nowplaying: 'Vad som spelas just nu (titel, vem, enhet och hur långt)',
  library: 'Biblioteket: antal titlar och nyligen tillagt',
  support: 'Support: läsa felrapporter som du har godkänt och svara på dem (det enda en nyckel kan skriva)'
};
export const MAX_KEYS = 50;
const PREFIX = 'bxtv_';
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const shape = (r) => ({ id: r.id, name: r.name, prefix: r.prefix, scopes: r.scopes.split(',').filter(Boolean), homeOnly: !!r.home_only,
  created: r.created, lastUsed: r.last_used || null, lastIp: r.last_ip || null, uses: r.uses || 0 });
export const list = () => all('SELECT * FROM api_keys ORDER BY created DESC').map(shape);

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const cleanName = (name) => {
  const n = str(name).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60);
  if (!n) throw bad('Ge nyckeln ett namn, t.ex. var den ska användas');
  return n;
};
const cleanScopes = (scopes) => {
  const sc = [...new Set((Array.isArray(scopes) ? scopes : []).map(String))].filter(s => s in SCOPES);
  if (!sc.length) throw bad('Välj minst en sak som nyckeln får göra');
  return sc;
};

/** Ny nyckel: { key (visas en gång), ...kortet } */
export function create({ name, scopes, homeOnly = true }, userId) {
  name = cleanName(name);
  const sc = cleanScopes(scopes);
  if (get('SELECT COUNT(*) AS n FROM api_keys').n >= MAX_KEYS) throw Object.assign(new Error(`Högst ${MAX_KEYS} nycklar – ta bort någon du inte använder`), { status: 400 });
  const key = PREFIX + crypto.randomBytes(30).toString('base64url');
  const id = Number(run('INSERT INTO api_keys(name,key_hash,prefix,scopes,home_only,created,created_by) VALUES(?,?,?,?,?,?,?)',
    name, sha(key), key.slice(0, PREFIX.length + 6), sc.join(','), homeOnly === false ? 0 : 1, now(), userId ?? null).lastInsertRowid);
  return { key, ...shape(get('SELECT * FROM api_keys WHERE id=?', id)) };
}
/**
 * Ändra namn, behörigheter och/eller hemnätet på en befintlig nyckel (bara det som skickas). Själva nyckeln, hashen
 * och prefixet ändras aldrig, och svaret har inte nyckeln – den visas bara när den skapas. null = finns inte.
 */
export function update(id, { name, scopes, homeOnly } = {}) {
  const r = /^\d{1,12}$/.test(String(id)) ? get('SELECT * FROM api_keys WHERE id=?', +id) : null;
  if (!r) return null;
  const f = {};
  if (name !== undefined) f.name = cleanName(name);
  if (scopes !== undefined) f.scopes = cleanScopes(scopes).join(',');
  if (homeOnly !== undefined) f.home_only = homeOnly === false ? 0 : 1;
  if (Object.keys(f).length) run(`UPDATE api_keys SET ${Object.keys(f).map(k => `${k}=?`).join(', ')} WHERE id=?`, ...Object.values(f), r.id);
  return shape(get('SELECT * FROM api_keys WHERE id=?', r.id));
}
export const remove = (id) => Number(run('DELETE FROM api_keys WHERE id=?', +id).changes) > 0;

/** Nyckeln ur förfrågan: X-Api-Key eller Authorization: Bearer bxtv_… (aldrig i adressen – den hamnar i loggar) */
export function keyFrom(req) {
  const h = String(req.headers['x-api-key'] || '').trim();
  if (h) return h;
  const m = /^Bearer\s+(bxtv_[A-Za-z0-9_-]+)$/.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : '';
}

// Högst 120 anrop per minut och nyckel (en väggskärm frågar var 10:e–30:e sekund)
const rate = new Map();
const RATE_MAX = 120;
/**
 * Kontrollerar nyckeln. scope = en behörighet, en lista (någon av dem räcker) eller null (vilken som helst).
 * { key } eller { status, error }. trusted = förfrågan kommer från hemnätet (isTrusted i router.js; via reläet aldrig).
 */
export function check(req, scope, { trusted, ip }) {
  const k = keyFrom(req);
  if (!k.startsWith(PREFIX) || k.length > 100) return { status: 401, error: 'API-nyckel saknas eller är fel (skicka den i rubriken X-Api-Key)' };
  const r = get('SELECT * FROM api_keys WHERE key_hash=?', sha(k));
  if (!r) return { status: 401, error: 'API-nyckeln finns inte (den kan ha tagits bort)' };
  const has = r.scopes.split(','), want = scope == null ? has : [].concat(scope);
  if (!want.some(x => has.includes(x))) return { status: 403, error: 'Nyckeln har inte den behörigheten – ändra den under Administration → API-nycklar' };
  if (r.home_only && !trusted) return { status: 403, error: 'Nyckeln gäller bara på hemnätverket' };
  const t = Date.now(), w = rate.get(r.id);
  if (!w || t - w.t > 60e3) rate.set(r.id, { t, n: 1 });
  else if (++w.n > RATE_MAX) return { status: 429, error: 'För många anrop – vänta en minut' };
  // Senast använd: högst en skrivning per minut och nyckel
  if (!r.last_used || now() - r.last_used >= 60 || r.last_ip !== ip) run('UPDATE api_keys SET last_used=?, last_ip=?, uses=uses+1 WHERE id=?', now(), ip || null, r.id);
  else run('UPDATE api_keys SET uses=uses+1 WHERE id=?', r.id);
  return { key: shape(r) };
}

// ---------------- data ----------------
const pad = (n) => String(n).padStart(2, '0');
const AUDIO_WINDOW = 90; // ljudböcker och poddar: framsteg de senaste 90 s = spelas nu (spelarna skickar oftare)

// Samma fält på varje rad (null där de inte gäller): channel/program för live-TV, inspelningar och catch-up, live för en
// inspelning som pågår, iptvKind för IPTV, guest för DLNA och delade länkar (user är då null)
const row = (o) => ({ kind: o.kind, user: o.user ?? null, title: o.title ?? null, subtitle: o.subtitle ?? null, year: o.year ?? null,
  season: o.season ?? null, episode: o.episode ?? null, position: o.position ?? null, duration: o.duration ?? null, paused: !!o.paused,
  device: o.device ?? null, remote: o.remote ?? null, mode: o.mode ?? null, quality: o.quality ?? null, started: o.started ?? null,
  image: o.image ?? null, channel: o.channel ?? null, program: o.program ?? null, live: o.live ?? null, iptvKind: o.iptvKind ?? null, guest: o.guest ?? null });
const epCode = (s, e) => s != null && e != null ? `S${pad(s)}E${pad(e)}` : e != null ? `E${pad(e)}` : null;
const chanOf = (id) => id ? get('SELECT id, name, number FROM channels WHERE id=?', id) : null;
const chanView = (c, name = null) => c ? { id: c.id, name: c.name, number: c.number || null } : name ? { id: null, name, number: null } : null;
const progView = (p) => p ? { title: p.title, subtitle: p.subtitle || null, start: p.start, stop: p.stop } : null;
/** Programmet som sänds på kanalen just nu */
const onAir = (cid, at) => get('SELECT title, subtitle, season, episode, start, stop FROM programs WHERE channel_id=? AND start<=? AND stop>? ORDER BY start DESC LIMIT 1', cid, at, at);
/** Fälten som alla strömmar ur streams.js har */
const who = (r) => ({ user: r.user, guest: r.guest ? (streams.GUESTS[r.guest] ? r.guest : 'dlna') : null, device: r.device, remote: r.remote, started: r.started, paused: r.paused });

/** En rad ur streams.js som rad i Spelas nu (null = strömmen finns inte längre) */
function streamRow(r, at) {
  const base = who(r);
  if (r.kind === 'live') {
    const c = chanOf(+r.ref); if (!c) return null;
    const p = onAir(c.id, at);
    return row({ ...base, kind: 'live', title: p?.title || c.name, subtitle: p ? [epCode(p.season, p.episode), p.subtitle, c.name].filter(Boolean).join(' · ') : null,
      season: p?.season, episode: p?.episode, position: p ? at - p.start : null, duration: p ? p.stop - p.start : null, channel: chanView(c), program: progView(p), live: true });
  }
  if (r.kind === 'recording') {
    const x = get('SELECT id, channel_id, channel_name, title, subtitle, season, episode, start, stop, status, duration FROM recordings WHERE id=?', +r.ref); if (!x) return null;
    const live = x.status === 'recording';
    const dur = live ? x.stop - x.start : Math.round(x.duration || (x.stop - x.start));
    return row({ ...base, kind: 'recording', title: x.title, subtitle: [epCode(x.season, x.episode), x.subtitle, x.channel_name].filter(Boolean).join(' · ') || null,
      season: x.season, episode: x.episode, position: r.position != null ? Math.round(r.position) : null, duration: dur,
      channel: chanView(chanOf(x.channel_id), x.channel_name), program: { title: x.title, subtitle: x.subtitle || null, start: x.start, stop: x.stop }, live });
  }
  if (r.kind === 'iptv') {
    const [k, id] = r.ref.split(':'); const n = +id;
    const pos = r.position != null ? Math.round(r.position) : null;
    if (k === 'catchup') {
      const p = get('SELECT p.title, p.subtitle, p.season, p.episode, p.start, p.stop, p.channel_id FROM programs p WHERE p.id=?', n); if (!p) return null;
      const c = chanOf(p.channel_id);
      return row({ ...base, kind: 'iptv', iptvKind: 'catchup', title: p.title, subtitle: [epCode(p.season, p.episode), p.subtitle, c?.name].filter(Boolean).join(' · ') || null,
        season: p.season, episode: p.episode, position: pos, duration: p.stop - p.start, channel: chanView(c), program: progView(p), live: false });
    }
    if (k === 'episode') {
      const e = get('SELECT e.season, e.episode, e.title, e.duration, v.name, v.year FROM iptv_episodes e JOIN iptv_vod v ON v.id=e.vod_id WHERE e.id=?', n); if (!e) return null;
      return row({ ...base, kind: 'iptv', iptvKind: 'episode', title: e.name, subtitle: [epCode(e.season, e.episode), e.title && e.title !== e.name ? e.title : null].filter(Boolean).join(' · ') || null,
        year: e.year, season: e.season, episode: e.episode, position: pos, duration: e.duration || null });
    }
    const v = get('SELECT name, year, duration FROM iptv_vod WHERE id=?', n); if (!v) return null;
    return row({ ...base, kind: 'iptv', iptvKind: 'movie', title: v.name, year: v.year, position: pos, duration: v.duration || null });
  }
  if (r.kind === 'musicvideo') {
    const v = get('SELECT v.title, v.duration, v.tag_artist, a.name AS artist FROM music_videos v LEFT JOIN artists a ON a.id=v.artist_id WHERE v.id=?', +r.ref); if (!v) return null;
    return row({ ...base, kind: 'musicvideo', title: v.title, subtitle: v.artist || v.tag_artist || null, position: r.position != null ? Math.round(r.position) : null, duration: v.duration ? Math.round(v.duration) : null });
  }
  if (r.kind === 'clip') {
    const m = get('SELECT m.title, m.dur, m.s, m.e, i.title AS item, i.kind, s.title AS show FROM moments m LEFT JOIN items i ON i.id=m.item_id LEFT JOIN items s ON s.id=i.parent_id WHERE m.id=?', +r.ref); if (!m) return null;
    return row({ ...base, kind: 'clip', title: m.title, subtitle: (m.kind === 'episode' ? m.show : m.item) || null, duration: Math.round(m.dur || (m.e - m.s)) || null });
  }
  if (r.kind === 'item') { // DLNA: film eller avsnitt utan profil
    const m = act.itemMeta(+r.ref); if (!m) return null;
    const ep = m.kind === 'episode';
    return row({ ...base, kind: m.kind, title: ep ? m.show_title : m.title, subtitle: ep ? `S${pad(m.season)}E${pad(m.episode)} · ${m.title}` : null,
      year: ep ? m.show_year : m.year, season: ep ? m.season : null, episode: ep ? m.episode : null, duration: m.duration ? Math.round(m.duration) : null,
      image: `v${ep && m.show_id ? m.show_id : m.id}` });
  }
  return null;
}
const trackRow = (id) => get(`SELECT t.id, t.title, t.duration, t.album_id, a.title AS album, ar.name AS artist FROM tracks t
  LEFT JOIN albums a ON a.id=t.album_id LEFT JOIN artists ar ON ar.id=t.artist_id WHERE t.id=?`, id);
const musicRow = (t, o) => {
  const dur = Math.round(t.duration || 0);
  return row({ ...o, kind: 'music', title: t.title, subtitle: [t.artist, t.album].filter(Boolean).join(' · ') || null,
    position: dur ? Math.min(dur, Math.max(0, o.position)) : null, duration: dur || null, image: t.album_id ? `a${t.album_id}` : null });
};

/**
 * Allt som spelas just nu, från alla profiler (även barnprofiler), DLNA och delade länkar: film och serier
 * (uppspelningssessionerna), live-TV, inspelningar, IPTV, musik, musikvideor, ögonblick, ljudböcker och poddar.
 * withIp: administratörens lista (adressen lämnas aldrig ut via API-nyckeln).
 */
export function nowPlaying(at = now(), { withIp = false } = {}) {
  const out = [];
  for (const s of act.listActive()) {
    const m = act.itemMeta(s.itemId);
    const ep = m?.kind === 'episode';
    out.push(row({
      kind: m?.kind || 'movie', user: s.user, title: ep ? m.show_title : m?.title || s.title,
      subtitle: ep ? `S${pad(m.season)}E${pad(m.episode)} · ${m.title}` : null, year: ep ? m.show_year ?? null : m?.year ?? null,
      season: ep ? m.season : null, episode: ep ? m.episode : null,
      position: Math.round(s.position || 0), duration: s.duration ? Math.round(s.duration) : null,
      paused: !!s.paused, device: s.device || null, remote: !!s.remote, mode: s.mode || null, quality: s.quality || null,
      started: s.started, image: m ? `v${ep && m.show_id ? m.show_id : m.id}` : null
    }));
    if (withIp) Object.assign(out[out.length - 1], { ip: s.ip || null, key: s.key });
  }
  const streamed = streams.list({}, at);
  const ip = (r) => withIp ? { ip: r.ip || null } : {};
  for (const r of streamed) {
    if (r.kind === 'music') continue;
    const x = streamRow(r, at);
    if (x) out.push({ ...x, ...ip(r) });
  }
  // Musik: per profil det spår som spelaren själv sa att den startat (webben och apparna: /played, Subsonic: scrobble,
  // även "spelas nu" med submission=false) och som inte tagit slut. Annars det senast hämtade spåret (Subsonic-appar
  // som inte skickar något förrän låten spelats, DLNA, Chromecast/AirPlay med en kortlivad länk) – en spelare som
  // hämtar nästa låt i förväg byter inte bort den som spelaren sagt att den spelar.
  const told = new Map(); // profil -> { t (spåret), started, device, remote }
  for (const r of all(`SELECT p.user_id, u.name AS user, p.ts, p.track_id FROM track_plays p JOIN users u ON u.id=p.user_id
      WHERE p.ts > ? AND p.ts = (SELECT MAX(ts) FROM track_plays q WHERE q.user_id=p.user_id)`, at - 4 * 3600)) {
    const t = trackRow(r.track_id); const dur = Math.round(t?.duration || 0);
    if (!t || !dur || at > r.ts + dur + 30) continue;
    told.set(r.user_id, { t, user: r.user, started: r.ts });
  }
  for (const r of streamed) {
    if (r.kind !== 'music' || !r.explicit || r.userId == null) continue;
    const prev = told.get(r.userId);
    if (prev && prev.started >= r.started) { if (prev.t.id === +r.ref && !prev.device) Object.assign(prev, { device: r.device, remote: r.remote, ip: r.ip }); continue; }
    const t = trackRow(+r.ref); if (t) told.set(r.userId, { t, user: r.user, started: r.started, device: r.device, remote: r.remote, ip: r.ip });
  }
  for (const [, x] of told) out.push({ ...musicRow(x.t, { user: x.user, started: x.started, position: at - x.started, device: x.device, remote: x.remote ?? null }), ...(withIp ? { ip: x.ip || null } : {}) });
  const fetched = new Map(); // profil eller gäst+enhet -> senast hämtade spåret
  for (const r of streamed) {
    if (r.kind !== 'music' || r.explicit || (r.userId != null && told.has(r.userId))) continue;
    const k = r.userId ?? `${r.guest}|${r.ip}|${r.device}`;
    if (!fetched.has(k)) fetched.set(k, r); // listan är sorterad: senast startad först
  }
  for (const [, r] of fetched) {
    const t = trackRow(+r.ref);
    if (t) out.push({ ...musicRow(t, { ...who(r), paused: false, position: at - r.started }), ...ip(r) });
  }
  for (const r of all(`SELECT u.name AS user, b.id, b.title, b.author, b.duration, p.position, p.updated FROM book_progress p JOIN users u ON u.id=p.user_id JOIN books b ON b.id=p.book_id
      WHERE p.updated > ? AND p.finished=0 ORDER BY p.updated DESC`, at - AUDIO_WINDOW)) {
    out.push(row({ kind: 'audiobook', user: r.user, title: r.title, subtitle: r.author || null,
      position: Math.round(r.position || 0), duration: r.duration ? Math.round(r.duration) : null, image: `b${r.id}` }));
  }
  for (const r of all(`SELECT u.name AS user, e.title, e.duration, c.title AS podcast, p.position FROM podcast_progress p JOIN users u ON u.id=p.user_id
      JOIN podcast_episodes e ON e.id=p.episode_id JOIN podcasts c ON c.id=e.podcast_id WHERE p.updated > ? AND p.played=0 ORDER BY p.updated DESC`, at - AUDIO_WINDOW)) {
    out.push(row({ kind: 'podcast', user: r.user, title: r.title, subtitle: r.podcast || null,
      position: Math.round(r.position || 0), duration: r.duration ? Math.round(r.duration) : null }));
  }
  return out;
}

/** Biblioteket: antal och de senast tillagda filmerna och avsnitten */
export function library(limit = 12) {
  const n = get(`SELECT (SELECT COUNT(*) FROM items WHERE kind='movie' AND version_of IS NULL) AS movies,
    (SELECT COUNT(*) FROM items WHERE kind='show') AS shows, (SELECT COUNT(*) FROM items WHERE kind='episode') AS episodes,
    (SELECT COUNT(*) FROM tracks) AS tracks, (SELECT COUNT(*) FROM albums) AS albums, (SELECT COUNT(*) FROM books) AS audiobooks,
    (SELECT COUNT(*) FROM podcasts) AS podcasts`);
  const recent = all(`SELECT i.id, i.kind, i.title, i.year, i.season, i.episode, i.added, s.id AS show_id, s.title AS show_title
    FROM items i LEFT JOIN items s ON s.id=i.parent_id WHERE i.kind IN ('movie','episode') AND i.version_of IS NULL AND i.path IS NOT NULL
    ORDER BY i.added DESC LIMIT ?`, Math.max(1, Math.min(50, limit))).map(r => {
    const ep = r.kind === 'episode';
    return { kind: r.kind, title: ep ? r.show_title : r.title, subtitle: ep ? `S${pad(r.season)}E${pad(r.episode)} · ${r.title}` : null,
      year: r.year ?? null, added: r.added, image: `v${ep && r.show_id ? r.show_id : r.id}` };
  });
  return { counts: Object.fromEntries(Object.entries(n).map(([k, v]) => [k, Number(v)])), recent };
}
