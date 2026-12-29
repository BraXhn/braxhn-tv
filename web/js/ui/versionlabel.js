// Texten för en version i titelsidans val (views/item.js): "1080p · 1 h 32 min · 2 delar · Shrek 3.mkv".
// v = en post ur /api/items/:id versions (server/versions.js versionList).
import { t, tn, fmtDur, fmtSize } from '../core.js';

const short = (s, n = 32) => s && s.length > n ? s.slice(0, n - 1) + '…' : s || '';
export function versionText(v) {
  const bits = [v.label, v.duration ? fmtDur(v.duration) : ''];
  if (v.parts > 1) bits.push(tn(v.parts, '{n} del', '{n} delar'));
  else if (v.part) bits.push(t('bara del {n}', { n: v.part }));
  else if (v.complete === false) bits.push(t('kortare än filmen'));
  if (v.size) bits.push(fmtSize(v.size));
  if (v.file) bits.push(short(v.file));
  return bits.filter(Boolean).join(' · ');
}
