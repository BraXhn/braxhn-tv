// Sjunde granskningen: behörighet som ändras ska slå igenom precis där den ska – inte mer och inte mindre.
// 1. Fjärråtkomst av: media- och bildtoken fortsätter fungera hemma (Chromecast, apparna, omslag) men nekas utifrån.
// 2. Lösenordet för läsappar (OPDS) återkallas för hushållet vid nytt lösenord, tvåstegsverifiering på,
//    "Logga ut alla andra enheter" och administratörens nya lösenord / "logga ut överallt" – som musikappernas.
// 3. Live-TV: programmets andra sändningar visar bara kanaler som profilen får se.
// Behöver inte ffmpeg (inget skannas; /direct skickar filen som den är).
process.env.TZ = 'Europe/Stockholm';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-sec7-'));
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
const PW = 'Testlösen-2026!', PW2 = 'Annat-lösen-2027?';
const OUT = { 'x-forwarded-for': '203.0.113.9' }; // utifrån genom en proxy i hemnätet
let admin = '';
const S = {};

async function req(p, { method = 'GET', body, tok = admin, headers = {} } = {}) {
  const h = { ...headers };
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, data, headers: r.headers };
}
const login = async (name, password = PW, extra = {}) => {
  const r = await req('/api/login', { method: 'POST', body: { name, password, app: true, remember: true, ...extra }, tok: '' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
};
async function mediaTok(tok, id = S.film) {
  const r = await req(`/api/items/${id}/playback?a=h264,aac&c=mp4`, { tok });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const t = /[?&]t=([a-f0-9]{64})/.exec(JSON.stringify(r.data))?.[1];
  assert.ok(t, 'strömlänken har en mediatoken');
  return t;
}
const imgTok = async (tok) => (await req('/api/media-token', { method: 'POST', tok })).data.token;
const direct = (t, headers = {}) => req(`/api/stream/${S.film}/direct?t=${t}`, { tok: '', headers: { range: 'bytes=0-15', ...headers } });
const image = (t, headers = {}) => req(`/api/image/${S.film}/poster?t=${t}`, { tok: '', headers });

before(async () => {
  const film = path.join(MEDIA, 'filer', 'Film (2020).mp4');
  fs.writeFileSync(film, crypto.randomBytes(200000));
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  admin = await login('admin');
  const T = Math.floor(Date.now() / 1000);
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'filer')).lastInsertRowid);
  const streams = JSON.stringify([{ index: 0, type: 'video', codec: 'h264', width: 1280, height: 720, pix: 'yuv420p' }, { index: 1, type: 'audio', codec: 'aac', channels: 2, default: true }]);
  S.film = Number(D.run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,width,height,streams,age,added)
    VALUES(?,'movie','Film','film',2020,?,?,600,'mp4','h264','aac',1280,720,?,0,?)`, lib, film, fs.statSync(film).size, streams, T).lastInsertRowid);
  for (const name of ['bo', 'eva', 'kim']) assert.equal((await req('/api/users', { method: 'POST', body: { name, password: PW } })).status, 200);
  for (const name of ['bo', 'eva', 'kim']) S[name] = D.get('SELECT id FROM users WHERE name=?', name).id;
});
after(async () => {
  home.closeAllConnections?.(); home.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});

// ---------- 1. fjärråtkomst av ----------
test('fjärråtkomst av: media- och bildtoken fortsätter hemma men nekas utifrån', async () => {
  const a = await login('bo');
  const mt = await mediaTok(a), it = await imgTok(a);
  assert.equal((await direct(mt)).status, 206);
  assert.notEqual((await image(it)).status, 401);
  try {
    assert.equal((await req(`/api/users/${S.bo}`, { method: 'PUT', body: { remoteAllowed: false } })).status, 200);
    assert.equal((await direct(mt)).status, 206, 'mediatoken hemma (Chromecast, appen) fungerar fortfarande');
    assert.notEqual((await image(it)).status, 401, 'bildtoken hemma (apparnas omslag) fungerar fortfarande');
    assert.equal((await req('/api/status', { tok: a })).data.user?.id, S.bo, 'appen hemma är inloggad');
    assert.equal((await direct(mt, OUT)).status, 403, 'samma mediatoken utifrån nekas');
    assert.equal((await image(it, OUT)).status, 403, 'samma bildtoken utifrån nekas');
    assert.equal((await req('/api/items/' + S.film, { tok: a, headers: OUT })).status, 403, 'appen utifrån nekas');
  } finally {
    assert.equal((await req(`/api/users/${S.bo}`, { method: 'PUT', body: { remoteAllowed: true } })).status, 200);
  }
  assert.equal((await direct(mt, OUT)).status, 206, 'påslagen igen gäller token utifrån som förut');
});

// ---------- 2. läsappars lösenord ----------
const basic = (name, pw) => ({ authorization: 'Basic ' + Buffer.from(`${name}:${pw}`).toString('base64') });
const opdsStatus = async (name, pw) => (await req('/api/opds', { tok: '', headers: basic(name, pw) })).status;
/** Skapar lösenordet för läsappar (hemifrån) och kontrollerar att det fungerar */
async function opdsPw(tok, accountPw = PW) {
  const r = await req('/api/me/opds', { method: 'POST', tok, body: { password: accountPw } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(await opdsStatus(r.data.user, r.data.secret), 200, 'lösenordet för läsappar fungerar');
  return r.data.secret;
}
async function assertRevoked(tok, name, secret, what) {
  assert.equal(await opdsStatus(name, secret), 401, `läsappens lösenord gäller inte efter ${what}`);
  assert.equal((await req('/api/me/opds', { tok })).data.password, null, `Mitt konto visar att lösenordet behöver skapas igen (${what})`);
}

test('läsappar: "Logga ut alla andra enheter" återkallar hushållets lösenord, även profilens', async () => {
  const a = await login('eva');
  assert.equal((await req('/api/profiles', { method: 'POST', tok: a, body: { name: 'Evas barn', maxAge: 11 } })).status, 200);
  const pid = D.get("SELECT id FROM users WHERE name='Evas barn'").id;
  const k = (await req('/api/profiles/switch', { method: 'POST', tok: await login('eva'), body: { id: pid } })).data.token;
  const s = await opdsPw(a), sk = await opdsPw(k);
  const kimTok = await login('kim'), sKim = await opdsPw(kimTok);
  assert.equal((await req('/api/me/sessions/revoke-others', { method: 'POST', tok: a })).status, 200);
  await assertRevoked(a, 'eva', s, 'Logga ut alla andra enheter');
  assert.equal(await opdsStatus('Evas barn', sk), 401, 'profilens lösenord för läsappar återkallas också');
  assert.equal(await opdsStatus('kim', sKim), 200, 'ett annat hushålls lösenord gäller fortfarande');
});

test('läsappar: nytt lösenord återkallar lösenordet för läsappar', async () => {
  const a = await login('eva'), s = await opdsPw(a);
  assert.equal((await req('/api/me/password', { method: 'POST', tok: a, body: { current: PW, password: PW2 } })).status, 200);
  await assertRevoked(a, 'eva', s, 'nytt lösenord');
  assert.equal((await req('/api/me/password', { method: 'POST', tok: a, body: { current: PW2, password: PW } })).status, 200);
});

test('läsappar: administratörens nytt lösenord och "logga ut överallt" återkallar dem', async () => {
  let a = await login('kim'), s = await opdsPw(a);
  assert.equal((await req(`/api/users/${S.kim}`, { method: 'PUT', body: { logoutAll: true } })).status, 200);
  a = await login('kim');
  await assertRevoked(a, 'kim', s, 'administratörens logga ut överallt');
  s = await opdsPw(a);
  assert.equal((await req(`/api/users/${S.kim}`, { method: 'PUT', body: { password: PW2 } })).status, 200);
  a = await login('kim', PW2);
  await assertRevoked(a, 'kim', s, 'administratörens nya lösenord');
});

test('läsappar: tvåstegsverifiering på återkallar lösenordet för läsappar', async () => {
  const a = await login('eva'), s = await opdsPw(a);
  const { secret } = (await req('/api/me/2fa/setup', { method: 'POST', tok: a })).data;
  const code = auth.hotp(secret, Math.floor(Date.now() / 30000));
  const r = await req('/api/me/2fa/enable', { method: 'POST', tok: a, body: { code, password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  await assertRevoked(a, 'eva', s, 'tvåstegsverifiering på');
});

// ---------- 3. live-TV: programmets andra sändningar ----------
test('live-TV: programmets andra sändningar visar bara kanaler som barnprofilen får se', async () => {
  const t = Math.floor(Date.now() / 1000) + 3600;
  const tid = Number(D.run("INSERT INTO tuners(kind,name,url,tuner_count) VALUES('m3u','Källa','http://x/list.m3u',1)").lastInsertRowid);
  const ch = (name, age) => {
    const id = Number(D.run('INSERT INTO channels(tuner_id,name,stream_url) VALUES(?,?,?)', tid, name, 'http://s/' + name).lastInsertRowid);
    D.run('INSERT INTO channel_ext(channel_id,age) VALUES(?,?)', id, age);
    return id;
  };
  const barn = ch('Barnkanalen', 0), vuxen = ch('Skräckkanalen', 18);
  const prog = (cid, start) => Number(D.run('INSERT INTO programs(channel_id,start,stop,title) VALUES(?,?,?,?)', cid, start, start + 1800, 'Mumintrollen').lastInsertRowid);
  const p1 = prog(barn, t); prog(barn, t + 7200); prog(vuxen, t + 3600);
  const a = await login('bo');
  assert.equal((await req('/api/profiles', { method: 'POST', tok: a, body: { name: 'Lilla', maxAge: 7 } })).status, 200);
  const pid = D.get("SELECT id FROM users WHERE name='Lilla'").id;
  const k = (await req('/api/profiles/switch', { method: 'POST', tok: a, body: { id: pid } })).data.token;
  const kid = await req(`/api/live/programs/${p1}`, { tok: k });
  assert.equal(kid.status, 200, JSON.stringify(kid.data));
  assert.deepEqual(kid.data.airings.map(x => x.channel), ['Barnkanalen'], 'barnprofilen ser bara sändningen på sin kanal');
  const vux = await req(`/api/live/programs/${p1}`);
  assert.deepEqual(vux.data.airings.map(x => x.channel), ['Skräckkanalen', 'Barnkanalen'], 'en vuxen ser båda');
  D.run('UPDATE channels SET hidden=1 WHERE id=?', vuxen);
  assert.deepEqual((await req(`/api/live/programs/${p1}`)).data.airings.map(x => x.channel), ['Barnkanalen'], 'dolda kanaler visas inte (som i guiden och sökningen)');
});
