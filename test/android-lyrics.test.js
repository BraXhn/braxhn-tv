// Låttexten i Android-appen (apps/automotive: LyricsCore.kt, Lyrics.kt). Kotlin kompileras inte här (bara i GitHub
// Actions, där LyricsCoreTest.kt kör alla fall i test/fixtures/lyrics.json på JVM). Här: samma tal som fixturen och
// Expo-appen, statiska kontroller av hur sidan och ljudspelaren använder reglerna, och samma texter som Expo-appen och
// webben (samma svenska ska ha samma engelska).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const fixture = JSON.parse(read('test', 'fixtures', 'lyrics.json'));

test('LyricsCore.kt: samma tal som fixturen och Expo-appen, och JVM-testet läser fixturen', () => {
  const core = read(...KT, 'LyricsCore.kt');
  assert.match(core, new RegExp(`const val LEAD = ${fixture.lead}\\b`));
  assert.match(core, new RegExp(`const val MANUAL_MS = ${fixture.manualMs}L`));
  const expo = read('apps', 'expo', 'src', 'lyricscore.ts');
  assert.match(expo, new RegExp(`LYRICS_LEAD = ${fixture.lead};`));
  const jvm = read('apps', 'automotive', 'app', 'src', 'test', 'java', 'net', 'braxhn', 'tv', 'LyricsCoreTest.kt');
  assert.match(jvm, /test\/fixtures\/lyrics\.json/);
  for (const k of ['cases', 'trasiga', 'rad', 'svar']) assert.ok(jvm.includes(`"${k}"`), k);
});

test('sidan: hämtar texten för låten som spelas, följer låten och spolar bara i synkad text', () => {
  const ui = read(...KT, 'Lyrics.kt');
  assert.match(ui, /\/api\/music\/tracks\/\$id\/lyrics/);
  assert.match(ui, /LyricsCore\.parse\(/);
  assert.match(ui, /LyricsCore\.activeLine\(ly, pos\)/);
  assert.match(ui, /LyricsCore\.follow\(manualAt/);
  assert.match(ui, /LyricsCore\.seekTarget\(ly, i\)/);
  // En avbruten hämtning (ny låt) blir inget felmeddelande
  assert.match(ui, /catch \(e: CancellationException\) \{ throw e \}/);
  const svc = read(...KT, 'MusicService.kt');
  assert.match(svc, /nowTrack\.value = LyricsCore\.trackIdOf\(mediaItem\?\.mediaId\)/);
  assert.match(svc, /onDestroy\(\) \{[\s\S]{0,80}nowTrack\.value = null/);
  const main = read(...KT, 'MainActivity.kt');
  assert.match(main, /data object Lyrics : Screen\(\)/);
  assert.match(main, /is Screen\.Lyrics -> LyricsScreen\(\)/);
  assert.match(main, /if \(nowTrack != null \|\| current == Screen\.Lyrics\) NavigationRailItem/);
});

test('texterna: samma engelska som Expo-appen och webben', async () => {
  const self = {};
  new Function('self', read('web', 'i18n', 'en.js'))(self);
  const web = self.BX_I18N;
  const expo = (await import('../apps/expo/src/i18n-en.ts').catch(() => null))?.default;
  const str = (f, name) => {
    const m = new RegExp(`<string name="${name}">([^<]*)</string>`).exec(read('apps', 'automotive', 'app', 'src', 'main', 'res', f, 'strings.xml'));
    assert.ok(m, `${f}: ${name}`);
    return m[1].replace(/\\'/g, "'");
  };
  const rows = [
    ['lyrics_title', 'Låttext'], ['lyrics_loading', 'Hämtar låttext…'], ['lyrics_none', 'Ingen låttext'],
    ['lyrics_instrumental', 'Instrumental – ingen text'], ['lyrics_source_lrclib', 'Text från LRCLIB'],
    ['lyrics_failed', 'Kunde inte hämta låttexten. Kontrollera nätet och försök igen.'], ['lyrics_seek', 'Spola hit'],
    ['lyrics_nothing_playing', 'Inget spelas just nu.'],
  ];
  for (const [name, sv] of rows) {
    assert.equal(str('values-sv', name), sv, name);
    const en = web[sv] ?? expo?.[sv];
    assert.ok(en, `engelska för "${sv}" i web/i18n/en.js eller apps/expo/src/i18n-en.ts`);
    if (web[sv] && expo?.[sv]) assert.equal(web[sv], expo[sv]);
    assert.equal(str('values', name), en, name);
  }
});
