// Sovtimern i videospelaren: pausar efter 15–60 minuter eller när filmen/avsnittet tar slut. Samma regler som
// webbspelaren (web/js/player/sleep.js): de sista tio sekunderna tonas ljudet ner och bilden mörknar, sista minuten
// visas en nedräkning, sedan pausas filmen (positionen sparas, Fortsätt titta börjar där). Timern följer med till nästa
// avsnitt, och "när avsnittet tar slut" stoppar i stället för att nästa avsnitt startar – före "Tittar du
// fortfarande?", som då inte behöver fråga. Utan importer: testas i repots test/expo-sleep.test.js; spelaren är
// screens/Player.tsx. Längst ner: samma timer i ljudspelaren (music.ts, screens/NowPlaying.tsx).

/** Sekunder nedtoning före pausen (som webben) */
export const SLEEP_FADE = 10;
export const SLEEP_MINUTES = [15, 30, 45, 60];
/** Sekunder kvar då spelaren pausar (som webben: lite före slutet, så att avsnittet inte hinner ta slut) */
export const SLEEP_STOP_AT = 0.3;

/** until: klockslag (ms) för pausen, 0 = ingen minuttimer. end: pausa när filmen/avsnittet tar slut. */
export interface SleepState { until: number; end: boolean }
export const SLEEP_OFF: SleepState = { until: 0, end: false };

export const sleepOn = (s: SleepState | null | undefined): boolean => !!(s && (s.until || s.end));

/** Valet i spelaren: 0 = av, antal minuter eller 'end'. now = nu (ms). */
export function sleepSet(v: number | 'end', now: number): SleepState {
  if (v === 'end') return { until: 0, end: true };
  return typeof v === 'number' && v > 0 ? { until: now + v * 60e3, end: false } : { ...SLEEP_OFF };
}

/** Timern som följer med till nästa avsnitt (en minuttimer som redan gått ut följer inte med) */
export function sleepCarry(s: SleepState | null | undefined, now: number): SleepState {
  if (!s) return { ...SLEEP_OFF };
  if (s.end) return { until: 0, end: true };
  return s.until > now ? { until: s.until, end: false } : { ...SLEEP_OFF };
}

/**
 * Sekunder kvar till pausen. now (ms), pos/dur (sekunder i filmen), rate = uppspelningshastighet.
 * Infinity = okänt (ingen timer, eller filmens längd är inte känd än). Som webbens sleepLeft.
 */
export function sleepLeft({ until = 0, end = false }: Partial<SleepState> = {}, now: number, pos: number, dur: number, rate = 1): number {
  if (end) return dur > 0 && Number.isFinite(pos) ? Math.max(0, (dur - pos) / (rate > 0 ? rate : 1)) : Infinity;
  return until ? (until - now) / 1000 : Infinity;
}

/** Nedtoningens styrka 1 (full volym) → 0 (tyst) de sista SLEEP_FADE sekunderna. Som webbens sleepFade. */
export const sleepFade = (left: number): number => (left < SLEEP_FADE ? Math.max(0, left / SLEEP_FADE) : 1);

export interface SleepTick {
  /** Sekunder kvar (Infinity = okänt eller ingen timer) */
  left: number;
  /** Volym och ljusstyrka 1 → 0; 1 när spelaren är pausad (nedtoningen väntar) */
  fade: number;
  /** Pausa nu och stäng av timern */
  stop: boolean;
  /** Sekunder i nedräkningen som syns sista minuten, annars null */
  countdown: number | null;
  /** Texten på knappen: minuter kvar (minst 1), 'end' eller null (av) */
  label: number | 'end' | null;
}

/**
 * Ett steg i spelarens mätning (var 0,25 s). paused = spelaren står still (användaren pausade, eller avsnittet är slut):
 * nedtoningen väntar, men minuttimern går ändå och stänger av sig (stop) utan att något pausas.
 */
export function sleepTick(s: SleepState, o: { now: number; pos: number; dur: number; rate?: number; paused: boolean }): SleepTick {
  if (!sleepOn(s)) return { left: Infinity, fade: 1, stop: false, countdown: null, label: null };
  const left = sleepLeft(s, o.now, o.pos, o.dur, o.rate ?? 1);
  const known = Number.isFinite(left);
  return {
    left,
    fade: o.paused ? 1 : sleepFade(left),
    stop: left <= SLEEP_STOP_AT,
    countdown: known && left <= 60 ? Math.max(0, Math.ceil(left)) : null,
    label: s.end ? 'end' : Math.max(1, Math.ceil((known ? left : 0) / 60)),
  };
}

/** Ska nästa avsnitt hållas tillbaka (eftertexternas nedräkning, kortet i slutet)? Ja när timern väntar på slutet. */
export const sleepStopsNext = (s: SleepState | null | undefined): boolean => !!s?.end;

export type EndAction = 'sleep' | 'back' | 'still' | 'next' | 'card';

/**
 * Avsnittet/filmen är slut: vad händer? Sovtimern "när avsnittet tar slut" först (spelaren stannar, ingen fråga och
 * inget nästa avsnitt), sedan som förut: inget nästa avsnitt → tillbaka, "Tittar du fortfarande?", direkt (0 s) eller
 * kortet med nedräkning. np = nextPlan i skipcore.ts, still = stillWatchingDue.
 */
export function endAction(s: SleepState | null | undefined, np: { auto: boolean; seconds: number } | null, still: boolean): EndAction {
  if (sleepStopsNext(s)) return 'sleep';
  if (!np) return 'back';
  if (np.auto && still) return 'still';
  if (np.auto && np.seconds === 0) return 'next';
  return 'card';
}

// ---------- ljudspelaren (musik, ljudböcker och poddar i music.ts) ----------
// Samma timer som i webbens ljudspelare (web/js/audio-extras.js): "när … tar slut" gäller låten, kapitlet i en bok med
// kapitel, eller avsnittet. Nedtoningen och pausen räknas med sleepTick ovan, med slutet nedan som längd.

/**
 * Var "när … tar slut" slutar (sekunder från början av låten, boken eller avsnittet): kapitlets slut i en bok med flera
 * kapitel (eller bokens slut om det kommer först), annars längden. 0 = okänt. Som webbens sleepLeft.
 */
export function audioSleepEnd(pos: number, dur: number, chapters?: { start: number; end?: number | null }[] | null): number {
  let end = dur > 0 ? dur : 0;
  if (chapters && chapters.length > 1) {
    const ch = chapters.filter((c) => c.start <= pos).pop();
    if (ch?.end) end = end ? Math.min(end, ch.end) : ch.end;
  }
  return end;
}

/** Sekunder kvar då ett byte till nästa låt/kapitel räknas som att det förra tog slut av sig självt */
export const SLEEP_SWITCH = 2;

/**
 * Timern väntar på slutet och låten (kapitlet) bytte innan pausen hann komma, t.ex. för att telefonen gick vidare till
 * nästa låt på egen hand: pausa ändå. Ett byte långt före slutet (någon tryckte Nästa) pausar inte – då gäller slutet
 * av den nya låten. prevLeft = sekunder kvar vid förra steget.
 */
export function sleepSwitched(s: SleepState | null | undefined, prevKey: string | null, key: string | null, prevLeft: number): boolean {
  return !!s?.end && prevKey != null && key !== prevKey && prevLeft <= SLEEP_SWITCH;
}
