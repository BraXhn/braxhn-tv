// Omdömen (server/reviews.js): stjärnor och text om en film eller serie, med svar i en tråd. Alla som får se titeln
// (allowedFor – åldersgräns och bibliotek) läser; barnprofiler skriver inte. Otillåten eller okänd titel = 404.
// Varje svar är hela listan för titeln (samma form som GET), så att klienten bara ritar om.
import { now } from '../db.js';
import { send, fail, readJson } from '../util.js';
import * as R from '../reviews.js';
import * as ratings from '../ratings.js';
import * as trakt from '../trakt.js';
import { route, user } from '../http/router.js';
import { allowedFor } from '../http/context.js';

/** Titeln i adressen (filmversion → huvudraden) om profilen får se den, annars null (svaret är skickat) */
function titleFor(c) {
  const t = /^\d+$/.test(c.p.id) ? R.targetOf(+c.p.id) : { status: 404, error: 'Finns inte' };
  if (t.it && !allowedFor(c.user.id, t.it)) return fail(c.res, 404, 'Finns inte'), null;
  if (!t.it) return fail(c.res, t.status, t.error), null;
  return t.it;
}
const reviewFor = (c) => {
  const v = R.visibleReview(c.user.id, c.p.rid, (it) => allowedFor(c.user.id, it));
  if (!v) fail(c.res, 404, 'Finns inte');
  return v;
};
const list = (c, itemId) => send(c.res, 200, R.listFor(c.user.id, itemId));
const noticeOk = (uid, it) => allowedFor(uid, it);

route('GET', '/api/items/:id/reviews', user, (c) => { const it = titleFor(c); if (it) list(c, it.id); });

// Skriv eller ändra sitt omdöme: { stars: 1–5 i halva steg, text? }. Har profilen inget privat betyg får den samma.
route('PUT', '/api/items/:id/reviews', user, async (c) => {
  const it = titleFor(c); if (!it) return;
  const b = await readJson(c.req, 16 << 10) || {};
  const r = R.save(c.user, it, b);
  if (!ratings.getOne(c.user.id, 'item', it.id)) {
    ratings.set(c.user.id, 'item', it.id, r.half);
    trakt.pushRatings(c.user.id, [{ ...it, value: r.half, updated: now() }]).catch(e => console.warn('[trakt] betyg:', e.message));
  }
  list(c, it.id);
});
// Ta bort sitt eget omdöme (och dess tråd)
route('DELETE', '/api/items/:id/reviews', user, (c) => {
  const it = titleFor(c); if (!it) return;
  const r = R.mineFor(c.user.id, it.id);
  if (!r) return fail(c.res, 404, 'Du har inget omdöme om titeln');
  R.removeReview(r.id);
  list(c, it.id);
});
// Ta bort ett omdöme med id: ens eget, eller vilket som helst för administratören
route('DELETE', '/api/reviews/:rid', user, (c) => {
  const v = reviewFor(c); if (!v) return;
  if (!R.canDeleteReview(c.user, v.r)) return fail(c.res, 403, 'Du kan bara ta bort ditt eget omdöme');
  R.removeReview(v.r.id);
  list(c, v.r.item_id);
});

// Svar i tråden: { text }
route('POST', '/api/reviews/:rid/replies', user, async (c) => {
  const v = reviewFor(c); if (!v) return;
  const b = await readJson(c.req, 8 << 10) || {};
  R.reply(c.user, v.r, v.it, b.text, noticeOk);
  list(c, v.r.item_id);
});
route('DELETE', '/api/reviews/:rid/replies/:cid', user, (c) => {
  const v = reviewFor(c); if (!v) return;
  const k = /^\d+$/.test(c.p.cid) ? R.replyRow(v.r.id, c.p.cid) : null;
  if (!k) return fail(c.res, 404, 'Finns inte');
  if (!R.canDeleteReply(c.user, k)) return fail(c.res, 403, 'Du kan bara ta bort dina egna svar');
  R.removeReply(k.id);
  list(c, v.r.item_id);
});
