// Omdömen på titelsidan (server/reviews.js, /api/items/:id/reviews): snittet av allas stjärnor, det egna omdömet att
// skriva, ändra eller ta bort, och allas omdömen med svar i en tråd som en chatt. Barnprofiler läser men skriver inte.
// Användarnas text sätts alltid med esc() (aldrig som HTML). Varje svar från servern är hela listan, så vyn ritas om.
import { $, $$, api, esc, fmtDate, t, tn, toast, toastErr } from '../core.js';
import { iconButton } from './buttons.js';
import { confirmDialog } from './dialog.js';
import { bindStars, fmtStars, starsHtml } from './rating.js';

/** Avsnittets plats på sidan (fylls av fillReviews) */
export const reviewsHtml = (it) => it.kind === 'movie' || it.kind === 'show'
  ? `<section class="section reviews" id="reviews" data-rid="${+it.id}" aria-labelledby="rvh" aria-busy="true"><h2 id="rvh">${t('Omdömen')}</h2><div class="rvbody"></div></section>` : '';

/** "★ 4,3 · 3 omdömen" eller "Inga omdömen än" */
export function summaryText(d) {
  if (!d.count) return t('Inga omdömen än');
  return `${t('{v} av 5', { v: fmtStars(d.average) })} · ${tn(d.count, '1 omdöme', '{n} omdömen')}`;
}

/** Hämtar och ritar avsnittet Omdömen (anropas när titelsidan visats) */
export async function fillReviews() {
  const sec = $('#reviews'); if (!sec) return;
  const id = +sec.dataset.rid;
  let d;
  try { d = await api(`/items/${id}/reviews`, { bg: true }); } catch (e) { if (sec.isConnected) { sec.removeAttribute('aria-busy'); $('.rvbody', sec).innerHTML = `<p class="muted">${esc(e.message)}</p>`; } return; }
  if (sec.isConnected) draw(sec, id, d);
}

const initial = (name) => esc((String(name || '?').trim()[0] || '?').toUpperCase());
const avatar = (by) => `<span class="rvav" aria-hidden="true">${initial(by.name)}</span>`;
const when = (r) => `${fmtDate(r.created)}${r.updated && r.updated > r.created + 60 ? ' · ' + t('ändrat') : ''}`;

function replyHtml(c) {
  return `<li class="rvreply${c.mine ? ' mine' : ''}">${avatar(c.by)}<div class="rvbubble"><div class="rvhead"><b>${esc(c.by.name)}</b> <span class="muted small">${fmtDate(c.created)}</span>
    ${c.canDelete ? iconButton({ icon: '✕', label: t('Ta bort svaret'), data: { cdel: c.id } }) : ''}</div><p>${esc(c.text)}</p></div></li>`;
}
function reviewHtml(r, d, open) {
  const shown = open || r.replies.length <= 3 ? r.replies : r.replies.slice(-3);
  return `<article class="rv${r.mine ? ' mine' : ''}" data-review="${r.id}" aria-label="${esc(t('Omdöme av {name}', { name: r.by.name }))}">
    <header class="rvhead">${avatar(r.by)}<div class="rvwho"><b>${esc(r.mine ? t('Du') : r.by.name)}</b>
      <span class="rvmeta">${starsHtml(r.stars, { readonly: true, label: t('Stjärnor') })}<span class="muted small">${when(r)}</span></span></div>
      <div class="rvacts">${r.mine && d.canWrite ? `<button type="button" class="ghost small" data-edit="1">${t('Redigera')}</button>` : ''}
      ${r.canDelete ? iconButton({ icon: '✕', label: r.mine ? t('Ta bort ditt omdöme') : t('Ta bort omdömet'), data: { rdel: r.id } }) : ''}</div></header>
    ${r.text ? `<p class="rvtext">${esc(r.text)}</p>` : ''}
    ${r.replies.length || d.canWrite ? `<div class="rvthread">
      ${shown.length < r.replies.length ? `<button type="button" class="linkbtn small" data-more="${r.id}">${tn(r.replies.length, 'Visa alla svar', 'Visa alla {n} svar')}</button>` : ''}
      ${r.replies.length ? `<ul class="rvreplies" aria-label="${esc(tn(r.replies.length, '1 svar', '{n} svar'))}">${shown.map(replyHtml).join('')}</ul>` : ''}
      ${d.canWrite ? `<form class="rvform" data-reply="${r.id}"><label class="sr-only" for="rvr${r.id}">${t('Svara {name}', { name: esc(r.by.name) })}</label>
        <textarea id="rvr${r.id}" rows="1" maxlength="${+d.maxReply || 500}" placeholder="${t('Svara…')}" required></textarea><button class="ghost small" type="submit">${t('Svara')}</button></form>` : ''}
    </div>` : ''}</article>`;
}
function editorHtml(d, mine) {
  return `<form class="rvedit" id="rvedit"><div class="rvstars"><span class="muted small" id="rvsl">${t('Dina stjärnor')}</span>${starsHtml(mine?.stars || 0, { id: 'rvstars', label: t('Dina stjärnor') })}</div>
    <label class="sr-only" for="rvtext">${t('Ditt omdöme')}</label>
    <textarea id="rvtext" rows="3" maxlength="${+d.maxText || 1000}" placeholder="${t('Vad tyckte du? (valfritt)')}">${esc(mine?.text || '')}</textarea>
    <div class="row"><button class="primary small" type="submit">${mine ? t('Spara ändringen') : t('Publicera omdömet')}</button>
    <button class="ghost small" type="button" id="rvcancel">${t('Avbryt')}</button>
    <span class="muted small">${t('Alla som får se titeln kan läsa omdömet och svara.')}</span></div></form>`;
}

function draw(sec, id, d, { editing = false, open = new Set() } = {}) {
  sec.removeAttribute('aria-busy');
  const mine = d.reviews.find(r => r.mine);
  // Skärmläsare får hela meningen ("3,8 av 5 · 2 omdömen"), ögat den stora siffran och antalet
  const head = `<p class="rvsum"><span class="sr-only">${esc(summaryText(d))}</span>${d.count ? `<span class="rvavg" aria-hidden="true">★ ${fmtStars(d.average)}</span>
    <span class="muted" aria-hidden="true">${t('av 5')} · ${tn(d.count, '1 omdöme', '{n} omdömen')}</span>` : `<span class="muted" aria-hidden="true">${t('Inga omdömen än')}</span>`}</p>`;
  const write = !d.canWrite ? `<p class="muted small">${t('Barnprofiler kan läsa omdömen men inte skriva egna.')}</p>`
    : editing ? editorHtml(d, mine) : mine ? '' : `<button type="button" class="ghost" id="rvwrite">${t('★ Skriv ett omdöme')}</button>`;
  const list = d.reviews.filter(r => !(editing && r.mine)).map(r => reviewHtml(r, d, open.has(r.id))).join('');
  $('.rvbody', sec).innerHTML = head + write + (list ? `<div class="rvlist">${list}</div>` : '');
  const redraw = (nd, o = {}) => { d = nd; draw(sec, id, d, { open, ...o }); };
  const call = async (url, opts) => { try { redraw(await api(url, { ...opts, bg: true })); return true; } catch (e) { toastErr(e); return false; } };

  $('#rvwrite', sec)?.addEventListener('click', () => { redraw(d, { editing: true }); $('#rvstars', sec)?.focus(); });
  $('[data-edit]', sec)?.addEventListener('click', () => { redraw(d, { editing: true }); $('#rvstars', sec)?.focus(); });
  const form = $('#rvedit', sec);
  if (form) {
    let stars = mine?.stars || 0;
    bindStars($('#rvstars', form), (v) => { stars = v; });
    $('#rvcancel', form).onclick = () => redraw(d);
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!stars) { toast(t('Välj 1–5 stjärnor (halva stjärnor går bra)'), { error: true }); $('#rvstars', form).focus(); return; }
      const b = form.querySelector('[type=submit]'); b.disabled = true;
      if (await call(`/items/${id}/reviews`, { method: 'PUT', body: { stars, text: $('#rvtext', form).value } })) toast(mine ? t('Omdömet är ändrat') : t('Omdömet är publicerat'));
      else b.disabled = false;
    };
  }
  $$('[data-rdel]', sec).forEach(b => b.onclick = async () => {
    const r = d.reviews.find(x => x.id === +b.dataset.rdel);
    if (!await confirmDialog(r?.mine ? t('Ta bort ditt omdöme? Svaren i tråden försvinner också.') : t('Ta bort omdömet av {name}? Svaren i tråden försvinner också.', { name: r?.by.name || '' }), { okLabel: t('Ta bort'), danger: true })) return;
    if (await call(`/reviews/${+b.dataset.rdel}`, { method: 'DELETE' })) toast(t('Omdömet är borttaget'));
  });
  $$('[data-cdel]', sec).forEach(b => b.onclick = async () => {
    if (!await confirmDialog(t('Ta bort svaret?'), { okLabel: t('Ta bort'), danger: true })) return;
    const rid = +b.closest('[data-review]').dataset.review;
    await call(`/reviews/${rid}/replies/${+b.dataset.cdel}`, { method: 'DELETE' });
  });
  $$('[data-more]', sec).forEach(b => b.onclick = () => { open.add(+b.dataset.more); redraw(d); });
  $$('.rvform', sec).forEach(f => {
    const ta = $('textarea', f);
    // Enter skickar, Skift+Enter ger en ny rad (som i en chatt)
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const text = ta.value.trim(); if (!text) return;
      const rid = +f.dataset.reply;
      open.add(rid);
      if (await call(`/reviews/${rid}/replies`, { method: 'POST', body: { text } })) $(`#rvr${rid}`, sec)?.focus();
    };
  });
}
