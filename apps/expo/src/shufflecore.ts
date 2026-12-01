// Blanda en serie eller en säsong: avsnitten i slumpad ordning, alla en gång (som webben: shuffleShow i
// web/js/views/item.js och goNext i web/js/player/video.js). Servern slumpar och ger en blandnyckel
// (GET /api/items/:id/shuffle[?season=N] → { item, play, shuffle }); spelaren hämtar varje avsnitt med ?shuffle=<nyckel>
// och får då nextId/nextEpisode i den blandade ordningen. Framsteget skickas med shuffle: true, så att ett slumpat avsnitt
// inte hamnar i Fortsätt titta eller flyttar seriens "nästa avsnitt" (docs/api.md, server/serieshuffle.js).
// Inget importeras: testas i repots test/expo-shuffle.test.js. Används i screens/Item.tsx och screens/Player.tsx.
// Samma regler i iPhone-, iPad- och Apple TV-appen (ShuffleCore.swift) och Android-appen (ShuffleCore.kt).

/** Det appen läser ur svaret från /api/items/:id/shuffle */
export interface ShuffleStartReply { play?: { id?: unknown; season?: unknown; episode?: unknown } | null; shuffle?: unknown }
/** Första avsnittet och nyckeln att följa */
export interface ShuffleStart { id: number; shuffle: string }
/** nextEpisode i /api/items/:id (bara det som behövs här) */
interface NextLike { id?: unknown; season?: unknown; episode?: unknown }
/** Ett avsnitt ur /api/items/:id: shuffle = nyckeln servern följde (saknas utan ?shuffle=, med en ogiltig nyckel och hos äldre servrar) */
export interface ShuffleItem { kind?: string; shuffle?: unknown; nextId?: unknown; nextEpisode?: NextLike | null }
/** Nästa avsnitt i blandningen: börjar från början (som webben) och följer samma nyckel */
export interface ShuffleNext { id: number; start: 0; shuffle: string; season: number | null; episode: number | null }

const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isKey = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;

/**
 * Vilka knappar seriesidan visar (som webben): Blanda när serien har mer än ett avsnitt, Blanda säsongen när säsongen
 * har mer än ett avsnitt och serien mer än en säsong (annars gör den samma sak som Blanda).
 */
export function shuffleButtons(eps: { season?: number | null }[] | null | undefined, season: number | null | undefined): { show: boolean; season: boolean } {
  const list = eps || [];
  const seasons = new Set(list.map((e) => e.season ?? 0));
  const inSeason = season == null ? 0 : list.filter((e) => (e.season ?? 0) === season).length;
  return { show: list.length > 1, season: inSeason > 1 && seasons.size > 1 };
}

/** Adressen som startar en blandning: hela serien, eller bara säsongen (säsong 0 = specialavsnitten) */
export function shufflePath(showId: number, season?: number | null): string {
  return `/api/items/${showId}/shuffle` + (season != null && Number.isInteger(season) && season >= 0 ? `?season=${season}` : '');
}

/** Svaret från /shuffle: första avsnittet och nyckeln, eller null (konstigt svar: inget startar) */
export function shuffleStart(r: ShuffleStartReply | null | undefined): ShuffleStart | null {
  const id = r?.play?.id;
  return posInt(id) && isKey(r?.shuffle) ? { id, shuffle: r!.shuffle as string } : null;
}

/** Titelns adress: med nyckeln när spelaren blandar (servern ger då nästa avsnitt i den blandade ordningen) */
export function itemPath(id: number, key?: string | null): string {
  return `/api/items/${id}` + (isKey(key) ? `?shuffle=${encodeURIComponent(key)}` : '');
}

/**
 * Nyckeln som gäller för avsnittet som spelas: bara när servern skickade tillbaka den. En äldre server eller en
 * ogiltig nyckel ger vanlig ordning – och då ett vanligt framsteg (som webben, cur.shuffle = it.shuffle).
 */
export function activeKey(it: ShuffleItem | null | undefined): string | null {
  return it?.kind === 'episode' && isKey(it.shuffle) ? it.shuffle : null;
}

/**
 * Nästa avsnitt i blandningen, ur nextId och nextEpisode i titelns svar. null = ingen blandning (spelaren tar nästa i
 * vanlig ordning som förut) – eller blandningen är slut (done: true; då kommer inget nästa avsnitt, inte heller det som
 * står näst i serien).
 */
export function shuffleNext(it: ShuffleItem | null | undefined): { next: ShuffleNext | null; done: boolean } | null {
  const key = activeKey(it);
  if (!key) return null;
  const id = it!.nextId;
  if (!posInt(id)) return { next: null, done: true };
  const ne = it!.nextEpisode && it!.nextEpisode.id === id ? it!.nextEpisode : null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
  return { next: { id, start: 0, shuffle: key, season: num(ne?.season), episode: num(ne?.episode) }, done: false };
}

/** Framstegets kropp: shuffle: true bara när avsnittet spelas i en blandning (servern räknar det då inte i Fortsätt titta) */
export function progressBody(position: number, duration: number, shuffled: boolean): { position: number; duration: number; shuffle?: true } {
  return shuffled ? { position, duration, shuffle: true } : { position, duration };
}

/**
 * Ska en position som sparas i telefonen (nedladdat avsnitt, skickas senare med at) bära shuffle: true? Har servern
 * svarat gäller dess svar (activeKey, som framsteget online). Utan svar (inget nät) gäller nyckeln spelaren startades med.
 */
export function queuedShuffle(it: ShuffleItem | null | undefined, key: string | null | undefined): boolean {
  return it ? !!activeKey(it) : isKey(key);
}
