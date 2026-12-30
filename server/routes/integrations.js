// Streamingtjänster ("var kan jag se den?"), Sonarr/Radarr och önskemål, Trakt, scrobbling (ListenBrainz/Last.fm) och notiser.
import { get, setSetting, getSetting, all, run } from '../db.js';
import { trustedRequests } from '../perms.js';
import { fail, send, readJson, clientIp } from '../util.js';
import { audit, auditHooks } from '../auth.js';
import { hasTmdb, scan, tmdbSearch, tmdbTrending, tvdbOf } from '../scanner.js';
import * as notifier from '../notify.js';
import { msg, reqLang } from '../i18n.js';
import * as webhooks from '../webhooks.js';
import * as arr from '../arr.js';
import * as trakt from '../trakt.js';
import * as scrobble from '../scrobble.js';
import * as streaming from '../streaming.js';
import * as lidarr from '../lidarr.js';
import * as cleanup from '../cleanup.js';
import * as pods from '../podcasts.js';
import * as musicmeta from '../musicmeta.js';
import { musicSuggestions, mbQuery, suggestWithin } from '../songalbum.js';
import { route, user, admin, pub, adminHere } from '../http/router.js';
import { ctx, allowedFor, mineOnly, libOk } from '../http/context.js';

// Titel i biblioteket som användaren får se (annars null – en titel i ett otillåtet bibliotek ska inte avslöjas)
const visibleId = (uid, id) => { if (!id) return null; const it = get('SELECT id, library_id, age, parent_id, version_of FROM items WHERE id=?', id); return it && allowedFor(uid, it) ? id : null; };
// ---------- Streamingtjänster ("var kan jag se den?") ----------
route('GET', '/api/items/:id/watch', user, async (c) => {
  let it = get('SELECT * FROM items WHERE id=?', +c.p.id); if (!it || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Finns inte');
  if (it.kind === 'episode') it = get('SELECT * FROM items WHERE id=?', it.parent_id);
  if (!it?.tmdb_id || !hasTmdb()) return send(c.res, 200, null);
  try { send(c.res, 200, await streaming.providersFor(it.kind, it.tmdb_id, it.title)); } catch { send(c.res, 200, null); }
});
route('GET', '/api/streaming/providers', user, async (c) => {
  if (!hasTmdb()) return fail(c.res, 400, 'Kräver en TMDB-nyckel (Administration → Inställningar)');
  try { send(c.res, 200, { region: streaming.region(), mine: streaming.myProviders(), all: await streaming.allProviders() }); } catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
route('PUT', '/api/streaming/mine', admin, async (c) => {
  const { ids } = await readJson(c.req);
  setSetting('my_providers', (Array.isArray(ids) ? ids : []).map(Number).filter(n => n > 0).slice(0, 30).join(','));
  send(c.res, 200, { ok: true });
});
route('GET', '/api/streaming/discover', user, async (c) => {
  if (c.user.max_age != null) return fail(c.res, 403, 'Inte tillgängligt i barnprofiler');
  if (!hasTmdb()) return fail(c.res, 400, 'Kräver en TMDB-nyckel');
  const ids = String(c.q.get('providers') || '').split(',').map(Number).filter(Boolean);
  try {
    const d = await streaming.discover(c.q.get('kind') === 'show' ? 'show' : 'movie', ids, parseInt(c.q.get('page')) || 1, parseInt(c.q.get('genre')) || null);
    for (const r of d.results) r.inLibrary = visibleId(c.user.id, r.inLibrary);
    send(c.res, 200, d);
  }
  catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
route('GET', '/api/streaming/title/:kind/:tid', user, async (c) => {
  if (!hasTmdb()) return fail(c.res, 400, 'Kräver en TMDB-nyckel');
  try { send(c.res, 200, await streaming.providersFor(c.p.kind === 'show' ? 'show' : 'movie', +c.p.tid, String(c.q.get('title') || '').slice(0, 200))); }
  catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});

// ---------- Sonarr/Radarr och önskemål ----------
route('POST', '/api/webhook/arr', pub, async (c) => {
  if (!arr.checkKey(c.q.get('key'))) { audit('webhook_denied', { ip: clientIp(c.req) }); return fail(c.res, 403, 'Fel nyckel'); }
  const b = await readJson(c.req, 2 << 20);
  const w = arr.parseWebhook(b);
  if (arr.SCAN_EVENTS.test(w.event)) { for (const id of w.libIds) scan(id); console.log(`[arr] ${w.event}: ${w.title || ''} → skannar`); }
  send(c.res, 200, { ok: true, event: w.event, scanned: arr.SCAN_EVENTS.test(w.event) ? w.libIds.length : 0 });
});
const canRequest = arr.canRequest;
const reqShape = (r) => ({ id: r.id, kind: r.kind, tmdbId: r.tmdb_id, title: r.title, year: r.year, poster: r.poster, overview: r.overview, status: r.status, note: r.note,
  user: r.user_name, userId: r.user_id, created: r.created, ...arr.stepsOf(r), returning: !!r.came_back });
// Träffarna från TMDB med det servern vet: finns i biblioteket, redan önskad, finns på en tjänst ni har
async function requestHits(c, kind, res) {
  const mine = streaming.myProviders().length > 0;
  return Promise.all(res.map(async r => {
    const lib = { id: visibleId(c.user.id, get('SELECT id FROM items WHERE tmdb_id=? AND kind=? AND version_of IS NULL', r.id, kind)?.id) };
    let rq = get('SELECT id, status, user_id FROM requests WHERE tmdb_id=? AND kind=?', r.id, kind);
    // Rensad här (server/cleanup.js) och inte önskad tillbaka än: kan önskas igen och godkänns då direkt. En rensad film
    // som skanningen inte hunnit ta bort räknas inte som att den finns.
    const back = returnOk(c.user, cleanup.returningFor(kind, r.id));
    if (back) {
      if (rq?.status !== 'pending') rq = null;
      if (kind === 'movie' && lib.id && !get('SELECT 1 AS x FROM items WHERE id=? AND missing_since IS NULL', lib.id)) lib.id = null;
    }
    // Finns den redan på en tjänst ni har? Då behöver den inte laddas ner.
    const streams = mine && !lib.id ? (await streaming.providersFor(kind, r.id, r.title).catch(() => null))?.onMine || [] : [];
    // requestId (nytt): bara för den egna önskan (administratören: alla) – nedladdningsstatusen hämtas med /api/requests/progress
    return { ...r, kind, inLibrary: lib?.id || null, request: rq?.status || null, requestId: rq && seesRequest(c.user, rq) ? rq.id : null, streaming: streams,
      ...(back ? { returning: true, returningSeasons: back.seasons } : {}) };
  }));
}
route('GET', '/api/requests/search', user, async (c) => {
  if (!canRequest(c.user)) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  if (!hasTmdb()) return fail(c.res, 400, 'Kräver en TMDB-nyckel (Administration → Inställningar)');
  const kind = c.q.get('kind') === 'show' ? 'show' : 'movie';
  try { send(c.res, 200, await requestHits(c, kind, await tmdbSearch(kind, String(c.q.get('q') || '').slice(0, 100), null))); }
  catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
// Förslag när man inte sökt än: veckans populära hos TMDB (samma form som sökningen). Listan sparas 6 timmar per
// typ och språk, så att sidan inte frågar TMDB varje gång den öppnas.
const popular = new Map();
route('GET', '/api/requests/popular', user, async (c) => {
  if (!canRequest(c.user)) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  if (!hasTmdb()) return fail(c.res, 400, 'Kräver en TMDB-nyckel (Administration → Inställningar)');
  const kind = c.q.get('kind') === 'show' ? 'show' : 'movie';
  const key = kind + ':' + getSetting('language', 'sv-SE');
  try {
    let hit = popular.get(key);
    if (!hit || Date.now() - hit.at > 6 * 3600e3) { hit = { at: Date.now(), list: await tmdbTrending(kind) }; popular.set(key, hit); }
    send(c.res, 200, await requestHits(c, kind, hit.list));
  } catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
// Förslag att önska när sökningen i appen inte hittar det man letar efter: filmer och serier (TMDB, som sökningen ovan),
// poddar (Apples poddkatalog, server/podcasts.js) och musik (Lidarr, och för låtar albumet de finns på via MusicBrainz:
// server/songalbum.js). En del som inte går (inte inställd, inte tillåten, tjänsten svarar inte) blir null respektive en
// tom lista – resten visas ändå. Bara för profiler som får önska (aldrig barnprofiler).
route('GET', '/api/requests/suggest', user, async (c) => {
  const media = canRequest(c.user), music = lidarr.canRequest(c.user);
  if (!media && !music) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  const q = String(c.q.get('q') || '').normalize('NFC').trim().slice(0, 100);
  const out = { movies: null, shows: null, podcasts: null, music: null, musicNote: null };
  if (q.length < 2) return send(c.res, 200, out);
  // ?only=movies|shows|podcasts|music: bara den sorten (sidan Önskningar med Poddar eller Musik vald) – en podd ska inte
  // vänta på Lidarr och MusicBrainz
  const only = ['movies', 'shows', 'podcasts', 'music'].includes(c.q.get('only')) ? c.q.get('only') : null;
  const want = (k) => !only || only === k;
  const tmdb = media && hasTmdb();
  const hits = (kind) => tmdbSearch(kind, q, null).then(r => requestHits(c, kind, r.slice(0, 8))).catch(() => []);
  const podcasts = () => pods.search(q).then(list => list.slice(0, 8).map(p => ({ ...p,
    art: p.art ? '/api/podcasts/search/art?u=' + encodeURIComponent(p.art) : null, added: get('SELECT id FROM podcasts WHERE url=?', p.feed)?.id || null }))).catch(() => []);
  const songs = () => musicSuggestions(q, {
    albums: (t) => lidarr.search('album', t), artists: (t) => lidarr.search('artist', t),
    recordings: (t) => musicmeta.searchRecordings(mbQuery(t)),
    lookupAlbum: async (mbid) => { const h = await lidarr.lookup('album', mbid); if (!h) return null; const { raw: _r, ...x } = h; return x; }
  }).then(r => ({ note: r.note, items: r.items.map(x => {
    const rq = get('SELECT status, path FROM music_requests WHERE kind=? AND mbid=?', x.kind, x.mbid);
    const lib = lidarr.inLibrary({ ...x, path: rq?.path || null }, (libId) => libOk(c.user.id, libId));
    return { ...x, poster: lidarr.coverUrl(x.poster), inLibrary: lib ? (lib.albumId ? { album: lib.albumId } : { artist: lib.artistId }) : null, request: rq?.status || null };
  }) })).catch(() => ({ note: null, items: [] }));
  // Varje tjänst får en egen tidsgräns (suggestWithin), så att svaret hinner fram innan appen ger upp. Musiken kan ta
  // länge (Lidarr söker hos MusicBrainz): hinner den inte blir listan tom med förklaringen "slow".
  const [movies, shows, pl, mu] = await Promise.all([
    tmdb && want('movies') ? suggestWithin(hits('movie'), 15000, []) : null,
    tmdb && want('shows') ? suggestWithin(hits('show'), 15000, []) : null,
    want('podcasts') ? suggestWithin(podcasts(), 15000, []) : null,
    music && want('music') ? suggestWithin(songs(), 22000, { note: 'slow', items: [] }) : null]);
  Object.assign(out, { movies, shows, podcasts: pl, music: mu?.items ?? null, musicNote: mu?.note ?? null });
  send(c.res, 200, out);
});
// Får titeln, som rensats här, önskas tillbaka och godkännas direkt av den här användaren? Användaren måste få önska alls
// (canRequest), se biblioteket den låg i och klara åldersgränsen. Annars gäller de vanliga reglerna.
function returnOk(u, back) {
  if (!back || !canRequest(u)) return null;
  if (back.libraryId != null && get('SELECT 1 AS x FROM libraries WHERE id=?', back.libraryId) && !libOk(u.id, back.libraryId)) return null;
  if (u.max_age != null && back.age != null && back.age > u.max_age) return null;
  return back;
}
async function sendRequest(row, back = null) {
  if (!arr.configured(row.kind)) { arr.setStatus(row.id, 'approved', 'Godkänd – lägg till manuellt (Radarr/Sonarr är inte inställt)'); return; }
  try {
    // TVDB-id för en rensad serie finns sparat (Sonarr behöver det, och TMDB behövs då inte)
    const r = await arr.send(row, back?.tvdb ? async () => back.tvdb : tvdbOf);
    arr.setArrId(row.id, r.id);
    // Säsonger som rensningen tog bort: serien finns kvar i Sonarr med säsongerna obevakade – bevaka och sök dem
    if (back && row.kind === 'show' && back.seasons.length && r.id && !r.searched) await arr.restoreSeasons(r.id, back.seasons);
    const note = back ? 'Godkänd direkt – den fanns här förut' : r.already ? 'Fanns redan i ' + (row.kind === 'movie' ? 'Radarr' : 'Sonarr') : null;
    arr.setStatus(row.id, 'sent', note);
    if (back) cleanup.markRestored(back.ids);
    arr.clearStatusCache();
  }
  catch (e) { arr.setStatus(row.id, 'failed', e.message); throw e; }
}
// Administratören ser alla önskningar, andra bara sina egna (barnprofiler inga)
const seesRequest = (u, r) => u.max_age == null && (!!u.is_admin || r.user_id === u.id);
const visibleRequests = (c, where = '1', p = []) => { const u = c.user; return u.max_age != null ? []
  : adminHere(c) ? all(`SELECT * FROM requests WHERE ${where} ORDER BY created DESC LIMIT 300`, ...p)
  : all(`SELECT * FROM requests WHERE user_id=? AND ${where} ORDER BY created DESC LIMIT 300`, u.id, ...p); };
route('GET', '/api/requests', user, (c) => send(c.res, 200, {
  canRequest: canRequest(c.user), radarr: arr.configured('movie'), sonarr: arr.configured('show'), autoApprove: trustedRequests(c.user),
  all: adminHere(c), items: visibleRequests(c).map(reqShape)
}));
// Nedladdningsstatus från Radarr/Sonarr (kön, filmen/serien) för de önskningar man ser. ?ids=1,2 eller ?kind=&tmdbId=
route('GET', '/api/requests/progress', user, async (c) => {
  const ids = String(c.q.get('ids') || '').split(',').map(Number).filter(n => n > 0).slice(0, 100);
  const tmdb = +c.q.get('tmdbId') || 0, kind = c.q.get('kind') === 'show' ? 'show' : 'movie';
  let rows = visibleRequests(c, "status IN ('sent','available')");
  if (ids.length) rows = rows.filter(r => ids.includes(r.id));
  else if (tmdb) rows = rows.filter(r => r.tmdb_id === tmdb && r.kind === kind);
  const dl = await arr.progress(rows);
  const items = {};
  for (const [id, d] of dl) {
    const { path: _p, libraryId, ...rest } = d;
    items[id] = { ...rest, libraryId: visibleId(c.user.id, libraryId) };
  }
  send(c.res, 200, { items, at: Date.now() });
});
// Bakgrundskontrollen (server/arr.js watch): har Radarr/Sonarr filen men webhooken inte hörts skannas biblioteket
arr.startWatch((p) => { for (const id of arr.libIdsFor(p)) scan(id); });
route('POST', '/api/requests', user, async (c) => {
  if (!canRequest(c.user)) return fail(c.res, 403, 'Önskemål är inte tillgängliga');
  const { kind, tmdbId, title, year, poster, overview } = await readJson(c.req);
  if (!['movie', 'show'].includes(kind) || !(+tmdbId > 0) || !title) return fail(c.res, 400, 'Ogiltig önskan');
  if (poster && !/^https:\/\/image\.tmdb\.org\//.test(poster)) return fail(c.res, 400, 'Ogiltig bild');
  const open = get("SELECT COUNT(*) AS n FROM requests WHERE user_id=? AND status='pending'", c.user.id).n;
  if (open >= 20 && !c.user.is_admin) return fail(c.res, 429, 'Du har redan 20 obesvarade önskemål');
  // Titeln fanns här förut och rensades (server/cleanup.js): önskan godkänns direkt, oavsett om användaren annars behöver
  // godkännande. En gammal önskan av samma titel (t.ex. "finns") används igen för den nya.
  const back = returnOk(c.user, cleanup.returningFor(kind, +tmdbId));
  let { row, existing } = arr.create(c.user, { kind, tmdbId: +tmdbId, title, year: +year || null, poster, overview });
  if (existing && back) {
    run("UPDATE requests SET user_id=?, user_name=?, status='pending', note=NULL, created=?, updated=NULL, pushed=NULL, delivered=NULL WHERE id=?", c.user.id, c.user.name, Math.floor(Date.now() / 1000), row.id);
    row = get('SELECT * FROM requests WHERE id=?', row.id); existing = false;
  }
  if (existing) return send(c.res, 200, mineOnly(c, reqShape(row)));
  if (back) run('UPDATE requests SET came_back=1 WHERE id=?', row.id);
  audit('request_created', { ...ctx(c), detail: `${title} (${kind})${back ? ' – fanns här förut, godkänd direkt' : ''}` });
  webhooks.emit('request.new', { user: { id: c.user.id, name: c.user.name }, request: { id: row.id, kind, title, year: +year || null, tmdbId: +tmdbId, status: row.status || 'pending' } }, { userId: c.user.id });
  if (back || trustedRequests(c.user)) { try { await sendRequest(row, back); } catch (e) { return fail(c.res, 502, e.message); } }
  else notifier.notify('request', msg('Ny önskan'), msg(kind === 'movie' ? '{name} önskar filmen {title}.' : '{name} önskar serien {title}.', { name: c.user.name, title: `${title}${year ? ` (${year})` : ''}` }));
  send(c.res, 200, reqShape(get('SELECT * FROM requests WHERE id=?', row.id)));
});
route('POST', '/api/requests/:rid/approve', admin, async (c) => {
  const row = get('SELECT * FROM requests WHERE id=?', +c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  try { await sendRequest(row, row.came_back ? cleanup.returningFor(row.kind, row.tmdb_id) : null); arr.pushRequester(row, 'approved', { actor: c.user.id }); audit('request_approved', { ...ctx(c), detail: row.title }); send(c.res, 200, reqShape(get('SELECT * FROM requests WHERE id=?', row.id))); }
  catch (e) { fail(c.res, 502, e.message); }
});
route('POST', '/api/requests/:rid/decline', admin, async (c) => {
  const { note } = await readJson(c.req);
  arr.setStatus(+c.p.rid, 'declined', String(note || '').slice(0, 200) || null);
  const row = get('SELECT * FROM requests WHERE id=?', +c.p.rid); if (row) arr.pushRequester(row, 'declined', { actor: c.user.id });
  send(c.res, 200, { ok: true });
});
route('DELETE', '/api/requests/:rid', user, (c) => {
  const row = get('SELECT * FROM requests WHERE id=?', +c.p.rid); if (!row) return fail(c.res, 404, 'Finns inte');
  if (!c.user.is_admin && !(row.user_id === c.user.id && row.status === 'pending')) return fail(c.res, 403, 'Kan inte tas bort');
  run('DELETE FROM requests WHERE id=?', row.id);
  send(c.res, 200, { ok: true });
});
route('GET', '/api/integrations', admin, (c) => send(c.res, 200, {
  radarrUrl: getSetting('radarr_url', process.env.RADARR_URL || ''), radarrKeySet: !!getSetting('radarr_key', process.env.RADARR_API_KEY || ''),
  radarrProfile: +getSetting('radarr_profile', '0'), radarrRoot: getSetting('radarr_root', ''),
  sonarrUrl: getSetting('sonarr_url', process.env.SONARR_URL || ''), sonarrKeySet: !!getSetting('sonarr_key', process.env.SONARR_API_KEY || ''),
  sonarrProfile: +getSetting('sonarr_profile', '0'), sonarrRoot: getSetting('sonarr_root', ''),
  pathMap: getSetting('arr_path_map', process.env.ARR_PATH_MAP || ''), webhookPath: `/api/webhook/arr?key=${arr.webhookKey()}`,
  requestsEnabled: getSetting('requests_enabled', '1') === '1', requestsAuto: getSetting('requests_auto', '0') === '1',
  traktClientId: getSetting('trakt_client_id', process.env.TRAKT_CLIENT_ID || ''), traktSecretSet: !!getSetting('trakt_client_secret', process.env.TRAKT_CLIENT_SECRET || ''),
  lastfmApiKey: getSetting('lastfm_api_key', process.env.LASTFM_API_KEY || ''), lastfmSecretSet: !!getSetting('lastfm_secret', process.env.LASTFM_SECRET || '')
}));
route('PUT', '/api/integrations', admin, async (c) => {
  const b = await readJson(c.req);
  for (const k of ['radarr', 'sonarr']) {
    if (typeof b[k + 'Url'] === 'string') {
      const u = b[k + 'Url'].trim().replace(/\/+$/, '');
      if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return fail(c.res, 400, 'Adressen ska vara t.ex. http://192.168.1.10:7878');
      setSetting(k + '_url', u);
    }
    if (typeof b[k + 'Key'] === 'string' && b[k + 'Key']) setSetting(k + '_key', b[k + 'Key'].trim());
    if (b[k + 'Profile'] != null) setSetting(k + '_profile', parseInt(b[k + 'Profile']) || 0);
    if (typeof b[k + 'Root'] === 'string') setSetting(k + '_root', b[k + 'Root']);
  }
  if (typeof b.pathMap === 'string') setSetting('arr_path_map', b.pathMap.trim().slice(0, 500));
  if (b.requestsEnabled != null) setSetting('requests_enabled', b.requestsEnabled ? '1' : '0');
  if (b.requestsAuto != null) setSetting('requests_auto', b.requestsAuto ? '1' : '0');
  if (typeof b.traktClientId === 'string') setSetting('trakt_client_id', b.traktClientId.trim());
  if (typeof b.traktSecret === 'string' && b.traktSecret) setSetting('trakt_client_secret', b.traktSecret.trim());
  const lfKey = getSetting('lastfm_api_key', ''), lfSecret = getSetting('lastfm_secret', '');
  if (typeof b.lastfmApiKey === 'string') setSetting('lastfm_api_key', b.lastfmApiKey.trim().slice(0, 100));
  if (typeof b.lastfmSecret === 'string' && b.lastfmSecret) setSetting('lastfm_secret', b.lastfmSecret.trim().slice(0, 100));
  if (lfKey !== getSetting('lastfm_api_key', '') || lfSecret !== getSetting('lastfm_secret', '')) scrobble.lastfmAppChanged();
  if (b.newWebhookKey) setSetting('arr_webhook_key', '');
  audit('settings_changed', { ...ctx(c), detail: 'integrationer' });
  send(c.res, 200, { ok: true });
});
route('GET', '/api/integrations/arr-options', admin, async (c) => {
  try { send(c.res, 200, await arr.options(c.q.get('kind') === 'show' ? 'show' : 'movie')); } catch (e) { fail(c.res, 502, e.message); }
});
// Trakt (per användare)
route('GET', '/api/me/trakt', user, (c) => send(c.res, 200, trakt.info(c.user.id)));
route('POST', '/api/me/trakt/connect', user, async (c) => { try { send(c.res, 200, await trakt.startDevice(c.user.id)); } catch (e) { fail(c.res, 400, e.message); } });
route('POST', '/api/me/trakt/poll', user, async (c) => { try { send(c.res, 200, await trakt.pollDevice(c.user.id)); } catch (e) { fail(c.res, 502, e.message); } });
route('POST', '/api/me/trakt/sync', user, async (c) => { try { send(c.res, 200, await trakt.sync(c.user.id)); } catch (e) { fail(c.res, 502, 'Trakt: ' + e.message); } });
route('DELETE', '/api/me/trakt', user, (c) => { trakt.disconnect(c.user.id); send(c.res, 200, { ok: true }); });

// Scrobbling av musik (per person; barnprofiler kan inte koppla och ärver ingen koppling). Token/sessionsnyckel lämnas aldrig ut.
const scrobbleFail = (c, e) => fail(c.res, e.kind === 'temp' ? 502 : 400, e.message);
const adultOnly = (c) => { if (c.user.max_age == null) return true; fail(c.res, 403, 'Inte tillgängligt i barnprofiler'); return false; };
route('GET', '/api/me/scrobble', user, (c) => send(c.res, 200, scrobble.info(c.user)));
route('PUT', '/api/me/scrobble/listenbrainz', user, async (c) => {
  if (!adultOnly(c)) return;
  const { token } = await readJson(c.req);
  try { await scrobble.connectListenBrainz(c.user.id, token); send(c.res, 200, scrobble.info(c.user)); } catch (e) { scrobbleFail(c, e); }
});
route('POST', '/api/me/scrobble/lastfm/connect', user, async (c) => {
  if (!adultOnly(c)) return;
  try { send(c.res, 200, await scrobble.startLastfm(c.user.id)); } catch (e) { scrobbleFail(c, e); }
});
route('POST', '/api/me/scrobble/lastfm/poll', user, async (c) => {
  if (!adultOnly(c)) return;
  try { send(c.res, 200, await scrobble.pollLastfm(c.user.id)); } catch (e) { scrobbleFail(c, e); }
});
route('DELETE', '/api/me/scrobble/:service', user, (c) => {
  if (!scrobble.SERVICES.includes(c.p.service)) return fail(c.res, 404, 'Okänd tjänst');
  scrobble.disconnect(c.user.id, c.p.service); send(c.res, 200, scrobble.info(c.user));
});

// Notiser och uppdateringar
auditHooks.push(notifier.onAudit);
route('GET', '/api/notify', admin, (c) => send(c.res, 200, { kind: getSetting('notify_kind', process.env.NOTIFY_KIND || 'none'), url: getSetting('notify_url', process.env.NOTIFY_URL || ''),
  user: getSetting('notify_user', process.env.NOTIFY_USER || ''), tokenSet: !!getSetting('notify_token', process.env.NOTIFY_TOKEN || ''),
  events: getSetting('notify_events', notifier.DEFAULT_EVENTS).split(',').filter(Boolean), kinds: notifier.KINDS, allEvents: notifier.EVENTS,
  // Larmens språk – innan någon tjänst ställts in föreslås språket för den som ställer in den
  lang: getSetting('notify_lang', '') || (getSetting('notify_kind', process.env.NOTIFY_KIND || 'none') === 'none' ? reqLang(c.req) : notifier.alarmLang()),
  recent: notifier.sent.slice(-10).reverse() }));
route('PUT', '/api/notify', admin, async (c) => {
  const b = await readJson(c.req);
  if (b.lang != null && !notifier.LANGS.includes(b.lang)) return fail(c.res, 400, 'Okänt språk');
  if (b.kind != null) { if (!notifier.KINDS.includes(b.kind)) return fail(c.res, 400, 'Okänd typ'); setSetting('notify_kind', b.kind); }
  if (typeof b.url === 'string') {
    const u = b.url.trim();
    if (u && !/^https?:\/\/[^\s]+$/i.test(u)) return fail(c.res, 400, 'Adressen ska börja med http:// eller https://');
    setSetting('notify_url', u);
  }
  if (typeof b.user === 'string') setSetting('notify_user', b.user.trim().slice(0, 200));
  if (typeof b.token === 'string' && b.token) setSetting('notify_token', b.token.trim().slice(0, 500));
  if (Array.isArray(b.events)) setSetting('notify_events', b.events.filter(e => notifier.EVENTS[e]).join(','));
  // Larmens språk: valt i formuläret, annars (första gången en tjänst ställs in) språket för den som ställer in den
  if (b.lang != null) setSetting('notify_lang', b.lang);
  else if (b.kind && b.kind !== 'none' && !getSetting('notify_lang', '')) setSetting('notify_lang', reqLang(c.req));
  audit('settings_changed', { ...ctx(c), detail: 'notiser' });
  send(c.res, 200, { ok: true });
});
route('POST', '/api/notify/test', admin, async (c) => {
  try { await notifier.notify('test', msg('Testnotis'), msg('Det fungerar! Så här ser larm från BraXhn TV ut.'), { force: true }); send(c.res, 200, { ok: true }); }
  catch (e) { fail(c.res, 502, 'Kunde inte skicka: ' + e.message); }
});
