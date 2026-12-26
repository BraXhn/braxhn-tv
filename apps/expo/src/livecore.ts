// Live-TV i Expo-appen: vad som går nu och sedan på en kanal, hur långt programmet har kommit och kanalens program de
// närmaste timmarna (TV-guiden). Samma svar som webben (web/js/views/live.js) och de andra apparna läser:
// GET /api/live/channels (now/next per kanal) och GET /api/live/guide (programmen per kanal). Tiderna är Unix-sekunder.
// Barnprofiler: servern visar bara kanaler inom profilens åldersgräns och svarar 403 när profilen inte får se live-TV
// alls; appen visar då serverns förklaring. Ingen react-native: testas i Node (test/expo-live.test.js).

export interface LiveProg { id: number; start: number; stop: number; title: string; subtitle?: string | null }
export interface LiveChannel { id: number; name: string; number?: string | null; logo?: string | null; now?: LiveProg | null; next?: LiveProg | null }
export interface GuideChannel { id: number; name: string; number?: string | null; logo?: string | null; programs?: LiveProg[] | null }

const valid = (p?: LiveProg | null): p is LiveProg => !!p && Number.isFinite(p.start) && Number.isFinite(p.stop) && p.stop > p.start;

/** Hur långt programmet har kommit just nu (0–1) */
export function progressOf(p: LiveProg | null | undefined, now: number): number {
  if (!valid(p)) return 0;
  return Math.min(1, Math.max(0, (now - p.start) / (p.stop - p.start)));
}

/**
 * Nu och sedan på kanalen vid tiden now. Listan hämtas en gång och sidan kan stå öppen länge: när programmet som gick
 * "nu" är slut och nästa har börjat flyttas nästa upp (och sedan är okänt tills listan hämtas igen). Ett program som
 * inte har börjat än är aldrig "nu".
 */
export function nowNext(ch: Pick<LiveChannel, 'now' | 'next'>, now: number): { now: LiveProg | null; next: LiveProg | null } {
  let cur = valid(ch.now) ? ch.now : null, nxt = valid(ch.next) ? ch.next : null;
  if (cur && cur.stop <= now) { cur = null; if (nxt && nxt.start <= now) { if (nxt.stop > now) cur = nxt; nxt = null; } }
  if (cur && cur.start > now) { nxt = cur; cur = null; }
  if (!cur && nxt && nxt.start <= now && nxt.stop > now) { cur = nxt; nxt = null; }
  if (nxt && nxt.stop <= now) nxt = null;
  return { now: cur, next: nxt };
}

/** Kanalens program från det som går nu och framåt (TV-guiden för en kanal), i tidsordning, högst max stycken */
export function upcoming(programs: LiveProg[] | null | undefined, now: number, max = 30): LiveProg[] {
  return (programs || []).filter((p) => valid(p) && p.stop > now).sort((a, b) => a.start - b.start).slice(0, Math.max(0, max));
}

/** Går programmet just nu (då kan kanalen spelas från guiden)? */
export const onAir = (p: LiveProg, now: number) => valid(p) && p.start <= now && p.stop > now;

/**
 * Ska Live-TV visas? liveTv kommer från /api/status (servern räknar med barnprofilens åldersgräns). En äldre server
 * utan fältet: visas om kanallistan har något (channels = antalet, null = inte hämtad än eller fel).
 */
export function showLive(liveTv: boolean | null | undefined, channels: number | null): boolean {
  if (typeof liveTv === 'boolean') return liveTv;
  return (channels || 0) > 0;
}
