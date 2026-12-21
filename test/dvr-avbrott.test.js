// Inspelning som avbryts: en IPTV-källa som bryter strömmen mitt i programmet och en omstart av servern mitt i en
// inspelning. Inspelningen ska fortsätta så länge programmet pågår, delarna läggas ihop till en fil som går att titta
// på, och notisen säga ärligt att en bit saknas. Kräver ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dvravbrott-'));
const envFor = (name) => ({ CONFIG_DIR: path.join(ROOT, name, 'config'), TRANSCODE_DIR: path.join(ROOT, name, 'tc'), DVR_DIR: path.join(ROOT, name, 'rec') });
Object.assign(process.env, envFor('a'));
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const { run, get, now, setSetting } = await import('../server/db.js');
const dvr = await import('../server/dvr.js');
const notify = await import('../server/notify.js');
run("INSERT INTO users(id,name,pass,is_admin,created) VALUES(1,'anna','x',1,0)");
setSetting('dvr_pad_before', '0'); setSetting('dvr_pad_after', '0');

// Låtsad IPTV-källa: en lång TS-fil som skickas i ungefär realtid. break() stänger alla pågående anslutningar och
// svarar 503 i ms millisekunder (som när leverantören tappar strömmen).
let srv, base, rate = 0, downUntil = 0;
const open = new Set(), timers = new Set();
const TS = path.join(ROOT, 'kanal.ts');
before(async () => {
  if (!hasFfmpeg) return;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=500',
    '-t', '90', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '25', '-c:a', 'aac', '-f', 'mpegts', TS]);
  const data = fs.readFileSync(TS);
  rate = data.length / 90; // byte per sekund
  srv = http.createServer((q, r) => {
    if (q.url === '/hook') { q.resume(); r.end('ok'); return; }
    if (!q.url.startsWith('/ch')) { r.writeHead(404); r.end(); return; }
    if (Date.now() < downUntil) { r.writeHead(503); r.end(); return; }
    r.writeHead(200, { 'Content-Type': 'video/mp2t' });
    open.add(r);
    // Två sekunder direkt (som en källas buffert), sedan i realtid
    let pos = Math.min(data.length, Math.round(rate * 2));
    r.write(data.subarray(0, pos));
    const t = setInterval(() => {
      if (r.destroyed || pos >= data.length) { clearInterval(t); timers.delete(t); if (!r.destroyed) r.end(); return; }
      const n = Math.round(rate / 10);
      r.write(data.subarray(pos, pos + n)); pos += n;
    }, 100);
    timers.add(t);
    r.on('close', () => { clearInterval(t); timers.delete(t); open.delete(r); });
  }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  await dvr.shutdown(3000);
  for (const t of timers) clearInterval(t);
  for (const r of open) try { r.destroy(); } catch {}
  srv?.close();
  fs.rmSync(ROOT, { recursive: true, force: true });
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const breakFor = (ms) => { downUntil = Date.now() + ms; for (const r of [...open]) try { r.destroy(); } catch {} };
const duration = (f) => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();
let tunerN = 0;
function channel(runSql = run) {
  // Listan på samma värd som strömmarna: administratörens adress är betrodd (strömvakten, iptv/net.js)
  const tid = Number(runSql("INSERT INTO tuners(kind,name,url,tuner_count) VALUES('m3u',?,?,1)", 'Källa ' + (++tunerN), `${base}/list${tunerN}.m3u`).lastInsertRowid);
  return Number(runSql('INSERT INTO channels(tuner_id,name,stream_url) VALUES(?,?,?)', tid, 'Kanal ' + tunerN, `${base}/ch${tunerN}`).lastInsertRowid);
}

test('det som saknas: uppehåll mellan delarna och slutet om tiden tog slut, korta återanslutningar räknas inte', () => {
  const p = [{ f: 'a', from: 0, to: 100 }, { f: 'b', from: 103, to: 200 }, { f: 'c', from: 260, to: 300 }];
  assert.equal(dvr.gapOf(p), 60, '3 s återanslutning räknas inte, 60 s gör det');
  assert.equal(dvr.gapOf(p, 420), 180, 'tog slut 2 min före programmets slut');
  assert.equal(dvr.gapOf(p.slice(0, 1), 102), 0);
  assert.equal(dvr.gapText(60), 'Avbruten 1 min – resten är inspelad');
  assert.equal(dvr.gapText(10), 'Avbruten 1 min – resten är inspelad', 'under en minut avrundas uppåt till 1');
  assert.equal(dvr.gapText(185), 'Avbruten 3 min – resten är inspelad');
  // En äldre rad utan delar men med en TS-fil (från en version före delarna) räknas som en del
  assert.deepEqual(dvr.partsOf({ file: '/r/.x.ts', start: 5, parts: null }), [{ f: '/r/.x.ts', from: 5, to: null }]);
  assert.deepEqual(dvr.partsOf({ file: '/r/x.mp4', parts: 'trasig' }), []);
});

test('början som saknas: första delen efter programmets start räknas, en start i tid eller i utfyllnaden ger 0', () => {
  const late = [{ f: 'a', from: 190, to: 600 }];
  assert.equal(dvr.lateOf(late, 100), 90, 'började 90 s efter programmets start');
  assert.equal(dvr.gapOf(late, null, 100), 90);
  assert.equal(dvr.gapOf(late, 660, 100), 150, 'början och slutet');
  assert.equal(dvr.gapOf([{ f: 'a', from: 106, to: 600 }], null, 100), 0, 'inom kontrollens intervall (var 5:e sekund) är i tid');
  assert.equal(dvr.gapOf([{ f: 'a', from: 40, to: 600 }], null, 100), 0, 'startade i utfyllnaden före programmet');
  assert.equal(dvr.gapOf(late), 0, 'utan programmets start som förut');
  assert.equal(dvr.gapText(90, 90), 'Började 2 min för sent – resten är inspelad');
  assert.equal(dvr.gapText(90 + 180, 90), 'Började 2 min för sent och avbröts 3 min – resten är inspelad');
  assert.equal(dvr.gapText(180, 0), 'Avbruten 3 min – resten är inspelad', 'utan sen start som förut');
});

test('inspelningen startar efter programmets början: listan och notisen säger att början saknas', { skip: !hasFfmpeg, timeout: 90000 }, async (t) => {
  setSetting('notify_kind', 'webhook'); setSetting('notify_url', base + '/hook'); setSetting('notify_events', 'dvr');
  const ch = channel();
  // Programmet började för 70 s sedan (tunern var upptagen eller servern avstängd) – inspelningen startar nu
  const id = dvr.scheduleManual({ channelId: ch, start: now() - 70, stop: now() + 8, title: 'Sent', format: 'ts' }, { id: 1 });
  let r;
  for (let i = 0; i < 60; i++) { await sleep(1000); r = get('SELECT * FROM recordings WHERE id=?', id); if (['done', 'failed'].includes(r.status)) break; }
  assert.equal(r.status, 'done', r.error || '');
  t.diagnostic(`saknas ${r.gap} s, varav ${r.gap_start} s i början: ${r.error}`);
  assert.ok(r.gap_start >= 65 && r.gap_start <= 80, `början som saknas (${r.gap_start} s)`);
  assert.ok(r.gap >= r.gap_start);
  assert.match(r.error || '', /^Började 1 min för sent/, 'listan säger att början saknas');
  const n = notify.sent.filter(x => x.event === 'dvr').pop();
  assert.match(n?.title || '', /Inspelningen började 1 min för sent/);
  assert.match(n.message, /början saknas/);
  assert.doesNotMatch(n.title, /klar/);
  dvr.removeRecording(id);
  setSetting('notify_kind', 'none');
});

test('borttagen inspelning: en avbruten ihopläggnings dolda .hel.ts och .delar.txt tas bort med delarna', () => {
  const dir = path.join(process.env.DVR_DIR, 'Rester');
  fs.mkdirSync(dir, { recursive: true });
  const f = (n) => path.join(dir, n);
  for (const n of ['.Rester.ts', '.Rester.del2.ts', '.Rester.hel.ts', '.Rester.delar.txt']) fs.writeFileSync(f(n), 'x');
  const parts = [{ f: f('.Rester.ts'), from: 1, to: 2 }, { f: f('.Rester.del2.ts'), from: 3, to: 4 }];
  const id = Number(run("INSERT INTO recordings(title,start,stop,status,file,parts,created) VALUES('Rester',1,4,'processing',?,?,0)", parts[0].f, JSON.stringify(parts)).lastInsertRowid);
  dvr.removeRecording(id);
  assert.deepEqual(fs.existsSync(dir) ? fs.readdirSync(dir) : [], [], 'inget ligger kvar');
});

test('strömmen bryts mitt i: inspelningen fortsätter efteråt, blir en fil och notisen säger att en bit saknas', { skip: !hasFfmpeg, timeout: 150000 }, async (t) => {
  setSetting('notify_kind', 'webhook'); setSetting('notify_url', base + '/hook'); setSetting('notify_events', 'dvr');
  const ch = channel();
  const id = dvr.scheduleManual({ channelId: ch, start: now() - 1, stop: now() + 24, title: 'Avbrottet' }, { id: 1 });
  let r;
  for (let i = 0; i < 40; i++) { await sleep(250); r = get('SELECT * FROM recordings WHERE id=?', id); if (r.status === 'recording') break; }
  assert.equal(r.status, 'recording');
  await sleep(5000);
  const before = fs.statSync(r.file).size;
  breakFor(8000); // källan borta i 8 s – längre än ffmpegs egna återanslutning (5 s)
  for (let i = 0; i < 120; i++) { await sleep(1000); r = get('SELECT * FROM recordings WHERE id=?', id); if (['done', 'failed'].includes(r.status)) break; }
  assert.equal(r.status, 'done', r.error || '');
  assert.ok(fs.existsSync(r.file) && r.file.endsWith('.mp4'), r.file);
  // Före avbrottet fanns högst ~7 s (2 s buffert + 5 s); efter ska resten av programmet vara med
  const d = duration(r.file);
  t.diagnostic(`längd ${d.toFixed(1)} s av 24, saknas enligt servern ${r.gap} s, ${before} byte före avbrottet`);
  assert.ok(d >= 11, `inspelningen täcker tiden efter avbrottet (${d.toFixed(1)} s, ${before} byte före)`);
  assert.ok(d <= 26, `inte dubbelt (${d.toFixed(1)} s)`);
  assert.deepEqual(fs.readdirSync(path.dirname(r.file)).filter(f => f.endsWith('.ts')), [], 'delarna är ihoplagda och borttagna');
  assert.match(r.error || '', /avbruten/i, 'listan säger att en bit saknas');
  const n = notify.sent.filter(x => x.event === 'dvr').pop();
  assert.ok(n, 'en notis skickades');
  assert.match(n.title, /Inspelningen blev avbruten \d+ min/);
  assert.doesNotMatch(n.title, /klar/);
  dvr.removeRecording(id);
  assert.ok(!fs.existsSync(r.file));
  setSetting('notify_kind', 'none');
});

test('servern startas om mitt i en inspelning: den fortsätter efter omstarten och blir en fil', { skip: !hasFfmpeg, timeout: 150000 }, async (t) => {
  // Två riktiga serverprocesser efter varandra på samma databas: den första stängs (som vid en uppdatering), den andra startar
  const env = { ...process.env, ...envFor('b') };
  fs.mkdirSync(env.CONFIG_DIR, { recursive: true });
  const node = (code) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { env, cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('close', (c) => c === 0 ? resolve(out) : reject(new Error(`kod ${c}: ${err.slice(-1500)}`)));
  });
  const first = `
    const { run, get, now, setSetting } = await import('./server/db.js');
    const dvr = await import('./server/dvr.js');
    run("INSERT INTO users(id,name,pass,is_admin,created) VALUES(1,'anna','x',1,0)");
    setSetting('dvr_pad_before', '0'); setSetting('dvr_pad_after', '0');
    const tid = Number(run("INSERT INTO tuners(kind,name,url,tuner_count) VALUES('m3u','K',?,1)", ${JSON.stringify(base + '/listb.m3u')}).lastInsertRowid);
    const ch = Number(run('INSERT INTO channels(tuner_id,name,stream_url) VALUES(?,?,?)', tid, 'Kanal B', ${JSON.stringify(base + '/chb')}).lastInsertRowid);
    const id = dvr.scheduleManual({ channelId: ch, start: now() - 1, stop: now() + 26, title: 'Omstarten' }, { id: 1 });
    let r;
    for (let i = 0; i < 80; i++) { await new Promise(s => setTimeout(s, 250)); r = get('SELECT * FROM recordings WHERE id=?', id); if (r.status === 'recording') break; }
    await new Promise(s => setTimeout(s, 5000));
    await dvr.shutdown(3000);
    console.log(JSON.stringify(get('SELECT status, file, error FROM recordings WHERE id=?', id)));
    process.exit(0);`;
  const second = `
    const { get, setSetting } = await import('./server/db.js');
    setSetting('notify_kind', 'webhook'); setSetting('notify_url', ${JSON.stringify(base + '/hook')}); setSetting('notify_events', 'dvr');
    const dvr = await import('./server/dvr.js');
    const notify = await import('./server/notify.js');
    let r;
    for (let i = 0; i < 120; i++) { await new Promise(s => setTimeout(s, 1000)); r = get('SELECT * FROM recordings WHERE title=?', 'Omstarten'); if (['done', 'failed'].includes(r.status)) break; }
    const left = r.file ? (await import('node:fs')).readdirSync((await import('node:path')).dirname(r.file)) : [];
    console.log(JSON.stringify({ r, left, sent: notify.sent }));
    await dvr.shutdown(3000);
    process.exit(0);`;
  const a = JSON.parse((await node(first)).trim().split('\n').pop());
  assert.equal(a.status, 'recording', 'servern stängdes medan den spelade in: ' + (a.error || ''));
  const { r, left, sent } = JSON.parse((await node(second)).trim().split('\n').pop());
  assert.equal(r.status, 'done', r.error || '');
  const d = duration(r.file);
  t.diagnostic(`längd ${d.toFixed(1)} s av 26, saknas enligt servern ${r.gap} s`);
  // Före omstarten ~7 s; programmet är 26 s, omstarten tar några sekunder
  assert.ok(d >= 14, `inspelningen fortsatte efter omstarten (${d.toFixed(1)} s)`);
  assert.deepEqual(left.filter(f => f.endsWith('.ts')), [], 'delarna är ihoplagda');
  assert.match(r.error || '', /avbruten/i);
  assert.match(sent.filter(x => x.event === 'dvr').pop()?.title || '', /Inspelningen blev avbruten \d+ min/);
});

// Två kanaler på samma källa med en tuner: en som fungerar och en trasig (404)
function sharedTuner() {
  const tid = Number(run("INSERT INTO tuners(kind,name,url,tuner_count) VALUES('m3u',?,?,1)", 'Delad ' + (++tunerN), `${base}/list${tunerN}.m3u`).lastInsertRowid);
  const ok = Number(run('INSERT INTO channels(tuner_id,name,stream_url) VALUES(?,?,?)', tid, 'Hel ' + tunerN, `${base}/ch-hel${tunerN}`).lastInsertRowid);
  const bad = Number(run('INSERT INTO channels(tuner_id,name,stream_url) VALUES(?,?,?)', tid, 'Trasig ' + tunerN, `${base}/trasig${tunerN}`).lastInsertRowid);
  return { ok, bad };
}

test('efter en omstart får inspelningen som pågick tunern före en schemalagd som väntade på den', { skip: !hasFfmpeg, timeout: 60000 }, async () => {
  const { ok, bad } = sharedTuner(), t0 = now();
  // Som efter en omstart: A spelade in (ingen ffmpeg nu), C var planerad som missad och väntade på tunern
  const ins = (ch, title, status, error) => Number(run('INSERT INTO recordings(channel_id,channel_name,title,start,stop,priority,status,error,created) VALUES(?,?,?,?,?,0,?,?,?)',
    ch, title, title, t0 - 5, t0 + 20, status, error, t0).lastInsertRowid);
  const a = ins(ok, 'Pågick', 'recording', 'Fortsätter efter omstart');
  const c = ins(bad, 'Väntade', 'scheduled', 'Väntar på ledig tuner');
  let ra, rc;
  for (let i = 0; i < 40; i++) { await sleep(250); ra = get('SELECT * FROM recordings WHERE id=?', a); if (ra.status === 'recording' && ra.file) break; }
  await sleep(2000);
  ra = get('SELECT * FROM recordings WHERE id=?', a); rc = get('SELECT * FROM recordings WHERE id=?', c);
  assert.equal(ra.status, 'recording'); assert.ok(ra.file, 'A fortsätter med tunern');
  assert.notEqual(ra.error, 'Väntar på ledig tuner', ra.error || '');
  assert.equal(rc.status, 'scheduled'); assert.equal(rc.error, 'Väntar på ledig tuner', 'C väntar fortfarande');
  dvr.removeRecording(a); dvr.removeRecording(c);
});

test('en trasig kanal släpper tunern mellan försöken, och felet säger varför (inte "tom fil")', { skip: !hasFfmpeg, timeout: 120000 }, async () => {
  setSetting('notify_kind', 'webhook'); setSetting('notify_url', base + '/hook'); setSetting('notify_events', 'dvr');
  const { ok, bad } = sharedTuner();
  const b = dvr.scheduleManual({ channelId: bad, start: now() - 2, stop: now() + 22, title: 'Trasigt program', format: 'ts' }, { id: 1 });
  const d = dvr.scheduleManual({ channelId: ok, start: now() - 1, stop: now() + 12, title: 'Helt program', format: 'ts' }, { id: 1 });
  let rd;
  for (let i = 0; i < 60; i++) { await sleep(250); rd = get('SELECT * FROM recordings WHERE id=?', d); if (rd.status === 'recording' && rd.file) break; }
  assert.equal(rd.status, 'recording', 'den fungerande kanalen fick tunern: ' + (rd.error || ''));
  let rb;
  for (let i = 0; i < 90; i++) { await sleep(1000); rb = get('SELECT * FROM recordings WHERE id=?', b); if (['done', 'failed'].includes(rb.status)) break; }
  assert.equal(rb.status, 'failed');
  assert.match(rb.error || '', /finns inte hos leverantören \(404\)/, rb.error || '');
  const n = notify.sent.filter(x => x.event === 'dvr' && /Trasigt program/.test(x.message)).pop();
  assert.ok(n, 'notis om den trasiga');
  assert.doesNotMatch(n.message, /tom fil|Avbröts av omstart/); assert.match(n.message, /404/);
  for (let i = 0; i < 60; i++) { rd = get('SELECT * FROM recordings WHERE id=?', d); if (['done', 'failed'].includes(rd.status)) break; await sleep(1000); }
  assert.equal(rd.status, 'done', rd.error || '');
  dvr.removeRecording(b); dvr.removeRecording(d);
  setSetting('notify_kind', 'none');
});

test('strömfelet ur radens error används när inget kom med', () => {
  assert.equal(dvr.streamErrOf('Strömmen bröts – försöker igen (Kanalen finns inte hos leverantören (404). Uppdatera kanallistan eller kontrollera adressen.)'),
    'Kanalen finns inte hos leverantören (404). Uppdatera kanallistan eller kontrollera adressen.');
  assert.equal(dvr.streamErrOf('Väntar på ledig tuner'), null);
  assert.equal(dvr.streamErrOf(null), null);
});
