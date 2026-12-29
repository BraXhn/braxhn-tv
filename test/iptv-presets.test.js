// Färdiga källor för live-TV (server/iptv/presets.js, POST /api/iptv/presets/:id): tabellen, att bara administratören
// får använda dem, att källan blir en vanlig M3U-källa (24 h, vuxenkanaler borttagna, strömmar bara till internet),
// att klienten inte kan skicka en egen adress, att varningen måste bekräftas och att TV-guiden blir rätt: presetets
// guide (kanaler kopplas på namn trots [taggar]), listans url-tvg när presetet tillåter det och inte annars.
// Listorna och guiderna kommer från en lokal attrapp (IPTV_PRESET_BASE) – testet går aldrig ut på internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { startServer, PW } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { PRESETS, presetById, publicPresets } from '../server/iptv/presets.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-presets-'));
process.env.CONFIG_DIR = path.join(ROOT, 'unit-config');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const T0 = Math.floor(Date.now() / 1000);
const xt = (t) => { const d = new Date(t * 1000); const p = (n) => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())} +0000`; };
const prog = (ch, title) => `<programme start="${xt(T0 - 600)}" stop="${xt(T0 + 1800)}" channel="${ch}"><title>${title}</title></programme>`;
let F = null, FB = '', srv = null, adminTok = '', userTok = '';
const seen = [];

before(async () => {
  F = http.createServer((q, r) => {
    seen.push(q.url);
    const u = new URL(q.url, 'http://x');
    const files = {
      // Free-TV-attrapp: rubriken pekar på en egen guide som inte ska hämtas (presetet stänger av listans guide)
      '/free-tv-se.m3u': `#EXTM3U x-tvg-url="${FB}/listguide.xml.gz, ${FB}/listguide2.xml.gz"
#EXTINF:-1 tvg-name="SVT 1" tvg-id="SVT1.se" tvg-chno="1" tvg-country="SE" group-title="Sweden",SVT 1 Ⓖ
${FB}/svt1.m3u8
#EXTINF:-1 tvg-id="Kunskapskanalen.se" tvg-chno="99" group-title="Sweden",Kunskapskanalen Ⓖ
${FB}/kun.m3u8
#EXTINF:-1 tvg-chno="7" group-title="XXX",Nattkanalen
${FB}/natt.m3u8
`,
      '/free-tv-se.xml': `<tv><channel id="[SVT1HD].SVT1.HD.se"><display-name>[SVT1HD] SVT1 HD</display-name></channel>
        <channel id="[KUNSKHD].Kunskapskanalen.HD.se"><display-name>[KUNSKHD] Kunskapskanalen HD</display-name></channel>
        ${prog('[SVT1HD].SVT1.HD.se', 'Rapport')}${prog('[KUNSKHD].Kunskapskanalen.HD.se', 'Vetenskapens värld')}</tv>`,
      // iptv-org-attrapp: listans egen guide (url-tvg) ska användas för kanalen som presetets guide saknar
      '/iptv-org-se.m3u': `#EXTM3U url-tvg="${FB}/orgguide.xml"
#EXTINF:-1 tvg-id="SVT2.se@SE" group-title="General",SVT2 HD (1080p) [Geo-blocked]
${FB}/svt2.m3u8
#EXTINF:-1 tvg-id="Plutofilm.se@SE" group-title="Movies",Pluto TV Film (Sweden)
${FB}/pluto.m3u8
#EXTINF:-1 tvg-id="Vuxen.se@SE" group-title="General",Erotik XXX
${FB}/vuxen.m3u8
`,
      '/iptv-org-se.xml': `<tv><channel id="[SVT2HD].SVT2.HD.se"><display-name>[SVT2HD] SVT2 HD</display-name></channel>${prog('[SVT2HD].SVT2.HD.se', 'Sportnytt')}</tv>`,
      '/orgguide.xml': `<tv><channel id="Plutofilm.se@SE"><display-name>Pluto TV Film</display-name></channel>${prog('Plutofilm.se@SE', 'Kvällsfilmen')}</tv>`,
      '/listguide.xml.gz': '', '/listguide2.xml.gz': '', '/evil.m3u': '#EXTM3U\n#EXTINF:-1,Fel\nhttp://127.0.0.1/x.m3u8\n',
    };
    if (u.pathname in files) { r.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return r.end(files[u.pathname]); }
    r.writeHead(404); r.end();
  });
  await new Promise(r => F.listen(0, '127.0.0.1', r));
  FB = `http://127.0.0.1:${F.address().port}`;
});
after(async () => { await srv?.stop(); F?.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

// ---------- tabellen ----------
test('tabellen: två färdiga listor med fasta https-adresser, varning bara för iptv-org', async () => {
  const net = await import('../server/iptv/net.js');
  assert.deepEqual(PRESETS.map(p => p.id), ['free-tv-se', 'iptv-org-se']);
  assert.equal(new Set(PRESETS.map(p => p.id)).size, PRESETS.length);
  for (const p of PRESETS) {
    assert.match(p.url, /^https:\/\//); assert.ok(net.sourceUrlOk(p.url), p.url);
    if (p.epgUrl) { assert.match(p.epgUrl, /^https:\/\//); assert.ok(net.sourceUrlOk(p.epgUrl), p.epgUrl); }
    assert.ok(p.name && p.about);
    assert.ok(Object.isFrozen(p));
  }
  assert.equal(presetById('free-tv-se').url, 'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_sweden.m3u8');
  assert.equal(presetById('iptv-org-se').url, 'https://iptv-org.github.io/iptv/countries/se.m3u');
  assert.equal(presetById('free-tv-se').listGuide, false); // rubriken pekar på ~100 guider
  assert.equal(presetById('free-tv-se').warning, null);
  assert.match(presetById('iptv-org-se').warning, /rättigheterna/);
  for (const bad of ['', 'okänd', '__proto__', 'constructor', 'https://evil.example/x.m3u', null, undefined]) assert.equal(presetById(bad), null, String(bad));
  // Ändringar i ett utlämnat preset påverkar inte tabellen
  const p = presetById('free-tv-se'); p.url = 'https://evil.example/'; assert.notEqual(presetById('free-tv-se').url, p.url);
  assert.deepEqual(Object.keys(publicPresets()[0]).sort(), ['about', 'guide', 'id', 'name', 'site', 'url', 'warning']);
});

test('M3U: Free-TV:s inringade märken tas bort ur kanalnamnen', async () => {
  const { parseM3U } = await import('../server/iptv/m3u.js');
  const { entries } = parseM3U('#EXTM3U\n#EXTINF:-1 group-title="Sweden",SVT 1 Ⓖ\nhttps://a.example/1.m3u8\n#EXTINF:-1,Lokal-TV Ⓨ Ⓢ\nhttps://a.example/2.m3u8\n');
  assert.deepEqual(entries.map(e => e.name), ['SVT 1', 'Lokal-TV']);
});

// ---------- mot en riktig server ----------
const api = (p, o = {}) => srv.req(p, { ...o, headers: { ...(o.headers || {}), authorization: 'Bearer ' + (o.tok || adminTok) }, auth: false });

test('bara administratören får se och lägga till färdiga källor', { timeout: 120000 }, async () => {
  for (const d of ['srv', 'media']) fs.mkdirSync(path.join(ROOT, d), { recursive: true });
  srv = await startServer({ root: path.join(ROOT, 'srv'), media: path.join(ROOT, 'media'), port: await freePort(),
    env: { TMDB_API_KEY: '', WATCH_FILES: '0', IPTV_PRESET_BASE: FB, DVR_DIR: path.join(ROOT, 'rec') } });
  assert.equal((await srv.req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  adminTok = await srv.appToken();
  assert.equal((await api('/api/users', { method: 'POST', body: { name: 'bo', password: PW + 'b' } })).status, 200);
  userTok = (await srv.req('/api/login', { method: 'POST', body: { name: 'bo', password: PW + 'b', app: true }, auth: false })).data.token;
  assert.ok(userTok);
  assert.equal((await api('/api/iptv/presets', { tok: userTok })).status, 403);
  assert.equal((await api('/api/iptv/presets/free-tv-se', { method: 'POST', body: {}, tok: userTok })).status, 403);
  assert.equal((await srv.req('/api/iptv/presets', { auth: false })).status, 401);
  const r = await api('/api/iptv/presets');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.presets.map(p => [p.id, p.added]), [['free-tv-se', false], ['iptv-org-se', false]]);
  assert.equal(r.data.presets[0].url, `${FB}/free-tv-se.m3u`);
  // Inga källor skapade av förfrågningarna ovan
  assert.equal((await api('/api/iptv/admin')).data.sources.length, 0);
});

test('Free-TV blir en vanlig M3U-källa: 24 h, vuxenkanaler borta, presetets guide och inte listans', { timeout: 120000 }, async () => {
  assert.equal((await api('/api/iptv/presets/finns-inte', { method: 'POST', body: {} })).status, 404);
  // En egen adress i kroppen används aldrig
  const r = await api('/api/iptv/presets/free-tv-se', { method: 'POST', body: { url: `${FB}/evil.m3u`, epgUrl: `${FB}/evil.xml`, allowLan: true, hideAdult: false, refreshHours: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(!seen.some(u => u.startsWith('/evil')), 'adressen från klienten hämtades');
  const s = (await api('/api/iptv/admin')).data.sources.find(x => x.id === r.data.id);
  assert.equal(s.type, 'm3u'); assert.equal(s.name, 'Free-TV (Sverige)'); assert.equal(s.preset, 'free-tv-se');
  assert.equal(s.url, `${FB}/free-tv-se.m3u`); assert.equal(s.epgUrl, `${FB}/free-tv-se.xml`);
  assert.equal(s.refreshHours, 24); assert.equal(s.hideAdult, true); assert.equal(s.allowLan, false); assert.equal(s.listGuide, false);
  assert.equal(s.channels, 2); // Nattkanalen (gruppen XXX) tas inte med
  assert.deepEqual(s.m3uEpg, [`${FB}/listguide.xml.gz`, `${FB}/listguide2.xml.gz`]); // sparas, men används inte
  const ch = (await api('/api/iptv/channels')).data.channels;
  assert.deepEqual(ch.map(c => c.name).sort(), ['Kunskapskanalen', 'SVT 1']);
  assert.equal(ch.find(c => c.name === 'SVT 1').now?.title, 'Rapport'); // "[SVT1HD] SVT1 HD" kopplas på namnet
  assert.equal(ch.find(c => c.name === 'Kunskapskanalen').now?.title, 'Vetenskapens värld');
  assert.ok(!seen.some(u => u.startsWith('/listguide')), 'listans guide hämtades trots att presetet stänger av den');
  // En gång räcker
  const again = await api('/api/iptv/presets/free-tv-se', { method: 'POST', body: {} });
  assert.equal(again.status, 409); assert.match(again.data.error, /finns redan/);
  assert.equal((await api('/api/iptv/presets')).data.presets.find(p => p.id === 'free-tv-se').added, true);
  // Administratören kan ta med vuxenkanalerna igen
  assert.equal((await api(`/api/iptv/sources/${s.id}`, { method: 'PUT', body: { hideAdult: false } })).status, 200);
  assert.equal((await api(`/api/iptv/sources/${s.id}/refresh`, { method: 'POST' })).data.channels, 3);
  assert.equal((await api(`/api/iptv/sources/${s.id}`, { method: 'PUT', body: { hideAdult: true } })).status, 200);
  assert.equal((await api(`/api/iptv/sources/${s.id}/refresh`, { method: 'POST' })).data.channels, 2);
});

test('iptv-org kräver att varningen bekräftas, och listans url-tvg används som guide', { timeout: 120000 }, async () => {
  let r = await api('/api/iptv/presets/iptv-org-se', { method: 'POST', body: {} });
  assert.equal(r.status, 400); assert.match(r.data.error, /varningen/);
  r = await api('/api/iptv/presets/iptv-org-se', { method: 'POST', body: { accept: 'ja' } }); // bara true räknas
  assert.equal(r.status, 400);
  assert.equal((await api('/api/iptv/admin')).data.sources.length, 1);
  r = await api('/api/iptv/presets/iptv-org-se', { method: 'POST', body: { accept: true, url: `${FB}/evil.m3u` } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = (await api('/api/iptv/admin')).data.sources.find(x => x.id === r.data.id);
  assert.equal(s.url, `${FB}/iptv-org-se.m3u`); assert.equal(s.refreshHours, 24); assert.equal(s.hideAdult, true); assert.equal(s.listGuide, true);
  assert.equal(s.channels, 2); // "Erotik XXX" tas inte med
  const ch = (await api('/api/iptv/channels')).data.channels;
  assert.equal(ch.find(c => c.name === 'SVT2 HD (1080p) [Geo-blocked]').now?.title, 'Sportnytt');
  assert.equal(ch.find(c => c.name === 'Pluto TV Film (Sweden)').now?.title, 'Kvällsfilmen'); // från listans url-tvg
  assert.ok(seen.includes('/orgguide.xml'));
  assert.ok(!seen.some(u => u.startsWith('/evil')));
  // Översatta texter för engelska
  const en = await api('/api/iptv/presets', { headers: { 'accept-language': 'en' } });
  assert.match(en.data.presets.find(p => p.id === 'iptv-org-se').warning, /rights/);
});
