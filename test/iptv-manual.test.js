// Mina kanaler (server/iptv/manual.js, /api/iptv/manual): enskilda kanaler med namn och strömadress i stället för en
// hel M3U-lista. Testar adressreglerna (bara http/https, inga lokala filer), kontrollen av strömmen vid tillägg (svenska
// fel, spara ändå med force), att bara administratören når routerna, att kanalen syns i kanallistan och att /api/status
// liveTv blir true, TV-guiden via EPG-id, live-uppspelning (och att en omdirigering till en annan loopback-adress
// spärras), att Uppdatera aldrig tar bort kanalerna, ändra/ta bort, favoriter/dölja/åldersgräns per grupp och att en
// befintlig databas utan tabellen iptv_manual får den vid start. Strömmarna kommer från en lokal attrapp (ffmpeg-genererad
// MPEG-TS) – testet går aldrig ut på internet. Kräver ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { tmpDir } from './helpers/tmp.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = tmpDir('bxtv-manual-');
process.env.CONFIG_DIR = path.join(ROOT, 'unit-config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'unit-tc');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const T0 = Math.floor(Date.now() / 1000);
const xt = (t) => { const d = new Date(t * 1000); const p = (n) => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`; };
let F = null, FB = '', srv = null, adminTok = '', userTok = '';
const seen = [];
const srvOpts = async () => ({ root: path.join(ROOT, 'srv'), media: path.join(ROOT, 'media'), port: await freePort(), env: { TMDB_API_KEY: '', WATCH_FILES: '0', DVR_DIR: path.join(ROOT, 'rec') } });

before(async () => {
  if (!hasFfmpeg) return;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=500', '-t', '12',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-f', 'mpegts', path.join(ROOT, 'ch.ts')]);
  const guide = `<tv><channel id="egen.se"><display-name>Något annat namn</display-name></channel>
    <programme start="${xt(T0 - 600)}" stop="${xt(T0 + 1800)}" channel="egen.se"><title>Eget program</title></programme></tv>`;
  F = http.createServer((q, r) => {
    seen.push(q.url);
    const u = new URL(q.url, 'http://x');
    if (/^\/ch\d?\.ts$/.test(u.pathname)) { const f = path.join(ROOT, 'ch.ts'); r.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': fs.statSync(f).size }); return fs.createReadStream(f).pipe(r); }
    if (u.pathname === '/sida.html') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<!doctype html><html><body><h1>Discgolf live</h1><p>Titta här!</p></body></html>'); }
    // Omdirigering till en annan loopback-adress än den administratören skrev in: ska spärras av strömvakten
    if (u.pathname === '/vidare.ts') { r.writeHead(302, { Location: `http://127.0.0.2:${F.address().port}/ch.ts` }); return r.end(); }
    if (u.pathname === '/guide.xml') { r.writeHead(200, { 'Content-Type': 'application/xml' }); return r.end(guide); }
    r.writeHead(404); r.end();
  });
  await new Promise(r => F.listen(0, '127.0.0.1', r));
  FB = `http://127.0.0.1:${F.address().port}`;
});
after(async () => { await srv?.stop(); F?.close(); });

// ---------- adressreglerna ----------
test('strömadressen: bara http/https med värd, inga lokala filer', async () => {
  const { streamUrl } = await import('../server/iptv/manual.js');
  for (const [bad, re] of [['', /Skriv in strömadressen/], ['   ', /Skriv in strömadressen/], ['file:///etc/passwd', /Lokala filer/], ['/config/kanal.ts', /Lokala filer/],
    ['C:\\video\\x.ts', /Lokala filer/], ['ftp://a.example/x.ts', /http:\/\/ eller https:\/\//], ['rtsp://a.example/x', /http:\/\/ eller https:\/\//],
    ['udp://@239.0.0.1:1234', /http:\/\/ eller https:\/\//], ['javascript:alert(1)', /http:\/\/ eller https:\/\//], ['data:video/mp2t;base64,AA', /http:\/\/ eller https:\/\//],
    ['https://', /inte giltig/], ['https://a b.example/x.m3u8', /inte giltig/], ['https://a.example/' + 'x'.repeat(2001), /inte giltig/]]) {
    assert.throws(() => streamUrl(bad), re, bad);
  }
  assert.equal(streamUrl(' https://a.example/live/index.m3u8 '), 'https://a.example/live/index.m3u8');
  // Hemnätet och localhost är tillåtna när administratören skrivit in adressen (som listans adress för en M3U-källa)
  assert.equal(streamUrl('http://192.168.1.5:8080/live.ts'), 'http://192.168.1.5:8080/live.ts');
  assert.equal(streamUrl('HTTP://localhost:5004/auto/v1'), 'HTTP://localhost:5004/auto/v1');
});

// ---------- mot en riktig server ----------
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas', timeout: 180000 }, fn);
const api = (p, o = {}) => srv.req(p, { ...o, headers: { ...(o.headers || {}), authorization: 'Bearer ' + (o.tok || adminTok) }, auth: false });
const S = {};
const chan = async (name, tok) => (await api('/api/iptv/channels', { tok })).data.channels.find(c => c.name === name);

t('befintlig databas utan tabellen iptv_manual får den vid start, inget annat ändras', async () => {
  for (const d of ['srv', 'media']) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
  srv = await startServer(await srvOpts());
  assert.equal((await srv.req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  await srv.stop();
  // Som en databas från en äldre version: tabellen finns inte, tuners har samma CHECK som förut
  const file = path.join(ROOT, 'srv', 'config', 'braxhn-tv.db');
  let db = new DatabaseSync(file);
  const tunersSql = db.prepare("SELECT sql FROM sqlite_master WHERE name='tuners'").get().sql;
  db.exec('DROP TABLE iptv_manual');
  db.close();
  srv = await startServer(await srvOpts());
  db = new DatabaseSync(file, { readOnly: true });
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='iptv_manual'").get(), 'tabellen skapades');
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='tuners'").get().sql, tunersSql, 'tuners ändras inte');
  assert.match(tunersSql, /CHECK\(kind IN\('hdhr','m3u'\)\)/);
  db.close();
  adminTok = await srv.appToken();
  assert.ok(adminTok);
});

t('bara administratören når Mina kanaler', async () => {
  assert.equal((await api('/api/users', { method: 'POST', body: { name: 'bo', password: PW + 'b' } })).status, 200);
  userTok = (await srv.req('/api/login', { method: 'POST', body: { name: 'bo', password: PW + 'b', app: true }, auth: false })).data.token;
  assert.ok(userTok);
  const body = { name: 'Smygkanal', url: FB + '/ch.ts', force: true };
  assert.equal((await api('/api/iptv/manual', { tok: userTok })).status, 403);
  assert.equal((await api('/api/iptv/manual', { method: 'POST', body, tok: userTok })).status, 403);
  assert.equal((await api('/api/iptv/manual/1', { method: 'PUT', body, tok: userTok })).status, 403);
  assert.equal((await api('/api/iptv/manual/1', { method: 'DELETE', tok: userTok })).status, 403);
  assert.equal((await srv.req('/api/iptv/manual', { method: 'POST', body, auth: false })).status, 401);
  assert.deepEqual((await api('/api/iptv/manual')).data, { sourceId: null, channels: [] });
  assert.equal((await api('/api/iptv/admin')).data.sources.length, 0, 'ingen källa skapades');
  assert.equal((await api('/api/status', { tok: userTok })).data.user.liveTv, false);
});

t('fel adress ger ett svenskt fel och inget sparas; strömmen som inte går att läsa kan sparas ändå', async () => {
  for (const [url, re] of [['file:///etc/passwd', /Lokala filer/], ['/config/braxhn-tv.db', /Lokala filer/], ['rtsp://127.0.0.1/x', /http:\/\/ eller https:\/\//], ['', /Skriv in strömadressen/]]) {
    const r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'X', url, force: true } });
    assert.equal(r.status, 400, url); assert.match(r.data.error, re, url);
  }
  assert.match((await api('/api/iptv/manual', { method: 'POST', body: { url: FB + '/ch.ts' } })).data.error, /namn/);
  assert.match((await api('/api/iptv/manual', { method: 'POST', body: { name: 'X', url: FB + '/ch.ts', logo: 'file:///x.png' } })).data.error, /Loggan/);
  // En webbsida är inte en videoström
  let r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Webbsida', url: FB + '/sida.html' } });
  assert.equal(r.status, 422, JSON.stringify(r.data)); assert.equal(r.data.code, 'stream_check'); assert.equal(r.data.check, 'notvideo');
  assert.match(r.data.error, /Det är inte en videoström/);
  // Ingen server på porten: adressen svarar inte
  const dead = `http://127.0.0.1:${await freePort()}/live.m3u8`;
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Tyst', url: dead } });
  assert.equal(r.status, 422); assert.equal(r.data.check, 'unreachable'); assert.match(r.data.error, /Adressen svarar inte/);
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Saknas', url: FB + '/finns-inte.ts' } });
  assert.equal(r.status, 422); assert.match(r.data.error, /Adressen svarar inte \(fel 404\)/);
  assert.equal((await api('/api/iptv/admin')).data.sources.length, 0, 'inget sparades');
  // Spara ändå (administratören vet att strömmen bara sänds ibland)
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Tyst', url: dead, force: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  S.dead = r.data.id; S.src = r.data.sourceId;
});

t('en kanal läggs till: källan Mina kanaler, kanallistan, liveTv och dubbletter', async () => {
  const r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Discgolf', url: FB + '/ch.ts', group: 'Sport', number: '7', epgId: 'egen.se', logo: FB + '/logo.png' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sourceId, S.src, 'samma källa för alla egna kanaler');
  S.disc = r.data.id; S.cid = r.data.channelId;
  assert.ok(S.cid);
  const A = (await api('/api/iptv/admin')).data;
  const s = A.sources.find(x => x.id === S.src);
  assert.equal(s.type, 'manual'); assert.equal(s.name, 'Mina kanaler'); assert.equal(s.connections, 4); assert.equal(s.channels, 2);
  assert.deepEqual(A.manual.channels.map(c => [c.name, c.number, c.group, c.epgId]), [['Discgolf', '7', 'Sport', 'egen.se'], ['Tyst', '', '', '']]);
  assert.equal(A.manual.channels[0].channelId, S.cid);
  assert.equal((await api('/api/live/tuners')).data.tuners.find(x => x.id === S.src).iptv_type, 'manual');
  const c = await chan('Discgolf', userTok);
  assert.equal(c.id, S.cid); assert.equal(c.group, 'Sport'); assert.equal(c.number, '7'); assert.equal(c.logo, true); assert.equal(c.tuner, 'Mina kanaler');
  assert.ok((await api('/api/live/channels', { tok: userTok })).data.channels.some(x => x.id === S.cid), 'den äldre kanallistan (appar)');
  assert.equal((await api('/api/status', { tok: userTok })).data.user.liveTv, true);
  const dup = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Igen', url: FB + '/ch.ts', force: true } });
  assert.equal(dup.status, 409); assert.match(dup.data.error, /finns redan/);
});

t('TV-guiden via EPG-id och live-uppspelning; en omdirigering till en annan intern adress spärras', async () => {
  assert.equal((await api('/api/iptv/guides', { method: 'POST', body: { url: FB + '/guide.xml', name: 'Guide' } })).status, 200);
  assert.equal((await api('/api/live/guide/refresh', { method: 'POST' })).status, 200);
  assert.equal((await chan('Discgolf')).now?.title, 'Eget program', 'kopplad på tvg-id trots annat namn i guiden');
  let r = await api(`/api/live/${S.cid}/live.m3u8`);
  assert.equal(r.status, 200, String(r.data));
  assert.match(String(r.data), /seg-\d+\.ts/);
  // Kontrollen följer omdirigeringen genom strömvakten: 127.0.0.2 har ingen skrivit in
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Vidare', url: FB + '/vidare.ts' } });
  assert.equal(r.status, 422, JSON.stringify(r.data));
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Vidare', url: FB + '/vidare.ts', force: true } });
  assert.equal(r.status, 200);
  S.vidare = r.data.id;
  const n = seen.filter(u => u === '/ch.ts').length;
  r = await api(`/api/live/${r.data.channelId}/live.m3u8`);
  assert.notEqual(r.status, 200, 'omdirigeringen till 127.0.0.2 ska inte spelas');
  assert.equal(seen.filter(u => u === '/ch.ts').length, n, 'inget hämtades från 127.0.0.2');
  assert.equal((await api('/api/iptv/manual/' + S.vidare, { method: 'DELETE' })).status, 200);
});

t('Uppdatera tar aldrig bort egna kanaler; favoriter, dölja och åldersgräns per grupp finns kvar', async () => {
  assert.equal((await api('/api/iptv/favorites/' + S.cid, { method: 'PUT', body: { on: true }, tok: userTok })).status, 200);
  const tyst = (await api('/api/iptv/manual')).data.channels.find(c => c.name === 'Tyst').channelId;
  assert.equal((await api('/api/iptv/admin/channels/' + tyst, { method: 'PUT', body: { hidden: true } })).status, 200);
  assert.equal((await api('/api/iptv/admin/groups', { method: 'PUT', body: { kind: 'live', name: 'Sport', age: 15 } })).status, 200);
  for (let i = 0; i < 2; i++) {
    let r = await api(`/api/iptv/sources/${S.src}/refresh`, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.channels, 2);
    r = await api(`/api/live/tuners/${S.src}/refresh`, { method: 'POST' });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.channels, 2);
  }
  const c = await chan('Discgolf', userTok);
  assert.equal(c.id, S.cid, 'samma kanal-id'); assert.equal(c.favorite, true);
  assert.equal(await chan('Tyst', userTok), undefined, 'dold kanal förblir dold');
  assert.equal((await api('/api/iptv/manual')).data.channels.length, 2);
  // Barnprofil (7 år): gruppen Sport har 15 år
  assert.equal((await api('/api/profiles', { method: 'POST', body: { name: 'Lill', maxAge: 7 } })).status, 200);
  const pid = (await api('/api/profiles')).data.profiles.find(p => p.name === 'Lill').id;
  const kidTok = (await api('/api/profiles/switch', { method: 'POST', body: { id: pid } })).data.token;
  adminTok = await srv.appToken(); // profilbytet ersätter inloggningen som bytte
  assert.equal((await api(`/api/live/${S.cid}/live.m3u8`, { tok: kidTok })).status, 403);
  assert.equal((await api('/api/iptv/admin/groups', { method: 'PUT', body: { kind: 'live', name: 'Sport', age: 7 } })).status, 200);
  assert.equal((await chan('Discgolf', kidTok))?.id, S.cid);
});

t('ändra en kanal: samma kanal-id och favorit, nya värden gäller före ändringar under Kanaler', async () => {
  // Ett nytt namn under IPTV → Kanaler (sparas som ändring), sedan ändras kanalen i Mina kanaler
  assert.equal((await api('/api/iptv/admin/channels/' + S.cid, { method: 'PUT', body: { name: 'Annat namn' } })).status, 200);
  assert.ok(await chan('Annat namn'));
  let r = await api('/api/iptv/manual/' + S.disc, { method: 'PUT', body: { name: 'Discgolf Network', url: FB + '/ch2.ts', number: '3', group: 'Sport', epgId: '' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const c = await chan('Discgolf Network', userTok);
  assert.equal(c?.id, S.cid); assert.equal(c.number, '3'); assert.equal(c.favorite, true); assert.equal(c.epgId, null);
  assert.equal(await chan('Annat namn'), undefined);
  const m = (await api('/api/iptv/manual')).data.channels.find(x => x.id === S.disc);
  assert.equal(m.url, FB + '/ch2.ts'); assert.equal(m.masked, false);
  // Tom adress = behåll; ny adress som inte går att läsa ger fel och ändrar inget
  assert.equal((await api('/api/iptv/manual/' + S.disc, { method: 'PUT', body: { url: '', logo: '' } })).status, 200);
  r = await api('/api/iptv/manual/' + S.disc, { method: 'PUT', body: { url: FB + '/sida.html' } });
  assert.equal(r.status, 422); assert.match(r.data.error, /videoström/);
  assert.equal((await api('/api/iptv/manual')).data.channels.find(x => x.id === S.disc).url, FB + '/ch2.ts');
  assert.equal((await api('/api/iptv/manual/' + S.disc, { method: 'PUT', body: { url: 'file:///etc/passwd', force: true } })).status, 400);
  assert.equal((await api('/api/iptv/manual/999', { method: 'PUT', body: { name: 'x' } })).status, 404);
  // Efter Uppdatera gäller fortfarande det nya
  assert.equal((await api(`/api/iptv/sources/${S.src}/refresh`, { method: 'POST' })).status, 200);
  assert.equal((await chan('Discgolf Network'))?.id, S.cid);
});

t('ta bort: kanalen försvinner, den sista tar bort källan och liveTv blir false', async () => {
  assert.equal((await api('/api/iptv/manual/999', { method: 'DELETE' })).status, 404);
  let r = await api('/api/iptv/manual/' + S.dead, { method: 'DELETE' });
  assert.equal(r.status, 200); assert.equal(r.data.sourceRemoved, false);
  assert.equal((await api('/api/iptv/admin')).data.sources.find(x => x.id === S.src).channels, 1);
  r = await api('/api/iptv/manual/' + S.disc, { method: 'DELETE' });
  assert.equal(r.status, 200); assert.equal(r.data.sourceRemoved, true);
  assert.equal((await api('/api/iptv/admin')).data.sources.length, 0);
  assert.equal((await api('/api/status', { tok: userTok })).data.user.liveTv, false);
  // En ny kanal skapar källan igen
  r = await api('/api/iptv/manual', { method: 'POST', body: { name: 'Ny', url: FB + '/ch.ts' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await api('/api/iptv/admin')).data.sources.map(x => [x.id, x.type, x.channels]), [[r.data.sourceId, 'manual', 1]]);
});
