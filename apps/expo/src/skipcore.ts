// Sammanfattning, intro och eftertexter i spelaren: vilken knapp som visas, om den trycks av sig själv efter en kort
// nedräkning (kontots val, autoSkip i /playback), vad som händer när avsnittet är slut (autoNext) och när spelaren
// frågar "Tittar du fortfarande?" (stillWatching). Samma regler som webbspelaren (web/js/player/autoskip.js). Utan
// importer: testas i repots test/expo-skip.test.js och test/expo-still-watching.test.js; spelaren är screens/Player.tsx.

/** Sekunder som "Hoppar över intro… Avbryt" visas innan spelaren hoppar (som webben) */
export const SKIP_DELAY = 3;

export type SkipKind = 'recap' | 'intro' | 'credits';
export interface SkipPb {
  intro?: { start: number; end: number } | null; recap?: { start: number; end: number } | null; credits?: number | null;
  autoSkip?: Partial<Record<SkipKind, boolean>> | null; autoNext?: { enabled?: boolean; countdown?: number | string; stillWatching?: number | string; stillWatchingMinutes?: number | string } | null;
}
export interface SkipPlan { kind: SkipKind; to: number | 'next'; auto: boolean }

/**
 * Delen som spelas just nu (t sekunder in), eller null. to = tiden att hoppa till, eller 'next' (nästa avsnitt).
 * auto = hoppa av sig själv (valet är på och delen har inte redan hoppats över eller avbrutits – done).
 * Sammanfattningen går före introt om de överlappar; eftertexterna bara när det finns ett nästa avsnitt och bara den
 * första minuten (sedan försvinner knappen).
 */
export function skipPlan(pb: SkipPb | null | undefined, t: number, o: { hasNext?: boolean; done?: Set<string> | null } = {}): SkipPlan | null {
  if (!pb || !Number.isFinite(t)) return null;
  const a = pb.autoSkip || {};
  const mk = (kind: SkipKind, to: number | 'next'): SkipPlan => ({ kind, to, auto: !!a[kind] && !(o.done && o.done.has(kind)) });
  if (pb.recap && t >= pb.recap.start && t < pb.recap.end - 1) return mk('recap', pb.recap.end);
  if (pb.intro && t >= pb.intro.start && t < pb.intro.end - 1) return mk('intro', pb.intro.end);
  if (pb.credits && o.hasNext && t >= pb.credits && t < pb.credits + 60) return mk('credits', 'next');
  return null;
}

/**
 * När avsnittet är slut: auto = nästa avsnitt startar av sig självt efter seconds sekunder (0 = direkt). Utan autoNext
 * i svaret (äldre server, nedladdat utan nät) gäller 8 s. null = inget nästa avsnitt.
 */
export function nextPlan(pb: SkipPb | null | undefined, hasNext: boolean): { auto: boolean; seconds: number } | null {
  if (!hasNext) return null;
  const n = pb?.autoNext;
  if (!n) return { auto: true, seconds: 8 };
  const s = Math.max(0, Math.min(60, parseInt(String(n.countdown), 10)));
  return { auto: !!n.enabled, seconds: Number.isFinite(s) ? s : 8 };
}

/** Minuter utan aktivitet innan "Tittar du fortfarande?" när servern inte skickar stillWatchingMinutes (som webben) */
export const STILL_MINUTES = 150;

/**
 * Ska spelaren fråga "Tittar du fortfarande?" i stället för att starta nästa avsnitt av sig självt? Samma regel som
 * webbens stillWatchingDue: autoNext.stillWatching = antal automatiska avsnitt i rad (0 = aldrig),
 * stillWatchingMinutes = minuter utan aktivitet. count = automatiska starter sedan någon senast rörde skärmen,
 * knapparna eller pausade/spolade, since = när det var (ms), now = nu (ms). En äldre server utan fältet (och en
 * nedladdad titel utan nät) frågar aldrig.
 */
export function stillWatchingDue(pb: SkipPb | null | undefined, { count = 0, since = 0 }: { count?: number; since?: number } = {}, now = Date.now()): boolean {
  const n = parseInt(String(pb?.autoNext?.stillWatching), 10);
  if (!(n > 0)) return false;
  if (count >= n) return true;
  const m = parseInt(String(pb?.autoNext?.stillWatchingMinutes), 10);
  const min = Number.isFinite(m) ? m : STILL_MINUTES;
  return min > 0 && since > 0 && now - since >= min * 60e3;
}

/**
 * Är en paus något användaren gjort (nollställer räkningen ovan)? Inte när avsnittet tagit slut eller är i sista
 * sekunderna (spelaren pausar själv i slutet), och inte medan spelaren laddar eller buffrar (ready = false).
 * Okänd längd: bara ended avgör.
 */
export function pauseIsActivity(o: { ready: boolean; ended: boolean; pos: number; duration: number }): boolean {
  if (!o.ready || o.ended) return false;
  return !(o.duration > 0) || !(o.pos >= o.duration - 1.5);
}

/** nextEpisode i /api/items/:id (bara avsnitt): image = relativ bildadress (/api/image/…) eller null */
export interface NextEpisode { id?: number | null; title?: string | null; season?: number | null; episode?: number | null; image?: string | null }
export interface NextCard { image: string | null; num: { season: number; episode: number; special: boolean } | null; title: string | null }

/**
 * Kortet "Nästa avsnitt": bild, S1 · A2 och namnet, som webbens nextCard (web/js/player/video.js) och Android-appens
 * NextCardCore.kt. null = bara rubriken som förut (äldre server, nedladdad titel utan nät, eller nextEpisode gäller ett
 * annat avsnitt än det Spela nu startar – nextId). Säsong 0 = specialavsnitt.
 */
export function nextCard(ne: NextEpisode | null | undefined, nextId: number | null | undefined): NextCard | null {
  if (!ne || nextId == null || ne.id !== nextId) return null;
  const s = ne.season, e = ne.episode;
  const num = Number.isInteger(s) && Number.isInteger(e) && (s as number) >= 0 && (e as number) >= 0
    ? { season: s as number, episode: e as number, special: s === 0 } : null;
  const title = typeof ne.title === 'string' && ne.title.trim() ? ne.title.trim() : null;
  const image = typeof ne.image === 'string' && ne.image.startsWith('/api/') && !ne.image.includes('://') ? ne.image : null;
  return num || title || image ? { image, num, title } : null;
}

export interface NextToPlay { id: number; start: number; title: string }
/**
 * Nästa avsnitt att spela: nextId i /api/items/:id, som webben och Android-appen. Servern har redan hoppat över
 * avsnitt som profilen inte får se (åldersgräns, bibliotek) och andra versioner av samma avsnitt, så appen behöver
 * inte hämta hela serien. Börjar från början (som webben och Android). Rubriken = serien · S1 · A2 när nextEpisode
 * gäller samma avsnitt (num formaterar numret), annars bara serien. null = inget nästa avsnitt (film, sista avsnittet
 * eller en äldre server utan nextId).
 */
export function nextToPlay(it: { kind?: string; nextId?: number | null; showTitle?: string | null; nextEpisode?: NextEpisode | null } | null | undefined,
  num: (season: number, episode: number) => string): NextToPlay | null {
  if (!it || it.kind !== 'episode' || !Number.isInteger(it.nextId) || (it.nextId as number) <= 0) return null;
  const id = it.nextId as number, ne = it.nextEpisode;
  const n = ne && ne.id === id && Number.isInteger(ne.season) && Number.isInteger(ne.episode) ? num(ne.season as number, ne.episode as number) : '';
  return { id, start: 0, title: [it.showTitle || '', n].filter(Boolean).join(' · ') };
}
