// Ikoner (SVG) för spelarens kontroller
const svg = (d, vb = '0 0 24 24') => `<svg viewBox="${vb}" width="22" height="22" fill="currentColor" aria-hidden="true">${d}</svg>`;
export const ICON = {
  play: svg('<path d="M8 5v14l11-7z"/>'), pause: svg('<path d="M6 5h4v14H6zM14 5h4v14h-4z"/>'),
  prev: svg('<path d="M6 6h2v12H6zM9.5 12l8.5 6V6z"/>'), next: svg('<path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/>'),
  stop: svg('<path d="M6 6h12v12H6z"/>'),
  fwd10: svg('<path d="M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z"/><text x="12" y="16.5" font-size="7" text-anchor="middle" font-family="sans-serif" font-weight="700">10</text>'),
  // Spela på en annan enhet (som Cast-ikonen: skärm med vågor i hörnet)
  remote: svg('<path d="M3 5h18v14h-7v-2h5V7H5v3H3zm0 7a9 9 0 0 1 9 9h-2a7 7 0 0 0-7-7zm0 4a5 5 0 0 1 5 5H6a3 3 0 0 0-3-3zm0 3.5A1.5 1.5 0 0 1 4.5 21H3z"/>'),
  back10: svg('<path d="M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z"/><text x="12" y="16.5" font-size="7" text-anchor="middle" font-family="sans-serif" font-weight="700">10</text>'),
  fwd30: svg('<path d="M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z"/><text x="12" y="16.5" font-size="7" text-anchor="middle" font-family="sans-serif" font-weight="700">30</text>'),
  gear: svg('<path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.9a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/>'),
  list: svg('<path d="M4 6h2v2H4zm4 0h12v2H8zM4 11h2v2H4zm4 0h12v2H8zM4 16h2v2H4zm4 0h12v2H8z"/>'),
  vol: svg('<path d="M4 9v6h4l5 4V5L8 9zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>'),
  mute: svg('<path d="M4 9v6h4l5 4V5L8 9zm16.6 3L23 9.6 21.6 8.2 19.2 10.6 16.8 8.2 15.4 9.6l2.4 2.4-2.4 2.4 1.4 1.4 2.4-2.4 2.4 2.4 1.4-1.4z"/>'),
  full: svg('<path d="M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z"/>'),
  mini: svg('<path d="M3 5h18v14H3zm2 2v10h14V7zm6 4h7v5h-7z"/>'),
  expand: svg('<path d="M4 4h7v2H7.4l4.3 4.3-1.4 1.4L6 7.4V11H4zm16 16h-7v-2h3.6l-4.3-4.3 1.4-1.4 4.3 4.3V13h2z"/>'),
  // Musikfältet (audio.js): upprepa, låtradio, sovtimer, låttext, Chromecast och stäng
  shuffle: svg('<path d="M10.6 9.2 5.4 4 4 5.4l5.2 5.2zM14.5 4l2 2L4 18.6 5.4 20 18 7.5l2 2V4zm.3 9.4-1.4 1.4 3.1 3.1-2 2H20v-5.5l-2 2z"/>'),
  repeat: svg('<path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/>'),
  radio: svg('<path d="M3.2 6.2C2.5 6.4 2 7.2 2 8v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2H8.3l8.3-3.3L15.9 1zM7 20a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm13-8h-2v-2h-2v2H4V8h16z"/>'),
  moon: svg('<path d="M12.3 3a9 9 0 1 0 8.7 11.3A7 7 0 0 1 12.3 3z"/>'),
  lyrics: svg('<path fill-rule="evenodd" d="M4 3h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8l-4 4zm3 4v2h10V7zm0 4v2h7v-2z"/>'),
  cast: svg('<path d="M1 18v3h3a3 3 0 0 0-3-3zm0-4v2a5 5 0 0 1 5 5h2a7 7 0 0 0-7-7zm0-4v2a9 9 0 0 1 9 9h2A11 11 0 0 0 1 10zm20-7H3a2 2 0 0 0-2 2v3h2V5h18v14h-7v2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/>'),
  close: svg('<path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4l5.6 5.6L5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6z"/>'),
};
/** Hopp bakåt/framåt med antalet sekunder i pilen (ljudböcker och poddar) */
export const skipIcon = (n, fwd) => svg(`<path d="${fwd ? 'M12 5V2l5 4-5 4V7a6 6 0 1 0 6 6h2a8 8 0 1 1-8-8z' : 'M12 5V2L7 6l5 4V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z'}"/><text x="12" y="16.5" font-size="${n >= 100 ? 5.5 : 7}" text-anchor="middle" font-family="sans-serif" font-weight="700">${+n}</text>`);
// Ikoner för sidomenyn (Hem och biblioteken). Storleken sätts i CSS.
const rail = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const RAIL_ICON = {
  home: rail('<path d="M12 3 3 10v11h6v-6h6v6h6V10z"/>'),
  movie: rail('<path d="M4 4h2l2 3h3L9 4h3l2 3h3l-2-3h5v16H4zm2 5v9h12V9z"/>'),
  show: rail('<path d="M3 6h18v12H3zm2 2v8h14V8zm4 12h6v2H9zM8.6 2.6 12 5l3.4-2.4 1.1 1.6L12 7.4 7.5 4.2z"/>'),
  kids: rail('<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM8.5 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM7.5 14a4.8 4.8 0 0 0 9 0z"/>'),
  music: rail('<path d="M9 3v11.3A3.5 3.5 0 1 0 11 17.5V8h6V3z"/>'),
  audiobook: rail('<path d="M5 3h11a3 3 0 0 1 3 3v15H8a3 3 0 0 1-3-3zm2 2v13a1 1 0 0 0 1 1h9V6a1 1 0 0 0-1-1zm2 2h6v2H9z"/>'),
  podcast: rail('<path d="M12 2a7 7 0 0 1 4.5 12.4l-1.3-1.5a5 5 0 1 0-6.4 0l-1.3 1.5A7 7 0 0 1 12 2zm0 4a3 3 0 0 1 1.5 5.6V22h-3V11.6A3 3 0 0 1 12 6z"/>'),
  live: rail('<path d="M3 7h18v13H3zm2 2v9h14V9zM7.4 2.6 12 5.5l4.6-2.9 1 1.7L13.9 7h-3.8L6.4 4.3z"/><circle cx="12" cy="13.5" r="2.5"/>'),
  ebook: rail('<path d="M4 4h6a3 3 0 0 1 2 .8A3 3 0 0 1 14 4h6v15h-6a2 2 0 0 0-2 2 2 2 0 0 0-2-2H4zm2 2v11h4a4 4 0 0 1 1 .1V7a1 1 0 0 0-1-1zm8 0a1 1 0 0 0-1 1v10.1a4 4 0 0 1 1-.1h4V6z"/>'),
  photo: rail('<path d="M3 5h18v14H3zm2 2v8.6l4-4.1 3 3 4.5-5.5L19 12.5V7zm4.5 1a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z"/>'),
  streaming: rail('<path d="M3 5h18v11H3zm2 2v7h14V7zm5 1.5 4.5 2.5-4.5 2.5zM7 18h10v2H7z"/>'),
};

// Linjeikoner för tomma vyer, menyer och knappar (i stället för emojis, som ser olika ut på varje enhet)
const line = (d) => `<svg class="lineicon" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
export const LINE_ICON = {
  bookmark: line('M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z'),
  calendar: line('M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18'),
  gift: line('M20 12v10H4V12M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z'),
  clock: line('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2'),
  book: line('M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'),
  scissors: line('M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12'),
  user: line('M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'),
  users: line('M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8'),
  chat: line('M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z'),
  chart: line('M18 20V10M12 20V4M6 20v-6'),
  trend: line('M23 6l-9.5 9.5-5-5L1 18M17 6h6v6'),
  bell: line('M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0'),
  belloff: line('M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0M2 2l20 20'),
  edit: line('M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z'),
  image: line('M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 7a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM21 15l-5-5L5 21'),
  lock: line('M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4'),
  unlock: line('M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 9.9-1'),
  search: line('M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.4-4.4'),
  warn: line('M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01'),
  signal: line('M5 12.5a11 11 0 0 1 14 0M1.4 9a16 16 0 0 1 21.2 0M8.5 16.1a6 6 0 0 1 7 0M12 20h.01'),
  folder: line('M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z'),
  film: line('M4 2h16a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5'),
  tv: line('M4 7h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM17 2l-5 5-5-5'),
  box: line('M21 8v13H3V8M1 3h22v5H1zM10 12h4'),
  headphones: line('M3 18v-6a9 9 0 0 1 18 0v6M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z'),
  mic: line('M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8'),
  bolt: line('M13 2 3 14h9l-1 8 10-12h-9z'),
  file: line('M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM13 2v7h7'),
  mail: line('M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6'),
  eye: line('M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'),
  check: line('M20 6 9 17l-5-5'),
  request: line('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8v8M8 12h8'),
  child: line('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01'),
  music: line('M9 18V5l12-2v13M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 13a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'),
};
/** En ikon som HTML: ett namn i LINE_ICON eller ICON, annars tecknet självt (escapat), t.ex. ✕ */
export const glyph = (icon) => LINE_ICON[icon] || ICON[icon] || String(icon ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
