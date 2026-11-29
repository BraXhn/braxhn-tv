// Sjätte granskningen: återkallad behörighet ska slå igenom direkt, mot servern i testprocessen.
// En enhet (webb- eller appsession) som tas bort, loggas ut eller byter profil tar med sig sina media- och bildtoken,
// engångskoden till hemadressen den begärt och sina pågående strömmar – andra enheter för samma konto påverkas inte.
// Samma sak när administratören tar bort kontot, och när fjärråtkomst stängs av eller åldersgränsen sänks stoppas
// pågående strömmar som inte längre är tillåtna.
// Behöver inte ffmpeg (inget skannas; /direct skickar filen som den är).
process.env.TZ = 'Europe/Stockholm';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-sec6-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
process.env.TMDB_API_KEY = '';
process.env.LOCAL_DETECT = '0';
delete process.env.LOCAL_URL;
fs.mkdirSync(path.join(MEDIA, 'filer'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');

const home = http.createServer(app.handle);
await new Promise(r => home.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${home.address().port}`;
const PW = 'Testlösen-2026!';
const MB = 1048576;
const OUT = { 'x-forwarded-for': '203.0.113.9' }; // utifrån genom en proxy i hemnätet
let admin = '';
const S = {};

async function req(p, { method = 'GET', body, tok = admin, cookie, headers = {} } = {}) {
  const h = { ...headers };
  if (tok) h.authorization = 'Bearer ' + tok;
  if (cookie) h.cookie = 'kt=' + cookie;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, headers: r.headers };
}
const login = async (name, app = true) => {
  const r = await req('/api/login', { method: 'POST', body: { name, password: PW, app, remember: true }, tok: '' });
  if (app) return r.data.token;
  return /kt=([a-f0-9]{64})/.exec(r.headers.get('set-cookie') || '')[1];
};
const sidOf = (tok) => D.get('SELECT rowid AS id FROM sessions WHERE token=?', auth.sha(tok)).id;
/** Strömlänkens mediatoken från /playback (som apparna och Chromecast får den) */
async function mediaTok(tok, id = S.film, extra = '') {
  const r = await req(`/api/items/${id}/playback?a=h264,aac&c=mp4${extra}`, { tok });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const t = /[?&]t=([a-f0-9]{64})/.exec(JSON.stringify(r.data))?.[1];
  assert.ok(t, 'strömlänken har en mediatoken: ' + JSON.stringify(r.data).slice(0, 300));
  return t;
}
const imgTok = async (tok) => (await req('/api/media-token', { method: 'POST', tok })).data.token;
const direct = (t, id = S.film, headers = {}) => req(`/api/stream/${id}/direct?t=${t}`, { tok: '', headers: { range: 'bytes=0-15', ...headers } });
const image = (t) => req(`/api/image/${S.film}/poster?t=${t}`, { tok: '' });

/** Öppnar en lång ström (/direct av den stora filen, 400 MB) och läser den i lugn takt (~10 MB/s), som en spelare.
 *  done löser sig när servern stänger den (en pausad läsare märker aldrig att servern stängt). */
function openStream({ t, tok, id = S.stor, headers = {} }) {
  return new Promise((ok, no) => {
    const h = { ...headers };
    if (tok) h.authorization = 'Bearer ' + tok;
    const r = http.get(`${B}/api/stream/${id}/direct${t ? '?t=' + t : ''}`, { headers: h, agent: false }, (res) => {
      let closed = false, n = 0, timer = null;
      const done = new Promise(c => { const fin = () => { if (!closed) { closed = true; clearTimeout(timer); c(); } }; res.on('close', fin); res.on('end', fin); res.on('error', fin); r.on('error', fin); });
      res.on('data', (d) => { n += d.length; res.pause(); timer = setTimeout(() => res.resume(), 5); });
      ok({ status: res.statusCode, closed: () => closed, done, stop: () => { clearTimeout(timer); r.destroy(); }, n: () => n });
    });
    r.on('error', (e) => { if (!/aborted|socket hang up|ECONNRESET/.test(e.message)) no(e); });
  });
}
const within = (p, ms) => Promise.race([p.then(() => true), new Promise(r => setTimeout(() => r(false), ms))]);

before(async () => {
  const film = path.join(MEDIA, 'filer', 'Film (2020).mp4'), stor = path.join(MEDIA, 'filer', 'Lång film (2021).mp4');
  fs.writeFileSync(film, crypto.randomBytes(200000));
  fs.writeFileSync(stor, 'x'); fs.truncateSync(stor, 400 * MB); // gles fil
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin');
  const T = Math.floor(Date.now() / 1000);
  S.F = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'filer')).lastInsertRowid);
  // Strömmarna är redan kända (som efter en skanning): /playback väljer originalfilen utan ffprobe och ffmpeg
  const streams = JSON.stringify([{ index: 0, type: 'video', codec: 'h264', width: 1280, height: 720, pix: 'yuv420p' }, { index: 1, type: 'audio', codec: 'aac', channels: 2, default: true }]);
  const item = (title, file, age = 0) => Number(D.run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,width,height,streams,age,added)
    VALUES(?,'movie',?,?,2020,?,?,600,'mp4','h264','aac',1280,720,?,?,?)`, S.F, title, title.toLowerCase(), file, fs.statSync(file).size, streams, age, T).lastInsertRowid);
  S.film = item('Film', film); S.stor = item('Lång film', stor, 15);
  S.small = item('Barnfilm', stor, 0);
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'bo', password: PW } })).status, 200);
  S.bo = D.get("SELECT id FROM users WHERE name='bo'").id;
});
after(async () => {
  home.closeAllConnections?.(); home.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

// ---------- 1. en enhet tas bort under Mitt konto ----------
test('DELETE /api/me/sessions/:sid: enhetens media- och bildtoken slutar gälla, de andra enheternas fungerar', async () => {
  const a = await login('bo'), b = await login('bo');
  const ma = await mediaTok(a), mb = await mediaTok(b), ia = await imgTok(a), ib = await imgTok(b);
  for (const t of [ma, mb]) assert.equal((await direct(t)).status, 206);
  for (const t of [ia, ib]) assert.notEqual((await image(t)).status, 401);
  assert.equal((await req(`/api/me/sessions/${sidOf(a)}`, { method: 'DELETE', tok: b })).status, 200);
  assert.equal((await req('/api/status', { tok: a })).data.user, null, 'enheten är utloggad');
  assert.equal((await direct(ma)).status, 401, 'den borttagna enhetens mediatoken gäller inte längre');
  assert.equal((await image(ia)).status, 401, 'den borttagna enhetens bildtoken gäller inte längre');
  assert.equal((await direct(mb)).status, 206, 'den andra enhetens mediatoken gäller fortfarande');
  assert.notEqual((await image(ib)).status, 401, 'den andra enhetens bildtoken gäller fortfarande');
  assert.equal((await req('/api/status', { tok: b })).data.user.id, S.bo);
});

test('DELETE /api/me/sessions/:sid: enhetens pågående ström stoppas direkt, den andra enhetens fortsätter', { timeout: 20000 }, async () => {
  const a = await login('bo'), b = await login('bo');
  const sa = await openStream({ t: await mediaTok(a, S.stor) }), sa2 = await openStream({ tok: a });
  const sb = await openStream({ t: await mediaTok(b, S.stor) }), sb2 = await openStream({ tok: b });
  for (const s of [sa, sa2, sb, sb2]) assert.equal(s.status, 200);
  try {
    assert.equal((await req(`/api/me/sessions/${sidOf(a)}`, { method: 'DELETE', tok: b })).status, 200);
    assert.ok(await within(sa.done, 3000), 'strömmen med enhetens mediatoken stängdes');
    assert.ok(await within(sa2.done, 3000), 'strömmen med enhetens egen inloggning stängdes');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(sb.closed(), false, 'den andra enhetens ström (mediatoken) är öppen');
    assert.equal(sb2.closed(), false, 'den andra enhetens ström (inloggning) är öppen');
  } finally { for (const s of [sa, sa2, sb, sb2]) s.stop(); }
});

test('webbsession som tas bort: mediatoken för Chromecast och engångskoden till hemadressen slutar gälla', async () => {
  assert.equal((await req('/api/settings', { method: 'PUT', body: { localUrl: 'http://192.168.1.2:8420' } })).status, 200);
  const w = await login('bo', false), w2 = await login('bo', false), other = await login('bo');
  const r = await req(`/api/items/${S.film}/playback?a=h264,aac&c=mp4&cast=1`, { tok: '', cookie: w });
  const ct = /[?&]t=([a-f0-9]{64})/.exec(JSON.stringify(r.data))?.[1];
  assert.ok(ct, 'Chromecast-länken har en mediatoken');
  const code = (await req('/api/local/handoff', { method: 'POST', tok: '', cookie: w })).data.code;
  const code2 = (await req('/api/local/handoff', { method: 'POST', tok: '', cookie: w2 })).data.code;
  assert.match(code, /^[a-f0-9]{64}$/);
  assert.equal((await req(`/api/me/sessions/${sidOf(w)}`, { method: 'DELETE', tok: other })).status, 200);
  assert.equal((await direct(ct)).status, 401, 'Chromecast-token från den borttagna webbsessionen');
  const red = await req('/api/local/redeem', { method: 'POST', tok: '', body: { code } });
  assert.equal(red.status, 400, 'engångskoden från den borttagna webbsessionen går inte att lösa in');
  assert.ok(!red.headers.get('set-cookie'));
  assert.equal((await req('/api/local/redeem', { method: 'POST', tok: '', body: { code: code2 } })).status, 200, 'den andra webbsessionens kod fungerar');
  assert.equal((await req('/api/settings', { method: 'PUT', body: { localUrl: '' } })).status, 200);
});

// ---------- 2. utloggning och profilbyte ----------
test('POST /api/logout: enhetens mediatoken och pågående ström slutar gälla, svaret kommer fram', { timeout: 20000 }, async () => {
  const a = await login('bo'), b = await login('bo');
  const ma = await mediaTok(a), mb = await mediaTok(b);
  const s = await openStream({ t: await mediaTok(a, S.stor) });
  try {
    const out = await req('/api/logout', { method: 'POST', tok: a });
    assert.equal(out.status, 200);
    assert.equal((await direct(ma)).status, 401);
    assert.equal((await direct(mb)).status, 206);
    assert.ok(await within(s.done, 3000), 'strömmen stängdes');
  } finally { s.stop(); }
});

test('profilbyte: förra profilens mediatoken på enheten slutar gälla', async () => {
  const a = await login('bo');
  assert.equal((await req('/api/profiles', { method: 'POST', tok: a, body: { name: 'Mini', maxAge: 7 } })).status, 200);
  const ma = await mediaTok(a);
  const sw = await req('/api/profiles/switch', { method: 'POST', tok: a, body: { id: D.get("SELECT id FROM users WHERE name='Mini'").id } });
  assert.equal(sw.status, 200);
  assert.equal((await direct(ma)).status, 401, 'kontots mediatoken följer inte med till barnprofilen');
});

// ---------- 3. allt annat som loggar ut ----------
test('nytt lösenord: engångskoden till hemadressen från en annan enhet går inte att lösa in', async () => {
  assert.equal((await req('/api/settings', { method: 'PUT', body: { localUrl: 'http://192.168.1.2:8420' } })).status, 200);
  const w = await login('bo', false), a = await login('bo');
  const code = (await req('/api/local/handoff', { method: 'POST', tok: '', cookie: w })).data.code;
  const NEW = 'Nyttlösen-2026!x';
  assert.equal((await req('/api/me/password', { method: 'POST', tok: a, body: { current: PW, password: NEW } })).status, 200);
  try {
    assert.equal((await req('/api/local/redeem', { method: 'POST', tok: '', body: { code } })).status, 400);
  } finally {
    assert.equal((await req('/api/me/password', { method: 'POST', tok: a, body: { current: NEW, password: PW } })).status, 200);
    assert.equal((await req('/api/settings', { method: 'PUT', body: { localUrl: '' } })).status, 200);
  }
});

test('Logga ut alla andra enheter: de andra enheternas pågående strömmar stoppas, den egna fortsätter', { timeout: 20000 }, async () => {
  const a = await login('bo'), b = await login('bo');
  const sa = await openStream({ tok: a }), sb = await openStream({ t: await mediaTok(b, S.stor) });
  try {
    assert.equal((await req('/api/me/sessions/revoke-others', { method: 'POST', tok: a })).status, 200);
    assert.ok(await within(sb.done, 3000), 'den andra enhetens ström stängdes');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(sa.closed(), false, 'den egna strömmen är öppen');
  } finally { sa.stop(); sb.stop(); }
});

test('administratören: nytt lösenord och "logga ut överallt" stoppar kontots pågående strömmar', { timeout: 20000 }, async () => {
  for (const body of [{ password: PW }, { logoutAll: true }]) {
    const a = await login('bo');
    const s = await openStream({ t: await mediaTok(a, S.stor) });
    try {
      assert.equal((await req(`/api/users/${S.bo}`, { method: 'PUT', body })).status, 200);
      assert.ok(await within(s.done, 3000), 'strömmen stängdes: ' + JSON.stringify(body));
    } finally { s.stop(); }
  }
});

test('administratören tar bort kontot: pågående strömmar stoppas', { timeout: 20000 }, async () => {
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'gast', password: PW } })).status, 200);
  const g = await login('gast'), id = D.get("SELECT id FROM users WHERE name='gast'").id;
  const s = await openStream({ tok: g }), s2 = await openStream({ t: await mediaTok(g, S.stor) });
  const keep = await openStream({ t: await mediaTok(await login('bo'), S.stor) });
  try {
    assert.equal((await req(`/api/users/${id}`, { method: 'DELETE' })).status, 200);
    assert.ok(await within(s.done, 3000), 'strömmen med kontots inloggning stängdes');
    assert.ok(await within(s2.done, 3000), 'strömmen med kontots mediatoken stängdes');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(keep.closed(), false, 'ett annat kontos ström är öppen');
  } finally { s.stop(); s2.stop(); keep.stop(); }
});

// ---------- 4. ändrad behörighet utan utloggning ----------
test('fjärråtkomst av: pågående strömmar utifrån stoppas, strömmar hemma fortsätter', { timeout: 20000 }, async () => {
  const a = await login('bo');
  const ute = await openStream({ tok: a, headers: OUT }), ute2 = await openStream({ t: await mediaTok(a, S.stor), headers: OUT });
  const hemma = await openStream({ tok: a });
  try {
    assert.equal((await req(`/api/users/${S.bo}`, { method: 'PUT', body: { remoteAllowed: false } })).status, 200);
    assert.ok(await within(ute.done, 3000), 'strömmen utifrån stängdes');
    assert.ok(await within(ute2.done, 3000), 'strömmen utifrån (mediatoken) stängdes');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(hemma.closed(), false, 'strömmen hemma är öppen');
  } finally {
    for (const s of [ute, ute2, hemma]) s.stop();
    assert.equal((await req(`/api/users/${S.bo}`, { method: 'PUT', body: { remoteAllowed: true } })).status, 200);
  }
});

test('åldersgränsen sänks för en barnprofil: pågående ström av en titel över gränsen stoppas, tillåtna fortsätter', { timeout: 20000 }, async () => {
  const a = await login('bo');
  assert.equal((await req('/api/profiles', { method: 'POST', tok: a, body: { name: 'Stor', maxAge: 18 } })).status, 200);
  const pid = D.get("SELECT id FROM users WHERE name='Stor'").id;
  const k = (await req('/api/profiles/switch', { method: 'POST', tok: a, body: { id: pid } })).data.token;
  const a2 = await login('bo');
  const over = await openStream({ tok: k, id: S.stor }), ok = await openStream({ tok: k, id: S.small });
  try {
    assert.equal((await req(`/api/profiles/${pid}`, { method: 'PUT', tok: a2, body: { maxAge: 7 } })).status, 200);
    assert.ok(await within(over.done, 3000), 'strömmen av filmen från 15 år stängdes');
    await new Promise(r => setTimeout(r, 300));
    assert.equal(ok.closed(), false, 'strömmen av barnfilmen är öppen');
    assert.equal((await req(`/api/stream/${S.stor}/direct`, { tok: k, headers: { range: 'bytes=0-15' } })).status, 403, 'och nya förfrågningar nekas (som förut)');
  } finally { over.stop(); ok.stop(); }
});

// ---------- 5. omkodningar ----------
test('omkodning (ffmpeg) stoppas när alla inloggningar som hämtar från den återkallats, annars inte', async () => {
  const st = await import('../server/stream.js');
  const a = await login('bo'), b = await login('bo');
  const ra = sidOf(a), rb = sidOf(b);
  const fake = (key, roots) => { const s = { key, d: { mode: 'transcode', fmt: 'fmp4' }, roots: new Set(roots), killed: 0 }; s.proc = { kill: () => { s.killed++; } }; st._slots.sessions.set(key, s); return s; };
  const bara = fake('t-bara-a', [ra]), delad = fake('t-delad', [ra, rb]), annan = fake('t-bara-b', [rb]);
  try {
    assert.equal((await req(`/api/me/sessions/${ra}`, { method: 'DELETE', tok: b })).status, 200);
    assert.equal(bara.killed, 1, 'omkodningen som bara den borttagna enheten hämtade från stoppades');
    assert.ok(bara.stoppedAt);
    assert.equal(delad.killed, 0, 'en omkodning som även en annan enhet hämtar från får gå vidare');
    assert.equal(annan.killed, 0);
  } finally { for (const k of ['t-bara-a', 't-delad', 't-bara-b']) st._slots.sessions.delete(k); }
});
