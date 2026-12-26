// Hemma via den publika adressen (docs/api.md, /api/local): välj serverns adress på hemnätet när den svarar rätt.
// Ingen import – testas med Node (test/local-home.test.js).
//
// Servern ger (över den sparade, inloggade adressen) sina hemadresser och ett prov: n och proof. Hemadressens
// /api/local/ping?n=… svarar med samma id och proof bara när förfrågan kommer från hemnätet. En annan maskin med
// samma IP på ett annat nät kan inte svara rätt, så appen skickar sin inloggning dit först när beviset stämmer.

/** remote = servern räknar förfrågan som utanför hemmet (saknas hos äldre servrar; bwcore.ts place) */
export interface LocalInfo { id: string; here?: boolean; remote?: boolean; addrs: string[]; n: string; proof: string }
/** Hämtar JSON från adressen utan inloggning, med tidsgräns (ms). Kastar vid fel. */
export type GetJson = (url: string, timeoutMs: number) => Promise<any>;

/** Så länge väntar appen på hemadressen innan den använder den sparade */
export const PROBE_MS = 800;

/** Är adressen redan en adress i hemnätet (IP i privata nät, .local/.lan/.home eller ett namn utan punkt)? */
export function isLocalUrl(url: string): boolean {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)\d{1,3}\.\d{1,3}(\.\d{1,3})?$/.test(host)) return true;
  return host === 'localhost' || !host.includes('.') || /\.(local|lan|home)$/.test(host);
}

const ORIGIN = /^https?:\/\/[^/\s?#@\\]+$/i;
const originOf = (url: string): string => { try { return new URL(url).origin.toLowerCase(); } catch { return ''; } };
/** Enhetens egen adress (127.x, localhost) är aldrig servern */
function isLoopback(url: string): boolean {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return true; }
  return host === 'localhost' || host.startsWith('127.') || host === '[::1]';
}

/**
 * Adresserna ur svaret som får provas (samma regler som LocalPick.kt, LocalPick.swift och HomePick.cs): bara origin,
 * aldrig telefonen själv (localhost, 127.x), http bara till adresser i hemnätet (https till vilken värd som helst –
 * certifikatet kontrolleras), inte den sparade adressen själv, inga dubbletter och högst fyra.
 */
export function candidates(info: Pick<LocalInfo, 'addrs'> | null | undefined, saved = ''): string[] {
  if (!info || !Array.isArray(info.addrs)) return [];
  const own = saved ? originOf(saved) : '';
  const out: string[] = [];
  for (const raw of info.addrs) {
    if (typeof raw !== 'string') continue;
    const a = raw.trim().replace(/\/+$/, '');
    if (!ORIGIN.test(a) || isLoopback(a)) continue;
    if (!/^https:\/\//i.test(a) && !isLocalUrl(a)) continue;
    const o = originOf(a);
    if (!o || (own && o === own) || out.some((x) => originOf(x) === o)) continue;
    out.push(a);
    if (out.length === 4) break;
  }
  return out;
}

/**
 * Provar alla hemadresser samtidigt. Svaret är den första som svarar med serverns id och rätt bevis inom ms, annars
 * null (servern är redan nådd hemifrån, inga adresser, fel svar eller inget svar i tid). saved = den sparade adressen
 * (provas inte).
 */
export function pickLocal(info: LocalInfo | null | undefined, get: GetJson, ms = PROBE_MS, saved = ''): Promise<string | null> {
  if (!info || info.here || !Array.isArray(info.addrs) || !info.id || !info.n || !info.proof) return Promise.resolve(null);
  const addrs = candidates(info, saved);
  if (!addrs.length) return Promise.resolve(null);
  return new Promise((done) => {
    let left = addrs.length, over = false;
    const finish = (v: string | null) => { if (!over) { over = true; clearTimeout(timer); done(v); } };
    const timer = setTimeout(() => finish(null), ms + 50);
    for (const a of addrs) {
      get(`${a}/api/local/ping?n=${encodeURIComponent(info.n)}`, ms)
        .then((r) => { if (r && r.id === info.id && r.proof === info.proof) finish(a); else if (--left === 0) finish(null); })
        .catch(() => { if (--left === 0) finish(null); });
    }
  });
}
