// DVR-listan på profilens språk: felen (recordings.error, sparas på svenska i server/dvr.js) och planeringens text
// (planText, dvrplan.js outcomeText) översätts när listan skickas (dvr.listIn, GET /api/dvr). Gamla rader med svensk
// text översätts på samma sätt, och okänd text (ffmpegs egna fel) lämnas som den är. Behöver inte ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dvrsprak-'));
const CONFIG = path.join(ROOT, 'config'), MEDIA = path.join(ROOT, 'media');
process.env.CONFIG_DIR = path.join(ROOT, 'inproc');
process.env.DVR_DIR = path.join(ROOT, 'rec');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const dvr = await import('../server/dvr.js');
const { outcomeText } = await import('../server/dvrplan.js');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv, tok = '';

const req = async (p, { method = 'GET', body, headers = {} } = {}) => {
  const h = { ...headers, ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(body ? { 'content-type': 'application/json' } : {}) };
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json() };
};
before(async () => {
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1),
      DVR_DIR: path.join(ROOT, 'rec2'), TMDB_API_KEY: '', WATCH_FILES: '0', DLNA: '0', BOOK_METADATA: '0' },
    cwd: path.join(import.meta.dirname, '..'), stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  tok = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true } })).data.token;
});
after(async () => { srv?.kill(); await dvr.shutdown(1000); fs.rmSync(ROOT, { recursive: true, force: true }); });

const ERRORS = {
  [dvr.gapText(185)]: 'Interrupted for 3 min – the rest is recorded',
  [dvr.gapText(90, 90)]: 'Started 2 min late – the rest is recorded',
  [dvr.gapText(270, 90)]: 'Started 2 min late and was interrupted for 3 min – the rest is recorded',
  'Avbröts av omstart': 'Interrupted by a restart',
  'Kanalen finns inte längre': 'The channel no longer exists',
  'Väntar på ledig tuner': 'Waiting for a free tuner',
  'Ingen ledig tuner': 'No free tuner',
  'Missades (servern var avstängd)': 'Missed (the server was off)',
  'Fortsätter efter omstart': 'Continuing after restart',
  'Strömmen bröts – försöker igen (Connection refused)': 'The stream was lost – trying again (Connection refused)',
  'Avbröts för Rapport (högre prioritet) – det inspelade sparas': 'Stopped for Rapport (higher priority) – what was recorded is kept',
  [`${dvr.gapText(185)}. Kunde inte göra MP4: Invalid data found`]: 'Interrupted for 3 min – the rest is recorded. Could not make MP4: Invalid data found',
  'Kunde inte göra MKV: okänt fel': 'Could not make MKV: okänt fel',
  'Invalid data found when processing input': 'Invalid data found when processing input'
};

test('listIn: felen och planeringens text på engelska, svenska och null orörda', () => {
  const l = { scheduled: [{ id: 1, plan: 'late', planText: outcomeText('late'), error: 'Väntar på ledig tuner' }, { id: 2, plan: 'ok', planText: null, error: null }],
    done: Object.keys(ERRORS).map((error, i) => ({ id: 10 + i, error })), rules: [], conflicts: 1 };
  const en = dvr.listIn('en', l);
  assert.equal(en.scheduled[0].planText, 'starts late – all tuners are busy when it should start');
  assert.equal(en.scheduled[0].error, 'Waiting for a free tuner');
  assert.equal(en.scheduled[1].planText, null);
  assert.equal(en.scheduled[1].error, null);
  assert.deepEqual(en.done.map(r => r.error), Object.values(ERRORS));
  assert.equal(dvr.listIn('sv', l), l, 'svenska som förut');
  for (const o of ['late', 'cut', 'missed']) assert.notEqual(dvr.listIn('en', { scheduled: [{ planText: outcomeText(o) }], done: [] }).scheduled[0].planText, outcomeText(o), o);
});

test('GET /api/dvr: en profil med engelska får felen på engelska, en svensk profil på svenska', async () => {
  const T = Math.floor(Date.now() / 1000);
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  db.prepare("INSERT INTO recordings(id,title,start,stop,status,error,created) VALUES(1,'Avbruten',?,?,'done',?,0),(2,'Omstart',?,?,'failed','Avbröts av omstart',0)")
    .run(T - 7200, T - 3600, dvr.gapText(90, 90), T - 7200, T - 3600);
  const errs = async (headers) => Object.fromEntries((await req('/api/dvr', { headers })).data.done.map(r => [r.id, r.error]));
  db.exec("UPDATE users SET lang='sv'");
  assert.deepEqual(await errs(), { 1: 'Började 2 min för sent – resten är inspelad', 2: 'Avbröts av omstart' });
  db.exec("UPDATE users SET lang='en'");
  assert.deepEqual(await errs(), { 1: 'Started 2 min late – the rest is recorded', 2: 'Interrupted by a restart' });
  db.close();
});
