// Den inbyggda spelaren (mpv) i Windows-appen och på Raspberry Pi-skärmen (apps/pi): webben frågar värden om den vill
// spela filmen, hämtar en strömlänk med token och lämnar över. Medan mpv spelar sköter webben det som rör servern –
// framsteg (Fortsätt titta, historik, skärmtid), stopp och nästa avsnitt – från värdens meddelanden. Kan värden inte
// spela (av, mpv saknas, fel) spelar webbspelaren som vanligt. I en vanlig webbläsare gör modulen ingenting.
// Meddelandena är desamma för båda värdarna; bara vägen skiljer: WebView2:s postMessage i Windows-appen, och på
// Pi-skärmen agentens lokala adress (POST http://127.0.0.1:<port>/msg och händelser från /events).
// "Tittar du fortfarande?": värden skickar native-activity när någon rör tangentbord, mus eller fjärrkontroll i mpv:s
// fönster (webben ser dem inte), och nästa avsnitt som startar av sig självt räknas som i webbspelaren (nativeNext).
import { api, esc, postProgress, status, t, toast, toastErr } from '../core.js';
import { openDialog } from '../ui/dialog.js';
import { lastBandwidth, measureBandwidth, saveData } from './caps.js';
import { screenBadge, timeUp } from '../screentime.js';
import { route } from '../router.js';
import { nativeHost, nativeNext, nativePlan, nativeQuery, piPort, progressBody, skipMessage } from './nativeplan.js';

/** pid i strömlänken (just den här uppspelningen), eller '' */
const pidIn = (url) => { try { return new URL(url || '', location.origin).searchParams.get('pid') || ''; } catch { return ''; } };
let N = null;          // { id, it, nextId, autoNext, onNext } – det mpv spelar just nu
let still = null;      // { count, since } – AUTO i video.js ("Tittar du fortfarande?")
let activity = null;   // noteActivity i video.js
let waiters = [];      // svar från värden som väntas på: { type, resolve }
let listening = false;
let piEvents = null;   // EventSource mot Pi-agenten

function onMessage(m) {
  if (!m || typeof m.t !== 'string' || !m.t.startsWith('native-')) return;
  const w = waiters.find(x => x.type === m.t || (x.alt && x.alt === m.t));
  if (w) { waiters = waiters.filter(x => x !== w); w.resolve(m); return; }
  onHost(m);
}
const piBase = () => `http://127.0.0.1:${piPort()}`;
function listen() {
  if (nativeHost() === 'pi') {
    // EventSource återansluter själv om agenten startas om
    if (!piEvents || piEvents.readyState === 2) {
      piEvents = new EventSource(piBase() + '/events');
      piEvents.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch {} };
    }
    return;
  }
  if (listening) return;
  listening = true;
  window.chrome.webview.addEventListener('message', (e) => onMessage(e.data || {}));
}
function send(m) {
  if (nativeHost() === 'pi') {
    fetch(piBase() + '/msg', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m), keepalive: true }).catch(() => {});
    return;
  }
  window.chrome.webview.postMessage(m);
}
/** Svar från värden (type eller alt) – null efter ms millisekunder */
function reply(type, ms, alt) {
  return new Promise((resolve) => {
    const w = { type, alt, resolve };
    waiters.push(w);
    setTimeout(() => { if (waiters.includes(w)) { waiters = waiters.filter(x => x !== w); resolve(null); } }, ms);
  });
}

/** Spelar den inbyggda spelaren just nu? */
export const nativePlaying = () => !!N;

/**
 * Försök spela i den inbyggda spelaren (Windows-appen eller Pi-skärmen). true = den spelar (eller uppspelningen nekades av skärmtiden),
 * false = webbspelaren ska spela som vanligt.
 * o: { start, audio, version, q, cinema, sub, onNext(nextId, auto), still: { count, since }, onActivity() }
 */
export async function playNative(it, o = {}) {
  if (!nativeHost()) return false;
  listen();
  if (o.still) still = o.still;
  if (o.onActivity) activity = o.onActivity;
  // Är den inbyggda spelaren på och finns mpv? (appen svarar direkt; inget svar = äldre app eller annat fel)
  // Pi-skärmen: anslutningen till agenten öppnas nyss – svaret kan ta lite längre tid första gången
  const wait = reply('native-ready', nativeHost() === 'pi' ? 3000 : 1500);
  send({ t: 'native-check' });
  const ready = await wait;
  if (!ready?.ok) return false;
  const q = { start: o.start, audio: o.audio, version: o.version || it.version, q: o.q, cinema: o.cinema };
  // Utanför hemmet: samma mätning som webbspelaren – räcker inte uppkopplingen kodar servern om, och då spelar webben
  if (status.remote) {
    q.bw = lastBandwidth() || await Promise.race([measureBandwidth(), new Promise(r => setTimeout(() => r(0), 1500))]);
    q.save = saveData();
  }
  let pb;
  try { pb = await api(`/items/${it.id}/playback?${nativeQuery(q, ready.caps)}`, { bg: true }); }
  catch (e) {
    if (e.code === 'screen_time') { timeUp(); return true; }
    send(skipMessage(it, { reasons: [String(e.message || e)] }, { why: 'fel' }));
    return false; // webbspelaren frågar igen och visar felet
  }
  const plan = nativePlan(it, pb, { start: o.start, origin: location.origin, sub: o.sub });
  // Appen får veta varför (Om den inbyggda spelaren), t.ex. att servern valde omkodning utanför hemmet
  if (!plan.use) { send(skipMessage(it, pb, plan, q.bw)); return false; }
  send(plan.msg);
  const r = await reply('native-started', 20000, 'native-failed'); // mpv svarar när första bilden visas (via reläet kan det ta en stund)
  if (r?.t !== 'native-started' || r.id !== it.id) {
    if (!r) send({ t: 'native-stop', id: it.id });
    return false;
  }
  N = { id: it.id, it, pid: pidIn(pb.url), duration: plan.msg.duration, nextId: plan.msg.nextId, autoNext: plan.msg.autoNext, autoNextInfo: pb.autoNext || null, onNext: o.onNext, lastPos: o.start || 0 };
  return true;
}

/** Stoppar den inbyggda spelaren (t.ex. när en vuxen stoppar uppspelningen) */
export function stopNative() {
  if (N) send({ t: 'native-stop', id: N.id });
}

function sendProgress(pos, final = false) {
  const cur = N; if (!cur || !(pos >= 1)) return;
  // Profilen byttes i en annan flik eller utloggad (postProgress i core.js): mpv spelar utanför sidan och stoppas först
  postProgress(`/api/items/${cur.id}/progress`, { ...JSON.parse(progressBody(pos, cur.duration)), ...(cur.it?.shuffle ? { shuffle: true } : {}) }, { beacon: final, onLost: () => { if (N === cur) { stopNative(); N = null; } } })
    .then(d => {
      if (!d) return;
      if (d.screenTime) screenBadge(d.screenTime);
      if (d.stop && N === cur) {
        stopNative();
        if (d.screenTime && !d.screenTime.allowed) timeUp();
        else toast(t('Uppspelningen stoppades av administratören'));
      }
    });
}

function finish(pos) {
  const cur = N; if (!cur) return;
  sendProgress(pos, true);
  N = null;
  // pid (strömlänken, även direktuppspelning): bara mpv:s egen uppspelning – inte samma titel på en annan enhet
  fetch(`/api/stream/${cur.id}/stop${cur.pid ? '?pid=' + cur.pid : ''}`, { method: 'POST', keepalive: true }).catch(() => {});
}

/** Aktivitet i mpv:s fönster nollställer räkningen. Äldre appar skickar den inte. */
function onActivity() { activity?.(); }

/**
 * Nästa avsnitt från mpv (native-ended eller native-next): starta det, eller fråga "Tittar du fortfarande?" när det
 * skulle ha startat av sig självt för många gånger i rad – då stängs mpv och frågan visas på sidan.
 */
function toNext(kind, m) {
  const { it, nextId, autoNextInfo, autoNext, onNext } = N;
  const pos = +m.pos || 0;
  finish(pos);
  // Äldre server utan autoNext i /playback: autoNext (bara enabled) som förut
  const r = nativeNext(kind, { nextId: onNext ? nextId : null, autoNext: autoNextInfo || { enabled: autoNext }, auto: !!m.auto, still: still || {} });
  if (r.act === 'next') { onNext(nextId, r.auto); return; }
  send({ t: 'native-stop', id: m.id });
  route();
  if (r.act === 'ask') askStill(it, nextId, onNext);
}

/** "Tittar du fortfarande?" på sidan: Fortsätt titta startar nästa avsnitt (och nollställer räkningen), Stäng stänger */
function askStill(it, nextId, onNext) {
  const ne = it?.nextEpisode;
  const num = ne && ne.season != null && ne.episode != null ? t('S{season} · A{episode}', { season: ne.season, episode: ne.episode }) : '';
  const what = ne ? [num, ne.title].filter(Boolean).join(' – ') : '';
  const d = openDialog({
    title: t('Tittar du fortfarande?'),
    body: `<p>${esc(t('Nästa avsnitt startar inte förrän du svarar.'))}</p>${what ? `<p class="muted">${esc(what)}</p>` : ''}`,
    actions: [
      { label: t('Fortsätt titta'), kind: 'primary', onClick: () => { onActivity(); onNext(nextId, false); } },
      { label: t('Stäng'), kind: 'ghost', onClick: () => { onActivity(); } }
    ]
  });
  d.$('.dlg-actions .primary')?.focus(); // som webbspelarens kort: Fortsätt titta har fokus
}

function onHost(m) {
  if (m.t === 'native-activity') { if (N && m.id === N.id) onActivity(); return; }
  if (!N || m.id !== N.id) return;
  const pos = +m.pos || 0;
  switch (m.t) {
    case 'native-progress': N.lastPos = pos; sendProgress(pos); break;
    // Filmen eller avsnittet tog slut: nästa avsnitt om kontot vill det (eller frågan), annars tillbaka till sidan
    case 'native-ended': toNext('ended', m); break;
    // auto: appens nedräkning på kortet med nästa avsnitt (äldre appar skickar inte auto – räknas som ett tryck)
    case 'native-next': toNext('next', m); break;
    // replaced: en annan titel startades i den inbyggda spelaren – sidan ritas inte om
    case 'native-closed': finish(pos); if (!m.replaced) route(); break;
    case 'native-failed': {
      // mpv kunde inte spela filen efter starten – eller användaren valde webbspelaren (user): den tar över där den var
      const { it } = N;
      finish(pos);
      if (!m.user) toast(t('Den inbyggda spelaren kunde inte spela filmen – webbspelaren tar över'));
      import('./video.js').then(v => v.play(it.id, pos, { noNative: true, noCinema: true })).catch(toastErr);
      break;
    }
  }
}
