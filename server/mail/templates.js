// E-postens utseende: enkel HTML med tabeller och inbäddade stilar (fungerar i Outlook, Gmail och Apple Mail) och en
// textversion med samma innehåll. Logotypen och affischerna följer med i mejlet (Content-ID, mime.js) – inget hämtas
// från nätet när mejlet öppnas, så det finns inga spårningspixlar. Texterna översätts av den som anropar (tr()), och
// de fasta texterna här på mottagarens språk.
import fs from 'node:fs';
import path from 'node:path';
import { tr } from '../i18n.js';

const LOGO = path.join(import.meta.dirname, '..', '..', 'web', 'brand', 'apple-touch-icon.png');
let logo = null;
/** Logotypen som inbäddad bild (null om filen saknas) */
export function logoImage() {
  if (logo === null) { try { logo = fs.readFileSync(LOGO); } catch { logo = false; } }
  return logo ? { cid: 'logo', type: 'image/png', data: logo } : null;
}

export const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ACCENT = '#c9452a', TEXT = '#1f2328', DIM = '#5b6168', LINE = '#e3e5e8', BG = '#f3f4f6';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** Bara http(s)-länkar kommer med i mejlet */
const safeUrl = (u) => /^https?:\/\/[^\s"'<>]+$/i.test(String(u || '')) ? String(u) : '';
const para = (s) => `<p style="margin:0 0 14px;font:15px/1.55 ${FONT};color:${TEXT}">${escHtml(s).replace(/\n/g, '<br>')}</p>`;

/**
 * { html, text } för ett mejl. o = {
 *   server (serverns namn), title (rubrik), preheader? (förhandsvisningen i inkorgen), lines: [stycken],
 *   quote? { label, text } (t.ex. svaret i ärendet), items? [{ title, sub?, cid?, url? }] (affischer),
 *   button? { label, url }, after? [stycken], note? (liten text under knappen), why (varför mottagaren får mejlet),
 *   unsubUrl? (länk för att sluta få den här sortens mejl), manageUrl? (Mitt konto → E-post), images (fylls i av anroparen)
 * }
 */
export function render(lang, o) {
  const server = o.server || 'BraXhn TV';
  const btnUrl = safeUrl(o.button?.url);
  const items = (o.items || []).slice(0, 30);
  const H = [];
  H.push(`<!DOCTYPE html><html lang="${lang === 'en' ? 'en' : 'sv'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escHtml(o.title)}</title></head>`);
  H.push(`<body style="margin:0;padding:0;background:${BG}">`);
  if (o.preheader) H.push(`<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escHtml(o.preheader)}</div>`);
  H.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${BG}"><tr><td align="center" style="padding:24px 12px">`);
  H.push(`<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid ${LINE};border-radius:10px">`);
  H.push(`<tr><td style="padding:22px 28px 6px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
    + (o.logo ? `<td style="padding-right:12px"><img src="cid:logo" width="40" height="40" alt="" style="display:block;border-radius:8px"></td>` : '')
    + `<td style="font:600 16px/1.2 ${FONT};color:${TEXT}">${escHtml(server)}</td></tr></table></td></tr>`);
  H.push(`<tr><td style="padding:14px 28px 4px"><h1 style="margin:0 0 14px;font:700 21px/1.3 ${FONT};color:${TEXT}">${escHtml(o.title)}</h1>`);
  for (const l of o.lines || []) H.push(para(l));
  if (o.quote?.text) H.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 16px"><tr><td style="border-left:3px solid ${ACCENT};background:#faf7f6;padding:10px 14px">`
    + (o.quote.label ? `<div style="font:600 12px/1.4 ${FONT};color:${DIM};margin-bottom:4px">${escHtml(o.quote.label)}</div>` : '')
    + `<div style="font:15px/1.55 ${FONT};color:${TEXT}">${escHtml(o.quote.text).replace(/\n/g, '<br>')}</div></td></tr></table>`);
  if (items.length) {
    H.push(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 12px">`);
    for (const it of items) {
      const url = safeUrl(it.url), open = url ? `<a href="${escHtml(url)}" style="color:${TEXT};text-decoration:none">` : '', close = url ? '</a>' : '';
      H.push(`<tr><td width="64" valign="top" style="padding:8px 12px 8px 0">${it.cid ? `${open}<img src="cid:${escHtml(it.cid)}" width="56" alt="" style="display:block;border-radius:4px;width:56px">${close}` : ''}</td>`
        + `<td valign="middle" style="padding:8px 0;border-bottom:1px solid ${LINE}"><div style="font:600 15px/1.35 ${FONT};color:${TEXT}">${open}${escHtml(it.title)}${close}</div>`
        + (it.sub ? `<div style="font:13px/1.4 ${FONT};color:${DIM}">${escHtml(it.sub)}</div>` : '') + '</td></tr>');
    }
    H.push('</table>');
  }
  if (btnUrl) H.push(`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 18px"><tr><td style="background:${ACCENT};border-radius:8px">`
    + `<a href="${escHtml(btnUrl)}" style="display:inline-block;padding:12px 22px;font:600 15px/1.2 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px">${escHtml(o.button.label)}</a></td></tr></table>`
    + `<p style="margin:0 0 14px;font:12px/1.5 ${FONT};color:${DIM}">${escHtml(tr(lang, 'Fungerar inte knappen? Kopiera adressen:'))}<br><span style="word-break:break-all">${escHtml(btnUrl)}</span></p>`);
  if (o.note) H.push(`<p style="margin:0 0 14px;font:13px/1.5 ${FONT};color:${DIM}">${escHtml(o.note)}</p>`);
  for (const l of o.after || []) H.push(para(l));
  H.push('</td></tr>');
  const foot = [o.why, tr(lang, 'Mejlet skickades av {server}. Det innehåller inga spårningsbilder.', { server })].filter(Boolean);
  const links = [o.manageUrl && `<a href="${escHtml(safeUrl(o.manageUrl))}" style="color:${DIM}">${escHtml(tr(lang, 'Välj vilka mejl du får'))}</a>`,
    o.unsubUrl && `<a href="${escHtml(safeUrl(o.unsubUrl))}" style="color:${DIM}">${escHtml(tr(lang, 'Sluta få de här mejlen'))}</a>`].filter(Boolean);
  H.push(`<tr><td style="padding:14px 28px 22px;border-top:1px solid ${LINE}">${foot.map(f => `<p style="margin:0 0 6px;font:12px/1.5 ${FONT};color:${DIM}">${escHtml(f)}</p>`).join('')}`
    + (links.length ? `<p style="margin:0;font:12px/1.5 ${FONT};color:${DIM}">${links.join(' &nbsp;·&nbsp; ')}</p>` : '') + '</td></tr>');
  H.push('</table></td></tr></table></body></html>');

  // Textversionen: samma innehåll utan formatering
  const T = [server, '', o.title, ''];
  for (const l of o.lines || []) T.push(l, '');
  if (o.quote?.text) { if (o.quote.label) T.push(o.quote.label + ':'); T.push(...String(o.quote.text).split('\n').map(x => '> ' + x), ''); }
  for (const it of items) T.push(`- ${it.title}${it.sub ? ` (${it.sub})` : ''}${safeUrl(it.url) ? `\n  ${safeUrl(it.url)}` : ''}`);
  if (items.length) T.push('');
  if (btnUrl) T.push(`${o.button.label}:`, btnUrl, '');
  if (o.note) T.push(o.note, '');
  for (const l of o.after || []) T.push(l, '');
  T.push('--', ...foot);
  if (o.manageUrl && safeUrl(o.manageUrl)) T.push(`${tr(lang, 'Välj vilka mejl du får')}: ${safeUrl(o.manageUrl)}`);
  if (o.unsubUrl && safeUrl(o.unsubUrl)) T.push(`${tr(lang, 'Sluta få de här mejlen')}: ${safeUrl(o.unsubUrl)}`);
  return { html: H.join('\n'), text: T.join('\n') };
}
