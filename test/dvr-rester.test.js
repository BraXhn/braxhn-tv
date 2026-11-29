// Rester efter en ihopläggning som avbröts: dödas servern medan delarna av en avbruten inspelning läggs ihop (Docker
// som stoppar med SIGKILL, strömavbrott) ligger en dold .hel.ts (hela inspelningen) och en .delar.txt kvar. Vid nästa
// start ska de tas bort innan efterbearbetningen görs om från delarna. Skannern hoppar över dolda filer
// (util.js), så resten syns inte i biblioteket – men den tar lika mycket plats som inspelningen. Behöver inte ffmpeg.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dvrrester-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.DVR_DIR = path.join(ROOT, 'rec');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const { run, get } = await import('../server/db.js');
await import('../server/livetv.js'); // skapar tabellerna (dvr.js importeras först efter förberedelsen nedan)

// Före "omstarten": en inspelning mitt i efterbearbetningen. Andra delen finns inte längre, så ingen ny ihopläggning
// görs – resterna från den förra skulle då aldrig skrivas över.
const dir = path.join(process.env.DVR_DIR, 'Kvar');
fs.mkdirSync(dir, { recursive: true });
const f = (n) => path.join(dir, n);
fs.writeFileSync(f('.Kvar.ts'), Buffer.alloc(200e3));
fs.writeFileSync(f('.Kvar.hel.ts'), Buffer.alloc(150e3));
fs.writeFileSync(f('.Kvar.delar.txt'), "file 'x'\n");
const parts = [{ f: f('.Kvar.ts'), from: 1, to: 2 }, { f: f('.Kvar.del2.ts'), from: 3, to: 4 }];
const id = Number(run("INSERT INTO recordings(title,start,stop,status,file,parts,format,created) VALUES('Kvar',1,4,'processing',?,?,'ts',0)", parts[0].f, JSON.stringify(parts)).lastInsertRowid);
const dvr = await import('../server/dvr.js'); // "startar om"

after(async () => { await dvr.shutdown(1000); fs.rmSync(ROOT, { recursive: true, force: true }); });

test('vid start: en avbruten ihopläggnings .hel.ts och .delar.txt tas bort och inspelningen blir klar', async () => {
  assert.ok(!fs.existsSync(f('.Kvar.hel.ts')), '.hel.ts borttagen');
  assert.ok(!fs.existsSync(f('.Kvar.delar.txt')), '.delar.txt borttagen');
  let r;
  for (let i = 0; i < 50; i++) { r = get('SELECT * FROM recordings WHERE id=?', id); if (r.status === 'done') break; await new Promise(s => setTimeout(s, 100)); }
  assert.equal(r.status, 'done', r.error || '');
  assert.deepEqual(fs.readdirSync(dir).filter(n => n.endsWith('.ts')), ['Kvar.ts'], 'bara den färdiga inspelningen');
});
