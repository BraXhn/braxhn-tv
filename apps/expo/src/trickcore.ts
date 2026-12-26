// Förhandsbilder vid spolning (trickplay). Servern gör en bild var 10:e sekund och lägger dem i ark med cols × rows
// bilder (server/trickplay.js); /api/items/:id/trickplay beskriver arken och /api/items/:id/trickplay/:n är ark n.
// Samma regler som webbspelaren (web/js/player/video.js) och Windows-appen (Logik/Spelarrad.cs TrickTile), Android
// (TrickCore.kt) och iPhone/Apple TV (TrickCore.swift). Utan importer: testas i repots test/expo-trickplay.test.js mot
// test/fixtures/trickplay.json; spelaren är screens/Player.tsx.

/** Sekunder som bilden står kvar efter en spolning (positionen hoppade) */
export const TRICK_SHOW_SECONDS = 1.5;

export interface TrickInfo { interval: number; w: number; h: number; cols: number; rows: number; count: number; first: number }
/** Arket (numret i adressen) och var i arket bilden ligger, i bildpunkter */
export interface TrickTile { sheet: number; x: number; y: number; w: number; h: number }

/** Ett heltal ur svaret (decimaler stryks), null om fältet inte är ett rimligt tal */
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e9 ? Math.trunc(v) : null);
const int = (v: unknown) => num(v) ?? 0;

/** Serverns beskrivning (/api/items/:id/trickplay), null om den inte går att använda */
export function trickInfo(j: unknown): TrickInfo | null {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  const t: TrickInfo = {
    interval: int(o.interval), w: int(o.w), h: int(o.h), cols: int(o.cols), rows: int(o.rows), count: int(o.count),
    first: num(o.first) ?? 1,
  };
  return t.interval > 0 && t.w > 0 && t.h > 0 && t.cols > 0 && t.rows > 0 && t.count > 0 ? t : null;
}

/** Bilden för sekund t: före början den första, efter slutet den sista */
export function trickTile(t: TrickInfo, sec: number): TrickTile {
  const s = Number.isFinite(sec) ? Math.max(0, sec) : 0;
  const i = Math.min(t.count - 1, Math.floor(s / t.interval)), per = t.cols * t.rows, k = i % per;
  return { sheet: Math.floor(i / per) + t.first, x: (k % t.cols) * t.w, y: Math.floor(k / t.cols) * t.h, w: t.w, h: t.h };
}

/** Arkets adress (utan server och bildtoken) */
export const trickPath = (itemId: number, sheet: number) => `/api/items/${Math.trunc(itemId)}/trickplay/${Math.trunc(sheet)}`;

/**
 * Tiden vars bild ska visas just nu, eller null. hold = en tid som visas så länge den finns (målet medan strömmen
 * startas om vid en spolning, platsen på tidslinjen medan någon spolar); jump = positionen efter användarens senaste
 * spolning och när den märktes (ms), som visas i TRICK_SHOW_SECONDS.
 */
export function trickShow(o: { hold?: number | null; jump?: { pos: number; at: number } | null }, now: number): number | null {
  if (o.hold != null && Number.isFinite(o.hold)) return Math.max(0, o.hold);
  const j = o.jump;
  if (j && Number.isFinite(j.pos) && now >= j.at && now - j.at < TRICK_SHOW_SECONDS * 1000) return Math.max(0, j.pos);
  return null;
}
