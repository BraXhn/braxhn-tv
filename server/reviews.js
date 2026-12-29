// Omdömen: stjärnor och en kort text om en film eller serie som alla på servern som får se titeln kan läsa, och svar i
// en tråd under varje omdöme (som en chatt). Webben: avsnittet Omdömen på titelsidan (web/js/ui/reviews.js), appen:
// apps/apple/Shared/Reviews.swift. Routes: server/routes/reviews.js.
//
// Regler:
// - Högst ett omdöme per profil och titel (det kan ändras och tas bort). Stjärnorna är 1–5 i halva steg, samma tolkning
//   som de privata betygen (ratings.parseStars) och lagras som halva stjärnor (2–10). Texten är valfri.
// - Filmversioner hör till huvudraden (version_of) och serier skrivs om på serienivå – inte om enskilda avsnitt.
// - Synligheten är titelns: åldersgräns och bibliotek (allowedFor i http/context.js, skickas in som allowed). Barnprofiler
//   (max_age satt) får läsa men inte skriva eller svara. Profiler med familjefiltret på får svordomar maskerade (***).
// - Man tar bort sina egna omdömen och svar; administratören kan ta bort allt. Tas omdömet bort försvinner tråden.
// - De privata betygen (ratings.js) ändras inte här – routen sätter det privata betyget bara när profilen inte har något.
// - Notis: när någon svarar får den som skrev omdömet och alla som svarat tidigare i tråden en notis (personlig notis via
//   notifyUser i follows.js och push via push.js) – aldrig den som själv skrev svaret, och bara den som får se titeln.
//   Pushen går via reläet och Apple och säger bara vad som hänt (inte svarets text), precis som feedbackens notiser.
import { db, get, all, run, now } from './db.js';
import { parseStars } from './ratings.js';
import { notifyUser } from './follows.js';
import { pushLater } from './push.js';
import { msg } from './i18n.js';
import * as family from './familyfilter.js';

db.exec(`CREATE TABLE IF NOT EXISTS reviews(id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, stars INTEGER NOT NULL, text TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(item_id, user_id));
CREATE INDEX IF NOT EXISTS reviews_user ON reviews(user_id);
CREATE TABLE IF NOT EXISTS review_replies(id INTEGER PRIMARY KEY, review_id INTEGER NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS review_replies_r ON review_replies(review_id, id);
CREATE INDEX IF NOT EXISTS review_replies_user ON review_replies(user_id);`);

export const MAX_TEXT = 1000, MAX_REPLY = 500, MAX_REPLIES = 200;
/** Högst så här många sparade omdömen och svar per profil och timme (fler → 429) */
export const PER_HOUR = { review: 30, reply: 60 };

const err = (status, message) => Object.assign(new Error(message), { status });
/** Text från användaren: styrtecken bort (radbrytningar får stå kvar), högst tre tomrader i följd, trimmad */
export function cleanText(v, max) {
  const t = String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\n{4,}/g, '\n\n\n').trim();
  return t.length > max ? null : t;
}

// ---------------- vilken titel omdömet gäller ----------------
/**
 * Raden som omdömen skrivs om: filmversioner → huvudraden. Ger { it } eller { error, status } (avsnitt och annat
 * än filmer och serier kan inte få omdömen).
 */
export function targetOf(id) {
  const row = get('SELECT * FROM items WHERE id=?', +id);
  const it = row?.version_of ? get('SELECT * FROM items WHERE id=?', row.version_of) : row;
  if (!it) return { status: 404, error: 'Finns inte' };
  if (it.kind === 'episode') return { status: 400, error: 'Omdömen skrivs om hela serien – öppna seriens sida' };
  if (!['movie', 'show'].includes(it.kind)) return { status: 400, error: 'Den här titeln kan inte få omdömen' };
  return { it };
}

// ---------------- behörighet ----------------
const userRow = (uid) => get('SELECT id, name, parent_id, is_admin, max_age, family_filter FROM users WHERE id=?', uid);
/** Barnprofiler läser men skriver inte */
export const canWrite = (u) => !!u && u.max_age == null;
export const canDeleteReview = (u, r) => !!u && (r.user_id === u.id || !!u.is_admin);
export const canDeleteReply = (u, c) => !!u && (c.user_id === u.id || !!u.is_admin);

// Antal skrivningar per profil den senaste timmen (i minnet: en omstart nollställer, det räcker mot en loop i en klient)
const hits = new Map();
/** Räknar en skrivning. Kastar 429 när profilen redan skrivit PER_HOUR[kind] gånger den senaste timmen. */
export function countWrite(uid, kind, at = Date.now()) {
  const key = `${kind}:${uid}`, list = (hits.get(key) || []).filter(t => t > at - 3600e3);
  if (list.length >= PER_HOUR[kind]) { hits.set(key, list); throw err(429, kind === 'reply' ? 'Du har skrivit många svar den senaste timmen – vänta en stund' : 'Du har ändrat många omdömen den senaste timmen – vänta en stund'); }
  list.push(at); hits.set(key, list);
}
export const resetLimits = () => hits.clear();

// ---------------- läsa ----------------
const reviewRow = (rid) => get('SELECT * FROM reviews WHERE id=?', +rid);
export const replyRow = (rid, cid) => get('SELECT * FROM review_replies WHERE id=? AND review_id=?', +cid, +rid);
/**
 * Omdömet rid om profilen får se titeln (allowed = allowedFor för profilen). Ger { r, it } eller null.
 */
export function visibleReview(uid, rid, allowed) {
  const r = /^\d+$/.test(String(rid)) ? reviewRow(rid) : null; if (!r) return null;
  const it = get('SELECT * FROM items WHERE id=?', r.item_id);
  return it && allowed(it) && userRow(uid) ? { r, it } : null;
}

/**
 * Alla omdömen om titeln som API-svar för profilen uid (titeln är redan kontrollerad med allowedFor):
 * { itemId, count, average, canWrite, maxText, maxReply, reviews: [{ id, stars, text, created, updated, by, mine,
 *   canDelete, replies: [{ id, text, created, by, mine, canDelete }] }] } – det egna omdömet först, sedan senast aktiva.
 */
export function listFor(uid, itemId) {
  const u = userRow(uid);
  const mask = u && family.modeFor(u) !== 'off' ? (t) => family.maskText(t) : (t) => t;
  const rows = all(`SELECT r.*, u.name FROM reviews r LEFT JOIN users u ON u.id=r.user_id WHERE r.item_id=?`, itemId);
  const replies = rows.length ? all(`SELECT c.*, u.name FROM review_replies c LEFT JOIN users u ON u.id=c.user_id
    WHERE c.review_id IN (SELECT id FROM reviews WHERE item_id=?) ORDER BY c.id`, itemId) : [];
  const out = rows.map(r => {
    const th = replies.filter(c => c.review_id === r.id);
    return {
      id: r.id, stars: r.stars / 2, text: mask(r.text), created: r.created, updated: r.updated,
      by: { id: r.user_id, name: r.name || '' }, mine: r.user_id === uid, canDelete: canDeleteReview(u, r),
      replies: th.map(c => ({ id: c.id, text: mask(c.text), created: c.created, by: { id: c.user_id, name: c.name || '' }, mine: c.user_id === uid, canDelete: canDeleteReply(u, c) })),
      _active: Math.max(r.updated, ...th.map(c => c.created))
    };
  }).sort((a, b) => (b.mine - a.mine) || (b._active - a._active) || (b.id - a.id));
  for (const r of out) delete r._active;
  const avg = rows.length ? Math.round(rows.reduce((s, r) => s + r.stars, 0) / rows.length / 2 * 10) / 10 : null;
  return { itemId, count: rows.length, average: avg, canWrite: canWrite(u), maxText: MAX_TEXT, maxReply: MAX_REPLY, reviews: out };
}
/** Snittet och antalet (för listor och titelsidans rad) */
export function summaryOf(itemId) {
  const s = get('SELECT COUNT(*) AS n, AVG(stars) AS a FROM reviews WHERE item_id=?', itemId);
  return { count: s.n, average: s.n ? Math.round(s.a / 2 * 10) / 10 : null };
}

// ---------------- skriva ----------------
/**
 * Sparar profilens omdöme om titeln: { stars, text }. Ger { id, created: true|false, half }. Kastar fel för användaren.
 */
export function save(u, it, b = {}) {
  if (!canWrite(u)) throw err(403, 'Barnprofiler kan läsa omdömen men inte skriva egna');
  const half = parseStars(b.stars);
  if (!half) throw err(400, 'Välj 1–5 stjärnor (halva stjärnor går bra)');
  const text = cleanText(b.text, MAX_TEXT);
  if (text == null) throw err(400, `Omdömet får vara högst ${MAX_TEXT} tecken`);
  countWrite(u.id, 'review');
  const old = get('SELECT id FROM reviews WHERE item_id=? AND user_id=?', it.id, u.id);
  if (old) { run('UPDATE reviews SET stars=?, text=?, updated=? WHERE id=?', half, text, now(), old.id); return { id: old.id, created: false, half }; }
  const t = now();
  return { id: Number(run('INSERT INTO reviews(item_id, user_id, stars, text, created, updated) VALUES(?,?,?,?,?,?)', it.id, u.id, half, text, t, t).lastInsertRowid), created: true, half };
}
export const mineFor = (uid, itemId) => get('SELECT * FROM reviews WHERE item_id=? AND user_id=?', itemId, uid);
export const removeReview = (rid) => Number(run('DELETE FROM reviews WHERE id=?', +rid).changes) > 0;
export const removeReply = (cid) => Number(run('DELETE FROM review_replies WHERE id=?', +cid).changes) > 0;

/**
 * Svar i omdömet r:s tråd från profilen u. allowed(uid, it) avgör vem som får notisen (de som får se titeln).
 * Ger svarets id.
 */
export function reply(u, r, it, text, allowed) {
  if (!canWrite(u)) throw err(403, 'Barnprofiler kan läsa svaren men inte skriva egna');
  const t = cleanText(text, MAX_REPLY);
  if (t == null) throw err(400, `Ett svar får vara högst ${MAX_REPLY} tecken`);
  if (!t) throw err(400, 'Skriv ett svar');
  if (get('SELECT COUNT(*) AS n FROM review_replies WHERE review_id=?', r.id).n >= MAX_REPLIES) throw err(409, 'Tråden har redan många svar – skriv ett eget omdöme i stället');
  countWrite(u.id, 'reply');
  const id = Number(run('INSERT INTO review_replies(review_id, user_id, text, created) VALUES(?,?,?,?)', r.id, u.id, t, now()).lastInsertRowid);
  for (const to of recipients(r, u.id)) if (allowed(to, it)) {
    try { notifier(to, message(u, r, it)); } catch (e) { console.warn('[omdömen] notis:', e.message); }
  }
  return id;
}

// ---------------- notiser ----------------
/** Vilka som ska få en notis om ett nytt svar från uid: den som skrev omdömet och alla som svarat i tråden, utom uid */
export function recipients(r, uid) {
  const ids = new Set([r.user_id, ...all('SELECT DISTINCT user_id FROM review_replies WHERE review_id=?', r.id).map(x => x.user_id)]);
  ids.delete(uid);
  return [...ids].filter(id => get('SELECT 1 AS x FROM users WHERE id=?', id));
}
const titleOf = (it) => it.year ? `${it.title} (${it.year})` : it.title;
/**
 * Notisen om ett svar: personlig notis med namn och titel, push med bara vad som hänt (data.kind 'review' och titelns
 * id, så att appen kan öppna titeln). Exporteras för testerna.
 */
export function message(u, r, it) {
  const title = titleOf(it), name = u.name || '';
  return {
    title: msg('Nytt svar om {title}', { title }),
    message: msg('{name} svarade i en tråd om {title}. Öppna titeln och läs under Omdömen.', { name, title }),
    push: { title: msg('Nytt svar på ett omdöme'), body: msg('Öppna titeln och läs under Omdömen.'), data: { kind: 'review', id: it.id, review: r.id },
      collapseId: `review-${r.id}`, threadId: 'reviews' }
  };
}
let notifier = (uid, m) => {
  notifyUser(uid, m.title, m.message).catch(() => {});
  pushLater(uid, m.push);
};
/** Byt ut notisvägen (test). Ger den förra. */
export const setNotifier = (fn) => { const prev = notifier; notifier = fn; return prev; };
