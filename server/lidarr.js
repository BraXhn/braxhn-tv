// Lidarr: önska album och artister, som filmerna och serierna i Radarr/Sonarr (server/arr.js).
// Flödet: sökningen i önskningsdialogen slår upp artister/album i Lidarr (MusicBrainz-id) → önskan godkänns (eller
// direkt för administratörer/med automatiskt godkännande) → Lidarr lägger till artisten/albumet och söker → Lidarrs
// nedladdningsklient hämtar → Lidarrs webhook får oss att skanna musikbiblioteket → önskan blir "available".
// Routerna finns i server/routes/lidarr.js, inställningarna i Administration → Sonarr, Radarr och Trakt.
//
// Egen tabell music_requests i stället för fler typer i requests: requests har CHECK(kind IN('movie','show')) och
// tmdb_id NOT NULL, och SQLite kan inte ändra ett CHECK-villkor – tabellen måste byggas om (ny tabell, kopiera,
// byt namn) med främmande nycklar avstängda. En egen tabell skapas med CREATE TABLE IF NOT EXISTS: befintliga
// önskningar rörs aldrig, inget kan gå förlorat om servern stängs mitt i, och en äldre version som startas mot
// databasen igen ser bara en tabell den inte känner till. MusicBrainz-id (text) passar inte heller i tmdb_id.
import path from 'node:path';
import { db, get, all, run, now, getSetting } from './db.js';
import { notify } from './notify.js';
import { msg } from './i18n.js';
import { librariesWithRoots } from './libpaths.js';
import { mapPath } from './arr.js';
import { itemStatus } from './arrqueue.js';
import { requestDone as mailRequestDone } from './email.js';

db.exec(`CREATE TABLE IF NOT EXISTS music_requests(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, user_name TEXT,
  kind TEXT NOT NULL CHECK(kind IN('album','artist')), mbid TEXT NOT NULL, artist_mbid TEXT, title TEXT NOT NULL, artist TEXT, year INTEGER,
  poster TEXT, overview TEXT, status TEXT NOT NULL DEFAULT 'pending', note TEXT, path TEXT, created INTEGER NOT NULL, updated INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS music_requests_mbid ON music_requests(kind, mbid);`);

export const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------- inställningar och API ----------
export const conf = () => ({ url: getSetting('lidarr_url', process.env.LIDARR_URL || ''), key: getSetting('lidarr_key', process.env.LIDARR_API_KEY || ''),
  profile: +getSetting('lidarr_profile', '0'), metaProfile: +getSetting('lidarr_meta_profile', '0'), root: getSetting('lidarr_root', '') });
export const configured = () => { const c = conf(); return !!(c.url && c.key); };

async function api(p, { method = 'GET', body, raw = false } = {}) {
  const c = conf();
  if (!c.url || !c.key) throw new Error('Lidarr är inte inställt');
  const r = await fetch(c.url.replace(/\/+$/, '') + (raw ? p : '/api/v1' + p), {
    method, headers: { 'X-Api-Key': c.key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000)
  });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error(`Lidarr ${r.status}: ${Array.isArray(j) ? j.map(e => e.errorMessage).join(', ') : j?.message || String(t).slice(0, 160)}`);
  return j;
}
const list = (x) => Array.isArray(x) ? x : Array.isArray(x?.records) ? x.records : [];

/** Anslutningstest och val för inställningssidan: version, kvalitetsprofiler, metadataprofiler och rotmappar */
export async function options() {
  const [status, profiles, metas, roots] = await Promise.all([api('/system/status'), api('/qualityprofile'), api('/metadataprofile'), api('/rootfolder')]);
  return { version: status?.version || null, profiles: list(profiles).map(p => ({ id: p.id, name: p.name })), metaProfiles: list(metas).map(p => ({ id: p.id, name: p.name })),
    roots: list(roots).map(r => ({ path: r.path, free: r.freeSpace ?? null, profile: r.defaultQualityProfileId || null, metaProfile: r.defaultMetadataProfileId || null })) };
}
/** Profil, metadataprofil och rotmapp: det som valts i inställningarna, annars rotmappens standard eller den första */
async function placement() {
  const c = conf();
  let { profile, metaProfile, root } = c;
  if (!profile || !metaProfile || !root) {
    const roots = list(await api('/rootfolder'));
    const r = roots.find(x => x.path === root) || roots[0];
    root = root || r?.path;
    profile = profile || r?.defaultQualityProfileId || list(await api('/qualityprofile'))[0]?.id;
    metaProfile = metaProfile || r?.defaultMetadataProfileId || list(await api('/metadataprofile'))[0]?.id;
  }
  if (!profile || !metaProfile || !root) throw new Error('Välj kvalitetsprofil, metadataprofil och rotmapp för Lidarr');
  return { qualityProfileId: +profile, metadataProfileId: +metaProfile, rootFolderPath: root };
}

// ---------- omslag ----------
// Lidarr ger omslag antingen som en adress hos Lidarr (/MediaCoverProxy/…, /MediaCover/…) eller som en adress hos
// bildtjänsterna. Webben får aldrig hämta från andra adresser (CSP) – omslagen går via /api/lidarr/cover, som bara
// hämtar från Lidarr eller från de kända bildtjänsterna (aldrig en godtycklig adress).
const IMG_HOSTS = /^(coverartarchive\.org|(?:[a-z0-9-]+\.)*archive\.org|assets\.fanart\.tv|(?:[a-z0-9-]+\.)?theaudiodb\.com|lastfm\.freetls\.fastly\.net|imagecache\.lidarr\.audio)$/i;
export function coverOk(ref) {
  const s = String(ref || '');
  if (s.length > 600) return false;
  if (s.startsWith('/')) return /^\/(?:MediaCoverProxy|MediaCover)\/[\w%.\-/]+(?:\?[\w%.=&-]*)?$/.test(s) && !s.includes('..');
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && !u.port && IMG_HOSTS.test(u.hostname); } catch { return false; }
}
/** Bästa omslaget i Lidarrs images-lista: album → cover, artist → poster (annars det första) */
function coverRef(images, want) {
  const imgs = Array.isArray(images) ? images : [];
  const pick = imgs.find(i => i.coverType === want) || imgs.find(i => ['cover', 'poster'].includes(i.coverType)) || imgs[0];
  if (!pick) return null;
  for (const u of [pick.url, pick.remoteUrl]) if (u && coverOk(u)) return u;
  return null;
}
export const coverUrl = (ref) => ref && coverOk(ref) ? '/api/lidarr/cover?u=' + encodeURIComponent(ref) : null;
/** Hämta ett omslag (högst 5 MB, bara bilder, omdirigeringar bara till godkända adresser) → { type, body } */
export async function fetchCover(ref) {
  if (!coverOk(ref)) throw new Error('Ogiltig bild');
  const c = conf();
  let url = ref.startsWith('/') ? c.url.replace(/\/+$/, '') + ref : ref;
  for (let hop = 0; hop < 4; hop++) {
    const fromLidarr = ref.startsWith('/') && hop === 0;
    const r = await fetch(url, { redirect: 'manual', headers: fromLidarr ? { 'X-Api-Key': c.key } : {}, signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      const next = new URL(r.headers.get('location'), url).href;
      if (!coverOk(next)) throw new Error('Ogiltig bild');
      url = next; continue;
    }
    const type = String(r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Error('Ingen bild');
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 5 << 20) throw new Error('För stor bild');
    return { type, body };
  }
  throw new Error('För många omdirigeringar');
}

// ---------- sökning ----------
const yearOf = (d) => { const y = parseInt(String(d || '').slice(0, 4)); return y > 1000 ? y : null; };
const cut = (s, n) => String(s || '').slice(0, n);
const albumShape = (a) => ({ kind: 'album', mbid: a.foreignAlbumId, title: cut(a.title, 200), artist: cut(a.artist?.artistName, 200), artistMbid: a.artist?.foreignArtistId || a.artist?.mbId || null,
  year: yearOf(a.releaseDate), type: a.albumType || null, overview: cut(a.overview, 500), poster: coverRef(a.images, 'cover') || coverRef(a.artist?.images, 'poster'),
  inLidarr: !!a.id, monitored: !!a.monitored });
const artistShape = (a) => ({ kind: 'artist', mbid: a.foreignArtistId, title: cut(a.artistName, 200), artist: cut(a.artistName, 200), artistMbid: a.foreignArtistId,
  year: null, type: a.artistType || null, disambiguation: cut(a.disambiguation, 200), overview: cut(a.overview, 500), poster: coverRef(a.images, 'poster'),
  inLidarr: !!a.id, monitored: !!a.monitored });
/** Sök album eller artister i Lidarr (fritext, eller "lidarr:<MusicBrainz-id>") */
export async function search(kind, q) {
  const term = MBID.test(q) ? 'lidarr:' + q.toLowerCase() : q;
  const res = list(await api(`/${kind === 'artist' ? 'artist' : 'album'}/lookup?term=${encodeURIComponent(term)}`));
  return res.map(kind === 'artist' ? artistShape : albumShape).filter(x => MBID.test(String(x.mbid || ''))).slice(0, 30);
}
/** Ett album eller en artist på MusicBrainz-id (titel, artist och omslag kommer från Lidarr, inte från webbläsaren) */
export async function lookup(kind, mbid) {
  if (!MBID.test(String(mbid))) return null;
  const res = list(await api(`/${kind === 'artist' ? 'artist' : 'album'}/lookup?term=${encodeURIComponent('lidarr:' + String(mbid).toLowerCase())}`));
  const hit = kind === 'artist' ? res.find(a => a.foreignArtistId === mbid) || res[0] : res.find(a => a.foreignAlbumId === mbid) || res[0];
  return hit ? { raw: hit, ...(kind === 'artist' ? artistShape(hit) : albumShape(hit)) } : null;
}

// ---------- i musikbiblioteket ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const visible = (rows, libOk) => rows.filter(r => !libOk || libOk(r.library_id));
/**
 * Finns albumet/artisten i musikbiblioteket? → { albumId } / { artistId } eller null. Matchas på MusicBrainz-id
 * (album_meta/artist_meta, när metadata hämtats), på mappen som Lidarr importerade till (webhooken) och annars på
 * artistens namn och albumets titel. libOk(libId) = biblioteket som användaren får se (utelämnas = alla).
 */
export function inLibrary({ kind, mbid, title, artist, path: dir = null }, libOk = null) {
  if (kind === 'artist') {
    const byId = visible(all(`SELECT a.id, a.library_id FROM artist_meta m JOIN artists a ON a.id=m.artist_id WHERE m.mbid=?
      AND EXISTS(SELECT 1 FROM albums b WHERE b.artist_id=a.id)`, mbid), libOk)[0];
    if (byId) return { artistId: byId.id };
    const want = norm(artist || title);
    const byName = want && visible(all(`SELECT a.id, a.library_id, a.name FROM artists a WHERE a.name=? COLLATE NOCASE
      AND EXISTS(SELECT 1 FROM albums b WHERE b.artist_id=a.id)`, artist || title), libOk).find(a => norm(a.name) === want);
    if (byName) return { artistId: byName.id };
    if (dir) { const t = visible(all("SELECT artist_id AS id, library_id FROM tracks WHERE path LIKE ? ESCAPE '\\' AND artist_id IS NOT NULL LIMIT 20", dir.replace(/[%_\\]/g, '\\$&') + '/%'), libOk)[0]; if (t) return { artistId: t.id }; }
    return null;
  }
  const byId = visible(all('SELECT b.id, b.library_id FROM album_meta m JOIN albums b ON b.id=m.album_id WHERE m.mbid=?', mbid), libOk)[0];
  if (byId) return { albumId: byId.id };
  if (dir) {
    const t = visible(all("SELECT album_id AS id, library_id FROM tracks WHERE path LIKE ? ESCAPE '\\' AND album_id IS NOT NULL LIMIT 20", dir.replace(/[%_\\]/g, '\\$&') + '/%'), libOk)[0];
    if (t) return { albumId: t.id };
  }
  const wa = norm(artist), wt = norm(title);
  if (!wt) return null;
  const rows = all(`SELECT b.id, b.library_id, b.title, a.name AS artist FROM albums b LEFT JOIN artists a ON a.id=b.artist_id
    WHERE b.title=? COLLATE NOCASE OR b.title LIKE ? ESCAPE '\\'`, title, String(title).replace(/[%_\\]/g, '\\$&').slice(0, 60) + '%');
  const hit = visible(rows, libOk).find(r => norm(r.title) === wt && (!wa || norm(r.artist) === wa));
  return hit ? { albumId: hit.id } : null;
}

// ---------- önska och skicka ----------
/** Får användaren önska musik? (önskemål påslagna, inte barnprofil och Lidarr inställt – sökningen går via Lidarr) */
export const canRequest = (u) => getSetting('requests_enabled', '1') === '1' && u?.max_age == null && configured();
export function create(user, x) {
  const ex = get('SELECT * FROM music_requests WHERE kind=? AND mbid=?', x.kind, x.mbid);
  if (ex) return { row: ex, existing: true };
  const id = Number(run('INSERT INTO music_requests(user_id,user_name,kind,mbid,artist_mbid,title,artist,year,poster,overview,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    user.id, user.name, x.kind, x.mbid, x.artistMbid || null, cut(x.title, 200), cut(x.artist, 200) || null, x.year || null, x.poster || null, cut(x.overview, 500), now()).lastInsertRowid);
  return { row: get('SELECT * FROM music_requests WHERE id=?', id), existing: false };
}
export const setStatus = (id, status, note = null) => run('UPDATE music_requests SET status=?, note=?, updated=? WHERE id=?', status, note, now(), id);

/**
 * Skicka en godkänd önskan till Lidarr.
 * Album: finns albumet redan i Lidarr bevakas det och Lidarr söker; annars läggs det till (med artisten om den saknas –
 *   artisten bevakas men inga andra album, och nya album från artisten bevakas inte) och Lidarr söker direkt.
 * Artist: läggs till med alla album bevakade och sökning efter saknade; finns den redan bevakas den och alla dess album.
 * Returnerar { added } eller { already } (redan bevakad och nedladdad).
 */
export async function send(row) {
  const kind = row.kind === 'artist' ? 'artist' : 'album';
  const hit = await lookup(kind, row.mbid);
  if (!hit) throw new Error(kind === 'artist' ? 'Lidarr hittade inte artisten' : 'Lidarr hittade inte albumet');
  const a = hit.raw;
  if (kind === 'album') {
    if (a.id) {
      const done = a.statistics && a.statistics.trackCount > 0 && a.statistics.trackFileCount >= a.statistics.trackCount;
      if (a.monitored && done) return { already: true };
      if (!a.monitored) await api('/album/monitor', { method: 'PUT', body: { albumIds: [a.id], monitored: true } });
      await api('/command', { method: 'POST', body: { name: 'AlbumSearch', albumIds: [a.id] } });
      return { added: true, searched: true };
    }
    const place = await placement();
    const artist = { ...(a.artist || {}) };
    // Artisten finns redan i Lidarr: lookup ger då dess id, och Lidarr lägger bara till albumet
    const body = { ...a, monitored: true, addOptions: { searchForNewAlbum: true },
      artist: artist.id ? artist : { ...artist, ...place, monitored: true, monitorNewItems: 'none', addOptions: { monitor: 'none', searchForMissingAlbums: false } } };
    await api('/album', { method: 'POST', body });
    return { added: true };
  }
  if (a.id) {
    const albums = list(await api(`/album?artistId=${+a.id}`));
    const unmon = albums.filter(x => !x.monitored).map(x => x.id);
    if (!a.monitored || a.monitorNewItems !== 'all') await api(`/artist/${+a.id}`, { method: 'PUT', body: { ...a, monitored: true, monitorNewItems: 'all' } });
    if (unmon.length) await api('/album/monitor', { method: 'PUT', body: { albumIds: unmon, monitored: true } });
    await api('/command', { method: 'POST', body: { name: 'ArtistSearch', artistId: a.id } });
    return { added: true, searched: true };
  }
  const place = await placement();
  await api('/artist', { method: 'POST', body: { ...a, ...place, monitored: true, monitorNewItems: 'all', addOptions: { monitor: 'all', searchForMissingAlbums: true } } });
  return { added: true };
}

// ---------- webhook ----------
/** Lidarrs händelser som ändrar filer i musikbiblioteket (Download = import, även uppgradering) */
export const SCAN_EVENTS = /^(Download|AlbumDownload|Rename|Retag|TrackRetag|ArtistDelete|AlbumDelete|TrackFileDelete)$/;
/**
 * Tolka en webhook från Lidarr → { event, libIds, title, path, dirs, albumMbids, artistMbid }. Sökvägarna översätts som
 * för Sonarr/Radarr (arr_path_map / ARR_PATH_MAP, t.ex. "/music=/media/Musik"). Okänd sökväg → alla musikbibliotek.
 */
export function parseWebhook(body) {
  const ev = String(body?.eventType || '');
  const folder = mapPath(body?.artist?.path || null);
  const files = (Array.isArray(body?.trackFiles) ? body.trackFiles : []).map(f => mapPath(f?.path || (body?.artist?.path && f?.relativePath ? path.posix.join(body.artist.path, f.relativePath) : null))).filter(Boolean);
  const dirs = [...new Set(files.map(f => path.posix.dirname(f)))];
  const albums = Array.isArray(body?.albums) ? body.albums : body?.album ? [body.album] : [];
  const libs = librariesWithRoots("type='music'");
  const probe = files.length ? files : folder ? [folder] : [];
  const hit = libs.filter(l => l.roots.some(r => probe.some(p => p === r || p.startsWith(r + '/'))));
  return { event: ev, libIds: (hit.length ? hit : libs).map(l => l.id), title: body?.artist?.name || body?.artist?.artistName || null, path: folder, dirs,
    albumMbids: albums.map(a => a?.mbId || a?.foreignAlbumId).filter(m => MBID.test(String(m || ''))), artistMbid: body?.artist?.mbId || body?.artist?.foreignArtistId || null };
}
/** Kom ihåg mappen som Lidarr importerade till, så att önskan känns igen i biblioteket även om titlarna skiljer sig */
export function rememberImport(w) {
  if (!/^(Download|AlbumDownload)$/.test(w.event)) return 0;
  let n = 0;
  // Ett album per webhook (Lidarr skickar en import per album): alla spårens mapp är albumets
  if (w.albumMbids.length === 1 && w.dirs.length) {
    const dir = w.dirs.length === 1 ? w.dirs[0] : commonDir(w.dirs);
    n += Number(run("UPDATE music_requests SET path=? WHERE kind='album' AND mbid=? AND status!='available'", dir, w.albumMbids[0]).changes);
  }
  if (w.artistMbid && w.path) n += Number(run("UPDATE music_requests SET path=? WHERE kind='artist' AND mbid=? AND status!='available'", w.path, w.artistMbid).changes);
  return n;
}
function commonDir(dirs) {
  const parts = dirs.map(d => d.split('/'));
  const out = [];
  for (let i = 0; i < parts[0].length && parts.every(p => p[i] === parts[0][i]); i++) out.push(parts[0][i]);
  return out.join('/') || '/';
}

/** Efter skanning: markera önskemål som finns i musikbiblioteket */
export function markAvailable() {
  for (const r of all("SELECT * FROM music_requests WHERE status IN ('pending','approved','sent')")) {
    if (!inLibrary(r)) continue;
    setStatus(r.id, 'available');
    const what = r.kind === 'artist' ? r.title : `${r.title}${r.artist ? ` – ${r.artist}` : ''}`;
    notify('request', msg('Finns nu att lyssna på'), msg('{title} som {name} önskade finns nu i musikbiblioteket.', { title: what, name: r.user_name || msg('någon') }));
    if (r.user_id) mailRequestDone(r.user_id, { title: what, what: 'listen' }).catch(e => console.warn('[lidarr] e-post:', e.message));
  }
}

// ---------- nedladdningsstatus (Lidarrs kö) ----------
// Köposterna tolkas av server/arrqueue.js (samma regler som för Radarr/Sonarr). state: searching (skickad nyss, inget i
// kön än), queued, downloading (percent, eta), paused, importing, error (message, reason 'client' = nedladdnings-
// programmet svarar inte) eller notFound (ingen release hittad än – Lidarr letar vidare). Kön hämtas högst var 10:e s.
const SEARCH_WINDOW = 180; // sekunder efter att önskan skickats som räknas som "söker"
let qCache = { at: 0, data: null, p: null };
export async function queue() {
  if (qCache.data && Date.now() - qCache.at < 10000) return qCache.data;
  if (qCache.p) return qCache.p;
  qCache.p = (async () => {
    try {
      const data = list(await api('/queue?page=1&pageSize=200&includeArtist=true&includeAlbum=true'))
        .map(r => ({ ...r, albumMbid: r.album?.foreignAlbumId || null, artistMbid: r.artist?.foreignArtistId || null }));
      qCache = { at: Date.now(), data, p: null };
      return data;
    } catch (e) { qCache.p = null; throw e; }
  })();
  return qCache.p;
}
export const resetQueueCache = () => { qCache = { at: 0, data: null, p: null }; };
/** Status för skickade önskningar: { [id]: { state, percent, eta, message, reason } } */
export async function statusFor(rows, at = Date.now()) {
  const sent = rows.filter(r => r.status === 'sent');
  if (!sent.length || !configured()) return {};
  const q = await queue();
  const out = {};
  for (const r of sent) {
    const recs = q.filter(x => r.kind === 'artist' ? x.artistMbid === r.mbid : x.albumMbid === r.mbid);
    const s = itemStatus({ exists: true, inLibrary: false, released: true, have: 0, total: 1, queue: recs,
      searching: !!r.updated && at / 1000 - r.updated < SEARCH_WINDOW }, at);
    out[r.id] = { state: s.state, percent: ['downloading', 'paused'].includes(s.state) ? s.percent : null, eta: s.state === 'downloading' ? s.eta : null,
      message: s.state === 'error' ? s.error : s.state === 'downloading' ? s.warning : null, reason: s.reason };
  }
  return out;
}
