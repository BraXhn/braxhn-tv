// CarPlay i iPhone-appen (apps/apple): scenen i Info.plist bredvid appens vanliga fönster, rätten
// com.apple.developer.carplay-audio avstängd som standard (bara med repots variabel CARPLAY_AUDIO), uppspelningen genom
// appens egna spelare (MusicPlayer, SpokenPlayer), CarPlays gränser och texterna på svenska och engelska. Läser bara
// filer – ingen Xcode. Kärnan provas med XCTest i Tests/CarPlayCoreTests.swift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');
const project = read('apps', 'apple', 'project.yml');
const ci = read('.github', 'workflows', 'apple.yml');
const release = read('.github', 'workflows', 'apple-release.yml');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const code = (s) => s.split('\n').map(l => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');
const carplay = code(shared('CarPlay.swift'));
const core = code(shared('CarPlayCore.swift'));

function target(name) {
  const i = project.indexOf(`\n  ${name}:\n`);
  assert.ok(i > 0, name);
  const rest = project.slice(i + 1);
  const next = rest.slice(1).search(/\n  [A-Za-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('Info.plist: CarPlay-scenen finns bara i iPhone/iPad-appen, och appens vanliga fönster är kvar', () => {
  const ios = target('BraXhnTV-iOS'), tv = target('BraXhnTV-tvOS');
  assert.match(ios, /UIApplicationSceneManifest:\n\s+UIApplicationSupportsMultipleScenes: true\n\s+UISceneConfigurations:\n\s+CPTemplateApplicationSceneSessionRoleApplication:\n\s+- UISceneClassName: CPTemplateApplicationScene\n\s+UISceneConfigurationName: CarPlay\n\s+UISceneDelegateClassName: \$\(PRODUCT_MODULE_NAME\)\.CarPlayScene/);
  // SwiftUI skapar telefonens fönster själv: ingen egen fönsterscen som skulle ta över WindowGroup
  assert.doesNotMatch(ios, /UIWindowSceneSessionRoleApplication/);
  assert.doesNotMatch(tv, /CarPlay|UIApplicationSceneManifest/);
  assert.match(shared('BraXhnTVApp.swift'), /@main\nstruct BraXhnTVApp: App \{[\s\S]*WindowGroup \{/);
  // Bilen kan starta appen utan fönstret: samma modell i båda
  assert.match(shared('BraXhnTVApp.swift'), /@StateObject private var model = AppModel\.shared\n/);
  assert.match(shared('AppModel.swift'), /extension AppModel \{[\s\S]*static let shared = AppModel\(\)\n\}\n$/);
  assert.match(carplay, /final class CarPlayScene: UIResponder, CPTemplateApplicationSceneDelegate \{[\s\S]*CarPlayUI\(controller: interfaceController, model: AppModel\.shared\)/);
  // CarPlay finns inte på Apple TV: koden kompileras bara för iOS
  assert.match(shared('CarPlay.swift'), /^#if os\(iOS\)\nimport CarPlay\n[\s\S]*\n#endif\n$/);
  // CI kontrollerar scenen i arkivets Info.plist
  assert.match(ci, /CPTemplateApplicationSceneSessionRoleApplication:0:UISceneDelegateClassName' "\$APP\/Info\.plist" \| grep -q 'CarPlayScene\$'/);
});

test('rätten com.apple.developer.carplay-audio är avstängd som standard och slås på med variabeln CARPLAY_AUDIO', () => {
  const ent = read('apps', 'apple', 'iOS', 'BraXhnTV.entitlements');
  assert.doesNotMatch(ent, /carplay/i, 'inte i rättighetsfilen');
  assert.doesNotMatch(project.replace(/#.*$/gm, ''), /carplay-audio/, 'inte i project.yml (utom kommentarer)');
  const add = "/usr/libexec/PlistBuddy -c 'Add :com.apple.developer.carplay-audio bool true' iOS/BraXhnTV.entitlements";
  for (const [name, wf] of [['apple.yml', ci], ['apple-release.yml', release]]) {
    assert.match(wf, /CARPLAY_AUDIO: \$\{\{ vars\.CARPLAY_AUDIO \}\}/, `${name}: variabeln från repots inställningar`);
    const lines = wf.split('\n').filter(l => l.includes('carplay-audio bool true'));
    assert.equal(lines.length, 1, `${name}: rätten läggs till på ett ställe`);
    assert.ok(lines[0].includes(add), `${name}: ${lines[0]}`);
  }
  // Släppflödet: bara för iOS och bara med variabeln, före den lokala signeringen och exporten
  const at = release.indexOf(add), sign = release.indexOf('--entitlements iOS/BraXhnTV.entitlements'), exp = release.indexOf('-exportArchive');
  assert.ok(at > 0 && at < sign && sign < exp, 'rätten före signeringen, signeringen före exporten');
  assert.match(release, /if \[ "\$\{\{ matrix\.namn \}\}" = "iOS" \] && \[ "\$\{CARPLAY_AUDIO:-\}" = "1" \]; then\n\s+\/usr\/libexec\/PlistBuddy -c 'Add :com\.apple\.developer\.carplay-audio/);
  assert.match(release, /grep -q carplay-audio \|\| \{ echo "::error::CarPlay-rätten saknas i arkivet"/);
  // CI: rätten finns med variabeln och saknas utan den
  assert.match(ci, /if \[ "\$CARPLAY_AUDIO" = "1" \]; then \/usr\/libexec\/PlistBuddy/);
  assert.match(ci, /elif grep -q carplay-audio ent\.txt; then echo "::error::CarPlay-rätten finns i arkivet fast CARPLAY_AUDIO inte är 1"; exit 1; fi/);
  // README säger vad ägaren gör hos Apple
  const readme = read('apps', 'apple', 'README.md');
  assert.match(readme, /## CarPlay[\s\S]*developer\.apple\.com\/contact\/carplay[\s\S]*CarPlay Audio App[\s\S]*`CARPLAY_AUDIO`, värde `1`/);
});

test('uppspelningen går genom appens egna spelare (ingen ny spelare i CarPlay)', () => {
  assert.doesNotMatch(carplay, /AVPlayer|AVQueuePlayer|AVAudioPlayer|AVPlayerItem/, 'CarPlay spelar inget själv');
  assert.match(carplay, /MusicPlayer\.shared\.play\(list, at: i, model: self\.model\)/);
  assert.match(carplay, /MusicPlayer\.shared\.play\(tracks, at: Int\.random\(in: 0\.\.<tracks\.count\), model: self\.model, shuffle: true\)/);
  assert.match(carplay, /await SpokenPlayer\.shared\.play\(book: id, model: model\)/);
  assert.match(carplay, /await SpokenPlayer\.shared\.play\(episode: e, model: model\)/);
  assert.match(carplay, /CPNowPlayingTemplate\.shared/);
  assert.match(carplay, /CPNowPlayingPlaybackRateButton[\s\S]*CarPlayCore\.nextSpeed\(sp\.speed\)/);
  assert.match(carplay, /CPNowPlayingShuffleButton \{ _ in Task \{ @MainActor in MusicPlayer\.shared\.toggleShuffle\(\) \} \}/);
  assert.match(carplay, /CPNowPlayingRepeatButton \{ _ in Task \{ @MainActor in MusicPlayer\.shared\.cycleRepeat\(\) \} \}/);
  assert.match(carplay, /MusicPlayer\.shared\.jump\(to: start \+ i\)/);
  // Startad av bilen: nedladdningarna för profilen, profilen och musikkön som fönstret annars ordnar
  assert.match(carplay, /func start\(\) \{[\s\S]*OfflineProfile\.changed\(model\)[\s\S]*await MusicPlayer\.shared\.restore\(model: model\)/);
  // Bara ljud: inget från videospelaren
  assert.doesNotMatch(carplay, /PlayerView|PlayerModel|\/playback/);
  // Videon har kvar AirPlay (Apple tillåter bara video i bilen via AirPlay när den står parkerad)
  assert.match(shared('Player.swift'), /player\.allowsExternalPlayback = true/);
  assert.doesNotMatch(code(shared('Player.swift')), /allowsExternalPlayback = false/);
});

test('flikarna, inloggningen, utan nät och CarPlays gränser', () => {
  assert.match(core, /static func tabs\(kid: Bool\) -> \[Tab\] \{\n\s+kid \? \[\.resume, \.music, \.books\] : Tab\.allCases/);
  assert.match(core, /case resume, music, podcasts, books/);
  assert.match(carplay, /CPTabBarTemplate\(templates: lists\)/);
  // Inte inloggad: beskedet att logga in på telefonen
  assert.match(carplay, /guard model\.isLoggedIn else \{[\s\S]*CarPlayCore\.loginTitle\(tr: L\)/);
  // Utan svar från servern: det som är nedladdat (böcker, avsnitt, album)
  assert.equal((carplay.match(/CarPlayCore\.offline\(status: \(error as\? APIError\)\?\.status\)/g) || []).length, 5);
  assert.match(carplay, /AudioDownloads\.shared\.albums/);
  assert.match(carplay, /dl\.spoken\.map/);
  // Varje lista håller sig inom bilens gränser
  for (const m of carplay.matchAll(/CPListSection\(items: ([^\n]+)/g)) {
    const ok = /capped\(|\$0\.items|\[shuffle\] \+ rows|\[msg, retry\]|^items\b/.test(m[1]);
    assert.ok(ok, `lista utan gräns: ${m[1]}`);
  }
  const fits = [...carplay.matchAll(/CarPlayCore\.fit\(\[[\s\S]*?\], max[^\n]*/g)];
  assert.equal(fits.length, (carplay.match(/CarPlayCore\.fit\(/g) || []).length);
  for (const m of fits) assert.match(m[0], /maxItems: CPListTemplate\.maximumItemCount, maxSections: CPListTemplate\.maximumSectionCount/);
  assert.match(carplay, /let items = CarPlayCore\.capped\(/);
  // Bilderna med appens bildhämtning (bildtoken, cachen och nedladdade omslag)
  assert.match(carplay, /ArtCache\.shared\.image\(url/);
  assert.match(carplay, /await model\.refreshImageToken\(\)/);
});

test('kärnan är ren och provas i CoreTests; texterna finns på engelska', () => {
  assert.doesNotMatch(shared('CarPlayCore.swift'), /import (UIKit|SwiftUI|CarPlay|MediaPlayer)/);
  assert.match(target('CoreTests'), /- path: Shared\/CarPlayCore\.swift/);
  assert.ok(fs.existsSync(path.join(REPO, 'apps', 'apple', 'Tests', 'CarPlayCoreTests.swift')));
  const en = read('apps', 'apple', 'Shared', 'Resources', 'en.lproj', 'Localizable.strings');
  const keys = new Set([...en.matchAll(/^"((?:[^"\\]|\\.)*)"\s*=/gm)].map(m => m[1]));
  const used = [...core.matchAll(/\btr\("((?:[^"\\]|\\.)*)"\)/g), ...carplay.matchAll(/\bL\("((?:[^"\\]|\\.)*)"\)/g)].map(m => m[1]);
  assert.ok(used.length > 15);
  assert.deepEqual([...new Set(used)].filter(k => !keys.has(k)), [], 'saknas i en.lproj/Localizable.strings');
  // Kärnans texter går genom L i appen
  const untranslated = carplay.split('\n').filter(l => /CarPlayCore\.(loginTitle|offlineNote|emptyText|resumeDetail|episodeDetail|bookDetail|podcastDetail|tracksText|title)\(/.test(l) && !/tr: L\)/.test(l));
  assert.deepEqual(untranslated, []);
  // Ändringsloggen nämner CarPlay och Apples rättighet (under Ej utgiven eller i en utgiven version)
  assert.match(read('CHANGELOG.md'), /CarPlay[\s\S]*Apple/);
});
