// Omdömen i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/ReviewsCore.swift och Reviews.swift), som webben
// (web/js/ui/reviews.js) och servern (server/reviews.js). Swift kompileras inte här (bara i GitHub Actions, där
// Tests/ReviewsCoreTests.swift kör kärnan). Här: statiska kontroller av att appen, servern och kontraktet talar om
// samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('ReviewsCore.swift');
const view = shared('Reviews.swift');
const detail = shared('DetailView.swift');
const project = read('apps', 'apple', 'project.yml');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));
const server = read('server', 'reviews.js');

test('ren kärna: ReviewsCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/ReviewsCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'ReviewsCoreTests.swift'), /final class ReviewsCoreTests: XCTestCase/);
});

test('samma gränser som servern', () => {
  const [, text, reply] = /export const MAX_TEXT = (\d+), MAX_REPLY = (\d+)/.exec(server);
  assert.match(core, new RegExp(`static let maxText = ${text}\\b`));
  assert.match(core, new RegExp(`static let maxReply = ${reply}\\b`));
});

test('fälten som appen avkodar skickas av servern (listFor)', () => {
  const lf = server.slice(server.indexOf('export function listFor'), server.indexOf('export function summaryOf'));
  for (const f of ['itemId', 'count', 'average', 'canWrite', 'maxText', 'maxReply', 'reviews', 'stars', 'text', 'created', 'updated', 'by', 'mine', 'canDelete', 'replies']) {
    assert.match(lf, new RegExp(`\\b${f}\\b`), `servern skickar ${f}`);
    assert.match(core, new RegExp(`(let|var) ${f}:`), `appen avkodar ${f}`);
  }
});

test('kontraktet: anropen med källa i appkoden (raden gör anropet)', () => {
  const want = {
    'GET /api/items/:id/reviews': /model\.get\("\/api\/items\/\\\(itemId\)\/reviews"\)/,
    'PUT /api/items/:id/reviews': /model\.put\("\/api\/items\/\\\(itemId\)\/reviews", payload\)/,
    'DELETE /api/reviews/:rid': /model\.delete\("\/api\/reviews\/\\\(r\.id\)"\)/,
    'POST /api/reviews/:rid/replies': /model\.post\("\/api\/reviews\/\\\(r\.id\)\/replies"/,
    'DELETE /api/reviews/:rid/replies/:cid': /model\.delete\("\/api\/reviews\/\\\(r\.id\)\/replies\/\\\(c\.id\)"\)/
  };
  for (const [k, re] of Object.entries(want)) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    assert.equal(e.svar, '@Reviews.ios');
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(loc, `${k}: källa ${e.källa}`);
    const line = shared(loc[1]).split('\n')[+loc[2] - 1] || '';
    assert.match(line, re, `${k}: raden ${loc[1]}:${loc[2]} gör anropet (${line.trim()})`);
  }
  for (const [t, name] of [['Reviews.ios', 'ReviewList'], ['Review.ios', 'Review'], ['ReviewReply.ios', 'ReviewReply'], ['ReviewAuthor.ios', 'ReviewAuthor']]) {
    const loc = /ReviewsCore\.swift:(\d+)/.exec(contract.typer[t]?.källa || '');
    assert.ok(loc, t);
    assert.match(core.split('\n')[+loc[1] - 1], new RegExp(`^struct ${name}: Decodable`), `${t}: raden är struct ${name}`);
  }
});

test('titelsidan: Omdömen på film och serie men inte på avsnitt, barnprofiler skriver inte', () => {
  assert.match(detail, /if !it\.isEpisode \{ ReviewsSection\(itemId: it\.id\) \}/);
  assert.match(view, /if d\.canWrite \{/);
  assert.match(view, /Barnprofiler kan läsa omdömen men inte skriva egna\./);
  // Apple TV: kan bläddra fram till svaren och skriva med systemets textfält
  assert.match(view, /\.tvFocusable\(\)/);
  assert.match(view, /TextField\([^\n]*axis: \.vertical\)/);
});
