// Vilka titlar som räknas som barntitlar i Utvalt (server/homeshelves.js). Valet per profil testas i home-shelves.test.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-hero-');
const { isKidTitle } = await import('../server/homeshelves.js');

test('isKidTitle: barn- och familjetitlar på svenska och engelska, inte tecknat för vuxna', () => {
  for (const [g, a] of [[['Familj', 'Animerat'], 7], [['Barn'], null], [['Kids'], null], [['Animerat', 'Äventyr'], 0], [['Family'], 7]]) assert.equal(isKidTitle(g, a), true, `${g} ${a}`);
  for (const [g, a] of [[['Animerat', 'Komedi'], null], [['Animerat'], 15], [['Familj', 'Fantasy'], 11], [['Drama'], 0], [[], null]]) assert.equal(isKidTitle(g, a), false, `${g} ${a}`);
});
