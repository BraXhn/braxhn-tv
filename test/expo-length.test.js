// Expo-appens speltid före start (apps/expo/src/lengthcore.ts, visas i screens/Item.tsx): speltid, tid kvar, sluttid,
// seriens säsonger, avsnitt och avsnittslängd – på svenska och engelska och med samma längdregler som webben
// (web/js/core.js fmtDur, lenOf, leftOf). Fälten runtime/episodeRuntime: docs/api.md, test/runtime.test.js.
// Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.TZ = 'Europe/Stockholm'; // som i Dockerfile – sommartid/vintertid i endClock-fallen

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
let c, I, web;
if (!skip) {
  // Lastaren först: lengthcore.ts importerar i18n.ts utan filändelse (som Metro)
  const { register } = await import('node:module');
  register('./helpers/expo-loader.mjs', import.meta.url);
  I = await import('../apps/expo/src/i18n.ts');
  c = await import('../apps/expo/src/lengthcore.ts');
  web = await import('../web/js/core.js');
}
const at = (h, m) => new Date(2026, 10, 30, h, m).getTime();

test('fmtDur, lenOf och leftOf: samma som webben, runtime före duration', { skip }, () => {
  for (const s of [0, null, 30, 59, 60, 89, 2700, 3599, 3600, 6720, 7200, 7230, 36000]) assert.equal(c.fmtDur(s), web.fmtDur(s), String(s));
  assert.equal(c.fmtDur(6720), '1 h 52 min'); assert.equal(c.fmtDur(7200), '2 h'); assert.equal(c.fmtDur(2700), '45 min');
  const cases = [
    { runtime: 6720, duration: 6719.6, position: 6720 - 38 * 60 },
    { duration: 2640, position: 600 },
    { runtime: 2640, position: 60 },              // under 2 min: inte påbörjad
    { runtime: 2640, position: 1200, watched: true },
    { runtime: 300, position: 90 },               // kort klipp: en fjärdedel räcker
    { runtime: 2640, position: 3000 },            // efter slutet
    {}, null,
  ];
  for (const it of cases) {
    assert.equal(c.lenOf(it), web.lenOf(it), JSON.stringify(it));
    assert.equal(c.leftOf(it), web.leftOf(it), JSON.stringify(it));
  }
  assert.equal(c.lenOf(cases[0]), 6720, 'runtime (filen/TMDB) går före duration');
  assert.equal(c.leftOf(cases[0]), 38 * 60);
});

test('whenLine: tid kvar och sluttid för en påbörjad titel, annars sluttid om man börjar nu', { skip }, (t) => {
  t.after(() => I.setLangChoice(''));
  I.setLangChoice('sv');
  const now = at(21, 9);
  assert.equal(c.whenLine({ runtime: 6720, position: 6720 - 38 * 60 }, now), '38 min kvar · slutar 21:47');
  assert.equal(c.whenLine({ runtime: 6720 }, now), 'Slutar 23:01 om du börjar nu');
  assert.equal(c.whenLine({ runtime: 6720, watched: true, position: 0 }, now), '', 'sedd: ingen sluttid');
  assert.equal(c.whenLine({}, now), '', 'okänd längd: inget');
  assert.equal(c.whenLine({ runtime: 3 * 3600 }, at(23, 30)), 'Slutar i morgon 02:30 om du börjar nu', 'över midnatt');
  assert.equal(c.whenLine({ runtime: 3720, position: 0 }, at(23, 30)), 'Slutar i morgon 00:32 om du börjar nu');
  assert.equal(c.whenLine({ runtime: 6720, position: 6720 - 62 * 60 }, at(23, 30)), '1 h 2 min kvar · slutar i morgon 00:32');
  assert.equal(c.whenLine({ runtime: 1800 }, at(23, 29)), 'Slutar 23:59 om du börjar nu', 'före midnatt: ingen dag');
  I.setLangChoice('en');
  assert.equal(c.whenLine({ runtime: 6720, position: 6720 - 38 * 60 }, now), '38 min left · ends 21:47');
  assert.equal(c.whenLine({ runtime: 6720 }, now), 'Ends 23:01 if you start now');
  assert.equal(c.whenLine({ runtime: 6720, position: 6720 - 62 * 60 }, at(23, 30)), '1 h 2 min left · ends tomorrow at 00:32');
  assert.equal(c.whenLine({ runtime: 3720 }, at(23, 30)), 'Ends tomorrow at 00:32 if you start now');
});

test('endClock: "i morgon" efter midnatt, i kalenderdagar – samma som webben, också över sommartid/vintertid', { skip }, (t) => {
  t.after(() => I.setLangChoice(''));
  I.setLangChoice('sv');
  const d = (y, mo, da, h, mi) => new Date(y, mo - 1, da, h, mi).getTime();
  const cases = [
    [d(2026, 11, 30, 23, 30), 62 * 60, 'i morgon 00:32'],
    [d(2026, 11, 30, 21, 9), 38 * 60, '21:47'],
    [d(2026, 11, 30, 23, 30), 20, '23:30'],
    [d(2026, 12, 31, 23, 50), 30 * 60, 'i morgon 00:20'],            // årsskifte
    [d(2026, 2, 28, 23, 0), 2 * 3600, 'i morgon 01:00'],             // månadsskifte
    [d(2026, 10, 25, 1, 30), 62 * 60, '02:32'],                      // vintertid samma natt: ingen ny dag
    [d(2026, 10, 24, 23, 30), 4 * 3600, 'i morgon 02:30'],           // över midnatt och vintertid (25 h-dygnet)
    [d(2026, 3, 28, 23, 30), 3 * 3600, 'i morgon 03:30'],            // över midnatt och sommartid (23 h-dygnet)
    [d(2026, 3, 29, 1, 30), 62 * 60, '03:32'],
  ];
  for (const [now, s, want] of cases) {
    assert.equal(c.endClock(now + s * 1000, now), want, `${new Date(now).toString()} + ${s} s`);
    assert.equal(web.endClock(now + s * 1000, now), want, `webben: ${new Date(now).toString()} + ${s} s`);
  }
  I.setLangChoice('en');
  assert.equal(c.endClock(cases[0][0] + cases[0][1] * 1000, cases[0][0]), 'tomorrow at 00:32');
});

test('showFacts och episodeLine: säsonger, avsnitt och ungefärlig längd – specialavsnitt räknas inte', { skip }, (t) => {
  t.after(() => I.setLangChoice(''));
  I.setLangChoice('sv');
  const eps = (s, n) => Array.from({ length: n }, () => ({ season: s }));
  const show = { kind: 'show', episodes: 25, episodeRuntime: 2700, children: [...eps(0, 1), ...eps(1, 8), ...eps(2, 8), ...eps(3, 8)] };
  assert.deepEqual(c.showFacts(show), ['3 säsonger', '24 avsnitt', 'ca 45 min per avsnitt']);
  assert.deepEqual(c.showFacts({ kind: 'show', children: eps(1, 1) }), ['1 säsong', '1 avsnitt'], 'okänd längd: ingen avsnittslängd');
  assert.deepEqual(c.showFacts({ kind: 'show', children: eps(0, 3), episodeRuntime: 1500 }), ['3 avsnitt', 'ca 25 min per avsnitt'], 'bara specialavsnitt: ingen säsong');
  assert.deepEqual(c.showFacts({ kind: 'show', episodes: 6 }), ['6 avsnitt'], 'utan avsnittslista: seriens antal');
  assert.equal(c.episodeLine({ runtime: 2640, position: 600 }), '44 min · 34 min kvar');
  assert.equal(c.episodeLine({ runtime: 2580, watched: true }), '43 min · Sedd');
  assert.equal(c.episodeLine({ duration: 2760 }), '46 min');
  assert.equal(c.episodeLine({}), '');
  I.setLangChoice('en');
  assert.deepEqual(c.showFacts(show), ['3 seasons', '24 episodes', 'about 45 min per episode']);
  assert.equal(c.episodeLine({ runtime: 2640, position: 600 }), '44 min · 34 min left');
});

test('Nedladdat: tid kvar som på titelsidan, inte "fortsätt från 10:00"', { skip }, async (t) => {
  t.after(() => I.setLangChoice(''));
  I.setLangChoice('sv');
  // Ett nedladdat avsnitt på 44 min, sparat vid 10:00: samma text som avsnittets rad på titelsidan
  const ep = { kind: 'episode', duration: 2640, position: 600 };
  assert.equal(c.downloadState(ep), '34 min kvar');
  assert.equal(c.downloadState(ep), c.episodeLine({ runtime: 2640, position: 600 }).split(' · ')[1]);
  assert.equal(c.downloadState({ kind: 'movie', duration: 2640, position: 60 }), '', 'under 2 min: inte påbörjad (som startAt)');
  assert.equal(c.downloadState({ kind: 'episode', duration: 2640, position: 600, finished: 1 }), 'sedd', 'sedd går före position');
  assert.equal(c.downloadState({ kind: 'book', duration: 36000, position: 0, finished: 1 }), 'utläst');
  assert.equal(c.downloadState({ kind: 'podcast', duration: 3600, position: 1200 }), '40 min kvar');
  assert.equal(c.downloadState({ kind: 'podcast', duration: 3600, position: 0, finished: 1 }), 'lyssnat');
  assert.equal(c.downloadState({ kind: 'book', duration: 36000, position: 9000 }), '7 h 30 min kvar');
  I.setLangChoice('en');
  assert.equal(c.downloadState(ep), '34 min left');
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../apps/expo/src/screens/Downloads.tsx', import.meta.url), 'utf8');
  assert.match(src, /downloadState\(e\)/, 'Downloads.tsx använder lengthcore.ts');
  assert.ok(!src.includes('fortsätt från'), 'ingen "fortsätt från" kvar i Nedladdat');
});

test('goneLine: dold titel säger när filen saknades, vad som hjälper och hur länge det sedda finns kvar (som webben)', { skip }, (t) => {
  t.after(() => I.setLangChoice(''));
  I.setLangChoice('sv');
  const since = Math.floor(new Date(2026, 10, 28, 3, 0).getTime() / 1000), now = new Date(2026, 11, 1, 12, 0).getTime();
  assert.equal(c.goneLine(null), '', 'titeln finns');
  assert.equal(c.goneLine({ since, until: since + 30 * 86400 }, now),
    'Filen hittades inte vid senaste skanningen 28 november 2026 – anslut disken eller flytta tillbaka filen. Titeln och det du sett finns kvar i 27 dagar till.');
  assert.match(c.goneLine({ since, until: Math.floor(now / 1000) + 3600 }, now), /finns kvar i 1 dag till\.$/);
  assert.match(c.goneLine({ since, until: Math.floor(now / 1000) - 60 }, now), /tas bort vid nästa skanning/);
  assert.doesNotMatch(c.goneLine({ since, until: since + 86400 * 30 }, now), /ny skanning/, 'en ny skanning hjälper inte');
  I.setLangChoice('en'); // datumet i telefonens engelska variant (en-GB eller en-US)
  assert.match(c.goneLine({ since, until: since + 30 * 86400 }, now), /^The file was not found in the latest scan on (28 November|November 28,) 2026 – connect the disk or move the file back\. The title and what you have watched are kept for 27 more days\.$/);
  const src = fs.readFileSync(new URL('../apps/expo/src/screens/Item.tsx', import.meta.url), 'utf8');
  assert.match(src, /goneLine\(it\.missing\)/, 'Item.tsx visar raden');
  assert.match(src, /\{gone \? null : show \?/, 'ingen Spela för en dold titel');
  assert.match(src, /!show && !gone \? <View[^>]*><DownloadVideo/, 'ingen Ladda ner för en dold titel');
});
