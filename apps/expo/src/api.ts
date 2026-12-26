// Anrop till BraXhn TV-servern: adress, inloggning (token i enhetens säkra lagring), begripliga fel på appens språk
// och adresser till bilder. Samma API som iOS- och Android-apparna (test/contracts/apps.json i repot).
import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { isLocalUrl, pickLocal, type LocalInfo } from './localpick';
import * as bwc from './bwcore';
import { acceptLanguage, t } from './i18n';
import type { NextEpisode } from './skipcore';
import type { ListenEntry } from './listencore';

export class ApiError extends Error {
  status: number; data: any;
  constructor(message: string, status = 0, data: any = null) { super(message); this.status = status; this.data = data; }
}

const mem: Record<string, string | null> = {};
const store = {
  async get(k: string) {
    if (Platform.OS === 'web') { try { return globalThis.localStorage?.getItem(k) ?? null; } catch { return mem[k] ?? null; } }
    try { return await SecureStore.getItemAsync(k); } catch { return mem[k] ?? null; }
  },
  async set(k: string, v: string | null) {
    mem[k] = v;
    if (Platform.OS === 'web') { try { v == null ? globalThis.localStorage?.removeItem(k) : globalThis.localStorage?.setItem(k, v); } catch {} return; }
    try { v == null ? await SecureStore.deleteItemAsync(k) : await SecureStore.setItemAsync(k, v); } catch {}
  },
};

/** Inställningar i telefonen som inte hör till en server (t.ex. språket, bx.lang) */
export const loadPref = (k: string) => store.get(k);
export const savePref = (k: string, v: string | null) => store.set(k, v);

// userId = profilen som är inloggad (från /api/status eller profilbytet); bildtoken sparas per profil.
// saved = adressen i serverlistan; server = adressen som används just nu: den sparade, eller serverns adress på
// hemnätet när appen är hemma (goHomeIfHere nedan)
export const session = { server: '', saved: '', token: '', userId: 0, imgToken: '', imgUntil: 0 };

/** Adressen som användaren skrev → fullständig adress. Domännamn får https, IP-adresser och namn i hemnätet http och port 8420. */
export function normalizeServer(input: string): string {
  let s = input.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const host = s.split('/')[0].split(':')[0];
  const local = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || !host.includes('.') || /\.(local|lan|home)$/i.test(host);
  if (!local) return 'https://' + s;
  return 'http://' + (s.includes(':') ? s : s + ':8420');
}

// ---------- sparade servrar ----------
// Listan (adress, namn, vem som är inloggad) och varje servers inloggning sparas var för sig i enhetens säkra lagring.
// user = kontot som loggade in (ifyllt när lösenordet behövs igen), profile = profilen som används just nu.
// Servern tar bort den gamla inloggningen vid profilbyte, så varje server har en token: den valda profilens.
export interface Server { id: string; url: string; user: string; profile?: string }
export const servers: Server[] = [];
let currentId = '';
export const currentServer = () => servers.find((x) => x.id === currentId) || null;
/** Namnet som visas för en server: värdnamnet utan protokoll och standardport */
export const serverLabel = (sv: Server) => sv.url.replace(/^https?:\/\//i, '').replace(/:8420$/, '');
const saveList = () => store.set('bx.servers', JSON.stringify(servers));
const tokenKey = (id: string) => 'bx.token.' + id;
const imgKey = (id: string) => 'bx.img.' + id; // bildtoken per profil: { [profilens id]: { token, until } }

/** Läser listan vid start. Svaret är servern som ska öppnas direkt (precis en sparad), annars null. */
export async function loadServers(): Promise<Server | null> {
  servers.length = 0;
  try { const l = JSON.parse((await store.get('bx.servers')) || '[]'); if (Array.isArray(l)) servers.push(...l.filter((x) => x && x.id && x.url)); } catch {}
  return servers.length === 1 ? servers[0] : null;
}
/** Väljer servern för alla anrop. false = ingen sparad inloggning (lösenordet behövs igen). */
export async function selectServer(id: string): Promise<boolean> {
  const sv = servers.find((x) => x.id === id);
  if (!sv) return false;
  currentId = id;
  session.server = sv.url; session.saved = sv.url; session.token = (await store.get(tokenKey(id))) || '';
  resetBandwidth();
  session.userId = 0; session.imgToken = ''; session.imgUntil = 0;
  return !!session.token;
}
/** Sparar en ny inloggning: samma adress och användare ersätter den gamla posten */
export async function addServer(url: string, user: string, token: string): Promise<Server> {
  let sv = servers.find((x) => x.url === url && x.user.toLowerCase() === user.toLowerCase());
  if (!sv) { sv = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), url, user }; servers.push(sv); }
  sv.user = user;
  await saveList();
  await store.set(tokenKey(sv.id), token);
  await selectServer(sv.id);
  return sv;
}
export async function removeServer(id: string) {
  const i = servers.findIndex((x) => x.id === id);
  if (i < 0) return;
  servers.splice(i, 1);
  await saveList();
  await store.set(tokenKey(id), null);
  await store.set(imgKey(id), null);
  if (currentId === id) { currentId = ''; session.server = ''; session.saved = ''; session.token = ''; session.userId = 0; session.imgToken = ''; session.imgUntil = 0; }
}
/** Sparar profilens namn i serverlistan (visas under servern i Välj server) */
export async function rememberProfile(name: string) {
  const sv = currentServer();
  if (!sv || sv.profile === name) return;
  sv.profile = name; await saveList();
}

// ---------- profiler (som webbens "Vem tittar?") ----------
export interface Profile { id: number; name: string; owner?: boolean; kid?: boolean; maxAge?: number | null; hasPin?: boolean; color?: string | null }
/** liveTv: profilen har kanaler att se (/api/status räknar med barnprofilens åldersgräns) – saknas från äldre servrar */
export interface UserInfo { id: number; name: string; is_admin?: number; kid?: boolean; profiles?: number; color?: string | null; canDownload?: boolean; liveTv?: boolean }
export const listProfiles = () => api<{ current: number; profiles: Profile[] }>('/api/profiles');
/** Byter profil. Servern tar bort den gamla inloggningen och ger en ny token för profilen, som ersätter den sparade.
 *  Barnprofilens begränsningar sköter servern efter token. Fel PIN ger ApiError med data.needPin (data.needPassword
 *  när en barnprofil byter till en profil utan PIN med högre åldersgräns – då krävs huvudkontots lösenord). */
export async function switchProfile(id: number, secret: { pin?: string; password?: string } = {}): Promise<UserInfo> {
  const r = await api<{ token: string; user: UserInfo }>('/api/profiles/switch', { method: 'POST', body: { id, ...secret } });
  if (!r?.token || !r.user) throw new ApiError(t('Kunde inte byta profil – försök igen.'));
  session.token = r.token;
  if (currentId) await store.set(tokenKey(currentId), r.token);
  await rememberProfile(r.user.name);
  await setProfile(r.user.id);
  return r.user;
}

/** Loggar ut från den valda servern (den finns kvar i listan och frågar efter lösenordet nästa gång) */
export async function signOut() {
  if (currentId) { await store.set(tokenKey(currentId), null); await store.set(imgKey(currentId), null); }
  session.token = ''; session.userId = 0; session.imgToken = ''; session.imgUntil = 0;
  resetBandwidth();
}

function netError(e: any): ApiError {
  const m = String(e?.message || e);
  if (/abort|timed? ?out/i.test(m)) return new ApiError(t('Servern svarade inte i tid – försök igen.'));
  return new ApiError(t('Kunde inte ansluta till servern. Kontrollera adressen och att telefonen är på samma nät. Utanför hemmet behövs en https-adress.'));
}
function httpText(code: number): string {
  if (code === 401) return t('Inloggningen gäller inte längre – logga in igen.');
  if (code === 404) return t('Finns inte på servern (404). Servern kan vara äldre än appen.');
  if (code === 429) return t('För många försök – vänta en stund och försök igen.');
  if (code === 502 || code === 504) return t('Servern svarar inte ({code}). Via BraXhn Relay kan hemservern vara avstängd.', { code });
  if (code === 503) return t('Servern är tillfälligt otillgänglig – försök igen om en stund.');
  if (code === 507) return t('Serverns disk är full – säg till den som sköter servern.');
  return t('Servern svarade {code}', { code });
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null) { onUnauthorized = fn; }

export async function api<T = any>(path: string, opts: { method?: string; body?: any; server?: string; auth?: boolean; timeout?: number } = {}): Promise<T> {
  const base = opts.server ?? session.server;
  if (!base) throw new ApiError(t('Ingen server är vald.'));
  // Accept-Language: servern svarar med fel och hyllnamn på appens språk (om profilen inte valt ett eget i webben)
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': acceptLanguage() };
  const sent = opts.auth !== false ? session.token : '';
  if (sent) headers.Authorization = 'Bearer ' + sent;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout ?? 20000);
  let res: Response;
  try { res = await fetch(base + path, { method: opts.method || 'GET', headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: ctl.signal }); }
  catch (e) {
    // Hemadressen svarar inte längre (t.ex. utanför hemmet nu): tillbaka till den sparade adressen och ett nytt försök
    if (opts.server === undefined && base === session.server && session.saved && base !== session.saved) { session.server = session.saved; return api<T>(path, opts); }
    throw netError(e);
  }
  finally { clearTimeout(timer); }
  let data: any = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (!res.ok) {
    // Serverns egen förklaring går först (t.ex. skärmtid, rättigheter, för många strömmar)
    const err = new ApiError((data && typeof data.error === 'string' && data.error) || httpText(res.status), res.status, data);
    // Bara om token fortfarande är den som skickades: ett anrop som startade före ett profilbyte (den gamla token är
    // borttagen på servern) ska inte logga ut den nya profilen
    if (res.status === 401 && sent && sent === session.token && !data?.need2fa && !data?.needPin && !data?.needPassword) onUnauthorized?.();
    throw err;
  }
  return data as T;
}

// ---------- bildtoken ----------
// Bilder laddas via adress och kan inte skicka Authorization på alla plattformar, så de får en egen token (?t=) som
// gäller en vecka. Servern sparar högst 50 per användare och tar bort de äldsta (server/auth.js IMG_MAX), så appen
// sparar sin token per server och profil och förnyar den bara när det är mindre än ett dygn kvar, eller när servern
// svarar 401 på en bild. Annars skulle varje appstart skapa en ny och knuffa ut de andra apparnas.
const RENEW_BEFORE = 86400e3;
const imgListeners = new Set<() => void>();
let imgVersion = 0;
const imgChanged = () => { imgVersion++; imgListeners.forEach((fn) => fn()); };
/** För useSyncExternalStore: bilderna ritas om när bildtoken byts */
export const imageToken = {
  subscribe(fn: () => void) { imgListeners.add(fn); return () => { imgListeners.delete(fn); }; },
  version: () => imgVersion,
};
async function readImgTokens(): Promise<Record<string, { token: string; until: number }>> {
  if (!currentId) return {};
  try { const m = JSON.parse((await store.get(imgKey(currentId))) || '{}'); return m && typeof m === 'object' ? m : {}; } catch { return {}; }
}
async function saveImgToken(token: string, until: number) {
  if (!currentId || !session.userId) return;
  const m = await readImgTokens();
  for (const k of Object.keys(m)) if (!(m[k]?.until > Date.now())) delete m[k]; // utgångna
  if (token) m[session.userId] = { token, until }; else delete m[session.userId];
  await store.set(imgKey(currentId), Object.keys(m).length ? JSON.stringify(m) : null);
}
let imgPending: Promise<void> | null = null;
/** Ser till att det finns en bildtoken som gäller minst ett dygn till: först i minnet, sedan i lagringen, sist en ny */
export function ensureImageToken(): Promise<void> {
  if (session.imgToken && session.imgUntil - Date.now() > RENEW_BEFORE) return Promise.resolve();
  if (!imgPending) imgPending = (async () => {
    try {
      if (session.userId) {
        const t = (await readImgTokens())[session.userId];
        if (t?.token && t.until - Date.now() > RENEW_BEFORE) {
          if (t.token !== session.imgToken) { session.imgToken = t.token; session.imgUntil = t.until; imgChanged(); }
          return;
        }
      }
      const user = session.userId, server = session.server;
      const r = await api<{ token: string; ttl: number }>('/api/media-token', { method: 'POST' });
      if (user !== session.userId || server !== session.server) return; // profilen eller servern byttes under tiden
      session.imgToken = r.token; session.imgUntil = Date.now() + Math.max(60, r.ttl || 0) * 1000;
      await saveImgToken(session.imgToken, session.imgUntil);
      imgChanged();
    } catch {} finally { imgPending = null; }
  })();
  return imgPending;
}
/** Byter till profilen som /api/status eller profilbytet säger: hämtar profilens sparade bildtoken (eller en ny) */
export async function setProfile(userId: number) {
  if (userId === session.userId && session.imgToken) return;
  session.userId = userId; session.imgToken = ''; session.imgUntil = 0;
  imgChanged();
  await ensureImageToken();
}
let imgChecked = 0;
/** En bild gick inte att ladda: fråga servern om det var bildtoken (401, t.ex. utknuffad av taket) och förnya den
 *  då. Högst en kontroll per minut, så att en bild som saknas på servern (404) inte ger en ström av anrop. */
export async function imageFailed(url: string) {
  if (!session.imgToken || !url.includes('t=' + session.imgToken) || Date.now() - imgChecked < 60e3) return;
  imgChecked = Date.now();
  try {
    const res = await fetch(url, { method: 'GET' });
    if (res.status !== 401 || !url.includes('t=' + session.imgToken)) return;
  } catch { return; }
  await saveImgToken('', 0);
  session.imgToken = ''; session.imgUntil = 0;
  await ensureImageToken();
}
export function imageUrl(id: number, type: 'poster' | 'backdrop' | 'thumb' = 'poster', w = 300): string {
  return `${session.server}/api/image/${id}/${type}?w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
}
/** En relativ bildadress från servern (t.ex. nextEpisode.image) med bredd och appens bildtoken, som imageUrl */
export function imagePathUrl(path: string, w = 300): string {
  return `${session.server}${path}${path.includes('?') ? '&' : '?'}w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
}
export const absolute = (url: string) => (/^https?:/i.test(url) ? url : session.server + url);
/** En relativ bildadress som ska hämtas som den är (förhandsbildernas ark, trickcore.ts) med appens bildtoken */
export function tokenPathUrl(path: string): string {
  return `${session.server}${path}${session.imgToken ? (path.includes('?') ? '&' : '?') + 't=' + session.imgToken : ''}`;
}

// ---------- typer (det appen använder ur svaren) ----------
export interface MediaItem {
  id: number; kind: 'movie' | 'show' | 'episode' | string; title: string; year: number | null; library: number;
  poster: boolean; backdrop: boolean; thumb: boolean; duration: number | null; position?: number; watched?: boolean;
  season?: number; episode?: number; show?: number; showTitle?: string; showPoster?: boolean; height?: number | null;
  overview?: string | null; genres?: string[]; rating?: number | null; cert?: string | null;
  episodes?: number; watchedEpisodes?: number; seasons?: number; phThumb?: string; showPh?: string; ph?: string;
  /** Speltid i sekunder (filen, annars TMDB) och seriens ungefärliga avsnittslängd – saknas när okänd eller äldre server */
  runtime?: number; episodeRuntime?: number;
  /** Förhandsbilder vid spolning finns (/api/items/:id/trickplay, trickcore.ts) – saknas hos äldre servrar */
  trickplay?: boolean;
}
export interface ItemDetail extends MediaItem {
  children?: MediaItem[]; next?: (MediaItem & { position?: number }) | null; inWatchlist?: boolean;
  defaultAudio?: number | null; audio?: { index: number }[]; similar?: MediaItem[];
  /** Kortet i slutet (skipcore.ts nextCard; saknas hos äldre servrar) */
  nextEpisode?: NextEpisode | null;
  /** Avsnitt: nästa avsnitt som profilen får se (skipcore.ts nextToPlay; saknas hos äldre servrar) */
  nextId?: number | null;
}
export interface Library { id: number; name: string; type: string; count?: number }
/** listening: Fortsätt lyssna (påbörjade ljudböcker och poddavsnitt, listencore.ts) – saknas från äldre servrar */
export interface HomeResponse { continue: MediaItem[]; rows: { title: string; library?: Library; items: MediaItem[] }[]; watchlist: MediaItem[]; recommended?: MediaItem[]; listening?: ListenEntry[] }
export interface Playback {
  mode: 'direct' | 'remux' | 'transcode'; url: string; duration: number | null; reasons?: string[]; quality?: string;
  intro?: { start: number; end: number } | null; credits?: number | null; remote?: boolean; audioSelected?: string | null;
  /** Kontots val (/api/me/playback-prefs): hoppa över av sig själv, och nästa avsnitt efter nedräkningen */
  recap?: { start: number; end: number } | null; autoSkip?: { intro?: boolean; recap?: boolean; credits?: boolean } | null;
  autoNext?: { enabled: boolean; countdown: number; stillWatching?: number; stillWatchingMinutes?: number } | null;
  /** TS-remux av en fil med öppen GOP (bara till AVPlayer, avp=1): spolning utanför bufferten startar om strömmen
   *  (seekcore.ts gopRestart). gopIdr: andra nyckelbilden – före den börjar filen på en IDR-bild */
  gop?: 'tc' | 'ra' | null; gopIdr?: number;
}

/** Var uppspelningen ska börja: som webben – under två minuter (eller en fjärdedel av korta klipp) börjar titeln om */
export function resumeAt(pos?: number | null, dur?: number | null): number {
  const p = pos || 0, d = dur && dur > 0 ? dur : 1e9;
  return p > 0 && p >= Math.min(120, d * 0.25) ? p : 0;
}
export const sxe = (it: MediaItem) => (it.season != null && it.episode != null ? t('S{s} · A{e}', { s: it.season, e: it.episode }) : '');
export { fmtDur } from './lengthcore'; // speltid: lengthcore.ts (samma som webben)
export function fmtTime(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}

/** Ljudformat som telefonens spelare klarar – annat kodar servern om (server/music.js streamTrack, parametern a) */
export function audioCaps(): string {
  if (Platform.OS === 'ios') return 'mp3,aac,flac'; // AVPlayer: inte Ogg (Opus/Vorbis)
  return 'mp3,aac,flac,opus,vorbis'; // Android (ExoPlayer) och webbläsare
}
/** Förmågorna appen anger för /playback – som de andra apparna gör, efter vad enhetens spelare klarar.
 *  nhls=1: telefonens egen HLS-spelare (AVPlayer, ExoPlayer) – spellistan säger då var uppspelningen börjar
 *  (EXT-X-START), så att spelaren inte först hämtar början av filmen och sedan spolar (start och omstart vid spolning).
 *  Inte i webbläget: Chromes HLS bryr sig inte om taggen.
 *  avp=1 (iPhone, AVPlayer) och exo=1 (Android, ExoPlayer): vilken spelare det är. Servern kodar om Fortsätt titta i
 *  filer med öppen GOP för AVPlayer (bilden kommer annars många sekunder efter ljudet), inte för ExoPlayer. */
export function playbackCaps(): Record<string, string> {
  if (Platform.OS === 'ios') return { c: 'mp4', v: 'h264,hevc', a: 'aac,ac3,eac3,mp3,flac,alac', hdr: '0', dv: '0', nhls: '1', avp: '1' };
  if (Platform.OS === 'android') return { c: 'mp4,webm,mkv', v: 'h264,hevc,vp9', a: 'aac,mp3,opus,vorbis,flac', hdr: '0', dv: '0', nhls: '1', exo: '1' };
  return { c: 'mp4,webm', v: 'h264,vp9,vp8', a: 'aac,mp3,opus,vorbis,flac', hdr: '0', dv: '0' };
}
/** Frågesträngen till /playback. Förvärmningen (warm) skickar samma utan ljudspår – servern väljer profilens förval. */
// prev: strömmen som den nya ersätter (spolning i en omkodning, seekcore.ts) – servern stoppar den direkt.
// bw: uppkopplingen utanför hemmet (kbit/s, bandwidth nedan) – förvärmningen och uppspelningen skickar samma.
export function playbackQuery(o: { start?: number; audio?: number | null; warm?: boolean; prev?: string; bw?: number | null }): string {
  const q: Record<string, string> = { ...playbackCaps() };
  if (o.start && o.start >= 1) q.start = String(Math.floor(o.start));
  if (o.bw && o.bw > 0) q.bw = String(Math.round(o.bw));
  if (o.warm) q.warm = '1'; else if (o.audio != null) q.audio = String(o.audio);
  if (o.prev && !o.warm) q.prev = o.prev;
  return Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}
/** Servern startar strömmen redan när fingret landar på Spela (se docs/api.md, warm=1) – tyst om det inte går.
 *  Utanför hemmet utan färsk mätning förvärms inget (servern kan inte förutse valet utan bw); appen mäter i stället. */
const warmed = new Map<string, number>();
export function warmPlay(id: number, start = 0) {
  const key = bwc.pairKey(id, start);
  const bw = warmBw(id, start);
  if (bw == null && bwAway()) { measureBandwidth().catch(() => {}); return; }
  if (Date.now() - (warmed.get(key) || 0) < 15000) return;
  if (warmed.size > 100) warmed.clear();
  warmed.set(key, Date.now());
  api(`/api/items/${id}/playback?${playbackQuery({ start, warm: true, bw })}`).catch(() => {});
}

// ---------- uppkopplingen utanför hemmet ----------
// Reglerna står i bwcore.ts. here = servern såg förfrågan som hemma och remote = servern räknar den som utanför
// hemmet (båda från /api/local till den sparade adressen); null = okänt (inget svar än, äldre server).
const net = { meter: new bwc.Meter(), pairs: new bwc.Pairs(), here: null as boolean | null, remote: null as boolean | null, running: null as Promise<number> | null };
/** Är appen utanför hemmet (då skickas bw)? Okänt räknas inte som utanför: då väljer servern själv. */
export const bwAway = () => bwc.away({ savedIsLocal: !session.saved || isLocalUrl(session.saved), viaHome: viaHome(), here: net.here, remote: net.remote });
/** Mätningen som pågår, annars en ny: 4 MB från /api/speedtest i högst en sekund */
export function measureBandwidth(): Promise<number> {
  if (net.running) return net.running;
  const base = session.server, token = session.token;
  if (!base || !token || typeof XMLHttpRequest === 'undefined') return Promise.resolve(0);
  net.running = bwc.sample(`${base}/api/speedtest?kb=${bwc.SAMPLE_KB}&n=${Date.now()}`, { Authorization: 'Bearer ' + token },
    { xhr: () => new XMLHttpRequest() as unknown as bwc.XhrLike, now: () => globalThis.performance?.now?.() ?? Date.now() })
    .then((k) => { if (k > 0 && token === session.token) net.meter.note(k, Date.now()); return k; })
    .finally(() => { net.running = null; });
  return net.running;
}
/** Mät i bakgrunden om appen är utanför hemmet och saknar en färsk mätning (appen öppnas, titelsidan öppnas) */
export function refreshBandwidth() { if (session.token && bwAway() && !net.meter.fresh(Date.now())) measureBandwidth().catch(() => {}); }
/** bw till förvärmningen (null = förvärm inte nu); kommer ihåg värdet för uppspelningen */
function warmBw(id: number, start: number): number | null {
  const key = bwc.pairKey(id, start), now = Date.now();
  const bw = bwc.forWarm(bwAway(), net.pairs.get(key, now), net.meter.fresh(now));
  if (bw != null) net.pairs.put(key, bw, now);
  return bw;
}
/** bw till uppspelningen: samma som förvärmningen, annars färsk mätning, annars en mätning som får ta högst 1,5 s */
export function playBw(id: number, start = 0): Promise<number | null> {
  const now = Date.now();
  return bwc.forPlay(bwAway(), net.pairs.get(bwc.pairKey(id, start), now), net.meter.fresh(now), measureBandwidth);
}
/** Färsk mätning utanför hemmet utan att vänta (spolning i en omkodning), annars null */
export const currentBw = (): number | null => (bwAway() ? net.meter.fresh(Date.now()) || null : null);
/** Ny server eller utloggning: mätningen gäller inte längre */
function resetBandwidth() { net.meter.clear(); net.pairs.clear(); net.here = null; net.remote = null; }

// ---------- hemma via den publika adressen ----------
// Servern ger sina adresser på hemnätet (/api/local). Svarar en av dem rätt på provet inom 800 ms (localpick.ts)
// används den för allt – API, strömmar och bilder – så att uppspelningen går direkt i hemnätet med hemmets kvalitet
// i stället för via reläet eller routern. Den sparade adressen ändras inte; svarar hemadressen inte längre går api()
// tillbaka till den. Provet görs när servern öppnas och när appen kommer tillbaka till förgrunden.
async function getJson(url: string, timeoutMs: number): Promise<any> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    // X-BraXhn-Home: appens egen rubrik – först då bevisar pingen hemmets publika adress (server/homewan.js)
    const res = await fetch(url, { headers: { Accept: 'application/json', 'X-BraXhn-Home': '1' }, signal: ctl.signal });
    if (!res.ok) throw new Error(String(res.status));
    return await res.json();
  } finally { clearTimeout(timer); }
}
let localGen = 0, localAt = 0;
/** Byter till serverns hemadress när appen är hemma, annars tillbaka till den sparade. true = hemadressen används. */
export async function goHomeIfHere(): Promise<boolean> {
  const saved = session.saved, token = session.token, gen = ++localGen;
  localAt = Date.now();
  if (!saved || !token || isLocalUrl(saved)) return false;
  let info: LocalInfo | null = null;
  try { info = await api<LocalInfo>('/api/local', { server: saved, timeout: 5000 }); } catch {
    // Inget svar: hemma eller utanför är okänt – appen gissar inte (bwcore.ts place), servern väljer själv
    if (gen === localGen && saved === session.saved) { net.here = null; net.remote = null; }
    return session.server !== saved;
  }
  const hit = await pickLocal(info, getJson, undefined, saved);
  // Servern, profilen eller ett nyare prov kom emellan: låt det gälla
  if (gen !== localGen || saved !== session.saved || token !== session.token) return session.server !== session.saved;
  session.server = hit || saved;
  net.here = !!info?.here;
  net.remote = typeof info?.remote === 'boolean' ? info.remote : null;
  // Utanför hemmet: uppkopplingen mäts nu i bakgrunden, så att starten inte behöver vänta på den
  refreshBandwidth();
  return !!hit;
}
/** Hemadressen svarade inte (t.ex. en nedladdning som avbröts när man lämnade hemmet): tillbaka till den sparade */
export function leaveHome() { if (session.saved) session.server = session.saved; }
/** Används appen via hemadressen just nu? (visas under Konto) */
export const viaHome = () => !!session.server && !!session.saved && session.server !== session.saved;
AppState.addEventListener('change', (st) => {
  if (st === 'active' && session.token && Date.now() - localAt > 30000) goHomeIfHere().catch(() => {});
});
