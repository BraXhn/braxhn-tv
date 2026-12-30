// Readarr (böcker): önskningar av e-böcker och ljudböcker som skickas vidare till Readarr, Readarrs webhook (direkt
// skanning av rätt bibliotek) och nedladdningsstatus ur Readarrs kö. Två valfria instanser – en för e-böcker och en för
// ljudböcker, som många familjer kör dem – med var sin adress, API-nyckel, kvalitetsprofil, metadataprofil och rotmapp.
// Byggt mot Readarrs API v1 (/api/v1). Readarr underhålls inte längre av sina utvecklare (2025); en fork med samma API
// fungerar på samma sätt eftersom bara adressen och nyckeln är inställda.
//
// Bokönskningarna ligger i en egen tabell (book_requests) med samma statusar som filmernas och seriernas (requests i
// server/arr.js): pending → approved/sent → available, eller declined/failed, med en anteckning (note).
// Webhooken använder samma nyckel och sökvägsmappning (arr_path_map/ARR_PATH_MAP) som Sonarr/Radarr.
import crypto from 'node:crypto';
import { db, get, all, run, now, getSetting } from './db.js';
import { notify } from './notify.js';
import { msg } from './i18n.js';
import { librariesWithRoots } from './libpaths.js';
import { mapPath } from './arr.js';
import { searchKey } from './searchkey.js';
import { ebookFor } from './ebooks.js';
import { libOk } from './perms.js';
import { itemStatus } from './arrqueue.js';
import { requestDone as mailRequestDone } from './email.js';
import { safeFetch } from './podcasts.js';

db.exec(`CREATE TABLE IF NOT EXISTS book_requests(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, user_name TEXT,
  format TEXT NOT NULL CHECK(format IN('ebook','audiobook')), foreign_book_id TEXT NOT NULL, foreign_author_id TEXT, title TEXT NOT NULL, author TEXT,
  year INTEGER, cover TEXT, overview TEXT, data TEXT, readarr_book_id INTEGER, files TEXT,
  status TEXT NOT NULL DEFAULT 'pending', note TEXT, created INTEGER NOT NULL, updated INTEGER);
CREATE UNIQUE INDEX IF NOT EXISTS book_requests_book ON book_requests(format, foreign_book_id);`);

export const FORMATS = ['ebook', 'audiobook'];
const NAME = { ebook: 'Readarr (e-böcker)', audiobook: 'Readarr (ljudböcker)' };
const ENV = { ebook: ['READARR_URL', 'READARR_API_KEY'], audiobook: ['READARR_AUDIO_URL', 'READARR_AUDIO_API_KEY'] };
const fmt = (f) => FORMATS.includes(f) ? f : null;

// ---------- inställningar ----------
/** Instansens inställningar: adress, nyckel, kvalitetsprofil, metadataprofil och rotmapp (0/'' = Readarrs första) */
export function conf(f) {
  const k = (n, d = '') => getSetting(`readarr_${f}_${n}`, d);
  return { url: k('url', process.env[ENV[f][0]] || ''), key: k('key', process.env[ENV[f][1]] || ''), profile: +k('profile', '0') || 0, meta: +k('meta', '0') || 0, root: k('root') };
}
export const configured = (f) => { if (!fmt(f)) return false; const c = conf(f); return !!(c.url && c.key); };
/** Formaten som har en instans */
export const formats = () => FORMATS.filter(configured);
/** Får profilen önska böcker? Önskningar påslagna, inte barnprofil och minst en instans. Returnerar formaten. */
export const requestFormats = (u) => u && u.max_age == null && getSetting('requests_enabled', '1') === '1' ? formats() : [];

async function rd(f, p, { method = 'GET', body, timeout = 20000 } = {}) {
  const c = conf(f);
  if (!c.url || !c.key) throw new Error(`${NAME[f]} är inte inställt`);
  let r;
  try {
    r = await fetch(c.url.replace(/\/+$/, '') + '/api/v1' + p, {
      method, headers: { 'X-Api-Key': c.key, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout)
    });
  } catch (e) { throw new Error(`${NAME[f]} svarar inte – kontrollera adressen (${e.cause?.code || e.name})`); }
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  if (r.status === 401) throw new Error(`${NAME[f]}: fel API-nyckel (Settings → General i Readarr)`);
  if (!r.ok) throw new Error(`${NAME[f]} ${r.status}: ${Array.isArray(j) ? j.map(e => e.errorMessage).join(', ') : j?.message || String(t).slice(0, 160)}`);
  return j;
}
const list = (x) => Array.isArray(x) ? x : Array.isArray(x?.records) ? x.records : [];

/** Anslutningstest och val för inställningssidan: version, kvalitetsprofiler, metadataprofiler och rotmappar */
export async function options(f) {
  const st = await rd(f, '/system/status');
  const [profiles, metas, roots] = await Promise.all([rd(f, '/qualityprofile'), rd(f, '/metadataprofile'), rd(f, '/rootfolder')]);
  return { app: st?.appName || 'Readarr', version: st?.version || null,
    profiles: list(profiles).map(p => ({ id: p.id, name: p.name })), metaProfiles: list(metas).map(p => ({ id: p.id, name: p.name })),
    roots: list(roots).map(r => ({ path: r.path, free: r.freeSpace ?? null })) };
}

// ---------- sökning ----------
const yearOf = (b) => { const y = parseInt(String(b.releaseDate || '').slice(0, 4)); return y > 1000 ? y : null; };
const authorOf = (b) => b.author?.authorName || b.author?.name || b.authorTitle?.replace(/\s+\S+$/, '') || null;
/** Omslagets adress hos Readarr (absolut adress eller en sökväg på instansen, t.ex. /MediaCover/…) */
function coverSrc(b) {
  const im = (b.images || []).find(i => i.coverType === 'cover') || (b.images || [])[0];
  const u = im?.remoteUrl || im?.url || b.remoteCover || null;
  return typeof u === 'string' && u.length < 1000 && (/^https?:\/\//i.test(u) || u.startsWith('/')) ? u : null;
}
// Omslag visas via servern (webbens CSP tillåter bara egna bilder, och hushållets IP-adress avslöjas inte). Bara
// adresser som en sökning eller önskan gett kan hämtas – ingen öppen proxy.
const covers = new Map(); // hash -> { src, f }
const coverKey = (src) => crypto.createHash('sha256').update(src).digest('base64url').slice(0, 22);
function coverUrl(src, f) {
  if (!src) return null;
  const h = coverKey(src);
  covers.delete(h); covers.set(h, { src, f });
  while (covers.size > 2000) covers.delete(covers.keys().next().value);
  return `/api/book-requests/cover/${h}`;
}
const imgCache = new Map(); let imgBytes = 0;
const IMG_TYPES = /^image\/(jpeg|png|webp|gif)$/;
/** Hämta ett omslag som en sökning eller en önskan gett: { buf, type } eller null */
export async function cover(h) {
  let hit = imgCache.get(h);
  if (hit) { imgCache.delete(h); imgCache.set(h, hit); return hit; }
  let ref = covers.get(h);
  if (!ref) { const r = all('SELECT cover, format FROM book_requests WHERE cover IS NOT NULL').find(x => coverKey(x.cover) === h); if (r) ref = { src: r.cover, f: r.format }; }
  if (!ref) return null;
  const rel = ref.src.startsWith('/');
  const c = rel ? conf(ref.f) : null;
  if (rel && !(c.url && c.key)) return null;
  // Relativ adress: Readarr själv (med nyckeln). Absolut adress: kommer från bokens metadata på internet – hämtas med
  // samma skydd som poddar (inga adresser i hemnätet eller på servern, varje omdirigering kontrolleras), utan nyckel.
  let r;
  if (rel) r = await fetch(c.url.replace(/\/+$/, '') + ref.src, { headers: { 'X-Api-Key': c.key }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
  else {
    try { r = (await safeFetch(ref.src, { timeout: 15000, signal: AbortSignal.timeout(20000) })).r; } catch { return null; }
  }
  const type = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!r.ok || !IMG_TYPES.test(type)) { try { rel ? await r.body?.cancel() : r.body.resume(); } catch {} return null; }
  const MAX = 5 * 1048576, chunks = []; let n = 0;
  try {
    for await (const ch of r.body) {
      n += ch.length;
      if (n > MAX) { try { rel ? await r.body.cancel() : r.body.destroy(); } catch {} return null; } // läses aldrig in helt
      chunks.push(ch);
    }
  } catch { return null; }
  const buf = Buffer.concat(chunks.map(x => Buffer.from(x)));
  hit = { buf, type };
  imgCache.set(h, hit); imgBytes += buf.length;
  for (const [k, v] of imgCache) { if (imgBytes <= 16 * 1048576) break; imgCache.delete(k); imgBytes -= v.buf.length; }
  return hit;
}

// Senaste sökträffarna (hela Readarr-resursen), så att en önskan kan skickas utan en ny sökning
const seen = new Map(); // foreignBookId -> { b, f, at }
function remember(b, f) {
  seen.delete(String(b.foreignBookId)); seen.set(String(b.foreignBookId), { b, f, at: Date.now() });
  while (seen.size > 500) seen.delete(seen.keys().next().value);
}
/**
 * Slå upp böcker i Readarr. Readarrs samlade sökning (/search: böcker och författare) först – för en träff på en
 * författare visas författarens böcker (/book/lookup på namnet). En fork utan /search: /book/lookup direkt.
 */
export async function lookup(term, f = formats()[0]) {
  if (!f) throw new Error('Readarr är inte inställt');
  term = String(term || '').trim().slice(0, 100);
  if (!term) return [];
  let books = [];
  try {
    const res = list(await rd(f, `/search?term=${encodeURIComponent(term)}`));
    books = res.filter(r => r.book).map(r => r.book);
    const authors = res.filter(r => r.author && !r.book).map(r => r.author);
    // En författare utan böcker bland träffarna: hämta hennes böcker (bara den första, annars blir det långsamt)
    const a = authors.find(x => !books.some(b => b.author?.foreignAuthorId === x.foreignAuthorId));
    if (a && books.length < 5) books.push(...list(await rd(f, `/book/lookup?term=${encodeURIComponent(a.authorName || a.name || term)}`)));
  } catch (e) {
    if (!/ 404:| 405:/.test(e.message)) throw e;
    books = list(await rd(f, `/book/lookup?term=${encodeURIComponent(term)}`));
  }
  if (!books.length && !/^(readarr|edition|work|author|isbn|asin):/i.test(term)) {
    // Ingen träff i /search (t.ex. bara författare som inte hade böcker): prova boksökningen
    try { books = list(await rd(f, `/book/lookup?term=${encodeURIComponent(term)}`)); } catch {}
  }
  const out = [], ids = new Set();
  for (const b of books) {
    if (!b?.foreignBookId || ids.has(String(b.foreignBookId))) continue;
    ids.add(String(b.foreignBookId)); remember(b, f);
    out.push(b);
    if (out.length >= 30) break;
  }
  return out;
}
/** Bokens fält för webben (utan Readarrs interna id:n och sökvägar) */
export const bookShape = (b, f) => ({ id: String(b.foreignBookId), title: String(b.title || '').slice(0, 300), author: authorOf(b), authorId: b.author?.foreignAuthorId ? String(b.author.foreignAuthorId) : null,
  year: yearOf(b), overview: String(b.overview || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600) || null,
  pages: b.pageCount || null, series: b.seriesTitle || null, cover: coverUrl(coverSrc(b), f) });

// ---------- finns boken redan i BraXhn TV? ----------
const mainTitle = (t) => searchKey(String(t || '').split(/\s*[:(\[]|\s[-–—]\s/)[0]);
const authorWords = (a) => new Set(searchKey(a).split(' ').filter(w => w.length > 2));
const sameAuthor = (a, b) => {
  if (!a || !b || /^okänd författare$/i.test(b)) return true;
  const x = authorWords(a); return [...authorWords(b)].some(w => x.has(w));
};
/**
 * Boken i biblioteket: id eller null. files = sökvägar som Readarr importerade (webhooken), annars titel och författare.
 * uid = bara böcker profilen får se (null = alla, t.ex. efter skanningen).
 */
export function findInLibrary(f, { title, author, files = [] }, uid = null) {
  const ok = (id, lib) => uid == null || (f === 'ebook' ? !!ebookFor(uid, id) : libOk(uid, lib));
  if (files.length) {
    const rows = f === 'ebook'
      ? all('SELECT id, library_id FROM ebooks WHERE missing_since IS NULL AND path IN (SELECT value FROM json_each(?))', JSON.stringify(files))
      : all('SELECT DISTINCT b.id, b.library_id FROM book_files x JOIN books b ON b.id=x.book_id WHERE b.missing_since IS NULL AND x.path IN (SELECT value FROM json_each(?))', JSON.stringify(files));
    const r = rows.find(r => ok(r.id, r.library_id));
    if (r) return r.id;
  }
  const key = mainTitle(title);
  if (!key) return null;
  const like = key.replace(/[%_\\]/g, '\\$&') + '%';
  const rows = all(`SELECT id, library_id, title, author FROM ${f === 'ebook' ? 'ebooks' : 'books'} WHERE missing_since IS NULL AND (skey=? OR skey LIKE ? ESCAPE '\\') LIMIT 200`, key, like);
  const r = rows.find(r => mainTitle(r.title) === key && sameAuthor(author, r.author) && ok(r.id, r.library_id));
  return r ? r.id : null;
}

// ---------- önskningar ----------
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
export const reqRow = (id) => get('SELECT * FROM book_requests WHERE id=?', id);
export const setStatus = (id, status, note = null) => run('UPDATE book_requests SET status=?, note=?, updated=? WHERE id=?', status, note, now(), id);
// Readarr-resursen som sparas med önskan (behövs när den skickas, även efter en omstart). Bara en handfull utgåvor.
function slim(b) {
  const eds = Array.isArray(b.editions) ? [...b.editions].sort((x, y) => (y.monitored ? 1 : 0) - (x.monitored ? 1 : 0)).slice(0, 10) : undefined;
  const s = JSON.stringify({ ...b, ...(eds ? { editions: eds } : {}) });
  return s.length > 256 * 1024 ? JSON.stringify({ ...b, editions: eds?.slice(0, 1) || [], overview: '' }) : s;
}
/**
 * Skapa en önskan. Boken tas ur de senaste sökträffarna (eller slås upp igen på titel och författare).
 * Returnerar { row, existing } – samma bok i samma format önskas bara en gång.
 */
export async function create(user, { format, bookId, title, author }) {
  const f = fmt(format); if (!f || !configured(f)) throw Object.assign(new Error('Det formatet går inte att önska'), { status: 400 });
  bookId = String(bookId || '').slice(0, 100);
  const ex = get('SELECT * FROM book_requests WHERE format=? AND foreign_book_id=?', f, bookId);
  if (ex) return { row: ex, existing: true };
  let b = seen.get(bookId)?.b;
  if (!b && title) b = (await lookup(`${title} ${author || ''}`, f)).find(x => String(x.foreignBookId) === bookId);
  if (!b) throw Object.assign(new Error('Boken hittades inte – sök igen'), { status: 404 });
  const s = bookShape(b, f);
  const id = Number(run(`INSERT INTO book_requests(user_id,user_name,format,foreign_book_id,foreign_author_id,title,author,year,cover,overview,data,created)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, user.id, user.name, f, bookId, s.authorId, s.title, s.author, s.year, coverSrc(b), s.overview, slim(b), now()).lastInsertRowid);
  return { row: reqRow(id), existing: false };
}

/**
 * Skicka en godkänd önskan till Readarr: finns boken redan där bevakas den och söks; annars läggs den till – med
 * författaren om hon saknas (bevakad, men inga andra böcker: monitor 'none', monitorNewItems 'none') – bevakad och
 * med sökning direkt (addOptions.searchForNewBook). Returnerar { added | already, bookId }.
 */
export async function send(row) {
  const f = row.format, c = conf(f);
  const saved = parse(row.data, null);
  // Instansens egen bild av boken: id finns om den redan ligger i Readarr
  let b = null;
  try { b = (await lookup(`${row.title} ${row.author || ''}`.trim(), f)).find(x => String(x.foreignBookId) === row.foreign_book_id) || null; } catch (e) { if (!saved) throw e; }
  b ||= saved;
  if (!b) throw new Error('Boken hittades inte i Readarr');
  const searchExisting = async (bk) => {
    if (bk.monitored === false) await rd(f, '/book/monitor', { method: 'PUT', body: { bookIds: [bk.id], monitored: true } });
    await rd(f, '/command', { method: 'POST', body: { name: 'BookSearch', bookIds: [bk.id] } });
    return { already: true, bookId: bk.id };
  };
  if (b.id > 0) return searchExisting(b);
  const authors = list(await rd(f, '/author'));
  const fa = String(b.author?.foreignAuthorId || row.foreign_author_id || '');
  const have = authors.find(a => String(a.foreignAuthorId) === fa);
  let author;
  if (have) {
    // Författaren finns: ligger boken redan under henne (sökningen visar inte alltid id)?
    const mine = list(await rd(f, `/book?authorId=${+have.id}`)).find(x => String(x.foreignBookId) === row.foreign_book_id);
    if (mine?.id) return searchExisting(mine);
    author = have;
  }
  else {
    const profile = c.profile || list(await rd(f, '/qualityprofile'))[0]?.id;
    const meta = c.meta || list(await rd(f, '/metadataprofile'))[0]?.id;
    const root = c.root || list(await rd(f, '/rootfolder'))[0]?.path;
    if (!profile || !meta || !root) throw new Error(`Välj kvalitetsprofil, metadataprofil och rotmapp för ${NAME[f]}`);
    author = { ...(b.author || {}), foreignAuthorId: fa, qualityProfileId: profile, metadataProfileId: meta, rootFolderPath: root, monitored: true, monitorNewItems: 'none',
      addOptions: { monitor: 'none', searchForMissingBooks: false } };
  }
  let added;
  try {
    added = await rd(f, '/book', { method: 'POST', body: { ...b, author, ...(have ? { authorId: have.id } : {}), monitored: true, anyEditionOk: true, addOptions: { searchForNewBook: true } } });
  } catch (e) {
    // Readarr hann lägga till boken (t.ex. när författaren uppdaterades): bevaka och sök den i stället
    if (!/already|finns redan|exists/i.test(e.message)) throw e;
    const again = (await lookup(`${row.title} ${row.author || ''}`.trim(), f)).find(x => String(x.foreignBookId) === row.foreign_book_id);
    if (!again?.id) throw e;
    return searchExisting(again);
  }
  return { added: true, bookId: added?.id || null };
}
/** Skicka och spara utfallet: sent (eller approved med en förklaring när instansen saknas), failed vid fel */
export async function sendAndMark(row) {
  if (!configured(row.format)) { setStatus(row.id, 'approved', `Godkänd – lägg till manuellt (${NAME[row.format]} är inte inställt)`); return; }
  try {
    const r = await send(row);
    run('UPDATE book_requests SET readarr_book_id=? WHERE id=?', r.bookId || null, row.id);
    setStatus(row.id, 'sent', r.already ? 'Fanns redan i Readarr – söker' : null);
  } catch (e) { setStatus(row.id, 'failed', e.message); throw e; }
}

// ---------- webhook ----------
/** Readarrs händelser som ändrar filer i biblioteket (Test, Grab, Health … skannar inget) */
export const SCAN_EVENTS = /^(Download|Rename|Retag|BookFileDelete|BookDelete|AuthorDelete)$/;
/**
 * Tolka en webhook från Readarr → vilka bibliotek ska skannas. format (valfritt, ?format= i adressen) = instansens
 * format; annars avgör sökvägen. Okänd sökväg: alla bibliotek av formatet (eller alla bokbibliotek).
 */
export function parseWebhook(body, format = null) {
  const ev = String(body?.eventType || '');
  const files = [...(Array.isArray(body?.bookFiles) ? body.bookFiles : []), body?.bookFile].filter(x => x?.path).map(x => mapPath(String(x.path))).filter(Boolean);
  const folder = mapPath(body?.author?.path ? String(body.author.path) : null);
  const f = fmt(format);
  const libs = librariesWithRoots(f ? 'type=?' : "type IN ('ebook','audiobook')", ...(f ? [f] : []));
  const probe = files.length ? files : folder ? [folder] : [];
  const hit = probe.length ? libs.filter(l => probe.some(p => l.roots.some(r => p === r || p.startsWith(r + '/')))) : [];
  const use = hit.length ? hit : libs;
  return { event: ev, libIds: use.map(l => l.id), format: f || (hit.length ? hit[0].type : null), files, folder,
    title: body?.book?.title || body?.author?.authorName || body?.author?.name || null, bookId: +body?.book?.id || null,
    foreignBookId: body?.book?.foreignBookId ? String(body.book.foreignBookId) : null };
}
/** Spara de importerade filerna på önskan (så att den känns igen efter skanningen även om titeln skiljer sig) */
export function noteImport(w) {
  if (w.event !== 'Download' || !w.files.length) return 0;
  const rows = all("SELECT id, format, files FROM book_requests WHERE status IN ('pending','approved','sent') AND ((readarr_book_id=? AND ?) OR foreign_book_id=?)",
    w.bookId || 0, w.bookId ? 1 : 0, w.foreignBookId || '').filter(r => !w.format || r.format === w.format);
  for (const r of rows) run('UPDATE book_requests SET files=? WHERE id=?', JSON.stringify([...new Set([...parse(r.files, []), ...w.files])].slice(-200)), r.id);
  return rows.length;
}

/** Efter skanning: markera bokönskningar som finns i biblioteket */
export function markAvailable() {
  let n = 0;
  for (const r of all("SELECT * FROM book_requests WHERE status IN ('pending','approved','sent')")) {
    if (!findInLibrary(r.format, { title: r.title, author: r.author, files: parse(r.files, []) })) continue;
    setStatus(r.id, 'available'); n++;
    notify('request', msg(r.format === 'ebook' ? 'Finns nu att läsa' : 'Finns nu att lyssna på'),
      msg('{title} som {name} önskade finns nu i biblioteket.', { title: `${r.title}${r.author ? ` – ${r.author}` : ''}`, name: r.user_name || msg('någon') }));
    if (r.user_id) mailRequestDone(r.user_id, { title: `${r.title}${r.author ? ` – ${r.author}` : ''}`, what: r.format === 'ebook' ? 'read' : 'listen' }).catch(e => console.warn('[readarr] e-post:', e.message));
  }
  return n;
}

// ---------- nedladdningsstatus (Readarrs kö) ----------
let qCache = { at: 0, map: null, p: null };
/** Readarrs kö per format, högst var 15:e sekund: Map("format:bookId" → post) */
async function queueMap() {
  if (qCache.map && Date.now() - qCache.at < 15000) return qCache.map;
  if (qCache.p) return qCache.p;
  qCache.p = (async () => {
    const m = new Map();
    await Promise.all(formats().map(async f => {
      try { for (const q of list(await rd(f, '/queue?page=1&pageSize=200&includeBook=false&includeAuthor=false', { timeout: 8000 }))) if (q.bookId) m.set(`${f}:${q.bookId}`, q); }
      catch (e) { m.set(`${f}:error`, e.message); }
    }));
    qCache = { at: Date.now(), map: m, p: null };
    return m;
  })().finally(() => { qCache.p = null; });
  return qCache.p;
}
export const clearQueueCache = () => { qCache = { at: 0, map: null, p: null }; };
/**
 * Status för en skickad önskan ur kön – samma tolkning som Radarr/Sonarr (server/arrqueue.js): { state, percent, eta,
 * error, warning, reason }. state: queued | downloading | paused | importing | error, och utan post i kön searching
 * (skickad de senaste 15 minuterna) eller notFound (Readarr letar vidare efter en release).
 */
export function progressOf(q, sentAt = 0, nowMs = Date.now()) {
  const s = itemStatus({ queue: q ? [q] : [], have: 0, total: 1, searching: !q && nowMs / 1000 - sentAt < 900 }, nowMs);
  const out = { state: s.state };
  for (const k of ['percent', 'eta', 'error', 'warning', 'reason']) if (s[k] != null) out[k] = s[k];
  return out;
}
/** Statusen för skickade önskningar (rader) – Map(id → progress) */
export async function progressFor(rows) {
  const out = new Map();
  const sent = rows.filter(r => r.status === 'sent' && r.readarr_book_id && configured(r.format));
  if (!sent.length) return out;
  const m = await queueMap();
  for (const r of sent) if (!m.has(`${r.format}:error`)) out.set(r.id, progressOf(m.get(`${r.format}:${r.readarr_book_id}`), r.updated || r.created));
  return out;
}

/** Önskan för webben och API:t */
export const shape = (r, progress = null) => ({ id: r.id, kind: r.format, format: r.format, bookId: r.foreign_book_id, title: r.title, author: r.author, year: r.year,
  cover: r.cover ? coverUrl(r.cover, r.format) : null, overview: r.overview, status: r.status, note: r.note, user: r.user_name, userId: r.user_id, created: r.created,
  ...(progress ? { progress } : {}) });
