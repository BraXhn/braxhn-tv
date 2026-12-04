// Önska musik via Lidarr: sökningen (album eller artist), knappen Önska och nedladdningsstatus ur Lidarrs kö.
// Används av önskningssidan (views/requests.js) och musiksidorna (views/music.js, dialogen "Önska musik").
// Servern: server/lidarr.js och server/routes/lidarr.js.
// @lazy – laddas vid behov (importeras av views/requests.js och views/music.js), förladdas inte från index.html
import { $$, api, esc, fmtDur, t, toastErr } from '../core.js';
import { openDialog } from '../ui/dialog.js';
import { emptyState, errorState, loadingState } from '../ui/states.js';

export const MUSIC_KIND = { album: 'Album', artist: t('Artist') };
const MR_STATUS = { pending: [t('Väntar på godkännande'), 'warn-badge'], approved: [t('Godkänd'), 'ok-badge'], sent: [t('Laddas ner'), 'ok-badge'],
  available: [t('Finns att lyssna på'), 'ok-badge'], declined: [t('Nekad'), 'warn-badge'], failed: [t('Misslyckades'), 'warn-badge'] };
export const statusBadge = (s) => `<span class="${MR_STATUS[s]?.[1] || ''}">${MR_STATUS[s]?.[0] || esc(s)}</span>`;

/** Nedladdningsstatus från Lidarrs kö → kort text ("Laddas ner 42 % · klar om 5 min") */
export function progressText(p) {
  if (!p) return '';
  switch (p.state) {
    case 'searching': return t('Lidarr söker');
    case 'queued': return t('Väntar i nedladdningskön');
    case 'paused': return t('Nedladdningen är pausad – {n} %', { n: p.percent ?? 0 });
    case 'importing': return t('Importeras till biblioteket');
    case 'notFound': return t('Hittades inte än – Lidarr letar vidare');
    case 'error': return p.reason === 'client' ? t('Fel: nedladdningsprogrammet svarar inte') : p.message ? t('Fel: {v}', { v: p.message }) : t('Nedladdningen misslyckades');
  }
  const pct = p.percent != null ? t('Laddas ner {n} %', { n: p.percent }) : t('Laddas ner');
  return p.eta ? `${pct} · ${t('klar om {v}', { v: fmtDur(p.eta) })}` : pct;
}
/** Fyll i status för skickade musikönskningar (element med data-mrprog="<id>") */
export async function fillProgress(root = document) {
  const els = $$('[data-mrprog]', root);
  if (!els.length) return;
  let st;
  try { st = await api('/music-requests/status', { bg: true }); } catch { return; }
  for (const el of els) {
    const p = st[el.dataset.mrprog];
    if (!p || !el.isConnected) continue;
    el.textContent = progressText(p);
    el.className = ['error', 'notFound', 'paused'].includes(p.state) ? 'warn-badge' : 'ok-badge';
  }
}

// Lidarrs typer (MusicBrainz) på svenska
const TYPE = { Group: t('Grupp'), Person: 'Person', Orchestra: t('Orkester'), Choir: t('Kör'), Single: t('Singel'), Compilation: t('Samling') };
const card = (x, i) => {
  const lib = x.inLibrary?.album ? `#/album/${+x.inLibrary.album}` : x.inLibrary?.artist ? `#/artist/${+x.inLibrary.artist}` : null;
  const type = x.type && x.type !== 'Album' ? TYPE[x.type] || x.type : null;
  const sub = (x.kind === 'album' ? [x.artist, x.year, type] : [type, x.disambiguation]).filter(Boolean).join(' · ');
  return `<div class="mcard">${x.poster ? `<img class="sq" src="${esc(x.poster)}" alt="" loading="lazy">` : '<div class="ph sq"></div>'}
    <div style="flex:1;min-width:0"><b>${esc(x.title)}</b>${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}${x.overview ? `<div class="small muted mrov">${esc(x.overview)}</div>` : ''}</div>
    <div>${lib ? `<a class="btn small" href="${lib}">${t('Finns – lyssna')}</a>` : x.request ? statusBadge(x.request) : `<button class="primary small" data-mradd="${i}" aria-label="${t('Önska {title}', { title: esc(x.title) })}">${t('Önska')}</button>`}</div></div>`;
};
/** Sök album eller artister hos Lidarr och visa träffarna i box (med Önska-knappar) */
export async function renderMusicResults(box, kind, q) {
  box.innerHTML = loadingState({ kind: 'inline', label: t('Söker…') });
  try {
    const res = await api(`/music-requests/search?kind=${kind === 'artist' ? 'artist' : 'album'}&q=${encodeURIComponent(q)}`);
    if (!box.isConnected) return;
    box.innerHTML = res.map(card).join('') || emptyState({ compact: true, title: t('Inga träffar'), text: t('Prova en annan stavning, eller sök på artisten.') });
    $$('[data-mradd]', box).forEach(b => b.onclick = async () => {
      const x = res[+b.dataset.mradd]; b.disabled = true;
      try { const r = await api('/music-requests', { method: 'POST', body: { kind: x.kind, mbid: x.mbid } }); b.outerHTML = statusBadge(r.status); }
      catch (er) { toastErr(er); b.disabled = false; }
    });
  } catch (er) { if (!er.aborted && box.isConnected) box.innerHTML = errorState(er, { compact: true }); }
}
/** Formulärets typval för musik (album/artist) */
export const kindOptions = () => Object.entries(MUSIC_KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');

/** Dialogen "Önska musik" från musiksidorna */
export function musicRequestDialog(q = '') {
  const h = openDialog({ title: t('Önska musik'), size: 'wide', body: `<p class="muted small">${t('Sök ett album eller en artist som saknas. Önskan skickas till Lidarr, som laddar ner musiken när den godkänts.')}</p>
    <form id="mrf" class="row" style="align-items:flex-end"><div><label for="mrk">${t('Typ')}</label><select id="mrk">${kindOptions()}</select></div>
    <div style="flex:1;min-width:160px"><label for="mrq">${t('Sök')}</label><input id="mrq" placeholder="${t('Album eller artist…')}" autocomplete="off" value="${esc(q)}"></div><button class="primary">${t('Sök')}</button></form>
    <div id="mrres" class="matchgrid" aria-live="polite"></div>` });
  const go = () => { const v = h.$('#mrq').value.trim(); if (v) renderMusicResults(h.$('#mrres'), h.$('#mrk').value, v); };
  h.$('#mrf').onsubmit = (e) => { e.preventDefault(); go(); };
  h.$('#mrq').focus();
  if (q) go();
  return h;
}
