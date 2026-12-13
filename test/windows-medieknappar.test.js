// Windows-appens medieknappar (medierutan, tangentbordet, AirPods): skriptet som appen lägger i serverns sidor
// (apps/windows/BraXhnTV/Inject.cs) berättar vad som spelas (ms) och kör knapparna (ms-action) – med sidans egna
// Media Session-handlers när de finns (musik, ljudböcker) och direkt på ljud- eller videoelementet annars (filmspelaren).
// Körs i Chromium med en låtsad värdapp (window.chrome.webview). Kräver Playwright.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { CHROME, chromium } from './helpers/chrome.js';

const skip = !chromium ? 'Playwright saknas' : false;
const src = fs.readFileSync(new URL('../apps/windows/BraXhnTV/Inject.cs', import.meta.url), 'utf8');
const SCRIPT = /Script = """\n([\s\S]*?)\n"""/.exec(src)[1];

// Två sekunders tyst WAV (8 kHz, 8 bitar)
function wav(sec = 2) {
  const n = 8000 * sec, b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}

let srv, base, browser;
before(async () => {
  if (skip) return;
  srv = http.createServer((req, res) => {
    if (req.url === '/tyst.wav') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(wav()); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Filmen</title><body></body>');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  browser = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); srv?.close(); });

/** Sida med appens skript och en låtsad värdapp: __sent = meddelanden till appen, __app(m) = meddelande från appen */
async function page() {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  await p.addInitScript(() => {
    const ls = [];
    window.__sent = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage: (m) => window.__sent.push(JSON.parse(JSON.stringify(m))), addEventListener: (t, f) => ls.push(f) };
    window.__app = (m) => ls.forEach(f => f({ data: m }));
  });
  await p.addInitScript(SCRIPT);
  await p.goto(base + '/');
  return { p, close: () => ctx.close() };
}
const lastMs = (p) => p.evaluate(() => [...window.__sent].reverse().find(m => m.t === 'ms') || null);
const waitMs = (p, pred) => p.waitForFunction((pred) => { const m = [...window.__sent].reverse().find(x => x.t === 'ms'); return m && new Function('m', 'return ' + pred)(m); }, pred, { timeout: 5000 });

test('musik: titel och knappar från sidans Media Session, knapparna går till sidans handlers', { skip }, async () => {
  const { p, close } = await page();
  try {
    await p.evaluate(async () => {
      window.__calls = [];
      const a = new Audio('/tyst.wav'); a.loop = true; window.__a = a;
      for (const k of ['play', 'pause', 'nexttrack', 'previoustrack']) navigator.mediaSession.setActionHandler(k, (d) => { window.__calls.push(d.action); if (k === 'pause') a.pause(); if (k === 'play') a.play(); });
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Låten', artist: 'Artisten', album: 'Skivan' });
      await a.play();
      navigator.mediaSession.playbackState = 'playing';
    });
    await waitMs(p, "m.state === 'playing' && m.title === 'Låten'");
    const m = await lastMs(p);
    assert.deepEqual({ ...m }, { t: 'ms', state: 'playing', video: false, title: 'Låten', artist: 'Artisten', album: 'Skivan', next: true, prev: true });
    // AirPods: paus, sedan spela
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'pause' }));
    await waitMs(p, "m.state === 'paused'");
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'play' }));
    await waitMs(p, "m.state === 'playing'");
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'nexttrack' }));
    assert.deepEqual(await p.evaluate(() => window.__calls), ['pause', 'play', 'nexttrack']);
  } finally { await close(); }
});

test('film utan Media Session: knapparna styr videoelementet och pausat syns kvar i medierutan', { skip }, async () => {
  const { p, close } = await page();
  try {
    await p.evaluate(async () => {
      const v = document.createElement('video'); v.src = '/tyst.wav'; v.loop = true; document.body.append(v); window.__v = v;
      await v.play();
    });
    await waitMs(p, "m.state === 'playing' && m.video && m.title === 'Filmen'");
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'pause' }));
    await waitMs(p, "m.state === 'paused'");
    assert.equal(await p.evaluate(() => window.__v.paused), true);
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'play' }));
    await waitMs(p, "m.state === 'playing'");
    assert.equal(await p.evaluate(() => window.__v.paused), false);
    // Okänd knapp eller fel typ: ingenting händer
    await p.evaluate(() => { window.__app({ t: 'ms-action', a: 'hackad' }); window.__app({ t: 'ms-action', a: 5 }); });
    assert.equal(await p.evaluate(() => window.__v.paused), false);
    // Filmspelaren stängs (videon tas bort ur sidan): medierutan stängs och hörlurarna kan inte starta den igen
    await p.evaluate(() => { window.__v.pause(); window.__v.remove(); });
    await waitMs(p, "m.state === 'none'");
    await p.evaluate(() => window.__app({ t: 'ms-action', a: 'play' }));
    await new Promise(r => setTimeout(r, 200));
    assert.equal(await p.evaluate(() => window.__v.paused), true);
  } finally { await close(); }
});

test('inget spelas: medierutan stängs när sidan lämnas', { skip }, async () => {
  const { p, close } = await page();
  try {
    await p.evaluate(async () => { const a = new Audio('/tyst.wav'); window.__a = a; await a.play(); });
    await waitMs(p, "m.state === 'playing'");
    const sent = await p.evaluate(() => { window.dispatchEvent(new Event('pagehide')); return window.__sent.slice(-2); });
    assert.deepEqual(sent.map(m => m.t + ':' + (m.state || m.s)), ['media:none', 'ms:none']);
  } finally { await close(); }
});
