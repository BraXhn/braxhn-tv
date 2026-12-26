// Expo-appens enkla inloggning (apps/expo/src/ssocore.ts): knapparna, svaret från begin och adressen tillbaka från
// webbläsaren. Serverns sida provas i test/sso-app.test.js; här provas att appen bara godtar sin egen inloggning
// (state), bara koder i rätt form och att adressen tillbaka är en som servern godtar. Node 22.18+ läser TypeScript.
// iOS-appen (SsoCore.swift) och Android-appen (SsoCore.kt) har samma fall i sina egna tester.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/ssocore.ts');
const ROOT = path.join(import.meta.dirname, '..');
const STATE = 'abcdefghijklmnopqrstuvwxyz012-_9';
const CODE = 'a'.repeat(64);

test('adressen tillbaka är appens scheme och en som servern godtar', { skip }, async () => {
  const app = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'expo', 'app.json'), 'utf8'));
  assert.equal(c.SSO_REDIRECT, `${app.expo.scheme}://sso`);
  const src = fs.readFileSync(path.join(ROOT, 'server', 'sso.js'), 'utf8');
  assert.ok(src.includes(`'${c.SSO_REDIRECT}'`), 'APP_REDIRECTS i server/sso.js');
});

test('ssoButtons: bara OIDC och bara när servern kan logga in appar', { skip }, () => {
  const providers = [{ id: 1, name: 'Authentik', kind: 'oidc' }, { id: 2, name: 'Katalog', kind: 'ldap' }, { id: 0, name: 'x', kind: 'oidc' }, { id: 3, name: '', kind: 'oidc' }];
  assert.deepEqual(c.ssoButtons({ app: true, providers }), [{ id: 1, name: 'Authentik' }]);
  assert.deepEqual(c.ssoButtons({ providers }), [], 'äldre server utan app: true');
  assert.deepEqual(c.ssoButtons(null), []);
  assert.deepEqual(c.ssoButtons({ app: true, providers: 'x' }), []);
});

test('ssoBeginOk: adressen ska vara http(s), state och nyckel i serverns form', { skip }, () => {
  const ok = { url: 'https://tv.example.com/api/sso/oidc/1/start?app=' + STATE, state: STATE, secret: 'b'.repeat(64) };
  assert.deepEqual(c.ssoBeginOk(ok), ok);
  assert.equal(c.ssoBeginOk({ ...ok, url: 'javascript:alert(1)' }), null);
  assert.equal(c.ssoBeginOk({ ...ok, url: 'braxhntv://sso' }), null);
  assert.equal(c.ssoBeginOk({ ...ok, state: 'kort' }), null);
  assert.equal(c.ssoBeginOk({ ...ok, secret: 'x' }), null);
  assert.equal(c.ssoBeginOk({}), null);
});

test('ssoReturn: koden eller felet, bara för appens egen inloggning', { skip }, () => {
  assert.deepEqual(c.ssoReturn(`braxhntv://sso?code=${CODE}&state=${STATE}`, STATE), { code: CODE });
  assert.deepEqual(c.ssoReturn(`braxhntv://sso?state=${STATE}&code=${CODE}`, STATE), { code: CODE }, 'ordningen spelar ingen roll');
  assert.deepEqual(c.ssoReturn(`braxhntv://sso?error=denied&state=${STATE}`, STATE), { error: 'denied' });
  // Någon annans inloggning, saknat state, ingen pågående inloggning
  assert.equal(c.ssoReturn(`braxhntv://sso?code=${CODE}&state=${'x'.repeat(32)}`, STATE), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?code=${CODE}`, STATE), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?code=${CODE}&state=`, ''), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?code=${CODE}&state=${STATE}`, null), null);
  // Fel adress eller kod i fel form
  assert.equal(c.ssoReturn(`braxhntv://annat?code=${CODE}&state=${STATE}`, STATE), null);
  assert.equal(c.ssoReturn(`https://evil.example/sso?code=${CODE}&state=${STATE}`, STATE), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?code=XYZ&state=${STATE}`, STATE), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?error=${encodeURIComponent('<b>')}&state=${STATE}`, STATE), null);
  assert.equal(c.ssoReturn(`braxhntv://sso?code=%E0%A4%A&state=${STATE}`, STATE), null, 'trasig kodning');
  assert.equal(c.ssoReturn(null, STATE), null);
});

test('ssoReturn läser exakt det som servern skickar (URLSearchParams)', { skip }, () => {
  const back = `braxhntv://sso?${new URLSearchParams({ code: CODE, state: STATE })}`;
  assert.deepEqual(c.ssoReturn(back, STATE), { code: CODE });
});

test('ssoErrorCode: okända felkoder blir "försök igen"', { skip }, () => {
  for (const e of ['state', 'denied', 'token', 'provider', 'groups', 'email', 'noaccount', 'linked', 'remote', '2fa', 'disabled', 'blocked']) assert.equal(c.ssoErrorCode(e), e);
  assert.equal(c.ssoErrorCode('nytt-fel'), 'state');
  // Samma felkoder som webbens inloggningssida
  const web = fs.readFileSync(path.join(ROOT, 'web', 'js', 'views', 'login.js'), 'utf8');
  const block = web.slice(web.indexOf('const SSO_ERR = {'), web.indexOf('};', web.indexOf('const SSO_ERR = {')));
  const keys = [...block.matchAll(/^\s+'?([\w]+)'?: \(\) =>/gm)].map((m) => m[1]).sort();
  assert.deepEqual([...c.SSO_ERRORS].sort(), keys);
});
