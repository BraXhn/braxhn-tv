// Önska filmer och serier i iPhone-, iPad- och Apple TV-appen (apps/apple/Shared/RequestsCore.swift, Requests.swift),
// som webben (web/js/views/requests.js, web/js/reqstatus.js). Swift kompileras inte här (bara i GitHub Actions, där
// Tests/RequestsCoreTests.swift kör kärnan). Här: statiska kontroller av att appen, servern, webben och kontraktet talar
// om samma saker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => read('apps', 'apple', 'Shared', f);
const core = shared('RequestsCore.swift');
const views = shared('Requests.swift');
const project = read('apps', 'apple', 'project.yml');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

test('ren kärna: RequestsCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/RequestsCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'RequestsCoreTests.swift'), /final class RequestsCoreTests: XCTestCase/);
});

test('samma statusar och nedladdningslägen som servern och webben', () => {
  const web = read('web', 'js', 'views', 'requests.js');
  const statuses = [...(/REQ_STATUS = \{([\s\S]*?)\};/.exec(web)?.[1] || '').matchAll(/(\w+): \[t\('([^']+)'\)/g)].map(m => [m[1], m[2]]);
  assert.ok(statuses.length >= 6, 'hittar webbens statusar');
  for (const [k, text] of statuses) assert.ok(core.includes(`case "${k}": return tr("${text}")`), `status ${k}: ${text}`);
  const reqstatus = read('web', 'js', 'reqstatus.js');
  const states = [...reqstatus.matchAll(/case '(\w+)':/g)].map(m => m[1]);
  assert.ok(states.length >= 10);
  const dl = core.slice(core.indexOf('static func downloadText'), core.indexOf('static func episodeText'));
  for (const s of states) assert.ok(dl.includes(`case "${s}"`), `nedladdningsläget ${s}`);
  // Fälten i svaren (reqShape och sökningen i server/routes/integrations.js)
  const srv = read('server', 'routes', 'integrations.js');
  for (const f of ['canRequest', 'radarr', 'sonarr', 'autoApprove', 'all', 'items']) assert.match(srv, new RegExp(`\\b${f}:`), f);
  for (const f of ['inLibrary', 'request', 'requestId', 'streaming']) assert.match(srv, new RegExp(`${f}: `), f);
  for (const f of ['case canRequest, radarr, sonarr, autoApprove, all, items', 'case id, kind, title, original, year, overview, poster, backdrop, inLibrary, request, requestId, streaming',
    'case id, kind, tmdbId, title, year, poster, overview, status, note, user, userId, created, steps, pushed']) assert.ok(core.includes(f), f);
});

test('kontraktet: varje anrop i Requests.swift med rätt rad', () => {
  const want = {
    'GET /api/requests': /get\("\/api\/requests"\)/,
    'GET /api/requests/search': /get\("\/api\/requests\/search"/,
    'GET /api/requests/popular': /get\("\/api\/requests\/popular"/,
    'POST /api/requests': /post\("\/api\/requests", RequestsCore\.body/,
    'GET /api/requests/progress': /get\("\/api\/requests\/progress"/,
    'DELETE /api/requests/:rid': /delete\("\/api\/requests\/\\\(id\)"\)/,
    'POST /api/requests/:rid/approve': /post\("\/api\/requests\/\\\(id\)\/approve"\)/,
    'POST /api/requests/:rid/decline': /post\("\/api\/requests\/\\\(id\)\/decline", \["note": note\]\)/,
  };
  for (const [k, re] of Object.entries(want)) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(loc, `${k}: källa ${e.källa}`);
    const line = shared(loc[1]).split('\n')[+loc[2] - 1] || '';
    assert.match(line, re, `${k}: raden ${loc[1]}:${loc[2]} gör anropet (${line.trim()})`);
  }
  for (const [n, re] of [['RequestItem.ios', /struct Request: /], ['RequestsOverview.ios', /struct Overview: /], ['RequestHit.ios', /struct Hit: /], ['RequestProgress.ios', /struct ProgressReply: /]]) {
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(contract.typer[n].källa);
    assert.match(shared(loc[1]).split('\n')[+loc[2] - 1] || '', re, n);
  }
});

test('vägarna dit: bara när profilen får önska, och notisen öppnar Önskningar', () => {
  const v = shared('Views.swift'), browse = shared('Browse.swift'), app = shared('BraXhnTVApp.swift');
  assert.match(v.slice(v.indexOf('struct MoreView'), v.indexOf('// MARK: - Inloggning')), /if canRequest \{ RequestsRow\(\) \}[\s\S]*canRequest = await model\.canRequest\(\)/);
  assert.match(v.slice(v.indexOf('struct SettingsView')), /#if os\(tvOS\)[\s\S]*if canRequest \{[\s\S]*RequestsRow\(\)/);
  // Sök: förslag att önska under träffarna (med vägen till Önskningar längst ner), och på Apple TV knappen Önska överst
  const search = browse.slice(browse.indexOf('struct SearchView'));
  assert.match(search, /if canRequest \{ RequestSuggestions\(query:/);
  assert.match(search, /#if os\(tvOS\)\s*\/\/[^\n]*\n\s*if canRequest \{ RequestsShortcut\(query: query[^)]*\)\) \}\s*#endif/);
  assert.match(shared('RequestSuggest.swift'), /RequestsPrompt\(query: query\)/);
  assert.match(views, /guard isLoggedIn, user\?\.kid != true else \{ return false \}/);
  // Push från servern: { kind: 'request', id } öppnar Önskningar med raden markerad
  assert.match(shared('PushCore.swift'), /kind == "request" \? \.request\(i\)/);
  assert.match(shared('SupportWatch.swift'), /case \.request\(let rid\) = PushCore\.target\(info\)[^\n]*RequestsWatch\.shared\.show\(request: rid\)/);
  assert.match(shared('Push.swift'), /case \.request\(let rid\) = PushCore\.target\(info\) \{ RequestsWatch\.shared\.show\(request: rid\)/);
  assert.match(app, /requestsWatch\.opening[\s\S]*RequestsView\(focus: o\.id\)/);
  assert.match(read('apps', 'apple', 'Tests', 'PushCoreTests.swift'), /\.request\(4\)/);
  // Betrodda profiler: "Godkänns direkt" när autoApprove är true
  assert.match(views, /RequestsCore\.autoText\(o, tr: L\)/);
});

test('sidan: sökning medan man skriver, affischkort med bricka, detaljark och grupperna i Mina önskemål', () => {
  // Sökningen startar en stund efter sista tangenten (RequestsCore.searchDelay) och bara med minst två tecken
  assert.match(views, /\.task\(id: "\\\(kind\)\|\\\(query\)"\) \{ await searchWhileTyping\(\) \}/);
  assert.match(views, /RequestsCore\.searchDelay/);
  assert.match(views, /RequestsCore\.shouldSearch\(query\)/);
  // Förslagen innan man sökt, brickan på korten och detaljarket
  assert.match(views, /model\.popularRequests\(kind: k\)/);
  assert.match(views, /RequestsCore\.badge\(for: h, download:/);
  assert.match(views, /\.sheet\(item: \$selected\)/);
  assert.match(views, /RequestsCore\.grouped\(o\.items, admin: o\.all\)/);
  // Notisen rullar till raden: ForEach har platsen som id (fungerar i LazyVStack)
  assert.match(views, /ForEach\(g\.items, id: \\\.anchor\)/);
  assert.match(views, /proxy\.scrollTo\(Self\.anchor\(focus\)/);
  // Servern: förslagen har samma form som sökningen
  const srv = read('server', 'routes', 'integrations.js');
  assert.match(srv, /route\('GET', '\/api\/requests\/popular'[\s\S]*?requestHits\(c, kind, hit\.list\)/);
  assert.match(srv, /route\('GET', '\/api\/requests\/search'[\s\S]*?requestHits\(c, kind, await tmdbSearch/);
});

test('notiser utan push: samma kontroll som ärendena, samma texter som serverns push', () => {
  const watch = shared('SupportWatch.swift');
  assert.match(watch, /let ok = await runSupport\(server: server, profile: profile, fetch: fetch\)\n\s+await runRequests\(server: server, profile: profile, fetch: fetch\)/);
  assert.match(watch, /fetch\("\/api\/requests"\)[\s\S]*o\.canRequest[\s\S]*RequestsCore\.newSteps\(o\.items, profile: profile/);
  assert.match(watch, /content\.threadIdentifier = "requests"\n\s+content\.userInfo = RequestsCore\.noteInfo\(n\)/);
  // Ingen ny bakgrundsuppgift: samma som ärendena
  assert.equal([...watch.matchAll(/forTaskWithIdentifier:/g)].length, 1);
  // Texterna i server/arr.js (PUSH) – {title} blir %@
  const arr = read('server', 'arr.js');
  const push = /const PUSH = \{([\s\S]*?)\n\};/.exec(arr)?.[1] || '';
  const pairs = [...push.matchAll(/(\w+): \(t\) => \(\{ title: msg\('([^']+)'\), body: msg\('([^']+)'/g)];
  assert.equal(pairs.length, 4, 'hittar serverns fyra steg');
  for (const [, step, title, body] of pairs) {
    assert.ok(core.includes(`"${step}"`), step);
    assert.ok(core.includes(`tr("${title}")`), `${step}: ${title}`);
    assert.ok(core.includes(`tr("${body.replace('{title}', '%@')}")`), `${step}: ${body}`);
  }
  assert.match(read('server', 'routes', 'integrations.js'), /arr\.stepsOf\(r\)/);
});

test('förslagen i Sök: ren kärna i CoreTests, samma fält som servern, anropen i kontraktet med rätt rad', () => {
  const sc = shared('RequestSuggestCore.swift'), sv = shared('RequestSuggest.swift');
  assert.deepEqual([...sc.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const tests = project.slice(project.indexOf('\n  CoreTests:'));
  assert.match(tests.slice(0, tests.indexOf('\n    settings:')), /- path: Shared\/RequestSuggestCore\.swift/);
  assert.match(read('apps', 'apple', 'Tests', 'RequestSuggestCoreTests.swift'), /final class RequestSuggestCoreTests: XCTestCase/);
  // Fälten som servern skickar (server/routes/integrations.js och server/podcasts.js) och appen läser
  const srv = read('server', 'routes', 'integrations.js');
  for (const f of ['movies', 'shows', 'podcasts', 'music', 'musicNote']) assert.match(srv, new RegExp(`\\b${f}[,:}]`), f);
  for (const f of ['case movies, shows, podcasts, music, musicNote', 'case title, author, feed, genre, episodes, art, added',
    'case kind, mbid, title, artist, year, type, overview, poster, inLibrary, request, song, single']) assert.ok(sc.includes(f), f);
  for (const note of ['noAlbum', 'notInLidarr']) { assert.ok(sc.includes(`case "${note}"`), note); assert.ok(read('server', 'songalbum.js').includes(`'${note}'`), note); }
  const want = {
    'GET /api/requests/suggest': /get\("\/api\/requests\/suggest"/,
    'POST /api/music-requests': /post\("\/api\/music-requests", RequestSuggestCore\.body/,
    'POST /api/podcasts': /post\("\/api\/podcasts", \["url": p\.feed\]\)/,
  };
  for (const [k, re] of Object.entries(want)) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas för iOS i test/contracts/apps.json`);
    const loc = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.match(shared(loc[1]).split('\n')[+loc[2] - 1] || '', re, `${k}: raden ${loc[1]}:${loc[2]}`);
  }
  // Bara profiler som får önska: SearchView visar förslagen bara när canRequest, servern svarar 403 annars
  assert.match(srv, /if \(!media && !music\) return fail\(c\.res, 403/);
  assert.match(sv, /model\.requestSuggestions\(q, only: only\)/);
});
