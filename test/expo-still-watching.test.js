// "Tittar du fortfarande?" i Expo-appen (apps/expo/src/skipcore.ts stillWatchingDue och pauseIsActivity, spelaren i
// screens/Player.tsx): samma regel som webbspelaren (web/js/player/autoskip.js, test/playprefs.test.js och
// test/web-still-watching.test.js) – här jämförs de fall för fall. Telefonens spelare (expo-video), trycken och
// fjärrkontrollen provas inte här. Node 22.18+ läser TypeScript.
import test from 'node:test';
import assert from 'node:assert/strict';

const skip = process.features?.typescript ? false : 'Node utan TypeScript-stöd';
const c = skip ? null : await import('../apps/expo/src/skipcore.ts');
const web = skip ? null : await import('../web/js/player/autoskip.js');

const min = 60e3, now = Date.UTC(2026, 10, 30, 22, 0);
const pb = (n, m) => ({ autoNext: { enabled: true, countdown: 8, stillWatching: n, ...(m !== undefined ? { stillWatchingMinutes: m } : {}) } });

test('stillWatchingDue: efter N automatiska avsnitt i rad eller efter lång tid utan aktivitet', { skip }, () => {
  assert.equal(c.stillWatchingDue(pb(3, 150), { count: 2, since: now - 10 * min }, now), false, 'två automatiska: inte än');
  assert.equal(c.stillWatchingDue(pb(3, 150), { count: 3, since: now - 10 * min }, now), true, 'tre automatiska: fråga');
  assert.equal(c.stillWatchingDue(pb(3, 150), { count: 1, since: now - 150 * min }, now), true, 'två och en halv timme utan aktivitet');
  assert.equal(c.stillWatchingDue(pb(3, 150), { count: 1, since: now - 149 * min }, now), false);
  assert.equal(c.stillWatchingDue(pb(0, 0), { count: 9, since: now - 999 * min }, now), false, 'aldrig');
  assert.equal(c.stillWatchingDue(pb(3), { count: 0, since: now - 150 * min }, now), true, 'utan stillWatchingMinutes: 150 min');
  assert.equal(c.stillWatchingDue(pb(3, 0), { count: 0, since: now - 999 * min }, now), false, 'minuter 0: bara antalet');
  assert.equal(c.stillWatchingDue(pb(3, 150), { count: 0, since: 0 }, now), false, 'okänd tid');
  assert.equal(c.stillWatchingDue({ autoNext: { enabled: true, countdown: 8 } }, { count: 99, since: 1 }, now), false, 'äldre server');
  assert.equal(c.stillWatchingDue(null, { count: 99 }, now), false, 'nedladdat utan nät');
  assert.equal(c.stillWatchingDue(pb('2', '30'), { count: 2 }, now), true, 'tal som text');
  assert.equal(c.STILL_MINUTES, 150);
});

test('stillWatchingDue: samma svar som webbspelaren', { skip }, () => {
  const pbs = [null, {}, { autoNext: null }, pb(3, 150), pb(1, 150), pb(0, 150), pb(3), pb(3, 0), pb('x', 'y'), pb(-1, 5), pb('2', '30')];
  for (const p of pbs) for (const count of [0, 1, 2, 3, 4]) for (const ago of [null, 0, 29, 30, 149, 150, 151, 600]) {
    const st = { count, since: ago == null ? 0 : now - ago * min };
    assert.equal(c.stillWatchingDue(p, st, now), web.stillWatchingDue(p, st, now), JSON.stringify({ p, st }));
  }
  assert.equal(c.STILL_MINUTES, web.STILL_MINUTES);
});

test('pauseIsActivity: bara en paus mitt i avsnittet, inte spelarens egen i slutet eller vid buffring', { skip }, () => {
  assert.equal(c.pauseIsActivity({ ready: true, ended: false, pos: 600, duration: 1300 }), true, 'paus mitt i');
  assert.equal(c.pauseIsActivity({ ready: true, ended: true, pos: 600, duration: 1300 }), false, 'avsnittet tog slut');
  assert.equal(c.pauseIsActivity({ ready: true, ended: false, pos: 1299, duration: 1300 }), false, 'sista sekunden: spelaren pausar själv');
  assert.equal(c.pauseIsActivity({ ready: true, ended: false, pos: 1298, duration: 1300 }), true);
  assert.equal(c.pauseIsActivity({ ready: false, ended: false, pos: 600, duration: 1300 }), false, 'laddar eller buffrar');
  assert.equal(c.pauseIsActivity({ ready: true, ended: false, pos: 600, duration: 0 }), true, 'okänd längd');
  assert.equal(c.pauseIsActivity({ ready: true, ended: false, pos: 600, duration: NaN }), true);
});
