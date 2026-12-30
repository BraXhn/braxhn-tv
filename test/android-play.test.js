// Android-appen på Google Play (apps/automotive): mål-API, bilens variant för Plays spår för Android Automotive OS
// och signeringen med uppladdningsnyckeln i GitHub Actions. Kotlin och Gradle körs inte här (bara i
// android-automotive.yml), så testet läser byggfilerna, manifesterna och workflowerna.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');
const APP = ['apps', 'automotive'];
const gradle = read(...APP, 'app', 'build.gradle.kts');
const root = read(...APP, 'build.gradle.kts');
const main = read(...APP, 'app', 'src', 'main', 'AndroidManifest.xml');
const bil = read(...APP, 'app', 'src', 'bil', 'AndroidManifest.xml');
const wf = read('.github', 'workflows', 'android-automotive.yml');
const key = read('.github', 'workflows', 'android-uppladdningsnyckel.yml');
const num = (re, s) => { const m = re.exec(s); assert.ok(m, String(re)); return m[1]; };
const ver = (v) => v.split('.').map(Number);
const atLeast = (v, min) => { const a = ver(v), b = ver(min); for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); } return true; };

test('mål-API: targetSdk och compileSdk minst 36 (Google Plays krav från 31 augusti 2026), minSdk oförändrad', () => {
  assert.ok(Number(num(/targetSdk = (\d+)/, gradle)) >= 36, 'targetSdk');
  assert.ok(Number(num(/compileSdk = (\d+)/, gradle)) >= 36, 'compileSdk');
  assert.equal(num(/minSdk = (\d+)/, gradle), '29');
  // API 36 kräver AGP 8.9.1 eller senare; AGP 8.13 kräver Gradle 8.13 eller senare
  const agp = num(/com\.android\.application"\) version "([\d.]+)"/, root);
  assert.ok(atLeast(agp, '8.9.1'), `AGP ${agp}`);
  const g = num(/gradle-version: '([\d.]+)'/, wf);
  if (atLeast(agp, '8.11.0')) assert.ok(atLeast(g, '8.13'), `Gradle ${g} för AGP ${agp}`);
  // Kotlin-pluginen i samma version (Compose-kompilatorn följer Kotlin)
  const kt = [...root.matchAll(/org\.jetbrains\.kotlin[.\w]*"\) version "([\d.]+)"/g)].map(m => m[1]);
  assert.equal(kt.length, 3); assert.equal(new Set(kt).size, 1, 'samma Kotlin-version');
  assert.doesNotMatch(gradle, /kotlinOptions/, 'kotlinOptions fungerar inte i Kotlin 2.2: använd kotlin { compilerOptions }');
});

test('edge-to-edge (tvingas från targetSdk 35) och Bakåt (prediktiv bakåt från targetSdk 36)', () => {
  const kt = read(...APP, 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv', 'MainActivity.kt');
  assert.match(kt, /enableEdgeToEdge\(/);
  // allt innehåll innanför system- och bilens fält, urtag och tangentbord
  assert.match(kt, /Surface\(Modifier\.fillMaxSize\(\), color = Bg\) \{ Box\(Modifier\.fillMaxSize\(\)\.safeDrawingPadding\(\)\) \{ AppRoot\(\) \} \}/);
  const theme = read(...APP, 'app', 'src', 'main', 'res', 'values', 'themes.xml');
  assert.doesNotMatch(theme, /windowOptOutEdgeToEdgeEnforcement/, 'går inte att välja bort med targetSdk 36');
  assert.match(theme, /windowLayoutInDisplayCutoutMode">never</, 'AAOS: aldrig default/shortEdges');
  // Med prediktiv bakåt anropas inte onBackPressed och KEYCODE_BACK skickas inte till appen: Bakåt ska bara gå via
  // BackHandler (OnBackPressedDispatcher), som fungerar likadant med och utan prediktiv bakåt
  const dir = path.join(REPO, ...APP, 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv');
  for (const f of fs.readdirSync(dir)) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(s, /onBackPressed\s*\(|KEYCODE_BACK|Key\.Back\b/, f);
  }
  assert.match(kt, /BackHandler\(enabled = stack\.size > 1\) \{ pop\(\) \}/);
  assert.doesNotMatch(main, /enableOnBackInvokedCallback="false"/);
});

test('bilens variant: kräver bil för Plays bilspår, den vanliga kräver det inte (TV och telefon)', () => {
  assert.match(main, /<uses-feature android:name="android\.hardware\.type\.automotive" android:required="false" \/>/);
  assert.match(bil, /<uses-feature android:name="android\.hardware\.type\.automotive" android:required="true"\s+tools:replace="android:required" \/>/);
  assert.match(gradle, /create\("vanlig"\) \{ dimension = "plats" \}/);
  assert.match(gradle, /create\("bil"\) \{\s+dimension = "plats"\s+versionCode = 1_000_000 \+ APP_VERSION_CODE/);
  assert.match(gradle, /versionCode = APP_VERSION_CODE/);
  assert.ok(Number(num(/val APP_VERSION_CODE = (\d+)/, gradle)) >= 7, 'versionCode höjd');
  assert.doesNotMatch(gradle, /applicationIdSuffix/, 'samma applicationId: en butikssida för bil, TV och telefon');
  // Funktioner som bilar saknar får inte krävas (Plays krav för Android Automotive OS)
  for (const f of ['wifi', 'screen.portrait', 'screen.landscape', 'camera'])
    assert.match(main, new RegExp(`android\\.hardware\\.${f.replace('.', '\\.')}" android:required="false"`), f);
  for (const m of [main, bil]) assert.doesNotMatch(m, /android:name="distractionOptimized"/, 'videoappar får inte vara distraction optimized');
  assert.match(main, /android:appCategory="video"/);
  // Workflowen bygger bilens AAB, kontrollerar manifesten och laddar upp den
  assert.match(wf, /gradle --no-daemon testVanligReleaseUnitTest assembleVanligRelease bundleVanligRelease bundleBilRelease/);
  assert.match(wf, /outputs\/bundle\/bilRelease\/\*\.aab/);
  assert.match(wf, /outputs\/apk\/vanlig\/release\/\*\.apk/);
  assert.match(wf, /Google Plays bilspår kräver required="true"/);
});

test('signeringen: två hemligheter räcker, debug utan nyckel, stopp om nyckeln finns delvis', () => {
  assert.match(gradle, /keyAlias = env\("BRAXHN_KEY_ALIAS"\) \?: "braxhn"/);
  assert.match(gradle, /keyPassword = env\("BRAXHN_KEY_PASSWORD"\) \?: pw/);
  assert.match(gradle, /takeIf \{ it\.isNotBlank\(\) \}/, 'GitHub ger tom sträng för en hemlighet som saknas');
  assert.match(gradle, /signingConfig = if \(rel\.storeFile != null\) rel else signingConfigs\.getByName\("debug"\)/);
  assert.match(wf, /if \[ -z "\$KEYSTORE_B64" \] && \[ -z "\$KEYSTORE_PASSWORD" \]; then[\s\S]*?exit 0/);
  assert.match(wf, /BRAXHN_KEYSTORE_B64 saknas[^\n]*exit 1/);
  assert.match(wf, /BRAXHN_KEYSTORE_PASSWORD saknas[^\n]*exit 1/);
  assert.match(wf, /CN=Android Debug/);
  assert.match(wf, /MED_NYCKEL/);
  // Nyckeljobbet: PKCS12, RSA 4096, alias braxhn, lång giltighet, kort lagring, svenskt fel utan lösenord
  assert.match(key, /^on:\n  workflow_dispatch:\n/m);
  assert.match(key, /-storetype PKCS12/);
  assert.match(key, /-alias braxhn -keyalg RSA -keysize 4096 -validity (\d+)/);
  assert.ok(Number(num(/-validity (\d+)/, key)) >= 9125, 'minst 25 år');
  assert.match(key, /retention-days: 1\n/);
  assert.match(key, /BRAXHN_KEYSTORE_PASSWORD saknas[^\n]*\n\s+exit 1/);
  assert.match(key, /BRAXHN_KEYSTORE_B64\.txt/);
});

test('signeringen skriver aldrig ut hemligheterna', () => {
  for (const [name, s] of [['android-automotive.yml', wf], ['android-uppladdningsnyckel.yml', key]]) {
    // Hemligheter bara som env-värden, aldrig i själva kommandot (då hamnar de i skalskriptet)
    for (const line of s.split('\n').filter(l => l.includes('secrets.')))
      assert.match(line, /^\s+[A-Z0-9_]+: \$\{\{ secrets\.[A-Z0-9_]+( != '')? \}\}$/, `${name}: ${line.trim()}`);
    assert.doesNotMatch(s, /set -x|bash -x/, name);
    // Lösenordet bara via :env till keytool, aldrig på kommandoraden eller i en utskrift
    assert.doesNotMatch(s, /-(store|key)pass "?\$/, name);
    assert.doesNotMatch(s, /(echo|printf|cat)[^\n|]*\$\{?(LOSENORD|KEYSTORE_PASSWORD|BRAXHN_KEYSTORE_PASSWORD|BRAXHN_KEY_PASSWORD)\b/, name);
    // Nyckeln: base64-texten går bara till en fil (nyckeljobbet) eller avkodad till en fil (bygget)
    for (const line of s.split('\n').filter(l => /\$\{?KEYSTORE_B64\b/.test(l)))
      assert.match(line, /\[ -z "\$KEYSTORE_B64" \]|\| base64 -d > /, `${name}: ${line.trim()}`);
    assert.doesNotMatch(s, /cat [^\n]*(\.txt|\.p12)|base64 -w0 [^\n>]*$/m, name);
    // Fasta versioner av actions (som de andra workflowerna)
    for (const m of s.matchAll(/uses: ([^\s]+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${name}: ${m[1]}`);
  }
  assert.match(key, /-storepass:env LOSENORD -keypass:env LOSENORD > \/dev\/null 2>&1/);
  assert.match(wf, /printf '%s' "\$KEYSTORE_B64" \| tr -d ' \\r\\n' \| base64 -d > "\$RUNNER_TEMP\/release\.p12"/);
  assert.match(wf, /-storepass:env KEYSTORE_PASSWORD > \/dev\/null 2>&1/);
  assert.match(wf, /rm -f "\$RUNNER_TEMP\/release\.p12"/);
});
