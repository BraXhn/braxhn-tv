// Fotobiblioteket i apparna: reglerna för tidslinjen, albumens mappar, bildernas storlek och bläddringen i helskärm.
// Samma regler i iPhone-appen (apps/apple/Shared/PhotoCore.swift) och Android-appen (PhotoCore.kt); alla tre räknar
// fallen i test/fixtures/photos.json (test/expo-photos.test.js, Tests/PhotoCoreTests.swift, PhotoCoreTest.kt).
// API:t är webbens (server/routes/photos.js): /api/photos/libraries, /lib/:lib/timeline, /lib/:lib/month/:ym,
// /lib/:lib/albums?folder= och bilden /api/photos/:id/img?w=&t=. Servern bestämmer vem som får se vad (barnprofiler ser
// ett fotobibliotek bara när administratören slagit på det). Ingen react-native: testas i Node.

/** Ett foto i rutnätet (serverns kompakta form): t = tagen (väggklockan som UTC-sekunder), w/h = visningens storlek,
 *  c = färg medan bilden laddas, v = videoklipp (d = längd i sekunder), fav = favorit */
export interface Photo { id: number; t: number; w: number; h: number; c?: string; v?: number; d?: number; item?: number; fav?: number }
export interface PhotoLib { id: number; name: string; count?: number }
/** /lib/:lib/timeline: antal per dag, nyast först */
export interface PhotoTimeline { days: [string, number][]; total: number }
export interface PhotoFolder { name: string; path: string; count: number; cover?: { id: number; c?: string } | null }
export interface PhotoAlbum { folder: string; name: string; parent: string | null; folders: PhotoFolder[]; photos: Photo[] }

/** Bredderna servern gör bilder i (PHOTO_SIZES i server/imgsize.js) */
export const PHOTO_WIDTHS = [160, 240, 320, 480, 720, 1280, 1920, 2560];

/** Bredden att be om för en bild som ritas px bildpunkter bred: närmaste större som servern har, högst den största */
export function photoWidth(px: number): number {
  if (!(px > 0)) return PHOTO_WIDTHS[0];
  const n = Math.ceil(px);
  return PHOTO_WIDTHS.find((w) => w >= n) ?? PHOTO_WIDTHS[PHOTO_WIDTHS.length - 1];
}

/** Tidslinjens månader ('YYYY-MM') med antal, i serverns ordning (nyast först). Dagar som inte går att läsa hoppas över. */
export function photoMonths(days: unknown): { ym: string; count: number }[] {
  const out: { ym: string; count: number }[] = [];
  if (!Array.isArray(days)) return out;
  for (const e of days) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(e[0]) || !(Number(e[1]) > 0)) continue;
    const ym = e[0].slice(0, 7), last = out[out.length - 1];
    if (last && last.ym === ym) last.count += Number(e[1]); else out.push({ ym, count: Number(e[1]) });
  }
  return out;
}

/** Vägen till en mapp i albumen: "Resor/2024/Rom" → Resor, Resor/2024, Resor/2024/Rom (tom = bibliotekets översta nivå) */
export function albumCrumbs(folder: string): { name: string; path: string }[] {
  const parts = String(folder || '').split('/').filter(Boolean);
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
}

/** Nästa (delta 1) eller förra (-1) fotot i helskärm; null vid första och sista (bläddringen går inte runt) */
export function stepIndex(i: number, count: number, delta: number): number | null {
  const n = i + delta;
  return Number.isInteger(n) && n >= 0 && n < count ? n : null;
}

/** Hur många rutor per rad i rutnätet: rutor på minst min bildpunkter, minst tre per rad */
export function gridColumns(width: number, min: number, gap: number): number {
  if (!(width > 0) || !(min > 0)) return 3;
  return Math.max(3, Math.floor((width + gap) / (min + gap)));
}
