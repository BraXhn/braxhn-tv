// Musikkön per användare/profil: låtarna (id i köns ordning – blandat är redan blandat), platsen i kön, positionen,
// upprepning och låtradions start. Webben sparar när kön ändras, vid paus och var 15:e sekund medan musiken spelar,
// och läser den när sidan startar: kön och platsen överlever omladdning och följer med till nästa enhet.
// Låtar som tagits bort, eller som profilen inte får se, hoppas över när kön läses.
// En ljudbok eller ett poddavsnitt ersätter musiken: då sparas bara vilken (`spoken`), positionen är profilens framsteg.
import { get, all, run, now } from './db.js';
import { TRACK_SQL, shapeTrack } from './music.js';
import { libFilter, libOk } from './perms.js';

/** Längsta kö som sparas (låtradion växer hela tiden): ett fönster runt platsen i kön */
export const MAX_TRACKS = 1000;
const BEFORE = 200; // låtar före platsen som behålls när kön kortas
const EMPTY = { tracks: [], idx: -1, pos: 0, repeat: false, radio: null, spoken: null, updated: 0 };
const KINDS = ['book', 'podcast'];
const okId = (x) => Number.isSafeInteger(x) && x > 0;

/**
 * Boken eller avsnittet i kön, med profilens position: { kind, id, position }, eller null om det inte finns längre
 * eller inte får höras av profilen (bibliotek utanför profilen; barnprofiler har inga poddar).
 */
function spokenOf(uid, raw) {
  let s = null;
  try { s = raw ? JSON.parse(raw) : null; } catch {}
  if (!s || !KINDS.includes(s.kind) || !okId(s.id)) return null;
  if (s.kind === 'book') {
    const b = get('SELECT library_id, missing_since FROM books WHERE id=?', s.id);
    if (!b || b.missing_since != null || !libOk(uid, b.library_id)) return null;
    return { kind: 'book', id: s.id, position: get('SELECT position FROM book_progress WHERE user_id=? AND book_id=?', uid, s.id)?.position || 0 };
  }
  if (get('SELECT max_age FROM users WHERE id=?', uid)?.max_age != null || !get('SELECT id FROM podcast_episodes WHERE id=?', s.id)) return null;
  const p = get('SELECT position, played FROM podcast_progress WHERE user_id=? AND episode_id=?', uid, s.id);
  return { kind: 'podcast', id: s.id, position: p && !p.played ? p.position || 0 : 0 };
}

/**
 * Kön som webben ska visa: { tracks (som i albumlistorna), idx, pos, repeat, radio, spoken, updated }. Tom kö: tracks = [].
 * spoken = { kind: 'book' | 'podcast', id, position } när en bok eller ett avsnitt spelades sist (tracks är då tom).
 */
export function load(uid) {
  const r = get('SELECT * FROM music_queue WHERE user_id=?', uid);
  if (!r) return EMPTY;
  if (r.spoken) { const spoken = spokenOf(uid, r.spoken); return spoken ? { ...EMPTY, spoken, updated: r.updated } : EMPTY; }
  let ids = [], radio = null;
  try { ids = JSON.parse(r.tracks); } catch {}
  try { radio = r.radio ? JSON.parse(r.radio) : null; } catch {}
  if (!Array.isArray(ids)) ids = [];
  const f = libFilter(uid, 't.library_id'), rows = new Map(), uniq = [...new Set(ids.filter(okId))];
  for (let i = 0; i < uniq.length; i += 500) {
    const part = uniq.slice(i, i + 500);
    // Låtar vars fil saknas (missing_since) hoppas över som låtar som tagits bort
    for (const t of all(`${TRACK_SQL} WHERE t.id IN (${part.map(() => '?').join(',')}) AND t.missing_since IS NULL${f.sql}`, ...part, ...f.params)) rows.set(t.id, t);
  }
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(x => x.track_id));
  // Platsen följer låten: saknas den spelande låten tar nästa som finns kvar vid (från början)
  const tracks = []; let idx = -1, pos = Math.max(0, +r.pos || 0);
  ids.forEach((id, i) => {
    const t = rows.get(id); if (!t) return;
    if (idx < 0 && i >= r.idx) { idx = tracks.length; if (i !== r.idx) pos = 0; }
    tracks.push(shapeTrack(t, favs));
  });
  if (idx < 0) { if (!r.rep || !tracks.length) return EMPTY; idx = 0; pos = 0; } // kön var slut
  if (tracks[idx].duration > 0 && pos > tracks[idx].duration - 1) pos = 0;
  return { tracks, idx, pos, repeat: !!r.rep, radio, spoken: null, updated: r.updated };
}
/** Musikappen som sparade kön sist (Subsonics changedBy), null om BraXhn TV själv sparade den */
export const clientOf = (uid) => get('SELECT client FROM music_queue WHERE user_id=?', uid)?.client || null;

/**
 * Sparar kön. b = { ids, idx, pos, repeat, radio: { seed: { trackId | albumId | artistId }, name }, uid }, eller
 * { ids: [], spoken: { kind: 'book' | 'podcast', id }, uid } för en bok eller ett avsnitt (ersätter musiken).
 * uid (webben skickar det) måste vara den inloggade – en flik från före ett profilbyte får inte skriva över den nya
 * profilens kö (409 med code other_profile, som otherProfile i server/http/context.js). Tom lista tar bort kön.
 * client = musikappen som sparar (Subsonic, visas som changedBy); webben skickar inget. Fel: { status, error, code? }.
 */
export function save(uid, b, { client = null } = {}) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { status: 400, error: 'Ogiltig kö' };
  if (b.uid != null && Number(b.uid) !== uid) return { status: 409, error: 'Kön hör till en annan profil', code: 'other_profile' };
  if (b.spoken != null) {
    const s = b.spoken;
    if (typeof s !== 'object' || !KINDS.includes(s.kind) || !okId(s.id)) return { status: 400, error: 'Ogiltig kö' };
    run(`INSERT INTO music_queue(user_id, tracks, idx, pos, rep, radio, spoken, updated, client) VALUES(?,'[]',0,0,0,NULL,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET tracks='[]', idx=0, pos=0, rep=0, radio=NULL, spoken=excluded.spoken, updated=excluded.updated, client=excluded.client`,
      uid, JSON.stringify({ kind: s.kind, id: s.id }), now(), client);
    return null;
  }
  if (!Array.isArray(b.ids) || !b.ids.every(okId)) return { status: 400, error: 'Ogiltig kö' };
  let ids = b.ids, idx = b.idx;
  if (!ids.length) { clear(uid); return null; }
  if (!Number.isInteger(idx) || idx < 0 || idx >= ids.length) return { status: 400, error: 'Ogiltig kö' };
  if (ids.length > MAX_TRACKS) {
    const from = Math.max(0, Math.min(idx - BEFORE, ids.length - MAX_TRACKS));
    ids = ids.slice(from, from + MAX_TRACKS); idx -= from;
  }
  const pos = Number.isFinite(+b.pos) ? Math.max(0, Math.min(86400, Math.round(+b.pos * 10) / 10)) : 0;
  let radio = null;
  const s = b.radio?.seed;
  if (s && typeof s === 'object') {
    const seed = {};
    for (const k of ['trackId', 'albumId', 'artistId']) if (okId(s[k])) seed[k] = s[k];
    if (Object.keys(seed).length) radio = { seed, name: String(b.radio.name || '').slice(0, 200) };
  }
  run(`INSERT INTO music_queue(user_id, tracks, idx, pos, rep, radio, updated, client) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET tracks=excluded.tracks, idx=excluded.idx, pos=excluded.pos, rep=excluded.rep, radio=excluded.radio, spoken=NULL, updated=excluded.updated, client=excluded.client`,
    uid, JSON.stringify(ids), idx, pos, b.repeat ? 1 : 0, radio ? JSON.stringify(radio) : null, now(), client);
  return null;
}

/**
 * Kön från en musikapp (Subsonic savePlayQueue): appen känner inte till upprepning och låtradio, så upprepningen behålls,
 * och låtradion behålls bara när låtarna är exakt desamma som förut (appen sparar om kön den fick). Tom lista tar bort kön.
 */
export function saveFromApp(uid, { ids, idx, pos, client }) {
  const r = get('SELECT tracks, rep, radio FROM music_queue WHERE user_id=?', uid);
  let radio = null;
  if (r?.radio && r.tracks === JSON.stringify(ids)) { try { radio = JSON.parse(r.radio); } catch {} }
  return save(uid, { ids, idx, pos, repeat: !!r?.rep, radio }, { client });
}
export function clear(uid) { run('DELETE FROM music_queue WHERE user_id=?', uid); }
