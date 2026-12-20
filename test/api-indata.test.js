// Serverns API: indata, felkoder och behörigheter (testbottarnas fynd i december 2026).
// 1. Ett konto med åldersgräns kan inte skapa eller byta till en profil med högre (eller ingen) åldersgräns.
// 2. För stor kropp (413): anslutningen stängs, så att nästa förfrågan på samma anslutning inte fastnar.
// 3. Routes som tål en tom kropp (hälsokontrollen, webbens fellogg) ger 413 för en för stor kropp – inte 500.
// 4. Fel typ i JSON (objekt eller tal där en text väntas) ger 400, aldrig 500 eller namnet "[object Object]".
// 5. Bibliotekens antal titlar räknar bara det som en begränsad profil får se.
// 6. Borttagning av något som inte finns ger 404 och ingen rad i granskningsloggen.
// 7. Statiska fel och bildfel har ett felmeddelande.
// Körs i samma process; kräver inte ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { freePort } from './helpers/port.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-indata-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
fs.mkdirSync(path.join(process.env.MEDIA_ROOT, 'Filmer'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');

const PORT = await freePort(1);
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(PORT, '127.0.0.1', r));
const B = `http://127.0.0.1:${PORT}`;
after(() => { srv.close(); srv.closeAllConnections?.(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const PW = 'Testlösen-2026!';
const ADMIN = Number(D.run('INSERT INTO users(name,pass,is_admin,created,remote_allowed) VALUES(?,?,1,0,1)', 'admin', await auth.hashPw(PW)).lastInsertRowid);
const admin = auth.createSession(ADMIN, 'app');
const LIB = Number(D.run('INSERT INTO libraries(name,type,path) VALUES(?,?,?)', 'Filmer', 'movie', path.join(process.env.MEDIA_ROOT, 'Filmer')).lastInsertRowid);
const film = (title, age) => Number(D.run('INSERT INTO items(library_id,kind,title,sort_title,year,age,added) VALUES(?,?,?,?,?,?,?)', LIB, 'movie', title, title, 2020, age, 1).lastInsertRowid);
const BARN = film('Barnfilm', 7), VUXEN = film('Vuxenfilm', 15);
film('Vuxenfilm två', 15);

async function req(p, { method = 'GET', body, token = admin, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
}
const auditCount = (ev) => D.get('SELECT COUNT(*) AS n FROM audit WHERE event=?', ev).n;

test('konto med åldersgräns: profiler får aldrig högre eller ingen gräns', async () => {
  const inv = await req('/api/invites', { method: 'POST', body: { maxAge: 7 } });
  assert.equal(inv.status, 200, JSON.stringify(inv.data));
  const acc = await req(`/api/invite/${inv.data.token}`, { method: 'POST', token: '', body: { name: 'kidkonto', password: 'Barnlösen-2026!', app: true } });
  assert.equal(acc.status, 200, JSON.stringify(acc.data));
  const kid = acc.data.token, kidId = acc.data.user.id;
  assert.equal(D.get('SELECT max_age FROM users WHERE id=?', kidId).max_age, 7);
  // Ny profil utan gräns och med högre gräns: båda får kontots gräns
  assert.equal((await req('/api/profiles', { method: 'POST', token: kid, body: { name: 'Fri' } })).status, 200);
  assert.equal((await req('/api/profiles', { method: 'POST', token: kid, body: { name: 'Tonår', maxAge: 15 } })).status, 200);
  assert.equal((await req('/api/profiles', { method: 'POST', token: kid, body: { name: 'Liten', maxAge: 3 } })).status, 200);
  const list = (await req('/api/profiles', { token: kid })).data.profiles;
  const by = Object.fromEntries(list.map(p => [p.name, p]));
  assert.equal(by.Fri.maxAge, 7);
  assert.equal(by.Tonår.maxAge, 7);
  assert.equal(by.Liten.maxAge, 3); // lägre gräns än kontot är tillåten
  // Ändring uppåt eller till ingen gräns sänks också
  assert.equal((await req(`/api/profiles/${by.Liten.id}`, { method: 'PUT', token: kid, body: { maxAge: null } })).status, 200);
  assert.equal(D.get('SELECT max_age FROM users WHERE id=?', by.Liten.id).max_age, 7);
  // Byt till "Fri" (med kontots eget lösenord om det behövs): 15-årsfilmen syns ändå inte
  let sw = await req('/api/profiles/switch', { method: 'POST', token: kid, body: { id: by.Fri.id } });
  if (sw.status === 401) sw = await req('/api/profiles/switch', { method: 'POST', token: kid, body: { id: by.Fri.id, password: 'Barnlösen-2026!' } });
  assert.equal(sw.status, 200, JSON.stringify(sw.data));
  const fri = sw.data.token;
  assert.ok([403, 404].includes((await req(`/api/items/${VUXEN}`, { token: fri })).status));
  assert.equal((await req(`/api/items/${BARN}`, { token: fri })).status, 200);
  // Sänks kontots gräns (t.ex. av enkel inloggning) följer profilerna med; administratörens profiler begränsas inte
  D.run('UPDATE users SET max_age=5 WHERE id=?', kidId);
  assert.equal(D.get('SELECT max_age FROM users WHERE id=?', by.Fri.id).max_age, 5);
  assert.equal(D.get('SELECT max_age FROM users WHERE id=?', by.Liten.id).max_age, 5);
  assert.equal((await req('/api/profiles', { method: 'POST', body: { name: 'Adminprofil' } })).status, 200);
  assert.equal(D.get("SELECT max_age FROM users WHERE name='Adminprofil'").max_age, null);
});

/** Rå förfrågan med för stor kropp och sedan en till på samma anslutning: svaren som text, och om anslutningen stängdes */
function rawTwice(first, second) {
  return new Promise((resolve) => {
    const s = net.connect(PORT, '127.0.0.1');
    let out = '', closed = false;
    s.on('data', d => { out += d; });
    s.on('error', () => {});
    s.on('close', () => { closed = true; clearTimeout(timer); resolve({ out, closed }); });
    s.write(first);
    setTimeout(() => { if (!s.destroyed) s.write(second); }, 200);
    const timer = setTimeout(() => { s.destroy(); resolve({ out, closed }); }, 3000);
  });
}

test('413: anslutningen stängs efter svaret, nästa förfrågan fastnar inte', async () => {
  const big = '{"a":"' + 'x'.repeat(2 << 20) + '"}';
  for (const head of [`Content-Length: ${big.length}`, 'Transfer-Encoding: chunked']) {
    const body = head.startsWith('Transfer') ? `${big.length.toString(16)}\r\n${big}\r\n0\r\n\r\n` : big;
    const t0 = Date.now();
    const r = await rawTwice(`PUT /api/me/lang HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${admin}\r\nContent-Type: application/json\r\n${head}\r\n\r\n${body}`,
      `GET /api/health HTTP/1.1\r\nHost: x\r\n\r\n`);
    assert.match(r.out, /^HTTP\/1\.1 413/);
    assert.match(r.out, /Connection: close/i);
    assert.ok(r.closed, 'anslutningen stängdes');
    assert.ok(Date.now() - t0 < 2500, 'svaret kom direkt');
  }
  // Vanliga förfrågningar fungerar som förut (keep-alive)
  assert.equal((await req('/api/me/lang', { method: 'PUT', body: { lang: 'sv' } })).status, 200);
});

test('för stor kropp till routes med valfri kropp: 413, inte 500', async () => {
  const big = '{"full":true,"x":"' + 'x'.repeat(2 << 20) + '"}';
  const h = await req('/api/admin/health/run', { method: 'POST', raw: big, headers: { 'x-forwarded-for': '192.168.1.5' } });
  assert.equal(h.status, 413, JSON.stringify(h.data));
  assert.equal(h.data.error, 'För stor förfrågan');
  const log = await req('/api/clientlog', { method: 'POST', raw: '{"msg":"' + 'x'.repeat(40 << 10) + '"}' });
  assert.equal(log.status, 413);
  // Tom och ogiltig kropp tolkas som förut (inga val)
  assert.notEqual((await req('/api/admin/health/run', { method: 'POST', raw: '{trasig' })).status, 500);
});

test('fel typ i JSON: 400 i stället för 500 eller "[object Object]"', async () => {
  const obj = { toString: 1 };
  const cases = [
    ['/api/login', { name: 'admin', password: obj }, '', 401],
    ['/api/login', { name: { a: 1 }, password: PW }, '', 401],
    ['/api/users', { name: { a: 1 }, password: PW }, admin, 400],
    ['/api/users', { name: 1e308, password: PW }, admin, 400],
    ['/api/users', { name: 'ny-användare', password: obj }, admin, 400],
    ['/api/libraries', { name: { a: 1 }, type: 'movie', path: path.join(process.env.MEDIA_ROOT, 'Filmer') }, admin, 400],
    ['/api/me/opds', { password: obj }, admin, 400],
    ['/api/me/password', { current: obj, password: obj }, admin, 400],
    ['/api/profiles', { name: { a: 1 } }, admin, 400],
    ['/api/profiles', { name: 'Pinprofil', pin: obj }, admin, 400],
    ['/api/apikeys', { name: { a: 1 }, scopes: ['read'] }, admin, 400],
  ];
  for (const [p, body, token, want] of cases) {
    const r = await req(p, { method: 'POST', body, token });
    assert.equal(r.status, want, `${p} ${JSON.stringify(body)}: ${JSON.stringify(r.data)}`);
  }
  // Inbjudan: ett objekt som namn ger 400 och inbjudan finns kvar
  const inv = await req('/api/invites', { method: 'POST', body: {} });
  const bad = await req(`/api/invite/${inv.data.token}`, { method: 'POST', token: '', body: { name: { a: 1 }, password: 'Annatlösen-2026!' } });
  assert.equal(bad.status, 400);
  assert.equal((await req(`/api/invite/${inv.data.token}`, { token: '' })).status, 200);
  assert.equal(D.get("SELECT COUNT(*) AS n FROM users WHERE name='[object Object]'").n, 0);
  assert.equal(D.get("SELECT COUNT(*) AS n FROM api_keys WHERE name='[object Object]'")?.n ?? 0, 0);
  // Lösenord som tal fungerar som texten (appar som skickar siffror)
  const u = await req('/api/users', { method: 'POST', body: { name: 'sifferkonto', password: 12345678901234567 } });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal((await req('/api/login', { method: 'POST', token: '', body: { name: 'sifferkonto', password: '12345678901234568', app: true } })).status, 200);
});

test('bibliotekens antal räknar bara det som profilen får se', async () => {
  const P = Number(D.run("INSERT INTO users(name,pass,is_admin,created,parent_id,max_age,remote_allowed) VALUES('lisa','x',0,0,?,7,1)", ADMIN).lastInsertRowid);
  const lisa = auth.createSession(P, 'app');
  const mine = (await req('/api/libraries', { token: lisa })).data.find(l => l.id === LIB);
  assert.equal(mine.count, 1);
  const items = (await req(`/api/libraries/${LIB}/items`, { token: lisa })).data.items;
  assert.equal(items.length, mine.count);
  assert.equal((await req('/api/libraries')).data.find(l => l.id === LIB).count, 3);
});

test('borttagning av något som inte finns: 404 och ingen rad i granskningsloggen', async () => {
  const del0 = auditCount('user_deleted'), rev0 = auditCount('session_revoked');
  assert.equal((await req('/api/users/99999', { method: 'DELETE' })).status, 404);
  assert.equal((await req('/api/users/abc', { method: 'DELETE' })).status, 404);
  assert.equal(auditCount('user_deleted'), del0);
  const other = auth.createSession(ADMIN, 'app');
  const sid = D.get('SELECT rowid AS id FROM sessions ORDER BY rowid DESC LIMIT 1').id;
  const lisaId = D.get("SELECT id FROM users WHERE name='lisa'").id;
  const lisaSid = (auth.createSession(lisaId, 'app'), D.get('SELECT rowid AS id FROM sessions ORDER BY rowid DESC LIMIT 1').id);
  assert.equal((await req(`/api/me/sessions/${lisaSid}`, { method: 'DELETE' })).status, 404); // någon annans
  assert.equal((await req('/api/me/sessions/abc', { method: 'DELETE' })).status, 404);
  assert.equal(auditCount('session_revoked'), rev0);
  assert.equal((await req(`/api/me/sessions/${sid}`, { method: 'DELETE' })).status, 200);
  assert.equal(auditCount('session_revoked'), rev0 + 1);
  assert.equal((await req('/api/profiles', { token: other })).status, 401);
});

test('statiska fel och bildfel har ett felmeddelande', async () => {
  for (const p of ['/..%2f..%2f..%2fetc%2fpasswd', '/index.html%00.js', `/api/image/${BARN}/..%2f..`]) {
    const r = await req(p, { token: '' });
    assert.ok(r.status >= 400, p);
    assert.equal(typeof r.data.error, 'string', p);
    assert.ok(r.data.error.length > 0, `${p}: ${JSON.stringify(r.data)}`);
  }
});
