// Åttonde granskningen: inloggning och profiler.
// 1. En vuxen profil utan administratörsrätt kan inte byta till hushållets administratör utan PIN eller lösenord.
// 2. Klientadressen: ett hopp som inte går att tolka räknas aldrig som hemnätet.
// Körs i samma process; kräver inte ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-sec8-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.MEDIA_ROOT = path.join(ROOT, 'media');
process.env.WATCH_FILES = '0';
process.env.DLNA = '0';
fs.mkdirSync(process.env.MEDIA_ROOT, { recursive: true });
const D = await import('../server/db.js');
const auth = await import('../server/auth.js');
const app = await import('../server/app.js');

const srv = http.createServer(app.handle);
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const B = `http://127.0.0.1:${srv.address().port}`;
after(() => { srv.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

const PW = 'Testlösen-2026!';
const ROOT_ID = Number(D.run('INSERT INTO users(name,pass,is_admin,created,remote_allowed) VALUES(?,?,1,0,1)', 'pappa', await auth.hashPw(PW)).lastInsertRowid);
const ADULT = Number(D.run("INSERT INTO users(name,pass,is_admin,created,parent_id,remote_allowed) VALUES('tonåring','x',0,0,?,1)", ROOT_ID).lastInsertRowid);

async function req(p, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}

test('profilbyte: en vuxen profil blir inte administratör utan huvudkontots lösenord', async () => {
  const sw = (token, body) => req('/api/profiles/switch', { method: 'POST', token, body, headers: { 'x-forwarded-for': '192.168.60.5' } });
  const t = auth.createSession(ADULT, 'app');
  const r1 = await sw(t, { id: ROOT_ID });
  assert.equal(r1.status, 401);
  assert.equal(r1.data.needPassword, true);
  assert.equal(r1.data.token, undefined);
  assert.equal((await sw(t, { id: ROOT_ID, password: 'fel' })).status, 401);
  const ok = await sw(t, { id: ROOT_ID, password: PW });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.is_admin, 1);
  // Åt andra hållet (administratören till en vanlig profil) behövs inget
  assert.equal((await sw(ok.data.token, { id: ADULT })).status, 200);
});

test('klientadress: "unknown" i X-Forwarded-For från en proxy i hemnätet räknas inte som hemma', async () => {
  const util = await import('../server/util.js');
  const r = (xff) => ({ socket: { remoteAddress: '172.17.0.2' }, headers: { 'x-forwarded-for': xff } });
  assert.equal(util.isLocalReq(r('unknown')), false);
  assert.equal(util.isLocalReq(r('192.168.1.4')), true);
});
