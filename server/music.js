// Musikbibliotek: skanning av ljudfiler, artister, album, spår, omslag och spellistor.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream';
import { get, all, run, tx, now, getSetting, IMAGES } from './db.js';
import { ranked, parseQuery } from './search.js';
import { send, fail, deletionBlocked, streamFile, underFailed } from './util.js';
import { rootsOf, listRoots, removable, relOf, listWarnings } from './libpaths.js';
import { parseReplayGain, scheduleLoudness, refreshAlbumGains } from './listening.js';
import * as gapless from './gapless.js';
import * as moovfirst from './moovfirst.js';
import { ffcaps } from './ffcaps.js';
import * as sonic from './sonic.js';
import { libOk, libFilter } from './perms.js';
import * as mvideo from './musicvideos.js';
import * as jobs from './jobs.js';
import { missingKeepDays } from './scanner.js';

const pexec = promisify(execFile);
export const AUDIO = new Set(['.m4b', '.mp3', '.flac', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.alac', '.wma', '.aiff', '.aif', '.ape', '.wv', '.mka']);
const COVERS = ['cover.jpg', 'cover.png', 'folder.jpg', 'folder.png', 'front.jpg', 'front.png', 'album.jpg', 'albumart.jpg'];
const sortName = (t) => String(t || '').toLowerCase().replace(/^(the|a|an|en|ett)\s+/, '');
const coverFile = (albumId) => path.join(IMAGES, `a${albumId}-cover.jpg`);

/** Taggens text med rimlig längd (bara sångtexter får vara långa): namnen går sedan genom många mönster, och en preparerad
 *  tagg på flera MB tog dem kvadratisk tid */
export const clipTag = (k, v) => /lyric|uslt|sylt/.test(k) ? v : String(v ?? '').slice(0, 2000);
export async function probe(file) {
  const { stdout } = await pexec('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-print_format', 'json', '-show_format', '-show_streams', file],
    { maxBuffer: 8 << 20, timeout: 60000 });
  const j = JSON.parse(stdout);
  const tags = {};
  for (const src of [j.format?.tags || {}, ...(j.streams || []).map(s => s.tags || {})]) for (const [k, v] of Object.entries(src)) { const kk = k.toLowerCase(); if (!Object.hasOwn(tags, kk)) tags[kk] = clipTag(kk, v); }
  const a = (j.streams || []).find(s => s.codec_type === 'audio');
  const pic = (j.streams || []).find(s => s.codec_type === 'video' && (s.disposition?.attached_pic || ['mjpeg', 'png'].includes(s.codec_name)));
  return {
    tags, duration: parseFloat(j.format?.duration) || null, codec: a?.codec_name || null, bitrate: parseInt(j.format?.bit_rate) || null,
    sampleRate: parseInt(a?.sample_rate) || null, channels: a?.channels || null, hasPic: !!pic
  };
}

// Mappstruktur som reserv: Artist/Album/01 - Titel.flac
function fromPath(lib, file) {
  const rel = relOf(lib.roots || rootsOf(lib), file).split(path.sep);
  const base = path.basename(file, path.extname(file));
  const m = base.match(/^(?:(\d+)[-.]?)?(\d{1,3})?[\s._-]*(.*)$/);
  const tn = base.match(/^(\d{1,3})(?:[\s._-]+|$)/);
  return {
    artist: rel.length >= 3 ? rel[rel.length - 3] : null,
    album: rel.length >= 2 ? rel[rel.length - 2].replace(/^\s*\(?\d{4}\)?\s*[-–]\s*/, '') : null,
    title: (tn ? base.slice(tn[0].length) : base).replace(/^[\s._-]+/, '').trim() || m?.[3] || base,
    track: tn ? +tn[1] : null
  };
}

function artistId(lib, name) {
  name = String(name || 'Okänd artist').trim().slice(0, 200) || 'Okänd artist';
  const r = get('SELECT id FROM artists WHERE library_id=? AND name=? COLLATE NOCASE', lib.id, name);
  if (r) return r.id;
  return Number(run('INSERT INTO artists(library_id,name,sort_name) VALUES(?,?,?)', lib.id, name, sortName(name)).lastInsertRowid);
}
/**
 * Albumet för en låt: samma titel och albumartist. byDir: låten saknar albumartist-tagg – då hör den till ett album med
 * samma titel i samma mapp även om artisttaggen skiljer sig (samlingsskiva utan taggen, en låt med "feat.").
 */
function albumId(lib, artist, title, year, genre, dir, byDir = false) {
  title = String(title || 'Okänt album').trim().slice(0, 300) || 'Okänt album';
  const r = get('SELECT id FROM albums WHERE library_id=? AND title=? COLLATE NOCASE AND COALESCE(artist_id,0)=? ', lib.id, title, artist || 0)
    || (byDir && get('SELECT id FROM albums WHERE library_id=? AND title=? COLLATE NOCASE AND dir=? ORDER BY id LIMIT 1', lib.id, title, dir));
  if (r) return r.id;
  return Number(run('INSERT INTO albums(library_id,artist_id,title,sort_title,year,genre,dir,added) VALUES(?,?,?,?,?,?,?,?)',
    lib.id, artist, title, sortName(title), year, genre, dir, now()).lastInsertRowid);
}

/** Albumartist för samlingsskivor (compilation=1, TCMP, cpil) som saknar albumartist-tagg – samma namn som taggarna brukar ha */
export const VARIOUS = 'Various Artists';
export const isCompilation = (t) => ['1', 'true', 'yes'].includes(String(t.compilation ?? t.tcmp ?? t.cpil ?? t.itunescompilation ?? '').trim().toLowerCase());
/** Huvudartisten i en artisttagg utan albumartist: "ABBA feat. Björn" → "ABBA", "Daft Punk; Pharrell Williams" → "Daft Punk".
 *  "&" och "och" delas inte (Simon & Garfunkel är en artist). */
export function mainArtist(name) {
  const s = String(name ?? '').slice(0, 500).trim(); // längden först: delningen tar annars kvadratisk tid på en preparerad tagg
  if (!s) return null;
  return s.split(/\s*;\s*|\s+(?:feat\.?|ft\.|featuring)\s+|\s+[([](?:feat\.?|ft\.|featuring)\s+/i)[0].trim() || s;
}

async function ensureCover(albumIdNum, dir, file, hasPic) { return makeCover(coverFile(albumIdNum), dir, file, hasPic); }
/** Omslag från cover.jpg/folder.jpg i mappen, annars inbäddad bild i ljudfilen */
export async function makeCover(out, dir, file, hasPic) {
  if (fs.existsSync(out)) return true;
  for (const c of COVERS) {
    const f = fs.readdirSync(dir).find(x => x.toLowerCase() === c);
    if (f) {
      try {
        await pexec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', path.join(dir, f), '-vf', 'scale=600:600:force_original_aspect_ratio=decrease', '-q:v', '3', out], { timeout: 30000 });
        if (fs.existsSync(out)) return true;
      } catch {}
    }
  }
  if (hasPic) {
    try {
      await pexec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-i', file, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=600:600:force_original_aspect_ratio=decrease', '-q:v', '3', out], { timeout: 30000 });
      if (fs.existsSync(out)) return true;
    } catch {}
  }
  return false;
}

/**
 * Låtar vars fil inte finns på sin sökväg (flyttad, eller disken borta en stund). En ny fil med samma storlek och samma
 * filnamn är samma fil på ny plats: den tar över raden (samma id, spellistor, favoriter, lyssningar och betyg). Filer
 * under en mapp som inte gick att läsa räknas inte som flyttade (de finns troligen kvar där).
 */
export function awayIndex(known, found, failed) {
  const inList = new Set(found), bySize = new Map();
  for (const r of known.values()) {
    if (!(r.size > 0) || inList.has(r.path) || underFailed(r.path, failed)) continue;
    const a = bySize.get(r.size); a ? a.push(r) : bySize.set(r.size, [r]);
  }
  const name = (f) => path.basename(f).normalize('NFC').toLowerCase();
  return (f, size) => {
    const list = bySize.get(size);
    if (!list) return null;
    const n = name(f), i = list.findIndex(r => name(r.path) === n && !fs.existsSync(r.path));
    return i < 0 ? null : list.splice(i, 1)[0];
  };
}
/** Tar bort låtarna och sedan album och artister som blivit helt tomma. Ger de borttagna albumens id (omslagen). */
function dropTracks(ids, libId) {
  const gone = [];
  tx(() => {
    for (const id of ids) run('DELETE FROM tracks WHERE id=?', id);
    for (const a of all('SELECT id FROM albums WHERE library_id=? AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id=albums.id)', libId)) {
      run('DELETE FROM albums WHERE id=?', a.id); gone.push(a.id);
    }
    run(`DELETE FROM artists WHERE library_id=? AND NOT EXISTS (SELECT 1 FROM albums a WHERE a.artist_id=artists.id)
      AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.artist_id=artists.id)`, libId);
    // Album med bara saknade låtar döljs (albums.missing_since) och syns igen när en låt finns
    const has = 'EXISTS (SELECT 1 FROM tracks t WHERE t.album_id=albums.id AND t.missing_since IS NULL)';
    run(`UPDATE albums SET missing_since=NULL WHERE library_id=? AND missing_since IS NOT NULL AND ${has}`, libId);
    run(`UPDATE albums SET missing_since=? WHERE library_id=? AND missing_since IS NULL AND NOT ${has}`, now(), libId);
  });
  return gone;
}
/** Låtar vars fil saknas (Hälsokontrollen): antal och de senaste */
export function missingTracks(limit = 200) {
  const rows = all(`SELECT t.id, t.title, t.path, t.missing_since, t.album_id, al.title AS album, ar.name AS artist, l.name AS library, l.id AS library_id
    FROM tracks t JOIN libraries l ON l.id=t.library_id LEFT JOIN albums al ON al.id=t.album_id LEFT JOIN artists ar ON ar.id=t.artist_id
    WHERE t.missing_since IS NOT NULL ORDER BY t.missing_since DESC, t.id LIMIT ?`, limit);
  return { count: get('SELECT COUNT(*) AS n FROM tracks WHERE missing_since IS NOT NULL').n, items: rows };
}
/** Administratören tar bort låtarna vars fil saknas nu (spellistor, favoriter och lyssningar för dem försvinner). Ger antalet. */
export function purgeMissingTracks() {
  const rows = all('SELECT id, library_id FROM tracks WHERE missing_since IS NOT NULL');
  const gone = [];
  for (const libId of new Set(rows.map(r => r.library_id))) gone.push(...dropTracks(rows.filter(r => r.library_id === libId).map(r => r.id), libId));
  for (const id of gone) fs.rmSync(coverFile(id), { force: true });
  return rows.length;
}

const scanWarn = (status, msg) => { console.warn('[music]', msg); if (Array.isArray(status.warnings)) status.warnings.push(msg); };
export async function scanMusic(lib, status) {
  status.phase = 'Söker musikfiler'; status.done = 0;
  const roots = lib.roots = rootsOf(lib);
  // Ljudfiler och musikvideor (musicvideos.js) i samma genomgång
  const list = await listRoots(roots, (n) => { const e = path.extname(n).toLowerCase(); return AUDIO.has(e) || mvideo.VIDEO.has(e); }, (n) => n === '@eaDir');
  const { failed } = list, allFiles = list.files;
  const files = allFiles.filter(f => AUDIO.has(path.extname(f).toLowerCase())), videoFiles = allFiles.filter(f => !AUDIO.has(path.extname(f).toLowerCase()));
  // Ingen mapp går att läsa (t.ex. omonterad NAS): rör ingenting
  for (const w of listWarnings(lib.name, list)) scanWarn(status, w);
  if (!list.rootOk) return scanWarn(status, deletionBlocked({ name: lib.name, rootOk: false }));
  status.total = files.length; status.phase = 'Läser taggar';
  const known = new Map(all('SELECT id, path, size, mtime, missing_since FROM tracks WHERE library_id=?', lib.id).map(r => [r.path, r]));
  const movedFrom = awayIndex(known, files, failed);
  const seen = new Set(), changedAlbums = new Set(), present = new Set();
  for (const f of files) {
    status.done++; seen.add(f);
    let st; try { st = await fs.promises.stat(f); } catch { continue; }
    present.add(f);
    let k = known.get(f), moved = false;
    const mtime = Math.floor(st.mtimeMs / 1000);
    // Samma fil på ny plats (flyttad mapp, annan disk): den gamla raden tar över sökvägen – samma id, spellistor och favoriter
    const was = !k && movedFrom(f, st.size);
    if (was) {
      known.delete(was.path);
      k = { ...was, path: f, missing_since: null };
      known.set(f, k); moved = true;
      run('UPDATE tracks SET path=?, missing_since=NULL WHERE id=?', f, was.id);
      console.log(`[music] ${lib.name}: flyttad fil känns igen: ${was.path} → ${f}`);
    }
    // (en flyttad fil läses om: taggarna kan ha ändrats, mappen ger artist och album när taggar saknas)
    if (k && !moved && k.size === st.size && k.mtime === mtime) continue;
    await jobs.yieldToPlayback({ gap: 50 }); // medan någon tittar: en kort paus mellan spåren
    let info;
    try { info = await probe(f); } catch (e) { console.warn('[music] ffprobe', f, e.message); continue; }
    const t = info.tags, fp = fromPath(lib, f);
    const tagged = t.album_artist || t.albumartist || t['album artist'];
    const albumArtist = tagged || (isCompilation(t) ? VARIOUS : mainArtist(t.artist)) || fp.artist;
    const aId = artistId(lib, albumArtist);
    const trackArtist = t.artist && t.artist !== albumArtist ? artistId(lib, t.artist) : aId;
    const year = parseInt(t.date || t.year || t.originaldate) || null;
    const alId = albumId(lib, aId, t.album || fp.album, year, t.genre || null, path.dirname(f), !tagged);
    const trackNo = parseInt(String(t.track || t.tracknumber || '').split('/')[0]) || fp.track;
    const discNo = parseInt(String(t.disc || t.discnumber || '').split('/')[0]) || 1;
    const title = String(t.title || fp.title).slice(0, 300);
    // Jämn ljudnivå: ReplayGain-taggar om de finns, annars mäts spåret senare i bakgrunden (loudness=NULL)
    const rg = parseReplayGain(t), loud = rg.track != null || rg.album != null ? 'tag' : null;
    // gl=NULL: trim och tystnad i kanterna räknas om (gapless.js)
    if (k) run(`UPDATE tracks SET album_id=?,artist_id=?,title=?,track_no=?,disc_no=?,duration=?,size=?,mtime=?,codec=?,bitrate=?,sample_rate=?,channels=?,
      rg_track=?,rg_album=?,rg_peak=?,rg_album_peak=?,loudness=?,gl=NULL WHERE id=?`,
      alId, trackArtist, title, trackNo, discNo, info.duration, st.size, mtime, info.codec, info.bitrate, info.sampleRate, info.channels, rg.track, rg.album, rg.peak, rg.albumPeak, loud, k.id);
    else run(`INSERT INTO tracks(library_id,album_id,artist_id,title,track_no,disc_no,duration,path,size,mtime,codec,bitrate,sample_rate,channels,added,rg_track,rg_album,rg_peak,rg_album_peak,loudness)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, lib.id, alId, trackArtist, title, trackNo, discNo, info.duration, f, st.size, mtime, info.codec, info.bitrate, info.sampleRate, info.channels, now(),
      rg.track, rg.album, rg.peak, rg.albumPeak, loud);
    changedAlbums.add(alId);
    const al = get('SELECT cover FROM albums WHERE id=?', alId);
    if (!al.cover && await ensureCover(alId, path.dirname(f), f, info.hasPic)) run('UPDATE albums SET cover=1 WHERE id=?', alId);
  }
  if (changedAlbums.size) refreshAlbumGains([...changedAlbums]); // albumläget: ljudnivå ur spårens taggar
  scheduleLoudness(); // jämn ljudnivå mäts i bakgrunden, skanningen väntar inte
  gapless.kick(); // trim och tystnad i kanterna (glapplöst och övertoning) likaså
  sonic.kick(); // ljudanalysen (tempo, energi, klang) likaså – nya och ändrade spår
  // Raderingsskyddet per mapp (libpaths.js): en mapp som saknas eller ser tömd ut tar inte bort något
  const missing = removable({ name: lib.name, list, rows: [...known.values()], seen, found: files,
    allowMass: getSetting('scan_allow_mass_delete', '0') === '1', warn: (m) => scanWarn(status, m) });
  // Filer som finns igen (disken tillbaka, mappen flyttad tillbaka): låten syns igen med spellistor, favoriter och lyssningar
  const back = [...known.values()].filter(r => r.missing_since != null && present.has(r.path)).map(r => r.id);
  if (back.length) {
    tx(() => { for (const id of back) run('UPDATE tracks SET missing_since=NULL WHERE id=?', id); });
    console.log(`[music] ${lib.name}: ${back.length} ${back.length === 1 ? 'låt' : 'låtar'} som saknades finns igen`);
  }
  const t0 = now(), limit = t0 - missingKeepDays() * 86400;
  let marked = 0;
  const drop = [];
  tx(() => {
    for (const r of missing) {
      // Omdöpt fil (t.ex. omtaggad med Picard/beets): samma album, skiva, spår och titel tar över spellistor, favoriter och historik
      const nu = get(`SELECT n.id FROM tracks o JOIN tracks n ON n.library_id=o.library_id AND n.album_id=o.album_id AND n.disc_no IS o.disc_no
        AND n.track_no IS o.track_no AND n.title=o.title COLLATE NOCASE AND n.id!=o.id AND n.missing_since IS NULL WHERE o.id=? ORDER BY n.id DESC LIMIT 1`, r.id);
      if (nu && !known.has(get('SELECT path FROM tracks WHERE id=?', nu.id).path)) {
        run('UPDATE playlist_items SET track_id=? WHERE track_id=?', nu.id, r.id);
        run('INSERT OR IGNORE INTO favorites(user_id,track_id) SELECT user_id, ? FROM favorites WHERE track_id=?', nu.id, r.id);
        run('UPDATE track_plays SET track_id=? WHERE track_id=?', nu.id, r.id);
        // Betyg, Subsonic-bokmärken, låttext och musikvideon följer också med (annars tar ON DELETE CASCADE bort dem)
        run('INSERT OR IGNORE INTO track_ratings(user_id,track_id,value,updated) SELECT user_id, ?, value, updated FROM track_ratings WHERE track_id=?', nu.id, r.id);
        run(`INSERT OR IGNORE INTO subsonic_bookmarks(user_id,track_id,position,comment,created,changed)
          SELECT user_id, ?, position, comment, created, changed FROM subsonic_bookmarks WHERE track_id=?`, nu.id, r.id);
        run(`INSERT OR IGNORE INTO track_lyrics(track_id,state,fetched,synced,instrumental,lyrics,source,ext_id)
          SELECT ?, state, fetched, synced, instrumental, lyrics, source, ext_id FROM track_lyrics WHERE track_id=?`, nu.id, r.id);
        run('UPDATE music_videos SET track_id=? WHERE track_id=?', nu.id, r.id);
        drop.push(r.id);
      } else if (r.missing_since != null && r.missing_since <= limit) drop.push(r.id); // saknats för länge
      else { if (r.missing_since == null) run('UPDATE tracks SET missing_since=? WHERE id=?', t0, r.id); marked++; }
    }
  });
  const gone = dropTracks(drop, lib.id);
  for (const id of gone) fs.rmSync(coverFile(id), { force: true });
  if (marked || back.length || drop.length) sonic.invalidate(); // radio och stationer utan (eller med) dem
  if (marked) scanWarn(status, marked === 1
    ? `${lib.name}: 1 låt hittades inte. Den döljs men spellistor, favoriter och lyssningar sparas. Den tas bort efter ${missingKeepDays()} dagar om filen inte kommer tillbaka (Hälsokontroll → Titlar vars fil saknas)`
    : `${lib.name}: ${marked} låtar hittades inte. De döljs men spellistor, favoriter och lyssningar sparas. De tas bort efter ${missingKeepDays()} dagar om filerna inte kommer tillbaka (Hälsokontroll → Titlar vars fil saknas)`);
  status.phase = 'Musikvideor';
  try { await mvideo.syncVideos(lib, videoFiles, { list, allFiles, status }); } catch (e) { scanWarn(status, `${lib.name}: musikvideorna kunde inte läsas (${e.message})`); }
}

// ---------------- API-hjälpare ----------------
// Låtar och album vars fil saknas (missing_since, se scanMusic) visas inte i listor, sökning, hyllor eller spellistor –
// raderna finns kvar med spellistor, favoriter och lyssningar tills filen kommer tillbaka. Artister döljs när de inte
// har något album som visas (HAS_ALBUM). Uppslag på id (albumsidan, strömmen) hittar dem ändå.
export const HERE_T = ' AND t.missing_since IS NULL', HERE_AL = ' AND al.missing_since IS NULL';
/** Artisten (alias ar) har ett album som visas */
export const HAS_ALBUM = 'EXISTS (SELECT 1 FROM albums a WHERE a.artist_id=ar.id AND a.missing_since IS NULL)';
const ALBUM_COLS = `al.id, al.title, al.year, al.genre, al.cover, al.added, al.library_id, ar.id AS artist_id, ar.name AS artist,
  (SELECT COUNT(*) FROM tracks t WHERE t.album_id=al.id${HERE_T}) AS tracks, (SELECT SUM(duration) FROM tracks t WHERE t.album_id=al.id${HERE_T}) AS duration`;
const ALBUM_FROM = 'FROM albums al LEFT JOIN artists ar ON ar.id=al.artist_id';
const ALBUM_SQL = `SELECT ${ALBUM_COLS} ${ALBUM_FROM}`;
const shapeAlbum = (a) => ({ id: a.id, title: a.title, year: a.year, genre: a.genre, cover: !!a.cover, artist: a.artist, artistId: a.artist_id, tracks: a.tracks, duration: a.duration, added: a.added });
const TRACK_COLS = `t.id, t.title, t.track_no, t.disc_no, t.duration, t.codec, t.bitrate, t.album_id, al.title AS album, al.cover, ar.name AS artist, t.artist_id,
  t.rg_track, t.rg_album, t.rg_peak, t.rg_album_peak, al.rg_gain AS al_gain, al.rg_peak AS al_peak, t.gl,
  (SELECT v.id FROM music_videos v WHERE v.track_id=t.id ORDER BY v.kind != 'video', v.id LIMIT 1) AS mv`;
const TRACK_FROM = 'FROM tracks t LEFT JOIN albums al ON al.id=t.album_id LEFT JOIN artists ar ON ar.id=t.artist_id';
export const TRACK_SQL = `SELECT ${TRACK_COLS} ${TRACK_FROM}`;
export const shapeTrack = (t, favs) => ({ id: t.id, title: t.title, track: t.track_no, disc: t.disc_no, duration: t.duration, codec: t.codec,
  // Tillägg: filens bithastighet i kbit/s (null om okänd) – webben väljer kvalitet utanför hemmet efter den
  bitrate: t.bitrate ? Math.round(t.bitrate / 1000) : null,
  albumId: t.album_id, album: t.album, cover: !!t.cover, artist: t.artist, artistId: t.artist_id, favorite: favs ? favs.has(t.id) : undefined,
  // Jämn ljudnivå: dB mot -18 LUFS (spårets värde, annars albumets) och toppvärde (linjärt) – null om okänt
  gain: t.rg_track ?? t.rg_album ?? null, albumGain: t.rg_album ?? t.al_gain ?? null, peak: t.rg_peak ?? null,
  // Albumläge: albumets toppvärde (tagg, annars högsta spårets). Glapplöst: trim och tystnad i kanterna (gapless.js), null = okänt
  albumPeak: t.rg_album_peak ?? t.al_peak ?? null, gapless: gapless.shapeGapless(t.gl),
  // Tillägg: musikvideons id när låten har en (musicvideos.js) – fältet saknas annars
  video: t.mv ?? undefined });

export function albums(libId, sort = 'title', limit = 5000) {
  const order = { title: 'al.sort_title', added: 'al.added DESC', year: 'al.year DESC, al.sort_title', artist: 'ar.sort_name, al.year', __proto__: null }[sort] || 'al.sort_title';
  return all(`${ALBUM_SQL} WHERE al.library_id=?${HERE_AL} ORDER BY ${order} LIMIT ?`, libId, limit).map(shapeAlbum);
}
export function album(id, uid) {
  const a = get(`${ALBUM_SQL} WHERE al.id=?`, id);
  if (!a || !libOk(uid, a.library_id)) return null;
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(r => r.track_id));
  return { ...shapeAlbum(a), trackList: all(`${TRACK_SQL} WHERE t.album_id=?${HERE_T} ORDER BY t.disc_no, t.track_no, t.title`, id).map(t => shapeTrack(t, favs)) };
}
export function artists(libId) {
  return all(`SELECT ar.id, ar.name, (SELECT COUNT(*) FROM albums a WHERE a.artist_id=ar.id AND a.missing_since IS NULL) AS albums,
    (SELECT a.id FROM albums a WHERE a.artist_id=ar.id AND a.cover=1 AND a.missing_since IS NULL ORDER BY a.year DESC LIMIT 1) AS cover_album
    FROM artists ar WHERE ar.library_id=? AND ${HAS_ALBUM} ORDER BY ar.sort_name`, libId);
}
export function artist(id, uid) {
  const a = get('SELECT * FROM artists WHERE id=?', id);
  if (!a || !libOk(uid, a.library_id)) return null;
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(r => r.track_id));
  // Artistens spår och spåren på artistens album via index (med OR över två tabeller gick SQLite igenom alla spår)
  const popular = all(`${TRACK_SQL} WHERE t.missing_since IS NULL AND t.id IN (SELECT id FROM tracks WHERE artist_id=?1 UNION SELECT x.id FROM albums a JOIN tracks x ON x.album_id=a.id WHERE a.artist_id=?1) ORDER BY (SELECT COUNT(*) FROM track_plays p WHERE p.track_id=t.id) DESC, t.title LIMIT 10`, id).map(t => shapeTrack(t, favs));
  return { id: a.id, name: a.name, albums: all(`${ALBUM_SQL} WHERE al.artist_id=?${HERE_AL} ORDER BY al.year DESC`, id).map(shapeAlbum), popular };
}
/**
 * Sök artister, album och låtar (rankat, se search.js). libId = bara det biblioteket (null = alla musikbibliotek).
 * Album hittas även på artistens namn och låtar på "artist låt" (sekundär nyckel, rankas lägre).
 * limits = högsta antal per grupp. Fälten är desamma som tidigare (apparna läser dem).
 */
export function searchMusic(q, uid, libId = null, limits = { artists: 20, albums: 30, tracks: 50 }) {
  const Q = typeof q === 'string' ? parseQuery(q) : q;
  if (Q.empty) return { artists: [], albums: [], tracks: [] };
  // Ett bibliotek, eller alla som användaren får se (rättigheter per användare)
  const lib = (a) => { const f = libFilter(uid, `${a}.library_id`); return libId == null ? { where: '1' + f.sql, params: f.params } : { where: `${a}.library_id=?${f.sql}`, params: [libId, ...f.params] }; };
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(r => r.track_id));
  const la = lib('ar'), lb = lib('al'), lt = lib('t');
  // Album och låtar: rankningen på id och nycklar; de fullständiga raderna (antal spår, musikvideo …) bara för de bästa
  return {
    artists: ranked({ from: 'FROM artists ar', cols: 'ar.id, ar.name, ar.name AS _t', key: 'ar.skey',
      pop: '(SELECT COUNT(*) FROM albums a WHERE a.artist_id=ar.id AND a.missing_since IS NULL)',
      where: `${la.where} AND ${HAS_ALBUM}`, params: la.params }, Q, limits.artists)
      .map(r => ({ id: r.id, name: r.name })),
    albums: ranked({ from: ALBUM_FROM, cols: 'al.id, al.title AS _t', key: 'al.skey', key2: 'ar.skey', blob: "al.skeyc || ' ' || COALESCE(ar.skeyc, '')", year: 'al.year',
      own: 'al.skeyc', via: 'al.artist_id IN (SELECT id FROM artists WHERE instr(skeyc, ?) > 0)',
      fetch: (ids) => all(`${ALBUM_SQL} WHERE al.id IN (${ids.map(() => '?').join(',')})`, ...ids),
      where: lb.where + HERE_AL, params: lb.params }, Q, limits.albums).map(shapeAlbum),
    tracks: ranked({ from: 'FROM tracks t LEFT JOIN artists ar ON ar.id=t.artist_id', cols: 't.id, t.title AS _t', key: 't.skey', key2: "COALESCE(ar.skey, '') || ' ' || t.skey", blob: "t.skeyc || ' ' || COALESCE(ar.skeyc, '')",
      own: 't.skeyc', via: 't.artist_id IN (SELECT id FROM artists WHERE instr(skeyc, ?) > 0)',
      fetch: (ids) => all(`${TRACK_SQL} WHERE t.id IN (${ids.map(() => '?').join(',')})`, ...ids),
      where: lt.where + HERE_T, params: lt.params }, Q, limits.tracks).map(t => shapeTrack(t, favs))
  };
}
export function musicHome(libId, uid) {
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(r => r.track_id));
  return {
    recentAlbums: all(`${ALBUM_SQL} WHERE al.library_id=?${HERE_AL} ORDER BY al.added DESC LIMIT 24`, libId).map(shapeAlbum),
    // Senast spelade först; biblioteket filtreras före LIMIT (annars kan andra bibliotek tränga undan albumen)
    recentlyPlayed: all(`${ALBUM_SQL} JOIN (SELECT t.album_id, MAX(p.ts) AS last FROM track_plays p JOIN tracks t ON t.id=p.track_id
      WHERE p.user_id=? AND t.library_id=?${HERE_T} GROUP BY t.album_id ORDER BY last DESC LIMIT 24) r ON r.album_id=al.id WHERE 1${HERE_AL} ORDER BY r.last DESC`, uid, libId).map(shapeAlbum),
    favorites: all(`${TRACK_SQL} WHERE t.library_id=?${HERE_T} AND t.id IN (SELECT track_id FROM favorites WHERE user_id=?) ORDER BY al.sort_title, t.disc_no, t.track_no LIMIT 500`, libId, uid).map(t => shapeTrack(t, favs)),
    stats: get(`SELECT (SELECT COUNT(*) FROM artists ar WHERE library_id=? AND ${HAS_ALBUM}) AS artists, (SELECT COUNT(*) FROM albums WHERE library_id=? AND missing_since IS NULL) AS albums,
      (SELECT COUNT(*) FROM tracks WHERE library_id=? AND missing_since IS NULL) AS tracks`, libId, libId, libId)
  };
}
/**
 * Sätter spellistans låtar (i ordning) från en klient som bara ser låtarna som visas (webben, musikappar). Låtar som
 * inte visas – filen saknas, eller ett bibliotek profilen inte får se – står kvar framför samma synliga låt som förut
 * (eller sist); finns den inte längre i listan, efter lika många synliga låtar som förut. ok(id) = får låten läggas
 * till. Anropas inuti en transaktion.
 */
export function setPlaylistTracks(pid, uid, ids, ok, max = 5000) {
  const f = libFilter(uid, 't.library_id');
  const cur = all(`SELECT i.track_id, t.id IS NOT NULL AS shown FROM playlist_items i LEFT JOIN tracks t ON t.id=i.track_id${HERE_T}${f.sql}
    WHERE i.playlist_id=? ORDER BY i.pos`, ...f.params, pid);
  // En låt som inte visas och redan står i listan (en app med en gammal lista) läggs inte till en gång till
  const kept = new Set(cur.filter(r => !r.shown).map(r => r.track_id));
  const add = ids.slice(0, max).map(Number).filter(id => !kept.has(id) && ok(id));
  const hidden = [];
  let n = 0;
  for (let i = 0; i < cur.length; i++) {
    if (cur[i].shown) { n++; continue; }
    const next = cur.slice(i + 1).find(r => r.shown)?.track_id;
    const at = next == null ? add.length : add.indexOf(next);
    hidden.push({ id: cur[i].track_id, at: at < 0 ? Math.min(n, add.length) : at });
  }
  hidden.sort((a, b) => a.at - b.at); // stabil: inbördes ordning kvar
  const out = [];
  let h = 0;
  for (let i = 0; i <= add.length; i++) {
    while (h < hidden.length && hidden[h].at <= i) out.push(hidden[h++].id);
    if (i < add.length) out.push(add[i]);
  }
  run('DELETE FROM playlist_items WHERE playlist_id=?', pid);
  out.forEach((id, pos) => run('INSERT INTO playlist_items(playlist_id,track_id,pos) VALUES(?,?,?)', pid, id, pos));
}
/** Spellistans låtar som visas för profilen, i ordning (index som musikappar använder) */
export const shownPlaylistIds = (pid, uid) => { const f = libFilter(uid, 't.library_id');
  return all(`SELECT i.track_id FROM playlist_items i JOIN tracks t ON t.id=i.track_id WHERE i.playlist_id=?${HERE_T}${f.sql} ORDER BY i.pos`, pid, ...f.params).map(r => r.track_id); };
export function playlists(uid) {
  // Spår i bibliotek som användaren inte får se räknas inte (och visas inte i listan)
  const f = libFilter(uid, 't.library_id');
  return all(`SELECT p.id, p.name, p.created, COUNT(t.id) AS tracks, SUM(t.duration) AS duration FROM playlists p
    LEFT JOIN playlist_items i ON i.playlist_id=p.id LEFT JOIN tracks t ON t.id=i.track_id${HERE_T}${f.sql} WHERE p.user_id=? GROUP BY p.id ORDER BY p.name`, ...f.params, uid);
}
export function playlist(id, uid) {
  const p = get('SELECT * FROM playlists WHERE id=? AND user_id=?', id, uid);
  if (!p) return null;
  const favs = new Set(all('SELECT track_id FROM favorites WHERE user_id=?', uid).map(r => r.track_id));
  const f = libFilter(uid, 't.library_id');
  return { id: p.id, name: p.name, trackList: all(`${TRACK_SQL} JOIN playlist_items i ON i.track_id=t.id WHERE i.playlist_id=?${HERE_T}${f.sql} ORDER BY i.pos`, id, ...f.params).map(t => shapeTrack(t, favs)) };
}

// ---------------- strömning av ljud ----------------
const MIME = { mp3: 'audio/mpeg', aac: 'audio/aac', flac: 'audio/flac', vorbis: 'audio/ogg', opus: 'audio/ogg', alac: 'audio/mp4', pcm_s16le: 'audio/wav' };
const EXT_MIME = { '.m4b': 'audio/mp4', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav' };
// Omkodningar som pågår: { uid, file, p }. Tak per användare och totalt (varje förfrågan är en egen ffmpeg).
// Spolning ger en ny förfrågan för samma spår – den äldre stoppas då i stället för att räknas mot taket.
const audioJobs = new Set();
export const AUDIO_LIMITS = { user: 3, total: 8 };
export const audioTranscodes = () => audioJobs.size;
/** Direkt om klienten klarar formatet (med Range för spolning), annars omkodning till AAC (eller MP3) i realtid. */
// through (valfri): takten för ljudböcker i webbläsaren utanför hemmet (server/pace.js) – bara när filen skickas som den är
export function streamTrack(req, res, t, query, uid = 0, { through = null } = {}) {
  const caps = new Set(String(query.get('a') || 'mp3,aac,flac,opus,vorbis').split(','));
  const ext = path.extname(t.path).toLowerCase();
  const direct = caps.has(t.codec) && EXT_MIME[ext] && !(t.codec === 'alac');
  const maxKbps = parseInt(query.get('br')) || 0; // t.ex. 192 i bilen på mobilnät
  if (direct && !(maxKbps && t.bitrate && t.bitrate / 1000 > maxKbps * 1.5)) {
    let st; try { st = fs.statSync(t.path); } catch { return fail(res, 404, 'Filen saknas'); }
    const headers = { 'Content-Type': EXT_MIME[ext], 'Cache-Control': 'private, max-age=3600' };
    // M4A/M4B med moov sist (eller ett stort omslag i taggarna): moov skickas först så att spelaren kan börja direkt (moovfirst.js)
    if (moovfirst.EXTS.has(ext)) return void moovfirst.planFor(t.path, st).then(plan => plan ? moovfirst.servePlan(req, res, t.path, plan, headers, { through }) : streamFile(req, res, t.path, st.size, headers, { through }));
    return streamFile(req, res, t.path, st.size, headers, { through });
  }
  const ss = Math.max(0, parseFloat(query.get('ss')) || 0);
  const kbps = Math.min(320, maxKbps || 256);
  const useMp3 = !caps.has('aac');
  // gl=1 (webbens glapplösa spelare): FLAC utan kodarfördröjning när webbläsaren spelar FLAC och ingen bithastighet är begärd
  const lossless = query.get('gl') === '1' && caps.has('flac') && !maxKbps;
  // fmt=opus (webben utanför hemmet): Opus i Ogg – bättre ljud per kbit/s än AAC, och avkodaren tar själv bort kodarens
  // fördröjning (exakt längd, glapplöst). Bara när klienten säger att den spelar Opus och ffmpeg har libopus.
  const opus = !lossless && query.get('fmt') === 'opus' && caps.has('opus') && ffcaps.encoders.has('libopus');
  const type = lossless ? 'audio/flac' : opus ? 'audio/ogg' : useMp3 ? 'audio/mpeg' : 'audio/aac';
  // AAC och MP3 över 48 kHz (hög upplösning) räknas om till 48 kHz – fler sampel ger inget hörbart på låg bithastighet
  const rate = !lossless && !opus && t.sample_rate > 48000 ? 48000 : (t.sample_rate || 0);
  // Kodarens fördröjning i början (sampel i utdatans takt) för klienter som vill skära bort den (webbens glapplösa spelare)
  const delay = lossless || opus ? 0 : useMp3 ? 1105 : 1024;
  const head = { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Transcoded': '1', ...(lossless ? {} : { 'X-Bitrate': String(kbps) }),
    ...(delay && rate ? { 'X-Encoder-Delay': String(delay), 'X-Sample-Rate': String(rate) } : {}) };
  if (req.method === 'HEAD') { res.writeHead(200, head); return res.end(); }
  for (const x of audioJobs) if (x.uid === uid && x.file === t.path) { audioJobs.delete(x); x.p.kill('SIGKILL'); }
  if ([...audioJobs].filter(x => x.uid === uid).length >= AUDIO_LIMITS.user || audioJobs.size >= AUDIO_LIMITS.total)
    return fail(res, 503, 'För många ljudströmmar omkodas samtidigt just nu. Försök igen strax');
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', ...(ss ? ['-ss', String(ss)] : []), '-i', t.path,
    '-map', '0:a:0', '-vn', ...(lossless ? ['-c:a', 'flac', '-compression_level', '1', '-f', 'flac']
      : opus ? ['-c:a', 'libopus', '-b:a', `${kbps}k`, '-f', 'ogg']
        : [...(rate && rate !== t.sample_rate ? ['-ar', String(rate)] : []), ...(useMp3 ? ['-c:a', 'libmp3lame', '-b:a', `${kbps}k`, '-f', 'mp3'] : ['-c:a', 'aac', '-b:a', `${kbps}k`, '-f', 'adts'])]), 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'ignore'] });
  const job = { uid, file: t.path, p };
  audioJobs.add(job);
  p.on('close', () => audioJobs.delete(job));
  p.on('error', (e) => {
    audioJobs.delete(job);
    console.warn('[music] kunde inte starta ffmpeg:', e.message);
    if (!res.headersSent) fail(res, 500, 'Omkodningen kunde inte startas'); else res.destroy();
  });
  res.writeHead(200, head);
  pipeline(p.stdout, res, () => p.kill('SIGKILL'));
  req.on('close', () => p.kill('SIGKILL'));
}
export const coverPath = (albumIdNum) => { const f = coverFile(albumIdNum); return fs.existsSync(f) ? f : null; };
