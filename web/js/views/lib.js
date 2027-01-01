// Vyer: bibliotek (filter och sortering: ui/libfilter.js), hemvideor, Min lista och samlingar.
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js). Startsidan
// ligger i views/home.js; de här vyerna behövs inte vid start.
import { $, act, api, cardW, esc, heroUrl, imgSrc, later, libs, main, me, onLeave, store, sxe, toast, toastErr, views, t } from '../core.js';
import { glyph } from '../ui/icons.js';
import { need, startPlay } from '../lazy.js';
import { route } from '../router.js';
import { iconButton } from '../ui/buttons.js';
import { card, colCard, shelfHtml } from '../ui/cards.js';
import { emptyState } from '../ui/states.js';

const FIRST = 60, CHUNK = 240, PAGE = 300;
const libCard = (i) => i.kind === 'collection' ? colCard(i) : card(i);
/** Byter filtret: sparas per bibliotek i webbläsaren och står i adressen (#/lib/1?…) så att länken går att dela */
function applyFilter(id, qs) {
  store.set('lf.' + id, new URLSearchParams(qs).toString());
  history.replaceState(null, '', `#/lib/${+id}${qs ? '?' + qs : ''}`);
  route();
}
views.lib = async (id, folder) => {
  // Hemvideor: mappar som navigering, liggande kort och datum (fälten home_video/folders från servern)
  if (libs.find(l => l.id === +id)?.home_video) return homeVideos(id, folder);
  // Filtret och sorteringen laddas först här (inte vid start – startsidan behöver dem inte)
  const { SORT_DIR, SORT_LABEL, chips, chipsHtml, filterCount, hasFilter, hashQuery, openFilterPanel } = await need('ui/libfilter.js');
  let qs = hashQuery();
  if (qs == null) {
    // Ingen adressdel: senaste filtret för biblioteket (eller de äldre valen sort/filter)
    qs = store.get('lf.' + id, null);
    if (qs == null) {
      const o = new URLSearchParams(), f = store.get('filter.' + id, ''), s = store.get('sort.' + id, '');
      if (f) o.set('filter', f);
      if (s && s !== 'title') o.set('sort', s);
      qs = o.toString();
    }
    if (qs) history.replaceState(null, '', `#/lib/${+id}?${qs}`);
  }
  const P = new URLSearchParams(qs), scol = +P.get('scol') || null;
  P.delete('scol');
  // Blandat: fröet står i adressen så att ordningen ligger still medan man bläddrar (och i en delad länk)
  if (P.get('sort') === 'random' && !P.get('seed')) {
    P.set('seed', String(Math.floor(Math.random() * 999999)));
    history.replaceState(null, '', `#/lib/${+id}?${P}${scol ? '&scol=' + scol : ''}`);
  }
  qs = P.toString();
  store.set('lf.' + id, qs);
  const cols = store.get('cols.' + id, '1');
  const url = (off) => `/libraries/${id}/items?${qs ? qs + '&' : ''}collections=${cols}&limit=${PAGE}&offset=${off}`;
  const [d, own] = await Promise.all([api(url(0)),
    api(`/custom-collections?library=${encodeURIComponent(id)}`).catch(e => { if (e?.aborted) throw e; return []; })]);
  const lib = d.library, type = lib.type === 'show' ? 'show' : 'movie', movies = type === 'movie';
  qs = d.query ?? qs; // serverns normaliserade filter
  const sort = P.get('sort') || 'title', dir = P.get('order') || SORT_DIR[sort] || 'asc';
  const filtered = hasFilter(qs), nf = filterCount(qs), ch = chips(qs, type), total = d.total ?? d.items.length;
  const editing = scol ? own.find(c => c.id === scol && c.smart && c.editable) : null;
  const unit = movies ? (total === 1 ? t('titel') : t('titlar')) : (total === 1 ? t('serie') : t('serier'));
  main.innerHTML = `<div class="toolbar libbar"><h1>${esc(lib.name)}</h1><span class="muted" id="libcount" aria-live="polite">${total} ${unit}</span>
    <div class="libctl">
    ${movies ? `<select id="cols" aria-label="${t('Visning')}" title="${t('Visa filmer i samma samling som ett kort')}"><option value="1">${t('Samlingar')}</option><option value="0">${t('Alla filmer')}</option></select>` : ''}
    <button type="button" class="ghost" id="fbtn" aria-haspopup="dialog" aria-expanded="false">Filter${nf ? ` <span class="fcount" aria-label="${t('{nf} aktiva', { nf })}">${nf}</span>` : ''}</button>
    <select id="srt" aria-label="${t('Sortering')}">${Object.entries(SORT_LABEL).map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
    ${sort === 'random' ? iconButton({ icon: '↻', label: t('Blanda om'), id: 'reshuffle' })
      : iconButton({ icon: dir === 'asc' ? '↑' : '↓', label: dir === 'asc' ? t('Stigande ordning. Byt till fallande') : t('Fallande ordning. Byt till stigande'), id: 'sdir' })}
    <button type="button" class="ghost" id="shuffle"${total ? '' : ' disabled'} title="${t('Spela en slumpad titel ur det som visas')}">${t('Blanda')}</button>
    ${editing ? `<button type="button" class="primary" id="smartupd">${t('Spara filtret i {name}', { name: esc(editing.name) })}</button>`
      : filtered ? t('<button type="button" class="ghost" id="smartsave">Spara som smart samling</button>') : ''}
    </div></div>
    ${chipsHtml(ch)}
    ${own.length ? shelfHtml(t('Egna samlingar'), own.map(colCard).join(''), { more: t('<a href="#/collections">Alla samlingar</a>') }) : ''}
    ${d.items.length ? `<div class="grid" id="libgrid">${d.items.slice(0, FIRST).map(libCard).join('')}</div><div id="libmore" aria-hidden="true"></div>`
      : filtered ? emptyState({ title: t('Inget som matchar filtret'), text: t('Ta bort ett filter eller välj Rensa alla.') })
      // Administratören kan göra något åt ett tomt bibliotek: vägen dit och vad som brukar vara fel
      : me?.adminHere ? emptyState({ icon: 'folder', title: t('Inget här ännu'), text: t('Inga titlar hittades i bibliotekets mapp. Kontrollera sökvägen under Administration och att filerna heter t.ex. ”Film (2020).mkv”. Skanningen tar några minuter för ett stort bibliotek.'), action: { label: t('Till Administration'), href: '#/admin', kind: 'ghost' } })
      : emptyState({ title: t('Inget här ännu'), text: t('Titlarna dyker upp här när biblioteket har skannats.') })}`;
  // Stora bibliotek: de första korten direkt, resten av sidan i omgångar och nästa sida när man närmar sig slutet
  // (tusentals kort på en gång låser webbläsaren en stund, särskilt på TV och telefon)
  const items = d.items;
  let loaded = d.items.length, loading = false, shown = Math.min(FIRST, items.length), pumping = true;
  const pump = () => {
    const g = $('#libgrid');
    if (!g || shown >= items.length) { pumping = false; return; }
    const next = items.slice(shown, shown + CHUNK);
    shown += next.length;
    g.insertAdjacentHTML('beforeend', next.map(libCard).join(''));
    later(pump, 30);
  };
  later(pump, 30);
  const sentinel = $('#libmore');
  if (sentinel && loaded < total && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(async (es) => {
      if (!es.some(e => e.isIntersecting) || loading || loaded >= total) return;
      loading = true;
      try {
        const n = await api(url(loaded));
        items.push(...n.items); loaded += n.items.length;
        if (!n.items.length) loaded = total;
        if (!pumping) { pumping = true; pump(); }
      } catch (e) { if (!e?.aborted) toastErr(e); } finally { loading = false; }
      if (loaded >= total) io.disconnect();
    }, { rootMargin: '1200px 0px' });
    io.observe(sentinel);
    onLeave(() => io.disconnect());
  }
  const set = (fn) => { const o = new URLSearchParams(qs); fn(o); if (scol) o.set('scol', scol); applyFilter(id, o.toString()); };
  if ($('#cols')) { $('#cols').value = cols; $('#cols').onchange = (e) => { store.set('cols.' + id, e.target.value); route(); }; }
  $('#srt').onchange = (e) => set(o => { const v = e.target.value; o.delete('order'); o.delete('seed'); if (v === 'title') o.delete('sort'); else o.set('sort', v); });
  if ($('#sdir')) $('#sdir').onclick = () => set(o => o.set('order', dir === 'asc' ? 'desc' : 'asc'));
  if ($('#reshuffle')) $('#reshuffle').onclick = () => set(o => o.delete('seed'));
  $('#fbtn').onclick = act(async (e) => {
    const b = e.currentTarget;
    await openFilterPanel(b, { lib, qs, onApply: (q) => set(o => { for (const k of [...o.keys()]) if (!['sort', 'order', 'seed'].includes(k)) o.delete(k); for (const [k, v] of new URLSearchParams(q)) o.set(k, v); }) });
  });
  main.querySelector('.fchips')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]'); if (!b) return;
    const q = b.dataset.chip === 'all' ? new URLSearchParams([...new URLSearchParams(qs)].filter(([k]) => ['sort', 'order', 'seed'].includes(k))).toString() : ch[+b.dataset.chip].remove;
    applyFilter(id, q + (scol ? (q ? '&' : '') + 'scol=' + scol : ''));
    setTimeout(() => ($('.fchip') || $('#fbtn'))?.focus(), 50);
  });
  $('#shuffle').onclick = act(async (e) => {
    const b = e.currentTarget, r = await api(`/libraries/${id}/shuffle${qs ? '?' + qs : ''}`);
    toast(r.play.kind === 'episode' ? t('Blandat: {title} · {play}', { title: r.item.title, play: sxe(r.play) }) : t('Blandat: {title}', { title: r.play.title }));
    startPlay(b, r.play.id, r.shuffle ? 0 : r.play.watched ? 0 : r.play.position || 0, r.shuffle ? { shuffle: r.shuffle } : {}); // serie: blandad ordning
  });
  if ($('#smartsave')) $('#smartsave').onclick = act(async () => {
    const cid = await (await need('ui/collections.js')).collectionForm(null, null, { library: lib.id, query: qs }); // dialogen laddas när den behövs
    if (cid) toast(t('Den smarta samlingen är sparad'), { action: { label: t('Visa'), onClick: () => { location.hash = `#/ucollection/${cid}`; } } });
  });
  if ($('#smartupd')) $('#smartupd').onclick = act(async () => {
    await api(`/custom-collections/${editing.id}`, { method: 'PUT', body: { smart: { library: lib.id, query: qs } } });
    toast(t('Filtret är sparat i {name}', { name: editing.name }));
    location.hash = `#/ucollection/${editing.id}`;
  });
};

// ---------- Hemvideor ----------
const yearSpan = (f) => {
  const a = f.first ? new Date(f.first * 1000).getFullYear() : null, b = f.latest ? new Date(f.latest * 1000).getFullYear() : null;
  return a && b && a !== b ? `${a}–${b}` : String(a || b || '');
};
/** En undermapp som kort: en av klippens miniatyrer, antal klipp och år */
function folderCard(libId, f) {
  const sub = [t('{count} klipp', { count: f.count }), yearSpan(f)].filter(Boolean).join(' · ');
  return `<a class="card land fcard" href="#/lib/${+libId}/${encodeURIComponent(f.path)}" aria-label="${esc(t('Mappen {name}, {sub}', { name: f.name, sub }))}"><div class="art">
    <div class="ph fph" aria-hidden="true"><span class="ficon">${glyph('folder')}</span></div>
    ${f.cover ? `<img loading="lazy" decoding="async" ${imgSrc(`/api/image/${+f.cover}/thumb`, cardW() * 1.9)} alt="" width="480" height="270" data-fb="1">` : ''}
    <span class="badge">${+f.count}</span></div><div class="t">${esc(f.name)}</div><div class="s">${esc(sub)}</div></a>`;
}
async function homeVideos(id, folderArg) {
  let folder = '';
  try { folder = decodeURIComponent(folderArg || ''); } catch {}
  const sort = store.get('hvsort.' + id, 'date'), filter = store.get('filter.' + id, ''), flat = store.get('hvflat.' + id, '0') === '1';
  const q = `sort=${encodeURIComponent(sort)}&filter=${encodeURIComponent(filter)}` + (flat ? '' : `&folder=${encodeURIComponent(folder)}`);
  const d = await api(`/libraries/${id}/items?${q}`);
  const folders = flat ? [] : d.folders || [];
  // Brödsmulor: biblioteket, sedan mapparna ner till den här
  const parts = flat || !folder ? [] : folder.split('/');
  const crumbs = `<nav class="crumbs" aria-label="${t('Mappar')}"><a href="#/lib/${+id}">${esc(d.library.name)}</a>${parts.map((p, i) =>
    ` <span aria-hidden="true">›</span> <a href="#/lib/${+id}/${encodeURIComponent(parts.slice(0, i + 1).join('/'))}"${i === parts.length - 1 ? ' aria-current="page"' : ''}>${esc(p)}</a>`).join('')}</nav>`;
  const count = d.items.length + folders.reduce((n, f) => n + f.count, 0);
  main.innerHTML = `<div class="toolbar"><h1>${esc(parts.at(-1) || d.library.name)}</h1><span class="muted">${t('{count} klipp', { count })}</span>
    <select id="hvflat" title="${t('Visa mapparna eller alla klipp på en gång')}" aria-label="${t('Visning')}"><option value="0">${t('Mappar')}</option><option value="1">${t('Alla klipp')}</option></select>
    <select id="flt" aria-label="Filter"><option value="">${t('Alla')}</option><option value="unwatched">${t('Osedda')}</option><option value="watched">${t('Sedda')}</option></select>
    <select id="srt" aria-label="${t('Sortering')}"><option value="date">${t('Datum (nyast först)')}</option><option value="title">${t('Namn')}</option><option value="added">${t('Senast tillagda')}</option></select></div>
    ${parts.length ? crumbs : ''}
    ${folders.length ? `<h2 class="sr-only">${t('Mappar')}</h2><div class="grid wide" id="hvfolders">${folders.map(f => folderCard(id, f)).join('')}</div>` : ''}
    ${d.items.length ? `${folders.length ? t('<h2 class="hvh">Klipp</h2>') : ''}<div class="grid wide" id="libgrid">${d.items.slice(0, FIRST).map(i => card(i, true)).join('')}</div>`
      : folders.length ? '' : emptyState({ icon: 'film', title: filter ? t('Inget som matchar filtret') : t('Inga klipp här'), text: filter ? t('Välj Alla för att se alla klipp.') : t('Klippen dyker upp här när biblioteket har skannats.') })}`;
  const more = (from) => {
    const g = $('#libgrid');
    if (!g || from >= d.items.length) return;
    g.insertAdjacentHTML('beforeend', d.items.slice(from, from + CHUNK).map(i => card(i, true)).join(''));
    later(() => more(from + CHUNK), 30);
  };
  later(() => more(FIRST), 30);
  $('#srt').value = sort; $('#flt').value = filter; $('#hvflat').value = flat ? '1' : '0';
  $('#srt').onchange = (e) => { store.set('hvsort.' + id, e.target.value); route(); };
  $('#flt').onchange = (e) => { store.set('filter.' + id, e.target.value); route(); };
  $('#hvflat').onchange = (e) => { store.set('hvflat.' + id, e.target.value); if (e.target.value === '1' && folder) location.hash = `#/lib/${+id}`; else route(); };
}

views.watchlist = async () => {
  const items = await api('/watchlist');
  main.innerHTML = `<div class="toolbar"><h1>${t('Min lista')}</h1><span class="muted">${t('{itemsN} titlar', { itemsN: items.length })}</span></div>
    ${items.length ? `<div class="grid" data-row="watchlist">${items.map(i => card(i)).join('')}</div>` : emptyState({ icon: 'bookmark', title: t('Min lista är tom'), text: t('Lägg till filmer och serier med ”+ Min lista” eller med ⋮ på ett kort.') })}`;
};
views.collection = async (id) => {
  const c = await api('/collections/' + id);
  main.innerHTML = `<div class="hero">${c.backdrop ? `<div class="bd" style="background-image:url(${heroUrl(`/api/collection-image/${+c.id}/backdrop`)})"></div>` : ''}
    <div class="in"><div><h1>${esc(c.name)}</h1><div class="meta"><span>${t('{itemsN} filmer', { itemsN: c.items.length })}</span></div>${c.overview ? `<p class="overview">${esc(c.overview)}</p>` : ''}
    ${c.items.find(i => !i.watched) ? `<button class="primary" id="playfirst">${t('▶ Spela {v}', { v: esc(c.items.find(i => !i.watched).title) })}</button>` : ''}</div></div></div>
    <div class="grid" style="margin-top:20px">${c.items.map(i => card(i)).join('')}</div>`;
  const first = c.items.find(i => !i.watched);
  if (first) $('#playfirst').onclick = (e) => startPlay(e.currentTarget, first.id, first.position || 0);
};
