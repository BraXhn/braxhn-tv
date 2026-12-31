// @lazy – laddas vid klick: titelsidans "Sök undertexter online" (views/item.js) och "Sök undertext…" under ⚙ i
// webbspelaren (player/video.js). Söker på OpenSubtitles.com och reserverna Subdl och Podnapisi (GET
// /api/items/:id/subsearch – träffarna märks med källan, OpenSubtitles först) och hämtar vald undertext via servern
// (POST /api/items/:id/subdownload med källan – servern synkar den mot ljudet direkt om profilen valt "Synka automatiskt").
// Språkval överst (profilens undertextspråk och sidans språk förvalda, högst MAX_LANGS eller Alla språk) och
// "Sök med annan titel" (q=, fritext – för avsnitt behålls säsong och avsnitt). Importerar bara core.js och ui/dialog.js.
import { $, $$, api, esc, toast, t, me, lang as uiLang } from './core.js';
import { openDialog } from './ui/dialog.js';

/** Högst så många språk i en sökning (som servern, subsources.MAX_LANGS) */
const MAX_LANGS = 8;
/** Snabbvalen, och fler språk i listan */
const COMMON = ['sv', 'en', 'no', 'da', 'fi'];
const MORE = ['de', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'pt-br', 'is', 'et', 'lv', 'lt', 'ru', 'uk', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr', 'sr', 'sl',
  'el', 'tr', 'ar', 'he', 'fa', 'hi', 'th', 'vi', 'id', 'ms', 'zh-cn', 'zh-tw', 'ja', 'ko'];

let names = null;
const langName = (c) => {
  try { names ||= new Intl.DisplayNames([uiLang], { type: 'language' }); return names.of(c) || c; } catch { return c; }
};

/** Träffarna: de valda språken i ordning (annars hamnar svenska sist, engelska har alltid fler nedladdningar), sedan exakt
 *  filmatchning och flest nedladdningar (källornas ordning behålls vid lika). langs = [] = ingen språkordning. */
const langRank = (x, langs) => { const c = String(x.lang || '').toLowerCase(), i = langs.indexOf(c); if (i >= 0) return i; const j = langs.indexOf(c.split('-')[0]); return j < 0 ? langs.length : j; };
export const sortHits = (r, langs = []) => r.map((x, i) => [x, i]).sort(([a, i], [b, j]) => (langRank(a, langs) - langRank(b, langs)) || (!!b.hashMatch - !!a.hashMatch) || ((b.downloads || 0) - (a.downloads || 0)) || i - j).map(([x]) => x);

/** Felet på vanlig svenska: ingen källa påslagen (400), källorna svarar inte eller dagens gräns (502) */
function errText(e) {
  if (e.status === 400 && (e.code === 'no_source' || /källa är påslagen/i.test(e.message || ''))) {
    return me?.is_admin
      ? t('Ingen undertextkälla är påslagen. Lägg in en nyckel till OpenSubtitles under Administration → Inställningar → Undertexter.')
      : t('Ingen undertextkälla är påslagen. Be administratören lägga in en nyckel till OpenSubtitles under Administration.');
  }
  if (e.code === 'quota') return t('Dagens gräns hos undertexttjänsten är nådd. Försök igen senare.') + (e.message ? ` (${e.message})` : '');
  if (e.status >= 500) return t('Undertexttjänsterna svarar inte just nu. Försök igen om en stund.');
  return e.message || t('Något gick fel – försök igen.');
}

/**
 * Öppna sökningen för titeln (id = filens id, även en annan version än huvudfilen).
 * title = förifylld fritext (filmens titel, för avsnitt seriens). langs = förvalda språk (annars profilens och sidans).
 * onGot(svar, träff) efter varje lyckad hämtning ({ file, remaining, syncing }); onClose(got) när dialogen stängs.
 */
export async function subSearch(id, { onGot, onClose, title = '', langs } = {}) {
  let got = false;
  const pre = new Set([String(uiLang).toLowerCase()]); // sidans språk först (svenska), sedan profilens – träffarna visas i den ordningen
  if (!langs) try { (await api('/me/playback-prefs', { bg: true }))?.subLangs?.forEach(l => l && pre.add(String(l).toLowerCase())); } catch {}
  for (const l of langs || [uiLang, 'sv', 'en']) pre.add(String(l).toLowerCase());
  const chosen = new Set([...pre].filter(l => /^[a-z]{2}(-[a-z]{2})?$/.test(l)).slice(0, MAX_LANGS));
  const quick = [...new Set([...chosen, ...COMMON])];
  const box = (l) => `<label class="chip" style="cursor:pointer"><input type="checkbox" data-l="${esc(l)}"${chosen.has(l) ? ' checked' : ''}> ${esc(langName(l))}</label>`;
  const h = openDialog({ title: t('Sök undertexter'), size: 'wide', body: `<fieldset class="sslangs" style="border:0;padding:0;margin:0 0 8px"><legend class="muted small">${t('Språk (högst {n})', { n: MAX_LANGS })}</legend>
      <div class="row" id="ssl" style="flex-wrap:wrap;gap:6px">${quick.map(box).join('')}</div>
      <div class="row" style="gap:8px;margin-top:6px;align-items:center"><label for="ssmore" class="muted small">${t('Fler språk')}</label>
        <select id="ssmore" style="width:auto;flex:0 1 auto"><option value="">${t('Välj…')}</option>${MORE.filter(l => !quick.includes(l)).map(l => `<option value="${esc(l)}">${esc(langName(l))}</option>`).join('')}</select>
        <label class="small"><input type="checkbox" id="ssall"> ${t('Alla språk')}</label></div></fieldset>
    <form id="ssf" class="row" style="gap:8px;margin-bottom:8px"><label for="ssq" class="sr-only">${t('Sök med annan titel')}</label>
      <input id="ssq" style="flex:1" placeholder="${t('Sök med annan titel')}" value="${esc(title)}" maxlength="120"><button class="primary small" type="submit">${t('Sök')}</button></form>
    <p class="muted" id="ssm" aria-live="polite"></p><div id="ssx" class="row" style="gap:8px;flex-wrap:wrap"></div><div id="ssr" class="scrollbox"></div>`,
    onClose: (v) => onClose?.(got, v) });
  const d = h.el;
  const picked = () => $$('#ssl [data-l]', d).filter(b => b.checked).map(b => b.dataset.l);
  // Högst MAX_LANGS: de andra rutorna går inte att kryssa i förrän ett språk tagits bort
  const limit = () => { const n = picked().length, all = $('#ssall', d).checked; $$('#ssl [data-l]', d).forEach(b => { b.disabled = all || (!b.checked && n >= MAX_LANGS); }); };
  $('#ssl', d).onchange = limit;
  $('#ssall', d).onchange = limit;
  $('#ssmore', d).onchange = (e) => {
    const l = e.target.value; if (!l) return;
    e.target.querySelector(`option[value="${l}"]`)?.remove(); e.target.value = '';
    $('#ssl', d).insertAdjacentHTML('beforeend', box(l));
    const b = $(`#ssl [data-l="${l}"]`, d); if (b) b.checked = picked().length < MAX_LANGS;
    limit();
  };
  limit();

  let seq = 0, firstTitle = title.trim();
  async function run() {
    const my = ++seq, all = $('#ssall', d).checked, ls = picked();
    const q = $('#ssq', d).value.trim();
    const p = new URLSearchParams({ lang: all ? 'all' : (ls.length ? ls : ['sv']).join(',') });
    if (q && q !== firstTitle) p.set('q', q);
    $('#ssm', d).textContent = t('Söker undertexter…'); $('#ssr', d).innerHTML = ''; $('#ssx', d).innerHTML = '';
    try {
      const r = await api(`/items/${id}/subsearch?${p}`, { bg: true });
      if (!d.isConnected || my !== seq) return;
      show(sortHits(r || [], all ? [] : ls), all);
    } catch (e) {
      if (!d.isConnected || my !== seq) return;
      $('#ssm', d).textContent = errText(e);
      if (e.status !== 400) retry(all);
    }
  }
  // Inga träffar eller fel: sök på fler språk eller med en annan titel
  function retry(all) {
    $('#ssx', d).innerHTML = `${all ? '' : `<button class="ghost small" id="ssmorel">${t('Sök på fler språk')}</button>`}
      <button class="ghost small" id="ssother">${t('Sök med annan titel')}</button>`;
    if ($('#ssmorel', d)) $('#ssmorel', d).onclick = () => { $('#ssall', d).checked = true; limit(); run(); };
    $('#ssother', d).onclick = () => { const f = $('#ssq', d); f.focus(); f.select(); };
  }
  function show(r, all) {
    $('#ssm', d).textContent = r.length ? t('{rN} träffar – ✓ = exakt matchning mot din fil', { rN: r.length }) : t('Inga träffar.');
    if (!r.length) return retry(all);
    // Högst 60 träffar, men varje källa får synas (OpenSubtitles kan annars fylla hela listan)
    const shown = [], per = {};
    for (const x of r) { const k = x.source || 'opensubtitles'; if (shown.length < 60 && (per[k] = (per[k] || 0) + 1) <= 25) shown.push(x); }
    const notes = (x) => [x.hi ? t('För hörselskadade') : '', x.forced ? t('Tvingad') : '', x.fps ? t('{fps} bilder/s', { fps: Number(x.fps).toLocaleString(uiLang) }) : ''].filter(Boolean).map(esc).join(' · ');
    $('#ssr', d).innerHTML = `<table>${shown.map((x, i) => `<tr><td>${x.hashMatch ? '✓ ' : ''}<b title="${esc(langName(x.lang || ''))}">${esc(x.lang)}</b></td><td><span style="word-break:break-all">${esc(x.name)}</span>${notes(x) ? `<div class="muted small">${notes(x)}</div>` : ''}</td>
      <td class="muted small" style="white-space:nowrap">${esc(x.sourceName || 'OpenSubtitles.com')}</td><td class="muted" style="white-space:nowrap">${x.downloads ? esc(x.downloads) : ''}</td><td class="r"><button class="primary small" data-i="${i}" aria-label="${t('Hämta {name} från {src}', { name: esc(x.name || x.lang), src: esc(x.sourceName || 'OpenSubtitles.com') })}">${t('Hämta')}</button></td></tr>`).join('')}</table>`;
    $$('[data-i]', d).forEach(b => b.onclick = async () => {
      const x = shown[+b.dataset.i]; b.disabled = true; b.textContent = '…';
      try {
        const res = await api(`/items/${id}/subdownload`, { method: 'POST', body: { fileId: x.fileId, lang: x.lang, source: x.source || 'opensubtitles' }, bg: true });
        b.textContent = t('✓ Hämtad'); got = true;
        toast(t('Undertext sparad{v}', { v: res.remaining != null ? ` ${t('– {remaining} nedladdningar kvar idag', { remaining: res.remaining })}` : '' }));
        onGot?.(res, x);
      } catch (e) { b.textContent = t('Fel'); b.disabled = false; toast(errText(e)); }
    });
  }
  $('#ssf', d).onsubmit = (e) => { e.preventDefault(); run(); };
  run();
  return h;
}
