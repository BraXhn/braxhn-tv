// "Tittar du fortfarande?" i Android-appen (apps/automotive: SkipCore.stillWatchingDue och atEnd, StillWatch och
// kortet i PlayerScreen.kt, trycken i MainActivity.kt). Kotlin kompileras inte här (bara i GitHub Actions, där
// StillWatchingTest.kt kör samma fall på JVM). Här: fallen i test/fixtures/still-watching.json ger samma svar som
// webbspelarens regel (web/js/player/autoskip.js), och statiska kontroller av hur appen räknar och frågar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stillWatchingDue, STILL_MINUTES } from '../web/js/player/autoskip.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const KT = ['apps', 'automotive', 'app', 'src', 'main', 'java', 'net', 'braxhn', 'tv'];
const fixture = JSON.parse(read('test', 'fixtures', 'still-watching.json'));

test('fallen som Android-appen testas mot ger samma svar som webbspelaren', () => {
  assert.equal(fixture.stillMinutes, STILL_MINUTES);
  assert.ok(fixture.cases.length > 100 && fixture.cases.some(c => c.due) && fixture.cases.some(c => !c.due));
  for (const c of fixture.cases) {
    const st = { count: c.count, since: c.ago == null ? 0 : fixture.now - c.ago * 60e3 };
    assert.equal(stillWatchingDue(c.pb, st, fixture.now), c.due, JSON.stringify(c));
  }
  // Både antalet och tiden avgör, och "aldrig" (0) frågar inte
  const has = (pred) => assert.ok(fixture.cases.some(pred));
  has(c => c.due && c.ago === null);
  has(c => c.due && c.count === 0);
  has(c => !c.due && c.pb?.autoNext?.stillWatching === 0 && c.count === 4);
});

test('Android-appen: regeln i SkipCore, räkningen över avsnitten och kortet i stället för nästa avsnitt', () => {
  const core = read(...KT, 'SkipCore.kt');
  const player = read(...KT, 'PlayerScreen.kt');
  const main = read(...KT, 'MainActivity.kt');
  const api = read(...KT, 'Api.kt');
  assert.match(core, /const val STILL_MINUTES = 150\b/);
  assert.match(core, /fun stillWatchingDue\(stillWatching: String\?, minutes: String\?, count: Int, since: Long, now: Long\)/);
  assert.match(core, /n\.auto && still -> End\(if \(car\) EndAction\.CLOSE else EndAction\.STILL\)/, 'bara när nästa avsnitt annars hade startat av sig självt; i bilen stängs spelaren');
  assert.match(api, /val stillWatching: JsonPrimitive\? = null, val stillWatchingMinutes: JsonPrimitive\? = null/);
  // Automatiska starter räknas: nedräkningen i slutet, 0 s, och eftertexternas nedräkning
  assert.match(player, /EndAction\.PLAY_NEXT -> playNext\(auto = true\)/);
  assert.match(player, /else \{ playNext\(auto = true\); break \}/);
  assert.match(player, /doSkip\(p, auto = true\)/);
  assert.match(player, /if \(auto\) StillWatch\.auto\(\)/);
  assert.match(player, /still = StillWatch\.due\(pb\)/);
  assert.match(player, /np\.kind == SkipCore\.Kind\.CREDITS && StillWatch\.due\(p\)/, 'eftertexterna räknar inte ner när frågan ska komma');
  assert.match(player, /EndAction\.STILL -> \{ endStill = true; endAuto = false; endCard = 0 \}/, 'kortet utan nedräkning');
  // Användarens paus och spolning i spelarens kontroller (SeekingPlayer), inte appens egna (player direkt)
  const seeking = player.slice(player.indexOf('private class SeekingPlayer'));
  for (const f of ['play()', 'pause()', 'setPlayWhenReady(', 'seekTo(positionMs', 'seekTo(mediaItemIndex', 'seekForward()', 'seekBack()'])
    assert.match(seeking.slice(seeking.indexOf(`override fun ${f}`), seeking.indexOf(`override fun ${f}`) + 200), /StillWatch\.activity\(\)/, f);
  const before = player.slice(0, player.indexOf('private class SeekingPlayer'));
  assert.equal(before.match(/StillWatch\.activity\(\)/g)?.length, 2, 'i spelaren nollställer bara kortets två knappar (resten: trycken och SeekingPlayer)');
  // Fjärrkontrollens knappar och tryck på skärmen
  assert.match(main, /if \(event\.action == android\.view\.KeyEvent\.ACTION_DOWN\) StillWatch\.activity\(\)/);
  assert.match(main, /if \(ev\.actionMasked == android\.view\.MotionEvent\.ACTION_DOWN\) StillWatch\.activity\(\)/);
  // Kortets text och knappar
  assert.match(player, /tr\(R\.string\.player_still_watching\)/);
  assert.match(player, /tr\(R\.string\.player_still_wait\)/);
  assert.match(player, /R\.string\.player_keep_watching/);
});

test('Android-appen: texterna som webben (web/i18n/en.js)', () => {
  const self = {};
  new Function('self', read('web', 'i18n', 'en.js'))(self);
  const en = self.BX_I18N;
  const str = (f, name) => {
    const m = new RegExp(`<string name="${name}">([^<]*)</string>`).exec(read('apps', 'automotive', 'app', 'src', 'main', 'res', f, 'strings.xml'));
    assert.ok(m, `${f}: ${name}`);
    return m[1].replace(/\\'/g, "'");
  };
  for (const [name, sv] of [['player_still_watching', 'Tittar du fortfarande?'], ['player_still_wait', 'Nästa avsnitt startar inte förrän du svarar.'], ['player_keep_watching', 'Fortsätt titta']]) {
    assert.equal(str('values-sv', name), sv);
    assert.equal(str('values', name), en[sv], name);
  }
});
