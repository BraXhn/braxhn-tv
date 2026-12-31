// Källkedjan för undertexter på nätet: OpenSubtitles.com först, sedan Subdl, sedan Podnapisi. Används av den
// automatiska hämtningen (autosubs.js: skanningen och uppspelningen) och av sökdialogen (/api/items/:id/subsearch).
// En reserv frågas för ett språk när de tidigare källorna saknar träff på språket, är avstängda/saknar nyckel eller är
// pausade (kvoten slut, 429 eller nere – backoff.js, per källa). En exakt filhash-träff finns bara hos OpenSubtitles och
// går alltid först; träffar från reserverna räknas aldrig som exakta och synkas därför alltid mot ljudet.
import * as os from './opensubtitles.js';
import * as subdl from './subdl.js';
import * as pn from './podnapisi.js';
import * as backoff from './backoff.js';

/** Källorna i ordning. name/url visas i sökdialogen och Administration. */
export const SOURCES = [
  { id: 'opensubtitles', name: 'OpenSubtitles.com', url: 'https://www.opensubtitles.com', mod: os, svc: os.SVC, label: 'OpenSubtitles' },
  { id: 'subdl', name: 'Subdl', url: 'https://subdl.com', mod: subdl, svc: subdl.SVC, label: 'Subdl' },
  { id: 'podnapisi', name: 'Podnapisi', url: 'https://www.podnapisi.net', mod: pn, svc: pn.SVC, label: 'Podnapisi' }
];
export const byId = (id) => SOURCES.find(s => s.id === (id || 'opensubtitles')) || null;

const L3 = { sv: ['swe', 'sv'], en: ['eng', 'en'], no: ['nor', 'nob', 'no', 'nb'], da: ['dan', 'da'], fi: ['fin', 'fi'], de: ['ger', 'deu', 'de'], fr: ['fre', 'fra', 'fr'],
  es: ['spa', 'es'], it: ['ita', 'it'], nl: ['dut', 'nld', 'nl'], pl: ['pol', 'pl'], pt: ['por', 'pt'], ja: ['jpn', 'ja'], ko: ['kor', 'ko'], zh: ['chi', 'zho', 'zh'], ar: ['ara', 'ar'] };
export const langMatches = (code, want) => !!code && (L3[want] || [want]).includes(String(code).toLowerCase().split(/[-_]/)[0]);

/** Bästa träffen på språket: exakt filhash först; annars (om tillåtet) en vanlig hel undertext – helst inte för
 *  hörselskadade eller maskinöversatt, sedan flest nedladdningar och bäst betyg. Träffar vars titel inte stämmer
 *  (titleOk: false, Podnapisi söker på titel) tas aldrig automatiskt. null = ingen. */
export function pickBest(res, lang, { exact = false } = {}) {
  const m = (res || []).filter(r => langMatches(r.lang, lang) && !r.forced && r.titleOk !== false);
  const hits = m.filter(r => r.hashMatch);
  const pool = hits.length ? hits : exact ? [] : m;
  const key = (r) => [r.hi ? 1 : 0, r.ai ? 1 : 0, -(r.downloads || 0), -(r.rating || 0)];
  return pool.slice().sort((a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; })[0] || null;
}

/** Källan är påslagen (nyckel finns där det krävs) */
export const isOn = (s) => s.mod.enabled();
/** Hur länge till källan får anropas (ms, 0 = nu) – pausad efter 429/kvot eller räknas som nere */
export function waitOf(s) {
  const w = backoff.waitMs(s.svc, { count: false });
  if (w) return w;
  return backoff.netDown(s.svc) ? backoff.NET_PAUSE_MS : 0;
}
export const enabledSources = () => SOURCES.filter(isOn);
/** Någon påslagen källa går att fråga just nu */
export const anyAvailable = () => SOURCES.some(s => isOn(s) && !waitOf(s));

/** Ett fel som betyder att källan ska pausas (för många anrop, dygnskvoten slut, nyckeln godtas inte) */
export const isQuota = (e) => !!(e?.rateLimited || e?.keyBad || e?.status === 406 || /quota|limit|allowed/i.test(e?.message || ''));
export function pause(s, e) {
  return backoff.limited(s.svc, { retryAfter: e.retryAfter, label: s.label, tag: 'subs', why: e.message });
}
/** Ett anrop till källan misslyckades: pausa vid kvot, räkna nätverksfel. Returnerar pausens längd (ms) eller 0. */
function failed(s, e) {
  if (isQuota(e)) return pause(s, e);
  backoff.netFail(s.svc, e, { label: s.label, tag: 'subs' });
  return 0;
}
function answered(s) { backoff.ok(s.svc, { label: s.label, tag: 'subs' }); backoff.netOk(s.svc, { label: s.label, tag: 'subs' }); }

/** Så många träffar från en källa visar sökdialogen och apparna (resten klipps bort där) */
const PER_SOURCE = 25;
/** Så många träffar betyder att källans enda sida kan vara full, och så få på ett språk att det då kan ha trängts bort */
const PAGE_LIKELY_FULL = 10, FEW = 5;
/**
 * Sök i en källa på flera språk. Källorna svarar med en sida med träffar, sorterad på annat än språk: engelska har oftast
 * så många att svenska inte kommer med alls. Språk med få träffar i ett sådant svar frågas därför en gång till, vart för
 * sig. Går en sådan extrafråga fel behålls träffarna som redan finns (vid kvot pausas källan som vanligt).
 */
async function searchLangs(s, it, langs, opts) {
  const res = await s.mod.search(it, langs, opts);
  answered(s);
  if (langs.length < 2 || res.length < PAGE_LIKELY_FULL) return res;
  const count = (l) => res.filter(r => sameLang(r.lang, l)).length;
  const few = langs.filter(l => count(l) < FEW), seen = new Set(res.map(r => String(r.fileId)));
  for (const l of few) {
    try { for (const r of await s.mod.search(it, [l], opts)) if (!seen.has(String(r.fileId))) { seen.add(String(r.fileId)); res.push(r); } }
    catch (e) { failed(s, e); break; }
  }
  return res;
}
/** Träffens språk är det som söktes (pt-br och zh-tw skiljs från pt och zh) */
const sameLang = (code, want) => want.includes('-') ? String(code || '').toLowerCase() === want : langMatches(code, want);
/** Högst PER_SOURCE träffar från en källa, fördelade så att varje valt språk får plats (i turordning, språkens ordning) */
export function balance(hits, langs, max = PER_SOURCE) {
  if (langs.length < 2) return hits;
  const by = langs.map(() => []);
  for (const h of hits) { const i = langs.findIndex(l => sameLang(h.lang, l)); by[i < 0 ? by.length - 1 : i].push(h); }
  const take = by.map(() => 0);
  for (let left = max, more = true; left > 0 && more;) {
    more = false;
    for (let i = 0; i < by.length && left > 0; i++) if (take[i] < by[i].length) { take[i]++; left--; more = true; }
  }
  return by.flatMap((list, i) => list.slice(0, take[i]));
}

/**
 * Hitta den bästa träffen för varje språk genom kedjan. Varje källa frågas en gång för de språk som ännu saknas.
 * exact = bara exakta träffar (då frågas inga reserver – de kan aldrig ge en exakt träff).
 * Returnerar { found: Map(språk → { hit, source }), skipped: ms till den första pausade källan går att fråga igen
 * (0 = ingen behövd källa var pausad), asked: antal källor som frågades, errors: [{ source, error }] }.
 */
export async function find(it, langs, { exact = false } = {}) {
  const found = new Map(), errors = [];
  let skipped = 0, asked = 0;
  for (const s of SOURCES) {
    const left = langs.filter(l => !found.has(l));
    if (!left.length) break;
    if (exact && s.id !== 'opensubtitles') break;
    if (!isOn(s)) continue;
    const w = waitOf(s);
    if (w) { skipped = skipped ? Math.min(skipped, w) : w; continue; }
    asked++;
    let res;
    try { res = await searchLangs(s, it, left); }
    catch (e) {
      errors.push({ source: s.id, error: e.message });
      const ms = failed(s, e);
      if (ms) skipped = skipped ? Math.min(skipped, ms) : ms;
      continue;
    }
    for (const l of left) {
      const hit = pickBest(res, l, { exact: s.id === 'opensubtitles' ? exact : false });
      if (hit) found.set(l, { hit: s.id === 'opensubtitles' ? hit : { ...hit, hashMatch: false }, source: s.id });
    }
  }
  return { found, skipped, asked, errors };
}

/** Ladda ner en träff från sin källa → { file, remaining } */
export async function download(it, sourceId, fileId, lang) {
  const s = byId(sourceId);
  if (!s) throw Object.assign(new Error('Okänd undertextkälla'), { status: 400 });
  if (!isOn(s)) throw Object.assign(new Error(`${s.name} är avstängd (Administration → Inställningar)`), { status: 400 });
  try { const r = await s.mod.download(it, fileId, lang); answered(s); return r; }
  catch (e) { if (!e.badFile && e.status !== 400 && e.status !== 404) failed(s, e); throw e; }
}

/**
 * Sökdialogen: alla påslagna källor, OpenSubtitles först (exakta träffar överst där), sedan Subdl och Podnapisi.
 * Varje träff får source (id) och sourceName. En pausad källa hoppas över. Kastar bara om ingen källa är påslagen
 * eller alla som frågades misslyckades utan träffar. langs = [] = alla språk; opts.query = fritext-titel (parseSearch).
 */
export async function searchAll(it, langs, opts = {}) {
  const on = enabledSources();
  if (!on.length) throw Object.assign(new Error('Ingen undertextkälla är påslagen – lägg in en OpenSubtitles- eller Subdl-nyckel eller slå på Podnapisi (Administration → Inställningar)'), { status: 400 });
  const results = await Promise.all(on.map(async (s) => {
    const w = waitOf(s);
    if (w) return { s, hits: [], error: `${s.name} har bett om en paus – försöker igen om ${Math.ceil(w / 60e3)} min`, quota: true };
    try { return { s, hits: balance(await searchLangs(s, it, langs, opts), langs) }; }
    catch (e) { failed(s, e); return { s, hits: [], error: e.message, quota: isQuota(e) }; }
  }));
  const out = results.flatMap(({ s, hits }) => hits.map(h => {
    const { pack, titleOk, ...rest } = h;
    return { ...rest, hashMatch: s.id === 'opensubtitles' ? !!h.hashMatch : false, source: s.id, sourceName: s.name };
  }));
  if (!out.length) {
    const errs = results.filter(r => r.error);
    if (errs.length === results.length) throw Object.assign(new Error(errs[0].error), { status: 502, rateLimited: errs.some(r => r.quota) });
  }
  return out;
}

/** Högst så många språk i en sökning (sökdialogen; lang=all = alla språk) */
export const MAX_LANGS = 8;
/**
 * Sökdialogens parametrar (GET /api/items/:id/subsearch): lang = kommaseparerade språkkoder (högst MAX_LANGS, standard
 * sv,en) eller "all" (alla språk → langs = []), q = fritext-titel som ersätter titeln/tmdb-sökningen (säsong och avsnitt
 * behålls för avsnitt). Utan de nya parametrarna som förut. → { langs, query } (query null = titelns vanliga sökning)
 */
export function parseSearch(params) {
  const raw = String(params.get('lang') ?? '').trim().toLowerCase();
  const query = String(params.get('q') ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
  if (raw === 'all') return { langs: [], query };
  const langs = [...new Set((raw || 'sv,en').split(',').map(x => x.trim()).filter(x => /^[a-z]{2}(-[a-z]{2})?$/.test(x)))].slice(0, MAX_LANGS);
  return { langs: langs.length ? langs : ['sv'], query };
}
