// Nedladdningsstatus för önskningar (Radarr/Sonarr via /api/requests/progress): "Laddas ner – 64 %, klar om 12 min",
// "3 av 10 avsnitt klara, 2 laddas ner". Används av önskningarna, seriens titelsida och dialogen i Strömmande.
// @lazy – laddas vid behov (önskningarnas vy importerar den, titelsidan med need('reqstatus.js'))
import { api, esc, fmtDur, onLeave, t, tn } from './core.js';

const eta = (s) => s == null ? '' : s < 60 ? t('under en minut') : fmtDur(s);

/** Huvudraden för en status (ren text, inte HTML) */
export function dlText(d) {
  const svc = d.service || 'Radarr';
  switch (d.state) {
    case 'searching': return t('Söker…');
    case 'queued': return t('Väntar på nedladdning');
    case 'downloading': return d.eta != null ? t('Laddas ner – {p} %, klar om {eta}', { p: d.percent ?? 0, eta: eta(d.eta) }) : t('Laddas ner – {p} %', { p: d.percent ?? 0 });
    case 'paused': return t('Nedladdningen är pausad – {p} %', { p: d.percent ?? 0 });
    case 'importing': return t('Läggs in i biblioteket…');
    case 'notFound': return t('Hittades inte än – {svc} letar vidare', { svc });
    case 'unreleased': return d.total === 0 && svc === 'Sonarr' ? t('Inga avsnitt har sänts än') : t('Inte utgiven än – laddas ner när den släpps');
    case 'error': return d.reason === 'client' ? t('Fel: nedladdningsprogrammet svarar inte') : d.error ? t('Fel: {v}', { v: d.error }) : t('Fel vid nedladdningen');
    case 'gone': return t('Finns inte längre i {svc}', { svc });
    case 'offline': return t('Kan inte nå {svc} just nu', { svc });
    case 'available': return t('Finns nu');
  }
  return '';
}
/** Serier: "3 av 10 avsnitt klara, 2 laddas ner, 1 väntar" ('' för filmer) */
export function episodeText(d) {
  if (d.service !== 'Sonarr' || !(d.total > 0)) return '';
  return [tn(d.total, '{have} av 1 avsnitt klart', '{have} av {n} avsnitt klara', { have: d.have }),
    d.downloading ? t('{n} laddas ner', { n: d.downloading }) : '', d.queued ? t('{n} väntar', { n: d.queued }) : ''].filter(Boolean).join(', ');
}
const tone = (s) => s === 'error' || s === 'offline' || s === 'gone' ? 'warn-badge hb-err' : s === 'notFound' || s === 'unreleased' || s === 'paused' ? 'warn-badge' : 'ok-badge';
/** Status som HTML: rad, förloppsstapel och (serier) avsnitt och ofärdiga säsonger. link = visa "Titta"-länken */
export function dlHtml(d, { link = true } = {}) {
  if (!d) return '';
  const main = dlText(d), eps = episodeText(d);
  const bar = d.state === 'downloading' || d.state === 'paused'
    ? `<div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${+d.percent || 0}" aria-label="${esc(main)}"><i style="width:${Math.max(0, Math.min(100, +d.percent || 0))}%"></i></div>` : '';
  const open = (d.seasons || []).filter(s => s.have < s.total).slice(0, 6);
  const seasons = open.length && (d.seasons || []).length > 1 ? `<div class="muted small">${open.map(s => esc(t('Säsong {s}: {have} av {total}', { s: s.season, have: s.have, total: s.total })) + (s.downloading ? ` (${esc(t('{n} laddas ner', { n: s.downloading }))})` : '')).join(' · ')}</div>` : '';
  const watch = link && d.libraryId ? `<a class="btn small" href="#/item/${+d.libraryId}">${d.state === 'available' ? t('Finns nu – titta') : t('Titta på det som finns')}</a>` : '';
  const warn = d.state === 'downloading' && d.warning ? `<div class="muted small">${esc(d.warning)}</div>` : '';
  return `<div class="dlstat"><span class="${tone(d.state)}">${esc(main)}</span>${bar}${eps ? `<div class="small">${esc(eps)}</div>` : ''}${seasons}${warn}${watch}</div>`;
}

/** Hämta status (q: 'ids=1,2' eller 'kind=show&tmdbId=1399') → { id: status } */
export const fetchProgress = (q) => api(`/requests/progress?${q}`, { bg: true }).then(r => r.items || {}).catch(() => ({}));

/**
 * Uppdatera regelbundet medan vyn är öppen och fliken syns (var 20:e s; servern cachar 15 s). fn() körs direkt.
 * Slutar när man lämnar vyn (onLeave) eller när fn() returnerar false.
 */
export function keepFresh(fn, ms = 20000) {
  let timer = null, stopped = false;
  const tick = async () => {
    timer = null;
    if (stopped) return;
    if (document.hidden) { timer = setTimeout(tick, ms); return; }
    let more = true;
    try { more = (await fn()) !== false; } catch {}
    if (!stopped && more) timer = setTimeout(tick, ms);
  };
  const stop = () => { stopped = true; clearTimeout(timer); };
  onLeave(stop);
  tick();
  return stop;
}
