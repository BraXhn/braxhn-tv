// Flera versioner av samma film (t.ex. 4K och 1080p).
// Varje fil är en egen rad i items; versionerna pekar på huvudraden med version_of. Listor, sök,
// rekommendationer och statistik visar bara huvudraden (version_of IS NULL). Framsteg, Min lista
// och metadata hör till huvudraden – uppspelningen väljer den version som passar klienten bäst.
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, tx, IMAGES } from './db.js';
import * as colors from './imgcolor.js';
import { tr } from './i18n.js';
import { withParts } from './stacks.js';
import { partOf, splitPart, splitBracket } from './partname.js';

// Kolumner som beskriver filmen (inte filen) – flyttas till en ny huvudrad när huvudfilen försvinner
const META_COLS = 'title, sort_title, year, overview, rating, tmdb_id, meta_done, poster, backdrop, genres, cert, age, collection_id, match_locked, added, credits_done, trailer_yt, tagline, locked, img_locked, logo, tmdb_fetched';

/** Grupperingsnyckel: samma titel och år i samma bibliotek. Filer utan årtal grupperas aldrig (för osäkert). */
export function versionKey(parsed) {
  if (parsed?.part) return null; // del 1/2 av samma film är inte versioner
  return parsed?.year && parsed.title ? `${parsed.title.normalize('NFC').toLowerCase()}\u0000${parsed.year}` : null;
}

/** Flyttar framsteg och Min lista från en rad till en annan (sedd vinner, senaste positionen gäller) */
export function mergeInto(fromId, toId) {
  run(`INSERT INTO progress(user_id,item_id,position,duration,watched,updated)
    SELECT user_id, ?, position, duration, watched, updated FROM progress WHERE item_id=?
    ON CONFLICT(user_id,item_id) DO UPDATE SET watched=MAX(watched,excluded.watched),
      position=CASE WHEN excluded.updated > updated THEN excluded.position ELSE position END,
      duration=COALESCE(duration, excluded.duration), updated=MAX(updated, excluded.updated)`, toId, fromId);
  run('DELETE FROM progress WHERE item_id=?', fromId);
  run('INSERT OR IGNORE INTO watchlist(user_id,item_id,added) SELECT user_id, ?, added FROM watchlist WHERE item_id=?', toId, fromId);
  run('DELETE FROM watchlist WHERE item_id=?', fromId);
  // Egna samlingar följer med filmen (samma plats i samlingen)
  run('INSERT OR IGNORE INTO custom_collection_items(collection_id,item_id,pos,added) SELECT collection_id, ?, pos, added FROM custom_collection_items WHERE item_id=?', toId, fromId);
  run('DELETE FROM custom_collection_items WHERE item_id=?', fromId);
  // Uppspelningshistoriken (activity.js) räknas på filmen
  try { run('UPDATE plays SET item_id=? WHERE item_id=?', toId, fromId); } catch {}
  // Rollista och trailers följer med filmen (people.js/trailers.js)
  try { run('UPDATE OR IGNORE item_people SET item_id=? WHERE item_id=?', toId, fromId); run('DELETE FROM item_people WHERE item_id=?', fromId); } catch {}
  try { run('UPDATE trailers SET item_id=? WHERE item_id=?', toId, fromId); } catch {}
  // Egna betyg (ratings.js): filmens betyg vinner om profilen betygsatt båda
  run('INSERT OR IGNORE INTO item_ratings(user_id,item_id,value,updated) SELECT user_id, ?, value, updated FROM item_ratings WHERE item_id=?', toId, fromId);
  run('DELETE FROM item_ratings WHERE item_id=?', fromId);
  // Temamusiken följer med om filmen saknar egen
  run('UPDATE items SET theme=(SELECT theme FROM items WHERE id=?) WHERE id=? AND theme IS NULL', fromId, toId);
}

/**
 * Grupperar filmfiler i ett bibliotek som tolkas till samma titel+år. Bara strängjämförelser – inga filer läses.
 * En befintlig huvudrad behålls (framsteg och metadata sitter där); annars blir den äldsta raden huvudrad.
 * parse = scannerns parseMovie (skickas in för att undvika cirkulära importer).
 */
export function groupVersions(lib, parse) {
  if (lib.type !== 'movie') return 0;
  // Del 2, 3 … av en delad film (stacks.js) följer del 1 och grupperas inte själva
  const rows = all(`SELECT id, path, year, version_of, tmdb_id, meta_done, match_locked, part FROM items WHERE library_id=? AND kind='movie' AND path IS NOT NULL AND stack_of IS NULL ORDER BY id`, lib.id);
  // Två filer är samma film om de har samma titel+år i filnamnet ELLER matchats till samma TMDB-film
  // (t.ex. svensk och engelsk titel, eller en fil utan årtal). Unionfind över båda nycklarna.
  const parent = new Map(rows.map(r => [r.id, r.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const owner = new Map();
  const link = (key, id) => { if (!key) return; const o = owner.get(key); if (o == null) owner.set(key, id); else parent.set(find(id), find(o)); };
  for (const r of rows) {
    const p0 = parse(r.path);
    // Del 1 av en komplett delad film är hela filmen: den grupperas på titel+år som en vanlig fil
    const p = r.part === 1 && p0?.part ? { ...p0, part: undefined } : p0;
    link(versionKey(p), r.id);
    // Samma TMDB-film – men bara om filnamnets årtal (om det finns) stämmer med filmens: skydd mot äldre felmatchningar
    if (r.tmdb_id && r.meta_done === 1 && (!p?.year || !r.year || Math.abs(p.year - r.year) <= 1)) link(`tmdb:${r.tmdb_id}`, r.id);
  }
  const groups = new Map();
  for (const r of rows) {
    const k = find(r.id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  let changed = 0;
  tx(() => {
    for (const g of groups.values()) {
      if (g.length === 1) {
        // Ensam kvar (t.ex. omdöpt): blir en egen film och får egen metadata
        if (g[0].version_of != null) { run('UPDATE items SET version_of=NULL, meta_done=0 WHERE id=?', g[0].id); changed++; }
        continue;
      }
      const mains = g.filter(r => r.version_of == null);
      // Huvudrad: den som redan har versioner, annars en med metadata (helst handmatchad), annars den äldsta
      const main = mains.find(m => g.some(r => r.version_of === m.id)) || mains.find(m => m.match_locked && m.meta_done === 1)
        || mains.find(m => m.meta_done === 1 && m.tmdb_id) || mains[0] || g[0];
      if (main.version_of != null) { run('UPDATE items SET version_of=NULL, meta_done=0 WHERE id=?', main.id); changed++; }
      for (const r of g) {
        if (r === main || r.version_of === main.id) continue;
        run('UPDATE items SET version_of=? WHERE id=?', main.id, r.id);
        mergeInto(r.id, main.id);
        changed++;
      }
    }
  });
  if (changed) console.log(`[scan] ${lib.name}: ${changed} filmversioner grupperades om`);
  return changed;
}

/**
 * Anropas (i skannerns transaktion) innan försvunna rader tas bort: en huvudrad som försvinner men har
 * versioner kvar ersätts av den bästa kvarvarande versionen, som tar över metadata, framsteg och Min lista.
 * Returnerar bildflyttar [{ from, to }] som görs efter transaktionen.
 */
export function promoteVersions(missingIds) {
  const gone = new Set(missingIds);
  const moves = [];
  for (const id of missingIds) {
    // En version vars fil också saknas (missing_since) tar inte över – den kan inte spelas
    // Del 2 … av en delad film kan inte ta över (den spelas bara tillsammans med del 1)
    const left = all('SELECT id, width, height FROM items WHERE version_of=? AND missing_since IS NULL AND stack_of IS NULL ORDER BY id', id).filter(r => !gone.has(r.id));
    if (!left.length) continue;
    const best = left.slice().sort((a, b) => (b.width || 0) - (a.width || 0) || (b.height || 0) - (a.height || 0) || a.id - b.id)[0];
    moves.push(promoteTo(id, best.id));
  }
  return moves;
}
/** Versionen toId blir filmens huvudrad i stället för fromId: metadata, övriga versioner, framsteg och Min lista
 *  flyttas. Ger bildflytten { from, to } (moveImages efter transaktionen). */
export function promoteTo(fromId, toId) {
  run(`UPDATE items SET (${META_COLS}) = (SELECT ${META_COLS} FROM items WHERE id=?), version_of=NULL WHERE id=?`, fromId, toId);
  run('UPDATE items SET version_of=? WHERE version_of=? AND id != ?', toId, fromId, toId);
  run('UPDATE items SET version_of=? WHERE id=?', toId, fromId);
  mergeInto(fromId, toId);
  // Profilernas val av version gällde filmen
  try { run('UPDATE OR REPLACE version_pick SET item_id=? WHERE item_id=?', toId, fromId); } catch {}
  return { from: fromId, to: toId };
}
/** Affisch och bakgrund följer med till den nya huvudraden (filnamnen bygger på id) */
export function moveImages(moves) {
  for (const { from, to } of moves) {
    for (const t of ['poster', 'backdrop']) {
      try { fs.renameSync(path.join(IMAGES, `${from}-${t}.jpg`), path.join(IMAGES, `${to}-${t}.jpg`)); } catch {}
    }
    try { fs.renameSync(path.join(IMAGES, `${from}-logo.png`), path.join(IMAGES, `${to}-logo.png`)); } catch {}
    colors.forget(to, ['poster', 'backdrop']);
  }
}

/** Huvudraden och dess versioner (huvudraden först) – filmer och avsnitt */
export function versionsOf(main) {
  // Avsnitt får versioner när samma avsnitt finns i två mappar av samma serie (scanner.js mergeShows)
  if (!main || (main.kind !== 'movie' && main.kind !== 'episode')) return main ? [main] : [];
  // Del 2, 3 … av en delad film är inga versioner – de följer med del 1 (withParts, stacks.js)
  return [main, ...all('SELECT * FROM items WHERE version_of=? AND stack_of IS NULL ORDER BY id', main.id)].map(withParts);
}

const HDR_NAME = { hdr10: 'HDR10', dovi: 'Dolby Vision', hlg: 'HLG' };
export function resolutionLabel(r, lang = 'sv') {
  const w = r.width || 0, h = r.height || 0;
  const res = w >= 3200 || h >= 1800 ? '4K' : w >= 1700 || h >= 1000 ? '1080p' : w >= 1100 || h >= 700 ? '720p' : h ? `${h}p` : tr(lang, 'Okänd upplösning');
  return res + (r.hdr ? ' ' + (HDR_NAME[r.hdr] || String(r.hdr).toUpperCase()) : '');
}
/** Versionsetikett: filnamnets suffix efter "Titel (År)", t.ex. "Director's Cut"; annars upplösningen */
// Releasenamnens brus ("SWEDISH.DVDRip.XviD-GRP"): då säger upplösningen mer
const RELEASE = /\b(?:dvdrip|bdrip|brrip|bluray|blu-ray|web-?dl|webrip|hdtv|hdrip|dvdscr|xvid|divx|x264|x265|h264|h265|hevc|avc|aac|ac3|dts|swedish|nordic|swesub|danish|norwegian|proper|repack|internal|limited)\b/i;
export function versionLabel(r, lang = 'sv') {
  let base = path.basename(r.path || '', path.extname(r.path || ''));
  // Delmarkeringen ("CD01", "part 1") hör inte till versionens namn
  const sp = splitPart(base) || (r.parts?.length > 1 ? splitBracket(base) : null);
  if (sp && (sp.before || sp.after)) base = [sp.before, sp.after].filter(Boolean).join(' ');
  const m = base.match(/^(.*)[\s._(\[-]((?:19|20)\d\d)[)\]]?(.*)$/);
  const suf = (m ? m[3] : '').replace(/[._]+/g, ' ').replace(/^[\s\-–)\]]+/, '').replace(/[\s\-–\[(]+$/, '').replace(/\s+/g, ' ').trim();
  if (!suf || /^(2160p|1080p|720p|576p|480p|4k|uhd)\b/i.test(suf) || RELEASE.test(suf)) return resolutionLabel(r, lang);
  return suf.slice(0, 40);
}
/** Lista för klienter: [{ id, label, width, height, hdr, size, vcodec, duration, file, folder, parts, part, complete }]
 *  med unika etiketter (lang: server/i18n.js). Tillägg: duration (s), file (filnamnet), folder (mappen), parts (antal
 *  delar när filmen är delad i flera filer), part (filen är bara en del av filmen) och complete (false = troligen
 *  inte hela filmen: en ensam del, eller mycket kortare än filmens längd). */
export function versionList(rows, lang = 'sv', runtime = 0) {
  const longest = Math.max(0, ...rows.map(r => r.duration || 0));
  const out = rows.map(r => ({ id: r.id, label: versionLabel(r, lang), width: r.width, height: r.height, hdr: r.hdr || null, size: r.size, vcodec: r.vcodec,
    duration: r.duration ? Math.round(r.duration) : null, file: path.basename(r.path || ''), folder: path.basename(path.dirname(r.path || '')),
    ...(r.parts?.length > 1 ? { parts: r.parts.length } : {}), ...(lonePart(r) ? { part: partOf(r.path).part } : {}),
    complete: isComplete(r, runtime, longest) }));
  const seen = new Map();
  for (const v of out) seen.set(v.label, (seen.get(v.label) || 0) + 1);
  const n = new Map();
  for (const v of out) if (seen.get(v.label) > 1) { const k = (n.get(v.label) || 0) + 1; n.set(v.label, k); v.label = `${v.label} (${k})`; }
  return out;
}

/** En ensam del av en film (t.ex. bara "CD01" – del 2 saknas, eller den andra delen ligger i en annan mapp) */
export const lonePart = (r) => !(r.parts?.length > 1) && !!partOf(r.path || '');
/** Är versionen troligen hela filmen? Inte en ensam del, och inte mycket kortare än filmens längd från TMDB
 *  (runtime i minuter) eller än den längsta versionen (då är den troligen en del eller trasig). */
export function isComplete(r, runtime = 0, longest = 0) {
  if (lonePart(r)) return false;
  const d = r.duration || 0;
  if (!d) return true;
  if (runtime > 0 && d < runtime * 60 * 0.7) return false;
  return !(longest > 0 && d < longest * 0.7);
}
/** Hela versioner först, bland dem de som ligger närmast filmens längd (runtime i minuter, annars den längsta). Två
 *  versioner som skiljer sig mindre än 5 % (minst 3 minuter) räknas som lika långa – annars avgjorde en sekund i
 *  stället för upplösningen. */
export function completeFirst(rows, runtime = 0) {
  const longest = Math.max(0, ...rows.map(r => r.duration || 0));
  const full = rows.filter(r => isComplete(r, runtime, longest));
  if (!full.length) return rows;
  const target = runtime > 0 ? runtime * 60 : longest;
  const known = full.filter(r => r.duration > 0);
  if (!known.length || !(target > 0)) return full;
  const dist = (r) => Math.abs(r.duration - target);
  const best = Math.min(...known.map(dist));
  return full.filter(r => !(r.duration > 0) || dist(r) - best <= Math.max(180, 0.05 * target));
}
/** Versionen som titelsidan visar när profilen inte valt och ingen enhet frågat: hela filmen, närmast filmens längd,
 *  sedan högst upplösning, sedan störst fil */
export function defaultVersion(rows, runtime = 0) {
  if (rows.length < 2) return rows[0];
  return completeFirst(rows, runtime).slice().sort((a, b) => ((b.width || 0) - (a.width || 0)) || ((b.height || 0) - (a.height || 0))
    || ((b.size || 0) - (a.size || 0)) || ((a.version_of == null ? 0 : 1) - (b.version_of == null ? 0 : 1)) || (a.id - b.id))[0];
}

/**
 * Väljer bästa versionen för klienten. Först bort med versioner som troligen inte är hela filmen (en ensam del, eller
 * mycket kortare än filmens längd från TMDB – runtime i minuter); bland de hela de som ligger närmast filmens längd.
 * Sedan helst en som kan spelas direkt eller remuxas (ingen omkodning),
 * då den med högst upplösning; annars den högsta upplösningen ≤ önskad kvalitet (maxH).
 * Rankningen görs utan ljud-/undertextval så att valet inte ändras när man byter spår.
 */
export function chooseVersion(rows, o, decide, maxH = null, runtime = 0) {
  if (rows.length < 2) return rows[0];
  rows = completeFirst(rows, runtime);
  if (rows.length < 2) return rows[0];
  const base = { ...o, audio: '', sub: '' };
  const rank = { direct: 0, remux: 1, transcode: 2 };
  const scored = rows.map(r => ({ r, mode: decide(r, base).mode, h: r.height || 0, w: r.width || 0 }));
  const noTx = scored.filter(x => x.mode !== 'transcode');
  const pool = noTx.length ? noTx : scored;
  pool.sort((a, b) => {
    if (!noTx.length && maxH) {
      const af = a.h <= maxH, bf = b.h <= maxH;
      if (af !== bf) return af ? -1 : 1;
      if (!af) return a.h - b.h; // alla över gränsen: minst arbete att skala ner
    }
    return (b.w - a.w) || (b.h - a.h) || (rank[a.mode] - rank[b.mode]) || ((b.r.size || 0) - (a.r.size || 0)) || ((a.r.version_of == null ? 0 : 1) - (b.r.version_of == null ? 0 : 1)) || (a.r.id - b.r.id);
  });
  return pool[0].r;
}

/** Ljud-/undertextval från en annan version (t.ex. appar som läst huvudfilens spår): översätt via språk och kodek */
export function mapTracks(o, from, to, streamsOf, subtitlesOf) {
  if (!from || from.id === to.id) return o;
  const out = { ...o };
  const toAudio = streamsOf(to).filter(s => s.type === 'audio');
  if (o.audio && !toAudio.some(a => String(a.index) === o.audio)) {
    const src = streamsOf(from).find(s => s.type === 'audio' && String(s.index) === o.audio);
    const hit = src && (toAudio.find(a => a.lang === src.lang && a.codec === src.codec) || toAudio.find(a => a.lang === src.lang));
    out.audio = hit ? String(hit.index) : '';
  }
  if (o.sub) {
    const toSubs = subtitlesOf(to);
    if (!toSubs.some(s => s.id === o.sub)) {
      const src = subtitlesOf(from).find(s => s.id === o.sub);
      const hit = src && (toSubs.find(s => s.lang === src.lang && s.bitmap === src.bitmap && s.forced === src.forced) || toSubs.find(s => s.lang === src.lang && s.bitmap === src.bitmap));
      out.sub = hit ? hit.id : '';
    }
  }
  return out;
}

/** Huvudradens id för en rad (versioner pekar på huvudraden) */
export const mainIdOf = (it) => it?.version_of || it?.id;
export const mainOf = (it) => it?.version_of ? get('SELECT * FROM items WHERE id=?', it.version_of) || it : it;

// ---- profilens val av version ----
// Valet sparas per profil och film (huvudraden) i version_pick, så att Fortsätt titta fortsätter i samma version på alla
// enheter. Ett val som inte längre finns (filen borttagen) räknas inte.
/** Sparad version för profilen (en rad ur rows) eller null */
export function pickedVersion(uid, main, rows) {
  if (!main || rows.length < 2) return null;
  const p = get('SELECT version_id FROM version_pick WHERE user_id=? AND item_id=?', uid, main.id);
  return p ? rows.find(r => r.id === p.version_id) || null : null;
}
/** Spara (versionId) eller glöm (null/0) profilens val. Ger false när versionen inte hör till filmen. */
export function setPick(uid, main, versionId, rows = versionsOf(main)) {
  if (!versionId) { run('DELETE FROM version_pick WHERE user_id=? AND item_id=?', uid, main.id); return true; }
  if (!rows.some(r => r.id === +versionId)) return false;
  run(`INSERT INTO version_pick(user_id,item_id,version_id,updated) VALUES(?,?,?,?)
    ON CONFLICT(user_id,item_id) DO UPDATE SET version_id=excluded.version_id, updated=excluded.updated`, uid, main.id, +versionId, Math.floor(Date.now() / 1000));
  return true;
}
// Filen som profilen senast fick av /playback för en film (i minnet): framsteget räknas mot den filens längd, och
// rättelsen av fel längd (correctedDuration) gäller bara när filen är filmens huvudrad.
const played = new Map();
export function notePlayed(uid, mainId, fileId) {
  played.set(`${uid}:${mainId}`, fileId);
  if (played.size > 5000) played.delete(played.keys().next().value);
}
export const playedFile = (uid, mainId) => played.get(`${uid}:${mainId}`) ?? null;
