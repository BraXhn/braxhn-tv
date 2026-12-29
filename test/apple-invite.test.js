// Inbjudan öppnas i iPhone- och iPad-appen: webbens inbjudningssida (web/js/views/login.js) har knappen Öppna i
// BraXhn TV-appen med braxhntv://invite?server=…&token=…, och appen (apps/apple/Shared/InviteLinkCore.swift,
// Invite.swift) fyller i serverns adress och visar Skapa ditt konto. Swift kompileras inte här (bara i GitHub Actions,
// där Tests/InviteLinkCoreTests.swift kör kärnan). Här: statiska kontroller av att webben, appen, servern och
// kontraktet talar om samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('InviteLinkCore.swift');
const ui = shared('Invite.swift');
const app = shared('BraXhnTVApp.swift');
const project = read('apps', 'apple', 'project.yml');
const login = read('web', 'js', 'views', 'login.js');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const target = (name) => { const s = project.slice(project.indexOf(`\n  ${name}:`) + 1); return s.slice(0, s.search(/\n {2}\S/)); };

test('ren kärna: InviteLinkCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = target('CoreTests');
  assert.match(tests, /- path: Shared\/InviteLinkCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'InviteLinkCoreTests.swift'), /final class InviteLinkCoreTests: XCTestCase/);
});

test('URL-schemat braxhntv finns bara i iPhone/iPad-appen, och Apple TV bygger utan länkarna', () => {
  const scheme = /static let scheme = "(\w+)"/.exec(core)?.[1];
  assert.equal(scheme, 'braxhntv');
  assert.match(target('BraXhnTV-iOS'), /CFBundleURLTypes:\n\s+- CFBundleURLName: net\.braxhn\.tv\.link\n\s+CFBundleURLSchemes: \[braxhntv\]/);
  assert.doesNotMatch(target('BraXhnTV-tvOS'), /CFBundleURL/);
  // Hela vyn och länkhanteringen bara på iPhone/iPad
  const body = ui.replace(/^\s*\/\/.*$/gm, '').trim();
  assert.match(body, /^import SwiftUI\s+#if os\(iOS\)/);
  assert.match(body, /#endif$/);
  assert.match(app, /#if os\(iOS\)\n\s*@UIApplicationDelegateAdaptor[^\n]*\n\s*\/\/\/[^\n]*\n\s*@StateObject private var links = AppLinks\.shared\n\s*#endif/);
  assert.match(app, /#if os\(iOS\)\n\s*\/\/[^\n]*\n\s*\.id\(links\.generation\)\n\s*#endif/);
  assert.match(app, /#if os\(iOS\)\n\s*\/\/[^\n]*\n\s*\.modifier\(AppLinkHandling\(model: model\)\)\n\s*#endif/);
  assert.match(ui, /\.onOpenURL \{ links\.open\(\$0, model: model\) \}/);
  // Inloggningsflikens egen adress (Sso.swift) är inte schemat för länkarna
  assert.notEqual(/static let scheme = "([^"]+)"/.exec(shared('SsoCore.swift'))?.[1], scheme);
});

test('webben bygger länken som appen läser', () => {
  const scheme = /static let scheme = "(\w+)"/.exec(core)[1];
  assert.ok(login.includes(`\`${scheme}://invite?server=\${encodeURIComponent(origin)}&token=\${token}\``), 'länken i login.js');
  assert.match(login, /appInviteLink\(location\.origin, tm\)/);
  // Bara på iPhone och iPad, och bara med en giltig inbjudan (efter kontrollen av svaret)
  const view = login.slice(login.indexOf('views.invite = '), login.indexOf('views.profiles = '));
  assert.ok(view.indexOf('isIOS() ?') > view.indexOf('if (!r?.ok)'), 'knappen visas först när inbjudan är giltig');
  for (const n of ['invite', 'connect']) assert.match(core, new RegExp(`case "${n}":`));
  for (const n of ['server', 'token']) assert.match(core, new RegExp(`one\\("${n}"\\)`));
  // Samma form på token som servern
  assert.match(read('server', 'invites.js'), /\^\[a-f0-9\]\{64\}\$/);
  assert.match(core, /t\.count == 64 && t\.allSatisfy \{ ok\.contains\(\$0\) \}/);
  assert.match(core, /let ok = Set\("0123456789abcdef"\)/);
});

test('servern skickar fälten som appen läser', () => {
  const auth = read('server', 'routes', 'auth.js');
  assert.match(auth, /send\(c\.res, 200, \{ valid: true, expires: r\.expires, name: 'BraXhn TV', homeOnly: !p\.remoteAllowed, atHome: isTrusted\(c\.req\) \}\)/);
  assert.match(auth, /if \(app\) return send\(c\.res, 200, \{ ok: true, token: createSession\(uid, 'app', meta\), user: \{ id: uid, name: nm, is_admin: 0 \} \}\)/);
  const info = core.slice(core.indexOf('struct InviteInfo'), core.indexOf('enum InviteLinkCore'));
  for (const f of ['let valid: Bool', 'let expires: Double?', 'let homeOnly: Bool?', 'let atHome: Bool?']) assert.ok(info.includes(f), f);
});

test('kontraktet: GET och POST /api/invite/:token med källa i appkoden', () => {
  const want = { GET: /request\("\/api\/invite\/\\\(t\)"\)$/, POST: /request\("\/api\/invite\/\\\(t\)", method: "POST", body: \["name": name, "password": password, "app": true\]\)/ };
  for (const [m, re] of Object.entries(want)) {
    const k = `${m} /api/invite/:token`;
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(loc, `${k}: källa ${e.källa}`);
    const line = shared(loc[1]).split('\n')[+loc[2] - 1] || '';
    assert.match(line, re, `${k}: raden ${loc[1]}:${loc[2]} gör anropet (${line.trim()})`);
  }
  assert.equal(contract.endpoints['GET /api/invite/:token'].ios.svar, '@InviteInfo.ios');
  assert.equal(contract.endpoints['POST /api/invite/:token'].ios.svar, '@LoginResponse.ios');
  assert.equal(contract.endpoints['POST /api/invite/:token'].ios.body.app, true);
  const t = contract.typer['InviteInfo.ios'];
  const [, file, ln] = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(t.källa);
  assert.match(shared(file).split('\n')[+ln - 1], /^struct InviteInfo: Decodable/);
});

test('inloggad: appen frågar först, och kontot skapas som en vanlig inloggning', () => {
  const open = ui.slice(ui.indexOf('func open('), ui.indexOf('func confirmed('));
  assert.match(open, /guard model\.isLoggedIn else \{ use\(link\); return \}/);
  assert.ok(open.indexOf('question = LinkQuestion(link: link') > 0, 'frågan innan något ändras');
  assert.match(ui.slice(ui.indexOf('func confirmed('), ui.indexOf('private func use(')), /model\.logout\(\)\n\s*use\(link\)/);
  const model = shared('AppModel.swift');
  const accept = model.slice(model.indexOf('func acceptInvite('));
  for (const f of ['UserDefaults.standard.set(base, forKey: "server")', 'Keychain.save("token", r.token)', 'await refreshImageToken()', 'await refreshUser()']) assert.ok(accept.includes(f), f);
});

test('admin: dialogen säger att appen kopplas av sig själv, och länken använder den publika adressen', () => {
  const admin = read('web', 'js', 'views', 'admin-users.js');
  assert.match(admin, /const url = \(S\.publicUrl \|\| location\.origin\)\.replace\(\/\\\/\$\/, ''\) \+ res\.path;/);
  assert.match(admin, /kopplas appen till servern av sig själv/);
});
