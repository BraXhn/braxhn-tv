// Önska musik från sökningen (GET /api/requests/suggest i server/routes/integrations.js): söker man på en låt ska
// albumet som låten finns på önskas, inte låten. MusicBrainz sökning efter inspelningar (låtar) ger för varje
// inspelning de skivor den finns på, med skivans releasegrupp (det som Lidarr kallar ett album) och dess typ.
// Här står reglerna (rena funktioner utan nät, testas i test/request-suggest.test.js):
//   1. i första hand ett riktigt album (Album utan extra typ), sedan album som är t.ex. live eller soundtrack, sedan
//      samlingsalbum
//   2. som reserv en EP eller singel med låten (Lidarr kan önska dem som album)
//   3. finns låten inte på något av dem går den inte att önska – sökningen säger det med musicNote
// Anropen görs av musicSuggestions med funktionerna den får (Lidarrs sökning och uppslag, MusicBrainz), så att
// testerna kan ge låtsade svar.

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ')
  .replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const yearOf = (d) => { const y = parseInt(String(d || '').slice(0, 4)); return y > 1000 ? y : null; };

/** Hur bra releasegruppen passar som "albumet låten finns på" (lägre = bättre), null = går inte att önska */
export function groupRank(rg) {
  const primary = String(rg?.['primary-type'] || '').toLowerCase();
  const extra = (Array.isArray(rg?.['secondary-types']) ? rg['secondary-types'] : []).map(s => String(s).toLowerCase());
  if (primary === 'album') return !extra.length ? 0 : extra.includes('compilation') ? 2 : 1;
  if (primary === 'ep') return 3;
  if (primary === 'single') return 4;
  return null;
}

/** Artistnamnet i MusicBrainz artist-credit ("Artist feat. Annan") */
const creditName = (credit) => (Array.isArray(credit) ? credit : []).map(c => String(c?.name || c?.artist?.name || '') + String(c?.joinphrase || '')).join('').trim();

/**
 * Albumen som låtarna finns på, ur MusicBrainz svar på /recording?query=… (recordings). En post per låt (titel och
 * artist), med den bästa releasegruppen enligt groupRank och, vid lika, den äldsta utgåvan. Inspelningar med låg
 * träffsäkerhet (score) tas bort. → [{ mbid, title, artist, artistMbid, year, type, song, single }]
 * (mbid = releasegruppens id, som Lidarr använder för album; single = reserven, en EP eller singel)
 */
export function albumsForSong(recordings, { minScore = 80, limit = 4 } = {}) {
  const recs = (Array.isArray(recordings) ? recordings : []).filter(r => r && (r.score == null || +r.score >= minScore));
  const best = new Map(); // låt + artist → { pick, score, order }
  recs.forEach((r, order) => {
    const song = String(r.title || '').trim();
    const artist = creditName(r['artist-credit']);
    if (!song) return;
    const key = norm(song) + '|' + norm(artist);
    for (const rel of Array.isArray(r.releases) ? r.releases : []) {
      const rg = rel?.['release-group'];
      const rank = groupRank(rg);
      if (rank == null || !/^[0-9a-f-]{36}$/i.test(String(rg.id || ''))) continue;
      const year = yearOf(rel.date || rg['first-release-date']);
      const cand = { mbid: String(rg.id).toLowerCase(), title: String(rg.title || rel.title || '').slice(0, 200), artist: artist.slice(0, 200) || null,
        artistMbid: r['artist-credit']?.[0]?.artist?.id || null, year, type: rank <= 2 ? 'album' : rank === 3 ? 'ep' : 'single', song: song.slice(0, 200), single: rank >= 3, rank };
      const cur = best.get(key);
      const better = !cur || rank < cur.pick.rank || (rank === cur.pick.rank && (year || 9999) < (cur.pick.year || 9999));
      if (better) best.set(key, { pick: cand, score: cur?.score ?? (+r.score || 100), order: cur?.order ?? order });
    }
  });
  const seen = new Set();
  return [...best.values()].sort((a, b) => b.score - a.score || a.order - b.order).map(x => x.pick)
    .filter(p => !seen.has(p.mbid) && seen.add(p.mbid)).slice(0, limit).map(({ rank: _r, ...p }) => p);
}

/** Söktexten som en MusicBrainz-fråga: tecken som betyder något i frågespråket (Lucene) skyddas */
export const mbQuery = (q) => String(q || '').trim().slice(0, 100).replace(/([+\-!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1');

/**
 * Musikförslagen för en sökning: albumen som låten finns på (först, när man sökt på en låt), album och artister som
 * Lidarr hittar på namnet. Varje album från en låt slås upp i Lidarr (det som inte finns där går inte att önska).
 *   deps.albums(q), deps.artists(q) → Lidarrs träffar (albumShape/artistShape i server/lidarr.js)
 *   deps.recordings(q) → MusicBrainz inspelningar, eller null när MusicBrainz inte används
 *   deps.lookupAlbum(mbid) → Lidarrs album eller null
 * → { items, note } där note är 'noAlbum' (låten finns men inte på något som går att önska), 'notInLidarr' (albumet
 *   finns inte i Lidarr) eller null
 */
export async function musicSuggestions(q, deps, { albums: maxAlbums = 8, artists: maxArtists = 4 } = {}) {
  const safe = (p) => Promise.resolve().then(p).catch(() => null);
  const [al, ar, recs] = await Promise.all([safe(() => deps.albums(q)), safe(() => deps.artists(q)), deps.recordings ? safe(() => deps.recordings(q)) : null]);
  const albums = (al || []).slice(0, maxAlbums), artists = (ar || []).slice(0, maxArtists);
  const songs = albumsForSong(recs || []);
  const byMbid = new Map(albums.map(a => [a.mbid, a]));
  const fromSongs = (await Promise.all(songs.map(async s => {
    // Lidarr hittade redan albumet på namnet: samma kort, med låten utskriven
    if (byMbid.has(s.mbid)) { const a = byMbid.get(s.mbid); byMbid.delete(s.mbid); return { ...a, song: s.song, single: s.single }; }
    const hit = await safe(() => deps.lookupAlbum(s.mbid));
    return hit ? { ...hit, song: s.song, single: s.single } : null;
  }))).filter(Boolean);
  const items = [...fromSongs, ...albums.filter(a => byMbid.has(a.mbid)), ...artists];
  let note = null;
  if (!items.length && (recs || []).length) note = songs.length ? 'notInLidarr' : 'noAlbum';
  return { items, note };
}

/** Löftet, eller reserven när det tar längre än ms (förslagen i Önska ska svara inom appens tidsgräns) */
export function suggestWithin(p, ms, fallback) {
  let timer;
  return Promise.race([p, new Promise(res => { timer = setTimeout(() => res(fallback), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer));
}
