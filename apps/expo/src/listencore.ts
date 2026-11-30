// Fortsätt lyssna: Markera som färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna för en ljudbok eller ett
// poddavsnitt (menyn i screens/Books.tsx). Samma anrop och kroppar som webbens kortmeny (web/js/ui/cardmenu.js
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

/**
 * Gör valet och ger en funktion som ångrar det: tillbaka i hyllan, och efter färdig/ej påbörjad samma läge och
 * position som före (osedd och sedan positionen, som webbens Ångra).
 */
export async function runListenAction(post: Post, x: ListenTarget, a: ListenAction): Promise<() => Promise<void>> {
  const req = listenRequest(x, a);
  const r = await post(req.path, req.body);
  if (a === 'hide') return async () => { await post(`${listenBase(x)}/continue`, { hide: false }); };
  const prev = (r && r.prev) || {};
  return async () => {
    await post(`${listenBase(x)}/watched`, { watched: !!(prev.finished || prev.played) });
    if (prev.position > 0) await post(`${listenBase(x)}/continue`, { hide: false, position: prev.position });
  };
}
