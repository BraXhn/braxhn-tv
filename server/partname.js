// Film delad i flera filer ("Film (2001) cd1.avi" + "cd2.avi", "Film.CD01.avi", "Film disc 1.mkv", "Film del 2.mkv").
// Rena funktioner utan databas: parse.js tar bort delmarkeringen ur titeln och stacks.js slår ihop delarna till en film.
// Delmarkeringen måste stå som cd/disc/disk/dvd/part/pt/del + siffra, med avgränsare före och efter. "Shrek 2", "Rocky 3",
// "Del Toro" och "Part II" är därför aldrig delar.
import path from 'node:path';

// Ordet före siffran. Sista träffen i namnet gäller ("Film.Part.1.CD1" → cd1).
const MARK = /(^|[\s._\-[(])(cd|disc|disk|dvd|part|pt|del)[\s._-]?(0?[1-9])(?=$|[\s._)\]-])/gi;
const WORD = { disk: 'disc' };

/** Delmarkeringen i ett filnamn utan filändelse: { before, after, word, part } eller null */
export function splitPart(base) {
  const s = String(base || '');
  let m, last = null;
  MARK.lastIndex = 0;
  while ((m = MARK.exec(s))) last = m;
  if (!last) return null;
  const start = last.index + last[1].length;
  const before = s.slice(0, start).replace(/[\s._\-[(]+$/, '');
  const after = s.slice(start + last[0].length - last[1].length).replace(/^[\s._)\]-]+/, '');
  // Ensam markering ("cd1.avi", "Disc 2.mkv"): namnet säger inget om filmen, men filen kan ändå vara en del
  const word = last[2].toLowerCase();
  return { before, after, word: WORD[word] || word, part: +last[3] };
}

// Bara en siffra i hakparentes sist i namnet ("Prinsessan Och Grodan 2009 [1].avi"). Den kan lika gärna betyda kopia
// nummer två, så den räknas som en del först när findStacks har sett båda filerna och deras längd.
const BRACKET = /^(.*\S)\s*\[([1-9])\]$/;
/** Namnet utan siffran i hakparentes: { before, part } eller null */
export function splitBracket(base) {
  const m = BRACKET.exec(String(base || '').trim());
  return m ? { before: m[1], after: '', word: '[]', part: +m[2] } : null;
}

/** Delen som filen är: { key, part } eller null. key är lika för alla delar av samma film (samma mapp, samma namn
 *  utom siffran, samma ändelse). bracket = true tar även med "[1]", "[2]" (ger weak: true). */
export function partOf(file, bracket = false) {
  const ext = path.extname(file || '');
  const base = path.basename(file || '', ext);
  const sp = splitPart(base) || (bracket ? splitBracket(base) : null);
  if (!sp) return null;
  const norm = (x) => x.normalize('NFC').toLowerCase().replace(/[\s._-]+/g, ' ').trim();
  return { key: [path.dirname(file), norm(sp.before), sp.word, norm(sp.after), ext.toLowerCase()].join('\u0000'), part: sp.part,
    ...(sp.word === '[]' ? { weak: true } : {}) };
}

// Två hela filmer med samma namn och "Part 1"/"Part 2" (t.ex. Harry Potter och dödsrelikerna) är inte en delad film:
// delar av en film på flera skivor är sällan över 100 minuter var, och hela filmen sällan över fem timmar.
export const PART_MAX = 100 * 60, STACK_MAX = 5 * 3600;
// "[1]" och "[2]": varje fil måste ha känd längd och vara högst en timme. Då slås två hela kopior av en kort film
// (Dumbo är 64 minuter) aldrig ihop.
export const BRACKET_MAX = 60 * 60;

/**
 * Delade filmer bland filerna. rows = [{ id, path, dur }] (dur = filens egen längd i sekunder, 0 = okänd).
 * Ger [{ ids: [del 1, del 2, …], durs: [...] }] för varje komplett film: minst två delar, numrerade 1, 2, 3 … utan
 * luckor och utan dubbletter. Ofullständiga delar (bara cd1, eller cd1 och cd3) blir ingen film.
 */
export function findStacks(rows) {
  const groups = new Map();
  for (const r of rows) {
    const p = partOf(r.path, true);
    if (!p) continue;
    const g = groups.get(p.key);
    g ? g.push({ ...r, part: p.part, weak: p.weak }) : groups.set(p.key, [{ ...r, part: p.part, weak: p.weak }]);
  }
  const out = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.part - b.part || a.id - b.id);
    if (!g.every((r, i) => r.part === i + 1)) continue;
    const durs = g.map(r => +r.dur > 0 ? +r.dur : 0);
    if (durs.every(d => d >= PART_MAX)) continue;
    if (g[0].weak && !durs.every(d => d > 0 && d <= BRACKET_MAX)) continue;
    if (durs.reduce((a, b) => a + b, 0) > STACK_MAX) continue;
    out.push({ ids: g.map(r => r.id), durs });
  }
  return out;
}
