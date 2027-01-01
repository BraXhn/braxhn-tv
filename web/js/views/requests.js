// Vy: önskningar (filmer och serier som användarna vill ha, album/artister via Lidarr – views/musicrequest.js, och böcker via Readarr – js/bookrequest.js)
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
// Överst en sökruta med Filmer/Serier (och Album/Artister med Lidarr) som söker medan man skriver. Innan man sökt visas
// veckans populära titlar (/api/requests/popular) som förslag. Träffarna är affischkort med en bricka (Önska, Önskad,
// Laddas ner 45 %, Finns – titta, På Netflix); ett klick på affischen öppnar en dialog med bakgrundsbild, beskrivning
// och en stor Önska-knapp. Mina önskemål är kort i grupper: Pågår, Väntar på svar, Klara och Nekade.
// Samma regler som appen (apps/apple/Shared/RequestsCore.swift).
import { $, $$, act, api, esc, tmdbImg, locale, main, me, store, toast, views, toastErr, t } from '../core.js';
import { route } from '../router.js';
import { openDialog, promptDialog } from '../ui/dialog.js';
import { emptyState, errorState } from '../ui/states.js';
import { dlHtml, fetchProgress, keepFresh } from '../reqstatus.js';
import { MUSIC_KIND, fillProgress, renderMusicResults, statusBadge } from './musicrequest.js';
import { BOOK_STATUS, FORMAT_LABEL, openBookRequest, progressText } from '../bookrequest.js';

export const REQ_STATUS = { pending: [t('Väntar på godkännande'), 'warn-badge'], approved: [t('Godkänd'), 'ok-badge'], sent: [t('Skickad för nedladdning'), 'ok-badge'],
  available: [t('Finns att titta på'), 'ok-badge'], declined: [t('Nekad'), 'warn-badge'], failed: [t('Misslyckades'), 'warn-badge'] };
// Statusens färg på korten (den färgade kanten och pricken)
const TONE = { pending: 'warn', approved: 'ok', sent: 'ok', available: 'ok', declined: 'err', failed: 'err' };
// Grupperna i Mina önskemål (RequestsCore.grouped): administratören har det som väntar på svar först
const GROUP = { pending: 'pending', available: 'done', declined: 'declined' };
const groupOf = (s) => GROUP[s] || 'active';
const GROUP_TITLE = () => ({ active: t('Pågår'), pending: t('Väntar på svar'), done: t('Klara'), declined: t('Nekade') });
const isMusic = (k) => k === 'album' || k === 'artist';
const SEARCH_DELAY = 450;
const ICON_SEARCH = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
// Förslagen per typ och språk under besöket (servern sparar TMDB:s lista i 6 timmar)
const POPULAR = new Map();

/** Brickan på ett affischkort (samma regler som RequestsCore.badge): { text, tone, add } – add = knappen Önska */
export function hitBadge(x, d) {
  // Rensad här förut (server/cleanup.js): kan önskas tillbaka och godkänns då direkt
  if (x.returning && !x.request) return { text: t('Önska tillbaka'), tone: 'add', icon: '+', add: true };
  if (x.inLibrary) return { text: t('Finns, titta'), tone: 'ok', icon: '▶' };
  if (x.request) {
    if (d) {
      const p = Math.round(Math.max(0, Math.min(100, +d.percent || 0)));
      if (d.state === 'downloading') return { text: t('Laddas ner {p} %', { p }), tone: 'ok', icon: '↓' };
      if (d.state === 'paused') return { text: t('Pausad {p} %', { p }), tone: 'warn', icon: 'Ⅱ' };
      if (d.state === 'importing') return { text: t('Läggs in'), tone: 'ok', icon: '↓' };
      if (d.state === 'available') return { text: t('Finns nu'), tone: 'ok', icon: '✓' };
      if (['searching', 'queued', 'notFound'].includes(d.state)) return { text: t('Letas efter'), tone: 'warn', icon: '…' };
      if (d.state === 'unreleased') return { text: t('Inte utgiven än'), tone: 'warn', icon: '…' };
    }
    const S = { pending: [t('Önskad'), 'warn', '●'], approved: [t('Godkänd'), 'ok', '✓'], sent: [t('På väg'), 'ok', '↓'], available: [t('Finns nu'), 'ok', '✓'],
      declined: [t('Nekad'), 'err', '✕'], failed: [t('Misslyckades'), 'err', '!'] }[x.request] || [t('Önskad'), 'warn', '●'];
    return { text: S[0], tone: S[1], icon: S[2] };
  }
  const svc = (x.streaming || []).map(s => String(s).trim()).filter(Boolean);
  if (svc.length) return { text: t('På {v}', { v: svc.length > 1 ? `${svc[0]} +${svc.length - 1}` : svc[0] }), tone: 'info', icon: '▭' };
  return { text: t('Önska'), tone: 'add', icon: '+', add: true };
}

views.requests = async () => {
  // Musikönskningar (Lidarr, /api/music-requests) och bokönskningar (Readarr, /api/book-requests) har egna tabeller men visas i samma lista
  const opt = (p) => api(p).catch(e => { if (e.aborted) throw e; return null; });
  const [R, MR, BR] = await Promise.all([api('/requests'), opt('/music-requests'), opt('/book-requests')]);
  const music = !!MR?.canRequest, canReq = R.canRequest || music;
  const items = [...R.items.map(r => ({ ...r, base: '/requests' })), ...(MR?.items || []).map(r => ({ ...r, base: '/music-requests' })),
    ...(BR?.items || []).map(r => ({ ...r, base: '/book-requests' }))].sort((a, b) => b.created - a.created);
  const KINDS = [...(R.canRequest ? [['movie', t('Filmer')], ['show', t('Serier')]] : []), ...(music ? [['album', t('Album')], ['artist', t('Artister')]] : [])];
  const kinds = KINDS.map(k => k[0]);
  let kind = kinds.includes(store.get('reqkind', 'movie')) ? store.get('reqkind', 'movie') : kinds[0];
  const isBook = (r) => r.base === '/book-requests', isFilm = (r) => r.base === '/requests';
  const kindLabel = (r) => isBook(r) ? `${FORMAT_LABEL()[r.format] || ''}${r.author ? ' · ' + esc(r.author) : ''}` : r.kind === 'movie' ? t('Film') : r.kind === 'show' ? t('Serie') : MUSIC_KIND[r.kind] || esc(r.kind);
  const day = (s) => s ? new Date(s * 1000).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: new Date(s * 1000).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '';
  const status = (r) => {
    if (isBook(r)) { const s = BOOK_STATUS()[r.status]; return `<span class="${s?.[1] || ''}">${s?.[0] || esc(r.status)}</span>${r.progress ? `<div class="small muted">${esc(progressText(r.progress))}</div>` : ''}`; }
    if (!isFilm(r)) return r.status === 'sent' ? `<span class="ok-badge" data-mrprog="${r.id}">${t('Laddas ner')}</span>` : statusBadge(r.status);
    return `<span class="${REQ_STATUS[r.status]?.[1] || ''}">${REQ_STATUS[r.status]?.[0] || esc(r.status)}</span>`;
  };
  const poster = (r) => r.poster || r.cover ? `<img src="${esc(r.cover || tmdbImg(r.poster))}" alt="" loading="lazy">` : `<div class="ph" aria-hidden="true">${esc(r.title)}</div>`;
  const buttons = (r) => [
    me.adminHere && ['pending', 'failed', 'approved'].includes(r.status) ? `<button class="primary small" data-rqok="${r.base}/${r.id}">${r.status === 'failed' ? t('Försök igen') : r.status === 'approved' ? t('Skicka') : t('Godkänn')}</button>` : '',
    me.adminHere && r.status === 'pending' ? `<button class="ghost small" data-rqno="${r.base}/${r.id}">${t('Neka')}</button>` : '',
    me.adminHere || (r.userId === me.id && r.status === 'pending') ? `<button class="ghost small rq-del" data-rqdel="${r.base}/${r.id}" aria-label="${t('Ta bort {title}', { title: esc(r.title) })}">${t('Ta bort')}</button>` : ''].join('');
  const reqCard = (r) => {
    const meta = [kindLabel(r), R.all || MR?.all ? esc(r.user || '') : '', day(r.created), r.note ? esc(r.note) : ''].filter(Boolean).join(' · ');
    const acts = buttons(r);
    return `<article class="rq-card t-${TONE[r.status] || 'warn'}"><div class="rq-poster${isMusic(r.kind) ? ' sq' : ''}">${poster(r)}</div>
      <div class="rq-info"><h3>${esc(r.title)}${r.year ? ` <span class="muted">(${r.year})</span>` : ''}${r.kind === 'album' && r.artist ? ` <span class="muted">– ${esc(r.artist)}</span>` : ''}</h3>
        <div class="muted small">${meta}</div>
        <div class="rq-st"${isFilm(r) ? ` data-dl="${r.id}"` : ''}>${status(r)}</div>
        ${acts ? `<div class="rq-acts">${acts}</div>` : ''}</div></article>`;
  };
  const order = R.all ? ['pending', 'active', 'done', 'declined'] : ['active', 'pending', 'done', 'declined'];
  const mineInner = (list) => order.map(g => [g, list.filter(r => groupOf(r.status) === g)]).filter(([, l]) => l.length)
    .map(([g, l]) => `<section class="rq-group" aria-labelledby="rqg-${g}"><h3 class="rq-gh" id="rqg-${g}">${GROUP_TITLE()[g]} <span class="rq-n">${l.length}</span></h3>
    <div class="rq-cards">${l.map(reqCard).join('')}</div></section>`).join('')
    || emptyState({ compact: true, icon: 'request', title: t('Inga önskemål ännu'), text: canReq ? t('Sök efter en film eller serie ovan och tryck på Önska. Här ser du sedan hur det går.') : '' });
  const mineTitle = `<h2 id="rqmine">${R.all ? t('Alla önskemål') : t('Mina önskemål')}</h2>`;
  // Senaste nedladdningsstatusen per önskan, så att den står kvar när listan ritas om efter en ny önskan
  const lastDl = {};
  const bindMine = () => {
    $$('[data-rqok]').forEach(b => b.onclick = async () => { b.disabled = true; try { await api(`${b.dataset.rqok}/approve`, { method: 'POST' }); toast(t('Skickad')); } catch (e) { toastErr(e); } route(); });
    $$('[data-rqno]').forEach(b => b.onclick = act(async () => { const note = await promptDialog(t('Anledning (valfritt)'), { title: t('Neka önskemålet'), type: 'textarea', maxlength: 300, okLabel: t('Neka') }); if (note === null) return; await api(`${b.dataset.rqno}/decline`, { method: 'POST', body: { note } }); route(); }));
    $$('[data-rqdel]').forEach(b => b.onclick = act(async () => { await api(b.dataset.rqdel, { method: 'DELETE' }); route(); }));
    for (const [id, d] of Object.entries(lastDl)) { const el = $(`[data-dl="${+id}"]`); if (el) el.innerHTML = dlHtml(d); }
    fillProgress(main); // nedladdningsstatus för skickade musikönskningar (Lidarrs kö)
  };
  /** Mina önskemål igen efter en ny önskan (sökningen står kvar) */
  const refreshMine = async () => {
    let R2;
    try { R2 = await api('/requests', { bg: true }); } catch { return; }
    const all = [...R2.items.map(r => ({ ...r, base: '/requests' })), ...items.filter(r => r.base !== '/requests')].sort((a, b) => b.created - a.created);
    const box = $('.rq-mine'); if (!box) return;
    box.innerHTML = mineTitle + mineInner(all);
    bindMine();
  };
  const intro = music ? t('Önska filmer, serier och musik som saknas{v}', { v: t('. De laddas ner automatiskt när de godkänts') })
    : t('Önska filmer och serier som saknas{v}', { v: R.radarr || R.sonarr ? t('. De laddas ner automatiskt när de godkänts') : '' });
  main.innerHTML = `<div class="rq"><header class="rq-head"><div><h1>${music ? t('Önska film, serie eller musik') : t('Önska film eller serie')}</h1><p class="muted">${intro}</p></div>
    ${BR?.canRequest ? `<button class="ghost" id="rqbook" aria-haspopup="dialog">${t('Önska en bok')}</button>` : ''}</header>
    ${canReq && (R.autoApprove || MR?.autoApprove) ? `<p class="rq-auto"><span aria-hidden="true">✓</span> ${t('Godkänns direkt: dina önskemål behöver inte vänta på en administratör.')}</p>` : ''}
    ${canReq ? `<form id="rqf" class="rq-search" role="search"><fieldset class="rq-seg"><legend class="sr-only">${t('Vad vill du önska?')}</legend>
        ${KINDS.map(([k, l]) => `<label><input type="radio" name="rqk" value="${k}"${k === kind ? ' checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
      <div class="rq-field">${ICON_SEARCH}<input id="rqq" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" aria-label="${t('Sök')}">
        <button type="button" class="rq-clr" id="rqclr" aria-label="${t('Rensa sökningen')}" hidden>✕</button></div></form>
      <section id="rqres" class="rq-res" aria-live="polite" aria-busy="false"></section>` : BR?.canRequest ? ''
    : emptyState({ icon: 'request', title: t('Önskemål är avstängda'), text: t('Den som sköter servern kan slå på dem under Administration → Inställningar.') })}
    <section class="rq-mine" aria-labelledby="rqmine">${mineTitle}${mineInner(items)}</section></div>`;
  bindMine();
  if ($('#rqbook')) $('#rqbook').onclick = async () => { if (await openBookRequest()) route(); };
  // Nedladdningsstatus från Radarr/Sonarr för skickade önskningar (och serier som fortfarande får avsnitt)
  const live = R.items.filter(r => r.status === 'sent' || (r.status === 'available' && r.kind === 'show')).map(r => r.id);
  if (live.length && (R.radarr || R.sonarr)) keepFresh(async () => {
    const got = await fetchProgress('ids=' + live.join(','));
    for (const [id, d] of Object.entries(got)) { lastDl[id] = d; const td = $(`[data-dl="${+id}"]`); if (td) td.innerHTML = dlHtml(d); }
    if (!$('[data-dl]')) return false;
    return Object.values(got).some(d => d.state !== 'available' && d.state !== 'gone');
  });
  if (!$('#rqf')) return;

  // ---------- sökningen ----------
  const box = $('#rqres'), q = $('#rqq'), clr = $('#rqclr');
  let seq = 0, timer = null, hits = [], dls = {};
  const placeholder = () => { q.placeholder = { movie: t('Sök efter en film'), show: t('Sök efter en serie'), album: t('Sök efter ett album'), artist: t('Sök efter en artist') }[kind]; };
  const kindName = (k) => k === 'show' ? t('Serie') : t('Film');
  const sub = (x) => [x.year, kindName(x.kind)].filter(Boolean).join(' · ');
  const skeleton = () => `<div class="grid rq-grid" role="status" aria-label="${t('Söker…')}">${Array.from({ length: 12 }, () => '<div class="sk-card" aria-hidden="true"><div class="sk sk-art"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>').join('')}</div>`;
  const badgeHtml = (x, i) => {
    const b = hitBadge(x, x.requestId ? dls[x.requestId] : null);
    return b.add ? `<button type="button" class="rqb add" data-rqadd="${i}" aria-label="${t('Önska {title}', { title: esc(x.title) })}"><span aria-hidden="true">${b.icon}</span>${esc(b.text)}</button>`
      : `<span class="rqb ${b.tone}" aria-hidden="true"><span>${b.icon}</span>${esc(b.text)}</span>`;
  };
  const hitCard = (x, i) => {
    const b = hitBadge(x, x.requestId ? dls[x.requestId] : null);
    const art = `<div class="art">${x.poster ? `<img src="${esc(tmdbImg(x.poster))}" alt="" loading="lazy" decoding="async" width="154" height="231">` : ''}${x.poster ? '' : `<div class="ph" aria-hidden="true" style="--h1:#3a3b40;--h2:#202124">${esc(x.title)}</div>`}</div>`;
    const label = esc([x.title, x.year, kindName(x.kind), b.text].filter(Boolean).join(', '));
    const open = x.inLibrary ? `<a class="clink rqc-open" href="#/item/${+x.inLibrary}" aria-label="${label}">${art}</a>`
      : `<button type="button" class="clink rqc-open" data-rqopen="${i}" aria-haspopup="dialog" aria-label="${label}">${art}</button>`;
    return `<div class="card rqc" data-i="${i}"><div class="rqc-art">${open}<div class="rqc-b">${badgeHtml(x, i)}</div></div>
      <div class="t" aria-hidden="true">${esc(x.title)}</div><div class="s" aria-hidden="true">${esc(sub(x))}</div></div>`;
  };
  const paint = (title) => {
    box.innerHTML = `<div class="rq-sec"><h2>${title}</h2></div><div class="grid rq-grid">${hits.map(hitCard).join('')}</div>`;
    bindHits();
  };
  const refreshCard = (i) => {
    const c = box.querySelector(`.rqc[data-i="${i}"]`);
    if (!c) return;
    const n = document.createElement('div'); n.innerHTML = hitCard(hits[i], i);
    c.replaceWith(n.firstElementChild);
    bindHits();
  };
  const progress = async (mine) => {
    const ids = hits.map(x => x.requestId).filter(Boolean);
    if (!ids.length) return;
    const got = await fetchProgress('ids=' + ids.join(','));
    if (mine !== seq) return;
    dls = { ...dls, ...got };
    hits.forEach((x, i) => { if (x.requestId && got[x.requestId]) refreshCard(i); });
  };
  async function request(i, btn, quiet = false) {
    const x = hits[i];
    if (btn) { btn.disabled = true; btn.classList.add('busy'); btn.lastChild.textContent = t('Skickar…'); }
    try {
      const r = await api('/requests', { method: 'POST', body: { kind: x.kind, tmdbId: x.id, title: x.title, year: x.year, poster: x.poster, overview: x.overview } });
      hits[i] = { ...x, request: r.status, requestId: r.id || x.requestId };
      refreshCard(i);
      box.querySelector(`.rqc[data-i="${i}"] .rqb`)?.classList.add('rq-pop');
      navigator.vibrate?.(15);
      refreshMine();
      if (!quiet) toast(r.status === 'pending' ? t('{title} är önskad', { title: x.title }) : t('{title} skickas för nedladdning', { title: x.title }));
      return r;
    } catch (er) {
      toastErr(er);
      if (btn?.isConnected) { btn.disabled = false; btn.classList.remove('busy'); btn.lastChild.textContent = t('Önska'); }
      return null;
    }
  }
  function bindHits() {
    $$('[data-rqadd]', box).forEach(b => b.onclick = () => request(+b.dataset.rqadd, b));
    $$('[data-rqopen]', box).forEach(b => b.onclick = () => openHit(+b.dataset.rqopen));
  }
  // Detaljdialogen: bakgrundsbild, affisch, beskrivning och en stor Önska-knapp (eller hur det går)
  function openHit(i) {
    const x = hits[i];
    const d0 = x.requestId ? dls[x.requestId] : null;
    const bd = x.backdrop || x.poster;
    const statusHtml = (h, d) => {
      if (!h.request) return '';
      return `<div class="rqd-status"><span class="${REQ_STATUS[h.request]?.[1] || 'ok-badge'}">${REQ_STATUS[h.request]?.[0] || esc(h.request)}</span>${d ? dlHtml(d) : ''}
        <p class="small muted">${t('Du ser hur det går under Mina önskemål.')}</p></div>`;
    };
    const body = `<div class="rqd-hero">${bd ? `<div class="rqd-bd${x.backdrop ? '' : ' blur'}" style="background-image:url('${esc(tmdbImg(bd))}')"></div>` : ''}</div>
      <div class="rqd-head"><div class="rqd-poster">${x.poster ? `<img src="${esc(tmdbImg(x.poster.replace('/t/p/w154/', '/t/p/w342/')))}" alt="">` : `<div class="ph">${esc(x.title)}</div>`}</div>
        <div><div class="rqd-title" aria-hidden="true">${esc(x.title)}</div><div class="muted">${esc(sub(x))}</div></div></div>
      <div class="rqd-body"><div id="rqdst" aria-live="polite">${statusHtml(x, d0)}</div>
        ${x.streaming?.length ? `<p class="rqd-svc">${t('Finns redan på {v}', { v: esc(x.streaming.join(', ')) })} – ${t('den behöver inte laddas ner')}</p>` : ''}
        ${x.overview ? `<p class="rqd-ov">${esc(x.overview)}</p>` : ''}
        ${!x.request ? `<p class="small muted" id="rqdhint">${R.autoApprove || x.returning ? t('Godkänns direkt och börjar laddas ner.') : t('En administratör tittar på önskan. Du får en notis när något händer.')}</p>` : ''}</div>`;
    const actions = x.request ? [{ label: t('Stäng'), kind: 'ghost' }] : [{ label: t('Stäng'), kind: 'ghost' },
      { label: x.kind === 'show' ? t('Önska serien') : t('Önska filmen'), kind: 'primary', id: 'rqdadd', onClick: async (h) => {
        const b = h.$('#rqdadd'); b.textContent = t('Skickar…');
        const r = await request(i, null, true);
        if (!r) { b.textContent = x.kind === 'show' ? t('Önska serien') : t('Önska filmen'); return false; }
        b.hidden = true; h.$('#rqdhint')?.remove();
        h.$('#rqdst').innerHTML = statusHtml(hits[i], null);
        h.$('#rqdst .rqd-status')?.classList.add('rq-pop');
        h.$('.dlg-actions .ghost')?.focus();
        return false;
      } }];
    const h = openDialog({ title: x.title, body, actions, size: 'wide', className: 'rqdlg' });
    h.$('#rqdadd')?.focus();
  }
  async function run(force = false) {
    const text = q.value.trim();
    clr.hidden = !q.value;
    clearTimeout(timer);
    const mine = ++seq;
    if (isMusic(kind)) {
      box.className = 'rq-res matchgrid';
      if (text.length < 2) { box.innerHTML = emptyState({ compact: true, icon: 'music', title: t('Sök efter musik som saknas'), text: t('Skriv namnet på ett album eller en artist.') }); return; }
      return renderMusicResults(box, kind, text);
    }
    box.className = 'rq-res';
    if (text.length < 2) return suggestions(mine);
    box.setAttribute('aria-busy', 'true');
    if (!box.querySelector('.rq-grid') || force) box.innerHTML = skeleton();
    try {
      const res = await api(`/requests/search?kind=${kind}&q=${encodeURIComponent(text)}`, { bg: true });
      if (mine !== seq || !box.isConnected) return;
      hits = res.map(x => ({ ...x, kind: x.kind || kind }));
      if (!hits.length) box.innerHTML = emptyState({ compact: true, icon: 'search', title: t('Inga träffar'), text: t('Prova en annan stavning eller originaltiteln.') });
      else paint(t('Träffar för ”{q}”', { q: esc(text) }));
      progress(mine);
    } catch (er) { if (!er.aborted && mine === seq && box.isConnected) box.innerHTML = errorState(er, { compact: true }); }
    finally { if (mine === seq) box.setAttribute('aria-busy', 'false'); }
  }
  async function suggestions(mine) {
    const key = kind + ':' + document.documentElement.lang;
    if (!POPULAR.has(key)) {
      box.innerHTML = skeleton();
      try { POPULAR.set(key, await api(`/requests/popular?kind=${kind}`, { bg: true })); } catch (e) { if (e.aborted) return; POPULAR.set(key, []); }
    }
    if (mine !== seq || !box.isConnected) return;
    hits = (POPULAR.get(key) || []).map(x => ({ ...x, kind: x.kind || kind }));
    if (!hits.length) {
      box.innerHTML = emptyState({ compact: true, icon: 'search', title: t('Sök efter det som saknas'), text: t('Skriv namnet på en film eller serie. Finns den redan i biblioteket kan du titta direkt.') });
      return;
    }
    paint(kind === 'show' ? t('Populära serier just nu') : t('Populära filmer just nu'));
    progress(mine);
  }
  $$('input[name=rqk]').forEach(r => r.onchange = () => { kind = r.value; store.set('reqkind', kind); placeholder(); run(true); });
  q.oninput = () => {
    clr.hidden = !q.value;
    clearTimeout(timer);
    timer = setTimeout(() => run(), q.value.trim().length < 2 ? 0 : SEARCH_DELAY);
  };
  clr.onclick = () => { q.value = ''; run(); q.focus(); };
  $('#rqf').onsubmit = (e) => { e.preventDefault(); run(true); };
  placeholder();
  // Telefonen: inget tangentbord direkt när sidan öppnas
  if (matchMedia('(pointer:fine)').matches) q.focus({ preventScroll: true });
  run();
};
