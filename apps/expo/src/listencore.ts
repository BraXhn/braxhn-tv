// Fortsätt lyssna: Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna för en ljudbok eller ett
// poddavsnitt (menyn i screens/Books.tsx, på ljudbokssidan och i startsidans hylla), och korten i startsidans hylla
// (listenCards, ur /api/home listening). Samma anrop och kroppar som webbens kortmeny (web/js/ui/cardmenu.js
// listenActions) och filmernas /api/items/:id/watched och /continue – se docs/api.md. Ren logik utan React, så att den
// kan provas i Node (test/expo-listen.test.js).

export type ListenAction = 'finished' | 'notStarted' | 'hide';
export interface ListenTarget { type: 'book' | 'podcast'; id: number }
/** Anropet till servern: (sökväg, kropp) → svaret (api() med POST i appen) */
export type Post = (path: string, body: Record<string, unknown>) => Promise<any>;

/** Menyns val i ordning (texterna står med t() i screens/Books.tsx) */
export const LISTEN_ACTIONS: ListenAction[] = ['finished', 'notStarted', 'hide'];

export const listenBase = (x: ListenTarget) => x.type === 'podcast' ? `/api/podcasts/episodes/${Math.trunc(x.id)}` : `/api/audiobooks/book/${Math.trunc(x.id)}`;

/** Det appen skickar för valet */
export function listenRequest(x: ListenTarget, a: ListenAction): { path: string; body: Record<string, unknown> } {
  if (a === 'hide') return { path: `${listenBase(x)}/continue`, body: { hide: true } };
  return { path: `${listenBase(x)}/watched`, body: { watched: a === 'finished' } };
}

/** Det som spelas just nu (playingNow i music.ts): läget och bokens eller avsnittets id */
export interface PlayingNow { mode: 'music' | 'book' | 'podcast' | null; id: number | null }
/**
 * Ska spelaren stängas utan att spara före valet? Ja när färdig/ej påbörjad gäller boken/avsnittet som spelas – annars
 * skriver nästa sparning (var 15:e s) tillbaka positionen och valet ångras. Inte för Ta bort: den som lyssnar vidare
 * ska få tillbaka kortet, som servern gör. Samma som webben (stopSpoken) och Apple-appen (ListenMenu.swift).
 */
export function stopsPlayer(x: ListenTarget, a: ListenAction, now: PlayingNow | null | undefined): boolean {
  return a !== 'hide' && !!now && now.mode === x.type && now.id != null && Math.trunc(now.id) === Math.trunc(x.id);
}

/**
 * Gör valet och ger en funktion som ångrar det: tillbaka i hyllan, och efter färdig/ej påbörjad samma läge och
 * position som före (osedd och sedan positionen, som webbens Ångra). player: det som spelas och hur spelaren stängs
 * utan att spara (stopsPlayer) – stängs före anropet, så att ingen sparning hinner emellan.
 */
export async function runListenAction(post: Post, x: ListenTarget, a: ListenAction,
  player?: { now: () => PlayingNow | null; stop: () => unknown }): Promise<() => Promise<void>> {
  if (player && stopsPlayer(x, a, player.now())) await player.stop();
  const req = listenRequest(x, a);
  const r = await post(req.path, req.body);
  if (a === 'hide') return async () => { await post(`${listenBase(x)}/continue`, { hide: false }); };
  const prev = (r && r.prev) || {};
  return async () => {
    await post(`${listenBase(x)}/watched`, { watched: !!(prev.finished || prev.played) });
    if (prev.position > 0) await post(`${listenBase(x)}/continue`, { hide: false, position: prev.position });
  };
}

/** En rad i /api/home listening (server/homeshelves.js listening): påbörjade ljudböcker och poddavsnitt, senast först */
export interface ListenEntry {
  type: 'book' | 'podcast'; id: number; title: string; author?: string | null; cover?: boolean;
  podcast?: number; podcastTitle?: string | null; image?: boolean; duration?: number | null; position?: number | null;
}
/** Ett kort i startsidans Fortsätt lyssna: menyns mål, texterna, hur långt man kommit (0–1) och bilden */
export interface ListenCard { key: string; target: ListenTarget; title: string; sub: string; frac: number; cover: boolean; podcast: number | null }

/** Korten i startsidans hylla; okända rader hoppas över och en äldre server utan listening ger inga kort */
export function listenCards(list: unknown): ListenCard[] {
  if (!Array.isArray(list)) return [];
  const out: ListenCard[] = [];
  for (const x of list as Partial<ListenEntry>[]) {
    if (!x || (x.type !== 'book' && x.type !== 'podcast') || !Number.isFinite(x.id)) continue;
    const book = x.type === 'book', d = x.duration || 0, p = x.position || 0;
    out.push({
      key: `${x.type}:${x.id}`, target: { type: x.type, id: x.id as number }, title: x.title || '',
      sub: (book ? x.author : x.podcastTitle) || '', frac: d > 0 && p > 0 ? Math.min(1, p / d) : 0,
      cover: !!(book ? x.cover : x.image), podcast: book ? null : x.podcast ?? null,
    });
  }
  return out;
}
