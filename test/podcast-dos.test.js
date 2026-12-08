// Ett skadligt podcastflöde får inte låsa servern: tolkningen (server/podcasts.js parseFeed) ska ta linjär tid även för
// flöden på 10 MB (MAX_FEED) med tusentals tomma avsnitt, oavslutade CDATA-block eller taggar utan slut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-poddos-'));
process.env.CONFIG_DIR = path.join(ROOT, 'config');
process.env.TRANSCODE_DIR = path.join(ROOT, 'tc');
fs.mkdirSync(process.env.CONFIG_DIR, { recursive: true });
const pods = await import('../server/podcasts.js');
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

const MB = 1 << 20;
const fill = (unit, size = 8 * MB) => unit.repeat(Math.ceil(size / unit.length));
const timed = (xml) => { const t = Date.now(); const r = pods.parseFeed(xml); return { ms: Date.now() - t, r }; };

test('tusentals avsnitt utan ljudfil: linjär tid', () => {
  const { ms, r } = timed('<rss><channel><title>T</title>' + fill('<item></item>') + '</channel></rss>');
  assert.equal(r.items.length, 0);
  assert.ok(ms < 3000, `${ms} ms`);
});

test('oavslutade CDATA-block och taggar utan >: linjär tid', () => {
  let { ms } = timed('<rss><channel><title>' + fill('<![CDATA[') + '</title></channel></rss>');
  assert.ok(ms < 3000, `CDATA ${ms} ms`);
  ({ ms } = timed('<rss><channel>' + fill('<item ') + '</channel></rss>'));
  assert.ok(ms < 3000, `<item utan > ${ms} ms`);
  ({ ms } = timed('<rss><channel><item>' + fill('<item>x') + '</channel></rss>'));
  assert.ok(ms < 3000, `avsnitt utan </item> ${ms} ms`);
});

test('vanligt flöde tolkas som förut, CDATA och tecken avkodas', () => {
  const xml = `<rss><channel><title><![CDATA[Min podd]]> &amp; mer</title>
    <item><title>Avsnitt 1</title><guid>a1</guid><enclosure url="https://ex.se/1.mp3" type="audio/mpeg" length="100"/>
      <description><![CDATA[<p>Hej <b>där</b></p>]]></description><itunes:duration>1:02:03</itunes:duration></item>
    <item><title>Utan ljud</title></item>
    <item><title>Avsnitt 2</title><enclosure url="https://ex.se/2.mp3"/></item></channel></rss>`;
  const { feed, items } = pods.parseFeed(xml);
  assert.equal(feed.title, 'Min podd & mer');
  assert.deepEqual(items.map(i => i.title), ['Avsnitt 1', 'Avsnitt 2']);
  assert.equal(items[0].duration, 3723);
  assert.equal(items[0].description, 'Hej där');
  assert.equal(items[1].guid, 'https://ex.se/2.mp3');
});

test('nedladdade avsnitt fyller inte disken: tak sammanlagt och ledigt utrymme kvar', () => {
  const GB = 1024 ** 3;
  assert.equal(pods.downloadBudget({ used: 0, free: 500 * GB }), 2 * GB, 'som mest ett avsnitt på 2 GB');
  assert.equal(pods.downloadBudget({ used: 49.5 * GB, free: 500 * GB }), 0.5 * GB, 'taket 50 GB sammanlagt');
  assert.equal(pods.downloadBudget({ used: 0, free: 6 * GB }), 1 * GB, 'minst 5 GB ledigt kvar');
  assert.equal(pods.downloadBudget({ used: 0, free: 3 * GB }), 0);
});
