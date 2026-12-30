// Önska poddar och musik på sidan Önskningar: servern söker bara den valda sorten (?only=) och varje tjänst har en
// tidsgräns (suggestWithin), och appen visar ett fel i stället för en tom sida (RequestSuggest.swift)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { suggestWithin } from '../server/songalbum.js';

test('suggestWithin: svaret när det hinner, annars reserven', async () => {
  assert.deepEqual(await suggestWithin(Promise.resolve([1]), 50, []), [1]);
  assert.deepEqual(await suggestWithin(new Promise(r => setTimeout(() => r([1]), 200)), 20, { note: 'slow', items: [] }), { note: 'slow', items: [] });
});
test('servern: ?only= hoppar över de andra tjänsterna, musiken får förklaringen slow', () => {
  const s = fs.readFileSync(new URL('../server/routes/integrations.js', import.meta.url), 'utf8');
  assert.match(s, /\['movies', 'shows', 'podcasts', 'music'\]\.includes\(c\.q\.get\('only'\)\)/);
  assert.match(s, /want\('podcasts'\) \? suggestWithin\(podcasts\(\)/);
  assert.match(s, /music && want\('music'\) \? suggestWithin\(songs\(\), \d+, \{ note: 'slow', items: \[\] \}\)/);
});
test('appen: skickar sorten, visar fel med Försök igen och förklarar när musik inte går', () => {
  const s = fs.readFileSync(new URL('../apps/apple/Shared/RequestSuggest.swift', import.meta.url), 'utf8');
  assert.match(s, /URLQueryItem\(name: "only", value: \$0\.rawValue\)/);
  assert.match(s, /model\.requestSuggestions\(q, only: only\)/);
  assert.match(s, /else if only != nil, let f = failure \{\s*ErrorState\(message: f\) \{ retry \+= 1 \}/);
  assert.match(s, /only == \.music && r\.music == nil/);
  const core = fs.readFileSync(new URL('../apps/apple/Shared/RequestSuggestCore.swift', import.meta.url), 'utf8');
  assert.match(core, /case "slow":/);
});
