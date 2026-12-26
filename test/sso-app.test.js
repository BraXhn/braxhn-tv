// Enkel inloggning (OIDC) i apparna (server/sso.js appBegin m.fl., server/routes/sso.js): appen frågar servern
// (POST /api/sso/app/begin), öppnar adressen i systemets webbläsarflik, fliken kommer tillbaka till appens egen adress
// (braxhntv://sso eller net.braxhn.tv://sso) med en engångskod, och appen löser in koden med sin nyckel
// (POST /api/sso/app/redeem). Kontrollerar att ingen token eller kaka hamnar i webbläsarfliken, att koden gäller en gång,
// kort tid och bara med nyckeln från samma begin, att state går tillbaka till appen, att bara appens adresser godtas,
// koppling till befintligt konto och kontots tvåstegskod via webbsidan i fliken, och nätets regler vid inlösen.
// Mot en simulerad OIDC-leverantör (samma slag som i sso.test.js). Körs i samma process; kräver inte ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-sso-app-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.TRUSTED_PROXIES = '127.0.0.1/32';
fs.mkdirSync(process.env.MEDIA_ROOT, { recursive: true });
const logged = [];
for (const k of ['log', 'warn']) console[k] = (...a) => { logged.push(a.map(String).join(' ')); };
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const sso = await import('../server/sso.js');
const app = await import('../server/app.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
const CLIENT_SECRET = 'hemlig-klient-' + crypto.randomBytes(8).toString('hex');
const ADMIN = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('admin',?,1,0)", await auth.hashPw('Admin-lösen-123')).lastInsertRowid);
const ADM = auth.createSession(ADMIN, 'app');

let ipSeq = 0;
const lan = () => `192.168.71.${++ipSeq % 250 + 1}`;
async function req(p, { method = 'GET', body, token = ADM, headers = {}, ip = '192.168.69.1', cookie } = {}) {
  const h = { 'x-forwarded-for': ip, ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (cookie) h.cookie = cookie;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, headers: r.headers, data: ct.includes('json') ? await r.json() : await r.text() };
}
const cookieOf = (r, name) => (r.headers.getSetCookie?.() || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '='));
const setCookies = (r) => (r.headers.getSetCookie?.() || []).map(c => c.split(';')[0]);

// ---------------- simulerad OIDC-leverantör ----------------
const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const IDP = { mode: 'ok', user: null, codes: new Map() };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (claims) => { const head = b64u({ alg: 'RS256', kid: 'rsa1', typ: 'JWT' }) + '.' + b64u(claims); return head + '.' + crypto.sign('sha256', Buffer.from(head), rsa.privateKey).toString('base64url'); };
const idp = http.createServer(async (rq, rs) => {
  const u = new URL(rq.url, ISS);
  const json = (code, o) => { rs.writeHead(code, { 'content-type': 'application/json' }); rs.end(JSON.stringify(o)); };
  if (u.pathname === '/.well-known/openid-configuration') return json(200, { issuer: ISS, authorization_endpoint: ISS + '/authorize', token_endpoint: ISS + '/token',
    jwks_uri: ISS + '/jwks', token_endpoint_auth_methods_supported: ['client_secret_basic'], code_challenge_methods_supported: ['S256'], id_token_signing_alg_values_supported: ['RS256'] });
  if (u.pathname === '/jwks') return json(200, { keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'rsa1', alg: 'RS256', use: 'sig' }] });
  if (u.pathname === '/authorize') {
    const code = crypto.randomBytes(16).toString('hex');
    IDP.codes.set(code, { nonce: u.searchParams.get('nonce'), challenge: u.searchParams.get('code_challenge'), user: IDP.user });
    const back = new URL(u.searchParams.get('redirect_uri'));
    if (IDP.mode === 'deny') back.searchParams.set('error', 'access_denied'); else back.searchParams.set('code', code);
    back.searchParams.set('state', u.searchParams.get('state'));
    rs.writeHead(302, { location: back.href }); return rs.end();
  }
  if (u.pathname === '/token') {
    let body = ''; for await (const c of rq) body += c;
    const f = new URLSearchParams(body);
    const c = IDP.codes.get(f.get('code')); IDP.codes.delete(f.get('code'));
    if (!c || crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== c.challenge) return json(400, { error: 'invalid_grant' });
    const t = Math.floor(Date.now() / 1000);
    return json(200, { access_token: 'at', token_type: 'Bearer', expires_in: 300, id_token: sign({ iss: ISS, aud: 'braxhn', sub: c.user.sub, nonce: c.nonce, iat: t, exp: t + 300,
      preferred_username: c.user.name, email: c.user.email, email_verified: true, groups: c.user.groups }) });
  }
  json(404, {});
});
await new Promise(r => idp.listen(0, '127.0.0.1', r));
const ISS = `http://127.0.0.1:${idp.address().port}`;
after(() => { srv.close(); idp.close(); });

const prov = await req('/api/sso/providers', { method: 'POST', body: { kind: 'oidc', name: 'Authentik', issuer: ISS, clientId: 'braxhn', clientSecret: CLIENT_SECRET,
  autoCreate: true, groups: { admin: ['bx-admins'], user: ['bx-users'], kid: ['bx-kids'] }, kidAge: 7, redirectBase: B } });
assert.equal(prov.status, 200, JSON.stringify(prov.data));
const PID = prov.data.provider.id;

const begin = (body, ip = lan()) => req('/api/sso/app/begin', { method: 'POST', token: null, ip, body: { provider: PID, redirect: 'braxhntv://sso', ...body } });
/** Webbläsarfliken: adressen från begin → leverantören → återkomsten. Returnerar { location, cookies } för återkomsten. */
async function tab(url, user, { mode = 'ok', ip = lan() } = {}) {
  IDP.mode = mode; IDP.user = user;
  const u = new URL(url);
  const s = await req(u.pathname + u.search, { token: null, ip });
  assert.equal(s.status, 302, JSON.stringify(s.data));
  const loc = s.headers.get('location');
  if (!loc.startsWith(ISS)) return { location: loc, cookies: setCookies(s) };
  const bx = cookieOf(s, 'bxsso');
  const a = await fetch(loc, { redirect: 'manual' });
  const cb = new URL(a.headers.get('location'));
  const r = await req(cb.pathname + cb.search, { token: null, ip, cookie: bx });
  assert.equal(r.status, 302);
  return { location: r.headers.get('location'), cookies: setCookies(r), tc: cookieOf(r, 'bxsso') };
}
const redeem = (code, secret, ip = lan()) => req('/api/sso/app/redeem', { method: 'POST', token: null, ip, body: { code, secret } });
const statusWith = async (token) => (await req('/api/status', { token })).data.user;

test('apparna ser att servern kan logga in dem med leverantören', async () => {
  const r = await req('/api/sso/providers', { token: null });
  assert.equal(r.data.app, true);
  assert.deepEqual(r.data.providers, [{ id: PID, name: 'Authentik', kind: 'oidc' }]);
});

test('begin: bara appens egna adresser, bara påslagna leverantörer, och nyckeln går aldrig via webbläsaren', async () => {
  for (const redirect of ['https://evil.example/sso', 'braxhntv://annat', 'evil://sso', 'braxhntv://sso?x=1', '']) {
    const r = await begin({ redirect });
    assert.equal(r.status, 400, redirect);
    assert.equal(r.data.error, 'Appen kan inte logga in med den här inloggningen – uppdatera appen');
  }
  assert.equal((await begin({ provider: 999 })).status, 404);
  const ok = await begin({ redirect: 'net.braxhn.tv://sso' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.match(ok.data.secret, /^[a-f0-9]{64}$/);
  assert.match(ok.data.state, /^[\w-]{32}$/);
  const u = new URL(ok.data.url);
  assert.equal(u.origin + u.pathname, `${B}/api/sso/oidc/${PID}/start`, 'adressen som administratören angett');
  assert.deepEqual([...u.searchParams.keys()], ['app']);
  assert.equal(u.searchParams.get('app'), ok.data.state);
  assert.ok(!ok.data.url.includes(ok.data.secret), 'nyckeln står inte i adressen');
  // Avstängd leverantör
  await req(`/api/sso/providers/${PID}`, { method: 'PUT', body: { enabled: false } });
  try { assert.equal((await begin({})).status, 404); }
  finally { await req(`/api/sso/providers/${PID}`, { method: 'PUT', body: { enabled: true } }); }
});

test('hela flödet: engångskod tillbaka till appen, ingen kaka i fliken, token bara mot appens nyckel', async () => {
  const b = (await begin({})).data;
  const before = D.get('SELECT COUNT(*) AS n FROM sessions').n;
  const r = await tab(b.url, { sub: 'a-1', name: 'kalle', email: 'kalle@example.com', groups: ['bx-users'] });
  const back = new URL(r.location);
  assert.equal(back.protocol, 'braxhntv:');
  assert.equal(r.location.split('?')[0], 'braxhntv://sso');
  assert.deepEqual([...back.searchParams.keys()].sort(), ['code', 'state']);
  assert.equal(back.searchParams.get('state'), b.state, 'appen kan jämföra state');
  const code = back.searchParams.get('code');
  assert.match(code, /^[a-f0-9]{64}$/);
  assert.ok(!r.cookies.some(c => c.startsWith('kt=') && c.length > 3), 'ingen webbinloggning i fliken');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM sessions').n, before, 'ingen inloggning förrän appen löst in koden');
  // Fel format och fel nyckel: koden förbrukas (en annan app som fångat adressen kan inte gissa vidare)
  assert.equal((await redeem(code, 'x')).status, 400);
  const wrong = await redeem(code, crypto.randomBytes(32).toString('hex'));
  assert.equal(wrong.status, 400);
  assert.equal(wrong.data.error, 'Inloggningen gick ut – försök igen');
  assert.equal((await redeem(code, b.secret)).status, 400, 'förbrukad efter fel nyckel');
  // Ny inloggning: rätt nyckel ger appens token, en gång
  const b2 = (await begin({})).data;
  const code2 = new URL((await tab(b2.url, { sub: 'a-1', name: 'kalle', groups: ['bx-users'] })).location).searchParams.get('code');
  assert.equal((await redeem(code2, b.secret)).status, 400, 'nyckeln från en annan inloggning gäller inte');
  const b3 = (await begin({})).data;
  const code3 = new URL((await tab(b3.url, { sub: 'a-1', name: 'kalle', groups: ['bx-users'] })).location).searchParams.get('code');
  const ok = await redeem(code3, b3.secret);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(ok.data.user.name, 'kalle');
  assert.equal(cookieOf(ok, 'kt'), undefined, 'appen får ingen kaka');
  assert.equal((await statusWith(ok.data.token)).name, 'kalle');
  assert.equal(D.get('SELECT kind FROM sessions ORDER BY rowid DESC LIMIT 1').kind, 'app');
  assert.equal((await redeem(code3, b3.secret)).status, 400, 'engångs');
  const audit = D.all("SELECT detail FROM audit WHERE event='login_ok' ORDER BY id DESC LIMIT 1")[0].detail;
  assert.equal(audit, 'app, Authentik');
  // Inga nycklar eller koder i loggen
  const log = logged.join('\n');
  for (const s of [b.secret, b3.secret, code, code3, ok.data.token]) assert.ok(!log.includes(s));
});

test('koden gäller bara i två minuter', async () => {
  const b = (await begin({})).data;
  const code = new URL((await tab(b.url, { sub: 'a-1', name: 'kalle', groups: ['bx-users'] })).location).searchParams.get('code');
  const real = Date.now;
  Date.now = () => real() + 121e3;
  try { assert.equal((await redeem(code, b.secret)).status, 400); } finally { Date.now = real; }
});

test('startsidan: appens inloggning används en gång, bara för samma leverantör och aldrig ihop med en koppling', async () => {
  const b = (await begin({})).data;
  const u = new URL(b.url);
  const first = await req(u.pathname + u.search, { token: null, ip: lan() });
  assert.ok(first.headers.get('location').startsWith(ISS));
  const again = await req(u.pathname + u.search, { token: null, ip: lan() });
  assert.equal(again.headers.get('location'), '/#/login/sso/state');
  // Påhittad eller felformad nyckel
  for (const h of ['A'.repeat(32), 'kort', '../../x']) {
    const r = await req(`/api/sso/oidc/${PID}/start?app=${encodeURIComponent(h)}`, { token: null, ip: lan() });
    assert.equal(r.headers.get('location'), '/#/login/sso/state', h);
  }
  // Med link=1 (Mitt konto): nekas
  const b2 = (await begin({})).data;
  const r2 = await req(new URL(b2.url).pathname + `?app=${b2.state}&link=1`, { token: null, ip: lan() });
  assert.equal(r2.headers.get('location'), '/#/login/sso/state');
  // Från en annan adress: webbläsaren skickas först till den vitlistade adressen, med appens inloggning kvar
  const b3 = (await begin({})).data;
  const other = await req(`/api/sso/oidc/${PID}/start?app=${b3.state}`, { token: null, headers: { 'x-forwarded-host': 'tv.example.com' } });
  assert.equal(other.headers.get('location'), `${B}/api/sso/oidc/${PID}/start?remember=1&app=${b3.state}`);
  const r3 = await tab(`${B}/api/sso/oidc/${PID}/start?remember=1&app=${b3.state}`, { sub: 'a-1', name: 'kalle', groups: ['bx-users'] });
  assert.match(r3.location, /^braxhntv:\/\/sso\?code=[a-f0-9]{64}&state=/);
});

test('fel hos leverantören och nekade konton går tillbaka till appen med felkoden och state', async () => {
  const b = (await begin({})).data;
  const r = await tab(b.url, { sub: 'a-2', name: 'x' }, { mode: 'deny' });
  assert.equal(r.location, `braxhntv://sso?error=denied&state=${b.state}`);
  const b2 = (await begin({ redirect: 'net.braxhn.tv://sso' })).data;
  const r2 = await tab(b2.url, { sub: 'a-3', name: 'okand', groups: ['annat'] });
  assert.equal(r2.location, `net.braxhn.tv://sso?error=groups&state=${b2.state}`);
});

test('befintligt konto: kopplingen bekräftas på webbsidan i fliken, som sedan skickar tillbaka till appen', async () => {
  const pw = 'Pappas-lösen-456';
  const PAPPA = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('pappa',?,0,0)", await auth.hashPw(pw)).lastInsertRowid);
  const b = (await begin({})).data;
  const r = await tab(b.url, { sub: 'a-20', name: 'pappa', email: 'pappa@example.com', groups: ['bx-users'] });
  const m = /^\/#\/login\/link\/([a-f0-9]{64})$/.exec(r.location);
  assert.ok(m, r.location);
  const ok = await req('/api/sso/link/' + m[1], { method: 'POST', token: null, cookie: r.tc, body: { password: pw } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(cookieOf(ok, 'kt'), undefined, 'ingen webbinloggning i fliken');
  assert.equal(ok.data.token, undefined, 'ingen token till webbsidan');
  const back = new URL(ok.data.app);
  assert.equal(ok.data.app.split('?')[0], 'braxhntv://sso');
  assert.equal(back.searchParams.get('state'), b.state);
  const tok = await redeem(back.searchParams.get('code'), b.secret);
  assert.equal(tok.status, 200, JSON.stringify(tok.data));
  assert.equal((await statusWith(tok.data.token)).id, PAPPA);
});

test('kontots egen tvåstegskod på webbsidan i fliken, sedan tillbaka till appen', async () => {
  const secret = auth.newTotpSecret();
  const FASTER = Number(D.run("INSERT INTO users(name,pass,is_admin,created,totp_enabled,totp_secret) VALUES('faster',?,0,0,1,?)", await auth.hashPw('Fasters-lösen-321'), secret).lastInsertRowid);
  D.run("INSERT INTO sso_links(provider_id,subject,user_id,managed,created) VALUES(?,?,?,0,0)", PID, 'a-40', FASTER);
  const b = (await begin({})).data;
  const r = await tab(b.url, { sub: 'a-40', name: 'faster', groups: ['bx-users'] });
  const m = /^\/#\/login\/sso2fa\/([a-f0-9]{64})$/.exec(r.location);
  assert.ok(m, r.location);
  const code = auth.hotp(secret, Math.floor(Date.now() / 30000));
  const ok = await req('/api/sso/mfa/' + m[1], { method: 'POST', token: null, cookie: r.tc, body: { code } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(cookieOf(ok, 'kt'), undefined);
  const back = new URL(ok.data.app);
  assert.equal(back.searchParams.get('state'), b.state);
  // Utanför hemmet räknas koden som tvåstegsverifiering (som i webben)
  const tok = await redeem(back.searchParams.get('code'), b.secret, '203.0.113.20');
  assert.equal(tok.status, 200, JSON.stringify(tok.data));
  assert.equal((await statusWith(tok.data.token)).id, FASTER);
});

test('nätets regler prövas när appen löser in koden: konto utan fjärråtkomst nekas utifrån', async () => {
  const b = (await begin({})).data;
  const r = await tab(b.url, { sub: 'a-50', name: 'hemma', groups: ['bx-users'] });
  const uid = D.get("SELECT id FROM users WHERE name='hemma'").id;
  D.run('UPDATE users SET remote_allowed=0 WHERE id=?', uid);
  const res = await redeem(new URL(r.location).searchParams.get('code'), b.secret, '203.0.113.21');
  assert.equal(res.status, 403);
  assert.equal(res.data.code, 'remote');
  assert.equal(res.data.token, undefined);
});

test('webbsidan skickar bara fliken till appens egna adresser', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'web', 'js', 'views', 'login.js'), 'utf8');
  const m = /export const appReturnOk = \(url\) => (\/.+\/)\.test/.exec(src);
  assert.ok(m, 'appReturnOk finns');
  const re = new RegExp(m[1].slice(1, -1));
  for (const u of sso.APP_REDIRECTS) assert.ok(re.test(`${u}?code=${'a'.repeat(64)}&state=abc-_1`), u);
  for (const u of ['javascript:alert(1)//sso?x', 'https://evil.example/sso?code=1', 'braxhntv://sso', 'braxhntv://sso?a=1#x', 'braxhntv://ssox?a=1', 'xbraxhntv://sso?a=1'])
    assert.ok(!re.test(u), u);
});
