// iOS/tvOS-appens meny i Fortsätt lyssna (apps/apple/Shared/ListenMenuCore.swift + ListenMenu.swift): Markera som
// färdig, Markera som ej påbörjad och Ta bort från Fortsätt lyssna för ljudböcker och poddavsnitt, med Ångra.
// Swift kompileras inte här (bara i GitHub Actions på macOS, där ListenMenuCoreTests.swift provar kärnan), så:
// - statiska kontroller: rätt sökvägar och kroppar (samma som serverns routes), menyn finns på hyllan, i listorna och
//   på bokens sida, Ångra-raden visas, vyerna laddar om efter ett val och kontraktet har appens nya anrop
// - mot en riktig server: Ångra-stegen som kärnan bygger (ListenMenuCore.undo) ger tillbaka läget före valet
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { freePort } from './helpers/port.js';

const ROOT = path.join(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const shared = (f) => { const p = path.join(ROOT, 'apps', 'apple', 'Shared', f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; };
const core = shared('ListenMenuCore.swift');
const menu = shared('ListenMenu.swift');
const home = shared('Home.swift');
const listen = shared('Listen.swift');
const views = shared('Views.swift');
const contract = JSON.parse(read('test', 'contracts', 'apps.json'));

/** Funktionens kropp i Swift (från namnet till nästa static func) */
function body(src, name) {
  const i = src.indexOf(name);
  assert.ok(i >= 0, `${name} finns`);
  const j = src.indexOf('\n    static func ', i + name.length);
  return src.slice(i, j < 0 ? undefined : j);
}

test('ren kärna: ListenMenuCore.swift använder bara Foundation och provas i CoreTests', () => {
  assert.ok(core, 'apps/apple/Shared/ListenMenuCore.swift finns');
  assert.deepEqual([...core.matchAll(/^import (\w+)/gm)].map(m => m[1]), ['Foundation']);
  const yml = read('apps', 'apple', 'project.yml');
  assert.match(yml, /- path: Shared\/ListenMenuCore\.swift/, 'kärnan ingår i CoreTests');
  assert.ok(fs.existsSync(path.join(ROOT, 'apps', 'apple', 'Tests', 'ListenMenuCoreTests.swift')), 'XCTest för kärnan');
});

test('sökvägarna och kropparna är serverns (samma som filmernas …/watched och …/continue)', () => {
  const routes = read('server', 'routes', 'books.js');
  for (const r of ['/api/audiobooks/book/:bid/watched', '/api/audiobooks/book/:bid/continue', '/api/podcasts/episodes/:eid/watched', '/api/podcasts/episodes/:eid/continue']) {
    assert.ok(routes.includes(`route('POST', '${r}'`), `servern har ${r}`);
  }
  const base = body(core, 'static func base(');
  assert.match(base, /case \.book: return "\/api\/audiobooks\/book\/\\\(id\)"/);
  assert.match(base, /case \.episode: return "\/api\/podcasts\/episodes\/\\\(id\)"/);
  const call = body(core, 'static func call(');
  assert.match(call, /case \.finished: return ListenCall\(path: p \+ "\/watched", watched: true\)/);
  assert.match(call, /case \.notStarted: return ListenCall\(path: p \+ "\/watched", watched: false\)/);
  assert.match(call, /case \.remove: return ListenCall\(path: p \+ "\/continue", hide: true\)/);
  // Kroppen: bara de fält som är satta (watched/hide som Bool, position som tal)
  const b = core.slice(core.indexOf('var body: [String: Any]'));
  assert.match(b, /if let w = watched \{ d\["watched"\] = w \}/);
  assert.match(b, /if let h = hide \{ d\["hide"\] = h \}/);
  assert.match(b, /if let p = position, p > 0 \{ d\["position"\] = p \}/);
});

test('Ångra: samma steg som webbens kortmeny (watched tillbaka, positionen med continue, dold igen)', () => {
  const u = body(core, 'static func undo(');
  assert.match(u, /case \.remove: return \[ListenCall\(path: p \+ "\/continue", hide: false\)\]/, 'ta bort ångras med hide: false (positionen finns kvar)');
  assert.match(u, /guard let prev = prev else \{ return \[\] \}/, 'utan prev (svaret gick inte att läsa) ingen Ångra');
  assert.match(u, /var steps = \[ListenCall\(path: p \+ "\/watched", watched: prev\.done\)\]/);
  assert.match(u, /if let pos = prev\.position, pos > 0 \{ steps\.append\(ListenCall\(path: p \+ "\/continue", hide: false, position: pos\)\) \}/);
  assert.match(u, /if prev\.hidden == true \{ steps\.append\(ListenCall\(path: p \+ "\/continue", hide: true\)\) \}/);
  assert.match(core, /var done: Bool \{ finished == true \|\| played == true \}/, 'ljudbokens finished och avsnittets played');
});

test('valen: färdig om inte redan färdig, ej påbörjad om påbörjad eller färdig, ta bort bara när den kan ligga i hyllan', () => {
  const c = body(core, 'static func choices(');
  assert.match(c, /if !done \{ out\.append\(\.finished\) \}/);
  assert.match(c, /if done \|\| position > 0 \{ out\.append\(\.notStarted\) \}/);
  // Servern visar böcker och avsnitt med position > 30 som inte är färdiga (homeshelves.js, audiobooks.js)
  assert.match(c, /if inShelf \|\| \(!done && position > 30\) \{ out\.append\(\.remove\) \}/);
  assert.match(read('server', 'homeshelves.js'), /q\.played=0 AND q\.position > 30 AND q\.hidden IS NULL/);
});

test('menyn finns i Fortsätt lyssna på startsidan, i Lyssna-fliken, på poddavsnitten och på bokens sida', () => {
  assert.ok(menu, 'apps/apple/Shared/ListenMenu.swift finns');
  const shelf = home.slice(home.indexOf('struct ListeningShelf'), home.indexOf('// MARK: - Min lista'));
  assert.match(shelf, /\.contextMenu \{\s*ListenMenuItems\(model: model, kind: e\.type == "book" \? \.book : \.episode, id: e\.id, position: e\.position \?\? 0, done: false, inShelf: true\)/);
  // Kortet försvinner direkt och kommer tillbaka om valet inte gick igenom; ny data från servern rensar
  assert.match(shelf, /entries\.filter \{ !removed\.contains\(\$0\.key\) \}/);
  assert.match(shelf, /\.onChange\(of: entries\.map\(\\\.key\)\) \{ _ in removed\.removeAll\(\) \}/);
  const row = listen.slice(listen.indexOf('struct EpisodeRow'), listen.indexOf('struct BookView'));
  assert.match(row, /\.contextMenu \{\s*ListenMenuItems\(model: model, kind: \.episode, id: episode\.id, position: episode\.position, done: episode\.played\)/);
  // Menyn också på Apple TV (håll inne Välj), inte bara nedladdningen på iPhone/iPad
  assert.doesNotMatch(row, /#else\s*\.buttonStyle\(\.plain\)\s*\/\/[^\n]*\n\s*\.contextMenu/);
  const lv = listen.slice(listen.indexOf('struct ListenView'), listen.indexOf('struct EpisodeRow'));
  assert.match(lv, /ListenMenuItems\(model: model, kind: \.book, id: b\.id, position: b\.position, done: b\.finished, inShelf: inShelf\)/);
  const bv = listen.slice(listen.indexOf('struct BookView'), listen.indexOf('struct PodcastView'));
  assert.match(bv, /ListenMenuCore\.choices\(position: b\.position, done: b\.finished, inShelf: false\)/);
  assert.match(bv, /ListenActions\.shared\.run\(c, kind: \.book, id: b\.id, model: model\)/);
});

test('efter ett val: Ångra-raden visas och startsidan, Lyssna, boken och podden laddas om', () => {
  assert.match(views, /ListenUndoBar\(\)/, 'Ångra-raden ovanför flikarna (med minispelarna)');
  assert.match(menu, /Button\("Ångra"\)/);
  // Ångra bara för inloggningen som gjorde valet (inte efter profilbyte eller utloggning)
  assert.match(menu, /if let o = la\.offer, o\.owner == model\.token/);
  assert.match(menu, /guard let o = offer, o\.owner == model\.token else \{ offer = nil; return \}/);
  const reload = /\.onChange\(of: listenGen\.generation\) \{ _ in Task \{ await load\(\) \} \}/;
  const hv = views.slice(views.indexOf('struct HomeView'), views.indexOf('// MARK: - Bibliotek och sök'));
  assert.match(hv, reload, 'startsidan');
  assert.match(listen.slice(listen.indexOf('struct ListenView'), listen.indexOf('struct EpisodeRow')), reload, 'Lyssna-fliken');
  assert.match(listen.slice(listen.indexOf('struct BookView'), listen.indexOf('struct PodcastView')), reload, 'bokens sida');
  assert.match(listen.slice(listen.indexOf('struct PodcastView'), listen.indexOf('struct SpokenMiniPlayer')), reload, 'poddens sida');
});

test('kontraktet: appens fyra nya anrop med källa i appkoden', () => {
  for (const k of ['POST /api/audiobooks/book/:bid/watched', 'POST /api/audiobooks/book/:bid/continue', 'POST /api/podcasts/episodes/:eid/watched', 'POST /api/podcasts/episodes/:eid/continue']) {
    const e = contract.endpoints[k]?.ios;
    assert.ok(e, `${k} saknas i test/contracts/apps.json`);
    const m = /^apps\/apple\/Shared\/(\w+\.swift):(\d+)/.exec(e.källa);
    assert.ok(m, `${k}: källa ${e.källa}`);
    const line = shared(m[1]).split('\n')[+m[2] - 1] || '';
    assert.match(line, /model\.post\(c\.path, c\.body\)|ListenCall\(/, `${k}: raden ${m[1]}:${m[2]} gör anropet (${line.trim()})`);
  }
  assert.deepEqual(contract.typer['ListenWatchedReply.ios']?.optional?.prev, '@ListenPrev.ios');
});

// ---------- Ångra-stegen mot en riktig server ----------
// Samma steg som ListenMenuCore.undo (kontrollerat ovan): [watched: prev.done], continue { hide: false, position } när
// positionen var > 0, och continue { hide: true } när boken var dold.
function undoSteps(base, choice, prev) {
  if (choice === 'remove') return [[base + '/continue', { hide: false }]];
  if (!prev) return [];
  const steps = [[base + '/watched', { watched: !!(prev.finished || prev.played) }]];
  if (prev.position > 0) steps.push([base + '/continue', { hide: false, position: prev.position }]);
  if (prev.hidden) steps.push([base + '/continue', { hide: true }]);
  return steps;
}

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-applelisten-'));
const MEDIA = path.join(TMP, 'media'), CONFIG = path.join(TMP, 'config');
let PORT = 0, B = ''; // sätts i before(), inte på toppnivå efter första test()
const PW = 'Testlösen-2026!';
let srv, token = '';
const S = {};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function req(p, { method = 'GET', body, tok = token } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
}
const post = async (p, body) => { const r = await req(p, { method: 'POST', body }); assert.equal(r.status, 200, `${p} ${JSON.stringify(body)}: ${JSON.stringify(r.data)}`); return r.data; };
const listening = async () => (await req('/api/home')).data.listening.map(x => `${x.type}:${x.id}`);
/** Gör valet som appen och sedan Ångra-stegen; ger läget före, efter valet och efter Ångra */
async function roundTrip(base, choice, state) {
  const before = await state();
  const r = await post(base + (choice === 'remove' ? '/continue' : '/watched'), choice === 'remove' ? { hide: true } : { watched: choice === 'finished' });
  const mid = await state();
  for (const [p, b] of undoSteps(base, choice, r.prev)) await post(p, b);
  return { before, mid, after: await state() };
}

before(async () => {
  PORT = await freePort(); B = `http://127.0.0.1:${PORT}`;
  if (!hasFfmpeg) return;
  fs.mkdirSync(MEDIA, { recursive: true });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(TMP, 'tc'), HTTPS_PORT: String(PORT + 1), TMDB_API_KEY: '', WATCH_FILES: '0', BOOK_METADATA: '0' },
    stdio: ['ignore', 'inherit', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fs.rmSync(TMP, { recursive: true, force: true }); });
const t = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);

t('förberedelse: en påbörjad bok, en utläst bok och ett påbörjat poddavsnitt', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  token = (await req('/api/login', { method: 'POST', body: { name: 'admin', password: PW, app: true }, tok: '' })).data.token;
  for (let i = 0; i < 60; i++) { if ((await req('/api/scan')).data.last) break; await sleep(250); }
  const db = new DatabaseSync(path.join(CONFIG, 'braxhn-tv.db'));
  db.exec('PRAGMA busy_timeout=5000');
  const uid = db.prepare("SELECT id FROM users WHERE name='admin'").get().id;
  const now = Math.floor(Date.now() / 1000);
  const lib = Number(db.prepare(`INSERT INTO libraries(name,type,path) VALUES('Ljudböcker','audiobook',?)`).run(path.join(MEDIA, 'saknas')).lastInsertRowid);
  const ins = db.prepare('INSERT INTO books(library_id,key,title,sort_title,author,duration,added) VALUES(?,?,?,?,?,36000,?)');
  [S.a, S.done] = ['Mio min Mio', 'Ronja'].map(n => Number(ins.run(lib, '/b/' + n, n, n.toLowerCase(), 'Författare', now).lastInsertRowid));
  db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,?,?)').run(uid, S.a, 1000, 0, now - 10);
  db.prepare('INSERT INTO book_progress(user_id,book_id,position,finished,updated) VALUES(?,?,?,?,?)').run(uid, S.done, 0, 1, now - 20);
  db.exec(`INSERT INTO podcasts(id,url,title,added) VALUES(1,'https://example.invalid/feed','Testpodden',${now})`);
  db.exec(`INSERT INTO podcast_episodes(id,podcast_id,guid,title,duration,url,added) VALUES(1,1,'g1','Avsnitt ett',3600,'https://example.invalid/1.mp3',${now})`);
  db.prepare('INSERT INTO podcast_progress(user_id,episode_id,position,played,updated) VALUES(?,1,1200,0,?)').run(uid, now - 40);
  db.close();
  S.ep = 1;
  assert.deepEqual(await listening(), [`book:${S.a}`, 'podcast:1']);
});

const bookState = (id) => async () => {
  const b = (await req(`/api/audiobooks/book/${id}`)).data;
  return { position: b.position, finished: b.finished, shelf: (await listening()).includes(`book:${id}`) };
};
const epState = (id) => async () => {
  const e = (await req(`/api/podcasts/episodes/${id}`)).data;
  return { position: e.position, played: e.played, shelf: (await listening()).includes(`podcast:${id}`) };
};

t('ljudbok: färdig, ej påbörjad och ta bort – Ångra ger tillbaka position och plats i hyllan', async () => {
  const base = `/api/audiobooks/book/${S.a}`;
  const start = { position: 1000, finished: false, shelf: true };
  let r = await roundTrip(base, 'finished', bookState(S.a));
  assert.deepEqual(r.before, start);
  assert.deepEqual(r.mid, { position: 0, finished: true, shelf: false });
  assert.deepEqual(r.after, start);
  r = await roundTrip(base, 'notStarted', bookState(S.a));
  assert.deepEqual(r.mid, { position: 0, finished: false, shelf: false });
  assert.deepEqual(r.after, start);
  r = await roundTrip(base, 'remove', bookState(S.a));
  assert.deepEqual(r.mid, { position: 1000, finished: false, shelf: false });
  assert.deepEqual(r.after, start);
});

t('ljudbok: en utläst bok som markeras ej påbörjad blir utläst igen med Ångra', async () => {
  const r = await roundTrip(`/api/audiobooks/book/${S.done}`, 'notStarted', bookState(S.done));
  assert.deepEqual(r.before, { position: 0, finished: true, shelf: false });
  assert.deepEqual(r.mid, { position: 0, finished: false, shelf: false });
  assert.deepEqual(r.after, r.before);
});

t('ljudbok: borttagen ur hyllan och sedan färdig på bokens sida – Ångra lämnar den borttagen med positionen kvar', async () => {
  const base = `/api/audiobooks/book/${S.a}`;
  await post(base + '/continue', { hide: true });
  const r = await roundTrip(base, 'finished', bookState(S.a));
  assert.deepEqual(r.before, { position: 1000, finished: false, shelf: false });
  assert.deepEqual(r.after, r.before);
  await post(base + '/continue', { hide: false });
  assert.deepEqual(await bookState(S.a)(), { position: 1000, finished: false, shelf: true });
});

t('poddavsnitt: lyssnat, ej påbörjat och ta bort – Ångra ger tillbaka läget', async () => {
  const base = `/api/podcasts/episodes/${S.ep}`;
  const start = { position: 1200, played: false, shelf: true };
  let r = await roundTrip(base, 'finished', epState(S.ep));
  assert.deepEqual(r.before, start);
  assert.deepEqual(r.mid, { position: 0, played: true, shelf: false });
  assert.deepEqual(r.after, start);
  r = await roundTrip(base, 'notStarted', epState(S.ep));
  assert.deepEqual(r.mid, { position: 0, played: false, shelf: false });
  assert.deepEqual(r.after, start);
  r = await roundTrip(base, 'remove', epState(S.ep));
  assert.deepEqual(r.mid, { position: 1200, played: false, shelf: false });
  assert.deepEqual(r.after, start);
});
