// Skälen till uppspelningens läge (stream.js decide): "bilden kopieras utan omkodning", "nattläge" …
// Den svenska texten är nyckeln i web/i18n/en.js. decide lägger den färdiga svenska texten i reasons – loggen,
// Spelas nu (sparad i activity.js) och webhooks behåller den – och server/i18n.js reasonsIn översätter listan när
// svaret byggs (/api/items/:id/playback och /api/activity). Nytt skäl: lägg till det här och i web/i18n/en.js
// (test/server-i18n.test.js kräver en engelsk text för varje och att decide bara använder skälen här).
export const REASONS = {
  burn: 'bildundertext bränns in',
  burnScale: '{src} skalas till 1080p för snabbare start',
  scale: 'sänkt kvalitet till {q}p',
  bitrate: 'bithastigheten sänks till nivån för {q}p',
  bandwidth: 'uppkopplingen räcker inte för originalfilen',
  tonemap: '{hdr} tonmappas till SDR',
  dv5: 'Dolby Vision profil 5 utan grafikkort med Vulkan – färgerna kan avvika',
  encode: 'bilden kodas som {codec} ({encoder})',
  remux: 'bilden kopieras utan omkodning',
  remuxHevc: 'HEVC kopieras utan omkodning',
  remuxHdr: '{hdr}-HEVC kopieras utan omkodning',
  aac: 'ljudet konverteras till AAC',
  eac3: 'surroundljud konverteras till Dolby Digital Plus 5.1',
  ddp: 'Dolby Digital Plus/Atmos skickas orört',
  dd: 'Dolby Digital skickas orört',
  gopWeb: 'öppen GOP – webbläsaren kan inte börja spela mitt i filen utan omkodning',
  gopApp: 'öppen GOP – spelaren kan inte börja spela mitt i filen utan omkodning',
  h264bit10: 'H.264 i 10 bitar stöds inte av enheten',
  vcodec: 'videoformatet {codec} stöds inte av enheten',
  vsize: 'enheten spelar {codec} bara upp till {q}p',
  keyframes: 'nyckelbilder ej indexerade än',
  format: 'formatet stöds inte direkt',
  nightDialog: 'nattläge och tydligare dialog',
  night: 'nattläge',
  dialog: 'tydligare dialog',
  family: 'familjefiltret tystar svordomar',
  remote: 'ljudet blir stereo för mobil uppkoppling',
  parts: 'filmen är delad i flera filer som spelas i följd',
};
/** Skälet som färdig svensk text: reason('scale', { q: 720 }) → "sänkt kvalitet till 720p" */
export const reason = (id, v = {}) => REASONS[id].replace(/\{(\w+)\}/g, (m, k) => k in v ? String(v[k]) : m);
