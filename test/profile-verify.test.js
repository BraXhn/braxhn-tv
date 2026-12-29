// Apple TV:s "Vem tittar?" (apps/apple/Shared/ProfileGate.swift): samma profil igen med verify: true kontrollerar PIN
// (POST /api/profiles/switch). Utan verify är ett byte till den egna profilen som förut (ingen PIN).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { freePort } from './helpers/port.js';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-pverify-');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!';
let srv;
async function req(p, { method = 'GET', body, tok } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
before(async () => {
  fs.mkdirSync(path.join(ROOT, 'media'), { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: path.join(ROOT, 'config'), MEDIA_ROOT: path.join(ROOT, 'media'), TRANSCODE_DIR: path.join(ROOT, 'tc'),
      HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', DLNA_IP: '127.0.0.1' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/health'); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
});
after(async () => {
  if (srv && srv.exitCode == null) await new Promise((r) => { srv.once('exit', r); srv.kill(); setTimeout(r, 5000); });
  fs.rmSync(ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('samma profil med verify kräver PIN; fel PIN nekas, rätt PIN ger en ny inloggning', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW } })).status, 200);
  const admin = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true } })).data.token;
  assert.equal((await req('/api/profiles', { method: 'POST', tok: admin, body: { name: 'Vuxen', pin: '4821' } })).status, 200);
  assert.equal((await req('/api/profiles', { method: 'POST', tok: admin, body: { name: 'Barn', maxAge: 7 } })).status, 200);
  const list = (await req('/api/profiles', { tok: admin })).data;
  const vuxen = list.profiles.find(p => p.name === 'Vuxen'), barn = list.profiles.find(p => p.name === 'Barn');
  let s = await req('/api/profiles/switch', { method: 'POST', tok: admin, body: { id: vuxen.id, pin: '4821' } });
  assert.equal(s.status, 200); const tok = s.data.token;

  // Utan verify: den egna profilen som förut
  s = await req('/api/profiles/switch', { method: 'POST', tok, body: { id: vuxen.id } });
  assert.equal(s.status, 200); let cur = s.data.token;
  // Med verify: PIN krävs, fel PIN nekas (och loggar inte ut), rätt PIN ger ny token
  s = await req('/api/profiles/switch', { method: 'POST', tok: cur, body: { id: vuxen.id, verify: true } });
  assert.equal(s.status, 401); assert.equal(s.data.needPin, true);
  s = await req('/api/profiles/switch', { method: 'POST', tok: cur, body: { id: vuxen.id, verify: true, pin: '0000' } });
  assert.equal(s.status, 401); assert.equal(s.data.needPin, true);
  s = await req('/api/profiles/switch', { method: 'POST', tok: cur, body: { id: vuxen.id, verify: true, pin: '4821' } });
  assert.equal(s.status, 200); assert.ok(s.data.token); assert.equal(s.data.user.id, vuxen.id);
  cur = s.data.token;
  // En profil utan PIN: verify ändrar inget
  s = await req('/api/profiles/switch', { method: 'POST', tok: cur, body: { id: barn.id } });
  assert.equal(s.status, 200);
  s = await req('/api/profiles/switch', { method: 'POST', tok: s.data.token, body: { id: barn.id, verify: true } });
  assert.equal(s.status, 200);
});
