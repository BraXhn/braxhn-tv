// Låsskärmens och hörlurarnas knappar, och vilka låtar ur kön som ligger i telefonens spelarlista (expo-audio
// AudioPlaylist). Rena funktioner utan React och expo-audio, så att de testas i Node (test/expo-lockscreen.test.js).
//
// Varför en spelarlista: expo-audio visar knapparna nästa/föregående låt bara för en AudioPlaylist. En vanlig
// AudioPlayer säger alltid att den saknar nästa och föregående låt (supportsNextTrack = false i
// node_modules/expo-audio/ios/MediaController.swift och android/.../LockScreenPlayable.kt), så knapparna syns inte.
// Listan håller låten före, låten som spelas och låten efter. Trycker man nästa på låsskärmen byter telefonen själv
// till nästa låt i listan och appen får trackChanged; då läggs låten efter den till (music.ts trackAt/fillAhead).

export type LockMode = 'music' | 'book' | 'podcast';
export interface LockOptions {
  showNextTrack: boolean; showPreviousTrack: boolean; showSeekForward: boolean; showSeekBackward: boolean;
  seekForwardIntervalSeconds?: number; seekBackwardIntervalSeconds?: number;
}

/** Knapparna på låsskärmen och i hörlurarna: musik = nästa/föregående låt, böcker och poddar = spola 15 s bakåt och 30 s framåt */
export function lockOptions(mode: LockMode | null): LockOptions {
  if (mode === 'music') return { showNextTrack: true, showPreviousTrack: true, showSeekForward: false, showSeekBackward: false };
  return { showNextTrack: false, showPreviousTrack: false, showSeekForward: true, showSeekBackward: true, seekForwardIntervalSeconds: 30, seekBackwardIntervalSeconds: 15 };
}

/** Låten efter idx i kön: nästa, den första igen när kön upprepas, annars -1 */
export const nextIndex = (len: number, idx: number, repeat: boolean) => (idx + 1 < len ? idx + 1 : repeat && len > 1 ? 0 : -1);

/** En låt i spelarlistan: platsen i kön (qi) när den lades dit, och låtens id (kön kan ändras efteråt) */
export interface Slot { qi: number; id: number }

/** En ny spelarlista för låten idx: låten före (om den finns), låten och låten efter. start = låtens plats i listan. */
export function windowFor(ids: number[], idx: number, repeat: boolean): { slots: Slot[]; start: number } {
  const slots: Slot[] = [];
  if (idx > 0 && idx < ids.length) slots.push({ qi: idx - 1, id: ids[idx - 1] });
  const start = slots.length;
  slots.push({ qi: idx, id: ids[idx] });
  const n = nextIndex(ids.length, idx, repeat);
  if (n >= 0) slots.push({ qi: n, id: ids[n] });
  return { slots, start };
}

/** Var i kön låten i listan ligger nu: samma plats om låten är kvar där, annars den närmaste platsen med samma låt
 *  (kön kan ha blandats eller fått nya låtar), annars -1 (låten är borttagen ur kön) */
export function resolveSlot(slot: Slot, ids: number[], near: number): number {
  if (ids[slot.qi] === slot.id) return slot.qi;
  let best = -1;
  for (let i = 0; i < ids.length; i++) if (ids[i] === slot.id && (best < 0 || Math.abs(i - near) < Math.abs(best - near))) best = i;
  return best;
}

/** Det som ska ligga efter låten som spelas (plats at i listan): nästa låt i kön, eller null när kön är slut.
 *  keep = det som redan ligger där stämmer (exakt en låt efter, och rätt låt), så att inget behöver laddas om. */
export function ahead(slots: Slot[], at: number, ids: number[], idx: number, repeat: boolean): { keep: boolean; next: Slot | null } {
  const n = nextIndex(ids.length, idx, repeat);
  const next = n >= 0 ? { qi: n, id: ids[n] } : null;
  const keep = slots.length === at + 2 ? !!next && slots[at + 1].id === next.id : !next && slots.length === at + 1;
  return { keep, next };
}

/** Läget telefonen rapporterar för spelarlistan (en del av AudioPlaylistStatus) */
export interface ListStatus { currentIndex: number; playing: boolean; isBuffering: boolean; isLoaded: boolean; currentTime: number; duration: number; didJustFinish?: boolean }
/** Sista låten i listan har spelat klart. iPhone säger didJustFinish; Android skickar aldrig det för en spelarlista
 *  (alltid false i android/.../AudioPlaylist.kt currentStatus) – där syns slutet som stoppad på sista låtens slut. */
export function listEnded(st: ListStatus, count: number): boolean {
  if (st.currentIndex < count - 1) return false;
  if (st.didJustFinish) return true;
  return !st.playing && !st.isBuffering && st.isLoaded && st.duration > 0 && st.currentTime >= st.duration - 0.25;
}
