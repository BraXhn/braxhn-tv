// iOS/tvOS-appens "Anpassa startsidan" (apps/apple/Shared/HomeLayoutCore.swift + HomeCustomize.swift): visa/dölj
// hyllorna, ordningen och Utvalt, sparat med PUT /api/me/home-layout som webbens dialog (web/js/views/homecustom.js).
// Swift kompileras inte här (bara i GitHub Actions på macOS, där Tests/HomeLayoutCoreTests.swift prövar reglerna), så
// det här är statiska kontroller mot serverns regler (server/homeshelves.js) och kontraktet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'HomeLayoutCore.swift');
const sheet = read('apps', 'apple', 'Shared', 'HomeCustomize.swift');
const home = read('apps', 'apple', 'Shared', 'Home.swift');
const views = read('apps', 'apple', 'Shared', 'Views.swift');
const tests = read('apps', 'apple', 'Tests', 'HomeLayoutCoreTests.swift');
const project = read('apps', 'apple', 'project.yml');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
// Serverns hyllor ur källan (modulen öppnar databasen när den laddas)
const SHELVES = [...(/export const SHELVES = \[([\s\S]*?)\n\];/.exec(read('server', 'homeshelves.js'))?.[1] || '')
  .matchAll(/\{ id: '(\w+)', name: '([^']+)' \}/g)].map(m => ({ id: m[1], name: m[2] }));
const list = (src, name) => [...(new RegExp(`static let ${name}[^=]*= \\[([^\\]]*)\\]`).exec(src)?.[1] || '').matchAll(/"(\w+)"/g)].map(m => m[1]);

test('ren kärna: HomeLayoutCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/HomeLayoutCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/HomeLayoutCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.match(tests, /final class HomeLayoutCoreTests: XCTestCase/);
});

test('standardordningen är serverns, och appens hyllor finns på servern', () => {
  assert.equal(SHELVES.length, 17, 'hittar serverns hyllor');
  assert.deepEqual(list(core, 'defaultOrder'), SHELVES.map(s => s.id), 'HomeLayoutCore.defaultOrder = SHELVES i server/homeshelves.js');
  const app = list(core, 'appShelves');
  assert.ok(app.length > 5);
  for (const id of app) assert.ok(SHELVES.some(s => s.id === id), `${id} finns på servern`);
  // Varje hylla appen säger sig visa ritas i HomeShelves
  for (const id of app) assert.match(home, new RegExp(`case "${id}":`), `HomeShelves ritar ${id}`);
  assert.match(home, /HomeLayoutCore\.visibleOrder\(/, 'startsidan följer samma ordning som bladet');
});

test('bladet: namnen från servern, List med onMove på iPhone/iPad, pilar på Apple TV och sparat med PUT', () => {
  assert.match(sheet, /"\/api\/me\/home-layout"/);
  assert.match(sheet, /model\.put\("\/api\/me\/home-layout"/);
  assert.match(sheet, /\.onMove\b/);
  assert.match(sheet, /\.environment\(\\\.editMode/);
  assert.match(sheet, /HomeLayoutCore\.step\(/, 'Apple TV flyttar med pilknapparna');
  assert.match(sheet, /HomeLayoutCore\.resetBody/, 'Återställ');
  assert.match(sheet, /HomeLayoutCore\.heroBody/, 'Utvalt');
  assert.match(sheet, /shelves: shelves/, 'namnen kommer från servern');
  // Inga svenska hyllnamn i appens kod för bladet
  for (const s of SHELVES) assert.ok(!core.includes(`"${s.name}"`) && !sheet.includes(`"${s.name}"`), `${s.name} är inte hårdkodat`);
  assert.match(views, /HomeCustomizeSheet\b/, 'startsidan öppnar bladet');
  assert.match(views, /HomeLayoutCore\.showsHero\(/, 'Utvalt av döljer hjälten');
});

test('kontraktet: GET och PUT /api/me/home-layout med samma svar, och Utvalt i /api/home', () => {
  for (const k of ['GET /api/me/home-layout', 'PUT /api/me/home-layout']) assert.equal(contract.endpoints[k]?.ios?.svar, '@HomeLayoutReply.ios', k);
  assert.ok(contract.endpoints['PUT /api/me/home-layout'].ios.body, 'PUT skickar en kropp');
  const t = contract.typer['HomeLayoutReply.ios'];
  for (const f of ['order', 'hidden', 'hero', 'shelves']) assert.ok(t.optional[f], `HomeLayoutReply.ios.${f}`);
  assert.equal(contract.typer['HomeResponse.ios'].optional.homeLayout.optional.hero, 'string');
  for (const f of ['order', 'hidden', 'hero', 'custom', 'shelves']) assert.match(core, new RegExp(`var ${f}: `), `HomeLayoutReply.${f} är valfri`);
});
