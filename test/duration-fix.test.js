// Fel längd i databasen rättas med spelarens längd (server/resume.js correctedDuration, POST /api/items/:id/progress).
// Fallet från verkligheten: Shrek 2 stod som 46 min (ffprobe gissade), spelaren visade 92 min; "9 min kvar" vid 37:36.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { correctedDuration, isWatched } from '../server/resume.js';

test('spelarens längre längd ersätter en för kort sparad längd', () => {
  assert.equal(correctedDuration(46 * 60, 92 * 60 + 23), 5543);
  // Med den rättade längden är filmen inte sedd vid 45 min
  assert.equal(isWatched(45 * 60, correctedDuration(46 * 60, 5543)), false);
  assert.equal(isWatched(45 * 60, 46 * 60), true, 'utan rättelsen blev den felaktigt sedd');
});
test('små skillnader, kortare längder och orimliga värden ändrar inget', () => {
  assert.equal(correctedDuration(5400, 5460), null, 'en minut längre');
  assert.equal(correctedDuration(5400, 5900), null, 'under 10 %');
  assert.equal(correctedDuration(5400, 2700), null, 'kortare');
  assert.equal(correctedDuration(1800, 1800 * 5), null, 'mer än fyra gånger');
  assert.equal(correctedDuration(3 * 3600, 13 * 3600), null, 'över 12 timmar');
  assert.equal(correctedDuration(0, 5400), null, 'ingen sparad längd: används redan som den är');
  assert.equal(correctedDuration(5400, 'x'), null);
  assert.equal(correctedDuration(5400, undefined), null);
});
