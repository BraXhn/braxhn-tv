// Önska en bok (Readarr): dialogen på ljudboks- och e-bokssidorna och på önskningssidan. Man söker (Readarr slår upp
// böcker och författare), väljer e-bok eller ljudbok (bara de format som har en Readarr-instans) och ser om boken redan
// finns i BraXhn TV. Servern: server/readarr.js, server/routes/readarr.js. progressText: nedladdningsstatusen i listan.
// @lazy – laddas vid behov (önskningssidan importerar den, bok- och e-bokssidorna med need() vid klick)
import { $$, api, esc, me, t, toastErr } from './core.js';
import { openDialog } from './ui/dialog.js';
import { emptyState, errorState, loadingState } from './ui/states.js';

export const FORMAT_LABEL = () => ({ ebook: t('E-bok'), audiobook: t('Ljudbok') });
export const BOOK_STATUS = () => ({ pending: [t('Väntar på godkännande'), 'warn-badge'], approved: [t('Godkänd'), 'ok-badge'], sent: [t('Laddas ner'), 'ok-badge'],
  available: [t('Finns i biblioteket'), 'ok-badge'], declined: [t('Nekad'), 'warn-badge'], failed: [t('Misslyckades'), 'warn-badge'] });
const badge = (s) => { const b = BOOK_STATUS()[s]; return `<span class="${b?.[1] || ''}">${b ? b[0] : esc(s)}</span>`; };

/** Nedladdningsstatusen för en skickad önskan (progress från servern, tillstånden i server/arrqueue.js) som text */
export function progressText(p) {
  if (!p) return '';
  const pc = Math.round(p.percent || 0);
  const min = p.eta ? Math.max(1, Math.round(p.eta / 60)) : null;
  const left = min == null ? '' : min < 90 ? t(' · klar om {n} min', { n: min }) : t(' · klar om {n} h', { n: Math.round(min / 60) });
  switch (p.state) {
    case 'searching': return t('Söker efter boken');
    case 'notFound': return t('Ingen nedladdning hittad än – Readarr letar vidare');
    case 'queued': return t('Väntar i nedladdningskön');
    case 'downloading': return t('Laddas ner: {n} %', { n: pc }) + left + (p.warning ? ' · ' + p.warning : '');
    case 'paused': return t('Pausad vid {n} %', { n: pc });
    case 'importing': return t('Läggs in i biblioteket');
    case 'error': return p.reason === 'client' ? t('Nedladdningsprogrammet svarar inte') : t('Fel: {v}', { v: p.error || t('nedladdningen misslyckades') });
  }
  return '';
}

const libLink = (f, id) => f === 'ebook' ? `#/ebook/${+id}` : `#/book/${+id}`;

/**
 * Dialogen "Önska en bok". format = förvalt format ('ebook' | 'audiobook'), q = förifylld sökning.
 * Returnerar ett löfte som uppfylls när dialogen stängs (true om något önskades).
 */
export function openBookRequest({ format = null, q = '' } = {}) {
  const formats = (me?.bookRequests || []).filter(f => f === 'ebook' || f === 'audiobook');
  if (!formats.length) { toastErr(new Error(t('Böcker går inte att önska här – Readarr är inte inställt'))); return Promise.resolve(false); }
  let fmt = formats.includes(format) ? format : formats[0], res = [], asked = false;
  const L = FORMAT_LABEL();
  const body = `<form id="brf" class="row" style="align-items:flex-end;margin:0">
      ${formats.length > 1 ? `<div><label for="brfmt">${t('Format')}</label><select id="brfmt">${formats.map(f => `<option value="${f}" ${f === fmt ? 'selected' : ''}>${L[f]}</option>`).join('')}</select></div>` : `<p class="muted" style="margin:0 0 8px">${t('Önskas som {v}', { v: L[fmt].toLowerCase() })}</p>`}
      <div style="flex:1;min-width:180px"><label for="brq">${t('Titel eller författare')}</label><input id="brq" autocomplete="off" enterkeyhint="search" value="${esc(q)}"></div>
      <button class="primary">${t('Sök')}</button></form>
    <div id="brres" class="matchgrid" aria-live="polite" style="max-height:min(60vh,520px)"></div>`;
  const h = openDialog({ title: t('Önska en bok'), body, size: 'wide', className: 'bookreq' });
  const $ = (s) => h.$(s);
  const action = (x, i) => {
    if (x.inLibrary[fmt]) return `<a class="btn small" href="${libLink(fmt, x.inLibrary[fmt])}">${fmt === 'ebook' ? t('Finns – läs') : t('Finns – lyssna')}</a>`;
    if (x.request[fmt]) return badge(x.request[fmt]);
    return `<button type="button" class="primary small" data-bradd="${i}">${t('Önska')}</button>`;
  };
  const draw = () => {
    $('#brres').innerHTML = res.map((x, i) => {
      const o = fmt === 'ebook' ? 'audiobook' : 'ebook';
      const also = x.inLibrary[o] ? `<div class="small" style="color:var(--ok)">${o === 'ebook' ? t('Finns redan som e-bok') : t('Finns redan som ljudbok')}</div>` : '';
      return `<div class="mcard">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : '<div class="ph"></div>'}
        <div style="flex:1;min-width:0"><b>${esc(x.title)}</b> ${x.year ? `<span class="muted">(${x.year})</span>` : ''}
          ${x.author ? `<div class="small">${esc(x.author)}</div>` : ''}${also}
          ${x.overview ? `<div class="small muted bookreq-ov">${esc(x.overview)}</div>` : ''}</div>
        <div>${action(x, i)}</div></div>`;
    }).join('') || emptyState({ compact: true, title: t('Inga träffar'), text: t('Prova författarens namn eller bokens originaltitel.') });
    $$('[data-bradd]').forEach(b => b.onclick = async () => {
      const x = res[+b.dataset.bradd]; b.disabled = true;
      try {
        const r = await api('/book-requests', { method: 'POST', body: { format: fmt, bookId: x.id, title: x.title, author: x.author } });
        x.request[fmt] = r.status; asked = true;
        b.outerHTML = badge(r.status);
      } catch (e) { toastErr(e); b.disabled = false; }
    });
  };
  const search = async () => {
    const term = $('#brq').value.trim(); if (!term) return;
    $('#brres').innerHTML = loadingState({ kind: 'inline', label: t('Söker…') });
    try { res = await api(`/book-requests/search?format=${fmt}&q=${encodeURIComponent(term)}`, { bg: true }); if (h.el.isConnected) draw(); }
    catch (e) { if (!e.aborted && h.el.isConnected) $('#brres').innerHTML = errorState(e, { compact: true }); }
  };
  $('#brf').onsubmit = (e) => { e.preventDefault(); search(); };
  if ($('#brfmt')) $('#brfmt').onchange = () => { fmt = $('#brfmt').value; if (res.length) draw(); };
  $('#brq').focus();
  if (q) search();
  return h.closed.then(() => asked);
}
