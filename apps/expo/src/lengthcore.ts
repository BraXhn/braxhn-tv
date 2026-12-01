// Hur lång en titel är, före start: speltid, tid kvar, sluttid och seriens säsonger, avsnitt och avsnittslängd.
// Samma regler och texter som webbens titelsida (web/js/views/item.js, web/js/core.js lenOf/leftOf). Servern skickar
// runtime (filmer och avsnitt) och episodeRuntime (serier), docs/api.md "Speltid före start"; äldre servrar bara
// duration. Bara i18n importeras: testas i repots test/expo-length.test.js. Visas i screens/Item.tsx och
// screens/Downloads.tsx (downloadState).
import { locale, t, tn } from './i18n';

export interface LengthLike {
  kind?: string; runtime?: number | null; duration?: number | null; position?: number | null; watched?: boolean | null;
  season?: number | null; episodes?: number | null; episodeRuntime?: number | null; children?: LengthLike[] | null;
}

/** "1 h 52 min", "2 h", "45 min"; tom text när längden är okänd */
export function fmtDur(s?: number | null): string {
  if (!s || s <= 0) return '';
  const m = Math.max(1, Math.round(s / 60));
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}
/** Speltid (s) att visa: runtime (filens längd, annars TMDB:s), annars duration; 0 = okänd */
export const lenOf = (it?: LengthLike | null): number => it?.runtime || it?.duration || 0;
/** Påbörjad (som server/resume.js och api.ts resumeAt): minst 2 min, korta klipp en fjärdedel */
const started = (pos: number, len: number) => pos > 0 && pos >= Math.min(120, (len > 0 ? len : 1e9) * 0.25);
/** Tid kvar (s) av en påbörjad film eller ett påbörjat avsnitt, annars 0 */
export function leftOf(it?: LengthLike | null): number {
  const len = lenOf(it), pos = it && !it.watched ? it.position || 0 : 0;
  return started(pos, len) && len > pos ? len - pos : 0;
}
/** Klockslag hh:mm (24 timmar på båda språken, som webben) */
export function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
/** Sluttiden (ms) som klockslag, med "i morgon" när den är efter midnatt: "21:47", "i morgon 00:32" (som webbens
 *  endClock i web/js/core.js). Dagarna räknas i kalendern, så det stämmer även över sommartid/vintertid. */
export function endClock(ms: number, now = Date.now()): string {
  const a = new Date(now), b = new Date(ms);
  const days = Math.round((+new Date(b.getFullYear(), b.getMonth(), b.getDate()) - +new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
  return days === 1 ? t('i morgon {time}', { time: clock(ms) }) : clock(ms);
}
/** Raden under fakta för en film eller ett avsnitt: "38 min kvar · slutar 21:47" eller "Slutar 23:40 om du börjar nu"
 *  (efter midnatt "slutar i morgon 00:32") */
export function whenLine(it: LengthLike, now = Date.now()): string {
  const left = leftOf(it), len = lenOf(it);
  if (left) return `${t('{v} kvar', { v: fmtDur(left) })} · ${t('slutar {time}', { time: endClock(now + left * 1000, now) })}`;
  return len && !it.watched ? t('Slutar {time} om du börjar nu', { time: endClock(now + len * 1000, now) }) : '';
}
/** Seriens fakta: ["3 säsonger", "24 avsnitt", "ca 45 min per avsnitt"] – specialavsnitt bara när serien inte har annat */
export function showFacts(it: LengthLike): string[] {
  const kids = it.children || [], reg = kids.filter((e) => (e.season ?? 0) > 0), eps = reg.length ? reg : kids;
  const n = new Set(eps.map((e) => e.season ?? 0)).size;
  const count = eps.length || it.episodes || 0;
  return [n > 1 || reg.length ? tn(n, '1 säsong', '{n} säsonger') : '', count ? tn(count, '1 avsnitt', '{n} avsnitt') : '',
    it.episodeRuntime ? t('ca {v} per avsnitt', { v: fmtDur(it.episodeRuntime) }) : ''].filter(Boolean);
}
/** Avsnittets rad i listan: "44 min · 34 min kvar", "43 min · Sedd" */
export const episodeLine = (e: LengthLike): string =>
  [fmtDur(lenOf(e)), e.watched ? t('Sedd') : leftOf(e) ? t('{v} kvar', { v: fmtDur(leftOf(e)) }) : ''].filter(Boolean).join(' · ');
/**
 * Läget för en nedladdad titel (screens/Downloads.tsx): "34 min kvar" när den är påbörjad – samma regel och text som
 * titelsidan (leftOf) – annars "sedd", "utläst" eller "lyssnat" när den är klar, annars tom text.
 */
export function downloadState(e: { kind: string; duration?: number | null; position?: number | null; finished?: number | boolean | null }): string {
  if (e.finished) return e.kind === 'book' ? t('utläst') : e.kind === 'podcast' ? t('lyssnat') : t('sedd');
  const left = leftOf({ duration: e.duration, position: e.position });
  return left ? t('{v} kvar', { v: fmtDur(left) }) : '';
}

/** Dold titel (missing från /api/items/:id, docs/api.md): skanningen hittade inte filen, så titeln kan inte spelas.
 *  Samma text som webbens titelsida (web/js/views/item.js goneBox): vad som hjälper och hur länge sedd och framsteg
 *  finns kvar. Tom text när titeln finns (eller äldre server utan fältet). */
export function goneLine(m?: { since?: number | null; until?: number | null } | null, now = Date.now()): string {
  if (!m?.since) return '';
  const day = new Date(m.since * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const left = m.until ? Math.ceil((m.until * 1000 - now) / 86400e3) : null;
  const keep = left == null ? '' : left > 0 ? tn(left, 'Titeln och det du sett finns kvar i 1 dag till.', 'Titeln och det du sett finns kvar i {n} dagar till.')
    : t('Titeln tas bort vid nästa skanning om filen inte kommer tillbaka.');
  return [t('Filen hittades inte vid senaste skanningen {date} – anslut disken eller flytta tillbaka filen.', { date: day }), keep].filter(Boolean).join(' ');
}
