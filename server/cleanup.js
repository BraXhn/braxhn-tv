// Rensning: filmer och säsonger som ingen tittat på på länge tas bort – men bara om Radarr/Sonarr kan ladda ner dem igen.
//
// Avstängt som standard (Administration → Rensning). Ordningen varje körning (runOnce):
//   1. refresh(): listan Raderas snart räknas om ur databasen (candidates). En titel kommer med när ingen profil tittat
//      på den (uppspelning, framsteg, sedd-markering – även Trakt-import och nedladdat för offline) på `months` månader,
//      räknat från när den lades till om den aldrig setts, och den lades till för minst `minAddedMonths` månader sedan.
//      Undantagen (protections) kommer aldrig med: Min lista, påbörjade (Fortsätt titta), egna betyg och omdömen, följda
//      serier, skyddade egna samlingar, Behåll alltid, önskade de senaste `months` månaderna, sparade offline, säsong 0
//      och den senaste säsongen av en serie som inte är avslutad. Serier rensas bara säsong för säsong.
//   2. check(): Radarr/Sonarr kontrollerar varje titel nära inpå raderingen: titeln ska finnas där, alla filer i
//      biblioteket ska vara filer som de hanterar, och en interaktiv sökning (inget laddas ner) ska ge minst
//      `minReleases` utgåvor som de själva godkänner (torrent med minst `minSeeders` delare). Resultatet sparas.
//      Allt som inte kan kontrolleras (inte kopplat, fel, saknas, för få utgåvor) blir "kan inte laddas ner igen" och
//      raderas aldrig.
//   3. Bara i läget "Radera" (mode 'delete'): titlar som stått i listan i minst `noticeDays` dagar och har en lyckad
//      kontroll från det senaste dygnet tas bort via Radarr/Sonarr (filen raderas, titeln blir kvar där men obevakad),
//      högst `maxPerDay` per dygn. Varje radering ger en rad i säkerhetsloggen och en rad i deleted_titles.
//      Skanningen tar sedan bort titeln ur biblioteket.
// En ny önskan av en titel (eller säsong) i deleted_titles godkänns direkt (returningFor, routes/integrations.js).
import fs from 'node:fs';
import path from 'node:path';
import { db, get, all, run, tx, now, getSetting, setSetting, CACHE } from './db.js';
import * as arr from './arr.js';
import { notify } from './notify.js';
import { msg, tr, trMessage } from './i18n.js';

// Texter som sparas i databasen skrivs på svenska och översätts när de visas (trMessage)
const sv = (key, vars) => tr('sv', key, vars);
import * as webhooks from './webhooks.js';
import { audit } from './auth.js';

db.exec(`CREATE TABLE IF NOT EXISTS cleanup_list(key TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('movie','season')),
  item_id INTEGER NOT NULL, season INTEGER, library_id INTEGER, tmdb_id INTEGER, title TEXT NOT NULL, year INTEGER, size INTEGER,
  added INTEGER, last_seen INTEGER, first_listed INTEGER NOT NULL, checked INTEGER, releases INTEGER, check_ok INTEGER NOT NULL DEFAULT 0,
  check_note TEXT, arr_id INTEGER);
CREATE TABLE IF NOT EXISTS cleanup_keep(item_id INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deleted_titles(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('movie','show')), tmdb_id INTEGER,
  tvdb_id INTEGER, title TEXT NOT NULL, year INTEGER, seasons TEXT, size INTEGER, library_id INTEGER, age INTEGER,
  deleted_at INTEGER NOT NULL, reason TEXT, releases INTEGER, restored INTEGER);
CREATE INDEX IF NOT EXISTS deleted_titles_tmdb ON deleted_titles(kind, tmdb_id);`);
// Egna samlingar som administratören skyddar mot rensningen
if (!all('PRAGMA table_info(custom_collections)').some(c => c.name === 'cleanup_protect')) db.exec('ALTER TABLE custom_collections ADD COLUMN cleanup_protect INTEGER NOT NULL DEFAULT 0');
// Önskningar som godkändes direkt för att titeln fanns här förut
if (!all('PRAGMA table_info(requests)').some(c => c.name === 'came_back')) db.exec('ALTER TABLE requests ADD COLUMN came_back INTEGER');

// ---------- inställningar ----------
export const DEFAULTS = Object.freeze({ enabled: false, mode: 'preview', months: 12, minAddedMonths: 6, libraries: null, movies: true, shows: true,
  minReleases: 3, minSeeders: 5, noticeDays: 14, maxPerDay: 5 });
const LIMITS = { months: [6, 36], minAddedMonths: [1, 60], minReleases: [1, 20], minSeeders: [1, 100], noticeDays: [3, 90], maxPerDay: [1, 50] };
const clamp = (v, [lo, hi], d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
/** Inställningarna med standardvärden (sparas som JSON i settings.cleanup) */
export function settings() {
  let s = {};
  try { s = JSON.parse(getSetting('cleanup', '{}')) || {}; } catch {}
  return normalize({ ...DEFAULTS, ...s });
}
function normalize(s) {
  const o = { ...DEFAULTS };
  o.enabled = s.enabled === true;
  o.mode = s.mode === 'delete' ? 'delete' : 'preview';
  for (const k of Object.keys(LIMITS)) o[k] = clamp(s[k], LIMITS[k], DEFAULTS[k]);
  o.movies = s.movies !== false; o.shows = s.shows !== false;
  o.libraries = Array.isArray(s.libraries) ? [...new Set(s.libraries.map(Number).filter(n => n > 0))].slice(0, 200) : null;
  return o;
}
/** Spara ändrade inställningar. Första gången funktionen slås på blir läget alltid "Bara visa". */
export function save(patch) {
  const cur = settings();
  const next = normalize({ ...cur, ...patch });
  if (next.enabled && getSetting('cleanup_ever_enabled', '0') !== '1') { next.mode = 'preview'; setSetting('cleanup_ever_enabled', '1'); }
  setSetting('cleanup', JSON.stringify(next));
  return next;
}

// ---------- tid ----------
/** Samma klockslag n kalendermånader tidigare i serverns tidszon (31 mars − 1 månad = 28/29 februari). Millisekunder. */
export function monthsBefore(ms, n) {
  const d = new Date(ms), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}
const DAY = 86400;
const day = (sec) => new Date(sec * 1000).toLocaleDateString('sv-SE'); // YYYY-MM-DD i serverns tidszon
const CHECK_FRESH = DAY; // en kontroll gäller ett dygn för radering

// ---------- urvalet ----------
/** Id:n för titlar som är sparade för offline-uppspelning just nu (filer <id>-… i cachen, server/offline.js) */
function offlineIds() {
  const out = new Set();
  try { for (const f of fs.readdirSync(path.join(CACHE, 'offline'))) { const m = /^(\d+)-/.exec(f); if (m) out.add(+m[1]); } } catch {}
  return out;
}
/** Titlar (filmer och serier, huvudraderna) som aldrig får rensas, med orsaken. Map(item_id → orsak) */
export function protections(cutoff) {
  const p = new Map();
  const add = (id, why) => { if (id && !p.has(id)) p.set(id, why); };
  // Raden → filmens huvudrad eller serien
  const mainOf = `CASE WHEN i.kind='episode' THEN i.parent_id ELSE COALESCE(i.version_of, i.id) END`;
  for (const r of all(`SELECT DISTINCT ${mainOf} AS m FROM watchlist w JOIN items i ON i.id=w.item_id`)) add(r.m, 'watchlist');
  for (const r of all(`SELECT DISTINCT ${mainOf} AS m FROM progress x JOIN items i ON i.id=x.item_id WHERE x.position > 0 AND x.watched=0`)) add(r.m, 'continue');
  for (const r of all(`SELECT DISTINCT ${mainOf} AS m FROM item_ratings x JOIN items i ON i.id=x.item_id`)) add(r.m, 'rating');
  try { for (const r of all(`SELECT DISTINCT ${mainOf} AS m FROM reviews x JOIN items i ON i.id=x.item_id`)) add(r.m, 'rating'); } catch {}
  try { for (const r of all('SELECT DISTINCT show_id AS m FROM follows WHERE active=1 AND auto=0')) add(r.m, 'follow'); } catch {}
  for (const r of all(`SELECT DISTINCT ${mainOf} AS m FROM custom_collection_items ci JOIN custom_collections c ON c.id=ci.collection_id
    JOIN items i ON i.id=ci.item_id WHERE c.cleanup_protect=1`)) add(r.m, 'collection');
  for (const r of all('SELECT item_id AS m FROM cleanup_keep')) add(r.m, 'keep');
  for (const r of all(`SELECT i.id AS m FROM requests q JOIN items i ON i.tmdb_id=q.tmdb_id AND i.kind=q.kind AND i.version_of IS NULL WHERE q.created >= ?`, cutoff)) add(r.m, 'requested');
  const off = offlineIds();
  if (off.size) for (const r of all(`SELECT ${mainOf} AS m, i.id FROM items i WHERE i.id IN (SELECT value FROM json_each(?))`, JSON.stringify([...off]))) add(r.m, 'offline');
  return p;
}
/** Senaste tittandet: Map(filmens huvudrad → sekunder) och Map("serie:säsong" → sekunder). Uppspelningar och framsteg
 *  (som också sätts av sedd-markeringar, Trakt-synk, importer och uppspelning utan nät när den lämnas in). */
export function lastSeen() {
  const movies = new Map(), seasons = new Map();
  const bump = (m, k, t) => { if (k != null && t && !(m.get(k) >= t)) m.set(k, t); };
  for (const [tbl, col] of [['plays', 'ts'], ['progress', 'updated']]) {
    for (const r of all(`SELECT COALESCE(i.version_of, i.id) AS k, MAX(x.${col}) AS t FROM ${tbl} x JOIN items i ON i.id=x.item_id WHERE i.kind='movie' GROUP BY k`)) bump(movies, r.k, r.t);
    for (const r of all(`SELECT i.parent_id AS s, i.season AS n, MAX(x.${col}) AS t FROM ${tbl} x JOIN items i ON i.id=x.item_id WHERE i.kind='episode' GROUP BY s, n`)) bump(seasons, `${r.s}:${r.n}`, r.t);
  }
  // Historiken har en kopia av serie och säsong: tittande på en fil som sedan bytts ut räknas också
  for (const r of all('SELECT show_id AS s, season AS n, MAX(ts) AS t FROM plays WHERE show_id IS NOT NULL AND season IS NOT NULL GROUP BY s, n')) bump(seasons, `${r.s}:${r.n}`, r.t);
  return { movies, seasons };
}
const ENDED = /^(ended|canceled|cancelled)$/i;
/**
 * Titlarna som ska stå i listan Raderas snart just nu (rent urval ur databasen, inget mot Radarr/Sonarr).
 * nowSec = tiden i sekunder. Returnerar [{ key, kind: 'movie'|'season', item_id, season, library_id, tmdb_id, title, year, size, added, last_seen }]
 */
export function candidates(s = settings(), nowSec = now()) {
  const ms = nowSec * 1000;
  const idleBefore = Math.floor(monthsBefore(ms, s.months) / 1000), addedBefore = Math.floor(monthsBefore(ms, s.minAddedMonths) / 1000);
  let libs = all("SELECT id, type FROM libraries WHERE type IN ('movie','show') AND COALESCE(home_video,0)=0");
  if (s.libraries) libs = libs.filter(l => s.libraries.includes(l.id));
  const movieLibs = s.movies ? libs.filter(l => l.type === 'movie').map(l => l.id) : [];
  const showLibs = s.shows ? libs.filter(l => l.type === 'show').map(l => l.id) : [];
  if (!movieLibs.length && !showLibs.length) return [];
  const guard = protections(idleBefore), seen = lastSeen();
  const out = [];
  const old = (last, added) => Math.max(last || 0, added || 0) < idleBefore && (added || 0) < addedBefore;
  if (movieLibs.length) {
    for (const m of all(`SELECT id, library_id, tmdb_id, title, year, added, (size + COALESCE((SELECT SUM(v.size) FROM items v WHERE v.version_of=items.id),0)) AS size
      FROM items WHERE kind='movie' AND version_of IS NULL AND missing_since IS NULL AND library_id IN (SELECT value FROM json_each(?))`, JSON.stringify(movieLibs))) {
      if (guard.has(m.id)) continue;
      const last = seen.movies.get(m.id) || null;
      if (!old(last, m.added)) continue;
      out.push({ key: `m:${m.id}`, kind: 'movie', item_id: m.id, season: null, library_id: m.library_id, tmdb_id: m.tmdb_id, title: m.title, year: m.year, size: m.size || 0, added: m.added, last_seen: last });
    }
  }
  if (showLibs.length) {
    const shows = all(`SELECT s.id, s.library_id, s.tmdb_id, s.title, s.year, c.status FROM items s LEFT JOIN calendar_shows c ON c.show_id=s.id
      WHERE s.kind='show' AND s.missing_since IS NULL AND s.library_id IN (SELECT value FROM json_each(?))`, JSON.stringify(showLibs));
    for (const sh of shows) {
      if (guard.has(sh.id)) continue;
      const rows = all(`SELECT season, MAX(added) AS added, SUM(size) AS size, COUNT(*) AS n FROM items WHERE parent_id=? AND kind='episode' AND missing_since IS NULL
        AND version_of IS NULL AND season IS NOT NULL GROUP BY season ORDER BY season`, sh.id);
      const latest = Math.max(0, ...rows.map(r => r.season));
      for (const r of rows) {
        if (r.season <= 0) continue; // specialavsnitt rensas aldrig
        // Den senaste säsongen av en serie som inte är avslutad (eller där vi inte vet) rensas aldrig
        if (r.season === latest && !ENDED.test(sh.status || '')) continue;
        const last = seen.seasons.get(`${sh.id}:${r.season}`) || null;
        if (!old(last, r.added)) continue;
        out.push({ key: `s:${sh.id}:${r.season}`, kind: 'season', item_id: sh.id, season: r.season, library_id: sh.library_id, tmdb_id: sh.tmdb_id,
          title: sh.title, year: sh.year, size: r.size || 0, added: r.added, last_seen: last });
      }
    }
  }
  return out;
}

// ---------- kontrollen mot Radarr/Sonarr ----------
// Avvisningar som bara beror på att filen redan finns (Radarr/Sonarr godtar ingen utgåva som inte är bättre än den
// befintliga filen). När filen är borttagen gäller de inte – utgåvan räknas som godkänd.
const BECAUSE_FILE = /existing (movie |episode )?file|equal or higher (preference|quality)|cutoff (has )?(already )?(been )?met|already meets cutoff|not an upgrade/i;
const reasonText = (r) => typeof r === 'string' ? r : String(r?.reason || r?.message || '');
/** Räknas utgåvan? Godkänd av Radarr/Sonarr (eller bara avvisad för att filen redan finns), torrent med minst minSeeders
 *  delare och, för en säsong, ett helt säsongspaket. Ren funktion. */
export function usableRelease(rel, { minSeeders = DEFAULTS.minSeeders, season = false } = {}) {
  if (!rel || typeof rel !== 'object') return false;
  const rej = Array.isArray(rel.rejections) ? rel.rejections.map(reasonText) : [];
  if (rel.rejected && !(rej.length && rej.every(r => BECAUSE_FILE.test(r)))) return false;
  if (!rel.rejected && rej.some(r => !BECAUSE_FILE.test(r))) return false;
  if (String(rel.protocol || '').toLowerCase() === 'torrent' && !(+rel.seeders >= minSeeders)) return false;
  if (season && rel.fullSeason !== true) return false;
  return true;
}
const svc = (kind) => kind === 'movie' ? 'Radarr' : 'Sonarr';
/**
 * Kan titeln laddas ner igen? Returnerar { ok, releases, note, arrId, plan } – plan är det radering behöver
 * (filmen i Radarr, eller seriens id och avsnittsfilernas id i Sonarr). ok=false för allt som inte kan kontrolleras.
 */
export async function checkEntry(e, s = settings()) {
  const kind = e.kind === 'movie' ? 'movie' : 'show';
  if (!arr.configured(kind)) return { ok: false, releases: null, note: sv('{svc} är inte kopplat', { svc: svc(kind) }) };
  try {
    if (e.kind === 'movie') {
      const files = all('SELECT path FROM items WHERE (id=? OR version_of=?) AND missing_since IS NULL', e.item_id, e.item_id).map(r => r.path).filter(Boolean);
      const m = await arr.radarrMovie({ tmdbId: e.tmdb_id, path: files[0] });
      if (!m) return { ok: false, releases: null, note: sv('Filmen finns inte i Radarr') };
      const managed = m.hasFile && m.movieFile ? arr.arrFilePath(m.movieFile, m.path) : null;
      if (!managed || files.length !== 1 || files[0] !== managed) return { ok: false, releases: null, arrId: m.id, note: sv('Filen hanteras inte av Radarr') };
      const list = await arr.releases('movie', { movieId: m.id });
      const n = list.filter(r => usableRelease(r, { minSeeders: s.minSeeders })).length;
      if (n < s.minReleases) return { ok: false, releases: n, arrId: m.id, note: sv('För få utgåvor ({n} av {min})', { n, min: s.minReleases }) };
      return { ok: true, releases: n, arrId: m.id, note: null, plan: { movie: m } };
    }
    const eps = all('SELECT path FROM items WHERE parent_id=? AND kind=\'episode\' AND season=? AND missing_since IS NULL', e.item_id, e.season).map(r => r.path).filter(Boolean);
    const show = get('SELECT tmdb_id FROM items WHERE id=?', e.item_id);
    const series = await arr.sonarrSeries({ tmdbId: show?.tmdb_id, path: eps[0] });
    if (!series) return { ok: false, releases: null, note: sv('Serien finns inte i Sonarr') };
    const latest = Math.max(0, ...(series.seasons || []).filter(x => (x.statistics?.totalEpisodeCount ?? x.statistics?.episodeCount ?? 1) > 0).map(x => x.seasonNumber));
    if (+e.season >= latest && !ENDED.test(series.status || '')) return { ok: false, releases: null, arrId: series.id, note: sv('Senaste säsongen av en serie som fortfarande får nya avsnitt') };
    const files = (await arr.sonarrEpisodeFiles(series.id)).filter(f => f.seasonNumber === +e.season);
    const byPath = new Map(files.map(f => [arr.arrFilePath(f, series.path), f.id]));
    if (!eps.length || eps.some(p => !byPath.has(p))) return { ok: false, releases: null, arrId: series.id, note: sv('Alla avsnitt hanteras inte av Sonarr') };
    const list = await arr.releases('show', { seriesId: series.id, season: e.season });
    const n = list.filter(r => usableRelease(r, { minSeeders: s.minSeeders, season: true })).length;
    if (n < s.minReleases) return { ok: false, releases: n, arrId: series.id, note: sv('För få utgåvor ({n} av {min})', { n, min: s.minReleases }) };
    return { ok: true, releases: n, arrId: series.id, note: null, plan: { series, fileIds: [...new Set(eps.map(p => byPath.get(p)))] } };
  } catch (err) {
    return { ok: false, releases: null, note: sv('Kunde inte fråga {svc}: {error}', { svc: svc(kind), error: String(err.message || err).slice(0, 160) }) };
  }
}

// ---------- listan ----------
/** Räkna om listan. Nya titlar får first_listed = nu (varseltiden börjar), titlar som inte längre ska med tas bort. */
export function refresh(s = settings(), nowSec = now()) {
  const want = s.enabled ? candidates(s, nowSec) : [];
  const keys = new Set(want.map(x => x.key));
  const have = new Set(all('SELECT key FROM cleanup_list').map(r => r.key));
  const added = [];
  tx(() => {
    for (const k of have) if (!keys.has(k)) run('DELETE FROM cleanup_list WHERE key=?', k);
    for (const x of want) {
      if (have.has(x.key)) run('UPDATE cleanup_list SET title=?, year=?, size=?, added=?, last_seen=?, library_id=?, tmdb_id=? WHERE key=?', x.title, x.year, x.size, x.added, x.last_seen, x.library_id, x.tmdb_id, x.key);
      else {
        run(`INSERT INTO cleanup_list(key,kind,item_id,season,library_id,tmdb_id,title,year,size,added,last_seen,first_listed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          x.key, x.kind, x.item_id, x.season, x.library_id, x.tmdb_id, x.title, x.year, x.size, x.added, x.last_seen, nowSec);
        added.push(x);
      }
    }
  });
  if (added.length) announce('listed', added, s);
  return { total: want.length, added };
}
const label = (x) => `${x.title}${x.year ? ` (${x.year})` : ''}${x.kind === 'season' ? ` – ${sv('säsong {n}', { n: x.season })}` : ''}`;
/** Krokar för andra kanaler (e-post kommer på en egen gren): hooks.listed / hooks.deleted får (titlar, inställningar) */
export const hooks = { listed: [], deleted: [] };
function announce(what, list, s) {
  const names = list.slice(0, 5).map(label).join(', ') + (list.length > 5 ? ` … (+${list.length - 5})` : '');
  if (what === 'listed') notify('cleanup', msg('Raderas snart'), msg('{n} titlar har kommit med i listan Raderas snart: {names}. Öppna Administration → Rensning för att trycka Behåll på det du vill spara.', { n: list.length, names }), { key: 'cleanup-listed', minInterval: 3600 }).catch(() => {});
  else notify('cleanup', msg('Titlar raderade'), msg('{n} titlar som ingen tittat på har raderats: {names}. De godkänns direkt om någon önskar dem igen.', { n: list.length, names })).catch(() => {});
  webhooks.emit('library.cleanup', { action: what, mode: s.mode, titles: list.map(x => ({ kind: x.kind, title: x.title, year: x.year, season: x.season ?? null, tmdbId: x.tmdb_id ?? null, size: x.size ?? null })) });
  for (const h of hooks[what] || []) { try { h(list, s); } catch (e) { console.warn('[cleanup] krok:', e.message); } }
}

/** Raden i listan som den visas i Administration */
export function shape(r, s = settings(), lang = 'sv') {
  const lib = get('SELECT name FROM libraries WHERE id=?', r.library_id);
  return { key: r.key, kind: r.kind, itemId: r.item_id, season: r.season, title: r.title, year: r.year, size: r.size, added: r.added, lastSeen: r.last_seen,
    library: lib?.name || null, firstListed: r.first_listed, deleteFrom: r.first_listed + s.noticeDays * DAY, checked: r.checked, releases: r.releases,
    canRedownload: !!r.check_ok, note: r.check_note ? trMessage(lang, r.check_note) : null };
}
export const list = () => all('SELECT * FROM cleanup_list ORDER BY first_listed, title, season');

// ---------- radering ----------
/** Ta bort en titel (en rad ur listan) via Radarr/Sonarr. plan från checkEntry. */
async function remove(e, plan, deps, nowSec) {
  let tvdb = null, age = null;
  if (e.kind === 'movie') { await arr.deleteMovieFile(plan.movie); age = get('SELECT age FROM items WHERE id=?', e.item_id)?.age ?? null; }
  else { await arr.deleteSeasonFiles(plan.series.id, e.season, plan.fileIds); tvdb = plan.series.tvdbId || null; age = get('SELECT age FROM items WHERE id=?', e.item_id)?.age ?? null; }
  const rows = e.kind === 'movie' ? all('SELECT id, path FROM items WHERE (id=? OR version_of=?) AND missing_since IS NULL', e.item_id, e.item_id)
    : all("SELECT id, path FROM items WHERE parent_id=? AND kind='episode' AND season=? AND missing_since IS NULL", e.item_id, e.season);
  // Filerna är borta: skanningen tar bort raderna direkt i stället för att vänta (som för en disk som saknas en stund)
  const gone = rows.filter(r => r.path && !fs.existsSync(r.path));
  const longAgo = nowSec - 3650 * DAY;
  for (const r of gone) run('UPDATE items SET missing_since=? WHERE id=?', longAgo, r.id);
  const reason = e.last_seen ? sv('Ingen har tittat sedan {date}', { date: day(e.last_seen) })
    : sv('Aldrig sedd, tillagd {date}', { date: day(e.added || 0) });
  run('INSERT INTO deleted_titles(kind,tmdb_id,tvdb_id,title,year,seasons,size,library_id,age,deleted_at,reason,releases) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    e.kind === 'movie' ? 'movie' : 'show', e.tmdb_id, tvdb, e.title, e.year, e.kind === 'season' ? String(e.season) : null, e.size, e.library_id, age, nowSec,
    reason, e.releases ?? null);
  run('DELETE FROM cleanup_list WHERE key=?', e.key);
  audit('cleanup_deleted', { detail: `${label(e)} · ${Math.round((e.size || 0) / 1e9 * 10) / 10} GB` });
  if (gone.length < rows.length) console.warn(`[cleanup] ${label(e)}: ${rows.length - gone.length} filer finns kvar efter raderingen i ${svc(e.kind === 'movie' ? 'movie' : 'show')}`);
  try { deps.scan?.(e.library_id); } catch (err) { console.warn('[cleanup] skanning:', err.message); }
}
/** Raderade de senaste 24 timmarna */
export const deletedLastDay = (nowSec = now()) => get('SELECT COUNT(*) AS n FROM deleted_titles WHERE deleted_at > ?', nowSec - DAY).n;

export const state = { running: false, lastRun: null, lastError: null, lastResult: null };
/**
 * En körning: räkna om listan, kontrollera titlar mot Radarr/Sonarr och (i läget Radera) ta bort de som är klara.
 * deps.scan(libraryId) skannar ett bibliotek efter raderingen. Gör ingenting när funktionen är avstängd.
 */
export async function runOnce({ nowSec = now(), scan = null, checkLimit = null } = {}) {
  const s = settings();
  if (state.running) return { busy: true };
  state.running = true; state.lastError = null;
  const result = { listed: 0, newly: 0, checked: 0, deleted: [], mode: s.mode, enabled: s.enabled };
  try {
    const r = refresh(s, nowSec);
    result.listed = r.total; result.newly = r.added.length;
    if (!s.enabled) return result;
    const due = (x) => x.first_listed + s.noticeDays * DAY <= nowSec;
    // Kontrollera i första hand det som är klart att raderas, sedan det som aldrig kontrollerats
    const stale = list().filter(x => !x.checked || x.checked < nowSec - CHECK_FRESH).sort((a, b) => (due(b) - due(a)) || (a.checked || 0) - (b.checked || 0) || a.first_listed - b.first_listed);
    const plans = new Map();
    for (const x of stale.slice(0, checkLimit ?? Math.max(5, s.maxPerDay * 2))) {
      const c = await checkEntry(x, s);
      run('UPDATE cleanup_list SET checked=?, releases=?, check_ok=?, check_note=?, arr_id=? WHERE key=?', nowSec, c.releases, c.ok ? 1 : 0, c.note, c.arrId ?? null, x.key);
      if (c.ok) plans.set(x.key, c.plan);
      result.checked++;
    }
    if (s.mode !== 'delete') return result;
    let room = s.maxPerDay - deletedLastDay(nowSec);
    for (const x of list()) {
      if (room <= 0) break;
      if (!due(x) || !x.check_ok || !(x.checked >= nowSec - CHECK_FRESH)) continue;
      // Kontrollen gjordes i en tidigare körning: gör om den nu, nära inpå raderingen, så att planen är aktuell
      let plan = plans.get(x.key);
      if (!plan) {
        const c = await checkEntry(x, s);
        run('UPDATE cleanup_list SET checked=?, releases=?, check_ok=?, check_note=?, arr_id=? WHERE key=?', nowSec, c.releases, c.ok ? 1 : 0, c.note, c.arrId ?? null, x.key);
        if (!c.ok) continue;
        plan = c.plan; x.releases = c.releases;
      }
      try { await remove(x, plan, { scan }, nowSec); result.deleted.push(x); room--; }
      catch (err) {
        run('UPDATE cleanup_list SET check_ok=0, check_note=? WHERE key=?', sv('Kunde inte radera: {error}', { error: String(err.message || err).slice(0, 160) }), x.key);
      }
    }
    if (result.deleted.length) announce('deleted', result.deleted, s);
    return result;
  } catch (e) { state.lastError = e.message; throw e; }
  finally { state.running = false; state.lastRun = nowSec; state.lastResult = result; }
}

// ---------- Behåll alltid ----------
export function keep(itemId, on, user = null) {
  const it = get("SELECT id, kind, version_of, parent_id FROM items WHERE id=?", +itemId);
  if (!it) return null;
  const id = it.kind === 'episode' ? it.parent_id : (it.version_of || it.id);
  if (on) { run('INSERT INTO cleanup_keep(item_id,user_id,at) VALUES(?,?,?) ON CONFLICT(item_id) DO NOTHING', id, user?.id ?? null, now()); run('DELETE FROM cleanup_list WHERE item_id=?', id); }
  else run('DELETE FROM cleanup_keep WHERE item_id=?', id);
  return id;
}
export const kept = () => all(`SELECT k.item_id AS itemId, i.title, i.year, i.kind, k.at, u.name AS user FROM cleanup_keep k JOIN items i ON i.id=k.item_id
  LEFT JOIN users u ON u.id=k.user_id ORDER BY i.sort_title, i.title`);
/** Läget för en titel på titelsidan (administratören) */
export function itemState(itemId) {
  const it = get('SELECT id, kind, version_of, parent_id FROM items WHERE id=?', +itemId);
  if (!it) return null;
  const id = it.kind === 'episode' ? it.parent_id : (it.version_of || it.id);
  const s = settings();
  return { enabled: s.enabled, itemId: id, keep: !!get('SELECT 1 AS x FROM cleanup_keep WHERE item_id=?', id), listed: all('SELECT * FROM cleanup_list WHERE item_id=?', id).map(r => shape(r, s)) };
}

// ---------- tillbaka efter en önskan ----------
/** Titeln (eller säsonger av den) har rensats här och inte önskats tillbaka än? { seasons: [..] } eller null */
export function returningFor(kind, tmdbId) {
  if (!(+tmdbId > 0)) return null;
  const rows = all('SELECT * FROM deleted_titles WHERE kind=? AND tmdb_id=? AND restored IS NULL', kind, +tmdbId);
  if (!rows.length) return null;
  const seasons = [...new Set(rows.flatMap(r => String(r.seasons || '').split(',').filter(Boolean).map(Number)))].sort((a, b) => a - b);
  return { seasons, tvdb: rows.find(r => r.tvdb_id)?.tvdb_id || null, libraryId: rows[rows.length - 1].library_id, age: rows.reduce((a, r) => r.age != null ? Math.max(a ?? 0, r.age) : a, null), ids: rows.map(r => r.id) };
}
export const markRestored = (ids, nowSec = now()) => { for (const id of ids) run('UPDATE deleted_titles SET restored=? WHERE id=? AND restored IS NULL', nowSec, id); };
export const deleted = (limit = 100) => all('SELECT * FROM deleted_titles ORDER BY deleted_at DESC LIMIT ?', limit);

// ---------- schemat ----------
// Var sjätte timme (första gången en kvart efter start). Bara när funktionen är påslagen.
let timer = null;
export function start(scan) {
  if (timer || process.env.NODE_ENV === 'test') return;
  const tick = () => { if (settings().enabled) runOnce({ scan }).catch(e => console.warn('[cleanup]', e.message)); };
  setTimeout(tick, 15 * 60e3).unref();
  timer = setInterval(tick, 6 * 3600e3); timer.unref();
}
