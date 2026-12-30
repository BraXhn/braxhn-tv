// Uppspelning: offline-nedladdning, uppspelningsbeslut, /api/stream/* (direkt, HLS, undertexter, PGS),
// OpenSubtitles och intro/eftertexter.
import fs from 'node:fs';
import path from 'node:path';
import { getSetting, get, run } from '../db.js';
import { clientIp, send, readJson, readJsonLoose, fail, MIME, streamFile } from '../util.js';
import { atHomeForQuality } from '../homewan.js';
import { createSession } from '../auth.js';
import { scan } from '../scanner.js';
import * as st from '../stream.js';
import * as pgs from '../pgs.js';
import * as os from '../opensubtitles.js';
import * as act from '../activity.js';
import * as offline from '../offline.js';
import * as trakt from '../trakt.js';
import * as ver from '../versions.js';
import * as stacks from '../stacks.js';
import { route, user, media, admin } from '../http/router.js';
import { allowedFor, mediaItem, fileGone, screenBlock, chaptersOf, ageFilter, genreProfile, insideMedia, canDownload, permsOf, remoteMax } from '../http/context.js';
import { minQuality } from '../perms.js';
import * as cinema from '../cinema.js';
import * as pp from '../playprefs.js';
import { TRAILER_SCOPE } from '../trailers.js';
import * as libfilter from '../libfilter.js';
import * as subsync from '../subsync.js';
import * as autosubs from '../autosubs.js';
import * as subsources from '../subsources.js';
import * as prestart from '../prestart.js';
import * as pace from '../pace.js';
import * as screen from '../screentime.js';
import { reqLang, subsIn, reasonsIn } from '../i18n.js';
import * as family from '../familyfilter.js';
import * as sublines from '../sublines.js';
import crypto from 'node:crypto';
import { loopStats } from '../loopmon.js';
import { stallCause } from '../stalls.js';
import * as jobs from '../jobs.js';
import { startedSql } from '../resume.js';

// Familjefiltret påtvingat (barnprofil) och titeln har svordomar: originalfilen (direkt, nedladdning, offline) skulle ge
// ljudet otystat – bara HLS-strömmen från /playback (där servern tystar) är tillåten
const familyBlock = (c, it) => {
  if (!family.enforced(c.user.id) || !family.muteIntervals(it).length) return false;
  fail(c.res, 403, 'Familjefiltret är på för profilen – titeln spelas med tystade svordomar via vanlig uppspelning');
  return true;
};

// ---------- Offline-nedladdning (appar) ----------
// Offline (appar) räknas som nedladdning: kräver rättigheten (perms.js)
const noDownload = (c) => { if (canDownload(c.user.id)) return false; fail(c.res, 403, 'Ditt konto får inte ladda ner'); return true; };
route('GET', '/api/items/:id/offline', user, (c) => {
  if (noDownload(c)) return;
  const it = mediaItem(c); if (!it || familyBlock(c, it)) return;
  const q = c.q.get('q') || '720';
  const st = offline.status(it, q, c.user.id);
  if (st.status === 'missing') return fail(c.res, 404, st.error);
  if (st.status === 'ready') {
    const t = createSession(c.user.id, 'media', { from: c.user, item: it.id, ip: clientIp(c.req) });
    st.url = `/api/stream/${it.id}/offline-file?q=${encodeURIComponent(q)}&t=${t}`;
    // Tillägg (webbappen, subs=1): textundertexterna som WebVTT med samma kortlivade token (titelns scope).
    // Bildundertexter och kommentarsspår följer inte med.
    if (c.q.get('subs') === '1') st.subs = subsIn(reqLang(c.req), stSubs(it, t));
  }
  send(c.res, 200, st);
});
const stSubs = (it, t) => st.subtitlesOf(it).filter(s => !s.bitmap && !s.comment).slice(0, 12)
  .map(s => ({ id: s.id, lang: s.lang || null, label: s.label, forced: !!s.forced, url: `/api/stream/${it.id}/subs/${encodeURIComponent(s.id)}?t=${t}` }));
route('POST', '/api/items/:id/offline', user, async (c) => {
  if (noDownload(c)) return;
  const it = mediaItem(c); if (!it || familyBlock(c, it)) return;
  const { q } = await readJson(c.req);
  const st = offline.start(it, q || '720', c.user.id);
  if (st.status === 'missing') return fail(c.res, 404, st.error);
  send(c.res, 200, st);
});
route('DELETE', '/api/items/:id/offline', user, (c) => { const it = mediaItem(c); if (!it) return; offline.cancel(it, c.q.get('q') || '720', c.user.id); send(c.res, 200, { ok: true }); });
route('GET', '/api/stream/:id/offline-file', media, (c) => { const it = mediaItem(c); if (it && !familyBlock(c, it)) offline.serveFile(c.req, c.res, it, c.q.get('q') || '720', c.user.id); });
route('HEAD', '/api/stream/:id/offline-file', media, (c) => { const it = mediaItem(c); if (it && !familyBlock(c, it)) offline.serveFile(c.req, c.res, it, c.q.get('q') || '720', c.user.id); });
// ---------- Uppspelning ----------
// Klienten skickar sina förmågor; svaret anger läge och färdiga URL:er
// Högsta kvalitetssteg som ryms i den uppmätta bandbredden (med marginal för variationer i mobilnätet),
// aldrig över inställd maxkvalitet utanför hemmet. save: "Spara data" i telefonen → högst 480p.
const STEPS = ['1080', '720', '480', '360'];
export function remoteQuality(max, bw, save) {
  let cap = st.isQuality(max) ? max : '1080';
  if (save && (cap === 'orig' || +cap > 480)) cap = '480';
  if (!bw) return cap;
  const budget = bw * 0.75;
  if (cap === 'orig' && budget >= 20000) return 'orig';
  return STEPS.filter(x => cap === 'orig' || +x <= +cap).find(x => st.QUALITIES[x].br * 1.15 + 128 <= budget) || '360';
}
// Hastighetsmätning för spelaren utanför hemmet: slumpdata (går inte att komprimera), aldrig cachad
const NOISE = crypto.randomBytes(4 << 20);
route('GET', '/api/speedtest', user, (c) => {
  const kb = Math.max(16, Math.min(4096, parseInt(c.q.get('kb')) || 512));
  c.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': kb * 1024, 'Cache-Control': 'no-store' });
  c.res.end(c.req.method === 'HEAD' ? undefined : NOISE.subarray(0, kb * 1024));
});
// ---------- förvärmning (warm=1) ----------
// Webben anropar /playback?warm=1 när pekaren eller fokus hamnar på en Spela-knapp: servern fattar samma beslut som
// vid uppspelning och startar strömmen (stream.js warm), men ingenting räknas som uppspelning (ingen "spelas nu",
// historik, scrobbling eller token). När uppspelningen sedan begärs med samma val tar den över strömmen.
const warmed = new Map(); // "profil:titel" → { sig, pid }
/** Strömmens val utan uppspelningens egna delar (pid, token) – lika = samma ström */
const warmSig = (hp) => [...hp].filter(([k]) => k !== 'pid' && k !== 't').map(([k, v]) => `${k}=${v}`).sort().join('&');
/** Skulle webbspelaren bränna in profilens förvalda undertext (bildundertext som den inte ritar själv)? */
function warmBurns(it, audios, o, prefs) {
  const a = audios.find(x => String(x.index) === String(o.audio)) || audios.find(x => x.default) || audios[0];
  const sub = pp.pickSub(st.subtitlesOf(it), a, prefs, { pgs: true });
  return !!(sub?.bitmap && !sub.pgs);
}
// Högst 30 förvärmningar per minut och profil (en klient som sveper över alla kort ska inte starta ffmpeg i ett)
const warmRate = new Map();
function warmAllowed(uid) {
  const t = Date.now(), w = warmRate.get(uid);
  if (!w || t - w.t > 60e3) { if (warmRate.size > 5000) warmRate.clear(); warmRate.set(uid, { t, n: 1 }); return true; }
  return ++w.n <= 30;
}

route('GET', '/api/items/:id/playback', user, async (c) => {
  const row = mediaItem(c); if (!row) return;
  const warm = c.q.get('warm') === '1';
  const main = ver.mainOf(row);
  // Filen saknas (raden utan sökväg eller borttagen från disken): ett begripligt fel i stället för ett internt fel.
  // Har titeln fler versioner kontrolleras den som väljs nedan.
  if (ver.versionsOf(main).length < 2) { const gone = await fileGone(row); if (gone) return fail(c.res, 404, gone); }
  if (act.isStopped(c.user.id, main.id)) return fail(c.res, 403, 'Uppspelningen stoppades av administratören');
  if (c.q.get('info') !== '1' && screenBlock(c)) return;
  // Högsta antal samtidiga strömmar för hushållet (perms.js) – samma titel igen (spolning, annan enhet) räknas inte
  const pm = permsOf(c.user.id);
  if (pm.maxStreams && c.q.get('info') !== '1' && c.q.get('queue') !== '1' && act.householdStreams(pm.root, main.id) >= pm.maxStreams)
    return fail(c.res, 403, pm.maxStreams === 1 ? 'Ditt konto får bara spela en sak i taget – stoppa den andra uppspelningen först'
      : `Ditt konto får spela högst ${pm.maxStreams} saker samtidigt – stoppa någon av de andra först`);
  const t0 = Date.now();
  // prev=<pid>: webbspelaren startar om samma uppspelning på ett annat ställe (spolning utanför bufferten i en
  // omkodning, se video.js) – den förra strömmen stoppas först, så att processorn går till starten vid målet
  const prevPid = /^[0-9a-f]{8}$/.test(c.q.get('prev') || '') ? c.q.get('prev') : '';
  if (prevPid && !warm && c.q.get('info') !== '1') { st.dropPlayback(ver.versionsOf(main).map(v => v.id), c.user.id, prevPid); act.dropPlayer(c.user.id, main.id, prevPid); }
  // Användarens uppspelningsval (Mitt konto): gäller när klienten inte själv valt kvalitet eller ljudspår
  const prefs = pp.getPrefs(c.user.id);
  const adminCap = getSetting('remote_quality', process.env.REMOTE_QUALITY || '1080');
  // Ej analyserad film: ta fram nyckelbilderna nu (före bakgrundsanalysen) så att den kan skickas utan
  // omkodning. Filens index räcker oftast (någon sekund); måste hela filen läsas väntar vi högst 10 s –
  // då omkodas den den här gången och nästa gång går den utan omkodning.
  if (c.q.get('info') !== '1' && c.q.get('force') !== 'transcode') {
    // Bara versioner som faktiskt skulle kunna skickas utan omkodning (rätt kvalitet, ingen inbränning/tonmappning)
    // – annars omkodas filmen ändå och väntan på nyckelbilderna vore bortkastad
    const pre = st.parseCaps(c.q); pre.assumeKf = true;
    if (!c.q.get('q') || c.q.get('q') === 'auto') { const home = atHomeForQuality(c.req); const aq = pp.autoQuality(prefs, !home, home ? adminCap : remoteMax(c.user.id)); pre.q = aq.cap || aq.q || pre.q; }
    const todo = ver.versionsOf(main).filter(v => ['h264', 'hevc'].includes(v.vcodec) && !st.keyframesReady(v) && st.decide(v, pre).mode !== 'transcode').slice(0, 2);
    if (todo.length) await Promise.race([Promise.all(todo.map(v => st.computeKeyframes(v, { priority: true }))), new Promise(r => setTimeout(r, 10000))]);
    if (c.res.writableEnded || c.req.destroyed) return;
  }
  let o = st.parseCaps(c.q);
  // Hemma för kvaliteten (homewan.js): betrott nät som isTrusted (hemnätet, VPN-nätet, egna nät) eller hemmets bevisade
  // publika adress. Gäller BARA kvaliteten här – behörigheterna avgörs som förut av isTrusted/isLocalReq.
  const remote = !atHomeForQuality(c.req);
  o.remote = remote;
  // Utanför hemmet: begränsa kvaliteten automatiskt (om klienten inte valt själv) – efter inställningen och,
  // om klienten mätt sin uppkoppling (bw, kbit/s) eller sparar data (save=1), efter vad som faktiskt ryms
  const auto = !c.q.get('q') || c.q.get('q') === 'auto';
  const bw = Math.max(0, Math.min(1e6, parseInt(c.q.get('bw')) || 0));
  // Hemma gäller användarens standardkvalitet (Auto = original), utanför hemmet användarens val inom taket
  // (taket = det lägsta av serverns, kontots och profilens – rättigheter per användare)
  // Utanför hemmet med Auto: taket (inställningen, eller 480p med "Spara data") är det högsta steget. Den uppmätta
  // bandbredden väljer bara var uppspelningen BÖRJAR (fitQ) – spelaren växlar sedan upp eller ner efter vad nätet
  // faktiskt klarar. Förut blev det uppmätta steget tak för hela filmen: en för låg mätning gav 480p utan väg upp.
  let fitQ = null;
  if (auto) {
    const aq = pp.autoQuality(prefs, remote, remote ? remoteMax(c.user.id) : adminCap);
    if (remote) { const save = c.q.get('save') === '1'; o.q = remoteQuality(aq.cap, 0, save); fitQ = remoteQuality(aq.cap, bw, save); }
    else o.q = aq.q || o.q;
  }
  // Användarens kvalitetstak utanför hemmet gäller även när klienten valt kvalitet själv (strömmarna kontrollerar det också)
  else if (remote && pm.remoteQuality) o.q = minQuality(o.q, pm.remoteQuality);
  o.maxBitrate = st.QUALITIES[o.q]?.br || null;
  // Flera versioner: klientens val (version=<id>), profilens sparade val (PUT /api/items/:id/version) eller den som
  // passar klienten bäst – bland versionerna som troligen är hela filmen (filmens längd från TMDB, versions.js)
  const versions = ver.versionsOf(main);
  const asked = versions.find(v => v.id === (+c.q.get('version') || (row.version_of ? row.id : 0))) || ver.pickedVersion(c.user.id, main, versions);
  const it = asked || ver.chooseVersion(versions, o, st.decide, st.QUALITIES[o.q]?.h || null, main.tmdb_runtime);
  if (versions.length > 1) { const gone = await fileGone(it); if (gone) return fail(c.res, 404, gone); }
  // Spårval utan angiven version kan komma från huvudfilens spårlista (appar) – översätt till den valda filen
  if (!asked) o = ver.mapTracks(o, main, it, st.streamsOf, st.subtitlesOf);
  // Inget ljudspår valt av klienten (t.ex. apparna): användarens föredragna språk – aldrig kommentar/syntolkning
  const audios = st.streamsOf(it).filter(s => s.type === 'audio');
  const prefAudio = pp.pickAudio(audios, prefs);
  if (!o.audio && prefAudio && prefAudio !== (audios.find(a => a.default) || audios[0])) o.audio = String(prefAudio.index);
  // Förvärmning: klienten har inte spårlistan än – samma förval som webbspelaren sedan skickar (audio=<förvalt spår>)
  if (warm && !o.audio) { const a = prefAudio || audios.find(x => x.default) || audios[0]; if (a) o.audio = String(a.index); }
  // Familjefilter (profilens val): tysta intervall ur undertexterna i ljudspårets språk. Klienter som tystar själva
  // (webbspelaren, ffc=1) får bara planen; övriga (apparna, Chromecast) får ljudet tystat av servern (o.mute → decide)
  const fmode = family.modeFor(c.user.id);
  let fmute = null;
  if (fmode !== 'off') {
    const aSel = audios.find(a => String(a.index) === o.audio) || audios.find(a => a.default) || audios[0];
    fmute = family.muteIntervals(it, aSel?.lang);
    // Påtvingat (barnprofil): servern tystar alltid – ffc=1 från klienten räcker inte för att få originalljudet
    if (c.q.get('ffc') !== '1' || family.enforced(c.user.id)) o.mute = fmute;
    if (!family.indexed(it)) sublines.kick(5000); // undertexterna har inte lästs än – nästa uppspelning har planen
  }
  // buf=1: klienten buffrar själv mycket (Windows-appens mpv). Utanför hemmet med Auto räcker det då att den uppmätta
  // bandbredden rymmer filens snittbithastighet med 10 % marginal – webbspelarens marginaler (75 % av mätningen, +15 %)
  // och kvalitetstakets bithastighet (1080p ≈ 10 Mbit/s) behövs inte. Utan mätning antas den räcka (mpv buffrar och
  // går att stoppa; omkodning kan mpv:s klient inte välja själv). Upplösningstaket gäller fortfarande (ärende #4).
  const srcKb = it.size && it.duration ? it.size * 8 / it.duration / 1000 : 0;
  const bufFits = c.q.get('buf') === '1' && auto && remote && (!bw || (srcKb > 0 && srcKb * 1.1 + 128 <= bw));
  if (bufFits) o.bwFits = true;
  let d = st.decide(it, o);
  // Remux och direktuppspelning har inga lägre steg att växla till. Ryms filen inte i den uppmätta bandbredden
  // kodas den om i stället – med alla steg upp till taket, så att kvaliteten kan gå upp igen.
  if (auto && remote && bw && !bufFits && d.mode !== 'transcode' && fitQ !== o.q) {
    const kb = it.size && it.duration ? it.size * 8 / it.duration / 1000 : 0;
    if (!kb || kb * 1.15 + 128 > bw * 0.75) { o.force = 'transcode'; o.forceWhy = 'bandwidth'; d = st.decide(it, o); }
  }
  // Automatisk kvalitet vid omkodning: mastern listar även lägre steg så att spelaren kan växla ner
  // Bara utanför hemmet: hemma räcker bandbredden, och byten mellan steg startar om omkodningen i onödan
  d.abr = auto && remote && d.mode === 'transcode';
  if (d.abr && bw) d.startBw = bw;
  // Token i URL behövs för appar, Chromecast och AirPlay (de skickar inte webbläsarens cookie)
  // Strömlänkar får en egen kortlivad token som bara gäller den här titeln (aldrig kontots token i URL:er)
  let token = null;
  const needTok = c.q.get('cast') === '1' || c.user.via !== 'cookie';
  if (c.q.get('info') !== '1' && !warm && needTok) token = createSession(c.user.id, 'media', { from: c.user, item: it.id, ip: clientIp(c.req) });
  const tq = token ? `?t=${token}` : '';
  const base = `/api/stream/${it.id}`;
  const hp = d.mode === 'direct' ? null : st.hlsParams(d, o, token);
  // Fortsätt titta: korta segment där uppspelningen börjar, så att första bilden kommer lika fort som från början
  const hs = Math.floor(Math.max(0, +c.q.get('start') || 0));
  if (hp && hs >= 6) hp.set('hs', String(hs));
  // Safaris egen HLS-spelare (iPhone, nhls=1): spellistan säger var uppspelningen börjar (EXT-X-START) – annars
  // hämtar den segment 0 först och spolar sedan, och förstarten mitt i filmen stoppas och startas om
  if (hp && hs >= 1 && o.nativeHls) hp.set('xs', String(hs));
  // Förvärmd ström (warm=1 strax före, samma val): uppspelningen tar över den – första segmentet är redan klart
  const wkey = `${c.user.id}:${it.id}`;
  if (hp && !warm && c.q.get('info') !== '1' && c.q.get('queue') !== '1') {
    const w = warmed.get(wkey);
    if (w) {
      warmed.delete(wkey);
      const q2 = new URLSearchParams(hp); q2.set('pid', w.pid);
      if (w.sig === warmSig(hp) && st.claimWarm(it, q2, c.user.id)) hp.set('pid', w.pid);
    }
  }
  // Direktuppspelning har också ett eget pid (som HLS-strömmarna i hlsParams): stoppet (/stop?pid=) gäller då bara den
  // här uppspelningen – utan pid stoppades profilens alla sessioner av titeln, även en annan enhets omkodning
  const dpid = crypto.randomBytes(4).toString('hex');
  const url = d.mode === 'direct' ? `${base}/direct${tq ? tq + '&' : '?'}pid=${dpid}` : `${base}/hls/master.m3u8?${hp}`;
  // info=1: titelsidan visar bara uppspelningsläget – det är ingen uppspelning.
  // queue=1: Chromecast köar nästa avsnitt (länkar och token nu, uppspelningen börjar senare) – ingen förstart eller "spelas nu".
  const queued = c.q.get('queue') === '1';
  const info = c.q.get('info') === '1' || queued || warm;
  const startAt = Math.max(0, +c.q.get('start') || 0);
  // Bio-läge (cinema=1, bara filmer från början): trailers och förfilm före filmen
  const preroll = c.q.get('info') !== '1' && !queued && c.q.get('cinema') === '1' && main.kind === 'movie' && startAt < 1
    ? await prerollFor(c, main, needTok) : [];
  if (c.res.writableEnded || c.req.destroyed) return;
  // Starta ffmpeg redan nu (inte när trailers spelas först – då hämtar spelaren filmen på nytt efteråt).
  // Anpassningsbar kvalitet (utanför hemmet): steget som mastern listar först – det spelaren troligast börjar med
  // (Safari/AVPlayer tar första varianten, hls.js samma steg efter bandbredden). Väljer spelaren ett annat steg
  // stoppas det förstartade när det stegets första segment begärs (samma pid, ensureCapacity i stream.js).
  // Snabbstart: väck disken direkt och räkna träff/miss i startcachen (före ffmpeg, som kan läsa ur den)
  if (!info) prestart.notePlay(it, startAt, d.mode);
  // Appen ritar den valda PGS-undertexten själv (bsub=1, inte inbränd): servern börjar läsa spåret redan nu, där
  // uppspelningen börjar, så att de första bilderna är klara när appen frågar efter dem (pgs.js)
  if (!info && o.bsub && o.sub && !d.burn) { const ps = pgsSub(it, o.sub); if (ps) pgs.job(it, ps).reader?.want(startAt); }
  if (hp && !info && !preroll.length) st.prewarm(it, d.abr ? st.abrStartQuery(it, hp) : hp, c.user.id, startAt);
  if (warm) {
    // Inget förvärms när trailers spelas först, vid anpassningsbar kvalitet eller när en bildundertext ska brännas in
    // (klienten väljer den först när den har spårlistan). Direktuppspelning behöver ingen ström – disken väcks ovan.
    let ok = false;
    if (hp && !d.abr && !preroll.length && !warmBurns(it, audios, o, prefs) && warmAllowed(c.user.id)) {
      prestart.wake(it);
      ok = st.warm(it, hp, c.user.id, startAt);
      if (ok) { if (warmed.size > 500) warmed.clear(); warmed.set(wkey, { sig: warmSig(hp), pid: hp.get('pid') }); }
    } else if (!hp) prestart.wake(it);
    return send(c.res, 200, { warm: ok, mode: d.mode });
  }
  // Framsteget räknas mot den här filens längd (POST /api/items/:id/progress)
  if (!info) ver.notePlayed(c.user.id, main.id, it.id);
  if (it.duration && !info) trakt.scrobble(c.user.id, main, 'start', startAt / it.duration * 100).catch(() => {});
  // Diagnos i loggen: vad som valdes och hur lång tid beslutet tog (långsam start felsöks härifrån)
  if (!info) console.log(`[uppspelning] ${main.title}: ${d.mode}${d.q && d.q !== 'orig' ? ' ' + d.q + 'p' : ''}${remote ? ' (utanför hemmet)' : ''} – ${d.reasons.join(', ') || 'direkt'} – beslut på ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  // Uppskattad bithastighet (kbit/s) för statistiken: omkodningens steg, annars filens genomsnitt
  const kbps = d.mode === 'transcode' && st.QUALITIES[d.q]?.br ? st.videoKbps(d.q, d.vc) : it.size && it.duration ? Math.round(it.size * 8 / it.duration / 1000) : null;
  if (!info) act.startPlay({ user: c.user, item: main, mode: d.mode, quality: d.q, ip: clientIp(c.req), remote, ua: c.req.headers['user-agent'], reasons: d.reasons,
    start: Math.max(0, +c.q.get('start') || 0), kbps });
  const allSubs = st.subtitlesOf(it);
  const lang = reqLang(c.req);
  // Förvalda spår enligt användarens val (nya fält): ljudet ovan, undertexten bland textundertexterna (subtitles)
  const selAudio = audios.find(a => String(a.index) === String(d.audio)) || prefAudio;
  const defSub = pp.pickSub(allSubs, selAudio, prefs);
  const subs = textSubsOut(it, allSubs, tq, fmode);
  // Förvalet vill visa en hel undertext som titeln saknar: servern hämtar (och synkar) en från OpenSubtitles i
  // bakgrunden (autosubs.js – högst en gång per titel, språk och dygn). subsFetching (tillägg) = språken som hämtas;
  // webbspelaren frågar /api/items/:id/subfetch tills den finns.
  const miss = info ? null : pp.missingSubLang(allSubs, selAudio, prefs);
  if (miss) autosubs.request(it, miss);
  const subsFetching = info ? [] : autosubs.fetching(it.id);
  // Bildundertexter (PGS) som webbspelaren och Apple-appen (bsub=1) ritar själva – äldre appar använder inbränning via sub=
  const imageSubs = allSubs.filter(s => s.pgs).map(s => ({ id: s.id, label: s.label, lang: s.lang, forced: s.forced, url: `${base}/pgs/${s.id}?v=${it.mtime | 0}${token ? '&t=' + token : ''}` }));
  send(c.res, 200, {
    mode: d.mode, url, reasons: reasonsIn(lang, d.reasons), hdr: it.hdr, tonemap: d.tonemap, burn: d.burn || null,
    // Remux av en fil med öppen GOP (mse=1, och AVPlayer – nhls=1/avp=1 – som alltid får 'tc'): 'tc' = spelaren kan
    // inte börja avkoda mitt i, spolning utanför bufferten byter
    // till omkodning direkt (video.js) i stället för att vänta på avkodningsfelet; 'ra' = spelaren tömmer bufferten
    // före en spolning inom den, så att segmentet hämtas med ra=. gopIdr: andra nyckelbilden – spolning före den
    // börjar avkoda på filens första nyckelbild (IDR) och behöver inget av det.
    ...(d.gop ? { gop: d.gop, gopIdr: d.gopIdr } : {}),
    // Videons codec i strömmen (tillägg): vid omkodning h264, hevc eller av1 (tc=), annars källans
    vcodec: d.vcodec,
    duration: it.duration, subtitles: subsIn(lang, subs), imageSubs: subsIn(lang, imageSubs), token, remote, quality: d.q,
    ...(subsFetching.length ? { subsFetching } : {}),
    intro: it.intro_end ? { start: it.intro_start || 0, end: it.intro_end } : null, credits: it.credits_start || null,
    recap: it.recap_end ? { start: it.recap_start || 0, end: it.recap_end } : null,
    chapters: chaptersOf(it), audio: st.streamsOf(it).filter(s => s.type === 'audio').map(a => ({ index: a.index, lang: a.lang, title: a.title, codec: a.codec, channels: a.channels, default: a.default })),
    audioSelected: d.audio ?? null,
    defaultAudio: prefAudio ? prefAudio.index : null, defaultSub: defSub ? defSub.id : null,
    autoSkip: { intro: prefs.skipIntro, recap: prefs.skipRecap, credits: prefs.skipCredits },
    // stillWatching: fråga "Tittar du fortfarande?" efter så många automatiska avsnitt i rad (0 = aldrig), eller efter
    // stillWatchingMinutes utan att någon rört kontrollerna (0 när frågan är avstängd)
    autoNext: { enabled: prefs.autoNext, countdown: prefs.nextCountdown, stillWatching: prefs.stillWatching,
      stillWatchingMinutes: prefs.stillWatching ? pp.STILL_WATCHING_MINUTES : 0 }, subAutoSync: prefs.autoSync,
    ...(preroll.length ? { preroll } : {}),
    // Familjefiltret (tillägg, bara när det är på): mute = [[start, slut]] att tysta, skip = scener att hoppa över,
    // server = strömmen är redan tystad av servern
    ...(fmode !== 'off' ? { filter: family.planFor(it, c.user.id, { mute: fmute, serverMute: !!d.ff }) } : {}),
    ...(versions.length > 1 ? { version: it.id, versions: ver.versionList(versions, lang, main.tmdb_runtime) } : {}),
    // Tillägg: filmen är delad i flera filer som spelas i följd (antal delar)
    ...(stacks.isStack(it) ? { parts: it.parts.length } : {}),
    mime: d.mode === 'direct' ? (MIME[path.extname(it.path).toLowerCase()] || 'video/mp4') : 'application/vnd.apple.mpegurl'
  });
});
// Textundertexterna som /playback skickar dem. source/syncable/sync (tillägg): webbens "Synka automatiskt" – servern
// lägger själv på sparad synk i url. fetched (tillägg): automatiskt hämtad från nätet ({ exact, sync }, sync =
// 'queued'|'running'|'done'|'unsure'|'error' – unsure/error = kanske inte synkad), key se nedan. ff=1: maskerad text (familjefiltret)
// – en egen adress så att webbläsarens cache inte blandar ihop profilerna.
function textSubsOut(it, allSubs, tq, fmode) {
  const sq = fmode !== 'off' ? (tq ? tq + '&ff=1' : '?ff=1') : tq;
  return allSubs.filter(s => !s.bitmap).map(s => {
    const sync = subsync.syncable(s) ? subsync.adjustment(it, s) : null;
    const fetched = s.source === 'downloaded' ? autosubs.fetchedOf(it.id, s.file) : null;
    return { id: s.id, label: s.label, lang: s.lang, forced: s.forced, url: `/api/stream/${it.id}/subs/${s.id}.vtt${sq}`,
      source: s.source, syncable: subsync.syncable(s), ...(sync ? { sync } : {}), ...(fetched ? { fetched } : {}),
      // key (tillägg): '<källa>:<filnamn>' för undertextfiler – id:t (x0, d1 …) kan flyttas när en fil tillkommer
      ...(s.file ? { key: `${s.source}:${path.basename(s.file)}` } : {}) };
  });
}
// Webbspelaren medan en undertext hämtas (subsFetching i /playback) och efter "Sök undertext…" i spelaren: språken som
// hämtas just nu och titelns textundertexter i samma form som i /playback (adresserna utan token – webben har kakan)
route('GET', '/api/items/:id/subfetch', user, (c) => {
  const it = mediaItem(c); if (!it) return;
  c.res.setHeader('Cache-Control', 'no-store');
  send(c.res, 200, { fetching: autosubs.fetching(it.id), subtitles: subsIn(reqLang(c.req), textSubsOut(it, st.subtitlesOf(it), '', family.modeFor(c.user.id))) });
});
// Bio-läge: trailers för osedda filmer inom profilens åldersgräns och (sist) administratörens förfilm.
// Varje post får en egen adress; token (appar/Chromecast) gäller bara den trailern eller förfilmen.
async function prerollFor(c, movie, needTok) {
  const prefs = cinema.getPrefs(c.user.id);
  if (!cinema.enabled(prefs)) return [];
  const tok = (scope) => needTok ? 't=' + createSession(c.user.id, 'media', { from: c.user, item: scope, ip: clientIp(c.req) }) : '';
  const list = cinema.pickTrailers(c.user.id, movie, prefs.trailers, { age: ageFilter(c.user.id), taste: genreProfile(c.user.id) }).map(t => {
    const q = tok(TRAILER_SCOPE + t.tid);
    return { kind: 'trailer', itemId: t.itemId, trailerId: t.tid, title: t.title, url: `/api/trailers/${t.tid}/stream${q ? '?' + q : ''}`,
      mime: MIME[path.extname(t.path).toLowerCase()] || 'video/mp4', path: t.path };
  });
  const pre = prefs.preroll ? cinema.pickPreroll(insideMedia) : null;
  if (pre) {
    const q = tok(cinema.PREROLL_SCOPE + pre.n);
    list.push({ kind: 'preroll', itemId: null, title: 'Förfilm', url: `/api/cinema/preroll/${pre.n}/stream${q ? '?' + q : ''}`,
      mime: MIME[path.extname(pre.path).toLowerCase()] || 'video/mp4', path: pre.path });
  }
  const durs = await Promise.all(list.map(x => cinema.durationOf(x.path)));
  return list.map(({ path: _, ...x }, i) => ({ ...x, duration: durs[i] }));
}
const prerollStream = { auth: true, media: true, scope: (p) => cinema.PREROLL_SCOPE + (+p.n) };
const servePreroll = (c) => {
  const f = cinema.prerollFiles(insideMedia)[+c.p.n];
  if (!/^\d{1,4}$/.test(c.p.n) || !f) return fail(c.res, 404, 'Finns inte');
  if (screenBlock(c)) return;
  fs.stat(f, (e, s) => e || !s.isFile() ? fail(c.res, 404, 'Filen finns inte längre')
    : streamFile(c.req, c.res, f, s.size, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'video/mp4', 'Cache-Control': 'private, no-transform' }));
};
route('GET', '/api/cinema/preroll/:n/stream', prerollStream, servePreroll);
route('HEAD', '/api/cinema/preroll/:n/stream', prerollStream, servePreroll);
route('GET', '/api/me/cinema', user, (c) => send(c.res, 200, { ...cinema.getPrefs(c.user.id), max: cinema.MAX_TRAILERS, prerollAvailable: cinema.prerollFiles(insideMedia).length > 0 }));
route('PUT', '/api/me/cinema', user, async (c) => {
  const b = await readJson(c.req);
  cinema.setPrefs(c.user.id, b);
  send(c.res, 200, { ...cinema.getPrefs(c.user.id), max: cinema.MAX_TRAILERS, prerollAvailable: cinema.prerollFiles(insideMedia).length > 0 });
});
// Uppspelningsval per konto (ljud-/undertextspråk, undertextläge, överhoppning, nästa avsnitt, standardkvalitet)
route('GET', '/api/me/playback-prefs', user, (c) => send(c.res, 200, playbackPrefsOut(c.user.id)));
route('PUT', '/api/me/playback-prefs', user, async (c) => {
  const b = await readJson(c.req);
  if (!b || typeof b !== 'object' || Array.isArray(b)) return fail(c.res, 400, 'Ogiltiga val');
  pp.setPrefs(c.user.id, b);
  send(c.res, 200, playbackPrefsOut(c.user.id));
});
// remoteCap = administratörens tak utanför hemmet (visas i Mitt konto)
const playbackPrefsOut = (uid) => ({ ...pp.getPrefs(uid), remoteCap: getSetting('remote_quality', process.env.REMOTE_QUALITY || '1080') });
// Väck disken i förväg (pekaren på Spela): läser lite av filen i bakgrunden. Serie = nästa avsnitt för profilen.
route('POST', '/api/items/:id/wake', user, (c) => {
  let row = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!row || !allowedFor(c.user.id, row)) return fail(c.res, 404, 'Finns inte');
  if (row.kind === 'show') {
    row = get(`SELECT i.* FROM items i LEFT JOIN progress p ON p.item_id=i.id AND p.user_id=? WHERE i.parent_id=? AND i.kind='episode' AND i.version_of IS NULL AND i.path IS NOT NULL AND i.missing_since IS NULL
      AND COALESCE(p.watched,0)=0 ORDER BY ${startedSql()} DESC, i.season, i.episode LIMIT 1`, c.user.id, row.id);
    if (!row || !allowedFor(c.user.id, row)) return send(c.res, 200, { ok: true, woke: false });
  }
  send(c.res, 200, { ok: true, woke: prestart.wake(row, c.user.id) });
});
// Profiler med skärmtid får originalfilen i några gånger filens bithastighet (server/pace.js): en spelare märker inget,
// men hela filen går inte att hämta på några sekunder och ses ur en egen kopia utan att skärmtiden går
const directPace = (c, it) => screen.rulesFor(c.user.id) ? () => pace.pacer(c.user.id, it, { key: 'i:' + ver.mainIdOf(it) }) : null;
// HLS-segmenten på samma sätt: varje segment kostar sin längd ur profilens hink (pace.take, samma hink som /direct)
const segPace = (c, it) => screen.rulesFor(c.user.id) ? (secs) => pace.take(c.user.id, 'i:' + ver.mainIdOf(it), secs, () => !c.res.destroyed && !c.req.destroyed) : null;
route('GET', '/api/stream/:id/direct', media, (c) => { const it = mediaItem(c); if (it && !familyBlock(c, it)) st.serveDirect(c.req, c.res, it, directPace(c, it)); });
route('HEAD', '/api/stream/:id/direct', media, (c) => { const it = mediaItem(c); if (it && !familyBlock(c, it)) st.serveDirect(c.req, c.res, it); });
// Originalfilen som nedladdning kan spelas i vilken spelare som helst, och servern kan inte räkna tiden. Profiler med
// skärmtid får den därför inte (canDownloadFile i /api/status) – Spara offline i apparna och webben fungerar, eftersom
// de lämnar in tiden som spelats utan nät (POST /api/screentime/offline).
route('GET', '/api/stream/:id/download', user, (c) => {
  const it = mediaItem(c); if (!it || familyBlock(c, it)) return;
  if (screen.rulesFor(c.user.id)) return fail(c.res, 403, 'Profilen har skärmtid, och tiden räknas inte för en nedladdad fil. Använd Spara offline i appen eller webbläsaren i stället.');
  // Film i flera delar: en del i taget (part=1, 2 …; utan part del 1). Spara offline ger hela filmen i en fil.
  if (stacks.isStack(it)) {
    const k = Math.max(1, parseInt(c.q.get('part')) || 1), p = stacks.partRow(it, k);
    if (!p) return fail(c.res, 404, `Filmen har bara ${it.parts.length} delar`);
    return st.serveDownload(c.req, c.res, p);
  }
  st.serveDownload(c.req, c.res, it);
});
route('GET', '/api/stream/:id/hls/master.m3u8', media, (c) => { const it = mediaItem(c); if (it) st.serveMaster(c.res, it, c.q); });
// Förhandsbilder för Apples tidslinje: I-frame-spellistan och dess fil (byteintervall), se iframes.js
route('GET', '/api/stream/:id/hls/iframes.m3u8', media, (c) => { const it = mediaItem(c); if (it) st.serveIframePlaylist(c.res, it, c.q); });
route('GET', '/api/stream/:id/hls/iframes.mp4', media, (c) => { const it = mediaItem(c); if (it) st.serveIframeFile(c.req, c.res, it); });
route('HEAD', '/api/stream/:id/hls/iframes.mp4', media, (c) => { const it = mediaItem(c); if (it) st.serveIframeFile(c.req, c.res, it); });
route('GET', '/api/stream/:id/hls/index.m3u8', media, (c) => { const it = mediaItem(c); if (it) st.servePlaylist(c.res, it, c.q); });
route('GET', '/api/stream/:id/hls/init.mp4', media, async (c) => { const it = mediaItem(c); if (it) await st.serveInit(c.req, c.res, it, c.q, c.user.id); });
route('GET', '/api/stream/:id/hls/seg-:n.m4s', media, async (c) => { const it = mediaItem(c); if (it) await st.serveSegment(c.req, c.res, it, +c.p.n, c.q, c.user.id, segPace(c, it)); });
route('GET', '/api/stream/:id/hls/seg-:n.ts', media, async (c) => { const it = mediaItem(c); if (it) await st.serveSegment(c.req, c.res, it, +c.p.n, c.q, c.user.id, segPace(c, it)); });
// Vad servern har klart eller kodar just nu för uppspelningen (pid) – för appar som inte ser X-Seg-Ready på segmenten
// (Expo). Samma behörighet som strömmen; startar aldrig ffmpeg och skapar ingen session (stream.js readyInfo).
route('GET', '/api/stream/:id/hls/ready', media, (c) => {
  const it = mediaItem(c); if (!it) return;
  c.res.setHeader('Cache-Control', 'no-store');
  send(c.res, 200, st.readyInfo(it.id, c.user.id, pidOf(c)));
});
route('GET', '/api/stream/:id/hls/subs-:sid.m3u8', media, (c) => { const it = mediaItem(c); if (it) st.serveSubPlaylist(c.res, it, c.p.sid, c.q); });
route('GET', '/api/stream/:id/subs/:sid', media, async (c) => { const it = mediaItem(c); if (it) await st.serveSubtitle(c.req, c.res, it, c.p.sid.replace(/\.vtt$/, ''), c.q, (sub) => subsync.adjustment(it, sub), subMask(c)); });
// Familjefiltret maskerar svordomar i undertexten efter profilens val (oavsett adress – ff=1 skiljer bara cachen åt)
const subMask = (c) => family.modeFor(c.user.id) !== 'off' ? (vtt, sub) => family.maskVtt(vtt, sub.lang) : null;
const pgsSub = (it, sid) => st.subtitlesOf(it).find(s => s.id === sid && s.pgs);
route('GET', '/api/stream/:id/pgs/:sid', media, async (c) => {
  const it = mediaItem(c); if (!it) return;
  const sub = pgsSub(it, c.p.sid); if (!sub) return fail(c.res, 404, 'Undertext saknas');
  await pgs.serveIndex(c.res, it, sub, +c.q.get('pos') || 0);
});
route('GET', '/api/stream/:id/pgs/:sid/:n', media, (c) => {
  const it = mediaItem(c); if (!it) return;
  const sub = pgsSub(it, c.p.sid); if (!sub) return fail(c.res, 404, 'Undertext saknas');
  const n = c.p.n.replace(/\.png$/, '');
  if (!/^\d{1,6}$/.test(n)) return fail(c.res, 400, 'Ogiltig bild');
  pgs.serveImage(c.req, c.res, it, sub, +n);
});
route('POST', '/api/stream/:id/stop', user, (c) => {
  // Klienten anger filmen; omkodningen kan gälla vilken version som helst av den
  const row = get('SELECT * FROM items WHERE id=?', +c.p.id);
  const ids = row ? ver.versionsOf(ver.mainOf(row)).map(v => v.id) : [+c.p.id];
  // pid (webbspelaren, även vid direktuppspelning): bara den uppspelningen – en Chromecast eller annan enhet på samma
  // konto fortsätter. Utan pid (apparna) stoppas användarens sessioner av titeln, utom de som en annan enhet (annan
  // adress) hämtat segment från den senaste minuten (stream.js stopUserSessions).
  const pid = /^[0-9a-f]{8}$/.test(c.q.get('pid') || '') ? c.q.get('pid') : '';
  // gone=1: sidan stängdes (webbspelaren vid pagehide) – en sen begäran från den startar ingen ny omkodning
  const gone = !!pid && c.q.get('gone') === '1';
  const ip = clientIp(c.req);
  for (const id of new Set([+c.p.id, ...ids])) st.stopUserSessions(id, c.user.id, pid, { gone, ip });
  // Statistik och webhooks (media.stop): uppspelningen räknas på filmen/huvudraden. replaced=1 (webbspelaren): bara
  // en ström som ersatts av en nyare i samma uppspelning (flera spolningar i rad) – uppspelningen fortsätter
  // Skärmtiden: nästa start av samma titel är en ny uppspelning – tiden emellan räknas inte (screentime.js heartbeat)
  // Spelar en annan enhet med samma profil titeln (annat pid, eller för apparna en annan adress, activity.js
  // clientStop) fortsätter dess "Pågår nu", och skärmtiden ser inget stopp – annars räknades inte dess nästa livstecken.
  const main = row && ver.mainOf(row).id;
  if (row && !(pid && c.q.get('replaced') === '1') && act.clientStop(c.user.id, main, undefined, { pid, ip })) screen.stopped(c.user.id, 'i:' + main);
  send(c.res, 200, { ok: true });
});

// Spelarens Statistik: strömningssessionen (hastighet, försprång, väntan på segment) och serverns händelseslinga.
// Bara den egna sessionen av titeln (pid = uppspelningen); bakgrundsjobben bara som typer (inga titlar).
const pidOf = (c) => /^[0-9a-f]{8}$/.test(c.q.get('pid') || '') ? c.q.get('pid') : '';
const statsOf = (c, it) => ({ session: st.sessionStats(it.id, c.user.id, pidOf(c)), loop: loopStats(), hw: st.hwStatus.active,
  jobs: [...new Set(jobs.list().map(j => j.kind))], watching: jobs.watching() });
route('GET', '/api/stream/:id/stats', user, (c) => {
  const it = mediaItem(c); if (!it) return;
  send(c.res, 200, statsOf(c, it));
});
// Spelaren hackade (bufferten tog slut): orsaken bestäms ur spelarens och serverns mätvärden, loggas och syns i
// aktiviteten (stalls/stallCause på uppspelningen). Högst en rapport per uppspelning och 5 s.
const stallSeen = new Map();
route('POST', '/api/stream/:id/stall', user, async (c) => {
  const it = mediaItem(c); if (!it) return;
  const b = await readJsonLoose(c.req);
  const key = `${c.user.id}-${it.id}-${pidOf(c)}`, nowMs = Date.now();
  if (nowMs - (stallSeen.get(key) || 0) < 5000) return send(c.res, 200, { ok: true, skipped: true });
  stallSeen.set(key, nowMs);
  if (stallSeen.size > 500) for (const [k, t] of stallSeen) if (nowMs - t > 60e3) stallSeen.delete(k);
  const num = (v, max = 1e12) => Number.isFinite(+v) ? Math.max(0, Math.min(max, +v)) : 0;
  const f = b.lastFrag && typeof b.lastFrag === 'object' ? { load: num(b.lastFrag.load, 6e5), wait: num(b.lastFrag.wait, 6e5), dur: num(b.lastFrag.dur, 600) } : null;
  const cl = { bw: num(b.bw), bitrate: num(b.bitrate), dropped: num(b.dropped, 1e7), buffer: num(b.buffer, 1e4), position: num(b.position, 1e6), lastFrag: f };
  const s = statsOf(c, it);
  const r = stallCause(s.session, cl, s.loop);
  const row = get('SELECT * FROM items WHERE id=?', it.id);
  const main = row ? ver.mainOf(row) : it;
  act.noteStall(c.user.id, main.id, r.cause);
  const pos = `${Math.floor(cl.position / 60)}:${String(Math.floor(cl.position % 60)).padStart(2, '0')}`;
  console.warn(`[uppspelning] hack i ${main.title || it.title} vid ${pos} (${s.session?.mode || 'direkt'}): ${r.text}`);
  send(c.res, 200, { ok: true, ...r });
});

// Webbspelaren kunde inte avkoda remuxen från en punkt och bytte till omkodning (öppen GOP, remuxFallback i
// web/js/player/video.js). Servern litar inte på rapporten: den provar själv nyckelbilderna runt positionen
// (opengop.js) och minns filen bara om felet går att återskapa – då omkodas den direkt för webbspelare med hls.js.
route('POST', '/api/stream/:id/opengop', user, async (c) => {
  const it = mediaItem(c); if (!it) return;
  const b = await readJsonLoose(c.req);
  const pos = Number.isFinite(+b.position) ? Math.max(0, Math.min(+b.position, it.duration || 0)) : 0;
  st.probeGop(it, { at: pos }).catch(() => {});
  send(c.res, 202, { ok: true });
});

// Undertexter från nätet: OpenSubtitles.com och reserverna Subdl och Podnapisi (server/subsources.js). Svaret är en
// lista som förut; source/sourceName (tillägg) säger varifrån träffen kommer, OpenSubtitles först. Nedladdningen går
// alltid via servern (webbläsaren kontaktar aldrig källorna); source saknas = OpenSubtitles (äldre klienter).
route('GET', '/api/items/:id/subsearch', user, async (c) => {
  const it = mediaItem(c); if (!it) return;
  // lang (högst 8 språk, eller all) och q (fritext-titel) – subsources.parseSearch
  const { langs, query } = subsources.parseSearch(c.q);
  try { send(c.res, 200, await subsources.searchAll(it, langs, { query })); }
  catch (e) { subFail(c, e); }
});
route('POST', '/api/items/:id/subdownload', user, async (c) => {
  const it = mediaItem(c); if (!it) return;
  const { fileId, lang, source } = await readJson(c.req);
  if (!fileId) return fail(c.res, 400, 'fileId saknas');
  if (source != null && !subsources.byId(String(source))) return fail(c.res, 400, 'Okänd undertextkälla');
  try {
    const r = await subsources.download(it, source ? String(source) : 'opensubtitles', String(fileId), lang); st.forgetSubtitles(it); libfilter.forget(it.id);
    // Synka direkt i bakgrunden (Mitt konto → Uppspelning) – klart när filmen startas
    const sub = st.subtitlesOf(it).find(s => s.source === 'downloaded' && path.basename(s.file) === r.file);
    if (sub && pp.getPrefs(c.user.id).autoSync) { startSync(it, sub, null); r.syncing = true; }
    // Tillägg: undertextens id (d0, d1 …) så att titelsidan kan förvälja den vid start
    if (sub) r.id = sub.id;
    send(c.res, 200, r);
  } catch (e) { subFail(c, e); }
});
// Fel från undertextkällorna: code (tillägg) säger vad apparna ska förklara – no_source = ingen källa påslagen (400),
// quota = dagens gräns eller för många anrop, unavailable = källorna svarar inte (502)
function subFail(c, e) {
  const status = e.status === 400 || e.status === 404 ? e.status : 502;
  const code = status === 400 && !subsources.enabledSources().length ? 'no_source' : subsources.isQuota(e) ? 'quota' : status === 502 ? 'unavailable' : undefined;
  send(c.res, status, { error: e.message, ...(code ? { code } : {}) });
}
// Automatisk synk av en undertextfil mot ljudet (server/subsync.js). audio = ljudspårets index (spelarens val),
// annars filens standardspår.
const defAudioOf = (it) => { const a = st.streamsOf(it).filter(s => s.type === 'audio'); return (a.find(x => x.default) || a[0])?.index ?? null; };
const startSync = (it, sub, audio, force = false) => subsync.start(it, sub, { audio: audio ?? defAudioOf(it), force, getVtt: () => st.subtitleVtt(it, sub) });
const syncSub = (c, it) => {
  const sub = st.subtitlesOf(it).find(s => s.id === c.p.sid);
  if (!sub || !subsync.syncable(sub)) { fail(c.res, 400, 'Bara undertextfiler (externa eller nedladdade) kan synkas'); return null; }
  return sub;
};
route('GET', '/api/items/:id/subs/:sid/sync', user, (c) => {
  const it = mediaItem(c); if (!it) return;
  const sub = syncSub(c, it); if (sub) send(c.res, 200, subsync.status(it, sub));
});
// Justeringen gäller undertextfilen för alla profiler – och familjefiltrets tysta intervall räknas efter den:
// bara vuxna profiler får ändra den (en barnprofil kunde annars flytta tystnaden bort från svordomarna)
const kidSync = (c) => { if (c.user.max_age == null) return false; fail(c.res, 403, 'Barnprofiler kan inte ändra undertextsynken'); return true; };
route('POST', '/api/items/:id/subs/:sid/sync', user, async (c) => {
  if (kidSync(c)) return;
  const it = mediaItem(c); if (!it) return;
  const sub = syncSub(c, it); if (!sub) return;
  const b = await readJson(c.req);
  const audio = st.streamsOf(it).find(s => s.type === 'audio' && String(s.index) === String(b?.audio ?? ''))?.index ?? null;
  send(c.res, 200, startSync(it, sub, audio, !!b?.force));
});
route('PUT', '/api/items/:id/subs/:sid/sync', user, async (c) => {
  if (kidSync(c)) return;
  const it = mediaItem(c); if (!it) return;
  const sub = syncSub(c, it); if (!sub) return;
  const b = await readJson(c.req);
  if (!b || !Number.isFinite(+b.offset)) return fail(c.res, 400, 'Ogiltig förskjutning');
  subsync.save(it, sub, { offset: +b.offset, ratio: b.ratio == null ? 1 : +b.ratio });
  send(c.res, 200, subsync.status(it, sub));
});
route('DELETE', '/api/items/:id/subs/:sid', admin, (c) => {
  const it = mediaItem(c); if (!it) return;
  const s = st.subtitlesOf(it).find(x => x.id === c.p.sid);
  if (!s || s.source !== 'downloaded') return fail(c.res, 400, 'Endast nedladdade undertexter kan tas bort');
  os.removeDownloaded(it, s.file);
  subsync.forget(it, s);
  autosubs.forget(it.id, s.file);
  st.forgetSubtitles(it);
  libfilter.forget(it.id); // undertextspråken i bibliotekets filter
  send(c.res, 200, { ok: true });
});
// Intro/eftertexter: justera manuellt eller analysera om
route('PUT', '/api/items/:id/markers', admin, async (c) => {
  const { introStart, introEnd, creditsStart } = await readJson(c.req);
  const n = (x) => x === null || x === '' || x === undefined ? null : Math.max(0, +x);
  run('UPDATE items SET intro_start=?, intro_end=?, credits_start=?, markers_done=1 WHERE id=?', n(introStart), n(introEnd), n(creditsStart), c.p.id);
  send(c.res, 200, { ok: true });
});
route('POST', '/api/items/:id/markers/redetect', admin, (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it) return fail(c.res, 404, 'Finns inte');
  if (it.kind === 'show') run('UPDATE items SET markers_done=0 WHERE parent_id=?', it.id);
  else if (it.kind === 'episode') run('UPDATE items SET markers_done=0 WHERE parent_id=? AND season=?', it.parent_id, it.season);
  scan(it.library_id);
  send(c.res, 200, { ok: true });
});
