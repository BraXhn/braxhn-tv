// Snabbåtgärder på affischkorten (⋮, högerklick, långtryck, Menu-tangenten): spela, sedd/osedd, Min lista,
// ta bort från Fortsätt titta, följ, eget betyg, titta tillsammans och – för administratörer – metadataverktygen.
// Korten i Fortsätt lyssna (ljudböcker och poddavsnitt): färdig, ej påbörjad och ta bort (listenActions).
// Kortet uppdateras direkt (optimistiskt) och ändringar som går att ångra får "Ångra" i toasten.
import { $$, act, api, fmtTime, me, resumeAt, sxe, toast, toastErr, t } from '../core.js';
import { need, play, startPlay, stopSpoken } from '../lazy.js';
import { route } from '../router.js';
import { card, cardItem, listenItem, seasonCard, seasonItem, setCardItem } from './cards.js';
import { closeMenu, openMenu } from './menu.js';

// Metadataverktygen (views/item.js) och samlingsdialogen laddas när de väljs
const editItem = (it) => need('views/item.js').then(m => m.editItem(it));
const matchItem = (it) => need('views/item.js').then(m => m.matchItem(it));
const refreshMeta = (it) => need('views/item.js').then(m => m.refreshMeta(it));
// Betygsdialogen (ui/rating.js) laddas först när den öppnas – kortmenyn finns redan vid start
const rateDialog = (o) => need('ui/rating.js').then(m => m.rateDialog(o));
const fmtStars = (v) => String(v).replace('.', ',');
const addToCollection = (it) => need('ui/collections.js').then(m => m.addToCollection(it));
// Spara offline (js/offline.js laddas när det väljs)
const saveOffline = (it) => need('offline.js').then(m => m.downloadItem(it)).catch(toastErr);

/** Ritar om alla kort för titeln (samma titel kan finnas i flera rader) och behåller fokus */
function redraw(it) {
  setCardItem(it);
  for (const el of $$(`.card[data-id="${it.id}"]`)) {
    const had = el.contains(document.activeElement) ? (document.activeElement.classList.contains('cmenu') ? '.cmenu' : '.clink') : null;
    const tmp = document.createElement('div');
    tmp.innerHTML = card(it, el.classList.contains('land'), { menu: !!el.querySelector('.cmenu') });
    const n = tmp.firstElementChild;
    el.replaceWith(n);
    if (had) n.querySelector(had)?.focus({ preventScroll: true });
  }
}
/**
 * Tar bort kortet ur sin rad (döljer raden om den blir tom) och flyttar fokus till kortet bredvid. Returnerar en funktion
 * som sätter tillbaka det – och fokus på det igen, om fokus stod kvar i raden, i meddelandet (Ångra) eller försvann.
 */
function removeCard(el) {
  const parent = el.parentNode, next = el.nextSibling, section = el.closest('.section');
  const focusNext = el.contains(document.activeElement);
  const sib = el.nextElementSibling || el.previousElementSibling;
  el.remove();
  if (section && !parent.querySelector('.card')) section.hidden = true;
  if (focusNext) (sib?.querySelector('.clink') || document.querySelector('#main h1, #main a, #main button'))?.focus({ preventScroll: true });
  return () => {
    parent.insertBefore(el, next && next.parentNode === parent ? next : null);
    if (section) section.hidden = false;
    const a = document.activeElement;
    if (focusNext && (!a || a === document.body || parent.contains(a) || a.closest('#toast'))) el.querySelector('.clink')?.focus({ preventScroll: true });
  };
}
const rowOf = (el) => el.closest('[data-row]')?.dataset.row || '';
// Ångra får fokus med fjärrkontrollen (focus: true) – annars går den inte att nå med pilarna
const undoToast = (msg, undo) => toast(msg, { action: { label: t('Ångra'), onClick: act(undo) }, focus: true });

async function setWatched(it, watched) {
  const prev = { watched: it.watched, position: it.position, watchedEpisodes: it.watchedEpisodes };
  const apply = (v) => redraw(Object.assign(it, v));
  apply(it.kind === 'show' ? { watched, watchedEpisodes: watched ? it.episodes : 0 } : { watched, position: 0 });
  try { await api(`/items/${it.id}/watched`, { method: 'POST', body: { watched }, bg: true }); }
  catch (e) { apply(prev); return toastErr(e); }
  const msg = watched ? t('Markerad som sedd') : t('Markerad som osedd');
  // En serie som var delvis sedd går inte att återställa avsnitt för avsnitt – då ingen Ångra
  const exact = it.kind !== 'show' || !prev.watchedEpisodes || prev.watched;
  if (!exact) return toast(msg);
  undoToast(msg, async () => {
    apply(prev);
    await api(`/items/${it.id}/watched`, { method: 'POST', body: { watched: !!prev.watched }, bg: true });
    if (prev.position > 0) await api(`/items/${it.id}/continue`, { method: 'POST', body: { hide: false, position: prev.position }, bg: true });
  });
}
async function setWatchlist(it, el, add) {
  const restore = !add && rowOf(el) === 'watchlist' ? removeCard(el) : null;
  try { await api(`/items/${it.id}/watchlist`, { method: 'POST', body: { add }, bg: true }); }
  catch (e) { restore?.(); return toastErr(e); }
  const what = it.kind === 'episode' ? t('Serien') : t('Titeln');
  undoToast(add ? t('{what} ligger nu i Min lista', { what }) : t('{what} är borttagen från Min lista', { what }), async () => {
    restore?.();
    await api(`/items/${it.id}/watchlist`, { method: 'POST', body: { add: !add }, bg: true });
  });
}
async function hideContinue(it, el) {
  const restore = removeCard(el);
  let r;
  try { r = await api(`/items/${it.id}/continue`, { method: 'POST', body: { hide: true }, bg: true }); }
  catch (e) { restore(); return toastErr(e); }
  const pos = r.position;
  if (pos !== it.position) redraw(Object.assign(it, { position: 0 }));
  undoToast(t('Borttagen från Fortsätt titta'), async () => {
    restore();
    await api(`/items/${it.id}/continue`, { method: 'POST', body: { hide: false, position: pos }, bg: true });
    if (pos) redraw(Object.assign(it, { position: pos }));
  });
}
// Kortet i en egen samling som man får ändra (views/collections.js): ta bort titeln ur samlingen, med Ångra
const ucolOf = (el) => { const g = el.closest('[data-ucol][data-edit]'); return g ? +g.dataset.ucol : 0; };
async function removeFromCollection(it, el) {
  const cid = ucolOf(el), restore = removeCard(el);
  try { await api(`/custom-collections/${cid}/items/${it.id}`, { method: 'DELETE', bg: true }); }
  catch (e) { restore(); return toastErr(e); }
  undoToast(t('Borttagen från samlingen'), async () => {
    await api(`/custom-collections/${cid}/items`, { method: 'POST', body: { id: it.id }, bg: true });
    route(); // tillbaka på sin plats i ordningen
  });
}
async function setFollow(it, follow) {
  const r = await api(`/items/${it.id}/follow`, { method: 'POST', body: { follow }, bg: true });
  const name = it.kind === 'episode' ? it.showTitle || t('serien') : it.title;
  toast(r.following ? t('Du följer {name}, nya avsnitt visas under Nytt för dig', { name }) : t('Du följer inte längre {name}', { name }));
}
async function seasonWatched(it) {
  await api(`/items/${it.show}/watched?season=${it.season}`, { method: 'POST', body: { watched: true }, bg: true });
  toast(t('Säsong {season} är markerad som sedd', { season: it.season }));
  if (location.hash === `#/item/${it.show}`) route();
}

/** Menyns val för en titel. st = /items/:id/state (Min lista, följer, nästa avsnitt). */
export function cardActions(it, st, el) {
  const show = it.kind === 'show', media = !show, ep = it.kind === 'episode';
  const pos = media ? resumeAt(it.position, it.duration) : 0;
  const admin = !!me?.adminHere, curate = admin || !!me?.curateHere; // curate: rätta matchning/metadata (även utifrån med 2FA)
  return [
    { icon: '▶', label: t('Fortsätt från {pos}', { pos: fmtTime(pos) }), hidden: !pos, onSelect: () => startPlay(null, it.id, pos) },
    { icon: pos ? '↺' : '▶', label: pos ? t('Spela från början') : t('Spela'), hidden: !media, onSelect: () => startPlay(null, it.id, 0) },
    { icon: '▶', label: st.next ? `${st.next.position > 0 ? t('Fortsätt') : t('Spela')} ${sxe(st.next)}` : '', hidden: !show || !st.next,
      onSelect: () => startPlay(null, st.next.id, st.next.position || 0) },
    'separator',
    { icon: '✓', label: it.watched ? t('Markera som osedd') : (show ? t('Markera serien som sedd') : t('Markera som sedd')), onSelect: () => setWatched(it, !it.watched) },
    { icon: '✓', label: t('Markera säsong {season} som sedd', { season: it.season }), hidden: !ep, onSelect: act(() => seasonWatched(it)) },
    { icon: st.inWatchlist ? '−' : '+', label: st.inWatchlist ? t('Ta bort från Min lista') : (ep ? t('Lägg serien i Min lista') : t('Lägg till i Min lista')),
      onSelect: () => setWatchlist(it, el, !st.inWatchlist) },
    { icon: '▤', label: ep ? t('Lägg serien i en samling…') : t('Lägg till i samling…'), onSelect: () => addToCollection(it) },
    { icon: '★', label: it.userRating ? t('Mitt betyg: {userRating}. Ändra…', { userRating: fmtStars(it.userRating) }) : t('Betygsätt…'),
      onSelect: () => rateDialog({ kind: 'item', id: it.id, title: it.title, value: it.userRating, onSaved: (v) => redraw(Object.assign(it, { userRating: v ?? undefined })) }) },
    { icon: '−', label: t('Ta bort från samlingen'), hidden: !ucolOf(el), onSelect: () => removeFromCollection(it, el) },
    { icon: '✕', label: t('Ta bort från Fortsätt titta'), hidden: rowOf(el) !== 'continue' || !media, onSelect: () => hideContinue(it, el) },
    { icon: st.following ? 'belloff' : 'bell', label: st.following ? t('Sluta följa serien') : t('Följ serien'), hidden: st.following == null,
      onSelect: act(() => setFollow(it, !st.following)) },
    { icon: 'users', label: t('Titta tillsammans…'), hidden: !media || !!me?.kid, onSelect: () => play(it.id, pos, { startParty: true }).catch(toastErr) },
    { icon: '⤓', label: t('Spara offline…'), hidden: !media || me?.canDownload === false || !window.caches, onSelect: () => saveOffline(it) },
    { icon: '⤓', label: t('Ladda ner filen'), hidden: !media || me?.canDownload === false || me?.canDownloadFile === false, href: `/api/stream/${+it.id}/download`, download: true },
    'separator',
    { icon: 'ℹ', label: t('Visa information'), href: `#/item/${+it.id}` },
    { icon: '↗', label: t('Gå till serien'), hidden: !ep, href: `#/item/${+it.show}` },
    'separator',
    { icon: '⟳', label: t('Uppdatera metadata'), hidden: !curate, onSelect: () => refreshMeta(it) },
    { icon: '?', label: t('Fel titel?'), hidden: !curate || ep, onSelect: () => matchItem(it) },
    // Listorna saknar beskrivningen – hämta hela titeln så att Redigera inte tömmer den
    { icon: 'edit', label: t('Redigera…'), hidden: !curate, onSelect: () => editItem(it) },
    { icon: 'image', label: t('Byt bild…'), hidden: !curate, onSelect: () => editItem(it, 'images') },
    { icon: '⟲', label: t('Analysera intro och eftertexter igen'), hidden: !admin || !ep,
      onSelect: act(async () => { await api(`/items/${it.id}/markers/redetect`, { method: 'POST', bg: true }); toast(t('Analyserar i bakgrunden')); }) },
  ];
}

// ---------- Fortsätt lyssna: ljudböcker och poddavsnitt (samma kroppar som filmernas /watched och /continue) ----------
const listenBase = (x) => x.type === 'podcast' ? `/podcasts/episodes/${+x.id}` : `/audiobooks/book/${+x.id}`;
/** Markera som färdig (true) eller ej påbörjad (false): kortet lämnar hyllan; Ångra lägger tillbaka läget och positionen */
async function listenWatched(x, el, watched) {
  // Spelas den just nu skulle nästa sparade position ta tillbaka den: stäng spelaren utan att spara först (inte för
  // Ta bort – den som lyssnar vidare ska få tillbaka kortet, som servern gör)
  stopSpoken(x.type === 'podcast' ? 'podcast' : 'book', x.id);
  const restore = removeCard(el);
  let r;
  try { r = await api(`${listenBase(x)}/watched`, { method: 'POST', body: { watched }, bg: true }); }
  catch (e) { restore(); return toastErr(e); }
  const prev = r.prev || {};
  undoToast(watched ? t('Markerad som färdig') : t('Markerad som ej påbörjad'), async () => {
    restore();
    await api(`${listenBase(x)}/watched`, { method: 'POST', body: { watched: !!(prev.finished || prev.played) }, bg: true });
    if (prev.position > 0) await api(`${listenBase(x)}/continue`, { method: 'POST', body: { hide: false, position: prev.position }, bg: true });
  });
}
/** Ta bort från Fortsätt lyssna: döljs i hyllan, positionen finns kvar (kommer tillbaka när man lyssnar vidare) */
async function listenHide(x, el) {
  const restore = removeCard(el);
  try { await api(`${listenBase(x)}/continue`, { method: 'POST', body: { hide: true }, bg: true }); }
  catch (e) { restore(); return toastErr(e); }
  undoToast(t('Borttagen från Fortsätt lyssna'), async () => {
    restore();
    await api(`${listenBase(x)}/continue`, { method: 'POST', body: { hide: false }, bg: true });
  });
}
/** Menyns val för ett kort i Fortsätt lyssna (x = bok eller poddavsnitt från /api/home eller /api/audiobooks/:lib) */
export function listenActions(x, el) {
  const pod = x.type === 'podcast';
  return [
    { icon: '✓', label: t('Markera som färdig'), onSelect: () => listenWatched(x, el, true) },
    { icon: '↺', label: t('Markera som ej påbörjad'), onSelect: () => listenWatched(x, el, false) },
    { icon: '✕', label: t('Ta bort från Fortsätt lyssna'), onSelect: () => listenHide(x, el) },
    'separator',
    { icon: 'ℹ', label: pod ? t('Gå till podden') : t('Visa boken'), href: pod ? `#/podcast/${+x.podcast}` : `#/book/${+x.id}` },
  ];
}

/** Menyns val för ett säsongskort (nya avsnitt i en säsong) */
export function seasonActions(g, el) {
  const admin = !!me?.adminHere || !!me?.curateHere, sn = g.season === 0 ? t('specialavsnitten') : t('säsong {season}', { season: g.season });
  return [
    { icon: '▶', label: g.next ? `${g.next.position > 0 ? t('Fortsätt') : t('Spela')} S${g.season} · A${g.next.episode}` : '', hidden: !g.next,
      onSelect: () => startPlay(null, g.next.id, g.next.position || 0) },
    'separator',
    { icon: '✓', label: t('Markera {sn} som sedd', { sn }), hidden: !g.unwatched, onSelect: act(async () => {
      await api(`/items/${g.show}/watched?season=${g.season}`, { method: 'POST', body: { watched: true }, bg: true });
      Object.assign(g, { unwatched: 0, next: null });
      const tmp = document.createElement('div'); tmp.innerHTML = seasonCard(g);
      const had = el.contains(document.activeElement); const n = tmp.firstElementChild; el.replaceWith(n);
      if (had) n.querySelector('.clink')?.focus({ preventScroll: true });
      toast(t('{showTitle}: {sn} är markerad som sedd', { showTitle: g.showTitle, sn }));
    }) },
    { icon: '☰', label: t('Visa {sn}', { sn }), href: `#/item/${+g.show}/${+g.season}` },
    { icon: 'ℹ', label: t('Gå till serien'), href: `#/item/${+g.show}` },
    'separator',
    { icon: 'edit', label: t('Redigera serien…'), hidden: !admin, onSelect: act(async () => editItem(await api('/items/' + g.show, { bg: true }))) },
  ];
}

let opening = 0;
/** Öppnar menyn för ett kort. point = muspekarens läge (högerklick/långtryck), annars vid ⋮-knappen. */
export async function openCardMenu(el, point = null) {
  const btn = el.querySelector('.cmenu');
  if (!btn) return;
  if (el.dataset.season != null) {
    const g = seasonItem(el.dataset.show, el.dataset.season);
    if (!g) return;
    const name = `${g.showTitle} – ${g.season === 0 ? t('Specialavsnitt') : t('Säsong ') + g.season}`;
    return openMenu(btn, seasonActions(g, el), { point, title: name, label: t('Åtgärder för {name}', { name }) });
  }
  if (el.dataset.listen) {
    const x = listenItem(el.dataset.listen);
    if (!x) return;
    return openMenu(btn, listenActions(x, el), { point, title: x.title, label: t('Åtgärder för {name}', { name: x.title }) });
  }
  const it = cardItem(el.dataset.id);
  if (!it) return;
  const seq = ++opening;
  let st;
  try { st = await api(`/items/${it.id}/state`, { bg: true }); }
  catch (e) { return toastErr(e); }
  if (seq !== opening || !btn.isConnected) return;
  const name = it.kind === 'episode' ? `${it.showTitle ? it.showTitle + ' ' : ''}${sxe(it)}` : it.title;
  openMenu(btn, cardActions(it, st, el), { point, title: name, label: t('Åtgärder för {name}', { name }) });
}

/** ▶ på kortet: spelar direkt – filmer och avsnitt där man slutade, serier nästa avsnitt */
async function playCard(b) {
  const it = cardItem(b.dataset.cplay);
  if (b.dataset.pos != null || !it) return startPlay(b, +b.dataset.cplay, +b.dataset.pos || 0);
  if (it.kind !== 'show') return startPlay(b, it.id, resumeAt(it.position, it.duration));
  b.disabled = true;
  try {
    const st = await api(`/items/${it.id}/state`, { bg: true });
    if (!st.next) return toast(t('Inga avsnitt att spela'));
    await play(st.next.id, st.next.position || 0);
  } catch (e) { toastErr(e); } finally { b.disabled = false; }
}

/**
 * Ett klick på kortens ▶ ✎ ⋮ (b = knappen). Lyssnaren och snabbmenyn kopplas i app.js, som laddar den här modulen
 * först när någon använder dem (den hör inte till startens moduler).
 */
export function cardClick(b) {
  if (b.classList.contains('cplay')) return playCard(b);
  if (b.classList.contains('cedit')) return act(async () => editItem(await api('/items/' + b.dataset.cedit, { bg: true })))();
  if (b.getAttribute('aria-expanded') === 'true') return closeMenu();
  openCardMenu(b.closest('.card'));
}
