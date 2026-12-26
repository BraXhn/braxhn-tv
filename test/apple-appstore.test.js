// App Store: det som Apple kräver av appen och släppflödet (apps/apple/APPSTORE.md). Läser bara filer – Xcode behövs inte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');
const project = read('apps', 'apple', 'project.yml');
const release = read('.github', 'workflows', 'apple-release.yml');

/** Ett mål i project.yml (texten från "  <namn>:" till nästa mål på samma nivå) */
function target(name) {
  const i = project.indexOf(`\n  ${name}:\n`);
  assert.ok(i > 0, name);
  const rest = project.slice(i + 1);
  const next = rest.slice(1).search(/\n  [A-Za-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('appen: exportregler besvarade, samma app-id för iPhone/iPad och Apple TV', () => {
  const ios = target('BraXhnTV-iOS'), tv = target('BraXhnTV-tvOS');
  for (const t of [ios, tv]) {
    assert.match(t, /ITSAppUsesNonExemptEncryption: false/);
    assert.match(t, /NSLocalNetworkUsageDescription: \S/);
  }
  const id = (t) => t.match(/PRODUCT_BUNDLE_IDENTIFIER: (\S+)/)[1];
  assert.equal(id(ios), 'net.braxhn.tv');
  assert.equal(id(tv), id(ios), 'Universal Purchase: en app i App Store');
  // Donationsraden är aldrig påslagen i projektet (Apples regel 3.2.1(vi))
  assert.doesNotMatch(project.split('\n').filter(l => !l.trim().startsWith('#')).join('\n'), /DONATION_LINK/);
});

test('integritetsmanifestet: ingen spårning, samma insamlade uppgifter som i App Store Connect', () => {
  const p = read('apps', 'apple', 'Shared', 'PrivacyInfo.xcprivacy');
  assert.match(p, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  const typer = [...p.matchAll(/<string>NSPrivacyCollectedDataType(\w+)<\/string>/g)].map(m => m[1]).filter(t => !t.startsWith('Purpose'));
  assert.deepEqual(typer.sort(), ['CustomerSupport', 'OtherDiagnosticData', 'ProductInteraction']);
  assert.doesNotMatch(p, /<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>/);
  assert.doesNotMatch(p, /<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<true\/>/);
  assert.equal((p.match(/NSPrivacyCollectedDataTypePurposeAppFunctionality/g) || []).length, 3);
  const policy = read('docs', 'integritet-appar.md');
  assert.match(policy, /Integritetspolicy/); assert.match(policy, /Privacy policy/);
  assert.match(read('apps', 'apple', 'APPSTORE.md'), /docs\/integritet-appar\.md/);
});

test('släppflödet: bara för hand från main, låsta actions, nyckeln stannar i körningen', () => {
  assert.match(release, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(release, /^\s+(push|pull_request|pull_request_target|schedule):/m);
  assert.match(release, /if: github\.ref == 'refs\/heads\/main'/);
  assert.match(release, /permissions:\n  contents: read/);
  for (const u of release.matchAll(/uses: (\S+)/g)) assert.match(u[1], /@[0-9a-f]{40}$/, `${u[1]} ska vara låst på commit`);
  // Hemligheterna läses bara via env, skrivs aldrig ut, och nyckelfilen tas bort även när något fallerar
  assert.doesNotMatch(release, /echo[^\n]*\$\{?(P8|KEY_ID|ISSUER|TEAM)\b/);
  assert.doesNotMatch(release, /run:[^\n]*secrets\./);
  assert.match(release, /umask 077/);
  assert.match(release, /if: always\(\)\n\s+run: rm -f "\$RUNNER_TEMP"\/AuthKey_\*\.p8/);
  // Version från servern, stigande byggnummer, stopp för donationsraden
  assert.match(release, /require\('\.\.\/\.\.\/package\.json'\)\.version/);
  assert.match(release, /CURRENT_PROJECT_VERSION="\$BUILD"/);
  assert.match(release, /github\.run_number/);
  assert.match(release, /DONATION_LINK/);
  assert.match(release, /<string>app-store-connect<\/string>/);
});

test('versionen i Info.plist kommer från bygginställningarna och kontrolleras före uppladdning', () => {
  const y = read('apps', 'apple', 'project.yml');
  assert.equal((y.match(/CFBundleShortVersionString: \$\(MARKETING_VERSION\)/g) || []).length, 2, 'iOS och tvOS');
  assert.equal((y.match(/CFBundleVersion: \$\(CURRENT_PROJECT_VERSION\)/g) || []).length, 2, 'iOS och tvOS');
  const w = read('.github', 'workflows', 'apple-release.yml');
  const kontroll = w.indexOf('Print :CFBundleShortVersionString'), export_ = w.indexOf('-exportArchive');
  assert.ok(kontroll > 0 && kontroll < export_, 'versionen kontrolleras före exporten');
});
