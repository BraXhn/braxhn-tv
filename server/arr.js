// Sonarr/Radarr: direkt skanning via webhook och önskemål av filmer/serier som skickas vidare till *arr.
import crypto from 'node:crypto';
import path from 'node:path';
import { db, get, all, run, now, getSetting, setSetting } from './db.js';
import { notify } from './notify.js';
import { msg } from './i18n.js';
import { librariesWithRoots } from './libpaths.js';
import { itemStatus, isSearching } from './arrqueue.js';
import { notifyUser } from './follows.js';
import { pushToUser } from './push.js';
import { requestDone as mailRequestDone } from './email.js';

db.exec(`CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, user_name TEXT,
  kind TEXT NOT NULL CHECK(kind IN('movie','show')), tmdb_id INTEGER NOT NULL, title TEXT NOT NULL, year INTEGER, poster TEXT, overview TEXT,
  status TEXT NOT NULL DEFAULT 'pending', note TEXT, created INTEGER NOT NULL, updated INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS requests_tmdb ON requests(kind, tmdb_id);`);
// arr_id: filmens/seriens id i Radarr/Sonarr (sparas när önskan skickas, annars slås det upp första gången statusen hämtas)
if (!all('PRAGMA table_info(requests)').some(c => c.name === 'arr_id')) db.exec('ALTER TABLE requests ADD COLUMN arr_id INTEGER');
// pushed: stegen som hänt för den som önskade (kommaseparerat: approved, declined, downloading, available).
// delivered: de steg som en push faktiskt nådde fram med. Appen visar själv en lokal notis för resten (reserven).
if (!all('PRAGMA table_info(requests)').some(c => c.name === 'pushed')) db.exec('ALTER TABLE requests ADD COLUMN pushed TEXT');
if (!all('PRAGMA table_info(requests)').some(c => c.name === 'delivered')) db.exec('ALTER TABLE requests ADD COLUMN delivered TEXT');

// ---------- webhook ----------
export function webhookKey() {
  let k = getSetting('arr_webhook_key');
  if (!k) { k = crypto.randomBytes(24).toString('base64url'); setSetting('arr_webhook_key', k); }
  return k;
}
export const checkKey = (k) => { const a = Buffer.from(String(k || '')), b = Buffer.from(webhookKey()); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/** Översätt *arr-sökväg till containerns (t.ex. /tv → /media/Serier). Format: "/tv=/media/Serier,/movies=/media/Filmer" */
export function mapPath(p) {
  if (!p) return null;
  for (const pair of getSetting('arr_path_map', process.env.ARR_PATH_MAP || '').split(',').map(s => s.trim()).filter(Boolean)) {
    const [from, to] = pair.split('=').map(s => s?.trim().replace(/\/+$/, ''));
    if (from && to && (p === from || p.startsWith(from + '/'))) return to + p.slice(from.length);
  }
  return p;
}

/** Tolka en webhook från Sonarr/Radarr → vilket bibliotek ska skannas. Returnerar { event, libIds, title } */
export function parseWebhook(body) {
  const ev = String(body?.eventType || '');
  const folder = body?.series?.path || body?.movie?.folderPath || body?.movie?.path || null;
  const file = body?.episodeFile?.relativePath || body?.movieFile?.relativePath || null;
  const mapped = mapPath(folder && file ? path.posix.join(folder, file) : folder);
  const title = body?.series?.title || body?.movie?.title || null;
  return { event: ev, libIds: libIdsFor(mapped), title, path: mapped, tmdbId: body?.movie?.tmdbId || body?.series?.tmdbId || null };
}
/** Biblioteken som en (redan översatt) sökväg ligger i. Okänd sökväg: alla videobibliotek (skanningen är inkrementell och snabb) */
export function libIdsFor(mapped) {
  const libs = librariesWithRoots("type IN ('movie','show')");
  const hit = mapped ? libs.filter(l => l.roots.some(r => mapped === r || mapped.startsWith(r + '/'))) : [];
  return (hit.length ? hit : libs).map(l => l.id);
}
export const SCAN_EVENTS = /^(Download|Rename|MovieFileDelete|EpisodeFileDelete|MovieDelete|SeriesDelete|MovieAdded|SeriesAdd)$/;

// ---------- Radarr/Sonarr-API ----------
const conf = (kind) => kind === 'movie'
  ? { url: getSetting('radarr_url', process.env.RADARR_URL || ''), key: getSetting('radarr_key', process.env.RADARR_API_KEY || ''), profile: +getSetting('radarr_profile', '0'), root: getSetting('radarr_root', '') }
  : { url: getSetting('sonarr_url', process.env.SONARR_URL || ''), key: getSetting('sonarr_key', process.env.SONARR_API_KEY || ''), profile: +getSetting('sonarr_profile', '0'), root: getSetting('sonarr_root', '') };
export const configured = (kind) => { const c = conf(kind); return !!(c.url && c.key); };

async function arr(kind, p, { method = 'GET', body, timeout = 20000 } = {}) {
  const c = conf(kind);
  if (!c.url || !c.key) throw new Error(`${kind === 'movie' ? 'Radarr' : 'Sonarr'} är inte inställt`);
  const r = await fetch(c.url.replace(/\/+$/, '') + '/api/v3' + p, {
    method, headers: { 'X-Api-Key': c.key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout)
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw Object.assign(new Error(`${kind === 'movie' ? 'Radarr' : 'Sonarr'} ${r.status}: ${Array.isArray(j) ? j.map(e => e.errorMessage).join(', ') : j?.message || String(t).slice(0, 160)}`), { status: r.status });
  return j;
}

/** Kvalitetsprofiler och rotmappar för inställningssidan */
export async function options(kind) {
  const [profiles, roots] = await Promise.all([arr(kind, '/qualityprofile'), arr(kind, '/rootfolder')]);
  return { profiles: profiles.map(p => ({ id: p.id, name: p.name })), roots: roots.map(r => ({ path: r.path, free: r.freeSpace })) };
}

/** Skicka en godkänd önskan till Radarr/Sonarr. tvdbOf hämtar TVDB-id från TMDB för serier.
 *  Returnerar { added | already, id } – id är filmens/seriens id i Radarr/Sonarr (sparas med setArrId). */
export async function send(reqRow, tvdbOf) {
  const c = conf(reqRow.kind);
  if (reqRow.kind === 'movie') {
    const m = await arr('movie', `/movie/lookup/tmdb?tmdbId=${+reqRow.tmdb_id}`);
    if (m.id) {
      // Filmen finns i Radarr men är obevakad och saknar fil (t.ex. borttagen av rensningen, server/cleanup.js): bevaka och
      // sök, annars händer ingenting med önskan
      const cur = await arr('movie', `/movie/${+m.id}`).catch(() => m);
      if (cur.hasFile || cur.monitored) return { already: true, id: m.id };
      await arr('movie', '/movie/editor', { method: 'PUT', body: { movieIds: [+m.id], monitored: true } });
      await arr('movie', '/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: [+m.id] } });
      return { added: true, id: m.id, searched: true };
    }
    const profile = c.profile || (await arr('movie', '/qualityprofile'))[0]?.id;
    const root = c.root || (await arr('movie', '/rootfolder'))[0]?.path;
    if (!profile || !root) throw new Error('Välj kvalitetsprofil och rotmapp för Radarr');
    const made = await arr('movie', '/movie', { method: 'POST', body: { ...m, qualityProfileId: profile, rootFolderPath: root, monitored: true, minimumAvailability: 'released', addOptions: { searchForMovie: true } } });
    return { added: true, id: +made?.id || null };
  }
  const tvdb = await tvdbOf(reqRow.tmdb_id);
  if (!tvdb) throw new Error('Serien saknar TVDB-id (krävs av Sonarr)');
  const found = await arr('show', `/series/lookup?term=${encodeURIComponent('tvdb:' + tvdb)}`);
  const s = found[0];
  if (!s) throw new Error('Sonarr hittade inte serien');
  if (s.id) {
    // Serien finns redan i Sonarr men ingen säsong bevakas (t.ex. tillagd utan bevakning): bevaka alla säsonger och sök,
    // så att önskan ger hela säsonger och inte bara enstaka avsnitt
    const cur = await arr('show', `/series/${+s.id}`).catch(() => s);
    if (!needsSeasons(cur)) return { already: true, id: s.id };
    await arr('show', `/series/${+s.id}`, { method: 'PUT', body: { ...cur, monitored: true, seasons: seasonPlan(cur.seasons) } });
    await arr('show', '/command', { method: 'POST', body: { name: 'SeriesSearch', seriesId: +s.id } });
    return { added: true, id: s.id, searched: true };
  }
  const profile = c.profile || (await arr('show', '/qualityprofile'))[0]?.id;
  const root = c.root || (await arr('show', '/rootfolder'))[0]?.path;
  if (!profile || !root) throw new Error('Välj kvalitetsprofil och rotmapp för Sonarr');
  const made = await arr('show', '/series', { method: 'POST', body: { ...s, qualityProfileId: profile, languageProfileId: 1, rootFolderPath: root, monitored: true, seasonFolder: true,
    seasons: seasonPlan(s.seasons), addOptions: { monitor: 'all', searchForMissingEpisodes: true } } });
  return { added: true, id: +made?.id || null };
}
/** Säsongerna som bevakas när en serie önskas: alla vanliga säsonger (inte specialavsnitten, säsong 0) – alltid hela
 *  säsonger, aldrig enstaka avsnitt. Har serien bara specialavsnitt bevakas de. */
export function seasonPlan(seasons) {
  const list = Array.isArray(seasons) ? seasons : [];
  const regular = list.some(x => x.seasonNumber > 0);
  return list.map(x => ({ ...x, monitored: regular ? x.seasonNumber > 0 : true }));
}
/** Behöver en serie som redan finns i Sonarr bevakas för att önskan ska ge något? (serien eller alla säsonger obevakade) */
export const needsSeasons = (series) => !series?.monitored || !(Array.isArray(series.seasons) ? series.seasons : []).some(x => x.monitored && (x.seasonNumber > 0 || !series.seasons.some(y => y.seasonNumber > 0)));

// ---------- rensning av gamla titlar (server/cleanup.js) ----------
// Bara det rensningen behöver: hitta titeln, se vilka filer Radarr/Sonarr hanterar, sök utgåvor (interaktiv sökning,
// ingen nedladdning) och ta bort filerna. Filmen/serien blir kvar i Radarr/Sonarr men obevakad.
const RELEASE_TIMEOUT = 180e3; // en interaktiv sökning frågar alla indexerare och kan ta flera minuter
const arrList = (j) => Array.isArray(j) ? j : Array.isArray(j?.records) ? j.records : [];
/** Filmen i Radarr (TMDB-id, annars sökvägen till filen). null = finns inte där. */
export async function radarrMovie({ tmdbId, path: file }) {
  let m = tmdbId ? arrList(await arr('movie', `/movie?tmdbId=${+tmdbId}`)).find(x => x.tmdbId === +tmdbId) : null;
  if (!m && file) m = arrList(await arr('movie', '/movie')).find(x => under(x.path || x.folderPath, file)) || null;
  return m || null;
}
/** Serien i Sonarr (TMDB-id, TVDB-id eller sökvägen till ett avsnitt). null = finns inte där. */
export async function sonarrSeries({ tmdbId, tvdbId, path: file }) {
  const list = arrList(await arr('show', '/series'));
  return list.find(x => (tmdbId && x.tmdbId === +tmdbId) || (tvdbId && x.tvdbId === +tvdbId)) || (file ? list.find(x => under(x.path, file)) : null) || null;
}
/** Sökvägen (här, efter arr_path_map) till en fil som Radarr/Sonarr hanterar */
export const arrFilePath = (f, folder) => mapPath(f?.path || (folder && f?.relativePath ? path.posix.join(folder, f.relativePath) : null));
/** Avsnittsfilerna för en serie i Sonarr */
export const sonarrEpisodeFiles = async (seriesId) => arrList(await arr('show', `/episodefile?seriesId=${+seriesId}`));
/** Utgåvor som Radarr (film) eller Sonarr (säsong) hittar just nu – interaktiv sökning, inget laddas ner */
export async function releases(kind, { movieId, seriesId, season }) {
  const p = kind === 'movie' ? `/release?movieId=${+movieId}` : `/release?seriesId=${+seriesId}&seasonNumber=${+season}`;
  return arrList(await arr(kind, p, { timeout: RELEASE_TIMEOUT }));
}
/** Ta bort filmens fil i Radarr och sluta bevaka filmen (filmen blir kvar i Radarr) */
export async function deleteMovieFile(movie) {
  await arr('movie', '/movie/editor', { method: 'PUT', body: { movieIds: [+movie.id], monitored: false } });
  const fileId = movie.movieFile?.id || movie.movieFileId;
  if (fileId) await arr('movie', `/moviefile/${+fileId}`, { method: 'DELETE' });
  clearStatusCache();
  return { files: fileId ? 1 : 0 };
}
/** Ta bort en säsongs avsnittsfiler i Sonarr och sluta bevaka säsongen och dess avsnitt (serien blir kvar i Sonarr) */
export async function deleteSeasonFiles(seriesId, season, fileIds) {
  const cur = await arr('show', `/series/${+seriesId}`);
  const seasons = (cur.seasons || []).map(x => x.seasonNumber === +season ? { ...x, monitored: false } : x);
  await arr('show', `/series/${+seriesId}`, { method: 'PUT', body: { ...cur, seasons } });
  const eps = arrList(await arr('show', `/episode?seriesId=${+seriesId}`)).filter(e => e.seasonNumber === +season && e.monitored).map(e => e.id);
  if (eps.length) await arr('show', '/episode/monitor', { method: 'PUT', body: { episodeIds: eps, monitored: false } });
  for (const id of fileIds) await arr('show', `/episodefile/${+id}`, { method: 'DELETE' });
  clearStatusCache();
  return { files: fileIds.length };
}
/** En ny önskan av säsonger som rensningen tagit bort: bevaka dem igen och sök (serien finns kvar i Sonarr) */
export async function restoreSeasons(seriesId, seasonList) {
  const want = new Set(seasonList.map(Number));
  if (!want.size) return { searched: 0 };
  const cur = await arr('show', `/series/${+seriesId}`);
  await arr('show', `/series/${+seriesId}`, { method: 'PUT', body: { ...cur, monitored: true, seasons: (cur.seasons || []).map(x => want.has(x.seasonNumber) ? { ...x, monitored: true } : x) } });
  const eps = arrList(await arr('show', `/episode?seriesId=${+seriesId}`)).filter(e => want.has(e.seasonNumber) && !e.monitored).map(e => e.id);
  if (eps.length) await arr('show', '/episode/monitor', { method: 'PUT', body: { episodeIds: eps, monitored: true } });
  for (const n of want) await arr('show', '/command', { method: 'POST', body: { name: 'SeasonSearch', seriesId: +seriesId, seasonNumber: n } });
  clearStatusCache();
  return { searched: want.size };
}

// ---------- kalender och saknade avsnitt (server/calendar.js) ----------
/** Sonarrs kalender för perioden (YYYY-MM-DD), med serieinformation */
export const sonarrCalendar = (start, end) => arr('show', `/calendar?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}&includeSeries=true&unmonitored=true`);
/**
 * Be Sonarr söka efter avsnitt som saknas. eps = [{ season, episode }]. Serien slås upp på TMDB-id (Sonarr v4)
 * eller TVDB-id (eller sökvägen). Avsnitt som inte bevakas börjar bevakas, annars hoppar Sonarr över dem.
 */
export async function searchEpisodes({ tmdbId, tvdbId, path: file = null }, eps) {
  const all = await arr('show', '/series');
  // file (valfri): en fil i seriens mapp – serien hittas då även på sökvägen (arr_path_map) när TMDB-id saknas
  const s = (Array.isArray(all) ? all : []).find(x => (tmdbId && x.tmdbId === +tmdbId) || (tvdbId && x.tvdbId === +tvdbId)) || (file ? (Array.isArray(all) ? all : []).find(x => under(x.path, file)) : null);
  if (!s) return { notInSonarr: true, searched: 0 };
  const want = new Set(eps.map(e => `${+e.season}:${+e.episode}`));
  const list = await arr('show', `/episode?seriesId=${+s.id}`);
  const hit = (Array.isArray(list) ? list : []).filter(e => want.has(`${e.seasonNumber}:${e.episodeNumber}`) && !e.hasFile);
  if (!hit.length) return { searched: 0 };
  const ids = hit.map(e => e.id);
  const unmon = hit.filter(e => !e.monitored).map(e => e.id);
  if (unmon.length) await arr('show', '/episode/monitor', { method: 'PUT', body: { episodeIds: unmon, monitored: true } });
  await arr('show', '/command', { method: 'POST', body: { name: 'EpisodeSearch', episodeIds: ids } });
  return { searched: ids.length, series: s.title };
}

// ---------- ny version av en fil (hälsokontrollen, server/health.js) ----------
const under = (p, file) => { const m = mapPath(String(p || '').replace(/\/+$/, '')); return !!(m && file && (file === m || file.startsWith(m + '/'))); };
/** Markera den senaste hämtningen som misslyckad (Radarr/Sonarr spärrar då den releasen). Returnerar 1 om något spärrades. */
async function markFailed(kind, p, pick) {
  const h = await arr(kind, p);
  const rows = (Array.isArray(h) ? h : h?.records || []).filter(r => pick(r) && String(r.eventType).toLowerCase() === 'grabbed');
  rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (!rows[0]) return 0;
  await arr(kind, `/history/failed/${+rows[0].id}`, { method: 'POST' });
  return 1;
}
/**
 * Be Radarr/Sonarr söka efter en ny version av en film eller ett avsnitt. Filmen/serien slås upp på TMDB-id (Sonarr v4),
 * TVDB-id eller sökvägen (arr_path_map). blocklist = markera den nuvarande hämtningen som misslyckad först (spärras och
 * hämtas inte igen). Filen tas aldrig bort – Radarr/Sonarr ersätter den bara med en release som profilen godtar.
 */
export async function replaceFile({ kind, tmdbId, tvdbId, path: file, season, episode }, { blocklist = false } = {}) {
  if (kind === 'movie') {
    let list = tmdbId ? await arr('movie', `/movie?tmdbId=${+tmdbId}`) : [];
    let m = (Array.isArray(list) ? list : []).find(x => x.tmdbId === +tmdbId);
    if (!m) { list = await arr('movie', '/movie'); m = (Array.isArray(list) ? list : []).find(x => (tmdbId && x.tmdbId === +tmdbId) || under(x.path || x.folderPath, file)); }
    if (!m) return { notInArr: true };
    const blocked = blocklist ? await markFailed('movie', `/history/movie?movieId=${+m.id}`, () => true) : 0;
    if (!m.monitored) await arr('movie', '/movie/editor', { method: 'PUT', body: { movieIds: [m.id], monitored: true } });
    await arr('movie', '/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: [m.id] } });
    return { searched: 1, title: m.title, blocked };
  }
  const all = await arr('show', '/series');
  const s = (Array.isArray(all) ? all : []).find(x => (tmdbId && x.tmdbId === +tmdbId) || (tvdbId && x.tvdbId === +tvdbId)) || (Array.isArray(all) ? all : []).find(x => under(x.path, file));
  if (!s) return { notInArr: true };
  const eps = await arr('show', `/episode?seriesId=${+s.id}`);
  const ep = (Array.isArray(eps) ? eps : []).find(e => e.seasonNumber === +season && e.episodeNumber === +episode);
  if (!ep) return { notInArr: true, series: s.title };
  const blocked = blocklist ? await markFailed('show', `/history/series?seriesId=${+s.id}`, (r) => r.episodeId === ep.id) : 0;
  if (!ep.monitored) await arr('show', '/episode/monitor', { method: 'PUT', body: { episodeIds: [ep.id], monitored: true } });
  await arr('show', '/command', { method: 'POST', body: { name: 'EpisodeSearch', episodeIds: [ep.id] } });
  return { searched: 1, series: s.title, blocked };
}

// ---------- önskemål ----------
/** Får användaren göra önskemål? (påslaget, inte barnprofil, och Radarr/Sonarr kopplat eller önskemål utan dem tillåtna) */
export const canRequest = (u) => getSetting('requests_enabled', '1') === '1' && u.max_age == null && (configured('movie') || configured('show') || getSetting('requests_without_arr', '1') === '1');
export function create(user, { kind, tmdbId, title, year, poster, overview }) {
  const ex = get('SELECT * FROM requests WHERE kind=? AND tmdb_id=?', kind, tmdbId);
  if (ex) return { row: ex, existing: true };
  const id = Number(run('INSERT INTO requests(user_id,user_name,kind,tmdb_id,title,year,poster,overview,created) VALUES(?,?,?,?,?,?,?,?,?)',
    user.id, user.name, kind, tmdbId, String(title).slice(0, 200), year || null, poster || null, String(overview || '').slice(0, 500), now()).lastInsertRowid);
  return { row: get('SELECT * FROM requests WHERE id=?', id), existing: false };
}
export const setStatus = (id, status, note = null) => run('UPDATE requests SET status=?, note=?, updated=? WHERE id=?', status, note, now(), id);
export const setArrId = (id, arrId) => { if (+arrId > 0) run('UPDATE requests SET arr_id=? WHERE id=?', +arrId, id); };

// ---------- push till den som önskade ----------
// Appen får en notis när önskan godkänns (eller avböjs), när nedladdningen har börjat och när filmen/serien finns att
// titta på. Varje steg skickas högst en gång per önskan (kolumnen pushed). Ingen push när den som önskade själv
// godkände (administratör eller betrodd – actor). Bara titeln skickas, aldrig något annat om önskan.
const PUSH = {
  approved: (t) => ({ title: msg('Din önskan är godkänd'), body: msg('{title} ska laddas ner. Du får en notis när den finns att titta på.', { title: t }) }),
  declined: (t) => ({ title: msg('Din önskan blev inte av'), body: msg('{title} läggs inte till just nu. Öppna Önska för att se varför.', { title: t }) }),
  downloading: (t) => ({ title: msg('Nedladdningen har börjat'), body: msg('{title} har hittats och laddas ner nu.', { title: t }) }),
  available: (t) => ({ title: msg('Finns nu att titta på'), body: msg('{title} som du önskade finns nu i biblioteket.', { title: t }) }),
};
/** Ett push-meddelande för ett steg (null = okänt steg). Ren funktion, testas i test/request-push.test.js. */
export function requestPushMessage(r, step) {
  const f = PUSH[step]; if (!f || !r) return null;
  const title = `${r.title}${r.year ? ` (${r.year})` : ''}`;
  return { ...f(title), data: { kind: 'request', id: r.id }, collapseId: `request-${r.id}-${step}`, threadId: 'requests' };
}
/** Skicka steget till den som önskade, en gång. Returnerar true om det skickades (eller köades). */
export function pushRequester(r, step, { actor = null } = {}) {
  if (!r?.user_id || (actor != null && actor === r.user_id)) return false;
  const row = get('SELECT pushed FROM requests WHERE id=?', r.id);
  const done = new Set(String(row?.pushed || '').split(',').filter(Boolean));
  if (!row || done.has(step)) return false;
  // Ett senare steg ersätter ett tidigare som inte hunnit skickas (godkänd → laddas ner → finns)
  done.add(step);
  run('UPDATE requests SET pushed=? WHERE id=?', [...done].join(','), r.id);
  const m = requestPushMessage(r, step);
  if (m && get('SELECT 1 AS x FROM push_devices WHERE user_id=? LIMIT 1', r.user_id)) {
    pushToUser(r.user_id, m).then((res) => { if (res?.sent > 0) markDelivered(r.id, step); }).catch((e) => console.warn('[arr] push:', e.message));
  }
  return true;
}
function markDelivered(id, step) {
  const s = new Set(String(get('SELECT delivered FROM requests WHERE id=?', id)?.delivered || '').split(',').filter(Boolean));
  s.add(step); run('UPDATE requests SET delivered=? WHERE id=?', [...s].join(','), id);
}
const list = (s) => String(s || '').split(',').filter(Boolean);
/** För appen: stegen som hänt (steps) och de som redan nått fram med push (pushed). Appen notifierar resten själv. */
export const stepsOf = (r) => ({ steps: list(r.pushed), pushed: list(r.delivered) });

/** Efter skanning: markera önskemål som finns i biblioteket */
export function markAvailable() {
  for (const r of all("SELECT * FROM requests WHERE status IN ('pending','approved','sent')")) {
    const hit = get('SELECT id FROM items WHERE tmdb_id=? AND kind=?', r.tmdb_id, r.kind);
    if (hit) {
      setStatus(r.id, 'available');
      const title = `${r.title}${r.year ? ` (${r.year})` : ''}`;
      notify('request', msg('Finns nu att titta på'), msg('{title} som {name} önskade finns nu i biblioteket.', { title, name: r.user_name || msg('någon') }));
      // Den som önskade får en egen notis (ntfy/webhook under Mitt konto), om hen har en notisadress
      if (r.user_id) notifyUser(r.user_id, msg('Finns nu att titta på'), msg('{title} som du önskade finns nu i biblioteket.', { title }));
      pushRequester(r, 'available');
      // E-post till den som önskade (valfritt, email.js) – med affisch och länk till titeln
      if (r.user_id) mailRequestDone(r.user_id, { title, itemId: hit.id, what: 'watch' }).catch(e => console.warn('[arr] e-post:', e.message));
    }
  }
}

// ---------- nedladdningsstatus (kön i Radarr/Sonarr) ----------
// Hämtas när någon tittar på önskningarna (cache 15 s, samma svar till alla) och av en lätt bakgrundskontroll
// (watch) var 90:e sekund så länge det finns önskningar som är skickade men inte finns i biblioteket än.
// Tolkningen av köposterna är rena funktioner i arrqueue.js (används även för musik).
const TTL = 15e3, STATUS_TIMEOUT = 8000, SEARCH_GRACE = 120, SHOW_DAYS = 14;
const cache = new Map(); // nyckel → { p: Promise, until }
function cached(key, fn, ttl = TTL) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.p;
  if (cache.size > 300) for (const [k, v] of cache) if (v.until <= Date.now()) cache.delete(k);
  const p = fn();
  p.catch(() => {}); // ett fel cachas också (15 s) – en Radarr som inte svarar frågas inte om och om igen
  cache.set(key, { p, until: Date.now() + ttl });
  return p;
}
/** Töm statuscachen (test, och efter att en önskan skickats) */
export const clearStatusCache = () => cache.clear();
const svc = (kind) => kind === 'movie' ? 'Radarr' : 'Sonarr';
const queueOf = (kind) => cached('q:' + kind, async () => {
  const j = await arr(kind, kind === 'movie' ? '/queue?page=1&pageSize=500&includeUnknownMovieItems=false&includeMovie=false'
    : '/queue?page=1&pageSize=1000&includeUnknownSeriesItems=false&includeSeries=false&includeEpisode=false', { timeout: STATUS_TIMEOUT });
  return Array.isArray(j) ? j : Array.isArray(j?.records) ? j.records : [];
});
const commandsOf = (kind) => cached('c:' + kind, () => arr(kind, '/command', { timeout: STATUS_TIMEOUT }).then(j => Array.isArray(j) ? j : []).catch(() => []));
// Filmen/serien i *arr (null = finns inte där)
const detailOf = (kind, id) => cached(`i:${kind}:${id}`, () => arr(kind, `/${kind === 'movie' ? 'movie' : 'series'}/${+id}`, { timeout: STATUS_TIMEOUT })
  .catch(e => { if (e.status === 404) return null; throw e; }));
// Äldre önskningar saknar arr_id: slå upp det på TMDB-id
async function resolveArrId(r) {
  if (r.kind === 'movie') {
    const list = await arr('movie', `/movie?tmdbId=${+r.tmdb_id}`, { timeout: STATUS_TIMEOUT });
    return (Array.isArray(list) ? list : []).find(x => x.tmdbId === +r.tmdb_id)?.id || null;
  }
  const list = await cached('all:show', () => arr('show', '/series', { timeout: STATUS_TIMEOUT }), 60e3);
  return (Array.isArray(list) ? list : []).find(x => x.tmdbId === +r.tmdb_id)?.id || null;
}
/** Önskningar som har en status att visa: skickade, och serier som finns men kan ha avsnitt kvar (14 dagar) */
export const tracked = (r) => configured(r.kind) && (r.status === 'sent'
  || (r.status === 'available' && r.kind === 'show' && now() - (r.updated || r.created) < SHOW_DAYS * 86400));

/**
 * Nedladdningsstatus för önskningar (rader ur requests). Returnerar Map(id → status) med arrqueue.itemStatus()s fält och
 * service ('Radarr'/'Sonarr'), libraryId (titeln i biblioteket, null om den inte finns), seasons (serier:
 * [{ season, have, total, downloading }]) och path (mappen i *arr, bara för servern). state 'offline' = *arr svarar inte.
 */
export async function progress(rows, nowMs = Date.now()) {
  const out = new Map();
  for (const kind of ['movie', 'show']) {
    const list = rows.filter(r => r.kind === kind && tracked(r)).slice(0, 60);
    if (!list.length) continue;
    let queue, commands;
    try { [queue, commands] = await Promise.all([queueOf(kind), commandsOf(kind)]); }
    catch (e) { for (const r of list) out.set(r.id, { state: 'offline', service: svc(kind), libraryId: libraryIdOf(r) }); continue; }
    await Promise.all(list.map(async (r) => {
      try {
        let id = r.arr_id;
        if (!id) { id = await resolveArrId(r); if (id) { setArrId(r.id, id); r.arr_id = id; } }
        const it = id ? await detailOf(kind, id) : null;
        const libraryId = libraryIdOf(r);
        const recent = r.status === 'sent' && nowMs / 1000 - (r.updated || r.created) < SEARCH_GRACE;
        if (kind === 'movie') {
          const st = itemStatus({ exists: !!it, inLibrary: !!libraryId, released: it?.isAvailable !== false, have: it?.hasFile ? 1 : 0, total: 1,
            queue: it ? queue.filter(q => q.movieId === it.id) : [], searching: recent || (!!it && isSearching(commands, b => (b.movieIds || []).includes(it.id))) }, nowMs);
          out.set(r.id, { ...st, service: 'Radarr', libraryId, path: it?.path || it?.folderName || null });
          return;
        }
        const q = it ? queue.filter(x => x.seriesId === it.id) : [];
        const stats = it?.statistics || {};
        const st = itemStatus({ exists: !!it, inLibrary: !!libraryId, released: (stats.episodeCount || 0) > 0, have: stats.episodeFileCount || 0, total: stats.episodeCount || 0,
          queue: q, searching: recent || (!!it && isSearching(commands, b => b.seriesId === it.id)) }, nowMs);
        const seasonOf = (x) => x.seasonNumber ?? x.episode?.seasonNumber;
        const seasons = (it?.seasons || []).filter(s => s.seasonNumber > 0 && s.statistics?.episodeCount > 0)
          .map(s => ({ season: s.seasonNumber, have: s.statistics.episodeFileCount || 0, total: s.statistics.episodeCount, downloading: q.filter(x => seasonOf(x) === s.seasonNumber).length }));
        out.set(r.id, { ...st, service: 'Sonarr', libraryId, seasons, path: it?.path || null });
      } catch { out.set(r.id, { state: 'offline', service: svc(kind), libraryId: libraryIdOf(r) }); }
    }));
  }
  return out;
}
const libraryIdOf = (r) => get('SELECT id FROM items WHERE tmdb_id=? AND kind=? AND version_of IS NULL', r.tmdb_id, r.kind)?.id || null;

// Bakgrundskontrollen: håller cachen varm och skannar biblioteket när *arr har filen men webhooken inte hörts av
// (t.ex. när den inte är inställd). Högst en skanning per önskan och 10 minuter.
const scanned = new Map();
export async function watchOnce(onFile) {
  const rows = all("SELECT * FROM requests WHERE status='sent' ORDER BY id DESC LIMIT 60");
  if (!rows.some(tracked)) return 0;
  const dl = await progress(rows);
  let n = 0;
  for (const r of rows) {
    const d = dl.get(r.id);
    // Hittad och laddas ner (eller redan klar och importeras): en push till den som önskade
    if (d && ['downloading', 'importing'].includes(d.state) && !d.libraryId) pushRequester(r, 'downloading');
    if (!d || d.libraryId || !(d.have > 0) || (scanned.get(r.id) || 0) > Date.now()) continue;
    scanned.set(r.id, Date.now() + 600e3);
    n++;
    try { await onFile(mapPath(d.path), r); } catch (e) { console.warn('[arr] skanning efter nedladdning:', e.message); }
  }
  return n;
}
let watchTimer = null;
/** Starta bakgrundskontrollen (var 90:e sekund). onFile(sökväg, önskan) skannar biblioteket. */
export function startWatch(onFile, ms = 90e3) {
  if (watchTimer) return;
  watchTimer = setInterval(() => { watchOnce(onFile).catch(() => {}); }, ms);
  watchTimer.unref?.();
}
