// Profilens PIN i iOS/tvOS-appen (statiskt, utan Xcode): arket SecretSheet (Home.swift) visar en egen knappsats
// (PinPad.swift) i stället för systemtangentbordet, och den rena logiken (PinPadCore.swift) provas i CoreTests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const A = path.join(import.meta.dirname, '..', 'apps', 'apple');
const read = (...p) => fs.readFileSync(path.join(A, ...p), 'utf8');

test('SecretSheet: PIN med egen knappsats, lösenordet med vanligt fält', () => {
  const home = read('Shared', 'Home.swift');
  const sheet = home.slice(home.indexOf('struct SecretSheet'), home.indexOf('struct ContinueShelf'));
  assert.match(sheet, /PinPad\(pin: \$secret/);
  assert.ok(!/numberPad|oneTimeCode/.test(sheet), 'inget systemtangentbord för PIN:en');
  assert.match(sheet, /if request\.password \{\s*SecureField\("Lösenord"/);
  assert.match(sheet, /PinPadCore\.isValid\(secret\)/, 'Byt profil kräver 4–8 siffror');
  assert.match(sheet, /keyboardShortcut\(\.defaultAction\)/, 'Retur skickar');
  assert.match(sheet, /onChange\(of: request\.attempt\)[\s\S]*secret = ""/, 'fel PIN tömmer punkterna');
  assert.match(home, /var attempt = UUID\(\)/);
  // Både Byt profil och Vem tittar? (Apple TV) använder arket
  assert.match(read('Shared', 'ProfileGate.swift'), /SecretSheet\(request:/);
});

test('PinPad: siffror 0–9, Radera, VoiceOver och hårdvarutangentbord', () => {
  const pad = read('Shared', 'PinPad.swift');
  assert.match(pad, /\[\[1, 2, 3\], \[4, 5, 6\], \[7, 8, 9\]\]/);
  assert.match(pad, /digitKey\(0\)/);
  assert.match(pad, /accessibilityLabel\(Text\("Radera"\)\)/);
  assert.match(pad, /accessibilityValue\(Text\(PinPadCore\.spoken\(pin, tr: L\)\)\)/);
  assert.match(pad, /keyboardShortcut\(\.delete/);
  assert.match(pad, /PinPadCore\.paste\(pin, UIPasteboard/);
  assert.match(pad, /focusSection\(\)/, 'Apple TV: knappsatsen är en fokusgrupp');
  assert.ok(!/TextField|SecureField/.test(pad), 'inget textfält som tar fram tangentbordet');
});

test('PinPadCore provas i CoreTests', () => {
  assert.match(read('project.yml'), /- path: Shared\/PinPadCore\.swift/);
  assert.ok(fs.existsSync(path.join(A, 'Tests', 'PinPadCoreTests.swift')));
  assert.match(read('Shared', 'PinPadCore.swift'), /static let maxLength = 8/);
});
