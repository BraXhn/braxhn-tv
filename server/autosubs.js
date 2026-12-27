// Automatiska undertexter från nätet (källkedjan i subsources.js: OpenSubtitles.com, sedan Subdl och Podnapisi som
// reserv): saknade undertexter hämtas när biblioteket skannas (scanner.js
// autoSubtitles) och när någon börjar titta och profilens förval vill visa en undertext som titeln saknar
// (routes/playback.js, request()). En exakt träff (filhash) väljs först. Finns ingen tas en vanlig träff (rätt språk,
// helst inte för hörselskadade eller maskinöversatt, flest nedladdningar, bäst betyg) och den synkas mot ljudet
// (subsync.js). Blir synken osäker eller misslyckas behålls undertexten men märks (sub_fetched.sync = 'unsure'/'error'),
// så att spelaren kan visa att den kanske inte stämmer.
// CPU: synkarna från skanningen ligger i en egen kö – en i taget, bara när ingen tittar (jobs.yieldToPlayback) och
// efter synkar som någon väntar på. Synken för en uppspelning går direkt till subsync.js (en i taget där också).
// Kvoterna: varje titel och språk försöks högst en gång per dygn vid uppspelning – för hela kedjan, inte per källa –
// skanningen har sin egen gräns per körning (sub_auto_max), och en källa som svarat 429 eller "kvoten slut" anropas inte
// under pausen (backoff.js, per källa). Träffar från reserverna är aldrig exakta och synkas alltid.
import path from 'node:path';
import { get, all, run, now, getSetting, delSetting, setSetting } from './db.js';
import * as os from './opensubtitles.js';
import * as subdl from './subdl.js';
import * as chain from './subsources.js';
import * as subsync from './subsync.js';
import * as jobs from './jobs.js';

/** Kopplas i app.js (stream.js m.fl. – skannern ska inte behöva dem): undertexterna för en titel, glöm cachade
 *  listor efter en ny fil, undertexten som WebVTT och titelns standardljudspår */
export const hooks = { subtitlesOf: null, forget: null, vtt: null, defAudio: null };

// ---- migrering (en gång) ----
// Förut var automatisk hämtning av som standard och bara exakta träffar tilläts – och inställningssidan sparade alltid
// rutornas läge. Ett sparat sub_auto = '0' eller sub_auto_hash = '1' från före den här versionen betyder därför bara
// "standardvärdet när någon sparade sidan", inte ett eget val. De tas bort en gång, så att de nya standardvärdena gäller:
// på när en OpenSubtitles-nyckel finns, och vanliga träffar får användas (de synkas). Sidan visar nu det verkliga läget,
// så en administratör som därefter stänger av (sparar '0') får det avstängt för gott – "aldrig satt" (ingen rad) och
// "satt till 0" skiljs åt från och med nu.
if (getSetting('sub_auto_v2', '') !== '1') {
  if (getSetting('sub_auto', '') === '0') delSetting('sub_auto');
  if (getSetting('sub_auto_hash', '') === '1') delSetting('sub_auto_hash');
  setSetting('sub_auto_v2', '1');
}

/** Påslaget: en källa med nyckel (OpenSubtitles eller Subdl) finns och administratören har inte stängt av (ingen rad =
 *  på). Podnapisi behöver ingen nyckel men räknas inte här: en server utan nycklar ska inte börja skicka titlar till en
 *  ny tjänst vid varje skanning bara för att den uppdaterats. Med en nyckel används Podnapisi som sista reserv. */
export const enabled = () => (os.enabled() || subdl.enabled()) && getSetting('sub_auto', '1') !== '0';
/** Bara exakta träffar (filhash) – av som standard: vanliga träffar synkas mot ljudet */
export const exactOnly = () => getSetting('sub_auto_hash', '0') === '1';
/** Språken som skanningen hämtar (högst 4) */
export const scanLangs = () => getSetting('sub_auto_langs', getSetting('sub_langs', 'sv,en')).split(',').map(s => s.trim().toLowerCase()).filter(Boolean).slice(0, 4);

export { langMatches, pickBest } from './subsources.js';
const { langMatches } = chain;

/** Sammanställning för Administration (sedan servern startade: downloaded, last, error; totalt ur sub_fetched).
 *  bySource = hämtade per källa (rader från före källkedjan saknar källa och kom från OpenSubtitles). */
export const stats = { downloaded: 0, last: null, error: null };
export function counts() {
  const r = get(`SELECT COUNT(*) n, COALESCE(SUM(exact),0) exact, COALESCE(SUM(sync='done'),0) synced, COALESCE(SUM(sync='unsure'),0) unsure,
    COALESCE(SUM(sync='error'),0) failed, COALESCE(SUM(sync IN ('queued','running')),0) waiting FROM sub_fetched`) || {};
  const bySource = Object.fromEntries(chain.SOURCES.map(s => [s.id, 0]));
  for (const x of all("SELECT COALESCE(source,'opensubtitles') s, COUNT(*) n FROM sub_fetched GROUP BY 1")) if (x.s in bySource) bySource[x.s] = x.n;
  return { total: r.n || 0, exact: r.exact || 0, synced: r.synced || 0, unsure: r.unsure || 0, failed: r.failed || 0, waiting: r.waiting || 0, bySource };
}

/** Ett fel som betyder att källan ska pausas (för många anrop, dygnskvoten slut) */
export const isQuota = chain.isQuota;
/** Pausa källan (standard OpenSubtitles) – returnerar pausens längd i ms */
export const pause = (e, source = 'opensubtitles') => chain.pause(chain.byId(source), e);

/** Ladda ner träffen från källan och registrera den; en vanlig träff köas för synk. Bara OpenSubtitles kan ge en exakt
 *  träff (filhash) – reservernas träffar synkas alltid. Returnerar { file, exact, source }. */
export async function fetchHit(it, hit, lang, via = 'scan', source = hit.source || 'opensubtitles') {
  const r = await chain.download(it, source, hit.fileId, lang);
  hooks.forget?.(it);
  const exact = source === 'opensubtitles' && !!hit.hashMatch;
  run(`INSERT INTO sub_fetched(item_id, file, lang, exact, via, sync, note, at, source) VALUES(?,?,?,?,?,?,NULL,?,?)
    ON CONFLICT(item_id, file) DO UPDATE SET lang=excluded.lang, exact=excluded.exact, via=excluded.via, sync=excluded.sync, note=NULL, at=excluded.at, source=excluded.source`,
  it.id, r.file, lang, exact ? 1 : 0, via, exact ? null : 'queued', now(), source);
  stats.downloaded++; stats.last = now();
  const from = source === 'opensubtitles' ? '' : ` från ${chain.byId(source)?.name || source}`;
  console.log(`[subs] ${it.title}: ${lang}${from}${exact ? ' (exakt)' : ' (synkas mot ljudet)'}`);
  if (!exact) queueSync(it.id, r.file, { now: via === 'play' });
  return { file: r.file, exact };
}

// ---------- synk ----------
const bgQueue = []; // [{ id, file }] från skanningen
let pumping = false;
const subOf = (it, file) => hooks.subtitlesOf?.(it).find(s => s.source === 'downloaded' && path.basename(s.file) === file) || null;
const setSync = (id, file, sync, note = null) => run('UPDATE sub_fetched SET sync=?, note=? WHERE item_id=? AND file=?', sync, note, id, file);

/** Synka en hämtad undertext mot ljudet. now = någon tittar och väntar (går direkt till subsync.js), annars
 *  skanningens kö: en i taget och bara när ingen tittar. */
export function queueSync(id, file, { now: direct = false } = {}) {
  if (direct) return startSync(id, file, true);
  if (bgQueue.some(x => x.id === id && x.file === file)) return;
  if (bgQueue.length >= 500) return; // ligger kvar som 'queued' och tas upp vid nästa start (resume)
  bgQueue.push({ id, file });
  pump();
}
function startSync(id, file, keepSpeech = false) {
  return new Promise((resolve) => {
    const it = get('SELECT * FROM items WHERE id=?', id);
    if (!it?.path || !hooks.vtt || !hooks.subtitlesOf) return resolve(null);
    const sub = subOf(it, file);
    if (!sub) { forget(id, file); return resolve(null); } // filen är borttagen
    setSync(id, file, 'running');
    subsync.start(it, sub, { audio: hooks.defAudio?.(it) ?? null, getVtt: () => hooks.vtt(it, sub), keepSpeech, onDone: (j) => {
      if (j.state === 'done') setSync(id, file, 'done');
      else if (j.state === 'unsure') setSync(id, file, 'unsure', 'Hittade ingen säker förskjutning');
      else setSync(id, file, 'error', String(j.error || 'Synkningen misslyckades').slice(0, 200));
      resolve(j.state);
    } });
  });
}
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (bgQueue.length) {
      // Bakgrundsjobb: väntar medan någon tittar (synken läser hela ljudspåret)
      await jobs.yieldToPlayback({ pause: true });
      const x = bgQueue.shift();
      if (x) await startSync(x.id, x.file);
    }
  } finally { pumping = false; }
}
/** Efter en omstart: synkar som aldrig blev klara köas igen */
export function resume() {
  for (const r of all("SELECT item_id, file FROM sub_fetched WHERE sync IN ('queued','running') ORDER BY at LIMIT 200")) queueSync(r.item_id, r.file);
}
/** Undertexten är borttagen */
export const forget = (id, file) => run('DELETE FROM sub_fetched WHERE item_id=? AND file=?', id, path.basename(file));
/** Hämtningens läge för en nedladdad undertext ({ exact, sync }) eller null om den inte hämtades automatiskt */
export function fetchedOf(id, file) {
  const r = get('SELECT exact, sync FROM sub_fetched WHERE item_id=? AND file=?', id, path.basename(file || ''));
  return r ? { exact: !!r.exact, sync: r.sync || null } : null;
}

// ---------- vid uppspelning ----------
const tried = new Map(); // `${id}:${lang}` → tid (ms) – högst ett försök per titel och språk och dygn
const inflight = new Map(); // `${id}:${lang}` → Promise
const DAY = 24 * 3600e3;
let queue = Promise.resolve(); // en hämtning åt gången (källorna tillåter några anrop per sekund)

/** Hämtas en undertext för titeln just nu? → språken */
export const fetching = (id) => [...inflight.keys()].filter(k => k.startsWith(id + ':')).map(k => k.slice(String(id).length + 1));

/**
 * Profilens förval vill visa en hel undertext på lang men titeln har ingen: sök, hämta och synka i bakgrunden.
 * Returnerar true om en hämtning pågår (nu startad eller redan igång). Nedladdningen är serverns egen – filen hamnar
 * bland titelns undertexter för alla som får se titeln, och inget om profilen sparas.
 */
export function request(it, lang) {
  if (!it?.id || !it.path || !/^[a-z]{2}(-[a-z]{2})?$/.test(lang || '') || !enabled()) return false;
  const k = `${it.id}:${lang}`;
  if (inflight.has(k)) return true;
  const t = tried.get(k);
  if (t && Date.now() - t < DAY) return false;
  if (!chain.anyAvailable()) return false;
  tried.set(k, Date.now());
  if (tried.size > 5000) for (const [x, at] of tried) if (Date.now() - at > DAY) tried.delete(x);
  const p = queue = queue.then(() => fetchForPlay(it, lang)).catch(() => {}).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return true;
}
async function fetchForPlay(it, lang) {
  if (!chain.anyAvailable()) return;
  // Kan ha kommit till sedan (skanningen, någon annan uppspelning)
  if (hooks.subtitlesOf?.(it).some(s => !s.forced && !s.bitmap && langMatches(s.lang, lang))) return;
  const r = await chain.find(it, [lang], { exact: exactOnly() });
  if (r.errors.length) stats.error = r.errors[r.errors.length - 1].error;
  const f = r.found.get(lang);
  if (!f) { console.log(`[subs] ${it.title}: ingen undertext på ${lang} hittades${r.errors.length ? ' (' + r.errors.map(x => x.error).join('; ') + ')' : ''}`); return; }
  try { await fetchHit(it, f.hit, lang, 'play', f.source); }
  catch (e) { stats.error = e.message; console.warn('[subs]', it.title, '–', e.message); }
}
/** Tester: glöm försöken */
export function _reset() { tried.clear(); }
