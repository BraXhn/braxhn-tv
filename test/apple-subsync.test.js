// Synka undertext mot ljudet i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/SubSyncCore.swift, Player.swift,
// PlayerControls.swift), som webben (web/js/player/subsync.js). Swift kompileras inte här (bara i GitHub Actions, där
// Tests/SubSyncCoreTests.swift kör kärnan). Här: statiska kontroller av att appen, servern och kontraktet talar om
// samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('SubSyncCore.swift');
const player = shared('Player.swift');
const controls = shared('PlayerControls.swift');
const models = shared('Models.swift');
const project = read('apps', 'apple', 'project.yml');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: SubSyncCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/SubSyncCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'SubSyncCoreTests.swift'), /final class SubSyncCoreTests: XCTestCase/);
});

test('samma bildfrekvenspar som servern (takten i beskrivningen)', () => {
  const server = /export const FPS_PAIRS = (\[.*\]);/.exec(read('server', 'subsync.js'))?.[1];
  const app = /static let fpsPairs: \[\(Double, Double\)\] = (\[.*\])/.exec(core)?.[1];
  assert.ok(server && app, 'hittar paren');
  const norm = (s) => s.replace(/\s/g, '').replace(/NTSC|ntsc/g, 'N').replace(/\(/g, '[').replace(/\)/g, ']');
  assert.equal(norm(app), norm(server));
});

test('fälten som appen läser skickas av servern', () => {
  const pb = read('server', 'routes', 'playback.js');
  assert.match(pb, /subAutoSync: prefs\.autoSync/);
  for (const f of ['source: s.source', 'syncable: subsync.syncable(s)', '{ sync }']) assert.ok(pb.includes(f), f);
  assert.match(models, /let subAutoSync: Bool\?/);
  const ps = models.slice(models.indexOf('struct PlaybackSubtitle'), models.indexOf('struct SubFetched'));
  assert.match(ps, /let syncable: Bool\?/);
  assert.match(ps, /var sync: SubSyncCore\.Adjust\?/);
  // Svarets fält i server/subsync.js status()
  const st = read('server', 'subsync.js');
  for (const f of ['syncable', 'auto', 'job']) assert.match(st.slice(st.indexOf('export function status')), new RegExp(`\\b${f}\\b`));
  for (const f of ['case syncable, auto, job', 'case offset, ratio', 'case state, progress, error, result, previous']) assert.ok(core.includes(f), f);
});

test('kontraktet: GET, POST och PUT …/sync med källa i appkoden', () => {
  const want = { GET: /model\.get\(path\)/, POST: /model\.post\(path, body\)/, PUT: /model\.put\(path, /};
  for (const [m, re] of Object.entries(want)) {
    const k = `${m} /api/items/:id/subs/:sid/sync`;
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    assert.equal(e.svar, '@SubSyncStatus.ios');
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(loc, `${k}: källa ${e.källa}`);
    const line = shared(loc[1]).split('\n')[+loc[2] - 1] || '';
    assert.match(line, re, `${k}: raden ${loc[1]}:${loc[2]} gör anropet (${line.trim()})`);
  }
  assert.equal(contract.typer['Playback.ios'].optional.subAutoSync, 'boolean');
  assert.ok(contract.typer['PlaybackSubtitle.ios'].optional.sync);
});

test('spelaren: av sig själv efter wantsAuto, följer en synk som pågår och laddar om spåret med ny version', () => {
  const check = player.slice(player.indexOf('private func syncCheck'), player.indexOf('func syncNow'));
  assert.match(check, /SubSyncCore\.wantsAuto\(source: s\.source, syncable: s\.syncable, synced: s\.sync != nil, autoOn: pb\?\.subAutoSync/);
  assert.match(check, /kid: model\.user\?\.kid == true, tried: syncTried\.contains\(key\)/);
  assert.match(check, /SubSyncCore\.next\(st, wantAuto: auto\)/);
  assert.match(check, /case \.follow:/);
  // Spåret slås på: vid start och vid byte
  assert.match(player, /if let s = subtitle \{ await loadCues\(for: s, gen: gen\) \}\n\s*\/\/[^\n]*\n\s*syncCheck\(gen: gen\)/);
  assert.match(player.slice(player.indexOf('func selectSubtitle'), player.indexOf('func seek(to chapter')), /syncCheck\(gen: generation\)/);
  // Undertexten hämtas med sv= efter en ny synk (servern låter den cachas)
  assert.match(player, /SubSyncCore\.versioned\(ps\.url, subVersion\[ps\.key \?\? ps\.id\] \?\? 0\)/);
  assert.match(player.slice(player.indexOf('private func syncApply'), player.indexOf('private func syncFail')), /subtitleOffset = 0/);
  // Ny uppspelning och stängd spelare: raden börjar om
  assert.match(player.slice(player.indexOf('private func resetState'), player.indexOf('private func metadata')), /syncClear\(\)/);
});

test('panelen och Apple TV: knapparna bara för vuxna profiler', () => {
  const panel = controls.slice(controls.indexOf('private var sync: some View'), controls.indexOf('private var offsetText'));
  assert.match(panel, /if ctrl\.syncEditable \{/);
  for (const f of ['ctrl.syncNow()', 'ctrl.syncRevert()', 'ctrl.syncSave()', 'ctrl.syncLine', '.disabled(ctrl.syncBusy)']) assert.ok(panel.includes(f), f);
  const tv = player.slice(player.indexOf('if ctrl.canSync {'), player.indexOf('if ctrl.canComfort {'));
  assert.match(tv, /if ctrl\.syncEditable \{/);
  assert.match(tv, /ctrl\.syncNow\(\)/);
});
