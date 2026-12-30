// Undertexter från Podnapisi (podnapisi.net) – reservkälla efter OpenSubtitles och Subdl (subsources.js). Ingen
// nyckel. Sökning: GET www.podnapisi.net/subtitles/search/advanced?keywords&year&seasons&episodes&movie_type&language
// med Accept: application/json → { data: [{ id, language, flags, releases, custom_releases, stats, movie: { title,
// year, type, episode_info } }] }. Nedladdning: /subtitles/<id>/download?container=zip. Bara första sidan med
// träffar, en egen User-Agent utan personuppgifter och högst ett anrop varannan sekund; 429 pausar källan (backoff.js).
// Sökningen är på titel (inga id:n), så varje träff märks titleOk när titeln (och året för filmer) stämmer – det
// automatiska valet (subsources.js) tar bara sådana, sökdialogen visar alla.
import { get, getSetting } from './db.js';
import * as backoff from './backoff.js';
import { unzipSubtitle, decodeSubText, saveSub, readLimited, baseUrl, pace, normTitle, testOffline, MAX_ZIP } from './subfile.js';

export const SVC = 'podnapisi';
export const LABEL = 'Podnapisi';
const UA = 'BraXhn TV';
const GAP = 2000;
const SHORT_WAIT = 5000;

/** Påslagen som standard (ingen nyckel behövs); administratören kan stänga av den */
export const enabled = () => getSetting('podnapisi_on', '1') !== '0' && !testOffline('PODNAPISI_API_URL');
const base = () => baseUrl('PODNAPISI_API_URL', 'https://www.podnapisi.net/subtitles');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const err = (msg, extra = {}) => Object.assign(new Error(msg), extra);

async function call(p, accept = 'application/json') {
  for (let attempt = 0; ; attempt++) {
    await pace(SVC, GAP);
    const r = await fetch(base() + p, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(20000) });
    if (r.status === 429 || r.status === 503 && r.headers.get('retry-after')) {
      const ra = backoff.retryAfterMs(r.headers.get('retry-after'));
      if (attempt < 1 && (ra ?? 1000) <= SHORT_WAIT) { await r.body?.cancel(); await sleep(Math.max(500, ra ?? 1000)); continue; }
      await r.body?.cancel();
      throw err('Podnapisi: för många anrop', { rateLimited: true, retryAfter: ra, status: 429 });
    }
    return r;
  }
}

const sameTitle = (a, b) => { const x = normTitle(a), y = normTitle(b); return !!x && (x === y || x.replace(/^the /, '') === y.replace(/^the /, '')); };

/** langs = [] betyder alla språk; query (fritext från sökdialogen) ersätter titeln, säsong/avsnitt behålls */
export async function search(it, langs, { query } = {}) {
  const show = it.kind === 'episode' ? get('SELECT title, year FROM items WHERE id=?', it.parent_id) : null;
  const title = query || show?.title || it.title;
  const q = new URLSearchParams({ keywords: title });
  for (const l of [...new Set(langs.map(l => l.split('-')[0]))]) q.append('language', l);
  if (it.kind === 'episode') { q.append('movie_type', 'tv-series'); q.append('movie_type', 'mini-series'); q.set('seasons', it.season); q.set('episodes', it.episode); }
  else { q.set('movie_type', 'movie'); if (it.year && !query) q.set('year', it.year); }
  const r = await call('/search/advanced?' + q);
  if (!r.ok) { await r.body?.cancel(); throw err(`Podnapisi svarade ${r.status}`, { status: r.status }); }
  let j; try { j = JSON.parse((await readLimited(r, 4 << 20)).toString('utf8')); } catch (e) { throw err(e.badFile ? 'Podnapisi: för stort svar' : 'Podnapisi svarade inte med JSON'); }
  return (Array.isArray(j.data) ? j.data : []).filter(d => /^[A-Za-z0-9_-]{1,40}$/.test(String(d.id || '')))
    .filter(d => {
      if (it.kind !== 'episode') return d.movie?.type !== 'tv-series';
      const ei = d.movie?.episode_info || {};
      return d.movie?.type !== 'movie' && (ei.season == null || +ei.season === +it.season) && (ei.episode == null || +ei.episode === +it.episode);
    })
    .map(d => {
      const flags = Array.isArray(d.flags) ? d.flags : [];
      const year = +d.movie?.year || 0, want = it.kind === 'episode' ? 0 : +it.year || 0;
      return {
        fileId: String(d.id), name: String((d.releases || [])[0] || (d.custom_releases || [])[0] || d.movie?.title || ''),
        lang: String(d.language || '').toLowerCase(), downloads: +d.stats?.downloads || 0, rating: +d.stats?.rating || 0,
        hi: flags.includes('hearing_impaired'), ai: flags.includes('machine_translated'), forced: flags.includes('foreign_only'),
        hashMatch: false, fps: null, pack: false, source: SVC,
        titleOk: sameTitle(d.movie?.title, title) && (!want || !year || Math.abs(year - want) <= 1)
      };
    });
}

export async function download(it, fileId, lang) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(String(fileId || ''))) throw err('Ogiltig undertext', { status: 400 });
  const r = await call(`/${fileId}/download?container=zip`, 'application/zip, */*');
  if (!r.ok) { await r.body?.cancel(); throw err(`Nedladdningen från Podnapisi misslyckades (${r.status})`, { status: r.status === 404 ? 404 : 502 }); }
  const sub = unzipSubtitle(await readLimited(r, MAX_ZIP), it.kind === 'episode' ? { season: it.season, episode: it.episode } : {});
  return { file: saveSub(it, lang, 'podnapisi-' + fileId, sub.ext, decodeSubText(sub.data)), remaining: null };
}
