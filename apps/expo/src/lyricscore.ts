// Låttexten i helskärmsspelaren (screens/NowPlaying.tsx). Servern tolkar LRC-filen, taggarna och LRCLIB-texten
// (parseLrc i server/listening.js: tider [mm:ss.xx], flera tider per rad, [offset:±ms] och metadata) och svarar på
// GET /api/music/tracks/:tid/lyrics med { synced, lines: [{ t, text }], instrumental?, source? }. Här: svaret görs
// säkert att rita (fel form ger tom text i stället för en krasch), och vilken rad som sjungs just nu – samma regel som
// webben (lineAt i web/js/audio-extras.js, raden markeras 0,2 s före sin tid). Utan importer: testas i repots
// test/expo-lyrics.test.js mot test/fixtures/lyrics.json, som iPhone-appen (LyricsCore.swift) också provas mot.

export interface LyricLine { t: number | null; text: string }
export interface Lyrics { synced: boolean; lines: LyricLine[]; instrumental?: boolean; source?: string }

/** Raden markeras så här många sekunder före sin tid (ögat hinner), som webben */
export const LYRICS_LEAD = 0.2;
/** Har man själv rullat i texten följer den inte låten på så här många ms, som webben */
export const LYRICS_MANUAL_MS = 4000;

const NONE: Lyrics = { synced: false, lines: [] };

/**
 * Serverns svar som text att visa. Synkad text: bara rader med en tid (sekunder, ≥ 0), i tidsordning (samma tid:
 * ordningen från servern). Utan en enda tid blir texten vanlig text. Vanlig text: alla rader, utan tider.
 */
export function lyricsFrom(json: unknown): Lyrics {
  const j = json && typeof json === 'object' ? (json as Record<string, unknown>) : null;
  if (!j || !Array.isArray(j.lines)) return { ...NONE };
  const raw = j.lines.map((l) => {
    const o = l && typeof l === 'object' ? (l as Record<string, unknown>) : {};
    return { t: typeof o.t === 'number' && Number.isFinite(o.t) && o.t >= 0 ? o.t : null, text: typeof o.text === 'string' ? o.text : '' };
  });
  const timed = j.synced === true ? raw.filter((l) => l.t != null) : [];
  const out: Lyrics = timed.length
    ? { synced: true, lines: timed.map((l, i) => ({ l, i })).sort((a, b) => (a.l.t as number) - (b.l.t as number) || a.i - b.i).map((x) => x.l) }
    : { synced: false, lines: raw.map((l) => ({ t: null, text: l.text })) };
  if (j.instrumental === true) out.instrumental = true;
  if (typeof j.source === 'string' && j.source) out.source = j.source;
  return out;
}

/** Raden som sjungs vid tiden tm (binärsökning, som webbens lineAt), -1 före första raden */
export function lineAt(lines: LyricLine[], tm: number): number {
  let lo = 0, hi = lines.length - 1, i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid].t as number) <= tm) { i = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return i;
}

/** Den markerade raden när låten är vid pos sekunder: -1 för vanlig text, före första raden och okänd tid */
export function activeLine(ly: Lyrics | null | undefined, pos: number): number {
  if (!ly?.synced || !Number.isFinite(pos)) return -1;
  return lineAt(ly.lines, pos + LYRICS_LEAD);
}

/** Ska texten rulla till den markerade raden? Inte förrän LYRICS_MANUAL_MS efter att man rullat själv. */
export const lyricsFollow = (manualAt: number, now: number): boolean => now - manualAt > LYRICS_MANUAL_MS;

/** Platsen att spola till när man trycker på rad i (bara synkad text) – null = raden går inte att spola till */
export function seekTarget(ly: Lyrics | null | undefined, i: number): number | null {
  if (!ly?.synced) return null;
  const t = ly.lines[i]?.t;
  return typeof t === 'number' ? t : null;
}

/** Vad vyn visar: texten, att låten är instrumental eller att ingen text finns */
export function lyricsState(ly: Lyrics | null | undefined): 'text' | 'instrumental' | 'none' {
  if (ly?.lines.length) return 'text';
  return ly?.instrumental ? 'instrumental' : 'none';
}
