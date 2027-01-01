// Film delad i flera filer (cd1/cd2, disc 1/disc 2 …) blir en film, som Plex "stacking".
// Del 1 är filmens rad: duration = hela filmens längd, och uppspelningen läser delarna i följd (ffmpeg concat).
// Del 2, 3 … pekar på del 1 med stack_of och på filmens huvudrad med version_of – de syns aldrig i listor, och
// framsteg, Min lista och betyg hör till filmen. Igenkänningen av delarna står i partname.js (rena funktioner).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { get, all, run, tx } from './db.js';
import { findStacks } from './partname.js';
import { mergeInto, promoteTo, moveImages } from './versions.js';

/** Raden med sina delar: { ...row, parts: [{ id, path, dur, size, mtime }], size: alla delars storlek } – oförändrad
 *  rad när den inte är del 1 av en delad film */
export function withParts(row) {
  if (!row || row.part !== 1 || row.kind !== 'movie' || row.parts) return row;
  const rest = all('SELECT id, path, part_dur, duration, size, mtime FROM items WHERE stack_of=? ORDER BY part', row.id);
  if (!rest.length) return row;
  const parts = [{ id: row.id, path: row.path, dur: row.part_dur ?? row.duration, size: row.size, mtime: row.mtime },
    ...rest.map(r => ({ id: r.id, path: r.path, dur: r.part_dur ?? r.duration, size: r.size, mtime: r.mtime }))];
  return { ...row, parts, fileSize: row.size, size: parts.reduce((a, p) => a + (p.size || 0), 0) };
}
/** Är raden (med withParts) en film i flera delar? */
export const isStack = (it) => !!(it?.parts && it.parts.length > 1);
/** Var del k börjar i hela filmen (sekunder) */
export const partStarts = (it) => { let t = 0; return (it.parts || []).map(p => { const s = t; t += p.dur || 0; return s; }); };

// ffmpeg läser delarna som en fil (concat). Listan skrivs en gång per uppsättning delar i mappen dir.
const q = (f) => `'${String(f).replace(/'/g, "'\\''")}'`;
export function concatText(it) {
  return 'ffconcat version 1.0\n' + it.parts.map(p => `file ${q(p.path)}\n${p.dur > 0 ? `duration ${(+p.dur).toFixed(3)}\n` : ''}`).join('');
}
export function concatFile(it, dir) {
  const text = concatText(it);
  const f = path.join(dir, `delar-${it.id}-${crypto.createHash('sha1').update(text).digest('hex').slice(0, 10)}.ffconcat`);
  if (!fs.existsSync(f)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f + '.tmp', text); fs.renameSync(f + '.tmp', f); }
  return f;
}
/** ffmpeg-argument för källan: delarna i följd, annars filen. extra = argument före -i (t.ex. -ss). */
export function inputArgs(it, dir, extra = []) {
  return isStack(it) ? ['-protocol_whitelist', 'file,pipe', '-f', 'concat', '-safe', '0', ...extra, '-i', concatFile(it, dir)]
    : ['-protocol_whitelist', 'file,pipe', ...extra, '-i', it.path];
}

/**
 * Slår ihop delade filmer i ett filmbibliotek (anropas av skanningen före groupVersions). Delar som tidigare var egna
 * titlar eller versioner flyttas till filmen: framsteg (positionen räknas om till hela filmen), Min lista, betyg och
 * historik följer med. En film som inte längre är komplett (en del borttagen eller omdöpt) delas upp igen.
 * Ger antalet ändrade rader.
 */
export function groupStacks(lib) {
  if (lib.type !== 'movie' || lib.home_video) return 0;
  const rows = all(`SELECT id, path, duration, part_dur, part, stack_of, version_of FROM items WHERE library_id=? AND kind='movie' AND path IS NOT NULL`, lib.id);
  const byId = new Map(rows.map(r => [r.id, r]));
  const stacks = findStacks(rows.map(r => ({ id: r.id, path: r.path, dur: r.part_dur ?? r.duration })));
  const inStack = new Set(stacks.flatMap(s => s.ids));
  let changed = 0, moves = [];
  tx(() => {
    // Inte längre delar av en komplett film: filens egen längd tillbaka, del 2 … syns igen (groupVersions grupperar om)
    for (const r of rows) {
      if (inStack.has(r.id) || (r.part == null && r.stack_of == null)) continue;
      run('UPDATE items SET part=NULL, stack_of=NULL, duration=COALESCE(part_dur, duration) WHERE id=?', r.id);
      if (r.stack_of != null) run('UPDATE items SET version_of=NULL, meta_done=0 WHERE id=?', r.id);
      changed++;
    }
    for (const s of stacks) {
      const head = byId.get(s.ids[0]);
      const total = s.durs.reduce((a, b) => a + b, 0);
      // Del 2 var filmens huvudrad och del 1 en version av den: del 1 tar över (metadata, framsteg, bilder)
      for (const id of s.ids.slice(1)) {
        const r = byId.get(id);
        if (r.version_of == null && head.version_of === r.id) { moves.push(promoteTo(r.id, head.id)); head.version_of = null; r.version_of = head.id; }
      }
      const main = head.version_of ?? head.id;
      if (head.part !== 1 || head.stack_of != null || (total > 0 && Math.abs((head.duration || 0) - total) > 0.5)) {
        run('UPDATE items SET part=1, stack_of=NULL, duration=? WHERE id=?', total > 0 ? total : head.duration, head.id);
        changed++;
      }
      let offset = 0;
      s.ids.forEach((id, i) => {
        const r = byId.get(id), start = offset;
        offset += s.durs[i];
        if (i === 0 || (r.part === i + 1 && r.stack_of === head.id && r.version_of === main)) return;
        if (r.version_of == null) {
          // Egen titel förut: framsteget i delen blir en position i hela filmen. Sedd del 1 utan något i del 2 blir
          // "fortsätt från del 2" i stället för sedd (förut var del 1 en egen titel som tog slut där)
          if (start > 0) run('UPDATE progress SET position=position+?, duration=? WHERE item_id=? AND watched=0 AND position > 0', start, total || null, r.id);
          if (i === 1 && main === head.id && head.part !== 1) run(`UPDATE progress SET watched=0, position=?, duration=? WHERE item_id=? AND watched=1 AND user_id NOT IN (SELECT user_id FROM progress WHERE item_id=?)`,
            Math.max(0, start - 5), total || null, main, r.id);
          run('UPDATE items SET version_of=? WHERE version_of=?', main, r.id);
          mergeInto(r.id, main);
        }
        run('UPDATE items SET part=?, stack_of=?, version_of=? WHERE id=?', i + 1, head.id, main, r.id);
        changed++;
      });
    }
  });
  moveImages(moves.filter(Boolean));
  if (changed) console.log(`[scan] ${lib.name}: ${changed} delar av filmer slogs ihop eller delades upp`);
  return changed;
}

/** Efter groupVersions: del 2 … pekar på samma huvudrad som del 1 */
export function syncStackMains(lib) {
  run(`UPDATE items SET version_of=(SELECT COALESCE(h.version_of, h.id) FROM items h WHERE h.id=items.stack_of)
    WHERE library_id=? AND stack_of IS NOT NULL AND version_of IS NOT (SELECT COALESCE(h.version_of, h.id) FROM items h WHERE h.id=items.stack_of)`, lib.id);
}

/** Delens rad (för nedladdning av en del): del k (1, 2 …) av filmen, eller null */
export function partRow(it, k) {
  const w = withParts(it);
  const p = isStack(w) ? w.parts[k - 1] : null;
  return p ? get('SELECT * FROM items WHERE id=?', p.id) : null;
}

// ---- undertexter ----
// Undertextfilerna bredvid delarna ("Film.CD01.sv.srt", "Film.CD02.sv.srt") slås ihop: del 2:s repliker flyttas fram
// till där del 2 börjar i filmen. Finns filen bara för del 1 visas den ensam (den täcker då bara del 1).
/** { join: [{ id, mtime, file, start }] } för undertextfilen som slutar på rest (t.ex. ".sv.srt") bredvid del 1, eller {} */
export function stackSubs(it, rest, listDir) {
  if (!isStack(it) || !rest) return {};
  const starts = partStarts(it);
  const join = [];
  it.parts.forEach((p, i) => {
    const dir = path.dirname(p.path), name = path.basename(p.path, path.extname(p.path)) + rest;
    let files = []; try { files = listDir(dir); } catch {}
    if (files.includes(name)) join.push({ id: p.id, mtime: p.mtime, file: path.join(dir, name), start: starts[i] });
  });
  return join.length > 1 && join[0].start === 0 ? { join } : {};
}
const vttT = (x) => x.split(':').reduce((a, v) => a * 60 + parseFloat(v), 0);
const fmtT = (t) => { t = Math.max(0, t); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`; };
/** WebVTT-texterna för delarna som en text: del k:s tider förskjuts med starts[k] sekunder */
export function joinVtt(vtts, starts) {
  const body = vtts.map((v, i) => {
    const b = String(v || '').replace(/^\uFEFF?WEBVTT[^\n]*\n(?:[^\n]+\n)*\n?/, '');
    const off = starts[i] || 0;
    return off ? b.replace(/((?:\d{1,4}:)?\d{2}:\d{2}\.\d{3}) --> ((?:\d{1,4}:)?\d{2}:\d{2}\.\d{3})/g, (_, a, c) => `${fmtT(vttT(a) + off)} --> ${fmtT(vttT(c) + off)}`) : b;
  }).map(b => b.trim()).filter(Boolean);
  return 'WEBVTT\n\n' + body.join('\n\n') + '\n';
}
