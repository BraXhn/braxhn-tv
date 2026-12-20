// Låttexten i Expo-appens helskärmsspelare (apps/expo/src/lyricscore.ts, vyn i screens/NowPlaying.tsx). Den delade
// fixturen test/fixtures/lyrics.json (som iPhone-appens LyricsCoreTests.swift också läser) kontrolleras här mot
// servern (parseLrc i server/listening.js: tider, offset, flera tider per rad) och webben (lineAt och LEAD i
// web/js/audio-extras.js), och sedan appens kärna mot samma fall. Telefonens spelare och rullningen provas inte här.
// Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tmpDir } from './helpers/tmp.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const fx = JSON.parse(read('test', 'fixtures', 'lyrics.json'));
const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/lyricscore.ts');

// Webbens lineAt och konstanter ur källan (modulen kräver en webbläsare)
const webSrc = read('web', 'js', 'audio-extras.js');
const webLineAt = new Function(`return ${/export function lineAt\(lines, tm\) \{[\s\S]*?\n\}/.exec(webSrc)[0].replace('export ', '')}`)();
const webConst = (name) => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(webSrc)[1]);

test('fixturen: servern svarar så för varje LRC-text (tider, offset, metadata, ordtider)', async () => {
  process.env.CONFIG_DIR ||= tmpDir('bxtv-lyrics-');
  const L = await import('../server/listening.js');
  assert.ok(fx.cases.length >= 12);
  for (const k of fx.cases) {
    const r = L.parseLrc(k.lrc);
    assert.deepEqual({ synced: r.synced, lines: r.lines.map((l) => ({ t: l.t, text: l.text })) }, k.svar, k.namn);
  }
  // Fallen täcker det som ska täckas
  for (const s of ['[offset:+', '[offset:-', '][', '[00:20:30]', '.123]', '[100:', '<00:01.50>', '\r\n', '﻿', '[ar:'])
    assert.ok(fx.cases.some((k) => k.lrc.includes(s)), `fallet ${JSON.stringify(s)}`);
});

test('fixturen: markerad rad är webbens (lineAt med LEAD), och samma väntetid efter egen rullning', () => {
  assert.equal(fx.lead, webConst('LEAD'));
  assert.equal(fx.manualMs, webConst('MANUAL_MS'));
  for (const k of fx.cases) for (const [pos, want] of k.rad)
    assert.equal(k.svar.synced ? webLineAt(k.svar.lines, pos + fx.lead) : -1, want, `${k.namn} vid ${pos}`);
});

test('lyricsFrom: serverns svar oförändrat, och trasiga svar blir tom eller vanlig text', { skip }, () => {
  for (const k of fx.cases) assert.deepEqual(c.lyricsFrom(k.svar), k.svar, k.namn);
  for (const k of fx.trasiga) assert.deepEqual(c.lyricsFrom(k.in), k.ut, k.namn);
  assert.deepEqual(c.lyricsFrom('text'), { synced: false, lines: [] });
  assert.deepEqual(c.lyricsFrom({ synced: true, lines: [null, 3, { t: NaN, text: 'a' }, { t: Infinity, text: 'b' }] }), { synced: false, lines: [{ t: null, text: '' }, { t: null, text: '' }, { t: null, text: 'a' }, { t: null, text: 'b' }] });
});

test('activeLine: samma rad som webben i varje fall', { skip }, () => {
  assert.equal(c.LYRICS_LEAD, fx.lead);
  assert.equal(c.LYRICS_MANUAL_MS, fx.manualMs);
  let n = 0;
  for (const k of fx.cases) {
    const ly = c.lyricsFrom(k.svar);
    for (const [pos, want] of k.rad) { assert.equal(c.activeLine(ly, pos), want, `${k.namn} vid ${pos}`); n++; }
  }
  assert.ok(n >= 40, `${n} fall`);
  const ly = c.lyricsFrom(fx.cases[0].svar);
  assert.equal(c.activeLine(ly, NaN), -1, 'okänd tid');
  assert.equal(c.activeLine(null, 5), -1);
  assert.equal(c.lineAt([], 5), -1);
});

test('seekTarget, lyricsFollow och lyricsState', { skip }, () => {
  const synced = c.lyricsFrom(fx.cases[0].svar), plain = c.lyricsFrom(fx.cases.find((k) => !k.svar.synced && k.svar.lines.length).svar);
  assert.equal(c.seekTarget(synced, 1), 3.5, 'tryck på en rad spolar dit (som webben)');
  assert.equal(c.seekTarget(synced, 9), null);
  assert.equal(c.seekTarget(plain, 0), null, 'vanlig text går inte att spola med');
  assert.equal(c.lyricsFollow(0, 10_000), true);
  assert.equal(c.lyricsFollow(10_000, 13_999), false, 'nyss rullat själv');
  assert.equal(c.lyricsFollow(10_000, 14_001), true);
  assert.equal(c.lyricsState(synced), 'text');
  assert.equal(c.lyricsState(c.lyricsFrom({ synced: false, instrumental: true, lines: [] })), 'instrumental');
  assert.equal(c.lyricsState(c.lyricsFrom({ lines: [] })), 'none');
  assert.equal(c.lyricsState(null), 'none');
});

test('NowPlaying.tsx: låttextvyn hämtar från servern och använder kärnan', () => {
  const src = read('apps', 'expo', 'src', 'screens', 'NowPlaying.tsx');
  assert.match(src, /\/api\/music\/tracks\/\$\{[^}]+\}\/lyrics/, 'GET /api/music/tracks/:tid/lyrics');
  for (const f of ['lyricsFrom', 'activeLine', 'lyricsFollow', 'seekTarget', 'lyricsState']) assert.match(src, new RegExp(`\\b${f}\\(`), f);
  for (const s of ["t('Låttext')", "t('Ingen låttext')", "t('Hämtar låttext…')"]) assert.ok(src.includes(s), s);
});
