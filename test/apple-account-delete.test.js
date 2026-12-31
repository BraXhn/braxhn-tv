// Radera mitt konto i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/AccountDeleteCore.swift och
// AccountDelete.swift), som webben (web/js/views/privacy.js) och servern (server/routes/privacy.js). Swift kompileras
// inte här (bara i GitHub Actions, där Tests/AccountDeleteCoreTests.swift kör kärnan). Här: statiska kontroller av att
// appen, servern och kontraktet talar om samma saker. Serverns regler provas i test/privacy.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('AccountDeleteCore.swift');
const view = shared('AccountDelete.swift');
const settings = shared('Views.swift');
const project = read('apps', 'apple', 'project.yml');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const server = read('server', 'routes', 'privacy.js');

test('ren kärna: AccountDeleteCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/AccountDeleteCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'AccountDeleteCoreTests.swift'), /final class AccountDeleteCoreTests: XCTestCase/);
});

test('samma felkoder och fält som servern', () => {
  const codes = [...server.slice(server.indexOf("route('DELETE', '/api/me'")).matchAll(/code: '(\w+)'/g)].map(m => m[1]);
  assert.deepEqual([...codes].sort(), ['admin', 'profile', 'wrong_name', 'wrong_password']);
  for (const c of codes) assert.match(core, new RegExp(`case "${c}":`), `appen känner till ${c}`);
  // Kropparna: lösenordet, eller kontots namn för konton utan eget lösenord
  assert.match(server, /b\.password/); assert.match(server, /b\.confirm/);
  assert.match(core, /\["password": value\]/); assert.match(core, /\["confirm": value\.trimmingCharacters/);
  for (const f of ['canDeleteSelf', 'hasPassword']) {
    assert.match(server, new RegExp(`${f}:`), `servern skickar ${f}`);
    assert.match(core, new RegExp(`var ${f}: Bool\\?`), `appen avkodar ${f}`);
  }
});

test('kontraktet: anropen med källa i appkoden (raden gör anropet)', () => {
  const want = {
    'GET /api/privacy': [/model\.get\("\/api\/privacy"\)/, '@PrivacyInfo.ios'],
    'DELETE /api/me': [/model\.deleteWithBody\("\/api\/me", AccountDeleteCore\.body\(confirm, value\)\)/, null]
  };
  for (const [k, [re, svar]] of Object.entries(want)) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    assert.equal(e.svar, svar);
    const lines = [...e.källa.matchAll(/(?:AccountDelete\.swift)?:(\d+)/g)].map(m => +m[1]);
    assert.ok(lines.length && /^apps\/apple\/Shared\/AccountDelete\.swift:/.test(e.källa), `${k}: källa ${e.källa}`);
    for (const n of lines) assert.match(view.split('\n')[n - 1] || '', re, `${k}: raden AccountDelete.swift:${n} gör anropet`);
  }
  const loc = /AccountDeleteCore\.swift:(\d+)/.exec(contract.typer['PrivacyInfo.ios']?.källa || '');
  assert.ok(loc);
  assert.match(core.split('\n')[+loc[1] - 1], /^struct PrivacyInfo: Decodable/);
});

test('Inställningar: lätt att hitta under Logga ut, och barnprofiler ser ingenting', () => {
  const s = settings.slice(settings.indexOf('struct SettingsView'));
  assert.ok(s.indexOf('AccountDeleteSection()') > s.indexOf('Button("Logga ut", role: .destructive)'), 'under Logga ut');
  assert.ok(s.indexOf('AccountDeleteSection()') < s.indexOf('AboutView()'));
  assert.match(core, /if kid == true \{ return \.hidden \}/);
  assert.match(view, /if access != \.hidden \{/);
  // Knappen i rött och en sista fråga innan något raderas
  assert.match(view, /Button\("Radera kontot", role: \.destructive\)/);
  assert.match(view, /confirmationDialog\("Radera kontot för gott\?"/);
});

test('efter raderingen: utloggad, nyckelringen, nedladdningarna, köerna och cachen tömda', () => {
  const fin = view.slice(view.indexOf('static func finish'));
  for (const re of [/model\.logout\(\)/, /Downloads\.shared\.removeServer\(server\)/, /AudioDownloads\.shared\.removeServer\(server\)/,
    /ImageStore\.shared\.removeAll\(\)/, /URLCache\.shared\.removeAllCachedResponses\(\)/, /SpokenPlayer\.shared\.stop\(saving: false\)/]) assert.match(fin, re);
  // Köerna som väntar på nätet sparas med de här prefixen (Offline.swift och MusicOffline.swift)
  const offline = shared('Offline.swift') + shared('MusicOffline.swift');
  for (const p of ['progress.', 'screenlog.', 'listens.']) {
    assert.ok(offline.includes(`forKey: "${p}" + sc`), `kön ${p} finns`);
    assert.ok(view.includes(`"${p}"`), `kön ${p} töms`);
  }
  // logout() tar bort token och bildtoken ur nyckelringen
  const logout = shared('AppModel.swift').slice(shared('AppModel.swift').indexOf('func logout()'));
  assert.match(logout.slice(0, 800), /Keychain\.delete\("token"\)/);
  assert.match(logout.slice(0, 800), /Keychain\.delete\(ImageTokenBook\.key\(server: server\)\)/);
});
