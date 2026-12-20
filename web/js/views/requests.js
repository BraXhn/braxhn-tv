// Vy: önskningar (filmer och serier som användarna vill ha, album/artister via Lidarr – views/musicrequest.js, och böcker via Readarr – js/bookrequest.js)
// @lazy – laddas vid behov (LAZY i js/router.js), förladdas inte från index.html (server/http/static.js)
import { $, $$, act, api, esc, tmdbImg, fmtDate, main, me, store, toast, views, toastErr, t } from '../core.js';
import { route } from '../router.js';
import { promptDialog } from '../ui/dialog.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';
import { dlHtml, fetchProgress, keepFresh } from '../reqstatus.js';
import { MUSIC_KIND, fillProgress, kindOptions, renderMusicResults, statusBadge } from './musicrequest.js';
import { BOOK_STATUS, FORMAT_LABEL, openBookRequest, progressText } from '../bookrequest.js';

export const REQ_STATUS = { pending: [t('Väntar på godkännande'), 'warn-badge'], approved: [t('Godkänd'), 'ok-badge'], sent: [t('Skickad för nedladdning'), 'ok-badge'],
  available: [t('Finns att titta på'), 'ok-badge'], declined: [t('Nekad'), 'warn-badge'], failed: [t('Misslyckades'), 'warn-badge'] };
views.requests = async () => {
  // Musikönskningar (Lidarr, /api/music-requests) och bokönskningar (Readarr, /api/book-requests) har egna tabeller men visas i samma lista
  const opt = (p) => api(p).catch(e => { if (e.aborted) throw e; return null; });
  const [R, MR, BR] = await Promise.all([api('/requests'), opt('/music-requests'), opt('/book-requests')]);
  const music = !!MR?.canRequest, canReq = R.canRequest || music;
  const items = [...R.items.map(r => ({ ...r, base: '/requests' })), ...(MR?.items || []).map(r => ({ ...r, base: '/music-requests' })),
    ...(BR?.items || []).map(r => ({ ...r, base: '/book-requests' }))].sort((a, b) => b.created - a.created);
  const kinds = [...(R.canRequest ? ['movie', 'show'] : []), ...(music ? ['album', 'artist'] : [])];
  const kind = kinds.includes(store.get('reqkind', 'movie')) ? store.get('reqkind', 'movie') : kinds[0];
  const isMusic = (k) => k === 'album' || k === 'artist';
  const isBook = (r) => r.base === '/book-requests', isFilm = (r) => r.base === '/requests';
  const kindLabel = (r) => isBook(r) ? `${FORMAT_LABEL()[r.format] || ''}${r.author ? ' · ' + esc(r.author) : ''}` : r.kind === 'movie' ? t('Film') : r.kind === 'show' ? t('Serie') : MUSIC_KIND[r.kind] || esc(r.kind);
  const status = (r) => {
    if (isBook(r)) { const s = BOOK_STATUS()[r.status]; return `<span class="${s?.[1] || ''}">${s?.[0] || esc(r.status)}</span>${r.progress ? `<div class="small muted">${esc(progressText(r.progress))}</div>` : ''}`; }
    if (!isFilm(r)) return r.status === 'sent' ? `<span class="ok-badge" data-mrprog="${r.id}">${t('Laddas ner')}</span>` : statusBadge(r.status);
    return `<span class="${REQ_STATUS[r.status]?.[1] || ''}">${REQ_STATUS[r.status]?.[0] || esc(r.status)}</span>`;
  };
  main.innerHTML = `<div class="toolbar"><h1>${t('Önskningar')}</h1><span class="muted">${music ? t('Önska filmer, serier och musik som saknas{v}', { v: t(' – de laddas ner automatiskt när de godkänts') }) : t('Önska filmer och serier som saknas{v}', { v: R.radarr || R.sonarr ? t(' – de laddas ner automatiskt när de godkänts') : '' })}</span>
    ${BR?.canRequest ? `<button class="ghost" id="rqbook" style="margin-left:auto" aria-haspopup="dialog">${t('Önska en bok')}</button>` : ''}</div>
    ${canReq ? `<form id="rqf" class="row panel" style="align-items:flex-end"><div><label for="rqk">${t('Typ')}</label><select id="rqk">${R.canRequest ? `<option value="movie">${t('Film')}</option><option value="show">${t('Serie')}</option>` : ''}${music ? kindOptions() : ''}</select></div>
      <div style="flex:1;min-width:200px"><label for="rqq">${t('Sök')}</label><input id="rqq" placeholder="${t('Titel…')}" autocomplete="off"></div><button class="primary">${t('Sök')}</button></form>
      <div id="rqres" class="matchgrid" style="max-height:none"></div>` : BR?.canRequest ? '' : t('<p class="muted">Önskemål är avstängda.</p>')}
    <div class="panel"><h2>${R.all ? t('Alla önskemål') : t('Mina önskemål')}</h2><table class="reqtable">${items.map(r => `<tr><td style="width:48px">${r.poster || r.cover ? `<img src="${esc(r.cover || tmdbImg(r.poster))}" alt="" style="width:40px;border-radius:4px">` : ''}</td>
      <td><b>${esc(r.title)}</b> ${r.year ? `<span class="muted">(${r.year})</span>` : ''}${r.kind === 'album' && r.artist ? ` <span class="muted">– ${esc(r.artist)}</span>` : ''}<div class="muted small">${kindLabel(r)} · ${esc(r.user || '')} · ${fmtDate(r.created)}${r.note ? ' · ' + esc(r.note) : ''}</div></td>
      <td${isFilm(r) ? ` data-dl="${r.id}"` : ''}>${status(r)}</td>
      <td class="r">${me.adminHere && ['pending', 'failed', 'approved'].includes(r.status) ? `<button class="primary small" data-rqok="${r.base}/${r.id}">${r.status === 'failed' ? t('Försök igen') : r.status === 'approved' ? t('Skicka') : t('Godkänn')}</button>` : ''}
        ${me.adminHere && r.status === 'pending' ? `<button class="ghost small" data-rqno="${r.base}/${r.id}">${t('Neka')}</button>` : ''}
        ${me.adminHere || (r.userId === me.id && r.status === 'pending') ? `<button class="ghost small" data-rqdel="${r.base}/${r.id}">${t('Ta bort')}</button>` : ''}</td></tr>`).join('') || t('<tr><td class="muted">Inga önskemål ännu.</td></tr>')}</table></div>`;
  $$('[data-rqok]').forEach(b => b.onclick = async () => { try { await api(`${b.dataset.rqok}/approve`, { method: 'POST' }); toast(t('Skickad')); } catch (e) { toastErr(e); } route(); });
  $$('[data-rqno]').forEach(b => b.onclick = act(async () => { const note = await promptDialog(t('Anledning (valfritt)'), { title: t('Neka önskemålet'), type: 'textarea', maxlength: 300, okLabel: t('Neka') }); if (note === null) return; await api(`${b.dataset.rqno}/decline`, { method: 'POST', body: { note } }); route(); }));
  $$('[data-rqdel]').forEach(b => b.onclick = act(async () => { await api(b.dataset.rqdel, { method: 'DELETE' }); route(); }));
  if ($('#rqbook')) $('#rqbook').onclick = async () => { if (await openBookRequest()) route(); };
  fillProgress(main); // nedladdningsstatus för skickade musikönskningar (Lidarrs kö)
  // Nedladdningsstatus från Radarr/Sonarr för skickade önskningar (och serier som fortfarande får avsnitt)
  const live = R.items.filter(r => r.status === 'sent' || (r.status === 'available' && r.kind === 'show')).map(r => r.id);
  if (live.length && (R.radarr || R.sonarr)) keepFresh(async () => {
    const got = await fetchProgress('ids=' + live.join(','));
    for (const [id, d] of Object.entries(got)) { const td = $(`[data-dl="${+id}"]`); if (td) td.innerHTML = dlHtml(d); }
    if (!$('[data-dl]')) return false;
    return Object.values(got).some(d => d.state !== 'available' && d.state !== 'gone');
  });
  if (!$('#rqf')) return;
  $('#rqk').value = kind;
  $('#rqk').onchange = () => store.set('reqkind', $('#rqk').value);
  $('#rqq').focus();
  $('#rqf').onsubmit = async (e) => {
    e.preventDefault();
    const k = $('#rqk').value, q = $('#rqq').value.trim(); if (!q) return;
    if (isMusic(k)) return renderMusicResults($('#rqres'), k, q);
    $('#rqres').innerHTML = loadingState({ kind: 'inline', label: t('Söker…') });
    try {
      const res = await api(`/requests/search?kind=${k}&q=${encodeURIComponent(q)}`);
      $('#rqres').innerHTML = res.map((x, i) => `<div class="mcard">${x.poster ? `<img src="${esc(tmdbImg(x.poster))}" alt="" loading="lazy">` : '<div class="ph"></div>'}
        <div style="flex:1"><b>${esc(x.title)}</b> ${x.year ? `<span class="muted">(${x.year})</span>` : ''}${x.streaming?.length ? `<div class="small" style="color:var(--ok)">${t('Finns redan på {v}', { v: esc(x.streaming.join(', ')) })}</div>` : ''}<div class="small muted">${esc(x.overview)}</div></div>
        <div>${x.inLibrary ? `${t('<a class="btn small" href="#/item/{inLibrary}">Finns – titta</a>', { inLibrary: x.inLibrary })}` : x.request ? `<span${x.requestId ? ` data-dls="${+x.requestId}"` : ''}><span class="${REQ_STATUS[x.request]?.[1]}">${REQ_STATUS[x.request]?.[0]}</span></span>` : `<button class="primary small" data-rqadd="${i}">${t('Önska')}</button>`}</div></div>`).join('') || emptyState({ compact: true, title: t('Inga träffar'), text: t('Prova en annan stavning eller originaltiteln.') });
      const ids = res.map(x => x.requestId).filter(Boolean);
      if (ids.length) fetchProgress('ids=' + ids.join(',')).then(got => { for (const [id, d] of Object.entries(got)) { const el = $(`[data-dls="${+id}"]`); if (el) el.innerHTML = dlHtml(d, { link: false }); } });
      $$('[data-rqadd]').forEach(b => b.onclick = async () => {
        const x = res[+b.dataset.rqadd]; b.disabled = true;
        try { const r = await api('/requests', { method: 'POST', body: { kind: k, tmdbId: x.id, title: x.title, year: x.year, poster: x.poster, overview: x.overview } });
          b.outerHTML = `<span class="${REQ_STATUS[r.status]?.[1]}">${REQ_STATUS[r.status]?.[0]}</span>`; }
        catch (er) { toastErr(er); b.disabled = false; }
      });
    } catch (er) { if (!er.aborted && $('#rqres')) $('#rqres').innerHTML = errorState(er, { compact: true }); }
  };
};
