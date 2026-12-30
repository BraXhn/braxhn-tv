// Bildundertexter (PGS) som iPhone-, iPad- och Apple TV-appen ritar själv (apps/apple/Shared/BitmapSubCore.swift,
// BitmapSub.swift, Player.swift), som webbspelaren. Swift kompileras inte här (bara i GitHub Actions, där
// Tests/BitmapSubCoreTests.swift kör kärnan). Här: statiska kontroller av att appen, servern och kontraktet talar om
// samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('BitmapSubCore.swift');
const view = shared('BitmapSub.swift');
const player = shared('Player.swift');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: BitmapSubCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const project = read('apps', 'apple', 'project.yml');
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/BitmapSubCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'BitmapSubCoreTests.swift'), /final class BitmapSubCoreTests: XCTestCase/);
});

test('appen säger bsub=1 bara med en vald bildundertext, och servern förstår det', () => {
  const caps = shared('AppModel.swift');
  const fn = caps.slice(caps.indexOf('func capabilities('), caps.indexOf('return q', caps.indexOf('func capabilities(')));
  assert.match(fn, /if let s = subtitle, s\.bitmap == true \{[^}]*name: "sub", value: s\.id[^}]*name: "bsub", value: "1"/);
  const st = read('server', 'stream.js');
  assert.match(st, /bsub: q\.get\('bsub'\) === '1'/);
  assert.match(st, /const burn = sub\?\.bitmap && !\(o\.bsub && sub\.pgs\) \? sub\.id : ''/);
});

test('fälten och adresserna som appen läser finns i servern', () => {
  const models = shared('Models.swift');
  const pb = models.slice(models.indexOf('struct Playback: Decodable'), models.indexOf('struct Chapter'));
  assert.match(pb, /let imageSubs: \[BitmapSubCore\.Track\]\?/);
  assert.match(pb, /let burn: String\?/);
  const route = read('server', 'routes', 'playback.js');
  assert.match(route, /imageSubs = allSubs\.filter\(s => s\.pgs\)\.map\(s => \(\{ id: s\.id, label: s\.label, lang: s\.lang, forced: s\.forced, url: `\$\{base\}\/pgs\/\$\{s\.id\}/);
  assert.match(route, /burn: d\.burn \|\| null/);
  assert.match(route, /route\('GET', '\/api\/stream\/:id\/pgs\/:sid\/:n'/);
  // Tidslistans fält (pgs.js serveIndex) och bildernas adress (/<n>.png före frågan, som webbspelaren)
  assert.match(read('server', 'pgs.js'), /send\(res, 200, \{ w: j\.w, h: j\.h, done: j\.done, error: j\.error, upto: j\.upto, cues: j\.cues \}/);
  for (const f of ['o["cues"]', 'c["s"]', 'c["e"]', 'c["i"]', 'o["done"]', 'o["error"]', 'o["w"]', 'o["h"]']) assert.ok(core.includes(f), f);
  assert.match(core, /"\/\\\(n\)\.png"/);
  assert.match(read('web', 'js', 'player', 'subs.js'), /const imgUrl = \(n\) => `\$\{base\}\/\$\{n\}\.png\$\{qs\}`/);
});

test('spelaren: inbränd undertext ritas inte en gång till, och tiden följer med vid spolning och paus', () => {
  assert.match(core, /return burn == nil \|\| \(burn != id && burn != t\.id\)/);
  assert.match(player, /bitmapSubs\.tick\(st, video: player\.currentItem\?\.presentationSize \?\? \.zero\)/);
  assert.match(player, /if !isLocal, burnsBitmap\(s\) \|\| pb\?\.burn != nil \{ restart\(audio: audio, subtitle: s\); return \}/);
  assert.match(player, /BitmapSubOverlay\(subs: ctrl\.bitmapSubs, fill: fill,/);
  assert.match(view, /if jumped, !ix\.done \{ refresh\(\) \}/);
  // Felet visas med en apptext som har engelsk översättning
  const en = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
  assert.match(view, /L\("Undertexten kunde inte läsas"\)/);
  assert.equal(en.split('\n').filter(l => l.startsWith('"Undertexten kunde inte läsas" =')).length, 1);
});

test('kontraktet: tidslistan och bilderna med källa i appkoden', () => {
  const want = { 'GET /api/stream/:id/pgs/:sid': /BitmapSubCore\.indexURL\(/, 'GET /api/stream/:id/pgs/:sid/:n': /BitmapSubCore\.imageURL\(/ };
  for (const [k, re] of Object.entries(want)) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(loc, `${k}: källa ${e.källa}`);
    assert.match(shared(loc[1]).split('\n')[+loc[2] - 1] || '', re, `${k}: raden ${loc[1]}:${loc[2]} gör anropet`);
  }
  for (const [t, re] of [['BitmapSubTrack.ios', /^\s*struct Track: Decodable/], ['BitmapSubIndex.ios', /^\s*struct Index: Equatable/]]) {
    const loc = /BitmapSubCore\.swift:(\d+)/.exec(contract.typer[t]?.källa || '');
    assert.ok(loc, t);
    assert.match(core.split('\n')[+loc[1] - 1], re, t);
  }
  assert.ok(contract.typer['Playback.ios'].optional.imageSubs);
});
