// Testerna själva: de ska gå likadant som root lokalt och som vanlig användare i GitHub Actions (där bygget av
// Docker-imagen kör hela sviten före publicering) och aldrig falla av slumpen.
//  - Ingen testfil får använda den riktiga /config: db.js och logs.js vägrar starta utan CONFIG_DIR under node --test.
//  - Testservrar får sina portar från helpers/port.js (kontrollerat lediga, under Linux portintervall för utgående
//    anslutningar) – inte "20000 + slump", som kan krocka med en annan server eller en utgående anslutning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = path.join(import.meta.dirname, '..');
const TESTS = fs.readdirSync(import.meta.dirname).filter(f => f.endsWith('.test.js'));

test('servermoduler vägrar /config under node --test när CONFIG_DIR saknas', () => {
  for (const mod of ['server/db.js', 'server/logs.js', 'server/rescue.js']) {
    const env = { ...process.env, NODE_TEST_CONTEXT: 'child' }; delete env.CONFIG_DIR;
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `await import(${JSON.stringify(path.join(REPO, mod))})`],
      { env, encoding: 'utf8', timeout: 30000 });
    assert.notEqual(r.status, 0, `${mod} startade utan CONFIG_DIR`);
    assert.match(r.stderr, /CONFIG_DIR saknas i testet/, mod);
  }
});

// Utanför node --test: en agent importerade en servermodul utan CONFIG_DIR och uppgraderade den riktiga /config tyst
// (db.js kör migreringarna och sparar app_version vid importen). Nu får bara servern själv /config utan CONFIG_DIR.
// En förladdad vakt kastar om något försöker skapa eller öppna en fil under /config, så testet rör den aldrig.
const GUARD = 'data:text/javascript,' + encodeURIComponent(`import fs from 'node:fs';
  const no = (p) => { if (/^\\/config(\\/|$)/.test(String(p))) throw new Error('RÖR /config: ' + p); };
  for (const k of ['mkdirSync', 'openSync', 'writeFileSync', 'appendFileSync', 'renameSync']) { const f = fs[k]; fs[k] = (p, ...a) => { no(p); return f.call(fs, p, ...a); }; }`);
test('servermoduler vägrar /config utanför servern när CONFIG_DIR saknas (skript, node -e)', () => {
  for (const mod of ['server/db.js', 'server/logs.js', 'server/activity.js', 'server/app.js', 'server/rescue.js']) {
    const env = { ...process.env }; delete env.CONFIG_DIR; delete env.NODE_TEST_CONTEXT;
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', GUARD, '--input-type=module', '-e', `await import(${JSON.stringify(path.join(REPO, mod))})`],
      { env, encoding: 'utf8', timeout: 30000 });
    assert.notEqual(r.status, 0, `${mod} startade utan CONFIG_DIR`);
    assert.doesNotMatch(r.stderr, /RÖR \/config/, `${mod} försökte använda /config`);
    assert.match(r.stderr, /CONFIG_DIR saknas – bara servern/, mod);
  }
});

test('/config utan CONFIG_DIR: bara för server/index.js (Docker sätter CONFIG_DIR, npm start kör index.js)', async () => {
  const { configDir, isServerMain } = await import('../server/configdir.js');
  const idx = path.join(REPO, 'server', 'index.js');
  assert.equal(configDir({}, idx), '/config');
  assert.equal(configDir({}, path.join(REPO, 'server', 'index')), '/config');
  assert.equal(configDir({ CONFIG_DIR: '/data/x' }, undefined), '/data/x');
  assert.equal(configDir({ CONFIG_DIR: '/config' }, path.join(REPO, 'scripts', 'x.mjs')), '/config', 'uttryckligen satt');
  for (const argv1 of [undefined, path.join(REPO, 'server', 'db.js'), path.join(REPO, 'scripts', 'check-syntax.mjs'), '/tmp/index.js'])
    assert.throws(() => configDir({}, argv1), /CONFIG_DIR saknas – bara servern/, String(argv1));
  assert.throws(() => configDir({ NODE_TEST_CONTEXT: 'child' }, idx), /CONFIG_DIR saknas i testet/);
  assert.equal(isServerMain(path.relative(process.cwd(), idx)), true, 'relativ sökväg');
  // Kommandoradsverktyget för återställning (docker exec … node server/restore.js) – bara när det är huvudskriptet
  const tool = path.join(REPO, 'server', 'restore.js');
  assert.equal(configDir({}, tool, { tool }), '/config');
  assert.throws(() => configDir({}, path.join(REPO, 'server', 'db.js'), { tool }), /CONFIG_DIR saknas – bara servern/);
  assert.throws(() => configDir({ NODE_TEST_CONTEXT: 'child' }, tool, { tool }), /CONFIG_DIR saknas i testet/);
  // Det som startar servern: Docker-imagen (ENV CONFIG_DIR=/config, CMD server/index.js) och npm start
  const docker = fs.readFileSync(path.join(REPO, 'Dockerfile'), 'utf8');
  assert.match(docker, /^ENV [^\n]*CONFIG_DIR=\/config/m);
  assert.match(docker, /^CMD \[.*"server\/index\.js"\]/m);
  assert.match(JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).scripts.start, /server\/index\.js$/);
});

test('ingen servermodul har en egen reserv till /config (alla går genom configdir.js)', () => {
  const bad = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    if (e.isDirectory()) walk(f);
    else if (f.endsWith('.js') && !f.endsWith('configdir.js') && /CONFIG_DIR\s*(\|\||\?\?)\s*['"`]\/config/.test(fs.readFileSync(f, 'utf8'))) bad.push(path.relative(REPO, f));
  } };
  walk(path.join(REPO, 'server'));
  assert.deepEqual(bad, [], 'använd configDir() från server/configdir.js');
});

test('testfilerna sätter CONFIG_DIR före dynamisk import av servermoduler som når databasen', () => {
  // Statiska importer körs före all annan kod i filen – de får bara gälla moduler utan databas (rena funktioner)
  const reaches = new Map();
  const dbFree = (f, seen = new Set()) => {
    if (reaches.has(f)) return reaches.get(f);
    if (seen.has(f)) return true;
    seen.add(f);
    if (/server\/(db|logs)\.js$/.test(f)) return false;
    const src = fs.readFileSync(f, 'utf8');
    const ok = [...src.matchAll(/^import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)].every(m => dbFree(path.resolve(path.dirname(f), m[1]), seen));
    reaches.set(f, ok);
    return ok;
  };
  const bad = [];
  for (const t of TESTS) {
    const src = fs.readFileSync(path.join(import.meta.dirname, t), 'utf8');
    for (const m of src.matchAll(/^import\s[^'"]*['"](\.\.\/server\/[^'"]+)['"]/gm)) {
      if (!dbFree(path.resolve(import.meta.dirname, m[1]))) bad.push(`${t}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, [], 'statisk import som laddar databasen före CONFIG_DIR – använd await import() efter process.env.CONFIG_DIR = …');
});

test('ingen top-level await efter första test(): node:test kan då köra after() innan de sista testerna', () => {
  // Hände med "const PORT = await freePort()" mitt i search.test.js: after() stoppade inte servern (den fanns inte
  // än), servern startades sedan av nästa test och testfilen avslutades aldrig.
  const bad = [];
  for (const t of TESTS) {
    const src = fs.readFileSync(path.join(import.meta.dirname, t), 'utf8'), lines = src.split('\n');
    // test( eller ett eget alias (const t = (name, fn) => test(…))
    const names = ['test', ...[...src.matchAll(/^const (\w+) = \([^)]*\) => test\(/gm)].map(m => m[1])];
    const first = lines.findIndex(l => new RegExp(`^(${names.join('|')})\\(\\s*['"\`]`).test(l));
    if (first < 0) continue;
    lines.forEach((l, i) => { if (i > first && /^(const|let|var|await)\b/.test(l) && /\bawait\b/.test(l) && !/\basync\b/.test(l)) bad.push(`${t}:${i + 1}`); });
  }
  assert.deepEqual(bad, [], 'flytta raden före första test()');
});

test('testservrarnas portar kommer från helpers/port.js', () => {
  const bad = TESTS.filter(t => /\b(PORT|port)\s*=\s*\d+\s*\+\s*Math\.floor\(Math\.random\(\)/.test(fs.readFileSync(path.join(import.meta.dirname, t), 'utf8')));
  assert.deepEqual(bad, [], 'slumpad port – använd freePort() från ./helpers/port.js');
});

test('syntaxkontrollen tar med Pi-agentens inställningssida och alla stilmallar', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-syntax-'));
  try {
    const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
    const check = () => spawnSync(process.execPath, [path.join(REPO, 'scripts', 'check-syntax.mjs')], { cwd: dir, encoding: 'utf8', timeout: 30000 });
    put('web/style.css', 'a { color: red }\n');
    put('apps/pi/agent/setup.js', 'const a = 1;\n');
    put('apps/pi/agent/setup.css', 'b { color: blue }\n');
    put('web/vendor/lib.js', 'trasig (');
    let r = check();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Syntax OK \(3 filer\)/, 'vendor räknas inte');
    put('apps/pi/agent/setup.js', 'function (');
    put('apps/pi/agent/setup.css', '@media (max-width: 600px) {\n  b { color: blue }\n');
    r = check();
    assert.equal(r.status, 1);
    assert.match(r.stderr, /apps\/pi\/agent\/setup\.js/);
    assert.match(r.stderr, /apps\/pi\/agent\/setup\.css: 1 block stängs aldrig \(det yttersta börjar på rad 1\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('tillfälliga mappar tas bort: tmpDir() eller rmSync för varje mkdtempSync i /tmp', () => {
  // En mapp som skapas med mkdtempSync i os.tmpdir() och som ingen tar bort ligger kvar efter varje körning
  const bad = [];
  for (const t of TESTS) {
    const src = fs.readFileSync(path.join(import.meta.dirname, t), 'utf8');
    for (const m of src.matchAll(/mkdtempSync\(path\.join\(os\.tmpdir\(\)/g)) {
      const start = src.lastIndexOf('\n', m.index) + 1, line = src.slice(start, src.indexOf('\n', m.index));
      const v = src.slice(start, m.index).match(/(?:const|let|var)?\s*([A-Za-z_$][\w$]*)\s*=\s*fs\.$/);
      if (!v || !new RegExp(`rmSync\\(${v[1].replace(/\$/g, '\\$')}\\b`).test(src)) bad.push(`${t}: ${line.trim()}`);
    }
  }
  assert.deepEqual(bad, [], 'använd tmpDir() från helpers/tmp.js (eller ta bort mappen i after())');
});

test('helpers/tmp.js: mappen finns under testet och är borta när processen avslutats', () => {
  const code = `const { tmpDir } = await import(${JSON.stringify(path.join(REPO, 'test', 'helpers', 'tmp.js'))});
    const fs = await import('node:fs'); const d = tmpDir('bxtv-tmpprov-'); fs.mkdirSync(d + '/a/b', { recursive: true });
    fs.writeFileSync(d + '/a/b/f', 'x'); console.log(d);`;
  const run = (env) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30000 });
  let r = run({ BXTV_KEEP_TMP: '' });
  assert.equal(r.status, 0, r.stderr);
  const d = r.stdout.trim();
  assert.match(path.basename(d), /^bxtv-tmpprov-/);
  assert.equal(fs.existsSync(d), false, 'mappen togs bort vid avslut');
  r = run({ BXTV_KEEP_TMP: '1' });
  const kept = r.stdout.trim();
  try { assert.equal(fs.existsSync(path.join(kept, 'a', 'b', 'f')), true, 'BXTV_KEEP_TMP=1 behåller mappen'); }
  finally { fs.rmSync(kept, { recursive: true, force: true }); }
});
