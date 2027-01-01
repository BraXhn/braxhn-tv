// Nionde granskningen (hela projektet, januari 2027): ett test för varje rättat fynd.
// Konton: fel lösenord räknas överallt där lösenordet frågas efter, e-postbyte kräver lösenordet, reservkoder kräver koden,
// strömmar stoppas när kontot tas bort. Poddar: poddserverns innehållstyp blir aldrig en sida. Barnprofiler: inspelningsregler
// följer barnets kanaler. Hemlänken: byter inte konto tyst. Körs i samma process; kräver inte ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-sec9-'));
Object.assign(process.env, { CONFIG_DIR: path.join(ROOT, 'config'), TRANSCODE_DIR: path.join(ROOT, 'tc'), MEDIA_ROOT: path.join(ROOT, 'media'),
  WATCH_FILES: '0', DLNA: '0', LOCAL_DETECT: '0', LOCAL_URL: 'http://192.168.1.10:8420', TRUSTED_PROXIES: '127.0.0.1/32', PODCAST_ALLOW_PRIVATE: '1', TMDB_API_KEY: '' });
fs.mkdirSync(process.env.MEDIA_ROOT, { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const sso = await import('../server/sso.js');
const app = await import('../server/app.js');
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.closeAllConnections(); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const PW = 'Testlösen-2026!', now = Math.floor(Date.now() / 1000);
const mk = async (n, o = {}) => Number(D.run('INSERT INTO users(name,pass,is_admin,created,parent_id,max_age,remote_allowed,pw_changed) VALUES(?,?,?,0,?,?,1,?)',
  n, await auth.hashPw(PW), o.admin ? 1 : 0, o.parent ?? null, o.age ?? null, now).lastInsertRowid);
let n = 0;
const ext = () => `198.51.100.${++n % 250 + 1}`; // ny adress varje gång: kontots spärr prövas, inte adressens
async function req(p, { method = 'GET', body, tok, ip = ext(), cookie } = {}) {
  const h = { 'x-forwarded-for': ip };
  if (tok) h.authorization = `Bearer ${tok}`;
  if (cookie) h.cookie = cookie;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data = t; try { data = JSON.parse(t); } catch {}
  return { status: r.status, data, headers: r.headers };
}
D.setSetting('remote_require_2fa', '0');
await mk('chef', { admin: true });
const pid = Number(D.run("INSERT INTO sso_providers(kind,name,created,config) VALUES('oidc','Idp',0,'{}')").lastInsertRowid);

test('kontots spärr gäller överallt där lösenordet frågas efter', async () => {
  for (const [p, method] of [['/api/me', 'DELETE'], ['/api/me/opds', 'POST'], ['/api/me/subsonic', 'POST'], ['/api/me/password', 'POST']]) {
    const name = 'sp' + crypto.randomBytes(3).toString('hex'), t = auth.createSession(await mk(name), 'app');
    for (let i = 0; i < 8; i++) await req(p, { method, tok: t, body: { password: 'fel' + i, current: 'fel' + i, next: 'Nytt-lösen-99!' } });
    assert.equal(auth.userLocked(name), true, p);
    assert.equal((await req(p, { method, tok: t, body: { password: PW, current: PW, next: 'Nytt-lösen-99!' } })).status, 429, p);
  }
});

test('koppling till enkel inloggning går inte förbi kontots spärr', async () => {
  const v = await mk('Dora'), bc = sso.bindCookie();
  const ticket = async () => (await sso.resolve(sso.provider(pid), { subject: 'annan', username: 'Dora', groups: [] }, { hashPw: async () => 'x', bind: bc.bind })).ticket;
  let tk;
  for (let i = 0; i < 8; i++) { if (i % 4 === 0) tk = await ticket(); await req('/api/sso/link/' + tk, { method: 'POST', cookie: 'bxsso=' + bc.value, body: { password: 'fel' + i } }); }
  const r = await req('/api/sso/link/' + await ticket(), { method: 'POST', cookie: 'bxsso=' + bc.value, body: { password: PW } });
  assert.equal(r.status, 429);
  assert.equal(D.get('SELECT 1 FROM sso_links WHERE user_id=?', v), undefined);
});

test('e-postadressen byts bara med lösenordet, även för ett konto kopplat till enkel inloggning', async () => {
  const v = await mk('offer'), t = auth.createSession(v, 'app');
  D.run('INSERT INTO sso_links(provider_id,subject,user_id,managed,created) VALUES(?,?,?,0,0)', pid, 'sub-offer', v);
  const r = await req('/api/me/email', { method: 'PUT', tok: t, body: { email: 'angripare@example.org' } });
  assert.equal(r.status, 400);
  assert.equal(sso.ownPassword(D.get('SELECT * FROM users WHERE id=?', v)), true);
});

test('nya reservkoder kräver koden, inte bara lösenordet', async () => {
  const v = await mk('Erik'), t = auth.createSession(v, 'app');
  D.run("UPDATE users SET totp_enabled=1, totp_secret='JBSWY3DPEHPK3PXP', totp_last=0 WHERE id=?", v);
  const r = await req('/api/me/2fa/recovery', { method: 'POST', tok: t, body: { password: PW } });
  assert.equal(r.status, 400);
  assert.equal(r.data.recoveryCodes, undefined);
});

test('pågående ström stängs när användaren tar bort sitt konto', async () => {
  const f = path.join(process.env.MEDIA_ROOT, 'Film (2020).mp4');
  fs.writeFileSync(f, 'x'); fs.truncateSync(f, 400 << 20);
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('F','movie',?)", process.env.MEDIA_ROOT).lastInsertRowid);
  const st = JSON.stringify([{ index: 0, type: 'video', codec: 'h264', width: 1280, height: 720, pix: 'yuv420p' }, { index: 1, type: 'audio', codec: 'aac', channels: 2, default: true }]);
  const it = Number(D.run("INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,width,height,streams,age,added) VALUES(?,'movie','Film','film',2020,?,?,600,'mp4','h264','aac',1280,720,?,0,?)", lib, f, 400 << 20, st, now).lastInsertRowid);
  const t = auth.createSession(await mk('bort'), 'app');
  let closed = false;
  const r = http.get(`${B}/api/stream/${it}/direct`, { headers: { authorization: 'Bearer ' + t, 'x-forwarded-for': '198.51.100.77' }, agent: false }, (res) => {
    res.on('data', () => { res.pause(); setTimeout(() => res.resume(), 10); });
    for (const e of ['close', 'end', 'error']) res.on(e, () => { closed = true; });
  });
  r.on('error', () => { closed = true; });
  await new Promise(x => setTimeout(x, 500));
  assert.equal(closed, false);
  assert.equal((await req('/api/me', { method: 'DELETE', tok: t, body: { password: PW } })).status, 200);
  for (let i = 0; i < 80 && !closed; i++) await new Promise(x => setTimeout(x, 100));
  r.destroy();
  assert.equal(closed, true);
});

test('poddserverns innehållstyp blir aldrig en sida, och avbrott stänger svaret', async () => {
  const pod = http.createServer((q, s) => {
    if (q.url === '/cut') { s.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': '100000' }); s.write('x'.repeat(100)); return setTimeout(() => s.destroy(), 30); }
    s.writeHead(200, { 'content-type': q.url === '/html2' ? 'text/html' : 'application/octet-stream' }); s.end('<script>1</script>');
  });
  await new Promise(r => pod.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${pod.address().port}`, t = auth.createSession(await mk('poddare'), 'app');
    const p = Number(D.run("INSERT INTO podcasts(title,url,added) VALUES('P',?,0)", base + '/feed').lastInsertRowid);
    const ep = (u, mime) => Number(D.run("INSERT INTO podcast_episodes(podcast_id,guid,title,url,mime,published,added) VALUES(?,?,'a',?,?,0,0)", p, u + mime, base + u, mime).lastInsertRowid);
    for (const [u, mime, want] of [['/html', 'text/html', 'audio/mpeg'], ['/html2', 'image/svg+xml', 'audio/mpeg'], ['/html', 'audio/mp4', 'audio/mp4'], ['/html', 'audio/x\r\nX-A: b', 'audio/mpeg']]) {
      const r = await req(`/api/podcasts/episodes/${ep(u, mime)}/stream`, { tok: t });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), want);
      assert.match(r.headers.get('content-security-policy'), /sandbox/);
    }
    const done = await Promise.race([req(`/api/podcasts/episodes/${ep('/cut', 'audio/mpeg')}/stream`, { tok: t }).then(() => 'klart', () => 'brutet'), new Promise(r => setTimeout(r, 5000, 'hänger'))]);
    assert.notEqual(done, 'hänger');
  } finally { pod.closeAllConnections(); pod.close(); }
});

test('svar från API:et får aldrig köra skript', async () => {
  assert.match((await req('/api/status')).headers.get('content-security-policy'), /script-src 'none'/);
});

test('barnprofil: inspelningsregler bara för barnets kanaler', async () => {
  D.setSetting('allow_unrated', '1');
  D.run("INSERT INTO tuners(id,kind,name,url,enabled) VALUES(1,'m3u','L','http://example.invalid/l.m3u',1)");
  for (const [id, name] of [[1, 'Barnkanal'], [2, 'Vuxenkanal']]) D.run("INSERT INTO channels(id,tuner_id,number,name,stream_url,group_name) VALUES(?,1,?,?,?,'G')", id, String(id), name, `http://example.invalid/${id}.ts`);
  D.run('INSERT INTO channel_ext(channel_id,adult) VALUES(2,1)');
  D.run("INSERT INTO programs(id,channel_id,start,stop,title) VALUES(3,2,?,?,'Vuxenprogram')", now + 7200, now + 9000);
  const par = await mk('Janne'), t = auth.createSession(await mk('Lill', { parent: par, age: 7 }), 'app'), ip = '192.168.1.50';
  const post = (p, body) => req(p, { method: 'POST', tok: t, ip, body });
  assert.deepEqual((await post('/api/dvr/rules/preview', { title: 'Vuxenprogram' })).data.airings || [], []);
  assert.ok((await post('/api/dvr/rules', { title: 'Vuxenprogram', channelId: 2 })).status >= 400);
  assert.ok((await post('/api/dvr/rules', { title: 'Vuxenprogram', anyChannel: true })).status >= 400);
  assert.equal(D.get('SELECT COUNT(*) AS n FROM recordings').n, 0);
});

test('hemlänken: en annans kod byter inte konto utan bekräftelse, och koden finns kvar', async () => {
  const a = auth.createSession(await mk('avsändare'), 'web'), o = auth.createSession(await mk('mottagare'), 'web');
  const h = await req('/api/local/handoff', { method: 'POST', body: {}, cookie: 'kt=' + a });
  assert.equal(h.status, 200, JSON.stringify(h.data));
  const redeem = (body) => req('/api/local/redeem', { method: 'POST', body, cookie: 'kt=' + o, ip: '192.168.1.20' });
  const r = await redeem({ code: h.data.code });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'other_account');
  assert.equal(r.data.name, 'avsändare');
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal((await redeem({ code: h.data.code, confirm: true })).status, 200);
});
