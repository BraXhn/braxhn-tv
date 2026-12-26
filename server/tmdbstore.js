// TMDB:s villkor: uppgifter och bilder från TMDB får sparas högst sex månader. Det här jobbet förnyar dem i god tid och
// rensar det som inte gått att förnya.
//
// Vad som räknas som TMDB:s (och tidsstämpeln som avgör åldern):
//   - filmer och serier: titel, beskrivning, betyg, genrer, slogan, originaltitel, premiärdatum, speltid, trailer,
//     samling, matchningsförslag, affisch/bakgrund/logotyp och avsnittens namn, beskrivningar och bilder
//     (items.tmdb_fetched – för en serie den äldsta avsnittsbilden från TMDB)
//   - rollistor och personer med biografi och porträtt (people.fetched, porträttfilens ändringstid)
//   - samlingar med affisch och bakgrund (collections.fetched)
//   - sändningsdatum i kalendern (calendar_shows.ok_at) och "var kan jag se den?" (watch_cache.fetched)
//   - bilder som administratören valt bland TMDB:s under Redigera (img_locked 'tmdb:…', filens ändringstid)
//
// Efter TMDB_RENEW (ca fem månader) hämtas titeln om från TMDB, några åt gången, med paus mellan anropen och väntan
// medan någon tittar (scanner.js tmdb() väntar själv vid 429). Efter TMDB_PURGE (sex månader) rensas det som inte gått
// att förnyas (ingen nyckel, TMDB svarar inte, titeln finns inte längre hos TMDB). Användarnas egna uppgifter (sett,
// framsteg, betyg, listor), NFO-filernas värden, lokala och uppladdade bilder, miniatyrer ur filerna och fält som
// administratören låst rörs aldrig. TMDB-id, år och åldersgräns sparas kvar: id:t behövs för att hämta igen när nyckeln
// finns, och åldersgränsen skyddar barnprofilerna.
import fs from 'node:fs';
import path from 'node:path';
import { get, all, run, tx, now, getSetting, setSetting, IMAGES } from './db.js';
import * as backoff from './backoff.js';
import * as jobs from './jobs.js';
import * as colors from './imgcolor.js';
import * as localMeta from './localmeta.js';
import * as people from './people.js';
import { dropVariants } from './imgsize.js';
import { hasTmdb, refreshItem, fileTitleOf, TMDB_IMG, TMDB_RENEW, TMDB_PURGE } from './scanner.js';
import { storeImage, resetImage } from './itemmeta.js';

export const RENEW_AFTER = TMDB_RENEW, PURGE_AFTER = TMDB_PURGE;
const PER_RUN = 20;          // titlar per omgång (en omgång i timmen räcker till ~15 000 titlar inom månaden innan rensning)
const GAP = 2000;            // ms mellan titlarna – låg prioritet, långt under TMDB:s gräns
const RETRY = 86400;         // en titel som inte gick att förnya prövas igen efter ett dygn
const STATS = 'tmdb_upkeep'; // senaste omgången och summan hittills (visas i Administration)
const sleep = (ms) => ms ? new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); }) : Promise.resolve();
const tried = new Map(); // titelns id → senaste misslyckade försök (Unix-sekunder)

const COL = { poster: 'poster', backdrop: 'backdrop', logo: 'logo', thumb: 'thumb' };
const localOf = (row) => { try { return JSON.parse(row?.local_img || '{}') || {}; } catch { return {}; } };
const mtime = (f) => { try { return Math.floor(fs.statSync(f).mtimeMs / 1000); } catch { return null; } };

/** Tar bort en bild från TMDB (och dess skalade kopior); kolumnen nollställs så att lokal bild eller miniatyr tar över */
function dropImage(id, type) {
  const f = localMeta.imageFile(id, type);
  fs.rmSync(f, { force: true });
  dropVariants(f);
  if (COL[type]) run(`UPDATE items SET ${COL[type]}=0${type === 'thumb' ? ', thumb_tmdb=NULL' : ''} WHERE id=?`, id);
  colors.forget(id, [type]);
}
/** Bildtyper på raden som kommer från TMDB: inte lokala, inte uppladdade/valda (valda TMDB-bilder sköts för sig) */
function tmdbTypes(row) {
  const local = localOf(row), locks = localMeta.imgLocksOf(row);
  const out = [];
  for (const t of row.kind === 'episode' ? ['thumb'] : ['poster', 'backdrop', 'logo', ...(row.kind === 'show' ? ['thumb'] : [])]) {
    if (local[t] || locks[t]) continue;
    if (t === 'thumb' && (!row.thumb || row.thumb_tmdb === 0)) continue; // miniatyr ur filen
    out.push(t);
  }
  return out;
}

/** Titeln, dess versioner och (för en serie) avsnitten med versioner */
const rowsOf = (it) => [get('SELECT * FROM items WHERE id=?', it.id) || it,
  ...all('SELECT * FROM items WHERE version_of=? OR parent_id=? ORDER BY id', it.id, it.id)];

/**
 * Rensar titelns TMDB-uppgifter: tillbaka till filnamnets titel och NFO:ns värden, utan beskrivning, betyg, rollista och
 * TMDB:s bilder. TMDB-id, år och åldersgräns står kvar. meta_done=0: hämtas igen när det finns en nyckel.
 */
export function purgeItem(it) {
  const rows = rowsOf(it);
  tx(() => {
    for (const r of rows) {
      const ft = fileTitleOf(r);
      run(`UPDATE items SET title=COALESCE(?,title), sort_title=COALESCE(?,sort_title), overview=NULL, rating=NULL, tagline=NULL, genres=NULL,
        original_title=NULL, released=NULL, tmdb_runtime=NULL, trailer_yt=NULL, match_cands=NULL, collection_id=NULL, credits_done=0, tmdb_fetched=NULL,
        meta_done=CASE WHEN kind IN ('movie','show') AND meta_done=1 THEN 0 ELSE meta_done END WHERE id=?`, ft?.title ?? null, ft?.sort ?? null, r.id);
      run('DELETE FROM item_people WHERE item_id=?', r.id);
    }
    if (it.kind === 'show') { run('DELETE FROM calendar_episodes WHERE show_id=?', it.id); run('DELETE FROM calendar_shows WHERE show_id=?', it.id); }
  });
  for (const r of rows) {
    for (const t of tmdbTypes(r)) dropImage(r.id, t);
    // Bilder som valts bland TMDB:s (Redigera → Bilder): låset tas bort – lokal fil eller TMDB tar över senare
    for (const [t, l] of Object.entries(localMeta.imgLocksOf(r))) if (String(l).startsWith('tmdb:')) {
      try { resetImage(get('SELECT * FROM items WHERE id=?', r.id), t); } catch {}
    }
    localMeta.reapplyNfo(r.id);
  }
}

/** Hämtar om bilder som administratören valt bland TMDB:s (img_locked 'tmdb:<sökväg>'); fel gör inget (rensas efter sex månader) */
async function renewChosen(row) {
  for (const [t, l] of Object.entries(localMeta.imgLocksOf(row))) {
    if (!String(l).startsWith('tmdb:')) continue;
    const size = t === 'backdrop' ? 'w1280' : t === 'logo' ? 'w500' : 'w780';
    try {
      const r = await fetch(`${TMDB_IMG}/${size}${String(l).slice(5)}`, { signal: AbortSignal.timeout(30000), redirect: 'error' });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 16 << 20) continue;
      await storeImage(get('SELECT * FROM items WHERE id=?', row.id), t, buf, l);
    } catch {}
  }
}

/**
 * Hämtar om titeln från TMDB (samma TMDB-id, låsta fält och NFO gäller som vanligt). Alla avsnittsbilder från TMDB
 * hämtas om; bilder som TMDB inte längre har (äldre än förnyelsen) tas bort. Ger true när det gick.
 */
export async function renewItem(it) {
  const start = now();
  if (!(await refreshItem(it, it.tmdb_id, { renew: true }))) return false;
  // Avsnitt med okänd miniatyr som TMDB inte har bild till: miniatyren är filens egen (alla TMDB-bilder hämtades nyss)
  if (it.kind === 'show') run('UPDATE items SET thumb_tmdb=0 WHERE parent_id=? AND thumb=1 AND thumb_tmdb IS NULL', it.id);
  for (const r of rowsOf(it)) {
    if (r.img_locked && r.img_locked.includes('"tmdb:')) await renewChosen(r);
    if (r.id !== it.id && r.version_of === it.id) continue; // versionerna visar huvudradens bilder
    for (const t of tmdbTypes(r)) { const m = mtime(localMeta.imageFile(r.id, t)); if (m != null && m < start - 60) dropImage(r.id, t); }
  }
  return true;
}

/** Sådant som inte hör till en titel: personer, porträtt, samlingar, kalender, streamingtjänster, valda bilder, förslag */
function purgeOther(t, key) {
  const old = t - PURGE_AFTER, n = { people: 0, collections: 0, other: 0 };
  // Personer som inte kommit med i någon rollista på sex månader, och personer utan titlar
  const gone = all(`SELECT id FROM people WHERE (fetched IS NOT NULL AND fetched < ?)
    OR NOT EXISTS(SELECT 1 FROM item_people ip WHERE ip.person_id=people.id)`, old);
  if (gone.length) tx(() => { for (const p of gone) run('DELETE FROM people WHERE id=?', p.id); });
  for (const p of gone) { fs.rmSync(people.imageFile(p.id), { force: true }); dropVariants(people.imageFile(p.id)); }
  n.people = gone.length;
  // Biografier hämtas när personsidan öppnas (30 dagar): en gammal biografi utan förnyelse rensas
  n.other += Number(run('UPDATE people SET bio=NULL, birthday=NULL, deathday=NULL, birthplace=NULL, bio_fetched=0 WHERE bio_fetched > 0 AND bio_fetched < ?', old).changes || 0);
  // Porträtt hämtas igen när de visas: de som är äldre än förnyelsetiden tas bort (högst en gång om dygnet, mappen kan vara stor)
  if (t - +getSetting('tmdb_upkeep_files', '0') >= 86400) {
    setSetting('tmdb_upkeep_files', String(t));
    let files = [];
    try { files = fs.readdirSync(IMAGES).filter(f => /^p\d+-profile\.jpg$/.test(f)); } catch {}
    for (const f of files) { const p = path.join(IMAGES, f), m = mtime(p); if (m != null && m < t - RENEW_AFTER) { fs.rmSync(p, { force: true }); dropVariants(p); n.other++; } }
    // Valda TMDB-bilder (Redigera) som inte gått att förnya
    for (const r of all(`SELECT * FROM items WHERE img_locked LIKE '%"tmdb:%'`)) {
      for (const [ty, l] of Object.entries(localMeta.imgLocksOf(r))) {
        if (!String(l).startsWith('tmdb:')) continue;
        const m = mtime(localMeta.imageFile(r.id, ty));
        if (m != null && m < old) { try { resetImage(get('SELECT * FROM items WHERE id=?', r.id), ty); n.other++; } catch {} }
      }
    }
  }
  // Samlingar (filmserier): förnyas när en film i samlingen hämtas om (scanner.js saveCollection)
  const cols = all('SELECT id FROM collections WHERE fetched IS NULL OR fetched < ?', old);
  if (cols.length) tx(() => { for (const c of cols) { run('UPDATE items SET collection_id=NULL WHERE collection_id=?', c.id); run('DELETE FROM collections WHERE id=?', c.id); } });
  for (const c of cols) for (const ty of ['poster', 'backdrop']) { const f = path.join(IMAGES, `c${c.id}-${ty}.jpg`); fs.rmSync(f, { force: true }); dropVariants(f); }
  n.collections = cols.length;
  // Kalendern (förnyas dagligen eller månadsvis av calendar.js) och "var kan jag se den?" (förnyas när titeln visas)
  const shows = all('SELECT show_id FROM calendar_shows WHERE COALESCE(ok_at, 0) < ?', old);
  if (shows.length) tx(() => { for (const s of shows) { run('DELETE FROM calendar_episodes WHERE show_id=?', s.show_id); run('DELETE FROM calendar_shows WHERE show_id=?', s.show_id); } });
  n.other += shows.length;
  try { n.other += Number(run('DELETE FROM watch_cache WHERE fetched < ?', old).changes || 0); } catch {} // tabellen skapas av streaming.js
  // Matchningsförslag för titlar som inte hittats förnyas en gång i veckan när det finns en nyckel – utan nyckel i sex månader rensas de
  if (!key && t - +getSetting('tmdb_key_seen', '0') > PURGE_AFTER) n.other += Number(run('UPDATE items SET match_cands=NULL WHERE match_cands IS NOT NULL').changes || 0);
  return n;
}

let running = null;
export const busy = () => !!running;
/**
 * En omgång: förnyar högst max titlar vars TMDB-uppgifter är äldre än RENEW_AFTER och rensar det som är äldre än
 * PURGE_AFTER och inte gick att förnya. Körs högst en gång åt gången. Ger omgångens siffror.
 */
export function maintain({ t = now(), max = PER_RUN, gap = GAP } = {}) {
  if (running) return running;
  running = (async () => {
    const key = hasTmdb();
    const res = { at: t, key, renewed: 0, purged: 0, waiting: 0, people: 0, collections: 0, other: 0 };
    if (key) setSetting('tmdb_key_seen', String(t));
    // Rader med TMDB-uppgifter men utan tid (t.ex. skrivna av en äldre version) räknas som hämtade nu
    run("UPDATE items SET tmdb_fetched=? WHERE tmdb_fetched IS NULL AND tmdb_id IS NOT NULL AND meta_done=1 AND kind IN ('movie','show') AND version_of IS NULL", t);
    const due = all(`SELECT * FROM items WHERE kind IN ('movie','show') AND version_of IS NULL AND tmdb_fetched IS NOT NULL AND tmdb_fetched < ?
      ORDER BY tmdb_fetched LIMIT ?`, t - RENEW_AFTER, Math.max(0, max) * 5 + 50);
    let attempts = 0;
    for (const it of due) {
      const expired = it.tmdb_fetched < t - PURGE_AFTER;
      let ok = false;
      const canTry = key && attempts < max && !backoff.netDown('tmdb') && !(tried.get(it.id) > t - RETRY);
      if (canTry) {
        attempts++;
        await jobs.yieldToPlayback({ pause: true, maxWait: 10 * 60e3 });
        try { ok = await renewItem(it); }
        catch (e) { if (!e.offline) console.warn(`[tmdb] kunde inte förnya ${it.title}: ${e.message}`); }
        if (!ok) tried.set(it.id, t);
        else tried.delete(it.id);
        if (tried.size > 10000) tried.clear();
        await sleep(gap);
      }
      if (ok) res.renewed++;
      else if (expired) { try { purgeItem(it); res.purged++; } catch (e) { console.warn(`[tmdb] kunde inte rensa ${it.title}: ${e.message}`); } }
      else res.waiting++;
    }
    Object.assign(res, purgeOther(t, key));
    const prev = lastRun() || {};
    const total = { renewed: (prev.total?.renewed || 0) + res.renewed, purged: (prev.total?.purged || 0) + res.purged };
    // Senaste omgången där något hände visas kvar (en tom omgång i timmen skulle annars dölja den)
    const last = res.renewed || res.purged || res.people || res.collections || res.other ? res : prev.last || null;
    setSetting(STATS, JSON.stringify({ at: t, key, last, total }));
    if (res.renewed || res.purged) console.log(`[tmdb] förnyade ${res.renewed} och rensade ${res.purged} titlar (TMDB-uppgifter sparas högst sex månader)`);
    return res;
  })().finally(() => { running = null; });
  return running;
}

/** Senaste omgången för Administration: { at, key, last: { at, renewed, purged, … } | null, total: { renewed, purged } } */
export function lastRun() { try { return JSON.parse(getSetting(STATS, '') || 'null'); } catch { return null; } }

/** Bakgrundsjobbet: första omgången tio minuter efter start, sedan varje timme */
export function start() {
  const tick = () => { maintain().catch(e => console.warn('[tmdb]', e.message)); };
  setTimeout(tick, 10 * 60e3).unref();
  setInterval(tick, 3600e3).unref();
}
