// Push-notiser på hemservern (server/push.js, routes/push.js, server/relay.js pushViaRelay) mot ett låtsat relä som
// kontrollerar signaturen precis som relay/server.js:
// - registrering bara för appinloggningar, kontroll av token/env/plattform, en token hör till en profil (flyttas när
//   någon annan loggar in på enheten), rensas vid utloggning, profilbyte, DELETE och när reläet rapporterar den ogiltig
// - pushToUser: signerad förfrågan, enhetens språk, inget skickas utan relä eller när reläet saknar push, ett svar utan
//   reläets bevis får inte radera några token
// - Administration: status och testnotis
// - supportkopplingen: notis till den som rapporterade när teamet eller en administratör svarar eller ändrar status,
//   aldrig ärendets text, aldrig när det är hen själv som ändrar
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-push-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const P = await import('../server/push.js');
const S = await import('../server/support.js');
const relay = await import('../server/relay.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;

// ---------- låtsat relä ----------
const SECRET = crypto.randomBytes(32), SERVER_ID = 'hemma123';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const hmac = (k, m) => crypto.createHmac('sha256', k).update(m).digest('hex');
const fake = { push: true, received: [], invalid: new Set(), badProof: false, nonces: new Set(), rejected: 0 };
const relaySrv = http.createServer((q, s) => {
  const chunks = [];
  q.on('data', c => chunks.push(c));
  q.on('end', () => {
    const raw = Buffer.concat(chunks);
    const out = (code, body, nonce) => {
      const b = JSON.stringify(body);
      const h = { 'content-type': 'application/json' };
      if (nonce) h['x-braxhn-proof'] = fake.badProof ? 'fel' : hmac(SECRET, `push2|${SERVER_ID}|${nonce}|${sha(b)}`);
      s.writeHead(code, h); s.end(b);
    };
    if (q.url === '/_relay/health') return out(200, { ok: true, version: '1.0.0', push: fake.push });
    if (q.url !== '/_relay/push') return out(404, { error: 'Okänd adress' });
    const id = q.headers['x-braxhn-server'], time = q.headers['x-braxhn-time'], nonce = q.headers['x-braxhn-nonce'];
    const ok = id === SERVER_ID && Math.abs(Date.now() / 1000 - +time) < 300 && /^[0-9a-f]{32}$/.test(nonce) && !fake.nonces.has(nonce)
      && q.headers['x-braxhn-sig'] === hmac(SECRET, `push1|${id}|${time}|${nonce}|${sha(raw)}`);
    if (!ok) { fake.rejected++; return out(401, { error: 'Nekad' }); }
    fake.nonces.add(nonce);
    if (!fake.push) return out(503, { error: 'Reläet har ingen push-nyckel', push: false }, nonce);
    const b = JSON.parse(raw);
    fake.received.push(b);
    const invalid = b.tokens.map(t => t.token).filter(t => fake.invalid.has(t));
    out(200, { ok: true, sent: b.tokens.length - invalid.length, failed: invalid.length, invalid }, nonce);
  });
});
await new Promise(r => relaySrv.listen(0, '127.0.0.1', r));
const pairFake = () => {
  D.setSetting('relay_url', `http://127.0.0.1:${relaySrv.address().port}`);
  D.setSetting('relay_server', SERVER_ID);
  D.setSetting('relay_secret', SECRET.toString('base64url'));
};
const unpairFake = () => { for (const k of ['relay_url', 'relay_server', 'relay_secret']) D.setSetting(k, ''); };
after(() => { srv.close(); relaySrv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

// ---------- konton ----------
const PW = 'Push-test-2026!';
const mk = async (name, o = {}) => Number(D.run('INSERT INTO users(name,pass,is_admin,created,parent_id,lang) VALUES(?,?,?,0,?,?)', name, await auth.hashPw(PW), o.admin ? 1 : 0, o.parent ?? null, o.lang ?? null).lastInsertRowid);
const ADMIN = await mk('Ägaren', { admin: true });
const BO = await mk('Bo');
const EVA = await mk('Eva', { lang: 'en' });
const BARN = await mk('Lillan', { parent: BO });
const req = async (p, { method = 'GET', body, token, headers = {} } = {}) => {
  const h = { ...headers }; if (token) h.authorization = 'Bearer ' + token; if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch {}
  return { status: r.status, data };
};
const tok = (c) => c.repeat(64);
const reg = (token, device, extra = {}) => req('/api/push/register', { method: 'POST', token, body: { token: device, env: 'production', platform: 'ios', appVersion: '1.7.1', ...extra } });
const devs = () => D.all('SELECT user_id, token, env, platform, app_version, lang FROM push_devices ORDER BY id').map(r => ({ ...r }));
const waitFor = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('väntade förgäves'); };
beforeEach(() => { D.run('DELETE FROM push_devices'); fake.received.length = 0; fake.invalid.clear(); fake.push = true; fake.badProof = false; pairFake(); });

test('registrering: bara appinloggningar, kontroll av fälten, en token hör till en profil och flyttas vid byte', async () => {
  const bo = auth.createSession(BO, 'app'), eva = auth.createSession(EVA, 'app'), web = auth.createSession(BO, 'web');
  assert.equal((await reg(bo, tok('a'))).status, 200);
  assert.deepEqual(devs(), [{ user_id: BO, token: tok('a'), env: 'production', platform: 'ios', app_version: '1.7.1', lang: 'sv' }]);
  // Webben och fel värden
  assert.equal((await reg(web, tok('b'))).status, 403);
  assert.equal((await reg(bo, 'inte-hex')).status, 400);
  assert.equal((await reg(bo, tok('b'), { env: 'development' })).status, 400);
  assert.equal((await reg(bo, tok('b'), { platform: 'android' })).status, 400);
  assert.equal((await req('/api/push/register', { method: 'POST', body: { token: tok('b') } })).status, 401, 'utan inloggning');
  // Versaler blir gemener; samma inloggning med en ny token ersätter den gamla (iOS byter ibland)
  assert.equal((await reg(bo, tok('C'), { env: 'sandbox', appVersion: 'x'.repeat(40) })).status, 200);
  assert.deepEqual(devs().map(d => [d.user_id, d.token, d.env, d.app_version]), [[BO, tok('c'), 'sandbox', null]]);
  // Eva loggar in på samma enhet: token flyttas till henne, med telefonens språk
  const r = await req('/api/push/register', { method: 'POST', token: eva, headers: { 'accept-language': 'en-GB' }, body: { token: tok('c'), env: 'production' } });
  assert.equal(r.status, 200);
  assert.deepEqual(devs().map(d => [d.user_id, d.token, d.lang]), [[EVA, tok('c'), 'en']]);
  // Högst MAX_DEVICES per profil
  for (let i = 0; i < P.MAX_DEVICES + 2; i++) await reg(auth.createSession(BO, 'app'), crypto.randomBytes(32).toString('hex'));
  assert.equal(D.get('SELECT COUNT(*) AS n FROM push_devices WHERE user_id=?', BO).n, P.MAX_DEVICES);
});

test('token rensas vid utloggning, profilbyte, DELETE och när inloggningen tas bort', async () => {
  const a = auth.createSession(BO, 'app');
  await reg(a, tok('a'));
  assert.equal((await req('/api/logout', { method: 'POST', token: a })).status, 200);
  assert.deepEqual(devs(), [], 'utloggning');

  const b = auth.createSession(BO, 'app');
  await reg(b, tok('b'));
  const sw = await req('/api/profiles/switch', { method: 'POST', token: b, body: { id: BARN } });
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  assert.deepEqual(devs(), [], 'profilbytet avslutar inloggningen – appen registrerar igen med den nya');
  await reg(sw.data.token, tok('b'));
  assert.deepEqual(devs().map(d => d.user_id), [BARN]);

  const c = auth.createSession(EVA, 'app');
  await reg(c, tok('c'));
  // DELETE glömmer bara den egna: Evas DELETE med Lillans token rör inte den
  assert.deepEqual((await req('/api/push/register', { method: 'DELETE', token: c, body: { token: tok('b') } })).data, { ok: true, removed: 1 });
  assert.deepEqual(devs().map(d => d.token), [tok('b')]);
  // Borttagen enhet (Administration → Enheter, "logga ut överallt")
  auth.endSessions('user_id=?', [BARN]);
  assert.deepEqual(devs(), []);
});

test('pushToUser: signerad förfrågan genom reläet, profilens eller enhetens språk, ogiltiga token glöms', async () => {
  const { msg } = await import('../server/i18n.js');
  await reg(auth.createSession(BO, 'app'), tok('a'));
  await reg(auth.createSession(BO, 'app'), tok('b'), { env: 'sandbox' });
  fake.invalid.add(tok('b'));
  const r = await P.pushToUser(BO, { title: msg('Ditt ärende har fått svar'), body: msg('Öppna Mina ärenden för att se mer.'), data: { kind: 'support', id: 3 }, collapseId: 'support-3', threadId: 'support' });
  assert.deepEqual(r, { sent: 1, invalid: 1 });
  assert.deepEqual(fake.received[0], { tokens: [{ token: tok('a'), env: 'production' }, { token: tok('b'), env: 'sandbox' }],
    alert: { title: 'Ditt ärende har fått svar', body: 'Öppna Mina ärenden för att se mer.' }, data: { kind: 'support', id: 3 }, collapseId: 'support-3', threadId: 'support' });
  assert.deepEqual(devs().map(d => d.token), [tok('a')], 'den ogiltiga är glömd');
  // Eva har valt engelska i profilen
  await reg(auth.createSession(EVA, 'app'), tok('e'));
  await P.pushToUser(EVA, { title: msg('Ditt ärende har fått svar'), body: 'fast text' });
  assert.equal(fake.received.at(-1).alert.title, 'Your ticket has a reply');
});

test('pushToUser gör ingenting utan relä, när reläet saknar push, och glömmer inga token när reläets bevis fattas', async () => {
  await reg(auth.createSession(BO, 'app'), tok('a'));
  assert.deepEqual(await P.pushToUser(ADMIN, { title: 'x', body: 'y' }), { sent: 0, invalid: 0, skipped: 'inga enheter' });
  unpairFake();
  assert.deepEqual(await P.pushToUser(BO, { title: 'x', body: 'y' }), { sent: 0, invalid: 0, skipped: 'inget relä' });
  pairFake();
  // Reläet frågas om push (cachat) – utan nyckel: inget skickas
  fake.push = false;
  await relay.relayPush({ maxAge: 0 });
  assert.deepEqual(await P.pushToUser(BO, { title: 'x', body: 'y' }), { sent: 0, invalid: 0, skipped: 'reläet har ingen push' });
  fake.push = true;
  await relay.relayPush({ maxAge: 0 });
  // Ett svar som inte är signerat av reläet: inget glöms
  fake.invalid.add(tok('a')); fake.badProof = true;
  const r = await P.pushToUser(BO, { title: 'x', body: 'y' });
  assert.equal(r.sent, 0); assert.match(r.error, /kunde inte verifieras/);
  assert.deepEqual(devs().map(d => d.token), [tok('a')]);
  assert.equal(fake.rejected, 0, 'alla förfrågningar var rätt signerade');
});

test('Administration: status och testnotis till sina egna enheter', async () => {
  const adminWeb = auth.createSession(ADMIN, 'web');
  const st = await req('/api/admin/push', { token: adminWeb });
  assert.equal(st.status, 200);
  assert.deepEqual(st.data, { relay: true, push: true, devices: 0, users: 0, mine: 0 });
  const none = await req('/api/admin/push/test', { method: 'POST', token: adminWeb });
  assert.equal(none.status, 409); assert.match(none.data.error, /ingen iPhone eller iPad/);
  await reg(auth.createSession(ADMIN, 'app'), tok('f'));
  await reg(auth.createSession(BO, 'app'), tok('a'));
  assert.deepEqual((await req('/api/admin/push', { token: adminWeb })).data, { relay: true, push: true, devices: 2, users: 2, mine: 1 });
  const t = await req('/api/admin/push/test', { method: 'POST', token: adminWeb });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(t.data.sent, 1);
  assert.deepEqual(fake.received.at(-1).tokens, [{ token: tok('f'), env: 'production' }], 'bara administratörens egen enhet');
  assert.equal(fake.received.at(-1).alert.title, 'Testnotis från BraXhn TV');
  // Vanliga användare når inte administrationen
  assert.equal((await req('/api/admin/push', { token: auth.createSession(BO, 'web') })).status, 403);
  // Ingen token i svaren
  assert.ok(!JSON.stringify(st.data).includes(tok('f')));
});

test('supportkopplingen: notis när teamet eller en administratör svarar eller ändrar status – utan ärendets text', async () => {
  await reg(auth.createSession(BO, 'app'), tok('a'));
  const allowed = () => true;
  const r = S.create({ id: BO, is_admin: 0 }, { kind: 'bug', area: 'film', title: 'Hemlig rubrik', text: 'Hemlig text om mitt bibliotek' }, allowed);
  await new Promise(x => setTimeout(x, 50));
  assert.equal(fake.received.length, 0, 'ett nytt ärende ger ingen notis till den som skrev det');
  const last = () => fake.received.at(-1);
  const step = async (fn, title) => { const n = fake.received.length; fn(); await waitFor(() => fake.received.length > n); assert.equal(last().alert.title, title); };
  await step(() => S.approve(r.id, {}, ADMIN), 'Ditt ärende är skickat till teamet');
  await step(() => S.teamUpdate(r.id, { status: 'working' }), 'Teamet arbetar med ditt ärende');
  await step(() => S.teamUpdate(r.id, { status: 'working', reply: 'Vi tittar på det' }), 'Ditt ärende har fått svar');
  await step(() => S.teamUpdate(r.id, { status: 'needinfo', reply: 'Vilken film?' }), 'Teamet har en fråga om ditt ärende');
  await step(() => S.reply(S.ticket(r.id), { id: ADMIN, is_admin: 1 }, { text: 'Alla filmer' }), 'Ditt ärende har fått svar');
  await step(() => S.teamUpdate(r.id, { status: 'fixed', version: '1.7.1' }), 'Ditt ärende är åtgärdat i 1.7.1');
  await step(() => S.reopen(r.id, { to: 'approved' }, ADMIN), 'Ditt ärende har öppnats igen');
  await step(() => S.teamUpdate(r.id, { status: 'fixed' }), 'Ditt ärende är åtgärdat');
  for (const b of fake.received) {
    assert.deepEqual(b.data, { kind: 'support', id: r.id });
    assert.equal(b.collapseId, `support-${r.id}`);
    assert.equal(b.alert.body, 'Öppna Mina ärenden för att se mer.');
    const all = JSON.stringify(b);
    for (const secret of ['Hemlig', 'bibliotek', 'Vilken film', 'Alla filmer', 'Vi tittar']) assert.ok(!all.includes(secret), `${secret} i pushen`);
  }
  // Avslag av ett nytt ärende
  const r2 = S.create({ id: BO, is_admin: 0 }, { kind: 'idea', area: 'annat', text: 'Ett förslag' }, allowed);
  await step(() => S.reject(r2.id, { note: 'Finns redan' }, ADMIN), 'Ditt ärende skickades inte vidare');
  // Administratören ändrar sitt eget ärende: ingen notis till sig själv
  await reg(auth.createSession(ADMIN, 'app'), tok('f'));
  const mineT = S.create({ id: ADMIN, is_admin: 1 }, { kind: 'bug', area: 'annat', text: 'Mitt eget' }, allowed);
  S.teamUpdate(mineT.id, { status: 'fixed' });
  S.reopen(mineT.id, { to: 'approved' }, ADMIN);
  await new Promise(x => setTimeout(x, 100));
  const toAdmin = fake.received.filter(b => b.tokens.some(t => t.token === tok('f')));
  assert.deepEqual(toAdmin.map(b => b.alert.title), ['Ditt ärende är åtgärdat'], 'teamets ändring ja, den egna nej');
  // Ingen enhet: inget anrop till reläet alls
  const n = fake.received.length;
  const r3 = S.create({ id: EVA, is_admin: 0 }, { kind: 'bug', area: 'annat', text: 'Utan app' }, allowed);
  S.approve(r3.id, {}, ADMIN);
  await new Promise(x => setTimeout(x, 100));
  assert.equal(fake.received.length, n);
  assert.equal(S.pushMessage({ id: 1 }, 'okänt'), null);
});
