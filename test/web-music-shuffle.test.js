// Blanda i webbens musikspelare (web/js/audio.js shuffledQueue/unshuffledQueue): låten som spelas först, resten
// slumpat; av igen ger ursprunglig ordning med låten kvar och nya låtar (låtradion) sist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../web/js/audio.js', import.meta.url), 'utf8');
const body = (name) => { const i = src.indexOf(`export function ${name}(`); assert.ok(i >= 0, name); const j = src.indexOf('\n}\n', i); return src.slice(i, j + 2).replace(/^export /, ''); };
const { shuffledQueue, unshuffledQueue } = new Function(`${body('shuffledQueue')}\n${body('unshuffledQueue')}\nreturn { shuffledQueue, unshuffledQueue };`)();
const tr = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

test('låten som spelas hamnar först och alla låtar finns kvar', () => {
  let s = 7; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const q = shuffledQueue(tr(10), 4, rnd);
  assert.equal(q[0].id, 5);
  assert.deepEqual(q.map(t => t.id).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.notDeepEqual(q.map(t => t.id), [5, 1, 2, 3, 4, 6, 7, 8, 9, 10], 'faktiskt blandad');
});
test('av igen: ursprunglig ordning, låten som spelas, nya låtar sist', () => {
  const orig = tr(5), mixed = [orig[2], orig[4], orig[0], orig[3], orig[1], { id: 99 }];
  const r = unshuffledQueue(orig, mixed, 5);
  assert.deepEqual(r.queue.map(t => t.id), [1, 2, 3, 4, 5, 99]);
  assert.equal(r.idx, 4);
});
test('knappen finns i fältet, och en ny kö börjar oblandad', () => {
  assert.match(src, /id="mshuf"[^>]*aria-pressed="false"/);
  assert.match(src, /M\.queue = tracks; Q\.owner = me\?\.id \|\| 0; resetShuffle\(\); loadTrack\(i\);/);
});
