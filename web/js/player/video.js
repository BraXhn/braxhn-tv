// Videospelaren: start, laddning (direkt/HLS), framsteg, nästa avsnitt och stängning
import { $, $$, api, esc, fmtTime, imgUrl, locale, me, postProgress, status, store, sxe, toast, toastErr, t } from '../core.js';
import { M, musicSession, videoSession } from '../audio.js';
import { canAirPlay, capsQuery, lastBandwidth, measureBandwidth, mseNeeded, nativeHls, noteBandwidth, noteRemuxFailed, saveData } from './caps.js';
import { watchStall } from './stall.js';
import { watchNativeSeeks } from './nativeseek.js';
import { abrClass, cleanRange, hlsConfig, openGopSeek, qualitySteps, randomAccess, randomAccessUrl, readyRange, recoverPlan, seekRestart, segNo, startEstimate, tcRestart } from './hlsconfig.js';
import { stopStats, toggleStats, watchPlayback } from './stats.js';
import { castItem, castReady } from './cast.js';
import { runPreroll } from './cinema.js';
import { bindControls, keys } from './controls.js';
import { closeOverlays, noteOpener, overlayClose, overlayOpen, setMini, stopVideo } from './overlay.js';
import { joinParty } from './party.js';
import { openRemotePicker } from './remote.js';
import { remoteButton } from '../ui/buttons.js';
import { pgsStop, restyleSubs, setSubs, subBurns, textStop } from './subs.js';
import { SKIP_DELAY, nextPlan, skipPlan, stillWatchingDue } from './autoskip.js';
import { migrateLocalPrefs } from './playprefs.js';
import { applyFilter, initFilter, stopFilter } from './familyfilter.js';
import { applyAudioFx, applySubStyle, audioFx, bindSubStyleFields, measureCtl, serverFxParams, setAudioFx, stopAudioFx, subStyleFields, thumbStyle, webAudioFx } from './comfort.js';
import { route } from '../router.js';
import { screenBadge, screenSt, timeUp } from '../screentime.js';
import { attachSleep, setSleep, sleepCarry, sleepClosed, sleepStopsNext } from './sleep.js';
import { showScreenLeft } from './screenleft.js';
import { ICON, glyph } from '../ui/icons.js';
import { need, provide } from '../lazy.js';
import { audioLabel } from '../ui/tracklabel.js';
import { playNative, stopNative } from './native.js';
import { nativeHost } from './nativeplan.js';
import * as self from './video.js';
provide('video', self); // fasaderna i lazy.js når modulen härifrån

// Som ovan, men avbryter även en uppspelning som håller på att starta. wait: ger ett löfte som uppfylls när filmens
// sista position har sparats (profilbyte – sparningen får inte gå med nästa profils kaka)
export function closeAllPlayers({ wait = false } = {}) { playSeq++; const saved = wait ? closePlayer(false, { wait }) : undefined; closeOverlays(); return saved; }

// ---------- spelare ----------
export let P = null;
let rate = 1; // uppspelningshastighet – följer med till nästa avsnitt under besöket
// Kvalitet vald under ⚙ – gäller resten av besöket. Auto = kontots standardkvalitet (Mitt konto → Uppspelning).
let quality = 'auto';
const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
// Titlar som webbläsaren inte kunde avkoda som remux under besöket (se remuxFallback) – de omkodas direkt nästa gång
const noRemux = new Set();
let playSeq = 0; // ökas för varje play() och när alla spelare stängs – äldre anrop avbryter sig själva
// "Tittar du fortfarande?": automatiska starter av nästa avsnitt (nedräkningen i slutet, eftertexterna) sedan någon
// senast rörde tangentbord, mus, pekskärm, mediatangenter eller fjärrkontrollen, och när det var. Gäller över avsnitten
// under besöket; stillWatchingDue (autoskip.js) avgör efter kontots val (autoNext.stillWatching i /playback).
export const AUTO = { count: 0, since: Date.now() };
export function noteActivity() { AUTO.count = 0; AUTO.since = Date.now(); }
for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchstart']) document.addEventListener(ev, noteActivity, { capture: true, passive: true });
// Musen: bara en riktig förflyttning (några bildpunkter), inte händelser som webbläsaren skickar när sidan ändras under pekaren
let mouseAt = null;
document.addEventListener('mousemove', (e) => {
  const m = mouseAt; mouseAt = [e.screenX, e.screenY];
  if (m && Math.abs(m[0] - e.screenX) + Math.abs(m[1] - e.screenY) >= 4) noteActivity();
}, { capture: true, passive: true });
export function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  const add = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = () => ok(window.Hls); s.onerror = no; document.head.append(s); });
  return add(new URL('../../vendor/hls.min.js', import.meta.url).href); // samma bygge som modulen (cachas för alltid)
}
// Startknapp: inaktiveras medan spelaren startar (dubbelklick ger inte två spelare)
export function startPlay(b, ...args) {
  if (b) { if (b.disabled) return; b.disabled = true; noteOpener(b); }
  return play(...args).catch(e => toastErr(e)).finally(() => { if (b) b.disabled = false; });
}

export async function play(id, start = 0, opts = {}) {
  const seq = ++playSeq;
  let it;
  await migrateLocalPrefs(); // en gång: gamla webbläsarval (undertextspråk, kvalitet) flyttas till kontot
  if (seq !== playSeq) return;
  const partyId = opts.party || (P && P.party) || null;
  // Flera versioner: hämta spårlistan (ljud/undertexter) för den version som faktiskt spelas
  const want = opts.version || store.get('version.' + id, '');
  // /playback skickas samtidigt som titelns uppgifter hämtas (förut efter: 40–150 ms senare), så att servern startar
  // strömmen direkt. load() använder svaret om spårvalen stämmer, annars frågar den igen (earlyPlayback)
  const early = earlyPlayback(id, start, { want, partyId, opts });
  // Blanda (opts.shuffle = blandnyckeln från /api/items/:id/shuffle): servern ger nästa avsnitt i den blandade ordningen
  const itemUrl = (v) => '/items/' + id + (v || opts.shuffle ? '?' + new URLSearchParams([...(v ? [['version', v]] : []), ...(opts.shuffle ? [['shuffle', opts.shuffle]] : [])]) : '');
  try {
    it = await api(itemUrl(want), { bg: true });
    if (it.versions && !it.versions.some(v => String(v.id) === String(want))) {
      // Versionen som servern väljer står i svaret från /playback (eller frågas efter när det inte skickats)
      const p = (early && await early.pb.catch(() => null)) || await api(`/items/${id}/playback?${capsQuery({ q: quality === 'auto' ? '' : quality })}&info=1`, { bg: true });
      if (p.version && p.version !== it.version) it = await api(itemUrl(p.version), { bg: true });
    }
  }
  catch (e) { dropEarly(early, id); if (seq === playSeq) toastErr(e); return; }
  if (seq !== playSeq) return dropEarly(early, id); // ett nyare play() eller en navigering har tagit över
  // Windows-appen och Pi-skärmen: den inbyggda spelaren (mpv) spelar originalfilen när servern kan skicka den orörd
  // (player/native.js). Inte i Titta tillsammans; annars spelar webbspelaren som vanligt.
  if (!partyId && !opts.noNative && nativeHost()) {
    const defA = it.audio.find(a => it.defaultAudio != null && a.index === it.defaultAudio) || it.audio.find(a => a.default) || it.audio[0];
    const ok = await playNative(it, { start, audio: defA ? defA.index : '', version: it.version, q: quality, sub: it.defaultSub || '',
      cinema: it.kind === 'movie' && !(start > 0) && !opts.noCinema, still: AUTO, onActivity: noteActivity,
      // auto: nästa avsnitt startade av sig självt i mpv – räknas för "Tittar du fortfarande?" som goNext
      onNext: (nextId, auto) => { if (auto) AUTO.count++; return play(nextId, 0, it.shuffle ? { shuffle: it.shuffle } : {}); } });
    if (seq !== playSeq) { if (ok) stopNative(); return; }
    if (ok) { if (P) closePlayer(false); if (M.audio && !M.audio.paused) M.audio.pause(); return; }
  }
  // Behåll anslutningen till rummet vid byte av avsnitt – tas över först nu när hämtningen lyckats
  const keepParty = P && P.party && P.party === partyId ? P.es : null;
  if (keepParty) P.es = null;
  if (M.audio && !M.audio.paused) M.audio.pause();
  const sleepKeep = sleepCarry(); // sovtimern följer med till nästa avsnitt (closeOverlays stänger av den)
  closeOverlays();
  const el = $('#player');
  const q = (s) => $(s, el);
  // Förvalda spår: servern väljer efter kontots uppspelningsval (språk, undertextläge, SDH – aldrig kommentarsspår)
  const audios = it.audio, defAudio = audios.find(a => it.defaultAudio != null && a.index === it.defaultAudio) || audios.find(a => a.default) || audios[0];
  const textSubs = it.subtitles.filter(s => !s.bitmap);
  const defSub = it.defaultSub ? it.subtitles.find(s => s.id === it.defaultSub) : null;
  const sub2Pref = store.get('sub2lang', ''), defSub2 = sub2Pref && textSubs.find(s => s.lang === sub2Pref && s.id !== defSub?.id);
  const cur = P = { it, el, q: quality, audio: defAudio ? String(defAudio.index) : '', sub: defSub ? defSub.id : '', sub2: defSub2 ? defSub2.id : '', offset: 0, hls: null, lastSent: 0, nextTimer: null, pb: null, early,
    party: partyId, es: keepParty, applying: false, shuffle: it.shuffle || null, tok: null, lmd: null, skipDone: new Set(), skipTimer: null, forceTc: noRemux.has(it.id),
    // Bio-läge: trailers före filmen – bara filmer som startas från början (inte avsnitt, Fortsätt titta eller Titta tillsammans)
    cinema: it.kind === 'movie' && !(start > 0) && !partyId && !opts.noCinema, pre: null,
    // Lyssnare och timers på det som finns kvar efter spelaren (#player, document, window) tas bort av closePlayer
    // med ac.abort() – förut låg varje stängd spelare kvar i minnet (videon, hls.js och P) via dem
    ac: new AbortController() };
  const signal = cur.ac.signal;
  const title = it.kind === 'episode' ? `${esc(it.showTitle)} · ${sxe(it)} · ${esc(it.title)}` : esc(it.title);
  const chaps = it.chapters || [];
  const line2 = it.kind === 'episode' ? `${sxe(it)} — ${esc(it.title)}` : (it.year || '');
  el.innerHTML = `<video id="vid" autoplay playsinline x-webkit-airplay="allow"></video><div class="phold" id="phold" aria-hidden="true" hidden></div>
    <div class="pbar"><button class="ghost small" id="pclose">${t('← Tillbaka')}</button><span class="title">${title}</span><span class="muted small" id="pmode"></span><span class="stleft" id="pstleft" hidden></span>
      <button class="ghost small castbtn" id="pcast" ${castReady ? '' : 'hidden'} title="${t('Casta till Chromecast')}">${t('Casta')}</button>
      ${canAirPlay() ? '<button class="ghost small" id="pair" title="AirPlay">AirPlay</button>' : ''}
      ${remoteButton('pdevs', 'ghost small')}
      <button class="ghost small" id="pmoment" title="${t('Spara ett ögonblick (klipp) att dela med hushållet')}" aria-haspopup="dialog">${glyph('scissors')} <span class="pmlabel">${t('Ögonblick')}</span></button>
      <button class="ghost small" id="pparty" title="${t('Titta tillsammans med någon annanstans')}">${glyph('users')} <span class="pmlabel">${partyId ? t('Rummet') : t('Titta tillsammans')}</span></button></div>
    <div class="partybox" id="partybox" hidden><div class="row" style="justify-content:space-between"><b>${t('Titta tillsammans')}</b><button class="ghost small" id="pbclose" aria-label="${t('Stäng Titta tillsammans')}" title="${t('Stäng')}">✕</button></div>
      <div class="muted small" id="pmembers"></div><div class="row" style="margin:6px 0"><input id="plink" readonly><button class="ghost small" id="pcopy">${t('Kopiera')}</button></div>
      <div class="pchat" id="pchat"></div><input id="pmsg" placeholder="${t('Skriv ett meddelande…')}" maxlength="300"></div>
    <div class="pnotes"><div class="stwarn" id="pstwarn" role="status" hidden></div><div class="sleepcd" id="psleepcd" aria-hidden="true" hidden></div></div><div class="skipcd" id="pskipcd" role="status" hidden><span id="pskipt"></span><button class="ghost small" id="pskipx">${t('Avbryt')}</button></div><button class="skip" id="pskip" hidden></button><div class="pgs" id="pgs"></div><div class="subtxt" id="subtxt" aria-live="off"></div><div class="sr-only" id="pstate" role="status"></div><div class="sub2" id="sub2"></div><div class="chapters" id="chlist" hidden></div>
    <div class="setp" id="setp" hidden>
      <label>${t('Kvalitet')}<select id="pq"><option value="auto">Auto</option><option value="orig">Original</option>${qualitySteps(it.width, it.height, locale).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
      ${audios.length > 1 ? `<label>${t('Ljud')}<select id="pa">${audios.map(a => `<option value="${a.index}">${esc(audioLabel(a))}</option>`).join('')}</select></label>` : ''}
      <label>${t('Undertexter')}<select id="ps"><option value="">${t('Inga undertexter')}</option>${it.subtitles.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select></label>
      <button type="button" class="ghost small" id="pssearch" aria-haspopup="dialog">${t('Sök undertext…')}</button>
      ${textSubs.length > 1 ? `<label>${t('Andra undertext')}<select id="ps2"><option value="">${t('Ingen')}</option>${textSubs.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select></label>` : ''}
      ${textSubs.length ? `<label class="chk"><input type="checkbox" id="plearn"> ${t('Språkinlärning')} <span class="muted">${t('klickbara ord, översättning och paus efter repliken')}</span></label>` : ''}
      <span id="poff" class="row" hidden>${t('Undertextens tid')} <button class="ghost small" data-off="-0.5" title="${t('Tidigare')}" aria-label="${t('Undertexten 0,5 s tidigare')}">−</button><button class="ghost small" data-off="-0.1" title="${t('0,1 s tidigare')}" aria-label="${t('Undertexten 0,1 s tidigare')}">−0,1</button><span class="small" id="poffv">0,0 s</span><button class="ghost small" data-off="0.1" title="${t('0,1 s senare')}" aria-label="${t('Undertexten 0,1 s senare')}">+0,1</button><button class="ghost small" data-off="0.5" title="${t('Senare')}" aria-label="${t('Undertexten 0,5 s senare')}">+</button></span>
      <div id="psync" class="psync" hidden></div>
      <label>${t('Hastighet')}<select id="prate">${RATES.map(r => `<option value="${r}">${r === 1 ? 'Normal' : String(r).replace('.', ',') + '×'}</option>`).join('')}</select></label>
      <div class="setgrp"><b>${t('Ljud')}</b>
        <label class="chk"><input type="checkbox" id="pnight"> ${t('Nattläge')} <span class="muted">${t('jämnare ljud, svaga ljud lyfts')}</span></label>
        <label class="chk"><input type="checkbox" id="pdialog"> ${t('Tydligare dialog')} <span class="muted">${t('rösterna förstärks')}</span></label></div>
      <details class="setgrp"><summary>${t('Undertextens utseende')}</summary>${subStyleFields('pst')}</details>
      <button class="ghost small" id="pstatsbtn" aria-pressed="false" aria-controls="pstats">${t('Statistik')}</button></div>
    <dl class="pstats" id="pstats" role="region" aria-label="${t('Statistik för uppspelningen')}" aria-live="off" hidden></dl>
    <div class="ctl" id="ctl">
      <div class="learnbar" id="plearnbar" role="toolbar" aria-label="${t('Språkinlärning')}" hidden></div>
      <div class="scrub" id="scrub" role="slider" tabindex="0" aria-label="${t('Tidslinje')}" aria-valuemin="0" aria-valuemax="0" aria-valuenow="0" aria-valuetext="0:00"><div class="preview" id="prev" hidden><div class="pimg" id="pimg"></div><span id="ptime"></span></div>
        <div class="track" id="track"><b id="tbuf"></b><i id="tfill"></i>${chaps.slice(1).map(c => it.duration ? `<span class="chap" style="left:${c.start / it.duration * 100}%"></span>` : '').join('')}</div></div>
      <div class="crow">
        <div class="cinfo"><b>${esc(it.kind === 'episode' ? it.showTitle || it.title : it.title)}</b><span>${line2}</span><span id="ctime">0:00</span></div>
        <div class="cmid">
          <button id="cprev" title="${chaps.length ? t('Föregående kapitel') : t('Till början')}" aria-label="${chaps.length ? t('Föregående kapitel') : t('Till början')}">${ICON.prev}</button>
          <button id="cback" title="${t('10 s bakåt (←)')}" aria-label="${t('10 s bakåt (←)')}">${ICON.back10}</button>
          <button id="cplay" class="big" title="${t('Spela/pausa (mellanslag)')}" aria-label="${t('Spela/pausa (mellanslag)')}">${ICON.play}</button>
          <button id="cfwd" title="${t('30 s framåt (→)')}" aria-label="${t('30 s framåt (→)')}">${ICON.fwd30}</button>
          <button id="${it.nextId ? 'pnext' : 'cnextch'}" title="${it.nextId ? t('Nästa avsnitt') : t('Nästa kapitel')}" aria-label="${it.nextId ? t('Nästa avsnitt') : t('Nästa kapitel')}" ${it.nextId || chaps.length > 1 ? '' : 'disabled'}>${ICON.next}</button>
          <button id="cstop" title="${t('Stoppa')}" aria-label="${t('Stoppa')}">${ICON.stop}</button>
        </div>
        <div class="cright">
          ${chaps.length ? `<button id="pchap" title="${t('Kapitel')}" aria-label="${t('Kapitel')}">${ICON.list}</button>` : ''}
          <button id="psleep" title="${t('Sovtimer')}" aria-label="${t('Sovtimer')}" aria-haspopup="dialog">${ICON.moon}</button>
          <button id="cset" title="${t('Kvalitet, ljud och undertexter')}" aria-label="${t('Kvalitet, ljud och undertexter')}">${ICON.gear}</button>
          <span class="vol"><button id="cmute" title="${t('Ljud av/på (m)')}" aria-label="${t('Ljud av/på (m)')}">${ICON.vol}</button><input type="range" id="cvol" min="0" max="1" step="0.05" aria-label="${t('Volym')}"></span>
          <button id="cmini" title="${t('Litet fönster (fortsätt bläddra)')}" aria-label="${t('Litet fönster (fortsätt bläddra)')}">${ICON.mini}</button>
          <button id="cfull" title="${t('Helskärm (f)')}" aria-label="${t('Helskärm (f)')}">${ICON.full}</button>
        </div>
      </div>
    </div>`;
  el.setAttribute('aria-label', t('Videospelare: {title}', { title: it.kind === 'episode' ? `${it.showTitle} ${sxe(it)} ${it.title}` : it.title }));
  overlayOpen(el);
  const v = q('#vid');
  applySubStyle(el);
  bindControls(cur, v);
  attachSleep(cur, v, sleepKeep, sleepStopsCountdown);
  showScreenLeft(el, screenSt); // skärmtiden kvar (bara profiler med skärmtid); uppdateras med varje framstegsrapport
  initFilter(cur, v); // familjefiltret: tysta svordomar, hoppa över scener, markera scener under kugghjulet
  // "Det här har hänt": servern avgör om sammanfattningen erbjuds (första avsnittet i en ny säsong efter ett uppehåll)
  if (it.kind === 'episode' && !(start > 0) && !partyId) need('player/recap.js').then(m => { if (P === cur) m.offerRecap(cur, v); }).catch(() => {});
  const sb = q('#pstatsbtn');
  sb.onclick = () => sb.setAttribute('aria-pressed', String(toggleStats(cur, v, q('#pstats'))));
  // Ett steg som valts för en tidigare titel och ligger över den här källan ger samma bild som Original
  q('#pq').value = cur.q; if (q('#pq').selectedIndex < 0) q('#pq').value = 'orig';
  if (q('#pa')) q('#pa').value = cur.audio; q('#ps').value = cur.sub; if (q('#ps2')) q('#ps2').value = cur.sub2;
  q('#prate').value = String(rate);
  q('#prate').onchange = (e) => { rate = +e.target.value; v.defaultPlaybackRate = v.playbackRate = rate; };
  v.addEventListener('loadedmetadata', () => { v.defaultPlaybackRate = v.playbackRate = rate; });
  // Nattläge/tydligare dialog: i webbläsaren med WebAudio, annars (Safari) av servern – då startas strömmen om
  const fx = audioFx();
  q('#pnight').checked = fx.night; q('#pdialog').checked = fx.dialog;
  const fxChange = () => {
    setAudioFx({ night: q('#pnight').checked, dialog: q('#pdialog').checked });
    if (webAudioFx) applyAudioFx(v); else reload();
  };
  q('#pnight').onchange = fxChange; q('#pdialog').onchange = fxChange;
  bindSubStyleFields(q('#setp'), () => { applySubStyle(el); restyleSubs(); });
  window.addEventListener('resize', () => { if (P === cur) measureCtl(el); }, { signal });
  q('#pclose').onclick = () => setMini(true); // fortsätt spela i litet fönster; ⏹ stoppar
  q('#pq').onchange = (e) => {
    cur.q = quality = e.target.value;
    // Uttryckligt val av Original: remux igen i stället för omkodningen från ett tidigare byte (spolning eller
    // remuxFallback). Servern vet om filen inte kan börja mitt i (pb.gop = 'tc') och omkodar då själv vid start mitt i.
    if (cur.q === 'orig') { cur.forceTc = false; noRemux.delete(it.id); }
    reload();
  };
  if (q('#pa')) q('#pa').onchange = (e) => { cur.audio = e.target.value; reload(); };
  q('#ps').onchange = (e) => {
    const prev = it.subtitles.find(x => x.id === cur.sub), s = it.subtitles.find(x => x.id === e.target.value);
    cur.sub = e.target.value; cur.offset = 0;
    // Bildundertexter som inte är PGS bränns in av servern => ny ström. Text och PGS byts direkt.
    if (subBurns(s) || subBurns(prev)) reload(); else setSubs();
  };
  // Sök undertext på OpenSubtitles utan att lämna uppspelningen (subsearch.js, samma sökning som på titelsidan);
  // den hämtade slås på direkt (player/subfetch.js) och synkas av servern om profilen valt "Synka automatiskt"
  q('#pssearch').onclick = () => need('subsearch.js').then(m => m.subSearch(cur.pb?.version ?? it.id, { title: it.kind === 'episode' ? it.showTitle || '' : it.title,
    onGot: (res) => need('player/subfetch.js').then(f => f.gotManual(cur, res)) })).catch(toastErr);
  if (q('#ps2')) q('#ps2').onchange = (e) => { cur.sub2 = e.target.value; store.set('sub2lang', it.subtitles.find(x => x.id === cur.sub2)?.lang || ''); setSubs(); };
  // Språkinlärningen (player/learn.js) laddas först när den slås på; valet gäller även nästa film i webbläsaren
  const learn = (on) => need('player/learn.js').then(m => { if (P !== cur) return; if (on) m.startLearn(cur); else m.stopLearn(cur); }).catch(toastErr);
  if (q('#plearn')) {
    q('#plearn').checked = !!store.get('learn', false);
    q('#plearn').onchange = (e) => { store.set('learn', e.target.checked); learn(e.target.checked); };
    if (q('#plearn').checked) learn(true);
  }
  if (q('#pchap')) q('#pchap').onclick = (e) => {
    e.stopPropagation();
    const l = q('#chlist');
    q('#setp').hidden = true;
    if (!l.hidden) { l.hidden = true; return; }
    const c0 = it.chapters.filter(c => c.start <= v.currentTime).pop();
    // Förhandsbild per kapitel ur spolningsbilderna (närmast kapitlets start); utan dem bara text
    const tw = innerWidth < 500 ? 96 : 128;
    l.classList.toggle('thumbs', !!cur.tp);
    l.innerHTML = it.chapters.map((c, i) => `<button data-ch="${i}" class="${c === c0 ? 'on' : ''}">${cur.tp ? `<span class="chimg" style="${thumbStyle(cur.tp, it.id, c.start, tw)}"></span>` : ''}<span class="chtitle">${esc(c.title)}</span><span class="muted">${fmtTime(c.start)}</span></button>`).join('');
    l.hidden = false;
    $('button.on', l)?.scrollIntoView({ block: 'nearest' });
    ($('button.on', l) || $('button', l))?.focus({ preventScroll: true });
    $$('[data-ch]', l).forEach(b => b.onclick = () => { v.currentTime = it.chapters[+b.dataset.ch].start + 0.05; l.hidden = true; });
  };
  $$('[data-off]', el).forEach(b => b.onclick = () => { cur.offset = Math.round((cur.offset + +b.dataset.off) * 10) / 10; setSubs(); });
  if (q('#pcast')) q('#pcast').onclick = () => castItem(it, v.currentTime);
  if (q('#pair')) q('#pair').onclick = () => v.webkitShowPlaybackTargetPicker();
  // Skicka till en annan inloggad webbläsare (samma position och spår); den egna spelaren stängs
  q('#pdevs').onclick = (e) => { e.stopPropagation(); openRemotePicker(e.currentTarget, { item: it.id, title: it.title, position: v.currentTime, audio: cur.audio, sub: cur.sub, fromPlayer: true }); };
  if (q('#pnext')) { q('#pnext').onclick = () => { sendProgress(true); goNext(it.nextId); }; warmOnPoint(q('#pnext'), cur); }
  // Ögonblick: klipp att spara och dela (player/moments.js laddas först när knappen används)
  q('#pmoment').onclick = () => need('player/moments.js').then(m => { if (P === cur) m.openMoment(cur, v); }).catch(toastErr);
  q('#pparty').onclick = async () => {
    if (!cur.party) {
      try { const r = await api('/party', { method: 'POST', body: { itemId: it.id }, bg: true }); if (P !== cur) return; cur.party = r.id; pushState(); joinParty(); toast(t('Rum skapat. Dela länken')); }
      catch (e) { return toastErr(e); }
    }
    q('#partybox').hidden = !q('#partybox').hidden;
  };
  q('#pbclose').onclick = () => { q('#partybox').hidden = true; };
  if (opts.startParty && !cur.party) q('#pparty').click(); // "Titta tillsammans…" från kortets meny
  q('#pcopy').onclick = () => { navigator.clipboard?.writeText(q('#plink').value).then(() => toast(t('Länken kopierad'))); };
  q('#pmsg').onkeydown = (e) => { if (e.key === 'Enter' && e.target.value.trim() && cur.party) { api(`/party/${cur.party}/chat`, { method: 'POST', body: { text: e.target.value }, bg: true }).catch(() => {}); e.target.value = ''; } };
  // Lokala händelser skickas till rummet (men inte de som kommer från rummet självt)
  const pushState = () => { if (P === cur && cur.party && !cur.applying) api(`/party/${cur.party}/state`, { method: 'POST', body: { playing: !v.paused, position: v.currentTime }, bg: true }).catch(() => {}); };
  ['play', 'pause', 'seeked'].forEach(ev => v.addEventListener(ev, pushState));
  if (cur.party) joinParty();
  v.addEventListener('timeupdate', () => {
    if (P !== cur) return; if (Date.now() - cur.lastSent > 10000) sendProgress(); markers();
  });
  // Spolningslist med förhandsbilder (bredd cachas, ritas högst en gång per bildruta)
  api(`/items/${it.id}/trickplay`, { bg: true }).then(tp => { if (P === cur) cur.tp = tp; }).catch(() => {});
  const track = q('#track'), prev = q('#prev'), ptime = q('#ptime'), img = q('#pimg');
  let rect = null, raf = 0, mx = 0;
  const tAt = (x, r) => Math.max(0, Math.min(1, (x - r.left) / r.width)) * (cur.it.duration || v.duration || 0);
  const drawPrev = () => {
    raf = 0;
    if (P !== cur || !rect) return;
    const t = tAt(mx, rect);
    const ch = (cur.it.chapters || []).filter(c => c.start <= t).pop();
    ptime.textContent = fmtTime(t) + (ch ? ' · ' + ch.title : '');
    const tp = cur.tp;
    if (tp) {
      const i = Math.min(tp.count - 1, Math.floor(t / tp.interval)), per = tp.cols * tp.rows, sheet = Math.floor(i / per) + tp.first, k = i % per;
      Object.assign(img.style, { width: tp.w + 'px', height: tp.h + 'px', backgroundImage: `url(/api/items/${cur.it.id}/trickplay/${sheet})`,
        backgroundPosition: `-${(k % tp.cols) * tp.w}px -${Math.floor(k / tp.cols) * tp.h}px`, display: 'block' });
    } else img.style.display = 'none';
    prev.hidden = false;
    const pw = prev.offsetWidth;
    prev.style.left = Math.max(0, Math.min(rect.width - pw, mx - rect.left - pw / 2)) + 'px';
  };
  track.onmouseenter = () => { rect = track.getBoundingClientRect(); };
  track.onmousemove = (e) => {
    if (P !== cur) return;
    if (!rect) rect = track.getBoundingClientRect();
    mx = e.clientX;
    if (!raf) raf = requestAnimationFrame(drawPrev);
  };
  track.onmouseleave = () => { prev.hidden = true; rect = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } };
  track.onclick = (e) => { v.currentTime = tAt(e.clientX, track.getBoundingClientRect()); };
  v.addEventListener('pause', () => P === cur && sendProgress());
  // Rapport även när filmen startar igen efter en paus: servern ser att positionen stått still och räknar inte pausen
  // som skärmtid (screentime.js heartbeat)
  v.addEventListener('play', () => { if (P === cur && v.currentTime >= 1) sendProgress(); });
  v.addEventListener('ended', () => P === cur && onEnded());
  // Spelar filmen (eller ska den spela)? Behövs när strömmen laddas om efter ett fel – en pausad film ska stå kvar pausad.
  // Webbläsaren pausar själv vid ett fel; den pausen räknas inte.
  v.addEventListener('play', () => { cur.wantPlay = true; });
  v.addEventListener('pause', () => { if (!v.error) cur.wantPlay = false; });
  v.addEventListener('error', () => {
    // Avkodningsfel i en HLS-ström: bufferten töms och uppspelningen fortsätter där den var (se load); hjälper inte
    // det på en remux omkodas bilden i stället
    if (P === cur && cur.hls && v.error?.code === 3 && (cur.recover?.() || remuxFallback(cur))) return;
    if (P === cur && cur.pb?.mode === 'direct' && !cur.forceHls) { toast(t('Webbläsaren kunde inte spela filen direkt, byter läge')); cur.forceHls = true; reload(true); }
    else if (P === cur && h264Fallback(cur)) return;
    else if (P === cur && v.error) toast(t('Kunde inte spela upp ({v}). Prova en lägre kvalitet under kugghjulet', { v: ['', t('avbrutet'), t('nätverksfel'), t('avkodningsfel'), t('formatet stöds inte')][v.error.code] || 'fel' }));
  });
  // Kontrollerna syns när filmen är pausad eller musen rör sig, och döljs (med muspekaren) efter 3 s.
  // Går de inte att dölja just då (inställningspanelen öppen, pekaren över knapparna) provas det igen varje sekund –
  // förut gavs det upp, och kontrollerna låg kvar tills man pausade och startade igen. Efter ett tryck på pekskärm
  // räknas inte :hover (den "fastnar" på knappen man tryckte på).
  let idle, touch = false;
  const tryIdle = () => {
    if (P !== cur || cur.mini || v.paused) return;
    if (q('#setp').hidden && q('#chlist').hidden && (touch || !el.matches(':has(.ctl:hover)'))) el.classList.add('idle');
    else idle = setTimeout(tryIdle, 1000);
  };
  const wake = () => { el.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(tryIdle, 3000); };
  el.addEventListener('pointerdown', (e) => { touch = e.pointerType === 'touch'; }, { signal });
  el.addEventListener('mousemove', (e) => { if (!e.sourceCapabilities?.firesTouchEvents) touch = false; wake(); }, { signal });
  el.addEventListener('touchstart', wake, { passive: true, signal }); wake();
  signal.addEventListener('abort', () => clearTimeout(idle));
  // Tangenter visar kontrollerna. keyHidden = de var dolda när tangenten trycktes (controls.js: pilarna spolar då i
  // stället för att flytta fokus); ↑/↓ med dolda kontroller ändrar bara volymen och lämnar dem dolda.
  cur.keyWake = (e) => {
    if (P !== cur || cur.mini) return;
    cur.keyHidden = el.classList.contains('idle');
    if (!(cur.keyHidden && (e.key === 'ArrowUp' || e.key === 'ArrowDown'))) wake();
  };
  document.addEventListener('keydown', cur.keyWake, { capture: true, signal });
  v.addEventListener('pause', wake); v.addEventListener('play', wake);
  videoSession(v, noteActivity);
  document.addEventListener('keydown', keys);
  await load(start);
}

// Knappen för sammanfattning/intro/eftertexter. Med automatisk överhoppning (kontots val) visas först
// "Hoppar över intro… Avbryt" i SKIP_DELAY sekunder; varje del hoppas över högst en gång per uppspelning.
const SKIP_TEXT = { recap: [t('Hoppa över sammanfattning'), t('Hoppar över sammanfattningen…')], intro: [t('Hoppa över intro'), t('Hoppar över intro…')],
  credits: [t('Nästa avsnitt'), t('Nästa avsnitt startar…')] };
function stopSkipCountdown(cur) {
  if (!cur) return;
  clearInterval(cur.skipTimer); cur.skipTimer = null;
  const box = $('#pskipcd', cur.el); if (box) box.hidden = true;
}
function doSkip(cur, plan, auto = false) {
  stopSkipCountdown(cur);
  cur.skipDone.add(plan.kind);
  const v = $('#vid', cur.el), b = $('#pskip', cur.el);
  if (b) b.hidden = true;
  if (plan.to === 'next') { if (P === cur && cur.it.nextId) { sendProgress(true); goNext(cur.it.nextId, { auto }); } }
  else if (v) v.currentTime = plan.to;
}
function markers() {
  if (!P) return;
  const cur = P, v = $('#vid', cur.el), b = $('#pskip', cur.el), pb = cur.pb; if (!v || !b || !pb) return;
  const plan = skipPlan(pb, v.currentTime, { hasNext: !!cur.it.nextId, done: cur.skipDone });
  if (!plan) { b.hidden = true; b.dataset.k = ''; stopSkipCountdown(cur); return; }
  if (plan.to === 'next') warmNext(cur); // eftertexterna går: nästa avsnitt förvärms (och hålls varmt) redan nu
  if (b.dataset.k !== plan.kind) {
    stopSkipCountdown(cur);
    b.dataset.k = plan.kind; b.textContent = SKIP_TEXT[plan.kind][0];
    // Eftertexterna: knappen säger också vilket avsnitt som kommer (nextEpisode finns redan i svaret, inget nytt anrop)
    const ne = plan.to === 'next' && cur.it.nextEpisode, what = ne && [epNum(ne), ne.title].filter(Boolean).join(' ');
    if (what) { const s = document.createElement('span'); s.className = 'nxs'; s.textContent = what; b.append(s); b.setAttribute('aria-label', `${t('Nästa avsnitt')}: ${what}`); }
    else b.removeAttribute('aria-label');
    b.onclick = () => doSkip(cur, plan);
    // i ett rum styr ingen automatik de andras bild; sovtimern "när avsnittet tar slut" startar inte nästa avsnitt
    // "Tittar du fortfarande?": eftertexterna får spela klart, och frågan kommer i slutet (onEnded)
    if (plan.auto && !cur.party && !(plan.to === 'next' && (sleepStopsNext() || stillWatchingDue(pb, AUTO)))) startSkipCountdown(cur, plan, v);
  }
  b.hidden = false;
}
/** Förvärm nästa avsnitt (warmPlay) – inte när sovtimern stoppar efter det här avsnittet. warmPlay frågar högst var
 *  15:e sekund, och servern behåller då samma förvärmda ström (stream.js warm), så det går att anropa ofta. */
function warmNext(cur) {
  if (P === cur && cur.it.nextId && !sleepStopsNext()) warmPlay(cur.it.nextId, 0);
}
/** Pekaren eller fokus på en knapp som startar nästa avsnitt: förvärm det */
function warmOnPoint(btn, cur) {
  btn.addEventListener('pointerenter', () => warmNext(cur)); btn.addEventListener('focus', () => warmNext(cur));
}
function startSkipCountdown(cur, plan, v) {
  const box = $('#pskipcd', cur.el), t = $('#pskipt', cur.el); if (!box || !t) return;
  let n = SKIP_DELAY;
  const show = () => { t.textContent = `${SKIP_TEXT[plan.kind][1]} ${n}`; };
  show(); box.hidden = false;
  $('#pskipx', cur.el).onclick = () => { cur.skipDone.add(plan.kind); stopSkipCountdown(cur); };
  cur.skipTimer = setInterval(() => {
    if (P !== cur) return stopSkipCountdown(cur);
    if (v.paused || cur.mini) return; // pausad eller litet fönster: nedräkningen väntar
    if (--n <= 0) doSkip(cur, plan, true); else show();
  }, 1000);
}

/** Det spelaren skickar till /playback utöver spårvalen. Förvärmningen (warmPlay) skickar samma – annars passar
 *  den förvärmda strömmen inte uppspelningen som följer. */
function playbackBase({ q, version, forceHls, forceTc, h264, cinema, start }, v = document.createElement('video')) {
  const extra = { q: q === 'auto' ? '' : q };
  if (version) extra.version = version; // spårlistan hör till just den versionen
  if (forceTc) extra.force = 'transcode'; // remuxen gick inte att avkoda här (remuxFallback)
  else if (forceHls) extra.force = 'hls';
  if (h264) extra.tc = ''; // HEVC/AV1 fungerade inte – omkodning till H.264
  if (cinema) extra.cinema = '1';
  Object.assign(extra, serverFxParams()); // Safari: servern filtrerar ljudet (nattläge/tydligare dialog)
  extra.ffc = '1'; // familjefiltret: spelaren tystar själv (player/familyfilter.js) – direktuppspelningen behålls
  if (canAirPlay()) extra.cast = '1'; // AirPlay-mottagaren hämtar strömmen själv och behöver token i URL:en
  if (nativeHls(v)) extra.nhls = '1'; // Safaris egen HLS-spelare (iPhone) – se servern
  // hls.js med Media Source och en avkodare som inte kan börja mitt i en öppen GOP (Chromes mjukvaruavkodare):
  // servern omkodar då direkt filer med öppen GOP (server/opengop.js) – i stället för remux, fel och omkodning
  // (remuxFallback). Chrome med grafikkortsavkodning skickar det inte och får remux (needsMse i hlsconfig.js).
  else if ((window.MediaSource || window.ManagedMediaSource) && mseNeeded()) extra.mse = '1';
  // Servern förbereder rätt segment direkt. Safaris egen HLS (iPhone) får startpositionen i spellistan
  // (EXT-X-START), så att den börjar där i stället för att hämta segment 0 först och sedan spola
  if (start > 0) extra.start = String(Math.floor(start));
  return extra;
}

/** pid i strömmens adress (just den här uppspelningen), eller '' */
function pidOf(pb) { try { return new URL(pb?.url || '', location.origin).searchParams.get('pid') || ''; } catch { return ''; } }
/**
 * /playback innan titelns uppgifter har kommit (play()): allt som skickas är känt redan nu utom spårvalen – utan dem
 * väljer servern samma förvalda ljudspår som titelns uppgifter anger (kontots språk). load() tar svaret bara om
 * ljudet blev det spelaren väljer och ingen bildundertext ska brännas in (earlyFits); annars frågar den igen, och
 * servern stoppar den första strömmen (prev). Inte i Windows-appen eller på Pi-skärmen (den inbyggda spelaren frågar själv) och inte
 * utanför hemmet utan en uppmätt uppkoppling (load() mäter först).
 */
function earlyPlayback(id, start, { want, partyId, opts }) {
  if (!partyId && !opts.noNative && nativeHost()) return null;
  const extra = playbackBase({ q: quality, version: want, forceTc: noRemux.has(+id), cinema: !(start > 0) && !partyId && !opts.noCinema, start });
  if (status.remote) { const bw = lastBandwidth(); if (!bw) return null; extra.bw = String(bw); if (saveData()) extra.save = '1'; }
  const pb = api(`/items/${id}/playback?${capsQuery(extra)}`, { bg: true });
  pb.catch(() => {}); // felet visas av load(), som frågar igen
  return { start, extra, pb };
}
/** Stämmer svaret på den tidiga frågan med det load() skulle fråga efter? Bio-läget gäller bara filmer: för ett
 *  avsnitt ignorerar servern cinema=1, så det får skilja. Versionen får skilja när servern valde den som spelas. */
function earlyFits(early, extra, pb) {
  if (extra.sub) return false; // bildundertext som bränns in – den kände spelaren inte till
  const skip = new Set(['audio', 'sub', 'version', 'cinema']);
  const keys = new Set([...Object.keys(early.extra), ...Object.keys(extra)].filter(k => !skip.has(k)));
  for (const k of keys) if (String(early.extra[k] ?? '') !== String(extra[k] ?? '')) return false;
  if ((early.extra.cinema === '1') !== (extra.cinema === '1') && pb.preroll?.length) return false;
  if (extra.version && String(early.extra.version ?? '') !== String(extra.version) && String(pb.version ?? '') !== String(extra.version)) return false;
  return String(pb.audioSelected ?? '') === String(extra.audio ?? '');
}
/** Strömmen som servern startade för pb behövs inte. replaced: uppspelningen fortsätter med en annan ström (servern
 *  räknar det då inte som ett stopp) */
function stopStream(id, pb, replaced = false) {
  const pid = pidOf(pb);
  if (pid) fetch(`/api/stream/${id}/stop?pid=${pid}${replaced ? '&replaced=1' : ''}`, { method: 'POST' }).catch(() => {});
}
/** Den tidiga frågan blev inte använd (avbrutet, fel, eller en nyare ström i samma uppspelning) */
function dropEarly(early, id, replaced = false) { early?.pb.then((pb) => stopStream(id, pb, replaced), () => {}); }

// Förvärmning: pekaren eller fokus på en Spela-knapp – servern startar strömmen redan nu (/playback?warm=1), så att
// första segmentet är klart vid klicket. Samma titel och position förvärms högst var 15:e sekund.
const warmedAt = new Map();
// opts.movie: titeln är en film (bio-läget gäller bara filmer från början – samma som play())
export function warmPlay(id, start = 0, opts = {}) {
  id = +id; start = +start || 0;
  if (!id || P?.it?.id === id) return;
  const key = `${id}:${Math.floor(start)}`;
  if (Date.now() - (warmedAt.get(key) || 0) < 15000) return;
  if (warmedAt.size > 100) warmedAt.clear();
  warmedAt.set(key, Date.now());
  const extra = playbackBase({ q: quality, version: opts.version || store.get('version.' + id, ''), forceTc: noRemux.has(id), cinema: !!opts.movie && !(start > 0), start });
  // Utanför hemmet väljs kvaliteten efter uppmätt uppkoppling – utan mätning går det inte att förutse valet
  if (status.remote) { const bw = lastBandwidth(); if (!bw) return; extra.bw = String(bw); if (saveData()) extra.save = '1'; }
  extra.warm = '1';
  // Vanlig fetch (inte api()): ett bakgrundsanrop som får misslyckas tyst
  fetch(`/api/items/${id}/playback?${capsQuery(extra)}`, { credentials: 'same-origin' }).catch(() => {});
}

// play: false = byt ström men låt filmen stå pausad (den var pausad när inställningen ändrades)
async function load(start, { play = true } = {}) {
  const cur = P; if (!cur) return;
  const { it, el } = cur, v = $('#vid', el);
  if (!v || !v.isConnected) return;
  // Varje anrop får en egen token – ett senare load() (kvalitets-/ljudbyte) eller stängning gör detta inaktuellt
  const tok = cur.tok = Symbol();
  const live = () => P === cur && cur.tok === tok && v.isConnected;
  cur.unguard?.(); cur.unguard = null; cur.unseek?.(); cur.unseek = null;
  // Omstart av en ström som redan spelat (spolning, kvalitet, ljud …): tidslinjen står på målet medan videon kopplas om
  const hold = !!cur.pb && start > 0;
  if (hold) holdTime(cur, v, start); else dropHold(cur);
  // Den nya strömmen ersätter den förra i samma uppspelning (spolning, kvalitet, ljud …): servern stoppar den (prev)
  let prev = pidOf(cur.pb);
  const early = cur.early; cur.early = null;
  if (cur.hls) { cur.hls.destroy(); cur.hls = null; }
  cur.recover = null; cur.wantPlay = play;
  if (cur.lmd) { v.removeEventListener('loadedmetadata', cur.lmd); cur.lmd = null; }
  const sub = it.subtitles.find(s => s.id === cur.sub);
  const extra = { ...playbackBase({ q: cur.q, version: it.version, forceHls: cur.forceHls, forceTc: cur.forceTc, h264: cur.h264, cinema: cur.cinema, start }, v),
    audio: cur.audio, sub: subBurns(sub) ? sub.id : '' };
  let pb = null;
  // Servern kan behöva en stund för en film som inte analyserats än (nyckelbilder, så att den slipper omkodas)
  const ctEl = $('#ctime', el); if (ctEl && !hold) ctEl.textContent = t('Förbereder…');
  // Svaret på frågan som play() skickade innan titelns uppgifter kom (samma start, samma val)
  if (early && early.start === start) {
    if (status.remote && early.extra.bw) { extra.bw = early.extra.bw; if (early.extra.save) extra.save = '1'; }
    const e = await early.pb.catch(() => null);
    if (!live()) { dropEarly(early, it.id, P === cur); return; }
    if (e && earlyFits(early, extra, e)) pb = e; else if (e) prev = pidOf(e) || prev;
  } else if (early) dropEarly(early, it.id, true);
  // Utanför hemmet: uppmätt uppkoppling (väntar högst 1,5 s på en ny mätning) och "Spara data" i telefonen
  if (!pb && status.remote) {
    const bw = lastBandwidth() || await Promise.race([measureBandwidth(), new Promise(r => setTimeout(() => r(0), 1500))]);
    if (!live()) return;
    if (bw) extra.bw = String(bw);
    if (saveData()) extra.save = '1';
  }
  if (!pb) {
    if (prev) extra.prev = prev;
    try { pb = await api(`/items/${it.id}/playback?${capsQuery(extra)}`, { bg: true }); }
    catch (e) { if (live()) { dropHold(cur); if (e.code === 'screen_time') { closePlayer(false); timeUp(); } else toastErr(e); } return; }
    // Ett nyare load() (flera spolningar i rad) eller stängning har tagit över: strömmen som just startades behövs inte
    if (!live()) return stopStream(it.id, pb, P === cur);
  }
  if (!live()) return;
  if (cur.cinema) {
    // Bara första gången: kvalitets- och ljudbyten senare ska inte visa trailers igen
    cur.cinema = false;
    if (pb.preroll?.length) {
      if (ctEl) ctEl.textContent = '';
      await runPreroll(cur, pb.preroll, { live, onClose: () => closePlayer(false) });
      // Filmen hämtas på nytt (servern förstartar den inte medan trailers spelas)
      if (live()) load(start);
      return;
    }
  }
  cur.pb = pb;
  applyFilter(cur, v, pb);
  // Servern hämtar en undertext som förvalet vill visa (server/autosubs.js): visas och läggs till när den finns
  if (pb.subsFetching?.length) need('player/subfetch.js').then(m => { if (P === cur) m.follow(cur, pb.subsFetching); }).catch(() => {});
  const label = { direct: t('Direkt'), remux: 'Remux', transcode: t('Omkodning') }[pb.mode];
  const pm = $('#pmode', el);
  const vcl = pb.mode === 'transcode' && pb.vcodec && pb.vcodec !== 'h264' ? ' · ' + pb.vcodec.toUpperCase() : '';
  pm.textContent = `${label}${vcl}${pb.quality && pb.quality !== 'orig' ? ' · ' + pb.quality + 'p' : ''}${pb.tonemap ? ' · HDR→SDR' : ''}${pb.remote ? t(' · utanför hemmet') : ''}`;
  pm.title = pb.reasons.join(', ');
  v.autoplay = play; // pausad vid bytet: den nya strömmen ska inte starta av sig själv
  if (pb.mode === 'direct' || nativeHls(v)) {
    v.src = pb.url;
    // Safaris egen HLS i en omkodning: spolning utanför bufferten startar om strömmen vid målet, som med hls.js nedan
    if (pb.mode === 'transcode') cur.unseek = watchNativeSeeks(v, { url: pb.url, own: live, onRestart: (t) => load(t, { play: !!cur.wantPlay }) });
  } else {
    let Hls;
    try { Hls = await loadHls(); if (!Hls.isSupported()) throw new Error(); }
    catch { if (live()) toast(t('Kunde inte ladda HLS-spelaren')); return; }
    if (!live()) return;
    if (cur.hls) { cur.hls.destroy(); cur.hls = null; }
    // abrEwmaDefaultEstimate: startgissning för bandbredden när mastern har flera kvalitetssteg (annars börjar
    // hls.js på lägsta steget); spelaren mäter sedan själv och växlar upp eller ner. Buffertar, glapp, väntetider
    // och bandbreddsmätningen (från första byte – serverns omkodning är inte nätet): se hlsconfig.js
    // Utan mätning samma gissning som servern (UNKNOWN_KBPS): hls.js börjar då på steget som mastern listar först och
    // som /playback redan förstartat (abrStartQuery)
    const est = startEstimate(lastBandwidth());
    // Remux i TS: segment som avkodningen börjar i hämtas med ra=<sekunder in> – se hlsconfig.js (randomAccess).
    // clean: segmentnummer → [från, till] där nyckelbilderna är rensade (för spolning i bufferten, guardSeeks)
    const ra = pb.mode === 'remux' ? new Map() : null, clean = new Map();
    const hls = cur.hls = new Hls(hlsConfig({ start, est, Abr: abrClass(Hls), xhrSetup: (x, url) => {
      const at = ra?.get(segNo(url));
      if (at != null) x.open('GET', randomAccessUrl(url, at), true);
      x.withCredentials = true;
    } }));
    if (ra) hls.on(Hls.Events.FRAG_LOADING, (_, d) => {
      const n = d.frag?.type === 'main' ? segNo(d.frag.url) : null; if (n == null) return;
      const b = []; for (let i = 0; i < v.buffered.length; i++) b.push([v.buffered.start(i), v.buffered.end(i)]);
      // Innan videon har data (start, återhämtning) står currentTime på 0 – då gäller positionen hls.js laddar för
      const at = randomAccess(b, d.frag.start, v.readyState ? v.currentTime : d.targetBufferTime ?? hls.config.startPosition);
      if (at == null) { ra.delete(n); clean.delete(n); } else { ra.set(n, at); clean.set(n, cleanRange(d.frag.start, at)); }
    });
    // Öppen GOP (pb.gop från servern, server/opengop.js): spolning inom bufferten förbereds innan webbläsaren spolar
    if (ra && (pb.gop === 'ra' || pb.gop === 'tc')) cur.unguard = guardSeeks(cur, v, hls, Hls, { gop: pb.gop, idr: pb.gopIdr || 0, clean, live });
    hls.on(Hls.Events.LEVEL_SWITCHED, (_, d) => {
      const l = hls.levels?.[d.level];
      if (hls.levels?.length > 1 && l?.height && cur.hls === hls && live()) pm.textContent = t('{label}{vcl} · {height}p (anpassas){v}', { label, vcl, height: l.height, v: pb.remote ? t(' · utanför hemmet') : '' });
    });
    // Fatala fel: försök igen några gånger, men inte i all oändlighet (utgången inloggning, borttagen fil …)
    let netTries = 0, rec = null;
    // Avkodnings- och buffertfel: töm bufferten och fortsätt där filmen var. hls.js egen återhämtning börjar annars om
    // på strömmens startposition (filmen hoppade till början), och den märker inte felet alls när bufferten är full.
    // Segmentet som då hämtas är ett som avkodningen börjar i (ra ovan). false = samma fel igen på samma ställe.
    const recover = cur.recover = () => {
      if (cur.hls !== hls || !live()) return false;
      const next = recoverPlan(rec, v.currentTime, performance.now(), pb.mode === 'remux' ? 1 : 2);
      if (!next) return false;
      rec = next;
      hls.config.startPosition = next.pos;
      v.autoplay = !!cur.wantPlay;
      hls.recoverMediaError();
      return true;
    };
    // Utanför hemmet: spelarens egen mätning på riktiga segment gäller nästa gång något startas
    hls.on(Hls.Events.FRAG_LOADED, () => { netTries = 0; if (status.remote && hls.bandwidthEstimate > 0) noteBandwidth(hls.bandwidthEstimate / 1000); });
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal || cur.hls !== hls || !live()) return;
      const code = d.response?.code;
      if (code === 401 || code === 403) { toast(code === 401 ? t('Inloggningen har gått ut. Logga in igen') : t('Uppspelningen nekades')); return closePlayer(false); }
      if (d.type === 'networkError' && ++netTries <= 3) return void setTimeout(() => cur.hls === hls && hls.startLoad(), 1000 * netTries);
      // Videoelementet har redan ett fel: dess error-händelse sköter återhämtningen (den kommer en gång per fel)
      if (d.type === 'mediaError' && (v.error || recover() || remuxFallback(cur))) return;
      if (d.type === 'mediaError' && h264Fallback(cur)) return;
      toast(d.type === 'networkError' ? t('Ingen kontakt med servern. Uppspelningen stoppades') : t('Uppspelningsfel: ') + d.details);
    });
    // Starta när spellistan är inläst – ett play() direkt efter attachMedia avbryts ofta av den nya laddningen
    // ("interrupted by a new load request") och filmen blev stående tills man pausade och startade igen
    hls.on(Hls.Events.MANIFEST_PARSED, () => tryPlay());
    // Omkodning: spolning utanför bufferten startar om strömmen vid målet (korta segment där). Före attachMedia, så
    // att lyssnaren går före hls.js egen och kan hindra den från att hämta 6 s-segmentet i den gamla strömmen
    if (pb.mode === 'transcode') cur.unseek = seekRestarts(cur, v, hls, Hls, live);
    hls.loadSource(pb.url); hls.attachMedia(v);
  }
  const lmd = cur.lmd = () => {
    if (cur.lmd === lmd) cur.lmd = null;
    if (!live()) return;
    // Verkliga tiden (holdTime visar målet): har användaren spolat igen under omstarten gäller det nya målet
    const want = cur.hold ? cur.hold.t : start;
    if (want > 0 && Math.abs(realTime(v) - want) > 2) v.currentTime = want;
    setSubs();
  };
  v.addEventListener('loadedmetadata', lmd, { once: true });
  // Remux av en fil som webbläsaren inte kan börja avkoda mitt i (pb.gop = 'tc', server/opengop.js): en spolning
  // utanför bufferten skulle ge ett avkodningsfel – byt till omkodning direkt, från spolningens mål. Spolning inom
  // bufferten avgörs innan den sker (guardSeeks): Chrome börjar då också avkoda om på en nyckelbild mitt i filen, och
  // det ger samma fel – bara i filens första GOP (IDR) går det bra. Nästa start från början remuxas igen (snabbast).
  if (pb.gop === 'tc' && pb.mode === 'remux') {
    const onSeek = () => {
      if (!live()) return v.removeEventListener('seeking', onSeek);
      const b = []; for (let i = 0; i < v.buffered.length; i++) b.push([v.buffered.start(i), v.buffered.end(i)]);
      // hls.js ställer sig på starten (och hoppar över glappet i början); filens första GOP går att avkoda för sig
      if (!tcRestart(b, v.currentTime, { idr: pb.gopIdr || 0, played: v.played.length > 0 })) return;
      v.removeEventListener('seeking', onSeek);
      if (cur.forceTc) return;
      cur.forceTc = true;
      reload(!!cur.wantPlay);
    };
    v.addEventListener('seeking', onSeek);
  }
  // Starta (även efter byte av kvalitet, ljud, nattläge m.m.) av sig själv. play() försöks direkt, när spellistan
  // är inläst, vid varje tecken på att det finns data (loadeddata/canplay/canplaythrough) och med en vakt varje
  // sekund i 20 s – tills filmen faktiskt spelar. Förut räckte det att de första försöken avbröts ("interrupted by
  // a new load request" när ett avsnitt valdes och strömmen byttes) för att filmen skulle bli stående tills man
  // pausade och startade igen. Blockerar webbläsaren uppspelning med ljud (ingen tryckning nyss, t.ex. Safari efter
  // en lång förberedelse) visas kontrollerna och en uppmaning i stället för en stilla bild.
  let started = false, asked = false;
  const evs = ['loadeddata', 'canplay', 'canplaythrough'];
  const done = () => { started = true; clearInterval(guard); document.removeEventListener('keydown', onKey, true); for (const e of evs) v.removeEventListener(e, tryPlay); v.removeEventListener('playing', done); };
  function tryPlay() {
    if (!play || started || !live()) return done();
    if (!v.paused) return;
    v.play().catch((e) => {
      if (e?.name !== 'NotAllowedError' || asked || !live()) return;
      asked = true; el.classList.remove('idle');
      toast(t('Tryck på ▶ för att starta uppspelningen'));
    });
  }
  for (const e of evs) v.addEventListener(e, tryPlay);
  v.addEventListener('playing', done);
  const t0 = Date.now(), guard = setInterval(() => { if (Date.now() - t0 > 20000) return done(); if (v.readyState >= 2) tryPlay(); }, 1000);
  // Pausar man själv innan filmen hunnit starta ska den inte startas igen
  el.querySelector('#cplay')?.addEventListener('click', done, { once: true });
  const onKey = (e) => { if (e.key === ' ' || e.key === 'k') { done(); document.removeEventListener('keydown', onKey, true); } };
  document.addEventListener('keydown', onKey, { capture: true, signal: cur.ac.signal });
  cur.ac.signal.addEventListener('abort', done, { once: true }); // spelaren stängs innan filmen startat: vakten slutar
  tryPlay();
  // Står filmen still fast den spelar (glapp i början av strömmen m.m.) puttas den igång – som när man pausar och startar
  cur.stall?.(); cur.stall = watchStall(v, { live });
  // Mätvärden för Statistik och rapport till servern när uppspelningen hackar (orsaken loggas där)
  cur.unwatch?.(); cur.unwatch = watchPlayback(cur, v, cur.hls, window.Hls);
  applyAudioFx(v);
}
/** Omkodad HEVC/AV1 som inte gick att avkoda: ladda om med H.264 (en gång per uppspelning). true = laddar om. */
function h264Fallback(cur) {
  if (cur.h264 || cur.pb?.mode !== 'transcode' || !cur.pb.vcodec || cur.pb.vcodec === 'h264') return false;
  cur.h264 = true;
  toast(t('Enheten kunde inte spela {v}, byter till H.264', { v: cur.pb.vcodec === 'av1' ? t('AV1') : 'HEVC' }));
  reload(true);
  return true;
}
/**
 * Remux som webbläsaren inte kan avkoda från den här punkten: bilden omkodas i stället, från samma position och resten
 * av uppspelningen. Gäller filer med öppen GOP i Chromes mjukvaruavkodare – bilderna efter en nyckelbild kan hänvisa
 * till bilder före den, och avkodaren avbryter då i stället för att gå vidare. Omkodningen har stängd GOP.
 * true = laddar om.
 */
function remuxFallback(cur) {
  if (P !== cur || cur.forceTc || cur.pb?.mode !== 'remux') return false;
  cur.forceTc = true;
  noRemux.add(cur.it.id);
  noteRemuxFailed(); // grafikkortet klarade det inte heller: mse=1 från och med nu
  // Servern provar själv samma ställe och minns filen om felet går att återskapa – då omkodas den direkt även
  // nästa besök och i andra webbläsare (filens id står i strömmens adress: versionen som faktiskt spelades)
  const v = $('#vid', cur.el), file = /\/api\/stream\/(\d+)\//.exec(cur.pb?.url || '')?.[1];
  if (file) fetch(`/api/stream/${file}/opengop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ position: v?.currentTime || 0 }) }).catch(() => {});
  reload(!!cur.wantPlay);
  return true;
}
/**
 * Spolning inom bufferten i en remux med öppen GOP. Chrome börjar då avkoda om på nyckelbilden före målet, och är
 * bilderna efter den (i avkodningsordning) inte rensade – de visas före nyckelbilden och hänvisar till GOP:en innan,
 * se server/tslead.js – avbryter avkodaren med PIPELINE_ERROR_DECODE. Det händer innan seeking-händelsen hinner köras,
 * så videons currentTime fångas här (alla vägar: reglagen, tangenterna, kapitel, fjärrstyrning, hls.js egna hopp):
 * - 'flush': bufferten töms från segmentet med målet, och först sedan spolar webbläsaren – segmentet hämtas om med
 *   ra= (målet ligger nu utanför bufferten, randomAccess) och servern tar bort bilderna. Mätt: 0,1–0,3 s till bild.
 * - 'transcode' (pb.gop = 'tc'): ra räcker inte – bilden kodas om från målet direkt, utan fel först.
 * Medan bufferten töms (några ms) ger currentTime målet. Tas bort av nästa load(). Ger funktionen som tar bort den.
 */
function guardSeeks(cur, v, hls, Hls, { gop, idr, clean, live }) {
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  if (!d?.get || !d?.set) return null;
  let pending = null, timer = 0;
  const own = () => live() && cur.hls === hls;
  const frags = () => (hls.levels?.[hls.currentLevel] || hls.levels?.[hls.loadLevel] || hls.levels?.[0])?.details?.fragments || [];
  const seek = (t, again = true) => {
    if (!own() || !Number.isFinite(t)) return d.set.call(v, t);
    const b = []; for (let i = 0; i < v.buffered.length; i++) b.push([v.buffered.start(i), v.buffered.end(i)]);
    const plan = openGopSeek(b, t, { gop, clean: [...clean.values()], idr });
    if (plan === 'transcode' && !cur.forceTc) { cur.forceTc = true; load(t, { play: !!cur.wantPlay }); return; }
    // Nära en segmentgräns kan nyckelbilden före målet ligga i förra segmentet: töm från det
    const f = plan === 'flush' && again && frags().find(x => t - 0.25 >= x.start && t - 0.25 < x.start + x.duration);
    if (!f) return d.set.call(v, t);
    pending = t;
    hls.on(Hls.Events.BUFFER_FLUSHED, flushed);
    timer = setTimeout(done, 1000); // tömningen ska ta några ms – fastnar den spolas det ändå
    hls.trigger(Hls.Events.BUFFER_FLUSHING, { startOffset: f.start, endOffset: Number.POSITIVE_INFINITY, type: null });
  };
  // Klart när bildens buffert är tömd. Målet kan ha ändrats under tiden (flera tryck på →): prova det igen, men töm inte en gång till
  const done = () => { hls.off(Hls.Events.BUFFER_FLUSHED, flushed); clearTimeout(timer); const t = pending; pending = null; if (t != null) seek(t, false); };
  const flushed = (_, e) => { if (!e?.type || /video/.test(e.type)) done(); };
  // Läggs ovanpå holdTime (omstart pågår): målet visas tills den nya strömmen har bild där
  Object.defineProperty(v, 'currentTime', { configurable: true, enumerable: true,
    get() { return pending ?? (cur.hold ? cur.hold.t : d.get.call(v)); },
    set(t) { if (cur.hold) cur.hold.t = +t; if (pending != null) pending = +t; else seek(+t); } });
  return () => { hls.off(Hls.Events.BUFFER_FLUSHED, flushed); clearTimeout(timer); pending = null; delete v.currentTime; };
}
/**
 * Spolning utanför bufferten i en omkodning: i stället för att hls.js hämtar 6 s-segmentet med målet (servern kodar
 * hela segmentet innan något visas) laddas strömmen om från målet – servern ger då korta segment där (start= → hs),
 * precis som vid Fortsätt titta, och stoppar den gamla strömmen (prev). Beslutet: seekRestart i hlsconfig.js – inte
 * när servern redan har segmentet klart eller kodar det just nu (X-Seg-Ready). hls.js egna hopp vid starten räknas
 * inte (först när filmen har visat bild). Ger funktionen som tar bort lyssnarna.
 */
function seekRestarts(cur, v, hls, Hls, live) {
  let ready = null, started = false;
  const own = () => live() && cur.hls === hls;
  hls.on(Hls.Events.FRAG_LOADED, (_, d) => {
    if (d.frag?.type !== 'main') return;
    try { ready = readyRange(d.networkDetails?.getResponseHeader?.('X-Seg-Ready')) || ready; } catch {}
  });
  const onData = () => { started = true; };
  const onSeek = (e) => {
    if (!own() || !started) return;
    const t = v.currentTime, b = [];
    for (let i = 0; i < v.buffered.length; i++) b.push([v.buffered.start(i), v.buffered.end(i)]);
    const lv = hls.levels?.[hls.currentLevel] || hls.levels?.[hls.loadLevel] || hls.levels?.[0];
    if (!seekRestart(b, t, { frags: lv?.details?.fragments || [], ready })) return;
    e.stopImmediatePropagation(); // hls.js ska inte börja hämta i den gamla strömmen
    load(t, { play: !!cur.wantPlay });
  };
  v.addEventListener('loadeddata', onData); v.addEventListener('playing', onData);
  v.addEventListener('seeking', onSeek);
  return () => { v.removeEventListener('loadeddata', onData); v.removeEventListener('playing', onData); v.removeEventListener('seeking', onSeek); };
}
// ---------- målet medan strömmen startas om ----------
// När load() startar om strömmen (spolning i en omkodning, kvalitet, ljud, fel …) kopplas videoelementet loss och in
// igen: currentTime blir 0 i ungefär en sekund. Under tiden ger currentTime målet – så att tidslinjen, tidstexten,
// skärmläsaren, minispelaren, Casta (castItem), fjärrstyrningen och ett nytt byte (reload) utgår från målet – och
// spolningsbilden vid målet visas i stället för en svart bild. "Förbereder…" visas först om det dröjer (HOLD_SLOW).
// Släpps när videon har data vid målet (eller börjar spela), av nästa load() och när spelaren stängs.
const CT = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
const HOLD_SLOW = 1500;
/** Videons verkliga position (förbi holdTime och guardSeeks) */
const realTime = (v) => CT.get.call(v);
const HOLD_EVENTS = ['loadeddata', 'canplay', 'seeked', 'playing', 'timeupdate'];
function holdTime(cur, v, t) {
  dropHold(cur);
  if (!CT?.get || !CT?.set) return;
  const h = cur.hold = { t, v, slow: false };
  // Inte ovanpå guardSeeks (den läser cur.hold själv); load() tar bort den innan holdTime anropas
  if (!Object.getOwnPropertyDescriptor(v, 'currentTime')) {
    h.get = function () { return cur.hold === h ? h.t : CT.get.call(this); };
    Object.defineProperty(v, 'currentTime', { configurable: true, enumerable: true, get: h.get,
      set(x) { if (cur.hold === h) h.t = +x; CT.set.call(this, x); } });
  }
  const check = (e) => {
    if (cur.hold !== h) return;
    if (e?.type === 'playing' || v.readyState >= 2 && !v.seeking && Math.abs(realTime(v) - h.t) < 1.5) dropHold(cur);
  };
  for (const e of HOLD_EVENTS) v.addEventListener(e, check);
  h.timer = setTimeout(() => { if (cur.hold === h) { h.slow = true; cur.showTime?.(); } }, HOLD_SLOW);
  h.stop = () => { clearTimeout(h.timer); for (const e of HOLD_EVENTS) v.removeEventListener(e, check); };
  // Spolningsbilden vid målet (spolningslistens förhandsbilder) där videon är svart under omstarten
  const ph = $('#phold', cur.el), tp = cur.tp;
  if (ph && tp?.count && tp.w && tp.h) {
    const w = Math.round(Math.min(cur.el.clientWidth, cur.el.clientHeight * tp.w / tp.h));
    if (w > 0) { ph.style.cssText = thumbStyle(tp, cur.it.id, t, w); ph.hidden = false; }
  }
  cur.showTime?.();
}
function dropHold(cur) {
  const h = cur?.hold; if (!h) return;
  cur.hold = null; h.stop();
  if (h.get && Object.getOwnPropertyDescriptor(h.v, 'currentTime')?.get === h.get) delete h.v.currentTime;
  const ph = $('#phold', cur.el); if (ph) ph.hidden = true;
  if (h.v.readyState >= 1) cur.showTime?.();
}
function reload(play) { if (!P) return; const v = $('#vid', P.el); if (v) load(v.currentTime || 0, { play: play ?? (!v.paused || !v.currentTime) }); }

/** wait: vanligt anrop i stället för sendBeacon, så att anroparen kan vänta in svaret (ger löftet) */
function sendProgress(final = false, wait = false) {
  if (!P) return;
  const cur = P, v = $('#vid', cur.el); if (!v || !v.duration || v.currentTime < 1) return;
  cur.lastSent = Date.now();
  // uid, 409 och 401: postProgress i core.js (en annan flik bytte profil → omladdning, utloggad → inloggningen)
  return postProgress(`/api/items/${cur.it.id}/progress`, { position: v.currentTime, duration: cur.it.duration || v.duration, ...(cur.shuffle ? { shuffle: true } : {}), ...(cur.pb?.version ? { version: cur.pb.version } : {}) }, { beacon: final && !wait, keepalive: wait })
    .then(d => {
      if (!d) return;
      if (d.screenTime) { screenBadge(d.screenTime); if (P === cur) showScreenLeft(cur.el, d.screenTime); }
      if (d.stop && P === cur) { if (d.screenTime && !d.screenTime.allowed) { closePlayer(false); timeUp(); } else { toast(me?.kid ? t('En vuxen stoppade uppspelningen') : t('Uppspelningen stoppades av administratören')); closePlayer(); } }
    });
}

function onEnded() {
  sendProgress(true);
  const cur = P, { it } = cur;
  stopSkipCountdown(cur);
  // Sovtimern "när avsnittet tar slut": stanna här i stället för att gå vidare (positionen är redan skickad)
  if (sleepStopsNext()) { setSleep(0); toast(t('Sovtimern pausade uppspelningen')); return; }
  const plan = nextPlan(cur.pb, !!it.nextId);
  if (!plan) return closePlayer();
  // Har nästa avsnitt startat av sig självt flera gånger i rad utan att någon rört kontrollerna: fråga i stället
  if (plan.auto && stillWatchingDue(cur.pb, AUTO)) return askStillWatching(cur);
  if (plan.auto && plan.seconds === 0) return goNext(it.nextId, { auto: true });
  const box = document.createElement('div'); box.className = 'next';
  box.setAttribute('role', 'group'); box.setAttribute('aria-label', t('Nästa avsnitt'));
  let n = plan.seconds;
  box.innerHTML = `<b>${plan.auto ? `${t('Nästa avsnitt om')} <span class="cd">${n}</span> s` : t('Nästa avsnitt')}</b>${nextCard(it.nextEpisode)}<div class="row"><button class="primary small" data-go>${t('Spela nu')}</button><button class="ghost small" data-stay>${plan.auto ? t('Avbryt') : t('Stäng')}</button></div>`;
  cur.el.append(box);
  // Fjärrkontroll/tangentbord: Spela nu har fokus (pilarna flyttar till Avbryt) – inte om man skriver i ett fält
  if (!document.activeElement?.matches('input,textarea,select,[contenteditable]')) $('[data-go]', box).focus({ preventScroll: true });
  warmNext(cur); warmOnPoint($('[data-go]', box), cur);
  clearInterval(cur.nextTimer);
  const tm = cur.nextTimer = plan.auto ? setInterval(() => {
    if (P !== cur) return clearInterval(tm);
    warmNext(cur); // lång nedräkning: förvärmningen hålls vid liv
    n--; $('.cd', box).textContent = n;
    if (n <= 0) { clearInterval(tm); cur.nextTimer = null; goNext(it.nextId, { auto: true }); }
  }, 1000) : null;
  $('[data-go]', box).onclick = () => { clearInterval(tm); goNext(it.nextId); };
  $('[data-stay]', box).onclick = () => { clearInterval(tm); cur.nextTimer = null; box.remove(); };
}

/** Sovtimern (minuter) gick ut medan kortet i slutet räknar ner: nästa avsnitt startar inte, kortet står kvar utan
 *  nedräkning (Spela nu och Stäng). Eftertexternas nedräkning stoppas också. true om något stoppades. */
function sleepStopsCountdown(cur) {
  if (!cur) return false;
  const counting = !!cur.nextTimer || !!cur.skipTimer;
  clearInterval(cur.nextTimer); cur.nextTimer = null;
  stopSkipCountdown(cur);
  const box = $('.next:not(.still)', cur.el);
  if (box && counting) {
    const b = $('b', box); if (b) b.textContent = t('Nästa avsnitt');
    const stay = $('[data-stay]', box); if (stay) stay.textContent = t('Stäng');
  }
  return counting;
}
/**
 * "Tittar du fortfarande?" i stället för nästa avsnitt (onEnded): inget startar av sig självt. Fortsätt titta startar
 * nästa avsnitt (klicket nollställer räkningen), Stäng tar bort kortet och lämnar spelaren i slutet.
 */
function askStillWatching(cur) {
  const { it } = cur;
  const box = document.createElement('div'); box.className = 'next still';
  box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-labelledby', 'pstillq');
  box.innerHTML = `<b id="pstillq">${t('Tittar du fortfarande?')}</b><span class="small muted">${t('Nästa avsnitt startar inte förrän du svarar.')}</span>${nextCard(it.nextEpisode)}<div class="row"><button class="primary small" data-go>${t('Fortsätt titta')}</button><button class="ghost small" data-stay>${t('Stäng')}</button></div>`;
  cur.el.append(box);
  if (!document.activeElement?.matches('input,textarea,select,[contenteditable]')) $('[data-go]', box).focus({ preventScroll: true });
  warmOnPoint($('[data-go]', box), cur);
  $('[data-go]', box).onclick = () => { noteActivity(); goNext(it.nextId); };
  $('[data-stay]', box).onclick = () => { noteActivity(); box.remove(); };
}

/** Nästa avsnitt på kortet: bild, S1 · A2 och namnet (nextEpisode i /api/items/:id; saknas det visas bara rubriken) */
function nextCard(ne) {
  if (!ne) return '';
  const num = epNum(ne);
  return `<div class="nx">${ne.image ? `<img src="${esc(imgUrl(ne.image, 128))}" alt="" width="128" height="72" decoding="async" data-fb="1">` : ''}<div class="nxt">${num ? `<span class="small muted">${esc(num)}</span>` : ''}<span class="nxn">${esc(ne.title || '')}</span></div></div>`;
}

/** S1 · A2 (Specialavsnitt · 2 för säsong 0), tom text om numret saknas */
function epNum(ne) {
  return ne.season != null && ne.episode != null ? (ne.season === 0 ? t('Specialavsnitt') + ' · ' + ne.episode : t('S{season} · A{episode}', { season: ne.season, episode: ne.episode })) : '';
}

/** auto: nästa avsnitt startar av sig självt (räknas för "Tittar du fortfarande?") */
async function goNext(nextId, { auto = false } = {}) {
  if (auto) AUTO.count++;
  const party = P?.party, shuffle = P?.shuffle; // Blanda fortsätter med samma blandade ordning
  await play(nextId, 0, shuffle ? { shuffle } : {});
  // I ett rum byter alla till nästa avsnitt
  if (party) api(`/party/${party}/state`, { method: 'POST', body: { itemId: nextId, playing: true, position: 0 }, bg: true }).catch(() => {});
}

/** cast: uppspelningen fortsätter på Chromecast – stoppa bara webbspelarens egen session (pid). wait: ger ett löfte
 *  som uppfylls när den sista positionen har sparats */
export function closePlayer(refresh = true, { cast = false, wait = false } = {}) {
  if (!P) return;
  if (P.es) { P.es.close(); P.es = null; }
  const saved = sendProgress(true, wait);
  clearInterval(P.nextTimer); clearInterval(P.skipTimer);
  if (P.hls) { P.hls.destroy(); P.hls = null; }
  P.ac.abort(); // lyssnare på #player, document och window, vakter och timers som hör till uppspelningen
  P.unguard?.(); P.unseek?.(); P.stall?.(); P.unguard = P.unseek = P.stall = null;
  const el = P.el, v = $('#vid', el), id = P.it.id;
  // pid i strömlänken (även direktuppspelning) = just den här uppspelningen; servern stoppar då inte andra enheters sessioner
  const pid = pidOf(P.pb);
  if (v && P.lmd) v.removeEventListener('loadedmetadata', P.lmd);
  sleepClosed();
  dropHold(P);
  pgsStop(P); textStop(P); stopAudioFx(v); stopFilter(P); stopStats(P); P.unwatch?.(); P.unwatch = null;
  P.tok = null; P.lmd = null;
  P = null;
  stopVideo(v);
  // keepalive: stoppet når fram även när spelaren stängs för att sidan lämnas (en annan adress, fliken stängs).
  // cast: uppspelningen fortsätter på Chromecast (replaced=1) – inget stopp i aktiviteten eller skärmtiden
  const q = pid ? `?pid=${encodeURIComponent(pid)}${cast ? '&replaced=1' : ''}` : '';
  if (pid || !cast) fetch(`/api/stream/${id}/stop${q}`, { method: 'POST', keepalive: true }).catch(() => {});
  document.removeEventListener('keydown', keys);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  document.body.classList.remove('hasmini'); el.classList.remove('mini');
  overlayClose(el);
  musicSession();
  if (refresh) route();
  return saved;
}
// Sidan stängs (fliken, webbläsaren, en annan adress): stoppa den egna strömmen direkt – annars kodar servern vidare
// i upp till en minut och tar kraft från andra strömmar. Inte när sidan bara läggs undan (bfcache, e.persisted) och
// kan komma tillbaka och spela vidare, inte utan pid (det skulle stoppa andra enheters sessioner, t.ex. Chromecast)
// och inte när filmen spelas via AirPlay (mottagaren hämtar strömmen själv).
window.addEventListener('pagehide', (e) => {
  sendProgress(true);
  const pid = pidOf(P?.pb), v = P && $('#vid', P.el);
  if (e.persisted || !pid || v?.webkitCurrentPlaybackTargetIsWireless || v?.remote?.state === 'connected') return;
  const url = `/api/stream/${P.it.id}/stop?pid=${pid}&gone=1`;
  if (!navigator.sendBeacon?.(url)) fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
});
