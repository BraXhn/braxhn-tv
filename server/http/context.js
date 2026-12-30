// Gemensamma hjälpfunktioner för routefilerna: formning av titlar, åldersgränser, rekommendationer,
// hushållsprofiler, uppslag av titlar för uppspelning och skärmtidsspärren.
import fs from 'node:fs';
import path from 'node:path';
import { getSetting, get, all, NOT_MISSING } from '../db.js';
import { clientIp, fail, send } from '../util.js';
import { atHomeForQuality } from '../homewan.js';
import { dropLive } from '../auth.js';
import * as act from '../activity.js';
import * as ver from '../versions.js';
import { withParts } from '../stacks.js';
import * as screen from '../screentime.js';
import { reqLang } from '../i18n.js';
import * as st from '../stream.js';
import * as pre from '../prestart.js';
import { permsOf, libsOf, libOk, libFilter, canDownload, remoteMax } from '../perms.js';
import { resumeAt, startedSql } from '../resume.js';
import { rootsOf, rootOf } from '../libpaths.js';
export { permsOf, libsOf, libOk, libFilter, canDownload, remoteMax };

export const MEDIA_ROOT = path.resolve(process.env.MEDIA_ROOT || '/media');

// ---------- formning av objekt ----------
/**
 * Seriens antal säsonger (SQL, alias i = serien): specialavsnitten (säsong 0) räknas bara när serien inte har några
 * vanliga säsonger – samma regel som seriesidan i webben och apparna (och episodeRuntime nedan). Används av listorna
 * (seasons) och bibliotekets säsongsfilter (libfilter.js).
 */
export const SEASONS_SQL = `(SELECT COALESCE(NULLIF(COUNT(DISTINCT CASE WHEN e.season > 0 THEN e.season END), 0), COUNT(DISTINCT e.season))
  FROM items e WHERE e.parent_id=i.id AND e.version_of IS NULL)`;
/**
 * Seriens längd per avsnitt i sekunder (SQL, alias i = serien), som episodeRuntime: medianen (den lägre vid jämnt
 * antal) av de vanliga avsnittens längd – filens, annars TMDB:s – och seriens TMDB-längd när inget avsnitt har en.
 * Bibliotekets filter och sortering på längd (libfilter.js) använder den, så att de stämmer med det som visas.
 * Medianen tas ur en sorterad json-lista (aggregat med ORDER BY, SQLite 3.44+): 1 000 serier × 10 avsnitt sorterade
 * på längd ~20 ms (snittet AVG ~9 ms, fönsterfunktioner ~34 ms).
 */
export const EP_RUNTIME_SQL = `COALESCE((SELECT json_extract(json_group_array(r ORDER BY r), '$[' || ((COUNT(*) - 1) / 2) || ']') FROM
  (SELECT CASE WHEN e.duration > 0 THEN e.duration ELSE e.tmdb_runtime * 60 END AS r FROM items e
   WHERE e.parent_id=i.id AND e.version_of IS NULL AND e.season > 0) WHERE r > 0), CASE WHEN i.tmdb_runtime > 0 THEN i.tmdb_runtime * 60 END)`;
// Avsnittsräkning behövs bara för serier (CASE gör att underfrågorna inte körs för filmer/avsnitt).
// Avsnitt vars fil saknas (missing_since) räknas inte – de visas inte heller.
// ep_watched: CROSS JOIN låser ordningen – seriens avsnitt först (items_parent_se), sedan ett uppslag per avsnitt i
// progress. Utan eller med inaktuell statistik (sqlite_stat1, t.ex. tagen när biblioteket var tomt) valde SQLite annars att gå igenom alla
// användarens progress-rader för varje serie: 400 serier × 10 000 rader = 1,2 s i stället för 12 ms.
export const PROG = `p.position AS p_pos, p.watched AS p_watched, p.updated AS p_updated,
  CASE WHEN i.kind='show' THEN (SELECT COUNT(*) FROM items e WHERE e.parent_id=i.id AND e.version_of IS NULL AND e.missing_since IS NULL) END AS ep_total,
  CASE WHEN i.kind='show' THEN (SELECT COUNT(*) FROM items e CROSS JOIN progress q WHERE e.parent_id=i.id AND e.version_of IS NULL AND e.missing_since IS NULL AND q.user_id=p_uid.uid AND q.item_id=e.id AND q.watched=1) END AS ep_watched,
  CASE WHEN i.kind='show' THEN ${SEASONS_SQL} END AS ep_seasons`;
// Kolumner som shape() använder – inte tunga fält som streams/chapters (och overview i listvyer)
const COLS = `i.id, i.kind, i.title, i.year, i.library_id, i.poster, i.backdrop, i.thumb, i.duration, i.rating, i.added, i.hdr,
  i.genres, i.cert, i.age, i.collection_id, i.season, i.episode, i.parent_id, i.height,
  i.intro_start, i.intro_end, i.credits_start, i.recap_start, i.recap_end, i.trickplay, i.poster_color, i.backdrop_color, i.thumb_color, i.taken, i.studio, i.tmdb_runtime`;
export const FROM = `FROM items i JOIN (SELECT ? AS uid) p_uid LEFT JOIN progress p ON p.item_id=i.id AND p.user_id=p_uid.uid`;
/** Profilens eget betyg för titeln i (halva stjärnor 2–10, NULL = inget) – kräver p_uid från FROM */
export const MY_RATING = '(SELECT ur.value FROM item_ratings ur WHERE ur.user_id=p_uid.uid AND ur.item_id=i.id)';
export const chaptersOf = (it) => { try { return JSON.parse(it.chapters || '[]'); } catch { return []; } };
/** Speltid i hela sekunder: filens längd (ffprobe) i första hand, annars TMDB:s (minuter); undefined när den är okänd */
export const runtimeOf = (duration, tmdbMin) => duration > 0 ? Math.round(duration) : tmdbMin > 0 ? tmdbMin * 60 : undefined;
function shape(r) {
  const o = {
    id: r.id, kind: r.kind, title: r.title, year: r.year, library: r.library_id,
    poster: !!r.poster, backdrop: !!r.backdrop, thumb: !!r.thumb,
    duration: r.duration, rating: r.rating, overview: r.overview ?? undefined, added: r.added, hdr: r.hdr || null,
    genres: (() => { try { return JSON.parse(r.genres || '[]'); } catch { return []; } })(), cert: r.cert || null, age: r.age ?? null,
    collection: r.collection_id || null,
    // Platshållarfärg medan bilden laddas ('#rrggbb', server/imgcolor.js) – bara när den är känd
    ph: r.poster_color || undefined, phBackdrop: r.backdrop_color || undefined, phThumb: r.thumb_color || undefined,
    // Hemvideor: inspelningsdatum (unix-sekunder); studio ur NFO – nya fält, bara när de finns
    taken: r.taken ?? undefined, studio: r.studio || undefined,
    // Eget betyg (1–5 stjärnor i halva steg, server/ratings.js) – bara när profilen betygsatt titeln
    userRating: r.u_rating ? r.u_rating / 2 : undefined
  };
  if (r.kind === 'episode') Object.assign(o, { season: r.season, episode: r.episode, show: r.parent_id, showTitle: r.show_title, showPoster: !!r.show_poster, showThumb: !!r.show_thumb,
    showPh: r.show_poster_color || undefined });
  // Speltid före start (nya fält, bara när de är kända): runtime för filmer och avsnitt, episodeRuntime för serier
  // (TMDB:s här – withEpisodeRuntime nedan ersätter den med medianen av avsnittens längd)
  if (r.kind === 'show') Object.assign(o, { episodes: r.ep_total, watchedEpisodes: r.ep_watched, watched: r.ep_total > 0 && r.ep_total === r.ep_watched, seasons: r.ep_seasons ?? 0,
    episodeRuntime: runtimeOf(null, r.tmdb_runtime) });
  // position: bara när titeln räknas som påbörjad (server/resume.js) – annars 0, så att webben och apparna börjar om
  // från början, inte visar framsteg och inte erbjuder "Fortsätt från" för det man bara tittat in i
  else Object.assign(o, { runtime: runtimeOf(r.duration, r.tmdb_runtime), position: resumeAt(r.p_pos || 0, r.duration), watched: !!r.p_watched, height: r.height,
    intro: r.intro_end ? { start: r.intro_start || 0, end: r.intro_end } : null, credits: r.credits_start || null,
    recap: r.recap_end ? { start: r.recap_start || 0, end: r.recap_end } : null, trickplay: r.trickplay === 1 });
  return o;
}
// ---------- åldersgräns för profiler ----------
export const allowUnrated = () => getSetting('allow_unrated', '0') === '1';
export const maxAgeOf = (uid) => get('SELECT max_age FROM users WHERE id=?', uid)?.max_age ?? null;
/**
 * Får användaren se titeln? Biblioteksbehörighet (perms.js) och åldersgräns. Avsnitt ärver seriens och filmversioner
 * huvudradens åldersgräns. Okänd ålder döljs för begränsade profiler. Rader utan library_id (delvisa SELECT) slås upp.
 */
export function allowedFor(uid, it) {
  if (!it) return true;
  const pm = permsOf(uid);
  if (pm.libs != null) {
    let lib = it.library_id;
    if (lib == null && it.id != null) lib = get('SELECT library_id FROM items WHERE id=?', it.id)?.library_id;
    if (lib == null || !pm.libs.includes(lib)) return false;
  }
  const max = pm.maxAge;
  if (max == null) return true;
  // Fotobibliotekens videoklipp har ingen åldersgräns: barnprofiler bara när administratören tillåtit biblioteket
  const kids = photoLibKids(), libId = it.library_id ?? (it.id != null && kids.size ? get('SELECT library_id FROM items WHERE id=?', it.id)?.library_id : null);
  if (kids.has(libId)) return kids.get(libId) === 1;
  let age = it.age;
  // Avsnitt ärver seriens och filmversioner huvudradens åldersgräns
  const from = it.parent_id || it.version_of;
  if (age == null && from) age = get('SELECT age FROM items WHERE id=?', from)?.age;
  return age == null ? allowUnrated() : age <= max;
}
/**
 * Behörigheten har minskat för profilerna uids (lägre åldersgräns, färre bibliotek): pågående strömmar av titlar de inte
 * längre får se stängs direkt och omkodningarna av dem stoppas. Nya förfrågningar nekas ändå (mediaItem), men en ström
 * som redan var igång (originalfilen) fortsatte annars tills filen var slut. Tillåtna titlar fortsätter.
 */
export function recheckStreams(uids) {
  const set = new Set(uids), cache = new Map();
  const ok = (uid, id) => { const k = uid + ':' + id; if (!cache.has(k)) cache.set(k, allowedFor(uid, get('SELECT * FROM items WHERE id=?', id))); return cache.get(k); };
  dropLive(e => set.has(e.uid) && e.item != null && !ok(e.uid, e.item));
  for (const a of act.listActive()) if (set.has(a.userId) && !ok(a.userId, a.itemId)) st.stopUserSessions(a.itemId, a.userId);
}
/** Pågående strömmar (originalfilen, HLS) av titlarna itemIds för användaren stängs – administratörens och föräldrarnas stopp */
export const dropStreams = (uid, itemIds) => { const ids = new Set(itemIds); return dropLive(e => e.uid === uid && ids.has(e.item)); };
/** Begränsad på något sätt (åldersgräns eller bibliotek)? Då kontrolleras även bilder och liknande billiga routes. */
export const restricted = (uid) => { const pm = permsOf(uid); return pm.maxAge != null || pm.libs != null; };
// Fotobibliotekens id → kids (libraries.kids), en kort stund i minnet (allowedFor anropas per titel i listor)
let kidsCache = { t: 0, m: new Map() };
export const forgetPhotoLibs = () => { kidsCache.t = 0; };
export function photoLibKids() {
  if (Date.now() - kidsCache.t > 5000) kidsCache = { t: Date.now(), m: new Map(all("SELECT id, kids FROM libraries WHERE type='photo'").map(r => [r.id, r.kids])) };
  return kidsCache.m;
}
// Fotobibliotekens videoklipp (rader i items för spelaren, server/photos.js) hör inte hemma i film- och serielistor
// Titlar vars fil saknas (missing_since, scanner.js) står kvar med familjens historik men visas inte i listor och sök.
// photos: true (uppslag på id, titelsidan) hittar dem ändå – uppspelningen säger då att filen saknas.
const LISTED = " AND i.library_id NOT IN (SELECT id FROM libraries WHERE type='photo')" + NOT_MISSING;
/**
 * Ålders- och biblioteksfilter för SQL (alias i = titeln, s = ev. serie). Alla listfrågor över titlar går genom det.
 * photos: true tar med fotobibliotekens videoklipp (bara uppslag på id – allowedFor gäller ändå).
 */
export function ageFilter(uid, { photos = false } = {}) {
  const pm = permsOf(uid), max = pm.maxAge;
  const lib = pm.libs == null ? { sql: '', params: [] } : { sql: ' AND i.library_id IN (SELECT value FROM json_each(?))', params: [JSON.stringify(pm.libs)] };
  const np = photos ? '' : LISTED;
  // Barnprofiler: klippen i ett fotobibliotek som de får se (kids) har ingen åldersgräns
  const kidsOk = photos && max != null ? [...photoLibKids()].filter(([, k]) => k === 1).map(([id]) => id) : [];
  const age = kidsOk.length ? `(COALESCE(i.age, s.age, ?) <= ? OR i.library_id IN (${kidsOk.map(Number).join(',')}))` : 'COALESCE(i.age, s.age, ?) <= ?';
  return max == null ? { sql: lib.sql + np, params: lib.params } : { sql: ` AND ${age}${lib.sql}${np}`, params: [allowUnrated() ? max : 999, max, ...lib.params] };
}
// Filmversioner (version_of) listas aldrig – bara huvudraden syns i listor, sök och rekommendationer
export const MAIN_ONLY = ' AND i.version_of IS NULL';
const PAGE_MAX = 1000; // listItems: upp till så många rader räknas sidan först på id (se nedan)
/**
 * Seriernas episodeRuntime = medianen av de vanliga avsnittens speltid (säsong 0 räknas inte: specialavsnitt är ofta
 * mycket längre eller kortare). Behåller TMDB:s längd när inget avsnitt har en. Den lägre medianen vid jämnt antal
 * räcker för "ca 45 min". Räknas i en fråga för listans serier som inte redan finns i minnet: hela biblioteket utan
 * sidindelning (3 000 serier × 30 avsnitt) tar ~90 ms första gången, sedan inget. Skanningen tömmer minnet
 * (clearRecommendations), och det glöms efter EP_TTL (ändrad metadata för en enstaka serie).
 */
const epRuntime = { t: 0, m: new Map() }; // serie-id -> sekunder eller null
const EP_TTL = 10 * 60e3;
/** Glöm en series avsnittslängd (Uppdatera metadata) – räknas om vid nästa uppslag */
export const forgetEpisodeRuntime = (id) => epRuntime.m.delete(+id);
function withEpisodeRuntime(rows) {
  const shows = rows.filter(r => r.kind === 'show' && r.episodes > 0);
  if (!shows.length) return rows;
  if (Date.now() - epRuntime.t > EP_TTL) { epRuntime.m.clear(); epRuntime.t = Date.now(); }
  const todo = shows.filter(r => !epRuntime.m.has(r.id)).map(r => r.id);
  if (todo.length) {
    const got = new Map();
    for (const x of all(`SELECT e.parent_id AS p, CASE WHEN e.duration > 0 THEN e.duration ELSE e.tmdb_runtime * 60 END AS r FROM items e
      WHERE e.parent_id IN (SELECT value FROM json_each(?)) AND e.version_of IS NULL AND e.season > 0`, JSON.stringify(todo))) {
      if (!(x.r > 0)) continue;
      const a = got.get(x.p); a ? a.push(x.r) : got.set(x.p, [x.r]);
    }
    for (const id of todo) { const a = got.get(id)?.sort((x, y) => x - y); epRuntime.m.set(id, a ? Math.round(a[(a.length - 1) >> 1]) : null); }
    if (epRuntime.m.size > 20000) epRuntime.m.clear();
  }
  for (const r of shows) { const v = epRuntime.m.get(r.id); if (v) r.episodeRuntime = v; }
  return rows;
}
/** slim: utan beskrivning (för stora listor där den inte visas); versions: även filmversioner (bara för uppslag på id) */
export const listItems = (uid, where, params = [], order = 'i.sort_title', limit = 500, offset = 0, opts = {}) => withEpisodeRuntime(listRows(uid, where, params, order, limit, offset, opts));
const listRows = (uid, where, params, order, limit, offset, { slim = false, versions = false } = {}) => {
  const age = ageFilter(uid, { photos: versions });
  if (limit <= PAGE_MAX && !versions) {
    // En sida: ordningen och urvalet räknas först på id (utan kolumnerna), sedan hämtas bara sidans rader. SQLite
    // räknar annars ut alla kolumner – även seriernas avsnittsräkning – för varje titel innan den sorterar (3 000
    // serier i titelordning: 28 → 1,5 ms för en sida). Filtret kan använda PROG:s alias (ep_watched …).
    const prog = /\bep_/.test(where) ? `, ${PROG}` : '';
    return all(`SELECT ${COLS}${slim ? '' : ', i.overview'}, s.title AS show_title, s.poster AS show_poster, s.thumb AS show_thumb, s.poster_color AS show_poster_color, ${MY_RATING} AS u_rating, ${PROG} ${FROM} LEFT JOIN items s ON s.id=i.parent_id
      WHERE i.id IN (SELECT id FROM (SELECT i.id${prog} ${FROM} LEFT JOIN items s ON s.id=i.parent_id WHERE (${where})${MAIN_ONLY}${age.sql} ORDER BY ${order} LIMIT ? OFFSET ?)) ORDER BY ${order}`,
    uid, uid, ...params, ...age.params, limit, offset).map(shape);
  }
  return all(`SELECT ${COLS}${slim ? '' : ', i.overview'}, s.title AS show_title, s.poster AS show_poster, s.thumb AS show_thumb, s.poster_color AS show_poster_color, ${MY_RATING} AS u_rating, ${PROG} ${FROM} LEFT JOIN items s ON s.id=i.parent_id WHERE (${where})${versions ? '' : MAIN_ONLY}${age.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    uid, ...params, ...age.params, limit, offset).map(shape);
};
/**
 * Nya avsnitt grupperade per serie och säsong (som "Nyligen tillagda" i Plex): ett kort per säsong i stället för
 * ett per avsnitt. eps = avsnitt från listItems med det senast tillagda först. Ordningen följer det nyaste avsnittet
 * i varje grupp. latest = nyaste avsnittet (högst nummer bland de nyaste), next = första osedda i säsongsordning.
 */
export function groupNewEpisodes(eps, limit = 24) {
  const groups = new Map();
  for (const e of eps) {
    if (e.kind !== 'episode' || e.show == null) continue;
    const k = e.show + ':' + e.season;
    let g = groups.get(k);
    if (!g) {
      if (groups.size >= limit) continue;
      g = { show: e.show, showTitle: e.showTitle || '', showPoster: !!e.showPoster, showThumb: !!e.showThumb, showPh: e.showPh, season: e.season, added: e.added, count: 0, unwatched: 0, latest: null, next: null };
      groups.set(k, g);
    }
    g.count++;
    if (!e.watched) {
      g.unwatched++;
      if (!g.next || e.episode < g.next.episode) g.next = { id: e.id, episode: e.episode, position: e.position || 0 };
    }
    if (!g.latest || e.episode > g.latest.episode) g.latest = { id: e.id, title: e.title, season: e.season, episode: e.episode };
  }
  return [...groups.values()];
}
export const oneItem = (uid, id) => listItems(uid, 'i.id=?', [id], 'i.id', 1, 0, { versions: true })[0];

// MEDIA_ROOT kan själv vara en symbolisk länk (egen installation: /media → /mnt/storage/media) – då jämförs även med målet
let mediaReal = null;
export function insideMedia(p) {
  try {
    const r = fs.realpathSync(p);
    if (!mediaReal) try { mediaReal = fs.realpathSync(MEDIA_ROOT); } catch {}
    return [MEDIA_ROOT, mediaReal].some(R => R && (r === R || r.startsWith(R + path.sep))) ? r : null;
  } catch { return null; }
}
export const ctx = (c) => ({ user: c.user, ip: clientIp(c.req) });
// Framsteg (filmer, avsnitt, ljudböcker, poddar, e-böcker, IPTV): uid = profilen spelaren spelar för (webben skickar det).
// Byter någon profil i en annan flik får hela webbläsaren en ny kaka, och en flik från före bytet får då inte spara på
// den nya profilen: 409 med code other_profile, inget sparas. Utan uid (apparna, äldre webbflikar) som förut.
export function otherProfile(c, uid) {
  if (uid == null || Number(uid) === c.user.id) return false;
  send(c.res, 409, { error: 'Framstegen hör till en annan profil', code: 'other_profile' });
  return true;
}

// Installationsguiden (server/routes/setup.js): inte klar sedan första kontot skapades (setup_done=0).
// Äldre installationer har ingen inställning – där räknas guiden som klar om det redan finns bibliotek.
export const setupPending = () => { const v = getSetting('setup_done', ''); return v === '0' || (v === '' && !get('SELECT 1 FROM libraries LIMIT 1')); };

// ---------- Profiler (hushåll) ----------
// Huvudkontot i hushållet, och om den inloggade får hantera hushållets profiler
export const householdRoot = (u) => u.parent_id || u.id;
export const canManage = (c, root) => c.user.is_admin || (c.user.id === root);

// ---------- Rekommendationer (lokalt, utan molntjänst) ----------
// Smakprofilen (genrevikter) cachas en stund per användare och räknas om när något relevant ändras
const profiles = new Map(); // uid -> { w, t }
const PROFILE_TTL = 5 * 60e3;
export function invalidateProfile(uid) { profiles.delete(uid); }
const parseGenres = (g) => { try { const a = JSON.parse(g || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
/** Smakprofilen: genre -> vikt ur det användaren sett (och Min lista). Används av rekommendationer och bio-läget. */
export function genreProfile(uid) {
  const c = profiles.get(uid);
  if (c && Date.now() - c.t < PROFILE_TTL) return c.w;
  const rows = all(`SELECT COALESCE(s.genres, i.genres) AS g, COUNT(*) AS n FROM progress p JOIN items i ON i.id=p.item_id LEFT JOIN items s ON s.id=i.parent_id
    WHERE p.user_id=? AND (p.watched=1 OR p.position > 300) GROUP BY COALESCE(s.id, i.id)`, uid);
  const w = {};
  for (const r of rows) for (const x of parseGenres(r.g)) w[x] = (w[x] || 0) + 1;
  for (const r of all(`SELECT i.genres FROM watchlist l JOIN items i ON i.id=l.item_id WHERE l.user_id=?`, uid)) {
    for (const x of parseGenres(r.genres)) w[x] = (w[x] || 0) + 0.5;
  }
  profiles.set(uid, { w, t: Date.now() });
  if (profiles.size > 1000) profiles.delete(profiles.keys().next().value);
  return w;
}
/** Hämtar fullständiga rader för id:n i given ordning */
export function itemsByIds(uid, ids) {
  if (!ids.length) return [];
  const rows = listItems(uid, `i.id IN (${ids.map(() => '?').join(',')})`, ids, 'i.id', ids.length);
  const byId = new Map(rows.map(r => [r.id, r]));
  return ids.map(id => byId.get(id)).filter(Boolean);
}
// Kandidaterna (alla filmer/serier med genrer, tolkade) cachas en stund per åldersgräns – startsidan frågar ofta.
// Skanningen tömmer cachen (clearRecommendations via skannerns afterScan-krok).
const candCache = new Map(); // åldersfiltrets parametrar -> { rows, t }
const CAND_TTL = 5 * 60e3;
export function clearRecommendations() { candCache.clear(); epRuntime.m.clear(); } // även seriernas avsnittslängd (withEpisodeRuntime)
function candidates(age) {
  const k = age.params.join(','), c = candCache.get(k);
  if (c && Date.now() - c.t < CAND_TTL) return c.rows;
  const rows = all(`SELECT i.id, i.genres, i.rating FROM items i LEFT JOIN items s ON s.id=i.parent_id
    WHERE i.kind IN ('movie','show') AND i.genres IS NOT NULL AND i.genres != '[]'${MAIN_ONLY}${age.sql} ORDER BY i.added DESC`, ...age.params)
    .map(r => ({ id: r.id, rating: r.rating, g: parseGenres(r.genres) }));
  candCache.set(k, { rows, t: Date.now() });
  if (candCache.size > 50) candCache.delete(candCache.keys().next().value);
  return rows;
}
// Poängsättning sker på lätta kolumner; bara de bästa hämtas sedan i sin helhet
/** seenIds: redan uträknade sedda/påbörjade titlar (Set, ändras) – annars frågas databasen */
export function recommend(uid, limit, seenIds = null) {
  const w = genreProfile(uid);
  if (!Object.keys(w).length) return [];
  const age = ageFilter(uid);
  // Titlar man redan börjat på/sett (serier räknas via sina avsnitt) och titlar i Min lista hoppas över
  const seen = seenIds || new Set(all(`SELECT DISTINCT COALESCE(e.parent_id, e.id) AS id FROM progress q JOIN items e ON e.id=q.item_id
    WHERE q.user_id=? AND (q.watched=1 OR ${startedSql('q.position', 'e.duration')})`, uid).map(r => r.id));
  for (const r of all('SELECT item_id FROM watchlist WHERE user_id=?', uid)) seen.add(r.item_id);
  const cands = candidates(age).filter(r => !seen.has(r.id)).slice(0, 3000);
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  const top = cands.map(r => ({ id: r.id, score: r.g.reduce((a, x) => a + (w[x] || 0) / total, 0) / Math.sqrt(r.g.length || 1) + (r.rating || 6) / 50 }))
    .filter(x => x.score > 0.2).sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.id);
  return itemsByIds(uid, top);
}
export function similarTo(uid, it, limit) {
  const g = parseGenres(it.genres);
  if (!g.length) return [];
  const age = ageFilter(uid);
  const cands = all(`SELECT i.id, i.genres, i.collection_id FROM items i LEFT JOIN items s ON s.id=i.parent_id
    WHERE i.kind=? AND i.id != ? AND i.genres IS NOT NULL${MAIN_ONLY}${age.sql} ORDER BY i.rating DESC LIMIT 2000`, it.kind, it.id, ...age.params);
  const top = cands.map(x => { const xg = parseGenres(x.genres); return { id: x.id, s: xg.filter(y => g.includes(y)).length / Math.max(g.length, xg.length) + (x.collection_id && x.collection_id === it.collection_id ? 1 : 0) }; })
    .filter(o => o.s >= 0.34).sort((a, b) => b.s - a.s).slice(0, limit).map(o => o.id);
  return itemsByIds(uid, top);
}

// ---------- Uppspelning ----------
// Filen till en film eller ett avsnitt saknas: raden har ingen sökväg, eller filen är borttagen från disken men raden
// finns kvar till nästa skanning (skanningen tar inte bort något när disken eller mappen ser ut att saknas, scanner.js)
export const FILE_GONE = st.FILE_GONE;
export const FOLDER_GONE = 'Mappen med filen går inte att nå just nu – kontrollera att disken är ansluten och försök igen';
// Finns sökvägen? Bara "finns inte" räknas – andra fel (rättigheter) och en disk som inte svarat inom en sekund
// (den vaknar, snabbstarten i prestart.js ska inte vänta på den) räknas som att filen finns, och uppspelningen
// försöker som förut; försvann filen ger segmenten då 404 (ffmpegFailed i stream.js). Asynkront: servern stannar inte.
function present(p, ms = 1000) {
  return new Promise(resolve => {
    const t = setTimeout(() => resolve(true), ms); t.unref();
    fs.promises.stat(p).then(() => true, e => e.code !== 'ENOENT' && e.code !== 'ENOTDIR').then(ok => { clearTimeout(t); resolve(ok); });
  });
}
/** Varför filen till titeln inte kan spelas (FILE_GONE/FOLDER_GONE), eller null när den finns */
export async function fileGone(it) {
  if (!it?.path) return FILE_GONE;
  // Startcachen har titeln: uppspelningen kan börja ur den medan disken sover (prestart.js), så frågan till disken väntar
  if (pre.cached(it)) return null;
  if (await present(it.path)) return null;
  const lib = get('SELECT * FROM libraries WHERE id=?', it.library_id);
  const root = lib && rootOf(rootsOf(lib), it.path);
  return root && !(await present(root)) ? FOLDER_GONE : FILE_GONE;
}
// Strömmar som läser originalfilen: en rad utan sökväg ger 404 i stället för ett internt fel
const NEEDS_FILE = /\/(direct|download|hls\/[^/]+|subs\/[^/]+|pgs\/.+)$/;
/** Titeln som ska spelas (c.p.id): åldersgräns, admins stopp och skärmtid kontrolleras. Svarar själv med fel och ger null. */
export const mediaItem = (c) => {
  // Film i flera delar (stacks.js): raden får delarna (parts) och hela filmens storlek
  const it = withParts(get(`SELECT * FROM items WHERE id=? AND kind!='show'`, c.p.id));
  if (!it) { fail(c.res, 404, 'Finns inte'); return null; }
  if (!allowedFor(c.user.id, it)) { fail(c.res, 403, 'Inte tillgänglig i den här profilen'); return null; }
  if (c.req.url.includes('/api/stream/')) {
    const p = c.req.url.split('?')[0];
    if (!it.path && NEEDS_FILE.test(p)) { fail(c.res, 404, FILE_GONE); return null; }
    // Nedladdning (originalfilen och offline-filen) kräver rättigheten (perms.js)
    if (/\/(offline-file|download)$/.test(p) && !canDownload(c.user.id)) { fail(c.res, 403, 'Ditt konto får inte ladda ner'); return null; }
    // Kvalitetstak utanför hemmet per användare: strömmar över taket nekas även om klienten ber om dem direkt
    // Samma regel för hemma som uppspelningens kvalitetsval (homewan.js), annars nekades strömmen som /playback valde
    const cap = !atHomeForQuality(c.req) && permsOf(c.user.id).remoteQuality;
    if (cap && /\/(direct|hls\/[^/]+)$/.test(p) && st.exceedsQuality(it, c.q, cap, /\/direct$/.test(p))) { fail(c.res, 403, `Ditt konto får titta i högst ${cap}p utanför hemmet`); return null; }
    // "Spelas nu" och admins stopp gäller filmen (huvudraden), även när en annan version strömmas
    if (act.isStopped(c.user.id, ver.mainIdOf(it))) { fail(c.res, 403, 'Uppspelningen stoppades av administratören'); return null; }
    // Skärmtid: strömmar nekas när tiden är slut (nedladdningar för offline räknas inte som tittande)
    if (!/\/(offline-file|download)$/.test(p) && screenBlock(c)) return null;
    act.touch(c.user.id, ver.mainIdOf(it));
    // Uppspelningen (pid i strömmens adress) och enheten: ett stopp från en annan enhet med samma profil gäller inte den här
    if (STREAM_DATA.test(p) && c.req.method !== 'HEAD') act.notePlayer(c.user.id, ver.mainIdOf(it), /^[0-9a-f]{8}$/.test(c.q.get('pid') || '') ? c.q.get('pid') : '', clientIp(c.req), c.res);
    if (STREAM_DATA.test(p) && c.req.method !== 'HEAD') act.noteStreamDevice(c.user.id, ver.mainIdOf(it), c.req.headers['user-agent']);
    // Skärmtiden räknas även här (som för live-TV): en klient som inte rapporterar framsteg ska inte kunna titta utan att tiden går
    if (STREAM_DATA.test(p)) countStream(c, 'i:' + ver.mainIdOf(it));
  }
  return it;
};

// ---------- Skärmtid ----------
// Strömmens data: originalfilen och HLS-segmenten (inte spellistor, undertexter, statistik eller nedladdning)
const STREAM_DATA = /\/(direct|hls\/(init\.mp4|seg-\d+\.(ts|m4s)))$/;
const STREAM_TICK = Math.max(200, +process.env.SCREEN_STREAM_TICK_MS || 20000);
// Hur ofta det skickade räknas: en tiondel av perioden (2 s) – så mycket kan en paus som mest räknas
const STREAM_SAMPLE = Math.max(50, Math.min(2000, Math.round(STREAM_TICK / 10)));
/**
 * Räknar tittandet på servern för profiler med skärmtid: varje hämtat segment är ett livstecken, och ett långt svar
 * (originalfilen i en spelare som läser i takt med uppspelningen) ger ett livstecken var 20:e sekund så länge data
 * skickas – räknat fram till när data senast skickades (screentime.js streamMeter). Pausad uppspelning läser inget och
 * räknas inte. När tiden är slut bryts svaret. key: strömmen ('i:<titel>', 'r:<inspelning>', 'mv:<musikvideo>').
 */
export function countStream(c, key) {
  const uid = c.user.id;
  if (c.req.method === 'HEAD' || !screen.rulesFor(uid)) return;
  screen.heartbeat(uid, key);
  const sock = c.req.socket;
  let sent = sock?.bytesWritten || 0;
  const meter = screen.streamMeter(STREAM_TICK, Date.now(), sent);
  const t = setInterval(() => {
    if (c.res.writableEnded || c.res.destroyed) return clearInterval(t);
    const n = sock?.bytesWritten || 0, now = Date.now();
    if (n !== sent) { sent = n; screen.streamFlow(uid, now); } // data skickas: uppspelningen står inte pausad
    const at = meter(now, n);
    if (at == null) return; // inget skickat sedan förra livstecknet: pausat eller full buffert hos klienten
    const s = screen.heartbeat(uid, key, null, { at });
    if (s && !s.allowed) { clearInterval(t); c.res.destroy(); }
  }, STREAM_SAMPLE);
  t.unref();
  c.res.once('close', () => clearInterval(t));
}
const LISTEN_TICK = Math.max(50, +process.env.SCREEN_LISTEN_TICK_MS || 10000);
const listening = new Map(); // uid -> timer som räknar profilens låtar
/**
 * En låt hämtas (key 'm:<spår>', seconds = resten av låten): räknas på servern som spelad tills låten tar slut, för
 * profiler vars skärmtid gäller ljud (screentime.js listen) – en hel låt hämtas på några sekunder, så countStream räcker
 * inte. Gäller alla klienter, utan att de rapporterar något. HEAD (nåbarhetskoll) räknas inte.
 */
export function countListen(c, key, seconds) {
  const uid = c.user.id;
  if (c.req.method === 'HEAD' || !screen.listen(uid, key, seconds) || listening.has(uid)) return;
  const t = setInterval(() => { if (!screen.listenTick(uid)) { clearInterval(t); listening.delete(uid); } }, LISTEN_TICK);
  t.unref();
  listening.set(uid, t);
}
/** Neka med skärmtidens förklaring. Returnerar true om förfrågan nekades. audio: ljud (musik/böcker/poddar) */
export function screenBlock(c, opts) {
  const s = screen.inLang(screen.check(c.user.id, opts), reqLang(c.req));
  if (s) send(c.res, 403, { error: s.message, code: 'screen_time', screenTime: s });
  return !!s;
}

// En önskan som redan finns (någon annan har önskat samma): vem som önskat och anteckningen visas bara för den egna
// och för administratören
export const mineOnly = (c, o) => c.user.is_admin || o.userId === c.user.id ? o : { ...o, user: null, userId: null, note: null, created: null };
