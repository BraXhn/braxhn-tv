// Film delad i flera filer (cd1/cd2): igenkänningen (server/partname.js), sammanslagningen av undertexter och valet av
// standardversion (server/versions.js). Bara rena funktioner – uppspelningen över skarven testas i test/stacks-play.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-stacks-');
const { splitPart, partOf, findStacks, PART_MAX } = await import('../server/partname.js');
const { parseMovie } = await import('../server/parse.js');
const ver = await import('../server/versions.js');
const { joinVtt, concatText, partStarts } = await import('../server/stacks.js');

const D = '/data/barn/Shrek.Trilogy.SWEDISH.DVDRip.XviD-BaZZe/Shrek.3.2007.SWEDISH.DVDRip.XviD-BaZZe';
const CD1 = `${D}/Shrek.3.2007.SWEDISH.DVDRip.XviD-BaZZe.CD01.avi`, CD2 = `${D}/Shrek.3.2007.SWEDISH.DVDRip.XviD-BaZZe.CD02.avi`;

test('delmarkeringar som känns igen (svenska och engelska)', () => {
  const cases = [
    ['Film (2001) cd1', 1], ['Film (2001) - CD2', 2], ['Film.2001.CD01', 1], ['Film.2001.cd02.XviD', 2], ['Film (2001) disc 1', 1],
    ['Film (2001) Disk2', 2], ['Film.DVD1', 1], ['Film (2001) part1', 1], ['Film (2001) - Part 2', 2], ['Film.pt.2', 2],
    ['Film (2001) del 1', 1], ['Film (2001) - Del 2', 2], ['Film (2001) [cd1]', 1], ['cd1', 1], ['Disc 2', 2]
  ];
  for (const [name, part] of cases) assert.equal(splitPart(name)?.part, part, name);
});

test('falska träffar: siffror i titeln är inga delar', () => {
  for (const name of ['Shrek 2', 'Rocky 3 (1982)', 'Del Toro (2010)', 'The Godfather Part II', 'Toy Story 4', 'Ocean\'s 11', 'Apollo 13',
    'Delta Force 2', 'Discovery 1', 'Cdur 1', 'Partition 2', 'Film cd10', 'Film (2001) cd0', 'Ptolemy 2', 'Mästerdetektiven Blomkvist 2'])
    assert.equal(splitPart(name), null, name);
});

test('partOf: samma nyckel för delarna av samma film, olika för olika filmer', () => {
  assert.equal(partOf(CD1).key, partOf(CD2).key);
  assert.deepEqual([partOf(CD1).part, partOf(CD2).part], [1, 2]);
  assert.notEqual(partOf('/m/A (2001) cd1.avi').key, partOf('/m/B (2001) cd2.avi').key);
  assert.notEqual(partOf('/m/A (2001) cd1.avi').key, partOf('/n/A (2001) cd2.avi').key, 'annan mapp');
  assert.notEqual(partOf('/m/A (2001) cd1.avi').key, partOf('/m/A (2001) cd2.mkv').key, 'annan filtyp');
  assert.notEqual(partOf('/m/A (2001) cd1.avi').key, partOf('/m/A (2001) disc2.avi').key, 'annat slags markering');
  assert.equal(partOf('/m/A (2001) disk1.avi').key, partOf('/m/A (2001) disc2.avi').key, 'disk och disc är samma sak');
  assert.equal(partOf('/m/Shrek 3.mkv'), null);
});

test('findStacks: kompletta delade filmer, inte ofullständiga eller hela filmer med samma namn', () => {
  const r = (id, p, dur = 2700) => ({ id, path: p, dur });
  assert.deepEqual(findStacks([r(1, CD1), r(2, CD2), r(3, '/data/barn/PACK/Shrek 1-4/Shrek 3.mkv', 5500)]), [{ ids: [1, 2], durs: [2700, 2700] }]);
  assert.deepEqual(findStacks([r(2, CD2), r(1, CD1)]).map(s => s.ids), [[1, 2]], 'ordningen efter delens nummer');
  assert.deepEqual(findStacks([r(1, '/m/A cd1.avi'), r(2, '/m/A cd2.avi'), r(3, '/m/A cd3.avi')]).map(s => s.ids), [[1, 2, 3]]);
  assert.deepEqual(findStacks([r(1, CD1)]), [], 'bara del 1');
  assert.deepEqual(findStacks([r(1, '/m/A cd1.avi'), r(3, '/m/A cd3.avi')]), [], 'lucka');
  assert.deepEqual(findStacks([r(2, '/m/A cd2.avi'), r(3, '/m/A cd3.avi')]), [], 'del 1 saknas');
  // Harry Potter och dödsrelikerna del 1 och del 2: två hela filmer
  assert.deepEqual(findStacks([r(1, '/m/HP/Harry Potter Part 1.mkv', 146 * 60), r(2, '/m/HP/Harry Potter Part 2.mkv', 130 * 60)]), []);
  assert.deepEqual(findStacks([r(1, '/m/HP/Harry Potter del 1 (2010).mkv', 3000), r(2, '/m/HP/Harry Potter del 2 (2011).mkv', 3000)]), [], 'olika årtal');
  assert.deepEqual(findStacks([r(1, '/m/A part1.mkv', 4.5 * 3600), r(2, '/m/A part2.mkv', 3600)]), [], 'över fem timmar');
  assert.equal(findStacks([r(1, '/m/A cd1.avi', PART_MAX - 1), r(2, '/m/A cd2.avi', PART_MAX + 600)]).length, 1, 'en lång del räcker inte för att avvisa');
  assert.equal(findStacks([r(1, '/m/A cd1.avi', 0), r(2, '/m/A cd2.avi', 0)]).length, 1, 'okänd längd');
});

// Anton 2027-01-02: "50 Prinsessan Och Grodan 2009 [1].avi" och "[2].avi" låg som två versioner
const DISNEY = '/data/barn/Walt Disney Klassiker MegaPack 1937 - 2014';
test('findStacks: "[1]" och "[2]" sist i namnet är delar när båda är högst en timme', () => {
  const r = (id, name, dur) => ({ id, path: `${DISNEY}/${name}`, dur });
  const pair = (title, a, b) => findStacks([r(1, `${title} [1].avi`, a), r(2, `${title} [2].avi`, b)]).map(s => s.ids);
  assert.deepEqual(pair('50 Prinsessan Och Grodan 2009', 2900, 2850), [[1, 2]]);
  assert.deepEqual(pair('32 Lejonkungen 1994', 2700, 2400), [[1, 2]]);
  assert.deepEqual(pair('04 Dumbo 1941', 3840, 3840), [], 'två hela kopior av en kort film');
  assert.deepEqual(pair('50 Prinsessan Och Grodan 2009', 5820, 5820), [], 'två hela kopior');
  assert.deepEqual(pair('50 Prinsessan Och Grodan 2009', 2900, 0), [], 'okänd längd');
  assert.deepEqual(findStacks([r(2, 'A 2009 [2].avi', 2900)]), [], 'ensam');
  assert.deepEqual(findStacks([r(1, 'A 2009 (1).avi', 2900), r(2, 'A 2009 (2).avi', 2900)]), [], 'vanlig parentes är en kopia');
  assert.equal(partOf(`${DISNEY}/A 2009 [2].avi`), null, 'en ensam "[2]" räknas som hel film');
  assert.equal(ver.versionLabel({ path: `${DISNEY}/A 2009 [1].avi`, width: 720, height: 400, parts: [{}, {}] }), '400p');
});

test('migrateStacks: "[1]" och "[2]" som redan ligger som versioner blir en film, och delas inte upp igen', async () => {
  const { run, get, all, setSetting } = await import('../server/db.js');
  const { migrateStacks } = await import('../server/scanner.js');
  const lib = +run(`INSERT INTO libraries(name, type, path) VALUES ('Barn', 'movie', ?)`, DISNEY).lastInsertRowid;
  const add = (n, dur, main) => +run(`INSERT INTO items(library_id, kind, title, year, path, duration, part_dur, version_of, added) VALUES (?, 'movie', '50 Prinsessan och Grodan', 2009, ?, ?, ?, ?, 1)`,
    lib, `${DISNEY}/50 Prinsessan Och Grodan 2009 [${n}].avi`, dur, dur, main).lastInsertRowid;
  // Del 2 var huvudraden och del 1 en version av den
  const two = add(2, 2850, null), one = add(1, 2900, two);
  setSetting('stacks_migrated', '1');
  assert.ok(migrateStacks() > 0);
  const rows = all('SELECT id, part, stack_of, version_of, duration FROM items WHERE library_id=? ORDER BY part', lib).map(x => ({ ...x }));
  assert.deepEqual(rows, [{ id: one, part: 1, stack_of: null, version_of: null, duration: 5750 }, { id: two, part: 2, stack_of: one, version_of: one, duration: 2850 }]);
  assert.equal(ver.versionsOf(get('SELECT * FROM items WHERE id=?', one)).length, 1, 'en version');
  assert.equal(migrateStacks(), 0, 'körs bara en gång');
  const { groupStacks } = await import('../server/stacks.js');
  for (let i = 0; i < 2; i++) assert.equal(groupStacks(get('SELECT * FROM libraries WHERE id=?', lib)), 0, 'nästa skanning ändrar inget');
  assert.equal(get('SELECT stack_of s FROM items WHERE id=?', two).s, one);
});

test('parseMovie: delmarkeringen tas bort ur titeln, del 2 … får "(del N)"', () => {
  assert.deepEqual(parseMovie(CD1), { title: 'Shrek 3', year: 2007, part: 1 });
  assert.equal(parseMovie(CD2).title, 'Shrek 3 (del 2)');
  assert.equal(parseMovie(CD2).part, 2);
  assert.deepEqual(parseMovie('/m/Film (2001)/cd1.avi'), { title: 'Film', year: 2001, part: 1 });
  assert.equal(parseMovie('/m/Rocky 3 (1982).mkv').part, undefined);
  assert.equal(parseMovie('/m/Harry Potter och dödsrelikerna del 1 (2010).mkv').title, 'Harry Potter och dödsrelikerna del 1');
});

test('joinVtt: del 2:s repliker flyttas till där del 2 börjar', () => {
  const a = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHej\n';
  const b = 'WEBVTT\n\n00:00:03.500 --> 00:00:04.000\nDå\n\n01:00:00.000 --> 01:00:01.000\nSlut\n';
  assert.equal(joinVtt([a, b], [0, 2700]), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHej\n\n00:45:03.500 --> 00:45:04.000\nDå\n\n01:45:00.000 --> 01:45:01.000\nSlut\n');
});

test('concat-listan och var delarna börjar', () => {
  const it = { id: 7, parts: [{ path: "/m/It's cd1.avi", dur: 2700 }, { path: '/m/cd2.avi', dur: 2650.5 }] };
  assert.equal(concatText(it), "ffconcat version 1.0\nfile '/m/It'\\''s cd1.avi'\nduration 2700.000\nfile '/m/cd2.avi'\nduration 2650.500\n");
  assert.deepEqual(partStarts(it), [0, 2700]);
});

// ---- standardversionen ----
const row = (id, o) => ({ id, path: `/m/${id}.mkv`, width: 1920, height: 1080, size: 4e9, duration: 5520, version_of: id === 1 ? null : 1, ...o });

test('en hel fil går före en ensam del (Shrek 2 visade 46 min)', () => {
  const lone = row(1, { path: CD1, duration: 2760, width: 720, height: 576, size: 7e8 });
  const whole = row(2, { path: '/data/barn/PACK/Shrek 1-4/Shrek 2.mkv', duration: 5520, width: 720, height: 400, size: 1.4e9 });
  assert.equal(ver.defaultVersion([lone, whole]).id, 2);
  assert.equal(ver.defaultVersion([lone, whole], 93).id, 2);
  const list = ver.versionList([lone, whole], 'sv', 93);
  assert.deepEqual(list.map(v => [v.complete, v.part ?? null, v.duration]), [[false, 1, 2760], [true, null, 5520]]);
  assert.equal(list[1].file, 'Shrek 2.mkv');
  assert.equal(list[1].folder, 'Shrek 1-4');
});

test('en sammanslagen delad film är hel och räknas som en version', () => {
  const stack = row(1, { path: CD1, duration: 5500, width: 720, height: 576, parts: [{ path: CD1, dur: 2750 }, { path: CD2, dur: 2750 }] });
  const whole = row(2, { duration: 5520, width: 720, height: 400 });
  assert.equal(ver.isComplete(stack, 93), true);
  assert.equal(ver.versionList([stack, whole])[0].parts, 2);
  assert.equal(ver.defaultVersion([stack, whole]).id, 1, 'samma längd: högst upplösning');
});

test('närmast filmens längd, sedan högst upplösning, sedan störst fil', () => {
  const trasig = row(1, { width: 3840, height: 2160, duration: 1800 }); // 4K men bara en halvtimme
  const hd = row(2, { duration: 5500 }), hd2 = row(3, { duration: 5510, size: 8e9 });
  assert.equal(ver.defaultVersion([trasig, hd, hd2], 92).id, 3, 'den trasiga 4K-filen väljs inte; större fil vinner');
  // Förlängd version (20 min längre) och bioversion: bioversionen ligger närmast TMDB:s längd
  const bio = row(4, { duration: 92 * 60, width: 1280, height: 720 }), ext = row(5, { duration: 112 * 60 });
  assert.equal(ver.defaultVersion([bio, ext], 92).id, 4);
  // Utan TMDB-längd: liten skillnad i längd avgör inte, upplösningen gör det
  const a = row(6, { duration: 5400, width: 1280, height: 720 }), b = row(7, { duration: 5350, width: 3840, height: 2160 });
  assert.equal(ver.defaultVersion([a, b]).id, 7);
});

test('chooseVersion hoppar över ensamma delar även när de kan spelas direkt', () => {
  const lone = row(1, { path: CD1, duration: 2760 }), whole = row(2, { duration: 5520, width: 1280, height: 720 });
  const decide = (r) => ({ mode: r.id === 1 ? 'direct' : 'transcode' });
  assert.equal(ver.chooseVersion([lone, whole], {}, decide, null, 92).id, 2);
  // Bara delar: välj ändå något
  assert.equal(ver.chooseVersion([lone, row(3, { path: CD2, duration: 2700 })], {}, decide).id, 1);
  // Den hela som kan spelas direkt går före den hela som måste kodas om
  const stack = row(4, { duration: 5500, parts: [{}, {}] });
  assert.equal(ver.chooseVersion([stack, row(5, { duration: 5520 })], {}, (r) => ({ mode: r.parts ? 'transcode' : 'direct' }), null, 92).id, 5);
});
