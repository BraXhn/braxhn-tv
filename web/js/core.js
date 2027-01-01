// Kärnan i webbklienten: DOM-hjälpare, esc(), lagring, inloggningsläge, navigeringsgeneration med later()/onLeave(),
// api(), toast och formatering. Importerar inget – därför säker att använda när andra moduler utvärderas.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
// Utan DOM (Node-testerna importerar rena moduler som player/autoskip.js, som använder t()): main blir null
export const main = globalThis.document ? $('#main') : null;
/** TMDB-bildadress → samma bild via servern (/api/tmdbimg), så att webbläsaren inte kontaktar TMDB (CSP spärrar det) */
export const tmdbImg = (u) => typeof u === 'string' ? u.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/([a-z0-9]+)\/([A-Za-z0-9_-]+\.(?:jpg|jpeg|png|svg|webp))$/, '/api/tmdbimg/$1/$2') : u;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const store = {
  get(k, d) { try { const v = localStorage.getItem('braxhn-tv.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('braxhn-tv.' + k, JSON.stringify(v)); } catch {} }
};
// ---------- språk (i18n) ----------
// Svenska är källspråket: den svenska texten ÄR nyckeln, t('Spela') ger 'Spela' på svenska. På engelska läser
// servern in katalogen web/i18n/en.js (self.BX_I18N) som ett vanligt skript före modulerna, och index.html får
// <html lang="en"> – se server/http/static.js. Saknas en översättning visas den svenska texten.
// Variabler: t('Visa {n} titlar', { n }). Text i HTML-mallar är HTML (värdena escapas av anroparen som förut).
// Byte av språk laddar om sidan (setLang) – därför får t() användas även när moduler utvärderas.
const CAT = (globalThis.document?.documentElement.lang === 'en' && globalThis.BX_I18N) || null;
/** Valt språk ('sv' | 'en') och locale för Intl (datum, tid, tal) */
export const lang = CAT ? 'en' : 'sv';
// Engelska: webbläsarens egen engelska variant (en-US ger 12-timmarsklocka och månad först, en-AU/en-IE … sina format),
// annars en-GB (24 timmar, dag först – närmast svenskan).
export const locale = CAT ? englishLocale(globalThis.navigator?.languages || [globalThis.navigator?.language]) : 'sv-SE';
function englishLocale(list) {
  for (const x of list || []) {
    if (!/^en(-[a-z]{2,3})?$/i.test(String(x || ''))) continue;
    try { if (Intl.DateTimeFormat.supportedLocalesOf([x]).length && x.includes('-')) return Intl.getCanonicalLocales(x)[0]; } catch {}
  }
  return 'en-GB';
}
const fill = (s, v) => v ? s.replace(/\{(\w+)\}/g, (m, k) => k in v ? String(v[k]) : m) : s;
/** Översätter en svensk text (nyckeln) – blanktecken först och sist behålls utanför översättningen */
export function t(s, v) {
  if (CAT && typeof s === 'string') {
    let r = CAT[s];
    if (r == null && /^\s|\s$/.test(s)) { const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); if (CAT[m[2]] != null) r = m[1] + CAT[m[2]] + m[3]; }
    if (typeof r === 'string') s = r;
  }
  return fill(s, v);
}
/** Plural: tn(n, '{n} titel', '{n} titlar') – formen väljs med Intl.PluralRules för valt språk, {n} fylls i */
export function tn(n, one, other, v) {
  let k;
  try { k = new Intl.PluralRules(locale).select(n); } catch { k = n === 1 ? 'one' : 'other'; }
  return t(k === 'one' ? one : other, { n: Number(n).toLocaleString(locale), ...v });
}
/** Talet med tusentalsavgränsare för valt språk */
export const fmtNum = (n, o) => Number(n).toLocaleString(locale, o);
// Kakan bxlang: språket för inloggningssidan på den här enheten (servern läser den när ingen är inloggad)
export function rememberLang(l) { try { document.cookie = `bxlang=${l === 'en' ? 'en' : 'sv'}; path=/; max-age=31536000; SameSite=Lax`; } catch {} }
/** Byter språk för profilen (sparas på servern) och laddar om sidan */
export async function setLang(l, { save = true } = {}) {
  if (save) await api('/me/lang', { method: 'PUT', body: { lang: l } });
  rememberLang(l);
  if (l !== lang) location.reload();
}
/** Webbläsarens språk bland dem som finns – förval vid första besöket: nordiska språk → svenska, engelska och alla
 *  andra språk → engelska (samma regel som acceptLang i server/http/router.js); inget språk alls → svenska */
export function browserLang() {
  const list = (navigator.languages || [navigator.language || '']).filter(Boolean);
  for (const x of list) {
    if (/^(sv|nb|nn|no|da)\b/i.test(x)) return 'sv';
    if (/^en\b/i.test(x)) return 'en';
  }
  return list.length ? 'en' : 'sv';
}

export let me = null, libs = [], status = {};
// Inloggningsläget sätts av router.js (importerade bindningar är skrivskyddade i andra moduler)
export function setLogin(st) { status = st; me = st.user; }
export function setMe(u) { me = u; }
export function setLibs(l) { libs = l; }
// Navigering: varje route() får en ny generation. Anrop och timers från en gammal vy avbryts.
export let routeGen = 0;
export const nextRoute = () => ++routeGen;
export const leaveFns = new Set();
export const onLeave = (fn) => { leaveFns.add(fn); return fn; };
// setTimeout knuten till vyn: körs bara om man är kvar, rensas när man lämnar. Returnerar en avbrytfunktion.
export function later(fn, ms) {
  const g = routeGen;
  const cancel = () => { clearTimeout(t); leaveFns.delete(cancel); };
  const t = setTimeout(() => {
    leaveFns.delete(cancel);
    if (g !== routeGen) return;
    const r = fn();
    if (r && r.catch) r.catch(e => { if (!e?.aborted) console.warn(e); });
  }, ms);
  leaveFns.add(cancel);
  return cancel;
}
const abortErr = () => Object.assign(new Error(''), { aborted: true });
globalThis.window?.addEventListener('unhandledrejection', (e) => { if (e.reason?.aborted) e.preventDefault(); });
// Trasiga bilder tas bort (ersätter inline onerror, som CSP blockerar)
globalThis.document?.addEventListener('error', (e) => { if (e.target?.tagName === 'IMG' && e.target.dataset.fb) e.target.remove(); }, true);

// Sidan man var på när inloggningen gick ut – dit kommer man tillbaka efter ny inloggning
export function rememberPage() {
  try { if (location.hash && !/^#\/(login|profiles)/.test(location.hash)) sessionStorage.setItem('bx_after', location.hash); } catch {}
}
export function pageAfterLogin(fallback = '#/') {
  try { const h = sessionStorage.getItem('bx_after'); sessionStorage.removeItem('bx_after'); return h || fallback; } catch { return fallback; }
}
// 401 betyder oftast att sessionen är borta, men ett enstaka anrop kan få 401 fast kakan gäller (på väg under ett
// profilbyte i en annan flik, "Fel lösenord" i en dialog). Därför frågas /api/status först: 'ok' (samma profil), 'gone'
// (utloggad), 'other' (kakan hör till en annan profil) eller 'unknown' (inget svar). Samtidiga 401 delar på en fråga.
let authCheck = null;
export function checkSession() {
  return authCheck ||= fetch('/api/status', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : null)
    .then(st => !st ? 'unknown' : !st.user ? 'gone' : me && st.user.id !== me.id ? 'other' : 'ok')
    .catch(() => 'unknown')
    .finally(() => { authCheck = null; });
}
// Byte i fliken själv (login.js): ingen omladdning. sent = anropets profil
let selfSwitch = false;
export const switchingHere = (on) => { selfSwitch = on; };
/** En annan flik bytte profil: ladda om som den, med ett besked efteråt (router.js). true = laddar om */
export function reloadAsOther(sent = me?.id) {
  if (selfSwitch || (sent != null && me?.id !== sent)) return false;
  try { sessionStorage.setItem('bx_other', '1'); } catch {}
  location.reload();
  return true;
}
/** Utloggad på riktigt: allt stoppas (router.js stänger spelarna vid #/login) och inloggningen visas, med ett besked */
function signedOut() {
  const was = !!me; me = null; rememberPage();
  // Sparade startsidor och sökningar bort, som vid vanlig utloggning (router.js clearHomeCache): datorn kan vara någon annans nu
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('bxhome') || k.startsWith('braxhn-tv.search.recent')) localStorage.removeItem(k); } catch {}
  if (was) toast(t('Du har loggats ut. Logga in igen för att fortsätta.'), { ms: 8000 });
  location.hash = '#/login';
}
/**
 * Framsteg (film, avsnitt, ljudbok, podd, e-bok). uid = profilen som spelar: 409 = en annan flik bytte profil → omladdning
 * som den; 401 som i api(). onLost: t.ex. stoppa en spelare utanför sidan. beacon: sidan stängs. Ger svaret eller null.
 */
export async function postProgress(url, data, { beacon = false, keepalive = false, onLost } = {}) {
  if (!me) return null;
  const who = me.id, body = JSON.stringify({ ...data, uid: who });
  if (beacon && navigator.sendBeacon?.(url, new Blob([body], { type: 'application/json' }))) return null;
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: keepalive || beacon }); } catch { return null; }
  if (r.status === 401 || r.status === 409) {
    const d = await r.json().catch(() => null);
    const s = r.status === 409 ? (d?.code === 'other_profile' ? 'other' : 'ok') : await checkSession();
    if (s === 'gone' || (s === 'other' && reloadAsOther(who))) { try { onLost?.(); } catch {} if (s === 'gone') signedOut(); }
    return null;
  }
  return r.ok ? r.json().catch(() => null) : null;
}
// X-Profile = flikens profil på ändrande anrop: annan inloggad → 409 other_profile (http/router.js)
export const profileHeaders = (h = {}) => me ? { ...h, 'X-Profile': String(me.id) } : h;
export async function api(path, opts = {}) {
  // bg: true = anropet hör inte till den aktuella vyn (t.ex. spelaren) och avbryts inte vid navigering
  const { bg, ...rest } = opts;
  const gen = routeGen, who = me?.id;
  const o = { headers: {}, ...rest };
  if (o.method && o.method !== 'GET' && o.method !== 'HEAD') o.headers = profileHeaders(o.headers);
  if (o.body && typeof o.body !== 'string' && !(globalThis.Blob && o.body instanceof Blob)) { o.body = JSON.stringify(o.body); o.headers['Content-Type'] = 'application/json'; }
  let r;
  // Förhämtat vid start (start.js) – används en gång, bara för vanliga läsningar och om svaret är färskt
  // Alla skrivningar (inloggning, profilbyte …) gör förhämtningarna ogiltiga: de kan gälla fel profil.
  if (rest.method || o.body) globalThis.__early = null;
  const pre = globalThis.__early?.[path];
  if (pre) {
    delete globalThis.__early[path];
    if (Date.now() - pre.at < 15000) { r = await pre.res; if (!r?.ok) r = null; }
  }
  if (!r) try { r = await fetch('/api' + path, o); }
  catch (e) { if (e?.name === 'AbortError') throw e; throw Object.assign(new Error(t('Servern svarar inte. Kontrollera att BraXhn TV körs')), { offline: true }); }
  const data = r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => null) : await r.text();
  if (r.status === 401 && !path.startsWith('/login')) {
    const s = await checkSession();
    // Utloggad på riktigt: allt stoppas (även en film) och inloggningen visas, med ett besked om varför.
    // Kakan hör till en annan profil: ladda om som den profilen (framsteg får inte sparas på fel profil).
    if (s === 'other') { reloadAsOther(); throw abortErr(); }
    if (s === 'gone') { signedOut(); throw new Error(t('Inte inloggad')); }
    // Sessionen gäller (eller servern svarar inte just nu): bara det här anropet misslyckades
    // (servern översätter sina fel: på engelska kommer samma text som t() ger)
    if (data?.error === 'Inte inloggad' || data?.error === t('Inte inloggad')) throw Object.assign(new Error(t('Något gick fel. Försök igen.')), { status: 401 });
  }
  // En flik från före ett profilbyte (X-Profile, framstegens uid): ladda om som den nya profilen
  if (r.status === 409 && data?.code === 'other_profile') { reloadAsOther(who); throw abortErr(); }
  if (!bg && gen !== routeGen) throw abortErr(); // användaren har gått vidare – resultatet ska inte användas
  // Serverns felmeddelanden är svenska; de vanligaste översätts med katalogen (samma text som nyckel)
  // Utan meddelande från servern: ord i stället för en felkod (proxy/serverfel ger "Fel 502" annars)
  if (!r.ok) throw Object.assign(new Error(data?.error ? t(String(data.error)) : r.status >= 500 ? t('Servern kunde inte svara just nu. Försök igen om en stund.')
    : t('Fel {status}', { status: r.status })), { code: data?.code, data, status: r.status });
  return data;
}
// Rader och mappar som bara har onclick: gör dem nåbara med tangentbord och fjärrkontroll (Tab/D-pad + Enter)
export function keyClick(el) {
  el.tabIndex = 0; el.setAttribute('role', 'button');
  el.onkeydown = (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); el.click(); } };
  return el;
}
// ---------- fjärrkontroll ----------
// TV-läge: en TV-webbläsare (Google TV, Fire TV, LG, Samsung, Sony …), BraXhn TV:s Raspberry Pi-skärm (BraXhnTV-Pi)
// eller ?tv=1 i adressen (sparas, ?tv=0 tar bort).
// Pilarna styr då alltid med rumslig navigering (ui/spatial.js), fokus är tydligare och Bakåt går till förra sidan.
export const tvMode = (() => {
  const q = /[?&]tv=([01])/.exec(globalThis.location?.search || '')?.[1];
  if (q) store.set('tv', q === '1' ? 1 : null);
  return /SMART-TV|SmartTV|Tizen|Web0S|webOS|BRAVIA|\bAFT[A-Z]|Android TV|GoogleTV|CrKey|HbbTV|NetCast|Viera|AQUOS|PhilipsTV|Roku|BraXhnTV-Pi/i.test(globalThis.navigator?.userAgent || '') || store.get('tv', null) === 1;
})();
const root = globalThis.document?.documentElement; // (core.js importeras även av testerna i Node)
root?.classList.toggle('tv', tvMode);
// Rumslig navigering påslagen: alltid i TV-läge, annars från första piltrycket utan fokus (router.js)
export let spatialOn = tvMode;
export function setSpatialOn() { spatialOn = true; root?.classList.add('kbnav'); }
if (tvMode) root?.classList.add('kbnav');
// TV-webbläsare skickar ofta bara keyCode (key = "Unidentified"): Samsung Tizen och LG webOS har egna koder
const MEDIA_CODES = { 10252: 'MediaPlayPause', 415: 'MediaPlay', 19: 'MediaPause', 413: 'MediaStop', 417: 'MediaFastForward', 412: 'MediaRewind', 10233: 'MediaTrackNext', 10232: 'MediaTrackPrevious' };
/** Mediaknappens namn ('MediaPlayPause', 'MediaTrackNext' …) eller '' */
export const mediaKey = (e) => (e.key?.startsWith('Media') ? e.key : MEDIA_CODES[e.keyCode]) || '';
/** Bakåt-knappen på fjärrkontrollen (inte Escape/Backspace – dem tolkar router.js efter sammanhanget) */
export const isBackKey = (e) => e.key === 'GoBack' || e.key === 'BrowserBack' || e.key === 'Back' || e.key === 'XF86Back' || e.keyCode === 10009 || e.keyCode === 461;
/** Fält där tangenterna skriver text (pilarna flyttar markören) */
export const isTyping = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA'
  || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(el.type)));

/**
 * Kort meddelande längst ner på skärmen. Läses upp av skärmläsare (role=status, fel med role=alert).
 * @param {string} msg
 * @param {{ error?: boolean, action?: { label: string, onClick: () => void }, focus?: boolean, ms?: number }} [opts]
 *   action: en knapp i meddelandet, t.ex. { label: 'Ångra', onClick }. Meddelandet står då kvar längre.
 *   focus: med fjärrkontroll/pilar (spatialOn) får knappen fokus direkt – annars går den inte att nå med pilarna.
 *   En pil eller Bakåt lämnar meddelandet och fokus går tillbaka dit det var (t.ex. kortet bredvid det borttagna).
 */
export function toast(msg, opts = {}) {
  if (!msg) return;
  const { error = false, action = null, focus = false, ms } = opts;
  const el = $('#toast');
  clearTimeout(toast.t);
  // Dit fokus går när meddelandet göms med fokus i sig: där det var innan (står fokus redan i meddelandet, det förra)
  const inside = el.contains(document.activeElement);
  if (!inside) toast.back = document.activeElement;
  // Fel läses upp direkt (assertive), annat när skärmläsaren är klar (polite)
  el.setAttribute('role', error ? 'alert' : 'status');
  el.setAttribute('aria-live', error ? 'assertive' : 'polite');
  el.classList.toggle('err', !!error);
  const text = document.createElement('span'); text.textContent = msg;
  const refocus = () => { const b = toast.back; toast.back = null; if (b?.isConnected && b !== document.body) b.focus({ preventScroll: true }); else document.activeElement?.blur?.(); };
  // Göms med fokus i sig: fokus tillbaka först – ett inert element tappar fokus till body, och nästa pil börjar då
  // om från sidans första kort
  const hide = () => {
    clearTimeout(toast.t);
    el.onfocusout = null;
    if (el.contains(document.activeElement)) refocus();
    el.classList.remove('on'); el.inert = true;
  };
  el.replaceChildren(text);
  let b = null;
  if (action) {
    b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-act'; b.textContent = action.label;
    b.onclick = () => { hide(); action.onClick(); };
    el.append(b);
  }
  el.inert = false;
  el.classList.add('on');
  const auto = !!(b && focus && spatialOn);
  if (auto) b.focus({ preventScroll: true });
  else if (inside) refocus(); // knappen som hade fokus är borta
  const wait = ms || (auto ? 10000 : action ? 7000 : error ? 5000 : 3200);
  const arm = () => { clearTimeout(toast.t); toast.t = setTimeout(hide, wait); };
  // Står kvar medan muspekaren eller fokus är på meddelandet (hinner trycka på Ångra). Har knappen fått fokus av sig
  // själv (fjärrkontroll) går tiden ändå – då flyttas fokus tillbaka när meddelandet försvinner.
  el.onmouseenter = () => clearTimeout(toast.t);
  el.onfocusin = auto ? null : () => clearTimeout(toast.t);
  el.onmouseleave = el.onfocusout = arm;
  // Pilar (med fjärrkontroll) och Escape/Bakåt lämnar meddelandet
  el.onkeydown = (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' || (spatialOn && /^Arrow(Up|Down|Left|Right)$/.test(e.key))) { e.preventDefault(); e.stopPropagation(); hide(); }
  };
  arm();
}
/** Visar ett fel som toast (avbrutna anrop ignoreras) */
export const toastErr = (e) => { if (!e?.aborted) toast(e?.message || String(e), { error: true }); };
// Kör en asynkron händelsehanterare och visar fel som toast (avbrutna anrop ignoreras)
export const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toastErr(e); } };
// Profilfärg: bara #hex, rgb()/hsl() släpps in i style-attributet
export const safeColor = (c) => typeof c === 'string' && (/^#[0-9a-f]{3,8}$/i.test(c) || /^(rgb|hsl)a?\([0-9a-z\s.,%/+-]*\)$/i.test(c)) ? c : '';
// Påbörjad film/avsnitt: sett minst 2 minuter (korta klipp: en fjärdedel). Samma gräns som server/resume.js – servern
// skickar redan position 0 under gränsen; det här är för det webben själv vet (nedladdningar, IPTV-filmer).
export const CONTINUE_MIN = 120;
/** Positionen att fortsätta från (s): pos om titeln räknas som påbörjad, annars 0 (börja om från början) */
export const resumeAt = (pos, dur) => pos > 0 && pos >= Math.min(CONTINUE_MIN, (dur > 0 ? dur : 1e9) * 0.25) ? pos : 0;
export const fmtTime = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
};
export const fmtDur = (s) => { if (!s) return ''; const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`; };
/** Speltid (s) att visa: runtime från servern (filens längd, annars TMDB:s), annars duration (äldre server); 0 = okänd */
export const lenOf = (it) => it?.runtime || it?.duration || 0;
/** Tid kvar (s) av en påbörjad film eller ett påbörjat avsnitt, annars 0 */
export const leftOf = (it) => { const l = lenOf(it), p = it && !it.watched ? resumeAt(it.position, l) : 0; return p > 0 && l > p ? l - p : 0; };
const clockOf = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
/** Sluttiden (ms) som klockslag hh:mm (24 timmar på båda språken), med "i morgon" när den är efter midnatt:
 *  "21:47", "i morgon 00:32". Dagarna räknas i kalendern, så det stämmer även över sommartid/vintertid. */
export function endClock(ms, now = Date.now()) {
  const a = new Date(now), b = new Date(ms);
  const days = Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
  return days === 1 ? t('i morgon {time}', { time: clockOf(b) }) : clockOf(b);
}
export const fmtSize = (b) => b > 1e9 ? fmtNum(b / 1e9, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' GB' : fmtNum(b / 1e6, { maximumFractionDigits: 0 }) + ' MB';
/** Betyg med en decimal på valt språk (7,4 på svenska, 7.4 på engelska) */
export const fmtRating = (r) => fmtNum(+r || 0, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const resLabel = (h) => !h ? '' : h >= 2000 ? '4K' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h >= 560 ? '576p' : h + 'p';
export const sxe = (e) => `S${String(e.season).padStart(2, '0')}E${String(e.episode).padStart(2, '0')}`;
export function hue(str) { let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

// ---------- bilder i rätt storlek ----------
// Servern skalar bilder till några fasta bredder (?w=, server/imgsize.js) – över mobilnätet hämtas bara det som syns
export const IMG_W = [160, 240, 320, 480, 720, 1280];
/**
 * Bredden att be om för en bild som visas css pixlar bred: × skärmens pixeltäthet, men högst dprMax (2) –
 * på en telefon med 3× skärm syns ingen skillnad på ett kort, men affischen blir nästan lika stor som originalet.
 */
export function imgW(css, dprMax = 2) {
  const px = css * Math.min(globalThis.devicePixelRatio || 1, dprMax);
  return IMG_W.find(w => w >= px) || IMG_W.at(-1);
}
/** Url med ?w= för en bild som visas css pixlar bred (max = största bredd, källbilden är sällan större) */
export const imgUrl = (url, css, max = 1280, dprMax = 2) => `${url}${url.includes('?') ? '&' : '?'}w=${Math.min(imgW(css, dprMax), max)}`;
/** Bakgrundsbilden överst på titel- och samlingssidor: dämpad bakom en toning, så skärmbredd × högst 1,5 räcker */
export const heroUrl = (url) => imgUrl(url, Math.min(globalThis.innerWidth || 1280, 1920), 1280, 1.5);
/** src-attributet för en bild som visas css pixlar bred */
export const imgSrc = (url, css, max = 720) => `src="${imgUrl(url, css, max)}"`;
/** Bredden på ett runt/fyrkantigt omslag (.cover) i pixlar efter klassen: tiny/small i listor, big överst, annars ett kort */
export const coverPx = (cls = '') => /\btiny\b/.test(cls) ? 38 : /\bsmall\b/.test(cls) ? 52 : /\bbig\b/.test(cls) ? 220 : cardW() * 1.2;
/** <img> i ett omslag (.cover): lazy, i rätt storlek, och tas bort om den inte går att läsa (plattan syns då) */
export const coverImg = (url, cls = '') => `<img loading="lazy" decoding="async" ${imgSrc(url, coverPx(cls))} alt="" width="600" height="600" data-fb="1">`;
let cwCache = 0;
/** Kortbredden just nu (--cw: reglaget för kortstorlek, mindre på telefon) */
export function cardW() {
  // Läses en gång per bildruta (många kort ritas på en gång); utan layout (tester) gäller standardbredden
  if (!cwCache) {
    try { cwCache = parseFloat(getComputedStyle(main || document.documentElement).getPropertyValue('--cw')) || 0; } catch {}
    cwCache ||= 125;
    globalThis.requestAnimationFrame?.(() => { cwCache = 0; });
  }
  return cwCache;
}

// ---------- vyer ----------
export const views = {};
export const fmtDay = (d) => { const x = new Date(d + 'T12:00:00'); return isNaN(x) ? d : x.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }); };
export const fmtDate = (s) => s ? new Date(s * 1000).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' }) : '–';

// ---------- live-TV ----------
export const hhmm = (s) => new Date(s * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
export const dayName = (s) => { const d = new Date(s * 1000), n = new Date(); const diff = Math.round((new Date(d.toDateString()) - new Date(n.toDateString())) / 864e5);
  return diff === 0 ? t('Idag') : diff === 1 ? t('Imorgon') : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'short' }); };
