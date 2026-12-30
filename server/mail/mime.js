// E-post: ett färdigt meddelande i MIME-format (RFC 5322, 2045–2047, 2387) utan beroenden. Samma bytes skickas med
// SMTP (server/mail/smtp.js) och med Microsoft Graph (server/mail/graph.js, sendMail med MIME), så att rubrikerna
// (List-Unsubscribe, Reply-To, Message-ID, References) blir desamma oavsett leverantör.
//
// - Texten är alltid UTF-8: brödtexten kodas som quoted-printable (radlängd högst 76), bilder som base64 (76 per rad).
// - Rubriker med annat än ASCII kodas som "encoded words" (=?UTF-8?B?…?=), radbrytningar och kontrolltecken tas bort
//   ur alla värden (ingen kan smyga in en egen rubrik via ett namn eller en rubrik i ett ärende).
// - text + html blir multipart/alternative; html med inbäddade bilder (affischer, logotyp) blir multipart/related med
//   Content-ID – inga bilder hämtas från nätet när mejlet öppnas (inga spårningspixlar).
import crypto from 'node:crypto';

const CRLF = '\r\n';
/** Ett rubrikvärde utan radbrytningar och kontrolltecken */
export const headerSafe = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
/** En e-postadress (enkel kontroll: ett @, inga mellanslag eller vinkelparenteser, högst 254 tecken) */
export const validAddress = (a) => typeof a === 'string' && a.length <= 254 && /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/.test(a);
export const normAddress = (a) => String(a ?? '').trim().toLowerCase();

/** RFC 2047: värdet som encoded words (base64), uppdelade så att varje ord är högst 75 tecken och inget UTF-8-tecken delas */
export function encodeWord(s) {
  s = headerSafe(s);
  if (!/[^\x20-\x7e]/.test(s)) return s;
  const words = [];
  let cur = '';
  for (const ch of s) {
    // 75 tecken per ord: "=?UTF-8?B?" + "?=" = 12, kvar 63 → högst 45 byte (60 base64-tecken)
    if (Buffer.byteLength(cur + ch) > 45) { words.push(cur); cur = ''; }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map(w => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join(CRLF + ' ');
}
/** "Namn" <adress> – namnet kodas vid behov, adressen kontrolleras */
export function mailbox(address, name = '') {
  if (!validAddress(address)) throw Object.assign(new Error('Ogiltig e-postadress'), { status: 400 });
  name = headerSafe(name);
  if (!name) return `<${address}>`;
  const n = /[^\x20-\x7e]/.test(name) ? encodeWord(name) : /[()<>@,;:\\".[\]]/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : name;
  return `${n} <${address}>`;
}

/** Quoted-printable (RFC 2045) av UTF-8-text: CRLF mellan rader, mjuka radbrytningar (=) så att ingen rad blir över 76 */
export function qp(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  for (const line of lines) {
    const bytes = Buffer.from(line, 'utf8');
    let cur = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      const last = i === bytes.length - 1;
      // Blanksteg sist på en rad kodas (annars kan de försvinna på vägen)
      let enc = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last) ? String.fromCharCode(b) : '=' + b.toString(16).toUpperCase().padStart(2, '0');
      // Ett tecken i UTF-8 delas inte mellan två rader (lättare att läsa, och vissa klienter vill det)
      let need = enc.length;
      if (b >= 0xc0) { let j = i + 1; while (j < bytes.length && (bytes[j] & 0xc0) === 0x80) j++; need = (j - i) * 3; }
      if (cur.length + need > 75) { out.push(cur + '='); cur = ''; }
      cur += enc;
    }
    out.push(cur);
  }
  return out.join(CRLF);
}
/** base64 i rader om 76 tecken */
export const b64 = (buf) => (Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf), 'utf8')).toString('base64').replace(/.{76}(?=.)/g, '$&' + CRLF);

/** RFC 5322-datum: "Wed, 30 Dec 2026 18:58:00 +0100" (serverns tidszon) */
export function rfcDate(d = new Date()) {
  const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), sign = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${D[d.getDay()]}, ${p(d.getDate())} ${M[d.getMonth()]} ${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${sign}${p(Math.floor(a / 60))}${p(a % 60)}`;
}
const boundary = () => '=_bx' + crypto.randomBytes(12).toString('hex');
const domainOf = (a) => String(a).split('@')[1] || 'braxhn.local';
/** Ett nytt Message-ID för avsändarens domän */
export const messageId = (from) => `<${Date.now().toString(36)}.${crypto.randomBytes(9).toString('hex')}@${domainOf(from)}>`;

/** Fäller en lång rubrikrad (RFC 5322: 78 tecken rekommenderas) vid mellanslag */
function fold(line) {
  if (line.length <= 78 || line.includes(CRLF)) return line;
  const parts = line.split(' ');
  const out = [];
  let cur = '';
  for (const p of parts) {
    if (cur && cur.length + 1 + p.length > 78) { out.push(cur); cur = ' ' + p; }
    else cur = cur ? cur + ' ' + p : p;
  }
  out.push(cur);
  return out.join(CRLF);
}

/**
 * Bygger hela meddelandet. m = { from: { address, name }, to: [adress] | adress, replyTo?, subject, text, html?,
 * images?: [{ cid, type, data: Buffer }], headers?: { Namn: värde } (t.ex. List-Unsubscribe, In-Reply-To),
 * messageId?, date? }. Returnerar { raw (sträng med CRLF), messageId, to }.
 */
export function build(m) {
  const to = (Array.isArray(m.to) ? m.to : [m.to]).map(a => normAddress(a));
  if (!to.length || to.some(a => !validAddress(a))) throw Object.assign(new Error('Ogiltig mottagaradress'), { status: 400 });
  const id = m.messageId || messageId(m.from.address);
  const h = [
    ['From', mailbox(m.from.address, m.from.name)],
    ['To', to.map(a => `<${a}>`).join(', ')],
    ...(m.replyTo ? [['Reply-To', mailbox(m.replyTo)]] : []),
    ['Subject', encodeWord(m.subject || '')],
    ['Date', rfcDate(m.date || new Date())],
    ['Message-ID', id],
    ['MIME-Version', '1.0'],
    ...Object.entries(m.headers || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [headerSafe(k).replace(/[^A-Za-z0-9-]/g, ''), headerSafe(v)])
  ];
  const textPart = ['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', qp(m.text || '')].join(CRLF);
  const head = h.map(([k, v]) => fold(`${k}: ${v}`)).join(CRLF) + CRLF;
  // Bara text: textdelens egna rubriker (Content-Type, kodning) blir meddelandets
  if (!m.html) return { raw: head + textPart + CRLF, messageId: id, to };
  let htmlPart = ['Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', qp(m.html)].join(CRLF);
  const imgs = (m.images || []).filter(i => i?.data?.length && /^[\w.-]+$/.test(i.cid || '') && /^image\/(png|jpeg|gif)$/.test(i.type || ''));
  if (imgs.length) {
    const rb = boundary();
    htmlPart = [`Content-Type: multipart/related; boundary="${rb}"`, '', `--${rb}`, htmlPart,
      ...imgs.flatMap(i => [`--${rb}`, `Content-Type: ${i.type}`, 'Content-Transfer-Encoding: base64', `Content-ID: <${i.cid}>`,
        `Content-Disposition: inline; filename="${i.cid}.${i.type === 'image/png' ? 'png' : i.type === 'image/gif' ? 'gif' : 'jpg'}"`, '', b64(i.data)]),
      `--${rb}--`].join(CRLF);
  }
  const ab = boundary();
  const raw = head + [`Content-Type: multipart/alternative; boundary="${ab}"`, '', `--${ab}`, textPart, `--${ab}`, htmlPart, `--${ab}--`].join(CRLF) + CRLF;
  return { raw, messageId: id, to };
}

// ---------- läsa (mottagna svar) ----------
/** Avkodar encoded words i en rubrik (B och Q) */
export function decodeWords(s) {
  return String(s ?? '').replace(/=\?([\w-]+)\?([BbQq])\?([^?]*)\?=(\s+(?==\?))?/g, (_, cs, enc, txt) => {
    try {
      const buf = /b/i.test(enc) ? Buffer.from(txt, 'base64') : Buffer.from(txt.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (m, x) => String.fromCharCode(parseInt(x, 16))), 'latin1');
      return /utf-?8/i.test(cs) ? buf.toString('utf8') : buf.toString('latin1');
    } catch { return txt; }
  });
}
