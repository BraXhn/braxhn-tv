// Minnesläcka i webbspelaren: att starta och stänga en film i samma flik får inte lämna något kvar. Förut låg varje
// stängd spelare kvar i minnet – det lösa <video>-elementet, hls.js-instansen och spelarens objekt P – eftersom
// lyssnare lades på det bestående #player, document och window vid varje start och aldrig togs bort (pointerdown,
// touchstart, resize …): +690 DOM-noder och +88 lyssnare per start. Nu får varje uppspelning en AbortController som
// closePlayer avbryter. Mäts i riktig Chrome via CDP efter tvingad skräpsamling: antalet videoelement som inte sitter
// i sidan (Runtime.queryObjects), DOM-noder och JS-lyssnare (Memory.getDOMCounters). En film som spelas direkt och en
// som kodas om (hls.js). Hoppas över utan Google Chrome, Playwright eller ffmpeg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { startServer } from './media/server.mjs';
import { freePort } from './helpers/port.js';
import { CHROME, chromium, launchChrome, loginPage } from './helpers/chrome.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const skip = !CHROME ? 'Google Chrome saknas' : !chromium ? 'Playwright saknas' : !hasFfmpeg ? 'ffmpeg saknas' : false;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-leak-'));
const STARTS = 6;
let srv, browser, films = {};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

before(async () => {
  if (skip) return;
  const dir = path.join(ROOT, 'media', 'Filmer'); fs.mkdirSync(dir, { recursive: true });
  const ff = (pix, file) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=300',
    '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', pix, '-c:a', 'aac', '-ac', '2', '-movflags', '+faststart', path.join(dir, file)]);
  ff('yuv420p', 'Direkt (2020).mp4');      // spelas direkt
  ff('yuv420p10le', 'Omkodas (2021).mkv'); // H.264 i 10 bitar kodas alltid om (hls.js)
  srv = await startServer({ root: ROOT, media: path.join(ROOT, 'media'), port: await freePort(), env: { NODE_ENV: 'test', TMDB_API_KEY: '', WATCH_FILES: '0', HWACCEL: 'none' } });
  await srv.setup();
  const items = (await srv.req('/api/libraries/1/items')).data.items;
  films.direct = items.find(x => /Direkt/.test(x.title));
  films.transcode = items.find(x => /Omkodas/.test(x.title));
  assert.ok(films.direct && films.transcode, 'förutsättning: båda filmerna finns i biblioteket');
  browser = await launchChrome();
});
after(async () => { await browser?.close(); await srv?.stop(); fs.rmSync(ROOT, { recursive: true, force: true }); });

/** Efter tvingad skräpsamling: videoelement som inte sitter i sidan, DOM-noder och JS-lyssnare */
async function counters(p, cdp) {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  const proto = await cdp.send('Runtime.evaluate', { expression: 'HTMLVideoElement.prototype' });
  const arr = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId });
  const len = await cdp.send('Runtime.callFunctionOn', { objectId: arr.objects.objectId, functionDeclaration: 'function () { return this.filter(v => !v.isConnected).length; }', returnByValue: true });
  await cdp.send('Runtime.releaseObject', { objectId: arr.objects.objectId }); await cdp.send('Runtime.releaseObject', { objectId: proto.result.objectId });
  const c = await cdp.send('Memory.getDOMCounters');
  return { loose: len.result.value, nodes: c.nodes, listeners: c.jsEventListeners };
}

for (const [kind, mode] of [['direct', 'direct'], ['transcode', 'transcode']]) {
  test(`${STARTS} starter och stängningar (${kind === 'direct' ? 'direktuppspelning' : 'omkodning med hls.js'}): inget blir kvar`, { skip }, async () => {
    const { p, close } = await loginPage(browser, srv.base);
    // Inte installProbes: den håller själv kvar varje videoelement den sett (för __quality)
    await p.evaluate(async () => { const l = await import('/m/js/lazy.js'); window.__L = l; window.__V = await l.loadPlayer(); });
    const cdp = await p.context().newCDPSession(p);
    const once = async (i) => {
      const start = i % 2 ? 0 : 20;
      await p.evaluate(({ id, start }) => { window.__L.play(id, start); }, { id: films[kind].id, start });
      await p.waitForFunction((start) => { const v = document.querySelector('#vid'); return v && !v.paused && v.currentTime > start + 0.3; }, start, { timeout: 40000 })
        .catch(() => assert.fail(`filmen startade inte (start ${i})`));
      assert.equal(await p.evaluate(() => window.__V.P?.pb?.mode), mode, 'förutsättning: rätt läge');
      await sleep(1500);
      await p.evaluate(() => window.__V.closePlayer());
      await sleep(800);
    };
    // En första start laddar moduler, hls.js och cachar – räknas inte
    await once(0);
    const base = await counters(p, cdp), rows = [base];
    for (let i = 1; i <= STARTS; i++) { await once(i); rows.push(await counters(p, cdp)); }
    const last = rows.at(-1), per = (k) => (last[k] - base[k]) / STARTS;
    const log = rows.map(r => `${r.loose}/${r.nodes}/${r.listeners}`).join(' ');
    console.log(`  ${kind}: lösa video/noder/lyssnare ${log}`);
    assert.equal(last.loose, 0, `stängda spelares videoelement ligger kvar i minnet: ${log}`);
    assert.ok(per('nodes') < 30, `DOM-noderna växer med ${per('nodes').toFixed(0)} per start: ${log}`);
    assert.ok(per('listeners') < 2, `lyssnarna växer med ${per('listeners').toFixed(1)} per start: ${log}`);
    await close();
  });
}
