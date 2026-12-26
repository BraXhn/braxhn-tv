// Svenska som läcker in i engelska: serverns felmeddelanden med variabler, "Avsnitt N" i titlar som servern sätter
// ihop, texter med ett namn före kolon ("TMDB: …") och notiser som skrivs på mottagarens språk först när de skickas.
// Bara server/i18n.js och web/i18n/en.js läses – ingen server och ingen databas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { trMessage, localizeJson, resolve, msg, tr } from '../server/i18n.js';

const SRV = path.join(import.meta.dirname, '..', 'server');

/** ${…} med nästlade klamrar ersatta med exempelvärden (Q1, Q2 …) – som felet ser ut när det skickas */
function fillTemplate(body) {
  let out = '', n = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\\') { out += body[++i] ?? ''; continue; }
    if (body[i] === '$' && body[i + 1] === '{') {
      let depth = 0, j = i + 1;
      for (; j < body.length; j++) { if (body[j] === '{') depth++; else if (body[j] === '}' && --depth === 0) break; }
      out += 'Q' + ++n; i = j; continue;
    }
    out += body[i];
  }
  return out;
}

/** Felmeddelanden med variabler i fail(): `mallsträng` eller 'text' + uttryck. Varje variant som kan skickas. */
function dynamicFails() {
  const out = [];
  for (const f of fs.readdirSync(SRV, { recursive: true }).filter(f => f.endsWith('.js'))) {
    // Musikappar (Subsonic), DLNA och /metrics visas aldrig i webben (samma undantag som test/web-i18n.test.js)
    if (/^(dlna|metrics)\.js$|^routes[\\/]subsonic\.js$/.test(f)) continue;
    const src = fs.readFileSync(path.join(SRV, f), 'utf8');
    const at = (i) => `${f}:${src.slice(0, i).split('\n').length}`;
    for (const m of src.matchAll(/\bfail\([^,()]+,\s*\d+,\s*`((?:[^`\\]|\\.)*)`\s*\)/g)) out.push({ where: at(m.index), text: fillTemplate(m[1]) });
    for (const m of src.matchAll(/\bfail\([^,()]+,\s*\d+,\s*'((?:[^'\\\n]|\\.)+)'\s*\+\s*([^\n]*)/g)) {
      const lit = m[1].replace(/\\(.)/g, '$1');
      // 'text' + (fel ? ': ' + fel : '') ger både texten ensam och texten med kolon och felet
      if (/^\(\s*[\w.?]+\s*\?\s*': '\s*\+/.test(m[2])) out.push({ where: at(m.index), text: lit }, { where: at(m.index), text: lit + ': Q1' });
      else out.push({ where: at(m.index), text: lit + 'Q1' });
    }
    // { error: `…` } i routerna skickas till webben som felet
    if (/^routes[\\/]/.test(f)) for (const m of src.matchAll(/\berror: `((?:[^`\\]|\\.)*)`/g)) out.push({ where: at(m.index), text: fillTemplate(m[1]) });
  }
  return out;
}

test('serverns felmeddelanden med variabler (fail() med ${…} eller +) har en engelsk text i web/i18n/en.js', () => {
  const list = dynamicFails();
  assert.ok(list.length >= 20, `bara ${list.length} felmeddelanden med variabler hittades – har mönstret ändrats?`);
  const missing = [];
  for (const { where, text } of list) {
    if (!/[åäöÅÄÖ]|\b(och|inte|finns|mappen|ingen|kunde|svarade|ligger|misslyckades|saknas|gick)\b/i.test(text)) continue; // bara namn och tal
    const en = trMessage('en', text);
    if (en === text || /[åäöÅÄÖ]/.test(en.replace(/Q\d/g, ''))) missing.push(`${where}: "${text}" → "${en}"`);
  }
  assert.deepEqual(missing, [], `${missing.length} felmeddelanden blir svenska på engelska – lägg till en rad med {platshållare} i web/i18n/en.js:\n${missing.join('\n')}`);
});

test('felmeddelanden från biblioteket och hälsokontrollen på engelska, med värdena kvar', () => {
  assert.equal(trMessage('en', 'Mappen /media/x måste finnas och ligga under /media'), 'The folder /media/x must exist and be under /media');
  assert.equal(trMessage('en', '/media/Filmer ligger i /media – välj bara en av dem'), '/media/Filmer is inside /media – choose only one of them');
  assert.equal(trMessage('en', 'Högst 20 mappar per bibliotek'), 'At most 20 folders per library');
  assert.equal(trMessage('en', 'Sonarr söker redan – vänta några minuter'), 'Sonarr is already searching – wait a few minutes');
  assert.equal(trMessage('en', 'Radarr är inte kopplat – ställ in det under Administration → Sonarr, Radarr och Trakt'), "Radarr isn't connected – set it up under Administration → Sonarr, Radarr and Trakt");
  // Den kortare nyckeln "{name} är inte kopplat" gäller fortfarande ensam
  assert.equal(trMessage('en', 'Sonarr är inte kopplat'), 'Sonarr is not connected');
  // Svenska är oförändrad
  assert.equal(trMessage('sv', 'Högst 20 mappar per bibliotek'), 'Högst 20 mappar per bibliotek');
});

test('"Namn: text" – texten efter kolonet översätts när den är känd, annars lämnas allt orört', () => {
  assert.equal(trMessage('en', 'TMDB: Ange en TMDB-nyckel under Administration först'), 'TMDB: Enter a TMDB key under Administration first');
  assert.equal(trMessage('en', 'TMDB: 401 Unauthorized'), 'TMDB: 401 Unauthorized');
  assert.equal(trMessage('en', 'Metadata misslyckades: TMDB svarade med fel 503 – försök igen om en stund'), 'Fetching metadata failed: TMDB responded with error 503 – try again in a while');
  assert.equal(trMessage('sv', 'TMDB: Ange en TMDB-nyckel under Administration först'), 'TMDB: Ange en TMDB-nyckel under Administration först');
});

test('"Avsnitt N" i titlar som servern sätter ihop blir "Episode N" på engelska – andra titlar och svenska orörda', () => {
  const j = (o) => JSON.stringify(o);
  const en = (o) => JSON.parse(localizeJson('en', j(o)));
  // Fälten med en titel (som förut)
  assert.deepEqual(en({ title: 'Avsnitt 2', epTitle: 'Avsnitt 3' }), { title: 'Episode 2', epTitle: 'Episode 3' });
  // Spelas nu (activity.js): serien, koden och titeln i samma rad
  assert.deepEqual(en({ sessions: [{ title: 'Serien – S01E02 Avsnitt 2' }] }), { sessions: [{ title: 'Serien – S01E02 Episode 2' }] });
  // API-nycklarnas Spelas nu (apikeys.js): "S01E02 · Avsnitt 2" i subtitle
  assert.deepEqual(en({ title: 'Serien', subtitle: 'S01E02 · Avsnitt 2' }), { title: 'Serien', subtitle: 'S01E02 · Episode 2' });
  // Förladdat inför start (prestart.js): "Avsnitt 2 (S01E02)"
  assert.deepEqual(en({ list: [{ title: 'Avsnitt 2 (S01E02)' }] }), { list: [{ title: 'Episode 2 (S01E02)' }] });
  // Kalendern (calendar.js): name
  assert.deepEqual(en({ name: 'Avsnitt 5' }), { name: 'Episode 5' });
  // Inte en titel med "Avsnitt" mitt i, eller i ett annat fält, eller på svenska
  for (const o of [{ title: 'Avsnitt 2 av 10' }, { title: 'Sista Avsnitt 2' }, { overview: 'Avsnitt 2' }, { title: 'Serien – S01E02 Avsnitt 2 och 3' }])
    assert.deepEqual(en(o), o, j(o));
  assert.equal(localizeJson('sv', j({ title: 'Serien – S01E02 Avsnitt 2' })), j({ title: 'Serien – S01E02 Avsnitt 2' }));
  assert.equal(tr('en', 'Avsnitt {n}', { n: 2 }), 'Episode 2');
});

test('notiser: en text som funktion skrivs på mottagarens språk när den skickas', () => {
  const line = (lang) => (lang === 'en' ? 'Configuration: 1.5 GB free' : 'Konfiguration: 1,5 GB ledigt');
  assert.equal(resolve('en', line), 'Configuration: 1.5 GB free');
  assert.equal(resolve('sv', line), 'Konfiguration: 1,5 GB ledigt');
  // msg() och färdig text som förut
  assert.equal(resolve('en', msg('Testnotis')), 'Test notification');
  assert.equal(resolve('sv', msg('Testnotis')), 'Testnotis');
});
