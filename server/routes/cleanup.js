// Rensning av filmer och serier som ingen tittat på (server/cleanup.js): inställningar, listan Raderas snart, Behåll alltid,
// skyddade samlingar och raderade titlar. Allt är administration (betrott nät).
import { get, all, run } from '../db.js';
import { fail, send, readJson } from '../util.js';
import { audit } from '../auth.js';
import { reqLang, trMessage } from '../i18n.js';
import { scan } from '../scanner.js';
import * as arr from '../arr.js';
import * as cleanup from '../cleanup.js';
import { route, admin } from '../http/router.js';
import { ctx } from '../http/context.js';

const scanLib = (id) => scan(id);
cleanup.start(scanLib);

function overview(c) {
  const s = cleanup.settings(), lang = reqLang(c.req);
  return {
    settings: s, radarr: arr.configured('movie'), sonarr: arr.configured('show'),
    state: { running: cleanup.state.running, lastRun: cleanup.state.lastRun, lastError: cleanup.state.lastError, deletedToday: cleanup.deletedLastDay() },
    libraries: all("SELECT id, name, type FROM libraries WHERE type IN ('movie','show') AND COALESCE(home_video,0)=0 ORDER BY name"),
    // Delade samlingar och administratörens egna (andras privata samlingar visas inte)
    collections: all('SELECT id, name, shared, cleanup_protect FROM custom_collections WHERE shared=1 OR owner_id=? ORDER BY name', c.user.id)
      .map(x => ({ id: x.id, name: x.name, shared: !!x.shared, protected: !!x.cleanup_protect })),
    list: cleanup.list().map(r => cleanup.shape(r, s, lang)),
    kept: cleanup.kept(),
    deleted: cleanup.deleted(50).map(r => ({ id: r.id, kind: r.kind, tmdbId: r.tmdb_id, title: r.title, year: r.year, seasons: r.seasons ? r.seasons.split(',').map(Number) : null,
      size: r.size, deletedAt: r.deleted_at, reason: r.reason ? trMessage(lang, r.reason) : null, releases: r.releases, restored: r.restored }))
  };
}
route('GET', '/api/admin/cleanup', admin, (c) => send(c.res, 200, overview(c)));
route('PUT', '/api/admin/cleanup', admin, async (c) => {
  const b = await readJson(c.req);
  const patch = {};
  for (const k of ['enabled', 'movies', 'shows']) if (b[k] != null) patch[k] = !!b[k];
  if (b.mode != null) { if (!['preview', 'delete'].includes(b.mode)) return fail(c.res, 400, 'Välj Bara visa eller Radera'); patch.mode = b.mode; }
  for (const k of ['months', 'minAddedMonths', 'minReleases', 'minSeeders', 'noticeDays', 'maxPerDay']) if (b[k] != null) patch[k] = b[k];
  if (b.libraries !== undefined) patch.libraries = Array.isArray(b.libraries) ? b.libraries : null;
  const before = cleanup.settings();
  const s = cleanup.save(patch);
  audit('settings_changed', { ...ctx(c), detail: `rensning: ${s.enabled ? (s.mode === 'delete' ? 'radera' : 'bara visa') : 'av'}` });
  // Listan räknas om direkt (inget mot Radarr/Sonarr, det sker i körningen)
  if (s.enabled !== before.enabled || JSON.stringify(s) !== JSON.stringify(before)) cleanup.refresh(s);
  send(c.res, 200, overview(c));
});
// Kör nu: räkna om listan, kontrollera mot Radarr/Sonarr och radera det som är klart (bara i läget Radera). Sökningarna kan
// ta flera minuter – körningen fortsätter i bakgrunden och sidan läser läget med GET.
route('POST', '/api/admin/cleanup/run', admin, (c) => {
  if (!cleanup.settings().enabled) return fail(c.res, 400, 'Slå på rensningen först');
  if (cleanup.state.running) return send(c.res, 202, { running: true });
  cleanup.runOnce({ scan: scanLib }).catch(e => console.warn('[cleanup]', e.message));
  send(c.res, 202, { running: true });
});
// Behåll alltid (titelsidan och listan): { itemId, keep }
route('POST', '/api/admin/cleanup/keep', admin, async (c) => {
  const { itemId, keep } = await readJson(c.req);
  const id = cleanup.keep(+itemId, keep !== false, c.user);
  if (!id) return fail(c.res, 404, 'Titeln finns inte – ladda om sidan');
  const it = get('SELECT title FROM items WHERE id=?', id);
  audit('settings_changed', { ...ctx(c), detail: `rensning: ${keep !== false ? 'behåll alltid' : 'behåll inte'} ${it?.title || id}` });
  send(c.res, 200, cleanup.itemState(id));
});
route('GET', '/api/admin/cleanup/items/:id', admin, (c) => {
  const st = cleanup.itemState(+c.p.id);
  if (!st) return fail(c.res, 404, 'Finns inte');
  st.listed = st.listed.map(x => ({ ...x, note: x.note ? trMessage(reqLang(c.req), x.note) : null }));
  send(c.res, 200, st);
});
// Skyddad samling: titlarna i den rensas aldrig
route('PUT', '/api/admin/cleanup/collections/:id', admin, async (c) => {
  const { protected: on } = await readJson(c.req);
  const col = get('SELECT id FROM custom_collections WHERE id=? AND (shared=1 OR owner_id=?)', +c.p.id, c.user.id);
  if (!col) return fail(c.res, 404, 'Samlingen finns inte – ladda om sidan');
  run('UPDATE custom_collections SET cleanup_protect=? WHERE id=?', on ? 1 : 0, col.id);
  if (cleanup.settings().enabled) cleanup.refresh();
  send(c.res, 200, overview(c));
});
