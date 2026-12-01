// Nedladdning för offline (filmer, avsnitt, album, spellistor, ljudböcker och poddavsnitt) – logiken utan telefonens filsystem: posterna i Nedladdat, kön, positioner som väntar på att
// skickas, val av lokal fil, undertexter och skärmtid utan nät. Bara i18n.ts importeras (inget från telefonen): testas
// med Node (test/expo-offline.test.js). Filerna, nedladdningen och serveranropen sköter offline.ts.
import { fmtNum, t } from './i18n';

/** podcast = ett poddavsnitt (en ljudfil); episode = ett avsnitt av en serie; album = ett musikalbum (en fil per låt);
 *  playlist = en egen spellista (en fil per låt, som albumet) */
export type Kind = 'movie' | 'episode' | 'book' | 'podcast' | 'album' | 'playlist';
export type DlState = 'queued' | 'preparing' | 'downloading' | 'paused' | 'error' | 'done';
/** En fil i posten: filmen, poddavsnittet, en av bokens ljudfiler (offset = var filen börjar i boken) eller en av
 *  albumets låtar (id = låtens id, med titel, artist, nummer och skiva för kön utan nät) */
export interface DlFile {
  name: string; size: number; done: boolean; id?: number; offset?: number; duration?: number;
  title?: string; artist?: string | null; track?: number | null; disc?: number | null;
  /** Spellistans låt: albumet den kommer från (för kön och omslaget) */
  album?: string | null; albumId?: number | null; artistId?: number | null; cover?: boolean;
  /** Albumets låt: försök som misslyckats, och missing = gick inte att hämta (albumet är delvis nedladdat) */
  tries?: number; missing?: boolean;
}
export interface DlSub { name: string; lang: string | null; label: string; forced: boolean }
/** Position som sparats utan kontakt med servern: skickas med at (Unix-sekunder) när nätet är tillbaka.
 *  played = poddavsnittet lyssnades till slut (skickas som played: true). shuffle = avsnittet spelades i Blanda
 *  (skickas som shuffle: true, så att Fortsätt titta inte rubbas – shufflecore.ts progressBody). */
export interface Pending { pos: number; at: number; dur?: number; speed?: number; played?: boolean; shuffle?: boolean }
export interface Chapter { start: number; end?: number; title: string }
export interface DlEntry {
  key: string; kind: Kind; id: number; title: string; sub: string;
  show?: { id: number; title: string } | null; season?: number | null; episode?: number | null;
  q: string; state: DlState; prep: number; got: number; size: number; error?: string | null;
  files: DlFile[]; subs: DlSub[]; duration: number; position: number;
  author?: string | null; narrator?: string | null; chapters?: Chapter[]; speed?: number;
  /** Poddens id (poddavsnitt): för bilden och för att visa avsnitten per podd */
  podcast?: number | null;
  /** Albumets artist (album) */
  artistId?: number | null; year?: number | null;
  /** Omslaget/affischen finns som fil (key + '.jpg') */
  art?: boolean;
  added: number; done?: number; finished?: number; played?: number;
  pending?: Pending | null;
  /** Väntande nedladdning som kan fortsätta (DownloadTask.savable() på iPhone) */
  resume?: { url: string; fileUri: string; isDirectory: boolean; headers?: Record<string, string>; resumeData?: string } | null;
  /** Filens storlek enligt servern när nedladdningen började – en annan storlek betyder en ny fil: börja om */
  expect?: number;
}

export const ACTIVE: DlState[] = ['queued', 'preparing', 'downloading'];
export const isActive = (e: DlEntry) => ACTIVE.includes(e.state);
/** Nyckeln: b = bok, p = poddavsnitt, a = album, l = spellista, v = film eller avsnitt (filmernas, böckernas, poddarnas,
 *  albumens och spellistornas id kan vara samma tal) */
export const keyOf = (kind: Kind | string, id: number) => (kind === 'book' ? 'b' : kind === 'podcast' ? 'p' : kind === 'album' ? 'a' : kind === 'playlist' ? 'l' : 'v') + (Math.floor(+id) || 0);
/** Musik: en fil per låt, låtarna spelas i musikkön (album och spellistor) */
export const isMusic = (e: { kind: Kind | string }) => e.kind === 'album' || e.kind === 'playlist';
/** Film eller avsnitt (en fil som servern gör om för telefonen, med kvalitet och undertexter) – inte ljud */
export const isVideo = (e: { kind: Kind | string }) => e.kind === 'movie' || e.kind === 'episode';
/** Mappen för en server och profil: nedladdningar gäller alltid en profil på en server */
const cleanId = (serverId: string) => String(serverId).replace(/[^a-z0-9]/gi, '').slice(0, 40) || 'x';
export const scopeOf = (serverId: string, uid: number) => `${cleanId(serverId)}-${Math.floor(+uid) || 0}`;
/** Hör mappen till servern (alla dess profiler)? */
export const scopeOfServer = (scope: string, serverId: string) => scope.startsWith(cleanId(serverId) + '-');

// ---------- kvalitet ----------
// Servern gör en mobilanpassad MP4 (server/offline.js): orig (full upplösning, originalfilen när den redan passar),
// 1080, 720 och 480 – med de här bithastigheterna (kbit/s) plus 160 för ljudet.
const KBPS: Record<string, number> = { '1080': 6000, '720': 3000, '480': 1200 };
export const estimateBytes = (q: string, dur?: number | null) => (KBPS[q] && dur && dur > 0 ? Math.round(((KBPS[q] + 160) * 1000) / 8 * dur) : 0);
export interface QualityOption { q: string; label: string; hint: string; bytes: number }
/** Kvaliteterna som går att välja för en titel (inga steg över filmens egen höjd, utom 480 som alltid finns) */
export function qualityOptions(height?: number | null, duration?: number | null): QualityOption[] {
  const all: QualityOption[] = [
    { q: '480', label: '480p', hint: t('minst – räcker på telefonen'), bytes: estimateBytes('480', duration) },
    { q: '720', label: '720p', hint: t('skarpare'), bytes: estimateBytes('720', duration) },
    { q: '1080', label: '1080p', hint: t('för surfplatta'), bytes: estimateBytes('1080', duration) },
    { q: 'orig', label: t('Full upplösning'), hint: t('störst'), bytes: 0 },
  ];
  return all.filter((o) => o.q === '480' || o.q === 'orig' || !height || +o.q <= Math.max(480, height));
}
export const qualityLabel = (q: string) => (q === 'orig' ? t('Full upplösning') : q + 'p');

// ---------- poster ----------
interface VideoLike { id: number; kind: string; title: string; year?: number | null; showTitle?: string; show?: number; season?: number; episode?: number; duration?: number | null; position?: number; watched?: boolean }
export function videoEntry(it: VideoLike, q: string, now = Date.now()): DlEntry {
  const ep = it.kind === 'episode';
  return {
    key: keyOf(it.kind, it.id), kind: ep ? 'episode' : 'movie', id: it.id, title: it.title,
    sub: ep ? [it.showTitle || '', it.season != null && it.episode != null ? t('S{s} · A{e}', { s: it.season, e: it.episode }) : ''].filter(Boolean).join(' · ') : it.year ? String(it.year) : '',
    show: ep && it.show ? { id: it.show, title: it.showTitle || '' } : null, season: it.season ?? null, episode: it.episode ?? null,
    q, state: 'queued', prep: 0, got: 0, size: 0, error: null, files: [{ name: keyOf(it.kind, it.id) + '.mp4', size: 0, done: false }], subs: [],
    duration: it.duration || 0, position: it.watched ? 0 : it.position || 0, added: now,
  };
}
interface BookLike { id: number; title: string; author?: string | null; narrator?: string | null; duration?: number | null; position?: number; speed?: number; chapters?: Chapter[]; files: { id: number; offset: number; duration: number }[] }
export function bookEntry(b: BookLike, now = Date.now()): DlEntry {
  const key = keyOf('book', b.id);
  return {
    key, kind: 'book', id: b.id, title: b.title, sub: b.author || '', author: b.author || null, narrator: b.narrator || null,
    q: 'a', state: 'queued', prep: 100, got: 0, size: 0, error: null, subs: [],
    files: b.files.map((f, i) => ({ name: `${key}.${i}.audio`, size: 0, done: false, id: f.id, offset: f.offset, duration: f.duration })),
    duration: b.duration || 0, position: b.position || 0, speed: b.speed || 1,
    chapters: (b.chapters || []).slice(0, 500).map((c) => ({ start: c.start, end: c.end, title: c.title })), added: now,
  };
}

interface PodEpisodeLike { id: number; podcast?: number | null; podcastTitle?: string | null; title: string; duration?: number | null; position?: number; played?: boolean }
/** Ett poddavsnitt: en ljudfil, som hämtas från adressen i GET /api/podcasts/episodes/:id/play (mediatoken för avsnittet) */
export function podEpisodeEntry(ep: PodEpisodeLike, now = Date.now()): DlEntry {
  const key = keyOf('podcast', ep.id), d = ep.duration || 0;
  return {
    key, kind: 'podcast', id: ep.id, title: ep.title, sub: ep.podcastTitle || '', author: ep.podcastTitle || null, podcast: ep.podcast ?? null,
    q: 'a', state: 'queued', prep: 100, got: 0, size: 0, error: null, subs: [],
    files: [{ name: `${key}.0.audio`, size: 0, done: false, id: ep.id, offset: 0, duration: d }],
    duration: d, position: ep.played ? 0 : ep.position || 0, ...(ep.played ? { finished: now } : {}), added: now,
  };
}

// ---------- musik ----------
interface AlbumLike {
  id: number; title: string; artist?: string | null; artistId?: number | null; year?: number | null; duration?: number | null;
  tracks: { id: number; title: string; track?: number | null; disc?: number | null; duration?: number | null; artist?: string | null }[];
}
/** Ett album: en ljudfil per låt, som hämtas med låtens adress i GET /api/music/albums/:id/offline (mediatoken per låt) */
export function albumEntry(a: AlbumLike, now = Date.now()): DlEntry {
  const key = keyOf('album', a.id);
  const tracks = a.tracks.slice(0, 500);
  return {
    key, kind: 'album', id: a.id, title: a.title, sub: [a.artist || '', a.year ? String(a.year) : ''].filter(Boolean).join(' · '),
    author: a.artist || null, artistId: a.artistId ?? null, year: a.year ?? null,
    q: 'a', state: 'queued', prep: 100, got: 0, size: 0, error: null, subs: [],
    files: tracks.map((t, i) => ({ name: `${key}.${i}.audio`, size: 0, done: false, id: t.id, duration: t.duration || 0, title: t.title, artist: t.artist ?? a.artist ?? null, track: t.track ?? null, disc: t.disc ?? null })),
    duration: a.duration || tracks.reduce((s, t) => s + (t.duration || 0), 0), position: 0, added: now,
  };
}
interface PlaylistLike {
  id: number; name?: string; title?: string; duration?: number | null;
  tracks: { id: number; title: string; duration?: number | null; artist?: string | null; artistId?: number | null; album?: string | null; albumId?: number | null; cover?: boolean }[];
}
/**
 * En spellista: som albumet, en ljudfil per låt i listans ordning (GET /api/music/playlists/:id/offline, mediatoken per
 * låt; servern hoppar redan över låtar som inte får ses eller saknas). Omslaget är den första låtens album.
 */
export function playlistEntry(p: PlaylistLike, now = Date.now()): DlEntry {
  const key = keyOf('playlist', p.id);
  const tracks = p.tracks.slice(0, 500);
  return {
    key, kind: 'playlist', id: p.id, title: p.name || p.title || '', sub: t('Spellista'),
    q: 'a', state: 'queued', prep: 100, got: 0, size: 0, error: null, subs: [],
    files: tracks.map((x, i) => ({ name: `${key}.${i}.audio`, size: 0, done: false, id: x.id, duration: x.duration || 0, title: x.title, artist: x.artist ?? null,
      artistId: x.artistId ?? null, album: x.album ?? null, albumId: x.albumId ?? null, cover: !!x.cover })),
    duration: p.duration || tracks.reduce((s, x) => s + (x.duration || 0), 0), position: 0, added: now,
  };
}
/** Sökvägen till planen med nya länkar (albumet eller spellistan) */
export const musicPlanPath = (e: { kind: Kind | string; id: number }) => (e.kind === 'playlist' ? `/api/music/playlists/${e.id}/offline` : `/api/music/albums/${e.id}/offline`);
/** Låtarna i ett nedladdat album eller en nedladdad spellista, som musikspelarens Track (kön spelar dem från filerna, music.ts).
 *  En spellistas låtar har sina egna album; låtar som inte gick att hämta (saknade) står inte i kön. */
export function albumTracks(e: DlEntry): { id: number; title: string; artist: string | null; artistId: number | null; album: string; albumId: number; duration: number; cover: boolean; codec: null; track: number | null; disc: number | null }[] {
  if (e.kind === 'playlist') {
    return e.files.filter((f) => f.id && f.done).map((f) => ({
      id: f.id!, title: f.title || '', artist: f.artist ?? null, artistId: f.artistId ?? null, album: f.album || '', albumId: f.albumId || 0,
      duration: f.duration || 0, cover: !!f.cover, codec: null, track: null, disc: null,
    }));
  }
  if (e.kind !== 'album') return [];
  return e.files.filter((f) => f.id).map((f) => ({
    id: f.id!, title: f.title || '', artist: f.artist ?? e.author ?? null, artistId: e.artistId ?? null, album: e.title, albumId: e.id,
    duration: f.duration || 0, cover: !!e.art, codec: null, track: f.track ?? null, disc: f.disc ?? null,
  }));
}
/** Den nedladdade filen för en låt: i ett klart album eller en klar spellista, eller en klar låt i en som fortfarande laddas ner */
export function trackFile(list: DlEntry[], trackId: number): { entry: DlEntry; file: DlFile } | null {
  for (const e of list) {
    if (!isMusic(e)) continue;
    const f = e.files.find((x) => x.id === trackId && x.done);
    if (f) return { entry: e, file: f };
  }
  return null;
}

/**
 * En låt som redan finns på telefonen i ett annat album eller en annan spellista (eller tidigare i samma lista) hämtas
 * inte från servern igen: filen kopieras (varje post har sina egna filer, så att en post kan tas bort utan att någon
 * annan tappar låten). Ger källan, eller null när låten måste hämtas.
 */
export function sharedFile(list: DlEntry[], e: DlEntry, i: number): { entry: DlEntry; file: DlFile } | null {
  const id = e.files[i]?.id;
  if (!id || !isMusic(e)) return null;
  for (const o of list) {
    if (!isMusic(o)) continue;
    const files = o.key === e.key ? e.files : o.files;
    const j = files.findIndex((f, k) => f.id === id && f.done && !(o.key === e.key && k === i));
    if (j >= 0) return { entry: o, file: files[j] };
  }
  return null;
}
/** Namnet på kopian: postens eget namn med källans ändelse (n.audio → n.mp3) */
export const copyName = (name: string, from: string) => audioName(name, /\.([a-z0-9]{2,5})$/.exec(from)?.[1] || 'audio');

// ---------- album som bara delvis gick att ladda ner ----------
// En bok behöver alla sina filer, ett album inte: en låt som inte går att hämta tar inte bort de andra. Den försöks
// igen med nya länkar (GET /api/music/albums/:id/offline, tokenen är kortlivad) högst ALBUM_TRIES gånger och markeras
// sedan som saknad (missing). Albumet blir klart med de låtar som finns – "delvis nedladdat" – och Försök igen hämtar
// de saknade. Samma regler som iPhone-appen (AlbumFetch i MusicOfflineCore.swift) och Android-appen (AlbumFetch i
// MusicOfflineCore.kt).
export const ALBUM_TRIES = 3;
/** Vad ett fel betyder för en låt: 'net' = inget svar (vänta på nätet), 'stop' = hela albumet stannar (servern nekar,
 *  telefonen är full), 'track' = bara låten (försöks igen, sedan saknad) */
export function trackFault(status: number, message = ''): 'net' | 'stop' | 'track' {
  if (/space|ENOSPC|full/i.test(message) || status === 507) return 'stop';
  if (status === 403) return 'stop';
  return status ? 'track' : 'net';
}
/** Låten i gick inte att hämta: ett försök till räknas, och efter ALBUM_TRIES är den saknad */
export function trackFailed(e: DlEntry, i: number): DlEntry {
  return { ...e, files: e.files.map((f, j) => (j !== i || f.done ? f : { ...f, tries: (f.tries || 0) + 1, missing: (f.tries || 0) + 1 >= ALBUM_TRIES })) };
}
/** Låten i finns inte längre på servern: saknad direkt */
export function trackGone(e: DlEntry, i: number): DlEntry {
  return { ...e, files: e.files.map((f, j) => (j !== i || f.done ? f : { ...f, missing: true })) };
}
/** Låtarna som ska hämtas (inte klara och inte saknade), som index i e.files */
export const albumTodo = (e: DlEntry) => e.files.flatMap((f, i) => (f.done || f.missing ? [] : [i]));
/** Albumet är klart men några låtar saknas */
export const isPartial = (e: DlEntry) => isMusic(e) && e.state === 'done' && e.files.some((f) => f.missing && !f.done);
/** Hur många av albumets låtar som finns på telefonen */
export const doneTracks = (e: DlEntry) => e.files.filter((f) => f.done).length;
/** Försök igen för ett delvis nedladdat album (eller ett som stannade med fel): de saknade låtarna hämtas igen */
export function retryAlbum(e: DlEntry): DlEntry {
  if (!isMusic(e) || !(isPartial(e) || e.state === 'error')) return e;
  return { ...e, state: 'queued', error: null, files: e.files.map((f) => (f.done ? f : { ...f, missing: false, tries: 0 })) };
}
/** "Delvis nedladdat: 9 av 10 låtar" */
export const partialText = (e: DlEntry) => t('Delvis nedladdat: {done} av {n} låtar', { done: doneTracks(e), n: e.files.length });
/** Filerna som ska finnas på telefonen för en klar post (en saknad låt har ingen fil) */
export const keptFiles = (e: DlEntry) => e.files.filter((f) => !(isMusic(e) && f.missing && !f.done));

/**
 * Utan nät: nästa låt i kön efter from (from själv först) som finns på telefonen, så att en blandad kö spelar det som
 * är nedladdat. Med upprepning fortsätter sökningen från början; -1 = ingen.
 */
export function nextLocalIndex(ids: number[], from: number, isLocal: (id: number) => boolean, repeat = false): number {
  const n = ids.length;
  if (from < 0 || from >= n) return -1;
  for (let k = 0; k < n; k++) {
    const i = from + k;
    if (i >= n && !repeat) return -1;
    if (isLocal(ids[i % n])) return i % n;
  }
  return -1;
}

// ---------- lyssningar utan nät ----------
// Servern räknar en lyssning (historik, smarta listor, ListenBrainz/Last.fm) när appen anropar /played när låten startar.
// Utan nät sparas { id, at } (at = start, Unix-sekunder) och lämnas in med POST /api/music/plays när servern svarar.
export interface Listen { id: number; at: number }
/** Högst så många väntar (de äldsta tas bort), högst så många skickas åt gången */
export const LISTEN_KEEP = 2000, LISTEN_SEND_MAX = 200;
/** En lyssning till. Samma låt igen inom 30 s (omstart, hopp fram och tillbaka) räknas en gång, som servern (scrobble.played). */
export function addListen(list: Listen[] | null | undefined, id: number, at: number): Listen[] {
  const l = Array.isArray(list) ? list : [];
  const tid = Math.floor(+id), ts = Math.floor(+at);
  if (!(tid > 0) || !(ts > 0)) return l;
  if (l.some((x) => x.id === tid && Math.abs(x.at - ts) < 30)) return l;
  return [...l, { id: tid, at: ts }].slice(-LISTEN_KEEP);
}
/** Läser de sparade lyssningarna (list.json); skräp tas bort */
export const readListens = (raw: unknown): Listen[] =>
  (Array.isArray(raw) ? raw : []).filter((x: any) => x && Number.isSafeInteger(x.id) && x.id > 0 && Number.isFinite(x.at) && x.at > 0).map((x: any) => ({ id: x.id, at: Math.floor(x.at) })).slice(-LISTEN_KEEP);
/** Anropet som lämnar in lyssningarna (högst 200 åt gången – resten nästa gång) */
export function listenRequest(list: Listen[]): { path: string; body: { plays: Listen[] } } | null {
  const plays = list.slice(0, LISTEN_SEND_MAX);
  return plays.length ? { path: '/api/music/plays', body: { plays } } : null;
}
/** Efter svaret: 2xx tar bort det som skickades (servern räknar inte samma lyssning två gånger). Annat svar (äldre
 *  server utan vägen, 0 = inget nät) behåller dem till nästa gång. Lyssningar som kommit till under tiden finns kvar. */
export function ackListens(list: Listen[], sent: Listen[], status: number): Listen[] {
  if (!(status >= 200 && status < 300)) return list;
  const gone = new Set(sent.map((x) => x.id + ':' + x.at));
  return list.filter((x) => !gone.has(x.id + ':' + x.at));
}

// ---------- kön ----------
/** Det som ska laddas ner, i den ordning det lades till */
export const todo = (list: DlEntry[]) => list.filter(isActive).sort((a, b) => a.added - b.added);
export function pauseEntry(e: DlEntry): DlEntry { return isActive(e) ? { ...e, state: 'paused' } : e; }
export function resumeEntry(e: DlEntry): DlEntry {
  if (isMusic(e) && e.state === 'error') return retryAlbum(e); // de saknade låtarna försöks igen
  return e.state === 'paused' || e.state === 'error' ? { ...e, state: 'queued', error: null } : e;
}
/** Läsningen vid start: en nedladdning som pågick när appen stängdes fortsätter (köas igen) */
export function afterRestart(e: DlEntry): DlEntry { return e.state === 'downloading' || e.state === 'preparing' ? { ...e, state: 'queued' } : e; }
/** Andel klar (0–1) och en text, t.ex. "Servern förbereder filen 40 %" eller "Laddar ner 300 MB av 1,2 GB" */
export function progressOf(e: DlEntry): { part: number; text: string } {
  if (e.state === 'done') return { part: 1, text: isPartial(e) ? `${partialText(e)} · ${fmtSize(e.size)}` : fmtSize(e.size) };
  if (e.state === 'error') return { part: 0, text: e.error || t('Nedladdningen misslyckades') };
  const files = e.files.length || 1, doneFiles = e.files.filter((f) => f.done).length;
  const part = e.size > 0 ? Math.min(1, e.got / e.size) : files > 1 ? doneFiles / files : 0;
  const amount = e.size > 0 ? t('{got} av {size}', { got: fmtSize(e.got), size: fmtSize(e.size) }) : e.got > 0 ? fmtSize(e.got) : '';
  if (e.state === 'paused') return { part, text: [t('Pausad'), amount].filter(Boolean).join(' · ') };
  if (e.state === 'queued') return { part, text: e.error || t('Väntar på sin tur') };
  if (e.state === 'preparing') return { part: 0, text: t('Servern förbereder filen {p} %', { p: Math.round(e.prep || 0) }) };
  return { part, text: [t('Laddar ner'), amount || (files > 1 ? t('{done} av {n} filer', { done: doneFiles, n: files }) : '')].filter(Boolean).join(' ') };
}

// ---------- fortsätt en avbruten nedladdning ----------
/**
 * Hur en fil ska laddas ner: från början, vidare från filens längd (Android skriver direkt i filen och fortsätter med
 * Range från den längden – med en ny adress, så att en gammal token inte gör något) eller med det sparade läget
 * (iPhone: systemets egna data, gäller bara samma adress, tokenen gäller ett dygn).
 * Har servern en fil med en annan storlek nu (gjorts om) börjar den om.
 */
export function resumePlan(o: { os: string; partial: number; expect?: number; size?: number; saved?: DlEntry['resume'] }):
  { how: 'fresh' } | { how: 'offset'; offset: number } | { how: 'saved' } {
  if (o.expect && o.size && o.expect !== o.size) return { how: 'fresh' };
  if (o.os === 'android') return o.partial > 0 && (!o.size || o.partial < o.size) ? { how: 'offset', offset: o.partial } : { how: 'fresh' };
  return o.saved?.resumeData ? { how: 'saved' } : { how: 'fresh' };
}
/** Statuskoden ur nedladdningens felmeddelande ("HTTP 403", "server returned HTTP 401", "response has status 404") – 0 = inget svar (nätet) */
export function httpStatusOf(message: string): number {
  const m = /(?:HTTP|status)\s*(\d{3})\b/i.exec(String(message || ''));
  return m ? +m[1] : 0;
}
/** Adresserna att ladda ner från, i ordning: hemadressen när den är bekräftad (snabbare hemma), sedan den sparade */
export function downloadBases(saved: string, current: string): string[] {
  return [...new Set([current, saved].filter(Boolean))];
}
export const joinUrl = (base: string, rel: string) => (/^https?:\/\//i.test(rel) ? rel : base.replace(/\/+$/, '') + rel);

// ---------- positioner som väntar på nätet ----------
/** Poddavsnittet räknas som lyssnat när så här lite är kvar (sekunder), som servern (saveProgress i server/podcasts.js) */
export const POD_DONE_LEFT = 45;
/**
 * Är positionen slutet, som servern räknar? Poddavsnitt: under 45 s kvar. Ljudböcker: under 30 s eller 2 % kvar
 * (saveProgress i server/audiobooks.js). Filmer och avsnitt avgör spelaren (isWatched).
 */
export function nearEnd(e: { kind: Kind | string; duration: number }, pos: number): boolean {
  const d = e.duration;
  if (!(d > 0)) return false;
  if (e.kind === 'podcast') return d - pos < POD_DONE_LEFT;
  if (e.kind === 'book') return d - pos < Math.min(30, d * 0.02);
  return false;
}
/** Sparar positionen i posten. sent = servern har redan fått den (inget väntar). done = slutet nått. shuffle = spelat i Blanda. */
export function recordPosition(e: DlEntry, pos: number, o: { now?: number; done?: boolean; sent?: boolean; speed?: number; shuffle?: boolean } = {}): DlEntry {
  const now = o.now ?? Date.now(), p = Math.max(0, Math.round(pos || 0));
  if (!o.done && nearEnd(e, p)) o = { ...o, done: true }; // utläst/lyssnat: börjar om nästa gång
  const out: DlEntry = { ...e, position: o.done ? 0 : p, played: now, ...(o.speed ? { speed: o.speed } : {}) };
  if (o.done) out.finished = now;
  else if (p > 0) delete out.finished; // lyssnar/tittar igen: börjar där, inte om från början
  if (o.sent) out.pending = null;
  else out.pending = { pos: o.done ? e.duration || p : p, at: Math.floor(now / 1000), ...(e.duration ? { dur: e.duration } : {}), ...(e.kind === 'book' ? { speed: o.speed || e.speed || 1 } : {}), ...(e.kind === 'podcast' && o.done ? { played: true } : {}), ...(o.shuffle && isVideo(e) ? { shuffle: true } : {}) };
  return out;
}
/** Anropet som skickar en väntande position (servern behåller ett senare framsteg från en annan enhet) */
export function progressRequest(e: DlEntry): { path: string; body: Record<string, number | boolean> } | null {
  const p = e.pending;
  if (!p) return null;
  if (e.kind === 'book') return { path: `/api/audiobooks/book/${e.id}/progress`, body: { position: p.pos, speed: p.speed || 1, at: p.at } };
  // Poddavsnittet: servern räknar det som lyssnat när under 45 s är kvar, eller när played skickas (slutet nått)
  if (e.kind === 'podcast') return { path: `/api/podcasts/episodes/${e.id}/progress`, body: { position: p.pos, at: p.at, ...(p.played ? { played: 1 } : {}) } };
  if (isMusic(e)) return null; // musik har ingen position – lyssningarna lämnas in för sig (listenRequest)
  return { path: `/api/items/${e.id}/progress`, body: { position: p.pos, at: p.at, ...(p.dur ? { duration: p.dur } : {}), ...(p.shuffle ? { shuffle: true } : {}) } };
}
/** Efter att positionen skickats: klart (eller titeln finns inte/får inte ses längre) tar bort den – om ingen ny har sparats under tiden */
export function ackSent(e: DlEntry, sent: Pending, status: number): DlEntry {
  const finished = (status >= 200 && status < 300) || status === 403 || status === 404;
  if (!finished || !e.pending || e.pending.at !== sent.at || e.pending.pos !== sent.pos) return e;
  return { ...e, pending: null };
}
export const pendingCount = (list: DlEntry[]) => list.filter((e) => e.pending).length;

// ---------- uppspelning ----------
/** Den nedladdade posten för titeln, om den är klar */
export function localEntry(list: DlEntry[], kind: Kind | string, id: number): DlEntry | null {
  const e = list.find((x) => x.key === keyOf(kind, id));
  return e && e.state === 'done' && e.files.length && e.files.every((f) => f.done) ? e : null;
}
/**
 * Var en nedladdad bok eller ett nedladdat poddavsnitt börjar: from (vald plats) går först; annars serverns position när
 * servern svarade och inget väntar på att skickas härifrån (den kan vara nyare, t.ex. från webben); annars telefonens.
 * Utläst/lyssnat börjar om.
 */
export function spokenStartAt(e: DlEntry, server: { position?: number; done?: boolean } | null, from?: number | null): number {
  if (from != null) return Math.max(0, from);
  if (server && !e.pending) return server.done ? 0 : Math.max(0, server.position || 0);
  return e.finished && !e.pending ? 0 : e.position || 0;
}
// ---------- ljudfilens ändelse ----------
// AVPlayer (iPhone) känner igen en lokal fil på ändelsen, ExoPlayer (Android) på innehållet. Bokens, poddavsnittets
// och albumets filer laddas ner som <nyckel>.N.audio och får sedan rätt ändelse efter filens början (DownloadTask ger inte svarets
// Content-Type); Content-Type används när den är känd och början inte säger något. Okänt: mp3, som iPhone-appens AudioExt.
const MIME_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3', 'audio/x-mpeg': 'mp3',
  'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4b': 'm4b', 'audio/m4b': 'm4b',
  'audio/aac': 'aac', 'audio/x-aac': 'aac', 'audio/aacp': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/opus': 'opus',
};
const ascii = (b: ArrayLike<number>, at: number, n: number) => { let s = ''; for (let i = at; i < at + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
/** Ändelsen för en ljudfil efter dess första byte (64 räcker) och, i andra hand, Content-Type */
export function audioExt(head?: ArrayLike<number> | null, mime?: string | null): string {
  const b = head || [];
  if (b.length >= 4) {
    if (ascii(b, 0, 3) === 'ID3') return 'mp3';
    if (ascii(b, 4, 4) === 'ftyp') return /^M4B/.test(ascii(b, 8, 4)) ? 'm4b' : 'm4a';
    if (ascii(b, 0, 4) === 'fLaC') return 'flac';
    if (ascii(b, 0, 4) === 'OggS') return ascii(b, 0, b.length).includes('OpusHead') ? 'opus' : 'ogg';
    if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WAVE') return 'wav';
    if (b[0] === 0xff && (b[1] & 0xf6) === 0xf0) return 'aac'; // ADTS (lager 0)
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0) return 'mp3'; // MPEG-ljud lager 1–3
  }
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  return MIME_EXT[m] || 'mp3';
}
/** Det nya namnet för en nedladdad ljudfil (<nyckel>.N.audio → <nyckel>.N.mp3); andra namn ändras inte */
export const audioName = (name: string, ext: string) => (/\.audio$/.test(name) && /^[a-z0-9]{2,5}$/.test(ext) ? name.replace(/\.audio$/, '.' + ext) : name);
/** Filen med samma början (<nyckel>.N.) bland mappens filer – en .audio-fil som fått ny ändelse men listan inte hann sparas */
export function renamedFile(name: string, names: string[]): string | null {
  if (!/\.audio$/.test(name)) return null;
  const stem = name.slice(0, -'audio'.length);
  return names.find((n) => n.startsWith(stem) && n !== name && /^[a-z0-9]{2,5}$/.test(n.slice(stem.length))) || null;
}

/** Bokens fil för en position: index och platsen i filen */
export function bookFileAt(files: { offset?: number }[], pos: number): { index: number; at: number } {
  let index = 0;
  files.forEach((f, i) => { if (pos >= (f.offset || 0) - 0.01) index = i; });
  return { index, at: Math.max(0, pos - (files[index]?.offset || 0)) };
}
/** Nästa nedladdade avsnitt i samma serie (säsong, avsnitt) – för att gå vidare utan nät */
export function nextLocalEpisode(list: DlEntry[], cur: DlEntry): DlEntry | null {
  if (cur.kind !== 'episode' || !cur.show) return null;
  const n = (e: DlEntry) => (e.season ?? 0) * 10000 + (e.episode ?? 0);
  return list.filter((e) => e.kind === 'episode' && e.state === 'done' && e.show?.id === cur.show!.id && n(e) > n(cur)).sort((a, b) => n(a) - n(b))[0] || null;
}
/**
 * Sedd (som serverns isWatched i server/resume.js): eftertexterna har börjat (credits, om markeringen ligger i andra
 * halvan) eller högst 8 % av längden är kvar. Fasta 2 minuter gjorde korta avsnitt sedda för tidigt.
 */
export const WATCHED_LEFT = 0.08, CREDITS_FROM = 0.5;
export function isWatched(pos: number, dur: number, credits?: number | null): boolean {
  if (!(dur > 0) || !(pos > 0)) return false;
  if (credits != null && credits > dur * CREDITS_FROM && credits < dur && pos >= credits) return true;
  return dur - pos <= dur * WATCHED_LEFT;
}
/** Var uppspelningen ska börja (som api.ts resumeAt): under två minuter, eller en fjärdedel av korta klipp, börjar den om */
export function startAt(e: DlEntry): number {
  const p = e.position || 0, d = e.duration > 0 ? e.duration : 1e9;
  return p > 0 && p >= Math.min(120, d * 0.25) ? p : 0;
}

// ---------- undertexter (WebVTT från servern) ----------
export interface Cue { start: number; end: number; text: string }
const vttTime = (s: string) => { const p = s.replace(',', '.').split(':').map(Number); return p.reduce((a, x) => a * 60 + x, 0); };
export function parseVtt(text: string): Cue[] {
  const out: Cue[] = [];
  for (const block of String(text || '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n'), i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const m = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s+-->\s+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/.exec(lines[i]);
    if (!m) continue;
    const t = lines.slice(i + 1).join('\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
    if (t) out.push({ start: vttTime(m[1]), end: vttTime(m[2]), text: t });
  }
  return out.sort((a, b) => a.start - b.start);
}
/** Texten som ska visas vid t sekunder ('' = ingen) */
export function cueAt(cues: Cue[], t: number): string {
  let lo = 0, hi = cues.length - 1, last = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (cues[mid].start <= t) { last = mid; lo = mid + 1; } else hi = mid - 1; }
  const hit: string[] = [];
  for (let i = last; i >= 0 && i > last - 8; i--) if (cues[i].end > t) hit.unshift(cues[i].text);
  return hit.join('\n');
}

// ---------- skärmtid utan nät ----------
// Servern räknar skärmtiden (server/screentime.js) och säger stopp i svaret på framstegen. Utan nät följer appen den
// senaste statusen den fick (GET /api/screentime eller screenTime i framstegssvaret) och räknar själv tiden som spelats
// utan kontakt: en post per uppspelning { id, at, seconds, audio } som växer medan den spelar (en ny post efter en paus
// och minst varje timme). Posterna lämnas in när nätet är tillbaka (POST /api/screentime/offline) och tas bort när
// svaret listar dem i done – tills dess räknas de av från statusen, eftersom servern inte känner till dem.
export interface ScreenStatus {
  limited: boolean; day?: string; daily?: number | null; used?: number; extra?: number; remaining?: number | null;
  from?: string | null; until?: string | null; audio?: boolean; allowed?: boolean; reason?: string | null; message?: string | null;
  /** Sekunder kvar av det som tar slut först, dagens tid eller sluttiden (null = ingen gräns idag): spelarens tid kvar (screenleft.ts) */
  left?: number | null;
  /** Veckans regler (index 0 = söndag, utan extra tid): en ny dag utan nät räknas med den dagens regel (screenGate) */
  week?: ScreenDay[] | null;
}
/** En veckodags regel: daily i minuter, from/until "HH:MM" (null = ingen gräns) */
export interface ScreenDay { daily?: number | null; from?: string | null; until?: string | null }
/** En uppspelning utan nät: at = start (Unix-sekunder), seconds = väggklocka utan pauser, sent = sekunder servern redan har */
export interface OffPlay { id: string; at: number; seconds: number; audio: boolean; sent?: number }
/** status null = ingen status från servern ännu (tiden räknas ändå, så att den kan lämnas in) */
export interface ScreenCache { status: ScreenStatus | null; at: number; plays: OffPlay[] }
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toMin = (s?: string | null) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
/** Sluttiden i minuter: "24:00" (servern) och "00:00" (äldre servrar, en regel "till 00:00") är midnatt i slutet av dagen */
const endMin = (s?: string | null) => { if (String(s ?? '') === '24:00') return 1440; const m = toMin(s); return m === 0 ? 1440 : m; };
/** Sekunder i riktig tid från d till klockslaget min (1440 = midnatt) days dagar fram: när klockan ställs om (29 mars,
 *  25 oktober) är 01:30 → 04:00 1,5 respektive 3,5 timmar, som i webben, Android- och iPhone-appen */
const secondsTo = (d: Date, days: number, min: number) => Math.max(0, Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, min).getTime() - d.getTime()) / 1000));
/** Högst så här länge räknas mellan två livstecken (som servern räknar glapp), och så lång blir en post högst */
export const OFF_GAP = 45, OFF_PLAY_MAX = 3600, OFF_SEND_MAX = 200, OFF_KEEP_DAYS = 60;
/** Ny status från servern: ersätter den sparade, men posterna som inte lämnats in finns kvar */
export const freshScreen = (status: ScreenStatus | null | undefined, now = Date.now(), prev: ScreenCache | null = null): ScreenCache | null =>
  (status && typeof status === 'object' ? { status, at: now, plays: prev?.plays || [] } : prev);
/**
 * Läser den sparade cachen (list.json). Äldre appar sparade bara en summa per dag ({ off: { day, seconds } }) – den
 * blir en post som börjar vid midnatt den dagen (tiden spelades den dagen och servern har den inte). Skräp ger null.
 */
export function readScreen(raw: any): ScreenCache | null {
  if (!raw || typeof raw !== 'object') return null;
  const status = raw.status && typeof raw.status === 'object' ? raw.status : null;
  const plays: OffPlay[] = (Array.isArray(raw.plays) ? raw.plays : []).filter((p: any) => p && typeof p.id === 'string' && Number.isFinite(p.at) && Number.isFinite(p.seconds) && p.seconds > 0)
    .map((p: any) => ({ id: p.id, at: p.at, seconds: p.seconds, audio: !!p.audio, ...(Number.isFinite(p.sent) && p.sent > 0 ? { sent: p.sent } : {}) }));
  const o = raw.off, m = o && /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(o.day || ''));
  if (m && Number.isFinite(o.seconds) && o.seconds > 0) {
    const at = Math.floor(new Date(+m[1], +m[2] - 1, +m[3]).getTime() / 1000), id = 'gammal-' + o.day;
    if (!plays.some((p) => p.id === id)) plays.unshift({ id, at, seconds: Math.round(o.seconds), audio: false });
  }
  if (!status && !plays.length) return null;
  return { status, at: Number.isFinite(raw.at) ? raw.at : 0, plays };
}
let seq = 0;
const newId = (at: number) => `${at.toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;
/**
 * Tid som spelats utan kontakt, fram till d (högst 45 s per gång). Hänger tiden ihop med förra posten (samma slag,
 * inom 3 s) växer den, annars börjar en ny. Profiler som vi vet saknar skärmtid (eller ljud när regeln inte gäller
 * ljud) räknas inte.
 */
export function addOfflineTime(c: ScreenCache | null, d: Date, seconds: number, audio = false, id?: string): ScreenCache | null {
  const s = c?.status;
  if (!(seconds > 0) || (s && (!s.limited || (audio && !s.audio)))) return c;
  const end = Math.round(d.getTime() / 1000), start = end - Math.round(Math.min(OFF_GAP, seconds));
  if (end <= start) return c;
  const plays = (c?.plays || []).filter((p) => p.at > end - OFF_KEEP_DAYS * 86400); // servern tar inte emot äldre
  const i = plays.length - 1, last = plays[i];
  if (last && last.audio === audio && Math.abs(start - (last.at + last.seconds)) <= 3 && end - last.at <= OFF_PLAY_MAX) plays[i] = { ...last, seconds: end - last.at };
  else plays.push({ id: id || newId(start), at: start, seconds: end - start, audio });
  return { status: s || null, at: c?.at || 0, plays };
}
/** Sekunder utan nät som servern inte har, den dag d är (posterna delas vid midnatt; ljud bara när regeln gäller ljud) */
export function offlineSeconds(c: ScreenCache | null, d: Date): number {
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000;
  let sum = 0;
  for (const p of c?.plays || []) {
    if (p.audio && !c!.status?.audio) continue;
    sum += Math.max(0, Math.min(to, p.at + p.seconds) - Math.max(from, p.at + (p.sent || 0)));
  }
  return sum;
}
/** Anropet som lämnar in posterna (högst 200 åt gången – resten nästa gång) */
export function offlineRequest(c: ScreenCache | null, device: string): { path: string; body: { device: string; entries: { id: string; at: number; seconds: number; audio: boolean }[] } } | null {
  const plays = (c?.plays || []).slice(0, OFF_SEND_MAX);
  if (!plays.length) return null;
  return { path: '/api/screentime/offline', body: { device, entries: plays.map((p) => ({ id: p.id, at: p.at, seconds: p.seconds, audio: p.audio })) } };
}
/**
 * Svaret: posterna i done tas bort – utom en post som vuxit sedan den skickades (den spelar fortfarande): den finns
 * kvar och servern räknar bara det nya nästa gång. screenTime ersätter statusen (null = profilen har ingen skärmtid).
 */
export function ackOffline(c: ScreenCache | null, sent: { id: string; seconds: number }[], r: { done?: unknown; screenTime?: ScreenStatus | null } | null, now = Date.now()): ScreenCache | null {
  if (!c || !r) return c;
  const done = new Set(Array.isArray(r.done) ? r.done.map(String) : []);
  const was = new Map(sent.map((p) => [p.id, p.seconds]));
  const plays = c.plays.flatMap((p) => {
    if (!done.has(p.id) || !was.has(p.id)) return [p];
    const s = was.get(p.id)!;
    return p.seconds <= s ? [] : [{ ...p, sent: Math.max(p.sent || 0, s) }];
  });
  const status = r.screenTime === undefined ? c.status : r.screenTime || { limited: false };
  return { status, at: r.screenTime === undefined ? c.at : now, plays };
}
/**
 * Regeln som gäller dagen d. Statusens egen dag (same): statusens (sluttiden med dagens extra tid). En annan dag:
 * veckodagens regel ur week (index 0 = söndag, som getDay och servern). Äldre servrar utan week: statusens regel utan
 * extra tid. Samma regel som webbens dayRule (web/js/offlinescreen.js).
 */
export function screenDay(s: ScreenStatus, d: Date, same: boolean): { daily: number | null; from: string | null; until: string | null } {
  if (same) return { daily: s.daily ?? null, from: s.from ?? null, until: s.until ?? null };
  const w = Array.isArray(s.week) && s.week.length === 7 ? s.week[d.getDay()] : null;
  if (w && typeof w === 'object') return { daily: Number.isFinite(w.daily) ? (w.daily as number) : null, from: w.from ?? null, until: w.until ?? null };
  const u = endMin(s.until);
  return { daily: s.daily ?? null, from: s.from ?? null, until: u == null ? null : hhmm(Math.max(0, u - (s.extra || 0))) };
}
/**
 * Får profilen spela nu, utan kontakt med servern? left = sekunder kvar (null = ingen gräns). Samma dag som statusen
 * gäller dess tid kvar och klockslag (med extra tid); en ny dag den veckodagens regel (screenDay) utan extra tid.
 */
export function screenGate(c: ScreenCache | null, d: Date, audio = false): { allowed: boolean; left: number | null; message: string } {
  const ok = { allowed: true, left: null, message: '' };
  const s = c?.status;
  if (!s || !s.limited || (audio && !s.audio)) return ok;
  const day = localDay(d), same = s.day === day, r = screenDay(s, d, same);
  const off = offlineSeconds(c, d);
  const remaining = same ? (s.remaining == null ? null : s.remaining - off) : r.daily == null ? null : r.daily * 60 - off;
  const from = toMin(r.from), until = endMin(r.until);
  const nowMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  let inWindow = true, windowLeft: number | null = null;
  if (from != null || until != null) {
    const f = from ?? 0, e = until ?? 1440;
    if (f <= e) { inWindow = nowMin >= f && nowMin < e; if (inWindow && until != null) windowLeft = secondsTo(d, 0, e); }
    else { inWindow = nowMin >= f || nowMin < e; if (inWindow && until != null) windowLeft = secondsTo(d, nowMin >= f ? 1 : 0, e); }
  }
  if (remaining != null && remaining <= 0) return { allowed: false, left: 0, message: t('Tiden är slut för i dag. Fråga en vuxen om du behöver mer tid.') };
  if (!inWindow) {
    const to = until != null ? hhmm(until) : r.until;
    const win = r.from && r.until ? t('mellan {from} och {to}', { from: r.from, to }) : r.from ? t('från {from}', { from: r.from }) : t('fram till {to}', { to });
    return { allowed: false, left: 0, message: t('Det går inte att titta just nu. I dag går det att titta {win}.', { win }) };
  }
  const left = remaining == null ? windowLeft : windowLeft == null ? Math.round(remaining) : Math.min(Math.round(remaining), windowLeft);
  return { allowed: true, left, message: '' };
}
const hhmm = (m: number) => m >= 1440 ? '24:00' : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

// ---------- start och behörighet ----------
/** Vart appen går när servern inte svarar vid start: Nedladdat om profilen har något där, annars startsidan med felet */
export const startView = (o: { reachable: boolean; downloads: number }) => (!o.reachable && o.downloads > 0 ? 'Downloads' : 'Main');
/** Kontrollen av en nedladdad titel mot servern: 403/404 = profilen får inte se den längre (eller den är borttagen) */
export const accessVerdict = (status: number) => (status === 403 || status === 404 ? 'remove' : 'keep');
/** Sökvägen som kontrollerar att profilen fortfarande får ha titeln (svarar 403/404 annars) */
export const accessPath = (e: { kind: Kind | string; id: number }) =>
  e.kind === 'book' ? `/api/audiobooks/book/${e.id}` : e.kind === 'podcast' ? `/api/podcasts/episodes/${e.id}` : e.kind === 'album' ? `/api/music/albums/${e.id}` : e.kind === 'playlist' ? `/api/music/playlists/${e.id}` : `/api/items/${e.id}`;

// ---------- storlek ----------
export function fmtSize(b: number): string {
  if (!(b > 0)) return '0 MB';
  if (b >= 1e9) { const d = b >= 1e10 ? 0 : 1; return fmtNum(b / 1e9, { minimumFractionDigits: d, maximumFractionDigits: d }) + ' GB'; }
  return Math.max(1, Math.round(b / 1e6)) + ' MB';
}
/** Utrymmet som nedladdningarna tar (klara och påbörjade) */
export const usedBytes = (list: DlEntry[]) => list.reduce((s, e) => s + (e.state === 'done' ? e.size : e.got || 0), 0);
