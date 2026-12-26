// Öppen GOP: när skickar webbspelaren mse=1 (needsMse i web/js/player/hlsconfig.js)? Bara där avkodaren inte kan
// börja mitt i en öppen GOP – inte i Chrome/Edge som avkodar H.264 i grafikkortet (server/opengop.js, stream.js decide).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { needsMse } = await import('../web/js/player/hlsconfig.js');
const UA = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

test('Chrome och Edge med grafikkortsavkodning skickar inte mse=1', () => {
  for (const ua of [UA.chrome, UA.edge, UA.android]) assert.equal(needsMse({ ua, hw: true }), false);
});
test('mjukvaruavkodning, okänt svar, Firefox, Pi-skärmen och en tidigare misslyckad remux: mse=1 som förut', () => {
  assert.equal(needsMse({ ua: UA.chrome, hw: false }), true, 'mjukvara');
  assert.equal(needsMse({ ua: UA.chrome, hw: null }), true, 'svaret har inte kommit');
  assert.equal(needsMse({ ua: UA.firefox, hw: true }), true, 'Firefox');
  assert.equal(needsMse({ ua: UA.chrome, hw: true, pi: true }), true, 'Pi-skärmen');
  assert.equal(needsMse({ ua: UA.chrome, hw: true, hwFailed: true }), true, 'grafikkortet klarade inte remuxen');
  assert.equal(needsMse(), true);
});
