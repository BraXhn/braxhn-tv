// Readarr: bokönskningar (e-böcker och ljudböcker), Readarrs webhook och inställningarna för de två instanserna.
// Logiken: server/readarr.js. Samma regler som filmernas och seriernas önskningar (routes/integrations.js): barnprofiler
// kan inte önska, en administratör (eller automatiskt godkännande) skickar vidare, högst 20 obesvarade per person.
import { get, all, run, getSetting, setSetting } from '../db.js';
import { fail, send, readJson, clientIp } from '../util.js';
import { audit } from '../auth.js';
import { scan } from '../scanner.js';
import * as notifier from '../notify.js';
import { msg } from '../i18n.js';
import * as webhooks from '../webhooks.js';
import * as arr from '../arr.js';
import * as readarr from '../readarr.js';
import { route, user, admin, pub } from '../http/router.js';
import { ctx, mineOnly } from '../http/context.js';

// ---------- webhook ----------
// Samma nyckel som Sonarr/Radarr (/api/webhook/arr). ?format=ebook|audiobook (valfritt) säger vilken instans som skickar.
route('POST', '/api/webhook/readarr', pub, async (c) => {
  if (!arr.checkKey(c.q.get('key'))) { audit('webhook_denied', { ip: clientIp(c.req) }); return fail(c.res, 403, 'Fel nyckel'); }
  const b = await readJson(c.req, 2 << 20);
  const w = readarr.parseWebhook(b, c.q.get('format'));
  const doScan = readarr.SCAN_EVENTS.test(w.event);
  readarr.noteImport(w);
  // Skanningen markerar önskningarna som finns (readarr.markAvailable efter skanningen, server/app.js)
  if (doScan) { for (const id of w.libIds) scan(id); console.log(`[readarr] ${w.event}: ${w.title || ''} → skannar`); }
  if (w.event === 'Grab' || w.event === 'Download') readarr.clearQueueCache();
  send(c.res, 200, { ok: true, event: w.event, scanned: doScan ? w.libIds.length : 0 });
});

// ---------- önskningar ----------
const formatsFor = (u) => readarr.requestFormats(u);
const canRequest = (u) => formatsFor(u).length > 0;
route('GET', '/api/book-requests', user, async (c) => {
  // Var och en ser sina egna önskningar, administratören alla (som filmerna och serierna); barnprofiler inga
  const rows = c.user.max_age != null ? [] : c.user.is_admin ? all('SELECT * FROM book_requests ORDER BY created DESC LIMIT 300')
    : all('SELECT * FROM book_requests WHERE user_id=? ORDER BY created DESC LIMIT 300', c.user.id);
  // Statusen ur Readarrs kö (söker, laddas ner %, importeras, fel) – kön svarar inte: utan status
  const prog = await readarr.progressFor(rows).catch(() => new Map());
  send(c.res, 200, { canRequest: canRequest(c.user), formats: formatsFor(c.user), autoApprove: getSetting('requests_auto', '0') === '1',
    items: rows.map(r => readarr.shape(r, prog.get(r.id))) });
});
route('GET', '/api/book-requests/search', user, async (c) => {
  if (!canRequest(c.user)) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  const q = String(c.q.get('q') || '').trim().slice(0, 100);
  if (!q) return send(c.res, 200, []);
  const f = formatsFor(c.user).includes(c.q.get('format')) ? c.q.get('format') : formatsFor(c.user)[0];
  let books;
  try { books = await readarr.lookup(q, f); } catch (e) { return fail(c.res, 502, e.message); }
  const reqs = all('SELECT foreign_book_id, format, status FROM book_requests WHERE foreign_book_id IN (SELECT value FROM json_each(?))', JSON.stringify(books.map(b => String(b.foreignBookId))));
  send(c.res, 200, books.map(b => {
    const s = readarr.bookShape(b, f);
    const inLibrary = {}, request = {};
    for (const x of readarr.FORMATS) {
      inLibrary[x] = readarr.findInLibrary(x, { title: s.title, author: s.author }, c.user.id);
      request[x] = reqs.find(r => r.foreign_book_id === s.id && r.format === x)?.status || null;
    }
    return { ...s, inLibrary, request };
  }));
});
route('GET', '/api/book-requests/cover/:h', user, async (c) => {
  if (!/^[A-Za-z0-9_-]{22}$/.test(c.p.h)) return fail(c.res, 404, 'Finns inte');
  let im = null;
  try { im = await readarr.cover(c.p.h); } catch {}
  if (!im) return fail(c.res, 404, 'Finns inte');
  c.res.writeHead(200, { 'Content-Type': im.type, 'Content-Length': im.buf.length, 'Cache-Control': 'private, max-age=604800',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" });
  c.res.end(im.buf);
});
route('POST', '/api/book-requests', user, async (c) => {
  if (!canRequest(c.user)) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  const { format, bookId, title, author } = await readJson(c.req);
  if (!formatsFor(c.user).includes(format) || !bookId) return fail(c.res, 400, 'Ogiltig önskan');
  const open = get("SELECT COUNT(*) AS n FROM book_requests WHERE user_id=? AND status='pending'", c.user.id).n;
  if (open >= 20 && !c.user.is_admin) return fail(c.res, 429, 'Du har redan 20 obesvarade önskemål');
  let row, existing;
  try { ({ row, existing } = await readarr.create(c.user, { format, bookId, title: String(title || '').slice(0, 300), author: String(author || '').slice(0, 200) })); }
  catch (e) { return fail(c.res, e.status || 502, e.message); }
  if (existing) return send(c.res, 200, mineOnly(c, readarr.shape(row)));
  audit('request_created', { ...ctx(c), detail: `${row.title} (${format})` });
  webhooks.emit('request.new', { user: { id: c.user.id, name: c.user.name }, request: { id: row.id, kind: format, title: row.title, author: row.author, year: row.year, status: 'pending' } }, { userId: c.user.id });
  if (c.user.is_admin || getSetting('requests_auto', '0') === '1') { try { await readarr.sendAndMark(row); } catch (e) { return fail(c.res, 502, e.message); } }
  else notifier.notify('request', msg('Ny önskan'), msg(format === 'ebook' ? '{name} önskar e-boken {title}.' : '{name} önskar ljudboken {title}.', { name: c.user.name, title: `${row.title}${row.author ? ` – ${row.author}` : ''}` }));
  send(c.res, 200, readarr.shape(readarr.reqRow(row.id)));
});
route('POST', '/api/book-requests/:rid/approve', admin, async (c) => {
  const row = readarr.reqRow(+c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  try { await readarr.sendAndMark(row); audit('request_approved', { ...ctx(c), detail: row.title }); send(c.res, 200, readarr.shape(readarr.reqRow(row.id))); }
  catch (e) { fail(c.res, 502, e.message); }
});
route('POST', '/api/book-requests/:rid/decline', admin, async (c) => {
  const { note } = await readJson(c.req);
  if (!readarr.reqRow(+c.p.rid)) return fail(c.res, 404, 'Finns inte');
  readarr.setStatus(+c.p.rid, 'declined', String(note || '').slice(0, 200) || null);
  send(c.res, 200, { ok: true });
});
route('DELETE', '/api/book-requests/:rid', user, (c) => {
  const row = readarr.reqRow(+c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  if (!c.user.is_admin && !(row.user_id === c.user.id && row.status === 'pending')) return fail(c.res, 403, 'Kan inte tas bort');
  run('DELETE FROM book_requests WHERE id=?', row.id);
  send(c.res, 200, { ok: true });
});

// ---------- inställningar (admin) ----------
// Nyckeln lämnas aldrig ut – bara om den är sparad (keySet)
route('GET', '/api/integrations/readarr', admin, (c) => {
  const out = { webhookPath: `/api/webhook/readarr?key=${arr.webhookKey()}`, pathMap: getSetting('arr_path_map', process.env.ARR_PATH_MAP || '') };
  for (const f of readarr.FORMATS) { const x = readarr.conf(f); out[f] = { url: x.url, keySet: !!x.key, profile: x.profile, meta: x.meta, root: x.root }; }
  send(c.res, 200, out);
});
route('PUT', '/api/integrations/readarr', admin, async (c) => {
  const b = await readJson(c.req);
  for (const f of readarr.FORMATS) {
    const x = b[f]; if (!x || typeof x !== 'object') continue;
    if (typeof x.url === 'string') {
      const u = x.url.trim().replace(/\/+$/, '');
      if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return fail(c.res, 400, 'Adressen ska vara t.ex. http://192.168.1.10:8787');
      setSetting(`readarr_${f}_url`, u.slice(0, 300));
    }
    if (typeof x.key === 'string' && x.key.trim()) setSetting(`readarr_${f}_key`, x.key.trim().slice(0, 200));
    if (x.clearKey === true) setSetting(`readarr_${f}_key`, '');
    if (x.profile != null) setSetting(`readarr_${f}_profile`, parseInt(x.profile) || 0);
    if (x.meta != null) setSetting(`readarr_${f}_meta`, parseInt(x.meta) || 0);
    if (typeof x.root === 'string') setSetting(`readarr_${f}_root`, x.root.slice(0, 500));
  }
  audit('settings_changed', { ...ctx(c), detail: 'readarr' });
  readarr.clearQueueCache();
  send(c.res, 200, { ok: true });
});
// Anslutningstest: version, profiler och rotmappar från instansen
route('GET', '/api/integrations/readarr/options', admin, async (c) => {
  const f = readarr.FORMATS.includes(c.q.get('format')) ? c.q.get('format') : 'ebook';
  try { send(c.res, 200, await readarr.options(f)); } catch (e) { fail(c.res, 502, e.message); }
});
