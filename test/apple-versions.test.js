// iOS/tvOS-appens val av version på titelsidan (apps/apple/Shared/VersionCore.swift + DetailView.swift): en film i
// flera filer (4K och 1080p, eller en hel fil och samma film i två delar) får knappen "Version: 1080p · 1 h 32 min" och
// en dialog med Automatiskt och varje version. Valet sparas för profilen med PUT /api/items/:id/version (docs/api.md
// "Versioner och filmer i flera delar"), och /playback använder det. Swift kompileras inte här (bara i GitHub Actions
// på macOS, där Tests/VersionCoreTests.swift prövar texterna), så det här är statiska kontroller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.existsSync(path.join(ROOT, ...p)) ? fs.readFileSync(path.join(ROOT, ...p), 'utf8') : '';
const core = read('apps', 'apple', 'Shared', 'VersionCore.swift');
const tests = read('apps', 'apple', 'Tests', 'VersionCoreTests.swift');
const detail = read('apps', 'apple', 'Shared', 'DetailView.swift');
const project = read('apps', 'apple', 'project.yml');
const strings = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const lineOf = (src, ref) => { const m = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(ref); return m ? read('apps', 'apple', 'Shared', m[1]).split('\n')[+m[2] - 1] || '' : ''; };

test('ren kärna: VersionCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/VersionCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  const coreTests = project.slice(project.indexOf('  CoreTests:'));
  assert.match(coreTests, /- path: Shared\/VersionCore\.swift/, 'kärnfilen finns i målet CoreTests');
  assert.match(coreTests, /- path: Shared\/RuntimeCore\.swift/, 'längden kommer från RuntimeCore');
  assert.match(tests, /final class VersionCoreTests: XCTestCase/);
  for (const s of ['"1080p · 1 h 32 min"', '"576p · 1 h 32 min · 2 delar"', '"576p · 46 min · bara del 1"', '"Version: 1080p · 1 h 32 min"', '{"version":null}'])
    assert.ok(tests.includes(s), `testet prövar ${s}`);
});

test('titelsidan: knappen, dialogen och sparandet', () => {
  assert.match(detail, /versionRow\(it\)/, 'raden visas på titelsidan för filmer och avsnitt');
  assert.match(detail, /\.confirmationDialog\(L\("Version"\)/, 'dialogen (iPhone, iPad och Apple TV)');
  assert.match(detail, /model\.put\(VersionCore\.path\(it\.id\), VersionCore\.body\(pick\)\)/);
  assert.match(detail, /versions = try\? await model\.get\("\/api\/items\/\\\(id\)"\)/, 'versionerna ur titelsidans svar');
  // Spela-knapparna skickar ingen version: servern spelar profilens val
  assert.doesNotMatch(detail, /PlayRequest\([^)]*version/);
});

test('kontraktet: PUT /api/items/:id/version och versions i titelsidans svar pekar på rätt rad', () => {
  const put = contract.endpoints['PUT /api/items/:id/version']?.ios;
  assert.ok(put, 'PUT /api/items/:id/version (ios) finns i test/contracts/apps.json');
  assert.match(lineOf(detail, put.källa), /model\.put\(VersionCore\.path/, `raden ${put.källa} gör anropet`);
  assert.deepEqual(put.body, { version: null });
  const m = contract.typer['MediaItem.ios'];
  assert.deepEqual(m.optional.versions, ['@VersionInfo.ios']);
  assert.equal(m.optional.versionPick, 'integer');
  const ref = /DetailView\.swift:(\d+)/.exec(m.källa);
  assert.ok(ref, 'källan nämner DetailView.swift');
  assert.match(detail.split('\n')[+ref[1] - 1] || '', /versions = try\? await model\.get/);
  const vi = contract.typer['VersionInfo.ios'];
  assert.match(lineOf(core, vi.källa), /^struct VersionInfo: Decodable/);
  const vr = /VersionCore\.swift:(\d+)/.exec(m.källa);
  assert.match(core.split('\n')[+vr[1] - 1] || '', /^struct VersionsReply: Decodable/);
  for (const f of ['duration', 'file', 'folder', 'parts', 'part', 'complete']) assert.match(core, new RegExp(`\\blet ${f}: \\w+\\?`), `VersionInfo.${f} är valfritt`);
});

test('texterna finns på engelska', () => {
  for (const k of ['Version: %@', '%d delar', 'bara del %d', 'kortare än filmen', 'Automatiskt', 'Välj vilken fil som spelas. Valet sparas för din profil.', 'Valet kunde inte sparas. Försök igen.'])
    assert.ok(strings.includes(`"${k}" = "`), `Localizable.strings: ${k}`);
});
