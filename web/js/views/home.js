// Vyn startsidan (biblioteken, Min lista och samlingar: views/lib.js, sökningen: views/search.js).
// Startsidans Utvalt-karusell: ui/featured.js, "Anpassa startsidan": views/homecustom.js.
import { $, act, api, cardW, esc, fmtDay, fmtDur, imgSrc, later, libs, main, me, safeColor, views, t } from '../core.js';
import { need, playSpoken } from '../lazy.js';
import { route } from '../router.js';
import { bookCard, card, colCard, ebookCard, podCover, seasonCard, shelf, shelfHtml, upcomingCard } from '../ui/cards.js';
import { bindFeatured, featuredHtml } from '../ui/featured.js';
import { emptyState } from '../ui/states.js';

// Startsidans hyllor i den ordning användaren valt (homeLayout från servern, "Anpassa startsidan"). Hyllor som
// servern inte känner till ritas inte; en äldre server utan homeLayout ger standardordningen nedan.
const DEFAULT_ORDER = ['foryou', 'continue', 'listening', 'reading', 'watchlist', 'upcoming', 'because', 'recommended', 'custom', 'recent',
  'short', 'toprated', 'onthisday', 'memories', 'genre', 'gems', 'collections'];
const cards = (list) => list.map(i => card(i)).join('');
/** Kort i "Fortsätt lyssna": ljudböcker öppnar boken, poddavsnitt fortsätter spelas direkt */
const listenCard = (x, i) => x.type === 'podcast'
  ? `<a class="card mcard" href="#/podcast/${+x.podcast}" data-lpod="${i}" aria-label="${esc(t('Fortsätt lyssna: {title}, {v}', { title: x.title, v: x.podcastTitle || '' }))}">${podCover({ id: x.podcast, image: x.image })}${x.duration && x.position ? `<div class="prog"><i style="width:${Math.min(100, x.position / x.duration * 100)}%"></i></div>` : ''}
    <div class="t">${esc(x.title || '')}</div><div class="s">${esc(x.podcastTitle || '')}${x.duration ? ` ${t('· {v} kvar', { v: esc(fmtDur(Math.max(0, x.duration - x.position))) })}` : ''}</div></a>`
  : bookCard(x);
/** Minnen ur fotobiblioteken (photoMemories): ett liggande kort per år med en bild från dagens datum */
const memoryCard = (g) => {
  const tm = g.yearsAgo === 1 ? t('För ett år sedan') : t('För {yearsAgo} år sedan', { yearsAgo: +g.yearsAgo }), s = `${+g.count} ${g.count === 1 ? t('foto') : t('foton')} · ${fmtDay(g.day)}`;
  return `<div class="card land phmem"><a class="clink" href="#/photos/${+g.library}/memories" aria-label="${esc(`${tm}, ${s}`)}"><div class="art" style="background:${safeColor(g.cover?.c) || 'var(--bg3)'}">`
    + (g.cover ? `<img loading="lazy" decoding="async" ${imgSrc(`/api/photos/${+g.cover.id}/img`, cardW() * 1.9)} alt="" width="480" height="270" data-fb="1">` : '')
    + `</div><div class="t">${esc(tm)}</div><div class="s">${esc(s)}</div></a></div>`;
};

// Startsidan visas direkt från förra besöket (sparad per profil i webbläsaren) och byts tyst när servern svarat –
// ingen väntan på servern vid återbesök. Nyckeln är profilens id, så en annan profil aldrig ser någon annans hyllor.
const homeKey = () => 'bxhome1:' + (me?.id || 0);
function cachedHome() { try { return JSON.parse(localStorage.getItem(homeKey()) || 'null'); } catch { return null; } }
function saveHome(o) { try { localStorage.setItem(homeKey(), JSON.stringify(o)); } catch { try { localStorage.removeItem(homeKey()); } catch {} } }
views.home = async () => {
  // ?web=1: samlingarna (collectionsList, ownCollections) kommer i samma svar – en äldre server utan dem: egna anrop
  const soft = (p) => api(p).catch(e => { if (e?.aborted) throw e; return []; });
  const fresh = api('/home?web=1').then(async ({ collectionsList, ownCollections, ...d }) =>
    [d, collectionsList || await soft('/collections'), ownCollections || await soft('/custom-collections')]);
  const old = cachedHome();
  if (old?.d) await renderHome(old.d, old.cols || [], old.own || [], true);
  const [d, cols, own] = await fresh;
  const next = { d, cols, own };
  if (old && JSON.stringify(old) === JSON.stringify(next)) return; // oförändrat – sidan står kvar som den är
  saveHome(next);
  await renderHome(d, cols, own, false);
};
async function renderHome(d, cols, own, fromCache) {
  const keep = !fromCache && main.querySelector('.shelf') ? window.scrollY : null; // uppdatering: behåll skrollläget
  const L = d.homeLayout || { order: DEFAULT_ORDER, hidden: [], hero: 'auto' };
  const off = new Set(L.hidden || []);
  // Installationsguiden är inte klar (bara administratörer på hemnätet, fältet setupPending i /api/status)
  // blocks: ett element per sträng (drawHome jämför dem med förra ritningen)
  const blocks = [];
  if (me.setupPending) blocks.push(`<div class="setup-banner" role="region" aria-label="Installation"><div><b>${t('Slutför installationen')}</b>
    <p class="muted small">${t('Några steg kvar: metadata, bibliotek, omkodning, åtkomst utanför hemmet och hushållet.')}</p></div>
    <a class="btn primary" href="#/setup">${t('Fortsätt guiden')}</a></div>`);
  if (!libs.length) {
    blocks.push(emptyState({ icon: '🎬', title: t('Inga bibliotek ännu'), text: me.is_admin ? t('Lägg till en mapp med filmer eller serier för att komma igång.') : t('Be administratören att lägga till bibliotek.'),
      action: me.is_admin ? { label: t('Lägg till bibliotek'), href: me.setupPending ? '#/setup/libraries' : '#/admin' } : null }));
  }
  // Utvalt överst: standard på bred skärm, valbart under "Anpassa startsidan"
  const hero = d.featured?.length && (L.hero === 'on' || (L.hero !== 'off' && matchMedia('(min-width: 900px)').matches));
  if (hero) blocks.push(featuredHtml(d.featured));
  // Som Plex: en vågrät rad per hylla med stående affischer. Seriebibliotek visar nya avsnitt per säsong.
  const part = {
    foryou: () => d.forYou?.length ? shelfHtml(t('Nytt för dig'), cards(d.forYou), { row: 'foryou',
      extra: `<span class="fycount">${d.forYou.length}</span> <a href="#" id="fyclear">${t('Markera som sedda')}</a>` }) : '',
    continue: () => d.continue.length ? shelfHtml(t('Fortsätt titta'), cards(d.continue), { row: 'continue' }) : '',
    listening: () => d.listening?.length ? shelfHtml(t('Fortsätt lyssna'), d.listening.map(listenCard).join(''), { row: 'listening' }) : '',
    // Fortsätt läsa: påbörjade e-böcker och serietidningar (fältet reading)
    reading: () => d.reading?.length ? shelfHtml(t('Fortsätt läsa'), d.reading.map(b => ebookCard(b)).join(''), { row: 'reading' }) : '',
    watchlist: () => shelf(t('Min lista'), d.watchlist, false, t('<a href="#/watchlist">Visa alla</a>'), 'watchlist'),
    // Kommer snart: avsnitt de närmaste sju dagarna (fältet upcoming)
    upcoming: () => d.upcoming?.length ? shelfHtml(t('Kommer snart'), d.upcoming.map(upcomingCard).join(''), { more: t('<a href="#/calendar">Visa kalendern</a>') }) : '',
    because: () => (d.because || []).map(b => b.items.length ? shelfHtml(t('Eftersom du såg {title}', { title: b.seed.title }), cards(b.items)) : '').join(''),
    recommended: () => shelf(t('Rekommenderat för dig'), d.recommended),
    // Egna samlingar med "Visa på startsidan" (ordningen följer samlingens sortering)
    custom: () => (d.customCollections || []).map(c => shelfHtml(c.name, cards(c.items), { more: `${t('<a href="#/ucollection/{id}">Visa alla</a>', { id: +c.id })}` })).join(''),
    recent: () => d.rows.map(r => {
      const more = `${t('<a href="#/lib/{id}">Visa alla</a>', { id: +r.library.id })}`;
      if (r.seasons?.length) return shelfHtml(t('Nyligen tillagda i {name}', { name: r.library.name }), r.seasons.map(seasonCard).join(''), { more });
      return r.items.length ? shelfHtml(t('Nyligen tillagda i {name}', { name: r.library.name }), cards(r.items), { more }) : '';
    }).join(''),
    short: () => d.shortTonight?.length >= 4 ? shelfHtml(t('Kort film ikväll'), cards(d.shortTonight), { extra: t('<span class="muted small">under 95 minuter</span>') }) : '',
    toprated: () => d.topRated?.length >= 4 ? shelfHtml(t('Topprankat i biblioteket'), cards(d.topRated)) : '',
    // Den här dagen: anteckningen (premiär/sedd för N år sedan) ersätter årtalet under titeln
    onthisday: () => d.onThisDay?.length ? shelfHtml(t('Den här dagen'), d.onThisDay.map(i => card({ ...i, note: i.onThisDay?.note })).join('')) : '',
    memories: () => d.photoMemories?.length ? shelfHtml(t('Den här dagen i dina foton'), d.photoMemories.map(memoryCard).join(''), { land: true }) : '',
    genre: () => d.genreOfDay?.items?.length ? shelfHtml(t('Dagens genre: {genre}', { genre: d.genreOfDay.genre }), cards(d.genreOfDay.items)) : '',
    gems: () => d.hiddenGems?.length >= 4 ? shelfHtml(t('Glömda guldkorn'), cards(d.hiddenGems), { extra: t('<span class="muted small">högt betyg, aldrig sedda</span>') }) : '',
    // Egna samlingar först, sedan TMDB:s filmserier
    collections: () => cols.length || own.length ? shelfHtml(t('Samlingar'), [...own, ...cols].map(colCard).join(''), { more: t('<a href="#/collections">Visa alla</a>') }) : ''
  };
  // Hyllorna ritas i två steg: de första direkt (det som syns), resten i nästa uppgift – annars blir det en enda lång
  // uppgift med hundratals kort (HTML, stil och layout) innan något syns, särskilt på en långsam TV eller telefon
  // Även HTML:en för de senare hyllorna byggs först i andra steget. En hylla = en <section> (shelfHtml); en del
  // (because, recent, custom) kan ge flera.
  const ids = (L.order || DEFAULT_ORDER).filter(id => !off.has(id) && part[id]);
  const secsOf = (id) => { const h = part[id](); return h ? h.split(/(?=<section class="section">)/) : []; };
  let n = 0;
  while (n < ids.length && (keep != null || blocks.filter(b => b.startsWith('<section')).length < FIRST_SHELVES)) blocks.push(...secsOf(ids[n++]));
  const later_ = ids.slice(n);
  if (libs.some(l => l.type === 'movie' || l.type === 'show') && !d.rows.some(r => r.items.length) && !fromCache) {
    const s = await api('/scan');
    // Barnprofil: biblioteket finns men inget har en åldersgräns inom profilens (utan TMDB-nyckel saknas åldersgränser helt)
    const kid = me?.kid && !s.running;
    blocks.push(emptyState({ icon: s.running ? '⏳' : kid ? '🧸' : '🔍', title: s.running ? t('Skannar bibliotek…') : kid ? t('Inget här inom åldersgränsen ännu') : t('Inget innehåll hittades'),
      text: s.running ? `${s.phase} ${s.done}/${s.total}` : kid ? t('Barnprofiler ser bara filmer och serier som har en känd åldersgräns. Utan TMDB-nyckel saknas åldersgränser – en vuxen kan slå på Barnprofiler får se titlar utan känd åldersgräns under Administration → Säkerhet.')
        : t('Kontrollera sökvägarna under Administration.') }));
    if (s.running) later(route, 3000);
  }
  const foot = libs.length ? [`<div class="homefoot"><button type="button" class="ghost" id="homecustom">${t('Anpassa startsidan')}</button></div>`] : [];
  const rest = () => [...later_.flatMap(secsOf), ...foot];
  const my = ++homeDraw;
  const now = keep != null || !later_.length;
  drawHome(now ? blocks.concat(rest()) : blocks, false);
  if (keep != null) window.scrollTo(0, keep);
  if (fromCache) main.removeAttribute('aria-busy');
  const feat = hero && main.querySelector('.feat');
  if (feat && !feat.dataset.bound) { feat.dataset.bound = '1'; bindFeatured(feat, d.featured); }
  const bind = () => bindHome(d);
  if (now) return bind();
  // Efter nästa bildruta (de första hyllorna hinner synas), och inte alls om man gått vidare (later)
  requestAnimationFrame(() => later(() => { if (my !== homeDraw) return; drawHome(rest(), true); bind(); }, 0));
}
const FIRST_SHELVES = 3;
let homeDraw = 0; // en ny ritning (servern svarade) gör att en väntande andra del av den förra inte läggs till
// Startsidans element och deras HTML som de ritades (innan ui/shelves.js lagt till pilarna): när servern svarar med
// något nytt byts bara de hyllor som ändrats – inte hela sidan (stil, layout och bilder för hundratals kort igen)
let drawnEls = [], drawnSrc = [];
const normHtml = (h) => h.replace(/ (?:loading|fetchpriority)="[^"]*"/g, '');
function drawHome(blocks, append) {
  const tp = document.createElement('template');
  tp.innerHTML = blocks.join('');
  const els = [...tp.content.children];
  // Ett block som inte blev precis ett element: ingen jämförelse nästa gång (hela sidan byts, som förut)
  const src = els.length === blocks.length ? blocks.map(normHtml) : els.map(() => null);
  if (append) { main.append(...els); drawnEls.push(...els); drawnSrc.push(...src); return; }
  const cur = [...main.children];
  if (cur.length && cur.length === drawnEls.length && cur.every((e, i) => e === drawnEls[i])) {
    els.forEach((e, i) => {
      if (i >= cur.length) main.append(e);
      else if (src[i] == null || src[i] !== drawnSrc[i]) cur[i].replaceWith(e);
      else els[i] = cur[i]; // oförändrad: elementet på sidan står kvar (med pilar, skrolläge och laddade bilder)
    });
    cur.slice(els.length).forEach(e => e.remove());
  } else main.replaceChildren(...els);
  drawnEls = els; drawnSrc = src;
}
function bindHome(d) {
  if ($('#fyclear')) $('#fyclear').onclick = act(async (e) => { e.preventDefault(); await api('/foryou/seen', { method: 'POST', body: {} }); route(); });
  if ($('#homecustom')) $('#homecustom').onclick = () => need('views/homecustom.js').then(m => m.openHomeCustomizer({ onChange: route }));
  main.querySelectorAll('[data-lpod]').forEach(a => a.onclick = (e) => {
    const x = d.listening[+a.dataset.lpod];
    e.preventDefault();
    playSpoken({ kind: 'podcast', id: x.id, title: x.title, sub: x.podcastTitle, link: `#/podcast/${x.podcast}`, cover: `/api/podcasts/${x.podcast}/image`,
      duration: x.duration || 0, position: x.position || 0, files: [{ id: x.id, offset: 0, duration: x.duration, url: `/api/podcasts/episodes/${x.id}/stream` }] });
  });
}
