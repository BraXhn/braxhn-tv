namespace BraXhnTV;

/// <summary>
/// Skript som körs i serverns sidor: berättar för appen om något spelas och vad (Windows medieruta), tar emot
/// medieknapparna (ms-action), fångar F11/Esc och visar appens korta meddelanden (app-note, t.ex. att servern behöver
/// uppdateras för den inbyggda spelaren) nere i sidan.
/// </summary>
static class Inject
{
    public const string Script = """
(() => {
  if (window.top !== window || !window.chrome || !window.chrome.webview) return;
  const wv = window.chrome.webview;
  // Ljud- och videoelement, även de som inte ligger i sidan (new Audio())
  const seen = new Set();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { seen.add(this); setTimeout(check, 0); return play.apply(this, arguments); };
  let last = '', lastEl = null;
  function check() {
    let s = 'none';
    for (const m of [...seen, ...document.querySelectorAll('video,audio')]) {
      if (m.paused || m.ended) { if (!m.isConnected) seen.delete(m); continue; }
      if (m.tagName === 'VIDEO' && m.isConnected) { s = 'video'; break; }
      s = 'audio';
    }
    if (s !== last) { last = s; wv.postMessage({ t: 'media', s }); }
    sendMs();
  }

  // Windows medieruta och hörlurarnas knappar (MediaControls.cs i appen). WebView2 kopplar inte webbens Media Session
  // till Windows, så sidans handlers sparas här och appen får veta vad som spelas.
  const handlers = new Map();
  const ms = navigator.mediaSession;
  let msTimer = 0, msLast = '';
  const schedule = () => { if (!msTimer) msTimer = setTimeout(sendMs, 0); };
  if (ms) {
    const set = ms.setActionHandler.bind(ms);
    ms.setActionHandler = (a, h) => {
      if (typeof h === 'function') handlers.set(a, h); else handlers.delete(a);
      try { set(a, h); } catch {}
      schedule();
    };
    for (const k of ['metadata', 'playbackState']) {
      const d = Object.getOwnPropertyDescriptor(MediaSession.prototype, k);
      if (d && d.get && d.set) Object.defineProperty(ms, k, { configurable: true, get: () => d.get.call(ms), set: (v) => { d.set.call(ms, v); schedule(); } });
    }
  }
  /** Elementet som spelar, annars det som senast spelade och fortfarande går att starta igen */
  function active() {
    for (const m of [...seen, ...document.querySelectorAll('video,audio')]) if (!m.paused && !m.ended) { lastEl = m; return m; }
    // Även new Audio() utanför sidan (ljudspelaren) – så länge den har en källa och inte spelat klart. En video som tagits
    // bort ur sidan (filmspelaren stängd) ska inte kunna startas igen från hörlurarna.
    if (lastEl && (lastEl.ended || !lastEl.currentSrc || (lastEl.tagName === 'VIDEO' && !lastEl.isConnected))) lastEl = null;
    return lastEl;
  }
  function sendMs() {
    msTimer = 0;
    const el = active(), md = ms && ms.metadata, ps = ms ? ms.playbackState : 'none';
    const video = !!el && el.tagName === 'VIDEO';
    let state = el ? (el.paused ? 'paused' : 'playing') : 'none';
    // Ljudspelaren mellan två spår (inget element spelar men sidan säger att något spelas eller är pausat)
    if (state === 'none' && handlers.size && (ps === 'playing' || ps === 'paused')) state = ps;
    const o = { t: 'ms', state, video, title: (md && md.title) || (video ? document.title : ''), artist: (md && md.artist) || '',
      album: (md && md.album) || '', next: handlers.has('nexttrack'), prev: handlers.has('previoustrack') };
    const j = JSON.stringify(o);
    if (j !== msLast) { msLast = j; wv.postMessage(o); }
  }
  function msAction(a) {
    const h = handlers.get(a);
    if (h) { try { h({ action: a }); } catch {} return; }
    // Sidan har ingen egen handler (t.ex. filmspelaren i webben): styr elementet direkt
    const el = active();
    if (!el) return;
    if (a === 'play') el.play().catch(() => {});
    else if (a === 'pause' || a === 'stop') el.pause();
    else if (a === 'seekforward') el.currentTime = Math.min(el.duration || Infinity, el.currentTime + 10);
    else if (a === 'seekbackward' || a === 'previoustrack') el.currentTime = Math.max(0, el.currentTime - 10);
  }
  for (const ev of ['play', 'playing', 'pause', 'ended', 'emptied']) document.addEventListener(ev, () => setTimeout(check, 0), true);
  setInterval(check, 10000);
  addEventListener('pagehide', () => { wv.postMessage({ t: 'media', s: 'none' }); wv.postMessage({ t: 'ms', state: 'none' }); });
  // Ett diskret meddelande från appen: försvinner av sig självt eller vid klick
  wv.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.t === 'ms-action' && typeof m.a === 'string') { msAction(m.a); setTimeout(check, 50); return; }
    if (m.t !== 'app-note' || typeof m.text !== 'string') return;
    const show = () => {
      const d = document.createElement('div');
      d.setAttribute('role', 'status');
      d.textContent = m.text;
      d.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(560px,92vw);z-index:2147483647;' +
        'background:#2e2f33;color:#ececec;border:1px solid #44464c;border-radius:10px;padding:12px 16px;font:14px/1.45 "Segoe UI",system-ui,sans-serif;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.45);cursor:pointer';
      d.onclick = () => d.remove();
      document.body.append(d);
      setTimeout(() => d.remove(), +m.ms || 15000);
    };
    if (document.body) show(); else addEventListener('DOMContentLoaded', show, { once: true });
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'F11') { e.preventDefault(); wv.postMessage({ t: 'f11' }); }
    else if (e.key === 'Escape' && !document.fullscreenElement) wv.postMessage({ t: 'esc' });
  }, true);
})();
""";
}
