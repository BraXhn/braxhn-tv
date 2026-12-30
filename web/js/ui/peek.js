// "Visa filen" vid matchningen (Administration → Omatchade titlar / Osäkra matchningar, dialogen "Matcha"): en liten
// spelare med ett kort klipp ur filen, 10 % in där det brukar synas vilken film det är, och knappar för att hoppa
// framåt och bakåt. Ljudet är av från början (spelarens egen knapp slår på det). Klippen kommer från
// /api/items/:id/peek.mp4 (bara administratörer) och räknas inte som uppspelning: inget i Spelas nu, statistiken eller
// Fortsätt titta. Bara en förhandsvisning åt gången; strömmen stängs när den stängs, byter plats eller tas bort från sidan.
import { esc, t } from '../core.js';

export const STEPS = [10, 25, 40, 55, 70, 85];   // procent in i filen
let open = null;                                  // { host, video, btn }
let watch = null;

/** Stoppa strömmen och ta bort spelaren (bara den i host, om host anges) */
export function closePeek(host = null) {
  if (!open || (host && open.host !== host)) return;
  const { video, btn } = open, box = open.host;
  open = null;
  try { video.pause(); video.removeAttribute('src'); video.removeAttribute('poster'); video.load(); } catch {}
  box.innerHTML = ''; box.hidden = true;
  if (btn?.isConnected) { btn.setAttribute('aria-expanded', 'false'); btn.textContent = t('Visa filen'); }
  watch?.disconnect(); watch = null;
}

/** Öppna (eller stäng, om den redan är öppen här) förhandsvisningen av titeln id i host. btn = knappen som öppnade den. */
export function togglePeek(host, id, btn = null) {
  if (open?.host === host) return closePeek();
  closePeek();
  let i = 0;
  host.hidden = false;
  host.innerHTML = `<div class="peek" role="group" aria-label="${t('Förhandsvisning av filen')}">
    <video muted autoplay playsinline controls preload="auto" disablepictureinpicture></video>
    <div class="peek-bar"><button type="button" class="ghost small" data-pk="-1" aria-label="${t('Hoppa bakåt i filen')}">‹ ${t('Bakåt')}</button>
      <span class="muted small" aria-live="polite" data-pk-at></span>
      <button type="button" class="ghost small" data-pk="1" aria-label="${t('Hoppa framåt i filen')}">${t('Framåt')} ›</button>
      <button type="button" class="ghost small" data-pk="x" aria-label="${t('Stäng förhandsvisningen')}" title="${t('Stäng förhandsvisningen')}">✕</button></div>
    <p class="muted small peek-note" hidden></p></div>`;
  const video = host.querySelector('video'), at = host.querySelector('[data-pk-at]'), note = host.querySelector('.peek-note');
  const show = () => {
    const p = STEPS[i];
    note.hidden = true;
    at.textContent = t('{p} % in i filen', { p });
    video.poster = `/api/items/${+id}/peek.jpg?p=${p}`;
    video.src = `/api/items/${+id}/peek.mp4?p=${p}`;
    video.muted = true;
    video.play?.().catch(() => {});
    host.querySelector('[data-pk="-1"]').disabled = i === 0;
    host.querySelector('[data-pk="1"]').disabled = i === STEPS.length - 1;
  };
  video.onerror = () => { if (!open || open.video !== video || !video.getAttribute('src')) return;
    note.hidden = false; note.textContent = t('Filen gick inte att visa här. Prova en annan plats i filen eller spela titeln.'); };
  host.querySelectorAll('[data-pk]').forEach(b => b.onclick = (e) => {
    e.preventDefault();
    if (b.dataset.pk === 'x') return closePeek();
    i = Math.max(0, Math.min(STEPS.length - 1, i + +b.dataset.pk)); show();
  });
  open = { host, video, btn };
  if (btn) { btn.setAttribute('aria-expanded', 'true'); btn.textContent = t('Dölj filen'); }
  // Listan laddas om eller dialogen stängs: spelaren försvinner från sidan och strömmen ska stängas
  watch = new MutationObserver(() => { if (open && !open.video.isConnected) closePeek(); });
  watch.observe(document.body, { childList: true, subtree: true });
  show();
}

/** Knappen "Visa filen" som HTML (data-peek = titelns id) */
export const peekButton = (id, title = '') =>
  `<button type="button" class="ghost small" style="white-space:nowrap" data-peek="${+id}" aria-expanded="false" aria-label="${t('Visa filen för {title}', { title: esc(title) })}">${t('Visa filen')}</button>`;

/** Koppla knapparna "Visa filen" i box: spelaren öppnas i radens .peek-host (raden = närmaste li) */
export function bindPeeks(box) {
  box.querySelectorAll('[data-peek]').forEach(b => b.onclick = (e) => {
    e.preventDefault();
    const host = b.closest('li')?.querySelector('.peek-host');
    if (host) togglePeek(host, b.dataset.peek, b);
  });
}
