// BraXhn TV webbklient – ren JavaScript, inga ramverk. Startmodul: laddar startsidans moduler och startar appen.
// Modulerna ligger i /js/ (se docs/utvecklarguide.md). Bara det startsidan behöver importeras här (servern förladdar hela
// kedjan, server/http/static.js). Övriga vyer laddas av router.js första gången de öppnas (LAZY) och spelaren
// genom fasaderna i js/lazy.js – i förväg när sidan är ritad och när pekaren eller fokus når ett kort.
// Alla moduler ska även finnas i MODULES i sw.js så att appen kan starta utan kontakt med servern.
import { me, rememberPage, store } from './js/core.js';
import { boot, prefetchView, route } from './js/router.js';
import { idle, loadPlayer, need, pageDrawn } from './js/lazy.js';
import { contextMenu } from './js/ui/menu.js';
import { initCardSize, initShelves } from './js/ui/shelves.js';
import './js/screentime.js';
import './js/views/home.js';

// Fel i appen rapporteras till serverloggen (Administration → Logg) – bara egna skript och högst fem per sidvisning
let reported = 0;
const report = (msg, stack, where) => {
  if (!me || ++reported > 5) return;
  fetch('/api/clientlog', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ msg: String(msg).slice(0, 300), stack: String(stack || '').slice(0, 1500), where: `${location.hash} ${where || ''}`.slice(0, 200), ua: navigator.userAgent }) }).catch(() => {});
};
// De senaste felen på sidan (högst fem, bara i minnet): följer med en felrapport om användaren väljer det (js/feedback.js)
const recent = self.bxErrors = [];
const keep = (msg) => { recent.push(`${new Date().toTimeString().slice(0, 8)} ${String(msg).slice(0, 280)}`); if (recent.length > 5) recent.shift(); };
addEventListener('error', (e) => { if (e.message) keep(`${e.message} (${String(e.filename || '').replace(location.origin, '').split('?')[0]}:${e.lineno || 0})`); });
addEventListener('error', (e) => { if (e.filename?.startsWith(location.origin)) report(e.message, e.error?.stack, `${e.filename.replace(location.origin, '')}:${e.lineno}`); });
addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  // Avbrutna anrop (navigering) och nätverksfel är inga programfel
  if (!r || r.name === 'AbortError' || r.aborted || r.offline || r.code || (typeof r === 'object' && 'data' in r) || /^(Fel|Error) \d|Inte inloggad|Not signed in/.test(r.message || '')) return;
  keep(r.message || r);
  if (r instanceof Error && !(r.stack || '').includes(location.origin)) return;
  report(r.message || r, r.stack);
});

// Kortens knappar (▶ ✎ ⋮) och snabbmenyn, delegerat (även kort som ritas senare): ui/cardmenu.js laddas vid första
// användningen – i förväg när pekaren eller fokus når ett kort (router.js) och när sidan är ritad
const cardMenus = () => need('ui/cardmenu.js');
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.cplay, .cedit, .cmenu'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  cardMenus().then(m => m.cardClick(b)).catch(() => {});
});
contextMenu(document, '.card[data-id], .card[data-season], .card[data-listen]', (el, point) => { if (el.querySelector('.cmenu')) cardMenus().then(m => m.openCardMenu(el, point)).catch(() => {}); });
initShelves();
initCardSize();

// Djuplänk (#/item/…, #/music/… …): vyns moduler hämtas redan nu, parallellt med inloggningskontrollen
prefetchView(location.hash.slice(2).split('/')[0] || 'home');

(async () => {
  let offline = false;
  try { await boot({ fast: true }); } catch (e) { offline = !!e?.offline; }
  // Servern svarar inte (appen startade ur service workerns cache): Nedladdat för den senast inloggade profilen
  // (utan sparad profil: sidan om att servern inte svarar, som förut)
  if (!me && offline) {
    if (!store.get('dl.last', null)) return location.replace('/offline.html');
    try { (await need('views/downloads.js')).offlineStart(); } catch { location.replace('/offline.html'); }
    pageDrawn();
    self.__bxBooted?.();
    return;
  }
  // Djuplänk utan inloggning (t.ex. QR-koden för inloggning med kod): öppnas efter inloggningen
  // inbjudan: skapa konto utan att logga in först; #/login/… = tillbaka från enkel inloggning (felkod eller bekräfta koppling)
  if (!me && (location.hash.startsWith('#/invite/') || location.hash.startsWith('#/login/'))) route();
  else if (!me) { rememberPage(); location.hash = '#/login'; if (location.hash === '#/login') route(); }
  else { if (location.hash === '#/login') location.hash = '#/'; else await route(); }
  // När sidan är ritad: spelaren (med Chromecast), titelsidan och sökningen i förväg – första klicket ska inte vänta
  pageDrawn();
  // Startskriptets vakthund (web/start.js): appen har startat – ingen läkning, ingen felsida
  self.__bxBooted?.();
  idle(() => {
    loadPlayer().then(() => need('player/cast.js')).then(m => m.initCast()).catch(() => {});
    need('feedback.js').then(m => m.initFeedback()).catch(() => {}); // knappen Feedback nere till höger
    if (me) { need('views/item.js').catch(() => {}); need('views/search.js').catch(() => {}); cardMenus().catch(() => {}); }
    // Offline: nedladdningar som inte är klara och positioner som sparats utan nät fortsätter
    if (me && store.get('dlwork', false)) need('offline.js').then(m => m.resume()).catch(() => {});
  });
})();
