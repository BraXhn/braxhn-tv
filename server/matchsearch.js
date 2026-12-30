// Förlåtande titelsökning i dialogen "Matcha" / "Fel titel?" (GET /api/items/:id/match). TMDB hittar inget när titeln
// är särskriven ("Lejon Kungen"), har fel skiljetecken eller skrivs utan å/ä/ö. Vi söker därför först som skrivet (svenska,
// sedan engelska) och, om det inte räcker, med varianter av sökordet: ihopskrivet, isärskrivet, utan skiljetecken och
// artikel, utan år och med andra stavningar. Träffarna slås ihop utan dubbletter: exakt titel (och år) först, sedan
// popularitet. Högst MAX_CALLS anrop per sökning, och svaren sparas en stund (samma sökning igen kostar inget).
import { tokens, similarity, GOOD } from './match.js';

export const MAX_CALLS = 8;      // TMDB-anrop per sökning som mest
export const ENOUGH = 12;        // så många bra träffar räcker
const TTL = 15 * 60 * 1000, CACHE_MAX = 400;

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const SMALL = new Set(['the', 'a', 'an', 'and', 'of', 'och', 'i', 'på', 'en', 'ett', 'den', 'det', 'av', 'to', 'in', 'on', 'om', 'med']);
const ARTICLE = /^(?:the|a|an|den|det|en|ett)\s+/i;
const YEAR_IN = /[\s([]*((?:19|20)\d\d)[)\]]?\s*$/;

/** Sökordet utan årtal i slutet ("Lejonkungen (1994)" → "Lejonkungen", 1994) */
export function splitYear(q) {
  const s = clean(q), m = s.match(YEAR_IN);
  if (!m || m.index === 0) return { q: s, year: null };
  return { q: clean(s.slice(0, m.index)), year: +m[1] };
}

/** Andra stavningar: å/ä/ö som a/o (och tvärtom ae/oe/aa) och amerikansk engelska ("colour" → "color",
 *  "theatre" → "theater") */
function spellings(s) {
  const out = [];
  const fold = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  if (fold !== s) out.push(fold);
  const sv = s.replace(/ae/gi, (m) => m[0] === 'A' ? 'Ä' : 'ä').replace(/oe/gi, (m) => m[0] === 'O' ? 'Ö' : 'ö').replace(/aa/gi, (m) => m[0] === 'A' ? 'Å' : 'å');
  if (sv !== s) out.push(sv);
  const sv2 = s.replace(/ö/g, 'oe').replace(/Ö/g, 'Oe').replace(/ä/g, 'ae').replace(/Ä/g, 'Ae').replace(/å/g, 'aa').replace(/Å/g, 'Aa');
  if (sv2 !== s && sv2 !== fold) out.push(sv2);
  const en = s.replace(/(\p{L}{2,})our\b/giu, '$1or').replace(/(\p{L}{3,})tre\b/giu, '$1ter');
  if (en !== s) out.push(en);
  return out;
}

/**
 * Sökvarianter av det inskrivna, bästa först (utan det inskrivna självt). "Lejon Kungen" → "Lejonkungen",
 * "Spider-Man" → "Spider Man", "DieHard" → "Die Hard", "The Lion King!" → "Lion King", "Lejonkungen 1994" → "Lejonkungen".
 */
export function searchVariants(input) {
  const { q } = splitYear(input);
  const out = [];
  const add = (s) => { s = clean(s).replace(/^[\s\-–—:,.!?]+|[\s\-–—:,.!?]+$/g, '');
    if (s.length >= 2 && /[\p{L}\p{N}]/u.test(s) && s.toLowerCase() !== clean(input).toLowerCase() && !out.some(x => x.toLowerCase() === s.toLowerCase())) out.push(s); };
  const bare = clean(q.replace(/&/g, ' och ').replace(/[^\p{L}\p{N}\s'’-]+/gu, ' ').replace(/['’]/g, ''));
  add(q);                                    // utan år
  // Ihopskrivet: hela titeln ("Lejon Kungen" → "Lejonkungen", högst fyra ord) och, för tre eller fler ord, två
  // intilliggande ord åt gången – inte småord ("of", "i", "the"), som aldrig skrivs ihop
  const w = bare.replace(/-/g, ' ').split(' ').filter(Boolean);
  const join = (a, b) => a + b.toLowerCase();
  const joinable = (x) => /^\p{L}{2,}$/u.test(x) && !SMALL.has(x.toLowerCase());
  if (w.length >= 2 && w.length <= 4 && w.every(joinable)) add(w.reduce(join));
  // Utan skiljetecken och inledande artikel
  add(bare);
  add(bare.replace(ARTICLE, ''));
  // Isärskrivet: bindestreck, punkter och understreck, "DieHard" och "Rocky2"
  add(q.replace(/[-_.]+/g, ' '));
  add(q.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2').replace(/(\d)(\p{L})/gu, '$1 $2'));
  if (w.length >= 3) for (let i = 0; i + 1 < w.length && i < 4; i++) if (joinable(w[i]) && joinable(w[i + 1]))
    add([...w.slice(0, i), join(w[i], w[i + 1]), ...w.slice(i + 2)].join(' '));
  for (const v of spellings(q)) add(v);
  return out.slice(0, 10);
}

// Titeln som en följd av bokstäver och siffror: särskrivning, accenter och skiljetecken spelar ingen roll
const flat = (s) => tokens(s).join('');
const yearOf = (r) => parseInt(r.release_date || r.first_air_date) || null;
const namesOf = (r) => [r.title || r.name, r.original_title || r.original_name].filter(Boolean);

/** Hur väl en träff stämmer med det inskrivna: 2 = exakt titel, 1 = lik titel, 0 = annars; plus om året stämmer */
export function rankOf(r, q, year) {
  const f = flat(q);
  const exact = !!f && namesOf(r).some(n => flat(n) === f);
  const sim = Math.max(0, ...namesOf(r).map(n => similarity(q, n)));
  return { tier: exact ? 2 : sim >= GOOD ? 1 : 0, yearOk: !!year && yearOf(r) === year, sim };
}

/** Slå ihop träfflistor (TMDB:s rådata) utan dubbletter och sortera: exakt titel och år först, sedan exakt titel,
 *  liknande titel, popularitet. Den första förekomsten behålls (svenska sökningen går först). */
export function mergeHits(lists, q, year) {
  const seen = new Map();
  for (const list of lists) for (const r of list || []) if (r && r.id > 0 && (r.title || r.name) && !seen.has(r.id)) seen.set(r.id, r);
  // Exakt titel med rätt år (5), exakt titel (4), lik titel med rätt år (3), lik titel (2), rätt år (1), övriga (0)
  const order = (k) => k.tier * 2 + (k.yearOk ? 1 : 0);
  return [...seen.values()].map(r => ({ r, o: order(rankOf(r, q, year)) }))
    .sort((a, b) => b.o - a.o || (b.r.popularity || 0) - (a.r.popularity || 0))
    .map(x => x.r);
}

// Räcker träffarna? En exakt titel (med rätt år när ett år angetts) eller många bra träffar
function enough(hits, q, year) {
  const ks = hits.map(r => rankOf(r, q, year));
  return ks.some(k => k.tier === 2 && (!year || k.yearOk)) || ks.filter(k => k.tier >= 1).length >= ENOUGH;
}

/**
 * Sökfunktion med cache. raw(kind, query, year, lang) ska ge TMDB:s resultatlista (lang 'sv' = serverns språk, 'en' = en-US).
 * Returnerar search(kind, q, year) → { results: TMDB:s rådata sorterad, calls: antal anrop som gjordes }.
 */
export function createMatchSearch(raw, { now = () => Date.now() } = {}) {
  const cache = new Map();
  const cached = async (kind, q, year, lang) => {
    const k = `${kind}|${lang}|${year || ''}|${q.toLowerCase()}`;
    const hit = cache.get(k);
    if (hit && now() - hit.at < TTL) return { list: hit.list, fresh: false };
    const list = await raw(kind, q, year, lang);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(k, { at: now(), list: list || [] });
    return { list: list || [], fresh: true };
  };
  return async function search(kind, input, year = null) {
    const own = splitYear(input);
    const q = own.q || clean(input);
    year = year || own.year || null;
    const steps = [[q, year, 'sv'], [q, year, 'en']];
    if (year) steps.push([q, null, 'sv']);
    for (const v of searchVariants(q)) steps.push([v, null, 'sv']);
    const lists = [];
    let calls = 0;
    for (const [s, y, lang] of steps) {
      if (calls >= MAX_CALLS) break;
      let got;
      // Första anropet får ge felet (TMDB nere, fel nyckel); senare fel ger det som redan hittats
      try { got = await cached(kind, s, y, lang); }
      catch (e) { if (!lists.length) throw e; break; }
      if (got.fresh) calls++;
      lists.push(got.list);
      if (enough(mergeHits(lists, q, year), q, year)) break;
    }
    return { results: mergeHits(lists, q, year), calls };
  };
}
