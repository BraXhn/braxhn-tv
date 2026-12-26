// Avstängningen (SIGTERM från docker stop) städar omkodningarnas mappar. Sessionsmapparna döps om till *.gone-* och
// raderas i bakgrunden (stream.js rmLater) – men servern avslutades innan raderingen var klar, så mapparna låg kvar.
// Nu tas de bort före process.exit (removeGone), och vid start töms omkodningsmappen som förut.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tmpDir } from './helpers/tmp.js';
import { freePort } from './helpers/port.js';

const REPO = path.join(import.meta.dirname, '..');
const ROOT = tmpDir('bxtv-stopp-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.WATCH_FILES = '0';
process.env.HEALTH = '0';
process.env.TRANSCODE_PROBE = '0';
const kids = new Set();
after(() => { for (const k of kids) { try { process.kill(k.pid, 'SIGKILL'); } catch {} } });

/** En mapp med n segment, som en omkodning */
function sessionDir(dir, n = 20) {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, `seg_${String(i).padStart(5, '0')}.ts`), Buffer.alloc(1000));
  return dir;
}

test('removeGone: tar bort *.gone-* men inget annat, och håller sig inom tiden', async () => {
  const { removeGone } = await import('../server/stream.js');
  const dir = path.join(ROOT, 'tc-prov');
  sessionDir(path.join(dir, '1-2-abc.gone-a1b2c3'));
  sessionDir(path.join(dir, '1-3-abc.gone-0f0f0f'));
  sessionDir(path.join(dir, '1-4-abc')); // en pågående session
  fs.writeFileSync(path.join(dir, 'gone-inte.txt'), 'x');
  assert.equal(removeGone(1500, dir), 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['1-4-abc', 'gone-inte.txt']);
  // Ingen tid kvar: inget tas bort, och antalet som blev kvar rapporteras
  sessionDir(path.join(dir, '1-5-abc.gone-123456'));
  assert.equal(removeGone(-1, dir), 1);
  assert.ok(fs.existsSync(path.join(dir, '1-5-abc.gone-123456')));
  assert.equal(removeGone(1500, path.join(ROOT, 'finns-inte')), 0, 'saknad mapp är inget fel');
});

test('servern städar *.gone-* vid start och vid SIGTERM', async () => {
  const PORT = await freePort();
  const cfg = path.join(ROOT, 'srv'), tc = path.join(ROOT, 'srv-tc');
  // Rester från en tidigare körning: tas bort vid start
  sessionDir(path.join(tc, '9-9-gammal.gone-abcdef'));
  const p = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], { cwd: REPO,
    env: { ...process.env, CONFIG_DIR: cfg, TRANSCODE_DIR: tc, PORT: String(PORT), HTTPS_PORT: String(PORT + 1), NODE_TEST_CONTEXT: '', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'] });
  kids.add(p); p.out = '';
  p.stdout.on('data', d => { p.out += d; }); p.stderr.on('data', d => { p.out += d; });
  const done = new Promise(r => p.on('exit', (code) => { kids.delete(p); r(code); }));
  for (let i = 0; i < 300 && !/lyssnar på port/.test(p.out); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(p.out, /lyssnar på port/);
  assert.ok(!fs.existsSync(path.join(tc, '9-9-gammal.gone-abcdef')), 'rester från förra körningen togs bort vid start');
  // Mappar som en omkodning döpt om strax före avstängningen (raderingen i bakgrunden hinner inte)
  for (let i = 0; i < 5; i++) sessionDir(path.join(tc, `1-${i}-x.gone-00000${i}`), 200);
  p.kill('SIGTERM');
  assert.equal(await done, 0, p.out);
  assert.match(p.out, /\[stopp\] klart/);
  assert.deepEqual(fs.readdirSync(tc).filter(f => f.includes('.gone-')), [], 'inga *.gone-* kvar efter avstängningen');
});
