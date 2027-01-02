// Bibliotek och titlar: bibliotek, skanning, startsida, bläddring, titelsidor, framsteg, matchning,
// Min lista, samlingar, förhandsbilder, bilder, skådespelare, trailers och årssammanfattning.
import fs from 'node:fs';
import path from 'node:path';
import { all, run, later, get, now, tx, getSetting, IMAGES } from '../db.js';
import { send, readJson, readJsonLoose, str, fail, streamFile, MIME, clientIp, syncAt } from '../util.js';
import { audit, createSession } from '../auth.js';
import { scan, removeImages, status as scanStatus, refreshItem, extractThumb, tmdbMatchSearch, tmdb, hasTmdb, forgetFolder, parseMovie, matchQuery } from '../scanner.js';
import { titleHints } from '../match.js';
import { rootsOf, setRoots, nested, MAX_ROOTS, relOf, libraryView } from '../libpaths.js';
import { imageFile, seasonPosters, hasLocal } from '../localmeta.js';
import * as itemmeta from '../itemmeta.js';
import * as st from '../stream.js';
import * as act from '../activity.js';
import * as trick from '../trickplay.js';
import * as peek from '../peek.js';
import * as trakt from '../trakt.js';
import * as people from '../people.js';
import * as trailers from '../trailers.js';
import * as wrapped from '../wrapped.js';
import * as ver from '../versions.js';
import * as screen from '../screentime.js';
import * as follows from '../follows.js';
import * as ccol from '../customcollections.js';
import * as calendar from '../calendar.js';
import * as homes from '../homeshelves.js';
import * as playprefs from '../playprefs.js';
import * as libfilter from '../libfilter.js';
import * as serieshuffle from '../serieshuffle.js';
import { sendSized } from '../imgsize.js';
import { reqLang, subsIn, tr } from '../i18n.js';
import { isWatched, startedSql, correctedDuration } from '../resume.js';
import * as photos from '../photos.js';
import { atHomeForQuality } from '../homewan.js';
import * as ebooks from '../ebooks.js';
import * as prestart from '../prestart.js';
import { route, user, admin, img, adminAnywhere, isTrusted, curate } from '../http/router.js';
import { forgetPhotoLibs, insideMedia, MEDIA_ROOT, ctx, listItems, itemsByIds, ageFilter, PROG, FROM, MAIN_ONLY, allowedFor, oneItem, similarTo, chaptersOf, groupNewEpisodes, invalidateProfile, screenBlock, libOk, restricted, otherProfile, forgetEpisodeRuntime } from '../http/context.js';

// Bibliotek. Fälten i svaret (l.*: id, name, type, path, anime, nfo, home_video, count) läses av apparna – bara tillägg.
// paths = alla bibliotekets mappar (path är den första).
// Bara de bibliotek användaren får se (rättigheter per användare, perms.js). Fotobibliotek (typen 'photo') bara för
// webben – apparna känner inte till typen och skulle visa det som ett tomt filmbibliotek – och för barnprofiler bara
// när administratören tillåtit det (photos.canSeeLib). E-boksbibliotek (typen 'ebook') likadant (ebooks.canSeeLib).
// "Fortsätt läsa" (reading) på startsidan är ett nytt fält som apparna inte läser.
// Begränsade profiler (åldersgräns, egna bibliotek): count räknar bara titlarna som profilen får se, med samma filter
// som listorna (ageFilter) – förut visade Filmer "2 titlar" för en barnprofil som bara fick en tom lista.
const ROW_TYPES = ['music', 'audiobook', 'photo', 'ebook'];
function visibleCounts(uid) {
  const age = ageFilter(uid);
  return new Map(all(`SELECT i.library_id AS id, COUNT(*) AS n FROM items i LEFT JOIN items s ON s.id=i.parent_id
    WHERE i.kind IN('movie','show')${MAIN_ONLY}${age.sql} GROUP BY i.library_id`, ...age.params).map(r => [r.id, r.n]));
}
route('GET', '/api/libraries', user, (c) => { const vis = restricted(c.user.id) ? visibleCounts(c.user.id) : null; send(c.res, 200, all(`SELECT l.*,
  CASE WHEN l.type='music' THEN (SELECT COUNT(*) FROM albums a WHERE a.library_id=l.id AND a.missing_since IS NULL)
  WHEN l.type='audiobook' THEN (SELECT COUNT(*) FROM books b WHERE b.library_id=l.id AND b.missing_since IS NULL)
  WHEN l.type='photo' THEN (SELECT COUNT(*) FROM photos p WHERE p.library_id=l.id)
  WHEN l.type='ebook' THEN (SELECT COUNT(*) FROM ebooks e WHERE e.library_id=l.id AND e.missing_since IS NULL)
  ELSE (SELECT COUNT(*) FROM items i WHERE i.library_id=l.id AND i.kind IN('movie','show') AND i.version_of IS NULL AND i.missing_since IS NULL) END AS count FROM libraries l ORDER BY l.type IN ('music','audiobook','photo','ebook'), l.type, l.name`)
  .filter(l => l.type === 'photo' ? c.user.kind !== 'app' && photos.canSeeLib(c.user.id, l) : l.type === 'ebook' ? c.user.kind !== 'app' && ebooks.canSeeLib(c.user.id, l) : libOk(c.user.id, l.id)).map(l => {
    if (vis && !ROW_TYPES.includes(l.type)) l.count = vis.get(l.id) || 0;
    // Allt (sökvägar och inställningar) bara för administratörer – admin-sidan och första start visar dem
    return libraryView(l, c.user.is_admin);
  })); });
/** Kontrollera bibliotekets mappar: finns, ligger under MEDIA_ROOT (realpath), inga dubbletter och ingen i en annan */
function checkPaths(list) {
  const out = [];
  if (!Array.isArray(list)) return { error: 'Ange bibliotekets mappar' };
  for (const p of list.slice(0, MAX_ROOTS + 1)) {
    const real = insideMedia(String(p || ''));
    if (!real) return { error: `Mappen ${String(p || '').slice(0, 200)} måste finnas och ligga under ${MEDIA_ROOT}` };
    try { if (!fs.statSync(real).isDirectory()) return { error: `${real} är ingen mapp` }; } catch { return { error: `Mappen ${real} går inte att läsa` }; }
    if (!out.includes(real)) out.push(real);
  }
  if (!out.length) return { error: 'Biblioteket behöver minst en mapp' };
  if (out.length > MAX_ROOTS) return { error: `Högst ${MAX_ROOTS} mappar per bibliotek` };
  const n = nested(out);
  if (n) return { error: `${n[0]} ligger i ${n[1]}. Välj bara en av dem` };
  return { paths: out };
}
route('POST', '/api/libraries', admin, async (c) => {
  const b = await readJson(c.req), { type, path: p, paths, anime, nfo, homeVideo, kids } = b, name = str(b.name);
  if (!name.trim() || !['movie', 'show', 'music', 'audiobook', 'photo', 'ebook'].includes(type)) return fail(c.res, 400, 'Namn och typ krävs');
  const chk = checkPaths(Array.isArray(paths) ? paths : [p]);
  if (chk.error) return fail(c.res, 400, chk.error);
  const real = chk.paths[0];
  const id = Number(run('INSERT INTO libraries(name,type,path,anime,nfo,home_video) VALUES(?,?,?,?,?,?)', name.trim().slice(0, 60), type, real,
    anime && type === 'show' ? 1 : 0, nfo === false ? 0 : 1, homeVideo && type === 'movie' ? 1 : 0).lastInsertRowid);
  if (chk.paths.length > 1) setRoots(id, chk.paths);
  // Foto- och e-boksbibliotek: barnprofiler ser det bara om administratören väljer det (standard nej)
  if ((type === 'photo' || type === 'ebook') && kids === true) run('UPDATE libraries SET kids=1 WHERE id=?', id);
  forgetPhotoLibs();
  audit('library_added', { ...ctx(c), detail: `${name.trim()} (${chk.paths.join(', ')})` });
  act.watchLibraries(scan);
  scan(id);
  send(c.res, 200, { id });
});
route('DELETE', '/api/libraries/:id', admin, (c) => {
  for (const r of all('SELECT id FROM items WHERE library_id=?', c.p.id)) removeImages(r.id);
  audit('library_removed', { ...ctx(c), detail: get('SELECT name FROM libraries WHERE id=?', c.p.id)?.name });
  run('DELETE FROM libraries WHERE id=?', c.p.id);
  forgetPhotoLibs();
  act.watchLibraries(scan);
  send(c.res, 200, { ok: true });
});
route('POST', '/api/libraries/:id/scan', admin, (c) => { scan(+c.p.id); send(c.res, 200, { ok: true }); });
route('POST', '/api/scan', admin, (c) => { scan(); send(c.res, 200, { ok: true }); });
// Status för skanningen. Bara administratören får allt (varningarna nämner sökvägar och bibliotekens namn)
route('GET', '/api/scan', user, (c) => {
  if (c.user.is_admin) return send(c.res, 200, scanStatus);
  // Bara det som inte nämner något bibliotek: nya fält i scanStatus (t.ex. scanned = alla biblioteks namn) följer inte med av sig själva
  const { running, phase, done, total, last, started, analysis } = scanStatus;
  send(c.res, 200, { running, phase, done, total, last, started, analysis: analysis ? { running: !!analysis.running } : analysis });
});
route('GET', '/api/fs', admin, (c) => {
  const p = insideMedia(c.q.get('path') || MEDIA_ROOT);
  if (!p) return fail(c.res, 400, 'Ogiltig sökväg');
  let dirs = [];
  try { dirs = fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name).sort(); } catch {}
  send(c.res, 200, { path: p, parent: p === MEDIA_ROOT ? null : path.dirname(p), dirs });
});

// Bläddra
const CONTINUE_MAX = 20;
// Fortsätt titta: bara det man sett minst 2 minuter av (korta klipp: en fjärdedel) – ett avsnitt man bara tittat in i
// (provat, startat av misstag) ska inte ligga där. Gränsen finns i server/resume.js; under den börjar titeln om från början.
route('GET', '/api/home', user, (c) => {
  const uid = c.user.id;
  // Även sedda titlar som man börjat se om räknas
  // Framsteg från Blanda (progress.shuffled) räknas inte – ordningen i serien ska inte rubbas av ett slumpat avsnitt
  const cont = listItems(uid, `i.kind IN('movie','episode') AND ${startedSql()} AND COALESCE(p.shuffled,0)=0`, [], 'p.updated DESC', CONTINUE_MAX);
  // Senaste aktivitet per titel: halvsedda efter sitt framsteg, "nästa avsnitt" efter seriens senaste tittande
  const at = new Map(cont.length ? all(`SELECT item_id, updated FROM progress WHERE user_id=? AND item_id IN (${cont.map(() => '?').join(',')})`,
    uid, ...cont.map(x => x.id)).map(r => [r.item_id, r.updated]) : []);
  // "Nästa avsnitt" för serier man håller på med. Bara sedda/påbörjade avsnitt räknas – att markera som osedd
  // skriver också framsteg (position 0) men betyder inte att man håller på med serien.
  const shows = all(`SELECT e.parent_id AS sid, MAX(p.updated) AS t FROM progress p JOIN items e ON e.id=p.item_id
    WHERE p.user_id=? AND e.kind='episode' AND p.shuffled=0 AND (p.watched=1 OR ${startedSql('p.position', 'e.duration')}) GROUP BY e.parent_id
    HAVING MAX(p.updated) > COALESCE((SELECT h.at FROM continue_hidden h WHERE h.user_id=p.user_id AND h.item_id=e.parent_id), -1)
    ORDER BY t DESC LIMIT 20`, uid);
  const have = new Set(cont.map(x => x.show).filter(Boolean));
  for (const s of shows) {
    if (have.has(s.sid)) continue;
    // Senast sedda avsnittet hämtas separat (som underfråga kördes den en gång per avsnitt – långsamt för långa serier)
    // CROSS JOIN: seriens avsnitt först, inte alla användarens progress-rader (se PROG i http/context.js)
    const last = get(`SELECT MAX(e.season*10000+e.episode) AS m FROM items e CROSS JOIN progress q
      WHERE e.parent_id=? AND q.user_id=? AND q.item_id=e.id AND q.watched=1 AND q.shuffled=0`, s.sid, uid)?.m ?? -1;
    // Specialavsnitt (säsong 0) föreslås bara när serien inte har några vanliga säsonger
    const next = listItems(uid, `i.parent_id=? AND COALESCE(p.watched,0)=0 AND (i.season*10000+i.episode) > ?
      AND (i.season > 0 OR NOT EXISTS (SELECT 1 FROM items x WHERE x.parent_id=i.parent_id AND x.season > 0))`,
      [s.sid, last], 'i.season, i.episode', 1)[0];
    if (next) { cont.push(next); at.set(next.id, s.t); }
  }
  // Allt sorteras ihop på senaste aktivitet (ett nyss sett avsnitts serie före en halvsedd film från förra veckan)
  cont.sort((a, b) => (at.get(b.id) || 0) - (at.get(a.id) || 0));
  cont.length = Math.min(cont.length, CONTINUE_MAX);
  // Musik och ljudböcker har egna startsidor (och inga titlar i items)
  const rows = all("SELECT * FROM libraries WHERE type NOT IN ('music','audiobook','photo','ebook') ORDER BY name").filter(l => libOk(uid, l.id)).map(l => {
    const row = { library: libraryView(l, c.user.is_admin), title: tr(reqLang(c.req), 'Nytt i {name}', { name: l.name }), items: listItems(uid, `i.library_id=? AND i.kind=?`, [l.id, l.type], 'i.added DESC', 24) };
    // Serier: nya avsnitt grupperade per säsong (nytt fält – items är oförändrat för apparna)
    if (l.type === 'show') row.seasons = groupNewEpisodes(listItems(uid, `i.library_id=? AND i.kind='episode'`, [l.id],
      'i.added DESC, i.season DESC, i.episode DESC', 400, 0, { slim: true }), 24);
    return row;
  });
  const watchlist = listItems(uid, 'i.id IN (SELECT item_id FROM watchlist WHERE user_id=p_uid.uid)', [], '(SELECT added FROM watchlist w WHERE w.user_id=p_uid.uid AND w.item_id=i.id) DESC', 30);
  const forYou = listItems(uid, follows.FOR_YOU_WHERE, [], follows.FOR_YOU_ORDER, 30);
  // Egna samlingar med "Visa på startsidan" (nytt fält – apparna läser det inte)
  const customCollections = ccol.homeShelves(c.user, !!c.user.is_admin && (adminAnywhere() || isTrusted(c.req)));
  // Kommer snart: avsnitt de närmaste 7 dagarna (nytt fält)
  const today = calendar.ymd();
  // Begränsade konton (åldersgräns eller bibliotek) ser bara serier i biblioteket, inte Sonarrs övriga
  const upcoming = calendar.entries(uid, today, calendar.addDays(today, 6), { allowed: (x) => allowedFor(uid, x), kid: restricted(uid),
    sonarrList: calendar.sonarrCached(), limit: 30 });
  // Tematiska hyllor, Utvalt och användarens ordning (nya fält – apparna läser dem inte). Dolda hyllor räknas inte.
  // Rekommenderat för dig räknas och cachas tillsammans med dem (themed).
  const lang = reqLang(c.req);
  const homeLayout = homes.getLayout(uid, lang);
  const off = new Set(homeLayout.hidden);
  const th = homes.themed(uid, { hidden: homeLayout.hero === 'off' ? [...homeLayout.hidden, 'hero'] : homeLayout.hidden,
    heroKids: homeLayout.heroKids, heroHide: homeLayout.heroHide });
  const recommended = th.recommended;
  const heroOk = homeLayout.hero === 'off' ? null : homes.heroFilter(uid, homeLayout);
  const featured = homeLayout.hero === 'off' ? [] : homes.featured(uid, recommended, th.heroIds, heroOk);
  // iPhone- och Apple TV-appen väljer titlarna i Utvalt själv ur hyllorna: de här ska den hoppa över (nytt fält)
  const heroSkip = heroOk ? [...new Set([...rows.flatMap(r => r.items), ...recommended, ...th.topRated].map(i => i.id))].filter(id => !heroOk(id)) : [];
  const listening = off.has('listening') ? [] : homes.listening(uid);
  // Minnen ur fotobiblioteken: foton från dagens datum tidigare år, ett kort per år (nytt fält – bara webben)
  const photoMemories = off.has('memories') || c.user.kind === 'app' ? [] : photos.memories(uid);
  // Fortsätt läsa: påbörjade e-böcker och serietidningar (nytt fält – bara webben)
  const reading = off.has('reading') || c.user.kind === 'app' ? [] : ebooks.continueReading(uid, 12);
  const out = { continue: cont, rows, watchlist, recommended, forYou, customCollections, upcoming,
    featured, heroSkip, because: th.because, topRated: th.topRated, hiddenGems: th.hiddenGems, shortTonight: th.shortTonight,
    onThisDay: lang === 'sv' ? th.onThisDay : th.onThisDay.map(i => ({ ...i, onThisDay: homes.dayNote(i.onThisDay, lang) })),
    genreOfDay: th.genreOfDay, listening, photoMemories, reading, homeLayout };
  // ?web=1 (webbens startsida, nya fält): samlingarna i samma svar som /api/collections och /api/custom-collections –
  // två förfrågningar färre vid start (HTTP/1.1 har bara sex anslutningar och varje rundtur syns)
  if (c.q.get('web') === '1') {
    out.collectionsList = off.has('collections') ? [] : collectionsFor(uid);
    out.ownCollections = off.has('collections') ? [] : ccol.listFor(c.user, { adminHere: !!c.user.is_admin && (adminAnywhere() || isTrusted(c.req)) });
  }
  send(c.res, 200, out);
});
// Startsidans ordning, dolda hyllor och Utvalt per användare (följer med mellan enheter)
route('GET', '/api/me/home-layout', user, (c) => send(c.res, 200, { ...homes.getLayout(c.user.id, reqLang(c.req)), heroLibs: homes.heroLibs(c.user.id) }));
route('PUT', '/api/me/home-layout', user, async (c) => {
  try { send(c.res, 200, { ...homes.setLayout(c.user.id, await readJson(c.req), reqLang(c.req)), heroLibs: homes.heroLibs(c.user.id) }); } catch (e) { fail(c.res, 400, e.message); }
});
/** ?folder= för hemvideor: relativ mapp utan inledande/avslutande snedstreck; '..' och styrtecken godtas inte */
function folderParam(v) {
  const f = String(v || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').slice(0, 1000);
  return f.split('/').some(p => p === '..' || p === '.') || /[\u0000-\u001f]/.test(f) ? null : f.split('/').join(path.sep);
}
/** Undermapparna i en hemvideomapp: namn, antal klipp (hela undermappen), första/senaste datum och ett omslag */
function subfolders(uid, libId, f, sort) {
  const age = ageFilter(uid), pre = f ? f + path.sep : '';
  const rows = all(`SELECT i.folder AS folder, COUNT(*) AS n, MIN(i.taken) AS first, MAX(i.taken) AS latest,
    MAX(CASE WHEN i.thumb=1 THEN i.id END) AS cover
    FROM items i LEFT JOIN items s ON s.id=i.parent_id WHERE i.library_id=? AND i.kind='movie' AND i.version_of IS NULL
    AND i.folder IS NOT NULL AND length(i.folder) > ? AND substr(i.folder, 1, ?)=?${age.sql} GROUP BY i.folder`, libId, pre.length, pre.length, pre, ...age.params);
  const by = new Map();
  for (const r of rows) {
    const name = r.folder.slice(pre.length).split(path.sep)[0];
    if (!name) continue;
    const g = by.get(name) || { name, path: (pre + name).split(path.sep).join('/'), count: 0, first: null, latest: null, cover: null };
    g.count += r.n;
    if (r.first != null && (g.first == null || r.first < g.first)) g.first = r.first;
    if (r.latest != null && (g.latest == null || r.latest >= g.latest)) { g.latest = r.latest; if (r.cover) g.cover = r.cover; }
    if (!g.cover && r.cover) g.cover = r.cover;
    by.set(name, g);
  }
  const out = [...by.values()];
  return sort === 'date' || sort === 'added' ? out.sort((a, b) => (b.latest || 0) - (a.latest || 0)) : out.sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }));
}
// Filter och sortering (server/libfilter.js): de gamla parametrarna sort (title/added/year/rating/date), filter
// (unwatched/watched), limit/offset, folder och collections gäller som förut (apparna); allt annat är tillägg.
// Nya fält i svaret: query (det normaliserade filtret som adressdel) och total när filter eller sidindelning används.
route('GET', '/api/libraries/:id/items', user, (c) => {
  const lib = get('SELECT * FROM libraries WHERE id=?', c.p.id);
  if (!lib || !libOk(c.user.id, lib.id)) return fail(c.res, 404, 'Biblioteket finns inte');
  const f = libfilter.parse(c.q, lib.type);
  const q = libfilter.query(lib, f);
  const { where, params } = q;
  // Valfri sidindelning (?limit=&offset=); utan den skickas hela biblioteket (upp till 5000) som tidigare
  const limit = Math.min(10000, Math.max(1, parseInt(c.q.get('limit')) || 5000)), offset = Math.max(0, parseInt(c.q.get('offset')) || 0);
  // Hemvideor: ?folder= visar en mapp i taget (klippen direkt i mappen + undermapparna som "samlingar") – nya fält folder/folders
  let folder = null;
  if (lib.type === 'movie' && lib.home_video && c.q.has('folder')) {
    folder = folderParam(c.q.get('folder'));
    if (folder == null) return fail(c.res, 400, 'Ogiltig mapp');
    where.push(`COALESCE(i.folder, '')=?`); params.push(folder);
  }
  const uid = c.user.id, paged = c.q.has('limit') || c.q.has('offset');
  const out = { library: libraryView(lib, c.user.is_admin), items: [], query: libfilter.toQuery(f) };
  if (lib.type === 'movie' && c.q.get('collections') === '1') {
    // ?collections=1: filmer i samma samling (minst två synliga i hela filtreringen) visas som ett samlingskort på den
    // första filmens plats. Planen räknas på lätta rader för hela listan, så att sidindelningen (limit/offset räknar
    // kort) inte delar en samling på två sidor; bara sidans titlar hämtas i sin helhet.
    const age = ageFilter(uid);
    const light = all(`SELECT i.id, i.collection_id AS collection, i.year, ${PROG} ${FROM} LEFT JOIN items s ON s.id=i.parent_id
      WHERE (${where.join(' AND ')})${MAIN_ONLY}${age.sql} ORDER BY ${q.order}`, uid, ...params, ...age.params);
    const entries = collapseCollections(light), page = entries.slice(offset, offset + limit);
    const full = new Map(itemsByIds(uid, page.filter(e => e.kind !== 'collection').map(e => e.id)).map(it => [it.id, it]));
    out.items = page.map(e => e.kind === 'collection' ? e : full.get(e.id)).filter(Boolean);
    if (paged || libfilter.hasFilter(f)) out.total = entries.length;
  } else {
    out.items = listItems(uid, where.join(' AND '), params, q.order, limit, offset, { slim: true });
    if (paged || libfilter.hasFilter(f)) out.total = !offset && out.items.length < limit ? out.items.length : libfilter.count(uid, where, params);
  }
  if (folder != null) { out.folder = folder.split(path.sep).join('/'); out.folders = subfolders(uid, lib.id, folder, c.q.get('sort')); }
  if (paged) { out.offset = offset; out.limit = limit; }
  send(c.res, 200, out);
});
// Vilka värden filterpanelen kan erbjuda (genrer, år, språk, upplösning …) – bara titlar som profilen får se
route('GET', '/api/libraries/:id/facets', user, (c) => {
  const lib = get('SELECT * FROM libraries WHERE id=?', c.p.id);
  if (!lib || !libOk(c.user.id, lib.id) || !['movie', 'show'].includes(lib.type)) return fail(c.res, 404, 'Biblioteket finns inte');
  send(c.res, 200, libfilter.facets(c.user.id, lib));
});
// "Blanda": en slumpad titel ur filtreringen (serie → ett slumpat avsnitt). play = det som ska spelas.
route('GET', '/api/libraries/:id/shuffle', user, (c) => {
  const lib = get('SELECT * FROM libraries WHERE id=?', c.p.id);
  if (!lib || !libOk(c.user.id, lib.id) || !['movie', 'show'].includes(lib.type)) return fail(c.res, 404, 'Biblioteket finns inte');
  const r = libfilter.shuffle(c.user.id, lib, libfilter.parse(c.q, lib.type));
  r ? send(c.res, 200, r) : fail(c.res, 404, 'Inget att spela med det här filtret');
});
// "Blanda" på seriesidan: ett slumpat första avsnitt och blandnyckeln som nästa avsnitt följer (server/serieshuffle.js).
// season = bara den säsongen. Spelaren hämtar sedan /api/items/:avsnitt?shuffle=<nyckel>.
route('GET', '/api/items/:id/shuffle', user, (c) => {
  const show = get('SELECT * FROM items WHERE id=? AND kind=\'show\'', c.p.id);
  if (!show || !allowedFor(c.user.id, show)) return fail(c.res, 404, 'Serien finns inte');
  const s = c.q.get('season'), season = s != null && /^\d{1,4}$/.test(s) ? +s : null;
  const r = serieshuffle.start(c.user.id, oneItem(c.user.id, show.id) || show, season);
  r ? send(c.res, 200, r) : fail(c.res, 404, 'Det finns inga avsnitt att blanda');
});
route('GET', '/api/items/:id', user, (c) => {
  const uid = c.user.id, row = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!row) return fail(c.res, 404, 'Finns inte');
  // En filmversion visas som filmen (huvudraden) med just den versionens filinformation
  const it = ver.mainOf(row);
  if (!allowedFor(uid, it)) return fail(c.res, 403, 'Inte tillgänglig i den här profilen');
  const out = oneItem(uid, it.id);
  const versions = it.kind === 'movie' || it.kind === 'episode' ? ver.versionsOf(it) : [it];
  // Versionen som visas: den som frågas efter (version=, eller en versions id), annars profilens val, annars den som
  // troligast är hela filmen (versions.js defaultVersion: hel fil eller alla delar, närmast filmens längd, högst upplösning)
  const pick = ver.pickedVersion(uid, it, versions);
  const wanted = row.version_of ? row.id : +c.q.get('version') || pick?.id || ver.defaultVersion(versions, it.tmdb_runtime)?.id || it.id;
  const file = versions.find(v => v.id === wanted) || versions[0] || it;
  if (versions.length > 1) {
    out.versions = ver.versionList(versions, reqLang(c.req), it.tmdb_runtime);
    out.version = file.id;
    // Tillägg: profilens sparade val (null = automatiskt, PUT /api/items/:id/version)
    out.versionPick = pick?.id ?? null;
    // Längden, "min kvar", förloppet och sedd gäller versionen som visas (en ensam del är kortare än filmen)
    if (file.duration > 0 && file.id !== it.id) { out.duration = file.duration; out.runtime = Math.round(file.duration); }
  }
  // Tillägg: filmen är delad i flera filer (delarna spelas i följd) – parts = antal delar
  if (file.parts?.length > 1) out.parts = file.parts.length;
  // Snabbstart: titelsidan öppnas – väck filmens/avsnittets disk i förväg (serier: nästa avsnitt, nedan)
  if (it.kind !== 'show') prestart.wake(file, uid);
  // Nya fält (bara när de finns): tagline, logotyp (/api/image/:id/logo, PNG) och originaltitel
  if (it.tagline) out.tagline = it.tagline;
  if (it.logo) out.logo = true;
  if (it.original_title) out.originalTitle = it.original_title;
  out.inWatchlist = !!get('SELECT 1 FROM watchlist WHERE user_id=? AND item_id=?', uid, it.kind === 'episode' ? it.parent_id : it.id);
  Object.assign(out, titleExtras(c.user, it)); // rollista och trailers
  if (it.collection_id) {
    const col = get('SELECT * FROM collections WHERE id=?', it.collection_id);
    if (col) out.collectionInfo = { id: col.id, name: col.name, items: listItems(uid, 'i.collection_id=? AND i.kind=\'movie\'', [col.id], 'i.year', 50) };
  }
  if (it.kind !== 'episode') out.similar = similarTo(uid, it, 12);
  if (it.kind === 'show') {
    Object.assign(out, follows.followInfo(uid, it.id));
    // Önskad serie som Sonarr fortfarande laddar ner avsnitt till (nytt fält): webben hämtar statusen med /api/requests/progress.
    // Bara den som önskade (och administratören) ser den.
    if (it.tmdb_id && c.user.max_age == null) {
      const rq = get("SELECT id, user_id FROM requests WHERE kind='show' AND tmdb_id=? AND status IN ('sent','available')", it.tmdb_id);
      if (rq && (c.user.is_admin || rq.user_id === uid)) out.request = rq.id;
    }
    out.children = listItems(uid, 'i.parent_id=?', [it.id], 'i.season, i.episode', 5000);
    // Säsonger med lokal affisch (nytt fält): /api/image/:id/season<N>
    const sp = seasonPosters(it);
    if (sp.length) out.seasonPosters = sp;
    // position är 0 för det man sett mindre än 2 min (shape i http/context.js) – det räknas inte som påbörjat
    // Ett avsnitt som påbörjats i Blanda är inte "Fortsätt" för serien (progress.shuffled)
    const mixed = new Set(all(`SELECT p.item_id FROM progress p JOIN items e ON e.id=p.item_id WHERE p.user_id=? AND e.parent_id=? AND p.shuffled=1`, uid, it.id).map(r => r.item_id));
    // Som Fortsätt titta på startsidan (/api/home): påbörjat avsnitt först, sedan första osedda efter det senast sedda
    // (sett i Blanda räknas inte som senast sett). Specialavsnitt (säsong 0) bara när serien saknar vanliga säsonger.
    // Har man hoppat över ett avsnitt och sett resten föreslås det osedda (startsidan visar då inget).
    const regular = out.children.filter(e => e.season > 0), eps = regular.length ? regular : out.children;
    const key = (e) => e.season * 10000 + e.episode;
    const last = Math.max(-1, ...eps.filter(e => e.watched && !mixed.has(e.id)).map(key));
    out.next = out.children.find(e => !e.watched && e.position > 0 && !mixed.has(e.id)) || eps.find(e => !e.watched && key(e) > last)
      || eps.find(e => !e.watched) || eps[0] || null;
    if (out.next) prestart.wake(get('SELECT * FROM items WHERE id=?', out.next.id), uid);
  } else {
    Object.assign(out, {
      file: file.path ? path.basename(file.path) : null, size: file.size, container: file.container, vcodec: file.vcodec, acodec: file.acodec,
      width: file.width, height: file.height, hdr: file.hdr || null, chapters: chaptersOf(file),
      audio: st.streamsOf(file).filter(s => s.type === 'audio'), subtitles: subsIn(reqLang(c.req), st.subtitlesOf(file).map(({ file, ...s }) => s))
    });
    // Förvalda spår enligt kontots uppspelningsval (webbspelaren; PGS ritas av webbspelaren utan inbränning)
    const prefs = playprefs.getPrefs(uid), a = playprefs.pickAudio(out.audio, prefs);
    out.defaultAudio = a ? a.index : null;
    out.defaultSub = playprefs.pickSub(out.subtitles, a, prefs, { pgs: true })?.id ?? null;
    if (it.kind === 'episode') {
      // Versioner (samma avsnitt i två mappar, mergeShows) hoppas över; spelas en version räknas huvudradens plats
      // Bara avsnitt som profilen får se (åldersgräns, bibliotek): annars pekar nästa på ett avsnitt som sedan ger 403
      // och spelaren stannar. Avsnittet som spelas är alltid med (det är redan tillåtet ovan).
      const age = ageFilter(uid);
      const sib = all(`SELECT i.id FROM items i LEFT JOIN items s ON s.id=i.parent_id WHERE i.parent_id=? AND i.version_of IS NULL
        AND (i.id=?${age.sql ? ` OR (1${age.sql})` : ' OR 1'}) ORDER BY i.season, i.episode`, it.parent_id, it.version_of ?? it.id, ...age.params).map(r => r.id);
      const i = sib.indexOf(it.version_of ?? it.id);
      out.prevId = sib[i - 1] || null; out.nextId = sib[i + 1] || null;
      // Blanda (?shuffle=<nyckel>): nästa och förra avsnitt i den blandade ordningen i stället
      const mix = c.q.get('shuffle') && serieshuffle.around(uid, it.parent_id, it.version_of ?? it.id, c.q.get('shuffle'));
      if (mix) { out.prevId = mix.prevId; out.nextId = mix.nextId; out.shuffle = c.q.get('shuffle'); }
      // Kortet i slutet (webbspelaren): namn, nummer och bild för nästa avsnitt – stillbilden, annars seriens bild
      const n = out.nextId && get(`SELECT e.id, e.title, e.season, e.episode, e.thumb, s.id AS sid, s.backdrop AS sb, s.poster AS sp
        FROM items e JOIN items s ON s.id=e.parent_id WHERE e.id=?`, out.nextId);
      out.nextEpisode = n ? { id: n.id, title: n.title, season: n.season, episode: n.episode,
        image: n.thumb ? `/api/image/${n.id}/thumb` : n.sb ? `/api/image/${n.sid}/backdrop` : n.sp ? `/api/image/${n.sid}/poster` : null } : null;
    }
  }
  send(c.res, 200, out);
});
route('POST', '/api/items/:id/progress', user, async (c) => {
  const { position, duration, at: atRaw, uid, shuffle, version } = await readJson(c.req);
  if (otherProfile(c, uid)) return;
  const COLS = 'id, kind, parent_id, version_of, age, duration, title, tmdb_id, season, episode, credits_start, part';
  let it = get(`SELECT ${COLS} FROM items WHERE id=? AND kind!='show'`, c.p.id);
  if (!it) return fail(c.res, 404, 'Finns inte');
  // Filen som spelades: id:t i adressen när det är en version; annars version (tillägg i kroppen), annars filen som
  // /playback senast gav profilen för filmen (apparna och webben skickar filmens id även när en annan version spelas)
  const mainId = it.version_of || it.id;
  const fileId = it.version_of ? it.id : +version || ver.playedFile(c.user.id, mainId) || it.id;
  const played = fileId === it.id ? it : get(`SELECT ${COLS} FROM items WHERE id=? AND (id=? OR version_of=?)`, fileId, mainId, mainId) || it;
  const credits = played.credits_start; // eftertexterna i filen som spelades (versioner kan skilja sig)
  // Framsteg gäller filmen oavsett vilken version som spelades
  if (it.version_of) it = get(`SELECT ${COLS} FROM items WHERE id=?`, it.version_of) || it;
  if (!allowedFor(c.user.id, it)) return fail(c.res, 403, 'Inte tillgänglig i den här profilen');
  // Fel längd i databasen (correctedDuration i resume.js): spelarens längd rättar filen som spelades. Bara när filen
  // är själva titeln – en annan version (t.ex. förlängd version) kan vara längre på riktigt – och inte för en film i
  // flera delar (dess längd är delarnas summa, stacks.js).
  if (played.id === it.id && it.part == null) {
    const fixed = correctedDuration(it.duration, duration);
    if (fixed) { later('UPDATE items SET duration=?, part_dur=? WHERE id=?', [fixed, fixed, it.id]); it.duration = fixed; }
  }
  // Sedd och förloppet räknas mot längden på filen som spelades
  const dur = played.duration || it.duration || +duration || 0;
  const rawPos = Math.max(0, +position || 0);
  let pos = rawPos;
  const prev = get('SELECT watched, position, updated FROM progress WHERE user_id=? AND item_id=?', c.user.id, it.id);
  const wasWatched = !!prev?.watched;
  // at (tillägg, webbappens offline-läge): när positionen sparades (Unix-sekunder). Ett senare framsteg från en
  // annan enhet vinner – den gamla positionen skrivs då inte över. Ingen "spelas nu" eller skärmtid för det.
  const at = syncAt(atRaw);
  if (at && prev && prev.updated >= at) return send(c.res, 200, { watched: wasWatched, stale: true, stop: false });
  // Sedd: eftertexterna har börjat eller högst 8 % är kvar (server/resume.js)
  const watched = isWatched(pos, dur, credits ?? it.credits_start) ? 1 : 0;
  // Omtittning av en sedd titel: sedd-markeringen behålls men positionen sparas (syns i "Fortsätt titta")
  // när man kommit en bit in – att bara öppna titeln en kort stund lägger inte till den.
  if (wasWatched && !watched && pos < 60) pos = 0;
  // shuffle (tillägg): spelat i Blanda – sparas som shuffled och räknas inte i Fortsätt titta. Spelas avsnittet sedan
  // vanligt nollställs det. later: är databasen låst av ett annat program sparas framsteget när låset släpps (db.js)
  later(`INSERT INTO progress(user_id,item_id,position,duration,watched,updated,shuffled) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(user_id,item_id) DO UPDATE SET position=excluded.position, duration=excluded.duration,
    watched=MAX(watched,excluded.watched), updated=excluded.updated, shuffled=excluded.shuffled`, [c.user.id, it.id, watched ? 0 : pos, dur, watched, at || now(), shuffle ? 1 : 0]);
  if (watched && !wasWatched) trakt.scrobble(c.user.id, get('SELECT * FROM items WHERE id=?', it.id), 'stop', 100).catch(() => {});
  if (watched && !wasWatched && it.kind === 'episode') follows.autoFollow(c.user.id, it.id);
  // Smakprofilen påverkas bara när titeln blir sedd eller passerar 5 minuter
  if ((watched && !wasWatched) || (pos > 300 && !((prev?.position || 0) > 300))) invalidateProfile(c.user.id);
  if (at) return send(c.res, 200, { watched: !!watched, stop: false });
  // Spelas nu och historiken: tar upp uppspelningen igen om servern tappat den (nedladdad film, omstart, lång paus)
  act.reported({ user: c.user, itemId: it.id, position: rawPos, ua: c.req.headers['user-agent'], ip: clientIp(c.req), remote: !atHomeForQuality(c.req) });
  const sc = screen.heartbeat(c.user.id, 'i:' + it.id, rawPos);
  send(c.res, 200, { watched: !!watched, stop: act.isStopped(c.user.id, it.id) || (!!sc && !sc.allowed), ...(sc ? { screenTime: screen.inLang(sc, reqLang(c.req)) } : {}) });
});
route('POST', '/api/items/:id/watched', user, async (c) => {
  const { watched } = await readJson(c.req);
  const row = get('SELECT id,kind,parent_id,version_of,age FROM items WHERE id=?', c.p.id);
  if (!row || !allowedFor(c.user.id, row)) return fail(c.res, 404, 'Finns inte');
  const it = row.version_of ? { id: row.version_of, kind: row.kind } : row; // sedd gäller filmen, inte filen
  const ids = it.kind === 'show' ? all('SELECT id FROM items WHERE parent_id=?', it.id).map(r => r.id) : [it.id];
  const season = c.q.get('season');
  const targets = season != null && it.kind === 'show'
    ? all('SELECT id FROM items WHERE parent_id=? AND season=?', it.id, +season).map(r => r.id) : ids;
  tx(() => { for (const id of targets) run(`INSERT INTO progress(user_id,item_id,position,watched,updated) VALUES(?,?,0,?,?)
    ON CONFLICT(user_id,item_id) DO UPDATE SET position=0, watched=excluded.watched, updated=excluded.updated, shuffled=0`, c.user.id, id, watched ? 1 : 0, now()); });
  invalidateProfile(c.user.id);
  if (watched) trakt.markWatched(c.user.id, targets.map(id => get('SELECT * FROM items WHERE id=?', id)).filter(Boolean)).catch(() => {});
  send(c.res, 200, { ok: true });
});
route('POST', '/api/items/:id/refresh', curate, async (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it) return fail(c.res, 404, 'Finns inte');
  const { tmdbId } = await readJson(c.req);
  try {
    if (it.kind !== 'episode' && (getSetting('tmdb_key') || process.env.TMDB_API_KEY)) await refreshItem(it, tmdbId ? +tmdbId : null);
    if (it.kind === 'show') forgetEpisodeRuntime(it.id); // avsnittens längd från TMDB kan ha ändrats
    // En lokal, vald eller uppladdad miniatyr ersätts inte av en bild ur filmen
    if (it.kind !== 'show' && it.path && !hasLocal(it.id, 'thumb')) { run('UPDATE items SET thumb=0 WHERE id=?', it.id); await extractThumb(it); }
    send(c.res, 200, { ok: true });
  } catch (e) { fail(c.res, 502, 'Metadata misslyckades: ' + e.message); }
});
// Manuell matchning ("fel film?") – sök i TMDB och välj rätt titel. Matchningen låses så att omskanning inte ändrar den.
route('GET', '/api/items/:id/match', curate, async (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it || it.kind === 'episode') return fail(c.res, 404, 'Finns inte');
  if (!(getSetting('tmdb_key') || process.env.TMDB_API_KEY)) return fail(c.res, 400, 'Ange en TMDB-nyckel under Administration först');
  // Utan sökord: mappens/filens titel och år (som den automatiska matchningen), inte radens titel – den kommer från TMDB
  // och är fel just när någon behöver "Fel titel?". "(US)"/"- tecknad" tas bort ur sökningen (titleHints).
  let hint = null;
  if (!c.q.get('q')) {
    const mq = matchQuery({ ...it, match_locked: 0 });
    const t = mq.titles.map(x => x && titleHints(x).title).find(Boolean);
    hint = { q: String(t || it.title).slice(0, 200), year: mq.year || null };
  }
  const q = hint ? hint.q : String(c.q.get('q')).slice(0, 200), year = hint ? hint.year : parseInt(c.q.get('year')) || null;
  try { send(c.res, 200, { current: it.tmdb_id, locked: !!it.match_locked, query: { q, year }, results: await tmdbMatchSearch(it.kind, q, year) }); }
  catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
// Förhandsvisning vid matchningen: ett kort klipp (peek.mp4) eller en bild (peek.jpg) ur filen, p = procent in
// (standard 10). Bara för administratörer och ingen uppspelning: inget i Spelas nu, statistiken eller Fortsätt titta (peek.js).
for (const [ext, kind] of [['mp4', 'clip'], ['jpg', 'frame']]) route('GET', `/api/items/:id/peek.${ext}`, curate, (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it) return fail(c.res, 404, 'Finns inte');
  const src = peek.peekSource(it);
  const err = peek.servePeek(c.req, c.res, src, peek.peekAt(src?.duration || 0, c.q.get('p')), kind);
  if (err) fail(c.res, err.code, err.error);
});
route('POST', '/api/items/:id/match', curate, async (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it || it.kind === 'episode') return fail(c.res, 404, 'Finns inte');
  const { tmdbId, unlock } = await readJson(c.req);
  if (unlock) { run('UPDATE items SET match_locked=0, meta_done=0 WHERE id=?', it.id); scan(it.library_id); return send(c.res, 200, { ok: true }); }
  if (!(+tmdbId > 0)) return fail(c.res, 400, 'Välj en titel');
  try {
    if (!(await refreshItem(it, +tmdbId))) return fail(c.res, 404, 'Titeln hittades inte i TMDB');
    run('UPDATE items SET match_locked=1, match_unsure=0, match_cands=NULL WHERE id=?', it.id);
    audit('item_matched', { ...ctx(c), detail: `${it.title} → tmdb ${+tmdbId}` });
    send(c.res, 200, oneItem(c.user.id, it.id));
  } catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
// Omatchade titlar (Administration): filnamnet och det som tolkades, så att admin kan matcha för hand ("Fel titel?")
const UNMATCHED = `FROM items i JOIN libraries l ON l.id=i.library_id WHERE i.kind IN ('movie','show') AND i.meta_done=2 AND i.version_of IS NULL
  AND i.match_locked=0 AND NOT (l.type='movie' AND l.home_video=1)`;
// Osäkra matchningar: matchade automatiskt men med låg poäng eller en nära konkurrent (scanner.js autoMatch) – aldrig låsta
const UNSURE = `FROM items i JOIN libraries l ON l.id=i.library_id WHERE i.kind IN ('movie','show') AND i.meta_done=1 AND i.match_unsure=1
  AND i.version_of IS NULL AND i.match_locked=0 AND i.tmdb_id IS NOT NULL`;
/** Förslagen som matchningen sparat (bästa först): [{ tmdbId, title, year, score }] */
const suggestionsOf = (it) => {
  let a = []; try { a = JSON.parse(it.match_cands || '[]'); } catch {}
  return (Array.isArray(a) ? a : []).filter(x => +x?.id > 0).slice(0, 4)
    .map(x => ({ tmdbId: +x.id, title: String(x.title || '').slice(0, 200), year: +x.year || null, score: Number.isFinite(+x.score) ? Math.round(+x.score * 100) / 100 : null }));
};
function matchRows(where, c) {
  const total = get(`SELECT COUNT(*) AS n ${where}`).n;
  const rows = all(`SELECT i.*, l.name AS library ${where} ORDER BY l.name, i.sort_title LIMIT 500`);
  const roots = new Map();
  const items = rows.map(it => {
    const lib = get('SELECT * FROM libraries WHERE id=?', it.library_id);
    if (!roots.has(lib.id)) roots.set(lib.id, rootsOf(lib));
    const file = it.kind === 'movie' ? it.path : get('SELECT path FROM items WHERE parent_id=? AND path IS NOT NULL ORDER BY season, episode LIMIT 1', it.id)?.path;
    const q = matchQuery(it);
    return { id: it.id, kind: it.kind, title: it.title, year: it.year, library: it.library, libraryId: it.library_id,
      file: file ? relOf(roots.get(lib.id), file) : null, parsed: { title: q.titles.find(Boolean) || it.title, year: q.year || null },
      tmdbId: it.tmdb_id || null, score: it.match_score != null ? Math.round(it.match_score * 100) / 100 : null, suggestions: suggestionsOf(it) };
  });
  send(c.res, 200, { total, items, tmdb: hasTmdb() });
}
route('GET', '/api/unmatched', admin, (c) => matchRows(UNMATCHED, c));
route('GET', '/api/matches/unsure', admin, (c) => matchRows(UNSURE, c));
// Godkänn en osäker matchning (eller välj ett av förslagen): matchningen låses som vid "Fel titel?"
route('POST', '/api/matches/:id/approve', admin, async (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it || (it.kind !== 'movie' && it.kind !== 'show')) return fail(c.res, 404, 'Finns inte');
  const { tmdbId } = await readJson(c.req);
  const id = +tmdbId > 0 ? +tmdbId : it.tmdb_id;
  if (!(id > 0)) return fail(c.res, 400, 'Välj en titel');
  // Bara den nuvarande träffen eller ett av förslagen kan väljas här (annat görs med "Fel titel?")
  if (id !== it.tmdb_id && !suggestionsOf(it).some(x => x.tmdbId === id)) return fail(c.res, 400, 'Förslaget finns inte längre. Sök med "Fel titel?"');
  try {
    if (id !== it.tmdb_id && !(await refreshItem(it, id))) return fail(c.res, 404, 'Titeln hittades inte i TMDB');
    run('UPDATE items SET match_locked=1, match_unsure=0, match_cands=NULL WHERE id=?', it.id);
    audit('item_matched', { ...ctx(c), detail: `${it.title} → tmdb ${id} (godkänd)` });
    send(c.res, 200, { ok: true, id: it.id, tmdbId: id });
  } catch (e) { fail(c.res, 502, 'TMDB: ' + e.message); }
});
// "Försök matcha igen": omatchade (och med { unsure: true } även osäkra) titlar söks på nytt vid en skanning. Låsta
// (manuellt valda eller godkända) rörs aldrig, och en osäker träff byts bara mot en klart bättre (scanner.js autoMatch).
route('POST', '/api/unmatched/retry', admin, async (c) => {
  if (!hasTmdb()) return fail(c.res, 400, 'Ange en TMDB-nyckel under Administration först');
  const b = await readJsonLoose(c.req);
  let n = 0;
  const libsTodo = new Set();
  for (const where of b?.unsure ? [UNMATCHED, UNSURE] : [UNMATCHED]) {
    for (const r of all(`SELECT DISTINCT i.library_id AS id ${where}`)) libsTodo.add(r.id);
    n += Number(run(`UPDATE items SET meta_done=0 WHERE id IN (SELECT i.id ${where})`).changes);
  }
  for (const id of libsTodo) scan(id);
  audit('unmatched_retry', { ...ctx(c), detail: `${n} titlar` });
  send(c.res, 200, { count: n });
});
// Ändra ett bibliotek: { name, anime, paths (alla mappar) eller addPath (en till), nfo, homeVideo }. En borttagen mapp tar bort
// titlarna i den ur biblioteket (filerna på disken rörs inte).
route('PUT', '/api/libraries/:id', admin, async (c) => {
  const b = await readJson(c.req);
  const l = get('SELECT * FROM libraries WHERE id=?', c.p.id); if (!l) return fail(c.res, 404, 'Finns inte');
  const old = rootsOf(l);
  let next = null;
  if (Array.isArray(b.paths) || typeof b.addPath === 'string') {
    const chk = checkPaths(Array.isArray(b.paths) ? b.paths : [...old, b.addPath]);
    if (chk.error) return fail(c.res, 400, chk.error);
    next = chk.paths;
  }
  let rescan = false;
  const changes = [];
  if (typeof b.name === 'string' && b.name.trim() && b.name.trim() !== l.name) { run('UPDATE libraries SET name=? WHERE id=?', b.name.trim().slice(0, 60), l.id); changes.push(`namn ${b.name.trim().slice(0, 60)}`); }
  if (b.anime != null && l.type === 'show' && !!b.anime !== !!l.anime) { run('UPDATE libraries SET anime=? WHERE id=?', b.anime ? 1 : 0, l.id); run("UPDATE items SET meta_done=0 WHERE library_id=? AND kind='show' AND meta_done=1", l.id); rescan = true; }
  if (b.nfo != null && (l.type === 'movie' || l.type === 'show') && !!b.nfo !== (l.nfo !== 0)) {
    run('UPDATE libraries SET nfo=? WHERE id=?', b.nfo ? 1 : 0, l.id);
    // Av: NFO-värdena glöms och titlarna hämtas från TMDB igen (skanningen tar bort resten); på: läses vid skanningen
    if (!b.nfo) run(`UPDATE items SET meta_done=CASE WHEN kind IN ('movie','show') AND meta_done IN (1,2) AND match_locked=0 THEN 0 ELSE meta_done END WHERE library_id=? AND nfo_sig IS NOT NULL`, l.id);
    changes.push(b.nfo ? 'NFO på' : 'NFO av'); rescan = true;
  }
  if (b.kids != null && (l.type === 'photo' || l.type === 'ebook') && !!b.kids !== (l.kids === 1)) {
    run('UPDATE libraries SET kids=? WHERE id=?', b.kids ? 1 : 0, l.id);
    forgetPhotoLibs();
    changes.push(b.kids ? 'synligt för barnprofiler' : 'dolt för barnprofiler');
  }
  if (b.homeVideo != null && l.type === 'movie' && !!b.homeVideo !== !!l.home_video) {
    tx(() => {
      run('UPDATE libraries SET home_video=? WHERE id=?', b.homeVideo ? 1 : 0, l.id);
      // Alla filer läses om (titel/datum från filen, eller TMDB-matchning igen)
      if (b.homeVideo) run(`UPDATE items SET mtime=0, tmdb_id=NULL, overview=NULL, rating=NULL, genres=NULL, collection_id=NULL, cert=NULL, age=NULL,
        original_title=NULL, trailer_yt=NULL, match_locked=0, poster=CASE WHEN local_img LIKE '%"poster"%' THEN poster ELSE 0 END,
        backdrop=CASE WHEN local_img LIKE '%"backdrop"%' THEN backdrop ELSE 0 END WHERE library_id=?`, l.id);
      else for (const r of all('SELECT id, path FROM items WHERE library_id=? AND path IS NOT NULL', l.id)) {
        const p = parseMovie(r.path);
        run('UPDATE items SET mtime=0, meta_done=0, taken=NULL, folder=NULL, title=?, sort_title=?, year=? WHERE id=? AND match_locked=0', p.title, p.title.toLowerCase(), p.year, r.id);
      }
    });
    changes.push(b.homeVideo ? 'hemvideor' : 'inte hemvideor'); rescan = true;
  }
  if (next && next.join('\n') !== old.join('\n')) {
    setRoots(l.id, next);
    for (const r of old.filter(r => !next.includes(r))) { const n = forgetFolder(l, r, next); changes.push(`mappen ${r} borttagen (${n} titlar)`); }
    for (const r of next.filter(r => !old.includes(r))) changes.push(`mappen ${r} tillagd`);
    act.watchLibraries(scan);
    rescan = true;
  }
  if (changes.length) audit('library_changed', { ...ctx(c), detail: `${l.name}: ${changes.join(', ')}` });
  if (rescan) scan(l.id);
  send(c.res, 200, { ok: true, paths: rootsOf(get('SELECT * FROM libraries WHERE id=?', l.id)) });
});
// Äldre redigering ({ title, year, overview, age }): samma kontroller och lås som PUT /api/items/:id/metadata (routes/metadata.js)
route('PUT', '/api/items/:id', admin, async (c) => {
  const b = await readJson(c.req);
  const row = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!row) return fail(c.res, 404, 'Finns inte');
  const allowed = itemmeta.fieldsFor(row.kind), values = {};
  for (const k of ['title', 'year', 'overview', 'age']) if (b[k] !== undefined && allowed.includes(k) && !(k === 'title' && !b[k])) values[k] = b[k];
  itemmeta.save(row, { values });
  send(c.res, 200, { ok: true });
});

// ---------- Min lista ----------
route('GET', '/api/watchlist', user, (c) => send(c.res, 200,
  listItems(c.user.id, 'i.id IN (SELECT item_id FROM watchlist WHERE user_id=p_uid.uid)', [], '(SELECT added FROM watchlist w WHERE w.user_id=p_uid.uid AND w.item_id=i.id) DESC', 500)));
route('POST', '/api/items/:id/watchlist', user, async (c) => {
  const { add } = await readJson(c.req);
  let it = get('SELECT id, kind, parent_id, version_of, age FROM items WHERE id=?', c.p.id);
  if (!it || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Finns inte');
  const id = it.kind === 'episode' ? it.parent_id : ver.mainIdOf(it); // avsnitt → hela serien, version → filmen
  if (add === false) run('DELETE FROM watchlist WHERE user_id=? AND item_id=?', c.user.id, id);
  else { run('INSERT OR IGNORE INTO watchlist(user_id,item_id,added) VALUES(?,?,?)', c.user.id, id, now()); follows.autoFollow(c.user.id, id); }
  invalidateProfile(c.user.id);
  send(c.res, 200, { ok: true });
});

// Snabbåtgärder från kortens meny: det kortet inte vet (Min lista, följer, nästa avsnitt) utan att hämta hela titelsidan
route('GET', '/api/items/:id/state', user, (c) => {
  const uid = c.user.id, row = get('SELECT id, kind, parent_id, version_of, age FROM items WHERE id=?', c.p.id);
  if (!row || !allowedFor(uid, row)) return fail(c.res, 404, 'Finns inte');
  const id = row.kind === 'episode' ? row.parent_id : ver.mainIdOf(row);
  const out = { inWatchlist: !!get('SELECT 1 FROM watchlist WHERE user_id=? AND item_id=?', uid, id) };
  if (row.kind !== 'movie') Object.assign(out, follows.followInfo(uid, id));
  if (row.kind === 'show') {
    const eps = listItems(uid, 'i.parent_id=?', [row.id], 'i.season, i.episode', 5000, 0, { slim: true });
    const n = eps.find(e => !e.watched && e.position > 0) || eps.find(e => !e.watched) || null;
    out.next = n && { id: n.id, position: n.position, season: n.season, episode: n.episode };
  }
  send(c.res, 200, out);
});
// "Ta bort från Fortsätt titta": positionen nollställs utan att titeln markeras som sedd, och serien
// döljs tills man tittar igen. { hide: false, position } ångrar (återställer positionen om den fortfarande är 0).
route('POST', '/api/items/:id/continue', user, async (c) => {
  const uid = c.user.id, b = await readJson(c.req);
  let it = get("SELECT id, kind, parent_id, version_of, age FROM items WHERE id=? AND kind IN ('movie','episode')", c.p.id);
  if (it?.version_of) it = get('SELECT id, kind, parent_id, version_of, age FROM items WHERE id=?', it.version_of) || it;
  if (!it || !allowedFor(uid, it)) return fail(c.res, 404, 'Finns inte');
  const prev = get('SELECT position FROM progress WHERE user_id=? AND item_id=?', uid, it.id);
  if (b.hide === false) {
    const pos = Math.max(0, +b.position || 0);
    if (pos > 0 && prev && !prev.position) run('UPDATE progress SET position=? WHERE user_id=? AND item_id=?', pos, uid, it.id);
    if (it.parent_id) run('DELETE FROM continue_hidden WHERE user_id=? AND item_id=?', uid, it.parent_id);
    return send(c.res, 200, { ok: true });
  }
  tx(() => {
    if (prev?.position) run('UPDATE progress SET position=0 WHERE user_id=? AND item_id=?', uid, it.id);
    if (it.parent_id) run(`INSERT INTO continue_hidden(user_id,item_id,at) VALUES(?,?,?)
      ON CONFLICT(user_id,item_id) DO UPDATE SET at=excluded.at`, uid, it.parent_id, now());
  });
  send(c.res, 200, { ok: true, position: prev?.position || 0 });
});

// ---------- Samlingar ----------
function collapseCollections(items) {
  const n = new Map(), years = new Map();
  for (const it of items) if (it.collection) {
    n.set(it.collection, (n.get(it.collection) || 0) + 1);
    const y = years.get(it.collection) || [Infinity, -Infinity];
    if (it.year) years.set(it.collection, [Math.min(y[0], it.year), Math.max(y[1], it.year)]); else years.set(it.collection, y);
  }
  const ids = [...n].filter(([, k]) => k >= 2).map(([id]) => id);
  if (!ids.length) return items;
  const cols = new Map(all(`SELECT id, name, poster FROM collections WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids).map(r => [r.id, r]));
  const out = [], done = new Set();
  for (const it of items) {
    const col = it.collection && n.get(it.collection) >= 2 && cols.get(it.collection);
    if (!col) { out.push(it); continue; }
    if (done.has(col.id)) continue;
    done.add(col.id);
    const [y0, y1] = years.get(col.id);
    out.push({ kind: 'collection', id: col.id, name: col.name, poster: !!col.poster, count: n.get(col.id), years: isFinite(y0) ? [y0, y1] : [] });
  }
  return out;
}
/** TMDB-samlingarna profilen får se: minst två filmer; antal och år räknas bara på det profilen får se (v = synlig) */
// CROSS JOIN: samlingarna först och deras filmer via items_coll – annars gick SQLite igenom alla filmer (7,6 → 1,2 ms
// med 5 000 filmer; startsidan frågar varje gång)
function collectionsFor(uid) {
  const age = ageFilter(uid);
  const cols = all(`SELECT c.*, COUNT(*) AS total, SUM(m.v) AS n, MIN(CASE WHEN m.v THEN m.y END) AS y0, MAX(CASE WHEN m.v THEN m.y END) AS y1
    FROM collections c CROSS JOIN (SELECT i.collection_id AS cid, i.year AS y, (1${age.sql}) AS v FROM items i LEFT JOIN items s ON s.id=i.parent_id
      WHERE i.collection_id IS NOT NULL AND i.kind='movie'${MAIN_ONLY}) m ON m.cid=c.id
    GROUP BY c.id HAVING total >= 2 AND n > 0 ORDER BY c.name`, ...age.params);
  return cols.map(col => ({ id: col.id, name: col.name, overview: col.overview, poster: !!col.poster, backdrop: !!col.backdrop,
    count: col.n, years: [col.y0, col.y1], visible: true }));
}
route('GET', '/api/collections', user, (c) => send(c.res, 200, collectionsFor(c.user.id)));
/** Får profilen se någon film i samlingen? (annars ska varken namn, beskrivning eller bilder synas) */
const collectionVisible = (uid, cid) => {
  const age = ageFilter(uid);
  return !!get(`SELECT 1 FROM items i LEFT JOIN items s ON s.id=i.parent_id WHERE i.collection_id=? AND i.kind='movie'${MAIN_ONLY}${age.sql} LIMIT 1`, cid, ...age.params);
};
route('GET', '/api/collections/:cid', user, (c) => {
  const col = get('SELECT * FROM collections WHERE id=?', +c.p.cid);
  if (!col) return fail(c.res, 404, 'Finns inte');
  const items = listItems(c.user.id, 'i.collection_id=? AND i.kind=\'movie\'', [col.id], 'i.year', 100);
  if (!items.length) return fail(c.res, 404, 'Finns inte');
  send(c.res, 200, { id: col.id, name: col.name, overview: col.overview, poster: !!col.poster, backdrop: !!col.backdrop, items });
});

// Förhandsbilder vid spolning
route('GET', '/api/items/:id/trickplay', user, (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Finns inte');
  const i = trick.info(it);
  i ? send(c.res, 200, i) : fail(c.res, 404, 'Inga förhandsbilder');
});
route('GET', '/api/items/:id/trickplay/:n', img, (c) => {
  const it = get('SELECT * FROM items WHERE id=?', c.p.id);
  if (!it || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Finns inte');
  const f = trick.sprite(it, parseInt(c.p.n));
  if (!f) return fail(c.res, 404, 'Finns inte');
  fs.readFile(f, (e, data) => e ? fail(c.res, 404, 'Ingen bild') : send(c.res, 200, data, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800' }));
});

// Bilder
// ?w= ger bilden nedskalad till en av de fasta bredderna (imgsize.js) – behörighetskontrollerna görs först
route('GET', '/api/collection-image/:cid/:type', img, async (c) => {
  if (!['poster', 'backdrop'].includes(c.p.type)) return fail(c.res, 404, 'Ingen bild');
  if (restricted(c.user.id) && !collectionVisible(c.user.id, +c.p.cid)) return fail(c.res, 404, 'Ingen bild');
  if (!await sendSized(c.res, path.join(IMAGES, `c${+c.p.cid}-${c.p.type}.jpg`), c.q.get('w'), 'private, max-age=86400')) fail(c.res, 404, 'Ingen bild');
});
route('GET', '/api/image/:id/:type', img, async (c) => {
  // season<N> = lokal säsongsaffisch (season01-poster.jpg bredvid serien, localmeta.js)
  if (!['poster', 'backdrop', 'thumb', 'logo'].includes(c.p.type) && !/^season\d{1,4}$/.test(c.p.type)) return fail(c.res, 404, 'Ingen bild');
  // Begränsade profiler (barn, eller utan åtkomst till biblioteket) ska inte kunna hämta bilder (t.ex. stillbilder ur filmen)
  if (restricted(c.user.id) && !allowedFor(c.user.id, get('SELECT * FROM items WHERE id=?', +c.p.id))) return fail(c.res, 404, 'Ingen bild');
  const f = imageFile(+c.p.id, c.p.type), logo = c.p.type === 'logo';
  // Logotypen skalas inte (varianterna är JPEG och skulle tappa genomskinligheten)
  const w = logo ? null : c.q.get('w');
  const opts = { type: logo ? 'image/png' : 'image/jpeg', etag: true };
  if (await sendSized(c.res, f, w, 'private, max-age=86400', opts)) return;
  // Filmversioner har ingen egen affisch – använd filmens (t.ex. när Chromecast fått en token för versionen)
  const main = c.p.type !== 'thumb' && get('SELECT version_of FROM items WHERE id=?', +c.p.id)?.version_of;
  if (!main || !await sendSized(c.res, imageFile(main, c.p.type), w, 'private, max-age=86400', opts)) fail(c.res, 404, 'Ingen bild');
});

// ---------- Skådespelare, trailers och årssammanfattning ----------
const { TRAILER_SCOPE } = trailers;
/**
 * Rollista (avsnitt visar seriens), lokala trailers, YouTube-trailer (inte för barnprofiler – länken leder ut från appen),
 * extramaterial (tillägg: alla typer, grupperade i webben) och temamusik (tillägg: theme.play = profilens val, trailers.js).
 */
function titleExtras(u, it) {
  const ep = it.kind === 'episode';
  const out = { cast: people.castOf(ep ? it.parent_id : it.id), trailers: ep ? [] : trailers.trailersOf(it.id),
    youtube: !ep && u.max_age == null && trailers.youtubeOk(it.trailer_yt) ? it.trailer_yt : null };
  if (!ep) { const x = trailers.extrasOf(it.id); if (x.length) out.extras = x; }
  if (!ep && it.theme) out.theme = { play: trailers.themePrefs(u.id)[it.kind === 'show' ? 'shows' : 'movies'] };
  return out;
}
route('GET', '/api/people/:pid', user, async (c) => {
  const pid = +c.p.pid;
  if (!people.personRow(pid)) return fail(c.res, 404, 'Finns inte');
  // Bara titlar som finns i biblioteket och som profilen får se; utan sådana visas inte personen alls
  const items = listItems(c.user.id, `i.kind IN ('movie','show') AND i.id IN (SELECT item_id FROM item_people WHERE person_id=?)`, [pid],
    'i.year IS NULL, i.year DESC, i.sort_title', 300, 0, { slim: true });
  if (!items.length) return fail(c.res, 404, 'Finns inte');
  const roles = people.rolesOf(pid);
  const info = await people.person(pid, tmdb, hasTmdb());
  send(c.res, 200, { ...info, items: items.map(i => ({ ...i, roles: roles.get(i.id) || [] })) });
});
route('GET', '/api/people/:pid/image', img, async (c) => {
  // Begränsade: bara personer som finns i en titel profilen får se (som personsidan)
  if (restricted(c.user.id) && !listItems(c.user.id, `i.kind IN ('movie','show') AND i.id IN (SELECT item_id FROM item_people WHERE person_id=?)`, [+c.p.pid], 'i.id', 1, 0, { slim: true }).length) return fail(c.res, 404, 'Ingen bild');
  const f = await people.personImage(+c.p.pid);
  if (!f) return fail(c.res, 404, 'Ingen bild');
  if (!await sendSized(c.res, f, c.q.get('w'), 'private, max-age=604800')) fail(c.res, 404, 'Ingen bild');
});
// Lokala trailers och extramaterial spelas direkt (som filen är), ?mp4=1 som fragmenterad MP4 för webbläsare som inte
// klarar formatet (trailers.serveRemux). Mediatoken gäller bara den filen, åldersgränsen är huvudtitelns.
const trailerStream = { auth: true, media: true, scope: (p) => TRAILER_SCOPE + (+p.tid) };
const trailerFor = (c) => {
  const t = trailers.trailerRow(+c.p.tid);
  const it = t && get('SELECT * FROM items WHERE id=?', t.item_id);
  if (!it) { fail(c.res, 404, 'Finns inte'); return null; }
  if (!allowedFor(c.user.id, it)) { fail(c.res, 403, 'Inte tillgänglig i den här profilen'); return null; }
  return t;
};
const serveTrailer = (c) => {
  const t = trailerFor(c); if (!t) return;
  if (c.user && screenBlock(c)) return; // webben spelar direkt från strömmen
  if (c.q.get('mp4') === '1') {
    return fs.stat(t.path, async (e, s) => {
      if (e || !s.isFile()) return fail(c.res, 404, 'Filen finns inte längre');
      if (!await trailers.serveRemux(c.req, c.res, t.path)) fail(c.res, 503, 'Servern gör redan om andra filer. Försök igen om en stund');
    });
  }
  fs.stat(t.path, (e, s) => e || !s.isFile() ? fail(c.res, 404, 'Filen finns inte längre')
    : streamFile(c.req, c.res, t.path, s.size, { 'Content-Type': MIME[path.extname(t.path).toLowerCase()] || 'video/mp4', 'Cache-Control': 'private, no-transform' }));
};
route('GET', '/api/trailers/:tid/stream', trailerStream, serveTrailer);
route('HEAD', '/api/trailers/:tid/stream', trailerStream, serveTrailer);
// För appar och Chromecast: färdig URL med kortlivad token (webben använder kakan)
route('GET', '/api/trailers/:tid/play', user, (c) => {
  const t = trailerFor(c); if (!t) return;
  if (screenBlock(c)) return; // skärmtid gäller även trailers
  const token = c.user.via !== 'cookie' ? createSession(c.user.id, 'media', { from: c.user, item: TRAILER_SCOPE + t.id, ip: clientIp(c.req) }) : null;
  send(c.res, 200, { url: `/api/trailers/${t.id}/stream${token ? '?t=' + token : ''}`, mime: MIME[path.extname(t.path).toLowerCase()] || 'video/mp4' });
});
// Temamusik: theme.mp3/theme.m4a i titelns mapp (bara titlar profilen får se). Webben spelar den svagt på titelsidan.
route('GET', '/api/items/:id/theme', user, (c) => {
  const it = get('SELECT id, kind, library_id, age, parent_id, version_of, theme FROM items WHERE id=?', +c.p.id);
  if (!it || !it.theme || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Ingen temamusik');
  fs.stat(it.theme, (e, s) => e || !s.isFile() ? fail(c.res, 404, 'Ingen temamusik')
    : streamFile(c.req, c.res, it.theme, s.size, { 'Content-Type': /\.m4a$/i.test(it.theme) ? 'audio/mp4' : 'audio/mpeg', 'Cache-Control': 'private, max-age=3600' }));
});
// Profilens val för temamusik: { shows: true (standard), movies: false (standard) }
route('GET', '/api/me/theme-music', user, (c) => send(c.res, 200, trailers.themePrefs(c.user.id)));
route('PUT', '/api/me/theme-music', user, async (c) => send(c.res, 200, trailers.setThemePrefs(c.user.id, await readJson(c.req))));
// Årssammanfattning: den egna, eller (administratör på betrott nät) någon annans
route('GET', '/api/wrapped/:year', user, (c) => {
  const year = parseInt(c.p.year);
  if (!(year >= 2000 && year <= 2100)) return fail(c.res, 400, 'Ogiltigt år');
  const adminOk = !!c.user.is_admin && (adminAnywhere() || isTrusted(c.req));
  const uid = c.q.get('user') ? +c.q.get('user') : c.user.id;
  if (uid !== c.user.id && !adminOk) return fail(c.res, 403, 'Du kan bara se din egen sammanfattning');
  const u = get('SELECT id, name FROM users WHERE id=?', uid);
  if (!u) return fail(c.res, 404, 'Användaren finns inte');
  send(c.res, 200, { ...wrapped.wrapped(uid, year), user: u, years: wrapped.years(uid),
    users: adminOk ? all('SELECT id, name FROM users ORDER BY name COLLATE NOCASE') : undefined });
});
// Profilens val av version för en film med flera versioner (titelsidan i webben och apparna). version = versionens id,
// null eller 0 = automatiskt. Valet gäller profilen på alla enheter, och /playback och titelsidan använder det när
// klienten inte själv frågar efter en version (Fortsätt titta fortsätter i samma version).
route('PUT', '/api/items/:id/version', user, async (c) => {
  const row = get('SELECT * FROM items WHERE id=?', c.p.id);
  const it = row && ver.mainOf(row);
  if (!it || (it.kind !== 'movie' && it.kind !== 'episode') || !allowedFor(c.user.id, it)) return fail(c.res, 404, 'Finns inte');
  const b = await readJson(c.req);
  const v = b?.version == null || b.version === '' ? 0 : +b.version;
  if (!Number.isInteger(v) || v < 0) return fail(c.res, 400, 'Ogiltig version');
  const versions = ver.versionsOf(it);
  if (!ver.setPick(c.user.id, it, v, versions)) return fail(c.res, 400, 'Versionen hör inte till titeln. Ladda om sidan och välj igen');
  send(c.res, 200, { ok: true, versionPick: v || null });
});
