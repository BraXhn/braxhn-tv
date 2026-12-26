// Ljudspelaren: musik (kön delas med webben via /api/me/queue), ljudböcker och poddar i samma spelare.
// Ligger utanför React så att musiken fortsätter när man byter sida; skärmarna läser läget med useNowPlaying().
// Musiken spelas i telefonens spelarlista (AudioPlaylist) med låten före, låten och låten efter: då laddas nästa låt
// i förväg och låsskärmen och hörlurarna får nästa/föregående låt (lockcore.ts). Böcker och poddar har en AudioPlayer.
// Nedladdade låtar (album i Nedladdat, offline.ts) spelas från filen i samma kö: trackUrl ger filens adress i stället för
// strömmen. Utan nät hoppar kön över låtar som inte är nedladdade, lyssningen sparas och lämnas in senare, och tiden
// räknas i telefonen för skärmtiden (som nedladdade böcker).
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { createAudioPlayer, createAudioPlaylist, setAudioModeAsync, type AudioPlaylist, type AudioStatus } from 'expo-audio';
import { absolute, api, ApiError, audioCaps, session } from './api';
import * as off from './offline';
import { nextLocalIndex, spokenStartAt, type DlEntry } from './offlinecore';
import { t } from './i18n';
import { ahead, listEnded, lockOptions, nextIndex, resolveSlot, stallAction, watchStart, watchStep, windowFor, type ListStatus, type Slot, type Watch } from './lockcore';
import { audioSleepEnd, SLEEP_OFF, sleepOn, sleepSet, sleepSwitched, sleepTick, type SleepState } from './sleepcore';

// ---------- typer (det appen använder ur serverns svar) ----------
export interface Track {
  id: number; title: string; artist?: string | null; artistId?: number | null; album?: string | null; albumId?: number | null;
  duration?: number | null; cover?: boolean; codec?: string | null; track?: number | null; disc?: number | null; favorite?: boolean;
}
export interface Album { id: number; title: string; year?: number | null; artist?: string | null; artistId?: number | null; cover?: boolean; tracks?: number; duration?: number | null; genre?: string | null }
export interface Radio { seed: { trackId?: number; albumId?: number; artistId?: number }; name?: string }
export interface Chapter { start: number; end?: number; title: string }
interface BookFile { id: number; offset: number; duration: number; codec?: string | null; url: string; local?: boolean }
export interface BookInfo { id: number; title: string; author?: string | null; narrator?: string | null; cover?: boolean; duration?: number | null; chapters: Chapter[] }
export interface EpisodeInfo { id: number; podcast: number; podcastTitle?: string | null; title: string; duration?: number | null }
type Mode = 'music' | 'book' | 'podcast';

export interface NowPlaying {
  mode: Mode | null;
  // musik
  queue: Track[]; idx: number; repeat: boolean; radio: Radio | null;
  // tal
  book: BookInfo | null; episode: EpisodeInfo | null;
  // gemensamt: pos/dur i hela låten, boken eller avsnittet (sekunder)
  playing: boolean; buffering: boolean; pos: number; dur: number; rate: number;
  error: string; stopped: string; // stopped = servern stoppade (skärmtid eller en vuxen)
}
const EMPTY: NowPlaying = { mode: null, queue: [], idx: -1, repeat: false, radio: null, book: null, episode: null, playing: false, buffering: false, pos: 0, dur: 0, rate: 1, error: '', stopped: '' };
let S: NowPlaying = EMPTY;
const listeners = new Set<() => void>();
function set(p: Partial<NowPlaying>) { S = { ...S, ...p }; listeners.forEach((fn) => fn()); }
export const nowPlaying = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  get: () => S,
};
/** Spelarens läge för skärmarna (minispelaren, helskärmsspelaren, albumsidan) */
export const useNowPlaying = () => useSyncExternalStore(nowPlaying.subscribe, nowPlaying.get, nowPlaying.get);
/** En del av läget (ett tal eller en sträng), så att t.ex. varje låtrad bara ritas om när just den ändras */
export const useNowPlayingPart = <T extends string | number | boolean | null>(sel: (s: NowPlaying) => T) => useSyncExternalStore(nowPlaying.subscribe, () => sel(S), () => sel(S));
export const currentTrack = () => (S.mode === 'music' ? S.queue[S.idx] || null : null);

// ---------- ljudformat och adresser ----------
export { audioCaps };
const direct = (codec?: string | null) => !!codec && codec !== 'alac' && audioCaps().split(',').includes(codec);
/** Albumets omslag: den sparade filen när albumet är nedladdat (syns utan nät), annars från servern */
export const coverUrl = (aid: number, w = 300) => off.localArt('album', aid) || `${session.server}/api/music/cover/${aid}?w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
export const bookCoverUrl = (bid: number, w = 300) => off.localArt('book', bid) || `${session.server}/api/audiobooks/cover/${bid}?w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
export const podImageUrl = (pid: number, w = 300) => `${session.server}/api/podcasts/${pid}/image?w=${w}${session.imgToken ? '&t=' + session.imgToken : ''}`;
/** Avsnittets bild: den sparade filen när avsnittet är nedladdat (syns utan nät), annars poddens bild från servern */
export const episodeImageUrl = (ep: { id: number; podcast: number }, w = 300) => off.localArt('podcast', ep.id) || podImageUrl(ep.podcast, w);

// Kortlivade länkar per spår (GET /play ger en mediatoken som gäller ett dygn) – återanvänds i 12 timmar
const urls = new Map<number, { url: string; at: number; server: string; uid: number }>();
async function trackUrl(id: number): Promise<string> {
  const local = off.localTrack(id); // nedladdad: filen, utan nät och utan token
  if (local) return local;
  const c = urls.get(id);
  if (c && c.server === session.server && c.uid === session.userId && Date.now() - c.at < 12 * 3600e3) return c.url;
  const r = await api<{ url: string }>(`/api/music/tracks/${id}/play`);
  const url = absolute(r.url) + '&a=' + encodeURIComponent(audioCaps());
  if (urls.size > 500) urls.clear();
  urls.set(id, { url, at: Date.now(), server: session.server, uid: session.userId });
  return url;
}

// ---------- ljudläget ----------
let modeSet = false;
async function audioMode() {
  if (modeSet) return;
  modeSet = true;
  // Spela i bakgrunden och med ljudet avstängt (iPhone), och pausa annan musik (krävs för låsskärmens knappar)
  try { await setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }); } catch {}
}

// ---------- spelarna ----------
type Sub = { remove(): void };
/** Det appen använder av en spelare: en AudioPlayer (bok, podd) eller musikens spelarlista (listCtl) */
interface Ctl {
  readonly isLoaded: boolean;
  /** Volymen 0–1 (sovtimerns nedtoning) */
  volume?: number;
  play(): void; pause(): void; seekTo(s: number): Promise<void>; setPlaybackRate(r: number, q?: 'low' | 'medium' | 'high'): void;
  setActiveForLockScreen(on: boolean, meta?: any, options?: any): void; clearLockScreenControls(): void; remove(): void;
  addListener(ev: 'playbackStatusUpdate', fn: (st: AudioStatus) => void): Sub;
}
/** Musikens spelarlista: slots = låtarna i listan (plats i kön och id), at = platsen i listan som spelar */
interface MusicList { list: AudioPlaylist; slots: Slot[]; at: number; fill: number; startPlay: boolean; subs: Sub[] }
let cur: { player: Ctl; sub: Sub; key: string; offset: number; seek: number; started: boolean; done: boolean; ml: MusicList | null } | null = null;
let ML: MusicList | null = null;
/** Vakten för musiklistan (lockcore.ts watchStep): want = appen vill spela, buf/err = telefonens senaste rapport,
 *  fails = låtar i rad som hoppats över för att de inte kom igång */
const W = { timer: 0 as any, w: null as Watch | null, want: false, buf: false, err: false, fails: 0, checking: false };
const watchFrom = (want: boolean, pos = S.pos) => { W.want = want; W.err = false; W.w = watchStart(Date.now(), pos); };
let gen = 0; // ökar vid varje laddning: svar som kommer för sent från en tidigare laddning kastas

function drop(p: { player: Ctl; sub?: Sub } | null) {
  if (!p) return;
  try { p.sub?.remove(); } catch {}
  try { p.player.pause(); } catch {}
  try { p.player.clearLockScreenControls(); } catch {}
  try { p.player.remove(); } catch {}
}
function dropAll() { drop(cur); cur = null; }

/** Spelarlistan som en spelare för attach/onStatus. remove() stänger listan och dess händelser. */
function listCtl(m: MusicList): Ctl {
  const l = m.list;
  return {
    get isLoaded() { return l.isLoaded; },
    play: () => l.play(), pause: () => l.pause(), seekTo: (s) => l.seekTo(s),
    setPlaybackRate: (r) => { l.playbackRate = r; },
    set volume(v: number) { try { (l as any).volume = v; } catch {} },
    setActiveForLockScreen: (on, meta, options) => l.setActiveForLockScreen(on, meta, options),
    clearLockScreenControls: () => l.clearLockScreenControls(),
    remove: () => {
      m.subs.forEach((s) => { try { s.remove(); } catch {} }); m.subs = [];
      if (ML === m) { ML = null; clearInterval(W.timer); W.timer = 0; W.w = null; }
      try { l.destroy(); } catch {}
      try { (l as any).release?.(); } catch {}
    },
    addListener: (_ev, fn) => l.addListener('playlistStatusUpdate', (st) => fn(st as unknown as AudioStatus)),
  };
}

function lockMeta() {
  if (S.mode === 'music') {
    const t = currentTrack();
    return t ? { title: t.title, artist: t.artist || '', albumTitle: t.album || '', artworkUrl: t.cover && t.albumId ? coverUrl(t.albumId, 600) : undefined } : {};
  }
  if (S.mode === 'book' && S.book) return { title: S.book.title, artist: S.book.author || '', albumTitle: chapterAt(S.pos)?.title || '', artworkUrl: S.book.cover ? bookCoverUrl(S.book.id, 600) : undefined };
  if (S.mode === 'podcast' && S.episode) return { title: S.episode.title, artist: S.episode.podcastTitle || '', artworkUrl: episodeImageUrl(S.episode, 600) };
  return {};
}

/** Startar en ljudfil. offset = var filen börjar i boken; at = position i filen; ss = servern börjar där (omkodat) */
function attach(player: Ctl, key: string, offset: number, at: number, play: boolean, ml: MusicList | null = null) {
  const g = ++gen;
  const c = { player, sub: null as unknown as Sub, key, offset, seek: at, started: false, done: false, ml };
  c.sub = player.addListener('playbackStatusUpdate', (st: AudioStatus) => { if (g === gen) onStatus(st); });
  cur = c;
  try { player.setPlaybackRate(S.rate, 'high'); } catch {}
  // Musik: nästa/föregående låt. Böcker och poddar: spola 15 s bakåt och 30 s framåt (lockcore.ts).
  try { player.setActiveForLockScreen(true, lockMeta(), lockOptions(S.mode)); } catch {}
  if (play) player.play();
  // Redan laddad (förladdad nästa låt): spola direkt
  if (player.isLoaded && at > 0) { c.seek = 0; player.seekTo(at).catch(() => {}); }
}

function onStatus(st: AudioStatus) {
  const c = cur; if (!c) return;
  if (st.isLoaded && c.seek > 0) { const at = c.seek; c.seek = 0; c.player.seekTo(at).catch(() => {}); }
  if (st.playing) c.started = true;
  const fileDur = st.duration > 0 ? st.duration : 0;
  const p: Partial<NowPlaying> = { playing: st.playing, buffering: st.isBuffering && st.playing };
  if (!c.seek) p.pos = c.offset + (st.currentTime || 0);
  if (S.mode === 'music') {
    const t = currentTrack();
    p.dur = t?.duration || (fileDur ? fileDur + c.offset : 0);
  }
  const err = (st as any).error;
  if (c.ml) { W.buf = !!st.isBuffering; W.err = !!err && !st.playing; if (st.playing) W.want = true; }
  if (err && !st.playing) p.error = t('Det gick inte att spela – kontrollera nätet och försök igen.');
  set(p);
  if (st.playing && S.error && !err) set({ error: '' });
  // Slut: en AudioPlayer säger didJustFinish en gång; spelarlistan bara på iPhone (listEnded), så det räknas en gång per slut
  const fin = c.ml ? listEnded(st as unknown as ListStatus, c.ml.slots.length) : !!st.didJustFinish;
  if (fin && !c.done) { c.done = true; ended(); } else if (!fin && st.playing) c.done = false;
  tick();
}

// ---------- musik ----------
/** Kön sparas på servern (server/musicqueue.js) – samma kö som webben visar efter omladdning eller på en annan enhet.
 *  owner = profilen kön hör till; touched = någon har spelat på den här enheten (en kö som bara visas skrivs inte). */
const Q = { owner: 0, touched: false, timer: 0 as any, last: 0, inflight: null as Promise<unknown> | null };
async function saveQueue(final = false) {
  clearTimeout(Q.timer); Q.timer = 0;
  if (S.mode !== 'music' || !Q.owner || !Q.touched || !S.queue.length || Q.owner !== session.userId) return;
  Q.last = Date.now();
  let ids = S.queue.map((t) => t.id), idx = S.idx;
  if (ids.length > 1000) { const from = Math.max(0, Math.min(idx - 200, ids.length - 1000)); ids = ids.slice(from, from + 1000); idx -= from; }
  const owner = Q.owner;
  const req = api('/api/me/queue', { method: 'PUT', body: { uid: owner, ids, idx, pos: Math.round(S.pos * 10) / 10, repeat: S.repeat, radio: S.radio }, timeout: final ? 8000 : 20000 });
  Q.inflight = req.catch(() => {});
  try {
    await req;
  } catch (e) {
    // 409 = en annan profil är inloggad nu: den här kön hör inte till den – stäng spelaren utan att röra serverns kö
    if (e instanceof ApiError && e.status === 409 && owner === Q.owner) { Q.owner = 0; stopAll(); }
  }
}
const queueSoon = () => { if (!Q.owner || !Q.touched) return; clearTimeout(Q.timer); Q.timer = setTimeout(saveQueue, 1000); };

async function loadTrack(i: number, at = 0, play = true) {
  const tr = S.queue[i]; if (!tr) return;
  restored = false;
  // Låten ligger redan bredvid i telefonens lista (laddad i förväg): byt där – kort byte, och trackAt gör resten
  const m = cur?.ml;
  if (m && at === 0) {
    const qids = S.queue.map((x) => x.id);
    const near = (k: number) => !!m.slots[k] && resolveSlot(m.slots[k], qids, i) === i;
    const step = near(m.at + 1) ? 1 : near(m.at - 1) ? -1 : 0;
    if (step) {
      set({ idx: i, pos: 0, dur: tr.duration || 0, error: '', stopped: '' });
      m.startPlay = play;
      watchFrom(play || S.playing, 0);
      if (step > 0) m.list.next(); else m.list.previous();
      if (play) cur?.player.play();
      return;
    }
  }
  set({ idx: i, pos: at, dur: tr.duration || 0, error: '', stopped: '', buffering: play });
  const g = ++gen;
  drop(cur); cur = null;
  // Ny lista: låten före, låten och låten efter. Går grannarnas adresser inte att hämta spelas låten ändå.
  const w = windowFor(S.queue.map((x) => x.id), i, S.repeat);
  const got = await Promise.allSettled(w.slots.map((x) => trackUrl(x.id)));
  if (g !== gen) return;
  const main = got[w.start];
  if (main.status === 'rejected') {
    // Utan nät: nästa nedladdade låt i kön spelas i stället (en blandad kö går vidare med det som finns på telefonen)
    if (main.reason?.status === 0) {
      const n = nextLocalIndex(S.queue.map((x) => x.id), i, (id) => !!off.localTrack(id), S.repeat);
      if (n >= 0 && n !== i) { loadTrack(n, 0, play); return; }
      set({ error: t('Ingen kontakt med servern – bara nedladdade låtar spelas utan nät.'), playing: false, buffering: false });
      return;
    }
    set({ error: main.reason?.message || t('Kunde inte spela låten'), playing: false, buffering: false });
    return;
  }
  const local = isFile(main.value);
  if (local && play && !localGate()) return; // skärmtiden slut (räknat i telefonen)
  // Omkodat (formatet spelas inte direkt): servern börjar på rätt ställe, positionen räknas från där. En fil spolas direkt.
  const ss = !local && !direct(tr.codec) && at > 0 ? Math.floor(at) : 0;
  const slots: Slot[] = [], sources: { uri: string }[] = [];
  let start = 0;
  w.slots.forEach((x, k) => {
    const r = got[k];
    if (r.status !== 'fulfilled') return;
    if (k === w.start) start = slots.length;
    slots.push(x); sources.push({ uri: k === w.start && ss ? r.value + '&ss=' + ss : r.value });
  });
  const list = createAudioPlaylist({ sources, updateInterval: 500, loop: 'none' });
  if (start > 0) list.skipTo(start);
  const ml: MusicList = { list, slots, at: start, fill: 0, startPlay: play, subs: [] };
  ML = ml;
  ml.subs.push(list.addListener('trackChanged', (e: { currentIndex: number }) => { if (ML === ml) trackAt(e.currentIndex); }));
  attach(listCtl(ml), 'm' + tr.id, ss, ss ? 0 : at, play, ml);
  watchFrom(play, at);
  clearInterval(W.timer);
  W.timer = setInterval(() => watchTick(), 1000);
  (W.timer as any)?.unref?.(); // Node (testerna): håller inte processen vid liv
  if (play) played(tr.id);
  queueSoon();
}
/** Telefonen bytte låt i listan (låsskärmen, hörlurarna, bilen, låten tog slut, eller appens Nästa/Föregående) */
function trackAt(k: number) {
  const m = ML;
  if (!m || cur?.ml !== m || k === m.at || !m.slots[k]) return;
  m.at = k;
  const qi = resolveSlot(m.slots[k], S.queue.map((x) => x.id), S.idx);
  if (qi < 0) { loadTrack(Math.max(0, Math.min(S.idx, S.queue.length - 1)), 0, S.playing); return; } // låten är borttagen ur kön
  m.slots[k] = { ...m.slots[k], qi };
  const tr = S.queue[qi];
  if (cur) { cur.key = 'm' + tr.id; cur.offset = 0; cur.seek = 0; cur.done = false; }
  // Felet står kvar tills nästa låt spelar (onStatus), så att det syns när en trasig låt hoppas över
  set({ idx: qi, pos: 0, dur: tr.duration || 0, stopped: '' });
  // Pausad på låsskärmen och bytt låt där: fortfarande pausad, vakten väntar tills den spelar
  watchFrom(S.playing || m.startPlay || (W.want && !(W.w?.started ?? false)), 0);
  try { m.list.updateLockScreenMetadata(lockMeta()); } catch {}
  if (off.localTrack(tr.id) && (S.playing || m.startPlay) && !localGate()) { m.startPlay = false; return; }
  if (S.playing || m.startPlay) played(tr.id);
  m.startPlay = false;
  Q.touched = true; queueSoon();
  fillAhead();
}
/** Lägger nästa låt i kön efter den som spelas i listan (och tar bort det som inte längre stämmer efter en ändring i kön) */
async function fillAhead() {
  const m = cur?.ml;
  if (!m || S.mode !== 'music') return;
  const a = ahead(m.slots, m.at, S.queue.map((x) => x.id), S.idx, S.repeat);
  const tok = ++m.fill;
  if (a.keep) { if (a.next) m.slots[m.at + 1] = a.next; return; }
  // Sist först: iPhone bygger då inte om listan (det gör den för platser före låten som spelas)
  for (let k = m.slots.length - 1; k > m.at; k--) { try { m.list.remove(k); } catch {} }
  m.slots.length = m.at + 1;
  const want = a.next;
  if (!want) return;
  let url: string;
  try { url = await trackUrl(want.id); } catch { return; } // går inte: kön går vidare som förut när låten tagit slut (ended)
  if (cur?.ml !== m || tok !== m.fill || m.slots.length !== m.at + 1) return;
  try { m.list.add({ uri: url }); m.slots.push(want); } catch {}
}
/** Varje sekund medan musiklistan finns: kommer låten inte igång (iPhone rapporterar inga fel för en lista) hoppar
 *  appen till nästa låt, högst två gånger i rad; utan kontakt med servern visas ett nätfel i stället. Exporteras för testet. */
export function watchTick(now = Date.now()) {
  const m = cur?.ml;
  if (!m || !W.w || W.checking) return;
  const r = watchStep(W.w, { now, want: W.want, playing: S.playing, buffering: W.buf, pos: S.pos, error: W.err });
  if (r.w.started && !W.w.started) W.fails = 0;
  W.w = r.w;
  if (r.stalled) stalled(m);
}
async function stalled(m: MusicList) {
  W.checking = true;
  const g = gen;
  const reachable = await off.refreshScreen(4000);
  W.checking = false;
  if (cur?.ml !== m || g !== gen || !W.want) return; // annan låt eller pausad medan servern frågades
  const stop = (msg: string) => {
    W.want = false; W.fails = 0;
    try { cur?.player.pause(); } catch {}
    set({ playing: false, buffering: false, error: msg });
  };
  const tr = currentTrack();
  const a = stallAction(W.fails, reachable || (!!tr && !!off.localTrack(tr.id))); // en fil som inte spelas är inte nätet
  const n = nextIndex(S.queue.length, S.idx, S.repeat);
  if (a === 'offline') return stop(t('Ingen kontakt med servern – kontrollera nätet och tryck Spela igen.'));
  if (a === 'stop' || n < 0) return stop(t('Det gick inte att spela – kontrollera nätet och försök igen.'));
  W.fails++;
  loadTrack(n);
  set({ error: t('Det gick inte att spela – kontrollera nätet och försök igen.') });
}
/** Lyssningen räknas (historik, ListenBrainz/Last.fm) – som webben, när en låt startar. En nedladdad låt utan nät:
 *  lyssningen sparas med starttiden och lämnas in när servern svarar (offline.ts queueListen). */
const NET = { ok: true };
const played = (id: number) => {
  const at = Date.now();
  api(`/api/music/tracks/${id}/played`, { method: 'POST' })
    .then(() => { NET.ok = true; if (off.listenCount()) off.syncSoon(1000); })
    .catch((e) => { if (e?.status !== 0) return; NET.ok = false; if (off.localTrack(id)) off.queueListen(id, at); });
};
/** En lokal adress (nedladdad fil), inte en ström från servern */
const isFile = (u: string) => !/^https?:\/\//i.test(u);

// ---------- skärmtid för nedladdad musik ----------
// Servern räknar musiken medan strömmen hämtas (countListen) – en fil hämtas inte. Tiden en nedladdad låt spelar räknas
// därför i telefonen som ljud (offline.ts countOffline, var 15:e sekund och vid paus) och lämnas in med
// POST /api/screentime/offline; den senaste statusen och tiden som räknats här avgör om den får spela (screenGate).
const LM = { beat: 0 };
/** Får nedladdad musik spela nu? Nej: spelaren pausas och skärmtidens besked visas. */
function localGate(): boolean {
  const g = off.screenGate(true);
  if (g.allowed) return true;
  W.want = false;
  try { cur?.player.pause(); } catch {}
  set({ playing: false, buffering: false, stopped: g.message });
  return false;
}
/** Räknar tiden som en nedladdad låt spelat sedan förra gången (flush = paus eller stopp: räkna det som är kvar) */
function countLocal(now = Date.now(), flush = false) {
  const tr = currentTrack();
  const local = !!tr && !!cur?.ml && !!off.localTrack(tr.id);
  if (!LM.beat) { if (local && S.playing && !flush) LM.beat = now; return; }
  if (!flush && local && S.playing && now - LM.beat < 15000) return;
  off.countOffline((now - LM.beat) / 1000, true);
  LM.beat = local && S.playing && !flush ? now : 0;
  if (NET.ok) off.syncSoon(3000);
  if (LM.beat) localGate();
}

function ended() {
  if (S.mode === 'music') {
    countLocal(Date.now(), true);
    if (S.idx + 1 < S.queue.length) loadTrack(S.idx + 1);
    else if (S.repeat) loadTrack(0);
    else { W.want = false; set({ playing: false, pos: 0 }); try { cur?.player.pause(); cur?.player.seekTo(0); } catch {} saveQueue(); }
  } else if (S.mode === 'book' && bookFiles.length) {
    const i = bookFiles.findIndex((f) => cur && cur.key === 'b' + f.id);
    if (i >= 0 && i + 1 < bookFiles.length) { playBookAt(bookFiles[i + 1].offset, true); return; }
    set({ playing: false }); progress(true);
  } else if (S.mode === 'podcast') {
    set({ playing: false }); progress(true, true);
  }
}

/** Spelar en lista låtar från plats i (albumet, spellistan, favoriterna). shuffle = blandad ordning, den valda först. */
export async function playTracks(tracks: Track[], i = 0, opts: { shuffle?: boolean; radio?: Radio | null } = {}) {
  if (!tracks.length) return;
  await leaveSpoken();
  let list = tracks.slice(), at = Math.max(0, Math.min(i, list.length - 1));
  if (opts.shuffle) {
    const first = list.splice(at, 1)[0];
    for (let k = list.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [list[k], list[j]] = [list[j], list[k]]; }
    list = [first, ...list]; at = 0;
  }
  await audioMode();
  Q.owner = session.userId; Q.touched = true;
  set({ ...EMPTY, mode: 'music', queue: list, idx: at, repeat: S.mode === 'music' ? S.repeat : false, radio: opts.radio || null, rate: 1 });
  await loadTrack(at);
}
/** Lägg låtar sist i kön (eller starta en ny kö om inget spelar) */
export function enqueue(tracks: Track[]) {
  if (S.mode !== 'music' || !S.queue.length) return playTracks(tracks, 0);
  set({ queue: [...S.queue, ...tracks] });
  Q.touched = true; queueSoon(); fillAhead();
}
/** Spela härnäst: direkt efter låten som spelas */
export function playNext(tracks: Track[]) {
  if (S.mode !== 'music' || !S.queue.length) return playTracks(tracks, 0);
  const q = S.queue.slice(); q.splice(S.idx + 1, 0, ...tracks);
  set({ queue: q });
  Q.touched = true; queueSoon(); fillAhead();
}
export function jumpTo(i: number) { if (S.mode === 'music' && S.queue[i]) { Q.touched = true; loadTrack(i); } }
export function next() {
  if (S.mode === 'music') { Q.touched = true; if (S.idx + 1 < S.queue.length) loadTrack(S.idx + 1); else if (S.repeat) loadTrack(0); }
  else skip(30);
}
/** Föregående: början av låten om mer än 3 s har spelats, annars låten före */
export function prev() {
  if (S.mode !== 'music') return skip(-15);
  Q.touched = true;
  if (S.pos > 3 || S.idx === 0) seek(0); else loadTrack(S.idx - 1);
}
/**
 * Hjärtat (favorit) för en låt: ändras direkt i kön och sparas på servern (POST /api/music/tracks/:id/favorite), som
 * webbens hjärta. Går det inte att spara blir det som förut igen och felet kastas.
 */
export async function setFavorite(id: number, on: boolean) {
  const mark = (v: boolean | undefined) => { if (S.queue.some((x) => x.id === id)) set({ queue: S.queue.map((x) => (x.id === id ? { ...x, favorite: v } : x)) }); };
  const was = S.queue.find((x) => x.id === id)?.favorite;
  mark(on);
  try { await api(`/api/music/tracks/${id}/favorite`, { method: 'POST', body: { on } }); }
  catch (e) { mark(was); throw e; }
}
export function toggleRepeat() { if (S.mode === 'music') { set({ repeat: !S.repeat }); Q.touched = true; queueSoon(); fillAhead(); } }
/** Blanda resten av kön (låten som spelas ligger kvar) */
export function shuffleRest() {
  if (S.mode !== 'music') return;
  const head = S.queue.slice(0, S.idx + 1), rest = S.queue.slice(S.idx + 1);
  for (let k = rest.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [rest[k], rest[j]] = [rest[j], rest[k]]; }
  set({ queue: [...head, ...rest] }); Q.touched = true; queueSoon(); fillAhead();
}
export function removeAt(i: number) {
  if (S.mode !== 'music' || i === S.idx || !S.queue[i]) return;
  const q = S.queue.slice(); q.splice(i, 1);
  set({ queue: q, idx: i < S.idx ? S.idx - 1 : S.idx }); Q.touched = true; queueSoon(); fillAhead();
}
/** Låtradio: liknande låtar efter den som spelas (servern väljer med ljudanalysen, POST /api/music/radio) */
export async function startRadio(seed: Radio['seed'], name: string) {
  const r = await api<{ trackList: Track[] }>('/api/music/radio', { method: 'POST', body: { ...seed, count: 25 } });
  if (!r?.trackList?.length) throw new ApiError(t('Hittade inga liknande låtar än – ljudanalysen kan behöva mer tid.'));
  await playTracks(r.trackList, 0, { radio: { seed, name } });
}
async function moreRadio() {
  if (S.mode !== 'music' || !S.radio || S.queue.length - S.idx > 3) return;
  try {
    const r = await api<{ trackList: Track[] }>('/api/music/radio', { method: 'POST', body: { ...S.radio.seed, history: S.queue.slice(0, S.idx + 1).map((t) => t.id).slice(-30), exclude: S.queue.map((t) => t.id).slice(-1000), count: 20 } });
    const have = new Set(S.queue.map((t) => t.id));
    if (S.mode === 'music' && S.radio) { set({ queue: [...S.queue, ...r.trackList.filter((t) => !have.has(t.id))] }); fillAhead(); }
  } catch {}
}

/** Vid start: visa den sparade kön (från webben eller förra gången) pausad på platsen. Inget händer om något spelar.
 *  Spelades en ljudbok eller ett poddavsnitt sist visas det i stället (restoreSpoken). */
export async function restoreQueue() {
  const uid = session.userId;
  if (!uid || S.mode) return;
  let q: { tracks: Track[]; idx: number; pos: number; repeat: boolean; radio: Radio | null; spoken?: { kind: string; id: number; position?: number } | null };
  try { q = await api('/api/me/queue'); } catch { return; }
  if (q?.spoken) return restoreSpoken(q.spoken, uid);
  if (S.mode || uid !== session.userId || !q?.tracks?.length) return;
  const i = Math.max(0, Math.min(q.idx | 0, q.tracks.length - 1));
  Q.owner = uid; Q.touched = false;
  set({ ...EMPTY, mode: 'music', queue: q.tracks, idx: i, repeat: !!q.repeat, radio: q.radio?.seed ? q.radio : null, pos: Math.max(0, +q.pos || 0), dur: q.tracks[i].duration || 0 });
  restored = true;
}
// Kön (eller boken/avsnittet) är visad men ingen ljudfil laddad än: Spela laddar den på sparad plats. Så länge
// skickas inget framsteg (progress), så att varken skärmtid eller lyssnad tid räknas för en bok som bara visas.
let restored = false;

// Var talet börjar: den sparade positionen, utom när mindre än 30 s är kvar (då från början) – som webben
const spokenStart = (pos: number, dur: number) => (pos > 0 && dur > 0 && dur - pos > 30 ? pos : 0);
/**
 * Boken eller avsnittet från förra gången (eller från webben), pausat på profilens position. Hämtar bara titeln
 * (kapitel, längd) – ingen ljudfil laddas och inget framsteg skickas förrän man trycker Spela (toggle).
 */
async function restoreSpoken(sp: { kind: string; id: number }, uid: number) {
  const busy = () => !!S.mode || uid !== session.userId;
  if (busy() || !Number.isSafeInteger(sp.id) || sp.id <= 0) return;
  try {
    if (sp.kind === 'book') {
      const b = await api<BookInfo & { position?: number; speed?: number; finished?: boolean }>(`/api/audiobooks/book/${sp.id}`);
      if (busy()) return; // något hann börja spela, eller profilen byttes, medan titeln hämtades
      set({ ...EMPTY, mode: 'book', book: { id: b.id, title: b.title, author: b.author, narrator: b.narrator, cover: b.cover, duration: b.duration, chapters: b.chapters || [] },
        pos: b.finished ? 0 : spokenStart(b.position || 0, b.duration || 0), dur: b.duration || 0, rate: b.speed || 1 });
    } else if (sp.kind === 'podcast') {
      const e = await api<EpisodeInfo & { position?: number; played?: boolean }>(`/api/podcasts/episodes/${sp.id}`);
      if (busy()) return;
      set({ ...EMPTY, mode: 'podcast', episode: { id: e.id, podcast: e.podcast, podcastTitle: e.podcastTitle, title: e.title, duration: e.duration },
        pos: e.played ? 0 : spokenStart(e.position || 0, e.duration || 0), dur: e.duration || 0 });
    } else return;
  } catch { return; } // titeln finns inte längre (eller nätet svarar inte): inget visas
  Q.owner = uid; Q.touched = false;
  restored = true;
}

// ---------- ljudböcker och poddar ----------
let bookFiles: BookFile[] = [];
const P = { timer: 0 as any, last: 0, sent: 0, beat: 0 };

/** Lämnar boken eller avsnittet innan något annat startar: positionen sparas (inte för en bok som bara visas) */
async function leaveSpoken() {
  if (S.mode === 'book' || S.mode === 'podcast') await progress(true);
}
/** Lämnar musiken innan en bok eller ett avsnitt startar: inget osparat från musiken skickas (det kunde skriva över
 *  boken i kön) – boken ersätter kön på servern när den startar (spokenQueue) */
async function leaveMusic() {
  if (S.mode !== 'music') return;
  Q.owner = 0; Q.touched = false; clearTimeout(Q.timer);
}
/** Boken eller avsnittet ersätter musikkön på servern (PUT /api/me/queue med spoken), som i webben: appen efter omstart
 *  och webben visar det pausat på profilens position. Väntar in en kö som redan är på väg, så att den inte skriver över. */
function spokenQueue(kind: 'book' | 'podcast', id: number) {
  const uid = session.userId;
  if (!uid) return;
  Q.owner = uid; Q.touched = false; clearTimeout(Q.timer); Q.timer = 0;
  const before = Q.inflight || Promise.resolve();
  const req = before.then(() => (uid === session.userId ? api('/api/me/queue', { method: 'PUT', body: { uid, ids: [], spoken: { kind, id } }, timeout: 8000 }) : null)).catch(() => {});
  Q.inflight = req;
}

/** Spelar en ljudbok där profilen slutade (positionen sparas på servern). En nedladdad bok spelas från telefonen. */
export async function playBook(bid: number, from?: number) {
  await leaveSpoken(); await leaveMusic();
  restored = false;
  await audioMode();
  const local = off.localBook(bid);
  if (local) return playLocalBook(local, from);
  localSpoken = null;
  const ca = encodeURIComponent(audioCaps());
  const b = await api<BookInfo & { position?: number; speed?: number; finished?: boolean; files: BookFile[] }>(`/api/audiobooks/book/${bid}/play?a=${ca}`);
  dropAll();
  bookFiles = (b.files || []).map((f) => ({ ...f, url: absolute(f.url) }));
  if (!bookFiles.length) throw new ApiError(t('Boken har inga ljudfiler.'));
  spokenQueue('book', b.id);
  const pos = from ?? (b.finished ? 0 : b.position || 0);
  set({ ...EMPTY, mode: 'book', book: { id: b.id, title: b.title, author: b.author, narrator: b.narrator, cover: b.cover, duration: b.duration, chapters: b.chapters || [] },
    pos, dur: b.duration || 0, rate: b.speed || 1 });
  P.sent = Date.now();
  playBookAt(pos, true);
}
// Nedladdad bok eller nedladdat poddavsnitt: filerna spelas från telefonen. Positionen går till servern som vanligt när
// den svarar (skärmtiden räknas och kan säga stopp), annars sparas den i telefonen och skickas med "at" när nätet är
// tillbaka (offline.ts). Tiden utan nät räknas som ljud i skärmtiden.
let localSpoken: { kind: 'book' | 'podcast'; id: number } | null = null;
/** Skärmtiden och var talet börjar: serverns position om den svarar och inget väntar härifrån (spokenStartAt) */
async function localStart(e: DlEntry, path: string, done: (r: any) => boolean, from?: number): Promise<number> {
  // Skärmtid: hämta statusen om servern svarar, annars gäller den senaste och tiden som räknats i telefonen
  const reachable = await off.refreshScreen(3000);
  const gate = off.screenGate(true);
  if (!gate.allowed) throw new ApiError(gate.message);
  let server: { position?: number; done?: boolean } | null = null;
  if (reachable && !e.pending && from == null) {
    try { const r = await api<{ position?: number }>(path, { timeout: 4000 }); server = { position: r.position, done: done(r) }; } catch {}
  }
  return spokenStartAt(e, server, from);
}
async function playLocalBook(local: NonNullable<ReturnType<typeof off.localBook>>, from?: number) {
  const e = local.entry;
  const pos = await localStart(e, `/api/audiobooks/book/${e.id}`, (b) => !!b.finished, from);
  spokenQueue('book', e.id); // utan nät går det inte fram (då står kön kvar som den var på servern)
  dropAll();
  bookFiles = local.files.map((f) => ({ id: f.id, offset: f.offset, duration: f.duration, codec: null, url: f.uri, local: true }));
  localSpoken = { kind: 'book', id: e.id };
  set({ ...EMPTY, mode: 'book', book: { id: e.id, title: e.title, author: e.author, narrator: e.narrator, cover: !!local.cover, duration: e.duration, chapters: e.chapters || [] },
    pos, dur: e.duration || 0, rate: e.speed || 1 });
  P.sent = Date.now(); P.beat = Date.now();
  playBookAt(pos, true);
}
function playBookAt(pos: number, play: boolean) {
  let f = bookFiles[0];
  for (const x of bookFiles) if (pos >= x.offset - 0.01) f = x;
  const at = Math.max(0, pos - f.offset);
  const key = 'b' + f.id;
  // Samma fil som spelar och formatet spelas direkt: bara spola
  if (cur && cur.key === key && (f.local || direct(f.codec))) { cur.player.seekTo(at).catch(() => {}); set({ pos }); if (play) cur.player.play(); return; }
  drop(cur); cur = null;
  const ss = !f.local && !direct(f.codec) && at > 0 ? Math.floor(at) : 0;
  const player = createAudioPlayer({ uri: ss ? f.url + '&ss=' + ss : f.url }, { updateInterval: 500 });
  set({ pos, buffering: play });
  attach(player, key, f.offset + ss, ss ? 0 : at, play);
}
export const chapterAt = (pos: number): Chapter | null => {
  const ch = S.book?.chapters || [];
  let c: Chapter | null = null;
  for (const x of ch) if (pos >= x.start - 0.5) c = x;
  return c;
};

/** Spelar ett poddavsnitt där profilen slutade. Ett nedladdat avsnitt spelas från telefonen. */
export async function playEpisode(eid: number, from?: number) {
  await leaveSpoken(); await leaveMusic();
  restored = false;
  await audioMode();
  const local = off.localEpisode(eid);
  if (local) return playLocalEpisode(local, from);
  const [e, p] = await Promise.all([api<EpisodeInfo & { position?: number; played?: boolean }>(`/api/podcasts/episodes/${eid}`), api<{ url: string }>(`/api/podcasts/episodes/${eid}/play`)]);
  dropAll(); bookFiles = []; localSpoken = null;
  spokenQueue('podcast', e.id);
  const pos = from ?? (e.played ? 0 : e.position || 0);
  set({ ...EMPTY, mode: 'podcast', episode: { id: e.id, podcast: e.podcast, podcastTitle: e.podcastTitle, title: e.title, duration: e.duration }, pos, dur: e.duration || 0 });
  P.sent = Date.now();
  attach(createAudioPlayer({ uri: absolute(p.url) }, { updateInterval: 500 }), 'p' + e.id, 0, pos, true);
}

async function playLocalEpisode(local: NonNullable<ReturnType<typeof off.localEpisode>>, from?: number) {
  const e = local.entry;
  const pos = await localStart(e, `/api/podcasts/episodes/${e.id}`, (r) => !!r.played, from);
  spokenQueue('podcast', e.id);
  dropAll(); bookFiles = [];
  localSpoken = { kind: 'podcast', id: e.id };
  set({ ...EMPTY, mode: 'podcast', episode: { id: e.id, podcast: e.podcast || 0, podcastTitle: e.author, title: e.title, duration: e.duration }, pos, dur: e.duration || 0 });
  P.sent = Date.now(); P.beat = Date.now();
  attach(createAudioPlayer({ uri: local.uri }, { updateInterval: 500 }), 'p' + e.id, 0, pos, true);
}
/** Det nedladdade som spelas nu (boken eller avsnittet), annars null */
function localNow(): { kind: 'book' | 'podcast'; id: number } | null {
  const l = localSpoken;
  if (!l || l.kind !== S.mode) return null;
  return (l.kind === 'book' ? S.book?.id : S.episode?.id) === l.id ? l : null;
}

/** Positionen till servern. Svaret kan säga stop (skärmtiden slut eller en vuxen stoppade) – då pausar spelaren. */
async function progress(final = false, played?: boolean) {
  clearTimeout(P.timer); P.timer = 0;
  if (restored) return; // en återställd bok som inte startats räknas inte (skärmtid, lyssnad tid)
  const pos = S.pos;
  P.sent = Date.now();
  let r: { stop?: boolean; screenTime?: { allowed?: boolean; message?: string } } | null = null;
  const lk = localNow();
  const beat = P.beat; P.beat = Date.now();
  const saved = { speed: lk?.kind === 'book' ? S.rate : undefined, done: lk?.kind === 'podcast' && played === true };
  try {
    if (S.mode === 'book' && S.book) r = await api(`/api/audiobooks/book/${S.book.id}/progress`, { method: 'POST', body: { position: pos, speed: S.rate }, timeout: final || lk ? 8000 : 20000 });
    else if (S.mode === 'podcast' && S.episode) r = await api(`/api/podcasts/episodes/${S.episode.id}/progress`, { method: 'POST', body: played != null ? { position: pos, played } : { position: pos }, timeout: final || lk ? 8000 : 20000 });
  } catch (err: any) {
    if (!lk || err?.status !== 0) return;
    // Nedladdat utan nät: positionen i telefonen (skickas senare), tiden räknas för skärmtiden, och den senaste
    // statusen från servern avgör om det får spelas vidare
    off.savePosition(lk.kind, lk.id, pos, saved);
    if (beat) off.countOffline((Date.now() - beat) / 1000, true);
    const g = off.screenGate(true);
    if (!g.allowed && S.playing) { try { cur?.player.pause(); } catch {} set({ playing: false, stopped: g.message }); }
    return;
  }
  if (lk) { off.savePosition(lk.kind, lk.id, pos, { ...saved, sent: true }); if (r?.screenTime) off.noteScreen(r.screenTime as any); }
  if (r?.stop && S.playing) {
    try { cur?.player.pause(); } catch {}
    const st = r.screenTime;
    set({ playing: false, stopped: st && st.allowed === false ? st.message || t('Skärmtiden är slut för i dag.') : t('Uppspelningen stoppades av en vuxen.') });
  }
}

// ---------- reglage (samma för musik och tal) ----------
export async function toggle() {
  if (!S.mode) return;
  if (S.playing) { pause(); return; }
  await audioMode();
  if (S.mode === 'music') {
    Q.touched = true;
    if (restored || !cur) { restored = false; await loadTrack(S.idx, S.pos); return; }
  } else if (restored) {
    // Återställd bok/avsnitt: startar nu på den sparade (eller flyttade) platsen, som när man väljer det i listan
    try {
      if (S.mode === 'book' && S.book) await playBook(S.book.id, S.pos);
      else if (S.mode === 'podcast' && S.episode) await playEpisode(S.episode.id, S.pos);
    } catch (e: any) {
      if (!cur) restored = true; // inget startade: boken står kvar pausad, Spela försöker igen
      set({ error: e?.message || t('Det gick inte att spela – kontrollera nätet och försök igen.') });
    }
    return;
  } else if (!cur) {
    if (S.mode === 'book') { playBookAt(S.pos, true); return; }
  }
  if (localNow()) {
    const g = off.screenGate(true);
    if (!g.allowed) { set({ stopped: g.message }); return; }
  }
  set({ stopped: '' });
  P.beat = Date.now();
  if (cur?.ml) watchFrom(true);
  cur?.player.play();
}
export function pause() {
  countLocal(Date.now(), true);
  W.want = false;
  try { cur?.player.pause(); } catch {}
  set({ playing: false, buffering: false });
  if (S.mode === 'music') saveQueue(); else progress(true);
}
export function seek(to: number) {
  if (!S.mode) return;
  const p = Math.max(0, S.dur ? Math.min(to, S.dur - 0.5) : to);
  if (restored && S.mode !== 'music') { set({ pos: p }); return; } // pausad efter omstart: bara platsen flyttas
  if (S.mode === 'book') { playBookAt(p, S.playing); return; }
  if (S.mode === 'music') {
    Q.touched = true;
    const t = currentTrack();
    if (!cur || restored) { set({ pos: p }); queueSoon(); return; }
    // Omkodad låt: spolning = ny ström från servern på den platsen (en nedladdad fil spolas direkt)
    if (t && !direct(t.codec) && !off.localTrack(t.id)) { loadTrack(S.idx, p, S.playing); return; }
  }
  set({ pos: p });
  if (cur?.ml) watchFrom(W.want, p);
  cur?.player.seekTo(Math.max(0, p - (cur?.offset || 0))).catch(() => {});
  if (S.mode === 'music') queueSoon();
}
export const skip = (d: number) => seek(S.pos + d);
export function setRate(rate: number) {
  set({ rate });
  try { cur?.player.setPlaybackRate(rate, 'high'); } catch {}
  if (S.mode === 'book') progress();
}

/** Det som spelas just nu för menyn i Fortsätt lyssna (stopsPlayer i listencore.ts) */
export const playingNow = () => ({ mode: S.mode, id: S.mode === 'book' ? S.book?.id ?? null : S.mode === 'podcast' ? S.episode?.id ?? null : null });
/**
 * Stänger spelaren (krysset): kön tas bort på servern (även en bok eller ett avsnitt), som när webbens spelare stängs.
 * save = false: positionen sparas inte – boken/avsnittet markerades just som färdig eller ej påbörjad (listencore.ts).
 */
export async function close(save = true) {
  if (save && S.mode && S.mode !== 'music') await progress(true);
  const owner = Q.owner;
  Q.owner = 0; Q.touched = false; clearTimeout(Q.timer);
  stopAll();
  // Efter en kö som är på väg (t.ex. boken som just startade), så att den inte kommer tillbaka
  if (owner && owner === session.userId) Q.inflight = (Q.inflight || Promise.resolve()).then(() => api('/api/me/queue', { method: 'DELETE' })).catch(() => {});
}
/** Stoppar och tömmer utan att röra serverns kö (profilbyte, utloggning, 409) */
function stopAll() {
  if (sleepOn(SL.s)) setAudioSleep(0);
  if (S.mode === 'music') countLocal(Date.now(), true);
  clearTimeout(Q.timer); clearTimeout(P.timer);
  dropAll(); bookFiles = []; restored = false; localSpoken = null;
  set(EMPTY);
}
/** Sparar kön eller platsen i boken/avsnittet nu (före ett profilbyte, medan den gamla inloggningen gäller) */
export async function saveNow() {
  if (S.mode === 'music') { if (S.playing) Q.touched = true; await saveQueue(true); }
  else if (S.mode) await progress(true);
}
/** Profilbyte och utloggning: spara det som spelas (save = false när inloggningen redan är bytt), stoppa och töm */
export async function reset(save = true) {
  if (save) await saveNow();
  Q.owner = 0;
  stopAll();
}

// ---------- tider ----------
// Musik: kön sparas var 20:e sekund medan den spelar. Tal: positionen var 15:e sekund.
function tick() {
  if (S.mode === 'music' && !S.playing && LM.beat) countLocal(Date.now(), true); // pausad på låsskärmen: räkna fram hit
  if (!S.playing) return;
  const now = Date.now();
  if (S.mode === 'music') {
    countLocal(now);
    if (Q.touched && now - Q.last > 20000) saveQueue();
    if (S.radio) moreRadio();
  } else if (now - P.sent > 15000) progress();
}
// Appen går i bakgrunden eller stängs: spara direkt (telefonen kan avsluta appen när som helst efter det)
AppState.addEventListener('change', (st) => {
  if (st !== 'background' && st !== 'inactive') return;
  if (S.mode === 'music') { countLocal(); if (Q.touched) saveQueue(true); }
  else if (S.mode) progress(true);
});

// ---------- sovtimer ----------
// Som webbens ljudspelare (web/js/audio-extras.js) och videospelaren (sleepcore.ts): 15–60 minuter eller när låten,
// kapitlet eller avsnittet tar slut. De sista tio sekunderna tonas ljudet ner, sista minuten syns en nedräkning och
// sedan pausas spelaren (platsen i boken eller avsnittet sparas av pause()). Läget läses med useAudioSleep().
export interface AudioSleepView {
  on: boolean; end: boolean;
  /** Knappens text: minuter kvar (minst 1), 'end' eller null (av) */
  label: number | 'end' | null;
  /** Sekunder kvar sista minuten, annars null */
  countdown: number | null;
  /** Kort besked efter pausen */
  note: string;
}
const SL_IDLE: AudioSleepView = { on: false, end: false, label: null, countdown: null, note: '' };
/** key/left = låten (kapitlet) och sekunder kvar vid förra steget; pos/at = senaste platsen från telefonen och när */
const SL = { s: { ...SLEEP_OFF } as SleepState, timer: 0 as any, vol: 1, volOn: null as Ctl | null, key: null as string | null, left: Infinity, pos: 0, at: 0, view: SL_IDLE, subs: new Set<() => void>() };
function slPublish(v: Partial<AudioSleepView>) { SL.view = { ...SL.view, ...v }; SL.subs.forEach((fn) => fn()); }
export const audioSleep = {
  get: () => SL.view,
  subscribe(fn: () => void) { SL.subs.add(fn); return () => { SL.subs.delete(fn); }; },
};
export const useAudioSleep = () => useSyncExternalStore(audioSleep.subscribe, audioSleep.get, audioSleep.get);
/** Spelarens volym (en ny spelare, t.ex. nästa fil i en bok, får värdet igen) */
function setVolume(v: number) {
  const p = cur?.player || null;
  if (SL.vol === v && SL.volOn === p) return;
  SL.vol = v; SL.volOn = p;
  try { if (p) p.volume = v; } catch {}
}
/** Låten (platsen i kön), kapitlet eller avsnittet som spelas – byts det när slutet är nära har det tagit slut */
function sleepKey(): string | null {
  if (S.mode === 'music') return `m${S.idx}:${currentTrack()?.id ?? ''}`;
  if (S.mode === 'book' && S.book) { const ch = chapterAt(S.pos); return `b${S.book.id}:${ch ? S.book.chapters.indexOf(ch) : -1}`; }
  if (S.mode === 'podcast' && S.episode) return `p${S.episode.id}`;
  return null;
}
/** v: 0 = av, antal minuter eller 'end' (när låten, kapitlet eller avsnittet tar slut) */
export function setAudioSleep(v: number | 'end', now = Date.now()) {
  SL.s = sleepSet(v, now);
  clearInterval(SL.timer); SL.timer = 0;
  setVolume(1);
  SL.key = sleepKey(); SL.left = Infinity; SL.pos = S.pos; SL.at = now;
  const on = sleepOn(SL.s);
  if (on) { SL.timer = setInterval(() => sleepStep(), 250); (SL.timer as any)?.unref?.(); } // Node (testerna): håller inte processen vid liv
  slPublish({ on, end: SL.s.end, label: on ? (SL.s.end ? 'end' : (v as number)) : null, countdown: null, note: '' });
}
/** Ett steg (var 0,25 s): nedtoningen, nedräkningen och pausen. now kan anges i testerna. */
export function sleepStep(now = Date.now()) {
  if (!sleepOn(SL.s)) return;
  if (!S.mode) { setAudioSleep(0, now); return; }
  // Platsen kommer från telefonen två gånger i sekunden: räkna fram från det senaste värdet medan det spelar
  if (S.pos !== SL.pos) { SL.pos = S.pos; SL.at = now; }
  const pos = S.playing ? S.pos + Math.min(1, Math.max(0, now - SL.at) / 1000) * (S.rate || 1) : S.pos;
  const key = sleepKey();
  const switched = sleepSwitched(SL.s, SL.key, key, SL.left);
  SL.key = key;
  const end = SL.s.end ? audioSleepEnd(pos, S.dur, S.mode === 'book' ? S.book?.chapters : null) : 0;
  const k = sleepTick(SL.s, { now, pos, dur: end, rate: S.rate, paused: !S.playing });
  SL.left = k.left;
  if (k.stop || switched) {
    const was = S.playing;
    if (was) pause();
    setAudioSleep(0, now);
    if (was) slPublish({ note: t('Sovtimern pausade uppspelningen') });
    return;
  }
  setVolume(k.fade);
  if (k.label !== SL.view.label || k.countdown !== SL.view.countdown) slPublish({ label: k.label, countdown: k.countdown });
}
