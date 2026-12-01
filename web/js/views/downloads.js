// Vy: Nedladdat – det som sparats offline i webbläsaren (js/offline.js), med en egen enkel spelare som fungerar helt
// utan servern. Startar appen utan kontakt med servern (app.js → offlineStart) visas den senast inloggade profilens
// nedladdningar; i övrigt kräver vyn inloggning som alla andra.
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, esc, fmtDur, fmtSize, fmtTime, main, me, mediaKey, onLeave, resumeAt, routeGen, sxe, toast, tn, views, t } from '../core.js';
import * as off from '../offline.js';
import { audioSession, closeAllPlayers, pauseAudio } from '../lazy.js';
import { attachSleep, setSleep, sleepClosed, sleepStopsNext } from '../player/sleep.js';
import { ICON } from '../ui/icons.js';
import { iconButton } from '../ui/buttons.js';
import { confirmDialog } from '../ui/dialog.js';
import { emptyState } from '../ui/states.js';

let offlineMode = false;
/** app.js: servern svarade inte vid start – visa Nedladdat för den senast inloggade profilen */
export function offlineStart() {
  offlineMode = true;
  if (location.hash !== '#/downloads') location.hash = '#/downloads';
  else import('../router.js').then(m => m.route());
}
const posters = new Map(); // nyckel -> blob:-adress (släpps när vyn lämnas)
const GROUPS = [['movie', t('Filmer')], ['episode', t('Serier')], ['album', t('Musik')], ['playlist', t('Spellistor')], ['book', t('Ljudböcker')]];

views.downloads = async () => {
  if (!me && !offlineMode) { location.hash = '#/login'; return; }
  const who = me || off.lastProfile();
  if (!who) {
    main.innerHTML = emptyState({ icon: '⤓', title: t('Ingen kontakt med servern'), text: t('Logga in när servern svarar igen för att se det du sparat offline.'), action: { label: t('Försök igen'), id: 'reconn', kind: 'primary' } });
    $('#reconn')?.addEventListener('click', () => location.reload());
    return;
  }
  const draw = () => render(who);
  const onChange = () => { if (!$('.dlplayer')) draw(); };
  const onProgress = (ev) => {
    const r = $(`[data-dl="${CSS.escape(ev.detail.key)}"] [data-prog]`);
    if (r) r.textContent = progressText(off.find(ev.detail.key), ev.detail.got);
    const bar = $(`[data-dl="${CSS.escape(ev.detail.key)}"] progress`);
    if (bar && ev.detail.size) bar.value = ev.detail.got / ev.detail.size;
  };
  off.bus.addEventListener('change', onChange); off.bus.addEventListener('progress', onProgress);
  onLeave(() => { off.bus.removeEventListener('change', onChange); off.bus.removeEventListener('progress', onProgress); closePlayer(false); for (const u of posters.values()) URL.revokeObjectURL(u); posters.clear(); });
  await draw();
  if (me) { off.pump(); off.syncPositions(); }
};

function progressText(e, got = e?.got || 0) {
  if (!e) return '';
  if (e.state === 'preparing') return t('Förbereds på servern{v}', { v: e.prep ? ` · ${e.prep} %` : '' });
  if (e.state === 'queued') return t('I kön');
  if (e.state === 'paused') return t('Pausad{v}', { v: got ? ' · ' + fmtSize(got) + (e.size ? ' av ' + fmtSize(e.size) : '') : '' });
  if (e.state === 'error') return e.error || t('Något gick fel');
  if (e.state === 'downloading') {
    const all = (e.parts || []).filter(p => !p.gone);
    const parts = all.length > 1 ? ` ${t('· {v} av {partsN}', { v: all.filter(p => p.done).length, partsN: all.length })}` : '';
    return t('Laddar ned · {got}{v}{parts}', { got: fmtSize(got), v: e.size ? ' av ' + fmtSize(e.size) : '', parts });
  }
  // Spellistor: antalet låtar, och hur många som inte gick att spara (borttagna ur listan eller borta från servern)
  const n = e.kind === 'playlist' ? (e.parts || []).filter(p => p.done).length : 0, gone = e.kind === 'playlist' ? (e.parts || []).filter(p => p.gone).length : 0;
  return [n ? tn(n, '{n} låt', '{n} låtar') : '', gone ? t('{n} saknas', { n: gone }) : '', e.size ? fmtSize(e.size) : '', e.q ? qLabel(e.q) : '', e.duration ? fmtDur(e.duration) : ''].filter(Boolean).join(' · ');
}
const qLabel = (q) => ({ src: 'original', orig: t('full upplösning'), '1080': '1080p', '720': '720p', '480': '480p' }[q] || q);
const titleOf = (e) => e.kind === 'episode' ? `${e.season != null ? sxe(e) + ' · ' : ''}${e.title}` : e.title;
// Fortsätt från: filmer och avsnitt efter samma gräns som servern (2 min, resumeAt i core.js), ljudböcker efter 30 s
const startOf = (e) => e.finished ? 0 : e.kind === 'movie' || e.kind === 'episode' ? resumeAt(e.position, e.duration) : e.position > 30 ? e.position : 0;
const leftOf = (e) => startOf(e) && e.duration ? ` ${t('· {v} kvar', { v: fmtTime(Math.max(0, e.duration - e.position)) })}` : '';

async function render(who) {
  const g = routeGen;
  const l = off.list();
  const s = await off.storageInfo();
  if (g !== routeGen) return; // användaren har gått vidare
  const offline = !me || navigator.onLine === false;
  const pend = off.pendingCount(), lis = off.listenCount();
  const head = `<div class="toolbar"><h1>${t('Nedladdat')}</h1><span class="muted">${l.length ? `${l.length} ${l.length === 1 ? t('sparad') : t('sparade')}` : ''}</span>
    ${l.length ? t('<button class="ghost small" id="dlclear">Ta bort allt</button>') : ''}</div>
    ${!me ? `<div class="dlbanner" role="status">${t('<b>Ingen kontakt med servern.</b> Här är det {name} har sparat offline.', { name: esc(who.name) })} <button class="ghost small" id="reconn">${t('Försök ansluta igen')}</button></div>` : ''}
    <p class="muted small" id="dlspace">${s.quota ? t('Använder {usage} av {quota} i webbläsaren', { usage: fmtSize(s.usage), quota: fmtSize(s.quota) }) : ''}${s.quota && !s.persisted ? t(' · webbläsaren kan rensa nedladdningarna om utrymmet tar slut') : ''}${pend ? ` ${t('· {pend} {v} skickas till servern{v2}', { pend, v: pend === 1 ? 'position' : t('positioner'), v2: offline ? t(' när den svarar') : '' })}` : ''}${lis ? ` ${t('· {pend} {v} skickas till servern{v2}', { pend: lis, v: lis === 1 ? t('lyssning') : t('lyssningar'), v2: offline ? t(' när den svarar') : '' })}` : ''}</p>`;
  if (!off.supported()) {
    main.innerHTML = head + emptyState({ icon: '⤓', title: t('Inte tillgängligt här'), text: t('Att spara offline kräver att BraXhn TV öppnas via HTTPS (eller på den här datorn).') });
    return;
  }
  if (!l.length) {
    main.innerHTML = head + emptyState({ icon: '⤓', title: t('Inget sparat offline ännu'), text: t('Välj ”Spara offline” på en film, ett avsnitt, ett album, en spellista eller en ljudbok – den kan sedan spelas här utan nät.') });
    bindHead();
    return;
  }
  let html = head;
  for (const [kind, label] of GROUPS) {
    const items = l.filter(e => e.kind === kind);
    if (!items.length) continue;
    if (kind === 'episode') {
      // Serierna i bokstavsordning, avsnitten i ordning
      const shows = new Map();
      for (const e of items.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))) {
        const k = e.show?.id ?? e.sub; if (!shows.has(k)) shows.set(k, { title: e.show?.title || e.sub || t('Serie'), eps: [] }); shows.get(k).eps.push(e);
      }
      html += `<section class="section"><h2>${label}</h2>${[...shows.values()].sort((a, b) => a.title.localeCompare(b.title, 'sv')).map(sh => `<h3 class="dlshow">${esc(sh.title)}</h3><div class="dllist">${sh.eps.map(row).join('')}</div>`).join('')}</section>`;
    } else html += `<section class="section"><h2>${label}</h2><div class="dllist">${items.sort((a, b) => b.added - a.added).map(row).join('')}</div></section>`;
  }
  main.innerHTML = html;
  bindHead();
  for (const el of $$('[data-dl]')) {
    const key = el.dataset.dl;
    el.querySelector('[data-a=play]')?.addEventListener('click', () => openPlayer(off.find(key)));
    el.querySelector('[data-a=pause]')?.addEventListener('click', () => off.pause(key));
    el.querySelector('[data-a=resume]')?.addEventListener('click', () => { if (!me) return toast(t('Fortsätter när servern svarar')); off.resumeEntry(key); });
    el.querySelector('[data-a=del]')?.addEventListener('click', () => off.removeEntry(key, true));
    const img = el.querySelector('img[data-poster]');
    if (img) {
      const set = (u) => { if (u) { img.src = u; img.hidden = false; } };
      if (posters.has(key)) set(posters.get(key));
      else off.posterUrl(off.find(key)).then(u => { if (u) { posters.set(key, u); set(u); } });
    }
  }
}
function bindHead() {
  $('#reconn')?.addEventListener('click', () => location.reload());
  $('#dlclear')?.addEventListener('click', async () => {
    if (!await confirmDialog(t('Ta bort allt som sparats offline i den här webbläsaren?'), { okLabel: t('Ta bort allt'), danger: true })) return;
    await off.removeAll(); toast(t('Nedladdningarna är borttagna'));
  });
}
function row(e) {
  const done = e.state === 'done', active = ['queued', 'preparing', 'downloading'].includes(e.state);
  const tm = titleOf(e);
  const sub = e.kind === 'episode' ? '' : e.sub;
  const frac = e.size ? (e.got || 0) / e.size : 0;
  return `<div class="dlrow${done ? '' : ' pending'}" data-dl="${esc(e.key)}">
    <div class="dlart ${e.kind === 'album' || e.kind === 'playlist' || e.kind === 'book' ? 'sq' : e.kind === 'episode' ? 'land' : ''}"><img data-poster alt="" hidden></div>
    <div class="dlinfo"><b>${esc(tm)}</b>${sub ? `<div class="muted small">${esc(sub)}</div>` : ''}
      <div class="muted small" data-prog${e.state === 'error' ? ' role="alert"' : ''}>${esc(progressText(e))}${done ? esc(leftOf(e)) : ''}</div>
      ${active && e.state === 'downloading' ? `<progress max="1" value="${frac}" aria-label="${t('Nedladdat av {v}', { v: esc(tm) })}"></progress>` : ''}
      ${done && startOf(e) && e.duration ? `<div class="pbar" aria-hidden="true"><i style="width:${Math.min(100, e.position / e.duration * 100).toFixed(1)}%"></i></div>` : ''}</div>
    <div class="dlacts">
      ${done ? `<button class="primary small" data-a="play">${startOf(e) ? t('▶ Fortsätt') : t('▶ Spela')}</button>` : ''}
      ${active ? iconButton({ icon: '⏸', label: t('Pausa nedladdningen av {v}', { v: tm }), data: { a: 'pause' } }) : ''}
      ${e.state === 'paused' || e.state === 'error' ? `<button class="ghost small" data-a="resume">${e.state === 'error' ? t('Försök igen') : t('Fortsätt')}</button>` : ''}
      ${iconButton({ icon: '✕', label: t('Ta bort {v} från Nedladdat', { v: tm }), data: { a: 'del' } })}
    </div></div>`;
}

// ---------- spelaren ----------
// En egen, enkel spelare (webbläsarens kontroller): den behöver inget från servern. Video: film/avsnitt med sparade
// undertexter; ljud: album och spellistor (låtlista) och ljudböcker (filer i följd, kapitel, hastighet).
// Inte musikfältets spelare (audio.js): den spelar strömmar från servern genom Web Audio-motorn, sparar kön på servern
// (som här skulle skrivas över med låtar som bara finns i webbläsaren), anmäler /played, låttexter och låtradio, och
// drar med sig hela spelarstacken – inget av det fungerar utan nät. I stället har spelaren här det som behövs:
// mediesessionen (låsskärmen, hörlurarna och mediaknapparna: spela/paus, nästa/föregående, spolning och tidslinjen),
// sovtimern för ljud (player/sleep.js, samma val som musikfältet men en egen timer) och lyssningar som lämnas in med
// POST /api/music/plays (offline.js noteListen). Musikfältet pausas när spelaren öppnas och får tillbaka
// mediesessionen när den stängs.
let P = null; // { e, el, media, urls[], part, save(), h (mediesessionens knappar), at() }
function closePlayer(redraw = true) {
  if (!P) return;
  const p = P; P = null;
  try { p.save?.(true); } catch {}
  try { p.flushScreen?.(); } catch {}
  off.bus.removeEventListener('screenstop', p.stop);
  sleepClosed();
  p.media.pause(); p.media.removeAttribute('src'); p.media.load?.();
  for (const u of p.urls) URL.revokeObjectURL(u);
  document.removeEventListener('keydown', p.key, true);
  endSession(p);
  p.el.remove();
  document.documentElement.classList.remove('dlplaying');
  p.opener?.focus?.({ preventScroll: true });
  if (redraw && document.querySelector('[data-dl]')) render(me || off.lastProfile());
}
// ---------- mediesessionen ----------
const MS_ACTIONS = ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto', 'seekbackward', 'seekforward', 'stop'];
/** Knapparna (h) och det som visas (meta: { title, artist, album, cover }) på låsskärmen och i systemets mediespelare */
function setSession(p, h, meta) {
  p.h = h;
  const ms = navigator.mediaSession; if (!ms || P !== p) return;
  for (const k of MS_ACTIONS) { try { ms.setActionHandler(k, h[k] || null); } catch {} }
  if (meta && window.MediaMetadata) {
    try { ms.metadata = new MediaMetadata({ title: meta.title || '', artist: meta.artist || '', album: meta.album || '', artwork: meta.cover ? [{ src: meta.cover, sizes: '600x600' }] : [] }); } catch {}
  }
}
/** Tidslinjen (längd, plats, hastighet) – p.at() ger { pos, dur } för låten/boken/filmen */
function sessionPos(p) {
  const ms = navigator.mediaSession; if (!ms || P !== p) return;
  ms.playbackState = p.media.paused ? 'paused' : 'playing';
  if (!ms.setPositionState) return;
  const a = p.at?.(), rate = +p.media.playbackRate || 1;
  if (!a || !(a.dur > 0) || !isFinite(a.dur) || !isFinite(a.pos)) return;
  try { ms.setPositionState({ duration: a.dur, position: Math.max(0, Math.min(a.pos, a.dur)), playbackRate: rate }); } catch {}
}
/** Spelaren stängs: musikfältet (om det finns) får tillbaka sin mediesession och det den visade */
function endSession(p) {
  const ms = navigator.mediaSession; if (!ms) return;
  for (const k of MS_ACTIONS) { try { ms.setActionHandler(k, null); } catch {} }
  try { ms.setPositionState?.(); } catch {}
  ms.playbackState = 'none';
  ms.metadata = p.meta;
  audioSession();
}

async function openPlayer(e) {
  if (!e) return;
  closePlayer(false);
  const video = e.kind === 'movie' || e.kind === 'episode';
  const el = document.createElement('div');
  el.className = 'dlplayer' + (video ? ' video' : ' audio');
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', t('Spelar {e}', { e: titleOf(e) }));
  el.innerHTML = `<div class="dlbar"><b>${esc(titleOf(e))}</b><span class="muted small">${esc(e.kind === 'episode' ? e.show?.title || '' : e.sub || '')}</span>
    ${e.kind === 'book' ? `<label class="small muted">${t('Hastighet')} <select id="dlspeed">${[0.75, 1, 1.25, 1.5, 1.75, 2].map(v => `<option value="${v}"${v === (e.speed || 1) ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}</select></label>` : ''}
    ${video ? '' : `<button class="ghost small mic" id="psleep" title="${t('Sovtimer')}" aria-label="${t('Sovtimer')}" aria-haspopup="dialog">${ICON.moon}</button>`}
    ${iconButton({ icon: '✕', label: t('Stäng spelaren (Esc)'), id: 'dlclose' })}</div>
    ${video ? '<video id="dlmedia" controls playsinline autoplay preload="auto"></video>' : `<div class="dlaudio"><img id="dlcover" alt="" hidden><audio id="dlmedia" controls autoplay preload="auto"></audio><ol class="dltracks" id="dltracks"></ol></div>`}
    <p class="muted small" id="dlmsg" role="status"></p>`;
  // Bara en sak spelar: filmspelaren stängs och musikfältet pausas
  closeAllPlayers(); pauseAudio();
  document.body.append(el);
  document.documentElement.classList.add('dlplaying');
  const media = el.querySelector('#dlmedia');
  P = { e, el, media, urls: [], part: 0, opener: document.activeElement, h: {}, meta: navigator.mediaSession?.metadata || null };
  // Escape stänger; mediaknapparna (tangentbord, TV-fjärr) styr den här spelaren och inte musikfältet under den
  // (fångas före audio.js, som hoppar över en tangent som redan hanterats)
  P.key = (ev) => {
    if (ev.key === 'Escape' && !document.querySelector('dialog[open]')) { ev.preventDefault(); closePlayer(); return; }
    const k = mediaKey(ev), h = P?.h; if (!k || !h) return;
    const fn = { MediaPlayPause: () => media.paused ? h.play() : h.pause(), MediaPlay: h.play, MediaPause: h.pause, MediaStop: () => closePlayer(),
      MediaTrackNext: h.nexttrack, MediaTrackPrevious: h.previoustrack, MediaFastForward: h.seekforward, MediaRewind: h.seekbackward }[k];
    if (!fn) return;
    ev.preventDefault(); fn();
  };
  document.addEventListener('keydown', P.key, true);
  el.querySelector('#dlclose').onclick = () => closePlayer();
  el.querySelector('#dlclose').focus();
  const msg = (t) => { const m = el.querySelector('#dlmsg'); if (m) m.textContent = t; };
  const p = P;
  screenMeter(p, !video, msg);
  for (const ev of ['loadedmetadata', 'play', 'pause', 'seeked', 'ratechange']) media.addEventListener(ev, () => sessionPos(p));
  if (!video) {
    // Sovtimern: "när låten/kapitlet tar slut" räknas från p.sleepAt (kapitlet) eller p.at (låten), som playAlbum/playBook sätter
    attachSleep({ el, it: { kind: e.kind === 'book' ? 'book' : 'track' }, at: () => (p.sleepAt || p.at)?.() || null }, media);
  }
  // Servern svarade att skärmtiden är slut (offline.js syncScreen): spelaren stannar
  P.stop = (ev) => { media.pause(); msg(ev.detail); };
  off.bus.addEventListener('screenstop', P.stop);
  media.addEventListener('error', () => msg(video ? t('Webbläsaren kan inte spela filen. Ta bort den och ladda ned igen i en lägre kvalitet (omkodad MP4).') : t('Webbläsaren kan inte spela filen.')));
  // Skärmtiden är redan slut (eller utanför tiderna): filen laddas inte alls
  const g = await off.checkScreen(!video);
  if (P !== p) return;
  if (!g.allowed) { msg(g.message); return; }
  try {
    if (video) await playVideo(P);
    else if (e.kind === 'book') await playBook(P);
    else await playAlbum(P);
  } catch (err) { msg(err.message || String(err)); }
}
/**
 * Skärmtiden: väggklockan medan spelaren spelar (inte pausad), högst 45 s åt gången, lämnas till offline.js var 10:e
 * sekund, vid paus och när spelaren stängs. audio = ljudbok eller album. Varje sekund, och när uppspelningen startar,
 * jämförs tiden med den senaste statusen (off.screenGate, fungerar utan kontakt): är tiden slut stannar spelaren med
 * ett meddelande. Är profilen inloggad frågas servern först (en vuxen kan ha gett mer tid) – säger den ja fortsätter
 * spelaren.
 */
function screenMeter(p, audio, msg) {
  let last = null, acc = 0, checked = 0, asking = false;
  const take = () => { const n = performance.now(); if (last != null) acc += Math.min(45, (n - last) / 1000); last = n; };
  const flush = () => { if (acc >= 1) { off.notePlayed(acc, audio); acc = 0; } };
  const blocked = () => {
    const g = off.screenGate(audio, acc);
    if (g.allowed) return false;
    p.media.pause(); msg(g.message);
    if (!asking) {
      asking = true;
      off.checkScreen(audio, acc).then(r => { asking = false; if (r.allowed && P === p) { msg(''); p.media.play().catch(() => {}); } });
    }
    return true;
  };
  p.media.addEventListener('play', () => { checked = performance.now(); blocked(); });
  p.media.addEventListener('playing', () => { last = performance.now(); });
  p.media.addEventListener('timeupdate', () => {
    if (p.media.paused) return;
    take(); if (acc >= 10) flush();
    if (performance.now() - checked >= 1000) { checked = performance.now(); blocked(); }
  });
  p.media.addEventListener('pause', () => { if (last != null) take(); last = null; flush(); });
  p.flushScreen = () => { if (last != null && !p.media.paused) take(); last = null; flush(); };
}
const blobUrl = async (p, i) => { const u = URL.createObjectURL(await off.partBlob(p.e, i)); p.urls.push(u); return u; };
function saver(p, posOf) {
  let last = 0;
  const save = (force = false, done = false) => {
    if (P !== p && !force) return;
    const pos = posOf();
    if (!force && Math.abs(pos - last) < 10) return;
    last = pos; off.savePosition(p.e.key, pos, done);
  };
  p.save = (force) => { if (!p.ended) save(force); };
  p.media.addEventListener('timeupdate', () => save());
  p.media.addEventListener('pause', () => save(true));
  return save;
}
async function playVideo(p) {
  const { e, media } = p;
  media.src = await blobUrl(p, 0);
  for (const s of await off.subUrls(e)) {
    p.urls.push(s.url);
    const tm = document.createElement('track');
    Object.assign(tm, { kind: 'subtitles', src: s.url, label: s.label || s.lang || t('Undertext'), srclang: (s.lang || '').slice(0, 3) });
    if (e.defSub && s.id === e.defSub) tm.default = true;
    media.append(tm);
  }
  const start = startOf(e);
  if (start) media.addEventListener('loadedmetadata', () => { media.currentTime = start; }, { once: true });
  p.at = () => ({ pos: media.currentTime, dur: isFinite(media.duration) ? media.duration : e.duration });
  const seek = (s) => { media.currentTime = Math.max(0, Math.min(s, (media.duration || e.duration || s) - 0.5)); };
  setSession(p, { play: () => media.play().catch(() => {}), pause: () => media.pause(), seekto: (d) => seek(d.seekTime),
    seekbackward: () => seek(media.currentTime - 10), seekforward: () => seek(media.currentTime + 10) },
  { title: titleOf(e), artist: e.kind === 'episode' ? e.show?.title || '' : e.sub || '' });
  const save = saver(p, () => media.currentTime);
  media.addEventListener('ended', () => {
    p.ended = true; save(true, true);
    // Nästa nedladdade avsnitt i samma serie
    const next = e.kind === 'episode' && off.list().filter(x => x.kind === 'episode' && x.state === 'done' && (x.show?.id ?? x.sub) === (e.show?.id ?? e.sub))
      .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0))
      .find(x => (x.season ?? 0) > (e.season ?? 0) || ((x.season ?? 0) === (e.season ?? 0) && (x.episode ?? 0) > (e.episode ?? 0)));
    if (next) { toast(t('Nästa: {next}', { next: titleOf(next) })); openPlayer(next); }
  });
}
async function playBook(p) {
  const { e, media, el } = p;
  const cover = await off.posterUrl(e);
  if (cover) { p.urls.push(cover); const img = el.querySelector('#dlcover'); img.src = cover; img.hidden = false; }
  const parts = e.parts;
  const posNow = () => (parts[p.part]?.offset || 0) + (media.currentTime || 0);
  const load = async (pos) => {
    let i = parts.findIndex((x, j) => pos < (x.offset || 0) + (x.duration || 0) || j === parts.length - 1);
    if (i < 0) i = 0;
    p.part = i;
    media.src = await blobUrl(p, i);
    const at = Math.max(0, pos - (parts[i].offset || 0));
    media.addEventListener('loadedmetadata', () => { if (at > 0.5) media.currentTime = at; media.playbackRate = +(el.querySelector('#dlspeed')?.value || e.speed || 1); }, { once: true });
  };
  const ch = e.chapters?.length ? e.chapters : parts.map((x, i) => ({ title: t('Del {v}', { v: i + 1 }), start: x.offset || 0, end: (x.offset || 0) + (x.duration || 0) }));
  el.querySelector('#dltracks').innerHTML = ch.map((c, i) => `<li><button class="ghost small" data-ch="${i}">${esc(c.title || t('Kapitel {v}', { v: i + 1 }))} <span class="muted">${fmtTime(c.start)}</span></button></li>`).join('');
  el.querySelectorAll('[data-ch]').forEach(b => b.onclick = () => load(ch[+b.dataset.ch].start + 0.01).then(() => media.play().catch(() => {})));
  el.querySelector('#dlspeed').onchange = (ev) => { media.playbackRate = +ev.target.value; };
  const save = saver(p, posNow);
  // Låsskärmen visar hela boken; sovtimerns "när kapitlet tar slut" räknas till kapitlets slut
  p.at = () => ({ pos: posNow(), dur: e.duration || 0 });
  const chAt = (pos) => { let i = 0; ch.forEach((c, j) => { if ((c.start || 0) <= pos + 0.5) i = j; }); return i; };
  const sleepAt = () => { const pos = posNow(), c = ch[chAt(pos)]; return { pos, dur: Math.min(e.duration || Infinity, c?.end || Infinity) }; };
  p.sleepAt = sleepAt;
  const seek = async (pos) => {
    pos = Math.max(0, Math.min(pos, (e.duration || pos + 1) - 0.5));
    const pt = parts[p.part], off0 = pt?.offset || 0;
    if (pt && pos >= off0 && pos < off0 + (pt.duration || 0)) media.currentTime = pos - off0;
    else { const was = !media.paused; await load(pos); if (was) media.play().catch(() => {}); }
  };
  const back = 15, fwd = 30;
  setSession(p, { play: () => media.play().catch(() => {}), pause: () => media.pause(), seekto: (d) => seek(d.seekTime),
    seekbackward: () => seek(posNow() - back), seekforward: () => seek(posNow() + fwd),
    // Nästa/föregående: kapitlen (föregående börjar om kapitlet om det spelat mer än 3 s)
    nexttrack: () => { const i = chAt(posNow()); if (i < ch.length - 1) seek(ch[i + 1].start + 0.01); },
    previoustrack: () => { const pos = posNow(), i = chAt(pos); seek(pos - (ch[i]?.start || 0) > 3 || i === 0 ? (ch[i]?.start || 0) + 0.01 : ch[i - 1].start + 0.01); } },
  { title: e.title, artist: e.sub || '', cover });
  media.addEventListener('ended', async () => {
    if (sleepStopsNext() && sleepAt().dur - posNow() < 1) { setSleep(0); toast(t('Sovtimern pausade uppspelningen')); return; }
    if (p.part < parts.length - 1) { await load((parts[p.part + 1].offset || 0) + 0.01); media.play().catch(() => {}); }
    else { p.ended = true; save(true, true); }
  });
  await load(startOf(e));
}
async function playAlbum(p) {
  const { e, media, el } = p;
  const cover = await off.posterUrl(e);
  if (cover) { p.urls.push(cover); const img = el.querySelector('#dlcover'); img.src = cover; img.hidden = false; }
  const list = el.querySelector('#dltracks');
  // Spellistor: låtarna som sparades (gone = gick inte att spara), med artisten; album: spårnumret
  const pl = e.kind === 'playlist', order = e.parts.flatMap((x, i) => x.gone || (pl && !x.done) ? [] : [i]);
  if (!order.length) throw new Error(t('Inga låtar är sparade'));
  list.innerHTML = order.map(i => { const x = e.parts[i]; return `<li><button class="ghost small" data-t="${i}" aria-current="false">${!pl && x.track ? `<span class="muted">${+x.track}.</span> ` : ''}${esc(x.title)}${pl && x.artist ? ` <span class="muted">· ${esc(x.artist)}</span>` : ''} <span class="muted">${fmtTime(x.duration || 0)}</span></button></li>`; }).join('');
  const step = (d) => order[order.indexOf(p.part) + d];
  let urlNow = null, seq = 0;
  const meta = (i) => ({ title: e.parts[i]?.title || '', artist: e.parts[i]?.artist || e.sub || '', album: pl ? e.parts[i]?.album || e.title : e.title, cover });
  const play = async (i) => {
    const my = ++seq;
    p.part = i; p.listened = false;
    const u = await blobUrl(p, i);
    if (my !== seq || P !== p) return; // ett senare val har hunnit före
    if (urlNow) { URL.revokeObjectURL(urlNow); p.urls = p.urls.filter(x => x !== urlNow); }
    media.src = urlNow = u;
    list.querySelectorAll('[data-t]').forEach(b => b.setAttribute('aria-current', String(+b.dataset.t === i)));
    setSession(p, p.h, meta(i));
    media.play().catch(() => {});
  };
  // Låten räknas som lyssnad när den börjar spela (som /played i musikfältet och apparna), med sin starttid
  media.addEventListener('playing', () => {
    if (p.listened || P !== p) return;
    p.listened = true;
    const id = e.parts[p.part]?.id;
    if (id) off.noteListen(id, Date.now() - (media.currentTime || 0) * 1000);
  });
  p.at = () => ({ pos: media.currentTime || 0, dur: e.parts[p.part]?.duration || (isFinite(media.duration) ? media.duration : 0) });
  const seek = (s) => { media.currentTime = Math.max(0, Math.min(s, (p.at().dur || s + 1) - 0.5)); };
  setSession(p, { play: () => media.play().catch(() => {}), pause: () => media.pause(), seekto: (d) => seek(d.seekTime),
    seekbackward: () => seek(media.currentTime - 10), seekforward: () => seek(media.currentTime + 10),
    nexttrack: () => { if (step(1) != null) play(step(1)); },
    // Föregående: början av låten om den spelat mer än 3 s (eller är den första), annars låten före
    previoustrack: () => { if (media.currentTime > 3 || step(-1) == null) seek(0); else play(step(-1)); } }, meta(order[0]));
  list.querySelectorAll('[data-t]').forEach(b => b.onclick = () => play(+b.dataset.t));
  media.addEventListener('ended', () => {
    // Sovtimern "när låten tar slut": nästa låt startar inte
    if (sleepStopsNext()) { setSleep(0); toast(t('Sovtimern pausade uppspelningen')); return; }
    if (step(1) != null) play(step(1));
  });
  await play(order[0]);
}
