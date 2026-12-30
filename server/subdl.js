// Undertexter från Subdl (subdl.com) – reservkälla efter OpenSubtitles (subsources.js). Kräver en gratis API-nyckel
// från kontot på subdl.com. Sökning: GET api.subdl.com/api/v1/subtitles?api_key=…&tmdb_id|film_name&type&
// season_number&episode_number&languages=SV,EN → { status, subtitles: [{ release_name, name, lang, language, url,
// season, episode, full_season, episode_from, episode_end, hi, ai_translated }] }. Nedladdning: dl.subdl.com<url> som
// zip. Nyckeln skickas i adressen till api.subdl.com (så kräver API:t) och som x-api-key till dl.subdl.com – aldrig
// till någon annan värd (omdirigeringar följs för hand), aldrig till webbläsaren (fileId = bara sökvägen) och aldrig
// i loggen (redact). Kvoten är per dygn och nyckel: 429 daily_limit pausar källan (backoff.js, sparas i settings).
import { get, getSetting } from './db.js';
import * as backoff from './backoff.js';
import { unzipSubtitle, decodeSubText, saveSub, readLimited, baseUrl, pace, testOffline, MAX_ZIP } from './subfile.js';

export const SVC = 'subdl';
export const LABEL = 'Subdl';
const UA = 'BraXhn TV';
const GAP = 1000; // högst ett anrop per sekund
const SHORT_WAIT = 5000;

function key() { return getSetting('subdl_key') || process.env.SUBDL_API_KEY || ''; }
/** Nyckel finns och administratören har inte stängt av källan (ingen rad = på) */
export const hasKey = () => !!key();
export const enabled = () => !!key() && getSetting('subdl_on', '1') !== '0' && !testOffline('SUBDL_API_URL');
const api = () => baseUrl('SUBDL_API_URL', 'https://api.subdl.com/api/v1');
const dl = () => baseUrl('SUBDL_DL_URL', 'https://dl.subdl.com');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/** Ta bort nyckeln ur en text (felmeddelanden kan innehålla adressen) */
export const redact = (s) => { const k = key(); let t = String(s ?? ''); if (k) t = t.split(k).join('***'); return t.replace(/(api_key=)[^&\s]+/gi, '$1***'); };
const err = (msg, extra = {}) => Object.assign(new Error(redact(msg)), extra);

// Subdl:s språkkoder är versaler (SV, EN, NO …); BR_PT för brasiliansk portugisiska
const toSubdl = (l) => l === 'pt-br' ? 'BR_PT' : l.split('-')[0].toUpperCase();
const fromSubdl = (c) => c === 'BR_PT' ? 'pt-br' : String(c || '').toLowerCase().split('_')[0];

async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    await pace(SVC, GAP);
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch { j = {}; }
    const code = String(j.error || '').toLowerCase();
    if (r.status === 429) {
      const ra = backoff.retryAfterMs(r.headers.get('retry-after'));
      if (code !== 'daily_limit' && attempt < 2 && (ra ?? 1000) <= SHORT_WAIT) { await sleep(Math.max(250, ra ?? 1000)); continue; }
      throw err(j.message || (code === 'daily_limit' ? 'Subdl: dygnskvoten är slut' : 'Subdl: för många anrop (429)'), { rateLimited: true, retryAfter: ra, status: 429 });
    }
    if (r.status === 401 || r.status === 403) throw err('Subdl godtog inte API-nyckeln – kontrollera den under Administration → Inställningar', { status: 403, keyBad: true });
    if (!r.ok) throw err(`Subdl svarade ${r.status}`, { status: r.status });
    return j;
  }
}

/** Avsnittet finns i posten (eget avsnitt, ett intervall eller hela säsongen) */
function coversEpisode(s, it) {
  if (s.season != null && +s.season && +s.season !== +it.season) return false;
  if (s.full_season) return true;
  const a = +s.episode_from || 0, b = +s.episode_end || 0;
  if (a && b && a !== b) return a <= +it.episode && +it.episode <= b;
  return !+s.episode || +s.episode === +it.episode;
}

/** langs = [] betyder alla språk; query (fritext från sökdialogen) ersätter tmdb-id/titeln, säsong/avsnitt behålls */
export async function search(it, langs, { query } = {}) {
  if (!key()) throw err('Ingen Subdl-nyckel angiven (Administration → Inställningar)', { status: 400 });
  const q = new URLSearchParams({ api_key: key(), subs_per_page: '30', releases: '1', comment: '1' });
  if (langs.length) q.set('languages', [...new Set(langs.map(toSubdl))].join(','));
  if (it.kind === 'episode') {
    const show = get('SELECT title, tmdb_id FROM items WHERE id=?', it.parent_id);
    q.set('type', 'tv');
    if (query) q.set('film_name', clean(query)); else if (show?.tmdb_id) q.set('tmdb_id', show.tmdb_id); else q.set('film_name', clean(show?.title || it.title));
    q.set('season_number', it.season); q.set('episode_number', it.episode);
  } else {
    q.set('type', 'movie');
    if (query) q.set('film_name', clean(query));
    else if (it.tmdb_id) q.set('tmdb_id', it.tmdb_id); else { q.set('film_name', clean(it.title)); if (it.year) q.set('year', it.year); }
  }
  const j = await getJson(`${api()}/subtitles?${q}`);
  // "Kan inte hitta" är ett vanligt svar utan träffar, inte ett fel
  if (j.status === false) { if (/can'?t find|not found|no subtitle/i.test(String(j.error || ''))) return []; throw err('Subdl: ' + String(j.error || 'okänt fel').slice(0, 120)); }
  return (j.subtitles || []).filter(s => typeof s.url === 'string' && /^\/subtitle\/[\w.-]+\.zip$/i.test(s.url.split('?')[0]))
    .filter(s => it.kind !== 'episode' || coversEpisode(s, it))
    .map(s => ({
      // Bara sökvägen: adressen i svaret kan bära nyckeln (api_key=) och fileId skickas till webbläsaren
      fileId: s.url.split('?')[0], name: String(s.release_name || s.name || ''), lang: fromSubdl(s.language || s.lang),
      downloads: +s.download_count || 0, hi: !!s.hi, hashMatch: false, fps: null, rating: 0,
      ai: !!s.ai_translated, forced: /forced|foreign parts?/i.test(`${s.release_name || ''} ${s.comment || ''}`),
      pack: !!s.full_season || !!(+s.episode_from && +s.episode_end && +s.episode_from !== +s.episode_end),
      titleOk: true, source: SVC
    }));
}
// Tecken som API:t vägrar i film_name blir mellanslag (Grey's Anatomy → "Grey s Anatomy")
const clean = (t) => String(t || '').replace(/[<>{}[\]'"`´’;\\/]/g, ' ').replace(/\s+/g, ' ').trim();

/** Värden som får nyckeln vid nedladdningen: Subdl själv över https (eller den låtsade tjänsten i testerna) */
function keyHost(u) {
  try {
    const x = new URL(u), t = new URL(dl());
    if (x.origin === t.origin) return true;
    return x.protocol === 'https:' && (x.hostname === 'subdl.com' || x.hostname.endsWith('.subdl.com'));
  } catch { return false; }
}

export async function download(it, fileId, lang) {
  if (!key()) throw err('Ingen Subdl-nyckel angiven', { status: 400 });
  if (!/^\/subtitle\/[\w.-]+\.zip$/i.test(String(fileId || ''))) throw err('Ogiltig undertext', { status: 400 });
  let url = dl() + fileId, r;
  for (let hop = 0; ; hop++) {
    await pace(SVC, GAP);
    r = await fetch(url, { headers: { 'User-Agent': UA, ...(keyHost(url) ? { 'x-api-key': key() } : {}) }, redirect: 'manual', signal: AbortSignal.timeout(30000) });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc && hop < 3) {
      const next = new URL(loc, url).href;
      if (!/^https:/i.test(next) && new URL(next).origin !== new URL(dl()).origin) throw err('Subdl: ogiltig omdirigering');
      url = next; continue;
    }
    break;
  }
  if (r.status === 429) throw err('Subdl: dygnskvoten för nedladdningar är slut', { rateLimited: true, retryAfter: backoff.retryAfterMs(r.headers.get('retry-after')), status: 429 });
  if (r.status === 401 || r.status === 403) throw err('Subdl godtog inte API-nyckeln för nedladdningen', { status: 403, keyBad: true });
  if (!r.ok) throw err(`Nedladdningen från Subdl misslyckades (${r.status})`, { status: r.status === 404 ? 404 : 502 });
  const buf = await readLimited(r, MAX_ZIP);
  const sub = unzipSubtitle(buf, it.kind === 'episode' ? { season: it.season, episode: it.episode } : {});
  const id = fileId.replace(/^\/subtitle\//i, '').replace(/\.zip$/i, '');
  return { file: saveSub(it, lang, 'subdl-' + id, sub.ext, decodeSubText(sub.data)), remaining: null };
}
