// iPhone-, iPad- och Apple TV-appens musik: sök, artistsidor, egna spellistor och låtradio (apps/apple/Shared/
// MusicBrowse.swift, MusicBrowseCore.swift och MusicPlayer i Music.swift). Swift kompileras inte här: kärnan provas med
// XCTest i apps/apple/Tests/MusicBrowseCoreTests.swift (målet CoreTests i apple.yml), och det här är statiska kontroller
// av att reglerna är webbens (web/js/audio.js) och Expo-appens (apps/expo/src/music.ts), att vyerna använder dem och att
// anropen står i kontraktet (test/api-contract.test.js provar dem mot en riktig server).
// Felet före: musikfliken hade ingen sökning, inga artistsidor, inga spellistor och kunde inte starta låtradio, och en
// radio från webben fylldes inte på i appen (kön tog slut efter 25 låtar).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const exists = (...p) => fs.existsSync(path.join(ROOT, ...p));
const code = (s) => s.split('\n').map((l) => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const SH = ['apps', 'apple', 'Shared'];
const coreRaw = exists(...SH, 'MusicBrowseCore.swift') ? read(...SH, 'MusicBrowseCore.swift') : '';
const core = code(coreRaw);
const browse = exists(...SH, 'MusicBrowse.swift') ? code(read(...SH, 'MusicBrowse.swift')) : '';
const music = code(read(...SH, 'Music.swift'));
const player = music.slice(music.indexOf('final class MusicPlayer'), music.indexOf('// MARK: - Vyer'));
const web = read('web', 'js', 'audio.js');
const expo = read('apps', 'expo', 'src', 'music.ts');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

function fn(src, name) {
  const i = src.indexOf(`func ${name}(`);
  assert.ok(i >= 0, `func ${name} saknas`);
  const rest = src.slice(i + 5);
  const j = rest.search(/\n {4}(?:(?:private|fileprivate|static|mutating|@discardableResult) )*func |\n {4}\/\/ MARK|\n}\n/);
  return src.slice(i, j < 0 ? undefined : i + 5 + j);
}

test('MusicBrowseCore.swift är en ren kärna (bara Foundation) i målet CoreTests, med XCTest', () => {
  assert.ok(coreRaw, 'apps/apple/Shared/MusicBrowseCore.swift finns');
  assert.deepEqual([...coreRaw.matchAll(/^import (\w+)/gm)].map((m) => m[1]), ['Foundation']);
  for (const bad of ['AVPlayer', 'AppModel', 'URLSession', 'UserDefaults', 'SwiftUI', 'MTrack']) assert.ok(!core.includes(bad), `kärnan använder ${bad}`);
  const yml = read('apps', 'apple', 'project.yml');
  assert.match(yml.slice(yml.indexOf('CoreTests:')), /- path: Shared\/MusicBrowseCore\.swift\n/);
  assert.match(read('apps', 'apple', 'Tests', 'MusicBrowseCoreTests.swift'), /final class MusicBrowseCoreTests: XCTestCase/);
});

test('låtradion: samma antal och påfyllning som webben och Expo-appen', () => {
  // Webben: 25 när radion startar, 20 till när tre låtar återstår, history = de senaste 30 spelade, exclude = de sista 1000 i kön
  assert.match(web, /body: \{ \.\.\.seed, count: 25 \}/);
  assert.match(web, /if \(M\.radio && M\.queue\.length - i <= 3\) extendRadio\(\);/);
  assert.match(web, /history: played\.slice\(-30\), exclude: M\.queue\.map\(t => t\.id\)\.slice\(-1000\), count: 20/);
  assert.match(expo, /S\.queue\.length - S\.idx > 3\) return/);
  assert.match(core, /static let startCount = 25\b/);
  assert.match(core, /static let moreCount = 20\b/);
  assert.match(core, /static let refillLeft = 3\b/);
  assert.match(core, /static let historyMax = 30\b/);
  assert.match(core, /static let excludeMax = 1000\b/);
  assert.match(core, /count - index <= refillLeft/);
  assert.match(core, /b\["history"\] = Array\(ids\[\.\.\.index\]\.suffix\(historyMax\)\)/);
  assert.match(core, /b\["exclude"\] = Array\(ids\.suffix\(excludeMax\)\)/);
  // Inga dubbletter i kön (webben: have = new Set(M.queue.map(t => t.id)))
  assert.match(web, /const have = new Set\(M\.queue\.map\(t => t\.id\)\);/);
  assert.match(core, /for t in more where seen\.insert\(id\(t\)\)\.inserted \{ out\.append\(t\) \}/);
});

test('spelaren: radion startas med kön och fylls på medan den spelar, även en radio från webben (felet: kön tog slut)', () => {
  assert.match(player, /func play\(_ tracks: \[MTrack\], at i: Int, model: AppModel, radio: MusicRadio\? = nil\)/);
  assert.match(fn(player, 'play'), /self\.radio = radio/);
  const start = fn(player, 'startRadio');
  assert.match(start, /MusicRadioFill\.startBody\(seed\)/);
  assert.match(start, /model\.post\("\/api\/music\/radio", body\)/);
  assert.match(start, /play\(r\.trackList, at: 0, model: model, radio: MusicRadio\(seed: seed, name: r\.name \?\? name\)\)/);
  const more = fn(player, 'extendRadio');
  assert.match(more, /MusicRadioFill\.due\(count: queue\.count, index: index\)/);
  assert.match(more, /MusicRadioFill\.moreBody\(r\.seed, ids: queue\.map\(\\\.id\), index: index\)/);
  assert.match(more, /guard self\.radio == r, self\.radioGen == gen else \{ return \}/, 'en annan kö har startats under tiden');
  assert.match(more, /self\.queue = MusicRadioFill\.appending\(self\.queue, reply\.trackList, id: \\\.id\)/);
  assert.match(fn(player, 'tick'), /extendRadio\(\)/);
  // Kön från webben med en radio: radion följer med och fylls på här också
  assert.match(fn(player, 'restore'), /radio = q\.radio/);
});

test('vyerna: sök, artistsida, spellistor och låtradio använder serverns anrop', () => {
  assert.ok(browse, 'apps/apple/Shared/MusicBrowse.swift finns');
  assert.match(browse, /"\/api\/music\/\\\(lib\)\/search", \[URLQueryItem\(name: "q", value: q\)\]/);
  assert.match(browse, /"\/api\/music\/\\\(lib\)\/artists"/);
  assert.match(browse, /"\/api\/music\/artists\/\\\(artist\.id\)"/);
  assert.match(browse, /model\.get\("\/api\/music\/playlists"\)/);
  assert.match(browse, /"\/api\/music\/playlists\/\\\(playlist\.id\)"/);
  assert.match(browse, /PlaylistEdit\.create\(name: /);
  assert.match(browse, /model\.post\("\/api\/music\/playlists", body\)/);
  assert.match(browse, /PlaylistEdit\.add\(/);
  assert.match(browse, /model\.post\("\/api\/music\/playlists\/\\\(p\.id\)\/tracks", body\)/);
  assert.match(browse, /PlaylistEdit\.remove\(/);
  assert.match(browse, /model\.put\("\/api\/music\/playlists\/\\\(playlist\.id\)", body\)/);
  assert.match(browse, /model\.delete\("\/api\/music\/playlists\/\\\(playlist\.id\)"\)/);
  // Låtradio från en låt (menyn), ett album och en artist
  assert.match(browse, /startRadio\(\.init\(trackId: track\.id\)/);
  assert.match(browse + music, /startRadio\(\.init\(albumId: album\.id\)/);
  assert.match(browse, /startRadio\(\.init\(artistId: artist\.id\)/);
  // Musikfliken: sökfältet, länkarna och sidorna
  const view = music.slice(music.indexOf('struct MusicView'), music.indexOf('struct AlbumView'));
  assert.match(view, /if let q = MusicSearchText\.query\(query\), let lib = libs\.first \{\s*MusicSearchResults\(lib: lib\.id, query: q/);
  assert.match(view, /\.searchable\(text: \$query, prompt: "Artister, album och låtar"\)/);
  assert.match(view, /\.navigationDestination\(for: MusicPage\.self\)/);
  assert.match(view, /\.navigationDestination\(for: MArtistLink\.self\)/);
  assert.match(view, /\.navigationDestination\(for: MPlaylist\.self\)/);
});

test('kontraktet: iOS-appens nya musikanrop finns och provas mot servern', () => {
  const ep = contract.endpoints;
  const want = {
    'GET /api/music/:lib/search': '@MSearch.ios', 'GET /api/music/:lib/artists': ['@MArtist.ios'], 'GET /api/music/artists/:arid': '@MArtistDetail.ios',
    'GET /api/music/playlists': ['@MPlaylist.ios'], 'GET /api/music/playlists/:pid': '@MPlaylistDetail.ios', 'POST /api/music/playlists': null,
    'POST /api/music/playlists/:pid/tracks': null, 'PUT /api/music/playlists/:pid': null, 'DELETE /api/music/playlists/:pid': null, 'POST /api/music/radio': '@MRadioReply.ios'
  };
  for (const [k, svar] of Object.entries(want)) {
    assert.ok(ep[k]?.ios, `${k} saknas för iOS`);
    assert.deepEqual(ep[k].ios.svar, svar, k);
    assert.match(ep[k].ios.källa, /apps\/apple\/Shared\/(MusicBrowse|Music)\.swift:\d+/, `${k}: källa`);
  }
  assert.deepEqual(ep['POST /api/music/radio'].ios.body, { trackId: '$låt', count: 25 });
  for (const t of ['MSearch', 'MArtist', 'MArtistDetail', 'MArtistRef', 'MPlaylist', 'MPlaylistDetail', 'MRadioReply']) assert.ok(contract.typer[`${t}.ios`], `typen ${t}.ios`);
});

test('kontraktets källor pekar på rätt rad i Swift-filerna', () => {
  // Varje "Fil.swift:rad" för musiken ska peka på en rad som finns (filen har ändrats: raderna flyttas)
  const lines = (f) => read(...SH, f).split('\n');
  const all = JSON.stringify(contract);
  for (const m of all.matchAll(/apps\/apple\/Shared\/(MusicBrowse\.swift|Music\.swift):(\d+)/g)) {
    assert.ok(+m[2] <= lines(m[1]).length, `${m[1]}:${m[2]} finns inte`);
  }
  // Anropen i MusicBrowse.swift pekar på raden med anropet
  for (const [k, e] of Object.entries(contract.endpoints)) {
    const m = /^apps\/apple\/Shared\/MusicBrowse\.swift:(\d+)/.exec(e.ios?.källa || '');
    if (m) assert.match(lines('MusicBrowse.swift')[+m[1] - 1] || '', /"\/api\/music\//, `${k}: MusicBrowse.swift:${m[1]}`);
  }
  // Typerna pekar på sin struct
  for (const [n, d] of Object.entries(contract.typer)) {
    const m = /^apps\/apple\/Shared\/(MusicBrowse\.swift|Music\.swift):(\d+)/.exec(d.källa);
    if (!m) continue;
    const name = n.replace(/\.ios$/, '');
    if (['TrackPlayURL', 'MQueue', 'PlayURL'].includes(name)) continue;
    assert.match(lines(m[1])[+m[2] - 1] || '', new RegExp(`struct ${name}\\b`), `${n}: ${m[1]}:${m[2]}`);
  }
});
