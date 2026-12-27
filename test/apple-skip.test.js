// iOS/tvOS-appen hoppar över sammanfattning, intro och eftertexter av sig själv när kontot valt det (autoSkip i
// /playback): apps/apple/Shared/SkipCore.swift + Player.swift, med samma regler som webben (skipPlan i
// web/js/player/autoskip.js), Expo-appen (src/skipcore.ts) och Android-appen (SkipCore.plan). Och kortet Nästa avsnitt
// med bild, S1 · A2 och namnet (nextEpisode i /api/items/:id, NextCore.swift). Swift kompileras inte här (bara i
// GitHub Actions på macOS), så det här är statiska kontroller plus en jämförelse av reglerna mot webbens kod.
// Förut visade appen bara knappen: autoSkip avkodades inte, och kortet visade bara rubriken.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => fs.existsSync(path.join(ROOT, 'apps', 'apple', 'Shared', f)) ? read('apps', 'apple', 'Shared', f) : '';
const core = shared('SkipCore.swift');
const next = shared('NextCore.swift');
const player = shared('Player.swift');
const models = shared('Models.swift');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

/** Funktionens kropp (från namnet till nästa func/struct/enum på samma eller lägre indrag) */
function body(src, name) {
  const i = src.indexOf(name);
  assert.ok(i >= 0, `${name} finns`);
  const indent = src.slice(src.lastIndexOf('\n', i) + 1, i).match(/^\s*/)[0];
  const rest = src.slice(i + name.length);
  const re = new RegExp(`\\n${indent}(?:(?:private |fileprivate |static |mutating |@\\w+ )*(?:func|struct|enum|var|let|init)\\b|\\})`);
  const m = re.exec(rest);
  return src.slice(i, m ? i + name.length + m.index : undefined);
}

test('ren typ: SkipCore.swift använder bara Foundation', () => {
  assert.ok(core, 'apps/apple/Shared/SkipCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  assert.deepEqual([...next.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
});

test('autoSkip läses ur /playback, och fel typ stoppar inte uppspelningen (felet: fältet avkodades inte)', () => {
  assert.match(models, /struct Playback: Decodable \{[\s\S]*?let autoSkip: AutoSkip\?[\s\S]*?\n\}/);
  const dec = body(core, 'init(from decoder: Decoder) throws');
  assert.match(dec, /guard let c = try\? decoder\.container\(keyedBy: CodingKeys\.self\) else \{ return \}/);
  for (const k of ['recap', 'intro', 'credits']) assert.match(dec, new RegExp(`${k} = \\(try\\? c\\.decodeIfPresent\\(Bool\\.self, forKey: \\.${k}\\)\\) == true`));
  assert.ok(!/try c\./.test(dec), 'inget fält kastar');
  // Servern skickar valet i /playback med samma namn
  assert.match(read('server', 'routes', 'playback.js'), /autoSkip: \{ intro: prefs\.skipIntro, recap: prefs\.skipRecap, credits: prefs\.skipCredits \}/);
  assert.deepEqual(contract.typer['AutoSkip.ios'].optional, { intro: 'boolean', recap: 'boolean', credits: 'boolean' });
  assert.equal(contract.typer['Playback.ios'].optional.autoSkip, '@AutoSkip.ios');
});

test('samma plan som webbens skipPlan: sammanfattning före intro, eftertexter bara med nästa avsnitt den första minuten, varje del högst en gång', async () => {
  const plan = body(core, 'static func plan(');
  assert.match(plan, /static func plan\(recap: Marker\?, intro: Marker\?, credits: Double\?, auto: AutoSkip\?, t: Double, hasNext: Bool, done: Set<Kind> = \[\]\) -> Plan\?/);
  assert.match(plan, /guard t\.isFinite else \{ return nil \}/);
  assert.match(plan, /func mk\(_ k: Kind, _ to: Double\?\) -> Plan \{ Plan\(kind: k, to: to, auto: auto\?\.wants\(k\) == true && !done\.contains\(k\)\) \}/);
  assert.match(plan, /if let r = recap, t >= r\.start, t < r\.end - 1 \{ return mk\(\.recap, r\.end\) \}\s*if let i = intro, t >= i\.start, t < i\.end - 1 \{ return mk\(\.intro, i\.end\) \}\s*if let c = credits, c != 0, hasNext, t >= c, t < c \+ 60 \{ return mk\(\.credits, nil\) \}\s*return nil/);
  assert.match(body(core, 'func wants('), /case \.recap: return recap\s*case \.intro: return intro\s*case \.credits: return credits/);
  // Det Swift-koden ger (to = nil: nästa avsnitt), mot webbens skipPlan
  const swift = (pb, t, hasNext, done) => {
    if (!Number.isFinite(t)) return null;
    const a = pb?.autoSkip;
    const mk = (k, to) => ({ kind: k, to: to ?? 'next', auto: !!(a && a[k] === true) && !done.has(k) });
    const r = pb?.recap, i = pb?.intro, c = pb?.credits;
    if (r && t >= r.start && t < r.end - 1) return mk('recap', r.end);
    if (i && t >= i.start && t < i.end - 1) return mk('intro', i.end);
    if (c != null && c !== 0 && hasNext && t >= c && t < c + 60) return mk('credits', null);
    return null;
  };
  const web = await import('../web/js/player/autoskip.js');
  const all = { recap: true, intro: true, credits: true };
  const pbs = [
    { recap: { start: 0, end: 40 }, intro: { start: 30, end: 90 }, credits: 1300, autoSkip: all },
    { intro: { start: 10, end: 70 }, credits: 1300, autoSkip: { intro: true } },
    { intro: { start: 10, end: 70 }, credits: 1300, autoSkip: { intro: false, credits: true } },
    { intro: { start: 10, end: 70 }, credits: 0, autoSkip: all },
    { recap: { start: 5, end: 25 }, credits: 1300 },
    { intro: { start: 10, end: 70 }, autoSkip: null },
  ];
  const times = [0, 4.9, 5, 10, 24, 24.5, 29, 30, 39, 39.5, 68.9, 69, 70, 600, 1299, 1300, 1359.9, 1360, NaN, Infinity];
  const dones = [new Set(), new Set(['intro']), new Set(['recap', 'credits'])];
  let n = 0;
  for (const pb of pbs) for (const t of times) for (const hasNext of [false, true]) for (const done of dones) {
    assert.deepEqual(swift(pb, t, hasNext, done), web.skipPlan(pb, t, { hasNext, done }), JSON.stringify({ pb, t, hasNext, done: [...done] }));
    n++;
  }
  assert.equal(n, pbs.length * times.length * 2 * dones.length);
  // Introt har hoppats över (eller avbrutits); spolar man tillbaka in i det visas knappen igen, men inget hopp av sig självt
  const pb = pbs[1];
  assert.equal(web.skipPlan(pb, 20, { done: new Set() }).auto, true);
  assert.equal(swift(pb, 20, false, new Set(['intro'])).auto, false);
  assert.deepEqual(swift(pb, 20, false, new Set(['intro'])), { kind: 'intro', to: 70, auto: false });
});

test('nedräkningen "Hoppar över intro… 3" med Avbryt: 3 s som webben, väntar vid paus, hoppar eller avbryts en gång per del', () => {
  assert.match(core, /static let delay = 3\b/);
  const web = read('web', 'js', 'player', 'autoskip.js');
  assert.match(web, /export const SKIP_DELAY = 3;/);
  const cd = body(core, 'struct Countdown');
  assert.match(cd, /init\(seconds: Int = SkipCore\.delay\) \{ left = max\(0, seconds\) \}/);
  assert.match(cd, /mutating func tick\(paused: Bool\) -> Bool \{\s*if paused \{ return false \}\s*if left > 0 \{ left -= 1 \}\s*return left <= 0/);
  // Webben: 3 visas, sedan 2, 1, och vid tredje sekunden hoppar spelaren; pausad sekund räknas inte
  const ticks = (pausedAt) => { let left = 3, s = 0; for (;;) { s++; if (pausedAt.includes(s)) continue; if (left > 0) left--; if (left <= 0) return s; } };
  assert.equal(ticks([]), 3);
  assert.equal(ticks([1, 2]), 5);
  // Texterna (samma ord som webben och Expo-appen)
  const text = body(core, 'static func text(');
  assert.match(text, /case \.recap: return "Hoppar över sammanfattningen…"\s*case \.intro: return "Hoppar över intro…"\s*case \.credits: return "Nästa avsnitt startar…"/);
  for (const [k, v] of [['Hoppar över sammanfattningen…', 'Skipping the recap…'], ['Hoppar över intro…', 'Skipping intro…'], ['Nästa avsnitt startar…', 'The next episode is starting…']])
    assert.ok(strings.includes(`"${k}" = "${v}";`), `${k} på engelska som webben`);

  // Spelaren: planen varje kvartssekund, nedräkningen börjar bara när delen byts
  const tick = body(player, 'private func tick(');
  assert.match(tick, /let plan = SkipCore\.plan\(recap: recap, intro: intro, credits: credits, auto: pb\?\.autoSkip, t: t, hasNext: item\?\.nextId != nil, done: skipDone\)/);
  assert.match(tick, /let skip = plan\.map \{ SkipKind\.title\(\$0\.kind\) \}/);
  assert.match(tick, /if plan\?\.kind != shownSkip \{\s*shownSkip = plan\?\.kind\s*stopSkipCountdown\(\)\s*(?:\/\/.*\s*)*if let p = plan, NextCore\.autoSkips\(auto: p\.auto, toNext: p\.to == nil, still: stillDue \|\| SleepCore\.stopsNext\(sleep\)\) \{ startSkipCountdown\(p\) \}\s*\}/);
  const start = body(player, 'fileprivate func startSkipCountdown(');
  assert.match(start, /var cd = SkipCore\.Countdown\(\)/);
  assert.match(start, /Task\.sleep\(nanoseconds: 1_000_000_000\)/);
  assert.match(start, /self\.generation == gen, self\.skipTask != nil/, 'ny titel, Avbryt eller annan del stoppar nedräkningen');
  assert.match(start, /if cd\.tick\(paused: self\.player\.timeControlStatus == \.paused\) \{ self\.doSkip\(p\); return \}/, 'pausad: väntar');
  const doSkip = body(player, 'fileprivate func doSkip(');
  assert.match(doSkip, /stopSkipCountdown\(\)\s*skipDone\.insert\(p\.kind\)/);
  assert.match(doSkip, /if let to = p\.to \{ markSelf\(\); player\.seek\(to: CMTime\(seconds: to, preferredTimescale: 600\)\) \}\s*else if let next = item\?\.nextId \{ streak\.auto\(\); load\(itemId: next, at: 0, audio: nil, subtitle: nil\) \}/);
  assert.match(body(player, 'func cancelSkip()'), /noteActivity\(\)\s*if let k = shownSkip \{ skipDone\.insert\(k\) \}\s*stopSkipCountdown\(\)/);
  // Hoppa över för hand räknas också: delen hoppas inte över igen av sig själv efter en spolning bakåt
  assert.match(body(player, 'func skip()'), /noteActivity\(\)\s*stopSkipCountdown\(\)\s*if let k = shownSkip \{ skipDone\.insert\(k\) \}/);
  // Ny titel: allt nollställs; stängd spelare: ingen nedräkning kvar
  assert.match(body(player, 'private func resetState()'), /stopSkipCountdown\(\)\s*skipDone = \[\]\s*shownSkip = nil/);
  assert.match(body(player, 'func close()'), /skipTask\?\.cancel\(\)/);
  assert.match(body(player, 'private func ended()'), /stopSkipCountdown\(\)/);
  // Nedladdad titel utan /playback: valet är inte känt, inget hopp av sig självt (pb är nil)
  assert.match(body(player, 'fileprivate func stopSkipCountdown()'), /skipTask\?\.cancel\(\)\s*skipTask = nil\s*skipNotice = nil/);
  // Nedräkningen hör till uppgiften (en var utanför får inte ändras i en Task)
  assert.match(start, /skipNotice = "\\\(L\(SkipCore\.text\(p\.kind\)\)\) \\\(SkipCore\.Countdown\(\)\.left\)"\s*skipTask = Task \{ \[weak self\] in\s*var cd = SkipCore\.Countdown\(\)/);
  assert.match(start, /self\.skipNotice = "\\\(L\(SkipCore\.text\(p\.kind\)\)\) \\\(cd\.left\)"/);
});

test('vyn: iPhone/iPad visar nedräkningen med Avbryt, Apple TV har Avbryt i spelarens knappar (nås med fjärrkontrollen)', () => {
  assert.match(read('apps', 'apple', 'Shared', 'PlayerControls.swift'), /if let n = ctrl\.skipNotice \{[\s\S]{0,200}?Text\(n\)[\s\S]{0,300}?Button\("Avbryt"\) \{ ctrl\.cancelSkip\(\) \}/);
  const vc = body(player, 'func updateUIViewController(');
  assert.match(vc, /if ctrl\.skipNotice != nil \{\s*actions\.insert\(UIAction\(title: L\("Avbryt"\), image: UIImage\(systemName: "xmark"\)\) \{ _ in ctrl\.cancelSkip\(\) \}, at: 0\)\s*\}/);
  assert.match(vc, /if vc\.contextualActions\.map\(\\\.title\) != actions\.map\(\\\.title\) \{ vc\.contextualActions = actions \}/, 'knapparna byts bara när de ändras (fokus står kvar)');
  // Apple TV: texten ovanpå spelaren tar inte fokus
  assert.match(player, /#if os\(tvOS\)[\s\S]*?if let n = ctrl\.skipNotice, ctrl\.error == nil, ctrl\.nextIn == nil \{[\s\S]*?Text\(n\)[\s\S]*?\.allowsHitTesting\(false\)/);
  assert.match(body(player, 'enum SkipKind'), /static func title\(_ k: SkipCore\.Kind\) -> String \{\s*switch k \{\s*case \.recap: return recap\s*case \.intro: return intro\s*case \.credits: return next/);
});

test('kortet Nästa avsnitt: bild, S1 · A2 och namnet när nextEpisode finns, annars bara rubriken', async () => {
  assert.match(models, /\/\/\/ Nästa avsnitt för kortet i slutet[^\n]*\n    let nextEpisode: NextEpisode\?/);
  const ne = body(next, 'struct NextEpisode');
  for (const [k, t] of [['id', 'Int'], ['title', 'String'], ['season', 'Int'], ['episode', 'Int'], ['image', 'String']])
    assert.match(ne, new RegExp(`${k} = try\\? c\\.decodeIfPresent\\(${t}\\.self, forKey: \\.${k}\\)`), `${k} med fel typ ger nil`);
  assert.match(ne, /guard let c = try\? decoder\.container\(keyedBy: CodingKeys\.self\) else \{ return \}/);
  const num = body(next, 'static func number(');
  assert.match(num, /guard let e, let s = e\.season, let n = e\.episode else \{ return nil \}/);
  assert.match(num, /if s == 0 \{ return "\\\(tr\("Specialavsnitt"\)\) · \\\(n\)" \}/);
  assert.match(num, /return String\(format: tr\("S%d · A%d"\), s, n\)/);
  // Samma text som webbens nextCard
  const video = read('web', 'js', 'player', 'video.js');
  assert.match(video, /ne\.season === 0 \? t\('Specialavsnitt'\) \+ ' · ' \+ ne\.episode : t\('S\{season\} · A\{episode\}'/);
  assert.match(strings, /"S%d · A%d" = "S%d · E%d";/);
  assert.match(strings, /"Specialavsnitt" = "Specials";/);
  // Bilden bara från serverns bildadresser (bildtoken skickas inte någon annanstans)
  assert.match(body(next, 'static func imagePath('), /guard let p = e\?\.image, p\.hasPrefix\("\/api\/image\/"\) else \{ return nil \}/);
  // Kortet
  assert.match(player, /NextCard\(seconds: n, auto: ctrl\.nextAuto, still: ctrl\.stillAsk, episode: ctrl\.upNext, play: \{ ctrl\.playNext\(\) \}, cancel: \{ ctrl\.cancelNext\(\) \}\)/);
  assert.match(player, /var upNext: NextEpisode\? \{ item\?\.nextId == nil \? nil : item\?\.nextEpisode \}/);
  const card = body(player, 'struct NextCard: View');
  assert.match(card, /let episode: NextEpisode\?/);
  assert.match(card, /if let e = episode, e\.title != nil \|\| NextCore\.number\(e\) != nil \{/);
  assert.match(card, /if let n = NextCore\.number\(e, tr: L\) \{ Text\(n\)/);
  assert.match(card, /AsyncImage\(url: u\)[\s\S]*?model\.imageFailed\(u\)/);
  assert.match(body(player, 'private var imageURL: URL?'), /guard let p = NextCore\.imagePath\(episode\), let t = model\.imageToken else \{ return nil \}\s*return model\.url\(p, \[URLQueryItem\(name: "t", value: t\)\]\)/);
  // Kontraktet: valfritt fält (äldre server och nedladdad titel saknar det)
  assert.equal(contract.typer['MediaItem.ios'].optional.nextEpisode, '@NextEpisode.ios');
  assert.deepEqual(contract.typer['NextEpisode.ios'].optional, { id: 'integer', title: 'string', season: 'integer', episode: 'integer', image: 'string:path' });
  assert.ok(!contract.typer['NextEpisode.ios'].required, 'inget obligatoriskt fält');
  assert.match(read('server', 'routes', 'library.js'), /out\.nextEpisode = n \? \{ id: n\.id, title: n\.title, season: n\.season, episode: n\.episode,/);
});
