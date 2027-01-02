import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { db, get, all, run, tx, now, getSetting, setSetting, IMAGES, dbProblem, DB_TEXT } from './db.js';
import * as jobs from './jobs.js';
import { deletionBlocked, lowPriority, fsReason, underFailed } from './util.js';
import { rootsOf, listRoots, removable, relOf, listWarnings } from './libpaths.js';
import * as localMeta from './localmeta.js';
import { AGE } from './nfo.js';
import * as subsources from './subsources.js';
import * as backoff from './backoff.js';
import * as autosubs from './autosubs.js';
import * as people from './people.js';
import { extraOf, isLegacy, syncExtras, syncThemes, THEME, pickYoutube } from './trailers.js';
import { groupVersions, promoteVersions, moveImages, mergeInto, versionKey } from './versions.js';
import * as stacks from './stacks.js';
import { matchDetail, similarity, GOOD } from './match.js';
import { createMatchSearch } from './matchsearch.js';
import { parseMovie, parseEpisode, discRoot, idsIn, clean, showName, movieFolderTitle } from './parse.js';
import { searchKey, compactKey } from './searchkey.js';
import { dropVariants } from './imgsize.js';
import * as colors from './imgcolor.js';

const pexec0 = promisify(execFile);
// Skanningens och analysens ffprobe/ffmpeg körs med lägsta prioritet – uppspelningen (ffmpeg för strömmar) går före
const pexec = (...a) => { const pr = pexec0(...a); lowPriority(pr.child, { io: a[0] === 'ffmpeg' }); return pr; };
const VIDEO = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.webm', '.ts', '.m2ts',
  '.wmv', '.mpg', '.mpeg', '.flv', '.ogv']);

export const status = { running: false, library: null, phase: '', done: 0, total: 0, last: null, warnings: [] };
// Aktivitetsindikatorn: skanning och bakgrundsanalys
jobs.addSource(() => {
  const out = [];
  if (status.running) out.push({ id: 'scan', kind: 'scan', title: `Skannar ${status.library || 'bibliotek'}`, detail: status.phase || '', done: status.done, total: status.total || null });
  const a = status.analysis;
  if (a?.running) out.push({ id: 'analysis', kind: 'analysis', title: `Analyserar ${a.library || 'bibliotek'}`, detail: a.phase || '', done: a.done, total: a.total || null });
  if (a?.queued > (a?.running ? 1 : 0)) out.push({ id: 'analysis-queue', kind: 'analysis', title: 'Väntar på analys', detail: `${a.queued - (a.running ? 1 : 0)} bibliotek i kö`, done: 0, total: null });
  return out;
});
/** Varning från skanningen (t.ex. omonterad NAS) – syns i skanningsstatus och loggen */
export function scanWarning(msg) { console.warn('[scan]', msg); status.warnings.push(msg); if (status.warnings.length > 20) status.warnings.shift(); }

// NFC: filnamn från macOS (SMB) har ofta å/ä/ö som två tecken (NFD) – annars går de inte att söka på eller slå ihop
const sortTitle = (t) => t.toLowerCase().replace(/^(the|a|an|en|ett|den|det)\s+/, '');
/** Filens sökväg relativt den av bibliotekets mappar den ligger i (lib.roots sätts i början av skanningen) */
const rel = (lib, f) => relOf(lib.roots || rootsOf(lib), f);

// Tolkning av filnamn (filmer, avsnitt, Blu-ray-mappar): server/parse.js
export { parseMovie, parseEpisode, discRoot } from './parse.js';

/** Behåll bara huvudfilmen (största .m2ts i BDMV/STREAM) per skiva; övriga klipp och BACKUP-kopior hoppas över */
export async function discMainOnly(files) {
  const best = new Map(), out = [];
  for (const f of files) {
    const root = discRoot(f);
    if (!root) { out.push(f); continue; }
    const rel = f.slice(root.length + 1).split(path.sep).map(x => x.toUpperCase());
    if (rel[1] !== 'STREAM' || rel.length !== 3) continue; // BDMV/BACKUP, PLAYLIST m.m.
    let size = 0; try { size = (await fs.promises.stat(f)).size; } catch { continue; }
    const b = best.get(root);
    if (!b || size > b.size) best.set(root, { f, size });
  }
  for (const { f } of best.values()) out.push(f);
  return out;
}

/** Tidpunkt ur en tagg ("2023-06-24T14:03:11.000000Z", "2023-06-24 14:03:11") i sekunder, null om den saknas/är orimlig
 *  (kameror utan klocka skriver 1904/1970) */
export function createdAt(v) {
  if (!v) return null;
  const s = String(v).trim().slice(0, 40).replace(/^(\d{4}):(\d\d):(\d\d)/, '$1-$2-$3').replace(/^(\d{4}-\d\d-\d\d) /, '$1T');
  const t = Date.parse(s);
  return Number.isFinite(t) && t > Date.UTC(1975, 0, 1) && t < Date.now() + 86400e3 ? Math.floor(t / 1000) : null;
}
/** Hemvideons datum: inbäddad tagg, annars filens skapelsetid (eller ändringstid om den är tidigare – kopierade filer) */
function takenOf(info, st) {
  if (info.created) return info.created;
  const b = st.birthtimeMs > 0 ? st.birthtimeMs : Infinity;
  return Math.floor(Math.min(b, st.mtimeMs) / 1000);
}
/** Hemvideons titel: filnamnet (punkter och understreck blir mellanslag) */
const homeTitle = (f) => { const b = path.basename(f, path.extname(f)); return clean(b) || b; };

/** "24000/1001" → 23.976, null om orimlig (0/0, 90000/1 i vissa MKV) */
export function fpsOf(r) {
  const [a, b] = String(r || '').split('/').map(Number);
  const f = b ? a / b : a;
  return Number.isFinite(f) && f >= 5 && f <= 120 ? Math.round(f * 1000) / 1000 : null;
}
const PROBE_FAILED = (error = '') => ({ failed: true, error, hdr: null, duration: null, container: null, vcodec: null, acodec: null, width: null, height: null, streams: '[]' });
export async function probe(file, { quiet = false } = {}) {
  // En tom fil (nedladdning som inte börjat, platshållare) går inte att läsa – inget ffprobe-anrop
  try { if ((await fs.promises.stat(file)).size === 0) return PROBE_FAILED('tom fil'); } catch {}
  try {
    const { stdout } = await pexec('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-print_format', 'json',
      '-show_format', '-show_streams', file], { maxBuffer: 16 << 20, timeout: 60000 });
    const j = JSON.parse(stdout);
    const streams = (j.streams || []).map(s => ({
      index: s.index, type: s.codec_type, codec: s.codec_name,
      lang: s.tags?.language || null, title: s.tags?.title || null,
      channels: s.channels || null, width: s.width || null, height: s.height || null,
      default: !!s.disposition?.default, forced: !!s.disposition?.forced,
      hi: !!s.disposition?.hearing_impaired,
      // Kommentarsspår och ljudbeskrivning (syntolkning) väljs aldrig automatiskt (playprefs.js)
      ...(s.disposition?.comment ? { comment: true } : {}), ...(s.disposition?.visual_impaired ? { vi: true } : {}),
      // Ljudets profil (t.ex. "Dolby TrueHD + Dolby Atmos") – bibliotekets filter för Atmos/DTS:X (libfilter.js)
      ...(s.codec_type === 'audio' && s.profile ? { profile: String(s.profile).slice(0, 80) } : {}),
      pix: s.pix_fmt || null, transfer: s.color_transfer || null, primaries: s.color_primaries || null,
      // Flätad bild (tt/bb/tb/bt) avflätas vid omkodning (stream.js)
      ...(s.codec_type === 'video' && s.field_order && s.field_order !== 'progressive' && s.field_order !== 'unknown' ? { field: s.field_order } : {}),
      // Videons märkning i MP4/MOV (hvc1, hev1, avc1 …): Apple spelar inte HEVC märkt hev1 direkt (stream.js decide)
      ...(s.codec_type === 'video' && /^[a-z0-9]{4}$/i.test(s.codec_tag_string || '') ? { tag: s.codec_tag_string.toLowerCase() } : {}),
      // Bildfrekvens (omkodningens GOP-längd i stream.js) – bara när den är rimlig
      ...(s.codec_type === 'video' ? (() => { const f = fpsOf(s.avg_frame_rate) || fpsOf(s.r_frame_rate); return f ? { fps: f } : {}; })() : {}),
      dovi: !!(s.side_data_list || []).find(d => /dovi|dolby vision/i.test(d.side_data_type || '')),
      dvProfile: (s.side_data_list || []).find(d => /dovi|dolby vision/i.test(d.side_data_type || ''))?.dv_profile ?? null,
      // Rotation i behållaren (telefoner som filmar stående) – bara när den finns
      ...(() => { const r = +((s.side_data_list || []).find(d => d.rotation != null)?.rotation ?? s.tags?.rotate ?? 0); return r ? { rotation: r } : {}; })()
    })).filter(s => ['video', 'audio', 'subtitle'].includes(s.type) && !(s.type === 'video' && ['mjpeg', 'png'].includes(s.codec)));
    const v = streams.find(s => s.type === 'video'), a = streams.find(s => s.type === 'audio');
    const hdr = !v ? null : v.transfer === 'smpte2084' ? (v.dovi ? 'dovi' : 'hdr10') : v.transfer === 'arib-std-b67' ? 'hlg' : v.dovi ? 'dovi' : null;
    // Inspelningsdatum (hemvideor): creation_time i behållaren eller en ström, Apples creationdate
    const ft = j.format?.tags || {};
    const created = createdAt(ft['com.apple.quicktime.creationdate'] || ft.creation_time || ft.date
      || (j.streams || []).map(s => s.tags?.creation_time).find(Boolean));
    // Fotobibliotek (photos.js): Apples datum med tidszon (lokal tid) och platsen enligt ISO 6709 ("+59.3293+018.0686+012.000/")
    return { hdr, created, createdLocal: ft['com.apple.quicktime.creationdate'] || null,
      location: ft['com.apple.quicktime.location.ISO6709'] || ft.location || ft['location-eng'] || null,
      duration: parseFloat(j.format?.duration) || null, container: j.format?.format_name || null,
      vcodec: v?.codec || null, acodec: a?.codec || null, width: v?.width || null, height: v?.height || null,
      streams: JSON.stringify(streams)
    };
  } catch (e) {
    if (!quiet) console.warn('[scan] ffprobe misslyckades:', file, e.message);
    return PROBE_FAILED(probeError(e));
  }
}

/** ffprobes felmeddelande utan kommandoraden (sista meningsfulla raden, t.ex. "moov atom not found") */
export function probeError(e) {
  if (e?.killed || e?.signal) return 'tidsgränsen för ffprobe gick ut';
  const lines = String(e?.stderr || e?.message || '').split('\n').map(l => l.replace(/^\[[^\]]*\]\s*/, '').trim()).filter(l => l && !/^Command failed:/.test(l));
  return (lines.find(l => /moov atom|Invalid data|EBML|could not find|End of file|corrupt|truncat/i.test(l)) || lines.pop() || 'okänt fel').slice(0, 300);
}
// Filens innehåll går inte att läsa (inte en tillfällig läsning): försöks inte igen förrän filen ändras.
// Andra fel (tidsgräns – disken vaknade för långsamt, I/O-fel) får PROBE_TRIES försök med samma storlek/tid.
const PROBE_BROKEN = /moov atom not found|Invalid data found|EBML header|could not find codec|End of file|tom fil|corrupt/i;
export const PROBE_TRIES = 3;
/** Ska filen hoppas över (tidigare misslyckad, oförändrad)? */
function probeSkip(f, size, mtime) {
  const r = get('SELECT size, mtime, error, tries FROM probe_fail WHERE path=?', f);
  return !!r && r.size === size && r.mtime === mtime && (PROBE_BROKEN.test(r.error || '') || r.tries >= PROBE_TRIES);
}
/** Kom ihåg ett misslyckande. Loggas bara första gången för filen med den här storleken/tiden. */
function probeFailed(lib, f, size, mtime, error) {
  const r = get('SELECT size, mtime, tries FROM probe_fail WHERE path=?', f);
  const same = r && r.size === size && r.mtime === mtime;
  run(`INSERT INTO probe_fail(path,library_id,size,mtime,error,tries,at) VALUES(?,?,?,?,?,1,?) ON CONFLICT(path) DO UPDATE SET
    library_id=excluded.library_id, size=excluded.size, mtime=excluded.mtime, error=excluded.error, at=excluded.at, tries=?`,
  f, lib.id, size, mtime, error, now(), same ? r.tries + 1 : 1);
  if (!same) console.warn(`[scan] ffprobe misslyckades: ${f} – ${error}${PROBE_BROKEN.test(error) ? ' (filen verkar trasig, försöks igen först när den ändras)' : ''}`);
  else if (r.tries + 1 === PROBE_TRIES) console.warn(`[scan] ffprobe misslyckades ${PROBE_TRIES} gånger: ${f}, försöks igen först när filen ändras`);
}
/** Filer som inte gick att läsa (adminsidans Hälsokontroll) */
export function unreadableFiles(limit = 500) {
  return all(`SELECT p.path, p.size, p.error, p.tries, p.at, p.library_id, l.name AS library FROM probe_fail p LEFT JOIN libraries l ON l.id=p.library_id
    ORDER BY p.at DESC LIMIT ?`, limit).map(r => ({ ...r, skipped: PROBE_BROKEN.test(r.error || '') || r.tries >= PROBE_TRIES }));
}

// Extras/, Featurettes/ m.fl. läses in som extramaterial (trailers.js extraOf) – bara provklipp och Synologys mappar hoppas över
const SKIP_DIR = /^(sample|@eaDir)$/i;
const isVideo = (name) => VIDEO.has(path.extname(name).toLowerCase()) && !/\bsample\b/i.test(name);

// Serien matchas på namnet från mappen/filen (src_name) – TMDB kan ha bytt titeln. Årtalet ingår i nyckeln
// så att "Doctor Who (1963)" och "Doctor Who (2005)" blir två serier.
// Äldre rader utan src_name matchas på titeln och får src_name ifyllt.
export const showKey = (name, year) => year ? `${name} (${year})` : name;
// Jämförelsenyckel för mappnamn: "Clarkson's Farm" = "Clarksons Farm" = "clarksons.farm" (samma serie, olika stavning)
const nkey = (k) => compactKey(searchKey(k));
const aliasesOf = (r) => { try { const a = JSON.parse(r?.src_alias || '[]'); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch { return []; } };
const keysOf = (r) => [r.src_name, ...aliasesOf(r)].filter(Boolean);
/** Seriens nycklar i biblioteket (nkey → id), även hopslagna mappnamn (src_alias). Byggs om när serier läggs till eller slås ihop. */
function showIndex(lib) {
  if (!lib._shows) {
    lib._shows = new Map();
    for (const r of all(`SELECT id, src_name, src_alias FROM items WHERE library_id=? AND kind='show' ORDER BY id`, lib.id))
      for (const k of keysOf(r)) if (!lib._shows.has(nkey(k))) lib._shows.set(nkey(k), r.id);
  }
  return lib._shows;
}
function showFor(lib, name, year, yearHint = null) {
  const key = showKey(name, year);
  const r = get(`SELECT id FROM items WHERE library_id=? AND kind='show' AND src_name=? COLLATE NOCASE`, lib.id, key);
  if (r) return r.id;
  // Samma serie med annan stavning av mappen, eller en mapp som slagits ihop med en annan (Serien går före en ny rad)
  const same = showIndex(lib).get(nkey(key));
  if (same && get(`SELECT 1 FROM items WHERE id=? AND kind='show'`, same)) return same;
  // Tidigare versioner sparade namnet utan årtal: ta över en sådan serie om årtalet inte talar emot
  // Det gamla namnet blir ett alias: avsnitt i en annan mapp utan årtal ("Alfons Åberg/" bredvid "Alfons Åberg (2013)/")
  // hör fortfarande till serien – annars flyttade regroupShows dem till en ny serie vid nästa skanning, mergeShows
  // slog ihop dem igen och loggen visade samma "delades upp eller slogs ihop" varje gång
  const old = year && get(`SELECT id, src_name, src_alias FROM items WHERE library_id=? AND kind='show' AND src_name=? COLLATE NOCASE AND (year IS NULL OR year=?)`, lib.id, name, year);
  if (old) {
    const alias = new Set(aliasesOf(old)); alias.add(old.src_name); alias.delete(key);
    run('UPDATE items SET src_name=?, src_alias=? WHERE id=?', key, JSON.stringify([...alias]), old.id);
    if (lib._shows) lib._shows.set(nkey(key), old.id);
    return old.id;
  }
  const t = get(`SELECT id FROM items WHERE library_id=? AND kind='show' AND src_name IS NULL AND title=? COLLATE NOCASE`, lib.id, name);
  if (t) { run('UPDATE items SET src_name=? WHERE id=?', key, t.id); return t.id; }
  // yearHint: årtalet i filnamnet ("Doctor.Who.2005.S01E01") – hjälper matchningen men ingår inte i nyckeln
  const id = Number(run(`INSERT INTO items(library_id,kind,title,sort_title,year,src_name,added) VALUES(?,?,?,?,?,?,?)`,
    lib.id, 'show', name, sortTitle(name), year ?? yearHint, key, now()).lastInsertRowid);
  showIndex(lib).set(nkey(key), id);
  return id;
}
/** Flytta avsnitt som ligger under fel serie (t.ex. två serier med samma namn men olika år som slogs ihop
 *  av tidigare versioner). Bara strängjämförelser – inga filer läses. */
async function regroupShows(lib) {
  lib._shows = null;
  // Seriens alla nycklar (mappnamnet och hopslagna mappar), jämförda med nkey
  const keyOf = new Map(all(`SELECT id, src_name, src_alias FROM items WHERE library_id=? AND kind='show'`, lib.id).map(r => [r.id, new Set(keysOf(r).map(nkey))]));
  const has = (id, k) => !!keyOf.get(id)?.has(nkey(k));
  const eps = all(`SELECT id, path, parent_id FROM items WHERE library_id=? AND kind='episode' AND path IS NOT NULL`, lib.id);
  // Tolkningen av alla avsnitt (ren strängbehandling, ~0,1 ms styck) görs en gång och i omgångar: ett bibliotek med
  // tiotusentals avsnitt höll annars händelseslingan i sekunder varje timskanning (strömmar och webben stod still)
  for (let i = 0; i < eps.length; i++) {
    const p = parseEpisode(rel(lib, eps[i].path));
    eps[i].p = p ? { show: p.show, year: p.year } : null;
    if (i % 500 === 499) await new Promise(r => setImmediate(r));
  }
  const touched = new Set(), years = new Map();
  // Ny tolkning av mappnamnen (t.ex. "Barn/Bluey" → "Bluey", "Paw Patrol (Svenskt tal)" → "Paw Patrol"): flyttar alla en
  // series avsnitt till samma nya nyckel som ingen annan serie har byter serien bara namn – raden behåller metadata,
  // låsning ("Fel titel?") och Min lista
  const moves = new Map();
  for (const e of eps) {
    const p = e.p;
    const k = p ? showKey(p.show, p.year) : null;
    if (!moves.has(e.parent_id)) moves.set(e.parent_id, new Set());
    moves.get(e.parent_id).add(k && !has(e.parent_id, k) ? k : '');
  }
  const taken = new Set([...keyOf.values()].flatMap(x => [...x]));
  tx(() => {
    for (const [sid, ks] of moves) {
      const [k] = ks;
      if (ks.size !== 1 || !k || taken.has(nkey(k))) continue;
      const name = k.replace(/\s\((?:19|20)\d\d\)$/, '');
      run(`UPDATE items SET src_name=?, title=CASE WHEN tmdb_id IS NULL THEN ? ELSE title END, sort_title=CASE WHEN tmdb_id IS NULL THEN ? ELSE sort_title END,
        meta_done=CASE WHEN meta_done=2 AND match_locked=0 THEN 0 ELSE meta_done END WHERE id=?`, k, name, sortTitle(name), sid);
      keyOf.set(sid, new Set([nkey(k)])); taken.add(nkey(k));
    }
    for (const e of eps) {
      const p = e.p;
      if (!p) continue;
      const key = showKey(p.show, p.year);
      if (has(e.parent_id, key)) continue;
      const sid = showFor(lib, p.show, p.year);
      if (!keyOf.has(sid)) keyOf.set(sid, new Set());
      keyOf.get(sid).add(nkey(key));
      if (sid === e.parent_id) continue;
      run('UPDATE items SET parent_id=? WHERE id=?', sid, e.id);
      touched.add(e.parent_id).add(sid);
      if (p.year) years.set(sid, p.year);
    }
    for (const id of touched) {
      if (!get('SELECT 1 FROM items WHERE parent_id=? LIMIT 1', id)) { run('DELETE FROM items WHERE id=?', id); removeImages(id); continue; }
      // Matcha om mot TMDB med mappens årtal (om matchningen inte är låst för hand)
      run(`UPDATE items SET year=COALESCE(?, year), meta_done=0 WHERE id=? AND match_locked=0`, years.get(id) ?? null, id);
    }
  });
  lib._shows = null;
  if (touched.size) console.log(`[scan] ${lib.name}: ${touched.size} serier delades upp eller slogs ihop efter årtal`);
}

/**
 * Samma serie i flera mappar ("Clarkson's Farm" och "Clarksons gård", eller en mapp per säsong med olika namn) blir EN serie:
 * serier i biblioteket som matchats till samma TMDB-id, eller (utan id) har samma normaliserade mappnamn och år, slås ihop.
 * Den kvarvarande raden (låst matchning, annars flest avsnitt, annars äldst) tar över Min lista, betyg, samlingar, följningar
 * och låsta fält; de andra mappnamnen sparas i src_alias så att nästa skanning lägger avsnitten där. Ett avsnitt som finns i
 * båda (samma säsong/avsnitt) blir en version av det kvarvarande avsnittet. Två serier med olika år i mappnamnet eller olika
 * TMDB-id slås aldrig ihop. Returnerar id:n på de serier som fått avsnitt.
 */
export function mergeShows(lib) {
  const rows = all(`SELECT s.id, s.src_name, s.src_alias, s.tmdb_id, s.match_locked, s.match_unsure, s.meta_done, s.locked,
    (SELECT COUNT(*) FROM items e WHERE e.parent_id=s.id) AS n FROM items s WHERE s.library_id=? AND s.kind='show' ORDER BY s.id`, lib.id);
  const parent = new Map(rows.map(r => [r.id, r.id]));
  const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
  const owner = new Map();
  const link = (k, id) => { const o = owner.get(k); if (o == null) owner.set(k, id); else parent.set(find(id), find(o)); };
  // Bara säkra (eller godkända/låsta) TMDB-träffar slår ihop: en osäker träff väntar på granskning i Administration, och
  // ihopslagningen går inte att ångra (avsnitten flyttas och blir versioner av varandra)
  const sure = (r) => r.tmdb_id && r.meta_done === 1 && (!r.match_unsure || r.match_locked);
  for (const r of rows) {
    if (sure(r)) link('t' + r.tmdb_id, r.id);
    for (const k of keysOf(r)) link('k' + nkey(k), r.id);
  }
  const groups = new Map();
  for (const r of rows) { const g = find(r.id); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
  const yearOf = (k) => +(String(k).match(/\((\d{4})\)$/)?.[1] || 0);
  const merged = [];
  tx(() => {
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      // Skydd: olika TMDB-id, eller årtal i mappnamnen som skiljer mer än ett år ("Doctor Who (1963)"/"(2005)")
      const ids = new Set(g.filter(r => r.tmdb_id && r.meta_done === 1).map(r => r.tmdb_id)); // även osäkra: olika id → aldrig ihop
      const years = [...new Set(g.flatMap(r => keysOf(r).map(yearOf)).filter(Boolean))];
      if (ids.size > 1 || (years.length > 1 && Math.max(...years) - Math.min(...years) > 1)) continue;
      const main = g.find(r => r.match_locked) || [...g].sort((a, b) => b.n - a.n || a.id - b.id)[0];
      const alias = new Set(aliasesOf(main));
      let locked = {}; try { locked = JSON.parse(main.locked || '{}') || {}; } catch {}
      for (const d of g) {
        if (d === main) continue;
        for (const e of all('SELECT id, season, episode, ep_guess, segment, version_of FROM items WHERE parent_id=?', d.id)) {
          const twin = !e.ep_guess && e.version_of == null && get(`SELECT id FROM items WHERE parent_id=? AND season=? AND episode=? AND ep_guess=0
            AND version_of IS NULL AND COALESCE(segment,'')=? AND path IS NOT NULL`, main.id, e.season, e.episode, e.segment || '');
          if (twin) {
            run('UPDATE items SET parent_id=?, version_of=? WHERE id=?', main.id, twin.id, e.id);
            run('UPDATE items SET version_of=? WHERE version_of=?', twin.id, e.id);
            mergeInto(e.id, twin.id);
          } else run('UPDATE items SET parent_id=? WHERE id=?', main.id, e.id);
        }
        mergeInto(d.id, main.id);
        // Följningar (follows.js) och dolda "Fortsätt titta" följer med serien
        for (const sql of ['INSERT OR IGNORE INTO follows(user_id,show_id,active,auto,sync,added) SELECT user_id, ?, active, auto, sync, added FROM follows WHERE show_id=?',
          'UPDATE OR IGNORE new_episodes SET show_id=? WHERE show_id=?',
          'INSERT OR IGNORE INTO continue_hidden(user_id,item_id,at) SELECT user_id, ?, at FROM continue_hidden WHERE item_id=?']) { try { run(sql, main.id, d.id); } catch {} }
        try { const l = JSON.parse(d.locked || '{}') || {}; locked = { ...l, ...locked }; } catch {}
        for (const k of keysOf(d)) alias.add(k);
        run('DELETE FROM items WHERE id=?', d.id);
        removeImages(d.id);
      }
      alias.delete(main.src_name);
      run('UPDATE items SET src_alias=?, locked=? WHERE id=?', alias.size ? JSON.stringify([...alias]) : null, Object.keys(locked).length ? JSON.stringify(locked) : null, main.id);
      merged.push(main.id);
    }
  });
  lib._shows = null;
  if (merged.length) console.log(`[scan] ${lib.name}: ${merged.length} serier i flera mappar slogs ihop`);
  return merged;
}
/** Fyll i src_name för serier från tidigare versioner (utifrån ett av seriens avsnitt) */
function backfillSrcNames(lib) {
  const rows = all(`SELECT s.id, (SELECT e.path FROM items e WHERE e.parent_id=s.id AND e.path IS NOT NULL LIMIT 1) AS ep
    FROM items s WHERE s.library_id=? AND s.kind='show' AND s.src_name IS NULL`, lib.id);
  if (!rows.length) return;
  tx(() => {
    for (const r of rows) {
      const p = r.ep && parseEpisode(rel(lib, r.ep));
      if (p?.show) run('UPDATE items SET src_name=? WHERE id=?', showKey(p.show, p.year), r.id);
    }
  });
}

/** Anropas i skannerns transaktion innan försvunna rader tas bort. En fil som bytt namn blir en ny rad – utan detta
 *  skulle framsteg, sedd-markering och Min lista försvinna vid varje uppgradering. Filmer: samma titel+år (den nya
 *  raden blir en version, så att promoteVersions flyttar metadata och framsteg). Avsnitt: samma serie, säsong och
 *  riktiga avsnittsnummer i filnamnet (onumrerade avsnitt matchas aldrig – numret är bara namnordningen). */
function adoptRenamed(lib, missing, known) {
  const adopted = new Set();
  const fresh = all('SELECT id, path, size, version_of FROM items WHERE library_id=? AND path IS NOT NULL', lib.id).filter(r => !known.has(r.path));
  if (!fresh.length) return adopted;
  const keyOf = (row) => titleKey(lib, row);
  const byKey = new Map();
  for (const r of fresh) {
    if (r.version_of != null) continue;
    const k = keyOf(r);
    if (k && !byKey.has(k)) byKey.set(k, r);
  }
  for (const old of missing) {
    if (old.version_of != null) continue; // en version: framsteget sitter redan på huvudraden
    const k = keyOf(old), nu = k && byKey.get(k);
    if (!nu) continue;
    byKey.delete(k);
    if (lib.type === 'movie') run('UPDATE items SET version_of=? WHERE id=?', old.id, nu.id);
    else mergeInto(old.id, nu.id);
    adopted.add(old.id);
  }
  return adopted;
}
/** Samma titel i biblioteket: filmer titel+år, hemvideor storleken, avsnitt serie+säsong+riktigt avsnittsnummer (annars null) */
function titleKey(lib, row) {
  const file = row.path;
  // Hemvideor heter ofta likadant (IMG_0001.MOV i flera mappar): flyttad fil känns igen på storleken
  if (lib.type === 'movie' && lib.home_video) return row.size ? `size:${row.size}` : null;
  if (lib.type === 'movie') return versionKey(parseMovie(file));
  const p = parseEpisode(rel(lib, file));
  return p && p.episode != null ? `${showKey(p.show, p.year).toLowerCase()}\u0000${p.season}\u0000${p.episode}` : null;
}
// Dagar som en titel vars fil saknas står kvar (dold, med framsteg och sedd) innan skanningen tar bort den
export const missingKeepDays = () => Math.max(1, Math.min(3650, Math.round(+getSetting('missing_keep_days', '30')) || 30));
/**
 * Rader vars fil inte finns på sin sökväg (flyttad, eller disken borta en stund). En ny fil med samma storlek och samma
 * filnamn eller titel (titleKey) är samma fil på ny plats: den tar över raden, så att id, sedd, framsteg och Min lista
 * följer med. Filer under en mapp som inte gick att läsa räknas inte som flyttade (de finns troligen kvar där).
 */
function awayIndex(lib, known, found, failed) {
  const inList = new Set(found), bySize = new Map();
  for (const r of known.values()) {
    if (!(r.size > 0) || inList.has(r.path) || underFailed(r.path, failed)) continue;
    const a = bySize.get(r.size); a ? a.push(r) : bySize.set(r.size, [r]);
  }
  return (f, size) => {
    const list = bySize.get(size);
    if (!list) return null;
    const name = path.basename(f).normalize('NFC').toLowerCase(), key = titleKey(lib, { path: f, size });
    const i = list.findIndex(r => (path.basename(r.path).normalize('NFC').toLowerCase() === name || (key && titleKey(lib, r) === key)) && !fs.existsSync(r.path));
    return i < 0 ? null : list.splice(i, 1)[0];
  };
}

// En gång per bibliotek: avsnitt utan nummer i filnamnet som skannats innan numret märktes som gissat.
// Deras titel kan ha skrivits över av fel TMDB-avsnitt (matchat på det gissade numret) – återställ den.
function markGuessedEpisodes(lib) {
  if (lib.type === 'movie' || getSetting(`ep_guess_v1_${lib.id}`, '0') === '1') return;
  const fix = [];
  for (const e of all(`SELECT id, path, parent_id FROM items WHERE library_id=? AND kind='episode' AND ep_guess=0 AND path IS NOT NULL`, lib.id)) {
    const p = parseEpisode(rel(lib, e.path));
    if (p && p.episode == null) fix.push([e, p]);
  }
  tx(() => {
    for (const [e, p] of fix) {
      run('UPDATE items SET ep_guess=1, title=?, sort_title=? WHERE id=?', p.epTitle, sortTitle(p.epTitle), e.id);
      run("UPDATE items SET meta_done=0 WHERE id=? AND meta_done IN (1,2)", e.parent_id);
    }
  });
  setSetting(`ep_guess_v1_${lib.id}`, '1');
}

/** Serier: saknad när inget av avsnitten finns (alla har missing_since), annars inte */
function markShows(lib) {
  const has = `EXISTS(SELECT 1 FROM items e WHERE e.parent_id=items.id AND e.missing_since IS NULL)`;
  run(`UPDATE items SET missing_since=NULL WHERE library_id=? AND kind='show' AND missing_since IS NOT NULL AND ${has}`, lib.id);
  run(`UPDATE items SET missing_since=? WHERE library_id=? AND kind='show' AND missing_since IS NULL AND NOT ${has}
    AND EXISTS(SELECT 1 FROM items e WHERE e.parent_id=items.id)`, now(), lib.id);
}

async function scanLibrary(lib) {
  status.library = lib.name; status.phase = 'Söker filer'; status.done = 0;
  const roots = lib.roots = rootsOf(lib);
  const home = lib.type === 'movie' && !!lib.home_video;
  markGuessedEpisodes(lib);
  // Alla bibliotekets mappar; NFO-filer och bilder bredvid videofilerna samlas in samtidigt (lokal metadata)
  // Temamusik (theme.mp3/theme.m4a) i titelns mapp samlas också in
  const list = await listRoots(roots, (n) => isVideo(n) || localMeta.isSide(n) || THEME.test(n), (n) => SKIP_DIR.test(n));
  const { failed } = list;
  const found = [], sideFiles = [], themeFiles = [];
  // Extramaterial (trailers, featurettes, borttagna scener …) blir inte egna titlar – de kopplas till titeln efteråt.
  // Lokal metadata (NFO, bilder) i extramaterialets mappar hör inte till någon titel.
  // Varje fil tolkas en gång (relOf + extraOf två gånger per fil tog ~1 s i ett stort bibliotek, utan paus)
  const legacy = isLegacy(lib), extraKind = (f) => extraOf(relOf(roots, f).split(path.sep), { legacy });
  const extraFiles = [], titleFiles = [];
  for (const f of list.files) {
    const n = path.basename(f);
    if (THEME.test(n)) { themeFiles.push(f); continue; }
    const x = extraKind(f);
    if (isVideo(n)) { if (x !== 'skip') (x ? extraFiles : titleFiles).push(f); found.push(f); }
    else if (!x) sideFiles.push(f);
  }
  // Kopierade Blu-ray-skivor: bara huvudfilmen blir en titel (inte varningar, loggor och menyer)
  const files = await discMainOnly(titleFiles);
  // Onumrerade avsnitt numreras i namnordning per mapp, efter mappens högsta riktiga avsnittsnummer.
  // Filer som redan finns behåller sitt nummer – annars får två avsnitt samma nummer (eller byter nummer)
  // när en ny fil läggs till mitt i namnordningen.
  const dirEps = new Map();
  const unnumberedIndex = (f) => {
    const dir = path.dirname(f);
    const pf = parseEpisode(rel(lib, f)), dk = dir + '\u0000' + (pf ? showKey(pf.show, pf.year).toLowerCase() : '');
    if (!dirEps.has(dk)) {
      // Per serie i mappen: filer direkt i biblioteket kan vara olika serier ("Noscene-anki o pytte.avi" bredvid "Bluey S01E05.mkv")
      const sk = (p) => showKey(p.show, p.year).toLowerCase(), mine = sk(parseEpisode(rel(lib, f)) || { show: '' });
      const eps = files.filter(x => path.dirname(x) === dir).map(x => [x, parseEpisode(rel(lib, x))]).filter(([, p]) => p && sk(p) === mine);
      const loose = eps.filter(([, p]) => p.episode == null).map(([x]) => x).sort((a, b) => a.localeCompare(b, 'sv'));
      const nums = new Map(loose.filter(x => known.get(x)?.episode != null).map(x => [x, known.get(x).episode]));
      let next = Math.max(0, ...eps.filter(([, p]) => p.episode != null).map(([, p]) => p.episode), ...nums.values());
      for (const x of loose) if (!nums.has(x)) nums.set(x, ++next);
      dirEps.set(dk, nums);
    }
    return dirEps.get(dk).get(f);
  };
  // Orsaker (behörighet, trasiga länkar, tappad nätverksresurs, ogiltiga filnamn) – sammanslagna, en rad per sort
  for (const w of listWarnings(lib.name, list)) scanWarning(w);
  if (!list.rootOk) {
    // Ingen mapp går att läsa: rör ingenting (annars töms biblioteket när en NAS inte är monterad)
    scanWarning(deletionBlocked({ name: lib.name, rootOk: false }));
    return;
  }
  // En mapp av flera som inte går att läsa varnas för i raderingsskyddet nedan (titlarna där behålls)
  status.total = files.length;
  const known = new Map(all(`SELECT id,path,size,mtime,episode,ep_guess,version_of,missing_since FROM items WHERE library_id=? AND path IS NOT NULL`, lib.id).map(r => [r.path, r]));
  const movedFrom = awayIndex(lib, known, found, failed);
  if (lib.type === 'show') { backfillSrcNames(lib); await regroupShows(lib); reparseEpisodes(lib); }
  const seen = new Set(), touched = new Set(), present = new Set();
  const newEpisodes = []; // nyskapade avsnitt (för notiser till dem som följer serien)
  const newMovies = []; // nyskapade filmer (webhooken library.new)
  // Skrivningar samlas och skrivs i en transaktion (var 200:e fil eller varannan sekund). Transaktionen hålls
  // aldrig öppen över en await – annars skulle andra delar av servern hamna i den.
  const pending = []; let flushed = Date.now();
  const statFail = {};
  const flush = () => {
    if (!pending.length) return;
    const ops = pending.splice(0);
    // Full disk / skrivskyddad /config: avbryt skanningen med en rad (inte en rad per fil); inget tas bort
    tx(() => { for (const op of ops) { try { op(); } catch (e) { if (['full', 'readonly', 'ioerr'].includes(dbProblem(e))) throw e; console.warn('[scan] kunde inte spara:', e.message); } } });
    flushed = Date.now();
  };
  status.phase = 'Analyserar filer';
  try {
    for (const f of files) {
      status.done++;
      seen.add(f);
      // Små omgångar: en skrivning med 200 titlar höll händelseslingan ~80 ms (strömmar fick vänta)
      if (pending.length >= 50 || Date.now() - flushed > 2000) flush();
      // Filen försvann eller gick inte att läsa efter listningen (NAS som tappats mitt i skanningen): raden behålls (seen)
      let st; try { st = await fs.promises.stat(f); } catch (e) { (statFail[e.code || 'fel'] ||= []).push(f); continue; }
      let k = known.get(f), moved = false;
      const mtime = Math.floor(st.mtimeMs / 1000);
      present.add(f);
      // Samma fil på ny plats (flyttad mapp, annan disk): den gamla raden tar över sökvägen – samma id, sedd och framsteg
      const was = !k && movedFrom(f, st.size);
      if (was) {
        known.delete(was.path);
        k = { ...was, path: f, missing_since: null };
        known.set(f, k); moved = true;
        pending.push(() => run('UPDATE items SET path=?, missing_since=NULL WHERE id=?', f, was.id));
        console.log(`[scan] ${lib.name}: flyttad fil känns igen: ${was.path} → ${f}`);
      }
      // Huvudfilm på en Blu-ray som tidigare fick filnamnet ("00800") som titel: byt till skivans namn
      if (k && lib.type === 'movie' && discRoot(f)) {
        const p = parseMovie(f), raw = path.basename(f, path.extname(f));
        pending.push(() => run(`UPDATE items SET title=?, sort_title=?, year=?, meta_done=0 WHERE id=? AND title=? AND match_locked=0`,
          p.title, sortTitle(p.title), p.year, k.id, raw));
      }
      // (en flyttad fil läses om: avsnitt kan ha bytt serie eller säsong, hemvideor mapp)
      if (k && !moved && k.size === st.size && k.mtime === mtime) continue;
      // Tidigare misslyckad läsning av en oförändrad fil (trasig, "moov atom not found"): inte varje skanning
      if (probeSkip(f, st.size, mtime)) continue;
      // Medan någon tittar: en kort paus mellan filerna (nya titlar kommer ändå med, bara långsammare)
      await jobs.yieldToPlayback({ gap: 50 });
      const info = await probe(f, { quiet: true });
      if (info.failed) probeFailed(lib, f, st.size, mtime, info.error || 'okänt fel');
      else run('DELETE FROM probe_fail WHERE path=?', f);
      touched.add(f);
      // Misslyckad probe (t.ex. disken vaknade för långsamt): spara mtime 0 så att filen läses om vid nästa skanning
      const saveMtime = info.failed ? 0 : mtime;
      if (lib.type === 'movie') {
        // Hemvideor: titel från filnamnet, datum från filen och mappen (navigering i biblioteket)
        const p = home ? { title: homeTitle(f), year: null } : parseMovie(f);
        const taken = home ? takenOf(info, st) : null, folder = home ? path.dirname(rel(lib, f)).replace(/^\.$/, '') : null;
        if (home) p.year = new Date(taken * 1000).getFullYear();
        pending.push(() => {
          if (k) run(`UPDATE items SET size=?,mtime=?,duration=?,container=?,vcodec=?,acodec=?,width=?,height=?,streams=?,thumb=0,trickplay=0 WHERE id=?`,
            st.size, saveMtime, info.duration, info.container, info.vcodec, info.acodec, info.width, info.height, info.streams, k.id);
          else newMovies.push(Number(run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,mtime,duration,container,vcodec,acodec,width,height,streams,added)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, lib.id, 'movie', p.title, sortTitle(p.title), p.year, f, st.size, saveMtime,
            info.duration, info.container, info.vcodec, info.acodec, info.width, info.height, info.streams, now()).lastInsertRowid));
          // part_dur: filens egen längd (duration blir hela filmens längd för del 1 av en delad film, stacks.js)
          run('UPDATE items SET hdr=?, part_dur=duration WHERE path=?', info.hdr, f);
          if (home) run('UPDATE items SET title=?, sort_title=?, year=?, taken=?, folder=? WHERE path=? AND match_locked=0', p.title, sortTitle(p.title), p.year, taken, folder, f);
        });
      } else {
        const p = parseEpisode(rel(lib, f));
        if (!p) { console.warn('[scan] kunde inte tolka avsnitt:', f); continue; }
        const guess = p.episode == null ? 1 : 0;
        if (guess) p.episode = unnumberedIndex(f);
        const showId = showFor(lib, p.show, p.year, p.yearHint);
        const title = p.epTitle || `Avsnitt ${p.episode}`;
        pending.push(() => {
          // Ett gissat nummer som redan matchats mot TMDB på titel (annan säsong) behålls
          if (k && guess && k.ep_guess === 2) run(`UPDATE items SET parent_id=?,size=?,mtime=?,duration=?,container=?,vcodec=?,acodec=?,width=?,height=?,streams=?,thumb=0,trickplay=0 WHERE id=?`,
            showId, st.size, saveMtime, info.duration, info.container, info.vcodec, info.acodec, info.width, info.height, info.streams, k.id);
          else if (k) run(`UPDATE items SET parent_id=?,season=?,episode=?,abs_episode=?,ep_guess=?,size=?,mtime=?,duration=?,container=?,vcodec=?,acodec=?,width=?,height=?,streams=?,thumb=0,trickplay=0 WHERE id=?`,
            showId, p.season, p.episode, p.absolute ? p.episode : null, guess, st.size, saveMtime, info.duration, info.container, info.vcodec, info.acodec, info.width, info.height, info.streams, k.id);
          else newEpisodes.push(Number(run(`INSERT INTO items(library_id,kind,parent_id,title,sort_title,season,episode,abs_episode,ep_guess,path,size,mtime,duration,container,vcodec,acodec,width,height,streams,added)
            VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, lib.id, 'episode', showId, title, sortTitle(title), p.season, p.episode, p.absolute ? p.episode : null, guess, f,
            st.size, saveMtime, info.duration, info.container, info.vcodec, info.acodec, info.width, info.height, info.streams, now()).lastInsertRowid));
          // Omdöpt eller ändrad fil med avsnittstitel i namnet ("Serie - 1x02 - Titel"): titeln ersätter platshållaren
          // "Avsnitt N" (inte en titel från TMDB, NFO eller administratören)
          if (k && p.epTitle) run(`UPDATE items SET title=?, sort_title=? WHERE id=? AND title IN (?,?) AND match_locked=0 AND nfo IS NULL`,
            p.epTitle, sortTitle(p.epTitle), k.id, `Avsnitt ${p.episode}`, `Avsnitt ${k.episode}`);
          // Hämta om seriens metadata så att nya avsnitt får namn (och absolut numrering mappas till säsonger).
          // Även serier som inte hittades förut får ett nytt försök när avsnitt tillkommer.
          run(`UPDATE items SET added=?, meta_done=CASE WHEN meta_done=1 OR (meta_done=2 AND match_locked=0) THEN 0 ELSE meta_done END WHERE id=?`, now(), showId);
          run('UPDATE items SET hdr=?, markers_done=0 WHERE path=?', info.hdr, f);
          // "Serie 103" (S01E03 eller absolut – avgörs mot TMDB i remapAbsolute) och segment ("03a")
          run('UPDATE items SET abs_alt=?, segment=? WHERE path=?', p.absAlt ?? null, p.segment ?? null, f);
          // Datumavsnitt (nyheter, talkshower): sändningsdatumet matchas mot TMDB:s avsnitt (matchEpisodes)
          if (p.date) run('UPDATE items SET released=? WHERE path=?', p.date, f);
        });
      }
    }
  } finally {
    flush();
    for (const [code, list] of Object.entries(statFail))
      scanWarning(`${lib.name}: ${list.length} ${list.length === 1 ? 'fil' : 'filer'} gick inte att läsa (t.ex. ${list[0]}) – ${fsReason(code)}; de behålls`);
  }
  // Misslyckade läsningar av filer som inte längre finns glöms (en saknad disk: filen finns kvar på disken → raden kvar)
  for (const r of all('SELECT path FROM probe_fail WHERE library_id=?', lib.id)) if (!seen.has(r.path) && !fs.existsSync(r.path)) run('DELETE FROM probe_fail WHERE path=?', r.path);
  // Filer som finns igen (disken tillbaka, mappen flyttad tillbaka): raden syns igen med allt som hörde till den
  const back = [...known.values()].filter(r => r.missing_since != null && present.has(r.path)).map(r => r.id);
  if (back.length) {
    tx(() => { for (const id of back) run('UPDATE items SET missing_since=NULL WHERE id=?', id); });
    console.log(`[scan] ${lib.name}: ${back.length} ${back.length === 1 ? 'fil' : 'filer'} som saknades finns igen`);
  }
  // Försvunna filer – men aldrig om det ser ut som att disken saknas. Skyddet gäller varje mapp för sig: en saknad
  // disk rör aldrig något, inte heller i bibliotekets andra mappar.
  const missing = removable({ name: lib.name, list, rows: [...known.values()], seen, found: files,
    allowMass: getSetting('scan_allow_mass_delete', '0') === '1', warn: scanWarning });
  if (missing.length) {
    let moves = [], drop = [], marked = 0;
    const t0 = now(), limit = t0 - missingKeepDays() * 86400, gone = new Set(missing.map(r => r.id)), listed = new Set(found);
    tx(() => {
      // Omdöpt eller utbytt fil (t.ex. Sonarr/Radarr som byter 720p mot 1080p): den nya filen tar över framsteg och Min lista
      const adopted = adoptRenamed(lib, missing, known);
      // En version som finns kvar (ej saknad) tar över en saknad huvudrad (promoteVersions, med framsteg)
      // (del 2 … av en delad film räknas inte: den spelas bara tillsammans med del 1)
      const hasVersion = (id) => all('SELECT id FROM items WHERE version_of=? AND missing_since IS NULL AND stack_of IS NULL', id).some(v => !gone.has(v.id));
      // Tas bort direkt: versioner (framsteget sitter på huvudraden), ersatta filer, filer som finns men inte längre är
      // titlar (extramaterial, Blu-ray-klipp som inte är huvudfilmen) och rader som saknats för länge. Övriga står kvar
      // som saknade (dolda) – sedd, framsteg, Min lista och betyg finns kvar när filen kommer tillbaka.
      for (const r of missing) {
        if (r.version_of != null || adopted.has(r.id) || listed.has(r.path) || hasVersion(r.id) || (r.missing_since != null && r.missing_since <= limit)) drop.push(r);
        else { if (r.missing_since == null) run('UPDATE items SET missing_since=? WHERE id=?', t0, r.id); marked++; }
      }
      moves = promoteVersions(drop.map(r => r.id));
    });
    moveImages(moves);
    // Själva borttagningen i små omgångar med en paus emellan: ~1000 titlar i en transaktion (med framsteg, sedd och
    // allt annat som följer med) stoppade servern i flera hundra ms. Framsteget har redan flyttats ovan.
    await dropInChunks(drop.map(r => r.id), (ids) => { for (const id of ids) run('DELETE FROM items WHERE id=?', id); });
    tx(() => {
      for (const s of all(`SELECT id FROM items WHERE library_id=? AND kind='show' AND NOT EXISTS(SELECT 1 FROM items e WHERE e.parent_id=items.id)`, lib.id)) {
        run('DELETE FROM items WHERE id=?', s.id); drop.push(s);
      }
    });
    await removeImagesMany(drop.map(r => r.id));
    if (marked) scanWarning(marked === 1
      ? `${lib.name}: 1 fil hittades inte. Titeln döljs men sedd, framsteg och Min lista sparas. Den tas bort efter ${missingKeepDays()} dagar om filen inte kommer tillbaka (Hälsokontroll → Titlar vars fil saknas)`
      : `${lib.name}: ${marked} filer hittades inte, titlarna döljs men sedd, framsteg och Min lista sparas. De tas bort efter ${missingKeepDays()} dagar om filerna inte kommer tillbaka (Hälsokontroll → Titlar vars fil saknas)`);
  }
  // En serie vars alla avsnitt saknas döljs också (och syns igen när ett avsnitt finns)
  if (lib.type === 'show') markShows(lib);
  // Filmfiler med samma titel och år blir versioner av samma film (inte hemvideor: "IMG_0001" i två mappar är olika klipp)
  if (!home) { stacks.groupStacks(lib); groupVersions(lib, parseMovie); stacks.syncStackMains(lib); }
  // Samma serie i flera mappar (redan matchade, eller samma mappnamn med annan stavning) blir en serie
  if (lib.type === 'show') mergeShows(lib);
  // NFO-filer och lokala bilder (före TMDB, som inte skriver över dem)
  status.phase = 'Läser lokal metadata';
  const fileTitle = (row) => row.kind === 'show' ? (row.src_name ? { title: row.src_name.replace(/\s\((?:19|20)\d\d\)$/, ''), year: null } : null)
    : row.kind === 'movie' && row.path ? (home ? { title: homeTitle(row.path), year: null } : parseMovie(row.path)) : null;
  await localMeta.syncLocal(lib, { roots, side: localMeta.sideIndex(sideFiles), dirs: list.dirs, touched, home, fileTitle, movieDir: (f) => discRoot(f) || path.dirname(f) })
    .catch(e => console.warn('[scan] lokal metadata:', e.message));
  // Efter grupperingen: en trailer i en mapp med flera versioner hör till filmen
  const showIdFor = (folder) => showIdOfFolder(lib, folder);
  await syncExtras(lib, extraFiles, { list, found, showIdFor, allowMass: getSetting('scan_allow_mass_delete', '0') === '1', warn: scanWarning })
    .catch(e => console.warn('[scan] extramaterial:', e.message));
  try { syncThemes(lib, themeFiles, { failed, showIdFor }); } catch (e) { console.warn('[scan] temamusik:', e.message); }
  await metadata(lib);
  // Nyss matchade filer kan vara samma TMDB-film som en annan fil (t.ex. svensk och engelsk titel) – slå ihop dem
  if (!home) { stacks.groupStacks(lib); groupVersions(lib, parseMovie); stacks.syncStackMains(lib); }
  // Nyss matchade serier i olika mappar med samma TMDB-id (t.ex. "Clarkson's Farm" och "Clarksons gård"): avsnitten får metadata direkt
  if (lib.type === 'show' && tmdbKey()) for (const id of mergeShows(lib)) {
    const it = get('SELECT * FROM items WHERE id=?', id);
    if (it) await refreshItem(it, it.tmdb_id).catch(e => console.warn('[meta]', it.title, e.message));
  }
  if (tmdbKey()) await people.backfill(lib, tmdb, { max: Math.max(0, +(process.env.CREDITS_PER_SCAN || 40)), status, apply: saveTrailerKey });
  // Efter metadata så att notisen får avsnittens riktiga namn
  if (newEpisodes.length) { try { hooks.newEpisodes?.(newEpisodes.filter(id => get('SELECT 1 FROM items WHERE id=?', id))); } catch (e) { console.warn('[scan] notiser om nya avsnitt:', e.message); } }
  // Webhooks (library.new): nya filmer (inte nya versioner av en film som redan fanns) och avsnitt
  if (newMovies.length || newEpisodes.length) {
    const ids = [...newMovies, ...newEpisodes].filter(id => get('SELECT 1 FROM items WHERE id=? AND version_of IS NULL', id));
    try { if (ids.length) hooks.newItems?.(ids); } catch (e) { console.warn('[scan] webhooks för nya titlar:', e.message); }
  }
}

/** Tunga analyser (minuter–timmar för stora bibliotek). Körs i en egen bakgrundskö så att skanning
 *  och metadata aldrig behöver vänta på dem. Allt styrs av flaggor i databasen och kan avbrytas och tas upp igen. */
async function analyzeLibrary(lib, st) {
  // Nyckelbilderna först: utan dem kan filmer inte skickas utan omkodning (remux), vilket är det som gör
  // att stora filmer startar. Miniatyrer, kapitel m.m. kommer efteråt.
  st.phase = 'Indexerar nyckelbilder (för remux)';
  // Delade filmer (part) omkodas alltid – deras nyckelbilder behövs inte
  const kf = all(`SELECT id, path, mtime, vcodec, duration FROM items WHERE library_id=? AND vcodec IN ('h264','hevc') AND path IS NOT NULL AND part IS NULL ORDER BY added DESC`, lib.id);
  st.done = 0; st.total = kf.length;
  // Medan någon tittar väntar analysen (den som trycker på Spela får nyckelbilderna direkt, se computeKeyframes)
  for (const it of kf) {
    st.done++;
    if (hooks.keyframesCached?.(it)) { if (st.done % 200 === 0) await new Promise(setImmediate); continue; }
    await jobs.yieldToPlayback({ pause: true });
    await hooks.keyframes?.(it);
  }
  // Fotobibliotekens videoklipp: bara nyckelbilderna (miniatyrerna gör photos.js, inga kapitel/undertexter/förhandsbilder)
  if (lib.type === 'photo') return;
  await thumbnails(lib, st);
  await chapters(lib, st);
  await autoSubtitles(lib, st);
  if (lib.type === 'show' && hooks.markers) { st.phase = 'Letar intro och eftertexter'; await hooks.markers(lib, st); }
  if (hooks.trickplay) await hooks.trickplay(lib, st);
}
/** Serien som en mapp i seriebiblioteket hör till (för extramaterial och temamusik i seriens mapp) */
function showIdOfFolder(lib, folder) {
  const n = showName(folder), key = showKey(n.show, n.year);
  const y = folder.match(/^(.*?)[\s._(\[-]+((?:19|20)\d\d)[)\]]?$/);
  const old = y ? showKey(clean(y[1]), +y[2]) : showKey(clean(folder), null);
  return get(`SELECT id FROM items WHERE library_id=? AND kind='show' AND src_name IN (?, ?) COLLATE NOCASE`, lib.id, key, old)?.id
    || showIndex(lib).get(nkey(key)) || null;
}
// Kopplas in från stream.js / intro.js för att undvika cirkulära importer
export const hooks = {};

/**
 * Kör del(ids) för ids i omgångar om size, var och en i en egen transaktion, med en paus emellan (pause), så att
 * händelseslingan hinner svara på annat (segment, hälsokontrollen) under en stor borttagning.
 * @param {number[]} ids
 * @param {(part: number[]) => void} del
 * @param {{ size?: number, pause?: () => Promise<void> }} [opts]
 */
export async function dropInChunks(ids, del, { size = 100, pause = () => new Promise(r => setTimeout(r, 10)) } = {}) {
  for (let i = 0; i < ids.length; i += size) {
    if (i) await pause();
    tx(() => del(ids.slice(i, i + size)));
  }
}
/** removeImages för många titlar, 50 åt gången med en paus emellan (1500 titlar på en gång stoppade servern ~0,3 s) */
export async function removeImagesMany(ids, { size = 50, pause = () => new Promise(r => setImmediate(r)) } = {}) {
  for (let i = 0; i < ids.length; i++) {
    if (i && i % size === 0) await pause();
    removeImages(ids[i]);
  }
}
export function removeImages(id) {
  for (const t of ['poster', 'backdrop', 'thumb', 'logo']) { const f = localMeta.imageFile(id, t); fs.rm(f, { force: true }, () => {}); dropVariants(f); }
  // Lokala säsongsaffischer (localmeta.js)
  fs.rm(path.join(IMAGES, 'season', String(+id)), { recursive: true, force: true }, () => {});
}

/** Titlar vars fil saknas (missing_since), för administratörens Hälsokontroll: antal och de senaste */
export function missingTitles(limit = 200) {
  const rows = all(`SELECT i.id, i.kind, i.title, i.year, i.season, i.episode, i.path, i.missing_since, i.parent_id, s.title AS show_title, l.name AS library, l.id AS library_id
    FROM items i JOIN libraries l ON l.id=i.library_id LEFT JOIN items s ON s.id=i.parent_id
    WHERE i.missing_since IS NOT NULL AND i.kind IN ('movie','episode') AND l.type IN ('movie','show') ORDER BY i.missing_since DESC, i.id LIMIT ?`, limit);
  const count = get(`SELECT COUNT(*) AS n FROM items i JOIN libraries l ON l.id=i.library_id WHERE i.missing_since IS NOT NULL AND i.kind IN ('movie','episode') AND l.type IN ('movie','show')`).n;
  return { count, keepDays: missingKeepDays(), items: rows };
}
/**
 * Administratören tar bort titlarna vars fil saknas nu (i stället för att vänta missingKeepDays). Framsteg, sedd och
 * Min lista för dem försvinner. En version som finns tar över en saknad huvudrad. Ger antalet borttagna filer.
 */
export function purgeMissing() {
  const rows = all(`SELECT i.id, i.library_id FROM items i JOIN libraries l ON l.id=i.library_id
    WHERE i.missing_since IS NOT NULL AND i.kind IN ('movie','episode') AND l.type IN ('movie','show')`);
  if (!rows.length) return 0;
  const gone = rows.map(r => r.id), libs = new Set(rows.map(r => r.library_id));
  let moves = [];
  tx(() => {
    moves = promoteVersions(gone);
    for (const id of gone) run('DELETE FROM items WHERE id=?', id);
    for (const lib of libs) for (const s of all(`SELECT id FROM items WHERE library_id=? AND kind='show' AND NOT EXISTS(SELECT 1 FROM items e WHERE e.parent_id=items.id)`, lib)) {
      run('DELETE FROM items WHERE id=?', s.id); gone.push(s.id);
    }
  });
  moveImages(moves);
  removeImagesMany(gone).catch(() => {});
  return rows.length;
}

/**
 * En mapp togs bort från biblioteket: titlarna i den försvinner (filerna på disken rörs inte). Versioner i
 * bibliotekets andra mappar tar över som huvudrad (med framsteg). Musik och ljudböcker städas av sina skannrar.
 */
export function forgetFolder(lib, root, keep = []) {
  const pre = root + path.sep;
  // Titlar som också ligger under en kvarvarande mapp (t.ex. /media → /media/Filmer) behålls
  const kept = (p) => keep.some(k => p === k || p.startsWith(k + path.sep));
  if (lib.type === 'movie' || lib.type === 'show') {
    const rows = all(`SELECT id, path FROM items WHERE library_id=? AND path IS NOT NULL AND substr(path, 1, ?)=?`, lib.id, pre.length, pre);
    const gone = rows.filter(r => !kept(r.path)).map(r => r.id);
    let moves = [];
    tx(() => {
      if (lib.type === 'movie') moves = promoteVersions(gone);
      for (const id of gone) run('DELETE FROM items WHERE id=?', id);
      for (const s of all(`SELECT id FROM items WHERE library_id=? AND kind='show' AND NOT EXISTS(SELECT 1 FROM items e WHERE e.parent_id=items.id)`, lib.id)) {
        run('DELETE FROM items WHERE id=?', s.id); gone.push(s.id);
      }
      for (const t of all('SELECT id, path FROM trailers WHERE library_id=? AND substr(path, 1, ?)=?', lib.id, pre.length, pre)) if (!kept(t.path)) run('DELETE FROM trailers WHERE id=?', t.id);
    });
    moveImages(moves);
    removeImagesMany(gone).catch(() => {});
    return gone.length;
  }
  // Fotobibliotek: videoklippens rader i items (spelaren) och fotona
  if (lib.type === 'photo') {
    const gone = [];
    tx(() => { for (const r of all('SELECT id, path FROM items WHERE library_id=? AND substr(path, 1, ?)=?', lib.id, pre.length, pre)) if (!kept(r.path)) { run('DELETE FROM items WHERE id=?', r.id); gone.push(r.id); } });
    removeImagesMany(gone).catch(() => {});
  }
  const [table, col] = lib.type === 'music' ? ['tracks', 'path'] : lib.type === 'audiobook' ? ['books', 'key'] : lib.type === 'photo' ? ['photos', 'path']
    : lib.type === 'ebook' ? ['ebooks', 'path'] : [null, null];
  if (!table) return 0;
  let n = 0;
  tx(() => {
    for (const r of all(`SELECT id, ${col} AS p FROM ${table} WHERE library_id=? AND (${col}=? OR substr(${col}, 1, ?)=?)`, lib.id, root, pre.length, pre))
      if (!kept(r.p)) {
        run(`DELETE FROM ${table} WHERE id=?`, r.id); n++;
        // Bokens omslag (audiobooks.js coverFile) – annars kunde en ny bok med samma id få det
        if (table === 'books') fs.rm(path.join(IMAGES, `b${r.id}-cover.jpg`), { force: true }, () => {});
        if (table === 'ebooks') fs.rm(path.join(IMAGES, `e${r.id}-cover.jpg`), { force: true }, () => {});
      }
  });
  return n;
}

// ---------- Metadata via TMDB (valfritt, egen gratis API-nyckel) ----------
// TMDB_API_URL: annan adress till TMDB:s API (t.ex. en låtsasserver i testerna)
const TMDB_API = (process.env.TMDB_API_URL || 'https://api.themoviedb.org/3').replace(/\/+$/, '');
// TMDB_IMAGE_URL: annan adress till TMDB:s bilder (tester); bara den här värden används för bilder från TMDB
// TMDB:s villkor: uppgifter och bilder från TMDB sparas högst sex månader. Efter TMDB_RENEW förnyas de (tmdbstore.js),
// efter TMDB_PURGE rensas det som inte gått att förnya.
export const TMDB_RENEW = 150 * 86400, TMDB_PURGE = 182 * 86400;
export const TMDB_IMG = (process.env.TMDB_IMAGE_URL || 'https://image.tmdb.org/t/p').replace(/\/+$/, '');
function tmdbKey() { return getSetting('tmdb_key') || process.env.TMDB_API_KEY || ''; }
export async function tmdb(p, params = {}, attempt = 0) {
  const key = tmdbKey();
  const q = new URLSearchParams({ language: getSetting('language', 'sv-SE'), ...params });
  const headers = { accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = 'Bearer ' + key; else q.set('api_key', key);
  // TMDB går inte att nå (DNS, brandvägg, inget internet): fel direkt i stället för 15 s per anrop (backoff.js)
  const down = backoff.netDown('tmdb', 'TMDB');
  if (down) throw down;
  let r;
  try { r = await fetch(`${TMDB_API}${p}?${q}`, { headers, signal: AbortSignal.timeout(15000) }); }
  catch (e) { backoff.netFail('tmdb', e, { label: 'TMDB', tag: 'meta' }); throw Object.assign(new Error(`TMDB går inte att nå (${e.cause?.code || e.message})`), { offline: true }); }
  backoff.netOk('tmdb', { label: 'TMDB', tag: 'meta' });
  // Begränsat antal omförsök: en spärrad nyckel får inte låsa skanningskön för alltid
  if (r.status === 429 && attempt < 4) {
    const wait = Math.min(30, +r.headers.get('retry-after') || 2) * 1000;
    await new Promise(s => setTimeout(s, wait)); return tmdb(p, params, attempt + 1);
  }
  if (!r.ok) throw new Error(`TMDB ${r.status}`);
  return r.json();
}
async function image(tmdbPath, size, id, type) {
  if (!tmdbPath) return 0;
  // En lokal bild (poster.jpg, fanart.jpg … bredvid filen) går före TMDB:s
  if (/^\d+$/.test(String(id)) && localMeta.hasLocal(+id, type)) return 1;
  if (backoff.netDown('tmdb')) return 0;
  try {
    const r = await fetch(`${TMDB_IMG}/${size}${tmdbPath}`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return 0;
    const file = /^\d+$/.test(String(id)) ? localMeta.imageFile(+id, type) : path.join(IMAGES, `${id}-${type}.jpg`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    dropVariants(file); // skalade kopior av den förra bilden (TMDB-bilder sparas högst sex månader, tmdbstore.js)
    if (/^\d+$/.test(String(id))) colors.forget(+id, [type]); // samlingar ('c12') har ingen färg
    return 1;
  } catch { return 0; }
}

// Logotyp (genomskinlig PNG) på titelns språk, annars engelska eller utan text – SVG-logotyper hoppas över
const LOGO_RE = /^\/[A-Za-z0-9_-]{1,80}\.png$/;
export function pickLogo(list) {
  const lang = String(getSetting('language', 'sv-SE') || 'sv').split('-')[0].toLowerCase();
  const ok = (list || []).filter(l => LOGO_RE.test(l.file_path || ''));
  for (const want of [lang, 'en', null]) { const l = ok.find(x => (x.iso_639_1 || null) === want); if (l) return l.file_path; }
  return null;
}
const imageLangs = () => ({ include_image_language: [...new Set([String(getSetting('language', 'sv-SE') || 'sv').split('-')[0].toLowerCase(), 'en'])].join(',') + ',null' });

// Åldersgräns: svensk klassning i första hand, annars amerikansk (tabellen AGE delas med NFO-tolkningen, nfo.js)
function pickCert(list) {
  for (const c of ['SE', 'US', 'DE']) {
    const e = list.find(x => x.iso_3166_1 === c && x.cert);
    if (e && AGE[c][e.cert] != null) return { cert: `${c}:${e.cert}`, age: AGE[c][e.cert] };
  }
  return { cert: null, age: null };
}
async function saveCollection(c) {
  if (!c?.id) return null;
  const ex = get('SELECT id, fetched FROM collections WHERE id=?', c.id);
  // Ny samling, eller hämtad för länge sedan (TMDB-uppgifter sparas högst sex månader, tmdbstore.js): hämta om
  if (!ex || !(ex.fetched > now() - TMDB_RENEW)) {
    let overview = null;
    try { overview = (await tmdb(`/collection/${c.id}`)).overview || null; } catch {}
    const poster = await image(c.poster_path, 'w500', 'c' + c.id, 'poster');
    const backdrop = await image(c.backdrop_path, 'w1280', 'c' + c.id, 'backdrop');
    run('INSERT OR REPLACE INTO collections(id,name,overview,poster,backdrop,fetched) VALUES(?,?,?,?,?,?)', c.id, c.name, overview, poster, backdrop, now());
  }
  return c.id;
}

/** TVDB-id för en TMDB-serie (krävs av Sonarr) */
export async function tvdbOf(tmdbId) { try { return (await tmdb(`/tv/${+tmdbId}/external_ids`)).tvdb_id || null; } catch { return null; } }
export const hasTmdb = () => !!tmdbKey();
/**
 * Kontrollerar en TMDB-nyckel (v3-nyckel eller v4-token) utan att spara den – installationsguidens "Testa".
 * Utan nyckel testas den sparade. Nyckeln skrivs aldrig ut i fel eller loggar.
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function tmdbCheck(key) {
  key = String(key || '').trim() || tmdbKey();
  if (!key) return { ok: false, error: 'Ingen nyckel angiven' };
  if (key.length > 400 || /\s/.test(key)) return { ok: false, error: 'Nyckeln ser inte rätt ut. Kopiera den igen från themoviedb.org' };
  const q = new URLSearchParams();
  const headers = { accept: 'application/json' };
  if (key.startsWith('eyJ')) headers.authorization = 'Bearer ' + key; else q.set('api_key', key);
  let r;
  try { r = await fetch(`${TMDB_API}/configuration?${q}`, { headers, signal: AbortSignal.timeout(10000) }); }
  catch { return { ok: false, error: 'Kunde inte nå TMDB. Kontrollera att servern har internet' }; }
  if (r.status === 401) return { ok: false, error: 'TMDB godkände inte nyckeln. Använd "API-nyckel" (v3) eller "API-läsåtkomsttoken" från themoviedb.org → Inställningar → API.' };
  if (!r.ok) return { ok: false, error: `TMDB svarade med fel ${r.status}. Försök igen om en stund` };
  return { ok: true };
}

/** Sök i TMDB för manuell matchning */
// En träff från TMDB:s sökning eller topplista: affischen (w154) och bakgrundsbilden (w780, nytt) som TMDB-adresser
const tmdbHit = (r) => ({ id: r.id, title: r.title || r.name, original: r.original_title || r.original_name,
  year: parseInt(r.release_date || r.first_air_date) || null, overview: (r.overview || '').slice(0, 300),
  poster: r.poster_path ? `https://image.tmdb.org/t/p/w154${r.poster_path}` : null,
  backdrop: r.backdrop_path ? `https://image.tmdb.org/t/p/w780${r.backdrop_path}` : null });

export async function tmdbSearch(kind, query, year) {
  const tv = kind === 'show';
  const s = await tmdb(tv ? '/search/tv' : '/search/movie', { query, ...(year ? (tv ? { first_air_date_year: year } : { year }) : {}) });
  return (s.results || []).slice(0, 12).map(tmdbHit);
}

/** Förlåtande sökning för dialogen "Matcha" / "Fel titel?" (matchsearch.js): som tmdbSearch, men med varianter av sökordet
 *  ("Lejon Kungen" → "Lejonkungen"), på svenska och engelska, när det inskrivna inte ger någon exakt träff */
const forgiving = createMatchSearch((kind, query, year, lang) => tmdb(kind === 'show' ? '/search/tv' : '/search/movie',
  { query, ...(year ? (kind === 'show' ? { first_air_date_year: year } : { year }) : {}), ...(lang === 'en' ? { language: 'en-US' } : {}) })
  .then(s => s.results || []));
export async function tmdbMatchSearch(kind, query, year) {
  return (await forgiving(kind, query, year)).results.slice(0, 12).map(tmdbHit);
}

/** Veckans populära filmer eller serier hos TMDB (förslagen på önskningssidan), samma form som tmdbSearch */
export async function tmdbTrending(kind) {
  const s = await tmdb(kind === 'show' ? '/trending/tv/week' : '/trending/movie/week');
  return (s.results || []).filter(r => r.id > 0 && (r.title || r.name)).slice(0, 18).map(tmdbHit);
}

/** Titeln som filen eller mappen ger (utan TMDB): film = filnamnet, serie = mappens namn, avsnitt = titeln i filnamnet
 *  eller "Avsnitt N". null när den inte går att ta fram. Används när TMDB:s uppgifter rensas (tmdbstore.js). */
export function fileTitleOf(row) {
  let title = null;
  if (row.kind === 'show') title = row.src_name ? row.src_name.replace(/\s\((?:19|20)\d\d\)$/, '') : null;
  else if (row.kind === 'movie') title = row.path ? parseMovie(row.path)?.title || null : null;
  else if (row.kind === 'episode') {
    const lib = row.path ? get('SELECT * FROM libraries WHERE id=?', row.library_id) : null;
    const p = lib ? parseEpisode(relOf(rootsOf(lib), row.path)) : null;
    title = p?.epTitle || (row.episode != null ? `Avsnitt ${row.episode}` : null);
  }
  return title ? { title, sort: sortTitle(title) } : null;
}

// Originaltiteln sparas bara när den skiljer sig från titeln (sökbar via items.skey2)
const originalOf = (orig, title) => orig && String(orig).trim() && String(orig).trim() !== String(title).trim() ? String(orig).trim().slice(0, 300) : null;
// Premiärdatum ('YYYY-MM-DD') – bara ett giltigt datum sparas
const dateOf = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
/** TMDB-id ur titelns NFO eller filnamnet ({tmdb-123}, [imdbid-tt…], [tvdbid-…]): tmdb direkt, annars IMDb-/TVDB-id via TMDB:s /find */
async function knownTmdb(item, fileIds) {
  const nfo = localMeta.nfoIds(item) || {};
  const ids = { tmdb: nfo.tmdb || fileIds?.tmdb || null, imdb: nfo.imdb || fileIds?.imdb || null, tvdb: nfo.tvdb || fileIds?.tvdb || null };
  if (ids.tmdb) return ids.tmdb;
  const tv = item.kind === 'show';
  for (const [v, src] of [[ids.imdb, 'imdb_id'], [ids.tvdb, 'tvdb_id']]) {
    if (!v) continue;
    try {
      const r = await tmdb(`/find/${encodeURIComponent(v)}`, { external_source: src });
      const hit = (tv ? r.tv_results : r.movie_results)?.[0]?.id;
      if (hit) return hit;
    } catch (e) { if (/429/.test(e.message) || e.offline) throw e; }
  }
  return null;
}

// ---- Automatisk matchning (match.js findMatch) ----
// Svar från TMDB under en metadatakörning: samma sökning görs ofta för flera filer (versioner, säsonger). Töms vid varje körning.
const tmdbCache = new Map();
export function clearMatchCache() { tmdbCache.clear(); }
async function cachedTmdb(p, params) {
  const k = p + '?' + new URLSearchParams(params);
  if (tmdbCache.has(k)) return tmdbCache.get(k);
  const v = await tmdb(p, params);
  if (tmdbCache.size > 2000) tmdbCache.clear();
  tmdbCache.set(k, v);
  return v;
}
const matchApi = {
  // Sökningen på svenska (inställt språk) och engelska; year= för filmer träffar även svenska premiärår (release_dates)
  search: (kind, query, year, lang, page = 1) => cachedTmdb(kind === 'show' ? '/search/tv' : '/search/movie',
    { query, ...(year ? (kind === 'show' ? { first_air_date_year: year } : { year }) : {}), ...(lang === 'en' ? { language: 'en-US' } : {}), ...(page > 1 ? { page } : {}) })
    .then(s => Object.assign([...(s.results || [])], { pages: +s.total_pages || 1 })),
  alternatives: (kind, id) => cachedTmdb(`/${kind === 'show' ? 'tv' : 'movie'}/${+id}/alternative_titles`, {}).then(r => (r.titles || r.results || []).map(x => x.title)),
  details: (kind, id) => cachedTmdb(`/${kind === 'show' ? 'tv' : 'movie'}/${+id}`, kind === 'show' ? {} : { append_to_response: 'release_dates' }),
  groups: (id) => cachedTmdb(`/tv/${+id}/episode_groups`, {}).then(r => r.results || []),
};
/** Bästa TMDB-träffen med förslag (match.js matchDetail) via TMDB:s API med cache */
export const matchTmdb = (q) => matchDetail(matchApi, q);
// Barnbibliotek och tecknat (bibliotekets namn eller mapparna): animerat/familj går före spelfilm med samma titel
const KIDS_RE = /(?:^|[^\p{L}])(barn\p{L}*|kids?|children|familj\p{L}*|family|disney|pixar|dreamworks|ghibli)(?![\p{L}])/iu;
const ANIM_RE = /(?:^|[^\p{L}])(anime|tecknat|tecknade?|animerat|animerade?|animation|animated|cartoons?|disneys?[\s._-]*klassiker)(?![\p{L}])/iu;
// Svensk språktagg i sökvägen: en svensk originalserie går före en utländsk med samma svenska titel (match.js)
const SV_RE = /(?:^|[^\p{L}])(swedish|svenskt?[\s._-]*tal|sv[\s._-]*tal|swe|svenska)(?![\p{L}])/iu;
/** Vad filen/mappen säger om en film eller serie: tolkade titlar, år, längd, id:n, barn/tecknat och säsonger */
export function matchQuery(item) {
  const lib = get('SELECT * FROM libraries WHERE id=?', item.library_id) || { name: '' };
  const roots = rootsOf(lib);
  let file = item.path, parsed = null;
  if (item.kind === 'movie') parsed = file ? parseMovie(file) : null;
  else {
    file = get('SELECT path FROM items WHERE parent_id=? AND path IS NOT NULL ORDER BY season, episode LIMIT 1', item.id)?.path || null;
    parsed = file ? parseEpisode(relOf(roots, file)) : null;
  }
  const relPath = file ? relOf(roots, file) : '';
  const where = `${lib.name || ''}/${relPath}`;
  const q = { kind: item.kind, kids: KIDS_RE.test(where), anim: !!lib.anime || ANIM_RE.test(where), anime: !!lib.anime, ids: parsed?.ids || null,
    lang: SV_RE.test(relPath) ? 'sv' : null };
  // En matchad titel har fått TMDB:s titel och år: de är svaret, inte ledtrådar. En felmatchning ("BIGBANG: The Beginning",
  // 2006 för mappen "The Big Bang Theory") skulle annars hitta sig själv igen vid varje ny matchning. Titel och år som
  // administratören låst under "Ändra" (items.locked) räknas däremot.
  let locked = {}; try { locked = JSON.parse(item.locked || '{}') || {}; } catch {}
  const fromTmdb = !!item.tmdb_id && !item.match_locked;
  const ownTitle = !fromTmdb || 'title' in locked ? item.title : null, ownYear = !fromTmdb || 'year' in locked ? item.year : null;
  if (item.kind === 'movie') {
    // Mappens namn vägs alltid in ("Barnfilmer/Hitta Nemo (2003)/hn-sv.avi")
    q.titles = [parsed?.title, ownTitle, file && relPath.includes(path.sep) ? movieFolderTitle(file) : null];
    q.year = ownYear || parsed?.year || null;
    q.duration = item.duration || null;
  } else {
    q.titles = [parsed?.show, ownTitle, item.src_name ? item.src_name.replace(/\s\((?:19|20)\d\d\)$/, '') : null];
    q.year = ownYear || parsed?.year || parsed?.yearHint || +(item.src_name || '').match(/\((\d{4})\)$/)?.[1] || null;
    // Säsonger och avsnitt i filerna (inte absolut numrerade, specialavsnitt eller datumavsnitt)
    const eps = all('SELECT season, MAX(episode) AS ep FROM items WHERE parent_id=? AND ep_guess=0 AND abs_episode IS NULL AND season BETWEEN 1 AND 1000 GROUP BY season', item.id);
    q.seasons = eps.length ? { max: Math.max(...eps.map(e => e.season)), eps: lib.anime ? {} : Object.fromEntries(eps.map(e => [e.season, e.ep])) } : null;
    // Antal avsnitt (utan versioner och specialavsnitt): 279 avsnitt i 12 säsonger är ett starkt kännetecken
    q.count = get('SELECT COUNT(*) AS n FROM items WHERE parent_id=? AND version_of IS NULL AND season > 0 AND segment IS NULL', item.id).n || 0;
  }
  return q;
}
/**
 * Automatisk matchning med förslag: sparar poängen, om träffen är osäker och förslagen (Administration → Osäkra matchningar).
 * En titel som redan är matchad (inte låst) byter bara träff när den nya är klart bättre än den nuvarande – en sämre
 * eller lika bra sökning ändrar aldrig något som fungerar. Returnerar TMDB-id eller null.
 */
async function autoMatch(item, mq) {
  const { match, cands, scores } = await matchTmdb(mq);
  // Matchad för hand ("Fel titel?", Godkänn) medan vi sökte: valet gäller
  const now = get('SELECT tmdb_id, match_locked FROM items WHERE id=?', item.id);
  if (!now || (now.match_locked && now.tmdb_id)) return now?.tmdb_id ?? null;
  let id = match?.id ?? null, score = match?.score ?? null, unsure = match?.uncertain ? 1 : 0;
  if (item.tmdb_id && item.meta_done !== 2 && id !== item.tmdb_id) {
    // Den nuvarande träffens poäng i samma sökning (även när den inte är bland de fem bästa förslagen)
    const cur = scores?.get(item.tmdb_id) ?? cands.find(c => c.id === item.tmdb_id)?.score ?? null;
    // Hittades den inte alls räcker en god ny träff – är den osäker hamnar den bland Osäkra matchningar
    const better = match && (cur != null ? match.score >= cur + 0.08 : match.score >= GOOD + 0.1);
    if (!better) { id = item.tmdb_id; score = cur; unsure = match ? 1 : 0; }
    else console.log(`[meta] ${item.title}: byter träff ${item.tmdb_id} → ${id} (${match.score.toFixed(2)} mot ${cur != null ? cur.toFixed(2) : 'ingen'})`);
  }
  const keep = cands.filter(c => c.id !== id).slice(0, 4);
  run('UPDATE items SET match_score=?, match_unsure=?, match_cands=? WHERE id=?', score, id ? unsure : 0, keep.length ? JSON.stringify(keep) : null, item.id);
  return id;
}
/**
 * Hämtar titelns metadata från TMDB (och NFO:ns värden efteråt). Fält som administratören låst (items.locked,
 * itemmeta.js) skrivs aldrig över: utlösaren items_locked_upd i db.js lägger tillbaka dem efter varje UPDATE här, och
 * valda/uppladdade bilder (items.img_locked) räknas som lokala (hasLocal) så att image() inte hämtar TMDB:s.
 */
export async function refreshItem(item, tmdbId = null, opts = {}) {
  // Låst matchning ("Fel titel?"): alltid den valda titeln, aldrig en ny sökning. Raden läses om: en skanning som pågick
  // när administratören valde titel har en gammal rad utan låset
  if (!tmdbId) {
    const now = get('SELECT tmdb_id, match_locked FROM items WHERE id=?', item.id);
    if (now) item = { ...item, ...now };
  }
  if (!tmdbId && item.match_locked && item.tmdb_id) tmdbId = item.tmdb_id;
  const mq = !tmdbId && (item.kind === 'movie' || item.kind === 'show') ? matchQuery(item) : null;
  if (!tmdbId && !item.match_locked) {
    tmdbId = await knownTmdb(item, mq?.ids);
    if (tmdbId) run('UPDATE items SET match_score=1, match_unsure=0, match_cands=NULL WHERE id=?', item.id);
  }
  if (item.kind === 'movie') {
    let id = tmdbId;
    if (!id) id = await autoMatch(item, mq);
    if (!id) return false;
    const d = await tmdb(`/movie/${id}`, { append_to_response: 'release_dates,credits,videos,images', ...people.videoLangs(), ...imageLangs() });
    const poster = await image(d.poster_path, 'w500', item.id, 'poster');
    const backdrop = await image(d.backdrop_path, 'w1280', item.id, 'backdrop');
    const logo = await image(pickLogo(d.images?.logos), 'w500', item.id, 'logo');
    const certs = (d.release_dates?.results || []).map(r => ({ iso_3166_1: r.iso_3166_1, cert: (r.release_dates || []).map(x => x.certification).find(Boolean) }));
    const { cert, age } = pickCert(certs);
    const coll = await saveCollection(d.belongs_to_collection).catch(() => null);
    run(`UPDATE items SET title=?,sort_title=?,year=?,overview=?,rating=?,tmdb_id=?,poster=MAX(poster,?),backdrop=MAX(backdrop,?),meta_done=1,
      genres=?, cert=COALESCE(?,cert), age=COALESCE(?,age), collection_id=?, original_title=?, released=COALESCE(?,released), tagline=?, logo=MAX(logo,?), tmdb_runtime=? WHERE id=?`,
      d.title || item.title, sortTitle(d.title || item.title), parseInt(d.release_date) || item.year,
      d.overview || null, d.vote_average || null, id, poster, backdrop,
      JSON.stringify((d.genres || []).map(g => g.name)), cert, age, coll, originalOf(d.original_title, d.title || item.title), dateOf(d.release_date),
      String(d.tagline || '').trim().slice(0, 300) || null, logo, minutesOf(d.runtime), item.id);
    saveExtras(item, d);
    run('UPDATE items SET tmdb_fetched=? WHERE id=?', now(), item.id);
    localMeta.reapplyNfo(item.id); // NFO:ns fält går före TMDB:s
    return true;
  }
  if (item.kind === 'show') {
    let id = tmdbId;
    if (!id) id = await autoMatch(item, mq);
    if (!id) return false;
    const d = await tmdb(`/tv/${id}`, { append_to_response: 'content_ratings,aggregate_credits,videos,images', ...people.videoLangs(), ...imageLangs() });
    const { cert, age } = pickCert((d.content_ratings?.results || []).map(r => ({ iso_3166_1: r.iso_3166_1, cert: r.rating })));
    run('UPDATE items SET genres=?, cert=COALESCE(?,cert), age=COALESCE(?,age) WHERE id=?', JSON.stringify((d.genres || []).map(g => g.name)), cert, age, item.id);
    const poster = await image(d.poster_path, 'w500', item.id, 'poster');
    const backdrop = await image(d.backdrop_path, 'w1280', item.id, 'backdrop');
    const logo = await image(pickLogo(d.images?.logos), 'w500', item.id, 'logo');
    run(`UPDATE items SET title=?,sort_title=?,year=?,overview=?,rating=?,tmdb_id=?,poster=MAX(poster,?),backdrop=MAX(backdrop,?),meta_done=1,original_title=?,released=COALESCE(?,released),
      tagline=?, logo=MAX(logo,?), tmdb_runtime=? WHERE id=?`,
      d.name || item.title, sortTitle(d.name || item.title), parseInt(d.first_air_date) || item.year,
      d.overview || null, d.vote_average || null, id, poster, backdrop, originalOf(d.original_name, d.name || item.title), dateOf(d.first_air_date),
      String(d.tagline || '').trim().slice(0, 300) || null, logo, showMinutes(d), item.id);
    saveExtras(item, d);
    localMeta.reapplyNfo(item.id);
    remapAbsolute(item, d.seasons || []);
    await matchEpisodes(item, id, d.seasons || [], opts);
    // Seriens TMDB-uppgifter är så gamla som den äldsta avsnittsbilden från TMDB (de hämtas inte om vid varje uppdatering)
    run('UPDATE items SET tmdb_fetched=? WHERE id=?', Math.min(now(), oldestStill(item.id) ?? Infinity), item.id);
    return true;
  }
  return false;
}

// TMDB:s speltid i minuter (heltal) eller null när den saknas eller är orimlig (0, över ett dygn)
const minutesOf = (m) => { const n = Math.round(+m); return n > 0 && n < 1440 ? n : null; };
/** Seriens vanliga avsnittslängd: medianen av episode_run_time (ofta tom i dag), annars senaste avsnittets runtime */
function showMinutes(d) {
  const l = (Array.isArray(d.episode_run_time) ? d.episode_run_time : []).map(minutesOf).filter(Boolean).sort((a, b) => a - b);
  return l.length ? l[(l.length - 1) >> 1] : minutesOf(d.last_episode_to_air?.runtime);
}
// TMDB "Avsnitt 12" / "Episode 12" = ingen riktig titel (översättning saknas)
/**
 * En gång per bibliotek efter förbättrad tolkning (parse.js v4): avsnitt vars fil nu ger ett nummer ("03a - Titel",
 * "Serie 103 dvdrip-grupp") eller ett annat nummer än raden har får det – utan att filerna läses om. Avsnitt som numrerats
 * om av TMDB (absolut numrering, titelmatchning) behålls. Seriernas metadata hämtas om.
 */
function reparseEpisodes(lib) {
  const flag = `parse_v4_${lib.id}`;
  if (lib.type !== 'show' || getSetting(flag, '0') === '1') return;
  const rows = all(`SELECT id, path, parent_id, season, episode, abs_episode, ep_guess, title FROM items WHERE library_id=? AND kind='episode' AND path IS NOT NULL AND ep_guess != 2`, lib.id);
  const shows = new Set();
  tx(() => {
    for (const r of rows) {
      const p = parseEpisode(rel(lib, r.path));
      if (!p || p.episode == null) continue;
      if (r.abs_episode != null && p.absolute && p.episode === r.abs_episode) continue;
      if (!r.ep_guess && r.season === p.season && r.episode === p.episode && !p.segment && p.absAlt == null) continue;
      const title = r.ep_guess ? (p.epTitle || `Avsnitt ${p.episode}`) : r.title;
      run('UPDATE items SET season=?, episode=?, abs_episode=?, abs_alt=?, segment=?, ep_guess=0, title=?, sort_title=? WHERE id=?',
        p.season, p.episode, p.absolute ? p.episode : null, p.absAlt ?? null, p.segment ?? null, title, sortTitle(title), r.id);
      shows.add(r.parent_id);
    }
    for (const id of shows) run('UPDATE items SET meta_done=0 WHERE id=? AND meta_done IN (1,2)', id);
  });
  setSetting(flag, '1');
  if (shows.size) console.log(`[scan] ${lib.name}: avsnittsnummer tolkades om i ${shows.size} serier`);
}
const placeholder = (name) => !name || /^(avsnitt|episode|afsnit|episodi|folge|épisode)\s*\d+$/i.test(name.trim());
/** Avsnitt → TMDB: först på säsong/avsnittsnummer, sedan på titel för avsnitt utan nummer i filnamnet
 *  (eller med ett nummer som TMDB inte har). Titeln jämförs mot alla säsonger, även specialavsnitt. */
// Segment i ett avsnitt ("03a"/"03b"): TMDB har ofta alla delar i namnet ("Dexter's Rival / Simion / Dee Dee's Room")
const partsOf = (name) => String(name || '').split(/\s+\/\s+/).map(x => x.trim()).filter(Boolean);
function segmentName(e, name) {
  const parts = partsOf(name);
  if (parts.length < 2) return null;
  let best = null, bs = 0;
  for (const p of parts) { const s = similarity(e.title || '', p); if (s > bs) { bs = s; best = p; } }
  if (bs >= 0.5) return best;
  return parts['abc'.indexOf(e.segment)] || null;
}
/** Unix-sekunder för den äldsta avsnittsbilden från TMDB i serien (filens ändringstid), null när det inte finns någon */
function oldestStill(showId) {
  let min = null;
  for (const e of all("SELECT id, local_img, img_locked FROM items WHERE parent_id=? AND thumb=1 AND thumb_tmdb=1", showId)) {
    if (localMeta.hasLocal(e.id, 'thumb')) continue;
    try { const t = Math.floor(fs.statSync(localMeta.imageFile(e.id, 'thumb')).mtimeMs / 1000); if (min == null || t < min) min = t; } catch {}
  }
  return min;
}
/** opts.renew: förnyelsen (tmdbstore.js) – alla avsnittsbilder från TMDB hämtas om, inte bara de som saknas */
async function matchEpisodes(item, id, tmdbSeasons, { renew = false } = {}) {
  const local = all('SELECT id, season, episode, title, thumb, thumb_tmdb, ep_guess, released, segment FROM items WHERE parent_id=?', item.id);
  const cache = new Map();
  const season = async (sn) => {
    if (!cache.has(sn)) { let sd = null; try { sd = await tmdb(`/tv/${id}/season/${sn}`); } catch {} cache.set(sn, sd?.episodes || []); }
    return cache.get(sn);
  };
  const apply = async (e, ep) => {
    // En befintlig miniatyr behålls; vid förnyelsen hämtas TMDB:s bild om (inte en miniatyr ur filen, thumb_tmdb=0)
    const still = e.thumb && (!renew || e.thumb_tmdb === 0) ? 0 : await image(ep.still_path, 'w300', e.id, 'thumb');
    const fromTmdb = still && !localMeta.hasLocal(e.id, 'thumb') ? 1 : null;
    const name = placeholder(ep.name) ? null : (e.segment && segmentName(e, ep.name)) || ep.name;
    run(`UPDATE items SET title=COALESCE(?,title),sort_title=COALESCE(?,sort_title),overview=?,rating=?,thumb=MAX(thumb,?),meta_done=1,tmdb_runtime=?,
      thumb_tmdb=COALESCE(?,thumb_tmdb) WHERE id=?`,
      name, name ? sortTitle(name) : null, ep.overview || null, ep.vote_average || null, still, minutesOf(ep.runtime), fromTmdb, e.id);
    localMeta.reapplyNfo(e.id);
  };
  const done = new Set();
  // Segment vars namn i filen stämmer med ett annat avsnitt än numret ("06a - EgoTrip" är avsnitt 11 hos TMDB): flytta dit
  const segs = local.filter(e => !e.ep_guess && e.segment && e.title && !/^Avsnitt \d+$/.test(e.title));
  if (segs.length) {
    const all1 = [];
    for (const sn of new Set(segs.map(e => e.season))) for (const ep of await season(sn)) all1.push({ ...ep, season: sn });
    for (const e of segs) {
      const at = all1.find(x => x.episode_number === e.episode);
      const here = at ? Math.max(0, ...partsOf(at.name).map(p => similarity(e.title, p))) : 0;
      let best = null, bs = 0;
      for (const x of all1) for (const p of partsOf(x.name)) { const s = similarity(e.title, p); if (s > bs) { bs = s; best = x; } }
      if (best && bs >= 0.9 && here < 0.3 && best.episode_number !== e.episode) {
        run('UPDATE items SET episode=? WHERE id=?', best.episode_number, e.id);
        e.episode = best.episode_number;
      }
    }
  }
  for (const sn of new Set(local.filter(e => !e.ep_guess).map(e => e.season))) {
    for (const ep of await season(sn)) {
      for (const e of local.filter(x => !x.ep_guess && x.season === sn && x.episode === ep.episode_number)) { await apply(e, ep); done.add(e.id); }
    }
  }
  // Avsnitt som TMDB:s standardordning saknar (SvampBob S14E04 när TMDB har 13 säsonger): en episode group där numreringen
  // finns (helst sändningsordningen) ger rätt TMDB-avsnitt
  const rest0 = local.filter(e => !done.has(e.id) && !e.ep_guess && e.season > 0);
  if (rest0.length) {
    let groups = [];
    try { groups = (await tmdb(`/tv/${id}/episode_groups`)).results || []; } catch {}
    groups.sort((a, b) => (a.type === 1 ? 0 : 1) - (b.type === 1 ? 0 : 1));
    for (const g of groups.filter(g => g.group_count >= Math.max(...rest0.map(e => e.season))).slice(0, 2)) {
      let gd = null; try { gd = await tmdb(`/tv/episode_group/${encodeURIComponent(g.id)}`); } catch {}
      const gs = (gd?.groups || []).slice().sort((a, b) => a.order - b.order);
      const slot = (e) => { const x = gs[e.season - 1]?.episodes?.slice().sort((a, b) => a.order - b.order)[e.episode - 1]; return x || null; };
      if (!rest0.every(e => slot(e))) continue;
      for (const e of rest0) {
        const x = slot(e), ep = (await season(x.season_number)).find(y => y.episode_number === x.episode_number) || x;
        await apply(e, ep); done.add(e.id);
      }
      break;
    }
  }
  // Datumavsnitt utan nummer: TMDB-avsnittet med samma sändningsdatum (säsongerna som sändes det året)
  const dated = local.filter(e => !done.has(e.id) && e.ep_guess && e.released);
  if (dated.length) {
    const byDate = new Map(), taken0 = new Set(local.filter(e => !e.ep_guess).map(e => e.season + ':' + e.episode));
    const years = new Set(dated.map(e => e.released.slice(0, 4)));
    for (const s of tmdbSeasons) {
      const y = String(s.air_date || '').slice(0, 4);
      if (s.season_number > 0 && (!y || [...years].some(x => Math.abs(+x - +y) <= 1))) for (const ep of await season(s.season_number)) if (ep.air_date) byDate.set(ep.air_date, { ...ep, season: s.season_number });
    }
    for (const e of dated) {
      const ep = byDate.get(e.released), k = ep && ep.season + ':' + ep.episode_number;
      if (!ep || taken0.has(k)) continue;
      taken0.add(k); done.add(e.id);
      run('UPDATE items SET season=?, episode=?, abs_episode=NULL, ep_guess=2 WHERE id=?', ep.season, ep.episode_number, e.id);
      await apply(e, ep);
    }
  }
  const rest = local.filter(e => !done.has(e.id) && e.title && !/^Avsnitt \d+$/.test(e.title));
  if (!rest.length) return;
  const cand = [];
  for (const s of tmdbSeasons) for (const ep of await season(s.season_number)) if (!placeholder(ep.name)) cand.push({ ...ep, season: s.season_number });
  // Platser som redan har en fil (utom de som matchas nu) får inte ges bort
  const taken = new Set(local.filter(e => !rest.includes(e)).map(e => e.season + ':' + e.episode));
  const picks = [];
  for (const e of rest) {
    let best = null, bs = 0;
    for (const ep of cand) { const sc = similarity(e.title, ep.name); if (sc > bs) { bs = sc; best = ep; } }
    if (best && bs >= GOOD) picks.push({ e, ep: best, score: bs });
  }
  // Säkraste träffarna först; två filer kan inte bli samma avsnitt
  picks.sort((a, b) => b.score - a.score);
  for (const { e, ep } of picks) {
    const k = ep.season + ':' + ep.episode_number;
    if (taken.has(k)) continue;
    taken.add(k);
    run('UPDATE items SET season=?, episode=?, abs_episode=NULL, ep_guess=CASE WHEN ep_guess=0 THEN 0 ELSE 2 END WHERE id=?', ep.season, ep.episode_number, e.id);
    await apply(e, ep);
  }
}

// Rollista och YouTube-trailer ur samma TMDB-svar (fel här ska inte stoppa resten av metadatan)
function saveTrailerKey(item, d) { run('UPDATE items SET trailer_yt=? WHERE id=?', pickYoutube(d.videos), item.id); }
function saveExtras(item, d) {
  try { people.saveCredits(item.id, people.extractCredits(d, item.kind)); saveTrailerKey(item, d); }
  catch (e) { console.warn('[meta] rollista/trailer:', item.title, e.message); }
}

/** Anime: absolut avsnittsnummer → säsong/avsnitt enligt TMDB:s säsongsindelning */
export function mapAbsolute(n, seasons) {
  let cum = 0;
  for (const s of seasons.filter(s => s.season_number > 0).sort((a, b) => a.season_number - b.season_number)) {
    if (n <= cum + s.episode_count) return { season: s.season_number, episode: n - cum };
    cum += s.episode_count;
  }
  return null;
}
function remapAbsolute(show, seasons) {
  const lib = get('SELECT anime FROM libraries WHERE id=?', show.library_id);
  const s1 = seasons.find(s => s.season_number === 1)?.episode_count || 0;
  const eps = all('SELECT id, season, episode, abs_episode, abs_alt FROM items WHERE parent_id=?', show.id);
  // "Serie 103" (abs_alt): säsong 1 avsnitt 3 om den platsen finns hos TMDB – men absolut 103 om serien numreras absolut
  // (anime-bibliotek, ett annat avsnitt med ett absolut nummer större än säsong 1, eller ett nummer som inte går som SxEE)
  const fits = (n) => { const x = seasons.find(s => s.season_number === Math.floor(n / 100)); return !!x && n % 100 >= 1 && n % 100 <= x.episode_count; };
  const absShow = !!lib?.anime || eps.some(e => e.abs_alt == null && e.abs_episode != null && e.abs_episode > s1) || eps.some(e => e.abs_alt != null && !fits(e.abs_alt));
  tx(() => { for (const e of eps) {
    if (e.abs_alt != null && !absShow) {
      const sn = Math.floor(e.abs_alt / 100), en = e.abs_alt % 100;
      if (e.season !== sn || e.episode !== en) run('UPDATE items SET season=?, episode=?, abs_episode=NULL WHERE id=?', sn, en, e.id);
      continue;
    }
    // Absolut numrerade filer, eller i anime-bibliotek "S01E30" när säsong 1 bara har 12 avsnitt
    const abs = e.abs_alt ?? e.abs_episode ?? (lib?.anime && e.season === 1 && e.episode > s1 ? e.episode : null);
    if (abs == null) continue;
    const m = mapAbsolute(abs, seasons);
    if (m && (m.season !== e.season || m.episode !== e.episode)) run('UPDATE items SET season=?, episode=?, abs_episode=? WHERE id=?', m.season, m.episode, abs, e.id);
  } });
}

// ---------- kapitel ----------
async function chapters(lib, st = status) {
  const todo = all(`SELECT id,path FROM items WHERE library_id=? AND kind IN('movie','episode') AND chapters IS NULL AND path IS NOT NULL`, lib.id);
  if (!todo.length) return;
  st.phase = 'Läser kapitel'; st.done = 0; st.total = todo.length;
  for (const it of todo) {
    st.done++;
    // Filer som inte gick att läsa (probe_fail: tom eller trasig) har inga kapitel – ingen ffprobe till
    if (get('SELECT 1 FROM probe_fail WHERE path=?', it.path)) { run("UPDATE items SET chapters='[]' WHERE id=?", it.id); continue; }
    await jobs.yieldToPlayback({ pause: true });
    run('UPDATE items SET chapters=? WHERE id=?', JSON.stringify(await readChapters(it.path)), it.id);
  }
}
export async function readChapters(file) {
  try {
    const { stdout } = await pexec('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-print_format', 'json', '-show_chapters', file], { timeout: 30000, maxBuffer: 4 << 20 });
    const ch = (JSON.parse(stdout).chapters || []).map((c, i) => ({ start: +(+c.start_time).toFixed(3), end: +(+c.end_time).toFixed(3), title: c.tags?.title || `Kapitel ${i + 1}` }));
    // Ignorera "kapitel" som bara är ett enda block över hela filen
    return ch.length > 1 ? ch.slice(0, 200) : [];
  } catch { return []; }
}

// ---------- automatiska undertexter (källkedjan i subsources.js, autosubs.js) ----------
// Påslaget som standard när en nyckel till OpenSubtitles eller Subdl finns (autosubs.enabled). Exakt filhash-träff
// först, annars en vanlig träff – från OpenSubtitles eller en reserv (Subdl, Podnapisi) – som synkas mot ljudet i
// bakgrunden (autosubs.fetchHit → kön i autosubs.js, en synk åt gången).
export { langMatches } from './autosubs.js';
export const autoSubs = autosubs.stats;
async function autoSubtitles(lib, st = status) {
  if (!autosubs.enabled() || !hooks.subtitlesOf) return;
  const langs = autosubs.scanLangs();
  const exact = autosubs.exactOnly();
  const maxRun = Math.max(1, +getSetting('sub_auto_max', '10'));
  // Försök igen efter en vecka för titlar där inget hittades
  const todo = all(`SELECT * FROM items WHERE library_id=? AND kind IN('movie','episode') AND path IS NOT NULL AND sub_auto < ? ORDER BY added DESC LIMIT 200`, lib.id, now() - 7 * 86400);
  if (!todo.length || !langs.length) return;
  // Alla källor har svarat 429/kvot nyligen: inga anrop förrän en paus är slut (backoff.js loggar när den börjar och slutar)
  if (!subsources.anyAvailable()) return;
  st.phase = 'Hämtar undertexter'; st.done = 0; st.total = todo.length;
  let n = 0;
  for (const it of todo) {
    st.done++;
    if (n >= maxRun) break;
    const have = hooks.subtitlesOf(it).filter(s => !s.forced && !s.bitmap);
    const missing = langs.filter(l => !have.some(s => autosubs.langMatches(s.lang, l)));
    if (missing.length) {
      const r = await subsources.find(it, missing, { exact });
      if (r.errors.length) autoSubs.error = r.errors[r.errors.length - 1].error;
      for (const l of missing) {
        const f = r.found.get(l);
        if (!f || n >= maxRun) continue;
        try { await autosubs.fetchHit(it, f.hit, l, 'scan', f.source); n++; }
        catch (e) { autoSubs.error = e.message; console.warn('[subs]', it.title, '–', e.message); }
      }
      // En källa som behövdes var pausad (för många anrop, dygnskvoten slut): flytta titeln bakåt i kön till efter
      // pausen, så att den frågas igen då – och sluta om ingen källa alls gick att fråga (nästa titel får samma svar)
      if (r.skipped && missing.some(l => !r.found.has(l))) {
        run('UPDATE items SET sub_auto=? WHERE id=?', now() - 7 * 86400 + Math.ceil(r.skipped / 1000), it.id);
        if (!r.asked || !subsources.anyAvailable()) break;
        continue;
      }
    }
    run('UPDATE items SET sub_auto=? WHERE id=?', now(), it.id);
  }
  autoSubs.last = now();
}

async function metadata(lib) {
  // Hemvideor söks aldrig i TMDB
  if (!tmdbKey() || (lib.type === 'movie' && lib.home_video)) return;
  // Bättre matchning (match.js): titlar som tidigare inte hittades får ett nytt försök en gång
  // Matchning v3 (parse.js, findMatch: svenska/engelska/alternativa titlar, barn/tecknat, längd, säsonger): samma sak en gång till
  for (const v of ['match_v2', 'match_v3', 'match_v4', 'match_v5']) if (getSetting(v, '0') !== '1') {
    run('UPDATE items SET meta_done=0 WHERE meta_done=2 AND match_locked=0');
    // Matchning v4 (svensk korpus: mappnamn, felstavning, säsongs-/avsnittsantal, flera sidor): serier som matchats av en äldre
    // version prövas en gång till – träffen byts bara om den nya är klart bättre (autoMatch), låsta rörs aldrig
    if (v === 'match_v4') run("UPDATE items SET meta_done=0 WHERE kind='show' AND meta_done=1 AND match_locked=0 AND match_score IS NULL AND tmdb_id IS NOT NULL");
    // Matchning v5: en felmatchad serie hittade sig själv igen (TMDB:s titel och år räknades som ledtrådar, matchQuery). Alla
    // automatiskt matchade serier prövas en gång till; träffen byts bara mot en klart bättre, låsta och NFO-id rörs aldrig
    if (v === 'match_v5') run("UPDATE items SET meta_done=0 WHERE kind='show' AND meta_done=1 AND match_locked=0 AND tmdb_id IS NOT NULL");
    setSetting(v, '1');
  }
  clearMatchCache();
  // Titlar som inte hittades försöker igen en gång i veckan (TMDB fylls på, och tolkningen av filnamn förbättras)
  if (Date.now() - +getSetting('meta_retry_at', '0') > 7 * 86400e3) {
    run('UPDATE items SET meta_done=0 WHERE meta_done=2 AND match_locked=0');
    setSetting('meta_retry_at', String(Date.now()));
  }
  // Versioner av en film delar huvudradens metadata och hämtas inte var för sig
  const todo = all(`SELECT * FROM items WHERE library_id=? AND kind IN('movie','show') AND meta_done=0 AND version_of IS NULL`, lib.id);
  status.phase = 'Hämtar metadata'; status.done = 0; status.total = todo.length;
  for (const it of todo) {
    status.done++;
    // TMDB nere: resten väntar till nästa skanning (meta_done=0) – skanningen av filer och andra bibliotek går vidare
    const down = backoff.netDown('tmdb', 'TMDB');
    if (down) { scanWarning(`${lib.name}: metadata för ${todo.length - status.done + 1} titlar hämtas senare – ${down.message}`); break; }
    try { if (!(await refreshItem(it, it.match_locked ? it.tmdb_id : null))) run('UPDATE items SET meta_done=2 WHERE id=?', it.id); }
    catch (e) { if (!e.offline) console.warn('[meta]', it.title, e.message); }
  }
}

export async function extractThumb(it) {
  const at = Math.min(Math.max((it.duration || 60) * 0.15, 1), 600);
  const out = path.join(IMAGES, `${it.id}-thumb.jpg`);
  try {
    await pexec('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file,pipe', '-ss', String(at), '-i', it.path,
      '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', out], { timeout: 60000 });
    if (fs.existsSync(out)) { run('UPDATE items SET thumb=1, thumb_tmdb=0 WHERE id=?', it.id); dropVariants(out); colors.forget(it.id, ['thumb']); }
  } catch (e) { console.warn('[thumb]', it.path, e.message); }
}

async function thumbnails(lib, st = status) {
  const todo = all(`SELECT id,path,COALESCE(part_dur,duration) AS duration FROM items WHERE library_id=? AND kind IN('movie','episode') AND thumb=0 AND vcodec IS NOT NULL AND stack_of IS NULL`, lib.id);
  st.phase = 'Skapar miniatyrer'; st.done = 0; st.total = todo.length;
  for (const it of todo) { st.done++; await jobs.yieldToPlayback({ pause: true }); await extractThumb(it); }
  // Serier utan affisch: använd första avsnittets miniatyr
  for (const sh of all(`SELECT id FROM items WHERE library_id=? AND kind='show' AND poster=0 AND thumb=0`, lib.id)) {
    const ep = get(`SELECT id FROM items WHERE parent_id=? AND thumb=1 ORDER BY season, episode LIMIT 1`, sh.id);
    if (!ep) continue;
    try { fs.copyFileSync(path.join(IMAGES, `${ep.id}-thumb.jpg`), path.join(IMAGES, `${sh.id}-thumb.jpg`)); run('UPDATE items SET thumb=1, thumb_tmdb=(SELECT thumb_tmdb FROM items WHERE id=?) WHERE id=?', ep.id, sh.id); colors.forget(sh.id, ['thumb']); } catch {}
  }
}

// ---- bakgrundsanalys (miniatyrer, kapitel, undertexter, nyckelbilder, intro, förhandsbilder) ----
export const analysis = { running: false, library: null, phase: '', done: 0, total: 0, queued: 0 };
status.analysis = analysis; // syns i /api/scan
const pendingAnalysis = new Map(); // bibliotekets id → väntande löften
let analysisRunning = false;
/** Köa analys av ett bibliotek. Löftet blir klart när biblioteket analyserats. */
export function requestAnalysis(libId) {
  return new Promise((res) => {
    const w = pendingAnalysis.get(libId) || [];
    w.push(res); pendingAnalysis.set(libId, w);
    analysis.queued = pendingAnalysis.size;
    runAnalysis();
  });
}
async function runAnalysis() {
  if (analysisRunning) return;
  analysisRunning = true; analysis.running = true;
  try {
    while (pendingAnalysis.size) {
      const [id, waiters] = pendingAnalysis.entries().next().value;
      pendingAnalysis.delete(id); analysis.queued = pendingAnalysis.size;
      const lib = get('SELECT * FROM libraries WHERE id=?', id);
      if (lib && (lib.type === 'movie' || lib.type === 'show' || lib.type === 'photo')) {
        analysis.library = lib.name;
        try { await analyzeLibrary(lib, analysis); }
        catch (e) { console.error(`[analys] fel i ${lib.name}:`, e); scanWarning(`${lib.name}: analysen avbröts (${e.message})`); }
      }
      for (const r of waiters) r();
    }
  } finally {
    analysisRunning = false;
    Object.assign(analysis, { running: false, library: null, phase: '', done: 0, total: 0, queued: 0 });
  }
}

// ---- skanning (filer och metadata – snabbt, väntar aldrig på analysen) ----
let queue = Promise.resolve();
const queued = new Set(); // köade men ej påbörjade skanningar ('all' eller bibliotekets id)
export function scan(libId = null) {
  // Samma skanning köas bara en gång (t.ex. en webhook från Sonarr per avsnitt i ett säsongspaket)
  const key = libId ? String(libId) : 'all';
  if (queued.has(key) || queued.has('all')) return queue;
  queued.add(key); status.queued = queued.size;
  const analyses = [];
  queue = queue.then(async () => {
    queued.delete(key); status.queued = queued.size;
    const libs = libId ? all('SELECT * FROM libraries WHERE id=?', libId) : all('SELECT * FROM libraries');
    status.running = true; status.started = now(); status.warnings = []; status.scanned = libs.map(l => l.name);
    try {
      for (const l of libs) {
        // Ett fel i ett bibliotek ska inte hoppa över resten
        try {
          if (l.type === 'music') { status.library = l.name; await hooks.music?.(l, status); }
          else if (l.type === 'audiobook') { status.library = l.name; await hooks.audiobooks?.(l, status); }
          // Foton (photos.js); videoklippen i fotobiblioteket får nyckelbilder i bakgrundsanalysen som filmer
          else if (l.type === 'photo') { status.library = l.name; await hooks.photos?.(l, status); analyses.push(requestAnalysis(l.id)); }
          // E-böcker och serietidningar (ebooks.js)
          else if (l.type === 'ebook') { status.library = l.name; await hooks.ebooks?.(l, status); }
          else { await scanLibrary(l); analyses.push(requestAnalysis(l.id)); }
        } catch (e) {
          const p = dbProblem(e);
          if (p) { scanWarning(`${l.name}: skanningen avbröts: ${DB_TEXT[p]}`); if (['full', 'readonly', 'ioerr'].includes(p)) break; continue; }
          console.error(`[scan] fel i ${l.name}:`, e); scanWarning(`${l.name}: skanningen avbröts (${e.message})`);
        }
      }
    }
    finally { status.running = false; status.phase = ''; status.library = null; status.last = now(); try { hooks.afterScan?.(); } catch {} }
  });
  // Nästa skanning köas bara efter själva skanningen; den som väntar på anropet får vänta tills även
  // analysen av de skannade biblioteken är klar (t.ex. testerna)
  return queue.then(() => Promise.all(analyses));
}

/**
 * Engångsmigrering (1.7.8): filmer delade i flera filer (cd1/cd2) som redan ligger i biblioteket som egna titlar eller
 * versioner slås ihop direkt vid start, utan att vänta på nästa skanning. Framsteg och sedd flyttas till filmen
 * (stacks.groupStacks). Körs en gång, och en gång till för delar märkta "[1]", "[2]" (värdet 2); skanningen gör samma sak varje gång.
 */
export function migrateStacks() {
  if (getSetting('stacks_migrated', '0') === '2' || status.running) return 0;
  let n = 0;
  for (const lib of all(`SELECT * FROM libraries WHERE type='movie'`)) {
    if (lib.home_video) continue;
    try { n += stacks.groupStacks(lib); groupVersions(lib, parseMovie); stacks.syncStackMains(lib); }
    catch (e) { console.warn('[scan] delade filmer:', lib.name, e.message); return n; }
  }
  setSetting('stacks_migrated', '2');
  return n;
}
