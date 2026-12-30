// Administration – Rensning: filmer och säsonger som ingen tittat på på länge tas bort, men bara om Radarr/Sonarr kan
// ladda ner dem igen. Inställningar, listan Raderas snart (med Behåll alltid), skyddade samlingar och det som raderats.
// Servern: server/cleanup.js, server/routes/cleanup.js.
import { $, $$, act, api, esc, fmtSize, later, locale, toast, t } from '../core.js';
import { confirmDialog } from '../ui/dialog.js';

const day = (s) => s ? new Date(s * 1000).toLocaleDateString(locale, { dateStyle: 'medium' }) : '–';
const name = (x) => `${esc(x.title)}${x.year ? ` (${x.year})` : ''}${x.season != null ? ` · ${t('säsong {n}', { n: x.season })}` : ''}`;
const num = (id, v, min, max) => `<input id="${id}" type="number" min="${min}" max="${max}" value="${v}" style="width:90px">`;

/** Varför titeln är med och vad som händer med den */
function why(x, now) {
  const seen = x.lastSeen ? t('Senast sedd {date}', { date: day(x.lastSeen) }) : t('Aldrig sedd');
  const check = x.checked == null ? t('Inte kontrollerad än')
    : x.canRedownload ? t('{n} utgåvor hittades {date}', { n: x.releases, date: day(x.checked) })
    : t('Raderas inte: {note}', { note: esc(x.note || t('kan inte laddas ner igen')) });
  const when = !x.canRedownload ? '' : x.deleteFrom > now ? t('Raderas tidigast {date}', { date: day(x.deleteFrom) }) : t('Kan raderas vid nästa körning');
  return { seen, check, when };
}

export async function adminCleanup() {
  const el = $('#adm-cleanup'); if (!el) return;
  const D = await api('/admin/cleanup');
  if (!el.isConnected) return;
  paint(el, D);
}

function paint(el, D) {
  const s = D.settings, now = Date.now() / 1000;
  const libOn = (id) => !s.libraries || s.libraries.includes(id);
  const arrNote = !D.radarr && !D.sonarr ? `<p class="warn-badge">${t('Koppla Radarr eller Sonarr under Sonarr, Radarr och Trakt först – utan dem raderas aldrig något.')}</p>` : '';
  const rows = D.list.map(x => { const w = why(x, now); return `<tr>
      <td><a href="#/item/${+x.itemId}">${name(x)}</a><div class="muted small">${esc(x.library || '')} · ${fmtSize(x.size || 0)}</div></td>
      <td class="small">${w.seen}<div class="muted">${t('Tillagd {date}', { date: day(x.added) })}</div></td>
      <td class="small"><span class="${x.canRedownload ? 'ok-badge' : 'muted'}">${w.check}</span>${w.when ? `<div class="muted">${w.when}</div>` : ''}</td>
      <td class="r"><button type="button" class="ghost small" data-clkeep="${+x.itemId}">${t('Behåll alltid')}</button></td></tr>`; }).join('');
  el.innerHTML = `<h2>${t('Rensning av filmer och serier som ingen tittar på')}</h2>
    <p class="muted small">${t('Frivilligt och avstängt från början. Filmer och hela säsonger som ingen i hushållet tittat på på lång tid tas bort för att spara plats – men bara om Radarr (filmer) eller Sonarr (serier) hittar tillräckligt många utgåvor att ladda ner den igen. Det som kan vara svårt att hitta raderas aldrig. Önskar någon titeln igen godkänns önskan direkt.')}</p>
    <p class="muted small">${t('Raderas aldrig: titlar i någons Min lista eller Fortsätt titta, med egna betyg, i skyddade samlingar, markerade Behåll alltid, önskade under perioden, sparade offline, serier någon följer, specialavsnitt och den senaste säsongen av en serie som fortfarande får nya avsnitt.')}</p>
    ${arrNote}
    <form id="clform">
      <label class="switch"><input type="checkbox" id="clon" ${s.enabled ? 'checked' : ''}> ${t('Rensa filmer och serier som ingen tittat på')}</label>
      <div class="row" style="align-items:flex-end">
        <div><label for="clmode">${t('Läge')}</label><select id="clmode"><option value="preview" ${s.mode === 'preview' ? 'selected' : ''}>${t('Bara visa (radera inget)')}</option><option value="delete" ${s.mode === 'delete' ? 'selected' : ''}>${t('Radera')}</option></select></div>
        <div><label for="clmon">${t('Ingen har tittat på (månader)')}</label>${num('clmon', s.months, 6, 36)}</div>
        <div><label for="cladd">${t('Tillagd för minst (månader)')}</label>${num('cladd', s.minAddedMonths, 1, 60)}</div>
        <div><label for="clnot">${t('Varsel (dagar)')}</label>${num('clnot', s.noticeDays, 3, 90)}</div>
        <div><label for="clmax">${t('Högst per dygn')}</label>${num('clmax', s.maxPerDay, 1, 50)}</div></div>
      <div class="row" style="align-items:flex-end">
        <div><label for="clrel">${t('Minst antal utgåvor')}</label>${num('clrel', s.minReleases, 1, 20)}</div>
        <div><label for="clseed">${t('Minst antal delare (torrent)')}</label>${num('clseed', s.minSeeders, 1, 100)}</div>
        <label class="small"><input type="checkbox" id="clmv" ${s.movies ? 'checked' : ''}> ${t('Filmer')}</label>
        <label class="small"><input type="checkbox" id="clsh" ${s.shows ? 'checked' : ''}> ${t('Serier (hela säsonger)')}</label></div>
      <p class="muted small" id="clhelp">${t('Räknas från när titeln lades till om ingen har sett den. Tittande räknas för alla profiler: uppspelning, framsteg, sedd-markering, Trakt och nedladdat för offline. En titel raderas tidigast när varseltiden gått sedan den kom med i listan.')}</p>
      ${D.libraries.length ? `<fieldset class="row" style="border:0;padding:0;margin:8px 0"><legend class="small">${t('Bibliotek som omfattas')}</legend>${D.libraries.map(l => `<label class="small"><input type="checkbox" data-cllib="${l.id}" ${libOn(l.id) ? 'checked' : ''}> ${esc(l.name)}</label>`).join('')}</fieldset>` : ''}
      ${D.collections.length ? `<fieldset class="row" style="border:0;padding:0;margin:8px 0"><legend class="small">${t('Skyddade samlingar (titlarna raderas aldrig)')}</legend>${D.collections.map(c => `<label class="small"><input type="checkbox" data-clcol="${c.id}" ${c.protected ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</fieldset>` : ''}
      <div class="row" style="margin-top:12px"><button class="primary">${t('Spara')}</button>
        <button type="button" class="ghost" id="clrun" ${s.enabled && !D.state.running ? '' : 'disabled'}>${D.state.running ? t('Kontrollerar…') : t('Kontrollera nu')}</button></div>
      <p class="muted small" aria-live="polite" id="clstate">${D.state.running ? t('Frågar Radarr och Sonarr – det kan ta några minuter.') : D.state.lastRun ? t('Senaste körningen {date}', { date: day(D.state.lastRun) }) : ''}${D.state.lastError ? ' · ' + esc(D.state.lastError) : ''}</p>
    </form>
    <h3 style="margin:18px 0 6px;font-size:.9375rem">${t('Raderas snart')} <span class="muted small">(${D.list.length})</span></h3>
    ${s.enabled && s.mode === 'preview' ? `<p class="muted small">${t('Läget är Bara visa: listan visar vad som skulle raderas, men inget raderas.')}</p>` : ''}
    ${D.list.length ? `<div style="max-height:420px;overflow:auto"><table id="cllist"><tr><th>${t('Titel')}</th><th>${t('Tittat')}</th><th>${t('Kan laddas ner igen')}</th><th></th></tr>${rows}</table></div>`
      : `<p class="muted small">${s.enabled ? t('Inget att rensa just nu.') : t('Slå på rensningen för att se listan.')}</p>`}
    ${D.kept.length ? `<details style="margin-top:10px"><summary class="small">${t('Behålls alltid ({n})', { n: D.kept.length })}</summary><table>${D.kept.map(k => `<tr><td><a href="#/item/${+k.itemId}">${esc(k.title)}${k.year ? ` (${k.year})` : ''}</a></td><td class="muted small">${esc(k.user || '')} · ${day(k.at)}</td><td class="r"><button type="button" class="ghost small" data-clunkeep="${+k.itemId}">${t('Ta bort')}</button></td></tr>`).join('')}</table></details>` : ''}
    ${D.deleted.length ? `<details style="margin-top:10px"><summary class="small">${t('Raderade ({n})', { n: D.deleted.length })}</summary><table>${D.deleted.map(x => `<tr><td>${esc(x.title)}${x.year ? ` (${x.year})` : ''}${x.seasons ? ` · ${t('säsong {n}', { n: x.seasons.join(', ') })}` : ''}<div class="muted small">${esc(x.reason || '')}</div></td>
      <td class="muted small">${day(x.deletedAt)} · ${fmtSize(x.size || 0)}</td><td class="small">${x.restored ? t('Önskad igen {date}', { date: day(x.restored) }) : ''}</td></tr>`).join('')}</table></details>` : ''}`;
  bind(el, D);
}

function bind(el, D) {
  const reload = async () => paint(el, await api('/admin/cleanup'));
  $('#clform').onsubmit = act(async (e) => {
    e.preventDefault();
    const libs = $$('[data-cllib]'); const on = libs.filter(b => b.checked).map(b => +b.dataset.cllib);
    const mode = $('#clmode').value;
    if (mode === 'delete' && D.settings.mode !== 'delete' && !await confirmDialog(t('I läget Radera tas filerna bort från disken via Radarr och Sonarr, när varseltiden gått. Det går inte att ångra – titeln måste laddas ner igen.'), { title: t('Radera på riktigt?'), okLabel: t('Radera'), danger: true })) return;
    const body = { enabled: $('#clon').checked, mode, months: +$('#clmon').value, minAddedMonths: +$('#cladd').value, noticeDays: +$('#clnot').value, maxPerDay: +$('#clmax').value,
      minReleases: +$('#clrel').value, minSeeders: +$('#clseed').value, movies: $('#clmv').checked, shows: $('#clsh').checked, libraries: libs.length && on.length === libs.length ? null : on };
    const r = await api('/admin/cleanup', { method: 'PUT', body });
    for (const b of $$('[data-clcol]')) {
      const c = D.collections.find(x => x.id === +b.dataset.clcol);
      if (c && c.protected !== b.checked) await api(`/admin/cleanup/collections/${c.id}`, { method: 'PUT', body: { protected: b.checked } });
    }
    toast(r.settings.enabled && body.mode === 'delete' && r.settings.mode !== 'delete' ? t('Sparat – första gången blir läget Bara visa. Titta på listan och välj Radera sedan.') : t('Sparat'));
    await reload();
  });
  $('#clrun').onclick = act(async () => {
    await api('/admin/cleanup/run', { method: 'POST' });
    toast(t('Kontrollerar mot Radarr och Sonarr – listan uppdateras när det är klart'));
    const poll = async () => { if (!el.isConnected) return; const d = await api('/admin/cleanup'); paint(el, d); if (d.state.running) later(poll, 4000); };
    await poll();
  });
  $$('[data-clkeep]', el).forEach(b => b.onclick = act(async () => { await api('/admin/cleanup/keep', { method: 'POST', body: { itemId: +b.dataset.clkeep, keep: true } }); toast(t('Behålls alltid')); await reload(); }));
  $$('[data-clunkeep]', el).forEach(b => b.onclick = act(async () => { await api('/admin/cleanup/keep', { method: 'POST', body: { itemId: +b.dataset.clunkeep, keep: false } }); await reload(); }));
}

/** Knappen Behåll alltid på titelsidan (bara administratören, när rensningen är påslagen) */
export async function cleanupItemButton(box, itemId) {
  let st;
  try { st = await api(`/admin/cleanup/items/${+itemId}`); } catch { return; }
  if (!st?.enabled || !box.isConnected) return;
  const draw = () => {
    const soon = st.listed?.[0];
    box.innerHTML = `<button type="button" class="ghost small" id="clitem" aria-pressed="${st.keep}">${st.keep ? t('✓ Behålls alltid') : t('Behåll alltid')}</button>
      ${soon && !st.keep ? `<span class="muted small">${soon.canRedownload ? t('Raderas tidigast {date}', { date: day(soon.deleteFrom) }) : t('På listan Raderas snart, men raderas inte: {note}', { note: esc(soon.note || t('kan inte laddas ner igen')) })}</span>` : ''}`;
    $('#clitem', box).onclick = act(async () => { st = await api('/admin/cleanup/keep', { method: 'POST', body: { itemId: +itemId, keep: !st.keep } }); draw(); toast(st.keep ? t('Behålls alltid') : t('Behålls inte längre alltid')); });
  };
  draw();
}
