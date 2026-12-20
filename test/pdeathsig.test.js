// Omkodningar som blev kvar när servern dog hårt (bot-fel 59): ffmpeg fick förälder 1 och kodade vidare till filmens slut.
// util.js boundToParent startar processen via setpriv --pdeathsig KILL, så kärnan dödar den när servern försvinner.
// Provas med en server-lik förälder (node) som startar ett långt kommando och sedan dödas med SIGKILL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const linux = process.platform === 'linux';
const hasSetpriv = linux && spawnSync('setpriv', ['--pdeathsig', 'KILL', '--', 'true']).status === 0;
const alive = (pid) => { try { process.kill(pid, 0); return !fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]?.startsWith('Z'); } catch { return false; } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Föräldern: importerar util.js, provar setpriv, startar "sleep 60" som omkodningen startas och skriver ut barnets pid
const parentCode = (bound) => `
  const u = await import(${JSON.stringify(path.join(ROOT, 'server/util.js'))});
  ${bound ? "await u.probeParentDeath('sleep', ['0']);" : ''}
  const { spawn } = await import('node:child_process');
  const [cmd, args] = ${bound ? "u.boundToParent('sleep', ['60'])" : "['sleep', ['60']]"};
  const p = spawn(cmd, args, { stdio: 'ignore' });
  console.log(String(p.pid));
  setInterval(() => {}, 1000);
`;
async function childAfterParentKilled(bound) {
  const env = { ...process.env };
  const parent = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', parentCode(bound)], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = await new Promise((ok, no) => { let t = ''; parent.stdout.on('data', (d) => { t += d; if (/\d+\n/.test(t)) ok(+t.trim()); }); parent.on('exit', () => no(new Error('föräldern avslutades'))); });
  assert.ok(alive(pid), 'barnet körs');
  parent.kill('SIGKILL'); // servern dör hårt
  await new Promise(r => parent.once('exit', r));
  for (let i = 0; i < 30 && alive(pid); i++) await sleep(100);
  const still = alive(pid);
  if (still) try { process.kill(pid, 'SIGKILL'); } catch {}
  return still;
}

test('boundToParent: barnet dör när föräldern dödas med SIGKILL', { skip: !hasSetpriv && 'setpriv med --pdeathsig saknas' }, async () => {
  assert.equal(await childAfterParentKilled(true), false, 'barnet dog med föräldern');
  // Kontroll: utan boundToParent blir barnet kvar (det var felet)
  assert.equal(await childAfterParentKilled(false), true, 'utan setpriv lever barnet vidare');
});

test('boundToParent: utan setpriv eller avstängt startas kommandot som det är', async () => {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `
    const u = await import(${JSON.stringify(path.join(ROOT, 'server/util.js'))});
    console.log(JSON.stringify([u.boundToParent('ffmpeg', ['-i', 'x']), await u.probeParentDeath(), u.boundToParent('ffmpeg', ['-i', 'x'])]));
  `], { env: { ...process.env, PDEATHSIG: '0' }, encoding: 'utf8' });
  const [before, ok, after] = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual(before, ['ffmpeg', ['-i', 'x']], 'innan provet');
  assert.equal(ok, false);
  assert.deepEqual(after, ['ffmpeg', ['-i', 'x']]);
});
