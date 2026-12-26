// Undertexter som tillkommer under uppspelningen: servern hämtar en från OpenSubtitles när profilens förval vill visa
// en undertext som saknas (subsFetching i /playback, server/autosubs.js), eller användaren hämtar en med "Sök undertext…"
// under ⚙ (subsearch.js). Spelaren frågar GET /api/items/:id/subfetch med lagom intervall, lägger till de nya spåren i
// listan och slår på den nya undertexten. En undertext som inte var en exakt träff synkas mot ljudet av servern – raden
// under ⚙ (player/subsync.js) följer den synken.
import { $, api, esc, t } from '../core.js';
import { P } from './video.js';
import { setSubs } from './subs.js';
import { langName, subLabel } from '../ui/tracklabel.js';

const idOf = (cur) => cur.pb?.version ?? cur.it.id;
const keyOf = (s) => s?.key || s?.id;
const sameLang = (a, b) => !!a && !!b && String(a).toLowerCase().split(/[-_]/)[0] === String(b).toLowerCase().split(/[-_]/)[0];

/** Ny lista med textundertexter från servern: pb.subtitles och it.subtitles byts ut, valen följer med (id kan ha
 *  ändrats). pick(sub) väljer bland de nya spåren vilket som ska slås på. Returnerar de nya spåren. */
export function applySubs(cur, list, pick = null, seen = null) {
  if (!cur.pb || P !== cur) return [];
  const old = cur.pb.subtitles || [];
  const was = (id) => keyOf(old.find(s => s.id === id));
  const k1 = cur.sub ? was(cur.sub) : null, k2 = cur.sub2 ? was(cur.sub2) : null;
  const known = seen || new Set(old.map(keyOf));
  const added = list.filter(s => !known.has(keyOf(s)));
  cur.pb.subtitles = list;
  // Inbäddade spår (även bildundertexter) har fasta id – filerna tas från den nya listan
  cur.it.subtitles = [...cur.it.subtitles.filter(s => s.bitmap || s.source === 'embedded'), ...list.filter(s => s.source !== 'embedded')];
  const idOfKey = (k) => k && (list.find(s => keyOf(s) === k)?.id ?? cur.it.subtitles.find(s => s.id === k)?.id ?? '');
  if (k1) cur.sub = idOfKey(k1) || '';
  if (k2) cur.sub2 = idOfKey(k2) || '';
  const chosen = pick && added.find(pick);
  if (chosen) { cur.sub = chosen.id; cur.offset = 0; }
  const ps = $('#ps', cur.el);
  if (ps) {
    ps.innerHTML = `<option value="">${esc(t('Inga undertexter'))}</option>` + cur.it.subtitles.map(s => `<option value="${esc(s.id)}">${esc(subLabel(s))}</option>`).join('');
    ps.value = cur.sub;
  }
  setSubs();
  return added;
}

const freshList = async (cur) => api(`/items/${idOf(cur)}/subfetch`, { bg: true });
/** Raden överst i bilden ("Hämtar undertext …") */
function note(cur, text, ms = 0) {
  const box = $('.pnotes', cur.el); if (!box) return;
  let el = $('#psubfetch', box);
  if (!text) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'psubfetch'; el.className = 'subfetch'; el.setAttribute('role', 'status'); box.append(el); }
  el.textContent = text;
  clearTimeout(el._t);
  if (ms) el._t = setTimeout(() => el.remove(), ms);
}

/** Servern hämtar undertext på langs: visa det och lägg till spåret när det finns */
export function follow(cur, langs) {
  if (!langs?.length || cur.subFetch) return;
  // Spåren när hämtningen började (en omstart av strömmen kan ge en pb som redan har den nya undertexten)
  const g = cur.subFetch = { langs: [...langs], t0: Date.now(), timer: null, seen: new Set((cur.pb?.subtitles || []).map(keyOf)) };
  const name = langs.map(l => langName(l)).join(', ');
  note(cur, t('Hämtar undertext ({lang}) …', { lang: name }));
  const live = () => P === cur && cur.subFetch === g;
  // Förvalet ville visa en hel undertext på språket: slå på den om ingen annan valts (en tvingad räknas inte)
  const pickable = () => !cur.sub || cur.pb?.subtitles?.find(s => s.id === cur.sub)?.forced;
  const poll = async () => {
    if (!live()) return;
    let r = null;
    try { r = await freshList(cur); } catch {}
    if (!live()) return;
    if (r) {
      const want = pickable();
      const added = applySubs(cur, r.subtitles || [], (s) => want && g.langs.some(l => sameLang(s.lang, l)) && !s.forced, g.seen);
      const got = added.find(s => g.langs.some(l => sameLang(s.lang, l)));
      if (got) {
        const syncing = got.fetched && !got.fetched.exact;
        note(cur, syncing ? t('Undertexten är tillagd – den synkas mot ljudet') : t('Undertexten är tillagd'), 6000);
        cur.subFetch = null;
        return;
      }
      if (!(r.fetching || []).some(l => g.langs.includes(l))) {
        note(cur, t('Hittade ingen undertext ({lang})', { lang: name }), 6000);
        cur.subFetch = null;
        return;
      }
    }
    if (Date.now() - g.t0 > 10 * 60e3) { note(cur, ''); cur.subFetch = null; return; }
    g.timer = setTimeout(poll, Date.now() - g.t0 < 60e3 ? 3000 : 10000);
  };
  g.timer = setTimeout(poll, 2000);
}

/** "Sök undertext…" hämtade en fil (svaret från /subdownload): lägg till och slå på den */
export async function gotManual(cur, res) {
  let r = null;
  try { r = await freshList(cur); } catch { return; }
  if (P !== cur) return;
  applySubs(cur, r.subtitles || [], (s) => s.key === 'downloaded:' + res.file);
}
