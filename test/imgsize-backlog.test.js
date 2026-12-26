// Bildvarianter för stora sidor: när fler nya affischer efterfrågas än kön rymmer (imgsize.js MAX_WAITING, 300) fick de
// övriga originalet och glömdes bort – varianten gjordes först när någon öppnade sidan igen, och då samma sak. Nu
// sparas de i en lista (backlog) och görs en åt gången när kön är tom. Kön är kortad till 2 här (IMG_MAX_WAITING).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tmpDir } from './helpers/tmp.js';

const ROOT = tmpDir('bxtv-imgbacklog-');
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.IMG_MAX_WAITING = '2';
const m = await import('../server/imgsize.js');

test('alla varianter blir klara även när fler efterfrågas än kön rymmer', async () => {
  const dir = path.join(process.env.CONFIG_DIR, 'images');
  const one = path.join(dir, 'mall.jpg');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=500x750', '-frames:v', '1', one]);
  const srcs = Array.from({ length: 12 }, (_, i) => { const f = path.join(dir, `${i}-poster.jpg`); fs.copyFileSync(one, f); return f; });
  // Som en sida med många nya affischer: ingen väntar, alla får originalet direkt
  const first = await Promise.all(srcs.map(f => m.sizedFile(f, '160', 0)));
  assert.ok(first.every((r, i) => r.file === srcs[i] && r.temp), 'originalet tills varianten är klar');
  assert.ok(m.backlogSize() > 0, 'de som inte fick plats i kön väntar i listan');
  for (let i = 0; i < 200 && m.stats.resized + m.stats.failed < srcs.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(m.stats.failed, 0);
  assert.equal(m.stats.resized, srcs.length, 'varje affisch fick sin variant');
  assert.equal(m.backlogSize(), 0);
  // Nästa besök: varianterna direkt
  const again = await Promise.all(srcs.map(f => m.sizedFile(f, '160', 0)));
  assert.ok(again.every((r, i) => r.file !== srcs[i] && !r.temp));
  assert.equal(m.stats.resized, srcs.length, 'inget gjordes två gånger');
});

test('en variant i listan som efterfrågas igen görs i kön, en gång', async () => {
  const dir = path.join(process.env.CONFIG_DIR, 'images');
  const srcs = Array.from({ length: 10 }, (_, i) => { const f = path.join(dir, `${i}-backdrop.jpg`); fs.copyFileSync(path.join(dir, 'mall.jpg'), f); return f; });
  const before = m.stats.resized;
  await Promise.all(srcs.map(f => m.sizedFile(f, '240', 0)));
  assert.ok(m.backlogSize() > 0);
  // Den sista hamnade i listan; när den efterfrågas igen (kön har plats) görs den i kön i stället – aldrig två gånger
  for (let i = 0; i < 200 && m.stats.resized < before + 2; i++) await new Promise(r => setTimeout(r, 20));
  const r = await m.sizedFile(srcs.at(-1), '240', Infinity);
  assert.notEqual(r.file, srcs.at(-1));
  assert.equal(r.temp, false);
  for (let i = 0; i < 200 && m.stats.resized < before + srcs.length; i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(m.stats.resized, before + srcs.length, 'varje variant en gång');
});
