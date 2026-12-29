// Push-notiser i iPhone/iPad-appen (apps/apple): rätten aps-environment i projektet och arkivet, förmågan på app-id:t
// (apps/apple/appstore/push-capability.mjs mot en låtsad App Store Connect på localhost) och appens kod: token till
// /api/push/register med rätt miljö, glöms vid utloggning, ett tryck öppnar ärendet. Läser bara filer – ingen Xcode.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { run, BUNDLE_ID, CAPABILITY } from '../apps/apple/appstore/push-capability.mjs';

const REPO = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');
const project = read('apps', 'apple', 'project.yml');
const release = read('.github', 'workflows', 'apple-release.yml');
const ci = read('.github', 'workflows', 'apple.yml');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const code = (s) => s.split('\n').map(l => l.replace(/(^|[^:"])\/\/.*$/, '$1')).join('\n');

function target(name) {
  const i = project.indexOf(`\n  ${name}:\n`);
  assert.ok(i > 0, name);
  const rest = project.slice(i + 1);
  const next = rest.slice(1).search(/\n  [A-Za-z][\w-]*:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

test('projektet: iPhone/iPad-appen har aps-environment, Apple TV inte; kärnan provas i CoreTests', () => {
  const ios = target('BraXhnTV-iOS'), tv = target('BraXhnTV-tvOS');
  assert.match(ios, /entitlements:\n\s+path: iOS\/BraXhnTV\.entitlements\n\s+properties:\n\s+aps-environment: development/);
  assert.doesNotMatch(tv, /entitlements|aps-environment/);
  const ent = read('apps', 'apple', 'iOS', 'BraXhnTV.entitlements');
  assert.match(ent, /<key>aps-environment<\/key>\s*<string>development<\/string>/);
  assert.match(target('CoreTests'), /- path: Shared\/PushCore\.swift/);
  assert.ok(fs.existsSync(path.join(REPO, 'apps', 'apple', 'Tests', 'PushCoreTests.swift')));
  // PushCore är ren (bara Foundation) och får inte använda UIKit
  assert.doesNotMatch(shared('PushCore.swift'), /import (UIKit|SwiftUI|UserNotifications)/);
});

test('släppflödet: push-förmågan slås på före exporten och arkivet signeras lokalt med rättigheterna', () => {
  const cap = release.indexOf('push-capability.mjs'), sign = release.indexOf('--entitlements iOS/BraXhnTV.entitlements'), exp = release.indexOf('-exportArchive');
  const check = release.indexOf('Print :CFBundleShortVersionString');
  assert.ok(cap > 0 && cap < exp, 'förmågan före exporten');
  assert.ok(sign > check && sign < exp, 'signeringen efter versionskontrollen och före exporten');
  assert.match(release, /name: Push Notifications på app-id:t\n\s+id: push\n\s+if: steps\.val\.outputs\.kor == '1' && matrix\.namn == 'iOS'/);
  // Rätten läggs bara in när förmågan säkert är påslagen – annars byggs appen utan push i stället för att exporten stoppar
  assert.match(release, /grep -q 'Push Notifications är \\\(redan\\\|nu\\\) påslaget'; then echo "pa=1" >> "\$GITHUB_OUTPUT"/);
  assert.match(release, /if \[ "\$\{\{ matrix\.namn \}\}" = "iOS" \] && \[ "\$\{\{ steps\.push\.outputs\.pa \}\}" = "1" \]; then\n\s+codesign --force --sign - /);
  assert.match(release, /grep -q aps-environment/);
  // Nyckelfilen läggs där det sista steget tar bort den
  assert.match(release, /APPSTORE_KEY_PATH="\$RUNNER_TEMP\/AuthKey_push\.p8"/);
  assert.match(release, /rm -f "\$RUNNER_TEMP"\/AuthKey_\*\.p8/);
  assert.doesNotMatch(release, /push-capability\.mjs --strikt/, 'förmågan stoppar aldrig uppladdningen');
  // CI provar samma arkiv och signering
  assert.match(ci, /arkiv:[\s\S]*CODE_SIGNING_ALLOWED=NO[\s\S]*--entitlements iOS\/BraXhnTV\.entitlements[\s\S]*grep -q aps-environment/);
  for (const u of ci.matchAll(/uses: (\S+)/g)) assert.match(u[1], /@[0-9a-f]{40}$/);
});

test('appen: token till /api/push/register med rätt miljö, registreras vid start och inloggning, glöms vid utloggning, tryck öppnar ärendet', () => {
  const push = code(shared('Push.swift')), app = code(shared('BraXhnTVApp.swift')), model = code(shared('AppModel.swift')), core = code(shared('PushCore.swift'));
  assert.match(push, /m\.post\("\/api\/push\/register", PushCore\.registerBody\(/);
  assert.match(push, /#if DEBUG\n\s+let env = PushCore\.environment\(debug: true\)\n\s+#else\n\s+let env = PushCore\.environment\(debug: false\)/);
  assert.match(core, /debug \? "sandbox" : "production"/);
  // Bara efter tillåtelse
  assert.match(push, /status == \.authorized[\s\S]*registerForRemoteNotifications\(\)/);
  assert.match(push, /deleteWithBody\("\/api\/push\/register"/);
  assert.match(app, /didRegisterForRemoteNotificationsWithDeviceToken[\s\S]*PushRegistration\.shared\.didRegister/);
  // En enda mottagare av notiser i appen (SupportWatch.swift): ett tryck på en push öppnar ärendet
  const watch = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../apps/apple/Shared/SupportWatch.swift'), 'utf8');
  assert.match(watch, /didReceive response[\s\S]*PushCore\.target\(info\)[\s\S]*SupportWatch\.shared\.show\(ticket: id\)/);
  assert.doesNotMatch(app, /UNUserNotificationCenter\.current\(\)\.delegate = self/);
  assert.match(app, /\.onReceive\(model\.\$token\) \{ _ in PushRegistration\.shared\.sync\(model\) \}/);
  assert.match(app, /TicketsView\(\)/);
  assert.match(model, /@Published var openSupportTicket: Int\?/);
  assert.match(model, /func logout\(\) \{[\s\S]*?PushRegistration\.shared\.loggedOut\(\)[\s\S]*?\n    \}/);
  assert.match(code(shared('Feedback.swift')), /PushRegistration\.shared\.ask\(self\)/);
  assert.match(push, /case \.supportTicket\(let id\) = PushCore\.target\(info\)/);
  // kind support öppnar ärendet, kind request (önskningar, test/apple-requests.test.js) Önskningar
  assert.match(core, /let kind = info\["kind"\] as\? String\n\s+guard kind == "support" \|\| kind == "request"/);
  // Samma kontrakt som servern
  const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
  for (const k of ['POST /api/push/register', 'DELETE /api/push/register']) assert.ok(contract.endpoints[k]?.ios, k);
});

// ---------- förmågan på app-id:t mot en låtsad App Store Connect ----------
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'asc-push-'));
const KEYFILE = path.join(TMP, 'AuthKey_TEST.p8');
fs.writeFileSync(KEYFILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const state = { caps: [], calls: [], deny: false, bundles: true };
const asc = http.createServer((q, s) => {
  let body = ''; q.on('data', d => body += d);
  q.on('end', () => {
    const [h, b, sig] = String(q.headers.authorization || '').replace(/^Bearer /, '').split('.');
    const ok = sig && crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'));
    state.calls.push({ method: q.method, url: q.url, body: body ? JSON.parse(body) : null, jwtOk: ok });
    const out = (code, j) => { s.writeHead(code, { 'content-type': 'application/json' }); s.end(JSON.stringify(j)); };
    if (!ok) return out(401, { errors: [{ title: 'Ej inloggad' }] });
    const u = new URL(q.url, 'http://x');
    if (q.method === 'GET' && u.pathname === '/v1/bundleIds') {
      assert.equal(u.searchParams.get('filter[identifier]'), BUNDLE_ID);
      return out(200, { data: state.bundles ? [{ id: 'B2', attributes: { identifier: 'net.braxhn.tv.coretests', platform: 'MAC_OS' } }, { id: 'B1', attributes: { identifier: BUNDLE_ID, platform: 'IOS' } }] : [] });
    }
    if (q.method === 'GET' && u.pathname === '/v1/bundleIds/B1/bundleIdCapabilities') return out(200, { data: state.caps.map((c, i) => ({ id: 'C' + i, attributes: { capabilityType: c } })) });
    if (q.method === 'POST' && u.pathname === '/v1/bundleIdCapabilities') {
      if (state.deny) return out(403, { errors: [{ title: 'Forbidden', detail: 'The API key in use does not allow this request' }] });
      state.caps.push(JSON.parse(body).data.attributes.capabilityType);
      return out(201, { data: { id: 'C9' } });
    }
    out(404, { errors: [{ title: 'Not found' }] });
  });
});
const ENV = { APPSTORE_KEY_ID: 'KEY123', APPSTORE_ISSUER_ID: 'ISSUER-1', APPSTORE_KEY_PATH: KEYFILE };
before(() => new Promise(r => asc.listen(0, '127.0.0.1', () => { ENV.BRAXHN_ASC_TESTSERVER = `http://127.0.0.1:${asc.address().port}`; r(); })));
after(() => { asc.close(); fs.rmSync(TMP, { recursive: true, force: true }); });

test('förmågan: slås på när den saknas, rörs inte när den finns, bara de tre tillåtna anropen', async () => {
  state.caps = ['GAME_CENTER']; state.calls = []; state.deny = false;
  const logs = [];
  assert.deepEqual(await run({ env: ENV, log: (l) => logs.push(l) }), { changed: true });
  assert.deepEqual(state.calls.map(c => `${c.method} ${c.url.split('?')[0]}`), ['GET /v1/bundleIds', 'GET /v1/bundleIds/B1/bundleIdCapabilities', 'POST /v1/bundleIdCapabilities']);
  // Förmågorna läses utan frågedel – Apple svarar 400 på limit där (släppet av 1.7.1)
  assert.ok(!state.calls[1].url.includes('?'), state.calls[1].url);
  assert.ok(state.calls.every(c => c.jwtOk), 'rätt signerad token');
  assert.deepEqual(state.calls[2].body, { data: { type: 'bundleIdCapabilities', attributes: { capabilityType: CAPABILITY, settings: [] }, relationships: { bundleId: { data: { type: 'bundleIds', id: 'B1' } } } } });
  assert.match(logs.join('\n'), /nu påslaget/);
  state.calls = [];
  assert.deepEqual(await run({ env: ENV, log: () => {} }), { changed: false });
  assert.equal(state.calls.filter(c => c.method === 'POST').length, 0);
  // Utan app-id: tydligt fel
  state.bundles = false;
  await assert.rejects(run({ env: ENV, log: () => {} }), /finns inte under Identifiers/);
  state.bundles = true;
  // Testservern måste vara lokal
  await assert.rejects(run({ env: { ...ENV, BRAXHN_ASC_TESTSERVER: 'https://example.com' }, log: () => {} }), /egna datorn/);
});

test('förmågan: nekad nyckel ger en varning med vad ägaren gör för hand och stoppar inte flödet (utan --strikt)', async () => {
  state.caps = []; state.deny = true;
  const exec = (args) => new Promise(ok => execFile(process.execPath, [path.join(REPO, 'apps', 'apple', 'appstore', 'push-capability.mjs'), ...args], { env: { ...process.env, ...ENV } }, (e, out, err) => ok({ code: e ? e.code : 0, out, err })));
  const r = await exec([]);
  assert.equal(r.code, 0);
  assert.match(r.err, /^::warning::.*403.*Certificates, Identifiers & Profiles.*Push Notifications/s);
  assert.ok(!r.err.includes('PRIVATE KEY'));
  const strict = await exec(['--strikt']);
  assert.equal(strict.code, 1);
  assert.match(strict.err, /^::error::/);
  state.deny = false;
});
