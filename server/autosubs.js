// Automatiska undertexter från OpenSubtitles.com: saknade undertexter hämtas när biblioteket skannas (scanner.js
// autoSubtitles) och när någon börjar titta och profilens förval vill visa en undertext som titeln saknar
// (routes/playback.js, request()). En exakt träff (filhash) väljs först. Finns ingen tas en vanlig träff (rätt språk,
// helst inte för hörselskadade eller maskinöversatt, flest nedladdningar, bäst betyg) och den synkas mot ljudet
// (subsync.js). Blir synken osäker eller misslyckas behålls undertexten men märks (sub_fetched.sync = 'unsure'/'error'),
// så att spelaren kan visa att den kanske inte stämmer.
// CPU: synkarna från skanningen ligger i en egen kö – en i taget, bara när ingen tittar (jobs.yieldToPlayback) och
// efter synkar som någon väntar på. Synken för en uppspelning går direkt till subsync.js (en i taget där också).
// Kvoten hos OpenSubtitles: varje titel och språk försöks högst en gång per dygn vid uppspelning, skanningen har sin
// egen gräns per körning (sub_auto_max), och en tjänst som svarat 429 eller "kvoten slut" anropas inte under pausen (backoff.js).
import path from 'node:path';
import { get, all, run, now, getSetting, delSetting, setSetting } from './db.js';
import * as os from './opensubtitles.js';
import * as backoff from './backoff.js';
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

/** Påslaget: nyckel finns och administratören har inte stängt av (ingen rad = på) */
export const enabled = () => os.enabled() && getSetting('sub_auto', '1') !== '0';
/** Bara exakta träffar (filhash) – av som standard: vanliga träffar synkas mot ljudet */
export const exactOnly = () => getSetting('sub_auto_hash', '0') === '1';
/** Språken som skanningen hämtar (högst 4) */
export const scanLangs = () => getSetting('sub_auto_langs', getSetting('sub_langs', 'sv,en')).split(',').map(s => s.trim().toLowerCase()).filter(Boolean).slice(0, 4);

const L3 = { sv: ['swe', 'sv'], en: ['eng', 'en'], no: ['nor', 'nob', 'no', 'nb'], da: ['dan', 'da'], fi: ['fin', 'fi'], de: ['ger', 'deu', 'de'], fr: ['fre', 'fra', 'fr'],
  es: ['spa', 'es'], it: ['ita', 'it'], nl: ['dut', 'nld', 'nl'], pl: ['pol', 'pl'], pt: ['por', 'pt'], ja: ['jpn', 'ja'], ko: ['kor', 'ko'], zh: ['chi', 'zho', 'zh'], ar: ['ara', 'ar'] };
export const langMatches = (code, want) => !!code && (L3[want] || [want]).includes(String(code).toLowerCase().split(/[-_]/)[0]);

/** Bästa träffen på språket ur os.search(): exakt filhash först; annars (om tillåtet) en vanlig hel undertext –
 *  helst inte för hörselskadade eller maskinöversatt, sedan flest nedladdningar och bäst betyg. null = ingen. */
export function pickBest(res, lang, { exact = false } = {}) {
  const m = (res || []).filter(r => langMatches(r.lang, lang) && !r.forced);
  const hits = m.filter(r => r.hashMatch);
  const pool = hits.length ? hits : exact ? [] : m;
  const key = (r) => [r.hi ? 1 : 0, r.ai ? 1 : 0, -(r.downloads || 0), -(r.rating || 0)];
  return pool.slice().sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; })[0] || null;
}

/** Sammanställning för Administration (sedan servern startade: downloaded, last, error; totalt ur sub_fetched) */
export const stats = { downloaded: 0, last: null, error: null };
export function counts() {
  const r = get(`SELECT COUNT(*) n, COALESCE(SUM(exact),0) exact, COALESCE(SUM(sync='done'),0) synced, COALESCE(SUM(sync='unsure'),0) unsure,
    COALESCE(SUM(sync='error'),0) failed, COALESCE(SUM(sync IN ('queued','running')),0) waiting FROM sub_fetched`) || {};
  return { total: r.n || 0, exact: r.exact || 0, synced: r.synced || 0, unsure: r.unsure || 0, failed: r.failed || 0, waiting: r.waiting || 0 };
}

/** Ett fel som betyder att tjänsten ska pausas (för många anrop, dygnskvoten slut) */
export const isQuota = (e) => !!(e?.rateLimited || e?.status === 406 || /quota|limit|allowed/i.test(e?.message || ''));
export function pause(e) {
  return backoff.limited(os.SVC, { retryAfter: e.retryAfter, label: 'OpenSubtitles', tag: 'subs', why: e.message });
}

/** Ladda ner träffen och registrera den; en vanlig träff köas för synk. Returnerar { file, exact }. */
export async function fetchHit(it, hit, lang, via = 'scan') {
  const r = await os.download(it, hit.fileId, lang);
  hooks.forget?.(it);
  const exact = !!hit.hashMatch;
  run(`INSERT INTO sub_fetched(item_id, file, lang, exact, via, sync, note, at) VALUES(?,?,?,?,?,?,NULL,?)
    ON CONFLICT(item_id, file) DO UPDATE SET lang=excluded.lang, exact=excluded.exact, via=excluded.via, sync=excluded.sync, note=NULL, at=excluded.at`,
  it.id, r.file, lang, exact ? 1 : 0, via, exact ? null : 'queued', now());
  stats.downloaded++; stats.last = now();
  console.log(`[subs] ${it.title}: ${lang}${exact ? ' (exakt)' : ' (synkas mot ljudet)'}`);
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
let chain = Promise.resolve(); // en hämtning åt gången (OpenSubtitles tillåter några anrop per sekund)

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
  if (backoff.waitMs(os.SVC, { count: false }) || backoff.netDown(os.SVC)) return false;
  tried.set(k, Date.now());
  if (tried.size > 5000) for (const [x, at] of tried) if (Date.now() - at > DAY) tried.delete(x);
  const p = chain = chain.then(() => fetchForPlay(it, lang)).catch(() => {}).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return true;
}
async function fetchForPlay(it, lang) {
  if (backoff.waitMs(os.SVC, { count: false })) return;
  // Kan ha kommit till sedan (skanningen, någon annan uppspelning)
  if (hooks.subtitlesOf?.(it).some(s => !s.forced && !s.bitmap && langMatches(s.lang, lang))) return;
  try {
    const res = await os.search(it, [lang]);
    backoff.ok(os.SVC, { label: 'OpenSubtitles', tag: 'subs' });
    const hit = pickBest(res, lang, { exact: exactOnly() });
    if (!hit) { console.log(`[subs] ${it.title}: ingen undertext på ${lang} hittades`); return; }
    await fetchHit(it, hit, lang, 'play');
  } catch (e) {
    stats.error = e.message;
    if (isQuota(e)) pause(e); else { backoff.netFail(os.SVC, e, { label: 'OpenSubtitles', tag: 'subs' }); console.warn('[subs]', it.title, '–', e.message); }
  }
}
/** Tester: glöm försöken */
export function _reset() { tried.clear(); }
