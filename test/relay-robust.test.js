// Reläet står öppet mot internet: varken en fientlig parad hemserver, ett trasigt bevis eller någon som tömmer utmaningarna
// får stoppa det för de andra hemservrarna. Riktiga reläet som egen process.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './helpers/port.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-relarob-'));
const ID = 'elak123456', SECRET = crypto.randomBytes(32);
let p, R, PORT, dead = false;
before(async () => {
  PORT = await freePort(); R = `http://127.0.0.1:${PORT}`;
  fs.writeFileSync(path.join(DIR, 'relay.json'), JSON.stringify({ servers: [{ id: ID, name: 'Elak', secret: SECRET.toString('base64url'), hosts: ['evil.test'] }] }));
  p = spawn(process.execPath, [fileURLToPath(new URL('../relay/server.js', import.meta.url))], { env: { ...process.env, RELAY_PORT: PORT, RELAY_BIND: '127.0.0.1', RELAY_DATA_DIR: DIR, RELAY_ADMIN_TOKEN: 'x'.repeat(20) }, stdio: ['ignore', 'pipe', 'inherit'] });
  p.on('exit', () => { dead = true; });
  await new Promise((ok) => p.stdout.on('data', d => /lyssnar/.test(d) && ok()));
});
after(() => { p.kill(); fs.rmSync(DIR, { recursive: true, force: true }); });

const mac = (m) => crypto.createHmac('sha256', SECRET).update(m).digest('hex');
const ask = (path_, headers = {}) => new Promise((ok, no) => http.get({ port: PORT, host: '127.0.0.1', path: path_, headers, agent: false }, (x) => {
  let b = ''; x.on('data', d => { b += d; }); x.on('end', () => ok({ status: x.statusCode, body: b }));
}).on('error', no));
const CN = 'a'.repeat(32);
const challenge = async (ip = '203.0.113.5') => JSON.parse((await ask(`/_relay/challenge?server=${ID}`, { 'x-forwarded-for': ip })).body).nonce;
function tunnel(nonce, proof, onUp) {
  return new Promise((ok) => {
    const r = http.request(R + '/_relay/tunnel', { headers: { Connection: 'Upgrade', Upgrade: 'braxhn-relay/1', 'X-BraXhn-Server': ID, 'X-BraXhn-Nonce': nonce, 'X-BraXhn-Cnonce': CN, 'X-BraXhn-Proof': proof, 'X-Forwarded-For': '203.0.113.5' } });
    r.on('error', () => ok(0)); r.on('response', x => { x.resume(); ok(x.statusCode); });
    r.on('upgrade', (x, s, h) => { if (h.length) s.unshift(h); s.on('error', () => {}); onUp?.(s); ok(101); });
    r.end();
  });
}

test('ett bevis med tecken utanför ASCII nekas utan att reläet kraschar', async () => {
  assert.equal(await tunnel(await challenge(), '\u00e5'.repeat(64)), 401);
  assert.equal(dead, false);
});

test('ogiltiga svar från en hemserver blir ett felmeddelande', async () => {
  for (const raw of ['HTTP/1.1 000 X\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 099 X\r\nContent-Length: 0\r\n\r\n', 'HTTP/1.1 200 a\x01b\r\nContent-Length: 0\r\n\r\n']) {
    const h2 = http2.createServer(); let sock;
    h2.on('sessionError', () => {});
    h2.on('stream', (st) => { st.respond({ ':status': 200 }); st.on('error', () => {}); st.write(Buffer.from(raw, 'latin1')); });
    const nonce = await challenge();
    assert.equal(await tunnel(nonce, mac(`tunnel|${ID}|${nonce}|${CN}`), (s) => { sock = s; h2.emit('connection', s); }), 101);
    await new Promise(r => setTimeout(r, 200));
    assert.equal((await ask('/', { host: 'evil.test' })).status, 502, JSON.stringify(raw));
    assert.equal(dead, false);
    sock.destroy();
  }
});

test('en utmaning gäller en gång och bara för sin server', async () => {
  const n = await challenge(), proof = mac(`tunnel|${ID}|${n}|${CN}`);
  let s; assert.equal(await tunnel(n, proof, (x) => { s = x; }), 101); s.destroy();
  assert.equal(await tunnel(n, proof), 401);
  const other = JSON.parse((await ask('/_relay/challenge?server=annan', { 'x-forwarded-for': '203.0.113.5' })).body).nonce;
  assert.equal(await tunnel(other, mac(`tunnel|${ID}|${other}|${CN}`)), 401);
});

test('många utmaningar från ett IPv6-nät stoppar inte andra hemservrar', async () => {
  const count = {};
  for (let i = 0; i < 300; i += 50) for (const r of await Promise.all(Array.from({ length: 50 }, (_, k) => ask('/_relay/challenge?server=x', { 'x-forwarded-for': `2001:db8:1:1::${(i + k + 1).toString(16)}` })))) count[r.status] = (count[r.status] || 0) + 1;
  assert.ok(count[200] <= 60, `hela /64-nätet delar gräns: ${JSON.stringify(count)}`);
  assert.equal((await ask('/_relay/challenge?server=x', { 'x-forwarded-for': '203.0.113.9' })).status, 200);
  assert.equal((await ask('/_relay/challenge?server=x', { 'x-forwarded-for': '2001:db8:1:2::1' })).status, 200, 'ett annat nät har sin egen gräns');
});
