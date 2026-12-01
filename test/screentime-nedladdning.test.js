// Skärmtid och nedladdning: originalfilen (/api/stream/:id/download) kan spelas i vilken spelare som helst och
// servern kan inte räkna tiden. Profiler med skärmtid får därför inte ladda ner den – Spara offline
// (/api/stream/:id/offline-file) fungerar som förut, eftersom apparna och webben lämnar in tiden i efterhand
// (POST /api/screentime/offline). Körs i samma process; kräver inte ffmpeg.
process.env.TZ = 'Europe/Stockholm';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-stdl-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
const FILE = path.join(ROOT, 'media', 'Filmen (2020).webm');
fs.writeFileSync(FILE, Buffer.alloc(64 * 1024, 7));
const D = await import('../server/db.js');
const screen = await import('../server/screentime.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');
const scr = await import('../web/js/offlinescreen.js'); // webbens räkning (Nedladdat)
const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.closeAllConnections?.(); srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const LIB = Number(D.run("INSERT INTO libraries(name,type,path) VALUES('Filmer','movie',?)", path.join(ROOT, 'media')).lastInsertRowid);
const FILM = Number(D.run("INSERT INTO items(library_id,kind,title,year,path,added,duration,age) VALUES(?,'movie','Filmen',2020,?,0,600,7)", LIB, FILE).lastInsertRowid);
const PARENT = Number(D.run("INSERT INTO users(name,pass,is_admin,created) VALUES('pappa','x',0,0)").lastInsertRowid);
let n = 0;
function profile(rules) {
  const uid = Number(D.run(`INSERT INTO users(name,pass,is_admin,created,parent_id,max_age) VALUES('barn${++n}','x',0,0,?,15)`, PARENT).lastInsertRowid);
  if (rules) screen.setRules(uid, rules);
  return { uid, tok: auth.createSession(uid, 'app') };
}
const get = (p, k) => fetch(B + p, { headers: { authorization: 'Bearer ' + k.tok } });

test('profil med skärmtid: originalfilen går inte att ladda ner, och felet säger vad man ska göra', async () => {
  const k = profile({ daily: 600 });
  const r = await get(`/api/stream/${FILM}/download`, k);
  assert.equal(r.status, 403);
  const body = await r.json();
  assert.match(body.error, /skärmtid/i);
  assert.match(body.error, /Spara offline/);
  assert.equal(r.headers.get('content-disposition'), null, 'ingen fil skickas');
});

test('profil med skärmtid: Spara offline (offline-file) fungerar som förut – tiden lämnas in i efterhand', async () => {
  const k = profile({ daily: 600 });
  const st = await (await get(`/api/items/${FILM}/offline?q=src`, k)).json();
  assert.equal(st.status, 'ready');
  const r = await fetch(B + st.url);
  assert.equal(r.status, 200);
  assert.equal((await r.arrayBuffer()).byteLength, 64 * 1024);
  // Och tiden som spelats utan nät tas emot
  const at = Math.floor(Date.now() / 1000) - 400;
  const res = await fetch(B + '/api/screentime/offline', { method: 'POST', headers: { authorization: 'Bearer ' + k.tok, 'content-type': 'application/json' },
    body: JSON.stringify({ device: 'webb-test', entries: [{ id: 'p1', at, seconds: 300 }] }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).added, 300);
});

test('profil med skärmtid som är slut: offline-filen nekas inte (den räknas när den spelas)', async () => {
  const k = profile({ daily: 1 });
  screen.addOffline(k.uid, [{ id: 'x', at: Math.floor(Date.now() / 1000) - 200, seconds: 120 }], { device: 'd' });
  assert.equal(screen.status(k.uid).allowed, false);
  const st = await (await get(`/api/items/${FILM}/offline?q=src`, k)).json();
  assert.equal((await fetch(B + st.url)).status, 200);
  assert.equal((await get(`/api/stream/${FILM}/download`, k)).status, 403);
});

test('profil utan skärmtid: originalfilen laddas ner som förut', async () => {
  const k = profile(null);
  const r = await get(`/api/stream/${FILM}/download`, k);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition') || '', /attachment/);
  assert.equal((await r.arrayBuffer()).byteLength, 64 * 1024);
});

test('/api/status: user.canDownloadFile säger om originalfilen får laddas ner (webben döljer knappen)', async () => {
  const a = profile({ daily: 600 }), b = profile(null);
  const ma = (await (await get('/api/status', a)).json()).user, mb = (await (await get('/api/status', b)).json()).user;
  assert.equal(ma.canDownload, true, 'offline i apparna är fortfarande tillåtet');
  assert.equal(ma.canDownloadFile, false);
  assert.equal(mb.canDownloadFile, true);
});

test('POST /api/screentime/offline med profile (webben): en annan profil i inloggningen ger 409 och räknas inte', async () => {
  const a = profile({ daily: 600 }), b = profile({ daily: 600 });
  const at = Math.floor(Date.now() / 1000) - 400;
  const post = (k, body) => fetch(B + '/api/screentime/offline', { method: 'POST', headers: { authorization: 'Bearer ' + k.tok, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const r = await post(a, { profile: b.uid, device: 'web-x', entries: [{ id: 'q', at, seconds: 200 }] });
  assert.equal(r.status, 409);
  assert.equal(screen.status(a.uid).used, 0);
  assert.equal(screen.status(b.uid).used, 0);
  assert.equal((await post(a, { profile: a.uid, device: 'web-x', entries: [{ id: 'q', at, seconds: 200 }] })).status, 200);
  assert.equal(screen.status(a.uid).used, 200);
});

// webbens räkning (web/js/offlinescreen.js), samma regler som apparna
test('webben: spelad tid växer i samma post, ny post efter paus och efter en timme, högst 45 s per gång', () => {
  const t0 = Date.UTC(2026, 10, 29, 17, 0, 0);
  let l = scr.addTime([], t0 + 10e3, 10);
  l = scr.addTime(l, t0 + 20e3, 10);
  assert.equal(l.length, 1); assert.equal(l[0].seconds, 20); assert.equal(l[0].at, t0 / 1000);
  l = scr.addTime(l, t0 + 120e3, 300); // paus på 80 s, och mer än 45 s räknas inte på en gång
  assert.equal(l.length, 2); assert.equal(l[1].seconds, 45);
  l = scr.addTime(l, t0 + 125e3, 5, true); // ljud är en egen post
  assert.equal(l.length, 3); assert.equal(l[2].audio, true);
  // En timme i sträck: ny post
  let h = [];
  for (let s = 10; s <= 3700; s += 10) h = scr.addTime(h, t0 + s * 1000, 10);
  assert.equal(h.length, 2); assert.equal(h[0].seconds, 3600); assert.equal(h.reduce((a, p) => a + p.seconds, 0), 3700);
  // Skräp och noll
  assert.deepEqual(scr.addTime(null, t0, 0), null);
  assert.equal(scr.readPlays([null, { id: 1 }, { id: 'x', at: 1, seconds: -1 }]).length, 0);
});

test('webben: kroppen och svaret – det servern listar tas bort, en post som vuxit sedan dess finns kvar', () => {
  const t0 = Date.UTC(2026, 2, 29, 0, 30, 0); // sommartidsnatten
  let l = scr.addTime([], t0 + 30e3, 30);
  l = scr.addTime(l, t0 + 200e3, 20);
  const body = scr.requestBody(l, 'web-abc123');
  assert.equal(body.device, 'web-abc123'); assert.equal(body.entries.length, 2);
  assert.deepEqual(Object.keys(body.entries[0]).sort(), ['at', 'audio', 'id', 'seconds']);
  l = scr.addTime(l, t0 + 210e3, 10); // den andra posten spelar vidare medan svaret är på väg
  l = scr.ack(l, body.entries, [body.entries[0].id, body.entries[1].id]);
  assert.equal(l.length, 1); assert.equal(l[0].seconds, 30); assert.equal(l[0].sent, 20);
  assert.equal(scr.requestBody([], 'x'), null);
  // Högst 200 per anrop
  const many = Array.from({ length: 250 }, (_, i) => ({ id: 'p' + i, at: 1000 + i * 100, seconds: 10, audio: false }));
  assert.equal(scr.requestBody(many, 'x').entries.length, 200);
});

test('webben utan kontakt: gate följer senaste statusen minus det som spelats här – tid kvar, klockslag, ny dag och ljud', () => {
  const at = (h, m = 0, day = 26) => new Date(2026, 10, day, h, m, 0).getTime();
  const st = { limited: true, day: '2026-11-26', daily: 60, used: 1800, extra: 0, remaining: 1800, from: '07:00', until: '19:00', audio: false, allowed: true };
  const yes = { allowed: true, left: null, reason: null, from: null, to: null };
  assert.deepEqual(scr.gate(null, [], at(12)), yes, 'ingen status: ingen gräns');
  assert.deepEqual(scr.gate({ limited: false }, [], at(12)), yes, 'profil utan skärmtid');
  assert.deepEqual(scr.gate({ limited: false }, [{ id: 'a', at: at(11) / 1000, seconds: 99999 }], at(12)), yes, 'profil utan skärmtid: det spelade spelar ingen roll');
  assert.equal(scr.gate(st, [], at(12)).left, 1800);
  // 20 minuter spelade här, och 30 s som inte sparats än
  let plays = [];
  for (let i = 1; i <= 40; i++) plays = scr.addTime(plays, at(12) + i * 30000, 30);
  assert.equal(scr.offlineSeconds(st, plays, at(12)), 1200);
  assert.equal(scr.gate(st, plays, at(12, 20)).left, 600);
  assert.equal(scr.gate(st, plays, at(12, 20), false, 30).left, 570);
  // Det servern redan har (sent) räknas inte två gånger
  assert.equal(scr.gate(st, plays.map(p => ({ ...p, sent: 600 })), at(12, 20)).left, 1200);
  for (let i = 41; i <= 60; i++) plays = scr.addTime(plays, at(12) + i * 30000, 30);
  assert.deepEqual(scr.gate(st, plays, at(12, 30)), { allowed: false, left: 0, reason: 'limit', from: null, to: null });
  // Klockslag: före 07 och efter 19 nej; nära 19 begränsar klockan tiden kvar
  assert.deepEqual(scr.gate(st, [], at(6, 30)), { allowed: false, left: 0, reason: 'window', from: '07:00', to: '19:00' });
  assert.equal(scr.gate(st, [], at(19, 5)).reason, 'window');
  assert.equal(scr.gate(st, [], at(18, 50)).left, 600);
  assert.deepEqual(scr.gate({ ...st, from: null }, [], at(19, 5)), { allowed: false, left: 0, reason: 'window', from: null, to: '19:00' });
  // Ny dag utan kontakt: samma dagliga gräns, tiden från början, extra tid gäller inte
  const ex = { ...st, remaining: 0, extra: 30, until: '19:30', allowed: false, reason: 'limit' };
  assert.equal(scr.gate(ex, [], at(12)).allowed, false, 'samma dag: slut');
  assert.deepEqual(scr.gate(ex, [], at(12, 0, 27)), { ...yes, left: 3600 }, 'nästa dag: en ny timme');
  assert.equal(scr.gate(ex, [], at(19, 10, 27)).to, '19:00', 'nästa dag: ingen extra tid på kvällen');
  // Tid som spelats här i går påverkar inte i dag
  const y = scr.addTime([], at(12), 40);
  assert.equal(scr.gate(st, y, at(12, 1)).left, 1760);
  assert.equal(scr.gate(st, y, at(12, 0, 27)).left, 3600);
  // Ljud räknas bara när regeln gäller ljud
  const zero = { ...st, remaining: 0 };
  assert.equal(scr.gate(zero, [], at(12), true).allowed, true);
  assert.equal(scr.gate({ ...zero, audio: true }, [], at(12), true).allowed, false);
  assert.equal(scr.gate(st, scr.addTime([], at(12), 40, true), at(12, 1)).left, 1800, 'ljudposter räknas inte när regeln inte gäller ljud');
  // Fönster över midnatt (20:00–02:00)
  const night = { ...st, from: '20:00', until: '02:00', remaining: null, daily: null };
  assert.equal(scr.gate(night, [], at(23)).allowed, true);
  assert.equal(scr.gate(night, [], at(1)).allowed, true);
  assert.equal(scr.gate(night, [], at(12)).allowed, false);
  // Sommartid slutar 25 oktober 2026: dygnet har 25 timmar, en post från natten räknas till rätt dag
  const dst = { ...st, day: '2026-10-25', remaining: 3600, from: null, until: null };
  const late = new Date(2026, 9, 25, 23, 0).getTime();
  assert.equal(scr.gate(dst, scr.addTime([], late, 40), late + 1000).left, 3560);
  assert.equal(scr.gate(dst, scr.addTime([], new Date(2026, 9, 24, 23, 59, 30).getTime(), 40), late).left, 3600, 'i går räknas inte');
});

// Felet: statusen hade bara dagens regel, så en ny veckodag utan nät fick gårdagens (fredagens 30 min 19–20 stoppade
// lördag 10:00 fast lördagen har en egen regel). Nu skickar servern veckans regler (week, index 0 = söndag) och gate
// tar dagens.
// Standard 60 min; fredag 30 min 19:00–20:00; lördag 120 min fram till 21:00; söndag 20 min 07:00–19:00
const WEEK_RULES = { daily: 60, days: { 5: { daily: 30, from: '19:00', until: '20:00' }, 6: { daily: 120, until: '21:00' }, 0: { daily: 20, from: '07:00', until: '19:00' } } };
test('servern skickar veckans regler (week) i statusen, utan extra tid', async () => {
  const k = profile(WEEK_RULES);
  screen.addExtra(k.uid, 15, new Date(2026, 10, 27, 19, 10));
  const s = screen.status(k.uid, new Date(2026, 10, 27, 19, 10)); // fredag
  assert.equal(s.until, '20:15', 'dagens sluttid har extra tid');
  assert.equal(s.week.length, 7);
  assert.deepEqual(s.week[5], { daily: 30, from: '19:00', until: '20:00' }, 'fredag utan extra tid');
  assert.deepEqual(s.week[6], { daily: 120, from: null, until: '21:00' });
  assert.deepEqual(s.week[0], { daily: 20, from: '07:00', until: '19:00' });
  assert.deepEqual(s.week[1], { daily: 60, from: null, until: null }, 'måndag: standardvärdena');
  const r = await (await get('/api/screentime', k)).json();
  assert.equal(r.week.length, 7, 'GET /api/screentime har week');
  assert.equal(screen.status(profile(null).uid), null);
});

test('webben utan kontakt: en ny veckodag följer den dagens regel (fredag → lördag, söndag → måndag, midnatt)', () => {
  const k = profile(WEEK_RULES);
  const at = (day, h, m = 0, s = 0) => new Date(2026, 10, day, h, m, s).getTime(); // 27 = fredag … 30 = måndag
  const fri = screen.status(k.uid, new Date(at(27, 19, 10)));
  // Lördag: egen regel (120 min, fram till 21:00) – förut stoppade fredagens 19–20 klockan 10
  assert.deepEqual(scr.gate(fri, [], at(28, 10)), { allowed: true, left: 7200, reason: null, from: null, to: null });
  assert.equal(scr.gate(fri, [], at(28, 19, 30)).left, 5400, 'lördag 19:30: fram till 21:00, inte fredagens 30 min');
  assert.deepEqual(scr.gate(fri, [], at(28, 21, 30)), { allowed: false, left: 0, reason: 'window', from: null, to: '21:00' });
  // Midnatt: fredagens tid är slut 23:59:59, lördagen börjar 00:00:00 med lördagens regel
  const spent = { ...fri, remaining: 0, allowed: false, reason: 'limit' };
  assert.equal(scr.gate(spent, [], at(27, 23, 59, 59)).allowed, false);
  assert.deepEqual(scr.gate(spent, [], at(28, 0, 0, 0)), { allowed: true, left: 7200, reason: null, from: null, to: null });
  // Söndag är strängare än lördag (20 min, 07–19): släpps inte igenom med lördagens regel
  const sat = screen.status(k.uid, new Date(at(28, 12)));
  assert.equal(scr.gate(sat, [], at(29, 19, 30)).reason, 'window');
  assert.equal(scr.gate(sat, [], at(29, 12)).left, 1200);
  // Söndag → måndag: standardvärdena (60 min, inga klockslag)
  const sun = screen.status(k.uid, new Date(at(29, 12)));
  assert.equal(scr.gate(sun, [], at(30, 12)).left, 3600);
  assert.equal(scr.gate(sun, [], at(30, 20)).allowed, true);
  // Flera dagar utan nät: veckan räcker, även nästa fredag
  assert.equal(scr.gate(sun, [], new Date(2026, 11, 4, 19, 30).getTime()).left, 1800);
  // Tid som spelats här samma dag räknas av från den dagens gräns
  assert.equal(scr.gate(fri, scr.addTime([], at(28, 9, 59, 50), 40), at(28, 10)).left, 7160);
  // Äldre server (ingen week) eller trasig week: som förut, samma regel som statusens dag
  const old = { ...fri }; delete old.week;
  assert.equal(scr.gate(old, [], at(28, 10)).reason, 'window');
  assert.equal(scr.gate({ ...fri, week: [1, 2] }, [], at(28, 10)).reason, 'window');
});

test('webben utan kontakt: veckodagens regel när sommartiden börjar (29 mars) och slutar (25 oktober 2026)', () => {
  const k = profile(WEEK_RULES);
  for (const [mon, satDay] of [[2, 28], [9, 24]]) { // lördag före söndagen då klockan ställs om
    const sat = screen.status(k.uid, new Date(2026, mon, satDay, 20));
    const sun = (h, m = 0) => new Date(2026, mon, satDay + 1, h, m).getTime();
    assert.equal(new Date(sun(12)).getDay(), 0);
    assert.equal(scr.gate(sat, [], sun(1, 30)).reason, 'window', 'natten efter midnatt: söndagens 07–19');
    assert.equal(scr.gate(sat, [], sun(12)).left, 1200, 'söndagens 20 min');
    assert.equal(scr.gate(sat, [], sun(20)).reason, 'window', 'inte lördagens 21:00');
    // En post från lördag kväll över midnatt: bara söndagens del räknas
    const plays = scr.addTime([], sun(0, 0) + 20e3, 40);
    assert.equal(scr.gate(sat, plays, sun(12)).left, 1180);
  }
});

// Felet: extra tid som tog sluttiden till midnatt gav until "00:00" (hhmm(1440)), och en dag vars regel slutar 00:00
// gav samma sak i week. Apparna läste det som 0 – utan nät stoppades allt efter gränsen samma dag (och servern stoppade
// själv en dag med bara "till 00:00"). Nu skickar servern "24:00" (äldre Android/iPhone-appar läser det som ingen sluttid,
// i stället för att stoppa allt) och alla klienter läser både "24:00" och "00:00" som slut på dygnet.
test('servern: midnatt som sluttid ger "24:00" i statusen och i week, och stoppar inte efter gränsen', () => {
  const k = profile({ daily: 600, until: '23:00', days: { 6: { until: '00:00' } } });
  const fri = (h, m = 0, s = 0) => new Date(2026, 10, 27, h, m, s);
  screen.addExtra(k.uid, 60, fri(20));
  const s = screen.status(k.uid, fri(23, 30));
  assert.equal(s.until, '24:00', 'extra tid till midnatt');
  assert.equal(s.allowed, true, '23:30 med en timme extra');
  assert.equal(s.left, 1800, 'en halvtimme till midnatt');
  assert.equal(s.week[6].until, '24:00', 'lördagens regel slutar vid midnatt');
  assert.equal(s.week[5].until, '23:00', 'fredag utan extra tid');
  assert.match(screen.status(k.uid, fri(23, 59, 59)).until, /^24:00$/);
  // Lördag "till 00:00" utan från: hela dagen (förut stoppade servern hela dagen)
  const sat = screen.status(k.uid, new Date(2026, 10, 28, 22));
  assert.equal(sat.allowed, true);
  assert.equal(sat.until, '24:00');
  assert.equal(sat.left, 7200);
  // Regeln sparas som "00:00" (tidsfältet i webben kan inte visa 24:00), och "24:00" från en klient tas emot
  assert.equal(screen.setRules(k.uid, { until: '24:00' }).until, '00:00');
  assert.equal(screen.status(k.uid, new Date(2026, 10, 29, 12)).until, '24:00');
  // Från 20:00 till midnatt
  const e = profile({ from: '20:00', until: '00:00' });
  assert.equal(screen.status(e.uid, new Date(2026, 10, 27, 19)).allowed, false);
  assert.equal(screen.status(e.uid, new Date(2026, 10, 27, 23)).left, 3600);
});

test('webben utan kontakt: midnatt som sluttid ("24:00", och "00:00" från en äldre server eller i week)', () => {
  const k = profile({ daily: 600, until: '23:00', days: { 6: { until: '00:00' } } });
  const at = (day, h, m = 0, s = 0) => new Date(2026, 10, day, h, m, s).getTime();
  screen.addExtra(k.uid, 60, new Date(at(27, 20)));
  const fri = screen.status(k.uid, new Date(at(27, 20)));
  assert.deepEqual(scr.gate(fri, [], at(27, 23, 30)), { allowed: true, left: 1800, reason: null, from: null, to: null });
  assert.equal(scr.gate(fri, [], at(27, 23, 59, 59)).left, 1);
  assert.equal(scr.gate({ ...fri, until: '00:00' }, [], at(27, 23, 30)).left, 1800, 'äldre server: "00:00"');
  // Lördag ur week ("24:00"), och samma regel som "00:00"
  assert.deepEqual(scr.gate(fri, [], at(28, 22)), { allowed: true, left: 7200, reason: null, from: null, to: null });
  const w = fri.week.map(d => ({ ...d })); w[6].until = '00:00';
  assert.equal(scr.gate({ ...fri, week: w }, [], at(28, 22)).left, 7200);
  // Äldre server utan week: statusens sluttid minus dagens extra tid (24:00 − 60 min = 23:00)
  const { week, ...old } = fri;
  assert.deepEqual(scr.gate(old, [], at(28, 23, 30)), { allowed: false, left: 0, reason: 'window', from: null, to: '23:00' });
  // Från 20:00 till midnatt, och ett meddelande som säger 24:00
  const eve = { ...fri, from: '20:00', until: '24:00' };
  assert.equal(scr.gate(eve, [], at(27, 23)).left, 3600);
  assert.deepEqual(scr.gate(eve, [], at(27, 19)), { allowed: false, left: 0, reason: 'window', from: '20:00', to: '24:00' });
});

// Felet: webben och Expo räknade tiden till sluttiden i väggklockans minuter, iPhone och Android i riktig tid. Natten
// då klockan ställs om skilde det en timme för ett fönster över 02–03. Nu räknar alla (och servern) i riktig tid.
test('tiden till sluttiden räknas i riktig tid när sommartiden börjar (29 mars) och slutar (25 oktober 2026)', () => {
  const k = profile({ from: '22:00', until: '04:00' });
  for (const [mon, day, left] of [[2, 29, 90 * 60], [9, 25, 210 * 60]]) { // 01:30 → 04:00 är 1,5 h i mars, 3,5 h i oktober
    const now = new Date(2026, mon, day, 1, 30).getTime();
    const s = screen.status(k.uid, new Date(now));
    assert.equal(s.left, left, `servern ${day}/${mon + 1}`);
    assert.equal(scr.gate(s, [], now).left, left, `webben samma dag ${day}/${mon + 1}`);
    const sat = screen.status(k.uid, new Date(2026, mon, day - 1, 23));
    assert.equal(scr.gate(sat, [], now).left, left, `webben dagen efter statusen ${day}/${mon + 1}`);
    // 23:00 kvällen före → 04:00: 4 h i mars, 6 h i oktober
    assert.equal(scr.gate(sat, [], new Date(2026, mon, day - 1, 23).getTime()).left, left + 150 * 60, 'från kvällen före');
  }
  // 02:30 finns två gånger den 25 oktober: den andra (vintertid) har 1,5 h kvar
  const second = new Date(2026, 9, 25, 1, 30).getTime() + 2 * 3600e3; // 01:30 sommartid + 2 h
  assert.equal(new Date(second).getHours(), 2);
  const s = screen.status(k.uid, new Date(second));
  assert.equal(scr.gate(s, [], second).left, 90 * 60);
  // Midnatt som sluttid när klockan ställs om samma natt: 22:00 lördag → midnatt är två timmar som vanligt
  const m = profile({ from: '20:00', until: '00:00' });
  assert.equal(scr.gate(screen.status(m.uid, new Date(2026, 2, 28, 22)), [], new Date(2026, 2, 28, 22).getTime()).left, 7200);
});

// Lyssningar på nedladdad musik i webben (web/js/offlinescreen.js, lämnas in med POST /api/music/plays): samma regler
// som apparna (ListenLog i MusicOfflineCore.swift, addListen i apps/expo/src/offlinecore.ts)
test('webben: lyssningar på nedladdad musik – 30 s, 60 dygn, högst 200 per anrop och kvittens', () => {
  const now = 1_790_000_000;
  let l = scr.addListen([], 7, now);
  assert.deepEqual(l, [{ id: 7, at: now }]);
  assert.equal(scr.addListen(l, 7, now + 29).length, 1);
  assert.equal(scr.addListen(l, 7, now + 30).length, 2);
  assert.equal(scr.addListen(l, 8, now + 1).length, 2); // en annan låt räknas
  assert.equal(scr.addListen(l, 0, now).length, 1); // ogiltigt id
  assert.equal(scr.addListen(l, 'x', now).length, 1);
  // Skräp och lyssningar äldre än 60 dygn tas bort (servern tar inte emot dem)
  assert.deepEqual(scr.readListens([null, { id: 3 }, { id: -1, at: now }, { id: 4, at: now - 61 * 86400 }, { id: 5, at: now - 59 * 86400 + 0.7 }], now), [{ id: 5, at: now - 59 * 86400 }]);
  // Högst 200 per anrop, de äldsta först
  for (let i = 1; i <= 250; i++) l = scr.addListen(l, 100 + i, now + i * 40);
  const body = scr.listenBody(l, now + 20000);
  assert.equal(body.plays.length, 200);
  assert.deepEqual(body.plays[0], { id: 7, at: now });
  assert.equal(scr.listenBody([], now), null);
  // Kvittens: det skickade tas bort, det som kom till under tiden ligger kvar
  const more = scr.addListen(l, 9, now + 20000);
  const left = scr.ackListens(more, body.plays, now + 20000);
  assert.equal(left.length, 251 - 200 + 1);
  assert.ok(left.some(x => x.id === 9));
  assert.ok(!left.some(x => x.id === 7));
  // Högst 2000 väntar (de äldsta tas bort)
  let big = [];
  for (let i = 0; i < 2100; i++) big = scr.addListen(big, 1 + i, now + i);
  assert.equal(big.length, scr.LISTEN_KEEP); assert.equal(big[0].id, 101);
});
