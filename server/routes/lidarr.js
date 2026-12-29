// Lidarr: inställningar, webhook (direkt skanning av musikbiblioteket), önskningar av album/artister och deras
// nedladdningsstatus. Logiken finns i server/lidarr.js. API-nyckeln lämnas aldrig ut (bara keySet).
import { get, all, run, getSetting, setSetting } from '../db.js';
import { trustedRequests } from '../perms.js';
import { fail, send, readJson, clientIp } from '../util.js';
import { audit } from '../auth.js';
import { scan } from '../scanner.js';
import * as notifier from '../notify.js';
import { msg } from '../i18n.js';
import * as webhooks from '../webhooks.js';
import * as arr from '../arr.js';
import * as lidarr from '../lidarr.js';
import { route, user, admin, pub, img, adminHere } from '../http/router.js';
import { ctx, libOk, mineOnly } from '../http/context.js';

// ---------- inställningar (admin) ----------
route('GET', '/api/integrations/lidarr', admin, (c) => { const k = lidarr.conf(); send(c.res, 200, {
  url: k.url, keySet: !!k.key, profile: k.profile, metaProfile: k.metaProfile, root: k.root, webhookPath: `/api/webhook/lidarr?key=${arr.webhookKey()}` }); });
route('PUT', '/api/integrations/lidarr', admin, async (c) => {
  const b = await readJson(c.req);
  if (typeof b.url === 'string') {
    const u = b.url.trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return fail(c.res, 400, 'Adressen ska vara t.ex. http://192.168.1.10:8686');
    setSetting('lidarr_url', u);
  }
  if (typeof b.key === 'string' && b.key.trim()) setSetting('lidarr_key', b.key.trim().slice(0, 200));
  if (b.profile != null) setSetting('lidarr_profile', parseInt(b.profile) || 0);
  if (b.metaProfile != null) setSetting('lidarr_meta_profile', parseInt(b.metaProfile) || 0);
  if (typeof b.root === 'string') setSetting('lidarr_root', b.root.slice(0, 500));
  lidarr.resetQueueCache();
  audit('settings_changed', { ...ctx(c), detail: 'Lidarr' });
  send(c.res, 200, { ok: true });
});
// Anslutningstest: version, profiler, metadataprofiler och rotmappar
route('GET', '/api/integrations/lidarr/options', admin, async (c) => {
  try { send(c.res, 200, await lidarr.options()); } catch (e) { fail(c.res, 502, e.message); }
});

// ---------- webhook från Lidarr (samma nyckel som Sonarr/Radarr) ----------
route('POST', '/api/webhook/lidarr', pub, async (c) => {
  if (!arr.checkKey(c.q.get('key'))) { audit('webhook_denied', { ip: clientIp(c.req) }); return fail(c.res, 403, 'Fel nyckel'); }
  const b = await readJson(c.req, 4 << 20);
  const w = lidarr.parseWebhook(b);
  const doScan = lidarr.SCAN_EVENTS.test(w.event);
  if (doScan) { lidarr.rememberImport(w); for (const id of w.libIds) scan(id); console.log(`[lidarr] ${w.event}: ${w.title || ''} → skannar`); }
  send(c.res, 200, { ok: true, event: w.event, scanned: doScan ? w.libIds.length : 0 });
});

// ---------- omslag (bara från Lidarr och de kända bildtjänsterna) ----------
// img: apparna hämtar bilderna med bildtoken (?t=), som övriga bilder
route('GET', '/api/lidarr/cover', img, async (c) => {
  const ref = String(c.q.get('u') || '');
  if (!lidarr.coverOk(ref)) return fail(c.res, 400, 'Ogiltig bild');
  try {
    const { type, body } = await lidarr.fetchCover(ref);
    c.res.writeHead(200, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
    c.res.end(body);
  } catch { fail(c.res, 404, 'Ingen bild'); }
});

// ---------- önskningar av musik ----------
const shape = (r, st) => ({ id: r.id, kind: r.kind, mbid: r.mbid, title: r.title, artist: r.artist, year: r.year, poster: lidarr.coverUrl(r.poster), overview: r.overview,
  status: r.status, note: r.note, user: r.user_name, userId: r.user_id, created: r.created, ...(st ? { progress: st } : {}) });
const visibleLib = (uid) => (libId) => libOk(uid, libId);
route('GET', '/api/music-requests', user, (c) => send(c.res, 200, {
  canRequest: lidarr.canRequest(c.user), lidarr: lidarr.configured(), autoApprove: trustedRequests(c.user),
  // Var och en ser sina egna önskningar, administratören alla (som filmer och serier)
  items: c.user.max_age != null ? [] : (adminHere(c) ? all('SELECT * FROM music_requests ORDER BY created DESC LIMIT 300')
    : all('SELECT * FROM music_requests WHERE user_id=? ORDER BY created DESC LIMIT 300', c.user.id)).map(r => shape(r))
}));
// Nedladdningsstatus från Lidarrs kö för skickade önskningar: { [id]: { state, percent, eta, message } }
route('GET', '/api/music-requests/status', user, async (c) => {
  if (c.user.max_age != null) return send(c.res, 200, {});
  const rows = c.user.is_admin ? all("SELECT id, kind, mbid, status, updated FROM music_requests WHERE status='sent'")
    : all("SELECT id, kind, mbid, status, updated FROM music_requests WHERE status='sent' AND user_id=?", c.user.id);
  try { send(c.res, 200, await lidarr.statusFor(rows)); }
  catch (e) { fail(c.res, 502, e.message); }
});
route('GET', '/api/music-requests/search', user, async (c) => {
  if (!lidarr.canRequest(c.user)) return fail(c.res, 403, 'Önskemål av musik är inte tillgängliga');
  const kind = c.q.get('kind') === 'artist' ? 'artist' : 'album';
  const q = String(c.q.get('q') || '').trim().slice(0, 100);
  if (!q) return send(c.res, 200, []);
  try {
    const res = await lidarr.search(kind, q);
    const ok = visibleLib(c.user.id);
    send(c.res, 200, res.map(x => {
      // Mappen som Lidarr importerade till (webhooken) känns igen även när taggarnas titel skiljer sig
      const rq = get('SELECT status, path FROM music_requests WHERE kind=? AND mbid=?', kind, x.mbid);
      const lib = lidarr.inLibrary({ ...x, path: rq?.path || null }, ok);
      return { ...x, poster: lidarr.coverUrl(x.poster), inLibrary: lib ? (lib.albumId ? { album: lib.albumId } : { artist: lib.artistId }) : null, request: rq?.status || null };
    }));
  } catch (e) { fail(c.res, 502, e.message); }
});
async function sendRequest(row) {
  try {
    const r = await lidarr.send(row);
    lidarr.setStatus(row.id, 'sent', r.already ? 'Fanns redan i Lidarr' : null);
    lidarr.resetQueueCache();
  } catch (e) { lidarr.setStatus(row.id, 'failed', String(e.message).slice(0, 300)); throw e; }
}
route('POST', '/api/music-requests', user, async (c) => {
  if (!lidarr.canRequest(c.user)) return fail(c.res, 403, 'Önskemål av musik är inte tillgängliga');
  const { kind, mbid } = await readJson(c.req);
  if (!['album', 'artist'].includes(kind) || !lidarr.MBID.test(String(mbid || ''))) return fail(c.res, 400, 'Ogiltig önskan');
  const ex = get('SELECT * FROM music_requests WHERE kind=? AND mbid=?', kind, String(mbid).toLowerCase());
  if (ex) return send(c.res, 200, mineOnly(c, shape(ex)));
  const open = get("SELECT (SELECT COUNT(*) FROM requests WHERE user_id=? AND status='pending') + (SELECT COUNT(*) FROM music_requests WHERE user_id=? AND status='pending') AS n", c.user.id, c.user.id).n;
  if (open >= 20 && !c.user.is_admin) return fail(c.res, 429, 'Du har redan 20 obesvarade önskemål');
  // Titel, artist och omslag hämtas från Lidarr – inte från webbläsaren
  let x;
  try { x = await lidarr.lookup(kind, String(mbid).toLowerCase()); } catch (e) { return fail(c.res, 502, e.message); }
  if (!x) return fail(c.res, 404, kind === 'artist' ? 'Lidarr hittade inte artisten' : 'Lidarr hittade inte albumet');
  const { row, existing } = lidarr.create(c.user, { ...x, mbid: String(mbid).toLowerCase() });
  if (existing) return send(c.res, 200, mineOnly(c, shape(row)));
  const label = kind === 'artist' ? row.title : `${row.title}${row.artist ? ` – ${row.artist}` : ''}`;
  audit('request_created', { ...ctx(c), detail: `${label} (${kind})` });
  webhooks.emit('request.new', { user: { id: c.user.id, name: c.user.name }, request: { id: row.id, kind, title: row.title, artist: row.artist, year: row.year, mbid: row.mbid, status: row.status || 'pending' } }, { userId: c.user.id });
  if (lidarr.inLibrary(row)) lidarr.setStatus(row.id, 'available');
  else if (trustedRequests(c.user)) { try { await sendRequest(row); } catch (e) { return fail(c.res, 502, e.message); } }
  else notifier.notify('request', msg('Ny önskan'), msg(kind === 'artist' ? '{name} önskar artisten {title}.' : '{name} önskar albumet {title}.', { name: c.user.name, title: label }));
  send(c.res, 200, shape(get('SELECT * FROM music_requests WHERE id=?', row.id)));
});
route('POST', '/api/music-requests/:rid/approve', admin, async (c) => {
  const row = get('SELECT * FROM music_requests WHERE id=?', +c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  try { await sendRequest(row); audit('request_approved', { ...ctx(c), detail: row.title }); send(c.res, 200, shape(get('SELECT * FROM music_requests WHERE id=?', row.id))); }
  catch (e) { fail(c.res, 502, e.message); }
});
route('POST', '/api/music-requests/:rid/decline', admin, async (c) => {
  const { note } = await readJson(c.req);
  if (!get('SELECT id FROM music_requests WHERE id=?', +c.p.rid)) return fail(c.res, 404, 'Finns inte');
  lidarr.setStatus(+c.p.rid, 'declined', String(note || '').slice(0, 200) || null);
  send(c.res, 200, { ok: true });
});
route('DELETE', '/api/music-requests/:rid', user, (c) => {
  const row = get('SELECT * FROM music_requests WHERE id=?', +c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  if (!c.user.is_admin && !(row.user_id === c.user.id && row.status === 'pending')) return fail(c.res, 403, 'Kan inte tas bort');
  run('DELETE FROM music_requests WHERE id=?', row.id);
  send(c.res, 200, { ok: true });
});
