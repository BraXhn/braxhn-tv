// Vyer: film-, avsnitts- och seriesidor med trailers, extramaterial, eget betyg, omdömen (ui/reviews.js), temamusik, metadataverktyg, undertextsökning och följ-knapp
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, act, api, esc, tmdbImg, fmtDur, fmtRating, fmtSize, fmtTime, heroUrl, imgSrc, main, me, onLeave, resLabel, resumeAt, store, sxe, toast, toastErr, views, t, tn, lenOf, leftOf, endClock } from '../core.js';
import { capsQuery } from '../player/caps.js';
import { curPlayer, liveOpen, loadPlayer, need, openRemotePicker, startPlay } from '../lazy.js';
import { route } from '../router.js';
import { remoteButton } from '../ui/buttons.js';
import { art, card, castShelf, fmtTaken, shelf } from '../ui/cards.js';
import { addToCollection } from '../ui/collections.js';
import { openDialog } from '../ui/dialog.js';
import { bindStars, keyValue, saveRating, starsHtml } from '../ui/rating.js';
import { fillReviews, reviewsHtml } from '../ui/reviews.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { bindTabs, tabsHtml } from '../ui/tabs.js';
import { audioLabel, subLabel } from '../ui/tracklabel.js';
import { versionText } from '../ui/versionlabel.js';
import { playTheme } from '../ui/thememusic.js';
import { closePeek, togglePeek } from '../ui/peek.js';
import { missingBox } from './calendar.js';
import { downloadEpisodes, downloadItem, stateOf, supported as offlineOk } from '../offline.js';

// Rensning (views/admin-cleanup.js): Behåll alltid för administratören, bara när rensningen är påslagen
const keepBox = () => me.adminHere ? '<div class="row" id="clkeep" style="margin-top:10px"></div>' : '';
const keepButton = (it) => { const b = $('#clkeep'); if (b) need('views/admin-cleanup.js').then(m => m.cleanupItemButton(b, it.id)).catch(() => {}); };

// ---------- "Finns även på" (streamingtjänster för titeln) ----------
// Här och inte i views/streaming.js: den vyn laddas först när den öppnas, men rutan syns på varje titelsida
const provLinks = (list) => list.map(p => `<a class="prov${p.mine ? ' mine' : ''}" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="${t('Öppna i {name}', { name: esc(p.name) })}">${p.logo ? `<img src="${esc(tmdbImg(p.logo))}" alt="">` : ''}<span>${esc(p.name)}</span></a>`).join('');
/** Tjänsterna där en titel finns (från /api/items/:id/watch) som HTML, '' om inga */
export const provBlock = (w) => {
  if (!w) return '';
  const sub = [...w.flatrate, ...w.free], pay = [...w.rent, ...w.buy.filter(b => !w.rent.some(r => r.id === b.id))];
  if (!sub.length && !pay.length) return '';
  return `${sub.length ? `<div class="provrow"><span class="muted small">${t('Ingår i')}</span>${provLinks(sub)}</div>` : ''}${pay.length ? `<div class="provrow"><span class="muted small">${t('Hyr/köp')}</span>${provLinks(pay.slice(0, 6))}</div>` : ''}
    <div class="muted small" style="margin-top:4px">${t('Uppgifter från JustWatch via TMDB. Öppnas i tjänstens app eller webbplats.')}</div>`;
};
/** Fyller rutan "Finns även på" på titelsidan (anropas av route() när vyn visats) */
export async function fillWatch() {
  const el = $('[data-wid]'); if (!el) return;
  const w = await api(`/items/${el.dataset.wid}/watch`).catch(() => null);
  const html = provBlock(w);
  if (html && el.isConnected) el.innerHTML = `<h3 style="font-size:.9375rem;margin:14px 0 6px">${t('Finns även på')}</h3>${html}`;
}

/** Raden under fakta för en film eller ett avsnitt: "38 min kvar · slutar 21:47", eller "Slutar 23:40 om du börjar nu"
 *  (efter midnatt "slutar i morgon 00:32", endClock i core.js) */
function whenText(it) {
  const left = leftOf(it), len = lenOf(it), now = Date.now();
  if (left) return `${t('{v} kvar', { v: fmtDur(left) })} · ${t('slutar {time}', { time: endClock(now + left * 1000, now) })}`;
  return len && !it.watched ? t('Slutar {time} om du börjar nu', { time: endClock(now + len * 1000, now) }) : '';
}
/** Sluttiden följer klockan medan sidan är öppen (räknas om varje halvminut, slutar när man lämnar vyn) */
function tickWhen(it) {
  const el = $('#when'); if (!el) return;
  const iv = setInterval(() => { if (el.isConnected) el.textContent = whenText(it); }, 30000);
  onLeave(() => clearInterval(iv));
}
/** Seriens fakta: "3 säsonger · 24 avsnitt · ca 45 min per avsnitt" – specialavsnitt räknas bara när serien inte har annat */
function showFacts(it) {
  const kids = it.children || [], reg = kids.filter(e => e.season > 0), eps = reg.length ? reg : kids;
  const n = new Set(eps.map(e => e.season)).size;
  return [n > 1 || reg.length ? tn(n, '1 säsong', '{n} säsonger') : '', eps.length ? tn(eps.length, '1 avsnitt', '{n} avsnitt') : (it.episodes ? tn(it.episodes, '1 avsnitt', '{n} avsnitt') : ''),
    it.episodeRuntime ? t('ca {v} per avsnitt', { v: fmtDur(it.episodeRuntime) }) : ''].filter(Boolean).join(' · ');
}

function heroHtml(it, extra = '') {
  // Hemvideor (taken): inspelningsdagen i stället för året
  const meta = [it.taken ? esc(fmtTaken(it.taken)) : it.year, it.kind === 'show' ? esc(showFacts(it)) : fmtDur(lenOf(it)),
    it.rating ? `<span class="star">★ ${fmtRating(it.rating)}</span>` : '', it.kind === 'movie' ? resLabel(it.height) : '',
    it.age != null ? `<span class="agebadge" title="${esc(it.cert || '')}">${it.age === 0 ? t('Barntillåten') : it.age + '+'}</span>` : '',
    (it.genres || []).slice(0, 3).map(esc).join(', '), it.studio ? esc(it.studio) : '']
    .filter(Boolean).map(x => `<span>${x}</span>`).join('');
  // Bakgrundens medelfärg (server/imgcolor.js) syns medan bilden laddas
  const bg = /^#[0-9a-f]{6}$/i.test(it.phBackdrop || '') ? `background-color:${it.phBackdrop};` : '';
  return `<div class="hero">${it.backdrop ? `<div class="bd" style="${bg}background-image:url(${heroUrl(`/api/image/${+it.id}/backdrop`)})"></div>` : ''}
    <div class="in"><div class="poster card">${art({ ...it, position: 0 }, false, innerWidth <= 700 ? 130 : 210)}</div>
    <div>${it.logo ? `<h1 class="hlogo"><img src="/api/image/${+it.id}/logo" alt="${esc(it.title)}" decoding="async" data-fb="1"></h1>` : `<h1>${esc(it.title)}</h1>`}<div class="meta">${meta}</div>${it.kind !== 'show' && whenText(it) ? `<p class="when muted" id="when">${esc(whenText(it))}</p>` : ''}
    ${it.tagline ? `<p class="tagline">${esc(it.tagline)}</p>` : ''}${it.overview ? `<p class="overview">${esc(it.overview)}</p>` : ''}${extra}${it.kind !== 'episode' && !me.kid ? `<div class="watchprov" data-wid="${it.id}"></div>` : ''}</div></div></div>`;
}

views.item = async (id, season) => {
  // Flera versioner (t.ex. 4K och 1080p, eller en hel fil och en film i två delar): profilens val sparas på servern
  // (PUT /items/:id/version, gäller alla enheter); ett äldre val i webbläsaren används tills profilen valt
  const local = store.get('version.' + id, '');
  const it = await api('/items/' + id + (local ? '?version=' + encodeURIComponent(local) : ''));
  loadPlayer().catch(() => {}); // titelsidan finns för att spela: spelaren laddas medan sidan ritas
  if (it.kind === 'show') return showView(it, season);
  const chosen = it.versionPick != null ? String(it.versionPick) : local;
  if (it.versionPick != null && local !== chosen) store.set('version.' + id, chosen);
  const verSel = it.versions ? (it.versions.some(v => String(v.id) === String(chosen)) ? String(chosen) : '') : '';
  const resume = resumeAt(it.position, it.duration) > 0;
  const actions = `<div class="row">
    ${resume ? `<button class="primary" data-play="${it.position}" data-warm="${+it.id}:${+it.position || 0}:${it.kind === 'movie' ? 'm' : ''}" data-tvfocus>${t('▶ Fortsätt från {position}', { position: fmtTime(it.position) })}</button><button class="ghost" data-play="0" data-warm="${+it.id}:0:${it.kind === 'movie' ? 'm' : ''}">${t('Börja om')}</button>`
      : `<button class="primary" data-play="0" data-warm="${+it.id}:0:${it.kind === 'movie' ? 'm' : ''}" data-tvfocus>${t('▶ Spela')}</button>`}
    ${remoteButton('playon')}
    <button class="ghost" id="seen">${it.watched ? t('Markera som osedd') : t('Markera som sedd')}</button>
    <button class="ghost" id="wl">${it.inWatchlist ? t('✓ I Min lista') : t('+ Min lista')}</button>${it.kind === 'movie' ? t('<button class="ghost" id="addcol" aria-haspopup="dialog">+ Samling</button>') : ''}${trailerBtns(it)}
    ${me.canDownload === false || !offlineOk() ? '' : `<button class="ghost" id="dloff" title="${t('Spara i webbläsaren och titta utan nät')}">${stateOf(it.kind, it.id) === 'done' ? t('✓ Sparad offline') : stateOf(it.kind, it.id) ? t('⤓ Sparas offline…') : t('⤓ Spara offline')}</button>`}
    ${me.canDownload === false || me.canDownloadFile === false ? '' : it.parts > 1
      ? Array.from({ length: it.parts }, (_, k) => `<a class="btn ghost" href="/api/stream/${+(it.version || it.id)}/download?part=${k + 1}" download>${t('Ladda ner del {n}', { n: k + 1 })}</a>`).join('')
      : `${t('<a class="btn ghost" href="/api/stream/{v}/download" download>Ladda ner</a>', { v: it.version || it.id })}`}
    ${me.curateHere || me.adminHere ? `<button class="ghost" id="refresh">${t('Uppdatera metadata')}</button>${it.taken ? '' : t('<button class="ghost" id="match">Fel titel?</button>')}<button class="ghost" id="edit">${t('Redigera')}</button>` : me.curateBlocked ? `<button class="ghost" id="curatehelp">${t('Uppdatera metadata')}</button>` : ''}</div>`;
  const back = it.kind === 'episode' ? `<p><a class="muted" href="#/item/${it.show}">← ${esc(it.showTitle)}</a> · ${sxe(it)}</p>` : '';
  const versions = it.versions ? `<div class="row verpick" style="margin-top:10px"><label class="muted small" for="ver">Version</label>
    <select id="ver" aria-describedby="verhelp"><option value="">${t('Automatiskt')}</option>${it.versions.map(v => `<option value="${v.id}">${esc(versionText(v))}</option>`).join('')}</select>
    <span class="muted small" id="verhelp">${t('Välj vilken fil som spelas. Valet sparas för din profil.')}</span></div>` : '';
  main.innerHTML = heroHtml(it, back + actions + keepBox() + ratingHtml(it) + versions) + `<div class="tech">
    <span>${t('Fil')}</span><b>${esc(it.file)}</b><span>${t('Storlek')}</span><b>${fmtSize(it.size)}</b>
    <span>Video</span><b>${esc(it.vcodec || '–')} ${it.width ? it.width + '×' + it.height : ''}</b>
    <span>${t('Ljud')}</span><b>${it.audio.map(a => esc(audioLabel(a, { title: false }))).join(', ') || '–'}</b>
    <span>${t('Undertexter')}</span><b>${it.subtitles.map(s => esc(subLabel(s))).join(', ') || '–'}</b>
    ${it.hdr ? `<span>HDR</span>${t('<b>{v} – tonmappas automatiskt på skärmar utan HDR</b>', { v: esc(it.hdr.toUpperCase()) })}` : ''}
    ${it.recap ? `<span>${t('Sammanfattning')}</span><b>${fmtTime(it.recap.start)}–${fmtTime(it.recap.end)}</b>` : ''}
    ${it.intro ? `<span>Intro</span><b>${fmtTime(it.intro.start)}–${fmtTime(it.intro.end)}</b>` : ''}
    ${it.credits ? `<span>${t('Eftertexter')}</span>${t('<b>från {credits}</b>', { credits: fmtTime(it.credits) })}` : ''}
    <span>${t('Uppspelning')}</span><b id="pbinfo">…</b></div>
    <div class="row" style="margin:16px 0 32px"><button class="ghost small" id="subsearch">${t('Sök undertexter online')}</button>
    ${me.is_admin && it.kind === 'episode' ? t('<button class="ghost small" id="markers">Justera intro/eftertexter</button>') : ''}</div>`;
  if ($('#ver')) {
    $('#ver').value = verSel;
    $('#ver').onchange = async (e) => {
      const v = e.target.value;
      try { await api(`/items/${it.id}/version`, { method: 'PUT', body: { version: v ? +v : null } }); }
      catch (err) { toastErr(err); }
      store.set('version.' + it.id, v);
      route();
    };
  }
  api(`/items/${it.id}/playback?${capsQuery(verSel ? { version: verSel } : {})}&info=1`).then(p => {
    const m = { direct: t('Direktuppspelning'), remux: 'Remux', transcode: t('Omkodning') }[p.mode];
    if ($('#pbinfo')) $('#pbinfo').textContent = m + (p.reasons.length ? ' (' + p.reasons.join(', ') + ')' : '');
    // Visa vilken version servern valde automatiskt
    const auto = !verSel && p.versions && p.versions.find(v => v.id === p.version);
    if (auto && $('#ver')) $('#ver').options[0].textContent = t('Automatiskt (') + versionText(auto) + ')';
  }).catch(() => {});
  $('#subsearch').onclick = () => subSearch(it);
  if ($('#dloff')) $('#dloff').onclick = () => downloadItem(verSel ? { ...it, version: +verSel } : it);
  bindWatchlist(it);
  bindCollections(it);
  bindTrailers(it);
  bindRating(it);
  main.insertAdjacentHTML('beforeend', castShelf(it) + extrasShelf(it) + reviewsHtml(it));
  bindExtras(it);
  fillReviews();
  if (it.collectionInfo && it.collectionInfo.items.length > 1) main.insertAdjacentHTML('beforeend', shelf(t('Del av {name}', { name: it.collectionInfo.name }), it.collectionInfo.items, false, `${t('<a href="#/collection/{id}">Visa samlingen</a>', { id: it.collectionInfo.id })}`));
  main.insertAdjacentHTML('beforeend', shelf(t('Liknande'), it.similar));
  if ($('#markers')) $('#markers').onclick = () => editMarkers(it);
  keepButton(it);
  $$('[data-play]').forEach(b => b.onclick = () => startPlay(b, it.id, +b.dataset.play, verSel ? { version: verSel } : {}));
  $('#playon').onclick = (e) => openRemotePicker(e.currentTarget, { item: it.id, title: it.title, position: resume ? it.position : 0 });
  $('#seen').onclick = act(async () => { await api(`/items/${it.id}/watched`, { method: 'POST', body: { watched: !it.watched } }); route(); });
  curateHelp();
  if ($('#refresh')) {
    $('#refresh').onclick = () => refreshMeta(it);
    if ($('#match')) $('#match').onclick = () => matchItem(it);
    $('#edit').onclick = () => editItem(it);
  }
  tickWhen(it);
  playTheme(it);
};

// season = säsong från länken (#/item/:id/:säsong, t.ex. från "Nyligen tillagda"), annars den man sist valde
/** Önskad serie som Sonarr fortfarande laddar ner: "3 av 10 avsnitt klara, 2 laddas ner" (uppdateras medan sidan är öppen) */
function reqBox(id) {
  need('reqstatus.js').then(m => m.keepFresh(async () => {
    const el = $('#reqdl'); if (!el) return false;
    const d = (await m.fetchProgress('ids=' + +id))[id];
    if (!el.isConnected) return false;
    if (!d || (d.state === 'available' && !(d.total > d.have))) { el.hidden = true; return false; }
    el.innerHTML = `<h3 style="font-size:.9375rem;margin:14px 0 6px">${t('Din önskan')}</h3>${m.dlHtml(d, { link: false })}`;
    el.hidden = false;
    return d.state !== 'gone';
  })).catch(() => {});
}
function showView(it, season) {
  const seasons = [...new Set(it.children.map(e => e.season))].sort((a, b) => a - b);
  let cur = season != null && season !== '' && seasons.includes(+season) ? +season : store.get('season.' + it.id, it.next?.season ?? seasons[0]);
  if (!seasons.includes(cur)) cur = seasons[0];
  const nx = it.next;
  const actions = `<div class="row">${nx ? `<button class="primary" id="playnext" data-warm="${+nx.id}:${+nx.position || 0}" data-tvfocus>▶ ${nx.position > 0 ? t('Fortsätt') : t('Spela')} ${sxe(nx)}</button>` : ''}
    ${it.children.length > 1 ? `<button class="ghost" id="shuffle" title="${t('Spela seriens avsnitt i slumpad ordning')}">${t('🔀 Blanda')}</button>` : ''}
    <button class="ghost" id="seen">${it.watched ? t('Markera serien som osedd') : t('Markera serien som sedd')}</button>
    <button class="ghost" id="wl">${it.inWatchlist ? t('✓ I Min lista') : t('+ Min lista')}</button><button class="ghost" id="addcol" aria-haspopup="dialog">${t('+ Samling')}</button>${trailerBtns(it)}
    <button class="ghost" id="follow" title="${t('Få besked när nya avsnitt kommer')}">${it.following ? t('🔔 Följer') : t('🔕 Följ')}</button>
    <select id="fsync" title="${t('Håll nästa osedda avsnitt nedladdade i appen')}" ${it.following ? '' : 'hidden'}>${[['', t('Appen: standard')], ['0', t('Appen: ladda inte ner')], ...[1, 2, 3, 5].map(n => [String(n), t('Appen: håll {n} nedladdade', { n })])].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
    ${me.curateHere || me.adminHere ? `<button class="ghost" id="refresh">${t('Uppdatera metadata')}</button>${it.kind !== 'episode' ? t('<button class="ghost" id="match">Fel titel?</button>') : ''}<button class="ghost" id="edit">${t('Redigera')}</button>` : me.curateBlocked ? `<button class="ghost" id="curatehelp">${t('Uppdatera metadata')}</button>` : ''}</div>`;
  main.innerHTML = heroHtml(it, actions + keepBox() + ratingHtml(it) + '<div id="missing" hidden></div><div id="reqdl" hidden aria-live="polite"></div>') + tabsHtml({ id: 'tabs', label: t('Säsonger'), panel: 'eps', current: cur,
    items: seasons.map(s => ({ key: s, label: s === 0 ? t('Specialavsnitt') : t('Säsong ') + s })) }) + '<div id="eps" role="tabpanel"></div>';
  const renderEps = () => {
    const eps = it.children.filter(e => e.season === cur);
    const allSeen = eps.every(e => e.watched);
    // Lokal säsongsaffisch (season01-poster.jpg bredvid serien)
    const sp = (it.seasonPosters || []).includes(cur) ? `<img class="season-poster" ${imgSrc(`/api/image/${+it.id}/season${+cur}`, 90)} alt="" width="90" height="135" data-fb="1">` : '';
    $('#eps').innerHTML = `<div class="row" style="margin-bottom:10px">${sp}${eps.length > 1 && seasons.length > 1 ? `<button class="ghost small" id="seasonShuffle" title="${t('Spela säsongens avsnitt i slumpad ordning')}">${t('🔀 Blanda säsongen')}</button>` : ''}<button class="ghost small" id="seasonSeen">${allSeen ? t('Markera säsongen som osedd') : t('Markera säsongen som sedd')}</button>${me.canDownload === false || !offlineOk() ? '' : t('<button class="ghost small" id="seasonOff" title="Spara avsnitten i webbläsaren och titta utan nät">⤓ Spara säsongen offline</button>')}</div>
      <h2 class="sr-only">${cur === 0 ? t('Specialavsnitt') : t('Säsong ') + cur}</h2><div class="eps">${eps.map(e => `<div class="ep">${card(e, true).replace(`href="#/item/${e.id}"`, `href="#/item/${e.id}"`)}
      <div class="info"><h3>${e.episode}. ${esc(e.title)}</h3><div class="muted">${[fmtDur(lenOf(e)), e.watched ? t('Sedd') : leftOf(e) ? t('{v} kvar', { v: fmtDur(leftOf(e)) }) : ''].filter(Boolean).join(' · ')}</div>
      ${e.overview ? `<p>${esc(e.overview)}</p>` : ''}
      <div class="acts" style="margin-top:8px"><button class="primary small" data-play="${e.id}" data-pos="${e.position}" data-warm="${+e.id}:${+e.position || 0}">${t('▶ Spela')}</button>
      <button class="ghost small" data-seen="${e.id}" data-w="${e.watched ? 1 : 0}">${e.watched ? t('Markera som osedd') : t('Markera som sedd')}</button></div></div></div>`).join('')}</div>`;
    $$('[data-play]', $('#eps')).forEach(b => b.onclick = () => startPlay(b, +b.dataset.play, +b.dataset.pos));
    if ($('#seasonOff')) $('#seasonOff').onclick = () => downloadEpisodes({ id: it.id, title: it.title }, eps);
    if ($('#seasonShuffle')) $('#seasonShuffle').onclick = shuffleShow(it, cur);
    $$('[data-seen]').forEach(b => b.onclick = act(async () => { await api(`/items/${b.dataset.seen}/watched`, { method: 'POST', body: { watched: b.dataset.w !== '1' } }); route(); }));
    $('#seasonSeen').onclick = act(async () => { await api(`/items/${it.id}/watched?season=${cur}`, { method: 'POST', body: { watched: !allSeen } }); route(); });
  };
  renderEps();
  missingBox($('#missing'), it.id).catch(() => {});
  if (it.request) reqBox(it.request);
  bindWatchlist(it);
  bindCollections(it);
  bindTrailers(it);
  bindRating(it);
  main.insertAdjacentHTML('beforeend', castShelf(it) + extrasShelf(it) + reviewsHtml(it));
  bindExtras(it);
  fillReviews();
  bindFollow(it);
  main.insertAdjacentHTML('beforeend', shelf(t('Liknande serier'), it.similar));
  bindTabs($('#tabs'), (key, tab) => { cur = +key; store.set('season.' + it.id, cur); $('#eps').setAttribute('aria-label', tab.textContent); renderEps(); });
  if (nx) $('#playnext').onclick = (e) => startPlay(e.currentTarget, nx.id, nx.position);
  if ($('#shuffle')) $('#shuffle').onclick = shuffleShow(it);
  keepButton(it);
  if (nx) need('player/recap.js').then(m => m.recapButton(it)).catch(() => {}); // "Det här har hänt" när något är sett
  $('#seen').onclick = act(async () => { await api(`/items/${it.id}/watched`, { method: 'POST', body: { watched: !it.watched } }); route(); });
  curateHelp();
  if ($('#refresh')) { $('#refresh').onclick = () => refreshMeta(it); $('#edit').onclick = () => editItem(it); if ($('#match')) $('#match').onclick = () => matchItem(it); }
  playTheme(it);
}

/** Blanda serien (eller säsongen): servern slumpar första avsnittet och ger blandnyckeln, så att nästa avsnitt i spelaren
 *  följer samma blandade ordning utan upprepning (/api/items/:id/shuffle, server/serieshuffle.js) */
const shuffleShow = (it, season) => act(async (e) => {
  const b = e.currentTarget, r = await api(`/items/${+it.id}/shuffle${season != null ? '?season=' + +season : ''}`);
  toast(t('Blandat: {title} · {play}', { title: it.title, play: sxe(r.play) }));
  return startPlay(b, r.play.id, 0, { shuffle: r.shuffle });
});

// Egna samlingar: "+ Samling" och raden "Ingår i …" under knapparna (bara samlingar profilen ser)
function bindCollections(it) {
  const b = $('#addcol'); if (!b) return;
  const fill = () => api(`/custom-collections?item=${+it.id}`, { bg: true }).then(cols => {
    const inCols = cols.filter(c => c.has);
    $('#incol')?.remove();
    if (inCols.length && b.isConnected) b.closest('.row').insertAdjacentHTML('afterend', `<p class="muted small" id="incol">${t('Ingår i {v}', { v: inCols.map(c => `<a href="#/ucollection/${+c.id}">${esc(c.name)}</a>`).join(', ') })}</p>`);
  }).catch(() => {});
  b.onclick = async () => { await addToCollection(it); fill(); };
  fill();
}
function bindWatchlist(it) {
  const b = $('#wl'); if (!b) return;
  b.onclick = act(async () => {
    const add = !it.inWatchlist;
    await api(`/items/${it.id}/watchlist`, { method: 'POST', body: { add } });
    it.inWatchlist = add;
    b.textContent = it.inWatchlist ? t('✓ I Min lista') : t('+ Min lista');
    toast(it.inWatchlist ? t('Tillagd i Min lista') : t('Borttagen från Min lista'));
  });
}

// ---------- Trailers ----------
function trailerBtns(it) {
  const local = (it.trailers || []).map(t => `<button class="ghost" data-trailer="${+t.id}">▶ ${esc(t.name)}</button>`).join('');
  // YouTube öppnas i ny flik (CSP tillåter inte inbäddning)
  const yt = it.youtube ? `<a class="btn" href="https://www.youtube.com/watch?v=${encodeURIComponent(it.youtube)}" target="_blank" rel="noopener noreferrer">Trailer (YouTube)</a>` : '';
  return local + yt;
}
function bindTrailers(it) {
  $$('[data-trailer]').forEach(b => b.onclick = () => playTrailer(+b.dataset.trailer, it.title));
}
/** Spelar en trailer eller ett extramaterial i en dialog. Klarar webbläsaren inte filen görs den om på servern (?mp4=1). */
function playTrailer(id, title, what = 'trailer') {
  let v, tried = false;
  const d = openDialog({ title: `${title} – ${what}`, size: 'wide', className: 'trailer',
    body: `<video controls autoplay playsinline src="/api/trailers/${+id}/stream"></video>`,
    onClose: () => { v.onerror = null; v.pause(); v.removeAttribute('src'); v.load(); } });
  v = d.$('video');
  v.onerror = () => {
    if (!tried) { tried = true; v.src = `/api/trailers/${+id}/stream?mp4=1`; v.play().catch(() => {}); return; }
    toast(t('Filen kan inte spelas i webbläsaren (filformatet stöds inte)'), { error: true });
  };
}

// ---------- Extramaterial (featurettes, borttagna scener, intervjuer …) grupperat per typ ----------
function extrasShelf(it) {
  const list = it.extras || [];
  if (!list.length) return '';
  const groups = [];
  for (const x of list) { let g = groups.find(y => y.type === x.type); if (!g) groups.push(g = { type: x.type, name: x.group, items: [] }); g.items.push(x); }
  return `<section class="section extras" aria-labelledby="xh"><h2 id="xh">${t('Extramaterial')}</h2><div class="xgroups">${groups.map(g => `<div class="xgroup"><h3>${esc(g.name)} <span class="muted small">${g.items.length}</span></h3>
    <div class="xrow">${g.items.map(x => `<button type="button" class="xcard" data-extra="${+x.id}"><span class="xplay" aria-hidden="true">▶</span><span class="xname">${esc(x.name)}</span>${x.size >= 5e5 ? `<span class="muted small">${fmtSize(x.size)}</span>` : ''}</button>`).join('')}</div></div>`).join('')}</div></section>`;
}
function bindExtras(it) {
  $$('[data-extra]').forEach(b => b.onclick = () => { const x = it.extras.find(y => y.id === +b.dataset.extra); if (x) playTrailer(x.id, it.title, x.name); });
}

// ---------- Mitt betyg (stjärnor, tangenterna 1–5 när titelsidan har fokus) ----------
const ratingHtml = (it) => `<div class="myrating"><span class="muted small" id="myratel">${t('Mitt betyg')}</span>${starsHtml(it.userRating, { id: 'myrate', label: t('Mitt betyg') })}</div>`;
function bindRating(it) {
  const el = $('#myrate'); if (!el) return;
  const ctl = bindStars(el, async (v) => { const r = await saveRating('item', it.id, v); it.userRating = r ?? undefined; });
  // 1–5 (och 0 för att ta bort) var som helst på sidan – utom i fält, dialoger och medan något spelas i helskärm
  const onKey = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || !/^[0-5]$/.test(e.key)) return;
    if (curPlayer() || liveOpen() || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select,[contenteditable],.stars,.popover,[role=menu]')) return;
    if (!el.isConnected) return;
    e.preventDefault();
    ctl.commit(keyValue(e.key, +el.dataset.v || 0));
  };
  document.addEventListener('keydown', onKey);
  onLeave(() => document.removeEventListener('keydown', onKey));
}

export async function refreshMeta(it) {
  toast(t('Uppdaterar…'));
  try { await api(`/items/${it.id}/refresh`, { method: 'POST', body: {}, bg: true }); toast(t('Klart')); route(); }
  catch (e) { toastErr(e); }
}
/** done: anropas efter en lyckad matchning i stället för att hela sidan ritas om (Administration: bara listan, så att
 *  man stannar där man var – ärende #9) */
export function matchItem(it, done = null) {
  const h = openDialog({ title: t('Välj rätt {v}', { v: it.kind === 'show' ? t('serie') : t('film') }), size: 'wide',
    body: `<form id="mf" class="row" style="align-items:flex-end"><div style="flex:1;min-width:180px"><label for="mq">${t('Sök')}</label><input id="mq" value="${esc(it.title)}"></div>
    <div><label for="my">${t('År')}</label><input id="my" type="number" value="${it.year || ''}" style="width:100px"></div><button class="primary">${t('Sök')}</button>
    ${me.is_admin ? `<button type="button" class="ghost" id="mpeekb" aria-expanded="false" aria-controls="mpeek">${t('Visa filen')}</button>` : ''}</form>
    <div class="matchwrap"><div id="mres" class="matchgrid" aria-live="polite">${loadingState({ kind: 'inline', label: t('Söker…') })}</div>
    <div id="mpeek" class="peek-host" hidden></div></div>
    <p class="muted small" id="mlock"></p>`,
    actions: [{ label: t('Lås upp (automatisk matchning)'), id: 'munlock', onClick: async () => {
      await api(`/items/${it.id}/match`, { method: 'POST', body: { unlock: true }, bg: true }); toast(t('Upplåst – matchas automatiskt vid nästa skanning'));
    } }, { label: t('Stäng') }] });
  const d = h.el, close = () => h.close();
  $('#munlock', d).hidden = true;
  // "Visa filen": ett kort klipp ur filen bredvid förslagen (ui/peek.js) – strömmen stängs med dialogen
  if ($('#mpeekb', d)) { $('#mpeekb', d).onclick = () => togglePeek($('#mpeek', d), it.id, $('#mpeekb', d)); h.closed.then(() => closePeek($('#mpeek', d))); }
  // Första sökningen utan sökord: servern söker på mappens/filens titel och år (inte på det kanske felaktiga namnet)
  // och fyller i fälten med det
  const search = async (first = false) => {
    $('#mres', d).innerHTML = loadingState({ kind: 'inline', label: t('Söker…') });
    try {
      const r = await api(first ? `/items/${it.id}/match` : `/items/${it.id}/match?q=${encodeURIComponent($('#mq', d).value)}&year=${encodeURIComponent($('#my', d).value)}`, { bg: true });
      if (first && d.isConnected) { $('#mq', d).value = r.query?.q || it.title; $('#my', d).value = r.query?.year || ''; }
      $('#mlock', d).textContent = r.locked ? t('Matchningen är låst och ändras inte vid omskanning.') : '';
      $('#munlock', d).hidden = !r.locked;
      $('#mres', d).innerHTML = r.results.map(x => `<button class="mcard${x.id === r.current ? ' on' : ''}" data-tid="${x.id}">
        ${x.poster ? `<img src="${esc(tmdbImg(x.poster))}" alt="" loading="lazy">` : '<div class="ph"></div>'}
        <div><b>${esc(x.title)}</b> ${x.year ? `<span class="muted">(${x.year})</span>` : ''}${x.original && x.original !== x.title ? `<div class="muted small">${esc(x.original)}</div>` : ''}
        <div class="small muted">${esc(x.overview)}</div></div></button>`).join('') || emptyState({ compact: true, title: t('Inga träffar'), text: t('Prova en annan stavning eller originaltiteln.') });
      $$('[data-tid]', d).forEach(b => b.onclick = async () => {
        b.disabled = true;
        try { await api(`/items/${it.id}/match`, { method: 'POST', body: { tmdbId: +b.dataset.tid }, bg: true }); toast(t('Matchat')); close(); if (done) done(); else route(); }
        catch (e) { toastErr(e); b.disabled = false; }
      });
    } catch (e) { if (d.isConnected) $('#mres', d).innerHTML = errorState(e, { compact: true }); }
  };
  $('#mf', d).onsubmit = (e) => { e.preventDefault(); search(); };
  search(true);
}
/** Dialogen "Redigera" (fält med lås, bilder, avancerat) – views/itemedit.js laddas först när den behövs (@lazy) */
export async function editItem(it, tab = 'general') {
  try { return await (await import('./itemedit.js')).openEditor(it, tab); } catch (e) { toastErr(e); }
}

// ---------- undertexter online (subsearch.js, samma sökning som under ⚙ i spelaren) ----------
// Stängs dialogen: ladda bara om sidan om något faktiskt hämtades
const subSearch = (it) => need('subsearch.js').then(m => m.subSearch(it.version ?? it.id, { title: it.kind === 'episode' ? it.showTitle || '' : it.title,
  onClose: (got, v) => { if (got && v !== 'route' && !curPlayer() && !liveOpen()) route(); } })).catch(toastErr);

function editMarkers(it) {
  const tm = (x) => x == null ? '' : fmtTime(x);
  const sec = (v) => { v = v.trim(); if (!v) return null; return v.split(':').reduce((a, x) => a * 60 + (+x || 0), 0); };
  openDialog({ title: t('Intro och eftertexter'), form: true,
    body: `<p class="muted">${t('Ange tider som mm:ss eller h:mm:ss. Lämna tomt för att ta bort.')}</p>
    <div class="row"><div style="flex:1"><label for="is">Intro start</label><input id="is" inputmode="numeric" value="${tm(it.intro?.start)}"></div><div style="flex:1"><label for="ie">${t('Intro slut')}</label><input id="ie" inputmode="numeric" value="${tm(it.intro?.end)}"></div></div>
    <label for="cs">${t('Eftertexter börjar')}</label><input id="cs" inputmode="numeric" value="${tm(it.credits)}">`,
    actions: [{ label: t('Analysera säsongen igen'), onClick: async () => { await api(`/items/${it.id}/markers/redetect`, { method: 'POST', bg: true }); toast(t('Analyserar i bakgrunden')); } },
      { label: t('Avbryt') },
      { label: t('Spara'), kind: 'primary', submit: true, onClick: async ({ $: q }) => {
        await api(`/items/${it.id}/markers`, { method: 'PUT', body: { introStart: sec(q('#is').value), introEnd: sec(q('#ie').value), creditsStart: sec(q('#cs').value) }, bg: true });
        toast(t('Sparat')); route();
      } }] });
}
function bindFollow(it) {
  const b = $('#follow'), sel = $('#fsync'); if (!b) return;
  if (sel) sel.value = it.sync == null ? '' : String(it.sync);
  b.onclick = act(async () => {
    const r = await api(`/items/${it.id}/follow`, { method: 'POST', body: { follow: !it.following } });
    it.following = r.following; it.sync = r.sync;
    b.textContent = it.following ? t('🔔 Följer') : t('🔕 Följ');
    if (sel) sel.hidden = !it.following;
    toast(it.following ? t('Du följer {title} – nya avsnitt visas under Nytt för dig', { title: it.title }) : t('Du följer inte längre {title}', { title: it.title }));
  });
  if (sel) sel.onchange = act(async () => { const r = await api(`/items/${it.id}/follow`, { method: 'POST', body: { follow: true, sync: sel.value } }); it.sync = r.sync; toast(t('Sparat')); });
}

// Administratör utanför hemmet utan rätt att rätta härifrån: förklara varför i stället för att bara dölja knapparna
function curateHelp() {
  const b = $('#curatehelp'); if (!b) return;
  b.onclick = () => toast(me.curateBlocked === 'off'
    ? t('Att rätta matchning och metadata utanför hemmet är avstängt. Slå på det under Administration → Inställningar (från hemnätet).')
    : t('Utanför hemmet krävs tvåstegsverifiering eller en passkey för att rätta matchning och metadata. Slå på det under Mitt konto → Tvåstegsverifiering (på huvudkontot).'));
}
