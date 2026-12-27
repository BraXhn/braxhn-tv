// Notisen i iPhone- och iPad-appen när ett eget feedbackärende uppdateras (apps/apple/Shared/SupportNotifyCore.swift,
// SupportWatch.swift). Swift kompileras inte här (bara i GitHub Actions, där Tests/SupportNotifyCoreTests.swift kör
// kärnan). Här: statiska kontroller av projektet och av att appen och servern talar om samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const core = read('apps', 'apple', 'Shared', 'SupportNotifyCore.swift');
const watch = read('apps', 'apple', 'Shared', 'SupportWatch.swift');
const project = read('apps', 'apple', 'project.yml');
const server = read('server', 'support.js');

test('projektet: kärnan provas i CoreTests, bakgrundskontrollen är tillåten med samma id som i koden', () => {
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/SupportNotifyCore\.swift/);
  assert.ok(fs.existsSync(path.join(ROOT, 'apps', 'apple', 'Tests', 'SupportNotifyCoreTests.swift')));
  const id = /static let taskId = "([^"]+)"/.exec(core)?.[1];
  assert.ok(id, 'taskId i kärnan');
  const ios = project.slice(project.indexOf('\n  BraXhnTV-iOS:'), project.indexOf('\n  BraXhnTV-tvOS:'));
  assert.match(ios, new RegExp(`BGTaskSchedulerPermittedIdentifiers: \\[${id.replace(/\./g, '\\.')}\\]`));
  assert.match(ios, /UIBackgroundModes: \[[^\]]*\bfetch\b[^\]]*\]/);
  assert.match(ios, /UIBackgroundModes: \[[^\]]*\baudio\b[^\]]*\]/, 'ljudet i bakgrunden finns kvar');
  // Bara iPhone och iPad: Apple TV har inga notiser och ingen bakgrundskontroll
  const tv = project.slice(project.indexOf('\n  BraXhnTV-tvOS:'), project.indexOf('\n  CoreTests:'));
  assert.doesNotMatch(tv, /BGTaskSchedulerPermittedIdentifiers|fetch/);
});

test('appen frågar om notiser först efter ett skickat ärende eller i Mina ärenden – aldrig vid start', () => {
  const shared = path.join(ROOT, 'apps', 'apple', 'Shared');
  for (const f of fs.readdirSync(shared).filter(f => f.endsWith('.swift'))) {
    const src = fs.readFileSync(path.join(shared, f), 'utf8');
    if (f !== 'SupportWatch.swift') assert.doesNotMatch(src, /requestAuthorization/, f);
    if (!['SupportWatch.swift', 'FeedbackViews.swift'].includes(f)) assert.doesNotMatch(src, /askPermission\(/, f);
  }
  assert.match(watch, /authorizationStatus == \.notDetermined/);
  // Notisen syns även när appen är öppen
  assert.match(watch, /completionHandler\(\[\.banner/);
});

test('notisens rubriker: varje status som servern kan ge i lastUpdate har en egen text', () => {
  const statuses = new Set([...server.matchAll(/news\(r, [^,]+, '(\w+)'/g)].map(m => m[1]));
  // teamUpdate sparar teamets status (TEAM_STATUS)
  for (const s of /export const TEAM_STATUS = \[([^\]]*)\]/.exec(server)[1].matchAll(/'(\w+)'/g)) statuses.add(s[1]);
  assert.deepEqual([...statuses].sort(), ['approved', 'fixed', 'needinfo', 'rejected', 'reopened', 'working']);
  const headline = core.slice(core.indexOf('static func headline'), core.indexOf('static func body'));
  for (const s of statuses) assert.match(headline, new RegExp(`"${s}"`), `${s} i headline`);
  const cases = [...core.slice(core.indexOf('enum Headline'), core.indexOf('static func headline')).matchAll(/case (\w+)/g)].map(m => m[1]);
  const title = watch.slice(watch.indexOf('static func title'));
  for (const c of cases) assert.match(title, new RegExp(`case \\.${c}\\b`), `rubrik för ${c}`);
});
