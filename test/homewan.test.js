// Hemmets publika adress – bara för uppspelningens kvalitet (server/homewan.js). Hemma men via domänen, tunneln eller
// reläet kodades filmer om eftersom förfrågan kom från en publik adress. Servern lär sig nu hemmets publika adress när
// ett prov hämtat via den publika adressen (GET /api/local) besvaras på hemnätet (/api/local/ping), eller när webbens
// engångskod löses in hemma. Adressen ger hemmets kvalitet (/playback remote=false, status.remote=false), men ALDRIG
// behörigheter: administration, /api/local here, pingen och inloggningsspärrar är som förut. Betrott VPN-nät och egna
// betrodda nät (isTrusted) räknas också som hemma för kvaliteten (bot-fel 10).
// Mot servern i testprocessen, utan ffmpeg (info=1 startar ingen omkodning).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { freePort } from './helpers/port.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-homewan-'));
const MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = MEDIA;
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
process.env.LOCAL_DETECT = '0';
process.env.TMDB_API_KEY = '';
delete process.env.LOCAL_URL;
delete process.env.TRUST_VPN_RANGE;
delete process.env.TRUSTED_NETWORKS;
delete process.env.TRUSTED_PROXIES;
delete process.env.REMOTE_QUALITY;
fs.mkdirSync(path.join(MEDIA, 'filer'), { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const homewan = await import('../server/homewan.js');
const { RELAY } = await import('../server/util.js');

const [P1, P2] = [await freePort(1), await freePort(1)];
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(P1, '127.0.0.1', r));
const B = `http://127.0.0.1:${P1}`;
// "Reläet": samma handle(), men varje anslutning märks som tunnel från en publik adress
let relayIp = '81.230.10.20';
const relaySrv = http.createServer(app.handle);
relaySrv.on('connection', (s) => { s[RELAY] = { ip: relayIp, https: true }; });
await new Promise(r => relaySrv.listen(P2, '127.0.0.1', r));
const R = `http://127.0.0.1:${P2}`;
after(() => { for (const s of [srv, relaySrv]) { s.closeAllConnections?.(); s.close(); } fs.rmSync(ROOT, { recursive: true, force: true }); });

const PW = 'Testlösen-2026!';
let admin = '', barn = '', film = 0;
// 1080p H.264/AAC i MP4 med hög bithastighet (160 Mbit/s): hemma direkt, utanför hemmet (tak 1080p) omkodning
const STREAMS = JSON.stringify([{ type: 'video', index: 0, codec: 'h264', pix: 'yuv420p', width: 1920, height: 1080 }, { type: 'audio', index: 1, codec: 'aac', channels: 2, default: true }]);
const WAN = '203.0.113.9', OUT = { 'X-Forwarded-For': WAN };

function req(base, p, { method = 'GET', tok = barn, body, headers = {} } = {}) {
  return new Promise((ok, no) => {
    const h = { ...headers };
    if (tok) h.Authorization = 'Bearer ' + tok;
    const b = body ? Buffer.from(JSON.stringify(body)) : null;
    if (b) { h['Content-Type'] = 'application/json'; h['Content-Length'] = b.length; }
    const r = http.request(base + p, { method, headers: h }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data = text; try { data = JSON.parse(text); } catch {}
        ok({ status: res.statusCode, data, headers: res.headers });
      });
    });
    r.on('error', no); r.end(b);
  });
}
const pb = (base, headers = {}) => req(base, `/api/items/${film}/playback?info=1`, { headers }).then(r => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; });
const status = (base, headers = {}) => req(base, '/api/status', { headers }).then(r => r.data);
/** Provet: hämtas via base/headers, pingen besvaras från hemnätet (127.0.0.1 utan proxyrubriker) med appens rubrik */
const APP = { 'X-BraXhn-Home': '1' };
async function proveFrom(base, headers) {
  const a = (await req(base, '/api/local', { headers })).data;
  const p = await req(B, '/api/local/ping?n=' + a.n, { tok: '', headers: APP });
  assert.equal(p.status, 200);
  return a;
}

before(async () => {
  assert.equal((await req(B, '/api/setup', { method: 'POST', tok: '', body: { name: 'admin', password: PW } })).status, 200);
  admin = (await req(B, '/api/login', { method: 'POST', tok: '', body: { name: 'admin', password: PW, app: true } })).data.token;
  const kid = Number(D.run("INSERT INTO users(name,pass,is_admin,created,remote_allowed) VALUES('lisa','x',0,0,1)").lastInsertRowid);
  barn = auth.createSession(kid, 'app');
  const file = path.join(MEDIA, 'filer', 'Film (2020).mp4');
  fs.writeFileSync(file, crypto.randomBytes(50000));
  const lib = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(MEDIA, 'filer')).lastInsertRowid);
  film = Number(D.run(`INSERT INTO items(library_id,kind,title,sort_title,year,path,size,duration,container,vcodec,acodec,streams,age,added) VALUES(?,'movie','Film','film',2020,?,?,600,'mp4','h264','aac',?,0,?)`,
    lib, file, 12e9, STREAMS, Math.floor(Date.now() / 1000)).lastInsertRowid);
});

test('wanKey: bara publika adresser, IPv6 som /64-nät', () => {
  assert.equal(homewan.wanKey('203.0.113.9'), '203.0.113.9');
  assert.equal(homewan.wanKey('::ffff:81.2.3.4'), '81.2.3.4');
  assert.equal(homewan.wanKey('2001:db8:1:2:aaaa::5'), '2001:db8:1:2::/64');
  assert.equal(homewan.wanKey('2001:db8:1:2:bbbb:1:2:3'), '2001:db8:1:2::/64', 'en annan enhet i samma hem');
  for (const ip of ['192.168.1.5', '10.0.0.1', '127.0.0.1', '100.70.1.2', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '224.0.0.1', '', 'unknown', null])
    assert.equal(homewan.wanKey(ip), null, String(ip));
});

test('utan bevis: den publika adressen är utanför hemmet (omkodning), hemnätet får originalet', async () => {
  homewan._reset();
  const home = await pb(B);
  assert.equal(home.remote, false); assert.equal(home.mode, 'direct');
  const out = await pb(B, OUT);
  assert.equal(out.remote, true); assert.equal(out.mode, 'transcode');
  assert.equal((await status(B, OUT)).remote, true);
  // /api/local säger samma sak som /api/status (apparna mäter uppkopplingen bara när remote är true)
  assert.equal((await req(B, '/api/local', { headers: OUT })).data.remote, true);
  assert.equal((await req(B, '/api/local')).data.remote, false);
  // Ett prov som hämtas utan att pingen besvaras sparar ingenting
  await req(B, '/api/local', { headers: OUT });
  assert.equal((await pb(B, OUT)).remote, true);
  // Pingen utan appens rubrik (t.ex. en webbsida utifrån som laddar den som bild i en webbläsare hemma) svarar men
  // bevisar ingenting
  const n = (await req(B, '/api/local', { headers: OUT })).data.n;
  assert.equal((await req(B, '/api/local/ping?n=' + n, { tok: '' })).status, 200);
  assert.deepEqual(homewan.homeAddrs(), []);
  assert.equal((await pb(B, OUT)).remote, true);
});

test('bevisat prov: hemmets publika adress får hemmets kvalitet – men inga behörigheter', async () => {
  homewan._reset();
  await proveFrom(B, OUT);
  assert.deepEqual(homewan.homeAddrs().map(a => a.ip), [WAN]);
  const out = await pb(B, OUT);
  assert.equal(out.remote, false, 'hemma för kvaliteten');
  assert.equal(out.mode, 'direct', 'originalfilen, ingen omkodning');
  assert.equal((await status(B, OUT)).remote, false);
  // En annan publik adress är fortfarande utanför hemmet
  assert.equal((await pb(B, { 'X-Forwarded-For': '198.51.100.7' })).remote, true);
  // Behörigheter som förut: administration, pingen och /api/local here räknar inte adressen som hemma
  const a = await req(B, '/api/settings', { tok: admin, headers: OUT });
  assert.equal(a.status, 403, 'administration kräver fortfarande hemnätet');
  const li = (await req(B, '/api/local', { headers: OUT })).data;
  assert.equal(li.here, false);
  assert.equal(li.remote, false, 'apparna räknar sig som hemma (samma som /api/status)');
  const n = (await req(B, '/api/local', { headers: OUT })).data.n;
  assert.equal((await req(B, '/api/local/ping?n=' + n, { tok: '', headers: OUT })).status, 404, 'pingen svarar fortfarande bara på hemnätet');
  // Konto utan fjärråtkomst släpps inte in från hemmets publika adress
  D.run("UPDATE users SET remote_allowed=0 WHERE name='lisa'");
  try { assert.equal((await req(B, '/api/items/' + film, { headers: OUT })).status, 403); }
  finally { D.run("UPDATE users SET remote_allowed=1 WHERE name='lisa'"); }
});

test('kontots kvalitetstak utanför hemmet gäller inte från hemmets bevisade adress (samma regel som /playback)', async () => {
  homewan._reset();
  D.run("UPDATE users SET remote_quality='720' WHERE name='lisa'");
  try {
    const out = await pb(B, OUT);
    assert.equal(out.remote, true);
    await proveFrom(B, OUT);
    const home = await req(B, `/api/items/${film}/playback`, { headers: OUT });
    assert.equal(home.data.remote, false);
    assert.equal(home.data.mode, 'direct');
    const s = await req(B, new URL(home.data.url, B).pathname + new URL(home.data.url, B).search, { headers: { ...OUT, range: 'bytes=0-9' } });
    assert.equal(s.status, 206, 'strömmen nekas inte av kontots tak');
  } finally { D.run("UPDATE users SET remote_quality=NULL WHERE name='lisa'"); }
});

test('via reläet: klientens adress (reläets uppgift) lärs och ger hemmets kvalitet', async () => {
  homewan._reset();
  relayIp = '81.230.10.20';
  assert.equal((await pb(R)).remote, true);
  await proveFrom(R, {});
  assert.deepEqual(homewan.homeAddrs().map(a => a.ip), ['81.230.10.20']);
  assert.equal((await pb(R)).remote, false);
  assert.equal((await status(R)).remote, false);
  // Administration via reläet nekas fortfarande
  assert.equal((await req(R, '/api/settings', { tok: admin })).status, 403);
});

test('sparas inte: privat adress, okänt prov, fel prov, gammalt prov', async () => {
  homewan._reset();
  // Från hemnätet: inget att lära (redan hemma)
  await proveFrom(B, {});
  // Ett prov hämtat utifrån men pingen frågar om ett annat n
  await req(B, '/api/local', { headers: OUT });
  const other = (await req(B, '/api/local')).data.n;
  await req(B, '/api/local/ping?n=' + other, { tok: '', headers: APP });
  // VPN-adress utan betrott VPN-nät och en okänd proxyadress
  await proveFrom(B, { 'X-Forwarded-For': '100.70.1.2' });
  await proveFrom(B, { 'X-Forwarded-For': 'unknown' });
  assert.deepEqual(homewan.homeAddrs(), []);
  // Prov vars tid har gått ut
  homewan.notePending('1000000000.' + 'a'.repeat(32), WAN, 1000000000);
  assert.equal(homewan.confirm('1000000000.' + 'a'.repeat(32)), null);
  assert.deepEqual(homewan.homeAddrs(), []);
});

test('högst fyra adresser, nyast först, och de gäller 14 dagar sedan senaste bevis', async () => {
  homewan._reset();
  for (const ip of ['198.51.100.1', '198.51.100.2', '198.51.100.3', '198.51.100.4', '198.51.100.5']) homewan.prove(ip);
  assert.deepEqual(homewan.homeAddrs().map(a => a.ip), ['198.51.100.5', '198.51.100.4', '198.51.100.3', '198.51.100.2'], 'den äldsta faller bort');
  // Gamla bevis: utgångna räknas inte, ett nytt bevis förnyar
  const t = Math.floor(Date.now() / 1000);
  D.setSetting('home_wan', JSON.stringify([{ ip: WAN, at: t - 15 * 86400 }, { ip: '198.51.100.9', at: t - 13 * 86400 }, { ip: '<script>', at: t }]));
  homewan._reset({ keep: true }); // läses om från inställningen (som efter en omstart)
  assert.deepEqual(homewan.homeAddrs().map(a => a.ip), ['198.51.100.9'], 'utgången och trasig post räknas inte');
  assert.equal((await pb(B, OUT)).remote, true);
  await proveFrom(B, OUT);
  assert.equal((await pb(B, OUT)).remote, false, 'förnyad');
  // IPv6: en annan adress i samma /64-nät räknas som hemma
  homewan.prove('2001:db8:5:6::10');
  assert.ok(homewan.isHomeWan('2001:db8:5:6:abcd:1:2:3'));
  assert.ok(!homewan.isHomeWan('2001:db8:5:7::10'));
});

test('administration: adresserna visas med tid och kan glömmas (bara hemifrån)', async () => {
  homewan._reset();
  await proveFrom(B, OUT);
  const s = (await req(B, '/api/settings', { tok: admin })).data;
  assert.equal(s.homeWan[0].ip, WAN);
  assert.ok(Math.abs(s.homeWan[0].at - Date.now() / 1000) < 60);
  assert.equal(s.homeWanDays, 14);
  assert.equal((await req(B, '/api/settings', { method: 'PUT', tok: admin, headers: OUT, body: { forgetHomeWan: true } })).status, 403);
  assert.equal((await req(B, '/api/settings', { method: 'PUT', tok: admin, body: { forgetHomeWan: true } })).status, 200);
  assert.deepEqual((await req(B, '/api/settings', { tok: admin })).data.homeWan, []);
  assert.equal((await pb(B, OUT)).remote, true);
});

test('webbens engångskod: begärd via den publika adressen och inlöst hemma bevisar adressen', async () => {
  homewan._reset();
  D.setSetting('local_url', 'http://192.168.1.10:8420');
  try {
    const kid = D.get("SELECT id FROM users WHERE name='lisa'").id;
    const web = auth.createSession(kid, 'web', { remember: false });
    const h = await new Promise((ok, no) => {
      const r = http.request(B + '/api/local/handoff', { method: 'POST', headers: { ...OUT, Cookie: 'kt=' + web, Origin: B, 'Content-Length': 0 } }, (res) => {
        let t = ''; res.on('data', c => { t += c; }); res.on('end', () => ok({ status: res.statusCode, data: JSON.parse(t) }));
      });
      r.on('error', no); r.end();
    });
    assert.equal(h.status, 200, JSON.stringify(h.data));
    assert.deepEqual(homewan.homeAddrs(), [], 'inte förrän koden lösts in hemma');
    const red = await req(B, '/api/local/redeem', { method: 'POST', tok: '', headers: { Origin: B }, body: { code: h.data.code } });
    assert.equal(red.status, 200, JSON.stringify(red.data));
    assert.deepEqual(homewan.homeAddrs().map(a => a.ip), [WAN]);
  } finally { D.setSetting('local_url', ''); }
});

test('betrott VPN-nät och egna betrodda nät räknas som hemma för kvaliteten (som för administration)', async () => {
  homewan._reset();
  const VPN = { 'X-Forwarded-For': '100.70.1.2' }, NET = { 'X-Forwarded-For': '198.18.0.9' };
  assert.equal((await pb(B, VPN)).remote, true);
  assert.equal((await pb(B, NET)).remote, true);
  D.setSetting('trust_vpn_range', '1');
  D.setSetting('trusted_networks', '198.18.0.0/24');
  try {
    for (const h of [VPN, NET]) {
      const r = await pb(B, h);
      assert.equal(r.remote, false, JSON.stringify(h));
      assert.equal(r.mode, 'direct');
      assert.equal((await status(B, h)).remote, false);
      assert.equal((await req(B, '/api/settings', { tok: admin, headers: h })).status, 200, 'administration släpps in som förut');
    }
    // Ingenting av det sparas som hemmets publika adress
    assert.deepEqual(homewan.homeAddrs(), []);
  } finally { D.setSetting('trust_vpn_range', '0'); D.setSetting('trusted_networks', ''); }
});
