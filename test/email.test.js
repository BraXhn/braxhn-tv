// E-post (server/email.js, mailin.js, routes/email.js) mot en låtsas-Microsoft Graph på localhost (EMAIL_GRAPH_URL och
// EMAIL_LOGIN_URL pekar dit – inga riktiga Microsoft-tjänster): avstängt som standard och då ändras inget; hemligheterna
// når aldrig webbläsaren; testmejl och token som återanvänds; Glömt lösenordet? (samma svar, engångs, giltighetstid, gränser
// per IP och per konto, utloggning av alla enheter, tvåstegskod, profiler berörs inte); bekräftelse av ny adress;
// avregistrering (List-Unsubscribe); svar på supportärenden via e-post (svarsadress, avsändarkontroll, citat bort);
// inbjudan med e-post; kön försöker igen när Microsoft inte svarar.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { tmpDir } from './helpers/tmp.js';
import { fakeGraph, textOf, headerOf } from './helpers/fakegraph.js';

const ROOT = tmpDir('bxtv-email-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });

const TENANT = 'contoso.onmicrosoft.com', CLIENT = '11111111-2222-3333-4444-555555555555', SECRET = 'Hemlig~Klient~Nyckel_123', BOX = 'support@braxhn.net';
const G = fakeGraph({ tenant: TENANT, clientId: CLIENT, secret: SECRET, mailbox: BOX });
await new Promise(r => G.server.listen(0, '127.0.0.1', r));
const GB = `http://127.0.0.1:${G.server.address().port}`;
process.env.EMAIL_GRAPH_URL = GB;
process.env.EMAIL_LOGIN_URL = GB;

const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const email = await import('../server/email.js');
const mailin = await import('../server/mailin.js');
const routes = await import('../server/routes/email.js');
const keys = await import('../server/apikeys.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); G.server.close(); });

const PW = 'Epost-test-2026!';
const mk = async (name, o = {}) => Number(D.run('INSERT INTO users(name,pass,is_admin,created,parent_id,max_age,lang) VALUES(?,?,?,0,?,?,?)', name, await auth.hashPw(PW), o.admin ? 1 : 0, o.parent ?? null, o.maxAge ?? null, o.lang ?? null).lastInsertRowid);
const ADMIN = await mk('Ägaren', { admin: true });
const BO = await mk('Bo');
const EVA = await mk('Eva', { lang: 'en' });
const BARN = await mk('Lillan', { parent: BO, maxAge: 7 });
const hdr = (id) => ({ authorization: 'Bearer ' + auth.createSession(id, 'app') });
const req = async (p, { method = 'GET', body, headers = {}, redirect = 'follow' } = {}) => {
  const h = { ...headers }; if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect });
  const text = await r.text(); let data = null; try { data = JSON.parse(text); } catch {}
  return { status: r.status, data, text, headers: r.headers };
};
const post = (p, body = {}, headers = {}) => req(p, { method: 'POST', body, headers });
const put = (p, body = {}, headers = {}) => req(p, { method: 'PUT', body, headers });
const A = hdr(ADMIN);
/** Kör kön och väntar på det som skickats */
const flushed = async () => { await new Promise(r => setTimeout(r, 80)); await email.flush(); };
const lastTo = (addr) => [...G.sent].reverse().find(m => (headerOf(m.raw, 'To') || '').includes(addr));
const linkIn = (raw, re) => { const m = re.exec(textOf(raw)); return m && m[1]; };
const audits = (event) => D.all('SELECT * FROM audit WHERE event=?', event);

test('avstängt som standard: inget ändras, ingen länk på inloggningssidan och inga mejl', async () => {
  assert.equal(email.configured(), false);
  assert.equal((await req('/api/status')).data.passwordReset, false);
  const f = await post('/api/password/forgot', { login: 'Bo' });
  assert.equal(f.status, 400);
  assert.match(f.data.error, /inte påslagen.*be administratören/);
  const me = await req('/api/me/email', { headers: hdr(BO) });
  assert.equal(me.data.available, false);
  // Administratören kan ändå skriva in en adress (den räknas som bekräftad), och inget skickas
  assert.equal((await put(`/api/users/${BO}`, { email: 'Bo@Example.se' }, A)).status, 200);
  const users = (await req('/api/users', { headers: A })).data;
  assert.equal(users.find(u => u.id === BO).email, 'bo@example.se');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM email_queue').n, 0);
  assert.equal(G.requests.length, 0, 'ingen kontakt med Microsoft');
  // En profil har ingen egen adress
  assert.equal((await put(`/api/users/${BARN}`, { email: 'barn@example.se' }, A)).status, 400);
  // En inbjudan med e-post när e-post är av: tydligt fel
  const inv = await post('/api/invites', { email: 'ny@example.se' }, A);
  assert.equal(inv.status, 400);
});

test('Administration → E-post: bara administratören, och hemligheten skickas aldrig tillbaka', async () => {
  D.setSetting('public_url', 'https://tv.example.se');
  assert.equal((await req('/api/admin/email', { headers: hdr(BO) })).status, 403);
  const bad = await put('/api/admin/email', { provider: 'graph', from: 'inte-en-adress' }, A);
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /Avsändaradressen/);
  const r = await put('/api/admin/email', { provider: 'graph', from: BOX, fromName: 'Braxhn TV', graph: { tenant: TENANT, clientId: CLIENT, secret: SECRET, mailbox: BOX }, receive: true }, A);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.graph.secretSet, true);
  assert.equal(r.data.missing, null);
  for (const t of [r.text, (await req('/api/admin/email', { headers: A })).text, (await req('/api/users', { headers: A })).text, (await req('/api/status')).text])
    assert.ok(!t.includes(SECRET), 'klienthemligheten finns aldrig i ett svar');
  // Sparad krypterad, inte i klartext i databasen
  assert.ok(!String(D.getSetting('email_graph_secret', '')).includes(SECRET));
  assert.ok(fs.existsSync(path.join(process.env.CONFIG_DIR, 'email.key')));
  // Tom hemlighet behåller den sparade
  await put('/api/admin/email', { graph: { secret: '' } }, A);
  assert.equal(email.cfg().graph.secret, SECRET);
  assert.equal((await req('/api/status')).data.passwordReset, true);
  // Diagnostiken (som kan skickas till supporten) har inga e-postinställningar
  const diag = await req('/api/admin/diagnostics', { headers: A });
  if (diag.status === 200) assert.ok(!diag.text.includes(SECRET) && !diag.text.includes('email_graph'));
});

test('testmejl via Microsoft Graph: MIME med rätt avsändare, token återanvänds, tydligt fel med fel hemlighet', async () => {
  const before = G.tokens;
  const r = await post('/api/admin/email/test', { to: 'anna@example.se' }, A);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.read, true, 'läsbehörigheten provas när svar tas emot');
  const m = lastTo('anna@example.se');
  assert.ok(m);
  assert.match(headerOf(m.raw, 'From'), /Braxhn TV <support@braxhn\.net>/);
  assert.match(textOf(m.raw), /Det fungerar!/);
  assert.doesNotMatch(m.raw, /<img[^>]+src="https?:/i, 'inga bilder utifrån (spårning)');
  await post('/api/admin/email/test', { to: 'anna@example.se' }, A);
  assert.equal(G.tokens, before + 1, 'samma token används igen tills den gått ut');
  assert.ok(G.requests.filter(x => x.path.endsWith('/sendMail')).every(x => /^Bearer tok-/.test(x.auth)));
  // Fel hemlighet: svensk förklaring, och hemligheten syns inte i felet
  await put('/api/admin/email', { graph: { secret: 'fel-hemlighet' } }, A);
  const e = await post('/api/admin/email/test', { to: 'anna@example.se' }, A);
  assert.equal(e.status, 502);
  assert.match(e.data.error, /klienthemlighet/i);
  assert.ok(!e.text.includes('fel-hemlighet'));
  await put('/api/admin/email', { graph: { secret: SECRET } }, A);
  assert.equal((await post('/api/admin/email/test', { to: 'anna@example.se' }, A)).status, 200);
  assert.ok(email.status().lastOk > 0);
});

test('Glömt lösenordet?: samma svar oavsett konto, engångslänk, alla enheter loggas ut, profilerna berörs inte', async () => {
  routes._resetLimits();
  const boSession = hdr(BO), kidSession = hdr(BARN);
  assert.equal((await req('/api/me/email', { headers: boSession })).status, 200);
  const sent0 = G.sent.length;
  const a = await post('/api/password/forgot', { login: 'Bo' });
  const b = await post('/api/password/forgot', { login: 'Finns Inte' });
  const c2 = await post('/api/password/forgot', { login: 'okänd@example.se' });
  const kid = await post('/api/password/forgot', { login: 'Lillan' });
  for (const x of [a, b, c2, kid]) { assert.equal(x.status, 200); assert.deepEqual(x.data, a.data, 'samma svar'); }
  await flushed();
  assert.equal(G.sent.length, sent0 + 1, 'bara Bo fick ett mejl');
  const m = lastTo('bo@example.se');
  const token = linkIn(m.raw, /#\/login\/reset\/([a-f0-9]{64})/);
  assert.ok(token, 'länken i mejlet');
  assert.ok(textOf(m.raw).includes('https://tv.example.se/#/login/reset/'), 'länken går till serverns publika adress, aldrig förfrågans Host');
  // Bara hashen i databasen
  assert.equal(D.get('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash=?', token).n, 0);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM email_tokens WHERE token_hash=?', email.sha(token)).n, 1);
  assert.equal((await post('/api/password/reset/check', { token })).data.valid, true);
  assert.equal((await post('/api/password/reset/check', { token: 'a'.repeat(64) })).status, 404);
  const weak = await post('/api/password/reset', { token, password: '123' });
  assert.equal(weak.status, 400);
  const ok = await post('/api/password/reset', { token, password: 'Nytt-hemligt-ord-2027!' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await req('/api/me/email', { headers: boSession })).status, 401, 'Bo utloggad överallt');
  assert.equal((await req('/api/me/email', { headers: kidSession })).status, 401, 'profilerna i hushållet också');
  assert.equal(await auth.checkPw('Nytt-hemligt-ord-2027!', D.get('SELECT pass FROM users WHERE id=?', BO).pass), true);
  assert.equal(await auth.checkPw(PW, D.get('SELECT pass FROM users WHERE id=?', BARN).pass), true, 'profilens lösenord oförändrat');
  // Engångs
  assert.equal((await post('/api/password/reset', { token, password: 'Ett-annat-lösen-2027' })).status, 404);
  assert.equal(audits('password_reset').length, 1);
  await flushed();
  assert.match(textOf(lastTo('bo@example.se').raw), /med en länk från e-post/, 'besked om att lösenordet ändrats');
  // Inloggning med det nya lösenordet, ingen automatisk inloggning av återställningen
  assert.equal((await post('/api/login', { name: 'Bo', password: 'Nytt-hemligt-ord-2027!' })).status, 200);
});

test('Glömt lösenordet?: länken går ut, en ny begäran gör den förra ogiltig, gränser per konto och per IP', async () => {
  routes._resetLimits();
  await post('/api/password/forgot', { login: 'bo@example.se' });
  await flushed();
  const t1 = linkIn(lastTo('bo@example.se').raw, /#\/login\/reset\/([a-f0-9]{64})/);
  await post('/api/password/forgot', { login: 'Bo' });
  await flushed();
  const t2 = linkIn(lastTo('bo@example.se').raw, /#\/login\/reset\/([a-f0-9]{64})/);
  assert.notEqual(t1, t2);
  assert.equal((await post('/api/password/reset/check', { token: t1 })).status, 404, 'den förra länken gäller inte längre');
  D.run('UPDATE email_tokens SET expires=? WHERE token_hash=?', D.now() - 1, email.sha(t2));
  const gone = await post('/api/password/reset', { token: t2, password: 'Nytt-lösen-igen-2027' });
  assert.equal(gone.status, 404);
  assert.match(gone.data.error, /gått ut.*Glömt lösenordet/);
  // Per konto: högst FORGOT_ACCOUNT mejl i timmen (två redan) – sedan tyst, samma svar
  const n0 = G.sent.length;
  routes._resetLimits();
  for (let i = 0; i < routes.FORGOT_ACCOUNT + 1; i++) assert.equal((await post('/api/password/forgot', { login: 'Bo' })).status, 200);
  await flushed();
  assert.equal(G.sent.length, n0 + routes.FORGOT_ACCOUNT);
  // Per IP
  routes._resetLimits();
  let last;
  for (let i = 0; i <= routes.FORGOT_IP; i++) last = await post('/api/password/forgot', { login: 'Ingen' });
  assert.equal(last.status, 429);
  routes._resetLimits();
});

test('Glömt lösenordet?: med tvåstegsverifiering krävs koden också', async () => {
  routes._resetLimits();
  D.run("UPDATE users SET totp_enabled=1, totp_secret='JBSWY3DPEHPK3PXP' WHERE id=?", BO);
  await post('/api/password/forgot', { login: 'Bo' });
  await flushed();
  const t = linkIn(lastTo('bo@example.se').raw, /#\/login\/reset\/([a-f0-9]{64})/);
  assert.equal((await post('/api/password/reset/check', { token: t })).data.need2fa, true);
  const r = await post('/api/password/reset', { token: t, password: 'Lösen-med-kod-2027!' });
  assert.equal(r.status, 401);
  assert.equal(r.data.need2fa, true);
  const wrong = await post('/api/password/reset', { token: t, password: 'Lösen-med-kod-2027!', code: '000000' });
  assert.equal(wrong.status, 401);
  assert.equal((await post('/api/password/reset/check', { token: t })).data.valid, true, 'fel kod förbrukar inte länken');
  D.run('UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?', BO);
});

test('Mitt konto → E-post: ny adress används först när den bekräftats, den gamla får besked', async () => {
  routes._resetLimits();
  const H = hdr(BO);
  const noPw = await put('/api/me/email', { email: 'bo.ny@example.se', password: 'fel' }, H);
  assert.equal(noPw.status, 400);
  assert.match(noPw.data.error, /Lösenordet stämmer inte/);
  const r = await put('/api/me/email', { email: 'Bo.Ny@Example.se', password: 'Nytt-hemligt-ord-2027!' }, H);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.sent, true);
  assert.equal(r.data.email, 'bo@example.se', 'den gamla gäller tills den nya bekräftats');
  assert.equal(r.data.pending, 'bo.ny@example.se');
  await flushed();
  const t = linkIn(lastTo('bo.ny@example.se').raw, /#\/login\/verify\/([a-f0-9]{64})/);
  assert.ok(t);
  const v = await post('/api/email/verify', { token: t });
  assert.equal(v.status, 200, v.text);
  assert.equal(D.get('SELECT email FROM users WHERE id=?', BO).email, 'bo.ny@example.se');
  assert.equal((await post('/api/email/verify', { token: t })).status, 404, 'engångs');
  await flushed();
  assert.match(textOf(lastTo('bo@example.se').raw), /ändrades .* till bo\.ny@example\.se/s);
  // Profilen har ingen egen adress
  assert.equal((await put('/api/me/email', { email: 'x@example.se', password: PW }, hdr(BARN))).status, 400);
  // Inställningarna
  const p = await put('/api/me/email/prefs', { digest: 'weekly', requests: false }, H);
  assert.equal(p.data.prefs.digest, 'weekly');
  assert.equal(p.data.prefs.requests, false);
  assert.equal((await put('/api/me/email/prefs', { digest: 'varje timme' }, H)).status, 400);
});

let TICKET;
test('support: mejl med svarsadress, svar via e-post läggs in, fel avsändare och automatiska svar nekas', async () => {
  const KEY = { 'x-api-key': keys.create({ name: 'Teamet', scopes: ['support'] }, ADMIN).key };
  D.run("UPDATE users SET email='agaren@example.se', email_verified=1 WHERE id=?", ADMIN);
  await mailin.pollOnce(); // första gången: bara det som kommer efter nu
  const t = await post('/api/support', { kind: 'bug', area: 'film', title: 'Batman startar inte', text: 'Fastnar på laddningsskärmen' }, hdr(BO));
  assert.equal(t.status, 200, t.text);
  TICKET = t.data.id ?? t.data.ticket?.id;
  await flushed();
  assert.ok(G.sent.some(m => (headerOf(m.raw, 'Subject') || '').startsWith(`[#${TICKET}] Nytt ärende att granska`)), 'administratören fick veta');
  assert.equal((await post(`/api/admin/support/${TICKET}/approve`, {}, A)).status, 200);
  const up = await post(`/api/v1/support/${TICKET}`, { status: 'needinfo', reply: 'Vilken app använder du?' }, KEY);
  assert.equal(up.status, 200, up.text);
  await flushed();
  const m = [...G.sent].reverse().find(x => (headerOf(x.raw, 'Subject') || '').startsWith(`[#${TICKET}] Teamet har en fråga`));
  assert.ok(m, 'Bo fick frågan');
  assert.match(textOf(m.raw), /Vilken app använder du\?/);
  const replyTo = /<([^>]+)>/.exec(headerOf(m.raw, 'Reply-To'))[1];
  assert.match(replyTo, new RegExp(`^support\\+t${TICKET}-${BO}-[a-f0-9]{20}@braxhn\\.net$`));
  assert.match(headerOf(m.raw, 'List-Unsubscribe'), /\/api\/email\/unsubscribe\//);
  // En förfalskad svarsadress, någon annan avsändare, ett frånvarobesked och ett vanligt mejl till support@
  const fake = G.deliver({ from: 'bo.ny@example.se', to: replyTo.replace(/-[a-f0-9]{20}@/, '-00000000000000000000@'), text: 'Förfalskat' });
  const other = G.deliver({ from: 'eva@example.se', to: replyTo, text: 'Jag är inte Bo' });
  const ooo = G.deliver({ from: 'bo.ny@example.se', to: replyTo, subject: 'Automatiskt svar: semester', text: 'Jag är borta', headers: [{ name: 'Auto-Submitted', value: 'auto-replied' }] });
  const spoof = G.deliver({ from: 'bo.ny@example.se', to: replyTo, text: 'Falsk Bo', headers: [{ name: 'Authentication-Results', value: 'spf=fail smtp.mailfrom=x; dkim=none; dmarc=fail action=none' }] });
  const plain = G.deliver({ from: 'kund@example.se', to: BOX, text: 'Hej support' });
  const real = G.deliver({ from: 'Bo.Ny@example.se', to: replyTo, text: 'Jag använder Apple TV-appen.\n\nMvh Bo\n-- \nBo Bosson\n\nDen 30 dec. 2026 kl. 10:12 skrev Braxhn TV <support@braxhn.net>:\n> Vilken app använder du?' });
  const r = await mailin.pollOnce();
  assert.equal(r.added, 1, JSON.stringify(r));
  const th = JSON.parse(D.get('SELECT thread FROM support_tickets WHERE id=?', TICKET).thread);
  const mine = th.filter(x => x.from === 'user');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].text, 'Jag använder Apple TV-appen.\n\nMvh Bo');
  assert.equal(mine[0].pending, 1, 'väntar på administratörens granskning som ett svar från appen');
  const patched = new Set(G.patched.map(p => p.id));
  for (const x of [other, ooo, spoof, real]) assert.ok(patched.has(x.id), `${x.id} markerat`);
  assert.ok(!patched.has(plain.id), 'vanliga mejl till brevlådan rörs inte');
  assert.ok(!patched.has(fake.id), 'en förfalskad svarsadress rörs inte');
  assert.ok(G.inbox.find(x => x.id === real.id).categories.includes('BraXhn TV'));
  assert.equal(audits('support_reply_email').length, 1);
  // Samma meddelande läggs aldrig in två gånger
  assert.equal((await mailin.pollOnce()).added, 0);
});

test('stripReply: citat, Outlooks rubriker och signaturer tas bort', () => {
  assert.equal(mailin.stripReply('Ok!\r\n\r\nOn Tue, 29 Dec 2026 at 10:00, BraXhn TV <support@braxhn.net> wrote:\r\n> fråga'), 'Ok!');
  assert.equal(mailin.stripReply('Tack\n\n________________________________\nFrån: BraXhn TV <support@braxhn.net>\nSkickat: den 30 december'), 'Tack');
  assert.equal(mailin.stripReply('Svar\n\nSkickat från min iPhone'), 'Svar');
  assert.equal(mailin.stripReply('Rad 1\n> citat\nRad 2'), 'Rad 1\nRad 2');
  assert.equal(mailin.stripReply('-----Original Message-----\nallt'), '');
});

test('avregistrering: GET ändrar inget, POST (ett klick) slutar skicka den sortens mejl', async () => {
  const tok = email.unsubToken(BO, 'support');
  const g = await req(`/api/email/unsubscribe/${tok}`, { redirect: 'manual' });
  assert.equal(g.status, 303);
  assert.equal(g.headers.get('location'), `/#/login/unsub/${tok}`);
  assert.equal(email.prefsOf(D.get('SELECT email_prefs FROM users WHERE id=?', BO)).support, true);
  assert.equal((await req(`/api/email/optout/${tok}`)).data.subscribed, true);
  assert.equal((await post(`/api/email/unsubscribe/${tok}`)).status, 200);
  assert.equal(email.prefsOf(D.get('SELECT email_prefs FROM users WHERE id=?', BO)).support, false);
  assert.equal((await post(`/api/email/unsubscribe/${tok.slice(0, -1)}${tok.endsWith('0') ? '1' : '0'}`)).status, 404, 'en ändrad länk gäller inte');
  assert.equal((await post(`/api/email/unsubscribe/${EVA}.support.${tok.split('.')[2]}`)).status, 404, 'någon annans');
  const n = D.get('SELECT COUNT(*) AS n FROM email_queue').n;
  const S = await import('../server/support.js');
  assert.equal(await email.supportOwner(S.ticket(TICKET), 'working'), null, 'inget mejl efter avregistreringen');
  assert.equal(D.get('SELECT COUNT(*) AS n FROM email_queue').n, n);
});

test('inbjudan med e-post: länken skickas och adressen blir kontots bekräftade', async () => {
  const r = await post('/api/invites', { email: 'Nykomling@Example.se', note: 'Kusinen' }, A);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.data.emailed, true);
  await flushed();
  const m = lastTo('nykomling@example.se');
  assert.ok(textOf(m.raw).includes(`https://tv.example.se/#/invite/${r.data.token}`));
  const acc = await post(`/api/invite/${r.data.token}`, { name: 'Kusinen', password: 'Ett-hemligt-ord-K-2027!' });
  assert.equal(acc.status, 200, acc.text);
  const u = D.get("SELECT email, email_verified FROM users WHERE name='Kusinen'");
  assert.deepEqual({ ...u }, { email: 'nykomling@example.se', email_verified: 1 });
});

test('kön: Microsoft svarar inte – mejlet ligger kvar och skickas senare, inget annat stoppas', async () => {
  G.failSend = { status: 503, always: true, body: { error: { code: 'ServiceUnavailable', message: 'nere' } } };
  const id = await email.accountEvent(EVA, 'password');
  assert.equal(id, null, 'Eva har ingen adress');
  D.run("UPDATE users SET email='eva@example.se', email_verified=1 WHERE id=?", EVA);
  const q = await email.accountEvent(EVA, 'password');
  assert.ok(q);
  await email.flush();
  const row = D.get('SELECT * FROM email_queue WHERE id=?', q);
  assert.ok(row, 'ligger kvar i kön');
  assert.equal(row.tries, 1);
  assert.ok(row.next_try > D.now());
  assert.ok(email.status().lastError);
  G.failSend = null;
  D.run('UPDATE email_queue SET next_try=0');
  await email.flush();
  assert.equal(D.get('SELECT COUNT(*) AS n FROM email_queue WHERE id=?', q).n, 0);
  const m = lastTo('eva@example.se');
  assert.equal(headerOf(m.raw, 'Subject'), 'Your password has been changed', 'på mottagarens språk');
  assert.equal(headerOf(m.raw, 'Content-Language'), 'en');
});
