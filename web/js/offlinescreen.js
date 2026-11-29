// Skärmtid för det som spelas från Nedladdat i webbappen (offline.js, views/downloads.js). Servern ser inte när en
// sparad fil spelas, så webben räknar själv: en post per uppspelning { id, at, seconds, audio } som växer medan den
// spelar (en ny post efter en paus och minst varje timme). Posterna lämnas in med POST /api/screentime/offline när
// servern svarar (server/screentime.js addOffline räknar bara varje verklig sekund en gång, även om samma post skickas
// igen) och tas bort när svaret listar dem i done. Samma regler som apparna (apps/expo/src/offlinecore.ts).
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
