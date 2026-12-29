// Push till den som önskade (server/arr.js requestPushMessage): texterna per steg och att bara titeln följer med.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir } from './helpers/tmp.js';

process.env.CONFIG_DIR = tmpDir('bxtv-reqpush-');
const { requestPushMessage } = await import('../server/arr.js');
const { resolve } = await import('../server/i18n.js');

const r = { id: 7, title: 'Dune', year: 2021, overview: 'hemlig beskrivning', user_name: 'Kim' };
test('ett meddelande per steg, med titel och år', () => {
  for (const step of ['approved', 'declined', 'downloading', 'available']) {
    const m = requestPushMessage(r, step);
    assert.ok(m, step);
    assert.deepEqual(m.data, { kind: 'request', id: 7 });
    assert.equal(m.threadId, 'requests');
    assert.equal(m.collapseId, `request-7-${step}`);
    const body = resolve('sv', m.body);
    assert.match(body, /Dune \(2021\)/);
    assert.doesNotMatch(body + resolve('sv', m.title), /hemlig|Kim/, 'bara titeln, aldrig mer');
    assert.notEqual(resolve('en', m.title), resolve('sv', m.title), 'engelsk text finns');
  }
  assert.match(resolve('sv', requestPushMessage(r, 'downloading').title), /Nedladdningen har börjat/);
  assert.match(resolve('sv', requestPushMessage(r, 'available').title), /Finns nu att titta på/);
});
test('okänt steg eller ingen önskan ger inget', () => {
  assert.equal(requestPushMessage(r, 'nej'), null);
  assert.equal(requestPushMessage(null, 'approved'), null);
  assert.match(resolve('sv', requestPushMessage({ id: 1, title: 'Utan år' }, 'approved').body), /^Utan år ska/);
});
