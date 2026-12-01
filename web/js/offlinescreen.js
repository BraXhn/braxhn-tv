// Skärmtid och lyssningar (längst ner) för det som spelas från Nedladdat i webbappen (offline.js, views/downloads.js). Servern ser inte när en
// sparad fil spelas, så webben räknar själv: en post per uppspelning { id, at, seconds, audio } som växer medan den
// spelar (en ny post efter en paus och minst varje timme). Posterna lämnas in med POST /api/screentime/offline när
// servern svarar (server/screentime.js addOffline räknar bara varje verklig sekund en gång, även om samma post skickas
// igen) och tas bort när svaret listar dem i done. Samma regler som apparna (apps/expo/src/offlinecore.ts).
// Utan kontakt med servern följer Nedladdat den senaste statusen (GET /api/screentime, sparad i dl.last) minus det som
// spelats här och inte lämnats in (gate, som screenGate i apparna).
// Rena funktioner utan import, så att de kan testas i Node (test/screentime-nedladdning.test.js).

/** Högst så här mycket räknas per gång (som serverns glapp), så lång blir en post högst, högst så många per anrop
 *  och så många dagar sparas en post (servern tar inte emot äldre) */
export const GAP = 45, PLAY_MAX = 3600, SEND_MAX = 200, KEEP_DAYS = 60;

let seq = 0;
const newId = (at) => `w${at.toString(36)}-${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Läser sparade poster (localStorage) – skräp och halva poster tas bort */
export function readPlays(raw) {
  return (Array.isArray(raw) ? raw : []).filter(p => p && typeof p.id === 'string' && Number.isFinite(p.at) && Number.isFinite(p.seconds) && p.seconds > 0)
    .map(p => ({ id: p.id, at: p.at, seconds: p.seconds, audio: !!p.audio, ...(Number.isFinite(p.sent) && p.sent > 0 ? { sent: p.sent } : {}) }));
}

/**
 * Lägger till spelad tid som slutar vid endMs (högst 45 s per gång). Hänger tiden ihop med förra posten (samma slag,
 * inom 3 s) växer den, annars börjar en ny. Returnerar en ny lista.
 */
export function addTime(plays, endMs, seconds, audio = false, id) {
  if (!(seconds > 0)) return plays;
  const end = Math.round(endMs / 1000), start = end - Math.round(Math.min(GAP, seconds));
  if (end <= start) return plays;
  const out = readPlays(plays).filter(p => p.at > end - KEEP_DAYS * 86400);
  const i = out.length - 1, last = out[i];
  if (last && last.audio === !!audio && Math.abs(start - (last.at + last.seconds)) <= 3 && end - last.at <= PLAY_MAX) out[i] = { ...last, seconds: end - last.at };
  else out.push({ id: id || newId(start), at: start, seconds: end - start, audio: !!audio });
  return out;
}

/** Kroppen i POST /api/screentime/offline (högst 200 poster – resten nästa gång), eller null när inget väntar */
export function requestBody(plays, device) {
  const sent = readPlays(plays).slice(0, SEND_MAX);
  if (!sent.length) return null;
  return { device, entries: sent.map(p => ({ id: p.id, at: p.at, seconds: p.seconds, audio: p.audio })) };
}

/**
 * Svaret: posterna i done tas bort – utom en post som vuxit sedan den skickades (den spelar fortfarande): den finns
 * kvar och markeras med hur mycket servern redan har. sent = entries ur requestBody.
 */
export function ack(plays, sent, done) {
  const ok = new Set(Array.isArray(done) ? done.map(String) : []);
  const was = new Map((sent || []).map(p => [p.id, p.seconds]));
  return readPlays(plays).flatMap(p => {
    if (!ok.has(p.id) || !was.has(p.id)) return [p];
    const s = was.get(p.id);
    return p.seconds <= s ? [] : [{ ...p, sent: Math.max(p.sent || 0, s) }];
  });
}

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toMin = (s) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
/** Sluttiden i minuter: "24:00" (servern) och "00:00" (äldre servrar, en regel "till 00:00") är midnatt i slutet av dagen */
const endMin = (s) => { if (String(s ?? '') === '24:00') return 1440; const m = toMin(s); return m === 0 ? 1440 : m; };
const hhmm = (m) => m >= 1440 ? '24:00' : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
/** Sekunder i riktig tid från nowMs till klockslaget min (1440 = midnatt) days dagar fram: när klockan ställs om
 *  (29 mars, 25 oktober) är 01:30 → 04:00 1,5 respektive 3,5 timmar, som i apparna (OfflineCore.kt, OfflineCore.swift) */
const secondsTo = (d, days, min) => Math.max(0, Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, min).getTime() - d.getTime()) / 1000));

/** Sekunder som spelats här och som servern inte har, den dag nowMs är (posterna delas vid midnatt; ljud bara när regeln gäller ljud) */
export function offlineSeconds(status, plays, nowMs) {
  const d = new Date(nowMs);
  const from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() / 1000;
  const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() / 1000;
  let sum = 0;
  for (const p of readPlays(plays)) {
    if (p.audio && !status?.audio) continue;
    sum += Math.max(0, Math.min(to, p.at + p.seconds) - Math.max(from, p.at + (p.sent || 0)));
  }
  return sum;
}

/**
 * Regeln { daily, from, until } som gäller dagen d. Statusens egen dag (same): statusens (sluttiden med dagens extra
 * tid). En annan dag: veckodagens regel ur week (index 0 = söndag, som Date.getDay och servern). Äldre servrar utan
 * week: statusens regel utan extra tid.
 */
export function dayRule(s, d, same) {
  if (same) return { daily: s.daily ?? null, from: s.from ?? null, until: s.until ?? null };
  const w = Array.isArray(s.week) && s.week.length === 7 ? s.week[d.getDay()] : null;
  if (w && typeof w === 'object') return { daily: Number.isFinite(w.daily) ? w.daily : null, from: w.from ?? null, until: w.until ?? null };
  const u = endMin(s.until);
  return { daily: s.daily ?? null, from: s.from ?? null, until: u == null ? null : hhmm(Math.max(0, u - (s.extra || 0))) };
}

/**
 * Får profilen spela nu, utan kontakt med servern? status = senaste svaret från /api/screentime (null eller utan
 * limited = ingen skärmtid: alltid ja), plays = posterna som inte lämnats in, extra = sekunder som spelats men inte
 * sparats än. Samma dag som statusen gäller dess tid kvar och klockslag (med extra tid); en ny dag den veckodagens
 * regel (dayRule) utan extra tid. Returnerar { allowed, left (sekunder, null = ingen gräns), reason: 'limit' |
 * 'window' | null, from, to } – from/to är klockslagen för meddelandet.
 */
export function gate(status, plays, nowMs = Date.now(), audio = false, extra = 0) {
  const ok = { allowed: true, left: null, reason: null, from: null, to: null };
  const s = status;
  if (!s || typeof s !== 'object' || !s.limited || (audio && !s.audio)) return ok;
  const d = new Date(nowMs), same = s.day === localDay(d), r = dayRule(s, d, same);
  const off = offlineSeconds(s, plays, nowMs) + Math.max(0, extra || 0);
  const remaining = same ? (s.remaining == null ? null : s.remaining - off) : r.daily == null ? null : r.daily * 60 - off;
  const from = toMin(r.from), until = endMin(r.until);
  const nowMin = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  let inWindow = true, windowLeft = null;
  if (from != null || until != null) {
    const f = from ?? 0, e = until ?? 1440;
    if (f <= e) { inWindow = nowMin >= f && nowMin < e; if (inWindow && until != null) windowLeft = secondsTo(d, 0, e); }
    else { inWindow = nowMin >= f || nowMin < e; if (inWindow && until != null) windowLeft = secondsTo(d, nowMin >= f ? 1 : 0, e); }
  }
  if (remaining != null && remaining <= 0) return { ...ok, allowed: false, left: 0, reason: 'limit' };
  if (!inWindow) return { ...ok, allowed: false, left: 0, reason: 'window', from: from != null ? r.from : null, to: until != null ? hhmm(until) : null };
  const left = remaining == null ? windowLeft : windowLeft == null ? Math.round(remaining) : Math.min(Math.round(remaining), windowLeft);
  return { ...ok, left };
}

// ---------- lyssningar på nedladdad musik ----------
// Servern ser inte när en sparad låt spelas, så en lyssning { id, at } (låtens id, när den startade i Unix-sekunder)
// sparas här (store 'dlpl.<profil-id>' i offline.js) och lämnas in med POST /api/music/plays när servern svarar. Samma
// regler som apparna (ListenLog i apps/apple/Shared/MusicOfflineCore.swift, addListen i apps/expo/src/offlinecore.ts):
// samma låt igen inom 30 s räknas en gång, högst 2000 väntar, högst 200 per anrop, och äldre än 60 dygn tas bort
// (servern tar inte emot dem).

/** Samma låt igen inom så många sekunder räknas en gång; högst så många lyssningar väntar */
export const LISTEN_SAME = 30, LISTEN_KEEP = 2000;

/** Läser sparade lyssningar (localStorage) – skräp och för gamla tas bort */
export function readListens(raw, nowSec = Date.now() / 1000) {
  return (Array.isArray(raw) ? raw : []).filter(x => x && Number.isSafeInteger(x.id) && x.id > 0 && Number.isFinite(x.at) && x.at > nowSec - KEEP_DAYS * 86400)
    .map(x => ({ id: x.id, at: Math.floor(x.at) })).slice(-LISTEN_KEEP);
}
/** En lyssning till (at i Unix-sekunder). Returnerar en ny lista. */
export function addListen(list, id, at) {
  const l = readListens(list, at), tid = Math.floor(+id), ts = Math.floor(+at);
  if (!(tid > 0) || !(ts > 0)) return l;
  if (l.some(x => x.id === tid && Math.abs(x.at - ts) < LISTEN_SAME)) return l;
  return [...l, { id: tid, at: ts }].slice(-LISTEN_KEEP);
}
/** Kroppen i POST /api/music/plays (de äldsta först, högst 200 – resten nästa gång), eller null när inget väntar */
export function listenBody(list, nowSec = Date.now() / 1000) {
  const plays = readListens(list, nowSec).slice(0, SEND_MAX);
  return plays.length ? { plays } : null;
}
/** Svaret 2xx: det som skickades tas bort (servern räknar inte samma lyssning två gånger). Nya under tiden ligger kvar. */
export function ackListens(list, sent, nowSec = Date.now() / 1000) {
  const gone = new Set((sent || []).map(x => x.id + ':' + x.at));
  return readListens(list, nowSec).filter(x => !gone.has(x.id + ':' + x.at));
}
