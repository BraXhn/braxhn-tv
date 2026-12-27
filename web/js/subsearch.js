// @lazy – laddas vid klick: titelsidans "Sök undertexter online" (views/item.js) och "Sök undertext…" under ⚙ i
// webbspelaren (player/video.js). Söker på OpenSubtitles.com och reserverna Subdl och Podnapisi (GET
// /api/items/:id/subsearch – träffarna märks med källan, OpenSubtitles först) och hämtar vald undertext via servern
// (POST /api/items/:id/subdownload med källan – servern synkar den mot ljudet direkt om profilen valt "Synka automatiskt").
// Importerar bara core.js och ui/dialog.js.
import { $, $$, api, esc, toast, toastErr, t } from './core.js';
import { openDialog } from './ui/dialog.js';

/**
 * Öppna sökningen för titeln (id = filens id, även en annan version än huvudfilen).
 * onGot(svar, träff) efter varje lyckad hämtning ({ file, remaining, syncing }); onClose(got) när dialogen stängs.
 */
export async function subSearch(id, { onGot, onClose } = {}) {
  let got = false;
  const h = openDialog({ title: t('Sök undertexter'), body: `<p class="muted" id="ssm" aria-live="polite">${t('Söker undertexter…')}</p><div id="ssr" class="scrollbox"></div>`,
    onClose: (v) => onClose?.(got, v) });
  const d = h.el;
  try {
    const r = await api(`/items/${id}/subsearch`, { bg: true });
    if (!d.isConnected) return h;
    $('#ssm', d).textContent = r.length ? t('{rN} träffar – ✓ = exakt matchning mot din fil', { rN: r.length }) : t('Inga träffar.');
    // Högst 40 träffar, men varje källa får synas (OpenSubtitles kan annars fylla hela listan)
    const shown = [], per = {};
    for (const x of r) { const k = x.source || 'opensubtitles'; if (shown.length < 60 && (per[k] = (per[k] || 0) + 1) <= 25) shown.push(x); }
    $('#ssr', d).innerHTML = `<table>${shown.map((x, i) => `<tr><td>${x.hashMatch ? '✓ ' : ''}<b>${esc(x.lang)}</b></td><td style="word-break:break-all">${esc(x.name)}${x.hi ? ' <span class="muted">(HI)</span>' : ''}</td>
      <td class="muted small">${esc(x.sourceName || 'OpenSubtitles.com')}</td><td class="muted">${x.downloads ? esc(x.downloads) : ''}</td><td class="r"><button class="primary small" data-i="${i}" aria-label="${t('Hämta {name} från {src}', { name: esc(x.name || x.lang), src: esc(x.sourceName || 'OpenSubtitles.com') })}">${t('Hämta')}</button></td></tr>`).join('')}</table>`;
    $$('[data-i]', d).forEach(b => b.onclick = async () => {
      const x = shown[+b.dataset.i]; b.disabled = true; b.textContent = '…';
      try {
        const res = await api(`/items/${id}/subdownload`, { method: 'POST', body: { fileId: x.fileId, lang: x.lang, source: x.source || 'opensubtitles' }, bg: true });
        b.textContent = t('✓ Hämtad'); got = true;
        toast(t('Undertext sparad{v}', { v: res.remaining != null ? ` ${t('– {remaining} nedladdningar kvar idag', { remaining: res.remaining })}` : '' }));
        onGot?.(res, x);
      } catch (e) { b.textContent = t('Fel'); toastErr(e); }
    });
  } catch (e) { if ($('#ssm', d)) $('#ssm', d).textContent = e.message; }
  return h;
}
