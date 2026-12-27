// Push-notiser i BraXhn Relay (relay/apns.js och POST /_relay/push i relay/server.js), mot en låtsad APNs över
// HTTP/2 utan TLS (h2c) på den egna datorn:
// - JWT:n till APNs (ES256, kid/iss/iat) går att verifiera med den publika nyckeln och förnyas efter 50 minuter
// - rubrikerna Apple kräver, 410/BadDeviceToken blir ogiltiga token, ExpiredProviderToken ger en ny JWT och ett nytt
//   försök, InvalidProviderToken (fel nyckel) är ett fel men ingen ogiltig token
// - bara en parad hemserver med rätt HMAC kommer in: fel signatur, gammal tid och samma nonce igen (uppspelning) nekas,
//   svaret är signerat, en annan app (topic) nekas, gränsen per minut gäller och token står aldrig i klartext i loggen
// - utan nyckel säger reläet att push saknas (health och 503 med push: false)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http2 from 'node:http2';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/port.js';
import { apnsJwt, createApns, configFromEnv, parseKey, payloadOf, JWT_TTL } from '../relay/apns.js';

const REPO = path.join(import.meta.dirname, '..');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-relaypush-'));
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });
const KEY_FILE = path.join(ROOT, 'AuthKey_TEST123456.p8');
fs.writeFileSync(KEY_FILE, PEM, { mode: 0o600 });
const KEY_ID = 'TEST123456', TEAM_ID = 'TEAM123456', TOPIC = 'net.braxhn.tv';
const tok = (c) => c.repeat(64);
const GOOD = tok('a'), GONE = tok('b'), BAD = tok('c'), SB = tok('d');

/** JWT → { head, body, ok } verifierad med den publika nyckeln */
function verifyJwt(jwt, pub = publicKey) {
  const [h, b, s] = jwt.split('.');
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url'));
  return { head: JSON.parse(Buffer.from(h, 'base64url')), body: JSON.parse(Buffer.from(b, 'base64url')), ok };
}

// ---------- låtsad APNs (h2c) ----------
function fakeApns(name) {
  const seen = [];
  const srv = http2.createServer();
  srv.reply = null; // (headers, body) => { status, reason } – standard: 200
  srv.on('stream', (st, h) => {
    let body = '';
    st.on('data', d => body += d);
    st.on('end', () => {
      const dev = String(h[':path']).replace('/3/device/', '');
      seen.push({ name, headers: h, body: JSON.parse(body), token: dev });
      const r = srv.reply?.(h, dev) || (dev === GONE ? { status: 410, reason: 'Unregistered' } : dev === BAD ? { status: 400, reason: 'BadDeviceToken' } : { status: 200 });
      st.respond({ ':status': r.status, 'apns-id': crypto.randomUUID() });
      st.end(r.status === 200 ? '' : JSON.stringify({ reason: r.reason }));
    });
  });
  srv.seen = seen;
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => { srv.url = `http://127.0.0.1:${srv.address().port}`; ok(srv); }));
}
let prod, sandbox;
before(async () => { prod = await fakeApns('production'); sandbox = await fakeApns('sandbox'); });
after(() => { prod?.close(); sandbox?.close(); });

test('JWT till APNs: ES256 som går att verifiera, kid och iss och iat, r||s-signatur på 64 byte', () => {
  const now = Date.UTC(2026, 11, 27, 12, 0, 0);
  const jwt = apnsJwt({ key: privateKey, keyId: KEY_ID, teamId: TEAM_ID, now });
  const v = verifyJwt(jwt);
  assert.ok(v.ok, 'signaturen stämmer med den publika nyckeln');
  assert.deepEqual(v.head, { alg: 'ES256', kid: KEY_ID });
  assert.deepEqual(v.body, { iss: TEAM_ID, iat: now / 1000 });
  assert.equal(Buffer.from(jwt.split('.')[2], 'base64url').length, 64);
  // En annan nyckel godtas inte
  const other = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey;
  assert.equal(verifyJwt(jwt, other).ok, false);
});

test('nyckeln och konfigurationen: utan nyckel är push av med ett skäl, fel nyckel nekas utan att nyckeln syns', () => {
  assert.match(configFromEnv({}).off, /ingen APNs-nyckel/);
  assert.match(configFromEnv({ APNS_KEY: PEM, APNS_TEAM_ID: TEAM_ID }).off, /APNS_KEY_ID/);
  assert.match(configFromEnv({ APNS_KEY: PEM, APNS_KEY_ID: KEY_ID }).off, /APNS_TEAM_ID/);
  assert.match(configFromEnv({ APNS_KEY_FILE: path.join(ROOT, 'saknas.p8'), APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID }).off, /går inte att läsa/);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const off = configFromEnv({ APNS_KEY: rsa, APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID }).off;
  assert.match(off, /AuthKey/); assert.ok(!off.includes('PRIVATE KEY-----\n'), 'nyckeln skrivs aldrig ut');
  assert.throws(() => parseKey('skräp'), /går inte att läsa/);
  // Radbrytningar som \n i en miljövariabel, och standardappen
  const c = configFromEnv({ APNS_KEY: PEM.replace(/\n/g, '\\n'), APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID }).config;
  assert.equal(c.topic, TOPIC);
  assert.equal(c.hosts.production, 'https://api.push.apple.com');
  assert.equal(c.hosts.sandbox, 'https://api.sandbox.push.apple.com');
  assert.equal(configFromEnv({ APNS_KEY_FILE: KEY_FILE, APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID, APNS_TOPIC: 'se.exempel.app' }).config.topic, 'se.exempel.app');
});

test('kroppen: data bredvid aps, aldrig över den', () => {
  const p = JSON.parse(payloadOf({ alert: { title: 'Rubrik', body: 'Text' }, data: { kind: 'support', id: 7, aps: { badge: 99 } }, threadId: 'support' }));
  assert.deepEqual(p, { kind: 'support', id: 7, aps: { alert: { title: 'Rubrik', body: 'Text' }, sound: 'default', 'thread-id': 'support' } });
});

test('APNs-klienten: rubriker, miljöer, 410 och BadDeviceToken ogiltiga, ExpiredProviderToken ger ny JWT, JWT förnyas efter 50 min', async () => {
  let clock = Date.UTC(2026, 11, 27, 12, 0, 0);
  const apns = createApns({ key: privateKey, keyId: KEY_ID, teamId: TEAM_ID, topic: TOPIC, hosts: { production: prod.url, sandbox: sandbox.url }, now: () => clock });
  try {
    prod.seen.length = 0; sandbox.seen.length = 0;
    const payload = payloadOf({ alert: { title: 'Hej', body: 'Text' }, data: { kind: 'test' } });
    const ok = await apns.send({ token: GOOD, env: 'production', payload, collapseId: 'support-1' });
    assert.deepEqual(ok, { ok: true, status: 200, reason: '', invalid: false });
    const h = prod.seen[0].headers;
    assert.equal(h[':method'], 'POST');
    assert.equal(h[':path'], `/3/device/${GOOD}`);
    assert.equal(h['apns-topic'], TOPIC);
    assert.equal(h['apns-push-type'], 'alert');
    assert.equal(h['apns-priority'], '10');
    assert.equal(h['apns-collapse-id'], 'support-1');
    assert.ok(+h['apns-expiration'] > clock / 1000);
    const jwt1 = h.authorization.replace(/^bearer /, '');
    assert.ok(verifyJwt(jwt1).ok);
    assert.deepEqual(prod.seen[0].body.aps.alert, { title: 'Hej', body: 'Text' });

    assert.equal((await apns.send({ token: SB, env: 'sandbox', payload })).ok, true);
    assert.equal(sandbox.seen.length, 1, 'sandbox-token går till sandbox');
    assert.deepEqual(await apns.send({ token: GONE, env: 'production', payload }), { ok: false, status: 410, reason: 'Unregistered', invalid: true });
    assert.deepEqual(await apns.send({ token: BAD, env: 'production', payload }), { ok: false, status: 400, reason: 'BadDeviceToken', invalid: true });

    // Samma JWT inom 50 minuter, en ny efter
    clock += 49 * 60e3;
    await apns.send({ token: GOOD, env: 'production', payload });
    assert.equal(prod.seen.at(-1).headers.authorization, `bearer ${jwt1}`);
    clock += 2 * 60e3;
    await apns.send({ token: GOOD, env: 'production', payload });
    const jwt2 = prod.seen.at(-1).headers.authorization.replace(/^bearer /, '');
    assert.notEqual(jwt2, jwt1);
    assert.equal(verifyJwt(jwt2).body.iat, clock / 1000);
    assert.ok(JWT_TTL === 50 * 60e3);

    // APNs: token för gammal → ny JWT och ett försök till
    let first = true;
    prod.reply = () => { if (first) { first = false; return { status: 403, reason: 'ExpiredProviderToken' }; } return { status: 200 }; };
    const n = prod.seen.length;
    clock += 1000;
    assert.equal((await apns.send({ token: GOOD, env: 'production', payload })).ok, true);
    assert.equal(prod.seen.length, n + 2);
    assert.notEqual(prod.seen.at(-1).headers.authorization, prod.seen.at(-2).headers.authorization);
    // Fel nyckel: ett fel, men token är inte ogiltig (hemservern ska inte glömma den)
    prod.reply = () => ({ status: 403, reason: 'InvalidProviderToken' });
    assert.deepEqual(await apns.send({ token: GOOD, env: 'production', payload }), { ok: false, status: 403, reason: 'InvalidProviderToken', invalid: false });
  } finally { prod.reply = null; apns.close(); }
});

// ---------- reläet som egen process ----------
const SERVER_ID = 'srvTest123', SECRET = crypto.randomBytes(32);
const procs = [];
async function startRelay(extra = {}, rate = '') {
  const port = await freePort(1);
  const dir = path.join(ROOT, 'data-' + port);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'relay.json'), JSON.stringify({ servers: [{ id: SERVER_ID, name: 'Hemma', secret: SECRET.toString('base64url'), hosts: [], created: Date.now() }] }), { mode: 0o600 });
  const env = { ...process.env, RELAY_PORT: String(port), RELAY_BIND: '127.0.0.1', RELAY_DATA_DIR: dir, RELAY_TRUSTED_PROXIES: 'none', RELAY_ADMIN_TOKEN: 'admintoken-för-testet-1234', ...(rate ? { RELAY_PUSH_RATE: rate } : {}), ...extra };
  const p = spawn(process.execPath, [path.join(REPO, 'relay', 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const r = { p, url: `http://127.0.0.1:${port}`, log: '' };
  procs.push(r);
  await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error('reläet startade inte: ' + r.log)), 15000);
    const on = (d) => { r.log += d; if (/lyssnar på port/.test(r.log) && /Push-notiser/.test(r.log)) { clearTimeout(t); ok(); } };
    p.stdout.on('data', on); p.stderr.on('data', on);
  });
  return r;
}
after(async () => {
  for (const r of procs) { if (r.p.exitCode === null) { const gone = new Promise(ok => r.p.once('exit', ok)); process.kill(r.p.pid, 'SIGTERM'); await gone; } }
  fs.rmSync(ROOT, { recursive: true, force: true });
});
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');
/** Signerad push som hemservern skickar den (server/relay.js pushViaRelay) */
async function push(relay, body, { secret = SECRET, id = SERVER_ID, time = Math.floor(Date.now() / 1000), nonce = crypto.randomBytes(16).toString('hex'), sig } = {}) {
  const raw = JSON.stringify(body);
  const r = await fetch(relay.url + '/_relay/push', { method: 'POST', headers: { 'content-type': 'application/json', 'x-braxhn-server': id, 'x-braxhn-time': String(time),
    'x-braxhn-nonce': nonce, 'x-braxhn-sig': sig ?? hmac(secret, `push1|${id}|${time}|${nonce}|${sha(raw)}`) }, body: raw });
  const text = await r.text();
  return { status: r.status, data: JSON.parse(text || 'null'), proofOk: r.headers.get('x-braxhn-proof') === hmac(SECRET, `push2|${id}|${nonce}|${sha(text)}`), nonce };
}
const ALERT = { title: 'Ditt ärende har fått svar', body: 'Öppna Mina ärenden för att se mer.' };

test('reläet: parad server med rätt HMAC skickar, får ogiltiga token tillbaka i ett signerat svar; token står inte i loggen', async () => {
  const relay = await startRelay({ APNS_KEY_FILE: KEY_FILE, APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID, APNS_URL_PRODUCTION: prod.url, APNS_URL_SANDBOX: sandbox.url });
  assert.match(relay.log, /Push-notiser till apparna: på \(net\.braxhn\.tv, nyckel TEST123456\)/);
  assert.deepEqual(await (await fetch(relay.url + '/_relay/health')).json().then(j => j.push), true);
  prod.seen.length = 0; sandbox.seen.length = 0;
  const r = await push(relay, { tokens: [{ token: GOOD, env: 'production' }, { token: GONE, env: 'production' }, { token: BAD.toUpperCase(), env: 'production' }, { token: SB, env: 'sandbox', topic: TOPIC }],
    alert: ALERT, data: { kind: 'support', id: 12 }, collapseId: 'support-12', threadId: 'support' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.proofOk, 'svaret är signerat med hemligheten');
  assert.deepEqual(r.data, { ok: true, sent: 2, failed: 2, invalid: [GONE, BAD] });
  assert.equal(prod.seen.length, 3); assert.equal(sandbox.seen.length, 1);
  const got = prod.seen.find(x => x.token === GOOD);
  assert.deepEqual(got.body, { kind: 'support', id: 12, aps: { alert: ALERT, sound: 'default', 'thread-id': 'support' } });
  assert.equal(got.headers['apns-collapse-id'], 'support-12');
  assert.ok(verifyJwt(got.headers.authorization.slice(7)).ok, 'reläets JWT är signerad med nyckeln');
  await new Promise(r => setTimeout(r, 200));
  assert.match(relay.log, /Push från Hemma: 2 av 4 skickade, 2 ogiltiga/);
  for (const t of [GOOD, GONE, BAD, SB]) assert.ok(!relay.log.toLowerCase().includes(t), 'token i klartext i loggen');

  // Adminsidan: push på och räknare, ingen nyckel
  const st = await (await fetch(relay.url + '/_relay/api/status', { headers: { authorization: 'Bearer admintoken-för-testet-1234' } })).json();
  assert.equal(st.push.on, true); assert.equal(st.push.sent, 2); assert.equal(st.push.invalid, 2); assert.equal(st.servers[0].pushes, 2);
  assert.ok(!JSON.stringify(st).includes('PRIVATE'));

  // Uppspelning: samma nonce igen nekas, liksom gammal tid, fel hemlighet, okänd server och ändrad kropp
  assert.equal((await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }, { nonce: r.nonce })).status, 401);
  assert.equal((await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }, { time: Math.floor(Date.now() / 1000) - 3600 })).status, 401);
  assert.equal((await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }, { secret: crypto.randomBytes(32) })).status, 401);
  assert.equal((await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }, { id: 'okand' })).status, 401);
  const n = crypto.randomBytes(16).toString('hex'), t = Math.floor(Date.now() / 1000);
  const sigFor = hmac(SECRET, `push1|${SERVER_ID}|${t}|${n}|${sha(JSON.stringify({ tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }))}`);
  assert.equal((await push(relay, { tokens: [{ token: GONE, env: 'production' }], alert: ALERT }, { nonce: n, time: t, sig: sigFor })).status, 401, 'kroppen ändrad efter signaturen');
  assert.match(relay.log, /Nekad push från 127\.0\.0\.1 för Hemma \(fel tid/);

  // Andra appar och felaktiga kroppar nekas
  const bad = async (body) => { const x = await push(relay, body); assert.equal(x.status, 400, JSON.stringify(body)); return x.data.error; };
  assert.match(await bad({ tokens: [{ token: GOOD, env: 'production', topic: 'com.annan.app' }], alert: ALERT }), /topic ska vara net\.braxhn\.tv/);
  assert.match(await bad({ tokens: [{ token: 'xyz', env: 'production' }], alert: ALERT }), /Ogiltig token/);
  assert.match(await bad({ tokens: [{ token: GOOD, env: 'dev' }], alert: ALERT }), /env/);
  assert.match(await bad({ tokens: [{ token: GOOD, env: 'production' }], alert: { title: '', body: 'x' } }), /alert\.title/);
  assert.match(await bad({ tokens: [], alert: ALERT }), /tokens/);
  assert.match(await bad({ tokens: Array.from({ length: 101 }, () => ({ token: GOOD, env: 'production' })), alert: ALERT }), /Högst 100/);
  assert.match(await bad({ tokens: [{ token: GOOD, env: 'production' }], alert: ALERT, data: { x: 'y'.repeat(3000) } }), /data/);
});

test('reläet: högst RELAY_PUSH_RATE notiser per server och minut, och fel nyckel hos Apple loggas tydligt', async () => {
  const relay = await startRelay({ APNS_KEY_FILE: KEY_FILE, APNS_KEY_ID: KEY_ID, APNS_TEAM_ID: TEAM_ID, APNS_URL_PRODUCTION: prod.url, APNS_URL_SANDBOX: sandbox.url }, '3');
  const one = { tokens: [{ token: GOOD, env: 'production' }, { token: GOOD, env: 'production' }], alert: ALERT };
  assert.equal((await push(relay, one)).status, 200);
  const r = await push(relay, one);
  assert.equal(r.status, 429); assert.match(r.data.error, /högst 3 per minut/); assert.ok(r.proofOk);
  prod.reply = () => ({ status: 403, reason: 'InvalidProviderToken' });
  try {
    const x = await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT });
    assert.deepEqual(x.data, { ok: true, sent: 0, failed: 1, invalid: [] }, 'fel nyckel gör inte token ogiltig');
    await new Promise(r => setTimeout(r, 200));
    assert.match(relay.log, /APNs nekade reläets nyckel/);
  } finally { prod.reply = null; }
});

test('reläet utan nyckel: health säger att push saknas och push svarar 503 med push: false (efter inloggningen)', async () => {
  const relay = await startRelay({ APNS_KEY_FILE: '', APNS_KEY: '' });
  assert.match(relay.log, /Push-notiser till apparna: av – ingen APNs-nyckel/);
  assert.equal((await (await fetch(relay.url + '/_relay/health')).json()).push, false);
  assert.equal((await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT }, { secret: crypto.randomBytes(32) })).status, 401, 'fel hemlighet först');
  const r = await push(relay, { tokens: [{ token: GOOD, env: 'production' }], alert: ALERT });
  assert.equal(r.status, 503); assert.equal(r.data.push, false); assert.ok(r.proofOk);
});
