// Readarr (böcker) mot en låtsad Readarr (lokal http-server med två instanser: e-böcker under /eb och ljudböcker
// under /ab, som en Readarr med URL-bas): inställningarna (nyckeln lämnas aldrig ut, anslutningstest med profiler och
// rotmappar), sökningen (böcker och författare, "finns redan" i biblioteket, omslag via servern), önskan → boken läggs
// till med författaren (bara den boken bevakas, sökning direkt) eller under en befintlig författare, godkännande,
// barnprofiler, nedladdningsstatus ur kön och webhooken → skanning av rätt bibliotek → önskan blir "available".
// Kräver ffmpeg (ljudboken och omslagen) som övriga servertester.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { epub, png } from './helpers/ebook-fixtures.js';
import { freePort } from './helpers/port.js';

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'bxtv-readarr-'));
const MEDIA = path.join(ROOT, 'media'), CONFIG = path.join(ROOT, 'config');
const EB = path.join(MEDIA, 'E-böcker'), AB = path.join(MEDIA, 'Ljudböcker');
const PORT = await freePort();
const B = `http://127.0.0.1:${PORT}`;
const PW = 'Testlösen-2026!r';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let srv;
const S = {};

// ---------- låtsad Readarr ----------
const KEY = { eb: 'nyckel-eb', ab: 'nyckel-ab' };
const calls = [];
const author = (id, name) => ({ foreignAuthorId: id, authorName: name, titleSlug: id, images: [] });
const BOOKS = [
  { foreignBookId: 'b-pippi', title: 'Pippi Långstrump', releaseDate: '1945-11-26T00:00:00Z', overview: '<p>Världens starkaste flicka.</p>', pageCount: 160,
    images: [{ coverType: 'cover', url: '/MediaCover/Books/1/cover.png' }], author: author('a-astrid', 'Astrid Lindgren'),
    editions: [{ foreignEditionId: 'e-pippi', title: 'Pippi Långstrump', monitored: true }] },
  { foreignBookId: 'b-mio', title: 'Mio, min Mio', releaseDate: '1954-01-01T00:00:00Z', overview: 'Om Bo Vilhelm Olsson.',
    images: [{ coverType: 'cover', url: '/MediaCover/Books/2/cover.png' }], author: author('a-astrid', 'Astrid Lindgren'), editions: [{ foreignEditionId: 'e-mio', monitored: true }] },
  { foreignBookId: 'b-lejon', title: 'Bröderna Lejonhjärta', releaseDate: '1973-01-01T00:00:00Z', overview: 'Nangijala.',
    images: [], author: author('a-astrid', 'Astrid Lindgren'), editions: [{ foreignEditionId: 'e-lejon', monitored: true }] },
  { foreignBookId: 'b-hobbit', title: 'Bilbo: En hobbits äventyr', releaseDate: '1937-09-21T00:00:00Z', overview: 'Dit och tillbaka igen.',
    images: [], author: author('a-tolkien', 'J.R.R. Tolkien'), editions: [{ foreignEditionId: 'e-hobbit', monitored: true }] }
];
// Varje instans har sitt eget innehåll: författare och böcker som lagts till
const inst = { eb: { authors: [], books: [], queue: [] }, ab: { authors: [], books: [], queue: [] } };
let nextId = 10;
const fake = http.createServer((q, r) => {
  let body = ''; q.on('data', d => body += d);
  q.on('end', () => {
    const J = (o, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(o)); };
    const m = /^\/(eb|ab)(\/.*)$/.exec(q.url);
    if (!m) return J({ message: 'okänd' }, 404);
    const [, which, rest] = m, I = inst[which];
    if (q.headers['x-api-key'] !== KEY[which]) return J({ message: 'Unauthorized' }, 401);
    const u = new URL(rest, 'http://x');
    const b = body ? JSON.parse(body) : null;
    calls.push({ which, m: q.method, p: u.pathname, q: u.search, b });
    if (u.pathname.startsWith('/MediaCover/')) { r.writeHead(200, { 'Content-Type': 'image/png' }); return r.end(png(20, 30)); }
    const p = u.pathname.replace(/^\/api\/v1/, '');
    const term = (u.searchParams.get('term') || '').toLowerCase();
    // Sökträffen som Readarr visar den: id finns om boken redan ligger i instansen
    const view = (bk) => { const own = I.books.find(x => x.foreignBookId === bk.foreignBookId); return own ? { ...bk, id: own.id, monitored: own.monitored, authorId: own.authorId } : bk; };
    const match = (bk) => term.split(/\s+/).filter(Boolean).every(w => (bk.title + ' ' + bk.author.authorName).toLowerCase().includes(w));
    if (p === '/system/status') return J({ appName: 'Readarr', version: '0.4.18.2805' });
    if (p === '/qualityprofile') return J([{ id: 3, name: which === 'eb' ? 'eBook' : 'Spoken' }, { id: 4, name: 'Any' }]);
    if (p === '/metadataprofile') return J([{ id: 7, name: 'Standard' }]);
    if (p === '/rootfolder') return J([{ path: which === 'eb' ? '/books/' : '/audiobooks/', freeSpace: 2e12 }]);
    if (p === '/search') {
      if (term === 'lindgren') return J([{ foreignId: 'a-astrid', author: author('a-astrid', 'Astrid Lindgren'), id: 1 }]);
      return J(BOOKS.filter(match).map((bk, i) => ({ foreignId: bk.foreignBookId, book: view(bk), id: i + 1 })));
    }
    if (p === '/book/lookup') return J(BOOKS.filter(bk => match(bk) || term.includes(bk.author.authorName.toLowerCase())).map(view));
    if (p === '/author' && q.method === 'GET') return J(I.authors);
    if (p === '/book' && q.method === 'GET') return J(I.books.filter(x => x.authorId === +u.searchParams.get('authorId')));
    if (p === '/book' && q.method === 'POST') {
      if (I.books.some(x => x.foreignBookId === b.foreignBookId)) return J([{ errorMessage: 'This book has already been added' }], 400);
      let a = I.authors.find(x => x.foreignAuthorId === b.author.foreignAuthorId);
      if (!a) { a = { ...b.author, id: nextId++, path: `${b.author.rootFolderPath.replace(/\/$/, '')}/${b.author.authorName}` }; I.authors.push(a); }
      const bk = { ...b, id: nextId++, authorId: a.id, monitored: b.monitored };
      I.books.push(bk);
      return J(bk, 201);
    }
    if (p === '/book/monitor' && q.method === 'PUT') { for (const x of I.books) if (b.bookIds.includes(x.id)) x.monitored = b.monitored; return J([], 202); }
    if (p === '/command' && q.method === 'POST') return J({ id: 1, name: b.name }, 201);
    if (p === '/queue') return J({ page: 1, totalRecords: I.queue.length, records: I.queue });
    J({ message: 'NotFound' }, 404);
  });
}).listen(0);
await new Promise(r => fake.once('listening', r));
const FAKE = `http://127.0.0.1:${fake.address().port}`;

async function req(p, { method = 'GET', body, tok = S.admin } = {}) {
  const h = {};
  if (tok) h.authorization = 'Bearer ' + tok;
  if (body) h['content-type'] = 'application/json';
  const r = await fetch(B + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
}
const login = async (name) => (await req('/api/login', { method: 'POST', body: { name, password: PW, app: true }, tok: '' })).data.token;
async function waitScan(since = 0) {
  for (let i = 0; i < 240; i++) {
    await sleep(250);
    const s = (await req('/api/scan')).data;
    if (!s.running && !s.queued && s.last && s.last >= since) return s;
  }
  throw new Error('skanningen blev inte klar');
}
const mp3 = (file, { title, artist, album }) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'libmp3lame', '-b:a', '64k',
    '-metadata', `title=${title}`, '-metadata', `artist=${artist}`, '-metadata', `album=${album}`, file]);
};
const st = (name, fn) => test(name, { skip: !hasFfmpeg && 'ffmpeg saknas' }, fn);
const reqOf = async (title, format) => (await req('/api/book-requests')).data.items.find(x => x.title === title && x.format === format);

before(async () => {
  if (!hasFfmpeg) return;
  fs.mkdirSync(EB, { recursive: true });
  // Ljudboken som redan finns (sökningen ska säga det)
  mp3(path.join(AB, 'Astrid Lindgren', 'Bröderna Lejonhjärta', '01.mp3'), { title: 'Del 1', artist: 'Astrid Lindgren', album: 'Bröderna Lejonhjärta' });
  srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), CONFIG_DIR: CONFIG, MEDIA_ROOT: MEDIA, TRANSCODE_DIR: path.join(ROOT, 'tc'), HTTPS_PORT: String(PORT + 1),
      TMDB_API_KEY: '', WATCH_FILES: '0', SCAN_INTERVAL: '0', BOOK_METADATA: '0', DLNA: '0', READARR_URL: '', READARR_API_KEY: '', READARR_AUDIO_URL: '', READARR_AUDIO_API_KEY: '' },
    stdio: ['ignore', 'ignore', 'inherit']
  });
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/api/health'); break; } catch { await sleep(200); } }
});
after(() => { srv?.kill(); fake.close(); fs.rmSync(ROOT, { recursive: true, force: true }); });

st('förberedelse: bibliotek, en vuxen och en barnprofil – utan Readarr finns inga bokönskningar', async () => {
  assert.equal((await req('/api/setup', { method: 'POST', body: { name: 'admin', password: PW }, tok: '' })).status, 200);
  S.admin = await login('admin');
  S.EL = (await req('/api/libraries', { method: 'POST', body: { name: 'E-böcker', type: 'ebook', path: EB } })).data.id;
  await waitScan();
  S.AL = (await req('/api/libraries', { method: 'POST', body: { name: 'Ljudböcker', type: 'audiobook', path: AB } })).data.id;
  await waitScan();
  assert.ok(S.EL && S.AL);
  assert.equal((await req('/api/users', { method: 'POST', body: { name: 'bo', password: PW } })).status, 200);
  S.bo = await login('bo');
  const kid = (await req('/api/profiles', { method: 'POST', body: { name: 'liten', maxAge: 7 }, tok: S.bo })).data;
  const kidId = kid.id ?? (await req('/api/profiles', { tok: S.bo })).data.profiles.find(p => p.name === 'liten').id;
  S.kid = (await req('/api/profiles/switch', { method: 'POST', body: { id: kidId }, tok: await login('bo') })).data.token;
  assert.ok(S.kid);
  assert.deepEqual((await req('/api/status', { tok: S.bo })).data.user.bookRequests, []);
  const r = await req('/api/book-requests', { tok: S.bo });
  assert.equal(r.data.canRequest, false);
  assert.equal((await req('/api/book-requests/search?q=pippi', { tok: S.bo })).status, 403);
});

st('inställningar: två instanser, nyckeln lämnas aldrig ut, anslutningstest med profiler och rotmappar', async () => {
  let r = await req('/api/integrations/readarr', { method: 'PUT', body: { ebook: { url: 'inte en adress' } } });
  assert.equal(r.status, 400);
  r = await req('/api/integrations/readarr', { method: 'PUT', body: {
    ebook: { url: FAKE + '/eb/', key: KEY.eb, profile: 3, meta: 7, root: '/books/' },
    audiobook: { url: FAKE + '/ab', key: 'fel-nyckel' } } });
  assert.equal(r.status, 200);
  assert.equal((await req('/api/integrations', { method: 'PUT', body: { pathMap: `/books=${EB},/audiobooks=${AB}` } })).status, 200);
  const g = (await req('/api/integrations/readarr')).data;
  assert.equal(g.ebook.url, FAKE + '/eb'); assert.equal(g.ebook.keySet, true); assert.equal(g.ebook.profile, 3); assert.equal(g.ebook.root, '/books/');
  assert.ok(!JSON.stringify(g).includes(KEY.eb), 'nyckeln skickas aldrig tillbaka');
  assert.match(g.webhookPath, /^\/api\/webhook\/readarr\?key=[\w-]{20,}$/);
  // Fel nyckel: ett begripligt fel
  r = await req('/api/integrations/readarr/options?format=audiobook');
  assert.equal(r.status, 502); assert.match(r.data.error, /fel API-nyckel/);
  assert.equal((await req('/api/integrations/readarr', { method: 'PUT', body: { audiobook: { key: KEY.ab } } })).status, 200);
  r = await req('/api/integrations/readarr/options?format=audiobook');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.version, '0.4.18.2805');
  assert.deepEqual(r.data.profiles.map(p => p.name), ['Spoken', 'Any']);
  assert.deepEqual(r.data.metaProfiles, [{ id: 7, name: 'Standard' }]);
  assert.equal(r.data.roots[0].path, '/audiobooks/');
  // Inte för vanliga användare
  assert.equal((await req('/api/integrations/readarr', { tok: S.bo })).status, 403);
  assert.deepEqual((await req('/api/status', { tok: S.bo })).data.user.bookRequests, ['ebook', 'audiobook']);
  assert.deepEqual((await req('/api/status', { tok: S.kid })).data.user.bookRequests, [], 'barnprofiler kan inte önska');
});

st('sökning: böcker och författare, finns redan i biblioteket, omslag via servern', async () => {
  let r = await req('/api/book-requests/search?q=pippi', { tok: S.bo });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const pippi = r.data[0];
  assert.equal(pippi.title, 'Pippi Långstrump'); assert.equal(pippi.author, 'Astrid Lindgren'); assert.equal(pippi.year, 1945);
  assert.equal(pippi.overview, 'Världens starkaste flicka.');
  assert.deepEqual(pippi.inLibrary, { ebook: null, audiobook: null });
  assert.match(pippi.cover, /^\/api\/book-requests\/cover\/[\w-]{22}$/);
  const im = await req(pippi.cover, { tok: S.bo });
  assert.equal(im.status, 200); assert.equal(im.headers.get('content-type'), 'image/png');
  assert.equal(calls.filter(c => c.p.startsWith('/MediaCover')).at(-1).which, 'eb', 'omslaget hämtas från instansen med nyckeln');
  assert.equal((await req('/api/book-requests/cover/AAAAAAAAAAAAAAAAAAAAAA', { tok: S.bo })).status, 404, 'bara omslag som en sökning gett');
  // En träff på en författare visar hennes böcker; ljudboken som redan finns känns igen
  r = await req('/api/book-requests/search?q=lindgren', { tok: S.bo });
  const titles = r.data.map(x => x.title);
  for (const tl of ['Pippi Långstrump', 'Mio, min Mio', 'Bröderna Lejonhjärta']) assert.ok(titles.includes(tl), titles.join(', '));
  const lejon = r.data.find(x => x.title === 'Bröderna Lejonhjärta');
  assert.ok(lejon.inLibrary.audiobook > 0, 'ljudboken finns redan'); assert.equal(lejon.inLibrary.ebook, null);
  assert.equal((await req(`/api/audiobooks/book/${lejon.inLibrary.audiobook}`, { tok: S.bo })).status, 200);
  assert.equal((await req('/api/book-requests/search?q=pippi', { tok: S.kid })).status, 403);
});

st('önskan: e-boken läggs till med författaren (bara den boken bevakas, sökning direkt), godkännande krävs för andra än admin', async () => {
  let r = await req('/api/book-requests', { method: 'POST', tok: S.kid, body: { format: 'ebook', bookId: 'b-pippi' } });
  assert.equal(r.status, 403, 'barnprofil');
  r = await req('/api/book-requests', { method: 'POST', tok: S.bo, body: { format: 'video', bookId: 'b-pippi' } });
  assert.equal(r.status, 400);
  r = await req('/api/book-requests', { method: 'POST', tok: S.bo, body: { format: 'ebook', bookId: 'b-pippi', title: 'Pippi Långstrump', author: 'Astrid Lindgren' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'pending'); assert.equal(r.data.format, 'ebook'); assert.equal(r.data.user, 'bo');
  S.pippi = r.data.id;
  assert.ok(!calls.some(c => c.m === 'POST' && c.p === '/api/v1/book'), 'inget skickas före godkännandet');
  // Samma bok igen: samma önskan
  assert.equal((await req('/api/book-requests', { method: 'POST', tok: S.bo, body: { format: 'ebook', bookId: 'b-pippi' } })).data.id, S.pippi);
  // Sökningen visar önskan
  assert.equal((await req('/api/book-requests/search?q=pippi', { tok: S.bo })).data[0].request.ebook, 'pending');
  assert.equal((await req(`/api/book-requests/${S.pippi}/approve`, { method: 'POST', tok: S.bo })).status, 403, 'bara admin godkänner');
  r = await req(`/api/book-requests/${S.pippi}/approve`, { method: 'POST' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'sent');
  const post = calls.find(c => c.m === 'POST' && c.p === '/api/v1/book');
  assert.equal(post.which, 'eb', 'e-boksinstansen');
  assert.equal(post.b.foreignBookId, 'b-pippi');
  assert.equal(post.b.monitored, true);
  assert.deepEqual(post.b.addOptions, { searchForNewBook: true });
  assert.equal(post.b.author.foreignAuthorId, 'a-astrid');
  assert.equal(post.b.author.qualityProfileId, 3); assert.equal(post.b.author.metadataProfileId, 7); assert.equal(post.b.author.rootFolderPath, '/books/');
  assert.equal(post.b.author.monitored, true); assert.equal(post.b.author.monitorNewItems, 'none');
  assert.deepEqual(post.b.author.addOptions, { monitor: 'none', searchForMissingBooks: false }, 'författarens andra böcker bevakas inte');
  assert.equal(inst.eb.authors.length, 1); assert.equal(inst.ab.books.length, 0);
});

st('önskan som admin: skickas direkt, ljudboken till ljudboksinstansen, befintlig författare återanvänds', async () => {
  // Författaren finns redan i ljudboksinstansen (lagd till i Readarr för hand)
  inst.ab.authors.push({ ...author('a-astrid', 'Astrid Lindgren'), id: 99, path: '/audiobooks/Astrid Lindgren', qualityProfileId: 4, metadataProfileId: 7 });
  await req('/api/book-requests/search?q=mio', { tok: S.admin });
  const r = await req('/api/book-requests', { method: 'POST', body: { format: 'audiobook', bookId: 'b-mio' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'sent');
  S.mio = r.data.id;
  const post = calls.filter(c => c.m === 'POST' && c.p === '/api/v1/book').at(-1);
  assert.equal(post.which, 'ab');
  assert.equal(post.b.authorId, 99); assert.equal(post.b.author.id, 99);
  assert.equal(inst.ab.authors.length, 1, 'ingen ny författare');
  assert.equal(inst.ab.books[0].foreignBookId, 'b-mio');
});

st('boken finns redan i Readarr: bevakas och söks i stället för att läggas till igen', async () => {
  inst.eb.books.push({ ...BOOKS[3], id: 500, authorId: 501, monitored: false });
  inst.eb.authors.push({ ...author('a-tolkien', 'J.R.R. Tolkien'), id: 501 });
  await req('/api/book-requests/search?q=hobbit', { tok: S.admin });
  const before = calls.filter(c => c.m === 'POST' && c.p === '/api/v1/book').length;
  const r = await req('/api/book-requests', { method: 'POST', body: { format: 'ebook', bookId: 'b-hobbit' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'sent'); assert.match(r.data.note, /Fanns redan/);
  assert.equal(calls.filter(c => c.m === 'POST' && c.p === '/api/v1/book').length, before, 'inte tillagd igen');
  assert.ok(calls.some(c => c.m === 'PUT' && c.p === '/api/v1/book/monitor' && c.b.bookIds[0] === 500 && c.b.monitored === true));
  assert.ok(calls.some(c => c.m === 'POST' && c.p === '/api/v1/command' && c.b.name === 'BookSearch' && c.b.bookIds[0] === 500));
});

st('status ur Readarrs kö: söker, laddas ner med procent och tid, importeras, fel', async () => {
  const pippiId = inst.eb.books.find(b => b.foreignBookId === 'b-pippi').id, mioId = inst.ab.books.find(b => b.foreignBookId === 'b-mio').id;
  let items = (await req('/api/book-requests', { tok: S.bo })).data.items;
  assert.deepEqual(items.find(x => x.id === S.pippi).progress, { state: 'searching' }, 'nyss skickad, inte i kön än');
  // Var och en ser sina egna önskningar, administratören alla
  assert.deepEqual(items.map(x => x.title), ['Pippi Långstrump']);
  const eta = new Date(Date.now() + 600e3).toISOString();
  inst.eb.queue = [{ bookId: pippiId, size: 1000, sizeleft: 250, status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', estimatedCompletionTime: eta },
    { bookId: 500, size: 10, sizeleft: 0, status: 'completed', trackedDownloadStatus: 'ok', trackedDownloadState: 'importPending' }];
  inst.ab.queue = [{ bookId: mioId, size: 5000, sizeleft: 5000, status: 'warning', trackedDownloadStatus: 'error', trackedDownloadState: 'failedPending', errorMessage: 'Nedladdningen stoppades i qBittorrent' }];
  // Kön läses högst var 15:e sekund – sparade inställningar tömmer minnet
  assert.equal((await req('/api/integrations/readarr', { method: 'PUT', body: {} })).status, 200);
  items = (await req('/api/book-requests')).data.items;
  assert.equal(items.length, 3);
  const p = items.find(x => x.id === S.pippi).progress;
  assert.equal(p.state, 'downloading'); assert.equal(p.percent, 75); assert.ok(p.eta > 590 && p.eta <= 600, String(p.eta));
  assert.deepEqual(items.find(x => x.id === S.mio).progress, { state: 'error', percent: 0, error: 'Nedladdningen stoppades i qBittorrent' });
  assert.equal(items.find(x => x.title === 'Bilbo: En hobbits äventyr').progress.state, 'importing');
  inst.eb.queue = []; inst.ab.queue = [];
});

st('webhook: fel nyckel nekas, import → skanning av rätt bibliotek → önskan blir available', async () => {
  const hook = (await req('/api/integrations/readarr')).data.webhookPath;
  assert.equal((await fetch(B + '/api/webhook/readarr?key=fel', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"eventType":"Test"}' })).status, 403);
  // Test-händelsen från Readarr skannar inget
  let w = await (await fetch(B + hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ eventType: 'Test' }) })).json();
  assert.equal(w.scanned, 0);
  // Readarr har importerat e-boken under /books (= e-boksbiblioteket här). Titeln i filen skiljer sig från önskan:
  // den känns igen på sökvägen som webhooken gav.
  const rel = 'Astrid Lindgren/Pippi Långstrump (1945)/Pippi Långstrump - Astrid Lindgren.epub';
  fs.mkdirSync(path.dirname(path.join(EB, rel)), { recursive: true });
  fs.writeFileSync(path.join(EB, rel), epub({ title: 'Boken om Pippi', author: 'A. Lindgren' }));
  const pippiId = inst.eb.books.find(b => b.foreignBookId === 'b-pippi').id;
  const since = Math.floor(Date.now() / 1000);
  w = await (await fetch(B + hook + '&format=ebook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    eventType: 'Download', instanceName: 'Readarr', author: { id: 10, name: 'Astrid Lindgren', path: '/books/Astrid Lindgren' },
    book: { id: pippiId, title: 'Pippi Långstrump', foreignBookId: 'b-pippi' }, bookFiles: [{ id: 1, path: '/books/' + rel, size: 1234 }], isUpgrade: false }) })).json();
  assert.equal(w.event, 'Download'); assert.equal(w.scanned, 1, 'bara e-boksbiblioteket');
  await waitScan(since);
  let rq = await reqOf('Pippi Långstrump', 'ebook');
  assert.equal(rq.status, 'available');
  // Ljudboken: ingen ?format= i adressen – sökvägen avgör biblioteket, titeln känns igen
  mp3(path.join(AB, 'Astrid Lindgren', 'Mio min Mio', '01.mp3'), { title: 'Kapitel 1', artist: 'Astrid Lindgren', album: 'Mio, min Mio' });
  const since2 = Math.floor(Date.now() / 1000);
  w = await (await fetch(B + hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    eventType: 'Download', author: { name: 'Astrid Lindgren', path: '/audiobooks/Astrid Lindgren' }, book: { id: 12, title: 'Mio, min Mio' },
    bookFiles: [{ path: '/audiobooks/Astrid Lindgren/Mio min Mio/01.mp3' }] }) })).json();
  assert.equal(w.scanned, 1);
  await waitScan(since2);
  rq = await reqOf('Mio, min Mio', 'audiobook');
  assert.equal(rq.status, 'available');
  // Sökningen visar nu e-boken som finns
  const s = (await req('/api/book-requests/search?q=pippi', { tok: S.bo })).data[0];
  assert.ok(s.inLibrary.ebook > 0 || s.request.ebook === 'available');
});

st('neka och ta bort: bara admin nekar, den som önskat tar bort sin obesvarade önskan', async () => {
  await req('/api/book-requests/search?q=lejonhjärta', { tok: S.bo });
  const r = await req('/api/book-requests', { method: 'POST', tok: S.bo, body: { format: 'ebook', bookId: 'b-lejon' } });
  assert.equal(r.data.status, 'pending');
  assert.equal((await req(`/api/book-requests/${r.data.id}/decline`, { method: 'POST', tok: S.bo, body: {} })).status, 403);
  assert.equal((await req(`/api/book-requests/${r.data.id}/decline`, { method: 'POST', body: { note: 'Finns som ljudbok' } })).status, 200);
  const d = await reqOf('Bröderna Lejonhjärta', 'ebook');
  assert.equal(d.status, 'declined'); assert.equal(d.note, 'Finns som ljudbok');
  assert.equal((await req(`/api/book-requests/${r.data.id}`, { method: 'DELETE', tok: S.bo })).status, 403, 'inte längre obesvarad');
  assert.equal((await req(`/api/book-requests/${r.data.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await req('/api/book-requests', { tok: S.kid })).data.items.length, 0, 'barnprofiler ser inga önskningar');
});
