// Den inbyggda spelaren (mpv) i Windows-appen och på Raspberry Pi-skärmen: när får den spela, och vad får den veta?
// Rena funktioner utan sidan – testas i test/windows-native.test.js och test/pi-native.test.js. Själva överlämningen
// sköts av player/native.js.
import { stillWatchingDue } from './autoskip.js';

/** Kör webbappen i Windows-appen? (user agent "… BraXhnTV-Windows/<version>" och WebView2:s meddelandekanal) */
export function inWindowsApp(ua = globalThis.navigator?.userAgent || '', w = globalThis.window) {
  return /\bBraXhnTV-Windows\/\d/.test(ua) && !!w?.chrome?.webview?.postMessage;
}
/**
 * Raspberry Pi-skärmen (apps/pi): Chromium med user agent "… BraXhnTV-Pi/<version> (<port>)". Agenten på skärmen tar
 * emot meddelanden på http://127.0.0.1:<port> (standard 8771). Returnerar porten, eller 0 utanför Pi-skärmen.
 */
export function piPort(ua = globalThis.navigator?.userAgent || '') {
  const m = /\bBraXhnTV-Pi\/\d[\w.-]*(?: \((\d{4,5})\))?/.exec(ua);
  if (!m) return 0;
  const p = +(m[1] || 8771);
  return p >= 1024 && p <= 65535 ? p : 0;
}
/** Vilken värd kan spela i mpv: 'windows', 'pi' eller null (vanlig webbläsare) */
export function nativeHost(ua = globalThis.navigator?.userAgent || '', w = globalThis.window) {
  if (inWindowsApp(ua, w)) return 'windows';
  if (piPort(ua)) return 'pi';
  return null;
}

// mpv spelar i stort sett allt: originalfilen skickas direkt så länge servern inte behöver ändra något (familjefilter,
// inbränd undertext, lägre kvalitet). Ljudspåret väljer spelaren själv i filen (atrack=1) och ljudet går orört vidare.
// cast=1: strömlänken får en egen kortlivad token, eftersom mpv inte har webbvyns inloggningskaka.
// buf=1: mpv buffrar själv – utanför hemmet räcker det att den uppmätta bandbredden rymmer filen (routes/playback.js).
// h10=1: mpv avkodar H.264 i 10 bitar (Hi10P) i processorn – inte på Pi-skärmen (hostCaps tar bort det där).
export const NATIVE_CAPS = {
  c: 'mp4,mkv,webm,avi,mpegts,mpeg,asf,flv',
  v: 'h264,hevc,av1,vp9,vp8,mpeg2video,mpeg4,vc1,wmv3,msmpeg4v3',
  a: 'aac,mp3,mp2,ac3,eac3,dts,truehd,mlp,flac,alac,opus,vorbis,wmav2,pcm_s16le,pcm_s24le,pcm_s32le,pcm_bluray,pcm_dvd',
  atrack: '1', hdr: '1', dv: '1', cast: '1', buf: '1', h10: '1'
};

// Det värden får säga om sig själv i native-ready (caps): vad mpv avkodar på just den enheten. Raspberry Pi 4 avkodar
// HEVC i hårdvara till 4K men H.264 bara till 1080p (vmax), och skärmen visar inte HDR (hdr=0 – servern tonmappar).
const HOST_CAPS = { c: /^[a-z0-9,]{1,80}$/, v: /^[a-z0-9_,]{1,200}$/, a: /^[a-z0-9_,]{1,300}$/, hdr: /^[01]$/, dv: /^[01]$/,
  hdrt: /^[a-z0-9,]{0,60}$/, vmax: /^[a-z0-9_:,]{0,200}$/, h10: /^[01]$/ };
/** Värdens egna caps ovanpå standardvärdena – okända nycklar och konstiga värden hoppas över. En värd som anger egna
 *  caps (Pi-skärmen) får H.264 i 10 bitar bara när den själv säger h10=1 – mpv avkodar det i processorn. */
export function hostCaps(caps) {
  const out = { ...NATIVE_CAPS };
  if (caps && typeof caps === 'object') delete out.h10;
  if (caps && typeof caps === 'object') for (const [k, re] of Object.entries(HOST_CAPS)) if (typeof caps[k] === 'string' && re.test(caps[k])) out[k] = caps[k];
  return out;
}

/**
 * Frågan till GET /api/items/:id/playback för den inbyggda spelaren.
 * o: { start, audio, version, q ('auto' = kontots val), bw (kbit/s, utanför hemmet), save ('Spara data'), cinema }
 * caps: värdens svar i native-ready (Pi-skärmen), annars NATIVE_CAPS.
 */
export function nativeQuery(o = {}, caps = null) {
  const p = new URLSearchParams(hostCaps(caps));
  if (o.q && o.q !== 'auto') p.set('q', o.q);
  if (o.version) p.set('version', String(o.version));
  if (o.audio !== undefined && o.audio !== '' && o.audio !== null) p.set('audio', String(o.audio));
  if (o.start > 0) p.set('start', String(Math.floor(o.start)));
  if (o.bw) p.set('bw', String(o.bw));
  if (o.save) p.set('save', '1');
  if (o.cinema) p.set('cinema', '1');
  return p.toString();
}

/**
 * Serverns svar → vad den inbyggda spelaren får, eller { use: false, why } när webbspelaren ska spela:
 *  - inte direktuppspelning (servern kodar om eller remuxar: för låg bandbredd utanför hemmet, vald kvalitet,
 *    inbränd undertext, ett filformat som inte kan skickas direkt),
 *  - familjefiltret är på för profilen (webbspelaren tystar och hoppar över scener; mpv gör det inte än),
 *  - trailers före filmen (bio-läget).
 * origin: serverns adress (strömlänkarna i svaret är relativa).
 */
export function nativePlan(it, pb, { start = 0, origin, sub = '' } = {}) {
  if (!pb || !it) return { use: false, why: 'svar saknas' };
  if (pb.mode !== 'direct') return { use: false, why: 'mode:' + pb.mode };
  if (pb.filter) return { use: false, why: 'familjefilter' };
  if (pb.preroll?.length) return { use: false, why: 'trailers' };
  if (!pb.token) return { use: false, why: 'token saknas' };
  const abs = (u) => new URL(u, origin).href;
  // Undertexter: inbäddade (e<strömindex>) läser mpv ur filen själv; filer bredvid filmen och nedladdade hämtas som WebVTT
  const urls = new Map((pb.subtitles || []).map(s => [s.id, s.url]));
  const subs = (it.subtitles || []).map(s => {
    const embedded = /^e\d+$/.test(s.id);
    return { id: s.id, label: s.label || '', lang: s.lang || '', forced: !!s.forced,
      ...(embedded ? { index: +s.id.slice(1) } : urls.get(s.id) ? { url: abs(urls.get(s.id)) } : {}) };
  }).filter(s => s.index != null || s.url);
  const title = it.kind === 'episode'
    ? [it.showTitle, `S${String(it.season ?? 0).padStart(2, '0')}E${String(it.episode ?? 0).padStart(2, '0')}`, it.title].filter(Boolean).join(' · ')
    : [it.title, it.year].filter(Boolean).join(' · ');
  return {
    use: true,
    msg: {
      t: 'native-play', id: it.id, url: abs(pb.url), title, start: Math.max(0, +start || 0), duration: pb.duration || it.duration || 0,
      // ffmpeg-index för ljudspåret servern valde (kontots språkval), och undertexten som ska vara på
      audio: pb.audioSelected != null ? +pb.audioSelected : null, sub: subs.some(s => s.id === sub) ? sub : '', subs,
      nextId: it.nextId || null, autoNext: !!pb.autoNext?.enabled,
      chapters: (pb.chapters || []).map(c => ({ start: +c.start || 0, title: c.title || '' }))
    }
  };
}

/**
 * Varför webbspelaren spelar i stället för mpv – skickas till appen (native-skip), som visar det i "Om den inbyggda
 * spelaren" och i loggen. Äldre appar bryr sig inte om meddelandet.
 */
export function skipMessage(it, pb, plan, bw = 0) {
  return { t: 'native-skip', id: it?.id ?? 0, why: plan?.why || 'unknown', mode: pb?.mode || '',
    reasons: (pb?.reasons || []).slice(0, 6).map(String), remote: !!pb?.remote, bw: Math.max(0, Math.round(+bw || 0)) };
}

/** Framstegets kropp till POST /api/items/:id/progress (samma som webbspelaren skickar) */
export const progressBody = (pos, dur) => JSON.stringify({ position: Math.max(0, +pos || 0), duration: +dur || 0 });

/**
 * mpv säger att nästa avsnitt kan starta – vad gör webben? { act, auto }:
 *  act 'next' = starta nästa avsnitt, 'ask' = "Tittar du fortfarande?" i stället, 'back' = tillbaka till sidan.
 *  auto = starten sker av sig själv och räknas för "Tittar du fortfarande?" (AUTO.count i video.js).
 * kind: 'ended' (native-ended: filmen tog slut i mpv – automatiskt när kontot vill ha nästa avsnitt) eller 'next'
 * (native-next: auto = appens nedräkning på kortet med nästa avsnitt, annars knappen eller tangenten N).
 * autoNext = pb.autoNext från /playback, still = { count, since } (AUTO i video.js), now i ms.
 */
export function nativeNext(kind, { nextId = null, autoNext = null, auto = false, still = {}, now = Date.now() } = {}) {
  if (!nextId) return { act: 'back', auto: false };
  const self = kind === 'ended' ? !!autoNext?.enabled : !!auto;
  if (kind === 'ended' && !self) return { act: 'back', auto: false };
  if (self && stillWatchingDue({ autoNext }, still, now)) return { act: 'ask', auto: false };
  return { act: 'next', auto: self };
}
