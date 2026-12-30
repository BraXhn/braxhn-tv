// Ärende #9: matchning i Administration ritar bara om listan (inte hela sidan), så att man stannar där man var
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');

test('matchItem tar en done-funktion och ritar då inte om hela sidan', () => {
  const item = read('web', 'js', 'views', 'item.js');
  assert.match(item, /export function matchItem\(it, done = null\)/);
  assert.match(item, /if \(done\) done\(\); else route\(\);/);
});

test('Administration: Matcha och Fel titel? laddar bara om sin lista', () => {
  const admin = read('web', 'js', 'views', 'admin.js');
  const calls = [...admin.matchAll(/matchItem\(\{[^}]*\}(, [^)]+)?\)/g)];
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.ok(c[1], 'matchItem i admin.js utan omladdning av bara listan: ' + c[0]);
});
