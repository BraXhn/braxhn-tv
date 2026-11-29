// @lazy – importeras av modulerna som visar fälten längst ner (audio.js, player/overlay.js, player/remote.js,
// player/cast.js) och av feedback.js, aldrig vid start.
// Fälten längst ner staplas på varandra efter sin uppmätta höjd, nerifrån och upp: flikraden (telefon), musikfältet,
// filmens lilla fönster, Chromecast-fältet och fjärrkontrollen för "Spela på…". Ovanför dem ligger Feedback-knappen och
// överst meddelandet (#toast). Fasta avstånd i CSS räckte inte: musikfältet är två rader på en telefon, flikraden är
// högre än 58 px och fälten kan synas samtidigt, så de hamnade bakom varandra.
// Fältens höjd tillsammans står i --bars på <html> (main får lika mycket luft längst ner, låttexterna läggs ovanför).
import { $ } from '../core.js';

/** Nerifrån och upp. Flikraden ligger alltid längst ner (style.css), de andra flyttas med inline bottom */
const ORDER = ['#tabbar', '#mbar', '#player', '#castbar', '#rbar'];
const GAP = 14; // Feedback-knappen och meddelandet: luft ovanför fälten
const shown = (el) => !!el && !el.hidden && el.offsetHeight > 0 && getComputedStyle(el).display !== 'none';

let ro = null;
const seen = new WeakSet();
/** Lägger fälten på varandra och knappen och meddelandet ovanför. Ändrar bara bottom, aldrig höjden (ingen slinga) */
export function stackBars() {
  let y = 0;
  for (const sel of ORDER) {
    const el = $(sel); if (!el) continue;
    if (ro && !seen.has(el)) { ro.observe(el); seen.add(el); }
    // Spelaren i helskärm är inget fält: bara det lilla fönstret staplas
    const on = shown(el) && (sel !== '#player' || el.classList.contains('mini'));
    if (sel === '#tabbar') { if (on) y = el.offsetHeight; continue; }
    el.style.bottom = on ? `${y}px` : '';
    if (on) y += el.offsetHeight;
  }
  const root = document.documentElement;
  root.style.setProperty('--bars', `${y}px`);
  root.classList.toggle('hasbars', y > 0);
  // Feedback-knappen ovanför fälten (inga fält: CSS-läget, 18 px från kanten)
  const box = $('#fbbox');
  if (box) box.style.bottom = y ? `${y + GAP}px` : '';
  // Meddelandet ovanför fälten och, på en smal skärm där det når ut till knappen, ovanför Feedback-knappen
  const toast = $('#toast'); if (!toast) return;
  let top = y ? y + GAP : 0;
  if (shown(box)) {
    const b = box.getBoundingClientRect(), half = Math.min(560, innerWidth * 0.92) / 2;
    if (b.left < innerWidth / 2 + half) top = Math.max(top, Math.round(innerHeight - b.top + 8));
  }
  toast.style.bottom = top ? `${top}px` : '';
}

// Direkt (före nästa bild), inte i requestAnimationFrame: annars syns fälten på varandra en bildruta
const schedule = () => stackBars();
// Fälten kommer och går med body-klasserna (hasbar, hasmini, hasrbar, hascast) och läggs till i body (#rbar, #castbar);
// flikraden döljs när tangentbordet är uppe (kbd-open på <html>). Höjden ändras när ett fält får fler rader.
if (typeof ResizeObserver === 'function') ro = new ResizeObserver(schedule);
const mo = new MutationObserver(schedule);
mo.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true });
mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
addEventListener('resize', schedule);
stackBars();
