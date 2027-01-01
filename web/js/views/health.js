// Hälsokontroll av biblioteket (administratör på betrott nät): trasiga och avkortade filer, avkodningsfel, ljud ur synk,
// felmärkta språk, låg kvalitet, dubbletter, saknade avsnitt och hög bithastighet (server/health.js). Åtgärder per fynd:
// be Radarr/Sonarr om en ny version (ev. spärra den nuvarande), rätta språkmärkningen (filen ändras inte) och ignorera.
// Titlar vars fil saknas (skanningen hittade inte filen) visas för sig: dolda med framsteg kvar, tas bort efter N dagar eller nu.
// #/health/<flik>; biblioteksfiltret sparas per webbläsare (store).
// @lazy – laddas vid behov (LAZY i js/router.js)
import { $, act, api, esc, fmtDate, fmtNum, later, main, me, store, toast, views, t } from '../core.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { emptyState } from '../ui/states.js';
import { tabsHtml } from '../ui/tabs.js';

const KIND = { broken: t('Trasig fil'), truncated: t('Avkortad'), length: t('Fel längd'), decode: t('Avkodningsfel'), sync: t('Ljud ur synk'),
  audiolang: t('Ljudspråk'), sublang: t('Undertextspråk'), bitrate: t('Hög bithastighet'), quality: t('Låg kvalitet'), duplicate: t('Dubblett'), missing: t('Saknade avsnitt') };
const TABS = [['all', t('Alla'), null], ['broken', t('Trasiga'), ['broken', 'truncated', 'length', 'decode']], ['sync', t('Synk'), ['sync']],
  ['lang', t('Språk'), ['audiolang', 'sublang']], ['quality', t('Kvalitet'), ['quality', 'bitrate']], ['duplicate', t('Dubbletter'), ['duplicate']],
  ['missing', t('Saknade avsnitt'), ['missing']], ['ignored', t('Ignorerade'), null]];
const LANGS = [['swe', t('Svenska')], ['eng', t('Engelska')], ['nor', t('Norska')], ['dan', t('Danska')], ['fin', t('Finska')], ['deu', t('Tyska')], ['fra', t('Franska')],
  ['spa', t('Spanska')], ['ita', t('Italienska')], ['nld', t('Nederländska')], ['pol', t('Polska')], ['jpn', t('Japanska')], ['kor', t('Koreanska')], ['zho', t('Kinesiska')], ['und', t('Okänt språk')]];
const SEV = { error: ['warn-badge hb-err', t('Fel')], warn: ['warn-badge', t('Varning')], info: ['ok-badge hb-info', 'Info'] };
const pad = (n) => String(n).padStart(2, '0');
const titleOf = (i) => i.itemKind === 'episode' ? `${i.show || ''} S${pad(i.season)}E${pad(i.episode)}` : `${i.title}${i.year ? ` (${i.year})` : ''}`;
const langName = (c) => (LANGS.find(([k]) => k === c) || [c, c || t('inget')])[1];
const goneTitle = (g) => g.kind === 'episode' ? `${g.show || ''} S${pad(g.season)}E${pad(g.episode)}`
  : g.kind === 'track' ? `${g.title}${g.artist ? ` – ${g.artist}` : ''}${g.album ? ` (${g.album})` : ''}`
    : g.kind === 'book' || g.kind === 'ebook' ? `${g.title}${g.author ? ` – ${g.author}` : ''}` : `${g.title}${g.year ? ` (${g.year})` : ''}`;
// Länken från listan: titelsidan, albumet (låtar), ljudboken eller e-boken – sidan visas fast filen saknas
const goneLink = (g) => g.kind === 'track' ? (g.albumId ? `#/album/${+g.albumId}` : '') : g.kind === 'book' ? `#/book/${+g.id}` : g.kind === 'ebook' ? `#/ebook/${+g.id}` : `#/item/${+g.link}`;
const GONE_KIND = { track: t('Låt'), book: t('Ljudbok'), ebook: t('E-bok') };
const ACTION = { search: t('Ny version begärd'), blocklist: t('Spärrad, ny version begärd') };

views.health = async (tab = 'all') => {
  if (!me.adminHere) { main.innerHTML = emptyState({ icon: 'lock', title: t('Bara för administratörer på hemnätet') }); return; }
  if (!TABS.some(([k]) => k === tab)) tab = 'all';
  const D = await api('/admin/health');
  const lib = store.get('health.lib') || '';
  const libs = [...new Map(D.issues.map(i => [String(i.libraryId), i.library])).entries()];
  const inLib = D.issues.filter(i => !lib || String(i.libraryId) === lib);
  const of = (k) => { const t = TABS.find(x => x[0] === k); return k === 'ignored' ? inLib.filter(i => i.ignored) : inLib.filter(i => !i.ignored && (!t[2] || t[2].includes(i.kind))); };
  const list = of(tab), s = D.status;
  main.innerHTML = `<div id="hroot"><div class="toolbar"><h1>${t('Hälsokontroll')}</h1>
      <button class="primary small" id="hrun" ${s.enabled ? '' : 'disabled'}>${t('Kontrollera nu')}</button><button class="ghost small" id="hfull" ${s.enabled ? '' : 'disabled'}>${t('Kontrollera allt igen')}</button>
      <button class="ghost small" id="hdiag" aria-haspopup="dialog">${t('Skapa diagnostikpaket')}</button>
      <a class="btn ghost small" href="#/admin">Administration</a></div>
    <div class="panel"><p class="muted small">${t('Servern går igenom biblioteket i bakgrunden med lägsta prioritet och pausar medan något spelas eller kodas om.\n      Varje fil kontrolleras en gång, därefter bara när den ändrats. Inget i dina filer ändras: rättad språkmärkning sparas i BraXhn TV och används vid uppspelningen.')}</p>
      <p>${s.running ? `<b>${t('Kontrollerar…')}</b> ${s.progress ? t('{done} av {total} filer', { done: s.progress.done, total: s.progress.total }) : ''}` : s.enabled ? t('{files} filer kontrollerade{v}', { files: s.files, v: s.checked ? ` ${t('· senast {v}', { v: esc(fmtDate(s.checked)) })}` : '' }) : t('<span class="warn-badge">Avstängd</span>')}</p>
      <details><summary>${t('Inställningar')}</summary><form id="hset" class="row" style="align-items:flex-end;margin-top:8px">
        <label class="switch" style="margin:0"><input type="checkbox" id="hen" ${D.settings.enabled ? 'checked' : ''}> ${t('Hälsokontroll på')}</label>
        <div><label for="hsm">${t('Stickprov per fil')}</label><input id="hsm" type="number" min="0" max="20" value="${D.settings.samples}" style="width:90px"></div>
        <div><label for="hmb">${t('Gräns för bithastighet (Mbit/s, 4K × 2,5)')}</label><input id="hmb" type="number" min="1" max="1000" value="${D.settings.maxMbps}" style="width:110px"></div>
        <div><label for="hgd">${t('Dagar innan titlar vars fil saknas tas bort')}</label><input id="hgd" type="number" min="1" max="3650" value="${D.gone?.keepDays ?? 30}" style="width:110px"></div>
        <button class="small">${t('Spara')}</button></form></details></div>
    <div class="toolbar">${tabsHtml({ label: t('Typ av fynd'), current: tab, items: TABS.map(([k, l]) => ({ key: k, label: `${l} (${of(k).length})`, href: '#/health/' + k })) })}
      ${libs.length > 1 ? `<select id="hlib" aria-label="${t('Bibliotek')}"><option value="">${t('Alla bibliotek')}</option>${libs.map(([id, n]) => `<option value="${esc(id)}" ${id === lib ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>` : ''}</div>
    <div class="panel">${list.length ? `<ul class="hlist">${list.map(i => `<li>
        <span class="${SEV[i.severity]?.[0] || 'warn-badge'}">${esc(KIND[i.kind] || i.kind)}</span>
        <div class="hmain"><a href="#/item/${+i.link}"><b>${esc(titleOf(i))}</b></a><div>${esc(i.detail.msg || '')}</div>
          <div class="muted small">${esc(i.library || '')}${i.file && i.kind !== 'missing' ? ' · ' + esc(i.file) : ''} · ${t('hittad {v}', { v: esc(fmtDate(i.found)) })}${i.action ? ` · <b>${esc(ACTION[i.action] || i.action)}</b> ${esc(fmtDate(i.actionAt))}` : ''}</div></div>
        <div class="hact">${i.actions.includes('replace') ? `<button class="ghost small" data-rep="${i.id}">${i.kind === 'missing' ? t('Be Sonarr söka') : t('Ny version…')}</button>` : ''}
          ${i.actions.includes('lang') ? `<button class="ghost small" data-lang="${i.id}">${t('Rätta språk…')}</button>` : ''}
          <button class="ghost small" data-ign="${i.id}">${i.ignored ? t('Visa igen') : t('Ignorera')}</button></div></li>`).join('')}</ul>`
      : emptyState({ compact: true, icon: tab === 'ignored' ? 'eye' : 'check', title: tab === 'ignored' ? t('Inget ignorerat') : s.files ? t('Inga fynd') : t('Inget kontrollerat än'), text: s.files || tab === 'ignored' ? '' : t('Kontrollen startar en stund efter skanningen, eller med Kontrollera nu.') })}</div>
    ${D.gone?.count ? `<div class="panel"><h2>${t('Titlar vars fil saknas')} (${D.gone.count})</h2>
      <p class="muted small">${t('Skanningen hittade inte filerna, till exempel en disk som inte är ansluten eller en mapp som flyttats. Titlarna syns inte i biblioteket och sökningen, men sedd, framsteg, Min lista och betyg sparas och kommer tillbaka när filen finns igen. De tas bort efter {n} dagar.', { n: D.gone.keepDays })}
        ${D.gone.counts && D.gone.count > D.gone.counts.titles ? t('Musik, ljudböcker och e-böcker likadant: spellistor, favoriter, lyssningar, bokposition och läsposition sparas.') : ''}</p>
      ${D.gone.counts && D.gone.count > D.gone.counts.titles ? `<p class="muted small">${esc([[D.gone.counts.titles, t('filmer och avsnitt')], [D.gone.counts.tracks, t('låtar')],
        [D.gone.counts.books, t('ljudböcker')], [D.gone.counts.ebooks, t('e-böcker')]].filter(([n]) => n).map(([n, l]) => `${fmtNum(n)} ${l}`).join(' · '))}</p>` : ''}
      <p><button class="ghost small" id="hpurge">${t('Ta bort dem nu')}</button></p>
      <ul class="hlist">${D.gone.items.map(g => `<li><span class="warn-badge">${GONE_KIND[g.kind] ? esc(GONE_KIND[g.kind]) : t('Saknas')}</span>
        <div class="hmain">${goneLink(g) ? `<a href="${goneLink(g)}"><b>${esc(goneTitle(g))}</b></a>` : `<b>${esc(goneTitle(g))}</b>`}<div>${esc(g.file || '')}</div>
          <div class="muted small">${esc(g.library || '')} · ${esc(g.dir || '')} · ${t('saknas sedan {v}', { v: esc(fmtDate(g.since)) })} · ${t('tas bort {v}', { v: esc(fmtDate(g.until)) })}</div></div></li>`).join('')}</ul>
      ${D.gone.count > D.gone.items.length ? `<p class="muted small">${t('Visar de {n} senaste.', { n: D.gone.items.length })}</p>` : ''}</div>` : ''}
    ${D.unreadable?.length ? `<div class="panel"><h2>${t('Filer som inte gick att läsa')} (${D.unreadable.length})</h2>
      <p class="muted small">${t('Skanningen kunde inte läsa de här filerna (ffprobe). De försöks igen först när filen ändras. Byt ut eller ta bort filen.')}</p>
      <ul class="hlist">${D.unreadable.map(u => `<li><span class="warn-badge hb-err">${t('Oläsbar')}</span>
        <div class="hmain"><b>${esc(u.file)}</b><div>${esc(u.error || '')}</div>
          <div class="muted small">${esc(u.library || '')} · ${esc(u.dir)} · ${esc(fmtDate(u.at))}${u.skipped ? '' : ` · ${t('försöks igen vid nästa skanning')}`}</div></div></li>`).join('')}</ul></div>` : ''}
    ${D.overrides.length ? `<div class="panel"><h2>${t('Rättad språkmärkning')}</h2><div class="tablewrap"><table>${D.overrides.map(o => `<tr>
      <td><a href="#/item/${+o.item_id}">${esc(o.kind === 'episode' ? `${o.show_title || ''} S${pad(o.season)}E${pad(o.episode)}` : o.title)}</a></td>
      <td class="muted small">${esc(o.track)}</td><td>${esc(o.orig ? langName(o.orig) : t('filens'))} → <b>${esc(langName(o.lang))}</b></td>
      <td class="r"><button class="ghost small" data-unlang="${+o.item_id}" data-track="${esc(o.track)}">${t('Ta bort')}</button></td></tr>`).join('')}</table></div></div>` : ''}</div>`;

  const reload = () => views.health(tab);
  if (s.running) later(() => { if ($('#hroot')) return reload(); }, 4000);
  $('#hlib')?.addEventListener('change', (e) => { store.set('health.lib', e.target.value); reload(); });
  $('#hrun').onclick = act(async () => { await api('/admin/health/run', { method: 'POST', body: {} }); toast(t('Kontrollen startar')); later(reload, 1500); });
  $('#hfull').onclick = act(async () => { await api('/admin/health/run', { method: 'POST', body: { full: true } }); toast(t('Alla filer kontrolleras igen i bakgrunden')); later(reload, 1500); });
  $('#hdiag').onclick = () => diagDialog();
  if ($('#hpurge')) $('#hpurge').onclick = act(async () => {
    if (!await confirmDialog(D.gone.counts && D.gone.count > D.gone.counts.titles
      ? t('Sedd, framsteg, Min lista, betyg, spellistor, favoriter, lyssningar, bokposition och läsposition för dem försvinner. Kommer filerna tillbaka blir de nya.')
      : t('Sedd, framsteg, Min lista och betyg för dem försvinner. Kommer filerna tillbaka blir de nya titlar.'),
      { title: t('Ta bort {n} titlar vars fil saknas?', { n: D.gone.count }), okLabel: t('Ta bort'), danger: true })) return;
    const r = await api('/admin/health/gone/purge', { method: 'POST', body: {} });
    toast(t('{n} titlar togs bort', { n: r.removed })); reload();
  });
  $('#hset').onsubmit = act(async (e) => {
    e.preventDefault();
    await api('/admin/health/settings', { method: 'PUT', body: { enabled: $('#hen').checked, samples: +$('#hsm').value, maxMbps: +$('#hmb').value } });
    await api('/admin/health/gone/settings', { method: 'PUT', body: { keepDays: +$('#hgd').value } });
    toast(t('Sparat')); reload();
  });
  $('#hroot').addEventListener('click', act(async (e) => {
    const b = e.target.closest('[data-rep],[data-lang],[data-ign],[data-unlang]'); if (!b) return;
    if (b.dataset.unlang) { await api('/admin/health/lang', { method: 'PUT', body: { item: +b.dataset.unlang, track: b.dataset.track, lang: '' } }); toast(t('Filens märkning gäller igen')); return reload(); }
    const i = D.issues.find(x => String(x.id) === (b.dataset.rep || b.dataset.lang || b.dataset.ign)); if (!i) return;
    if (b.dataset.ign) { await api(`/admin/health/issues/${i.id}/ignore`, { method: 'POST', body: { ignored: !i.ignored } }); return reload(); }
    if (b.dataset.rep) return replaceDialog(D, i, reload);
    langDialog(i, reload);
  }));
};

function replaceDialog(D, i, reload) {
  const kind = i.itemKind === 'movie' ? 'movie' : 'show', name = kind === 'movie' ? 'Radarr' : 'Sonarr';
  if (!D.arr[kind]) {
    openDialog({ title: t('{name} är inte kopplat', { name }), body: `<p>${t('Koppla {name} under <a href="#/admin">Administration → Sonarr, Radarr och Trakt</a> för att kunna be om en ny version.', { name })}</p>` });
    return;
  }
  const missing = i.kind === 'missing';
  openDialog({ title: missing ? t('Sök efter {v}', { v: i.detail.label || t('avsnitten') }) : t('Ny version av {i}', { i: titleOf(i) }),
    body: missing ? `<p>${t('{name} ombeds söka efter avsnitten som saknas. Avsnitt som inte bevakas börjar bevakas.', { name })}</p>`
      : `<p>${t('{name} ombeds söka efter en ny version. Filen tas inte bort: {name} ersätter den bara med en release som kvalitetsprofilen godtar.', { name })}</p>
      <label class="switch"><input type="checkbox" id="hblk" ${['broken', 'truncated', 'decode'].includes(i.kind) ? 'checked' : ''}> ${t('Spärra den nuvarande releasen (markeras som misslyckad i {name} och hämtas inte igen)', { name })}</label>`,
    actions: [{ label: t('Avbryt') }, { label: missing ? t('Sök') : t('Be om ny version'), kind: 'primary', onClick: async (h) => {
      const r = await api(`/admin/health/issues/${i.id}/replace`, { method: 'POST', body: { blocklist: !!h.$('#hblk')?.checked } });
      toast(missing ? t('{name} söker efter {searched} avsnitt', { name, searched: r.searched }) : t('{name} söker efter en ny version{v}', { name, v: r.blocked ? t('. Den gamla releasen är spärrad') : '' }));
      reload();
    } }] });
}

function langDialog(i, reload) {
  const cur = i.detail.suggest || i.detail.current || 'swe';
  openDialog({ title: t('Rätta språk: {i}', { i: titleOf(i) }),
    body: `<p>${t('{v}: märkt <b>{v2}</b>{v3}.', { v: esc(i.detail.label || i.detail.track), v2: esc(langName(i.detail.current) || t('inget')), v3: i.detail.suggest ? `${t(', troligen <b>{v}</b>', { v: esc(langName(i.detail.suggest)) })}` : '' })}</p>
      <label for="hlsel">${t('Rätt språk')}</label><select id="hlsel">${LANGS.map(([k, l]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <p class="muted small">${t('Sparas i BraXhn TV och används av uppspelningen, förvalen och bibliotekets filter i alla appar. Filen ändras inte.')}</p>`,
    actions: [{ label: t('Avbryt') }, { label: t('Spara'), kind: 'primary', onClick: async (h) => {
      await api('/admin/health/lang', { method: 'PUT', body: { item: i.item, track: i.detail.track, lang: h.$('#hlsel').value } });
      toast(t('Språket är rättat')); reload();
    } }] });
}

// Diagnostikpaketet för supporten: innehållet visas först (exakt det som laddas ner), valet "fil- och mappnamn" bygger om
function diagDialog() {
  let pack = null, gen = 0;
  const kb = (b) => `${fmtNum(Math.max(1, Math.round(b / 1024)))} kB`;
  const d = openDialog({ title: t('Diagnostikpaket'), size: 'wide',
    body: `<p>${t('Paketet hjälper den som felsöker din installation: version, miljö, hårdvaruacceleration, de senaste loggraderna, databasens storlek och bibliotekens storlek. Token, lösenord, nycklar, e-postadresser och IP-adresser maskeras. Läs igenom innehållet innan du delar det, t.ex. i en buggrapport på GitHub.')}</p>
      <label class="switch"><input type="checkbox" id="dgnames"> ${t('Ta med fil- och mappnamn (bibliotekens namn och mappar, sökvägar i loggen)')}</label>
      <div id="dgfiles" aria-live="polite"></div>`,
    actions: [{ label: t('Stäng') }, { label: t('Ladda ner'), kind: 'primary', id: 'dgdl', onClick: () => {
      if (!pack) return false;
      const a = document.createElement('a');
      a.href = `/api/admin/health/diagnostics/${encodeURIComponent(pack.id)}`; a.download = pack.filename;
      document.body.append(a); a.click(); a.remove();
      toast(t('Diagnostikpaketet laddas ner: {name}', { name: pack.filename }));
    } }] });
  const box = d.$('#dgfiles'), dl = d.$('#dgdl');
  const load = async () => {
    const my = ++gen; pack = null; dl.disabled = true;
    box.setAttribute('aria-busy', 'true');
    box.innerHTML = `<p class="muted">${t('Skapar paketet…')}</p>`;
    try {
      const p = await api('/admin/health/diagnostics', { method: 'POST', body: { names: d.$('#dgnames').checked } });
      if (my !== gen) return;
      pack = p; dl.disabled = false;
      box.innerHTML = `<p class="muted small">${t('{n} filer i {name} · {size}', { n: p.files.length, name: esc(p.filename), size: kb(p.bytes) })}</p>
        ${p.files.map(f => `<details class="dgfile"><summary>${esc(f.name)} <span class="muted small">· ${kb(f.bytes)}</span></summary>
          <pre class="dgpre" tabindex="0" translate="no" aria-label="${esc(f.name)}">${esc(f.text)}</pre></details>`).join('')}`;
    } catch (e) { if (my === gen) box.innerHTML = `<p class="err" role="alert">${esc(e.message)}</p>`; }
    finally { if (my === gen) box.setAttribute('aria-busy', 'false'); }
  };
  d.$('#dgnames').onchange = load;
  load();
}
