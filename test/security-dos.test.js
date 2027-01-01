// Preparerade filer får inte låsa servern: undertexter, taggar, tv-guider, M3U-listor och e-böcker kommer utifrån, och
// servern har en enda händelseslinga. Varje tolk får ett fientligt mönster och ska bli klar snabbt (förut sekunder till timmar).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-dos-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
process.env.WATCH_FILES = '0';
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const sublines = await import('../server/sublines.js');
const ff = await import('../server/familyfilter.js');
const subsync = await import('../server/subsync.js');
const subfile = await import('../server/subfile.js');
const music = await import('../server/music.js');
const livetv = await import('../server/livetv.js');
const stream = await import('../server/stream.js');
const stacks = await import('../server/stacks.js');
const mailin = await import('../server/mailin.js');
const moov = await import('../server/moovfirst.js');
const { parseXml } = await import('../server/ebooks/xml.js');

const LIMIT = 1500; // ms – gott om marginal för en långsam testmaskin; felen tog 3 s eller mer
const K = 1000;
const fast = (name, fn) => test(name, async () => {
  const t = Date.now(); await fn(); const ms = Date.now() - t;
  assert.ok(ms < LIMIT, `${ms} ms`);
});
const cue = (t) => `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n${t}\n\n`;

fast('repliksökning: 300 kB < och {', () => { sublines.cleanText('<'.repeat(300 * K)); sublines.cleanText('{'.repeat(300 * K)); sublines.cuesOf(cue('<'.repeat(300 * K))); });
fast('familjefiltret: 300 kB < och {', () => { ff.maskText('<'.repeat(300 * K), 'swe'); ff.maskText('{'.repeat(300 * K), 'swe'); });
fast('undertextsynk: <, siffror, tomma rader', () => {
  for (const t of ['<'.repeat(300 * K), '{'.repeat(300 * K), '1'.repeat(300 * K), '\n'.repeat(300 * K), ' '.repeat(300 * K) + 'x', 'a' + '\n '.repeat(150 * K) + 'x']) subsync.parseCues(cue(t));
});
fast('hämtad undertext: tomma rader och mellanslag', () => { subfile.looksLikeSub('\n'.repeat(300 * K)); subfile.looksLikeSub(' '.repeat(300 * K)); subfile.looksLikeSub('00:00:00,000' + ' '.repeat(300 * K)); });
fast('artisttagg med 300 000 mellanslag', () => music.mainArtist('a' + ' '.repeat(300 * K) + 'b'));
fast('taggar kortas, utom sångtexter', () => {
  if (music.clipTag('album', 'a'.repeat(1e6)).length !== 2000 || music.clipTag('lyrics-eng', 'a'.repeat(1e5)).length !== 1e5) assert.fail();
});
fast('tv-guide med oavslutade CDATA-block', () => livetv.parseM3U('#EXTINF:-1 tvg-name="a",' + '<![CDATA['.repeat(40 * K) + '\nhttp://x/1'));
fast('M3U: lång rad utan likhetstecken', () => livetv.parseM3U('#EXTINF:-1 ' + 'a'.repeat(300 * K) + ',K\nhttp://x/1'));
fast('tidsrader med långa siffror', () => { stream.shiftVtt(cue('1'.repeat(200 * K)), 1); stacks.joinVtt(['WEBVTT\n\n', cue('1'.repeat(200 * K))], [0, 5]); });
fast('mejlsvar: rad med 300 000 mellanslag', () => mailin.stripReply('a' + ' '.repeat(300 * K) + 'b'));
fast('e-bok: <!…> upprepat', () => assert.throws(() => parseXml('<a>' + '<!x>'.repeat(900 * K) + '</a>'), /för många noder/));

test('m4a med tusentals lådor skrivs inte om', async () => {
  const box = (type, body = Buffer.alloc(0)) => { const h = Buffer.alloc(8); h.writeUInt32BE(8 + body.length); h.write(type, 4, 'latin1'); return Buffer.concat([h, body]); };
  const n = 200 * K, tab = Buffer.alloc(8 + n * 4); tab.writeUInt32BE(n, 4); for (let i = 0; i < n; i++) tab.writeUInt32BE(64010, 8 + i * 4);
  const f = path.join(ROOT, 'x.m4a');
  const head = [box('ftyp', Buffer.from('M4A \0\0\0\0')), ...Array.from({ length: 8000 }, () => box('free'))];
  fs.writeFileSync(f, Buffer.concat([...head, box('mdat', Buffer.alloc(100)), box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stco', tab))))))]));
  const t = Date.now();
  assert.equal(await moov.analyze(f, fs.statSync(f).size), null);
  assert.ok(Date.now() - t < LIMIT);
});

test('vanliga texter tolkas som förut', () => {
  assert.equal(sublines.cleanText('<i>Hej</i> {\\an8}du &amp; jag'), 'Hej du & jag');
  assert.match(ff.maskText('<i>Hej</i> du', 'swe'), /^<i>Hej<\/i> du$/);
  assert.deepEqual(subsync.parseCues('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<i>Hej</i>\n\n00:01:01.000 --> 00:01:02.000\nDu\n'), [{ s: 1, e: 2.5 }, { s: 61, e: 62 }]);
  assert.equal(subfile.looksLikeSub('1\n00:00:01,000 --> 00:00:02,000\nHej'), true);
  assert.equal(subfile.looksLikeSub('\ufeff[Script Info]\n[Events]\nDialogue: 0'.slice(1)), true);
  assert.equal(subfile.looksLikeSub('<html>'), false);
  assert.equal(music.mainArtist('ABBA feat. Björn'), 'ABBA');
  assert.equal(parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>t</a>') != null, true);
  assert.equal(mailin.stripReply('Hej   \n\n> citat'), 'Hej');
});
