// iOS/tvOS-appens "Fel titel?" (apps/apple/Shared/MatchCore.swift + Match.swift + DetailView.swift): en administratör
// rättar en film eller serie som matchats mot fel titel, som på webben (web/js/views/item.js matchItem). Arket söker med
// GET /api/items/:id/match (först utan sökord, sedan titel och år) och väljer med POST /api/items/:id/match { tmdbId }
// eller låser upp med { unlock: true }. Swift kompileras inte här (bara i GitHub Actions på macOS, där
// Tests/MatchCoreTests.swift prövar logiken), så det här är statiska kontroller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'MatchCore.swift');
const view = read('apps', 'apple', 'Shared', 'Match.swift');
const tests = read('apps', 'apple', 'Tests', 'MatchCoreTests.swift');
const detail = read('apps', 'apple', 'Shared', 'DetailView.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const routes = read('server', 'routes', 'library.js');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const lineOf = (ref) => { const m = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(ref); return m ? read('apps', 'apple', 'Shared', m[1]).split('\n')[+m[2] - 1] || '' : ''; };

test('ren kärna: MatchCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/MatchCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/MatchCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.doesNotMatch(coreTests, /- path: Shared\/Match\.swift/, 'vyn (SwiftUI) hör inte till CoreTests');
  assert.match(tests, /final class MatchCoreTests: XCTestCase/);
  for (const s of ['"/api/items/12/match"', '"1999 · The Matrix"', '"Välj rätt film"', '"Välj rätt serie"', '{"tmdbId":603}', 'canMatch(isAdmin: false'])
    assert.ok(tests.includes(s), `testet prövar ${s}`);
});

test('valet syns bara för administratörer och bara för filmer och serier', () => {
  assert.match(core, /static func canMatch\(isAdmin: Bool, isEpisode: Bool\) -> Bool \{ isAdmin && !isEpisode \}/);
  assert.match(view, /if MatchCore\.canMatch\(isAdmin: model\.isAdmin, isEpisode: item\.isEpisode\) \{/, 'knappen kollar model.isAdmin');
  // Knappen och arket finns bara i MatchButton, och ingen annan vy öppnar arket
  const sheets = [...fs.readdirSync(path.join(ROOT, 'apps', 'apple', 'Shared')).filter((f) => f.endsWith('.swift'))]
    .filter((f) => read('apps', 'apple', 'Shared', f).includes('MatchSheet('));
  assert.deepEqual(sheets, ['Match.swift']);
  assert.equal((view.match(/MatchSheet\(item:/g) || []).length, 1);
  // Titelsidan: i raden med ikonknappar för filmer (mediaContent) och för serier (showContent)
  assert.equal((detail.match(/MatchButton\(item: it\) \{ await load\(\) \}/g) || []).length, 2, 'filmer och serier');
  const media = detail.slice(detail.indexOf('func mediaContent'), detail.indexOf('func trackRow'));
  const show = detail.slice(detail.indexOf('func showContent'), detail.indexOf('func seasonPicker'));
  assert.match(media, /MatchButton\(item: it\)/);
  assert.match(show, /MatchButton\(item: it\)/);
  assert.match(view, /\.sheet\(isPresented: \$show, onDismiss: \{ Task \{ await onClose\(\) \} \}\)/, 'titelsidan laddas om när arket stängs');
  // Servern kräver samma sak (curate = administratör)
  assert.match(routes, /route\('GET', '\/api\/items\/:id\/match', curate,/);
  assert.match(routes, /route\('POST', '\/api\/items\/:id\/match', curate,/);
});

test('arket: sökningen, valet och Lås upp', () => {
  assert.match(view, /model\.get\(MatchCore\.path\(item\.id\), query\)/, 'sökningen');
  assert.match(view, /\.task \{ await search\(first: true\) \}/, 'första sökningen utan sökord');
  assert.match(view, /MatchCore\.fields\(r, title: item\.title, year: item\.year\)/, 'fälten fylls i med serverns förslag');
  assert.match(view, /model\.post\(MatchCore\.path\(item\.id\), MatchCore\.pickBody\(hit\.id\)\)/, 'valet');
  assert.match(view, /model\.post\(MatchCore\.path\(item\.id\), MatchCore\.unlockBody\(\)\)/, 'Lås upp');
  assert.match(view, /MatchCore\.lockText\(reply, tr: L\)/);
  assert.match(view, /L\("Lås upp \(automatisk matchning\)"\)/);
  assert.match(view, /error\.localizedDescription/, 'serverns fel visas i ord (t.ex. saknad TMDB-nyckel)');
  assert.match(core, /"\/api\/items\/\\\(id\)\/match"/);
  assert.match(core, /\["tmdbId": tmdbId\]/);
  assert.match(core, /\["unlock": true\]/);
});

test('kontraktet: GET och POST /api/items/:id/match pekar på rätt rader', () => {
  const g = contract.endpoints['GET /api/items/:id/match']?.ios;
  assert.ok(g, 'GET /api/items/:id/match (ios) finns i test/contracts/apps.json');
  assert.match(lineOf(g.källa), /model\.get\(MatchCore\.path/, `raden ${g.källa} gör anropet`);
  assert.equal(g.svar, '@MatchReply.ios');
  const p = contract.endpoints['POST /api/items/:id/match']?.ios;
  assert.ok(p, 'POST /api/items/:id/match (ios) finns i test/contracts/apps.json');
  assert.match(lineOf(p.källa), /MatchCore\.pickBody/, `raden ${p.källa} gör valet`);
  const unlock = /Match\.swift:(\d+) med \{ unlock: true \}/.exec(p.källa);
  assert.ok(unlock, 'källan nämner Lås upp');
  assert.match(view.split('\n')[+unlock[1] - 1] || '', /MatchCore\.unlockBody/);
  assert.ok(p.body.tmdbId > 0);
  assert.equal(p.svar, null, 'svaret läses inte, titelsidan laddas om');
  assert.match(lineOf(contract.typer['MatchReply.ios'].källa), /^struct MatchReply: Decodable/);
  assert.match(lineOf(contract.typer['MatchQuery.ios'].källa), /struct Query: Decodable/);
  assert.match(lineOf(contract.typer['MatchHit.ios'].källa), /^struct MatchHit: Decodable/);
  for (const f of ['year', 'original', 'overview', 'poster']) assert.match(core, new RegExp(`\\blet ${f}: \\w+\\?`), `MatchHit.${f} är valfritt`);
});

test('texterna finns på engelska', () => {
  for (const k of ['Fel titel?', 'Välj rätt film', 'Välj rätt serie', 'År (valfritt)', 'Matchningen är låst och ändras inte vid omskanning.',
    'Lås upp (automatisk matchning)', 'Upplåst. Titeln matchas automatiskt vid nästa skanning.', 'Vald nu', 'vald nu', 'Inga träffar',
    'Prova en annan stavning eller originaltiteln.', 'Välj den titel som filen egentligen är. Bilder, beskrivning och skådespelare hämtas om.'])
    assert.ok(strings.includes(`"${k}" = "`), `Localizable.strings: ${k}`);
});
