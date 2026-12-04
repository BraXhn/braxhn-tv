// Nedladdningsstatus från Radarr/Sonarr (och Lidarr): rena funktioner utan nät och databas.
// Tolkar en post ur *arr:s kö (/api/v3/queue, Lidarr /api/v1/queue) och slår ihop den med titelns egna uppgifter
// (har fil, antal avsnitt/spår) till en enkel status som webben visar på önskningarna.
//
// Tillstånd (state):
//   searching   letar efter en release (sökkommandot pågår eller titeln lades till nyss)
//   queued      hittad och skickad till nedladdningsprogrammet, väntar på sin tur
//   downloading laddas ner (percent, eta i sekunder)
//   paused      pausad i nedladdningsprogrammet
//   importing   nedladdad – flyttas in i biblioteket (eller *arr har filen och biblioteket skannas)
//   notFound    ingen release hittad än – *arr letar vidare (RSS och nya sökningar)
//   unreleased  inte utgiven än (filmen är inte släppt, inga avsnitt har sänts)
//   error       fel (error = kort text från *arr)
//   gone        titeln finns inte längre i *arr
//   available   finns i biblioteket

const num = (v) => (Number.isFinite(+v) ? +v : 0);

/** "1.02:03:04" eller "00:12:34" (TimeSpan från .NET) → sekunder, null om okänd */
export function parseTimeleft(s) {
  const m = /^(?:(\d+)\.)?(\d{1,2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(String(s || '').trim());
  return m ? num(m[1]) * 86400 + num(m[2]) * 3600 + num(m[3]) * 60 + num(m[4]) : null;
}

/** Första begripliga felraden i en köpost (errorMessage, annars statusMessages), högst 160 tecken */
export function errorText(rec) {
  const msgs = (Array.isArray(rec?.statusMessages) ? rec.statusMessages : []).flatMap(m => (Array.isArray(m?.messages) && m.messages.length ? m.messages : [m?.title])).filter(Boolean);
  const s = String(rec?.errorMessage || msgs[0] || '').replace(/\s+/g, ' ').trim();
  return s ? (s.length > 160 ? s.slice(0, 157) + '…' : s) : null;
}

/**
 * En post ur kön → { state, percent, eta, size, left, error, warning, reason }.
 * percent 0–100 (100 först när allt är hämtat), eta i sekunder (null om okänd), error/warning: kort text från *arr
 * (engelska, som *arr skriver den). reason: 'client' = nedladdningsprogrammet (t.ex. qBittorrent) svarar inte.
 */
export function entryStatus(rec, now = Date.now()) {
  const size = num(rec?.size), left = Math.max(0, Math.min(size, num(rec?.sizeleft)));
  const percent = size > 0 ? Math.max(0, Math.min(100, Math.floor((size - left) / size * 100))) : 0;
  const status = String(rec?.status || '').toLowerCase();
  const tstatus = String(rec?.trackedDownloadStatus || '').toLowerCase();
  const tstate = String(rec?.trackedDownloadState || '').toLowerCase();
  let state = 'queued', error = null, warning = null, reason = null;
  if (tstate === 'importing' || tstate === 'importpending' || tstate === 'imported') state = 'importing';
  else if (tstate === 'importblocked' || tstate === 'failedpending' || tstate === 'failed' || status === 'failed' || tstatus === 'error') { state = 'error'; error = errorText(rec); }
  else if (status === 'downloadclientunavailable') { state = 'error'; reason = 'client'; }
  else if (status === 'completed') state = 'importing';
  else if (status === 'paused') state = 'paused';
  else if (status === 'downloading' || status === 'warning') state = 'downloading';
  if (state === 'downloading' && (status === 'warning' || tstatus === 'warning')) warning = errorText(rec);
  let eta = null;
  if (state === 'downloading') {
    const at = Date.parse(rec?.estimatedCompletionTime || '');
    eta = Number.isFinite(at) && at > now ? Math.round((at - now) / 1000) : parseTimeleft(rec?.timeleft);
  }
  return { state, percent: state === 'importing' ? 100 : percent, eta, size, left: state === 'importing' ? 0 : left, error, warning, reason };
}

// Vilket tillstånd som "syns" när flera poster slås ihop: fel först, sedan det som händer just nu
const RANK = ['error', 'downloading', 'importing', 'paused', 'queued'];

/** Flera köposter (avsnitt i en säsong, spår på ett album) → en sammanfattning med antal per tillstånd */
export function combine(entries) {
  const list = (entries || []).filter(Boolean);
  if (!list.length) return null;
  const counts = { error: 0, downloading: 0, importing: 0, paused: 0, queued: 0 };
  for (const e of list) counts[e.state] = (counts[e.state] || 0) + 1;
  const state = RANK.find(s => counts[s]) || 'queued';
  const size = list.reduce((a, e) => a + e.size, 0), left = list.reduce((a, e) => a + e.left, 0);
  const percent = size > 0 ? Math.max(0, Math.min(100, Math.floor((size - left) / size * 100))) : Math.round(list.reduce((a, e) => a + e.percent, 0) / list.length);
  const etas = list.filter(e => e.eta != null).map(e => e.eta);
  return { state, percent, eta: etas.length ? Math.max(...etas) : null, size, left, counts,
    error: list.find(e => e.error)?.error || null, warning: list.find(e => e.warning)?.warning || null, reason: list.find(e => e.reason)?.reason || null };
}

/**
 * Titelns status. Allt är valfritt utom det som är känt:
 *   exists     finns i *arr (false = borttagen)
 *   inLibrary  finns i biblioteket (för serier: minst ett avsnitt)
 *   released   utgiven (filmen släppt / minst ett avsnitt sänt)
 *   have/total antal filer som finns / ska finnas (film: 0/1 eller 1/1, serie: avsnitt, album: spår)
 *   queue      köposterna för titeln (rådata ur /queue)
 *   searching  ett sökkommando för titeln pågår eller titeln skickades nyss
 * Returnerar { state, percent, eta, error, warning, reason, have, total, downloading, queued, missing }.
 */
export function itemStatus({ exists = true, inLibrary = false, released = true, have = 0, total = 1, queue = [], searching = false } = {}, now = Date.now()) {
  have = num(have); total = num(total);
  const q = combine((queue || []).map(r => entryStatus(r, now)));
  const busy = q ? q.counts.downloading + q.counts.paused + q.counts.importing : 0;
  const waiting = q ? q.counts.queued : 0;
  const base = { have, total, downloading: busy, queued: waiting, missing: Math.max(0, total - have - (queue || []).length),
    percent: q?.percent ?? null, eta: q?.eta ?? null, error: q?.error || null, warning: q?.warning || null, reason: q?.reason || null };
  if (!exists) return { ...base, state: inLibrary ? 'available' : 'gone' };
  if (q) return { ...base, state: q.state };
  if (total > 0 && have >= total) return { ...base, state: inLibrary ? 'available' : 'importing' };
  if (searching) return { ...base, state: 'searching' };
  if (!released || total <= 0) return { ...base, state: inLibrary ? 'available' : 'unreleased' };
  return { ...base, state: 'notFound' };
}

/** Pågår ett sökkommando som matchar? commands = /api/v3/command, match(body) → true för titelns kommandon */
export const isSearching = (commands, match) => (Array.isArray(commands) ? commands : [])
  .some(c => /search/i.test(String(c?.name || c?.commandName || '')) && ['queued', 'started'].includes(String(c?.status || '').toLowerCase()) && match(c?.body || {}));
